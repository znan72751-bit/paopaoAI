/**
 * 侧边栏：搜索、5 项主导航、最近对话、连接状态、底部品牌。
 *
 * 导航项与设计一致：主页 / 定时任务 / skill-连接器 / 资料库 / 生成图片。
 * 目前只有「主页」有真实功能，其余四项进入诚实的「规划中」页面。
 */

import { go, currentRoute } from '../lib/router.js';
import { api } from '../lib/api.js';
import { state, setState, setModel, toggleSidebar } from '../lib/store.js';
import { icon } from '../lib/icons.js';
import { toast, toastError } from '../lib/toast.js';

const NAV = [
  { id: 'home', icon: 'home', label: '主页' },
  { id: 'tasks', icon: 'bell', label: '定时任务' },
  { id: 'skills', icon: 'link', label: 'skill-连接器' },
  { id: 'library', icon: 'folder', label: '资料库' },
  { id: 'media', icon: 'media', label: '生成图片' },
];

export function createSidebar({ onSelectConversation, onRetry, onSearch, onNewChat }) {
  const nav = document.getElementById('nav');
  const list = document.getElementById('recent-list');
  const status = document.getElementById('status');
  const statusDot = document.getElementById('status-dot');
  const statusText = document.getElementById('status-text');
  const searchInput = document.getElementById('conversation-search');
  const gear = document.getElementById('gear');
  const userBtn = document.getElementById('user-btn');
  const sidebar = document.querySelector('.sidebar');

  // ------------------------------------------------------------------ 导航
  nav.replaceChildren();
  for (const item of NAV) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav__item';
    btn.dataset.route = item.id;

    const label = document.createElement('span');
    label.textContent = item.label;
    btn.append(icon(item.icon), label);

    btn.addEventListener('click', () => {
      go(item.id);
      if (window.matchMedia('(max-width: 900px)').matches) toggleSidebar(false);
    });
    nav.appendChild(btn);
  }

  gear.addEventListener('click', () => go('settings'));
  userBtn?.addEventListener('click', () => go('account'));

  // 新建对话。之前只有 startNewChat() 这个函数，没有任何地方调用它，
  // 用户根本没入口开新会话——这个按钮就是补这个洞。
  document.getElementById('new-chat')?.addEventListener('click', () => {
    onNewChat?.();
    if (window.matchMedia('(max-width: 900px)').matches) toggleSidebar(false);
  });

  document.getElementById('recent-more')
    ?.addEventListener('click', () => toast('会话筛选尚未实现'));
  searchInput.addEventListener('input', () => onSearch?.(searchInput.value.trim()));

  status.addEventListener('click', () => {
    if (status.dataset.clickable === '1') onRetry?.();
  });

  // ------------------------------------------------------------ 模型切换
  // 设计稿里没有这个控件，但「不被单一厂商绑定」是 paopaoAI 的核心主张。
  // 藏在设置页里用户找不到，所以放在状态栏和品牌行之间做一个紧凑胶囊。
  const modelWrap = document.createElement('div');
  modelWrap.className = 'sidebar__model';
  const modelSelect = document.createElement('select');
  modelSelect.className = 'model-chip';
  modelSelect.setAttribute('aria-label', '当前模型');
  modelSelect.addEventListener('change', () => {
    setModel(modelSelect.value);
    toast(`已切换到 ${modelSelect.options[modelSelect.selectedIndex].textContent}`);
  });
  modelWrap.appendChild(modelSelect);
  sidebar.querySelector('.sidebar__foot')?.before(modelWrap);

  // ------------------------------------------------------------------ 渲染
  function renderNav() {
    const active = currentRoute();
    for (const btn of nav.querySelectorAll('.nav__item')) {
      btn.classList.toggle('is-active', btn.dataset.route === active);
    }
  }

  function renderRecent() {
    const query = (state.filter ?? '').trim();
    const all = state.conversations ?? [];
    // 搜索框的过滤在这里生效——之前只写了 state.filter 却没人读，控件是死的
    const conversations = query
      ? all.filter((c) => (c.title ?? '').toLowerCase().includes(query))
      : all;

    list.replaceChildren();

    if (!conversations.length) {
      const empty = document.createElement('p');
      empty.className = 'recent-empty';
      empty.textContent = query ? `没有匹配「${query}」的对话` : '暂无更多对话内容';
      list.appendChild(empty);
      return;
    }

    for (const conversation of conversations) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'recent-item';
      if (conversation.id === state.conversationId) item.classList.add('is-active');

      const title = document.createElement('span');
      title.className = 'recent-item__title';
      title.textContent = conversation.title || '新对话';
      title.title = conversation.title || '新对话';

      // 重命名：后端一直支持，但前端之前没有入口
      const rename = document.createElement('button');
      rename.type = 'button';
      rename.className = 'recent-item__edit';
      rename.textContent = '✎';
      rename.title = '重命名';
      rename.addEventListener('click', async (event) => {
        event.stopPropagation();
        const next = window.prompt('重命名会话', conversation.title || '');
        const trimmed = (next ?? '').trim();
        if (!trimmed || trimmed === conversation.title) return;
        try {
          await api.renameConversation(conversation.id, trimmed);
          setState({
            conversations: state.conversations.map((c) =>
              c.id === conversation.id ? { ...c, title: trimmed } : c
            ),
          });
        } catch (error) {
          toastError(`重命名失败：${error.message}`);
        }
      });

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'recent-item__del';
      remove.textContent = '×';
      remove.title = '删除这个对话';
      remove.addEventListener('click', async (event) => {
        event.stopPropagation();
        if (!window.confirm(`删除「${conversation.title || '新对话'}」？此操作不可撤销。`)) return;
        try {
          await api.deleteConversation(conversation.id);
          setState({
            conversations: state.conversations.filter((c) => c.id !== conversation.id),
          });
          if (state.conversationId === conversation.id) {
            setState({ conversationId: null, messages: [] });
          }
        } catch (error) {
          toastError(`删除失败：${error.message}`);
        }
      });

      item.append(title, rename, remove);
      item.addEventListener('click', () => {
        onSelectConversation?.(conversation.id);
        if (window.matchMedia('(max-width: 900px)').matches) toggleSidebar(false);
      });
      list.appendChild(item);
    }
  }

  function renderStatus() {
    const models = state.meta?.models ?? [];
    const usable = models.filter((m) => m.configured);
    const real = usable.filter((m) => m.provider !== 'mock');

    let cls = 'is-err';
    let text = '未连接';
    let clickable = false;

    if (state.meta) {
      if (real.length) {
        cls = 'is-ok';
        text = `已连接 · ${real.length} 个模型可用`;
      } else if (usable.length) {
        cls = 'is-warn';
        text = '仅离线自检模型可用';
      } else {
        cls = 'is-err';
        text = '没有可用模型';
      }
    } else if (state.metaError) {
      cls = 'is-err';
      text = '未连接 · 点击重试';
      clickable = true;
      status.title = state.metaError;
    } else {
      cls = 'is-warn';
      text = '正在连接…';
      status.title = '';
    }

    statusDot.className = `status__dot ${cls}`;
    statusText.textContent = text;
    status.style.cursor = clickable ? 'pointer' : 'default';
    status.dataset.clickable = clickable ? '1' : '0';
  }

  function renderModel() {
    const models = state.meta?.models ?? [];
    modelSelect.replaceChildren();
    if (!models.length) {
      const opt = document.createElement('option');
      opt.textContent = '模型加载中…';
      modelSelect.appendChild(opt);
      modelSelect.disabled = true;
      return;
    }
    modelSelect.disabled = false;
    for (const m of models) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      opt.disabled = !m.configured;
      modelSelect.appendChild(opt);
    }
    modelSelect.value = state.model;
  }

  return {
    render() {
      renderNav();
      renderRecent();
      renderStatus();
      renderModel();
      sidebar.classList.toggle('is-open', state.sidebarOpen);

      // 手机上的抽屉需要一层遮罩：一是把主内容压暗，明确「现在是侧边栏」；
      // 二是给「点空白处关掉」一个可点的区域 —— 否则用户只能靠选中一个
      // 会话才能关掉它，那是个死胡同。
      const scrim = document.getElementById('scrim');
      if (scrim) {
        const mobile = window.matchMedia('(max-width: 900px)').matches;
        scrim.classList.toggle('is-on', Boolean(state.sidebarOpen) && mobile);
      }
    },
  };
}
