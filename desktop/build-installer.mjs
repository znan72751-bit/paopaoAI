/**
 * 构建 Windows 安装包（NSIS）。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 这个脚本存在的唯一原因是绕开 electron-builder 与 pnpm 的不兼容。
 *
 * 问题：electron-builder 26 在「收集 node_modules」这一步会按检测到的
 * 包管理器去跑 `<pm> list --json`，而 pnpm 11 的输出里混了额外内容，
 * 解析直接抛「No JSON content found in output」。
 *
 * 但这件事对我们毫无意义：**本应用运行时不依赖任何 node 包**
 * （electron / electron-builder / jsdom 全在 devDependencies），
 * 那一步只是为了算出该把哪些包打进包里，结果本来就是「没有」。
 *
 * 绕法（两步，缺一不可）：
 *   1. 临时移开 pnpm-lock.yaml / pnpm-workspace.yaml，
 *      让它不要走 PnpmNodeModulesCollector
 *   2. 保证 npm 可被找到（desktop/ 里装了 npm 包并把
 *      node_modules/.bin 加进 PATH）。npm 那次尝试也会失败，
 *      但失败之后 electron-builder 会**回退到手工遍历 node_modules**，
 *      这时它就正确地发现「没有运行时依赖」，然后正常打包。
 *
 * 实测日志的关键三行：
 *   • searching for node modules  pm=npm
 *   • searching for node modules  pm=traversal
 *   • using manual traversal of node_modules to build dependency tree
 *
 * 用法：node build-installer.mjs            （出安装包）
 *      node build-installer.mjs --dir      （只出免安装目录）
 */

import { execFileSync } from 'node:child_process';
import { existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js');
const MARKERS = ['pnpm-lock.yaml', 'pnpm-workspace.yaml'];

if (!existsSync(CLI)) {
  process.stderr.write('找不到 electron-builder。先执行：pnpm install\n');
  process.exit(1);
}

const dirOnly = process.argv.includes('--dir');

// PATH 里加上 node_modules/.bin，让 electron-builder 能找到 npm。
// 找不到 npm 也能跑（会直接走手工遍历），但加上更接近它期望的环境。
const binDir = path.join(HERE, 'node_modules', '.bin');

const saved = [];
function hideMarkers() {
  for (const name of MARKERS) {
    const from = path.join(HERE, name);
    if (!existsSync(from)) continue;
    renameSync(from, `${from}.hidden-for-build`);
    saved.push(name);
  }
}

function restoreMarkers() {
  for (const name of saved) {
    const from = path.join(HERE, `${name}.hidden-for-build`);
    if (existsSync(from)) renameSync(from, path.join(HERE, name));
  }
  saved.length = 0;
}

process.stdout.write(
  `构建${dirOnly ? '免安装目录' : ' NSIS 安装包'}\n` +
    '  绕开 electron-builder 的 pnpm 收集器（详见本文件顶部说明）\n'
);

try {
  hideMarkers();
  execFileSync(
    process.execPath,
    [CLI, '--win', '--x64', ...(dirOnly ? ['--dir'] : [])],
    {
      cwd: HERE,
      stdio: 'inherit',
      env: {
        ...process.env,
        // 国内下载 nsis / 7zip / electron 走镜像，否则经常卡住
        ELECTRON_BUILDER_BINARIES_MIRROR:
          process.env.ELECTRON_BUILDER_BINARIES_MIRROR ??
          'https://npmmirror.com/mirrors/electron-builder-binaries/',
        ELECTRON_MIRROR:
          process.env.ELECTRON_MIRROR ?? 'https://npmmirror.com/mirrors/electron/',
        CSC_IDENTITY_AUTO_DISCOVERY: 'false',
        PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
      },
    }
  );
} finally {
  // 无论成败都要把标记文件放回去，否则下次 pnpm install 会困惑
  restoreMarkers();
  process.stdout.write('  pnpm 标记文件已恢复\n');
}

process.stdout.write(`\n产物：${path.join(HERE, 'dist')}\n`);
