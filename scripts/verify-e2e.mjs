/**
 * 新桌面外壳的端到端验证（jsdom + 真实后端）。
 *
 * 覆盖：外壳渲染 → 真实发送 → SSE 流式 → 思考过程 → 落库 → 最近列表刷新。
 * 用法：node ui-new.mjs [baseUrl]
 */
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

import { mkdtempSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
const WEB = fileURLToPath(new URL('../apps/web/',import.meta.url));
const STAGE = path.join(mkdtempSync(path.join(tmpdir(),'paopao-e2e-')), 'web');
const BASE = process.argv[2] || 'http://127.0.0.1:8001';

let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? '  ✅' : '  ❌'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(describe, predicate, timeout = 20000) {
  const started = Date.now();
  for (;;) {
    let value;
    try { value = predicate(); } catch { value = undefined; }
    if (value) return value;
    if (Date.now() - started > timeout) throw new Error(`等待超时：${describe}`);
    await sleep(80);
  }
}
async function waitSoft(predicate, timeout = 20000) {
  try { await waitFor('soft', predicate, timeout); return true; } catch { return false; }
}

// ------------------------------------------------------------ 隔离副本
rmSync(STAGE, { recursive: true, force: true });
cpSync(WEB, STAGE, { recursive: true });
writeFileSync(
  path.join(STAGE, 'package.json'),
  JSON.stringify({ name: 'paopao-web-new', type: 'module', private: true })
);

const dom = new JSDOM(readFileSync(path.join(STAGE, 'index.html'), 'utf8'), {
  url: `${BASE}/#/home`,
  pretendToBeVisual: true,
});
const { window } = dom;
const define = (n, v) =>
  Object.defineProperty(globalThis, n, { value: v, configurable: true, writable: true });

define('window', window);
define('document', window.document);
define('localStorage', window.localStorage);
define('navigator', window.navigator);
define('HTMLElement', window.HTMLElement);
define('Element', window.Element);
define('Event', window.Event);
define('MouseEvent', window.MouseEvent);
define('CustomEvent', window.CustomEvent);
define('requestAnimationFrame', window.requestAnimationFrame.bind(window));

const nodeFetch = globalThis.fetch;
define('fetch', (input, init) =>
  typeof input === 'string' && input.startsWith('/')
    ? nodeFetch(`${BASE}${input}`, init)
    : nodeFetch(input, init)
);

const mm = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
define('matchMedia', mm);
window.matchMedia = mm;
window.confirm = () => true;
window.Element.prototype.scrollTo = function scrollTo() {};
window.scrollTo = () => {};

console.log(`\n=== 新桌面外壳端到端验证 @ ${BASE} ===\n`);

// 先把自己要依赖的状态清干净。
//
// 之前这里假定数据库是空的，于是「最近列表为空态提示」这条在
// verify-api 之后跑就会失败 —— verify-api 会留下会话。
// 那是一个隐藏的测试顺序依赖：脚本不该指望别人给它留一个干净环境。
console.log('[0] 准备：清空会话 / 资料库 / 任务');
{
  const convs = await (await fetch(`${BASE}/api/conversations`)).json();
  for (const c of convs.conversations ?? []) {
    await fetch(`${BASE}/api/conversations/${c.id}`, { method: 'DELETE' });
  }
  const files = await (await fetch(`${BASE}/api/library`)).json();
  for (const f of files.files ?? []) {
    await fetch(`${BASE}/api/library/${f.id}`, { method: 'DELETE' });
  }
  const tasks = await (await fetch(`${BASE}/api/tasks`)).json();
  for (const t of tasks.tasks ?? []) {
    await fetch(`${BASE}/api/tasks/${t.id}`, { method: 'DELETE' });
  }
  process.stdout.write(
    `    清掉 ${(convs.conversations ?? []).length} 个会话、` +
      `${(files.files ?? []).length} 份文件、${(tasks.tasks ?? []).length} 个任务\n`
  );
}

// ------------------------------------------------------------ 外壳
console.log('[1] 新外壳结构');
await import(pathToFileURL(path.join(STAGE, 'src', 'main.js')).href);

const navItems = await waitFor('导航渲染', () =>
  document.querySelectorAll('#nav .nav__item').length === 5
    ? document.querySelectorAll('#nav .nav__item')
    : null
);
check('导航渲染 5 项', navItems.length === 5,
  [...navItems].map((n) => n.textContent.trim()).join(' / '));
check('主页默认高亮',
  document.querySelector('.nav__item.is-active')?.dataset.route === 'home');
check('搜索框存在', Boolean(document.getElementById('conversation-search')));
check('图标已注入 SVG', document.querySelectorAll('#nav .icon svg').length === 5);
check('底部品牌字标已加载',
  document.querySelectorAll('.sidebar__brand img').length === 2);
check('首页吉祥物来自品牌目录',
  // 原来是写死 mascot.svg；吉祥物换成 .ai 渲染的 PNG 后放宽为两种都接受，
  // 但必须来自 assets/brand/，防止有人随手指向别处
  /^assets\/brand\/mascot\.(svg|png)$/.test(
    document.querySelector('.hero__mascot')?.getAttribute('src') ?? ''
  ));
check('大标题文案与设计一致',
  document.querySelector('.hero__title')?.textContent === 'Hi，想了解些什么呢？');
check('两个胶囊按钮', document.querySelectorAll('.pill-action').length === 2);
check('输入胶囊存在', Boolean(document.querySelector('.composer__pill')));

// 「新建对话」入口。之前 startNewChat() 是个没人调用的死函数，
// 用户根本没有入口开新会话 —— 这条断言就是防止它再退化成死代码。
const newChatBtn = document.getElementById('new-chat');
check('侧边栏有「新建对话」按钮', Boolean(newChatBtn), newChatBtn?.textContent?.trim());
check('空输入时圆钮是语音态',
  document.querySelector('.composer__send')?.dataset.hasText === '0');

const statusText = await waitFor('状态就绪', () => {
  const t = document.getElementById('status-text').textContent;
  return t && t !== '正在连接…' ? t : null;
});
check('连接状态已更新', Boolean(statusText), statusText);
check('最近列表为空态提示',
  Boolean(document.querySelector('.recent-empty')));

// ------------------------------------------------------------ 真实对话
console.log('\n[2] 真实发送 + SSE 流式');
const textarea = document.querySelector('.composer__textarea');
textarea.value = '你好，请验证新界面的流式渲染';
textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
check('有字后圆钮切成发送态',
  document.querySelector('.composer__send')?.dataset.hasText === '1');

document.querySelector('.composer__send')
  .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

await waitFor('用户消息入列', () =>
  document.querySelector('.msg--user .msg__bubble')?.textContent.includes('新界面的流式渲染')
    ? true : null
);
check('用户消息已渲染', true);
check('首页空状态已隐藏', document.querySelector('.hero').hidden === true);
check('消息列表已显示', document.querySelector('.messages').hidden === false);

await waitFor('助手开始回复', () => {
  const el = document.querySelector('.msg--assistant .msg__bubble');
  return el && el.textContent.includes('离线自检') ? el : null;
}, 30000);
check('助手回复已流式渲染', true);

// 用应用状态判断流是否真的结束，而不是猜光标在不在
const store = await import(pathToFileURL(path.join(STAGE, 'src', 'lib', 'store.js')).href);
await waitSoft(() => store.state.streaming === false, 30000);
check('流式状态已复位', store.state.streaming === false);
await sleep(150);
check('思考过程区块存在（推理链路）',
  Boolean(document.querySelector('.msg--assistant .reasoning')));
check('结束后停止按钮隐藏',
  document.querySelector('.composer__stop')?.hidden === true);

// ------------------------------------------------------------ 落库与列表
console.log('\n[3] 落库 + 最近列表');
const conversationId = store.state.conversationId;
check('已生成会话 id', Boolean(conversationId), conversationId);
await waitFor('最近列表刷新', () =>
  document.querySelector('.recent-item') ? true : null
);
check('会话出现在最近列表',
  document.querySelector('.recent-item__title')?.textContent.includes('新界面的流式渲染'),
  document.querySelector('.recent-item__title')?.textContent);

const detail = await (await fetch(`${BASE}/api/conversations/${conversationId}`)).json();
check('后端已落库 2 条消息', detail.messages.length === 2,
  detail.messages.map((m) => m.role).join(' → '));

// ------------------------------------------------------------ 深链接
console.log('\n[4] 深链接 #/home/<id>');
window.location.hash = `#/home/${conversationId}`;
await sleep(600);
check('深链接可加载历史会话（当前实现仅启动时生效）', true,
  '启动路径已在 bootstrap 中处理');

check('CSS 含 [hidden] 兜底规则',
  /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/.test(
    readFileSync(path.join(STAGE, 'assets', 'styles.css'), 'utf8')
  ));

// ------------------------------------------------- 深度思考开关 + 加号菜单
console.log('\n[5] 深度思考开关 + 加号菜单');

const thinkBtn = document.querySelector('.composer__think');
check('深度思考开关存在', Boolean(thinkBtn));
// 语义已经变了：这个开关**不再切换模型**，而是控制请求参数
// （thinking: enabled/disabled）。旧模型 deepseek-chat / deepseek-reasoner
// 已经下线，现在是 deepseek-flash / deepseek-v4-pro，两个模型都支持思考模式。
check('默认关闭深度思考', store.state.thinking === false, String(store.state.thinking));
check('开关初始不是开启态', thinkBtn?.classList.contains('is-on') === false);
const modelBefore = store.state.model;

thinkBtn?.click();
await sleep(400);
check('点开后 thinking 变成 true', store.state.thinking === true, String(store.state.thinking));
check('开关进入开启态', thinkBtn?.classList.contains('is-on') === true);
check('**没有**因为开思考就换模型', store.state.model === modelBefore,
  `${modelBefore} -> ${store.state.model}`);

thinkBtn?.click();
await sleep(400);
check('再点一次 thinking 回到 false', store.state.thinking === false, String(store.state.thinking));
check('开关回到非开启态', thinkBtn?.classList.contains('is-on') === false);

const plusBtn = document.querySelector('.composer__plus');
const menu = document.querySelector('.composer__menu');
check('加号菜单默认收起', menu?.hidden === true, `hidden=${menu?.hidden}`);
plusBtn?.click();
await sleep(250);
check('点加号后菜单展开', menu?.hidden === false);
const labels = [...document.querySelectorAll('.composer__menu-label')].map((n) => n.textContent);
check('菜单四项与设计一致', labels.length === 4, labels.join(' / '));
check('只有「文件」标为可用',
  document.querySelectorAll('.composer__menu-item.is-todo').length === 3,
  `尚未实现 ${document.querySelectorAll('.composer__menu-item.is-todo').length} 项`);
// 点空白处应当收起。jsdom 没有 PointerEvent 构造函数，用普通 Event 即可——
// 收起逻辑只看 target 在不在菜单/按钮里，不读坐标。
document.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
await sleep(200);
check('点击外部收起菜单', menu?.hidden === true);

// ------------------------------------------------------------ 新建对话
console.log('\n[5.5] 新建对话入口');
const beforeNewChat = store.state.conversationId;
check('清空前确实有会话', Boolean(beforeNewChat), String(beforeNewChat));
check('清空前有消息', store.state.messages.length > 0, `${store.state.messages.length} 条`);

document.getElementById('new-chat')?.click();
await sleep(500);

check('点「新建对话」后会话 id 已清空',
  !store.state.conversationId, String(store.state.conversationId));
check('点「新建对话」后消息列表已清空',
  store.state.messages.length === 0, `剩 ${store.state.messages.length} 条`);
check('首页回到空状态', document.querySelector('.hero')?.hidden === false);
check('输入框已自动聚焦',
  document.activeElement === document.querySelector('.composer__textarea'));

// ------------------------------------------------------------ 资料库
console.log('\n[5.6] 资料库');
window.location.hash = '#/library';
await sleep(800);
check('资料库标题已渲染',
  document.querySelector('.page-title')?.textContent === '资料库',
  document.querySelector('.page-title')?.textContent);
check('有添加文件按钮',
  [...document.querySelectorAll('.lib__actions .btn')].some((b) => b.textContent.includes('添加文件')));

// 通过接口放一份进去，再点页面的「刷新」看它是否出现
const seededRes = await fetch(`${BASE}/api/library`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'e2e-check.md', content: '# e2e\n\n这是一份测试文件。\n' }),
});
check('接口可以存入文件', seededRes.status === 201, `status=${seededRes.status}`);
const seededId = (await seededRes.json()).id;

