/**
 * 機翼凝結雲的分布（46.65，導演：「F14的機翼凝結雲能不能只有這兩塊....你為什麼不整片機翼的迎風面都做好呢?」）
 *   每種機型照遊戲的做法（models.ts 的 vaporSheetsFor：主翼在全展開時量，水平尾翼、鴨翼各自量）做出凝結雲網格，再檢查：
 *   1. 翼展涵蓋：在實際機翼（這個後掠角重新量）的翼根到翼尖之間取 40 個位置，前緣後 10% 弦長的那一點上方有凝結雲的比例
 *   2. 前緣涵蓋：同上，前緣後 2% 弦長
 *   3. 弦向範圍：每個位置從前緣往後連續有凝結雲的弦長比例（平均）
 *   4. 貼著上表面：凝結雲貼皮那一層和實際上表面（射線往下打）的距離；不能埋進機翼、也不能浮太高
 *   F-14：後掠 0（全展開）、0.33、0.67、1（全後掠）各量一次，網格跟著外翼轉
 *   5. 濃淡：前緣比後緣濃、翼根比翼尖濃；強度越大，凝結的面積越大（vaporAlpha／vaporAlphaTotal，著色器同一套公式）
 *      46.xx：三層疊起來，前 40% 弦長的平均不透明度 I=0.6 ≥ 0.55、I=1 ≥ 0.75；在白色（0.9）機翼上，核心的顏色要和機翼差 ≥ 0.12（自身陰影）
 *   6. 強度：隨過載、攻角、濕度、空速連續、單調變化（wingVaporIntensity）
 * 執行（專案根目錄）：node bundle.mjs test/vapor-test.ts .tmp/vapor-test.cjs && node .tmp/vapor-test.cjs
 */
import * as THREE from 'three';
import { loadGlbNode } from './glb-node';
import { measureWings, buildVaporSheets, wingVaporIntensity, vaporAlpha, vaporAlphaTotal, vaporColor, VAPOR_K, type VaporSheetPart } from '../src/render/wingVapor';
declare const require: any; declare const process: any;
const fs = require('fs');

const DEG = Math.PI / 180;
const META = JSON.parse(fs.readFileSync('assets/models/models.json', 'utf8'));
let fail = 0;
const check = (ok: boolean, msg: string) => { if (!ok) { fail++; console.log('  ✗ ' + msg); } };
const TAIL = /^(stab|rud|canard)_/;
const isTail = (o: THREE.Object3D) => { for (let q: THREE.Object3D | null = o; q; q = q.parent) if (TAIL.test(q.name)) return true; return false; };

/** 凝結雲貼皮那一層的三角形（模型座標） */
function sheetTris(parts: VaporSheetPart[], side: number, root: THREE.Object3D) {
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), out: THREE.Vector3[][] = [];
  for (const pt of parts) if (pt.side === side) {
    const m = new THREE.Matrix4().multiplyMatrices(inv, pt.holder.matrixWorld);
    const P = pt.geo.getAttribute('position'), A = pt.geo.getAttribute('aVap'), I = pt.geo.index!;
    for (let t = 0; t < I.count; t += 3) {
      const ids = [I.getX(t), I.getX(t + 1), I.getX(t + 2)];
      if (A.getZ(ids[0]) > 0.5) continue;
      out.push(ids.map((i) => new THREE.Vector3().fromBufferAttribute(P, i).applyMatrix4(m)));
    }
  }
  return out;
}
/** (x, z) 上方的凝結雲高度（沒有就 null） */
function sheetY(tris: THREE.Vector3[][], x: number, z: number): number | null {
  let best: number | null = null;
  for (const [a, b, c] of tris) {
    const d = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z); if (Math.abs(d) < 1e-9) continue;
    const l1 = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / d, l2 = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / d, l3 = 1 - l1 - l2;
    if (l1 < -1e-4 || l2 < -1e-4 || l3 < -1e-4) continue;
    const y = l1 * a.y + l2 * b.y + l3 * c.y; if (best === null || y > best) best = y;
  }
  return best;
}
const ray = new THREE.Raycaster();
/** 實際上表面（射線往下打，第一個不是尾翼的面） */
function topY(root: THREE.Object3D, x: number, z: number): number | null {
  const o = new THREE.Vector3(x, 30, z).applyMatrix4(root.matrixWorld);
  ray.set(o, new THREE.Vector3(0, -1, 0));
  for (const h of ray.intersectObject(root, true)) { if (!h.object.visible || isTail(h.object)) continue; return h.point.applyMatrix4(new THREE.Matrix4().copy(root.matrixWorld).invert()).y; }
  return null;
}

