// KinakanGo Search Engine
//
// Finds restaurants and foods by what people type, forgiving typos, and ranks
// the best matches first.
//
// With a search engine set up, searches go to it:
//   MEILISEARCH_URL (+ MEILISEARCH_KEY)            Meilisearch
//   ELASTICSEARCH_URL (+ ELASTICSEARCH_API_KEY)    Elasticsearch or OpenSearch
// Without one, or while it can't be reached, PostgreSQL answers instead
// (postgres.js), so search always works.
//
// Keeping the engine in step with PostgreSQL (the source of truth):
//   1. Database triggers write each changed restaurant, food or category into
//      the search_outbox table, whatever part of the app changed it.
//   2. Every few seconds the outbox is emptied into a "search.sync" job on the
//      message queue, which updates those documents in the engine.
//   3. A full re-index runs at start-up, every SEARCH_REINDEX_MINUTES (60), and
//      whenever the engine turns out to have lost its index.
//
//   findIds(type, q, limit)   ranked ids for 'restaurants' or 'menu_items'
//   findAll(q, limit)         both at once
//   start() / status()
const pool = require('../config/db');
const docs = require('./documents');
const pg = require('./postgres');
const queue = require('../queue');

const PREFIX       = process.env.SEARCH_INDEX_PREFIX || 'kinakango';
const TIMEOUT_MS   = Number(process.env.SEARCH_TIMEOUT_MS) || 1500;
const SYNC_MS      = (Number(process.env.SEARCH_SYNC_SECONDS) || 5) * 1000;
const CHECK_MS     = (Number(process.env.SEARCH_CHECK_MINUTES) || 5) * 60000;
const REINDEX_MS   = (Number(process.env.SEARCH_REINDEX_MINUTES) || 60) * 60000;
const PAUSE_MS     = 30000; // after a failed search, use PostgreSQL this long

function makeEngine() {
  if (process.env.MEILISEARCH_URL) {
    return require('./meilisearch').create({ url: process.env.MEILISEARCH_URL, key: process.env.MEILISEARCH_KEY, prefix: PREFIX });
  }
  if (process.env.ELASTICSEARCH_URL) {
    return require('./elasticsearch').create({ url: process.env.ELASTICSEARCH_URL, apiKey: process.env.ELASTICSEARCH_API_KEY, prefix: PREFIX });
  }
  return null;
}
const engine = makeEngine();

const stats = {
  engineSearches: 0, postgresSearches: 0, fallbacks: 0, synced: 0,
  lastReindexAt: null, lastReindexDocs: null, lastError: null,
};
let pausedUntil = 0;
let indexReady = false;
let reindexing = null;

const engineUsable = () => engine && indexReady && Date.now() > pausedUntil;

function engineFailed(err) {
  stats.fallbacks++;
  stats.lastError = err.message;
  pausedUntil = Date.now() + PAUSE_MS;
  console.warn(`search engine unavailable (${err.message}); using PostgreSQL for ${PAUSE_MS / 1000}s`);
  // A missing index usually means the engine restarted empty: rebuild it
  if (err.status === 404 || /index_not_found|not found/i.test(err.code || err.message)) {
    indexReady = false;
    reindex().catch(() => {});
  }
}

const clean = (q) => String(q || '').trim().slice(0, 100);

async function findIds(type, q, limit = 100) {
  const text = clean(q);
  if (!text) return { ids: [], engine: 'none' };
  if (engineUsable()) {
    try {
      const ids = await engine.query(type, text, limit, TIMEOUT_MS);
      stats.engineSearches++;
      return { ids, engine: engine.name };
    } catch (err) { engineFailed(err); }
  }
  stats.postgresSearches++;
  return { ids: await pg.query(type, text, limit), engine: 'postgres' };
}

async function findAll(q, limit = 20) {
  const text = clean(q);
  if (!text) return { restaurants: [], menu_items: [], engine: 'none' };
  if (engineUsable()) {
    try {
      const r = await engine.queryAll(text, limit, TIMEOUT_MS);
      stats.engineSearches++;
      return { ...r, engine: engine.name };
    } catch (err) { engineFailed(err); }
  }
  stats.postgresSearches++;
  const [restaurants, menu_items] = await Promise.all([pg.query('restaurants', text, limit), pg.query('menu_items', text, limit)]);
  return { restaurants, menu_items, engine: 'postgres' };
}

// ── Sync: PostgreSQL → search engine ────────────────────────────────────────

// Re-read some documents from PostgreSQL; those no longer searchable leave the index
async function syncIds(type, ids) {
  const unique = [...new Set(ids.map(Number))].filter(Number.isFinite);
  if (!unique.length) return;
  const rows = await docs.loadByIds(type, unique);
  const found = new Set(rows.map(r => r.id));
  await engine.upsert(type, rows.map(r => ({ ...r, sync_run: Date.now() })));
  await engine.remove(type, unique.filter(id => !found.has(id)));
  stats.synced += unique.length;
}

// Rebuild both indexes from PostgreSQL. Documents are replaced in place, then
// leftovers from before are removed, so search keeps working throughout.
// (Each document carries the time it was written, sync_run; anything older
// than this run is a leftover.)
function reindex() {
  if (!engine) return Promise.resolve();
  if (reindexing) return reindexing;
  reindexing = (async () => {
    const runId = Date.now();
    let total = 0;
    for (const type of docs.TYPES) {
      await engine.setup(type);
      const rows = await docs.loadAll(type);
      for (let i = 0; i < rows.length; i += 500) {
        await engine.upsert(type, rows.slice(i, i + 500).map(r => ({ ...r, sync_run: runId })));
      }
      await engine.removeStale(type, runId);
      total += rows.length;
    }
    indexReady = true;
    pausedUntil = 0;
    stats.lastReindexAt = new Date().toISOString();
    stats.lastReindexDocs = total;
    console.log(`search: indexed ${total} restaurants and foods in ${engine.name}`);
  })().catch((err) => {
    stats.lastError = err.message;
    console.warn('search re-index failed:', err.message);
  }).finally(() => { reindexing = null; });
  return reindexing;
}

