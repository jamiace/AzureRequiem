import { D03_RUNWAYS, D03_TAXIWAYS, D03_APRONS } from './d03Airports';
/** 46.13：機場鋪面（跑道、滑行道含路肩、停機坪）的 16 m 格子遮罩：樹不種在上面 */
const G = 16;
let M: Set<number> | null = null;
const key = (a: number, b: number) => (a + 20000) * 40000 + (b + 20000);
function build(): Set<number> {
  const S = new Set<number>();
  const seg = (x0: number, z0: number, x1: number, z1: number, r: number) => {
    for (let a = Math.floor((Math.min(x0, x1) - r) / G); a <= Math.floor((Math.max(x0, x1) + r) / G); a++)
      for (let b = Math.floor((Math.min(z0, z1) - r) / G); b <= Math.floor((Math.max(z0, z1) + r) / G); b++) {
        const x = (a + 0.5) * G, z = (b + 0.5) * G, dx = x1 - x0, dz = z1 - z0;
        const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(x - x0 - dx * t, z - z0 - dz * t) < r + G * 0.7) S.add(key(a, b));
      }
  };
  const line = (P: number[], r: number) => { for (let k = 0; k + 3 < P.length; k += 2) seg(P[k], P[k + 1], P[k + 2], P[k + 3], r); };
  for (const r of D03_RUNWAYS) line(r.p, r.w / 2 + 40);
  for (const t of D03_TAXIWAYS) line(t, 23 + 16);
  for (const P of D03_APRONS) {
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (let i = 0; i < P.length; i += 2) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); z0 = Math.min(z0, P[i + 1]); z1 = Math.max(z1, P[i + 1]); }
    for (let a = Math.floor(x0 / G); a <= Math.floor(x1 / G); a++) for (let b = Math.floor(z0 / G); b <= Math.floor(z1 / G); b++) {
      const x = (a + 0.5) * G, z = (b + 0.5) * G, n = P.length / 2; let ins = false;
      for (let k = 0, j = n - 1; k < n; j = k++) { const xi = P[k * 2], zi = P[k * 2 + 1], xj = P[j * 2], zj = P[j * 2 + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; }
      if (ins) S.add(key(a, b));
    }
    line(P.concat(P.slice(0, 2)), 8);
  }
  return S;
}
export function onAirportPavement(x: number, z: number): boolean { M ??= build(); return M.has(key(Math.floor(x / G), Math.floor(z / G))); }

/** 跑道、滑行道本身（不含路肩）8 m 格：建築的中心落在上面就不放（新竹基地有 6 棟 OSM 建築壓在滑行道上） */
let STRICT: Set<number> | null = null;
let COARSE: Set<number> | null = null;
export function onRunwayStrict(x: number, z: number): boolean {
  if (!STRICT) {
    const S = new Set<number>(), g = 8;
    const seg = (x0: number, z0: number, x1: number, z1: number, r: number) => {
      const dx = x1 - x0, dz = z1 - z0, l2 = dx * dx + dz * dz || 1;
      for (let a = Math.floor((Math.min(x0, x1) - r) / g); a <= Math.floor((Math.max(x0, x1) + r) / g); a++)
        for (let b = Math.floor((Math.min(z0, z1) - r) / g); b <= Math.floor((Math.max(z0, z1) + r) / g); b++) {
          const x = (a + 0.5) * g, z = (b + 0.5) * g, t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / l2));
          if (Math.hypot(x - x0 - dx * t, z - z0 - dz * t) < r) S.add(key(a, b));
        }
    };
    for (const r of D03_RUNWAYS) for (let k = 0; k + 3 < r.p.length; k += 2) seg(r.p[k], r.p[k + 1], r.p[k + 2], r.p[k + 3], r.w / 2 + 2);
    for (const t of D03_TAXIWAYS) for (let k = 0; k + 3 < t.length; k += 2) seg(t[k], t[k + 1], t[k + 2], t[k + 3], 25);      // 46.21：畫出來的滑行道半寬 23（Airports03 strip hw）＋2
    STRICT = S;
    const C = new Set<number>(); for (const k of S) { const a = Math.floor(k / 40000) - 20000, b = (k % 40000) - 20000; C.add(key(Math.floor(a / 32), Math.floor(b / 32))); }
    COARSE = C;
  }
  return STRICT.has(key(Math.floor(x / 8), Math.floor(z / 8)));
}

/** 46.21（ROG tycone1：桃園機場滑行道上站著建築）：整個外形（頂點、中心、每 4 m 沿邊取樣）有任何一點壓到跑道或滑行道鋪面就算。
 *  只看頂點會漏掉邊跨過滑行道、頂點都在外面的建築。先用 256 m 粗格子篩掉離機場遠的建築，不拖慢建索引。 */
export function footprintOnRunway(P: ArrayLike<number>, o: number, c: number): boolean {
  onRunwayStrict(0, 0);
  let near = false;
  for (let k = 0; k < c && !near; k++) near = COARSE!.has(key(Math.floor(P[o + k * 2] / 256), Math.floor(P[o + k * 2 + 1] / 256)));
  if (!near) return false;
  let cx = 0, cz = 0;
  for (let k = 0; k < c; k++) {
    const x0 = P[o + k * 2], z0 = P[o + k * 2 + 1], j = (k + 1) % c, x1 = P[o + j * 2], z1 = P[o + j * 2 + 1];
    cx += x0; cz += z0;
    const m = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 4));
    for (let q = 0; q < m; q++) if (onRunwayStrict(x0 + (x1 - x0) * q / m, z0 + (z1 - z0) * q / m)) return true;
  }
  return onRunwayStrict(cx / c, cz / c);
}
