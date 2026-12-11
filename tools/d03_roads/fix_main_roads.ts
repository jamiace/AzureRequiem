// 46.55（導演：七條主要道路全程接好）：依 analyze.ts 找到的斷點修資料（d03_struct.bin 的高架線、d03_broads／d03_oroads 的地面路面線），
//   改完重建模型（地形網格的高架壓平、接點高度都重算）再檢查，最多 12 輪（沒東西可修就停）。只動檢查找到的那幾段。
//   1. 端點差 0.5～3 m 沒對齊：地面路面的端點移到高架／隧道的端點上（外圈的移到本體的上；同一點上的路口一起移）；兩條都是高架就移不在隧道洞口的那條
//   2. 30 m 內的斷口、150 m 內兩個面對面的斷頭（短橋、跨越橋沒做）：補一段（兩端都是地面路面 → 地面路面，40 m 以上或接著橋就算橋；
//      有高架 → 高架線，kind 2 = 接合補段，載入時不套 fitTunnelApproaches）
//   3. 高架端點和接著的路高差太大：高架尾端照 3% 坡度漸變到對方的高度（頭尾相接的兩條高架各改一半；在隧道洞口的那條不動）
//   4. 高架接畫在地形上的路：尾端收到地面（最後一段改成貼地段）
//   5. 地面路面接到比地形低的高架尾端、被地形蓋住：高架尾端抬到地面路面原本的高度
// 用法：先把原始（46.54）的三個資料檔放在 assets/terrain/lazy/，esbuild 打包後 node fix.cjs REF_JSON，結果直接寫回 assets/terrain/lazy/。
declare const process: any;
import * as fs from 'fs';
import * as zlib from 'zlib';
import { setupModel, rebuildModel, EL, drawnTop, type El } from './roadModel';
import { analyzeRoads, type Ref } from './analyze';
import { d03Struct } from '../../src/world/d03Geo';
import { terrainHeightSigned, visualHeight } from '../../src/world/terrain';
import { structSurfaceY } from '../../src/render/roadJoin';
import { D03_TUNNELS } from '../../src/world/d03Tunnels';
import { roadNatY, roadEndY, type RLine } from '../../src/render/OuterRoads';

const [refPath] = process.argv.slice(2);
const LAZY = 'assets/terrain/lazy/';
const gnd = (x: number, z: number) => Math.max(0, visualHeight(terrainHeightSigned(x, z)));
const smooth = (t: number) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
const touchedS = new Set<object>();
const log: string[] = [];

function el(id: string): El { const e = EL.find((q) => q.id === id); if (!e) throw new Error('找不到 ' + id); return e; }
function endPt(e: El, end: number): [number, number] { const n = e.x.length; return end ? [e.x[n - 1], e.z[n - 1]] : [e.x[0], e.z[0]]; }
function outDir(e: El, end: number): [number, number] { const n = e.x.length, q = end ? n - 1 : 0, r = end ? n - 2 : 1, dx = e.x[q] - e.x[r], dz = e.z[q] - e.z[r], d = Math.hypot(dx, dz) || 1; return [dx / d, dz / d]; }
const endY = (e: El, end: number) => e.y(end ? e.x.length - 2 : 0, end ? 1 : 0);
/** 地面路面在端點原本的高（不含接點漸變） */
const natEndY = (e: El, end: number) => { const L = e.ext.L as RLine, n = L.p.length / 2; return roadNatY(L, end ? n - 2 : 0, end ? 1 : 0); };
const sLine = (e: El) => d03Struct().lines[e.ext.li];

