import wlevBin from '../../assets/terrain/lazy/d03_wlev.bin';

/**
 * 46.42（導演：各水體各自的水位）：主地圖（本體 ±64.8 km）內陸水面的高度（tools/d03_water/body_water.py 產生，gzip）。
 *   20 m 一格、40 × 40 格一塊，只存有水面網格的塊；值 = 水面的畫面高度 × 8（int16），−32768 = 這格沒有水面網格（海、和海面同高的河段）。
 *   水位從河口 0 m 往上游單調升高（和海面之間沒有台階），湖、池、埤塘是平的；畫面上的洞（河岸）由海岸距離場裁出來，洞裡看到這層水面。
 */
export const WLEV = { ready: false, CN: 0, T: 0, nt: 0, idx: new Int32Array(0), q: new Int16Array(0) };
export const WLEV_HALF = 64800, WLEV_CG = 20;
let loading: Promise<void> | null = null;
export function loadD03Wlev(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const src = wlevBin as unknown;
    if (typeof DecompressionStream !== 'function') return;
    const st = src instanceof Uint8Array ? new Blob([src]).stream() : (await fetch(String(src))).body;
    if (!st) return;
    const b = await new Response(st.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const u8 = new Uint8Array(b);
    if (u8[0] !== 65 || u8[1] !== 90 || u8[2] !== 87 || u8[3] !== 49) throw new Error('d03_wlev 格式不符');
    const h = new Int32Array(b.slice(4, 20)), [CN, T, nt, K] = [h[0], h[1], h[2], h[3]];
    const idx = new Int32Array(b.slice(20, 20 + nt * nt * 4));
    const q = new Int16Array(b.slice(20 + nt * nt * 4, 20 + nt * nt * 4 + K * T * T * 2));
    Object.assign(WLEV, { CN, T, nt, idx, q, ready: true });
  })().catch((e) => { console.warn('[d03] 內陸水面讀取失敗', e); });
  return loading;
}
/** 第 (i, j) 格（20 m）的水面畫面高度；沒有水面網格回傳 NaN */
export function wlevCell(i: number, j: number): number {
  const W = WLEV; if (!W.ready || i < 0 || j < 0 || i >= W.CN || j >= W.CN) return NaN;
  const ti = (i / W.T) | 0, tj = (j / W.T) | 0, k = W.idx[tj * W.nt + ti];
  if (k < 0) return NaN;
  const v = W.q[k * W.T * W.T + (j - tj * W.T) * W.T + (i - ti * W.T)];
  return v === -32768 ? NaN : v / 8;
}
/** 世界座標 (x, z) 的內陸水面畫面高度（最近的格）；沒有回傳 NaN */
export function wlevAt(x: number, z: number): number {
  return wlevCell(Math.floor((x + WLEV_HALF) / WLEV_CG), Math.floor((z + WLEV_HALF) / WLEV_CG));
}
