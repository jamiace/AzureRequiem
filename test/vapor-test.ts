/**
 * 機翼凝結雲（46.xx：恢復 46.64 的粒子煙團，噴發點沿整片翼面分布；導演：「要改回原本的煙霧效果，只加大覆蓋範圍，不要半透明模型的新做法」）
 *   每種機型照遊戲的做法（models.ts → wingVapor.ts 的 vaporEmittersFor：主翼在全展開時量，水平尾翼、鴨翼各自量，加機身中線）做出噴發點，再檢查：
 *   1. 數量：每側主翼前緣排 ≥ 7（46.64 是 7 點），總數印出來
 *   2. 翼展涵蓋：前緣排從翼根附近排到翼尖附近（最內一點 ≤ 翼根＋翼展 15%，最外一點 ≥ 翼尖 85%）
 *   3. 落在翼面上：每個主翼噴發點正下方（射線往下打，不算尾翼）就是機翼上表面，離表面 0～0.35 m；F-14 後掠 0、0.33、0.67、1 各量一次
 *      （外翼的點掛在可動主翼上：後掠時要跟著移動、仍在翼面上；翼套的點不動）
 *   4. 水平尾翼、鴨翼的點掛在舵面上：舵面偏轉 ±17° 後仍在舵面上方
 *   5. 強度越大噴的點越多（單調）、煙團越大；強度 0.06 只有前緣排；煙團參數等於 46.64 原值
 *   6. 不再有貼翼面網格（wingVapor 不再匯出 buildVaporSheets／vaporSheetMaterial，src 裡沒有 vaporSheet 網格）
 *   7. 強度公式（46.64 原式）：平飛、低速不噴，隨過載、攻角、空速單調增加
 * 執行（專案根目錄）：
 *   npx esbuild test/vapor-test.ts --bundle --platform=node --format=cjs --outfile=dist/vapor-test.cjs --log-level=warning && node dist/vapor-test.cjs
 */
import * as THREE from 'three';
import { loadGlbNode } from './glb-node';
import * as WV from '../src/render/wingVapor';
import { measureWings, vaporEmittersFor, vaporStrength, vaporPuffScale, VAPOR_PUFF, VAPOR_COVER, type VaporEmitter } from '../src/render/wingVapor';
declare const require: any; declare const process: any;
const fs = require('fs'), path = require('path');

const DEG = Math.PI / 180;
const META = JSON.parse(fs.readFileSync('assets/models/models.json', 'utf8'));
let fail = 0;
const check = (ok: boolean, msg: string) => { if (!ok) { fail++; console.log('  ✗ ' + msg); } };
const TAIL = /^(stab|rud|canard)_/;
const isTail = (o: THREE.Object3D) => { for (let q: THREE.Object3D | null = o; q; q = q.parent) if (TAIL.test(q.name)) return true; return false; };
const ray = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, -1, 0);
/** 世界座標 p 正下方的表面高度（target 底下的網格；skipTail = 不算尾翼、鴨翼） */
function surfBelow(target: THREE.Object3D, p: THREE.Vector3, skipTail: boolean): number | null {
  ray.set(new THREE.Vector3(p.x, p.y + 0.6, p.z), DOWN);
  for (const h of ray.intersectObject(target, true)) { if (!h.object.visible || (skipTail && isTail(h.object))) continue; return h.point.y; }
  return null;
}
const worldOf = (e: VaporEmitter) => e.local.clone().applyMatrix4(e.holder.matrixWorld);

