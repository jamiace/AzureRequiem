import { MAIN_PROFILE_B64 } from './d03MainProfileData';

/**
 * 46.74（導演：七條主要道路——國道1、3、5號、台9線北宜公路、台2甲陽金公路、台64線、台61線——要「完整、平順」；
 *   台64 在交流道以外還畫在 72 m 粗格地形上，起伏 10～20%）：主要道路的設計縱斷面，載入時套用（不重產 .bin）。
 *   資料：d03MainProfileData.ts（tools/d03_roads/main_profile.ts 取樣 → main_design.py 設計：每個行車方向一條鏈，
 *   坡度上限、豎曲線平順、路堤／路塹不要無故太高太深；隧道、46.69 台64 兩端的新線不動）。
 *   - 地面立體路面（d03_broads／d03_oroads）：OuterRoads 的路面高改成設計高（橫向是平的）；設計範圍外 30 m 以上漸變回原本的高度。
 *     路面比地形高 0.3 m 以上畫擋土牆到地面（路堤），高 5 m 以上畫成橋（大梁＋橋墩）；路面比地形低的地方地形壓下去（路塹，見下）。
 *   - 高架／路面線（d03_struct）：點的高度改成設計高（每 12 m 至少一點），全線不貼地（地面高 ≤ 路面 − 0.62）。
 *   - 洞口引道（D03_TUNNELS 的 ap）：路面高改成設計高（roadJoin.approachY、Viaducts 的引道）。
 *   - 接到設計過的段、本身沒設計的高架匝道：端點的高差在端點附近漸變（R）。
 *   - 高精緻範圍裡只畫在地形上（roads.png）的主要道路：地形照設計高整平（路面寬內的地形三角形頂點設成設計高 − 0.05 m，mainGradeGrid）。
 *   - 壓地形：路面寬內地形會冒出路面的地方，蓋到路面的每個地形三角形的三個頂點，壓到「路面沿路方向延伸到那個頂點的高 − 0.6 m」以下
 *     （三角形內插後整個路面寬都在地形上面）。本體網格（WorldView、tools 的 roadModel）查 mainPressGrid；外圈直接改 OUTER.sb（mainPressOuter）。
 *   - 46.78：台64 觀音山交流道、八里二交流道（台61 交會）原本畫在地形上（roads.png）的主線、匝道改成獨立的地面路面（記錄 6，
 *     加在本體路面最後面；高度 = 設計縱斷面，在路寬內的地形之上，不壓地形；離地高的地方 OuterRoads 畫擋土牆／橋）。
 *     高架的記錄（S、R）用原本的點數＋頭尾找線（S273／S278 起點、點數一樣）。
 *   globalThis.__AZR_MAINPROF = 'off'：不套用（工具量「修改前」用）。
 */
export interface MProf { s0: number; h: number; Y: Float32Array }
type GRec = MProf & { which: number; li: number; n: number; x0: number; z0: number };
type SRec = MProf & { n: number; x0: number; z0: number; x1: number; z1: number };
const off = () => (globalThis as { __AZR_MAINPROF?: string }).__AZR_MAINPROF === 'off';

