// Turns a written address into map coordinates for the Tracking Engine, with
// OpenStreetMap's free Nominatim service. Every answer is saved in the
// geocode_cache table, so each address is looked up only once.
// Nominatim's rules: at most one request a second, and a User-Agent that names
// the app. An address it can't find is remembered for a day, then tried again.
const pool = require('../config/db');
const { BONGAO_BARANGAYS, mentionsBongao } = require('../utils/serviceArea');

const URL_BASE = process.env.GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';
const COUNTRY = process.env.GEOCODER_COUNTRY ?? 'ph';
const USER_AGENT = 'KinakanGo-TrackingEngine/1.0 (food delivery capstone project)';

const ready = pool.query(`
  CREATE TABLE IF NOT EXISTS geocode_cache (
    address    TEXT PRIMARY KEY,
    lat        DECIMAL(10,7) DEFAULT NULL,
    lng        DECIMAL(10,7) DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`).catch(err => console.warn('geocode_cache init warning:', err.message));

const keyOf = (address) => String(address || '').trim().replace(/\s+/g, ' ').toLowerCase();
const inFlight = new Map();
let queue = Promise.resolve();

// One request a second, in order
function throttled(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {}).then(() => new Promise(r => setTimeout(r, 1100)));
  return run;
}

async function lookup(address) {
  const params = new URLSearchParams({ q: address, format: 'json', limit: '1' });
  if (COUNTRY) params.set('countrycodes', COUNTRY);
  const res = await fetch(`${URL_BASE}?${params}`, {
    headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`geocoder answered ${res.status}`);
  const data = await res.json();
  return data.length ? { lat: Number(data[0].lat), lng: Number(data[0].lon) } : null;
}

// OpenStreetMap rarely knows Bongao's street names, so when the full address
// can't be found, try its barangay, then the town itself. Each try is cached.
const flat = (s) => String(s || '').toLowerCase().replace(/[^a-z]+/g, '');
function fallbacks(address) {
  if (!mentionsBongao(address)) return [];
  const text = flat(address);
  const tries = [];
  // A street can share a barangay's name ("Lamion Street, Barangay Simandagit"),
  // so take the barangay written last, which is the usual order
  const barangay = BONGAO_BARANGAYS
    .filter(b => flat(b) !== 'bongaopoblacion')
    .map(b => ({ b, at: text.lastIndexOf(flat(b)) }))
    .filter(x => x.at >= 0)
    .sort((x, y) => y.at - x.at)[0]?.b;
  if (barangay) tries.push(`${barangay}, Bongao, Tawi-Tawi`);
  else if (text.includes('poblacion')) tries.push('Bongao Poblacion, Bongao, Tawi-Tawi');
  tries.push('Bongao, Tawi-Tawi');
  return tries;
}

// { lat, lng } for an address, or null when it can't be placed on the map
async function geocode(address) {
  const loc = await geocodeOne(address);
  if (loc) return loc;
  for (const q of fallbacks(address)) {
    const found = await geocodeOne(q);
    if (found) return found;
  }
  return null;
}

async function geocodeOne(address) {
  const key = keyOf(address);
  if (!key) return null;
  await ready;
  const { rows } = await pool.query(
    `SELECT lat, lng, created_at > NOW() - INTERVAL '1 day' AS fresh FROM geocode_cache WHERE address = $1`, [key]);
  if (rows.length && (rows[0].lat != null || rows[0].fresh)) {
    return rows[0].lat == null ? null : { lat: Number(rows[0].lat), lng: Number(rows[0].lng) };
  }
  if (inFlight.has(key)) return inFlight.get(key);
  const p = throttled(() => lookup(address)).then(async (loc) => {
    await pool.query(
      `INSERT INTO geocode_cache (address, lat, lng) VALUES ($1, $2, $3)
       ON CONFLICT (address) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng, created_at = NOW()`,
      [key, loc?.lat ?? null, loc?.lng ?? null]);
    return loc;
  }).catch((err) => {
    console.warn(`geocode "${key.slice(0, 60)}" failed:`, err.message);
    return null;
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

module.exports = { geocode };
