const { Pool } = require('pg');
const { DB, TOKENS_PER_CREDIT } = require('../config/constants');

// pg returns NUMERIC and bigint (COUNT/SUM) as strings — normalize to numbers.
const num = (value) => Number(value) || 0;

class UsageService {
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
    // Same memoization idiom as videoV2VectorStore: run the DDL once per
    // process, reusing the in-flight promise; reset on failure to allow retry.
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
        CREATE TABLE IF NOT EXISTS "${this.schema}".usage_events (
          id SERIAL PRIMARY KEY,
          user_id INT NOT NULL,
          feature VARCHAR(40) NOT NULL,
          model VARCHAR(80),
          prompt_tokens INT NOT NULL DEFAULT 0,
          completion_tokens INT NOT NULL DEFAULT 0,
          total_tokens INT NOT NULL DEFAULT 0,
          credits NUMERIC(12,3) NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS usage_events_user_created
        ON "${this.schema}".usage_events (user_id, created_at);
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS usage_events_created
        ON "${this.schema}".usage_events (created_at);
      `);
      return true;
    } catch (error) {
      console.error('[UsageService] Error initializing tables:', error);
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Records one AI call. Fire-and-forget: never throws — a metering failure
   * must never break the feature being metered.
   */
  async logUsage({ userId, feature, model, usageMetadata }) {
    try {
      if (!userId || !usageMetadata) return;
      const promptTokens = usageMetadata.promptTokenCount || 0;
      const completionTokens = usageMetadata.candidatesTokenCount || 0;
      // Some responses omit totalTokenCount — fall back to the parts sum.
      const totalTokens = usageMetadata.totalTokenCount ?? (promptTokens + completionTokens);
      if (!totalTokens) return;

      await this.initTables();
      const credits = totalTokens / TOKENS_PER_CREDIT;
      await this.pool.query(
        `INSERT INTO "${this.schema}".usage_events
         (user_id, feature, model, prompt_tokens, completion_tokens, total_tokens, credits)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [userId, feature, model || null, promptTokens, completionTokens, totalTokens, credits]
      );
    } catch (error) {
      console.warn('[UsageService] Failed to log usage:', error.message);
    }
  }

  /**
   * Wraps a generateContentStream so the usageMetadata carried on the final
   * chunk is logged once after the stream ends. Chunks pass through untouched.
   */
  async *wrapStream(stream, context) {
    let usageMetadata = null;
    for await (const chunk of stream) {
      if (chunk.usageMetadata) usageMetadata = chunk.usageMetadata;
      yield chunk;
    }
    await this.logUsage({ ...context, usageMetadata });
  }

  // `to` is inclusive — the range ends at the start of the next day.
  async getOverview({ from, to }) {
    await this.initTables();
    const rangeFilter = `created_at >= $1::timestamptz AND created_at < ($2::date + INTERVAL '1 day')`;

    const totalsResult = await this.pool.query(
      `SELECT
         COALESCE(SUM(credits), 0) AS credits,
         COALESCE(SUM(total_tokens), 0) AS tokens,
         COUNT(*) AS requests,
         COUNT(DISTINCT user_id) AS active_users
       FROM "${this.schema}".usage_events
       WHERE ${rangeFilter}`,
      [from, to]
    );

    const byUserResult = await this.pool.query(
      `SELECT
         e.user_id,
         u.name,
         COALESCE(SUM(e.credits), 0) AS credits,
         COALESCE(SUM(e.total_tokens), 0) AS tokens,
         COUNT(*) AS requests
       FROM "${this.schema}".usage_events e
       LEFT JOIN "${this.schema}".user_details u ON u.id = e.user_id
       WHERE ${rangeFilter}
       GROUP BY e.user_id, u.name
       ORDER BY credits DESC`,
      [from, to]
    );

    const dailyResult = await this.pool.query(
      `SELECT
         created_at::date::text AS date,
         feature,
         COALESCE(SUM(credits), 0) AS credits,
         COUNT(*) AS requests
       FROM "${this.schema}".usage_events
       WHERE ${rangeFilter}
       GROUP BY created_at::date, feature
       ORDER BY date ASC, feature ASC`,
      [from, to]
    );

    const byFeatureResult = await this.pool.query(
      `SELECT
         feature,
         COALESCE(SUM(credits), 0) AS credits,
         COUNT(*) AS requests
       FROM "${this.schema}".usage_events
       WHERE ${rangeFilter}
       GROUP BY feature
       ORDER BY credits DESC`,
      [from, to]
    );

    const totalsRow = totalsResult.rows[0];
    return {
      totals: {
        credits: num(totalsRow.credits),
        tokens: num(totalsRow.tokens),
        requests: num(totalsRow.requests),
        activeUsers: num(totalsRow.active_users)
      },
      byUser: byUserResult.rows.map(row => ({
        user_id: num(row.user_id),
        name: row.name || null,
        credits: num(row.credits),
        tokens: num(row.tokens),
        requests: num(row.requests)
      })),
      daily: dailyResult.rows.map(row => ({
        date: row.date,
        feature: row.feature,
        credits: num(row.credits),
        requests: num(row.requests)
      })),
      byFeature: byFeatureResult.rows.map(row => ({
        feature: row.feature,
        credits: num(row.credits),
        requests: num(row.requests)
      }))
    };
  }

  async getUserUsage(userId, { from, to }) {
    await this.initTables();
    const rangeFilter = `user_id = $1 AND created_at >= $2::timestamptz AND created_at < ($3::date + INTERVAL '1 day')`;

    const userResult = await this.pool.query(
      `SELECT id, name FROM "${this.schema}".user_details WHERE id = $1`,
      [userId]
    );
    if (!userResult.rows.length) return null;

    const totalsResult = await this.pool.query(
      `SELECT
         COALESCE(SUM(credits), 0) AS credits,
         COALESCE(SUM(total_tokens), 0) AS tokens,
         COUNT(*) AS requests
       FROM "${this.schema}".usage_events
       WHERE ${rangeFilter}`,
      [userId, from, to]
    );

    const byFeatureResult = await this.pool.query(
      `SELECT
         feature,
         COALESCE(SUM(credits), 0) AS credits,
         COUNT(*) AS requests
       FROM "${this.schema}".usage_events
       WHERE ${rangeFilter}
       GROUP BY feature
       ORDER BY credits DESC`,
      [userId, from, to]
    );

    const dailyResult = await this.pool.query(
      `SELECT
         created_at::date::text AS date,
         feature,
         COALESCE(SUM(credits), 0) AS credits,
         COUNT(*) AS requests
       FROM "${this.schema}".usage_events
       WHERE ${rangeFilter}
       GROUP BY created_at::date, feature
       ORDER BY date ASC, feature ASC`,
      [userId, from, to]
    );

    const totalsRow = totalsResult.rows[0];
    return {
      user: { id: num(userResult.rows[0].id), name: userResult.rows[0].name },
      totals: {
        credits: num(totalsRow.credits),
        tokens: num(totalsRow.tokens),
        requests: num(totalsRow.requests)
      },
      byFeature: byFeatureResult.rows.map(row => ({
        feature: row.feature,
        credits: num(row.credits),
        requests: num(row.requests)
      })),
      daily: dailyResult.rows.map(row => ({
        date: row.date,
        feature: row.feature,
        credits: num(row.credits),
        requests: num(row.requests)
      }))
    };
  }
}

module.exports = new UsageService();
