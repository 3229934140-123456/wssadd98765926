const express = require('express');
const router = express.Router();
const alertController = require('../controllers/alertController');
const acknowledgmentController = require('../controllers/acknowledgmentController');

router.get('/carriers/:carrierId/alerts', alertController.listAlerts.bind(alertController));
router.get('/alerts/:alertId', alertController.getAlert.bind(alertController));
router.get('/vehicles/:vehicleId/alerts', alertController.listVehicleAlerts.bind(alertController));
router.post('/alerts/:alertId/escalate', alertController.escalateAlert.bind(alertController));

router.post('/alerts/:alertId/acknowledge', acknowledgmentController.acknowledge.bind(acknowledgmentController));
router.get('/alerts/:alertId/acknowledgments', acknowledgmentController.listAcknowledgments.bind(acknowledgmentController));

module.exports = router;
