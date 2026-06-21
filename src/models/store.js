const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(process.cwd(), 'data');
const PERSISTENT_FILES = {
  vehicles: 'vehicles.json',
  carriers: 'carriers.json',
  alertRules: 'alert-rules.json',
  alerts: 'alerts.json',
  acknowledgments: 'acknowledgments.json',
  pushFailures: 'push-failures.json',
  webhookConfigs: 'webhook-configs.json'
};

class MemoryStore {
  constructor() {
    this.vehicles = new Map();
    this.telemetryHistory = new Map();
    this.alertRules = new Map();
    this.alerts = new Map();
    this.acknowledgments = new Map();
    this.carriers = new Map();
    this.pushFailures = new Map();
    this.webhookConfigs = new Map();
    this._persistEnabled = true;
    this._loadPersistentData();
  }

  _ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  }

  _loadPersistentData() {
    this._ensureDataDir();

    const loadMap = (map, filename) => {
      const filePath = path.join(DATA_DIR, filename);
      if (fs.existsSync(filePath)) {
        try {
          const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
          for (const item of data) {
            map.set(item.id, item);
          }
          return data.length > 0;
        } catch (e) {
          console.error(`[Store] 加载 ${filename} 失败:`, e.message);
        }
      }
      return false;
    };

    const hasCarriers = loadMap(this.carriers, PERSISTENT_FILES.carriers);
    const hasVehicles = loadMap(this.vehicles, PERSISTENT_FILES.vehicles);
    const hasAlertRules = loadMap(this.alertRules, PERSISTENT_FILES.alertRules);
    const hasAlerts = loadMap(this.alerts, PERSISTENT_FILES.alerts);
    const hasAcknowledgments = loadMap(this.acknowledgments, PERSISTENT_FILES.acknowledgments);
    const hasPushFailures = loadMap(this.pushFailures, PERSISTENT_FILES.pushFailures);
    const hasWebhookConfigs = loadMap(this.webhookConfigs, PERSISTENT_FILES.webhookConfigs);

    const hasData = hasCarriers || hasVehicles || hasAlertRules || hasAlerts
      || hasAcknowledgments || hasPushFailures || hasWebhookConfigs;

    if (!hasData) {
      console.log('[Store] 未找到持久化数据，初始化种子数据');
      this._initSeedData();
      this._persistAll();
    } else {
      console.log(`[Store] 已加载持久化数据: ${this.carriers.size}承运商 ${this.vehicles.size}车辆 ${this.alertRules.size}规则 ${this.alerts.size}告警 ${this.acknowledgments.size}回执 ${this.webhookConfigs.size}Webhook`);
    }
  }

  _persistMap(map, filename) {
    if (!this._persistEnabled) return;
    this._ensureDataDir();
    const filePath = path.join(DATA_DIR, filename);
    const data = Array.from(map.values());
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
  }

  _persistAll() {
    this._persistMap(this.carriers, PERSISTENT_FILES.carriers);
    this._persistMap(this.vehicles, PERSISTENT_FILES.vehicles);
    this._persistMap(this.alertRules, PERSISTENT_FILES.alertRules);
    this._persistMap(this.alerts, PERSISTENT_FILES.alerts);
    this._persistMap(this.acknowledgments, PERSISTENT_FILES.acknowledgments);
    this._persistMap(this.pushFailures, PERSISTENT_FILES.pushFailures);
    this._persistMap(this.webhookConfigs, PERSISTENT_FILES.webhookConfigs);
  }

  _initSeedData() {
    this.carriers.set('carrier_001', {
      id: 'carrier_001',
      name: '顺丰冷运',
      contact: '张经理',
      phone: '13800138000',
      createdAt: new Date().toISOString()
    });

    this.vehicles.set('veh_001', {
      id: 'veh_001',
      plateNumber: '京A88888',
      carrierId: 'carrier_001',
      vehicleType: 'refrigerated_42ft',
      vehicleTypeName: '4.2米冷藏车',
      driverId: 'driver_001',
      driverName: '李师傅',
      driverPhone: '13900139000',
      route: '北京-上海',
      cargo: '生鲜冷链',
      status: 'running',
      createdAt: new Date().toISOString()
    });

    this.vehicles.set('veh_002', {
      id: 'veh_002',
      plateNumber: '京B66666',
      carrierId: 'carrier_001',
      vehicleType: 'refrigerated_68ft',
      vehicleTypeName: '6.8米冷藏车',
      driverId: 'driver_002',
      driverName: '王师傅',
      driverPhone: '13900139002',
      route: '北京-广州',
      cargo: '医药冷链',
      status: 'running',
      createdAt: new Date().toISOString()
    });

    this.alertRules.set('rule_carrier_001_default', {
      id: 'rule_carrier_001_default',
      carrierId: 'carrier_001',
      name: '胎压冷机联动告警-默认规则',
      priority: 100,
      enabled: true,
      vehicleTypes: [],
      routes: [],
      tirePressure: {
        lowPressureThreshold: 650,
        sameSideDoubleLow: true,
        sides: ['left', 'right']
      },
      cooler: {
        highLoadThreshold: 90,
        continuousDurationMinutes: 30
      },
      linkage: {
        requireBoth: true,
        level: 'high'
      },
      notification: {
        driverNotify: true,
        dispatcherNotify: true,
        shipperNotify: true,
        repeatIntervalMinutes: 15
      },
      createdAt: new Date().toISOString()
    });

    this.alertRules.set('rule_carrier_001_68ft', {
      id: 'rule_carrier_001_68ft',
      carrierId: 'carrier_001',
      name: '6.8米冷藏车-加强规则',
      priority: 200,
      enabled: true,
      vehicleTypes: ['refrigerated_68ft'],
      routes: [],
      tirePressure: {
        lowPressureThreshold: 680,
        sameSideDoubleLow: true,
        sides: ['left', 'right']
      },
      cooler: {
        highLoadThreshold: 85,
        continuousDurationMinutes: 20
      },
      linkage: {
        requireBoth: true,
        level: 'high'
      },
      notification: {
        driverNotify: true,
        dispatcherNotify: true,
        shipperNotify: true,
        repeatIntervalMinutes: 10
      },
      createdAt: new Date().toISOString()
    });

    this.webhookConfigs.set('webhook_carrier_001', {
      id: 'webhook_carrier_001',
      carrierId: 'carrier_001',
      name: '自建调度系统回调',
      enabled: true,
      url: 'http://localhost:9999/webhook/alerts',
      events: ['alert_created', 'alert_updated', 'alert_resolved'],
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      secretKey: 'whsec_abcdef1234567890abcdef1234567890abcdef12',
      retryPolicy: {
        maxRetries: 3,
        retryIntervalMinutes: 5
      },
      createdAt: new Date().toISOString()
    });
  }

  getVehicle(id) {
    return this.vehicles.get(id);
  }

  addVehicle(vehicle) {
    if (!vehicle.id) {
      vehicle.id = uuidv4();
      vehicle.createdAt = new Date().toISOString();
    }
    this.vehicles.set(vehicle.id, vehicle);
    this._persistMap(this.vehicles, PERSISTENT_FILES.vehicles);
    return vehicle;
  }

  addTelemetry(vehicleId, data) {
    const record = {
      id: uuidv4(),
      vehicleId,
      timestamp: data.timestamp || new Date().toISOString(),
      tirePressures: data.tirePressures,
      cooler: data.cooler,
      compartmentTemp: data.compartmentTemp,
      location: data.location,
      receivedAt: new Date().toISOString()
    };

    if (!this.telemetryHistory.has(vehicleId)) {
      this.telemetryHistory.set(vehicleId, []);
    }
    const history = this.telemetryHistory.get(vehicleId);
    history.push(record);
    if (history.length > 2000) {
      history.shift();
    }
    return record;
  }

  getRecentTelemetry(vehicleId, durationMs) {
    const history = this.telemetryHistory.get(vehicleId) || [];
    const cutoff = Date.now() - durationMs;
    return history.filter(t => new Date(t.timestamp).getTime() > cutoff);
  }

  getLatestTelemetry(vehicleId) {
    const history = this.telemetryHistory.get(vehicleId) || [];
    return history.length > 0 ? history[history.length - 1] : null;
  }

  getAllVehiclesByCarrier(carrierId) {
    return Array.from(this.vehicles.values()).filter(v => v.carrierId === carrierId);
  }

  getAlertRulesByCarrier(carrierId) {
    return Array.from(this.alertRules.values())
      .filter(r => r.carrierId === carrierId && r.enabled)
      .sort((a, b) => (b.priority || 0) - (a.priority || 0));
  }

  getMatchingRulesForVehicle(vehicle) {
    const allRules = this.getAlertRulesByCarrier(vehicle.carrierId);
    const matched = [];

    for (const rule of allRules) {
      const typeMatch = !rule.vehicleTypes || rule.vehicleTypes.length === 0
        || rule.vehicleTypes.includes(vehicle.vehicleType);

      const routeMatch = !rule.routes || rule.routes.length === 0
        || rule.routes.includes(vehicle.route);

      if (typeMatch && routeMatch) {
        matched.push({
          ...rule,
          matchReason: this._describeMatchReason(rule, vehicle)
        });
      }
    }

    return matched;
  }

  _describeMatchReason(rule, vehicle) {
    const reasons = [];
    if (!rule.vehicleTypes || rule.vehicleTypes.length === 0) {
      reasons.push('所有车型通用');
    } else if (rule.vehicleTypes.includes(vehicle.vehicleType)) {
      reasons.push(`匹配车型: ${vehicle.vehicleTypeName || vehicle.vehicleType}`);
    }
    if (!rule.routes || rule.routes.length === 0) {
      reasons.push('所有线路通用');
    } else if (rule.routes.includes(vehicle.route)) {
      reasons.push(`匹配线路: ${vehicle.route}`);
    }
    return reasons.join('，');
  }

  getAlertRule(id) {
    return this.alertRules.get(id);
  }

  upsertAlertRule(rule) {
    if (!rule.id) {
      rule.id = uuidv4();
      rule.createdAt = new Date().toISOString();
    }
    if (rule.priority === undefined) {
      rule.priority = 100;
    }
    if (!rule.vehicleTypes) {
      rule.vehicleTypes = [];
    }
    if (!rule.routes) {
      rule.routes = [];
    }
    this.alertRules.set(rule.id, rule);
    this._persistMap(this.alertRules, PERSISTENT_FILES.alertRules);
    return rule;
  }

  deleteAlertRule(id) {
    const deleted = this.alertRules.delete(id);
    if (deleted) {
      this._persistMap(this.alertRules, PERSISTENT_FILES.alertRules);
    }
    return deleted;
  }

  createAlert(alertData) {
    const alert = {
      id: uuidv4(),
      vehicleId: alertData.vehicleId,
      carrierId: alertData.carrierId,
      ruleId: alertData.ruleId,
      ruleName: alertData.ruleName,
      type: alertData.type || 'tire_cooler_linkage',
      level: alertData.level || 'high',
      title: alertData.title,
      description: alertData.description,
      details: alertData.details || {},
      status: 'pending',
      ackBy: null,
      ackAt: null,
      ackResult: null,
      escalationTimeoutMinutes: alertData.escalationTimeoutMinutes || 30,
      escalatedAt: null,
      escalatedBy: null,
      dispatchedAt: new Date().toISOString(),
      resolvedAt: null,
      createdAt: new Date().toISOString()
    };
    this.alerts.set(alert.id, alert);
    this._persistMap(this.alerts, PERSISTENT_FILES.alerts);
    return alert;
  }

  getAlert(id) {
    return this.alerts.get(id);
  }

  getActiveAlertsByVehicle(vehicleId) {
    return Array.from(this.alerts.values()).filter(
      a => a.vehicleId === vehicleId && a.status !== 'resolved'
    );
  }

  getAlertsByCarrierGrouped(carrierId) {
    const alerts = Array.from(this.alerts.values()).filter(a => a.carrierId === carrierId);
    return {
      pending: alerts.filter(a => a.status === 'pending'),
      processing: alerts.filter(a => a.status === 'processing'),
      escalation_pending: alerts.filter(a => a.status === 'escalation_pending'),
      resolved: alerts.filter(a => a.status === 'resolved')
    };
  }

  getAlertsByCarrier(carrierId, options = {}) {
    let result = Array.from(this.alerts.values()).filter(a => a.carrierId === carrierId);
    if (options.status) {
      if (Array.isArray(options.status)) {
        result = result.filter(a => options.status.includes(a.status));
      } else {
        result = result.filter(a => a.status === options.status);
      }
    }
    result.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return result;
  }

  updateAlertStatus(id, status, updateData = {}) {
    const alert = this.alerts.get(id);
    if (!alert) return null;
    alert.status = status;
    Object.assign(alert, updateData);
    this._persistMap(this.alerts, PERSISTENT_FILES.alerts);
    return alert;
  }

  addAcknowledgment(ackData) {
    const ack = {
      id: uuidv4(),
      alertId: ackData.alertId,
      actorType: ackData.actorType,
      actorId: ackData.actorId,
      actorName: ackData.actorName,
      action: ackData.action,
      result: ackData.result,
      remark: ackData.remark,
      createdAt: new Date().toISOString()
    };
    this.acknowledgments.set(ack.id, ack);

    const alert = this.alerts.get(ackData.alertId);
    if (alert) {
      alert.ackBy = ack.actorName;
      alert.ackAt = ack.createdAt;
      alert.ackResult = ack.result;
      if (ack.action === 'resolve' || ack.action === 'close') {
        alert.status = 'resolved';
        alert.resolvedAt = ack.createdAt;
      } else if (ack.action === 'acknowledge') {
        alert.status = 'processing';
      }
      this._persistMap(this.alerts, PERSISTENT_FILES.alerts);
    }

    this._persistMap(this.acknowledgments, PERSISTENT_FILES.acknowledgments);
    return ack;
  }

  getAcknowledgmentsByAlert(alertId) {
    return Array.from(this.acknowledgments.values())
      .filter(a => a.alertId === alertId)
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  }

  getCarrier(id) {
    return this.carriers.get(id);
  }

  getAllCarriers() {
    return Array.from(this.carriers.values());
  }

  getWebhookConfigsByCarrier(carrierId) {
    return Array.from(this.webhookConfigs.values()).filter(w => w.carrierId === carrierId && w.enabled);
  }

  getWebhookConfig(id) {
    return this.webhookConfigs.get(id);
  }

  upsertWebhookConfig(config) {
    if (!config.id) {
      config.id = uuidv4();
      config.createdAt = new Date().toISOString();
    }
    this.webhookConfigs.set(config.id, config);
    this._persistMap(this.webhookConfigs, PERSISTENT_FILES.webhookConfigs);
    return config;
  }

  addPushFailure(failureData) {
    const failure = {
      id: uuidv4(),
      carrierId: failureData.carrierId,
      alertId: failureData.alertId,
      eventType: failureData.eventType,
      webhookId: failureData.webhookId,
      webhookUrl: failureData.webhookUrl,
      payload: failureData.payload,
      error: failureData.error,
      statusCode: failureData.statusCode,
      retryCount: failureData.retryCount || 0,
      maxRetries: failureData.maxRetries || 3,
      nextRetryAt: failureData.nextRetryAt,
      status: 'pending_retry',
      forcedBy: failureData.forcedBy || null,
      isTest: failureData.isTest || false,
      createdAt: new Date().toISOString()
    };
    this.pushFailures.set(failure.id, failure);
    this._persistMap(this.pushFailures, PERSISTENT_FILES.pushFailures);
    return failure;
  }

  updatePushFailure(id, updateData) {
    const failure = this.pushFailures.get(id);
    if (!failure) return null;
    Object.assign(failure, updateData);
    this._persistMap(this.pushFailures, PERSISTENT_FILES.pushFailures);
    return failure;
  }

  getPushFailure(id) {
    return this.pushFailures.get(id);
  }

  getPendingPushFailures(carrierId) {
    let failures = Array.from(this.pushFailures.values())
      .filter(f => f.status === 'pending_retry');
    if (carrierId) {
      failures = failures.filter(f => f.carrierId === carrierId);
    }
    return failures.sort((a, b) => new Date(a.nextRetryAt) - new Date(b.nextRetryAt));
  }

  getAllPushFailures(carrierId, status) {
    let failures = Array.from(this.pushFailures.values());
    if (carrierId) {
      failures = failures.filter(f => f.carrierId === carrierId);
    }
    if (status) {
      failures = failures.filter(f => f.status === status);
    }
    return failures.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  getPushFailuresByAlert(alertId) {
    return Array.from(this.pushFailures.values())
      .filter(f => f.alertId === alertId)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  getCompensationOverview(carrierId, period) {
    const periodMs = { '1h': 3600000, '24h': 86400000, '7d': 604800000 }[period] || 86400000;
    const cutoff = Date.now() - periodMs;

    const allFailures = Array.from(this.pushFailures.values())
      .filter(f => f.carrierId === carrierId && new Date(f.createdAt).getTime() >= cutoff);

    const pendingRetry = allFailures.filter(f => f.status === 'pending_retry');
    const waitingWindow = pendingRetry.filter(f => new Date(f.nextRetryAt).getTime() > Date.now());
    const readyToRetry = pendingRetry.filter(f => new Date(f.nextRetryAt).getTime() <= Date.now());
    const retriedSuccess = allFailures.filter(f => f.status === 'retried_success');
    const retriedExhausted = allFailures.filter(f => f.status === 'retried_exhausted');
    const cancelled = allFailures.filter(f => f.status === 'cancelled');

    const totalAttempts = allFailures.length;
    const successCount = retriedSuccess.length;
    const successRate = totalAttempts > 0 ? Math.round((successCount / totalAttempts) * 100) : 100;

    const recentErrors = allFailures
      .filter(f => f.status !== 'retried_success')
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 5)
      .map(f => ({
        id: f.id,
        eventType: f.eventType,
        error: f.error || f.lastError,
        webhookUrl: f.webhookUrl,
        status: f.status,
        retryCount: f.retryCount,
        nextRetryAt: f.nextRetryAt,
        createdAt: f.createdAt
      }));

    return {
      carrierId,
      period,
      totalAttempts,
      successRate,
      failureCount: totalAttempts - successCount,
      pendingCompensation: pendingRetry.length,
      waitingWindow: waitingWindow.length,
      readyToRetry: readyToRetry.length,
      exhaustedCount: retriedExhausted.length,
      cancelledCount: cancelled.length,
      successCount,
      recentErrors
    };
  }

  checkAndEscalateAlerts() {
    const now = Date.now();
    const escalated = [];

    for (const alert of this.alerts.values()) {
      if (alert.status !== 'pending' && alert.status !== 'processing') continue;

      const timeoutMs = (alert.escalationTimeoutMinutes || 30) * 60 * 1000;
      const elapsed = now - new Date(alert.createdAt).getTime();

      if (elapsed > timeoutMs && alert.status === 'pending') {
        alert.status = 'escalation_pending';
        alert.escalatedAt = new Date().toISOString();
        alert.escalatedBy = 'system';
        this._persistMap(this.alerts, PERSISTENT_FILES.alerts);
        escalated.push(alert);
      } else if (alert.status === 'processing') {
        const processingTimeoutMs = timeoutMs * 2;
        const processingElapsed = alert.ackAt
          ? now - new Date(alert.ackAt).getTime()
          : now - new Date(alert.createdAt).getTime();
        if (processingElapsed > processingTimeoutMs) {
          alert.status = 'escalation_pending';
          alert.escalatedAt = new Date().toISOString();
          alert.escalatedBy = 'system';
          this._persistMap(this.alerts, PERSISTENT_FILES.alerts);
          escalated.push(alert);
        }
      }
    }

    return escalated;
  }

  generateSignatureKey() {
    return 'whsec_' + crypto.randomBytes(24).toString('hex');
  }

  reset() {
    this.vehicles.clear();
    this.telemetryHistory.clear();
    this.alertRules.clear();
    this.alerts.clear();
    this.acknowledgments.clear();
    this.carriers.clear();
    this.pushFailures.clear();
    this.webhookConfigs.clear();

    const files = Object.values(PERSISTENT_FILES);
    for (const file of files) {
      const filePath = path.join(DATA_DIR, file);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }

    this._initSeedData();
    this._persistAll();
  }

  clearVehicleTelemetry(vehicleId) {
    this.telemetryHistory.delete(vehicleId);
  }

  disablePersistence() {
    this._persistEnabled = false;
  }

  enablePersistence() {
    this._persistEnabled = true;
    this._persistAll();
  }
}

module.exports = new MemoryStore();
