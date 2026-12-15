/** 46.14：運動場（跑道、球場、泳池、遊樂場）在 8 m 格子上的遮罩：樹不種在場地上。校園鋪面（layer 0）不算（校園裡本來就有樹）。 */
const G = 8;
let M: Set<number> | null = null;
const key = (a: number, b: number) => (a + 10000) * 20000 + (b + 10000);
function inPoly(r: Float32Array, x: number, z: number): boolean {
  let c = false; const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r[i * 2], zi = r[i * 2 + 1], xj = r[j * 2], zj = r[j * 2 + 1];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
}
export async function setSportsMask(list: { layer: number; rings: Float32Array[] }[]) {
  const S = new Set<number>();
  let tq = performance.now();
  for (const f of list) {
    if (performance.now() - tq > 25) { await new Promise((r) => setTimeout(r, 0)); tq = performance.now(); }      // 46.15：分幀做
    if (f.layer < 1) continue;
    const r = f.rings[0]; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let k = 0; k < r.length; k += 2) { x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]); z0 = Math.min(z0, r[k + 1]); z1 = Math.max(z1, r[k + 1]); }
    for (let a = Math.floor(x0 / G); a <= Math.floor(x1 / G); a++) for (let b = Math.floor(z0 / G); b <= Math.floor(z1 / G); b++) {
      const cx = (a + 0.5) * G, cz = (b + 0.5) * G;
      if (inPoly(r, cx, cz)) S.add(key(a, b));
    }
    // 46.15：邊上的格子（中心在外、但場地蓋到一部分）沿邊每半格標記，取代原本每格 5 點測試（一幀 270 ms）
    const n = r.length / 2;
    for (let i = 0; i < n; i++) { const xa = r[i * 2], za = r[i * 2 + 1], xb = r[((i + 1) % n) * 2], zb = r[((i + 1) % n) * 2 + 1], m = Math.max(1, Math.ceil(Math.hypot(xb - xa, zb - za) / (G * 0.5)));
      for (let s = 0; s <= m; s++) S.add(key(Math.floor((xa + (xb - xa) * s / m) / G), Math.floor((za + (zb - za) * s / m) / G))); }
  }
  M = S;
}
export function onSportsField(x: number, z: number): boolean { return !!M && M.has(key(Math.floor(x / G), Math.floor(z / G))); }
