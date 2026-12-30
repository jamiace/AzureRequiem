/**
 * 手感、飛彈整條路的網頁版參考：照 main.ts 每格的走法（dt＝這格幾秒，最多 .05，超過 1/45 切兩步），原始搖桿 → InputManager → Sim → CameraController。
 *   對照程式 feel_compare.cpp 用 Unreal 的走法（固定 1/60 秒、前後步補間、flyPlayer）跑同一串操作。
 * 用法：node tools/ue/run-ts.mjs tools/ue/export-feel.ts <資料夾>（先跑 export-weapons 產生 islands.bin）；輸出 web.csv
 */
import './stub-browser';
import * as fs from 'fs';
import * as path from 'path';
const pad = { id: 'DualSense', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })) };
Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [pad] }, configurable: true });
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { mulberry32 } from '../../src/core/math';
import { defaultRoster } from '../../src/data/roster';
import { AircraftRegistry } from '../../src/data/aircraft';
import { Aircraft } from '../../src/game/Aircraft';
import { Sim } from '../../src/game/Sim';
import { InputManager } from '../../src/input/Input';
import { CameraController } from '../../src/render/CameraController';
applyTuning(defaultSettings(), defaultTuning as any);
const G = globalThis as any; G.window = G.window || {}; G.window.addEventListener = () => {}; G.window.innerWidth = 1920; G.window.innerHeight = 1080;
// 情境：[名稱, 兵裝 std, sp1, 選第幾格, 目標 [前方公尺, 右方公尺, 高差, 相對航向, 滾轉桿, 俯仰桿], 自機搖桿(t)→[滾,俯,R2]]
const CASES: any[] = [
  ['roll', 'MSL', 'QAAM', 0, null, (t: number) => [t >= 1 && t < 3 ? 1 : 0, 0, .5]],
  ['pull', 'MSL', 'QAAM', 0, null, (t: number) => [t >= 1 && t < 1.7 ? 1 : 0, t >= 1.7 ? 1 : 0, 1]],
  ['msl_tail', 'MSL', 'QAAM', 0, [1500, 60, 40, 0, 0, 0], () => [0, 0, .5]],
  ['msl_turn', 'MSL', 'QAAM', 0, [1600, 100, 0, 40, .6, .5], (t: number) => [t > 1 && t < 1.6 ? .7 : 0, t > 1.6 ? .5 : 0, .6]],
  ['qaam_side', 'MSL', 'QAAM', 1, [1100, 700, 100, 330, 0, 0], () => [0, 0, .5]],
  ['aam4', 'MSL', '4AAM', 1, [2600, 300, 200, 180, 0, 0], () => [0, 0, .5]],
];
const rows = ['case,hz,t,simt,px,py,pz,bank,pitchDeg,speed,cx,cy,cz,qx,qy,qz,qw,fov,mx,my,mz,mspd,mage,tx,ty,tz,fired,lock,done'];
const JET = process.argv[3] || 'F-14';      // 第三個參數：換機種（F-22＝網頁版預設的自機）
for (const [name, std, sp1, sel, tg, stick] of CASES) for (const hz of [60, 16, 10]) {
  const r = defaultRoster() as any; r.waves = []; Object.assign(r.settings, { story: false, freeFlight: true, groundDefenses: false, mission: 'D01' });
  r.allies = [{ ...r.allies[0], aircraft: JET, std, sp1, sp2: null }];
  const sim = new Sim(r) as any; sim.story.update = () => {}; sim.updateBooms = () => {}; const pl: Aircraft = sim.player;
  const put = (a: Aircraft, x: number, y: number, z: number, h: number, v: number) => { a.state.pos.set(x, y, z); a.state.setHeading(h, 0); a.state.speed = v; a.state.vel.copy(a.state.fwd).multiplyScalar(v); a.prevVel.copy(a.state.vel); a.state.throttle = .5; };
  put(pl, 30000, 3000, 30000, 0, 250); let foe: Aircraft | null = null;
  if (tg) { foe = new Aircraft(AircraftRegistry.get('Su-35'), 'enemy', { slot: 'e0', callsign: 'FOE', aircraft: 'Su-35', std: 'MSL', sp1: null, sp2: null, aiStyle: 'balanced', pilot: '' } as any); put(foe, 30000 + tg[1], 3000 + tg[2], 30000 - tg[0], tg[3], 230); foe.spawned = true; foe.flares = 0; (foe as any).ai = null; sim.aircraft.push(foe); }
  pl.weapons.selected = sel; pl.target = foe; const im = new InputManager(defaultSettings()), cam = new CameraController(); cam.shakeEnabled = false; pad.axes.fill(0); for (const b of pad.buttons) { b.value = 0; b.pressed = false; }
  Math.random = mulberry32(7); let fired = 0, m: any = null, done = '', last: any = null; const T = 1 / hz;
  for (let k = 0; k * T < 12; k++) {
    const t = k * T, [ro, pi, th] = stick(t); pad.axes[0] = ro; pad.axes[1] = pi; pad.buttons[7].value = th; pad.buttons[7].pressed = th > .1;
    const f = im.poll(T), i = pl.input as any; for (const q of ['pitch', 'roll', 'yaw', 'throttle', 'brake', 'highG', 'autoLevel', 'psm']) i[q] = (f as any)[q];
    if (foe) { foe.input.roll = sim.time < 1 ? tg[4] : 0; foe.input.pitch = tg[5]; foe.input.throttle = .6; }
    const lock = !!pl.weapons.locks[0]?.locked; if (foe && !fired && lock && t >= 2) { pl.cmdFire = true; fired = t; }
    const dt = Math.min(T, .05), n = dt > 1 / 45 ? 2 : 1;
    for (let s = 0; s < n; s++) { sim.step(dt / n); pl.cmdFire = false; for (const e of sim.events as any[]) { if (e.type === 'launch' && e.owner === pl && !m) m = e.missile; if (e.type === 'missileEnd' && e.missile === m) { done = m.outcome; last = m; } } sim.events.length = 0; }
    cam.update(dt, pl as any, f.lookX, f.lookY, false, 16 / 9); const c = cam.camera, p = pl.pos, a = pl.state;
    rows.push([name, hz, t + T, sim.time, p.x, p.y, p.z, Math.atan2(-a.right.y, a.up.y) * 180 / Math.PI, Math.asin(a.fwd.y) * 180 / Math.PI, a.speed, c.position.x, c.position.y, c.position.z, c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w, c.fov,
      ...(m && !last ? [m.pos.x, m.pos.y, m.pos.z, m.speed, m.age] : m ? [m.pos.x, m.pos.y, m.pos.z, 0, -1] : [0, 0, 0, 0, -1]), ...(foe ? [foe.pos.x, foe.pos.y, foe.pos.z] : [0, 0, 0]), fired, lock ? 1 : 0, done || '-'].join(','));
  }
}
fs.writeFileSync(path.join(process.argv[2], JET === 'F-14' ? 'web.csv' : `web_${JET}.csv`), rows.join('\n') + '\n'); console.log(`${rows.length - 1} 格`);
