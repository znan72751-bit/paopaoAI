/**
 * 手工组装可分发目录（portable build）。
 *
 * 为什么不用 electron-builder 的 --dir：
 *   electron-builder 26 在「收集 node_modules」这一步会跑 `pnpm list --json`，
 *   而 pnpm 11 的输出里混了额外内容，解析直接抛
 *   「No JSON content found in output」。这是两者之间的不兼容，不是配置问题。
 *
 *   而 --dir 的产物本来就只是「Electron 运行时 + app 代码 + extraResources」
 *   拼出来的一个目录。这个应用运行时不依赖任何 node 包（依赖全在 devDependencies），
 *   所以那一步收集对我们毫无意义，直接自己拼更透明也更快。
 *
 * 产物：desktop/dist/paopaoAI/
 *   paopaoAI.exe                  改了名的 Electron 主程序
 *   *.dll / *.pak / locales/      Electron 运行时
 *   resources/app/                主进程代码
 *   resources/runtime/            自包含 Python（47.7MB）
 *   resources/apps/api|web/       后端与前端源码
 *
 * 用法：node build-portable.mjs
 */

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(HERE, '..');
const DIST = path.join(HERE, 'dist', 'paopaoAI');
const ELECTRON_DIST = path.join(HERE, 'node_modules', 'electron', 'dist');
const RUNTIME = path.join(HERE, 'runtime');

function fail(msg) {
  process.stderr.write(`\n❌ ${msg}\n`);
  process.exit(1);
}

if (!existsSync(path.join(ELECTRON_DIST, 'electron.exe'))) {
  fail('缺少 Electron 运行时。先执行：node node_modules/electron/install.js');
}
if (!existsSync(path.join(RUNTIME, 'python', 'python.exe'))) {
  fail('缺少自包含 Python 运行时。先执行：node build-runtime.mjs');
}

// 打包前必须确认没有把用户的 API Key 带进去
const envFile = path.join(PROJECT, 'apps', 'api', '.env');
if (existsSync(envFile)) {
  process.stdout.write(
    '注意：apps/api/.env 存在（含你的 API Key），本次打包会排除它。\n' +
    '     安装后请把配置放到 %APPDATA%/paopaoAI/.env，否则只能使用离线自检模型。\n'
  );
}

process.stdout.write('[1/5] 复制 Electron 运行时\n');
rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
cpSync(ELECTRON_DIST, DIST, { recursive: true });

process.stdout.write('[2/5] 主程序改名\n');
const exeFrom = path.join(DIST, 'electron.exe');
const exeTo = path.join(DIST, 'paopaoAI.exe');
cpSync(exeFrom, exeTo);
rmSync(exeFrom, { force: true });

process.stdout.write('[3/5] 放入主进程代码\n');
const appDir = path.join(DIST, 'resources', 'app');
mkdirSync(appDir, { recursive: true });
cpSync(path.join(HERE, 'main.js'), path.join(appDir, 'main.js'));
// preload 也必须拷：它是主窗口与宠物窗口唯一的桥（暴露 window.paopaoShell）。
// 漏了它不会报错，只会让宠物一直显示「这个页面只在桌面应用里使用」——
// 一个不报错的失败，最难查。（electron-builder 那边整目录打包，所以
// app.asar 里有它；免安装版是手工拷的，就漏了。）
for (const moduleName of ['preload.js', 'image-generation.js', 'voice-recognizer.js', 'work-mode-core.js', 'work-mode.js']) {
  cpSync(path.join(HERE, moduleName), path.join(appDir, moduleName));
}
// 只留运行必需字段；build/devDependencies 那些在成品里没用。
// 去掉 BOM 再解析：PowerShell 的 Set-Content -Encoding UTF8 会加 BOM，
// 而 JSON.parse 不认 —— 之前就因为这个把构建搞挂过一次。
const rawPkg = readFileSync(path.join(HERE, 'package.json'), 'utf8').replace(/^\uFEFF/, '');
const src = JSON.parse(rawPkg);
writeFileSync(
  path.join(appDir, 'package.json'),
  JSON.stringify(
    {
      name: src.name,
      productName: src.productName,
      version: src.version,
      description: src.description,
      main: src.main,
    },
    null,
    2
  ),
  'utf8'
);

process.stdout.write('[4/5] 放入 Python 运行时与后端源码\n');
cpSync(RUNTIME, path.join(DIST, 'resources', 'runtime'), {
  recursive: true,
  filter: (p) => !p.includes(`${path.sep}.cache`),
});

/** 与 electron-builder 的 filter 等价：排除虚拟环境、数据、缓存、以及 .env */
const EXCLUDE = ['.venv', 'data', '__pycache__', 'node_modules', 'dist'];
const isExcluded = (p) => {
  const rel = path.relative(PROJECT, p);
  const parts = rel.split(path.sep);
  if (parts.some((s) => EXCLUDE.includes(s))) return true;
  if (path.basename(p).startsWith('.env')) return true;
  if (parts[0] === 'apps' && parts.length >= 3) {
    const allowed = parts[1] === 'api' ? ['app', 'run.py', 'requirements.txt'] : ['assets', 'src', 'index.html', 'pet.html'];
    if (!allowed.includes(parts[2])) return true;
  }
  if (/\.pyc$|\.db(-wal|-shm)?$/.test(p)) return true;
  return false;
};

for (const app of ['api', 'web']) {
  const from = path.join(PROJECT, 'apps', app);
  const to = path.join(DIST, 'resources', 'apps', app);
  cpSync(from, to, { recursive: true, filter: (p) => !isExcluded(p) });
}

process.stdout.write('[5/5] 自检\n');
const checks = [
  ['主程序', 'paopaoAI.exe'],
  ['主进程代码', 'resources/app/main.js'],
  ['预加载脚本', 'resources/app/preload.js'],
  ['Python 运行时', 'resources/runtime/python/python.exe'],
  ['后端入口', 'resources/apps/api/app/main.py'],
  ['前端入口', 'resources/apps/web/index.html'],
  ['应用图标', 'resources/apps/web/assets/app-icon.ico'],
];
let bad = 0;
for (const [label, rel] of checks) {
  const ok = existsSync(path.join(DIST, rel));
  if (!ok) bad += 1;
  process.stdout.write(`  ${ok ? '✅' : '❌'} ${label.padEnd(14)} ${rel}\n`);
}

const leaked = existsSync(path.join(DIST, 'resources', 'apps', 'api', '.env'));
process.stdout.write(`  ${leaked ? '❌' : '✅'} API Key 未随包外泄\n`);
if (leaked) bad += 1;

function dirSize(dir) {
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) total += dirSize(full);
    else if (e.isFile()) total += statSync(full).size;
  }
  return total;
}

const size = dirSize(DIST) / 1024 / 1024;
process.stdout.write(`\n产物：${DIST}\n体积：${size.toFixed(1)} MB\n`);
if (bad) fail(`自检未通过（${bad} 项）`);
process.stdout.write('整个目录可以直接拷给别人，双击 paopaoAI.exe 即可运行。\n');
