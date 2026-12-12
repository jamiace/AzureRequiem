import * as THREE from 'three';
import { DESTRUCT } from './destruct';
import { groundHeight } from './terrain';
import { structAdd } from './meshCollider';

/**
 * 46.79（導演指定倒法，取代 46.77 的「漸進式壓垮」）：台北 101 的倒塌。
 *   1. 塔在離地 1/3 高（T101_YB = 1016 / 3 ≈ 339 m，局部座標）斷成兩截：上段 = 上面 2/3、下段 = 下面 1/3。
 *   2. 上段以「被打那一面」的斷口外緣為支點（鉸點），慢慢往被打的那一面傾斜（0 → 25°，TILT 秒）；斷口一開始就冒粉塵、碎塊，越來越大。
 *   3. 46.81（導演）：一開始傾斜就同時往下掉（0.45 g，先慢後快；不再等傾角到 25°）：一路壓垮下段，下段的頂（hT）跟著鉸點往下 → 下段越來越矮，直到剩 STUB（70 m）的殘段；
 *      傾角 0 → 25°（TILT 秒）→ 35°（壓到殘段），鉸點同時往外滑到殘段底部的外緣外面（peU → peS）。粉塵包住整個下段。
 *   4. 上段繞殘段外緣的鉸點翻倒（剛體棒：θ'' = 3g / 2L · sin θ），碰到地面（tG）：粉塵變大、往外擴散；之後上段慢慢沉進地面（SINK 秒）消失。
 *      下段留下焦黑、頂部參差的殘段（著色器：uT101J 讓殘段頂的頂點往下錯開；Port03 的 uT101Char 燒黑）。
 *   5. 粉塵往外擴散到約 1,500 ft（457 m）（落地後 DUST_GROW 秒），停一下（DUST_HOLD），再慢慢散掉（DUST_FADE）。
 *      46.80（導演：煙塵高度、廣度都 ×2）：粉塵牆外緣 914 m（DUST_R0 300、DUST_V 48：到最大的時間不變）。
 *   46.80 觸地線：上段翻倒時，底面（殘段外緣 CONTACT_U0 m 以外）降到殘段頂 + CONTACT_H 的那一刻算「碰到」；從第一個碰到的點（tFirst）開始，
 *      碰到的範圍沿倒向往塔頂落點擴大（frontAt），CollapseFx 沿著它噴巨大的粉塵，落地（tG）再接粉塵牆。
 *   不穿模：鉸點取上段最寬的燈帶在倒向上的最外緣，上段每一點到鉸點的倒向距離 u ≥ 0 → 傾角 < 90° 時鉸點是上段最低的點；
 *     下段的頂 hT = 鉸點的高度 → 上段整個在 y = hT 這個水平面以上、下段整個在它以下。
 *     翻倒時鉸點在殘段最寬處（地面）外 2 m：上段的點不是在鉸點以上，就是在殘段外面（t101collapse-test 全程檢查）。
 *   裙樓（購物中心）不屬於 101：自己的槽、自己的耐久、照一般建築倒塌（Port03）。
 *   46.80（導演：上段實際落在哪裡，那裡的東西就要被壓垮）：上段落地的地面範圍（倒向 × 長約 677 m × 上段寬，加 FP_MARGIN）碰到的
 *     城市建築、地標（含裙樓）各自照一般倒塌（DESTRUCT.crushSlot → bldCollapse：灰煙、粉塵）；倒的時刻 = 上段往下掉、翻倒、沉進地面的過程中，
 *     上段的底面在那棟建築的倒向範圍內降到建築頂 + CRUSH_LEAD 的那一刻（不是全部同時倒）。範圍外的建築不受影響。
 *   畫面：每節一個仿射矩陣（著色器 T101_VERT_*）、深度補畫（VolumetricSky）、碰撞（top）用同一組矩陣，三者一致。
 */
export const T101F_K = 2;
const K = T101F_K;
/** 塔頂（塔尖）高度、斷裂高度（局部 m） */
export const T101_H = 508 * K;
export const T101_YB = T101_H / 3;
/**
 * 一節：底面高度 y0、高 h、半寬（x）hw、半深（z）hd、中心的 z 偏移 cz（局部座標：地面中心 = 原點、已乘 K）；
 *   oct：塔身的平面是四角內凹的方形（t101Outline），碰撞再切掉四個角：|x| + |z| ≤ oct × hw
 *   tb：碰撞再加一組斜面：半寬 ≤ 底面 tb[0] → 頂面 tb[1] 線性變化
 */
