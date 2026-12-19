import { Router } from 'express';
import multer from 'multer';
import { BatchDataType, ColumnMapping, DataOrigin } from '@inspector/core-engine';
import { getDownloadableSampleFiles } from '../demo-seed.js';
import { BadRequestError, NotFoundError } from '../errors.js';
import { InspectorService } from '../services/inspector-service.js';
import { getActorId } from './helpers.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

export function createImportRouter(service: InspectorService): Router {
  const router = Router();

  // 导入预览（CSV/XLSX）
  router.post('/api/imports/preview', upload.single('file'), (req, res, next) => {
    try {
      if (!req.file) {
        throw new BadRequestError('请先选择需要上传的 CSV 或 XLSX 文件。');
      }
      const shopId = String(req.body?.shopId ?? '');
      const dataType = String(req.body?.dataType ?? 'orders') as BatchDataType;
      if (dataType !== 'orders' && dataType !== 'refunds') {
        throw new BadRequestError('dataType 必须为 orders 或 refunds。');
      }
      let mappingOverride: ColumnMapping | undefined;
      if (req.body?.mapping) {
        mappingOverride = JSON.parse(String(req.body.mapping)) as ColumnMapping;
      }
      const preview = service.previewImport({
        userId: getActorId(req),
        shopId,
        dataType,
        buffer: req.file.buffer,
        mappingOverride,
      });
      res.json(preview);
    } catch (e) {
      next(e);
    }
  });

  // 确认入库（支持幂等与补传修订）
  router.post('/api/imports/commit', upload.single('file'), (req, res, next) => {
    try {
      if (!req.file) {
        throw new BadRequestError('请先选择需要上传的 CSV 或 XLSX 文件。');
      }
      const shopId = String(req.body?.shopId ?? '');
      const dataType = String(req.body?.dataType ?? 'orders') as BatchDataType;
      if (dataType !== 'orders' && dataType !== 'refunds') {
        throw new BadRequestError('dataType 必须为 orders 或 refunds。');
      }
      const coverageStartUtc = String(req.body?.coverageStartUtc ?? '');
      const coverageEndUtc = String(req.body?.coverageEndUtc ?? '');
      const isCoverageVerified = String(req.body?.isCoverageVerified ?? 'true') !== 'false';
      const dataOrigin = (String(req.body?.dataOrigin ?? 'REAL').toUpperCase() === 'DEMO'
        ? 'DEMO'
        : 'REAL') as DataOrigin;
      let mappingOverride: ColumnMapping | undefined;
      if (req.body?.mapping) {
        mappingOverride = JSON.parse(String(req.body.mapping)) as ColumnMapping;
      }

      const fileName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
      const result = service.commitImport({
        userId: getActorId(req),
        shopId,
        dataType,
        fileName,
        buffer: req.file.buffer,
        coverageStartUtc,
        coverageEndUtc,
        isCoverageVerified,
        dataOrigin,
        mappingOverride,
      });
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  // 标准导入模板与验收测试样例下载
  router.get('/api/samples', (_req, res) => {
    const samples = getDownloadableSampleFiles();
    res.json({
      samples: Object.entries(samples).map(([key, v]) => ({
        key,
        fileName: v.fileName,
        note: v.note,
      })),
    });
  });

  router.get('/api/samples/:key/download', (req, res, next) => {
    try {
      const samples = getDownloadableSampleFiles();
      const hit = samples[req.params.key];
      if (!hit) throw new NotFoundError('样例文件不存在');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(hit.fileName)}`,
      );
      res.send('\uFEFF' + hit.content);
    } catch (e) {
      next(e);
    }
  });

  return router;
}
