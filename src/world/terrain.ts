import { craterDy } from './nukeCrater';
import { flattenAirports } from './d03AirportFlat';
import { flattenReservoirs } from './d03ResFlat';
import { perfRun } from './perfLog';
import { COMMON } from '../data/common';
import { TunnelHit, tunnelAt, tunnelCeil, tunnelOnBore, tunnelOpenLen } from './tunnel';
import { UE_PORTALS, abovePortal } from './guanyinPortals';
import { outerBase72 } from './d03Outer';
import { SHIMEN_R } from './d03Shimen';
import { shimenCover } from './d03Shimen';
import { FEITSUI_R } from './d03Feitsui';
import { KEELUNG_R } from './d03Keelung';
import { HSINCHU_R } from './d03Hsinchu';
/** ⑦階段 b：四個 8 m 細部區（不重疊；各自邊上 400 m 漸變回 72 m 底圖）。翡翠在本體裡、其他三個在外圈，查法相同 */
const DETAIL_REGIONS = [FEITSUI_R, SHIMEN_R, KEELUNG_R, HSINCHU_R];
import { clamp, smooth } from '../core/math';
import { ISLAND_HM, IslandHM } from './islandData';
import islandsBin from '../../assets/terrain/islands.bin';
import { ISLAND_HM_D02 } from './islandData_d02';
import islandsBinD02 from '../../assets/terrain/islands_d02.bin';
import { ISLAND_HM_D03, D03_META } from './islandData_d03';
import islandsBinD03 from '../../assets/terrain/lazy/islands_d03.bin';
import fineBinD03 from '../../assets/terrain/lazy/d03_fine.bin';
import coverBinD03 from '../../assets/terrain/lazy/d03_cover.bin';

/** 第 45.25 版：第三關的資料檔只在用到時才讀（建置時匯出成網址；測試建置裡是直接的位元組） */
export function loadLazyBin(src: unknown): Uint8Array {
  if (src instanceof Uint8Array) return src;
  const pre = LAZY_PRE.get(String(src)); if (pre) { LAZY_PRE.delete(String(src)); return pre; }      // 46.15：背景先抓好的（用一次就放掉）
  const x = new XMLHttpRequest(); x.open('GET', String(src), false); x.overrideMimeType('text/plain; charset=x-user-defined'); x.send();
  if (x.status !== 200 && x.status !== 0) throw new Error('讀不到 ' + String(src));
  const t = x.responseText, u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i) & 255;
  return u;
}

/** 46.15：背景非同步先抓 lazy 資料檔（之後第一次 loadLazyBin 直接拿，不用同步 XHR＋逐字元轉換） */
const LAZY_PRE = new Map<string, Uint8Array>();
export async function prefetchLazyBin(src: unknown): Promise<void> {
  if (src instanceof Uint8Array || LAZY_PRE.has(String(src))) return;
  try { const r = await fetch(String(src)); if (r.ok) LAZY_PRE.set(String(src), new Uint8Array(await r.arrayBuffer())); } catch { /* 抓不到：之後照舊同步讀 */ }
}

/** 戰場與地形（純函式，模擬與繪圖共用同一份高度資料） */
export const ARENA_HALF = 50000;         // 方形作戰區的半邊長 m（100 × 100 公里）
export const ARENA_HARD = 58000;         // 超出這個範圍即判定脫離戰場
export const ARENA_RADIUS = ARENA_HALF, ARENA_HARD_RADIUS = ARENA_HARD;   // 舊名稱
/**
 * 46.00（使用者：作戰區域做兩種大小）：正式任務照舊（ARENA_HALF / ARENA_HARD）；大範圍（wide）的作戰區域涵蓋整張地圖。
 *   第三關 = 整張可見地圖（±194.4 km）；第一、二關 = 所有島嶼高度圖可能延伸到的範圍。警告線 = 地圖邊緣，脫離判定 = 再往外 10 km。
 *   46.67：wide 由 Sim.wideArea 決定（第三關：地圖預覽 B 是大範圍、淡水河口保衛戰 A 不論出擊或自由飛行都是劇本範圍；第一、二關：自由飛行）
 */
export function arenaLimits(wide: boolean): { soft: number; hard: number } {
  if (!wide) return { soft: ARENA_HALF, hard: ARENA_HARD };
  let half = ARENA_HALF;
  if (MAP === 'D03') half = 194400;      // 46.07：第三關自由飛行 = 整張可見地圖（外圈細部地形）
  else for (const isl of ISLANDS) half = Math.max(half, Math.abs(isl.x) + isl.r * ISLAND_EXTENT, Math.abs(isl.z) + isl.r * ISLAND_EXTENT);
  return { soft: half, hard: half + 10000 };
}
/** 與戰場中心的「方形距離」：max(|x|, |z|)，等於 ARENA_HALF 時在邊界上 */
export const arenaDist = (x: number, z: number) => Math.max(Math.abs(x), Math.abs(z));
export const CEILING = 15500;

