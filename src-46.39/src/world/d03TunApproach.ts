import { D03_TUNNELS, D03_TUNNEL_GY } from './d03Tunnels';
/** 46.00（使用者：挖穿的隧道洞口和外面道路要接得漂亮）：大條隧道的洞口段（挖開的路塹）與洞口外的引道走廊。
 *  建築、樹、路面底色在這條走廊裡不放，避免引道中間、旁邊冒出建築或一塊塊沒有標線的灰色路面 */
type Seg = [number, number, number, number, number];      // x0 z0 x1 z1 半寬
const G = 128;
let IDX: Map<number, Seg[]> | null = null;
function index() {
  if (IDX) return IDX;
  IDX = new Map();
  const add = (x0: number, z0: number, x1: number, z1: number, hw: number) => {
    const s: Seg = [x0, z0, x1, z1, hw]; const r = hw + 40;      // 查詢最多到路面外 40 m
    for (let a = Math.floor((Math.min(x0, x1) - r) / G); a <= Math.floor((Math.max(x0, x1) + r) / G); a++)
      for (let b = Math.floor((Math.min(z0, z1) - r) / G); b <= Math.floor((Math.max(z0, z1) + r) / G); b++) {
        const k = a * 65536 + b; let l = IDX!.get(k); if (!l) IDX!.set(k, (l = [])); l.push(s);
      }
  };
  for (let bi = D03_TUNNEL_GY; bi < D03_TUNNELS.length; bi++) {
    const T = D03_TUNNELS[bi] as any, P: number[] = T.pts, n = P.length / 3, hw = T.w / 2;
    const cut: [number, number] = T.cut ?? [0, 0];
    // 洞口段：兩端挖開的部分（再往裡 20 m）
    for (const e of [0, 1]) {
      const m = Math.min(n - 1, Math.ceil((cut[e] + 20) / 10));
      for (let k = 0; k < m; k++) { const i = e ? n - 1 - k : k, j = e ? i - 1 : i + 1; add(P[i * 3], P[i * 3 + 1], P[j * 3], P[j * 3 + 1], hw); }
    }
    // 洞門正面左右各 25 m（雙管洞口之間、洞門兩側不放建築）
    for (const e of [0, 1]) {
      const i = e ? n - 1 : 0, j = e ? n - 2 : 1, dx = P[i * 3] - P[j * 3], dz = P[i * 3 + 1] - P[j * 3 + 1], L = Math.hypot(dx, dz) || 1, sx = -dz / L, sz = dx / L, r = hw + 25;
      add(P[i * 3] - sx * r, P[i * 3 + 1] - sz * r, P[i * 3] + sx * r, P[i * 3 + 1] + sz * r, 8);
    }
    const ap: number[][] | undefined = T.ap;
    if (ap) for (const Q of ap) if (Q) for (let i = 0; i + 3 < Q.length; i += 2) add(Q[i], Q[i + 1], Q[i + 2], Q[i + 3], hw);
  }
  return IDX;
}
/** (x, z) 到最近一段隧道洞口走廊的「超出半寬」距離（負 = 在路面內）；附近沒有回傳 1e9 */
export function tunApproachDist(x: number, z: number): number {
  const l = index().get(Math.floor(x / G) * 65536 + Math.floor(z / G));
  if (!l) return 1e9;
  let best = 1e9;
  for (const [x0, z0, x1, z1, hw] of l) {
    const dx = x1 - x0, dz = z1 - z0, L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / L2));
    const d = Math.hypot(x - x0 - dx * t, z - z0 - dz * t) - hw;
    if (d < best) best = d;
  }
  return best;
}
