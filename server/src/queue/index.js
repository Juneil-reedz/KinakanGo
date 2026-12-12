// KinakanGo Message Queue
//
// Work that the person doesn't need to wait for (storing and pushing
// notifications, sending emails) is put on a queue as a job and done in the
// background by a worker, with retries if it fails.
//
// With REDIS_URL set, jobs go to a BullMQ queue in Redis and the worker in this
// server takes them from there. Without REDIS_URL, or while Redis can't be
// reached, each job runs right away in this process instead (inline mode), so
// the app keeps working exactly as before.
//
//   register(name, handler)    say what a job does (see jobs.js)
//   enqueue(name, data)        hand a job to the queue; never throws
//   start() / stop()           start or stop the worker (index.js)
//   status()                   mode and counts, shown at /api/gateway/status
const QUEUE_NAME = 'kinakango-jobs';
const handlers = new Map();
const stats = { queued: 0, inline: 0, completed: 0, failed: 0, fallbacks: 0 };

let queue = null;
let worker = null;
let lastError = null;

const register = (name, handler) => handlers.set(name, handler);

async function runInline(name, data) {
  stats.inline++;
  try {
    await handlers.get(name)(data);
    stats.completed++;
  } catch (err) {
    stats.failed++;
    console.warn(`job ${name} failed:`, err.message);
  }
}

async function enqueue(name, data = {}, opts = {}) {
  if (!handlers.has(name)) {
    console.warn(`job ${name}: no handler registered`);
    return;
  }
  if (queue) {
    try {
      await queue.add(name, data, opts);
      stats.queued++;
      return;
    } catch (err) {
      // Redis is down or unreachable: don't lose the job, do it here instead
      stats.fallbacks++;
      lastError = err.message;
      console.warn(`queue unavailable (${err.message}); running ${name} inline`);
    }
  }
  return runInline(name, data);
}

function start() {
  const url = process.env.REDIS_URL;
  if (!url) {
    console.log('Message queue: REDIS_URL not set, background jobs run inline');
    return;
  }
  const { Queue, Worker } = require('bullmq');
  const IORedis = require('ioredis');
  const onError = (err) => {
    if (err.message !== lastError) console.warn('Redis error:', err.message);
    lastError = err.message;
  };

  // The producer fails fast when Redis is away (enableOfflineQueue: false),
  // so enqueue() can fall back to inline instead of waiting
  const producer = new IORedis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  producer.on('error', onError);
  queue = new Queue(QUEUE_NAME, {
    connection: producer,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { count: 200, age: 24 * 3600 },
      removeOnFail: { count: 500, age: 7 * 24 * 3600 },
    },
  });
  queue.on('error', onError);

  const consumer = new IORedis(url, { maxRetriesPerRequest: null });
  consumer.on('error', onError);
  worker = new Worker(QUEUE_NAME, async (job) => {
    const handler = handlers.get(job.name);
    if (!handler) throw new Error(`no handler for job ${job.name}`);
    return handler(job.data);
  }, {
    connection: consumer,
    concurrency: 5,
    // Fewer idle calls to Redis (helps on free plans that count commands)
    drainDelay: 30,
    stalledInterval: 60 * 1000,
  });
  worker.on('completed', () => { stats.completed++; });
  worker.on('failed', (job, err) => {
    stats.failed++;
    console.warn(`job ${job?.name} #${job?.id} failed (try ${job?.attemptsMade}):`, err.message);
  });
  worker.on('error', onError);
  console.log('Message queue: BullMQ on Redis, worker started');
}

async function stop() {
  await Promise.allSettled([worker?.close(), queue?.close()]);
}

function status() {
  return {
    mode: queue ? 'redis' : 'inline',
    queue: QUEUE_NAME,
    jobs: [...handlers.keys()],
    redisConnected: queue ? queue.opts.connection.status === 'ready' : null,
    ...stats,
  };
}

module.exports = { register, enqueue, start, stop, status };

require('./jobs'); // registers the job handlers
