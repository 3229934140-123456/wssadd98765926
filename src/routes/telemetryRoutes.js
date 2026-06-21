const express = require('express');
const router = express.Router();
const telemetryController = require('../controllers/telemetryController');

router.post('/vehicles/:vehicleId/telemetry', telemetryController.report.bind(telemetryController));
router.get('/vehicles/:vehicleId/telemetry', telemetryController.getHistory.bind(telemetryController));

module.exports = router;
