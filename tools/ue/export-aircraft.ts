/**
 * UE5 移植：Aircraft／WeaponSystem 建構的參考值（網頁版 new Aircraft(def, faction, loadout) 之後的欄位）
 *   案例：預設編成的僚機與各波敵機、第二關 mission2Waves、每個機種 × 兩個陣營 × 幾組兵裝、UAV／RAVEN。
 *   輸出 <輸出資料夾>/aircraft_golden.json（每個案例的 def id、陣營、loadout，以及建構後的欄位）
 * 用法：node tools/ue/run-ts.mjs tools/ue/export-aircraft.ts <輸出資料夾>
 */
import * as fs from 'fs';
import * as path from 'path';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { AIRCRAFT } from '../../src/data/aircraft';
import { WEAPONS } from '../../src/data/weapons';
import { defaultRoster, mission2Waves, UnitLoadout } from '../../src/data/roster';
import { UAV_DEF, RAVEN_DEF } from '../../src/data/stingray';
import { Aircraft, resetEntityIds } from '../../src/game/Aircraft';

const outDir = process.argv[2];
if (!outDir) { console.error('用法：node tools/ue/run-ts.mjs tools/ue/export-aircraft.ts <輸出資料夾>'); process.exit(1); }
applyTuning(defaultSettings(), defaultTuning as any);

type Case = { def: string; faction: 'ally' | 'enemy'; lo: UnitLoadout };
const cases: Case[] = [];
const r = defaultRoster();
for (const a of r.allies) cases.push({ def: a.aircraft, faction: 'ally', lo: a });
for (const w of r.waves) for (const u of w.units) cases.push({ def: u.aircraft, faction: 'enemy', lo: u });
for (const w of mission2Waves()) for (const u of w.units) cases.push({ def: u.aircraft, faction: 'enemy', lo: u });
const sw = Object.keys(WEAPONS).filter((k) => WEAPONS[k].kind === 'sw');
const sp = Object.keys(WEAPONS).filter((k) => WEAPONS[k].kind !== 'sw' && k !== 'MSL');
let n = 0;
for (const id of Object.keys(AIRCRAFT)) for (const faction of ['ally', 'enemy'] as const) {
  const lo: UnitLoadout = { slot: 's' + n, callsign: 'CS' + n, aircraft: id, std: 'MSL', sp1: sp[n % sp.length] ?? null, sp2: sw[n % sw.length] ?? null, aiStyle: 'balanced', pilot: n % 3 ? '' : 'P' + n, ace: n % 4 === 0, tgt: n % 5 === 0 ? false : undefined } as any;
  cases.push({ def: id, faction, lo }); n++;
}
cases.push({ def: 'UAV', faction: 'enemy', lo: { slot: 'u', callsign: 'UAV', aircraft: 'UAV', std: 'MSL', sp1: null, sp2: null, aiStyle: 'balanced' } as any });
cases.push({ def: 'RAVEN', faction: 'ally', lo: { slot: 'r', callsign: 'RAVEN 1', aircraft: 'RAVEN', std: 'MSL', sp1: 'NOPE', sp2: null, aiStyle: 'balanced', pilot: 'TYRANT' } as any });

resetEntityIds();
const out = cases.map((c) => {
  const def = c.def === 'UAV' ? UAV_DEF : c.def === 'RAVEN' ? RAVEN_DEF : AIRCRAFT[c.def];
  const a = new Aircraft(def, c.faction, c.lo);
  const w = a.weapons;
  const res: any = {
    id: a.id, callsign: a.callsign, pilot: a.pilot, slot: a.slot, hp: a.hp, maxHp: a.maxHp, flares: a.flares, gunAmmo: w.gunAmmo,
    ace: a.ace, tgt: a.tgt, label: a.label, name: a.name, radius: a.radius, bodyRadius: a.bodyRadius, boss: a.boss,
    slots: w.slots.map((s) => ({ kind: s.kind, def: s.def.id, ammo: s.ammo, maxAmmo: s.maxAmmo, rails: s.rails.length })),
  };
  if (w.slots.length) {
    res.readyRails = w.readyRails(); res.lockRange = w.lockRange();
    w.slots[0].rails.fill(1); res.readyRails0 = w.readyRails();
    w.cycle(); res.selAfterCycle = w.selected; w.cycle(); res.selAfterCycle2 = w.selected;
  }
  const pcts: number[] = [];
  for (const f of [1, 0.999, 0.995, 0.5, 0.005, 0, -0.2]) { a.hp = a.maxHp * f; pcts.push(a.damagePct); }
  res.damagePct = pcts;
  return { def: c.def, faction: c.faction, lo: c.lo, out: res };
});
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'aircraft_golden.json'), JSON.stringify(out));
console.log(`Aircraft 案例 ${out.length} 個`);
