// 第 44.31 版：特殊兵裝實戰命中測試（Node，無畫面）。
//   情境 U：8 架測試 UAV（會亂飛、會閃飛彈）在前方；玩家由 AI 代飛（會追敵、會鎖定），每次冷卻好就發動一次特殊兵裝。
//   情境 F：2 架會纏鬥、會開火的敵方戰機（一般敵機 AI）。
//   只統計 cause = 兵裝代號 的傷害／擊墜（AI 自己發射的普通武器不算）。
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster, newEnemyUnit } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Aircraft } from '../src/game/Aircraft';
import { spawnTestUavs, updateTestUavs } from '../src/game/DebugUav';
import { SW_SPECS } from '../src/data/specialWeapons';
import { AIRCRAFT } from '../src/data/aircraft';
import { WEAPONS } from '../src/data/weapons';
import { Missile } from '../src/combat/WeaponSystem';

const ids = (process.argv[2] ? process.argv[2].split(',') : Object.keys(SW_SPECS));
const scen = process.argv[3] || 'U,F';
const T = Number(process.argv[4] || 45), DT = 1 / 30;
const AIMD = Number(process.env.AIMD || 1200);
/** 模擬「玩家把目標放在機鼻前方、距離 d 公尺」再發動（測試兵裝本身在正確使用時打不打得到） */
function aimAt(sim: Sim, pl: Aircraft, t: Aircraft, d: number) {
  const v = pl.pos.clone().sub(t.pos); v.y = 0; if (v.lengthSq() < 1) v.set(-1, 0, 0); v.normalize();
  const p = t.pos.clone().addScaledVector(v, d); const head = (Math.atan2(-v.x, v.z) * 180 / Math.PI + 360) % 360;
  sim.place(pl, p.x, t.pos.y, p.z, head); pl.state.speed = 260; pl.state.vel.copy(pl.state.fwd).multiplyScalar(260);
}

