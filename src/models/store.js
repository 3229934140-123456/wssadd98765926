const { v4: uuidv4 } = require('uuid');

class MemoryStore {
  constructor() {
    this.vehicles = new Map();
    this.telemetryHistory = new Map();
    this.alertRules = new Map();
    this.alerts = new Map();
    this.acknowledgments = new Map();
    this.carriers = new Map();
    this._initSeedData();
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
      driverId: 'driver_001',
      driverName: '李师傅',
      driverPhone: '13900139000',
      route: '北京-上海',
      cargo: '生鲜冷链',
      status: 'running',
      createdAt: new Date().toISOString()
    });

    this.alertRules.set('rule_carrier_001_default', {
      id: 'rule_carrier_001_default',
      carrierId: 'carrier_001',
      name: '胎压冷机联动告警-默认规则',
      enabled: true,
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
  }

  getVehicle(id) {
    return this.vehicles.get(id);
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
    if (history.length > 1000) {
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

  getAlertRulesByCarrier(carrierId) {
    return Array.from(this.alertRules.values()).filter(r => r.carrierId === carrierId && r.enabled);
  }

  getAlertRule(id) {
    return this.alertRules.get(id);
  }

  upsertAlertRule(rule) {
    if (!rule.id) {
      rule.id = uuidv4();
      rule.createdAt = new Date().toISOString();
    }
    this.alertRules.set(rule.id, rule);
    return rule;
  }

  createAlert(alertData) {
    const alert = {
      id: uuidv4(),
      vehicleId: alertData.vehicleId,
      carrierId: alertData.carrierId,
      ruleId: alertData.ruleId,
      type: alertData.type || 'tire_cooler_linkage',
      level: alertData.level || 'high',
      title: alertData.title,
      description: alertData.description,
      details: alertData.details || {},
      status: 'pending',
      ackBy: null,
      ackAt: null,
      ackResult: null,
      dispatchedAt: new Date().toISOString(),
      resolvedAt: null,
      createdAt: new Date().toISOString()
    };
    this.alerts.set(alert.id, alert);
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

  getAlertsByCarrier(carrierId, options = {}) {
    let result = Array.from(this.alerts.values()).filter(a => a.carrierId === carrierId);
    if (options.status) {
      result = result.filter(a => a.status === options.status);
    }
    result.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return result;
  }

  updateAlertStatus(id, status, updateData = {}) {
    const alert = this.alerts.get(id);
    if (!alert) return null;
    alert.status = status;
    Object.assign(alert, updateData);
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
    }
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

  reset() {
    this.vehicles.clear();
    this.telemetryHistory.clear();
    this.alertRules.clear();
    this.alerts.clear();
    this.acknowledgments.clear();
    this.carriers.clear();
    this._initSeedData();
  }

  clearVehicleTelemetry(vehicleId) {
    this.telemetryHistory.delete(vehicleId);
  }
}

module.exports = new MemoryStore();
