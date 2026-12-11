// 46.69（導演：觀音山隧道南北兩端的台64 好好修好）：重做兩端縱斷面的第一步——取樣。
//   不套用 d03T64Ends（globalThis.__AZR_T64 = 'off'），找出原本兩端的台64 線，拿掉之後重建地形網格（不含它們底下的壓平），
//   沿 OSM 台64 的中心線（從洞口往外到接點）每 4 m 一點量畫出來的地形（路面寬內與兩側）、是不是橋、是不是細格地形。
//   輸出 JSON 給 t64_ends_design.py 設計縱斷面、產生 src/world/d03T64EndsData.ts。
//   用法（esbuild 打包後在專案根目錄執行）：node t64s.cjs OSM_JSON OUT_JSON
import './t64_off';
declare const process: any;
import * as fs from 'fs';
import { setupModel, rebuildModel, EL, drawnTop, painted } from './roadModel';
import { d03Struct } from '../../src/world/d03Geo';
import { D03_TUNNELS } from '../../src/world/d03Tunnels';
import { D03_FINE_BOX } from '../../src/world/terrain';
import { structSurfaceY } from '../../src/render/roadJoin';

const [osmPath, outPath] = process.argv.slice(2);
const LAT0 = 25.178, LON0 = 121.41, COS0 = Math.cos((LAT0 * Math.PI) / 180);
const W = (lon: number, lat: number): [number, number] => [(lon - LON0) * 111320 * COS0 * 2, -(lat - LAT0) * 111320 * 2];
const HW = 12.5, STEP = 4;

/** 要換掉的原本的線（用頭尾的位置認；46.63 的 d03_struct.bin）：八里端 S258、S261（主線）、S1373、S1374（同一段重複的線）；五股端 S259、S260（短橋）、S277、S279（高架） */
const OLD: { tag: string; a: number[]; b: number[] }[] = [
  { tag: 'S258', a: [-2326.5, 8891.4], b: [-1383.6, 11209.6] },
  { tag: 'S261', a: [-1060.7, 11473.9], b: [-2308.3, 9092.3] },
  { tag: 'S1373', a: [-1692.6, 10782.6], b: [-1429.0, 11153.9] },
  { tag: 'S1374', a: [-1143.0, 11386.9], b: [-1175.4, 11351.7] },
  { tag: 'S259', a: [2543.1, 14872.6], b: [2726.6, 14951.2] },
  { tag: 'S260', a: [2736.9, 14920.9], b: [2555.7, 14838.4] },
  { tag: 'S277', a: [3454, 15279], b: [4936, 15731] },
  { tag: 'S279', a: [4675, 15640], b: [3463, 15260] },
];
/** 尾端要接新高度的匝道：觀音山交流道 S283（尾端在 (4936, 15731)） */
const REGRADE = [{ tag: 'S283', a: [4024, 15528], b: [4936, 15731] }];
/**
 * 四個方向：OSM way（從洞口往外排）、隧道第幾管、洞口在隧道的頭（0）還是尾（1）、外側接點（原本的線在這裡接別的線）。
 *   北端的接點在八里交流道匝道併入／分出的點（S69＋S67 匝道 → S258、S261 → S68＋S246 匝道）；南端在觀音山交流道（S277 尾 → 平面路段＋S283 匝道、平面路段 → S279）
 */
const CHAINS = [
  { key: 'NE', name: '北端 東行（八里 → 隧道南管）', bore: 0, e: 0, ways: [370728774], tie: [-2326.5, 8891.4], tieLine: 'S69', tieEnd: 1 },
  { key: 'NW', name: '北端 西行（隧道北管 → 八里）', bore: 1, e: 1, ways: [106488995], tie: [-2308.3, 9092.3], tieLine: 'S68', tieEnd: 0 },
  { key: 'SE', name: '南端 東行（隧道南管 → 五股）', bore: 0, e: 1, ways: [106759023, 996243249, 136984598, 136984600], tie: [4936, 15731], tieLine: '', tieEnd: 0 },
  { key: 'SW', name: '南端 西行（五股 → 隧道北管）', bore: 1, e: 0, ways: [136984602, 996243250, 136984591, 136984605], tie: [4675, 15640], tieLine: '', tieEnd: 0 },
];

