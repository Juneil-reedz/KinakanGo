const router = require('express').Router();
const ctrl   = require('../controllers/orderController');
const { authenticate, requireRole } = require('../middleware/auth');

router.use(authenticate);

router.post('/verification',         requireRole('customer'), ctrl.requestOrderCode);
router.post('/',                     requireRole('customer'), ctrl.placeOrder);
router.get('/',                      ctrl.listOrders);
router.get('/:id',                   ctrl.getOrder);
router.patch('/:id/status',          ctrl.updateStatus);
router.patch('/:id/assign-rider',    requireRole('admin'), ctrl.assignRider);
router.patch('/:id/rider-response',  ctrl.riderResponse);
router.post('/:id/review',           requireRole('customer'), ctrl.submitReview);
router.post('/:id/receipt',          ctrl.emailReceipt);

// The assigned rider's position for an order, with distance and ETA from the
// Tracking Engine. Kept for older pages; new ones use /api/tracking/orders/:id.
router.get('/:id/rider-location', async (req, res) => {
  const tracking = require('../tracking');
  try {
    const snap = await tracking.snapshot(parseInt(req.params.id) || 0);
    if (!snap || !snap.rider || !ctrl.canAccessOrder(req.user, snap.access)) {
      return res.status(404).json({ error: 'Location not available yet' });
    }
    const { lat, lng, updated_at } = snap.rider;
    res.json({ lat, lng, updated_at, distance_m: snap.distance_m, eta_minutes: snap.eta_minutes, eta_at: snap.eta_at });
  } catch (err) {
    console.error('rider-location error:', err);
    res.status(500).json({ error: 'Failed to get rider location' });
  }
});

module.exports = router;
