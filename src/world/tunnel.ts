/**
 * 第 45.28 版（導演：觀音山隧道必須挖空進得去，道路不能中斷）：第三關道路隧道的查詢（碰撞、鏡頭、地形挖洞共用）。
 *   資料：d03Tunnels.ts（tools/build_d03_tunnels.py 產生）。每一管是一條中心線 [x, z, 路面高]，寬 w、淨高 h。
 */
import { D03_TUNNELS } from './d03Tunnels';
import { UE_PORTALS, archAt } from './guanyinPortals';

export interface TunnelHit {
  /** 路面高、頂高 */
  deck: number; ceil: number;
  /** 中心線上最近的點、前進方向（單位向量）、到中心線的帶號距離、半寬 */
  cx: number; cz: number; dx: number; dz: number; lat: number; hw: number;
  /** 第幾管、沿中心線的距離、總長 */
  bore: number; s: number; len: number;
  /** 在洞口外面多遠（0 = 洞裡）；只有 ext > 0 時才會 > 0 */
  out: number;
  /** 46.04：這一點在「露天段」（洞口外山體蓋不住拱頂的那一段：沒有拱頂，只有路面與兩側擋土牆／護欄） */
  open?: boolean;
}
/**
 * 46.04（ROG 實測 46.03：觀音山隧道洞口外是一條凸出山坡的綠色長箱子、兩側大片黑色斜面）：山體蓋不住拱頂的那一段（cut）不再是封閉的隧道，
 *   改成露天：路面＋兩側擋土牆（地面比路面高）或護欄＋橋墩（地面比路面低）；洞門移到山體蓋得住拱頂的地方。
 *   回傳兩端露天段的長度 [起點端, 終點端]（公尺）。觀音山兩管的 cut 多加了 20 m 餘裕（tunnelcover-test）→ 減回去；
 *   封閉段至少留 80 m（太短的照比例縮短露天段）
 */
const OPEN_CACHE: [number, number][] = [];
export function tunnelOpenLen(bi: number): [number, number] {
  let r = OPEN_CACHE[bi]; if (r) return r;
  const T = D03_TUNNELS[bi], P = T.pts, n = P.length / 3, S = [0];
  for (let k = 1; k < n; k++) S.push(S[k - 1] + Math.hypot(P[k * 3] - P[k * 3 - 3], P[k * 3 + 1] - P[k * 3 - 2]));
  const len = S[n - 1], c = T.cut || [0, 0], m = bi < 2 ? 20 : 0;
  let o0 = Math.max(0, c[0] - m), o1 = Math.max(0, c[1] - m);
  const room = len - 80; if (o0 + o1 > room) { const f = Math.max(0, room) / (o0 + o1); o0 *= f; o1 *= f; }
  // 洞門放在中心線的點上（Viaducts 的斷面每一點一節）：露天段長度取到最近的點
  let k0 = 0; while (k0 < n - 1 && S[k0] < o0 - 5) k0++;
  let k1 = n - 1; while (k1 > k0 + 1 && len - S[k1] < o1 - 5) k1--;
  r = [S[k0], len - S[k1]]; OPEN_CACHE[bi] = r; return r;
}
function markOpen(h: TunnelHit) { const [o0, o1] = tunnelOpenLen(h.bore); h.open = h.out <= 0 && (h.s < o0 || h.len - h.s < o1); return h; }
/** 45.45：拱頂兩側比中間低多少（公尺）＝淨高的 1/6（原本 12 m 高 → 2 m；放大到 30 m 高 → 5 m；45.89 降到 22.5 m 高 → 3.75 m）【提案】 */
export function tunnelArch(h: number): number { return h / 6; }
/** 隧道斷面頂部的高度（離中心 lat 處；拱頂兩側比中間低 tunnelArch） */
export function tunnelCeil(h: TunnelHit, lat = h.lat): number { if (UE_PORTALS.on && h.bore < 2) return h.deck + archAt(Math.min(h.hw, Math.abs(lat))); const q = Math.min(1, Math.abs(lat) / h.hw); return h.ceil - tunnelArch(h.ceil - h.deck) * q * q; }

