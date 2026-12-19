import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import { InspectorService } from './service.js';
import { createApp } from './server.js';

const currentDir = dirname(fileURLToPath(import.meta.url));
const defaultDbPath = resolve(currentDir, '../../../data/inspector.sqlite');
const dbPath = process.env.INSPECTOR_DB_PATH || defaultDbPath;
const port = Number(process.env.PORT || 3080);

const db = openDatabase(dbPath);
const service = new InspectorService(db, { dbPath });
service.seedDemoIfEmpty();

const app = createApp(service);
app.listen(port, '127.0.0.1', () => {
  console.log(`[跨境电商多店巡检系统 MVP v0.1] 服务已启动：http://127.0.0.1:${port}`);
  console.log(`[数据库路径] ${dbPath}`);
  service.startAutoCollectScheduler({
    runOnStart: true,
    onLog: (msg) => console.log(msg),
  });
});

process.on('SIGINT', () => {
  service.stopAutoCollectScheduler();
  process.exit(0);
});
process.on('SIGTERM', () => {
  service.stopAutoCollectScheduler();
  process.exit(0);
});
