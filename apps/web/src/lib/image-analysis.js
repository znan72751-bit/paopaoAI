/**
 * 设计稿快检：**全部在本地算，不联网、不调用任何模型。**
 *
 * 为什么强调这一点：这项功能一旦沾上「调用 AI」，就变成「把你的设计稿
 * 发到别人的服务器上」。而提取色板、量尺寸这些事，**本来就不需要模型** ——
 * 它就是纯粹的像素计算。
 *
 * 所以这里刻意没有任何网络请求。要 AI 点评是另一件事，得用户显式点按钮，
 * 而且到那时才需要讨论「发不发、发给谁」。
 *
 * 用 canvas 读像素。浏览器里这是唯一不依赖第三方库的做法。
 */

/** 把 File 读成可以直接画到 canvas 的图片元素 */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('这个文件读不出图片内容，可能不是图片格式'));
    };
    image.src = url;
  });
}

/** rgb → #rrggbb */
function hex(r, g, b) {
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/**
 * 取主色。
 *
 * 做法是「先粗分桶、再按面积排序」，而不是聚类：
 * 聚类在浏览器里又慢又难调，而设计稿快检要的是「一眼看出主色是哪几个」，
 * 不需要那种精度。
 *
 * 分桶时每通道右移 4 位（16 级），这个粒度下相近的颜色会落进同一个桶，
 * 正好把渐变和抗锯齿的杂色合并掉。
 */
export function dominantColors(pixels, limit = 6) {
  const buckets = new Map();

  for (let i = 0; i < pixels.length; i += 4) {
    const a = pixels[i + 3];
    // 完全透明的像素不算 —— 透明区域不是「颜色」
    if (a < 24) continue;

    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];

    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const hit = buckets.get(key);
    if (hit) {
      hit.n += 1;
      hit.r += r;
      hit.g += g;
      hit.b += b;
    } else {
      buckets.set(key, { n: 1, r, g, b });
    }
  }

  const total = [...buckets.values()].reduce((sum, item) => sum + item.n, 0) || 1;
  return [...buckets.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((item) => ({
      hex: hex(Math.round(item.r / item.n), Math.round(item.g / item.n), Math.round(item.b / item.n)),
      percent: Math.round((item.n / total) * 1000) / 10,
    }));
}

/**
 * 分析一张图片。
 *
 * @param {File} file
 * @returns {Promise<object>} 尺寸、格式、体积、主色、横竖比
 */
export async function analyseImage(file) {
  const image = await loadImage(file);

  // 缩到最长边 240 再读像素 —— 原图可能几千万像素，全读会卡住主线程，
  // 而取主色根本不需要那个精度。
  const scale = Math.min(1, 240 / Math.max(image.naturalWidth, image.naturalHeight));
  const w = Math.max(1, Math.round(image.naturalWidth * scale));
  const h = Math.max(1, Math.round(image.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, w, h);

  const { data } = ctx.getImageData(0, 0, w, h);

  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const ratio = width / height;

  // 给一个「这是什么比例」的判断 —— 设计师看尺寸时最关心这个
  const common = [
    { name: '1:1 方图', value: 1 },
    { name: '4:3', value: 4 / 3 },
    { name: '3:2', value: 3 / 2 },
    { name: '16:9 横屏', value: 16 / 9 },
    { name: '2:3 竖版', value: 2 / 3 },
    { name: '3:4 竖版', value: 3 / 4 },
    { name: '9:16 竖屏', value: 9 / 16 },
    { name: 'A4 竖版', value: 210 / 297 },
  ];
  let closest = null;
  for (const item of common) {
    const diff = Math.abs(item.value - ratio);
    if (!closest || diff < closest.diff) closest = { ...item, diff };
  }
  // 误差超过 6% 就不套用常见比例，免得把 1.41 说成 1.5
  const shape = closest && closest.diff / closest.value < 0.06 ? closest.name : `约 ${ratio.toFixed(2)}:1`;

  return {
    name: file.name,
    size: file.size,
    type: file.type || '（未知格式）',
    width,
    height,
    ratio,
    shape,
    colors: dominantColors(data, 6),
    // 一眼判断：够不够印
    printNote:
      width >= 3000
        ? '分辨率够印刷（300dpi 下可印到约 ' + Math.round(width / 300 * 2.54) + 'cm 宽）'
        : width >= 1200
          ? '够屏幕用；要印刷建议再大一些'
          : '分辨率偏小，印刷会糊',
  };
}
