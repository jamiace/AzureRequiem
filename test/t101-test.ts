// 46.58：台北 101 可破壞（導演：10 發普通飛彈；部分焦黑、不是整棟黑）。無畫面模擬：
//   第 1～9 發不倒、第 10 發倒；每發的焦黑斑寫進著色器的 uniform（局部座標、在爆點的外牆上）；倒塌後碰撞降到瓦礫堆；reset 後恢復。
//   用法：和 colaudit 一樣用 esbuild 打包（--loader:.ktx2=file 等）後 node 執行。
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { PORT_TOP } from '../src/render/Buildings';
import { Port03, TAIPEI101, T101_SC, T101_TOP, T101_SPOT_N, t101HalfW } from '../src/render/Port03';
import { DESTRUCT, DES_RUBBLE, HIT_DMG } from '../src/world/destruct';
import { T101F } from '../src/world/t101Fall';
import { groundHeight } from '../src/world/terrain';

let fails = 0;
const d4 = (a: THREE.Vector4, b: THREE.Vector4) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const ok = (c: boolean, msg: string) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
const sim = new Sim(r);
const port = new Port03(() => {}); PORT_TOP.fn = (x, z, y) => port.obstacleTop(x, z, y);
const X = TAIPEI101.x, Z = TAIPEI101.z, base = groundHeight(X, Z) - 1;
const slot = (DESTRUCT as any).t101Slot as number;
ok(slot >= 0, '101 登記成可破壞，槽 ' + slot + '（耐久 ' + DESTRUCT.hp0[slot] + ' 發）');
ok((DESTRUCT as any).loversSlot >= 0, '情人橋也拿到槽（' + (DESTRUCT as any).loversSlot + '）：城市建築用完前面的槽也不影響地標');
const mesh = port.group.children.find((o) => o.name === 'taipei101') as THREE.Mesh;
ok(!!mesh && !!mesh.geometry.getAttribute('aSec'), '101 的網格帶 aSec（46.68：分節倒塌的著色器、碰撞，見 t101collapse-test）');

