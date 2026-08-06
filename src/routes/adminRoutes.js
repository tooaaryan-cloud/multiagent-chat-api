const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const adminReportsController = require('../controllers/adminReportsController');
const { isAdmin } = require('../middlewares/authMiddleware');

// Apply admin guard to all routes
router.use(isAdmin);

router.get('/users', adminController.getUsers);
router.get('/agents', adminController.getAgents);
router.put('/users/allowed-agents', adminController.updateUserAgents);
router.post('/agents', adminController.addAgent);
router.get('/reports/overview', adminReportsController.getOverview);
router.get('/reports/user/:id', adminReportsController.getUserUsage);
router.get('/sessions', adminController.listSessions);
router.delete('/sessions/:id', adminController.revokeSession);
router.get('/audit-log', adminController.getAuditLog);
router.post('/users', adminController.createUser);
router.patch('/users/:id/disabled', adminController.setUserDisabled);
router.post('/users/:id/reset-pin', adminController.resetUserPin);
router.get('/health', adminController.getHealth);

module.exports = router;
