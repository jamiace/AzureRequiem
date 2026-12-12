/**
 * 46.82：粒子排序鍵與粒子池滿時的覆蓋策略（純函式，方便單元測試）。
 */
/** 排序鍵（Float64，53 位元內的整數）：層號 4 位元｜反轉的距離 13 位元｜產生序號 21 位元｜粒子編號 15 位元。
 *   同一層、同樣距離（量化後）的粒子照產生先後畫（舊的先畫），粒子死亡時被搬到別的編號也不會改變順序 */
export const SERIAL_MASK = 0x1fffff;
export function stableKey(band: number, quantized: number, serial: number, i: number) {
  return ((band * 8192 + (8191 - quantized)) * 2097152 + (serial & SERIAL_MASK)) * 32768 + i;
}
export const keyIndex = (k: number) => k - Math.floor(k / 32768) * 32768;
/** 距離量化：log2(1 + d) × 400，最大 8191 */
export const quantDist = (d: number) => Math.min(8191, (Math.log2(1 + Math.max(0, d)) * 400) | 0);
/** 量化距離加遲滯：prev < 0 = 還沒有；連續值離目前的格超過 ±2 格才換格 */
export const hystQ = (prev: number, q: number) => (prev < 0 || Math.abs(q - prev) > 2 ? q | 0 : prev);
/** 46.82：出生淡入（x = 經過的比例 × 速率）：從 0 開始、平滑（smoothstep），不是一出生就跳到 25%／40% */
export const fadeIn = (x: number) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };
/** 池滿時要覆蓋哪一顆：從 cursor 起看 win 顆，挑剩餘壽命比例（life / maxLife）最小的（最接近淡出）。
 *   還沒出現的延後粒子（life > maxLife）比例 > 1，不會優先被挑 */
export function pickOverwrite(life: Float32Array, maxLife: Float32Array, cap: number, cursor: number, win = 32) {
  let best = cursor % cap, bestR = Infinity;
  const n = Math.min(win, cap);
  for (let k = 0; k < n; k++) {
    const i = (cursor + k) % cap;
    const r = life[i] / Math.max(1e-6, maxLife[i]);
    if (r < bestR) { bestR = r; best = i; }
  }
  return best;
}
