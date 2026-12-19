import * as THREE from 'three';
import { D03_TUNNELS } from '../world/d03Tunnels';
import { BLD_HK } from '../world/bldScale';
/**
 * 第 45.29 版：淡水河口保衛戰用到的地理位置（遊戲座標：x 東、z 南，公尺；原點 = 淡水河口）。
 *
 * M3_TUNNEL：觀音山隧道南管的中心線（八里端 → 五股端），每點 = 路面高。
 *   讀第三關的隧道資料（src/world/d03Tunnels.ts，南管）。
 * M3_CENTER：國際會議中心（虛構；導演指定取代三重聯合醫院的位置）。座標由第三關場景線提供。
 */
export const M3_TUNNEL: THREE.Vector3[] = (() => {
  // 南管真實中心線（每 10 m 一點）取每 100 m 一點，最後一點是五股端洞口
  const P = D03_TUNNELS[0].pts, n = P.length / 3, out: THREE.Vector3[] = [];
  for (let k = 0; k < n; k += 10) out.push(new THREE.Vector3(P[k * 3], P[k * 3 + 2], P[k * 3 + 1]));
  if ((n - 1) % 10) out.push(new THREE.Vector3(P[(n - 1) * 3], P[(n - 1) * 3 + 2], P[(n - 1) * 3 + 1]));
  return out;
})();
export const M3_TUNNEL_HALF_W = D03_TUNNELS[0].w / 2, M3_TUNNEL_H = D03_TUNNELS[0].h;      // 45.45：跟著隧道資料（寬 37.5、高 30）
export const M3_CENTER = { x: 16230, y: 37, z: 26105 };      // 第 45.29 版（導演指定：取代三重聯合醫院）：場景線給的院區中心；半徑 150 m 內建築已清除、地面整平（約 37 m）

const _ab = new THREE.Vector3(), _ap = new THREE.Vector3();
/** 位置在隧道斷面內：回傳沿隧道的比例 s（0 = 八里端、1 = 五股端）；不在裡面 = null */
export function m3TunnelInside(p: THREE.Vector3): { s: number } | null {
  const T = M3_TUNNEL, L = T.length;
  const a0 = T[0], b0 = T[L - 1];
  if (p.x < Math.min(a0.x, b0.x) - 60 || p.x > Math.max(a0.x, b0.x) + 60 || p.z < Math.min(a0.z, b0.z) - 60 || p.z > Math.max(a0.z, b0.z) + 60) return null;
  let acc = 0, total = 0;
  for (let i = 0; i < L - 1; i++) total += T[i].distanceTo(T[i + 1]);
  for (let i = 0; i < L - 1; i++) {
    const a = T[i], b = T[i + 1];
    _ab.subVectors(b, a); const len = _ab.length();
    _ab.y = 0; const lh = _ab.length() || 1; _ab.multiplyScalar(1 / lh);
    _ap.subVectors(p, a); const s = _ap.x * _ab.x + _ap.z * _ab.z;
    if (s >= -1 && s <= lh + 1) {
      const lat = Math.abs(_ap.x * _ab.z - _ap.z * _ab.x);
      const road = a.y + (b.y - a.y) * (s / lh);
      if (lat <= M3_TUNNEL_HALF_W + 2 && p.y >= road - 2 && p.y <= road + M3_TUNNEL_H + 2) return { s: (acc + Math.max(0, s)) / total };
    }
    acc += len;
  }
  return null;
}

/**
 * 國際會議中心（虛構：新北高譚市國際會議中心，位於三重）的量體（相對中心點，公尺；x 東、z 南，正面朝北 = −z）。
 *   45.33：外型參考導演給的香港會議展覽中心照片重新設計（原創造型，不是複製）：
 *   白色石材基座上，中央一片向前上揚的大翼形屋頂蓋住多層玻璃帷幕圓廳，兩側各一片較低的翼形屋頂層層展開，
 *   正面入口再一片低矮的雨遮翼。畫面（ConferenceView）與玩家撞建築的判定共用這一份。【提案】尺寸見下。
 */
export const M3_CENTER_YAW = 0;      // 建築方向（弧度，0 = 正面朝北）
/** 基座（白色石材，圓角矩形）：寬 w（東西）、深 d（南北）、高 h、圓角半徑 r【提案】236×160 m、高 12 m（47.20 起畫面與碰撞的高度再 × BLD_HK；這裡的數字都是拉高前的） */
export const M3_PODIUM = { w: 236, d: 160, h: 12, r: 22 };
/**
 * 翼形屋頂：平面是橢圓（中心 cx,cz；東西半軸 ax；北側半軸 azN、南側半軸 azS），
 *   屋頂上緣高度 top(nx, nz)（nx、nz = 正規化座標 −1～1，nz < 0 = 北側／正面）；屋頂厚度 = 2 m（邊緣 4 m）。
 */
