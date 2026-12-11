import * as THREE from 'three';
import { DESTRUCT } from './destruct';

/**
 * 45.81（導演回報：有些建築的碰撞會穿透，打不到）：從「畫出來的模型」直接產生碰撞，畫面和碰撞永遠一致。
 *   把網格的每個三角形依 cell/2 的間距撒點，落進水平 cell × cell 公尺的格子，每格記下這一格裡模型的最高點（top）與最低點（bot）。
 *   查詢 (x, z, y)：under（橋、起重機）時 y 低於這一格的最低點 1.5 m 以上 = 從底下穿過（橋面下、懸臂下）；否則回傳 top（和建築一樣當成柱子）。
 *   實心的建築（101、飯店、區域3 地標）不要開 under：模型內部沒有面，那些格子的最低點是屋頂，會被誤當成可以從底下穿過。
 *   可破壞的模型（有 aDes 屬性：槽 + 2、離倒塌基準面的高度）：倒塌時頂高照 DESTRUCT.mul() 降下來（和城市建築一樣）。
 *   【提案】格子 3 m（細的欄杆、桅杆會變成 3 m 寬的柱子，最多胖 1.5 m）。
 */
export class MeshCollider {
  readonly x0: number; readonly z0: number; readonly nx: number; readonly nz: number;
  private top: Float32Array; private bot: Float32Array; private slot: Int32Array; private floor: Float32Array;
  /** 外框 [x0, z0, x1, z1]、最高點 */
  readonly bb: number[]; readonly maxY: number;
  constructor(geos: { g: THREE.BufferGeometry; m?: THREE.Matrix4 }[], readonly cell = 3, opts: { skipPart?: (p: number) => boolean; under?: boolean } = {}) {
    const B = new THREE.Box3(), tb = new THREE.Box3();
    for (const q of geos) { if (!q.g.boundingBox) q.g.computeBoundingBox(); tb.copy(q.g.boundingBox!); if (q.m) tb.applyMatrix4(q.m); B.union(tb); }
    const c = cell;
    this.x0 = Math.floor(B.min.x / c) * c - c; this.z0 = Math.floor(B.min.z / c) * c - c;
    this.nx = Math.max(1, Math.ceil((B.max.x - this.x0) / c) + 2); this.nz = Math.max(1, Math.ceil((B.max.z - this.z0) / c) + 2);
    const N = this.nx * this.nz;
    this.top = new Float32Array(N).fill(-Infinity); this.bot = new Float32Array(N).fill(Infinity);
    this.slot = new Int32Array(N).fill(-1); this.floor = new Float32Array(N);
    this.under = opts.under !== false;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), p = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    let maxY = -Infinity;
    for (const q of geos) {
      const P = q.g.getAttribute('position'), I = q.g.getIndex(), D = q.g.getAttribute('aDes'), PT = q.g.getAttribute('aPart');
      const nt = I ? I.count / 3 : P.count / 3;
      for (let t = 0; t < nt; t++) {
        const i0 = I ? I.getX(t * 3) : t * 3, i1 = I ? I.getX(t * 3 + 1) : t * 3 + 1, i2 = I ? I.getX(t * 3 + 2) : t * 3 + 2;
        if (PT && opts.skipPart && opts.skipPart(Math.round(PT.getX(i0)))) continue;
        a.fromBufferAttribute(P, i0); b.fromBufferAttribute(P, i1); d.fromBufferAttribute(P, i2);
        if (q.m) { a.applyMatrix4(q.m); b.applyMatrix4(q.m); d.applyMatrix4(q.m); }
        // 可破壞：槽與倒塌基準面（頂點高度 − 離基準面的高度）
        let s = -1, fl = 0;
        if (D) { const sx = D.getX(i0); if (sx > 1.5) { s = Math.round(sx) - 2; fl = a.y - D.getY(i0); } }
        const L = Math.max(a.distanceTo(b), b.distanceTo(d), d.distanceTo(a)), n = Math.max(1, Math.ceil(L / (c * 0.5)));
        e1.subVectors(b, a); e2.subVectors(d, a);
        for (let u = 0; u <= n; u++) for (let v = 0; v <= n - u; v++) {
          const fu = u / n, fv = v / n;
          p.copy(a).addScaledVector(e1, fu).addScaledVector(e2, fv);
          const gx = Math.floor((p.x - this.x0) / c), gz = Math.floor((p.z - this.z0) / c);
          if (gx < 0 || gz < 0 || gx >= this.nx || gz >= this.nz) continue;
          const k = gz * this.nx + gx;
          if (p.y > this.top[k]) { this.top[k] = p.y; if (s >= 0) { this.slot[k] = s; this.floor[k] = fl; } else this.slot[k] = -1; }
          if (p.y < this.bot[k]) this.bot[k] = p.y;
          if (p.y > maxY) maxY = p.y;
        }
      }
    }
    this.maxY = maxY;
    this.bb = [this.x0, this.z0, this.x0 + this.nx * c, this.z0 + this.nz * c];
  }
  private under: boolean;
  /**
   * (x, z) 這一格的頂高；y 有給而且在這一格模型的底下 1.5 m 以上（橋面下、懸臂下）→ -Infinity。沒有模型的格子 → -Infinity
   */
  at(x: number, z: number, y = Infinity): number {
    const gx = Math.floor((x - this.x0) / this.cell), gz = Math.floor((z - this.z0) / this.cell);
    if (gx < 0 || gz < 0 || gx >= this.nx || gz >= this.nz) return -Infinity;
    const k = gz * this.nx + gx, t = this.top[k];
    if (t === -Infinity) return -Infinity;
    if (this.under && y < this.bot[k] - 1.5) return -Infinity;
    const s = this.slot[k];
    if (s < 0) return t;
    const K = DESTRUCT.K(s);
    if (K <= 0) return t;
    const fl = this.floor[k];
    return fl + (t - fl) * DESTRUCT.mul(s);
  }
  /** 測試用：有模型的格子數 */
  cells(): number { let n = 0; for (let i = 0; i < this.top.length; i++) if (this.top[i] > -Infinity) n++; return n; }
}

