// 46.69（導演：觀音山隧道南北兩端的台64「越來越奇怪」）：觀音山隧道兩端台64的縱斷面（路面高、底下的地形、洞門位置、坡度）。
//   用 roadModel（和遊戲同一份資料、同一套高度算法）重建畫出來的路面，沿 OSM 台64 的中心線（四個方向：北端東行／西行、南端東行／西行）
//   每 4 m 取一點：挑出這一點的路面（高架 S、地面立體路面 G、隧道 T；有好幾段時取和前一點高度最接近的那段），量路面高、路中心與兩側的地形、
//   隧道的封閉段／露天段（地形挖洞照 d03Tex 的 d3TunnelCut：露天段路面以上全部挖掉）。
//   用法（esbuild 打包後在專案根目錄執行）：node t64p.cjs OSM_JSON OUT_JSON
//     OSM_JSON：Overpass 抓的台64 道路（way，out tags geom），見 _geo/t64/osm_t64.json
declare const process: any;
import * as fs from 'fs';
import { setupModel, EL, near, painted, drawnTop } from './roadModel';
import { D03_TUNNELS } from '../../src/world/d03Tunnels';
import { tunnelOpenLen } from '../../src/world/tunnel';
import { TUN_ALL } from '../../src/render/d03Tex';
import { d03Struct } from '../../src/world/d03Geo';

const [osmPath, outPath] = process.argv.slice(2);
const LAT0 = 25.178, LON0 = 121.41, COS0 = Math.cos((LAT0 * Math.PI) / 180);
const W = (lon: number, lat: number): [number, number] => [(lon - LON0) * 111320 * COS0 * 2, -(lat - LAT0) * 111320 * 2];

/** 四個方向：洞口外的 OSM way（從洞口往外排）、隧道第幾管、洞口在隧道的頭（0）還是尾（1） */
const CHAINS = [
  { name: '北端 東行（八里 → 隧道南管）', end: 'N', bore: 0, e: 0, ways: [370728774, 106492938], tieU: 2502 },
  { name: '北端 西行（隧道北管 → 八里）', end: 'N', bore: 1, e: 1, ways: [106488995, 370728775], tieU: 2701 },
  { name: '南端 東行（隧道南管 → 五股）', end: 'S', bore: 0, e: 1, ways: [106759023, 996243249, 136984598, 136984600, 996243254, 136984595, 996243271, 996243270, 996243264], tieU: 2897 },
  { name: '南端 西行（五股 → 隧道北管）', end: 'S', bore: 1, e: 0, ways: [136984602, 996243250, 136984591, 136984605, 136984590, 106759038, 996243269, 996243266, 996243268], tieU: 2612 },
];
const OUT_LEN = +(process.env.T64_OUT || 3600), IN_LEN = 900, STEP = 4;

function polyLen(p: number[][]) { let L = 0; for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return L; }
function at(p: number[][], s: number): [number, number, number, number] {
  let acc = 0;
  for (let i = 1; i < p.length; i++) {
    const L = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    if (acc + L >= s || i === p.length - 1) { const t = L > 0 ? Math.min(1, Math.max(0, (s - acc) / L)) : 0; return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t, (p[i][0] - p[i - 1][0]) / (L || 1), (p[i][1] - p[i - 1][1]) / (L || 1)]; }
    acc += L;
  }
  return [p[0][0], p[0][1], 1, 0];
}

const HWD = 12.5;
/** d03Tex 地形挖洞（d3TunnelCut）在洞口座標 al 處的路面高（著色器用的二次式）；不在挖洞範圍回傳 null */
function cutDeck(bi: number, e: number, x: number, z: number): number | null {
  const p = TUN_ALL.find((q) => q.bi === bi && q.e === e); if (!p) return null;
  const [A, B, , D] = p.v, al = (x - A.x) * B.x + (z - A.y) * B.y, cl = B.z - Math.floor(B.z / 10000) * 10000;
  if (al < -Math.max(D.w, 1.5) || al > cl) return null;
  const ap = Math.max(al, 0); return A.z + ap * (D.x + ap * D.y);
}

