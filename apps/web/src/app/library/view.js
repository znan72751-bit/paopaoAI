/**
 * 资料库（对应设计 IA 里的「资料库」）。
 *
 * 定位：用户带进对话的文本文件，存下来以后还能用。
 *
 * 刻意只做文本：
 *   - 二进制读进来只是一堆乱码，正确处理要类型嗅探、缩略图、预览器一整套
 *   - 这个应用的核心是「把不同的大脑接进同一套产品系统」，
 *     资料库的价值在于让上下文可复用，不在于做文件管理器
 * 所以这一版把「存一份文本、以后随时拿回来用」做扎实，其余如实说明。
 */

import { api } from '../../lib/api.js';
import { icon } from '../../lib/icons.js';
import { toast, toastError } from '../../lib/toast.js';
import { go } from '../../lib/router.js';

/** 与后端 api/library.py 的 MAX_BYTES 保持一致 */
const MAX_BYTES = 256 * 1024;

const TEXT_EXTENSIONS = [
  '.txt', '.md', '.markdown', '.json', '.csv', '.log', '.xml', '.yml', '.yaml',
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.rb', '.go', '.rs',
  '.java', '.c', '.h', '.cpp', '.cs', '.php', '.swift', '.kt', '.sh', '.ps1',
  '.sql', '.html', '.css', '.scss', '.toml', '.ini', '.conf',
];

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(iso) {
  try {
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return iso;
  }
}

