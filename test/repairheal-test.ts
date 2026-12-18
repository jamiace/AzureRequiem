declare const process: any;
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
// 47.12（導演 12-18「boss損傷之後那個奈米修復，回復20% HP(只有一次，第二次損傷不會進入奈米修復)」）
s2.hull.hp = s2.hull.maxHp * 0.402;
sim.damage(s2.hull, s2.hull.maxHp * 0.01, sim.player, 'TEST');
let healed = -1, hpBefore = -1, prevHp = s2.hpFrac; let enterCount = 0; let wasRepair = false;
const orig = s2.enterP3.bind(s2); s2.enterP3 = () => { enterCount++; return orig(); };
for (let i = 0; i < 30 * 170; i++) {
  step();
  const hf = s2.hpFrac;
  if (healed < 0 && hf > prevHp + 0.1) { healed = hf; hpBefore = prevHp; console.log(sim.time.toFixed(1), 'HEAL', prevHp.toFixed(3), '->', hf.toFixed(3), 'phase', s2.phase); }
  prevHp = hf;
}
console.log('after repair: hp', s2.hpFrac.toFixed(3), 'phase', s2.phase, 'enterP3 calls', enterCount);
// 再打到 40% 以下：不可以再進修復
const enter1 = enterCount;
s2.hull.hp = s2.hull.maxHp * 0.395; sim.damage(s2.hull, 1, sim.player, 'TEST');
let cineRepair = false;
for (let i = 0; i < 30 * 30; i++) { step(); if (sim.cine && sim.cine.name === 'repair') cineRepair = true; }
console.log('second 40%: hp', s2.hpFrac.toFixed(3), 'phase', s2.phase, 'enterP3 calls', enterCount, 'repair cine', cineRepair, 'restoreAt', (s2 as any).p3RestoreAt);
const ok = healed > 0 && Math.abs(healed - hpBefore - 0.2) < 0.02 && enterCount === enter1 && enter1 === 1 && !cineRepair && (s2 as any).p3RestoreAt < 0;
console.log(ok ? 'PASS 奈米修復回復 20%，只有一次' : 'FAIL');
process.exit(ok ? 0 : 1);
