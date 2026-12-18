/**
 * 46.15（導演：「做好一個 log 功能，不就能找出問題了嗎」——進關後約 4.5 秒的停頓）：逐幀追蹤。
 *   網址加 ?trace=1 開啟（一般遊玩不啟用，沒有任何額外負擔）。
 *   記錄：
 *     - 每一幀：rAF 間隔、JS 時間、WebGL 呼叫總耗時（依種類分：著色器編譯/連結/查狀態、貼圖上傳、緩衝上傳、繪製、其他）
 *     - 單次 WebGL 呼叫超過 8 ms：呼叫名稱、尺寸/位元組、當下的著色器程式（three.js 程式名稱）
 *     - perfRun 的每個區段（不論長短）與 traceMark 的非同步步驟開始/結束
 *     - 長任務（PerformanceObserver longtask）、JS 堆積記憶體突然下降（GC 跡象，Chrome 的 performance.memory）
 *   任何一幀超過 150 ms：印一行 [trace] 幀摘要＋該幀最慢的 6 個呼叫/區段；全部資料放在 window.__trace，?trace=1 時 20 秒後與 60 秒時各印一次總表。
 */
type Call = { n: string; ms: number; info?: string };
type Frame = { i: number; t: number; gap: number; dur?: number; js: number; gl: Record<string, number>; calls: Call[]; secs: Call[]; heap?: number };
const Q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams('');
export const TRACE_ON = Q.get('trace') === '1';
/** 46.36：?tracems=N 改變印出幀摘要的門檻（預設 150 ms） */
const TRACE_MS = Number(Q.get('tracems')) || 150;
const T0 = typeof performance !== 'undefined' ? performance.now() : 0;
const frames: Frame[] = [];
const marks: { t: number; n: string; ph: string }[] = [];
const longTasks: { t: number; ms: number; who: string }[] = [];
let cur: Frame = { i: 0, t: 0, gap: 0, js: 0, gl: {}, calls: [], secs: [] };
let lastRaf = 0, frameNo = 0, inGl = 0, lastProg: unknown = null, lastHeap = 0;
let progName: (p: unknown) => string = () => '';
const now = () => performance.now();
const rel = (t: number) => +((t - T0) / 1000).toFixed(2);

