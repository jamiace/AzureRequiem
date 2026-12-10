import * as THREE from 'three';
import { F32 } from './f32';
import { freeGeoAfterUpload } from './freeCpu';
import { D03_AIRFIELDS } from '../world/d03Airports';
let AFB: number[] | null = null;
function inAirfield(x: number, z: number): boolean {
  if (!AFB) { AFB = [1e9, 1e9, -1e9, -1e9]; for (const P of D03_AIRFIELDS) for (let k = 0; k < P.length; k += 2) { AFB[0] = Math.min(AFB[0], P[k]); AFB[1] = Math.min(AFB[1], P[k + 1]); AFB[2] = Math.max(AFB[2], P[k]); AFB[3] = Math.max(AFB[3], P[k + 1]); } }
  if (x < AFB[0] || x > AFB[2] || z < AFB[1] || z > AFB[3]) return false;
  for (const P of D03_AIRFIELDS) { const n = P.length / 2; let ins = false;
    for (let k = 0, j = n - 1; k < n; j = k++) { const xi = P[k * 2], zi = P[k * 2 + 1], xj = P[j * 2], zj = P[j * 2 + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; }
    if (ins) return true; }
  return false;
}
import { footprintOnRunway } from '../world/d03AirportMask';
import { BUILD_MS, finishJob, runJob, type BuildJob } from './buildBudget';
import { terrainMap, TERRAIN_EXTRA, terrainHeightSigned, visualHeight } from '../world/terrain';
import { PORT_FLAT } from '../world/d03Ports';
import { OUTER } from '../world/d03Outer';
import { d03Struct, D03Struct } from '../world/d03Geo';
import { D03_LMK } from '../world/d03Landmarks';
import { inReservoir } from '../world/d03ResFlat';
import { outerCoastDist } from '../world/d03OuterCoast';
import { outerInlandDist } from '../world/d03OuterWater';
import { tunApproachDist } from '../world/d03TunApproach';
import { d03GroundY } from './d03Ground';
import { LOD_T, LOD_GLSL } from './lodFade';
import { structAdd } from '../world/meshCollider';
import { DESTRUCT, DES_VERT_HEAD, DES_VERT_BODY, DES_UNIFORMS, DES_SCORCH_GLSL, HIT_DMG } from '../world/destruct';
import facPng from '../../assets/buildings/facades.png';
import facMaskPng from '../../assets/buildings/facades_mask.png';
import roofPng from '../../assets/buildings/roofs.png';

/**
 * 第三關的建築（第 45.26 版重做）：淡水、八里、林口、關渡一帶的真實建築外形（Overture Maps：OpenStreetMap 與 Shi et al. 2023 東亞建築資料）。
 *   導演決定：外形與位置跟著地圖放大 2 倍（和衛星底色、道路、河岸對齊），高度照真實（有樓層／高度資料的照資料，沒有的依外形大小與種類推估）。
 *   其他地區不放建築（只有衛星底色）；台北 101 是地標，另外畫（Port03）。
 *
 * 繪圖：建築依外形中心分到 2 km 的塊，鏡頭附近動態建立（每一格最多建一塊，不卡頓）；矮房子畫到 8 km，高樓畫到 14 km（第 45.28 版），邊緣 2 km 內逐像素抖動淡出（TAA 平均成平順的淡出）。
 *   外牆：窗格、一樓店面、樓板線、牆腳髒污、雨水污痕，都依「一個像素蓋住多少」淡成平均色（不會有摩爾紋、閃爍）。
 *   廠房倉庫：浪板外牆與屋頂（條紋同樣依像素大小淡出）；油槽、筒倉：白色。
 * 碰撞：buildingTop(x, z) 用 64 m 的格子索引，點在多邊形內就回傳屋頂高度（畫面上的公尺）。
 */
export const PLOT = 24;
const CHUNK = 2016;
/** 第 45.28 版（使用者回報：可視距離的隱藏太粗糙）【提案】高樓 9 → 14 km、矮房子 5 → 8 km；邊緣 2 km 內逐像素抖動淡出（以前矮房子是整塊 2 km 一次消失） */
const R_FAR = 14000, R_LOW = 8000, FADE_W = 2000;
/**
 * 45.31（導演：建築 LOD）：離鏡頭 3 km 以外的塊（塊的最近邊）換成遠景版本：
 *   - 小建築（牆高 < 14 m 且占地 < 1,500 m²：透天、矮公寓）不畫，地面靠衛星底色。近處的版本裡它們在 2.6～3.0 km 之間逐像素抖動淡出，換版本時不會一次消失
 *   - 外形超過 6 個點的改成沿最長邊擺正的長方形（牆、屋頂的面數變少）
 *   切換有 400 m 的緩衝（3.0 km 換成遠景、2.6 km 換回近景）【提案】
 */
const LOD_R = 3000, LOD_HYS = 400, SMALL_H = 14, SMALL_A = 1500, SMALL_FADE = [2600, 3000];
const CELL = 64;

/** 港口設施與地標的碰撞（Port03 建好後註冊）、橋與高架道路的碰撞（Viaducts 建好後註冊） */
export const PORT_TOP: { fn: ((x: number, z: number, y?: number) => number) | null } = { fn: null };
export const VIADUCT_TOP: { fn: ((x: number, z: number, y?: number) => number) | null } = { fn: null };
/** 第 45.27 版：同上，但把橋面當成再寬 margin 公尺（樹要不要種在橋邊用） */
/** 第 45.28 版：另外做了精細模型的地標（淡江大橋管理中心…）：外形包含這些點的 OSM 建築不畫（碰撞照舊） */
export const LANDMARK_SKIP: number[][] = [[2040, -325], ...D03_LMK.skip, [-78557.4, 79654.3]];      // 46.17：竹北巨蛋（HsinchuDome03）
export const VIADUCT_NEAR: { fn: ((x: number, z: number, margin: number) => number) | null } = { fn: null };

// ---------------------------------------------------------------- 資料索引
/** 46.00：在大條隧道洞口走廊裡、不放的建築 */
let TUN_SKIP = new Uint8Array(0);
let IDX: { S: D03Struct; cells: Map<number, number[]>; chunks: Map<string, number[]> } | null = null;
/** 46.15：建索引的進度（可以分很多次做完；見 prebuildBuildingIndex） */
let IDXB: { S: D03Struct; cells: Map<number, number[]>; chunks: Map<string, number[]>; i: number; grid: Map<number, number[]>; gl: number[][] | null; gi: number; slot: Int32Array | null } | null = null;
/** 建索引直到 deadline（performance.now）；做完回傳 true */
function idxBuild(deadline: number): boolean {
  if (IDX) return true;
  if (!IDXB) { const S0 = d03Struct(); IDXB = { S: S0, cells: new Map(), chunks: new Map(), i: 0, grid: new Map(), gl: null, gi: 0, slot: null }; TUN_SKIP = new Uint8Array(S0.bCount.length); LMK_SKIPPED = new Uint8Array(S0.bCount.length); if (performance.now() > deadline) return false; }
  const B = IDXB, { S, cells, chunks } = B, n = S.bCount.length;
  for (; B.i < n; B.i++) {
    if ((B.i & 127) === 0 && performance.now() > deadline) return false;
    const i = B.i;
    const o = S.bStart[i] * 2, c = S.bCount[i];
    if (!DESTRUCT.bSlot) pdCenter(S, i, B.grid);
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, cx = 0, cz = 0;
    for (let k = 0; k < c; k++) { const x = S.bPts[o + k * 2], z = S.bPts[o + k * 2 + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); cx += x; cz += z; }
    // 46.00：大條隧道的洞口段與引道走廊（路面外 25 m 內，雙管引道中間也算）不放建築：不畫、不碰撞（OSM 外形常和 Overture 的路線錯開，蓋在引道上）
    let tun = tunApproachDist(cx / c, cz / c) < 25;
    for (let k = 0; k < c && !tun; k++) tun = tunApproachDist(S.bPts[o + k * 2], S.bPts[o + k * 2 + 1]) < 25;
    // 46.02（使用者：台北 101 被吃掉了）：45.98 加入的 Overture 外形裡有 101 本身（537 m 的整塊方形外形，蓋住 Port03 的 101 模型）：地標模型所在的外形不放
    if (!tun) tun = inside(S, i, 31130, 32060);
    if (!tun) tun = footprintOnRunway(S.bPts, o, c);      // 46.13：壓到跑道、滑行道的 OSM 建築不放（46.21：整個外形沿邊取樣）
    if (!tun) tun = inReservoir(cx / c, cz / c, S.bBase[i] + 1);      // 46.18b（ROG：翡翠水庫水面上立著一棟 7 層樓）：水庫水面內的 OSM 建築不放
    // 46.19：外圈真實海岸線（d03OuterCoast）的海側（港池、海灣：外圈地形在那裡切掉了）的建築不放（海岸距離場沒讀好時照舊放）
    // 46.19：外圈港區整平（d03Outer.ts ports.flatten.outer）把地面往下壓了：範圍內的建築底部跟著降到新的地面（建築資料的底部是整平前算的，不然會浮在半空）
    if (!tun && OUTER.ready && (Math.abs(cx / c) > 64800 || Math.abs(cz / c) > 64800) && inPortFlat(cx / c, cz / c)) {
      let g = Infinity; for (let k = 0; k < c; k++) g = Math.min(g, Math.max(0, visualHeight(terrainHeightSigned(S.bPts[o + k * 2], S.bPts[o + k * 2 + 1]))));
      if (g - 1 < S.bBase[i]) S.bBase[i] = g - 1;
    }
    if (!tun && (Math.abs(cx / c) > 64800 || Math.abs(cz / c) > 64800) && (outerCoastDist(cx / c, cz / c) < -5 || outerInlandDist(cx / c, cz / c) < -5)) tun = true;      // 46.44：外圈河、湖裡也不放
    // 46.13（ROG：新竹基地一排 8～10 層的「大樓」站在跑道旁）：機場範圍內的 OSM 建築高度上限 24 m（遊戲；真實 12 m，機庫、機堡）
    if (!tun && S.bH[i] > 24 && inAirfield(cx / c, cz / c)) S.bH[i] = 24;
    if (tun) { TUN_SKIP[i] = 1; continue; }
    for (let a = Math.floor(x0 / CELL); a <= Math.floor(x1 / CELL); a++) for (let b = Math.floor(z0 / CELL); b <= Math.floor(z1 / CELL); b++) {
      const key = a * 65536 + b; let l = cells.get(key); if (!l) cells.set(key, (l = [])); l.push(i);
    }
    structAdd(x0, z0, x1, z1, S.bBase[i] + S.bH[i]);      // 45.81：子彈、飛彈逐段查碰撞用的粗格子
    const key = Math.floor(cx / c / CHUNK) + ',' + Math.floor(cz / c / CHUNK);
    let l = chunks.get(key); if (!l) chunks.set(key, (l = [])); l.push(i);
  }
  // 可破壞建築分配槽（原 pickDestructible 第二段），也分段做
  if (!DESTRUCT.bSlot) {
    if (!B.gl) { DESTRUCT.reserve0(); B.gl = [...B.grid.values()]; B.slot = new Int32Array(n).fill(-1); }
    for (; B.gi < B.gl.length; B.gi++) {
      if ((B.gi & 15) === 0 && performance.now() > deadline) return false;
      pdAlloc(S, B.gl[B.gi], B.slot!);
    }
    pdFinish(S, B.slot!);
  }
  IDX = { S, cells, chunks }; IDXB = null;
  return true;
}
let PF_BB: number[][] | null = null;
function inPortFlat(x: number, z: number) {
  if (!PF_BB) PF_BB = PORT_FLAT.map((P) => { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (let k = 0; k < P.length; k += 2) { x0 = Math.min(x0, P[k]); x1 = Math.max(x1, P[k]); z0 = Math.min(z0, P[k + 1]); z1 = Math.max(z1, P[k + 1]); } return [x0 - 160, z0 - 160, x1 + 160, z1 + 160]; });
  for (const b of PF_BB) if (x > b[0] && x < b[2] && z > b[1] && z < b[3]) return true;
  return false;
}
function index() {
  if (!IDX) idxBuild(Infinity);
  return IDX!;
}
/**
 * 46.15（ROG 逐幀紀錄：出擊那一幀 Sim 建構 1.2 秒，其中 1.0 秒是第一次查地表高度時同步建這份 61 萬棟建築的索引）：
 *   電腦版在開機預熱完、停在選單時，就在背景分段（每段 slice 毫秒、讓出主執行緒）把索引建好；出擊時直接用。
 *   沒建完就出擊時，剩下的部分照舊當場建完（結果一樣）
 */
export async function prebuildBuildingIndex(slice = 10, yieldFn: () => Promise<void> = () => new Promise((r) => setTimeout(r, 0))): Promise<void> {
  while (!idxBuild(performance.now() + slice)) await yieldFn();
}
export function buildingIndexReady() { return !!IDX; }
/**
 * 第 45.31 版（導演：其他建築挑 1/10 數量可以破壞，平均分佈）：250 m 一格，格子裡的建築依亂數排序，每 10 棟挑 1 棟（起點依格子錯開，
 *   不到 10 棟的格子也有機會分到）。精細地標（LANDMARK_SKIP）不算。耐久 = 40 ＋ 體積 / 800【提案】（透天、公寓一發飛彈；大樓兩、三發）
 */
const B_CX: number[] = [], B_CZ: number[] = [], B_R: number[] = [];
/** 45.81：外形被精細地標取代、不畫的 OSM 建築（碰撞改由地標模型負責，不再另外用 OSM 外形擋：畫面上沒有的牆不該擋子彈） */
let LMK_SKIPPED = new Uint8Array(0);
/** 每棟的中心、等面積半徑，放進 250 m 格子 */
function pdCenter(S: D03Struct, i: number, grid: Map<number, number[]>) {
  const o = S.bStart[i] * 2, c = S.bCount[i], P = S.bPts;
  let cx = 0, cz = 0, a = 0;
  for (let k = 0, j = c - 1; k < c; j = k++) { cx += P[o + k * 2]; cz += P[o + k * 2 + 1]; a += P[o + j * 2] * P[o + k * 2 + 1] - P[o + k * 2] * P[o + j * 2 + 1]; }
  cx /= c; cz /= c; a = Math.abs(a) / 2;
  B_CX[i] = cx; B_CZ[i] = cz; B_R[i] = Math.sqrt(a / Math.PI);
  const key = Math.floor(cx / 250) * 65536 + Math.floor(cz / 250);
  let l = grid.get(key); if (!l) grid.set(key, (l = [])); l.push(i);
}
// 45.46（導演回報 45.45：「1/10 的建築可以打爆，完全沒感受到，幾乎都打不爆」）：改成全部建築都可破壞【提案】；
//   耐久改用飛彈發數（HIT_DMG 一發）：體積 < 15,000 m³（透天、公寓）1 發、< 80,000 m³（中型大樓）2 發、其餘（高樓、大廠房）3 發【提案】。
//   原本 45.31 的「40 ＋ 體積 / 800」讓大樓要幾十到上百發，打到全黑也不會倒
function pdAlloc(S: D03Struct, l: number[], slot: Int32Array) {
  l.forEach((i) => {
    if (TUN_SKIP[i]) return;
    if (LANDMARK_SKIP.some((q) => inside(S, i, q[0], q[1]))) { LMK_SKIPPED[i] = 1; return; }
    const vol = Math.PI * B_R[i] * B_R[i] * S.bH[i];
    slot[i] = DESTRUCT.alloc(HIT_DMG * (vol < 15000 ? 1 : vol < 80000 ? 2 : 3), i, B_CX[i], S.bBase[i], B_CZ[i]);
  });
}
function pdFinish(S: D03Struct, slot: Int32Array) {
  DESTRUCT.bSlot = slot;
  DESTRUCT.cityBlast = cityBlast;
  DESTRUCT.cityFoot = (i) => {      // 45.79：倒塌的碎片與煙塵從建築的外形冒出來
    const o = S.bStart[i] * 2, c = S.bCount[i], P = S.bPts; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let k = 0; k < c; k++) { const x = P[o + k * 2], z = P[o + k * 2 + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    return { bb: [x0, z0, x1, z1], h: S.bH[i], r: B_R[i], floor: S.bBase[i], inside: (x: number, z: number) => inside(S, i, x, z) };
  };
}
function cityBlast(x: number, y: number, z: number, r: number, dmg: number, shots = 0) {
  if (shots > 0) dmg = HIT_DMG * shots;      // 45.46：飛彈一發 = 一發（爆點所在那棟全額，旁邊的依距離遞減）
  if (terrainMap() !== 'D03' || !IDX || !DESTRUCT.bSlot) return;
  const S = IDX.S, B = DESTRUCT.bSlot, seen = new Set<number>(), m = r + 60;
  for (let a = Math.floor((x - m) / CELL); a <= Math.floor((x + m) / CELL); a++) for (let b = Math.floor((z - m) / CELL); b <= Math.floor((z + m) / CELL); b++) {
    const l = IDX.cells.get(a * 65536 + b); if (!l) continue;
    for (const i of l) {
      const s = B[i]; if (s < 0 || seen.has(i)) continue; seen.add(i);
      const top = S.bBase[i] + S.bH[i]; if (y > top + r) continue;
      const d = inside(S, i, x, z) ? 0 : edgeDist(S, i, x, z);      // 45.56：到外牆的距離（原本用「中心 − 等面積半徑」，長條形建築打在牆上算成離很遠，一發都沒扣到）
      if (d < r) DESTRUCT.damage(s, dmg * (1 - d / r), B_CX[i], S.bBase[i], B_CZ[i], Math.min(3, 0.6 + B_R[i] / 18));
    }
  }
}
/** 45.31：小建築（遠景版本不畫）：牆高 < 14 m 且占地 < 1,500 m² */
function isSmall(S: D03Struct, i: number): boolean { return S.bH[i] < SMALL_H && Math.PI * B_R[i] * B_R[i] < SMALL_A; }
/**
 * 45.81（導演回報：有些建築打不到）：遠景版本原本把超過 6 個點的外形換成「包住所有點的長方形」：L 形、凹字形的建築在 3 km 外畫得比實際大很多
 *   （全圖 5,900 棟、多出 17 km² 的牆面），飛彈、子彈打在多畫出來的那一角上會直接穿過去（碰撞照真正的外形）。
 *   改成保留凹凸、只把 6 m 以內的小轉折拿掉（Douglas–Peucker，封閉多邊形）【提案】容許 6 m（3 km 外約 2 個像素）；點數從長方形的 2.9 萬變成約 6 萬（全圖），；簡化完少於 3 點或比原本多就用原本的。
 */
export const FAR_SIMPLIFY_TOL = 6;
export function simplifyPoly(pts: THREE.Vector2[], tol = FAR_SIMPLIFY_TOL): THREE.Vector2[] {
  const n = pts.length; if (n <= 4) return pts;
  // 從離第 0 點最遠的點切成兩條折線
  let far = 0, fd = -1; for (let k = 1; k < n; k++) { const d = pts[k].distanceToSquared(pts[0]); if (d > fd) { fd = d; far = k; } }
  const keep = new Uint8Array(n); keep[0] = keep[far] = 1;
  const dp = (a: number, b: number) => {      // a → b（沿逆時針，b 可以小於 a：繞回去）
    const stack = [[a, b]];
    while (stack.length) {
      const [i, j] = stack.pop()!; const A = pts[i], B = pts[j % n], dx = B.x - A.x, dz = B.y - A.y, L2 = dx * dx + dz * dz || 1;
      let bi = -1, bd = tol * tol;
      for (let k = i + 1; k < j; k++) { const P = pts[k % n], t = Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dz) / L2)), ex = P.x - A.x - dx * t, ez = P.y - A.y - dz * t, d = ex * ex + ez * ez; if (d > bd) { bd = d; bi = k; } }
      if (bi >= 0) { keep[bi % n] = 1; stack.push([i, bi], [bi, j]); }
    }
  };
  dp(0, far); dp(far, n);
  const out: THREE.Vector2[] = []; for (let k = 0; k < n; k++) if (keep[k]) out.push(pts[k]);
  return out.length >= 3 && out.length < n ? out : pts;
}
/** 45.56：(x, z) 到建築外形邊線的最短距離 */
function edgeDist(S: D03Struct, i: number, x: number, z: number): number {
  const o = S.bStart[i] * 2, c = S.bCount[i], p = S.bPts;
  let best = 1e18;
  for (let k = 0, j = c - 1; k < c; j = k++) {
    const ax = p[o + j * 2], az = p[o + j * 2 + 1], dx = p[o + k * 2] - ax, dz = p[o + k * 2 + 1] - az, L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)), ex = x - ax - dx * t, ez = z - az - dz * t;
    best = Math.min(best, ex * ex + ez * ez);
  }
  return Math.sqrt(best);
}
/** 45.81：所有有建築的塊（測試：畫面與碰撞比對） */
export function cityChunkKeys(): string[] { return [...index().chunks.keys()]; }
function inside(S: D03Struct, i: number, x: number, z: number): boolean {
  const o = S.bStart[i] * 2, c = S.bCount[i], p = S.bPts;
  let r = false;
  for (let k = 0, j = c - 1; k < c; j = k++) {
    const xi = p[o + k * 2], zi = p[o + k * 2 + 1], xj = p[o + j * 2], zj = p[o + j * 2 + 1];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) r = !r;
  }
  return r;
}
/** (x, z) 是否在某一棟建築裡（種樹、放貨櫃時避開） */
export function insideBuilding(x: number, z: number, pad = 0): boolean {
  if (terrainMap() !== 'D03') return false;
  const I = index();
  for (const [ox, oz] of pad > 0 ? [[0, 0], [pad, 0], [-pad, 0], [0, pad], [0, -pad]] : [[0, 0]]) {
    const l = I.cells.get(Math.floor((x + ox) / CELL) * 65536 + Math.floor((z + oz) / CELL));
    if (l) for (const i of l) if (inside(I.S, i, x + ox, z + oz)) return true;
  }
  return false;
}
/** 46.17：額外的地標碰撞頂部（KEELUNG 字等），離開第三關時清空 */
export const EXTRA_TOP: ((x: number, z: number, y?: number) => number)[] = [];
/** 碰撞與地面警告用：(x, z) 這一點上建築、港口設施、橋與高架道路的頂部高度（畫面上的公尺）；沒有回傳 0。第三關以外一律 0 */
export function buildingTop(x: number, z: number, y?: number): number {
  if (terrainMap() !== 'D03') return 0;
  let best = PORT_TOP.fn ? PORT_TOP.fn(x, z, y) : 0;
  if (VIADUCT_TOP.fn) best = Math.max(best, VIADUCT_TOP.fn(x, z, y));
  for (const f of EXTRA_TOP) best = Math.max(best, f(x, z, y));
  const I = index(), l = I.cells.get(Math.floor(x / CELL) * 65536 + Math.floor(z / CELL));
  if (l) for (const i of l) { if (LMK_SKIPPED[i] && VIADUCT_TOP.fn) continue; const ds = DESTRUCT.bSlot![i], top = I.S.bBase[i] + I.S.bH[i] * (ds >= 0 ? DESTRUCT.mul(ds) : 1); if (top > best && inside(I.S, i, x, z)) best = top; }      // 45.31：倒塌的建築照瓦礫堆的高度
  return best;
}
TERRAIN_EXTRA.fn = buildingTop;
TERRAIN_EXTRA.fn3 = (x, y, z) => buildingTop(x, z, y);
// 第 45.92 版（實測：同一個頁面第二次出擊，會議中心周圍約 36 座防空換了位置）：放置用的屋頂高度只看完好的建築本體。
//   原本用 buildingTop，第一次出擊時港口、高架道路還沒建好（不算），第二次已經建好、前一局倒塌的樓也變矮，位置就跟著變。這裡照「第一次出擊」的算法（地標底下的建築也算），和單位分布圖一致
TERRAIN_EXTRA.fnStatic = (x, z) => {
  if (terrainMap() !== 'D03') return 0;
  const I = index(), l = I.cells.get(Math.floor(x / CELL) * 65536 + Math.floor(z / CELL));
  let best = 0;
  if (l) for (const i of l) { const top = I.S.bBase[i] + I.S.bH[i]; if (top > best && inside(I.S, i, x, z)) best = top; }
  return best;
};
export function clearBuildingCache() { /* 第 45.26 版：建築是固定的資料，沒有快取要清 */ }

