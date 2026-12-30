/**
 * 俯仰整條路的網頁版數字：DualSense 位元組 → 死區與曲線 → 俯仰率 → 機頭 → 畫面上機身抬多少。F-14，照 main.ts 每格的走法。
 *   對照程式 pitch_compare.cpp 跑同一串。用法：node tools/ue/run-ts.mjs tools/ue/export-pitch.ts <資料夾>；輸出 pitch_web.csv
 */
import './stub-browser';
import * as fs from 'fs';
import * as path from 'path';
const pad = { id: 'DualSense', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })) };
Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [pad] }, configurable: true });
import * as THREE from 'three';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { mulberry32 } from '../../src/core/math';
import { defaultRoster } from '../../src/data/roster';
import { Sim } from '../../src/game/Sim';
import { InputManager } from '../../src/input/Input';
import { CameraController } from '../../src/render/CameraController';
applyTuning(defaultSettings(), defaultTuning as any);
const G = globalThis as any; G.window = G.window || {}; G.window.addEventListener = () => {}; G.window.innerWidth = 1920; G.window.innerHeight = 1080;
// 每格幾秒：60 張、不固定 20～50 張、不固定 10～16 張（兩邊同一串亂數）
export const frames = (mode: number) => { const r = mulberry32(11), o: number[] = []; let t = 0; while (t < 5) { const fps = mode === 0 ? 60 : mode === 1 ? 20 + 30 * r() : 10 + 6 * r(); o.push(1 / fps); t += 1 / fps; } return o; };
const CASES: [string, number, number, number][] = [['pull', 255, 128, 0], ['pullAB', 255, 255, 0], ['highG', 255, 255, 255], ['push', 0, 128, 0], ['half', 192, 128, 0]];      // 名稱、左搖桿上下、R2、L2（位元組）
const rows = ['case,kt,mode,t,simt,raw,stick,rate,nose,g,speed,shown,camPitch,fov,scr'];
const dir = process.argv[2]; fs.writeFileSync(path.join(dir, 'pitch_frames.txt'), [0, 1, 2].map((m) => frames(m).map((v) => v.toPrecision(17)).join(' ')).join('\n') + '\n');
const X = new THREE.Vector3(1, 0, 0);
for (const [name, ly, r2, l2] of CASES) for (const kt of [300, 420, 600]) for (const mode of [0, 1, 2]) {
  const r = defaultRoster() as any; r.waves = []; Object.assign(r.settings, { story: false, freeFlight: true, groundDefenses: false, mission: 'D01' }); r.allies = [{ ...r.allies[0], aircraft: 'F-14', std: 'MSL', sp1: 'QAAM', sp2: null }];
  const sim = new Sim(r) as any; sim.story.update = () => {}; sim.updateBooms = () => {}; const pl = sim.player, s = pl.state, v = kt / 1.94384;
  s.pos.set(30000, 3000, 30000); s.setHeading(0, 0); s.speed = v; s.vel.copy(s.fwd).multiplyScalar(v); pl.prevVel.copy(s.vel); s.throttle = .5;
  const im = new InputManager(defaultSettings()), cam = new CameraController(); cam.shakeEnabled = false; let t = 0, turned = 0; const was = new THREE.Vector3().copy(s.fwd);
  for (const T of frames(mode)) {
    const on = t >= 1 && t < 4, ax = (b: number) => (b - 127.5) / 127.5; pad.axes[1] = on ? ax(ly) : ax(128); pad.buttons[7].value = r2 / 255; pad.buttons[7].pressed = r2 > 30; pad.buttons[6].value = on ? l2 / 255 : 0; pad.buttons[6].pressed = on && l2 > 30;
    const f = im.poll(T) as any; for (const q of ['pitch', 'roll', 'yaw', 'throttle', 'brake', 'highG', 'autoLevel', 'psm']) pl.input[q] = f[q];
    const dt = Math.min(T, .05), n = dt > 1 / 45 ? 2 : 1; for (let k = 0; k < n; k++) { sim.step(dt / n); sim.events.length = 0; const a = Math.atan2(s.fwd.clone().cross(was).dot(s.right) * -1, s.fwd.dot(was)); turned += a; was.copy(s.fwd); }
    cam.update(dt, pl, 0, 0, false, 16 / 9); const c = cam.camera, q = s.quat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(X, s.visPitch)), nose = new THREE.Vector3(0, 0, -1).applyQuaternion(q), inv = c.quaternion.clone().invert(), loc = nose.clone().applyQuaternion(inv);
    // scr：機鼻到機尾在畫面上的上下差，佔畫面高度幾 %（機鼻前 9 m、機尾後 9 m）
    const Y = (d: number) => { const p = nose.clone().multiplyScalar(d).add(s.pos).sub(c.position).applyQuaternion(inv); return p.y / -p.z / Math.tan(c.fov * Math.PI / 360) * 50; };
    t += T; rows.push([name, kt, mode, t, sim.time, pad.axes[1], f.pitch, s.pitchRate * 180 / Math.PI, turned * 180 / Math.PI, s.g, s.speed * 1.94384, Math.atan2(loc.y, -loc.z) * 180 / Math.PI, 0, c.fov, Y(9) - Y(-9)].join(','));
  }
}
fs.writeFileSync(path.join(dir, 'pitch_web.csv'), rows.join('\n') + '\n'); console.log(`${rows.length - 1} 格`);
