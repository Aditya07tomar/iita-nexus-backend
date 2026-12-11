const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/authMiddleware');
const placementController = require('../controllers/placementController');

// GET /api/placements → fetch all placement drives
router.get('/', placementController.getAllPlacements);

// POST /api/placements/add → create a new placement (admin use)
router.post('/add', protect, authorize(2), placementController.createPlacement);

module.exports = router;