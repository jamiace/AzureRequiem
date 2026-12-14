// 第 45.63 版：第三關隧道追擊，玩家用真實性能（物理推力／阻力）的速度沿中心線追 Hastur。參數：最長秒數 油門（ab|mil）。原本：第 45.29 版：第三關任務（淡水河口保衛戰）流程測試（Node；Radio 也跑，只有字幕）。玩家由 AI 代飛，隧道那段由測試把玩家沿中心線搬過去
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio, ALL_LINES } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
import { M3_TUNNEL } from '../src/game/m3Geo';
import { abThrustAt, milThrustAt, dragAt } from '../src/flight/FlightPhysics';
const MODE = process.argv[3] || 'ab'; let pspd = 0, minD = 1e9, maxD = 0, maxLost = 0, entryV = 0;
const r = defaultRoster(); if (process.argv[4]) (r as any).allies[0].aircraft = process.argv[4]; (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = true; r.waves = []; r.settings.story = true;
const sim = new Sim(r); const pd0 = () => sim.player.def.id; sim.godMode = true;
sim.player.ai = new AIController(sim.player, sim, 0, true);
const radio = new Radio(loadSettings());
const m3: any = sim.m3!;
const DT = 1 / 30, log: string[] = []; let said = '', st = '', unknown = new Set<string>();
const MAXT = Number(process.argv[2] || 1500);
let tunnelI = -1, ysHits = 0, centerHits = 0;
while (!sim.result && sim.time < MAXT) {
  sim.step(DT);
  for (const e of sim.events) {
    radio.onEvent(e, sim);
    if (e.type === 'scene') for (const id of (e as any).ids) if (!ALL_LINES[id]) unknown.add(id);
    if (e.type === 'damage' && (e as any).target === sim.player && (e as any).source && (e as any).source.ysTrueAlly) ysHits++;
    if (e.type === 'damage' && (e as any).target === m3.center) centerHits++;
    if ((e.type === 'gun' || e.type === 'launch') && (e as any).owner && (e as any).owner.ysTrueAlly && (e as any).owner.target === sim.player) ysHits++;      // godMode 下玩家不發 damage 事件：改數被控制單位對玩家開火的次數
  }
  sim.events.length = 0;
  radio.update(DT, sim);
  const h = m3.hastur;
  const now = `${m3.phase} ys=${m3.ys ? m3.ys.target : '-'} mode=${m3.ctl.mode}`;
  if (now !== st) { log.push(`${sim.time.toFixed(1)} == ${now} h@(${(h.pos.x/1000).toFixed(1)},${h.pos.y.toFixed(0)},${(h.pos.z/1000).toFixed(1)}) dmg ${m3.dmgPct}% center ${(m3.centerFrac*100).toFixed(0)}%`); st = now; }
  const cur = radio.current ? (radio as any).curItem?.id : ''; if (cur && cur !== said) log.push(`${sim.time.toFixed(1)}   ${cur} ${radio.current!.name}: ${radio.current!.zh}`); said = cur;
  // 追擊：AI 代飛不會鑽隧道。Hastur 一進隧道（45.50 是 3 秒後），把玩家放到八里端洞口，沿中心線以 250 m/s 搬過去
  if (m3.phase === 'tunnel' && tunnelI < 0 && m3.ctl.pi >= 4) tunnelI = 0;      // 45.52：隧道段要保持看得到 Hastur（6,000 ft 內）：Hastur 一進洞就跟進去
  if (tunnelI >= 0 && tunnelI < M3_TUNNEL.length - 1) {
    const T = M3_TUNNEL, pd = sim.player.def, py = sim.player.state.pos.y;
    if (pspd === 0) { pspd = sim.player.state.speed; entryV = pspd; }
    pspd += ((MODE === 'ab' ? abThrustAt(pd, pspd, py) : milThrustAt(pd, py)) - dragAt(pd, pspd, py)) * DT;
    const segL = T[Math.min(Math.floor(tunnelI) + 1, T.length - 1)].distanceTo(T[Math.floor(tunnelI)]) || 100;
    tunnelI = Math.min(T.length - 1, tunnelI + pspd * DT / segL);
    const dH = sim.player.pos.distanceTo(m3.hastur.pos); minD = Math.min(minD, dH); maxD = Math.max(maxD, dH); maxLost = Math.max(maxLost, m3.lostT || 0);
    const i = Math.floor(tunnelI), a = T[i], b = T[Math.min(i + 1, T.length - 1)];
    const p = a.clone().lerp(b, tunnelI - i); p.y += 6; sim.player.state.pos.copy(p);
    const d = b.clone().sub(a).normalize(); sim.player.state.fwd.copy(d); sim.player.state.vel.copy(d).multiplyScalar(pspd); sim.player.state.speed = pspd;
    if (tunnelI >= T.length - 1.01) { const e = T[T.length - 1].clone().addScaledVector(d, 300); e.y += 60; sim.player.state.pos.copy(e); tunnelI = 999; }
  }
  if (Math.floor(sim.time) % 30 === 0 && Math.floor(sim.time) !== (globalThis as any).lp) { (globalThis as any).lp = Math.floor(sim.time); log.push(`${sim.time.toFixed(0)} *** pl (${(sim.player.pos.x/1000).toFixed(1)},${sim.player.pos.y.toFixed(0)},${(sim.player.pos.z/1000).toFixed(1)}) d=${(h.pos.distanceTo(sim.player.pos)/1000).toFixed(1)}km stage ${m3.abilityStage} evac ${(m3.evac*100).toFixed(0)}% ysHits ${ysHits} centerHits ${centerHits} hp ${h.hp.toFixed(0)}`); }
  if (m3.phase === 'city' && Math.random() < 0.01) sim.damage(h, 20, sim.player, 'MSL');      // 加速：模擬玩家的命中
}
console.log(log.filter((l) => /==|R11[78]|R109/.test(l)).join('\n'));
console.log(`TUNNEL ${MODE} ${pd0()} 進洞 ${Math.round(entryV * 1.94384)} kt → 出洞 ${Math.round(pspd * 1.94384)} kt, 與 Hastur 距離 ${Math.round(minD * 3.28)}～${Math.round(maxD * 3.28)} ft, 最長跟丟 ${maxLost.toFixed(1)} s`);
console.log('RESULT', sim.result, sim.resultReason, sim.time.toFixed(0), 'unknown ids', [...unknown].slice(0, 20));
