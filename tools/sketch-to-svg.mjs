/**
 * Sketch 图层 → SVG 导出器。
 *
 * Sketch 是纯矢量格式：shapePath 里存的是 curvePoints（三次贝塞尔控制点），
 * 可以直接翻译成 SVG path。渐变、圆角、描边也都能映射。
 *
 * 用法：
 *   node sketch-to-svg.mjs <page.json> --list
 *   node sketch-to-svg.mjs <page.json> --name "组合 38" --out mascot.svg
 */
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2];
const argv = process.argv.slice(3);
const arg = (k) => {
  const i = argv.indexOf(k);
  return i === -1 ? null : argv[i + 1];
};

const page = JSON.parse(readFileSync(file, 'utf8'));

/** 在图层树里按名字查找第一个匹配项 */
function findByName(nodes, target) {
  for (const n of nodes ?? []) {
    if (n.name === target) return n;
    const hit = findByName(n.layers, target);
    if (hit) return hit;
  }
  return null;
}

/** 按名字查找，但要求祖先链里包含 ancestorName（解决重名，如「图标颜色」有 40 个） */
function findUnder(nodes, target, ancestorName, chain = []) {
  for (const n of nodes ?? []) {
    if (n.name === target && chain.includes(ancestorName)) return n;
    const hit = findUnder(n.layers, target, ancestorName, [...chain, n.name]);
    if (hit) return hit;
  }
  return null;
}

if (argv.includes('--list')) {
  const dump = (nodes, depth) => {
    for (const n of nodes ?? []) {
      const f = n.frame ?? {};
      console.log(
        `${'  '.repeat(depth)}${n.name ?? '(无名)'}  [${n._class}]  ` +
          `${Math.round(f.width ?? 0)}x${Math.round(f.height ?? 0)}`
      );
      if (depth < 3) dump(n.layers, depth + 1);
    }
  };
  dump(page.layers, 0);
  process.exit(0);
}

const targetName = arg('--name');
const underName = arg('--under');
const outFile = arg('--out') ?? 'out.svg';
const node = underName
  ? (findUnder(page.layers, targetName, underName) ?? findByName(page.layers, targetName))
  : findByName(page.layers, targetName);
if (!node) {
  console.error(`未找到图层：${targetName}${underName ? ` （在 ${underName} 下）` : ''}`);
  process.exit(1);
}

// ------------------------------------------------------------------ 工具

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Sketch 的 "{x, y}" 字符串 → [x, y] */
function point(str) {
  if (typeof str !== 'string') return [0, 0];
  const m = str.match(/\{(-?[\d.eE+]+),\s*(-?[\d.eE+]+)\}/);
  return m ? [parseFloat(m[1]), parseFloat(m[2])] : [0, 0];
}

