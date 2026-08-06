const videoChatService = require('../services/videoChatService');
const customModelVideoChatService = require('../services/CustomModelVideoChatService');
const gcsService = require('../services/ingestion/gcsService');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const chat = async (req, res) => {
  try {
    const text = req.body?.text;
    let imageInfo = null;

    if (req.file) {
      console.log(`[VideoChatController] Uploading query image to GCS: ${req.file.originalname}`);
      const gcsResult = await gcsService.uploadFile(req.file);
      imageInfo = {
        ...req.file,
        gcsUrl: gcsResult.url,
        gcsFileName: gcsResult.fileName
      };
    }

    if (!text && !imageInfo) {
      return res.status(400).json({ error: 'Please provide either a question or an image.' });
    }

    console.log(`[VideoChatController] Received standard chat request. Text: ${text || 'None'}, Image: ${imageInfo ? 'Yes' : 'No'}`);
    
    const result = await videoChatService.chat(text, imageInfo, req.user.id);

    if (result.stream) {
      // Set headers for chunked streaming
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Transfer-Encoding', 'chunked');
      res.setHeader('Connection', 'keep-alive');

      // If there are matches, we can optionally send them as a structured string first 
      // or append them later. The user wants the matches appended to the text.
      // We'll stream the AI response text first.
      
      try {
        for await (const chunk of result.stream) {
          const chunkText = chunk.text || '';
          if (chunkText) {
            res.write(chunkText);
          }
        }
      } catch (streamErr) {
        console.error("Stream generation error:", streamErr);
      }

      // After streaming the text, append the matches at the end
      if (result.matches && result.matches.length > 0) {
        let matchesText = "\n\n**Matched Moments:**\n";
        result.matches.forEach(match => {
          matchesText += `- **${match.timestamp}s**: ${match.caption} (Confidence: ${match.confidence})\n`;
        });
        res.write(matchesText);
      }

      res.end();
    } else {
      res.status(200).json(result);
    }
  } catch (error) {
    console.error('[VideoChatController] Error in standard chat:', error);
    const status = error.statusCode || 500;
    // B24: never leak internal error details on 5xx
    res.status(status).json({ error: 'Failed to process video chat request.', ...(status < 500 && { details: error.message }) });
  }
};

const customChat = async (req, res) => {
  let tempImagePath = null;
  try {
    const text = req.body?.text;

    if (req.file) {
      console.log(`[VideoChatController] Uploading custom model query image to GCS: ${req.file.originalname}`);
      await gcsService.uploadFile(req.file);

      // The custom chat service reads the image from disk, so persist the
      // uploaded buffer to a temp file and clean it up afterwards.
      const ext = path.extname(req.file.originalname) || '.jpg';
      tempImagePath = path.join(os.tmpdir(), `chat_${crypto.randomUUID()}${ext}`); // B30: Date.now() collides under concurrency
      await fs.writeFile(tempImagePath, req.file.buffer);
    }

    if (!text && !tempImagePath) {
      return res.status(400).json({ error: 'Please provide either a question or an image.' });
    }

    console.log(`[VideoChatController] Received custom model chat request. Text: ${text || 'None'}, Image: ${tempImagePath ? 'Yes' : 'No'}`);

    // Optional: which processed video's metadata to answer from (B14).
    // Validated against traversal in the service; falls back to the default file.
    const metadataFile = req.body?.metadataFile || null;
    const result = await customModelVideoChatService.chat(text, tempImagePath, metadataFile, req.user.id);

    res.status(200).json(result);
  } catch (error) {
    console.error('[VideoChatController] Error in custom chat:', error);
    const status = error.statusCode || 500;
    // B24: never leak internal error details on 5xx
    res.status(status).json({ error: 'Failed to process custom video chat request.', ...(status < 500 && { details: error.message }) });
  } finally {
    if (tempImagePath) {
      await fs.unlink(tempImagePath).catch(() => {});
    }
  }
};

module.exports = {
  chat,
  customChat
};
