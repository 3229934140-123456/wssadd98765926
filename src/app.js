const express = require('express');
const { errorHandler, notFoundHandler, requestLogger } = require('./middleware/errorHandler');

const telemetryRoutes = require('./routes/telemetryRoutes');
const alertRoutes = require('./routes/alertRoutes');
const ruleRoutes = require('./routes/ruleRoutes');
const webhookRoutes = require('./routes/webhookRoutes');

const eventPushService = require('./services/eventPushService');

const app = express();

app.use(express.json());
app.use(requestLogger);

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'cold-chain-alert-service',
    timestamp: new Date().toISOString()
  });
});

app.use('/api/v1', telemetryRoutes);
app.use('/api/v1', alertRoutes);
app.use('/api/v1', ruleRoutes);
app.use('/api/v1', webhookRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

const PORT = process.env.PORT || 3000;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`冷链告警服务已启动 - 端口 ${PORT}`);
    console.log(`健康检查: http://localhost:${PORT}/health`);
    console.log(`API 版本: v1`);
    console.log('');
    console.log('核心特性:');
    console.log('  ✓ JSON 持久化 - 服务重启数据不丢失');
    console.log('  ✓ 车型/线路规则匹配 - 多规则优先级调度');
    console.log('  ✓ 事件推送 - Webhook 回调 + 失败重试 + HMAC签名');
    console.log('  ✓ 告警闭环 - 回执留痕 + 超时升级 + 状态流转');
    console.log('  ✓ 补偿看板 - 成功率/待补偿/等待窗口/耗尽统计');
    console.log('  ✓ Webhook测试 - 配置即测 + 签名密钥');
    console.log('');
    console.log('预置测试数据:');
    console.log('  承运商: carrier_001 (顺丰冷运)');
    console.log('  车辆: veh_001 (4.2米冷藏车, 北京-上海)');
    console.log('  车辆: veh_002 (6.8米冷藏车, 北京-广州)');
    console.log('  规则: rule_carrier_001_default (默认规则)');
    console.log('  规则: rule_carrier_001_68ft (6.8米车型专用)');
    console.log('  Webhook: webhook_carrier_001 (回调地址已配置)');
  });
}

module.exports = app;