export interface T101Sec { y0: number; h: number; hw: number; hd: number; cz: number; oct?: number; tb?: number[] }
const SEC_H = 33.6 * K, BODY0 = 110 * K;
/** 斷裂那一節（八節的第 2 節，287–354 m）在斷口的半寬（外牆 23K → 27.1K 線性，到燈帶下 1.4K） */
const B1Y0 = BODY0 + SEC_H, HWB = (23 + 4.1 * (T101_YB - B1Y0) / (SEC_H - 1.4 * K)) * K;
export const T101_HWB = HWB;
const body = (i: number) => ({ y0: BODY0 + i * SEC_H, h: SEC_H, hw: 27.6 * K, hd: 27.6 * K, cz: 0, oct: 1.76, tb: [23 * K, 27.8 * K] });
export const T101_SECS: T101Sec[] = [
  { y0: 0, h: 55 * K, hw: 31 * K, hd: 31 * K, cz: 0, oct: 1.76, tb: [31 * K, 28 * K] },            // 0 基座下半
  { y0: 55 * K, h: 55 * K, hw: 28 * K, hd: 28 * K, cz: 0, oct: 1.76, tb: [28 * K, 26.5 * K] },       // 1 基座上半（含如意圓飾）
  body(0),                                                                                         // 2 八節的第 1 節
  { y0: B1Y0, h: T101_YB - B1Y0, hw: HWB + 0.6, hd: HWB + 0.6, cz: 0, oct: 1.76, tb: [23 * K, HWB + 0.6] },      // 3 第 2 節的下半（到斷口）：下段的最上面
  { y0: T101_YB, h: B1Y0 + SEC_H - T101_YB, hw: 27.6 * K, hd: 27.6 * K, cz: 0, oct: 1.76, tb: [HWB + 0.4, 27.8 * K] },      // 4 第 2 節的上半（斷口以上）：上段的最下面
  ...Array.from({ length: 6 }, (_, i) => body(i + 2)),                                             // 5–10 第 3～8 節
  { y0: BODY0 + 8 * SEC_H, h: 438 * K - (BODY0 + 8 * SEC_H), hw: 20.5 * K, hd: 20.5 * K, cz: 0, oct: 1.76, tb: [48.9, 22.2] },      // 11 91–101 樓
  { y0: 438 * K, h: 18 * K, hw: 8 * K, hd: 8 * K, cz: 0, tb: [27, 9] },        // 12 屋頂機房＋塔尖底座
  { y0: 456 * K, h: 52 * K, hw: 2.6 * K, hd: 2.6 * K, cz: 0, tb: [12, 0.7] },    // 13 塔尖
];
export const T101_NSEC = T101_SECS.length;
/** 上段的第一節（以下 = 下段） */
export const T101_BRK = 4;
/** 一層樓的高度（真實約 4.2 m × K） */
export const T101_STOREY = 4.2 * K;
/** 平面外形（單位半寬；和 Port03 的 t101Outline 相同） */
export function t101Outline(): [number, number][] {
  const a = 0.76, b = 0.88, o: [number, number][] = [];
  const c: [number, number][] = [[1, -a], [1, a], [b, a], [b, b], [a, b]];
  for (let r = 0; r < 4; r++) { const cs = Math.cos(r * Math.PI / 2), sn = Math.sin(r * Math.PI / 2); for (const [x, z] of c) o.push([x * cs - z * sn, x * sn + z * cs]); }
  return o;
}
const OL = t101Outline();
/** 外形在方向 (dx, dz) 上最遠的投影（單位半寬） */
export const t101OlMax = (dx: number, dz: number) => OL.reduce((m, [x, z]) => Math.max(m, x * dx + z * dz), 0);
const DEG = Math.PI / 180;
/**
 * TILT：傾斜到 TH_DROP 的秒數；TH_DROP：TILT 秒時的傾角（46.81 起往下掉從 0 秒開始，不等這個角度）；TH_B：壓到殘段時的傾角；ACC、RAMP、VMAX：往下掉的加速度、加速度爬升秒數、最快速度；
 * STUB：殘段高度（局部 m）；G：翻倒用的重力；W0：翻倒的初始角速度；SINK：上段落地後沉進地面的秒數；
 * 粉塵（46.79 實機：落地後只有一小片淡淡的薄霧 → 改成貼地往外推的粉塵牆）：上段觸地時從 DUST_R0 開始，外緣以 DUST_V（m/s）往外推到 DUST_R（m，約 1,500 ft）；
 *   觸地後 DUST_HOLD 秒內持續補粉塵（維持覆蓋），之後 DUST_FADE 秒內停止補充；最後一批粒子的壽命（DUST_LIFE 秒）內慢慢變淡消失。JAG：殘段頂參差（m）
 */
export const T101F_T = { TILT: 6, TH_DROP: 25 * DEG, TH_B: 35 * DEG, ACC: 0.45 * 9.8, RAMP: 1.2, VMAX: 46, STUB: 70, G: 9.8, W0: 0.05, SINK: 18, DUST_R: 914, DUST_R0: 300, DUST_V: 48, DUST_HOLD: 45, DUST_FADE: 5, DUST_LIFE: 22, JAG: 12 };
const TAB_DT = 1 / 60;
/** 46.80：上段落地範圍的外擴（m）、底面降到建築頂上方多少就開始壓垮（m）、底面表的時間間隔（秒）與倒向格寬（m） */
export const T101_FP = { MARGIN: 6, LEAD: 3, DT: 0.1, BIN: 5, VBIN: 10, CONTACT_U0: 20, CONTACT_H: 12 };
/** 上段的取樣點（局部，x y z 交錯）：每節每 ≤ 10 m 一圈外形（20 點） */
const UP_PTS: Float64Array = (() => {
  const a: number[] = [];
  for (let i = T101_BRK; i < T101_NSEC; i++) {
    const q = T101_SECS[i], n = Math.max(1, Math.ceil(q.h / 10));
    for (let k = 0; k <= n; k++) { const y = q.y0 + q.h * k / n; for (const [ux, uz] of t101Outline()) a.push(ux * q.hw, y, uz * q.hd + q.cz); }
  }
  return Float64Array.from(a);
})();
/** 46.80：101 倒下的上段壓垮的一棟（城市建築或地標） */
export interface T101Crush {
  slot: number; name: string;
  /** 倒塌後幾秒壓垮；中心（世界）；中心在倒向上的距離、側向偏移（m，以塔中心）；建築頂（世界 y）；被 101 壓垮了（先前已經倒了的 = false） */
  t: number; x: number; z: number; u: number; v: number; top: number; by101: boolean; done: boolean;
}
/** 多邊形（u, v 交錯）和長方形 [u0, u1] × [v0, v1] 的交集（Sutherland–Hodgman）的範圍 [ua, ub, va, vb]；沒有交集回傳 null */
export function t101ClipU(pv: number[], u0: number, u1: number, v0: number, v1: number): number[] | null {
  let P = pv;
  const clip = (inside: (u: number, v: number) => boolean, cut: (au: number, av: number, bu: number, bv: number) => [number, number]) => {
    const o: number[] = [], n = P.length / 2; if (!n) return;
    for (let k = 0; k < n; k++) {
      const au = P[((k + n - 1) % n) * 2], av = P[((k + n - 1) % n) * 2 + 1], bu = P[k * 2], bv = P[k * 2 + 1], ia = inside(au, av), ib = inside(bu, bv);
      if (ib) { if (!ia) o.push(...cut(au, av, bu, bv)); o.push(bu, bv); } else if (ia) o.push(...cut(au, av, bu, bv));
    }
    P = o;
  };
  const cu = (c: number) => (au: number, av: number, bu: number, bv: number): [number, number] => { const t = (c - au) / (bu - au); return [c, av + (bv - av) * t]; };
  const cv = (c: number) => (au: number, av: number, bu: number, bv: number): [number, number] => { const t = (c - av) / (bv - av); return [au + (bu - au) * t, c]; };
  clip((u) => u >= u0, cu(u0)); clip((u) => u <= u1, cu(u1)); clip((_u, v) => v >= v0, cv(v0)); clip((_u, v) => v <= v1, cv(v1));
  if (P.length < 6) return null;
  let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity; for (let k = 0; k < P.length; k += 2) { a = Math.min(a, P[k]); b = Math.max(b, P[k]); c = Math.min(c, P[k + 1]); d = Math.max(d, P[k + 1]); }
  return [a, b, c, d];
}

