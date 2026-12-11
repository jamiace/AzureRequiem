// 46.55：七條主要道路的檢查（audit_main_roads.ts、fix_main_roads.ts 共用）：見 audit_main_roads.ts 的說明
import { EL, near, painted, drawnTop, type Hit } from './roadModel';
export type Ref = { id: number; hw: string; br: boolean; tu: boolean; one: boolean; p: number[] };
export function analyzeRoads(REF: Record<string, Ref[]>, quiet = false): { report: any; txt: string[] } {
  // 地圖範圍：有畫路的外接框（外圈道路資料的範圍）
  let X0 = 1e9, X1 = -1e9, Z0 = 1e9, Z1 = -1e9;
  for (const e of EL) if (e.k === 'G') for (let i = 0; i < e.x.length; i++) { X0 = Math.min(X0, e.x[i]); X1 = Math.max(X1, e.x[i]); Z0 = Math.min(Z0, e.z[i]); Z1 = Math.max(Z1, e.z[i]); }
  const inExt = (x: number, z: number, m = 0) => x > X0 + m && x < X1 - m && z > Z0 + m && z < Z1 - m;
  if (!quiet) console.log('路段', EL.length, '範圍', [X0, Z0, X1, Z1].map(Math.round));
  const report: any = { generated: new Date().toISOString(), extent: [X0, Z0, X1, Z1].map(Math.round), roads: {} };
  const txt: string[] = [];
  const r1 = (v: number) => Math.round(v * 10) / 10;
  for (const [name, refs] of Object.entries(REF)) {
    // 1) 參考線取樣：屬於這條路的路段、缺口
    const match = new Map<number, number>();
    const gaps: any[] = []; let refLen = 0, covLen = 0;
    const refEnds: number[][] = [];
    for (const R of refs) {
      const P = R.p, n = P.length / 2; refEnds.push([P[0], P[1]], [P[n * 2 - 2], P[n * 2 - 1]]);
      let run: any = null;
      const flush = () => { if (run && run.len >= 16) gaps.push(run); run = null; };
      for (let k = 0; k + 1 < n; k++) {
        const ax = P[k * 2], az = P[k * 2 + 1], dx = P[k * 2 + 2] - ax, dz = P[k * 2 + 3] - az, L = Math.hypot(dx, dz); if (L < 0.01) continue;
        for (let d = 0; d < L; d += 4) {
          const x = ax + dx * d / L, z = az + dz * d / L, st = Math.min(4, L - d);
          if (!inExt(x, z, 50)) { flush(); continue; }
          refLen += st;
          // 參考線在橋上：只認高架／橋（地面路面、底下平行的平面道路不算）；在隧道裡：只認隧道與引道
          const h = near(x, z, 8, dx, dz).filter((q) => { if (q.cos < 0.8) return false; const k = EL[q.ei].k, ge = EL[q.ei].ext;
            if (R.tu) return k === 'T' || k === 'A';
            if (R.br) return k === 'S' || (k === 'G' && ge.bridge) || k === 'T' || k === 'A';
            return true; });
          for (const q of h) match.set(q.ei, (match.get(q.ei) || 0) + st);
          let ok = h.length > 0;
          if (!ok) for (const [ox, oz] of [[0, 0], [6, 0], [-6, 0], [0, 6], [0, -6]]) if (painted(x + ox, z + oz)) { ok = true; break; }
          if (ok) { covLen += st; flush(); continue; }
          if (!run) run = { x: r1(x), z: r1(z), len: 0, osmWay: R.id, tunnel: R.tu, bridge: R.br, hw: R.hw };
          run.len += st; run.ex = r1(x); run.ez = r1(z);
        }
      }
      flush();
    }
    const members = [...match.entries()].filter(([ei, m]) => m >= Math.min(200, 0.5 * EL[ei].len) && m >= 0.3 * EL[ei].len).map(([ei]) => ei);
    const mem = new Set(members);
    // 2) 端點檢查
    const bps: any[] = [], seen = new Set<string>(); let dangling: any[] = [];
    const yAtHit = (h: Hit) => EL[h.ei].y(h.i, h.t);
    const addBp = (o: any) => { const key = [o.a, o.b].sort().join('|') + (o.type === 'gap-join' ? '' : '@' + Math.round(o.x / 4) + ',' + Math.round(o.z / 4)); if (seen.has(key)) return; seen.add(key); bps.push(o); };
    for (const ei of members) {
      const e = EL[ei], n = e.x.length;
      for (const end of [0, 1]) {
        const q = end ? n - 1 : 0, ex = e.x[q], ez = e.z[q], ye = e.y(end ? n - 2 : 0, end ? 1 : 0);
        if (!inExt(ex, ez, 200)) continue;
        const qi = end ? n - 2 : 1, ux = ex - e.x[qi], uz = ez - e.z[qi], uL = Math.hypot(ux, uz) || 1;
        const cand = near(ex, ez, 40).filter((h) => h.ei !== ei);
        // 頭尾相接
        let bestEnd: { ei: number; d: number; y: number; dot: number; oe: number } | null = null;
        for (const h of cand) { const o = EL[h.ei], m = o.x.length;
          for (const oe of [0, 1]) { const oq = oe ? m - 1 : 0, d = Math.hypot(o.x[oq] - ex, o.z[oq] - ez); if (d > 3) continue;
            const oi = oe ? m - 2 : 1, vx = o.x[oi] - o.x[oq], vz = o.z[oi] - o.z[oq], dot = (vx * ux + vz * uz) / ((Math.hypot(vx, vz) || 1) * uL);
            const sc = d - dot * 2; if (!bestEnd || sc < bestEnd.d - bestEnd.dot * 2) bestEnd = { ei: h.ei, d, y: o.y(oe ? m - 2 : 0, oe ? 1 : 0), dot, oe }; } }
        if (bestEnd && bestEnd.dot > 0.5) {
          const dh = ye - bestEnd.y;
          if (bestEnd.d > 0.5 || Math.abs(dh) > 0.3) addBp({ type: 'join', a: e.id, b: EL[bestEnd.ei].id, ae: end, be: bestEnd.oe, x: r1(ex), z: r1(ez), y: r1(ye), dxz: r1(bestEnd.d), dy: r1(dh) });
          continue;
        }
        // 端點落在別段路面上
        // 只算同一層的（高差 3 m 內）；高差更大的是上下交錯的路（橋下、橋上），不是接續
        const on = cand.filter((h) => h.d <= EL[h.ei].hw - 0.3 && Math.abs(ye - yAtHit(h)) <= 3);
        if (on.length) {
          let best: { h: Hit; dy: number } | null = null;
          for (const h of on) { const dy = ye - yAtHit(h); if (!best || Math.abs(dy) < Math.abs(best.dy)) best = { h, dy }; }
          if (best!.dy > 0.3) addBp({ type: 'overlap', a: e.id, b: EL[best!.h.ei].id, ae: end, bi: best!.h.i, bt: best!.h.t, by: r1(ye - best!.dy), x: r1(ex), z: r1(ez), y: r1(ye), dxz: r1(best!.h.d), dy: r1(best!.dy) });
          continue;
        }
        if (bestEnd) {      // 3 m 內有端點但方向不順（迴轉、路口）
          const dh = ye - bestEnd.y; if (bestEnd.d > 0.5 || Math.abs(dh) > 0.3) addBp({ type: 'join', a: e.id, b: EL[bestEnd.ei].id, ae: end, be: bestEnd.oe, ae: end, be: bestEnd.oe, x: r1(ex), z: r1(ez), y: r1(ye), dxz: r1(bestEnd.d), dy: r1(dh) });
          continue;
        }
        // 畫在地形上的路
        if (painted(ex, ez) || painted(ex + ux / uL * 4, ez + uz / uL * 4)) { const dy = ye - drawnTop(ex, ez); if (dy > 0.3) addBp({ type: 'deck-painted', a: e.id, b: 'P', ae: end, by: r1(ye - dy), x: r1(ex), z: r1(ez), y: r1(ye), dxz: 0, dy: r1(dy) }); continue; }
        // 30 m 內有另一段的端點：沒接上
        let gapEnd: { ei: number; d: number; y: number; oe: number } | null = null;
        // 對方的端點在前方（夾角 50° 內）、方向朝回來（接得上的那一段）
        for (const h of cand) { const o = EL[h.ei], m = o.x.length; for (const oe of [0, 1]) { const oq = oe ? m - 1 : 0, fx = o.x[oq] - ex, fz = o.z[oq] - ez, d = Math.hypot(fx, fz); if (d > 30) continue;
          const oi = oe ? m - 2 : 1, vx = o.x[oq] - o.x[oi], vz = o.z[oq] - o.z[oi], vl = Math.hypot(vx, vz) || 1;
          if (d > 0.5 && ((fx * ux + fz * uz) / (d * uL) < 0.64 || -(fx * vx + fz * vz) / (d * vl) < 0.64)) continue;
          if (!gapEnd || d < gapEnd.d) gapEnd = { ei: h.ei, d, y: o.y(oe ? m - 2 : 0, oe ? 1 : 0), oe }; } }
        if (gapEnd) { addBp({ type: 'gap-join', a: e.id, b: EL[gapEnd.ei].id, ae: end, be: gapEnd.oe, x: r1(ex), z: r1(ez), y: r1(ye), dxz: r1(gapEnd.d), dy: r1(ye - gapEnd.y) }); continue; }
        // 參考線本來就在這裡結束（路的終點）
        const atRefEnd = refEnds.some(([rx, rz]) => Math.hypot(rx - ex, rz - ez) < 40);
        dangling.push({ el: e.id, end, ux: r1(ux / uL * 100) / 100, uz: r1(uz / uL * 100) / 100, x: r1(ex), z: r1(ez), y: r1(ye), refEnd: atRefEnd });
      }
      // 高架線內部：貼地段 ↔ 架高段
      if (e.k === 'S') { const P = e.ext.P as Float32Array;
        for (let k = 1; k + 1 < n; k++) {
          const hugA = P[(k - 1) * 4 + 2] - P[(k - 1) * 4 + 3] < 0.6 && P[k * 4 + 2] - P[k * 4 + 3] < 0.6, hugB = P[k * 4 + 2] - P[k * 4 + 3] < 0.6 && P[(k + 1) * 4 + 2] - P[(k + 1) * 4 + 3] < 0.6;
          if (hugA === hugB) continue;
          const ya = e.y(k - 1, 1), yb = e.y(k, 0);
          if (Math.abs(ya - yb) > 0.3) addBp({ type: 'internal', a: e.id, b: e.id + '#' + k, x: r1(e.x[k]), z: r1(e.z[k]), y: r1(ya), dxz: 0, dy: r1(ya - yb) });
        } }
    }
    // 地面路面被畫出來的地形蓋住（翡翠細部區）
    const buried: any[] = [];
    for (const ei of members) { const e = EL[ei]; if (e.k !== 'G') continue; let run: any = null;
      for (let i = 0; i + 1 < e.x.length; i++) { const L = e.cum[i + 1] - e.cum[i];
        for (let d = 0; d < L; d += 12) { const t = d / Math.max(L, 1e-6), x = e.x[i] + (e.x[i + 1] - e.x[i]) * t, z = e.z[i] + (e.z[i + 1] - e.z[i]) * t, dy = drawnTop(x, z) - e.y(i, t);
          if (dy > 0.5) { if (!run) run = { el: e.id, x: r1(x), z: r1(z), len: 0, maxDy: 0 }; run.len += Math.min(12, L - d); run.maxDy = Math.max(run.maxDy, r1(dy)); }
          else if (run) { if (run.len >= 24) buried.push(run); run = null; } } }
      if (run && run.len >= 24) buried.push(run); }
    // 起訖點、長度
    let len = 0; const pts: number[][] = [];
    for (const ei of members) { const e = EL[ei]; len += e.len; pts.push([e.x[0], e.z[0]], [e.x[e.x.length - 1], e.z[e.z.length - 1]]); }
    let A = pts[0] || [0, 0], B = A;
    if (pts.length) { let best = -1; for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j += Math.max(1, (pts.length / 400) | 0)) { const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]); if (d > best) { best = d; A = pts[i]; B = pts[j]; } } }
    const kinds: Record<string, number> = {}; for (const ei of members) kinds[EL[ei].k] = (kinds[EL[ei].k] || 0) + 1;
    const bad = dangling.filter((d) => !d.refEnd);
    report.roads[name] = { memberIds: members.map((ei) => EL[ei].id), start: A.map(r1), end: B.map(r1), drawnLenKm: r1(len / 1000), refLenKm: r1(refLen / 1000), coveredKm: r1(covLen / 1000), members: members.length, kinds,
      breakpoints: bps.length, gaps: gaps.length, gapKm: r1(gaps.reduce((a, g) => a + g.len, 0) / 1000), buried: buried.length, danglingEnds: bad.length,
      bpList: bps.sort((p, q) => Math.max(Math.abs(q.dy), q.dxz) - Math.max(Math.abs(p.dy), p.dxz)), gapList: gaps.sort((p, q) => q.len - p.len), buriedList: buried, danglingList: dangling };
    const R = report.roads[name];
    txt.push(`== ${name}`, `  起點 ${R.start}  終點 ${R.end}  畫出來的中心線合計 ${R.drawnLenKm} km（${members.length} 段 ${JSON.stringify(kinds)}）  參考線（地圖內）${R.refLenKm} km、有畫 ${R.coveredKm} km`,
      `  斷點 ${bps.length}  缺口 ${gaps.length}（${R.gapKm} km）  地面路面被地形蓋住 ${buried.length}  沒接到東西的端點 ${bad.length}`);
    for (const b of R.bpList.slice(0, 60)) txt.push(`    斷點 ${b.type.padEnd(12)} ${b.a}→${b.b}  (${b.x}, ${b.y}, ${b.z})  水平 ${b.dxz} m  高差 ${b.dy} m`);
    for (const g of R.gapList.slice(0, 40)) txt.push(`    缺口 ${g.len.toFixed(0)} m  (${g.x}, ${g.z})→(${g.ex}, ${g.ez})  OSM way ${g.osmWay}${g.tunnel ? ' 隧道' : ''}${g.bridge ? ' 橋' : ''} ${g.hw}`);
    for (const g of buried.slice(0, 20)) txt.push(`    被蓋住 ${g.len.toFixed(0)} m  ${g.el} (${g.x}, ${g.z}) 最多 ${g.maxDy} m`);
    for (const d of bad.slice(0, 30)) txt.push(`    端點沒接 ${d.el} (${d.x}, ${d.y}, ${d.z})`);
    console.log(txt.slice(-3 - 0).join('\n'));
  }
  return { report, txt };
}
