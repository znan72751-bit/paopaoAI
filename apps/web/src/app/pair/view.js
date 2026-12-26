/**
 * 配对页（打包成手机应用后的第一次启动）。
 *
 * 为什么需要它：浏览器里打开时，页面是后端自己托管的，同源，什么都不用配。
 * 但打包成应用后页面跑在手机上，后端在电脑上 —— 必须先知道「连哪台电脑」。
 * 没有这一屏，装上就是个连不上的空壳。
 *
 * 设计稿里没有这一屏（设计稿是照「浏览器打开」画的）。所以这里刻意做得
 * 和其它页面一致：同一套配色、同一个吉祥物、同一句话的语气。
 *
 * 交互上只要求用户做一件事：**把电脑上给的那条链接整个粘进来**。
 * pair() 会自己把地址和令牌拆开 —— 让人分两次填是没必要的折磨。
 */

import { pair, serverInfo, unpair } from '../../lib/api.js';
import { toast } from '../../lib/toast.js';

export function createPairView({ onDone }) {
  const root = document.createElement('div');
  root.className = 'pair';

  const inner = document.createElement('div');
  inner.className = 'pair__inner';

  const mark = document.createElement('img');
  mark.className = 'pair__mark';
  mark.src = 'assets/brand/mascot.svg';
  mark.alt = '';

  const title = document.createElement('h1');
  title.className = 'pair__title';
  title.textContent = '连上你的电脑';

  const desc = document.createElement('p');
  desc.className = 'pair__desc';
  desc.textContent =
    '在电脑上打开 paopaoAI，点右上角头像，找到「手机连接」，' +
    '把那条链接复制过来。手机和电脑要在同一个网络里。';

  const form = document.createElement('form');
  form.className = 'pair__form';

  const input = document.createElement('input');
  input.className = 'pair__input';
  input.type = 'url';
  input.inputMode = 'url';
  input.autocapitalize = 'off';
  input.autocorrect = 'off';
  input.spellcheck = false;
  input.placeholder = 'http://192.168.1.5:8731/?token=…';

  const submit = document.createElement('button');
  submit.className = 'pair__submit';
  submit.type = 'submit';
  submit.textContent = '连接';

  const error = document.createElement('p');
  error.className = 'pair__error';
  error.hidden = true;

  form.append(input, submit);

  // 已经配过的话给一个「换一台电脑」的出口。
  // 没有它的话，用户换了电脑只能重装应用。
  const current = serverInfo();
  const footer = document.createElement('div');
  footer.className = 'pair__footer';
  if (current?.url) {
    const now = document.createElement('p');
    now.className = 'pair__desc';
    now.textContent = `当前连的是 ${current.url}`;
    const change = document.createElement('button');
    change.type = 'button';
    change.className = 'pair__link';
    change.textContent = '换一台电脑';
    change.addEventListener('click', () => {
      unpair();
      input.value = '';
      input.focus();
      now.textContent = '已清除，请填入新电脑上的链接。';
      change.remove();
    });
    footer.append(now, change);
  }

  inner.append(mark, title, desc, form, error, footer);
  root.appendChild(inner);

  function fail(message) {
    error.textContent = message;
    error.hidden = false;
    input.classList.add('is-bad');
  }

  // 边输入边清掉错误态 —— 让用户看到「我在改了」
  input.addEventListener('input', () => {
    if (!error.hidden) {
      error.hidden = true;
      input.classList.remove('is-bad');
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    let info;
    try {
      info = pair(input.value);
    } catch (parseError) {
      fail(parseError.message);
      return;
    }

    // 连接 = 直接让 webview **导航**到后端，而不是先去 fetch 试探。
    //
    // 为什么不能先 fetch：Capacitor 把页面当作 http://localhost（安全上下文），
    // 从那里请求 http://100.x.x.x 属于**混合内容**，Chromium 默认拦截 ——
    // 表现就是 `Failed to fetch`，而网络其实是通的（同一台手机上浏览器就能开）。
    //
    // 导航过去之后，页面本身就是后端提供的，一切同源：
    // 没有跨源、没有混合内容，CSS/JS/Cookie 全都正常。
    // 连不上时 webview 会显示自己的错误页，用户按返回就能回来。
    submit.disabled = true;
    submit.textContent = '连接中…';

    const token = info.token ? `?token=${encodeURIComponent(info.token)}` : '';
    window.location.replace(`${info.url}/${token}`);
  });

  return {
    element: root,
    render() {
      if (!input.value && current?.url) input.value = current.url;
    },
    focus() {
      input.focus();
    },
  };
}
