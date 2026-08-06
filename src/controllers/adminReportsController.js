const usageService = require('../services/usageService');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 365;

/**
 * Parses ?from/&?to= query dates (YYYY-MM-DD or ISO). Defaults to the last 30
 * days and clamps the range to at most 365 days. Returns null when invalid.
 */
function parseRange(query) {
  const now = new Date();
  const to = query.to ? new Date(query.to) : now;
  const from = query.from ? new Date(query.from) : new Date(now.getTime() - 30 * DAY_MS);

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  if (from > to) return null;

  const earliestFrom = new Date(to.getTime() - MAX_RANGE_DAYS * DAY_MS);
  const clampedFrom = from < earliestFrom ? earliestFrom : from;

  return {
    from: clampedFrom.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10)
  };
}

// GET /reports/overview
const getOverview = async (req, res) => {
  const range = parseRange(req.query);
  if (!range) return res.status(400).json({ error: 'Invalid from/to dates' });

  try {
    const overview = await usageService.getOverview(range);
    res.status(200).json(overview);
  } catch (err) {
    console.error('Usage Overview Error:', err);
    res.status(500).json({ error: 'Failed to fetch usage overview' });
  }
};

// GET /reports/user/:id
const getUserUsage = async (req, res) => {
  const userId = parseInt(req.params.id, 10);
  if (!/^\d+$/.test(req.params.id) || Number.isNaN(userId)) {
    return res.status(400).json({ error: 'Invalid user id' });
  }

  const range = parseRange(req.query);
  if (!range) return res.status(400).json({ error: 'Invalid from/to dates' });

  try {
    const usage = await usageService.getUserUsage(userId, range);
    if (!usage) return res.status(404).json({ error: 'User not found' });
    res.status(200).json(usage);
  } catch (err) {
    console.error('User Usage Error:', err);
    res.status(500).json({ error: 'Failed to fetch user usage' });
  }
};

module.exports = { getOverview, getUserUsage };
