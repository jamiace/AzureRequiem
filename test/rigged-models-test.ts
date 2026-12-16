/**
 * 46.xx（導演：F-14、F-22、F-35 換成自帶可動部位的模型；每個翼面、舵面、噴嘴、減速板、襟翼照模型設定的動作去動；
 *   F-14 主翼後掠時三片襟翼由內到外鎖定，不能插進機身）。由 sim-test 呼叫（npm test）。檢查：
 *   1. models.json 的 rig 每個零件都在模型裡（名稱對得上），每個機種該有的零件都有（數量）
 *   2. 行程：models.json 的 min／max 和模型自帶動畫量出來的一致（這裡從 GLB 的動畫重算，不用工具的結果）
 *   3. 驅動：每個零件都有遊戲輸入會讓它動（主翼折疊除外），任何輸入組合都不超出模型的行程；方向對（拉桿尾翼後緣上、右滾右副翼上…）
 *   4. F-14 襟翼鎖定：遊戲的規則在每個後掠角允許的偏轉，不超過模型 Display_Wing_Sweep_Flap_Lockout 示範的（主翼在動的時候）
 *   5. F-14 襟翼與機身不相交：後掠 0～全後掠 × 每片襟翼在該後掠角允許的整個行程（模型的 -20～35° 乘上鎖定比例），
 *      襟翼的三角形和機身（主翼以外的所有可見網格）做三角形相交測試，並算最小間隙
 */
import * as THREE from 'three';
import { loadGlbNode } from './glb-node';
import { rigAngle, flapEnvelope, nozzleClose, bayOpen, RIG_DRIVE, type RigMeta, type RigInput, type RigPart } from '../src/render/aircraftRig';
declare const require: any; declare const __dirname: string; declare const process: any;
const fs = require('fs'), path = require('path');
type Check = (name: string, ok: boolean, info?: string) => void;
const DEG = Math.PI / 180;
const ROOT = fs.existsSync(path.join(process.cwd(), 'assets/models/f14.glb')) ? process.cwd() : path.join(__dirname, '..');

/** 每個機種該有的零件（用途 → 數量） */
const EXPECT: Record<string, Record<string, number>> = {
  f14: { flap: 6, slat: 2, spoiler: 8, stab: 2, rud: 2, brake: 3 },
  f22: { lef: 2, flap: 2, ail: 2, stab: 2, rud: 2, nozzle: 4 },
  f35: { lef: 4, flap: 2, ail: 2, stab: 2, rud: 2, petal: 30, bay: 4, fold: 2 },
};

function readGlb(file: string) {
  const b = fs.readFileSync(file), jl = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + jl).toString('utf8'));
  const bin = b.subarray(28 + jl);
  const NC: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const acc = (ai: number) => {
    const a = j.accessors[ai], n = NC[a.type], bv = j.bufferViews[a.bufferView], o = (bv.byteOffset || 0) + (a.byteOffset || 0), r = new Float64Array(a.count * n);
    for (let i = 0; i < a.count * n; i++) r[i] = bin.readFloatLE(o + i * 4);      // 動畫資料都是 float
    return r;
  };
  return { j, acc };
}
/** 動畫裡某節點的旋轉，沿 axis 的有號角度（度）；off = 偏離這個轉軸的最大角度 */
function clipAngles(g: ReturnType<typeof readGlb>, node: number, axis: number[]) {
  const n = g.j.nodes[node], q0 = new THREE.Quaternion(...(n.rotation || [0, 0, 0, 1]) as [number, number, number, number]).invert();
  const out: { clip: string; t: Float64Array; a: number[] }[] = []; let off = 0;
  const ax = new THREE.Vector3(axis[0], axis[1], axis[2]).normalize(), q = new THREE.Quaternion(), v = new THREE.Vector3();
  for (const an of g.j.animations || []) for (const ch of an.channels) {
    if (ch.target.node !== node || ch.target.path !== 'rotation') continue;
    const s = an.samplers[ch.sampler], T = g.acc(s.input), O = g.acc(s.output), a: number[] = [];
    for (let k = 0; k < T.length; k++) {
      q.set(O[k * 4], O[k * 4 + 1], O[k * 4 + 2], O[k * 4 + 3]).premultiply(q0);
      if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      v.set(q.x, q.y, q.z);
      const along = v.dot(ax), perp = v.clone().sub(ax.clone().multiplyScalar(along)).length();
      off = Math.max(off, 2 * Math.atan2(perp, q.w) / DEG);
      a.push(2 * Math.atan2(along, q.w) / DEG);
    }
    out.push({ clip: an.name, t: T, a });
  }
  return { out, off };
}
const ZERO: RigInput = { pitch: 0, roll: 0, yaw: 0, tvc: 0, throttle: 0, ab: 0, brake: 0, alphaDeg: 0, sweepDeg: 0, bay: 0, speed: 200 };

