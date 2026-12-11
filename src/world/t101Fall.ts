import * as THREE from 'three';
import { DESTRUCT } from './destruct';
import { groundHeight } from './terrain';
import { structAdd } from './meshCollider';

/**
 * 46.xx（導演：「101倒塌竟然是原地摺疊起來??? 你搞笑」）：台北 101 自己的倒塌（不再用一般建築「頂點往下壓」的倒法）。
 *   塔分成 14 節（T101_SECS：裙樓、基座兩節、八節、91–101 樓、屋頂、塔尖），每一節是一個剛體，姿態 =（質心位置、繞倒向水平軸的轉角 φ、繞倒向的翻滾 ψ、壓扁 s、攤開 e）。
 *   1. 傾倒（0 → T_TILT 秒）：斷裂節（被打最多的高度）以上整段繞「受損那一側外牆的斷裂線」往受損方向倒，φ 加速到 PHI_TILT。
 *   2. 解體（T_TILT 起）：上段各節分開，各自照分開那一刻的速度（轉動的切線速度 ＋ 往外推）做拋體落下、繼續翻轉（每節翻轉速度不同）。
 *      落地（預先算好落地時間）後 SETTLE 秒內：往前滑一段、翻成平躺、在世界座標的垂直方向壓扁成瓦礫（S_UP），底面一直貼著地面（groundHeight）。
 *      落地時壓垮底下的城市建築（DESTRUCT.crush）。
 *   3. 下段（斷裂節以下）：從上往下一節一節壓垮（每節 CRUSH_DT 秒後換下一節），壓到 S_LO、往外攤開；裙樓被落下的碎塊砸垮。
 *   著色器（T101_VERT_*）與碰撞（top）用同一組矩陣：畫面和碰撞一致。碰撞每節用外接的定向方塊（OBB）。
 *
 * 時間【提案】：真實 508 m 的塔，上段自由落下約 10 s，整個倒完約 10～20 s；地圖是 2 倍（塔高 1,016 m），自由落下時間 ×√2（從 1,000 m 落下約 14 s），
 *   傾倒 6 s ＋ 落下約 8～13 s ＋ 平躺壓扁 2.4 s，整個約 18～23 s（換回真實尺寸約 13～16 s）。
 */
export const T101F_K = 2;
const K = T101F_K;
/**
 * 一節：底面高度 y0、高 h、半寬（x）hw、半深（z）hd、中心的 z 偏移 cz（局部座標：地面中心 = 原點、已乘 K）；
 *   oct：塔身的平面是四角內凹的方形（t101Outline），碰撞再切掉四個角：|x| + |z| ≤ oct × hw（外形的角 (1, 0.76)、(0.88, 0.88) 剛好在線上）
 */
export interface T101Sec { y0: number; h: number; hw: number; hd: number; cz: number; oct?: number; tb?: number[] }
/*   tb：碰撞再加一組斜面：半寬 ≤ 底面 tb[0] → 頂面 tb[1] 線性變化（基座往上收、八節往外展開；往上一階階收的節取包住每一階的斜線），x、z 都是 */
const SEC_H = 33.6 * K, BODY0 = 110 * K;
export const T101_SECS: T101Sec[] = [
  { y0: 0, h: 40 * K, hw: 75 * K, hd: 45 * K, cz: 40 * K },      // 0 裙樓
  { y0: 0, h: 55 * K, hw: 31 * K, hd: 31 * K, cz: 0, oct: 1.76, tb: [31 * K, 28 * K] },            // 1 基座下半
  { y0: 55 * K, h: 55 * K, hw: 28 * K, hd: 28 * K, cz: 0, oct: 1.76, tb: [28 * K, 26.5 * K] },       // 2 基座上半（含如意圓飾：頂面附近凸出到 26.4 × K）
  ...Array.from({ length: 8 }, (_, i) => ({ y0: BODY0 + i * SEC_H, h: SEC_H, hw: 27.6 * K, hd: 27.6 * K, cz: 0, oct: 1.76, tb: [23 * K, 27.8 * K] })),      // 3–10 八節
  { y0: BODY0 + 8 * SEC_H, h: 438 * K - (BODY0 + 8 * SEC_H), hw: 20.5 * K, hd: 20.5 * K, cz: 0, oct: 1.76, tb: [48.9, 22.2] },      // 11 91–101 樓（三階往上收：斜線過 (34 m, 41.2)、(118 m, 22.2)）
  { y0: 438 * K, h: 18 * K, hw: 8 * K, hd: 8 * K, cz: 0, tb: [27, 9] },        // 12 屋頂機房＋塔尖底座（到 456 m；斜線過 (22 m, 16)、(36 m, 9)）
  { y0: 456 * K, h: 52 * K, hw: 2.6 * K, hd: 2.6 * K, cz: 0, tb: [12, 0.7] },    // 13 塔尖（斜線過上面那圈環 (62.4 m, 5.2) 和尖端）
];
export const T101_NSEC = T101_SECS.length;
/** 斷裂節的範圍（八節裡；至少留 5 節在上段倒下） */
const B_MIN = 3, B_MAX = 9;
export const T101F_T = { TILT: 7, PHI_TILT: 0.35, DRAG: 0.06, SETTLE: 2.4, SLIDE: 0.35, S_UP: 0.22, E_UP: 1.12, S_LO: 0.13, E_LO: 1.2, CRUSH_DT: 1.2, CRUSH_DUR: 1.5, POD_T: 1.5, POD_DUR: 3, S_POD: 0.3, G: 9.8, EPS: 0.4 };

