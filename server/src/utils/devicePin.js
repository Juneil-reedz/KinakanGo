// A map pin taken from the user's own device (the browser's "Allow location").
// Only a pin in and around Bongao, Tawi-Tawi is kept: anything else (a laptop
// far away, a made-up value) is ignored and the written address is used instead.
const AREA = { minLat: 4.85, maxLat: 5.25, minLng: 119.55, maxLng: 120.0 };

// [lat, lng] rounded to about 1 m, or null
function devicePin(lat, lng) {
  const a = Number(lat), b = Number(lng);
  if (lat == null || lng == null || lat === '' || lng === '' || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (a < AREA.minLat || a > AREA.maxLat || b < AREA.minLng || b > AREA.maxLng) return null;
  return [Math.round(a * 1e7) / 1e7, Math.round(b * 1e7) / 1e7];
}

module.exports = { devicePin, AREA };
