import { VERSION } from '../version';
import { STALL } from './StallWatch';
/**
 * 第 45.00 版（GC／幀時間專項）：低開銷的逐幀紀錄器。
 *   - 每一幀只寫進預先配置的 TypedArray（幀間隔、這一格 JS 花的時間、JS heap、模擬時間、階段），不配置物件
 *   - 每秒一筆計數（heap、繪圖資源數、場上數量），事件標記另存
 *   - 長幀（>50 ms）另外記下 StallWatch 的分段耗時；瀏覽器支援時用 Long Animation Frame（LoAF）記下是哪段腳本
 *   - heap 在相鄰兩格之間掉超過 1 MB 視為一次回收（需要 Chrome 以 --enable-precise-memory-info 啟動才精確；沒有的話只能當參考）
 *   停止後才計算百分位數、匯出 JSON（不在遊戲中做字串化）
 * 開啟：網址加 ?perf=1（手動，按 F9 匯出），或 ?autorun=D02&min=10（自動出擊、AI 代飛、時間到自動匯出）
 */
export const PHASE = ['menu', 'loading', 'playing', 'cine', 'paused', 'result', 'crash', 'other'] as const;
export type Phase = typeof PHASE[number];

class FrameLogC {
  on = false;
  readonly cap = 60 * 60 * 60 * 2;      // 60 Hz 兩小時
  private gap = new Float32Array(0); private cpu = new Float32Array(0); private heap = new Float32Array(0);
  private simT = new Float32Array(0); private ph = new Uint8Array(0); private tAt = new Float64Array(0);
  n = 0; overflow = 0;
  private lastT = 0; private lastHeap = 0; private t0 = 0;
  meta: Record<string, unknown> = {};
  counters: Record<string, number>[] = [];
  events: { t: number; f: number; text: string }[] = [];
  longs: Record<string, unknown>[] = [];
  gcs: { f: number; t: number; dropMB: number; heapMB: number }[] = [];
  loaf: Record<string, unknown>[] = [];
  private obs: PerformanceObserver | null = null;
  private nextCounter = 0;
  start(meta: Record<string, unknown> = {}) {
    if (this.gap.length !== this.cap) {
      this.gap = new Float32Array(this.cap); this.cpu = new Float32Array(this.cap); this.heap = new Float32Array(this.cap);
      this.simT = new Float32Array(this.cap); this.ph = new Uint8Array(this.cap); this.tAt = new Float64Array(this.cap);
    }
    this.n = 0; this.overflow = 0; this.lastT = 0; this.lastHeap = 0; this.t0 = performance.now(); this.nextCounter = 0;
    this.counters = []; this.events = []; this.longs = []; this.gcs = []; this.loaf = [];
    const nav = navigator as any;
    this.meta = {
      version: VERSION, ua: nav.userAgent, cores: nav.hardwareConcurrency, mem: nav.deviceMemory, dpr: devicePixelRatio,
      screen: `${screen.width}x${screen.height}`, url: location.href, start: new Date().toISOString(),
      preciseHeap: this.preciseHeap(), ...meta,
    };
    this.on = true;
    try {
      this.obs?.disconnect();
      this.obs = new PerformanceObserver((l) => {
        for (const e of l.getEntries() as any[]) {
          if (e.duration < 50 || this.loaf.length >= 2000) continue;
          this.loaf.push({
            t: Math.round(e.startTime - this.t0), dur: Math.round(e.duration), block: Math.round(e.blockingDuration || 0),
            render: Math.round(e.renderStart ? e.startTime + e.duration - e.renderStart : 0), style: Math.round(e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0),
            scripts: (e.scripts || []).slice(0, 6).map((s: any) => ({ fn: s.sourceFunctionName || s.invoker || '', src: (s.sourceURL || '').split('/').pop() + ':' + (s.sourceCharPosition ?? ''), dur: Math.round(s.duration), forced: Math.round(s.forcedStyleAndLayoutDuration || 0), type: s.invokerType })),
          });
        }
      });
      this.obs.observe({ type: 'long-animation-frame', buffered: false } as any);
    } catch { this.obs = null; }
  }
  stop() { this.on = false; this.obs?.disconnect(); this.obs = null; }
  private preciseHeap() {
    const m = (performance as any).memory; if (!m) return false;
    // 沒有精確模式時，數值以大區塊為單位（四捨五入到很粗）；用 usedJSHeapSize 的尾數判斷
    return m.usedJSHeapSize % 100000 !== 0;
  }
  mark(text: string, simT = 0) { if (this.on && this.events.length < 5000) this.events.push({ t: Math.round(performance.now() - this.t0), f: this.n, text: simT ? `${text} @${simT.toFixed(1)}s` : text }); }
  /** 每一格呼叫一次（主迴圈尾端） */
  frame(tms: number, cpuMs: number, simTime: number, phase: Phase, counters?: () => Record<string, number>) {
    if (!this.on) return;
    const gap = this.lastT ? tms - this.lastT : 0; this.lastT = tms;
    const m = (performance as any).memory, hp = m ? m.usedJSHeapSize / 1048576 : 0;
    if (this.n >= this.cap) { this.overflow++; return; }
    const i = this.n++;
    this.gap[i] = gap; this.cpu[i] = cpuMs; this.heap[i] = hp; this.simT[i] = simTime; this.ph[i] = Math.max(0, PHASE.indexOf(phase)); this.tAt[i] = tms - this.t0;
    if (this.lastHeap && this.lastHeap - hp > 1 && this.gcs.length < 20000) this.gcs.push({ f: i, t: Math.round(tms - this.t0), dropMB: +(this.lastHeap - hp).toFixed(2), heapMB: +hp.toFixed(1) });
    this.lastHeap = hp;
    if (gap > 50 && this.longs.length < 3000) {
      const st = STALL.list[STALL.list.length - 1] as any;
      this.longs.push({ f: i, t: Math.round(tms - this.t0), gap: Math.round(gap), cpu: +cpuMs.toFixed(1), phase, sim: +simTime.toFixed(1), heap: +hp.toFixed(1), stall: st && Math.abs((st.gap || 0) - gap) < 2 ? st : null });
    }
    const now = tms - this.t0;
    if (now >= this.nextCounter && counters) { this.nextCounter = now + 1000; try { this.counters.push({ t: Math.round(now), f: i, heap: +hp.toFixed(1), ...counters() }); } catch { /* 忽略 */ } }
  }
  private static pct(sorted: Float32Array | number[], p: number) { if (!sorted.length) return null; const k = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1)); return +(+sorted[k]).toFixed(2); }
  private stats(filter: (i: number) => boolean) {
    const a: number[] = []; let cpuSum = 0, cpuMax = 0, span = 0;
    for (let i = 1; i < this.n; i++) if (filter(i)) { a.push(this.gap[i]); cpuSum += this.cpu[i]; cpuMax = Math.max(cpuMax, this.cpu[i]); span += this.gap[i]; }
    if (!a.length) return null;
    const s = Float32Array.from(a).sort(), th = (x: number) => a.reduce((c, v) => c + (v > x ? 1 : 0), 0), min = span / 60000;
    return {
      frames: a.length, seconds: +(span / 1000).toFixed(1), fps: +(a.length / (span / 1000)).toFixed(1),
      p50: FrameLogC.pct(s, 0.5), p95: FrameLogC.pct(s, 0.95), p99: FrameLogC.pct(s, 0.99), p999: FrameLogC.pct(s, 0.999), max: +s[s.length - 1].toFixed(1),
      over33: th(33.3), over50: th(50), over100: th(100), over200: th(200), over400: th(400), over100PerMin: +(th(100) / Math.max(1e-6, min)).toFixed(2),
      cpuAvg: +(cpuSum / a.length).toFixed(2), cpuMax: +cpuMax.toFixed(1),
    };
  }
  report() {
    const byPhase: Record<string, unknown> = {};
    for (let p = 0; p < PHASE.length; p++) { const s = this.stats((i) => this.ph[i] === p); if (s) byPhase[PHASE[p]] = s; }
    const gameplay = this.stats((i) => this.ph[i] === 2 || this.ph[i] === 3 || this.ph[i] === 6);
    const gcDrops = this.gcs.map((g) => g.dropMB).sort((a, b) => a - b);
    const heaps = this.counters.map((c) => c.heap as number);
    return {
      meta: { ...this.meta, end: new Date().toISOString(), frames: this.n, overflow: this.overflow },
      summary: { all: this.stats(() => true), gameplay, byPhase },
      gc: { count: this.gcs.length, drops: { p50: FrameLogC.pct(gcDrops, 0.5), max: gcDrops[gcDrops.length - 1] ?? null }, note: this.meta.preciseHeap ? 'heap 下降偵測（精確模式）' : 'heap 非精確模式：回收偵測只能參考', heapMin: heaps.length ? Math.min(...heaps) : null, heapMax: heaps.length ? Math.max(...heaps) : null },
      lateCompiles: (globalThis as any).__lateCompiles || [], longFrames: this.longs, gcEvents: this.gcs.slice(0, 5000), loaf: this.loaf, counters: this.counters, events: this.events,
      // 長幀前後各 3 格的間隔與 heap（看是不是回收）
      longContext: this.longs.slice(0, 300).map((l: any) => { const r: number[][] = []; for (let k = Math.max(1, l.f - 3); k <= Math.min(this.n - 1, l.f + 3); k++) r.push([k - l.f, +this.gap[k].toFixed(1), +this.cpu[k].toFixed(1), +this.heap[k].toFixed(1)]); return { f: l.f, rows: r }; }),
    };
  }
  download(tag = '') {
    const rep = this.report();
    const blob = new Blob([JSON.stringify(rep)], { type: 'application/json' }), url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = `Azure-Requiem-FrameLog-v${VERSION}${tag ? '-' + tag : ''}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    (globalThis as any).__frameReport = rep;
    return rep;
  }
}
export const FRAMELOG = new FrameLogC();
(globalThis as any).__frameLog = FRAMELOG;
