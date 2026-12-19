/**
 * 零外部依赖的真实浏览器 E2E 自动化验收脚本（Node 22+ 原生 WebSocket 直连本机 Chrome CDP）。
 * 覆盖核心运营主链路：每日清单 → 全 6 平台/千牛同步中心 → 契约回放 → OAuth 中心 → 店铺级 RBAC 403 → 证据下钻 → 报表模板。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const browserPath = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!browserPath) {
  console.error('[E2E] 未找到本机 Chrome 或 Edge，跳过浏览器 E2E。');
  process.exit(1);
}

const screenshotPath = process.env.E2E_SCREENSHOT_PATH || '';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForJson(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const resp = await fetch(url);
      if (resp.ok) return await resp.json();
    } catch {
      // retry
    }
    await sleep(150);
  }
  throw new Error(`等待接口就绪超时：${url}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.errors = [];
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject: rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(JSON.stringify(msg.error)));
        else res(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push(`PAGE_EXCEPTION: ${msg.params?.exceptionDetails?.text ?? 'unknown'}`);
      } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
        const txt = String(msg.params.entry.text ?? '');
        // 忽略我们刻意触发的 403 权限隔离探活日志
        if (!txt.includes('403')) {
          this.errors.push(`CONSOLE_ERROR: ${txt}`);
        }
      }
    });
  }

  async open() {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`JS 执行异常：${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async waitForText(text, timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await this.eval(`document.body && document.body.innerText.includes(${JSON.stringify(text)})`);
      if (ok) return;
      await sleep(150);
    }
    const snippet = await this.eval(`(document.body?.innerText || '').slice(0, 400)`);
    throw new Error(`等待页面文本超时：「${text}」；当前页面摘要：${snippet}`);
  }

  async clickButtonContaining(text) {
    const clicked = await this.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const hit = btns.find(b => b.innerText && b.innerText.includes(${JSON.stringify(text)}) && !b.disabled);
      if (!hit) return false;
      hit.click();
      return true;
    })()`);
    if (!clicked) {
      throw new Error(`未找到可点击按钮：「${text}」`);
    }
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function main() {
  // 1. 启动真实后端 API + 静态前端（使用独立临时内存 DB，不污染用户本地库）
  const apiProc = spawn('npx.cmd', ['tsx', 'apps/api/src/index.ts'], {
    cwd: rootDir,
    env: { ...process.env, PORT: '3189', INSPECTOR_DB_PATH: ':memory:' },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true,
  });

  const cdpPort = 9333;
  const chromeProc = spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      `--remote-debugging-port=${cdpPort}`,
      '--window-size=1440,960',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  let client;
  try {
    await waitForJson('http://127.0.0.1:3189/api/health', 15000);
    console.log('[E2E] 1/7 后端服务与内存 SQLite 就绪 (http://127.0.0.1:3189)');

    const targets = await waitForJson(`http://127.0.0.1:${cdpPort}/json/list`, 10000);
    const pageTarget = targets.find((t) => t.type === 'page') ?? targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) throw new Error('未获取到 Chrome 页面调试通道');

    client = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await client.open();
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Log.enable');

    // 打开前端工作台
    await client.send('Page.navigate', { url: 'http://127.0.0.1:3189' });
    await client.waitForText('淘宝旗舰店 · A 店');
    await client.waitForText('18/300');
    await client.waitForText('抖店精选店 · B 店');
    await client.waitForText('京东POP店 · C 店');
    await client.waitForText('北京时间');
    console.log('[E2E] 2/7 每日巡检清单渲染通过（A/B/C 三店 + 北京时间口径）');

    // 进入全 6 平台 / 千牛同步中心
    await client.clickButtonContaining('千牛同步中心');
    await client.waitForText('平台视图切换');
    for (const label of ['淘宝/天猫(千牛)', '抖店', '京东 POP', '拼多多', '小红书', '微信小店']) {
      await client.waitForText(label);
    }
    await client.waitForText('Token 自动续期策略');
    console.log('[E2E] 3/7 全 6 平台同步中心渲染通过（含续期策略表）');

    // 触发千牛契约回放试跑
    await client.clickButtonContaining('契约回放试跑');
    await client.waitForText('契约回放完成（DEMO）');
    console.log('[E2E] 4/7 契约回放试跑闭环通过');

    if (screenshotPath) {
      mkdirSync(dirname(screenshotPath), { recursive: true });
      const shot = await client.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(screenshotPath, Buffer.from(shot.data, 'base64'));
      console.log(`[E2E] 已保存页面截图：${screenshotPath}`);
    }

    // 切换中国区平台 OAuth
    await client.clickButtonContaining('中国区平台 OAuth');
    await client.waitForText('配置中国区开放平台 OAuth 应用');
    console.log('[E2E] 5/7 中国区 6 平台 OAuth 授权中心渲染通过');

    // 切回每日清单验证店铺级 RBAC 越权拦截
    await client.clickButtonContaining('每日巡检清单');
    await client.waitForText('淘宝旗舰店 · A 店');
    await client.eval(`(() => {
      const sel = document.querySelector('header select');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, 'op_a');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await client.waitForText('测试越权打开抖店 B 店明细');
    await client.clickButtonContaining('测试越权打开抖店 B 店明细');
    await client.waitForText('后端权限校验生效');
    console.log('[E2E] 6/7 店铺级 RBAC 越权拦截 403 实测通过');

    // 进入 A 店证据下钻验证导出 CSV 按钮
    await client.clickButtonContaining('证据下钻');
    await client.waitForText('导出核查 CSV');
    await client.waitForText('SKU-X');

    // 切换到报表导入验证千牛中文模板
    await client.clickButtonContaining('报表导入与模板');
    await client.waitForText('千牛导出模板_已卖出宝贝订单表.csv');
    await client.waitForText('千牛导出模板_退款售后管理表.csv');
    console.log('[E2E] 7/7 证据下钻导出按钮与千牛 CSV 模板渲染通过');

    if (client.errors.length > 0) {
      throw new Error(`浏览器运行期间发现异常：\n${client.errors.join('\n')}`);
    }
    console.log('\n[E2E PASS] 全部 7 项真实 Chrome 端到端验收全部通过，零未捕获错误！');
  } finally {
    client?.close();
    chromeProc.kill();
    apiProc.kill();
    // Windows 上确保子进程树干净退出并释放事件循环句柄
    if (process.platform === 'win32' && apiProc.pid) {
      spawn('taskkill', ['/PID', String(apiProc.pid), '/T', '/F'], { stdio: 'ignore' });
    }
    setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
  }
}

main().catch((err) => {
  console.error('[E2E FAIL]', err);
  process.exitCode = 1;
});
