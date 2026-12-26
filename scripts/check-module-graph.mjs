#!/usr/bin/env node
/**
 * 模拟浏览器加载 paopaoAI 前端的 ES Module 依赖树。
 *
 * 为什么需要这个脚本
 * ------------------
 * 2026-10 踩过一次坑：Windows 的注册表把 HKEY_CLASSES_ROOT\.js 的
 * Content Type 记成 text/plain，Python 的 mimetypes 会照抄这个值，
 * 于是 StaticFiles 用 text/plain 提供 .js 文件。浏览器（Chromium/Firefox）
 * 拒绝把非 JavaScript 类型的响应当 ES Module 执行，而且**不会去解析它的
 * import** —— 结果是 main.js 被下载了，之后所有模块和 /api 请求全部消失，
 * 页面定格在静态 HTML 上，没有任何报错。
 *
 * 这类缺陷在 Node / jsdom 里查不出来：它们按文件路径直接 import，
 * 完全不校验 HTTP 的 Content-Type。只有在真实浏览器里才会暴露。
 * 这个脚本复刻浏览器的判定规则，从而可以在没有浏览器的环境下发现它。
 *
 * 用法
 * ----
 *   先启动后端，然后：
 *
 *     node scripts/check-module-graph.mjs
 *     node scripts/check-module-graph.mjs http://127.0.0.1:8000
 *
 * 退出码 0 表示整棵依赖树的 MIME 与路径都正确，1 表示发现问题。
 */

const base = (process.argv[2] || 'http://127.0.0.1:8000').replace(/\/+$/, '');
const ENTRY = '/src/main.js';

/** 浏览器接受的 JavaScript 类型 */
const JS_MIME = /^(text|application)\/(java|ecma)script$/;

/** 已发起过请求的 URL（用于去重，不代表成功） */
const requested = new Set();
/** 真正通过校验的模块 URL */
const loaded = new Set();
const failures = [];

function resolveSpecifier(spec, fromUrl) {
  if (!spec.startsWith('.')) {
    failures.push(`${fromUrl} 引用了非相对路径 "${spec}"，浏览器无法解析`);
    return null;
  }
  const dir = fromUrl.slice(0, fromUrl.lastIndexOf('/') + 1);
  return new URL(spec, `http://placeholder${dir}`).pathname;
}

async function visit(url, importedBy) {
  if (requested.has(url)) return;
  requested.add(url);

  let res;
  try {
    // connection: close 是刻意加的：默认的 keep-alive 会让 undici 在
    // 进程退出时仍持有未关闭的句柄，触发 libuv 断言
    // (Assertion failed: !(handle->flags & UV_HANDLE_CLOSING))，
    // 表现为「明明成功了，退出码却是 0xC0000409」。用完即关最省心。
    res = await fetch(base + url, { headers: { connection: 'close' } });
  } catch (error) {
    failures.push(`${url}  →  请求失败：${error.message}`);
    return;
  }

  const contentType = (res.headers.get('content-type') || '').split(';')[0].trim();

  if (res.status !== 200) {
    failures.push(
      `${url}  →  HTTP ${res.status}${importedBy ? `（被 ${importedBy} 引用）` : ''}`
    );
    return;
  }

  if (!JS_MIME.test(contentType)) {
    failures.push(
      `${url}  →  Content-Type "${contentType}" 不是 JavaScript 类型\n` +
        '      浏览器会拒绝执行该模块，并且不再解析它的 import —— 整棵子树都会消失。\n' +
        '      修复位置：apps/api/app/main.py 里的 mimetypes.add_type(...)'
    );
    return; // 精确模拟浏览器：就此打住，不继续递归
  }

  loaded.add(url);

  const source = await res.text();
  const specs = new Set();
  for (const m of source.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g)) specs.add(m[1]);
  for (const m of source.matchAll(/\bimport\s*['"]([^'"]+)['"]/g)) specs.add(m[1]);

  for (const spec of specs) {
    const target = resolveSpecifier(spec, url);
    if (target) await visit(target, url);
  }
}

console.log(`\n检查 ES Module 依赖树 @ ${base}\n`);

try {
  await visit(ENTRY, null);
} catch (error) {
  console.error(`无法连接后端：${error.message}`);
  console.error('请先启动服务：cd apps/api && python run.py\n');
  process.exitCode = 1;
}

if (process.exitCode !== 1) {
  console.log(`  通过校验的模块：${loaded.size} 个（共发起 ${requested.size} 个请求）`);

  if (failures.length === 0) {
    console.log('  ✅ 依赖树的 MIME 与路径全部正确，浏览器可以正常执行前端\n');
    process.exitCode = 0;
  } else {
    console.log(`  ❌ 发现 ${failures.length} 个问题：\n`);
    for (const failure of failures) console.log(`     ${failure}\n`);
    process.exitCode = 1;
  }
}

// 故意不调用 process.exit()：让事件循环自然结束，配合 connection: close
// 可以保证退出码真实反映结果。
