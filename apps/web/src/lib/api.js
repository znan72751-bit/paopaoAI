/**
 * paopaoAI 后端 API 客户端。
 *
 * 两种运行方式：
 *   1. 浏览器打开后端托管的页面 —— 同源，不需要配置，也不带令牌
 *      （后端对本机来源本来就免令牌）
 *   2. 打包成手机应用 —— 页面跑在手机上，后端在电脑上，必须知道
 *      「连哪台电脑」和「配对令牌是什么」
 *
 * 所以地址与令牌是可配置的，存在 localStorage 里。第 1 种情况下两者都为空。
 */

const KEY_SERVER = 'paopao.server';

/**
 * 是不是跑在打包后的手机应用里。
 *
 * Capacitor 会往 webview 注入 window.Capacitor；文件协议也算。
 * 这个判断只用来决定「要不要强制先配对」，
 * 判断错了顶多是多一次配对或晚一次配对，不会让应用不可用。
 */
export const PACKAGED =
  typeof window !== 'undefined' &&
  (typeof window.Capacitor !== 'undefined' || window.location?.protocol === 'file:');

function readServer() {
  try {
    return JSON.parse(localStorage.getItem(KEY_SERVER) ?? 'null');
  } catch {
    return null;
  }
}

let server = readServer();

/** 后端地址。空字符串 = 同源。 */
export function baseUrl() {
  return server?.url ?? '';
}

/** 配对令牌。局域网访问必须带；同源时为空。 */
export function pairToken() {
  return server?.token ?? '';
}

/** 是否已经可以发请求：同源时天然可以，打包后需要先配对。 */
export function isPaired() {
  return Boolean(server?.url) || !PACKAGED;
}

/**
 * 记住配对信息。
 *
 * 用户多半是直接粘贴桌面端给的那条链接
 * （http://10.0.0.5:8731/?token=xxxx），所以这里也接受整条链接，
 * 自动把地址和令牌拆开 —— 让人手动分两次填是没必要的折磨。
 */
export function pair(input) {
  const raw = String(input ?? '').trim();
  if (!raw) throw new Error('请填写电脑上显示的链接');

  let url = raw;
  let token = '';

  try {
    const parsed = new URL(raw);
    token = parsed.searchParams.get('token') ?? '';
    parsed.searchParams.delete('token');
    parsed.hash = '';
    // 去掉末尾斜杠，后面拼路径时不会出现双斜杠
    url = `${parsed.origin}${parsed.pathname.replace(/\/$/, '')}`;
  } catch {
    throw new Error('链接格式不对，应当形如 http://192.168.1.5:8731/?token=...');
  }

  if (!/^https?:$/.test(new URL(url).protocol)) {
    throw new Error('只支持 http/https 地址');
  }

  server = { url, token };
  localStorage.setItem(KEY_SERVER, JSON.stringify(server));
  return server;
}

/** 忘掉配对信息（换一台电脑时用） */
export function unpair() {
  server = null;
  localStorage.removeItem(KEY_SERVER);
}

export function serverInfo() {
  return server ? { ...server } : null;
}

/**
 * 从当前网址里接手配对令牌。
 *
 * 为什么必须有这一步：桌面端给的是一条带令牌的链接
 * （`http://100.x.x.x:8731/?token=…`）。手机打开它时，
 * **那一次页面加载**因为带着令牌所以能通过 —— 但页面里的 JS 之后去请求
 * `/api/meta` 等接口时，浏览器**不会**自动把网址上的查询参数一起带上，
 * 于是全部 401，界面永远停在「正在连接…」。
 *
 * 这个是真实踩到的坑：手机能看到页面框架、却连不上任何接口。
 *
 * 顺手把令牌从地址栏去掉（replaceState）：
 *   - 免得它出现在截图、书签、以及别人看你屏幕的时候
 *   - 已经存进 localStorage 了，刷新不受影响
 */
export function adoptUrlToken() {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  const token = params.get('token');
  if (!token) return false;

  // 用当前 origin 作为后端地址（浏览器模式下就是同一个源）
  server = { url: `${window.location.origin}${window.location.pathname}`.replace(/\/$/, ''), token };
  localStorage.setItem(KEY_SERVER, JSON.stringify(server));

  try {
    params.delete('token');
    const rest = params.toString();
    const clean = `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`;
    window.history.replaceState(null, '', clean);
  } catch {
    /* 换不掉地址就算了，不影响功能 */
  }
  return true;
}

/** 请求头：配对令牌（同源时为空，不加这个头） */
function authHeaders(extra) {
  const headers = { ...(extra ?? {}) };
  if (server?.token) headers['X-Paopao-Token'] = server.token;
  return headers;
}

/** 请求超时。没有这个保护，后端一旦不响应，界面会永远停在「正在连接…」。 */
const DEFAULT_TIMEOUT_MS = 15000;

