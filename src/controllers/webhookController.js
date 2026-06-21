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

  async testWebhook(req, res, next) {
    try {
      const { webhookId } = req.params;
      const operatorInfo = {
        operatorName: req.body?.operatorName || req.headers['x-operator-name'] || null,
        operatorId: req.body?.operatorId || req.headers['x-operator-id'] || null
      };

      const result = await eventPushService.testWebhook(webhookId, operatorInfo);

      if (result.error === 'not_found') {
        return res.status(404).json({ error: 'webhook_not_found', message: result.message });
      }

      if (result.success) {
        return res.json({
          success: true,
          message: 'Webhook测试发送成功，对方系统已收到',
          webhookId: result.webhookId,
          webhookUrl: result.webhookUrl,
          statusCode: result.statusCode,
          response: result.response,
          eventType: result.eventType,
          timestamp: result.timestamp
        });
      }

      res.json({
        success: false,
        message: 'Webhook测试发送失败，失败记录已保存',
        webhookId: result.webhookId,
        webhookUrl: result.webhookUrl,
        statusCode: result.statusCode,
        error: result.error,
        eventType: result.eventType,
        timestamp: result.timestamp
      });
    } catch (e) {
      next(e);
    }
  }

  getCompensationOverview(req, res) {
    const { carrierId } = req.params;
    const { period = '24h' } = req.query;

    const carrier = store.getCarrier(carrierId);
    if (!carrier) {
      return res.status(404).json({ error: 'carrier_not_found' });
    }

    const validPeriods = ['1h', '24h', '7d'];
    if (!validPeriods.includes(period)) {
      return res.status(400).json({
        error: 'invalid_period',
        message: `无效的时间周期，可选值: ${validPeriods.join(', ')}`
      });
    }

    const overview = store.getCompensationOverview(carrierId, period);

    res.json(overview);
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

    const now = Date.now();
    const stats = {
      pending_retry: failures.filter(f => f.status === 'pending_retry').length,
      waiting_window: failures.filter(f => f.status === 'pending_retry' && f.nextRetryAt && new Date(f.nextRetryAt).getTime() > now).length,
      ready_to_retry: failures.filter(f => f.status === 'pending_retry' && (!f.nextRetryAt || new Date(f.nextRetryAt).getTime() <= now)).length,
      retried_success: failures.filter(f => f.status === 'retried_success').length,
      retried_exhausted: failures.filter(f => f.status === 'retried_exhausted').length,
      cancelled: failures.filter(f => f.status === 'cancelled').length,
      is_test: failures.filter(f => f.isTest).length
    };

    const failuresWithMeta = failures.map(f => {
      const isWaiting = f.status === 'pending_retry'
        && f.nextRetryAt
        && new Date(f.nextRetryAt).getTime() > Date.now();
      return {
        ...f,
        isWaitingWindow: isWaiting,
        isReadyToRetry: f.status === 'pending_retry' && !isWaiting
      };
    });

    res.json({
      carrierId,
      status: filterStatus || 'all',
      count: failures.length,
      stats,
      failures: failuresWithMeta
    });
  }

  async retryFailure(req, res, next) {
    try {
      const { failureId } = req.params;
      const operatorInfo = {
        operatorName: req.body?.operatorName || req.headers['x-operator-name'] || null,
        operatorId: req.body?.operatorId || req.headers['x-operator-id'] || null
      };

      const result = await eventPushService.triggerManualRetry(failureId, operatorInfo);

      if (result.error === 'not_found') {
        return res.status(404).json({ error: 'failure_not_found', message: result.message });
      }

      if (result.status === 'exhausted_requires_operator') {
        return res.status(400).json({
          error: 'operator_required',
          message: result.message,
          failure: result.failure
        });
      }

      if (result.status === 'success' || result.status === 'already_success') {
        return res.json({
          success: true,
          status: result.status,
          message: result.message,
          wasForced: result.wasForced || false,
          wasWaitingWindow: result.wasWaitingWindow || false,
          forcedBy: result.forcedBy || null,
          statusCode: result.statusCode,
          response: result.response,
          failure: result.failure
        });
      }

      res.status(200).json({
        success: false,
        status: result.status,
        message: result.message,
        wasForced: result.wasForced || false,
        wasWaitingWindow: result.wasWaitingWindow || false,
        forcedBy: result.forcedBy || null,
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
      const validEvents = ['alert_created', 'alert_updated', 'alert_resolved', 'alert_acknowledged', 'webhook_test'];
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
