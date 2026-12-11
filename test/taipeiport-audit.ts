// 46.62：台北港（八里）岸橋與貨櫃擺放的檢查（無頭 node；不開瀏覽器）。
//   npx esbuild test/taipeiport-audit.ts --bundle --platform=node --format=cjs --outfile=dist/tp-audit.cjs --loader:.json=json --loader:.mp3=base64 --loader:.jpg=dataurl --loader:.png=dataurl --loader:.webp=dataurl --loader:.glb=binary --loader:.bin=binary --loader:.ktx2=empty --log-level=warning
//   node dist/tp-audit.cjs [擺放輸出.json]（FAIL=1：有問題就結束碼 1）
//   - 岸橋：四隻腳的到岸距離（要在陸上）、吊臂前端（局部 z = 40、60 m）要在水面上
//   - 貨櫃：每一排（一個 40 呎格位 × 堆高）的底面（24.4 × 4.9 m）壓到水面、本體街巷、建築、機場鋪面的數量（要 0）；
//     中心落在 OSM 貨櫃場範圍（tools/d03_port/taipei_port.py 的 TP_YARD_POLYS）的比例
//   - 擺放輸出（岸橋、每排的中心與方向）給 tools/d03_port/photo_audit.py 比對航照上的貨櫃
//   - 46.63：相鄰岸橋不互相重疊（中心距 ≥ 22 m）、夜間光圈數等於岸橋數
//   FAIL=1 時有壓到水、路、建築、跑道、岸橋不在岸上或互相重疊就結束碼 1。
declare const process: any; declare const require: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { insideBuilding } from '../src/render/Buildings';
import { Port03, PORT_K } from '../src/render/Port03';
import { d03ShoreDist } from '../src/world/d03Water';
import { onAirportPavement } from '../src/world/d03AirportMask';
import { loadRoadLines } from '../src/render/OuterRoads';
import { U_D3CRN, U_D3CR } from '../src/render/d03Tex';
import * as TPD from '../src/world/d03TaipeiPort';

