const store = require('../models/store');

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

    const alerts = store.getAlertsByCarrier(carrierId, { status });
    const formatted = alerts.map(a => this._formatForAudience(a, audience));

    res.json({
      carrierId,
      count: formatted.length,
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

  _formatForAudience(alert, audience) {
    switch (audience) {
      case 'shipper':
        return {
          id: alert.id,
          type: alert.type,
          status: alert.status,
          vehiclePlate: alert.details?.vehicle?.plateNumber || '',
          title: '温控风险提示',
          message: '温控风险已处置中',
          lastUpdate: alert.ackAt || alert.createdAt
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
          ackBy: alert.ackBy,
          ackAt: alert.ackAt,
          createdAt: alert.createdAt
        };
      case 'dispatcher':
      default:
        return alert;
    }
  }
}

module.exports = new AlertController();
