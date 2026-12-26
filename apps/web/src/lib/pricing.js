/**
 * 定价与花费估算。
 *
 * 数据来源：DeepSeek 官方价目表 https://api-docs.deepseek.com/quick_start/pricing
 * **价格会变**，这里是 2026-10 抓取的快照。要核对最新的，看上面那个链接。
 *
 * 为什么不放在后端算：定价会变，而已经发生的用量不会变。
 * 把两者揉在一起的话，某天厂商调价会让你的历史账单跟着变 —— 那是错的。
 * 所以后端只记 token，换算放在这里，改价格只需要改这个文件。
 */

/** 每 100 万 token 的价格，单位美元。off = 谷时（峰时的一半） */
export const PRICES = {
  'deepseek-flash': {
    inputMiss: { peak: 0.3, off: 0.15 },
    inputHit: { peak: 0.006, off: 0.003 },
    output: { peak: 1.2, off: 0.6 },
  },
  'deepseek-v4-pro': {
    inputMiss: { peak: 1.32, off: 0.66 },
    inputHit: { peak: 0.044, off: 0.022 },
    output: { peak: 3.96, off: 1.98 },
  },
  // 离线自检模型不联网、不消耗额度
  'paopao-mock': {
    inputMiss: { peak: 0, off: 0 },
    inputHit: { peak: 0, off: 0 },
    output: { peak: 0, off: 0 },
  },
};

/** 官方说明里的峰时（UTC）。其余时间都是谷时，价格为峰时的一半。 */
const PEAK_WINDOWS_UTC = [
  [1, 4], // 01:00 - 04:00
  [6, 10], // 06:00 - 10:00
];

/**
 * 某个时刻是不是峰时。
 *
 * 官方定义：峰时 = 周一到周五的 01:00-04:00 与 06:00-10:00（UTC），
 * 不含中国法定假日。**法定假日这里算不了** —— 需要一份节假日表，
 * 而且每年都变。所以这个方法会把假日误判成峰时（也就是估得偏高）。
 * 界面上的数字本来就标注为「上限估算」，这个偏差方向是安全的。
 */
export function isPeak(date = new Date()) {
  const day = date.getUTCDay(); // 0=周日
  if (day === 0 || day === 6) return false;
  const hour = date.getUTCHours();
  return PEAK_WINDOWS_UTC.some(([from, to]) => hour >= from && hour < to);
}

/**
 * 估算花费。
 *
 * 刻意按**峰时价**算 —— 拿到的是一个上限。实际大概率更便宜（谷时半价，
 * 而且大部分时段都是谷时）。宁可高估也不低估：账单比预期少是惊喜，
 * 比预期多是惊吓。
 *
 * @param {Array<{model: string, prompt_tokens: number, completion_tokens: number}>} byModel
 * @returns {{usd: number, cny: number, breakdown: Array}}
 */
export function estimateCost(byModel, { usdToCny = 7.1 } = {}) {
  const breakdown = [];
  let usd = 0;

  for (const row of byModel ?? []) {
    const price = PRICES[row.model];
    const prompt = row.prompt_tokens ?? 0;
    const completion = row.completion_tokens ?? 0;

    if (!price) {
      // 不认识的模型不瞎猜价格，如实标出来
      breakdown.push({
        model: row.model,
        known: false,
        prompt,
        completion,
        usd: 0,
      });
      continue;
    }

    // 没有缓存命中的统计，所以一律按未命中价算（偏保守）
    const inputCost = (prompt / 1_000_000) * price.inputMiss.peak;
    const outputCost = (completion / 1_000_000) * price.output.peak;
    const subtotal = inputCost + outputCost;
    usd += subtotal;
    breakdown.push({
      model: row.model,
      known: true,
      prompt,
      completion,
      usd: subtotal,
    });
  }

  return { usd, cny: usd * usdToCny, breakdown };
}

/** 把 token 数写成好读的形式 */
export function formatTokens(n) {
  const value = Number(n) || 0;
  if (value < 1000) return String(value);
  if (value < 1_000_000) return `${(value / 1000).toFixed(1)}k`;
  return `${(value / 1_000_000).toFixed(2)}M`;
}

/** 把金额写成好读的形式。金额很小的时候多留几位，否则全是 0.00 */
export function formatMoney(usd, cny) {
  const u = usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2);
  const c = cny < 0.01 ? cny.toFixed(4) : cny.toFixed(2);
  return `$${u}  ≈ ¥${c}`;
}
