/**
 * 极简 Markdown 渲染器。
 *
 * paopaoAI 前端刻意保持零构建、零依赖，所以这里自己实现一个够用的子集：
 * 代码块、标题、有序/无序/任务列表、引用、分隔线、表格、行内代码、粗体、
 * 斜体、删除线、链接与裸链接。
 *
 * 安全策略：所有来自模型或用户的文本一律先转义，再插入我们自己生成的标签。
 * 因此模型即使输出 <script>，也只会被当成文本显示。
 */

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

/** 在「已转义」的文本上处理行内语法。 */
function renderInline(escaped) {
  const codes = [];

  let out = escaped.replace(/`([^`\n]+)`/g, (_match, code) => {
    codes.push(code);
    return `\u0001${codes.length - 1}\u0001`;
  });

  out = out
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
    .replace(
      /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
    )
    // 裸链接（跳过已经生成的 href="…" 内部）
    .replace(
      /(^|[\s(（])(https?:\/\/[^\s<)）]+)/g,
      '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>'
    );

  return out.replace(/\u0001(\d+)\u0001/g, (_match, index) => `<code>${codes[Number(index)]}</code>`);
}

/** 转义 + 行内语法 */
function inline(raw) {
  return renderInline(escapeHtml(raw));
}

const RE_HEADING = /^(#{1,6})\s+(.*)$/;
const RE_HR = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const RE_QUOTE = /^>\s?(.*)$/;
const RE_UL = /^\s*[-*+]\s+(.*)$/;
const RE_OL = /^\s*(\d+)[.)]\s+(.*)$/;
const RE_TASK = /^\[([ xX])\]\s+(.*)$/;
const RE_BLOCK = /^\u0000BLOCK(\d+)\u0000$/;

function isTableSeparator(line) {
  return line.includes('|') && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(line);
}

function splitRow(line) {
  let raw = line.trim();
  if (raw.startsWith('|')) raw = raw.slice(1);
  if (raw.endsWith('|')) raw = raw.slice(0, -1);
  return raw.split('|').map((cell) => cell.trim());
}

function renderCodeBlock(block) {
  const lang = block.lang ? ` class="language-${escapeHtml(block.lang)}"` : '';
  const label = block.lang ? `<span class="code-wrap__lang">${escapeHtml(block.lang)}</span>` : '';
  return (
    `<div class="code-wrap">${label}<pre><code${lang}>` +
    `${escapeHtml(block.code)}</code></pre></div>`
  );
}

/**
 * 把 Markdown 文本渲染成安全的 HTML 字符串。
 * @param {string} source
 * @returns {string}
 */
export function renderMarkdown(source) {
  const codeBlocks = [];

  const text = String(source ?? '')
    .replace(/\r\n?/g, '\n')
    // 先抽出围栏代码块，避免其中的 Markdown 标记被解析
    .replace(/```([\w+#.-]*)[ \t]*\n?([\s\S]*?)```/g, (_match, lang, code) => {
      codeBlocks.push({ lang: lang || '', code: code.replace(/\n$/, '') });
      return `\u0000BLOCK${codeBlocks.length - 1}\u0000`;
    });

  const lines = text.split('\n');
  const html = [];
  let list = null;        // { type: 'ul' | 'ol', items: string[] }
  let quoteLines = [];
  let paragraph = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      html.push(`<p>${paragraph.map(inline).join('<br>')}</p>`);
      paragraph = [];
    }
  };

  const flushList = () => {
    if (!list) return;
    const items = list.items
      .map((item) => `<li>${item}</li>`)
      .join('');
    html.push(`<${list.type}>${items}</${list.type}>`);
    list = null;
  };

  const flushQuote = () => {
    if (quoteLines.length) {
      html.push(`<blockquote>${quoteLines.map(inline).join('<br>')}</blockquote>`);
      quoteLines = [];
    }
  };

  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    // 代码块占位符
    const blockMatch = line.match(RE_BLOCK);
    if (blockMatch) {
      flushAll();
      html.push(renderCodeBlock(codeBlocks[Number(blockMatch[1])]));
      continue;
    }

    // 空行
    if (!line.trim()) {
      flushParagraph();
      flushList();
      flushQuote();
      continue;
    }

    // 表格
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      flushAll();
      const header = splitRow(line);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      i -= 1;
      const head = header.map((cell) => `<th>${inline(cell)}</th>`).join('');
      const body = rows
        .map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`)
        .join('');
      html.push(`<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`);
      continue;
    }

    // 标题
    const heading = line.match(RE_HEADING);
    if (heading) {
      flushAll();
      const level = Math.min(heading[1].length, 6);
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }

    // 分隔线
    if (RE_HR.test(line)) {
      flushAll();
      html.push('<hr>');
      continue;
    }

    // 引用
    const quote = line.match(RE_QUOTE);
    if (quote) {
      flushParagraph();
      flushList();
      quoteLines.push(quote[1]);
      continue;
    }
    flushQuote();

    // 无序列表（含任务列表）
    const ul = line.match(RE_UL);
    if (ul) {
      flushParagraph();
      const task = ul[1].match(RE_TASK);
      if (task) {
        const checked = task[1].toLowerCase() === 'x';
        const box = `<input type="checkbox" disabled${checked ? ' checked' : ''}> `;
        if (!list || list.type !== 'ul') { flushList(); list = { type: 'ul', items: [] }; }
        list.items.push(`${box}${inline(task[2])}`);
      } else {
        if (!list || list.type !== 'ul') { flushList(); list = { type: 'ul', items: [] }; }
        list.items.push(inline(ul[1]));
      }
      continue;
    }

    // 有序列表
    const ol = line.match(RE_OL);
    if (ol) {
      flushParagraph();
      if (!list || list.type !== 'ol') { flushList(); list = { type: 'ol', items: [] }; }
      list.items.push(inline(ol[2]));
      continue;
    }

    // 普通段落
    flushList();
    paragraph.push(line);
  }

  flushAll();
  return html.join('\n');
}
