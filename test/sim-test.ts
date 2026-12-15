// 無畫面模擬測試：驗證飛行物理、AI 與完整交戰循環（Node 執行，不需瀏覽器）
declare const process: any;
import { Sim } from '../src/game/Sim';
import { defaultRoster, sanitizeRoster } from '../src/data/roster';
import { AircraftRegistry } from '../src/data/aircraft';
import { AircraftState, neutralInput, stepFlight, cornerSpeed, vmaxAt } from '../src/flight/FlightPhysics';
import { AIController } from '../src/ai/AIController';
import { toKmh, DEG } from '../src/core/math';
import { aircraftAssetTests, releaseExclusionTests, fpsGateTests } from './aircraft-assets-test';
import { shadowProxyTests } from './shadowproxy-test';
import { riggedModelTests } from './rigged-models-test';
import { burnGroundTests } from './burnground-test';

const DT = 1 / 60;
const OUT: Record<string, number> = {};
const WSTAT = [0, 0];
let failed = 0;
const check = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`); if (!ok) failed++; };

function flightTests() {
  console.log('--- 飛行物理 ---');
  for (const def of AircraftRegistry.all()) {
    const mk = () => { const s = new AircraftState(); s.pos.set(0, 5000, 0); s.setHeading(0); s.vel.copy(s.fwd).multiplyScalar(def.cruiseSpeed); return s; };
    // 1. 放開油門維持巡航
    let s = mk(); const inp = neutralInput();
    for (let i = 0; i < 60 * 20; i++) stepFlight(s, def, inp, DT);
    const cruiseOk = Math.abs(s.speed - def.cruiseSpeed) < 8 && Math.abs(s.pos.y - 5000) < 5;
    // 2. 後燃器極速
    s = mk(); inp.throttle = 1;
    for (let i = 0; i < 60 * 300; i++) stepFlight(s, def, inp, DT);      // 第 45.63 版：真實推力加速較慢，給 300 秒
    const vmax = s.speed, s5000 = s.pos.y;
    // 3. 全拉桿持續轉彎（軍用推力）5 秒：轉過角度與掉速
    s = mk(); inp.throttle = 0.89; inp.roll = 0; inp.pitch = 1;
    for (let i = 0; i < 60 * 5; i++) stepFlight(s, def, inp, DT);
    const turnSpd = s.speed, g = s.g;
    // 4. High-G 3 秒掉速
    s = mk(); inp.throttle = 1; inp.brake = 1; inp.highG = true; inp.pitch = 1;
    for (let i = 0; i < 60 * 3; i++) stepFlight(s, def, inp, DT);
    const hgSpd = s.speed;
    // 5. 空煞到失速，再放開 + 後燃器恢復
    s = mk(); const i2 = neutralInput(); i2.brake = 1; let stalled = false, t = 0;
    for (; t < 60 * 40 && !stalled; t++) { stepFlight(s, def, i2, DT); stalled = s.stalled; }
    i2.brake = 0; i2.throttle = 1; let rec = 0;
    for (; rec < 60 * 30 && s.stalled; rec++) stepFlight(s, def, i2, DT);
    const altLoss = 5000 - s.pos.y;
    console.log(`${def.id.padEnd(8)} cruise ${toKmh(def.cruiseSpeed).toFixed(0)} hold:${cruiseOk ? 'ok' : 'BAD ' + toKmh(s.speed).toFixed(0)}  vmax ${toKmh(vmax).toFixed(0)}/${toKmh(vmaxAt(def, s5000)).toFixed(0)}  corner ${toKmh(cornerSpeed(def)).toFixed(0)}  turn5s→${toKmh(turnSpd).toFixed(0)}km/h ${g.toFixed(1)}G  highG3s→${toKmh(hgSpd).toFixed(0)}  stall@${(t / 60).toFixed(1)}s recover ${(rec / 60).toFixed(1)}s altLoss ${altLoss.toFixed(0)}m`);
    check(`${def.id} 巡航維持`, cruiseOk);
    check(`${def.id} 極速接近定義值`, Math.abs(vmax - vmaxAt(def, s5000)) / vmaxAt(def, s5000) < 0.04);
    check(`${def.id} High-G 明顯耗速`, hgSpd < turnSpd - 20);
    check(`${def.id} 可失速並恢復`, stalled && !s.stalled);
    // 6. PSM
    if (def.supportsPSM) {
      s = mk(); s.vel.copy(s.fwd).multiplyScalar(def.psm!.maxEntrySpeed * 0.9);
      const i3 = neutralInput(); i3.highG = true; i3.throttle = 1; i3.brake = 1; i3.psm = true; i3.pitch = 1;
      let maxAoa = 0, entered = false;
      for (let k = 0; k < 60 * 6; k++) { stepFlight(s, def, i3, DT); i3.psm = false; if (s.psm === 'active') entered = true; maxAoa = Math.max(maxAoa, s.aoa); }
      check(`${def.id} PSM 進入並恢復`, entered && s.psm === 'none' && maxAoa > 30 * DEG, `maxAoA ${(maxAoa / DEG).toFixed(0)}°`);
    }
    if ([s.pos.x, s.speed, s.quat.x].some((v) => !isFinite(v))) check(`${def.id} 無 NaN`, false);
  }
}

function battle(seedInfo: string, mod?: (r: any) => void) {
  let roster = defaultRoster();
  roster.settings.story = false;      // 這個測試量的是 AI 對 AI 的基本節奏；劇情模式（進場延後、Tyrant 減傷）另有 story-test
  if (mod) { mod(roster); roster = sanitizeRoster(roster); }
  const sim = new Sim(roster);
  // 測試用：玩家也交給 AI 駕駛
  sim.player.ai = new AIController(sim.player, sim, 0);
  sim.wingOrder = 'free';
  const fired: Record<string, number> = {}, hits: Record<string, number> = {};
  let crashes = 0, collisions = 0, nan = false, decoys = 0;
  const maxT = 900;
  while (!sim.result && sim.time < maxT) {
    sim.step(DT);
    for (const e of sim.events) {
      if (e.type === 'launch') fired[e.weapon.id] = (fired[e.weapon.id] || 0) + 1;
      if (e.type === 'missileEnd') { const k = e.missile.def.id + ':' + e.missile.outcome; OUT[k] = (OUT[k] || 0) + 1; if (e.missile.outcome === 'hit') hits[e.missile.def.id] = (hits[e.missile.def.id] || 0) + 1; if (e.missile.outcome === 'decoyed') decoys++; }
      if (e.type === 'destroyed') { if (e.cause === '墜毀') crashes++; if (e.cause === '空中相撞') collisions++; }
    }
    sim.events.length = 0;
    for (const a of sim.aircraft) if (a.active && !isFinite(a.pos.x + a.pos.y + a.pos.z + a.state.speed)) nan = true;
  }
  const wf = sim.wingmen.reduce((n, a) => n + a.stats.mslFired, 0), wh = sim.wingmen.reduce((n, a) => n + a.stats.mslHits, 0); WSTAT[0] += wh; WSTAT[1] += wf;
  const ak = sim.allies.reduce((n, a) => n + a.stats.kills, 0), ek = sim.enemies.reduce((n, a) => n + a.stats.kills, 0);
  const gf = sim.aircraft.reduce((n, a) => n + a.stats.gunFired, 0), gh = sim.aircraft.reduce((n, a) => n + a.stats.gunHits, 0);
  const ms = Object.keys(fired).map((k) => `${k} ${hits[k] || 0}/${fired[k]}`).join('  ');
  console.log(`[${seedInfo}] ${sim.result || 'timeout'} t=${sim.time.toFixed(0)}s  我方擊墜 ${ak} 敵方擊墜 ${ek}  存活 我${sim.allies.filter((a) => a.alive).length}/敵${sim.enemies.filter((a) => a.alive).length}  墜毀 ${crashes} 相撞 ${collisions} 誘騙 ${decoys}  機砲 ${gh}/${gf}  飛彈 ${ms}  wave2@${sim.wave2Spawned} 玩家死因 ${sim.player.alive ? '-' : sim.player.cause} 玩家擊墜 ${sim.player.stats.kills}${sim.result ? '' : '  殘存敵機 ' + sim.enemies.filter((a) => a.alive).map((a) => `${a.callsign}${a.ace ? '(ACE)' : ''} ${Math.round(a.pos.y / 0.3048)}ft ${Math.round(a.state.speed * 1.944)}kt 距玩家 ${Math.round(a.pos.distanceTo(sim.player.pos) / 0.3048)}ft ${a.state.stalled ? '失控' : ''}${a.ai ? ' ' + (a.ai as any).state : ''}`).join('、')}`);
  return { sim, nan, crashes, collisions, result: sim.result };
}

aircraftAssetTests(check); releaseExclusionTests(check); fpsGateTests(check);      // 46.70
shadowProxyTests(check);      // 46.87
riggedModelTests(check);      // 46.xx：F-14／F-22／F-35 可動模型（零件、行程、驅動、F-14 襟翼鎖定與機身間隙）
burnGroundTests(check);      // 46.xx：核爆焦土套到所有地面類材質
flightTests();
console.log('--- 完整交戰（AI 對 AI）---');
let nanAny = false, finished = 0, crashes = 0, collisions = 0;
const N = Number(process.env.N || 8);
for (let i = 0; i < N; i++) {
  const r = battle('預設#' + i, (ro: any) => { ro.settings.difficulty = process.env.DIFF || (i >= N - 2 ? 'hard' : 'normal'); });
  nanAny = nanAny || r.nan; if (r.result) finished++; crashes += r.crashes; collisions += r.collisions;
}
battle('三波各 6 架', (r) => { r.waves.push(JSON.parse(JSON.stringify(r.waves[1]))); for (const w of r.waves) { w.units.push({ ...w.units[0], pilot: '', ace: false }, { ...w.units[1], pilot: '', ace: false }); } });
battle('只有一波', (r) => { r.waves = [r.waves[0]]; });
check('無 NaN', !nanAny);
check('多數戰鬥在 15 分鐘內分出勝負', finished >= N - 1, `${finished}/${N}`);
check('AI 很少撞地', crashes <= N, `${crashes} 次`);
check('AI 很少相撞', collisions <= N, `${collisions} 次`);
console.log(`僚機飛彈命中 ${WSTAT[0]}/${WSTAT[1]} = ${(WSTAT[0] / Math.max(1, WSTAT[1])).toFixed(2)}`);
console.log('飛彈結果 ' + Object.keys(OUT).sort().map((k) => k + '=' + OUT[k]).join(' '));
console.log(failed ? `\n${failed} 項失敗` : '\n全部通過');
process.exit(failed ? 1 : 0);
