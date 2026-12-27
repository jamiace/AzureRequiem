/**
 * UE5 移植：機砲、飛彈、鎖定、熱焰彈、打靶場的網頁版參考值（C++ 的 Sim、WeaponSystem、RangeMode 逐格比對用）
 *   場景：自由飛行的玩家 F-14 ＋ 打靶場 5 個標靶 ＋ 兩架沒有 AI、照固定操縱量轉彎的敵機；亂數換成 mulberry32（同 azr3::Random）。
 *   操作照固定腳本：選目標、換兵裝、機砲、發射、熱焰彈（輸入表也寫進檔案，C++ 照著做）。導演（Director）在自由飛行不動，這裡關掉以免多抽亂數。
 *   輸出 <輸出資料夾>/weapons_golden.jsonl（第一行是起始狀態，之後每步一行）、islands.bin（同一份合成高度圖）
 * 用法：node tools/ue/run-ts.mjs tools/ue/export-weapons.ts <輸出資料夾>
 */
import './stub-browser';
import * as fs from 'fs';
import * as path from 'path';
import * as THREE from 'three';
import islandsBin from '../../assets/terrain/islands.bin';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { mulberry32 } from '../../src/core/math';
import { defaultRoster } from '../../src/data/roster';
import { AircraftRegistry } from '../../src/data/aircraft';
import { Aircraft } from '../../src/game/Aircraft';
import { Sim } from '../../src/game/Sim';
import { RangeMode, RANGE_ORIGIN } from '../../src/game/Range';
import { gunSolution, gunLeadPoint } from '../../src/combat/WeaponSystem';

const outDir = process.argv[2];
if (!outDir) { console.error('用法：node tools/ue/run-ts.mjs tools/ue/export-weapons.ts <輸出資料夾>'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'islands.bin'), islandsBin as unknown as Uint8Array);
applyTuning(defaultSettings(), defaultTuning as any);