export function riggedModelTests(check: Check) {
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/models/models.json'), 'utf8'));
  for (const key of ['f14', 'f22', 'f35']) {
    console.log(`--- 46.xx ${key.toUpperCase()} 可動模型 ---`);
    const m = meta[key], rig: RigMeta = m?.rig;
    check(`${key} models.json 有 rig`, !!rig && rig.parts.length > 0);
    if (!rig) continue;
    const g = readGlb(path.join(ROOT, `assets/models/${key}.glb`));
    const byName = new Map<string, number>(g.j.nodes.map((n: any, i: number) => [n.name, i]));
    // 1. 零件都在、數量對
    const missing = rig.parts.filter((p) => !byName.has(p.name)).map((p) => p.name);
    check(`${key} rig 的零件都在模型裡`, missing.length === 0, missing.join(',') || `${rig.parts.length} 個`);
    const cnt: Record<string, number> = {}; for (const p of rig.parts) cnt[p.role] = (cnt[p.role] || 0) + 1;
    for (const [role, n] of Object.entries(EXPECT[key])) check(`${key} ${role} ${n} 個`, cnt[role] === n, `${cnt[role] || 0}`);
    for (const mm of rig.morphs || []) check(`${key} 形變零件 ${mm.name} 在模型裡、有形變目標`, byName.has(mm.name) && !!g.j.meshes[g.j.nodes[byName.get(mm.name)!].mesh]?.primitives.some((p: any) => p.targets?.length));
    // 2. 行程和模型動畫一致
    let worst = 0, worstName = '', offMax = 0;
    for (const p of rig.parts) {
      const ni = byName.get(p.name); if (ni === undefined) continue;
      const { out, off } = clipAngles(g, ni, p.axis);
      offMax = Math.max(offMax, off);
      let lo = 0, hi = 0; for (const c of out) for (const a of c.a) { lo = Math.min(lo, a); hi = Math.max(hi, a); }
      const e = Math.max(Math.abs(lo - p.min), Math.abs(hi - p.max));
      if (e > worst) { worst = e; worstName = `${p.name} 動畫 ${lo.toFixed(2)}～${hi.toFixed(2)}、rig ${p.min}～${p.max}`; }
      if (!out.length) check(`${key} ${p.name} 模型裡有它的動畫`, false);
    }
    check(`${key} 每個零件的行程 = 模型動畫的範圍（誤差 < 0.05°）`, worst < 0.05, worstName || '全部一致');
    check(`${key} 每個零件的動畫都繞同一個轉軸（偏離 < 0.5°）`, offMax < 0.5, `${offMax.toFixed(3)}°`);
    // 3. 驅動：每個零件都動得到、不超出行程
    const inputs: RigInput[] = [];
    for (const pitch of [-1, 0, 1]) for (const roll of [-1, 0, 1]) for (const yaw of [-1, 1]) for (const brake of [0, 1]) for (const ab of [0, 1]) for (const alphaDeg of [-10, 0, 25]) for (const sweepDeg of [0, 20, 48])
      inputs.push({ pitch, roll, yaw, tvc: pitch, throttle: ab ? 1 : 0.6, ab, brake, alphaDeg, sweepDeg, bay: brake, speed: sweepDeg === 0 ? 60 : 200 });
    const dead: string[] = [], over: string[] = [];
    for (const p of rig.parts) {
      let moved = false;
      for (const i of inputs) { const a = rigAngle(key, p, i, rig.lockout); if (Math.abs(a) > 0.5) moved = true; if (a < p.min - 1e-6 || a > p.max + 1e-6) over.push(`${p.name} ${a.toFixed(1)}`); }
      if (!moved && p.role !== 'fold') dead.push(p.name);
    }
    check(`${key} 每個可動零件都有遊戲輸入驅動（主翼折疊除外）`, dead.length === 0, dead.join(',') || `${rig.parts.length} 個`);
    check(`${key} 任何輸入組合都不超出模型的行程`, over.length === 0, over.slice(0, 5).join(','));
    // 方向
    const ang = (role: string, side: number, i: Partial<RigInput>) => rig.parts.filter((p) => p.role === role && p.side === side).map((p) => rigAngle(key, p, { ...ZERO, ...i }, rig.lockout));
    const all = (xs: number[], f: (x: number) => boolean) => xs.length > 0 && xs.every(f);
    check(`${key} 拉桿：水平尾翼後緣往上`, all([...ang('stab', -1, { pitch: 1 }), ...ang('stab', 1, { pitch: 1 })], (a) => a < -5));
    check(`${key} 右滾：右側水平尾翼比左側更往上（差動）`, ang('stab', 1, { roll: 1 })[0] < ang('stab', -1, { roll: 1 })[0]);
    check(`${key} 右偏：方向舵後緣往右`, all([...ang('rud', -1, { yaw: 1 }), ...ang('rud', 1, { yaw: 1 })], (a) => a > 5));
    if (key === 'f14') {
      check('f14 右滾：右側擾流板升起、左側不動', all(ang('spoiler', 1, { roll: 1 }), (a) => a > 20) && all(ang('spoiler', -1, { roll: 1 }), (a) => a === 0));
      check('f14 減速板：上下三片都打開 60°', all(rig.parts.filter((p) => p.role === 'brake').map((p) => rigAngle(key, p, { ...ZERO, brake: 1 })), (a) => Math.abs(a - 60) < 1e-6));
      check('f14 大攻角：前緣縫翼與襟翼放下（主翼全展開）', all(ang('slat', 1, { alphaDeg: 20 }), (a) => a > 5) && all(ang('flap', 1, { alphaDeg: 20 }), (a) => a > 5));
      const c = (i: Partial<RigInput>) => nozzleClose({ ...ZERO, ...i });
      check('f14 噴口：軍用推力收縮、後燃器張開、慢車張開', c({ throttle: 0.9 }) > 0.9 && c({ throttle: 1, ab: 1 }) === 0 && c({ throttle: 0.1 }) === 0, `收縮量 軍用 ${c({ throttle: 0.9 }).toFixed(2)}`);
    } else {
      check(`${key} 右滾：右副翼後緣往上、左副翼往下`, all(ang('ail', 1, { roll: 1 }), (a) => a < -5) && all(ang('ail', -1, { roll: 1 }), (a) => a > 5));
      check(`${key} 大攻角：前緣襟翼放下`, all([...ang('lef', -1, { alphaDeg: 20 }), ...ang('lef', 1, { alphaDeg: 20 })], (a) => a > 10));
      check(`${key} 減速板：襟副翼往下`, all(ang('flap', 1, { brake: 1 }), (a) => a >= 25));
    }
    if (key === 'f22') {
      check('f22 拉桿：噴嘴上下片都往上（推力向量）', all(rig.parts.filter((p) => p.role === 'nozzle').map((p) => rigAngle(key, p, { ...ZERO, tvc: 1 })), (a) => a >= 19.9));
      const ab = rig.parts.filter((p) => p.role === 'nozzle').map((p) => [p.pos, rigAngle(key, p, { ...ZERO, ab: 1 })] as const);
      check('f22 後燃器：噴嘴上片往上、下片往下（張開）', ab.every(([pos, a]) => (pos === 'upper' ? a > 0 : a < 0)));
    }
    if (key === 'f35') {
      check('f35 減速板：照模型的 Speedbrake 動畫（襟副翼 30°、方向舵 ±30°）', all(ang('flap', -1, { brake: 1 }), (a) => Math.abs(a - 30) < 1e-6) && rig.parts.filter((p) => p.role === 'rud').every((p) => Math.abs(Math.abs(rigAngle(key, p, { ...ZERO, brake: 1 })) - 30) < 1e-6));
      check('f35 彈艙門：發射後打開到模型的最大角度、之後關上', bayOpen(0.5) === 1 && bayOpen(3) === 0 && rig.parts.filter((p) => p.role === 'bay').every((p) => Math.abs(rigAngle(key, p, { ...ZERO, bay: 1 }) - p.max) < 1e-6));
    }
    // 尺寸：和舊模型一致（長度相同；翼展差 ≤ 5%）
    // 47.02（導演：F-14 全後掠要和尾翼閉合）：全後掠改用模型 Parking_Pose 的極限 55°，翼展 10.64 m（原本 48° 時 11.98）
    const old = { f14: { length: 19.1, span: 10.64 }, f22: { length: 18.92, span: 13.73 }, f35: { length: 15.7, span: 13.13 } }[key]!;
    const span = key === 'f14' ? m.spanSwept : m.span;
    check(`${key} 機身長度和舊模型相同`, Math.abs(m.length - old.length) < 0.02, `${m.length} m`);
    check(`${key} 翼展和舊模型差 ≤ 5%${key === 'f14' ? '（全後掠，舊模型的靜止姿勢）' : ''}`, Math.abs(span - old.span) / old.span <= 0.05, `${span} m（舊 ${old.span}）`);
  }
  f14LockoutTests(check, meta.f14);
}

