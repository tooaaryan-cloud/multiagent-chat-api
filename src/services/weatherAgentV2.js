const { GoogleGenAI } = require('@google/genai');
const { GOOGLE_CLOUD_PROJECT, GEMINI_MODEL, GOOGLE_CLOUD_LOCATION } = require('../config/constants');
const usageService = require('./usageService');

const ai = new GoogleGenAI({ vertexai: true, project: GOOGLE_CLOUD_PROJECT, location: GOOGLE_CLOUD_LOCATION });

async function getWeatherResponseV2(query, userId = null) {
  const prompt = `
You are a weather assistant.

Task:
1. Get 7-day weather forecast for the given city.
2. Suggest what user should wear or carry.

User input: ${query}
`;

  const stream = await ai.models.generateContentStream({
    model: GEMINI_MODEL,
    contents: prompt
  });

  return userId ? usageService.wrapStream(stream, { userId, feature: 'weather_v2', model: GEMINI_MODEL }) : stream;
}

module.exports = { getWeatherResponseV2 };