export interface M3Wing {
  cx: number; cz: number; ax: number; azN: number; azS: number;
  /** 翼尖方向（'n' 北、'w' 西、'e' 東）與收尖程度（0 = 橢圓；越大翼尖越尖） */
  tip: 'n' | 'w' | 'e'; taper: number;
  top: (nx: number, nz: number) => number;
}
const sq = (v: number) => v * v;
export const M3_WINGS: M3Wing[] = [
  // 0 主翼：前緣高高翹起（最高約 74 m），往後、往兩側下彎【提案】
  { cx: 18, cz: 2, ax: 68, azN: 80, tip: 'n', taper: 0.42, azS: 56, top: (nx, nz) => { const f = Math.max(0, -nz), b = Math.max(0, nz); return 44 + 22 * f * f * f + 8 * f - 9 * nx * nx * (1 - 0.45 * f) - 9 * b * b; } },
  // 1 西翼：較低，往西（外側）翹起，內側鑽到主翼下面
  { cx: -60, cz: 10, ax: 58, azN: 50, azS: 52, tip: 'w', taper: 0.45, top: (nx, nz) => { const o = Math.max(0, -nx); return 28 + 11 * o * o + 4 * sq(Math.max(0, -nz)) - 4 * sq(Math.max(0, nz)) - 6 * sq(Math.max(0, nx)); } },
  // 2 東翼：最小，往東翹起
  { cx: 86, cz: 16, ax: 38, azN: 42, azS: 44, tip: 'e', taper: 0.45, top: (nx, nz) => { const o = Math.max(0, nx); return 27 + 10 * o * o + 4 * sq(Math.max(0, -nz)) - 4 * sq(Math.max(0, nz)); } },
  // 3 正面入口雨遮翼：低矮細長，西端翹起
  { cx: -34, cz: -52, ax: 54, azN: 24, azS: 16, tip: 'w', taper: 0.5, top: (nx, nz) => 21 + 6 * sq(Math.max(0, -nx)) + 3 * sq(Math.max(0, -nz)) },
];
/** 屋頂厚度（r = 0 中心 ～ 1 邊緣）：邊緣做成較厚的封邊 */
export const m3WingThick = (r: number) => 2 + 2 * r * r * r * r;
/** 收尖：單位圓座標 (nx, nz) → 平面上的正規化座標（翼尖方向的垂直分量往翼尖收窄） */
function taperK(w: M3Wing, along: number) { return 1 - w.taper * Math.max(0, along) ** 2; }
/** 單位圓座標 (nx, nz)（r ≤ 1）→ 本地平面座標 */
export function m3WingXZ(w: M3Wing, nx: number, nz: number, out: { x: number; z: number }) {
  let u = nx, v = nz;
  if (w.tip === 'n') u *= taperK(w, -nz); else v *= taperK(w, w.tip === 'w' ? -nx : nx);
  out.x = w.cx + w.ax * u; out.z = w.cz + (v < 0 ? w.azN : w.azS) * v;
  return out;
}
/** 本地座標 (lx, lz) 在這片翼下：回傳單位圓座標 {nx, nz, r}；不在 = null */
export function m3WingAt(w: M3Wing, lx: number, lz: number): { nx: number; nz: number; r: number } | null {
  let nx = (lx - w.cx) / w.ax; const dz = lz - w.cz; let nz = dz / (dz < 0 ? w.azN : w.azS);
  if (w.tip === 'n') nx /= taperK(w, -nz); else nz /= taperK(w, w.tip === 'w' ? -nx : nx);
  const r = Math.hypot(nx, nz);
  return r <= 1 ? { nx, nz, r } : null;
}
function inPodium(lx: number, lz: number): boolean {
  const P = M3_PODIUM, ex = Math.abs(lx) - (P.w / 2 - P.r), ez = Math.abs(lz) - (P.d / 2 - P.r);
  if (ex > P.r || ez > P.r) return false;
  return ex <= 0 || ez <= 0 || ex * ex + ez * ez <= P.r * P.r;
}
/** 這一點的建築頂高（含地面）；不在建築範圍內 = -Infinity。47.20：高度 × BLD_HK（ConferenceView 的整棟 scale.y 同一個倍率） */
export function m3CenterTop(x: number, z: number, ground: number): number {
  const c = Math.cos(M3_CENTER_YAW), s = Math.sin(M3_CENTER_YAW);
  const dx = x - M3_CENTER.x, dz = z - M3_CENTER.z;
  if (dx * dx + dz * dz > 200 * 200) return -Infinity;
  const lx = dx * c + dz * s, lz = -dx * s + dz * c;
  let top = inPodium(lx, lz) ? ground + M3_PODIUM.h * BLD_HK : -Infinity;
  for (const w of M3_WINGS) {
    const q = m3WingAt(w, lx, lz);
    if (q) top = Math.max(top, ground + w.top(q.nx, q.nz) * BLD_HK);
  }
  return top;
}
