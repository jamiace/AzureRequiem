import { STALL } from './StallWatch';
/**
 * 第 43.91 版（使用者指定）：完整的效能錄製。
 *   每一幀記錄：CPU 各段耗時（主迴圈、模擬的各個子系統、繪圖、HUD、音效……）、幀間隔、繪圖呼叫數與三角形數、
 *   場上物件數量（飛機、飛彈、砲彈、粒子……）、JS 記憶體、長任務（>50 ms 的主執行緒卡頓）。
 *   GPU 各 pass 的耗時由 GpuCapture 一起記錄（瀏覽器支援時），匯出時合併成同一份 JSON。
 *   沒在錄製時 ps()／pb()／pe() 幾乎沒有成本（只檢查一個布林）。
 */
export interface PerfFrame {
  i: number;            // 第幾幀
  t: number;            // performance.now()（ms）
  dt: number;           // 和上一幀的間隔（ms）
  sim?: number;         // 模擬時間（秒）
  cpu: Record<string, number>;      // 各段 CPU 耗時（ms），巢狀的段會重複計入外層
  n: Record<string, number>;        // 數量（物件、繪圖呼叫、三角形……）
  heap?: number;        // JS heap（MB，Chrome 才有）
  long?: number;        // 這一幀期間的長任務總長（ms）
  tag?: string;         // 這一幀發生的事（階段變化等）
}

class PerfRec {
  on = false;
  frames: PerfFrame[] = [];
  marks: { t: number; sim?: number; text: string }[] = [];
  private cur: PerfFrame | null = null;
  private open: Record<string, number> = {};
  private lastT = 0;
  private longAcc = 0;
  private obs: PerformanceObserver | null = null;
  readonly max = 36000;      // 60 fps 約 10 分鐘
  startedAt = 0;

  start() {
    this.frames.length = 0; this.marks.length = 0; this.cur = null; this.open = {}; this.lastT = 0; this.longAcc = 0;
    this.on = true; this.startedAt = performance.now();
    try {
      this.obs?.disconnect();
      this.obs = new PerformanceObserver((list) => { for (const e of list.getEntries()) this.longAcc += e.duration; });
      this.obs.observe({ entryTypes: ['longtask'] });
    } catch { this.obs = null; }
  }
  stop() { this.endFrame(); this.on = false; this.obs?.disconnect(); this.obs = null; }

  beginFrame(t: number, simTime?: number) {
    if (!this.on) return;
    this.endFrame();
    if (this.frames.length >= this.max) { this.stop(); return; }
    this.cur = { i: this.frames.length, t, dt: this.lastT ? t - this.lastT : 0, sim: simTime, cpu: {}, n: {} };
    this.lastT = t;
    this.open = {};
    this.pb('frame');
  }
  endFrame() {
    const f = this.cur; if (!f) return;
    this.pe('frame');
    const m = (performance as any).memory; if (m) f.heap = Math.round(m.usedJSHeapSize / 1048576 * 10) / 10;
    if (this.longAcc > 0) { f.long = Math.round(this.longAcc); this.longAcc = 0; }
    for (const k in f.cpu) f.cpu[k] = Math.round(f.cpu[k] * 1000) / 1000;
    this.frames.push(f); this.cur = null;
  }
  // 第 44.83 版：各段計時一直開著（只是 performance.now），卡頓記錄（StallWatch）每格都拿得到各段花了多久
  private so: Record<string, number> = {};
  pb(name: string) { const t = performance.now(); this.so[name] = t; if (this.cur) this.open[name] = t; }
  pe(name: string) {
    const t = performance.now(), s0 = this.so[name];
    if (s0 !== undefined) { STALL.seg(name, t - s0); delete this.so[name]; }
    const f = this.cur; if (!f) return;
    const s = this.open[name]; if (s === undefined) return;
    f.cpu[name] = (f.cpu[name] ?? 0) + t - s; delete this.open[name];
  }
  count(name: string, v: number) { if (this.cur) this.cur.n[name] = v; }
  tag(text: string, simTime?: number) {
    if (!this.on) return;
    this.marks.push({ t: performance.now(), sim: simTime, text });
    if (this.cur) this.cur.tag = this.cur.tag ? this.cur.tag + ' | ' + text : text;
  }
  get status() {
    if (this.on) return '錄製中：' + this.frames.length + ' 幀（' + ((performance.now() - this.startedAt) / 1000).toFixed(0) + ' 秒，最多 10 分鐘）';
    return this.frames.length ? '已錄製 ' + this.frames.length + ' 幀，可以匯出' : '尚未錄製';
  }

  /** 統計：每一段的平均、中位數、p95、p99、最大；最慢的 40 幀；幀時間分布 */
  summary() {
    const F = this.frames.filter((f) => f.dt > 0);
    const q = (a: number[], p: number) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))] * 1000) / 1000; };
    const stat = (a: number[]) => ({ avg: a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 1000) / 1000 : 0, p50: q(a, 0.5), p95: q(a, 0.95), p99: q(a, 0.99), max: q(a, 1), frames: a.length });
    const keys = new Set<string>(); for (const f of F) for (const k in f.cpu) keys.add(k);
    const cpu: Record<string, ReturnType<typeof stat>> = {};
    for (const k of keys) cpu[k] = stat(F.map((f) => f.cpu[k] ?? 0));
    const nk = new Set<string>(); for (const f of F) for (const k in f.n) nk.add(k);
    const counts: Record<string, ReturnType<typeof stat>> = {};
    for (const k of nk) counts[k] = stat(F.map((f) => f.n[k] ?? 0));
    const dts = F.map((f) => f.dt);
    const hist: Record<string, number> = { '<=17ms': 0, '17-25ms': 0, '25-33ms': 0, '33-50ms': 0, '50-100ms': 0, '>100ms': 0 };
    for (const d of dts) hist[d <= 17.5 ? '<=17ms' : d <= 25 ? '17-25ms' : d <= 33.4 ? '25-33ms' : d <= 50 ? '33-50ms' : d <= 100 ? '50-100ms' : '>100ms']++;
    const worst = [...F].sort((a, b) => b.dt - a.dt).slice(0, 40);
    const dur = F.length ? (F[F.length - 1].t - F[0].t) / 1000 : 0;
    return { seconds: Math.round(dur * 10) / 10, avgFps: dur > 0 ? Math.round(F.length / dur * 10) / 10 : 0, frameMs: stat(dts), frameHistogram: hist, cpu, counts,
      longTasksMs: F.reduce((s, f) => s + (f.long ?? 0), 0), heapMB: stat(F.filter((f) => f.heap !== undefined).map((f) => f.heap!)), worstFrames: worst };
  }
}

export const PERF = new PerfRec();
/** 量一段程式（錄製中才計時） */
export function ps<T>(name: string, fn: () => T): T {
  if (!PERF.on) return fn();
  PERF.pb(name);
  try { return fn(); } finally { PERF.pe(name); }
}
