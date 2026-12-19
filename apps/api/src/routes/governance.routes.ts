import { Router } from 'express';
import { NotFoundError } from '../errors.js';
import { InspectorService } from '../services/inspector-service.js';
import { getActorId } from './helpers.js';

export function createGovernanceRouter(service: InspectorService): Router {
  const router = Router();

  router.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'domestic-shop-inspector-mvp', version: '0.1.0' });
  });

  router.get('/api/users', (_req, res) => {
    res.json({ users: service.listUsers() });
  });

  router.post('/api/demo/reset', async (req, res, next) => {
    try {
      service.assertManager(getActorId(req), '重置标准 3 店演示数据');
      service.resetAndSeedSection01Demo();
      // 同步刷新自动采集诊断结果，避免残留先前的 6 平台诊断视图
      await service.triggerAutoCollect(getActorId(req), 'MANUAL', { force: true });
      res.json({ ok: true, message: '已重置为标准 3 店演示数据（淘宝 A 店 / 抖店 B 店 / 京东 C 店）。' });
    } catch (e) {
      next(e);
    }
  });

  router.post('/api/demo/reset-showcase', async (req, res, next) => {
    try {
      service.assertManager(getActorId(req), '加载全功能脱敏展示数据');
      const seeded = service.resetAndSeedShowcaseDemo();
      // 立即执行一次强制自动采集，让诊断与历史面板立刻有结果
      await service.triggerAutoCollect(getActorId(req), 'MANUAL', { force: true });
      res.json({ ok: true, ...seeded });
    } catch (e) {
      next(e);
    }
  });

  // 运营回放与试用计时（对应第 03 节步骤 1 & 第 06 节关卡 ④）
  router.get('/api/timings', (req, res, next) => {
    try {
      res.json({ timings: service.listTrialTimings(getActorId(req)) });
    } catch (e) {
      next(e);
    }
  });

  router.post('/api/timings', (req, res, next) => {
    try {
      const created = service.addTrialTiming(getActorId(req), {
        workDate: String(req.body?.workDate || new Date().toISOString().slice(0, 10)),
        operatorName: String(req.body?.operatorName || '未填写'),
        shopScope: String(req.body?.shopScope || '全店'),
        mode: req.body?.mode === 'BASELINE_REPLAY' ? 'BASELINE_REPLAY' : 'SYSTEM_TRIAL',
        exportMinutes: Number(req.body?.exportMinutes ?? 0),
        checkMinutes: Number(req.body?.checkMinutes ?? 0),
        recordMinutes: Number(req.body?.recordMinutes ?? 0),
        baselineMinutes:
          req.body?.baselineMinutes === '' ||
          req.body?.baselineMinutes === undefined ||
          req.body?.baselineMinutes === null
            ? null
            : Number(req.body.baselineMinutes),
        anomalyVerified: Boolean(req.body?.anomalyVerified),
        note: String(req.body?.note ?? ''),
      });
      res.status(201).json({ timing: created });
    } catch (e) {
      next(e);
    }
  });

  // 21 平台 + 领星 ERP 能力矩阵与逐店五级验收记录
  router.get('/api/platforms', (req, res, next) => {
    try {
      res.json(service.getPlatformCatalogWithChecks(getActorId(req)));
    } catch (e) {
      next(e);
    }
  });

  router.patch('/api/platforms/:platformId', (req, res, next) => {
    try {
      const updated = service.updatePlatformCheck(getActorId(req), req.params.platformId, req.body ?? {});
      if (!updated) throw new NotFoundError('平台不存在');
      res.json({ platform: updated });
    } catch (e) {
      next(e);
    }
  });

  return router;
}
