/**
 * paopaoAI 前端入口（桌面端新外壳）。
 *
 * 零构建：浏览器原生 ES Module，没有打包器、没有 node_modules。
 * 由 FastAPI 的 StaticFiles 直接托管 apps/web 目录。
 *
 * 导航结构来自 Sketch 设计稿：主页 / 定时任务 / skill-连接器 / 资料库 /
 * 生成图片/视频，设置从侧边栏底部的齿轮进入。除主页外均为诚实的占位页。
 */

import { api, isPaired, adoptUrlToken, isPackagedApp, serverUrl, pairToken, baseUrl } from './lib/api.js';
import { defineRoute, go, startRouter, setFallback, currentRoute, currentParam } from './lib/router.js';
import {
  state,
  setState,
  setModel,
  resetConversation,
  toggleSidebar,
  subscribe,
} from './lib/store.js';
import { toast, toastError } from './lib/toast.js';
import { icons } from './lib/icons.js';
import { createSidebar } from './components/sidebar.js';
import { createProjectBar } from './components/project-bar.js';
import { analyseImage } from './lib/image-analysis.js';import { pickStartupModel } from './lib/model-choice.js';
import { createChatView } from './app/chat/view.js';
import { createMediaView } from './app/media/view.js';
import { createLibraryView } from './app/library/view.js';
import { createSettingsView } from './app/settings/view.js';
import { createAccountView } from './app/account/view.js';
import { createPairView } from './app/pair/view.js';
import { createTasksView } from './app/tasks/view.js';

const viewEl = document.getElementById('view');

// 把 index.html 里 data-icon 占位符换成真正的 SVG
for (const el of document.querySelectorAll('[data-icon]')) {
  el.innerHTML = icons[el.dataset.icon] ?? '';
}

// ------------------------------------------------------------------ 占位页

const PLACEHOLDERS = {
  tasks: {
    icon: 'bell',
    title: '定时任务',
    desc: '让 paopaoAI 在指定时间自动执行任务。需要后端增加调度器与作业持久化表，属于 v0.3 之后的能力。',
  },
  skills: {
    icon: 'link',
    title: 'skill-连接器',
    desc: '通过 MCP 连接外部工具（Figma / Blender / GitHub / 本地文件）。这是 roadmap 里的 v0.5，需要先实现工具注册表与调用链。',
  },
  library: {
    icon: 'folder',
    title: '资料库',
    desc: '上传文件与 PDF，解析后进入可检索的知识库。对应 roadmap 的 v0.3。',
  },
};

function createPlaceholderView(key) {
  const meta = PLACEHOLDERS[key];
  const root = document.createElement('div');
  root.className = 'panel';

  const inner = document.createElement('div');
  inner.className = 'panel__inner';

  const box = document.createElement('div');
  box.className = 'placeholder';

  const iconEl = document.createElement('span');
  iconEl.className = 'icon placeholder__icon';
  iconEl.innerHTML = icons[meta.icon] ?? '';

  const title = document.createElement('h2');
  title.className = 'placeholder__title';
  title.textContent = meta.title;

  const desc = document.createElement('p');
  desc.className = 'placeholder__desc';
  desc.textContent = meta.desc;

  box.append(iconEl, title, desc);

  const note = document.createElement('div');
  note.className = 'note';
  note.textContent =
    '这一页是刻意的占位：界面已就位，功能尚未实现，因此不会显示任何假数据。';

  inner.append(box, note);
  root.appendChild(inner);
  return { element: root, render() {}, focus() {} };
}

// ------------------------------------------------------------------ 视图

const views = {
  home: createChatView(),
  tasks: createTasksView(),
  skills: createPlaceholderView('skills'),
  library: createLibraryView(),
  media: createMediaView(),
  settings: createSettingsView(),
  // 右上角头像点进来的那一页。不叫「账户中心」—— 这是纯本地应用，
  // 没有账号系统，按字面做只能是空的。
  account: createAccountView(),
};

