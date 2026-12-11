import * as THREE from 'three';
import { DESTRUCT } from './destruct';
import { groundHeight } from './terrain';
import { structAdd } from './meshCollider';

/**
 * 46.xx（導演：「101 怎麼會在半空中一節一節斷開，像切蛋糕？好好研究巨型建築怎麼倒」）：台北 101 的倒塌改成「漸進式壓垮」。
 *   參考：NIST NCSTAR 1（WTC1/2）、Bažant & Verdure 2007（crush-down／crush-up）、NIST NCSTAR 1A（WTC7）、德黑蘭 Plasco（2017）、各種控制爆破。
 *   超高層不會像樹一樣整根倒下、也不會在半空中分成幾段各自翻滾；而是：
 *   1. 起始（0 → TILT 秒）：受損的樓層（被打最多的那一節 f）失去承載力，受損那一側先往下沉 → 上段（f 以上）繞「沒受損那一側的外牆」
 *      往受損方向傾斜一個有限的角度（WTC2 約 20～25°；這裡 14～19°，上段越大越少），同時開始往下。
 *   2. 下壓（crush-down＋crush-up）：上段整塊往下，把下面的樓層一層一層壓扁（從 f 往下），自己的底部也被磨掉（從 f + 1 往上）；
 *      壓扁的樓層變成一層薄薄、往外攤開的瓦礫，夾在上段和下面還完好的塔身之間。
 *      下降速度：加速度約 0.62 g（WTC 實測約 2/3 g），最快 72 m/s；碰到底時減速停住。
 *      分配：壓掉的高度先給 f，之後 RHO（78%）給下段、其餘給上段的底部；下段壓完後剩下的全部給上段。
 *   3. 最後：上段的傾角隨著被磨掉而回正（瓦礫堆不會斜 19°）；塔尖最後落下，往傾倒方向斜躺在瓦礫堆上。
 *      剩下：最底的基座留下約三成高的外牆骨架（WTC1 的殘存外牆），其上是壓扁的各節，整堆約 80～90 m（原塔 1,016 m）。
 *   畫面：每節還是一個仿射矩陣（旋轉 × 壓扁 ＋ 平移），著色器（T101_VERT_*）、深度補畫（VolumetricSky）、碰撞（top）用同一組矩陣，三者一致。
 *   時間：真實 508 m 的塔約 10～15 秒；地圖是 2 倍（自由落下時間 ×√2），整個約 20 秒（換回真實尺寸約 14 秒）。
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
/** 一層樓的高度（真實約 4.2 m × K）：特效每壓垮一層噴一次 */
export const T101_STOREY = 4.2 * K;
/** 每節壓扁後剩下的高度比例（基座下半留約三成：殘存的外牆骨架）、往外攤開的比例 */
const KAPPA = [0.3, 0.32, 0.07, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.12, 1];
const SPREAD = [1, 1.05, 1.28, 1.3, 1.32, 1.3, 1.33, 1.3, 1.32, 1.3, 1.31, 1.3, 1.2, 1];
/** 受損節 f 的範圍（基座上半～第 10 節：上段至少有 91–101 樓、屋頂、塔尖） */
const F_MIN = 2, F_MAX = 10, TOPSEC = 12, SPIRE = 13;
/**
 * TILT：起始（傾斜）秒數；TH0、TH1：傾角上限（上段很大 → TH0，很小 → TH0 + TH1；rad）；ACC：下降加速度；RAMP：加速度從 0 爬到 ACC 的秒數；
 * VMAX：最快下降速度；DEC：碰到底的減速；RHO：壓掉的高度分給下段的比例；LEAN：塔尖最後多斜的角度；LEAN_PRE：塔尖在碰到底前幾秒開始斜；
 * LEAN_DUR：塔尖斜下來的秒數；POD_FR：下降到幾成時裙樓被砸垮；POD_DUR：裙樓壓垮的秒數；S_POD：裙樓剩下的高度比例
 */
