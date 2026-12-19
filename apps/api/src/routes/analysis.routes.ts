import { Router } from 'express';
import { InspectorService } from '../services/inspector-service.js';
import { getActorId } from './helpers.js';

/**
 * 规则引擎配置、Kitagawa Mix/Rate 深度分析、GitHub Skill 目录与本地部署 AI 接入路由
 */
export function createAnalysisRouter(service: InspectorService): Router {
  const router = Router();

  // ── 规则配置与实时评估 ──
  router.get('/api/analysis/rules', (req, res, next) => {
    try {
      service.getUser(getActorId(req));
      res.json({ ruleConfig: service.getAnalysisRuleConfig() });
    } catch (e) {
      next(e);
    }
  });

  router.put('/api/analysis/rules', (req, res, next) => {
    try {
      const ruleConfig = service.updateAnalysisRuleConfig(getActorId(req), req.body ?? {});
      const analysis = service.evaluateRulesOnDemand(getActorId(req));
      res.json({ ruleConfig, analysis });
    } catch (e) {
      next(e);
    }
  });

  router.get('/api/analysis/overview', (req, res, next) => {
    try {
      const userId = getActorId(req);
      const analysis = service.evaluateRulesOnDemand(userId);
      res.json({
        ruleConfig: service.getAnalysisRuleConfig(),
        analysis,
        skills: service.listRegisteredSkills(),
        localAiConfig: service.getLocalAiConfigMasked(userId),
        history: service.listLocalAiAnalyses(userId),
      });
    } catch (e) {
      next(e);
    }
  });

  // ── GitHub Skill 与本地 AI 配置/测试/预览/执行 ──
  router.get('/api/local-ai/skills', (req, res, next) => {
    try {
      service.getUser(getActorId(req));
      res.json({ skills: service.listRegisteredSkills() });
    } catch (e) {
      next(e);
    }
  });

  router.get('/api/local-ai/config', (req, res, next) => {
    try {
      res.json({ config: service.getLocalAiConfigMasked(getActorId(req)) });
    } catch (e) {
      next(e);
    }
  });

  router.put('/api/local-ai/config', (req, res, next) => {
    try {
      const config = service.updateLocalAiConfig(getActorId(req), req.body ?? {});
      res.json({ config });
    } catch (e) {
      next(e);
    }
  });

  router.post('/api/local-ai/test', async (req, res, next) => {
    try {
      const result = await service.testLocalAi(getActorId(req), req.body ?? undefined);
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  router.post('/api/local-ai/preview-prompt', (req, res, next) => {
    try {
      const focusQuestion = typeof req.body?.focusQuestion === 'string' ? req.body.focusQuestion : '';
      const skillIds = Array.isArray(req.body?.skillIds) ? req.body.skillIds : undefined;
      res.json(service.previewLocalAiPrompt(getActorId(req), { focusQuestion, skillIds }));
    } catch (e) {
      next(e);
    }
  });

  router.post('/api/local-ai/analyze', async (req, res, next) => {
    try {
      const focusQuestion = typeof req.body?.focusQuestion === 'string' ? req.body.focusQuestion : '';
      const skillIds = Array.isArray(req.body?.skillIds) ? req.body.skillIds : undefined;
      const result = await service.runLocalAiAnalysis(getActorId(req), { focusQuestion, skillIds });
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  router.get('/api/local-ai/history', (req, res, next) => {
    try {
      res.json({ history: service.listLocalAiAnalyses(getActorId(req)) });
    } catch (e) {
      next(e);
    }
  });

  return router;
}
