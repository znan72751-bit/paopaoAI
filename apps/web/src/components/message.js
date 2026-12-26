/** 单条消息气泡。 */

import { renderMarkdown } from '../lib/markdown.js';

const AVATAR_MASCOT = 'assets/brand/logo-mark.svg';
const REASONING_HTML = '<summary></summary><div class="reasoning__body"></div>';

/**
 * 把消息内容渲染进气泡。
 *
 * 刻意**复用**已有子节点而不是整块重写 innerHTML，原因有二：
 *   1. 整块重写会把用户手动展开/收起思考过程的状态冲掉；
 *   2. 流式期间每帧重写整块内容，长思考文本会被反复解析。
 *
 * @param {HTMLElement} bubble
 * @param {{content?: string, reasoning?: string}} message
 * @param {{streaming?: boolean}} options
 */
function renderInto(bubble, message, { streaming = false } = {}) {
  let pictures=bubble.querySelector('.msg__images');
  if(message.images?.length&&!pictures){
    pictures=document.createElement('div');pictures.className='msg__images';
    for(const source of message.images){
      // **不能只认 jpeg。** 这条正则原来写死成 data:image/jpeg，
      // 结果 PNG 全被过滤掉、图片不显示 —— 而截图默认就是 PNG，
      // 设计师用得最多的恰恰是它。现在接受任意 image 子类型。
      if(typeof source!=='string'||!/^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+=*$/i.test(source))continue;
      const img=document.createElement('img');img.src=source;img.alt='本次上传的图片';img.style.cssText='display:block;max-width:100%;max-height:280px;object-fit:contain;border-radius:10px;margin-bottom:10px';pictures.append(img);
    }
    // 全被过滤掉时不要把空容器插进去（会多出一块空白）
    if(pictures.childElementCount)bubble.prepend(pictures);
  }
  // ---------------------------------------------------------- 思考过程
  let details = bubble.querySelector('details.reasoning');
  if (message.reasoning) {
    if (!details) {
      details = document.createElement('details');
      details.className = 'reasoning';
      details.innerHTML = REASONING_HTML;
      // 用 click 而不是 toggle 事件：程序化设置 open 也会触发 toggle，
      // 会把「自动展开/收起」误判成用户手动操作。click 只可能来自用户。
      details.querySelector('summary').addEventListener('click', () => {
        details.dataset.userToggled = '1';
      });
      bubble.prepend(details);
    }
    details.querySelector('summary').textContent = streaming
      ? '正在深度思考…'
      : '深度思考过程';
    details.querySelector('.reasoning__body').innerHTML = renderMarkdown(message.reasoning);
    // 用户没动过就跟随流式状态；动过就尊重用户的选择
    if (details.dataset.userToggled !== '1') {
      details.open = streaming;
    }
  } else if (details) {
    details.remove();
  }

  // ---------------------------------------------------------------- 正文
  let content = bubble.querySelector('.msg__content');
  if (message.content) {
    if (!content) {
      content = document.createElement('div');
      content.className = 'msg__content';
      bubble.appendChild(content);
    }
    content.innerHTML = renderMarkdown(message.content);
  } else if (content) {
    content.remove();
  }

  // ------------------------------------------------- 思考中指示 / 闪烁光标
  let indicator = bubble.querySelector('.msg__indicator');
  const wantThinking = streaming && !message.content && !message.reasoning;
  const wantCursor = streaming && Boolean(message.content);

  if (wantThinking && (!indicator || !indicator.classList.contains('thinking'))) {
    indicator?.remove();
    indicator = document.createElement('span');
    indicator.className = 'msg__indicator thinking';
    indicator.innerHTML = '<span></span><span></span><span></span>';
    bubble.appendChild(indicator);
  } else if (wantCursor && (!indicator || !indicator.classList.contains('cursor'))) {
    indicator?.remove();
    indicator = document.createElement('span');
    indicator.className = 'msg__indicator cursor';
    bubble.appendChild(indicator);
  } else if (!wantThinking && !wantCursor && indicator) {
    indicator.remove();
  }
}

/**
 * @param {{role: 'user'|'assistant', content: string, reasoning?: string,
 *          model?: string, error?: boolean, streaming?: boolean}} message
 * @returns {HTMLElement}
 */
export function createMessage(message) {
  const isUser = message.role === 'user';

  const row = document.createElement('article');
  row.className = `msg msg--${isUser ? 'user' : 'assistant'}${
    message.error ? ' msg--error' : ''
  }`;

  const avatar = document.createElement('div');
  avatar.className = 'msg__avatar';
  if (isUser) {
    avatar.textContent = '🙋';
  } else {
    const img = document.createElement('img');
    img.src = AVATAR_MASCOT;
    img.alt = 'paopaoAI';
    avatar.appendChild(img);
  }

  const body = document.createElement('div');
  body.className = 'msg__body';

  const meta = document.createElement('div');
  meta.className = 'msg__meta';
  const who = document.createElement('span');
  who.textContent = isUser ? '你' : 'paopaoAI';
  meta.appendChild(who);

  if (!isUser && message.model) {
    const tag = document.createElement('span');
    tag.className = 'badge badge--soft';
    tag.textContent = message.model;
    meta.appendChild(tag);
  }

  const bubble = document.createElement('div');
  bubble.className = 'msg__bubble';
  renderInto(bubble, message, { streaming: Boolean(message.streaming) });

  body.append(meta, bubble);
  row.append(avatar, body);
  return row;
}

/** 流式过程中只更新气泡内容，避免整条消息重绘。 */
export function updateMessageNode(node, message, { streaming = true } = {}) {
  const bubble = node?.querySelector?.('.msg__bubble');
  if (!bubble) return;
  renderInto(bubble, message, { streaming });
}
