const store = require('../models/store');
const eventPushService = require('../services/eventPushService');

class AlertController {
  getAlert(req, res) {
    const { alertId } = req.params;
    const { audience = 'dispatcher' } = req.query;

    const alert = store.getAlert(alertId);
    if (!alert) {
      return res.status(404).json({ error: 'alert_not_found' });
    }

    const formatted = this._formatForAudience(alert, audience);
    res.json(formatted);
  }

  listAlerts(req, res) {
    const { carrierId } = req.params;
    const { status, audience = 'dispatcher' } = req.query;

    const carrier = store.getCarrier(carrierId);
    if (!carrier) {
      return res.status(404).json({ error: 'carrier_not_found' });
    }

    let statusFilter = status;
    if (status === 'open') {
      statusFilter = ['pending', 'processing', 'escalation_pending'];
    }

    const alerts = store.getAlertsByCarrier(carrierId, { status: statusFilter });
    const formatted = alerts.map(a => this._formatForAudience(a, audience));

    const grouped = store.getAlertsByCarrierGrouped(carrierId);

    res.json({
      carrierId,
      count: formatted.length,
      groupedCount: {
        pending: grouped.pending.length,
        processing: grouped.processing.length,
        escalation_pending: grouped.escalation_pending.length,
        resolved: grouped.resolved.length
      },
      alerts: formatted
    });
  }

  listVehicleAlerts(req, res) {
    const { vehicleId } = req.params;
    const { activeOnly = 'true' } = req.query;

    const vehicle = store.getVehicle(vehicleId);
    if (!vehicle) {
      return res.status(404).json({ error: 'vehicle_not_found' });
    }

    let alerts;
    if (activeOnly === 'true') {
      alerts = store.getActiveAlertsByVehicle(vehicleId);
    } else {
      alerts = store.getAlertsByCarrier(vehicle.carrierId).filter(a => a.vehicleId === vehicleId);
    }

    res.json({
      vehicleId,
      count: alerts.length,
      alerts
    });
  }

  async escalateAlert(req, res, next) {
    try {
      const { alertId } = req.params;
      const { operatorName, operatorId, reason } = req.body;

      const alert = store.getAlert(alertId);
      if (!alert) {
        return res.status(404).json({ error: 'alert_not_found', message: '告警不存在' });
      }

      if (alert.status === 'resolved') {
        return res.status(400).json({ error: 'already_resolved', message: '已关闭的告警无法升级' });
      }

      if (alert.status === 'escalation_pending') {
        return res.status(200).json({
          success: true,
          message: '告警已在待升级状态',
          alert
        });
      }

      const previousStatus = alert.status;
      alert.status = 'escalation_pending';
      alert.escalatedAt = new Date().toISOString();
      alert.escalatedBy = operatorName || 'manual';
      store._persistMap(store.alerts, 'alerts.json');

      store.addAcknowledgment({
        alertId,
        actorType: 'system',
        actorId: operatorId || 'system',
        actorName: operatorName || '系统',
        action: 'escalate',
        result: reason || '手动升级告警',
        remark: `从${previousStatus}状态升级`
      });

      const updatedAlert = store.getAlert(alertId);

      eventPushService.onAlertUpdated(updatedAlert, {
        field: 'status',
        oldValue: previousStatus,
        newValue: 'escalation_pending',
        reason: reason || '手动升级'
      }).catch(e => {
        console.error('[Alert] 升级事件推送异常:', e.message);
      });

      res.json({
        success: true,
        message: '告警已升级',
        previousStatus,
        alert: updatedAlert
      });
    } catch (e) {
      next(e);
    }
  }

  _formatForAudience(alert, audience) {
    switch (audience) {
      case 'shipper':
        return {
          id: alert.id,
          type: alert.type,
          status: alert.status,
          vehiclePlate: alert.details?.vehicle?.plateNumber || '',
          title: alert.status === 'escalation_pending' ? '温控风险升级处理中' : '温控风险提示',
          message: alert.status === 'escalation_pending' ? '温控风险已升级处理中' : '温控风险已处置中',
          lastUpdate: alert.escalatedAt || alert.ackAt || alert.createdAt
        };
      case 'driver':
        return {
          id: alert.id,
          type: alert.type,
          level: alert.level,
          status: alert.status,
          title: alert.title,
          description: alert.description,
          details: {
            tire: alert.details?.tire,
            cooler: alert.details?.cooler,
            location: alert.details?.location
          },
          escalationPending: alert.status === 'escalation_pending',
          ackBy: alert.ackBy,
          ackAt: alert.ackAt,
          escalatedAt: alert.escalatedAt,
          createdAt: alert.createdAt
        };
      case 'dispatcher':
      default:
        return alert;
    }
  }
}

module.exports = new AlertController();
