/**
 * 对话视图（主页）。
 *
 * 空对话时展示设计里的首页：吉祥物 + 「Hi，想了解些什么呢？」+ 两个胶囊按钮；
 * 有消息时切换为消息列表。发送后走真实 SSE 流式，含思考过程折叠。
 */

import { createComposer } from '../../components/composer.js';
import { createMessage, updateMessageNode } from '../../components/message.js';
import { api, streamChat } from '../../lib/api.js';
import { go } from '../../lib/router.js';
import { renderMarkdown } from '../../lib/markdown.js';
import { state, setState, setThinking, setSpeakReplies, setCritiqueMode } from '../../lib/store.js';
import { probe as probeSpeech, speak, stop as stopSpeech, createSpeechQueue } from '../../lib/speech.js';
import { createVoiceChat } from '../../lib/voice-chat.js';
import { createWorkMode } from '../../lib/work-mode.js';
import { toastError, toast } from '../../lib/toast.js';
import { icon } from '../../lib/icons.js';

function scrollToBottom(container, smooth = false) {
  container.scrollTo({ top: container.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}

/** 模型 id → 展示用友好名（deepseek-reasoner → DeepSeek Reasoner）。 */
function labelForModel(modelId) {
  if (!modelId) return undefined;
  return state.meta?.models.find((item) => item.id === modelId)?.label ?? modelId;
}

export function createChatView() {
  const root = document.createElement('div');
  root.className = 'thread';

  // ------------------------------------------------------------ 首页（空状态）
  const hero = document.createElement('div');
  hero.className = 'hero';

  const mascot = document.createElement('img');
  mascot.className = 'hero__mascot';
  mascot.src = 'assets/brand/mascot.svg';
  mascot.alt = 'paopaoAI';

  const title = document.createElement('h1');
  title.className = 'hero__title';
  title.textContent = 'Hi，想了解些什么呢？';

  const actions = document.createElement('div');
  actions.className = 'hero__actions';

  const planBtn = document.createElement('button');
  planBtn.type = 'button';
  planBtn.className = 'pill-action';
  planBtn.append(icon('bell'), document.createTextNode('制定计划'));

  const skillBtn = document.createElement('button');
  skillBtn.type = 'button';
  skillBtn.className = 'pill-action';
  skillBtn.append(icon('note'), document.createTextNode('更多Skill'));
  skillBtn.addEventListener('click', () => toast('Skill 市场尚未实现'));

  // 今日灵感：把「你是谁」+「你在做什么」拼起来让模型给三条方向。
  // 这是通用 AI 给不了的东西 —— 它不知道你的项目和忌讳。
  const briefBtn = document.createElement('button');
  briefBtn.type = 'button';
  briefBtn.className = 'pill-action pill-action--brief';
  briefBtn.append(document.createTextNode('今日灵感'));
  briefBtn.addEventListener('click', () => openBrief(briefBtn));

  actions.append(planBtn, skillBtn, briefBtn);
  hero.append(mascot, title, actions);

  // ---------------------------------------------------------------- 消息列表
  const messages = document.createElement('div');
  messages.className = 'messages';
  messages.hidden = true;

  // 「深度思考」不再切换模型，而是控制**思考模式参数**。
  //
  // 之前模型是 deepseek-chat / deepseek-reasoner 两个，所以开关实现成切模型。
  // 现在 DeepSeek 只有 deepseek-flash / deepseek-v4-pro，思考与否是请求参数
  // （thinking: enabled/disabled），两个模型都支持。
  //
  // 而且厂商**默认开启思考、档位还是最高的 high**，思考过程按输出 token
  // 计费 —— 实测同一个问题：关掉输出 24 tokens，开着（最低档 low）输出
  // 137 tokens，差 5.7 倍。所以默认必须关，让用户显式打开。
  const composer = createComposer({
    onSend: (text,image) => send(text,image),
    onStop: () => controller?.abort(),
    onVoice: () => toggleVoice(),
    onToggleVoice: () => toggleVoice(),
    onToggleWork: () => work.toggle(),
    onNotice: (message) => toast(message, { duration: 6000 }),
    onToggleCritique: (on) => {
      setCritiqueMode(on);
      toast(on ? '直评模式已开启：它只说问题，不铺垫不夸奖' : '已回到正常模式');
    },
    onToggleSpeak: (on) => {
      setSpeakReplies(on);

      // **两个方向都要出声。**
      //
      // 这是我写错的地方：原来只有「开启」时念一句，「关闭」时只弹文字提示。
      // 而开关状态存在 localStorage 里、跨重启保留 —— 用户上次开过，
      // 这次看到按钮是亮的，再按一下其实是**关闭**，于是什么都没发生。
      // 从他的角度看就是「按了没反应」。
      //
      // 现在无论开还是关都念一句：有声音就说明这条路是活的。
      speechQueue.cancel();
      if (voice.active) { toast('连续语音通话中会自动朗读，点击“结束通话”可退出'); return; }
      speak(on ? '朗读已开启，之后我的回复会念出来。' : '朗读已关闭。').then((okay) => {
        if (!okay && on) {
          toastError('这台电脑没能出声，朗读可能不工作（可查看排查日志）');
        }
      });
      toast(on ? '朗读已开启：回复会自动念出来' : '朗读已关闭');
    },
    onDeepThink: (on) => {
      setThinking(on);
      toast(
        on
          ? '深度思考已开启：回答前会先推理，效果更好，但每个问题会多花 5 倍左右的 token。'
          : '深度思考已关闭：直接回答，省 token。',
        { duration: 6000 }
      );
    },
  });

  // 探测语音合成是否真的可用。
  //
  // 不能只看「有没有这个 API」：安卓 WebView 里 speechSynthesis 存在，
  // 但 getVoices() 永远是空的 —— 那种情况下按钮按了没声音，
  // 比不显示更让人困惑。探到真的声音才把开关显示出来。
  probeSpeech().then((voices) => {
    window.paopaoShell?.log?.('朗读探测完成，可用声音 ' + voices.length + ' 个；按钮将' + (voices.length ? '显示' : '隐藏'));
    if (voices.length) {
      composer.setSpeak(Boolean(state.speakReplies));
    } else {
      // 探测不到声音时**不给按钮**，但也不能一声不响 ——
      // 否则用户会一直找「朗读在哪」，而原因是环境的语音合成不可用。
      console.info('[paopao] 这个环境没有可用的语音合成（getVoices 返回空），朗读功能不显示');
      document.documentElement.dataset.speech = 'unavailable';
    }
  });

  planBtn.addEventListener('click', () => composer.setValue('帮我制定一个计划：'));

  // ------------------------------------------------------------ 今日灵感
  //
  // 卡片直接插在首页里，而不是弹窗：简报是要读的，读完可能还要参考着
  // 写字，弹窗会挡住输入框。插在页面里就没有这个问题。
  async function openBrief(trigger) {
    const existing = hero.querySelector('.brief-card');
    if (existing) {
      existing.remove();
      return;
    }

    trigger.disabled = true;
    const card = document.createElement('div');
    card.className = 'brief-card';
    card.textContent = '正在生成今天的灵感…';
    hero.appendChild(card);

    try {
      // 先看这次会带上什么上下文。没有上下文的话简报会退化成
      // 「通用 AI 的三个点子」，那种东西没有价值 —— 与其让用户
      // 疑惑「怎么这么泛」，不如生成前就说清楚。
      const preview = await api.briefPreview();
      if (!preview.enough_context) {
        card.classList.add('is-warn');
        card.replaceChildren();

        const note = document.createElement('p');
        note.className = 'brief-card__warn';
        note.textContent = preview.hint || '还没有足够的上下文，简报会很泛。';

        const actions = document.createElement('div');
        actions.className = 'brief-card__actions';
        const goProfile = document.createElement('button');
        goProfile.type = 'button';
        goProfile.className = 'btn btn--sm';
        goProfile.textContent = '去填风格档案';
        goProfile.addEventListener('click', () => go('account'));
        const anyway = document.createElement('button');
        anyway.type = 'button';
        anyway.className = 'btn btn--sm';
        anyway.textContent = '还是生成';
        anyway.addEventListener('click', () => { card.remove(); openBrief(trigger); });

        actions.append(goProfile, anyway);
        card.append(note, actions);
        return;
      }

      const result = await api.generateBrief();
      card.replaceChildren();

      const head = document.createElement('div');
      head.className = 'brief-card__head';
      const label = document.createElement('span');
      label.className = 'brief-card__label';
      const used = [];
      if (result.used_profile) used.push('你的风格档案');
      if ((result.used_projects ?? []).length) used.push(`项目：${result.used_projects.join('、')}`);
      label.textContent = used.length ? `参考了 ${used.join(' · ')}` : '今日灵感';
      head.appendChild(label);

      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'btn btn--sm';
      copy.textContent = '复制';
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(result.text);
          toast('已复制');
        } catch {
          toast('复制失败，可以手动选中');
        }
      });
      head.appendChild(copy);

      const body = document.createElement('div');
      body.className = 'brief-card__body';
      body.innerHTML = renderMarkdown(result.text);

      card.append(head, body);
    } catch (error) {
      card.classList.add('is-warn');
      card.textContent = `生成失败：${error.message}`;
    } finally {
      trigger.disabled = false;
    }
  }

  // 资料库的「取用」会把文件内容发过来。**追加**而不是覆盖 ——
  // 用户很可能已经在输入框里打了一半的问题。
  document.addEventListener('paopao:insert-text', (event) => {
    const text = event.detail?.text ?? '';
    if (!text) return;
    const existing = composer.getValue().replace(/\s*$/, '');
    composer.setValue(existing ? `${existing}\n\n${text}` : text);
  });

  const localVisionToggle = document.createElement('input');
  localVisionToggle.type = 'checkbox';
  localVisionToggle.checked = true;
  const localVisionLabel = document.createElement('label');
  localVisionLabel.hidden = !window.paopaoShell?.askImage;
  localVisionLabel.style.cssText = 'align-self:center;font-size:12px;margin:2px 0 6px';
  localVisionLabel.append(localVisionToggle, ' 图片优先在本机识别');
  root.append(hero, messages, localVisionLabel, composer.element);

  let controller = null;
  let streamingNode = null;
  let frameId = 0;
  let pendingRender = null;
  let pendingVoiceText = '';
  let responseInterrupted = false;
  let speechBuffer = '';
  const speechQueue = createSpeechQueue({
    onStart: () => { if (voice.active) composer.setVoice('speaking', 'AI 正在说 · 你可以直接开口打断'); },
    onIdle: () => { if (voice.active) composer.setVoice('listening', '正在听 · 停顿后自动发送 · 开口可打断'); },
    onError: toastError,
  });
  const voice = createVoiceChat({
    keepListeningWhenHidden: () => work.active,
    onStatus: (status, text) => {
      composer.setVoice(status, text);
      if (status === 'off') {
        pendingVoiceText = ''; responseInterrupted = true;
        speechQueue.cancel(); controller?.abort();
      }
    },
    onError: toastError,
    onInterrupt: () => {
      responseInterrupted = true;
      speechBuffer = '';
      speechQueue.cancel();
      controller?.abort();
      if (work.active) work.interrupt();
    },
    onText: (text) => {
      if (work.active) { work.ask(text); return; }
      pendingVoiceText = text;
      flushVoiceText();
    },
  });
  const work = createWorkMode({
    onActive: (on) => {
      composer.setWork(on);
      if (on) { responseInterrupted = true; speechBuffer = ''; speechQueue.cancel(); controller?.abort(); }
      if (!on && document.hidden && voice.active) voice.stop();
    },
    onAdvice: (data, shouldSpeak) => {
      if (shouldSpeak && !state.streaming) {
        speechQueue.cancel();
        speechQueue.enqueue(data.spoken || data.suggestion);
      }
    },
    onInterrupt: () => {
      responseInterrupted = true; speechBuffer = ''; speechQueue.cancel(); controller?.abort();
    },
    onError: toastError,
  });
  root.insertBefore(work.element, composer.element);
  function flushVoiceText() {
    if (!voice.active || state.streaming || !pendingVoiceText) return;
    const text = pendingVoiceText;
    pendingVoiceText = '';
    send(text);
  }
  async function toggleVoice() {
    if (voice.active || voice.starting) {
      pendingVoiceText = '';
      responseInterrupted = true;
      speechQueue.cancel();
      controller?.abort();
      await voice.stop();
    } else {
      speechQueue.cancel();
      await voice.start();
    }
  }
  function queueSpeech(delta, flush = false) {
    if (responseInterrupted || (!voice.active && !state.speakReplies)) return;
    speechBuffer += delta;
    // Keep Markdown intact until a sentence ends; cap long unpunctuated output.
    for (;;) {
      const boundary = speechBuffer.search(/[。！？!?；;\n]/);
      const length = boundary >= 0 ? boundary + 1 : speechBuffer.length >= 140 ? 140 : 0;
      if (!length) break;
      speechQueue.enqueue(speechBuffer.slice(0, length));
      speechBuffer = speechBuffer.slice(length);
    }
    if (flush && speechBuffer.trim()) { speechQueue.enqueue(speechBuffer); speechBuffer = ''; }
  }
  window.addEventListener('pagehide', () => speechQueue.cancel());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && voice.active && !work.active) { pendingVoiceText = ''; responseInterrupted = true; speechQueue.cancel(); controller?.abort(); }
  });
  window.addEventListener('hashchange', () => {
    pendingVoiceText = ''; responseInterrupted = true; speechQueue.cancel(); controller?.abort();
  });

  function syncEmptyState() {
    const hasMessages = state.messages.length > 0;
    hero.hidden = hasMessages;
    messages.hidden = !hasMessages;
  }

  function appendMessageNode(message) {
    const node = createMessage(message);
    messages.appendChild(node);
    return node;
  }

  function renderAll() {
    for (const node of messages.querySelectorAll('.msg')) node.remove();
    for (const message of state.messages) appendMessageNode(message);
    syncEmptyState();
    scrollToBottom(messages);
  }

  /** 流式期间把重绘压到每帧一次，避免长回复反复解析 Markdown。 */
  function scheduleStreamingRender(message, node) {
    pendingRender = { message, node };
    if (frameId) return;
    frameId = window.requestAnimationFrame(() => {
      frameId = 0;
      const job = pendingRender;
      pendingRender = null;
      if (!job) return;
      // 按消息「当前」的 streaming 状态渲染：否则已排队的旧帧可能在 done
      // 之后才执行，又把闪烁光标插回去。
      updateMessageNode(job.node, job.message, { streaming: job.message.streaming });
      scrollToBottom(messages);
    });
  }

  /** 结束流式：取消未执行的帧，并做一次最终渲染（必定不带光标）。 */
  function finishStreaming(message, node) {
    if (frameId) {
      window.cancelAnimationFrame(frameId);
      frameId = 0;
    }
    pendingRender = null;
    if (!node) return;
    updateMessageNode(node, message, { streaming: false });
  }

  let imageHistory=[],imageId=null,lastImageMessage=null;
  async function send(text,image=composer.getImage()) {
    if (work.active && !image) { if (text.trim()) work.ask(text.trim()); return; }
    if (state.streaming || !text.trim()) return;
    responseInterrupted = false;
    speechBuffer = '';
    speechQueue.cancel();

    // **图片走哪条路，取决于选中模型会不会看图。**
    //
    //   选中的是视觉模型（deepseek-flash）→ 走云端流式接口。
    //     图会一起落库、刷新后还在、能接着聊，而且 V4.1 看得比小模型准得多。
    //   否则 → 退回桌面外壳里的本地识图模型（Qwen3.5 4B）。
    //     完全离线、图不出这台电脑，代价是小模型看得粗。
    //
    // 原来的实现只有本地那条路，而且**不落库**（图片历史只存在内存里，
    // 刷新就没了），浏览器里也没有（依赖 paopaoShell）。
    // 现在两条路都保留，由用户选的模型决定走哪条 —— 这是隐私与效果的权衡，
    // 不该由代码替用户决定。
    const imageSpec = (state.meta?.models ?? []).find((m) => m.id === state.model);
    const cloudVision = Boolean(image && imageSpec?.vision && (localVisionLabel.hidden || !localVisionToggle.checked));

    const userMessage = { role: 'user', content: text };
    if(image){userMessage.images=[image.dataUrl];lastImageMessage=userMessage;if(imageId!==image.id){imageHistory=[];imageId=image.id;}}
    state.messages.push(userMessage);
    syncEmptyState();
    appendMessageNode(userMessage);

    const assistantMessage = {
      role: 'assistant',
      content: '',
      reasoning: '',
      model: image && !cloudVision ? 'Qwen3.5 4B · 本地识图' : labelForModel(state.model),
      streaming: true,
    };
    state.messages.push(assistantMessage);
    streamingNode = appendMessageNode(assistantMessage);
    scrollToBottom(messages);

    setState({ streaming: true });
    composer.setStreaming(true);
    controller = new AbortController();
    // 让桌面宠物做出「思考中」的表情。浏览器里没有 paopaoShell，
    // 可选链会静默忽略 —— 同一份前端两边都能跑。
    window.paopaoShell?.setPetState?.('thinking');

    let failed = false;
    /** 是否已经给宠物发过 done / error —— 两者只能发一个 */
    let petReacted = false;

    try {
      if(image && !cloudVision){
        // 本地识图：完全离线，图不出这台电脑
        if(!window.paopaoShell?.askImage)throw new Error('本地识图只在桌面版可用。要在这里看图，请切到 DeepSeek Flash。');
        const cancel=()=>window.paopaoShell.cancelImage?.().catch(()=>{});
        controller.signal.addEventListener('abort',cancel,{once:true});
        const result=await window.paopaoShell.askImage({image:image.base64,question:text,history:imageHistory});
        controller.signal.removeEventListener('abort',cancel);
        if(controller.signal.aborted){assistantMessage.content='_已停止识图_';throw new DOMException('Stopped','AbortError');}
        if(!result.ok)throw new Error(result.reason||'识图失败');
        assistantMessage.content=result.content;
        imageHistory.push({role:'user',content:text},{role:'assistant',content:result.content});imageHistory=imageHistory.slice(-6);
        assistantMessage.streaming=false;finishStreaming(assistantMessage,streamingNode);
        queueSpeech(result.content,true);petReacted=true;window.paopaoShell?.setPetState?.('done');
      }else for await (const event of streamChat(
        {
          message: text,
          conversation_id: state.conversationId,
          model: state.model || undefined,
          // 直评模式下换上专门的人设 —— 由后端按 mode 选提示词
          mode: state.critiqueMode ? 'critique' : 'chat',
          temperature: state.temperature,
          // 图片跟消息一起走这条流式接口 —— 会一起落库，刷新后还在。
          // 传 dataUrl（带 data:image/... 前缀），后端也容忍裸 base64。
          images: image ? [image.dataUrl] : [],
          // 由输入框上的「深度思考」开关控制。默认 false ——
          // 厂商默认开启且档位最高，不显式关掉就是每句话多花 5 倍 token。
          thinking: Boolean(state.thinking),
        },
        controller.signal
      )) {
        if (controller.signal.aborted) break;
        if (event.event === 'meta') {
          setState({ conversationId: event.conversation_id, model: event.model });
          assistantMessage.model = event.model_label ?? event.model;
        } else if (event.event === 'reasoning') {
          assistantMessage.reasoning += event.text;
          scheduleStreamingRender(assistantMessage, streamingNode);
        } else if (event.event === 'delta') {
          assistantMessage.content += event.text;
          queueSpeech(event.text);
          scheduleStreamingRender(assistantMessage, streamingNode);
        } else if (event.event === 'done') {
          if (!assistantMessage.content) queueSpeech(event.content || '');
          assistantMessage.content = event.content ?? assistantMessage.content;
          if (event.reasoning) assistantMessage.reasoning = event.reasoning;
          assistantMessage.streaming = false;
          finishStreaming(assistantMessage, streamingNode);
          petReacted = true;
          window.paopaoShell?.setPetState?.('done');

          // 念出回复。**这一行一度是缺失的** ——
          // 开关能按、状态也存了，但没有任何地方调用 speak()，
          // 表现就是「开了朗读却不出声」。
          // 原因是我用 PowerShell 的 Replace 插这行时，锚点里写了 \r\n
          // 而那个文件是 \n，替换静默失败，而语法检查照样通过。
          queueSpeech('', true);
        } else if (event.event === 'error') {
          responseInterrupted = true;
          speechQueue.cancel();
          failed = true;
          if (event.partial) assistantMessage.content = event.partial;
          assistantMessage.error = true;
          assistantMessage.streaming = false;
          assistantMessage.content =
            (assistantMessage.content ? `${assistantMessage.content}\n\n` : '') +
            `**出错了：** ${event.message}`;
          finishStreaming(assistantMessage, streamingNode);
          petReacted = true;
          window.paopaoShell?.setPetState?.('error');
          toastError(event.message);
        }
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        responseInterrupted = true;
        speechQueue.cancel();
        failed = true;
        assistantMessage.error = true;
        assistantMessage.streaming = false;
        assistantMessage.content =
          (assistantMessage.content ? `${assistantMessage.content}\n\n` : '') +
          `**出错了：** ${error.message}`;
        finishStreaming(assistantMessage, streamingNode);
        toastError(error.message);
      }
    } finally {
      const finalNode = streamingNode;
      controller = null;
      streamingNode = null;
      assistantMessage.streaming = false;
      setState({ streaming: false });
      composer.setStreaming(false);
      // done / error 的表情由各自的分支发过（那两种是一次性动画，
      // 播完会自己回到空闲）。走到这里如果还没发过，说明是被中止的。
      if (!petReacted) window.paopaoShell?.setPetState?.('idle');
      if (!failed && !assistantMessage.content) {
        assistantMessage.content = '_（模型没有返回内容）_';
      }
      finishStreaming(assistantMessage, finalNode ?? messages.querySelector('.msg:last-child'));
      document.dispatchEvent(new CustomEvent('paopao:conversations-changed'));
      scrollToBottom(messages, true);
      if (voice.active && !speechQueue.busy && !pendingVoiceText) {
        composer.setVoice('listening', '正在听 · 停顿后自动发送 · 开口可打断');
      }
      if (pendingVoiceText) queueMicrotask(flushVoiceText);
    }
  }

  return {
    element: root,
    render() {
      if(lastImageMessage&&!state.messages.includes(lastImageMessage)){composer.clearImage();lastImageMessage=null;imageHistory=[];imageId=null;}
      renderAll();
      composer.setStreaming(state.streaming);
      // 模型可能在侧边栏或设置页被改过，开关要跟着同步，不能各说各话
      // 开关状态从 state.thinking 读，不再从模型名推导
      composer.setDeepThink(Boolean(state.thinking));
      // 直评开关的状态也在这里同步
      composer.setCritique(Boolean(state.critiqueMode));
    },
    focus() {
      composer.focus();
    },
  };
}