const fmt = (v) => {
  const r = Math.round(v * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
};

function toHex(c) {
  if (!c) return '#000000';
  const h = (v) => Math.round(Math.max(0, Math.min(1, v ?? 0)) * 255).toString(16).padStart(2, '0');
  return `#${h(c.red)}${h(c.green)}${h(c.blue)}`;
}

const defs = [];
let uid = 0;

/** Sketch 渐变 → SVG 渐变定义，返回 url(#id) */
function gradientDef(g, style) {
  const id = `g${uid++}`;
  const stops = (g.stops ?? [])
    .map(
      (s) =>
        `<stop offset="${fmt(s.position ?? 0)}" stop-color="${toHex(s.color)}" ` +
        `stop-opacity="${fmt(s.color?.alpha ?? 1)}"/>`
    )
    .join('');
  // Sketch 的 from/to 是相对图层包围盒的单位坐标
  const [x1, y1] = point(g.from ?? '{0.5, 0}');
  const [x2, y2] = point(g.to ?? '{0.5, 1}');
  if ((g.gradientType ?? 0) === 1) {
    // 径向
    const r = Math.hypot(x2 - x1, y2 - y1) || 0.5;
    defs.push(
      `<radialGradient id="${id}" gradientUnits="objectBoundingBox" ` +
        `cx="${fmt(x1)}" cy="${fmt(y1)}" r="${fmt(r)}">${stops}</radialGradient>`
    );
  } else {
    defs.push(
      `<linearGradient id="${id}" gradientUnits="objectBoundingBox" ` +
        `x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}">${stops}</linearGradient>`
    );
  }
  return `url(#${id})`;
}

/** 取第一个启用的填充，返回 SVG 的 fill 值 */
/**
 * 判断一个 fillOf 的返回值是不是「不算数的填充」。
 *
 * 注意 fillOf 在半透明时返回的不是纯颜色，而是一段 markup 片段：
 *   `#000000" fill-opacity="0.9`
 * （调用方写 fill="${fillOf(...)}" 拼进标签）。所以只能按前缀判断，
 * 不能用 === 比较 —— 这里踩过一次，导致纯黑检测永远不成立。
 */
function isUnsetFill(f) {
  return !f || f === 'none' || f.startsWith('#000000');
}

function fillOf(style) {
  const fill = (style?.fills ?? []).find((f) => f.isEnabled !== false);
  if (!fill) return 'none';
  if ((fill.fillType ?? 0) === 1 && fill.gradient) return gradientDef(fill.gradient, style);
  const c = fill.color;
  if (!c) return 'none';
  return c.alpha !== undefined && c.alpha < 1
    ? `${toHex(c)}" fill-opacity="${fmt(c.alpha)}`
    : toHex(c);
}

function strokeOf(style) {
  const b = (style?.borders ?? []).find((x) => x.isEnabled !== false);
  if (!b) return '';
  const c = b.color ?? {};
  return (
    ` stroke="${toHex(c)}" stroke-opacity="${fmt(c.alpha ?? 1)}"` +
    ` stroke-width="${fmt(b.thickness ?? 1)}"`
  );
}

/** shapePath 的点集 → SVG path 的 d 属性
 *
 *  两个 Sketch 2025（version 168）的坑：
 *   1. curvePoints 改名成了 points；
 *   2. 点坐标是**归一化的 0..1 比值**（相对自身 frame），不是像素，
 *      所以必须乘以 frame.width / frame.height。
 */
function pointsOf(sp) {
  return sp.points ?? sp.curvePoints ?? [];
}

function pathData(sp, basis) {
  const pts = pointsOf(sp);
  if (pts.length < 2) return '';
  // basis 存在时（点在 shapeGroup 内），归一化基准是那个组的 frame；
  // 否则是形状自己的 frame。
  // basis 必须是 frame 对象；防御 Array.map(render) 把索引当第二参数传进来的情况
  const ref = basis && typeof basis === 'object' ? basis : sp.frame;
  const w = num(ref?.width, 1) || 1;
  const h = num(ref?.height, 1) || 1;
  const sc = (str) => {
    const [a, b] = point(str);
    return [a * w, b * h];
  };

  const closed = sp.isClosed !== false;
  const [sx, sy] = sc(pts[0].point);
  const cmds = [`M${fmt(sx)} ${fmt(sy)}`];
  const last = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < last; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    // 一段曲线从 a 到 b：第一控制点是 a 的「出手」句柄 curveFrom，
    // 第二控制点是 b 的「入手」句柄 curveTo。
    // hasCurveFrom / hasCurveTo 为 false 时用端点本身，曲线退化成直线。
    const [c1x, c1y] = sc(a.hasCurveFrom === false ? a.point : (a.curveFrom ?? a.point));
    const [c2x, c2y] = sc(b.hasCurveTo === false ? b.point : (b.curveTo ?? b.point));
    const [px, py] = sc(b.point);
    cmds.push(`C${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(px)} ${fmt(py)}`);
  }
  if (closed) cmds.push('Z');
  return cmds.join('');
}

// ------------------------------------------------------------------ 遍历

/**
 * 递归收集 shapeGroup / group 下所有 shapePath 的 d 字符串。
 *
 * 这里有个**取舍**，两种做法各有适用的图标（实测于「网页」页的导航图标）：
 *
 *   A. 合并成一条 d + fill-rule="nonzero"
 *      Sketch 对「相减」的操作数是反向缠绕的，nonzero 能自动算出差集。
 *      但当布尔组里同时存在解算轮廓与运算数时，重叠部分会互相抵消 ——
 *      实测房子只剩一个屋顶三角形、文件夹变成方块。
 *
 *   B. 每个子形状单独成一条 <path>（画家算法等价于并集）
 *      并集与无布尔的图标正确（铃铛、链环就是靠这个成功导出的），
 *      但差集会被「画在上面」而不是挖空。
 *
 * 现在用的是 B —— 它对本项目导航图标里的多数有利。
 * 要同时满足两者，需要真正实现布尔计算几何（并/差/交），
 * 属于独立工程。详见 docs/design-spec.md 的「已知提取限制」。
 *
 * 另注：调用方 render() 在 groupFill 为 none 时会兜底成黑色，
 * 这对本身就无填充的图标（如 Filled/search）是错的，会渲染成黑块。
 */
/**
 * 在子树里找第一个「有真实填充」的形状的颜色。
 *
 * 用途：shapeGroup 自身没有可用填充时的兜底（见 render 里的说明）。
 * 同样跳过纯黑 —— 那是占位色，不是设计色。
 */
function firstFill(n) {
  for (const c of n.layers ?? []) {
    if (c._class === 'shapePath') {
      const f = fillOf(c.style);
      if (!isUnsetFill(f)) return f;
    }
    if (c.layers) {
      const f = firstFill(c);
      if (f) return f;
    }
  }
  return null;
}

function collectD(n, basis) {
  const out = [];
  for (const c of n.layers ?? []) {
    if (c._class === 'shapePath') {
      const d = pathData(c, basis);
      if (d) out.push(d);
    } else if (c._class === 'shapeGroup') {
      out.push(...collectD(c, basis));
    } else if (c._class === 'group') {
      // 普通 group 里的形状按它自己的 frame 归一化
      out.push(...collectD(c, c.frame));
    }
  }
  return out;
}

