/**
 * 底部悬浮胶囊输入框（对应设计里 1494×115 的输入条）。
 *
 * 结构： [＋]  输入你想问的问题....  [深度思考] [发送]
 * 生成中时「发送」换成「停止」。
 */

import { icon } from '../lib/icons.js';
import { createImageAttachment } from '../lib/image-attachment.js';

/** 能作为文本读进对话的扩展名。二进制文件读进来只会是一堆乱码，所以不放行。 */
const TEXT_EXTENSIONS = [
  '.txt', '.md', '.markdown', '.json', '.csv', '.log', '.xml', '.yml', '.yaml',
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.rb', '.go', '.rs',
  '.java', '.c', '.h', '.cpp', '.cs', '.php', '.swift', '.kt', '.sh', '.ps1',
  '.sql', '.html', '.css', '.scss', '.toml', '.ini', '.conf', '.env.example',
];

/** 单个文件的大小上限。整段塞进 prompt 会直接烧钱，所以给个明确的天花板。 */
const MAX_FILE_BYTES = 256 * 1024;

export function createComposer({
  onSend,
  onStop,
  onVoice,
  onDeepThink,
  onToggleSpeak,
  onToggleCritique,
  onToggleVoice,
  onToggleWork,
  onNotice,
  // 窄屏上原来的「输入你想问的问题....」会换行挤成两行，把输入区压得很扁。
  // 换成短句：既放得下，语气也和首页的「Hi，想了解些什么呢？」一致。
  placeholder = '问点什么…',
}) {
  const wrap = document.createElement('div');
  wrap.className = 'composer';

  const pill = document.createElement('div');
  pill.className = 'composer__pill';

  // ---------------------------------------------------------------- 加号
  const plusBtn = document.createElement('button');
  plusBtn.type = 'button';
  plusBtn.className = 'composer__plus';
  plusBtn.title = '附件 / 更多';
  plusBtn.setAttribute('aria-label', '附件');
  plusBtn.setAttribute('aria-expanded', 'false');
  plusBtn.appendChild(icon('plus'));

  // ------------------------------------------------------------ 输入
  const textarea = document.createElement('textarea');
  textarea.className = 'composer__textarea';
  textarea.rows = 1;
  textarea.placeholder = placeholder;
  textarea.setAttribute('aria-label', '消息输入框');

  // ------------------------------------------------------- 深度思考开关
  // 这不是装饰：打开就切到推理模型，思考过程会在气泡里折叠展示。
  const thinkBtn = document.createElement('button');
  thinkBtn.type = 'button';
  thinkBtn.className = 'composer__think';
  thinkBtn.textContent = '深度思考';
  thinkBtn.setAttribute('aria-pressed', 'false');
  thinkBtn.title = '先思考再回答（使用推理模型）';

  const setDeepThink = (on) => {
    thinkBtn.classList.toggle('is-on', Boolean(on));
    thinkBtn.dataset.on = on ? '1' : '0';
    thinkBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  };

  /** 设置朗读开关。上层探测到没有可用声音时不要调用它。 */
  function setSpeak(on) {
    speakBtn.hidden = false;
    speakBtn.classList.toggle('is-on', Boolean(on));
    speakBtn.dataset.on = on ? '1' : '0';
    speakBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  thinkBtn.addEventListener('click', () => {
    const next = thinkBtn.dataset.on !== '1';
    setDeepThink(next);
    onDeepThink?.(next);
  });

  // ------------------------------------------------------------ 直评开关
  //
  // 通用 AI 太客气：拿作品去问，得到的常是「这个配色很有活力！」——
  // 那句话没有信息量。这个开关让它只说问题。
  const critiqueBtn = document.createElement('button');
  critiqueBtn.type = 'button';
  critiqueBtn.className = 'composer__critique';
  critiqueBtn.textContent = '直评';
  critiqueBtn.setAttribute('aria-pressed', 'false');
  critiqueBtn.title = '只说问题，不铺垫不夸奖';
  critiqueBtn.addEventListener('click', () => {
    const next = critiqueBtn.dataset.on !== '1';
    setCritique(next);
    onToggleCritique?.(next);
  });

  function setCritique(on) {
    critiqueBtn.classList.toggle('is-on', Boolean(on));
    critiqueBtn.dataset.on = on ? '1' : '0';
    critiqueBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  // ------------------------------------------------------------ 朗读开关
  //
  // 只在环境确实有可用声音时才显示。安卓 WebView 里 speechSynthesis
  // 往往存在但 getVoices() 永远是空的 —— 那种情况下给一个按钮，
  // 用户按了没反应，比不显示更糟。所以由上层探测后决定显不显示。
  const speakBtn = document.createElement('button');
  speakBtn.type = 'button';
  speakBtn.className = 'composer__speak';
  speakBtn.textContent = '朗读';
  speakBtn.setAttribute('aria-pressed', 'false');
  speakBtn.title = '把回复念出来';
  speakBtn.hidden = true;
  speakBtn.addEventListener('click', () => {
    const next = speakBtn.dataset.on !== '1';
    // 临时诊断：证明点击真的到达了处理函数
    window.paopaoShell?.log?.('朗读按钮被点击，当前状态=' + (speakBtn.dataset.on || '0') + ' → 将变为 ' + next);
    setSpeak(next);
    onToggleSpeak?.(next);
  });

  // ------------------------------------------------------------ 发送 / 停止
  // 右侧圆钮两态：空输入时显示麦克风（与设计稿一致），有字时变成发送箭头。
  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'composer__send';
  sendBtn.title = '连续语音对话';
  sendBtn.setAttribute('aria-label', '连续语音对话');
  const micIcon = icon('mic');
  const arrowIcon = icon('arrowRight');
  sendBtn.appendChild(micIcon);

  const syncSendIcon = () => {
    const hasText = textarea.value.trim().length > 0 || Boolean(attachment.get());
    sendBtn.replaceChildren(hasText ? arrowIcon : micIcon);
    sendBtn.title = hasText ? '发送' : '连续语音对话';
    sendBtn.setAttribute('aria-label', sendBtn.title);
    sendBtn.dataset.hasText = hasText ? '1' : '0';
  };

  const stopBtn = document.createElement('button');
  stopBtn.type = 'button';
  stopBtn.className = 'composer__stop';
  stopBtn.textContent = '停止';
  stopBtn.hidden = true;
  stopBtn.addEventListener('click', () => onStop?.());

  const autoGrow = () => {
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 116)}px`;
    syncSendIcon();
  };

  const submit = () => {
    if(!stopBtn.hidden)return;
    if(attachment.loading){onNotice?.('图片还在准备，请稍等。');return;}
    const image=attachment.get();
    const value = textarea.value.trim() || (image?'请描述这张图片。':'');
    if (!value) {
      // 空输入时这个按钮是语音入口
      onVoice?.();
      return;
    }
    textarea.value = '';
    autoGrow();
    onSend?.(value,image);
  };

  sendBtn.addEventListener('click', submit);

  const voiceBtn = document.createElement('button');
  voiceBtn.type = 'button';
  voiceBtn.className = 'composer__voice composer__think';
  voiceBtn.textContent = '连续语音';
  voiceBtn.setAttribute('aria-pressed', 'false');
  voiceBtn.title = '开启后持续听你说话，停顿后自动发送，开口可打断';
  voiceBtn.hidden = !window.paopaoShell?.startListening;
  voiceBtn.addEventListener('click', () => onToggleVoice?.());
  const workBtn = document.createElement('button');
  workBtn.type = 'button'; workBtn.className = 'composer__work composer__think';
  workBtn.textContent = '工作模式'; workBtn.setAttribute('aria-pressed','false');
  workBtn.hidden = !window.paopaoShell?.startWorkMode;
  workBtn.addEventListener('click', () => onToggleWork?.());

  const voiceStatus = document.createElement('div');
  voiceStatus.className = 'composer__voice-status';
  voiceStatus.setAttribute('role', 'status');
  voiceStatus.setAttribute('aria-live', 'polite');
  voiceStatus.hidden = true;
  textarea.addEventListener('input', autoGrow);
  textarea.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  });

  // ------------------------------------------------------------ 加号菜单
  // 设计里是「相机 / 图片 / 文件 / 插件」四项。
  // 「文件」现在就能真做：读一个文本文件，把内容作为围栏代码块带进对话，
  // 图片通过桌面本地模型识别；相机和插件入口仍保留未实现提示。
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = TEXT_EXTENSIONS.join(',');
  fileInput.hidden = true;
  const attachment=createImageAttachment({onChange:()=>syncSendIcon(),onNotice});
  const imageInput=document.createElement('input');imageInput.type='file';imageInput.accept='image/png,image/jpeg,image/webp';imageInput.hidden=true;
  imageInput.addEventListener('change',()=>{const file=imageInput.files?.[0];if(file)void attachment.add(file);imageInput.value='';});
  textarea.addEventListener('paste',event=>{const file=[...(event.clipboardData?.files||[])].find(f=>f.type.startsWith('image/'));if(file){event.preventDefault();void attachment.add(file);}});
  wrap.addEventListener('dragover',event=>{if([...event.dataTransfer.types].includes('Files'))event.preventDefault();});
  wrap.addEventListener('drop',event=>{const file=[...(event.dataTransfer?.files||[])].find(f=>f.type.startsWith('image/'));if(file){event.preventDefault();void attachment.add(file);}});

  function insertFile(file) {
    if (file.size > MAX_FILE_BYTES) {
      onNotice?.(
        `「${file.name}」有 ${Math.round(file.size / 1024)} KB，超过 ${MAX_FILE_BYTES / 1024} KB 上限。` +
          '整段塞进对话会消耗大量额度，建议先截取需要的部分。'
      );
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => onNotice?.(`读取「${file.name}」失败。`);
    reader.onload = () => {
      const text = String(reader.result ?? '');
      const lang = (file.name.split('.').pop() ?? '').toLowerCase();
      const block = `\`\`\`${lang} title="${file.name}"\n${text.replace(/\s+$/, '')}\n\`\`\``;
      textarea.value = textarea.value.trim()
        ? `${textarea.value.trim()}\n\n${block}\n\n`
        : `${block}\n\n`;
      autoGrow();
      textarea.focus();
      onNotice?.(`已把「${file.name}」的内容放入输入框，可以补充你的问题后发送。`);
    };
    reader.readAsText(file);
  }

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) insertFile(file);
    fileInput.value = '';
  });

  const MENU_ITEMS = [
    { icon: 'media', label: '图片', note: '本地识图：支持选择、粘贴或拖入图片', ready: Boolean(window.paopaoShell?.askImage) },
    { icon: 'bell', label: '相机', note: '拍照提问 —— 需要图像理解能力，尚未实现', ready: false },
    { icon: 'folder', label: '文件', note: '把文本文件的内容带进对话', ready: true },
    { icon: 'link', label: '插件', note: '连接外部服务 —— 插件系统尚未实现', ready: false },
  ];

  const menu = document.createElement('div');
  menu.className = 'composer__menu';
  menu.hidden = true;
  menu.setAttribute('role', 'menu');

  for (const item of MENU_ITEMS) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'composer__menu-item';
    row.setAttribute('role', 'menuitem');
    if (!item.ready) row.classList.add('is-todo');

    const ic = document.createElement('span');
    ic.className = 'composer__menu-icon';
    ic.appendChild(icon(item.icon));

    const body = document.createElement('span');
    body.className = 'composer__menu-body';
    const label = document.createElement('span');
    label.className = 'composer__menu-label';
    label.textContent = item.label;
    const note = document.createElement('span');
    note.className = 'composer__menu-note';
    note.textContent = item.note;
    body.append(label, note);

    row.append(ic, body);
    row.addEventListener('click', () => {
      closeMenu();
      if (item.ready) (item.label==='图片'?imageInput:fileInput).click();
      else onNotice?.(`${item.label}：${item.note}`);
    });
    menu.appendChild(row);
  }

  function openMenu() {
    menu.hidden = false;
    plusBtn.setAttribute('aria-expanded', 'true');
    plusBtn.classList.add('is-open');
    document.addEventListener('pointerdown', onOutside, true);
  }

  function closeMenu() {
    menu.hidden = true;
    plusBtn.setAttribute('aria-expanded', 'false');
    plusBtn.classList.remove('is-open');
    document.removeEventListener('pointerdown', onOutside, true);
  }

  function onOutside(event) {
    if (!menu.contains(event.target) && !plusBtn.contains(event.target)) closeMenu();
  }

  plusBtn.addEventListener('click', () => {
    if (menu.hidden) openMenu();
    else closeMenu();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) closeMenu();
  });

  syncSendIcon();
  setDeepThink(false);
  pill.append(plusBtn, textarea, critiqueBtn, thinkBtn, speakBtn, voiceBtn, workBtn, stopBtn, sendBtn);

  const hint = document.createElement('div');
  hint.className = 'composer__hint';
  hint.textContent = 'Enter 发送 · Shift + Enter 换行';

  wrap.append(voiceStatus,attachment.element,pill,menu,fileInput,imageInput,hint);

  return {
    element: wrap,
    getImage:attachment.get,
    clearImage:attachment.clear,
    focus: () => textarea.focus(),
    setStreaming(streaming) {
      sendBtn.hidden = streaming;
      stopBtn.hidden = !streaming;
      textarea.placeholder = streaming ? 'paopaoAI 正在回复…' : placeholder;
    },
    /** 外部（切换模型、恢复会话）改变模型时，开关要跟着同步 */
    setDeepThink,
    setCritique,
    setSpeak,
    setWork(on) {
      workBtn.classList.toggle('is-on',on);
      workBtn.setAttribute('aria-pressed', String(on));
      workBtn.textContent = on ? '工作中' : '工作模式';
    },
    setVoice(status, text) {
      const on = status !== 'off';
      voiceBtn.classList.toggle('is-on', on);
      voiceBtn.setAttribute('aria-pressed', String(on));
      voiceBtn.textContent = on ? '结束通话' : '连续语音';
      voiceStatus.hidden = !on;
      voiceStatus.textContent = text;
      voiceStatus.dataset.status = status;
    },
    closeMenu,
    setValue(value) {
      textarea.value = value;
      autoGrow();
      textarea.focus();
    },
    getValue: () => textarea.value,
  };
}
