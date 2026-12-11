import * as THREE from 'three';
import type { Effects } from './Effects';
import { rand } from '../core/math';
import { surfaceBelow, terrainHeightSigned, TERRAIN, groundHeight } from '../world/terrain';
import { DESTRUCT, DES_FALL, DES_RUBBLE, type DesFoot } from '../world/destruct';
import { T101F, T101F_T, T101_SECS, T101_NSEC } from '../world/t101Fall';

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
/** 46.68：101 倒塌一次要幾百塊（700 → 1200） */
const CAP = 1200;
/**
 * 46.72（導演：101 倒完瓦礫上空是兩大團黑色不透明的煙，像火場黑煙，不像建築粉塵）：101 的粉塵改用米灰／黃白色，單顆更透明。
 *   原因：101 的粉塵是中性灰（0.5～0.64），單顆不透明度 0.5～0.7、直徑 110～290 m，倒完時在瓦礫上疊幾十層 → 一整團不透明的深灰，
 *   逆光（煙的背光面只有約 0.76 的亮度）再乘上去，看起來就是黑的；塔底那條 14 秒的煙尾又有一半是黑煙（0.17）。
 *   dust(v, hi)：v = 明暗（0.85～1.05），hi = 0 貼地較深的土黃、1 高處較白的米白；結果放在 _dc
 */
const _dc = [0, 0, 0];
function dust(v: number, hi: number) { _dc[0] = (0.8 + 0.1 * hi) * v; _dc[1] = (0.74 + 0.12 * hi) * v; _dc[2] = (0.61 + 0.19 * hi) * v; return _dc; }
const _p = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();

