/**
 * UE5 移植：第一關劇情（settings.story = true，有艦艇和島上防空）的網頁版參考值，C++ 的 Director、Ground、Sim 逐步比對用
 *   無線電照真的跑：text = 沒有錄音只有字幕；其他場有錄音（假的，長度由檔名算，大約每 6 段缺 1 段），兩邊用同一個算法。
 *   玩家怎麼飛見 CASES；要搬動玩家、打掉敵機時，位置和對象寫進檔案，C++ 照抄；其餘兩邊各自算。
 *   輸出 <輸出資料夾>/story_golden.jsonl、islands.bin、mission-script.json、radio-lines.json（不進 repo）
 * 用法：AZR_ROUND_MATH=1 node tools/ue/run-ts.mjs tools/ue/export-story.ts <輸出資料夾>
 */
import { recDigest } from './rec-digest';
import './stub-browser';
import * as fs from 'fs';
import * as path from 'path';
import islandsBin from '../../assets/terrain/islands.bin';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { mulberry32 } from '../../src/core/math';
import { defaultRoster } from '../../src/data/roster';
import { Sim } from '../../src/game/Sim';
import { Radio, ALL_LINES, splitLine, splitSpeech, voiceFile } from '../../src/game/Radio';
import { AIController } from '../../src/ai/AIController';

const outDir = process.argv[2];
if (!outDir) { console.error('用法：AZR_ROUND_MATH=1 node tools/ue/run-ts.mjs tools/ue/export-story.ts <輸出資料夾>'); process.exit(1); }
if (!process.env.AZR_ROUND_MATH) { console.error('要設 AZR_ROUND_MATH=1，不然最後一位的差異會越滾越大'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'islands.bin'), islandsBin as unknown as Uint8Array);
applyTuning(defaultSettings(), defaultTuning as any);

/** auto：玩家由自動飛行開；kill：每幾秒打掉一架敵機（輪流算玩家、2～4 號機打的）；dog：第三波時每 12 秒把玩家搬到 Tyrant 前面或後面；
 *  late：第一波延到幾秒；at：起點；cut：幾秒時直接看地獄犬登場演出；story：false = 一般模式也放艦艇和島上防空 */
