const { GoogleGenAI } = require('@google/genai');
const { GOOGLE_CLOUD_PROJECT, GEMINI_MODEL, GOOGLE_CLOUD_LOCATION } = require('../../config/constants');
const usageService = require('../usageService');

class ChunkerService {
  constructor() {
    this.ai = new GoogleGenAI({ vertexai: true, project: GOOGLE_CLOUD_PROJECT, location: GOOGLE_CLOUD_LOCATION });
  }

  /**
   * Splits document content into semantic chunks using Gemini.
   */
  async generateChunks(document, userId = null) {
    const prompt = `
        Split the following document into semantically coherent chunks (~500-1000 chars).
        RULES: 
        1. NEVER split a table. 
        2. Each chunk must be standalone. 
        3. Include metadata exactly as provided.
        
        DOCUMENT CONTENT:
        ${document.full_text}

        METADATA:
        Department: ${document.department}
        Document Name: ${document.document_name}

        Return JSON: { "chunks": [ { "content": "...", "metadata": { "department": "...", "document_name": "...", "summary": "..." } } ] }
    `;

    try {
      const result = await this.ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: { responseMimeType: 'application/json' }
      });

      const responseText = result.text;
      usageService.logUsage({ userId, feature: 'ingest', model: GEMINI_MODEL, usageMetadata: result.usageMetadata });
      const parsed = JSON.parse(responseText);
      
      return parsed.chunks || [];
    } catch (err) {
      console.error(`[Chunker] Failed to chunk ${document.document_name}`, err);
      return [];
    }
  }
}

module.exports = new ChunkerService();
