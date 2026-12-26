/**
 * 设置页面：模型、采样参数、供应商密钥状态、接口一览。
 *
 * 密钥本身永远不会下发到前端——这里只显示「配没配」，避免把 Key 暴露在浏览器里。
 */

import { api } from '../../lib/api.js';
import { state, setTemperature, setModel } from '../../lib/store.js';
import { toast, toastError } from '../../lib/toast.js';

const ENDPOINTS = [
  ['GET', '/api/health', '服务健康状态'],
  ['GET', '/api/meta', '模型目录 + 模式 + 工具 + 配置'],
  ['GET', '/api/models', '模型列表与可用状态'],
  ['GET', '/api/memory/stats', '聊天记录统计'],
  ['POST', '/api/chat/stream', '流式对话（SSE）'],
  ['POST', '/api/chat', '非流式对话'],
  ['GET', '/api/conversations', '会话列表'],
  ['POST', '/api/conversations', '新建会话'],
  ['GET', '/api/conversations/{id}', '会话详情'],
  ['PATCH', '/api/conversations/{id}', '重命名会话'],
  ['DELETE', '/api/conversations/{id}', '删除会话'],
];

function card(title, desc) {
  const node = document.createElement('section');
  node.className = 'card';
  const heading = document.createElement('h3');
  heading.className = 'card__title';
  heading.textContent = title;
  node.appendChild(heading);
  if (desc) {
    const p = document.createElement('p');
    p.className = 'card__desc';
    p.textContent = desc;
    node.appendChild(p);
  }
  return node;
}

function kv(key, value, mono = false) {
  const row = document.createElement('div');
  row.className = 'kv';
  const k = document.createElement('span');
  k.className = 'kv__k';
  k.textContent = key;
  const v = document.createElement('span');
  v.className = mono ? 'kv__v mono' : 'kv__v';
  v.textContent = value;
  row.append(k, v);
  return row;
}

