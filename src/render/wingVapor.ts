import * as THREE from 'three';

/**
 * 機翼凝結雲（46.xx 恢復粒子煙團，導演：「要改回原本的煙霧效果，只加大覆蓋範圍，不要半透明模型的新做法」）
 *
 *   46.64 以前：每側沿前緣 7 個噴發點（半翼展 30%～88%），每點每幀噴一顆 2～5.4 m 的白色煙團（smoke 粒子池）；
 *         量不到上表面的段就跳過，F-14 常只剩一兩團。
 *   46.65～46.86：改成貼在翼面上的半透明網格（buildVaporSheets）。導演不要，這一版整個拿掉。
 *   現在：煙團的質感（大小、壽命、速度、顏色、不透明度、強度公式）照 46.64 原樣；只把噴發點改成沿 measureWings 量出的
 *         整片前緣與上表面分布（F-14 外翼的點掛在可動主翼上，跟著後掠；水平尾翼、鴨翼的點掛在舵面上，跟著偏轉），
 *         再加機身中線幾點；強度越大，噴的點越多（前緣 → 中段 → 後段、機身）、煙團越大。
 *
 *   量法（俯視的高度場）：所有機翼可見三角形（不含尾翼、鴨翼）放進 xz 格子，從上往下打垂直射線取最上面的表面。
 *   從翼尖往內一段一段量：同一段沿弦向取樣，表面高度在機翼高度附近（不是座艙、機背）的連續一段就是這一段的翼弦；
 *   往內走到碰到機身（表面突然高出機翼、或翼弦不連續）為止就是翼根。
 */

export interface WingStation { x: number; le: number; te: number; y: number[]; holder: number }
export interface WingSide { side: number; tipX: number; stations: WingStation[] }

/** 沿弦向取樣的比例（0 = 前緣、1 = 後緣） */
const CH = [0, 0.04, 0.1, 0.18, 0.28, 0.4, 0.54, 0.7, 0.85, 1];

const EXCL = /^(stab|rud|canard)_|^(Tail_Horizontal|Tail_Fin_Panel|Stabilator|Rudder)_/;      // 46.xx：可動模型（F-14／F-22／F-35）的尾翼零件名稱
const TAIL_EXCL = (o: THREE.Object3D, root: THREE.Object3D) => { for (let q: THREE.Object3D | null = o; q && q !== root; q = q.parent) if (EXCL.test(q.name)) return true; return false; };

class HeightField {
  tri: Float32Array; holder: Int16Array; cell: number; minX: number; minZ: number; nx: number; nz: number; buckets: number[][];
  constructor(tris: number[], holders: number[], cell = 0.3) {
    this.tri = new Float32Array(tris); this.holder = Int16Array.from(holders); this.cell = cell;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    const F = this.tri;      // 用存起來的 32 位元值量範圍（和 64 位元的原值差一點點，格子索引會超出）
    for (let i = 0; i < F.length; i += 3) { minX = Math.min(minX, F[i]); maxX = Math.max(maxX, F[i]); minZ = Math.min(minZ, F[i + 2]); maxZ = Math.max(maxZ, F[i + 2]); }
    this.minX = minX; this.minZ = minZ;
    this.nx = Math.max(1, Math.ceil((maxX - minX) / cell) + 1); this.nz = Math.max(1, Math.ceil((maxZ - minZ) / cell) + 1);
    this.buckets = Array.from({ length: this.nx * this.nz }, () => []);
    const T = this.tri;
    for (let t = 0; t < T.length / 9; t++) {
      const o = t * 9;
      const x0 = Math.min(T[o], T[o + 3], T[o + 6]), x1 = Math.max(T[o], T[o + 3], T[o + 6]);
      const z0 = Math.min(T[o + 2], T[o + 5], T[o + 8]), z1 = Math.max(T[o + 2], T[o + 5], T[o + 8]);
      const cl = (v: number, n: number) => Math.min(n - 1, Math.max(0, v));
      const i0 = cl(Math.floor((x0 - minX) / cell), this.nx), i1 = cl(Math.floor((x1 - minX) / cell), this.nx), j0 = cl(Math.floor((z0 - minZ) / cell), this.nz), j1 = cl(Math.floor((z1 - minZ) / cell), this.nz);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) this.buckets[i * this.nz + j].push(t);
    }
  }
  /** 垂直線 (x, z) 和所有三角形的交點高度（由高到低）與所屬零件 */
  hits(x: number, z: number, out: { y: number; h: number }[]) {
    out.length = 0;
    const i = Math.floor((x - this.minX) / this.cell), j = Math.floor((z - this.minZ) / this.cell);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return out;
    const T = this.tri;
    for (const t of this.buckets[i * this.nz + j]) {
      const o = t * 9;
      const ax = T[o], az = T[o + 2], bx = T[o + 3], bz = T[o + 5], cx = T[o + 6], cz = T[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-10) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      out.push({ y: l1 * T[o + 1] + l2 * T[o + 4] + l3 * T[o + 7], h: this.holder[t] });
    }
    out.sort((a, b) => b.y - a.y);
    return out;
  }
}


