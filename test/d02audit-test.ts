declare const require: any;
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
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves(); r.settings.altitude = Math.round(12500 * 0.3048);
const sim = new Sim(r); sim.godMode = true;
sim.player.ai = new AIController(sim.player, sim, 0, true);
const radio = new Radio(loadSettings());
const s2: any = sim.s2!;
const DT = 1 / 30, log: string[] = []; const AUD: string[] = []; let said = '', st = '', unknown = new Set<string>();
const put = (p: THREE.Vector3, yOff: number) => { const pl = sim.player; const head = (Math.atan2(s2.pos.x - p.x, -(s2.pos.z - p.z)) / Math.PI * 180 + 360) % 360; sim.place(pl, p.x, p.y + yOff, p.z, head); };
let shotT = 0;
const MAXT = Number(process.argv[2] || 2400);
while (!sim.result && sim.time < MAXT) {
  sim.step(DT);
  if (sim.resupply) { (sim as any)._rsT = ((sim as any)._rsT || 0) + DT; if ((sim as any)._rsT > 3) { (sim as any)._rsT = 0; const o = sim.player.pos.clone(); s2.resupplyDone(null, null); console.log(`${sim.time.toFixed(0)} *** RESUPPLY done: out (${(o.x/1000).toFixed(1)}, ${(o.z/1000).toFixed(1)}) -> back (${(sim.player.pos.x/1000).toFixed(1)}, ${(sim.player.pos.z/1000).toFixed(1)}) km`); } }
  for (const e of sim.events) { if (e.type === 'launch' && (e as any).owner?.faction === 'ally' && s2.cloaked && (s2.stage === 'search' || s2.stage === 'boss')) { const k = (e as any).owner.isPlayer ? 'player' : 'wing'; (globalThis as any).L = (globalThis as any).L || {}; (globalThis as any).L[k] = ((globalThis as any).L[k] || 0) + 1; } if (e.type === 's2push') log.push(`${sim.time.toFixed(0)} *** DECLOAK`); radio.onEvent(e, sim); if (e.type === 'scene') { for (const id of e.ids) if (!ALL_LINES[id]) unknown.add(id); if ((e.ids as string[]).some((x: string) => /1003[123]|10122|1012[01]/.test(x))) AUD.push(`${sim.time.toFixed(1)}\tEMIT\t${(e.ids as string[]).join(",")}\tcut=${(e as any).cut ? 1 : 0}\teng=${s2.enginesLeft}`); } }
  sim.events.length = 0;
  radio.update(DT, sim);
  const now = `${s2.stage}/${s2.sub}${sim.cine ? ' CINE' : ''} p${s2.phase} seq ${s2.seq === 'charge' ? 'charge shots ' + s2.beam.shots : ''} res ${sim.resupply}`;
  if (now !== st) { log.push(`${sim.time.toFixed(0)} == ${now} (icpt ${s2.intercepts}, cool ${s2.coolingCount()}, dist ${s2.distKm.toFixed(0)})`); st = now; }
  if (s2.f.ic10done && !(globalThis as any).ic) { (globalThis as any).ic = 1; log.push(`${sim.time.toFixed(0)} *** ic10done`); }
  const cur = radio.current ? ((radio as any).curItem?.id || '') + '|' + radio.current.zh : ''; if (cur && cur !== said) {
    const en = sim.enemies.filter((e: any) => e.active), ty: Record<string, number> = {}; for (const e of en) ty[e.def.id] = (ty[e.def.id] || 0) + 1;
    const pa: Record<string, number> = {}; for (const p of s2.parts) if (!p.isHull && p.alive) pa[p.part] = (pa[p.part] || 0) + 1;
    const rv = s2.raven; const pl = sim.player;
    const st2 = `st=${s2.stage}/${s2.sub} p${s2.phase} cine=${sim.cine ? sim.cine.name : '-'} cloak=${s2.cloaked ? 1 : 0} cool=${s2.coolingCount()} icpt=${s2.intercepts} reveal=${s2.revealed ? 1 : 0} dist=${s2.distKm.toFixed(0)} jam=${s2.jam.on ? 1 : 0} beam=${s2.seq}/${s2.beam.shots} hp=${(s2.hull.hp / s2.hull.maxHp * 100).toFixed(0)}% eng=${s2.enginesLeft} en=${JSON.stringify(ty)} parts=${JSON.stringify(pa)} rv=${rv && rv.active ? `${(rv.pos.y / 0.3048).toFixed(0)}ft d${(s2.nearAlly(rv.pos) / 1000).toFixed(1)}k` : '-'} pl=${(pl.pos.y / 0.3048).toFixed(0)}ft dANZU=${(s2.hullDist(pl) / 1000).toFixed(1)}k wing=${sim.allies.filter((a: any) => a.active && !a.isPlayer && a.slot !== 'raven').length} anzuAlt=${(s2.pos.y / 0.3048).toFixed(0)}`;
    AUD.push(`${sim.time.toFixed(1)}\t${(radio as any).curItem?.id || '?'}\t${radio.current!.name}\t${radio.current!.zh}\t${st2}`);
  } said = cur;
  if (Math.floor(sim.time) % 20 === 0 && Math.floor(sim.time) !== (globalThis as any).lastP) { (globalThis as any).lastP = Math.floor(sim.time); const ai: any = sim.player.ai; log.push(`${sim.time.toFixed(0)} *** pl ${ai.state}/${ai.note} dANZU ${s2.hullDist ? s2.hullDist(sim.player).toFixed(0) : '?'} lm ${s2.lostMark ? Math.hypot(s2.lostMark.x - sim.player.pos.x, s2.lostMark.z - sim.player.pos.z).toFixed(0) : '-'} alt ${(sim.player.pos.y / 0.3048).toFixed(0)}ft probe ${s2.probeShots} anzu ${((s2 as any).pos.y / 0.3048).toFixed(0)}ft st ${(s2 as any).stage}`); }
  
}
console.log(log.filter((l) => l.includes('***') || l.includes('==') || /0907[7]|0804[23]|09068|09039|09061/.test(l)).join('\n')); console.log('ally launches while cloaked', JSON.stringify((globalThis as any).L));
require('fs').writeFileSync('/tmp/d02audit.tsv', AUD.join('\n')); console.log('RESULT', sim.result, sim.time.toFixed(0), 'unknown ids', [...unknown].slice(0, 20));
