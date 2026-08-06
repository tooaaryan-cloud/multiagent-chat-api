/**
 * Normalizes the user_details.allowed_agents column, which may be stored as a
 * real array (jsonb) or as a JSON *string* — spreading a string would splatter
 * it into characters (B16).
 */
const parseAllowedAgents = (allowedAgents) => {
  if (!allowedAgents) return [];
  if (Array.isArray(allowedAgents)) return allowedAgents;

  if (typeof allowedAgents === 'string') {
    try {
      const parsed = JSON.parse(allowedAgents);
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      return [];
    }
  }

  return [];
};

module.exports = { parseAllowedAgents };
