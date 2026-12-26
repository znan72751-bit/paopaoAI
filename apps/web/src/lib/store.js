/**
 * 全局状态。
 *
 * v0.1 的应用状态很浅（一个会话 + 一个模型），所以用「可变对象 + 订阅」
 * 就够了，不引入任何状态库。需要持久化的偏好写进 localStorage。
 */

const KEY_MODEL = 'paopao.model';
const KEY_TEMP = 'paopao.temperature';
const KEY_SIDEBAR = 'paopao.sidebar';
const KEY_THINKING = 'paopao.thinking';
const KEY_SPEAK = 'paopao.speak';
const KEY_CRITIQUE = 'paopao.critique';

const listeners = new Set();

export const state = {
  /** 后端 /api/meta 的结果：models / modes / tools / settings */
  meta: null,
  /** 当前选中的模型 id */
  model: localStorage.getItem(KEY_MODEL) || '',
  /** 采样温度 */
  temperature: Number(localStorage.getItem(KEY_TEMP) ?? '0.7'),
  /**
   * 是否开启「深度思考」（思考模式参数，不是换模型）。
   *
   * 默认 false。厂商那边默认是开启的、档位还是最高的 high，而思考过程按
   * 输出 token 计费 —— 实测同一个问题：关掉输出 24 tokens、开着（最低档）
   * 输出 137 tokens，差 5.7 倍。所以默认必须关，让用户显式打开。
   */
  thinking: localStorage.getItem(KEY_THINKING) === 'on',
  /** 是否把回复念出来 */
  speakReplies: localStorage.getItem(KEY_SPEAK) === 'on',
  /** 审美直评模式：只说问题，不铺垫不夸奖 */
  critiqueMode: localStorage.getItem(KEY_CRITIQUE) === 'on',
  /** 当前会话 id，null 表示尚未创建 */
  conversationId: null,
  /** 会话列表 */
  conversations: [],
  /** 当前会话的消息 [{ role, content, model?, error? }] */
  messages: [],
  /** 是否正在流式接收 */
  streaming: false,
  /** 侧边栏在窄屏下是否展开 */
  sidebarOpen: localStorage.getItem(KEY_SIDEBAR) === 'open',
  /** /api/meta 是否已经成功加载过 */
  metaLoaded: false,
  /** /api/meta 的失败原因；null 表示没有错误 */
  metaError: null,
};

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setState(patch) {
  Object.assign(state, patch);
  for (const listener of listeners) listener(state);
}

export function setModel(modelId) {
  localStorage.setItem(KEY_MODEL, modelId);
  setState({ model: modelId });
}

export function setTemperature(value) {
  const clamped = Math.min(2, Math.max(0, Number(value) || 0));
  localStorage.setItem(KEY_TEMP, String(clamped));
  setState({ temperature: clamped });
}

/**
 * 开关「深度思考」。
 *
 * 这不是换模型，是请求参数（thinking: enabled/disabled）。
 * 默认关 —— 厂商默认开且档位最高，思考按输出 token 计费，实测差 5.7 倍。
 */
export function setThinking(on) {
  localStorage.setItem(KEY_THINKING, on ? 'on' : 'off');
  setState({ thinking: Boolean(on) });
}

export function toggleSidebar(open) {
  const next = open ?? !state.sidebarOpen;
  localStorage.setItem(KEY_SIDEBAR, next ? 'open' : 'closed');
  setState({ sidebarOpen: next });
}

/** 当前模型在目录里的完整信息 */
export function currentModelInfo() {
  if (!state.meta) return null;
  return state.meta.models.find((item) => item.id === state.model) || null;
}

/** 只有配置了密钥的模型才能真正调用 */
export function usableModels() {
  if (!state.meta) return [];
  return state.meta.models.filter((item) => item.configured);
}

export function resetConversation() {
  setState({ conversationId: null, messages: [] });
}
/** 开关朗读。只在环境确实有可用声音时调用。 */
export function setSpeakReplies(on) {
  localStorage.setItem(KEY_SPEAK, on ? 'on' : 'off');
  setState({ speakReplies: Boolean(on) });
}
/** 开关审美直评模式 */
export function setCritiqueMode(on) {
  localStorage.setItem(KEY_CRITIQUE, on ? 'on' : 'off');
  setState({ critiqueMode: Boolean(on) });
}