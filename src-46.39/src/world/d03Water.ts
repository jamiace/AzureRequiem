import { loadLazyBin } from './terrain';
import waterBin from '../../assets/terrain/lazy/d03_water.bin';

/**
 * 45.78（使用者回報：一堆樹種在河道上面）：第三關「畫面上的水」在 CPU 這邊的查表。
 *   畫面的海岸、河岸是著色器依海岸距離場（coast_sdf.png，20 m 一格）逐像素裁出來的；
 *   但樹、地面單位原本只看 72 m（港口 18 m）一格的地形高度（terrainHeightSigned ≥ 3 就種）。河道窄、河岸一帶的格點
 *   高度常在 3 m 以上（上游的河面本來就高於海面），所以畫面上是水的地方也種了樹（全圖約 2.4 萬棵在水面上，集中在淡水河、基隆河、新店溪沿岸）。
 *   這裡讀同一張距離場（tools/build_d03_water.py 轉成 d03_water.bin），回傳和畫面一致的「到岸距離」。
 */
let D: { W: number; T: number; nt: number; idx: Int32Array; val: Int8Array; px: Uint8Array } | null = null;
const HALF = 64800;
function data() {
  if (D) return D;
  const u = loadLazyBin(waterBin), c = new Uint8Array(u.byteLength); c.set(u);
  const h = new Int32Array(c.buffer, 0, 4), [W, T, nt, k] = [h[0], h[1], h[2], h[3]];
  let o = 16;
  const idx = new Int32Array(c.buffer, o, nt * nt); o += nt * nt * 4;
  const val = new Int8Array(c.buffer, o, nt * nt); o += nt * nt;
  D = { W, T, nt, idx, val, px: new Uint8Array(c.buffer, o, k * T * T) };
  return D;
}
function cell(d: NonNullable<typeof D>, i: number, j: number): number {
  i = i < 0 ? 0 : i >= d.W ? d.W - 1 : i; j = j < 0 ? 0 : j >= d.W ? d.W - 1 : j;
  const ti = (i / d.T) | 0, tj = (j / d.T) | 0, t = tj * d.nt + ti, k = d.idx[t];
  if (k < 0) return d.val[t];
  return d.px[k * d.T * d.T + (j - tj * d.T) * d.T + (i - ti * d.T)] - 128;
}
/**
 * 第三關 (x, z) 到岸邊的距離（公尺，陸地為正、水面為負），和畫面上的海岸、河岸一致（雙線性內插，同著色器）。
 *   離岸 40 m 以外回傳保守值（≥ 40 或 ≤ -40），最多 ±127；地圖外回傳 -127（海）。
 */
export function d03ShoreDist(x: number, z: number): number {
  if (x <= -HALF || x >= HALF || z <= -HALF || z >= HALF) return -127;
  const d = data(), u = (x + HALF) / (2 * HALF) * d.W - 0.5, v = (z + HALF) / (2 * HALF) * d.W - 0.5;
  const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
  return (cell(d, i, j) * (1 - a) + cell(d, i + 1, j) * a) * (1 - b) + (cell(d, i, j + 1) * (1 - a) + cell(d, i + 1, j + 1) * a) * b;
}
