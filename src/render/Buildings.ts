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
import { buildingWaterSkip } from '../world/d03DamMask';
import { outerCoastDist } from '../world/d03OuterCoast';
import { outerInlandDist } from '../world/d03OuterWater';
import { tunApproachDist } from '../world/d03TunApproach';
import { d03GroundY } from './d03Ground';
import { BLD_HK } from '../world/bldScale';
import { LOD_T, LOD_GLSL } from './lodFade';
import { in05 } from '../world/d03Photo05';
import { ZONE_X0, ZONE_Z0, ZONE_W, ZONE_H, ZONE_NC, ZONE_NR, ZONE_CODES } from '../world/d03ZoneMeta';
import { U_D3BLD } from './d03Tex';
import { Q_BOX } from '../world/d03Photo17Meta';
import { structAdd } from '../world/meshCollider';
import { DESTRUCT, DES_VERT_HEAD, DES_VERT_BODY, DES_UNIFORMS, DES_SCORCH_GLSL, HIT_DMG } from '../world/destruct';
import facPng from '../../assets/buildings/facades.png';
import facMaskPng from '../../assets/buildings/facades_mask.png';
import roofPng from '../../assets/buildings/roofs.png';

/**
 * 第三關的建築（第 45.26 版重做）：淡水、八里、林口、關渡一帶的真實建築外形（Overture Maps：OpenStreetMap 與 Shi et al. 2023 東亞建築資料）。
 *   導演決定：外形與位置跟著地圖放大 2 倍（和衛星底色、道路、河岸對齊），高度是真實的 2 倍、配合地形倍率（47.20，導演：「全都配合地形的倍率好嗎?」；world/bldScale.ts 的 BLD_HK；有樓層／高度資料的照資料，沒有的依外形大小與種類推估）。
 *   其他地區不放建築（只有衛星底色）；台北 101 是地標，另外畫（Port03）。
 *
 * 繪圖：建築依外形中心分到 2 km 的塊，鏡頭附近動態建立（每一格最多建一塊，不卡頓）。46.53 起依區域精緻度分三層 LOD（見下方「LOD」）。
 *   外牆：窗格、一樓店面、樓板線、牆腳髒污、雨水污痕，都依「一個像素蓋住多少」淡成平均色（不會有摩爾紋、閃爍）。
 *   廠房倉庫：浪板外牆與屋頂（條紋同樣依像素大小淡出）；油槽、筒倉：白色。
 * 碰撞：buildingTop(x, z) 用 64 m 的格子索引，點在多邊形內就回傳屋頂高度（畫面上的公尺）。
 */
export const PLOT = 24;
const CHUNK = 2016;
/**
 * 46.53（導演 2026-12-10：建築 LOD 依區域精緻度分層；不可一刀切淡出，2,500 m、6 km 高空看市區建築都要在）：
 *   取代 45.28 的「高樓 14 km、矮房子 8 km 抖動淡出」與 45.31 的「3 km 外換遠景版本、小建築不畫」。
 *   區域等級（對應航照分區，regionTier）：
 *     0 = 0.5 m 高精度區（46.57 起＝實際是 0.5 m 航照的 100 m 格，d03PhotoMeta 的 PHOTO05_RUNS：分區規劃的九區）：LOD1 → LOD2 → LOD3
 *     1 = 1.1 m 市區（z17 航照範圍 Q_BOX：台北盆地、桃園…；加上基隆、新竹細部區）：LOD2 → LOD3
 *     2 = 其他（外圈郊區、山區）：近處 LOD2、其餘 LOD3
 *   各層：
 *     LOD1：完整外形擠出（原本近景的網格：屋頂貼圖、依類型的立面貼圖、樓層、夜間窗光）
 *     LOD2：外形拿掉 L2_TOL 以內的小轉折後擠出，屋頂、立面、窗光同 LOD1
 *     LOD3：每棟一個沿最長邊擺正的長方體（面積等於外形面積、高度照資料、同一個著色器：屋頂貼圖依每棟種子、立面依類型、夜間窗光）。
 *       實例化：每棟 60 bytes（合併網格每棟約 2.9 KB）；只畫面向鏡頭的兩面牆＋屋頂（6 個三角形）；8 km 一塊（4×4 建築塊）一次 draw call
 *   換層：鏡頭到像素的 3D 距離，在 LOD_W 內逐像素抖動交叉淡入淡出（TAA 平均成平順過渡）。較細的層還沒建好時，較粗的層不讓位（tLodRdy），不會有洞
 *   LOD3 的範圍：R3_MIN ＋ R3_K × 鏡頭高度（最多 R3_MAX），最後 R3_W 抖動淡出；另外依大小（max(√面積, 牆高) × SIZE_K，約 1 個像素）抖動淡出【提案】
 */
