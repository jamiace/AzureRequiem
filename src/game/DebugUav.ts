import * as THREE from 'three';
import type { Sim } from './Sim';
import { Aircraft } from './Aircraft';
import { AIController } from '../ai/AIController';
import { WEAPONS } from '../data/weapons';
import { newEnemyUnit } from '../data/roster';
import { UAV_DEF } from '../data/stingray';
import { terrainHeight } from '../world/terrain';

/**
 * 第 44.18 版（使用者指定）：測試武器用的 UAV（除錯面板）。
 *   在玩家前方 3,000 ft 生成 8 架，固定在那一帶半徑 1,500 ft 內亂飛（每架各自挑區域內的隨機點飛過去，到了再換一點）。
 *   【提案】不攻擊（只飛、會閃飛彈），不算任務的擊墜目標；玩家、空拍機的武器都打得到。
 *   可以一起自爆：一般（SAAM 等級的爆炸，100 ft 內的我方飛機受傷）或 MPBM（半徑 600 ft 的爆炸）。
 */
const FT = 0.3048, AREA_R = 1500 * FT, AHEAD = 3000 * FT;
type TestUav = { ac: Aircraft; pt: THREE.Vector3; pickAt: number };
const list: TestUav[] = [];
let center: THREE.Vector3 | null = null;
let simRef: Sim | null = null;
const _v = new THREE.Vector3();

function pickPoint(u: TestUav, sim: Sim) {
  const c = center!, a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * AREA_R * 0.85;
  u.pt.set(c.x + Math.cos(a) * r, c.y + (Math.random() - 0.5) * 160, c.z + Math.sin(a) * r);
  u.pickAt = sim.time + 5 + Math.random() * 4;
  if (u.ac.ai) u.ac.ai.guard = u.pt;
}

/** 生成 8 架（前一次的還活著就一起留著）。回傳生成的數量 */
export function spawnTestUavs(sim: Sim, n = 8): number {
  if (sim !== simRef) list.length = 0;
  const pl = sim.player; if (!pl) return 0;
  simRef = sim;
  const fwd = _v.copy(pl.state.fwd).setY(0); if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1); fwd.normalize();
  const floor = Math.max(0, terrainHeight(pl.pos.x + fwd.x * AHEAD, pl.pos.z + fwd.z * AHEAD)) + 300;
  center = new THREE.Vector3(pl.pos.x + fwd.x * AHEAD, Math.max(floor, pl.pos.y), pl.pos.z + fwd.z * AHEAD);
  const head = (Math.atan2(fwd.x, -fwd.z) * 180 / Math.PI + 360) % 360;
  for (let i = 0; i < n; i++) {
    const lo = { ...newEnemyUnit(), slot: 'testuav_' + i, callsign: 'UAV', std: 'MSL', sp1: null, sp2: null, aiStyle: 'aggressive', tgt: false, difficulty: 2 as any };
    const ac = new Aircraft(UAV_DEF, 'enemy', lo);
    ac.wave = 999; ac.tgt = false;
    ac.ai = new AIController(ac, sim, i);
    const a = (i / n) * Math.PI * 2, r = AREA_R * 0.5;
    sim.place(ac, center.x + Math.cos(a) * r, center.y + (i % 3 - 1) * 40, center.z + Math.sin(a) * r, head + i * (360 / n));
    ac.state.speed = UAV_DEF.cruiseSpeed;
    ac.state.vel.copy(ac.state.fwd).multiplyScalar(ac.state.speed);
    ac.spawned = true;
    sim.aircraft.push(ac);
    sim.emit({ type: 'spawn', aircraft: ac } as any);
    const u: TestUav = { ac, pt: new THREE.Vector3(), pickAt: 0 };
    pickPoint(u, sim); list.push(u);
  }
  return n;
}

/** 每幀：到了目標點附近、或時間到了，就在區域內換一個點；不開火 */
export function updateTestUavs(sim: Sim) {
  if (sim !== simRef) { list.length = 0; center = null; simRef = null; return; }      // 換了關卡或重新開始
  for (let i = list.length - 1; i >= 0; i--) {
    const u = list[i], ac = u.ac;
    if (!ac.alive) { list.splice(i, 1); continue; }
    if (sim.time >= u.pickAt || ac.pos.distanceTo(u.pt) < 120) pickPoint(u, sim);
    ac.target = null;
  }
}

export function testUavCount() { return list.filter((u) => u.ac.alive).length; }

/** 全部自爆：mode = 'normal'（SAAM 等級）或 'mpbm'（MPBM 的爆炸） */
export function detonateTestUavs(sim: Sim, mode: 'normal' | 'mpbm') {
  const S = WEAPONS.SAAM, MP = WEAPONS.MPBM;
  for (const u of list) {
    const ac = u.ac; if (!ac.alive) continue;
    if (mode === 'mpbm') {
      const R = MP.burstRadius || 182.88, bd = [MP.damage, MP.burstDmg ? MP.burstDmg[1] : MP.damage * 0.4];
      sim.emit({ type: 'explosion', pos: ac.pos.clone(), size: 3, missile: true, mpbm: R, owner: ac } as any);
      for (const a of sim.allies) { if (!a.active) continue; const d = Math.max(0, ac.pos.distanceTo(a.pos) - a.radius * 0.5); if (d <= R) sim.damage(a, bd[0] + (bd[1] - bd[0]) * Math.min(1, d / R), ac, 'UAV', 'burst'); }
    } else {
      const pr = S.proxRadius || 30.5;
      sim.emit({ type: 'explosion', pos: ac.pos.clone(), size: 1.15, missile: true } as any);
      for (const a of sim.allies) { if (!a.active) continue; const d = Math.max(0, ac.pos.distanceTo(a.pos) - a.radius * 0.5); if (d <= pr) sim.damage(a, S.damage * 0.5, ac, 'UAV', 'prox'); }
    }
    sim.destroy(ac, null, '自爆');
  }
  list.length = 0;
}
