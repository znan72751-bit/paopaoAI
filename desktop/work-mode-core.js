// Decisions about when to look and when to interrupt are independent of Electron.
function pixelDifference(a, b) {
  if (!a || !b || a.length !== b.length) return 1;
  let changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 20) changed++;
  }
  return changed / Math.max(1, a.length / 4);
}

function normalizeAdvice(raw) {
  const text = (value, limit = 240) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
  const category = ['color', 'layout', 'typography', 'workflow', 'other'].includes(raw?.category) ? raw.category : 'other';
  return {
    shouldSuggest: raw?.should_suggest === true,
    confidence: Number.isFinite(raw?.confidence) ? Math.max(0, Math.min(1, raw.confidence)) : 0,
    category, scene: text(raw?.scene, 100), location: text(raw?.location, 60),
    issue: text(raw?.issue), suggestion: text(raw?.suggestion), spoken: text(raw?.spoken, 160),
    palette: Array.isArray(raw?.palette) ? raw.palette.filter(x => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x)).slice(0, 5) : [],
  };
}

class WorkModeSession {
  constructor({ capture, analyze, emit, canAnalyze = () => true, now = Date.now, intervalMs = 20000, cooldownMs = 120000 }) {
    Object.assign(this, { capture, analyze, emit, canAnalyze, now, intervalMs, cooldownMs });
    this.active = false; this.epoch = 0; this.busy = false;
    this.lastAnalysis = -Infinity; this.lastSuggestion = -Infinity;
    this.recent = new Map(); this.history = [];
  }
  start(goal = '') {
    this.active = true; this.goal = String(goal || '').slice(0, 500); this.epoch++;
    this.previous = this.analyzed = null; this.stableSince = this.now();
    this.pendingSince = this.now(); this.holdUntil = 0; this.checks = 0;
    this.lastAnalysis = this.lastSuggestion = -Infinity;
    this.recent.clear(); this.history = [];
    this.emit({type:'status', phase:'watching', text:'本地观察中 · 画面稳定后分析'});
  }
  stop() {
    this.active = false; this.epoch++; this.abort?.abort(); this.abort = null;
    this.previous = this.analyzed = null; this.history = []; this.recent.clear();
    this.emit({type:'status', phase:'off', text:'工作模式已关闭，停止读取桌面'});
  }
  interrupt() { this.epoch++; this.abort?.abort(); this.abort = null; this.holdUntil = this.now() + 15000; }
  async tick({ force = false, question = '' } = {}) {
    if (!this.active || this.busy || (!force && this.now() < (this.holdUntil || 0))) return {ok:false, reason:'busy'};
    this.busy = true;
    const epoch = this.epoch;
    this.abort = new AbortController();
    const signal = this.abort.signal;
    try {
      if (!force && !this.canAnalyze()) {
        this.stableSince = this.now();
        this.emit({type:'status',phase:'watching',text:'本地模型正在处理其他任务，完成后继续自动观察…'});
        return {ok:true};
      }
      const frames = await this.capture({force});
      if (!this.active || epoch !== this.epoch) return {ok:false};
      if (!frames.length) { this.previous = null; this.emit({type:'status', phase:'watching', text:'屏幕锁定或暂不可读取，等待恢复'}); return {ok:true}; }
      const fingerprint = Buffer.concat(frames.map(frame => frame.fingerprint));
      if (pixelDifference(this.previous, fingerprint) > 0.015) this.stableSince = this.now();
      this.previous = fingerprint;
      const changed = pixelDifference(this.analyzed, fingerprint) >= 0.015;
      if (changed && this.pendingSince == null) this.pendingSince = this.now();
      // Editing continuously must not postpone observation forever. Prefer a quiet
      // frame, but inspect the latest frame after at most twelve seconds of changes.
      if (!force && (!changed || this.now() - this.lastAnalysis < this.intervalMs ||
        (this.now() - this.stableSince < 2500 && this.now() - this.pendingSince < 12000))) return {ok:true};
      this.lastAnalysis = this.now();
      this.emit({type:'status', phase:'analyzing', text:question ? '正在本地看图回答…' : '正在本地分析当前桌面…'});
      // Only the frame sent for inference needs the assistant windows hidden.
      // Lightweight change detection above never flashes the user's windows.
      const analysisFrames = force ? frames : await this.capture({forAnalysis:true});
      if (!this.active || epoch !== this.epoch || !analysisFrames.length) return {ok:false};
      const raw = await this.analyze({frames:analysisFrames, goal:this.goal, question, history:this.history, signal});
      if (!this.active || epoch !== this.epoch) return {ok:false};
      this.analyzed = fingerprint;
      this.pendingSince = null; this.checks++;
      const advice = normalizeAdvice(raw);
      const identity = advice.category + ':' + advice.location + ':' + advice.issue.replace(/[\s，。！？、：]/g, '').slice(0, 28);
      const recent = this.recent.get(identity) ?? -Infinity;
      const shouldNotify = question || (advice.shouldSuggest && advice.confidence >= 0.8 && advice.issue && advice.suggestion &&
        this.now() - this.lastSuggestion >= this.cooldownMs && this.now() - recent >= 600000);
      if (shouldNotify && (advice.suggestion || advice.spoken)) {
        this.lastSuggestion = this.now(); this.recent.set(identity, this.now());
        this.history.push({question:question || '主动建议', answer:advice.suggestion, issue:advice.issue});
        this.history = this.history.slice(-4);
        this.emit({type:'advice', ...advice, manual:Boolean(force), question, timestamp:this.now()});
      }
      this.emit({type:'status', phase:'watching', checks:this.checks, checkedAt:this.now(),
        text:'已检查 ' + this.checks + ' 次 · ' + (advice.scene || '暂无需要提醒的问题')});
      return {ok:true, advice};
    } catch (error) {
      if (this.active && epoch === this.epoch && error.name !== 'AbortError') {
        this.emit({type:'error', text:error.message});
      }
      return {ok:false, reason:error.message};
    } finally { this.busy = false; if (epoch === this.epoch) this.abort = null; }
  }
}
module.exports = { pixelDifference, normalizeAdvice, WorkModeSession };
