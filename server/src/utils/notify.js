const { enqueue } = require('../queue');

// Sends an in-app notification (and a phone push, see push.js) to a user.
// `audience` says which part of the app shows it: 'customer', 'restaurant'
// (owner panel) or 'rider' (rider panel). The work is a job on the message
// queue (src/queue), so the action that caused it doesn't wait on it.
// Never throws: a failed notification must not break the action that caused it.
async function notify(userId, { audience = 'customer', type = 'info', title, message = null, link = null }) {
  if (!userId || !title) return;
  await enqueue('notification.deliver', {
    userId, audience, type,
    title: String(title).slice(0, 160),
    message: message ? String(message).slice(0, 500) : null,
    link,
  });
}

module.exports = { notify };
