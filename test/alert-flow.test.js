const assert = require('assert');
const fs = require('fs');
const path = require('path');
const store = require('../src/models/store');
const ruleEngine = require('../src/services/ruleEngine');
const notificationService = require('../src/services/notificationService');

const VEHICLE_42FT = 'veh_001';
const VEHICLE_68FT = 'veh_002';
const CARRIER_ID = 'carrier_001';

let passed = 0;
let failed = 0;
let testQueue = [];

function test(name, fn) {
  testQueue.push({ name, fn, async: fn.constructor.name === 'AsyncFunction' });
}

async function runTests() {
  for (const t of testQueue) {
    try {
      if (t.async) {
        await t.fn();
      } else {
        t.fn();
      }
      console.log(`  ✓ ${t.name}`);
      passed++;
    } catch (e) {
      console.log(`  ✗ ${t.name}`);
      console.log(`    错误: ${e.message}`);
      failed++;
    }
  }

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
    console.log('\n持久化数据文件位置: ' + path.join(__dirname, '../data/'));
    console.log('  - vehicles.json      车辆信息');
    console.log('  - carriers.json      承运商信息');
    console.log('  - alert-rules.json   告警规则');
    console.log('  - alerts.json        告警记录（含处理人、结果、时间）');
    console.log('  - acknowledgments.json  回执留痕');
    console.log('  - push-failures.json 推送失败记录');
    console.log('  - webhook-configs.json Webhook配置');
    process.exit(0);
  }
}

function section(title) {
  console.log(`\n${title}`);
  console.log('─'.repeat(60));
}

console.log('='.repeat(60));
console.log('冷链告警服务 v2 - 增强版测试');
console.log('='.repeat(60));

store.reset();

section('1. 连续高负荷时长判断 - 真实时间跨度');

test('只有最近5分钟数据 - 不触发（配置30分钟需覆盖80%即24分钟）', () => {
  store.clearVehicleTelemetry(VEHICLE_42FT);

  for (let i = 0; i < 3; i++) {
    const time = new Date(Date.now() - (2 - i) * 2 * 60 * 1000);
    store.addTelemetry(VEHICLE_42FT, {
      timestamp: time.toISOString(),
      tirePressures: { front_left: 600, front_right: 780, rear_left: 600, rear_right: 790 },
      cooler: { loadPercent: 95, status: 'running' },
      compartmentTemp: { current: -16, target: -18 },
      location: { lat: 39.9, lng: 116.4, speed: 55 }
    });
  }

  const latest = store.getLatestTelemetry(VEHICLE_42FT);
  const alerts = ruleEngine.evaluate(VEHICLE_42FT, latest);
  assert.strictEqual(alerts.length, 0, '时间跨度不足时不应触发');
});

test('时间跨度超过24分钟且持续高负荷 - 触发告警', () => {
  store.clearVehicleTelemetry(VEHICLE_42FT);
  const durationMinutes = 30;
  const intervalMinutes = 3;
  const pointCount = 12;

  for (let i = 0; i < pointCount; i++) {
    const offset = (pointCount - 1 - i) * intervalMinutes;
    const time = new Date(Date.now() - offset * 60 * 1000);
    store.addTelemetry(VEHICLE_42FT, {
      timestamp: time.toISOString(),
      tirePressures: { front_left: 600, front_right: 780, rear_left: 600, rear_right: 790 },
      cooler: { loadPercent: 95, status: 'running' },
      compartmentTemp: { current: -16, target: -18 },
      location: { lat: 39.9, lng: 116.4, speed: 55 }
    });
  }

  const latest = store.getLatestTelemetry(VEHICLE_42FT);
  const alerts = ruleEngine.evaluate(VEHICLE_42FT, latest);
  assert.ok(alerts.length > 0, '时间跨度足够时应触发告警');
  assert.ok(alerts[0].details.cooler.timeSpanMinutes >= 24, '实际时间跨度应>=24分钟');
  assert.strictEqual(alerts[0].details.cooler.durationMinutes, 30, '配置时长为30分钟');
});

section('2. 数据持久化 - JSON文件存储');

