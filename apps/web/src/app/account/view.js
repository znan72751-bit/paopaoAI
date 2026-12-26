/**
 * 本机概览（右上角头像点进来的那一页）。
 *
 * 为什么不叫「账户中心」：这是个纯本地应用，没有账号系统 ——
 * 没有登录、没有云端账户。按字面做「账户中心」只能是空的。
 *
 * 这一页解决的是一个真实缺口：**你在按 token 付费，但界面上看不到花了多少。**
 * 加上刚发现的「厂商默认开启思考模式」那件事（实测差 5.7 倍 token），
 * 没有用量视图等于闭着眼睛花钱。
 */

import { api } from '../../lib/api.js';
import { icon } from '../../lib/icons.js';
import { estimateCost, formatMoney, formatTokens, isPeak } from '../../lib/pricing.js';
import { state } from '../../lib/store.js';
import { toast, toastError } from '../../lib/toast.js';

function formatBytes(bytes) {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  } catch {
    return iso;
  }
}

export function createAccountView() {
  const root = document.createElement('div');
  root.className = 'panel';

  const inner = document.createElement('div');
  inner.className = 'panel__inner';

  const title = document.createElement('h2');
  title.className = 'page-title';
  title.textContent = '本机概览';

  const desc = document.createElement('p');
  desc.className = 'lib__desc';
  desc.textContent = '用量、数据和本机信息。全部存在这台电脑上，不上传任何地方。';

  const body = document.createElement('div');
  body.className = 'acct';

  inner.append(title, desc, body);
  root.appendChild(inner);

  /** 造一个区块 */
  function section(heading, hint) {
    const box = document.createElement('section');
    box.className = 'acct__section';
    const h = document.createElement('h3');
    h.className = 'acct__heading';
    h.textContent = heading;
    box.appendChild(h);
    if (hint) {
      const p = document.createElement('p');
      p.className = 'acct__hint';
      p.textContent = hint;
      box.appendChild(p);
    }
    return box;
  }

  function rows(list) {
    const grid = document.createElement('div');
    grid.className = 'acct__rows';
    for (const [label, value] of list) {
      const row = document.createElement('div');
      row.className = 'acct__row';
      const l = document.createElement('span');
      l.className = 'acct__label';
      l.textContent = label;
      const v = document.createElement('span');
      v.className = 'acct__value';
      v.textContent = value;
      row.append(l, v);
      grid.appendChild(row);
    }
    return grid;
  }

  /**
   * 渲染代次。
   *
   * render() 是异步的（要等 /api/usage、/api/memory/stats、/api/lan 三个接口）。
   * 如果它在还没跑完时又被调用一次，两次执行会交错：后一次开头的
   * body.replaceChildren() 清掉的是「前一次已经放进去的那部分」，
   * 而前一次还在 await 里，醒来后继续往上追加 —— 结果就是区块出现两遍。
   *
   * 所以每次进入 render 领一个号，await 回来后发现号变了就整个作废。
   */
  let renderGeneration = 0;

  async function render() {
    const generation = ++renderGeneration;
    body.replaceChildren();

    /** await 之后调用：这一轮还算数吗 */
    const alive = () => generation === renderGeneration;

    let usage = null;
    let stats = null;
    try {
      usage = await api.usage();
    } catch (error) {
      toastError(`读取用量失败：${error.message}`);
    }
    if (!alive()) return;
    try {
      stats = await api.memoryStats();
    } catch {
      /* 用量已经能显示，统计失败不致命 */
    }
    if (!alive()) return;

    // ------------------------------------------------------------ 用量
    const usageBox = section(
      '用量',
      '按峰时价估算，是花费的上限。大部分时段是谷时，价格为一半。'
    );
    if (usage) {
      const { usd, cny, breakdown } = estimateCost(usage.by_model);
      const peak = isPeak();

      usageBox.appendChild(
        rows([
          ['对话轮次', `${usage.turns ?? 0} 轮`],
          ['输入 tokens', formatTokens(usage.prompt_tokens)],
          ['输出 tokens', formatTokens(usage.completion_tokens)],
          ['合计 tokens', formatTokens(usage.total_tokens)],
          ['预估花费（上限）', formatMoney(usd, cny)],
          ['当前时段', peak ? '峰时（按峰时价）' : '谷时（实际约为估算的一半）'],
        ])
      );

      if (breakdown.length) {
        const list = document.createElement('div');
        list.className = 'acct__models';
        for (const item of breakdown) {
          const row = document.createElement('div');
          row.className = 'acct__model';
          row.innerHTML =
            `<span class="acct__model-name"></span>` +
            `<span class="acct__model-tokens"></span>` +
            `<span class="acct__model-cost"></span>`;
          row.querySelector('.acct__model-name').textContent = item.model;
          row.querySelector('.acct__model-tokens').textContent =
            `${formatTokens(item.prompt)} 入 / ${formatTokens(item.completion)} 出`;
          row.querySelector('.acct__model-cost').textContent = item.known
            ? `$${item.usd < 0.01 ? item.usd.toFixed(4) : item.usd.toFixed(2)}`
            : '价格未知';
          list.appendChild(row);
        }
        usageBox.appendChild(list);
      }

      if (usage.messages_with_usage < (usage.by_model ?? []).reduce((n, m) => n + m.messages, 0)) {
        const note = document.createElement('p');
        note.className = 'acct__note';
        note.textContent =
          '部分历史回复没有用量数据 —— 这个功能是后加的，早先的回复没有记录 token。';
        usageBox.appendChild(note);
      }
    } else {
      usageBox.appendChild(rows([['状态', '读取失败']]));
    }
    body.appendChild(usageBox);

    // ------------------------------------------------------------ 花费提醒
    const tip = section('省钱提示');
    const tipText = document.createElement('p');
    tipText.className = 'acct__note';
    tipText.textContent =
      '「深度思考」默认是关闭的：模型厂商默认开启思考模式且档位最高，而思考过程按输出 ' +
      'token 计费。实测同一个问题，关掉输出 24 tokens，开着（最低档）输出 137 tokens，' +
      '差 5.7 倍。需要更强的推理时再打开。';
    tip.appendChild(tipText);
    body.appendChild(tip);

    // ------------------------------------------------------------ 数据
    const dataBox = section('数据');
    dataBox.appendChild(
      rows([
        ['对话', `${stats?.conversations ?? '—'} 个`],
        ['消息', `${stats?.messages ?? '—'} 条`],
        ['首次使用', formatDate(stats?.first_message_at)],
        ['最近使用', formatDate(stats?.last_message_at)],
      ])
    );

    const actions = document.createElement('div');
    actions.className = 'lib__actions acct__actions';

    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'btn';
    exportBtn.textContent = '导出所有对话';
    exportBtn.title = '导出成 JSON 文件，可以当备份';
    exportBtn.addEventListener('click', async () => {
      exportBtn.disabled = true;
      exportBtn.textContent = '导出中…';
      try {
        const { conversations } = await api.listConversations();
        const full = [];
        for (const item of conversations) {
          const detail = await api.getConversation(item.id);
          full.push(detail);
        }
        const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), conversations: full }, null, 2)], {
          type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `paopaoAI-对话备份-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        toast(`已导出 ${full.length} 个对话`);
      } catch (error) {
        toastError(`导出失败：${error.message}`);
      } finally {
        exportBtn.disabled = false;
        exportBtn.textContent = '导出所有对话';
      }
    });

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'btn';
    refreshBtn.textContent = '刷新';
    refreshBtn.addEventListener('click', () => render());

    actions.append(exportBtn, refreshBtn);
    dataBox.appendChild(actions);
    body.appendChild(dataBox);

    // ------------------------------------------------------------ 我的风格档案
    //
    // 这是「通用 AI 给不了」的第一件事：它每次都要你重新解释你是谁，
    // 而这里写一次就够了 —— 而且只存在你自己电脑上。
    const profileBox = section(
      '我的风格档案',
      '写一次，之后每次对话它都会知道。只存在这台电脑上，不上传。'
    );
    try {
      const data = await api.getProfile();
      if (!alive()) return;
      const form = document.createElement('div');
      form.className = 'acct__profile';

      const inputs = {};
      const hints = {
        identity: '你是谁、在做什么。例：数媒专业学生，做文创产品和品牌设计',
        style: '你的审美取向。例：偏国潮、手作感，不喜欢科技蓝紫渐变',
        palette: '常用配色。例：朱红 #C8102E / 藏青 #1B3A6B / 米白 #F5F1E8',
        avoid: '最容易被 AI 忽略、但对你最重要的一栏。例：不要 AI 味的紫色渐变；不要 emoji 堆砌；不要客服腔',
        extra: '其它要它记住的。例：常常需要中英双语',
      };

      for (const key of data.fields ?? []) {
        const field = document.createElement('label');
        field.className = 'acct__field';

        const label = document.createElement('span');
        label.className = 'acct__field-label';
        label.textContent = data.labels?.[key] ?? key;

        const input = document.createElement('textarea');
        input.className = 'acct__field-input';
        input.rows = key === 'avoid' ? 3 : 2;
        input.placeholder = hints[key] ?? '';
        input.value = data.profile?.[key] ?? '';
        // 边输边清掉「已保存」的提示 —— 让用户知道有未保存的改动
        input.addEventListener('input', () => { saved.hidden = true; });

        inputs[key] = input;
        field.append(label, input);
        form.appendChild(field);
      }

      const actions = document.createElement('div');
      actions.className = 'lib__actions acct__actions';

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn';
      saveBtn.textContent = '保存档案';

      const saved = document.createElement('span');
      saved.className = 'acct__saved';
      saved.hidden = true;
      saved.textContent = '已保存，下次对话就会用上';

      saveBtn.addEventListener('click', async () => {
        saveBtn.disabled = true;
        saveBtn.textContent = '保存中…';
        try {
          const payload = {};
          for (const [key, input] of Object.entries(inputs)) payload[key] = input.value;
          await api.saveProfile(payload);
          saved.hidden = false;
          toast('风格档案已保存');
        } catch (error) {
          toastError(`保存失败：${error.message}`);
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = '保存档案';
        }
      });

      actions.append(saveBtn, saved);
      form.appendChild(actions);

      // 空档案时给一句引导 —— 一个空表单最劝退
      if (data.is_empty) {
        const empty = document.createElement('p');
        empty.className = 'acct__note';
        empty.textContent =
          '还没有填。建议至少填「我是谁」和「别这么干」两栏 —— ' +
          '后者是最容易被通用 AI 忽略、但对结果影响最大的。';
        form.insertBefore(empty, form.firstChild);
      }

      profileBox.appendChild(form);

      const pathNote = document.createElement('p');
      pathNote.className = 'acct__note';
      pathNote.textContent = `档案文件：${data.path ?? '—'}（可以直接打开看或备份）`;
      profileBox.appendChild(pathNote);
    } catch (error) {
      profileBox.appendChild(rows([['状态', `读取失败：${error.message}`]]));
    }
    body.appendChild(profileBox);

    // ------------------------------------------------------------ 手机连接
    //
    // 为什么要有这一块：手机要连电脑上的后端，就得知道「连哪个地址」和
    // 「配对口令是什么」。这个信息只在电脑本机可见 —— 局域网能读到的话，
    // 令牌就白设了（后端为此专门做了 403）。
    const phoneBox = section(
      '手机连接',
      '手机和电脑必须在同一个网络里。把下面的链接发到手机上打开即可。'
    );
    try {
      const pairing = await api.lanPairing();
      if (!alive()) return;
      if (!pairing.addresses?.length) {
        phoneBox.appendChild(
          rows([['状态', '没有找到可用的局域网地址 —— 检查一下网络连接']])
        );
      } else {
        for (const url of pairing.urls) {
          const row = document.createElement('div');
          row.className = 'acct__pair';

          const text = document.createElement('code');
          text.className = 'acct__pair-url';
          text.textContent = url;

          const copy = document.createElement('button');
          copy.type = 'button';
          copy.className = 'btn btn--sm';
          copy.textContent = '复制';
          copy.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(url);
              toast('链接已复制，发到手机上打开');
            } catch {
              // 剪贴板可能被拒（非 HTTPS 等），退回到「选中让用户自己复制」
              const range = document.createRange();
              range.selectNodeContents(text);
              const selection = window.getSelection();
              selection.removeAllRanges();
              selection.addRange(range);
              toast('已选中，按 Ctrl+C 复制');
            }
          });

          row.append(text, copy);
          phoneBox.appendChild(row);
        }

        // 二维码。手机相机扫一下就配好了，不用手打那一长串令牌。
        //
        // 用 <img> 指向后端的 SVG 接口：这个请求来自本机，所以不需要带令牌。
        // 后端那边仍然显式只对本机开放 —— 二维码里就是令牌。
        const qrWrap = document.createElement('div');
        qrWrap.className = 'acct__qr';
        const qr = document.createElement('img');
        qr.className = 'acct__qr-img';
        qr.alt = '手机配对二维码';
        qr.src = '/api/lan/qr.svg';
        qr.addEventListener('error', () => {
          // 生成不了（比如打包运行时漏装 segno）不该留一个破图 ——
          // 换成一句可读的说明，文字链接仍然可用。
          qrWrap.replaceChildren(
            Object.assign(document.createElement('p'), {
              className: 'acct__note',
              textContent: '二维码生成失败，直接用上面的链接即可。',
            })
          );
        });
        const qrHint = document.createElement('p');
        qrHint.className = 'acct__note';
        qrHint.textContent = '用手机相机扫这个码，或直接复制上面的链接。';
        qrWrap.append(qr, qrHint);
        phoneBox.appendChild(qrWrap);

        const tip = document.createElement('p');
        tip.className = 'acct__note';
        tip.textContent =
          '如果某个地址连不上，换另一个试 —— 这台电脑有多张网卡时，' +
          '手机能通的通常只有和它同一张网络的那张。另外 Windows 防火墙' +
          '可能会拦入站连接，第一次连不上时注意有没有弹窗要放行。';
        phoneBox.appendChild(tip);
      }
    } catch (error) {
      phoneBox.appendChild(rows([['状态', `读取失败：${error.message}`]]));
    }
    body.appendChild(phoneBox);

    // ------------------------------------------------------------ 本机
    const machineBox = section('本机');
    const models = (state.meta?.models ?? []).filter((m) => m.configured);
    machineBox.appendChild(
      rows([
        ['可用模型', models.length ? models.map((m) => m.label).join('、') : '（无）'],
        ['默认模型', state.meta?.default_model ?? '—'],
        ['数据库', usage?.database ?? stats?.database ?? '—'],
        ['配置文件', usage?.config_path ?? '—'],
      ])
    );
    const pathHint = document.createElement('p');
    pathHint.className = 'acct__note';
    pathHint.textContent = '点路径可以把所在文件夹打开 —— 备份或迁移时用得上。';
    machineBox.appendChild(pathHint);

    const openRow = document.createElement('div');
    openRow.className = 'lib__actions acct__actions';
    for (const [label, value] of [
      ['打开数据库所在目录', usage?.database ?? stats?.database],
      ['打开配置所在目录', usage?.config_path],
    ]) {
      if (!value) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn--sm';
      btn.textContent = label;
      btn.addEventListener('click', () => {
        const dir = String(value).replace(/[\\/][^\\/]*$/, '');
        window.open(`file:///${dir.replace(/\\/g, '/')}`, '_blank');
      });
      openRow.appendChild(btn);
    }
    if (openRow.children.length) machineBox.appendChild(openRow);
    body.appendChild(machineBox);
  }

  return {
    element: root,
    render,
    focus() {},
  };
}
