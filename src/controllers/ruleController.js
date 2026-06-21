const store = require('../models/store');

class RuleController {
  listRules(req, res) {
    const { carrierId } = req.params;

    const carrier = store.getCarrier(carrierId);
    if (!carrier) {
      return res.status(404).json({ error: 'carrier_not_found' });
    }

    const rules = store.getAlertRulesByCarrier(carrierId);

    res.json({
      carrierId,
      count: rules.length,
      rules
    });
  }

  listRulesWithVehicleMatch(req, res) {
    const { vehicleId } = req.params;

    const vehicle = store.getVehicle(vehicleId);
    if (!vehicle) {
      return res.status(404).json({ error: 'vehicle_not_found' });
    }

    const matchedRules = store.getMatchingRulesForVehicle(vehicle);
    const allRules = store.getAlertRulesByCarrier(vehicle.carrierId);

    res.json({
      vehicleId,
      vehicleInfo: {
        plateNumber: vehicle.plateNumber,
        vehicleType: vehicle.vehicleType,
        vehicleTypeName: vehicle.vehicleTypeName,
        route: vehicle.route
      },
      matchedRulesCount: matchedRules.length,
      totalRulesCount: allRules.length,
      matchedRules: matchedRules.map(r => ({
        id: r.id,
        name: r.name,
        priority: r.priority,
        matchReason: r.matchReason,
        vehicleTypes: r.vehicleTypes,
        routes: r.routes,
        tirePressure: r.tirePressure,
        cooler: r.cooler,
        linkage: r.linkage
      })),
      unmatchedRules: allRules
        .filter(r => !matchedRules.find(m => m.id === r.id))
        .map(r => ({
          id: r.id,
          name: r.name,
          priority: r.priority,
          vehicleTypes: r.vehicleTypes,
          routes: r.routes,
          enabled: r.enabled
        }))
    });
  }

  getRule(req, res) {
    const { ruleId } = req.params;

    const rule = store.getAlertRule(ruleId);
    if (!rule) {
      return res.status(404).json({ error: 'rule_not_found' });
    }

    res.json(rule);
  }

  createRule(req, res) {
    const { carrierId } = req.params;
    const ruleData = req.body;

    const carrier = store.getCarrier(carrierId);
    if (!carrier) {
      return res.status(404).json({ error: 'carrier_not_found' });
    }

    const errors = this._validateRule(ruleData);
    if (errors.length > 0) {
      return res.status(400).json({ error: 'invalid_rule', details: errors });
    }

    const rule = store.upsertAlertRule({
      ...ruleData,
      carrierId
    });

    res.status(201).json({
      success: true,
      rule
    });
  }

  updateRule(req, res) {
    const { ruleId } = req.params;
    const updateData = req.body;

    const existing = store.getAlertRule(ruleId);
    if (!existing) {
      return res.status(404).json({ error: 'rule_not_found' });
    }

    const updated = store.upsertAlertRule({
      ...existing,
      ...updateData,
      id: ruleId
    });

    res.json({
      success: true,
      rule: updated
    });
  }

  deleteRule(req, res) {
    const { ruleId } = req.params;

    const existing = store.getAlertRule(ruleId);
    if (!existing) {
      return res.status(404).json({ error: 'rule_not_found' });
    }

    const deleted = store.deleteAlertRule(ruleId);

    res.json({
      success: deleted,
      message: deleted ? '规则已删除' : '删除失败'
    });
  }

  _validateRule(ruleData) {
    const errors = [];

    if (!ruleData.name) {
      errors.push('name is required');
    }

    if (ruleData.vehicleTypes !== undefined && !Array.isArray(ruleData.vehicleTypes)) {
      errors.push('vehicleTypes must be an array');
    }

    if (ruleData.routes !== undefined && !Array.isArray(ruleData.routes)) {
      errors.push('routes must be an array');
    }

    if (ruleData.priority !== undefined && typeof ruleData.priority !== 'number') {
      errors.push('priority must be a number');
    }

    if (!ruleData.tirePressure) {
      errors.push('tirePressure configuration is required');
    } else {
      if (typeof ruleData.tirePressure.lowPressureThreshold !== 'number') {
        errors.push('tirePressure.lowPressureThreshold must be a number');
      }
      if (ruleData.tirePressure.lowPressureThreshold <= 0) {
        errors.push('tirePressure.lowPressureThreshold must be positive');
      }
    }

    if (!ruleData.cooler) {
      errors.push('cooler configuration is required');
    } else {
      if (typeof ruleData.cooler.highLoadThreshold !== 'number') {
        errors.push('cooler.highLoadThreshold must be a number');
      }
      if (ruleData.cooler.highLoadThreshold < 0 || ruleData.cooler.highLoadThreshold > 100) {
        errors.push('cooler.highLoadThreshold must be between 0 and 100');
      }
      if (typeof ruleData.cooler.continuousDurationMinutes !== 'number') {
        errors.push('cooler.continuousDurationMinutes must be a number');
      }
      if (ruleData.cooler.continuousDurationMinutes <= 0) {
        errors.push('cooler.continuousDurationMinutes must be positive');
      }
    }

    return errors;
  }
}

module.exports = new RuleController();
