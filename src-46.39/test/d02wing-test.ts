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
  sim.step(DT); if (sim.s2 && (sim.s2 as any).phase === 4 && sim.player.cmdGun) { const G: any = globalThis; G.gf = (G.gf || 0) + 1; }
  if (sim.resupply) { (sim as any)._rsT = ((sim as any)._rsT || 0) + DT; if ((sim as any)._rsT > 3) { (sim as any)._rsT = 0; { const P = sim.player.pos, b0 = (Math.atan2(P.x, -P.z) * 57.3 + 360) % 360; const pre = `exit at (${(P.x/1000).toFixed(1)},${(P.z/1000).toFixed(1)})km bearing ${b0.toFixed(0)}`; s2.resupplyDone(null, null); const Q = sim.player.pos, b1 = (Math.atan2(Q.x, -Q.z) * 57.3 + 360) % 360; console.log(`${sim.time.toFixed(0)} *** RESUPPLY ${pre} -> back at (${(Q.x/1000).toFixed(1)},${(Q.z/1000).toFixed(1)})km bearing ${b1.toFixed(0)} heading ${sim.player.state.fwd.x.toFixed(2)},${sim.player.state.fwd.z.toFixed(2)}`); } console.log(`${sim.time.toFixed(0)} *** RESUPPLY done (test stands in for the resupply screen)`); } }
  for (const e of sim.events) {
    if (s2.phase === 4 && e.type === 'launch' && (e as any).owner?.slot?.startsWith('wing')) { const G: any = globalThis; G.wl = (G.wl || 0) + 1; if ((e as any).missile?.target?.part === 'ciws') G.wlc = (G.wlc || 0) + 1; }
    if (s2.phase === 4 && e.type === 'damage' && (e as any).source?.slot?.startsWith('wing') && (e as any).target?.part === 'ciws') { const G: any = globalThis; G.wdc = (G.wdc || 0) + (e as any).amount; G.wdcN = (G.wdcN || 0) + 1; }
    if (s2.phase === 4 && e.type === 'gunHit' && (e as any).owner?.slot?.startsWith('wing') && (e as any).target?.part === 'ciws') { const G: any = globalThis; G.wgc = (G.wgc || 0) + 1; }
    if (s2.phase === 4 && e.type === 'destroyed' && (e as any).victim?.part === 'ciws') log.push(`${sim.time.toFixed(0)} *** P4 CIWS DOWN by ${(e as any).killer?.slot || (e as any).killer?.callsign || (e as any).by?.slot || '?'}`);
    if (s2.phase === 4 && e.type === 'gunHit' && (e as any).owner === sim.player && (e as any).target?.bossPart) { const G: any = globalThis; G.gh = (G.gh || 0) + 1; }
    if (s2.phase === 4 && e.type === 'damage' && (e as any).source === sim.player && (e as any).target?.bossPart) { const G: any = globalThis; G.dmg = (G.dmg || 0) + (e as any).amount; }
    if (e.type === 'launch' && (e as any).owner?.faction === 'ally' && !(e as any).owner.isPlayer && (s2.stage === 'search' || s2.stage === 'boss') && (e as any).missile) { const o = (e as any).owner, m = (e as any).missile; log.push(`${sim.time.toFixed(1)} *** WSHOT ${o.slot} stage ${s2.stage} seq ${s2.seq} spawnFromWing ${m.pos.distanceTo(o.pos).toFixed(0)}m dANZU ${o.pos.distanceTo(s2.pos).toFixed(0)} dy ${(o.pos.y - s2.pos.y).toFixed(0)} script ${!!m.s2Script} bait ${!m.target}`); }
    if (e.type === 's2fake') log.push(`${sim.time.toFixed(1)} *** FAKE8 spawn, speaking ${(radio as any).curItem?.id}`); if (e.type === 'launch' && (e as any).owner?.faction === 'ally' && s2.cloaked && (s2.stage === 'search' || s2.stage === 'boss')) { const k = (e as any).owner.isPlayer ? 'player' : 'wing'; (globalThis as any).L = (globalThis as any).L || {}; (globalThis as any).L[k] = ((globalThis as any).L[k] || 0) + 1; } if (e.type === 's2push') log.push(`${sim.time.toFixed(0)} *** DECLOAK`); radio.onEvent(e, sim); if (e.type === 'scene') for (const id of e.ids) if (!ALL_LINES[id]) unknown.add(id); }
  if (s2.stage === 'boss' && s2.phase === 1 && !(globalThis as any).p1log) { (globalThis as any).p1log = 1; log.push(`${sim.time.toFixed(0)} *** P1 TGT ` + s2.parts.filter((p: any) => p.tgt).map((p: any) => p.part).join(',')); }
  if (s2.phase === 4 && !(globalThis as any).p4log) { if (process.argv[3] === 'gun') for (const sl of sim.player.weapons.slots) sl.ammo = 0; (globalThis as any).p4log = 1; log.push(`${sim.time.toFixed(0)} *** P4 TGT ` + s2.parts.filter((p: any) => p.tgt).map((p: any) => p.part).join(',') + ' | notTGT ' + s2.parts.filter((p: any) => !p.tgt && p.alive).map((p: any) => p.part).join(',')); }
  { const ai: any = sim.player.ai, w = sim.player.weapons, msl = w.slots.reduce((a: number, b: any) => a + b.ammo, 0);
    const rr = !!ai.returningToResupply; if (rr !== (globalThis as any).rrPrev) { (globalThis as any).rrPrev = rr; log.push(`${sim.time.toFixed(0)} *** RESUPPLY-INTENT ${rr} msl ${msl} gun ${w.gunAmmo} phase ${s2.phase} cloaked ${s2.cloaked} sinceProg ${(sim.time - ai.gunTry.prog).toFixed(0)}`); }
    if (msl === 0 && !(globalThis as any).mslOut) { (globalThis as any).mslOut = 1; log.push(`${sim.time.toFixed(0)} *** MSL OUT gun ${w.gunAmmo}`); }
    if (msl > 0) (globalThis as any).mslOut = 0;
    if (s2.phase === 4 && Math.floor(sim.time) % 10 === 0 && Math.floor(sim.time) !== (globalThis as any).lt4) { (globalThis as any).lt4 = Math.floor(sim.time); const t: any = sim.player.target; log.push(`${sim.time.toFixed(0)} *** P4 target ${t ? (t.part || t.callsign) + (t.tgt ? '(TGT)' : '') : '-'} ciwsLeft ${s2.parts.filter((p: any) => p.part === 'ciws' && p.alive).length} wingTgts ${['wing1','wing2','wing3'].map((k) => { const w: any = sim.aircraft.find((a: any) => a.slot === k); return w && w.target ? (w.target.part || 'ac') : '-'; }).join('/')} hull ${s2.hpFrac.toFixed(2)} engines ${s2.enginesLeft} msl ${msl} gun ${w.gunAmmo} gunFrames ${(globalThis as any).gf || 0} gunHits ${(globalThis as any).gh || 0} plDmg ${((globalThis as any).dmg || 0).toFixed(0)} icpt45 ${s2.recentIntercepts(sim.player)} note ${ai.note} R ${t ? t.pos.distanceTo(sim.player.pos).toFixed(0) : '-'}`); } }
  if (process.argv[3] === 'gun' && s2.phase === 4 && sim.time < (globalThis as any).p4t0 + 60) { const G: any = globalThis; const t: any = sim.player.target, ai: any = sim.player.ai; if (Math.floor(sim.time * 2) !== G.hs) { G.hs = Math.floor(sim.time * 2); if (t) { const rel = t.pos.clone().sub(sim.player.pos); const R = rel.length(); const ata = Math.acos(Math.max(-1, Math.min(1, rel.normalize().dot(sim.player.state.fwd)))); const up = new THREE.Vector3(0, 1, 0).applyQuaternion(s2.quat); const rise = sim.player.pos.clone().sub(t.pos).dot(up); log.push(`${sim.time.toFixed(1)} *** G R ${R.toFixed(0)} ata ${(ata * 57.3).toFixed(0)} rise ${rise.toFixed(0)} ${ai.note} ${ai.state} bossRun ${ai.bossRun.phase} beam ${s2.beam.charge > 0 ? 'chg' : ''}${s2.beam.firing ? 'FIRE' : ''} spd ${sim.player.state.speed.toFixed(0)} anzuSpd ${s2.vel.length().toFixed(0)}`); } } }
  if (s2.phase === 4 && !(globalThis as any).p4t0) (globalThis as any).p4t0 = sim.time;
  if (s2.stage === 'end') { const G: any = globalThis; if (!G.endT) { G.endT = sim.time; log.push(`${sim.time.toFixed(1)} *** KILLED`); } const cur = (radio as any).curItem?.id; if (cur && cur !== G.endCur) { G.endCur = cur; log.push(`${sim.time.toFixed(1)} *** END+${(sim.time - G.endT).toFixed(1)} line ${cur} queue ${(radio as any).queue.length}`); } if (s2.crashCameraActive && !G.cc) { G.cc = 1; log.push(`${sim.time.toFixed(1)} *** CRASH CAM at END+${(sim.time - G.endT).toFixed(1)} downADone ${s2.downADone}`); } if (s2.crashRunIn && !G.cr) { G.cr = 1; log.push(`${sim.time.toFixed(1)} *** CRASH RUN-IN at END+${(sim.time - G.endT).toFixed(1)}`); } }
  if (s2.phase === 4) { const G: any = globalThis; if (Math.floor(sim.time / 3) !== G.w3) { G.w3 = Math.floor(sim.time / 3); const w: any = sim.aircraft.find((a: any) => a.slot === 'wing2'); if (w && w.active) { const t: any = w.target; log.push(`${sim.time.toFixed(0)} *** W2 ${w.ai.state}/${w.ai.note} tgt ${t ? (t.part || 'ac') : '-'} R ${t ? t.pos.distanceTo(w.pos).toFixed(0) : '-'} lock ${w.weapons.hasLock()} locks ${w.weapons.locks.length} msl ${w.weapons.slots[0].ammo} order ${w.ai.order}`); } } }
  sim.events.length = 0;
  radio.update(DT, sim);
  const now = `${s2.stage}/${s2.sub}${sim.cine ? ' CINE' : ''} p${s2.phase} seq ${s2.seq === 'charge' ? 'charge shots ' + s2.beam.shots : ''} res ${sim.resupply}`;
  if (now !== st) { log.push(`${sim.time.toFixed(0)} == ${now} (icpt ${s2.intercepts}, cool ${s2.coolingCount()}, dist ${s2.distKm.toFixed(0)})`); st = now; }
  if (s2.f.ic10done && !(globalThis as any).ic) { (globalThis as any).ic = 1; log.push(`${sim.time.toFixed(0)} *** ic10done`); }
  const cur = radio.current ? (radio as any).curItem?.id : ''; if (cur && cur !== said) log.push(`${sim.time.toFixed(0)}   ${cur} ${radio.current!.name}: ${radio.current!.zh}`); said = cur;
  if (s2.stage === 'search' && (s2.sub === 'trails' || s2.sub === 'probe') && Math.floor(sim.time) % 5 === 0 && Math.floor(sim.time) !== (globalThis as any).lastW) { (globalThis as any).lastW = Math.floor(sim.time); log.push(`${sim.time.toFixed(0)} *** wings ` + ['wing1','wing2','wing3'].map((k) => { const w = sim.aircraft.find((a: any) => a.slot === k); if (!w) return k + ' -'; const ai: any = w.ai; const g = ai.scriptGo; return `${k} ${ai.state}/${ai.note} toSt ${g ? w.pos.distanceTo(g.pos).toFixed(0) : '-'} at ${s2.atStation(w)}`; }).join(' | ')); }
  if (Math.floor(sim.time) % 20 === 0 && Math.floor(sim.time) !== (globalThis as any).lastP) { (globalThis as any).lastP = Math.floor(sim.time); const ai: any = sim.player.ai; log.push(`${sim.time.toFixed(0)} *** pl ${ai.state}/${ai.note} dANZU ${s2.hullDist ? s2.hullDist(sim.player).toFixed(0) : '?'} lm ${s2.lostMark ? Math.hypot(s2.lostMark.x - sim.player.pos.x, s2.lostMark.z - sim.player.pos.z).toFixed(0) : '-'} alt ${(sim.player.pos.y / 0.3048).toFixed(0)}ft probe ${s2.probeShots}`); }
  if (s2.stage === 'boss' && Math.random() < 0.003) { s2.hull.hp -= 25; }
}
console.log(log.filter((l) => l.includes('***') || l.includes('==') || (+l.split(' ')[0] > 1290 && / M2-| [A-Z]+-/.test(l))).join('\n')); console.log('ally launches while cloaked', JSON.stringify((globalThis as any).L));
{ const G: any = globalThis; console.log('P4 wing launches', G.wl, 'at ciws', G.wlc, 'wing dmg on ciws', (G.wdc || 0).toFixed(0), 'n', G.wdcN, 'gunHits', G.wgc, 'icpt by owner', [...(s2 as any).icptOf.entries()].map(([a, L]: any) => a.slot + ':' + L.length).join(' ')); }
console.log('RESULT', sim.result, sim.time.toFixed(0), 'unknown ids', [...unknown].slice(0, 20));
