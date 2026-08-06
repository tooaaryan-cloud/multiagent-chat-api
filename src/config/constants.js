require('dotenv').config();
const fs = require('fs');

// Default the Vertex AI location once at config load. The ADK weather agent
// reads GOOGLE_CLOUD_LOCATION from the env directly, and this module is
// required before any route/service in src/index.js, so it lands in time.
process.env.GOOGLE_CLOUD_LOCATION = process.env.GOOGLE_CLOUD_LOCATION || 'us-central1';

/**
 * Trims whitespace and one layer of surrounding quotes from env values (B28).
 * Deliberately does NOT strip inner quotes/commas — that silently mangles
 * legitimate secrets.
 */
function sanitizeEnv(value, defaultValue = '') {
  if (!value) return defaultValue;
  const trimmed = value.toString().trim().replace(/^["']+|["']+$/g, '');
  return trimmed || defaultValue;
}

/**
 * Builds the DB TLS config once, shared by every pg Pool (B18).
 * - DB_SSL_CA: path to the server CA cert → proper verification.
 * - DB_SSL_REJECT_UNAUTHORIZED=true: verify with system CAs when no CA file is given.
 * Otherwise verification is off and we warn loudly at startup.
 */
function buildDbSsl() {
  if (process.env.DB_SSL_CA) {
    return { ca: fs.readFileSync(process.env.DB_SSL_CA, 'utf8'), rejectUnauthorized: true };
  }
  const reject = process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true';
  if (!reject) {
    console.warn('[Config] WARNING: DB TLS certificate verification is DISABLED. Set DB_SSL_CA or DB_SSL_REJECT_UNAUTHORIZED=true to enable it.');
  }
  return { rejectUnauthorized: reject };
}

/**
 * Parses ACCESS_TOKEN_EXPIRY into milliseconds for cookie maxAge (R14).
 * Accepts the same shapes as jsonwebtoken's expiresIn: a plain number
 * (seconds, per sessionManager's numeric-string guard) or a '<n><unit>'
 * string with an s/m/h/d suffix.
 */
function parseExpiryMs(value) {
  const match = /^(\d+)\s*([smhd])?$/.exec(String(value).trim());
  if (!match) return 15 * 60 * 1000; // fall back to the 15m default
  const amount = parseInt(match[1], 10);
  const multipliers = { s: 1000, m: 60 * 1000, h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000 };
  return amount * (multipliers[match[2] || 's']);
}

// Fail fast: never boot without real JWT secrets (no hardcoded fallbacks).
if (!process.env.JWT_SECRET || !process.env.JWT_REFRESH_SECRET) {
  throw new Error('FATAL: JWT_SECRET and JWT_REFRESH_SECRET must be set in the environment');
}

const ACCESS_TOKEN_EXPIRY = sanitizeEnv(process.env.ACCESS_TOKEN_EXPIRY, '15m');

module.exports = {
  PORT: process.env.PORT || 5001,
  MAIL_KEY: process.env.AGENTMAIL_API_KEY,
  INBOX_ID: process.env.INBOX_ID,
  MAIL_RECIPIENT: process.env.MAIL_RECIPIENT,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT,
  GOOGLE_CLOUD_LOCATION: process.env.GOOGLE_CLOUD_LOCATION || 'us-central1',
  getVertexPredictUrl: function(modelId) {
    const loc = process.env.GOOGLE_CLOUD_LOCATION || 'us-central1';
    const project = process.env.GOOGLE_CLOUD_PROJECT;
    if (loc === 'global') {
      return `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/${modelId}:predict`;
    }
    return `https://${loc}-aiplatform.googleapis.com/v1/projects/${project}/locations/${loc}/publishers/google/models/${modelId}:predict`;
  },
  EMBEDDING_MODEL: process.env.EMBEDDING_MODEL || 'gemini-embedding-001',
  // Must match the vector(N) column in ingestion/vectorStoreService.js
  EMBEDDING_DIMENSIONS: parseInt(process.env.EMBEDDING_DIMENSIONS || '') || 3072,
  // Usage metering: how many LLM tokens make up one credit (usageService.js)
  TOKENS_PER_CREDIT: parseInt(process.env.TOKENS_PER_CREDIT || '') || 1000,
  CORS_ORIGIN: process.env.CORS_ORIGIN 
    ? process.env.CORS_ORIGIN.replace(/[\[\]'"]/g, '').split(',').map(s => s.trim()) 
    : [
        'http://localhost:5173', 
        'http://127.0.0.1:5173'
      ],

  // Authentication Settings
  JWT_SECRET: sanitizeEnv(process.env.JWT_SECRET),
  JWT_REFRESH_SECRET: sanitizeEnv(process.env.JWT_REFRESH_SECRET),
  ACCESS_TOKEN_EXPIRY,
  ACCESS_TOKEN_EXPIRY_MS: parseExpiryMs(ACCESS_TOKEN_EXPIRY),
  
  // Prefer Minutes (per latest requirement), but check both
  REFRESH_TOKEN_EXPIRY_MINUTES: parseInt(sanitizeEnv(process.env.REFRESH_TOKEN_EXPIRY_MINUTES || '')) || 30,

  AI_API_BASE: process.env.AI_API_BASE || 'http://localhost:8000',
  DB: {
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    schema: process.env.DB_SCHEMA || 'public',
    port: process.env.DB_PORT || 5432,
    table: process.env.DB_TABLE,
    ssl: buildDbSsl()
  },
  GCS_BUCKET: process.env.GCS_BUCKET,
  VECTOR_SEARCH: {
    apiEndpoint: process.env.API_ENDPOINT,
    indexEndpoint: process.env.INDEX_ENDPOINT,
    deployedIndexId: process.env.DEPLOYED_INDEX_ID,
    indexId: process.env.INDEX_ID
  },
  REDIS: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: process.env.REDIS_PORT || 6379,
    password: process.env.REDIS_PASSWORD || ''
  }
};