const KEYS = ['f14', 'fa18', 'f22', 'f35', 'su30', 'su35', 'su47', 'su57', 'uav', 'sf37'];
const rows: string[] = [];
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
  // 和遊戲相同：主翼在全展開時量；水平尾翼、鴨翼各自量
  const t0 = Date.now();
  const parts = buildVaporSheets(inst, wings, measureWings(inst, wings), VAPOR_K.wing);
  let tails = 0;
  for (const sf of (meta.surfaces || []) as { name: string; kind: string; side: number }[]) {
    if (sf.kind !== 'elev' && sf.kind !== 'canard') continue;
    const o = inst.getObjectByName(sf.name); if (!o) continue;
    const tp = buildVaporSheets(inst, [o], measureWings(inst, [o], o).filter((x) => x.side === sf.side), sf.kind === 'canard' ? VAPOR_K.canard : VAPOR_K.elev);
    check(tp.length > 0, `${key} ${sf.name}：尾翼／鴨翼量不到凝結雲網格`);
    tails += tp.length;
  }
  const ms = Date.now() - t0;
  const sweeps = wings.length ? [0, 0.33, 0.67, 1] : [0];
  for (const sw of sweeps) {
    setSweep(sw);
    const truth = measureWings(inst, wings);      // 這個後掠角的實際機翼
    for (const side of [-1, 1]) {
      const sd = truth.find((x) => x.side === side);
      check(!!sd && sd.stations.length > 5, `${key} sweep ${sw} side ${side}：量不到機翼`);
      if (!sd) continue;
      const S = sd.stations, root = Math.abs(S[0].x), tip = Math.abs(S[S.length - 1].x);
      const tris = sheetTris(parts, side, inst);
      let span = 0, le = 0, chordSum = 0, hugN = 0, hugSum = 0, hugMax = 0, buried = 0;
      const N = 40;
      for (let k = 0; k < N; k++) {
        const ax = root + (tip - root) * (k + 0.5) / N;
        let j = 0; while (j < S.length - 2 && Math.abs(S[j + 1].x) < ax) j++;
        const A = S[j], B = S[j + 1], f = Math.min(1, Math.max(0, (ax - Math.abs(A.x)) / (Math.abs(B.x) - Math.abs(A.x) || 1)));
        const L = A.le + (B.le - A.le) * f, T = A.te + (B.te - A.te) * f, x = ax * side;
        const covered = (u: number) => {
          const z = L + (T - L) * u, ys = sheetY(tris, x, z), yt = topY(inst, x, z);
          if (ys === null || yt === null) return false;
          const gap = ys - yt;
          if (u <= 0.6) { hugN++; hugSum += gap; hugMax = Math.max(hugMax, gap); if (gap < -0.03) buried++; }
          return gap > -0.03 && gap < 0.45;
        };
        if (covered(0.1)) span++;
        if (covered(0.02)) le++; else if (process.env.VDBG) console.log('    miss LE', key, sw, side, ax.toFixed(2), 'le', L.toFixed(2), 'te', T.toFixed(2), sheetY(tris, x, L + (T - L) * 0.02), topY(inst, x, L + (T - L) * 0.02));
        let c = 0; for (const u of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) { if (covered(u)) c = u; else break; }
        chordSum += c;
      }
      // 網格本身的翼展範圍
      let sMin = Infinity, sMax = 0; for (const t of tris) for (const p of t) { sMin = Math.min(sMin, Math.abs(p.x)); sMax = Math.max(sMax, Math.abs(p.x)); }
      const r = { span: span / N, le: le / N, chord: chordSum / N, hug: hugN ? hugSum / hugN : NaN };
      const row = `${key.padEnd(5)} ${wings.length ? ('sweep ' + sw.toFixed(2)).padEnd(10) : ''.padEnd(10)} ${side < 0 ? 'L' : 'R'}  機翼 ${root.toFixed(2)}～${tip.toFixed(2)} m  網格 ${sMin.toFixed(2)}～${sMax.toFixed(2)} m  ` +
        `翼展涵蓋 ${(r.span * 100).toFixed(0)}%  前緣涵蓋 ${(r.le * 100).toFixed(0)}%  弦向 ${(r.chord * 100).toFixed(0)}%  離表面 平均 ${(r.hug * 100).toFixed(0)} cm／最高 ${(hugMax * 100).toFixed(0)} cm  埋入 ${buried}`;
      rows.push(row); console.log(row);
      check(r.span >= 0.9, `${key} sweep ${sw} ${side}：翼展涵蓋 ${(r.span * 100).toFixed(0)}% < 90%`);
      check(r.le >= 0.85, `${key} sweep ${sw} ${side}：前緣涵蓋 ${(r.le * 100).toFixed(0)}% < 85%`);
      check(r.chord >= 0.5, `${key} sweep ${sw} ${side}：弦向只到 ${(r.chord * 100).toFixed(0)}%`);
      check(sMax >= tip * 0.93, `${key} sweep ${sw} ${side}：網格沒有到翼尖（${sMax.toFixed(2)} / ${tip.toFixed(2)}）`);
      check(r.hug > 0 && r.hug < 0.3, `${key} sweep ${sw} ${side}：網格沒有貼著上表面（平均 ${r.hug.toFixed(2)} m）`);
    }
  }
  console.log(`${key.padEnd(5)} 量測 ${ms} ms；網格 ${parts.length} 片主翼（${parts.map((p) => (p.holder === inst ? '機身' : p.holder.name) + '·' + (p.geo.getAttribute('position').count / 2)).join('、')}）＋ ${tails} 片尾翼／鴨翼`);
  if (key === 'f14') check(parts.some((p) => p.holder.name === 'wing_L') && parts.some((p) => p.holder.name === 'wing_R') && parts.some((p) => p.holder === inst), 'F-14：外翼的網格要掛在可動主翼上、翼套的掛在機身上');
}