export interface Island { x: number; z: number; r: number; h: number; seed: number }
/** 七座島：位置與範圍沿用原本的設定；h = 最高點（由地形資料決定）。對應的真實島嶼見 islandData.ts */
const ISLANDS_D01: Island[] = [
  { x: -6000, z: -4000, r: 9500, h: ISLAND_HM[0].peak, seed: 11 },      // El Hierro
  { x: 15000, z: 9000, r: 6200, h: ISLAND_HM[1].peak, seed: 23 },       // Faial
  { x: -21000, z: 15000, r: 7200, h: ISLAND_HM[2].peak, seed: 37 },     // La Gomera
  { x: 9000, z: -20000, r: 8200, h: ISLAND_HM[3].peak, seed: 41 },      // Fogo
  { x: -25000, z: -19000, r: 5600, h: ISLAND_HM[4].peak, seed: 53 },    // Santorini
  { x: 28000, z: -6000, r: 5200, h: ISLAND_HM[5].peak, seed: 67 },      // Tristan da Cunha
  { x: 3000, z: 27000, r: 4600, h: ISLAND_HM[6].peak, seed: 79 },       // Nevis
];

/**
 * 第 43.08 版：地圖可以換（每一關各自的地形）。ISLANDS 是「目前這張地圖」的島嶼表（同一個陣列，換地圖時換掉內容），
 * 碰撞、AI、雷達、畫面全部照它。D01 = 第一關（七座真實島嶼）；D02 = 第二關（開闊海域＋零星小島與礁岩，見 islandData_d02.ts）
 */
export const ISLANDS: Island[] = ISLANDS_D01.slice();
export type MapId = 'D01' | 'D02' | 'D03';
let MAP: MapId = 'D01';
let CUR_HM: IslandHM[] = ISLAND_HM;
let CUR_BIN: Uint8Array = islandsBin as Uint8Array;
export function terrainMap(): MapId { return MAP; }
/** 第三關：方塊索引（第 tz 列第 tx 塊 → ISLANDS 的索引，-1 = 這塊沒有陸地）、港口細格的高度、地表資料 */
let D03_TILE: Int16Array | null = null;
let D03_FINE: Float32Array | null = null;
let D03_COVER: Uint8Array | null = null;
export const D03 = D03_META;
/** 第三關港口細格（台北港＋淡水河口）的範圍：[x0, z0, x1, z1]（遊戲座標） */
export const D03_FINE_BOX = [D03_META.fine.x0, D03_META.fine.z0, D03_META.fine.x0 + (D03_META.fine.nx - 1) * D03_META.fine.step, D03_META.fine.z0 + (D03_META.fine.nz - 1) * D03_META.fine.step];
/** 第三關港口細格的原始高度（港口設施擺放用）：data[iz * nx + ix]，格點 (x0 + ix·step, z0 + iz·step) */
export function d03FineRaw(): { data: Float32Array; x0: number; z0: number; nx: number; nz: number; step: number } | null {
  if (!D03_FINE) return null;
  const F = D03_META.fine; return { data: D03_FINE, x0: F.x0, z0: F.z0, nx: F.nx, nz: F.nz, step: F.step };
}
function sampleFine(x: number, z: number): number {
  const F = D03_META.fine, fx = (x - F.x0) / F.step, fz = (z - F.z0) / F.step;
  const ix = Math.min(F.nx - 2, Math.max(0, fx | 0)), iz = Math.min(F.nz - 2, Math.max(0, fz | 0)), tx = fx - ix, tz = fz - iz, d = D03_FINE!, o = iz * F.nx + ix;
  const a = d[o], b = d[o + 1], c = d[o + F.nx], e = d[o + F.nx + 1];
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + e) * tx * tz;
}
/** 第三關每一點的地表組成（0～1）：建成區、樹林、農地、草地（其餘是裸地或水）。不是第三關時全是 0 */
export function d03Cover(x: number, z: number, out: { built: number; tree: number; crop: number; grass: number }) {
  out.built = out.tree = out.crop = out.grass = 0;
  if (MAP === 'D03' && shimenCover(x, z, out)) return out;      // 46.22：石門細部區（正射影像分類）
  if (MAP === 'D03' && FEITSUI_R.cover(x, z, out)) return out;      // 46.27：翡翠細部區
  if (MAP === 'D03' && KEELUNG_R.cover(x, z, out)) return out;      // 46.29：基隆細部區
  if (MAP === 'D03' && HSINCHU_R.cover(x, z, out)) return out;      // 46.40：新竹細部區
  if (MAP !== 'D03' || !D03_COVER || !D03_TILE) return out;
  const M = D03_META, S = M.tile * M.grid, tx = Math.floor((x + M.half) / S), tz = Math.floor((z + M.half) / S);
  if (tx < 0 || tz < 0 || tx >= M.nt || tz >= M.nt) return out;
  const i = D03_TILE[tz * M.nt + tx]; if (i < 0) return out;
  const m = CUR_HM[i], n = m.n, ix = Math.round((x - (ISLANDS[i].x - m.b)) / M.grid), iz = Math.round((z - (ISLANDS[i].z - m.b)) / M.grid);
  if (ix < 0 || iz < 0 || ix >= n || iz >= n) return out;
  const o = (m.off + iz * n + ix) * 2, c0 = D03_COVER[o], c1 = D03_COVER[o + 1];
  out.built = (c0 >> 4) / 15; out.tree = (c0 & 15) / 15; out.crop = (c1 >> 4) / 15; out.grass = (c1 & 15) / 15;
  return out;
}
export function setTerrainMap(id: MapId) {
  if (id === MAP) return;
  MAP = id; HM = null; COAST_CACHE.clear(); CONTOUR_CACHE.clear();
  ISLANDS.length = 0;
  D03_TILE = null;
  if (id === 'D02') {
    CUR_HM = ISLAND_HM_D02; CUR_BIN = islandsBinD02 as Uint8Array;
    for (const m of ISLAND_HM_D02) ISLANDS.push({ x: m.x, z: m.z, r: m.r, h: m.peak, seed: m.seed });
  } else if (id === 'D03') {
    // 第 45.25 版：第三關（淡水・八里，真實地形放大 2 倍）：整張地圖切成 14.4 km 的方塊，每塊當作一座「島」
    CUR_HM = ISLAND_HM_D03; CUR_BIN = loadLazyBin(islandsBinD03);
    const M = D03_META; D03_TILE = new Int16Array(M.nt * M.nt).fill(-1);
    ISLAND_HM_D03.forEach((m, i) => { ISLANDS.push({ x: m.x, z: m.z, r: m.r, h: m.peak, seed: m.seed }); D03_TILE![m.tz * M.nt + m.tx] = i; });
    if (!D03_FINE) {
      const raw = loadLazyBin(fineBinD03), c = new Uint8Array(raw.byteLength); c.set(raw);
      const u = new Uint16Array(c.buffer), f = new Float32Array(u.length); for (let i = 0; i < u.length; i++) f[i] = u[i] * 0.1 - 100;
      D03_FINE = f;
      const cr = loadLazyBin(coverBinD03); D03_COVER = new Uint8Array(cr.byteLength); D03_COVER.set(cr);
    }
  } else {
    CUR_HM = ISLAND_HM; CUR_BIN = islandsBin as Uint8Array;
    ISLANDS.push(...ISLANDS_D01);
  }
}