const sidebar = createSidebar({
  onSelectConversation: (id) => openConversation(id),
  onRetry: () => retryConnection(),
  onNewChat: () => startNewChat(),
  onSearch: (query) => {
    state.filter = query.toLowerCase();
    sidebar.render();
  },
});

let activeId = null;

// ------------------------------------------------------------------ 路由

for (const id of Object.keys(views)) defineRoute(id, show);
setFallback('home');

function show(id) {
  const view = views[id];
  if (!view) return;

  if (activeId !== id) {
    viewEl.replaceChildren(view.element);
    activeId = id;
  }

  document.title = `${id === 'home' ? 'paopaoAI' : id} · paopaoAI`;
  // 错误边界：任何一个 view 抛异常，都不该让用户面对一整页空白。
  // 之前没有这层保护，一个渲染错误就等于白屏，用户看不到任何可操作的信息。
  try {
    view.render?.();
  } catch (error) {
    console.error(`[paopaoAI] 「${id}」渲染失败`, error);
    renderCrashCard(id, error);
    return;
  }
  view.focus?.();
  sidebar.render();
}

/** 渲染失败时的兜底界面：说清楚发生了什么，并给出下一步 */
function renderCrashCard(id, error) {
  const box = document.createElement('div');
  box.className = 'crash';

  const title = document.createElement('h2');
  title.className = 'crash__title';
  title.textContent = '这个页面出错了';

  const desc = document.createElement('p');
  desc.className = 'crash__desc';
  desc.textContent = `「${id}」渲染时抛了异常：${error?.message ?? error}`;

  const hint = document.createElement('p');
  hint.className = 'crash__hint';
  hint.textContent = '聊天记录没有丢，其他页面也还能用。可以重新渲染，或者回主页继续。';

  const actions = document.createElement('div');
  actions.className = 'crash__actions';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'btn btn--primary';
  retry.textContent = '重新渲染';
  retry.addEventListener('click', () => {
    activeId = null;
    show(id);
  });
  const home = document.createElement('button');
  home.type = 'button';
  home.className = 'btn';
  home.textContent = '回到主页';
  home.addEventListener('click', () => {
    activeId = null;
    go('home');
  });
  actions.append(retry, home);

  const detail = document.createElement('details');
  detail.className = 'crash__detail';
  const summary = document.createElement('summary');
  summary.textContent = '技术细节';
  const pre = document.createElement('pre');
  pre.textContent = error?.stack ?? String(error);
  detail.append(summary, pre);

  box.append(title, desc, hint, actions, detail);
  viewEl.replaceChildren(box);
  activeId = id;
  sidebar.render();
}

// ------------------------------------------------------------------ 会话

/** 上次打开的会话。刷新或重开应用时接着看，不用每次从侧边栏再点一遍。 */
const LAST_CONVERSATION_KEY = 'paopaoai.lastConversation';

function rememberConversation(id) {
  try {
    if (id) localStorage.setItem(LAST_CONVERSATION_KEY, id);
    else localStorage.removeItem(LAST_CONVERSATION_KEY);
  } catch {
    // 无痕模式下 localStorage 会抛异常，记住与否不影响使用
  }
}

function lastConversationId() {
  try {
    return localStorage.getItem(LAST_CONVERSATION_KEY);
  } catch {
    return null;
  }
}

async function refreshConversations() {
  try {
    const { conversations } = await api.listConversations();
    setState({ conversations });
  } catch (error) {
    toastError(`读取会话列表失败：${error.message}`);
  }
}

async function openConversation(id, { navigate = true } = {}) {
  try {
    const conversation = await api.getConversation(id);
    setState({
      conversationId: conversation.id,
      messages: conversation.messages.map((item) => ({
        role: item.role,
        content: item.content,
        // 库里存的是模型 id，界面显示友好名
        model: state.meta?.models.find((m) => m.id === item.model)?.label ?? item.model,
        // **这里必须显式带上 images。**
        // 后端存了、接口也返回了，但这一层只挑 role/content/model，
        // 图就在中间被悄悄丢掉了 —— 表现是「刷新后图片不见了」，
        // 而数据其实好端端躺在库里。
        images: Array.isArray(item.images) ? item.images : [],
      })),
    });
    rememberConversation(conversation.id);
    if (navigate) go('home');
    show('home');
    return true;
  } catch (error) {
    // 会话可能已被删除（比如在另一个窗口里删的）——那就别再记着它了
    if (lastConversationId() === id) rememberConversation(null);
    toastError(`打开会话失败：${error.message}`);
    return false;
  }
}

