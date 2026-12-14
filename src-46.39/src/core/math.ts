import * as THREE from 'three';

export const DEG = Math.PI / 180;
export const G = 9.81;
export const kmh = (v: number) => v / 3.6;        // km/h -> m/s
export const toKmh = (v: number) => v * 3.6;      // m/s -> km/h

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const clamp01 = (v: number) => clamp(v, 0, 1);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const invLerp = (a: number, b: number, v: number) => clamp01((v - a) / (b - a));
export const smooth = (t: number) => t * t * (3 - 2 * t);
/** 與幀率無關的指數逼近 */
export const damp = (cur: number, target: number, rate: number, dt: number) =>
  cur + (target - cur) * (1 - Math.exp(-rate * dt));
export const approach = (cur: number, target: number, maxDelta: number) =>
  cur < target ? Math.min(target, cur + maxDelta) : Math.max(target, cur - maxDelta);
export const wrapAngle = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const randSign = () => (Math.random() < 0.5 ? -1 : 1);

/** 可重現的亂數（地形、雲層用） */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const FORWARD = new THREE.Vector3(0, 0, -1);
export const UP = new THREE.Vector3(0, 1, 0);
export const RIGHT = new THREE.Vector3(1, 0, 0);

/** 把 dir 朝 target 旋轉，最多 maxAngle（弧度）。兩者皆需為單位向量。回傳實際轉角。 */
const _axis = new THREE.Vector3();
const _q = new THREE.Quaternion();
export function rotateToward(dir: THREE.Vector3, target: THREE.Vector3, maxAngle: number): number {
  const d = clamp(dir.dot(target), -1, 1);
  const ang = Math.acos(d);
  if (ang < 1e-5) { dir.copy(target); return 0; }
  const step = Math.min(ang, maxAngle);
  _axis.crossVectors(dir, target);
  if (_axis.lengthSq() < 1e-10) {
    _axis.set(1, 0, 0).cross(dir);
    if (_axis.lengthSq() < 1e-6) _axis.set(0, 1, 0).cross(dir);
  }
  _axis.normalize();
  _q.setFromAxisAngle(_axis, step);
  dir.applyQuaternion(_q).normalize();
  return step;
}

/** 線段 p0→p1 與球 (c, r) 是否相交 */
const _d = new THREE.Vector3();
const _m = new THREE.Vector3();
export function segmentSphere(p0: THREE.Vector3, p1: THREE.Vector3, c: THREE.Vector3, r: number): boolean {
  _d.subVectors(p1, p0);
  _m.subVectors(c, p0);
  const len2 = _d.lengthSq();
  const t = len2 > 0 ? clamp(_m.dot(_d) / len2, 0, 1) : 0;
  _d.multiplyScalar(t).add(p0);
  return _d.distanceToSquared(c) <= r * r;
}

/** 航向：0° = 北 (-Z)，90° = 東 (+X) */
export function headingOf(fwd: THREE.Vector3) {
  let h = Math.atan2(fwd.x, -fwd.z) / DEG;
  if (h < 0) h += 360;
  return h;
}
