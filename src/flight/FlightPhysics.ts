import * as THREE from 'three';
import { AircraftDefinition } from '../data/aircraft';
import { DEG, G, clamp, damp, invLerp, lerp, kmh } from '../core/math';
import { COMMON } from '../data/common';
import { HARD_CEILING_FT } from '../data/aircraft';

/** 玩家與 AI 共用的操縱輸入（FlightController 的輸出） */
export interface ControlInput {
  pitch: number;      // +1 抬頭
  roll: number;       // +1 向右滾
  yaw: number;        // +1 機鼻向右
  throttle: number;   // 0~1（R2）
  brake: number;      // 0~1（L2）
  highG: boolean;     // L2+R2
  autoLevel: boolean; // L1+R1
  psm: boolean;       // 要求進入失速後機動
}
export const neutralInput = (): ControlInput => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: 0, highG: false, autoLevel: false, psm: false });

export type PsmPhase = 'none' | 'active' | 'recover';
export type HgPhase = 'none' | 'entry' | 'active' | 'recover';

/** AircraftState：一架飛機的完整運動狀態 */
export class AircraftState {
  pos = new THREE.Vector3();
  quat = new THREE.Quaternion();
  vel = new THREE.Vector3();
  speed = 0;
  pitchRate = 0; rollRate = 0; yawRate = 0;   // rad/s（抬頭／右滾／右偏為正）
  fwd = new THREE.Vector3(0, 0, -1);
  up = new THREE.Vector3(0, 1, 0);
  right = new THREE.Vector3(1, 0, 0);
  throttle = 0.5;       // 視覺／音效用推力比
  afterburner = false;
  abVis = 0;            // 後燃器點燃程度 0~1（漸進，供尾焰、鏡頭、音效使用）
  visPitch = 0;         // High-G 時機身在畫面上額外仰起／俯下的角度（弧度，純視覺；鏡頭與實際機首方向不受影響）
  ctlPitch = 0; ctlRoll = 0; ctlYaw = 0;     // 舵面實際位置（平滑後的操縱輸入，供氣動面動畫使用）
  airbrake = 0;
  highG = false;         // 按住 High-G（視覺與音效用）
  hgPhase: HgPhase = 'none';
  hgTimer = 0;
  hgGain = 0;            // High-G 實際作用的程度 0~1
  pathRate = 0;          // 航跡（速度向量）的轉向率 rad/s
  alpha = 0;             // 有號攻角（機鼻在速度向量上方為正，弧度）
  stalled = false;       // 失控（機鼻下墜、升力不足）
  stallWarn = false;     // 失速警告（低於最低可控速度）
  buffet = 0;            // 低速抖振 0~1
  psmAngle = 0;          // PSM 期間機鼻累計轉過的角度
  psmReturn = false;     // Cobra：已開始回正
  ceilingStall = false;  // 高度失速（到達強制失速高度）
  altBand = 0;           // 在失速帶裡的深度 0～1
  diveMul = 1;           // 俯衝時的重力加速倍率（隨時間增加）
  psm: PsmPhase = 'none';
  psmTimer = 0;
  psmCooldown = 0;
  g = 1;
  aoa = 0;              // 迎角（機鼻與速度向量夾角，弧度）
  sweep = 0;            // 可變後掠翼 0=展開 1=後掠
  climbRate = 0;
  climbBuffetPhase = 0;
  climbVelocityOffset = new THREE.Vector3();
  climbVelocitySample = new THREE.Vector3();

  copySteadyVelocity(out: THREE.Vector3) {
    out.copy(this.vel);
    if (this.vel.equals(this.climbVelocitySample)) out.sub(this.climbVelocityOffset);
    return out;
  }

  setHeading(deg: number, pitchDeg = 0) {
    const e = new THREE.Euler(pitchDeg * DEG, -deg * DEG, 0, 'YXZ');
    this.quat.setFromEuler(e);
    this.updateAxes();
  }
  updateAxes() {
    this.fwd.set(0, 0, -1).applyQuaternion(this.quat);
    this.up.set(0, 1, 0).applyQuaternion(this.quat);
    this.right.set(1, 0, 0).applyQuaternion(this.quat);
  }
  get bank() { return Math.atan2(-this.right.y, this.up.y); }       // 右翼向下為正
  get pitchAngle() { return Math.asin(clamp(this.fwd.y, -1, 1)); }
}

