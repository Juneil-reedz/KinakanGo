const jwt = require('jsonwebtoken');

// Reads the caller's identity from the "Authorization: Bearer <token>" header.
// The gateway runs this once per request, so every service behind it gets the
// same answer: req.user is set for a valid token, req.authError explains a
// missing, bad or expired one.
function readIdentity(req) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return { error: 'Missing token' };
  try {
    return { user: jwt.verify(header.slice(7), process.env.JWT_SECRET) };
  } catch {
    return { error: 'Invalid or expired token' };
  }
}

function identify(req, _res, next) {
  const { user, error } = readIdentity(req);
  req.user = user;
  req.authError = error;
  next();
}

module.exports = { readIdentity, identify };
