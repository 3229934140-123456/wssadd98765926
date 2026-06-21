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

    const validStatuses = ['pending_retry', 'retried_success', 'retried_exhausted', 'cancelled', 'all'];
    let filterStatus = null;

    if (status && status !== 'all') {
      if (!validStatuses.includes(status)) {
        return res.status(400).json({
          error: 'invalid_status',
          message: `无效的状态值，可选值: ${validStatuses.join(', ')}`
        });
      }
      filterStatus = status;
    }

    const failures = eventPushService.getPushFailures(carrierId, filterStatus);

    const stats = {
      pending_retry: failures.filter(f => f.status === 'pending_retry').length,
      retried_success: failures.filter(f => f.status === 'retried_success').length,
      retried_exhausted: failures.filter(f => f.status === 'retried_exhausted').length,
      cancelled: failures.filter(f => f.status === 'cancelled').length
    };

    res.json({
      carrierId,
      status: filterStatus || 'all',
      count: failures.length,
      stats,
      failures
    });
  }

  async retryFailure(req, res, next) {
    try {
      const { failureId } = req.params;
      const result = await eventPushService.triggerManualRetry(failureId);

      if (result.error === 'not_found') {
        return res.status(404).json({ error: 'failure_not_found', message: result.message });
      }

      if (result.status === 'success' || result.status === 'already_success') {
        return res.json({
          success: true,
          status: result.status,
          message: result.message,
          statusCode: result.statusCode,
          response: result.response,
          failure: result.failure
        });
      }

      res.status(200).json({
        success: false,
        status: result.status,
        message: result.message,
        error: result.error,
        statusCode: result.statusCode,
        nextRetryAt: result.nextRetryAt,
        failure: result.failure
      });
    } catch (e) {
      next(e);
    }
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
