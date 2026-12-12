// KinakanGo Tracking Engine
//
// The one place that knows where a delivery is and how long it will take.
//
//   ingest(riderId, fix)   takes a GPS update from the rider app: checks it,
//                          drops glitches, saves it as the rider's position and
//                          in the trip's history (rider_locations), then works
//                          out the new ETA for the order the rider is on
//   snapshot(orderId)      what the live map needs for one order: rider,
//                          restaurant and customer on the map, which one the
//                          rider is heading to, the distance left, the ETA, and
//                          the path driven so far
//   start() / status()     hourly clean-up of old points; counters for
//                          /api/gateway/status
//
// How the ETA is worked out (see geo.js):
//   1. distance: straight line between the rider and the target (haversine),
//      times 1.3 because roads bend (TRACKING_ROAD_FACTOR)
//   2. speed: the rider's average speed over the last 3 minutes of GPS points,
//      blended 60/40 with the usual speed for their vehicle, kept within 8 to
//      45 km/h
//   3. time = distance / speed. Before pickup the ETA to the customer adds the
//      ride to the restaurant, a few minutes for the handover, and the ride on
//      to the customer.
const pool = require('../config/db');
const geo = require('./geo');
const { geocode } = require('./geocode');

const STALE_AFTER_S   = 120;  // a position older than this is shown as "last seen"
const SPEED_WINDOW_S  = 180;  // GPS points used for the rider's speed
const MAX_KMH         = 150;  // a jump faster than this is a GPS glitch
const MAX_ACCURACY_M  = 500;  // fixes less precise than this are ignored
const PICKUP_MINUTES  = Number(process.env.TRACKING_PICKUP_MINUTES) || 3;
const ARRIVING_M      = 120;
const KEEP_HOURS      = Number(process.env.TRACKING_KEEP_HOURS) || 48;
const TRAIL_POINTS    = 60;

const ACTIVE = ['accepted', 'preparing', 'ready', 'picked_up'];
const stats = { accepted: 0, rejected: 0, snapshots: 0, lastFixAt: null };
const heldFix = new Map(); // riderId → a far-off fix waiting for a second one to confirm it

const ready = pool.query(`
  CREATE TABLE IF NOT EXISTS rider_locations (
    id          BIGSERIAL PRIMARY KEY,
    rider_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    order_id    INT DEFAULT NULL REFERENCES orders(id) ON DELETE SET NULL,
    lat         DECIMAL(10,7) NOT NULL,
    lng         DECIMAL(10,7) NOT NULL,
    accuracy_m  REAL DEFAULT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`).then(() => pool.query(
  'CREATE INDEX IF NOT EXISTS rider_locations_rider_idx ON rider_locations (rider_id, recorded_at DESC)'
)).then(() => pool.query(
  'CREATE INDEX IF NOT EXISTS rider_locations_order_idx ON rider_locations (order_id, recorded_at)'
)).catch(err => console.warn('rider_locations init warning:', err.message));

const num = (v) => (v == null || v === '' ? NaN : Number(v));
const point = (lat, lng) => (lat == null || lng == null ? null : { lat: Number(lat), lng: Number(lng) });
const round = (v, d = 0) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

// Geocoding is slow the first time an address is seen: don't hold the map up
// for it. The lookup carries on and is cached for the next poll.
const soon = (p, ms = 2500) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);

// ── Ingest ──────────────────────────────────────────────────────────────────

