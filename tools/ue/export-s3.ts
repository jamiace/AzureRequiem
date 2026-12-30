/**
 * UE5 移植：第三關「淡水河口保衛戰」（Hastur）的網頁版參考值，C++ 的 HasturDirector、AzrSimS3、AzrDestruct、AzrM3Geo 逐步比對用
 *   地形、城市建築是大檔不進 repo：這裡用算式做山坡（觀音山隧道、會議中心在真的位置）和合成的城市，C++ 用同一份；規則的程式是網頁版原封不動的。
 *   台詞「說完」的通知照第二關的做法模擬（延遲＋每句 1.5 秒）。跳階段、搬玩家、直接扣耐久時，對象和數值寫進檔案，C++ 照抄；其餘兩邊各自算。
 *   輸出 <輸出資料夾>/s3_golden.<第幾份>.jsonl、s3_city.json（不進 repo）
 * 用法：AZR_S3=1 AZR_ROUND_MATH=1 node tools/ue/run-ts.mjs tools/ue/export-s3.ts <輸出資料夾>
 */
import { recDigest } from './rec-digest';
import './stub-browser';
import * as fs from 'fs';
import * as path from 'path';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { mulberry32 } from '../../src/core/math';
import { defaultRoster } from '../../src/data/roster';
import { WEAPONS } from '../../src/data/weapons';
import { Sim } from '../../src/game/Sim';
import { AIController } from '../../src/ai/AIController';
import { setTerrainMap, terrainHeightAt, groundDanger, terrainHeight, groundHeight } from '../../src/world/terrain';
import { s3Index } from '../../src/render/Buildings';
import { DESTRUCT } from '../../src/world/destruct';
import { M3_TUNNEL, M3_CENTER, m3CenterTop } from '../../src/game/m3Geo';
import { portalGrade, portalLines, archAt, abovePortal } from '../../src/world/guanyinPortals';
import { D03_TUNNELS } from '../../src/world/d03Tunnels';

