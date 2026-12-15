import * as THREE from 'three';
import type { Effects } from './Effects';
import { rand } from '../core/math';
import { surfaceBelow, terrainHeightSigned, TERRAIN } from '../world/terrain';
import { DES_FALL, DES_RUBBLE, type DesFoot } from '../world/destruct';

/**
 * 第 45.79 版（導演：大樓垮下，倒下的過程要有碎片與土石煙霧）：建築、橋倒塌時的碎片與瓦礫粉塵。
 *   - 碎片：一次繪製的實心石塊（InstancedMesh、不透明、寫深度 → 留在圖層 0 的不透明場景，雲依深度遮擋，不必進特效圖層）。
 *     從正在崩落的那一層外牆剝落、往外飛、被重力拉下、落地彈一下後停住，過一陣子縮小消失；掉進水裡濺起水花。
 *   - 崩落面的粉塵：倒塌過程中，崩落的那一層（高度跟著倒塌進度往下移）沿著外牆一圈往外噴出灰褐色粉塵。
 *   - 底部的瓦礫粉塵雲：從建築底部往外貼地翻滾擴散（skirt 粒子池：畫在爆炸動畫之後，蓋住爆炸看板被地面切出的直線），倒完後還會持續一陣。
 *   - 倒完後：一團慢慢往上飄、散開的粉塵（之後由 GameView 原本的黑灰煙柱接手）。
 *   粒子都用 Effects 既有的粒子池（smoke、skirt：已在特效圖層、依距離分層排序、雲遮擋由 patchFxMaterial 處理）。
 *   效能：同時倒塌的棟數越多，每棟的碎片與粉塵越少（load）；碎片全場最多 CAP 塊（超過時回收最舊的）。數量、速度、大小都是【提案】。
 */
const CAP = 700;
const _p = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();

interface Col { foot: DesFoot; cx: number; cz: number; sz: number; t: number; sea: boolean; chunks: number; made: number; aF: number; aG: number; aL: number }
interface Chunk { p: THREE.Vector3; v: THREE.Vector3; rot: THREE.Euler; w: THREE.Vector3; s: THREE.Vector3; age: number; rest: boolean; hops: number; acc: number; trail: boolean; col: THREE.Color }

