// 45.58：用搖桿輸入（不直接設定姿態）正常飛過觀音山隧道南北兩管、兩個方向：記錄被反彈幾次、有沒有離開隧道、離路面多高
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { tunnelOnBore, tunnelInside } from '../src/world/tunnel';
import { D03_TUNNELS } from '../src/world/d03Tunnels';
import { DEG } from '../src/core/math';
const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
const sim = new Sim(r);
for (const a of sim.aircraft) if (a !== sim.player) { a.alive = false; (a as any).active = false; }
const pl = sim.player, st = pl.state; sim.godMode = true;
let fails = 0;
const ONLY = process.env.ONLY ? JSON.parse(process.env.ONLY) : null; (globalThis as any).DBG = !!ONLY;
for (const bore of [0, 1]) for (const dir of [1, -1]) for (const hy of [5, 12]) for (const lo of [-9, 0, 9]) for (const spd of [160, 260]) {
  if (ONLY && JSON.stringify([bore, dir, hy, lo, spd]) !== JSON.stringify(ONLY)) continue;
  const T = D03_TUNNELS[bore], P = T.pts, n = P.length / 3, k0 = dir > 0 ? 0 : n - 1;
  const t0 = tunnelOnBore(P[k0 * 3], P[k0 * 3 + 1], bore)!;
  pl.alive = true; (pl as any).active = true; pl.hp = pl.maxHp; pl.invulUntil = 0; (pl as any).tunBore = -1;
  st.pos.set(P[k0 * 3] - t0.dx * dir * 500 - t0.dz * lo, P[k0 * 3 + 2] + hy, P[k0 * 3 + 1] - t0.dz * dir * 500 + t0.dx * lo); sim.step(1e-4);
  st.setHeading((Math.atan2(t0.dx * dir, -t0.dz * dir) / DEG + 360) % 360, 0); st.vel.copy(st.fwd).multiplyScalar(spd); st.speed = spd;
  let bounces = 0, phantom = 0, inside = 0, maxAbove = -99, minAbove = 99, left = false, passed = false;
  for (let t = 0; t < 120; t += 1 / 60) {
    const tt = tunnelOnBore(st.pos.x, st.pos.z, bore)!;
    // 搖桿：沿著隧道中心線（往目標橫向位置修正）、保持離路面 hy
    const fx = tt.dx * dir, fz = tt.dz * dir, nx = -tt.dz, nz = tt.dx;
    const lv = (st.vel.x * nx + st.vel.z * nz) / Math.max(1, Math.hypot(st.vel.x, st.vel.z)), cor = (tt.lat - lo) * 0.006 + lv * 0.9;
    const wantX = fx - nx * cor, wantZ = fz - nz * cor;
    const hv = Math.hypot(st.vel.x, st.vel.z) || 1, cr = (st.vel.x * wantZ - st.vel.z * wantX) / hv;      // 要往右轉為負？
    const err = Math.atan2((st.vel.x * wantZ - st.vel.z * wantX), st.vel.x * wantX + st.vel.z * wantZ);      // 正 = 要往右
    const wantBank = Math.max(-80 * DEG, Math.min(80 * DEG, err * 8));
    const vy = st.vel.y, dy = tt.deck + hy - st.pos.y;
    const inp: any = { ...pl.input, throttle: 0.55, brake: 0, highG: false, autoLevel: false, psm: false };
    inp.roll = Math.max(-1, Math.min(1, (wantBank - st.bank) * 2.5 - st.rollRate * 0.3));
    inp.pitch = Math.max(-1, Math.min(1, (dy * 0.06 - vy * 0.05) / Math.max(0.2, Math.cos(st.bank)) + (1 / Math.max(0.2, Math.cos(st.bank)) - 1) * 0.35));
    inp.yaw = Math.max(-1, Math.min(1, err * 3));
    pl.input = inp;
    if (st.speed < spd * 0.95) inp.throttle = 0.9; else if (st.speed > spd * 1.05) inp.throttle = 0.2;
    const iv = pl.invulUntil, py0 = st.pos.clone(); sim.step(1 / 60); sim.events.length = 0;
    if (pl.invulUntil !== iv) { const tq = tunnelOnBore(py0.x, py0.z, bore)!; if (Math.abs(tq.lat) < tq.hw - 4.5 && py0.y > tq.deck + 4 && py0.y < tq.ceil - 6) phantom++; else bounces++; if ((globalThis as any).DBG) { const tb = tunnelOnBore(py0.x, py0.z, bore)!; console.log('BOUNCE before: s', tb.s.toFixed(0), 'lat', tb.lat.toFixed(2), 'y-deck', (py0.y - tb.deck).toFixed(2), 'solid-deck', ((sim as any).solidTop(py0.x, py0.y, py0.z) - tb.deck).toFixed(2), 'ceil', (tb.ceil-tb.deck)); } }
    const t2 = tunnelOnBore(st.pos.x, st.pos.z, bore)!;
    if ((globalThis as any).DBG && Math.round(t * 60) % 30 === 0) console.log(t.toFixed(1), 's', t2.s.toFixed(0), 'out', t2.out.toFixed(0), 'lat', t2.lat.toFixed(1), 'y-deck', (st.pos.y - t2.deck).toFixed(1), 'pitch', (st.pitchAngle/DEG).toFixed(1), 'bank', (st.bank/DEG).toFixed(0), 'spd', st.speed.toFixed(0), 'in', inp.pitch.toFixed(2));
    if (t2.out === 0) {
      inside++;
      const a = st.pos.y - t2.deck; maxAbove = Math.max(maxAbove, a); minAbove = Math.min(minAbove, a);
      if (!tunnelInside(st.pos.x, st.pos.y, st.pos.z, true, 1)) left = true;
    } else if (inside > 10) { passed = true; break; }
  }
  const bad = phantom > 0 || left || !passed;
  if (bad) fails++;
  console.log(`${bad ? 'FAIL' : 'ok  '} 第${bore + 1}管 ${dir > 0 ? '西→東' : '東→西'} 速度${spd} 目標離路面${hy} 橫向${lo}: 誤撞 ${phantom} 次、真的擦牆 ${bounces} 次、${left ? '離開斷面' : '都在斷面內'}、${passed ? '穿出另一端' : '沒穿出'}、離路面 ${minAbove.toFixed(1)}～${maxAbove.toFixed(1)} m`);
}
console.log('fails', fails); process.exit(0);