// ---- 濃淡分布（著色器同一套公式）
console.log('\n濃淡（三層疊起來的不透明度，雜訊取平均）：');
for (const I of [0.1, 0.3, 0.6, 1.0, 1.3]) {
  const line: string[] = [];
  for (const v of [0, 0.5, 0.9]) line.push(`v${v}: ` + [0, 0.05, 0.2, 0.4, 0.6, 0.8].map((u) => vaporAlphaTotal(u, v, I).toFixed(2)).join(' '));
  let area = 0; for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) if (vaporAlphaTotal((i + 0.5) / 20, (j + 0.5) / 20, I) > 0.05) area++;
  console.log(`  I=${I.toFixed(1)}  面積 ${(area / 4).toFixed(0)}%  u=0,0.05,0.2,0.4,0.6,0.8 → ${line.join(' | ')}`);
}
{
  let prevArea = -1;
  for (const I of [0.05, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1.0, 1.3]) {
    let area = 0; for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) area += vaporAlphaTotal((i + 0.5) / 40, (j + 0.5) / 40, I);
    check(area >= prevArea, `強度 ${I} 的凝結量比較小的強度少`); prevArea = area;
    check(vaporAlpha(0.05, 0.1, I) >= vaporAlpha(0.6, 0.1, I), `I=${I}：前緣沒有比後段濃`);
    check(vaporAlpha(0.1, 0.05, I) >= vaporAlpha(0.1, 0.85, I), `I=${I}：翼根沒有比翼尖濃`);
  }
  check(vaporAlphaTotal(0.05, 0.9, 1) > 0.3 && vaporAlphaTotal(0.4, 0.5, 1) > 0.2, '強度 1：凝結雲沒有涵蓋到翼尖、翼面中段');
  check(vaporAlphaTotal(0.05, 0.05, 0.15) > 0.05 && vaporAlphaTotal(0.5, 0.9, 0.15) < 0.01, '強度小：應該只有翼根前緣');
  check(vaporAlphaTotal(1.2, 0.3, 1) > 0.15, '強度 1：浮起的兩層沒有拖出後緣');
  // 46.xx：實機 46.70 前 40% 弦長只有約 0.2 的不透明度、接近白色 → 白色 F-14 上看不見
  for (const [I, need] of [[0.6, 0.55], [1.0, 0.75]]) {
    let sum = 0, cnt = 0;
    for (let i = 0; i < 20; i++) for (let j = 0; j < 40; j++) { sum += vaporAlphaTotal(0.4 * (i + 0.5) / 20, (j + 0.5) / 40, I); cnt++; }
    console.log(`  I=${I}：前 40% 弦長平均不透明度 ${(sum / cnt).toFixed(2)}（需要 ≥ ${need}）`);
    check(sum / cnt >= need, `I=${I}：前 40% 弦長平均不透明度 ${(sum / cnt).toFixed(2)} < ${need}`);
  }
  // 對比：照著色器的順序（貼皮 → 中層 → 頂層）疊在 0.9 的白色機翼上，正午受光
  const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  for (const I of [0.6, 1.0]) {
    let best = 0, at = '';
    for (const u of [0.05, 0.1, 0.2, 0.3]) for (const v of [0.1, 0.3, 0.5, 0.7]) {
      let c = [0.9, 0.9, 0.9];
      for (let L = 0; L < 3; L++) { const a = vaporAlpha(u, v, I, L), k = vaporColor(u, v, I, L, 0.5, 0.5, 1, 0.9); c = c.map((x, i) => x * (1 - a) + k[i] * a); }
      const d = Math.abs(lum(c) - 0.9); if (d > best) { best = d; at = `u${u} v${v} 亮度 ${lum(c).toFixed(2)}`; }
    }
    console.log(`  I=${I}：白色機翼（0.9）上的最大亮度差 ${best.toFixed(2)}（${at}）`);
    check(best >= 0.12, `I=${I}：凝結雲和白色機翼的亮度差 ${best.toFixed(2)} < 0.12`);
  }
}

