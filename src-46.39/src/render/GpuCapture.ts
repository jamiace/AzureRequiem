import type { WebGLRenderer } from 'three';

interface GpuFrame {
  frame: number;
  timestampMs: number;
  simulationTimeSec?: number;
  nextFrameMs?: number;
  resolution: [number, number];
  gpuMs: Record<string, number>;
  scene?: Record<string, unknown>;
  invalid?: boolean;
  skippedQueries?: number;
}

const recorders = new WeakMap<WebGLRenderer, GpuCapture>();

export class GpuCapture {
  private gl: WebGL2RenderingContext;
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private frames: GpuFrame[] = [];
  private current?: GpuFrame;
  private previous?: GpuFrame;
  private pending: { query: WebGLQuery; frame: GpuFrame; pass: string }[] = [];
  private active?: { query: WebGLQuery; frame: GpuFrame; pass: string };
  private busy = false;
  recording = false;
  /** 第 44.10 版：即時量測（雲的效能面板用）：不存每一幀，只累計各 pass 的總耗時 */
  live = false;
  private liveAcc: Record<string, number> = {};
  private liveN = 0;
  /** 取出上次呼叫以來各 pass 的平均 GPU 耗時（ms／幀），並重新累計 */
  takeLive(): { n: number; ms: Record<string, number> } { const n = this.liveN, out: Record<string, number> = {}; for (const [k, v] of Object.entries(this.liveAcc)) out[k] = n ? v / n : 0; this.liveAcc = {}; this.liveN = 0; return { n, ms: out }; }

  constructor(private renderer: WebGLRenderer) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2');
    recorders.set(renderer, this);
  }

  get status() {
    if (!this.ext) return '此瀏覽器未提供 WebGL 2 GPU 計時';
    if (this.recording) return '錄製中，最多 18,000 幀';
    return this.frames.length ? '已錄製 ' + this.frames.length + ' 幀' : '尚未錄製';
  }

  get supported() { return !!this.ext; }

  get canExport() { return !!this.frames.length; }

  start() {
    if (!this.ext || this.busy) return false;
    for (const { query } of this.pending) this.gl.deleteQuery(query);
    this.pending.length = this.frames.length = 0;
    this.current = this.previous = undefined;
    this.recording = true;
    return true;
  }

  stop() {
    this.recording = false;
    this.current = this.previous = undefined;
    this.poll();
  }

  frame(timestampMs: number, playing: boolean, simulationTimeSec?: number) {
    if (this.pending.length) this.poll();
    this.current = undefined;
    if (!this.recording && this.live && this.ext && !document.hidden) { const { width, height } = this.renderer.domElement; this.current = { frame: -1, timestampMs, resolution: [width, height], gpuMs: {}, live: true } as any; this.liveN++; return; }
    if (!this.recording || !playing || document.hidden) { this.previous = undefined; return; }
    if (this.previous) this.previous.nextFrameMs = timestampMs - this.previous.timestampMs;
    if (this.frames.length >= 18000) { this.stop(); return; }
    const { width, height } = this.renderer.domElement;
    const frame: GpuFrame = { frame: this.frames.length, timestampMs, simulationTimeSec, resolution: [width, height], gpuMs: {} };
    this.frames.push(frame);
    this.current = this.previous = frame;
  }

  setScene(scene: Record<string, unknown>) {
    if (this.current) this.current.scene = scene;
  }

  private open(frame: GpuFrame, pass: string) {
    const query = this.pending.length < 256 ? this.gl.createQuery() : null;
    if (!query) { frame.skippedQueries = (frame.skippedQueries ?? 0) + 1; return; }
    this.gl.beginQuery(this.ext!.TIME_ELAPSED_EXT, query);
    this.active = { query, frame, pass };
  }

  private close() {
    if (!this.active) return;
    this.gl.endQuery(this.ext!.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = undefined;
  }

  measure<T>(pass: string, draw: () => T): T {
    const frame = this.current;
    if (!frame || !this.ext || frame.invalid) return draw();
    // WebGL supports one elapsed query at a time. Suspend the outer scope so
    // the inner pass is counted only once, then measure the remaining outer work.
    const parent = this.active;
    this.close();
    this.open(frame, pass);
    try { return draw(); }
    finally {
      this.close();
      if (parent) this.open(parent.frame, parent.pass);
    }
  }

  private poll() {
    const gl = this.gl;
    if (!this.ext || !this.pending.length) return;
    if (gl.getParameter(this.ext.GPU_DISJOINT_EXT) || gl.isContextLost()) {
      for (const { query, frame } of this.pending) {
        frame.invalid = true;
        frame.gpuMs = {};
        gl.deleteQuery(query);
      }
      this.pending.length = 0;
      return;
    }
    let done = 0;
    for (const { query, frame, pass } of this.pending) {
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
      const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
      if (!frame.invalid) { if ((frame as any).live) this.liveAcc[pass] = (this.liveAcc[pass] ?? 0) + ms; else frame.gpuMs[pass] = (frame.gpuMs[pass] ?? 0) + ms; }
      gl.deleteQuery(query);
      done++;
    }
    if (done) this.pending.splice(0, done);
  }

  /** 第 43.91 版：給完整效能錄製用：等 GPU 查詢回來，回傳錄到的 GPU 幀（以 timestampMs 對應 CPU 幀） */
  async collect(): Promise<GpuFrame[]> {
    this.stop();
    const deadline = performance.now() + 1500;
    while (this.pending.length && performance.now() < deadline) { await new Promise<void>(resolve => setTimeout(resolve, 25)); this.poll(); }
    for (const { query, frame } of this.pending) { frame.skippedQueries = (frame.skippedQueries ?? 0) + 1; this.gl.deleteQuery(query); }
    this.pending.length = 0;
    return this.frames;
  }

  async export(metadata: Record<string, unknown>) {
    if (this.busy || !this.frames.length) return;
    this.busy = true;
    this.stop();
    try {
      const deadline = performance.now() + 1500;
      while (this.pending.length && performance.now() < deadline) {
        await new Promise<void>(resolve => setTimeout(resolve, 25));
        this.poll();
      }
      for (const { query, frame } of this.pending) {
        frame.skippedQueries = (frame.skippedQueries ?? 0) + 1;
        this.gl.deleteQuery(query);
      }
      this.pending.length = 0;
      const blob = new Blob([JSON.stringify({ schema: 2, gpuTimingsExclusive: true, ...metadata, frames: this.frames })], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'Azure-Requiem-GPU-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } finally { this.busy = false; }
  }
}

export function gpuPass<T>(renderer: WebGLRenderer, pass: string, draw: () => T): T {
  const capture = recorders.get(renderer);
  return capture && (capture.recording || capture.live) ? capture.measure(pass, draw) : draw();
}
