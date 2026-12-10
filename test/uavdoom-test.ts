// 第 43.12 版：第二關 v10 流程測試（Node；Radio 也跑，只有字幕）。玩家由 AI 代飛，到了需要玩家做的步驟時由測試把玩家放到該去的地方
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;      // 遊戲裡套用的 tuning 值（程式預設是 69）
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio, ALL_LINES } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves(); r.settings.altitude = Math.round(15000 * 0.3048);
const sim = new Sim(r); sim.godMode = true;
sim.player.ai = new AIController(sim.player, sim, 0, true);
const radio = new Radio(loadSettings());
const s2: any = sim.s2!;
const DT = 1 / 30, log: string[] = []; let said = '', st = '', unknown = new Set<string>();
const put = (p: THREE.Vector3, yOff: number) => { const pl = sim.player; const head = (Math.atan2(s2.pos.x - p.x, -(s2.pos.z - p.z)) / Math.PI * 180 + 360) % 360; sim.place(pl, p.x, p.y + yOff, p.z, head); };
let shotT = 0;
const MAXT = Number(process.argv[2] || 2400);
while (!sim.result && sim.time < MAXT) {
  sim.step(DT);
  if (sim.resupply) { (sim as any)._rsT = ((sim as any)._rsT || 0) + DT; if ((sim as any)._rsT > 3) { (sim as any)._rsT = 0; s2.resupplyDone(null, null); console.log(`${sim.time.toFixed(0)} *** RESUPPLY done (test stands in for the resupply screen)`); } }
  for (const e of sim.events) { if (e.type === 'destroyed' && (e as any).victim?.def?.id === 'UAV') { const c = (e as any).cause; (globalThis as any).UD = (globalThis as any).UD || {}; (globalThis as any).UD[c] = ((globalThis as any).UD[c] || 0) + 1; } if (e.type === 'damage' && (e as any).cause === 'UAV') { (globalThis as any).UH = ((globalThis as any).UH || 0) + 1; (globalThis as any).UHP = ((globalThis as any).UHP || 0) + ((e as any).target.isPlayer ? 1 : 0); } if (e.type === 'explosion' && (e as any).mpbm && (e as any).owner?.def?.id === 'UAV') (globalThis as any).UM = ((globalThis as any).UM || 0) + 1; if (e.type === 'launch' && (e as any).owner?.faction === 'ally' && s2.cloaked && (s2.stage === 'search' || s2.stage === 'boss')) { const k = (e as any).owner.isPlayer ? 'player' : 'wing'; (globalThis as any).L = (globalThis as any).L || {}; (globalThis as any).L[k] = ((globalThis as any).L[k] || 0) + 1; } if (e.type === 's2push') log.push(`${sim.time.toFixed(0)} *** DECLOAK`); radio.onEvent(e, sim); if (e.type === 'scene') for (const id of e.ids) if (!ALL_LINES[id]) unknown.add(id); }
  if (Math.floor(sim.time * 10) % 30 === 0) { const us = (s2 as any).uavs.filter((u: any) => u.doomAt !== undefined && u.ac.alive); if (us.length) { const u = us[0]; const tg = u.ac.ai?.ram; console.log('DOOM', sim.time.toFixed(1), us.length, 'left', (u.doomAt - sim.time).toFixed(1), 'tg', tg?.slot, 'd', tg ? tg.pos.distanceTo(u.ac.pos).toFixed(0) : '-', 'st', u.ac.ai?.state, u.ac.ai?.note, 'spd', u.ac.state.speed.toFixed(0)); } }
  { const G: any = globalThis; G.MD = G.MD || new Map(); for (const u of (s2 as any).uavs) if (u.doomAt !== undefined && u.ac.alive && u.ac.ai?.ram) { const d = u.ac.ai.ram.pos.distanceTo(u.ac.pos); G.MD.set(u.ac.id, Math.min(G.MD.get(u.ac.id) ?? 1e9, d)); } }
  sim.events.length = 0;
  radio.update(DT, sim);
  const now = `${s2.stage}/${s2.sub}${sim.cine ? ' CINE' : ''} p${s2.phase} seq ${s2.seq === 'charge' ? 'charge shots ' + s2.beam.shots : ''} res ${sim.resupply}`;
  if (now !== st) { log.push(`${sim.time.toFixed(0)} == ${now} (icpt ${s2.intercepts}, cool ${s2.coolingCount()}, dist ${s2.distKm.toFixed(0)})`); st = now; }
  if (s2.f.ic10done && !(globalThis as any).ic) { (globalThis as any).ic = 1; log.push(`${sim.time.toFixed(0)} *** ic10done`); }
  const cur = radio.current ? (radio as any).curItem?.id : ''; if (cur && cur !== said) log.push(`${sim.time.toFixed(0)}   ${cur} ${radio.current!.name}: ${radio.current!.zh}`); said = cur;
  if (Math.floor(sim.time) % 20 === 0 && Math.floor(sim.time) !== (globalThis as any).lastP) { (globalThis as any).lastP = Math.floor(sim.time); const ai: any = sim.player.ai; log.push(`${sim.time.toFixed(0)} *** pl ${ai.state}/${ai.note} dANZU ${s2.hullDist ? s2.hullDist(sim.player).toFixed(0) : '?'} lm ${s2.lostMark ? Math.hypot(s2.lostMark.x - sim.player.pos.x, s2.lostMark.z - sim.player.pos.z).toFixed(0) : '-'} alt ${(sim.player.pos.y / 0.3048).toFixed(0)}ft probe ${s2.probeShots}`); }
  if (s2.stage === 'boss' && Math.random() < 0.003) { s2.hull.hp -= 25; }
}
console.log(log.filter((l) => !l.includes('*** pl')).join('\n')); console.log('ally launches while cloaked', JSON.stringify((globalThis as any).L));
console.log('min dists', [...(globalThis as any).MD.values()].map((x: number) => Math.round(x)).sort((a: number, b: number) => a - b).join(',')); console.log('UAV deaths', JSON.stringify((globalThis as any).UD), 'UAV dmg events', (globalThis as any).UH, 'on player', (globalThis as any).UHP, 'mpbm', (globalThis as any).UM); console.log('RESULT', sim.result, sim.time.toFixed(0), 'unknown ids', [...unknown].slice(0, 20));
