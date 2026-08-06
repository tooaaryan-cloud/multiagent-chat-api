const { Pool } = require('pg');
const { DB, EMBEDDING_DIMENSIONS } = require('../../config/constants');

// Table names are interpolated as SQL identifiers — restrict to a safe
// charset so a crafted name can't break out of the quoting (B5).
function assertValidTableName(name) {
  if (!name || !/^[a-z0-9_]+$/.test(name)) {
    throw new Error(`Invalid table name: ${name}`);
  }
}

class VectorStoreService {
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
    this.table = (DB.table || '').toLowerCase();
  }

  /**
   * Dynamically creates a new vector table for a new agent.
   */
  async createTable(tableName) {
    assertValidTableName(tableName);
    const client = await this.pool.connect();
    const fullTable = `"${this.schema}"."${tableName.toLowerCase()}"`;
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS ${fullTable} (
          id SERIAL PRIMARY KEY,
          content TEXT NOT NULL,
          department TEXT,
          document_name TEXT,
          summary TEXT,
          embedding vector(${EMBEDDING_DIMENSIONS})
        );
      `);
      return true;
    } finally {
      client.release();
    }
  }

  /**
   * Drops a vector table — best-effort rollback when ingestion fails mid-pipeline.
   */
  async dropTable(tableName) {
    assertValidTableName(tableName);
    const fullTable = `"${this.schema}"."${tableName.toLowerCase()}"`;
    await this.pool.query(`DROP TABLE IF EXISTS ${fullTable}`);
    return true;
  }

  /**
   * Saves a batch of embedded chunks to a specific AlloyDB table.
   */
  async saveChunks(embeddedChunks, tableName) {
    assertValidTableName(tableName);
    const client = await this.pool.connect();
    const fullTable = `"${this.schema}"."${tableName.toLowerCase()}"`;
    
    try {
      await client.query('BEGIN');
      
      for (const chunk of embeddedChunks) {
        const query = `
          INSERT INTO ${fullTable} (content, department, document_name, summary, embedding)
          VALUES ($1, $2, $3, $4, $5)
        `;
        const values = [
          chunk.content,
          chunk.metadata.department,
          chunk.metadata.document_name,
          chunk.metadata.summary,
          `[${chunk.embedding.join(',')}]`
        ];
        await client.query(query, values);
      }
      
      await client.query('COMMIT');
      return { success: true, count: embeddedChunks.length };
    } catch (err) {
      await client.query('ROLLBACK');
      console.error(`[VectorStore] Error saving chunks to ${tableName}:`, err);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Performs semantic search in a specific AlloyDB table.
   */
  async semanticSearch(queryVector, tableName, limit = 5) {
    const targetTable = tableName || this.table;
    if (!targetTable) {
      throw new Error('VectorStore semanticSearch: No table name provided');
    }
    assertValidTableName(targetTable.toLowerCase());
    const fullTable = `"${this.schema}"."${targetTable.toLowerCase()}"`;
    const query = `
      SELECT content, department, document_name, summary, 
             (embedding <=> $1) as distance 
      FROM ${fullTable}
      ORDER BY distance ASC 
      LIMIT $2;
    `;
    
    const res = await this.pool.query(query, [`[${queryVector.join(',')}]`, limit]);
    return res.rows;
  }

  /**
   * Retrieves specific chunks by their IDs from a table.
   */
  async getChunksByIds(ids, tableName) {
    const targetTable = tableName || this.table;
    assertValidTableName(targetTable.toLowerCase());
    const fullTable = `"${this.schema}"."${targetTable.toLowerCase()}"`;
    
    // B34: only fully-numeric IDs are document chunks. Video frame IDs like
    // "<videoId>_f3" must be dropped entirely — parseInt would partially parse
    // a numeric prefix into a bogus integer (cross-contamination).
    const intIds = ids
      .filter(id => /^\d+$/.test(String(id)))
      .map(id => parseInt(id, 10));
    
    if (intIds.length === 0) return [];

    const query = `
      SELECT id, content, department, document_name, summary
      FROM ${fullTable}
      WHERE id = ANY($1::int[])
      ORDER BY array_position($1::int[], id);
    `;
    
    const res = await this.pool.query(query, [intIds]);
    return res.rows;
  }
}

module.exports = new VectorStoreService();