/** 4、5：F-14 襟翼鎖定與不相交 */
function f14LockoutTests(check: Check, m: any) {
  console.log('--- 46.xx F-14 襟翼鎖定與機身間隙 ---');
  const rig: RigMeta = m.rig, lock = rig.lockout!;
  check('f14 有三片襟翼的鎖定規則（內→外）', !!lock && lock.length === 3 && lock[0].lock <= lock[1].lock && lock[1].lock <= lock[2].lock, lock?.map((l) => `${l.idx}: ≤${l.free}° 可動、≥${l.lock}° 鎖住`).join('；'));
  const g = readGlb(path.join(ROOT, 'assets/models/f14.glb')), byName = new Map<string, number>(g.j.nodes.map((n: any, i: number) => [n.name, i]));
  // 4. 遊戲規則 ≤ 模型示範（主翼在動的格子）
  const clip = 'Display_Wing_Sweep_Flap_Lockout';
  const wl = byName.get('wing_L')!;
  const wa = clipAngles(g, wl, m.wingAxis).out.find((c) => c.clip === clip)!;
  let viol = 0, worst = 0, samples = 0;
  for (const idx of [1, 2, 3]) for (const sd of ['L', 'R']) {
    const p = rig.parts.find((x) => x.name === `Wing_Rear_Panel_${sd}_${idx}`)!;
    const fa = clipAngles(g, byName.get(p.name)!, p.axis).out.find((c) => c.clip === clip)!;
    for (let k = 0; k < fa.t.length; k++) {
      const t = fa.t[k], wave = 20 * Math.abs(Math.sin(Math.PI * t + [0, 2, 4][idx - 1] * Math.PI / 3));
      // 波形的振幅（模型：20·sin(πt + φ)，三片相位差 120°）；接近 0 的格子看不出包絡，略過
      if (wave < 4) continue;
      const sweep = Math.abs(interp(wa.t, wa.a, t));
      if (sweep <= 0.05) continue;      // 主翼沒在動
      const envClip = Math.abs(fa.a[k]) / wave, envGame = flapEnvelope(lock, idx, sweep);
      samples++;
      if (envGame > envClip + 0.02) { viol++; worst = Math.max(worst, envGame - envClip); }
    }
  }
  check('f14 遊戲的襟翼鎖定不比模型示範寬鬆（每個後掠角允許的偏轉 ≤ 模型的）', viol === 0 && samples > 100, `${samples} 格，超過 ${viol} 格（最多 ${worst.toFixed(3)}）`);
  check('f14 全展開時三片襟翼都可動、全後掠時都鎖住', [1, 2, 3].every((i) => flapEnvelope(lock, i, 0) === 1 && flapEnvelope(lock, i, m.sweepDeg) === 0));

  // 5. 不相交
  const inst = loadGlbNode(path.join(ROOT, 'assets/models/f14.glb'));
  const wings = ['wing_L', 'wing_R'].map((n) => inst.getObjectByName(n)!);
  const q0 = wings.map((w) => w.quaternion.clone()), wax = new THREE.Vector3(...(m.wingAxis as [number, number, number]));
  const flaps = rig.parts.filter((p) => p.role === 'flap').map((p) => ({ p, o: inst.getObjectByName(p.name)!, q0: inst.getObjectByName(p.name)!.quaternion.clone(), ax: new THREE.Vector3(...(p.axis as [number, number, number])) }));
  const setSweep = (deg: number) => wings.forEach((w, i) => w.quaternion.copy(q0[i]).multiply(new THREE.Quaternion().setFromAxisAngle(i === 0 ? wax : new THREE.Vector3(wax.x, -wax.y, wax.z), deg * DEG)));
  const setFlap = (f: typeof flaps[0], deg: number) => f.o.quaternion.copy(f.q0).multiply(new THREE.Quaternion().setFromAxisAngle(f.ax, deg * DEG));
  // 機身：主翼（含襟翼、擾流板、前緣）以外所有看得到的網格，三角形放進格子
  inst.updateMatrixWorld(true);
  const under = (o: THREE.Object3D, anc: THREE.Object3D) => { for (let q: THREE.Object3D | null = o; q; q = q.parent) if (q === anc) return true; return false; };
  const hidden = (o: THREE.Object3D) => { for (let q: THREE.Object3D | null = o; q; q = q.parent) if (!q.visible) return true; return false; };
  // 只收襟翼可能到得了的範圍（全部後掠角、全部行程的包圍盒外擴 0.6 m）
  const reach = new THREE.Box3();
  for (let s = 0; s <= m.sweepDeg; s += 4) { setSweep(s); for (const f of flaps) for (const a of [-20, 0, 35]) { setFlap(f, a); inst.updateMatrixWorld(true); reach.expandByObject(f.o); } setFlap(flaps[0], 0); }
  flaps.forEach((f) => setFlap(f, 0)); setSweep(0); inst.updateMatrixWorld(true);
  reach.expandByScalar(0.6);
  const F: number[] = [];
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  inst.traverse((o) => {
    const mesh = o as THREE.Mesh; if (!mesh.isMesh || hidden(mesh) || wings.some((w) => under(mesh, w))) return;
    const P = mesh.geometry.getAttribute('position'), I = mesh.geometry.index!, n = I ? I.count : P.count;
    for (let t = 0; t < n; t += 3) {
      for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(P as any, I ? I.getX(t + k) : t + k).applyMatrix4(mesh.matrixWorld);
      if (!v.some((x) => reach.containsPoint(x)) && !new THREE.Box3().setFromPoints(v).intersectsBox(reach)) continue;
      F.push(v[0].x, v[0].y, v[0].z, v[1].x, v[1].y, v[1].z, v[2].x, v[2].y, v[2].z);
    }
  });
  const grid = new TriGrid(F, 0.25);
  // 掃描：後掠 0～全後掠（每 1°，加上規則的轉折點），每片襟翼在該角度允許的行程（模型的 -20～35° × 鎖定比例）
  const sweeps = new Set<number>(); for (let s = 0; s <= m.sweepDeg + 1e-6; s += 1) sweeps.add(s); for (const l of lock) { sweeps.add(l.free); sweeps.add(l.lock); sweeps.add((l.free + l.lock) / 2); }
  // 模型本身的設計：主翼後掠時整片主翼（含收平的襟翼）會滑進機身的翼套裡。收平（0°）就已經在翼套裡的姿勢是模型原本的樣子，
  //   規則要做到的是「襟翼轉了角度才插進機身」不會發生：0° 姿勢在機身外 → 允許的每個偏轉都不能相交；0° 姿勢已經在翼套裡 → 這片襟翼必須鎖住（不偏轉）
  let hits = 0, minGap = Infinity, minAt = '', minGapD = Infinity, minAtD = '', minGapG = Infinity, minAtG = '', cases = 0, inside = 0, insideFree = 0; const hitList: string[] = [], insideFreeList: string[] = [];
  const perFlap: Record<string, number> = {}, enterAt: Record<string, number> = {};
  for (const s of [...sweeps].sort((a, b) => a - b)) {
    setSweep(s);
    for (const f of flaps) {
      const env = flapEnvelope(lock, f.p.idx, s);
      setFlap(f, 0); inst.updateMatrixWorld(true);
      const base = flapVsBody(f.o, grid, 0.4);
      if (base.hit) {
        inside++; if (enterAt[f.p.name] === undefined) enterAt[f.p.name] = s;
        if (env > 0) { insideFree++; if (insideFreeList.length < 6) insideFreeList.push(`${f.p.name} 後掠 ${s.toFixed(2)}° 可動 ${env.toFixed(2)}`); }
        continue;
      }
      const angs = env === 0 ? [0] : [...new Set([f.p.min, -10, -5, 0, 5, 10, 20, f.p.max].map((a) => a * env))];
      for (const a of angs) {
        setFlap(f, a); inst.updateMatrixWorld(true);
        const r = a === 0 ? base : flapVsBody(f.o, grid, 0.4);
        cases++;
        if (r.hit) { hits++; if (hitList.length < 6) hitList.push(`${f.p.name} 後掠 ${s.toFixed(2)}° 偏 ${a.toFixed(1)}°`); }
        if (r.gap < minGap) { minGap = r.gap; minAt = `${f.p.name} 後掠 ${s.toFixed(2)}° 偏 ${a.toFixed(1)}°`; }
        if (a > 0 && a <= RIG_DRIVE.f14.maneuverFlap * env + 1e-9 && r.gap < minGapG) { minGapG = r.gap; minAtG = `${f.p.name} 後掠 ${s.toFixed(2)}° 偏 ${a.toFixed(1)}°`; }
        if (a !== 0 && r.gap < minGapD) { minGapD = r.gap; minAtD = `${f.p.name} 後掠 ${s.toFixed(2)}° 偏 ${a.toFixed(1)}°`; }
        perFlap[f.p.name] = Math.min(perFlap[f.p.name] ?? Infinity, r.gap);
      }
      setFlap(f, 0);
    }
  }
  (globalThis as any).__f14Clearance = { minGap, minAt, minGapD, minAtD, minGapG, minAtG, perFlap, cases, enterAt };
  const nm = (k: string) => k.replace('Wing_Rear_Panel_', '');
  console.log(`  機身三角形（襟翼可達範圍內）${F.length / 9} 個；檢查 ${cases} 種姿勢（另有 ${inside} 種是收平就已經在翼套裡）。`);
  console.log(`  各片最小間隙（0.4 m 以上記 40 cm）：${Object.entries(perFlap).map(([k, g]) => `${nm(k)} ${(g * 100).toFixed(1)} cm`).join('、')}`);
  console.log(`  收平的襟翼開始進入翼套的後掠角：${Object.entries(enterAt).map(([k, s]) => `${nm(k)} ${s.toFixed(2)}°`).join('、') || '無'}`);
  check('f14 襟翼收平就在翼套裡的後掠角，這片襟翼一定已經鎖住', insideFree === 0, insideFree ? insideFreeList.join('；') : `${inside} 種姿勢都鎖住`);
  check('f14 其他姿勢：襟翼在任何後掠角、允許的任何偏轉都不和機身相交', hits === 0 && cases > 200, hits ? hitList.join('；') : `${cases} 種姿勢`);
  check('f14 襟翼和機身的最小間隙 > 0（含收平）', minGap > 0, `${(minGap * 100).toFixed(1)} cm（${minAt}）`);
  check('f14 襟翼偏轉中（≠ 0°，模型全行程 -20～35°）和機身的最小間隙 > 0', minGapD > 0, `${(minGapD * 100).toFixed(1)} cm（${minAtD}）`);
  check('f14 遊戲實際用到的偏轉（機動襟翼 0～10°）和機身的最小間隙 > 0', minGapG > 0, `${(minGapG * 100).toFixed(1)} cm（${minAtG}）`);
  // 對照：不鎖定（照模型的全行程 -20～35° 偏轉）會插進機身 → 證明測試抓得到
  let ctl = 0; const ctlList: string[] = [];
  for (let s = 0; s <= m.sweepDeg; s += 4) {
    setSweep(s);
    for (const f of flaps) {
      setFlap(f, 0); inst.updateMatrixWorld(true); if (flapVsBody(f.o, grid, 0).hit) continue;
      for (const a of [f.p.min, f.p.max]) { setFlap(f, a); inst.updateMatrixWorld(true); if (flapVsBody(f.o, grid, 0).hit) { ctl++; if (ctlList.length < 3) ctlList.push(`${nm(f.p.name)} 後掠 ${s}° 偏 ${a}°`); } }
      setFlap(f, 0);
    }
  }
  check('對照：不鎖定（照模型全行程偏轉）會插進機身（測試抓得到錯誤）', ctl > 0, `${ctl} 種姿勢相交，例 ${ctlList.join('、')}`);
}

