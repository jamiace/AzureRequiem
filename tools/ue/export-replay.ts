/**
 * 重播：Unreal 遊戲平常就記著的手感紀錄（先用 feel_log_to_csv.py 轉成 csv）裡的手把原始值和每格時間，原樣餵給網頁版（main.ts 每格的走法），逐格比飛行和畫面。
 * 用法：node tools/ue/run-ts.mjs tools/ue/export-replay.ts <遊戲記的.csv> [最多幾秒] [從第幾秒]
 * 每 10 秒左右（等急轉放開）從紀錄的位置、姿態重新接一次；重生、演出、代飛、被震波掀翻的段落跳過。接上後 .5 秒內不比飛行、1.5 秒內不比鏡頭（網頁版鏡頭要重新跟上）。
 * 手把設定用網頁版預設值；導演改過設定的話，紀錄檔頭那一行會寫，要先改這裡。
 * 重新接上的瞬間如果剛做完急轉，速度會差幾節（紀錄沒有存全部的內部狀態）；換個起點再跑一次就看得出來是不是真的差。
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
const L = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n'), H = L[0].split(','), from = +(process.argv[4] || 0), most = from + +(process.argv[3] || 14); let sum = 0;
const R = L.slice(1).map((l) => { const v = l.split(','), o: any = {}; H.forEach((h, i) => (o[h] = +v[i])); return o; }).filter((r) => r.dt > 0 && (sum += r.real) <= most && sum >= from);
const r = defaultRoster() as any; r.waves = []; Object.assign(r.settings, { story: false, freeFlight: true, groundDefenses: false, mission: 'D01' }); r.allies = [{ ...r.allies[0], aircraft: 'F-14', std: 'MSL', sp1: 'QAAM', sp2: null }];
const sim = new Sim(r) as any; sim.story.update = () => {}; sim.updateBooms = () => {}; const pl = sim.player, s = pl.state, a0 = R[0]; pl.takeDamage = () => {}; sim.checkCollisions = () => {};
const im = new InputManager(defaultSettings()) as any; let cam = new CameraController(); const X = new THREE.Vector3(1, 0, 0), D = 180 / Math.PI;
const mx: Record<string, [number, number, number]> = {}; const put = (k: string, w: number, u: number, t: number) => { const d = Math.abs(w - u); if (!mx[k] || d > Math.abs(mx[k][0] - mx[k][1])) mx[k] = [w, u, t]; };
const ang = (a: THREE.Vector3, b: THREE.Vector3) => a.angleTo(b) * D; let t = 0, n = 0, segs = 0, skip = 0, hold = 0, age = 1e9, last: any = null;
const KEYS = ['KeyS', 'KeyW', 'KeyA', 'KeyD', 'ShiftLeft', 'KeyX', 'KeyQ', 'KeyE', 'KeyC', 'KeyH'];
const seed = (a: any) => {
  s.quat.set(a.qx, a.qy, a.qz, a.qw); s.updateAxes(); s.pos.set(a.px, a.py, a.pz); s.speed = a.speed; if (a.vx === undefined) s.vel.copy(s.fwd).multiplyScalar(a.speed); else s.vel.set(a.vx, a.vy, a.vz); pl.prevVel.copy(s.vel);
  s.pitchRate = a.pitchRate; s.rollRate = a.rollRate; s.g = a.g; s.visPitch = a.visPitch; for (const k of ['hgGain', 'pathRate', 'throttle', 'abVis']) if (a[k] !== undefined) s[k] = a[k]; s.psm = 'none'; s.hgPhase = 'none';
  cam = new CameraController(); cam.shakeEnabled = false; age = 0; segs++;
}; const out = ['t,real,webRate,ueRate,webG,ueG,webShown,ueShown,webSweep,ueSweep,webFov,ueFov,webKt,ueKt,inPitch,highG,age'];
const c0 = new THREE.Quaternion(), u0 = new THREE.Quaternion(), fw = new THREE.Vector3();
/** 原本在畫面正中央的遠處景物，這一格上下移了畫面高度的幾成，換成每秒 */
const sweep = (a: THREE.Quaternion, b: THREE.Quaternion, fov: number, sec: number) => { fw.set(0, 0, -1).applyQuaternion(a).applyQuaternion(b.clone().invert()); return -fw.y / -fw.z / (2 * Math.tan(fov / 2 / D)) / sec; };
seed(a0); last = a0;
for (const u of R.slice(1)) {
  t += u.real;
  u0.set(last.cqx, last.cqy, last.cqz, last.cqw);
  const jump = Math.hypot(u.px - last.px, u.py - last.py, u.pz - last.pz) > u.speed * Math.min(u.real, .1) * 1.5 + 30; last = u; hold = u.steps === 0 ? hold + u.real : 0;      // 遊戲把飛機停住（剛進場那半秒）也算跳過
  if (jump || hold > .1 || ((u.mode || 0) & 224)) { skip++; age = 1e9; continue; }
  if (age > 1e8 || (age > 10 && (u.hgGain || 0) < .01 && Math.abs(u.g - 1) < .5)) { im.poll(u.real); seed(u); continue; }
  age += u.real; n++; KEYS.forEach((k, i) => { if ((u.keys || 0) >> i & 1) im.keys.add(k); else im.keys.delete(k); }); pad.axes[0] = u.lx; pad.axes[1] = u.ly; const uc = new THREE.Quaternion(u.cqx, u.cqy, u.cqz, u.cqw); const B = (i: number, v: number) => { pad.buttons[i].value = v; pad.buttons[i].pressed = v > .1; }; B(7, u.r2); B(6, u.l2); B(4, u.l1); B(5, u.r1);
  // AZR_WEB=60：網頁版用 60 張以上跑同一串（他的紀錄張數低時，網頁版一格超過 .05 秒會變慢動作，直接逐格比會以為轉速不同）；沒給＝網頁版也用紀錄裡的張數
  const m = process.env.AZR_WEB ? Math.max(1, Math.ceil(u.real * +process.env.AZR_WEB - .01)) : 1; let f: any; c0.copy(cam.camera.quaternion);
  for (let j = 0; j < m; j++) {
    f = im.poll(u.real / m); for (const q of ['pitch', 'roll', 'yaw', 'throttle', 'brake', 'highG', 'autoLevel', 'psm']) pl.input[q] = f[q];
    const dt = Math.min(u.real / m, .05), k = dt > 1 / 45 ? 2 : 1; for (let i = 0; i < k; i++) { sim.step(dt / k); sim.events.length = 0; } cam.update(dt, pl, 0, 0, false, 16 / 9);
  }
  const uq = new THREE.Quaternion(u.qx, u.qy, u.qz, u.qw), uf = new THREE.Vector3(0, 0, -1).applyQuaternion(uq), c = cam.camera, wn = new THREE.Vector3(0, 0, -1).applyQuaternion(s.quat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(X, s.visPitch)));
  const lift = (q: THREE.Quaternion, v: THREE.Vector3) => { const l = v.clone().applyQuaternion(q.clone().invert()); return Math.atan2(l.y, -l.z) * D; }, ws = lift(c.quaternion, wn), us = lift(new THREE.Quaternion(u.cqx, u.cqy, u.cqz, u.cqw), new THREE.Vector3(u.fx, u.fy, u.fz));
  if (age < .5) continue;
  put('曲線後桿量 俯仰', f.pitch, u.inPitch, t); put('曲線後桿量 滾轉', f.roll, u.inRoll, t); put('油門', f.throttle, u.inThr, t); put('減速', f.brake, u.inBrk, t); put('急轉 0/1', +f.highG, u.highG, t);
  put('俯仰率 度/秒', s.pitchRate * D, u.pitchRate * D, t); put('滾轉率 度/秒', s.rollRate * D, u.rollRate * D, t); put('G', s.g, u.g, t); put('速度 節', s.speed * 1.94384, u.speed * 1.94384, t); put('多抬角 度', s.visPitch * D, u.visPitch * D, t);
  put('機頭方向差 度', ang(s.fwd, uf), 0, t); if (age >= 1.5 || segs === 1) put('畫面上機身抬 度', ws, us, t); out.push([t, u.real, s.pitchRate * D, u.pitchRate * D, s.g, u.g, ws, us, sweep(c0, cam.camera.quaternion, cam.camera.fov, u.real), sweep(u0, uc, u.fov, u.real), cam.camera.fov, u.fov, s.speed * 1.94384, u.speed * 1.94384, u.inPitch, u.highG, age].map((v) => v.toFixed(3)).join(','));
}
fs.writeFileSync(process.argv[2].replace('.csv', '_web.csv'), out.join('\n') + '\n');
console.log(`${n} 格、${t.toFixed(1)} 秒、平均 ${((n + skip + segs) / t).toFixed(1)} 張，分 ${segs} 段，跳過 ${skip} 格。差最多的那一格（網頁／Unreal，第幾秒）`); for (const k in mx) console.log(`  ${k}：${mx[k][0].toFixed(4)}／${mx[k][1].toFixed(4)}（${mx[k][2].toFixed(2)} 秒）`);
