const express = require('express');
const router = express.Router();
const aiController = require('../controllers/aiController');
const { protect } = require('../middleware/authMiddleware');
// POST /api/ai/chat → send a question to CampusFlow AI
router.post('/chat', protect, aiController.chat);

// Chat history routes (all require login)
// GET    /api/ai/history     → list all chat history (?search=term)
// GET    /api/ai/history/:id → get single chat entry
// DELETE /api/ai/history/:id → delete single chat entry
// DELETE /api/ai/history     → clear all chat history
router.get('/history', protect, aiController.getHistory);
router.delete('/history', protect, aiController.clearHistory);
router.get('/history/:id', protect, aiController.getHistoryById);
router.delete('/history/:id', protect, aiController.deleteHistoryEntry);

module.exports = router;