const CELL = 64;
let IDX: { cells: Map<number, number[]>; seg: Float32Array; cum: Float32Array[] } | null = null;
function index() {
  if (IDX) return IDX;
  const cells = new Map<number, number[]>(), seg: number[] = [], cum: Float32Array[] = [];
  D03_TUNNELS.forEach((t, bi) => {
    const P = t.pts, n = P.length / 3, c = new Float32Array(n);
    for (let k = 1; k < n; k++) c[k] = c[k - 1] + Math.hypot(P[k * 3] - P[k * 3 - 3], P[k * 3 + 1] - P[k * 3 - 2]);
    cum.push(c);
    for (let k = 0; k < n - 1; k++) {
      const si = seg.length / 3; seg.push(bi, k, 0);
      const ax = P[k * 3], az = P[k * 3 + 1], bx = P[k * 3 + 3], bz = P[k * 3 + 4], m = t.w / 2 + 8;
      for (let a = Math.floor((Math.min(ax, bx) - m) / CELL); a <= Math.floor((Math.max(ax, bx) + m) / CELL); a++)
        for (let b = Math.floor((Math.min(az, bz) - m) / CELL); b <= Math.floor((Math.max(az, bz) + m) / CELL); b++) {
          const key = a * 65536 + b; let l = cells.get(key); if (!l) cells.set(key, (l = [])); l.push(si);
        }
    }
  });
  IDX = { cells, seg: new Float32Array(seg), cum };
  return IDX;
}

/** (x, z) 在哪一管隧道的範圍裡（離中心線 hw + margin 以內、兩端洞口之間）；不在任何一管裡回傳 null。on = 只有第三關才查 */
export function tunnelAt(x: number, z: number, on: boolean, margin = 0, ext = 0): TunnelHit | null {
  if (!on || !D03_TUNNELS.length) return null;
  const I = index(), l = I.cells.get(Math.floor(x / CELL) * 65536 + Math.floor(z / CELL));
  if (!l) return null;
  let best: TunnelHit | null = null, bd = 1e9;
  // 45.58：先看這一點在不在兩個洞口的平面之間（在洞口外面時，只有兩端的段能算，不然中間的段夾到端點會把洞口外的點也當成隧道裡）
  const outside = new Set<number>();
  for (const si of l) {
    const bi = I.seg[si * 3]; if (outside.has(bi) || outside.has(-1 - bi)) continue;
    const P = D03_TUNNELS[bi].pts, n = P.length / 3;
    const d0x = P[3] - P[0], d0z = P[4] - P[1], d1x = P[n * 3 - 3] - P[n * 3 - 6], d1z = P[n * 3 - 2] - P[n * 3 - 5];
    const o0 = -((x - P[0]) * d0x + (z - P[1]) * d0z) / (Math.hypot(d0x, d0z) || 1), o1 = ((x - P[n * 3 - 3]) * d1x + (z - P[n * 3 - 2]) * d1z) / (Math.hypot(d1x, d1z) || 1);
    outside.add(o0 > 0.01 || o1 > 0.01 ? bi : -1 - bi);
  }
  for (const si of l) {
    const bi = I.seg[si * 3], k = I.seg[si * 3 + 1], T = D03_TUNNELS[bi], P = T.pts;
    const ax = P[k * 3], az = P[k * 3 + 1], bx = P[k * 3 + 3], bz = P[k * 3 + 4], ux = bx - ax, uz = bz - az, L = Math.hypot(ux, uz) || 1;
    const tt = ((x - ax) * ux + (z - az) * uz) / (L * L);
    const n = P.length / 3;
    // 45.58（使用者回報：隧道裡碰撞面一直把飛機往上抬）：原本中間的段只算「投影落在段內」的點，彎道外側在兩段的接點附近
    //   兩段都不算（tt 一個 > 1、一個 < 0），那一條楔形縫查不到隧道 → 碰撞用山頂的地表高度 → 一直被當成撞地反彈。
    //   改成：中間的段也夾到段的端點，用到中心線的真實距離挑最近的一段；只有兩端的段超出洞口才算 out
    const t = Math.max(0, Math.min(1, tt)), cx = ax + ux * t, cz = az + uz * t, dx = ux / L, dz = uz / L;
    const endOut = (tt < 0 && k === 0) || (tt > 1 && k === n - 2);
    if (!endOut && outside.has(bi) && (tt < 0 || tt > 1)) continue;      // 洞口外：中間的段不夾端點
    let lat = (x - cx) * -dz + (z - cz) * dx;
    const along = endOut ? (x - cx) * dx + (z - cz) * dz : 0;
    const out = Math.max(0, Math.abs(along) - 0.01);
    if (out > ext) continue;      // 超出洞口（兩端）；ext = 洞口外多遠以內也算（洞門）
    const hw = T.w / 2, d = endOut ? Math.abs(lat) : Math.hypot(x - cx, z - cz);
    if (d > hw + margin || d >= bd) continue;
    if (!endOut) lat = (lat < 0 ? -1 : 1) * d;
    bd = d;
    const deck = P[k * 3 + 2] + (P[k * 3 + 5] - P[k * 3 + 2]) * t;
    best = { deck, ceil: deck + T.h, cx, cz, dx, dz, lat, hw, bore: bi, s: I.cum[bi][k] + L * t, len: I.cum[bi][n - 1], out };
  }
  return best ? markOpen(best) : null;
}

