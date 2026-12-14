/**
 * 第 45.68 版（導演指定）：效能測試的圖表報告。畫在一張 canvas 上，畫面上看的和存成圖片的是同一張（存檔是 2 倍解析度）。
 *   內容：標題與測試環境 → 建議設定 → 每一段的數據表（含幀穩定度評等）→
 *         FPS（每 0.5 秒）、幀時間（每一幀）、CPU／GPU 每幀時間、CPU 壓力等級 四條共用時間軸的圖 → 說明。
 *   一張圖只有一個 Y 軸；FPS 與毫秒是不同單位，分開畫。
 *   瀏覽器讀不到溫度、CPU／GPU 使用率：圖上直接寫出來，不用其他數字假裝。
 *   GPU 溫度：只有用 local_server.bat 開遊戲時，本機伺服器（local_server.py）讀 nvidia-smi 提供；沒有就寫「沒有溫度資料」。
 */
import { BenchReport, BenchStat, PRESSURE_LABEL, PressureState, STAB_LABEL, TIER_LABEL, stageGrade, stabGrade, perMinute, BENCH_MODE } from '../core/Bench';

export const REPORT_W = 1600;
const C = {
  bg: '#0c1520', panel: '#122030', line: '#2f4764', grid: 'rgba(148,167,186,0.13)', ink: '#e9eff3', muted: '#94a7ba', dim: '#5f7489',
  s1: '#338ced', s2: '#e76624',
  good: '#0aac23', warn: '#fbb315', serious: '#f18a59', crit: '#dc3c3d',
  okTxt: '#8dffa0', badTxt: '#ff6a55', warnTxt: '#f4c430', accent: '#9fdcff',
};
const PCOL: Record<PressureState, string> = { nominal: C.good, fair: C.warn, serious: C.serious, critical: C.crit };

export interface ReportLayout { h: number; x0: number; x1: number; tMax: number; plots: { y0: number; y1: number }[] }

function font(px: number, w = 500) { return `${w} ${px}px ${getComputedStyle(document.body).fontFamily}`; }
/** 縱軸：取不被極端值拉高的上限（量測區間的第 99.5 百分位），刻度 4～6 格 */
function niceAxis(vals: number[], floor: number): [number, number] {
  const a = vals.filter((v) => isFinite(v)).sort((x, y) => x - y);
  const hi = Math.max(floor, (a[Math.floor((a.length - 1) * 0.995)] ?? 0) * 1.12);
  for (const st of [1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200]) if (hi / st <= 6) return [Math.ceil(hi / st) * st, st];
  return [Math.ceil(hi / 500) * 500, 500];
}
const f1 = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !isFinite(v) ? '—' : v.toFixed(d));

/** 每 0.5 秒一格的 FPS 與 CPU 平均（從每幀紀錄算） */
export function bucketize(r: BenchReport, step = 0.5) {
  const { t, dt, cpu } = r.frames; const n = Math.ceil((t[t.length - 1] ?? 0) / step) + 1;
  const sum = new Float64Array(n), cnt = new Uint32Array(n), cs = new Float64Array(n);
  for (let i = 0; i < t.length; i++) { const k = Math.floor(t[i] / step); sum[k] += dt[i]; cnt[k]++; cs[k] += cpu[i]; }
  const out: { t: number; fps: number | null; cpu: number | null }[] = [];
  for (let k = 0; k < n; k++) out.push({ t: (k + 0.5) * step, fps: cnt[k] ? cnt[k] * 1000 / sum[k] : null, cpu: cnt[k] ? cs[k] / cnt[k] : null });
  return out;
}

/** 量好高度（表格列數會變） */
export function reportHeight(r: BenchReport) { const hwOk = !!r.hw && r.hw.sup === 'ok' && r.hw.recs.some((x) => x.temp !== null); return 1092 + r.stages.length * 34 + (hwOk ? 88 : 0) + (r.pressure.recs.length ? 62 : 0); }

