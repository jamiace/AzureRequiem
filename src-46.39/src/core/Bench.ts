/**
 * 第 45.67 版（導演指定）：設定頁的「效能測試與建議畫質」。
 *   取代原本的「效能不足時自動降級」（那個會在遊戲中途把體積雲換成一般立體雲，重新編譯約 60 個著色器、實測卡死 21 秒，而且玩家不知道設定被改了）。
 *   測試：重新載入遊戲 → 第三關自由飛行、固定路線（關渡往高譚市的最後 5 公里，高度 550 m、250 m/s、晴朗 17:20 時間停止）→
 *   依序量「雲：最高、高、中」；中也跟不上時再量中＋繪製解析度 85%、70%。每一段先穩定 4 秒再量 16 秒。
 *   每一段記錄：平均 FPS、幀間隔的第 95 百分位、超過 25 ms 的幀的比例、GPU 每幀時間（瀏覽器有 GPU 計時才有）。
 *   建議 = 通過的最高一段。全部不通過 → 建議「雲：低（一般立體雲）」＋最低解析度，這一項沒有實際量（切換要重新編譯著色器），結果上會標「推估」。
 *   套不套用由玩家決定，測試本身不會改任何設定。
 * 第 45.68 版（導演指定）：完整測試模式、測完的圖表報告（FPS、幀時間、CPU、GPU、CPU 壓力）與幀穩定度評等，圖表可存成圖片（見 ui/BenchReport.ts）。
 */
export type CloudTier = 'max' | 'high' | 'mid' | 'low';
export const TIER_LABEL: Record<CloudTier, string> = { max: '最高', high: '高', mid: '中', low: '低' };
export const TIER_DESC: Record<CloudTier, string> = {
  max: '體積雲・完整步數：遠處的雲全部畫出來，最吃顯示卡',
  high: '體積雲・標準（預設）',
  mid: '體積雲・運算量減半：雲的細節與遠處略少',
  low: '一般立體雲：最省效能，不能飛進雲裡',
};

export interface BenchStage { id: string; tier: CloudTier; scale: number; label: string }
/**
 * 第 45.68 版：每一段多了 CPU、1% Low 與幀穩定度。
 *   cpu = 遊戲主執行緒每幀的工作時間（JavaScript＋送出繪圖指令），不是 CPU 使用率
 *   low1 = 最慢的 1% 幀的平均 FPS；jitter = 相鄰兩幀間隔差的平均（ms，越小越穩）；stutter = 卡頓次數（幀間隔 > 中位數 ×1.8 且多 8 ms 以上）
 */
export interface BenchStat { fps: number; p95: number; slow: number; gpu: number | null; frames: number; cpu?: number; low1?: number; jitter?: number; stutter?: number; med?: number; secs?: number; stab?: StabGrade }
export interface BenchResult {
  at: number; version: string; gpu: string; size: string;
  stages: (BenchStage & BenchStat & { pass: boolean })[];
  rec: { tier: CloudTier; scale: number; estimated: boolean; quality?: 'low'; edge?: boolean };
  gpuTimer: boolean;
}

/** 暖機 30 秒（第 45.68 版從 20 秒加長）：導演的筆電實測，顯示卡開頭約 26 秒全速（95～130 W），之後降到持續功耗（約 55 W）。
 *  暖機要涵蓋這段，第一段「最高」才不會一半在全速、一半在降速，量到的是長時間遊玩的效能 */
export const BENCH_WARM_SEC = 30, BENCH_SETTLE_SEC = 4, BENCH_MEASURE_SEC = 16;
/** 路線：關渡 (11100, 12900) 往高譚市 (17000, 28500) 的最後 5 公里；暖機時先飛前面那 5 公里 */
export const BENCH_ROUTE = { from: [11100, 12900] as [number, number], to: [17000, 28500] as [number, number], alt: 550, speed: 250, len: 5000 };

export const BENCH_MAIN: BenchStage[] = [
  { id: 'max', tier: 'max', scale: 1, label: '雲：最高' },
  { id: 'high', tier: 'high', scale: 1, label: '雲：高' },
  { id: 'mid', tier: 'mid', scale: 1, label: '雲：中' },
];
export const BENCH_EXTRA: BenchStage[] = [
  { id: 'mid85', tier: 'mid', scale: 0.85, label: '雲：中＋解析度 85%' },
  { id: 'mid70', tier: 'mid', scale: 0.7, label: '雲：中＋解析度 70%' },
];

