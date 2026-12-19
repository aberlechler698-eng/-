import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import { BadRequestError, ForbiddenError, NotFoundError } from './errors.js';
import { createAnalysisRouter } from './routes/analysis.routes.js';
import { createAutoCollectRouter } from './routes/auto-collect.routes.js';
import { createDomesticRouter } from './routes/domestic.routes.js';
import { createGovernanceRouter } from './routes/governance.routes.js';
import { createImportRouter } from './routes/import.routes.js';
import { createInspectionRouter } from './routes/inspection.routes.js';
import { InspectorService } from './services/inspector-service.js';

export interface EmbeddedAsset {
  contentType: string;
  buffer: Buffer;
}

export interface CreateAppOptions {
  embeddedWebAssets?: Record<string, EmbeddedAsset>;
}

export function createApp(service: InspectorService, options?: CreateAppOptions) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '4mb' }));

  // 分域挂载业务路由
  app.use(createGovernanceRouter(service));
  app.use(createInspectionRouter(service));
  app.use(createImportRouter(service));
  app.use(createDomesticRouter(service));
  app.use(createAutoCollectRouter(service));
  app.use(createAnalysisRouter(service));

  // 优先使用内嵌前端静态资源（单文件 exe 模式），否则回退到磁盘上的 apps/web/dist
  if (options?.embeddedWebAssets && Object.keys(options.embeddedWebAssets).length > 0) {
    const assets = options.embeddedWebAssets;
    app.get(/^(?!\/api\/).*/, (req, res) => {
      const reqPath = req.path === '/' ? '/index.html' : req.path;
      const hit = assets[reqPath] ?? assets['/index.html'];
      if (!hit) {
        res.status(404).send('Not Found');
        return;
      }
      res.setHeader('Content-Type', hit.contentType);
      if (reqPath.startsWith('/assets/')) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
      res.send(hit.buffer);
    });
  } else {
    const currentDir =
      typeof __dirname !== 'undefined' ? __dirname : dirname(fileURLToPath(import.meta.url));
    const webDistDir = resolve(currentDir, '../../web/dist');
    if (existsSync(webDistDir)) {
      app.use(express.static(webDistDir));
      app.get(/^(?!\/api\/).*/, (_req, res) => {
        res.sendFile(resolve(webDistDir, 'index.html'));
      });
    }
  }

  // 统一错误处理中间件
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ForbiddenError || err instanceof NotFoundError || err instanceof BadRequestError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : '服务器内部错误';
    res.status(500).json({ error: msg });
  });

  return app;
}