/** 島嶼在平面上可能延伸到的最大範圍（相對於 r）：高度圖涵蓋 [-r×1.75, r×1.75] 的正方形 */
export const ISLAND_EXTENT = 1.75;

/**
 * 島嶼地形（第 41.9 版）：改用真實島嶼的地形資料（AWS Terrain Tiles：SRTM、GMTED 等公開高程資料），
 * 由 tools/build_islands.py 縮放成遊戲的大小，存在 assets/terrain/islands.bin（約 55 公尺一格，單位 0.1 公尺）。
 * 原本程式產生的地形（島塊、海灣、折線雜訊刻出的溝谷）有一道道縱切的斷面與尖頭的山峰，已經不用。
 * 碰撞、AI 避地、視線遮蔽、畫面網格、雷達與結算地圖的海岸線全部用同一份高度。
 */
let HM: Float32Array[] | null = null;
/** 第 44.04 版：記憶體統計用 */
export const __terrainMem = () => HM;
function heightmaps(): Float32Array[] {
  if (HM) return HM;
  const raw = CUR_BIN;
  const copy = new Uint8Array(raw.byteLength); copy.set(raw);      // 對齊成 2 位元組，才能當 Uint16Array 讀
  const u16 = new Uint16Array(copy.buffer);
  HM = perfRun('terrain.decode', () => CUR_HM.map((m) => { const n = m.n * m.n, f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = u16[m.off + i] * 0.1 + m.z0; return f; }));
  // 46.13：第三關機場鋪面整平（d03AirportFlat.ts）：每個方塊的格點
  if (MAP === 'D03') perfRun('airports.flatten.body', () => HM!.forEach((f, i) => { const m = CUR_HM[i], isl = ISLANDS[i]; if (!m || !isl) return; const st = 2 * m.b / (m.n - 1);
    flattenAirports(isl.x - m.b, isl.z - m.b, st, m.n, m.n, (k) => f[k], (k, h) => { f[k] = h; }); }));
  // 46.18：水庫水面範圍內的地形壓到水面下（d03ResFlat.ts）
  if (MAP === 'D03') perfRun('reservoirs.flatten.body', () => HM!.forEach((f, i) => { const m = CUR_HM[i], isl = ISLANDS[i]; if (!m || !isl) return; const st = 2 * m.b / (m.n - 1);
    flattenReservoirs(isl.x - m.b, isl.z - m.b, st, m.n, m.n, (k) => f[k], (k, h) => { f[k] = h; }); }));
  return HM;
}
/** 第 i 座島的原始高度格點（含海面下），給繪圖做逐像素的海岸線（第 41.13 版）：data[iz * n + ix]，涵蓋相對島中心 [-b, b] */
export function islandHeightGrid(i: number): { data: Float32Array; n: number; b: number } | null {
  const m = CUR_HM[i]; if (!m) return null;
  return { data: heightmaps()[i], n: m.n, b: m.b };
}
export function islandHeight(isl: Island, x: number, z: number): number {
  const i = ISLANDS.indexOf(isl);
  return i < 0 ? 0 : Math.max(0, sampleIsland(i, x - isl.x, z - isl.z));
}
/** 離岸夠遠的海底深度（公尺）：高度圖範圍外一律當作這個深度 */
export const SEA_FLOOR = -60;
/**
 * 第 i 座島、相對島中心 (dx, dz) 的高度：雙線性內插。
 * 第 41.10 版：高度圖含海面下的部分（負值），海岸線是高度連續穿過 0 的位置——畫面網格的海岸線因此落在格子之間的內插位置，
 * 是平順的曲線，不再沿著網格三角形走成鋸齒。碰撞、AI 等「地表高度」一律取 0 以上（海面）。
 */