function run(id: string, mode: string, seed: number) {
  let s = seed; Math.random = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const r = defaultRoster(); if (mode !== 'D' && mode !== 'A') (r.settings as any).freeFlight = true; r.settings.altitude = 2400;
  const sim = new Sim(r); sim.godMode = true; sim.cine = null;
  const pl = sim.player; if (mode !== 'D' && mode !== 'A') { sim.place(pl, 0, 2400, 0, 90); pl.state.speed = 260; }
  let next = 1;
  if (mode === 'A' || mode === 'D') { pl.ai = new AIController(pl, sim, 0, true); sim.cine = null; while (sim.time < 200 && sim.aircraft.filter((a) => a.active && a.faction === 'enemy').length < 3) { sim.step(DT); sim.cine = null; sim.events.length = 0; } if (mode === 'D') pl.ai = null as any; next = sim.time + 0.5; }
  if (mode === 'U') spawnTestUavs(sim);
  else if (mode === 'R') {      // 兩架敵機在玩家正後方 1.2 km 追擊；玩家直飛（測 SPECTER、PANDORA）
    const fdef = (AIRCRAFT as any)['Su-30'];
    for (let i = 0; i < 2; i++) { const ac = new Aircraft(fdef, 'enemy', { ...newEnemyUnit(), slot: 'tr' + i, callsign: 'BANDIT', aiStyle: 'aggressive' } as any); ac.ai = new AIController(ac, sim, i); sim.place(ac, -1200 - i * 250, 2400 + i * 60, (i - 0.5) * 200, 90); ac.state.speed = 280; ac.state.vel.copy(ac.state.fwd).multiplyScalar(280); ac.spawned = true; sim.aircraft.push(ac); sim.emit({ type: 'spawn', aircraft: ac } as any); }
  }
  else if (mode === 'M') {      // 一架敵機在前方 3 km，每 2.5 秒對玩家射一枚標準飛彈（測防禦型：MIRROR、BASTION、PARADOX、AEGIS、SERAPH GUARD、HALO…）
    const ac = new Aircraft((AIRCRAFT as any)['Su-30'], 'enemy', { ...newEnemyUnit(), slot: 'tm', callsign: 'BANDIT', aiStyle: 'aggressive' } as any); ac.ai = null as any;
    sim.place(ac, 3000, 2400, 300, 270); ac.state.speed = 0; ac.spawned = true; sim.aircraft.push(ac); (sim as any).__shooter = ac;
  }
  else if (mode === 'F') {
    const fdef = (AIRCRAFT as any)['Su-30'];
    for (let i = 0; i < 2; i++) {
      const lo = { ...newEnemyUnit(), slot: 'tf' + i, callsign: 'BANDIT', aiStyle: 'aggressive' };
      const ac = new Aircraft(fdef as any, 'enemy', lo); ac.ai = new AIController(ac, sim, i);
      sim.place(ac, 2500 + i * 300, 2400 + i * 100, (i - 0.5) * 600, 270); ac.state.speed = 250; ac.state.vel.copy(ac.state.fwd).multiplyScalar(250);
      ac.spawned = true; sim.aircraft.push(ac); sim.emit({ type: 'spawn', aircraft: ac } as any);
    }
  }
  if (id === 'SPECTER') { const W = (pl.weapons as any); W.slots.push({ kind: 'sp2', def: WEAPONS[id], ammo: 99, maxAmmo: 99, rails: [0] }); W.selected = W.slots.length - 1; }
  const MINES: any[] = []; const EM = new Set<any>(); const MS = new Map<any, any>(); const sp = SW_SPECS[id]; const T0 = sim.time; let acts = 0, tries = 0, hits = 0, dmg = 0, kills = 0; const causes: Record<string, number> = {};
  while (sim.time < T0 + T && pl.alive) {
    if (mode === 'A' && sim.time >= next) {      // AI 代飛：目標在機鼻 25° 內、4 km 內才發動（像玩家一樣瞄準後才按）
      const t = (pl.ai as any)?.target || pl.target; sim.cine = null;
      if (t && t.active) { const v = t.pos.clone().sub(pl.pos); const d = v.length(); if (d < 4000 && v.dot(pl.state.fwd) / d > Math.cos(25 * Math.PI / 180)) { tries++; pl.target = t; if (sim.sw.activate(pl, id)) { acts++; next = sim.time + Math.max(3, sp.cooldownSec); } else next = sim.time + 1; } }
    } else if (mode !== 'A' && sim.time >= next) {
      tries++;
      const foes = sim.aircraft.filter((a) => a.active && a.faction === 'enemy');
      if (!foes.length) break;
      if (!pl.target || !pl.target.active) pl.target = foes.sort((a, b) => a.pos.distanceTo(pl.pos) - b.pos.distanceTo(pl.pos))[0];
      if (mode !== 'R' && mode !== 'M') aimAt(sim, pl, pl.target!, AIMD);
      if (sim.sw.activate(pl, id)) { acts++; { const ef: any = sim.sw.effects[sim.sw.effects.length - 1]; if (ef?.mines) MINES.push(...ef.mines); } if (process.env.SMODE) { const ef: any = sim.sw.effects.find((x: any) => x.wid === id && x.alive); if (ef) ef.mode = process.env.SMODE; } next = sim.time + Math.max(3, sp.cooldownSec); } else next = sim.time + 1;
    }
    if (mode === 'M') { const sh = (sim as any).__shooter; sim.place(sh, pl.pos.x + 3000, pl.pos.y, pl.pos.z + 300, 270); sh.state.speed = 0;
      if (sim.time - ((sim as any).__lastShot ?? -9) > 2.5) { (sim as any).__lastShot = sim.time; const m = new Missile(WEAPONS.MSL, sh, pl, sh.pos.clone().add(pl.pos.clone().sub(sh.pos).normalize().multiplyScalar(30)), sim); m.dir.copy(pl.pos.clone().sub(sh.pos).normalize()); m.speed = 400; sim.missiles.push(m); } }
    sim.cine = null; sim.step(DT);
    for (const ms of sim.missiles as any[]) { if (ms.swWid === id && !MS.has(ms)) MS.set(ms, { t: ms.target }); if (ms.owner.faction === 'enemy' && ms.target === pl) EM.add(ms); }
    if (process.env.HUD) for (const ef of sim.sw.effects as any[]) if (ef.wid === id && ef.hud) { const h = ef.hud(); if (h !== ef._lh) { ef._lh = h; console.log(`   ${sim.time.toFixed(1)} ${ef.id} ${h}`); } }
    if (mode === 'U') updateTestUavs(sim);
    for (const e of sim.events as any[]) {
      if (e.type === 'damage' && e.source === pl && e.target.faction === 'enemy') { causes[e.cause] = (causes[e.cause] || 0) + 1; if (e.cause === id) { hits++; dmg += e.amount; } }
      if (e.type === 'destroyed' || e.type === 'kill') { /* 擊墜事件名稱不一定；下面用 victim.cause 統計 */ }
    }
    sim.events.length = 0;
  }
  for (const a of sim.aircraft) if (a.faction === 'enemy' && !a.alive && a.cause === id && a.killedBy === pl.name) kills++;
  if (process.env.PDBG) console.log('   mines', MINES.map((m: any) => (m.live ? 'L' : 'X') + (m.minD ?? -1).toFixed(0)).join(' '));
  for (const [ms] of MS) { const k = 'M_' + (ms.alive ? 'flying' : ms.outcome) + (ms.target || ms.firstTarget ? '' : '_無目標'); causes[k] = (causes[k] || 0) + 1; }
  { let n = 0, h = 0; for (const m of EM) { n++; if (m.outcome === 'hit' && m.hitAc === pl) h++; } causes['敵彈→玩家'] = n; causes['敵彈命中玩家'] = h; }
  return { acts, tries, hits, dmg, kills, causes };
}