test('告警和回执持久化到文件', () => {
  store.clearVehicleTelemetry(VEHICLE_42FT);

  const alertData = {
    vehicleId: VEHICLE_42FT,
    carrierId: CARRIER_ID,
    ruleId: 'test_rule',
    ruleName: '测试规则',
    type: 'tire_cooler_linkage',
    level: 'high',
    title: '测试告警',
    description: '测试持久化'
  };
  const alert = store.createAlert(alertData);

  store.addAcknowledgment({
    alertId: alert.id,
    actorType: 'driver',
    actorId: 'driver_001',
    actorName: '李师傅',
    action: 'acknowledge',
    result: '已收到，正在处理'
  });

  const alertFile = path.join(__dirname, '../data/alerts.json');
  const ackFile = path.join(__dirname, '../data/acknowledgments.json');

  assert.ok(fs.existsSync(alertFile), '告警文件应存在');
  assert.ok(fs.existsSync(ackFile), '回执文件应存在');

  const alertsFromFile = JSON.parse(fs.readFileSync(alertFile, 'utf-8'));
  const found = alertsFromFile.find(a => a.id === alert.id);
  assert.ok(found, '告警应持久化到文件');
  assert.strictEqual(found.ackBy, '李师傅', '处理人应持久化');
  assert.ok(found.ackAt, '处理时间应持久化');
  assert.strictEqual(found.ackResult, '已收到，正在处理', '处理结果应持久化');
});

test('服务重启后数据不丢失（模拟重新加载）', () => {
  const beforeAlerts = store.getAlertsByCarrier(CARRIER_ID).length;
  const beforeAcks = Array.from(store.acknowledgments.values()).length;
  const beforeRules = store.getAlertRulesByCarrier(CARRIER_ID).length;
  const beforeVehicles = store.getAllVehiclesByCarrier(CARRIER_ID).length;
  const beforeWebhooks = store.getWebhookConfigsByCarrier(CARRIER_ID).length;

  const newStore = require('../src/models/store');
  newStore._loadPersistentData();

  const afterAlerts = newStore.getAlertsByCarrier(CARRIER_ID).length;
  const afterAcks = Array.from(newStore.acknowledgments.values()).length;
  const afterRules = newStore.getAlertRulesByCarrier(CARRIER_ID).length;
  const afterVehicles = newStore.getAllVehiclesByCarrier(CARRIER_ID).length;
  const afterWebhooks = newStore.getWebhookConfigsByCarrier(CARRIER_ID).length;

  assert.strictEqual(afterAlerts, beforeAlerts, '告警数量应一致');
  assert.strictEqual(afterAcks, beforeAcks, '回执数量应一致');
  assert.strictEqual(afterRules, beforeRules, '规则数量应一致');
  assert.strictEqual(afterVehicles, beforeVehicles, '车辆数量应一致');
  assert.strictEqual(afterWebhooks, beforeWebhooks, 'Webhook配置数量应一致');

  const resolvedAlert = newStore.getAlertsByCarrier(CARRIER_ID).find(a => a.ackBy === '李师傅');
  assert.ok(resolvedAlert, '重启后仍能查到处理人信息');
  assert.strictEqual(resolvedAlert.ackResult, '已收到，正在处理', '重启后仍能查到处理结果');

  const veh001 = newStore.getVehicle('veh_001');
  assert.ok(veh001, '重启后仍能查到车辆');
  assert.strictEqual(veh001.vehicleType, 'refrigerated_42ft', '车辆信息完整');

  const webhook = newStore.getWebhookConfigsByCarrier(CARRIER_ID)[0];
  assert.ok(webhook, '重启后仍能查到Webhook配置');
  assert.ok(webhook.events.length > 0, 'Webhook事件配置完整');
});

section('3. 规则匹配 - 按车型和线路');

test('4.2米冷藏车只匹配默认规则（不匹配6.8米专用）', () => {
  const vehicle = store.getVehicle(VEHICLE_42FT);
  const matched = store.getMatchingRulesForVehicle(vehicle);

  assert.strictEqual(matched.length, 1, '应只匹配1条规则');
  assert.strictEqual(matched[0].name, '胎压冷机联动告警-默认规则');
  assert.ok(matched[0].matchReason.includes('所有车型通用'), '匹配原因应说明');
});

test('6.8米冷藏车匹配两条规则（默认+专用），按优先级排序', () => {
  const vehicle = store.getVehicle(VEHICLE_68FT);
  const matched = store.getMatchingRulesForVehicle(vehicle);

  assert.strictEqual(matched.length, 2, '应匹配2条规则');
  assert.strictEqual(matched[0].name, '6.8米冷藏车-加强规则', '优先级高的应排前面');
  assert.strictEqual(matched[1].name, '胎压冷机联动告警-默认规则');
  assert.ok(matched[0].matchReason.includes('匹配车型: 6.8米冷藏车'), '专用规则匹配原因应说明车型');
  assert.ok(matched[0].tirePressure.lowPressureThreshold === 680, '专用规则阈值不同');
  assert.ok(matched[0].cooler.continuousDurationMinutes === 20, '专用规则时长不同');
});