function startNewChat() {
  resetConversation();
  rememberConversation(null);
  show(currentRoute());
}

// ------------------------------------------------------------------ 启动

async function loadMeta() {
  try {
    const meta = await api.meta();
    setState({ meta, metaLoaded: true, metaError: null });

    const { model: nextModel, autoSwitched, hasRealModel } = pickStartupModel({
      saved: state.model,
      models: meta.models,
      defaultModel: meta.default_model,
    });

    setModel(nextModel);

    if (autoSwitched) {
      const label = meta.models.find((m) => m.id === nextModel)?.label ?? nextModel;
      toast(`检测到已配置真实模型，已从自检模型切换到 ${label}`);
    }

    if (!hasRealModel) {
      toast(
        '还没有配置 API Key，当前使用离线自检模型 paopao-mock。' +
          `在 ${meta.config_path ?? 'apps/api/.env'} 里填入 DEEPSEEK_API_KEY 并重启后端即可接入 DeepSeek。`,
        { duration: 9000 }
      );
    }
  } catch (error) {
    setState({ meta: null, metaLoaded: false, metaError: error.message });
    toastError(`后端连接失败：${error.message}`, { duration: 9000 });
  }
}

async function retryConnection() {
  setState({ metaError: null });
  await loadMeta();
  await refreshConversations();
  show(currentRoute());
}

async function bootstrap() {
  document.getElementById('menu-toggle')?.addEventListener('click', () => toggleSidebar());
  // 顶部胶囊里第二个按钮（设计稿的聊天气泡）—— 和侧边栏那个「新建对话」
  // 是同一个动作，只是窄屏时侧边栏收着，需要一个随手可及的位置。
  document.getElementById('topbar-new-chat')?.addEventListener('click', () => startNewChat());
  // 点遮罩关掉抽屉
  document.getElementById('scrim')?.addEventListener('click', () => toggleSidebar(false));
  // Esc 也关（桌面端调试和键盘用户都用得上）
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.sidebarOpen) toggleSidebar(false);
  });
  document.addEventListener('paopao:conversations-changed', () => refreshConversations());
  const projectBar = createProjectBar();
  document.getElementById('project-bar')?.appendChild(projectBar.element);

  subscribe(() => {
    sidebar.render();
    projectBar.render();
  });

  // 先从网址里接手配对令牌（桌面端给的链接带着它）。
  // 必须在任何接口请求之前做 —— 否则第一次打开会全部 401。
  adoptUrlToken();

  // 打包成手机应用时，第一次打开必须先配对：页面跑在手机上，后端在电脑上，
  // 不同源，也就没有「默认地址」可用。
  // 浏览器里打开时 isPaired() 恒为 true，这一段不会触发。
  // 打包成应用时，每次启动都要**跳到后端去运行**。
  //
  // 为什么：Capacitor 把本地页面当作 http://localhost（安全上下文），
  // 从那里 fetch http://100.x 属于混合内容，会被拦掉 —— 所以不能在本地
  // 页面上跑应用，必须导航到后端，让一切同源。
  // （配对页点「连接」时跳一次；这里是保证**以后每次启动也都跳**，
  //   否则用户第二次打开就又连不上了。）
  if (isPackagedApp() && serverUrl() && !location.href.startsWith(serverUrl())) {
    const token = pairToken();
    location.replace(serverUrl() + '/' + (token ? '?token=' + encodeURIComponent(token) : ''));
    return;
  }

  if (!isPaired()) {
    showPairing();
    return;
  }

  await startApp();
  wireDropZone();

  // 把「页面到底拿到了什么」写进主进程日志。
  // 上一次排查卡在这里：日志显示按钮的回调从未触发，
  // 但看不出是 preload 没跑、还是 speak 没暴露、还是页面是旧的。
  window.paopaoShell?.log?.(
    `渲染端启动 · paopaoShell=${typeof window.paopaoShell}` +
    ` · speak=${typeof window.paopaoShell?.speak}`
  );
}

