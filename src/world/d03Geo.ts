import { fitTunnelApproaches } from './tunnel';
import { applyT64Lines } from './d03T64Ends';
import { applyMainStruct } from './d03MainProfile';
import { d03ShoreDist } from './d03Water';
import { loadLazyBin, prefetchLazyBin } from './terrain';
import { BLD_HK } from './bldScale';
import coastBin from '../../assets/terrain/lazy/d03_coast.bin';
import structBin from '../../assets/terrain/lazy/d03_struct.bin';

/**
 * 第三關的真實地理資料（第 45.26 版，tools/build_d03_geo.py、build_d03_struct.py 產生）：
 *   - 海岸（d03_coast.bin）：成像用的網格高度修正（海岸外一圈抬到水面上，著色器再依海岸距離場裁掉）、岸壁的折線。
 *     碰撞仍然用原本的低解析度高度（terrain.ts）。
 *   - 結構（d03_struct.bin）：淡水、八里、林口、關渡一帶的真實建築外形（Overture Maps／OpenStreetMap，外形、位置與高度都照地圖放大 2 倍；高度倍率見 bldScale.ts）、
 *     高架道路與橋梁的中心線與橋面高度（Overture Maps 道路的 is_bridge／level）。
 * 只在進第三關時讀一次。
 */
export interface D03Coast { coarse: Map<number, number>; fine: Map<number, number>; polys: Float32Array[] }
export interface D03Struct {
  /** 建築：外形頂點（x, z 交錯）在 pts 的起點與點數、底部高度、高度、種類（0 一般、1 高樓、2 廠房倉庫、3 油槽筒倉）、亂數 */
  bStart: Int32Array; bCount: Int32Array; bBase: Float32Array; bH: Float32Array; bKind: Uint8Array; bSeed: Float32Array; bPts: Float32Array;
  /** 高架道路：每條的點（x, z, 橋面高, 地面高）、種類（0 道路、1 軌道）、寬度、是否是淡江大橋的引橋 */
  lines: { pts: Float32Array; kind: number; w: number; main: number; wall?: number; reach?: number; walls?: Uint8Array; a0?: number; land?: number[] }[];      // 46.69 reach：橋面底下壓地形的範圍（路面邊往外幾 m，沒有 = 15；d03T64Ends.ts）；main：0 一般、1 淡江大橋的引道、2 淡江大橋主橋的車道（第 45.27 版）；46.69 wall = 1：平面路段的路堤（兩側擋土牆到地面，見 d03T64Ends.ts）
}
let COAST: D03Coast | null = null, STRUCT: D03Struct | null = null;

function aligned(src: unknown): ArrayBuffer { const u = loadLazyBin(src), c = new Uint8Array(u.byteLength); c.set(u); return c.buffer; }

export function d03Coast(): D03Coast {
  if (COAST) return COAST;
  const b = aligned(coastBin), h = new Int32Array(b, 4, 5);
  const [nc, nf, np, npts] = [h[0], h[1], h[2], h[3]];
  let o = 24;
  const ci = new Int32Array(b, o, nc); o += nc * 4; const cy = new Float32Array(b, o, nc); o += nc * 4;
  const fi = new Int32Array(b, o, nf); o += nf * 4; const fy = new Float32Array(b, o, nf); o += nf * 4;
  const pl = new Int32Array(b, o, np); o += np * 4;
  const coarse = new Map<number, number>(), fine = new Map<number, number>(), polys: Float32Array[] = [];
  for (let i = 0; i < nc; i++) coarse.set(ci[i], cy[i]);
  for (let i = 0; i < nf; i++) fine.set(fi[i], fy[i]);
  for (let i = 0; i < np; i++) { polys.push(new Float32Array(b, o, pl[i] * 2)); o += pl[i] * 8; }
  void npts;
  COAST = { coarse, fine, polys };
  return COAST;
}

/** 46.15：背景先抓建築資料檔（見 Buildings.prebuildBuildingIndex） */
export async function prefetchD03Struct(): Promise<void> { if (!STRUCT) await prefetchLazyBin(structBin); }
/**
 * 46.19（ROG 實拍 hang1：八里、淡水河岸幾處「地面小路 → 一段 30～40 m 的深色橋板 → 跨過岸壁 → 直接伸進水裡」）：
 *   45.99 補缺口（d03_patch_gaps）時把 OSM 的下水坡道／小碼頭當成道路缺口補了橋面。60 m 以下、寬 10 m 以下、一端在水面裡的線不畫。
 */
