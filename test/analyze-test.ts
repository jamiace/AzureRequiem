declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;      // 遊戲裡套用的 tuning 值（程式預設是 69）
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves(); r.settings.altitude = Math.round(15000 * 0.3048);
const sim = new Sim(r); sim.godMode = true; sim.player.ai = new AIController(sim.player, sim, 0, true);
const radio = new Radio(loadSettings());
const s2: any = sim.s2!; let last = -1, sub = '';
for (let i = 0; i < 30; i++) sim.step(1 / 30);
s2.debugStage('search');
console.log('after debug', s2.stage, s2.sub);
while (sim.time < Number(process.argv[2] || 900) && s2.sub !== 'probe') {
  sim.step(1 / 30); for (const e of sim.events) radio.onEvent(e, sim); sim.events.length = 0; radio.update(1 / 30, sim);
  if (s2.sub !== sub) { sub = s2.sub; console.log(sim.time.toFixed(0), '==', s2.stage, sub); }
  if (s2.sub === 'analyze' && Math.floor(sim.time * 2) !== last) {
    last = Math.floor(sim.time * 2); const pl = sim.player;
    let nd = 1e9, np: any = null; for (const h of s2.proxies) { const d = h.pos.distanceTo(pl.pos) - h.radius; if (d < nd) { nd = d; np = h; } }
    const ang = new THREE.Vector3().subVectors(np.pos, pl.pos).normalize().angleTo(pl.state.fwd) * 57.3;
    const ai: any = pl.ai;
    console.log(`${sim.time.toFixed(1)} nd ${nd.toFixed(0)} ang ${ang.toFixed(0)} anT ${s2.analyzeT.toFixed(1)} ${ai.state}/${ai.note} spd ${pl.state.speed.toFixed(0)} s2spd ${s2.vel.length().toFixed(0)} hp ${pl.hp.toFixed(0)}`);
  }
}
