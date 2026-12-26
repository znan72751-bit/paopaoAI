/**
 * 桌面外壳的预加载脚本。
 *
 * 为什么需要它：窗口里的网页是普通页面（contextIsolation 打开、
 * nodeIntegration 关闭），拿不到 Electron API。而桌面宠物需要：
 *   - 把「模型正在回复」这个状态报给主进程（只有主窗口的渲染进程知道，
 *     因为 SSE 流跑在它那儿）
 *   - 拖动自己、被点击时打开主窗口、右键弹原生菜单
 *
 * 这里只开这几个最小的口子，**不暴露任何文件系统或 Node 能力**。
 *
 * 网页里一律用 window.paopaoShell?.method() 调用 —— 加可选链是因为
 * 同一个前端在浏览器里也要能跑，那时这个对象根本不存在。
 */

const { contextBridge, ipcRenderer } = require('electron');

const PET_STATES = ['idle', 'thinking', 'done', 'error'];

contextBridge.exposeInMainWorld('paopaoShell', {
  /** 标记「我跑在桌面外壳里」 */
  isDesktop: true,
  generateImage: options => ipcRenderer.invoke('imagegen:start',options),
  readGenerationClipboard: () => ipcRenderer.invoke('imagegen:paste'),
  getImageGeneration: () => ipcRenderer.invoke('imagegen:status'),
  cancelImageGeneration: id => ipcRenderer.invoke('imagegen:cancel',id),
  saveGeneratedImage: id => ipcRenderer.invoke('imagegen:save',id),
  openGeneratedFolder: () => ipcRenderer.invoke('imagegen:folder'),
  onImageGeneration: callback => {
    const listener=(_event,data)=>callback(data);ipcRenderer.on('imagegen:event',listener);
    return ()=>ipcRenderer.removeListener('imagegen:event',listener);
  },
  askImage: (options) => ipcRenderer.invoke('vision:ask', options),
  cancelImage: () => ipcRenderer.invoke('vision:cancel'),
  attachWorkMode: () => ipcRenderer.invoke('work:attach'),
  setWorkSpeech: (id, value) => ipcRenderer.invoke('work:speech', id, Boolean(value)),
  expandPet: (expanded) => ipcRenderer.send('pet:expand', Boolean(expanded)),
  claimVoice: () => ipcRenderer.send('companion:claim-voice'),
  onVoiceStopRequested: (callback) => {
    const listener=()=>callback(); ipcRenderer.on('companion:stop-voice',listener);
    return ()=>ipcRenderer.removeListener('companion:stop-voice',listener);
  },

  getWorkStatus: () => ipcRenderer.invoke('work:status'),
  startWorkMode: (options) => ipcRenderer.invoke('work:start', options),
  stopWorkMode: (id) => ipcRenderer.invoke('work:stop', id),
  interruptWorkMode: (id) => ipcRenderer.invoke('work:interrupt', id),
  askWorkMode: (id, question) => ipcRenderer.invoke('work:ask', id, question),
  onWorkEvent: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('work:event', listener);
    return () => ipcRenderer.removeListener('work:event', listener);
  },

  /** 往主进程的排查日志里写一行（页面侧也能留下痕迹） */
  log: (message) => ipcRenderer.send('paopao:log', String(message ?? '')),

  // ---------------------------------------------------------------- 朗读
  //
  // 桌面端用系统语音（SAPI），不用浏览器的 speechSynthesis ——
  // 后者在 Windows + Chromium 上实测卡死：speak() 被接受、
  // speaking 一直是 true，但一个事件都不触发，也没有声音。
  // 详见 main.js 里的注释。

  /** 念一段文字。会先掐掉上一段。 @returns {Promise<{ok:boolean}>} */
  speak: (text) => ipcRenderer.invoke('speech:say', String(text ?? '')),

  /** 停止朗读 */
  stopSpeaking: () => ipcRenderer.invoke('speech:stop'),

  startListening: () => ipcRenderer.invoke('voice:start'),
  stopListening: (sessionId) => ipcRenderer.invoke('voice:stop', sessionId),
  sendVoiceAudio: (sessionId, pcm) => ipcRenderer.send('voice:audio', sessionId, pcm),
  onVoiceEvent: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('voice:event', listener);
    return () => ipcRenderer.removeListener('voice:event', listener);
  },

  // ---------------------------------------------------------------- 主窗口用

  /** 上报宠物表情 @param {'idle'|'thinking'|'done'|'error'} state */
  setPetState: (state) => {
    if (PET_STATES.includes(state)) ipcRenderer.send('pet:state', state);
  },

  // ---------------------------------------------------------------- 宠物用

  /** 拖动中：把窗口移到屏幕坐标 (x, y) */
  movePet: (x, y) => ipcRenderer.send('pet:move', { x, y }),

  /** 拖动结束：让主进程把位置存下来 */
  endDrag: () => ipcRenderer.send('pet:end-drag'),

  /** 单击宠物：打开主窗口 */
  openMain: () => ipcRenderer.send('pet:open-main'),

  /** 右键宠物：弹原生菜单 */
  petContextMenu: () => ipcRenderer.send('pet:context-menu'),

  /** 订阅表情变化（主进程推过来的） */
  onPetState: (callback) => {
    ipcRenderer.on('pet:state', (_event, state) => callback(state));
  },
});

// 证明 preload 真的执行到了这里。
// 如果日志里没有这一行，说明 preload 压根没跑 ——
// 那 window.paopaoShell 就是 undefined，朗读会静默退回那条卡死的路。
ipcRenderer.send('paopao:log', 'preload 已执行，paopaoShell 已暴露');

