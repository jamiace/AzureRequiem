import * as THREE from 'three';
import type { Effects } from './Effects';
import { rand } from '../core/math';
import { surfaceBelow, terrainHeightSigned, TERRAIN, groundHeight } from '../world/terrain';
import { DESTRUCT, DES_FALL, DES_RUBBLE, type DesFoot } from '../world/destruct';
import { T101F, T101_SECS, T101_STOREY } from '../world/t101Fall';
import { bldSmoke } from './bldSmoke';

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
 *   dust()：46.77 起改成 bldSmoke（2 份淺灰：1 份中灰），參數保留不用
 */
//   46.77（導演：建築不要再冒黑煙，灰煙 2：1、淺灰跟中灰）：建築的煙、粉塵一律走 bldSmoke（2 份淺灰：1 份中灰）；dust() 留著名字，參數不再用
function dust(_v: number, _hi: number) { return bldSmoke(); }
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
  /** dust = 46.73：被 101 壓垮（粉塵用米灰／土黃，落地後停留較久） */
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
          const sp = rand(5, 15) * sq, d = bldSmoke();
          fx.smoke.emit(_p, _dir.x * sp, rand(-5, 2), _dir.z * sp, rand(4, 7.5), rand(5, 9) * c.sz, rand(20, 36) * c.sz, d[0], d[1], d[2], c.dust ? rand(0.3, 0.42) : rand(0.42, 0.58), 1.1, 0.9);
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
          const cc = rand(0.86, 0.95), d = c.sea ? null : bldSmoke();      // 海面：白色水霧（不是煙）
          fx.skirt.emit(_p, _dir.x * sp, rand(0.5, 3), _dir.z * sp, rand(5, 9), s0, rand(40, 70) * c.sz, d ? d[0] : cc, d ? d[1] : cc * 0.99, d ? d[2] : cc * 1.03, d ? rand(0.45, 0.6) : rand(0.55, 0.72), 0.9, 0.35);
        }
      }
      // 倒完後：一團慢慢往上飄、散開的粉塵
      if (c.t > T * 0.7 && c.t < T + LT) {
        c.aL += dt * Math.min(26, 4 + 0.45 * f.r) * load * (1 - Math.max(0, c.t - T) / (LT + 0.5));
        while (c.aL >= 1) {
          c.aL -= 1; this.inPt(c, _p);
          _p.y = f.floor + rand(0.02, 0.25) * f.h + 4;
          const cc = rand(0.82, 0.92);
          if (c.dust && !c.sea) {      // 46.73：米灰粉塵，往外擴散
            let dx = _p.x - c.cx, dz = _p.z - c.cz; const L = Math.hypot(dx, dz) || 1, sp = rand(3, 8); dx /= L; dz /= L;
            const d = dust(rand(0.9, 1.04), 0.6);
            fx.smoke.emit(_p, dx * sp, rand(1, 3), dz * sp, rand(9, 13), rand(14, 22) * c.sz, rand(60, 95) * c.sz, d[0], d[1], d[2], rand(0.22, 0.32), 0.7, 1.6);
            continue;
          }
          const d = c.sea ? null : bldSmoke();
          fx.smoke.emit(_p, rand(-3, 3), rand(1, 4), rand(-3, 3), rand(7, 11), rand(14, 22) * c.sz, rand(55, 85) * c.sz, d ? d[0] : cc, d ? d[1] : cc * 0.97, d ? d[2] : cc * 0.97, rand(0.3, 0.42), 0.8, 2.2);
        }
      }
    }
    this.stepChunks(dt);
    this.draw();
  }

  /**
   * 46.77：台北 101 的倒塌特效（漸進式壓垮；時間照 T101F（DESTRUCT.time），和畫面上每一節的姿態同步）：
   *   - 開始的第一刻：受損的樓層（第 f 節）一整圈往外、往下噴出大量粉塵、碎塊、帷幕牆板（導演：一開始倒就要有煙霧土石，不是等落地）
   *   - 每壓垮一層樓（T101_STOREY）：壓垮區一整圈往外噴出的粉塵氣流（WTC 影片裡每層被壓時噴出的白色氣流）＋碎塊＋一兩片帷幕牆板
   *   - 壓垮區持續：一圈濃密的灰白粉塵包住塔身，往外翻滾、往下沉（粉塵比空氣重）；外牆往下掉的碎塊、牆板
   *   - 壓垮區下面：沿外牆往下流的粉塵（掉落的碎屑拖出來的），塔身被一路往下包覆
   *   - 地面：碎塊落地後，貼地往外翻滾擴散的粉塵雲（半徑隨時間變大，最遠約 650 m）；上段碰到底時一大圈往外衝的粉塵
   *   - 塔尖斜下來：底部噴一團粉塵；倒完後瓦礫堆上慢慢往上飄的粉塵（14 秒）
   *   顏色全部走 bldSmoke（2 淺灰：1 中灰）；粒子都用 Effects 既有的粒子池（特效圖層、依距離分層、雲遮擋照 patchFxMaterial），碎塊用同一個 InstancedMesh
   */
  private t1 = { t0: -1, last: -1, st: 0, aE: 0, aC: 0, aF: 0, aB: 0, aL: 0, tg: -1, hit: 0, lean: 0 };
  private t101() {
    const el = T101F.elapsed(), S = this.t1;
    if (el < 0) { S.t0 = -1; return; }
    const t0 = DESTRUCT.t0[T101F.slot];
    if (S.t0 !== t0) { S.t0 = t0; S.last = -1; S.st = 0; S.aE = S.aC = S.aF = S.aB = S.aL = 0; S.tg = -1; S.hit = 0; S.lean = 0; }
    T101F.ensure();
    const fx = this.fx, I = T101F.info, f = T101F.b, prev = S.last, dts = prev < 0 ? 0 : Math.max(0, Math.min(0.25, el - prev));
    S.last = el;
    const ox = T101F.ox, oz = T101F.oz, gy0 = T101F.oy, W = 60, end = T101F.end;
    const going = I.d < I.D - 0.5;
    // ---- 開始的第一刻：受損樓層一整圈噴出
    if (prev < 0 && el < 3) {
      const q = T101_SECS[f], yc = gy0 + q.y0 + q.h * 0.5;
      for (let k = 0; k < 6; k++) { this.t1Ring(ox, oz, W, yc + rand(-0.4, 0.4) * q.h, _p, _dir); fx.fire.emit(_p, _dir.x * 20, rand(-4, 6), _dir.z * 20, rand(0.5, 0.9), rand(20, 30), rand(60, 90), 1, 0.62, 0.3, 0.75, 1); }
      for (let k = 0; k < 120; k++) {
        this.t1Ring(ox, oz, W, yc + rand(-0.5, 0.5) * q.h, _p, _dir); const sp = rand(14, 42), d = bldSmoke();
        fx.smoke.emit(_p, _dir.x * sp, rand(-12, 3), _dir.z * sp, rand(7, 11), rand(14, 26), rand(70, 130), d[0], d[1], d[2], rand(0.34, 0.46), 1.3, -1.5);
      }
      for (let k = 0; k < 90; k++) { this.t1Ring(ox, oz, W, yc + rand(-0.5, 0.5) * q.h, _p, _dir); const sp = rand(14, 40); this.t1Chunk(_p, _dir.x * sp + rand(-4, 4), rand(-10, 8), _dir.z * sp + rand(-4, 4), rand(2.5, 8)); }
      for (let k = 0; k < 14; k++) { this.t1Ring(ox, oz, W, yc + rand(-0.5, 0.5) * q.h, _p, _dir); this.t1Panel(_p, _dir, rand(12, 26)); }
    }
    // ---- 每壓垮一層樓：壓垮區一整圈往外噴
    const nSt = Math.floor((I.crLo + I.crUp) / T101_STOREY), z0 = I.zone0, z1 = Math.max(I.zone0 + 4, I.zone1);
    for (let guard = 0; S.st < nSt && guard < 6; guard++) {
      S.st++;
      const y = z0 + (z1 - z0) * rand(0.15, 0.85), sp0 = 26 + Math.min(30, I.v * 0.4);
      for (let k = 0; k < 9; k++) {
        this.t1Ring(ox, oz, W * 1.05, y + rand(-4, 4), _p, _dir); const sp = sp0 * rand(0.75, 1.3), d = bldSmoke();
        fx.smoke.emit(_p, _dir.x * sp, rand(-5, 2), _dir.z * sp, rand(5.5, 8.5), rand(10, 18), rand(60, 110), d[0], d[1], d[2], rand(0.32, 0.44), 1.6, -1);
      }
      for (let k = 0; k < 3; k++) { this.t1Ring(ox, oz, W, y, _p, _dir); const sp = rand(10, 30); this.t1Chunk(_p, _dir.x * sp, rand(-6, 6), _dir.z * sp, rand(2, 6)); }
      if (S.st % 2 === 0) { this.t1Ring(ox, oz, W, y, _p, _dir); this.t1Panel(_p, _dir, rand(10, 22)); }
    }
    if (S.st < nSt) S.st = nSt;      // 跳太多（暫停、低幀率）就不補
    // ---- 壓垮區持續：灰白粉塵包住塔身（往外翻滾、往下沉）；往下掉的碎塊、牆板
    if (going || el < 1) {
      S.aE += dts * 40;
      while (S.aE >= 1) {
        S.aE -= 1; const y = z0 + (z1 - z0 + 30) * rand(-0.2, 1); this.t1Ring(ox, oz, W * rand(1, 1.4), y, _p, _dir);
        const sp = rand(5, 14), d = bldSmoke();
        fx.smoke.emit(_p, _dir.x * sp, rand(-9, -2), _dir.z * sp, rand(10, 14), rand(40, 60), rand(150, 230), d[0], d[1], d[2], rand(0.28, 0.4), 0.9, -1.2);
      }
      S.aC += dts * 22;
      while (S.aC >= 1) {
        S.aC -= 1; this.t1Ring(ox, oz, W, z0 + (z1 - z0) * rand(0, 1), _p, _dir); const sp = rand(8, 26);
        if (Math.random() < 0.15) this.t1Panel(_p, _dir, sp); else this.t1Chunk(_p, _dir.x * sp, rand(-8, 4), _dir.z * sp, rand(2, 7));
      }
      // 壓垮區下面：沿外牆往下流的粉塵（塔身被一路往下包覆）
      S.aF += dts * 18;
      while (S.aF >= 1) {
        S.aF -= 1; const y = gy0 + 20 + (z0 - gy0 - 20) * Math.sqrt(Math.random()); this.t1Ring(ox, oz, W * rand(1.15, 1.6), y, _p, _dir);
        const d = bldSmoke();
        fx.smoke.emit(_p, _dir.x * rand(2, 6), rand(-14, -5), _dir.z * rand(2, 6), rand(9, 13), rand(35, 55), rand(120, 190), d[0], d[1], d[2], rand(0.22, 0.32), 0.8, -1.5);
      }
    }
    // ---- 地面：碎塊落地後（從受損樓層自由落下的時間），貼地往外翻滾擴散的粉塵雲
    if (S.tg < 0) S.tg = Math.min(6, Math.sqrt(2 * Math.max(50, z0 - gy0) / 9.8) * 0.8);
    if (el > S.tg && el < end + 4) {
      S.aB += dts * 15;
      const R = Math.min(650, 90 + 30 * (el - S.tg));
      while (S.aB >= 1) {
        S.aB -= 1;
        const a = rand(0, 6.283), ca = Math.cos(a), sa = Math.sin(a), r = R * rand(0.45, 1), x = ox + ca * r, z = oz + sa * r, s0 = rand(28, 42), sp = rand(10, 24), d = bldSmoke();
        fx.skirt.emit(_p.set(x, groundHeight(x, z) + s0 * 0.3, z), ca * sp, rand(0.5, 3), sa * sp, rand(9, 13), s0, rand(130, 210), d[0], d[1], d[2], rand(0.4, 0.52), 0.8, 0.3);
      }
    }
    // ---- 上段碰到底：一大圈往外衝的粉塵、往上翻的粉塵、碎塊
    if (!S.hit && I.d >= I.D * 0.985) {
      S.hit = 1;
      if (el < end + 3) {
        const yb = gy0 + 30;
        for (let n = 0; n < 44; n++) {
          const a = n / 44 * 6.283 + rand(-0.07, 0.07), ca = Math.cos(a), sa = Math.sin(a), sp = rand(32, 60), s0 = rand(30, 44), d = bldSmoke();
          fx.skirt.emit(_p.set(ox + ca * 90, yb + s0 * 0.3, oz + sa * 90), ca * sp, rand(0.5, 4), sa * sp, rand(10, 14), s0, rand(180, 260), d[0], d[1], d[2], rand(0.44, 0.56), 0.7, 0.3);
        }
        for (let n = 0; n < 30; n++) { const a = rand(0, 6.283), sp = rand(6, 16), d = bldSmoke(); fx.smoke.emit(_p.set(ox + Math.cos(a) * rand(20, 90), yb + rand(10, 60), oz + Math.sin(a) * rand(20, 90)), Math.cos(a) * sp, rand(10, 26), Math.sin(a) * sp, rand(9, 13), rand(40, 60), rand(150, 240), d[0], d[1], d[2], rand(0.24, 0.34), 1.0, 1.2); }
        for (let n = 0; n < 36; n++) { const a = rand(0, 6.283), sp = rand(10, 34); this.t1Chunk(_p.set(ox + Math.cos(a) * 60, yb + rand(5, 40), oz + Math.sin(a) * 60), Math.cos(a) * sp, rand(6, 24), Math.sin(a) * sp, rand(2.5, 8)); }
      }
    }
    // ---- 塔尖斜下來：底部一團粉塵
    if (!S.lean && I.lean > 0.05) {
      S.lean = 1;
      if (el < end + 3) { T101F.local(13, 0, -T101_SECS[13].h / 2, 0, _c); for (let n = 0; n < 22; n++) { const a = rand(0, 6.283), sp = rand(6, 18), d = bldSmoke(); fx.smoke.emit(_p.set(_c.x + Math.cos(a) * 10, _c.y + rand(0, 15), _c.z + Math.sin(a) * 10), Math.cos(a) * sp, rand(-2, 6), Math.sin(a) * sp, rand(8, 12), rand(20, 32), rand(90, 150), d[0], d[1], d[2], rand(0.3, 0.4), 1.1, 0.4); } }
    }
    // ---- 倒完前後：瓦礫堆上慢慢往上飄、往外擴散的粉塵（到倒完後 14 秒；最後 5 秒漸少）
    if (el > end - 3 && el < end + 14) {
      S.aL += dts * 16 * Math.min(1, (end + 14 - el) / 5);
      while (S.aL >= 1) {
        S.aL -= 1;
        const i = Math.random() < 0.15 ? 0 : 1 + Math.floor(rand(0, 12.999)), bx = T101F.box(i), x = rand(bx[0], bx[1]), z = rand(bx[4], bx[5]);
        let dx = x - ox, dz = z - oz; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
        const d = bldSmoke();
        if (Math.random() < 0.6) {
          const s0 = rand(26, 40), sp = rand(5, 12);
          fx.skirt.emit(_p.set(x, bx[2] + s0 * 0.3, z), dx * sp + rand(-2, 2), rand(0.3, 1.5), dz * sp + rand(-2, 2), rand(10, 14), s0, rand(130, 200), d[0], d[1], d[2], rand(0.34, 0.46), 0.6, 0.3);
        } else {
          const sp = rand(2, 6);
          fx.smoke.emit(_p.set(x, bx[3] + rand(2, 10), z), dx * sp + rand(-2, 2), rand(2, 5), dz * sp + rand(-2, 2), rand(9, 13), rand(30, 50), rand(120, 190), d[0], d[1], d[2], rand(0.14, 0.22), 0.6, 2.2);
        }
      }
    }
  }
  /** 塔身外圈上的一點（中心 (cx, cz)、半寬 W 的方形，世界高度 y）；dir = 往外的水平方向 */
  private t1Ring(cx: number, cz: number, W: number, y: number, out: THREE.Vector3, dir: THREE.Vector3) {
    const a = rand(0, 6.283), ca = Math.cos(a), sa = Math.sin(a), m = Math.max(Math.abs(ca), Math.abs(sa));
    out.set(cx + ca / m * W, y, cz + sa / m * W); dir.set(ca, 0, sa);
  }
  /** 帷幕牆板：一大片薄板（玻璃＋框），往外拋出、翻轉落下 */
  private t1Panel(p: THREE.Vector3, dir: THREE.Vector3, sp: number) {
    const k = rand(6, 12), g = rand(0.32, 0.42);
    this.addChunk(p, dir.x * sp + rand(-3, 3), rand(-4, 6), dir.z * sp + rand(-3, 3), k, k * rand(0.06, 0.1), k * rand(0.6, 0.9), g * 0.88, g * 1.1, g * 1.06);
  }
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
        if (c.acc > 7) { c.acc = 0; const k = c.s.x, d = bldSmoke(); this.fx.smoke.emit(c.p, rand(-1, 1), rand(-1, 1), rand(-1, 1), rand(1.4, 2.4), 2 * k, 7 * k, d[0], d[1], d[2], 0.4, 1.4, 0.6); }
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
