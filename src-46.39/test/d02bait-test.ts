// 第 43.12 版：第二關 v10 流程測試（Node；Radio 也跑，只有字幕）。玩家由 AI 代飛，到了需要玩家做的步驟時由測試把玩家放到該去的地方
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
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
  for (const e of sim.events) { if (e.type === 'launch' && (e as any).owner?.faction === 'ally' && s2.cloaked && (s2.stage === 'search' || s2.stage === 'boss')) { const k = (e as any).owner.isPlayer ? 'player' : 'wing'; (globalThis as any).L = (globalThis as any).L || {}; (globalThis as any).L[k] = ((globalThis as any).L[k] || 0) + 1; } if (e.type === 's2push') log.push(`${sim.time.toFixed(0)} *** DECLOAK`); radio.onEvent(e, sim); if (e.type === 'scene') for (const id of e.ids) if (!ALL_LINES[id]) unknown.add(id); }
  sim.events.length = 0;
  radio.update(DT, sim);
  const now = `${s2.stage}/${s2.sub}${sim.cine ? ' CINE' : ''} p${s2.phase} seq ${s2.seq === 'charge' ? 'charge shots ' + s2.beam.shots : ''} res ${sim.resupply}`;
  if (now !== st) { log.push(`${sim.time.toFixed(0)} == ${now} (icpt ${s2.intercepts}, cool ${s2.coolingCount()}, dist ${s2.distKm.toFixed(0)})`); st = now; }
  if (s2.f.ic10done && !(globalThis as any).ic) { (globalThis as any).ic = 1; log.push(`${sim.time.toFixed(0)} *** ic10done`); }
  const cur = radio.current ? (radio as any).curItem?.id : ''; if (cur && cur !== said) log.push(`${sim.time.toFixed(0)}   ${cur} ${radio.current!.name}: ${radio.current!.zh}`); said = cur;
  // ---- 測試代替玩家：前往失聯點、靠近、分析、試射
  const pl = sim.player;
  if (s2.stage === 'search') {
    if (s2.sub === 'travel' && s2.lostMark && pl.pos.distanceTo(s2.lostMark) > 2500) put(s2.lostMark.clone().add(new THREE.Vector3(1500, 0, 0)), 300);
    if (s2.sub === 'search' && sim.time - (s2.t0.search ?? 0) > 50) put(s2.pos.clone().addScaledVector(s2.fwd, -5000), 600);
    if (s2.sub === 'approach') { if (!s2.f.g3 && s2.hullDist(pl) > 2900) put(s2.pos.clone().addScaledVector(s2.fwd, -2600), 250); else if (s2.f.g3 && s2.hullDist(pl) > 1400) put(s2.pos.clone().addScaledVector(s2.fwd, -1300), 250); }
    if (s2.sub === 'analyze') { put(s2.pos.clone().addScaledVector(s2.fwd, -200), 140); if (Math.random() < 0.01) console.log('an', s2.hullDist(pl).toFixed(0), s2.analyzeT.toFixed(1)); sim.viewDir = s2.pos.clone().sub(pl.pos).normalize(); }
  }
  if (s2.stage === 'boss' && pl.pos.distanceTo(s2.pos) > 12000) put(s2.pos.clone().addScaledVector(s2.fwd, -3000), 600);
  if (s2.stage === 'boss' && Math.random() < 0.003) { s2.hull.hp -= 25; }
}
console.log(log.filter((l) => l.includes('***') || l.includes('==')).join('\n')); console.log('ally launches while cloaked', JSON.stringify((globalThis as any).L));
console.log('RESULT', sim.result, sim.time.toFixed(0), 'unknown ids', [...unknown].slice(0, 20));