// ---------- 第 45.63 版：真實性能的速度模型（導演指定：速度、加速、後燃器調回真實飛機）----------
// 大氣：ISA 標準大氣（對流層 0～11 km）。σ = 空氣密度比，a = 音速
const SPEED_REF_ALT = 36000 * 0.3048;      // 高空極速的參考高度（對流層頂附近，戰機公布的極速多在此高度以上）
const airT = (h: number) => 288.15 - 0.0065 * clamp(h, 0, 11000);
export const soundSpeedAt = (h: number) => 20.046 * Math.sqrt(airT(h));
export const airDensityRatio = (h: number) => Math.pow(airT(h) / 288.15, 4.256);
const realModel = (d: AircraftDefinition) => d.maxSpeedSL !== undefined;
const refAltK = (h: number) => clamp(h / SPEED_REF_ALT, 0, 1);
/** 這個高度的後燃器極速（真空速）：海平面 maxSpeedSL → 36,000 ft maxSpeed 線性內插 */
export function vmaxAt(d: AircraftDefinition, h: number) { return realModel(d) ? lerp(d.maxSpeedSL!, d.maxSpeed, refAltK(h)) : d.maxSpeed; }
/** 這個高度的軍用推力極速（不開後燃器）。超過音速的就是超音速巡航 */
export function vmilAt(d: AircraftDefinition, h: number) {
  if (!realModel(d)) return d.maxSpeed * Math.sqrt(d.acceleration / d.afterburnerThrust);
  return Math.min(vmaxAt(d, h) * 0.98, lerp(d.milSpeedSL ?? d.maxSpeedSL! * 0.8, d.milSpeed ?? d.maxSpeed * 0.45, refAltK(h)));
}
/** 推力隨高度衰減（空氣密度比的 0.6 次方：36,000 ft 約剩 50%） */
const lapse = (d: AircraftDefinition, h: number) => (realModel(d) ? Math.pow(airDensityRatio(h), 0.6) : 1);
/** 軍用推力（m/s²） */
export function milThrustAt(d: AircraftDefinition, h: number) { return d.acceleration * lapse(d, h) * COMMON.accelK; }      // 45.97：加速倍率（見 COMMON.accelK）
/** 後燃器推力（m/s²）：速度越快進氣衝壓越多，推力越大（Mach 0.5 以上每 0.1 Mach 約 +4%） */
export function abThrustAt(d: AircraftDefinition, v: number, h: number) {
  return d.afterburnerThrust * COMMON.accelK * lapse(d, h) * (realModel(d) ? 1 + 0.4 * Math.max(0, v / soundSpeedAt(h) - 0.5) : 1);
}
/**
 * 基本阻力（m/s²）。軍用推力的極速以下是一般的速度平方阻力；過了軍用推力極速（跨音速阻力急增）之後，
 * 阻力往後燃器極速爬升（1.5 次方曲線），所以：軍用推力停在 vmil，後燃器停在 vmax，兩者都跟著高度變化
 */
export function dragAt(d: AircraftDefinition, v: number, h: number) {
  if (!realModel(d)) return (d.afterburnerThrust * COMMON.accelK / (d.maxSpeed * d.maxSpeed)) * v * v;      // 45.97：阻力跟著推力倍率（極速不變）
  const vm = vmaxAt(d, h), vi = vmilAt(d, h), Dm = milThrustAt(d, h);
  if (v <= vi) return Dm * (v / vi) * (v / vi);
  const Da = abThrustAt(d, vm, h);
  return Dm + (Da - Dm) * Math.pow((v - vi) / Math.max(1, vm - vi), 1.5);
}

/** 纏鬥偏好速度：舵效已完全發揮、轉彎半徑又夠小的速度 */
export const cornerSpeed = (def: AircraftDefinition) => Math.max(def.minControllableSpeed * 1.9, def.cruiseSpeed * 0.6);

const _w = new THREE.Vector3();
const _dq = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _vdir = new THREE.Vector3();
const _loc = new THREE.Vector3();
const _ax = new THREE.Vector3();
const _down = new THREE.Vector3(0, -1, 0);

