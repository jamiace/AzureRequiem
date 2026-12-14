// 45.98（使用者：路面有斷掉的地方都要接好，觀音山隧道兩端 5 km 內、其他地區也一樣要查）：
//   沿 Overture 每條道路的中心線每 4 m 取一點，檢查遊戲裡那一點有沒有「路」：地面道路（高精緻度範圍 roads.png、範圍外 d03_aroads.bin）、
//   高架／橋（d03_struct.bin 的 lines）、隧道模型（D03_TUNNELS）。連續沒有路超過 12 m 的區段列出來，標上原因。
import * as fs from 'fs';
import * as zlib from 'zlib';
import { setTerrainMap } from '../../src/world/terrain';
import { d03Struct } from '../../src/world/d03Geo';
import { D03_TUNNELS } from '../../src/world/d03Tunnels';
import { d03ShoreDist } from '../../src/world/d03Water';
import { D03_ROADS } from '../../src/world/d03RoadsMeta';
import { tunApproachDist } from '../../src/world/d03TunApproach';
setTerrainMap('D03');
const [segPath, roadsRaw, aroadsPath, outPath] = process.argv.slice(2);
const R = D03_ROADS, rr = fs.readFileSync(roadsRaw);      // roads.png 的 R 通道（nx × nz 位元組）
const focusAt = (x: number, z: number) => { const i = Math.floor((x - R.x0) / R.cell), j = Math.floor((z - R.z0) / R.cell); if (i < 0 || j < 0 || i >= R.nx || j >= R.nz) return null; return (rr[j * R.nx + i] - 128) / 8; };
const ab = zlib.gunzipSync(fs.readFileSync(aroadsPath)); const nt = ab.readUInt16LE(4), na = ab.readUInt32LE(8), T = ab.readUInt32LE(12);
const aidx = new Uint16Array(ab.buffer.slice(ab.byteOffset + 16, ab.byteOffset + 16 + nt * nt * 2)), aoff = 16 + nt * nt * 2;
const arenaAt = (x: number, z: number) => { const gx = Math.floor((x + 64800) / 16), gz = Math.floor((z + 64800) / 16); if (gx < 0 || gz < 0 || gx >= nt * T || gz >= nt * T) return 99; const id = aidx[((gz / T) | 0) * nt + ((gx / T) | 0)]; if (id === 65535) return 99; return (ab[aoff + (id * T * T + (gz % T) * T + (gx % T)) * 2 + 1] - 128) / 8; };
// 高架、隧道的線段放進 64 m 格子
type Sg = { ax: number; az: number; bx: number; bz: number; r: number; k: string };
const grid = new Map<number, Sg[]>(); const key = (i: number, j: number) => i * 100000 + j;
const addSeg = (s: Sg) => { const i0 = Math.floor((Math.min(s.ax, s.bx) - s.r) / 64), i1 = Math.floor((Math.max(s.ax, s.bx) + s.r) / 64), j0 = Math.floor((Math.min(s.az, s.bz) - s.r) / 64), j1 = Math.floor((Math.max(s.az, s.bz) + s.r) / 64); for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = key(i, j); (grid.get(k) || grid.set(k, []).get(k)!).push(s); } };
for (const l of d03Struct().lines) { const P = l.pts, n = P.length / 4; for (let k = 0; k + 1 < n; k++) addSeg({ ax: P[k * 4], az: P[k * 4 + 1], bx: P[k * 4 + 4], bz: P[k * 4 + 5], r: l.w / 2 + 3, k: 'via' }); }
for (const t of D03_TUNNELS) { const P = t.pts, n = P.length / 3; for (let k = 0; k + 1 < n; k++) addSeg({ ax: P[k * 3], az: P[k * 3 + 1], bx: P[k * 3 + 3], bz: P[k * 3 + 4], r: t.w / 2 + 3, k: 'tun' }); }
const structAt = (x: number, z: number) => { const g = grid.get(key(Math.floor(x / 64), Math.floor(z / 64))); if (!g) return ''; for (const s of g) { const dx = s.bx - s.ax, dz = s.bz - s.az, L2 = dx * dx + dz * dz || 1; let t = ((x - s.ax) * dx + (z - s.az) * dz) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t; if (Math.hypot(s.ax + dx * t - x, s.az + dz * t - z) <= s.r) return s.k; } return ''; };
const KEEP = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
const segs = JSON.parse(fs.readFileSync(segPath, 'utf8')) as { c: string; n: string; L: number; p: number[]; br: number[][]; tu: number[][] }[];
const gaps: any[] = []; let minorOut = 0, pts = 0;
for (const s of segs) {
  const P = s.p, n = P.length / 2; let tot = 0; const cum = [0];
  for (let k = 1; k < n; k++) { tot += Math.hypot(P[k * 2] - P[k * 2 - 2], P[k * 2 + 1] - P[k * 2 - 1]); cum.push(tot); }
  if (tot < 1) continue;
  const inIv = (iv: number[][], f: number) => iv.some((b) => f >= b[0] && f <= b[1]);
  let run: { s0: number; s1: number; x: number; z: number; water: boolean; why: Set<string>; pts: number[] } | null = null;
  let px0 = NaN, pz0 = NaN;
  const flush = (ex = NaN, ez = NaN) => { if (run && run.s1 - run.s0 >= 12) { if (Number.isFinite(ex)) run.pts.push(+ex.toFixed(1), +ez.toFixed(1)); gaps.push({ c: s.c, n: s.n, x: Math.round(run.x), z: Math.round(run.z), len: Math.round(run.s1 - run.s0), water: run.water, why: [...run.why].join('+'), pts: run.pts }); } run = null; };
  for (let d = 0, k = 0; d <= tot; d += 4) {
    while (k < n - 2 && cum[k + 1] < d) k++;
    const f = (d - cum[k]) / Math.max(1e-6, cum[k + 1] - cum[k]), x = P[k * 2] + (P[k * 2 + 2] - P[k * 2]) * f, z = P[k * 2 + 1] + (P[k * 2 + 3] - P[k * 2 + 1]) * f;
    pts++;
    const fs0 = d / tot, fv = focusAt(x, z);
    let ok = false;
    const wet = d03ShoreDist(x, z) < 0;      // 水面上：地面道路畫在水底下看不到，只算橋
    if (wet) ok = false;
    else if (fv !== null) ok = Math.min(fv, focusAt(x + 4, z) ?? 99, focusAt(x - 4, z) ?? 99, focusAt(x, z + 4) ?? 99, focusAt(x, z - 4) ?? 99) < 0.5;
    else if (KEEP.has(s.c)) ok = arenaAt(x, z) < 0.5;
    else if (!wet) { minorOut++; ok = true; }      // 範圍外的小路本來就不畫（16 m 一格畫不出來）
    if (!ok && structAt(x, z)) ok = true;
    if (!ok && Math.abs(x) < 64800 && Math.abs(z) < 64800 && tunApproachDist(x, z) <= 0) ok = true;      // 46.02：大條隧道的 3D 引道
    if (ok) { flush(x, z); px0 = x; pz0 = z; continue; }
    const water = d03ShoreDist(x, z) < 0;
    if (!run) { run = { s0: d, s1: d, x, z, water: false, why: new Set(), pts: [] }; if (Number.isFinite(px0)) run.pts.push(+px0.toFixed(1), +pz0.toFixed(1)); }
    run.pts.push(+x.toFixed(1), +z.toFixed(1));
    run.s1 = d + 4; run.water ||= water;
    run.why.add(inIv(s.tu, fs0) ? 'tunnel' : inIv(s.br, fs0) ? 'bridge' : water ? 'water' : fv !== null ? 'focus' : 'arena');
  }
  flush();
}
// 高架的端點：沒接到別的高架、也不在隧道口，橋面和地面高差超過 1.5 m → 懸空的斷頭
const ends = new Map<string, number>(); const ek = (x: number, z: number) => Math.round(x / 6) + ',' + Math.round(z / 6);
const Ls = d03Struct().lines;
for (const l of Ls) { const P = l.pts, n = P.length / 4; for (const q of [0, n - 1]) for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) { const k = (Math.round(P[q * 4] / 6) + dx) + ',' + (Math.round(P[q * 4 + 1] / 6) + dz); ends.set(k, (ends.get(k) || 0) + 1); } }
const segAll: number[][] = []; const sg = new Map<number, number[]>();
Ls.forEach((l, li) => { const P = l.pts, n = P.length / 4; for (let k = 0; k + 1 < n; k++) { const id = segAll.length; segAll.push([P[k * 4], P[k * 4 + 1], P[k * 4 + 2], P[k * 4 + 4], P[k * 4 + 5], P[k * 4 + 6], l.w, li]); for (let i = Math.floor((Math.min(P[k * 4], P[k * 4 + 4]) - 30) / 64); i <= Math.floor((Math.max(P[k * 4], P[k * 4 + 4]) + 30) / 64); i++) for (let j = Math.floor((Math.min(P[k * 4 + 1], P[k * 4 + 5]) - 30) / 64); j <= Math.floor((Math.max(P[k * 4 + 1], P[k * 4 + 5]) + 30) / 64); j++) { const kk = key(i, j); (sg.get(kk) || sg.set(kk, []).get(kk)!).push(id); } } });
/** 端點接在別條高架的中段（匝道併入主線）：在那條的橋面寬度內、高差 4 m 以內 */
const joinsOther = (li: number, x: number, z: number, y: number) => { for (const id of sg.get(key(Math.floor(x / 64), Math.floor(z / 64))) || []) { const s = segAll[id]; if (s[7] === li) continue; const dx = s[3] - s[0], dz = s[4] - s[1], l2 = dx * dx + dz * dz || 1; let t = ((x - s[0]) * dx + (z - s[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; if (Math.hypot(s[0] + dx * t - x, s[1] + dz * t - z) <= s[6] / 2 + 3 && Math.abs(s[2] + (s[5] - s[2]) * t - y) < 4) return true; } return false; };
const nearPortal = (x: number, z: number) => D03_TUNNELS.some((t) => { const n = t.pts.length / 3; return Math.hypot(t.pts[0] - x, t.pts[1] - z) < 40 || Math.hypot(t.pts[(n - 1) * 3] - x, t.pts[(n - 1) * 3 + 1] - z) < 40; });
const hang: any[] = [];
Ls.forEach((l, li) => { const P = l.pts, n = P.length / 4; for (const q of [0, n - 1]) { const x = P[q * 4], z = P[q * 4 + 1], y = P[q * 4 + 2], g0 = P[q * 4 + 3]; if ((ends.get(ek(x, z)) || 0) > 1 || joinsOther(li, x, z, y) || nearPortal(x, z)) continue; if (y - g0 > 1.5) hang.push({ li, x: Math.round(x), z: Math.round(z), dy: +(y - g0).toFixed(1), w: l.w, main: l.main });
  // 46.03：貼地的端點也要接到路：往外 8～24 m 要有地面道路（高精緻度範圍 roads.png／範圍外 d03_aroads），不然就是斷頭
  else if (l.kind !== 1) { const q2 = q === 0 ? 1 : n - 2, ux = x - P[q2 * 4], uz = z - P[q2 * 4 + 1], uL = Math.hypot(ux, uz) || 1; let ok2 = false;
    for (const d of [8, 16, 24]) { const ex = x + ux / uL * d, ez = z + uz / uL * d, fv = focusAt(ex, ez); if ((fv !== null ? fv : arenaAt(ex, ez)) < 1 || structAt(ex, ez)) { ok2 = true; break; } }
    if (!ok2) hang.push({ li, x: Math.round(x), z: Math.round(z), dy: +(y - g0).toFixed(1), w: l.w, main: l.main, ground: true }); } } });
console.log('hanging ends', hang.length);
fs.writeFileSync(outPath.replace('.json', '_hang.json'), JSON.stringify(hang));
fs.writeFileSync(outPath, JSON.stringify(gaps));
console.log('points', pts, 'gaps', gaps.length, 'minorOut', minorOut);
const by: Record<string, { n: number; m: number }> = {};
for (const g of gaps) { const k = g.why + (g.water ? '/w' : ''); (by[k] ||= { n: 0, m: 0 }).n++; by[k].m += g.len; }
console.log(by);