/**
 * 第 45.41 版（使用者回報：隧道裡撞機還是彈出隧道與山體外）：指定第幾管，(x, z) 投影到那一管中心線上最近的點（不經格子索引、不限離中心多遠）。
 *   高速撞牆／撞頂時，一步就可能穿過牆、拱頂好幾公尺，超出 tunnelAt 的範圍；碰撞改用「上一刻所在的那一管」把機體拉回斷面內。
 *   out = 超出兩端洞口多遠（0 = 兩個洞口之間）
 */
export function tunnelOnBore(x: number, z: number, bore: number): TunnelHit | null {
  const T = D03_TUNNELS[bore]; if (!T) return null;
  const I = index(), P = T.pts, n = P.length / 3, hw = T.w / 2;
  let best: TunnelHit | null = null, bd = 1e18;
  for (let k = 0; k < n - 1; k++) {
    const ax = P[k * 3], az = P[k * 3 + 1], bx = P[k * 3 + 3], bz = P[k * 3 + 4], ux = bx - ax, uz = bz - az, L = Math.hypot(ux, uz) || 1;
    const tt = ((x - ax) * ux + (z - az) * uz) / (L * L);
    const t = Math.max(0, Math.min(1, tt)), cx = ax + ux * t, cz = az + uz * t;
    const d2 = (x - cx) ** 2 + (z - cz) ** 2;
    if (d2 >= bd) continue;
    bd = d2;
    const dx = ux / L, dz = uz / L, lat = (x - cx) * -dz + (z - cz) * dx, along = (x - cx) * dx + (z - cz) * dz;
    const out = (k === 0 && tt < 0) || (k === n - 2 && tt > 1) ? Math.abs(along) : 0;
    const deck = P[k * 3 + 2] + (P[k * 3 + 5] - P[k * 3 + 2]) * t;
    best = { deck, ceil: deck + T.h, cx, cz, dx, dz, lat, hw, bore, s: I.cum[bore][k] + L * t, len: I.cum[bore][n - 1], out };
  }
  return best ? markOpen(best) : null;
}

/**
 * 45.58（使用者：隧道內的爆炸不會冒出隧道外、頂多從洞口冒出去；隧道外的也不會影響到隧道深處，頂多從洞口進去 200～500 m）：
 *   (x, y, z) 在不在隧道斷面裡（兩個洞口之間、路面以上、拱頂以下；margin = 往外放寬幾公尺）。on = 只有第三關才查
 */
export function tunnelInside(x: number, y: number, z: number, on: boolean, margin = 0): TunnelHit | null {
  const t = tunnelAt(x, z, on, margin, 0);
  return t && t.out <= 0 && !t.open && y > t.deck - 3 - margin && y < tunnelCeil(t) + margin ? t : null;
}
/**
 * 爆炸從 a 傳到 b 的有效距離：兩點都在隧道外、或都在同一管裡 → 直線距離；一裡一外 → 要繞洞口（沿隧道走到洞口 + 洞口到另一點）；
 *   在不同管 → 兩段都要繞洞口。用在爆炸、近炸引信的傷害判斷（隔著山體不會傷到）
 */
