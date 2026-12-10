// 劇情導演測試（Node）：波次進場距離與時機、配樂順序、Tyrant 減傷、台詞只在條件成立時送出
declare const process: any;
import { Sim } from '../src/game/Sim';
import { defaultRoster, sanitizeRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import linesJson from '../data/radio-lines.json';
import { MissionStore, EDITED_LINES } from '../src/game/MissionScript';
import { ALL_LINES } from '../src/game/Radio';

const DT = 1 / 60, FT = 0.3048;
let failed = 0;
const check = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`); if (!ok) failed++; };
const LINES = linesJson as any;

function run(label: string, opt: { mod?: (r: any) => void; hook?: (sim: Sim) => boolean | void; maxT?: number; quiet?: boolean } = {}) {
  let roster = defaultRoster();
  if (opt.mod) { opt.mod(roster); roster = sanitizeRoster(roster); }
  const sim = new Sim(roster);
  sim.player.ai = new AIController(sim.player, sim, 0);
  sim.godMode = true;                       // 讓整場跑完，檢查完整的節拍順序
  const music: [number, number][] = [], scenes: [number, string][] = [], spawns: { t: number; wave: number; dist: number; alt: number[]; x: number; z: number; west: boolean }[] = [], obj: string[] = [];
  let unknown: string[] = [];
  const cerbAtMusic4: number[] = [];
  while (!sim.result && sim.time < (opt.maxT || 1500)) {
    if (opt.hook && opt.hook(sim)) break;
    sim.step(DT);
    for (const e of sim.events) {
      if (e.type === 'music') { music.push([Math.round(sim.time), e.cue]); if (e.cue === 4) cerbAtMusic4.push(sim.story.cerberusAlive()); }
      if (e.type === 'scene') { for (const id of e.ids) { scenes.push([Math.round(sim.time), id]); if (!LINES[id]) unknown.push(id); } }
      if (e.type === 'objective') obj.push(e.en);
      if (e.type === 'wave') { const list = sim.enemies.filter((x) => x.wave === e.wave); spawns.push({ t: sim.time, wave: e.wave, dist: Math.min(...list.map((x) => x.pos.distanceTo(sim.player.pos))) / FT, alt: list.map((x) => Math.round(x.pos.y / FT)), x: list.reduce((a, x) => a + x.pos.x, 0) / list.length, z: list.reduce((a, x) => a + x.pos.z, 0) / list.length, west: list.every((x) => x.state.fwd.x < -0.9) }); }
    }
    sim.events.length = 0;
  }
  // 結果事件後再跑一步，收結尾的台詞與 music_5
  for (const e of sim.events) { if (e.type === 'music') music.push([Math.round(sim.time), e.cue]); if (e.type === 'scene') for (const id of e.ids) scenes.push([Math.round(sim.time), id]); }
  if (!opt.quiet) {
    console.log(`\n=== ${label}：${sim.result || 'timeout'} t=${sim.time.toFixed(0)}s`);
    console.log('  進場', spawns.map((s) => `W${s.wave}@${s.t.toFixed(0)}s ${Math.round(s.dist)}ft alt[${s.alt.join(',')}]`).join(' ｜ '));
    console.log('  配樂', music.map((m) => `${m[0]}s→${m[1]}`).join('  '));
    console.log('  台詞', scenes.map((s) => `${s[0]}:${s[1]}`).join(' '));
  }
  return { sim, music, scenes, spawns, obj, unknown, cerbAtMusic4 };
}

// ---- 1. 一般流程
{
  const r = run('一般流程');
  // 第 41 版：固定進場點（戰場半寬 50 km）：第一波中央偏東、第二波更靠東、第三波東側邊緣，全部朝西；我方從西側邊緣中央進場
  const H = 50000, at = (i: number, k: number) => !!r.spawns[i] && Math.abs(r.spawns[i].x - H * k) < 1500 && Math.abs(r.spawns[i].z) < 1500 && r.spawns[i].west;
  check('第一波在 30 秒進場：中央偏東、朝西', Math.abs(r.spawns[0].t - 30) < 0.1 && at(0, 0.25), `x=${(r.spawns[0].x / 1000).toFixed(1)} km`);
  check('三波各只生成一次', r.spawns.length === 3 && r.sim.enemies.length === 12, `${r.spawns.length} 波 ${r.sim.enemies.length} 架`);
  if (r.spawns[1]) check('第二波：更靠東、朝西，Su-35 在 10,000～11,000 ft', at(1, 0.6) && r.spawns[1].alt.filter((a) => a >= 10000 && a <= 11200).length === 2, `x=${(r.spawns[1].x / 1000).toFixed(1)} km`);
  if (r.spawns[2]) check('Cerberus：東側邊緣、朝西，15,000～17,000 ft', at(2, 0.95) && r.spawns[2].alt.every((a) => a >= 15000 && a <= 17000), `x=${(r.spawns[2].x / 1000).toFixed(1)} km [${r.spawns[2].alt}]`);
  check('沒有任何一波出現在玩家附近', r.spawns.every((s) => s.dist > 40000), r.spawns.map((s) => Math.round(s.dist)).join(' / '));
  const cues = r.music.map((m) => m[1]);
  check('配樂順序 1→2→3→4（勝利時接 5），不倒帶、不跳號', '12345'.startsWith(cues.join('')) && cues.length >= (r.sim.result ? 5 : 3), cues.join('→'));
  check('music_4 只在三名隊員全滅、只剩 Tyrant 時切入', r.cerbAtMusic4.length <= 1 && r.cerbAtMusic4.every((n) => n === 1), String(r.cerbAtMusic4));
  check('所有劇情台詞編號都存在', r.unknown.length === 0, r.unknown.join(','));
  check('任務目標先後出現', r.obj.join('|') === 'INTERCEPT HOSTILE AIRCRAFT|DEFEAT CERBERUS SQUADRON', r.obj.join('|'));
  const ids = r.scenes.map((s) => s[1]);
  check('開場與各波核心台詞都有送出', ['SCN-0001', 'SCN-0101', 'SCN-0103', 'SCN-0107', 'SCN-0201', 'SCN-0207', 'SCN-0301', 'SCN-0303', 'SCN-0304'].every((x) => ids.includes(x)), ['SCN-0001', 'SCN-0101', 'SCN-0103', 'SCN-0107', 'SCN-0201', 'SCN-0207', 'SCN-0301', 'SCN-0303', 'SCN-0304'].filter((x) => !ids.includes(x)).join(','));
  check('勝利時有結尾台詞', r.sim.result !== 'victory' || ids.includes('SCN-0605') || ids.includes('SCN-0613'));
}
// ---- 2. Tyrant 減傷
{
  const r = run('減傷', { maxT: 400, quiet: true, hook: (sim) => { if (sim.wave >= 3) return true; if (sim.time > 31) for (const e of sim.enemies) if (e.active) sim.destroy(e, sim.player, 'TEST'); } });
  const sim = r.sim, ty = sim.enemies.find((e) => e.pilot === 'TYRANT');
  if (!ty || !ty.alive) check('Tyrant 進場', false);
  else {
    const g0 = ty.ai!.grp;
    check('Tyrant 壓抑中：攻擊積極度 0.2、命中率 0.5', Math.abs(g0.aggression - 0.2) < 1e-6 && Math.abs(g0.accuracy - 0.5) < 1e-6, `${g0.aggression} / ${g0.accuracy}`);
    let hp = ty.hp; sim.damage(ty, 40, sim.player, 'MSL'); const d4 = hp - ty.hp;
    for (const e of sim.enemies.filter((x) => x.wave === 3 && x !== ty).slice(0, 2)) sim.destroy(e, sim.player, 'TEST');
    hp = ty.hp; sim.damage(ty, 40, sim.player, 'GUN'); const d2 = hp - ty.hp;
    check('剩兩架時還不切 music_4、Tyrant 還沒解放', sim.story.music === 3 && !sim.story.released, `music_${sim.story.music}`);
    const frac = ty.hp / ty.maxHp;
    for (const e of sim.enemies.filter((x) => x.wave === 3 && x !== ty && x.alive)) sim.destroy(e, sim.player, 'TEST');
    hp = ty.hp; sim.damage(ty, 40, sim.player, 'MSL'); const d1 = hp - ty.hp;
    check('Tyrant 有隊員時傷害 ×0.1（4 架、2 架都是）、獨活時 ×1', Math.abs(d4 - 4) < 0.01 && Math.abs(d2 - 4) < 0.01 && Math.abs(d1 - 40) < 0.01, `${d4} / ${d2} / ${d1}`);
    const ev = sim.events.filter((e) => e.type === 'music').map((e) => e.cue);
    check('三名隊員全滅才切 music_4（一次）', ev.filter((c) => c === 4).length === 1 && sim.story.music === 4, ev.join(','));
    const g1 = ty.ai!.grp;
    check('Tyrant 解放：耐久 300%、攻擊 0.85、命中 0.5、閃躲 500%', sim.story.released && Math.abs(ty.maxHp - ty.def.maxHP * 3) < 0.01 && Math.abs((hp) / ty.maxHp - frac) < 0.01 && g1.aggression === 0.85 && g1.accuracy === 0.5 && g1.evasion === 5, `maxHp ${ty.maxHp} / ${g1.aggression} / ${g1.accuracy} / ${g1.evasion}`);
  }
}
// ---- 3. 同一幀 3→1
{
  const r = run('同幀 3→1', { maxT: 400, quiet: true, hook: (sim) => { if (sim.wave >= 3) return true; if (sim.time > 31) for (const e of sim.enemies) if (e.active) sim.destroy(e, sim.player, 'TEST'); } });
  const sim = r.sim, ty = sim.enemies.find((e) => e.pilot === 'TYRANT')!;
  const esc = sim.enemies.filter((x) => x.wave === 3 && x !== ty);
  sim.destroy(esc[0], sim.player, 'TEST'); sim.events.length = 0;
  sim.destroy(esc[1], sim.player, 'TEST'); sim.destroy(esc[2], sim.player, 'TEST');
  check('同一幀由 3 架變 1 架也會切 music_4（只一次）', sim.events.filter((e) => e.type === 'music' && e.cue === 4).length === 1);
  check('最後護衛被擊墜：AWACS 通報只剩 Tyrant', sim.events.some((e) => e.type === 'scene' && e.ids.includes('SCN-0501')));
}
// ---- 4. Tyrant 先死，Su-47 還在：不結束、不播 music_5、不切 music_4
{
  const r = run('Tyrant 先死', { maxT: 400, quiet: true, hook: (sim) => { if (sim.wave >= 3) return true; if (sim.time > 31) for (const e of sim.enemies) if (e.active) sim.destroy(e, sim.player, 'TEST'); } });
  const sim = r.sim, ty = sim.enemies.find((e) => e.pilot === 'TYRANT')!;
  sim.events.length = 0; sim.destroy(ty, sim.player, 'TEST'); sim.step(DT);
  check('Tyrant 先被擊墜：任務未結束、配樂維持 music_3', !sim.result && sim.story.music === 3, `music_${sim.story.music}`);
  check('Tyrant 先被擊墜：沒有隊員與 AWACS 的反應台詞', !sim.events.some((e) => e.type === 'scene' && (e.ids.includes('SCN-0603') || e.ids.includes('SCN-0602'))));
  for (const e of sim.enemies) if (e.alive) sim.destroy(e, sim.player, 'TEST');
  sim.step(DT);
  check('殘敵清空才勝利並切 music_5', sim.result === 'victory' && sim.story.music === 5);
}
// ---- 5. 關閉劇情模式：沿用舊的波次規則
{
  const r = run('自由對戰', { mod: (x) => { x.settings.story = false; }, maxT: 200, quiet: true });
  check('關閉劇情模式：第一波 10 秒進場、沒有劇情台詞', Math.abs(r.spawns[0].t - 10) < 0.1 && r.scenes.length === 0, `${r.spawns[0] && r.spawns[0].t.toFixed(1)}s`);
}
// ---- 6. 多跑幾場看節奏
for (let i = 0; i < 3; i++) run(`節奏 #${i + 1}`);
// ---- 6. 任務腳本（第 41.4 版）
{
  const r = run('第一首音樂', { maxT: 15, quiet: true });
  check('第一首音樂在開場 10 秒才開始', r.music.length > 0 && r.music[0][1] === 1 && Math.abs(r.music[0][0] - 10) <= 1, r.music.map((m) => `${m[0]}s→${m[1]}`).join(' '));
  MissionStore.save({ music: { start: { cue: 1, delay: 3 } }, waves: { firstAt: 12, list: { '1': { onSpawn: { lines: ['MY-LINE'] } } } }, lines: { 'MY-LINE': { w: 'AW', en: 'Test line.', zh: '測試台詞。' } } });
  const r2 = run('腳本覆寫', { maxT: 16, quiet: true });
  check('匯入的腳本會生效（音樂 3 秒、第一波 12 秒、自訂台詞）', r2.music.length > 0 && r2.music[0][0] <= 4 && r2.spawns.length > 0 && Math.abs(r2.spawns[0].t - 12) < 0.1 && r2.scenes.some((x) => x[1] === 'MY-LINE'),
    `音樂 ${r2.music.map((m) => m[0] + 's').join(',')} 第一波 ${r2.spawns[0] ? r2.spawns[0].t.toFixed(1) : '-'}s`);
  MissionStore.reset();
  const r3 = run('還原', { maxT: 35, quiet: true });
  check('還原預設腳本後回到 30 秒進場', r3.spawns.length > 0 && Math.abs(r3.spawns[0].t - 30) < 0.1);
  // 第 41.5 版：完整腳本——每句台詞的內容寫在腳本裡；改內容就生效，改過的句子改用語音合成
  const def = MissionStore.defaults();
  const tl0 = def.timeline[0].lines[0];
  check('預設腳本的台詞帶有完整內容（說話者、英文、中文）', typeof tl0 === 'object' && tl0.id === 'SCN-0001' && tl0.w === 'AW' && typeof tl0.en === 'string' && typeof tl0.zh === 'string', JSON.stringify(tl0).slice(0, 80));
  const ids = new Set<string>();
  const walk = (v: any) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (typeof v.id === 'string' && typeof v.en === 'string') ids.add(v.id); Object.values(v).forEach(walk); } };
  walk(def);
  check('預設腳本收錄了全部台詞', Object.keys(ALL_LINES).every((k) => ids.has(k)), `${ids.size} / ${Object.keys(ALL_LINES).length}`);
  const tl = JSON.parse(JSON.stringify(def.timeline)); tl[0].lines[0].en = 'Joker Flight, this is a test.'; tl[0].lines[0].zh = '測試。';
  MissionStore.save({ timeline: tl, chatter: { kill: { enabled: false } } });
  check('改腳本裡的台詞內容會生效、改用語音合成', ALL_LINES['SCN-0001'].en === 'Joker Flight, this is a test.' && EDITED_LINES.has('SCN-0001') && !EDITED_LINES.has('SCN-0002'));
  check('chatter 群組可以關掉', MissionStore.get().chatter.kill.enabled === false && Array.isArray(MissionStore.get().chatter.kill.lines));
  MissionStore.reset();
  check('還原後台詞回到原本內容（預設腳本和台詞檔一致，沒有改過的台詞）', ALL_LINES['SCN-0001'].en !== 'Joker Flight, this is a test.' && !EDITED_LINES.has('SCN-0001') && EDITED_LINES.size === 0 && ALL_LINES['TYR-DEAD2'].en === 'Interesting, see you again next time.', [...EDITED_LINES].join());
}
console.log(failed ? `\n${failed} 項失敗` : '\n劇情測試全部通過');
process.exit(failed ? 1 : 0);
