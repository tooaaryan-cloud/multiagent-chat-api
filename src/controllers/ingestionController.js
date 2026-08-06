const { Pool } = require('pg');
const { DB } = require('../config/constants');
const extractorService = require('../services/ingestion/extractorService');
const chunkerService = require('../services/ingestion/chunkerService');
const embedderService = require('../services/ingestion/embedderService');
const vectorStoreService = require('../services/ingestion/vectorStoreService');
const gcsService = require('../services/ingestion/gcsService');
const { parseAllowedAgents } = require('../utils/parseAllowedAgents');

const pool = new Pool({
  host: DB.host,
  user: DB.user,
  password: DB.password,
  database: DB.database,
  port: DB.port,
  ssl: DB.ssl
});

const handleIngestion = async (req, res) => {
  const files = req.files;
  const { department, documentName } = req.body;
  const userId = req.user.id;

  if (!files || files.length === 0) {
    return res.status(400).json({ error: 'No files uploaded' });
  }

  if (!department || !documentName) {
    return res.status(400).json({ error: 'Department and Document Name are required' });
  }

  const uploadedFiles = [];
  let tableName = null;

  try {
    console.log(`[Ingestion] Creating dynamic agent for: ${documentName} by user ${userId}`);

    // 1. Upload Files to GCS
    for (const file of files) {
        const result = await gcsService.uploadFile(file);
        uploadedFiles.push({
            ...file,
            gcsFileName: result.fileName,
            gcsUrl: result.url
        });
    }

    // 2. Generate Unique Table Name
    const sanitizedName = documentName.toLowerCase().replace(/[^a-z0-9]/g, '_');
    tableName = `idx_${sanitizedName}_${Date.now()}`;

    // 3. Create the Table
    await vectorStoreService.createTable(tableName);

    // 4. Extraction
    const document = await extractorService.extractDocument(uploadedFiles, department, documentName, userId);
    
    // 5. Semantic Chunking
    const chunks = await chunkerService.generateChunks(document, userId);
    if (!chunks.length) throw new Error('Failed to generate semantic chunks');

    // 6. Neural Embedding
    const embeddedChunks = await embedderService.embedChunks(chunks);

    // 7. Vector Storage (Into the NEW table)
    const storageResult = await vectorStoreService.saveChunks(embeddedChunks, tableName);

    // 8. Update User Config
    const schema = DB.schema.toLowerCase();
    const userResult = await pool.query(`SELECT allowed_agents FROM ${schema}.user_details WHERE id = $1`, [userId]);
    
    if (userResult.rows.length > 0) {
        const currentAgents = parseAllowedAgents(userResult.rows[0].allowed_agents);
        const newAgent = {
            id: tableName,
            type: 'DOCUMENTATION_MODEL',
            name: documentName,
            table: tableName
        };
        const updatedAgents = [...currentAgents, newAgent];
        
        await pool.query(`UPDATE ${schema}.user_details SET allowed_agents = $1 WHERE id = $2`, [JSON.stringify(updatedAgents), userId]);
        console.log(`[Ingestion] Updated config for user ${userId}`);
    }

    res.status(200).json({
      success: true,
      message: `Agent '${documentName}' created successfully.`,
      agentId: tableName
    });

  } catch (err) {
    console.error('[Ingestion Controller] Pipeline failed:', err);

    // Best-effort rollback (R15): remove the uploaded GCS objects and the
    // (possibly empty) vector table so a failed run leaves no orphans.
    // Cleanup failures are logged only — they must never mask the original error.
    for (const file of uploadedFiles) {
      try {
        if (file.gcsFileName) await gcsService.deleteFile(file.gcsFileName);
      } catch (cleanupErr) {
        console.error('[Ingestion Controller] GCS cleanup failed:', cleanupErr.message);
      }
    }
    if (tableName) {
      try {
        await vectorStoreService.dropTable(tableName);
      } catch (cleanupErr) {
        console.error('[Ingestion Controller] Table cleanup failed:', cleanupErr.message);
      }
    }

    res.status(500).json({ error: 'Agent creation failed' });
  }
};

const handleClearUploadedDocs = async (req, res) => {
  try {
    const result = await gcsService.clearUploadedDocs();
    res.status(200).json(result);
  } catch (err) {
    console.error('[Ingestion Controller] Clear failed:', err);
    res.status(500).json({ error: 'Failed to clear uploaded documents' });
  }
};

module.exports = { handleIngestion, handleClearUploadedDocs };
