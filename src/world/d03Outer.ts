import outerBin from '../../assets/terrain/lazy/d03_outer.bin';
import { flattenAirports } from './d03AirportFlat';
import { flattenReservoirs } from './d03ResFlat';
import { perfRun } from './perfLog';
import { loadOuterCoast, OCOAST, outerCoastDist } from './d03OuterCoast';
import { loadOuterWater, OWAT, OWAT_HALF, outerInlandDist, owatAt } from './d03OuterWater';
import { loadPortLight } from './d03PortLight';
import { PORT_FLAT } from './d03Ports';
import { loadShimen, SHIMEN, inShimen } from './d03Shimen';
import { FEITSUI_R } from './d03Feitsui';
import { KEELUNG_R } from './d03Keelung';
import { HSINCHU_R } from './d03Hsinchu';
import { mainPressOuter } from './d03MainProfile';

/**
 * 46.07（導演：整張地圖都要做成細部）：第三關「外圈」的細部地形（本體 ±64.8 km 之外、到整張可見地圖的邊 ±194.4 km）。
 *   tools/d03_outer/outer_dem.py → outer_pack.py：AWS Terrain Tiles（terrarium z12）、遊戲 72 m 一格（和本體同格距、同投影、高度同樣 ×2），
 *   43.2 km 的大塊（9 × 9 塊，中間 3 × 3 是本體），只存有陸地的大塊（25 塊）。每塊 601 × 601 個 int16（遊戲高度 × 2）。
 *   碰撞、地面警告、AI 避地照這份高度（terrain.ts 的 terrainHeightSigned）；畫面由 render/OuterTerrain.ts 分塊、依距離換精細度。
 *   讀取是非同步的（gzip 約 9 MB）：讀好之前外圈當作海底（和以前一樣）。
 */
export const OUTER_HALF = 194400, OUTER_SB = 43200, OUTER_GRID = 72, OUTER_N = 601, OUTER_NSB = 9;
export const OUTER = { ready: false, sb: new Map<number, Int16Array>(), keys: [] as number[], spikes: 0 };
/**
 * ⑦階段 b：d03_outer.bin 第 2 版（檔頭 'AZO2'）＝下面那些讀檔後的修正已經離線做好（tools/d03_zone/bake_outer.ts 跑同一份程式碼產生），
 *   讀到第 2 版就不再做（省掉載入時的運算，全圖只有一份處理好的高度）。第 1 版（'AZO1'）照舊在這裡修正。
 */