function findEl(o: { a: number[]; b: number[] }) {
  let best: any = null, bd = 1e9;
  for (const e of EL) { if (e.k !== 'S') continue; const n = e.x.length;
    const d = Math.hypot(e.x[0] - o.a[0], e.z[0] - o.a[1]) + Math.hypot(e.x[n - 1] - o.b[0], e.z[n - 1] - o.b[1]); if (d < bd) { bd = d; best = e; } }
  if (bd > 12) throw new Error('找不到線 ' + JSON.stringify(o));
  return best;
}
const sig = (P: Float32Array) => { const n = P.length / 4; return [n, P[0], P[1], P[n * 4 - 4], P[n * 4 - 3]].map((v) => Math.round(v * 1000) / 1000); };

async function main() {
  await setupModel();
  const RAW = (globalThis as any).__AZR_T64_RAW as { pts: Float32Array; w: number }[];
  const lines = d03Struct().lines;
  const old = OLD.map((o) => { const e = findEl(o), li = e.ext.li as number; return { tag: o.tag, id: e.id, line: lines[li], raw: RAW[li] }; });
  const reg = REGRADE.map((o) => { const e = findEl(o), li = e.ext.li as number; return { tag: o.tag, id: e.id, raw: RAW[li] }; });
  console.log('換掉', old.map((o) => o.tag + '=' + o.id).join(' '), '匝道', reg.map((o) => o.tag + '=' + o.id).join(' '));
  // 接點的高度與坡度（北端：接著的 S69 尾、S68 頭）
  const tieInfo: Record<string, { y: number; grade: number } | null> = {};
  for (const C of CHAINS) {
    if (!C.tieLine) { tieInfo[C.key] = null; continue; }
    const e = EL.find((q) => q.id === C.tieLine)!, P = e.ext.P as Float32Array, w = e.ext.w as number, n = P.length / 4;
    const k = C.tieEnd ? n - 2 : 0, y = structSurfaceY(P, w, k, C.tieEnd ? 1 : 0);
    // 沿 S69／S68 往外 80 m 的平均坡度（往洞口方向為正：離接點越遠越低 → 正坡）
    let d = 0, yo = y, j = C.tieEnd ? n - 1 : 0;
    while (d < 80) { const jn = C.tieEnd ? j - 1 : j + 1; if (jn < 0 || jn >= n) break; d += Math.hypot(P[jn * 4] - P[j * 4], P[jn * 4 + 1] - P[j * 4 + 1]); j = jn; yo = structSurfaceY(P, w, Math.min(j, n - 2), j === n - 1 ? 1 : 0); }
    tieInfo[C.key] = { y, grade: (y - yo) / d };
    console.log(C.key, '接點', C.tieLine, 'y', y.toFixed(2), '坡度（往洞口）', ((y - yo) / d * 100).toFixed(2) + '%');
  }
  // 拿掉原本的線，重建地形網格（量自然的地形）
  for (const o of old) { const i = lines.indexOf(o.line as any); if (i >= 0) lines.splice(i, 1); }
  rebuildModel();
  const osm = JSON.parse(fs.readFileSync(osmPath, 'utf8'));
  const ways = new Map<number, { g: number[][]; br: boolean }>();
  for (const e of osm.elements) if (e.type === 'way' && e.geometry) ways.set(e.id, { g: e.geometry.map((g: any) => W(g.lon, g.lat)), br: !!e.tags?.bridge && e.tags.bridge !== 'no' });
  const fb = D03_FINE_BOX;
  const out: any = { generated: new Date().toISOString(), hw: HW, step: STEP, chains: [], drop: old.map((o) => ({ tag: o.tag, sig: sig(o.raw.pts) })), regrade: reg.map((o) => ({ tag: o.tag, sig: sig(o.raw.pts), pts: Array.from(o.raw.pts) })) };
  for (const C of CHAINS) {
    const T = D03_TUNNELS[C.bore], TP = T.pts, tn = TP.length / 3;
    const q = C.e ? tn - 1 : 0, q2 = C.e ? tn - 2 : 1;
    const portal = [TP[q * 3], TP[q * 3 + 1], TP[q * 3 + 2]];
    const tdir = [TP[q * 3] - TP[q2 * 3], TP[q * 3 + 1] - TP[q2 * 3 + 1]]; { const L = Math.hypot(tdir[0], tdir[1]); tdir[0] /= L; tdir[1] /= L; }      // 洞口往外
    // OSM 中心線（從洞口往外），每段記是不是橋
    const pl: number[][] = [], br: boolean[] = [];
    let cur = [portal[0], portal[1]];
    for (const id of C.ways) {
      let { g, br: b } = ways.get(id)!;
      if (Math.hypot(g[g.length - 1][0] - cur[0], g[g.length - 1][1] - cur[1]) < Math.hypot(g[0][0] - cur[0], g[0][1] - cur[1])) g = [...g].reverse();
      for (const p of g) { if (!pl.length || Math.hypot(p[0] - pl[pl.length - 1][0], p[1] - pl[pl.length - 1][1]) > 0.3) { pl.push(p); br.push(b); } }
      cur = g[g.length - 1];
    }
    // 頭尾對齊洞口、接點（位移在 200 m 內漸變到 0）
    const cum = [0]; for (let i = 1; i < pl.length; i++) cum.push(cum[i - 1] + Math.hypot(pl[i][0] - pl[i - 1][0], pl[i][1] - pl[i - 1][1]));
    const Ltot = cum[cum.length - 1];
    const d0 = [portal[0] - pl[0][0], portal[1] - pl[0][1]], d1 = [C.tie[0] - pl[pl.length - 1][0], C.tie[1] - pl[pl.length - 1][1]];
    const fix = (x: number, z: number, s: number) => { const w0 = Math.max(0, 1 - s / 200), w1 = Math.max(0, 1 - (Ltot - s) / 200); return [x + d0[0] * w0 + d1[0] * w1, z + d0[1] * w0 + d1[1] * w1]; };
    const samples: any[] = [];
    for (let s = 0; s <= Ltot + 0.01; s += STEP) {
      const ss = Math.min(s, Ltot); let i = 1; while (i < pl.length - 1 && cum[i] < ss) i++;
      const L = cum[i] - cum[i - 1] || 1, t = (ss - cum[i - 1]) / L;
      const [x, z] = fix(pl[i - 1][0] + (pl[i][0] - pl[i - 1][0]) * t, pl[i - 1][1] + (pl[i][1] - pl[i - 1][1]) * t, ss);
      samples.push({ u: ss, x, z, br: br[i] ? 1 : 0 });      // 第 i - 1 → i 段屬於推進第 i 點的那條 way
    }
    if (samples[samples.length - 1].u < Ltot - 0.5) samples.push({ u: Ltot, x: C.tie[0], z: C.tie[1], br: br[br.length - 1] ? 1 : 0 });
    for (let i = 0; i < samples.length; i++) {
      const S = samples[i], a = samples[Math.max(0, i - 2)], b = samples[Math.min(samples.length - 1, i + 2)];
      let dx = b.x - a.x, dz = b.z - a.z; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L; S.dx = dx; S.dz = dz;
      const nx = -dz, nz = dx, off = [-HW - 3, -HW, -HW / 2, 0, HW / 2, HW, HW + 3];
      S.g = off.map((o) => Math.round(drawnTop(S.x + nx * o, S.z + nz * o) * 100) / 100);
      S.fine = S.x >= fb[0] && S.x <= fb[2] && S.z >= fb[1] && S.z <= fb[3] ? 1 : 0;
      S.painted = painted(S.x, S.z) ? 1 : 0;
    }
    // 隧道裡（洞口往裡 1 km）：中心線地面（記錄用）
    const inside: number[][] = []; { let s = 0; for (let j = 0; j < tn && s < 1000; j++) { const k = C.e ? tn - 1 - j : j, kp = C.e ? k + 1 : k - 1; if (j) s += Math.hypot(TP[k * 3] - TP[kp * 3], TP[k * 3 + 1] - TP[kp * 3 + 1]); inside.push([Math.round(s * 10) / 10, TP[k * 3 + 2], Math.round(drawnTop(TP[k * 3], TP[k * 3 + 1]) * 100) / 100]); } }
    out.chains.push({ key: C.key, name: C.name, bore: C.bore, e: C.e, portal, tdir, cut: T.cut ? (T as any).cut[C.e] : 150, tie: C.tie, tieInfo: tieInfo[C.key], tieGround: drawnTop(C.tie[0], C.tie[1]), samples, inside });
    console.log(C.key, '長', Ltot.toFixed(0), '點', samples.length, '洞口', portal.map((v) => v.toFixed(1)).join(','), 'OSM 起點偏', Math.hypot(d0[0], d0[1]).toFixed(1), '尾偏', Math.hypot(d1[0], d1[1]).toFixed(1));
  }
  fs.writeFileSync(outPath, JSON.stringify(out));
  console.log('寫出', outPath);
}
main().catch((e) => { console.error(e); process.exit(1); });