function interp(T: Float64Array, A: number[], t: number) {
  if (t <= T[0]) return A[0]; if (t >= T[T.length - 1]) return A[A.length - 1];
  let k = 0; while (k < T.length - 2 && T[k + 1] < t) k++;
  const u = (t - T[k]) / (T[k + 1] - T[k]); return A[k] + (A[k + 1] - A[k]) * u;
}
/** 三角形格子（只做查詢） */
class TriGrid {
  map = new Map<string, number[]>();
  constructor(public T: number[], public cell: number) {
    for (let t = 0; t < T.length / 9; t++) {
      const o = t * 9; const lo = [0, 1, 2].map((c) => Math.min(T[o + c], T[o + 3 + c], T[o + 6 + c])), hi = [0, 1, 2].map((c) => Math.max(T[o + c], T[o + 3 + c], T[o + 6 + c]));
      this.each(lo, hi, (k) => { let a = this.map.get(k); if (!a) this.map.set(k, (a = [])); a.push(t); });
    }
  }
  each(lo: number[], hi: number[], f: (k: string) => void) {
    const c = this.cell, i0 = lo.map((v) => Math.floor(v / c)), i1 = hi.map((v) => Math.floor(v / c));
    for (let x = i0[0]; x <= i1[0]; x++) for (let y = i0[1]; y <= i1[1]; y++) for (let z = i0[2]; z <= i1[2]; z++) f(x + ',' + y + ',' + z);
  }
  near(lo: number[], hi: number[], out: Set<number>) { out.clear(); this.each(lo, hi, (k) => { const a = this.map.get(k); if (a) for (const t of a) out.add(t); }); return out; }
}
const _set = new Set<number>();
/** 襟翼（世界座標）和機身三角形：是否相交、最小距離（只算 maxD 以內的；更遠回傳 maxD） */
function flapVsBody(o: THREE.Object3D, grid: TriGrid, maxD: number) {
  const tris: number[][] = [];
  o.traverse((c) => {
    const m = c as THREE.Mesh; if (!m.isMesh) return;
    const P = m.geometry.getAttribute('position'), I = m.geometry.index, n = I ? I.count : P.count, v = new THREE.Vector3();
    for (let t = 0; t < n; t += 3) { const r: number[] = []; for (let k = 0; k < 3; k++) { v.fromBufferAttribute(P as any, I ? I.getX(t + k) : t + k).applyMatrix4(m.matrixWorld); r.push(v.x, v.y, v.z); } tris.push(r); }
  });
  let hit = false, gap = maxD; const T = grid.T;
  for (const a of tris) {
    const lo = [0, 1, 2].map((c) => Math.min(a[c], a[3 + c], a[6 + c]) - maxD), hi = [0, 1, 2].map((c) => Math.max(a[c], a[3 + c], a[6 + c]) + maxD);
    for (const t of grid.near(lo, hi, _set)) {
      const b = T.slice(t * 9, t * 9 + 9);
      if (triTri(a, b)) { hit = true; gap = 0; continue; }
      if (maxD > 0) gap = Math.min(gap, triDist(a, b));
    }
  }
  return { hit, gap };
}

