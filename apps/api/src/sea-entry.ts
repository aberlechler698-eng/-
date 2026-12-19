import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { openDatabase } from './db.js';
import { InspectorService } from './service.js';
import { createApp, EmbeddedAsset } from './server.js';
import { EMBEDDED_WEB_ASSETS_BASE64 } from './generated/embedded-web.generated.js';

function decodeEmbeddedAssets(): Record<string, EmbeddedAsset> {
  const out: Record<string, EmbeddedAsset> = {};
  for (const [routePath, item] of Object.entries(EMBEDDED_WEB_ASSETS_BASE64)) {
    out[routePath] = {
      contentType: item.contentType,
      buffer: Buffer.from(item.base64, 'base64'),
    };
  }
  return out;
}

function listenWithFallback(
  app: ReturnType<typeof createApp>,
  preferredPort: number,
  maxAttempts = 20,
): Promise<{ port: number }> {
  return new Promise((resolvePort, reject) => {
    let attempt = 0;
    const tryListen = (port: number) => {
      const server = createServer(app);
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && attempt < maxAttempts) {
          attempt += 1;
          tryListen(port + 1);
          return;
        }
        if (err.code === 'EADDRINUSE') {
          // 最后一次退回系统随机可用端口
          const fallback = createServer(app);
          fallback.once('error', reject);
          fallback.listen(0, '127.0.0.1', () => {
            const addr = fallback.address();
            const actualPort = typeof addr === 'object' && addr ? addr.port : port;
            resolvePort({ port: actualPort });
          });
          return;
        }
        reject(err);
      });
      server.listen(port, '127.0.0.1', () => {
        resolvePort({ port });
      });
    };
    tryListen(preferredPort);
  });
}

function openBrowserOnWindows(url: string): void {
  if (process.env.NO_OPEN_BROWSER === '1') return;
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true }, () => {
      // 浏览器打开失败不阻塞主服务
    });
  }
}

async function main() {
  const exeDir = dirname(process.execPath);
  const dbPath =
    process.env.INSPECTOR_DB_PATH || resolve(exeDir, 'inspector-data', 'inspector.sqlite');
  const preferredPort = Number(process.env.PORT || 3080);

  const db = openDatabase(dbPath);
  const service = new InspectorService(db, { dbPath });
  service.seedDemoIfEmpty();

  const app = createApp(service, { embeddedWebAssets: decodeEmbeddedAssets() });
  const { port } = await listenWithFallback(app, preferredPort);
  const url = `http://127.0.0.1:${port}`;

  console.log('============================================================');
  console.log('  国内电商多店巡检系统 · 中国区 OAuth 千牛同步版（单文件便携版）');
  console.log('============================================================');
  console.log(`  访问地址：${url}`);
  console.log(`  数据文件：${dbPath}`);
  console.log('  数据声明：默认演示模式（真实业务验收未完成），零外部模型上传');
  console.log('  自动采集：每次启动与每天北京时间 08:00 触发一次，间隔不足 1 小时自动跳过');
  console.log('  操作提示：已尝试自动打开浏览器；关闭此窗口即停止本地服务。');
  console.log('============================================================');

  service.startAutoCollectScheduler({
    runOnStart: true,
    onLog: (msg) => console.log(msg),
  });

  openBrowserOnWindows(url);
}

process.on('SIGINT', () => {
  process.exit(0);
});

main().catch((err) => {
  console.error('[启动失败]', err);
  process.exitCode = 1;
});