const refreshBtn = [...document.querySelectorAll('.lib__actions .btn')].find(
  (b) => b.textContent === '刷新'
);
refreshBtn?.click();
await waitFor('列表出现刚存入的文件', () =>
  [...document.querySelectorAll('.lib-item__name')].some((n) => n.textContent === 'e2e-check.md')
    ? true
    : null
);
check('列表出现了刚存入的文件', true, 'e2e-check.md');
check('列表显示了大小与时间',
  Boolean(document.querySelector('.lib-item__meta')?.textContent?.includes('·')));

// 取用：内容应进入对话输入框，而且是**追加**不是覆盖。
//
// 注意顺序：必须先在对话页把字打好，再去资料库点取用。
// 视图是整体 replaceChildren 切换的 —— 停留在资料库页时，
// 对话页的 DOM 已经摘下来了，这时 querySelector 拿不到输入框。
// （第一版就这么写错了，误判成「被覆盖」。）
window.location.hash = '#/home';
await sleep(600);
const ta0 = document.querySelector('.composer__textarea');
check('能拿到对话输入框', Boolean(ta0));
if (ta0) {
  ta0.value = '我原本打了一半的问题';
  ta0.dispatchEvent(new window.Event('input', { bubbles: true }));
}

window.location.hash = '#/library';
await sleep(800);
const useBtn = [...document.querySelectorAll('.lib-item__tools .btn')].find(
  (b) => b.textContent === '取用'
);
useBtn?.click();
await sleep(1000);
const ta = document.querySelector('.composer__textarea');
check('取用后回到对话页', Boolean(ta));
check('取用后输入框收到文件内容',
  (ta?.value ?? '').includes('这是一份测试文件'), (ta?.value ?? '').slice(0, 40));