// ---- 幾何：三角形相交（Möller 1997）與三角形間最短距離 ----
type V = number[];
const sub = (a: V, b: V) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const pt = (T: number[], i: number) => [T[i * 3], T[i * 3 + 1], T[i * 3 + 2]];
function triTri(A: number[], B: number[]): boolean {
  const a = [pt(A, 0), pt(A, 1), pt(A, 2)], b = [pt(B, 0), pt(B, 1), pt(B, 2)];
  const n2 = cross(sub(b[1], b[0]), sub(b[2], b[0])), d2 = -dot(n2, b[0]);
  const da = a.map((p) => dot(n2, p) + d2);
  const eps = 1e-9;
  if ((da[0] > eps && da[1] > eps && da[2] > eps) || (da[0] < -eps && da[1] < -eps && da[2] < -eps)) return false;
  const n1 = cross(sub(a[1], a[0]), sub(a[2], a[0])), d1 = -dot(n1, a[0]);
  const db = b.map((p) => dot(n1, p) + d1);
  if ((db[0] > eps && db[1] > eps && db[2] > eps) || (db[0] < -eps && db[1] < -eps && db[2] < -eps)) return false;
  const L = cross(n1, n2);
  if (dot(L, L) < 1e-18) return false;      // 共面：視為接觸不算穿模（間隙會是 0，另外報）
  const iv = (p: V[], d: number[]) => {
    // 在交線上的區間
    const proj = p.map((x) => dot(L, x));
    const idx = [0, 1, 2];
    const lone = idx.find((i) => (d[i] > 0) !== (d[(i + 1) % 3] > 0) && (d[i] > 0) !== (d[(i + 2) % 3] > 0)) ?? (d.findIndex((x) => Math.abs(x) <= eps) >= 0 ? d.findIndex((x) => Math.abs(x) <= eps) : 0);
    const o1 = (lone + 1) % 3, o2 = (lone + 2) % 3;
    const t = (i: number, j: number) => (Math.abs(d[i] - d[j]) < 1e-15 ? proj[i] : proj[i] + (proj[j] - proj[i]) * d[i] / (d[i] - d[j]));
    const x = t(lone, o1), y = t(lone, o2);
    return [Math.min(x, y), Math.max(x, y)];
  };
  const i1 = iv(a, da), i2 = iv(b, db);
  return i1[1] > i2[0] + 1e-9 && i2[1] > i1[0] + 1e-9;
}
function segSeg(p1: V, q1: V, p2: V, q2: V) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2), a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s = 0, t = 0;
  if (a <= 1e-12 && e <= 1e-12) return Math.sqrt(dot(r, r));
  if (a <= 1e-12) { t = Math.min(1, Math.max(0, f / e)); }
  else { const c = dot(d1, r); if (e <= 1e-12) { s = Math.min(1, Math.max(0, -c / a)); } else { const b = dot(d1, d2), den = a * e - b * b; s = den > 1e-12 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0; t = (b * s + f) / e; if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); } } }
  const c1 = [p1[0] + d1[0] * s, p1[1] + d1[1] * s, p1[2] + d1[2] * s], c2 = [p2[0] + d2[0] * t, p2[1] + d2[1] * t, p2[2] + d2[2] * t];
  const d = sub(c1, c2); return Math.sqrt(dot(d, d));
}
function ptTri(p: V, a: V, b: V, c: V) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  const len = (x: V) => Math.sqrt(dot(x, x));
  if (d1 <= 0 && d2 <= 0) return len(ap);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp); if (d3 >= 0 && d4 <= d3) return len(bp);
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return len(sub(p, [a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v])); }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp); if (d6 >= 0 && d5 <= d6) return len(cp);
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return len(sub(p, [a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w])); }
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return len(sub(p, [b[0] + (c[0] - b[0]) * w, b[1] + (c[1] - b[1]) * w, b[2] + (c[2] - b[2]) * w])); }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return len(sub(p, [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]));
}
/** 兩個不相交三角形的最短距離 = 6 個頂點對三角形 + 9 對邊的最短距離 */
function triDist(A: number[], B: number[]) {
  const a = [pt(A, 0), pt(A, 1), pt(A, 2)], b = [pt(B, 0), pt(B, 1), pt(B, 2)];
  let d = Infinity;
  for (const p of a) d = Math.min(d, ptTri(p, b[0], b[1], b[2]));
  for (const p of b) d = Math.min(d, ptTri(p, a[0], a[1], a[2]));
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) d = Math.min(d, segSeg(a[i], a[(i + 1) % 3], b[j], b[(j + 1) % 3]));
  return d;
}
export { triTri as __triTri, triDist as __triDist };
void ([] as RigPart[]);
