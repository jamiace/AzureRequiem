// 第 43.28 版：飛彈命中率表（控制變因）：把玩家放到目標周圍隨機的距離／方位（機鼻對準目標），發射一枚飛彈，模擬到結果。
//   目標是第一關的敵機，由它自己的 AI 飛（會閃飛彈、放熱焰彈）。用法：node dist/r_pk-test.cjs [發數] [兵裝 MSL|QAAM]
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { WEAPONS } from '../src/data/weapons';
import { Missile } from '../src/combat/WeaponSystem';
const N = Number(process.argv[2] || 300), WID = process.argv[3] || 'MSL';
let seed = 5151; Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const def = { ...(WEAPONS as any)[WID], damage: 0 };
const out: any[] = [];
let sim: Sim | null = null;
const _v = new THREE.Vector3();
const fresh = () => {
  const r = defaultRoster(); const s = new Sim(r); s.godMode = true;
  for (const a of s.allies) if (!a.isPlayer) { a.alive = false; (a as any).active = false; }
  for (let i = 0; i < 60 * 45 && !s.enemies.some((e) => e.active); i++) { s.step(1 / 60); s.events.length = 0; }
  return s;
};
for (let n = 0; n < N; n++) {
  if (!sim || !sim.enemies.some((e) => e.active) || sim.result) sim = fresh();
  const pl = sim.player, tg = sim.enemies.find((e) => e.active)!;
  for (let i = 0; i < 60 * (2 + Math.random() * 4); i++) { sim.step(1 / 60); sim.events.length = 0; }      // 讓目標的機動狀態隨機
  if (!tg.active) continue;
  const R = 800 + Math.random() * 3600, AA = Math.random() * Math.PI, side = Math.random() < 0.5 ? -1 : 1;
  // 目標座標：fwd、right、up；AA = 目標機尾方向到玩家方向的夾角（0 = 玩家在正後方）
  const f = tg.state.fwd.clone(), up = new THREE.Vector3(0, 1, 0), right = new THREE.Vector3().crossVectors(f, up).normalize();
  const dir = f.clone().multiplyScalar(-Math.cos(AA)).addScaledVector(right, side * Math.sin(AA)).normalize();      // 目標 → 玩家
  const ppos = tg.pos.clone().addScaledVector(dir, R); ppos.y = Math.max(ppos.y, 1500);
  const to0 = _v.subVectors(tg.pos, ppos).normalize().clone();
  const OFF = Number(process.env.OFF || 0) * Math.random() * Math.PI / 180;
  const ax = new THREE.Vector3().crossVectors(to0, new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)).normalize();
  const to = to0.clone().applyAxisAngle(ax, OFF);
  const head = (Math.atan2(to.x, -to.z) / (Math.PI / 180) + 360) % 360;
  sim.place(pl, ppos.x, ppos.y, ppos.z, head);
  pl.state.quat.setFromUnitVectors(new THREE.Vector3(0, 0, -1), to); pl.state.fwd.copy(to); pl.state.speed = 300; pl.state.vel.copy(to).multiplyScalar(300); pl.prevVel.copy(pl.state.vel);
  if (pl.ai) pl.ai = null;
  const G = Math.abs(tg.state.g), closure = _v.subVectors(pl.state.vel, tg.vel).dot(to);
  const m = new Missile(def, pl, tg, pl.pos.clone(), sim);
  sim.missiles.push(m); sim.emit({ type: 'launch', owner: pl, missile: m, weapon: def });
  for (let i = 0; i < 60 * 20 && m.outcome === 'flying'; i++) { sim.step(1 / 60); sim.events.length = 0; }
  // 真實的 AA（目標實際航向）
  _v.subVectors(tg.pos, ppos).normalize();
  out.push([Math.round(R), Math.round(AA * 57.3), +G.toFixed(1), Math.round(closure), m.outcome, Math.round(OFF * 57.3)]);
}
(eval('require')('fs')).writeFileSync(`/tmp/pk_${WID}.json`, JSON.stringify(out));
const rate = (c: (x: any) => boolean) => { const s = out.filter(c); const h = s.filter((x) => x[4] === 'hit').length; return `${s.length ? Math.round(h / s.length * 100) : '-'}% (${s.length})`; };
console.log(WID, 'all', rate(() => true));
for (const [lo, hi] of [[800, 1500], [1500, 2200], [2200, 2900], [2900, 3600], [3600, 4400]]) {
  const row = [[0, 45], [45, 90], [90, 135], [135, 181]].map(([a, b]) => rate((x) => x[0] >= lo && x[0] < hi && x[1] >= a && x[1] < b));
  console.log(`R ${lo}-${hi}`.padEnd(14), row.join('  '));
}
