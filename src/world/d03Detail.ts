/**
 * 46.27：細部地形區（8 m 格點）的共用讀取／取樣。石門（46.22，外圈裡）與翡翠（46.27，本體裡）各是一個區。
 *   資料格式（tools/d03_shimen/pack.py）：gzip（'AZS1'、nx、nz、x0、z0、step，每列差分 int16 ×0.25）＋選用 'COV1' 地表覆蓋。
 *   範圍是 tile m 方塊 ntx × ntz 塊（遊戲座標），邊上 feather 內漸變回底下那一層（外圈或本體）的高度。
 */
export interface DetailData { ready: boolean; nx: number; nz: number; step: number; h: Float32Array; cw: number; ch: number; cg: number; cov: Uint8Array | null; /** 46.27：河道水面（原始高度，同格點；NaN＝沒有水） */ wat: Float32Array | null; /** 46.xx：讀入時補回的「水被壓到地下」窄溝格數（repairSunkWater） */ sunk?: number }
export interface DetailRegion {
  name: string; x0: number; z0: number; tile: number; ntx: number; ntz: number; x1: number; z1: number; feather: number;
  d: DetailData;
  load(): Promise<void>;
  inside(x: number, z: number): boolean;
  raw(x: number, z: number): number;
  weight(x: number, z: number): number;
  cover(x: number, z: number, out: { built: number; tree: number; crop: number; grass: number }): boolean;
}
export function makeDetailRegion(name: string, x0: number, z0: number, tile: number, ntx: number, ntz: number, bin: unknown, feather = 400): DetailRegion {
  const x1 = x0 + tile * ntx, z1 = z0 + tile * ntz;
  const d: DetailData = { ready: false, nx: 0, nz: 0, step: 8, h: new Float32Array(0), cw: 0, ch: 0, cg: 16, cov: null, wat: null };
  let loading: Promise<void> | null = null;
  const inside = (x: number, z: number) => x > x0 && x < x1 && z > z0 && z < z1;
  const R: DetailRegion = {
    name, x0, z0, tile, ntx, ntz, x1, z1, feather, d, inside,
    load() {
      if (loading) return loading;
      loading = (async () => {
        if (typeof DecompressionStream !== 'function') return;
        const st = bin instanceof Uint8Array ? new Blob([bin]).stream() : (await fetch(String(bin))).body;
        if (!st) return;
        const b = await new Response(st.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        if (new TextDecoder().decode(new Uint8Array(b, 0, 4)) !== 'AZS1') throw new Error(name + ' 細部地形格式不符');
        const hd = new Int32Array(b, 4, 5), nx = hd[0], nz = hd[1], step = hd[4];
        const q = new Int16Array(b, 24, nx * nz), h = new Float32Array(nx * nz);
        for (let j = 0; j < nz; j++) { let a = 0; const o = j * nx; for (let i = 0; i < nx; i++) { a += q[o + i]; h[o + i] = a * 0.25; } }      // 每列差分 → 累加
        let cw = 0, ch = 0, cg = 16, cov: Uint8Array | null = null, wat: Float32Array | null = null;
        let o = 24 + nx * nz * 2;
        if (b.byteLength >= o + 16 && new TextDecoder().decode(new Uint8Array(b, o, 4)) === 'COV1') {
          const c = new Int32Array(b.slice(o + 4, o + 16)); cw = c[0]; ch = c[1]; cg = c[2]; cov = new Uint8Array(b.slice(o + 16, o + 16 + cw * ch * 2));      // 46.48：複製出來，不要為了這一小段留住整份解壓後的檔（每區約 19 MB）
          o += 16 + cw * ch * 2;
        }
        // 46.27：'WAT1'、寬、高（int32），1 bit 遮罩（packbits，高位先），每列差分 int16 ×0.25
        if (b.byteLength >= o + 12 && new TextDecoder().decode(new Uint8Array(b, o, 4)) === 'WAT1') {
          const c = new Int32Array(b.slice(o + 4, o + 12)), wn = c[0] * c[1], mb = new Uint8Array(b, o + 12, Math.ceil(wn / 8));
          const vb = b.slice(o + 12 + mb.length, o + 12 + mb.length + wn * 2), v = new Int16Array(vb);
          wat = new Float32Array(wn);
          for (let j = 0; j < c[1]; j++) { let a = 0; for (let i = 0; i < c[0]; i++) { const k = j * c[0] + i; a += v[k]; wat[k] = (mb[k >> 3] >> (7 - (k & 7))) & 1 ? a * 0.25 : NaN; } }
        }
        const sunk = wat ? repairSunkWater(nx, nz, h, wat) : 0;
        Object.assign(d, { nx, nz, step, h, cw, ch, cg, cov, wat, sunk, ready: true });
      })().catch((e) => { console.warn('[d03] ' + name + ' 細部地形讀取失敗', e); });
      return loading;
    },
    raw(x, z) {
      if (!d.ready || !inside(x, z)) return NaN;
      const { nx, step, h } = d, fx = (x - x0) / step, fz = (z - z0) / step;
      const ix = Math.min(nx - 2, fx | 0), iz = Math.min(d.nz - 2, fz | 0), tx = fx - ix, tz = fz - iz, p = iz * nx + ix;
      const a = h[p], b = h[p + 1], c = h[p + nx], e = h[p + nx + 1];
      return a + (b - a) * tx + (c - a) * tz + (a - b - c + e) * tx * tz;
    },
    weight(x, z) {
      const m = Math.min(x - x0, x1 - x, z - z0, z1 - z);
      if (m <= 0) return 0; if (m >= feather) return 1;
      // 46.49（河流跨過細部區邊界會斷一段）：水面層（含岸邊外擴兩格）上一律用細部地形：挖好的河道、墊高的岸到框邊都不被外圈高度蓋過
      if (d.wat) { const i = Math.round((x - x0) / d.step), j = Math.round((z - z0) / d.step); if (i >= 0 && j >= 0 && i < d.nx && j < d.nz && d.wat[j * d.nx + i] === d.wat[j * d.nx + i]) return 1; }
      const t = m / feather; return t * t * (3 - 2 * t);
    },
    cover(x, z, out) {
      const c = d.cov; if (!c || !inside(x, z)) return false;
      const i = Math.min(d.cw - 1, Math.floor((x - x0) / d.cg)), j = Math.min(d.ch - 1, Math.floor((z - z0) / d.cg)), o = (j * d.cw + i) * 2;
      out.built = (c[o] >> 4) / 15; out.tree = (c[o] & 15) / 15; out.crop = (c[o + 1] >> 4) / 15; out.grass = (c[o + 1] & 15) / 15;
      return true;
    },
  };
  return R;
}

/**
 * 46.xx（導演：石門溢洪道的洩槽斜面被挖空）：水面層（WAT1，tools/d03_water/detail_water.py）的河道沿線把地面挖到「水位 − 2.5 m」，
 *   但水位有「每 8 m 最多升 0.4 m」的坡度上限：陡的山溪、穿過溢洪道洩槽的 OSM 河線，水位被壓在地面下幾十到幾百公尺，
 *   挖出來就是一條 1～3 格寬、很深的窄溝（石門洩槽中線：底板 441 → 水面 326，地面挖到 323；原始高度）。
 *   讀入時修正（四個細部區共用同一段）：每個看得到的水格，找兩岸最近（往外走遇到第一個不是水的格、兩岸相距 ≤ SUNK_SPAN 格）的斷面，
 *   兩岸都比水面高出多少＝rise。rise > SUNK_SEED 的水格是「水被壓到地下」的起點，沿相連的水格擴到 rise > SUNK_RISE 為止（磁滯：
 *   一般市區排水溝、有堤的河不會有 SUNK_SEED 那麼深，不會被動到）。這些格：地面補回兩岸的內插高度、拿掉水面；
 *   補過的格旁邊 2 格內已經沒有水的岸格（水面層外擴的部分）也一起拿掉。
 *   【提案】SUNK_SEED 16、SUNK_RISE 6（原始高度，約真實 8 m、3 m）、SUNK_SPAN 10 格（80 m）
 */
export const SUNK_SEED = 16, SUNK_RISE = 6, SUNK_SPAN = 10;
export function repairSunkWater(nx: number, nz: number, h: Float32Array, wat: Float32Array): number {
  const isW = (k: number) => wat[k] === wat[k] && h[k] < wat[k];
  const DIRS = [1, nx, nx + 1, nx - 1];
  const cand = new Map<number, [number, number]>();      // 水格 → [rise, 兩岸內插高度]
  for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const k = j * nx + i; if (!isW(k)) continue;
    let bestSpan = Infinity, bestRise = -Infinity, bestH = 0;
    for (let q = 0; q < 4; q++) {
      const dk = DIRS[q], di = q === 1 ? 0 : q === 3 ? -1 : 1, dj = q === 0 ? 0 : 1;
      let sa = 0, sb = 0, ha = NaN, hb = NaN;
      for (let s = 1; s < SUNK_SPAN; s++) {
        const ii = i + di * s, jj = j + dj * s; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) break;
        const p = k + dk * s; if (!isW(p)) { sa = s; ha = h[p]; break; }
      }
      for (let s = 1; s < SUNK_SPAN; s++) {
        const ii = i - di * s, jj = j - dj * s; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) break;
        const p = k - dk * s; if (!isW(p)) { sb = s; hb = h[p]; break; }
      }
      if (!sa || !sb || sa + sb > SUNK_SPAN) continue;
      const span = (sa + sb) * (q < 2 ? 1 : Math.SQRT2);
      if (span < bestSpan) { bestSpan = span; bestRise = Math.min(ha, hb) - wat[k]; bestH = hb + (ha - hb) * sb / (sa + sb); }
    }
    if (bestSpan < Infinity && bestRise > SUNK_RISE) cand.set(k, [bestRise, bestH]);
  }
  // 從夠深的起點沿相連（8 鄰）的候選格擴散
  const fix: number[] = [], stack: number[] = [];
  for (const [k, [r]] of cand) if (r > SUNK_SEED) { stack.push(k); }
  const done = new Set<number>(stack);
  while (stack.length) {
    const k = stack.pop()!; fix.push(k);
    for (const o of [-nx - 1, -nx, -nx + 1, -1, 1, nx - 1, nx, nx + 1]) { const p = k + o; if (!done.has(p) && cand.has(p)) { done.add(p); stack.push(p); } }
  }
  if (!fix.length) return 0;
  const near = new Uint8Array(nx * nz);
  for (const k of fix) {
    h[k] = Math.max(h[k], cand.get(k)![1]); wat[k] = NaN;
    const i = k % nx, j = (k - i) / nx;
    for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < nx && jj < nz) near[jj * nx + ii] = 1; }
  }
  // 岸格（水面層外擴、地面高於水面）：2 格內已經沒有水格就拿掉
  for (let k = 0; k < near.length; k++) {
    if (!near[k] || wat[k] !== wat[k] || h[k] < wat[k]) continue;
    const i = k % nx, j = (k - i) / nx; let any = false;
    for (let dj = -2; dj <= 2 && !any; dj++) for (let di = -2; di <= 2 && !any; di++) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < nx && jj < nz && isW(jj * nx + ii)) any = true; }
    if (!any) wat[k] = NaN;
  }
  return fix.length;
}
