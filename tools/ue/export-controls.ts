/**
 * 用網頁版的 InputManager、stepFlight、CameraController 跑同一串原始操作（手把軸、扳機、按鍵），每格 1/60 秒，把每格的輸入結果、飛機狀態、鏡頭寫出來，
 * 給 tools/ue/controls_parity_test.cpp 比對 Unreal 版（AzrInputCore、AzrFlightCore、AzrCameraCore）是否逐格一致。
 * 用法：node tools/ue/run-export-controls.mjs <輸出資料夾>
 */
import * as fs from 'fs';
import * as path from 'path';
const G = globalThis as any;
G.window = { addEventListener() {}, innerWidth: 1920, innerHeight: 1080 };
const pad = { id: 'DualSense', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })) };
Object.defineProperty(G, 'navigator', { value: { getGamepads: () => [pad] }, configurable: true });
import { AIRCRAFT } from '../../src/data/aircraft';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { AircraftState, neutralInput, stepFlight } from '../../src/flight/FlightPhysics';
import { InputManager } from '../../src/input/Input';
import { CameraController } from '../../src/render/CameraController';

const outDir = process.argv[2]; if (!outDir) { console.error('要給輸出資料夾'); process.exit(1); }
applyTuning(defaultSettings(), defaultTuning as any);
const DT = 1 / 60, def = AIRCRAFT['F-14'], KEYS = ['KeyS', 'KeyW', 'KeyA', 'KeyD', 'ShiftLeft', 'KeyX', 'KeyQ', 'KeyE', 'KeyC', 'KeyH'];

// 固定亂數：真人的操作＝推住、放開、反打、半桿、扳機按到不同深度，隔一段時間換
let seed = 20261226; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const rows = ['seq,step,x,y,rx,ry,r2,l2,l1,r1,' + KEYS.join(',') + ',pitch,roll,yaw,throttle,brake,highG,autoLevel,px,py,pz,qx,qy,qz,qw,speed,g,abVis,airbrake,sweep,cx,cy,cz,cqx,cqy,cqz,cqw,fov,lookX,lookY'];
for (let seq = 0; seq < 6; seq++) {
  const im = new InputManager(defaultSettings()), cam = new CameraController(), s = new AircraftState(); cam.shakeEnabled = false; if (seq === 5) cam.mode = 'nose';
  s.pos.set(0, 3000, 0); s.setHeading(90, 0); s.speed = def.cruiseSpeed; s.vel.copy(s.fwd).multiplyScalar(s.speed);
  const ac: any = { state: s, def, target: null, get pos() { return s.pos; } }, tgt = [0, 0, 0, 0, 0, 0], next = [0, 0, 0, 0, 0, 0, 0]; let l1 = false, r1 = false; const keys = new Set<string>();
  for (let k = 0; k < 60 * 60; k++) {
    const t = k * DT;
    if (seq !== 4) {      // 第 4 串只用鍵盤
      for (let a = 0; a < 6; a++) if (t >= next[a]) { const u = rnd(); tgt[a] = a < 4 ? (u < .35 ? 0 : u < .65 ? (rnd() < .5 ? -1 : 1) : rnd() * 2 - 1) * (a >= 2 && seq < 2 ? 0 : 1) : u < .5 ? 0 : u < .75 ? 1 : rnd(); next[a] = t + .1 + rnd() * 2.2; }
      if (t >= next[6]) { const u = rnd(); l1 = u < .2 || u > .9; r1 = u > .7; next[6] = t + .05 + rnd() * 1.5; }
      for (let a = 0; a < 4; a++) { const d = tgt[a] - pad.axes[a]; pad.axes[a] += Math.max(-.25, Math.min(.25, d)); if (tgt[a] === 0 && Math.abs(d) <= .25 && d !== 0) pad.axes[a] = -Math.sign(d) * -.3 * rnd(); }      // 放開時衝過中心
      for (const [a, i] of [[4, 7], [5, 6]]) { const b = pad.buttons[i]; b.value += Math.max(-.2, Math.min(.2, tgt[a] - b.value)); b.pressed = b.value > .12; }
      pad.buttons[4] = { pressed: l1, touched: l1, value: l1 ? 1 : 0 }; pad.buttons[5] = { pressed: r1, touched: r1, value: r1 ? 1 : 0 };
    } else { pad.axes.fill(0); pad.buttons.forEach((b) => { b.pressed = false; b.value = 0; }); }
    if (seq === 3 || seq === 4) for (const c of KEYS) if (rnd() < .015) keys.has(c) ? keys.delete(c) : rnd() < .5 && keys.add(c);
    im.keys.clear(); keys.forEach((c) => im.keys.add(c));
    const raw = [pad.axes[0], pad.axes[1], pad.axes[2], pad.axes[3], pad.buttons[7].value, pad.buttons[6].value, l1 ? 1 : 0, r1 ? 1 : 0, ...KEYS.map((c) => keys.has(c) ? 1 : 0)];
    if (seq === 4) raw[6] = raw[7] = 0;
    const f = im.poll(DT); stepFlight(s, def, { ...neutralInput(), pitch: f.pitch, roll: f.roll, yaw: f.yaw, throttle: f.throttle, brake: f.brake, highG: f.highG, autoLevel: f.autoLevel, psm: f.psm }, DT);
    cam.update(DT, ac, f.lookX, f.lookY, false, 16 / 9); const c = cam.camera;
    rows.push([seq, k, ...raw, f.pitch, f.roll, f.yaw, f.throttle, f.brake, f.highG ? 1 : 0, f.autoLevel ? 1 : 0, s.pos.x, s.pos.y, s.pos.z, s.quat.x, s.quat.y, s.quat.z, s.quat.w, s.speed, s.g, s.abVis, s.airbrake, s.sweep,
      c.position.x, c.position.y, c.position.z, c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w, c.fov, f.lookX, f.lookY].map((v) => Number(v).toPrecision(17)).join(','));
    if (s.pos.y < 300) { s.pos.y = 3000; }      // 只比操控，不讓它撞海
  }
}
fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(path.join(outDir, 'controls_golden.csv'), rows.join('\n') + '\n'); console.log(`${rows.length - 1} 格`);
