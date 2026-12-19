import { Router } from 'express';
import { AutoCollectTrigger } from '../types.js';
import { InspectorService } from '../services/inspector-service.js';
import { getActorId } from './helpers.js';

const VALID_TRIGGERS = new Set<AutoCollectTrigger>(['STARTUP', 'APP_OPEN', 'DAILY_0800', 'MANUAL']);

/**
 * 自动采集调度与多维诊断路由
 */
export function createAutoCollectRouter(service: InspectorService): Router {
  const router = Router();

  router.get('/api/auto-collect/status', (req, res, next) => {
    try {
      res.json(service.getAutoCollectStatus(getActorId(req)));
    } catch (e) {
      next(e);
    }
  });

  router.post('/api/auto-collect/trigger', async (req, res, next) => {
    try {
      const rawTrigger = String(req.body?.triggerType ?? 'MANUAL').toUpperCase() as AutoCollectTrigger;
      const triggerType: AutoCollectTrigger = VALID_TRIGGERS.has(rawTrigger) ? rawTrigger : 'MANUAL';
      const force = Boolean(req.body?.force);
      const result = await service.triggerAutoCollect(getActorId(req), triggerType, { force });
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  return router;
}