// 飛彈從外面水平飛向塔身，用 sweepSolid 找撞到外牆的那一點（和 WeaponSystem 一樣），在那裡爆炸（size 0.8、missile）
const dirs = [[1, 0], [0, -1], [-1, 0], [1, 0], [0, -1], [-1, 0], [1, 0], [0, -1], [-1, 0], [1, 0]];
const hts = [180, 420, 650, 300, 820, 520, 90, 700, 360, 560];
const hits: THREE.Vector3[] = [];
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _o = new THREE.Vector3();
const solidAt = (x: number, y: number, z: number) => sim.solidTop(x, y, z);
ok(solidAt(X, base + 600, Z) >= base + 600, '完好時塔身中間（600 m）有碰撞：頂高 ' + solidAt(X, base + 600, Z).toFixed(0));
for (let i = 0; i < 10; i++) {
  const [dx, dz] = dirs[i], y = base + hts[i];
  _a.set(X + dx * 400, y, Z + dz * 400); _b.set(X, y, Z);
  // 一步 20 m（飛彈每步的距離），逐步掃
  let hit: THREE.Vector3 | null = null;
  for (let s = 0; s < 40 && !hit; s++) { const p0 = _a.clone().lerp(_b, s / 40), p1 = _a.clone().lerp(_b, (s + 1) / 40); if (sim.sweepSolid(p0, p1, _o) >= 0 || p1.y <= sim.solidTop(p1.x, p1.y, p1.z)) hit = sim.sweepSolid(p0, p1, _o) >= 0 ? _o.clone() : p1.clone(); }
  ok(!!hit, `第 ${i + 1} 發：飛彈在 ${hts[i]} m 高撞到外牆 ` + (hit ? `（離中心 ${Math.max(Math.abs(hit.x - X), Math.abs(hit.z - Z)).toFixed(1)} m，外牆半寬 ${t101HalfW(hts[i]).toFixed(1)}）` : ''));
  if (!hit) break;
  hits.push(hit);
  sim.emit({ type: 'explosion', pos: hit.clone(), size: 0.8, missile: true } as any);
  DESTRUCT.update(0.5);
  const down = DESTRUCT.t0[slot] >= 0;
  if (i < 9) ok(!down && Math.abs(DESTRUCT.hp[slot] - (9 - i)) < 1e-3, `第 ${i + 1} 發後沒倒，剩 ${DESTRUCT.hp[slot].toFixed(2)} 發`);
  else ok(down, '第 10 發開始倒塌');
  // 焦黑斑：位置 = 爆點的局部座標，同高度、同方向投影到畫出來的外牆上（碰撞是柱狀：往外展開的節、燈帶底下也算實心，爆點可能在外牆外幾公尺）
  const S = T101_SC.uSpot.value[i], L = hit.clone().sub(new THREE.Vector3(X, base, Z));
  ok(T101_SC.n === i + 1 && Math.abs(S.y - L.y) < 0.5 && (S.x * L.x + S.z * L.z) / Math.hypot(S.x, S.z) / Math.hypot(L.x, L.z) > 0.99 && Math.abs(Math.max(Math.abs(S.x), Math.abs(S.z)) - Math.min(t101HalfW(L.y), Math.max(Math.abs(L.x), Math.abs(L.z)))) < 0.5 && S.w > 10 && S.w < 60, `  焦黑斑 #${i + 1} 在局部 (${S.x.toFixed(1)}, ${S.y.toFixed(1)}, ${S.z.toFixed(1)})，爆點 (${L.x.toFixed(1)}, ${L.y.toFixed(1)}, ${L.z.toFixed(1)})，半徑 ${S.w.toFixed(1)} m，花樣 ${T101_SC.vi[i]}`);
}
// 燒開（1.5 秒）
T101_SC.update(); ok(T101_SC.uSpotP.value[9].w > 0.2 && T101_SC.uSpotP.value[9].w < 0.5, '最後一發 0.5 秒時燒開 ' + T101_SC.uSpotP.value[9].w.toFixed(2));
DESTRUCT.update(1.2); T101_SC.update(); ok(T101_SC.uSpotP.value[9].w === 1 && T101_SC.uSpotN.value === 10, '1.5 秒後全部燒開、uSpotN = 10');
// 花樣：相鄰（最近的 4 塊）不重複
{ const S = T101_SC.uSpot.value; let bad = 0; for (let i = 0; i < 10; i++) { const near = Array.from({ length: i }, (_, j) => j).sort((a, b) => d4(S[a], S[i]) - d4(S[b], S[i])).slice(0, 4); if (near.some((j) => T101_SC.vi[j] === T101_SC.vi[i])) bad++; } ok(bad === 0, '每塊斑和之前最近的 4 塊花樣不同（' + T101_SC.vi.slice(0, 10).join(',') + '）'); }
// 不是整棟黑：在外牆上撒點，斑的範圍（半徑 × 1.0）內的比例
{
  const g = mesh.geometry, P = g.getAttribute('position'), S = T101_SC.uSpot.value; let A = 0, B = 0; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3();
  let rn = 7; const rnd = () => ((rn = (rn * 16807) % 2147483647) / 2147483647);
  for (let t = 0; t < P.count / 3; t++) {
    a.fromBufferAttribute(P, t * 3); b.fromBufferAttribute(P, t * 3 + 1); c.fromBufferAttribute(P, t * 3 + 2);
    const ar = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2; if (ar < 1) continue;
    const n = Math.max(1, Math.round(ar / 200));
    for (let k = 0; k < n; k++) { let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; } p.copy(a).addScaledVector(b.clone().sub(a), u).addScaledVector(c.clone().sub(a), v).sub(new THREE.Vector3(X, base, Z)); A += ar / n; if (S.slice(0, T101_SC.n).some((s) => p.distanceTo(new THREE.Vector3(s.x, s.y, s.z)) < s.w)) B += ar / n; }
  }
  ok(B / A < 0.25, `10 發之後焦黑斑範圍佔外牆面積 ${(B / A * 100).toFixed(1)}%（不是整棟黑）`);
}
// 倒完：碰撞降到瓦礫堆（46.68：101 倒塌約 20 秒，見 t101Fall.ts；原址只剩下段壓垮的瓦礫，上段倒到旁邊）
for (let t = 0; t < T101F.end + 1; t += 0.5) DESTRUCT.update(0.5);
ok(DESTRUCT.K(slot) === 1, '倒完 K = 1');
const ev = (sim as any).events.filter((e: any) => e.type === 'bldCollapse' && e.slot === slot);
ok(ev.length === 1, '發出 bldCollapse（爆炸、碎片、粉塵、黑煙），size ' + (ev[0]?.size ?? 0).toFixed(2) + '，外形高 ' + (DESTRUCT.foot(slot)?.h ?? 0).toFixed(0) + ' m');
const rubble = base + T101_TOP * DES_RUBBLE + 2;
ok(solidAt(X, base + 600, Z) < base + 600, '倒塌後 600 m 高不再有碰撞：頂高 ' + solidAt(X, base + 600, Z).toFixed(0));
let mx = -Infinity; for (let x = -70; x <= 70; x += 5) for (let z = -70; z <= 70; z += 5) mx = Math.max(mx, port.obstacleTop(X + x, Z + z));
ok(mx <= rubble && mx > base + 20, `倒塌後塔身最高的碰撞 ${(mx - base).toFixed(0)} m（瓦礫堆 ${(T101_TOP * DES_RUBBLE).toFixed(0)} m）`);
{ _a.set(X + 400, base + 300, Z); _b.set(X - 400, base + 300, Z); ok(sim.sweepSolid(_a, _b, _o) < 0, '飛彈在 300 m 高直接穿過原本塔身的位置'); }
// 倒了之後不再加斑
sim.emit({ type: 'explosion', pos: new THREE.Vector3(X + 20, base + 60, Z), size: 0.8, missile: true } as any); ok(T101_SC.n === 10, '倒了之後再打不再加斑');
// reset（新的一局）
DESTRUCT.reset(); T101_SC.update();
ok(T101_SC.n === 0 && T101_SC.uSpotN.value === 0 && DESTRUCT.hp[slot] === 10 && solidAt(X, base + 600, Z) >= base + 600 && T101_SC.uT101Off.value === 0, 'reset：斑清掉、耐久 10、碰撞恢復');
// 其他武器的換算（照既有規則）
{
  const hp0 = DESTRUCT.hp[slot], p = hits[1];
  sim.emit({ type: 'splash', pos: p.clone() } as any); const g1 = hp0 - DESTRUCT.hp[slot];
  ok(Math.abs(g1 - 1.6 / HIT_DMG) < 1e-6, `機砲一發彈著 = ${g1.toFixed(4)} 發（${Math.ceil(10 / g1)} 發機砲彈打倒）`);
  for (let i = 0; i < 30; i++) sim.emit({ type: 'splash', pos: p.clone() } as any);
  ok(T101_SC.n === 1, '機砲累積 0.5 發才留一塊斑（31 發彈著 → ' + T101_SC.n + ' 塊）');
  DESTRUCT.reset();
  sim.emit({ type: 'explosion', pos: p.clone(), size: 3, missile: true, mpbm: 340 } as any); const m1 = 10 - DESTRUCT.hp[slot];
  ok(m1 > 4 && m1 < 6, `MPBM 直接命中 = ${m1.toFixed(2)} 發（照 400 / 72 × 距離遞減）`);
  DESTRUCT.reset();
  sim.emit({ type: 'explosion', pos: p.clone(), size: 1.15, missile: true } as any); ok(Math.abs(10 - DESTRUCT.hp[slot] - 1) < 1e-6, 'QAAM／特殊兵器的飛彈爆炸（size 1.15）也算 1 發');
  DESTRUCT.reset();
  DESTRUCT.nukeRing(X + 1500, base + 300, Z, 0, 1e5, 8000); ok(DESTRUCT.t0[slot] >= 0, '核爆水平 1.5 km：101 全毀');
  DESTRUCT.reset();
  DESTRUCT.nukeRing(X + 5000, base + 300, Z, 0, 1e5, 8000); ok(DESTRUCT.t0[slot] < 0 && Math.abs(10 - DESTRUCT.hp[slot] - 360 * 0.5 / HIT_DMG) < 0.01, `核爆水平 5 km：扣 ${(10 - DESTRUCT.hp[slot]).toFixed(2)} 發、沒倒，焦黑斑 ${T101_SC.n} 塊`);
  DESTRUCT.reset();
}
console.log(fails ? `FAIL ${fails} 項` : 'ALL PASS');
process.exit(fails ? 1 : 0);