/**
 * 判定：平均 55 FPS 以上、超過 25 ms 的幀不到 3% 才算跟得上。有 GPU 計時時再看餘裕：
 *   GPU 每幀 ≤ 14 ms = 流暢（留 16% 給戰鬥的特效與爆炸）；14～15.5 ms = 接近上限（仍建議，但會註明）；超過 15.5 ms = 不夠。
 *   第一版用單一門檻 14.5 ms，導演電腦上「高」連量兩次是 14.9、14.2 ms，建議在高、中之間跳；中間留一段「接近上限」，同一台電腦的建議才穩定
 */
export type BenchGrade = 'ok' | 'edge' | 'bad';
export function stageGrade(s: BenchStat): BenchGrade {
  if (!(s.fps >= 55 && s.slow < 0.03)) return 'bad';
  if (s.gpu === null || s.gpu <= 14) return 'ok';
  return s.gpu <= 15.5 ? 'edge' : 'bad';
}
export function stagePass(s: BenchStat): boolean { return stageGrade(s) !== 'bad'; }

export function summarize(intervals: number[], gpuMs: number | null, cpuMs: number[] = []): BenchStat {
  const n = intervals.length;
  if (!n) return { fps: 0, p95: 0, slow: 1, gpu: gpuMs, frames: 0 };
  const tot = intervals.reduce((a, b) => a + b, 0);
  const sorted = intervals.slice().sort((a, b) => a - b);
  const p95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))];
  const slow = intervals.filter((d) => d > 25).length / n;
  const st = stability(intervals);
  const cpu = cpuMs.length ? cpuMs.reduce((a, b) => a + b, 0) / cpuMs.length : undefined;
  const r: BenchStat = { fps: n * 1000 / tot, p95, slow, gpu: gpuMs, frames: n, cpu, ...st };
  r.stab = stabGrade(r);
  return r;
}

/** 第 45.68 版（導演指定）：幀穩定度。只看幀間隔，和平均 FPS 高低無關（穩定的 45 FPS 也算穩定） */
export function stability(iv: number[]) {
  const n = iv.length;
  if (n < 2) return { low1: 0, jitter: 0, stutter: 0, med: 0, secs: 0 };
  const s = iv.slice().sort((a, b) => a - b);
  const med = s[n >> 1];
  const k = Math.max(1, Math.round(n * 0.01));
  let w = 0; for (let i = n - k; i < n; i++) w += s[i];
  const low1 = 1000 / (w / k);
  let j = 0; for (let i = 1; i < n; i++) j += Math.abs(iv[i] - iv[i - 1]);
  const lim = Math.max(med * 1.8, med + 8);
  const stutter = iv.filter((d) => d > lim).length;
  const secs = iv.reduce((a, b) => a + b, 0) / 1000;
  return { low1, jitter: j / (n - 1), stutter, med, secs };
}
/**
 * 穩定度評等：
 *   穩定 = 1% Low 達平均 FPS 的 80% 以上、相鄰幀差平均 ≤ 1.5 ms、卡頓每分鐘 ≤ 2 次（量測不到 1 分鐘時至少容許 1 次）
 *   普通 = 1% Low 達 60% 以上、幀差 ≤ 3 ms、卡頓每分鐘 ≤ 10 次
 *   不穩 = 其他
 *   第一版是每分鐘 ≤ 1 次：一段只量 30 秒，掉 1 幀就換算成 2 次／分 → 只能拿「普通」，比 GPU 更吃緊的一段還差（導演電腦實測），所以放寬並保底 1 次
 */
export type StabGrade = 'good' | 'fair' | 'poor';
export const STAB_LABEL: Record<StabGrade, string> = { good: '穩定', fair: '普通', poor: '不穩' };
export function stabGrade(s: BenchStat): StabGrade {
  if (s.low1 === undefined || !s.fps) return 'poor';
  const ratio = s.low1 / s.fps, n = s.stutter ?? 0, min = (s.secs ?? 0) / 60, j = s.jitter ?? 0;
  if (ratio >= 0.8 && j <= 1.5 && n <= Math.max(1, 2 * min)) return 'good';
  if (ratio >= 0.6 && j <= 3 && n <= Math.max(2, 10 * min)) return 'fair';
  return 'poor';
}
export function perMinute(s: BenchStat) { return s.secs ? (s.stutter ?? 0) / (s.secs / 60) : 0; }