/** 這一點在隧道洞口（隧道中心線端點 3 m 內） */
function atPortal(p: number[]): boolean {
  for (const t of D03_TUNNELS) { const T = t.pts, m = T.length / 3; if (Math.hypot(T[0] - p[0], T[1] - p[1]) < 3 || Math.hypot(T[m * 3 - 3] - p[0], T[m * 3 - 2] - p[1]) < 3) return true; }
  return false;
}
/** 端點移到 (x, z)：同一點上的其他同類線（路口）的端點一起移 */
function snap(e: El, end: number, x: number, z: number) {
  const [ox, oz] = endPt(e, end);
  for (const o of EL) { if (o.k !== e.k || (e.k === 'G' && o.ext.L !== e.ext.L && o.id[0] !== e.id[0])) continue;
    for (const oe of [0, 1]) { const [px, pz] = endPt(o, oe); if (Math.abs(px - ox) > 0.3 || Math.abs(pz - oz) > 0.3) continue;
      if (o.k === 'G') { const P = (o.ext.L as RLine).p, q = oe ? P.length / 2 - 1 : 0; P[q * 2] = x; P[q * 2 + 1] = z; }
      else if (o.k === 'S') { const l = sLine(o), P = l.pts, q = oe ? P.length / 4 - 1 : 0; P[q * 4] = x; P[q * 4 + 1] = z; touchedS.add(l); } } }
}
/** 高架線尾端漸變到 target；hugEnd：最後一段改成貼地段（接畫在地形上的路，不壓地形） */
function regrade(e: El, end: number, target: number, hugEnd = false) {
  const l = sLine(e), P = l.pts, n = P.length / 4, cur = structSurfaceY(P, l.w, end ? n - 2 : 0, end ? 1 : 0), dy = target - cur;
  const D = Math.max(40, Math.abs(dy) / 0.03);
  let d = 0;
  for (let i = 0; i < n; i++) {
    const k = end ? n - 1 - i : i;
    if (i) { const kp = end ? k + 1 : k - 1; d += Math.hypot(P[k * 4] - P[kp * 4], P[k * 4 + 1] - P[kp * 4 + 1]); }
    if (d >= D) break;
    const w = 1 - smooth(d / D), y = Math.max(P[k * 4 + 2], P[k * 4 + 3] + 0.1) + dy * w;
    P[k * 4 + 2] = y;
    P[k * 4 + 3] = hugEnd && i < 2 ? y - 0.58 : Math.min(P[k * 4 + 3], y - 0.62);      // 0.62：float32 存回去後 y − g 仍 ≥ 0.6（算架高）
  }
  touchedS.add(l);
}
/** 補一段：Hermite 曲線，每 8 m 一點 */
function bridgeCurve(a: [number, number], ua: [number, number], b: [number, number], ub: [number, number]) {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.max(2, Math.ceil(d / 8)), out: number[][] = [];
  for (let i = 0; i <= m; i++) { const t = i / m, h00 = 2 * t ** 3 - 3 * t * t + 1, h10 = t ** 3 - 2 * t * t + t, h01 = -2 * t ** 3 + 3 * t * t, h11 = t ** 3 - t * t;
    out.push([h00 * a[0] + h10 * ua[0] * d + h01 * b[0] - h11 * ub[0] * d, h00 * a[1] + h10 * ua[1] * d + h01 * b[1] - h11 * ub[1] * d]); }
  out[0] = [a[0], a[1]]; out[m] = [b[0], b[1]];
  return out;
}
function connect(A: El, ae: number, B: El, be: number, M: { body: RLine[]; outer: RLine[] }) {
  const pa = endPt(A, ae), pb = endPt(B, be), ua = outDir(A, ae), ub = outDir(B, be), d = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
  const C = bridgeCurve(pa, ua, pb, ub);
  if (A.k === 'G' && B.k === 'G') {
    const LA = A.ext.L as RLine, LB = B.ext.L as RLine, p = new Float32Array(C.flat());
    const L: RLine = { p, hw: Math.max(LA.hw, LB.hw), one: LA.one, cls: Math.min(LA.cls, LB.cls), j0: -1, j1: -1, bridge: d >= 40 || LA.bridge || LB.bridge };      // 兩頭有一頭是橋：補的這段也是橋（OSM 那段多半是短橋）
    const mid = C[C.length >> 1], set = Math.abs(mid[0]) < 64800 && Math.abs(mid[1]) < 64800 ? M.body : M.outer;
    set.push(L); log.push(`補地面路面 ${A.id}→${B.id} ${d.toFixed(0)} m${L.bridge ? '（橋）' : ''} @(${pa[0].toFixed(0)}, ${pa[1].toFixed(0)})`);
    return;
  }
  const ya = A.k === 'G' ? natEndY(A, ae) : endY(A, ae), yb = B.k === 'G' ? natEndY(B, be) : endY(B, be);
  // 一端是地面路面而且坡度太陡：整段用高架那一端的高，地面路面在接點漸變（OuterRoads）
  const flat = (A.k === 'G') !== (B.k === 'G') && Math.abs(yb - ya) / Math.max(d, 1) > 0.06, yf = A.k === 'G' ? yb : ya;
  const pts: number[] = [];
  C.forEach((c, i) => { const t = i / (C.length - 1), y = flat ? yf : ya + (yb - ya) * t, g = gnd(c[0], c[1]); pts.push(c[0], c[1], y, Math.min(g, y - 0.62)); });
  const w = 2 * Math.max(A.hw, B.hw), l = { pts: new Float32Array(pts), kind: 2, w, main: 0 };      // kind 2：接合補段（載入時不套洞口貼齊）
  d03Struct().lines.push(l); touchedS.add(l);
  log.push(`補高架 ${A.id}→${B.id} ${d.toFixed(0)} m @(${pa[0].toFixed(0)}, ${pa[1].toFixed(0)})`);
}

