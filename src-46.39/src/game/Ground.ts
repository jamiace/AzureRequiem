import * as THREE from 'three';
import { Aircraft } from './Aircraft';
import { AircraftRegistry, AircraftDefinition, Faction } from '../data/aircraft';
import { UnitLoadout } from '../data/roster';
import { GROUND } from '../data/ground';
import { WEAPONS, GUN } from '../data/weapons';
import { Missile, gunSolution } from '../combat/WeaponSystem';
import { ISLANDS, terrainHeight, lineOfSight } from '../world/terrain';
import { clamp } from '../core/math';
import type { Sim } from './Sim';

/**
 * 地面與艦艇單位（第 41.6 版）。
 *   防空砲（aagun）、地對空飛彈發射車（sam）：放在島嶼上，敵方。
 *   艦艇（ship，DDG-1000）：我方，三艘在不同海域繞圈巡航，有防空砲、艦載飛彈與 ECM。
 * 單位本身沿用 Aircraft 類別（不放進 sim.aircraft，不跑飛行物理），所以飛彈、機砲、鎖定、HUD 目標框、傷害與擊毀都能直接共用。
 */
export type GroundKind = 'aagun' | 'sam' | 'ship' | 'boss';      // 第 42 版：boss = Stingray 的部件（不自己開火；防空砲與飛彈部件仍用 aagun／sam）
const KIND_NAME: Record<GroundKind, [string, string, number]> = {      // 顯示名稱、機種欄的簡稱、命中判定半徑（公尺）
  aagun: ['AA GUN', 'AA GUN', 30],      // 第 41.7 版：模型放大 5 倍，判定半徑跟著放大
  sam: ['SAM', 'SAM', 35],
  ship: ['DDG-1000', 'DDG-1000', 74],      // 船身長 250 m（第 41.9 版）
  boss: ['STINGRAY', 'STINGRAY', 20],
};
function defFor(kind: GroundKind): AircraftDefinition {
  const base = AircraftRegistry.get('F-22');
  const [name, short, r] = KIND_NAME[kind];
  return { ...base, id: 'GROUND:' + kind, displayName: name, shortName: short, gltf: undefined, scale: 1, collisionShape: { type: 'sphere', radius: r }, maxHP: kind === 'boss' ? 100 : GROUND[kind].hp, flareCount: 0, supportsPSM: false, psm: null };
}
const _d = new THREE.Vector3(), _aim = new THREE.Vector3(), _r = new THREE.Vector3();

export class GroundUnit extends Aircraft {
  readonly ground = true;
  kind: GroundKind;
  /** 朝向（弧度；0 = 北，順時針為正）。防空砲與發射車會轉向目標；艦艇沿航線前進 */
  yaw = 0;
  /** 砲口／發射箱的仰角（弧度，畫面用） */
  pitch = 0;
  gunCd = 0; samCd = 0; burst = 0; reactT = 0; shots = 0;
  samOut: Missile | null = null;
  shipSamOut: Missile | null = null;
  /** 艦艇的環形航線 */
  path: { cx: number; cz: number; r: number; a: number; dir: number } | null = null;
  /** 第 41.74 版：被衝擊波掀翻：傾斜角（rad）、傾斜角速度、傾斜軸（水平）、已翻覆、下沉深度（m） */
  tilt = 0; tiltV = 0; tiltAxis = new THREE.Vector3(1, 0, 0); flipped = false; sink = 0;
  constructor(kind: GroundKind, faction: Faction, index: number) {
    const lo: UnitLoadout = { slot: 'g' + index, callsign: KIND_NAME[kind][0], aircraft: 'F-22', std: 'MSL', sp1: null, sp2: null, aiStyle: 'balanced', tgt: false, pilot: '' };
    super(defFor(kind), faction, lo);
    this.kind = kind;
    this.wave = -1;      // 不屬於任何一波：不影響波次進場、勝利條件與劇情
    this.spawned = true;
    this.tgt = false;
    this.maxHp = this.hp = kind === 'boss' ? 100 : GROUND[kind].hp;
    this.weapons.infiniteGun = true;
  }
  get P() { return this.kind === 'ship' ? GROUND.ship : this.kind === 'boss' ? GROUND.aagun : GROUND[this.kind]; }
}

/** 第 41.10f 版：terrainHeight 已經是畫面上的地表高度，不必再抬高（保留這個名稱給舊程式碼用） */
export const LAND_LIFT = 0;

