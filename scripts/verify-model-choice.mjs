/**
 * 启动时选哪个模型的规则验证。
 *
 * 这个脚本能存在，是因为那段逻辑被抽成了纯函数
 * （apps/web/src/lib/model-choice.js）。原先它埋在 main.js 的 loadMeta()
 * 里，而 loadMeta 没有导出 —— 要验证它只能启动整个应用看结果，
 * 「自动切换」那条规则的边界情况根本测不到。
 *
 * 零依赖，不需要后端：node scripts/verify-model-choice.mjs
 */

import { pickStartupModel } from '../apps/web/src/lib/model-choice.js';

const M = (id, provider, configured = true) => ({ id, provider, configured, label: id });
const REAL = [
  M('deepseek-chat', 'deepseek'),
  M('deepseek-reasoner', 'deepseek'),
  M('paopao-mock', 'mock'),
];
const ONLY_MOCK = [M('deepseek-chat', 'deepseek', false), M('paopao-mock', 'mock')];

let pass = 0;
let fail = 0;
const check = (label, ok, extra = '') => {
  if (ok) {
    pass += 1;
    console.log(`  ✅ （${label}）${extra ? ' — ' + extra : ''}`);
  } else {
    fail += 1;
    console.log(`  ❌ ${label}${extra ? ' — ' + extra : ''}`);
  }
};

console.log('启动模型选择规则');

// 这是这条规则存在的理由：用户先在没有 Key 的环境用过，选中自检模型；
// 后来填好 Key 重启，状态栏已显示「N 个模型可用」但选择器还停在自检模型上。
let r = pickStartupModel({ saved: 'paopao-mock', models: REAL, defaultModel: 'deepseek-chat' });
check('自检模型 + 有真实模型 → 自动切到默认',
  r.model === 'deepseek-chat' && r.autoSwitched === true, r.model);

// 但用户主动选过的真实模型一律不动 —— 可能是为了控成本特意选的
r = pickStartupModel({ saved: 'deepseek-reasoner', models: REAL, defaultModel: 'deepseek-chat' });
check('用户选的真实模型 → 保持不动',
  r.model === 'deepseek-reasoner' && r.autoSwitched === false, r.model);

r = pickStartupModel({ saved: 'paopao-mock', models: ONLY_MOCK, defaultModel: 'deepseek-chat' });
check('没有真实模型 → 保持自检模型',
  r.model === 'paopao-mock' && r.autoSwitched === false, r.model);
check('并且如实报告 hasRealModel=false', r.hasRealModel === false);

r = pickStartupModel({ saved: 'deepseek-reasoner', models: ONLY_MOCK, defaultModel: 'deepseek-chat' });
check('上次的选择已不可用 → 走兜底', r.model === 'paopao-mock', r.model);

r = pickStartupModel({ saved: null, models: REAL, defaultModel: 'deepseek-chat' });
check('首次打开 → 默认模型', r.model === 'deepseek-chat', r.model);

r = pickStartupModel({ saved: 'paopao-mock', models: [], defaultModel: '' });
check('模型清单为空也不崩', r.model === '' && r.autoSwitched === false);

r = pickStartupModel({
  saved: 'paopao-mock',
  models: [M('deepseek-chat', 'deepseek', false), M('deepseek-reasoner', 'deepseek')],
  defaultModel: 'deepseek-chat',
});
check('默认模型未配置时，退到另一个已配置的真实模型',
  r.model === 'deepseek-reasoner', r.model);

console.log(`\n=== 结果：${fail === 0 ? '全部通过 ✅' : `${fail} 项失败 ❌`}（${pass} 通过 / ${fail} 失败）`);
process.exitCode = fail === 0 ? 0 : 1;
