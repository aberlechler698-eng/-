import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const webDistDir = resolve(rootDir, 'apps/web/dist');
const generatedAssetsTs = resolve(rootDir, 'apps/api/src/generated/embedded-web.generated.ts');
const buildDir = resolve(rootDir, 'dist-exe');
const bundleCjsPath = resolve(buildDir, 'server-bundle.cjs');
const seaConfigPath = resolve(buildDir, 'sea-config.json');
const tempExePath = resolve(buildDir, 'shop-inspector-mvp.exe');
const outputExeName = process.env.OUTPUT_EXE_NAME || '国内多店巡检系统_中国区6平台演示版.exe';
const finalExePath = resolve(rootDir, '..', outputExeName);

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function collectFiles(dir) {
  const results = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...collectFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

console.log('[1/4] 检查并生成内嵌前端静态资源模块...');
mkdirSync(dirname(generatedAssetsTs), { recursive: true });
if (!existsSync(join(webDistDir, 'index.html'))) {
  console.log('未发现前端构建产物，先执行前端构建...');
  execFileSync('npm.cmd', ['--workspace=@inspector/web', 'run', 'build'], {
    cwd: rootDir,
    stdio: 'inherit',
  });
}

const files = collectFiles(webDistDir);
const assetMap = {};
for (const filePath of files) {
  const rel = '/' + relative(webDistDir, filePath).replace(/\\/g, '/');
  const ext = extname(filePath).toLowerCase();
  assetMap[rel] = {
    contentType: MIME_MAP[ext] ?? 'application/octet-stream',
    base64: readFileSync(filePath).toString('base64'),
  };
}

writeFileSync(
  generatedAssetsTs,
  `// 自动生成的内嵌前端静态资源，勿手工编辑\nexport const EMBEDDED_WEB_ASSETS_BASE64: Record<string, { contentType: string; base64: string }> = ${JSON.stringify(assetMap)};\n`,
  'utf8',
);
console.log(`已内嵌 ${Object.keys(assetMap).length} 个前端资源文件。`);

console.log('[2/4] 使用 esbuild 打包服务端单文件 CJS...');
mkdirSync(buildDir, { recursive: true });
const esbuildBin = resolve(rootDir, 'node_modules/.bin/esbuild.cmd');
execFileSync(
  esbuildBin,
  [
    resolve(rootDir, 'apps/api/src/sea-entry.ts'),
    '--bundle',
    '--platform=node',
    '--target=node22',
    '--format=cjs',
    '--external:node:sqlite',
    '--external:node:sea',
    `--outfile=${bundleCjsPath}`,
  ],
  { cwd: rootDir, stdio: 'inherit', shell: true },
);

console.log('[3/4] 使用 Node --build-sea 生成 Windows 单文件 exe...');
const seaConfig = {
  main: bundleCjsPath,
  output: tempExePath,
  mainFormat: 'commonjs',
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
};
writeFileSync(seaConfigPath, JSON.stringify(seaConfig, null, 2), 'utf8');

execFileSync(process.execPath, [`--build-sea=${seaConfigPath}`], {
  cwd: buildDir,
  stdio: 'inherit',
});

console.log('[4/4] 复制到项目根目录...');
copyFileSync(tempExePath, finalExePath);
const sizeMb = (statSync(finalExePath).size / (1024 * 1024)).toFixed(2);
console.log(`打包完成：${finalExePath}（${sizeMb} MB）`);