// ------------------------------------------------------------ 寫檔
function writeStruct() {
  const raw = fs.readFileSync(LAZY + 'd03_struct.bin'), u8 = new Uint8Array(raw.byteLength); u8.set(raw);
  const h = new Int32Array(u8.buffer, 4, 4), [nb, nbp, nl, nlp] = [h[0], h[1], h[2], h[3]], v2 = u8[3] === 50;
  let o = 20 + nb * 4 + nb * 16 + (v2 ? nb * 8 + nbp * 4 : nbp * 8); if (v2) o = (o + 3) & ~3;
  const liOff = o, ptsBase = o + nl * 16, li = new Float32Array(u8.buffer, liOff, nl * 4);
  const offs = new Set<number>(); { let q = ptsBase; for (let i = 0; i < nl; i++) { offs.add(q); q += li[i * 4] * 16; } }
  const added: { pts: Float32Array; kind: number; w: number; main: number }[] = [];
  for (const l of touchedS) { const L = l as any; const P = L.pts as Float32Array;
    if (P.buffer.byteLength >= raw.byteLength && offs.has(P.byteOffset)) new Float32Array(u8.buffer, P.byteOffset, P.length).set(P);      // 原有的線：寫回原位置
    else added.push(L); }
  const nli = new Float32Array(added.length * 4); added.forEach((l, i) => { nli[i * 4] = l.pts.length / 4; nli[i * 4 + 1] = l.kind; nli[i * 4 + 2] = l.w; nli[i * 4 + 3] = l.main; });
  const npts = new Float32Array(added.reduce((a, l) => a + l.pts.length, 0)); { let q = 0; for (const l of added) { npts.set(l.pts, q); q += l.pts.length; } }
  const head = Buffer.from(u8.buffer.slice(0, liOff)); head.writeInt32LE(nl + added.length, 12); head.writeInt32LE(nlp + npts.length / 4, 16);
  fs.writeFileSync(LAZY + 'd03_struct.bin', Buffer.concat([head, Buffer.from(u8.buffer.slice(liOff, ptsBase)), Buffer.from(nli.buffer), Buffer.from(u8.buffer.slice(ptsBase)), Buffer.from(npts.buffer)]));
  console.log('d03_struct.bin：改', touchedS.size - added.length, '條、新增', added.length, '條');
}
function writeRoads(file: string, lines: RLine[]) {
  const n = lines.length, head = Buffer.alloc(8 + n * 28); head.writeUInt32LE(0x324c5a41, 0); head.writeInt32LE(n, 4);
  lines.forEach((L, i) => { const o = 8 + i * 28; head.writeInt32LE(L.p.length / 2, o); head.writeFloatLE(L.hw, o + 4); head.writeFloatLE(L.one, o + 8); head.writeFloatLE(L.cls, o + 12); head.writeFloatLE(L.j0, o + 16); head.writeFloatLE(L.j1, o + 20); head.writeFloatLE(L.bridge ? 1 : 0, o + 24); });
  const bufs = [head, ...lines.map((L) => Buffer.from(new Float32Array(L.p).buffer))];
  fs.writeFileSync(LAZY + file, zlib.gzipSync(Buffer.concat(bufs), { level: 9 }));
  console.log(file, n, '條');
}