export const T101F_T = { TILT: 3.2, TH0: 0.24, TH1: 0.14, ACC: 0.62 * 9.8, RAMP: 2.4, VMAX: 72, DEC: 28, RHO: 0.78, LEAN: 0.95, LEAN_PRE: 1.4, LEAN_DUR: 3, POD_FR: 0.55, POD_DUR: 3.2, S_POD: 0.3, SETTLE: 0.4 };
/** 下降表的取樣間隔（秒） */
const TAB_DT = 0.05;

/** 一節目前的姿態（質心相對原點、3×3 = 旋轉 × 壓扁，行優先） */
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
/** 每節壓到底能少掉的高度 */
const RED = T101_SECS.map((q, i) => q.h * (1 - KAPPA[i]));
const sm = (u: number) => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };
/** 繞水平軸 (nx, 0, nz)（單位向量）轉 ang 的 3×3（行優先）寫進 o */
function rotN(nx: number, nz: number, ang: number, o: Float64Array) {
  const c = Math.cos(ang), s = Math.sin(ang), t = 1 - c;
  o[0] = c + t * nx * nx; o[1] = -s * nz; o[2] = t * nx * nz;
  o[3] = s * nz; o[4] = c; o[5] = -s * nx;
  o[6] = t * nx * nz; o[7] = s * nx; o[8] = c + t * nz * nz;
}
const _R = new Float64Array(9), _R2 = new Float64Array(9), _W = new Float64Array(9);

/** 目前的倒塌狀態（特效用；ensure 之後） */
export interface T101Info {
  /** 上段累計下降（m）、下降速度（m/s）、傾角（rad）、塔尖多斜的角度、整個壓得掉的高度 D */
  d: number; v: number; th: number; lean: number; D: number;
  /** 已經壓扁的樓層（原本的高度，m）：下段（含 f）、上段的底部 */
  crLo: number; crUp: number;
  /** 壓垮區（世界 y）：最上面被壓的下段節的底、上段還完好的底（鉸點那一側算起的中心） */
  zone0: number; zone1: number;
  /** 上段完好部分的底部中心（世界 x、z） */
  bx: number; bz: number;
}

class T101FallState {
  slot = -1;
  /** 原點（世界座標：塔的地面中心） */
  ox = 0; oy = 0; oz = 0;
  /** 倒向（單位向量）、斷裂高度（局部 m）；倒塌開始時由 Port03 依焦黑斑設定 */
  dx = 1; dz = 0; yBreak = 500;
  /** 計畫（倒塌開始時算好）：對應的 DESTRUCT.t0；-1 = 沒有 */
  planT0 = -1;
  /** 受損節 f（上段 = f + 1 以上）、倒完的時間、碰到底的時間 */
  b = 6; end = 20; tD = 18;
  /** 傾角上限、鉸點離中心的距離 */
  thMax = 0.3; rh = 40;
  /** 每節開始被壓的時間（-1 = 不會被壓：塔尖）；裙樓 = 被砸垮的時間 */
  readonly crushT = new Float64Array(T101_NSEC);
  /** 壓垮周圍城市建築：時間、x、z、半徑；做過了沒 */
  readonly hits: { t: number; x: number; z: number; r: number }[] = [];
  readonly hitDone: boolean[] = [];
  /** 整個倒塌落在哪個範圍（世界座標 x0, z0, x1, z1） */
  readonly area = [0, 0, 0, 0];
  /** 下降表：每 TAB_DT 秒的 d */
  private tab = new Float64Array(2);
  private RL = 0; private RU = 0; private D = 1;
  // ---- 目前的姿態（快取：DESTRUCT.time）
  private tC = NaN; private t0C = -2;
  private readonly poses: Pose[] = Array.from({ length: T101_NSEC }, () => ({ cx: 0, cy: 0, cz: 0, a: new Float64Array(9) }));
  private readonly phi = new Float64Array(T101_NSEC);
  /** 每節的世界矩陣（著色器 uSecM） */
  readonly mats: THREE.Matrix4[] = Array.from({ length: T101_NSEC }, () => new THREE.Matrix4());
  /** 每節的逆 3×3（碰撞：世界 → 方塊座標）、外框 */
  private readonly inv = new Float64Array(T101_NSEC * 9);
  private readonly aabb = new Float64Array(T101_NSEC * 6);
  readonly U = { uSecM: { value: this.mats }, uT101F: { value: 0 } };
  readonly info: T101Info = { d: 0, v: 0, th: 0, lean: 0, D: 1, crLo: 0, crUp: 0, zone0: 0, zone1: 0, bx: 0, bz: 0 };

