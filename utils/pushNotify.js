const webpush = require("web-push");
const PushSubscription = require("../models/PushSubscription");

const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || "";
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || "";

if (vapidPublicKey && vapidPrivateKey) {
  webpush.setVapidDetails(
    "mailto:admin@northernwarriors.com",
    vapidPublicKey,
    vapidPrivateKey
  );
}

/**
 * Send a web-push notification to all active subscriptions of the given users.
 * Best-effort: never throws. Returns { devices, successful, failed }.
 */
exports.pushToUsers = async ({ userIds = [], title, body, data = {} }) => {
  if (!userIds.length || !vapidPublicKey || !vapidPrivateKey) {
    return { devices: 0, successful: 0, failed: 0 };
  }

  const subscriptions = await PushSubscription.find({
    user: { $in: userIds },
    isActive: true,
  });

  if (!subscriptions.length) {
    return { devices: 0, successful: 0, failed: 0 };
  }

  const payload = JSON.stringify({
    title: title || "Northern Warriors",
    body: body || "You have a new notification",
    icon: "/nw-logo.png",
    badge: "/nw-logo.png",
    vibrate: [100, 50, 100],
    data: data || {},
    actions: [
      { action: "open", title: "Open" },
      { action: "close", title: "Dismiss" },
    ],
    tag: "nw-notification",
    renotify: true,
    requireInteraction: true,
  });

  const results = await Promise.allSettled(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payload
        );
        return true;
      } catch (error) {
        if (error.statusCode === 410 || error.statusCode === 404) {
          await PushSubscription.findByIdAndUpdate(sub._id, { isActive: false });
        }
        return false;
      }
    })
  );

  const successful = results.filter((r) => r.status === "fulfilled").length;
  const failed = results.filter((r) => r.status === "rejected").length;

  return { devices: subscriptions.length, successful, failed };
};