async function ingest(riderId, fix = {}) {
  await ready;
  const lat = num(fix.lat), lng = num(fix.lng);
  const accuracy = Number.isFinite(num(fix.accuracy)) ? num(fix.accuracy) : null;
  if (!geo.validPoint(lat, lng)) return reject('lat and lng must be valid coordinates', 400);
  if (accuracy != null && accuracy > MAX_ACCURACY_M) return reject(`GPS fix too imprecise (±${Math.round(accuracy)} m)`);

  const { rows: [prev] } = await pool.query(
    'SELECT current_lat, current_lng, location_updated_at FROM rider_profiles WHERE user_id = $1', [riderId]);
  if (prev?.current_lat != null && prev.location_updated_at) {
    const metres = geo.haversineM(point(prev.current_lat, prev.current_lng), { lat, lng });
    const seconds = Math.max(1, (Date.now() - new Date(prev.location_updated_at)) / 1000);
    if (metres > 300 && (metres / seconds) * 3.6 > MAX_KMH) {
      // Two fixes in a row that agree with each other win over one old point
      // (the old one was the glitch, e.g. a rough Wi-Fi position)
      const held = heldFix.get(riderId);
      const confirmed = held && geo.haversineM(held, { lat, lng }) < 300 && Date.now() - held.at < 120000;
      if (!confirmed) {
        heldFix.set(riderId, { lat, lng, at: Date.now() });
        return reject('Position jumped too far too fast; treated as a GPS glitch');
      }
    }
  }
  heldFix.delete(riderId);

  await pool.query(
    `INSERT INTO rider_profiles (user_id, current_lat, current_lng, location_updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (user_id) DO UPDATE
       SET current_lat = EXCLUDED.current_lat, current_lng = EXCLUDED.current_lng, location_updated_at = NOW()`,
    [riderId, lat, lng]);

  // The order this rider is delivering (one that's picked up comes first)
  const { rows: [order] } = await pool.query(
    `SELECT id FROM orders WHERE rider_id = $1 AND status = ANY($2)
     ORDER BY (status = 'picked_up') DESC, id DESC LIMIT 1`, [riderId, ACTIVE]);
  await pool.query(
    'INSERT INTO rider_locations (rider_id, order_id, lat, lng, accuracy_m) VALUES ($1, $2, $3, $4, $5)',
    [riderId, order?.id ?? null, lat, lng, accuracy]);

  stats.accepted++;
  stats.lastFixAt = new Date().toISOString();
  const tracking = order ? await snapshot(order.id, { save: true }) : null;
  return { accepted: true, orderId: order?.id ?? null, tracking };
}

function reject(reason, status = 422) {
  stats.rejected++;
  return { accepted: false, reason, status };
}

// ── Snapshot ────────────────────────────────────────────────────────────────

// Where the customer is: the order's saved coordinates, or its address on the map
async function customerPoint(order) {
  if (order.delivery_lat != null) return point(order.delivery_lat, order.delivery_lng);
  const loc = await soon(geocode(order.delivery_address));
  if (loc) {
    pool.query('UPDATE orders SET delivery_lat = $1, delivery_lng = $2 WHERE id = $3 AND delivery_lat IS NULL',
      [loc.lat, loc.lng, order.id]).catch(() => {});
  }
  return loc;
}

// Where the restaurant is: its saved pin, else its address on the map (cached)
async function restaurantPoint(order) {
  return point(order.restaurant_lat, order.restaurant_lng) || soon(geocode(order.restaurant_address));
}

