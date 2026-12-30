/**
 * Unreal 版觀音山隧道的四個洞口（導演 12-30：「隧道口不應該是凸出山體那麼多」，附南、北兩側的照片）：
 *   山坡往外補到蓋住整管隧道，洞口照坡面斜切，看得到的只有一圈白色混凝土。原本 270～610 m 長的露天擋土牆不要了。
 *   網頁版不受影響：只有 Unreal 的匯出工具會打開（tools/ue/stub-browser.ts）。同一份公式的 C++ 在 ue/Source/AzureRequiem/Sim/AzrPortals.cpp，改一邊要改兩邊。
 *   兩管封閉的部分照導演 45.89 全程水平；北側洞口外的路面有坡度，照北側照片讓往八里的高架比往五股的路面高【提案】。
 */
import { D03_TUNNELS } from './d03Tunnels';
/** main：Unreal 轉檔時由 t64_level.ts 給，這一點是不是在台64 主線的路面上 */
export const UE_PORTALS: { on: boolean; main?: (x: number, z: number, y: number) => boolean; noGrade?: (x: number, z: number) => boolean; top?: (x: number, z: number, y: number) => number | null } = { on: false };
/** bi：0＝往五股（南管）、1＝往八里（北管）；e：0＝中心線起點端、1＝終點端；F：洞口的坡腳離中心線端點多遠；s：洞口坡面的斜率；
 *  top、s2：坡面過了拱頂之後再往上多少、多陡；fill：洞口外路面兩側填土到離端點多遠（1e9＝不填） */