export function drawReport(cv: HTMLCanvasElement, r: BenchReport, scale = 2, hFix?: number): ReportLayout {
  const W = REPORT_W, H = hFix ?? reportHeight(r);
  cv.width = W * scale; cv.height = H * scale;
  const g = cv.getContext('2d')!;
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
  const X0 = 48, X1 = W - 48;
  const text = (s: string, x: number, y: number, px: number, col = C.ink, w = 500, align: CanvasTextAlign = 'left') => { g.font = font(px, w); g.fillStyle = col; g.textAlign = align; g.textBaseline = 'alphabetic'; g.fillText(s, x, y); return g.measureText(s).width; };

  // ---- 標題列
  g.fillStyle = C.accent; g.fillRect(X0, 34, 6, 46);
  text('AZURE REQUIEM', X0 + 22, 54, 15, C.accent, 700);
  text('效能測試報告', X0 + 22, 84, 30, C.ink, 700);
  const d = new Date(r.at), pad = (n: number) => String(n).padStart(2, '0');
  text(`${BENCH_MODE[r.mode].label}　${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}　版本 ${r.version}`, X0 + 230, 84, 16, C.muted);
  const meta: [string, string][] = [
    ['顯示卡', r.gpu || '不明'],
    ['畫面', `${r.size}（視窗 ${r.view}，縮放 ${r.dpr}）`],
    ['螢幕更新率', `${r.hz ? `約 ${r.hz} Hz` : '不明'}　遊戲上限 60 FPS`],
    ['CPU', `${r.cores || '?'} 執行緒　${r.browser}`],
  ];
  meta.forEach(([k, v], i) => { const y = 40 + i * 20; text(k, X1 - 470, y, 13, C.dim, 500); text(v.length > 46 ? v.slice(0, 45) + '…' : v, X1 - 380, y, 13, C.ink, 500); });

  // ---- 建議與總評
  let y = 112;
  g.fillStyle = C.panel; g.fillRect(X0, y, X1 - X0, 54);
  const recTxt = `雲：${TIER_LABEL[r.rec.tier]}　繪製解析度：${Math.round(r.rec.scale * 100)}%` + (r.rec.quality === 'low' ? '　地形與效果：低' : '');
  text('建議設定', X0 + 18, y + 33, 14, C.muted, 600);
  const rw = text(recTxt, X0 + 100, y + 35, 22, C.ink, 700);
  if (r.rec.estimated) text('推估（這一級沒有實際量到）', X0 + 116 + rw, y + 34, 14, C.warnTxt, 600);
  else if (r.rec.edge) text('接近顯示卡上限', X0 + 116 + rw, y + 34, 14, C.warnTxt, 600);
  const recSt = r.stages.find((s) => s.tier === r.rec.tier && Math.abs(s.scale - r.rec.scale) < 1e-3);
  if (recSt) {
    const sg = recSt.stab ?? stabGrade(recSt);
    const sc = sg === 'good' ? C.okTxt : sg === 'fair' ? C.warnTxt : C.badTxt;
    text(`這一級：平均 ${f1(recSt.fps)} FPS　1% Low ${f1(recSt.low1)}　幀穩定度`, X1 - 150, y + 34, 15, C.muted, 500, 'right');
    pill(g, STAB_LABEL[sg], X1 - 132, y + 15, 96, 26, sc, 15);
  }

  // ---- 數據表
  y += 78;
  const cols: { k: string; w: number; f: (s: BenchReport['stages'][0]) => string | [string, string] }[] = [
    { k: '測試項目', w: 230, f: (s) => s.label },
    { k: '平均 FPS', w: 96, f: (s) => f1(s.fps) },
    { k: '1% Low', w: 92, f: (s) => f1(s.low1) },
    { k: '幀時間中位數', w: 120, f: (s) => f1(s.med) + ' ms' },
    { k: '95% 幀時間', w: 110, f: (s) => f1(s.p95) + ' ms' },
    { k: '相鄰幀差', w: 100, f: (s) => f1(s.jitter, 2) + ' ms' },
    { k: '卡頓', w: 116, f: (s) => `${s.stutter ?? '—'} 次（${f1(perMinute(s))}/分）` },
    { k: 'CPU／幀', w: 96, f: (s) => f1(s.cpu) + ' ms' },
    { k: 'GPU／幀', w: 96, f: (s) => (s.gpu === null ? '—' : f1(s.gpu) + ' ms') },
    { k: '幀穩定度', w: 110, f: (s) => { const v = s.stab ?? stabGrade(s); return [STAB_LABEL[v], v === 'good' ? C.okTxt : v === 'fair' ? C.warnTxt : C.badTxt]; } },
    { k: '畫質判定', w: 128, f: (s) => { const v = stageGrade(s); return [v === 'ok' ? '流暢' : v === 'edge' ? '接近上限' : '不夠', v === 'ok' ? C.okTxt : v === 'edge' ? C.warnTxt : C.badTxt]; } },
  ];
  const tw = cols.reduce((a, c) => a + c.w, 0), sx = (X1 - X0) / tw;
  let cx = X0;
  g.strokeStyle = C.line; g.lineWidth = 1;
  cols.forEach((c, i) => { const w = c.w * sx; text(c.k, i === 0 ? cx + 10 : cx + w - 10, y + 18, 13, C.muted, 600, i === 0 ? 'left' : 'right'); cx += w; });
  g.beginPath(); g.moveTo(X0, y + 28.5); g.lineTo(X1, y + 28.5); g.stroke();
  r.stages.forEach((s, ri) => {
    const ry = y + 30 + ri * 34;
    if (ri % 2 === 0) { g.fillStyle = 'rgba(23,38,58,0.55)'; g.fillRect(X0, ry, X1 - X0, 34); }
    cx = X0;
    cols.forEach((c, i) => {
      const w = c.w * sx, v = c.f(s);
      if (Array.isArray(v)) pill(g, v[0], cx + w - 10 - 88, ry + 6, 88, 22, v[1], 13);
      else text(v, i === 0 ? cx + 10 : cx + w - 10, ry + 23, i === 0 ? 15 : 15, i === 0 ? C.ink : C.ink, i === 0 ? 600 : 500, i === 0 ? 'left' : 'right');
      cx += w;
    });
  });
  y += 30 + r.stages.length * 34 + 26;

  // ---- 時間軸圖
  const tMax = Math.max(r.frames.t[r.frames.t.length - 1] ?? 1, r.marks.length ? r.marks[r.marks.length - 1].t1 : 1);
  const PX0 = X0 + 58, PX1 = X1 - 92;
  const tx = (t: number) => PX0 + (t / tMax) * (PX1 - PX0);
  const bk = bucketize(r);
  const plots: { y0: number; y1: number }[] = [];
  const bands = (y0: number, y1: number, labels: boolean) => {
    // 暖機與「穩定中」用斜線淡底：不算進數據
    g.save(); g.beginPath(); g.rect(PX0, y0, PX1 - PX0, y1 - y0); g.clip();
    const hatch = (a: number, b: number) => { g.fillStyle = 'rgba(148,167,186,0.05)'; g.fillRect(tx(a), y0, tx(b) - tx(a), y1 - y0); g.strokeStyle = 'rgba(148,167,186,0.09)'; g.lineWidth = 1; g.beginPath(); for (let x = tx(a) - (y1 - y0); x < tx(b); x += 9) { g.moveTo(x, y1); g.lineTo(x + (y1 - y0), y0); } g.stroke(); };
    hatch(0, r.warm);
    r.marks.forEach((m, i) => { hatch(m.t0, m.tm); if (i % 2 === 1) { g.fillStyle = 'rgba(148,167,186,0.045)'; g.fillRect(tx(m.tm), y0, tx(m.t1) - tx(m.tm), y1 - y0); } });
    g.restore();
    g.strokeStyle = 'rgba(148,167,186,0.28)'; g.lineWidth = 1;
    for (const m of r.marks) { const x = Math.round(tx(m.t0)) + 0.5; g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); g.stroke(); }
    if (labels) {
      text('暖機', (tx(0) + tx(r.warm)) / 2, y0 - 8, 13, C.dim, 600, 'center');
      for (const m of r.marks) { const w = tx(m.t1) - tx(m.t0); const lb = w < 150 ? m.label.replace('雲：', '').replace('＋解析度 ', ' ') : m.label; text(lb, (tx(m.tm) + tx(m.t1)) / 2, y0 - 8, 13, C.ink, 600, 'center'); }
    }
  };
  const axis = (y0: number, y1: number, vmax: number, step: number, unit: string, refs: [number, string][]) => {
    g.font = font(12, 500); g.textAlign = 'right'; g.textBaseline = 'middle';
    for (let v = 0; v <= vmax + 1e-6; v += step) {
      const yy = Math.round(y1 - (v / vmax) * (y1 - y0)) + 0.5;
      g.strokeStyle = C.grid; g.lineWidth = 1; g.beginPath(); g.moveTo(PX0, yy); g.lineTo(PX1, yy); g.stroke();
      g.fillStyle = C.dim; g.fillText(String(v), PX0 - 8, yy);
    }
    g.save(); g.translate(X0 + 8, (y0 + y1) / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillStyle = C.dim; g.fillText(unit, 0, 0); g.restore();
    for (const [v, lb] of refs) {
      if (v > vmax) continue;
      const yy = Math.round(y1 - (v / vmax) * (y1 - y0)) + 0.5;
      g.setLineDash([5, 4]); g.strokeStyle = 'rgba(233,239,243,0.38)'; g.beginPath(); g.moveTo(PX0, yy); g.lineTo(PX1, yy); g.stroke(); g.setLineDash([]);
      g.font = font(12, 600); g.textAlign = 'left'; g.fillStyle = C.muted; g.fillText(lb, PX1 + 8, yy);
    }
    g.textBaseline = 'alphabetic';
  };
  const line = (pts: { t: number; v: number | null }[], y0: number, y1: number, vmax: number, col: string, w = 2) => {
    g.save(); g.beginPath(); g.rect(PX0, y0 - 2, PX1 - PX0, y1 - y0 + 4); g.clip();
    g.strokeStyle = col; g.lineWidth = w; g.lineJoin = 'round'; g.beginPath(); let on = false;
    for (const p of pts) { if (p.v === null) { on = false; continue; } const X = tx(p.t), Y = y1 - (Math.min(p.v, vmax * 1.01) / vmax) * (y1 - y0); if (on) g.lineTo(X, Y); else { g.moveTo(X, Y); on = true; } }
    g.stroke(); g.restore();
  };
  const title = (s: string, sub: string, yy: number) => { const w = text(s, X0, yy, 16, C.ink, 700); text(sub, X0 + w + 12, yy, 13, C.dim, 500); };

  // 1. FPS
  title('FPS', '每 0.5 秒平均　斜線底 = 暖機與切換畫質後的穩定期，不計入數據（暖機前 3 秒剛載入完、還在編譯著色器，不記錄）', y);
  let y0 = y + 34, y1 = y0 + 150;
  const inMeas = (t: number) => r.marks.some((m) => t >= m.tm && t < m.t1);
  const [fMax, fSt] = niceAxis(bk.filter((b) => inMeas(b.t)).map((b) => b.fps ?? 0), 70);
  bands(y0, y1, true); axis(y0, y1, fMax, fSt, 'FPS', [[60, '60 FPS']]);
  line(bk.map((b) => ({ t: b.t, v: b.fps })), y0, y1, fMax, C.s1);
  plots.push({ y0, y1 }); y = y1 + 46;

  // 2. 幀時間（每一幀）
  title('幀時間', '每一幀的間隔（ms）　越平越穩；突起 = 卡頓', y);
  y0 = y + 22; y1 = y0 + 150;
  let [dMax, dSt] = niceAxis(r.frames.dt.filter((_, i) => inMeas(r.frames.t[i])), 40);
  if (dMax > 100) { dMax = 100; dSt = 20; }
  bands(y0, y1, false); axis(y0, y1, dMax, dSt, 'ms', [[1000 / 60, '16.7 ms'], [1000 / 30, '33.3 ms']]);
  line(r.frames.t.map((t, i) => ({ t, v: r.frames.dt[i] })), y0, y1, dMax, C.s1, 1.25);
  const over = r.frames.dt.filter((v) => v > dMax).length;
  if (over) text(`${over} 幀超過 ${dMax} ms（畫在最上緣）`, PX1, y0 - 6, 12, C.warnTxt, 600, 'right');
  plots.push({ y0, y1 }); y = y1 + 46;

  // 3. CPU／GPU
  title('CPU 與 GPU 每幀時間', '每 0.5 秒平均（ms）　CPU = 遊戲主執行緒的工作時間；GPU = 顯示卡計時器量到的繪製時間', y);
  y0 = y + 22; y1 = y0 + 150;
  const gv = r.buckets.gpu.filter((v): v is number => v !== null);
  const cVals = [...bk.filter((b) => inMeas(b.t)).map((b) => b.cpu ?? 0), ...r.buckets.gpu.filter((v, i): v is number => v !== null && inMeas(r.buckets.t[i]))];
  const [cMax, cSt] = niceAxis(cVals, 20);
  bands(y0, y1, false); axis(y0, y1, cMax, cSt, 'ms', [[1000 / 60, '60 FPS 預算']]);
  line(bk.map((b) => ({ t: b.t, v: b.cpu })), y0, y1, cMax, C.s1);
  if (r.gpuTimer && gv.length) line(r.buckets.t.map((t, i) => ({ t, v: r.buckets.gpu[i] })), y0, y1, cMax, C.s2);
  // 圖例（標題列右側）
  const lg = (x: number, col: string, s: string) => { g.fillStyle = col; g.fillRect(x, y - 11, 16, 3); return text(s, x + 22, y - 5, 13, C.ink, 600) + 40; };
  let lx = X1 - 230; lx += lg(lx, C.s1, 'CPU'); if (r.gpuTimer && gv.length) lg(lx, C.s2, 'GPU'); else text('GPU：這個瀏覽器沒有 GPU 計時', lx, y - 5, 13, C.dim, 500);
  const cHi = [...bk.map((b) => b.cpu ?? 0), ...gv].filter((v) => v > cMax).length;
  if (cHi) text(`${cHi} 個時間點超過 ${cMax} ms（畫在最上緣）`, X0 + 340, y0 - 6, 12, C.warnTxt, 600, 'left');
  plots.push({ y0, y1 }); y = y1 + 40;

  // 4. GPU 溫度（本機伺服器讀 nvidia-smi；網頁版沒有）
  const hw = r.hw;
  const hwOk = !!hw && hw.sup === 'ok' && hw.recs.some((x) => x.temp !== null);
  title('GPU 溫度', hwOk ? `°C　${hw!.name ?? ''}　每段下方：量測期間的平均溫度・功耗・時脈（由 local_server 讀取 nvidia-smi）` : '', y);
  y0 = y + 22; y1 = y0 + (hwOk ? 110 : 22);
  if (hwOk) {
    const temps = hw!.recs.map((x) => x.temp ?? 0);
    const lo = Math.max(0, Math.floor((Math.min(...temps) - 5) / 10) * 10), hi = Math.ceil((Math.max(...temps) + 5) / 10) * 10;
    const ty = (v: number) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);
    bands(y0, y1, false);
    g.font = font(12, 500); g.textAlign = 'right'; g.textBaseline = 'middle';
    const st = hi - lo > 40 ? 20 : 10;
    for (let v = lo; v <= hi; v += st) { const yy = Math.round(ty(v)) + 0.5; g.strokeStyle = C.grid; g.beginPath(); g.moveTo(PX0, yy); g.lineTo(PX1, yy); g.stroke(); g.fillStyle = C.dim; g.fillText(String(v), PX0 - 8, yy); }
    g.save(); g.translate(X0 + 8, (y0 + y1) / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillStyle = C.dim; g.fillText('°C', 0, 0); g.restore();
    g.textBaseline = 'alphabetic';
    g.save(); g.beginPath(); g.rect(PX0, y0 - 2, PX1 - PX0, y1 - y0 + 4); g.clip();
    g.strokeStyle = C.s2; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath(); let on = false;
    for (const x of hw!.recs) { if (x.temp === null) { on = false; continue; } const X = tx(x.t), Y = ty(x.temp); if (on) g.lineTo(X, Y); else { g.moveTo(X, Y); on = true; } }
    g.stroke(); g.restore();
    const avg = (a: (number | null)[]) => { const v = a.filter((z): z is number => z !== null); return v.length ? v.reduce((p, q) => p + q, 0) / v.length : null; };
    for (const m of r.marks) {
      const rs = hw!.recs.filter((x) => x.t >= m.tm && x.t < m.t1); if (!rs.length) continue;
      const tA = avg(rs.map((x) => x.temp)), pA = avg(rs.map((x) => x.power)), cA = avg(rs.map((x) => x.clock));
      const s1 = `${f1(tA, 0)}°C・${f1(pA, 0)} W・${f1(cA, 0)} MHz`;
      g.font = font(11.5, 600); const w = g.measureText(s1).width, cxm = (tx(m.tm) + tx(m.t1)) / 2;
      if (w + 8 < tx(m.t1) - tx(m.tm)) { g.fillStyle = 'rgba(12,21,32,0.82)'; g.fillRect(cxm - w / 2 - 4, y1 - 19, w + 8, 16); text(s1, cxm, y1 - 7, 11.5, C.ink, 600, 'center'); }
    }
  } else {
    g.fillStyle = C.panel; g.fillRect(PX0, y0, PX1 - PX0, y1 - y0);
    text('沒有溫度資料：瀏覽器讀不到溫度。用 local_server.bat 開遊戲（NVIDIA 顯示卡）才會由本機伺服器讀取 GPU 溫度', PX0 + 10, y0 + 16, 12, C.dim, 500);
  }
  plots.push({ y0, y1 }); y = y1 + 40;

  // 5. CPU 壓力：Chrome 有回報才畫（實測遊戲進行中 Chrome 常常一次都不回報；沒有資料就只在說明寫一行，不畫空的一條）
  if (r.pressure.recs.length) {
  title('CPU 壓力', 'Chrome 回報的等級（依 CPU 負載判斷）', y);
  y0 = y + 14; y1 = y0 + 22;
  g.fillStyle = C.panel; g.fillRect(PX0, y0, PX1 - PX0, y1 - y0);
  {
    const recs = r.pressure.recs;
    recs.forEach((p, i) => {
      const a = tx(p.t), b = tx(i + 1 < recs.length ? recs[i + 1].t : tMax);
      g.fillStyle = PCOL[p.s] ?? C.dim; g.globalAlpha = 0.85; g.fillRect(a, y0, Math.max(1, b - a - 1), y1 - y0); g.globalAlpha = 1;
      if (b - a > 60) text(PRESSURE_LABEL[p.s] ?? p.s, a + 8, y0 + 16, 12, '#06101a', 700);
    });
  }
  plots.push({ y0, y1 });
  } else { y1 = y - 40; }
  // 時間軸刻度
  g.font = font(12, 500); g.fillStyle = C.dim; g.textAlign = 'center';
  const tStep = tMax > 150 ? 30 : 20;
  for (let t = 0; t <= tMax + 0.01; t += tStep) g.fillText(`${t}s`, tx(t), y1 + 18);
  y = y1 + 46;

  // ---- 說明
  const notes = [
    '幀穩定度：穩定 = 1% Low 達平均 FPS 的 80% 以上、相鄰幀差平均 ≤ 1.5 ms、卡頓每分鐘 ≤ 2 次（至少容許 1 次）；普通 = 60% 以上、≤ 3 ms、≤ 10 次；其他為不穩。卡頓 = 幀間隔超過中位數 1.8 倍且多 8 ms 以上。',
    '畫質判定：流暢 = 平均 55 FPS 以上、超過 25 ms 的幀少於 3%、GPU 每幀 14 ms 以內；GPU 14～15.5 ms 為接近上限。',
    '溫度：瀏覽器本身讀不到；用 local_server.bat 開遊戲時，本機伺服器每 2 秒讀一次 nvidia-smi（只有 NVIDIA 顯示卡）。CPU 溫度讀不到。'
      + (r.pressure.recs.length ? 'CPU 壓力是 Chrome 給的等級，不是溫度。' : r.pressure.sup === 'ok' ? 'CPU 壓力：測試期間 Chrome 沒有回報，所以沒有畫。' : 'CPU 壓力：這個瀏覽器不支援。'),
    '測試路線：第三關城市上空固定航線，晴天、時間停止。筆電請插電並使用效能模式再測，省電模式會限制顯示卡的功耗，數字會差很多。',
  ];
  notes.forEach((s, i) => text(s, X0, y + i * 20, 12.5, C.dim, 500));
  // 高度用估的會差一點：畫完知道實際需要多高，不一樣就用正確高度重畫一次（底下留 30 px）
  const need = Math.ceil(y + (notes.length - 1) * 20 + 30);
  if (hFix === undefined && need !== H) return drawReport(cv, r, scale, need);
  return { h: H, x0: PX0, x1: PX1, tMax, plots };
}