const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _ax = new THREE.Vector3();
/** 一節目前的姿態（質心相對原點、3×3 = 壓扁 × 旋轉，行優先） */
interface Pose { cx: number; cy: number; cz: number; a: Float64Array }
/** 碰撞的方塊往外多 0.3 m（頂點剛好在方塊的角、邊上時，垂直線只擦過一點，浮點誤差會漏掉） */
const PAD = 0.3;
/**
 * 每節碰撞外形的半空間（方塊座標，原點 = 質心）：c · q ≤ lim，每 4 個數一條。上下兩面；x、z 四面（有 tb 時半寬照高度線性變化）；oct 的四個切角
 */
const HS: Float64Array[] = T101_SECS.map((q) => {
  const L: number[] = [], h2 = q.h / 2, P = PAD;
  L.push(0, 1, 0, h2 + P, 0, -1, 0, h2 + P);
  L.push(1, 0, 0, q.hw + P, -1, 0, 0, q.hw + P, 0, 0, 1, q.hd + P, 0, 0, -1, q.hd + P);
  const a = q.tb ? (q.tb[0] + q.tb[1]) / 2 : 0, b = q.tb ? (q.tb[1] - q.tb[0]) / q.h : 0;      // 半寬 = a + b · qy
  if (q.tb) for (const [cx, cz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) L.push(cx, -b, cz, a + P);
  if (q.oct) for (const [cx, cz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { L.push(cx, 0, cz, q.oct * q.hw + P * 1.42); if (q.tb) L.push(cx, -q.oct * b, cz, q.oct * a + P * 1.42); }
  return Float64Array.from(L);
});
const CORNERS: number[][] = [];
for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) { const nz = (x ? 1 : 0) + (y ? 1 : 0) + (z ? 1 : 0); if (nz >= 2) CORNERS.push([x, y, z]); }      // 8 角 ＋ 12 邊中點

class T101FallState {
  slot = -1;
  /** 原點（世界座標：塔的地面中心） */
  ox = 0; oy = 0; oz = 0;
  /** 倒向（單位向量）、斷裂高度（局部 m）；倒塌開始時由 Port03 依焦黑斑設定 */
  dx = 1; dz = 0; yBreak = 500;
  /** 計畫（倒塌開始時算好）：對應的 DESTRUCT.t0；-1 = 沒有 */
  planT0 = -1;
  b = 6; end = 20;
  /** 上段每節：分開時的質心、速度、φ、φ 角速度、ψ 角速度、落地時間（分開後幾秒）、落地時的質心、φ、ψ、最後的 φ、ψ */
  readonly cb = new Float64Array(T101_NSEC * 3); readonly vb = new Float64Array(T101_NSEC * 3);
  readonly phiB = new Float64Array(T101_NSEC); readonly wPhi = new Float64Array(T101_NSEC); readonly wPsi = new Float64Array(T101_NSEC);
  readonly tauL = new Float64Array(T101_NSEC); readonly cl = new Float64Array(T101_NSEC * 3); readonly vl = new Float64Array(T101_NSEC * 2);
  readonly phiL = new Float64Array(T101_NSEC); readonly psiL = new Float64Array(T101_NSEC); readonly phiF = new Float64Array(T101_NSEC); readonly psiF = new Float64Array(T101_NSEC);
  /** 下段每節：開始壓垮的時間 */
  readonly crushT = new Float64Array(T101_NSEC);
  /** 落地壓垮城市建築：做過了沒 */
  readonly crushed = new Uint8Array(T101_NSEC);
  /** 整個倒塌落在哪個範圍（世界座標 x0, z0, x1, z1；含飛行途中） */
  readonly area = [0, 0, 0, 0];
  // ---- 目前的姿態（快取：DESTRUCT.time）
  private tC = NaN; private t0C = -2;
  private readonly poses: Pose[] = Array.from({ length: T101_NSEC }, () => ({ cx: 0, cy: 0, cz: 0, a: new Float64Array(9) }));
  /** 每節的世界矩陣（著色器 uSecM） */
  readonly mats: THREE.Matrix4[] = Array.from({ length: T101_NSEC }, () => new THREE.Matrix4());
  /** 每節的逆 3×3（碰撞：世界 → 方塊座標）、外框 */
  private readonly inv = new Float64Array(T101_NSEC * 9);
  private readonly aabb = new Float64Array(T101_NSEC * 6);
  readonly U = { uSecM: { value: this.mats }, uT101F: { value: 0 } };

  init(slot: number, x: number, y: number, z: number) { this.slot = slot; this.ox = x; this.oy = y; this.oz = z; this.tC = NaN; }
  /** 每節畫出來的頂點（相對該節質心、未變形；Port03 建網格時給）：落地、貼地用真正的外形（方塊的角可能是空的，例如四角內凹） */
  readonly hull: (Float32Array | null)[] = new Array(T101_NSEC).fill(null);
  setHull(i: number, pts: Float32Array) { this.hull[i] = pts; this.planT0 = -1; }
  /** 倒塌開始（DESTRUCT.t0 已設定）：倒向、斷裂高度 → 算計畫 */
  start(dx: number, dz: number, yBreak: number) {
    const L = Math.hypot(dx, dz);
    if (L > 1e-6) { this.dx = dx / L; this.dz = dz / L; } else { this.dx = 1; this.dz = 0; }
    this.yBreak = yBreak;
    this.plan();
  }
  /** 倒塌中或倒完（不是完好） */
  active(): boolean { return this.slot >= 0 && DESTRUCT.t0[this.slot] >= 0; }
  /** 倒塌開始後幾秒（沒倒 = -1） */
  elapsed(): number { return this.active() ? Math.max(0, DESTRUCT.time - DESTRUCT.t0[this.slot]) : -1; }      // t0 存成 Float32：剛開始時差可能是 -1e-8
  /** 上段（倒下的那些節）？ */
  upper(i: number) { return i >= this.b; }

  private plan() {
    const s = this.slot; if (s < 0) return;
    const T = T101F_T, S = T101_SECS;
    this.planT0 = DESTRUCT.t0[s]; this.tC = NaN; this.crushed.fill(0);
    this.b = Math.max(B_MIN, Math.min(B_MAX, B_MIN + Math.floor((this.yBreak - BODY0) / SEC_H)));
    const dx = this.dx, dz = this.dz, nx = dz, nz = -dx, b = this.b;
    // 傾倒結束時（T_TILT）的剛體運動：繞鉸點 H 轉 PHI_TILT，角速度 = PHI_TILT × 2 / T_TILT（φ = PHI ×（t/T）²，約 0.1 rad/s）
    const rh = S[b].hw * 0.85, hx = dx * rh, hy = S[b].y0, hz = dz * rh;
    const w = T.PHI_TILT * 2 / T.TILT;
    let x0 = this.ox - 200, x1 = this.ox + 200, z0 = this.oz - 200, z1 = this.oz + 200, end = 0;
    const P = this.poses[0];
    for (let i = b; i < T101_NSEC; i++) {
      const j = i - b, q = S[i];
      // 質心在 T_TILT 的位置
      _ax.set(nx, 0, nz); _q1.setFromAxisAngle(_ax, T.PHI_TILT);
      _v.set(0 - hx, q.y0 + q.h / 2 - hy, q.cz - hz).applyQuaternion(_q1);
      const cx = hx + _v.x, cy = hy + _v.y, cz = hz + _v.z;
      // 速度 = ω × r（ω = w n）＋ 往倒向推、左右分開（每節不同）
      const rx = _v.x, ry = _v.y, rz = _v.z;
      const push = 14 + 2 * j, lat = (j % 2 ? 1 : -1) * (3 + 1.5 * j);
      this.cb[i * 3] = cx; this.cb[i * 3 + 1] = cy; this.cb[i * 3 + 2] = cz;
      this.vb[i * 3] = w * (0 * rz - nz * ry) + dx * push + nx * lat;
      this.vb[i * 3 + 1] = w * (nz * rx - nx * rz);
      this.vb[i * 3 + 2] = w * (nx * ry - 0 * rx) + dz * push + nz * lat;
      this.phiB[i] = T.PHI_TILT; this.wPhi[i] = w * (1 + 0.15 * j) + 0.04 * (((j * 7) % 3) - 1); this.wPsi[i] = (j % 2 ? 1 : -1) * (0.05 + 0.02 * j);
      // 落地：每 0.1 s 找第一個碰到地面的時間（先用方塊粗篩，再用畫出來的頂點），再二分
      let lo = 0, hi = -1;
      for (let tau = 0.1; tau < 60; tau += 0.1) {
        this.flight(i, tau, P);
        if (this.clear(i, P, false) <= 0 && this.clear(i, P, true) <= 0) { hi = tau; lo = tau - 0.1; break; }
        const ext = Math.max(q.h, q.hw * 2, q.hd * 2) * 0.8;
        x0 = Math.min(x0, this.ox + P.cx - ext); x1 = Math.max(x1, this.ox + P.cx + ext); z0 = Math.min(z0, this.oz + P.cz - ext); z1 = Math.max(z1, this.oz + P.cz + ext);
      }
      if (hi < 0) hi = lo = 60;
      for (let k = 0; k < 12; k++) { const m = (lo + hi) / 2; this.flight(i, m, P); if (this.clear(i, P, true) <= 0) hi = m; else lo = m; }
      const tl = lo; this.tauL[i] = tl; this.flight(i, tl, P);
      this.cl[i * 3] = P.cx; this.cl[i * 3 + 1] = P.cy; this.cl[i * 3 + 2] = P.cz;
      const pl = this.phiB[i] + this.wPhi[i] * tl, sl = this.wPsi[i] * tl;
      this.phiL[i] = pl; this.psiL[i] = sl;
      this.phiF[i] = Math.round(pl / (Math.PI / 2)) * (Math.PI / 2); this.psiF[i] = Math.round(sl / (Math.PI / 2)) * (Math.PI / 2);
      // 滑行的終點（落地時的水平速度）
      this.vl[i * 2] = this.vel(i, tl, 0); this.vl[i * 2 + 1] = this.vel(i, tl, 2);
      const ex = P.cx + this.vl[i * 2] * T.SLIDE * T.SETTLE * 0.5, ez = P.cz + this.vl[i * 2 + 1] * T.SLIDE * T.SETTLE * 0.5, ext = Math.max(q.h, q.hw * 2, q.hd * 2) * T.E_UP;
      x0 = Math.min(x0, this.ox + ex - ext); x1 = Math.max(x1, this.ox + ex + ext); z0 = Math.min(z0, this.oz + ez - ext); z1 = Math.max(z1, this.oz + ez + ext);
      end = Math.max(end, T.TILT + tl + T.SETTLE);
    }
    // 下段：從斷裂節的下一節往下，一節一節壓垮
    let c = T.TILT - 0.3;
    for (let i = b - 1; i >= 1; i--) { this.crushT[i] = c; end = Math.max(end, c + T.CRUSH_DUR); c += T.CRUSH_DT; }
    this.crushT[0] = T.TILT + T.POD_T; end = Math.max(end, this.crushT[0] + T.POD_DUR);
    this.end = end;
    this.area[0] = x0; this.area[1] = z0; this.area[2] = x1; this.area[3] = z1;
    DESTRUCT.fallOf.set(s, end);
    structAdd(x0, z0, x1, z1, this.oy + 508 * K);      // 粗格子：倒下來的節會落在原本外框以外
  }
  /** 上段第 i 節分開後 tau 秒（還沒落地）的姿態 */
  private flight(i: number, tau: number, P: Pose) {
    const G = T101F_T.G, dr = (1 - Math.exp(-T101F_T.DRAG * tau)) / T101F_T.DRAG;      // 水平方向有空氣阻力（落點不會比塔高遠太多）
    P.cx = this.cb[i * 3] + this.vb[i * 3] * dr; P.cy = this.cb[i * 3 + 1] + this.vb[i * 3 + 1] * tau - 0.5 * G * tau * tau; P.cz = this.cb[i * 3 + 2] + this.vb[i * 3 + 2] * dr;
    this.rot(P, this.phiB[i] + this.wPhi[i] * tau, this.wPsi[i] * tau, 1, 1, 0);
  }
  /** 旋轉 R = Rot(d, ψ) · Rot(n, φ)（n = 上 × 倒向），再在世界座標壓扁（y × s、水平 × e） */
  private rot(P: Pose, phi: number, psi: number, s: number, e: number, _t: number) {
    _ax.set(this.dz, 0, -this.dx); _q1.setFromAxisAngle(_ax, phi);
    _ax.set(this.dx, 0, this.dz); _q2.setFromAxisAngle(_ax, psi);
    _q2.multiply(_q1); _m.makeRotationFromQuaternion(_q2);
    const m = _m.elements, a = P.a;
    a[0] = m[0] * e; a[1] = m[4] * e; a[2] = m[8] * e;
    a[3] = m[1] * s; a[4] = m[5] * s; a[5] = m[9] * s;
    a[6] = m[2] * e; a[7] = m[6] * e; a[8] = m[10] * e;
  }
  /** 離地面最近的距離（負 = 穿進地面）：hull = 畫出來的頂點（沒有就用方塊的 8 角 ＋ 12 邊中點）；方塊包住頂點，方塊的距離 ≤ 頂點的（同一塊地面上） */
  private clear(i: number, P: Pose, hull: boolean): number {
    const q = T101_SECS[i], a = P.a, hx = q.hw, hy = q.h / 2, hz = q.hd, H = this.hull[i];
    let m = Infinity;
    if (hull && H) {
      for (let k = 0; k < H.length; k += 3) {
        const lx = H[k], ly = H[k + 1], lz = H[k + 2];
        const d = this.oy + P.cy + a[3] * lx + a[4] * ly + a[5] * lz - groundHeight(this.ox + P.cx + a[0] * lx + a[1] * ly + a[2] * lz, this.oz + P.cz + a[6] * lx + a[7] * ly + a[8] * lz); if (d < m) m = d;
      }
      return m;
    }
    for (const c of CORNERS) {
      const lx = c[0] * hx, ly = c[1] * hy, lz = c[2] * hz;
      const x = P.cx + a[0] * lx + a[1] * ly + a[2] * lz, y = P.cy + a[3] * lx + a[4] * ly + a[5] * lz, z = P.cz + a[6] * lx + a[7] * ly + a[8] * lz;
      const d = this.oy + y - groundHeight(this.ox + x, this.oz + z); if (d < m) m = d;
    }
    return m;
  }
  /** 質心水平位置已定：把質心的高度設成「最低的取樣點剛好貼著地面」 */
  private rest(i: number, P: Pose) {
    const q = T101_SECS[i], a = P.a, hx = q.hw, hy = q.h / 2, hz = q.hd, H = this.hull[i];
    let need = -Infinity;
    if (H) {
      for (let k = 0; k < H.length; k += 3) {
        const lx = H[k], ly = H[k + 1], lz = H[k + 2];
        const v = groundHeight(this.ox + P.cx + a[0] * lx + a[1] * ly + a[2] * lz, this.oz + P.cz + a[6] * lx + a[7] * ly + a[8] * lz) - this.oy - (a[3] * lx + a[4] * ly + a[5] * lz); if (v > need) need = v;
      }
      P.cy = need + T101F_T.EPS; return;
    }
    for (const c of CORNERS) {
      const lx = c[0] * hx, ly = c[1] * hy, lz = c[2] * hz;
      const x = P.cx + a[0] * lx + a[1] * ly + a[2] * lz, oy = a[3] * lx + a[4] * ly + a[5] * lz, z = P.cz + a[6] * lx + a[7] * ly + a[8] * lz;
      const v = groundHeight(this.ox + x, this.oz + z) - this.oy - oy; if (v > need) need = v;
    }
    P.cy = need + T101F_T.EPS;
  }
  /** 第 i 節在倒塌後 t 秒的姿態 */
  pose(i: number, t: number, P: Pose) {
    const T = T101F_T, q = T101_SECS[i], sm = (u: number) => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };
    if (i >= this.b) {
      if (t < T.TILT) {      // 傾倒：繞鉸點轉
        const phi = T.PHI_TILT * (Math.max(0, t) / T.TILT) ** 2, rh = T101_SECS[this.b].hw * 0.85, hx = this.dx * rh, hy = T101_SECS[this.b].y0, hz = this.dz * rh;
        _ax.set(this.dz, 0, -this.dx); _q1.setFromAxisAngle(_ax, phi);
        _v.set(-hx, q.y0 + q.h / 2 - hy, q.cz - hz).applyQuaternion(_q1);
        P.cx = hx + _v.x; P.cy = hy + _v.y; P.cz = hz + _v.z;
        this.rot(P, phi, 0, 1, 1, 0);
        return;
      }
      const tau = t - T.TILT, tl = this.tauL[i];
      if (tau < tl) {      // 落下中（保險：不低於地面）
        this.flight(i, tau, P);
        const cy = P.cy; this.rest(i, P); if (cy > P.cy) P.cy = cy;
        return;
      }
      // 落地後：滑行減速、翻成平躺、壓扁，底面貼地
      const u = Math.min(1, (tau - tl) / T.SETTLE), w = sm(u), sl = T.SLIDE * T.SETTLE * (u - u * u / 2);
      P.cx = this.cl[i * 3] + this.vl[i * 2] * sl; P.cz = this.cl[i * 3 + 2] + this.vl[i * 2 + 1] * sl;
      this.rot(P, this.phiL[i] + (this.phiF[i] - this.phiL[i]) * w, this.psiL[i] + (this.psiF[i] - this.psiL[i]) * w, 1 - (1 - T.S_UP) * w, 1 + (T.E_UP - 1) * w, 0);
      this.rest(i, P);
      return;
    }
    // 下段：壓垮的比例、底面高度（下面各節壓扁後的高度和）
    const crush = (k: number) => k === 0 ? sm((t - this.crushT[0]) / T.POD_DUR) : sm((t - this.crushT[k]) / T.CRUSH_DUR);
    const sOf = (k: number) => { const c = crush(k); return k === 0 ? 1 - (1 - T.S_POD) * c : 1 - (1 - T.S_LO) * c; };
    let yb = 0;
    if (i >= 1) for (let k = 1; k < i; k++) yb += T101_SECS[k].h * sOf(k);
    const c = crush(i), s = sOf(i), e = i <= 1 ? 1 : 1 + (T.E_LO - 1) * c;      // 裙樓、最底一節不往外攤（底面貼著原本的地面）
    // 壓垮時往外偏一點（每節方向不同），看起來不是整齊的一疊
    const jx = i >= 2 ? Math.sin(i * 2.3) * 6 * c : 0, jz = i >= 2 ? Math.cos(i * 1.7) * 6 * c : 0;
    this.rot(P, 0, 0, s, e, 0);
    P.cx = jx; P.cz = q.cz + jz; P.cy = yb + q.h * s / 2;
  }
  /** 目前（DESTRUCT.time）的姿態、矩陣、碰撞資料 */
  ensure() {
    const s = this.slot;
    const t0 = s >= 0 ? DESTRUCT.t0[s] : -1;
    if (t0 === this.t0C && DESTRUCT.time === this.tC) return;
    this.t0C = t0; this.tC = DESTRUCT.time;
    if (t0 < 0) { this.U.uT101F.value = 0; for (const m of this.mats) m.identity(); return; }
    if (this.planT0 !== t0) this.plan();
    const t = Math.max(0, DESTRUCT.time - t0);
    this.U.uT101F.value = 1;
    for (let i = 0; i < T101_NSEC; i++) {
      const P = this.poses[i], q = T101_SECS[i], a = P.a;
      this.pose(i, t, P);
      // 世界矩陣：v' = A (v − O − 原本的質心) + O + 質心
      const lx = this.ox, ly = this.oy + q.y0 + q.h / 2, lz = this.oz + q.cz;
      const tx = this.ox + P.cx - (a[0] * lx + a[1] * ly + a[2] * lz), ty = this.oy + P.cy - (a[3] * lx + a[4] * ly + a[5] * lz), tz = this.oz + P.cz - (a[6] * lx + a[7] * ly + a[8] * lz);
      this.mats[i].set(a[0], a[1], a[2], tx, a[3], a[4], a[5], ty, a[6], a[7], a[8], tz, 0, 0, 0, 1);
      // 逆 3×3
      const d = a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]), id = 1 / d, I = this.inv, o = i * 9;
      I[o] = (a[4] * a[8] - a[5] * a[7]) * id; I[o + 1] = (a[2] * a[7] - a[1] * a[8]) * id; I[o + 2] = (a[1] * a[5] - a[2] * a[4]) * id;
      I[o + 3] = (a[5] * a[6] - a[3] * a[8]) * id; I[o + 4] = (a[0] * a[8] - a[2] * a[6]) * id; I[o + 5] = (a[2] * a[3] - a[0] * a[5]) * id;
      I[o + 6] = (a[3] * a[7] - a[4] * a[6]) * id; I[o + 7] = (a[1] * a[6] - a[0] * a[7]) * id; I[o + 8] = (a[0] * a[4] - a[1] * a[3]) * id;
      // 世界外框（x0, x1, y0, y1, z0, z1）
      const ex = Math.abs(a[0]) * q.hw + Math.abs(a[1]) * q.h / 2 + Math.abs(a[2]) * q.hd, ey = Math.abs(a[3]) * q.hw + Math.abs(a[4]) * q.h / 2 + Math.abs(a[5]) * q.hd, ez = Math.abs(a[6]) * q.hw + Math.abs(a[7]) * q.h / 2 + Math.abs(a[8]) * q.hd;
      const B = this.aabb, b6 = i * 6, wx = this.ox + P.cx, wy = this.oy + P.cy, wz = this.oz + P.cz;
      B[b6] = wx - ex; B[b6 + 1] = wx + ex; B[b6 + 2] = wy - ey; B[b6 + 3] = wy + ey; B[b6 + 4] = wz - ez; B[b6 + 5] = wz + ez;
    }
  }
  /** 上段第 i 節分開後 tau 秒（落下中）的速度，第 k 軸 */
  vel(i: number, tau: number, k: number) { return k === 1 ? this.vb[i * 3 + 1] - T101F_T.G * tau : this.vb[i * 3 + k] * Math.exp(-T101F_T.DRAG * tau); }
  /** 第 i 節目前的質心（世界座標；ensure 之後） */
  center(i: number, out: THREE.Vector3) { const P = this.poses[i]; return out.set(this.ox + P.cx, this.oy + P.cy, this.oz + P.cz); }
  /** 第 i 節目前的世界外框 [x0, x1, y0, y1, z0, z1]（ensure 之後） */
  box(i: number) { return this.aabb.subarray(i * 6, i * 6 + 6); }
  /** 第 i 節方塊座標 (lx, ly, lz)（以質心為原點、未變形的方塊）→ 世界座標（ensure 之後） */
  local(i: number, lx: number, ly: number, lz: number, out: THREE.Vector3) {
    const P = this.poses[i], a = P.a;
    return out.set(this.ox + P.cx + a[0] * lx + a[1] * ly + a[2] * lz, this.oy + P.cy + a[3] * lx + a[4] * ly + a[5] * lz, this.oz + P.cz + a[6] * lx + a[7] * ly + a[8] * lz);
  }
  /**
   * 碰撞：(x, z) 這一條垂直線上，倒塌中的各節（OBB）最高到哪裡；y 有給而且在某一節的底下 1.5 m 以上（飛在半空的節）→ 那一節不算。都沒有 → -Infinity
   */
  top(x: number, z: number, y = Infinity): number {
    const A = this.area; if (this.planT0 >= 0 && (x < A[0] || x > A[2] || z < A[1] || z > A[3])) return -Infinity;
    this.ensure();
    if (this.t0C < 0) return -Infinity;
    const B = this.aabb, I = this.inv;
    let best = -Infinity;
    for (let i = 0; i < T101_NSEC; i++) {
      const b6 = i * 6; if (x < B[b6] - PAD || x > B[b6 + 1] + PAD || z < B[b6 + 4] - PAD || z > B[b6 + 5] + PAD) continue;
      const P = this.poses[i], q = T101_SECS[i], o = i * 9;
      // 方塊座標 = inv · (w − C)，w = (x, yy, z)：線性於 yy：q0 + yy · col1
      const rx = x - this.ox - P.cx, rz = z - this.oz - P.cz, ry0 = -this.oy - P.cy;
      let lo = -Infinity, hi = Infinity;
      // 半空間 c · q ≤ lim（q = 方塊座標 = inv · (w − C)）：w = (x, yy, z) → f0 + fy · yy ≤ lim
      const C = HS[i];
      for (let k = 0; k < C.length; k += 4) {
        const c0 = C[k], c1 = C[k + 1], c2 = C[k + 2];
        const g0 = c0 * I[o] + c1 * I[o + 3] + c2 * I[o + 6], g1 = c0 * I[o + 1] + c1 * I[o + 4] + c2 * I[o + 7], g2 = c0 * I[o + 2] + c1 * I[o + 5] + c2 * I[o + 8];
        const f0 = g0 * rx + g1 * ry0 + g2 * rz, r = C[k + 3] - f0;
        if (Math.abs(g1) < 1e-12) { if (r < 0) { lo = Infinity; hi = -Infinity; break; } continue; }      // 垂直線和這個面平行：整條在外面 → 空
        const yy = r / g1; if (g1 > 0) { if (yy < hi) hi = yy; } else if (yy > lo) lo = yy;
      }
      if (lo > hi) continue;
      if (y < lo - 1.5) continue;
      if (hi > best) best = hi;
    }
    return best;
  }
  /** 每一幀（DESTRUCT.update 之後）：落地的節壓垮底下的城市建築 */
  tick() {
    if (!this.active()) return;
    if (this.planT0 !== DESTRUCT.t0[this.slot]) this.plan();
    const t = this.elapsed(), T = T101F_T;
    for (let i = this.b; i < T101_NSEC; i++) {
      if (this.crushed[i] || t < T.TILT + this.tauL[i]) continue;
      this.crushed[i] = 1;
      const q = T101_SECS[i];
      const x = this.ox + this.cl[i * 3] + this.vl[i * 2] * T.SLIDE * T.SETTLE * 0.5, z = this.oz + this.cl[i * 3 + 2] + this.vl[i * 2 + 1] * T.SLIDE * T.SETTLE * 0.5;
      DESTRUCT.crush(x, groundHeight(x, z), z, Math.max(q.h, q.hw * 2) * 0.75);
    }
  }
  reset() { this.planT0 = -1; this.tC = NaN; this.crushed.fill(0); }
}
export const T101F = new T101FallState();
DESTRUCT.onReset.push(() => T101F.reset());
DESTRUCT.onTick.push(() => T101F.tick());

/** 著色器（頂點）：宣告。aSec = 節 + 2（沒有這個屬性的網格預設 0 或 1：不動） */
export const T101_VERT_HEAD = `attribute float aSec; uniform mat4 uSecM[${T101_NSEC}]; uniform float uT101F;\n`;
/** 放在 #include <beginnormal_vertex> 之後（法線跟著轉；壓扁時用逆轉置） */
export const T101_VERT_NORMAL = `
  if (uT101F > 0.5 && aSec > 1.5) { mat3 tN = mat3(uSecM[int(aSec + 0.5) - 2]); objectNormal = normalize(transpose(inverse(tN)) * objectNormal); }
`;
/** 放在 #include <begin_vertex> 之後（網格的頂點就是世界座標） */
export const T101_VERT_BODY = `
  if (uT101F > 0.5 && aSec > 1.5) transformed = (uSecM[int(aSec + 0.5) - 2] * vec4(transformed, 1.0)).xyz;
`;