export function tunnelBlastDist(ax: number, ay: number, az: number, bx: number, by: number, bz: number, on: boolean): number {
  const d = Math.hypot(bx - ax, by - ay, bz - az);
  if (!on || !D03_TUNNELS.length) return d;
  const A = tunnelInside(ax, ay, az, true, 1), B = tunnelInside(bx, by, bz, true, 1);
  if (!A && !B) return d;
  if (A && B && A.bore === B.bore) return d;
  const viaPortal = (h: TunnelHit, x: number, y: number, z: number) => {
    const P = D03_TUNNELS[h.bore].pts, n = P.length / 3;
    let best = 1e18;
    for (const k of [0, n - 1]) best = Math.min(best, (k ? h.len - h.s : h.s) + Math.hypot(x - P[k * 3], y - P[k * 3 + 2] - 10, z - P[k * 3 + 1]));
    return best;
  };
  if (A && B) return Math.min(viaPortal(A, bx, by, bz), viaPortal(B, ax, ay, az)) + 0;      // 不同管：近似（繞一個洞口）
  return A ? viaPortal(A, bx, by, bz) : viaPortal(B!, ax, ay, az);
}

/**
 * 45.58（使用者回報：洞口外面的引道像一片板子疊在隧道路面上、高 3～4 m、邊緣懸空，「這個別再發生了」）：
 *   高架引道（d03_struct 的線）照 OSM 的高度一路畫進洞口裡 30～50 m，高度比隧道路面高 3～4 m、中心偏幾公尺。
 *   改成（資料載入時改一次，畫面與碰撞都用改過的）：
 *     1. 落在隧道斷面裡的點：最靠洞口的那一點搬到洞口中心、高度 = 隧道路面；其餘當成「已落地」（不畫）。引道正好接到洞口為止。
 *     2. 洞口外 220 m 內的點：高度、橫向位置平滑地拉到「隧道中心線與路面坡度往外延長」上（越近洞口越貼齊），接縫沒有高低差、不會錯開。
 */
