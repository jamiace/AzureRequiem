/**
 * UE5 移植：第二關 ANZU（Stingray）的網頁版參考值，C++ 的 StingrayDirector、AzrSimS2、AzrAIStage2 逐步比對用
 *   台詞「說完」的通知由這裡模擬：延遲＋每句 1.5 秒，第一句開口呼叫 start，每句講完呼叫 lineDone，整組講完呼叫 done；C++ 照同一個算法。
 *   飛出戰場 3 秒後當作補給完成。跳階段、搬玩家、打部件、引爆核彈時，對象和數值寫進檔案，C++ 照抄；其餘兩邊各自算。
 *   輸出 <輸出資料夾>/s2_golden.jsonl、islands_d02.bin（不進 repo）
 * 用法：AZR_ROUND_MATH=1 node tools/ue/run-ts.mjs tools/ue/export-s2.ts <輸出資料夾>
 */
import { recDigest } from './rec-digest';
import './stub-browser';
import * as fs from 'fs';
import * as path from 'path';
import islandsBin from '../../assets/terrain/islands_d02.bin';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { mulberry32 } from '../../src/core/math';
import { defaultRoster, mission2Waves } from '../../src/data/roster';
import { WEAPONS } from '../../src/data/weapons';
import { Sim } from '../../src/game/Sim';
import { AIController } from '../../src/ai/AIController';

const outDir = process.argv[2];
if (!outDir) { console.error('用法：AZR_ROUND_MATH=1 node tools/ue/run-ts.mjs tools/ue/export-s2.ts <輸出資料夾>'); process.exit(1); }
if (!process.env.AZR_ROUND_MATH) { console.error('要設 AZR_ROUND_MATH=1，不然最後一位的差異會越滾越大'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'islands_d02.bin'), islandsBin as unknown as Uint8Array);
applyTuning(defaultSettings(), defaultTuning as any);

/** auto：玩家由自動飛行開；stage：開始 1 秒後跳到這一段；chip：每幾秒打一個活著的部件（輪流）；hurt：每 2 秒直接扣本體的耐久；
 *  ram：每幾秒把玩家放到機身後面撞上去；nuke：幾秒時在機體後面 nukeD 公尺引爆（沒寫是 900；太近會打光耐久、進過場，過場中不會被推）；sp：特殊兵裝；dry：飛彈歸零（看機砲與補給）；follow：玩家自己飛，貼在它後面開砲 */
