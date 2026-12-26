/**
 * paopaoAI 后端端到端验证脚本（Node 24+ 内置 fetch）。
 * 用法：node verify.mjs [baseUrl]
 */
const base = process.argv[2] || 'http://127.0.0.1:8000';

async function sse(payload) {
  const res = await fetch(`${base}/api/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) return { events: [], httpError: `${res.status} ${await res.text()}` };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const events = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index = buffer.indexOf('\n\n');
    while (index !== -1) {
      const chunk = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const line = chunk.split('\n').find((l) => l.startsWith('data:'));
      if (line) {
        try {
          events.push(JSON.parse(line.slice(5).trim()));
        } catch {
          /* 忽略坏片段 */
        }
      }
      index = buffer.indexOf('\n\n');
    }
  }
  return { events };
}

const get = async (path) => (await fetch(`${base}${path}`)).json();
let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? '  ✅' : '  ❌'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
};

console.log(`\n=== paopaoAI 端到端验证 @ ${base} ===\n`);

// ---------------------------------------------------------------- 1. 流式
console.log('[1] 流式对话（离线自检模型）');
const { events, httpError } = await sse({
  message: '你好，帮我验证一下流式输出和聊天记录',
  model: 'paopao-mock',
  mode: 'chat',
});
if (httpError) {
  console.log('  ❌ HTTP 错误:', httpError);
  process.exit(1);
}
const kinds = events.reduce((acc, e) => ({ ...acc, [e.event]: (acc[e.event] || 0) + 1 }), {});
console.log('  事件统计:', JSON.stringify(kinds));
const meta = events.find((e) => e.event === 'meta');
const deltas = events.filter((e) => e.event === 'delta');
const done = events.find((e) => e.event === 'done');
check('收到 meta 事件', Boolean(meta), meta && `会话 ${meta.conversation_id}`);
check('收到多个 delta（真流式）', deltas.length > 5, `${deltas.length} 个分片`);
check('收到 done 事件', Boolean(done), done && `长度 ${done.content.length}`);
check('拼接后内容非空', Boolean(done && done.content.length > 20));

// ---------------------------------------------------------------- 2. 错误路径
console.log('\n[2] 未知模型应给出可读报错');
// **不再用 deepseek-flash 来测这条。** 原来这里靠「没配密钥」触发报错，
// 但一旦配好密钥，这条请求就会真的调用模型 —— 断言失败，而且还白花钱。
// 换成一个必然不存在的模型名：确定性、不联网、不消耗额度，
// 而且验的正是「模型名写错时用户能不能看懂」这个真实场景。
const errResult = await sse({ message: 'hi', model: 'definitely-not-a-real-model' });
const errEvent = errResult.events.find((e) => e.event === 'error');
check('返回 error 事件而非崩溃', Boolean(errEvent));
// 断言的意图是「报错能不能让人看懂」，不是「必须出现某个词」。
// 原先只匹配「密钥|配置」，而 401 那条实际说的是「API Key 无效或已撤销」——
// 消息本身完全可读，是用词把测试写窄了。
check(
  '报错信息可读',
  Boolean(errEvent && /密钥|配置|API Key|鉴权|未知模型|不存在|当前可用/.test(errEvent.message)),
  errEvent?.message
);

// ---------------------------------------------------------------- 3. 落库
console.log('\n[3] 聊天记录持久化');
const conversationId = done.conversation_id;
const list = await get('/api/conversations');
check('会话出现在列表中', list.conversations.some((c) => c.id === conversationId));
const first = list.conversations.find((c) => c.id === conversationId);
check('标题由首句话自动生成', Boolean(first && first.title && first.title !== '新对话'), first?.title);
const detail = await get(`/api/conversations/${conversationId}`);
check('消息角色为 user → assistant',
  detail.messages.map((m) => m.role).join(',') === 'user,assistant',
  detail.messages.map((m) => m.role).join(' → '));
check('助手消息记录了模型名', detail.messages[1]?.model === 'paopao-mock');

// ---------------------------------------------------------------- 4. 多轮
console.log('\n[4] 多轮续聊（上下文延续）');
const second = await sse({
  message: '再补充一句话',
  model: 'paopao-mock',
  conversation_id: conversationId,
});
const meta2 = second.events.find((e) => e.event === 'meta');
check('复用同一会话而非新建', meta2?.conversation_id === conversationId);
check('标记为非新会话', meta2?.is_new_conversation === false);
const detail2 = await get(`/api/conversations/${conversationId}`);
check('消息累计到 4 条', detail2.messages.length === 4, `${detail2.messages.length} 条`);

// ---------------------------------------------------------------- 5. 其他接口
console.log('\n[5] 元信息与统计接口');
const metaAll = await get('/api/meta');
check('模型目录非空', Array.isArray(metaAll.models) && metaAll.models.length > 0,
  metaAll.models.map((m) => m.id).join(', '));
check('模式含 chat 与 agent', metaAll.modes.map((m) => m.id).sort().join(',') === 'agent,chat');
check('配置视图不含密钥字段', !JSON.stringify(metaAll.settings).toLowerCase().includes('api_key'));
const stats = await get('/api/memory/stats');
check('统计接口可用', stats.messages >= 4, `${stats.conversations} 会话 / ${stats.messages} 消息`);

// ---------------------------------------------------------------- 6. 清理
console.log('\n[6] 清理测试数据');
const del = await fetch(`${base}/api/conversations/${conversationId}`, { method: 'DELETE' });
check('删除会话成功', del.ok);
const after = await get('/api/conversations');
check('会话已从列表移除', !after.conversations.some((c) => c.id === conversationId));

console.log(`\n=== 结果：${failures === 0 ? '全部通过 ✅' : `${failures} 项失败 ❌`} ===\n`);
process.exit(failures === 0 ? 0 : 1);