/** 要量的三角形（模型座標）與所屬零件（0 = 機身，k = wings[k - 1]）；only = 只取這個零件底下的 */
function collectTris(root: THREE.Object3D, wings: THREE.Object3D[], only?: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), m = new THREE.Matrix4();
  const tris: number[] = [], hold: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.proxy || !mesh.geometry?.attributes?.position) return;
    for (let q: THREE.Object3D | null = mesh; q && q !== root.parent; q = q.parent) if (!q.visible) return;
    if (only) { let under = false; for (let q: THREE.Object3D | null = mesh; q; q = q.parent) if (q === only) { under = true; break; } if (!under) return; }
    else if (TAIL_EXCL(mesh, root)) return;
    const mt = mesh.material as any; if (mt && (mt.transparent && mt.depthWrite === false)) return;
    let h = 0; for (let q: THREE.Object3D | null = mesh; q && q !== root; q = q.parent) { const k = wings.indexOf(q); if (k >= 0) { h = k + 1; break; } }
    m.multiplyMatrices(inv, mesh.matrixWorld);
    const P = mesh.geometry.attributes.position as THREE.BufferAttribute, I = mesh.geometry.index, n = I ? I.count : P.count;
    for (let t = 0; t + 2 < n; t += 3) {
      a.fromBufferAttribute(P, I ? I.getX(t) : t).applyMatrix4(m); b.fromBufferAttribute(P, I ? I.getX(t + 1) : t + 1).applyMatrix4(m); c.fromBufferAttribute(P, I ? I.getX(t + 2) : t + 2).applyMatrix4(m);
      tris.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); hold.push(h);
    }
  });
  return { tris, hold };
}

/**
 * 量出左右機翼的平面形狀與上表面。root 的座標 = 飛機座標（-Z 機頭、+X 右、+Y 上）；wings = 可動主翼零件（沒有就空陣列）。
 * 回傳每側的翼段（翼根 → 翼尖），holder = 0 表示機身（root），1..n 表示 wings[holder - 1]。
 * only = 只量這個零件底下的網格（水平尾翼、鴨翼各自量）。
 */