function sampleIsland(i: number, dx: number, dz: number): number {
  const m = CUR_HM[i]; if (!m) return SEA_FLOOR;
  const n = m.n, B = m.b;
  const fx = (dx + B) / (2 * B) * (n - 1), fz = (dz + B) / (2 * B) * (n - 1);
  if (fx < 0 || fz < 0 || fx >= n - 1 || fz >= n - 1) return SEA_FLOOR;
  const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, d = heightmaps()[i], o = iz * n + ix;
  const a = d[o], b = d[o + 1], c = d[o + n], e = d[o + n + 1];
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + e) * tx * tz;
}

/**
 * 畫面上的地表高度（第 41.10c 版）：陸地在畫面上比實際高度高一些（海拔 8 公尺以上一律 +14 公尺：遠看不會和海面搶深度），
 * 但貼近海岸的沙灘只比水面高 1.5 公尺、平緩地接進海裡，浪才沖得上沙灘；海面下以較陡的坡接下去。
 * 地形網格、樹都用這個高度；地面單位放在海拔 8 公尺以上，剛好是 +14 公尺（Ground.LAND_LIFT）。
 */
export function visualHeight(h: number): number {
  if (h < 0) return Math.max(-120, 1.5 + h * 1.6);
  const t = Math.min(1, h / 8), s = t * t * (3 - 2 * t);
  return h + 1.5 + 12.5 * s;
}

/**
 * ⑦階段 b：第三關全圖 72 m 底圖（含海面下）：本體 ±64.8 km 查本體方塊（islands_d03.bin），外面查外圈大塊（d03_outer.bin 第 2 版，已離線修正）。
 *   兩份都在同一套 72 m 格點上（−194,400 + 72·k），內插方法相同，所以交界上沒有落差。外圈還沒讀好或沒有資料回傳 NaN
 */
export function d03Base72(x: number, z: number): number {
  const M = D03_META, S = M.tile * M.grid, tx = Math.floor((x + M.half) / S), tz = Math.floor((z + M.half) / S);
  if (tx < 0 || tz < 0 || tx >= M.nt || tz >= M.nt) return outerBase72(x, z);
  const i = D03_TILE![tz * M.nt + tx];
  return i < 0 ? SEA_FLOOR : sampleIsland(i, x - ISLANDS[i].x, z - ISLANDS[i].z);
}
/** 世界座標 (x,z) 含海面下的高度（負值 = 海底），只給畫面網格用 */
export function terrainHeightSigned(x: number, z: number): number {
  if (D03_TILE) {
    // 第 45.25 版：第三關直接查方塊（相鄰方塊共用邊上的格點，落在哪一塊都一樣）；港口一帶用 18 m 的細格
    const fb = D03_FINE_BOX;
    if (D03_FINE && x >= fb[0] && x <= fb[2] && z >= fb[1] && z <= fb[3]) return sampleFine(x, z);
    // ⑦階段 b：一條路：全圖 72 m 底圖（本體方塊或外圈大塊，同一套格點、同樣雙線性內插）→ 8 m 細部區（邊上漸變）
    const hb = d03Base72(x, z);
    if (hb !== hb) return SEA_FLOOR;      // 外圈還沒讀好、沒有陸地的大塊：海底（細部區也等外圈讀好）
    for (const R of DETAIL_REGIONS) if (R.d.ready && R.inside(x, z)) { const w = R.weight(x, z); if (w > 0) return hb + (R.raw(x, z) - hb) * w; }
    return hb;
  }
  let h = SEA_FLOOR;
  for (let i = 0; i < ISLANDS.length; i++) {
    const isl = ISLANDS[i];
    // 第 45.25 版：方形範圍（高度圖本來就是方的；原本用圓形判斷，方形高度圖的四個角會被漏掉）
    const dx = x - isl.x, dz = z - isl.z, B = isl.r * ISLAND_EXTENT;
    if (dx > -B && dx < B && dz > -B && dz < B) { const v = sampleIsland(i, dx, dz); if (v > h) h = v; }
  }
  return h;
}