  init(slot: number, x: number, y: number, z: number) { this.slot = slot; this.ox = x; this.oy = y; this.oz = z; this.tC = NaN; }
  /** 每節畫出來的頂點（相對該節質心、未變形；Port03 建網格時給）。46.xx：壓垮式不再用到（留著介面） */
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
  /** 上段（f 以上，含塔尖）？ */
  upper(i: number) { return i > this.b; }

  /** 下降 d（m）：查表（線性內插） */
  private dAt(t: number) {
    const T = this.tab, x = Math.max(0, t) / TAB_DT, k = Math.min(T.length - 2, Math.floor(x));
    const u = Math.min(1, x - k); return T[k] + (T[k + 1] - T[k]) * u;
  }
  /** 壓掉的高度 d → 每節被壓的比例 phi（先 f，之後下段由上往下 RHO、上段由下往上 1 − RHO） */
  private alloc(d: number, phi: Float64Array) {
    phi.fill(0);
    const f = this.b; let r = Math.max(0, Math.min(this.D, d));
    const rf = Math.min(r, RED[f]); phi[f] = rf / RED[f]; r -= rf;
    let dl = r * T101F_T.RHO, du = r - dl;
    if (dl > this.RL) { du += dl - this.RL; dl = this.RL; }
    if (du > this.RU) { dl = Math.min(this.RL, dl + du - this.RU); du = this.RU; }
    for (let i = f - 1; i >= 1 && dl > 1e-9; i--) { const x = Math.min(dl, RED[i]); phi[i] = x / RED[i]; dl -= x; }
    for (let i = f + 1; i <= TOPSEC && du > 1e-9; i++) { const x = Math.min(du, RED[i]); phi[i] = x / RED[i]; du -= x; }
    return phi;
  }

