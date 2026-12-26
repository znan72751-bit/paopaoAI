/** One explicit opt-in starts a session; no microphone access before that click. */
export function createVoiceChat({ onText, onInterrupt, onStatus, onError, keepListeningWhenHidden = () => false }) {
  let generation = 0;
  let active = false;
  let stream = null;
  let context = null;
  let source = null;
  let worklet = null;
  let mute = null;
  let unsubscribe = null;
  let sessionId = null;
  let starting = false;
  let shell = null;

  async function stop() {
    generation++;
    active = starting = false;
    const oldId = sessionId;
    sessionId = null;
    unsubscribe?.();
    unsubscribe = null;
    if (worklet) worklet.port.onmessage = null;
    source?.disconnect();
    worklet?.disconnect();
    mute?.disconnect();
    source = worklet = mute = null;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    const oldContext = context;
    context = null;
    onStatus('off', '连续语音已关闭');
    if (oldContext) await oldContext.close().catch(() => {});
    if (oldId) await shell?.stopListening(oldId).catch(() => {});
  }

  async function start() {
    if (active || starting) return;
    shell = window.paopaoShell;
    if (!shell?.startListening) {
      onError('请彻底退出后重新打开新版 Windows 桌面应用，再开启连续语音');
      return;
    }
    starting = true;
    shell.claimVoice?.();
    const token = ++generation;
    onStatus('starting', '正在开启麦克风…');
    let acquired = null;
    try {
      acquired = await navigator.mediaDevices.getUserMedia({ audio: {
        channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      }, video: false });
      if (token !== generation) { acquired.getTracks().forEach(t => t.stop()); return; }
      stream = acquired;
      context = new AudioContext({ sampleRate: 16000 });
      await context.resume();
      await context.audioWorklet.addModule(new URL('./voice-capture-worklet.js', import.meta.url));
      if (token !== generation) return;
      unsubscribe = shell.onVoiceEvent(event => {
        if (!active || event.sessionId !== sessionId) return;
        if (event.type === 'error') {
          stop();
          onError(event.text || '语音识别失败');
        } else if (event.type === 'speech-start') {
          onInterrupt();
          onStatus('hearing', '在听，请说…');
        } else if (event.type === 'partial') {
          onStatus('hearing', event.text || '在听…');
        } else if (event.type === 'final') {
          const text = String(event.text || '').trim();
          if (text && event.confidence >= 0.35) {
            onInterrupt();
            onStatus('thinking', '已听到：' + text);
            onText(text);
          } else onStatus('listening', '没听清，请再说一次');
        } else if (event.type === 'no-match') onStatus('listening', '没听清，请再说一次');
      });
      const result = await shell.startListening();
      if (token !== generation) {
        if (result.sessionId) await shell.stopListening(result.sessionId);
        return;
      }
      if (!result.ok) throw new Error(result.reason || '语音识别启动失败');
      sessionId = result.sessionId;
      source = context.createMediaStreamSource(stream);
      worklet = new AudioWorkletNode(context, 'paopao-voice-capture');
      mute = context.createGain();
      mute.gain.value = 0;
      worklet.port.onmessage = event => {
        if (active && sessionId) shell.sendVoiceAudio(sessionId, event.data);
      };
      source.connect(worklet).connect(mute).connect(context.destination);
      stream.getTracks().forEach(track => track.addEventListener('ended', () => {
        if (active) { stop(); onError('麦克风已断开，连续语音已关闭'); }
      }));
      active = true;
      starting = false;
      onStatus('listening', '正在听 · 停顿后自动发送 · 开口可打断');
    } catch (error) {
      if (token !== generation) return;
      await stop();
      onError(error.name === 'NotAllowedError' ? '麦克风权限被拒绝，请在 Windows 隐私设置中允许桌面应用使用麦克风'
        : error.name === 'NotFoundError' ? '未找到麦克风，请连接后重试' : error.message);
    }
  }
  window.addEventListener('pagehide', stop);
  window.paopaoShell?.onVoiceStopRequested?.(stop);
  document.addEventListener('visibilitychange', () => { if (document.hidden && !keepListeningWhenHidden() && (active || starting)) stop(); });
  window.addEventListener('hashchange', () => { if (active || starting) stop(); });
  return { start, stop, get active() { return active; }, get starting() { return starting; } };
}
