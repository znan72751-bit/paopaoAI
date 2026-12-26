/**
 * 定时任务的端到端验证。
 *
 * 用法：node verify-tasks.mjs <baseUrl>
 *
 * 注意：会真实调用模型。测试环境请确保默认模型是 paopao-mock，
 * 否则会消耗真实额度。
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const json = async (path, init) => {
  const res = await fetch(BASE + path, {
    headers: { 'content-type': 'application/json' },
    ...init,
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* 无 body */
  }
  return { status: res.status, body };
};

console.log('[1] 初始状态');
{
  const { status, body } = await json('/api/tasks');
  check('GET /api/tasks 返回 200', status === 200, `status=${status}`);
  check('任务列表为空', Array.isArray(body?.tasks) && body.tasks.length === 0);
  check('暴露了调度器状态', typeof body?.scheduler?.running === 'boolean',
    `running=${body?.scheduler?.running} 每 ${body?.scheduler?.check_interval_seconds}s 检查`);
}

console.log('\n[2] 参数校验');
{
  const empty = await json('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({ name: '空的', prompt: '   ', interval_minutes: 5 }),
  });
  check('空提示词被拒', empty.status === 400, empty.body?.detail);

  const badInterval = await json('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({ name: '间隔错', prompt: '写一句话', interval_minutes: 0 }),
  });
  check('间隔为 0 被拒', badInterval.status === 400, badInterval.body?.detail);
}

console.log('\n[3] 新建任务');
let taskId = null;
{
  const { status, body } = await json('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({
      name: 'e2e 任务',
      prompt: '用一句话说明你是谁。',
      interval_minutes: 60,
    }),
  });
  check('POST 返回 201', status === 201, `status=${status}`);
  check('返回了 id', Boolean(body?.id), body?.id);
  check('新任务默认启用', body?.enabled === true);
  check('run_count 从 0 开始', body?.run_count === 0, `${body?.run_count}`);
  check('last_run_at 为空', !body?.last_run_at, String(body?.last_run_at));
  taskId = body?.id;
}

console.log('\n[4] 手动跑一次（与调度器共用同一段逻辑）');
{
  const t0 = Date.now();
  const { status, body } = await json(`/api/tasks/${taskId}/run`, { method: 'POST' });
  check('run 返回 200', status === 200, `status=${status}`);
  check('执行成功', body?.ok === true, body?.error ?? '');
  check('拿到了模型输出', typeof body?.result === 'string' && body.result.length > 0,
    (body?.result ?? '').slice(0, 40).replace(/\n/g, ' '));
  console.log(`    （耗时 ${Date.now() - t0} ms）`);

  const one = await json(`/api/tasks`);
  const t = one.body?.tasks?.[0];
  check('last_run_at 已记录', Boolean(t?.last_run_at), String(t?.last_run_at));
  check('run_count 变成 1', t?.run_count === 1, `${t?.run_count}`);
  check('结果预览已存下', (t?.result_preview ?? '').length > 0);
  check('没有错误', !t?.last_error, String(t?.last_error));
}

console.log('\n[5] 停用后不应被调度器挑中');
{
  const off = await json(`/api/tasks/${taskId}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled: false }),
  });
  check('PATCH 返回 200', off.status === 200, `status=${off.status}`);
  check('已变为停用', off.body?.enabled === false);
}

console.log('\n[6] 调度器自动触发（新建一个更短的任务，等它自己跑）');
{
  const made = await json('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({
      name: '调度器自动触发测试',
      prompt: '说一句「自动触发成功」。',
      interval_minutes: 1,
    }),
  });
  const autoId = made.body?.id;
  check('新建了测试任务', Boolean(autoId), autoId);

  // 新任务没有 last_run_at，下一轮 tick 必然执行。
  // 检查间隔 20 秒，留 45 秒余量。
  process.stdout.write('    等待调度器自己触发（最多 45 秒）');
  let ran = false;
  for (let i = 0; i < 45; i += 1) {
    await sleep(1000);
    process.stdout.write('.');
    const list = await json('/api/tasks');
    const t = list.body?.tasks?.find((x) => x.id === autoId);
    if (t?.run_count > 0) {
      ran = true;
      break;
    }
  }
  process.stdout.write('\n');
  check('调度器在无人干预下执行了任务', ran);

  await json(`/api/tasks/${autoId}`, { method: 'DELETE' });
}

console.log('\n[7] 删除');
{
  const { status } = await json(`/api/tasks/${taskId}`, { method: 'DELETE' });
  check('DELETE 返回 200', status === 200, `status=${status}`);
  const missing = await json(`/api/tasks/${taskId}`, { method: 'DELETE' });
  check('再删返回 404', missing.status === 404, `status=${missing.status}`);
  const after = await json('/api/tasks');
  check('列表已空', after.body?.tasks?.length === 0, `${after.body?.tasks?.length}`);
}

console.log(`\n=== 结果：${fail === 0 ? '全部通过 ✅' : `${fail} 项失败 ❌`}（${pass} 通过 / ${fail} 失败）`);
process.exitCode = fail === 0 ? 0 : 1;