export function createLibraryView() {
  const root = document.createElement('div');
  root.className = 'panel';

  const inner = document.createElement('div');
  inner.className = 'panel__inner';

  // ---------------------------------------------------------------- 头部
  const head = document.createElement('header');
  head.className = 'lib__head';

  const title = document.createElement('h2');
  title.className = 'page-title';
  title.textContent = '资料库';

  const desc = document.createElement('p');
  desc.className = 'lib__desc';
  desc.textContent =
    '存下来的文本文件。可以在对话输入框里随时取用，不用每次重新粘贴。';

  const actions = document.createElement('div');
  actions.className = 'lib__actions';

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'btn btn--primary';
  const addIcon = document.createElement('span');
  addIcon.className = 'icon';
  addIcon.appendChild(icon('plus'));
  const addLabel = document.createElement('span');
  addLabel.textContent = '添加文件';
  addBtn.append(addIcon, addLabel);

  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'btn';
  refreshBtn.textContent = '刷新';

  actions.append(addBtn, refreshBtn);
  head.append(title, desc, actions);

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = TEXT_EXTENSIONS.join(',');
  fileInput.hidden = true;
  fileInput.multiple = true;

  // ---------------------------------------------------------------- 列表
  const list = document.createElement('div');
  list.className = 'lib__list';

  const empty = document.createElement('div');
  empty.className = 'lib__empty';
  empty.innerHTML =
    '<p>资料库还是空的。</p>' +
    '<p class="lib__empty-hint">点「添加文件」放入一份文本，之后在对话里就能直接引用。</p>';

  const note = document.createElement('div');
  note.className = 'note';
  note.textContent =
    '只收文本（代码、Markdown、CSV 等），单份上限 256 KB —— 二进制文件读进来只会是乱码，' +
    '整段塞进对话也会消耗大量额度。';

  inner.append(head, fileInput, list, note);
  root.appendChild(inner);

  let loading = false;

  // ---------------------------------------------------------------- 渲染
  function renderList(files) {
    list.replaceChildren();
    if (!files.length) {
      list.appendChild(empty);
      return;
    }
    for (const file of files) {
      const row = document.createElement('div');
      row.className = 'lib-item';

      const ic = document.createElement('span');
      ic.className = 'icon lib-item__icon';
      ic.appendChild(icon('note'));

      const body = document.createElement('div');
      body.className = 'lib-item__body';

      const nameEl = document.createElement('div');
      nameEl.className = 'lib-item__name';
      nameEl.textContent = file.name;
      nameEl.title = file.name;

      const metaEl = document.createElement('div');
      metaEl.className = 'lib-item__meta';
      metaEl.textContent = `${formatSize(file.size)} · ${formatDate(file.created_at)}`;

      const preview = document.createElement('div');
      preview.className = 'lib-item__preview';
      preview.textContent = (file.preview ?? '').split('\n').slice(0, 2).join(' ').slice(0, 120);

      body.append(nameEl, metaEl, preview);

      const tools = document.createElement('div');
      tools.className = 'lib-item__tools';

      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'btn btn--sm';
      useBtn.textContent = '取用';
      useBtn.title = '把这个文件的内容放进对话输入框';
      useBtn.addEventListener('click', async () => {
        try {
          const full = await api.getLibraryFile(file.id);
          // 放进输入框而不是直接发送：用户通常还要补充问题
          document.dispatchEvent(
            new CustomEvent('paopao:insert-text', {
              detail: { text: `\`\`\`${langOf(file.name)}\n${full.content.replace(/\s+$/, '')}\n\`\`\`\n\n` },
            })
          );
          go('home');
          toast(`已把「${file.name}」放进输入框`);
        } catch (error) {
          toastError(`读取失败：${error.message}`);
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn--sm btn--danger';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', async () => {
        if (!window.confirm(`删除「${file.name}」？此操作不可撤销。`)) return;
        try {
          await api.deleteLibraryFile(file.id);
          await load();
          toast(`已删除「${file.name}」`);
        } catch (error) {
          toastError(`删除失败：${error.message}`);
        }
      });

      tools.append(useBtn, delBtn);
      row.append(ic, body, tools);
      list.appendChild(row);
    }
  }

  function langOf(name) {
    return (name.split('.').pop() ?? '').toLowerCase();
  }

  async function load() {
    if (loading) return;
    loading = true;
    try {
      const { files } = await api.listLibrary();
      renderList(files);
    } catch (error) {
      renderList([]);
      toastError(`读取资料库失败：${error.message}`);
    } finally {
      loading = false;
    }
  }

  // ---------------------------------------------------------------- 交互
  async function ingest(file) {
    if (file.size > MAX_BYTES) {
      toastError(
        `「${file.name}」有 ${formatSize(file.size)}，超过 ${MAX_BYTES / 1024} KB 上限。` +
          '建议先截取需要的部分。'
      );
      return false;
    }
    const text = await file.text();
    await api.addLibraryFile(file.name, text);
    return true;
  }

  addBtn.addEventListener('click', () => fileInput.click());
  refreshBtn.addEventListener('click', () => load());

  fileInput.addEventListener('change', async () => {
    const picked = [...(fileInput.files ?? [])];
    fileInput.value = '';
    if (!picked.length) return;
    let ok = 0;
    let skipped = 0;
    for (const file of picked) {
      try {
        if (await ingest(file)) ok += 1;
        else skipped += 1;
      } catch (error) {
        skipped += 1;
        toastError(`「${file.name}」存入失败：${error.message}`);
      }
    }
    await load();
    if (ok) toast(`已存入 ${ok} 份文件${skipped ? `，跳过 ${skipped} 份` : ''}`);
  });

  // 拖拽放入：桌面应用里比点按钮顺手
  root.addEventListener('dragover', (event) => {
    event.preventDefault();
    root.classList.add('is-dragover');
  });
  root.addEventListener('dragleave', () => root.classList.remove('is-dragover'));
  root.addEventListener('drop', async (event) => {
    event.preventDefault();
    root.classList.remove('is-dragover');
    const dropped = [...(event.dataTransfer?.files ?? [])];
    if (!dropped.length) return;
    let ok = 0;
    for (const file of dropped) {
      try {
        if (await ingest(file)) ok += 1;
      } catch (error) {
        toastError(`「${file.name}」存入失败：${error.message}`);
      }
    }
    await load();
    if (ok) toast(`已存入 ${ok} 份文件`);
  });

  return {
    element: root,
    render() {
      load();
    },
    focus() {},
  };
}
