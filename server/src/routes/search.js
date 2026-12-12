// Search service: one search box over restaurants and foods together.
// GET /api/search?q=chiken&limit=8
//   → { query, engine, restaurants: [...], foods: [...] }
// The search engine (src/search) finds and ranks the ids; the rows come from
// PostgreSQL, so open/closed, sold-out and prices are always current.
const router = require('express').Router();
const pool = require('../config/db');
const search = require('../search');
const { imageUrlSql, resolveImageUrls } = require('./images');

router.get('/', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 8, 1), 50);
    if (!q) return res.json({ query: '', engine: 'none', restaurants: [], foods: [] });
    const found = await search.findAll(q, limit);
    const [{ rows: restaurants }, { rows: foods }] = await Promise.all([
      pool.query(
        `SELECT id, name, description, address, cuisine, image_url,
                ${imageUrlSql('restaurants', 'restaurant-covers', 'cover_url')} AS cover_url,
                is_open, rating, review_count, delivery_fee, min_order
         FROM restaurants
         WHERE id = ANY($1::int[]) AND is_approved = true AND is_open = true
         ORDER BY array_position($1::int[], id)`, [found.restaurants]),
      pool.query(
        `SELECT m.id, m.name, m.description, m.price, m.image_url, m.is_vegetarian, m.prep_time_mins,
                m.avg_rating, m.rating_count, c.name AS category_name,
                r.id AS restaurant_id, r.name AS restaurant_name, r.rating
         FROM menu_items m
         JOIN restaurants r ON r.id = m.restaurant_id
         LEFT JOIN menu_categories c ON c.id = m.category_id
         WHERE m.id = ANY($1::int[]) AND m.is_available = true AND m.is_archived = false
           AND r.is_approved = true AND r.is_open = true
         ORDER BY array_position($1::int[], m.id)`, [found.menu_items]),
    ]);
    restaurants.forEach(r => resolveImageUrls(req, r, ['cover_url']));
    res.set('X-Search-Engine', found.engine);
    res.json({ query: q, engine: found.engine, restaurants, foods });
  } catch (err) { next(err); }
});

router.get('/status', (_req, res) => res.json(search.status()));

module.exports = router;
