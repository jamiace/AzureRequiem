import { D03_RES, D03_DAMS } from './d03Reservoirs';
/**
 * 46.18（使用者：石門、翡翠水庫要做水面）：水庫水面範圍內的地形格點壓到水面下（原始高度 ≤ 水位 − 8 m），
 *   高程資料在水庫裡是水面（不完全平，局部高出水位），不壓的話地面會從水面穿出來。地形網格、碰撞、樹、建築都用同一份高度。
 *   level 是畫面高度；原始高度＝畫面高度 − 14（terrain.visualHeight 在 8 m 以上的陸地加 14 m）。
 */
const DEPTH = 8;      // 46.18c（ROG：遠處水面下的地形一條條透出來＝深度精度不夠）：3 → 8 m
/** 一組高度格點（x0、z0 起點、step 格距、nx × nz、列優先 z 一列）：get/set 讀寫原始高度 */
export function flattenReservoirs(x0: number, z0: number, step: number, nx: number, nz: number, get: (k: number) => number, set: (k: number, h: number) => void) {
  const x1 = x0 + (nx - 1) * step, z1 = z0 + (nz - 1) * step;
  for (const R of D03_RES) {
    const rings = [R.p, ...R.holes];
    let bx0 = Infinity, bz0 = Infinity, bx1 = -Infinity, bz1 = -Infinity;
    for (let k = 0; k < R.p.length; k += 2) { bx0 = Math.min(bx0, R.p[k]); bx1 = Math.max(bx1, R.p[k]); bz0 = Math.min(bz0, R.p[k + 1]); bz1 = Math.max(bz1, R.p[k + 1]); }
    if (bx1 < x0 || bx0 > x1 || bz1 < z0 || bz0 > z1) continue;
    const lim = R.level - 14 - DEPTH;
    const j0 = Math.max(0, Math.ceil((bz0 - z0) / step)), j1 = Math.min(nz - 1, Math.floor((bz1 - z0) / step));
    // 46.18：比格距窄的水道（山谷裡的水庫支流）格點會落在水面外、地形整片蓋住水面：
    //   每一列用 z、z ± 半格三條掃描線，水面區間再往兩側放寬半格（格點所在的格子碰到水面就壓低）
    const j0e = Math.max(0, j0 - 1), j1e = Math.min(nz - 1, j1 + 1);
    // 47.21：每條邊只放進它真的穿過的那幾條掃描線（原本每條掃描線都把整圈海岸的每條邊試一遍，第三關出擊當下要 8 秒）；交點的算式與條件不變，結果相同
    const rows = Math.max(0, (j1e - j0e + 1) * 3), cross: (number[] | undefined)[] = new Array(rows), zs = new Float64Array(rows);
    for (let s = 0; s < rows; s++) zs[s] = z0 + (j0e + ((s / 3) | 0) + (s % 3 - 1) * 0.5) * step;
    for (const P of rings) { const n = P.length / 2; for (let a = 0, b = n - 1; a < n; b = a++) {
      const za = P[a * 2 + 1], zb = P[b * 2 + 1]; if (za === zb) continue;
      const jl = Math.max(j0e, Math.floor((Math.min(za, zb) - z0) / step) - 1), jh = Math.min(j1e, Math.ceil((Math.max(za, zb) - z0) / step) + 1);
      for (let s = (jl - j0e) * 3, e = (jh - j0e) * 3 + 2; s <= e; s++) { const z = zs[s]; if ((za > z) !== (zb > z)) (cross[s] || (cross[s] = [])).push(P[a * 2] + (z - za) / (zb - za) * (P[b * 2] - P[a * 2])); }
    } }
    for (let j = j0e; j <= j1e; j++) {
      for (let t = 0; t < 3; t++) {
        const xs = cross[(j - j0e) * 3 + t]; if (!xs) continue;
        xs.sort((p, q) => p - q);
        for (let q = 0; q + 1 < xs.length; q += 2) {
          const i0 = Math.max(0, Math.ceil((xs[q] - x0) / step - 0.5)), i1 = Math.min(nx - 1, Math.floor((xs[q + 1] - x0) / step + 0.5));
          for (let i = i0; i <= i1; i++) { const k = j * nx + i; if (get(k) > lim) set(k, lim); }
        }
      }
    }
  }
  shapeFillDams(x0, z0, step, nx, nz, get, set);
}
/**
 * 46.18b（ROG：石門大壩做成一塊立在地上的楔形體，順著河道、很怪）：土石壩改成直接把地形墊成壩體：
 *   壩頂線兩側 FLAT m 內墊到壩頂高，往外下游 1:2、上游 1:2.5 降到原地面（只墊高不挖低）。高程資料本來就有一點壩體的斜坡，這樣接得自然，顏色照衛星底色。
 */