const r = defaultRoster() as any;
r.waves = []; r.settings.story = false; r.settings.freeFlight = true; r.settings.groundDefenses = false; r.settings.mission = 'D01';
r.allies = [{ ...r.allies[0], aircraft: 'F-14' }];
const sim = new Sim(r) as any;
sim.story.update = () => {}; sim.updateBooms = () => {};
const smokes: number[][] = [], booms: number[][] = [];
const v3 = (v: THREE.Vector3) => [v.x, v.y, v.z];
const fx = { explosion: (p: THREE.Vector3, s: number) => booms.push([...v3(p), s]), smokeColumn: (p: THREE.Vector3, s: number, dt: number, k: number) => smokes.push([...v3(p), s, k]) };
const range = new RangeMode(new THREE.Scene(), fx as any, sim);
for (const t of range.targets) (t as any).kind = 'boss';      // 標靶不會自己開火（網頁版的打靶場只跑 stepProjectiles，不跑 updateGround）
sim.ground = range.targets;
const pl: Aircraft = sim.player, sp = range.spawn();
const put = (a: Aircraft, p: number[], head: number, pitch: number, v: number) => { a.state.pos.set(p[0], p[1], p[2]); a.state.setHeading(head, pitch); a.state.speed = v; a.state.vel.copy(a.state.fwd).multiplyScalar(v); a.prevVel.copy(a.state.vel); a.state.throttle = 0.6; };
put(pl, [sp.pos.x, sp.pos.y + 200, sp.pos.z + 3000], 0, 0, 220);
const foes: Aircraft[] = [['Su-35', 400, 900, -200, 30], ['Su-30', -900, 1200, -1500, 300]].map(([id, x, y, z, h]: any, i) => {
  const a = new Aircraft(AircraftRegistry.get(id), 'enemy', { slot: 'e' + i, callsign: 'FOE' + i, aircraft: id, std: 'MSL', sp1: null, sp2: null, aiStyle: 'balanced', pilot: '' } as any);
  put(a, [RANGE_ORIGIN.x + x, y, RANGE_ORIGIN.z + z], h, 0, 200); a.spawned = true; a.flares = 20; sim.aircraft.push(a); return a;
});
// ---- 固定腳本：每步的操作。gun 機砲、fire 發射、flare 熱焰彈、wpn 換兵裝、tgt 換目標、aim 機砲追瞄（1 = 準星在前置點上、2 = 貼在框邊）、ef 敵機放熱焰彈
const N = 60 * 70, inp: any[] = [];
for (let i = 0; i < N; i++) {
  const s = i / 60;
  inp.push({
    gun: s % 6 > 3.4, fire: i % 97 === 0 && s > 2, flare: i % 400 === 399, wpn: i % 700 === 699, tgt: i === 90 || i % 330 === 130,
    aim: Math.floor(s / 6) % 3, ef: i % 170 === 169,
    p: 0.1, r: 0, th: 0.35,
  });
}
const name = (a: Aircraft | null) => (a ? a.callsign : '');
const fd = fs.openSync(path.join(outDir, 'weapons_golden.jsonl'), 'w');
const w = (o: any) => fs.writeSync(fd, JSON.stringify(o) + '\n');
w({ origin: v3(RANGE_ORIGIN), player: [...v3(pl.pos), 0, 0, 220], foes: foes.map((f, i) => ({ id: ['Su-35', 'Su-30'][i], at: [...v3(f.pos), [30, 300][i], 0, 200] })), N });
const lead = new THREE.Vector3(), pip = new THREE.Vector3(), lp = new THREE.Vector3();
Math.random = mulberry32(7);      // 建構時導演會抽掉幾個亂數，正式開始前重新設種子
for (let i = 0; i < N; i++) {
  const k = inp[i], s = i / 60;
  pl.input.pitch = k.p; pl.input.roll = k.r; pl.input.throttle = k.th;
  foes.forEach((f, j) => { f.input.pitch = 0.25; f.input.roll = i < 50 ? (j ? -0.6 : 0.6) : 0; f.input.throttle = 0.6; f.cmdFlare = k.ef; });
  pl.cmdGun = k.gun; pl.cmdFire = k.fire; pl.cmdFlare = k.flare;
  if (k.wpn) { pl.weapons.cycle(); sim.retargetForWeapon(pl); }
  if (k.tgt) sim.cycleTarget(pl);
  let gs: number[] = [];
  if (pl.target) {
    const t = gunSolution(pl, pl.target, lead, pip); gs = [t, ...v3(lead), ...v3(pip), gunLeadPoint(pl, pl.target, lp)];
    // 機頭往前置點轉（每步最多 1.5°）；角度寫進 k.hd，C++ 照抄
    if (s % 9 < 8) {
      const d = lead.clone().sub(pl.pos).normalize(), f = pl.state.fwd, a = Math.acos(Math.min(1, f.dot(d)));
      const m = f.clone().lerp(d, Math.min(1, 1.5 * Math.PI / 180 / Math.max(a, 1e-6))).normalize();
      k.hd = [Math.atan2(m.x, -m.z) * 180 / Math.PI, Math.asin(m.y) * 180 / Math.PI]; pl.state.setHeading(k.hd[0], k.hd[1]);
    }
    if (k.aim) { pl.gunAim.target = pl.target; pl.gunAim.t = sim.time; pl.gunAim.on = k.aim === 1; pl.gunAim.local.set(0.02, 0.01, -1).normalize(); }
  }
  smokes.length = booms.length = 0;
  sim.step(1 / 60); range.update(1 / 60);
  w({
    k: { ...k }, gs, next: name(sim.peekNextTarget(pl)), tg: name(pl.target), sel: pl.weapons.selected, ammo: pl.weapons.slots.map((s) => s.ammo), rails: pl.weapons.slots.map((s) => s.rails.slice()), fl: pl.flares,
    lk: pl.weapons.locks.map((l) => [name(l.target), l.progress, l.locked]), p: v3(pl.pos), foe: foes.map((f) => [...v3(f.pos), f.hp, f.alive ? 1 : 0]),
    ms: sim.missiles.map((m: any) => [...v3(m.pos), m.speed, name(m.target), m.outcome]), nb: sim.bullets.length, b: sim.bullets.length ? v3(sim.bullets[sim.bullets.length - 1].pos) : [],
    nf: sim.flares.length, ev: sim.events.map((e: any) => [e.type, e.size ?? 0, e.part ?? '', e.reason ?? '']), hits: range.targets.map((t) => t.hits), down: range.targets.map((t) => t.downT), smokes: smokes.slice(), booms: booms.slice(),
    ang: (range as any).boards.map((b: any) => -b.pivot.rotation.x),
  });
  sim.events.length = 0;
}
fs.closeSync(fd);
console.log(`武器比對：${N} 步；標靶命中 ${range.targets.map((t) => t.hits).join('／')}；敵機 ${foes.map((f) => (f.alive ? '活著 ' + f.hp.toFixed(1) : '擊落')).join('、')}；機砲射出 ${pl.stats.gunFired}、命中 ${pl.stats.gunHits}；飛彈射出 ${pl.stats.mslFired}、命中 ${pl.stats.mslHits}`);
