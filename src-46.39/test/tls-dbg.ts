declare const process: any;
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { laserOrigin, laserHitRadius } from '../src/combat/WeaponSystem';
let seed = 4421; Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const r = defaultRoster(); r.allies[0].sp1 = 'TLS';
const sim = new Sim(r); sim.godMode = true; const pl = sim.player; pl.ai = new AIController(pl, sim, 0, true);
const ws = pl.weapons; let n = 0;
while (sim.time < 400 && n < 2) {
  sim.step(1 / 60); sim.events.length = 0; const ai: any = pl.ai;
  if (ws.laser.on) {
    const tgt = ai.laserTarget; if (!tgt) { console.log('no laserTarget, ac.target', pl.target?.callsign); continue; }
    const o = laserOrigin(pl, new THREE.Vector3()); const off = new THREE.Vector3().subVectors(tgt.pos, o);
    const along = off.dot(pl.state.fwd), perp = Math.sqrt(Math.max(0, off.lengthSq() - along * along));
    if (Math.round(ws.laser.t * 60) % 10 === 0) console.log(`t${ws.laser.t.toFixed(2)} ${tgt.callsign}${pl.target === tgt ? '' : ' (ac.target=' + pl.target?.callsign + ')'} d${off.length().toFixed(0)} off${(Math.atan2(perp, along) * 57.3).toFixed(1)}° perp${perp.toFixed(0)} rad${laserHitRadius(pl, tgt, ws.current.def, along).toFixed(0)} ${ai.state}/${ai.note} cur=${ws.current.def.id} spd${pl.state.speed.toFixed(0)} inp p${pl.input.pitch.toFixed(2)} r${pl.input.roll.toFixed(2)} y${pl.input.yaw.toFixed(2)} g${pl.state.g.toFixed(1)}`);
    if (ws.laser.t > 5.9) n++;
  }
}
