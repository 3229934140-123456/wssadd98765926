const store = require('../models/store');

class NotificationService {
  constructor() {
    this.channels = {
      driverApp: [],
      dispatcher: [],
      shipper: []
    };
  }

  dispatch(alert) {
    const vehicle = store.getVehicle(alert.vehicleId);
    if (!vehicle) return { success: false, reason: 'vehicle_not_found' };

    const results = [];

    const driverMsg = this._formatDriverMessage(alert, vehicle);
    results.push(this._sendToChannel('driverApp', vehicle.driverId, driverMsg));

    const dispatcherMsg = this._formatDispatcherMessage(alert, vehicle);
    results.push(this._sendToChannel('dispatcher', vehicle.carrierId, dispatcherMsg));

    const shipperMsg = this._formatShipperMessage(alert, vehicle);
    results.push(this._sendToChannel('shipper', vehicle.carrierId, shipperMsg));

    return {
      alertId: alert.id,
      channels: results,
      dispatchedAt: new Date().toISOString()
    };
  }

  _formatDriverMessage(alert, vehicle) {
    const steps = [
      '请立即减速，保持安全车距',
      '观察仪表盘胎压报警灯，确认故障轮位',
      '打开双闪，缓慢停靠至安全区域',
      '使用车载工具检查对应轮胎气压，如漏气请更换备胎',
      '检查冷机运转状态，记录当前厢温',
      '通过App回执处理结果，调度将持续跟进'
    ];

    const lowTires = alert.details?.tire?.lowTires || [];
    const tireDesc = lowTires.map(t => this._translateTirePosition(t.position)).join('、');

    return {
      audience: 'driver',
      priority: 'urgent',
      alertId: alert.id,
      title: '⚠️ 胎压异常+冷机高负荷 请立即处理',
      content: `车辆${vehicle.plateNumber}检测到${tireDesc}胎压偏低，且冷机持续高负荷运行，请按步骤检查处理。`,
      checkSteps: steps,
      vehicleInfo: {
        plateNumber: vehicle.plateNumber,
        route: vehicle.route
      },
      tireDetail: alert.details?.tire,
      coolerDetail: alert.details?.cooler,
      location: alert.details?.location,
      actionRequired: '请在15分钟内回执处理进展',
      timestamp: new Date().toISOString()
    };
  }

  _formatDispatcherMessage(alert, vehicle) {
    const impact = this._assessRouteImpact(alert, vehicle);

    return {
      audience: 'dispatcher',
      priority: 'high',
      alertId: alert.id,
      title: `【联动告警】${vehicle.plateNumber} 胎压冷机异常`,
      summary: alert.description,
      vehicleInfo: {
        plateNumber: vehicle.plateNumber,
        driver: vehicle.driverName,
        driverPhone: vehicle.driverPhone,
        route: vehicle.route,
        cargo: vehicle.cargo
      },
      riskAssessment: {
        level: alert.level,
        type: 'tire_cooler_linkage',
        tireRisk: alert.details?.tire,
        coolerRisk: alert.details?.cooler,
        compartmentTemp: alert.details?.compartment
      },
      routeImpact: impact,
      location: alert.details?.location,
      suggestedActions: [
        '联系司机确认车辆状态和预计处置时间',
        '评估是否需要就近安排维修站支援',
        '监控厢温变化，评估货损风险',
        '如延误超过2小时，提前通报货主'
      ],
      timestamp: new Date().toISOString()
    };
  }

  _formatShipperMessage(alert, vehicle) {
    return {
      audience: 'shipper',
      visibility: 'summary_only',
      alertId: alert.id,
      vehiclePlate: vehicle.plateNumber,
      route: vehicle.route,
      status: 'processing',
      message: '温控风险已处置中',
      detail: '承运商已收到异常告警，司机和调度正在处理，温控保持可控。如有重大影响将第一时间通知您。',
      lastUpdate: new Date().toISOString()
    };
  }

  _assessRouteImpact(alert, vehicle) {
    const level = alert.level;
    const lowTireCount = alert.details?.tire?.lowTires?.length || 0;
    const coolerLoad = alert.details?.cooler?.avgLoad || 0;

    let delayEstimateMinutes = 0;
    let cargoRisk = 'low';

    if (level === 'high' && lowTireCount >= 2) {
      delayEstimateMinutes = 60;
      cargoRisk = coolerLoad > 90 ? 'high' : 'medium';
    } else if (level === 'medium' || lowTireCount === 1) {
      delayEstimateMinutes = 30;
      cargoRisk = 'medium';
    }

    return {
      delayEstimateMinutes,
      cargoRisk,
      description: this._describeImpact(delayEstimateMinutes, cargoRisk),
      requiresDriverAction: true,
      requiresDispatcherFollowup: true
    };
  }

  _describeImpact(delayMinutes, cargoRisk) {
    const delayDesc = delayMinutes >= 60 ? '可能造成较大延误' : '可能造成轻微延误';
    const riskDesc = cargoRisk === 'high' ? '货损风险较高' : cargoRisk === 'medium' ? '货损风险中等' : '货损风险较低';
    return `${delayDesc}，${riskDesc}。`;
  }

  _sendToChannel(channel, recipient, message) {
    if (!this.channels[channel]) {
      return { channel, success: false, reason: 'unknown_channel' };
    }
    this.channels[channel].push({ recipient, message });
    return {
      channel,
      recipient,
      success: true,
      messageId: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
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

  getChannelMessages(channel) {
    return this.channels[channel] || [];
  }

  clearChannel(channel) {
    if (this.channels[channel]) {
      this.channels[channel] = [];
    }
  }
}

module.exports = new NotificationService();
