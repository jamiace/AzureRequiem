// 46.74（導演：七條主要道路要「完整、平順」）：七條主要道路的縱斷面量測（每個方向一條鏈）。
//   參考中心線：ref.json（osm_main_roads.py，OSM route relation 的 way；單行道照點序、雙向道不分方向）。同一條路的 way 依端點接成「鏈」：
//   每一步挑轉彎最小的下一條 way（已用過的不再用），接不下去就換一條鏈。
//   沿每條鏈每 4 m 一點：挑出這一點畫出來的路面（roadModel：高架 S、地面立體路面 G、隧道 T、洞口引道 A；方向差 37° 內、離中心線 hw + 2 m 內；
//   好幾段時取和前一點高度最接近的那段），量路面高、路面寬內（該段自己的中心線兩側 −hw～hw 七點）畫出來的地形最高點、路中心的地形、
//   同一點其他同方向路面的高差（重疊）。
//   用法（esbuild 打包後在專案根目錄執行）：node mp.cjs REF_JSON OUT_JSON [道路名稱,…]
declare const process: any;
import * as fs from 'fs';
import { setupModel, EL, near, painted, drawnTop } from './roadModel';
import { D03_TUNNELS } from '../../src/world/d03Tunnels';
import { d03Struct } from '../../src/world/d03Geo';
import { D03 } from '../../src/world/terrain';
import { SHIMEN, inShimen } from '../../src/world/d03Shimen';
import { KEELUNG_R } from '../../src/world/d03Keelung';
import { HSINCHU_R } from '../../src/world/d03Hsinchu';
import { FEITSUI_R } from '../../src/world/d03Feitsui';

/** 地形種類：0 本體 72 m 粗格、1 本體細格、2 外圈 72 m、3 石門、4 基隆、5 新竹、6 翡翠（8 m 細部區） */
export function region(x: number, z: number): number {
  if (SHIMEN.ready && inShimen(x, z)) return 3;
  if (KEELUNG_R.d.ready && KEELUNG_R.inside(x, z)) return 4;
  if (HSINCHU_R.d.ready && HSINCHU_R.inside(x, z)) return 5;
  if (FEITSUI_R.d.ready && FEITSUI_R.inside(x, z) && FEITSUI_R.weight(x, z) > 0.99) return 6;
  if (Math.abs(x) < 64800 && Math.abs(z) < 64800) { const F = D03.fine, b = (F.nx - 1) * F.step; return x >= F.x0 && z >= F.z0 && x <= F.x0 + b && z <= F.z0 + b ? 1 : 0; }
  return 2;
}

const [refPath, outPath, only] = process.argv.slice(2);
type Way = { id: number; hw: string; br: boolean; tu: boolean; one: boolean; p: number[] };
const STEP = 4;