let DATA: { g: GRec[]; s: SRec[]; a: Map<string, MProf>; r: { n: number; x0: number; z0: number; x1: number; z1: number; end: number; d: number; bl: number }[]; p: { hw: number; pts: Float32Array }[]; k: { hw: number; pts: Float32Array }[]; n: { hw: number; pts: Float32Array }[] } | null = null;
function data() {
  if (DATA) return DATA;
  const D: NonNullable<typeof DATA> = { g: [], s: [], a: new Map(), r: [], p: [], k: [], n: [] };
  DATA = D;
  if (off()) return D;
  const bin = atob(MAIN_PROFILE_B64), B = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) B[i] = bin.charCodeAt(i);
  let o = 0;
  const v = () => { let u = 0, sh = 0, c: number; do { c = B[o++]; u += (c & 0x7f) * 2 ** sh; sh += 7; } while (c & 0x80); return u % 2 ? -(u + 1) / 2 : u / 2; };
  const prof = (): MProf => { const s0 = v() / 10, h = v() / 100, m = v(), Y = new Float32Array(m); let y = v(), d = m > 1 ? v() : 0; Y[0] = y / 100;
    if (m > 1) { y += d; Y[1] = y / 100; } for (let i = 2; i < m; i++) { d += v(); y += d; Y[i] = y / 100; } return { s0, h, Y }; };
  const poly = () => { const n = v(), P = new Float32Array(n * 3); let x = 0, z = 0, y = 0; for (let i = 0; i < n; i++) { x += v(); z += v(); y += v(); P[i * 3] = x / 10; P[i * 3 + 1] = z / 10; P[i * 3 + 2] = y / 100; } return P; };
  while (o < B.length) {
    const t = v();
    if (t === 0) { const which = v(), li = v(), n = v(), x0 = v() / 10, z0 = v() / 10; D.g.push({ which, li, n, x0, z0, ...prof() }); }
    else if (t === 1) { const n = v(), x0 = v() / 10, z0 = v() / 10, x1 = v() / 10, z1 = v() / 10; D.s.push({ n, x0, z0, x1, z1, ...prof() }); }
    else if (t === 2) { const bi = v(), e = v(); D.a.set(bi + ':' + e, prof()); }
    else if (t === 3) { const hw = v() / 10; D.p.push({ hw, pts: poly() }); }
    else if (t === 4) { const hw = v() / 10; D.k.push({ hw, pts: poly() }); }
    else if (t === 6) { const hw = v() / 10; D.n.push({ hw, pts: poly() }); }
    else if (t === 5) { const n = v(), x0 = v() / 10, z0 = v() / 10, x1 = v() / 10, z1 = v() / 10, end = v(), d = v() / 100, bl = v() / 10; D.r.push({ n, x0, z0, x1, z1, end, d, bl }); }
    else throw new Error('d03MainProfile 格式不符');
  }
  return D;
}

/** 設計範圍 [s0, s1] */
export const profEnd = (P: MProf) => P.s0 + P.h * (P.Y.length - 1);
/** 沿線距離 s 的設計高（Catmull–Rom；範圍外夾到端點） */
/** 設計範圍離線頭尾不到 TAIL 公尺：剩下那一小段照設計的端點高（不漸變回原本的高，免得線端一個點跳回去） */
export const TAIL = 12;
export function profAt(P: MProf, s: number): number {
  const Y = P.Y, m = Y.length; if (m < 2) return Y[0];
  const u = Math.max(0, Math.min(m - 1, (s - P.s0) / (P.h || 1))), i = Math.min(m - 2, Math.floor(u)), t = u - i;
  const p0 = Y[Math.max(0, i - 1)], p1 = Y[i], p2 = Y[i + 1], p3 = Y[Math.min(m - 1, i + 2)];
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
}
/** 設計範圍外漸變回原本高度的比例（範圍內 1；離範圍 bl 公尺以上 0），bl 依高差（坡度 5%、至少 30 m） */
export function profFade(P: MProf, s: number, dy0: number, dy1: number, len = Infinity): number {
  const s1 = profEnd(P);      // 漸變在線的頭尾一定回到 0（接著的別條路沒有改）
  if (s < P.s0) { const bl = Math.max(1, Math.min(Math.max(30, Math.abs(dy0) / 0.05), P.s0)), t = Math.min(1, (P.s0 - s) / bl); return 1 - t * t * (3 - 2 * t); }
  if (s > s1) { const bl = Math.max(1, Math.min(Math.max(30, Math.abs(dy1) / 0.05), len - s1)), t = Math.min(1, (s - s1) / bl); return 1 - t * t * (3 - 2 * t); }
  return 1;
}

