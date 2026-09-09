const express = require('express');
const router = express.Router();
const { auth } = require('../middleware/auth');
const { lookupPeers, getPeerProfile } = require('../controllers/peerchatController');

// All routes require authentication
router.use(auth);

// POST /api/v1/peerchat/peers/lookup — Get online peers for rooms
router.post('/peers/lookup', lookupPeers);

// GET /api/v1/peerchat/peers/:userId — Get user profile for PeerChat
router.get('/peers/:userId', getPeerProfile);

module.exports = router;
