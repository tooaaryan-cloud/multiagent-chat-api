const { runWeatherQuest } = require('../services/weatherAgent');

/**
 * Handle weather quest chat requests
 */
const handleWeatherQuest = async (req, res) => {
  let input = req.body.input;
  let history = req.body.history;

  if (typeof history === 'string') {
    try {
      history = JSON.parse(history);
    } catch (e) {
      history = [];
    }
  }
  // A JSON string literal ("foo") parses fine but then crashes on .map
  if (!Array.isArray(history)) history = [];

  const audioFile = req.file;

  // B31: don't log raw user input; metadata is enough
  console.log(`[Weather] New request — audio: ${!!audioFile}, history: ${history ? history.length : 0} turns`);

  if (!input && !audioFile) {
    return res.status(400).json({ 
      status: 'error',
      message: 'Input or audio is required' 
    });
  }

  if (!input && audioFile) {
      input = "Answer the user's question about the weather from this audio recording:";
  }

  try {
    console.log("Calling weather agent service...");
    const content = await runWeatherQuest(input, history, audioFile, req.user.id);
    
    console.log("Agent response generated successfully.");
    res.status(200).json({
      status: 'success',
      data: {
        content
      }
    });
  } catch (error) {
    console.error("CRITICAL ERROR in Weather Controller:", error.message);
    const status = error.statusCode || 500;
    // B24: never leak internal error details on 5xx
    res.status(status).json({
      status: 'error',
      message: 'Failed to process weather request',
      ...(status < 500 && { error: error.message })
    });
  }
};

module.exports = {
  handleWeatherQuest
};
