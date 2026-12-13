/**
 * 46.87（導演：F-14 在地面、水面的影子同時有張翼與收翼兩種外型，已錯幾十次；影子必須和實際機體形態一致）
 *   影子的剪影（Shadows.ts silhouette）用覆蓋材質把整架飛機畫成白色，凡是 shadowExcluded() 判定的物件不畫。
 *   這裡照遊戲的做法（models.ts prepareGltf：setSweep(0) 全展開時 buildProxy 合併粗略外形）建一架 F-14，
 *   在 CPU 上用同一套排除規則、從正上方把剪影畫成格子，檢查：
 *   1. 粗略外形 __proxy 被排除（它不跟著機翼轉，畫進去就是「永遠張開的翼」）
 *   2. 後掠 0（全展開）與 1（全後掠）的剪影面積不同
 *   3. 全後掠時，剪影不含全展開時的翼尖位置
 *   4. 對照：舊做法（只排除半透明）在全後掠時仍含全展開的翼尖 → 證明本測試抓得到這個錯
 */
import * as THREE from 'three';
import { loadGlbNode } from './glb-node';
import { buildProxy } from '../src/render/models';
import { shadowExcluded } from '../src/render/Shadows';
declare const require: any;
const fs = require('fs'), path = require('path');

type Check = (name: string, ok: boolean, info?: string) => void;
const DEG = Math.PI / 180;
const CELL = 0.1, HALF = 14, N = Math.round((HALF * 2) / CELL);

/** 從正上方（太陽在頭頂）把 root 底下要畫進剪影的三角形畫成格子（x、z 平面） */
function silhouette(root: THREE.Object3D, skip: (o: THREE.Object3D) => boolean): Uint8Array {
  const g = new Uint8Array(N * N);
  root.updateMatrixWorld(true);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const hidden = (o: THREE.Object3D) => { for (let q: THREE.Object3D | null = o; q && q !== root; q = q.parent) if (!q.visible) return true; return false; };
  const skipped: THREE.Object3D[] = [];
  root.traverse((o) => { if (o !== root && skip(o)) skipped.push(o); });
  root.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh || hidden(m)) return;
    for (let q: THREE.Object3D | null = m; q && q !== root; q = q.parent) if (skipped.includes(q)) return;
    const P = m.geometry.getAttribute('position'), I = m.geometry.index, n = I ? I.count : P.count;
    for (let t = 0; t + 2 < n; t += 3) {
      a.fromBufferAttribute(P as any, I ? I.getX(t) : t).applyMatrix4(m.matrixWorld);
      b.fromBufferAttribute(P as any, I ? I.getX(t + 1) : t + 1).applyMatrix4(m.matrixWorld);
      c.fromBufferAttribute(P as any, I ? I.getX(t + 2) : t + 2).applyMatrix4(m.matrixWorld);
      fillTri(g, a, b, c);
    }
  });
  return g;
}
function fillTri(g: Uint8Array, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) {
  const d = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z); if (Math.abs(d) < 1e-9) return;
  const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x, c.x) + HALF) / CELL)), x1 = Math.min(N - 1, Math.ceil((Math.max(a.x, b.x, c.x) + HALF) / CELL));
  const z0 = Math.max(0, Math.floor((Math.min(a.z, b.z, c.z) + HALF) / CELL)), z1 = Math.min(N - 1, Math.ceil((Math.max(a.z, b.z, c.z) + HALF) / CELL));
  for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
    const x = (ix + 0.5) * CELL - HALF, z = (iz + 0.5) * CELL - HALF;
    const l1 = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / d, l2 = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / d;
    if (l1 >= 0 && l2 >= 0 && l1 + l2 <= 1) g[iz * N + ix] = 1;
  }
}
const area = (g: Uint8Array) => { let s = 0; for (let i = 0; i < g.length; i++) s += g[i]; return s * CELL * CELL; };
/** 翼尖：剪影最外側（|x| 最大）那幾格 */
function tipCells(g: Uint8Array): number[] {
  let mx = 0; for (let i = 0; i < g.length; i++) if (g[i]) mx = Math.max(mx, Math.abs((i % N) + 0.5 - N / 2));
  const out: number[] = []; for (let i = 0; i < g.length; i++) if (g[i] && Math.abs((i % N) + 0.5 - N / 2) >= mx - 3) out.push(i);
  return out;
}

export function shadowProxyTests(check: Check) {
  console.log('--- 46.87 F-14 影子剪影不含碰撞用的粗略外形 ---');
  const ROOT = fs.existsSync(path.join(process.cwd(), 'assets/models/f14.glb')) ? process.cwd() : path.join(__dirname, '..');
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/models/models.json'), 'utf8')).f14;
  const inst = loadGlbNode(path.join(ROOT, 'assets/models/f14.glb'));
  const wings: THREE.Object3D[] = [];
  for (const n of ['wing_L', 'wing_R']) { const o = inst.getObjectByName(n); if (o) { o.userData.sign = n === 'wing_R' ? 1 : -1; o.userData.q0 = o.quaternion.clone(); wings.push(o); } }
  check('F-14 模型有 wing_L、wing_R', wings.length === 2);
  if (wings.length !== 2) return;
  const maxSweep = (meta.sweepDeg || 0) * DEG, minSweep = -(meta.spreadDeg || 0) * DEG, Y = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion();
  const setSweep = (t: number) => { for (const w of wings) w.quaternion.copy(w.userData.q0).multiply(q.setFromAxisAngle(Y, -(minSweep + (maxSweep - minSweep) * t) * w.userData.sign)); inst.updateMatrixWorld(true); };
  setSweep(0);      // 和 prepareGltf 一樣：全展開時建粗略外形
  const proxy = buildProxy(inst);
  check('F-14 建得出粗略外形 __proxy', !!proxy);
  if (!proxy) return;
  inst.add(proxy); inst.updateMatrixWorld(true);
  check('shadowExcluded 排除 __proxy', shadowExcluded(proxy));
  const oldSkip = (o: any) => { const m = o.material; return !!m && (Array.isArray(m) ? m.some((x: any) => x.transparent) : m.transparent); };
  setSweep(0); const s0 = silhouette(inst, shadowExcluded), old0 = silhouette(inst, oldSkip);
  setSweep(1); const s1 = silhouette(inst, shadowExcluded), old1 = silhouette(inst, oldSkip);
  const a0 = area(s0), a1 = area(s1);
  check('全展開與全後掠的剪影面積不同（差 ≥ 5%）', Math.abs(a0 - a1) / a0 >= 0.05, `全展開 ${a0.toFixed(1)} m²、全後掠 ${a1.toFixed(1)} m²`);
  const tips = tipCells(s0), leak = tips.filter((i) => s1[i]).length;
  check('全後掠的剪影不含全展開時的翼尖', tips.length > 0 && leak === 0, `翼尖 ${tips.length} 格、全後掠仍有 ${leak} 格`);
  const oldLeak = tips.filter((i) => old1[i]).length;
  check('對照：舊做法（proxy 畫進剪影）全後掠時仍含全展開的翼尖（測試抓得到錯誤）', oldLeak > tips.length * 0.5, `舊做法 ${oldLeak}/${tips.length} 格；舊做法面積 全展開 ${area(old0).toFixed(1)}、全後掠 ${area(old1).toFixed(1)} m²`);
}
declare const __dirname: string; declare const process: any;
