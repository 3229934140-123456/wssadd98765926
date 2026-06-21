const assert = require('assert');
const store = require('../src/models/store');
const ruleEngine = require('../src/services/ruleEngine');
const notificationService = require('../src/services/notificationService');

const VEHICLE_ID = 'veh_001';
const CARRIER_ID = 'carrier_001';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ✗ ${name}`);
    console.log(`    错误: ${e.message}`);
    failed++;
  }
}

function section(title) {
  console.log(`\n${title}`);
  console.log('─'.repeat(60));
}

console.log('='.repeat(60));
console.log('冷链告警服务 - 核心流程测试');
console.log('='.repeat(60));

section('1. 数据模型测试');

test('预置车辆数据存在', () => {
  const vehicle = store.getVehicle(VEHICLE_ID);
  assert.ok(vehicle, '车辆应该存在');
  assert.strictEqual(vehicle.plateNumber, '京A88888');
  assert.strictEqual(vehicle.carrierId, CARRIER_ID);
});

test('预置承运商数据存在', () => {
  const carrier = store.getCarrier(CARRIER_ID);
  assert.ok(carrier, '承运商应该存在');
  assert.strictEqual(carrier.name, '顺丰冷运');
});

test('预置告警规则存在', () => {
  const rules = store.getAlertRulesByCarrier(CARRIER_ID);
  assert.ok(rules.length > 0, '应该有至少一条规则');
  const rule = rules[0];
  assert.strictEqual(rule.tirePressure.lowPressureThreshold, 650);
  assert.strictEqual(rule.cooler.highLoadThreshold, 90);
  assert.strictEqual(rule.cooler.continuousDurationMinutes, 30);
});

section('2. 遥测数据上报测试');

test('正常数据上报 - 无告警触发', () => {
  const telemetry = store.addTelemetry(VEHICLE_ID, {
    timestamp: new Date().toISOString(),
    tirePressures: {
      front_left: 780,
      front_right: 780,
      rear_left: 790,
      rear_right: 790
    },
    cooler: {
      loadPercent: 60,
      status: 'running',
      setTemp: -18
    },
    compartmentTemp: {
      current: -17.5,
      target: -18
    },
    location: {
      lat: 39.9042,
      lng: 116.4074,
      speed: 65
    }
  });

  assert.ok(telemetry.id, '应该返回遥测ID');
  assert.strictEqual(telemetry.vehicleId, VEHICLE_ID);

  const alerts = ruleEngine.evaluate(VEHICLE_ID, telemetry);
  assert.strictEqual(alerts.length, 0, '正常数据不应触发告警');
});

test('仅胎压偏低 - 不触发联动告警（需要冷机也高负荷）', () => {
  const telemetry = store.addTelemetry(VEHICLE_ID, {
    timestamp: new Date().toISOString(),
    tirePressures: {
      front_left: 600,
      front_right: 780,
      rear_left: 610,
      rear_right: 790
    },
    cooler: {
      loadPercent: 60,
      status: 'running'
    },
    compartmentTemp: { current: -17, target: -18 },
    location: { lat: 39.9, lng: 116.4, speed: 50 }
  });

  const alerts = ruleEngine.evaluate(VEHICLE_ID, telemetry);
  assert.strictEqual(alerts.length, 0, '仅胎压偏低、冷机正常时不应触发联动告警');
});

test('仅冷机高负荷 - 不触发联动告警（需要胎压也低）', () => {
  for (let i = 0; i < 8; i++) {
    const time = new Date(Date.now() - (7 - i) * 5 * 60 * 1000);
    store.addTelemetry(VEHICLE_ID, {
      timestamp: time.toISOString(),
      tirePressures: {
        front_left: 780,
        front_right: 780,
        rear_left: 790,
        rear_right: 790
      },
      cooler: { loadPercent: 95, status: 'running' },
      compartmentTemp: { current: -17, target: -18 },
      location: { lat: 39.9, lng: 116.4, speed: 60 }
    });
  }

  const latest = store.getLatestTelemetry(VEHICLE_ID);
  const alerts = ruleEngine.evaluate(VEHICLE_ID, latest);
  assert.strictEqual(alerts.length, 0, '仅冷机高负荷、胎压正常时不应触发联动告警');
});

test('胎压偏低 + 冷机高负荷 - 触发联动告警', () => {
  store.clearVehicleTelemetry(VEHICLE_ID);

  const rule = store.getAlertRulesByCarrier(CARRIER_ID)[0];
  const durationMinutes = rule.cooler.continuousDurationMinutes;
  const intervalMinutes = 4;
  const dataPointCount = Math.ceil(durationMinutes / intervalMinutes) + 2;

  for (let i = 0; i < dataPointCount; i++) {
    const offsetMinutes = (dataPointCount - 1 - i) * intervalMinutes;
    const time = new Date(Date.now() - offsetMinutes * 60 * 1000);
    store.addTelemetry(VEHICLE_ID, {
      timestamp: time.toISOString(),
      tirePressures: {
        front_left: 620,
        front_right: 780,
        rear_left: 600,
        rear_right: 790
      },
      cooler: { loadPercent: 92, status: 'running' },
      compartmentTemp: { current: -16.5, target: -18 },
      location: { lat: 39.9, lng: 116.4, speed: 58 }
    });
  }

  const latest = store.getLatestTelemetry(VEHICLE_ID);
  const alerts = ruleEngine.evaluate(VEHICLE_ID, latest);

  assert.ok(alerts.length > 0, '应该触发联动告警');
  const alert = alerts[0];
  assert.strictEqual(alert.type, 'tire_cooler_linkage');
  assert.strictEqual(alert.level, 'high');
  assert.ok(alert.title.includes('胎压冷机联动告警'));
  assert.ok(alert.details.tire.lowTires.length >= 2, '应该检测到至少2个轮胎低压');
  assert.ok(alert.details.cooler.maxLoad >= 90, '冷机高负荷');
});

section('3. 消息分发测试');

test('创建告警并分发 - 三种口径消息', () => {
  const latest = store.getLatestTelemetry(VEHICLE_ID);
  const alertsData = ruleEngine.evaluate(VEHICLE_ID, latest);

  notificationService.clearChannel('driverApp');
  notificationService.clearChannel('dispatcher');
  notificationService.clearChannel('shipper');

  const alert = store.createAlert(alertsData[0]);
  const result = notificationService.dispatch(alert);

  assert.ok(result.success !== false, '分发应该成功');
  assert.strictEqual(result.channels.length, 3, '应该分发到3个渠道');

  const driverMsgs = notificationService.getChannelMessages('driverApp');
  const dispatcherMsgs = notificationService.getChannelMessages('dispatcher');
  const shipperMsgs = notificationService.getChannelMessages('shipper');

  assert.strictEqual(driverMsgs.length, 1, '司机渠道应有1条消息');
  assert.strictEqual(dispatcherMsgs.length, 1, '调度渠道应有1条消息');
  assert.strictEqual(shipperMsgs.length, 1, '货主渠道应有1条消息');

  const driverMsg = driverMsgs[0].message;
  assert.strictEqual(driverMsg.audience, 'driver');
  assert.ok(driverMsg.checkSteps, '司机消息应包含检查步骤');
  assert.ok(Array.isArray(driverMsg.checkSteps));
  assert.ok(driverMsg.checkSteps.length >= 5, '检查步骤应不少于5步');
  assert.ok(driverMsg.actionRequired, '应有操作要求');

  const dispatcherMsg = dispatcherMsgs[0].message;
  assert.strictEqual(dispatcherMsg.audience, 'dispatcher');
  assert.ok(dispatcherMsg.vehicleInfo.driverPhone, '调度消息应包含司机电话');
  assert.ok(dispatcherMsg.routeImpact, '调度消息应包含路线影响评估');
  assert.ok(dispatcherMsg.suggestedActions, '调度消息应包含建议措施');
  assert.ok(Array.isArray(dispatcherMsg.suggestedActions));

  const shipperMsg = shipperMsgs[0].message;
  assert.strictEqual(shipperMsg.audience, 'shipper');
  assert.strictEqual(shipperMsg.visibility, 'summary_only');
  assert.strictEqual(shipperMsg.message, '温控风险已处置中');
  assert.ok(!shipperMsg.driverPhone, '货主消息不应包含司机电话');
  assert.ok(!shipperMsg.tireDetail, '货主消息不应包含详细胎压数据');
});

section('4. 告警回执与闭环测试');

test('司机确认告警 - 状态变为处理中', () => {
  const activeAlerts = store.getActiveAlertsByVehicle(VEHICLE_ID);
  assert.ok(activeAlerts.length > 0, '应该有活跃告警');

  const alertId = activeAlerts[0].id;

  const ack = store.addAcknowledgment({
    alertId,
    actorType: 'driver',
    actorId: 'driver_001',
    actorName: '李师傅',
    action: 'acknowledge',
    result: '已收到告警，正在靠边停车检查',
    remark: '左前轮和左后轮胎压偏低，已打开双闪'
  });

  assert.ok(ack.id, '回执应该有ID');
  assert.strictEqual(ack.actorType, 'driver');
  assert.strictEqual(ack.action, 'acknowledge');

  const updatedAlert = store.getAlert(alertId);
  assert.strictEqual(updatedAlert.status, 'processing', '告警状态应为处理中');
  assert.strictEqual(updatedAlert.ackBy, '李师傅');
});

test('司机回填处理结果 - 告警闭环', () => {
  const activeAlerts = store.getActiveAlertsByVehicle(VEHICLE_ID);
  const alertId = activeAlerts[0].id;

  const ack = store.addAcknowledgment({
    alertId,
    actorType: 'driver',
    actorId: 'driver_001',
    actorName: '李师傅',
    action: 'resolve',
    result: '已完成临时处理，可继续行驶',
    remark: '左后轮胎压已补充至720kPa，冷机已降载至75%，厢温稳定在-17.5℃，预计延误30分钟'
  });

  assert.strictEqual(ack.action, 'resolve');

  const updatedAlert = store.getAlert(alertId);
  assert.strictEqual(updatedAlert.status, 'resolved', '告警状态应为已解决');
  assert.ok(updatedAlert.resolvedAt, '应有解决时间');
  assert.ok(updatedAlert.ackResult, '应有处理结果');
});

test('告警历史可追溯', () => {
  const alerts = store.getAlertsByCarrier(CARRIER_ID);
  assert.ok(alerts.length > 0, '应该有告警记录');

  const resolved = alerts.filter(a => a.status === 'resolved');
  assert.ok(resolved.length > 0, '应该有已解决的告警');
});

test('回执记录可查询', () => {
  const alerts = store.getAlertsByCarrier(CARRIER_ID);
  const alertId = alerts[0].id;

  const acks = store.getAcknowledgmentsByAlert(alertId);
  assert.ok(acks.length >= 2, '应该有至少2条回执记录');
});

section('5. 规则配置测试');

test('查询承运商规则列表', () => {
  const rules = store.getAlertRulesByCarrier(CARRIER_ID);
  assert.ok(rules.length > 0, '应该有规则');
});

test('创建新规则', () => {
  const newRule = store.upsertAlertRule({
    carrierId: CARRIER_ID,
    name: '夏季高温加强规则',
    enabled: true,
    tirePressure: {
      lowPressureThreshold: 700,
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
      shipperNotify: false,
      repeatIntervalMinutes: 10
    }
  });

  assert.ok(newRule.id, '新规则应该有ID');
  assert.strictEqual(newRule.name, '夏季高温加强规则');
  assert.strictEqual(newRule.tirePressure.lowPressureThreshold, 700);
  assert.strictEqual(newRule.cooler.highLoadThreshold, 85);
});

section('6. 去重机制测试');

test('短时间内重复上报不重复触发', () => {
  store.clearVehicleTelemetry(VEHICLE_ID);
  const rules = store.getAlertRulesByCarrier(CARRIER_ID);
  const ruleCount = rules.length;

  const beforeCount = store.getActiveAlertsByVehicle(VEHICLE_ID).length;

  const rule = rules[0];
  const durationMinutes = rule.cooler.continuousDurationMinutes;
  for (let i = 0; i < 10; i++) {
    const time = new Date(Date.now() - (9 - i) * 3 * 60 * 1000);
    store.addTelemetry(VEHICLE_ID, {
      timestamp: time.toISOString(),
      tirePressures: {
        front_left: 620,
        front_right: 780,
        rear_left: 600,
        rear_right: 790
      },
      cooler: { loadPercent: 92, status: 'running' },
      compartmentTemp: { current: -16, target: -18 },
      location: { lat: 39.9, lng: 116.4, speed: 55 }
    });
  }

  let newAlertCount = 0;
  for (let i = 0; i < 3; i++) {
    const telemetry = store.addTelemetry(VEHICLE_ID, {
      timestamp: new Date().toISOString(),
      tirePressures: {
        front_left: 620,
        front_right: 780,
        rear_left: 600,
        rear_right: 790
      },
      cooler: { loadPercent: 92, status: 'running' },
      compartmentTemp: { current: -16, target: -18 },
      location: { lat: 39.9, lng: 116.4, speed: 55 }
    });

    const alertsData = ruleEngine.evaluate(VEHICLE_ID, telemetry);
    for (const alertData of alertsData) {
      if (!ruleEngine.isDuplicateAlert(VEHICLE_ID, alertData.ruleId)) {
        store.createAlert(alertData);
        newAlertCount++;
      }
    }
  }

  const afterCount = store.getActiveAlertsByVehicle(VEHICLE_ID).length;
  assert.strictEqual(newAlertCount, ruleCount, `只应产生${ruleCount}个新告警（每条规则1个）`);
  assert.strictEqual(afterCount - beforeCount, ruleCount, '活跃告警增量应等于规则数');
});

console.log('\n' + '='.repeat(60));
console.log('测试结果汇总');
console.log('='.repeat(60));
console.log(`通过: ${passed}`);
console.log(`失败: ${failed}`);
console.log(`总计: ${passed + failed}`);

if (failed > 0) {
  console.log('\n❌ 部分测试失败');
  process.exit(1);
} else {
  console.log('\n✅ 所有测试通过！');
  process.exit(0);
}
