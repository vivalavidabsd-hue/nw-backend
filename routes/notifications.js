const express = require('express');
const router = express.Router();

const { auth, isStudent, isInstructor, isAdmin } = require('../middleware/auth');

const {
    subscribe,
    unsubscribe,
    getSubscriptions,
    sendNotification,
    sendBulkNotification,
    getVapidPublicKey
} = require('../controllers/notifications');

router.get('/vapid-key', auth, getVapidPublicKey);

router.post('/subscribe', auth, subscribe);
router.post('/unsubscribe', auth, unsubscribe);
router.get('/subscriptions', auth, getSubscriptions);

// Instructor/Admin only
router.post('/send', auth, (req, res, next) => {
    if (req.user.accountType === 'Instructor' || req.user.accountType === 'Admin') {
        next();
    } else {
        res.status(403).json({ success: false, message: 'Instructor or Admin access required' });
    }
}, sendNotification);

router.post('/send-bulk', auth, isAdmin, sendBulkNotification);

module.exports = router;