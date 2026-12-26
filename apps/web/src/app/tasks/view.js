/**
 * 定时任务（对应设计 IA 里的「定时任务」）。
 *
 * 任务 = 一段提示词 + 一个间隔，到点自动跑一次，结果存在任务自己身上。
 *
 * **边界写在界面上，不藏在文档里**：只在 paopaoAI 运行期间触发。
 * 关掉应用它就停了 —— 真正的系统级定时需要装常驻服务，那会让「卸载干净」
 * 变困难，也会在用户不知情时消耗额度。这一版不做，并且明确说出来。
 */

import { api } from '../../lib/api.js';
import { icon } from '../../lib/icons.js';
import { toast, toastError } from '../../lib/toast.js';

const INTERVAL_PRESETS = [
  { minutes: 5, label: '每 5 分钟' },
  { minutes: 30, label: '每 30 分钟' },
  { minutes: 60, label: '每小时' },
  { minutes: 60 * 6, label: '每 6 小时' },
  { minutes: 60 * 24, label: '每天' },
];

function formatInterval(minutes) {
  const preset = INTERVAL_PRESETS.find((p) => p.minutes === minutes);
  if (preset) return preset.label;
  if (minutes < 60) return `每 ${minutes} 分钟`;
  if (minutes % 60 === 0) return `每 ${minutes / 60} 小时`;
  return `每 ${minutes} 分钟`;
}

function formatTime(iso) {
  if (!iso) return '还没跑过';
  try {
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return iso;
  }
}

