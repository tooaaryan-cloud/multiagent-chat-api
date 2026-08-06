const path = require('path');
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const { PORT } = require('./config/constants');
const weatherRoutes = require('./routes/weatherRoutes');
const weatherV2Routes = require('./routes/weatherV2Routes');
const ragRoutes = require('./routes/ragRoutes');
const ingestionRoutes = require('./routes/ingestionRoutes');
const authRoutes = require('./routes/authRoutes');
const videoRoutes = require('./routes/videoRoutes');
const videoV2Routes = require('./routes/videoV2Routes');
const adminRoutes = require('./routes/adminRoutes');
const ttsRoutes = require('./routes/ttsRoutes');
const constants = require('./config/constants');
const { connectRedis } = require('./config/redis');
const { csrfProtection } = require('./middlewares/csrfProtection');
const { config } = require('dotenv');

const app = express();

// Initialize Redis
// (connection is established in the app.listen callback below)

// Middlewares
app.use(cors({
  origin: function (origin, callback) {
    const allowedOrigins = constants.CORS_ORIGIN || [];
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    // Local-dev convenience: allow any localhost origin, but never in production
    if (process.env.NODE_ENV !== 'production' &&
        (origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1'))) {
      return callback(null, true);
    }
    const err = new Error('Not allowed by CORS');
    err.statusCode = 403;
    callback(err);
  },
  credentials: true
}));
app.use(cookieParser());
app.use(csrfProtection);
app.use(express.json());
// Detailed logging format
app.use(morgan(':method :url :status :res[content-length] - :response-time ms'));

// Custom Request Logger for even more visibility
app.use((req, res, next) => {
  if (req.url !== '/health') {
    console.log(`[${new Date().toLocaleTimeString()}] HTTP ${req.method} ${req.url}`);
  }
  next();
});

// Routes
console.log("Initializing Agent Routes...");
app.use('/api/agents/weather', weatherRoutes);
app.use('/api/agents/weather/v2', weatherV2Routes);
app.use('/api/agents/rag', ragRoutes);
app.use('/api/ingestion', ingestionRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/video', videoRoutes);
app.use('/api/video-oracle-v2', videoV2Routes);
app.use('/api/admin', adminRoutes);
app.use('/api/tts', ttsRoutes);

// Health check
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', service: 'Backend API' });
});

// Root route for quick verification
app.get('/', (req, res) => {
  res.send('Backend API Server is Running!');
});

// Global Error Handler
app.use((err, req, res, next) => {
  console.error("EXPRESS ERROR:", err.message);
  
  if (err.name === 'MulterError') {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ status: 'error', message: 'File is too large. Maximum size is 10MB.' });
    }
    // Other multer failures (too many files, unexpected field, ...) are client errors
    return res.status(400).json({ status: 'error', message: err.message });
  }

  console.error(err.stack);
  // B24: don't leak internals — client sees the message only for known 4xx errors
  const status = err.statusCode || err.status || 500;
  res.status(status).json({
    status: 'error',
    message: status < 500 ? err.message : 'Something broke!'
  });
});

console.log(`Attempting to listen on port ${PORT}...`);

const server = app.listen(PORT, async () => {
  const { redisClient } = require('./config/redis');
  await connectRedis();
  const redisStatus = redisClient.isOpen ? 'CONNECTED ✅' : 'DISCONNECTED ❌';
  
  console.log(`
================================================
🚀 Backend Server is ACTIVE
📡 Port: ${PORT}
🔗 Health Check: http://localhost:${PORT}/health
📦 Redis Status: ${redisStatus}
================================================
Logs will appear here...
`);
});

server.on('error', (e) => {
  console.error("SERVER LISTEN ERROR:", e);
  process.exit(1);
});