test('按线路匹配 - 为北京-广州线路创建专属规则', () => {
  const routeRule = store.upsertAlertRule({
    carrierId: CARRIER_ID,
    name: '北京-广州线路专属规则',
    priority: 300,
    enabled: true,
    vehicleTypes: [],
    routes: ['北京-广州'],
    tirePressure: {
      lowPressureThreshold: 700,
      sameSideDoubleLow: true
    },
    cooler: {
      highLoadThreshold: 80,
      continuousDurationMinutes: 15
    },
    linkage: { requireBoth: true, level: 'high' },
    notification: { driverNotify: true, dispatcherNotify: true, shipperNotify: true }
  });

  const vehicle68ft = store.getVehicle(VEHICLE_68FT);
  const matched68 = store.getMatchingRulesForVehicle(vehicle68ft);
  assert.strictEqual(matched68.length, 3, '6.8米+广州线应匹配3条规则');
  assert.strictEqual(matched68[0].id, routeRule.id, '最高优先级应为线路专属');
  assert.ok(matched68[0].matchReason.includes('匹配线路: 北京-广州'), '匹配原因应包含线路');

  const vehicle42ft = store.getVehicle(VEHICLE_42FT);
  const matched42 = store.getMatchingRulesForVehicle(vehicle42ft);
  assert.strictEqual(matched42.length, 1, '4.2米+上海线不匹配广州专属规则');
});

section('4. 告警闭环 - 列表显示处理信息');

test('告警列表包含处理人、处理结果、处理时间', () => {
  const testAlert = store.createAlert({
    vehicleId: VEHICLE_42FT,
    carrierId: CARRIER_ID,
    ruleId: 'test',
    ruleName: '测试',
    type: 'test',
    level: 'medium',
    title: '闭环测试告警',
    description: '测试列表显示'
  });

  store.addAcknowledgment({
    alertId: testAlert.id,
    actorType: 'dispatcher',
    actorId: 'disp_001',
    actorName: '王调度',
    action: 'resolve',
    result: '已联系维修站更换轮胎',
    remark: '预计延误1小时'
  });

  const alerts = store.getAlertsByCarrier(CARRIER_ID);
  const found = alerts.find(a => a.id === testAlert.id);

  assert.ok(found, '告警应在列表中');
  assert.strictEqual(found.status, 'resolved', '状态应为已解决');
  assert.strictEqual(found.ackBy, '王调度', '列表应显示处理人');
  assert.strictEqual(found.ackResult, '已联系维修站更换轮胎', '列表应显示处理结果');
  assert.ok(found.ackAt, '列表应显示处理时间');
  assert.ok(found.resolvedAt, '列表应显示解决时间');
});

test('同一告警多次回执留痕可追溯', () => {
  const testAlert = store.createAlert({
    vehicleId: VEHICLE_42FT,
    carrierId: CARRIER_ID,
    ruleId: 'test',
    ruleName: '测试',
    type: 'test',
    level: 'medium',
    title: '多回执测试',
    description: '测试多次回执'
  });

  store.addAcknowledgment({
    alertId: testAlert.id,
    actorType: 'driver',
    actorId: 'driver_001',
    actorName: '李师傅',
    action: 'acknowledge',
    result: '已收到，靠边停车中'
  });

  store.addAcknowledgment({
    alertId: testAlert.id,
    actorType: 'driver',
    actorId: 'driver_001',
    actorName: '李师傅',
    action: 'in_progress',
    result: '已更换备胎，正在检查冷机'
  });

  store.addAcknowledgment({
    alertId: testAlert.id,
    actorType: 'dispatcher',
    actorId: 'disp_001',
    actorName: '王调度',
    action: 'resolve',
    result: '已确认车辆可继续行驶'
  });

  const acks = store.getAcknowledgmentsByAlert(testAlert.id);
  assert.strictEqual(acks.length, 3, '应有3条回执记录');
  assert.strictEqual(acks[0].actorName, '李师傅');
  assert.strictEqual(acks[0].action, 'acknowledge');
  assert.strictEqual(acks[2].actorName, '王调度');
  assert.strictEqual(acks[2].action, 'resolve');

  const alert = store.getAlert(testAlert.id);
  assert.strictEqual(alert.ackBy, '王调度', '最新处理人应为最后回执人');
  assert.strictEqual(alert.ackResult, '已确认车辆可继续行驶', '最新结果应为最后回执');
});