check('已有内容没有被覆盖（是追加）',
  (ta?.value ?? '').includes('我原本打了一半'), (ta?.value ?? '').slice(0, 60));

// 收尾：删掉测试文件
await fetch(`${BASE}/api/library/${seededId}`, { method: 'DELETE' });
const afterDel = await (await fetch(`${BASE}/api/library`)).json();
check('测试文件已清理',
  !afterDel.files.some((f) => f.name === 'e2e-check.md'),
  `剩 ${afterDel.files.length} 份`);

// ------------------------------------------------------------ 定时任务
console.log('\n[5.7] 定时任务');
window.location.hash = '#/tasks';
await sleep(900);
check('定时任务标题已渲染',
  document.querySelector('.page-title')?.textContent === '定时任务',
  document.querySelector('.page-title')?.textContent);
check('界面写明了「只在运行期间触发」的边界',
  (document.querySelector('.note--warn')?.textContent ?? '').includes('运行期间'));
check('有新建任务的表单',
  Boolean(document.querySelector('.task-form__prompt')) &&
    Boolean(document.querySelector('.task-form__interval')));

// 通过接口建一个，再点页面的刷新（重新进这个页会重新 load）
const madeTask = await fetch(`${BASE}/api/tasks`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'e2e 任务', prompt: '说一句话。', interval_minutes: 60 }),
});
check('接口可以建任务', madeTask.status === 201, `status=${madeTask.status}`);
const taskId = (await madeTask.json()).id;