  private plan() {
    const s = this.slot; if (s < 0) return;
    const T = T101F_T, S = T101_SECS;
    this.planT0 = DESTRUCT.t0[s]; this.tC = NaN;
    const f = this.b = Math.max(F_MIN, Math.min(F_MAX, 3 + Math.floor((this.yBreak - BODY0) / SEC_H)));
    let RL = 0, RU = 0; for (let i = 1; i < f; i++) RL += RED[i]; for (let i = f + 1; i <= TOPSEC; i++) RU += RED[i];
    this.RL = RL; this.RU = RU; this.D = RL + RU + RED[f];
    // 上段越大，傾角越小（WTC2：上段約 30 層、傾斜 20～25°；整座塔的上半截不可能斜那麼多還不散）
    const hUp = S[SPIRE].y0 + S[SPIRE].h - S[f + 1].y0;
    this.thMax = T.TH0 + T.TH1 * Math.max(0, Math.min(1, 1 - hUp / 800));
    const q1 = S[f + 1]; this.rh = 0.8 * (q1.tb ? q1.tb[0] : q1.hw);
    // 下降表：加速度 0 → ACC（RAMP 秒），最快 VMAX，快到底時照 DEC 減速（最慢 3 m/s，一定會到底）
    const tab: number[] = [0], h = 1 / 240;
    let t = 0, d = 0, v = 0, next = TAB_DT;
    while (d < this.D && t < 120) {
      v += T.ACC * Math.min(1, t / T.RAMP) * h;
      v = Math.min(v, T.VMAX, Math.sqrt(2 * T.DEC * Math.max(0, this.D - d)) + 3);
      d = Math.min(this.D, d + v * h); t += h;
      if (t >= next - 1e-9) { tab.push(d); next += TAB_DT; }
    }
    tab.push(this.D, this.D);
    this.tab = Float64Array.from(tab);
    this.tD = t;
    this.end = t - T.LEAN_PRE + T.LEAN_DUR + T.SETTLE;
    // 每節開始被壓的時間、裙樓被砸垮的時間
    this.crushT.fill(-1);
    for (let k = 0; k < this.tab.length; k++) {
      const dk = this.tab[k], tk = k * TAB_DT; this.alloc(dk, this.phi);
      for (let i = 1; i <= TOPSEC; i++) if (this.crushT[i] < 0 && this.phi[i] > 0) this.crushT[i] = Math.max(0, tk - TAB_DT);
      if (this.crushT[0] < 0 && dk >= T.POD_FR * this.D) this.crushT[0] = tk;
    }
    if (this.crushT[0] < 0) this.crushT[0] = this.tD;
    this.end = Math.max(this.end, this.crushT[0] + T.POD_DUR);
    // 壓垮周圍的城市建築：外牆、碎塊落下的範圍（倒向那一側較多、較遠）；下降到 3、5.5、8 成、到底各兩處
    this.hits.length = 0; this.hitDone.length = 0;
    const a0 = Math.atan2(this.dz, this.dx), fr = [0.3, 0.55, 0.8, 1], off = [[-0.45, 0.45], [2.4, -2.4], [Math.PI - 0.5, Math.PI + 0.5], [1.3, -1.3]];
    for (let m = 0; m < fr.length; m++) {
      let tm = this.tD; for (let k = 0; k < this.tab.length; k++) if (this.tab[k] >= fr[m] * this.D - 1e-6) { tm = k * TAB_DT; break; }
      for (const o of off[m]) {
        const a = a0 + o, toward = Math.max(0, Math.cos(o)), R = 170 + 110 * toward + 25 * m;
        this.hits.push({ t: tm, x: this.ox + Math.cos(a) * R, z: this.oz + Math.sin(a) * R, r: 70 + 20 * toward });
        this.hitDone.push(false);
      }
    }
    // 範圍：每 0.25 秒取樣各節的外框
    let x0 = this.ox - 200, x1 = this.ox + 200, z0 = this.oz - 200, z1 = this.oz + 200;
    for (let ts = 0; ts <= this.end + 0.26; ts += 0.25) {
      this.fill(Math.min(ts, this.end));
      const B = this.aabb;
      for (let i = 0; i < T101_NSEC; i++) { const o = i * 6; x0 = Math.min(x0, B[o] - 5); x1 = Math.max(x1, B[o + 1] + 5); z0 = Math.min(z0, B[o + 4] - 5); z1 = Math.max(z1, B[o + 5] + 5); }
    }
    this.tC = NaN;
    this.area[0] = x0; this.area[1] = z0; this.area[2] = x1; this.area[3] = z1;
    DESTRUCT.fallOf.set(s, this.end);
    structAdd(x0, z0, x1, z1, this.oy + 508 * K);      // 粗格子：傾斜的上段會伸出原本的外框
  }

