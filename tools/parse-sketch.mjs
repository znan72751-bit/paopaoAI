/**
 * 解析 Sketch 页面 JSON，导出可用的设计规格。
 *
 * Sketch 文件就是 ZIP，pages/*.json 里是完整的图层树。这里把
 * 颜色、字体、文案、坐标全部提出来，作为还原设计的依据。
 *
 * 用法：node parse-sketch.mjs <page.json> [--fonts|--colors|--text|--frames]
 */
import { readFileSync } from 'node:fs';

const file = process.argv[2];
const only = process.argv[3] || '--all';
const page = JSON.parse(readFileSync(file, 'utf8'));

const toHex = (c) => {
  if (!c) return null;
  const h = (v) => Math.round(Math.max(0, Math.min(1, v ?? 0)) * 255).toString(16).padStart(2, '0');
  const hex = `#${h(c.red)}${h(c.green)}${h(c.blue)}`.toUpperCase();
  return (c.alpha ?? 1) < 1 ? `${hex} (alpha ${(c.alpha).toFixed(2)})` : hex;
};

/** 取出文字图层里的完整排版信息 */
function readText(layer) {
  const attr = layer.attributedString;
  if (!attr) return [];
  const out = [];
  const s = attr.string ?? '';
  for (const a of attr.attributes ?? []) {
    const inner = a.attributes ?? {};
    const font = inner.MSAttributedStringFontAttribute?.attributes ?? {};
    const color = inner.MSAttributedStringColorAttribute;
    const kern = inner.kerning;
    out.push({
      text: s.slice(a.location ?? 0, (a.location ?? 0) + (a.length ?? s.length)),
      font: font.name ?? null,
      size: font.size ?? null,
      color: toHex(color),
      kerning: kern ?? null,
      lineHeight: inner.paragraphStyle?.maximumLineHeight ?? null,
      align: inner.paragraphStyle?.alignment ?? null,
    });
  }
  return out;
}

const frames = [];
const texts = [];
const colorCount = new Map();
const fontCount = new Map();
const classes = new Map();
const gradients = [];

const SCREEN_CLASSES = new Set(['artboard', 'symbolMaster']);

function walk(node, depth, parentName) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, depth, parentName);
    return;
  }

  const cls = node._class;
  const myName = node.name ?? parentName;

  if (cls) {
    classes.set(cls, (classes.get(cls) ?? 0) + 1);

    if (SCREEN_CLASSES.has(cls) && node.frame) {
      const f = node.frame;
      frames.push({
        name: myName,
        class: cls,
        x: Math.round(f.x ?? 0),
        y: Math.round(f.y ?? 0),
        w: Math.round(f.width ?? 0),
        h: Math.round(f.height ?? 0),
        parent: parentName,
      });
    }

    if (cls === 'text') {
      for (const p of readText(node)) {
        if (p.text?.trim()) {
          texts.push({
            ...p,
            ...(node.frame
              ? {
                  x: Math.round(node.frame.x),
                  y: Math.round(node.frame.y),
                  w: Math.round(node.frame.width),
                  h: Math.round(node.frame.height),
                }
              : {}),
          });
        }
        if (p.font) fontCount.set(p.font, (fontCount.get(p.font) ?? 0) + 1);
      }
    }

    if (cls === 'color') {
      const hex = toHex(node);
      if (hex) colorCount.set(hex, (colorCount.get(hex) ?? 0) + 1);
    }

    if (cls === 'gradient') {
      const stops = (node.stops ?? []).map((s) => `${toHex(s.color)}@${Math.round((s.position ?? 0) * 100)}%`);
      gradients.push({ type: node.gradientType ?? '?', from: node.from, to: node.to, stops });
    }
  }

  // 深度遍历所有子对象：fill / gradient / shadow 里的颜色也必须统计到，
  // 它们不在 layers 键下面。
  for (const [key, value] of Object.entries(node)) {
    if (key === 'frame' || key === 'attributedString') continue;
    if (value && typeof value === 'object') walk(value, depth + 1, myName);
  }
}

walk(page.layers, 0, page.name ?? 'page');

const show = (...keys) => only === '--all' || keys.includes(only);

if (only === '--top') {
  const dump = (nodes, depth) => {
    for (const n of nodes ?? []) {
      const f = n.frame ?? {};
      console.log(
        `${'  '.repeat(depth)}[${n._class}] ${n.name ?? ''}  ` +
          `${Math.round(f.width ?? 0)}x${Math.round(f.height ?? 0)} ` +
          `@(${Math.round(f.x ?? 0)},${Math.round(f.y ?? 0)})`
      );
      if (depth < 2 && Array.isArray(n.layers)) dump(n.layers, depth + 1);
    }
  };
  dump(page.layers, 0);
}

if (show('--frames', '--all')) {
  console.log(`\n===== 画板与组件（${frames.length}） =====`);
  for (const f of frames) {
    console.log(`  [${f.class}] ${f.name}  ${f.w}x${f.h} @ (${f.x},${f.y})  ← ${f.parent}`);
  }
}

if (only === '--gradients') {
  console.log(`\n===== 渐变（${gradients.length}） =====`);
  for (const g of gradients) {
    console.log(`  ${g.type}  ${g.stops.join('  →  ')}`);
  }
}

if (show('--text', '--all')) {
  console.log(`\n===== 文字图层（${texts.length} 条片段） =====`);
  for (const t of texts) {
    const pos = t.x !== undefined ? `@(${t.x},${t.y}) ${t.w}x${t.h}` : '';
    console.log(
      `  "${t.text}"\n      ${t.font} ${t.size}px ${t.color} ${pos}`
    );
  }
}

if (show('--colors', '--all')) {
  console.log(`\n===== 颜色使用频次（Top 40） =====`);
  [...colorCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 40)
    .forEach(([hex, n]) => console.log(`  ${hex.padEnd(26)} x${n}`));
}

if (show('--fonts', '--all')) {
  console.log(`\n===== 字体使用频次 =====`);
  [...fontCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .forEach(([name, n]) => console.log(`  ${name.padEnd(46)} x${n}`));
}

if (show('--all')) {
  console.log(`\n===== 图层类型统计 =====`);
  [...classes.entries()].sort((a, b) => b[1] - a[1])
    .forEach(([c, n]) => console.log(`  ${c.padEnd(34)} ${n}`));
}