// ---------------------------------------------------------------- 设计稿快检
//
// 把文件拖进窗口就能看到它的尺寸、色板和字体。
//
// **两项都是本地的，但「本地」的含义不同，界面上要分清楚：**
//   图片  —— 连网络都不用，纯像素计算（lib/image-analysis.js）
//   .sketch —— 发给**你自己电脑上的后端**解析（它是 zip，浏览器里解压
//              要额外的库）。文件没有离开这台机器，但它确实经过了一次
//              本机 HTTP 请求，值得说明白。

function wireDropZone() {
  const overlay = document.getElementById('drop-overlay');
  if (!overlay) return;

  let depth = 0; // dragenter/dragleave 会在子元素间反复触发，用计数抵消
  const highlight = (on) => document.body.classList.toggle('is-dropping', on);
  const hasFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');

  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    depth += 1;
    highlight(true);
  });
  window.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) highlight(false);
  });
  window.addEventListener('dragover', (event) => {
    if (hasFiles(event)) event.preventDefault();
  });
  window.addEventListener('drop', async (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth = 0;
    highlight(false);

    const files = [...event.dataTransfer.files].filter(
      (f) => f.type.startsWith('image/') || f.name.toLowerCase().endsWith('.sketch')
    );
    if (!files.length) {
      toast('支持图片（png / jpg / webp）和 .sketch 设计稿');
      return;
    }
    await showAnalysis(files);
  });
}

async function showAnalysis(files) {
  const overlay = document.getElementById('drop-overlay');
  overlay.hidden = false;
  overlay.replaceChildren();

  const card = document.createElement('div');
  card.className = 'drop-card';
  card.textContent = '正在本地分析…（不会上传）';
  overlay.appendChild(card);

  const results = [];
  for (const file of files.slice(0, 6)) {
    try {
      if (file.name.toLowerCase().endsWith('.sketch')) {
        const response = await fetch(`${baseUrl()}/api/inspect/sketch`, {
          method: 'POST',
          headers: {
            'content-type': 'application/octet-stream',
            // 中文文件名不能直接放请求头，要编码
            'x-file-name': encodeURIComponent(file.name),
            // 不带令牌：这个功能是给桌面端用的（手机没法拖文件），
            // 而本机访问本来就不需要令牌。
          },
          body: file,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || `解析失败（HTTP ${response.status}）`);
        results.push({ ...data, sketch: true });
      } else {
        results.push(await analyseImage(file));
      }
    } catch (error) {
      results.push({ name: file.name, error: error.message });
    }
  }

  card.replaceChildren();

  const head = document.createElement('div');
  head.className = 'drop-card__head';
  const title = document.createElement('span');
  title.className = 'drop-card__title';
  title.textContent = `本地分析 · ${results.length} 个文件`;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn btn--sm';
  close.textContent = '关闭';
  close.addEventListener('click', () => { overlay.hidden = true; });
  head.append(title, close);

  const note = document.createElement('p');
  note.className = 'drop-card__note';
  note.textContent =
    '这些结果全部在这台电脑上算出来的，没有上传任何内容。' +
    '（.sketch 是发给你自己电脑上的后端解析的，同样没有离开这台机器。）';

  card.append(head, note);

  for (const item of results) {
    const block = document.createElement('div');
    block.className = 'drop-card__item';

    const name = document.createElement('div');
    name.className = 'drop-card__name';
    name.textContent = item.name;

    if (item.error) {
      const err = document.createElement('div');
      err.className = 'drop-card__err';
      err.textContent = item.error;
      block.append(name, err);
      card.appendChild(block);
      continue;
    }

    if (item.sketch) {
      const summary = document.createElement('div');
      summary.className = 'drop-card__print';
      summary.textContent =
        `画板 ${item.artboard_count} 个 · 图层 ${item.layer_count} 个 · ` +
        `字体 ${item.font_count} 种 · 颜色 ${item.color_count} 个`;

      const boards = document.createElement('div');
      boards.className = 'drop-card__list';
      for (const board of (item.artboards ?? []).slice(0, 6)) {
        const row = document.createElement('div');
        row.className = 'drop-card__row';
        row.textContent = `${board.name} — ${board.width} × ${board.height}`;
        boards.appendChild(row);
      }

      const fontList = document.createElement('div');
      fontList.className = 'drop-card__fonts';
      for (const font of (item.fonts ?? []).slice(0, 6)) {
        const chip = document.createElement('span');
        chip.className = 'drop-card__font';
        chip.textContent = `${font.name} ×${font.count}`;
        fontList.appendChild(chip);
      }

      block.append(name, summary, boards, fontList);
      card.appendChild(block);
      continue;
    }

    const meta = document.createElement('div');
    meta.className = 'drop-card__meta';
    meta.textContent =
      `${item.width} × ${item.height} · ${item.shape} · ` +
      `${(item.size / 1024).toFixed(0)} KB · ${item.type}`;

    const print = document.createElement('div');
    print.className = 'drop-card__print';
    print.textContent = item.printNote;

    const palette = document.createElement('div');
    palette.className = 'drop-card__palette';
    for (const color of item.colors) {
      const swatch = document.createElement('div');
      swatch.className = 'drop-card__swatch';
      swatch.style.background = color.hex;
      swatch.title = `${color.hex} · ${color.percent}%`;
      const label = document.createElement('span');
      label.className = 'drop-card__hex';
      label.textContent = color.hex;
      swatch.appendChild(label);
      swatch.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(color.hex);
          toast(`已复制 ${color.hex}`);
        } catch {
          /* 剪贴板不可用就算了，色号本身已经显示出来了 */
        }
      });
      palette.appendChild(swatch);
    }

    block.append(name, meta, print, palette);
    card.appendChild(block);
  }
}