/** 一條路的 way 接成鏈：回傳每條鏈的點（x, z）與每點所屬 way 的橋／隧道旗標 */
export function chains(ways: Way[]): { p: number[][]; br: number[]; tu: number[]; ids: number[] }[] {
  const key = (x: number, z: number) => Math.round(x * 2) + ',' + Math.round(z * 2);
  // 每條 way 的可走方向：單行道只有正向；雙向道兩個方向都可以（同一條 way 只用一次）
  const out = new Map<string, { w: number; rev: boolean }[]>(), inc = new Map<string, number>();
  ways.forEach((w, i) => { const n = w.p.length / 2; if (n < 2) return;
    const a = key(w.p[0], w.p[1]), b = key(w.p[n * 2 - 2], w.p[n * 2 - 1]);
    (out.get(a) || out.set(a, []).get(a)!).push({ w: i, rev: false }); inc.set(b, (inc.get(b) || 0) + 1);
    if (!w.one) { (out.get(b) || out.set(b, []).get(b)!).push({ w: i, rev: true }); inc.set(a, (inc.get(a) || 0) + 1); } });
  const used = new Uint8Array(ways.length);
  const pts = (i: number, rev: boolean) => { const P = ways[i].p, n = P.length / 2, r: number[][] = []; for (let k = 0; k < n; k++) { const q = rev ? n - 1 - k : k; r.push([P[q * 2], P[q * 2 + 1]]); } return r; };
  const res: { p: number[][]; br: number[]; tu: number[]; ids: number[] }[] = [];
  // 起點：先挑沒有別條接進來的端點（路的頭），再挑剩下的
  const order = ways.map((w, i) => i).sort((a, b) => { const ka = key(ways[a].p[0], ways[a].p[1]), kb = key(ways[b].p[0], ways[b].p[1]); return (inc.get(ka) || 0) - (inc.get(kb) || 0); });
  const walk = (start: number, rev: boolean) => {
    const C = { p: [] as number[][], br: [] as number[], tu: [] as number[], ids: [] as number[] };
    let cur = start, r = rev;
    for (;;) {
      used[cur] = 1; const P = pts(cur, r), w = ways[cur];
      for (const q of P) { const l = C.p[C.p.length - 1]; if (l && Math.hypot(q[0] - l[0], q[1] - l[1]) < 0.05) continue; C.p.push(q); C.br.push(w.br ? 1 : 0); C.tu.push(w.tu ? 1 : 0); C.ids.push(w.id); }
      const m = P.length, ex = P[m - 1][0], ez = P[m - 1][1], ux = ex - P[m - 2][0], uz = ez - P[m - 2][1], ul = Math.hypot(ux, uz) || 1;
      let best = -1, bestR = false, bc = 0.5;
      for (const o of out.get(key(ex, ez)) || []) { if (used[o.w]) continue; const Q = pts(o.w, o.rev), vx = Q[1][0] - Q[0][0], vz = Q[1][1] - Q[0][1], c = (vx * ux + vz * uz) / ((Math.hypot(vx, vz) || 1) * ul); if (c > bc) { bc = c; best = o.w; bestR = o.rev; } }
      if (best < 0) break;
      cur = best; r = bestR;
    }
    return C;
  };
  for (const i of order) { if (used[i]) continue;
    // 往回接：這條的起點有沒有沒用過的 way 接進來（把鏈的頭往前延伸）——簡單做法：先從這條往前走，再從反方向找前段
    res.push(walk(i, false)); }
  // 把「A 的尾 = B 的頭」而且方向順的鏈接起來
  let merged = true;
  while (merged) { merged = false;
    for (let a = 0; a < res.length && !merged; a++) for (let b = 0; b < res.length && !merged; b++) { if (a === b) continue;
      const A = res[a], B = res[b], ae = A.p[A.p.length - 1], bs = B.p[0]; if (Math.hypot(ae[0] - bs[0], ae[1] - bs[1]) > 0.6 || A.p.length < 2 || B.p.length < 2) continue;
      const ux = ae[0] - A.p[A.p.length - 2][0], uz = ae[1] - A.p[A.p.length - 2][1], vx = B.p[1][0] - bs[0], vz = B.p[1][1] - bs[1];
      if ((ux * vx + uz * vz) / ((Math.hypot(ux, uz) || 1) * (Math.hypot(vx, vz) || 1)) < 0.5) continue;
      // 接點只能是兩條鏈唯一的接法（同一點有別的鏈也從這裡出發時，挑最順的——這裡只接第一個找到的）
      A.p.push(...B.p.slice(1)); A.br.push(...B.br.slice(1)); A.tu.push(...B.tu.slice(1)); A.ids.push(...B.ids.slice(1)); res.splice(b, 1); merged = true; } }
  return res;
}

function polyLen(p: number[][]) { let L = 0; for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return L; }