function pill(g: CanvasRenderingContext2D, s: string, x: number, y: number, w: number, h: number, col: string, px: number) {
  g.strokeStyle = col; g.lineWidth = 1.5; g.strokeRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5);
  g.fillStyle = col; g.font = font(px, 700); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, x + w / 2, y + h / 2 + 1); g.textBaseline = 'alphabetic';
}

/** 滑鼠指到時間軸：回報那個時間點的數值（畫面上顯示，不會畫進圖片） */
export function probe(r: BenchReport, L: ReportLayout, lx: number) {
  if (lx < L.x0 || lx > L.x1) return null;
  const t = ((lx - L.x0) / (L.x1 - L.x0)) * L.tMax;
  const bk = bucketize(r); const b = bk[Math.min(bk.length - 1, Math.floor(t / 0.5))];
  let gi = 0; for (let i = 0; i < r.buckets.t.length; i++) if (Math.abs(r.buckets.t[i] - t) < Math.abs(r.buckets.t[gi] - t)) gi = i;
  let fi = 0, lo = 0, hi = r.frames.t.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (r.frames.t[m] < t) lo = m + 1; else hi = m - 1; } fi = Math.min(r.frames.t.length - 1, lo);
  const mk = r.marks.find((m) => t >= m.t0 && t < m.t1);
  const phase = t < r.warm ? '暖機' : mk ? mk.label + (t < mk.tm ? '（穩定中）' : '') : '';
  let ps = ''; for (const p of r.pressure.recs) if (p.t <= t) ps = PRESSURE_LABEL[p.s] ?? p.s;
  let hw: { temp: number | null; power: number | null; clock: number | null } | null = null;
  if (r.hw && r.hw.recs.length) { let k = 0; for (let i = 0; i < r.hw.recs.length; i++) if (Math.abs(r.hw.recs[i].t - t) < Math.abs(r.hw.recs[k].t - t)) k = i; if (Math.abs(r.hw.recs[k].t - t) < 3) hw = r.hw.recs[k]; }
  return { t, phase, fps: b?.fps ?? null, dt: r.frames.dt[fi] ?? null, cpu: b?.cpu ?? null, gpu: r.buckets.gpu[gi] ?? null, pressure: ps, hw };
}

export function reportFileName(r: BenchReport) {
  const d = new Date(r.at), p = (n: number) => String(n).padStart(2, '0');
  return `AzureRequiem_效能測試_${r.version}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.png`;
}
export type { BenchStat };