/** 配对页：占据整屏，配好之后直接进应用，不需要用户再重启 */
function showPairing() {
  const view = createPairView({
    onDone: () => {
      document.getElementById('splash')?.classList.add('is-gone');
      startApp();
    },
  });
  viewEl.replaceChildren(view.element);
  view.render();
  view.focus();

  // 配对页出来了就把启动页收掉。
  //
  // 启动页是 position:fixed + z-index:200，会**把配对页整个盖住** ——
  // 现象就是打包后的应用永远停在「正在连接…」，用户看不到该填链接的界面。
  // （这个坑真实踩到过。）
  document.getElementById('splash')?.classList.add('is-gone');
}

async function startApp() {
  // 先渲染外壳：无论后端是否可用，都不该停在一个不动的静态页面上
  startRouter(show);

  await loadMeta();

  // 深链接：#/home/<会话id> 直接打开某个历史会话
  const deepLink = currentParam();
  if (deepLink && deepLink !== state.conversationId) {
    await openConversation(deepLink, { navigate: false });
  } else if (!state.conversationId) {
    // 没有深链接时恢复上次的会话——否则每次打开应用都是空状态，
    // 用户得从侧边栏再点一次才能接着聊。
    const last = lastConversationId();
    if (last) await openConversation(last, { navigate: false });
  }

  show(currentRoute());
  await refreshConversations();

  // 启动页收尾。
  //
  // 连不上时**先让用户看清原因再淡出**，而不是直接消失留下一个
  // 空白的错误页 —— 「刚才那行字写了什么」是这一刻唯一有用的信息。
  const splash = document.getElementById('splash');
  const hint = document.getElementById('splash-hint');
  if (state.metaError && hint) {
    hint.textContent = state.metaError;
    await new Promise((resolve) => setTimeout(resolve, 1400));
  }
  splash?.classList.add('is-gone');
}

bootstrap();
