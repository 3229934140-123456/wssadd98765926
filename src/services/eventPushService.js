const http = require('http');
const https = require('https');
const { URL } = require('url');
const store = require('../models/store');

class EventPushService {
  constructor() {
    this.retryIntervalMs = 1 * 60 * 1000;
    this._startRetryScheduler();
  }

  async onAlertCreated(alert) {
    return this._pushEvent('alert_created', alert);
  }

  async onAlertUpdated(alert, updateInfo) {
    const payload = { ...alert, updateInfo };
    return this._pushEvent('alert_updated', payload);
  }

  async onAlertResolved(alert) {
    return this._pushEvent('alert_resolved', alert);
  }

  async onAlertAcknowledged(alert, acknowledgment) {
    const payload = { ...alert, acknowledgment };
    return this._pushEvent('alert_acknowledged', payload);
  }

  async _pushEvent(eventType, payload) {
    const webhooks = store.getWebhookConfigsByCarrier(payload.carrierId);
    const results = [];

    for (const webhook of webhooks) {
      if (!webhook.events || !webhook.events.includes(eventType)) {
        continue;
      }

      const result = await this._sendWebhook(webhook, eventType, payload);
      results.push(result);

      if (!result.success) {
        this._recordFailure(webhook, eventType, payload, result);
      }
    }

    return {
      eventType,
      alertId: payload.id,
      webhookCount: webhooks.length,
      results
    };
  }

  async _sendWebhook(webhook, eventType, payload) {
    const url = new URL(webhook.url);
    const eventPayload = {
      event: eventType,
      timestamp: new Date().toISOString(),
      data: payload
    };

    const postData = JSON.stringify(eventPayload);

    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: webhook.method || 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
        'X-Webhook-Event': eventType,
        'X-Webhook-Signature': this._generateSignature(postData, webhook),
        ...(webhook.headers || {})
      },
      timeout: 10000
    };

    const httpModule = url.protocol === 'https:' ? https : http;

    return new Promise((resolve) => {
      const req = httpModule.request(options, (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          const success = res.statusCode >= 200 && res.statusCode < 300;
          resolve({
            success,
            webhookId: webhook.id,
            webhookUrl: webhook.url,
            statusCode: res.statusCode,
            response: body.substring(0, 500),
            timestamp: new Date().toISOString()
          });
        });
      });

      req.on('timeout', () => {
        req.destroy(new Error('Request timeout'));
      });

      req.on('error', (error) => {
        resolve({
          success: false,
          webhookId: webhook.id,
          webhookUrl: webhook.url,
          error: error.message,
          timestamp: new Date().toISOString()
        });
      });

      req.write(postData);
      req.end();
    });
  }

  _generateSignature(payload, webhook) {
    return 'sha256=placeholder';
  }

  _recordFailure(webhook, eventType, payload, result) {
    const retryPolicy = webhook.retryPolicy || { maxRetries: 3, retryIntervalMinutes: 5 };
    const nextRetryAt = new Date(Date.now() + retryPolicy.retryIntervalMinutes * 60 * 1000).toISOString();

    store.addPushFailure({
      carrierId: payload.carrierId,
      alertId: payload.id,
      eventType,
      webhookId: webhook.id,
      webhookUrl: webhook.url,
      payload,
      error: result.error || `HTTP ${result.statusCode}`,
      statusCode: result.statusCode,
      retryCount: 0,
      maxRetries: retryPolicy.maxRetries,
      nextRetryAt
    });

    console.log(`[EventPush] 回调失败已记录: ${eventType} -> ${webhook.url}, 下次重试: ${nextRetryAt}`);
  }

  _startRetryScheduler() {
    setInterval(() => {
      this._processPendingFailures().catch(e => {
        console.error('[EventPush] 重试处理异常:', e.message);
      });
    }, this.retryIntervalMs);
    console.log('[EventPush] 失败重试调度器已启动');
  }

  async _processPendingFailures() {
    const now = Date.now();
    const pending = store.getPendingPushFailures();
    let processed = 0;

    for (const failure of pending) {
      if (new Date(failure.nextRetryAt).getTime() > now) {
        continue;
      }

      const webhook = store.getWebhookConfig(failure.webhookId);
      if (!webhook || !webhook.enabled) {
        store.updatePushFailure(failure.id, { status: 'cancelled' });
        continue;
      }

      processed++;
      const result = await this._sendWebhook(webhook, failure.eventType, failure.payload);

      if (result.success) {
        store.updatePushFailure(failure.id, {
          status: 'retried_success',
          lastRetryAt: new Date().toISOString(),
          successResponse: result.response
        });
        console.log(`[EventPush] 重试成功: ${failure.eventType} -> ${webhook.url}`);
      } else {
        const newRetryCount = (failure.retryCount || 0) + 1;
        if (newRetryCount >= failure.maxRetries) {
          store.updatePushFailure(failure.id, {
            status: 'retried_exhausted',
            retryCount: newRetryCount,
            lastRetryAt: new Date().toISOString(),
            lastError: result.error
          });
          console.log(`[EventPush] 重试已耗尽 ${newRetryCount}/${failure.maxRetries}: ${failure.eventType} -> ${webhook.url}`);
        } else {
          const nextInterval = (webhook.retryPolicy?.retryIntervalMinutes || 5) * Math.pow(2, newRetryCount);
          const nextRetryAt = new Date(Date.now() + nextInterval * 60 * 1000).toISOString();
          store.updatePushFailure(failure.id, {
            status: 'pending_retry',
            retryCount: newRetryCount,
            lastRetryAt: new Date().toISOString(),
            lastError: result.error,
            nextRetryAt
          });
          console.log(`[EventPush] 重试失败 ${newRetryCount}/${failure.maxRetries}, 下次: ${nextRetryAt}`);
        }
      }
    }

    if (processed > 0) {
      console.log(`[EventPush] 本次处理了 ${processed} 个待重试任务`);
    }
  }

  async triggerManualRetry(failureId) {
    const failure = store.updatePushFailure(failureId, { status: 'pending_retry' });
    if (failure) {
      await this._processPendingFailures();
    }
    return failure;
  }

  getPushFailures(carrierId, status) {
    let failures = store.getPendingPushFailures(carrierId);
    if (status && status !== 'pending_retry') {
      const allFailures = store.getPendingPushFailures(carrierId);
      const map = new Map(allFailures.map(f => [f.id, f]));
      failures = Array.from(map.values()).filter(f => f.status === status);
    }
    return failures;
  }
}

module.exports = new EventPushService();
