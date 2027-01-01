// 小橋的路面被拿掉（疊在台64、其他高架上的那一份）以後，兩側護欄、橋墩還留著，會浮在半空：上面、旁邊沒有路面的就一起拿掉。
//   量過（12-31）：84,206 個三角形裡，離路面 0.5 m 以內的 82,988 個，超過 1 m 的 1,217 個，中間幾乎沒有，所以界線放 1 m
import type { Mesh } from './out';

const C = 8, NEAR = 1;
export function dropOrphans(road: Iterable<Mesh>, side: Iterable<Mesh>): number {
  const want = new Map<string, { x: number; y: number; z: number; ok: boolean }[]>(), all: { q: Mesh; list: { x: number; y: number; z: number; ok: boolean }[] }[] = [];
  const mid = (q: Mesh, k: number, i: number) => { const V = q.v.a, t = q.tri; return (V[t[k] * 16 + i] + V[t[k + 1] * 16 + i] + V[t[k + 2] * 16 + i]) / 3; };
  for (const q of side) {
    const list = []; for (let k = 0; k < q.tri.length; k += 3) {
      const p = { x: mid(q, k, 0), y: mid(q, k, 1), z: mid(q, k, 2), ok: false }, a = Math.floor(p.x / C), b = Math.floor(p.z / C); list.push(p);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const n = `${a + i},${b + j}`, l = want.get(n); if (l) l.push(p); else want.set(n, [p]); }
    }
    all.push({ q, list });
  }
  for (const q of road) {
    const V = q.v.a, t = q.tri;
    for (let k = 0; k < t.length; k += 3) {
      const P = [0, 1, 2].map((e) => { const o = t[k + e] * 16; return [V[o], V[o + 1], V[o + 2]]; }), X = P.map((p) => p[0]), Y = P.map((p) => p[1]), Z = P.map((p) => p[2]), y0 = Math.min(...Y), y1 = Math.max(...Y);
      for (let i = Math.floor(Math.min(...X) / C); i <= Math.floor(Math.max(...X) / C); i++) for (let j = Math.floor(Math.min(...Z) / C); j <= Math.floor(Math.max(...Z) / C); j++)
        for (const c of want.get(`${i},${j}`) ?? []) { if (c.ok || c.y > y1 + 4 || c.y < y0 - 40) continue; if (gap(P, c.x, c.z) < NEAR) c.ok = true; }
    }
  }
  let off = 0; for (const { q, list } of all) { const keep: number[] = []; list.forEach((c, n) => { if (c.ok) keep.push(q.tri[n * 3], q.tri[n * 3 + 1], q.tri[n * 3 + 2]); else off++; }); q.tri = keep; }
  return off;
}
/** 平面上點到三角形的距離（在裡面＝0） */
function gap(P: number[][], x: number, z: number): number {
  let pos = 0, neg = 0, d = Infinity;
  for (let e = 0; e < 3; e++) {
    const a = P[e], b = P[(e + 1) % 3], ex = b[0] - a[0], ez = b[2] - a[2], s = ex * (z - a[2]) - ez * (x - a[0]); if (s > 0) pos++; else if (s < 0) neg++;
    const w = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[2]) * ez) / (ex * ex + ez * ez || 1))); d = Math.min(d, Math.hypot(x - a[0] - ex * w, z - a[2] - ez * w));
  }
  return pos && neg ? d : 0;
}
