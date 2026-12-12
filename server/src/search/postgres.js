// Search in PostgreSQL itself: used when no search engine is set up, or while
// it can't be reached. Three signals, best first:
//   1. full-text match (words and their forms: "burgers" finds "burger")
//   2. trigram similarity from the pg_trgm extension, which forgives typos
//      ("chiken" finds "chicken")
//   3. plain substring match, so a part of a word still finds something
// If pg_trgm can't be installed, only 1 and 3 are used.
const pool = require('../config/db');

let trgm = null; // true / false once known
const ready = pool.query('CREATE EXTENSION IF NOT EXISTS pg_trgm')
  .then(() => pool.query(`SELECT word_similarity('a', 'a')`))
  .then(() => { trgm = true; })
  .then(() => pool.query('CREATE INDEX IF NOT EXISTS menu_items_name_trgm ON menu_items USING gin (name gin_trgm_ops)'))
  .then(() => pool.query('CREATE INDEX IF NOT EXISTS restaurants_name_trgm ON restaurants USING gin (name gin_trgm_ops)'))
  .catch(err => {
    if (trgm == null) trgm = false;
    console.warn('pg_trgm unavailable, PostgreSQL search runs without typo tolerance:', err.message);
  });

// The text searched for each kind, and the field that matters most
const FIELDS = {
  restaurants: {
    from: 'restaurants r',
    where: 'r.is_approved = true',
    id: 'r.id',
    main: 'r.name',
    all: `concat_ws(' ', r.name, r.cuisine, r.description)`,
    boost: 'r.rating',
  },
  menu_items: {
    from: `menu_items m JOIN restaurants r ON r.id = m.restaurant_id LEFT JOIN menu_categories c ON c.id = m.category_id`,
    where: 'm.is_archived = false AND r.is_approved = true',
    id: 'm.id',
    main: 'm.name',
    all: `concat_ws(' ', m.name, c.name, r.name, m.description)`,
    boost: 'm.avg_rating',
  },
};

// Ids that match q, best match first
async function query(type, q, limit = 100) {
  await ready;
  const f = FIELDS[type];
  const text = String(q).trim().slice(0, 100);
  if (!text) return [];
  const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
  const tsv = `to_tsvector('english', ${f.all})`;
  const tsq = `plainto_tsquery('english', $1)`;
  const fuzzy = trgm
    ? `GREATEST(word_similarity($1, ${f.main}), word_similarity($1, ${f.all}) * 0.8)`
    : '0';
  const { rows } = await pool.query(
    `SELECT id FROM (
       SELECT ${f.id} AS id,
              ts_rank(${tsv}, ${tsq}) AS fts,
              ${fuzzy} AS fuzzy,
              (${f.main} ILIKE $2)::int AS in_name,
              (${f.all} ILIKE $2)::int AS in_text,
              ${f.boost} AS boost
       FROM ${f.from}
       WHERE ${f.where}
     ) s
     WHERE fts > 0 OR in_text = 1 ${trgm ? 'OR fuzzy >= 0.45' : ''}
     ORDER BY (fts * 2 + fuzzy * 3 + in_name * 2 + in_text) DESC, boost DESC, id DESC
     LIMIT $3`,
    [text, like, limit]);
  return rows.map(r => r.id);
}

const status = () => ({ typoTolerance: trgm });

module.exports = { query, status };
