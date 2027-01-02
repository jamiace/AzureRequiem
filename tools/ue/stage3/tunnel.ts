// 第三關匯出：隧道。洞口的山坡挖開（網頁版在著色器裡逐點丟掉，這裡直接裁網格）；管子的網格資料
import * as THREE from 'three';
import { Mesh } from './out';
import { TUN_ALL } from '../../../src/render/d03Tex';
import { D03_TUNNELS } from '../../../src/world/d03Tunnels';
/** 在不在洞口挖掉的範圍：照 d03Tex.ts 的 D03_TUNNEL_CUT_GLSL（sh＝0） */
function inside(p: THREE.Vector4[], x: number, y: number, z: number): boolean {
  const [A, B, C, D] = p, rx = x - A.x, rz = z - A.y, al = rx * B.x + rz * B.y, op = Math.floor(B.z / 10000), cl = B.z - op * 10000;
  if (al < -Math.max(D.w, 1.5) || al > cl) return false;
  const c = al >= 0 ? C.w + al * (C.x + al * (C.y + al * C.z)) : C.w + al * (C.x + al * D.z), lt = Math.abs(rz * B.x - rx * B.y - c);
  if (lt > A.w + 0.45) return false;
  const ap = Math.max(al, 0), dk = A.z + ap * (D.x + ap * D.y), q = Math.min(1, lt / A.w);
  if (al < -1.5 || al < op - 0.5) return y > dk - 0.6;
  return y > dk - 0.6 && y < dk + B.w - B.w / 6 * q * q + 0.4;
}
/** 挖開一塊地面：碰到洞口範圍的三角形切到 0.6 m 以下再決定留不留（邊緣的鋸齒在隧道外殼裡面，看不到） */
export function cutPortals(M: Mesh): number {
  const V = () => M.v.a, X = CELLBOX(M), P = TUN_ALL.filter((p) => p.bi > 1 && p.x > X[0] - 700 && p.x < X[2] + 700 && p.z > X[1] - 700 && p.z < X[3] + 700);
  if (!P.length) return 0;
  // 每個洞口往裡每 10 m 一個點，粗略判斷三角形離得夠不夠近
  const N = P.map((p) => { const [A, B, C, D] = p.v, op = Math.floor(B.z / 10000), cl = B.z - op * 10000, l: number[][] = []; for (let al = -Math.max(D.w, 1.5); al <= cl + 10; al += 10) { const c = al >= 0 ? C.w + al * (C.x + al * (C.y + al * C.z)) : C.w + al * (C.x + al * D.z), ap = Math.max(al, 0); l.push([A.x + B.x * al - B.y * c, A.y + B.y * al + B.x * c, A.z + ap * (D.x + ap * D.y), al < op - 0.5 ? 1e9 : B.w]); } return { p, l, hw: A.w }; });
  const old = M.tri; M.tri = []; let cut = 0;
  const at = (i: number) => Array.from(V().subarray(i * 16, i * 16 + 16)), hit = (q: number[]) => P.some((p) => inside(p.v, q[0], q[1], q[2]));
  const near = (T: number[][], r: number) => { const x = (T[0][0] + T[1][0] + T[2][0]) / 3, z = (T[0][2] + T[1][2] + T[2][2]) / 3, lo = Math.min(T[0][1], T[1][1], T[2][1]), hi = Math.max(T[0][1], T[1][1], T[2][1]); return N.some((n) => n.l.some((s) => Math.hypot(s[0] - x, s[1] - z) < r + n.hw + 6 && hi > s[2] - 2 && lo < s[2] + s[3] + 2)); };
  const mid = (a: number[], b: number[]) => a.map((v, k) => (v + b[k]) / 2);
  const add = (T: number[][], id: number[] | null) => { const q = id || T.map((v) => { M.v.put(v); return M.nv++; }); M.tri.push(q[0], q[1], q[2]); };
  const go = (T: number[][], id: number[] | null) => {
    const e = [0, 1, 2].map((k) => Math.hypot(T[k][0] - T[(k + 1) % 3][0], T[k][1] - T[(k + 1) % 3][1], T[k][2] - T[(k + 1) % 3][2])), L = Math.max(...e);
    if (!near(T, L * 0.67)) return add(T, id);
    const c = [0, 1, 2].map((k) => (T[0][k] + T[1][k] + T[2][k]) / 3);
    if (L < 2.5) { const h = [...T, c, mid(T[0], T[1]), mid(T[1], T[2]), mid(T[2], T[0])].map(hit); if (h.every((v) => !v)) return add(T, id); if (h.every((v) => v)) { cut++; return; } if (L < 0.6) { if (h[3]) { cut++; return; } return add(T, id); } }
    // 只切最長的邊：兩邊的三角形切法一樣，不會留縫
    const k = e.indexOf(L), a = T[k], b = T[(k + 1) % 3], d = T[(k + 2) % 3], m = mid(a, b); go([a, m, d], null); go([m, b, d], null);
  };
  for (let t = 0; t < old.length; t += 3) go([at(old[t]), at(old[t + 1]), at(old[t + 2])], [old[t], old[t + 1], old[t + 2]]);
  return cut;
}
function CELLBOX(M: Mesh) { const b = [1e9, 1e9, -1e9, -1e9], a = M.v.a; for (let i = 0; i < M.nv; i++) { b[0] = Math.min(b[0], a[i * 16]); b[1] = Math.min(b[1], a[i * 16 + 2]); b[2] = Math.max(b[2], a[i * 16]); b[3] = Math.max(b[3], a[i * 16 + 2]); } return b; }
/** 範圍 [x0, z0, x1, z1] 裡的隧道編號 */
export const boresIn = (b: number[]) => D03_TUNNELS.map((_, i) => i).filter((i) => { const P = D03_TUNNELS[i].pts; for (let k = 0; k < P.length; k += 3) if (P[k] > b[0] && P[k] < b[2] && P[k + 1] > b[1] && P[k + 1] < b[3]) return true; return false; });