/**
 * 45.81：粗格子（128 m）的「這一格固定物件最高到哪裡」。子彈、飛彈、飛機每一步的線段只要整段都比經過的格子最高點還高，就不必逐段細查（省時間）；
 *   比較低時才沿線段每 STEP 公尺查一次碰撞（一步飛 20 多公尺的子彈不會跳過一棟 10 m 寬的透天厝）。
 */
export const STRUCT_CELL = 128;
const SMAX = new Map<number, number>();
export function structAdd(x0: number, z0: number, x1: number, z1: number, top: number) {
  for (let a = Math.floor(x0 / STRUCT_CELL); a <= Math.floor(x1 / STRUCT_CELL); a++) for (let b = Math.floor(z0 / STRUCT_CELL); b <= Math.floor(z1 / STRUCT_CELL); b++) {
    const k = a * 65536 + b, v = SMAX.get(k);
    if (v === undefined || top > v) SMAX.set(k, top);
  }
}
export function structClear() { SMAX.clear(); }
/** 線段 (ax, az) → (bx, bz) 經過的粗格子裡最高的固定物件頂高（沒有 = -Infinity） */
export function structMaxAlong(ax: number, az: number, bx: number, bz: number): number {
  if (!SMAX.size) return -Infinity;
  const x0 = Math.floor(Math.min(ax, bx) / STRUCT_CELL), x1 = Math.floor(Math.max(ax, bx) / STRUCT_CELL);
  const z0 = Math.floor(Math.min(az, bz) / STRUCT_CELL), z1 = Math.floor(Math.max(az, bz) / STRUCT_CELL);
  let m = -Infinity;
  for (let a = x0; a <= x1; a++) for (let b = z0; b <= z1; b++) { const v = SMAX.get(a * 65536 + b); if (v !== undefined && v > m) m = v; }
  return m;
}
