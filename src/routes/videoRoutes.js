const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const videoController = require('../controllers/videoController');
const videoChatController = require('../controllers/videoChatController');
const { isAuthenticated } = require('../middlewares/authMiddleware');

// All video endpoints require a valid session
router.use(isAuthenticated);

// Use memory storage for cloud uploads
const storage = multer.memoryStorage();

// Multer fileFilter rejections should surface as 415, not 500 (B25)
const unsupportedMediaType = (message) => {
  const err = new Error(message);
  err.statusCode = 415;
  return err;
};

const videoUpload = multer({ 
  storage: storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: (req, file, cb) => {
    // 'quicktime' covers .mov files whose mimetype is video/quicktime (B26)
    const filetypes = /mp4|mov|avi|mkv|quicktime/;
    const mimetype = filetypes.test(file.mimetype);
    const extname = filetypes.test(path.extname(file.originalname).toLowerCase());

    if (mimetype && extname) {
      return cb(null, true);
    }
    cb(unsupportedMediaType('Only video files are allowed!'));
  }
});

const imageUpload = multer({ 
  storage: storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: (req, file, cb) => {
    const filetypes = /jpeg|jpg|png|webp/;
    const mimetype = filetypes.test(file.mimetype);
    const extname = filetypes.test(path.extname(file.originalname).toLowerCase());

    if (mimetype && extname) {
      return cb(null, true);
    }
    cb(unsupportedMediaType('Only images are allowed for visual search!'));
  }
});

// Video processing route
router.post('/process', videoUpload.single('video'), videoController.processVideo);

// New Custom Model Video Processing route
router.post('/process-custom', videoUpload.single('video'), videoController.processVideoWithCustomModel);

// Video chat/search route (Handles text and/or image)
router.post('/chat', imageUpload.single('image'), videoChatController.chat);

// New Custom Model Video Chat route
router.post('/chat-custom', imageUpload.single('image'), videoChatController.customChat);

module.exports = router;