/** 一節目前的姿態（質心相對原點、3×3，行優先） */
interface Pose { cx: number; cy: number; cz: number; a: Float64Array }
const PAD = 0.3;
/** 每節碰撞外形的半空間（方塊座標，原點 = 質心）：c · q ≤ lim，每 4 個數一條 */
const HS: Float64Array[] = T101_SECS.map((q) => {
  const L: number[] = [], h2 = q.h / 2, P = PAD;
  L.push(0, 1, 0, h2 + P, 0, -1, 0, h2 + P);
  L.push(1, 0, 0, q.hw + P, -1, 0, 0, q.hw + P, 0, 0, 1, q.hd + P, 0, 0, -1, q.hd + P);
  const a = q.tb ? (q.tb[0] + q.tb[1]) / 2 : 0, b = q.tb ? (q.tb[1] - q.tb[0]) / q.h : 0;
  if (q.tb) for (const [cx, cz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) L.push(cx, -b, cz, a + P);
  if (q.oct) for (const [cx, cz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { L.push(cx, 0, cz, q.oct * q.hw + P * 1.42); if (q.tb) L.push(cx, -q.oct * b, cz, q.oct * a + P * 1.42); }
  return Float64Array.from(L);
});
const sm = (u: number) => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };
/** 三次 Hermite：起點 a、終點 b、起終點的斜率（已乘區間長）m0、m1，u ∈ [0, 1] */
const herm = (a: number, b: number, m0: number, m1: number, u: number) => { u = Math.max(0, Math.min(1, u)); const u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * b + (u3 - u2) * m1; };
/** 繞水平軸 (nx, 0, nz)（單位向量）轉 ang 的 3×3（行優先）寫進 o */
function rotN(nx: number, nz: number, ang: number, o: Float64Array) {
  const c = Math.cos(ang), s = Math.sin(ang), t = 1 - c;
  o[0] = c + t * nx * nx; o[1] = -s * nz; o[2] = t * nx * nz;
  o[3] = s * nz; o[4] = c; o[5] = -s * nx;
  o[6] = t * nx * nz; o[7] = s * nx; o[8] = c + t * nz * nz;
}
const _R = new Float64Array(9);

/** 目前的倒塌狀態（特效、測試用；ensure 之後） */
export interface T101Info {
  /** 上段傾角（rad）、鉸點（世界）、下段的頂（世界 y）、上段沉進地面的深度 */
  th: number; px: number; py: number; pz: number; hTop: number; sink: number;
  /** 階段：0 傾斜、1 往下壓、2 翻倒、3 落地沉沒、4 上段消失 */
  phase: number;
  /** 粉塵半徑（m，以塔中心）、濃度（0～1） */
  dustR: number; dustK: number;
}

class T101FallState {
  slot = -1;
  /** 裙樓的槽（46.80：只有落在上段落地範圍裡才會被壓垮，和其他建築一樣） */
  podSlot = -1;
  ox = 0; oy = 0; oz = 0;
  /** 倒向（單位向量，被打的那一面）、斷裂高度（局部 m） */
  dx = 1; dz = 0; yBreak = T101_YB;
  planT0 = -1;
  /** 時間（倒塌後秒數）：開始往下掉（46.81：0）、壓到殘段（開始翻倒）、上段碰到地面、上段消失（= end）、粉塵最大、停止補粉塵（之後 DUST_LIFE 秒內散完） */
  tDrop = 0; tC = 18; tG = 25; end = 43; tDustMax = 39; tDustEnd = 67;
  /** 46.81：傾角到 TH_DROP（25°）的時刻（= TILT；往下掉從 0 秒就開始，和傾斜同時）、那一刻的角速度（rad/s） */
  t25 = 6; private w25 = 0;
  /** 鉸點在倒向上的距離：上段自己的外緣、殘段外緣外；落地角度、沉多深、地面（相對原點） */
  peU = 55; peS = 64; thG = 1.6; sinkD = 120; gRel = 0;
  /** 46.80：上段落地的地面範圍（倒向 u、側向 v，以塔中心；已加 FP_MARGIN）、壓垮的建築（依時間排序） */
  readonly fp = { u0: 0, u1: 0, v0: 0, v1: 0 };
  readonly crush: T101Crush[] = [];
  /** 46.80：上段第一次碰到（倒塌後秒數）；每個倒向格碰到的時刻（沒碰到 = Infinity） */
  tFirst = 25; private cT = new Float32Array(0);
  /** 倒塌後 t 秒：碰到的範圍在倒向上最遠到哪裡（m，以塔中心；還沒碰到 = -Infinity） */
  frontAt(t: number): number {
    if (t >= this.tG) return this.fp.u1 - T101_FP.MARGIN;
    let f = -Infinity; for (let i = 0; i < this.cT.length; i++) if (this.cT[i] <= t) f = this.uB0 + (i + 0.5) * T101_FP.BIN;
    return f;
  }
  /** 上段底面的高度表（相對原點）：[時間格][倒向格][側向格]、倒向格的起點、側向格的起點 */
  private uTab = new Float32Array(0); private uB0 = 0; private uNB = 0; private uNT = 0; private vB0 = 0; private vNB = 0;
  readonly area = [0, 0, 0, 0];
  private dTab = new Float64Array(2);
  private thTab = new Float64Array(2);
  private tCC = NaN; private t0C = -2;
  private readonly poses: Pose[] = Array.from({ length: T101_NSEC }, () => ({ cx: 0, cy: 0, cz: 0, a: new Float64Array(9) }));
  /** 這一節目前看不見（壓掉了、沉進地面了）：碰撞不算 */
  readonly hid = new Uint8Array(T101_NSEC);
  readonly mats: THREE.Matrix4[] = Array.from({ length: T101_NSEC }, () => new THREE.Matrix4());
  private readonly inv = new Float64Array(T101_NSEC * 9);
  private readonly aabb = new Float64Array(T101_NSEC * 6);
  /** uT101J：殘段頂（世界 y）、參差程度（m） */
  readonly U = { uSecM: { value: this.mats }, uT101F: { value: 0 }, uT101J: { value: new THREE.Vector2(0, 0) } };
  readonly info: T101Info = { th: 0, px: 0, py: 0, pz: 0, hTop: 0, sink: 0, phase: 0, dustR: 0, dustK: 0 };

  init(slot: number, x: number, y: number, z: number) { this.slot = slot; this.ox = x; this.oy = y; this.oz = z; this.tCC = NaN; }
  readonly hull: (Float32Array | null)[] = new Array(T101_NSEC).fill(null);
  setHull(i: number, pts: Float32Array) { this.hull[i] = pts; this.planT0 = -1; }
  /** 倒塌開始（DESTRUCT.t0 已設定）：倒向（被打的那一面）→ 算計畫。斷裂高度固定 1/3（yBreak 只記下來） */
  start(dx: number, dz: number, yBreak = T101_YB) {
    const L = Math.hypot(dx, dz);
    if (L > 1e-6) { this.dx = dx / L; this.dz = dz / L; } else { this.dx = 1; this.dz = 0; }
    this.yBreak = yBreak;
    this.plan();
  }
  active(): boolean { return this.slot >= 0 && DESTRUCT.t0[this.slot] >= 0; }
  elapsed(): number { return this.active() ? Math.max(0, DESTRUCT.time - DESTRUCT.t0[this.slot]) : -1; }
  upper(i: number) { return i >= T101_BRK; }

  private tab(T: Float64Array, t: number) {
    const x = Math.max(0, t) / TAB_DT, k = Math.min(T.length - 2, Math.floor(x)), u = Math.min(1, x - k);
    return T[k] + (T[k + 1] - T[k]) * u;
  }
  /** 上段原本的點 (x, y, z)（局部）在傾角 th、鉸點高度 py 時的高度（局部） */
  private uy(x: number, y: number, z: number, th: number, py: number) {
    rotN(this.dz, -this.dx, th, _R);
    const lx = x - this.dx * this.peU, ly = y - T101_YB, lz = z - this.dz * this.peU;
    return py + _R[3] * lx + _R[4] * ly + _R[5] * lz;
  }

  private plan() {
    const s = this.slot; if (s < 0) return;
    const T = T101F_T, S = T101_SECS, dx = this.dx, dz = this.dz;
    this.planT0 = DESTRUCT.t0[s]; this.tCC = NaN;
    const mp = t101OlMax(dx, dz);
    this.peU = 27.6 * K * mp + 0.3;      // 上段最寬的燈帶在倒向上的最外緣
    this.peS = 31 * K * mp + 2;           // 殘段最寬處（地面）外 2 m
    // ---- 往下壓：鉸點從 YB 掉到 STUB
    const DH = T101_YB - T.STUB, dt = 1 / 240;
    const dl: number[] = [0]; let t = 0, d = 0, v = 0, next = TAB_DT;
    while (d < DH && t < 60) { v = Math.min(T.VMAX, v + T.ACC * Math.min(1, t / T.RAMP) * dt); d = Math.min(DH, d + v * dt); t += dt; if (t >= next - 1e-9) { dl.push(d); next += TAB_DT; } }
    dl.push(DH, DH); this.dTab = Float64Array.from(dl);
    this.tDrop = 0; this.t25 = T.TILT; this.tC = Math.max(T.TILT + 1, t);
    // 傾角：0 → TH_DROP（t25）→ TH_B（tC）兩段三次 Hermite，t25 的角速度連續（兩段的平均角速度取小的 1.5 倍：兩段都單調）
    this.w25 = 1.5 * Math.min(T.TH_DROP / T.TILT, (T.TH_B - T.TH_DROP) / (this.tC - T.TILT));
    // ---- 地面（倒向上 100～700 m 的中位數，相對原點）
    const gs: number[] = []; for (let r = 100; r <= 700; r += 50) gs.push(groundHeight(this.ox + dx * (this.peS + r), this.oz + dz * (this.peS + r)) - this.oy);
    gs.sort((a, b) => a - b); this.gRel = gs[Math.floor(gs.length / 2)];
    // ---- 落地的角度：上段外形的角點（每節底、頂各 20 點）最低的碰到地面
    const corners: number[] = [];
    for (let i = T101_BRK; i < T101_NSEC; i++) { const q = S[i]; for (const y of [q.y0, q.y0 + q.h]) for (const [ux, uz] of OL) corners.push(ux * q.hw, y, uz * q.hd); }
    const minY = (th: number) => { let m = Infinity; for (let k = 0; k < corners.length; k += 3) m = Math.min(m, this.uy(corners[k], corners[k + 1], corners[k + 2], th, T.STUB)); return m; };
    let thG = T.TH_B; while (thG < 125 * DEG && minY(thG) > this.gRel) thG += 0.1 * DEG;
    this.thG = Math.max(92 * DEG, thG);
    // ---- 翻倒（剛體棒繞鉸點）：θ'' = 3g / 2L · sin θ
    const Lr = T101_H - T101_YB, kk = 3 * T.G / (2 * Lr), tl: number[] = [T.TH_B];
    let th = T.TH_B, w = T.W0; t = 0; next = TAB_DT;
    while (th < this.thG && t < 60) { w += kk * Math.sin(th) * dt; th = Math.min(this.thG, th + w * dt); t += dt; if (t >= next - 1e-9) { tl.push(th); next += TAB_DT; } }
    tl.push(this.thG, this.thG); this.thTab = Float64Array.from(tl);
    this.tG = this.tC + t;
    // 沉多深：落地時上段最高的角點離地面
    let mx = -Infinity; for (let k = 0; k < corners.length; k += 3) mx = Math.max(mx, this.uy(corners[k], corners[k + 1], corners[k + 2], this.thG, T.STUB));
    this.sinkD = mx - this.gRel + 12;
    this.end = this.tG + T.SINK;
    this.tDustMax = this.tG + (T.DUST_R - T.DUST_R0) / T.DUST_V; this.tDustEnd = this.tG + T.DUST_HOLD + T.DUST_FADE;
    // ---- 46.80：上段落地的地面範圍、上段底面的高度表、壓垮的建築
    this.crushPlan();
    // ---- 範圍：每 0.25 秒取樣各節的外框
    let x0 = this.ox - 200, x1 = this.ox + 200, z0 = this.oz - 200, z1 = this.oz + 200;
    for (let ts = 0; ts <= this.end + 0.26; ts += 0.25) {
      this.fill(Math.min(ts, this.end - 0.01));
      const B = this.aabb;
      for (let i = 0; i < T101_NSEC; i++) { if (this.hid[i]) continue; const o = i * 6; x0 = Math.min(x0, B[o] - 5); x1 = Math.max(x1, B[o + 1] + 5); z0 = Math.min(z0, B[o + 4] - 5); z1 = Math.max(z1, B[o + 5] + 5); }
    }
    this.tCC = NaN;
    this.area[0] = x0; this.area[1] = z0; this.area[2] = x1; this.area[3] = z1;
    DESTRUCT.fallOf.set(s, this.end);
    structAdd(x0, z0, x1, z1, this.oy + T101_H);
  }

  /** 上段的取樣點在姿態 (th, pe, py) 時的 (u, y, v)（以塔中心，相對原點）寫進 out */
  private upUYV(th: number, pe: number, py: number, out: Float64Array) {
    const P = UP_PTS, dx = this.dx, dz = this.dz, ux = dx * this.peU, uz = dz * this.peU;
    rotN(dz, -dx, th, _R);
    for (let k = 0; k < P.length; k += 3) {
      const lx = P[k] - ux, ly = P[k + 1] - T101_YB, lz = P[k + 2] - uz;
      const wx = dx * pe + _R[0] * lx + _R[1] * ly + _R[2] * lz, wy = py + _R[3] * lx + _R[4] * ly + _R[5] * lz, wz = dz * pe + _R[6] * lx + _R[7] * ly + _R[8] * lz;
      out[k] = wx * dx + wz * dz; out[k + 1] = wy; out[k + 2] = wz * dx - wx * dz;
    }
  }
  private readonly _uyv = new Float64Array(UP_PTS.length);
  /** 倒向 [a, b]、側向 [c, d]（m）內，上段底面在倒塌後幾秒降到 y（相對原點）以下；不會 → end */
  crushTime(a: number, b: number, c: number, d: number, y: number): number {
    const F = T101_FP, nB = this.uNB, nV = this.vNB, T = this.uTab, nT = this.uNT, row = nB * nV;
    // 只碰到外擴那一圈的：算上段最靠近它的那一格
    const fp = this.fp, M = F.MARGIN, cl = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);
    a = cl(a, fp.u0 + M, fp.u1 - M); b = cl(b, fp.u0 + M, fp.u1 - M); c = cl(c, fp.v0 + M, fp.v1 - M); d = cl(d, fp.v0 + M, fp.v1 - M);
    const i0 = Math.max(0, Math.floor((a - this.uB0) / F.BIN)), i1 = Math.min(nB - 1, Math.floor((b - this.uB0) / F.BIN));
    let j0 = Math.max(0, Math.floor((c - this.vB0) / F.VBIN)), j1 = Math.min(nV - 1, Math.floor((d - this.vB0) / F.VBIN));
    if (i1 < i0 || j1 < j0) return this.end;
    // 上段在這裡比較窄（塔尖那一頭）、這幾格從頭到尾都沒有上段：改看同一個倒向範圍的整個寬度
    { let any = false; for (let i = i0; i <= i1 && !any; i++) for (let j = j0; j <= j1; j++) if (T[(nT - 1) * row + i * nV + j] < Infinity) { any = true; break; } if (!any) { j0 = 0; j1 = nV - 1; } }
    for (let ti = 0; ti < nT; ti++) for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) if (T[ti * row + i * nV + j] <= y) return Math.min(this.tG, ti * F.DT);
    // 落地之後：沉進地面（整段往下 sink）
    let m = Infinity; for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) m = Math.min(m, T[(nT - 1) * row + i * nV + j]);
    const need = m - y; if (!(need <= this.sinkD)) return this.end;
    let lo = 0, hi = 1; for (let k = 0; k < 30; k++) { const md = (lo + hi) / 2; if (this.sinkD * sm(md) >= need) hi = md; else lo = md; }
    return this.tG + hi * T101F_T.SINK;
  }
  /** 46.80：落地範圍（上段落地姿態的取樣點投影到地面）、上段底面的高度表（每 DT 秒到落地）、範圍碰到的建築與倒的時刻 */
  private crushPlan() {
    const T = T101F_T, F = T101_FP, O = this._uyv, n = UP_PTS.length, dx = this.dx, dz = this.dz;
    this.upUYV(this.thG, this.peS, T.STUB, O);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let k = 0; k < n; k += 3) { u0 = Math.min(u0, O[k]); u1 = Math.max(u1, O[k]); v0 = Math.min(v0, O[k + 2]); v1 = Math.max(v1, O[k + 2]); }
    const fp = this.fp; fp.u0 = u0 - F.MARGIN; fp.u1 = u1 + F.MARGIN; fp.v0 = v0 - F.MARGIN; fp.v1 = v1 + F.MARGIN;
    // 底面表
    this.uB0 = Math.floor(fp.u0 / F.BIN) * F.BIN - F.BIN * 4; this.uNB = Math.ceil((fp.u1 + F.BIN * 4 - this.uB0) / F.BIN) + 1;
    this.vB0 = Math.floor(fp.v0 / F.VBIN) * F.VBIN - F.VBIN; this.vNB = Math.ceil((fp.v1 + F.VBIN - this.vB0) / F.VBIN) + 1;
    this.uNT = Math.floor(this.tG / F.DT) + 2;
    const nB = this.uNB, nV = this.vNB, RW = nB * nV;
    if (this.uTab.length !== this.uNT * RW) this.uTab = new Float32Array(this.uNT * RW);
    const U = this.uTab; U.fill(Infinity);
    for (let ti = 0; ti < this.uNT; ti++) {
      const p = this.poseAt(Math.min(this.tG, ti * F.DT)); this.upUYV(p.th, p.pe, p.py, O);
      const row = ti * RW;
      for (let k = 0; k < n; k += 3) {
        const i = Math.floor((O[k] - this.uB0) / F.BIN), j = Math.floor((O[k + 2] - this.vB0) / F.VBIN); if (i < 0 || i >= nB || j < 0 || j >= nV) continue;
        const o = row + i * nV + j; if (O[k + 1] < U[o]) U[o] = O[k + 1];
      }
    }
    // 觸地線：每個倒向格（殘段外緣 CONTACT_U0 以外）底面降到殘段頂 + CONTACT_H 的時刻
    {
      const thr = Math.max(T101F_T.STUB, this.gRel) + F.CONTACT_H, uA = this.peS + F.CONTACT_U0, uE = fp.u1 - F.MARGIN;
      if (this.cT.length !== nB) this.cT = new Float32Array(nB);
      this.cT.fill(Infinity); this.tFirst = this.tG;
      for (let i = 0; i < nB; i++) {
        const uc = this.uB0 + (i + 0.5) * F.BIN; if (uc < uA || uc > uE) continue;
        for (let ti = 0; ti < this.uNT && this.cT[i] === Infinity; ti++) for (let j = 0; j < nV; j++) if (U[ti * RW + i * nV + j] <= thr) { this.cT[i] = Math.min(this.tG, ti * F.DT); break; }
        if (this.cT[i] === Infinity) this.cT[i] = this.tG;
        this.tFirst = Math.min(this.tFirst, this.cT[i]);
      }
    }
    // 範圍碰到的建築（城市建築：外形；地標：外框內取樣）
    const C = this.crush; C.length = 0;
    const cs = [[fp.u0, fp.v0], [fp.u1, fp.v0], [fp.u1, fp.v1], [fp.u0, fp.v1]].map(([u, v]) => [this.ox + dx * u - dz * v, this.oz + dz * u + dx * v]);
    const ax0 = Math.min(...cs.map((c) => c[0])), ax1 = Math.max(...cs.map((c) => c[0])), az0 = Math.min(...cs.map((c) => c[1])), az1 = Math.max(...cs.map((c) => c[1]));
    const toU = (x: number, z: number) => (x - this.ox) * dx + (z - this.oz) * dz, toV = (x: number, z: number) => (z - this.oz) * dx - (x - this.ox) * dz;
    const add = (slot: number, name: string, r: number[], top: number) => {
      const x = DESTRUCT.at[slot * 3], z = DESTRUCT.at[slot * 3 + 2];
      C.push({ slot, name, t: this.crushTime(r[0], r[1], r[2], r[3], top - this.oy + F.LEAD), x, z, u: toU(x, z), v: toV(x, z), top, by101: false, done: false });
    };
    const D = DESTRUCT;
    if (D.cityIn && D.cityFoot && D.bSlot) for (const i of D.cityIn(ax0, az0, ax1, az1)) {
      const s = D.bSlot[i], f = D.cityFoot(i); if (s < 0 || !f.poly) continue;
      const pv: number[] = []; for (let k = 0; k < f.poly.length; k += 2) pv.push(toU(f.poly[k], f.poly[k + 1]), toV(f.poly[k], f.poly[k + 1]));
      const r = t101ClipU(pv, fp.u0, fp.u1, fp.v0, fp.v1); if (r) add(s, 'b' + i, r, f.floor + f.h);
    }
    for (const q of D.regions) {
      if (q.slot === this.slot || q.bb[2] < ax0 || q.bb[0] > ax1 || q.bb[3] < az0 || q.bb[1] > az1) continue;
      const st = Math.max(3, Math.max(q.bb[2] - q.bb[0], q.bb[3] - q.bb[1]) / 300);
      let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
      for (let x = q.bb[0]; x <= q.bb[2] + 1e-6; x += st) for (let z = q.bb[1]; z <= q.bb[3] + 1e-6; z += st) {
        const u = toU(x, z), v = toV(x, z); if (u < fp.u0 || u > fp.u1 || v < fp.v0 || v > fp.v1) continue;
        if (q.inside && !q.inside(x, z)) continue;
        a = Math.min(a, u); b = Math.max(b, u); c = Math.min(c, v); d = Math.max(d, v);
      }
      if (a <= b) add(q.slot, q.name, [a, b, c, d], q.top);
    }
    C.sort((p, q) => p.t - q.t);
  }
  /** 粉塵半徑（m）、濃度（0～1）（倒塌後 t 秒） */
  dustAt(t: number): [number, number] {
    const T = T101F_T;
    if (t < this.tG) return [160 + 120 * Math.max(0, t) / this.tG, 0.55 + 0.45 * Math.max(0, t) / this.tG];
    const R = Math.min(T.DUST_R, T.DUST_R0 + T.DUST_V * (t - this.tG));
    const k = Math.max(0, Math.min(1, 1 - (t - this.tG - T.DUST_HOLD) / T.DUST_FADE));
    return [R, k];
  }

  /** 倒塌後 t 秒：每節的姿態、矩陣、逆矩陣、外框、特效資訊 */
  /** 倒塌後 t 秒：上段的傾角、鉸點（倒向距離、高度）、沉多深、階段（寫進 _ps） */
  private readonly _ps = { th: 0, pe: 0, py: 0, sink: 0, phase: 0 };
  private poseAt(t: number) {
    const T = T101F_T, o = this._ps;
    o.sink = 0;
    if (t < this.tC) {
      // 46.81（導演）：一開始傾斜就同時往下掉（先慢後快），一路壓垮下段；傾角到 25° 不再是「開始掉」的時刻
      const d = this.tab(this.dTab, t - this.tDrop), f = d / (T101_YB - T.STUB);
      o.py = T101_YB - d; o.pe = this.peU + (this.peS - this.peU) * f;
      if (t < this.t25) { o.phase = 0; o.th = herm(0, T.TH_DROP, 0, this.w25 * this.t25, t / this.t25); }
      else { o.phase = 1; const D = this.tC - this.t25; o.th = herm(T.TH_DROP, T.TH_B, this.w25 * D, 0, (t - this.t25) / D); }
    } else {
      o.th = this.tab(this.thTab, t - this.tC); o.pe = this.peS; o.py = T.STUB; o.phase = 2;
      if (t >= this.tG) { o.phase = 3; o.sink = this.sinkD * sm((t - this.tG) / T.SINK); if (t >= this.end) o.phase = 4; }
    }
    return o;
  }
  private fill(t: number) {
    const T = T101F_T, S = T101_SECS, I = this.info, dx = this.dx, dz = this.dz;
    const ps = this.poseAt(t), th = ps.th, pe = ps.pe, py = ps.py, sink = ps.sink, phase = ps.phase, gone = phase === 4;
    const hT = Math.min(T101_YB, py);
    I.th = th; I.sink = sink; I.phase = phase; I.hTop = this.oy + hT;
    I.px = this.ox + dx * pe; I.py = this.oy + py - sink; I.pz = this.oz + dz * pe;
    const [R, dk] = this.dustAt(t); I.dustR = R; I.dustK = dk;
    this.U.uT101J.value.set(this.oy + hT, t > this.tC ? T.JAG * sm((t - this.tC) / 3) : 0);
    // ---- 下段：比 hT 高的部分壓掉（跨過 hT 的那一節壓扁到 hT；整節在 hT 以上的縮成一點、藏起來）
    for (let i = 0; i < T101_BRK; i++) {
      const q = S[i], P = this.poses[i], a = P.a; a.fill(0);
      if (q.y0 + q.h <= hT + 1e-6) { a[0] = a[4] = a[8] = 1; P.cx = 0; P.cy = q.y0 + q.h / 2; P.cz = q.cz; this.hid[i] = 0; }
      else if (q.y0 >= hT - 0.05) { a[0] = a[4] = a[8] = 1e-3; P.cx = 0; P.cy = hT - 8; P.cz = q.cz; this.hid[i] = 1; }
      else { const sy = (hT - q.y0) / q.h; a[0] = a[8] = 1; a[4] = sy; P.cx = 0; P.cy = q.y0 + q.h * sy / 2; P.cz = q.cz; this.hid[i] = 0; }
    }
    // ---- 上段：繞鉸點轉 th（轉軸 = 上 × 倒向：頂端往倒向），鉸點在 (pe, py)，再往下沉 sink
    rotN(dz, -dx, th, _R);
    const p0x = dx * this.peU, p0z = dz * this.peU;
    for (let i = T101_BRK; i < T101_NSEC; i++) {
      const q = S[i], P = this.poses[i], a = P.a;
      if (gone) { a.fill(0); a[0] = a[4] = a[8] = 1e-3; P.cx = dx * (this.peS + 300); P.cy = this.gRel - 400; P.cz = dz * (this.peS + 300); this.hid[i] = 1; continue; }
      this.hid[i] = 0;
      for (let k = 0; k < 9; k++) a[k] = _R[k];
      const lx = -p0x, ly = q.y0 + q.h / 2 - T101_YB, lz = q.cz - p0z;
      P.cx = dx * pe + _R[0] * lx + _R[1] * ly + _R[2] * lz; P.cy = py - sink + _R[3] * lx + _R[4] * ly + _R[5] * lz; P.cz = dz * pe + _R[6] * lx + _R[7] * ly + _R[8] * lz;
    }
    // ---- 矩陣、逆矩陣、外框
    for (let i = 0; i < T101_NSEC; i++) {
      const P = this.poses[i], q = S[i], a = P.a;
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
  ensure() {
    const s = this.slot;
    const t0 = s >= 0 ? DESTRUCT.t0[s] : -1;
    if (t0 === this.t0C && DESTRUCT.time === this.tCC) return;
    if (t0 < 0) { this.t0C = t0; this.tCC = DESTRUCT.time; this.U.uT101F.value = 0; this.U.uT101J.value.set(0, 0); this.hid.fill(0); for (const m of this.mats) m.identity(); return; }
    if (this.planT0 !== t0) this.plan();
    this.t0C = t0; this.tCC = DESTRUCT.time;
    this.U.uT101F.value = 1;
    this.fill(Math.max(0, DESTRUCT.time - t0));
  }
  center(i: number, out: THREE.Vector3) { const P = this.poses[i]; return out.set(this.ox + P.cx, this.oy + P.cy, this.oz + P.cz); }
  box(i: number) { return this.aabb.subarray(i * 6, i * 6 + 6); }
  /** 第 i 節方塊座標 (lx, ly, lz)（以質心為原點、未變形的方塊）→ 世界座標（ensure 之後） */
  local(i: number, lx: number, ly: number, lz: number, out: THREE.Vector3) {
    const P = this.poses[i], a = P.a;
    return out.set(this.ox + P.cx + a[0] * lx + a[1] * ly + a[2] * lz, this.oy + P.cy + a[3] * lx + a[4] * ly + a[5] * lz, this.oz + P.cz + a[6] * lx + a[7] * ly + a[8] * lz);
  }
  /** 碰撞：(x, z) 這一條垂直線上，倒塌中的各節（OBB）最高到哪裡；y 在某一節底下 1.5 m 以上 → 那一節不算。都沒有 → -Infinity */
  top(x: number, z: number, y = Infinity): number {
    const A = this.area; if (this.planT0 >= 0 && (x < A[0] || x > A[2] || z < A[1] || z > A[3])) return -Infinity;
    this.ensure();
    if (this.t0C < 0) return -Infinity;
    const B = this.aabb, I = this.inv;
    let best = -Infinity;
    for (let i = 0; i < T101_NSEC; i++) {
      if (this.hid[i]) continue;
      const b6 = i * 6; if (x < B[b6] - PAD || x > B[b6 + 1] + PAD || z < B[b6 + 4] - PAD || z > B[b6 + 5] + PAD) continue;
      const P = this.poses[i], o = i * 9;
      const rx = x - this.ox - P.cx, rz = z - this.oz - P.cz, ry0 = -this.oy - P.cy;
      let lo = -Infinity, hi = Infinity;
      const C = HS[i];
      for (let k = 0; k < C.length; k += 4) {
        const c0 = C[k], c1 = C[k + 1], c2 = C[k + 2];
        const g0 = c0 * I[o] + c1 * I[o + 3] + c2 * I[o + 6], g1 = c0 * I[o + 1] + c1 * I[o + 4] + c2 * I[o + 7], g2 = c0 * I[o + 2] + c1 * I[o + 5] + c2 * I[o + 8];
        const f0 = g0 * rx + g1 * ry0 + g2 * rz, r = C[k + 3] - f0;
        if (Math.abs(g1) < 1e-12) { if (r < 0) { lo = Infinity; hi = -Infinity; break; } continue; }
        const yy = r / g1; if (g1 > 0) { if (yy < hi) hi = yy; } else if (yy > lo) lo = yy;
      }
      if (lo > hi) continue;
      if (y < lo - 1.5) continue;
      if (hi > best) best = hi;
    }
    return best;
  }
  /** 每一幀（DESTRUCT.update 之後）：上段的底面降到建築頂的那一刻壓垮那一棟（落地範圍外的建築、裙樓不受影響） */
  tick() {
    if (!this.active()) return;
    if (this.planT0 !== DESTRUCT.t0[this.slot]) this.plan();
    const t = this.elapsed();
    for (const c of this.crush) { if (c.t > t) break; if (c.done) continue; c.done = true; c.by101 = DESTRUCT.crushSlot(c.slot); }
  }
  reset() { this.planT0 = -1; this.tCC = NaN; for (const c of this.crush) c.done = c.by101 = false; }
}
export const T101F = new T101FallState();
DESTRUCT.onReset.push(() => T101F.reset());
DESTRUCT.onTick.push(() => T101F.tick());

/** 著色器（頂點）：宣告。aSec = 節 + 2（沒有這個屬性的網格預設 0 或 1：不動）；uT101J = 殘段頂（世界 y）、參差（m） */
export const T101_VERT_HEAD = `attribute float aSec; uniform mat4 uSecM[${T101_NSEC}]; uniform float uT101F; uniform vec2 uT101J;\n`;
/** 放在 #include <beginnormal_vertex> 之後（法線跟著轉；壓扁時用逆轉置） */
export const T101_VERT_NORMAL = `
  if (uT101F > 0.5 && aSec > 1.5) { mat3 tN = mat3(uSecM[int(aSec + 0.5) - 2]); objectNormal = normalize(transpose(inverse(tN)) * objectNormal); }
`;
/** 放在 #include <begin_vertex> 之後（網格的頂點就是世界座標）。下段在殘段頂的頂點：依原本的位置往下錯開 0～JAG m（參差的斷口） */
export const T101_VERT_BODY = `
  if (uT101F > 0.5 && aSec > 1.5) {
    vec3 t1P = transformed;
    transformed = (uSecM[int(aSec + 0.5) - 2] * vec4(transformed, 1.0)).xyz;
    if (aSec < ${(T101_BRK + 1.5).toFixed(1)} && uT101J.y > 0.0 && transformed.y > uT101J.x - 1.0)
      transformed.y -= uT101J.y * fract(sin(dot(floor(t1P.xz * 0.11), vec2(12.9898, 78.233))) * 43758.5453);
  }
`;