export function measureWings(root: THREE.Object3D, wings: THREE.Object3D[], only?: THREE.Object3D): WingSide[] {
  const { tris, hold } = collectTris(root, wings, only);
  if (!tris.length) return [];
  const hf = new HeightField(tris, hold);
  const out: WingSide[] = [];
  const H: { y: number; h: number }[] = [];
  let zMin = Infinity, zMax = -Infinity, xMax = 0, xMin = 0;
  for (let i = 0; i < tris.length; i += 3) { zMin = Math.min(zMin, tris[i + 2]); zMax = Math.max(zMax, tris[i + 2]); xMax = Math.max(xMax, tris[i]); xMin = Math.min(xMin, tris[i]); }
  const dz = Math.max(0.04, (zMax - zMin) / 400);
  const zOf = (i: number) => zMin - dz + i * dz;
  /** 一個翼展位置：沿 z 掃描最上面的表面，切成表面連續（沒有斷、沒有跳高）的幾段 */
  const scan = (x: number) => {
    const top: number[] = [], th: number[] = [];
    for (let z = zMin - dz; z <= zMax + dz; z += dz) { hf.hits(x, z, H); top.push(H.length ? H[0].y : NaN); th.push(H.length ? H[0].h : -1); }
    const runs: { i0: number; i1: number; y: number }[] = [];
    for (let i = 0; i < top.length; i++) {
      if (isNaN(top[i])) continue;
      let j = i, sy = top[i];
      while (j + 1 < top.length && !isNaN(top[j + 1]) && Math.abs(top[j + 1] - top[j]) < 0.12 + dz * 0.8) { j++; sy += top[j]; }
      if (j > i) runs.push({ i0: i, i1: j, y: sy / (j - i + 1) });
      i = j;
    }
    return { top, th, runs };
  };
  for (const side of [-1, 1]) {
    const tipX = side > 0 ? xMax : -xMin;
    if (tipX < 1) continue;
    const dx = tipX / 60;
    const mk = (x: number, top: number[], th: number[], i0: number, i1: number): WingStation | null => {
      const le = zOf(i0), te = zOf(i1), chord = te - le;
      if (chord < 0.15) return null;
      const ys: number[] = [], hs: number[] = [];
      for (const f of CH) { const i = Math.min(i1, Math.max(i0, Math.round(i0 + (i1 - i0) * f))); ys.push(top[i]); hs.push(th[i]); }
      const cnt = new Map<number, number>(); for (let k = 0; k < 6; k++) if (hs[k] >= 0) cnt.set(hs[k], (cnt.get(hs[k]) || 0) + 1);
      let holder = 0, hb = -1; for (const [h, n] of cnt) if (n > hb) { hb = n; holder = h; }
      return { x, le, te, y: ys, holder };
    };
    // 起點：半翼展 60%（一定在機身外側），取最長的一段
    let seed: WingStation | null = null;
    for (const f of [0.6, 0.55, 0.65, 0.5, 0.7]) {
      const x = side * tipX * f, s = scan(x);
      let best = null as null | { i0: number; i1: number };
      for (const r of s.runs) if (!best || r.i1 - r.i0 > best.i1 - best.i0) best = r;
      if (best) { seed = mk(x, s.top, s.th, best.i0, best.i1); if (seed) break; }
    }
    if (!seed) continue;
    const meanY = (s: WingStation) => (s.y[1] + s.y[2] + s.y[3] + s.y[4]) / 4;
    const seedY = meanY(seed), noseZ = zMin + (zMax - zMin) * 0.25;
    const walk = (dir: number) => {
      const res: WingStation[] = [];
      let prev = seed!;
      for (let ax = Math.abs(seed!.x) + dir * dx; dir > 0 ? ax <= tipX * 0.99 : ax > 0.2; ax += dir * dx) {
        const x = side * ax, s = scan(x);
        let best = null as null | { i0: number; i1: number; y: number }, bs = 0;
        for (const r of s.runs) {
          const ov = Math.min(zOf(r.i1), prev.te) - Math.max(zOf(r.i0), prev.le);
          if (ov > bs && Math.abs(r.y - meanY(prev)) < 0.45) { bs = ov; best = r; }
        }
        if (!best) break;
        let i0 = best.i0, i1 = best.i1;
        const ch0 = prev.te - prev.le;
        if (dir < 0) {
          // 往內：前緣、後緣一次往前／往後延伸太多（沿機身側面一路接到機頭、機尾）：只接受合理的後掠角（約 80° 以內），超過就到翼根了
          //   （邊條、翼套照樣接上去：前緣只是每段最多往前 80° 的斜率，凝結雲蓋在邊條的上表面）
          const lim = Math.max(dx * 5.7, 0.05);
          if (prev.le - zOf(i0) > lim) i0 = Math.round((prev.le - lim - (zMin - dz)) / dz);
          if (i0 >= i1) break;
          // 後緣往內最多照 45° 往後延伸（不沿著機身一路接到機尾）
          if (zOf(i1) - prev.te > dx) i1 = Math.round((prev.te + dx - (zMin - dz)) / dz);
          // 表面一下子比機翼高很多、或比翼展中段高出半公尺以上：機身（座艙、機背）
          if (best.y - meanY(prev) > 0.25 || best.y - seedY > 0.5) break;
          // 前緣到了機頭那一段（全長的前四分之一）：那是機身，不是邊條
          if (zOf(i0) < noseZ && ax < tipX * 0.3) break;
          if (ax < tipX * 0.1) break;
        }
        const st = mk(x, s.top, s.th, i0, i1);
        if (!st || (dir < 0 && st.te - st.le < ch0 * 0.3)) break;
        res.push(st); prev = st;
      }
      return res;
    };
    const inner = walk(-1), outer = walk(1);
    const st = [...inner.reverse(), seed, ...outer];
    out.push({ side, tipX, stations: st });
  }
  return out;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** 弦向取樣的高度（f = 弦長比例，可以小於 0：前緣前方用前緣的高度） */
function yAt(s: WingStation, f: number) {
  const g = Math.min(1, Math.max(0, f));
  for (let k = 1; k < CH.length; k++) if (g <= CH[k]) return lerp(s.y[k - 1], s.y[k], (g - CH[k - 1]) / (CH[k] - CH[k - 1]));
  return s.y[s.y.length - 1];
}

/** 機身中線（x = 0）上表面的高度：沿 z 取 n 點，回傳 (z, y)；打不到、或比 yMax 高（座艙罩、垂直尾翼）的點略過 */
export function measureSpine(root: THREE.Object3D, wings: THREE.Object3D[], z0: number, z1: number, n: number, yMax: number): { z: number; y: number }[] {
  const { tris, hold } = collectTris(root, wings);
  if (!tris.length) return [];
  const hf = new HeightField(tris, hold), H: { y: number; h: number }[] = [], out: { z: number; y: number }[] = [];
  for (let k = 0; k < n; k++) {
    const z = z0 + (z1 - z0) * (n > 1 ? k / (n - 1) : 0.5);
    hf.hits(0, z, H);
    if (H.length && H[0].y <= yMax) out.push({ z, y: H[0].y });
  }
  return out;
}

// ======================================================================================================
// 粒子煙團（46.64 以前的做法，46.xx 恢復；導演：「要改回原本的煙霧效果，只加大覆蓋範圍」）
// ======================================================================================================

/**
 * 煙團的參數，全部取自 46.64（commit 12dbad1，GameView.ts 的 puff()；8eba779 起被網格取代）：
 *   主翼：每點每幀一顆（60 fps 時 = 每秒 60 顆），速度 = 機體速度 × 0.93 ＋ (±1, 0～2.5, ±1) m/s，壽命 0.2～0.36 s，
 *         大小 2.0 → 5.4 m，白色，不透明度 min(0.9, 0.62 × 強度)，阻力 0.6；位置在 x、z 加 ±0.25 m 的抖動；噴發點在表面上方 0.12（模型單位）
 *   水平尾翼／鴨翼（41.28 的 vapor2）：每幀出現機率 0.35 + 0.65 × min(1, 強度)，速度 ×0.93 ＋ (±1, 0～2, ±1)，壽命 0.18～0.3 s，
 *         大小 1.5 → 4.2 m，不透明度 min(0.85, 0.58 × 強度 × kk)，kk：水平尾翼 0.75、鴨翼 0.95
 */
export const VAPOR_PUFF = {
  wing: { rate: 60, vJit: [1, 2.5, 1], life: [0.2, 0.36], s0: 2.0, s1: 5.4, aK: 0.62, aMax: 0.9, drag: 0.6, kk: 1 },
  elev: { rate: 60, vJit: [1, 2, 1], life: [0.18, 0.3], s0: 1.5, s1: 4.2, aK: 0.58, aMax: 0.85, drag: 0.6, kk: 0.75 },
  canard: { rate: 60, vJit: [1, 2, 1], life: [0.18, 0.3], s0: 1.5, s1: 4.2, aK: 0.58, aMax: 0.85, drag: 0.6, kk: 0.95 },
  /** 位置抖動（m，世界座標的 x、z）與噴發點離表面的高度（模型單位） */
  jitter: 0.25, lift: 0.12,
};
/** 導演 2026-12-15：「機身、機翼的凝結雲 (包括high-g)現在太多了，減少50%」→ 所有機身、機翼凝結雲（含 High-G、垂直尾翼、穿音速凝結錐）的顆數 × 0.5；
 *  每顆的大小、不透明度、位置、壽命不變（樣子一樣，只是量減半）。
 *  導演 2026-12-16：「對，為啥減半看起來完全沒變」「再減半」：只減顆數看不出來——同一處每秒噴幾十顆、每顆壽命 0.2～0.36 秒、不透明度最高 0.9，
 *    畫面上同一點疊了好幾顆，早就蓋滿（不透明度飽和），顆數減半疊起來還是滿的。47.01 改成同時降低每顆的不透明度（alpha），
 *    畫面上看得到的濃度才會真的下降；顆數維持 46.88 的一半。
 */
/** 47.03（導演 12-16：「凝結雲不要亂搞，我沒叫你加濃也沒叫你縮小，大小面積濃度都不變，只是粒子減少就好，變成原來的1/3」）：
 *    每顆粒子的大小、不透明度、壽命、速度、強度公式全部回到 46.87（size 1、alpha 1；撤掉 47.01 的調淡、47.02 的加濃與縮小、35% 常數），
 *    噴發位置照導演的紅線（layout 2：翼尖 → 前緣 → 邊條 → 機背 → 另一側翼尖），唯一的改動是顆數：
 *    每架飛機每秒噴出的顆數 = 46.87（layout 1 整片）同強度下的 1/3（amount 1/3 × vaporLineK：紅線與整片的噴發點總顆數比，在模型載入時算）。
 *    垂直尾翼、穿音速凝結錐、量不到機翼的備用點：顆數 × 1/3。 */
export const VAPOR_CFG = { amount: 1 / 3, alpha: 1, layout: 2, size: 1, force: 0 } as { amount: number; alpha: number; layout: number; size: number; force: number };
/** 紅線（layout 2）要乘多少，每秒總顆數才等於 46.87 整片（layout 1）：同一強度 wk 下（只算已經開始噴的點，e.on ≤ wk）的總顆數比；layout 1 時 = 1 */
export function vaporLineK(list: { lay?: number; rate: number; on: number }[], wk: number, layout = VAPOR_CFG.layout) {
  if (layout !== 2) return 1;
  let r1 = 0, r2 = 0; for (const e of list) { if (wk < e.on) continue; const l = e.lay ?? 3; if (l & 1) r1 += e.rate; if (l & 2) r2 += e.rate; }
  return r2 > 0 ? r1 / r2 : 1;
}
/*  47.02（導演：「紅色位置都要有凝結雲」＋「為啥我覺得不是原本的1/3，變得很少的感覺」）：
 *    layout 2 = 只沿一條連續的線噴：左翼尖 → 主翼前緣 → 翼根邊條（F-14 翼套）→ 座艙後方機背 → 右側對稱到右翼尖，再加水平尾翼、鴨翼；
 *    不再整片鋪在上表面（46.xx 的前緣、中段、後段三排＋機身中線 = layout 1，保留給測試頁對照）。
 *    47.01 是每顆都調淡（alpha 0.18），整片變成淡淡一層，看起來比 1/3 少；47.02 改回接近原本每顆的濃度，靠縮小範圍（只剩那條線）把量降到約 1/3。
 *    實拍量測（F-22，正後方略上，畫面上凝結雲的面積 × 濃度，以 46.87 為 100%）：47.01 高 G 50%、中等 36%，但每顆濃度只剩約 45%（薄紗）；
 *    47.02 取 amount 1、alpha 0.85、size 0.5（煙團縮成一半大小，沿線排）：濃度約七成、總量約 1/3～1/2。
 *  force：測試頁用，> 0 時強制凝結雲強度（不用飛出高 G 也能拍同一個狀態） */      // 測試頁可改（AzrTest 的 cloudpitch 用 &vapor=1 比較改前）
export type VaporKind = 'wing' | 'elev' | 'canard' | 'body';

/**
 * 【提案】覆蓋範圍（46.xx 新增，數值是這次自己定的，要在導演電腦上看過再調）：
 *   ROW_M：沿翼展每隔多少公尺一列噴發點（46.64 是固定 7 點、半翼展 30%～88%）；MIN_ROWS：主翼至少 7 列（不少於 46.64），F-14 每側 8 列
 *   U_WING：主翼沿弦向的三排（0.15 = 46.64 的前緣排；0.45、0.75 = 上表面中段、後段）
 *   U_TAIL：水平尾翼、鴨翼兩排
 *   U_BODY：機身中線（翼根前緣到後緣之間）三點
 *   ON：各排開始噴的強度（強度越大，往後排、往機身擴大；前緣排從 0.05 起，和 46.64 的門檻相同）
 *   RATE_AFT：前緣排以外每點每秒的顆數（前緣排維持 46.64 的每秒 60 顆）
 *   SIZE：煙團大小倍率 = SIZE[0] + SIZE[1] × min(1, 強度)（強度 0.5 時 = 1，也就是 46.64 的 2～5.4 m）
 */
export const VAPOR_COVER = {
  ROW_M: 1.1, ROW_M_TAIL: 0.9, MIN_ROWS: 7,
  U_WING: [0.15, 0.45, 0.75], U_TAIL: [0.2, 0.6], U_BODY: [0.2, 0.5, 0.8],
  ON: { le: 0.05, mid: 0.3, aft: 0.55, tail2: 0.4, body: 0.45 },
  RATE_AFT: 45,
  SIZE: [0.85, 0.3],
};
/** 煙團大小倍率（【提案】，隨強度增加） */
export const vaporPuffScale = (wk: number) => VAPOR_CFG.size * (VAPOR_COVER.SIZE[0] + VAPOR_COVER.SIZE[1] * Math.min(1, Math.max(0, wk)));

/**
 * 噴發點：掛在所屬零件上（F-14 外翼掛在 wing_L/R、翼套掛在機身；水平尾翼、鴨翼掛在舵面上），local = 在該零件座標裡的位置。
 *   u = 弦向（0 前緣～1 後緣），v = 翼展（0 翼根～1 翼尖），on = 強度到多少才開始噴，rate = 每秒顆數。
 */
export interface VaporEmitter { holder: THREE.Object3D; side: number; local: THREE.Vector3; kind: VaporKind; u: number; v: number; on: number; rate: number; /** 47.02：屬於哪種分布（1 = 46.xx 整片、2 = 47.02 前緣到機背的線、3 = 兩者都有） */ lay?: number }

/** 在量好的翼段上，翼展 |x| = ax 的位置內插出前緣、後緣與弦向的高度 */
function stationAt(S: WingStation[], ax: number) {
  let j = 0; while (j < S.length - 2 && Math.abs(S[j + 1].x) < ax) j++;
  const A = S[j], B = S[Math.min(S.length - 1, j + 1)];
  const dxs = Math.abs(B.x) - Math.abs(A.x), f = dxs > 1e-6 ? Math.min(1, Math.max(0, (ax - Math.abs(A.x)) / dxs)) : 0;
  const near = f < 0.5 ? A : B;
  return { le: lerp(A.le, B.le, f), te: lerp(A.te, B.te, f), yAt: (u: number) => lerp(yAt(A, u), yAt(B, u), f), holder: near.holder };
}

/**
 * 沿量好的翼面撒噴發點（模型座標 → 各零件座標）。unit = 一個模型單位是幾公尺（def.scale）。
 *   每側：翼根到翼尖每 ROW_M 公尺一列（主翼至少 7 列、尾翼鴨翼至少 3 列），每列沿弦向 U 排；強度門檻依排（前緣最先）。
 */
export function buildVaporEmitters(root: THREE.Object3D, holders: THREE.Object3D[], sides: WingSide[], kind: Exclude<VaporKind, 'body'>, unit = 1): VaporEmitter[] {
  root.updateMatrixWorld(true);
  const out: VaporEmitter[] = [];
  const isWing = kind === 'wing', U = isWing ? VAPOR_COVER.U_WING : VAPOR_COVER.U_TAIL;
  const on = isWing ? [VAPOR_COVER.ON.le, VAPOR_COVER.ON.mid, VAPOR_COVER.ON.aft] : [VAPOR_COVER.ON.le, VAPOR_COVER.ON.tail2];
  const base = VAPOR_PUFF[kind].rate;
  const p = new THREE.Vector3();
  for (const sd of sides) {
    const S = sd.stations; if (S.length < 2) continue;
    const r0 = Math.abs(S[0].x), r1 = Math.abs(S[S.length - 1].x), span = Math.max(1e-3, r1 - r0);
    const rows = Math.max(isWing ? VAPOR_COVER.MIN_ROWS : 3, Math.round(span * unit / (isWing ? VAPOR_COVER.ROW_M : VAPOR_COVER.ROW_M_TAIL)));
    for (let r = 0; r < rows; r++) {
      const v = (r + 0.5) / rows, ax = r0 + span * v, st = stationAt(S, ax);
      U.forEach((u, ui) => {
        const holder = st.holder ? holders[st.holder - 1] : root;
        const toLocal = new THREE.Matrix4().copy(holder.matrixWorld).invert().multiply(root.matrixWorld);
        p.set(sd.side * ax, st.yAt(u) + VAPOR_PUFF.lift, st.le + (st.te - st.le) * u).applyMatrix4(toLocal);
        out.push({ holder, side: sd.side, local: p.clone(), kind, u, v, on: on[ui], rate: ui === 0 ? base : VAPOR_COVER.RATE_AFT, lay: isWing ? 1 : 3 });
      });
    }
  }
  return out;
}

/**
 * 整架的噴發點：主翼（必須是全展開的姿勢）、水平尾翼與鴨翼（各自量，掛在舵面上）、機身中線。
 *   surfaces = 舵面（group、kind、side）；回傳 tailMissing = 量不到的水平尾翼／鴨翼（照 41.28 在中央掛一個點）。
 */
export function vaporEmittersFor(root: THREE.Object3D, wings: THREE.Object3D[], surfaces: { group: THREE.Object3D; kind: string; side: number }[], unit = 1) {
  const sides = measureWings(root, wings);
  const list = buildVaporEmitters(root, wings, sides, 'wing', unit);
  const tailMissing: { group: THREE.Object3D; kind: string; side: number }[] = [];
  for (const sf of surfaces) {
    if (sf.kind !== 'elev' && sf.kind !== 'canard') continue;
    const sd = measureWings(root, [sf.group], sf.group).filter((x) => x.side === sf.side);
    const e = buildVaporEmitters(root, [sf.group], sd, sf.kind as 'elev' | 'canard', unit);
    if (e.length) list.push(...e); else tailMissing.push(sf);
  }
  // 機身：左右最內側一段的前緣到後緣之間，沿中線放幾點（煙團 2～5.4 m，蓋住兩翼根之間的機背）
  const inner = sides.map((s) => s.stations[0]).filter(Boolean);
  if (inner.length) {
    const le = Math.min(...inner.map((s) => s.le)), te = Math.max(...inner.map((s) => s.te));
    const rootY = Math.max(...inner.map((s) => s.y[2]));
    const pts = measureSpine(root, wings, le, te, 9, rootY + 1.2 / Math.max(0.1, unit));
    for (const u of VAPOR_COVER.U_BODY) {
      const z = le + (te - le) * u;
      let best: { z: number; y: number } | null = null;
      for (const q of pts) if (!best || Math.abs(q.z - z) < Math.abs(best.z - z)) best = q;
      if (!best || Math.abs(best.z - z) > (te - le) * 0.2) continue;
      list.push({ holder: root, side: 0, local: new THREE.Vector3(0, best.y + VAPOR_PUFF.lift, z), kind: 'body', u, v: 0, on: VAPOR_COVER.ON.body, rate: VAPOR_COVER.RATE_AFT, lay: 1 });
    }
  }
  try { list.push(...ridgeEmitters(root, wings, sides, unit)); } catch (e) { console.warn('[vapor] 前緣到機背的線量不到', e); }
  return { list, tailMissing };
}

/**
 * 強度（46.64 原式，GameView.ts；照原樣恢復）：空速、攻角、過載（動壓大時門檻降低）、High-G、濕度。
 *   0.05 以下不噴。
 */
export function vaporStrength(p: { speed: number; alphaDeg: number; nG: number; maxG: number; qn: number; highG: boolean; hum: number }) {
  const cl = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
  const spK = cl((p.speed - 125) / 110, 0, 1);
  const ldV = cl((p.nG - p.maxG * 0.45 * (1 - 0.25 * cl(p.qn - 0.6, 0, 1))) / (p.maxG * 0.4), 0, 1);
  return spK * Math.min(1.3, Math.max(cl((p.alphaDeg - 7) / 11, 0, 1), ldV * 0.85) * (p.highG ? 1.35 : 1) + (p.highG ? 0.25 : 0)) * cl(p.hum, 0.8, 1.25);
}

/** 47.02 前緣線：每列間距（公尺）、弦向位置（前緣上表面）、翼根到機背那一段的間距 */
export const VAPOR_RIDGE = { ROW_M: 0.8, U: 0.06, BRIDGE_M: 0.7 };

/**
 * 47.02（導演附圖：紅線從左翼尖沿主翼前緣、經翼根邊條上到座艙後方的機背，再對稱下到右翼尖，整條連續）
 *   1. 主翼前緣：量好的翼段從翼根到翼尖，每 ROW_M 公尺一點（前緣上表面 U），掛在所屬零件上（F-14 外翼跟著後掠）。
 *   2. 翼根 → 機背：最內側翼段的前緣，直線接到座艙罩後緣的機背中線，沿途取機體最上面的表面（邊條、翼套、進氣道頂）。
 *   3. 機背頂點：座艙罩後緣（機身中線上，座艙罩高起來那段剛落回機背的位置）。
 */
function ridgeEmitters(root: THREE.Object3D, wings: THREE.Object3D[], sides: WingSide[], unit: number): VaporEmitter[] {
  const out: VaporEmitter[] = [];
  if (!sides.length) return out;
  root.updateMatrixWorld(true);
  const { tris, hold } = collectTris(root, wings);
  const hf = new HeightField(tris, hold), H: { y: number; h: number }[] = [];
  const top = (x: number, z: number) => { hf.hits(x, z, H); return H.length ? H[0] : null; };
  const base = VAPOR_PUFF.wing.rate, on = VAPOR_COVER.ON.le, p = new THREE.Vector3();
  const add = (holder: THREE.Object3D, side: number, x: number, y: number, z: number, v: number) => {
    const toLocal = new THREE.Matrix4().copy(holder.matrixWorld).invert().multiply(root.matrixWorld);
    p.set(x, y + VAPOR_PUFF.lift, z).applyMatrix4(toLocal);
    out.push({ holder, side, local: p.clone(), kind: 'wing', u: VAPOR_RIDGE.U, v, on, rate: base, lay: 2 });
  };
  // 機背頂點：機身中線從機頭到翼根前緣 30% 弦長處，找座艙罩（最高點）後方剛落回機背的位置
  let zMin = Infinity; for (let i = 2; i < tris.length; i += 3) zMin = Math.min(zMin, tris[i]);
  const in0 = sides.map((s) => s.stations[0]);
  const le0 = Math.min(...in0.map((s) => s.le)), te0 = Math.max(...in0.map((s) => s.te));
  const zEnd = le0 + (te0 - le0) * 0.3, prof: { z: number; y: number }[] = [];
  for (let k = 0; k <= 80; k++) { const z = zMin + (zEnd - zMin) * k / 80, h = top(0, z); if (h) prof.push({ z, y: h.y }); }
  let apex: { z: number; y: number } | null = null;
  if (prof.length > 4) {
    let pk = 0; for (let k = 1; k < prof.length; k++) if (prof[k].y > prof[pk].y) pk = k;
    const yb = prof[prof.length - 1].y, yp = prof[pk].y;
    apex = prof[prof.length - 1];
    for (let k = pk + 1; k < prof.length; k++) if (prof[k].y < yb + 0.35 * (yp - yb)) { apex = prof[k]; break; }
  }
  for (const sd of sides) {
    const S = sd.stations; if (S.length < 2) continue;
    const r0 = Math.abs(S[0].x), r1 = Math.abs(S[S.length - 1].x), span = Math.max(1e-3, r1 - r0);
    const rows = Math.max(VAPOR_COVER.MIN_ROWS + 2, Math.round(span * unit / VAPOR_RIDGE.ROW_M));
    for (let r = 0; r <= rows; r++) {
      const v = r / rows, ax = r0 + span * Math.min(0.97, v), st = stationAt(S, ax);
      const holder = st.holder ? wings[st.holder - 1] : root;
      add(holder, sd.side, sd.side * ax, st.yAt(VAPOR_RIDGE.U), st.le + (st.te - st.le) * VAPOR_RIDGE.U, v);
    }
    if (!apex) continue;
    const s0 = S[0], ax0 = Math.abs(s0.x), z0 = s0.le + (s0.te - s0.le) * VAPOR_RIDGE.U;
    const L = Math.hypot(ax0, apex.z - z0) * unit, n = Math.max(3, Math.round(L / VAPOR_RIDGE.BRIDGE_M));
    for (let k = 1; k < n; k++) {
      const t = k / n, x = sd.side * ax0 * (1 - t), z = z0 + (apex.z - z0) * t, h = top(x, z);
      const yLine = yAt(s0, VAPOR_RIDGE.U) + (apex.y - yAt(s0, VAPOR_RIDGE.U)) * t;
      // 打到座艙罩、垂直尾翼這類高出直線很多的東西就用直線的高度
      const y = h && h.y < yLine + 0.4 / Math.max(0.1, unit) ? h.y : yLine;
      add(root, sd.side, x, y, z, -t);
    }
  }
  if (apex) add(root, 0, 0, apex.y, apex.z, -1);
  return out;
}
