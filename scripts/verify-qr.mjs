/**
 * 配对二维码的端到端验证。
 *
 * 要证明的是一条完整的链：
 *     /api/lan 给出的链接  ==  二维码扫出来的内容
 *
 * 为什么非要解码这一步：二维码的编码（Reed-Solomon 纠错、掩码选择、
 * 矩阵布局）很容易写出「看着像二维码但扫不出来」的东西，而那种错误
 * **光看是发现不了的**。所以这里用两个互相独立的实现：
 *     segno（后端用来生成）   生成
 *     OpenCV（验证时用来解码） 解码
 * 解出来的字符串必须和 /api/lan 给的链接一字不差。
 *
 * 中间还要把 SVG 光栅化 —— 手机相机拍的是像素，不是矢量。
 *
 * 用法：node scripts/verify-qr.mjs <baseUrl> <workspacePython>
 */

import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

const BASE = process.argv[2] ?? 'http://127.0.0.1:8011';
// 有 OpenCV 的那个 Python（不是项目 venv —— cv2 只用于验证，不进打包运行时）
const CV_PY = process.argv[3];

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const tmp = path.join(os.tmpdir(), `paopao-qr-${Date.now()}`);
mkdirSync(tmp, { recursive: true });

let pass = 0;
let fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  ✅ ${label}${detail ? ' — ' + detail : ''}`); }
  else { fail += 1; console.log(`  ❌ ${label}${detail ? ' — ' + detail : ''}`); }
};

console.log(`  后端 ${BASE}`);

// ---------------------------------------------------------------- 1. 拿链接
const lanRes = await fetch(`${BASE}/api/lan`);
const lan = await lanRes.json();
const expected = lan.urls?.[0] ?? '';
check('/api/lan 给出了配对链接', /^http:\/\/[\d.]+:\d+\/\?token=[0-9a-f]{16,}$/.test(expected), expected);

// ---------------------------------------------------------------- 2. 拿二维码
const qrRes = await fetch(`${BASE}/api/lan/qr.svg`);
const svg = await qrRes.text();
check('二维码接口返回 SVG', qrRes.status === 200 && /svg/i.test(qrRes.headers.get('content-type') ?? ''));
check('SVG 里是矢量矩形（不是空文件）', svg.includes('<svg') && svg.length > 500, `${svg.length} 字节`);
check('二维码响应禁止缓存', (qrRes.headers.get('cache-control') ?? '').includes('no-store'));

// 二维码里含令牌，不该出现在能被缓存或探测的地方
check('SVG 本身不含明文令牌', !svg.includes(lan.token));

// ---------------------------------------------------------------- 3. 光栅化
const svgPath = path.join(tmp, 'qr.svg');
const pngPath = path.join(tmp, 'qr.png');
writeFileSync(svgPath, svg, 'utf8');

execFileSync(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars',
  `--user-data-dir=${path.join(tmp, 'prof')}`,
  '--window-size=520,520', '--virtual-time-budget=3000',
  '--screenshot=' + pngPath,
  `file:///${svgPath.replace(/\\/g, '/')}`,
], { stdio: 'ignore' });

// ---------------------------------------------------------------- 4. 解码
const decoder = `
import cv2, sys
img = cv2.imread(sys.argv[1])
if img is None:
    print(''); sys.exit(0)
det = cv2.QRCodeDetector()
data, pts, _ = det.detectAndDecode(img)
print(data)
`;
const decoderPath = path.join(tmp, 'decode.py');
writeFileSync(decoderPath, decoder, 'utf8');

let decoded = '';
try {
  decoded = execFileSync(CV_PY, [decoderPath, pngPath], { encoding: 'utf8' }).trim();
} catch (error) {
  console.log(`  （解码器执行失败：${error.message.split('\n')[0]}）`);
}

check('二维码能被独立实现解码出来', decoded.length > 0, decoded.slice(0, 56) || '（没解出内容）');
check('**扫出来的内容与 /api/lan 给的链接一致**', decoded === expected,
  decoded === expected ? '' : `\n      期望 ${expected}\n      实际 ${decoded}`);

// ---------------------------------------------------------------- 5. 权限
const lanIp = (lan.addresses ?? [])[0];
if (lanIp) {
  const remote = await fetch(`http://${lanIp}:${new URL(BASE).port}/api/lan/qr.svg`, {
    headers: { 'x-paopao-token': lan.token },
  }).catch(() => null);
  check('局域网即使带正确令牌也拿不到二维码', remote?.status === 403, `HTTP ${remote?.status}`);
}

rmSync(tmp, { recursive: true, force: true });

console.log(`\n=== 结果：${fail === 0 ? '全部通过 ✅' : `${fail} 项失败 ❌`}（${pass} 通过 / ${fail} 失败）`);
process.exitCode = fail === 0 ? 0 : 1;