/** 地面立體路面（OuterRoads.loadRoadLines 讀好時）：設計過的線掛上 dz */
export function applyMainRoads(lines: { p: Float32Array; dz?: MProf }[], which: 'outer' | 'body') {
  const w = which === 'body' ? 0 : 1; let hit = 0;
  for (const r of data().g) { if (r.which !== w) continue; const L = lines[r.li];
    if (!L || L.p.length / 2 !== r.n || Math.abs(L.p[0] - r.x0) > 0.2 || Math.abs(L.p[1] - r.z0) > 0.2) continue;
    L.dz = r; hit++; }
  // 46.78：原本畫在地形上（roads.png）的台64 路段（八里交流道、台61 交會、五股端）改成獨立的地面路面（加在本體路面的最後面，高度 = 設計縱斷面）
  if (which === 'body') for (const q of data().n) {
    const P = q.pts, m = P.length / 3, p = new Float32Array(m * 2), S = new Float64Array(m);
    for (let i = 0; i < m; i++) { p[i * 2] = P[i * 3]; p[i * 2 + 1] = P[i * 3 + 1]; if (i) S[i] = S[i - 1] + Math.hypot(P[i * 3] - P[i * 3 - 3], P[i * 3 + 1] - P[i * 3 - 2]); }
    const h = 4, k = Math.max(2, Math.ceil(S[m - 1] / h) + 1), Y = new Float32Array(k); let j = 0;
    for (let i = 0; i < k; i++) { const s = Math.min(S[m - 1], i * h); while (j < m - 2 && S[j + 1] < s) j++; const t = Math.max(0, Math.min(1, (s - S[j]) / ((S[j + 1] - S[j]) || 1))); Y[i] = P[j * 3 + 2] + (P[j * 3 + 5] - P[j * 3 + 2]) * t; }
    (lines as unknown[]).push({ p, hw: q.hw, one: 0, cls: 0, j0: -1, j1: -1, bridge: false, dz: { s0: 0, h: S[m - 1] / (k - 1), Y } }); }
  if ((globalThis as { __AZR_MAINPROF_DBG?: number }).__AZR_MAINPROF_DBG) console.log('[mainprof] G', which, hit, '/', data().g.filter((r) => r.which === w).length);
}