// ---------------------------------------------------------------- 繪圖
// 台灣常見的外牆：白／米色磁磚、灰色洗石子、淺褐、磚紅與粉色磁磚（少數）、舊公寓偏暗的灰
const WALLS = [0xe9e6df, 0xd8d3c8, 0xcfd2d4, 0xe3d6c8, 0xbfc3c4, 0xd9cfc6, 0xc9cbc0, 0xa9aeb2, 0xe8dcd0, 0xb8b1a6, 0xc7b8a2, 0x9f978c, 0xa8705c, 0xd4b4a8, 0x8f9496, 0xd2c6ad];
// 廠房、倉庫的浪板：淺灰、灰藍、米白、淡綠
// 第 45.27 版（導演：台北港的建築是土黃色？）：廠房、倉庫改成港區常見的淺灰、白、淺藍浪板（拿掉偏綠、偏土黃的兩種）【提案】
const SHEDS = [0xb9c0c4, 0x8fa3b3, 0xc3c0b8, 0xaeb4b6, 0xc4ccd2, 0x7f97ad];      // 45.28：最白的兩種壓暗（導演：不要全白的建築）

/**
 * 第 45.28 版：外牆貼圖集（16 層 × 128²；屋頂 8 層；tools/build_facades.py）。讀好之前是 1 × 1 的牆色（不會是黑的）。
 *   顏色與遮罩分兩張不透明的圖（瀏覽器解碼含透明度的 PNG 時會先乘上透明度，牆面的顏色會不見）。
 */
