const { Pool } = require('pg');
const { DB } = require('../config/constants');
const { parseAllowedAgents } = require('../utils/parseAllowedAgents');
const adminService = require('../services/adminService');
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

const getAgentsByIds = async (agentIds) => {
  if (agentIds.length === 0) return [];

  const agentsResult = await pool.query(
    `SELECT id, name, type FROM ${schema}.agents WHERE id = ANY($1::text[])`,
    [agentIds]
  );

  const sortIndex = new Map(agentIds.map((id, index) => [id, index]));
  return agentsResult.rows.sort(
    (a, b) => sortIndex.get(String(a.id)) - sortIndex.get(String(b.id))
  );
};

// API 1: Get User List
const getUsers = async (req, res) => {
  // B29: validate pagination so bad values can't break the SQL (500) or scan unbounded
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
  const { search = '' } = req.query;
  const offset = (page - 1) * limit;

  try {
    let query = `SELECT id, name, allowed_agents, disabled_at FROM ${schema}.user_details`;
    let countQuery = `SELECT COUNT(*) FROM ${schema}.user_details`;
    const params = [];

    if (search) {
      query += ` WHERE name ILIKE $1`;
      countQuery += ` WHERE name ILIKE $1`;
      params.push(`%${search}%`);
    }

    query += ` ORDER BY name ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const queryParams = [...params, limit, offset];

    const result = await pool.query(query, queryParams);
    const countResult = await pool.query(countQuery, params);

    const total = parseInt(countResult.rows[0].count);

    res.status(200).json({
      data: result.rows.map(row => ({
        ...row,
        allowed_agents: parseAllowedAgents(row.allowed_agents)
      })),
      total,
      page,
      totalPages: Math.ceil(total / limit)
    });
  } catch (err) {
    console.error('Get Users Error:', err);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
};

// API 2: Get All Agents
const getAgents = async (req, res) => {
  try {
    const query = `SELECT id, name, type FROM ${schema}.agents ORDER BY name ASC`;
    const result = await pool.query(query);
    res.status(200).json(result.rows);
  } catch (err) {
    console.error('Get Agents Error:', err);
    res.status(500).json({ error: 'Failed to fetch agents' });
  }
};

// API 3: Update User Allowed Agents
const updateUserAgents = async (req, res) => {
  const { userId } = req.body;
  const requestedAgents = req.body.allowed_agent ?? req.body.allowed_agents;

  if (!userId || !Array.isArray(requestedAgents)) {
    return res.status(400).json({ error: 'User ID and allowed_agent array are required' });
  }

  try {
    const userResult = await pool.query(`SELECT id FROM ${schema}.user_details WHERE id = $1`, [userId]);
    if (userResult.rowCount === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Ensure we only save canonical agents that actually exist
    const agentIds = requestedAgents.map(a => typeof a === 'object' && a !== null ? (a.id || a.agentId) : a);
    const canonicalAgents = await getAgentsByIds(agentIds);

    if (canonicalAgents.length !== agentIds.length) {
        const foundIds = new Set(canonicalAgents.map(a => String(a.id)));
        const missingIds = agentIds.filter(id => !foundIds.has(String(id)));
        return res.status(400).json({
            error: 'One or more selected agents are no longer available',
            invalidAgentIds: missingIds
        });
    }

    const query = `UPDATE ${schema}.user_details SET allowed_agents = $1 WHERE id = $2 RETURNING id, allowed_agents`;
    await pool.query(query, [JSON.stringify(canonicalAgents), userId]);

    adminService.logAction({
      adminId: req.user.id,
      action: 'update_agents',
      targetType: 'user',
      targetId: String(userId),
      details: { allowed_agents: canonicalAgents }
    });

    res.status(200).json({ success: true, message: 'User agents updated successfully' });
  } catch (err) {
    console.error('Update User Agents Error:', err);
    res.status(500).json({ error: 'Failed to update user agents' });
  }
};

// API 4: Add New Agent
const addAgent = async (req, res) => {
  const { id, name, type } = req.body;

  if (!id || !name || !type) {
    return res.status(400).json({ error: 'ID, name, and type are required' });
  }

  try {
    const query = `
      INSERT INTO ${schema}.agents (id, name, type)
      VALUES ($1, $2, $3)
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        type = EXCLUDED.type,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *
    `;
    const result = await pool.query(query, [id, name, type]);

    adminService.logAction({
      adminId: req.user.id,
      action: 'add_agent',
      targetType: 'agent',
      targetId: id,
      details: { name, type }
    });

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Add Agent Error:', err);
    res.status(500).json({ error: 'Failed to add agent' });
  }
};

// API 5: List Active Sessions
const listSessions = async (req, res) => {
  try {
    const sessions = await adminService.listActiveSessions();
    res.status(200).json(sessions);
  } catch (err) {
    console.error('List Sessions Error:', err);
    res.status(500).json({ error: 'Failed to fetch sessions' });
  }
};

// API 6: Revoke One Session
const revokeSession = async (req, res) => {
  const { id } = req.params;

  if (!/^\d+$/.test(String(id))) {
    return res.status(400).json({ error: 'Session ID must be numeric' });
  }

  try {
    await sessionManager.revokeSession(id);

    adminService.logAction({
      adminId: req.user.id,
      action: 'revoke_session',
      targetType: 'session',
      targetId: String(id),
      details: null
    });

    res.status(200).json({ success: true, message: 'Session revoked' });
  } catch (err) {
    console.error('Revoke Session Error:', err);
    res.status(500).json({ error: 'Failed to revoke session' });
  }
};

// API 7: Admin Audit Log
const getAuditLog = async (req, res) => {
  try {
    const entries = await adminService.getAuditLog({ limit: 50 });
    res.status(200).json(entries);
  } catch (err) {
    console.error('Get Audit Log Error:', err);
    res.status(500).json({ error: 'Failed to fetch audit log' });
  }
};

// API 8: Create User
const createUser = async (req, res) => {
  const { name, pin, role, allowed_agents } = req.body;

  try {
    const user = await adminService.createUser({ name, pin, role, allowed_agents });

    adminService.logAction({
      adminId: req.user.id,
      action: 'create_user',
      targetType: 'user',
      targetId: String(user.id),
      details: { name: user.name, role: user.role }
    });

    res.status(201).json(user);
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) console.error('Create User Error:', err);
    res.status(status).json({ error: status < 500 ? err.message : 'Failed to create user' });
  }
};

// API 9: Disable / Enable User
const setUserDisabled = async (req, res) => {
  const { id } = req.params;
  const { disabled } = req.body;

  if (typeof disabled !== 'boolean') {
    return res.status(400).json({ error: 'disabled must be a boolean' });
  }

  try {
    const userResult = await pool.query(`SELECT id FROM ${schema}.user_details WHERE id = $1`, [id]);
    if (userResult.rowCount === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    await adminService.setUserDisabled(id, disabled);

    adminService.logAction({
      adminId: req.user.id,
      action: disabled ? 'disable_user' : 'enable_user',
      targetType: 'user',
      targetId: String(id),
      details: null
    });

    res.status(200).json({ success: true, disabled });
  } catch (err) {
    console.error('Set User Disabled Error:', err);
    res.status(500).json({ error: 'Failed to update user status' });
  }
};

// API 10: Reset User PIN
const resetUserPin = async (req, res) => {
  const { id } = req.params;
  const { pin } = req.body;

  try {
    const userResult = await pool.query(`SELECT id FROM ${schema}.user_details WHERE id = $1`, [id]);
    if (userResult.rowCount === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    await adminService.resetUserPin(id, pin);

    // Never log the PIN itself
    adminService.logAction({
      adminId: req.user.id,
      action: 'reset_pin',
      targetType: 'user',
      targetId: String(id),
      details: null
    });

    res.status(200).json({ success: true, message: 'PIN reset successfully' });
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) console.error('Reset User PIN Error:', err);
    res.status(status).json({ error: status < 500 ? err.message : 'Failed to reset PIN' });
  }
};

// API 11: Health
const getHealth = async (req, res) => {
  try {
    const health = await adminService.getHealth();
    res.status(200).json(health);
  } catch (err) {
    console.error('Get Health Error:', err);
    res.status(500).json({ error: 'Failed to fetch health' });
  }
};

module.exports = {
  getUsers,
  getAgents,
  updateUserAgents,
  addAgent,
  listSessions,
  revokeSession,
  getAuditLog,
  createUser,
  setUserDisabled,
  resetUserPin,
  getHealth
};
