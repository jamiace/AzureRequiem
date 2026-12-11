import { SHIMEN_ST } from './d03ShimenStructs';
import { D03_DAMS, D03_RES } from './d03Reservoirs';
import { SHIMEN_R } from './d03Shimen';
import { FEITSUI_R } from './d03Feitsui';
import { KEELUNG_R } from './d03Keelung';
import { HSINCHU_R } from './d03Hsinchu';
import { WATER_SKIP } from './d03WaterSkip';

/**
 * 46.60（導演：石門水庫的洩洪道那邊有房屋在正中央）：建築不能蓋在水庫構造物與水面上（同 46.21 跑道：整個外形取樣，不只看中心）。
 *   構造物（DAM_ZONES，範圍照 tools/d03_shimen/shape.py、Reservoirs03 畫的大小）：外形任一樣點落進去就不放。
 *     壩頂道路上的建築（真的壩頂管理房）若底部在壩頂高度 ±CREST_TOL 內可以留；石門目前沒有這種建築（清查結果見 _review/dam_buildings）。
 *   水面：水庫（D03_RES 多邊形，靜態資料）在這裡依外形算水面比例；本體／外圈內陸水、細部區河道要等非同步資料，改在產生時算好清單（d03WaterSkip.ts，
 *     test/damwater-audit.ts GEN=1 產生），讀取順序不影響結果。
 *   水面比例 ≥ WATER_FRAC 才排除：只碰到岸邊的河岸、湖岸建築保留（樣點離岸 WATER_INSET m 以上才算水）。
 */
export const WATER_FRAC = 0.3, WATER_INSET = 3, CREST_TOL = 6;
/** 46.60（coordinator：水面資料可能畫太寬，等導演確認）：水面類（構造物不算）裡高度 ≥ PEND_H m 或面積 ≥ PEND_A m² 的，以及這幾群（大直、新莊頭前、基隆市區）先照放，
 *  清單見 _review/dam_buildings/kept_pending.csv */