const FAC_N = 19, FAC_S = 128;      // 45.28：16 種一般外牆 + 浪板廠房、鋼板廠房、儲槽
function facPlaceholder(v: number[]) { const t = new THREE.DataArrayTexture(new Uint8Array(v), 1, 1, 1); t.needsUpdate = true; return t; }
export const U_FAC = { value: facPlaceholder([205, 203, 198, 255]) as THREE.DataArrayTexture };
export const U_FACM = { value: facPlaceholder([0, 0, 0, 255]) as THREE.DataArrayTexture };
export const U_ROOF = { value: facPlaceholder([128, 127, 123, 255]) as THREE.DataArrayTexture };
const ROOF_N = 8;
/** 背光牆面的天光倍率（導演調整：5.94 × 0.8，45.28 再暗 30%：4.75 × 0.7） */
export const CITY_SHADE = { value: 3.325 };
(globalThis as any).__cityShade = CITY_SHADE;      // 調整用
let facStarted = false;
export function loadFacades() {
  if (facStarted) return; facStarted = true;
  const ims = [facPng, facMaskPng, roofPng].map((src) => { const im = new Image(); im.src = src as unknown as string; return im; });
  let n = 0;
  const done = () => {
    if (++n < 3) return;
    const read = (im: HTMLImageElement, layers = FAC_N) => { const c = document.createElement('canvas'); c.width = FAC_S; c.height = FAC_S * layers; const x = c.getContext('2d', { willReadFrequently: true })!; x.drawImage(im, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
    const mk = (d: Uint8Array, srgb: boolean, layers = FAC_N) => {
      const t = new THREE.DataArrayTexture(d, FAC_S, FAC_S, layers);
      t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
      t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
    };
    try {
      U_FAC.value = mk(new Uint8Array(read(ims[0])), true);
      U_FACM.value = mk(new Uint8Array(read(ims[1])), false);
      U_ROOF.value = mk(new Uint8Array(read(ims[2], ROOF_N)), true, ROOF_N);
    } catch (e) { console.warn('[city] facades', e); }
  };
  for (const im of ims) { im.onload = done; im.onerror = () => console.warn('[city] facades load failed'); }
}

/**
 * 第 45.28 版（導演：不要有全白的建築，畫了模型就要上貼圖）：港區的倉庫（實例化的方塊）與油槽（實例化的圓柱）也用外牆貼圖集：
 *   倉庫 = 浪板／鋼板廠房（第 16、17 層），油槽 = 儲槽鋼板（第 18 層），頂面用屋頂水泥貼圖。牆面乘上實例的顏色（材質色）。
 *   要在 prepMat（雲影會串接 onBeforeCompile）之前呼叫。
 */
export function texInstanced(mat: THREE.MeshLambertMaterial, tank: boolean) {
  loadFacades();
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tFac = U_FAC; sh.uniforms.tFacM = U_FACM; sh.uniforms.tRoof = U_ROOF;
    sh.vertexShader = 'varying vec3 vMP; varying vec3 vMN; varying float vMS; varying float vMR;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      { vec3 sc = vec3(1.0);
        #ifdef USE_INSTANCING
        sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        vMS = fract(instanceMatrix[3].x * 0.0137 + instanceMatrix[3].z * 0.0071);
        #else
        vMS = 0.3;
        #endif
        vMP = position * sc; vMN = normal; vMR = sc.x; }`);
    sh.fragmentShader = 'precision highp sampler2DArray;\nuniform sampler2DArray tFac; uniform sampler2DArray tFacM; uniform sampler2DArray tRoof; varying vec3 vMP; varying vec3 vMN; varying float vMS; varying float vMR;\n' +
      sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec2 rq = vMP.xz / 24.0 + vec2(vMS * 7.0, vMS * 3.0);
        vec2 rgx = dFdx(rq), rgy = dFdy(rq);
        ${tank ? `float a = atan(vMP.z, vMP.x), u1 = a * vMR, u2 = (a < 0.0 ? a + 6.2832 : a) * vMR;
        vec2 g1x = vec2(dFdx(u1), dFdx(vMP.y)), g1y = vec2(dFdy(u1), dFdy(vMP.y)), g2x = vec2(dFdx(u2), dFdx(vMP.y)), g2y = vec2(dFdy(u2), dFdy(vMP.y));
        bool use2 = abs(g2x.x) + abs(g2y.x) < abs(g1x.x) + abs(g1y.x);
        vec2 wq = vec2(use2 ? u2 : u1, vMP.y); vec2 wgx = use2 ? g2x : g1x, wgy = use2 ? g2y : g1y;
        float lay = 18.0;` : `vec2 wq = vec2(abs(vMN.x) > 0.5 ? vMP.z : vMP.x, vMP.y); vec2 wgx = dFdx(wq), wgy = dFdy(wq);
        float lay = vMS < 0.55 ? 16.0 : 17.0;`}
        vec2 tuv = vec2(wq.x / 32.0, -wq.y / 26.4), gx = vec2(wgx.x / 32.0, -wgx.y / 26.4), gy = vec2(wgy.x / 32.0, -wgy.y / 26.4);
        vec3 rt = textureGrad(tRoof, vec3(rq, floor(vMS * 8.0)), rgx, rgy).rgb;
        vec4 fc = textureGrad(tFac, vec3(tuv, lay), gx, gy);
        float fm = textureGrad(tFacM, vec3(tuv, lay), gx, gy).r;
        float wallK = 1.0 - smoothstep(0.2, 0.45, fm);
        vec3 wall = mix(fc.rgb, diffuseColor.rgb * 0.82 * fc.rgb / vec3(0.8, 0.8, 0.78), wallK) * mix(0.8, 1.0, smoothstep(0.0, 2.5, vMP.y));
        vec3 top = diffuseColor.rgb * 0.72 * rt / 0.16;
        diffuseColor.rgb = vMN.y > 0.5 ? top : wall;
      }`);
  };
}