/** 簡單的決定性亂數（同一座島每次放的位置都一樣） */
function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

/** 島上的防空陣地：每座島 4～8 個，放在不太陡、海拔 8～500 公尺的地方，彼此至少相隔 450 公尺 */
export function islandDefenses(startIndex: number): GroundUnit[] {
  const out: GroundUnit[] = [];
  let idx = startIndex;
  for (const isl of ISLANDS) {
    const rnd = rng(isl.seed * 7919 + 13);
    const n = GROUND.perIslandMin + Math.floor(rnd() * (GROUND.perIslandMax - GROUND.perIslandMin + 1));
    const pts: THREE.Vector3[] = [];
    for (let tries = 0; tries < 900 && pts.length < n; tries++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * isl.r * 1.3;
      const x = isl.x + Math.cos(a) * d, z = isl.z + Math.sin(a) * d;
      const h = terrainHeight(x, z);
      if (h < 22 || h > 514) continue;      // 原始海拔 8～500 公尺（畫面上的高度 = 原始 + 14）
      const slope = Math.max(Math.abs(terrainHeight(x + 25, z) - h), Math.abs(terrainHeight(x - 25, z) - h), Math.abs(terrainHeight(x, z + 25) - h), Math.abs(terrainHeight(x, z - 25) - h));
      if (slope > 7) continue;
      if (pts.some((p) => Math.hypot(p.x - x, p.z - z) < 450)) continue;
      pts.push(new THREE.Vector3(x, h, z));
    }
    pts.forEach((p, i) => {
      const kind: GroundKind = i % 5 === 1 || i % 5 === 3 ? 'sam' : 'aagun';      // 約四成是地對空飛彈
      const g = new GroundUnit(kind, 'enemy', idx++);
      g.callsign = kind === 'sam' ? 'SAM' : 'AA GUN';
      g.state.pos.set(p.x, p.y + LAND_LIFT + (kind === 'sam' ? 3 : 2.5), p.z);      // 命中判定的中心（模型底部 = 地表）
      g.yaw = rnd() * Math.PI * 2;
      out.push(g);
    });
  }
  return out;
}

/** 三艘我方艦艇：交戰走廊（東西向的中線）附近三片不同的開闊海域——西側、中央偏南、東北，各自繞半徑 2.6 公里的圓航行 */
export const SHIP_AREAS = [{ cx: -32500, cz: 6000 }, { cx: 2000, cz: 9000 }, { cx: 16500, cz: -5500 }];
export function ships(startIndex: number): GroundUnit[] {
  return SHIP_AREAS.map((a, i) => {
    const g = new GroundUnit('ship', 'ally', startIndex + i);
    g.callsign = ['DDG-1000 ZUMWALT', 'DDG-1001 MONSOOR', 'DDG-1002 JOHNSON'][i];
    g.path = { cx: a.cx, cz: a.cz, r: 2600, a: i * 2.1, dir: i % 2 ? -1 : 1 };
    placeShip(g, 0);
    return g;
  });
}
export function placeShip(g: GroundUnit, dt: number) {
  const p = g.path!, v = GROUND.ship.speed;
  if (p.r === 0) {      // 第 45.25 版：停泊中（第三關港內的艦艇）：不移動，a = 船頭方向
    g.state.pos.set(p.cx, 10, p.cz); g.state.vel.set(0, 0, 0); g.state.speed = 0;
    g.state.fwd.set(Math.sin(p.a), 0, -Math.cos(p.a)); g.yaw = p.a;
    return;
  }
  p.a += (v / p.r) * dt * p.dir;
  const x = p.cx + Math.cos(p.a) * p.r, z = p.cz + Math.sin(p.a) * p.r;
  // 前進方向：圓的切線
  const tx = -Math.sin(p.a) * p.dir, tz = Math.cos(p.a) * p.dir;
  g.state.pos.set(x, 10, z);      // 命中判定的中心：吃水線上方 10 公尺
  g.state.vel.set(tx * v, 0, tz * v); g.state.speed = v;
  g.state.fwd.set(tx, 0, tz);
  g.yaw = Math.atan2(tx, -tz);
}