/**
 * 世界座標 (x,z) 的地表高度；海面為 0。
 * 第 41.10f 版：就是畫面上看到的地表（visualHeight）。原本碰撞、影子、AI 用的是原始高度，
 * 畫面上的陸地卻抬高了 14 公尺：飛彈要鑽進地面十幾公尺才爆炸，影子落在地表底下被蓋住看不到。現在全部用同一個高度。
 */
/** 第 41.45 版：打靶場是一片平地（島嶼不存在）。flat = true 時地表高度一律 0 */
export const TERRAIN = { flat: false };
export function terrainHeight(x: number, z: number): number {
  if (TERRAIN.flat) return 0;
  const g = Math.max(0, visualHeight(terrainHeightSigned(x, z))) + craterDy(x, z);
  return TERRAIN_EXTRA.fn ? Math.max(g, TERRAIN_EXTRA.fn(x, z)) : g;
}
/** 第 45.25 版：地表上的障礙物（第三關的建築）：碰撞、地面警告、AI 避地都把它當成地表（由 render/Buildings.ts 註冊） */
export const TERRAIN_EXTRA: { fn: ((x: number, z: number) => number) | null; fn3?: ((x: number, y: number, z: number) => number) | null; fnStatic?: ((x: number, z: number) => number) | null } = { fn: null, fn3: null, fnStatic: null };
/** 第 45.92 版：只算「完好的城市建築」屋頂的地表高度（不含港口設施、橋與高架道路、不看倒塌）。放置地圖單位用：結果不受第幾次出擊、前一局炸掉哪些樓影響 */
export function staticTopHeight(x: number, z: number): number {
  if (TERRAIN.flat) return 0;
  const g = Math.max(0, visualHeight(terrainHeightSigned(x, z))) + craterDy(x, z);
  return TERRAIN_EXTRA.fnStatic ? Math.max(g, TERRAIN_EXTRA.fnStatic(x, z)) : g;
}
/**
 * 第 45.28 版（導演：橋的碰撞要跟模型一樣）：(x, y, z) 這一點的碰撞用地表高度。和 terrainHeight 一樣，但橋（淡江大橋、關渡大橋、情人橋）
 *   照立體的形狀判斷：在橋面底下、索與索之間時不算，撞到橋墩、塔、拱、索本身才算（撞上時回傳的高度會高於 y）。
 */
