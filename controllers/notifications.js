const PushSubscription = require('../models/PushSubscription');
const webpush = require('web-push');

// Configure web-push with VAPID keys
const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || '';
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || '';

if (vapidPublicKey && vapidPrivateKey) {
    webpush.setVapidDetails(
        'mailto:admin@northernwarriors.com',
        vapidPublicKey,
        vapidPrivateKey
    );
}

// ============ SUBSCRIBE ============
exports.subscribe = async (req, res) => {
    try {
        const userId = req.user.id;
        const subscription = req.body; // { endpoint, keys: { p256dh, auth } }
        const userAgent = req.headers['user-agent'];

        if (!subscription || !subscription.endpoint) {
            return res.status(400).json({ success: false, message: 'Invalid subscription' });
        }

        // Save or update subscription
        const pushSub = await PushSubscription.findOneAndUpdate(
            { user: userId, endpoint: subscription.endpoint },
            {
                user: userId,
                endpoint: subscription.endpoint,
                keys: subscription.keys,
                userAgent,
                isActive: true
            },
            { new: true, upsert: true }
        );

        res.status(200).json({ success: true, message: 'Subscribed successfully', data: pushSub });
    } catch (error) {
        console.error('Error subscribing to push:', error);
        res.status(500).json({ success: false, message: 'Failed to subscribe' });
    }
};

// ============ UNSUBSCRIBE ============
exports.unsubscribe = async (req, res) => {
    try {
        const userId = req.user.id;
        const { endpoint } = req.body;

        if (!endpoint) {
            return res.status(400).json({ success: false, message: 'Endpoint required' });
        }

        await PushSubscription.findOneAndDelete({ user: userId, endpoint });

        res.status(200).json({ success: true, message: 'Unsubscribed successfully' });
    } catch (error) {
        console.error('Error unsubscribing from push:', error);
        res.status(500).json({ success: false, message: 'Failed to unsubscribe' });
    }
};

// ============ GET SUBSCRIPTIONS ============
exports.getSubscriptions = async (req, res) => {
    try {
        const userId = req.user.id;
        
        const subscriptions = await PushSubscription.find({ user: userId, isActive: true })
            .select('endpoint keys createdAt')
            .lean();

        res.status(200).json({ success: true, data: subscriptions });
    } catch (error) {
        console.error('Error fetching subscriptions:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch subscriptions' });
    }
};

// ============ SEND NOTIFICATION ============
exports.sendNotification = async (req, res) => {
    try {
        const { userId, title, body, data, actions } = req.body;

        if (!userId) {
            return res.status(400).json({ success: false, message: 'User ID required' });
        }

        const subscriptions = await PushSubscription.find({ user: userId, isActive: true });

        if (subscriptions.length === 0) {
            return res.status(404).json({ success: false, message: 'No active subscriptions for user' });
        }

        const payload = JSON.stringify({
            title: title || 'Northern Warriors',
            body: body || 'You have a new notification',
            icon: '/nw-logo.png',
            badge: '/nw-logo.png',
            vibrate: [100, 50, 100],
            data: data || {},
            actions: actions || [
                { action: 'open', title: 'Open' },
                { action: 'close', title: 'Dismiss' }
            ],
            tag: 'nw-notification',
            renotify: true,
            requireInteraction: true
        });

        const results = await Promise.allSettled(
            subscriptions.map(async (sub) => {
                try {
                    await webpush.sendNotification(
                        {
                            endpoint: sub.endpoint,
                            keys: sub.keys
                        },
                        payload
                    );
                    return { success: true, endpoint: sub.endpoint };
                } catch (error) {
                    // If subscription expired, mark as inactive
                    if (error.statusCode === 410 || error.statusCode === 404) {
                        await PushSubscription.findByIdAndUpdate(sub._id, { isActive: false });
                    }
                    throw error;
                }
            })
        );

        const successful = results.filter(r => r.status === 'fulfilled').length;
        const failed = results.filter(r => r.status === 'rejected').length;

        res.status(200).json({ 
            success: true, 
            message: `Sent to ${successful} device(s), ${failed} failed`,
            data: { successful, failed }
        });
    } catch (error) {
        console.error('Error sending notification:', error);
        res.status(500).json({ success: false, message: 'Failed to send notification' });
    }
};

// ============ SEND BULK NOTIFICATION ============
exports.sendBulkNotification = async (req, res) => {
    try {
        const { userIds, title, body, data, actions } = req.body;

        if (!userIds || !userIds.length) {
            return res.status(400).json({ success: false, message: 'User IDs required' });
        }

        const subscriptions = await PushSubscription.find({ 
            user: { $in: userIds }, 
            isActive: true 
        });

        if (subscriptions.length === 0) {
            return res.status(404).json({ success: false, message: 'No active subscriptions for users' });
        }

        const payload = JSON.stringify({
            title: title || 'Northern Warriors',
            body: body || 'You have a new notification',
            icon: '/nw-logo.png',
            badge: '/nw-logo.png',
            vibrate: [100, 50, 100],
            data: data || {},
            actions: actions || [
                { action: 'open', title: 'Open' },
                { action: 'close', title: 'Dismiss' }
            ],
            tag: 'nw-notification',
            renotify: true,
            requireInteraction: true
        });

        const results = await Promise.allSettled(
            subscriptions.map(async (sub) => {
                try {
                    await webpush.sendNotification(
                        {
                            endpoint: sub.endpoint,
                            keys: sub.keys
                        },
                        payload
                    );
                    return { success: true, endpoint: sub.endpoint };
                } catch (error) {
                    if (error.statusCode === 410 || error.statusCode === 404) {
                        await PushSubscription.findByIdAndUpdate(sub._id, { isActive: false });
                    }
                    throw error;
                }
            })
        );

        const successful = results.filter(r => r.status === 'fulfilled').length;
        const failed = results.filter(r => r.status === 'rejected').length;

        res.status(200).json({ 
            success: true, 
            message: `Sent to ${successful} device(s), ${failed} failed`,
            data: { successful, failed }
        });
    } catch (error) {
        console.error('Error sending bulk notification:', error);
        res.status(500).json({ success: false, message: 'Failed to send bulk notification' });
    }
};

// ============ GET VAPID PUBLIC KEY ============
exports.getVapidPublicKey = async (req, res) => {
    try {
        const publicKey = process.env.VAPID_PUBLIC_KEY || '';
        
        if (!publicKey) {
            return res.status(404).json({ success: false, message: 'VAPID key not configured' });
        }

        res.status(200).json({ success: true, data: { publicKey } });
    } catch (error) {
        console.error('Error getting VAPID key:', error);
        res.status(500).json({ success: false, message: 'Failed to get VAPID key' });
    }
};