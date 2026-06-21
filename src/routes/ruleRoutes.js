const express = require('express');
const router = express.Router();
const ruleController = require('../controllers/ruleController');

router.get('/carriers/:carrierId/rules', ruleController.listRules.bind(ruleController));
router.get('/vehicles/:vehicleId/rules/match', ruleController.listRulesWithVehicleMatch.bind(ruleController));
router.get('/rules/:ruleId', ruleController.getRule.bind(ruleController));
router.post('/carriers/:carrierId/rules', ruleController.createRule.bind(ruleController));
router.put('/rules/:ruleId', ruleController.updateRule.bind(ruleController));
router.delete('/rules/:ruleId', ruleController.deleteRule.bind(ruleController));

module.exports = router;
