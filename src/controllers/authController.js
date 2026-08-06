const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { DB, REFRESH_TOKEN_EXPIRY_MINUTES, ACCESS_TOKEN_EXPIRY_MS } = require('../config/constants');
const sessionManager = require('../services/sessionManager');

const pool = new Pool({
  host: DB.host,
  user: DB.user,
  password: DB.password,
  database: DB.database,
  port: DB.port,
  ssl: DB.ssl
});

const schema = DB.schema.toLowerCase();

// B27: `secure` + sameSite:'none' cookies are rejected over plain http://localhost,
// which silently breaks dev login. Prod keeps the strict cross-site attributes.
const IS_PROD = process.env.NODE_ENV === 'production';
const BASE_COOKIE_ATTRS = IS_PROD
  ? { secure: true, sameSite: 'none' }
  : { secure: false, sameSite: 'lax' };

const login = async (req, res) => {
  const { pin } = req.body;

  if (!pin) {
    return res.status(400).json({ error: 'PIN is required' });
  }

  try {
    // PINs are bcrypt-hashed at rest, so we can't look up `WHERE pin = $1`.
    // Fetch candidates and compare. Rows still storing a legacy plaintext PIN
    // (pre-migration) are matched directly until scripts/hash-pins.js has run.
    const result = await pool.query(`SELECT id, name, pin, allowed_agents, role, disabled_at FROM ${schema}.user_details`);

    let user = null;
    for (const row of result.rows) {
      const stored = row.pin || '';
      const match = stored.startsWith('$2')
        ? await bcrypt.compare(String(pin), stored)
        : stored === String(pin);
      if (match) {
        user = row;
        break;
      }
    }

    if (!user) {
      return res.status(401).json({ error: 'Invalid PIN' });
    }

    if (user.disabled_at) {
      return res.status(403).json({ error: 'Account disabled. Contact an administrator.' });
    }

    // Create DB Session
    const metadata = {
      userAgent: req.headers['user-agent'],
      ip: req.ip
    };
    const { session, refreshToken } = await sessionManager.createAuthSession(user.id, metadata);

    // Generate Access Token
    const accessToken = sessionManager.generateAccessToken({
      userId: user.id,
      sessionId: session.id,
      role: user.role
    });

    // Set Cookies
    res.cookie('accessToken', accessToken, {
      ...BASE_COOKIE_ATTRS,
      httpOnly: true,
      maxAge: ACCESS_TOKEN_EXPIRY_MS
    });

    res.cookie('refreshToken', refreshToken, {
      ...BASE_COOKIE_ATTRS,
      httpOnly: true,
      maxAge: REFRESH_TOKEN_EXPIRY_MINUTES * 60 * 1000
    });

    // Double-submit CSRF token: readable by the SPA, echoed back as X-CSRF-Token (B17)
    res.cookie('csrfToken', crypto.randomBytes(32).toString('hex'), {
      ...BASE_COOKIE_ATTRS,
      httpOnly: false,
      maxAge: REFRESH_TOKEN_EXPIRY_MINUTES * 60 * 1000
    });

    res.status(200).json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        allowed_agents: user.allowed_agents,
        role: user.role
      }
    });
  } catch (err) {
    console.error('Login Error:', err);
    res.status(500).json({ error: 'Authentication failed' });
  }
};

const refresh = async (req, res) => {
  const oldRefreshToken = req.cookies.refreshToken;

  if (!oldRefreshToken) {
    return res.status(401).json({ error: 'Refresh token missing' });
  }

  try {
    const { session, newRefreshToken } = await sessionManager.refreshAuthSession(oldRefreshToken);

    const accessToken = sessionManager.generateAccessToken({
      userId: session.user_id,
      sessionId: session.id,
      role: session.role
    });

    res.cookie('accessToken', accessToken, {
      ...BASE_COOKIE_ATTRS,
      httpOnly: true,
      maxAge: ACCESS_TOKEN_EXPIRY_MS
    });

    res.cookie('refreshToken', newRefreshToken, {
      ...BASE_COOKIE_ATTRS,
      httpOnly: true,
      maxAge: REFRESH_TOKEN_EXPIRY_MINUTES * 60 * 1000
    });

    // Rotate the CSRF token alongside the session tokens
    res.cookie('csrfToken', crypto.randomBytes(32).toString('hex'), {
      ...BASE_COOKIE_ATTRS,
      httpOnly: false,
      maxAge: REFRESH_TOKEN_EXPIRY_MINUTES * 60 * 1000
    });

    res.status(200).json({ success: true });
  } catch (err) {
    console.error('Refresh Error:', err.message);
    // A failed refresh must not leave dead cookies behind
    const cookieAttrs = { ...BASE_COOKIE_ATTRS, httpOnly: true };
    res.clearCookie('accessToken', cookieAttrs);
    res.clearCookie('refreshToken', cookieAttrs);
    res.clearCookie('csrfToken', { ...cookieAttrs, httpOnly: false });
    res.status(401).json({ error: 'Session expired' });
  }
};

const logout = async (req, res) => {
  // This route is unauthenticated (see authRoutes), so revoke by sessionId
  // when present, otherwise look the session up via the refresh-token cookie.
  // Any failure still ends with cookies cleared and a 200.
  try {
    const sessionId = req.user?.sessionId;
    if (sessionId) {
      await sessionManager.revokeSession(sessionId);
    } else {
      const refreshToken = req.cookies?.refreshToken;
      if (refreshToken) {
        const session = await sessionManager.getSessionByRefreshToken(refreshToken);
        if (session) {
          await sessionManager.revokeSession(session.id);
        }
      }
    }
  } catch (err) {
    console.error('Logout Error:', err);
  }

  const cookieAttrs = { ...BASE_COOKIE_ATTRS, httpOnly: true };
  res.clearCookie('accessToken', cookieAttrs);
  res.clearCookie('refreshToken', cookieAttrs);
  res.clearCookie('csrfToken', { ...cookieAttrs, httpOnly: false });

  res.status(200).json({ success: true, message: 'Logged out successfully' });
};

module.exports = { login, refresh, logout };
