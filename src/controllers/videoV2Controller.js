const videoV2Service = require('../services/videoV2Service');
const sessionManager = require('../services/sessionManager');

// B24: pass error details through for known 4xx, but never leak them on 5xx
const sendError = (res, error) => {
  const status = error.statusCode || 500;
  res.status(status).json({ error: status < 500 ? error.message : 'Internal server error' });
};

exports.createSession = async (req, res) => {
  try {
    const result = await videoV2Service.createSession(req.user.id);
    
    // Link to main auth session
    if (req.authSessionId) {
      await sessionManager.startFeatureSession(
        req.authSessionId, 
        'video_oracle_v2', 
        result.sessionId
      );
    }
    
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
};

exports.uploadVideo = async (req, res) => {
  try {
    const { sessionId } = req.body;
    if (!req.file || !sessionId) {
      return res.status(400).json({ error: 'File and sessionId are required.' });
    }
    const result = await videoV2Service.uploadVideo(sessionId, req.file, req.user.id);
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
};

exports.extractFrames = async (req, res) => {
  try {
    const { sessionId } = req.body;
    const result = await videoV2Service.extractFrames(sessionId, req.user.id);
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
};

exports.transcribeVideo = async (req, res) => {
  try {
    const { sessionId } = req.body;
    const result = await videoV2Service.transcribeVideo(sessionId, req.user.id);
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
};

exports.createEmbeddings = async (req, res) => {
  try {
    const { sessionId } = req.body;
    const result = await videoV2Service.createEmbeddings(sessionId, req.user.id);
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
};

exports.initVectorStorage = async (req, res) => {
  try {
    const { sessionId } = req.body;
    const result = await videoV2Service.initVectorStorage(sessionId, req.user.id);
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
};

exports.getProcessStatus = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const result = await videoV2Service.getProcessStatus(sessionId, req.user.id);
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
};

exports.askQuestion = async (req, res) => {
  try {
    const sessionId = req.body?.sessionId;
    const message = req.body?.message;
    if (!sessionId || !message) {
      return res.status(400).json({ error: 'sessionId and message are required.' });
    }
    const result = await videoV2Service.askQuestion(sessionId, message, req.user.id);
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
};

exports.analyzeImage = async (req, res) => {
  try {
    const sessionId = req.body?.sessionId;
    const message = req.body?.message;
    if (!sessionId) {
      return res.status(400).json({ error: 'sessionId is required.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Image file is required.' });
    }
    const result = await videoV2Service.analyzeImage(sessionId, message, req.file, req.user.id);
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
};

exports.deleteSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const result = await videoV2Service.deleteSession(sessionId, req.user.id);
    
    // Close in feature sessions tracker
    await sessionManager.endFeatureSession(sessionId);
    
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
};