const KEYS = ['f14', 'fa18', 'f22', 'f35', 'su30', 'su35', 'su47', 'su57', 'uav', 'sf37'];
for (const key of KEYS) {
  const file = 'assets/models/' + key + '.glb';
  if (!fs.existsSync(file)) { console.log(key, '沒有模型檔，略過'); continue; }
  const inst = loadGlbNode(file);
  const wings: THREE.Object3D[] = [];
  for (const n of ['wing_L', 'wing_R']) { const o = inst.getObjectByName(n); if (o) { o.userData.sign = n === 'wing_R' ? 1 : -1; o.userData.q0 = o.quaternion.clone(); wings.push(o); } }
  const meta = META[key] || {};
  const maxSweep = (meta.sweepDeg || 0) * DEG, minSweep = -(meta.spreadDeg || 0) * DEG;
  const setSweep = (t: number) => { for (const w of wings) w.quaternion.copy(w.userData.q0).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -(minSweep + (maxSweep - minSweep) * t) * w.userData.sign)); inst.updateMatrixWorld(true); };
  setSweep(0);
  const surfaces: { group: THREE.Object3D; kind: string; side: number }[] = [];
  for (const sf of (meta.surfaces || []) as { name: string; kind: string; side: number }[]) { const o = inst.getObjectByName(sf.name); if (o) surfaces.push({ group: o, kind: sf.kind, side: sf.side }); }
  // 46.xx：可動模型（models.json 的 rig）的水平尾翼、方向舵，同 models.ts prepareGltf
  for (const p of (meta.rig?.parts || []) as { name: string; role: string; side: number }[]) { if (p.role !== 'stab' && p.role !== 'rud') continue; const o = inst.getObjectByName(p.name); if (o) surfaces.push({ group: o, kind: p.role === 'stab' ? 'elev' : 'rud', side: p.side }); }
  const t0 = Date.now();
  const { list, tailMissing } = vaporEmittersFor(inst, wings, surfaces, 1);
  const ms = Date.now() - t0;
  const wingE = list.filter((e) => e.kind === 'wing'), tailE = list.filter((e) => e.kind === 'elev' || e.kind === 'canard'), bodyE = list.filter((e) => e.kind === 'body');
  // 每秒顆數與同時存在的粒子數（強度 1，全部點都在噴）
  let perSec = 0, alive = 0;
  for (const e of list) { const P = VAPOR_PUFF[e.kind === 'body' ? 'wing' : e.kind]; perSec += e.rate; alive += e.rate * (P.life[0] + P.life[1]) / 2; }
  console.log(`${key.padEnd(5)} 噴發點 ${list.length}（主翼 ${wingE.length}、尾翼／鴨翼 ${tailE.length}、機身 ${bodyE.length}；量不到的舵面 ${tailMissing.length}）  強度 1：每秒 ${perSec.toFixed(0)} 顆、同時約 ${alive.toFixed(0)} 顆  量測 ${ms} ms`);

  const truth0 = measureWings(inst, wings);
  const invRoot = new THREE.Matrix4().copy(inst.matrixWorld).invert();
  for (const side of [-1, 1]) {
    const sd = truth0.find((x) => x.side === side);
    check(!!sd && sd.stations.length > 5, `${key} side ${side}：量不到機翼`);
    if (!sd) continue;
    const S = sd.stations, root = Math.abs(S[0].x), tip = Math.abs(S[S.length - 1].x);
    const le = wingE.filter((e) => e.side === side && e.u === VAPOR_COVER.U_WING[0]);
    check(le.length >= 7, `${key} side ${side}：前緣排只有 ${le.length} 點（46.64 是 7 點）`);
    const xs = le.map((e) => Math.abs(worldOf(e).applyMatrix4(invRoot).x));
    const xMin = Math.min(...xs), xMax = Math.max(...xs);
    console.log(`      ${side < 0 ? 'L' : 'R'}  機翼 ${root.toFixed(2)}～${tip.toFixed(2)} m  前緣排 ${le.length} 點 ${xMin.toFixed(2)}～${xMax.toFixed(2)} m  全部 ${wingE.filter((e) => e.side === side).length} 點`);
    check(xMin <= root + (tip - root) * 0.15, `${key} side ${side}：前緣排最內一點 ${xMin.toFixed(2)} 沒有到翼根（${root.toFixed(2)}）`);
    check(xMax >= tip * 0.85, `${key} side ${side}：前緣排最外一點 ${xMax.toFixed(2)} 沒有到翼尖（${tip.toFixed(2)}）`);
  }
  // 落在翼面上（各後掠角）
  const sweeps = wings.length ? [0, 0.33, 0.67, 1] : [0];
  const pos0 = wingE.map(worldOf);
  for (const sw of sweeps) {
    setSweep(sw);
    let on = 0, gapMax = 0; const bad: string[] = [];
    for (const e of wingE) {
      const p = worldOf(e), y = surfBelow(inst, p, true);
      const gap = y === null ? NaN : p.y - y;
      if (y !== null && gap >= -0.02 && gap <= 0.35) { on++; gapMax = Math.max(gapMax, gap); } else if (bad.length < 4) bad.push(`(${p.x.toFixed(1)}, ${p.z.toFixed(1)}) ${y === null ? '下方沒有機翼' : '離表面 ' + gap.toFixed(2) + ' m'}`);
    }
    const r = on / Math.max(1, wingE.length);
    console.log(`      ${wings.length ? 'sweep ' + sw.toFixed(2) : '固定翼    '}  主翼噴發點在翼面上 ${(r * 100).toFixed(0)}%（離表面最高 ${(gapMax * 100).toFixed(0)} cm）${bad.length ? '  例外：' + bad.join('；') : ''}`);
    check(r >= 0.9, `${key} sweep ${sw}：只有 ${(r * 100).toFixed(0)}% 的主翼噴發點在翼面上`);
  }
  if (key === 'f14') {
    const onWing = wingE.map((e, i) => ({ e, i })).filter((x) => x.e.holder.name === 'wing_L' || x.e.holder.name === 'wing_R');
    const onBody = wingE.map((e, i) => ({ e, i })).filter((x) => x.e.holder === inst);
    check(onWing.length > 10 && onBody.length > 0, `F-14：外翼的點要掛在可動主翼上（${onWing.length}）、翼套的掛在機身上（${onBody.length}）`);
    setSweep(1);
    let moved = 0, minMove = Infinity; for (const x of onWing) { const d = worldOf(x.e).distanceTo(pos0[x.i]); minMove = Math.min(minMove, d); if (d > 0.5) moved++; }
    let still = 0; for (const x of onBody) if (worldOf(x.e).distanceTo(pos0[x.i]) < 1e-4) still++;
    console.log(`      F-14 後掠 0 → 1：外翼 ${onWing.length} 點有 ${moved} 點移動超過 0.5 m（最少 ${minMove.toFixed(2)} m）；翼套 ${onBody.length} 點不動 ${still}`);
    check(moved >= onWing.length * 0.8, 'F-14：後掠時外翼的噴發點沒有跟著移動');
    check(still === onBody.length, 'F-14：翼套的噴發點在後掠時不該移動');
  }
  setSweep(0);
  // 水平尾翼、鴨翼：掛在舵面上，偏轉後仍在舵面上方
  for (const sf of surfaces) {
    if (sf.kind !== 'elev' && sf.kind !== 'canard') continue;
    const es = tailE.filter((e) => e.holder === sf.group);
    if (!es.length) { check(tailMissing.some((x) => x.group === sf.group), `${key} ${sf.group.name}：沒有噴發點，也沒有列入量不到的舵面`); continue; }
    const q0 = sf.group.quaternion.clone();
    let okN = 0, tot = 0;
    for (const ang of [-17, 0, 17]) {
      sf.group.quaternion.copy(q0).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), ang * DEG)); inst.updateMatrixWorld(true);
      for (const e of es) { tot++; const p = worldOf(e), y = surfBelow(sf.group, p, false); if (y !== null && p.y - y >= -0.02 && p.y - y <= 0.4) okN++; }
    }
    sf.group.quaternion.copy(q0); inst.updateMatrixWorld(true);
    check(okN >= tot * 0.85, `${key} ${sf.group.name}：偏轉後只有 ${okN}/${tot} 個噴發點在舵面上`);
  }
  if (tailE.length || tailMissing.length) console.log(`      尾翼／鴨翼：${tailE.length} 點（${[...new Set(tailE.map((e) => e.holder.name))].join('、')}）${tailMissing.length ? '；量不到、用中央一點：' + tailMissing.map((x) => x.group.name).join('、') : ''}`);
  // 強度越大噴的點越多
  let prev = -1; const line: string[] = [];
  for (const wk of [0.06, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.3]) { const n = list.filter((e) => wk >= e.on).length; check(n >= prev, `${key}：強度 ${wk} 的噴發點比較小的強度少`); prev = n; line.push(`${wk}→${n}`); }
  console.log(`      作用中的噴發點（強度→點數）：${line.join('  ')}`);
  check(list.filter((e) => 0.06 >= e.on).every((e) => e.kind !== 'body' && (e.u === VAPOR_COVER.U_WING[0] || e.u === VAPOR_COVER.U_TAIL[0])), `${key}：強度 0.06 應該只有前緣排`);
  check(list.filter((e) => 1 >= e.on).length === list.length, `${key}：強度 1 應該全部噴`);
}

