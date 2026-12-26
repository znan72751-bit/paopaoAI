/**
 * 构建随包分发的自包含 Python 运行时。
 *
 * 为什么需要它：Python 虚拟环境**不可重定位**——site-packages 里记的是创建时的
 * 绝对路径，把整个项目复制到别的机器上 .venv 就废了。可嵌入版（embeddable）
 * 专为嵌入分发设计，没有这个问题。
 *
 * 产物：desktop/runtime/python/  约 48 MB，含 fastapi / uvicorn / openai / pydantic
 *
 * 用法：node build-runtime.mjs
 *      （或在 desktop/ 下 pnpm build:runtime）
 */

import { execFileSync } from 'node:child_process';
import {
  createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(HERE, '..');
const RUNTIME = path.join(HERE, 'runtime');
const PYDIR = path.join(RUNTIME, 'python');
const SITE = path.join(PYDIR, 'Lib', 'site-packages');
const API = path.join(PROJECT, 'apps', 'api');

/** 和 apps/api/.venv 里的解释器保持同一小版本，避免编译扩展 ABI 不匹配 */
const PY_VERSION = '3.12.10';
const ZIP_NAME = `python-${PY_VERSION}-embed-amd64.zip`;
const ZIP_URL = `https://www.python.org/ftp/python/${PY_VERSION}/${ZIP_NAME}`;
const CACHE = path.join(RUNTIME, '.cache', ZIP_NAME);

function findUv() {
  try {
    execFileSync('uv', ['--version'], { stdio: 'ignore' });
    return 'uv';
  } catch {
    /* PATH 里没有，继续找 WinGet 的安装位置 */
  }
  const winget = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages');
  if (!existsSync(winget)) return null;
  for (const dir of readdirSync(winget)) {
    if (!dir.startsWith('astral-sh.uv')) continue;
    const exe = path.join(winget, dir, 'uv.exe');
    if (existsSync(exe)) return exe;
  }
  return null;
}

function run(cmd, args, opts = {}) {
  process.stdout.write(`  $ ${path.basename(cmd)} ${args.join(' ')}\n`);
  return execFileSync(cmd, args, { stdio: 'inherit', ...opts });
}

async function download(url, dest) {
  process.stdout.write(`  下载 ${url}\n`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`);
  const file = createWriteStream(dest);
  for await (const chunk of res.body) file.write(chunk);
  await new Promise((resolve, reject) => {
    file.end((err) => (err ? reject(err) : resolve()));
  });
  process.stdout.write(`  已保存 ${(readFileSync(dest).length / 1024 / 1024).toFixed(1)} MB\n`);
}

// ---------------------------------------------------------------- 主流程

if (existsSync(path.join(PYDIR, 'python.exe')) && !process.argv.includes('--force')) {
  process.stdout.write('运行时已存在，跳过下载与解压（要重建加 --force）\n');
} else {
  process.stdout.write('[1/4] 获取可嵌入版 Python\n');
  mkdirSync(path.dirname(CACHE), { recursive: true });
  if (!existsSync(CACHE)) await download(ZIP_URL, CACHE);
  else process.stdout.write(`  用缓存 ${CACHE}\n`);

  rmSync(PYDIR, { recursive: true, force: true });
  mkdirSync(PYDIR, { recursive: true });
  process.stdout.write('[2/4] 解压\n');
  run('powershell', ['-NoProfile', '-Command',
    `Expand-Archive -LiteralPath '${CACHE}' -DestinationPath '${PYDIR}' -Force`]);
}

process.stdout.write('[3/4] 打开 site-packages\n');
// 可嵌入版默认把 site-packages 关掉了（._pth 里没有它），不打开就 import 不到
writeFileSync(path.join(PYDIR, 'python312._pth'),
  'python312.zip\n.\nLib\\site-packages\nimport site\n', 'utf8');

process.stdout.write('[4/4] 安装后端依赖\n');
const uv = findUv();
if (!uv) {
  process.stderr.write('找不到 uv。请先安装 uv，或者用 pip 手动装到 '
    + `${SITE}\n  参考：pip install --target "${SITE}" -r "${API}\\requirements.txt"\n`);
  process.exit(1);
}
mkdirSync(SITE, { recursive: true });
run(uv, ['pip', 'install', '--python', path.join(PYDIR, 'python.exe'),
  '--target', SITE, '-r', path.join(API, 'requirements.txt'), '--no-compile']);

// ---------------------------------------------------------------- 自检
process.stdout.write('\n自检\n');
const check = run(path.join(PYDIR, 'python.exe'), ['-c',
  "import fastapi, uvicorn, openai, pydantic, sys;"
  + "print('  Python', sys.version.split()[0]);"
  + "print('  fastapi', fastapi.__version__, '| pydantic', pydantic.VERSION);"
  + "print('  site-packages 来自 runtime:', any('runtime' in p for p in sys.path))"],
  { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
process.stdout.write(check);

function dirSize(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSize(full);
    else if (entry.isFile()) total += statSync(full).size;
  }
  return total;
}

process.stdout.write(`\n运行时体积：${(dirSize(RUNTIME) / 1024 / 1024).toFixed(1)} MB\n`);
process.stdout.write('完成。接下来：pnpm dist（打包成安装包）\n');