type SLine = { pts: Float32Array; kind: number; w: number; main: number };
/** 高架／路面線（d03Struct 載入時、fitTunnelApproaches 之後） */
export function applyMainStruct(lines: SLine[]) {
  const D = data(); if (off()) return; let miss = 0; const done = new Map<SLine, boolean[]>();      // 設計過的線 → [頭、尾在設計範圍內]
  const sk = (n: number, x: number, z: number, x1: number, z1: number) => n + ',' + Math.round(x * 10) + ',' + Math.round(z * 10) + ',' + Math.round(x1 * 10) + ',' + Math.round(z1 * 10), bySig = new Map<string, SLine>();      // 原本的點數、起點 → 線（設計會加密，先記下來）
  for (const l of lines) if (l.pts.length >= 8) bySig.set(sk(l.pts.length / 4, l.pts[0], l.pts[1], l.pts[l.pts.length - 4], l.pts[l.pts.length - 3]), l);      // 46.78：加終點（有起點、點數都一樣的兩條線）
  for (const r of D.s) {
    const l = bySig.get(sk(r.n, r.x0, r.z0, r.x1, r.z1)); if (!l) { miss++; continue; }
    const P = l.pts, n = P.length / 4, out: number[] = [];
    // 每 12 m 至少一點（豎曲線）
    for (let k = 0; k < n; k++) {
      if (k) { const L = Math.hypot(P[k * 4] - P[k * 4 - 4], P[k * 4 + 1] - P[k * 4 - 3]), m = Math.ceil(L / 12);
        for (let j = 1; j < m; j++) { const t = j / m; for (let c = 0; c < 4; c++) out.push(P[k * 4 - 4 + c] + (P[k * 4 + c] - P[k * 4 - 4 + c]) * t); } }
      for (let c = 0; c < 4; c++) out.push(P[k * 4 + c]);
    }
    const Q = new Float32Array(out), m = Q.length / 4, S = new Float32Array(m);
    for (let k = 1; k < m; k++) S[k] = S[k - 1] + Math.hypot(Q[k * 4] - Q[k * 4 - 4], Q[k * 4 + 1] - Q[k * 4 - 3]);
    // 原本畫出來的路面（貼地段 ≈ 地面 + 0.06）
    const orig = (k: number) => Q[k * 4 + 2] - Q[k * 4 + 3] < 0.6 ? Q[k * 4 + 3] + 0.06 : Math.max(Q[k * 4 + 2], Q[k * 4 + 3] + 0.1);
    const at = (s: number) => { let k = 0; while (k < m - 2 && S[k + 1] < s) k++; const t = Math.max(0, Math.min(1, (s - S[k]) / ((S[k + 1] - S[k]) || 1))); return orig(k) + (orig(k + 1) - orig(k)) * t; };
    const s1 = profEnd(r), d0 = profAt(r, r.s0) - at(r.s0), d1 = profAt(r, s1) - at(s1);
    const Y = new Float32Array(m);
    for (let k = 0; k < m; k++) { const s = S[k];
      Y[k] = s >= r.s0 - (r.s0 <= TAIL ? 1e9 : 0.5) && s <= s1 + (S[m - 1] - s1 <= TAIL ? 1e9 : 0.5) ? profAt(r, s) : orig(k) + (s < r.s0 ? d0 : d1) * profFade(r, s, d0, d1, S[m - 1]); }
    for (let k = 0; k < m; k++) { Q[k * 4 + 2] = Y[k]; Q[k * 4 + 3] = Math.min(Q[k * 4 + 3], Y[k] - 0.62); }
    l.pts = Q; done.set(l, [r.s0 <= TAIL, s1 >= S[m - 1] - TAIL]);
  }
  // 頭尾相接（1 m 內）的高架／路面線：一端在設計範圍內（固定）、另一端不在（設計範圍外漸變回原本的高）——後者在端點附近漸變到前者的高
  { const ends: { l: SLine; e: number; x: number; z: number; fix: boolean }[] = [], G = new Map<string, number[]>();
    for (const l of lines) { const P = l.pts, n = P.length / 4; if (n < 2) continue; const r = done.get(l);
      for (const e of [0, 1]) { const k = e ? n - 1 : 0, fix = !!r && (e ? r[1] : r[0]); ends.push({ l, e, x: P[k * 4], z: P[k * 4 + 1], fix });
        const key = Math.floor(P[k * 4] / 8) + ',' + Math.floor(P[k * 4 + 1] / 8); let a = G.get(key); if (!a) G.set(key, a = []); a.push(ends.length - 1); } }
    let cnt = 0;
    for (const A of ends) { if (!A.fix) continue; const PA = A.l.pts, nA = PA.length / 4, kA = A.e ? nA - 1 : 0, yA = PA[kA * 4 + 2] - PA[kA * 4 + 3] < 0.6 ? PA[kA * 4 + 3] + 0.06 : PA[kA * 4 + 2];
      for (let gx = -1; gx <= 1; gx++) for (let gz = -1; gz <= 1; gz++) for (const bi of G.get((Math.floor(A.x / 8) + gx) + ',' + (Math.floor(A.z / 8) + gz)) ?? []) {
        const B = ends[bi]; if (B.l === A.l || B.fix || Math.hypot(B.x - A.x, B.z - A.z) > 1) continue;
        const P = B.l.pts, n = P.length / 4, k0 = B.e ? n - 1 : 0, y0 = P[k0 * 4 + 2] - P[k0 * 4 + 3] < 0.6 ? P[k0 * 4 + 3] + 0.06 : P[k0 * 4 + 2], d = yA - y0;
        if (Math.abs(d) < 0.05) continue;
        let tot = 0; for (let i = 1; i < n; i++) tot += Math.hypot(P[i * 4] - P[i * 4 - 4], P[i * 4 + 1] - P[i * 4 - 3]);
        const bl = Math.max(1, Math.min(Math.max(30, Math.abs(d) / 0.05), tot * 0.8)); let acc = 0;
        for (let i = 0; i < n; i++) { const k = B.e ? n - 1 - i : i;
          if (i) { const kp = B.e ? k + 1 : k - 1; acc += Math.hypot(P[k * 4] - P[kp * 4], P[k * 4 + 1] - P[kp * 4 + 1]); }
          if (acc >= bl) break;
          const t = acc / bl, w = 1 - t * t * (3 - 2 * t), hug = P[k * 4 + 2] - P[k * 4 + 3] < 0.6, yy = (hug ? P[k * 4 + 3] + 0.06 : P[k * 4 + 2]) + d * w;
          P[k * 4 + 2] = yy; P[k * 4 + 3] = Math.min(P[k * 4 + 3], yy - 0.62); }
        B.fix = true; cnt++; } }
    if ((globalThis as { __AZR_MAINPROF_DBG?: number }).__AZR_MAINPROF_DBG) console.log('[mainprof] S 接點', cnt); }
  if ((globalThis as { __AZR_MAINPROF_DBG?: number }).__AZR_MAINPROF_DBG) console.log('[mainprof] S miss', miss, '/', D.s.length);
  // 接到設計過的段的匝道：端點高差漸變
  for (const r of D.r) {
    const l = bySig.get(sk(r.n, r.x0, r.z0, r.x1, r.z1)); if (!l) continue;
    const P = l.pts, n = P.length / 4; let acc = 0;
    for (let i = 0; i < n; i++) { const k = r.end ? n - 1 - i : i;
      if (i) { const kp = r.end ? k + 1 : k - 1; acc += Math.hypot(P[k * 4] - P[kp * 4], P[k * 4 + 1] - P[kp * 4 + 1]); }
      if (acc >= r.bl) break;
      const t = acc / r.bl, w = 1 - t * t * (3 - 2 * t), hug = P[k * 4 + 2] - P[k * 4 + 3] < 0.6, y0 = hug ? P[k * 4 + 3] + 0.06 : P[k * 4 + 2];
      P[k * 4 + 2] = y0 + r.d * w; P[k * 4 + 3] = Math.min(P[k * 4 + 3], P[k * 4 + 2] - 0.62); }
  }
}