/**
 * 把一个图层渲染成 SVG 片段。
 *
 * 坐标系规则（踩过两次坑才搞清）：
 *   - shapePath 直接挂在 group/page 下时，点坐标按**自身 frame** 归一化，
 *     需要自己套一个 translate 到 frame 位置；
 *   - shapePath 在 **shapeGroup** 内时，点坐标按**该 shapeGroup 的 frame**
 *     归一化，位置已经含在点里，**不能再平移**；
 *   - shapeGroup 自己的填充色才是真实颜色，子形状里存的是占位色（常常是黑色）。
 */
function render(n, basis = null) {
  const f = n.frame ?? {};
  const x = num(f.x);
  const y = num(f.y);
  const w = num(f.width);
  const h = num(f.height);
  const cls = n._class;
  const style = n.style;

  if (cls === 'shapePath') {
    const d = pathData(n, basis);
    if (!d) return '';
    const el =
      `<path d="${d}" fill="${fillOf(style)}"${strokeOf(style)} ` +
      `fill-rule="${(style?.windingRule ?? 1) === 0 ? 'evenodd' : 'nonzero'}"/>`;
    // 在 shapeGroup 内：点已含位置，不再平移
    return basis ? el : `<g transform="translate(${fmt(x)} ${fmt(y)})">${el}</g>`;
  }

  let inner = '';

  if (cls === 'shapeGroup') {
    // 嵌套时沿用外层的基准 frame
    const groupBasis = basis ?? f;
    // shapeGroup 自己的填充才是真实颜色，子形状里存的是占位色（常常是黑色）。
    //
    // 但有两种「不算数」的填充，实测于「网页」页的导航图标：
    //   1. 完全没有填充（fillOf 返回 none）
    //   2. 纯黑 —— Sketch 符号（symbol）的颜色是留给实例覆盖的，
    //      所以默认色是 rgba(0,0,0,0.9)。对比 Filled/folder 的
    //      rgb(134,167,215) 就能看出这不是设计色。
    //      本项目色板里没有黑色，所以纯黑一律视为「未设定」。
    // 两种情况都往下找第一个真实填充，再没有就交给 currentColor 让调用方决定。
    const groupFill = fillOf(style);
    const color = !isUnsetFill(groupFill) ? groupFill : (firstFill(n) ?? 'currentColor');
    const ds = collectD(n, groupBasis);
    // 每个子形状单独成一个 <path>，不合并。
    //
    // 踩过的坑：Sketch 的布尔 shapeGroup（Union/Subtract/…）里**只存运算类型**
    // （booleanOperation 字段），不存解算后的轮廓，运算数就是子形状。
    // 早先把它们 join(' ') 成一条 path 并统一用 fill-rule="nonzero"，
    // 结果重叠区域按环绕方向互相抵消 —— 房子的墙和运算数抵消掉，
    // 整个图标只剩一个屋顶三角形，文件夹变成一个方块。
    //
    // 分开画则等价于并集（画家算法），无布尔的图标也因此正确。
    inner = ds.map((d) => `<path d="${d}" fill="${color}"/>`).join('');
    return `<g transform="translate(${fmt(x)} ${fmt(y)})">${inner}</g>`;
  }

  if (cls === 'oval') {
    inner =
      `<ellipse cx="${fmt(w / 2)}" cy="${fmt(h / 2)}" rx="${fmt(w / 2)}" ry="${fmt(h / 2)}" ` +
      `fill="${fillOf(style)}"${strokeOf(style)}/>`;
  } else if (cls === 'rectangle') {
    const r = num(n.fixedRadius ?? n.cornerRadius ?? 0);
    inner =
      `<rect width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(r)}" ry="${fmt(r)}" ` +
      `fill="${fillOf(style)}"${strokeOf(style)}/>`;
  }

  // 注意：不能写 .map(render)，Array.map 会把索引当作第二个参数传进去
  const kids = (n.layers ?? []).map((c) => render(c, basis)).filter(Boolean).join('');
  const body = inner + kids;
  if (!body) return '';
  return `<g transform="translate(${fmt(x)} ${fmt(y)})">${body}</g>`;
}

const rootFrame = node.frame ?? {};
const W = num(rootFrame.width, 100);
const H = num(rootFrame.height, 100);
const body = (node.layers ?? []).map((c) => render(c)).filter(Boolean).join('');

const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(W)}" height="${fmt(H)}" ` +
  `viewBox="0 0 ${fmt(W)} ${fmt(H)}">\n` +
  (defs.length ? `<defs>${defs.join('')}</defs>\n` : '') +
  `${body}\n</svg>\n`;

writeFileSync(outFile, svg, 'utf8');
console.log(`已导出 ${targetName} → ${outFile}`);
console.log(`  画布 ${fmt(W)}x${fmt(H)}  渐变 ${defs.length} 个  字节 ${svg.length}`);
