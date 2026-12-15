import { D03, D03_FINE_BOX } from '../world/terrain';

/**
 * 第三關「畫出來的」地形高度（第 45.26 版）：照實際的網格三角形內插（和畫面完全一致），樹、岸壁、建築、橋墩貼地用。
 *   碰撞用的高度（terrain.ts）是資料本身，網格是 72 m 一格的折面，兩者在山坡上可以差好幾公尺；而且海岸外一圈的網格被抬高過（見 d03Geo.ts）。
 */
export interface Patch { x0: number; z0: number; step: number; seg: number; y: Float32Array }
const TILES = new Map<number, Patch>();
let FINE: Patch | null = null;
/** ⑦階段 b：外圈（本體以外）畫出來的地面（OuterTerrain 最細那一級的 72 m 網格，三角形內插；細部區、海上回傳 null）。外圈建好時登記 */
let OUTER_Y: ((x: number, z: number) => number | null) | null = null;
export function d03GroundOuter(f: ((x: number, z: number) => number | null) | null) { OUTER_Y = f; }
export function d03GroundReset() { TILES.clear(); FINE = null; }      // OUTER_Y 不清：外圈資料只讀一次（本體重建時外圈不會重登記）
/** WorldView 建好一塊地形時登記：x0、z0 是第 0 個頂點的世界座標，step 格距，seg 格數，y 是每個頂點的畫面高度（(seg+1)² 個，列優先：z 一列） */
export function d03GroundRegister(fine: boolean, x0: number, z0: number, step: number, seg: number, y: Float32Array) {
  const p = { x0, z0, step, seg, y };
  if (fine) FINE = p; else TILES.set(Math.round((x0 + D03.half) / (D03.tile * D03.grid)) * 100 + Math.round((z0 + D03.half) / (D03.tile * D03.grid)), p);
}
function sample(p: Patch, x: number, z: number): number {
  const fx = (x - p.x0) / p.step, fz = (z - p.z0) / p.step, W1 = p.seg + 1;
  const ix = Math.min(p.seg - 1, Math.max(0, Math.floor(fx))), iz = Math.min(p.seg - 1, Math.max(0, Math.floor(fz)));
  const u = fx - ix, v = fz - iz, y = p.y;
  const ha = y[iz * W1 + ix], hb = y[(iz + 1) * W1 + ix], hc = y[(iz + 1) * W1 + ix + 1], hd = y[iz * W1 + ix + 1];
  return u + v <= 1 ? ha + u * (hd - ha) + v * (hb - ha) : hc + (1 - u) * (hb - hc) + (1 - v) * (hd - hc);
}
/** ⑦階段 b2：本體第 (tx, tz) 塊（0～8）登記的頂點高度（OuterTerrain 在 ?zb2 時直接用，和本體網格逐點相同）；還沒建好回傳 null */
export function d03GroundTile(tx: number, tz: number): Patch | null { return TILES.get(tx * 100 + tz) ?? null; }
/** 畫面上 (x, z) 的地形高度；那裡沒有地形網格（外海）回傳 null */
export function d03GroundY(x: number, z: number): number | null {
  const fb = D03_FINE_BOX;
  if (FINE && x >= fb[0] && x <= fb[2] && z >= fb[1] && z <= fb[3]) return sample(FINE, x, z);
  const S = D03.tile * D03.grid, tx = Math.floor((x + D03.half) / S), tz = Math.floor((z + D03.half) / S);
  const p = TILES.get(tx * 100 + tz);
  if (p) return sample(p, x, z);
  if (OUTER_Y && (Math.abs(x) > D03.half || Math.abs(z) > D03.half)) return OUTER_Y(x, z);
  return null;
}