export class CityBuildings {
  group = new THREE.Group();
  private mat: THREE.MeshLambertMaterial;
  private chunks = new Map<string, { tall: THREE.Mesh | null; low: THREE.Mesh | null; cx: number; cz: number; far: boolean }>();
  readonly uNight = { value: 0 };
  private uFade = { value: new THREE.Vector4(0, 0, R_FAR, R_LOW) };
  private uLodT = LOD_T;
  constructor(prepMat: (m: THREE.Material) => void) {
    this.group.name = 'city';
    loadFacades();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    mat.defines = { CITY_REAL: 1 };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = this.uNight; sh.uniforms.uFade = this.uFade; sh.uniforms.uLodT = this.uLodT; sh.uniforms.tFac = U_FAC; sh.uniforms.tFacM = U_FACM; sh.uniforms.tRoof = U_ROOF; sh.uniforms.uShade = CITY_SHADE; sh.uniforms.tDes = DES_UNIFORMS.tDes;
      // aLoc：牆面上的（沿著外牆的距離, 離地高度）；aInfo：亂數、種類（0 一般、1 高樓、2 廠房、3 油槽）、是不是屋頂、牆高
      sh.vertexShader = DES_VERT_HEAD + 'attribute vec2 aLoc; attribute vec4 aInfo; attribute float aSm; varying vec4 vInfo; varying vec2 vLoc; varying vec3 vWp; varying float vSm;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vInfo = aInfo; vLoc = aLoc; vSm = aSm;${DES_VERT_BODY}`).replace('#include <project_vertex>', '#include <project_vertex>\n vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'precision highp sampler2DArray;\nvarying float vDesK; varying float vDesS; varying float vSm;\n' + DES_SCORCH_GLSL + '\nconst float FAC_LOW[8] = float[8](0.0, 1.0, 2.0, 7.0, 8.0, 9.0, 13.0, 12.0);\nconst float FAC_TALL[8] = float[8](3.0, 4.0, 5.0, 10.0, 11.0, 12.0, 0.0, 8.0);\nconst float FAC_SHOPOK[16] = float[16](1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0);\nuniform sampler2DArray tFac; uniform sampler2DArray tFacM; uniform sampler2DArray tRoof; uniform float uShade; uniform float uNight; uniform vec4 uFade; varying vec4 vInfo; varying vec2 vLoc; varying vec3 vWp;\n' + LOD_GLSL +
        'float bHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }\n' +
        sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        // 遠處邊緣：抖動淡出（不會在一個距離一圈突然冒出來）。第 45.28 版：高樓（牆高 > 15 m）與矮房子各自的距離；抖動每幀換位置，TAA 平均成平順的淡出
        { float fd = distance(vWp.xz, uFade.xy), R = vInfo.w > 15.0 ? uFade.z : uFade.w; float k = smoothstep(R - ${FADE_W.toFixed(1)}, R, fd); if (vSm > 0.5) k = max(k, smoothstep(${SMALL_FADE[0].toFixed(1)}, ${SMALL_FADE[1].toFixed(1)}, fd)); if (k > 0.0 && lodDither() < k) discard; }      // 45.31：小建築在 2.6～3 km 淡出（遠景版本不畫）
        float bWin = 0.0, bLit = 0.0, kind = vInfo.y;
        vec2 fGx = dFdx(vLoc), fGy = dFdy(vLoc);      // 外牆貼圖的取樣微分（在分支外先算）
        vec2 rGx = dFdx(vWp.xz), rGy = dFdy(vWp.xz);      // 屋頂貼圖的取樣微分
        if (vInfo.z > 0.5) {
          // 屋頂：一般建築用屋頂貼圖（第 45.28 版）；廠房是浪板屋頂；油槽是白色。條紋都依像素大小淡出
          vec2 rp = vWp.xz;
          if (kind > 1.5) {
            // 45.28（導演：不要全白的建築）：廠房的金屬浪板屋頂、儲槽頂：屋頂水泥貼圖當髒污，乘上浪板條紋與建築色（再壓暗一點）
            vec3 rt = textureGrad(tRoof, vec3(rp / 24.0 + vec2(fract(vInfo.x * 3.1), fract(vInfo.x * 5.7)), floor(fract(vInfo.x * 53.1) * 8.0)), rGx / 24.0, rGy / 24.0).rgb;
            float rib = 0.5 + 0.5 * sin(rp.x * 7.0); float fwr = fwidth(rp.x * 7.0 / 6.2832);
            diffuseColor.rgb *= 0.72 * (rt / 0.16) * (0.9 + 0.16 * mix(rib, 0.5, smoothstep(0.25, 0.6, fwr)) * step(kind, 2.5));
          } else {
            // 第 45.28 版（導演：屋頂也要有貼圖）：屋頂貼圖：8 種素面水泥（導演指定，不做樓梯間、水塔；種類加倍），24 m 一張，
            //   沿這棟建築最長的一邊擺正（vLoc.x = 那一邊的角度）
            float ra = vLoc.x, rkk = fract(vInfo.x * 53.1);
            float rl = floor(rkk * 8.0);      // 導演：屋頂素一點，只要幾種水泥質感（8 種各八分之一）
            mat2 rm = mat2(cos(ra), -sin(ra), sin(ra), cos(ra));
            vec2 ruv = rm * rp / 24.0 + vec2(fract(vInfo.x * 3.1), fract(vInfo.x * 5.7));
            vec2 rgx = rm * rGx / 24.0, rgy = rm * rGy / 24.0;
            diffuseColor.rgb = textureGrad(tRoof, vec3(ruv, rl), rgx, rgy).rgb * 1.15 * (0.9 + 0.2 * fract(vInfo.x * 31.7));      // 導演：屋頂太亮 → 較灰暗的貼圖
          }
        } else if (kind > 1.5) {
          // 45.28（導演：不要有全白的建築）：廠房（浪板／鋼板兩種）、儲槽也用外牆貼圖集（第 16～18 層），牆面乘上建築色
          float u = vLoc.x, v = vLoc.y;
          float lay = kind > 2.5 ? 18.0 : (fract(vInfo.x * 13.7) < 0.55 ? 16.0 : 17.0);
          float tW = 32.0, tH = 26.4;
          vec2 tuv = vec2(u / tW, -v / tH), gx = vec2(fGx.x / tW, -fGx.y / tH), gy = vec2(fGy.x / tW, -fGy.y / tH);
          vec4 fc = textureGrad(tFac, vec3(tuv, lay), gx, gy);
          float fm = textureGrad(tFacM, vec3(tuv, lay), gx, gy).r;
          float wallK = 1.0 - smoothstep(0.2, 0.45, fm), glassK = smoothstep(0.6, 0.95, fm);
          vec3 tinted = diffuseColor.rgb * 0.82 * fc.rgb / vec3(0.8, 0.8, 0.78);
          diffuseColor.rgb = mix(fc.rgb, tinted, wallK);
          bWin = glassK;
          diffuseColor.rgb *= mix(0.8, 1.0, smoothstep(0.0, 2.5, v));
        } else {
          // 第 45.28 版（使用者：建築要有貼圖）：通用外牆貼圖集（16 種，tools/build_facades.py 程式繪製），2 個開間 × 2 層一張、重複貼滿；
          //   mipmap ＋ 各向異性過濾，遠處自動淡成平均色（不閃、沒有摩爾紋）。牆面部分乘上這棟建築的牆色，窗框、鐵窗、冷氣、招牌是固定顏色
          float u = vLoc.x, v = vLoc.y;
          float r1 = fract(vInfo.x * 13.7), r2 = fract(vInfo.x * 7.7), sc = 0.9 + 0.2 * fract(vInfo.x * 5.3);
          // 第 45.28 版（導演：種類加倍）：16 種外牆。矮的（公寓、透天、學校）與高樓（住宅大樓、帷幕、商辦）各 8 種候選，一樓店面 2 種
          int li = int(r1 * 8.0);
          float lay = kind > 0.5 ? FAC_TALL[li] : FAC_LOW[li];
          float shopOn = step(0.4, r2) * FAC_SHOPOK[int(lay)];      // 約六成的公寓、住宅、透天一樓是店面（帷幕、商辦、學校、醫院沒有）
          bool shop = shopOn > 0.5 && v < 13.2;
          float tW = 32.0 * sc, tH = shop ? 13.2 : 26.4, v0 = shop ? 0.0 : 13.2 * shopOn;      // 導演指定：貼圖放大 4 倍（2 個開間 32 m 寬、2 層 26.4 m 高）
          if (shop) lay = fract(vInfo.x * 3.3) < 0.5 ? 6.0 : 14.0;
          vec2 fuv = vec2(u / tW, (v - v0) / tH);
          vec2 tuv = vec2(fuv.x, -fuv.y);      // 圖的第 0 列在上面
          vec2 gx = vec2(fGx.x / tW, -fGx.y / tH), gy = vec2(fGy.x / tW, -fGy.y / tH);
          vec4 fc = textureGrad(tFac, vec3(tuv, lay), gx, gy);
          float fm = textureGrad(tFacM, vec3(tuv, lay), gx, gy).r;
          float wallK = 1.0 - smoothstep(0.2, 0.45, fm), glassK = smoothstep(0.6, 0.95, fm);
          vec3 tinted = diffuseColor.rgb * fc.rgb / vec3(0.612, 0.597, 0.566);
          diffuseColor.rgb = mix(fc.rgb, tinted, wallK);
          if (v > vInfo.w - 0.3 || v < 0.0) { diffuseColor.rgb = tinted; glassK = 0.0; }      // 女兒牆頂、埋進地裡的部分
          bWin = glassK;
          // 45.56（導演：夜間大樓窗燈太像 QR code 馬賽克）：原本每一格（一個開間 × 一層）各自亂數開關、亮度也各自亂數，
          //   高樓整面變成黑黃方塊雜訊。改成：一棟有自己的入住率；每一層有自己的狀態（約一成整層全亮的辦公層、一成整層暗）；
          //   同一層裡用沿水平方向平滑變化的雜訊決定哪幾戶亮，亮的窗連成一段一段；亮度、色溫以「層 × 段」為單位變化，格子內中間亮、邊緣稍暗
          float flI = floor(v / 13.2), bxI = floor(u / (16.0 * sc));
          float bId = mod(floor(vInfo.x * 9973.0 + 0.5), 257.0) + lay * 13.0;      // 45.59：先取整數：內插出來的 vInfo.x 每個像素差一點點，乘大數再進 sin 雜湊就變成逐像素雜訊（白點的真正來源）
          float occ = 0.28 + 0.4 * bHash(vec2(bId, 3.7));
          float fh = bHash(vec2(bId, flI + 0.5));
          float pFl = fh > 0.9 ? 0.97 : fh < 0.12 ? 0.04 : occ * (0.7 + 0.6 * bHash(vec2(flI, bId + 1.3)));
          float xs = bxI * 0.45 + bHash(vec2(flI, bId)) * 17.0, x0 = floor(xs), xf = xs - x0;
          float run = mix(bHash(vec2(x0, flI + bId)), bHash(vec2(x0 + 1.0, flI + bId)), xf * xf * (3.0 - 2.0 * xf));
          float on = step(1.0 - pFl, run * 0.8 + bHash(vec2(bxI, flI) + bId) * 0.2);
          float seg = floor(xs * 0.5);
          float bri = 0.55 + 0.3 * bHash(vec2(seg, flI) + bId * 1.7) + 0.15 * bHash(vec2(bxI, flI) + bId * 2.9);
          vec2 cf = fract(vec2(u / (16.0 * sc), v / 13.2));
          float cell = mix(0.75, 1.0, 1.0 - pow(abs(cf.x * 2.0 - 1.0), 3.0)) * mix(0.72, 1.0, smoothstep(0.0, 0.9, cf.y));
          // 亮窗的形狀用模糊過的窗戶遮罩（至少 2～3 個貼圖格的範圍）：鐵窗、窗框細條不再把亮窗切成一粒一粒的白點（QR code 的主因）
          float fmB = textureGrad(tFacM, vec3(tuv, lay), gx * 4.0 + vec2(8.0 / 128.0, 0.0), gy * 4.0 + vec2(0.0, 8.0 / 128.0)).r;
          float litK = smoothstep(0.22, 0.55, fmB);
          bLit = on * litK * bri * cell;
          diffuseColor.rgb *= mix(0.85, 1.0, smoothstep(0.0, 2.5, v));      // 牆腳髒污
        }
        // 45.31：倒塌的建築：瓦礫的灰褐色、燒黑，窗戶不亮
        if (vDesK > 0.0) { diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.285, 0.265) * (0.7 + 0.5 * bHash(floor(vWp.xz * 0.4))), smoothstep(0.1, 0.8, vDesK)); bLit = 0.0; bWin *= 1.0 - vDesK; }
        if (vDesS > 0.0) { diffuseColor.rgb = desScorch(diffuseColor.rgb, vDesS, vWp); bLit *= 1.0 - vDesS; bWin *= 1.0 - 0.7 * vDesS; }      // 45.44：焦黑損毀貼圖`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += mix(vec3(1.0, 0.82, 0.55), vec3(0.92, 0.95, 1.0), step(0.7, fract(vInfo.x * 31.7 + floor(vLoc.y / 13.2) * 0.37 * step(0.5, fract(vInfo.x * 7.1))))) * bLit * smoothstep(0.45, 0.9, uNight) * 0.55;      // 夜裡亮燈的窗戶（第 45.28 版：太陽下山後才亮，17:30 還不亮；約三成的建築是偏白的日光燈）`).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // 牆面背光的那一側被天空照亮：天光加強（只取一部分的色偏，不然背光的牆整片發藍）
        if (vInfo.z < 0.5) { vec3 ind = reflectedLight.indirectDiffuse; reflectedLight.indirectDiffuse = mix(vec3(dot(ind, vec3(0.3, 0.5, 0.2))), ind, 0.22) * uShade; }      // 45.28：3.2 → 4.4【提案】→ 導演指定亮 35%（5.94）→ 再降 20%（4.75）；色偏 0.35 → 0.22【提案】
