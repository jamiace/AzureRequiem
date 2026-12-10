import owatBin from '../../assets/terrain/lazy/d03_owat.bin';

/**
 * 46.44：外圈（本體 ±64.8 km 以外）的內陸水面：河、湖、池、埤塘（tools/d03_water/outer_water.py 產生，gzip）。
 *   和外圈海岸距離場（d03OuterCoast）同一套 2304 m 方塊，每塊 96²（24 m 一格），只存有內陸水的塊：
 *   距離場（128 ＋ 到水邊距離 m，陸地正）：外圈地形著色器依它逐像素裁掉水面範圍；
 *   水面畫面高度 ×8（int16，−32768＝沒有水面網格）：洞裡畫的水面（各水體各自水位，入海處接 0 m 海面）；
 *   岸壁折線（距離場 0 等高線）。
 */
export const OWAT_HALF = 194400;
export const OWAT = { ready: false, N: 0, T: 2304, PX: 96, K: 0, idx: new Int16Array(0), sdf: new Uint8Array(0), y: new Int16Array(0), lines: [] as Float32Array[] };
let loading: Promise<void> | null = null;
export function loadOuterWater(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const src = owatBin as unknown;
    if (typeof DecompressionStream !== 'function') return;
    const st = src instanceof Uint8Array ? new Blob([src]).stream() : (await fetch(String(src))).body;
    if (!st) return;
    const b = await new Response(st.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const u8 = new Uint8Array(b);
    if (u8[0] !== 65 || u8[1] !== 90 || u8[2] !== 87 || u8[3] !== 50) throw new Error('d03_owat 格式不符');
    const h = new Int32Array(b.slice(4, 24)), [N, T, PX, K, NL] = [h[0], h[1], h[2], h[3], h[4]];
    let o = 24;
    const idx = new Int16Array(b.slice(o, o + N * N * 2)); o += N * N * 2;
    const sdf = new Uint8Array(b.slice(o, o + K * PX * PX)); o += K * PX * PX;
    const y = new Int16Array(b.slice(o, o + K * PX * PX * 2)); o += K * PX * PX * 2;
    const cnt = new Int32Array(b.slice(o, o + NL * 4)); o += NL * 4;
    const pts = new Float32Array(b.slice(o));
    const lines: Float32Array[] = []; let p = 0;
    for (let k = 0; k < NL; k++) { lines.push(pts.subarray(p * 2, (p + cnt[k]) * 2)); p += cnt[k]; }
    Object.assign(OWAT, { N, T, PX, K, idx, sdf, y, lines, ready: true });
  })().catch((e) => { console.warn('[d03] 外圈內陸水面讀取失敗', e); });
  return loading;
}
/** (x, z) 到外圈內陸水邊的距離（m，陸地正、水面負；±127 截斷）；沒有內陸水的塊回傳 127 */
export function outerInlandDist(x: number, z: number): number {
  const W = OWAT; if (!W.ready) return 127;
  const fx = (x + OWAT_HALF) / W.T, fz = (z + OWAT_HALF) / W.T, i = Math.floor(fx), j = Math.floor(fz);
  if (i < 0 || j < 0 || i >= W.N || j >= W.N) return 127;
  const k = W.idx[j * W.N + i]; if (k < 0) return 127;
  const PX = W.PX, u = (fx - i) * PX - 0.5, v = (fz - j) * PX - 0.5;
  const a = Math.max(0, Math.min(PX - 1, Math.floor(u))), c = Math.max(0, Math.min(PX - 1, Math.floor(v))), a1 = Math.min(PX - 1, a + 1), c1 = Math.min(PX - 1, c + 1);
  const tu = Math.max(0, Math.min(1, u - a)), tv = Math.max(0, Math.min(1, v - c)), base = k * PX * PX, L = W.sdf;
  const s = (p: number, q: number) => L[base + q * PX + p];
  return (s(a, c) * (1 - tu) + s(a1, c) * tu) * (1 - tv) + (s(a, c1) * (1 - tu) + s(a1, c1) * tu) * tv - 128;
}
/** 第 (i, j) 格（24 m，從 −OWAT_HALF 起算）的水面畫面高度；沒有回傳 NaN */
export function owatCell(i: number, j: number): number {
  const W = OWAT; if (!W.ready) return NaN;
  const PX = W.PX, ti = Math.floor(i / PX), tj = Math.floor(j / PX);
  if (ti < 0 || tj < 0 || ti >= W.N || tj >= W.N) return NaN;
  const k = W.idx[tj * W.N + ti]; if (k < 0) return NaN;
  const v = W.y[k * PX * PX + (j - tj * PX) * PX + (i - ti * PX)];
  return v === -32768 ? NaN : v / 8;
}
export function owatAt(x: number, z: number): number {
  const cg = OWAT.T / OWAT.PX; return owatCell(Math.floor((x + OWAT_HALF) / cg), Math.floor((z + OWAT_HALF) / cg));
}
