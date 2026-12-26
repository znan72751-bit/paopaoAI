/**
 * 资料库接口的端到端验证。
 *
 * 用法：node verify-library.mjs <baseUrl>
 */

const BASE = process.argv[2] ?? 'http://127.0.0.1:8001';

let pass = 0;
let fail = 0;
const check = (label, ok, extra = '') => {
  if (ok) {
    pass += 1;
    console.log(`  ✅ ${label}${extra ? ' — ' + extra : ''}`);
  } else {
    fail += 1;
    console.log(`  ❌ ${label}${extra ? ' — ' + extra : ''}`);
  }
};

const json = async (path, init) => {
  const res = await fetch(BASE + path, {
    headers: { 'content-type': 'application/json' },
    ...init,
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* 可能没有 body */
  }
  return { status: res.status, body };
};

console.log('[1] 空列表');
{
  const { status, body } = await json('/api/library');
  check('GET /api/library 返回 200', status === 200, `status=${status}`);
  check('列表为空数组', Array.isArray(body?.files) && body.files.length === 0);
  check('响应带 max_bytes 上限', typeof body?.max_bytes === 'number', `${body?.max_bytes}`);
}

console.log('\n[2] 存入一个文本文件');
const CONTENT = 'export function hello() {\n  return "你好";\n}\n';
let fileId = null;
{
  const { status, body } = await json('/api/library', {
    method: 'POST',
    body: JSON.stringify({ name: 'greet.js', content: CONTENT }),
  });
  check('POST 返回 201', status === 201, `status=${status}`);
  check('返回了 id', Boolean(body?.id), body?.id);
  check('size 按 UTF-8 字节算', body?.size === Buffer.byteLength(CONTENT, 'utf8'), `${body?.size}`);
  fileId = body?.id;
}

console.log('\n[3] 列表里不应带正文');
{
  const { body } = await json('/api/library');
  check('列表有 1 个文件', body?.files?.length === 1, `${body?.files?.length}`);
  const item = body?.files?.[0];
  check('含文件名', item?.name === 'greet.js', item?.name);
  check('含预览字段', typeof item?.preview === 'string' && item.preview.length > 0);
  // 这是关键：列表接口不能把 256KB 的正文全塞回来
  check('不含 content 字段', item && !('content' in item), Object.keys(item ?? {}).join(','));
}

console.log('\n[4] 按 id 读正文');
{
  const { status, body } = await json(`/api/library/${fileId}`);
  check('GET 返回 200', status === 200, `status=${status}`);
  check('正文与存入一致', body?.content === CONTENT);
}

console.log('\n[5] 超限拒绝');
{
  const big = 'x'.repeat(300 * 1024);
  const { status, body } = await json('/api/library', {
    method: 'POST',
    body: JSON.stringify({ name: 'big.txt', content: big }),
  });
  check('超限返回 413', status === 413, `status=${status}`);
  check('错误信息说清了大小和上限', /超过/.test(body?.detail ?? ''), body?.detail);
  const after = await json('/api/library');
  check('超限的文件没有被写进去', after.body?.files?.length === 1, `${after.body?.files?.length}`);
}

console.log('\n[6] 不存在的 id');
{
  const one = await json('/api/library/deadbeef0000');
  check('GET 不存在返回 404', one.status === 404, `status=${one.status}`);
  const two = await json('/api/library/deadbeef0000', { method: 'DELETE' });
  check('DELETE 不存在返回 404', two.status === 404, `status=${two.status}`);
}

console.log('\n[7] 删除');
{
  const { status } = await json(`/api/library/${fileId}`, { method: 'DELETE' });
  check('DELETE 返回 200', status === 200, `status=${status}`);
  const after = await json('/api/library');
  check('列表回到空', after.body?.files?.length === 0, `${after.body?.files?.length}`);
}

console.log(`\n=== 结果：${fail === 0 ? '全部通过 ✅' : `${fail} 项失败 ❌`}（${pass} 通过 / ${fail} 失败）`);
process.exitCode = fail === 0 ? 0 : 1;
