const express = require('express');
const router = express.Router();
const webhookController = require('../controllers/webhookController');

router.get('/carriers/:carrierId/webhooks', webhookController.listWebhooks.bind(webhookController));
router.get('/webhooks/:webhookId', webhookController.getWebhook.bind(webhookController));
router.post('/carriers/:carrierId/webhooks', webhookController.createWebhook.bind(webhookController));
router.put('/webhooks/:webhookId', webhookController.updateWebhook.bind(webhookController));
router.post('/webhooks/:webhookId/test', webhookController.testWebhook.bind(webhookController));

router.get('/carriers/:carrierId/compensation-overview', webhookController.getCompensationOverview.bind(webhookController));
router.get('/carriers/:carrierId/push-failures', webhookController.getPushFailures.bind(webhookController));
router.post('/push-failures/:failureId/retry', webhookController.retryFailure.bind(webhookController));

module.exports = router;