async function snapshot(orderId, { save = false } = {}) {
  await ready;
  const { rows: [o] } = await pool.query(
    `SELECT o.id, o.status, o.rider_id, o.customer_id, o.delivery_address, o.delivery_lat, o.delivery_lng,
            r.owner_id AS restaurant_owner_id, r.name AS restaurant_name, r.address AS restaurant_address,
            r.lat AS restaurant_lat, r.lng AS restaurant_lng,
            rp.current_lat, rp.current_lng, rp.location_updated_at, rp.vehicle_type
     FROM orders o
     JOIN restaurants r ON r.id = o.restaurant_id
     LEFT JOIN rider_profiles rp ON rp.user_id = o.rider_id
     WHERE o.id = $1`, [orderId]);
  if (!o) return null;
  stats.snapshots++;

  const [restaurant, customer] = await Promise.all([restaurantPoint(o), customerPoint(o)]);
  const phase = o.status === 'delivered' ? 'delivered'
    : ['cancelled', 'refunded'].includes(o.status) ? 'cancelled'
    : !o.rider_id || !ACTIVE.includes(o.status) ? 'waiting'
    : o.status === 'picked_up' ? 'to_customer' : 'to_restaurant';

  let rider = null;
  if (o.rider_id && o.current_lat != null && phase !== 'delivered' && phase !== 'cancelled') {
    const ageS = Math.round((Date.now() - new Date(o.location_updated_at)) / 1000);
    rider = { ...point(o.current_lat, o.current_lng), updated_at: o.location_updated_at, age_s: ageS, stale: ageS > STALE_AFTER_S };
  }

  // The rider's recent points: speed, and the path driven on this order
  let recent = [], trail = [];
  if (rider) {
    const [{ rows: r1 }, { rows: r2 }] = await Promise.all([
      pool.query(
        `SELECT lat, lng, recorded_at AS at FROM rider_locations
         WHERE rider_id = $1 AND recorded_at > NOW() - make_interval(secs => $2)
         ORDER BY recorded_at`, [o.rider_id, SPEED_WINDOW_S]),
      pool.query(
        `SELECT lat, lng FROM (SELECT lat, lng, recorded_at FROM rider_locations
         WHERE order_id = $1 ORDER BY recorded_at DESC LIMIT $2) t ORDER BY recorded_at`, [o.id, TRAIL_POINTS]),
    ]);
    recent = r1.map(p => ({ ...point(p.lat, p.lng), at: p.at }));
    trail = r2.map(p => point(p.lat, p.lng));
  }
  const kmh = geo.etaKmh(recent, o.vehicle_type);

  // Restaurant → customer: shown while the food is cooking, and part of the ETA before pickup
  const trip = restaurant && customer ? { distance_m: geo.roadM(restaurant, customer) } : null;
  if (trip) trip.minutes = geo.minutesFor(trip.distance_m, kmh);

  const target = phase === 'to_customer' ? 'customer' : phase === 'to_restaurant' ? 'restaurant' : null;
  const targetPoint = target === 'customer' ? customer : target === 'restaurant' ? restaurant : null;
  let distanceM = null, straightM = null, etaMin = null, etaCustomerMin = null;
  if (rider && targetPoint) {
    straightM = geo.haversineM(rider, targetPoint);
    distanceM = straightM * geo.ROAD_FACTOR;
    etaMin = geo.minutesFor(distanceM, kmh);
    etaCustomerMin = target === 'customer' ? etaMin
      : trip ? etaMin + PICKUP_MINUTES + trip.minutes : null;
  }
  const etaAt = etaCustomerMin == null ? null : new Date(Date.now() + etaCustomerMin * 60000);

  // Keep the order's "estimated delivery" in step, so lists and emails show it too
  if (save && etaAt) {
    pool.query(`UPDATE orders SET estimated_delivery = $1 WHERE id = $2 AND status = ANY($3)`, [etaAt, o.id, ACTIVE])
      .catch(err => console.warn('estimated_delivery update failed:', err.message));
  }

  return {
    order_id: o.id,
    status: o.status,
    phase,
    target,
    rider,
    restaurant: restaurant && { ...restaurant, name: o.restaurant_name },
    customer,
    distance_m: round(distanceM),
    straight_m: round(straightM),
    speed_kmh: round(kmh, 1),
    eta_minutes: etaMin == null ? null : Math.max(1, Math.round(etaMin)),
    eta_customer_minutes: etaCustomerMin == null ? null : Math.max(1, Math.round(etaCustomerMin)),
    eta_at: etaAt && etaAt.toISOString(),
    arriving: distanceM != null && distanceM < ARRIVING_M,
    trip: trip && { distance_m: round(trip.distance_m), minutes: Math.max(1, Math.round(trip.minutes)) },
    trail,
    access: { customer_id: o.customer_id, rider_id: o.rider_id, restaurant_owner_id: o.restaurant_owner_id },
  };
}

// ── Housekeeping ────────────────────────────────────────────────────────────

let timer = null;
function start() {
  const prune = () => pool.query(`DELETE FROM rider_locations WHERE recorded_at < NOW() - make_interval(hours => $1)`, [KEEP_HOURS])
    .then(r => r.rowCount && console.log(`tracking: removed ${r.rowCount} old GPS points`))
    .catch(err => console.warn('tracking prune warning:', err.message));
  ready.then(prune);
  timer = setInterval(prune, 60 * 60 * 1000);
  timer.unref?.();
}
const stop = () => clearInterval(timer);

function status() {
  return {
    engine: 'kinakango-tracking',
    eta: `haversine x ${geo.ROAD_FACTOR} road factor, rider speed blended with vehicle speed`,
    geocoder: process.env.GEOCODER_URL || 'nominatim.openstreetmap.org',
    ...stats,
  };
}

module.exports = { ingest, snapshot, start, stop, status };