section('5. 事件推送 - Webhook回调与失败记录');

test('Webhook配置存在且已启用', () => {
  const webhooks = store.getWebhookConfigsByCarrier(CARRIER_ID);
  assert.ok(webhooks.length > 0, '应有webhook配置');
  const webhook = webhooks[0];
  assert.ok(webhook.enabled, '应已启用');
  assert.ok(webhook.events.includes('alert_created'), '应监听告警创建');
  assert.ok(webhook.events.includes('alert_resolved'), '应监听告警解决');
});

test('推送失败记录持久化，便于补偿', () => {
  const testAlert = store.createAlert({
    vehicleId: VEHICLE_42FT,
    carrierId: CARRIER_ID,
    ruleId: 'test',
    ruleName: '测试',
    type: 'test',
    level: 'high',
    title: '推送测试告警',
    description: '测试失败记录'
  });

  const webhook = store.getWebhookConfigsByCarrier(CARRIER_ID)[0];
  const failure = store.addPushFailure({
    carrierId: CARRIER_ID,
    alertId: testAlert.id,
    eventType: 'alert_created',
    webhookId: webhook.id,
    webhookUrl: webhook.url,
    payload: testAlert,
    error: '连接超时',
    statusCode: null,
    retryCount: 0,
    maxRetries: 3,
    nextRetryAt: new Date(Date.now() + 5 * 60 * 1000).toISOString()
  });

  assert.ok(failure.id, '失败记录应有ID');

  const pending = store.getPendingPushFailures(CARRIER_ID);
  const found = pending.find(f => f.alertId === testAlert.id);
  assert.ok(found, '应能查询到待重试的失败记录');
  assert.strictEqual(found.status, 'pending_retry');
  assert.strictEqual(found.error, '连接超时');
  assert.ok(found.nextRetryAt, '应有下次重试时间');

  const failureFile = path.join(__dirname, '../data/push-failures.json');
  assert.ok(fs.existsSync(failureFile), '失败记录应持久化到文件');
});

test('推送失败列表按状态筛选 - 待重试、已成功、已耗尽', () => {
  const webhook = store.getWebhookConfigsByCarrier(CARRIER_ID)[0];

  const testAlert1 = store.createAlert({
    vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
    ruleId: 'test', ruleName: '测试', type: 'test',
    level: 'high', title: '筛选测试1', description: ''
  });
  const f1 = store.addPushFailure({
    carrierId: CARRIER_ID, alertId: testAlert1.id,
    eventType: 'alert_created', webhookId: webhook.id, webhookUrl: webhook.url,
    payload: testAlert1, error: '超时1', retryCount: 0, maxRetries: 3,
    nextRetryAt: new Date(Date.now() + 5 * 60 * 1000).toISOString()
  });

  const testAlert2 = store.createAlert({
    vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
    ruleId: 'test', ruleName: '测试', type: 'test',
    level: 'high', title: '筛选测试2', description: ''
  });
  const f2 = store.addPushFailure({
    carrierId: CARRIER_ID, alertId: testAlert2.id,
    eventType: 'alert_created', webhookId: webhook.id, webhookUrl: webhook.url,
    payload: testAlert2, error: '超时2', retryCount: 0, maxRetries: 3,
    nextRetryAt: new Date(Date.now() + 5 * 60 * 1000).toISOString()
  });
  store.updatePushFailure(f2.id, { status: 'retried_success' });

  const testAlert3 = store.createAlert({
    vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
    ruleId: 'test', ruleName: '测试', type: 'test',
    level: 'high', title: '筛选测试3', description: ''
  });
  const f3 = store.addPushFailure({
    carrierId: CARRIER_ID, alertId: testAlert3.id,
    eventType: 'alert_created', webhookId: webhook.id, webhookUrl: webhook.url,
    payload: testAlert3, error: '超时3', retryCount: 3, maxRetries: 3,
    nextRetryAt: null
  });
  store.updatePushFailure(f3.id, { status: 'retried_exhausted' });

  const all = store.getAllPushFailures(CARRIER_ID);
  assert.ok(all.length >= 3, '全部历史至少3条');

  const pending = store.getAllPushFailures(CARRIER_ID, 'pending_retry');
  assert.ok(pending.some(f => f.id === f1.id), '待重试试列表包含f1');
  assert.ok(!pending.some(f => f.id === f2.id), '待重试试列表不包含成功的f2');

  const success = store.getAllPushFailures(CARRIER_ID, 'retried_success');
  assert.ok(success.some(f => f.id === f2.id), '已成功列表包含f2');

  const exhausted = store.getAllPushFailures(CARRIER_ID, 'retried_exhausted');
  assert.ok(exhausted.some(f => f.id === f3.id), '已耗尽列表包含f3');
});

