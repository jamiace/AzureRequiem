// 第 44.61 版：玩家 TLS 打 ANZU 部件：光束實際打到部件、本體判定球、還是本體大球
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves(); r.allies[0].sp1 = 'TLS';
const sim = new Sim(r); sim.godMode = true;
const s2: any = sim.s2; s2.debugStage(2);
for (let i = 0; i < 30 * 30 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
const pl = sim.player, ws: any = pl.weapons;
ws.select(ws.slots.findIndex((x: any) => x.def.kind === 'laser'));
for (const kind of ['aagun', 'sam', 'ciws', 'engine', 'mainEngine', 'core']) {
  const p = s2.parts.find((x: any) => x.part === kind && x.alive); if (!p) { console.log(kind, 'none'); continue; }
  const hp0 = p.hp, cnt: Record<string, number> = {};
  const fwd = s2.fwd.clone().setY(0).normalize();
  const from = p.pos.clone().addScaledVector(fwd, -435).add(new THREE.Vector3(0, 116, 0));
  pl.state.pos.copy(from); pl.state.fwd.copy(p.pos).sub(from).normalize();
  const L = ws.laser; L.on = true; L.t = 0.5;
  for (let i = 0; i < 60; i++) { L.t = Math.min(L.t, 3); ws.updateLaser(1 / 30, sim); const h = L.hit; const key = !h ? 'none' : h === p ? 'TARGET PART' : h.proxyOf ? 'hull proxy' : h.isHull ? 'HULL BIG SPHERE' : h.part || '?'; cnt[key] = (cnt[key] || 0) + 1; }
  L.on = false;
  console.log(kind.padEnd(10), JSON.stringify(cnt), 'part dmg', (hp0 - p.hp).toFixed(1), '/', hp0);
}