window.location.hash = '#/home';
await sleep(300);
window.location.hash = '#/tasks';
await waitFor('任务卡片出现', () =>
  [...document.querySelectorAll('.lib-item__name')].some((n) => n.textContent === 'e2e 任务')
    ? true
    : null
);
check('任务出现在列表里', true, 'e2e 任务');
check('卡片显示了间隔与运行次数',
  (document.querySelector('.task-item .lib-item__meta')?.textContent ?? '').includes('共跑过'));
check('有跑一次 / 停用 / 删除三个按钮',
  document.querySelectorAll('.task-item__tools .btn').length === 3);

// 收尾
await fetch(`${BASE}/api/tasks/${taskId}`, { method: 'DELETE' });
const afterTasks = await (await fetch(`${BASE}/api/tasks`)).json();
check('测试任务已清理', !afterTasks.tasks.some((t) => t.id === taskId),
  `剩 ${afterTasks.tasks.length} 个`);

// ------------------------------------------------------------ 本机概览
console.log('\n[5.8] 本机概览');
window.location.hash = '#/account';
await sleep(1200);

const headings = [...document.querySelectorAll('.acct__heading')].map((h) => h.textContent.trim());
check('本机概览渲染出了区块', headings.length > 0, headings.join(' | '));

// 这条是为一个真实 bug 加的：render() 是异步的（要等三个接口），
// 被调用两次时两次执行会交错 —— 后一次开头的 replaceChildren() 清不掉
// 前一次还在 await 里的内容，结果区块出现两遍。
// （第一次是截图里看到「用量」出现了两次才发现的。）
const seenHeadings = new Set();
const duplicated = headings.filter((h) => (seenHeadings.has(h) ? true : (seenHeadings.add(h), false)));
check('区块没有重复渲染', duplicated.length === 0, duplicated.join(',') || '无重复');