type Case = { name: string; seed: number; difficulty: string; sec: number; god?: boolean; auto?: boolean; stage?: any; chip?: number; hurt?: number; ram?: number; nuke?: number; nukeD?: number; sp?: string[]; dry?: boolean; follow?: boolean };
const CASES: Case[] = [
  { name: '從頭自動飛行', seed: 51, difficulty: 'normal', sec: 1500, god: true, auto: true, hurt: 6 },
  { name: '從頭自動飛行，困難，會死', seed: 52, difficulty: 'ace', sec: 600, auto: true },
  { name: '搜索', seed: 53, difficulty: 'normal', sec: 600, god: true, auto: true, stage: 'search' },
  { name: '試射到現身', seed: 54, difficulty: 'hard', sec: 500, god: true, auto: true, stage: 'reveal' },
  { name: '第一階段，拆部件', seed: 55, difficulty: 'normal', sec: 400, god: true, auto: true, stage: 1, chip: 9 },
  { name: '第二階段，雷射與電磁砲', seed: 56, difficulty: 'normal', sec: 300, god: true, auto: true, stage: 2, sp: ['TLS', 'EML'] },
  { name: '第三階段到擊落', seed: 57, difficulty: 'hard', sec: 700, god: true, auto: true, stage: 3, hurt: 14 },
  { name: '第四階段，拆部件', seed: 58, difficulty: 'easy', sec: 400, god: true, auto: true, stage: 4, chip: 12 },
  { name: '擊落後的墜毀演出', seed: 59, difficulty: 'normal', sec: 240, god: true, auto: true, stage: 'end' },
  { name: '第四階段不管它，讓它到射擊位置', seed: 60, difficulty: 'ace', sec: 600, god: true, stage: 4 },
  { name: '撞上機身', seed: 61, difficulty: 'normal', sec: 90, stage: 2, ram: 8 },
  { name: '核彈', seed: 62, difficulty: 'normal', sec: 150, god: true, auto: true, stage: 4, nuke: 45, sp: ['NUKE', 'MPBM'] },
  { name: '核彈在 8 公里外，只有衝擊波推機身', seed: 65, difficulty: 'normal', sec: 60, god: true, auto: true, stage: 2, nuke: 20, nukeD: 8000, sp: ['NUKE', 'MPBM'] },
  { name: '飛彈打完用機砲、補給', seed: 63, difficulty: 'normal', sec: 400, god: true, auto: true, stage: 1, dry: true },
  { name: '自己飛，跟在後面開砲', seed: 64, difficulty: 'normal', sec: 120, god: true, stage: 2, follow: true, sp: ['TLS', 'SAAM'] },
];
const only = process.env.AZR_CASES ? process.env.AZR_CASES.split(',').map(Number) : null;
const fd = fs.openSync(path.join(outDir, 's2_golden.jsonl'), 'w');
const w = (o: any) => fs.writeSync(fd, JSON.stringify(o) + '\n');
const name = (a: any) => (a ? a.callsign : '');
const v3 = (v: any) => (typeof v === 'string' ? v : v ? [v.x, v.y, v.z].map((x: number) => x.toFixed(4)).join(' ') : '');
const n6 = (x: any) => (x ?? 0).toFixed(6);
for (const c of CASES) {
  if (only && !only.includes(c.seed)) continue;
  const r = defaultRoster() as any;
  Object.assign(r.settings, { mission: 'D02', difficulty: c.difficulty, altitude: Math.round(15000 * 0.3048) }); r.waves = mission2Waves();
  r.allies[0].aircraft = 'F-14'; if (c.sp) [r.allies[0].sp1, r.allies[0].sp2] = c.sp;
  Math.random = mulberry32(c.seed);
  const sim = new Sim(r) as any, s2 = sim.s2;
  sim.godMode = !!c.god;
  Math.random = mulberry32(c.seed + 1000);
  const pl = sim.player;
  if (c.auto) pl.ai = new AIController(pl, sim, 0, true);
  w({ case: c, ids: s2.parts.map((g: any) => [g.id, g.part, g.node, g.pos.x, g.pos.y, g.pos.z, g.radius, g.maxHp]) });
  const seen = new Set<string>(), count: Record<string, number> = {}, stages: string[] = [], said: string[] = []; let ev: string[] = [], over = 0, chips = 0, i = 0, out = -1, supplies = 0;
  const pend: { at: number; f: () => void }[] = [];
  const later = (at: number, f: () => void) => pend.push({ at, f });
  for (; i < c.sec * 60 && over < 900; i++) {
    const act: any = {};
    if (!c.auto) { pl.input.pitch = 0; pl.input.roll = 0; pl.input.throttle = 0.7; pl.input.highG = false; pl.cmdFire = i % 90 === 0; pl.cmdGun = i % 360 > 180; pl.cmdFlare = pl.incoming.length > 0 && i % 45 === 0; }
    if (c.stage !== undefined && i === 60) { act.stage = c.stage; s2.debugStage(c.stage); }
    if (c.dry && i === 90) { act.dry = true; for (const sl of pl.weapons.slots) sl.ammo = 0; }
    if (i % 60 === 0 && i > 300 && !sim.cine && !sim.result) {
      const t = i / 60;
      if (c.chip && t % c.chip === 0) {
        const live = s2.parts.filter((p: any) => !p.isHull && p.active && s2.partAllowed(p));
        if (live.length) { const p = live[chips % live.length], dmg = p.maxHp * (chips % 3 ? 1.2 : 0.4), k = sim.aircraft.filter((a: any) => a.faction === 'ally' && a.active)[chips % 2] ?? pl; chips++; act.hit = [s2.parts.indexOf(p), dmg, sim.aircraft.indexOf(k)]; sim.damage(p, dmg, k, 'MSL'); }
      }
      if (c.hurt && t % 2 === 0 && s2.stage === 'boss' && s2.hull.alive) { act.hit = [0, c.hurt, 0]; sim.damage(s2.hull, c.hurt, pl, 'MSL'); }
      if (c.nuke && t === c.nuke) { const p = s2.pos.clone().addScaledVector(s2.fwd, -(c.nukeD ?? 900)); act.nuke = [p.x, p.y, p.z]; sim.nukeStrike(p, pl, WEAPONS.NUKE); }
      if ((c.ram && t % c.ram === 0) || (c.follow && t % 6 === 0)) {
        const h = Math.atan2(s2.fwd.x, -s2.fwd.z) * 180 / Math.PI, d = c.ram ? 1100 : 1500, y = c.ram ? 0 : 140;
        act.put = [s2.pos.x - s2.fwd.x * d, s2.pos.y + y, s2.pos.z - s2.fwd.z * d, h, c.ram ? 420 : s2.vel.length()];
        pl.state.pos.set(act.put[0], act.put[1], act.put[2]); pl.state.setHeading(h); pl.state.speed = act.put[4]; pl.state.vel.copy(pl.state.fwd).multiplyScalar(act.put[4]);
      }
    }
    sim.step(1 / 60);
    if (sim.resupply && out < 0) out = sim.time + 3;
    if (out >= 0 && sim.time >= out) { out = -1; const sp = supplies++ % 2 ? [null, null] : ['EML', 'QAAM']; act.supply = sp; s2.resupplyDone(sp[0], sp[1]); }
    for (let k = 0; k < pend.length; k++) if (sim.time >= pend[k].at) { const f = pend[k].f; pend.splice(k--, 1); f(); }
    for (let k = 0; k < sim.events.length; k++) {
      const e = sim.events[k]; count[e.type] = (count[e.type] || 0) + 1; let x = '';
      if (e.type === 'scene') {
        said.push(...e.ids); const at = sim.time + (e.delay || 0);
        if (e.ids.length && e.start) later(at, e.start);
        e.ids.forEach((id: string, q: number) => { const f = e.lineDone?.[id.split('#')[0]]; if (f) later(at + (q + 1) * 1.5, () => e.lineDone[id.split('#')[0]]?.()); });
        if (e.done) later(at + e.ids.length * 1.5, e.done);
        x = [e.ids.join('+'), e.pr ?? '', Object.entries(e.names || {}).sort().map((q) => q.join('=')).join('+'), (e.delay || 0).toFixed(3), !!e.force, !!e.clear, !!e.cut, !!e.keep, !!e.purge, !!e.jump, e.ok ? !!e.ok() : '-', !!e.done].join(',');
      } else x = [e.cue ?? 0, e.en ?? '', e.zh ?? '', e.wave ?? 0, e.count ?? 0, !!e.last, e.phase ?? '', !!e.on, !!e.sea, !!e.hold, !!e.anzu, !!e.blue, [e.r, e.sec, e.dur, e.amt, e.side, e.mpbm, e.fade].map(n6).join(' '), v3(e.pos), v3(e.dir), v3(e.origin), e.part && e.part.node !== undefined ? e.part.node : ''].join(',');
      ev.push([e.type, name(e.target ?? e.victim ?? e.ac ?? e.aircraft ?? e.owner), e.type === 'result' ? e.result : e.reason ?? e.cause ?? '', n6(e.amount ?? e.size), x].join('/'));
    }
    sim.events.length = 0;
    for (const a of sim.aircraft) if (a.ai && a.active && a.ai.note) seen.add((a.isPlayer ? '' : a.callsign.startsWith('UAV') ? 'U:' : 'w:') + a.ai.note.replace(/[\d.]+G/, 'G'));
    const st = s2.stage + (s2.stage === 'search' ? '/' + s2.sub : '') + (s2.phase ? ' p' + s2.phase : ''); if (stages[stages.length - 1] !== st) stages.push(st);
    if (sim.result) over++;
    const b = s2.beam;
    w({
      act: Object.keys(act).length ? act : undefined, ev: ev.length ? ev : undefined,
      n: i % 6 ? undefined : [sim.wave, sim.score, sim.missiles.length, sim.bullets.length, sim.flares.length, s2.music, s2.phase, s2.intercepts, s2.coolingCount(), s2.uavsAlive, s2.ripples.length, s2.shadows.length, s2.lasers.length, s2.ghosts.length, s2.jam.count, b.shots, s2.probeShots, sim.missiles.reduce((q: number, m: any) => q + m.pos.x + m.pos.y + m.pos.z, 0), sim.bullets.reduce((q: number, m: any) => q + m.pos.x + m.pos.y + m.pos.z, 0)],
      s: i % 6 ? undefined : [s2.stage, s2.sub, s2.seq, sim.cine ? sim.cine.name + '|' + sim.cine.title : '', [s2.cloaked, s2.revealed, s2.sinking, s2.hpZero, s2.partsLive, s2.jam.on, b.firing, b.dirLocked, s2.partsLocked, s2.attackable, s2.repairing, s2.crashCameraActive, s2.p3NoBox, sim.resupply].map((q: any) => (q ? 1 : 0)).join('')],
      q: i % 6 ? undefined : [s2.pos.x, s2.pos.y, s2.pos.z, s2.quat.x, s2.quat.y, s2.quat.z, s2.quat.w, s2.vel.x, s2.vel.y, s2.vel.z, s2.cloakK, s2.distKm, s2.countdown ?? -1, b.charge, b.t, b.origin.x, b.origin.y, b.origin.z, b.dir.x, b.dir.y, b.dir.z, s2.barK, s2.confirmK, s2.endT, s2.crashT],
      a: i % 6 ? undefined : sim.aircraft.map((a: any) => [a.pos.x, a.pos.y, a.pos.z, a.state.speed, a.hp, a.cloakT, a.input.pitch, a.input.roll, a.input.throttle, name(a.target), a.ai ? a.ai.state : '', a.ai ? a.ai.note : '', a.alive ? 1 : 0]),
      g: i % 30 ? undefined : s2.parts.map((g: any) => [g.pos.x, g.pos.y, g.pos.z, g.hp, g.icd, g.yaw, g.pitch, g.laserT, (g.alive ? 1 : 0) + (g.spawned ? 2 : 0) + (g.hidden ? 4 : 0) + (g.laserOn ? 8 : 0)]),
    });
    ev = [];
  }
  w({ rec: recDigest(sim.rec) });
  console.log(`${c.name}：${i} 步，結果 ${sim.result ?? '還沒分勝負'}（${sim.resultReason}），部件剩 ${s2.parts.filter((p: any) => p.alive).length}／${s2.parts.length}，本體 ${s2.hull.hp.toFixed(0)}，攔截 ${s2.intercepts}，補給 ${supplies}`);
  console.log('  階段 ' + stages.join(' → '));
  console.log('  事件 ' + Object.entries(count).map(([k, v]) => k + ' ' + v).join('、'));
  console.log('  台詞 ' + said.length + ' 句，不同的 ' + new Set(said).size + ' 句');
  console.log('  飛法 ' + [...seen].sort().join('、'));
}
fs.closeSync(fd);
