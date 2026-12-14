import coastBin from '../../assets/terrain/lazy/d03_ocoast.bin';

/**
 * 46.19（ROG：基隆港池沒有水、蘇澳／南寮／烏石的海岸是 72 m 方格鋸齒）：外圈（本體 ±64.8 km 以外）的真實海岸線距離場。
 *   來源：Overture base/land（OSM 海岸線做成的陸地、島、小島），tools/d03_outer/outer_coast.py。
 *   2304 m 一塊、每塊 256² 像素（9 m 一像素），只存海岸線經過的塊；值＝128 + 到岸距離 m（陸地正，±127 截斷）。其他塊 -1 全陸地、-2 全海。
 *   用途：外圈地形格點依岸線挖海／墊岸（d03Outer.ts）、外圈地形逐像素切出海岸線（OuterTerrain）、岸壁（OuterCoastWalls）、港池裡的建築不放。
 */
export const OCOAST_HALF = 194400;
export const OCOAST = { ready: false, T: 2304, PX: 256, N: 0, K: 0, idx: new Int16Array(0), layers: new Uint8Array(0), lines: [] as Float32Array[] };
let loading: Promise<void> | null = null;
export function loadOuterCoast(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const src = coastBin as unknown;
    if (typeof DecompressionStream !== 'function') return;
    const st = src instanceof Uint8Array ? new Blob([src]).stream() : (await fetch(String(src))).body;
    if (!st) return;
    const b = await new Response(st.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const u8 = new Uint8Array(b);
    if (u8[0] !== 65 || u8[1] !== 90 || u8[2] !== 79 || u8[3] !== 67) throw new Error('d03_ocoast 格式不符');
    const dv = new DataView(b);
    const T = dv.getInt32(4, true), PX = dv.getInt32(8, true), N = dv.getInt32(12, true), K = dv.getInt32(16, true);
    let o = 20;
    const idx = new Int16Array(b.slice(o, o + N * N * 2)); o += N * N * 2;
    const layers = new Uint8Array(b, o, K * PX * PX); o += K * PX * PX;
    const nl = dv.getInt32(o, true); o += 4;
    const cnt = new Int32Array(b.slice(o, o + nl * 4)); o += nl * 4;
    const pts = new Float32Array(b.slice(o));
    const lines: Float32Array[] = []; let p = 0;
    for (let k = 0; k < nl; k++) { lines.push(pts.subarray(p * 2, (p + cnt[k]) * 2)); p += cnt[k]; }
    Object.assign(OCOAST, { T, PX, N, K, idx, layers, lines, ready: true });
  })().catch((e) => { console.warn('[d03] 外圈海岸讀取失敗', e); });
  return loading;
}
/** (x, z) 到真實海岸的距離（m，陸地正、海負；±127 截斷；全陸地塊 999、全海塊 -999）；沒讀好或在範圍外回傳 NaN */
export function outerCoastDist(x: number, z: number): number {
  if (!OCOAST.ready) return NaN;
  const { T, PX, N } = OCOAST;
  const fx = (x + OCOAST_HALF) / T, fz = (z + OCOAST_HALF) / T, i = Math.floor(fx), j = Math.floor(fz);
  if (i < 0 || j < 0 || i >= N || j >= N) return NaN;
  const k = OCOAST.idx[j * N + i];
  if (k === -1) return 999; if (k === -2) return -999;
  const u = (fx - i) * PX - 0.5, v = (fz - j) * PX - 0.5;
  const a = Math.max(0, Math.min(PX - 1, Math.floor(u))), c = Math.max(0, Math.min(PX - 1, Math.floor(v))), a1 = Math.min(PX - 1, a + 1), c1 = Math.min(PX - 1, c + 1);
  const tu = Math.max(0, Math.min(1, u - a)), tv = Math.max(0, Math.min(1, v - c)), L = OCOAST.layers, base = k * PX * PX;
  const s = (p: number, q: number) => L[base + q * PX + p];
  const val = (s(a, c) * (1 - tu) + s(a1, c) * tu) * (1 - tv) + (s(a, c1) * (1 - tu) + s(a1, c1) * tu) * tv;
  return val - 128;
}