const R12 = [1600, 0, 0], R23 = [4500, 3500, 1800], LOD_W = 300;      // 各區域等級 LOD1→2、LOD2→3 的距離（m，3D）【提案】
const NEAR_M = 700, NEAR_HYS = 500;      // 近層提前建的距離、拿掉時的緩衝
const L2_TOL = 2;      // LOD2 外形簡化容許（m）
const SUP = 4, SUPW = CHUNK * SUP;      // LOD3 一塊 = 4×4 個建築塊
const R3_MIN = 15000, R3_K = 2.2, R3_MAX = 28000, R3_W = 3000, SIZE_K = 900;
const RDY_N = 256, RDY_O = 128;      // tLodRdy：建築塊格號 −128～127
/** 基隆、新竹細部區（d03Keelung.ts、d03Hsinchu.ts 的 X0、Z0、TILE × NTX、NTZ）：國土測繪中心航照的市區，算等級 1 */
const TIER1_EXTRA = [[64800, 2048, 64800 + 2048 * 7, 2048 + 2048 * 9], [-91136, 76800, -91136 + 2048 * 9, 76800 + 2048 * 9]];
/** 46.53：(x, z) 的區域精緻度等級（0 = 0.5 m 高精度區、1 = 1.1 m 市區、2 = 其他） */
export function regionTier(x: number, z: number): number {
  if (in05(x, z)) return 0;
  if (x > Q_BOX[0] && x < Q_BOX[2] && z > Q_BOX[1] && z < Q_BOX[3]) return 1;
  for (const b of TIER1_EXTRA) if (x > b[0] && x < b[2] && z > b[1] && z < b[3]) return 1;
  return 2;
}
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
    // 46.60（導演：石門水庫的洩洪道那邊有房屋在正中央）：壓到水庫構造物（溢洪道、靜水池、後池堰、壩體、翡翠大壩與拱形堰）或外形 30% 以上在水面裡（水庫、河、湖、池）的不放（整個外形取樣，見 d03DamMask）
    if (!tun) tun = buildingWaterSkip(S.bPts, o, c, S.bBase[i], S.bH[i] / BLD_HK) !== '';
    // 46.19：外圈真實海岸線（d03OuterCoast）的海側（港池、海灣：外圈地形在那裡切掉了）的建築不放（海岸距離場沒讀好時照舊放）
    // 46.19：外圈港區整平（d03Outer.ts ports.flatten.outer）把地面往下壓了：範圍內的建築底部跟著降到新的地面（建築資料的底部是整平前算的，不然會浮在半空）
    if (!tun && OUTER.ready && (Math.abs(cx / c) > 64800 || Math.abs(cz / c) > 64800) && inPortFlat(cx / c, cz / c)) {
      let g = Infinity; for (let k = 0; k < c; k++) g = Math.min(g, Math.max(0, visualHeight(terrainHeightSigned(S.bPts[o + k * 2], S.bPts[o + k * 2 + 1]))));
      if (g - 1 < S.bBase[i]) S.bBase[i] = g - 1;
    }
    if (!tun && (Math.abs(cx / c) > 64800 || Math.abs(cz / c) > 64800) && (outerCoastDist(cx / c, cz / c) < -5 || outerInlandDist(cx / c, cz / c) < -5)) tun = true;      // 46.44：外圈河、湖裡也不放
    // 46.13（ROG：新竹基地一排 8～10 層的「大樓」站在跑道旁）：機場範圍內的 OSM 建築高度上限 24 m（遊戲；真實 12 m，機庫、機堡）
    //   47.20：建築高度 × BLD_HK 之後 24 m 正好是真實 12 m 的 2 倍，上限不動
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
    const vol = Math.PI * B_R[i] * B_R[i] * S.bH[i] / BLD_HK;      // 47.20：高度 × BLD_HK 之後耐久照舊（用原本的高度算體積，飛彈發數不變）
    slot[i] = DESTRUCT.alloc(HIT_DMG * (vol < 15000 ? 1 : vol < 80000 ? 2 : 3), i, B_CX[i], S.bBase[i], B_CZ[i]);
  });
}
function pdFinish(S: D03Struct, slot: Int32Array) {
  DESTRUCT.bSlot = slot;
  DESTRUCT.cityBlast = cityBlast;
  DESTRUCT.cityFoot = (i) => {      // 45.79：倒塌的碎片與煙塵從建築的外形冒出來
    const o = S.bStart[i] * 2, c = S.bCount[i], P = S.bPts; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let k = 0; k < c; k++) { const x = P[o + k * 2], z = P[o + k * 2 + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    return { bb: [x0, z0, x1, z1], h: S.bH[i], r: B_R[i], floor: S.bBase[i], inside: (x: number, z: number) => inside(S, i, x, z), poly: Array.from(P.subarray(o, o + c * 2)) };
  };
  DESTRUCT.cityIn = (x0, z0, x1, z1) => {      // 46.80：101 倒下的上段壓到哪些建築（t101Fall.ts）
    const out: number[] = []; if (!IDX) return out;
    const seen = new Set<number>();
    for (let a = Math.floor(x0 / CELL); a <= Math.floor(x1 / CELL); a++) for (let b = Math.floor(z0 / CELL); b <= Math.floor(z1 / CELL); b++) {
      const l = IDX.cells.get(a * 65536 + b); if (!l) continue;
      for (const i of l) if (slot[i] >= 0 && !seen.has(i)) { seen.add(i); out.push(i); }
    }
    return out;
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

/** 46.53：每棟的區域精緻度等級（第一次用到時算：外形點的平均位置） */
let TIER: Uint8Array | null = null;
function tierOf(S: D03Struct, i: number): number {
  if (!TIER || TIER.length !== S.bCount.length) TIER = new Uint8Array(S.bCount.length);
  const v = TIER[i]; if (v) return v - 1;
  const o = S.bStart[i] * 2, c = S.bCount[i]; let x = 0, z = 0;
  for (let k = 0; k < c; k++) { x += S.bPts[o + k * 2]; z += S.bPts[o + k * 2 + 1]; }
  const t = regionTier(x / c, z / c); TIER[i] = t + 1; return t;
}
/**
 * 夜間熄燈的分類（導演 2026-12-20）：0 = 郊區（含建成區 <6% 的鄉村）、1 = 城市（2 km 分區格建成區 ≥25%）、2 = 24 小時亮（機場圍界內的航廈、機庫）。
 *   位置取外形點的平均（同 tierOf），第一次用到時算
 */
let LCLS: Uint8Array | null = null;
function lightClass(S: D03Struct, i: number): number {
  if (!LCLS || LCLS.length !== S.bCount.length) LCLS = new Uint8Array(S.bCount.length);
  const v = LCLS[i]; if (v) return v - 1;
  const o = S.bStart[i] * 2, c = S.bCount[i]; let x = 0, z = 0;
  for (let k = 0; k < c; k++) { x += S.bPts[o + k * 2]; z += S.bPts[o + k * 2 + 1]; }
  x /= c; z /= c;
  let t = 0;
  if (inAirfield(x, z)) t = 2;
  else { const zc = Math.floor((x - ZONE_X0) / ZONE_W), zr = Math.floor((z - ZONE_Z0) / ZONE_H); if (zc >= 0 && zr >= 0 && zc < ZONE_NC && zr < ZONE_NR && ZONE_CODES.charCodeAt(zr * ZONE_NC + zc) === 49) t = 1; }
  LCLS[i] = t + 1; return t;
}
/** 測試用：第 i 棟的熄燈分類（見 lightClass） */
export function buildingLightClass(S: D03Struct, i: number) { return lightClass(S, i); }
/**
 * 46.53：LOD3 長方體的實例幾何：單位幾何是長方體的一角（+x、+z 兩面牆＋屋頂，x、z ∈ [−1, 1]、y ∈ [0, 1]；6 個三角形），
 *   著色器依鏡頭所在象限把它轉到面向鏡頭的那一角。iA、iB、iC、iCol 是每棟的參數（見 CityBuildings.makeMat）
 */
function boxGeo(A: Float32Array, B: Float32Array, C: Float32Array, K: Float32Array, n: number): THREE.InstancedBufferGeometry {
  const P: number[] = [], N: number[] = [], X: number[] = [];
  const quad = (q: number[][], nx: number, ny: number, nz: number) => {
    const b = P.length / 3; for (const v of q) { P.push(v[0], v[1], v[2]); N.push(nx, ny, nz); }
    const e1 = [q[1][0] - q[0][0], q[1][1] - q[0][1], q[1][2] - q[0][2]], e2 = [q[2][0] - q[0][0], q[2][1] - q[0][1], q[2][2] - q[0][2]];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (cr[0] * nx + cr[1] * ny + cr[2] * nz > 0) X.push(b, b + 1, b + 2, b, b + 2, b + 3); else X.push(b, b + 2, b + 1, b, b + 3, b + 2);      // 從外面看逆時針
  };
  quad([[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]], 0, 1, 0);
  quad([[1, 0, -1], [1, 0, 1], [1, 1, 1], [1, 1, -1]], 1, 0, 0);
  quad([[-1, 0, 1], [1, 0, 1], [1, 1, 1], [-1, 1, 1]], 0, 0, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setIndex(X);
  g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(B, 4));
  g.setAttribute('iC', new THREE.InstancedBufferAttribute(C, 4)); g.setAttribute('iCol', new THREE.InstancedBufferAttribute(K, 3));
  g.instanceCount = n;
  return g;
}

export class CityBuildings {
  group = new THREE.Group();
  /**
   * 46.53：LOD3 長方體放在這個子群組。WorldView 把它放進 depthSkip：體積雲模式「只寫深度」那一次用統一的替代材質，
   *   不認得這裡自己組的實例幾何（會全部畫在原點）；改成低空時用自己的材質補深度（LOD 換層的抖動也照著自己的著色器）
   */
  farGroup = new THREE.Group();
  private mat: THREE.MeshLambertMaterial;
  /** 46.53：LOD3 長方體（實例化）的材質：同一個著色器，頂點部分改成從每棟的參數組出長方體 */
  private boxMat: THREE.MeshLambertMaterial;
  /** 46.53：建築塊（2 km）的 LOD1、LOD2 網格 */
  private chunks = new Map<string, { i: number; j: number; l1: THREE.Mesh | null; l2: THREE.Mesh | null; cx: number; cz: number; far: boolean }>();
  /** 46.53：LOD3 塊（8 km）：網格、每棟的「依大小的可見距離」（由大到小排序，和實例順序相同；每幀用來決定 instanceCount） */
  private sups = new Map<string, { m: THREE.Mesh | null; dv: Float32Array; i: number; j: number; top: number }>();
  readonly uNight = { value: 0 };
  /** 等級 0 的 LOD1→2、LOD2→3，等級 1、2 的 LOD2→3 */
  private uLodA = { value: new THREE.Vector4(R12[0], R23[0], R23[1], R23[2]) };
  /** LOD3 範圍、LOD3 淡出寬度、換層寬度、大小係數 */
  private uLodB = { value: new THREE.Vector4(R3_MIN, R3_W, LOD_W, SIZE_K) };
  /** 每個建築塊已建好的層（位元 0 = LOD1、1 = LOD2） */
  private rdy = new Uint8Array(RDY_N * RDY_N);
  private tRdy = (() => { const t = new THREE.DataTexture(this.rdy, RDY_N, RDY_N, THREE.RedFormat, THREE.UnsignedByteType); t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true; return t; })();
  private rdyDirty = false;
  private uLodRdy = { value: this.tRdy as THREE.Texture };
  private uLodT = LOD_T;
  constructor(prepMat: (m: THREE.Material) => void) {
    this.group.name = 'city';
    this.farGroup.name = 'city-far'; this.group.add(this.farGroup);
    loadFacades();
    this.mat = this.makeMat(false); prepMat(this.mat);
    this.boxMat = this.makeMat(true); prepMat(this.boxMat);
    // 第 45.92 版（實測：第三關自由飛行淡入後約 5 秒連卡兩格 0.7 秒，主控台是 CITY_REAL 著色器遲到編譯）：出生點附近沒有建築時，
    //   出擊預熱的場景裡沒有任何建築，城市的著色器要到第一塊建築出現才編譯。放一個隱藏的單一三角形用同一個材質，預熱（會把隱藏物件打開）就編得到
    {
      const g = new THREE.BufferGeometry(), z3 = new Float32Array(9);
      g.setAttribute('position', new THREE.Float32BufferAttribute(z3, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(9), 3)); g.setAttribute('aLoc', new THREE.Float32BufferAttribute(new Float32Array(6), 2));
      g.setAttribute('aInfo', new THREE.Float32BufferAttribute(new Float32Array(12), 4)); g.setAttribute('aDes', new THREE.Float32BufferAttribute(new Float32Array(6), 2)); g.setAttribute('aSm', new THREE.Float32BufferAttribute(new Float32Array(3), 1));
      const w = new THREE.Mesh(g, this.mat); w.name = 'city-warm'; w.visible = false; w.frustumCulled = false;
      this.group.add(w);
      // 46.53：LOD3 材質也預熱（一個零大小的長方體）
      const wb = new THREE.Mesh(boxGeo(new Float32Array(4), new Float32Array(4), new Float32Array(4), new Float32Array(3), 1), this.boxMat); wb.name = 'city-warm-box'; wb.visible = false; wb.frustumCulled = false;
      this.farGroup.add(wb);
    }
  }
  private makeMat(box: boolean): THREE.MeshLambertMaterial {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    mat.defines = box ? { CITY_REAL: 1, CITY_BOX: 1 } : { CITY_REAL: 1 };
    // 46.53：頂點著色器：合併網格照舊讀每個頂點的屬性；LOD3 長方體從每棟的參數（iA：中心 x z、底、頂；iB：半長、半寬、角度、資料地面；iC：種子、種類、破壞槽、旗標；iCol：牆色）組出來
    const vHead = box
      ? DES_VERT_HEAD.replace('attribute vec2 aDes;', '') + 'attribute vec4 iA; attribute vec4 iB; attribute vec4 iC; attribute vec3 iCol; varying vec4 vInfo; varying vec2 vLoc; varying vec3 vWp; flat varying float vLtC; flat varying float vSm; flat varying float vDv; uniform vec4 uLodA; uniform vec4 uLodB; uniform sampler2D tLodRdy;\n' +
        // 選面向鏡頭的那一角（兩面牆＋屋頂）：單位幾何是 +x、+z 兩面牆，依鏡頭在長方體的哪一象限轉 0／90／180／270 度（不鏡射，三角形方向不變）
        'vec2 bRot(vec2 p, vec2 q) { return q.x >= 0.0 ? (q.y >= 0.0 ? p : vec2(p.y, -p.x)) : (q.y < 0.0 ? -p : vec2(-p.y, p.x)); }\n'
      : DES_VERT_HEAD + 'attribute vec2 aLoc; attribute vec4 aInfo; attribute float aSm; varying vec4 vInfo; varying vec2 vLoc; varying vec3 vWp; flat varying float vLtC; flat varying float vSm; flat varying float vDv;\n';
    const vBody = box ? `
        transformed = bPos;
        { float bWallH = iA.w - iB.w, bRoof = step(0.5, normal.y);
          vLtC = floor(iC.y / 4.0 + 0.01); vInfo = vec4(iC.x, iC.y - 4.0 * vLtC, bRoof, bWallH);      // iC.y = 種類 + 4 × 熄燈分類
          vec2 bT = vec2(-bNW.y, bNW.x);
          vLoc = bRoof > 0.5 ? vec2(iB.z, bWallH) : vec2(dot(bW - iA.xy, bT) + 64.0, bPos.y - iB.w);
          vSm = iC.w; vDv = max(2.0 * sqrt(iB.x * iB.y), bWallH) * ${SIZE_K.toFixed(1)}; }
        // 整棟都會被片段著色器丟掉的（整棟在 LOD3 範圍外、太小、整棟在已建好的較細層範圍內）：三角形縮到畫面外，不進光柵化（近處的長方體很大，省掉整片被丟掉的像素）
        bool bCull;
        { float bHh = 0.5 * (iA.w - iA.z), bD = distance(cameraPosition, vec3(iA.x, iA.z + bHh, iA.y)), bRad = sqrt(dot(iB.xy, iB.xy) + bHh * bHh);
          float tier = mod(iC.w, 4.0), chk = floor(iC.w / 16.0), lR = tier < 0.5 ? uLodA.y : tier < 1.5 ? uLodA.z : uLodA.w;
          float rdy = floor(texelFetch(tLodRdy, ivec2(int(mod(chk, ${RDY_N}.0)), int(chk / ${RDY_N}.0)), 0).r * 255.0 + 0.5);
          bool r1 = mod(rdy, 2.0) > 0.5, r2 = mod(floor(rdy / 2.0), 2.0) > 0.5;
          bCull = bD - bRad > uLodB.x || bD - bRad > vDv || (r2 && bD + bRad < lR - uLodB.z) || (!r2 && r1 && tier < 0.5 && bD + bRad < uLodA.x - uLodB.z); }
        vec2 aDes = vec2(iC.z, transformed.y - iA.z);${DES_VERT_BODY}`
      : `
        vLtC = floor(aInfo.z / 2.0 + 0.01); vInfo = vec4(aInfo.xy, aInfo.z - 2.0 * vLtC, aInfo.w); vLoc = aLoc; vSm = aSm; vDv = 1e9;      // aInfo.z = 屋頂 + 2 × 熄燈分類${DES_VERT_BODY}`;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = this.uNight; sh.uniforms.uD3Bld = U_D3BLD; sh.uniforms.uLodA = this.uLodA; sh.uniforms.uLodB = this.uLodB; sh.uniforms.tLodRdy = this.uLodRdy; sh.uniforms.uLodT = this.uLodT; sh.uniforms.tFac = U_FAC; sh.uniforms.tFacM = U_FACM; sh.uniforms.tRoof = U_ROOF; sh.uniforms.uShade = CITY_SHADE; sh.uniforms.tDes = DES_UNIFORMS.tDes;
      // aLoc：牆面上的（沿著外牆的距離, 離地高度）；aInfo：亂數、種類（0 一般、1 高樓、2 廠房、3 油槽）、是不是屋頂、牆高
      let vs = sh.vertexShader;
      if (box) vs = vs.replace('#include <color_vertex>', '#include <color_vertex>\n vColor = iCol;').replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        float bCa = cos(iB.z), bSa = sin(iB.z);
        vec2 bRel = cameraPosition.xz - iA.xy, bQ = vec2(dot(bRel, vec2(bCa, bSa)), dot(bRel, vec2(-bSa, bCa)));      // 鏡頭在長方體自己的座標（x 沿最長邊）
        vec2 bL = bRot(position.xz, bQ) * iB.xy;
        vec2 bW = iA.xy + bL.x * vec2(bCa, bSa) + bL.y * vec2(-bSa, bCa);
        vec2 bN2 = bRot(normal.xz, bQ), bNW = bN2.x * vec2(bCa, bSa) + bN2.y * vec2(-bSa, bCa);
        objectNormal = vec3(bNW.x, normal.y, bNW.y);
        vec3 bPos = vec3(bW.x, mix(iA.z, iA.w, position.y), bW.y);`);
      sh.vertexShader = vHead + vs.replace('#include <begin_vertex>', '#include <begin_vertex>' + vBody).replace('#include <project_vertex>', '#include <project_vertex>\n vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;' + (box ? '\n if (bCull) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);' : ''));
      sh.fragmentShader = 'precision highp sampler2DArray;\nvarying float vDesK; varying float vDesS; flat varying float vLtC; uniform vec2 uD3Bld; flat varying float vSm; flat varying float vDv; uniform vec4 uLodA; uniform vec4 uLodB; uniform sampler2D tLodRdy;\n' + DES_SCORCH_GLSL + '\nconst float FAC_LOW[8] = float[8](0.0, 1.0, 2.0, 7.0, 8.0, 9.0, 13.0, 12.0);\nconst float FAC_TALL[8] = float[8](3.0, 4.0, 5.0, 10.0, 11.0, 12.0, 0.0, 8.0);\nconst float FAC_SHOPOK[16] = float[16](1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0);\nuniform sampler2DArray tFac; uniform sampler2DArray tFacM; uniform sampler2DArray tRoof; uniform float uShade; uniform float uNight; varying vec4 vInfo; varying vec2 vLoc; varying vec3 vWp;\n' + LOD_GLSL +
        'float bHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }\n' +
        sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        // 46.53：LOD 換層：vSm = 區域等級 ＋ 4 × 層 ＋ 16 × 建築塊編號。同一個像素位置的抖動門檻，細的一層留 [k, 1)、粗的一層留 [0, k)，交叉淡入淡出；
        //   抖動每幀換位置，TAA 平均成平順的過渡。較細的層還沒建好（tLodRdy）時粗的一層不讓位
        { float fd = distance(vWp, cameraPosition), tier = mod(vSm, 4.0), lvl = mod(floor(vSm / 4.0), 4.0), chk = floor(vSm / 16.0);
          vec2 lR = tier < 0.5 ? uLodA.xy : vec2(0.0, tier < 1.5 ? uLodA.z : uLodA.w);
          float k12 = clamp((fd - lR.x + uLodB.z) / uLodB.z, 0.0, 1.0), k23 = clamp((fd - lR.y + uLodB.z) / uLodB.z, 0.0, 1.0);
          float rdy = floor(texelFetch(tLodRdy, ivec2(int(mod(chk, ${RDY_N}.0)), int(chk / ${RDY_N}.0)), 0).r * 255.0 + 0.5);
          bool r1 = mod(rdy, 2.0) > 0.5, r2 = mod(floor(rdy / 2.0), 2.0) > 0.5;
          float dth = lodDither(); bool keep;
          if (lvl < 1.5) keep = dth >= k12;
          else if (lvl < 2.5) keep = dth < (tier < 0.5 && !r1 ? 1.0 : k12) && dth >= k23;
          else {
            float kf = max(clamp((fd - uLodB.x + uLodB.y) / uLodB.y, 0.0, 1.0), smoothstep(vDv * 0.8, vDv, fd));      // LOD3 範圍邊緣、太小（約 1 個像素以下）
            keep = dth < (r2 ? k23 : (tier < 0.5 && r1 ? k12 : 1.0)) && dth >= kf;
          }
          if (!keep) discard; }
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
          // 導演 12-20 夜間熄燈：每一戶（一個開間 × 一層）有自己的熄燈門檻，還亮著的比例（uD3Bld：x 郊區、y 城市）往下掉時一戶一戶熄；機場內的建築 24 小時亮
          { float ltK = vLtC > 1.5 ? 1.0 : vLtC > 0.5 ? uD3Bld.y : uD3Bld.x;
            bLit *= ltK >= 1.0 ? 1.0 : step(bHash(vec2(bxI * 1.37 + 5.1, flI * 0.71 + 2.3) + bId * 0.113), ltK - 1e-4); }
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
    if (box) mat.customProgramCacheKey = () => 'city-box';
    return mat;
  }

  /** 46.53：建築塊的資料（區域等級位元、最高屋頂、最低底部）：第一次用到時算一次 */
  private meta = new Map<string, { tiers: number; top: number; base: number }>();
  private metaOf(key: string, list: number[]) {
    let m = this.meta.get(key); if (m) return m;
    const S = index().S; m = { tiers: 0, top: 0, base: 1e9 };
    for (const i of list) { m.tiers |= 1 << tierOf(S, i); m.top = Math.max(m.top, S.bBase[i] + S.bH[i]); m.base = Math.min(m.base, S.bBase[i] - 2); }
    this.meta.set(key, m); return m;
  }
  /** 46.53：LOD3 塊（8 km）→ 裡面有建築的建築塊 */
  private supList: Map<string, string[]> | null = null;
  private supKeys() {
    if (this.supList) return this.supList;
    const L = this.supList = new Map<string, string[]>();
    for (const key of index().chunks.keys()) { const [i, j] = key.split(',').map(Number), k = Math.floor(i / SUP) + ',' + Math.floor(j / SUP); let l = L.get(k); if (!l) L.set(k, (l = [])); l.push(key); }
    return L;
  }
  /** 鏡頭到一塊（水平 S 公尺見方、高度 y0～y1）的最近、最遠 3D 距離 */
  private static dist(i: number, j: number, S: number, y0: number, y1: number, cam: THREE.Vector3): [number, number, number] {
    const ax = Math.abs((i + 0.5) * S - cam.x), az = Math.abs((j + 0.5) * S - cam.z);
    const h = Math.hypot(Math.max(0, ax - S / 2), Math.max(0, az - S / 2));
    const dy = cam.y > y1 ? cam.y - y1 : cam.y < y0 ? y0 - cam.y : 0;
    return [Math.hypot(h, dy), Math.hypot(ax + S / 2, az + S / 2, Math.max(Math.abs(cam.y - y0), Math.abs(cam.y - y1))), h];
  }
  /** 46.53：這一塊要不要 LOD1、LOD2（m：提前量；拿掉時多加緩衝） */
  private static need(tiers: number, dmin: number, dmax: number, m: number): [boolean, boolean] {
    const n1 = (tiers & 1) !== 0 && dmin < R12[0] + m;
    let n2 = false;
    for (let t = 0; t < 3; t++) if ((tiers >> t) & 1 && dmin < R23[t] + m && dmax > R12[t] - LOD_W - m) n2 = true;
    return [n1, n2];
  }
  private setRdy(i: number, j: number, bit: number, on: boolean) {
    const a = i + RDY_O, b = j + RDY_O; if (a < 0 || b < 0 || a >= RDY_N || b >= RDY_N) return;
    const k = b * RDY_N + a, v = on ? this.rdy[k] | bit : this.rdy[k] & ~bit;
    if (v !== this.rdy[k]) { this.rdy[k] = v; this.rdyDirty = true; }
  }

  /** 每一格：建立鏡頭附近還沒建的層（同時只建一個，分幀），拿掉不需要的層；LOD3 塊依大小調整要畫的棟數 */
  update(cam: THREE.Vector3) {
    if (terrainMap() !== 'D03') { if (this.chunks.size || this.sups.size) this.clear(); return; }
    const I = index();
    const R3 = Math.min(R3_MAX, R3_MIN + R3_K * Math.max(0, cam.y));
    this.uLodB.value.x = R3;
    let best: string | null = null, bd = 1e18;
    // 近層（LOD1、LOD2）
    const ci = Math.floor(cam.x / CHUNK), cj = Math.floor(cam.z / CHUNK), R = Math.ceil((Math.max(...R23) + NEAR_M) / CHUNK) + 1;
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
      const i = ci + a, j = cj + b, key = i + ',' + j, list = I.chunks.get(key);
      if (!list) continue;
      const m = this.metaOf(key, list), [dmin, dmax] = CityBuildings.dist(i, j, CHUNK, m.base, m.top, cam);
      const [n1, n2] = CityBuildings.need(m.tiers, dmin, dmax, NEAR_M), c = this.chunks.get(key);
      for (const [lv, n] of [[1, n1], [2, n2]] as [number, boolean][]) {
        if (!n || (c && (lv === 1 ? c.l1 : c.l2))) continue;
        const id = 'n' + lv + ':' + key; if (this.building === id) continue;
        const pr = dmin * 0.5; if (pr < bd) { bd = pr; best = id; }
      }
    }
    // LOD3 塊
    const SL = this.supKeys(), si = Math.floor(cam.x / SUPW), sj = Math.floor(cam.z / SUPW), RS = Math.ceil((R3 + 2500) / SUPW) + 1;
    for (let a = -RS; a <= RS; a++) for (let b = -RS; b <= RS; b++) {
      const i = si + a, j = sj + b, key = i + ',' + j;
      if (!SL.has(key) || this.sups.has(key)) continue;
      const id = 's:' + key; if (this.building === id) continue;
      const [, , h] = CityBuildings.dist(i, j, SUPW, 0, 0, cam);
      if (h > R3 + 1000) continue;
      const pr = h + 800; if (pr < bd) { bd = pr; best = id; }
    }
    if (this.job) { if (runJob(this.job, BUILD_MS.city)) { this.job = null; this.building = ''; } }
    else if (best) { this.building = best; this.job = this.startJob(best); if (runJob(this.job, BUILD_MS.city)) { this.job = null; this.building = ''; } }
    // 拿掉不需要的層
    for (const [key, c] of this.chunks) {
      const m = this.meta.get(key)!, [dmin, dmax] = CityBuildings.dist(c.i, c.j, CHUNK, m.base, m.top, cam);
      const [k1, k2] = CityBuildings.need(m.tiers, dmin, dmax, NEAR_M + NEAR_HYS);
      if (c.l1 && !k1) { this.dropMesh(c.l1); c.l1 = null; this.setRdy(c.i, c.j, 1, false); }
      if (c.l2 && !k2) { this.dropMesh(c.l2); c.l2 = null; this.setRdy(c.i, c.j, 2, false); }
      c.far = !c.l1 && !c.l2;
      if (c.far) this.chunks.delete(key);
    }
    for (const [key, sp] of this.sups) {
      const [dmin, , h] = CityBuildings.dist(sp.i, sp.j, SUPW, 0, sp.top, cam);
      if (h > R3 + 2500) { if (sp.m) this.dropMesh(sp.m); this.sups.delete(key); continue; }
      if (!sp.m) continue;
      // 依大小的可見距離由大到小排：比這一塊最近距離還遠才看得到的那些才畫（instanceCount）
      let lo = 0, hi = sp.dv.length; while (lo < hi) { const md = (lo + hi) >> 1; if (sp.dv[md] > dmin) lo = md + 1; else hi = md; }
      (sp.m.geometry as THREE.InstancedBufferGeometry).instanceCount = lo; sp.m.visible = lo > 0;
    }
    if (this.rdyDirty) { this.rdyDirty = false; this.tRdy.needsUpdate = true; }
  }
  private startJob(id: string): BuildJob {
    const [i, j] = id.slice(id.indexOf(':') + 1).split(',').map(Number);
    return id[0] === 's' ? this.buildSup(i, j) : this.build(i, j, +id[1]);
  }
  /** 讀取時先把鏡頭附近需要的層全部建好（不要遊戲開始後才一塊一塊冒出來）；r：只建這個水平距離以內的 */
  prebuild(cam: THREE.Vector3, r = Infinity) {
    if (terrainMap() !== 'D03') return;
    if (this.job) { finishJob(this.job); this.job = null; this.building = ''; }
    const I = index(), R3 = Math.min(R3_MAX, R3_MIN + R3_K * Math.max(0, cam.y));
    this.uLodB.value.x = R3;
    for (const [key, list] of I.chunks) {
      const [i, j] = key.split(',').map(Number), m = this.metaOf(key, list), [dmin, dmax, h] = CityBuildings.dist(i, j, CHUNK, m.base, m.top, cam);
      if (h >= r) continue;
      const [n1, n2] = CityBuildings.need(m.tiers, dmin, dmax, NEAR_M), c = this.chunks.get(key);
      if (n1 && !c?.l1) finishJob(this.build(i, j, 1));
      if (n2 && !this.chunks.get(key)?.l2) finishJob(this.build(i, j, 2));
    }
    for (const key of this.supKeys().keys()) {
      if (this.sups.has(key)) continue;
      const [i, j] = key.split(',').map(Number), [, , h] = CityBuildings.dist(i, j, SUPW, 0, 0, cam);
      if (h < R3 + 1000 && h < r) finishJob(this.buildSup(i, j));
    }
    if (this.rdyDirty) { this.rdyDirty = false; this.tRdy.needsUpdate = true; }
  }
  count() { let n = 0; for (const c of this.chunks.values()) n += (c.l1?.userData.n || 0) + (c.l2?.userData.n || 0); for (const s of this.sups.values()) n += s.m ? (s.m.geometry as THREE.InstancedBufferGeometry).instanceCount : 0; return n; }
  /** 46.53：各層的塊數、棟數（測試、?ab=tri 報告用） */
  lodStats() {
    let l1 = 0, l2 = 0, n1 = 0, n2 = 0, l3 = 0, n3 = 0, n3all = 0;
    for (const c of this.chunks.values()) { if (c.l1) { l1++; n1 += c.l1.userData.n; } if (c.l2) { l2++; n2 += c.l2.userData.n; } }
    for (const s of this.sups.values()) if (s.m) { l3++; n3 += (s.m.geometry as THREE.InstancedBufferGeometry).instanceCount; n3all += s.dv.length; }
    return { l1, n1, l2, n2, l3, n3, n3all, R3: this.uLodB.value.x };
  }
  clear() {
    this.job = null; this.building = '';
    for (const c of this.chunks.values()) { if (c.l1) this.dropMesh(c.l1); if (c.l2) this.dropMesh(c.l2); }
    for (const s of this.sups.values()) if (s.m) this.dropMesh(s.m);
    this.chunks.clear(); this.sups.clear(); this.meta.clear(); this.supList = null;
    this.rdy.fill(0); this.tRdy.needsUpdate = true;
  }
  private dropMesh(m: THREE.Mesh) { m.parent?.remove(m); m.geometry.dispose(); }
  /** 正在分幀建立的那一個（第 45.26 版） */
  private job: BuildJob | null = null;
  /** 正在建的層（46.53：'n1:i,j'、'n2:i,j'、's:I,J'） */
  private building = '';
  /**
   * 建一塊的 LOD1（lvl 1）或 LOD2（lvl 2）網格。LOD1 只放等級 0 的建築，LOD2 放全部。
   *   lvl 為 true／false 時（舊介面，碰撞比對測試用）：整塊全部建築，false = 完整外形、true = LOD2 外形
   */
  private *build(ci: number, cj: number, lvl: number | boolean): BuildJob {
    const I = index(), S = I.S, key = ci + ',' + cj, list = I.chunks.get(key) || [];
    const all = typeof lvl === 'boolean', L = typeof lvl === 'boolean' ? (lvl ? 2 : 1) : lvl;
    const ids = all || L === 2 ? list : list.filter((i) => tierOf(S, i) === 0);
    let out: THREE.Mesh | null = null;
    if (ids.length) { const it = this.mesh(S, ids, L, (ci + RDY_O) + RDY_N * (cj + RDY_O), (m) => { out = m; }); for (;;) { if (it.next().done) break; yield; } }
    let c = this.chunks.get(key);
    if (!c) { c = { i: ci, j: cj, l1: null, l2: null, cx: (ci + 0.5) * CHUNK, cz: (cj + 0.5) * CHUNK, far: false }; this.chunks.set(key, c); this.metaOf(key, list); }
    const m = out as THREE.Mesh | null;
    if (L === 1) { if (c.l1) this.dropMesh(c.l1); c.l1 = m; } else { if (c.l2) this.dropMesh(c.l2); c.l2 = m; }
    if (m) { m.name = 'city-l' + L; this.group.add(m); }
    this.setRdy(ci, cj, L, true);      // 空的也算建好（這一層沒有建築：粗的一層照常讓位）
    c.far = !c.l1 && !c.l2;
    if (this.rdyDirty) { this.rdyDirty = false; this.tRdy.needsUpdate = true; }
  }
  /**
   * 46.53：LOD3 塊（4×4 個建築塊）：每棟一個長方體實例。沿最長邊擺正、包住外形的長方形，再依面積縮到和外形一樣大（L 形、斜邊不會畫得比實際大很多）；
   *   底部和 LOD1 一樣埋到四角地面以下，頂 = 屋頂高度。實例依「依大小的可見距離」由大到小排，每幀只畫看得到的前段（update）。
   */
  private *buildSup(I0: number, J0: number): BuildJob {
    const IX = index(), S = IX.S, key = I0 + ',' + J0, BS = DESTRUCT.bSlot;
    const keys = this.supKeys().get(key) || [];
    let n = 0; for (const k of keys) n += (IX.chunks.get(k) || []).length;
    const A = new Float32Array(n * 4), B = new Float32Array(n * 4), C = new Float32Array(n * 4), K = new Float32Array(n * 3), DV = new Float32Array(n);
    const col = new THREE.Color();
    let m = 0, cnt = 0, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const k of keys) {
      const [ci, cj] = k.split(',').map(Number), code = (ci + RDY_O) + RDY_N * (cj + RDY_O);
      for (const i of IX.chunks.get(k) || []) {
        if ((++cnt & 15) === 0) yield;
        const o = S.bStart[i] * 2, c = S.bCount[i], P = S.bPts;
        // 外形：方向（逆時針，和 LOD1 一樣）、面積、包圍框、最長邊
        let ar = 0, bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9;
        for (let q = 0, p = c - 1; q < c; p = q++) { const xq = P[o + q * 2], zq = P[o + q * 2 + 1]; ar += P[o + p * 2] * zq - xq * P[o + p * 2 + 1]; bx0 = Math.min(bx0, xq); bx1 = Math.max(bx1, xq); bz0 = Math.min(bz0, zq); bz1 = Math.max(bz1, zq); }
        if (LANDMARK_SKIP.some((q) => q[0] > bx0 && q[0] < bx1 && q[1] > bz0 && q[1] < bz1 && inside(S, i, q[0], q[1]))) continue;
        const cw = ar < 0;      // ShapeUtils.isClockWise 的判斷（面積 < 0）：LOD1 會反轉順序，最長邊的方向跟著反
        let ang = 0, bl = 0;
        for (let q = 0; q < c; q++) {
          const q2 = (q + 1) % c, ia = cw ? c - 1 - q : q, ib = cw ? c - 1 - q2 : q2;
          const dx = P[o + ib * 2] - P[o + ia * 2], dz = P[o + ib * 2 + 1] - P[o + ia * 2 + 1], L2 = dx * dx + dz * dz;
          if (L2 > bl) { bl = L2; ang = Math.atan2(dz, dx); }
        }
        const ca = Math.cos(ang), sa = Math.sin(ang);
        let u0 = 1e9, u1 = -1e9, w0 = 1e9, w1 = -1e9;
        for (let q = 0; q < c; q++) { const x = P[o + q * 2], z = P[o + q * 2 + 1], u = x * ca + z * sa, w = -x * sa + z * ca; u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, w); w1 = Math.max(w1, w); }
        const area = Math.abs(ar) / 2, f = Math.max(0.55, Math.min(1, Math.sqrt(area / Math.max(1, (u1 - u0) * (w1 - w0)))));
        const hu = (u1 - u0) / 2 * f, hw = (w1 - w0) / 2 * f, um = (u0 + u1) / 2, wm = (w0 + w1) / 2;
        const cx = um * ca - wm * sa, cz = um * sa + wm * ca;
        let base = S.bBase[i];
        for (const [su, sw] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const gy = d03GroundY(cx + su * hu * ca - sw * hw * sa, cz + su * hu * sa + sw * hw * ca); if (gy !== null) base = Math.min(base, gy - 1.2); }
        const top = S.bBase[i] + S.bH[i], g0 = S.bBase[i] + 1, kind = S.bKind[i], seed = S.bSeed[i], ds = BS ? BS[i] : -1;
        col.setHex(kind === 2 ? SHEDS[Math.floor(seed * 977) % SHEDS.length] : kind === 3 ? [0xc9c9c2, 0xb8bdb9, 0xd2cbbd, 0xa9b4b8][Math.floor(seed * 911) % 4] : WALLS[Math.floor(seed * 997) % WALLS.length]).convertSRGBToLinear();
        A[m * 4] = cx; A[m * 4 + 1] = cz; A[m * 4 + 2] = base; A[m * 4 + 3] = top;
        B[m * 4] = hu; B[m * 4 + 1] = hw; B[m * 4 + 2] = ang; B[m * 4 + 3] = g0;
        C[m * 4] = seed; C[m * 4 + 1] = kind + 4 * lightClass(S, i); C[m * 4 + 2] = ds >= 0 ? ds + 2 : 0; C[m * 4 + 3] = tierOf(S, i) + 4 * 3 + 16 * code;
        K[m * 3] = col.r; K[m * 3 + 1] = col.g; K[m * 3 + 2] = col.b;
        // 和著色器的 vDv 同一個公式（f32 存，比較時一致）
        DV[m] = Math.fround(Math.max(2 * Math.sqrt(Math.fround(hu) * Math.fround(hw)), Math.fround(top) - Math.fround(g0)) * SIZE_K);
        const r = Math.hypot(hu, hw); x0 = Math.min(x0, cx - r); x1 = Math.max(x1, cx + r); z0 = Math.min(z0, cz - r); z1 = Math.max(z1, cz + r); y0 = Math.min(y0, base); y1 = Math.max(y1, top);
        m++;
      }
    }
    yield;
    // 依可見距離由大到小排
    const ord = new Uint32Array(m); for (let k = 0; k < m; k++) ord[k] = k;
    ord.sort((a, b) => DV[b] - DV[a]);
    const A2 = new Float32Array(m * 4), B2 = new Float32Array(m * 4), C2 = new Float32Array(m * 4), K2 = new Float32Array(m * 3), DV2 = new Float32Array(m);
    for (let k = 0; k < m; k++) { const q = ord[k]; A2.set(A.subarray(q * 4, q * 4 + 4), k * 4); B2.set(B.subarray(q * 4, q * 4 + 4), k * 4); C2.set(C.subarray(q * 4, q * 4 + 4), k * 4); K2.set(K.subarray(q * 3, q * 3 + 3), k * 3); DV2[k] = DV[q]; }
    yield;
    let mesh: THREE.Mesh | null = null;
    if (m) {
      const g = boxGeo(A2, B2, C2, K2, m);
      g.boundingBox = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
      g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
      freeGeoAfterUpload(g);      // 上傳到顯示卡後丟掉 CPU 端的實例陣列（每塊的單位幾何很小，一起丟）
      mesh = new THREE.Mesh(g, this.boxMat); mesh.name = 'city-l3';
      mesh.receiveShadow = true; mesh.userData.n = m; mesh.matrixAutoUpdate = false;
      this.farGroup.add(mesh);
    }
    const old = this.sups.get(key); if (old?.m) this.dropMesh(old.m);
    this.sups.set(key, { m: mesh, dv: DV2, i: I0, j: J0, top: y1 > y0 ? y1 : 0 });
  }
  /** 把一群建築的外形擠出成一個網格（牆＋平屋頂）。lvl 2：外形拿掉 L2_TOL 以內的小轉折；code：建築塊編號（tLodRdy） */
  private *mesh(S: D03Struct, ids: number[], lvl: number, code: number, done: (m: THREE.Mesh) => void): BuildJob {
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
      if (lvl >= 2 && pts.length > 4) { const sp = simplifyPoly(pts, L2_TOL); if (sp !== pts) { pts.length = 0; pts.push(...sp); } }      // 46.53：LOD2：拿掉 L2_TOL 以內的小轉折（45.81 的遠景版本是 6 m）
      const small = tierOf(S, i) + 4 * lvl + 16 * code, lc2 = 2 * lightClass(S, i);      // lc2：熄燈分類，和「是不是屋頂」一起放在 aInfo.z（屋頂 + 2 × 分類）      // 46.53：aSm 改成 LOD 旗標（區域等級、層、建築塊編號；見著色器）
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
        for (const t of [0, 2, 1, 0, 3, 2]) { const v = q[t]; pos.push(v[0], v[1], v[2]); nor.push(nx, 0, nz); col.push(c.r, c.g, c.b); loc.push(v[3], v[1] - g0); inf.push(seed, kind, lc2, wallH); sm.push(small); des.push(ds >= 0 ? ds + 2 : 0, ds >= 0 ? Math.max(0, v[1] - base) : 0); }
        along += L;
      }
      // 第 45.28 版：屋頂貼圖沿最長的一邊擺正
      let ang = 0, best = 0;
      for (let k = 0; k < pts.length; k++) { const a = pts[k], b = pts[(k + 1) % pts.length], L2 = a.distanceToSquared(b); if (L2 > best) { best = L2; ang = Math.atan2(b.y - a.y, b.x - a.x); } }
      const tri = THREE.ShapeUtils.triangulateShape(pts, []);
      for (const t of tri) for (const k of [t[0], t[2], t[1]]) { pos.push(pts[k].x, top, pts[k].y); nor.push(0, 1, 0); col.push(c.r, c.g, c.b); loc.push(ang, wallH); inf.push(seed, kind, 1 + lc2, wallH); sm.push(small); des.push(ds >= 0 ? ds + 2 : 0, ds >= 0 ? top - base : 0); }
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
    done(m);
  }
}