/**
 * FlightPhysics：街機式但連續的飛行模型（依 Ace Combat 7／8 研究文件改寫）。
 * - 機鼻與速度向量分離：操縱桿轉動機鼻，速度向量以有上限的速率追向機鼻（攻角看得見，有重量感）
 * - 攻角限制器：攻角接近上限時自動減少拉桿量，機鼻不會無限超前
 * - High-G 狀態機：進入（依機型延遲）→ 全力 → 持續（效果降低）→ 放開後逐步退回；提高航跡轉向上限與機鼻權限
 * - 耗能拆項：基本阻力、轉彎阻力、攻角阻力、High-G 額外減速、空氣煞車、重力分量
 * - 失速三層：抖振（警示）→ 失速警告與舵效下降 → 失控（機鼻下墜）
 * - PSM：Cobra（仰起後自動回正）與 Kulbit（整圈翻轉）；作用期速度向量幾乎維持原方向，恢復期再逐步對齊
 */
// 第 41.37 版：原本是 stepFlight 裡的區域函式（每次呼叫都建立閉包、捕捉的數值也得裝箱成物件，是每幀垃圾的來源之一），移到外面
function alphaLim(a: number, sm: number, aS: number, aH: number) { return clamp((aH * sm - a) / ((aH - aS) * sm), 0, 1); }
function rateResp(cur: number, tgt: number, k: [number, number], coast: number, dt: number) {
  const same = Math.sign(tgt) === Math.sign(cur) || cur === 0;
  const rate = same && Math.abs(tgt) > Math.abs(cur) ? k[0] : (Math.sign(tgt) === -Math.sign(cur) && Math.abs(tgt) > 0.02 * Math.abs(cur)) ? k[1] * 1.15 : coast * Math.sqrt(k[1] / 10);
  return damp(cur, tgt, rate, dt);
}
/** 46.88：加減速倍率只給戰機；UAV KITE 不是戰機，維持原本（導演 12-15 經協調轉達） */
export const longKOf = (def: { id: string }) => (def.id === 'UAV' ? 1 : COMMON.longK);

