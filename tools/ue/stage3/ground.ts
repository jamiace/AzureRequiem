// 第三關匯出：地面。網頁版畫出來的網格（72 m／36 m）照海岸距離場的 0 線裁開（網頁版是著色器逐點丟掉），岸邊立一道牆到水面下
import * as fs from 'fs';
import * as THREE from 'three';
import { Mesh } from './out';
const HALF = 64800;
export interface Sdf { n: number; d: Uint8Array }
/** textures.mjs 解出來的 coast_sdf.r8（只有 R） */
export function loadSdf(file: string): Sdf { const d = new Uint8Array(fs.readFileSync(file)); return { n: Math.round(Math.sqrt(d.length)), d }; }
/** 到岸線的距離（m，陸地正），和著色器 d3Sdf 一樣的線性內插；圖外 999 */
export function sdfAt(S: Sdf, x: number, z: number): number {
  const u = (x + HALF) / (2 * HALF) * S.n - 0.5, v = (z + HALF) / (2 * HALF) * S.n - 0.5;
  if (u < -0.5 || v < -0.5 || u > S.n - 0.5 || v > S.n - 0.5) return 999;
  const i = Math.min(S.n - 2, Math.max(0, Math.floor(u))), j = Math.min(S.n - 2, Math.max(0, Math.floor(v))), f = Math.min(1, Math.max(0, u - i)), g = Math.min(1, Math.max(0, v - j)), o = j * S.n + i, D = S.d;
  return (D[o] * (1 - f) + D[o + 1] * f) * (1 - g) + (D[o + S.n] * (1 - f) + D[o + S.n + 1] * f) * g - 128;
}
const WALL_Y = -4;      // 岸壁往水面下幾公尺（網頁版也是 4 m）
/** 把一批地面網格分到塊裡。pick(重心) 回傳這個三角形要進哪個 Mesh（null＝不要） */
export function cutGround(src: THREE.Mesh[], S: Sdf, pick: (x: number, z: number) => Mesh | null, fine: (x: number, z: number) => boolean) {
  const st = { full: 0, cut: 0, wall: 0 };
  for (const m of src) {
    const g = m.geometry, P = g.getAttribute('position').array as Float32Array, N = g.getAttribute('normal').array as Float32Array, C = g.getAttribute('color').array as Float32Array, I = g.getIndex()!.array, ox = m.position.x, oz = m.position.z;
    const maps = new Map<Mesh, Map<number, number>>();
    const V = (M: Mesh, i: number) => { let q = maps.get(M); if (!q) maps.set(M, (q = new Map())); let k = q.get(i); if (k === undefined) q.set(i, (k = M.vert(P[i * 3] + ox, P[i * 3 + 1], P[i * 3 + 2] + oz, N[i * 3], N[i * 3 + 1], N[i * 3 + 2], [], C[i * 3], C[i * 3 + 1], C[i * 3 + 2], 0))); return k; };
    // 第一遍：哪些三角形碰到岸線；它們的邊要細分，旁邊沒碰到岸線的三角形也要跟著切同樣的點（不會有細縫）
    const nt = I.length / 3, kind = new Uint8Array(nt), edges = new Set<number>(), W = P.length / 3, ek = (a: number, b: number) => a < b ? a * W + b : b * W + a;
    const sub = Math.max(4, Math.round(Math.abs(P[I[0] * 3] - P[I[1] * 3]) + Math.abs(P[I[0] * 3 + 2] - P[I[1] * 3 + 2])) / 9 | 0);      // 一段約 9 m
    const at = (t: number, u: number, v: number) => { const w = 1 - u - v, a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3; return [P[a] * w + P[b] * u + P[c] * v + ox, P[a + 1] * w + P[b + 1] * u + P[c + 1] * v, P[a + 2] * w + P[b + 2] * u + P[c + 2] * v + oz]; };
    const M_ = new Array<Mesh | null>(nt);
    for (let t = 0; t < nt; t++) {
      const c = at(t, 1 / 3, 1 / 3); M_[t] = pick(c[0], c[2]); if (!M_[t]) { kind[t] = 3; if (!fine(c[0], c[2])) continue; }
      const d = sdfAt(S, c[0], c[2]);
      if (d > 110) continue;
      let lo = 1e9, hi = -1e9; for (let i = 0; i <= sub; i++) for (let j = 0; i + j <= sub; j++) { const q = at(t, i / sub, j / sub), e = sdfAt(S, q[0], q[2]); lo = Math.min(lo, e); hi = Math.max(hi, e); }
      if (hi <= 0) { if (kind[t] !== 3) kind[t] = 2; continue; }
      if (lo >= 0) continue;
      if (kind[t] !== 3) kind[t] = 1;
      const a = I[t * 3], b = I[t * 3 + 1], e = I[t * 3 + 2]; edges.add(ek(a, b)); edges.add(ek(b, e)); edges.add(ek(e, a));
    }
    for (let t = 0; t < nt; t++) {
      const M = M_[t]; if (!M || kind[t] >= 2) continue;
      const ia = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]];
      if (kind[t] === 0) {
        const cut = [0, 1, 2].map((k) => edges.has(ek(ia[k], ia[(k + 1) % 3])));
        if (!cut[0] && !cut[1] && !cut[2]) { M.face(V(M, ia[0]), V(M, ia[1]), V(M, ia[2])); st.full++; continue; }
      }
      const lerp = (u: number, v: number, w0: number) => { const o: number[] = []; for (const [A, n] of [[P, 3], [N, 3], [C, 3]] as [Float32Array, number][]) for (let k = 0; k < n; k++) o.push(A[ia[0] * 3 + k] * w0 + A[ia[1] * 3 + k] * u + A[ia[2] * 3 + k] * v); o[0] += ox; o[2] += oz; return o; };
      const add = (o: number[]) => M.vert(o[0], o[1], o[2], o[3], o[4], o[5], [], o[6], o[7], o[8], 0);
      if (kind[t] === 0) {
        const c = add(lerp(1 / 3, 1 / 3, 1 / 3)), ring: number[] = [];
        for (let k = 0; k < 3; k++) { const n = edges.has(ek(ia[k], ia[(k + 1) % 3])) ? sub : 1; for (let q = 0; q < n; q++) { const w = [0, 0, 0]; w[k] = 1 - q / n; w[(k + 1) % 3] = q / n; ring.push(add(lerp(w[1], w[2], w[0]))); } }
        for (let k = 0; k < ring.length; k++) M.face(c, ring[k], ring[(k + 1) % ring.length]);
        st.full++; continue;
      }
      st.cut++;
      const pt = (i: number, j: number) => { const o = lerp(i / sub, j / sub, 1 - (i + j) / sub); o.push(sdfAt(S, o[0], o[2])); return o; };
      const small = (T: number[][]) => {
        const out: number[][] = [], hit: number[][] = [];
        for (let k = 0; k < 3; k++) { const A = T[k], B = T[(k + 1) % 3]; if (A[9] >= 0) out.push(A); if ((A[9] >= 0) !== (B[9] >= 0)) { const f = A[9] / (A[9] - B[9]), q = A.map((v, e) => v + (B[e] - v) * f); q[9] = 0; out.push(q); hit.push(q); } }
        if (out.length < 3) return;
        const id = out.map(add); for (let k = 2; k < id.length; k++) M.face(id[0], id[k - 1], id[k]);
        if (hit.length === 2) {      // 岸壁：朝水的那一面
          const [a, b] = hit; let nx = b[2] - a[2], nz = a[0] - b[0]; const L = Math.hypot(nx, nz); if (L < 0.01) return; nx /= L; nz /= L;
          const wet = T.find((q) => q[9] < 0)!; if ((wet[0] - a[0]) * nx + (wet[2] - a[2]) * nz < 0) { nx = -nx; nz = -nz; }
          const q = [[a, a[1]], [b, b[1]], [b, WALL_Y], [a, WALL_Y]].map(([p, y]: any) => M.vert(p[0], y, p[2], nx, 0, nz, [], p[6], p[7], p[8], 1));
          M.face(q[0], q[1], q[2]); M.face(q[0], q[2], q[3]); st.wall++;
        }
      };
      for (let i = 0; i < sub; i++) for (let j = 0; i + j < sub; j++) { small([pt(i, j), pt(i + 1, j), pt(i, j + 1)]); if (i + j < sub - 1) small([pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)]); }
    }
  }
  return st;
}
