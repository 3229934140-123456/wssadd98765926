const store = require('../models/store');
const ruleEngine = require('../services/ruleEngine');
const notificationService = require('../services/notificationService');
const eventPushService = require('../services/eventPushService');

class TelemetryController {
  async report(req, res) {
    const { vehicleId } = req.params;
    const data = req.body;

    const vehicle = store.getVehicle(vehicleId);
    if (!vehicle) {
      return res.status(404).json({ error: 'vehicle_not_found', message: '车辆不存在' });
    }

    const errors = this._validateData(data);
    if (errors.length > 0) {
      return res.status(400).json({ error: 'invalid_data', message: '数据格式错误', details: errors });
    }

    const telemetry = store.addTelemetry(vehicleId, data);

    const triggeredAlerts = ruleEngine.evaluate(vehicleId, telemetry);

    const dispatchedAlerts = [];
    for (const alertData of triggeredAlerts) {
      if (ruleEngine.isDuplicateAlert(vehicleId, alertData.ruleId)) {
        continue;
      }
      const alert = store.createAlert(alertData);
      const dispatchResult = notificationService.dispatch(alert);

      eventPushService.onAlertCreated(alert).catch(e => {
        console.error('[Telemetry] 事件推送异常:', e.message);
      });

      dispatchedAlerts.push({
        alert: {
          id: alert.id,
          type: alert.type,
          level: alert.level,
          title: alert.title,
          ruleName: alert.ruleName,
          matchReason: alertData.matchReason
        },
        dispatchResult
      });
    }

    res.json({
      success: true,
      telemetryId: telemetry.id,
      receivedAt: telemetry.receivedAt,
      vehicle: {
        id: vehicle.id,
        plateNumber: vehicle.plateNumber,
        vehicleType: vehicle.vehicleType,
        route: vehicle.route
      },
      alertsTriggered: dispatchedAlerts.length,
      alerts: dispatchedAlerts.map(a => a.alert)
    });
  }

  _validateData(data) {
    const errors = [];
    if (!data.tirePressures) {
      errors.push('tirePressures is required');
    } else {
      const positions = ['front_left', 'front_right', 'rear_left', 'rear_right'];
      for (const pos of positions) {
        if (typeof data.tirePressures[pos] !== 'number') {
          errors.push(`tirePressures.${pos} must be a number`);
        }
      }
    }
    if (!data.cooler) {
      errors.push('cooler is required');
    } else if (typeof data.cooler.loadPercent !== 'number') {
      errors.push('cooler.loadPercent must be a number');
    }
    if (!data.compartmentTemp) {
      errors.push('compartmentTemp is required');
    }
    if (!data.location) {
      errors.push('location is required');
    }
    return errors;
  }

  getHistory(req, res) {
    const { vehicleId } = req.params;
    const { limit = 50, minutes = 60 } = req.query;

    const vehicle = store.getVehicle(vehicleId);
    if (!vehicle) {
      return res.status(404).json({ error: 'vehicle_not_found' });
    }

    const durationMs = parseInt(minutes) * 60 * 1000;
    let history = store.getRecentTelemetry(vehicleId, durationMs);
    history = history.slice(-parseInt(limit));

    res.json({
      vehicleId,
      count: history.length,
      data: history
    });
  }
}

module.exports = new TelemetryController();
