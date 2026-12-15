// 第 44.43 版：40% 鎖血 → 奈米修復 → 藍光 10 秒 → 部件恢復（有框、選不到）→ 僚機 → 空管【擊墜 ANZU】→ 開放
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true;
const radio = new Radio(loadSettings());
const s2: any = sim.s2;
const step = () => { sim.step(1 / 30); for (const e of sim.events) { radio.onEvent(e, sim); if (e.type === 'objective') console.log(sim.time.toFixed(1), 'OBJECTIVE', (e as any).zh); } sim.events.length = 0; radio.update(1 / 30, sim); };
s2.debugStage(2);
for (let i = 0; i < 30 * 40 && (sim.cine || !s2.partsLive); i++) step();
sim.cine = null;
for (let i = 0; i < 30 * 200 && !s2.dmgOK; i++) step();
sim.place(sim.player, s2.pos.x, s2.pos.y + 500, s2.pos.z + 3000, 0);
console.log('phase', s2.phase, 'hp', s2.hpFrac.toFixed(2));
s2.hull.hp = s2.hull.maxHp * 0.402; console.log('dmgOK', s2.dmgOK, 'phase', s2.phase);
sim.damage(s2.hull, s2.hull.maxHp * 0.01, sim.player, 'TEST');
let said = '', last: any = {};
const uav0 = sim.enemies.filter((e) => e.alive && e.def.id === 'UAV').length;
for (let i = 0; i < 30 * 170; i++) {
  step();
  const cur = (radio as any).curItem?.id || '';
  if (cur && cur !== said) console.log(sim.time.toFixed(1), 'say', cur, radio.current?.zh);
  said = cur;
  const st = { cine: sim.cine ? sim.cine.name : '-', uav: sim.enemies.filter((e) => e.alive && e.def.id === 'UAV').length, cool: s2.coolingCount(), phase: s2.phase, locked: s2.partsLocked, rep: s2.repairing, nobox: s2.p3NoBox, glow: s2.reviveFxT >= 0, ck: s2.cloaked, dmg: s2.damageMul(s2.hull), sel: sim.targetsOf(sim.player).includes(s2.hull) };
  const k = JSON.stringify(st); if (k !== JSON.stringify(last)) { console.log(sim.time.toFixed(1), k, 'hp', s2.hpFrac.toFixed(3), 'dPl', Math.round(sim.player.pos.distanceTo(s2.pos) / 0.3048)); last = st; }
  if (s2.phase === 3 && s2.partsLocked && i % 30 === 0) sim.damage(s2.hull, 1000, sim.player, 'TEST');
}
console.log('uav before', uav0, 'after', sim.enemies.filter((e) => e.alive && e.def.id === 'UAV').length);
