// The background jobs the message queue knows how to do.
const pool = require('../config/db');
const { register, enqueue } = require('./index');

// Stores an in-app notification, then queues the phone push for it as its own
// job, so a retried push never stores the notification twice.
register('notification.deliver', async ({ userId, audience, type, title, message, link }) => {
  await pool.query(
    `INSERT INTO notifications (user_id, audience, type, title, message, link)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, audience, type, title, message, link]
  );
  // Not awaited: in inline mode the action shouldn't wait on the push services
  enqueue('push.send', {
    userId, audience,
    payload: { title, body: message ? String(message).slice(0, 300) : '', link, audience },
  });
});

// Web Push to every device the person turned notifications on for
register('push.send', async ({ userId, audience, payload }) => {
  await require('../utils/push').sendPush(userId, audience, payload);
});

// Receipt email after an order is placed (Brevo); retried by the queue if it fails
register('email.order-receipt', async ({ orderId }) => {
  await require('../controllers/orderController').sendOrderReceipt(orderId);
});
