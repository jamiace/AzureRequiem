// 45.51：第三關新規則（Node）：①聲音干擾的音量包絡 ②沒鑽隧道任務失敗 ③誤擊友軍三次任務失敗 ④友軍數量
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { M3_TUNNEL } from '../src/game/m3Geo';
const mk = () => { const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = true; r.waves = []; r.settings.story = true; const sim = new Sim(r); sim.godMode = true; return sim; };
let fails = 0; const ok = (c: boolean, msg: string) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const run = (sim: Sim, sec: number, each?: () => void) => { const end = sim.time + sec; while (!sim.result && sim.time < end) { sim.step(1 / 30); sim.events.length = 0; each && each(); } };
// ④ 友軍數量
{ const sim = mk(); const g = sim.ground.filter((u) => u.faction === 'ally');
  console.log('ally ground units', g.length, 'ships', g.filter((u) => u.kind === 'ship').length);
  ok(g.length >= 250, '友軍地面單位 ≥ 250'); }
// ① 聲音干擾
{ const sim = mk(); const m: any = sim.m3; m.debugPhase('city'); run(sim, 1);
  m.cast('audio'); const t0 = sim.time; const seq: string[] = []; let zeros = 0, ones = 0, mids = 0, flips = 0, last = -1;
  run(sim, 13, () => { const e = sim.time - t0, k = m.deaf; if (e < 2.9 && k !== 0) zeros = -999; if (e < 2.9) zeros++;
    if (e > 3 && e < 11) { if (k === 0) ones += 0; const on = k > 0 ? 1 : 0; if (last >= 0 && on !== last) flips++; last = on; if (k > 0 && k < 1) mids++; }
    if (Math.abs(e - Math.round(e)) < 0.02) seq.push(`${e.toFixed(1)}s:${k.toFixed(2)}`); });
  console.log(seq.join(' '));
  ok(zeros > 0, '前 3 秒完全無聲'); ok(flips >= 10, `恢復期間斷斷續續（有聲／無聲切換 ${flips} 次）`); ok(m.deaf === 1, '12 秒後回到正常音量'); }
// ② 45.52 隧道段：Hastur 超出 6,000 ft 或被遮蔽連續 15 秒 → 失敗；跟著鑽 → 不失敗
{ const sim = mk(); const m: any = sim.m3; m.debugPhase('tunnel'); let firstLost = -1;
  run(sim, 200, () => { if (m.phase === 'tunnel') { const e = M3_TUNNEL[M3_TUNNEL.length - 1]; sim.player.state.pos.set(e.x + 1500, e.y + 600, e.z + 1500); if (m.lostT > 0 && firstLost < 0) firstLost = sim.time; } });
  run(sim, 15);
  const t = (globalThis as any).__failT;
  ok(sim.result === 'defeat' && /隧道段跟丟/.test(sim.resultReason || ''), `隧道段一直看不到 Hastur → ${sim.result} ${sim.resultReason}`); }
{ const sim = mk(); const m: any = sim.m3; m.debugPhase('tunnel'); let maxLost = 0, tf = -1;
  run(sim, 120, () => { const h = m.hastur; if (m.phase === 'tunnel') { // 玩家緊跟在 Hastur 後方 600 m（隧道裡沿中心線）
      const T = M3_TUNNEL; let best = 0, bd = 1e9; for (let i = 0; i < T.length; i++) { const d = T[i].distanceTo(h.pos); if (d < bd) { bd = d; best = i; } }
      if (bd < 150 && tf < 0) tf = best; if (tf >= 0) { tf = Math.max(tf, best - 6); const i = Math.max(0, Math.min(T.length - 1, best - 6)); const p = T[i].clone(); p.y += 8; const a = T[Math.min(T.length - 1, i + 1)].clone().sub(T[i]).normalize(); sim.player.state.pos.copy(p); sim.player.state.fwd.copy(a); sim.player.state.vel.copy(a).multiplyScalar(250); if (best >= T.length - 1) { const e = T[T.length - 1].clone().addScaledVector(a, 200); e.y += 30; sim.player.state.pos.copy(e); } }
      else { sim.player.state.pos.copy(h.pos).addScaledVector(h.state.fwd, -500); sim.player.state.pos.y += 30; } maxLost = Math.max(maxLost, m.lostT); } });
  ok(!/隧道/.test(sim.resultReason || '') && ['ambush', 'city', 'down', 'end'].includes(m.phase), `緊跟著鑽過隧道 → 沒失敗（phase ${m.phase}，最長看不到 ${maxLost.toFixed(1)} 秒，result ${sim.result} ${sim.resultReason}）`); }