// ---- 煙團參數 = 46.64 原值
{
  const W = VAPOR_PUFF.wing, E = VAPOR_PUFF.elev, C = VAPOR_PUFF.canard;
  check(W.s0 === 2.0 && W.s1 === 5.4 && W.life[0] === 0.2 && W.life[1] === 0.36 && W.aK === 0.62 && W.aMax === 0.9 && W.drag === 0.6 && W.rate === 60, '主翼煙團參數和 46.64 不同');
  check(E.s0 === 1.5 && E.s1 === 4.2 && E.life[0] === 0.18 && E.life[1] === 0.3 && E.aK === 0.58 && E.aMax === 0.85 && E.kk === 0.75 && C.kk === 0.95, '尾翼／鴨翼煙團參數和 41.28 不同');
  check(VAPOR_PUFF.jitter === 0.25 && VAPOR_PUFF.lift === 0.12, '噴發點抖動、離表面高度和 46.64 不同');
  check(Math.abs(vaporPuffScale(0.5) - 1) < 1e-9, '強度 0.5 的煙團大小應等於 46.64（2～5.4 m）');
  let p = 0; for (let i = 0; i <= 26; i++) { const s = vaporPuffScale(i / 20); check(s >= p, '煙團大小沒有隨強度增加'); p = s; }
  console.log(`\n煙團大小倍率（【提案】）：強度 0.1 ${vaporPuffScale(0.1).toFixed(2)}、0.5 ${vaporPuffScale(0.5).toFixed(2)}、1 ${vaporPuffScale(1).toFixed(2)}（主翼 ${(2 * vaporPuffScale(1)).toFixed(1)} → ${(5.4 * vaporPuffScale(1)).toFixed(1)} m）`);
}

