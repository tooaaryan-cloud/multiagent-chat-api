const crypto = require('crypto');

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Login is exempt: the CSRF cookie is only issued *by* a successful login.
const EXEMPT_PATHS = new Set(['/api/auth/login']);

/**
 * Double-submit-cookie CSRF protection (B17).
 * The server sets a readable `csrfToken` cookie at login/refresh; the SPA
 * echoes it back in the `X-CSRF-Token` header. Cross-site attackers can send
 * the cookies but cannot read them, so they can't produce the header.
 */
const csrfProtection = (req, res, next) => {
  if (!MUTATING_METHODS.has(req.method)) return next();
  if (EXEMPT_PATHS.has(req.path)) return next();

  const cookieToken = req.cookies?.csrfToken;
  const headerToken = req.headers['x-csrf-token'];

  const valid = cookieToken
    && headerToken
    && cookieToken.length === headerToken.length
    && crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken));

  if (!valid) {
    return res.status(403).json({ error: 'Forbidden: CSRF token missing or invalid' });
  }

  next();
};

module.exports = { csrfProtection };