/** Unreal 版觀音山隧道的碰撞（洞口照坡面斜切，露天段只有路面和護欄；C++ 在 AzrM3Geo.cpp 的 tunnelTop） */
function portalTop(t: TunnelHit, y: number, g: number): number | null {
  const al = Math.abs(t.lat);
  if (t.open || t.out > 0) {
    if (y > t.deck - 2.2 && y < t.ceil + 3.5) { if (al < t.hw - 1.5) return Math.max(g, t.deck); if (al < t.hw) return Math.max(g, t.deck + 2.4); return null; }
    return y <= t.deck - 2.2 && g < t.deck - 4 && al < t.hw && Math.abs((((t.s % 40) + 40) % 40) - 20) < 2.5 && Math.abs(al - t.hw * 0.45) < 3 ? t.deck - 2.2 : null;
  }
  const up = abovePortal(t.bore, t.s, t.len, y - t.deck);
  if (up > 0.5 && up < 4 && al < t.hw - 1 && y > t.deck - 2 && y < tunnelCeil(t) - 1.2) return t.deck;      // 剛好穿過洞口那個開口：撞地會多算 2 m，不這樣寫，從洞裡飛出來會撞到看不見的坡
  if (up > 0.5) return null;      // 洞口坡面的外面：照整理過的山坡
  if (y > t.deck - 2 && y < t.ceil + 3.5) return al < t.hw - 1 && y < tunnelCeil(t) - 1.2 ? t.deck : y + 3;
  return null;
}
const D03_ON = () => terrainMap() === 'D03';
export function terrainHeightAt(x: number, y: number, z: number): number {
  if (TERRAIN.flat) return 0;
  const g = Math.max(0, visualHeight(terrainHeightSigned(x, z))) + craterDy(x, z);
  // 45.28（導演：觀音山隧道必須挖空進得去）：隧道裡的地面是路面、頂上是拱頂；兩側的牆、洞門（洞口外 2.5 m 的混凝土牆）會撞
  if (g > 60 && D03_ON()) {
    const t = tunnelAt(x, z, true, 4.5, 2.5);
    if (t && UE_PORTALS.on && t.bore < 2) { const r = portalTop(t, y, g); if (r !== null) return r; } else
    // 46.04：露天段（沒有拱頂）：路面；兩側是擋土牆（到地面上 0.6 m，最高到拱頂高度）或 1.2 m 護欄；路面底下只有橋墩（每 40 m 一對）會撞
    if (t && t.open) {
      const al = Math.abs(t.lat);
      // 洞門（露天段那一側 2.5 m 內）：開口（拱頂以下）以外都會撞
      const [o0, o1] = tunnelOpenLen(t.bore), pd = Math.min(Math.abs(t.s - o0), Math.abs(t.len - o1 - t.s));
      if (pd < 2.5 && y > t.deck - 2 && y < t.ceil + 3.5 && (al > t.hw - 1 || y > tunnelCeil(t) - 1.2)) return y + 3;
      if (y > t.deck - 2 && y < t.ceil + 3.5) {
        if (al < t.hw - 1) return t.deck;
        if (al < t.hw + 1.2) return Math.max(Math.min(g + 0.6, t.ceil + 3), t.deck + 1.2);
      }
      if (y <= t.deck - 2 && g < t.deck - 2 && al < t.hw && Math.abs((((t.s % 40) + 40) % 40) - 20) < 2.5 && Math.abs(al - t.hw * 0.55) < 2.5) return t.deck - 2;
    } else if (t && y > t.deck - 2 && y < t.ceil + 3.5) {
      const al = Math.abs(t.lat);
      if (al < t.hw - 1) return y < tunnelCeil(t) - 1.2 ? t.deck : y + 3;
      return y + 3;      // 牆、洞門
    }
    // 45.89（隧道路面改成水平）：較低那一端洞口附近路面高出地面（最多約 40 m），路面底下到地面是混凝土箱涵（Viaducts 外殼往下延伸），也會撞
    //   洞口外 0～2 m 的洞門比外殼寬（到 hw + 4 m），也一路往下接到地面
    if (t && !(UE_PORTALS.on && t.bore < 2) && !t.open && y <= t.deck - 2 && g < t.deck - 2 && Math.abs(t.lat) < t.hw + (t.out > 0 ? 4.25 : 1)) return t.deck;
  }
  const f = TERRAIN_EXTRA.fn3 || null;
  return f ? Math.max(g, f(x, y, z)) : TERRAIN_EXTRA.fn ? Math.max(g, TERRAIN_EXTRA.fn(x, z)) : g;
}
/** 只有地形、不含建築的地表高度（擺放地面單位、樹用） */
export function groundHeight(x: number, z: number): number { return TERRAIN.flat ? 0 : Math.max(0, visualHeight(terrainHeightSigned(x, z))) + craterDy(x, z); }
/**
 * 第 45.28 版：(x, y, z) 這一點「腳下」的表面高度。terrainHeight 把建築、橋塔、斜張索當成一整根柱子，
 * 回傳的是柱子的頂端；打在建築側面、橋塔中段時，爆炸不該被搬到頂端。
 * 這一點在頂端附近（4 m 內）或更高：表面 = 頂端（打在屋頂上）；低於頂端：表面 = 地面（打在側面，爆炸留在原處）。
 */
export function surfaceBelow(x: number, y: number, z: number): number {
  const top = terrainHeightAt(x, y, z);
  return y >= top - 4 ? top : groundHeight(x, z);
}

/**
 * 第 45.24 版：雷達用的真實等高線（取代舊的放射狀輪廓——從中心往外掃描，遇到月牙形、凹口、分開的小島時，
 * 掃描線會跳到另一塊陸地，在雷達上畫出一道道直的切線）。
 * 用高度圖做 marching squares，得到高度 = level 的所有封閉線（含小島、湖），世界座標 [x0,z0,x1,z1,…]，每條線都是封閉的。
 * step = 取樣間隔（格數），tol = 簡化容許誤差（公尺）。結果依地圖與島嶼快取。
 */
const CONTOUR_CACHE = new Map<string, Float32Array[]>();
export function islandContours(i: number, level: number, step = 2, tol = 25, minArea = 40000): Float32Array[] {
  const key = MAP + ':' + i + ':' + level + ':' + step;
  const hit = CONTOUR_CACHE.get(key); if (hit) return hit;
  const m = CUR_HM[i], isl = ISLANDS[i];
  if (!m || !isl) return [];
  const d = heightmaps()[i], N = m.n;
  const W = Math.floor((N - 1) / step) + 3;            // 外圍各墊一格海，確保每條線都封閉
  const cell = (2 * m.b) / (N - 1) * step;
  const loops = gridContours(W, W, (ix, iz) => d[Math.min(N - 1, iz * step) * N + Math.min(N - 1, ix * step)], isl.x - m.b - cell, isl.z - m.b - cell, cell, level, tol, minArea);
  CONTOUR_CACHE.set(key, loops);
  return loops;
}
/** 第 45.25 版：第三關的雷達輪廓用整張地圖的格子一起算（各塊分開算的話，每一塊的邊界都會畫出一條直線） */
export function mapContours(level: number, step = 2, tol = 40, minArea = 80000): Float32Array[] {
  const key = MAP + ':map:' + level + ':' + step;
  const hit = CONTOUR_CACHE.get(key); if (hit) return hit;
  const M = D03_META, cell = M.grid * step, NN = M.nt * M.tile / step + 1, W = NN + 2;
  const loops = gridContours(W, W, (ix, iz) => terrainHeightSigned(-M.half + ix * cell, -M.half + iz * cell), -M.half - cell, -M.half - cell, cell, level, tol, minArea);
  CONTOUR_CACHE.set(key, loops);
  return loops;
}
/**
 * 高度格子上的等高線（marching squares）：get(ix, iz) 取第 ix 欄第 iz 列的高度（不含外圍那一圈：外圍自動當作低於 level）；
 * 格子 W × H（含外圍各一格），左上角 (x0, z0)、格距 cell。回傳所有封閉線（世界座標 [x0,z0,x1,z1,…]），簡化誤差 tol，面積小於 minArea 的略過
 */