function boatRamp(l: { pts: Float32Array; w: number; main: number }): boolean {
  const P = l.pts, n = P.length / 4; if (l.main || l.w > 10 || n < 2) return false;
  let len = 0; for (let k = 0; k + 1 < n; k++) len += Math.hypot(P[k * 4 + 4] - P[k * 4], P[k * 4 + 5] - P[k * 4 + 1]);
  if (len > 60) return false;
  return d03ShoreDist(P[0], P[1]) < -3 || d03ShoreDist(P[(n - 1) * 4], P[(n - 1) * 4 + 1]) < -3;
}
export function d03Struct(): D03Struct {
  if (STRUCT) return STRUCT;
  const b = aligned(structBin), h = new Int32Array(b, 4, 4);
  const [nb, nbp, nl] = [h[0], h[1], h[2]];
  // 45.98：AZS2（全戰區建築，約 33 萬棟）：外形點 = 每棟一個原點（float32）＋ int16 偏移（0.25 m 一格），檔案小一半
  const v2 = new Uint8Array(b, 0, 4)[3] === 50;
  let o = 20;
  const bCount = new Int32Array(b, o, nb); o += nb * 4;
  const info = new Float32Array(b, o, nb * 4); o += nb * 16;
  let bPts: Float32Array;
  if (v2) {
    const org = new Float32Array(b, o, nb * 2); o += nb * 8;
    const q = new Int16Array(b, o, nbp * 2); o += nbp * 4; o = (o + 3) & ~3;
    bPts = new Float32Array(nbp * 2);
    for (let i = 0, s = 0; i < nb; s += bCount[i], i++) { const x0 = org[i * 2], z0 = org[i * 2 + 1]; for (let k = s; k < s + bCount[i]; k++) { bPts[k * 2] = x0 + q[k * 2] * 0.25; bPts[k * 2 + 1] = z0 + q[k * 2 + 1] * 0.25; } }
  } else { bPts = new Float32Array(b, o, nbp * 2); o += nbp * 8; }
  const bStart = new Int32Array(nb), bBase = new Float32Array(nb), bH = new Float32Array(nb), bKind = new Uint8Array(nb), bSeed = new Float32Array(nb);
  // 47.20（導演：建築高度全都配合地形倍率）：高度 × BLD_HK（資料是真實高度＋坡地落差＋1 m）
  let s = 0;
  for (let i = 0; i < nb; i++) { bStart[i] = s; s += bCount[i]; bBase[i] = info[i * 4]; bH[i] = info[i * 4 + 1] * BLD_HK; bKind[i] = info[i * 4 + 2]; bSeed[i] = info[i * 4 + 3]; }
  const li = new Float32Array(b, o, nl * 4); o += nl * 16;
  const lines: D03Struct['lines'] = [];
  // 46.01（ROG 實測 G1、G3：45.99 補的缺口線有幾段像孤立的路面板、斷頭）：高精緻度範圍內、兩端都貼地的補線，兩側的地面道路（roads.png）本身沒有畫，
  //   補上去只剩一塊懸在草地上的板子：不畫（用起點座標辨認，tools/node/d03_patch_gaps.ts 的輸出）
  const DROP = [[-14954, 25833], [9765, 9777], [9744, 9729], [12240, 12954]];
  for (let i = 0; i < nl; i++) { const n = li[i * 4], pts = new Float32Array(b, o, n * 4); o += n * 16;
    if (DROP.some(([x, z]) => Math.abs(pts[0] - x) < 1 && Math.abs(pts[1] - z) < 1)) continue;
    const L0 = { pts, kind: li[i * 4 + 1], w: li[i * 4 + 2], main: Math.round(li[i * 4 + 3]) };
    if (boatRamp(L0)) continue;
    lines.push(L0); }
  applyT64Lines(lines);      // 46.69：觀音山隧道兩端的台64 照設計縱斷面重做（d03T64Ends.ts）
  fitTunnelApproaches(lines);      // 45.58：高架引道接到觀音山隧道洞口（高度、中心線貼齊，不畫進洞裡）
  applyMainStruct(lines);      // 46.74：七條主要道路的設計縱斷面（d03MainProfile.ts）
  STRUCT = { bStart, bCount, bBase, bH, bKind, bSeed, bPts, lines };
  return STRUCT;
}

import farBin from '../../assets/terrain/lazy/d03_far.bin';
/** 第 45.26 版：地圖外圍的遠景地形（tools/build_d03_far.py）：n×n 格點、格距 step，畫面高度（公尺；NaN = 不畫） */
export function d03Far(): { n: number; step: number; y: Float32Array } {
  const b = aligned(farBin), n = new Int32Array(b, 4, 1)[0], step = new Float32Array(b, 8, 1)[0];
  const q = new Int16Array(b, 12, n * n), y = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) y[i] = q[i] === -32768 ? NaN : q[i] * 0.5;
  return { n, step, y };
}