export function stepFlight(s: AircraftState, def: AircraftDefinition, input: ControlInput, dt: number) {
  s.updateAxes();
  s.copySteadyVelocity(s.vel);
  s.climbVelocityOffset.set(0, 0, 0);
  let speed = s.vel.length();
  if (speed > 1e-3) _vdir.copy(s.vel).multiplyScalar(1 / speed); else _vdir.copy(s.fwd);
  // ---------- 高度限制（依 AC7／AC8 調查）----------
  //   hPlat：高原起點，推力開始下降、爬升變慢（Azure Requiem 自己的設計，AC 沒有）
  //   hStart～hFull：失速帶（AC8 的 AltStallStart／AltStall 兩段式）
  //   hFull：強制失速高度（AC7：到這裡遊戲把機鼻往下拉，不管速度多快）
  //   hHard：絕對天花板 33,500 ft（AC7：一道看不見的天花板，飛機只能沿著它滑行）
  const ceilM = def.ceilingFt * 0.3048, hFull = ceilM, hStart = hFull - COMMON.altBandFt * 0.3048, hHard = HARD_CEILING_FT * 0.3048;
  const hPlat = Math.min(COMMON.altPlateauFt * 0.3048, hStart - 300);
  const bandK = clamp((s.pos.y - hStart) / Math.max(1, hFull - hStart), 0, 1);      // 在失速帶裡的深度 0～1
  s.altBand = bandK;
  // 高度效應：空氣變稀薄，失速速度隨高度上升（強制失速高度附近約為海平面的 1.55 倍）
  const h0 = 20000 * 0.3048;
  const altK = s.pos.y <= h0 ? 0 : Math.min(1.25, Math.pow((s.pos.y - h0) / Math.max(1, ceilM - h0), 1.4));
  const vmin = def.minControllableSpeed * (1 + 0.55 * altK), vLoss = vmin * COMMON.stallLoss;
  // 有號攻角（機鼻在速度向量上方為正）與側滑角
  const alpha = Math.atan2(-_vdir.dot(s.up), _vdir.dot(s.fwd));
  const beta = Math.atan2(_vdir.dot(s.right), _vdir.dot(s.fwd));

  // ---------- PSM 狀態機 ----------
  s.psmCooldown = Math.max(0, s.psmCooldown - dt);
  const pd = def.supportsPSM ? def.psm : null;
  if (s.psm === 'none') {
    if (input.psm && pd && s.psmCooldown <= 0 && speed <= pd.maxEntrySpeed && speed > vLoss) {
      s.psm = 'active'; s.psmTimer = 0; s.psmAngle = 0; s.psmReturn = false; s.hgPhase = 'none'; s.hgGain = 0;
    }
  } else if (s.psm === 'active') {
    s.psmTimer += dt;
    let end = s.psmTimer > pd!.maxDuration || speed < vLoss * 0.4;
    if (pd!.type === 'cobra') end = end || (s.psmReturn && alpha < 16 * DEG);
    else end = end || !input.highG || (s.psmAngle > 300 * DEG && Math.abs(alpha) < 30 * DEG);      // Kulbit：放開就停在當下的角度
    if (end) { s.psm = 'recover'; s.psmTimer = 0; }
  } else {
    s.psmTimer += dt;
    if (s.psmTimer > 1.0) { s.psm = 'none'; s.psmCooldown = 3; }
  }

  // ---------- 失速（三層）----------
  // 高度失速（AC7）：到達強制失速高度就失速，PSM 作用中除外（AC7 中 PSM 的 Drift 會鎖住速度向量，可以繼續往上到絕對天花板）；
  // 解除條件 AC 查不到，暫定為：回到失速帶以下，且速度恢復到一般失速的解除速度
  if (s.pos.y >= hFull && s.psm !== 'active') s.ceilingStall = true;
  else if (s.ceilingStall && s.pos.y < hStart && speed > vmin * def.stallBehavior.recoveryFactor) s.ceilingStall = false;
  if (s.psm === 'active') s.stalled = false;
  else if (s.ceilingStall) s.stalled = true;
  else if (!s.stalled && speed < vLoss) s.stalled = true;
  else if (s.stalled && speed > vmin * def.stallBehavior.recoveryFactor) s.stalled = false;
  s.stallWarn = s.psm !== 'active' && (s.stalled || speed < vmin);
  s.buffet = s.psm === 'active' ? 0 : clamp(1 - (speed - vmin * 0.9) / (vmin * 0.35), 0, 1);

  // ---------- High-G 狀態機 ----------
  const hgOk = !s.stalled && s.psm === 'none' && speed > vmin * 1.05;
  const hgHeld = input.highG && hgOk;
  s.hgTimer += dt;
  if (s.hgPhase === 'none') { if (hgHeld) { s.hgPhase = 'entry'; s.hgTimer = 0; } }
  else if (s.hgPhase === 'entry') { if (!hgHeld) s.hgPhase = 'none'; else if (s.hgTimer >= def.hgLag) { s.hgPhase = 'active'; s.hgTimer = 0; } }
  else if (s.hgPhase === 'active') { if (!hgHeld) { s.hgPhase = 'recover'; s.hgTimer = 0; } }
  else { if (hgHeld && s.hgTimer > 0.12) { s.hgPhase = 'entry'; s.hgTimer = 0; } else if (s.hgGain < 0.01 && !hgHeld) s.hgPhase = 'none'; }
  let hgTarget = 0;
  if (s.hgPhase === 'active') hgTarget = s.hgTimer < COMMON.hgFullTime ? 1 : lerp(1, COMMON.hgSustain, clamp(s.hgTimer - COMMON.hgFullTime, 0, 1));
  s.hgGain = damp(s.hgGain, hgTarget, hgTarget > s.hgGain ? 16 : 3 / Math.max(0.05, COMMON.hgRelease), dt);
  if (!hgOk) s.hgGain = Math.min(s.hgGain, s.psm === 'none' ? s.hgGain : 0);
  const hg = s.hgGain * invLerp(vmin * 1.1, vmin * 1.5, speed);      // 接近失速時 High-G 的效果自然消失
  s.highG = hgHeld;      // 視覺與音效用：按住就有凝結雲與風切聲（不代表增益仍全力作用）

  // ---------- 舵效與轉向上限 ----------
  const lsf = lerp(lerp(0.55, 0.95, def.lowSpeedHandling), 1, invLerp(vmin, vmin * 1.5, speed));
  const hsf = lerp(1, 0.72, invLerp(def.cruiseSpeed * 1.4, def.maxSpeed, speed));
  const hsfPitch = lerp(1, 0.62, invLerp(def.cruiseSpeed * 1.3, def.maxSpeed, speed));
  // 航跡轉向上限：一般飛行 = 機體的轉向率；High-G 依機型倍率提高
  const pathCap = def.pitchRate * DEG * COMMON.pitchMul * lsf * hsfPitch * (1 + (def.highGMultiplier - 1) * hg);
  // 機鼻轉速可以比航跡快，攻角因此建立；High-G 時機鼻權限更大
  let pitchMax = pathCap * lerp(COMMON.noseLead, COMMON.noseLeadHG, hg);
  let rollMax = def.rollRate * DEG * COMMON.rollMul * lsf * hsf;
  let yawMax = def.yawRate * DEG * COMMON.yawMul * lsf * hsf;
  if (s.psm === 'recover') { pitchMax *= 0.5; rollMax *= 0.6; yawMax *= 0.6; }
  // 失速（失控）時仍可操縱，但能力大幅下降：俯仰 5%、滾轉 10%、偏航 40%
  if (s.stalled) { pitchMax *= COMMON.stallPitch; rollMax *= COMMON.stallRoll; yawMax *= COMMON.stallYaw; }

  // ---------- 操縱輸入（自動回正只是代替玩家輸入）----------
  let p = clamp(input.pitch, -1, 1), r = clamp(input.roll, -1, 1), y = clamp(input.yaw, -1, 1);
  if (input.autoLevel && s.psm === 'none') {
    const bank = s.bank;
    r = clamp(-bank * 2.2, -1, 1);
    p = clamp(-s.pitchAngle * 2.6, -1, 1) * Math.max(0, Math.cos(bank));
    y = 0;
  }
  let pitchTarget: number, rollTarget = r * rollMax, yawTarget = y * yawMax;
  if (s.psm === 'active') {
    // PSM：機鼻大幅轉動，速度向量幾乎不跟（見下方的航跡追隨）
    const pm = pd!.pitchRate * DEG;
    if (pd!.type === 'cobra') {
      if (!s.psmReturn && (alpha > 105 * DEG || !input.highG)) s.psmReturn = true;      // 仰到約 105 度（或放開）就開始回正
      pitchTarget = s.psmReturn ? -pm * 0.85 : pm;
    } else pitchTarget = pm;
    rollTarget *= 0.35; yawTarget *= 2.2;
  } else {
    // 攻角限制器：接近上限時逐步減少拉桿量（推桿方向的上限較小）
    const aS = lerp(COMMON.alphaSoft, COMMON.alphaSoftHG, hg) * DEG, aH = lerp(COMMON.alphaHard, COMMON.alphaHardHG, hg) * DEG;
    pitchTarget = p >= 0 ? p * pitchMax * (alpha > aS ? alphaLim(alpha, 1, aS, aH) : 1) : p * pitchMax * 0.55 * (-alpha > aS * 0.6 ? alphaLim(-alpha, 0.6, aS, aH) : 1);
    // 側滑限制：方向舵只能把機鼻偏開一點
    const bS = 4 * DEG, bH = 9 * DEG;
    if (Math.sign(yawTarget) === Math.sign(beta) && Math.abs(beta) > bS) yawTarget *= clamp((bH - Math.abs(beta)) / (bH - bS), 0, 1);
  }
  // 角速度的反應分三種（依機型）：
  //   建立：往同方向加大 → 機型的「建立」速率
  //   放桿：目標比目前小但沒有反向 → 慢慢消失（慣性滑移），速率 = coast（1/秒），依機型的「消退」略作增減
  //   反向修正：往反方向操作 → 機型的「消退」速率，很快停住
  const rs = def.response;
  s.pitchRate = s.psm === 'active' ? damp(s.pitchRate, pitchTarget, 7, dt) : rateResp(s.pitchRate, pitchTarget, rs.pitch, COMMON.coastPitch, dt);
  s.rollRate = rateResp(s.rollRate, rollTarget, rs.roll, COMMON.coastRoll, dt);
  s.yawRate = rateResp(s.yawRate, yawTarget, rs.yaw, COMMON.coastYaw, dt);

  // 失速時機鼻被氣流帶向速度方向並下墜
  let extraPitch = 0, extraYaw = 0;
  if (s.stalled) {
    _qi.copy(s.quat).invert();
    _loc.copy(_vdir).applyQuaternion(_qi);
    extraPitch = clamp(_loc.y * 3, -1, 1) * def.stallBehavior.noseDropRate * 0.7;
    extraYaw = clamp(_loc.x * 3, -1, 1) * def.stallBehavior.noseDropRate * 0.4;
  }

  // ---------- 姿態積分（機體座標角速度）----------
  _w.set(s.pitchRate + extraPitch, -(s.yawRate + extraYaw), -s.rollRate);
  const wl = _w.length();
  if (wl > 1e-6) {
    _dq.setFromAxisAngle(_w.multiplyScalar(1 / wl), wl * dt);
    s.quat.multiply(_dq).normalize();
  }
  if (s.psm === 'active') s.psmAngle += Math.max(0, s.pitchRate) * dt;
  s.updateAxes();
  // 失速時機鼻被往下拉（AC7）：強度依機型 3～10，越大拉得越快、拉得越低（3 → 約 -40 度，10 → 約 -75 度）。
  // 以世界座標的「朝地面」方向為準，不論飛機是正飛、倒飛或側飛都一樣
  const SI = def.stallBehavior.intensity;
  let pullRate = 0, pullTo = -(25 + 5 * SI) * DEG;
  if (s.stalled) pullRate = 0.12 * SI;
  else if (s.psm === 'active' && s.pos.y >= hFull) pullRate = 0.12 * SI;      // AC7：PSM 中機鼻照樣被拉下，但速度向量鎖住，飛機仍繼續上升
  else if (bandK > 0) { pullRate = 0.12 * SI * COMMON.altBandPull * bandK; pullTo = -3 * DEG; }      // 失速帶：越深越壓不住機鼻（AC 查不到，暫定）
  if (pullRate > 0 && s.pitchAngle > pullTo) {
    _ax.crossVectors(s.fwd, _down);
    if (_ax.lengthSq() < 1e-8) _ax.copy(s.right);
    _ax.normalize();
    _dq.setFromAxisAngle(_ax, Math.min(pullRate * dt, s.pitchAngle - pullTo));
    s.quat.premultiply(_dq).normalize();
    s.updateAxes();
  }

  // ---------- 航跡追隨：速度向量以有上限的速率轉向機鼻 ----------
  let kAlign = COMMON.kAlign, cap = pathCap;
  if (s.psm === 'active') { kAlign = 0.25; cap = 8 * DEG; }
  else if (s.psm === 'recover') { const t = clamp(s.psmTimer / 1.0, 0, 1); kAlign = lerp(1.2, COMMON.kAlign, t); cap = pathCap * lerp(0.35, 1, t); }
  else if (s.stalled) { kAlign = 1.1; cap = pathCap * 0.4; }
  const delta = Math.acos(clamp(_vdir.dot(s.fwd), -1, 1));
  let want = 0;
  if (delta > 1e-5) {
    _ax.crossVectors(_vdir, s.fwd);
    if (_ax.lengthSq() < 1e-10) _ax.copy(s.right);      // 機鼻與速度方向幾乎相反：沿機體橫軸轉
    _ax.normalize();
    want = Math.min(cap, kAlign * delta);
  }
  s.pathRate = damp(s.pathRate, want, 20, dt);
  if (delta > 1e-5) _vdir.applyAxisAngle(_ax, Math.min(delta, s.pathRate * dt)).normalize();
  s.aoa = Math.acos(clamp(_vdir.dot(s.fwd), -1, 1));
  s.alpha = Math.atan2(-_vdir.dot(s.up), _vdir.dot(s.fwd));

  // ---------- 沿飛行路徑的加減速（各項分開）----------
  const drag = dragAt(def, speed, s.pos.y);
  const milT = milThrustAt(def, s.pos.y), vTop = vmaxAt(def, s.pos.y);
  // 高空推力衰減：高原起點（預設 24,000 ft）開始逐漸下降，到強制失速高度時，後燃器推力只夠維持約 330 kt 平飛；
  // 爬升曲線是逐漸變平的高原。這段是 Azure Requiem 自己的設計（AC7 在上限之前沒有性能衰退）
  const hA = hPlat, fc = Math.min(1, dragAt(def, 170, hFull) / abThrustAt(def, 170, hFull) * 1.05);
  const altFactor = (s.pos.y <= hA ? 1
    : s.pos.y <= hFull ? 1 - (1 - fc) * Math.pow((s.pos.y - hA) / Math.max(1, hFull - hA), 0.85)
    : fc * Math.exp(-(s.pos.y - hFull) / 500)) * lerp(1, COMMON.altBandThrust, bandK);      // 失速帶內推力再往下掉（暫定）
  let thrust = 0, brake = 0, ab = false;
  if (input.highG) {
    thrust = milT * lerp(1.0, 0.55, hg);
  } else if (input.brake > 0.05 && input.throttle < 0.05) {
    brake = input.brake * def.drag * (6 + 22 * Math.pow(speed / def.cruiseSpeed, 2));
  } else if (input.throttle > 0.05) {
    ab = input.throttle >= 0.9;
    thrust = ab ? abThrustAt(def, speed, s.pos.y) : lerp(0.35, 1, input.throttle / 0.9) * milT;
  } else {
    thrust = clamp(drag + (def.cruiseSpeed - speed) * 0.35, 0, milT);   // 放開扳機：維持巡航速度
  }
  thrust *= altFactor;
  const eb = def.energyBleed;
  const turnDrag = eb * COMMON.turnDrag * speed * s.pathRate * s.pathRate;
  const sa = Math.sin(Math.min(s.aoa, Math.PI / 2));
  const aoaDrag = s.psm === 'active' ? 0 : eb * COMMON.aoaDrag * speed * speed * sa * sa;
  const hgDrag = eb * COMMON.hgDrag * hg * (0.35 + 0.65 * Math.max(0, p));
  // 高空爬升代價：24,000 ft 起，往上爬時需要額外付出速度，越接近實用升限越多（升限時約為重力的 altClimbCost 倍）；
  // 超過實用升限連平飛都維持不住。爬升率因此逐漸變平，而不是靠動能一路衝上去
  const climbK = s.pos.y <= hA ? 0 : Math.min(1.4, (s.pos.y - hA) / Math.max(1, hFull - hA));
  const climbCost = G * COMMON.altClimbCost * climbK * climbK * Math.max(0, _vdir.y);
  // 俯衝加速（依 AC7／AC8）：機鼻朝下時，重力的加速效果會隨時間逐漸加強（倍率每秒增加 = 機型的 SpeedDownerR × diveRamp，最多 diveMax 倍）；
  // 一抬頭就很快退回 1 倍。朝上爬升仍是一般的重力減速
  if (_vdir.y < -0.03) s.diveMul = Math.min(COMMON.diveMax, s.diveMul + def.speedDownerR * COMMON.diveRamp * dt);
  else s.diveMul = damp(s.diveMul, 1, 2.5, dt);
  const grav = -G * _vdir.y * (_vdir.y < 0 ? s.diveMul : 1);
  const overspeed = Math.max(0, speed - vTop) * 0.8;      // 超過極速：阻力急增（AC8 的 SpeedBreak 約比極速高 10%）
  // 46.xx（導演：加減速性能 120%，最高最低速度不變）：推力、阻力、減速板、超速阻力的淨值乘 COMMON.longK（平衡點不動，極速不變）；
  // 轉彎／攻角／High-G 耗能、高空爬升代價、重力不乘（轉彎性能不變）
  let accel = longKOf(def) * (thrust - drag - brake - overspeed) - turnDrag - aoaDrag - hgDrag - climbCost + grav;
  if (s.psm === 'active') accel = thrust * Math.cos(s.aoa) - drag - (pd!.drag * Math.sin(Math.min(s.aoa, Math.PI / 2)) + 6) - G * _vdir.y;
  speed = Math.max(4, speed + accel * dt);
  s.vel.copy(_vdir).multiplyScalar(speed);

  // 失控：升力不足，重力直接作用在速度向量上（俯衝即可恢復速度）
  if (s.stalled) {
    const sf = invLerp(vmin * def.stallBehavior.recoveryFactor, vmin * 0.5, speed);
    s.vel.y -= G * (0.35 + 0.65 * sf) * dt;
  }
  const climbTurbulence = s.psm === 'none' && !s.stalled
    ? invLerp(10 * DEG, 60 * DEG, Math.abs(s.pitchAngle)) * (1 - 0.95 * invLerp(def.cruiseSpeed * 0.9, def.cruiseSpeed * 1.8, speed))
    : 0;
  s.climbBuffetPhase += dt;
  if (climbTurbulence > 0) {
    const phase = s.climbBuffetPhase;
    const deviation = 3 * DEG * climbTurbulence;
    // Tilt the velocity itself so the flight path, climb rate and HUD agree.
    const sideways = Math.sin(phase * 1.05) * Math.cos(phase * 0.31);
    const vertical = Math.sin(phase * 0.79 + 1.1) * 0.58;
    const lateralAngle = deviation * sideways * 0.8;
    const verticalAngle = deviation * vertical;
    s.climbVelocityOffset.copy(s.vel).negate();
    s.vel.applyAxisAngle(s.up, lateralAngle).applyAxisAngle(s.right, verticalAngle);
    s.climbVelocityOffset.add(s.vel);
    s.climbVelocitySample.copy(s.vel);
  }
  s.pos.addScaledVector(s.vel, dt);
  // 絕對天花板（AC7）：看不見的天花板，飛機只能沿著它滑行，速度保留
  if (s.pos.y > hHard) { s.pos.y = hHard; if (s.vel.y > 0) { const sp = s.vel.length(); s.vel.y = 0; if (s.vel.lengthSq() > 1e-6) s.vel.setLength(sp); } }
  s.speed = s.vel.length();
  s.climbRate = s.vel.y;

  // ---------- 顯示／特效用狀態 ----------
  s.afterburner = ab;
  const abHold = input.highG && input.throttle >= 0.9 ? 0.55 : 0;
  s.abVis = damp(s.abVis, s.afterburner ? 1 : abHold, s.afterburner ? (s.abVis > 0.3 ? 5 : 2.4) : 3.2, dt);
  // High-G 的額外視覺仰角（純視覺，疊加在實際攻角與鏡頭落後之上）
  const visTarget = s.highG ? (p >= 0 ? COMMON.hgUpDeg : COMMON.hgDownDeg) * DEG * p : 0;
  s.visPitch = damp(s.visPitch, visTarget, s.highG ? 3.2 : 3 / Math.max(0.05, COMMON.hgRecover), dt);
  s.ctlPitch = damp(s.ctlPitch, p, 12, dt); s.ctlRoll = damp(s.ctlRoll, r, 14, dt); s.ctlYaw = damp(s.ctlYaw, y, 12, dt);
  s.airbrake = damp(s.airbrake, brake > 0 ? input.brake : 0, 8, dt);
  s.throttle = damp(s.throttle, ab ? 1 : clamp(thrust / Math.max(1e-3, milT * altFactor), 0, 1) * 0.8, 5, dt);
  // G 值顯示：與「航跡轉向率 × 速度」成正比，並校正成巡航速度一般全拉桿時等於 maxG
  const gk = (def.maxG - 1) / ((Math.max(1e-4, def.pitchRate * DEG * COMMON.pitchMul) * def.cruiseSpeed) / G);
  s.g = damp(s.g, ((s.pathRate * s.speed) / G) * gk + s.up.y, 10, dt);
  if (def.wingAnimationType === 'variableSweep') {
    // 可變後掠翼：平常依速度後掠；按住減速（L2）或 High-G 轉彎時主動展開
    const open = s.highG || brake > 0.3;      // 第 41.17 版：輕點的減速（AI 的微調）不展開
    s.sweep = damp(s.sweep, open ? 0 : invLerp(kmh(520), kmh(1250), s.speed), open ? 1.1 : 0.8, dt);      // 第 41.17 版：後掠翼的動作放慢（真實的 F-14 由中央大氣資料電腦控制，每秒只轉幾度），不會跟著每次拉桿抖動
  }
}