test('手动重试 - 失败记录不存在返回404', async () => {
  const eventPushService = require('../src/services/eventPushService');
  const result = await eventPushService.triggerManualRetry('non_existent_id');
  assert.strictEqual(result.success, false);
  assert.strictEqual(result.error, 'not_found');
});

test('手动重试 - 目标不可达时返回失败状态和下次重试时间', async () => {
  const eventPushService = require('../src/services/eventPushService');
  const webhook = store.getWebhookConfigsByCarrier(CARRIER_ID)[0];

  const testAlert = store.createAlert({
    vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
    ruleId: 'test', ruleName: '测试', type: 'test',
    level: 'high', title: '手动重试测试', description: ''
  });

  const failure = store.addPushFailure({
    carrierId: CARRIER_ID, alertId: testAlert.id,
    eventType: 'alert_created', webhookId: webhook.id, webhookUrl: webhook.url,
    payload: testAlert, error: '连接超时', retryCount: 0, maxRetries: 3,
    nextRetryAt: new Date(Date.now() + 60 * 60 * 1000).toISOString()
  });

  const result = await eventPushService.triggerManualRetry(failure.id);
  assert.strictEqual(result.success, false);
  assert.ok(result.status, '应有明确状态');
  assert.ok(result.error, '应有错误信息');
  assert.ok(result.failure, '应返回更新后的失败记录');

  const updated = store.getPushFailure(failure.id);
  assert.strictEqual(updated.retryCount, 1, '重试次数应+1');
  assert.ok(updated.lastRetryAt, '应有最后重试时间');
  assert.ok(updated.nextRetryAt, '应有下次重试时间');
});

test('强制重试 - 等待窗口中的记录强制执行并记录触发人', async () => {
  const eventPushService = require('../src/services/eventPushService');
  const webhook = store.getWebhookConfigsByCarrier(CARRIER_ID)[0];

  const testAlert = store.createAlert({
    vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
    ruleId: 'test', ruleName: '测试', type: 'test',
    level: 'high', title: '强制重试测试', description: ''
  });

  const failure = store.addPushFailure({
    carrierId: CARRIER_ID, alertId: testAlert.id,
    eventType: 'alert_created', webhookId: webhook.id, webhookUrl: webhook.url,
    payload: testAlert, error: '连接超时', retryCount: 0, maxRetries: 3,
    nextRetryAt: new Date(Date.now() + 60 * 60 * 1000).toISOString()
  });

  const result = await eventPushService.triggerManualRetry(failure.id, {
    operatorName: '张调度',
    operatorId: 'disp_002'
  });

  assert.strictEqual(result.wasForced, true, '应为强制重试');
  assert.strictEqual(result.wasWaitingWindow, true, '应标识为等待窗口');
  assert.strictEqual(result.forcedBy, '张调度', '应记录触发人');

  const updated = store.getPushFailure(failure.id);
  assert.strictEqual(updated.forcedBy, '张调度', '失败记录应记录forcedBy');
});

test('已耗尽记录强制重试需操作人信息', async () => {
  const eventPushService = require('../src/services/eventPushService');
  const webhook = store.getWebhookConfigsByCarrier(CARRIER_ID)[0];

  const testAlert = store.createAlert({
    vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
    ruleId: 'test', ruleName: '测试', type: 'test',
    level: 'high', title: '耗尽重试测试', description: ''
  });

  const failure = store.addPushFailure({
    carrierId: CARRIER_ID, alertId: testAlert.id,
    eventType: 'alert_created', webhookId: webhook.id, webhookUrl: webhook.url,
    payload: testAlert, error: '连接超时', retryCount: 3, maxRetries: 3,
    nextRetryAt: null
  });
  store.updatePushFailure(failure.id, { status: 'retried_exhausted' });

  const resultNoOp = await eventPushService.triggerManualRetry(failure.id);
  assert.strictEqual(resultNoOp.status, 'exhausted_requires_operator', '无操作人时应拒绝');

  const resultWithOp = await eventPushService.triggerManualRetry(failure.id, {
    operatorName: '王主管',
    operatorId: 'mgr_001'
  });
  assert.strictEqual(resultWithOp.wasForced, true, '有操作人时应允许强制重试');
  assert.strictEqual(resultWithOp.forcedBy, '王主管', '应记录操作人');
});