// ---- 強度：連續、單調
{
  const base = { nG: 6, alphaDeg: 12, hum: 1, speed: 230, maxG: 9, qn: 1, highG: false, alt: 1000 };
  const sweep = (k: keyof typeof base, a: number, b: number) => {
    const ys: number[] = [];
    for (let i = 0; i <= 200; i++) ys.push(wingVaporIntensity({ ...base, [k]: a + (b - a) * i / 200 }));
    let mono = true, jump = 0; for (let i = 1; i < ys.length; i++) { if (ys[i] < ys[i - 1] - 1e-9) mono = false; jump = Math.max(jump, Math.abs(ys[i] - ys[i - 1])); }
    console.log(`  強度 vs ${String(k).padEnd(8)} ${a}～${b}：${ys[0].toFixed(2)} → ${ys[100].toFixed(2)} → ${ys[200].toFixed(2)}（最大跳動 ${jump.toFixed(3)}）`);
    check(mono, `強度隨 ${k} 不是單調增加`); check(jump < 0.03, `強度隨 ${k} 跳動太大（${jump.toFixed(3)}）`); check(ys[200] > ys[0], `強度隨 ${k} 沒有變化`);
  };
  console.log('\n強度：');
  sweep('nG', 1, 9); sweep('alphaDeg', 0, 25); sweep('hum', 0.6, 1.25); sweep('speed', 100, 300);
  check(wingVaporIntensity({ ...base, nG: 1, alphaDeg: 2 }) === 0, '平飛不該有機翼凝結雲');
  check(wingVaporIntensity({ ...base, speed: 110 }) === 0, '低速（PSM）不該有機翼凝結雲');
}

if (fail) { console.log(`\n✗ ${fail} 項失敗`); process.exit(1); }
console.log('\n✓ 全部通過');