type Case = { name: string; seed: number; difficulty: string; sec: number; god?: boolean; auto?: boolean; kill?: number; dog?: boolean; late?: number; at?: number[]; cut?: number; story?: boolean; text?: boolean };
/** 假錄音：由檔名算長度（秒）；0 = 這段沒有錄音。C++ 用同一個算法 */
const fakeLen = (f: string) => { let h = 7; for (let i = 0; i < f.length; i++) h = (h * 31 + f.charCodeAt(i)) % 1000003; return h % 6 === 0 ? 0 : 0.8 + (h % 37) * 0.1; };
const CASES: Case[] = [
  { name: '自動飛行打整場', seed: 31, difficulty: 'normal', sec: 900, god: true, auto: true, text: true },
  { name: '自動飛行打整場，困難', seed: 32, difficulty: 'hard', sec: 700, god: true, auto: true },
  { name: '每 7 秒掉一架，打到勝利', seed: 33, difficulty: 'normal', sec: 420, god: true, kill: 7 },
  { name: '貼著 Tyrant 纏鬥', seed: 34, difficulty: 'normal', sec: 600, god: true, kill: 24, dog: true },
  { name: '會死', seed: 35, difficulty: 'ace', sec: 400, auto: true },
  { name: '先打島上防空，第一波 200 秒才來', seed: 36, difficulty: 'normal', sec: 330, god: true, auto: true, late: 200 },
  { name: '飛出作戰區', seed: 37, difficulty: 'normal', sec: 60, god: true, at: [-58500, 2500, 0] },
  { name: '直接看地獄犬登場演出', seed: 38, difficulty: 'normal', sec: 200, god: true, auto: true, cut: 14 },
  { name: '一般模式，有艦艇和島上防空', seed: 39, difficulty: 'normal', sec: 300, god: true, auto: true, story: false },
  { name: '一般模式，每 9 秒掉一架，打到勝利', seed: 40, difficulty: 'normal', sec: 400, god: true, kill: 9, story: false, text: true },
  { name: '一般模式，會死', seed: 41, difficulty: 'ace', sec: 200, story: false },
];
const fd = fs.openSync(path.join(outDir, 'story_golden.jsonl'), 'w');
const w = (o: any) => fs.writeSync(fd, JSON.stringify(o) + '\n');
w({ split: Object.entries(ALL_LINES).map(([id, l]) => [id, splitLine(l.en, l.zh).map((p) => p.en + '|' + p.zh).join('/'), splitSpeech(l.en, l.zh).map((p) => p.en + '|' + p.zh).join('/')]) });
const name = (a: any) => (a ? a.callsign : '');
for (const c of CASES) {
  const r = defaultRoster() as any;
  Object.assign(r.settings, { story: c.story !== false, mission: 'D01', difficulty: c.difficulty });
  r.allies[0].aircraft = 'F-14';
  Math.random = mulberry32(c.seed);
  const sim = new Sim(r) as any;
  sim.godMode = !!c.god; if (c.late) sim.firstWaveDelay = c.late;
  Math.random = mulberry32(c.seed + 1000);
  const pl = sim.player;
  if (c.at) { pl.state.pos.set(c.at[0], c.at[1], c.at[2]); pl.state.setHeading(270); }
  if (c.auto) pl.ai = new AIController(pl, sim, 0, true);
  w({ case: c, ids: sim.ground.map((g: any) => [g.id, g.callsign, g.pos.x, g.pos.y, g.pos.z, g.yaw]) });
  const seen = new Set<string>(), count: Record<string, number> = {}, said: string[] = []; let ev: string[] = [], over = 0, kills = 0, dogs = 0, i = 0;
  const plays: { at: number; f: () => void }[] = []; let noise = 0, cur = '', spoke = 0;
  const radio = new Radio({ voice: true, volume: 1, voiceVolume: 1 } as any) as any;
  if (!c.text) {
    radio.audio = { playVoice: (b: any, _v: number, f: () => void) => { const q = { at: sim.time + b.duration, f }; plays.push(q); return { stop() { const k = plays.indexOf(q); if (k >= 0) plays.splice(k, 1); }, setPaused() {}, setRate() {} }; }, radioStatic: () => { noise++; return { stop() {}, setPaused() {} }; } };
    for (const id of Object.keys(ALL_LINES)) { const l = ALL_LINES[id], ps = splitLine(l.en, l.zh); ps.forEach((_, k) => { const f = voiceFile(l.w, id, k, ps.length), d = fakeLen(f); if (d) radio.recorded.set(f, { duration: d }); }); }
  }
  for (; i < c.sec * 60 && over < 900; i++) {
    const s = i / 60; let act: any = undefined;
    if (!c.auto) { pl.input.pitch = 0; pl.input.roll = 0; pl.input.throttle = 0.7; pl.cmdFire = pl.weapons.hasLock() && i % 90 === 0; pl.cmdGun = s % 6 > 3; pl.cmdFlare = pl.incoming.length > 0 && i % 45 === 0; }
    if (c.cut && i === c.cut * 60) act = { cut: sim.story.debugCerbCut() };
    if (c.kill && i % (c.kill * 60) === c.kill * 60 - 1 && !sim.cine) {      // 打掉一架：Tyrant 留到最後
      const live = sim.enemies.filter((e: any) => e.active).sort((a: any, b: any) => (a.pilot === 'TYRANT' ? 1 : 0) - (b.pilot === 'TYRANT' ? 1 : 0));
      if (live.length) {
        const by = [pl, ...sim.wingmen.filter((x: any) => x.active)]; const k = by[kills % by.length], v = live[0]; kills++;
        act = { ...act, hit: [sim.aircraft.indexOf(v), v.maxHp * 0.35, sim.aircraft.indexOf(k), kills % 3 ? 1e6 : 0] };
        sim.damage(v, act.hit[1], k, 'MSL'); if (act.hit[3]) sim.damage(v, act.hit[3], k, 'MSL');
      }
    }
    if (c.late && i % 1200 === 600 && sim.ground[3 + Math.floor(i / 1200)]) {      // 打掉一座島上防空（算玩家的分數）
      const k = 3 + Math.floor(i / 1200); act = { ...act, gnd: k }; sim.damage(sim.ground[k], 1e6, pl, 'MSL');
    }
    const ty = sim.enemies.find((e: any) => e.active && e.pilot === 'TYRANT');
    if (c.dog && ty && !sim.cine && i % 720 === 0) {
      const back = dogs++ % 2 ? 1 : -1, f = ty.state.fwd, hd = Math.atan2(f.x, -f.z) * 180 / Math.PI;
      act = { ...act, put: [ty.pos.x - f.x * 800 * back, Math.max(1500, ty.pos.y), ty.pos.z - f.z * 800 * back, hd] };
      pl.state.pos.set(act.put[0], act.put[1], act.put[2]); pl.state.setHeading(act.put[3]); pl.state.vel.copy(pl.state.fwd).multiplyScalar(pl.state.speed);
    }
    if (c.dog && ty && i % 720 > 360) { pl.input.pitch = 1; pl.input.highG = true; } else if (!c.auto) pl.input.highG = false;
    sim.step(1 / 60);
    for (let k = 0; k < plays.length; k++) if (sim.time >= plays[k].at) { const f = plays[k].f; plays.splice(k--, 1); f(); }
    for (let k = 0; k < sim.events.length; k++) {
      const e = sim.events[k]; count[e.type] = (count[e.type] || 0) + 1;
      if (e.type === 'scene') said.push(...e.ids);
      ev.push([e.type, name(e.target ?? e.victim ?? e.ac ?? e.aircraft ?? e.owner), e.type === 'result' ? e.result : e.reason ?? e.cause ?? '', (e.amount ?? e.size ?? 0).toFixed(6),
        e.type === 'music' ? e.cue : e.type === 'objective' ? e.en + '|' + e.zh : e.type === 'wave' ? [e.wave, e.count, e.dir, name(e.lead), !!e.first, !!e.last].join(',') : e.type === 'scene'
          ? [e.ids.join('+'), e.pr ?? '', Object.entries(e.names || {}).sort().map((x) => x.join('=')).join('+'), (e.delay || 0).toFixed(3), !!e.force, !!e.clear, !!e.cut, e.mute || '', !!e.glitch, e.ok ? !!e.ok() : '-', !!e.done].join(',') : ''].join('/'));
      radio.onEvent(e, sim);
    }
    sim.events.length = 0; radio.update(1 / 60, sim);
    const q = radio.current, now = q ? [q.who, q.name, q.en, q.zh, q.until.toFixed(6), !!q.glitch, q.glitchLv, radio.storySpeaking, noise].join('/') : '-', say = now !== cur ? now : undefined; if (say && q) spoke++; cur = now;
    const cue = i % 6 ? undefined : (radio.portraitCue?.who ?? '') + (radio.idle ? '閒' : '');
    for (const a of sim.aircraft) if (a.ai && a.active && a.ai.note) seen.add(a.ai.note);
    if (sim.result) over++;
    w({
      act, say, cue, ev: ev.length ? ev : undefined,
      n: i % 6 ? undefined : [sim.wave, sim.score, sim.missiles.length, sim.bullets.length, sim.flares.length, sim.story.music, sim.missiles.reduce((q: number, m: any) => q + m.pos.x + m.pos.y + m.pos.z, 0)],
      cine: i % 6 || !sim.cine ? undefined : [sim.cine.name, sim.cine.title, sim.cine.logo, sim.cine.target.map(name).join('+'), sim.cine.sub.join('|')],
      a: i % 6 ? undefined : sim.aircraft.map((a: any) => [a.pos.x, a.pos.y, a.pos.z, a.state.speed, a.hp, a.maxHp, a.cloakT, a.cineFx, a.input.pitch, a.input.roll, a.input.throttle, name(a.target), a.ai ? a.ai.state : '', a.ai ? a.ai.note : '']),
      g: i % 30 ? undefined : sim.ground.map((g: any) => [g.pos.x, g.pos.z, g.hp, g.yaw, g.pitch, g.gunCd, g.samCd, g.burst, name(g.target)]),
    });
    ev = [];
  }
  w({ rec: recDigest(sim.rec) });
  console.log(`${c.name}：${i} 步，結果 ${sim.result ?? '還沒分勝負'}（${sim.resultReason}），第 ${sim.wave} 波，擊落敵機 ${sim.enemies.filter((e: any) => !e.alive).length}／${sim.enemies.length}，地面 ${sim.ground.filter((e: any) => !e.alive).length}／${sim.ground.length}，配樂 ${sim.story.music}`);
  console.log('  事件 ' + Object.entries(count).map(([k, v]) => k + ' ' + v).join('、'));
  console.log(`  無線電講了 ${spoke} 段`);
  console.log('  台詞 ' + said.join(' '));
  console.log('  飛法 ' + [...seen].sort().join('、'));
}
fs.closeSync(fd);
