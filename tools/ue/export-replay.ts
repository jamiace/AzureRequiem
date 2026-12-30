/**
 * 重播：Unreal 遊戲用 -AzrFeelLog=檔案 記下的手把原始值和每格時間，原樣餵給網頁版（main.ts 每格的走法），逐格比飛行和畫面。
 * 用法：node tools/ue/run-ts.mjs tools/ue/export-replay.ts <遊戲記的.csv> [最多幾秒]
 */
import './stub-browser';
import * as fs from 'fs';
const pad = { id: 'DualSense', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })) };
Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [pad] }, configurable: true });
import * as THREE from 'three';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { defaultRoster } from '../../src/data/roster';
import { Sim } from '../../src/game/Sim';
import { InputManager } from '../../src/input/Input';
import { CameraController } from '../../src/render/CameraController';
applyTuning(defaultSettings(), defaultTuning as any);
const G = globalThis as any; G.window = G.window || {}; G.window.addEventListener = () => {}; G.window.innerWidth = 1920; G.window.innerHeight = 1080;
const L = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n'), H = L[0].split(','), most = +(process.argv[3] || 14); let sum = 0;
const R = L.slice(1).map((l) => { const v = l.split(','), o: any = {}; H.forEach((h, i) => (o[h] = +v[i])); return o; }).filter((r) => r.dt > 0 && (sum += r.real) <= most);
const r = defaultRoster() as any; r.waves = []; Object.assign(r.settings, { story: false, freeFlight: true, groundDefenses: false, mission: 'D01' }); r.allies = [{ ...r.allies[0], aircraft: 'F-14', std: 'MSL', sp1: 'QAAM', sp2: null }];
const sim = new Sim(r) as any; sim.story.update = () => {}; sim.updateBooms = () => {}; const pl = sim.player, s = pl.state, a0 = R[0]; pl.takeDamage = () => {}; sim.checkCollisions = () => {};
s.quat.set(a0.qx, a0.qy, a0.qz, a0.qw); s.updateAxes(); s.pos.set(a0.px, a0.py, a0.pz); s.speed = a0.speed; s.vel.copy(s.fwd).multiplyScalar(a0.speed); pl.prevVel.copy(s.vel); s.pitchRate = a0.pitchRate; s.rollRate = a0.rollRate;
const im = new InputManager(defaultSettings()), cam = new CameraController(); cam.shakeEnabled = false; const X = new THREE.Vector3(1, 0, 0), D = 180 / Math.PI;
const mx: Record<string, [number, number, number]> = {}; const put = (k: string, w: number, u: number, t: number) => { const d = Math.abs(w - u); if (!mx[k] || d > Math.abs(mx[k][0] - mx[k][1])) mx[k] = [w, u, t]; };
const ang = (a: THREE.Vector3, b: THREE.Vector3) => a.angleTo(b) * D; let t = 0, n = 0; const out = ['t,webRate,ueRate,webG,ueG,webShown,ueShown'];
for (const u of R.slice(1)) {
  t += u.real; n++; pad.axes[0] = u.lx; pad.axes[1] = u.ly; const B = (i: number, v: number) => { pad.buttons[i].value = v; pad.buttons[i].pressed = v > .1; }; B(7, u.r2); B(6, u.l2); B(4, u.l1); B(5, u.r1);
  const f = im.poll(u.real) as any; for (const q of ['pitch', 'roll', 'yaw', 'throttle', 'brake', 'highG', 'autoLevel', 'psm']) pl.input[q] = f[q];
  const dt = Math.min(u.real, .05), k = dt > 1 / 45 ? 2 : 1; for (let i = 0; i < k; i++) { sim.step(dt / k); sim.events.length = 0; } cam.update(dt, pl, 0, 0, false, 16 / 9);
  const uq = new THREE.Quaternion(u.qx, u.qy, u.qz, u.qw), uf = new THREE.Vector3(0, 0, -1).applyQuaternion(uq), c = cam.camera, wn = new THREE.Vector3(0, 0, -1).applyQuaternion(s.quat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(X, s.visPitch)));
  const lift = (q: THREE.Quaternion, v: THREE.Vector3) => { const l = v.clone().applyQuaternion(q.clone().invert()); return Math.atan2(l.y, -l.z) * D; }, ws = lift(c.quaternion, wn), us = lift(new THREE.Quaternion(u.cqx, u.cqy, u.cqz, u.cqw), new THREE.Vector3(u.fx, u.fy, u.fz));
  put('曲線後桿量 俯仰', f.pitch, u.inPitch, t); put('曲線後桿量 滾轉', f.roll, u.inRoll, t); put('油門', f.throttle, u.inThr, t); put('減速', f.brake, u.inBrk, t); put('急轉 0/1', +f.highG, u.highG, t);
  put('俯仰率 度/秒', s.pitchRate * D, u.pitchRate * D, t); put('滾轉率 度/秒', s.rollRate * D, u.rollRate * D, t); put('G', s.g, u.g, t); put('速度 節', s.speed * 1.94384, u.speed * 1.94384, t); put('多抬角 度', s.visPitch * D, u.visPitch * D, t);
  put('機頭方向差 度', ang(s.fwd, uf), 0, t); put('畫面上機身抬 度', ws, us, t); out.push([t, s.pitchRate * D, u.pitchRate * D, s.g, u.g, ws, us].map((v) => v.toFixed(3)).join(','));
}
fs.writeFileSync(process.argv[2].replace('.csv', '_web.csv'), out.join('\n') + '\n');
console.log(`${n} 格、${t.toFixed(1)} 秒、平均 ${(n / t).toFixed(1)} 張。差最多的那一格（網頁／Unreal，第幾秒）`); for (const k in mx) console.log(`  ${k}：${mx[k][0].toFixed(4)}／${mx[k][1].toFixed(4)}（${mx[k][2].toFixed(2)} 秒）`);