export const PEND_H = 20, PEND_A = 600;
export const PEND_BOX: [string, number, number, number, number][] = [['大直', 25000, 22600, 25600, 23100], ['新莊頭前', 6400, 20400, 7700, 24500], ['基隆市區', 64800, 2048, 79136, 20480]];
export function waterPending(cx: number, cz: number, h: number, area: number): string {
  for (const [nm, a, b, c, d] of PEND_BOX) if (cx > a && cx < c && cz > b && cz < d) return nm;
  return h >= PEND_H || area >= PEND_A ? '高度／面積' : '';
}
type Zone = { name: string; bb: number[]; test: (x: number, z: number) => boolean };
function poly(P: number[][]): (x: number, z: number) => boolean {
  return (x, z) => { let ins = false; for (let a = 0, b = P.length - 1; a < P.length; b = a++) { const [xa, za] = P[a], [xb, zb] = P[b]; if ((za > z) !== (zb > z) && x < xa + (z - za) / (zb - za) * (xb - xa)) ins = !ins; } return ins; };
}
/** 點到折線的距離（caps：兩端是否往外延伸半寬） */
function lineDist(P: number[][], x: number, z: number, caps: boolean): number {
  let best = Infinity;
  for (let k = 0; k + 1 < P.length; k++) {
    const [ax, az] = P[k], [bx, bz] = P[k + 1], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    let t = ((x - ax) * dx + (z - az) * dz) / l2;
    if (!caps && ((k === 0 && t < 0) || (k === P.length - 2 && t > 1))) continue;
    t = Math.max(0, Math.min(1, t));
    best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z));
  }
  return best;
}
/** 往外長 g 公尺（凸多邊形近似：每個頂點沿到中心的反方向推） */
function grow(P: number[][], g: number): number[][] {
  const cx = P.reduce((s, p) => s + p[0], 0) / P.length, cz = P.reduce((s, p) => s + p[1], 0) / P.length;
  return P.map(([x, z]) => { const l = Math.hypot(x - cx, z - cz) || 1; return [x + (x - cx) / l * g, z + (z - cz) / l * g]; });
}
function bbOf(P: number[][], m: number) { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const [x, z] of P) { a = Math.min(a, x); c = Math.max(c, x); b = Math.min(b, z); d = Math.max(d, z); } return [a - m, b - m, c + m, d + m]; }
const sp = SHIMEN_ST.spill, W8 = SHIMEN_ST.weir;
/** 石門溢洪道：洩槽（左右導牆之間，外加牆厚 4 m）＋閘門上游引水渠（shape.py appr） */
const SPILL = grow([...sp.wallL, ...sp.wallR.slice().reverse()], 4);
const APPR = [[-33165.2, 81644.7], [-32959.8, 81644.7], [-32935.0, 81739.0], [-33183.6, 81739.0]];
/** 石門溢洪道北端的靜水池（shape.py basin，c1 像素換成遊戲座標） */
const BASIN = [[-33172.8, 81257.6], [-33051.7, 81257.6], [-32999.8, 81188.3], [-33043.1, 81151.4], [-33194.4, 81155.7], [-33221.4, 81207.8]];
/** 後池堰：上游緣 a→b、往下游 w（shape.py corners），外加 4 m */
const WEIR = grow([W8.a, W8.b, [W8.b[0] + W8.n[0] * W8.w, W8.b[1] + W8.n[1] * W8.w], [W8.a[0] + W8.n[0] * W8.w, W8.a[1] + W8.n[1] * W8.w]], 4);
const CREST = SHIMEN_ST.crest;
/** 石門土石壩：壩頂線兩側 14 m 平整＋70 m 漸變（shape.py），只算堆石壩段（x ≤ damEndX；再往東是山腳和溢洪道的路） */
const DAM_R = 84, CREST_R = 24;
const fd = D03_DAMS.find((d) => d.name === 'feitsui')!, fw = D03_DAMS.find((d) => d.name === 'feitsui2')!;
const pairs = (a: number[]) => { const o: number[][] = []; for (let k = 0; k + 1 < a.length; k += 2) o.push([a[k], a[k + 1]]); return o; };
const FD = pairs(fd.pts), FW = pairs(fw.pts);
/** 翡翠拱壩：頂厚 7 m、往下每 1 m 加 0.22 m（Reservoirs03），壩高約 200 m → 底厚約 50 m；壩頂線兩側 55 m（不含兩端往外） */
const FD_R = 55, FW_R = 18;
export const DAM_ZONES: Zone[] = [
  { name: '石門溢洪道', bb: bbOf([...SPILL, ...APPR], 0), test: (x, z) => poly(SPILL)(x, z) || poly(APPR)(x, z) },
  { name: '石門靜水池', bb: bbOf(BASIN, 0), test: poly(BASIN) },
  { name: '石門後池堰', bb: bbOf(WEIR, 0), test: poly(WEIR) },
  { name: '石門壩頂', bb: bbOf(CREST, CREST_R), test: (x, z) => lineDist(CREST, x, z, false) < CREST_R },
  { name: '石門壩體', bb: bbOf(CREST, DAM_R), test: (x, z) => x <= SHIMEN_ST.damEndX && lineDist(CREST, x, z, false) < DAM_R },
  { name: '翡翠大壩（含壩頂溢洪道）', bb: bbOf(FD, FD_R), test: (x, z) => lineDist(FD, x, z, false) < FD_R },
  { name: '翡翠拱形堰（落水池）', bb: bbOf(FW, FW_R), test: (x, z) => lineDist(FW, x, z, false) < FW_R },
];
for (const zn of DAM_ZONES) { const t = zn.test; zn.test = (x, z) => x >= zn.bb[0] && x <= zn.bb[2] && z >= zn.bb[1] && z <= zn.bb[3] && t(x, z); }
/** (x, z) 落在哪個構造物（第一個符合的名字；都不是回傳 ''） */
export function damZoneAt(x: number, z: number): string {
  for (const zn of DAM_ZONES) if (zn.test(x, z)) return zn.name;
  return '';
}
/** 細部區（石門、翡翠、基隆、新竹）的河道水面：水面高於地面（水面層含岸邊外擴兩格，只看水面層會把岸上算進去） */
const DETAIL = [SHIMEN_R, FEITSUI_R, KEELUNG_R, HSINCHU_R];
export function detailWaterAt(x: number, z: number): boolean {
  for (const R of DETAIL) {
    const d = R.d; if (!d.ready || !d.wat || !R.inside(x, z)) continue;
    const i = Math.round((x - R.x0) / d.step), j = Math.round((z - R.z0) / d.step);
    if (i < 0 || j < 0 || i >= d.nx || j >= d.nz) continue;
    const w = d.wat[j * d.nx + i]; if (w !== w) continue;
    return R.raw(x, z) < w - 0.5;
  }
  return false;
}
/** 外形取樣：頂點、每 2 m 沿邊、中心，以及內部格點（格距 2 m，大建築放寬到最多約 400 點） */
export function footprintSamples(P: ArrayLike<number>, o: number, c: number, fn: (x: number, z: number) => void) {
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9, cx = 0, cz = 0;
  for (let k = 0; k < c; k++) {
    const ax = P[o + k * 2], az = P[o + k * 2 + 1], j = (k + 1) % c, bx = P[o + j * 2], bz = P[o + j * 2 + 1];
    x0 = Math.min(x0, ax); x1 = Math.max(x1, ax); z0 = Math.min(z0, az); z1 = Math.max(z1, az); cx += ax; cz += az;
    const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2));
    for (let q = 0; q < m; q++) fn(ax + (bx - ax) * q / m, az + (bz - az) * q / m);
  }
  fn(cx / c, cz / c);
  const g = Math.max(2, Math.sqrt((x1 - x0) * (z1 - z0) / 400));
  for (let z = z0 + g / 2; z < z1; z += g) {
    const xs: number[] = [];
    for (let k = 0, j = c - 1; k < c; j = k++) { const za = P[o + k * 2 + 1], zb = P[o + j * 2 + 1]; if ((za > z) !== (zb > z)) xs.push(P[o + k * 2] + (z - za) / (zb - za) * (P[o + j * 2] - P[o + k * 2])); }
    xs.sort((a, b) => a - b);
    for (let q = 0; q + 1 < xs.length; q += 2) for (let x = x0 + g / 2; x < xs[q + 1]; x += g) if (x > xs[q]) fn(x, z);
  }
}
/** 產生時算好的內陸水清單（中心座標 ×10 取整）：查表 */
let WS: Set<number> | null = null;
export const wsKey = (cx: number, cz: number) => Math.round(cx * 10) * 4000000 + Math.round(cz * 10);
/** 這棟建築要不要因為水庫構造物／水面不放：回傳原因（'' ＝ 照放）。base：底部畫面高度 */
export function buildingWaterSkip(P: ArrayLike<number>, o: number, c: number, base: number, h: number): string {
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9, cx = 0, cz = 0;
  for (let k = 0; k < c; k++) { const x = P[o + k * 2], z = P[o + k * 2 + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); cx += x; cz += z; }
  cx /= c; cz /= c;
  if (!WS) { WS = new Set(); for (let k = 0; k + 1 < WATER_SKIP.length; k += 2) WS.add(wsKey(WATER_SKIP[k], WATER_SKIP[k + 1])); }
  if (WS.has(wsKey(cx, cz))) return '內陸水';
  // 構造物＋水庫水面：先比外框
  const nearZ = DAM_ZONES.some((zn) => x1 >= zn.bb[0] && x0 <= zn.bb[2] && z1 >= zn.bb[1] && z0 <= zn.bb[3]);
  let nearR = false;
  if (RES_BB.some((b) => x1 >= b[0] && x0 <= b[2] && z1 >= b[1] && z0 <= b[3])) {
    inResMask(0, 0);      // 建好遮罩與粗格子
    for (let a = Math.floor(x0 / RC); a <= Math.floor(x1 / RC) && !nearR; a++) for (let b = Math.floor(z0 / RC); b <= Math.floor(z1 / RC) && !nearR; b++) nearR = RCO!.has(a * 65536 + b);
  }
  if (!nearZ && !nearR) return '';
  let hit = '', crestOnly = true, tot = 0, wat = 0;
  footprintSamples(P, o, c, (x, z) => {
    tot++;
    if (nearR && inResMask(x, z)) wat++;
    if (nearZ) { const zn = damZoneAt(x, z); if (zn) { if (!hit || hit === '石門壩頂') hit = zn; if (zn !== '石門壩頂') crestOnly = false; } }
  });
  // 只壓到壩頂道路、底部在壩頂高度上的（壩頂管理房）可以留
  if (hit && !(crestOnly && Math.abs(base - (SHIMEN_ST.crestEl + 14)) <= CREST_TOL)) return hit;
  if (wat / tot >= WATER_FRAC) {
    let a = 0; for (let k = 0, j = c - 1; k < c; j = k++) a += P[o + j * 2] * P[o + k * 2 + 1] - P[o + k * 2] * P[o + j * 2 + 1];
    if (!waterPending(cx, cz, h, Math.abs(a) / 2)) return '水庫水面';
  }
  return '';
}
const RES_BB = D03_RES.map((R) => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (let k = 0; k < R.p.length; k += 2) { a = Math.min(a, R.p[k]); c = Math.max(c, R.p[k]); b = Math.min(b, R.p[k + 1]); d = Math.max(d, R.p[k + 1]); } return [a, b, c, d]; });
/** 水庫水面的 4 m 格遮罩（每個水庫一張位元圖，第一次用到時掃描線填；格子中心在水面內＝1）：逐點查多邊形太慢（石門、翡翠各上萬個頂點） */
const RG = 4, RC = 64;
/** 有水庫水面的 64 m 粗格子：外框碰到粗格子的建築才逐點取樣 */
let RCO: Set<number> | null = null;
let RM: { x0: number; z0: number; nx: number; nz: number; bits: Uint8Array }[] | null = null;
export function inResMask(x: number, z: number): boolean {
  if (!RM) RM = D03_RES.map((R, r) => {
    const [a, b, c, d] = RES_BB[r], x0 = Math.floor(a / RG) * RG, z0 = Math.floor(b / RG) * RG, nx = Math.ceil((c - x0) / RG) + 1, nz = Math.ceil((d - z0) / RG) + 1;
    // 每條邊只算它跨過的那幾列（逐列掃全部邊太慢：翡翠約 1 萬個頂點 × 3,000 列）
    const bits = new Uint8Array(Math.ceil(nx * nz / 8)), rows: number[][] = Array.from({ length: nz }, () => []);
    for (const P of [R.p, ...R.holes]) { const n = P.length / 2; for (let p = 0, q = n - 1; p < n; q = p++) {
      const xa = P[p * 2], za = P[p * 2 + 1], xb = P[q * 2], zb = P[q * 2 + 1];
      for (let j = Math.max(0, Math.ceil((Math.min(za, zb) - z0) / RG - 0.5)); j <= Math.min(nz - 1, Math.floor((Math.max(za, zb) - z0) / RG - 0.5)); j++) {
        const zc = z0 + (j + 0.5) * RG; if ((za > zc) !== (zb > zc)) rows[j].push(xa + (zc - za) / (zb - za) * (xb - xa)); } } }
    for (let j = 0; j < nz; j++) {
      const xs = rows[j].sort((u, v) => u - v);
      for (let q = 0; q + 1 < xs.length; q += 2) for (let i = Math.max(0, Math.ceil((xs[q] - x0) / RG - 0.5)); i <= Math.min(nx - 1, Math.floor((xs[q + 1] - x0) / RG - 0.5)); i++) { const k = j * nx + i; bits[k >> 3] |= 1 << (k & 7); }
    }
    return { x0, z0, nx, nz, bits };
  });
  if (!RCO) { RCO = new Set(); for (const m of RM) for (let b = 0; b < m.bits.length; b++) { if (!m.bits[b]) continue; for (let t = 0; t < 8; t++) if (m.bits[b] & (1 << t)) { const k = b * 8 + t, i = k % m.nx, j = (k - i) / m.nx; RCO.add(Math.floor((m.x0 + i * RG) / RC) * 65536 + Math.floor((m.z0 + j * RG) / RC)); } } }
  for (const m of RM) {
    const i = Math.floor((x - m.x0) / RG), j = Math.floor((z - m.z0) / RG);
    if (i < 0 || j < 0 || i >= m.nx || j >= m.nz) continue;
    const k = j * m.nx + i; if (m.bits[k >> 3] & (1 << (k & 7))) return true;
  }
  return false;
}