/** 第 45.68 版：測試模式。quick = 建議畫質（每段量 16 秒，中也跟不上才加測）；full = 完整測試（五段全測、每段量 30 秒） */
export type BenchMode = 'quick' | 'full';
export const BENCH_MODE: Record<BenchMode, { label: string; measure: number; stages: BenchStage[] }> = {
  quick: { label: '建議畫質測試', measure: BENCH_MEASURE_SEC, stages: BENCH_MAIN },
  full: { label: '完整測試', measure: 30, stages: [...BENCH_MAIN, ...BENCH_EXTRA] },
};
export function benchSeconds(m: BenchMode) { const d = BENCH_MODE[m]; return BENCH_WARM_SEC + d.stages.length * (BENCH_SETTLE_SEC + d.measure); }

/** 測試過程的完整紀錄（畫圖表用）。frames：測試開始後每一幀；buckets：每 0.5 秒一格的 GPU 時間 */
export type PressureState = 'nominal' | 'fair' | 'serious' | 'critical';
export const PRESSURE_LABEL: Record<PressureState, string> = { nominal: '正常', fair: '普通', serious: '偏高', critical: '嚴重' };
export interface BenchMark { label: string; t0: number; tm: number; t1: number }
export interface BenchReport {
  v: 1; at: number; version: string; mode: BenchMode;
  gpu: string; size: string; view: string; dpr: number; hz: number; cores: number; browser: string; gpuTimer: boolean;
  warm: number; marks: BenchMark[];
  stages: (BenchStage & BenchStat & { pass: boolean })[];
  rec: BenchResult['rec'];
  frames: { t: number[]; dt: number[]; cpu: number[] };
  buckets: { t: number[]; gpu: (number | null)[] };
  pressure: { sup: 'ok' | 'unsupported' | 'error'; recs: { t: number; s: PressureState }[]; focus?: number };
  /** 第 45.68 版：GPU 溫度等（只有用 local_server.bat 開遊戲、NVIDIA 顯示卡時才有；網頁版讀不到） */
  hw?: { sup: 'ok' | 'none'; name?: string; recs: HwRec[] };
}
export interface HwRec { t: number; temp: number | null; util: number | null; clock: number | null; power: number | null }
const RKEY = 'azr.benchReport';
export function loadReport(): BenchReport | null { try { const s = localStorage.getItem(RKEY); const r = s ? JSON.parse(s) : null; return r && r.v === 1 ? r : null; } catch { return null; } }
export function saveReport(r: BenchReport) { try { localStorage.setItem(RKEY, JSON.stringify(r)); } catch { /* 空間不足：圖表只在這次看得到 */ } }

export function recommend(stages: (BenchStage & BenchStat & { pass: boolean })[]): BenchResult['rec'] {
  const ok = stages.find((s) => s.pass);
  if (ok) return { tier: ok.tier, scale: ok.scale, estimated: false, edge: stageGrade(ok) === 'edge' };
  return { tier: 'low', scale: 0.85, estimated: true, quality: 'low' };
}

const KEY = 'azr.benchResult';
export function loadBench(): BenchResult | null { try { const s = localStorage.getItem(KEY); return s ? JSON.parse(s) : null; } catch { return null; } }
export function saveBench(r: BenchResult) { try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* 無法儲存 */ } }

/** 設定 → 雲的等級（設定頁、效能測試共用） */
export function tierOf(s: { clouds: string; cloudForce: boolean; cloudHalf?: boolean }): CloudTier {
  if (s.clouds === 'classic') return 'low';
  return s.cloudForce ? 'max' : s.cloudHalf ? 'mid' : 'high';
}
export function setTier(s: { clouds: string; cloudForce: boolean; cloudHalf?: boolean }, t: CloudTier) {
  s.clouds = t === 'low' ? 'classic' : 'volumetric';
  s.cloudForce = t === 'max';
  s.cloudHalf = t === 'mid';
}