async function main() {
  (globalThis as any).__AZR_MAINPROF = process.env.AZR_MAINPROF || 'on'; (globalThis as any).__AZR_MAINPROF_DBG = 1;      // off：不套用設計縱斷面（量「修改前」）
  await setupModel();
  const REF: Record<string, Way[]> = JSON.parse(fs.readFileSync(refPath, 'utf8'));
  let X0 = 1e9, X1 = -1e9, Z0 = 1e9, Z1 = -1e9;
  for (const e of EL) if (e.k === 'G') for (let i = 0; i < e.x.length; i++) { X0 = Math.min(X0, e.x[i]); X1 = Math.max(X1, e.x[i]); Z0 = Math.min(Z0, e.z[i]); Z1 = Math.max(Z1, e.z[i]); }
  const inExt = (x: number, z: number) => x > X0 + 50 && x < X1 - 50 && z > Z0 + 50 && z < Z1 - 50;
  // 大條隧道的洞口（挖洞範圍內不量地形間距）
  const portals: number[][] = []; D03_TUNNELS.forEach((T) => { const P = T.pts, n = P.length / 3; portals.push([P[0], P[1]], [P[n * 3 - 3], P[n * 3 - 2]]); });
  const nearPortal = (x: number, z: number) => portals.some((p) => Math.hypot(p[0] - x, p[1] - z) < 40);
  const out: any = { generated: new Date().toISOString(), roads: {}, el: {} };
  const ELS = new Set<any>();
  for (const [name, ways] of Object.entries(REF)) {
    if (only && !only.split(',').includes(name)) continue;
    const CH = chains(ways), res: any[] = [];
    for (const C of CH) {
      const L = polyLen(C.p); if (L < 40) continue;
      // 沿鏈每 4 m 一點
      const cum = [0]; for (let i = 1; i < C.p.length; i++) cum.push(cum[i - 1] + Math.hypot(C.p[i][0] - C.p[i - 1][0], C.p[i][1] - C.p[i - 1][1]));
      const S: number[][] = [];      // [s, x, z, y|NaN, kind(0 S 1 G 2 T 3 A 4 P 5 none), el, gC, gD, br, tu, dbl, hw, region, se, fixed, elev, ub, lb, pin, co]
      let prevY: number | null = null, k = 0, inside = false, miss = 0;
      for (let s = 0; s <= L; s += STEP) {
        while (k < C.p.length - 2 && cum[k + 1] < s) k++;
        const sl = cum[k + 1] - cum[k] || 1, t = Math.min(1, (s - cum[k]) / sl), dx = (C.p[k + 1][0] - C.p[k][0]) / sl, dz = (C.p[k + 1][1] - C.p[k][1]) / sl;
        const x = C.p[k][0] + dx * sl * t, z = C.p[k][1] + dz * sl * t;
        if (!inExt(x, z)) { if (inside) prevY = null; inside = false; continue; }
        inside = true;
        const tu = C.tu[k + 1], br = C.br[k + 1];
        const h0 = near(x, z, 14, dx, dz).filter((q) => { const e = EL[q.ei]; if (q.cos < 0.8 || q.d > e.hw + 2) return false;
          if (q.d > 1 && ((q.i === 0 && q.t <= 0) || (q.i === e.x.length - 2 && q.t >= 1))) return false;      // 線頭尾外面（投影夾在端點）不算
          return true; });
        // OSM 標隧道的地方只看隧道、引道（地圖裡沒做成隧道的短隧道：照一般路）
        const tuH = h0.filter((q) => EL[q.ei].k === 'T' || EL[q.ei].k === 'A');
        const hits = tu && tuH.length ? tuH : h0.filter((q) => { const e = EL[q.ei]; return e.k !== 'T' || q.d < e.hw - 1; });
        const all = hits.map((q) => ({ q, e: EL[q.ei], y: EL[q.ei].y(q.i, q.t) }));
        let best: any = null;
        for (const a of all) { const sc = Math.abs(a.y - (prevY ?? a.y)) + a.q.d * 0.05 + (br && a.e.k === 'G' && !a.e.ext.bridge ? 3 : 0); if (!best || sc < best.sc) best = { ...a, sc }; }
        let y = NaN, kind = 5, el = '', hw = 0, ox = x, oz = z;
        if (best && (prevY === null || Math.abs(best.y - prevY) < 15)) { y = best.y; kind = { S: 0, G: 1, T: 2, A: 3 }[best.e.k as 'S']; el = best.e.id; hw = best.e.hw; ox = best.q.px; oz = best.q.pz; prevY = y; }
        else if (prevY !== null && !tu) {      // 參考線偏離畫出來的路（離中心線 hw + 2 m 以外）：20 m 內同方向、和前一點高差 2 m 內的路面
          let b2: any = null;
          for (const q of near(x, z, 20, dx, dz)) { const e = EL[q.ei]; if (q.cos < 0.8 || e.k === 'T' || q.d > e.hw + 8) continue; const yy = e.y(q.i, q.t); if (Math.abs(yy - prevY) < 2 && (!b2 || q.d < b2.q.d)) b2 = { q, e, y: yy }; }
          if (b2) { best = b2; y = b2.y; kind = { S: 0, G: 1, T: 2, A: 3 }[b2.e.k as 'S']; el = b2.e.id; hw = b2.e.hw; ox = b2.q.px; oz = b2.q.pz; prevY = y; }
        }
        if (kind === 5 && painted(x, z)) { kind = 4; y = drawnTop(x, z) + 0.05; prevY = y; el = 'P'; hw = 6; }
        if (kind === 5) { if (++miss > 10) prevY = null; } else miss = 0;      // 40 m 都接不上：不再跟前一點比高度（不會一路卡住）
        // 地形：該段中心線兩側 −hw～hw 七點最高（隧道、引道、洞口附近不量）
        let gD = NaN, gT = NaN; const gC = drawnTop(ox, oz);
        // 地面立體路面（G）是傾斜的（兩側各自貼地形）：間距 = 那個橫向位置的路面高 − 地形，換算成「中心高 − 地形最高點」的等效值
        if ((kind <= 1 || kind === 3) && !nearPortal(x, z)) { const e = best.e, i = best.q.i; let ex = e.x[i + 1] - e.x[i], ez = e.z[i + 1] - e.z[i]; const el2 = Math.hypot(ex, ez) || 1; ex /= el2; ez /= el2;
          let yl = y, yr = y, sx = -ez, sz = ex;
          if (e.k === 'G') { e.y(best.q.i, best.q.t); const ls = e.ext.ls; yl = ls[0]; yr = ls[1]; if (ls[2] * sx + ls[3] * sz < 0) { yl = ls[1]; yr = ls[0]; } }
          gD = -1e9; gT = -1e9; for (let o = -3; o <= 3; o++) { const f = (o / 3) * (hw - 0.3), yo = yl + (yr - yl) * (o + 3) / 6, g = drawnTop(ox + sx * f, oz + sz * f); gD = Math.max(gD, g - yo + y); gT = Math.max(gT, g); } }
        // 重疊：同一點另一段同方向路面（不是選到的那段），點在它的路面寬內、高差 0.3～8 m
        let dbl = 0;
        if (best) for (const a of all) if (a.e !== best.e && a.q.d < a.e.hw - 0.5 && Math.abs(a.y - y) > 0.3 && Math.abs(a.y - y) < 8 && a.e.k !== 'T') { dbl = Math.max(dbl, Math.abs(a.y - y)); }
        // 設計用：在那段上的弧長、固定（隧道、引道、46.69 台64 兩端的新線）、高架（S 架高段）、交叉的上下限、平面交叉
        let se = 0, fixed = 0, elev = 0, ub = NaN, lb = NaN, pin = NaN;
        if (best) { const e = best.e, q = best.q; se = e.cum[q.i] + (e.cum[q.i + 1] - e.cum[q.i]) * q.t;
          if (e.k === 'T') fixed = 1;
          if (e.k === 'S') { const l = d03Struct().lines[e.ext.li] as any, P = e.ext.P as Float32Array, i = q.i; if (l.reach) fixed = 1;
            if (!(P[i * 4 + 2] - P[i * 4 + 3] < 0.6 && P[i * 4 + 6] - P[i * 4 + 7] < 0.6)) elev = 1; }
          ELS.add(best.e);
          // 交叉：別段路面（不同方向）蓋過這一點：保持原本的上下距離（最多 10 m）；高差 1.5 m 內的地面路面（平面交叉）：釘在原本的高度
          for (const h of near(x, z, 2, dx, dz)) { const o = EL[h.ei]; if (o === e || o.k === 'T' || h.d > o.hw - 0.5 || h.cos > 0.8) continue;
            const yo = o.y(h.i, h.t), dy = yo - y;
            if (dy >= 1.5) ub = Math.min(isNaN(ub) ? 1e9 : ub, yo - Math.min(dy, 10));
            else if (dy <= -1.5) lb = Math.max(isNaN(lb) ? -1e9 : lb, yo + Math.min(-dy, 10));
            else if (o.k === 'G') pin = yo; } }
        // 同一點同方向、路面寬蓋住這一點的其他段（重疊的段、併入的匝道；高差 4 m 內；引道和疊在下面的地面路是同一條路，高差 30 m 內）：設計時一起改（[id, 弧長]）
        const co: any[] = [];
        if (best) for (const a of all) if (a.e !== best.e && a.e.k !== "T" && a.q.d < a.e.hw - 0.5 && Math.abs(a.y - y) < (a.e.k === 'A' ? 30 : 4)) { const e = a.e, q = a.q; co.push(e.id, +(e.cum[q.i] + (e.cum[q.i + 1] - e.cum[q.i]) * q.t).toFixed(2)); ELS.add(e); }
        S.push([s, +x.toFixed(1), +z.toFixed(1), +y.toFixed(3), kind, el as any, +gC.toFixed(3), +gD.toFixed(3), br, tu, +dbl.toFixed(2), hw, region(x, z), +se.toFixed(2), fixed, elev, +ub.toFixed(2), +lb.toFixed(2), +pin.toFixed(2), co as any, +gT.toFixed(3)]);
      }
      if (S.length < 10) continue;
      res.push({ len: L, ids: [...new Set(C.ids)], start: C.p[0], end: C.p[C.p.length - 1], S });
    }
    res.sort((a, b) => b.len - a.len);
    out.roads[name] = res;
    console.log(name, '鏈', res.length, res.slice(0, 6).map((c) => (c.len / 1000).toFixed(1) + 'km').join(' '));
  }
  // 選到的每一段：種類、在哪個陣列的第幾條、辨認用的簽名（點數、頭、尾）、半寬、長度、中心線
  for (const e of ELS) { const n = e.x.length, sig = [n, +e.x[0].toFixed(3), +e.z[0].toFixed(3), +e.x[n - 1].toFixed(3), +e.z[n - 1].toFixed(3)];
    const o: any = { k: e.k, sig, hw: e.hw, len: e.len, x: Array.from(e.x, (v: number) => +v.toFixed(2)), z: Array.from(e.z, (v: number) => +v.toFixed(2)) };
    if (e.k === 'G') { o.which = e.ext.which; o.li = e.ext.li; o.bridge = e.ext.bridge ? 1 : 0; }
    if (e.k === 'A') { o.bi = e.ext.tunnel; o.e = e.ext.end; }
    if (e.k === 'S') { o.li = e.ext.li; const l = d03Struct().lines[e.ext.li] as any; o.reach = l.reach || 0; o.wall = l.wall || 0; o.kind = l.kind; o.P = Array.from(e.ext.P as Float32Array, (v: number) => +v.toFixed(3)); }
    out.el[e.id] = o; }
  // 所有高架／路面線（接到設計過的段的匝道，main_design.py 照新高度改端點）
  out.allS = EL.filter((e) => e.k === 'S').map((e) => ({ id: e.id, hw: e.hw, P: Array.from(e.ext.P as Float32Array, (v: number) => +v.toFixed(3)), kind: e.ext.kind }));
  fs.writeFileSync(outPath, JSON.stringify(out));
}
main().catch((e) => { console.error(e); process.exit(1); });