// ③ 誤擊友軍
{ const sim = mk(); const m: any = sim.m3; m.debugPhase('ys1'); run(sim, 2);
  const u = m.ys.units as any[]; ok(u.length > 16, `首輪 Yellow Sigh 控制 ${u.length} 個單位（45.53 不設上限）`);
  sim.damage(u[0], 1, sim.player, 'GUN'); sim.damage(u[0], 1, sim.player, 'GUN'); run(sim, 0.5); ok(m.ffCount === 1, `同一單位 2 秒內連打只算 1 次（${m.ffCount}）`);
  sim.damage(u[1], 1, sim.player, 'MSL'); run(sim, 3); ok(m.ffCount === 2 && !sim.result, `第 2 次 → ${m.ffCount}，任務繼續`);
  sim.damage(u[0], 1, sim.player, 'GUN'); run(sim, 15); ok(m.ffCount === 3 && sim.result === 'defeat', `第 3 次 → ${sim.result} ${sim.resultReason}`); }
// ③b 一般敵機（Hastur）不算誤擊
{ const sim = mk(); const m: any = sim.m3; m.debugPhase('city'); run(sim, 1); sim.damage(m.hastur, 1, sim.player, 'GUN'); ok(m.ffCount === 0, '打 Hastur 不算誤擊'); }
// ⑤ 45.54：友軍打 Hastur 一律打不中、0 傷害；飛彈前段正常追、最後才失去導引
{ const sim = mk(); const m: any = sim.m3; m.debugPhase('city'); run(sim, 1); const h = m.hastur; h.hp = h.maxHp; (m as any).ys && ((m as any).ysNext = 1e9);
  const hp0 = h.hp; const seen = new Map<any, { lostAt: number; minD: number; owner: any }>(); let shellsNear = 0, ownersAlly = new Set<string>();
  sim.player.state.pos.set(h.pos.x + 9000, 3000, h.pos.z + 9000);
  run(sim, 120, () => { for (const ms of sim.missiles) if (ms.firstTarget === h && ms.owner.faction === 'ally') { let r = seen.get(ms); if (!r) { r = { lostAt: -1, minD: 1e9, owner: ms.owner }; seen.set(ms, r); ownersAlly.add((ms.owner as any).kind || 'air'); }
      const d = ms.pos.distanceTo(h.pos); r.minD = Math.min(r.minD, d); if (r.lostAt < 0 && !ms.target) { r.lostAt = d; (r as any).why = d <= ms.dudR + 50 ? "dud" : ((h as any).cloakT > 0 ? "cloak" : "fov"); } }
    for (const b of sim.bullets) if (b.owner.faction === 'ally' && !b.owner.isPlayer && b.pos.distanceTo(h.pos) < 60) shellsNear++; });
  const arr = [...seen.values()]; const lost = arr.filter((r) => r.lostAt > 0);
  console.log(`友軍飛彈 ${arr.length} 發（${[...ownersAlly].join('/')}），失去導引時距離 ${lost.map((r) => r.lostAt.toFixed(0) + (r as any).why).slice(0, 12).join(',')} m；最近擦過 ${arr.map((r) => r.minD.toFixed(0)).slice(0, 12).join(',')} m；60 m 內飛過的砲彈 ${shellsNear}`);
  ok(arr.length >= 5, `城市戰中友軍有對 Hastur 射飛彈（${arr.length}）`);
  ok(lost.length > 0 && lost.every((r) => r.lostAt < 520), '飛彈都是最後 500 m 內才失去導引（不是一開始就打偏）');
  ok(h.hp === hp0 || h.hp >= hp0 - 1e-6, `Hastur 沒被友軍打掉任何耐久（${hp0} → ${h.hp}）`);
  ok(h.state && (sim.player.stats.mslHits >= 0), 'ok');
  const before = h.hp; sim.damage(h, 10, sim.player, 'GUN'); ok(h.hp < before, '玩家打 Hastur 仍然有傷害'); }
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); if (fails) process.exitCode = 1;
