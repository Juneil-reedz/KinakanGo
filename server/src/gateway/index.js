// KinakanGo API Gateway
//
// Every request to /api passes through this one layer before it reaches a
// service. In order, the gateway:
//   1. tags the request with an id (X-Request-Id) and times it
//   2. reads the caller's identity once from the JWT (identity.js)
//   3. applies the gateway-wide rate limit (per signed-in user, else per address)
//   4. looks the path up in the route table (routes.js) and enforces that
//      service's access rule: public, signed-in only, or certain roles only
//   5. routes the request to the service, or answers 404 for an unknown path
// GET /api/gateway/status lists the services and the state of the message
// queue, the Tracking Engine and the search engine.
const crypto = require('crypto');
const router = require('express').Router();
const routes = require('./routes');
const { identify } = require('./identity');
const { limit, ip } = require('../middleware/rateLimit');
const queue = require('../queue');

const MIN = 60 * 1000;
const PER_USER = Number(process.env.GATEWAY_RATE_LIMIT_USER) || 600; // a minute
const PER_IP   = Number(process.env.GATEWAY_RATE_LIMIT_IP)   || 900; // a minute

// 1. request id and timing
router.use((req, res, next) => {
  const given = req.get('x-request-id');
  req.id = given && /^[\w-]{8,64}$/.test(given) ? given : crypto.randomUUID();
  res.set('X-Request-Id', req.id);
  res.set('X-Gateway', 'kinakango');
  next();
});

// 2. identity
router.use(identify);

// 3. gateway-wide rate limit (services that opt out are skipped)
const unlimited = routes.filter(r => r.limit === false).map(r => r.path);
const skip = (req) => unlimited.some(p => req.path === p || req.path.startsWith(p + '/'));
const userLimit = limit({ windowMs: MIN, max: PER_USER, key: r => !skip(r) && r.user && `gw-user:${r.user.id}`,
  message: 'Too many requests. Please slow down and try again in a minute.' });
const ipLimit = limit({ windowMs: MIN, max: PER_IP, key: r => !skip(r) && !r.user && `gw-ip:${ip(r)}`,
  message: 'Too many requests. Please slow down and try again in a minute.' });
router.use(userLimit, ipLimit);

// Gateway status: services behind it and how background jobs are running
router.get('/gateway/status', (_req, res) => {
  res.json({
    gateway: 'kinakango',
    services: routes.map(({ path, service, access }) => ({
      service, path: `/api${path}`, access: Array.isArray(access) ? `roles: ${access.join(', ')}` : access,
    })),
    queue: queue.status(),
    tracking: require('../tracking').status(),
    search: require('../search').status(),
  });
});

// 4 + 5. access rule per service, then route to it
function guard(access) {
  if (access === 'public' || access === 'mixed') return (_req, _res, next) => next();
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: req.authError || 'Missing token' });
    if (Array.isArray(access) && !access.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}

for (const r of routes) router.use(r.path, guard(r.access), r.router);

router.use((req, res) => res.status(404).json({ error: `No API route for ${req.method} ${req.baseUrl}${req.path}` }));

module.exports = router;