export class CollapseFx {
  private mesh: THREE.InstancedMesh;
  private cols: Col[] = [];
  private chunks: Chunk[] = [];
  constructor(scene: THREE.Scene, private fx: Effects) {
    // 不規則的石塊：二十面體的頂點各自亂推（固定亂數，每次一樣），平面著色
    const g0 = new THREE.IcosahedronGeometry(0.5, 0), pa = g0.getAttribute('position') as THREE.BufferAttribute;
    let sd = 7; const rn = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
    const moved = new Map<string, number[]>();
    for (let i = 0; i < pa.count; i++) {
      const key = pa.getX(i).toFixed(3) + ',' + pa.getY(i).toFixed(3) + ',' + pa.getZ(i).toFixed(3);
      let d = moved.get(key); if (!d) moved.set(key, (d = [0.65 + 0.55 * rn(), 0.65 + 0.55 * rn(), 0.65 + 0.55 * rn()]));
      pa.setXYZ(i, pa.getX(i) * d[0], pa.getY(i) * d[1], pa.getZ(i) * d[2]);
    }
    g0.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, flatShading: true });
    this.mesh = new THREE.InstancedMesh(g0, mat, CAP);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.name = 'collapseDebris';
    scene.add(this.mesh);      // 建立時就在場景裡（count = 0）：出擊前的預熱會先編譯好著色器，第一次倒塌不卡
  }
  clear() { this.cols.length = 0; this.chunks.length = 0; this.mesh.count = 0; }

  /** 開始倒塌：foot = 外形（DESTRUCT.foot），pos = 爆點（沒有外形時用） */
  start(foot: DesFoot | null, pos: THREE.Vector3, size: number) {
    const f: DesFoot = foot || { bb: [pos.x - 15 * size, pos.z - 15 * size, pos.x + 15 * size, pos.z + 15 * size], h: 30 * size, r: 15 * size, floor: pos.y, inside: null };
    const cx = (f.bb[0] + f.bb[2]) / 2, cz = (f.bb[1] + f.bb[3]) / 2;
    const sz = Math.min(3.5, Math.max(0.6, f.r / 14));
    const sea = f.floor <= 0.5 && !TERRAIN.flat;
    const load = Math.min(1, 2.5 / (this.cols.length + 1));      // 同時倒塌的棟數多 → 每棟少一點
    const chunks = Math.round(Math.min(90, Math.max(18, 14 + f.r * 1.3 + f.h * 0.3)) * load);
    this.cols.push({ foot: f, cx, cz, sz, t: 0, sea, chunks, made: 0, aF: 0, aG: 0, aL: 0 });
  }

  /** 外形內的隨機一點（最多試 8 次；橋這種斜放的長條外框大半是空的） */
  private inPt(c: Col, out: THREE.Vector3): boolean {
    const b = c.foot.bb;
    for (let k = 0; k < 8; k++) {
      const x = rand(b[0], b[2]), z = rand(b[1], b[3]);
      if (!c.foot.inside || c.foot.inside(x, z)) { out.set(x, 0, z); return true; }
    }
    out.set(c.cx, 0, c.cz); return false;
  }
  /** 外牆上的隨機一點：外形內的一點沿「中心 → 這一點」往外走到出外形為止；回傳往外的水平方向（out.y 不動） */
  private edgePt(c: Col, out: THREE.Vector3, dir: THREE.Vector3) {
    this.inPt(c, out);
    let dx = out.x - c.cx, dz = out.z - c.cz, L = Math.hypot(dx, dz);
    if (L < 0.5) { const a = Math.random() * 6.283; dx = Math.cos(a); dz = Math.sin(a); L = 1; }
    dx /= L; dz /= L; dir.set(dx, 0, dz);
    if (!c.foot.inside) { const b = c.foot.bb; const tx = dx ? ((dx > 0 ? b[2] : b[0]) - c.cx) / dx : 1e9, tz = dz ? ((dz > 0 ? b[3] : b[1]) - c.cz) / dz : 1e9; const t = Math.min(tx, tz); out.set(c.cx + dx * t, 0, c.cz + dz * t); return; }
    const st = Math.max(1.5, Math.hypot(c.foot.bb[2] - c.foot.bb[0], c.foot.bb[3] - c.foot.bb[1]) / 24);
    for (let k = 0; k < 26 && c.foot.inside(out.x, out.z); k++) { out.x += dx * st; out.z += dz * st; }
  }

  update(dt: number) {
    if (dt <= 0) { this.draw(); return; }
    const fx = this.fx, T = DES_FALL;
    for (let i = this.cols.length - 1; i >= 0; i--) {
      const c = this.cols[i], f = c.foot; c.t += dt;
      if (c.t > T + 9) { this.cols.splice(i, 1); continue; }
      const u = Math.min(1, c.t / T), e = u * u * (3 - 2 * u);
      const front = f.floor + f.h * (1 - (1 - DES_RUBBLE) * e);      // 正在崩落的那一層（和 destruct 的著色器一樣：頂點往下壓 0.88 × 進度）
      const sq = Math.sqrt(c.sz), load = Math.min(1, 2.5 / this.cols.length);
      // 碎片：倒塌過程的前九成平均剝落；一開始的兩成是被炸飛的（快）
      const want = Math.min(c.chunks, Math.round(c.chunks * Math.min(1, c.t / (T * 0.9))));
      for (; c.made < want; c.made++) {
        const blast = c.made < c.chunks * 0.2;
        const facade = Math.random() < 0.7;
        if (facade) this.edgePt(c, _p, _dir); else { this.inPt(c, _p); _dir.set(_p.x - c.cx, 0, _p.z - c.cz); if (_dir.lengthSq() < 0.01) _dir.set(1, 0, 0); _dir.normalize(); }
        _p.y = Math.min(f.floor + f.h, Math.max(f.floor + 1, front + rand(-0.08, 0.22) * f.h));
        const sp = (blast ? rand(18, 38) : rand(3, 14)) * sq;
        const slab = Math.random() < 0.14, k = rand(0.8, 2.3) * Math.pow(c.sz, 0.75) * (slab ? 2.6 : 1);
        const g = rand(0.42, 0.66), warm = rand(0.92, 1.0);
        this.addChunk(_p, _dir.x * sp + rand(-3, 3), (blast ? rand(6, 18) : rand(-2, 7)) * sq, _dir.z * sp + rand(-3, 3),
          k, slab ? k * rand(0.25, 0.4) : k * rand(0.55, 1.0), k * rand(0.6, 1.3), g, g * warm * 0.97, g * warm * 0.9);
      }
      // 崩落面的粉塵：沿外牆一圈往外噴（崩落中才有）
      if (c.t < T + 0.3) {
        c.aF += dt * Math.min(110, 16 + 2.2 * f.r) * load;
        while (c.aF >= 1) {
          c.aF -= 1; this.edgePt(c, _p, _dir);
          _p.y = Math.max(f.floor + 2, front + rand(-0.04, 0.12) * f.h);
          const sp = rand(5, 15) * sq, cc = rand(0.5, 0.64);
          fx.smoke.emit(_p, _dir.x * sp, rand(-5, 2), _dir.z * sp, rand(4, 7.5), rand(5, 9) * c.sz, rand(20, 36) * c.sz, cc, cc * 0.95, cc * 0.86, rand(0.5, 0.68), 1.1, 0.9);
        }
      }
      // 底部的瓦礫粉塵雲：往外貼地翻滾擴散（崩落開始一下之後，到倒完再一秒半）
      if (c.t > 0.25 && c.t < T + 1.5) {
        const fall = 1 - 0.55 * Math.min(1, c.t / (T + 1.5));
        c.aG += dt * Math.min(55, 9 + 1.1 * f.r) * load;
        while (c.aG >= 1) {
          c.aG -= 1; this.edgePt(c, _p, _dir);
          const s0 = rand(8, 14) * c.sz, sp = rand(9, 24) * sq * fall;
          _p.set(_p.x - _dir.x * s0 * 0.3, f.floor + s0 * 0.3, _p.z - _dir.z * s0 * 0.3);
          const cc = c.sea ? rand(0.86, 0.95) : rand(0.48, 0.6);
          fx.skirt.emit(_p, _dir.x * sp, rand(0.5, 3), _dir.z * sp, rand(5, 9), s0, rand(40, 70) * c.sz, cc, cc * (c.sea ? 0.99 : 0.93), cc * (c.sea ? 1.03 : 0.8), rand(0.55, 0.72), 0.9, 0.35);
        }
      }
      // 倒完後：一團慢慢往上飄、散開的粉塵
      if (c.t > T * 0.7 && c.t < T + 7) {
        c.aL += dt * Math.min(26, 4 + 0.45 * f.r) * load * (1 - Math.max(0, c.t - T) / 7.5);
        while (c.aL >= 1) {
          c.aL -= 1; this.inPt(c, _p);
          _p.y = f.floor + rand(0.02, 0.25) * f.h + 4;
          const cc = c.sea ? rand(0.82, 0.92) : rand(0.52, 0.64);
          fx.smoke.emit(_p, rand(-3, 3), rand(1, 4), rand(-3, 3), rand(7, 11), rand(14, 22) * c.sz, rand(55, 85) * c.sz, cc, cc * 0.95, cc * 0.86, rand(0.3, 0.42), 0.8, 2.2);
        }
      }
    }
    this.stepChunks(dt);
    this.draw();
  }

  private addChunk(p: THREE.Vector3, vx: number, vy: number, vz: number, sx: number, sy: number, sz: number, r: number, g: number, b: number) {
    let ch: Chunk;
    if (this.chunks.length >= CAP) { ch = this.chunks.shift()!; }      // 全場上限：回收最舊的
    else ch = { p: new THREE.Vector3(), v: new THREE.Vector3(), rot: new THREE.Euler(), w: new THREE.Vector3(), s: new THREE.Vector3(), age: 0, rest: false, hops: 0, acc: 0, trail: false, col: new THREE.Color() };
    ch.p.copy(p); ch.v.set(vx, vy, vz); ch.rot.set(rand(0, 6.28), rand(0, 6.28), rand(0, 6.28)); ch.w.set(rand(-4, 4), rand(-4, 4), rand(-4, 4));
    ch.s.set(sx, sy, sz); ch.age = 0; ch.rest = false; ch.hops = 0; ch.acc = 0; ch.trail = sx > 1.6 && Math.random() < 0.5; ch.col.setRGB(r, g, b);
    this.chunks.push(ch);
  }

  private stepChunks(dt: number) {
    const L = this.chunks;
    for (let i = L.length - 1; i >= 0; i--) {
      const c = L[i]; c.age += dt;
      if (c.age > 18) { L.splice(i, 1); continue; }
      if (c.rest) continue;
      c.v.multiplyScalar(Math.exp(-0.25 * dt)); c.v.y -= 9.8 * dt;
      const ox = c.p.x, oy = c.p.y, oz = c.p.z;
      c.p.addScaledVector(c.v, dt);
      c.rot.x += c.w.x * dt; c.rot.y += c.w.y * dt; c.rot.z += c.w.z * dt;
      // 拖一點粉塵（大塊、飛行中、前三秒）
      if (c.trail && c.age < 3) {
        c.acc += Math.hypot(c.p.x - ox, c.p.y - oy, c.p.z - oz);
        if (c.acc > 7) { c.acc = 0; const k = c.s.x, cc = rand(0.5, 0.6); this.fx.smoke.emit(c.p, rand(-1, 1), rand(-1, 1), rand(-1, 1), rand(1.4, 2.4), 2 * k, 7 * k, cc, cc * 0.95, cc * 0.87, 0.4, 1.4, 0.6); }
      }
      if (c.v.y < 0) {
        const gy = surfaceBelow(c.p.x, c.p.y + 2, c.p.z), half = c.s.y * 0.35;
        if (c.p.y - half <= gy) {
          if (gy <= 0.5 && !TERRAIN.flat && terrainHeightSigned(c.p.x, c.p.z) < 0) {      // 掉進水裡：小水花，石塊沉下去
            const k = c.s.x; this.fx.skirt.emit(_p.set(c.p.x, 1 + k, c.p.z), 0, rand(4, 9) * Math.sqrt(k), 0, rand(1, 1.6), 2 * k, 9 * k, 0.93, 0.96, 1.0, 0.65, 1.6, -9.8);
            L.splice(i, 1); continue;
          }
          c.p.y = gy + half;
          if (c.hops >= 1 || Math.abs(c.v.y) < 3) { c.rest = true; c.v.set(0, 0, 0); }
          else { c.hops++; c.v.y = -c.v.y * 0.25; c.v.x *= 0.45; c.v.z *= 0.45; c.w.multiplyScalar(0.4); }
        }
      }
    }
  }

  private draw() {
    const L = this.chunks, m = this.mesh, ic = m.instanceColor!.array as Float32Array;
    let n = 0;
    for (const c of L) {
      const k = c.age < 15 ? 1 : Math.max(0.01, 1 - (c.age - 15) / 3);      // 最後三秒縮小消失
      _q.setFromEuler(_e.copy(c.rot)); _s.copy(c.s).multiplyScalar(k);
      _m.compose(c.p, _q, _s); m.setMatrixAt(n, _m);
      ic[n * 3] = c.col.r; ic[n * 3 + 1] = c.col.g; ic[n * 3 + 2] = c.col.b;
      n++;
    }
    if (n || m.count) { m.count = n; m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true; }
  }
}
const _dir = new THREE.Vector3();
