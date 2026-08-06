const videoProcessingService = require('../services/videoProcessingService');
const customModelVideoService = require('../services/CustomModelVideoService');
const gcsService = require('../services/ingestion/gcsService');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const processVideo = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No video file uploaded' });
    }

    console.log(`[VideoController] Uploading video to GCS: ${req.file.originalname}`);
    const gcsResult = await gcsService.uploadFile(req.file);
    
    const videoId = crypto.randomUUID(); // B30: Date.now() collides under concurrency

    console.log(`[VideoController] Starting standard processing for video ID: ${videoId}`);
    
    // We pass the file with buffer and gcs metadata to the service
    // The service can decide to download it locally for ffmpeg or process directly
    const results = await videoProcessingService.processVideo({
      ...req.file,
      gcsUrl: gcsResult.url,
      gcsFileName: gcsResult.fileName
    }, videoId, req.user.id);

    res.status(200).json({
      message: 'Video processed successfully (Standard)',
      videoId,
      gcsUrl: gcsResult.url,
      summary: {
        totalFrames: results.frames.length,
        transcriptLength: results.transcript.length,
        ocrMatches: results.frames.filter(f => f.ocrText).length
      }
    });
  } catch (error) {
    console.error('[VideoController] Error in standard processing:', error);
    const status = error.statusCode || 500;
    // B24: never leak internal error details on 5xx
    res.status(status).json({ error: 'Failed to process video', ...(status < 500 && { details: error.message }) });
  }
};

const processVideoWithCustomModel = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No video file uploaded' });
    }

    console.log(`[VideoController] Uploading video to GCS (Custom Model): ${req.file.originalname}`);
    const gcsResult = await gcsService.uploadFile(req.file);
    
    const videoId = crypto.randomUUID(); // B30: Date.now() collides under concurrency

    console.log(`[VideoController] Starting custom model processing for video ID: ${videoId}`);

    // The custom pipeline (ffmpeg) needs a real file path, so persist the
    // uploaded buffer to a temp file and clean it up afterwards.
    const ext = path.extname(req.file.originalname) || '.mp4';
    const tempVideoPath = path.join(os.tmpdir(), `custom_${videoId}${ext}`);
    await fs.writeFile(tempVideoPath, req.file.buffer);

    let results;
    try {
      results = await customModelVideoService.processVideo(tempVideoPath, videoId);
    } finally {
      await fs.unlink(tempVideoPath).catch(() => {});
    }

    res.status(200).json({
      message: 'Video processed successfully (Custom Model)',
      videoId,
      gcsUrl: gcsResult.url,
      summary: {
        totalFrames: results.totalFrames,
        transcriptLength: results.transcript.length,
        ocrMatches: results.frames.filter(f => f.ocrText).length
      }
    });
  } catch (error) {
    console.error('[VideoController] Error in custom model processing:', error);
    const status = error.statusCode || 500;
    // B24: never leak internal error details on 5xx
    res.status(status).json({ error: 'Failed to process video with custom model', ...(status < 500 && { details: error.message }) });
  }
};

module.exports = {
  processVideo,
  processVideoWithCustomModel
};
