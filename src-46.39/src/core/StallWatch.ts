/**
 * 第 44.43 版：卡頓自動記錄（一直開著，成本很低）。
 *   遊戲中只要兩格之間超過 50 ms，就記下：遊戲時間、間隔、上一格與這一格 JS 花了多久、期間的長任務、
 *   這兩格發生的事（配樂切換、無線電開口、語音解碼完成、HUD 新出現的框、選定目標、生成、遲到的著色器編譯……）、
 *   顯示卡上的幾何／貼圖數量變化、JS 記憶體變化（大幅下降 = 垃圾回收）。
 *   結果在 window.__stalls（主控台也印 [stall]），用來判斷卡頓是哪一段造成的
 */
class Watch {
  private tags: string[] = []; private prevTags: string[] = [];
  private t0 = 0; private prevCpu = 0; private lastT = 0; private long = 0; private heap = 0;
  private info = { g: 0, x: 0, p: 0 };
  list: any[] = [];
  constructor() {
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) this.long += e.duration; }).observe({ entryTypes: ['longtask'] }); } catch { /* 不支援 */ }
    (globalThis as any).__stalls = this.list;
  }
  tag(s: string) { if (this.tags.length < 40) this.tags.push(s); }
  /** 第 44.81 版：這一格各段花的毫秒（輸入／手把、配樂、無線電、選單與重播畫面……）；卡頓那一格才記下來 */
  private segs: Record<string, number> = {}; private prevSegs: Record<string, number> = {};
  seg(k: string, ms: number) { this.segs[k] = (this.segs[k] || 0) + ms; }
  /** 計時包一段程式 */
  time<T>(k: string, fn: () => T): T { const a = performance.now(); try { return fn(); } finally { this.seg(k, performance.now() - a); } }
  begin(tms: number) { this.t0 = performance.now(); return tms - this.lastT; }
  end(tms: number, playing: boolean, simT: number, renderer: any, mode = '') {
    const cpu = performance.now() - this.t0, gap = this.lastT ? tms - this.lastT : 0;
    const mem = renderer?.info?.memory || {}, g = mem.geometries | 0, x = mem.textures | 0, p = (renderer?.info?.programs || []).length;
    const m = (performance as any).memory, heap = m ? m.usedJSHeapSize / 1048576 : 0;
    // 第 44.81 版：不只遊戲中，選單、結算（重播）也記；分頁在背景時不記
    const hidden = typeof document !== 'undefined' && document.hidden;
    if (!hidden && gap > 50) {      // 留最近 300 筆（讀取畫面的卡頓不會把後面的擠掉）
      if (this.list.length >= 300) this.list.shift();
      const rec = { t: +simT.toFixed(2), gap: Math.round(gap), cpuPrev: +this.prevCpu.toFixed(1), cpu: +cpu.toFixed(1), long: Math.round(this.long), dGeo: g - this.info.g, dTex: x - this.info.x, dProg: p - this.info.p, dHeapMB: +(heap - this.heap).toFixed(1), prev: this.prevTags.join(' | '), now: this.tags.join(' | '), mode: mode || (playing ? 'playing' : ''), wall: Math.round(performance.now() / 100) / 10, segPrev: Watch.fmt(this.prevSegs), seg: Watch.fmt(this.segs) };
      this.list.push(rec); console.warn('[stall]', JSON.stringify(rec));
    }
    this.info = { g, x, p }; this.heap = heap; this.long = 0;
    this.prevCpu = cpu; this.prevTags = this.tags; this.tags = []; this.lastT = tms; this.prevSegs = this.segs; this.segs = {};
  }
  private static fmt(o: Record<string, number>) { const r: Record<string, number> = {}; for (const k in o) if (o[k] >= 0.5) r[k] = +o[k].toFixed(1); return r; }
}
export const STALL = new Watch();
