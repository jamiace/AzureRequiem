import * as THREE from 'three';
import { Aircraft } from './Aircraft';
import { AircraftRegistry, AircraftDefinition } from '../data/aircraft';
import { UnitLoadout } from '../data/roster';
import { gltfInstance } from '../render/GltfModels';
import type { Effects } from '../render/Effects';
import type { Sim } from './Sim';
import { clamp } from '../core/math';
import { ISLANDS, terrainHeight } from '../world/terrain';

/**
 * 第 41.45 版：打靶場。從暫停選單切換過去（戰鬥原地暫停保留），隨時可以切回去繼續打。
 *   第 41.47 版：場地改在 Faial 島南岸外海（有山有海，天氣與雲照常）；5 個大小不同的標靶：地對空飛彈發射車大小、飛機大小、艦艇大小、艦艇的 5 倍、艦艇的 20 倍。
 *   操作與兵裝同空拍機模式（全部兵裝、彈數無限、沒有冷卻），但畫面上是一架 F-14，鏡頭在機後。
 *   標靶被打中：爆炸、往後倒下冒煙，標靶旁邊顯示「命中」；5 秒後重新立起，可以一直打。
 */
const BOARD_R = 3.529, POST = 8.101;      // 模型：靶面半徑 3.53 公尺（面向 +X），中心到支架底部 8.1 公尺
/** 靶場原點：第二座島（Faial）正南方，從島中心往南找到海岸線後再往外 1.5 公里 */
export const RANGE_ORIGIN = (() => {
  const isl = ISLANDS[1]; let z = isl.z, run = 0;
  for (let d = 0; d < isl.r * 3; d += 50) { z = isl.z + d; if (terrainHeight(isl.x, z) <= 0) { if ((run += 50) >= 400) break; } else run = 0; }
  return new THREE.Vector3(isl.x, 0, z + 1100);
})();

export class RangeTarget extends Aircraft {
  readonly rangeTarget = true;
  tname: string;
  R: number;
  downT = 0;      // 倒下後經過的秒數（0 = 立著）
  hitT = 99;      // 最近一次命中後經過的秒數（「命中」字樣用）
  hits = 0;
  onHit: (amount: number, source: Aircraft | null, cause: string) => void = () => {};
  constructor(label: string, R: number, index: number) {
    const base = AircraftRegistry.get('F-22');
    const def: AircraftDefinition = { ...base, id: 'RANGE:' + index, displayName: label, shortName: label, gltf: undefined, scale: 1, collisionShape: { type: 'sphere', radius: R }, maxHP: 1e9, flareCount: 0, supportsPSM: false, psm: null };
    const lo: UnitLoadout = { slot: 't' + index, callsign: label, aircraft: 'F-22', std: 'MSL', sp1: null, sp2: null, aiStyle: 'balanced', tgt: false, pilot: '' };
    super(def, 'enemy', lo);
    this.tname = label; this.R = R;
    this.wave = -1; this.spawned = true; this.tgt = false;
  }
}

export class RangeMode {
  group = new THREE.Group();
  targets: RangeTarget[] = [];
  private boards: { t: RangeTarget; pivot: THREE.Group }[] = [];
  totalHits = 0;
  onSound: (pos: THREE.Vector3) => void = () => {};
  constructor(private scene: THREE.Scene, private fx: Effects, private sim: Sim) {
    // ---- 五個標靶：半徑（公尺）＝命中判定半徑
    const acR = AircraftRegistry.get('F-14').collisionShape.radius * AircraftRegistry.get('F-14').scale;
    const list: [string, number, number, number][] = [      // 名稱、半徑、x、z（射擊方向朝 -Z，玩家從 +Z 那一側出發）
      ['SAM', 35, -700, 0],
      ['AIRCRAFT', acR, -250, 0],
      ['SHIP', 74, 250, 0],
      ['SHIP ×5', 370, 1500, -1500],
      ['SHIP ×20', 1480, -500, -9000],
    ];
    list.forEach(([label, R, x, z], i) => {
      const t = new RangeTarget(label, R, i);
      const sc = R / BOARD_R;
      const gx = RANGE_ORIGIN.x + x, gz = RANGE_ORIGIN.z + z, base = terrainHeight(gx, gz);      // 海上的標靶立在海面上，陸上的立在地面上
      t.state.pos.set(gx, base + POST * sc, gz);
      t.state.vel.set(0, 0, 0);
      t.onHit = () => this.hit(t);
      const pivot = new THREE.Group(); pivot.position.set(t.pos.x, base - 0.5, t.pos.z);
      const obj = gltfInstance('target') || new THREE.Mesh(new THREE.CylinderGeometry(BOARD_R, BOARD_R, 0.3, 32).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xcc2222 }));
      obj.scale.multiplyScalar(sc); obj.rotation.y = -Math.PI / 2;      // 靶面（模型的 +X）轉向 +Z（朝玩家）
      obj.position.y = POST * sc;
      obj.traverse((o) => { if ((o as THREE.Mesh).isMesh) { (o as THREE.Mesh).castShadow = true; (o as THREE.Mesh).receiveShadow = true; } });
      pivot.add(obj); this.group.add(pivot);
      this.targets.push(t); this.boards.push({ t, pivot });
    });
    scene.add(this.group);
  }
  /** 玩家出發的位置與朝向（靶場正南方、離地 150 公尺，面向北方的標靶） */
  spawn(): { pos: THREE.Vector3; yaw: number; pitch: number } { return { pos: new THREE.Vector3(RANGE_ORIGIN.x, 160, RANGE_ORIGIN.z + 2600), yaw: 0, pitch: 6 * Math.PI / 180 }; }

  private hit(t: RangeTarget) {
    if (t.downT > 0 || !t.spawned) return;
    t.hits++; this.totalHits++; t.hitT = 0; t.downT = 0.0001;
    t.spawned = false;      // 倒下期間不能被鎖定、不會再被打中
    this.fx.explosion(t.pos, clamp(t.R / 30, 0.5, 8));
    this.onSound(t.pos);      // 一般的爆炸聲（不另加特別音效）
  }
  update(dt: number) {
    for (const { t, pivot } of this.boards) {
      t.hitT += dt;
      if (t.downT > 0) {
        t.downT += dt;
        const fall = clamp(t.downT / 0.55, 0, 1), rise = clamp((t.downT - 4.4) / 0.6, 0, 1);
        const ang = (1 - Math.pow(1 - fall, 3)) * (1 - rise * rise * (3 - 2 * rise));
        pivot.rotation.x = -ang * 82 * Math.PI / 180;      // 往後（遠離玩家）倒下
        if (t.downT < 4.6) { const p = t.pos.clone(); p.y = terrainHeight(p.x, p.z - t.R * 0.6) + Math.max(2, t.R * 0.5); p.z -= t.R * 0.6; this.fx.smokeColumn(p, clamp(t.R / 22, 0.6, 14), dt, clamp((4.6 - t.downT) / 1.2, 0, 1)); }
        if (t.downT >= 5) { t.downT = 0; t.spawned = true; pivot.rotation.x = 0; }
      }
    }
  }
  dispose() { this.scene.remove(this.group); }
}
