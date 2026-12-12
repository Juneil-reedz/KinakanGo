// Map math used by the Tracking Engine. Pure functions, no database.

const EARTH_RADIUS_M = 6371000;
const rad = (d) => d * Math.PI / 180;

// Straight-line ("as the crow flies") distance between two points, in metres,
// with the haversine formula
function haversineM(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Roads bend: the distance a rider actually travels is longer than the straight
// line. 1.3 is a common average for town streets.
const ROAD_FACTOR = Number(process.env.TRACKING_ROAD_FACTOR) || 1.3;
const roadM = (a, b) => haversineM(a, b) * ROAD_FACTOR;

// Typical average speeds in town (km/h) when the rider's own speed isn't known yet
const VEHICLE_KMH = { motorcycle: 25, motorbike: 25, scooter: 22, bicycle: 12, bike: 12, car: 22, tricycle: 18 };
const DEFAULT_KMH = Number(process.env.TRACKING_DEFAULT_KMH) || 22;

function vehicleKmh(vehicleType) {
  const v = String(vehicleType || '').toLowerCase();
  const key = Object.keys(VEHICLE_KMH).find(k => v.includes(k));
  return key ? VEHICLE_KMH[key] : DEFAULT_KMH;
}

// Average speed over the rider's recent GPS points (newest last), in km/h.
// Stops at traffic lights count too, so this is a realistic average, not a top
// speed. Returns null when there isn't enough movement to tell.
function observedKmh(points) {
  if (!points || points.length < 2) return null;
  let metres = 0;
  for (let i = 1; i < points.length; i++) metres += haversineM(points[i - 1], points[i]);
  const seconds = (new Date(points[points.length - 1].at) - new Date(points[0].at)) / 1000;
  if (seconds < 20 || metres < 30) return null;
  return (metres / seconds) * 3.6;
}

// The speed used for the ETA: the rider's own recent speed blended with the
// usual speed for their vehicle, kept within sensible limits
function etaKmh(points, vehicleType) {
  const usual = vehicleKmh(vehicleType);
  const seen = observedKmh(points);
  const kmh = seen == null ? usual : 0.6 * seen + 0.4 * usual;
  return Math.min(45, Math.max(8, kmh));
}

// Minutes to cover a road distance at a speed
const minutesFor = (metres, kmh) => (metres / 1000) / kmh * 60;

const validPoint = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng)
  && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && !(lat === 0 && lng === 0);

module.exports = { haversineM, roadM, vehicleKmh, observedKmh, etaKmh, minutesFor, validPoint, ROAD_FACTOR };
