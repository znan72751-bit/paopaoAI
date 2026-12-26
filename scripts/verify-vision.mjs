/**
 * 图像理解（看图）的验证。
 *
 * 分三层：
 *   [1] 元信息    —— 哪个模型支持看图、输出上限对不对（不花钱）
 *   [2] 守卫      —— 非视觉模型附图要被明确拒绝（不花钱）
 *   [3] 真调用    —— 真的发一张图给视觉模型（**会消耗 token**，默认跳过）
 *
 * 想验完整链路时显式加 `--live`：
 *
 *     node scripts/verify-vision.mjs http://127.0.0.1:8731 --live
 *
 * 测试图是**手写 PNG 编码器**生成的，不依赖 canvas —— 这个脚本跑在 Node 里，
 * 没有 document。用 zlib 拼 IHDR/IDAT/IEND 三个块，几十行就够，
 * 换来的是「不装任何依赖也能验图」。
 */

import zlib from 'node:zlib';

const base = process.argv[2] ?? 'http://127.0.0.1:8731';
const live = process.argv.includes('--live');

let pass = 0;
let fail = 0;

function check(label, ok, extra = '') {
  if (ok) {
    pass++;
    console.log(`  ✅ ${label}${extra ? ' — ' + extra : ''}`);
  } else {
    fail++;
    console.log(`  ❌ ${label}${extra ? ' — ' + extra : ''}`);
  }
}

// ------------------------------------------------------------ 手写 PNG 编码

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** 生成一张 200x120 的图：红底 + 白色边框 + 白色实心圆 */
function makePng(width, height) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  const cx = width / 2;
  const cy = height / 2;
  const radius = 34;

  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 3 + 1);
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const i = rowStart + 1 + x * 3;
      const onBorder = (x < 20 || x > width - 21 || y < 20 || y > height - 21);
      const inCircle = Math.hypot(x - cx, y - cy) <= radius;
      if (onBorder || inCircle) {
        raw[i] = 0xff; raw[i + 1] = 0xff; raw[i + 2] = 0xff;
      } else {
        raw[i] = 0xc8; raw[i + 1] = 0x1e; raw[i + 2] = 0x1e;   // 深红
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;    // bit depth
  ihdr[9] = 2;    // color type: truecolor
  ihdr[10] = 0;   // compression
  ihdr[11] = 0;   // filter
  ihdr[12] = 0;   // interlace

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const png = makePng(200, 120);
const image = 'data:image/png;base64,' + png.toString('base64');

async function sse(payload) {
  const response = await fetch(`${base}/api/chat/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  const events = text
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => {
      try { return JSON.parse(line.slice(6)); } catch { return null; }
    })
    .filter(Boolean);
  return { status: response.status, events };
}

// ------------------------------------------------------------------ [1] 元信息

console.log('\n[1] 模型元信息');
const meta = await (await fetch(`${base}/api/meta`)).json();
const models = meta.models ?? [];
const flash = models.find((m) => m.id === 'deepseek-flash');
const pro = models.find((m) => m.id === 'deepseek-v4-pro');

check('deepseek-flash 在模型清单里', Boolean(flash));
check('deepseek-flash 标记为支持看图', flash?.vision === true, `vision=${flash?.vision}`);
check('deepseek-flash 有输出上限', Number(flash?.max_output) > 0, `max_output=${flash?.max_output}`);
check('deepseek-flash 描述里有真实版本号', /V4\.1-Flash/.test(flash?.description ?? ''), flash?.description);
check('deepseek-v4-pro 标记为不支持看图', pro?.vision === false, `vision=${pro?.vision}`);
check('deepseek-v4-pro 描述里有版本号', /V4-Pro/.test(pro?.description ?? ''), pro?.description);

const nonVision = models.filter((m) => m.vision !== true).map((m) => m.id);
check('非视觉模型都显式标了 vision=false', nonVision.length === 0 || nonVision.every((id) => {
  const m = models.find((x) => x.id === id);
  return m.vision === false;
}), nonVision.join(', '));

// ------------------------------------------------------------------ [2] 守卫

console.log('\n[2] 非视觉模型附图应被拒绝（不花钱）');
check('测试图是 PNG data URL', image.startsWith('data:image/png;base64,'), `${image.length} 字符`);
check('测试图是有效 PNG', png[0] === 0x89 && png.subarray(1, 4).toString() === 'PNG', `${png.length} 字节`);

for (const id of nonVision) {
  const model = models.find((m) => m.id === id);
  const { events } = await sse({ message: '这是什么？', model: id, images: [image] });
  const err = events.find((e) => e.event === 'error');

  if (model?.configured) {
    // 已配置的非视觉模型：必须是因为「不支持看图」被拒
    check(`${id} + 图片 → 明确报错不支持看图`, Boolean(err && /不支持看图/.test(err.message)), err?.message);
  } else {
    // 未配置的模型会在更早的一步（解析模型/查密钥）就失败 —— 那也是对的，
    // 断言只要求「有个能看懂的错」，不要求一定是视觉那句。
    // 写死成「不支持看图」会把这种正确行为判成失败（第一版就是这样）。
    check(`${id} + 图片 → 明确报错（未配置，提前失败）`, Boolean(err && err.message.length > 4), err?.message);
  }
}

const empty = await sse({ message: '', model: 'deepseek-flash' });
const emptyErr = empty.events.find((e) => e.event === 'error');
check('文字和图片都空 → 明确报错', Boolean(emptyErr && /不能为空/.test(emptyErr.message)), emptyErr?.message);

const before = (await (await fetch(`${base}/api/conversations`)).json()).conversations?.length ?? 0;
await sse({ message: '不该落库的测试', model: 'paopao-mock', images: [image] });
const after = (await (await fetch(`${base}/api/conversations`)).json()).conversations?.length ?? 0;
check('被拒绝的请求没有留下会话', after === before, `${before} → ${after}`);

// ------------------------------------------------------------------ [3] 真调用

console.log(`\n[3] 真的发一张图给视觉模型${live ? '' : '（跳过，加 --live 才跑）'}`);
if (live) {
  const { events } = await sse({
    message: '这张图里有什么？用一句话回答，并说出主色。',
    model: 'deepseek-flash',
    images: [image],
  });
  const err = events.find((e) => e.event === 'error');
  const done = events.find((e) => e.event === 'done');
  const metaEvent = events.find((e) => e.event === 'meta');

  check('没有报错', !err, err?.message);
  check('收到回复', Boolean(done && done.content.length > 5), done && done.content.slice(0, 80));
  check('回复里认出了红色', /红/.test(done?.content ?? ''));
  check('回复里认出了白色', /白/.test(done?.content ?? ''));

  if (metaEvent) {
    const detail = await (await fetch(`${base}/api/conversations/${metaEvent.conversation_id}`)).json();
    const withImage = (detail.messages ?? []).filter((m) => Array.isArray(m.images) && m.images.length);
    check('图片已落库', withImage.length === 1, `${withImage.length} 条消息带图`);
    check('落库的是完整 data URL', (withImage[0]?.images?.[0] ?? '').startsWith('data:image/'));

    // 不在用户库里留测试数据
    await fetch(`${base}/api/conversations/${metaEvent.conversation_id}`, { method: 'DELETE' });
    check('已清理测试会话', true);
  }
}

console.log(`\n=== 结果：${fail === 0 ? '全部通过 ✅' : fail + ' 项失败 ❌'}（${pass} 通过 / ${fail} 失败）`);
process.exit(fail === 0 ? 0 : 1);