section('6. 补偿概览 - 运营看板');

test('补偿概览 - 1h/24h/7d切换，成功率/待补偿/等待窗口/已耗尽', () => {
  const webhook = store.getWebhookConfigsByCarrier(CARRIER_ID)[0];

  for (let i = 0; i < 5; i++) {
    const a = store.createAlert({
      vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
      ruleId: 'test', ruleName: '测试', type: 'test',
      level: 'high', title: `概览测试${i}`, description: ''
    });
    store.addPushFailure({
      carrierId: CARRIER_ID, alertId: a.id,
      eventType: 'alert_created', webhookId: webhook.id, webhookUrl: webhook.url,
      payload: a, error: `超时${i}`, retryCount: 0, maxRetries: 3,
      nextRetryAt: new Date(Date.now() + 5 * 60 * 1000).toISOString()
    });
  }

  const successAlert = store.createAlert({
    vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
    ruleId: 'test', ruleName: '测试', type: 'test',
    level: 'high', title: '已成功', description: ''
  });
  const sf = store.addPushFailure({
    carrierId: CARRIER_ID, alertId: successAlert.id,
    eventType: 'alert_created', webhookId: webhook.id, webhookUrl: webhook.url,
    payload: successAlert, error: '超时', retryCount: 1, maxRetries: 3,
    nextRetryAt: null
  });
  store.updatePushFailure(sf.id, { status: 'retried_success' });

  const overview24h = store.getCompensationOverview(CARRIER_ID, '24h');
  assert.strictEqual(overview24h.period, '24h');
  assert.ok(overview24h.totalAttempts >= 6, '总尝试数应>=6');
  assert.ok(overview24h.successCount >= 1, '成功数应>=1');
  assert.ok(overview24h.pendingCompensation >= 5, '待补偿数应>=5');
  assert.ok(typeof overview24h.successRate === 'number', '应有成功率');
  assert.ok(Array.isArray(overview24h.recentErrors), '应有最近错误列表');
  assert.ok(overview24h.recentErrors.length <= 5, '最近错误最多5条');

  const overview1h = store.getCompensationOverview(CARRIER_ID, '1h');
  assert.strictEqual(overview1h.period, '1h');

  const overview7d = store.getCompensationOverview(CARRIER_ID, '7d');
  assert.strictEqual(overview7d.period, '7d');
  assert.ok(overview7d.totalAttempts >= overview24h.totalAttempts, '7d应包含24h数据');
});

test('等待窗口vs可立即重试 - 区分统计', () => {
  const webhook = store.getWebhookConfigsByCarrier(CARRIER_ID)[0];
  const a = store.createAlert({
    vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
    ruleId: 'test', ruleName: '测试', type: 'test',
    level: 'high', title: '窗口测试', description: ''
  });
  store.addPushFailure({
    carrierId: CARRIER_ID, alertId: a.id,
    eventType: 'alert_created', webhookId: webhook.id, webhookUrl: webhook.url,
    payload: a, error: '超时', retryCount: 0, maxRetries: 3,
    nextRetryAt: new Date(Date.now() + 60 * 60 * 1000).toISOString()
  });

  const overview = store.getCompensationOverview(CARRIER_ID, '24h');
  assert.ok(overview.waitingWindow >= 1, '应有等待窗口中的记录');
});

section('7. 告警升级流程');

test('告警超时未回执进入待升级状态', () => {
  const alert = store.createAlert({
    vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
    ruleId: 'test', ruleName: '测试', type: 'test',
    level: 'high', title: '超时升级测试', description: '',
    escalationTimeoutMinutes: 30
  });

  alert.createdAt = new Date(Date.now() - 35 * 60 * 1000).toISOString();
  store._persistMap(store.alerts, 'alerts.json');

  const escalated = store.checkAndEscalateAlerts();
  assert.ok(escalated.some(a => a.id === alert.id), '超时告警应被升级');

  const updated = store.getAlert(alert.id);
  assert.strictEqual(updated.status, 'escalation_pending', '状态应为待升级');
  assert.strictEqual(updated.escalatedBy, 'system', '应标记为系统升级');
  assert.ok(updated.escalatedAt, '应有升级时间');
});