// ------------------------------------------------------------ 主程式
async function main() {
  const M = await setupModel();
  const nB0 = M.body.length, nO0 = M.outer.length;
  const REF = JSON.parse(fs.readFileSync(refPath, 'utf8')) as Record<string, Ref[]>;
  for (let pass = 0; pass < 12; pass++) {
    if (pass) rebuildModel();
    const { report } = analyzeRoads(REF, true);
    const bps: any[] = [], dang: any[] = [];
    for (const r of Object.values(report.roads) as any[]) { bps.push(...r.bpList); dang.push(...r.danglingList.map((d: any) => ({ ...d, road: r }))); }
    console.log(`第 ${pass + 1} 輪：斷點 ${bps.length}、沒接的端點 ${dang.length}`);
    const used = new Set<string>(); let n = 0;
    const mark = (id: string, end: number) => { const k = id + ':' + end; if (used.has(k)) return false; used.add(k); return true; };
    for (const b of bps) {
      const A = el(b.a);
      if (b.type === 'gap-join') {
        const B = el(b.b); if (!mark(A.id, b.ae) || !mark(B.id, b.be)) continue;
        connect(A, b.ae, B, b.be, M); n++;
      } else if (b.type === 'join') {
        const B = el(b.b); if (!mark(A.id, b.ae) || !mark(B.id, b.be)) continue;
        const pa = endPt(A, b.ae), pb = endPt(B, b.be);
        if (b.dxz >= 0.5) {      // 對齊：移地面路面（外圈優先），兩條都是高架就移 A
          // 兩條都是高架：移不在隧道洞口的那條（洞口那一點載入時會被 fitTunnelApproaches 拉回洞口中心）
          const mv = A.k === 'G' && (B.k !== 'G' || A.id[0] === 'O') ? [A, b.ae, pb] : B.k === 'G' ? [B, b.be, pa] : A.k === 'S' && !atPortal(pa) ? [A, b.ae, pb] : [B, b.be, pa];
          snap(mv[0] as El, mv[1] as number, (mv[2] as number[])[0], (mv[2] as number[])[1]); n++; log.push(`對齊 ${(mv[0] as El).id} ${b.dxz} m @(${pa[0].toFixed(0)}, ${pa[1].toFixed(0)})`);
          continue;
        }
        if (A.k === 'S' && B.k === 'S') { const ya = endY(A, b.ae), yb = endY(B, b.be), pA = atPortal(endPt(A, b.ae)), pB = atPortal(endPt(B, b.be)), m = pA ? ya : pB ? yb : (ya + yb) / 2; if (!pA) regrade(A, b.ae, m); if (!pB) regrade(B, b.be, m); n++; log.push(`高架接高架 ${A.id}/${B.id} 高差 ${b.dy}`); }
        else if (A.k === 'S' || B.k === 'S') { const [S, se, O, oe] = A.k === 'S' ? [A, b.ae, B, b.be] : [B, b.be, A, b.ae]; const t = endY(O, oe); regrade(S, se, t); n++; log.push(`高架尾端漸變 ${S.id} → ${O.id} 高差 ${b.dy}`); }
      } else if (b.type === 'overlap') {
        if (A.k !== 'S' || !mark(A.id, b.ae)) continue;
        regrade(A, b.ae, b.by); n++; log.push(`高架尾端貼到 ${b.b} ${A.id} 高差 ${b.dy}`);
      } else if (b.type === 'deck-painted') {
        if (A.k !== 'S' || !mark(A.id, b.ae)) continue;
        const [x, z] = endPt(A, b.ae); regrade(A, b.ae, drawnTop(x, z) + 0.06, true); n++; log.push(`高架收到地面 ${A.id} 高差 ${b.dy}`);
      }
    }
    // 150 m 內兩個斷頭：補起來（同一條路、前後方向對得上）
    for (let i = 0; i < dang.length; i++) for (let j = i + 1; j < dang.length; j++) {
      const p = dang[i], q = dang[j]; if (p.road !== q.road) continue;
      const fx = q.x - p.x, fz = q.z - p.z, d = Math.hypot(fx, fz); if (d > 150 || d < 1) continue;
      if ((fx * p.ux + fz * p.uz) / d < 0.8 || -(fx * q.ux + fz * q.uz) / d < 0.8) continue;
      const A = el(p.el), B = el(q.el); if (!mark(A.id, p.end) || !mark(B.id, q.end)) continue;
      connect(A, p.end, B, q.end, M); n++;
    }
    // 地面路面接到比地形低的高架尾端、被地形蓋住：高架尾端抬到地面路面原本的高度（地面路面就不用往下接）
    const bur: any[] = []; for (const r of Object.values(report.roads) as any[]) bur.push(...r.buriedList);
    for (const b of bur) { const G = el(b.el); if (G.k !== 'G') continue; const L = G.ext.L as RLine;
      for (const ge of [0, 1]) { const [gx, gz] = endPt(G, ge); if (Math.hypot(gx - b.x, gz - b.z) > 30) continue;
        for (const S of EL) { if (S.k !== 'S') continue; for (const se of [0, 1]) { const [sx, sz] = endPt(S, se); if (Math.hypot(sx - gx, sz - gz) > 4 || !mark(S.id, se)) continue;
          const t = roadEndY(L, ge), dy = t - endY(S, se); if (dy < 0.3) continue;
          regrade(S, se, t); n++; log.push(`高架尾端抬到地面路面 ${S.id} → ${G.id} 高差 ${dy.toFixed(1)}`); } } } }
    if (!n) break;
  }
  writeStruct(); writeRoads('d03_broads.bin', M.body); writeRoads('d03_oroads.bin', M.outer);
  console.log('地面路面新增：本體', M.body.length - nB0, '外圈', M.outer.length - nO0);
  fs.writeFileSync('_audit/fix_log.txt', log.join('\n') + '\n');
}
main().catch((e) => { console.error(e); process.exit(1); });
