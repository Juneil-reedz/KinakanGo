const { readIdentity } = require('../gateway/identity');

// Guards used inside the services. The API gateway (src/gateway) has already
// read the token for each request, so this only checks its answer; requests
// that reach a router without the gateway (tests, scripts) are checked here.
function authenticate(req, res, next) {
  if (req.user === undefined && req.authError === undefined) {
    const { user, error } = readIdentity(req);
    req.user = user;
    req.authError = error;
  }
  if (!req.user) return res.status(401).json({ error: req.authError || 'Missing token' });
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    next();
  };
}

module.exports = { authenticate, requireRole };