const outDir = process.argv[2];
if (!outDir || !process.env.AZR_ROUND_MATH || !process.env.AZR_S3) { console.error('用法：AZR_S3=1 AZR_ROUND_MATH=1 node tools/ue/run-ts.mjs tools/ue/export-s3.ts <輸出資料夾>'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
// AZR_PART=k/n：只跑第 k 份（同時跑幾份比較快），檔名多一個 .k
const part = process.env.AZR_PART ? process.env.AZR_PART.split('/').map(Number) : [0, 1], only = process.env.AZR_CASES ? process.env.AZR_CASES.split(',').map(Number) : null;
applyTuning(defaultSettings(), defaultTuning as any);

// ---- 合成的地形（s3_parity_test.cpp 的 s3Height 同一條算式，只用加減乘除）：西北是海，東南是平原；觀音山蓋住隧道，城市旁邊再一座山
const hill = (x: number, z: number, cx: number, cz: number, R: number, H: number) => { const u = 1 - ((x - cx) * (x - cx) + (z - cz) * (z - cz)) / (R * R); return u > 0 ? H * u * u : 0; };
(globalThis as any).__s3Height = (x: number, z: number) => Math.max(Math.min(37, Math.max(-60, (0.6 * x + 0.8 * z - 9000) / 60)), hill(x, z, 400, 13000, 3500, 1100), hill(x, z, 23000, 21000, 3000, 520));
// ---- 合成的城市：會議中心周圍和往會議中心的路上，一格 90 m 一棟（平行四邊形或 L 形，高 8～120 m）
(globalThis as any).__s3Struct = (() => { let S: any; return () => {
  if (S) return S;
  const rnd = mulberry32(77), pts: number[] = [], st: number[] = [], ct: number[] = [], base: number[] = [], h: number[] = [];
  const add = (x: number, z: number) => {
    const w = 12 + rnd() * 24, d = 12 + rnd() * 24, k = (rnd() - 0.5) * 14, tall = rnd(); st.push(pts.length / 2);
    const P = rnd() < 0.25 ? [[-w, -d], [w, -d], [w, 0], [0, 0], [0, d], [-w, d]] : [[-w - k, -d], [w - k, -d], [w + k, d], [-w + k, d]];
    for (const [a, b] of P) pts.push(x + a, z + b);
    ct.push(P.length); base.push(groundHeight(x, z) - 1); h.push((tall < 0.8 ? 8 + rnd() * 24 : 30 + rnd() * 90) * 2);
  };
  for (let i = -34; i <= 34; i++) for (let j = -34; j <= 34; j++) { const x = M3_CENTER.x + i * 90 + (rnd() - 0.5) * 20, z = M3_CENTER.z + j * 90 + (rnd() - 0.5) * 20; if (Math.max(Math.abs(x - M3_CENTER.x), Math.abs(z - M3_CENTER.z)) > 260 && rnd() < 0.85) add(x, z); }
  for (let i = 0; i < 1500; i++) { const t = rnd(); add(3500 + t * 10000 + (rnd() - 0.5) * 3000, 15500 + t * 8000 + (rnd() - 0.5) * 3000); }
  const n = st.length;
  return (S = { bStart: Int32Array.from(st), bCount: Int32Array.from(ct), bBase: Float32Array.from(base), bH: Float32Array.from(h), bKind: new Uint8Array(n), bSeed: new Float32Array(n), bPts: Float32Array.from(pts), lines: [] });
}; })();
setTerrainMap('D03');
const IX = s3Index(), SLOT = () => DESTRUCT.bSlot!, keep: number[] = [];
for (let i = 0; i < IX.S.bCount.length; i++) if (!IX.skip[i]) keep.push(i);
const at = new Map(keep.map((b, i) => [b, i]));
if (!part[0]) fs.writeFileSync(path.join(outDir, 's3_city.json'), JSON.stringify(keep.map((i) => ({ p: Array.from(IX.S.bPts.subarray(IX.S.bStart[i] * 2, (IX.S.bStart[i] + IX.S.bCount[i]) * 2)), b: IX.S.bBase[i], h: IX.S.bH[i], f: SLOT()[i] < 0 }))));
if (!part[0]) console.log(`合成的城市 ${keep.length} 棟（打不壞的 ${keep.filter((i) => SLOT()[i] < 0).length}）`);

/** fly：玩家怎麼動（auto 自動飛行、follow 每 3 秒搬到 Hastur 後面、bore 在隧道裡歪著飛、其他＝固定油門直飛）；stage：1 秒後跳到這一段；
 *  hurt：每 2 秒扣 Hastur 的耐久；ff：每幾秒由玩家打一個友軍防空；ctr：每幾秒扣會議中心；blow：每幾秒在會議中心旁的城市引爆；nuke：幾秒時在這裡引爆 */
type Case = { name: string; seed: number; difficulty: string; sec: number; god?: boolean; fly?: string; stage?: string; hurt?: number; ff?: number; ctr?: number; blow?: number; nuke?: number; nukeOn?: 'center' | 'hastur'; sp?: string[]; free?: boolean; preview?: boolean };
const CASES: Case[] = [
  { name: '從頭打到擊墜', seed: 71, difficulty: 'normal', sec: 1100, god: true, fly: 'follow', hurt: 6 },
  { name: '從頭自動飛行，會死', seed: 72, difficulty: 'ace', sec: 500, fly: 'auto' },
  { name: '首輪 Yellow Sigh', seed: 73, difficulty: 'hard', sec: 200, god: true, fly: 'auto', stage: 'ys1' },
  { name: '隧道，跟著飛', seed: 74, difficulty: 'normal', sec: 260, god: true, fly: 'follow', stage: 'tunnel' },
  { name: '隧道，追丟', seed: 75, difficulty: 'normal', sec: 200, god: true, stage: 'tunnel' },
  { name: '會議中心，自動飛行', seed: 76, difficulty: 'normal', sec: 420, god: true, fly: 'auto', stage: 'city', hurt: 5, blow: 7 },
  { name: '會議中心，不管它', seed: 77, difficulty: 'ace', sec: 420, god: true, stage: 'city' },
  { name: '最後階段到擊墜', seed: 78, difficulty: 'hard', sec: 300, god: true, fly: 'follow', stage: 'final', hurt: 5 },
  { name: '會議中心被打掉', seed: 79, difficulty: 'normal', sec: 120, god: true, fly: 'auto', stage: 'city', ctr: 3 },
  { name: '打到友軍', seed: 80, difficulty: 'normal', sec: 90, god: true, fly: 'auto', stage: 'city', ff: 4 },
  { name: '在隧道裡撞牆', seed: 81, difficulty: 'normal', sec: 90, fly: 'bore' },
  { name: '在隧道裡撞牆，無敵', seed: 82, difficulty: 'easy', sec: 90, god: true, fly: 'bore' },
  { name: '核彈打在會議中心', seed: 83, difficulty: 'normal', sec: 90, god: true, fly: 'auto', stage: 'city', nuke: 12, nukeOn: 'center', sp: ['NUKE', 'MPBM'] },
  { name: '核彈打 Hastur', seed: 84, difficulty: 'normal', sec: 90, god: true, fly: 'follow', stage: 'final', nuke: 14, nukeOn: 'hastur', sp: ['NUKE', 'TLS'] },
  { name: '特殊兵裝', seed: 85, difficulty: 'normal', sec: 200, god: true, fly: 'follow', stage: 'city', sp: ['EML', 'QAAM'] },
  { name: '特殊兵裝二', seed: 86, difficulty: 'easy', sec: 160, god: true, fly: 'follow', stage: 'city', sp: ['MPBM', '4AAM'] },
  { name: '自由飛行', seed: 87, difficulty: 'normal', sec: 60, free: true },
  { name: '地圖預覽（一般空戰）', seed: 88, difficulty: 'normal', sec: 150, god: true, fly: 'auto', preview: true },
];
const fd = fs.openSync(path.join(outDir, `s3_golden.${part[0]}.jsonl`), 'w');
const w = (o: any) => fs.writeSync(fd, JSON.stringify(o) + '\n');
// ---- 先比沒有時間的：隧道、會議中心、地面警告
if (!part[0]) {
  Math.random = mulberry32(5); const q: number[][] = [], r = (a: number) => (Math.random() - 0.5) * a, inf = (v: number) => (v === -Infinity ? -1e9 : v);
  for (let i = 0; i < 40000; i++) {
    const T = D03_TUNNELS[i % 5 ? i % 2 : i % D03_TUNNELS.length].pts, k = Math.floor(Math.random() * (T.length / 3)) * 3, c = i % 4 === 3;
    const x = c ? M3_CENTER.x + r(460) : T[k] + r(130), z = c ? M3_CENTER.z + r(460) : T[k + 1] + r(130), y = c ? 37 + Math.random() * 250 : T[k + 2] + r(90), v = [r(500), r(120), r(500)];
    q.push([x, y, z, ...v, terrainHeightAt(x, y, z), terrainHeight(x, z), groundDanger({ x, y, z }, { x: v[0], y: v[1], z: v[2] }) ? 1 : 0, inf(m3CenterTop(x, z, 37))]);
  }
  w({ geo: q });
  const G: number[][] = [];      // 洞口的山坡、圓拱、坡面
  for (let i = 0; i < 20000; i++) { const l = portalLines()[i % 4], k = Math.floor(Math.random() * l.n), x = l.x[k] + r(260), z = l.z[k] + r(260), y = l.y[k] + r(160), o = r(37), s = Math.random() * 5000; G.push([x, z, y, portalGrade(x, z, y), o, archAt(o), i % 2, s, y, abovePortal(i % 2, s, 5000, y)]); }
  w({ grade: G });
}
const name = (a: any) => (a ? a.callsign : '');
const v3 = (v: any) => (typeof v === 'string' ? v : v ? [v.x, v.y, v.z].map((x: number) => x.toFixed(4)).join(' ') : '');
const n6 = (x: any) => (x ?? 0).toFixed(6);
/** 槽 → 建築編號（兩邊的槽號次序不同）；地標 -1 */
const bld = (s: number | undefined) => (s === undefined || s < 0 ? -9 : DESTRUCT.slotB[s] >= 0 ? at.get(DESTRUCT.slotB[s])! : -1);
for (const c of CASES) {
  if (only ? !only.includes(c.seed) : CASES.indexOf(c) % part[1] !== part[0]) continue;
  const r = defaultRoster() as any;
  Object.assign(r.settings, { mission: 'D03', difficulty: c.difficulty, d03Mission: !c.preview, freeFlight: !!c.free });
  r.allies[0].aircraft = 'F-14'; if (c.sp) [r.allies[0].sp1, r.allies[0].sp2] = c.sp;
  Math.random = mulberry32(c.seed);
  const sim = new Sim(r) as any, m3 = sim.m3;
  sim.godMode = !!c.god;
  Math.random = mulberry32(c.seed + 1000);
  const pl = sim.player;
  if (c.fly === 'auto') pl.ai = new AIController(pl, sim, 0, true);
  w({ case: c, ids: sim.ground.map((g: any) => [g.callsign, g.kind, g.pos.x, g.pos.y, g.pos.z, g.yaw, g.maxHp]) });
  const count: Record<string, number> = {}, stages: string[] = [], said: string[] = [], fly = new Set<string>(); let ev: string[] = [], over = 0, i = 0;
  const pend: { at: number; f: () => void }[] = [];
  const later = (at: number, f: () => void) => pend.push({ at, f });
  const put = (act: any, x: number, y: number, z: number, h: number, p: number, spd: number) => { act.put = [x, y, z, h, p, spd]; pl.state.pos.set(x, y, z); pl.state.setHeading(h, p); pl.state.speed = spd; pl.state.vel.copy(pl.state.fwd).multiplyScalar(spd); };
  for (; i < c.sec * 60 && over < 900; i++) {
    const act: any = {};
    if (c.fly !== 'auto') { pl.input.pitch = 0; pl.input.roll = 0; pl.input.throttle = 0.7; pl.input.highG = false; pl.cmdFire = i % 90 === 0; pl.cmdGun = i % 360 > 180; pl.cmdFlare = pl.incoming.length > 0 && i % 45 === 0; }
    if (c.sp && i % 240 === 100) pl.weapons.cycle();
    if (c.stage && i === 60) { act.stage = c.stage; m3.debugPhase(c.stage); }
    if (c.fly === 'bore' && i % 240 === 30) {
      const k = (i / 240 | 0) % 6, T = M3_TUNNEL, a = T[14 + k * 4], b = T[15 + k * 4], h = Math.atan2(b.x - a.x, -(b.z - a.z)) * 180 / Math.PI;
      put(act, a.x, a.y + 10, a.z, h + [4, -5, 1, -2, 9, 180][k], [0, 1, 7, -5, 2, 3][k], 200);
    }
    if (i % 60 === 0 && i > 180 && !sim.result && m3) {
      const t = i / 60, h = m3.hastur;
      if (c.fly === 'follow' && (t % 3 === 0 || m3.phase === 'tunnel') && h.alive) {
        const v = h.state.fwd, inT = m3.phase === 'tunnel', d = inT ? 500 : 1300 + (t % 7) * 100;
        put(act, h.pos.x - v.x * d, Math.max(h.pos.y + (inT ? 0 : 60), terrainHeight(h.pos.x - v.x * d, h.pos.z - v.z * d) + (inT ? -1e4 : 150)), h.pos.z - v.z * d, Math.atan2(v.x, -v.z) * 180 / Math.PI, 0, Math.max(150, h.state.speed));
      }
      const hit = (u: any, dmg: number, by: any, cause: string) => { (act.hit ||= []).push([sim.ground.includes(u) ? 1 : 0, sim.ground.includes(u) ? sim.ground.indexOf(u) : sim.aircraft.indexOf(u), dmg, sim.aircraft.indexOf(by), cause]); sim.damage(u, dmg, by, cause); };
      if (c.hurt && t % 2 === 0 && h.alive) hit(h, c.hurt, pl, t % 4 ? 'MSL' : 'GUN');
      if (c.ff && t % c.ff === 0) { const u = sim.ground.find((g: any) => g.alive && g !== m3.center && !g.ysTrueAlly); if (u) hit(u, 30, pl, 'MSL'); }
      if (c.ctr && t % c.ctr === 0 && m3.center.alive) hit(m3.center, 120, h, 'MSL');
      if (c.blow && t % c.blow === 0) { const k = (t / c.blow * 311) % keep.length, b = keep[k], o = IX.S.bStart[b] * 2, p = [IX.S.bPts[o] + 6, IX.S.bBase[b] + 12, IX.S.bPts[o + 1] - 5]; act.boom = p; sim.emit({ type: 'explosion', pos: pl.pos.clone().set(p[0], p[1], p[2]), size: 1 + (t % 3) }); }
      if (c.nuke && t === c.nuke) { const p = c.nukeOn === 'center' ? [M3_CENTER.x + 900, 700, M3_CENTER.z - 500] : [h.pos.x + 700, h.pos.y + 100, h.pos.z]; act.nuke = p; sim.nukeStrike(pl.pos.clone().set(p[0], p[1], p[2]), pl, WEAPONS.NUKE); }
    }
    sim.step(1 / 60);
    for (let k = 0; k < pend.length; k++) if (sim.time >= pend[k].at) { const f = pend[k].f; pend.splice(k--, 1); f(); }
    for (let k = 0; k < sim.events.length; k++) {
      const e = sim.events[k]; count[e.type] = (count[e.type] || 0) + 1; let x = '';
      if (e.type === 'scene') {
        said.push(...e.ids); const T = sim.time + (e.delay || 0);
        if (e.ids.length && e.start) later(T, e.start);
        if (e.done) later(T + e.ids.length * 1.5, e.done);
        x = [e.ids.join('+'), e.pr ?? '', Object.entries(e.names || {}).sort().map((q) => q.join('=')).join('+'), (e.delay || 0).toFixed(3), !!e.force, !!e.clear, !!e.cut, !!e.keep, !!e.purge, !!e.jump, !!e.glitch, e.ok ? !!e.ok() : '-', !!e.done].join(',');
      } else x = [e.cue ?? 0, e.en ?? '', e.zh ?? '', e.wave ?? 0, e.count ?? 0, bld(e.slot), !!e.last, e.phase ?? '', !!e.on, !!e.sea, e.type === 'explosion' && !!e.missile, !!e.noBlast, [e.r, e.sec, e.dur, e.amt, e.side, e.mpbm, e.fade].map(n6).join(' '), v3(e.pos), v3(e.dir), v3(e.origin)].join(',');
      ev.push([e.type, name(e.target ?? e.victim ?? e.ac ?? e.aircraft ?? e.owner), e.type === 'result' ? e.result : e.reason ?? e.cause ?? '', n6(e.amount ?? e.size), x].join('/'));
    }
    sim.events.length = 0;
    if (m3) { const st = m3.phase; if (stages[stages.length - 1] !== st) stages.push(st); fly.add(m3.ctl.mode); }
    if (sim.result) over++;
    const D = DESTRUCT, cs = D.regions.find((q: any) => q.name === 'center')!.slot;
    const city = () => { let k = 0, hp = 0, down = 0; for (const b of keep) { const s = SLOT()[b]; if (s < 0) continue; k += D.k[s]; hp += D.hp[s]; if (D.t0[s] >= 0) down++; } return [D.k[cs], D.hp[cs], k, hp, down]; };
    w({
      act: Object.keys(act).length ? act : undefined, ev: ev.length ? ev : undefined,
      n: i % 6 ? undefined : [sim.wave, sim.score, sim.missiles.length, sim.bullets.length, sim.flares.length, sim.missiles.reduce((q: number, m: any) => q + m.pos.x + m.pos.y + m.pos.z, 0), sim.bullets.reduce((q: number, m: any) => q + m.pos.x + m.pos.y + m.pos.z, 0)],
      s: i % 6 || !m3 ? undefined : [m3.phase, m3.ctl.mode, m3.ys ? m3.ys.target : '', m3.marker ? m3.marker.label : '', sim.result ?? '', sim.resultReason ?? '', m3.log.length ? m3.log[m3.log.length - 1].id : '', [m3.identified, m3.playerInTunnel, m3.chaseRule].map((q: any) => (q ? 1 : 0)).join('')],
      q: i % 6 || !m3 ? undefined : [m3.music, m3.abilityStage, m3.hasturFrac, m3.centerFrac, m3.ysLeft, m3.ysFlash, m3.ysCount, m3.evac, m3.barK, m3.fx.hud, m3.fx.radar, m3.fx.gauge, m3.fx.audio, m3.fx.visual, m3.fx.blind, m3.fx.blindWarn, m3.fx.sensor, m3.gaugeOff.spd, m3.gaugeOff.alt, m3.pulseUntil, m3.radioLoss, m3.deaf, m3.deafMuffle, m3.ffCount, m3.lostT, m3.fakes.length, m3.fakes.reduce((q: number, p: any) => q + p.x + p.y + p.z, 0), m3.laser ? m3.laser.until : -1, m3.laser ? m3.laser.e.x : 0, m3.log.length, pl.weapons.lockMul, pl.tunBore ?? -1, pl.invulUntil],
      a: i % 6 ? undefined : sim.aircraft.map((a: any) => [a.pos.x, a.pos.y, a.pos.z, a.state.speed, a.hp, a.input.pitch, a.input.roll, a.input.throttle, name(a.target), a.ai ? a.ai.state : '', a.ai ? a.ai.note : '', a.alive ? 1 : 0]),
      g: i % 30 ? undefined : sim.ground.map((g: any) => [g.pos.x + g.pos.y + g.pos.z, g.hp, g.yaw, g.pitch, (g.alive ? 1 : 0) + (g.spawned ? 2 : 0) + (g.ysTrueAlly ? 4 : 0), g.faction[0] + name(g.target)]),
      d: i % 30 ? undefined : city(),
    });
    ev = [];
  }
  w({ rec: recDigest(sim.rec) });
  console.log(`${c.name}：${i} 步，結果 ${sim.result ?? '還沒分勝負'}（${sim.resultReason}）` + (m3 ? `，Hastur 剩 ${(m3.hasturFrac * 100).toFixed(0)}%、會議中心 ${(m3.centerFrac * 100).toFixed(0)}%、Yellow Sigh ${m3.ysCount} 次、能力 ${m3.abilityStage}` : ''));
  console.log('  階段 ' + stages.join(' → ') + '；飛法 ' + [...fly].join('、'));
  console.log('  事件 ' + Object.entries(count).map(([k, v]) => k + ' ' + v).join('、') + '；台詞 ' + said.length + ' 句');
}
fs.closeSync(fd);
