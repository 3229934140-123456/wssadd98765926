const store = require('../models/store');

const TIRE_POSITIONS = ['front_left', 'rear_left', 'front_right', 'rear_right'];

class RuleEngine {
  evaluate(vehicleId, telemetry) {
    const vehicle = store.getVehicle(vehicleId);
    if (!vehicle) return [];

    const rules = store.getMatchingRulesForVehicle(vehicle);
    if (rules.length === 0) return [];

    const triggeredAlerts = [];

    for (const rule of rules) {
      const result = this._evaluateRule(vehicleId, telemetry, rule, vehicle);
      if (result.triggered) {
        triggeredAlerts.push({
          ...result.alert,
          ruleName: rule.name,
          rulePriority: rule.priority,
          matchReason: rule.matchReason
        });
      }
    }

    return triggeredAlerts;
  }

  _evaluateRule(vehicleId, telemetry, rule, vehicle) {
    const tireResult = this._checkTirePressure(telemetry.tirePressures, rule.tirePressure);
    const coolerResult = this._checkCoolerLoad(vehicleId, rule.cooler);

    const isLinkageTriggered = rule.linkage?.requireBoth
      ? tireResult.triggered && coolerResult.triggered
      : tireResult.triggered || coolerResult.triggered;

    if (!isLinkageTriggered) {
      return { triggered: false };
    }

    const alert = this._buildAlert(vehicleId, telemetry, rule, vehicle, tireResult, coolerResult);
    return { triggered: true, alert };
  }

  _checkTirePressure(tirePressures, tireRule) {
    if (!tirePressures || !tireRule) return { triggered: false };

    const lowTires = [];
    for (const pos of TIRE_POSITIONS) {
      const pressure = tirePressures[pos];
      if (pressure !== undefined && pressure < tireRule.lowPressureThreshold) {
        lowTires.push({ position: pos, pressure });
      }
    }

    if (lowTires.length === 0) return { triggered: false };

    if (tireRule.sameSideDoubleLow) {
      const leftLow = lowTires.filter(t => t.position.endsWith('_left')).length;
      const rightLow = lowTires.filter(t => t.position.endsWith('_right')).length;
      const sameSideDouble = (leftLow >= 2) || (rightLow >= 2);
      if (!sameSideDouble) return { triggered: false };
    }

    return { triggered: true, lowTires };
  }

  _checkCoolerLoad(vehicleId, coolerRule) {
    if (!coolerRule) return { triggered: false };

    const durationMs = coolerRule.continuousDurationMinutes * 60 * 1000;
    const history = store.getRecentTelemetry(vehicleId, durationMs);

    if (history.length < 2) return { triggered: false };

    const earliestTime = new Date(history[0].timestamp).getTime();
    const latestTime = new Date(history[history.length - 1].timestamp).getTime();
    const actualSpanMs = latestTime - earliestTime;
    const minRequiredSpanMs = durationMs * 0.8;

    if (actualSpanMs < minRequiredSpanMs) {
      return {
        triggered: false,
        reason: 'insufficient_time_span',
        actualSpanMinutes: Math.round(actualSpanMs / 60000),
        requiredSpanMinutes: Math.ceil(minRequiredSpanMs / 60000)
      };
    }

    const expectedDataPoints = Math.ceil(coolerRule.continuousDurationMinutes / 5);
    if (history.length < expectedDataPoints * 0.6) return { triggered: false };

    let continuousHighLoad = true;
    let maxLoad = 0;
    let avgLoad = 0;
    let firstHighLoadTime = null;
    let lastHighLoadTime = null;

    for (const t of history) {
      const load = t.cooler?.loadPercent;
      if (load === undefined) continue;
      maxLoad = Math.max(maxLoad, load);
      avgLoad += load;
      if (load < coolerRule.highLoadThreshold) {
        continuousHighLoad = false;
      } else {
        if (!firstHighLoadTime) firstHighLoadTime = t.timestamp;
        lastHighLoadTime = t.timestamp;
      }
    }

    const validCount = history.filter(t => t.cooler?.loadPercent !== undefined).length;
    if (validCount > 0) {
      avgLoad = avgLoad / validCount;
    }

    if (!continuousHighLoad) {
      return { triggered: false, reason: 'not_continuous', maxLoad, avgLoad };
    }

    let actualHighLoadDurationMinutes = 0;
    if (firstHighLoadTime && lastHighLoadTime) {
      actualHighLoadDurationMinutes = Math.round(
        (new Date(lastHighLoadTime).getTime() - new Date(firstHighLoadTime).getTime()) / 60000
      );
    }

    return {
      triggered: true,
      maxLoad,
      avgLoad: Math.round(avgLoad),
      durationMinutes: coolerRule.continuousDurationMinutes,
      actualDurationMinutes: Math.max(actualHighLoadDurationMinutes, Math.round(actualSpanMs / 60000)),
      dataPoints: history.length,
      timeSpanMinutes: Math.round(actualSpanMs / 60000)
    };
  }

  _buildAlert(vehicleId, telemetry, rule, vehicle, tireResult, coolerResult) {
    const lowTireDesc = tireResult.lowTires
      .map(t => `${this._translateTirePosition(t.position)}: ${t.pressure}kPa`)
      .join('、');

    const title = '胎压冷机联动告警';
    const description = `车辆${vehicle.plateNumber}触发联动风险：${lowTireDesc}，冷机高负荷运行约${coolerResult.durationMinutes}分钟`;

    const details = {
      tire: {
        lowTires: tireResult.lowTires,
        threshold: rule.tirePressure.lowPressureThreshold
      },
      cooler: {
        maxLoad: coolerResult.maxLoad,
        avgLoad: coolerResult.avgLoad,
        threshold: rule.cooler.highLoadThreshold,
        durationMinutes: coolerResult.durationMinutes,
        actualDurationMinutes: coolerResult.actualDurationMinutes,
        timeSpanMinutes: coolerResult.timeSpanMinutes,
        dataPoints: coolerResult.dataPoints
      },
      compartment: {
        currentTemp: telemetry.compartmentTemp?.current,
        targetTemp: telemetry.compartmentTemp?.target
      },
      location: telemetry.location,
      vehicle: {
        plateNumber: vehicle.plateNumber,
        driver: vehicle.driverName,
        route: vehicle.route,
        cargo: vehicle.cargo
      },
      ruleId: rule.id,
      ruleName: rule.name
    };

    return {
      vehicleId,
      carrierId: vehicle.carrierId,
      ruleId: rule.id,
      type: 'tire_cooler_linkage',
      level: rule.linkage?.level || 'high',
      title,
      description,
      details
    };
  }

  _translateTirePosition(pos) {
    const map = {
      'front_left': '左前轮',
      'front_right': '右前轮',
      'rear_left': '左后轮',
      'rear_right': '右后轮'
    };
    return map[pos] || pos;
  }

  isDuplicateAlert(vehicleId, ruleId) {
    const activeAlerts = store.getActiveAlertsByVehicle(vehicleId);
    const cutoffTime = Date.now() - 15 * 60 * 1000;
    return activeAlerts.some(
      a => a.ruleId === ruleId && new Date(a.createdAt).getTime() > cutoffTime
    );
  }
}

module.exports = new RuleEngine();