function gridContours(W: number, H: number, get: (ix: number, iz: number) => number, x0: number, z0: number, cell: number, level: number, tol: number, minArea: number): Float32Array[] {
  const g = new Float32Array(W * H).fill(level - 1);
  for (let iz = 1; iz < H - 1; iz++) for (let ix = 1; ix < W - 1; ix++) g[iz * W + ix] = get(ix - 1, iz - 1);
  // 邊的編號：水平邊 h(ix,iz) = (iz*W+ix)*2，垂直邊 v(ix,iz) = (iz*W+ix)*2+1；交點依線性內插
  const pt = (e: number, out: number[]) => {
    const c = e >> 1, ix = c % W, iz = (c / W) | 0, a = g[c];
    if (e & 1) { const b = g[c + W], t = (level - a) / (b - a); out.push(x0 + ix * cell, z0 + (iz + t) * cell); }
    else { const b = g[c + 1], t = (level - a) / (b - a); out.push(x0 + (ix + t) * cell, z0 + iz * cell); }
  };
  const next = new Map<number, number>();        // 邊 → 下一條邊（陸地在前進方向的左邊，線自然會首尾相接）
  for (let iz = 0; iz < H - 1; iz++) for (let ix = 0; ix < W - 1; ix++) {
    const o = iz * W + ix;
    const a = g[o] > level ? 1 : 0, b = g[o + 1] > level ? 2 : 0, c2 = g[o + W + 1] > level ? 4 : 0, e = g[o + W] > level ? 8 : 0;
    const idx = a | b | c2 | e; if (idx === 0 || idx === 15) continue;
    const T = o * 2, R = (o + 1) * 2 + 1, B = (o + W) * 2, L = o * 2 + 1;
    const seg = (p: number, q: number) => next.set(p, q);
    switch (idx) {
      case 1: seg(L, T); break; case 2: seg(T, R); break; case 3: seg(L, R); break;
      case 4: seg(R, B); break; case 6: seg(T, B); break; case 7: seg(L, B); break;
      case 8: seg(B, L); break; case 9: seg(B, T); break; case 11: seg(B, R); break;
      case 12: seg(R, L); break; case 13: seg(R, T); break; case 14: seg(T, L); break;
      case 5: { const ctr = (g[o] + g[o + 1] + g[o + W] + g[o + W + 1]) / 4 > level; if (ctr) { seg(L, B); seg(R, T); } else { seg(L, T); seg(R, B); } break; }
      case 10: { const ctr = (g[o] + g[o + 1] + g[o + W] + g[o + W + 1]) / 4 > level; if (ctr) { seg(T, L); seg(B, R); } else { seg(T, R); seg(B, L); } break; }
    }
  }
  const loops: Float32Array[] = [];
  const used = new Set<number>();
  for (const start of next.keys()) {
    if (used.has(start)) continue;
    const pts: number[] = []; let e = start, guard = 0;
    while (!used.has(e) && guard++ < 1e7) { used.add(e); pt(e, pts); const nx = next.get(e); if (nx === undefined) break; e = nx; }
    if (pts.length < 8) continue;                     // 少於 4 點：雷達上看不到，略過
    let area = 0; for (let k = 0, n2 = pts.length; k < n2; k += 2) { const k2 = (k + 2) % n2; area += pts[k] * pts[k2 + 1] - pts[k2] * pts[k + 1]; }
    if (Math.abs(area) * 0.5 < minArea) continue;     // 沿岸零碎的礁點、小水窪：雷達上只會是雜點
    loops.push(simplifyLoop(pts, tol));
  }
  return loops;
}
/** 雷達用：每座島的海岸線（高度 0）與一條內圈等高線（最高點 45%）。地圖換好後先算好（第一關約 50 ms），避免戰鬥中第一次切雷達時卡一下 */
export const radarContourLevel = (isl: Island) => Math.round(isl.h * 0.45);
export function warmIslandContours() {
  if (MAP === 'D03') { mapContours(0); mapContours(D03_RADAR_LEVEL); return; }
  for (let i = 0; i < ISLANDS.length; i++) { islandContours(i, 0); islandContours(i, radarContourLevel(ISLANDS[i])); }
}
/** 第三關雷達的內圈等高線高度（畫面上的公尺）【提案】 */
export const D03_RADAR_LEVEL = 400;
/** 封閉折線的 Douglas–Peucker 簡化（容許誤差 tol 公尺） */
function simplifyLoop(p: number[], tol: number): Float32Array {
  const n = p.length / 2; if (n < 8) return Float32Array.from(p);
  const keep = new Uint8Array(n); keep[0] = 1; keep[n >> 1] = 1;
  const t2 = tol * tol;
  const dp = (a: number, b: number) => {
    const stack = [a, b];
    while (stack.length) {
      const j = stack.pop()!, i = stack.pop()!;
      if (j - i < 2) continue;
      const ax = p[i * 2], az = p[i * 2 + 1], bx = p[(j % n) * 2], bz = p[(j % n) * 2 + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
      let best = -1, bd = t2;
      for (let k = i + 1; k < j; k++) {
        const px = p[k * 2] - ax, pz = p[k * 2 + 1] - az, cr = px * dz - pz * dx, dd = (cr * cr) / L2;
        if (dd > bd) { bd = dd; best = k; }
      }
      if (best >= 0) { keep[best] = 1; stack.push(i, best, best, j); }
    }
  };
  dp(0, n >> 1); dp(n >> 1, n);
  const out: number[] = [];
  for (let k = 0; k < n; k++) if (keep[k]) out.push(p[k * 2], p[k * 2 + 1]);
  return Float32Array.from(out);
}

const COAST_CACHE = new Map<number, Float32Array>();
/** 島嶼海岸線的近似輪廓（由中心向外每 5 度取一點，供雷達與淺水繪製）。回傳 [x0, z0, x1, z1, …] 世界座標 */
export function islandCoast(isl: Island): Float32Array {
  let c = COAST_CACHE.get(isl.seed);
  if (c) return c;
  const N = 72; c = new Float32Array(N * 2);
  // 以陸地的重心為中心，輪廓比較貼近實際形狀
  let cx = 0, cz = 0, cn = 0; const B = isl.r * ISLAND_EXTENT;
  for (let a = -B; a <= B; a += B / 14) for (let b = -B; b <= B; b += B / 14) if (islandHeight(isl, isl.x + a, isl.z + b) > 0) { cx += a; cz += b; cn++; }
  cx = isl.x + (cn ? cx / cn : 0); cz = isl.z + (cn ? cz / cn : 0);
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    let r = B * 1.6;
    for (; r > 60; r -= 120) if (islandHeight(isl, cx + ca * r, cz + sa * r) > 0) break;
    c[i * 2] = cx + ca * (r + 60); c[i * 2 + 1] = cz + sa * (r + 60);
  }
  COAST_CACHE.set(isl.seed, c);
  return c;
}

