// What the search engine stores: one small document per restaurant and per
// food, built from PostgreSQL. Photos and prices that change often are not
// needed to find things, so they stay out; the API reads the full, current rows
// from PostgreSQL after the search engine has picked and ranked the ids.
const pool = require('../config/db');

const TYPES = ['restaurants', 'menu_items'];

// Only approved restaurants, and foods that are on an approved restaurant's
// menu. Open/closed and sold-out are checked live by the API instead.
const RESTAURANTS_SQL = `
  SELECT r.id, r.name, COALESCE(r.cuisine, '') AS cuisine, COALESCE(r.description, '') AS description,
         COALESCE(r.address, '') AS address, r.rating::float AS rating
  FROM restaurants r WHERE r.is_approved = true`;

const MENU_ITEMS_SQL = `
  SELECT m.id, m.name, COALESCE(m.description, '') AS description, COALESCE(c.name, '') AS category,
         r.id AS restaurant_id, r.name AS restaurant_name, m.price::float AS price, m.avg_rating::float AS rating
  FROM menu_items m
  JOIN restaurants r ON r.id = m.restaurant_id
  LEFT JOIN menu_categories c ON c.id = m.category_id
  WHERE m.is_archived = false AND r.is_approved = true`;

const SQL = { restaurants: RESTAURANTS_SQL, menu_items: MENU_ITEMS_SQL };
const ID_COL = { restaurants: 'r.id', menu_items: 'm.id' };

async function loadAll(type) {
  const { rows } = await pool.query(SQL[type]);
  return rows;
}

// Documents for some ids; ids missing from the answer should leave the index
async function loadByIds(type, ids) {
  if (!ids.length) return [];
  const { rows } = await pool.query(`${SQL[type]} AND ${ID_COL[type]} = ANY($1::int[])`, [ids]);
  return rows;
}

module.exports = { TYPES, loadAll, loadByIds };
