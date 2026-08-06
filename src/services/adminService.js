const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const { DB } = require('../config/constants');
const { redisClient } = require('../config/redis');
const sessionManager = require('./sessionManager');

const PIN_PATTERN = /^\d{4}$/;
const VALID_ROLES = ['user', 'admin'];

const validationError = (message) => {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
};

class AdminService {
  constructor() {
    this.pool = new Pool({
      host: DB.host,
      user: DB.user,
      password: DB.password,
      database: DB.database,
      port: DB.port,
      ssl: DB.ssl
    });
    this.schema = (DB.schema || 'public').toLowerCase();
    this.initPromise = null;
  }

  async initTables() {
    // Same memoization idiom as usageService: run the DDL once per process,
    // reusing the in-flight promise; reset on failure to allow retry.
    if (!this.initPromise) {
      this.initPromise = this.runInitTables().catch((error) => {
        this.initPromise = null;
        throw error;
      });
    }
    return this.initPromise;
  }

  async runInitTables() {
    const client = await this.pool.connect();
    try {
      await client.query(`
        ALTER TABLE "${this.schema}".user_details ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ;
      `);
      // bcrypt hashes (hash-pins.js convention) need a text column — widen the
      // legacy bigint pin column. No-op once converted; existing digits survive.
      await client.query(`
        ALTER TABLE "${this.schema}".user_details ALTER COLUMN pin TYPE text USING pin::text;
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS "${this.schema}".admin_audit_log (
          id SERIAL PRIMARY KEY,
          admin_id INT NOT NULL,
          action VARCHAR(60) NOT NULL,
          target_type VARCHAR(40),
          target_id VARCHAR(120),
          details JSONB,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS admin_audit_log_created
        ON "${this.schema}".admin_audit_log (created_at DESC);
      `);
      return true;
    } catch (error) {
      console.error('[AdminService] Error initializing tables:', error);
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Records one admin action. Fire-and-forget: never throws — an audit
   * failure must never break the action being audited.
   */
  async logAction({ adminId, action, targetType, targetId, details }) {
    try {
      await this.initTables();
      await this.pool.query(
        `INSERT INTO "${this.schema}".admin_audit_log
         (admin_id, action, target_type, target_id, details)
         VALUES ($1, $2, $3, $4, $5)`,
        [adminId, action, targetType || null, targetId || null, details ? JSON.stringify(details) : null]
      );
    } catch (error) {
      console.warn('[AdminService] Failed to log audit action:', error.message);
    }
  }

  async getAuditLog({ limit = 50 } = {}) {
    await this.initTables();
    const result = await this.pool.query(
      `SELECT a.id, a.admin_id, u.name AS admin_name, a.action, a.target_type, a.target_id, a.details, a.created_at
       FROM "${this.schema}".admin_audit_log a
       LEFT JOIN "${this.schema}".user_details u ON u.id = a.admin_id
       ORDER BY a.created_at DESC
       LIMIT $1`,
      [limit]
    );
    return result.rows;
  }

  async listActiveSessions() {
    await this.initTables();
    // NEVER select refresh_token_hash here — it must not reach an admin payload.
    const result = await this.pool.query(
      `SELECT s.id, s.user_id, u.name, s.created_at, s.expires_at, s.metadata
       FROM "${this.schema}".auth_sessions s
       LEFT JOIN "${this.schema}".user_details u ON u.id = s.user_id
       WHERE s.status = 'active' AND s.expires_at > now()
       ORDER BY s.created_at DESC`
    );
    return result.rows;
  }

  async createUser({ name, pin, role, allowed_agents }) {
    await this.initTables();

    if (typeof name !== 'string' || !name.trim()) {
      throw validationError('Name must be a non-empty string');
    }
    if (!PIN_PATTERN.test(String(pin || ''))) {
      throw validationError('PIN must be exactly 4 digits');
    }
    if (!VALID_ROLES.includes(role)) {
      throw validationError("Role must be 'user' or 'admin'");
    }
    const agents = Array.isArray(allowed_agents) ? allowed_agents : [];

    const hashedPin = await bcrypt.hash(String(pin), 10);
    // user_details.id has no sequence/default in this schema — assign MAX+1 inline.
    const result = await this.pool.query(
      `INSERT INTO "${this.schema}".user_details (id, name, pin, role, allowed_agents)
       VALUES ((SELECT COALESCE(MAX(id), 0) + 1 FROM "${this.schema}".user_details), $1, $2, $3, $4)
       RETURNING id, name, role`,
      [name.trim(), hashedPin, role, JSON.stringify(agents)]
    );
    return result.rows[0];
  }

  async setUserDisabled(userId, disabled) {
    await this.initTables();
    const result = await this.pool.query(
      `UPDATE "${this.schema}".user_details
       SET disabled_at = ${disabled ? 'now()' : 'NULL'}
       WHERE id = $1
       RETURNING id`,
      [userId]
    );
    if (!result.rowCount) return false;

    if (disabled) {
      await sessionManager.revokeUserSessions(userId);
    }
    return true;
  }

  async resetUserPin(userId, pin) {
    await this.initTables();
    if (!PIN_PATTERN.test(String(pin || ''))) {
      throw validationError('PIN must be exactly 4 digits');
    }

    const hashedPin = await bcrypt.hash(String(pin), 10);
    const result = await this.pool.query(
      `UPDATE "${this.schema}".user_details SET pin = $1 WHERE id = $2 RETURNING id`,
      [hashedPin, userId]
    );
    if (!result.rowCount) return false;

    await sessionManager.revokeUserSessions(userId);
    return true;
  }

  async getHealth() {
    let db = 'ok';
    try {
      await this.pool.query('SELECT 1');
    } catch (error) {
      console.error('[AdminService] Health check DB probe failed:', error.message);
      db = 'down';
    }

    return {
      db,
      redis: redisClient.isOpen ? 'connected' : 'disconnected',
      uptimeSeconds: Math.floor(process.uptime()),
      vertexIndexConfigured: Boolean(process.env.INDEX_ID)
    };
  }
}

module.exports = new AdminService();