// ---- 不再有貼翼面網格
{
  check(!('buildVaporSheets' in WV) && !('vaporSheetMaterial' in WV) && !('VAPOR_SUN' in WV), 'wingVapor 仍匯出翼面網格（buildVaporSheets／vaporSheetMaterial／VAPOR_SUN）');
  const hits: string[] = [];
  const walk = (d: string) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.ts$/.test(f)) { const t = fs.readFileSync(p, 'utf8'); if (/userData\.vaporSheet|vaporSheetMaterial\(|vaporSheets\b|vsheets/.test(t)) hits.push(p); } } };
  walk('src');
  check(!hits.length, 'src 裡還有翼面網格的程式：' + hits.join('、'));
  console.log(`翼面網格：${hits.length ? '還有 ' + hits.join('、') : '已移除'}`);
}

// ---- 強度（46.64 原式）
{
  const base = { nG: 6, alphaDeg: 12, hum: 1, speed: 230, maxG: 9, qn: 1, highG: false };
  const sweep = (k: keyof typeof base, a: number, b: number) => {
    let mono = true, y0 = 0, y1 = 0, prev = -1;
    for (let i = 0; i <= 100; i++) { const y = vaporStrength({ ...base, [k]: a + (b - a) * i / 100 }); if (y < prev - 1e-9) mono = false; prev = y; if (!i) y0 = y; y1 = y; }
    console.log(`  強度 vs ${String(k).padEnd(8)} ${a}～${b}：${y0.toFixed(2)} → ${y1.toFixed(2)}`);
    check(mono, `強度隨 ${k} 不是單調增加`); check(y1 > y0, `強度隨 ${k} 沒有變化`);
  };
  console.log('\n強度（46.64 原式）：');
  sweep('nG', 1, 9); sweep('alphaDeg', 0, 25); sweep('speed', 100, 300);
  check(vaporStrength({ ...base, nG: 1, alphaDeg: 2 }) === 0, '平飛不該有機翼凝結雲');
  check(vaporStrength({ ...base, speed: 110 }) === 0, '低速（PSM）不該有機翼凝結雲');
}

if (fail) { console.log(`\n✗ ${fail} 項失敗`); process.exit(1); }
console.log('\n✓ 全部通過');