(async () => {
  const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
  const sim = new Sim(r);
  const port = new Port03(() => {});
  port.group.updateMatrixWorld(true);
  // ---- 岸橋（夜間燈頭和岸橋同一套矩陣）
  const cranes: number[][] = [];
  const lamps = port.group.children.find((o) => o.name === 'craneLamps') as THREE.InstancedMesh | undefined;
  const M = new THREE.Matrix4();
  if (lamps) for (let i = 0; i < lamps.count; i++) { lamps.getMatrixAt(i, M); const e = M.elements; cranes.push([e[12], e[14], Math.atan2(e[8], e[10])]); }
  // ---- 貨櫃：containerYard 的頂面（aC.w 的整數部分 = 0），一個頂面 = 同一列裡同高度的連續幾排
  const stacks: number[][] = [];
  for (const o of port.group.children) {
    if (o.name !== 'containerYard') continue;
    const g = (o as THREE.Mesh).geometry, P = g.getAttribute('position'), C = g.getAttribute('aC');
    for (let b = 0; b < P.count; b += 4) {
      if (Math.floor(C.getW(b) + 0.001) !== 0) continue;
      const n = Math.round(C.getX(b + 2) - C.getX(b)); if (n <= 0) continue;
      const x0 = P.getX(b), z0 = P.getZ(b), x1 = P.getX(b + 1), z1 = P.getZ(b + 1), x3 = P.getX(b + 3), z3 = P.getZ(b + 3);
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        stacks.push([(x0 + x1) / 2 + (x3 - x0) * t, (z0 + z1) / 2 + (z3 - z0) * t, Math.atan2(z1 - z0, x1 - x0), C.getZ(b), P.getY(b)]);
      }
    }
  }
  // ---- 本體街巷（線段的空間格）
  const L = (await loadRoadLines('body')) || [];
  const RC = 64, rg = new Map<number, number[]>();
  const segs: number[] = [];
  for (const l of L) { const p = l.p; for (let k = 0; k + 3 < p.length; k += 2) {
    const s = segs.length / 5; segs.push(p[k], p[k + 1], p[k + 2], p[k + 3], l.hw);
    const x0 = Math.min(p[k], p[k + 2]) - l.hw, x1 = Math.max(p[k], p[k + 2]) + l.hw, z0 = Math.min(p[k + 1], p[k + 3]) - l.hw, z1 = Math.max(p[k + 1], p[k + 3]) + l.hw;
    if (x1 < -14000 || x0 > 0 || z1 < -2000 || z0 > 14000) continue;
    for (let gz = Math.floor(z0 / RC); gz <= Math.floor(z1 / RC); gz++) for (let gx = Math.floor(x0 / RC); gx <= Math.floor(x1 / RC); gx++) { const key = gx * 65536 + gz; let a = rg.get(key); if (!a) rg.set(key, (a = [])); a.push(s); }
  } }
  const onRoad = (x: number, z: number) => {
    const a = rg.get(Math.floor(x / RC) * 65536 + Math.floor(z / RC)); if (!a) return false;
    for (const s of a) { const o = s * 5, ax = segs[o], az = segs[o + 1], bx = segs[o + 2], bz = segs[o + 3], hw = segs[o + 4];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz, t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
      if ((x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2 < hw * hw) return true; }
    return false;
  };
  // ---- OSM 貨櫃場（產生器存在資料檔裡；舊版沒有就讀 _geo 的 OSM 另存檔）
  let polys: number[][] = (TPD as any).TP_YARD_POLYS || [];
  const fs = require('fs');
  if (!polys.length && fs.existsSync('D:/Azure_Requiem/_geo/taipeiport/yard_polys.json')) polys = JSON.parse(fs.readFileSync('D:/Azure_Requiem/_geo/taipeiport/yard_polys.json', 'utf8'));
  const inPoly = (x: number, z: number) => polys.some((p) => { let ins = false; const n = p.length / 2; for (let a = 0, b = n - 1; a < n; b = a++) { const za = p[a * 2 + 1], zb = p[b * 2 + 1]; if ((za > z) !== (zb > z) && x < p[a * 2] + (p[b * 2] - p[a * 2]) * (z - za) / (zb - za)) ins = !ins; } return ins; });
  // ---- 貨櫃檢查：每排底面的中心＋四角＋兩邊中點
  const HL = 6.1 * PORT_K, HW = 1.25 * PORT_K;
  let wet = 0, road = 0, bld = 0, rwy = 0, inY = 0, cont = 0;
  for (const s of stacks) {
    const [x, z, a, lv] = s, ux = Math.cos(a), uz = Math.sin(a), vx = -uz, vz = ux;
    const pts = [[0, 0], [-HL, -HW], [HL, -HW], [-HL, HW], [HL, HW], [0, -HW], [0, HW]].map(([u, v]) => [x + ux * u + vx * v, z + uz * u + vz * v]);
    if (pts.some(([px, pz]) => d03ShoreDist(px, pz) < 0)) wet++;
    if (pts.some(([px, pz]) => onRoad(px, pz))) road++;
    if (pts.some(([px, pz]) => insideBuilding(px, pz))) bld++;
    if (pts.some(([px, pz]) => onAirportPavement(px, pz))) rwy++;
    if (inPoly(x, z)) inY++;
    cont += lv;
  }
  // ---- 岸橋檢查
  let badC = 0; const cr: string[] = [];
  for (const [x, z, yaw] of cranes) {
    const c = Math.cos(yaw), s = Math.sin(yaw), W = (lx: number, lz: number) => d03ShoreDist(x + lx * c + lz * s, z - lx * s + lz * c);
    const legsW = Math.min(W(-9, 0), W(9, 0)), legsL = Math.min(W(-9, -30), W(9, -30)), tip = Math.max(W(0, 40), W(0, 60));
    if (!(legsW > 0 && legsL > 0 && tip < 0)) badC++;
    cr.push(`(${x.toFixed(0)},${z.toFixed(0)}) 海側腳 ${legsW.toFixed(1)} 陸側腳 ${legsL.toFixed(1)} 吊臂 ${tip.toFixed(1)}`);
  }
  // 46.63（導演：「放13 座」）：相鄰岸橋不互相重疊。岸橋沿岸線方向半寬 11 m（腳 ±9 m＋腳寬、機房 ±6 m），兩座中心距 < 22 m 就算重疊；夜間光圈數要等於岸橋數
  let minGap = Infinity, overlap = 0;
  for (let i = 0; i < cranes.length; i++) for (let j = i + 1; j < cranes.length; j++) { const d = Math.hypot(cranes[i][0] - cranes[j][0], cranes[i][1] - cranes[j][1]); minGap = Math.min(minGap, d); if (d < 22) overlap++; }
  if (U_D3CRN.value !== cranes.length) badC++;
  console.log('岸橋', cranes.length, '座；光圈', U_D3CRN.value, '；不在岸上（腳在水裡或吊臂不在水上）', badC, '；相鄰最近', minGap.toFixed(1), 'm、重疊', overlap);
  for (const l of cr) console.log('  ', l);
  console.log('貨櫃排', stacks.length, '個貨櫃', cont, '｜壓到水面', wet, '道路', road, '建築', bld, '機場鋪面', rwy, '｜在 OSM 貨櫃場內', inY, `(${(100 * inY / Math.max(1, stacks.length)).toFixed(1)}%)`, '場數', polys.length);
  const out = process.argv[2];
  if (out) fs.writeFileSync(out, JSON.stringify({ cranes, stacks }));
  const fail = wet + road + bld + rwy + badC + overlap > 0;
  if (fail && process.env.FAIL) { console.log('FAIL'); process.exit(1); }
  process.exit(0);
})();