async function request(path, { method = 'GET', body, signal, timeout = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeout);
  const composed =
    signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([signal, controller.signal])
      : controller.signal;

  let response;
  try {
    response = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: authHeaders(body ? { 'Content-Type': 'application/json' } : undefined),
      body: body ? JSON.stringify(body) : undefined,
      signal: composed,
    });
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(`请求超时：${Math.round(timeout / 1000)} 秒内没有响应（${path}）`);
    }
    throw new Error(`无法连接后端：${error.message}`);
  } finally {
    window.clearTimeout(timer);
  }

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const payload = await response.json();
      if (payload?.detail) detail = payload.detail;
    } catch {
      /* 响应不是 JSON，保留状态码 */
    }
    throw new Error(detail);
  }
  if (response.status === 204) return null;
  return response.json();
}

export const api = {
  health: () => request('/api/health'),
  meta: () => request('/api/meta'),
  models: () => request('/api/models'),
  memoryStats: () => request('/api/memory/stats'),
  // 每日灵感简报：知道你的项目和风格档案，所以能给具体方向而不是泛泛而谈。
  briefPreview: () => request('/api/brief/preview'),
  generateBrief: () => request('/api/brief', { method: 'POST', timeout: 120000 }),

  // 项目空间：把会话按项目分组，每个项目带一段共享背景。
  listProjects: () => request('/api/projects'),
  createProject: (name, brief) =>
    request('/api/projects', { method: 'POST', body: { name, brief } }),
  updateProject: (id, patch) =>
    request(`/api/projects/${id}`, { method: 'PATCH', body: patch }),
  deleteProject: (id) => request(`/api/projects/${id}`, { method: 'DELETE' }),
  projectOf: (conversationId) =>
    request(`/api/projects/conversation/${conversationId}`),
  assignProject: (conversationId, projectId) =>
    request(`/api/projects/conversation/${conversationId}`, {
      method: 'PUT',
      body: { project_id: projectId },
    }),

  // 我的风格档案。只存在本机，会注入每次对话的系统提示。
  getProfile: () => request('/api/profile'),
  saveProfile: (profile) => request('/api/profile', { method: 'PUT', body: profile }),
  // 手机配对信息（地址 + 令牌）。后端只对本机开放 —— 局域网读不到。
  lanPairing: () => request('/api/lan'),
  // token 用量与花费（花费在前端按定价表算，见 lib/pricing.js）
  usage: () => request('/api/usage'),

  listConversations: () => request('/api/conversations'),
  getConversation: (id) => request(`/api/conversations/${id}`),
  createConversation: (body = {}) =>
    request('/api/conversations', { method: 'POST', body }),
  renameConversation: (id, title) =>
    request(`/api/conversations/${id}`, { method: 'PATCH', body: { title } }),
  deleteConversation: (id) =>
    request(`/api/conversations/${id}`, { method: 'DELETE' }),

  // 资料库：用户带进对话的文本文件
  listLibrary: () => request('/api/library'),
  getLibraryFile: (id) => request(`/api/library/${id}`),
  addLibraryFile: (name, content) =>
    request('/api/library', { method: 'POST', body: { name, content } }),
  deleteLibraryFile: (id) => request(`/api/library/${id}`, { method: 'DELETE' }),

  // 定时任务
  listTasks: () => request('/api/tasks'),
  addTask: (name, prompt, intervalMinutes) =>
    request('/api/tasks', {
      method: 'POST',
      body: { name, prompt, interval_minutes: intervalMinutes },
    }),
  toggleTask: (id, enabled) =>
    request(`/api/tasks/${id}`, { method: 'PATCH', body: { enabled } }),
  runTask: (id) => request(`/api/tasks/${id}/run`, { method: 'POST' }),
  deleteTask: (id) => request(`/api/tasks/${id}`, { method: 'DELETE' }),
};

/**
 * 流式对话。逐个 yield 后端推来的 SSE 事件对象：
 *   { event: 'meta' | 'reasoning' | 'delta' | 'done' | 'error', ... }
 *
 * - meta      ：本轮信息（会话 id、模型、是否新会话）
 * - reasoning ：推理模型的思考过程增量（deepseek-reasoner 等）
 * - delta     ：正文增量
 * - done      ：结束，带完整 content、reasoning、message_id
 * - error     ：出错，可能带已生成的部分内容 partial
 *
 * @param {{message: string, conversation_id?: string|null, model?: string, mode?: string, temperature?: number}} payload
 * @param {AbortSignal} [signal]
 */
export async function* streamChat(payload, signal) {
  const response = await fetch(`${baseUrl()}/api/chat/stream`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok || !response.body) {
    throw new Error(`流式请求失败：HTTP ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const chunk = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        const dataLine = chunk
          .split('\n')
          .find((line) => line.startsWith('data:'));

        if (dataLine) {
          const raw = dataLine.slice(5).trim();
          if (raw) {
            try {
              yield JSON.parse(raw);
            } catch {
              /* 忽略无法解析的片段，不让它中断整条流 */
            }
          }
        }
        boundary = buffer.indexOf('\n\n');
      }
    }
  } finally {
    reader.releaseLock?.();
  }
}

/** 是不是跑在打包后的手机应用里 */
export function isPackagedApp() {
  return PACKAGED;
}

/** 配置的后端地址（没配过返回空） */
export function serverUrl() {
  return server?.url ?? '';
}