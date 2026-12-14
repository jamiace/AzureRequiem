// 機砲打 ANZU 部件：子彈實際打中的是部件、本體、還是本體的命中判定球
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { GUN } from '../src/data/weapons';
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true;
const s2: any = sim.s2;
s2.debugStage(2);
for (let i = 0; i < 30 * 30 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
console.log('GUN.damage', GUN.damage, 'playerDamageMul', GUN.playerDamageMul, 'playerHitMul', GUN.playerHitMul, 'hull radius', s2.hull.radius.toFixed(1));
const kinds = ['aagun', 'sam', 'ciws', 'engine', 'mainEngine', 'core'];
for (const kind of kinds) {
  const p = s2.parts.find((x: any) => x.part === kind && x.alive);
  if (!p) { console.log(kind, 'none alive'); continue; }
  const hp0 = p.hp, hull0 = s2.hull.hp, cnt: Record<string, number> = {};
  for (let i = 0; i < 60; i++) {      // 2 秒，每幀射 2 發
    s2.samT = 99; s2.gunT = 99;
    // 玩家在部件後上方 450 m、俯角 15°
    const fwd = s2.fwd.clone().setY(0).normalize();
    const from = p.pos.clone().addScaledVector(fwd, -435).add(new THREE.Vector3(0, 116, 0));
    sim.place(sim.player, from.x, from.y, from.z, Math.atan2(fwd.x, -fwd.z) * 180 / Math.PI);
    for (let k = 0; k < 2; k++) {
      const tof = p.pos.distanceTo(from) / GUN.bulletSpeed;
      const vel = s2.fwd.clone().multiplyScalar(s2.speed ?? 277.78);
      const aim = p.pos.clone().addScaledVector(vel, tof);
      const dir = aim.sub(from).normalize();
      sim.bullets.push({ pos: from.clone(), prev: from.clone(), vel: dir.multiplyScalar(GUN.bulletSpeed), age: 0, owner: sim.player, alive: true } as any);
    }
    sim.step(1 / 30);
    for (const e of sim.events as any[]) if (e.type === 'gunHit') { const t = e.target; const key = t === p ? 'TARGET PART' : t.proxyOf ? 'hull proxy' : t.isHull ? 'hull' : (t.part || t.callsign || '?'); cnt[key] = (cnt[key] || 0) + 1; }
    sim.events.length = 0;
  }
  console.log(kind.padEnd(10), 'r', p.radius.toFixed(1), 'hits', JSON.stringify(cnt), 'part dmg', (hp0 - p.hp).toFixed(1), '/', hp0, 'hull dmg', (hull0 - s2.hull.hp).toFixed(1));
}
