// Tracking Engine service (see src/tracking): GPS in from riders, live
// position, distance and ETA out to everyone allowed to see the order.
const router = require('express').Router();
const tracking = require('../tracking');
const { canAccessOrder } = require('../controllers/orderController');
const { requireApprovedRider } = require('../utils/riders');

// Strip who-may-see fields before answering
const publicView = ({ access, ...rest }) => rest;

// Rider app → engine: { lat, lng, accuracy? } every few seconds
async function receiveFix(req, res) {
  try {
    const result = await tracking.ingest(req.user.id, req.body || {});
    if (!result.accepted) return res.status(result.status).json({ error: result.reason });
    res.json({ ok: true, orderId: result.orderId, tracking: result.tracking && publicView(result.tracking) });
  } catch (err) {
    console.error('tracking ingest error:', err);
    res.status(500).json({ error: 'Failed to update location' });
  }
}

router.post('/location', requireApprovedRider, receiveFix);

// Live view of one order for the customer, its restaurant, its rider or an admin
router.get('/orders/:id', async (req, res) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) return res.status(400).json({ error: 'Invalid order id' });
  try {
    const snap = await tracking.snapshot(id);
    if (!snap || !canAccessOrder(req.user, snap.access)) return res.status(404).json({ error: 'Order not found' });
    res.json(publicView(snap));
  } catch (err) {
    console.error('tracking snapshot error:', err);
    res.status(500).json({ error: 'Failed to load tracking' });
  }
});

router.get('/status', (_req, res) => res.json(tracking.status()));

module.exports = router;
module.exports.receiveFix = receiveFix;
module.exports.publicView = publicView;