const KIND: Record<string, string> = {
  compileShader: 'shader', shaderSource: 'shader', linkProgram: 'shader', getProgramParameter: 'shader', getShaderParameter: 'shader', getProgramInfoLog: 'shader', getShaderInfoLog: 'shader',
  texImage2D: 'tex', texImage3D: 'tex', texSubImage2D: 'tex', texSubImage3D: 'tex', compressedTexImage2D: 'tex', compressedTexSubImage2D: 'tex', compressedTexImage3D: 'tex', compressedTexSubImage3D: 'tex', texStorage2D: 'tex', texStorage3D: 'tex', generateMipmap: 'tex', copyTexSubImage2D: 'tex',
  bufferData: 'buf', bufferSubData: 'buf',
  drawElements: 'draw', drawArrays: 'draw', drawElementsInstanced: 'draw', drawArraysInstanced: 'draw', drawBuffers: 'draw', clear: 'draw', blitFramebuffer: 'draw',
  readPixels: 'sync', finish: 'sync', flush: 'sync', clientWaitSync: 'sync', getError: 'sync', checkFramebufferStatus: 'sync',
  useProgram: 'state',
};
function describe(n: string, a: IArguments, gl?: any): string {
  try {
    if (n === 'texImage2D' || n === 'texSubImage2D' || n === 'compressedTexImage2D' || n === 'compressedTexSubImage2D') {
      const last = a[a.length - 1] as { width?: number; height?: number; byteLength?: number } | null;
      if (last && typeof last === 'object' && 'width' in last && last.width) return `${last.width}x${last.height}`;
      if (typeof a[3] === 'number' && typeof a[4] === 'number') return `${a[3]}x${a[4]}${last && (last as ArrayBufferView).byteLength ? ' ' + Math.round((last as ArrayBufferView).byteLength / 1024) + 'KB' : ''}`;
    }
    if (n === 'texImage3D' || n === 'texSubImage3D' || n === 'texStorage3D') return `${a[3]}x${a[4]}x${a[5]}`;
    if (n === 'texStorage2D') return `${a[3]}x${a[4]} lv${a[1]}`;
    if (n === 'bufferData' || n === 'bufferSubData') { const d = a[n === 'bufferData' ? 1 : 2] as ArrayBufferView | number; return typeof d === 'number' ? Math.round(d / 1024) + 'KB' : d && d.byteLength ? Math.round(d.byteLength / 1024) + 'KB' : ''; }
    if (n.startsWith('draw') || n === 'getProgramParameter' || n === 'linkProgram') return progName(n === 'linkProgram' || n === 'getProgramParameter' ? a[0] : lastProg);
    // 12-18：單一著色器的查詢（getShaderParameter 等）慢的時候是哪一支：SHADER_NAME、頂點／像素、大小、查的是什麼；另附最近 useProgram 的程式
    if ((n === 'getShaderParameter' || n === 'getShaderInfoLog' || n === 'compileShader' || n === 'shaderSource') && gl) {
      const sh = a[0] as WebGLShader; let src = '';
      try { src = n === 'shaderSource' ? String(a[1] || '') : (gl.getShaderSource(sh) || ''); } catch { /* */ }
      const m = /#define SHADER_NAME (\S+)/.exec(src);
      const kind = /gl_Position\s*=/.test(src) ? 'VS' : 'FS';
      const pn = n === 'getShaderParameter' ? ({ 0x8B81: 'COMPILE_STATUS', 0x91B1: 'COMPLETION_STATUS_KHR', 0x8B4F: 'SHADER_TYPE', 0x8B80: 'DELETE_STATUS' } as Record<number, string>)[a[1] as number] || String(a[1]) : '';
      const lp = progName(lastProg);
      return `${m ? m[1] : '?'} ${kind} ${Math.round(src.length / 1024)}KB${pn ? ' ' + pn : ''}${lp ? ' 最近程式=' + lp : ''}`;
    }
    // 46.25：著色器編譯慢的時候是哪一個程式（three.js 名稱；查不到就讀片段著色器的 SHADER_NAME 與長度）
    if (n === 'getProgramInfoLog' && gl) {
      let nm = progName(a[0]);
      try { const sh = (gl.getAttachedShaders(a[0]) || []) as WebGLShader[]; const src = sh.map((x) => gl.getShaderSource(x) || '').join('\n'); const m = /#define SHADER_NAME (\S+)/.exec(src); nm = (nm || (m ? m[1] : '?')) + ' ' + Math.round(src.length / 1024) + 'KB'; if (/EffectMaterial/.test(nm)) nm += ' defs[' + [...new Set((src.match(/#define (\w+)/g) || []).map((d) => d.slice(8)))].filter((d) => !/^(SHADER_NAME|PI|PI2|RECIPROCAL_PI|EPSILON|saturate|whiteComplement|LOG2|HALF_PI)/.test(d)).join(',').slice(0, 900) + ']'; } catch { /* */ }
      return nm;
    }
  } catch { /* 描述失敗不影響遊戲 */ }
  return '';
}
function wrapGl(proto: any) {
  for (const n of Object.keys(KIND)) {
    const f = proto[n]; if (typeof f !== 'function' || f.__tr) continue;
    const k = KIND[n];
    const w = function (this: any) {
      if (n === 'useProgram') lastProg = arguments[0];
      if (inGl) return f.apply(this, arguments as any);
      inGl++; const t = now();
      try { return f.apply(this, arguments as any); } finally {
        const ms = now() - t; inGl--;
        cur.gl[k] = (cur.gl[k] || 0) + ms;
        if (ms > 8) cur.calls.push({ n, ms: +ms.toFixed(1), info: describe(n, arguments, this) });
      }
    };
    (w as any).__tr = true; proto[n] = w;
  }
}
/** perfRun 與其他區段：記到當幀 */
export function traceSection(n: string, ms: number) { if (TRACE_ON && ms > 2) cur.secs.push({ n, ms: +ms.toFixed(1) }); }
/** 非同步步驟的開始/結束（例：d03 貼圖讀取、出擊前預熱的每一步） */
export function traceMark(n: string, ph: 'start' | 'end' | 'at' = 'at') { if (!TRACE_ON) return; marks.push({ t: rel(now()), n, ph }); console.info('[trace mark]', rel(now()), ph, n); }
/** WorldView 建好 renderer 後呼叫：用 three.js 的程式清單把 WebGLProgram 對到材質/程式名稱 */
export function traceRenderer(r: { info: { programs: { program: unknown; name: string; cacheKey?: string }[] | null } }) {
  if (!TRACE_ON) return;
  progName = (p) => { const L = r.info.programs || []; for (const q of L) if (q.program === p) return q.name || (q.cacheKey || '').slice(0, 40); return ''; };
}
function endFrame(t: number) {
  // 這一幀從開始到下一幀開始的時間（JS＋瀏覽器/驅動未交回的時間）：卡頓就算在這一幀
  cur.dur = t - lastRaf;
  cur.js = +(cur.js).toFixed(1);
  const m = (performance as any).memory; if (m) { const h = m.usedJSHeapSize / 1048576; if (lastHeap && lastHeap - h > 24) cur.secs.push({ n: 'GC?(heap ' + Math.round(lastHeap) + '→' + Math.round(h) + 'MB)', ms: 0 }); lastHeap = h; cur.heap = Math.round(h); }
  frames.push(cur);
  if (frames.length > 20000) frames.splice(0, 5000);
  if (cur.dur > TRACE_MS) {
    const gl = Object.entries(cur.gl).filter(([, v]) => v > 1).map(([k, v]) => `${k} ${Math.round(v)}`).join(' ');
    const top = [...cur.calls, ...cur.secs].sort((a, b) => b.ms - a.ms).slice(0, 6).map((c) => `${c.n}${c.info ? '(' + c.info + ')' : ''} ${c.ms}`).join(' | ');
    const lt = longTasks.filter((l) => l.t > rel(t - (cur.dur || 0) - 50) && l.t <= rel(t) + 0.05).map((l) => `${l.who} ${Math.round(l.ms)}`).join(' ');
    console.warn(`[trace] 幀 ${cur.i} 開始 t=${cur.t} 到下一幀 ${Math.round(cur.dur)} ms：本幀 JS ${Math.round(cur.js)} ms，WebGL [${gl}]，最慢：${top}${lt ? '，長任務：' + lt : ''}`);
  }
}
export function installTrace() {
  if (!TRACE_ON || typeof window === 'undefined') return;
  const W = window as any;
  // 46.16：警告的呼叫來源（前 3 筆印出呼叫堆疊）
  { const ow = console.warn.bind(console); let nWarn = 0; console.warn = (...a: unknown[]) => { if (nWarn < 3 && typeof a[0] === 'string' && a[0].startsWith('UniformsUtils')) { nWarn++; ow('[trace] 警告來源', new Error().stack); } ow(...a); }; }
  if (W.WebGL2RenderingContext) wrapGl(W.WebGL2RenderingContext.prototype);
  if (W.WebGLRenderingContext) wrapGl(W.WebGLRenderingContext.prototype);
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) longTasks.push({ t: rel(e.startTime + e.duration), ms: e.duration, who: ((e as any).attribution?.[0]?.containerType || e.name) }); }).observe({ type: 'longtask', buffered: true } as any); } catch { /* 不支援 */ }
  // 每一幀：包住 rAF 的回呼，量 JS 時間與兩幀之間的間隔（瀏覽器/顯示卡驅動沒交回控制的時間）
  const raf = W.requestAnimationFrame.bind(W);
  let inFrame = false;
  W.requestAnimationFrame = (cb: FrameRequestCallback) => raf((ts: number) => {
    const t = now();
    if (!inFrame && t - lastRaf > 1) {
      // 新的一幀開始：結算上一幀
      if (lastRaf) endFrame(t);
      cur = { i: ++frameNo, t: rel(t), gap: lastRaf ? t - lastRaf : 0, js: 0, gl: {}, calls: [], secs: [] };
      lastRaf = t;
    }
    inFrame = true;
    const a = now();
    try { cb(ts); } finally { cur.js += now() - a; inFrame = false; }
  });
  W.__trace = { frames, marks, longTasks, summary };
  setTimeout(() => summary('20s'), 20000); setTimeout(() => summary('60s'), 60000);
  console.info('[trace] 啟用：逐幀追蹤（?trace=1）');
}
/** 總表：間隔最長的 12 幀，以及開場 30 秒內各類 WebGL 呼叫的總耗時 */
export function summary(tag = '') {
  const worst = [...frames].sort((a, b) => (b.dur || 0) - (a.dur || 0)).slice(0, 12);
  const tot: Record<string, number> = {}; for (const f of frames) if (f.t < 30) for (const [k, v] of Object.entries(f.gl)) tot[k] = (tot[k] || 0) + v;
  console.info(`[trace summary ${tag}] 幀數 ${frames.length}；開場 30 s 內 WebGL 總耗時：${Object.entries(tot).map(([k, v]) => `${k} ${Math.round(v)} ms`).join('，')}`);
  for (const f of worst) console.info(`[trace summary ${tag}] 幀 ${f.i} t=${f.t} 到下一幀 ${Math.round(f.dur || 0)} JS ${Math.round(f.js)} WebGL ${Object.entries(f.gl).filter(([, v]) => v > 1).map(([k, v]) => `${k} ${Math.round(v)}`).join(' ')}；${[...f.calls, ...f.secs].sort((a, b) => b.ms - a.ms).slice(0, 5).map((c) => `${c.n}${c.info ? '(' + c.info + ')' : ''} ${c.ms}`).join(' | ')}`);
  console.info(`[trace summary ${tag}] 步驟：${marks.map((m) => `${m.t} ${m.ph} ${m.n}`).join('；')}`);
}
