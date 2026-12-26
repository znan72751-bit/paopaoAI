/** All screen processing stays behind the native local-only interface. */
export function createWorkMode({ onActive, onAdvice, onInterrupt, onError }) {
  const shell = window.paopaoShell;
  const root = document.createElement('section');
  root.className = 'work-mode'; root.hidden = true;
  root.setAttribute('aria-label', '泡泡工作模式');
  root.innerHTML = `<div class="work-mode__header"><strong>泡泡陪你工作</strong><span>全桌面 · 本地看图</span></div>
    <p class="work-mode__description">开启后观察全部屏幕，画面稳定时分析。有明确建议才提醒；截图不上传、不保存。关闭即停止。</p>
    <label class="work-mode__goal-label">这次想做成什么样？<input class="work-mode__goal" maxlength="500" placeholder="例如：极简作品集，保留蓝色，重点看信息层级"></label>
    <div class="work-mode__controls"><button type="button" class="btn work-mode__start">开启观察</button><button type="button" class="btn work-mode__look" disabled>看看现在</button><label><input class="work-mode__speech" type="checkbox" checked> 语音提醒</label></div>
    <p class="work-mode__status" role="status" aria-live="polite">尚未开启，不读取桌面</p>
    <div class="work-mode__cards"></div>
    <form class="work-mode__ask"><input aria-label="向泡泡询问当前画面" maxlength="1000" placeholder="问当前画面：为什么？还有其他配色吗？" disabled><button class="btn" type="submit" disabled>问泡泡</button></form>
    <p class="work-mode__footnote">开启后可将泡泡收进托盘继续工作；这里的文字和语音追问也在本地处理。</p>`;
  const find = selector => root.querySelector(selector);
  const startButton = find('.work-mode__start');
  const lookButton = find('.work-mode__look');
  const status = find('.work-mode__status');
  const goal = find('.work-mode__goal');
  const speech = find('.work-mode__speech');
  const form = find('.work-mode__ask');
  const question = form.querySelector('input');
  goal.value = localStorage.getItem('paopao.workGoal') || '';
  let sessionId = null;
  let starting = false;
  let generation = 0;
  let asking = false;
  let active = false;
  function displayActive(value) {
    active = value;
    startButton.textContent = value ? '结束工作模式' : '开启观察';
    startButton.disabled = false;
    goal.disabled = value;
    lookButton.disabled = !value;
    for (const element of form.elements) element.disabled = !value;
    onActive(value);
  }
  function showAdvice(data) {
    const card = document.createElement('article');
    card.className = 'work-mode__card';
    const heading = document.createElement('strong');
    heading.textContent = data.question ? '关于你的问题' : '泡泡有个建议';
    const evidence = document.createElement('p');
    evidence.className = 'work-mode__evidence';
    evidence.textContent = [data.location, data.issue].filter(Boolean).join(' · ');
    const body = document.createElement('p');
    body.textContent = data.suggestion || data.spoken;
    card.append(heading, evidence, body);
    if (data.palette?.length) {
      const palette = document.createElement('div'); palette.className = 'work-mode__palette';
      for (const hex of data.palette) {
        if (!/^#[0-9a-f]{6}$/i.test(hex)) continue;
        const chip = document.createElement('button'); chip.type = 'button'; chip.textContent = hex;
        chip.style.borderLeft = '20px solid ' + hex;
        chip.title = '建议色，点击复制色号';
        chip.addEventListener('click', () => navigator.clipboard.writeText(hex).catch(() => {}));
        palette.append(chip);
      }
      card.append(palette);
    }
    const feedback = document.createElement('button'); feedback.className = 'btn'; feedback.type = 'button';
    feedback.textContent = '这是我有意这样做的';
    feedback.addEventListener('click', () => ask('关于你刚才说的“' + data.issue + '”：这是我有意这样做的，请在本次工作中尊重这个选择，不要重复提醒。'));
    card.append(feedback);
    const cards = find('.work-mode__cards'); cards.prepend(card);
    while (cards.children.length > 3) cards.lastElementChild.remove();
    onAdvice(data, speech.checked && !data.speakInPet);
  }
  const unsubscribe = shell?.onWorkEvent?.(data => {
    if(data.type==='session' && data.active) {
      sessionId=data.sessionId; goal.value=data.goal||goal.value; speech.checked=data.speech!==false; displayActive(true); return;
    }
    if (!sessionId || data.sessionId !== sessionId) return;
    if(data.type==='interrupted'){onInterrupt();return;}
    if(data.type==='settings'){speech.checked=data.speech;if(!data.speech)onInterrupt();return;}
    if (data.type === 'status') {
      status.textContent = data.text;
      status.dataset.phase = data.phase;
      if (data.phase === 'off') { sessionId = null; displayActive(false); onInterrupt(); }
    } else if (data.type === 'advice') showAdvice(data);
    else if (data.type === 'error') { status.textContent = data.text; status.dataset.phase = 'error'; }
  });
  async function stop() {
    generation++; starting = false;
    const id = sessionId; sessionId = null;
    displayActive(false); onInterrupt();
    status.textContent = '工作模式已关闭，停止读取桌面';
    if (id) await shell.stopWorkMode(id).catch(() => {});
  }
  async function start() {
    if (active || starting) return;
    if (!shell?.startWorkMode) { onError('请退出后重新打开新版桌面应用，再使用工作模式'); return; }
    starting = true;
    const token = ++generation;
    startButton.disabled = true;
    status.textContent = '正在检查本地视觉模型…';
    localStorage.setItem('paopao.workGoal', goal.value);
    try {
      const result = await shell.startWorkMode({goal:goal.value, speech:speech.checked});
      if (token !== generation) { if (result.sessionId) await shell.stopWorkMode(result.sessionId); return; }
      if (!result.ok) throw new Error(result.reason || '开启失败');
      sessionId = result.sessionId;
      displayActive(true);
      status.textContent = '本地观察中 · 画面稳定后分析 · Qwen3.5 4B';
    } catch (error) {
      if (token !== generation) return;
      displayActive(false); status.textContent = error.message; onError(error.message);
    } finally { if (token === generation) { starting = false; startButton.disabled = false; } }
  }
  async function ask(text) {
    if (!active || !sessionId) { onError('请先开启工作模式'); return; }
    if (asking) { onError('泡泡还在看图，稍等一下再问'); return; }
    asking = true;
    const id = sessionId;
    onInterrupt();
    status.textContent = '正在本地看图回答…';
    try {
      const result = await shell.askWorkMode(id, text);
      if (id === sessionId && !result.ok) { status.textContent = result.reason === 'busy' ? '上一次本地分析还在收尾，请稍后再试' : result.reason || '这次没有完成，请重试'; }
    } catch (error) { if (id === sessionId) { status.textContent = error.message; onError(error.message); } }
    finally { asking = false; }
  }
  startButton.addEventListener('click', () => active || starting ? stop() : start());
  speech.addEventListener('change', () => { if (!speech.checked) onInterrupt(); if(sessionId)shell.setWorkSpeech?.(sessionId,speech.checked).catch(()=>{}); });
  lookButton.addEventListener('click', () => ask('请看当前画面，给我一条具体可操作的建议'));
  form.addEventListener('submit', event => { event.preventDefault(); const text = question.value.trim(); if (text) { question.value = ''; ask(text); } });
  window.addEventListener('pagehide', () => { stop(); unsubscribe?.(); });
  window.addEventListener('hashchange', () => { if (active || starting) stop(); });
  shell?.attachWorkMode?.().then(snapshot=>{
    if(!sessionId && snapshot.active){sessionId=snapshot.sessionId;goal.value=snapshot.goal||goal.value;speech.checked=snapshot.speech!==false;displayActive(true);status.textContent='宠物正在陪你工作 · 本地观察中';}
  }).catch(()=>{});
  return {
    element:root, start, stop, ask,
    interrupt() { onInterrupt(); if (sessionId) shell.interruptWorkMode(sessionId).catch(() => {}); },
    toggle() { root.hidden = !root.hidden; },
    get active() { return active; },
  };
}

