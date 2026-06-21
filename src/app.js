const express = require('express');
const { errorHandler, notFoundHandler, requestLogger } = require('./middleware/errorHandler');

const telemetryRoutes = require('./routes/telemetryRoutes');
const alertRoutes = require('./routes/alertRoutes');
const ruleRoutes = require('./routes/ruleRoutes');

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

app.use(notFoundHandler);
app.use(errorHandler);

const PORT = process.env.PORT || 3000;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`冷链告警服务已启动 - 端口 ${PORT}`);
    console.log(`健康检查: http://localhost:${PORT}/health`);
    console.log(`API 版本: v1`);
    console.log('');
    console.log('预置测试数据:');
    console.log('  承运商: carrier_001 (顺丰冷运)');
    console.log('  车辆: veh_001 (京A88888)');
    console.log('  默认规则: rule_carrier_001_default');
  });
}

module.exports = app;