export function fitTunnelApproaches(lines: { pts: Float32Array; kind?: number }[]) {
  const D0 = 220;
  // 46.55：先記下每條線的頭尾；貼齊之後，原本和被移動的頭尾接在同一點（1 m 內）的其他線頭尾跟著移，接縫不會錯開
  const E0 = lines.map((l) => { const P = l.pts, n = P.length / 4; return [P[0], P[1], P[2], P[n * 4 - 4], P[n * 4 - 3], P[n * 4 - 2]]; });
  for (const l of lines) {
    if (l.kind === 2) continue;      // 46.55：接合補段（tools/d03_roads/fix_main_roads 補的）已照接好的高度做，不再貼齊
    const P = l.pts, n = P.length / 4;
    const ins: (TunnelHit | null)[] = [];
    let any = false;
    // 45.89：隧道路面改成水平後，較低那一端的引道比路面低最多約 40 m，判斷「在隧道裡」的高差從 25 放寬到 50 m
    for (let k = 0; k < n; k++) { const t = tunnelAt(P[k * 4], P[k * 4 + 1], true, 3, 0); const ok = !!t && t.out <= 0 && Math.abs(P[k * 4 + 2] - t.deck) < 50; ins.push(ok ? t : null); if (ok) any = true; }
    if (!any) continue;
    for (let k = 0; k < n; k++) {
      const t = ins[k]; if (!t) continue;
      // 這一點在隧道裡：鄰近的點在外面 → 這一點搬到洞口
      const T = D03_TUNNELS[t.bore].pts, tn = T.length / 3;
      const e = t.s < t.len / 2 ? 0 : 1, q = e ? tn - 1 : 0, q2 = e ? tn - 4 : 3;
      const px = T[q * 3], pz = T[q * 3 + 1], py = T[q * 3 + 2];
      let ix = T[q2 * 3] - px, iz = T[q2 * 3 + 1] - pz; const iL = Math.hypot(ix, iz) || 1; ix /= iL; iz /= iL;      // 往隧道裡的方向
      const slope = (T[q2 * 3 + 2] - py) / iL, nx = -iz, nz = ix;
      for (const sd of [-1, 1]) {
        const ko = k + sd; if (ko < 0 || ko >= n || ins[ko]) continue;
        // 引道的端點接在洞口中心
        const kk = k;
        if (!(P as any)._moved?.has(kk)) {
          P[kk * 4] = px; P[kk * 4 + 1] = pz; P[kk * 4 + 2] = py; P[kk * 4 + 3] = py - 0.01;
          ((P as any)._moved ||= new Set<number>()).add(kk);
        }
        // 洞口外的點往洞口方向漸漸貼齊中心線、路面坡度
        // 45.89（隧道路面改成水平）：引道和洞口高差大時（南管八里端約 40 m）拉長銜接距離，最陡約 11%（原本 220 m）
        const D = Math.max(D0, Math.abs(P[ko * 4 + 2] - py) * 14);
        for (let j = ko; j >= 0 && j < n && !ins[j]; j += sd) {
          const qx = P[j * 4], qz = P[j * 4 + 1], d = (px - qx) * ix + (pz - qz) * iz;
          if (d <= 0 || d > D) break;
          const u = d / D, w = 1 - u * u * (3 - 2 * u);
          const cx = px - ix * d, cz = pz - iz * d, lat = (qx - cx) * nx + (qz - cz) * nz;
          if (Math.abs(lat) > 40) break;
          P[j * 4] = qx - nx * lat * w; P[j * 4 + 1] = qz - nz * lat * w;
          const y0 = P[j * 4 + 2], y1 = py - slope * d;
          P[j * 4 + 2] = y0 + (y1 - y0) * w;
          if (P[j * 4 + 2] - P[j * 4 + 3] < 0.6 && y0 - P[j * 4 + 3] >= 0.6) P[j * 4 + 3] = P[j * 4 + 2] - 0.6;      // 原本是高架的，拉低後仍然畫出來（不留缺口）
        }
      }
    }
    // 其餘在隧道裡的點：已落地（不畫、不擋）
    for (let k = 0; k < n; k++) if (ins[k] && !(P as any)._moved?.has(k)) { const t = ins[k]!; P[k * 4 + 2] = t.deck; P[k * 4 + 3] = t.deck; }
    for (let k = 0; k < n; k++) if ((P as any)._moved?.has(k)) P[k * 4 + 3] = P[k * 4 + 2];      // 洞口那一點也算落地：洞口往裡的那一段不畫
    delete (P as any)._moved;
  }
  const moved: number[][] = [], keep: number[][] = [];      // 46.55：[線, 端]
  lines.forEach((l, i) => { const P = l.pts, n = P.length / 4; for (const e of [0, 1]) { const q = e ? n - 1 : 0, o = E0[i], b = e * 3;
    (Math.abs(P[q * 4] - o[b]) > 0.01 || Math.abs(P[q * 4 + 1] - o[b + 1]) > 0.01 || Math.abs(P[q * 4 + 2] - o[b + 2]) > 0.01 ? moved : keep).push([i, e]); } });
  for (const [mi, me] of moved) { const M = lines[mi].pts, mq = me ? M.length / 4 - 1 : 0, o = E0[mi], b = me * 3;
    if (M[mq * 4 + 3] >= M[mq * 4 + 2] - 0.01) continue;      // 46.55：搬進洞口裡、已落地的那一點不算
    for (const [ki, ke] of keep) { const K = lines[ki].pts, kq = ke ? K.length / 4 - 1 : 0;
      if (Math.hypot(K[kq * 4] - o[b], K[kq * 4 + 1] - o[b + 1]) > 1 || Math.abs(K[kq * 4 + 2] - o[b + 2]) > 1) continue;
      K[kq * 4] = M[mq * 4]; K[kq * 4 + 1] = M[mq * 4 + 1]; K[kq * 4 + 2] = M[mq * 4 + 2]; K[kq * 4 + 3] = Math.min(K[kq * 4 + 3], M[mq * 4 + 3]); } }
}