/** 每一幀：艦艇移動；各單位找射程內的敵機、轉向、開火 */
export function updateGround(sim: Sim, dt: number) {
  for (const g of sim.ground) {
    if (!g.active || g.kind === 'boss') continue;
    if ((g as any).bossPart) continue;      // 第 42.1 版：Stingray 的砲與飛彈不各自開火，由關卡導演統一排程（見 Stingray.updateDefense）
    if (g.kind === 'ship') placeShip(g, dt);
    g.gunCd -= dt; g.samCd -= dt; g.reactT -= dt;
    const P = g.P;
    // 目標：射程內最近、看得到的敵機（艦艇的飛彈射程較遠）
    const reach = g.kind === 'ship' ? Math.max(GROUND.ship.samRange, P.range) : P.range;
    let best: Aircraft | null = null, bd = reach;
    for (const a of sim.aircraft) {
      if (!a.active || a.faction === g.faction) continue;
      const d = a.pos.distanceTo(g.pos);
      if (d >= bd) continue;
      if (!lineOfSight(g.pos.x, g.pos.y + 12, g.pos.z, a.pos.x, a.pos.y, a.pos.z)) continue;
      best = a; bd = d;
    }
    // 第 45.29 版：Yellow Sigh（第三關任務）：被控制的友軍只攻擊指定的目標（玩家或國際會議中心），在射程內、看得到才開火
    //   ysReach = 被控制時的偵測／飛彈射程倍率；目標是會議中心（地面的大建築）時不看視線（城市裡的砲位都朝它打）
    const ft = (g as any).forceTarget as Aircraft | null | undefined;
    const ftC = !!ft && !!(ft as any).m3Center, ysK = ft ? ((g as any).ysReach ?? 1) : 1;
    if (ft !== undefined && ft !== null) { best = ft.active && ft.pos.distanceTo(g.pos) < reach * ysK && (ftC || lineOfSight(g.pos.x, g.pos.y + 12, g.pos.z, ft.pos.x, ft.pos.y + 30, ft.pos.z)) ? ft : null; }
    if (best !== g.target) { g.target = best; g.reactT = 2.5 / clamp(P.aggression, 0.2, 3); g.burst = 0; }
    const t = g.target;
    if (!t) continue;
    _d.subVectors(t.pos, g.pos);
    const dist = _d.length();
    if (g.kind !== 'ship') {
      g.yaw = Math.atan2(_d.x, -_d.z);
      g.pitch = Math.atan2(_d.y, Math.hypot(_d.x, _d.z));
    }
    if (g.reactT > 0) continue;
    // ---- 防空砲：點放，砲彈射向前置點；命中率決定散布（命中率 0.1 ≈ 一成的砲彈落在戰機的大小以內）
    const hasGun = g.kind === 'aagun' || g.kind === 'ship';
    const gunRange = g.kind === 'ship' ? GROUND.ship.range : GROUND.aagun.range;
    if (hasGun && dist < gunRange) {
      if (g.burst > 0) {
        g.burst -= dt;
        const rof = 12;
        // 第 44.61 版（使用者指定）：砲彈會打進山坡就不開火（這一幀跳過，冷卻照走）
        const clear = ftC || firePathClear(g.pos, t, clamp(dist / GUN.bulletSpeed, 0, 3));
        while (g.gunCd <= 0) {
          g.gunCd += 1 / rof;
          if (clear) fireShell(sim, g, t, P.accuracy);
        }
      } else if (g.gunCd <= -1.2 / clamp(P.aggression, 0.1, 3)) {
        g.burst = 0.8 + 1.2 * clamp(P.aggression, 0, 1);      // 越積極，每次點放越久、間隔越短
        g.gunCd = 0;
      } else g.gunCd = Math.min(g.gunCd, 0);
    }
    // ---- 地對空飛彈（發射車、艦艇）：一次只有一枚在空中；間隔依積極度
    const samRange = (g.kind === 'ship' ? GROUND.ship.samRange : g.kind === 'sam' ? GROUND.sam.range : 0) * ysK;
    if (samRange > 0 && dist < samRange && dist > 600 && g.samCd <= 0 && !(g.samOut && g.samOut.alive)) {
      const capOk = !t.isPlayer || sim.missilesOn(t) < sim.missileCapOnPlayer;
      if (capOk && (ftC || samPathClear(g, t))) {      // 第 44.61 版（使用者指定）：飛彈的路線會撞到山就不發射
        g.samOut = launchSam(sim, g, t);
        g.samCd = 9 / clamp(P.aggression, 0.15, 3);
      }
    }
  }
}