export function createTasksView() {
  const root = document.createElement('div');
  root.className = 'panel';

  const inner = document.createElement('div');
  inner.className = 'panel__inner';

  // ---------------------------------------------------------------- 头部
  const title = document.createElement('h2');
  title.className = 'page-title';
  title.textContent = '定时任务';

  const desc = document.createElement('p');
  desc.className = 'lib__desc';
  desc.textContent = '给一段提示词设个间隔，到点自动跑一次，结果留在这里。';

  // 这个边界必须显眼 —— 用户以为它在后台一直跑，就会错过结果
  const boundary = document.createElement('div');
  boundary.className = 'note note--warn';
  boundary.textContent =
    '只在 paopaoAI 运行期间触发。关掉应用它就停了 —— ' +
    '要做到关了也跑需要装系统服务，这一版不做。';

  // ---------------------------------------------------------------- 新建
  const form = document.createElement('div');
  form.className = 'task-form';

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'input task-form__name';
  nameInput.placeholder = '任务名（可留空）';
  nameInput.maxLength = 120;

  const promptInput = document.createElement('textarea');
  promptInput.className = 'input task-form__prompt';
  promptInput.rows = 2;
  promptInput.placeholder = '每次跑什么，例如：用三句话总结今天的 AI 圈新闻';
  promptInput.maxLength = 4000;

  const intervalSelect = document.createElement('select');
  intervalSelect.className = 'select task-form__interval';
  for (const preset of INTERVAL_PRESETS) {
    const opt = document.createElement('option');
    opt.value = String(preset.minutes);
    opt.textContent = preset.label;
    intervalSelect.appendChild(opt);
  }
  intervalSelect.value = '60';

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'btn btn--primary';
  const addIcon = document.createElement('span');
  addIcon.className = 'icon';
  addIcon.appendChild(icon('plus'));
  const addLabel = document.createElement('span');
  addLabel.textContent = '新建任务';
  addBtn.append(addIcon, addLabel);

  const row = document.createElement('div');
  row.className = 'task-form__row';
  row.append(intervalSelect, addBtn);

  form.append(nameInput, promptInput, row);

  // ---------------------------------------------------------------- 列表
  const list = document.createElement('div');
  list.className = 'lib__list';

  const empty = document.createElement('div');
  empty.className = 'lib__empty';
  empty.innerHTML =
    '<p>还没有定时任务。</p>' +
    '<p class="lib__empty-hint">在上面写一段提示词，选个间隔，就能建一个。</p>';

  const schedulerInfo = document.createElement('div');
  schedulerInfo.className = 'task-scheduler-info';

  inner.append(title, desc, boundary, form, schedulerInfo, list);
  root.appendChild(inner);

  let busy = false;

  // ---------------------------------------------------------------- 渲染
  function renderTasks(tasks) {
    list.replaceChildren();
    if (!tasks.length) {
      list.appendChild(empty);
      return;
    }
    for (const task of tasks) {
      const card = document.createElement('div');
      card.className = 'lib-item task-item';
      if (!task.enabled) card.classList.add('is-off');

      const ic = document.createElement('span');
      ic.className = 'icon lib-item__icon';
      ic.appendChild(icon('bell'));

      const body = document.createElement('div');
      body.className = 'lib-item__body';

      const nameEl = document.createElement('div');
      nameEl.className = 'lib-item__name';
      nameEl.textContent = task.name;

      const metaEl = document.createElement('div');
      metaEl.className = 'lib-item__meta';
      metaEl.textContent =
        `${formatInterval(task.interval_minutes)} · 上次 ${formatTime(task.last_run_at)}` +
        ` · 共跑过 ${task.run_count} 次` +
        (task.enabled ? '' : ' · 已停用');

      const prompt = document.createElement('div');
      prompt.className = 'task-item__prompt';
      prompt.textContent = task.prompt;

      body.append(nameEl, metaEl, prompt);

      if (task.last_error) {
        const err = document.createElement('div');
        err.className = 'task-item__error';
        err.textContent = `上次出错：${task.last_error}`;
        body.appendChild(err);
      } else if (task.result_preview) {
        const res = document.createElement('div');
        res.className = 'task-item__result';
        res.textContent = task.result_preview.split('\n').slice(0, 2).join(' ').slice(0, 160);
        body.appendChild(res);
      }

      const tools = document.createElement('div');
      tools.className = 'lib-item__tools task-item__tools';

      const runBtn = document.createElement('button');
      runBtn.type = 'button';
      runBtn.className = 'btn btn--sm';
      runBtn.textContent = '跑一次';
      runBtn.title = '立刻执行一次。会真实调用模型，可能消耗额度。';
      runBtn.addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        runBtn.disabled = true;
        runBtn.textContent = '跑着…';
        try {
          const result = await api.runTask(task.id);
          if (result.ok) toast(`「${task.name}」完成`);
          else toastError(`「${task.name}」失败：${result.error}`);
          await load();
        } catch (error) {
          toastError(`执行失败：${error.message}`);
        } finally {
          busy = false;
        }
      });

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn btn--sm';
      toggleBtn.textContent = task.enabled ? '停用' : '启用';
      toggleBtn.addEventListener('click', async () => {
        try {
          await api.toggleTask(task.id, !task.enabled);
          await load();
        } catch (error) {
          toastError(`操作失败：${error.message}`);
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn--sm btn--danger';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', async () => {
        if (!window.confirm(`删除「${task.name}」？此操作不可撤销。`)) return;
        try {
          await api.deleteTask(task.id);
          await load();
          toast('已删除');
        } catch (error) {
          toastError(`删除失败：${error.message}`);
        }
      });

      tools.append(runBtn, toggleBtn, delBtn);
      card.append(ic, body, tools);
      list.appendChild(card);
    }
  }

  async function load() {
    try {
      const { tasks, scheduler } = await api.listTasks();
      renderTasks(tasks);
      schedulerInfo.textContent = scheduler?.running
        ? `调度器在运行，每 ${scheduler.check_interval_seconds} 秒检查一次到点的任务。`
        : '调度器没在运行。';
    } catch (error) {
      renderTasks([]);
      schedulerInfo.textContent = '';
      toastError(`读取任务失败：${error.message}`);
    }
  }

  addBtn.addEventListener('click', async () => {
    const prompt = promptInput.value.trim();
    if (!prompt) {
      toastError('请先写下每次要跑什么。');
      promptInput.focus();
      return;
    }
    const minutes = Number(intervalSelect.value) || 60;
    addBtn.disabled = true;
    try {
      await api.addTask(nameInput.value.trim(), prompt, minutes);
      nameInput.value = '';
      promptInput.value = '';
      await load();
      toast('任务已创建');
    } catch (error) {
      toastError(`创建失败：${error.message}`);
    } finally {
      addBtn.disabled = false;
    }
  });

  return {
    element: root,
    render() {
      load();
    },
    focus() {},
  };
}
