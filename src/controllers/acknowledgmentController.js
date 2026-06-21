const store = require('../models/store');
const eventPushService = require('../services/eventPushService');

class AcknowledgmentController {
  async acknowledge(req, res) {
    const { alertId } = req.params;
    const { actorType, actorId, actorName, action, result, remark } = req.body;

    const alert = store.getAlert(alertId);
    if (!alert) {
      return res.status(404).json({ error: 'alert_not_found', message: '告警不存在' });
    }

    const errors = this._validateAck(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ error: 'invalid_data', details: errors });
    }

    if (alert.status === 'resolved') {
      return res.status(400).json({ error: 'already_resolved', message: '告警已处理完成' });
    }

    const previousStatus = alert.status;
    const ack = store.addAcknowledgment({
      alertId,
      actorType,
      actorId,
      actorName,
      action,
      result,
      remark
    });

    const updatedAlert = store.getAlert(alertId);

    eventPushService.onAlertAcknowledged(updatedAlert, ack).catch(e => {
      console.error('[Ack] 事件推送异常:', e.message);
    });

    if (updatedAlert.status === 'resolved' && previousStatus !== 'resolved') {
      eventPushService.onAlertResolved(updatedAlert).catch(e => {
        console.error('[Ack] 解决事件推送异常:', e.message);
      });
    } else if (updatedAlert.status !== previousStatus) {
      eventPushService.onAlertUpdated(updatedAlert, {
        field: 'status',
        oldValue: previousStatus,
        newValue: updatedAlert.status
      }).catch(e => {
        console.error('[Ack] 更新事件推送异常:', e.message);
      });
    }

    res.json({
      success: true,
      acknowledgment: ack,
      alertStatus: updatedAlert.status,
      message: this._getActionMessage(action)
    });
  }

  listAcknowledgments(req, res) {
    const { alertId } = req.params;

    const alert = store.getAlert(alertId);
    if (!alert) {
      return res.status(404).json({ error: 'alert_not_found' });
    }

    const acks = store.getAcknowledgmentsByAlert(alertId);

    res.json({
      alertId,
      count: acks.length,
      acknowledgments: acks
    });
  }

  _validateAck(data) {
    const errors = [];
    const validActions = ['acknowledge', 'in_progress', 'resolve', 'close', 'escalate'];
    const validActorTypes = ['driver', 'dispatcher', 'system'];

    if (!data.actorType || !validActorTypes.includes(data.actorType)) {
      errors.push(`actorType must be one of: ${validActorTypes.join(', ')}`);
    }
    if (!data.actorId) {
      errors.push('actorId is required');
    }
    if (!data.actorName) {
      errors.push('actorName is required');
    }
    if (!data.action || !validActions.includes(data.action)) {
      errors.push(`action must be one of: ${validActions.join(', ')}`);
    }
    if (!data.result) {
      errors.push('result is required');
    }
    return errors;
  }

  _getActionMessage(action) {
    const messages = {
      'acknowledge': '已确认收到告警',
      'in_progress': '处理中，已开始处置',
      'resolve': '告警已处理完成',
      'close': '告警已关闭',
      'escalate': '已升级处理'
    };
    return messages[action] || '操作成功';
  }
}

module.exports = new AcknowledgmentController();