export function fireShell(sim: Sim, g: GroundUnit, t: Aircraft, acc: number) {
  if (!(g as any).bossPart) g.state.vel.set(0, 0, 0);
  const muzzle = _r.copy(g.pos); muzzle.y += g.kind === 'ship' ? 24 : (g as any).bossPart ? 3 : 7.5;
  gunSolution(g, t, _aim);
  const dist = _aim.distanceTo(muzzle);
  // 散布：讓大約「命中率」比例的砲彈落在戰機半徑（約 7 公尺）以內
  const sigma = 7 / Math.sqrt(-2 * Math.log(1 - clamp(acc, 0.01, 0.95)));
  const gauss = () => Math.sqrt(-2 * Math.log(Math.random() + 1e-9)) * Math.cos(Math.PI * 2 * Math.random());
  _aim.x += gauss() * sigma; _aim.y += gauss() * sigma; _aim.z += gauss() * sigma;
  if (sim.hasturDodges(t, g)) {      // 45.54：第三關友軍打 Hastur：砲彈從旁邊 12～35 m 擦過（碰撞判定也會略過）
    _sq.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5); _sp.subVectors(_aim, muzzle).normalize();
    _sq.addScaledVector(_sp, -_sq.dot(_sp)); if (_sq.lengthSq() < 1e-6) _sq.set(0, 1, 0);
    _aim.addScaledVector(_sq.normalize(), 12 + Math.random() * 23);
  }
  const dir = _aim.sub(muzzle).normalize();
  if (g.kind === 'ship') { const v = GROUND.ship.speed; g.state.vel.set(Math.sin(g.yaw) * v, 0, -Math.cos(g.yaw) * v); }
  const pos = muzzle.clone();
  sim.bullets.push({ pos, prev: pos.clone(), vel: dir.multiplyScalar(GUN.bulletSpeed).add(g.state.vel), age: 0, owner: g, alive: true });
  if ((g.shots = (g.shots + 1) % 4) === 0) sim.emit({ type: 'gun', owner: g });      // 每四發發一次事件（聲音與特效用，不必每發都通知）
  void dist;
}

/**
 * 第 44.61 版（使用者指定：知道會打到山就不要射）：開火前沿著彈道（發射口 → 目標現在的位置、發射口 → 目標約 lead 秒後的位置）
 *   每 30 m 檢查一次地形：陸地上離地不到 25 m、海上低於 2 m 就算擋住（發射口附近 60 m 內除外），這次不開火。
 *   地面 SAM、防空砲、艦艇（隔著島）、ANZU 的 AAM 共用
 */
const _sp = new THREE.Vector3(), _sq = new THREE.Vector3();
export function firePathClear(from: THREE.Vector3, t: Aircraft, lead = 3): boolean {
  const check = (to: THREE.Vector3) => {
    const d = from.distanceTo(to); if (d < 1) return true;
    for (let s = 60; s < d; s += 30) {
      _sp.copy(from).lerp(to, s / d);
      const th = terrainHeight(_sp.x, _sp.z);
      if (th > 0.5 ? _sp.y - th < 25 : _sp.y < 2) return false;
    }
    return true;
  };
  if (!check(t.pos)) return false;
  return lead <= 0 || check(_sq.copy(t.state.vel).multiplyScalar(lead).add(t.pos));
}
export function samPathClear(g: GroundUnit, t: Aircraft): boolean { return firePathClear(g.pos, t, 3); }

export function launchSam(sim: Sim, g: GroundUnit, t: Aircraft): Missile {
  // 第 44.60 版（使用者指定）：一出筒就朝目標發射（原本是垂直偏向目標、先往上爬再轉向，飛彈常常追不到）
  _d.subVectors(t.pos, g.pos).normalize();
  g.state.fwd.copy(_d);
  g.state.speed = 0;
  g.aiAccuracy = g.P.accuracy;
  // 發射位置：艦艇在甲板上方；發射車在發射筒口（離地約 4 公尺、往目標方向約 1.5 公尺），不再從車頂上方 20 公尺憑空出現
  const pos = g.pos.clone();
  if (g.kind === 'ship') pos.y += 15;
  else { const h = Math.hypot(_d.x, _d.z) || 1; pos.x += (_d.x / h) * 1.5; pos.z += (_d.z / h) * 1.5; pos.y += 1.2; }
  const m = new Missile(WEAPONS.MSL, g, t, pos);
  sim.missiles.push(m);
  sim.emit({ type: 'launch', owner: g, missile: m, weapon: WEAPONS.MSL });
  if (g.kind === 'ship') g.state.fwd.set(Math.sin(g.yaw), 0, -Math.cos(g.yaw));
  return m;
}

