import { Router } from 'express';
import { IssueWorkflowStatus } from '@inspector/core-engine';
import { InspectorService } from '../services/inspector-service.js';
import { getActorId } from './helpers.js';

export function createInspectionRouter(service: InspectorService): Router {
  const router = Router();

  router.get('/api/rules', (req, res, next) => {
    try {
      service.getUser(getActorId(req));
      res.json({ rules: service.listRules() });
    } catch (e) {
      next(e);
    }
  });

  router.get('/api/checklist', (req, res, next) => {
    try {
      res.json(service.getDailyChecklist(getActorId(req)));
    } catch (e) {
      next(e);
    }
  });

  router.get('/api/shops', (req, res, next) => {
    try {
      res.json({ shops: service.listShops(getActorId(req)) });
    } catch (e) {
      next(e);
    }
  });

  router.post('/api/shops', (req, res, next) => {
    try {
      const created = service.createShop(getActorId(req), req.body);
      res.status(201).json({ shop: created });
    } catch (e) {
      next(e);
    }
  });

  router.get('/api/shops/:shopId/drilldown', (req, res, next) => {
    try {
      res.json(service.getShopDrilldown(getActorId(req), req.params.shopId));
    } catch (e) {
      next(e);
    }
  });

  router.post('/api/shops/:shopId/recompute', (req, res, next) => {
    try {
      const user = service.assertShopAccess(getActorId(req), req.params.shopId);
      const snapshot = service.recomputeShop(req.params.shopId, user.displayName, req.body?.ruleConfig);
      res.json({ snapshot });
    } catch (e) {
      next(e);
    }
  });

  router.patch('/api/issues/:issueId', (req, res, next) => {
    try {
      const updated = service.updateIssue(getActorId(req), req.params.issueId, {
        status: req.body?.status as IssueWorkflowStatus | undefined,
        assignee: req.body?.assignee,
        note: req.body?.note,
        elapsedMinutes:
          req.body?.elapsedMinutes === '' || req.body?.elapsedMinutes === undefined
            ? undefined
            : req.body?.elapsedMinutes === null
              ? null
              : Number(req.body.elapsedMinutes),
      });
      res.json({ issue: updated });
    } catch (e) {
      next(e);
    }
  });

  return router;
}
