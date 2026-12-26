/**
 * 局域网令牌的验证。
 *
 * 要证明的是四件事：
 *   1. 本机访问不需要令牌（否则桌面应用自己就废了）
 *   2. 局域网无令牌被拒
 *   3. 局域网错令牌被拒
 *   4. 局域网对令牌放行（header 和 query 两种都要能用）
 *
 * 用法：node verify-lan.mjs <局域网IP> <端口> <令牌>
 */
const ip = process.argv[2];
const port = process.argv[3];
const token = process.argv[4];

const lan = `http://${ip}:${port}`;
const local = `http://127.0.0.1:${port}`;
const AUTH = { 'x-paopao-token': token };

let pass = 0;
let fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) { pass++; console.log(`  ✅ ${label}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  ❌ ${label}${detail ? ' — ' + detail : ''}`); }
};

async function status(url, opts = {}) {
  try {
    const r = await fetch(url, opts);
    return r.status;
  } catch (error) {
    return `失败(${error.message})`;
  }
}

console.log(`  局域网 ${lan} / 本机 ${local}\n`);

check('本机不带令牌 → 放行', await status(`${local}/api/health`) === 200);
check('局域网不带令牌 → 401', await status(`${lan}/api/health`) === 401);
check('局域网错误令牌 → 401', await status(`${lan}/api/health`, { headers: { 'x-paopao-token': 'wrong-token' } }) === 401);
check('局域网正确令牌(请求头) → 放行', await status(`${lan}/api/health`, { headers: AUTH }) === 200);
check('局域网正确令牌(问号参数) → 放行', await status(`${lan}/api/health?token=${token}`) === 200);

// 静态资源也要拦 —— 否则前端代码能被随便下载
check('局域网的页面本身也要令牌', await status(`${lan}/index.html`) === 401);

// 写接口同样要拦：这是「别人能用你的 Key 花钱」那条
check('局域网的写接口也要令牌', await status(`${lan}/api/conversations`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }) === 401);

// 401 的报错必须能看懂，而不是一串英文
const r = await fetch(`${lan}/api/health`);
const body = await r.json().catch(() => ({}));
const msg = String(body.detail ?? '');
check('401 的提示是可读中文', /令牌|扫码|本机/.test(msg), msg.slice(0, 40));
check('提示里告诉了用户怎么办', /扫码|本机概览/.test(msg));

console.log(`\n=== 结果：${fail === 0 ? '全部通过 ✅' : `${fail} 项失败 ❌`}（${pass} 通过 / ${fail} 失败）`);
process.exitCode = fail === 0 ? 0 : 1;