export const OUTER_BAKED = { v: 0 };
/** 47.18：外圈讀取的進度（開機預熱等待時的進度條）：已完成的項目數／總數 */
export const OUTER_LOAD = { done: 0, total: 7 };
/** 大塊 (i, j) 的鍵：j × 9 + i */
export const outerKey = (i: number, j: number) => j * OUTER_NSB + i;
let loading: Promise<void> | null = null;
/** src：工具用（tools/d03_zone/bake_outer.ts 傳入第 1 版原始檔）；遊戲不帶參數 */
export function loadD03Outer(srcOverride?: Uint8Array): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const step = <T>(p: Promise<T>) => { void p.then(() => { OUTER_LOAD.done++; }, () => { OUTER_LOAD.done++; }); return p; };
    const shP = step(loadShimen());      // 46.22：石門細部區（和外圈一起讀）
    const ftP = step(FEITSUI_R.load());      // 46.27：翡翠細部區（本體裡，也和外圈一起讀）
    const klP = step(KEELUNG_R.load());      // 46.29：基隆細部區
    const hcP = step(HSINCHU_R.load());      // 46.40：新竹細部區
    const src = (srcOverride ?? outerBin) as unknown;
    if (typeof DecompressionStream !== 'function') return;
    const st = src instanceof Uint8Array ? new Blob([src]).stream() : (await fetch(String(src))).body;
    if (!st) return;
    const b = await new Response(st.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); OUTER_LOAD.done++;
    const h = new Int32Array(b, 0, 2);
    if (h[0] !== 0x314f5a41 && h[0] !== 0x324f5a41) throw new Error('d03_outer 格式不符');
    const baked = h[0] === 0x324f5a41; OUTER_BAKED.v = baked ? 2 : 1;
    const n = h[1], ij = new Int32Array(b, 8, n * 2);
    let o = 8 + n * 8;
    for (let k = 0; k < n; k++) {
      const key = outerKey(ij[k * 2], ij[k * 2 + 1]);
      OUTER.sb.set(key, new Int16Array(b, o, OUTER_N * OUTER_N)); OUTER.keys.push(key);
      o += OUTER_N * OUTER_N * 2;
    }
    // 46.18b（ROG：石門水庫旁山坡上一根深藍色的尖錐）：Terrarium 高程的孤立尖刺／短脊（比四個方向對邊的較低者都高 80 m 以上（遊戲高度；全圖約 380 點））壓到那個高度；
    //   真實的稜線沿稜方向兩側都高，不會被壓（對邊較低者夠高）。兩趟（短脊要兩趟）
    if (!baked) perfRun('outer.despike', () => { let n = 0; const N = OUTER_N, T = 160;      // Int16 存的是 2 × 高度
      for (let pass = 0; pass < 2; pass++) for (const key of OUTER.keys) { const d = OUTER.sb.get(key)!;
        for (let z = 1; z < N - 1; z++) for (let x = 1; x < N - 1; x++) { const k = z * N + x, h = d[k];
          if (h - d[k - 1] <= T && h - d[k + 1] <= T) continue;      // 東西兩側都不比它低 T 以上：不可能是尖刺（快速跳過）
          const c = Math.max(Math.min(d[k - 1], d[k + 1]), Math.min(d[k - N], d[k + N]), Math.min(d[k - N - 1], d[k + N + 1]), Math.min(d[k - N + 1], d[k + N - 1]));
          if (h - c > T) { d[k] = c; n++; } } }
      OUTER.spikes = n; });
    // 46.13：外圈的機場（新竹基地等）鋪面整平
    if (!baked) perfRun('airports.flatten.outer', () => { for (const key of OUTER.keys) { const i = key % OUTER_NSB, j = (key - i) / OUTER_NSB, d = OUTER.sb.get(key)!;
      flattenAirports(-OUTER_HALF + i * OUTER_SB, -OUTER_HALF + j * OUTER_SB, OUTER_GRID, OUTER_N, OUTER_N, (k) => d[k] * 0.5, (k, h) => { d[k] = Math.round(h * 2); }); } });
    // 46.18：水庫（石門）水面範圍內的地形壓到水面下
    if (!baked) perfRun('reservoirs.flatten.outer', () => { for (const key of OUTER.keys) { const i = key % OUTER_NSB, j = (key - i) / OUTER_NSB, d = OUTER.sb.get(key)!;
      flattenReservoirs(-OUTER_HALF + i * OUTER_SB, -OUTER_HALF + j * OUTER_SB, OUTER_GRID, OUTER_N, OUTER_N, (k) => d[k] * 0.5, (k, h) => { d[k] = Math.floor(h * 2); }); } });
    // 46.19（ROG：基隆港池整片是陸地、蘇澳／南寮／烏石的海岸是 72 m 方格鋸齒）：依真實海岸線（d03OuterCoast）挖海、墊岸：
    //   岸線 110 m 內（含海側；72 m 格子對角 102 m）的格點墊到海面上 1 m 以上，岸上的地面三角形就不會沉到海面下；
    //   離岸 110 m 以外的海側格點壓到 -8 m。岸線本身由 OuterTerrain 逐像素切（海側 discard），垂直面由岸壁補。
    await Promise.all([step(loadOuterCoast()), loadPortLight(), step(loadOuterWater())]);      // 46.28：港口光圈一起讀；46.44：外圈內陸水
    if (!baked && OCOAST.ready) perfRun('outer.coast', () => { const N = OUTER_N;
      for (const key of OUTER.keys) { const i = key % OUTER_NSB, j = (key - i) / OUTER_NSB, d = OUTER.sb.get(key)!, x0 = -OUTER_HALF + i * OUTER_SB, z0 = -OUTER_HALF + j * OUTER_SB;
        for (let gz = 0; gz < N; gz++) for (let gx = 0; gx < N; gx++) { const k = gz * N + gx, h = d[k];
          const c = outerCoastDist(x0 + gx * OUTER_GRID, z0 + gz * OUTER_GRID);
          if (c !== c || (c === 999 && h >= 2)) continue;
          if (c >= -110) { if (h < 2) d[k] = 2; }
          else if (h > -16) d[k] = -16; } } });
    // 46.44（鯉魚潭四周一圈幾十公尺高的護岸）：72 m 格點的地形在山谷水庫、寬河道裡是一片斜坡，水面範圍裡的格點比水位高很多，
    //   切開後岸壁很高。內陸水（d03OuterWater）水面裡的格點壓到水面下 1.5 m（畫面高度；只往下壓，水位 0 的不動），岸邊的地面三角形跟著斜下去
    if (!baked && OWAT.ready && OWAT.K) perfRun('outer.inland', () => { const N = OUTER_N;
      const visualHeight = (h: number) => { if (h < 0) return Math.max(-120, 1.5 + h * 1.6); const t = Math.min(1, h / 8), q = t * t * (3 - 2 * t); return h + 1.5 + 12.5 * q; };      // 同 terrain.ts（避免循環 import）
      const inv = (v: number) => { if (v < 1.5) return (v - 1.5) / 1.6; let lo = 0, hi = v; for (let it = 0; it < 30; it++) { const m = (lo + hi) / 2; if (visualHeight(m) < v) lo = m; else hi = m; } return lo; };
      for (const key of OUTER.keys) { const i = key % OUTER_NSB, j = (key - i) / OUTER_NSB, d = OUTER.sb.get(key)!, x0 = -OUTER_HALF + i * OUTER_SB, z0 = -OUTER_HALF + j * OUTER_SB;
        for (let gz = 0; gz < N; gz++) { const z = z0 + gz * OUTER_GRID, tj = Math.floor((z + OWAT_HALF) / OWAT.T); if (tj < 0 || tj >= OWAT.N) continue;
          for (let gx = 0; gx < N; gx++) { const x = x0 + gx * OUTER_GRID, ti = Math.floor((x + OWAT_HALF) / OWAT.T); if (ti < 0 || ti >= OWAT.N || OWAT.idx[tj * OWAT.N + ti] < 0) continue;
            if (outerInlandDist(x, z) >= 0) continue;
            const y = owatAt(x, z); if (!(y > 0.05)) continue;
            const k = gz * N + gx, tgt = Math.max(y - 1.5, 0.3);
            if (visualHeight(d[k] * 0.5) > tgt) d[k] = Math.floor(inv(tgt) * 2); } } } });
    // 46.19：港區（基隆貨櫃場與碼頭面）整平到 1 m（遊戲高度，畫面上約 3 m；和本體台北港一樣低），外推 150 m 漸變；只往下壓
    //   （DEM 72 m 一格把碼頭後面的山抹到碼頭上：岸橋、貨櫃原本站在 10～42 m 高的斜坡上）
    if (!baked) perfRun('ports.flatten.outer', () => { const N = OUTER_N, FO = 150, TGT = 2;      // Int16 存 2 × 高度（1 m：和岸邊墊高的高度一樣，畫面上約 3 m）
      for (const P of PORT_FLAT) { const n = P.length / 2; let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
        for (let k = 0; k < n; k++) { x0 = Math.min(x0, P[k * 2]); x1 = Math.max(x1, P[k * 2]); z0 = Math.min(z0, P[k * 2 + 1]); z1 = Math.max(z1, P[k * 2 + 1]); }
        for (let GZ = Math.floor((z0 - FO + OUTER_HALF) / OUTER_GRID); GZ <= Math.ceil((z1 + FO + OUTER_HALF) / OUTER_GRID); GZ++) for (let GX = Math.floor((x0 - FO + OUTER_HALF) / OUTER_GRID); GX <= Math.ceil((x1 + FO + OUTER_HALF) / OUTER_GRID); GX++) {
          if (GX < 0 || GZ < 0 || GX > 5400 || GZ > 5400) continue;
          const x = -OUTER_HALF + GX * OUTER_GRID, z = -OUTER_HALF + GZ * OUTER_GRID;
          let ins = false, dm = Infinity;
          for (let a = 0, b = n - 1; a < n; b = a++) { const ax = P[a * 2], az = P[a * 2 + 1], bx = P[b * 2], bz = P[b * 2 + 1];
            if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) ins = !ins;
            const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1; let t = ((x - ax) * dx + (z - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
            dm = Math.min(dm, Math.hypot(ax + dx * t - x, az + dz * t - z)); }
          const w = ins ? 1 : dm >= FO ? 0 : 1 - (dm / FO) * (dm / FO) * (3 - 2 * dm / FO);
          if (w <= 0) continue;
          // 大塊交界上的格點屬於兩個（或四個）大塊：每一塊都要改，接縫才一致
          for (const [i, j] of [[Math.floor(GX / 600), Math.floor(GZ / 600)], [Math.floor(GX / 600) - (GX % 600 === 0 ? 1 : 0), Math.floor(GZ / 600)], [Math.floor(GX / 600), Math.floor(GZ / 600) - (GZ % 600 === 0 ? 1 : 0)], [Math.floor(GX / 600) - (GX % 600 === 0 ? 1 : 0), Math.floor(GZ / 600) - (GZ % 600 === 0 ? 1 : 0)]]) {
            if (i < 0 || j < 0 || i >= OUTER_NSB || j >= OUTER_NSB) continue;
            const d = OUTER.sb.get(outerKey(i, j)); if (!d) continue;
            const gx = GX - i * 600, gz = GZ - j * 600; if (gx > 600 || gz > 600) continue;
            const k = gz * N + gx, h = d[k]; if (h > TGT) d[k] = Math.round(h + (TGT - h) * w); } } } });
    await shP; await ftP; await klP; await hcP;
    // 46.74：主要道路的設計縱斷面（d03MainProfile.ts）：路面寬內地形會冒出路面的三角形，三個頂點壓到路面下（本體範圍、8 m 細部區不壓）
    if (!baked) perfRun('outer.mainPress', () => {
      const vh = (h: number) => { if (h < 0) return Math.max(-120, 1.5 + h * 1.6); const t = Math.min(1, h / 8), q = t * t * (3 - 2 * t); return h + 1.5 + 12.5 * q; };      // 同 terrain.ts visualHeight
      const inv = (v: number) => { if (v < 1.5) return (v - 1.5) / 1.6; let lo = 0, hi = v; for (let it = 0; it < 30; it++) { const m = (lo + hi) / 2; if (vh(m) < v) lo = m; else hi = m; } return lo; };
      mainPressOuter(OUTER_HALF, OUTER_SB, OUTER_GRID, OUTER_N, OUTER_NSB, (i, j) => OUTER.sb.get(outerKey(i, j)),
        (x, z) => (Math.abs(x) < 64800 && Math.abs(z) < 64800) || (SHIMEN.ready && inShimen(x, z)) || (KEELUNG_R.d.ready && KEELUNG_R.inside(x, z)) || (HSINCHU_R.d.ready && HSINCHU_R.inside(x, z)), inv); });
    OUTER.ready = true;
  })().catch((e) => { console.warn('[d03] 外圈地形讀取失敗', e); });
  return loading;
}
/** 外圈 (x, z) 的 72 m 底圖高度（含海面下，和 terrainHeightSigned 同單位；8 m 細部區由 terrain.ts 疊上去）；不在外圈資料裡（還沒讀好、沒有陸地的大塊、超出地圖）回傳 NaN */
export function outerBase72(x: number, z: number): number {
  if (!OUTER.ready) return NaN;
  const fx = (x + OUTER_HALF) / OUTER_GRID, fz = (z + OUTER_HALF) / OUTER_GRID;
  if (!(fx >= 0 && fz >= 0 && fx <= 5400 && fz <= 5400)) return NaN;
  const i = Math.min(OUTER_NSB - 1, Math.floor(fx / 600)), j = Math.min(OUTER_NSB - 1, Math.floor(fz / 600));
  const d = OUTER.sb.get(outerKey(i, j)); if (!d) return NaN;
  const lx = fx - i * 600, lz = fz - j * 600, ix = Math.min(599, lx | 0), iz = Math.min(599, lz | 0), tx = lx - ix, tz = lz - iz, p = iz * OUTER_N + ix;
  const a = d[p], b = d[p + 1], c = d[p + OUTER_N], e = d[p + OUTER_N + 1];
  return (a + (b - a) * tx + (c - a) * tz + (a - b - c + e) * tx * tz) * 0.5;
}
/** 大塊 (i, j) 的格點 (gx, gz)（0～600）的原始高度；沒有這一塊時 NaN */
export function outerGridH(key: number, gx: number, gz: number): number {
  const d = OUTER.sb.get(key); return d ? d[gz * OUTER_N + gx] * 0.5 : NaN;
}
