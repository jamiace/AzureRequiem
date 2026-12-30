// 房子壓到台64 橋面、匝道：地圖資料的房子外形和放寬的橋面疊在一起（12-31 全程影片 68 秒，五股一棟廠房佔掉兩條車道）。
//   照橋邊把房子切齊，留大的那一邊，牆離護欄 1.5 m。只管比橋面高的房子；橋底下的不動。【提案】
interface Bld { bStart: Int32Array; bCount: Int32Array; bBase: Float32Array; bH: Float32Array; bPts: Float32Array }
export interface Deck { pts: ArrayLike<number>; w: number }      // pts：x, z, 路面高, 地面高
type P2 = [number, number];
const GAP = 1.5 + 0.45, C = 64;

const area = (p: P2[]) => { let s = 0; p.forEach((a, i) => { const b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }); return s / 2; };
const inside = (p: P2[], x: number, z: number) => { let r = false; p.forEach((a, i) => { const b = p[(i + 1) % p.length]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) r = !r; }); return r; };
const dist = (p: P2[], x: number, z: number) => { if (inside(p, x, z)) return -1; let d = 1e9; p.forEach((a, i) => { const b = p[(i + 1) % p.length], ex = b[0] - a[0], ez = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / (ex * ex + ez * ez || 1))); d = Math.min(d, Math.hypot(x - a[0] - ex * t, z - a[1] - ez * t)); }); return d; };
/** 留下 n·p ≥ c 的那一半 */
const clip = (p: P2[], nx: number, nz: number, c: number) => {
  const o: P2[] = []; p.forEach((a, i) => { const b = p[(i + 1) % p.length], u = a[0] * nx + a[1] * nz - c, v = b[0] * nx + b[1] * nz - c; if (u >= 0) o.push(a); if ((u >= 0) !== (v >= 0)) { const t = u / (u - v); o.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); } });
  return o.filter((a, i) => { const b = o[(i + 1) % o.length]; return Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.1; });
};

export function trimBuildings(S: Bld, decks: Deck[], write = true): string[] {
  const G = new Map<string, number[][]>();
  for (const l of decks) for (let k = 0; k + 7 < l.pts.length; k += 4) {
    const a = [0, 1, 2].map((i) => l.pts[k + i]), b = [4, 5, 6].map((i) => l.pts[k + i]), d = Math.hypot(b[0] - a[0], b[1] - a[1]); if (d < 0.05) continue;
    const m = Math.ceil(d / 4); for (let i = 0; i < m; i++) { const t = i / m, x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t, n = Math.floor(x / C) + ',' + Math.floor(z / C); (G.get(n) || G.set(n, []).get(n)!).push([x, z, a[2] + (b[2] - a[2]) * t, l.w / 2 + GAP, -(b[1] - a[1]) / d, (b[0] - a[0]) / d]); }
  }
  const said: string[] = [], add: number[] = []; const N0 = S.bPts.length / 2;
  for (let b = 0; b < S.bCount.length; b++) {
    const o = S.bStart[b] * 2, n = S.bCount[b]; if (n < 3) continue; let p: P2[] = []; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let k = 0; k < n; k++) { const x = S.bPts[o + k * 2], z = S.bPts[o + k * 2 + 1]; p.push([x, z]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const Q: number[][] = [], top = S.bBase[b] + S.bH[b], base = S.bBase[b]; for (let i = Math.floor((x0 - 20) / C); i <= Math.floor((x1 + 20) / C); i++) for (let j = Math.floor((z0 - 20) / C); j <= Math.floor((z1 + 20) / C); j++) for (const q of G.get(i + ',' + j) || []) if (top > q[2] - 2.5 && base < q[2] + 5) Q.push(q);
    if (!Q.length) continue; const A0 = Math.abs(area(p)); let cut = 0, at: number[] = [];
    for (; cut < 40 && p.length >= 3; cut++) {
      let worst = 0.05, w: number[] | null = null; for (const q of Q) { const e = q[3] - dist(p, q[0], q[1]); if (e > worst) { worst = e; w = q; } } if (!w) break; if (!cut) at = w;
      const c = w[0] * w[4] + w[1] * w[5], L = clip(p, w[4], w[5], c + w[3]), R = clip(p, -w[4], -w[5], -c + w[3]); p = Math.abs(area(L)) > Math.abs(area(R)) ? L : R;
    }
    if (!cut) continue; const A = p.length >= 3 ? Math.abs(area(p)) : 0, gone = A < 60 || A < 0.15 * A0;
    said.push(`房子 ${b}（${at[0].toFixed(0)}, ${at[1].toFixed(0)}）路面 ${at[2].toFixed(0)} m、房頂 ${top.toFixed(0)} m：${gone ? '拿掉' : `切 ${cut} 刀，留 ${(100 * A / A0).toFixed(0)}%`}（原本 ${A0.toFixed(0)} m²）`);
    if (!write) continue; if (gone) p = [[31120, 32050], [31140, 32050], [31140, 32070], [31120, 32070]];      // 移到台北 101 模型底下：那一格的外形網頁版本來就不放（Buildings.ts 的 TUN_SKIP）
    S.bStart[b] = N0 + add.length / 2; S.bCount[b] = p.length; for (const q of p) add.push(q[0], q[1]);
  }
  if (write && add.length) { const P = new Float32Array(S.bPts.length + add.length); P.set(S.bPts); P.set(add, S.bPts.length); S.bPts = P; }
  return said;
}
