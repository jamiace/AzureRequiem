// 第 45.41 版：隧道裡撞牆／撞頂後，玩家要留在隧道裡（不能被丟到山體外）。各種速度、角度、步長都試
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { tunnelAt } from '../src/world/tunnel';
import { D03_TUNNELS } from '../src/world/d03Tunnels';
import { DEG } from '../src/core/math';
const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
const sim = new Sim(r);
for (const a of sim.aircraft) if (a !== sim.player) { a.alive = false; (a as any).active = false; }
let fails = 0, runs = 0;
const pl = sim.player, st = pl.state;
function inside(p: THREE.Vector3) { const t = tunnelAt(p.x, p.z, true, 0, 0); return !!t && p.y > t.deck - 1 && p.y < t.ceil + 1; }
for (const bore of [0, 1]) for (const frac of [0.3, 0.5, 0.7]) for (const spd of [150, 300, 450, 650]) for (const dt of [1 / 120, 1 / 60, 1 / 45, 0.025]) for (const [kind, ang] of [['wall', 8], ['wall', 25], ['wall', 50], ['wall', 80], ['ceil', 10], ['ceil', 30], ['ceil', 60], ['floor', 20], ['floor', 50], ['corner', 35]] as [string, number][]) for (const side of [1, -1]) for (const [lo, yo] of [[0, 6], [7, 3], [-7, 8]]) {
  const T = D03_TUNNELS[bore], P = T.pts, n = P.length / 3, k = Math.floor(n * frac);
  const ax = P[k * 3], az = P[k * 3 + 1], bx = P[k * 3 + 3], bz = P[k * 3 + 4];
  const L = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / L, dz = (bz - az) / L, nx = -dz, nz = dx;
  const deck = P[k * 3 + 2];
  pl.alive = true; (pl as any).active = true; pl.hp = pl.maxHp; pl.invulUntil = 0; pl.bumpCd = 0; (pl as any).tunBore = -1; (pl as any).tunT = -99; st.pos.set(ax, deck + 6, az); sim.step(1e-4);
  sim.godMode = true;
  // 從中線出發，往牆／頂／地板飛
  const a = ang * DEG;
  let d = new THREE.Vector3(dx, 0, dz);
  if (kind === 'wall') d = new THREE.Vector3(dx * Math.cos(a) + nx * side * Math.sin(a), 0, dz * Math.cos(a) + nz * side * Math.sin(a));
  if (kind === 'ceil') d.set(dx * Math.cos(a), Math.sin(a), dz * Math.cos(a));
  if (kind === 'floor') d.set(dx * Math.cos(a), -Math.sin(a), dz * Math.cos(a));
  if (kind === 'corner') d.set(dx * Math.cos(a) + nx * side * Math.sin(a) * 0.7, Math.sin(a) * 0.7, dz * Math.cos(a) + nz * side * Math.sin(a) * 0.7).normalize();
  st.pos.set(ax + nx * lo * side, deck + yo, az + nz * lo * side);
  st.setHeading((Math.atan2(d.x, -d.z) / DEG + 360) % 360, Math.asin(d.y) / DEG);
  st.vel.copy(st.fwd).multiplyScalar(spd); st.speed = spd;
  pl.input = { ...pl.input, pitch: 0, roll: 0, yaw: 0, throttle: 0.7, brake: 0 } as any;
  runs++;
  let bad = '', hit = false;
  for (let t = 0; t < 0.6; t += dt) {
    const before = pl.invulUntil; sim.step(dt); sim.events.length = 0; if (pl.invulUntil !== before) hit = true;
    const tt = tunnelAt(st.pos.x, st.pos.z, true, 0, 0);
    if (!tt) break;      // 沿隧道飛出洞口了
    if (!inside(st.pos)) { bad = `t=${t.toFixed(3)} pos y=${st.pos.y.toFixed(1)} deck=${tt.deck.toFixed(1)} lat=${tt.lat.toFixed(1)}`; break; }
  }
  if (bad) { fails++; if (fails < 40) console.log('FAIL', bore, frac, spd, (1 / dt).toFixed(0) + 'fps', kind, ang, side, hit ? 'hit' : 'nohit', bad); }
}
console.log(`runs ${runs} fails ${fails}`);
process.exit(fails ? 1 : 0);