  /** 倒塌後 t 秒：每節的姿態、矩陣、逆矩陣、外框、特效資訊 */
  private fill(t: number) {
    const T = T101F_T, S = T101_SECS, f = this.b, I = this.info;
    const d = this.dAt(t), phi = this.alloc(d, this.phi);
    I.d = d; I.D = this.D; I.v = t > 0.05 ? (this.dAt(t + 0.05) - this.dAt(t - 0.05)) / 0.1 : (this.dAt(t + 0.05) - d) / 0.05;
    // 已壓扁的樓層（原本的高度）
    let crLo = phi[f] * S[f].h, crUp = 0, redUp = 0;
    for (let i = 1; i < f; i++) crLo += phi[i] * S[i].h;
    for (let i = f + 1; i <= TOPSEC; i++) { crUp += phi[i] * S[i].h; redUp += phi[i] * RED[i]; }
    I.crLo = crLo; I.crUp = crUp;
    // ---- 下段（基座下半 → f）：一節疊一節；被壓的節壓扁、往外攤開，稍微歪一點、偏一點（看起來不是整齊的一疊）
    let y = 0, zone0 = -1;
    for (let i = 1; i <= f; i++) {
      const q = S[i], P = this.poses[i], a = P.a, p = phi[i], sy = 1 - (1 - KAPPA[i]) * p, e = 1 + (SPREAD[i] - 1) * p;
      if (p > 0 && zone0 < 0) zone0 = y;
      if (i >= 2 && p > 0) rotN(Math.cos(i * 2.3), Math.sin(i * 2.3), 0.045 * p, _W);
      else { _W.fill(0); _W[0] = _W[4] = _W[8] = 1; }
      for (let r = 0; r < 3; r++) { a[r * 3] = _W[r * 3] * e; a[r * 3 + 1] = _W[r * 3 + 1] * sy; a[r * 3 + 2] = _W[r * 3 + 2] * e; }
      const j = i >= 2 ? 5 * p : 0;
      P.cx = Math.sin(i * 2.3) * j; P.cz = q.cz + Math.cos(i * 1.7) * j; P.cy = y + q.h * sy / 2;
      y += q.h * sy;
    }
    const yLow = y; if (zone0 < 0) zone0 = yLow;
    // ---- 裙樓：被落下的外牆、碎塊砸垮（不往外攤：底面貼著原本的地面）
    {
      const q = S[0], P = this.poses[0], a = P.a, c = sm((t - this.crushT[0]) / T.POD_DUR), sy = 1 - (1 - T.S_POD) * c;
      a.fill(0); a[0] = 1; a[4] = sy; a[8] = 1; P.cx = 0; P.cy = q.h * sy / 2; P.cz = q.cz;
    }
    // ---- 上段（f + 1 → 屋頂）：繞「沒受損那一側」的鉸點往受損方向傾斜 th，整塊坐在下段上面；底部被磨掉（壓扁）
    const nx = this.dz, nz = -this.dx;      // 轉軸 = 上 × 倒向（繞它轉正角：頂端往倒向）
    const uUp = this.RU > 0 ? Math.min(1, redUp / this.RU) : 1;
    const th = this.thMax * sm(t / T.TILT) * (1 - 0.75 * uUp * uUp);
    const lean = T.LEAN * sm((t - (this.tD - T.LEAN_PRE)) / T.LEAN_DUR);
    I.th = th; I.lean = lean;
    rotN(nx, nz, th, _R);
    const rh = this.rh, h0x = -this.dx * rh, h0y = S[f + 1].y0, h0z = -this.dz * rh;      // 鉸點：原本的位置；現在的位置 = 同一個水平位置、高度 = 下段頂
    const hcx = h0x, hcy = yLow, hcz = h0z;
    let yb = S[f + 1].y0, zone1 = -1;
    for (let i = f + 1; i <= TOPSEC; i++) {
      const q = S[i], P = this.poses[i], a = P.a, p = phi[i], sy = 1 - (1 - KAPPA[i]) * p, e = 1 + (SPREAD[i] - 1) * p;
      if (p < 1 && zone1 < 0) { const lx = -h0x, ly = yb - h0y, lz = -h0z; zone1 = hcy + _R[3] * lx + _R[4] * ly + _R[5] * lz; I.bx = this.ox + hcx + _R[0] * lx + _R[1] * ly + _R[2] * lz; I.bz = this.oz + hcz + _R[6] * lx + _R[7] * ly + _R[8] * lz; }
      for (let r = 0; r < 3; r++) { a[r * 3] = _R[r * 3] * e; a[r * 3 + 1] = _R[r * 3 + 1] * sy; a[r * 3 + 2] = _R[r * 3 + 2] * e; }
      const lx = -h0x, ly = yb + q.h * sy / 2 - h0y, lz = q.cz - h0z;
      P.cx = hcx + _R[0] * lx + _R[1] * ly + _R[2] * lz; P.cy = hcy + _R[3] * lx + _R[4] * ly + _R[5] * lz; P.cz = hcz + _R[6] * lx + _R[7] * ly + _R[8] * lz;
      yb += q.h * sy;
    }
    // ---- 塔尖：跟著上段；最後往倒向多斜 lean（繞自己的底）
    {
      const q = S[SPIRE], P = this.poses[SPIRE], a = P.a;
      rotN(nx, nz, th + lean, _R2);
      for (let k = 0; k < 9; k++) a[k] = _R2[k];
      const lx = -h0x, ly = yb - h0y, lz = -h0z;
      const bx = hcx + _R[0] * lx + _R[1] * ly + _R[2] * lz, by = hcy + _R[3] * lx + _R[4] * ly + _R[5] * lz, bz = hcz + _R[6] * lx + _R[7] * ly + _R[8] * lz;
      P.cx = bx + _R2[1] * q.h / 2; P.cy = by + _R2[4] * q.h / 2; P.cz = bz + _R2[7] * q.h / 2;
      if (zone1 < 0) { zone1 = by; I.bx = this.ox + bx; I.bz = this.oz + bz; }
    }
    I.zone0 = this.oy + zone0; I.zone1 = this.oy + Math.max(zone0, zone1);
    // ---- 矩陣、逆矩陣、外框
    for (let i = 0; i < T101_NSEC; i++) {
      const P = this.poses[i], q = S[i], a = P.a;
      // 世界矩陣：v' = A (v − O − 原本的質心) + O + 質心
      const lx = this.ox, ly = this.oy + q.y0 + q.h / 2, lz = this.oz + q.cz;
      const tx = this.ox + P.cx - (a[0] * lx + a[1] * ly + a[2] * lz), ty = this.oy + P.cy - (a[3] * lx + a[4] * ly + a[5] * lz), tz = this.oz + P.cz - (a[6] * lx + a[7] * ly + a[8] * lz);
      this.mats[i].set(a[0], a[1], a[2], tx, a[3], a[4], a[5], ty, a[6], a[7], a[8], tz, 0, 0, 0, 1);
      const det = a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]), id = 1 / det, Iv = this.inv, o = i * 9;
      Iv[o] = (a[4] * a[8] - a[5] * a[7]) * id; Iv[o + 1] = (a[2] * a[7] - a[1] * a[8]) * id; Iv[o + 2] = (a[1] * a[5] - a[2] * a[4]) * id;
      Iv[o + 3] = (a[5] * a[6] - a[3] * a[8]) * id; Iv[o + 4] = (a[0] * a[8] - a[2] * a[6]) * id; Iv[o + 5] = (a[2] * a[3] - a[0] * a[5]) * id;
      Iv[o + 6] = (a[3] * a[7] - a[4] * a[6]) * id; Iv[o + 7] = (a[1] * a[6] - a[0] * a[7]) * id; Iv[o + 8] = (a[0] * a[4] - a[1] * a[3]) * id;
      const ex = Math.abs(a[0]) * q.hw + Math.abs(a[1]) * q.h / 2 + Math.abs(a[2]) * q.hd, ey = Math.abs(a[3]) * q.hw + Math.abs(a[4]) * q.h / 2 + Math.abs(a[5]) * q.hd, ez = Math.abs(a[6]) * q.hw + Math.abs(a[7]) * q.h / 2 + Math.abs(a[8]) * q.hd;
      const B = this.aabb, b6 = i * 6, wx = this.ox + P.cx, wy = this.oy + P.cy, wz = this.oz + P.cz;
      B[b6] = wx - ex; B[b6 + 1] = wx + ex; B[b6 + 2] = wy - ey; B[b6 + 3] = wy + ey; B[b6 + 4] = wz - ez; B[b6 + 5] = wz + ez;
    }
  }
  /** 目前（DESTRUCT.time）的姿態、矩陣、碰撞資料 */
  ensure() {
    const s = this.slot;
    const t0 = s >= 0 ? DESTRUCT.t0[s] : -1;
    if (t0 === this.t0C && DESTRUCT.time === this.tC) return;
    if (t0 < 0) { this.t0C = t0; this.tC = DESTRUCT.time; this.U.uT101F.value = 0; for (const m of this.mats) m.identity(); return; }
    if (this.planT0 !== t0) this.plan();
    this.t0C = t0; this.tC = DESTRUCT.time;
    this.U.uT101F.value = 1;
    this.fill(Math.max(0, DESTRUCT.time - t0));
  }
  /** 第 i 節目前的質心（世界座標；ensure 之後） */
  center(i: number, out: THREE.Vector3) { const P = this.poses[i]; return out.set(this.ox + P.cx, this.oy + P.cy, this.oz + P.cz); }
  /** 第 i 節目前的世界外框 [x0, x1, y0, y1, z0, z1]（ensure 之後） */
  box(i: number) { return this.aabb.subarray(i * 6, i * 6 + 6); }
  /** 第 i 節方塊座標 (lx, ly, lz)（以質心為原點、未變形的方塊）→ 世界座標（ensure 之後） */
  local(i: number, lx: number, ly: number, lz: number, out: THREE.Vector3) {
    const P = this.poses[i], a = P.a;
    return out.set(this.ox + P.cx + a[0] * lx + a[1] * ly + a[2] * lz, this.oy + P.cy + a[3] * lx + a[4] * ly + a[5] * lz, this.oz + P.cz + a[6] * lx + a[7] * ly + a[8] * lz);
  }
  /** 第 i 節目前被壓的比例（0 = 完好、1 = 壓到底；ensure 之後） */
  crushed(i: number) { return this.phi[i]; }
  /**
   * 碰撞：(x, z) 這一條垂直線上，倒塌中的各節（OBB）最高到哪裡；y 有給而且在某一節的底下 1.5 m 以上（傾斜的上段伸出去的那一側底下）→ 那一節不算。都沒有 → -Infinity
   */
  top(x: number, z: number, y = Infinity): number {
    const A = this.area; if (this.planT0 >= 0 && (x < A[0] || x > A[2] || z < A[1] || z > A[3])) return -Infinity;
    this.ensure();
    if (this.t0C < 0) return -Infinity;
    const B = this.aabb, I = this.inv;
    let best = -Infinity;
    for (let i = 0; i < T101_NSEC; i++) {
      const b6 = i * 6; if (x < B[b6] - PAD || x > B[b6 + 1] + PAD || z < B[b6 + 4] - PAD || z > B[b6 + 5] + PAD) continue;
      const P = this.poses[i], o = i * 9;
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
  /** 每一幀（DESTRUCT.update 之後）：外牆、碎塊落下的範圍壓垮城市建築（46.73 的粉塵照舊） */
  tick() {
    if (!this.active()) return;
    if (this.planT0 !== DESTRUCT.t0[this.slot]) this.plan();
    const t = this.elapsed();
    for (let k = 0; k < this.hits.length; k++) {
      const h = this.hits[k]; if (this.hitDone[k] || t < h.t) continue;
      this.hitDone[k] = true;
      DESTRUCT.crush(h.x, groundHeight(h.x, h.z), h.z, h.r);
    }
  }
  reset() { this.planT0 = -1; this.tC = NaN; this.hitDone.fill(false); }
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
