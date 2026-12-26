/**
 * 侧边栏里的「项目」条。
 *
 * 放在「新建对话」下面、「最近」上面是有意的：项目是会话的上一层，
 * 位置上就该在会话列表之上。
 *
 * 交互只做两件事：
 *   1. 把「当前这个会话」归到某个项目下
 *   2. 新建 / 改背景 / 删除项目
 *
 * 刻意不做「按项目过滤会话列表」—— 那会让侧边栏多一层状态，
 * 而用户真正要的只是「让 AI 记得这个项目的背景」。
 */

import { api } from '../lib/api.js';
import { icon } from '../lib/icons.js';
import { state } from '../lib/store.js';
import { toast, toastError } from '../lib/toast.js';

export function createProjectBar() {
  const root = document.createElement('div');
  root.className = 'project-bar';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'project-bar__trigger';
  trigger.title = '把这个对话归到一个项目，项目背景会自动带上';

  const label = document.createElement('span');
  label.className = 'project-bar__label';
  const caret = document.createElement('span');
  caret.className = 'project-bar__caret';
  caret.textContent = '▾';
  trigger.append(label, caret);

  const menu = document.createElement('div');
  menu.className = 'project-bar__menu';
  menu.hidden = true;

  root.append(trigger, menu);

  let projects = [];
  let current = null;
  /** 展开的是「编辑背景」而不是选择列表时用 */
  let editing = null;

  // ---------------------------------------------------------------- 菜单

  function closeMenu() {
    menu.hidden = true;
    editing = null;
  }

  trigger.addEventListener('click', async (event) => {
    event.stopPropagation();
    if (!menu.hidden) {
      closeMenu();
      return;
    }
    await refresh();
    renderMenu();
    menu.hidden = false;
  });

  // 点别处收起 —— 不这么做菜单会一直挂着
  document.addEventListener('click', (event) => {
    if (!menu.hidden && !root.contains(event.target)) closeMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) closeMenu();
  });

  function menuItem(text, onClick, { note = '', active = false, danger = false } = {}) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'project-bar__item';
    if (active) item.classList.add('is-active');
    if (danger) item.classList.add('is-danger');

    const name = document.createElement('span');
    name.className = 'project-bar__item-name';
    name.textContent = text;
    item.appendChild(name);

    if (note) {
      const sub = document.createElement('span');
      sub.className = 'project-bar__item-note';
      sub.textContent = note;
      item.appendChild(sub);
    }

    item.addEventListener('click', async (event) => {
      event.stopPropagation();
      await onClick();
    });
    return item;
  }

  function renderMenu() {
    menu.replaceChildren();

    if (editing) {
      renderEditor();
      return;
    }

    // 不属于任何项目
    menu.appendChild(
      menuItem('不归到任何项目', async () => {
        if (!state.conversationId) {
          toast('先发一条消息，有了对话才能归到项目里');
          closeMenu();
          return;
        }
        await api.assignProject(state.conversationId, null);
        await refresh();
        renderMenu();
        toast('已取消项目归属');
      }, { active: !current })
    );

    for (const project of projects) {
      menu.appendChild(
        menuItem(project.name, async () => {
          if (!state.conversationId) {
            toast('先发一条消息，有了对话才能归到项目里');
            closeMenu();
            return;
          }
          await api.assignProject(state.conversationId, project.id);
          await refresh();
          renderMenu();
          toast(`这个对话已归到「${project.name}」`);
        }, {
          note: project.brief ? project.brief.slice(0, 28) : '（还没写背景）',
          active: current?.id === project.id,
        })
      );
    }

    menu.appendChild(menuItem('＋ 新建项目', async () => { editing = { name: '', brief: '' }; renderMenu(); }));
    if (current) {
      menu.appendChild(menuItem('编辑这个项目的背景', async () => { editing = { ...current }; renderMenu(); }));
      menu.appendChild(menuItem('删除这个项目', async () => {
        try {
          const result = await api.deleteProject(current.id);
          await refresh();
          renderMenu();
          toast(result?.note ?? '项目已删除');
        } catch (error) {
          toastError(`删除失败：${error.message}`);
        }
      }, { note: '对话会保留，只是不再属于任何项目', danger: true }));
    }
  }

  function renderEditor() {
    const form = document.createElement('div');
    form.className = 'project-bar__form';

    const nameInput = document.createElement('input');
    nameInput.className = 'project-bar__input';
    nameInput.placeholder = '项目名，例：端午文创';
    nameInput.value = editing.name ?? '';

    const briefInput = document.createElement('textarea');
    briefInput.className = 'project-bar__input project-bar__input--area';
    briefInput.rows = 4;
    briefInput.placeholder =
      '这个项目的背景。例：面向年轻人，调性国潮但不土，主色朱红+藏青，' +
      '已排除龙舟写实插画。\n\n写在这里的内容，这个项目下的每次对话都会自动带上。';
    briefInput.value = editing.brief ?? '';

    const actions = document.createElement('div');
    actions.className = 'project-bar__actions';

    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'btn btn--sm';
    save.textContent = editing.id ? '保存' : '创建';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn--sm';
    cancel.textContent = '取消';
    cancel.addEventListener('click', (event) => { event.stopPropagation(); editing = null; renderMenu(); });

    save.addEventListener('click', async (event) => {
      event.stopPropagation();
      const name = nameInput.value.trim();
      if (!name) { toastError('项目名不能为空'); nameInput.focus(); return; }
      try {
        if (editing.id) {
          await api.updateProject(editing.id, { name, brief: briefInput.value });
          toast('项目已更新');
        } else {
          const created = await api.createProject(name, briefInput.value);
          // 新建完顺手归到它下面 —— 用户建项目就是为了用
          if (state.conversationId) {
            await api.assignProject(state.conversationId, created.id);
          }
          toast(`项目「${name}」已创建`);
        }
        editing = null;
        await refresh();
        renderMenu();
      } catch (error) {
        toastError(`保存失败：${error.message}`);
      }
    });

    actions.append(save, cancel);
    form.append(nameInput, briefInput, actions);
    menu.appendChild(form);
    nameInput.focus();
  }

  // ---------------------------------------------------------------- 状态

  async function refresh() {
    try {
      const data = await api.listProjects();
      projects = data.projects ?? [];
      if (state.conversationId) {
        const mine = await api.projectOf(state.conversationId);
        current = mine.project ?? null;
      } else {
        current = null;
      }
    } catch {
      projects = [];
      current = null;
    }
  }

  /**
   * 渲染。**顺带异步刷新一次数据**。
   *
   * 看起来偷懒，但省掉了「每个切换会话的地方都要记得通知它」这件事 ——
   * 那种约定迟早会漏一处，然后表现为「换了对话但项目条还显示上一个」。
   * 自己刷新就不会有这个 bug。
   */
  function render() {
    refresh().then(() => paint()).catch(() => paint());
  }

  function paint() {
    if (current) {
      label.textContent = current.name;
      root.classList.add('is-set');
      trigger.title = current.brief
        ? `${current.name}：${current.brief.slice(0, 60)}`
        : `${current.name}（还没写背景）`;
    } else {
      label.textContent = '归到项目';
      root.classList.remove('is-set');
      trigger.title = '把这个对话归到一个项目，项目背景会自动带上';
    }
  }

  return { element: root, render, refresh };
}