/** 洞口引道（隧道 bi 的 e 端，離洞口 d 公尺）的設計高；沒有設計回傳 null */
export function mainApproachY(bi: number, e: number, d: number, orig = NaN, tot = Infinity): number | null {
  const P = data().a.get(bi + ':' + e); if (!P) return null;
  const s1 = profEnd(P); if (d <= s1 + 0.5 || orig !== orig || tot - s1 <= TAIL) return profAt(P, d);
  const y1 = profAt(P, s1), t = Math.min(1, (d - s1) / Math.max(1, Math.min(tot - s1, Math.max(30, Math.abs(y1 - orig) / 0.05))));      // 設計範圍外：漸變回原本的高度（引道尾端一定回到原本的高度）
  return y1 + (orig - y1) * t * t * (3 - 2 * t);
}

// ------------------------------------------------------------ 壓地形
const PRESS = new Map<string, Map<number, number>>(), GRADE = new Map<string, Map<number, number>>();
export const PRESS_CLEAR = 0.2;      // 路面下 0.2 m（接到畫在地形上的路的橋面端點和地形差 0.3 m 內）
/** 原點 (x0, z0)、格距 st 的網格（三角形對角線由右上到左下，同 meshY／PlaneGeometry）：要壓的頂點 → 最高可以到的畫面高度。鍵 = iz × 100000 + ix */
export function mainPressGrid(x0: number, z0: number, st: number): Map<number, number> {
  const key = x0 + ',' + z0 + ',' + st; let M = PRESS.get(key); if (M) return M;
  M = new Map(); PRESS.set(key, M);
  // 一個頂點有好幾條線要壓（雙向分開的兩條路、交叉的路）：取最低（每條路的路面寬內都不會有地形冒出來；
  //   代價：兩條高度不同的路很近時，高的那條路底下的地形也會被壓低——路堤／擋土牆變高，46.69 台64 南端的擋土牆最高約 12 m）
  const put = (ix: number, iz: number, v: number) => { const k = iz * 100000 + ix, o = M!.get(k); if (o === undefined || v < o) M!.set(k, v); };
  for (const K of data().k) {
    const P = K.pts, n = P.length / 3, hw = K.hw + 0.5;
    for (let i = 0; i + 1 < n; i++) {
      const ax = P[i * 3], az = P[i * 3 + 1], ay = P[i * 3 + 2], bx = P[i * 3 + 3], bz = P[i * 3 + 4], by = P[i * 3 + 5];
      const L = Math.hypot(bx - ax, bz - az); if (L < 0.01) continue;
      const ux = (bx - ax) / L, uz = (bz - az) / L, g = (by - ay) / L, m = Math.ceil(L / Math.min(8, st / 4));
      for (let j = 0; j <= m; j++) {
        const d = (L * j) / m, cx = ax + ux * d, cz = az + uz * d, cy = ay + g * d;
        for (const f of [-1, -0.5, 0, 0.5, 1]) {
          const px = cx - uz * hw * f, pz = cz + ux * hw * f, fx = (px - x0) / st, fz = (pz - z0) / st, ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
          const V = tx + tz <= 1 ? [ix, iz, ix + 1, iz, ix, iz + 1] : [ix + 1, iz + 1, ix, iz + 1, ix + 1, iz];
          for (let q = 0; q < 6; q += 2) { const vx = x0 + V[q] * st, vz = z0 + V[q + 1] * st;
            put(V[q], V[q + 1], cy + g * ((vx - cx) * ux + (vz - cz) * uz) - PRESS_CLEAR); }
        }
      }
    }
  }
  return M;
}
/** 同 mainPressGrid 的網格：畫在地形上的主要道路（roads.png）底下的地形頂點 → 設定的高度（設計路面沿路方向延伸到頂點 − 0.05 m，幾段一起要求時取平均） */
export function mainGradeGrid(x0: number, z0: number, st: number): Map<number, number> {
  const key = x0 + ',' + z0 + ',' + st; let M = GRADE.get(key); if (M) return M;
  M = new Map(); GRADE.set(key, M); const S = new Map<number, number>(), N = new Map<number, number>();
  for (const K of data().p) {
    const P = K.pts, n = P.length / 3, hw = K.hw;
    for (let i = 0; i + 1 < n; i++) {
      const ax = P[i * 3], az = P[i * 3 + 1], ay = P[i * 3 + 2], bx = P[i * 3 + 3], bz = P[i * 3 + 4], by = P[i * 3 + 5];
      const L = Math.hypot(bx - ax, bz - az); if (L < 0.01) continue;
      const ux = (bx - ax) / L, uz = (bz - az) / L, g = (by - ay) / L, m = Math.ceil(L / Math.min(8, st / 4));
      for (let j = 0; j <= m; j++) {
        const d = (L * j) / m, cx = ax + ux * d, cz = az + uz * d, cy = ay + g * d;
        for (const f of [-1, -0.5, 0, 0.5, 1]) {
          const px = cx - uz * hw * f, pz = cz + ux * hw * f, fx = (px - x0) / st, fz = (pz - z0) / st, ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
          const V = tx + tz <= 1 ? [ix, iz, ix + 1, iz, ix, iz + 1] : [ix + 1, iz + 1, ix, iz + 1, ix + 1, iz];
          for (let q = 0; q < 6; q += 2) { const vx = x0 + V[q] * st, vz = z0 + V[q + 1] * st, k = V[q + 1] * 100000 + V[q];
            S.set(k, (S.get(k) ?? 0) + cy + g * ((vx - cx) * ux + (vz - cz) * uz) - 0.05); N.set(k, (N.get(k) ?? 0) + 1); }
        }
      }
    }
  }
  for (const [k, v] of S) M.set(k, v / N.get(k)!);
  return M;
}
/** 外圈 72 m 格點（Int16 存 2 × 原始高度）：壓到 mainPressGrid 的高度以下。skip(x, z)：不壓的格點（本體範圍、8 m 細部區） */
export function mainPressOuter(half: number, sbSize: number, grid: number, N: number, nsb: number, get: (i: number, j: number) => Int16Array | undefined,
  skip: (x: number, z: number) => boolean, inv: (v: number) => number): number {
  if (off()) return 0;
  const M = mainPressGrid(-half, -half, grid), per = sbSize / grid; let cnt = 0;
  for (const [k, v] of M) {
    const GX = k % 100000, GZ = (k - GX) / 100000, x = -half + GX * grid, z = -half + GZ * grid;
    if (GX < 0 || GZ < 0 || GX > per * nsb || GZ > per * nsb || skip(x, z)) continue;
    const hq = Math.floor(inv(v) * 2);
    for (const [i, j] of [[Math.floor(GX / per), Math.floor(GZ / per)], [Math.floor(GX / per) - (GX % per === 0 ? 1 : 0), Math.floor(GZ / per)], [Math.floor(GX / per), Math.floor(GZ / per) - (GZ % per === 0 ? 1 : 0)], [Math.floor(GX / per) - (GX % per === 0 ? 1 : 0), Math.floor(GZ / per) - (GZ % per === 0 ? 1 : 0)]]) {
      if (i < 0 || j < 0 || i >= nsb || j >= nsb) continue;
      const d = get(i, j); if (!d) continue;
      const gx = GX - i * per, gz = GZ - j * per; if (gx > per || gz > per) continue;
      const q = gz * N + gx; if (d[q] > hq) { d[q] = hq; cnt++; } }
  }
  return cnt;
}
