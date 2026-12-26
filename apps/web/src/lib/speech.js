/**
 * 朗读：让泡沲把回复念出来。
 *
 * 用的是浏览器/系统自带的语音合成（Web Speech API）——
 * **免费、离线、不需要任何 API Key**，中文声音由系统提供。
 *
 * 但有一个必须如实说清的限制：
 *   **安卓的 WebView 对 speechSynthesis 的支持历来不可靠。**
 *   桌面端（Electron，基于 Chromium）通常没问题；
 *   手机浏览器的 Chrome 一般也行；但打包成 APK 之后跑在 WebView 里，
 *   getVoices() 很可能返回空数组 —— 那时它是「存在但没声音」，
 *   比直接不支持更难查。
 *
 * 所以这里不假设它可用：`probe()` 会真的等声音列表出来再判断，
 * 拿不到声音就如实报告不可用，界面上不显示这个功能，
 * 而不是给一个按了没反应的按钮。
 */

/** 这个环境到底有没有语音合成 */
export function hasApi() {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance === 'function'
  );
}

let cachedVoices = null;
let probing = null;

/**
 * 探测是否真的有可用的声音。
 *
 * 不能只看 hasApi()：安卓 WebView 里 `speechSynthesis` 存在，
 * 但 getVoices() 永远是空的 —— 那种情况下念不出任何东西。
 * 所以这里等一小会儿再取，拿不到就判定不可用。
 */
export function probe(timeoutMs = 5000) {
  // 桌面外壳有系统语音，**直接算可用** —— 不该因为 Chromium 那份
  // 声音列表是空的（或只有在线声音）就把这个功能藏起来。
  // 这正是「按了朗读没反应」的根源之一：有可用的路，却被另一条路的状态挡着。
  if (nativeShell()) {
    cachedVoices = [{ name: '系统语音', lang: 'zh-CN', localService: true }];
    return Promise.resolve(cachedVoices);
  }

  if (cachedVoices) return Promise.resolve(cachedVoices);
  if (probing) return probing;
  if (!hasApi()) {
    cachedVoices = [];
    return Promise.resolve(cachedVoices);
  }

  probing = new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;

    // **轮询而不是「等一次事件 + 一个超时」。**
    //
    // 原来只等 1200ms，而实测这台机器上声音要约 1500ms 才出来 ——
    // 于是探测永远返回空，按钮永远不显示，用户只会觉得「这功能没有」。
    // 而真正的原因只是一个太短的超时。
    //
    // 有些实现会触发 voiceschanged，有些不会，所以事件和轮询两个都要。
    const tick = () => {
      const voices = window.speechSynthesis.getVoices() ?? [];
      if (voices.length) {
        cachedVoices = voices;
        resolve(voices);
        return;
      }
      if (Date.now() >= deadline) {
        resolve([]);
        return;
      }
      setTimeout(tick, 200);
    };

    window.speechSynthesis.addEventListener?.('voiceschanged', () => {
      const voices = window.speechSynthesis.getVoices() ?? [];
      if (voices.length && !cachedVoices) {
        cachedVoices = voices;
        resolve(voices);
      }
    });

    tick();
  });

  return probing;
}

/** 挑一个中文声音。没有中文就退回第一个可用的。 */
function pickVoice(voices, preferredName) {
  if (preferredName) {
    const exact = voices.find((v) => v.name === preferredName);
    if (exact) return exact;
  }
  const zh = voices.filter((v) => /^zh/i.test(v.lang ?? ''));
  // 优先挑本地的：在线声音在断网时会静默失败
  return zh.find((v) => v.localService) ?? zh[0] ?? voices[0] ?? null;
}

export function listVoices() {
  return cachedVoices ?? (hasApi() ? window.speechSynthesis.getVoices() ?? [] : []);
}

/**
 * 把 Markdown 洗成适合朗读的纯文本。
 *
 * 不洗的话会把「星号星号」「三个反引号」「竖线」都念出来 ——
 * 回答里表格和代码很常见，听起来会很吵。
 */
export function toSpeechText(markdown) {
  return String(markdown ?? '')
    .replace(/```[\s\S]*?```/g, '（代码块，略过）')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '（图片）')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s{0,3}[-*+]\s+/gm, '')
    .replace(/^\s{0,3}\d+\.\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/^\s*\|.*\|\s*$/gm, '（表格，略过）')
    .replace(/^\s*[-:|\s]+$/gm, '')
    .replace(/\n{2,}/g, '。\n')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 3000); // 太长的回复念不完，用户也不想听
}

let current = null;

/**
 * 桌面外壳能不能用系统语音。
 *
 * **为什么优先用它**：Windows + Chromium 的 speechSynthesis 实测卡死 ——
 * speak() 被接受、speaking 一直是 true，但 onstart / onend / onerror
 * 一个都不触发，也没有声音。而这台机器上所有中文声音都是「在线」声音
 * （Microsoft 晓晓 Online），要联网到微软服务器，拿不到就永远悬着。
 *
 * 系统自带的 SAPI 相反：离线、免费、实测能出声。
 * 所以只要桌面外壳提供了这个能力，就一律走它。
 */