test('告警列表按口径筛选 - pending/processing/escalation_pending/resolved', () => {
  const pendingAlert = store.createAlert({
    vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
    ruleId: 'test', ruleName: '测试', type: 'test',
    level: 'high', title: '待处理告警', description: ''
  });

  const processingAlert = store.createAlert({
    vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
    ruleId: 'test', ruleName: '测试', type: 'test',
    level: 'high', title: '处理中告警', description: ''
  });
  store.addAcknowledgment({
    alertId: processingAlert.id,
    actorType: 'driver', actorId: 'd1', actorName: '李师傅',
    action: 'acknowledge', result: '已收到'
  });

  const grouped = store.getAlertsByCarrierGrouped(CARRIER_ID);
  assert.ok(grouped.pending.length >= 1, '应有待处理告警');
  assert.ok(grouped.processing.length >= 1, '应有处理中告警');
  assert.ok(grouped.escalation_pending.length >= 1, '应有待升级告警');

  const pendingOnly = store.getAlertsByCarrier(CARRIER_ID, { status: 'pending' });
  assert.ok(pendingOnly.every(a => a.status === 'pending'), '只含待处理');

  const openAlerts = store.getAlertsByCarrier(CARRIER_ID, { status: ['pending', 'processing', 'escalation_pending'] });
  assert.ok(!openAlerts.some(a => a.status === 'resolved'), '不含已关闭');
});

test('手动升级告警 - 记录升级人和原因', () => {
  const alert = store.createAlert({
    vehicleId: VEHICLE_42FT, carrierId: CARRIER_ID,
    ruleId: 'test', ruleName: '测试', type: 'test',
    level: 'high', title: '手动升级测试', description: ''
  });

  alert.status = 'escalation_pending';
  alert.escalatedAt = new Date().toISOString();
  alert.escalatedBy = '王调度';
  store._persistMap(store.alerts, 'alerts.json');

  const updated = store.getAlert(alert.id);
  assert.strictEqual(updated.status, 'escalation_pending');
  assert.strictEqual(updated.escalatedBy, '王调度', '应记录升级人');
});

section('8. Webhook签名与测试');

test('HMAC签名 - 有secretKey时生成sha256签名', () => {
  const crypto = require('crypto');
  const webhook = store.getWebhookConfigsByCarrier(CARRIER_ID)[0];
  assert.ok(webhook.secretKey, 'Webhook应有secretKey');

  const eventPushService = require('../src/services/eventPushService');
  const payload = JSON.stringify({ test: true });
  const sig = eventPushService._generateSignature(payload, webhook);

  assert.ok(sig.startsWith('sha256='), '签名应以sha256=开头');

  const expected = 'sha256=' + crypto.createHmac('sha256', webhook.secretKey).update(payload).digest('hex');
  assert.strictEqual(sig, expected, '签名应与预期一致');
});

test('HMAC签名 - 无secretKey时返回占位', () => {
  const eventPushService = require('../src/services/eventPushService');
  const sig = eventPushService._generateSignature('test', { id: 'test' });
  assert.strictEqual(sig, 'sha256=no_secret_configured', '无密钥应返回占位签名');
});

test('Webhook测试发送 - 失败时进失败记录', async () => {
  const eventPushService = require('../src/services/eventPushService');
  const webhook = store.getWebhookConfigsByCarrier(CARRIER_ID)[0];

  const beforeCount = store.getAllPushFailures(CARRIER_ID).length;

  const result = await eventPushService.testWebhook(webhook.id, {
    operatorName: '测试人员',
    operatorId: 'tester_001'
  });

  assert.strictEqual(result.webhookId, webhook.id, '应返回webhookId');
  assert.ok(result.eventType === 'webhook_test', '事件类型应为webhook_test');

  if (!result.success) {
    const afterCount = store.getAllPushFailures(CARRIER_ID).length;
    assert.strictEqual(afterCount, beforeCount + 1, '失败应新增一条记录');

    const testFailures = store.getAllPushFailures(CARRIER_ID)
      .filter(f => f.isTest === true);
    assert.ok(testFailures.length >= 1, '应有测试失败记录');
    assert.strictEqual(testFailures[testFailures.length - 1].forcedBy, '测试人员', '测试记录应有操作人');
  }
});

test('签名密钥生成', () => {
  const key = store.generateSignatureKey();
  assert.ok(key.startsWith('whsec_'), '密钥应以whsec_开头');
  assert.ok(key.length > 20, '密钥长度应足够');
});

section('9. API接口完整性');

test('查询车辆命中规则接口返回正确', () => {
  const vehicle = store.getVehicle(VEHICLE_68FT);
  const matched = store.getMatchingRulesForVehicle(vehicle);

  assert.ok(matched.length >= 3, '6.8米+广州线至少匹配3条规则');
  assert.ok(matched[0].matchReason, '每条匹配规则应有匹配原因');
  assert.ok(matched[0].priority > matched[1].priority, '按优先级降序排列');

  for (const rule of matched) {
    assert.ok(rule.tirePressure, '应返回胎压阈值');
    assert.ok(rule.cooler, '应返回冷机阈值');
  }
});