const FLAT = 40, EXT = 250;
export function fillDamLine(D: (typeof D03_DAMS)[number]): number[] {
  const P = D.pts.slice();
  if (D.ext) {
    const n = P.length;
    const ax = P[0] - P[2], az = P[1] - P[3], al = Math.hypot(ax, az) || 1;
    const bx = P[n - 2] - P[n - 4], bz = P[n - 1] - P[n - 3], bl = Math.hypot(bx, bz) || 1;
    P.unshift(P[0] + ax / al * EXT, P[1] + az / al * EXT); P.push(P[P.length - 2] + bx / bl * EXT, P[P.length - 1] + bz / bl * EXT);
  }
  return P;
}
/** 下游方向的符號：沿壩頂線的左手法線 (tz, -tx) 乘上它＝下游（離水面遠的一側） */
export function damDownSign(D: (typeof D03_DAMS)[number], P: number[]): number {
  const R = D03_RES[D.res], m = (P.length / 4 | 0) * 2, tx = P[m + 2] - P[m - 2], tz = P[m + 3] - P[m - 1], l = Math.hypot(tx, tz) || 1, nx = tz / l, nz = -tx / l;
  const dmin = (x: number, z: number) => { let b = Infinity; for (let k = 0; k < R.p.length; k += 2) b = Math.min(b, Math.hypot(R.p[k] - x, R.p[k + 1] - z)); return b; };
  return dmin(P[m] + nx * 60, P[m + 1] + nz * 60) > dmin(P[m] - nx * 60, P[m + 1] - nz * 60) ? 1 : -1;
}
function shapeFillDams(x0: number, z0: number, step: number, nx: number, nz: number, get: (k: number) => number, set: (k: number, h: number) => void) {
  for (const D of D03_DAMS) {
    if (D.kind !== 'fill') continue;
    const P = fillDamLine(D), sg = damDownSign(D, P), top = D.crest - 14, REACH = FLAT + 2.5 * 300;
    let bx0 = Infinity, bz0 = Infinity, bx1 = -Infinity, bz1 = -Infinity;
    for (let k = 0; k < P.length; k += 2) { bx0 = Math.min(bx0, P[k]); bx1 = Math.max(bx1, P[k]); bz0 = Math.min(bz0, P[k + 1]); bz1 = Math.max(bz1, P[k + 1]); }
    const i0 = Math.max(0, Math.ceil((bx0 - REACH - x0) / step)), i1 = Math.min(nx - 1, Math.floor((bx1 + REACH - x0) / step));
    const j0 = Math.max(0, Math.ceil((bz0 - REACH - z0) / step)), j1 = Math.min(nz - 1, Math.floor((bz1 + REACH - z0) / step));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = x0 + i * step, z = z0 + j * step;
      // 到壩頂線的距離（只算垂足落在線段內的；兩端不往外長）
      let bd = Infinity, side = 0;
      for (let k = 0; k + 3 < P.length; k += 2) {
        const ax = P[k], az = P[k + 1], dx = P[k + 2] - ax, dz = P[k + 3] - az, l2 = dx * dx + dz * dz || 1, t = ((x - ax) * dx + (z - az) * dz) / l2;
        if (t < 0 || t > 1) continue;
        const px = ax + dx * t - x, pz = az + dz * t - z, d = Math.hypot(px, pz);
        if (d < bd) { bd = d; const l = Math.sqrt(l2); side = ((x - ax) * (dz / l) - (z - az) * (dx / l)) * sg >= 0 ? 1 : -1; }
      }
      if (!isFinite(bd)) continue;
      const tgt = bd <= FLAT ? top : top - (bd - FLAT) / (side > 0 ? 2 : 2.5);
      const k = j * nx + i;
      if (get(k) < tgt) set(k, tgt);
    }
  }
}
/** 46.18b：建築放置用：(x, z) 是否在水庫水面內（先比外框，快） */
const RBB = D03_RES.map((R) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (let k = 0; k < R.p.length; k += 2) { a = Math.min(a, R.p[k]); c = Math.max(c, R.p[k]); b = Math.min(b, R.p[k + 1]); d = Math.max(d, R.p[k + 1]); } return [a, b, c, d]; });
export function inReservoir(x: number, z: number, base = Infinity): boolean {
  if (!RBB.some((b) => x >= b[0] - 100 && x <= b[2] + 100 && z >= b[1] - 100 && z <= b[3] + 100)) return false;
  if (!isNaN(reservoirLevelAt(x, z))) return true;
  // 岸邊 80 m 內、底部比水面高不到 2 m 的（湖岸格點壓低後會泡在水裡；ROG：翡翠大壩上游一棟樓立在水面）
  for (const [dx, dz] of [[80, 0], [-80, 0], [0, 80], [0, -80]]) { const lv = reservoirLevelAt(x + dx, z + dz); if (!isNaN(lv) && base < lv + 2) return true; }
  return false;
}
/** (x, z) 是否在水庫水面內：回傳水面的畫面高度，不在水面內回傳 NaN */
/** 47.21：每座水庫的邊依 z 分段（每段 100 m）：只試可能穿過的邊（原本每次都把整圈試一遍，61 萬棟建築逐棟查）。條件與結果不變 */
const RZ = 100;
const RBIN = D03_RES.map((R, i) => {
  const b = RBB[i], n0 = Math.floor((b[3] - b[1]) / RZ) + 1, bins: number[][] = Array.from({ length: n0 }, () => []);
  for (const P of [R.p, ...R.holes]) { const n = P.length / 2; for (let a = 0, c = n - 1; a < n; c = a++) {
    const xa = P[a * 2], za = P[a * 2 + 1], xb = P[c * 2], zb = P[c * 2 + 1]; if (za === zb) continue;
    for (let k = Math.max(0, Math.floor((Math.min(za, zb) - b[1]) / RZ)), e = Math.min(n0 - 1, Math.floor((Math.max(za, zb) - b[1]) / RZ)); k <= e; k++) bins[k].push(xa, za, xb, zb);
  } }
  return bins.map((q) => Float64Array.from(q));
});
export function reservoirLevelAt(x: number, z: number): number {
  for (let i = 0; i < D03_RES.length; i++) {
    const b = RBB[i]; if (!(z >= b[1] && z <= b[3] && x <= b[2])) continue;      // 寫成「在範圍內」：NaN 也會跳過
    const E = RBIN[i][Math.floor((z - b[1]) / RZ)]; let inside = false;
    for (let k = 0; k < E.length; k += 4) { const xa = E[k], za = E[k + 1], xb = E[k + 2], zb = E[k + 3]; if ((za > z) !== (zb > z) && x < xa + (z - za) / (zb - za) * (xb - xa)) inside = !inside; }
    if (inside) return D03_RES[i].level;
  }
  return NaN;
}
