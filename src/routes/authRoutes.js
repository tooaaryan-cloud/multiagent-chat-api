const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const authController = require('../controllers/authController');

// Throttle login attempts — the PIN is the sole credential, so brute-force
// protection has to live here (B11).
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again later.' }
});

router.post('/login', loginLimiter, authController.login);
router.post('/refresh', authController.refresh);
// No isAuthenticated here: logout must still work after the 15-min access
// token expires — the controller falls back to the refresh-token cookie.
router.post('/logout', authController.logout);

module.exports = router;
