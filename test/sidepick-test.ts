(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); const pl = sim.player; const radio: any = new Radio(loadSettings()); const s2: any = sim.s2;
for (const head of [0, 90, 200]) {
  sim.place(pl, 0, 4000, 0, head); sim.step(1 / 60); sim.events.length = 0;
  const f = pl.state.fwd.clone().setY(0).normalize(), right = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
  const at = (fw: number, rt: number) => pl.pos.clone().addScaledVector(f, fw).addScaledVector(right, rt);
  const out: string[] = [];
  for (const [n, p] of [['左', at(500, -2000)], ['右', at(500, 2000)], ['後', at(-3000, 300)], ['前', at(3000, -200)]] as [string, THREE.Vector3][]) { (pl as any).incoming = [{ pos: p }]; out.push(`${n}→${radio.missileSide(pl)}`); }
  const g: string[] = [];
  for (const [n, p] of [['正前', at(9000, 500)], ['右前', at(5000, 4000)], ['左前', at(5000, -4000)], ['右側', at(-200, 5000)], ['後', at(-6000, 0)]] as [string, THREE.Vector3][]) { s2.pos.copy(p); g.push(`${n}→${s2.pickGlassLine()}`); }
  console.log(`航向 ${head}°  飛彈 ${out.join(' ')} | ANZU ${g.join(' ')}`);
}
