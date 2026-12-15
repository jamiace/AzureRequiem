/** 46.13：大台北本體的街、巷（立體路面，d03_broads）在 8 m 格子上的遮罩：樹不種在路面上（路緣外 1.5 m 內） */
const G = 8;
let M: Set<number> | null = null;
const key = (a: number, b: number) => (a + 10000) * 20000 + (b + 10000);
export async function setBodyStreets(lines: { p: Float32Array; hw: number }[]) {
  // 46.15：原本每段掃外接框逐格算距離（ROG 逐幀追蹤：一幀 550 ms）；改成沿線每半格取一點、標記半徑內的格子
  const S = new Set<number>();
  let tq = performance.now();
  for (const L of lines) {
    if (performance.now() - tq > 25) { await new Promise((r) => setTimeout(r, 0)); tq = performance.now(); }      // 46.15：分幀做，不卡畫面
    const P = L.p, r = L.hw + 1.5, k = Math.ceil(r / G);
    for (let q = 0; q + 3 < P.length; q += 2) {
      const x0 = P[q], z0 = P[q + 1], dx = P[q + 2] - x0, dz = P[q + 3] - z0, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (G * 0.5)));
      for (let s = 0; s <= n; s++) {
        const x = x0 + dx * s / n, z = z0 + dz * s / n, a0 = Math.floor(x / G), b0 = Math.floor(z / G);
        for (let a = a0 - k; a <= a0 + k; a++) for (let b = b0 - k; b <= b0 + k; b++) {
          const cx = (a + 0.5) * G - x, cz = (b + 0.5) * G - z;
          if (cx * cx + cz * cz < (r + G * 0.5) * (r + G * 0.5)) S.add(key(a, b));
        }
      }
    }
  }
  M = S;
}
export function onBodyStreet(x: number, z: number): boolean { return !!M && M.has(key(Math.floor(x / G), Math.floor(z / G))); }