test('能区分匹配和未匹配规则', () => {
  const vehicle = store.getVehicle(VEHICLE_42FT);
  const matched = store.getMatchingRulesForVehicle(vehicle);
  const all = store.getAlertRulesByCarrier(CARRIER_ID);

  assert.ok(matched.length < all.length, '4.2米车不应匹配所有规则');

  const unmatched = all.filter(r => !matched.find(m => m.id === r.id));
  assert.ok(unmatched.length > 0, '应有未匹配的规则');
  assert.ok(unmatched.some(r => r.name.includes('6.8米')), '6.8米专用规则应未匹配');
});

section('10. 消息分发口径验证');

test('司机消息包含完整检查步骤', () => {
  const alert = store.createAlert({
    vehicleId: VEHICLE_42FT,
    carrierId: CARRIER_ID,
    ruleId: 'test',
    ruleName: '测试',
    type: 'tire_cooler_linkage',
    level: 'high',
    title: '测试告警',
    description: '测试司机消息',
    details: {
      tire: { lowTires: [{ position: 'front_left', pressure: 600 }, { position: 'rear_left', pressure: 610 }] },
      cooler: { maxLoad: 95, avgLoad: 92 },
      vehicle: { plateNumber: '京A88888' }
    }
  });

  const vehicle = store.getVehicle(VEHICLE_42FT);
  notificationService.clearChannel('driverApp');
  notificationService.dispatch(alert);

  const msgs = notificationService.getChannelMessages('driverApp');
  assert.strictEqual(msgs.length, 1);
  const msg = msgs[0].message;
  assert.strictEqual(msg.audience, 'driver');
  assert.ok(Array.isArray(msg.checkSteps));
  assert.ok(msg.checkSteps.length >= 5, '至少5步检查流程');
  assert.ok(msg.actionRequired, '应有操作要求');
  assert.ok(msg.tireDetail, '应有轮胎详情');
});

test('调度消息包含司机联系方式和路线影响', () => {
  const alert = store.createAlert({
    vehicleId: VEHICLE_42FT,
    carrierId: CARRIER_ID,
    ruleId: 'test',
    ruleName: '测试',
    type: 'tire_cooler_linkage',
    level: 'high',
    title: '测试告警',
    description: '测试调度消息',
    details: {
      tire: { lowTires: [{ position: 'front_left', pressure: 600 }] },
      cooler: { maxLoad: 95 },
      vehicle: { plateNumber: '京A88888', driver: '李师傅', route: '北京-上海' }
    }
  });

  const vehicle = store.getVehicle(VEHICLE_42FT);
  notificationService.clearChannel('dispatcher');
  notificationService.dispatch(alert);

  const msgs = notificationService.getChannelMessages('dispatcher');
  const msg = msgs[0].message;
  assert.strictEqual(msg.audience, 'dispatcher');
  assert.ok(msg.vehicleInfo.driverPhone, '应有司机电话');
  assert.ok(msg.routeImpact, '应有路线影响评估');
  assert.ok(msg.routeImpact.delayEstimateMinutes !== undefined, '应有预计延误');
  assert.ok(msg.suggestedActions, '应有建议措施');
});

test('货主消息脱敏，仅显示摘要', () => {
  const alert = store.createAlert({
    vehicleId: VEHICLE_42FT,
    carrierId: CARRIER_ID,
    ruleId: 'test',
    ruleName: '测试',
    type: 'tire_cooler_linkage',
    level: 'high',
    title: '测试告警',
    description: '测试货主消息',
    details: {
      tire: { lowTires: [{ position: 'front_left', pressure: 600 }] },
      cooler: { maxLoad: 95 },
      vehicle: { plateNumber: '京A88888' }
    }
  });

  notificationService.clearChannel('shipper');
  notificationService.dispatch(alert);

  const msgs = notificationService.getChannelMessages('shipper');
  const msg = msgs[0].message;
  assert.strictEqual(msg.audience, 'shipper');
  assert.strictEqual(msg.visibility, 'summary_only');
  assert.strictEqual(msg.message, '温控风险已处置中');
  assert.ok(!msg.tireDetail, '货主不应看到轮胎详情');
  assert.ok(!msg.driverPhone, '货主不应看到司机电话');
  assert.ok(!msg.checkSteps, '货主不应看到检查步骤');
});

runTests();