interface Col { foot: DesFoot; cx: number; cz: number; sz: number; t: number; sea: boolean; chunks: number; made: number; aF: number; aG: number; aL: number; dust: boolean }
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
  clear() { this.cols.length = 0; this.chunks.length = 0; this.mesh.count = 0; this.t1.t0 = -1; }

  /** 開始倒塌：foot = 外形（DESTRUCT.foot），pos = 爆點（沒有外形時用） */
  /** dust = 46.xx：被 101 壓垮（粉塵用米灰／土黃，落地後停留較久） */
  start(foot: DesFoot | null, pos: THREE.Vector3, size: number, dust = false) {
    const f: DesFoot = foot || { bb: [pos.x - 15 * size, pos.z - 15 * size, pos.x + 15 * size, pos.z + 15 * size], h: 30 * size, r: 15 * size, floor: pos.y, inside: null };
    const cx = (f.bb[0] + f.bb[2]) / 2, cz = (f.bb[1] + f.bb[3]) / 2;
    const sz = Math.min(3.5, Math.max(0.6, f.r / 14));
    const sea = f.floor <= 0.5 && !TERRAIN.flat;
    const load = Math.min(1, 2.5 / (this.cols.length + 1));      // 同時倒塌的棟數多 → 每棟少一點
    const chunks = Math.round(Math.min(90, Math.max(18, 14 + f.r * 1.3 + f.h * 0.3)) * load);
    this.cols.push({ foot: f, cx, cz, sz, t: 0, sea, chunks, made: 0, aF: 0, aG: 0, aL: 0, dust });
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
    this.t101();
    const fx = this.fx, T = DES_FALL;
    for (let i = this.cols.length - 1; i >= 0; i--) {
      const c = this.cols[i], f = c.foot; c.t += dt;
      const LT = c.dust ? 14 : 7;      // 倒完後的粉塵停留秒數（101 壓垮的：約 14 秒）
      if (c.t > T + LT + 2) { this.cols.splice(i, 1); continue; }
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
          const sp = rand(5, 15) * sq, cc = rand(0.5, 0.64), d = c.dust ? dust(rand(0.88, 1.04), 0.5) : null;
          fx.smoke.emit(_p, _dir.x * sp, rand(-5, 2), _dir.z * sp, rand(4, 7.5), rand(5, 9) * c.sz, rand(20, 36) * c.sz, d ? d[0] : cc, d ? d[1] : cc * 0.95, d ? d[2] : cc * 0.86, d ? rand(0.3, 0.42) : rand(0.5, 0.68), 1.1, 0.9);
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
          const cc = c.sea ? rand(0.86, 0.95) : rand(0.48, 0.6), d = c.dust && !c.sea ? dust(rand(0.88, 1.02), 0) : null;
          fx.skirt.emit(_p, _dir.x * sp, rand(0.5, 3), _dir.z * sp, rand(5, 9), s0, rand(40, 70) * c.sz, d ? d[0] : cc, d ? d[1] : cc * (c.sea ? 0.99 : 0.93), d ? d[2] : cc * (c.sea ? 1.03 : 0.8), d ? rand(0.45, 0.58) : rand(0.55, 0.72), 0.9, 0.35);
        }
      }
      // 倒完後：一團慢慢往上飄、散開的粉塵
      if (c.t > T * 0.7 && c.t < T + LT) {
        c.aL += dt * Math.min(26, 4 + 0.45 * f.r) * load * (1 - Math.max(0, c.t - T) / (LT + 0.5));
        while (c.aL >= 1) {
          c.aL -= 1; this.inPt(c, _p);
          _p.y = f.floor + rand(0.02, 0.25) * f.h + 4;
          const cc = c.sea ? rand(0.82, 0.92) : rand(0.52, 0.64);
          if (c.dust && !c.sea) {      // 46.xx：米灰粉塵，往外擴散
            let dx = _p.x - c.cx, dz = _p.z - c.cz; const L = Math.hypot(dx, dz) || 1, sp = rand(3, 8); dx /= L; dz /= L;
            const d = dust(rand(0.9, 1.04), 0.6);
            fx.smoke.emit(_p, dx * sp, rand(1, 3), dz * sp, rand(9, 13), rand(14, 22) * c.sz, rand(60, 95) * c.sz, d[0], d[1], d[2], rand(0.22, 0.32), 0.7, 1.6);
            continue;
          }
          fx.smoke.emit(_p, rand(-3, 3), rand(1, 4), rand(-3, 3), rand(7, 11), rand(14, 22) * c.sz, rand(55, 85) * c.sz, cc, cc * 0.95, cc * 0.86, rand(0.3, 0.42), 0.8, 2.2);
        }
      }
    }
    this.stepChunks(dt);
    this.draw();
  }

  /**
   * 46.68：台北 101 的倒塌特效（不靠 bldCollapse 事件：核爆不發事件，101 也要有）。時間照 T101F（DESTRUCT.time），和畫面上每一節的姿態同步：
   *   - 開始：斷裂線上兩團爆炸、一圈往外噴的碎塊與粉塵
   *   - 傾倒中：斷裂線（鉸點那一圈）持續噴粉塵、掉碎塊
   *   - 解體：上段各節的接縫各噴一圈粉塵與碎塊
   *   - 落下中：每一節表面拖出粉塵、掉碎塊（碎塊帶著那一節的速度）
   *   - 落地：貼地往外翻滾的大片塵土（skirt）、往上衝的粉塵、往上噴的碎塊
   *   - 下段每壓垮一節：那一層一圈往外噴的粉塵與碎塊
   *   - 整段期間：底部往外擴散的粉塵雲（半徑隨時間變大）；倒完後瓦礫堆上慢慢往上飄的粉塵
   *   數量、大小、顏色都是【提案】；粒子都用 Effects 既有的粒子池（特效圖層、依距離分層、雲遮擋照 patchFxMaterial），碎塊用同一個 InstancedMesh
   */
  private t1 = { t0: -1, last: -1, land: new Uint8Array(T101_NSEC), crush: new Uint8Array(T101_NSEC), sep: 0, aH: 0, aB: 0, aL: 0, aT: new Float64Array(T101_NSEC) };
  private t101() {
    const el = T101F.elapsed(), S = this.t1
    if (el < 0) { S.t0 = -1; return; }
    const t0 = DESTRUCT.t0[T101F.slot];
    if (S.t0 !== t0) { S.t0 = t0; S.last = -1; S.land.fill(0); S.crush.fill(0); S.sep = 0; S.aH = S.aB = S.aL = 0; S.aT.fill(0); }
    T101F.ensure();
    const fx = this.fx, T = T101F_T, b = T101F.b, prev = S.last, dts = prev < 0 ? 0 : Math.max(0, Math.min(0.25, el - prev));
    S.last = el;
    const fresh = (te: number) => el >= te && el - te < 3;      // 事件剛發生（太久以前的就不補放）
    // 開始
    if (prev < 0 && el < 3) {
      for (let k = 0; k < 2; k++) { this.t1Rim(b, -1, k ? 0.5 : -0.5, _p, _dir); fx.explosion(_p, 2.6); }
      for (let k = 0; k < 60; k++) { this.t1Rim(b, -1, rand(-1, 1), _p, _dir); const sp = rand(18, 45); this.t1Chunk(_p, _dir.x * sp, rand(-4, 14), _dir.z * sp, rand(2.5, 8)); }
      for (let k = 0; k < 40; k++) { this.t1Rim(b, -1, rand(-1, 1), _p, _dir); const sp = rand(10, 26), d = dust(rand(0.88, 1.04), 0.6); fx.smoke.emit(_p, _dir.x * sp, rand(-3, 4), _dir.z * sp, rand(6, 9), rand(14, 24), rand(60, 110), d[0], d[1], d[2], rand(0.32, 0.44), 1.1, 0.8); }
    }
    // 傾倒中：斷裂線
    if (el < T.TILT + 0.5) {
      S.aH += dts * 34;
      while (S.aH >= 1) {
        S.aH -= 1; this.t1Rim(b, -1, rand(-1, 1), _p, _dir);
        const sp = rand(6, 18), d = dust(rand(0.88, 1.04), 0.6);
        fx.smoke.emit(_p, _dir.x * sp, rand(-6, 1), _dir.z * sp, rand(6, 9.5), rand(12, 20), rand(50, 95), d[0], d[1], d[2], rand(0.3, 0.42), 1.1, 0.6);
        if (Math.random() < 0.3) this.t1Chunk(_p, _dir.x * rand(3, 12), rand(-2, 4), _dir.z * rand(3, 12), rand(2, 6));
      }
    }
    // 解體：上段各節的接縫
    if (!S.sep && el >= T.TILT) {
      S.sep = 1;
      if (fresh(T.TILT)) for (let i = b + 1; i < T101_NSEC; i++) for (let k = 0; k < 14; k++) {
        this.t1Rim(i, -1, rand(-1, 1), _p, _dir); const sp = rand(8, 22), d = dust(rand(0.88, 1.04), 0.7);
        fx.smoke.emit(_p, _dir.x * sp, rand(-4, 3), _dir.z * sp, rand(6, 9), rand(10, 18), rand(45, 85), d[0], d[1], d[2], rand(0.3, 0.4), 1.1, 0.5);
        if (k % 2 === 0) this.t1Chunk(_p, _dir.x * sp + this.t1V(i, 0, 0), rand(-2, 6) + this.t1V(i, 0, 1), _dir.z * sp + this.t1V(i, 0, 2), rand(2.5, 7));
      }
    }
    // 上段：落下中拖粉塵、掉碎塊；落地
    for (let i = b; i < T101_NSEC; i++) {
      const q = T101_SECS[i], tl = T.TILT + T101F.tauL[i], big = Math.max(q.hw, q.h / 2) / 55;
      if (el >= T.TILT && el < tl) {
        S.aT[i] += dts * (6 + 10 * big);
        while (S.aT[i] >= 1) {
          S.aT[i] -= 1;
          T101F.local(i, rand(-1, 1) * q.hw, rand(-1, 1) * q.h / 2, rand(-1, 1) * q.hd, _p);
          const d = dust(rand(0.9, 1.05), 0.8), tau = el - T.TILT;
          fx.smoke.emit(_p, this.t1V(i, tau, 0) * 0.15, this.t1V(i, tau, 1) * 0.15, this.t1V(i, tau, 2) * 0.15, rand(5, 8), rand(10, 18) * Math.max(0.5, big), rand(40, 80) * Math.max(0.5, big), d[0], d[1], d[2], rand(0.24, 0.36), 1.4, 0.4);
          if (Math.random() < 0.3) this.t1Chunk(_p, this.t1V(i, tau, 0) * 0.8 + rand(-6, 6), this.t1V(i, tau, 1) * 0.8 + rand(-4, 4), this.t1V(i, tau, 2) * 0.8 + rand(-6, 6), rand(2, 6));
        }
      }
      if (!S.land[i] && el >= tl) {
        S.land[i] = 1;
        if (!fresh(tl)) continue;
        T101F.center(i, _c);
        const bx = T101F.box(i), rx = (bx[1] - bx[0]) / 2, rz = (bx[5] - bx[4]) / 2, R = Math.max(rx, rz), gy = bx[2], k = Math.max(0.45, Math.min(1.6, R / 70));
        for (let n = 0; n < 30; n++) {
          const a = n / 30 * 6.283 + rand(-0.1, 0.1), ca = Math.cos(a), sa = Math.sin(a), sp = rand(22, 48) * k, s0 = rand(22, 34) * k;
          const d = dust(rand(0.88, 1.02), 0);
          fx.skirt.emit(_p.set(_c.x + ca * rx * 0.8, gy + s0 * 0.3, _c.z + sa * rz * 0.8), ca * sp, rand(0.5, 4), sa * sp, rand(8, 12), s0, rand(120, 200) * k, d[0], d[1], d[2], rand(0.46, 0.58), 0.8, 0.3);
        }
        for (let n = 0; n < 16; n++) { const a = rand(0, 6.283), sp = rand(4, 12), d = dust(rand(0.9, 1.05), 0.75); fx.smoke.emit(_p.set(_c.x + rand(-rx, rx) * 0.7, gy + rand(5, 30), _c.z + rand(-rz, rz) * 0.7), Math.cos(a) * sp, rand(8, 22) * k, Math.sin(a) * sp, rand(8, 12), rand(30, 50) * k, rand(110, 180) * k, d[0], d[1], d[2], rand(0.2, 0.32), 1.0, 1.5); }
        for (let n = 0; n < 28; n++) { const a = rand(0, 6.283), sp = rand(8, 30); this.t1Chunk(_p.set(_c.x + rand(-rx, rx) * 0.8, gy + rand(4, 20), _c.z + rand(-rz, rz) * 0.8), Math.cos(a) * sp, rand(8, 30), Math.sin(a) * sp, rand(2.5, 9) * Math.min(1.3, k + 0.3)); }
        for (let n = 0; n < 5; n++) {
          fx.fire.emit(_p.set(_c.x + rand(-rx, rx) * 0.5, gy + rand(5, 25), _c.z + rand(-rz, rz) * 0.5), rand(-5, 5), rand(2, 8), rand(-5, 5), rand(0.5, 0.9), rand(20, 40) * k, rand(50, 90) * k, 1, 0.6, 0.25, 0.8, 1);
          const c = rand(0.16, 0.24); fx.smoke.emit(_p, rand(-2, 2), rand(4, 8), rand(-2, 2), rand(4, 6), rand(8, 12), rand(26, 40), c, c * 0.97, c * 0.94, rand(0.3, 0.4), 1.0, 2);      // 46.72：黑煙只在起火點、小團
        }
      }
    }
    // 下段：每壓垮一節
    for (let i = 0; i < b; i++) {
      if (S.crush[i] || el < T101F.crushT[i]) continue;
      S.crush[i] = 1;
      if (!fresh(T101F.crushT[i])) continue;
      const n = i === 0 ? 36 : 30;
      for (let k = 0; k < n; k++) {
        this.t1Rim(i, 1, rand(-1, 1), _p, _dir); const sp = rand(10, 28), d = dust(rand(0.88, 1.04), 0.4);
        fx.smoke.emit(_p, _dir.x * sp, rand(-6, 2), _dir.z * sp, rand(6, 9), rand(14, 22), rand(60, 110), d[0], d[1], d[2], rand(0.32, 0.44), 1.1, 0.6);
        if (k % 2 === 0) this.t1Chunk(_p, _dir.x * sp * 0.8, rand(2, 10), _dir.z * sp * 0.8, rand(2.5, 7));
      }
    }
    // 底部往外擴散的粉塵雲（傾倒的後半到倒完後 4 秒）
    if (el > T.TILT * 0.5 && el < T101F.end + 4) {
      S.aB += dts * 16;
      const R = Math.min(520, 90 + 35 * Math.max(0, el - T.TILT * 0.5));
      while (S.aB >= 1) {
        S.aB -= 1;
        const a = rand(0, 6.283), ca = Math.cos(a), sa = Math.sin(a), r = R * rand(0.5, 1), x = T101F.ox + ca * r, z = T101F.oz + sa * r, s0 = rand(28, 42), sp = rand(10, 24), d = dust(rand(0.88, 1.02), 0.1);
        fx.skirt.emit(_p.set(x, groundHeight(x, z) + s0 * 0.3, z), ca * sp, rand(0.5, 3), sa * sp, rand(9, 13), s0, rand(130, 210), d[0], d[1], d[2], rand(0.38, 0.5), 0.8, 0.3);
      }
    }
    // 倒完後：瓦礫堆上慢慢往上飄的粉塵（12 秒）
    // 46.xx（實機：26 秒後地面就沒有粉塵了）：從上半截落地起到倒完後 14 秒，加量、加濃；最後 5 秒漸少（粒子本身壽命 9～14 秒，之後慢慢淡出）
    let tL0 = 1e9; for (let i = b; i < T101_NSEC; i++) tL0 = Math.min(tL0, T.TILT + T101F.tauL[i]);
    if (el > Math.min(tL0, T101F.end - 2) && el < T101F.end + 14) {
      S.aL += dts * 16 * Math.min(1, (T101F.end + 14 - el) / 5);
      while (S.aL >= 1) {
        S.aL -= 1;
        // 46.72：一半是貼地往外擴散的塵土（底部最濃），一半是往上、往外翻滾的淡粉塵（越高越白、越淡）
        const i = Math.floor(rand(0, T101_NSEC - 0.001)), bx = T101F.box(i), x = rand(bx[0], bx[1]), z = rand(bx[4], bx[5]);
        let dx = x - T101F.ox, dz = z - T101F.oz; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
        if (Math.random() < 0.6) {
          const d = dust(rand(0.88, 1.02), 0.15), s0 = rand(26, 40), sp = rand(5, 12);
          fx.skirt.emit(_p.set(x, bx[2] + s0 * 0.3, z), dx * sp + rand(-2, 2), rand(0.3, 1.5), dz * sp + rand(-2, 2), rand(10, 14), s0, rand(130, 200), d[0], d[1], d[2], rand(0.34, 0.46), 0.6, 0.3);
        } else {
          const d = dust(rand(0.92, 1.05), 1), sp = rand(2, 6);
          fx.smoke.emit(_p.set(x, bx[3] + rand(2, 10), z), dx * sp + rand(-2, 2), rand(2, 5), dz * sp + rand(-2, 2), rand(9, 13), rand(30, 50), rand(120, 190), d[0], d[1], d[2], rand(0.12, 0.2), 0.6, 2.2);
        }
      }
    }
  }
  /** 第 i 節目前姿態的一圈外緣上的一點：side = -1 底面、1 頂面；f = 沿外緣的位置（-1～1）；dir = 往外的水平方向 */
  private t1Rim(i: number, side: number, f: number, out: THREE.Vector3, dir: THREE.Vector3) {
    const q = T101_SECS[i], a = (f + 1) * Math.PI, ca = Math.cos(a), sa = Math.sin(a), m = Math.max(Math.abs(ca), Math.abs(sa));
    T101F.local(i, ca / m * q.hw, side * q.h / 2, sa / m * q.hd, out);
    T101F.center(i, _c); dir.set(out.x - _c.x, 0, out.z - _c.z); if (dir.lengthSq() < 1e-4) dir.set(1, 0, 0); dir.normalize();
  }
  /** 上段第 i 節分開後 tau 秒的速度（第 k 軸） */
  private t1V(i: number, tau: number, k: number) { return T101F.vel(i, tau, k); }
  private t1Chunk(p: THREE.Vector3, vx: number, vy: number, vz: number, k: number) {
    const glass = Math.random() < 0.35, g = glass ? rand(0.3, 0.4) : rand(0.42, 0.62);
    this.addChunk(p, vx, vy, vz, k, k * rand(0.45, 1), k * rand(0.6, 1.3), glass ? g * 0.85 : g, glass ? g * 1.12 : g * 0.97, glass ? g * 1.08 : g * 0.9);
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
const _dir = new THREE.Vector3(), _c = new THREE.Vector3();
