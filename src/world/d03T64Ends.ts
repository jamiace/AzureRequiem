import { T64_DATA } from './d03T64EndsData';

/**
 * 46.69（導演：「觀音山隧道，南北兩端的台64被你做得越來越奇怪了，好好去修好」）：觀音山隧道兩端的台64 重做縱斷面。
 *   資料：d03T64EndsData.ts（tools/d03_roads/t64_ends_sample.ts 取樣 → t64_ends_design.py 設計，照 OSM 台64 的中心線、橋／平面路段、
 *   遊戲畫出來的地形；見該檔說明）。這裡在載入時套用：
 *   高架／路面線（d03Struct().lines）：拿掉原本兩端的台64 線（八里端兩條主線＋兩條重複的線、五股端兩座短橋＋兩條高架），
 *      換成照設計縱斷面的新線（kind 2：載入時不再套 fitTunnelApproaches）；觀音山交流道匝道（S283）尾端改接新的高度。
 *   新線比地形低的地方（路塹）：WorldView 把橋面底下的地形壓到路面下 0.6 m、往外 0.5 的邊坡接回，新線的範圍放大到 reach（資料裡每條線一個值）。
 *   平面路段（OSM 不是橋）的新線 wall = 1：兩側是擋土牆一路到地面（路堤），不是箱型梁＋橋墩（Viaducts.line）。
 *   globalThis.__AZR_T64 = 'off'：不套用（工具取樣用；原始線另存在 globalThis.__AZR_T64_RAW）。
 */
type Line = { pts: Float32Array; kind: number; w: number; main: number; wall?: number; reach?: number };
const mode = () => (globalThis as { __AZR_T64?: string }).__AZR_T64 || 'on';
/** 這條線就是 sig（點數、頭、尾）描述的那一條（頭尾 0.5 m 內） */
function same(P: Float32Array, sig: number[]): boolean {
  const n = P.length / 4;
  return n === sig[0] && Math.abs(P[0] - sig[1]) < 0.5 && Math.abs(P[1] - sig[2]) < 0.5 && Math.abs(P[n * 4 - 4] - sig[3]) < 0.5 && Math.abs(P[n * 4 - 3] - sig[4]) < 0.5;
}

/** 高架／路面線（d03Struct 載入時、fitTunnelApproaches 之前） */
export function applyT64Lines(lines: Line[]) {
  if (mode() === 'off') { (globalThis as { __AZR_T64_RAW?: Line[] }).__AZR_T64_RAW = lines.map((l) => ({ ...l, pts: Float32Array.from(l.pts) })); return; }
  for (let i = lines.length - 1; i >= 0; i--) if (T64_DATA.drop.some((sig) => same(lines[i].pts, sig))) lines.splice(i, 1);
  for (const r of T64_DATA.regrade) { const l = lines.find((q) => same(q.pts, r.sig)); if (l && r.pts.length === l.pts.length) l.pts.set(r.pts); }
  if (mode() === 'drop') return;
  for (const L of T64_DATA.lines) lines.push({ pts: Float32Array.from(L.pts), kind: 2, w: L.w, main: 0, wall: L.wall, reach: L.reach });
}
