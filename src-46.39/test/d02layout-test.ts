// 第 43.28 版：第二關的位置與時間（使用者指定）：第一波西南、RAVEN 1 北方邊界外往東北、第二波東北、會合、RAVEN 1 在北邊界內 3 km 失聯、搜索
//   自動飛行代飛，列出每個事件的時間與位置、每句台詞說出時的距離（看有沒有「已經開打還在確認目標」）
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio, ALL_LINES } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const SEED = Number(process.argv[3] || 1);
let seed = 1234 + SEED * 77; Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves(); r.settings.altitude = Math.round(15000 * 0.3048);
const sim = new Sim(r); sim.godMode = true;
sim.player.ai = new AIController(sim.player, sim, 0, true);
const radio = new Radio(loadSettings());
const s2: any = sim.s2!;
const DT = 1 / 30, MAXT = Number(process.argv[2] || 1500);
const km = (v: number) => (v / 1000).toFixed(1);
const P = (p: THREE.Vector3) => `(${km(p.x)}, ${km(p.z)})`;
let said = '', st = '', rvSeen = false, out = false, maxOut = 0;
const near = (list: any[]) => list.length ? Math.min(...list.map((e) => Math.min(...sim.allies.filter((a) => a.active && a.slot !== 'raven').map((a) => a.pos.distanceTo(e.pos))))) : -1;
while (!sim.result && sim.time < MAXT && !(s2.stage === 'search' && s2.sub === 'probe')) {
  sim.step(DT);
  for (const e of sim.events) {
    radio.onEvent(e, sim);
    if (e.type === 'wave') console.log(`${sim.time.toFixed(0)}s WAVE ${(e as any).wave} spawned; nearest enemy ${km(near(sim.enemies.filter((x) => x.active)))} km from us; enemies at ${P(sim.enemies.filter((x) => x.active).slice(-1)[0].pos)}; player ${P(sim.player.pos)}`);
  }
  sim.events.length = 0;
  radio.update(DT, sim);
  const rv = s2.raven;
  if (rv && !rvSeen) { rvSeen = true; console.log(`${sim.time.toFixed(0)}s RAVEN 1 appears (on radar) at ${P(rv.pos)}; ${km(rv.pos.distanceTo(sim.player.pos))} km from player; bearing ${((Math.atan2(rv.pos.x - sim.player.pos.x, -(rv.pos.z - sim.player.pos.z)) / Math.PI * 180 + 360) % 360).toFixed(0)}`); }
  const now = `${s2.stage}/${s2.sub}`;
  if (now !== st) { console.log(`${sim.time.toFixed(0)}s == ${now}   player ${P(sim.player.pos)} ANZU ${P(s2.pos)}${s2.lostMark ? ' lostMark ' + P(s2.lostMark) : ''}${rv ? ' raven ' + P(rv.pos) : ''}`); st = now; }
  if (s2.f.ravenPass && !(globalThis as any).rp) { (globalThis as any).rp = 1; console.log(`${sim.time.toFixed(0)}s RAVEN 1 meets Lumen at ${P(sim.player.pos)}`); }
  const o = Math.max(Math.abs(sim.player.pos.x), Math.abs(sim.player.pos.z)) - 50000; maxOut = Math.max(maxOut, o);
  if (sim.resupply && !out) { out = true; console.log(`${sim.time.toFixed(0)}s !!! player left the map (resupply)`); }
  const cur = radio.current ? (radio as any).curItem?.id : '';
  if (cur && cur !== said) {
    const en = sim.enemies.filter((x) => x.active);
    console.log(`${sim.time.toFixed(0)}s   ${cur} ${radio.current!.name}: ${radio.current!.zh}   [nearest enemy ${en.length ? km(near(en)) + ' km' : '-'}${rv ? ', raven ' + km(near([rv])) + ' km' : ''}${s2.stage === 'search' ? ', ANZU ' + km(s2.hullDist(sim.player)) + ' km' : ''}]`);
  }
  said = cur;
  if (process.env.DBG && s2.stage === 'raven' && Math.floor(sim.time) % 10 === 0 && Math.floor(sim.time) !== (globalThis as any).lp) { (globalThis as any).lp = Math.floor(sim.time); console.log(`   dbg ${sim.time.toFixed(0)} ANZU ${P(s2.pos)} raven ${rv ? P(rv.pos) : '-'} L ${P(s2.lossPoint)}`); }
}
console.log('END', sim.time.toFixed(0), s2.stage, s2.sub, 'max beyond border', maxOut.toFixed(0));