`);
    };
    prepMat(mat);
    this.mat = mat;
    // 第 45.92 版（實測：第三關自由飛行淡入後約 5 秒連卡兩格 0.7 秒，主控台是 CITY_REAL 著色器遲到編譯）：出生點附近沒有建築時，
    //   出擊預熱的場景裡沒有任何建築，城市的著色器要到第一塊建築出現才編譯。放一個隱藏的單一三角形用同一個材質，預熱（會把隱藏物件打開）就編得到
    {
      const g = new THREE.BufferGeometry(), z3 = new Float32Array(9);
      g.setAttribute('position', new THREE.Float32BufferAttribute(z3, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(9), 3)); g.setAttribute('aLoc', new THREE.Float32BufferAttribute(new Float32Array(6), 2));
      g.setAttribute('aInfo', new THREE.Float32BufferAttribute(new Float32Array(12), 4)); g.setAttribute('aDes', new THREE.Float32BufferAttribute(new Float32Array(6), 2)); g.setAttribute('aSm', new THREE.Float32BufferAttribute(new Float32Array(3), 1));
      const w = new THREE.Mesh(g, mat); w.name = 'city-warm'; w.visible = false; w.frustumCulled = false;
      this.group.add(w);
    }
  }

  /** 每一格：建立鏡頭附近還沒建的塊（每格最多一塊），拿掉太遠的塊 */
  update(cam: THREE.Vector3) {
    if (terrainMap() !== 'D03') { if (this.chunks.size) this.clear(); return; }
    this.uFade.value.set(cam.x, cam.z, R_FAR, R_LOW);
    const I = index();
    const ci = Math.floor(cam.x / CHUNK), cj = Math.floor(cam.z / CHUNK), R = Math.ceil(R_FAR / CHUNK) + 1;
    let best: [number, number, boolean] | null = null, bd = 1e18;
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
      const i = ci + a, j = cj + b, key = i + ',' + j;
      if (!I.chunks.has(key)) continue;
      const dx = Math.max(0, Math.abs((i + 0.5) * CHUNK - cam.x) - CHUNK / 2), dz = Math.max(0, Math.abs((j + 0.5) * CHUNK - cam.z) - CHUNK / 2), d2 = dx * dx + dz * dz;
      if (d2 > R_FAR * R_FAR) continue;
      // 45.31：建築 LOD：還沒建的塊照距離選版本；建好的塊離開緩衝帶才換版本（近景優先：換成近景的距離打折，先處理）
      const c = this.chunks.get(key), d = Math.sqrt(d2);
      let far: boolean;
      if (!c) far = d >= LOD_R;
      else if (this.building === key) continue;
      else if (c.far && d < LOD_R - LOD_HYS) far = false;
      else if (!c.far && d > LOD_R + LOD_HYS) far = true;
      else continue;
      const pr = far ? d2 : d2 * 0.25;
      if (pr < bd) { bd = pr; best = [i, j, far]; }
    }
    if (this.job) { if (runJob(this.job, BUILD_MS.city)) { this.job = null; this.building = ''; } }
    else if (best) { this.building = best[0] + ',' + best[1]; this.job = this.build(best[0], best[1], best[2]); if (runJob(this.job, BUILD_MS.city)) { this.job = null; this.building = ''; } }
    for (const [key, c] of this.chunks) {
      const dx = Math.max(0, Math.abs(c.cx - cam.x) - CHUNK / 2), dz = Math.max(0, Math.abs(c.cz - cam.z) - CHUNK / 2), d = Math.hypot(dx, dz);
      if (d > R_FAR + 1500) { this.drop(c); this.chunks.delete(key); continue; }
      if (c.low) c.low.visible = d < R_LOW + 100;      // 淡出帶以外才藏起來（省繪製；畫面上已經淡完了）
    }
  }
  /** 讀取時先把鏡頭附近的塊全部建好（不要遊戲開始後才一塊一塊冒出來） */
  prebuild(cam: THREE.Vector3, r = R_FAR) {
    if (terrainMap() !== 'D03') return;
    if (this.job) { finishJob(this.job); this.job = null; }
    const I = index();
    for (const key of I.chunks.keys()) {
      if (this.chunks.has(key)) continue;
      const [i, j] = key.split(',').map(Number);
      const dx = Math.max(0, Math.abs((i + 0.5) * CHUNK - cam.x) - CHUNK / 2), dz = Math.max(0, Math.abs((j + 0.5) * CHUNK - cam.z) - CHUNK / 2);
      const d = Math.hypot(dx, dz); if (d < r) finishJob(this.build(i, j, d >= LOD_R));
    }
  }
  count() { let n = 0; for (const c of this.chunks.values()) n += (c.tall?.userData.n || 0) + (c.low?.userData.n || 0); return n; }
  clear() { this.job = null; this.building = ''; for (const c of this.chunks.values()) this.drop(c); this.chunks.clear(); }
  private drop(c: { tall: THREE.Mesh | null; low: THREE.Mesh | null }) {
    for (const m of [c.tall, c.low]) if (m) { this.group.remove(m); m.geometry.dispose(); }
  }
  /** 正在分幀建立的那一塊（第 45.26 版） */
  private job: BuildJob | null = null;
  /** 正在建的塊（45.31：換版本時舊的先留著，建好才換掉） */
  private building = '';
  private *build(ci: number, cj: number, far = false): BuildJob {
    const I = index(), S = I.S, key = ci + ',' + cj, list = I.chunks.get(key) || [];
    const tall: number[] = [], low: number[] = [];
    for (const i of list) { if (far && isSmall(S, i)) continue; (S.bH[i] > 16 ? tall : low).push(i); }
    const old = this.chunks.get(key);
    const c: { tall: THREE.Mesh | null; low: THREE.Mesh | null; cx: number; cz: number; far: boolean } = { tall: null, low: null, cx: (ci + 0.5) * CHUNK, cz: (cj + 0.5) * CHUNK, far };
    if (!old) this.chunks.set(key, c);      // 先登記：建到一半不會被重複挑中（換版本時舊的照常顯示）
    if (tall.length) { const it = this.mesh(S, tall, (m) => { c.tall = m; }, far); for (;;) { if (it.next().done) break; yield; } }
    if (low.length) { const it = this.mesh(S, low, (m) => { c.low = m; }, far); for (;;) { if (it.next().done) break; yield; } }
    const cur = this.chunks.get(key);
    if (old) { if (cur === old) { this.drop(old); this.chunks.set(key, c); } else this.drop(c); }
    else if (cur !== c) this.drop(c);      // 建到一半時這一塊已經被拿掉（離開範圍、換地圖）
  }
  /** 把一群建築的外形擠出成一個網格（牆＋平屋頂） */
  private *mesh(S: D03Struct, ids: number[], done: (m: THREE.Mesh) => void, far = false): BuildJob {
    const pos = new F32(), nor = new F32(), col = new F32(), loc = new F32(), inf = new F32(), des = new F32(), sm = new F32();      // 46.48：不用 number[]（記憶體）
    const c = new THREE.Color(), BS = DESTRUCT.bSlot;
    let cnt = 0;
    for (const i of ids) {
      if ((++cnt & 3) === 0) yield;
      if (LANDMARK_SKIP.some((q) => inside(S, i, q[0], q[1]))) continue;
      const o = S.bStart[i] * 2, n = S.bCount[i], kind = S.bKind[i], seed = S.bSeed[i];
      const pts: THREE.Vector2[] = [];
      for (let k = 0; k < n; k++) pts.push(new THREE.Vector2(S.bPts[o + k * 2], S.bPts[o + k * 2 + 1]));
      if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
      if (far && pts.length > 6) { const sp = simplifyPoly(pts); if (sp !== pts) { pts.length = 0; pts.push(...sp); } }      // 45.81：遠景版本：拿掉 6 m 以內的小轉折（原本 45.31 換成包住全部的長方形，畫得比碰撞大）
      const small = isSmall(S, i) ? 1 : 0;
      // 底部：畫出來的地面（網格內插）和資料的地面取低的，埋進地裡一點（斜坡上不會懸空）
      const g0 = S.bBase[i] + 1;      // 資料的地面（窗戶的樓層從這裡算）
      let base = S.bBase[i];
      for (const p of pts) { const gy = d03GroundY(p.x, p.y); if (gy !== null) base = Math.min(base, gy - 1.2); }
      const top = S.bBase[i] + S.bH[i], wallH = top - g0, ds = BS ? BS[i] : -1;
      c.setHex(kind === 2 ? SHEDS[Math.floor(seed * 977) % SHEDS.length] : kind === 3 ? [0xc9c9c2, 0xb8bdb9, 0xd2cbbd, 0xa9b4b8][Math.floor(seed * 911) % 4] : WALLS[Math.floor(seed * 997) % WALLS.length]).convertSRGBToLinear();
      let along = 0;
      for (let k = 0; k < pts.length; k++) {
        const a = pts[k], b = pts[(k + 1) % pts.length], L = a.distanceTo(b);
        if (L < 0.01) continue;
        const nx = (b.y - a.y) / L, nz = -(b.x - a.x) / L;      // 外法線（外形在 x 東、z 南的平面上是逆時針）
        const q = [[a.x, base, a.y, along], [b.x, base, b.y, along + L], [b.x, top, b.y, along + L], [a.x, top, a.y, along]];
        for (const t of [0, 2, 1, 0, 3, 2]) { const v = q[t]; pos.push(v[0], v[1], v[2]); nor.push(nx, 0, nz); col.push(c.r, c.g, c.b); loc.push(v[3], v[1] - g0); inf.push(seed, kind, 0, wallH); sm.push(small); des.push(ds >= 0 ? ds + 2 : 0, ds >= 0 ? Math.max(0, v[1] - base) : 0); }
        along += L;
      }
      // 第 45.28 版：屋頂貼圖沿最長的一邊擺正
      let ang = 0, best = 0;
      for (let k = 0; k < pts.length; k++) { const a = pts[k], b = pts[(k + 1) % pts.length], L2 = a.distanceToSquared(b); if (L2 > best) { best = L2; ang = Math.atan2(b.y - a.y, b.x - a.x); } }
      const tri = THREE.ShapeUtils.triangulateShape(pts, []);
      for (const t of tri) for (const k of [t[0], t[2], t[1]]) { pos.push(pts[k].x, top, pts[k].y); nor.push(0, 1, 0); col.push(c.r, c.g, c.b); loc.push(ang, wallH); inf.push(seed, kind, 1, wallH); sm.push(small); des.push(ds >= 0 ? ds + 2 : 0, ds >= 0 ? top - base : 0); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos.done(), 3)); yield;
    g.setAttribute('normal', new THREE.BufferAttribute(nor.done(), 3)); yield;
    g.setAttribute('color', new THREE.BufferAttribute(col.done(), 3)); yield;
    g.setAttribute('aLoc', new THREE.BufferAttribute(loc.done(), 2)); yield;
    g.setAttribute('aInfo', new THREE.BufferAttribute(inf.done(), 4)); yield;
    g.setAttribute('aDes', new THREE.BufferAttribute(des.done(), 2)); yield;
    g.setAttribute('aSm', new THREE.BufferAttribute(sm.done(), 1)); yield;
    g.computeBoundingSphere(); freeGeoAfterUpload(g);      // 46.48：上傳到顯示卡後丟掉 CPU 端的頂點陣列
    const m = new THREE.Mesh(g, this.mat);
    m.receiveShadow = true; m.userData.n = ids.length; m.matrixAutoUpdate = false;
    this.group.add(m);
    done(m);
  }
}
