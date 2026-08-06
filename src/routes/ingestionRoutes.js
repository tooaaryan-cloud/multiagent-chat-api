const express = require('express');
const router = express.Router();
const multer = require('multer');
const ingestionController = require('../controllers/ingestionController');
const { isAuthenticated, isAdmin } = require('../middlewares/authMiddleware');

const storage = multer.memoryStorage();
const upload = multer({ 
  storage: storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
    files: 20 // cap per batch — overflow surfaces as a 400 via the error handler
  }
});

// Secure ingestion routes
router.use(isAuthenticated);

// Use .any() to allow multiple files from a folder upload
router.post('/upload-batch', upload.any(), ingestionController.handleIngestion);

// New API to clear all documents in the uploaded-doc folder (admin only — wipes shared storage)
router.delete('/clear-uploads', isAdmin, ingestionController.handleClearUploadedDocs);

module.exports = router;
