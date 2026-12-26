/**
 * 启动时该选哪个模型。
 *
 * 为什么要单独抽成纯函数：这段逻辑原本埋在 main.js 的 loadMeta() 里，
 * 而 loadMeta 没有导出 —— 要验证它只能靠「启动整个应用然后看结果」，
 * 边界情况（尤其是那条自动切换规则）根本测不到。
 * 抽出来之后就是纯函数，可以直接喂数据断言。
 */

/**
 * @param {object} input
 * @param {string|null} input.saved        上次选的模型 id（存在 localStorage 里）
 * @param {Array} input.models             后端给的模型清单
 * @param {string} input.defaultModel      后端建议的默认模型
 * @returns {{model: string, autoSwitched: boolean, hasRealModel: boolean}}
 */
export function pickStartupModel({ saved, models, defaultModel }) {
  const all = models ?? [];
  const usable = all.filter((m) => m.configured);
  const savedOk = usable.some((m) => m.id === saved);

  const fallback =
    usable.find((m) => m.id === defaultModel)?.id ??
    usable.find((m) => m.provider !== 'mock')?.id ??
    usable[0]?.id ??
    all[0]?.id ??
    '';

  // 自动切换规则，刻意做得克制。
  //
  // 场景：用户先在没有 Key 的环境里用过，选中的是离线自检模型；
  // 后来填好 Key 重启，状态栏已经显示「N 个模型可用」，但选择器还停在
  // 自检模型上 —— 看起来像「模型还是没回来」，实际得手动切一下。
  //
  // 只有**被选中的是 mock（本质是兜底，不是偏好）**且**现在确实有真实
  // 模型可用**时才自动切。用户主动选过的真实模型一律不动 ——
  // 他可能是为了控成本特意选的。
  const savedIsFallback = /mock/i.test(saved ?? '');
  const hasRealModel = usable.some((m) => m.provider !== 'mock');
  const autoSwitched = savedOk && savedIsFallback && hasRealModel;

  return {
    model: autoSwitched || !savedOk ? fallback : saved,
    autoSwitched,
    hasRealModel,
  };
}