for (const id of ids) {
  const out: string[] = [];
  for (const m of scen.split(',')) {
    let A = 0, H = 0, D = 0, K = 0, TR = 0; const C: Record<string, number> = {};
    for (const seed of [11, 23, 37]) { const x = run(id, m, seed); A += x.acts; TR += x.tries; H += x.hits; D += x.dmg; K += x.kills; for (const k in x.causes) C[k] = (C[k] || 0) + x.causes[k]; }
    out.push(`${m}: 發動 ${A}/${TR} 命中事件 ${H} 傷害 ${D.toFixed(2)} 擊墜 ${K}  [其他: ${Object.entries(C).filter(([k]) => k !== id).map(([k, v]) => k + ':' + v).join(' ')}]`);
  }
  console.log(id.padEnd(10), out.join(' | '));
}

// 診斷：飛彈類兵裝每一發的結果（發射時目標距離、離機鼻角度 → 結果）
if (process.argv[5] === 'diag') {
  for (const id of ids) for (const m of scen.split(',')) {
    let s = 11; Math.random = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    const r = defaultRoster(); (r.settings as any).freeFlight = true; r.settings.altitude = 2400;
    const sim = new Sim(r); sim.godMode = true; const pl = sim.player; sim.place(pl, 0, 2400, 0, 90); pl.state.speed = 260;
    pl.ai = new AIController(pl, sim, 0, true);
    if (m === 'U') spawnTestUavs(sim); else { const fdef = (AIRCRAFT as any)['Su-30']; for (let i = 0; i < 2; i++) { const ac = new Aircraft(fdef, 'enemy', { ...newEnemyUnit(), slot: 'tf' + i, callsign: 'BANDIT', aiStyle: 'aggressive' } as any); ac.ai = new AIController(ac, sim, i); sim.place(ac, 2500 + i * 300, 2400 + i * 100, (i - 0.5) * 600, 270); ac.state.speed = 250; ac.state.vel.copy(ac.state.fwd).multiplyScalar(250); ac.spawned = true; sim.aircraft.push(ac); } }
    const seen = new Map<any, string>(); let next = 1;
    while (sim.time < T) {
      if (sim.time >= next) { const foes = sim.aircraft.filter((a) => a.active && a.faction === 'enemy'); if (!foes.length) break; if (!pl.target || !pl.target.active) pl.target = foes.sort((a, b) => a.pos.distanceTo(pl.pos) - b.pos.distanceTo(pl.pos))[0]; const t = pl.target!; const d = t.pos.distanceTo(pl.pos), ang = Math.acos(t.pos.clone().sub(pl.pos).normalize().dot(pl.state.fwd)) * 57.3; const ok = sim.sw.activate(pl, id); console.log(`  ${id}/${m} t=${sim.time.toFixed(1)} 發動=${ok} 目標 ${d.toFixed(0)}m 角度 ${ang.toFixed(0)}° 敵機數 ${foes.length}`); next = sim.time + (ok ? Math.max(3, SW_SPECS[id].cooldownSec) : 1); }
      sim.step(DT); if (m === 'U') updateTestUavs(sim); sim.events.length = 0;
      for (const ms of sim.missiles as any[]) if (ms.swWid === id && !seen.has(ms)) seen.set(ms, '');
      for (const [ms] of seen) if (!ms.alive && !seen.get(ms)) seen.set(ms, `${ms.outcome} 飛了 ${ms.age.toFixed(1)}s`);
    }
    console.log(`  ${id}/${m} 飛彈結果:`, [...seen.values()].join(' / '));
  }
}
