const store = require('../models/store');
const eventPushService = require('../services/eventPushService');

class WebhookController {
  listWebhooks(req, res) {
    const { carrierId } = req.params;
    const carrier = store.getCarrier(carrierId);
    if (!carrier) {
      return res.status(404).json({ error: 'carrier_not_found' });
    }
    const webhooks = store.getWebhookConfigsByCarrier(carrierId);
    res.json({
      carrierId,
      count: webhooks.length,
      webhooks
    });
  }

  getWebhook(req, res) {
    const { webhookId } = req.params;
    const webhook = store.getWebhookConfig(webhookId);
    if (!webhook) {
      return res.status(404).json({ error: 'webhook_not_found' });
    }
    res.json(webhook);
  }

  createWebhook(req, res) {
    const { carrierId } = req.params;
    const config = req.body;

    const carrier = store.getCarrier(carrierId);
    if (!carrier) {
      return res.status(404).json({ error: 'carrier_not_found' });
    }

    const errors = this._validateWebhook(config);
    if (errors.length > 0) {
      return res.status(400).json({ error: 'invalid_config', details: errors });
    }

    const webhook = store.upsertWebhookConfig({
      ...config,
      carrierId
    });

    res.status(201).json({
      success: true,
      webhook
    });
  }

  updateWebhook(req, res) {
    const { webhookId } = req.params;
    const updateData = req.body;

    const existing = store.getWebhookConfig(webhookId);
    if (!existing) {
      return res.status(404).json({ error: 'webhook_not_found' });
    }

    const updated = store.upsertWebhookConfig({
      ...existing,
      ...updateData,
      id: webhookId
    });

    res.json({
      success: true,
      webhook: updated
    });
  }

  getPushFailures(req, res) {
    const { carrierId } = req.params;
    const { status } = req.query;

    const carrier = store.getCarrier(carrierId);
    if (!carrier) {
      return res.status(404).json({ error: 'carrier_not_found' });
    }

    let failures;
    if (status === 'all') {
      failures = eventPushService.getPushFailures(carrierId);
    } else {
      failures = store.getPendingPushFailures(carrierId);
    }

    res.json({
      carrierId,
      count: failures.length,
      failures
    });
  }

  retryFailure(req, res) {
    const { failureId } = req.params;
    const result = eventPushService.triggerManualRetry(failureId);

    if (!result) {
      return res.status(404).json({ error: 'failure_not_found' });
    }

    res.json({
      success: true,
      message: '已触发手动重试',
      failure: result
    });
  }

  _validateWebhook(config) {
    const errors = [];
    if (!config.name) {
      errors.push('name is required');
    }
    if (!config.url) {
      errors.push('url is required');
    } else {
      try {
        new URL(config.url);
      } catch (e) {
        errors.push('url must be a valid URL');
      }
    }
    if (!Array.isArray(config.events) || config.events.length === 0) {
      errors.push('events must be a non-empty array');
    } else {
      const validEvents = ['alert_created', 'alert_updated', 'alert_resolved', 'alert_acknowledged'];
      for (const event of config.events) {
        if (!validEvents.includes(event)) {
          errors.push(`invalid event: ${event}, valid values: ${validEvents.join(', ')}`);
        }
      }
    }
    return errors;
  }
}

module.exports = new WebhookController();