/** 兩點之間的視線是否被地形擋住（沿線取樣） */
export function lineOfSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  const d = Math.hypot(bx - ax, by - ay, bz - az);
  const n = Math.max(4, Math.min(18, Math.round(d / 350)));
  for (let i = 1; i < n; i++) {
    const t = i / n, y = ay + (by - ay) * t;
    if (y > 3200) continue;                       // 高於最高山峰，不可能被擋
    if (terrainHeight(ax + (bx - ax) * t, az + (bz - az) * t) > y) return false;
  }
  return true;
}

/**
 * PULL UP 警告（第 41 版）：
 *   1. 離地高度低於 COMMON.pullUpAlt（預設 150 ft）；或
 *   2. 照目前的速度與方向，2 秒內會撞上地表或海面（沿途每 0.25 秒取一點檢查，山脊擋在半路也算）。
 */
export function groundDanger(p: { x: number; y: number; z: number }, v: { x: number; y: number; z: number }): boolean {
  // 45.28：用立體的碰撞面（隧道裡、橋下不算地面）
  const tn = MAP === 'D03' ? tunnelAt(p.x, p.z, true, 0, 2.5) : null, inT = !!tn && !tn.open && p.y < tn.ceil + 3;
  if (!inT && p.y - terrainHeightAt(p.x, p.y, p.z) < COMMON.pullUpAlt) return true;      // 隧道裡：只看前方會不會撞
  // 45.64（實機：隧道裡一直響 PULL UP）：隧道裡照直線往前推 2 秒會穿出彎道的牆、算成撞山。改成沿著這一管看 1 秒內會不會掉到路面
  if (inT) {
    for (let t = 0.25; t <= 1.001; t += 0.25) {
      const x = p.x + v.x * t, z = p.z + v.z * t, y = p.y + v.y * t, q = tunnelOnBore(x, z, tn!.bore);
      if (q && q.out <= 0) { if (y < q.deck + 1.5) return true; } else if (y - terrainHeightAt(x, y, z) < 1.5) return true;
    }
    return false;
  }
  const clr = 4;
  for (let t = 0.25; t <= 2.001; t += 0.25) { const y = p.y + v.y * t; if (y - terrainHeightAt(p.x + v.x * t, y, p.z + v.z * t) < clr) return true; }
  return false;
}