async function main() {
  await setupModel();
  const osm = JSON.parse(fs.readFileSync(osmPath, 'utf8'));
  const ways = new Map<number, { g: number[][]; br: boolean }>();
  for (const e of osm.elements) if (e.type === 'way' && e.geometry) ways.set(e.id, { g: e.geometry.map((g: any) => W(g.lon, g.lat)), br: !!e.tags?.bridge && e.tags.bridge !== 'no' });
  const wallOf = (id: string) => { const e = EL.find((q) => q.id === id); return e && e.k === 'S' ? (d03Struct().lines[e.ext.li] as any).wall || 0 : 0; };
  const out: any = { generated: new Date().toISOString(), chains: [] };
  for (const C of CHAINS) {
    const T = D03_TUNNELS[C.bore], TP = T.pts, tn = TP.length / 3;
    const portal = C.e ? [TP[tn * 3 - 3], TP[tn * 3 - 2], TP[tn * 3 - 1]] : [TP[0], TP[1], TP[2]];
    // 洞口外：從洞口往外接起來（每段記是不是 OSM 的橋）
    const outP: number[][] = [[portal[0], portal[1]]], outB: boolean[] = [false];
    for (const id of C.ways) {
      const w = ways.get(id); if (!w) throw new Error('沒有 way ' + id);
      let g = w.g; const last = outP[outP.length - 1];
      if (Math.hypot(g[g.length - 1][0] - last[0], g[g.length - 1][1] - last[1]) < Math.hypot(g[0][0] - last[0], g[0][1] - last[1])) g = [...g].reverse();
      for (const q of g) if (Math.hypot(q[0] - outP[outP.length - 1][0], q[1] - outP[outP.length - 1][1]) > 0.5) { outP.push(q); outB.push(w.br); }
    }
    const brAt = (s: number) => { let acc = 0; for (let i = 1; i < outP.length; i++) { acc += Math.hypot(outP[i][0] - outP[i - 1][0], outP[i][1] - outP[i - 1][1]); if (acc >= s) return outB[i]; } return outB[outB.length - 1]; };
    // 洞口裡：隧道中心線（從洞口往裡）
    const inP: number[][] = []; for (let j = 0; j < tn; j++) { const k = C.e ? tn - 1 - j : j; inP.push([TP[k * 3], TP[k * 3 + 1]]); }
    const [o0, o1] = tunnelOpenLen(C.bore), openLen = C.e ? o1 : o0;
    const cut = (T.cut ? T.cut[C.e] : 150);
    const samples: any[] = [];
    let prevY: number | null = portal[2];
    const outL = Math.min(OUT_LEN, polyLen(outP)), inL = Math.min(IN_LEN, polyLen(inP));
    const tunEl = EL.find((q) => q.id === 'T' + C.bore)!, tei = EL.indexOf(tunEl);
    // 隧道裡：照隧道路面；露天段＋挖洞範圍記著色器挖洞的路面高（cd）
    for (let s = inL; s > 0; s -= STEP) {
      const [x, z] = at(inP, s);
      const h = near(x, z, 2).filter((q) => q.ei === tei)[0];
      const y = h ? tunEl.y(h.i, h.t) : portal[2];
      samples.push({ s, x, z, y, el: 'T' + C.bore, k: s < openLen ? 'To' : 'Tc', g: drawnTop(x, z), gd: null, br: 0, cd: cutDeck(C.bore, C.e, x, z), all: [] });
    }
    prevY = portal[2];
    for (let s = 0; s <= outL; s += STEP) {
      const [x, z, dx, dz] = at(outP, s);
      const hits = near(x, z, 14, dx, dz).filter((q) => q.cos > 0.8 && EL[q.ei].k !== 'T' && q.d < EL[q.ei].hw + 6 && !(q.d > 1 && ((q.i === 0 && q.t <= 0) || (q.i === EL[q.ei].x.length - 2 && q.t >= 1))));      // 線頭尾外面（投影夾在端點）不算
      const all = hits.map((q) => ({ el: EL[q.ei].id, k: EL[q.ei].k, y: EL[q.ei].y(q.i, q.t), d: q.d }));
      let best: any = null;
      for (const a of all) { const sc = Math.abs(a.y - (prevY ?? a.y)) + a.d * 0.05; if (!best || sc < best.sc) best = { ...a, sc }; }
      let y: number | null = null, el = '', k = 'none';
      if (best && Math.abs(best.y - (prevY ?? best.y)) < 12) { y = best.y; el = best.el; k = best.k; prevY = y;
        if (k === 'S') { const e = EL.find((q) => q.id === el)!, h = hits.find((q) => EL[q.ei].id === el)!, P = e.ext.P as Float32Array, i = h.i;
          const hug = P[i * 4 + 2] - P[i * 4 + 3] < 0.6 && P[i * 4 + 6] - P[i * 4 + 7] < 0.6; k = hug ? 'Sh' : wallOf(el) ? 'Sw' : 'S'; } }
      else if (painted(x, z)) { k = 'P'; y = drawnTop(x, z) + 0.05; prevY = y; el = 'P'; }
      // 地形：路中心、路面寬內（-hw～hw 五點）最高
      const nx = -dz, nz = dx; let gd = -1e9; for (const o of [-HWD, -HWD / 2, 0, HWD / 2, HWD]) gd = Math.max(gd, drawnTop(x + nx * o, z + nz * o));
      const rch = k === 'S' ? (d03Struct().lines[EL.find((q) => q.id === el)!.ext.li] as any).reach || 0 : 0;
      samples.push({ s: -s, x, z, y, el, k, rch, g: drawnTop(x, z), gd, br: brAt(s) ? 1 : 0, cd: cutDeck(C.bore, C.e, x, z), all });
    }
    samples.sort((a, b) => a.s - b.s);
    out.chains.push({ name: C.name, end: C.end, bore: C.bore, e: C.e, portal, openLen, cut, tunnelLen: tunEl.len, tieU: C.tieU, samples });
  }
  fs.writeFileSync(outPath, JSON.stringify(out));
  console.log('寫出', outPath);
}
main().catch((e) => { console.error(e); process.exit(1); });
