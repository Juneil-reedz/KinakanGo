require('dotenv').config();
// Prefer IPv4: on some hosts the IPv6 route to outside services (email, push)
// hangs on the first connection after the server starts
require('dns').setDefaultResultOrder('ipv4first');
const app  = require('./src/app');
const pool = require('./src/config/db');
const queue = require('./src/queue');

const PORT = process.env.PORT || 4000;

async function start() {
  try {
    const client = await pool.connect();
    client.release();
    console.log('PostgreSQL connected');
  } catch (err) {
    console.error('PostgreSQL connection failed:', err.message);
    process.exit(1);
  }

  // Background worker for the message queue (inline mode without REDIS_URL)
  queue.start();

  // Tracking Engine housekeeping, and the search engine's sync from PostgreSQL
  require('./src/tracking').start();
  require('./src/search').start();

  const server = app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });

  // Render sends SIGTERM before a restart: let running jobs finish first
  process.on('SIGTERM', async () => {
    server.close();
    require('./src/search').stop();
    require('./src/tracking').stop();
    await queue.stop();
    process.exit(0);
  });
}

start();