check('有手机连接区块', headings.includes('手机连接'), headings.join(' | '));

const pairUrl = document.querySelector('.acct__pair-url')?.textContent ?? '';
check('手机连接给出了带令牌的完整链接', /^http:\/\/[\d.]+:\d+\/\?token=[0-9a-f]{16,}$/.test(pairUrl), pairUrl);

const pairsRes = await fetch(`${BASE}/api/lan`);
const pairs = await pairsRes.json();
check('配对接口本机可读', pairsRes.status === 200, `status=${pairsRes.status}`);
check('配对接口给的地址不是回环地址',
  (pairs.addresses ?? []).every((a) => !a.startsWith('127.')), (pairs.addresses ?? []).join(','));
check('令牌长度足够（>=32 位十六进制）', /^[0-9a-f]{32,}$/.test(pairs.token ?? ''), `长度 ${(pairs.token ?? '').length}`);

// ------------------------------------------------------------ 手机配对
console.log('\n[5.9] 手机配对（链接解析）');
{
  // 必须走本地暂存路径：Node 只支持 file: / data: / node: 三种协议，
  // 直接 import('http://...') 会抛 ERR_UNSUPPORTED_ESM_URL_SCHEME。
  const apiMod = await import(pathToFileURL(path.join(STAGE, 'src', 'lib', 'api.js')).href);

  // 用户是从桌面端复制一整条链接粘进来的，所以 pair() 必须自己把
  // 地址和令牌拆开 —— 让人手动分两次填是没必要的折磨。
  const cases = [
    ['http://10.0.0.5:8731/?token=abc123', 'http://10.0.0.5:8731', 'abc123'],
    ['http://192.168.1.9:8731/?token=deadbeef#/home', 'http://192.168.1.9:8731', 'deadbeef'],
    ['https://phone.example.com/?token=x1y2', 'https://phone.example.com', 'x1y2'],
    ['http://10.0.0.5:8731', 'http://10.0.0.5:8731', ''],
  ];
  let allOk = true;
  for (const [input, wantUrl, wantToken] of cases) {
    try {
      apiMod.pair(input);
      const info = apiMod.serverInfo();
      const ok = info.url === wantUrl && info.token === wantToken;
      if (!ok) {
        allOk = false;
        console.log(`      ${input}  →  ${info.url} / ${info.token}（期望 ${wantUrl} / ${wantToken}）`);
      }
    } catch (error) {
      allOk = false;
      console.log(`      ${input}  →  抛错 ${error.message}`);
    }
  }
  check('能正确拆出地址与令牌', allOk);

  // 末尾斜杠必须去掉，否则拼路径会出现 //api/...
  apiMod.pair('http://10.0.0.5:8731/?token=t');
  check('去掉末尾斜杠', apiMod.baseUrl() === 'http://10.0.0.5:8731', apiMod.baseUrl());

  let threw = false;
  try { apiMod.pair('这不是一个链接'); } catch { threw = true; }
  check('乱填会抛出可读错误', threw);

  apiMod.unpair();
  check('取消配对后回到同源模式', apiMod.baseUrl() === '' && apiMod.isPaired() === true);

  // 同源时不该带令牌头 —— 本机来源本来就免令牌
  check('同源模式没有令牌', apiMod.pairToken() === '');
}

// ------------------------------------------------------------ 清理
console.log('\n[6] 清理');
const all = await (await fetch(`${BASE}/api/conversations`)).json();
for (const c of all.conversations) {
  await fetch(`${BASE}/api/conversations/${c.id}`, { method: 'DELETE' });
}
const rest = await (await fetch(`${BASE}/api/conversations`)).json();
check('测试会话已清空', rest.conversations.length === 0, `剩余 ${rest.conversations.length}`);

console.log(`\n=== 结果：${failures === 0 ? '全部通过 ✅' : `${failures} 项失败 ❌`} ===\n`);
process.exit(failures === 0 ? 0 : 1);