function nativeShell() {
  const shell = typeof window !== 'undefined' ? window.paopaoShell : null;
  return shell && typeof shell.speak === 'function' ? shell : null;
}

/** 正在播放的音频元素 */
let audioElement = null;
let audioWait = null;
let speechGeneration = 0;
let speechPending = false;

/**
 * 用应用自己的音频通道播放。
 *
 * 为什么不在主进程里直接出声：实测合成是好的（能产出 6 秒真实音频），
 * 但用户听不到。Windows 的音量合成器是**按程序**控制的，主进程调的是
 * powershell.exe，那条被静音的话，程序侧一切正常就是没声音。
 * 改成让页面播，声音从应用自己的通道出来。
 */
async function playBase64(base64, waitForEnd = false, onStart) {
  let audio;
  try {
    stopAudioElement();
    audio = audioElement = new Audio(`data:audio/wav;base64,${base64}`);
    audio.volume = 1;
    const ended = new Promise(resolve => {
      audioWait = resolve;
      const finish = okay => {
        if (audioElement === audio) { audioElement = null; audioWait = null; }
        resolve(okay);
      };
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);
    });
    await audio.play();
    if (audioElement !== audio) return false;
    onStart?.();
    return waitForEnd ? ended : true;
  } catch (error) {
    if (audio && audioElement !== audio) return false; // Expected cancellation.
    window.paopaoShell?.log?.('音频播放失败：' + error.message);
    stopAudioElement();
    return false;
  }
}

function stopAudioElement() {
  audioWait?.(false);
  audioWait = null;
  if (audioElement) {
    try { audioElement.pause(); } catch { /* 忽略 */ }
    audioElement = null;
  }
}

/** 念一段话。已经在念的话先停掉 —— 不让两段声音叠在一起。 */
export async function speak(text, { voiceName, rate = 1.05, waitForEnd = false, onStart } = {}) {
  const clean = toSpeechText(text);
  if (!clean) return false;
  stop();
  const generation = speechGeneration;

  // 桌面端：主进程合成，页面播放
  const shell = nativeShell();
  if (shell) {
    speechPending = true;
    try {
      const result = await shell.speak(clean);
      if (generation !== speechGeneration) return false;
      speechPending = false;
      if (result?.audio) return playBase64(result.audio, waitForEnd, onStart);
      return false;
    } catch {
      return false;
    } finally {
      if (generation === speechGeneration) speechPending = false;
    }
  }

  // 浏览器里：还是用 Web Speech（手机浏览器上这条通常是好的）
  if (!hasApi()) return false;

  const voices = await probe();
  if (!voices.length || generation !== speechGeneration) return false;

  const utterance = new window.SpeechSynthesisUtterance(clean);
  const voice = pickVoice(voices, voiceName);
  if (voice) utterance.voice = voice;
  utterance.rate = rate;
  utterance.pitch = 1;
  // 有些系统在 voice 为 null 时完全不发声，把语言兜底上
  utterance.lang = voice?.lang ?? 'zh-CN';

  current = utterance;
  const ended = new Promise(resolve => {
    utterance.onstart = () => onStart?.();
    utterance.onend = () => resolve(true);
    utterance.onerror = () => resolve(false);
  });
  window.speechSynthesis.speak(utterance);
  return waitForEnd ? ended : true;
}

export function stop() {
  speechGeneration++;
  speechPending = false;
  // 先停页面上的音频（桌面端走这条）
  stopAudioElement();

  const shell = nativeShell();
  if (shell && typeof shell.stopSpeaking === 'function') {
    shell.stopSpeaking().catch(() => {});
    return;
  }
  if (!hasApi()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    /* 某些实现 cancel 会抛，忽略 */
  }
  current = null;
}

export function isSpeaking() {
  if (speechPending) return true;
  if (audioElement) return !audioElement.paused;
  if (nativeShell()) return false; // 系统语音的状态拿不到，不假装知道
  return hasApi() && window.speechSynthesis.speaking;
}

/** Serial sentence playback with cancellation, including in-flight synthesis. */
export function createSpeechQueue({ onStart = () => {}, onIdle = () => {}, onError = () => {} } = {}) {
  let epoch = 0;
  let pending = [];
  let running = false;
  async function drain() {
    if (running) return;
    running = true;
    const token = epoch;
    try {
      while (token === epoch && pending.length) {
        const okay = await speak(pending.shift(), { waitForEnd: true, onStart });
        if (token !== epoch) return;
        if (!okay) { pending = []; onError('语音播放失败，请检查输出设备'); break; }
      }
    } finally {
      if (token === epoch) { running = false; onIdle(); }
    }
  }
  return {
    enqueue(text) { if (toSpeechText(text)) { pending.push(text); drain(); } },
    cancel() { epoch++; pending = []; running = false; stop(); },
    get busy() { return running || pending.length > 0; },
  };
}