export interface Portal { bi: number; e: number; F: number; s: number; top: number; s2: number; fill: number; north: boolean }
export const PORTALS: Portal[] = [
  { bi: 0, e: 0, F: 540, s: 1.0, top: 95, s2: 0.75, fill: 170, north: true },
  { bi: 0, e: 1, F: 230, s: 0.8, top: 32, s2: 0.12, fill: 1e9, north: false },
  { bi: 1, e: 0, F: 180, s: 0.8, top: 32, s2: 0.12, fill: 1e9, north: false },
  { bi: 1, e: 1, F: 290, s: 1.0, top: 95, s2: 0.75, fill: 130, north: true },
];
export const HW = 18.75, H = 22.5, KC = 0.6, REACH = 1000, OUT = 70;
/** 離中心線多遠以內要整理（公尺）：北側上方是一大片陡坡，要寬一點才接得回原本的山 */
export const wide = (p: Portal) => p.north ? 250 : 150;
/** 圓拱：半徑 18.75 m 的半圓放在 3.75 m 高的直牆上，剛好是原本的寬和高 */
export const archAt = (o: number) => H - HW + Math.sqrt(Math.max(0, HW * HW - o * o));
interface Line { p: Portal; n: number; x: Float64Array; z: Float64Array; y: Float64Array; s: Float64Array; box: number[] }
let LINES: Line[] | null = null;
/** 每個洞口從端點往裡 REACH 公尺的中心線（s＝離端點多遠） */
export function portalLines(): Line[] {
  if (LINES) return LINES;
  return (LINES = PORTALS.map((p) => {
    const P = D03_TUNNELS[p.bi].pts, m = P.length / 3, X: number[] = [], Z: number[] = [], Y: number[] = [], S: number[] = [];
    for (let j = 0; j < m; j++) { const k = (p.e ? m - 1 - j : j) * 3; S.push(j ? S[j - 1] + Math.hypot(P[k] - X[j - 1], P[k + 1] - Z[j - 1]) : 0); X.push(P[k]); Z.push(P[k + 1]); Y.push(P[k + 2]); if (S[j] > REACH) break; }
    const w = wide(p), b = [Math.min(...X) - w, Math.min(...Z) - w, Math.max(...X) + w, Math.max(...Z) + w];
    return { p, n: X.length, x: Float64Array.from(X), z: Float64Array.from(Z), y: Float64Array.from(Y), s: Float64Array.from(S), box: b };
  }));
}
/** 投影到中心線：[離端點多遠（端點外是負的）, 橫向, 路面高]；太遠回傳 null */
export function portalAt(L: Line, x: number, z: number): [number, number, number] | null {
  if (x < L.box[0] || z < L.box[1] || x > L.box[2] || z > L.box[3]) return null;
  let bd = 1e18, d = 0, o = 0, y = 0;
  for (let k = 0; k + 1 < L.n; k++) {
    const dx = L.x[k + 1] - L.x[k], dz = L.z[k + 1] - L.z[k], l = L.s[k + 1] - L.s[k], ux = dx / l, uz = dz / l, rx = x - L.x[k], rz = z - L.z[k];
    const a = rx * ux + rz * uz, t = Math.min(k + 2 === L.n ? 1e9 : l, Math.max(k ? 0 : -1e9, a)), ex = rx - ux * t, ez = rz - uz * t, q = ex * ex + ez * ez;
    if (q < bd) { bd = q; d = L.s[k] + t; o = -rx * uz + rz * ux; y = L.y[k] + (L.y[k + 1] - L.y[k]) * Math.min(1, Math.max(0, t / l)); }
  }
  return bd > wide(L.p) * wide(L.p) || d < -OUT || d > REACH ? null : [d, o, y];
}
const smax = (a: number, b: number, k: number) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * 0.25; };
/** 北側照片坡上一階一階的平台，照等高線繞著山坡走：高度每 26 m 有一段（6 m）壓成只升 1 m 的平台 */
const bench = (t: number) => { const c = Math.floor(t / 26), f = t - c * 26; return c * 26 + (f < 6 ? f / 6 : 1 + (f - 6) * 1.25); };
/** 北側洞口上方的山坡（還沒切平台）比洞口拱頂上緣高多少：正面 s2 的陡坡，兩側圓順地降下去，往後是一條緩緩下降的山脊，接回後面原本的山。負的＝在拱頂上緣以下 */
export function moundUp(p: Portal, v: number, o: number): number {
  const w = v - (H + 2.5) / p.s, x = Math.max(0, Math.abs(o + 9 * Math.sin(v / 41) + 5 * Math.sin(v / 17 + 1)) - HW - 30), m = p.top - H - 2.5, u = w * p.s2;
  return (w > 0 ? m * u / Math.sqrt(m * m + u * u * 0.8) : w * p.s) - x * x / (x + 60) * 0.55 - Math.max(0, v - 170) * 0.04;
}
const ease = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
/** 北側往五股那條的右邊（北側照片）：半坡上一道擋土牆，牆後的地墊高。離中心線 WALL 公尺；wallTop＝牆頂比路面高多少，兩端收進山坡裡（負的＝沒有牆） */
export const WALL = 44;
export const wallTop = (v: number) => 20 + 11 * ease((v + 80) / 70) - 30 * (1 - ease((v + 235) / 50)) - 30 * ease((v + 45) / 40);
/** 南側往八里進洞的右邊多一塊畫斜紋的路面（照片）：比平常寬幾公尺；v＝洞口往外是負的 */
export function hatchW(p: Portal, v: number): number { if (p.north || p.bi !== 1) return 0; const f = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); }; return 13 * f((-v - 8) / 60) * (1 - f((-v - 120) / 45)); }
/** 山坡整理過之後的高度：y＝原本的地面 */
export function portalGrade(x: number, z: number, y: number): number {
  const L = portalLines(), A: ([number, number, number] | null)[] = []; let any = false;
  for (const l of L) { const a = portalAt(l, x, z); A.push(a); if (a) any = true; }
  if (!any) return y;
  let g = y;
  L.forEach((l, i) => {
    const a = A[i]; if (!a) return; const [d, o, dk] = a, p = l.p, v = d - p.F, ao = Math.abs(o);
    // 蓋住隧道的山坡
    if (v > 0) { const c = (H + 2.5) / p.s, w = Math.max(0, v - c), m = p.north ? moundUp(p, v, o) : 0, up = p.north ? H + 2.5 + (m > 0 ? bench(m) : m) : (v < c ? v * p.s : H + 2.5 + Math.min(p.top - H - 2.5, w * p.s2)) - Math.max(0, ao - HW - 9) * 0.55 - Math.max(0, v - 130) * 0.5; g = smax(g, dk - 0.6 + up, 5); }
    if (p.north && !p.bi && o > WALL + 1 && v < 0) g = Math.max(g, dk + wallTop(v) - 0.4 + Math.min(45, o - WALL) * 0.3 - Math.max(0, o - WALL - 45) * 0.4 - Math.max(0, WALL + 3 - o) * 4);
    // 洞口外的路堤
    if (p.fill < 1e8 && v < 6) g = smax(g, dk - 0.6 - Math.max(0, ao - HW - 5) * 0.55 - Math.max(0, p.fill - d) * 0.6, 3);
  });
  L.forEach((l, i) => {      // 洞口前的路面和兩側的草坡、洞口的坡面
    const a = A[i]; if (!a) return; const [d, o, dk] = a, v = d - l.p.F;
    if (d < 0 && Math.abs(o) < HW + 3) { if (g > dk - 0.6 - d * 0.6) g = dk - 0.6 - d * 0.6; return; }
    g = -smax(-g, -(dk - 0.6 + Math.max(0, Math.abs(o) - HW - 3 - (o > 0 ? hatchW(l.p, v) : 0)) * (o > 0 && l.p.north ? (l.p.bi ? 1.6 : 1.3) : KC) + Math.max(0, v) * l.p.s + Math.max(0, -d) * 0.6), 4);
  });
  L.forEach((l, i) => {      // 旁邊那條路的草坡不可以挖到這一管
    const a = A[i]; if (!a) return; const [d, o, dk] = a, v = d - l.p.F, ao = Math.abs(o);
    if (v <= 0 || ao > HW + 1.5) return; const top = Math.min(archAt(Math.min(ao, HW)) + 1.8, v * l.p.s - 0.6);
    if (g < dk + top) g = dk + top;
  });
  return g;
}
/** 洞口的坡面（隧道只留坡面以下）：這一點在坡面上方多少公尺；不在洞口附近回傳 -1e9 */
export function abovePortal(bi: number, s: number, len: number, h: number): number {
  for (const p of PORTALS) if (p.bi === bi) { const v = (p.e ? len - s : s) - p.F; if (v < 60) return h - v * p.s; }
  return -1e9;
}
/** 打開：改中心線露天段的路面高、露天段長度、拱的形狀。要在任何讀 D03_TUNNELS 的東西之前呼叫 */
export function applyPortals(): void {
  if (UE_PORTALS.on) return; UE_PORTALS.on = true;
  // 中心線磨順：原本每隔幾十公尺突然轉 2～3 度，從洞口往裡看，天花板的燈帶折成閃電形。兩端各 60 m 不動，接得到外面的路
  for (const bi of [0, 1]) {
    const P = D03_TUNNELS[bi].pts, m = P.length / 3, S = [0], w: number[] = []; for (let j = 1; j < m; j++) S.push(S[j - 1] + Math.hypot(P[j * 3] - P[j * 3 - 3], P[j * 3 + 1] - P[j * 3 - 2]));
    for (let j = 0; j < m; j++) { const t = Math.min(1, Math.max(0, (Math.min(S[j], S[m - 1] - S[j]) - 60) / 140)); w.push(t * t * (3 - 2 * t) * 0.5); }
    for (const c of [0, 1]) { let a = Array.from({ length: m }, (_, j) => P[j * 3 + c]); for (let n = 0; n < 500; n++) a = a.map((v, j) => w[j] ? v + w[j] * ((a[j - 1] + a[j + 1]) / 2 - v) : v); a.forEach((v, j) => { P[j * 3 + c] = Math.round(v * 1000) / 1000; }); }
  }
  for (const p of PORTALS) {
    const T = D03_TUNNELS[p.bi], P = T.pts, m = P.length / 3; let s = 0, F = 0, bd = 1e9;
    const S: number[] = []; for (let j = 0; j < m; j++) { const k = (p.e ? m - 1 - j : j) * 3, q = (p.e ? m - j : j - 1) * 3; if (j) s += Math.hypot(P[k] - P[q], P[k + 1] - P[q + 1]); S.push(s); if (Math.abs(s - p.F) < bd) { bd = Math.abs(s - p.F); F = s; } if (s > REACH) break; }
    p.F = F; T.cut![p.e] = F + 20;
    if (p.north) S.forEach((q, j) => { const t = F - q; if (t > 0) { const k = (p.e ? m - 1 - j : j) * 3; P[k + 2] = Math.round((P[k + 2] + northDy(p.bi, t)) * 100) / 100; } });
  }
}
/** 北側洞口外 t 公尺，路面比隧道裡高多少：往五股的一路下坡 5%，往八里的上坡 3.5%（中間都有 60 m 緩和） */
export function northDy(bi: number, t: number): number { const g = bi ? 0.035 : -0.05; return t < 60 ? g * t * t / 120 : g * (t - 30); }