export function createSettingsView() {
  const root = document.createElement('div');
  root.className = 'panel';
  const inner = document.createElement('div');
  inner.className = 'panel__inner';
  root.appendChild(inner);

  return {
    element: root,
    async render() {
      inner.replaceChildren();

      const settings = state.meta?.settings;

      // ---------------------------------------------------- 采样参数
      const paramCard = card('采样参数', 'temperature 越高回答越随机，越低越稳定。推理模型会忽略这个参数。');

      const tempRow = document.createElement('div');
      tempRow.className = 'field';
      const label = document.createElement('span');
      label.className = 'field__label';
      label.textContent = `temperature — ${state.temperature.toFixed(1)}`;

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = '0';
      slider.max = '2';
      slider.step = '0.1';
      slider.value = String(state.temperature);
      slider.addEventListener('input', () => {
        setTemperature(slider.value);
        label.textContent = `temperature — ${state.temperature.toFixed(1)}`;
      });

      tempRow.append(label, slider);

      // 模型切换：新设计的侧边栏没有模型选择器，所以把这项能力移到设置页。
      // 否则「不被单一厂商绑定」这件事在界面上就无从验证了。
      const modelRow = document.createElement('div');
      modelRow.className = 'field';
      modelRow.style.marginBottom = '14px';

      const ml = document.createElement('span');
      ml.className = 'field__label';
      ml.textContent = '当前模型';

      const select = document.createElement('select');
      select.id = 'model-select';
      select.className = 'select';
      for (const model of state.meta?.models ?? []) {
        const option = document.createElement('option');
        option.value = model.id;
        option.textContent = model.configured
          ? `${model.label}（${model.provider_label}）`
          : `${model.label}（未配置密钥）`;
        option.disabled = !model.configured;
        select.appendChild(option);
      }
      select.value = state.model;
      select.addEventListener('change', () => {
        setModel(select.value);
        toast(`已切换到 ${select.options[select.selectedIndex].textContent}`);
      });

      modelRow.append(ml, select);

      paramCard.append(tempRow, modelRow);

      const paramHint = document.createElement('p');
      paramHint.className = 'muted small';
      paramHint.style.marginTop = '10px';
      paramHint.textContent = '模型选择会保存在浏览器里，下次打开自动沿用。';
      paramCard.appendChild(paramHint);
      inner.appendChild(paramCard);

      // ---------------------------------------------------- 供应商
      const providerCard = card(
        '模型供应商',
        'paopaoAI 不绑定任何一家模型厂商。密钥只存在后端 apps/api/.env，绝不会下发到浏览器。'
      );
      const providers = settings?.providers ?? {};
      for (const [name, item] of Object.entries(providers)) {
        const row = document.createElement('div');
        row.className = 'kv';
        const k = document.createElement('span');
        k.className = 'kv__k';
        k.textContent = name;
        const v = document.createElement('span');
        v.className = 'kv__v';
        const badge = document.createElement('span');
        badge.className = `badge ${item.configured ? 'badge--ok' : 'badge--warn'}`;
        badge.textContent = item.configured ? '已配置' : '未配置';
        v.append(badge, document.createTextNode(` ${item.base_url}`));
        row.append(k, v);
        providerCard.appendChild(row);
      }

      const setupNote = document.createElement('div');
      setupNote.className = 'note';
      setupNote.innerHTML =
        '要启用 DeepSeek：复制 <code>.env.example</code> 为 <code>apps/api/.env</code>，' +
        '填入 <code>DEEPSEEK_API_KEY=sk-…</code>，然后重启后端。';
      providerCard.appendChild(setupNote);
      inner.appendChild(providerCard);

      // ---------------------------------------------------- 服务
      const healthCard = card('服务状态');
      try {
        const health = await api.health();
        healthCard.append(
          kv('产品', `${health.product} v${health.version}`),
          kv('Slogan', health.tagline),
          kv('已运行', `${health.uptime_seconds} 秒`),
          kv('默认模型', health.default_model),
          kv('可用模型', health.configured_models.join('、') || '（无）')
        );
      } catch (error) {
        toastError(`读取服务状态失败：${error.message}`);
        healthCard.appendChild(
          Object.assign(document.createElement('p'), {
            className: 'small',
            textContent: `读取失败：${error.message}`,
          })
        );
      }
      inner.appendChild(healthCard);

      // ---------------------------------------------------- 接口
      const apiCard = card('HTTP 接口', '后端同时托管这个前端页面，所以直接访问 http://127.0.0.1:8000/docs 可以看到交互式文档。');
      for (const [method, path, desc] of ENDPOINTS) {
        const row = document.createElement('div');
        row.className = 'kv';
        const k = document.createElement('span');
        k.className = 'kv__k mono';
        k.textContent = `${method} ${path}`;
        const v = document.createElement('span');
        v.className = 'kv__v';
        v.textContent = desc;
        row.append(k, v);
        apiCard.appendChild(row);
      }
      inner.appendChild(apiCard);

      // ---------------------------------------------------- 安全
      const safeCard = card('安全提醒');
      const safe = document.createElement('ul');
      safe.className = 'steps';
      safe.innerHTML = `
        <li><code>.env</code> 已被 <code>.gitignore</code> 忽略，不要把它提交到 Git，
            也不要把 Key 贴进聊天记录或截图。</li>
        <li>Key 泄露后请立刻到 <a href="https://platform.deepseek.com/" target="_blank"
            rel="noopener noreferrer">DeepSeek 开放平台</a> 撤销并重新创建。</li>
        <li>后端默认只监听 <code>127.0.0.1</code>，同局域网的其他设备访问不到；
            如果改成 <code>0.0.0.0</code>，请自行加上鉴权。</li>
      `;
      safeCard.appendChild(safe);
      inner.appendChild(safeCard);
    },
    focus() {},
  };
}