// Is the engine still holding our documents? (A free host may restart it empty.)
async function check() {
  try {
    const counts = await Promise.all(docs.TYPES.map(t => engine.count(t)));
    if (counts.some(c => c == null || c === 0)) {
      const { rows: [{ n }] } = await pool.query(
        `SELECT (SELECT COUNT(*) FROM restaurants WHERE is_approved) + (SELECT COUNT(*) FROM menu_items WHERE NOT is_archived) AS n`);
      if (counts.some(c => c == null) || Number(n) > 0) {
        indexReady = false;
        await reindex();
      }
    }
  } catch (err) {
    stats.lastError = err.message;
  }
}

// Change capture: triggers note what changed in search_outbox
async function installTriggers() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS search_outbox (
      id         BIGSERIAL PRIMARY KEY,
      doc_type   VARCHAR(20) NOT NULL,
      doc_id     INT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`
    CREATE OR REPLACE FUNCTION search_outbox_capture() RETURNS trigger AS $$
    DECLARE row_id INT := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
    BEGIN
      IF TG_TABLE_NAME = 'restaurants' THEN
        INSERT INTO search_outbox (doc_type, doc_id) VALUES ('restaurants', row_id), ('restaurant_menu', row_id);
      ELSIF TG_TABLE_NAME = 'menu_categories' THEN
        INSERT INTO search_outbox (doc_type, doc_id) VALUES ('category', row_id);
      ELSE
        INSERT INTO search_outbox (doc_type, doc_id) VALUES ('menu_items', row_id);
      END IF;
      RETURN NULL;
    END $$ LANGUAGE plpgsql`);
  // Only changes to fields that are searched or ranked on
  const TRIGGERS = [
    ['restaurants', 'name, cuisine, description, address, is_approved, rating'],
    ['menu_items', 'name, description, category_id, is_archived, restaurant_id, price, avg_rating'],
    ['menu_categories', 'name'],
  ];
  for (const [table, cols] of TRIGGERS) {
    await pool.query(`DROP TRIGGER IF EXISTS search_outbox_${table} ON ${table}`);
    await pool.query(`
      CREATE TRIGGER search_outbox_${table}
      AFTER INSERT OR DELETE OR UPDATE OF ${cols} ON ${table}
      FOR EACH ROW EXECUTE FUNCTION search_outbox_capture()`);
  }
}

// Without an engine nothing reads the outbox: take the triggers away
async function removeTriggers() {
  for (const table of ['restaurants', 'menu_items', 'menu_categories']) {
    await pool.query(`DROP TRIGGER IF EXISTS search_outbox_${table} ON ${table}`);
  }
  await pool.query('DROP TABLE IF EXISTS search_outbox');
}

// Empty the outbox into one queue job
async function drainOutbox() {
  const { rows } = await pool.query(
    `DELETE FROM search_outbox WHERE id IN (SELECT id FROM search_outbox ORDER BY id LIMIT 1000)
     RETURNING doc_type, doc_id`);
  if (!rows.length) return;
  const pick = (t) => rows.filter(r => r.doc_type === t).map(r => r.doc_id);
  await queue.enqueue('search.sync', {
    restaurants: pick('restaurants'),
    menu_items: pick('menu_items'),
    restaurant_menus: pick('restaurant_menu'),
    categories: pick('category'),
  });
}

// The queue job: update the engine for what changed
queue.register('search.sync', async ({ restaurants = [], menu_items = [], restaurant_menus = [], categories = [] }) => {
  if (!engine) return;
  const items = [...menu_items];
  if (restaurant_menus.length || categories.length) {
    const { rows } = await pool.query(
      'SELECT id FROM menu_items WHERE restaurant_id = ANY($1::int[]) OR category_id = ANY($2::int[])',
      [restaurant_menus, categories]);
    items.push(...rows.map(r => r.id));
  }
  // Foods of a restaurant that was deleted are gone from PostgreSQL already;
  // the next full re-index removes them from the engine
  await syncIds('restaurants', restaurants);
  await syncIds('menu_items', items);
});

const timers = [];
function start() {
  if (!engine) {
    console.log('Search: no search engine set (MEILISEARCH_URL / ELASTICSEARCH_URL), using PostgreSQL search');
    removeTriggers().catch(err => console.warn('search triggers cleanup warning:', err.message));
    return;
  }
  console.log(`Search: ${engine.name}, synced from PostgreSQL`);
  installTriggers()
    .then(() => reindex())
    .catch(err => console.warn('search start-up warning:', err.message));
  const every = (ms, fn) => { const t = setInterval(fn, ms); t.unref?.(); timers.push(t); };
  every(SYNC_MS, () => { if (indexReady) drainOutbox().catch(err => console.warn('search outbox warning:', err.message)); });
  every(CHECK_MS, check);
  every(REINDEX_MS, () => reindex());
}
const stop = () => timers.forEach(clearInterval);

function status() {
  return {
    engine: engine ? engine.name : 'postgres',
    mode: !engine ? 'postgres' : engineUsable() ? 'engine' : 'fallback',
    indexReady,
    postgres: pg.status(),
    ...stats,
  };
}

module.exports = { findIds, findAll, reindex, start, stop, status };