/**
 * 45.61（使用者：隧道裡面不要看見隧道外的單位）：a、b 兩點之間隔著觀音山的山體嗎？
 *   兩點都不在隧道裡 → true（交給一般的地形遮蔽）；同一管裡 → true；
 *   一點在隧道裡：從那一點沿直線往另一點走，走出洞口之前一直在隧道斷面裡才看得到（從洞口看出去、從洞外看進洞口）。
 */
export function tunnelSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number, on: boolean): boolean {
  if (!on || !D03_TUNNELS.length) return true;
  const A = tunnelInside(ax, ay, az, true, 1), B = tunnelInside(bx, by, bz, true, 1);
  if (!A && !B) return true;
  if (A && B) return A.bore === B.bore;
  const [px, py, pz, qx, qy, qz, bore] = A ? [ax, ay, az, bx, by, bz, A.bore] : [bx, by, bz, ax, ay, az, B!.bore];
  const L = Math.hypot(qx - px, qy - py, qz - pz), n = Math.ceil(L / 20);
  for (let i = 1; i <= n; i++) {
    const t = i / n, x = px + (qx - px) * t, y = py + (qy - py) * t, z = pz + (qz - pz) * t;
    const h = tunnelOnBore(x, z, bore);
    if (!h) return false;
    if (h.out > 0) return true;      // 走出洞口了
    if (Math.abs(h.lat) > h.hw + 0.5 || y < h.deck - 1 || y > tunnelCeil(h, Math.max(-h.hw, Math.min(h.hw, h.lat))) + 0.5) return false;      // 穿過牆、拱頂
  }
  return true;
}

/**
 * 45.64（實機：HUD 每個目標都沿隧道走一遍，一幀花 40 ms）：每幀先算好「從 a 看得到哪幾個洞口」，之後每個目標只要 O(1)：
 *   a 在隧道裡 → 目標在同一管才看得到；在外面就要從看得到的洞口穿出去（線段穿過洞口斷面）。
 *   a 在外面 → 目標在外面一律看得到；目標在隧道裡才走一次 tunnelSight（很少）。
 */
export function tunnelViewer(ax: number, ay: number, az: number, on: boolean): (bx: number, by: number, bz: number) => boolean {
  if (!on || !D03_TUNNELS.length) return () => true;
  const A = tunnelInside(ax, ay, az, true, 1);
  if (!A) return (bx, by, bz) => !tunnelInside(bx, by, bz, true, 1) || tunnelSight(ax, ay, az, bx, by, bz, true);
  const T = D03_TUNNELS[A.bore], P = T.pts, n = P.length / 3, ports: number[][] = [];
  for (const e of [0, 1]) {
    const k = e ? n - 1 : 0, j = e ? n - 2 : 1, ox0 = P[k * 3] - P[j * 3], oz0 = P[k * 3 + 1] - P[j * 3 + 1], L = Math.hypot(ox0, oz0) || 1, ox = ox0 / L, oz = oz0 / L;
    const px = P[k * 3], pz = P[k * 3 + 1], deck = P[k * 3 + 2];
    // 洞口中心看得到才算（彎道會擋住）
    if (tunnelSight(ax, ay, az, px + ox * 3, deck + T.h * 0.4, pz + oz * 3, true)) ports.push([px, pz, deck, ox, oz]);
  }
  return (bx, by, bz) => {
    const B = tunnelInside(bx, by, bz, true, 1);
    if (B) return B.bore === A.bore;
    for (const [px, pz, deck, ox, oz] of ports) {
      const sa = (ax - px) * ox + (az - pz) * oz, sb = (bx - px) * ox + (bz - pz) * oz;
      if (sa >= 0 || sb <= 0) continue;
      const t = sa / (sa - sb), x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t;
      const lat = (x - px) * -oz + (z - pz) * ox;
      if (Math.abs(lat) < T.w / 2 + 1 && y > deck - 2 && y < deck + T.h + 1) return true;
    }
    return false;
  };
}
