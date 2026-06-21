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
    const errorMsg = result.error || (result.statusCode ? `HTTP ${result.statusCode}` : '未知错误');

    store.addPushFailure({
      carrierId: payload.carrierId,
      alertId: payload.id,
      eventType,
      webhookId: webhook.id,
      webhookUrl: webhook.url,
      payload,
      error: errorMsg,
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
      const errorMsg = result.error || (result.statusCode ? `HTTP ${result.statusCode}` : '未知错误');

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
            lastError: errorMsg
          });
          console.log(`[EventPush] 重试已耗尽 ${newRetryCount}/${failure.maxRetries}: ${failure.eventType} -> ${webhook.url}`);
        } else {
          const nextInterval = (webhook.retryPolicy?.retryIntervalMinutes || 5) * Math.pow(2, newRetryCount);
          const nextRetryAt = new Date(Date.now() + nextInterval * 60 * 1000).toISOString();
          store.updatePushFailure(failure.id, {
            status: 'pending_retry',
            retryCount: newRetryCount,
            lastRetryAt: new Date().toISOString(),
            lastError: errorMsg,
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
    const failure = store.getPushFailure(failureId);
    if (!failure) {
      return { success: false, error: 'not_found', message: '失败记录不存在' };
    }

    if (failure.status === 'retried_success') {
      return {
        success: true,
        status: 'already_success',
        message: '该失败记录已重试成功，无需再次重试',
        failure
      };
    }

    if (failure.status === 'cancelled') {
      return {
        success: false,
        status: 'cancelled',
        message: '该失败记录已取消',
        failure
      };
    }

    const webhook = store.getWebhookConfig(failure.webhookId);
    if (!webhook || !webhook.enabled) {
      store.updatePushFailure(failure.id, { status: 'cancelled' });
      return {
        success: false,
        status: 'webhook_disabled',
        message: '关联的 Webhook 不存在或已禁用',
        failure: store.getPushFailure(failure.id)
      };
    }

    const result = await this._sendWebhook(webhook, failure.eventType, failure.payload);
    const now = new Date().toISOString();
    const errorMsg = result.error || (result.statusCode ? `HTTP ${result.statusCode}` : '未知错误');

    if (result.success) {
      store.updatePushFailure(failure.id, {
        status: 'retried_success',
        retryCount: (failure.retryCount || 0) + 1,
        lastRetryAt: now,
        successResponse: result.response
      });
      return {
        success: true,
        status: 'success',
        message: '手动重试成功',
        statusCode: result.statusCode,
        response: result.response,
        failure: store.getPushFailure(failure.id)
      };
    } else {
      const newRetryCount = (failure.retryCount || 0) + 1;
      if (newRetryCount >= failure.maxRetries) {
        store.updatePushFailure(failure.id, {
          status: 'retried_exhausted',
          retryCount: newRetryCount,
          lastRetryAt: now,
          lastError: errorMsg
        });
        return {
          success: false,
          status: 'exhausted',
          message: `重试已耗尽 ${newRetryCount}/${failure.maxRetries}`,
          error: errorMsg,
          statusCode: result.statusCode,
          failure: store.getPushFailure(failure.id)
        };
      } else {
        const nextInterval = (webhook.retryPolicy?.retryIntervalMinutes || 5) * Math.pow(2, newRetryCount);
        const nextRetryAt = new Date(Date.now() + nextInterval * 60 * 1000).toISOString();
        store.updatePushFailure(failure.id, {
          status: 'pending_retry',
          retryCount: newRetryCount,
          lastRetryAt: now,
          lastError: errorMsg,
          nextRetryAt
        });
        return {
          success: false,
          status: 'failed_and_rescheduled',
          message: `重试失败 ${newRetryCount}/${failure.maxRetries}，已安排下次重试`,
          error: errorMsg,
          statusCode: result.statusCode,
          nextRetryAt,
          failure: store.getPushFailure(failure.id)
        };
      }
    }
  }

  getPushFailures(carrierId, status) {
    return store.getAllPushFailures(carrierId, status);
  }
}

module.exports = new EventPushService();
