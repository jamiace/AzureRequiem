import * as THREE from 'three';

/**
 * 第 46.65 版（導演：「F14的機翼凝結雲能不能只有這兩塊....你為什麼不整片機翼的迎風面都做好呢?」）：
 *   機翼上方的凝結雲改成「貼著機翼上表面的一整片」，不再是沿前緣幾個點噴出的煙團。
 *
 *   以前：每側 7 個噴發點（半翼展 30%～88%），每點每幀噴一顆 2～5.4 m 的圓形煙團；量不到上表面的段就跳過，
 *         F-14 量得到的常只剩外翼一兩點和翼套一點 → 畫面上就是每側一兩團圓霧。
 *   現在：從模型本身量出整片機翼（翼根到翼尖、前緣到後緣、上表面高度），做成貼著上表面的網格（兩層：貼皮的一層＋稍微浮起的一層），
 *         掛在機翼所屬的零件上：F-14 的可動外翼一片（跟著後掠轉）、翼套一片（固定在機身上）。
 *         濃淡在著色器裡算：前緣、翼根最濃，往後緣淡掉；強度越大，凝結的範圍從翼根前緣往翼尖、往後緣擴大；氣流方向的條紋往後流動。
 *
 *   量法（俯視的高度場）：所有機翼可見三角形（不含尾翼、鴨翼）放進 xz 格子，從上往下打垂直射線取最上面的表面。
 *   從翼尖往內一段一段量：同一段沿弦向取樣，表面高度在機翼高度附近（不是座艙、機背）的連續一段就是這一段的翼弦；
 *   往內走到碰到機身（表面突然高出機翼、或翼弦不連續）為止就是翼根。
 */

export interface WingStation { x: number; le: number; te: number; y: number[]; holder: number }
export interface WingSide { side: number; tipX: number; stations: WingStation[] }
export interface VaporSheetPart { holder: THREE.Object3D; side: number; geo: THREE.BufferGeometry }
/** 尾翼、鴨翼的凝結雲比主翼淡一點（aK 倍率） */
export const VAPOR_K = { wing: 1, elev: 0.7, canard: 0.9 };

/** 沿弦向取樣的比例（0 = 前緣、1 = 後緣） */
const CH = [0, 0.04, 0.1, 0.18, 0.28, 0.4, 0.54, 0.7, 0.85, 1];
/** 網格涵蓋的弦向範圍：前緣前方一點到後緣（濃淡由著色器決定，強度小時只到前段） */
const SHEET_U = [-0.035, 0, 0.05, 0.12, 0.2, 0.3, 0.42, 0.56, 0.72, 0.88, 1.0];
/** 46.71：浮起的兩層再往後拖出後緣（凝結的水氣被氣流帶離翼面） */
const SHEET_U_AFT = [...SHEET_U, 1.15, 1.35];
/** 46.71：三層（0 貼皮、1 中層、2 頂層）各自的不透明度份量：三層疊起來 = 1 - (1 - C·形狀)，見 vaporAlpha */
const LAYER_W = [0.45, 0.35, 0.2];
/** 太陽方向（世界座標，所有凝結雲材質共用；WorldView 換天氣、時間時更新）：浮起的雲上面受光、下面和厚的地方是灰藍色的陰影 */
export const VAPOR_SUN = { value: new THREE.Vector3(0.3, 0.9, 0.2).normalize() };

const EXCL = /^(stab|rud|canard)_/;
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

/**
 * 量出左右機翼的平面形狀與上表面。root 的座標 = 飛機座標（-Z 機頭、+X 右、+Y 上）；wings = 可動主翼零件（沒有就空陣列）。
 * 回傳每側的翼段（翼根 → 翼尖），holder = 0 表示機身（root），1..n 表示 wings[holder - 1]。
 * only = 只量這個零件底下的網格（水平尾翼、鴨翼各自量）。
 */
export function measureWings(root: THREE.Object3D, wings: THREE.Object3D[], only?: THREE.Object3D): WingSide[] {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), m = new THREE.Matrix4();
  const tris: number[] = [], hold: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.proxy || mesh.userData.vaporSheet || !mesh.geometry?.attributes?.position) return;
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

/**
 * 由量好的翼段做凝結雲網格（每側依所屬零件分成幾片）。位置換到各零件自己的座標，掛上去之後就跟著零件動（F-14 外翼跟著後掠）。
 * 頂點屬性 aVap = (u 弦向 0 前緣～1 後緣, v 翼展 0 翼根～1 翼尖, 層 0 貼皮／1 浮起)
 */
export function buildVaporSheets(root: THREE.Object3D, wings: THREE.Object3D[], sides: WingSide[], kMul = 1): VaporSheetPart[] {
  root.updateMatrixWorld(true);
  const parts: VaporSheetPart[] = [];
  for (const sd of sides) {
    const S = sd.stations; if (S.length < 2) continue;
    const x0 = Math.abs(S[0].x), x1 = Math.abs(S[S.length - 1].x), span = Math.max(1e-3, x1 - x0);
    // 依所屬零件切成連續的幾段（接縫兩邊各多一段，免得中間露出縫）
    const segs: { h: number; i0: number; i1: number }[] = [];
    for (let i = 0; i < S.length; i++) { const l = segs[segs.length - 1]; if (l && l.h === S[i].holder) l.i1 = i; else segs.push({ h: S[i].holder, i0: i, i1: i }); }
    // 太短的段（少於 3 段）併到旁邊
    for (let k = 0; k < segs.length; k++) if (segs.length > 1 && segs[k].i1 - segs[k].i0 < 2) { const nb = k > 0 ? segs[k - 1] : segs[k + 1]; nb.i0 = Math.min(nb.i0, segs[k].i0); nb.i1 = Math.max(nb.i1, segs[k].i1); segs.splice(k, 1); k--; }
    for (const sg of segs) {
      const holderObj = sg.h ? wings[sg.h - 1] : root;
      const toLocal = new THREE.Matrix4().copy(holderObj.matrixWorld).invert().multiply(root.matrixWorld);
      const i0 = Math.max(0, sg.i0 - 1), i1 = Math.min(S.length - 1, sg.i1 + 1);
      // 直接用量到的每一段（約翼展的 1/60；前緣在翼套、邊條接機翼的地方轉折很急，重新取樣會把前緣內插到翼面中間）
      const rows: WingStation[] = S.slice(i0, i1 + 1);
      const pos: number[] = [], vap: number[] = [], idx: number[] = [];
      const p = new THREE.Vector3();
      for (const layer of [0, 1, 2]) {
        const base = pos.length / 3, UU = layer ? SHEET_U_AFT : SHEET_U;
        for (const row of rows) {
          const v = (Math.abs(row.x) - x0) / span, ch = row.te - row.le, uu = (u: number) => Math.max(0, u);
          for (const u of UU) {
            const z = row.le + ch * u;
            // 46.71：雲要有厚度（以前浮起的一層最多 0.6 m、又淡，白色機翼上看不見）。依翼弦長算：
            //   貼皮的一層離表面 4～12 cm；中層前緣約弦長 2.5%、往後到後緣約弦長 13%；頂層前緣約弦長 5%、後緣約弦長 35%（F-14 外翼後緣約 1 m，最高 1.6 m）
            //   翼根比翼尖厚；拖出後緣的部分繼續往上飄
            const lift = layer === 0 ? 0.04 + 0.08 * uu(u)
              : layer === 1 ? Math.min(0.8, 0.06 + ch * (0.025 + 0.11 * uu(u)) * (1 - 0.25 * v))
                : Math.min(1.6, 0.08 + ch * (0.05 + 0.3 * uu(u)) * (1 - 0.25 * v));
            const yy = yAt(row, u) + lift - (u < 0 ? 0.02 : 0);
            p.set(row.x, yy, z).applyMatrix4(toLocal);
            pos.push(p.x, p.y, p.z); vap.push(u, v, layer);
          }
        }
        const W = UU.length;
        for (let r = 0; r + 1 < rows.length; r++) for (let c = 0; c + 1 < W; c++) {
          const A = base + r * W + c, B = A + 1, C = A + W, D = C + 1;
          idx.push(A, C, B, B, C, D);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('aVap', new THREE.Float32BufferAttribute(vap, 3));
      geo.setAttribute('aK', new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill(kMul), 1));
      geo.setIndex(idx);
      geo.userData.n0 = rows.length * SHEET_U.length;      // 貼皮那一層的頂點數（排在最前面；GameView 只從這一層放水氣）
      geo.computeBoundingSphere(); geo.computeBoundingBox();
      parts.push({ holder: holderObj, side: sd.side, geo });
    }
  }
  return parts;
}

/**
 * 濃度與不透明度（著色器裡的同一套公式；這裡的 JS 版給測試用，n = 雜訊 0～1，0.5 = 平均；np = 頂層、中層的雲團雜訊）。
 *   u = 弦向（0 前緣～1 後緣，> 1 = 拖出後緣），v = 翼展（0 翼根～1 翼尖），I = 強度，layer = 0 貼皮／1 中層／2 頂層。
 *   濃度場：前緣最濃、往後緣遞減；翼根比翼尖濃。強度越大，凝結的範圍越往後（reach）、越往翼尖擴大（sR）。
 *   46.71（實機量到 46.70 前 40% 弦長的不透明度只有約 0.2、顏色接近白色，白色的 F-14 上看不見）：
 *     核心的不透明度 C = 0.9·smoothstep(0, 0.9, I)（I = 0.6 約 0.67，I = 1 約 0.9），三層分攤：每層 1 - (1 - C·形狀)^w，疊起來剛好 C·形狀。
 */
const ssJ = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
function vaporShape(u: number, v: number, I: number, layer: number, n: number, np: number) {
  const ss = ssJ;
  I = Math.min(1.4, Math.max(0, I));
  const reach = 0.3 + 0.75 * ss(0, 1.1, I) + layer * 0.3 * ss(0.4, 1.2, I);
  let chord = ss(-0.035, 0.02, u) * (1 - ss(reach * (layer > 0.5 ? 0.6 : 0.45), reach, u + (n - 0.5) * 0.22));
  chord *= 1 - ss(1.1, 1.45, u);      // 拖出後緣的尾流（著色器裡再乘上條紋，平均不變）
  const q = (u - 0.05) / 0.07, lePeak = Math.exp(-q * q);
  const sR = 0.35 + 0.9 * ss(0.05, 0.8, I);
  const span = (1 - 0.3 * v) * (1 - ss(sR - 0.15, sR + 0.1, v)) * (1 - 0.7 * ss(0.94, 1, v));
  const dens = (chord * (0.6 + 0.4 * n) + lePeak * 0.4) * span;
  let sh = ss(0.08, 0.5, dens);
  if (layer > 0.5) sh *= 1 + (1.3 * np - 0.65) * 0.6;      // 雲團：np = 0.5 時不變
  return { sh: Math.min(1, sh), dens };
}
const coreC = (I: number) => 0.9 * ssJ(0, 0.9, Math.min(1.4, Math.max(0, I)));
export function vaporAlpha(u: number, v: number, I: number, layer = 0, n = 0.5, np = 0.5) {
  const L = Math.round(Math.min(2, Math.max(0, layer)));
  const { sh } = vaporShape(u, v, I, L, n, np);
  return Math.min(0.95, 1 - Math.pow(Math.max(0, 1 - coreC(I) * sh), LAYER_W[L]));
}
/** 三層疊起來的不透明度 */
export function vaporAlphaTotal(u: number, v: number, I: number, n = 0.5, np = 0.5) {
  let t = 1; for (let L = 0; L < 3; L++) t *= 1 - vaporAlpha(u, v, I, L, n, np);
  return 1 - t;
}
/**
 * 顏色（sRGB 0～1，著色器同一套公式）。sunFace = 機翼上表面朝太陽的程度（0 背光～1 正對），sunY = 太陽高度（夜裡變暗）。
 *   正面受光時：頂層亮白、中層淺灰、貼皮那一層在上面兩層的陰影裡（灰藍）；越厚（C·形狀越大）陰影越深；薄的邊緣比較亮（透光）。
 *   飛機翻過來（上表面背光）時反過來：貼皮那一層最亮。
 */
export function vaporColor(u: number, v: number, I: number, layer = 0, n = 0.5, np = 0.5, sunFace = 1, sunY = 0.8): [number, number, number] {
  const L = Math.round(Math.min(2, Math.max(0, layer)));
  const { sh } = vaporShape(u, v, I, L, n, np);
  const thick = coreC(I) * sh;
  const layerLit = sunFace * (L / 2) + (1 - sunFace) * (1 - L / 2);
  let lit = (0.22 + 0.78 * layerLit) * (1 - 0.55 * thick) + 0.3 * (1 - sh);
  if (L > 0) lit *= 0.8 + 0.4 * np;
  lit = Math.min(1, Math.max(0, lit));
  const night = 0.25 + 0.75 * ssJ(-0.08, 0.2, sunY);
  return [(0.46 + 0.54 * lit) * night, (0.52 + 0.48 * lit) * night, (0.63 + 0.37 * lit) * night];
}

/**
 * 凝結雲的材質（每架飛機、每一側一個：左右翼的負荷不同）。uI = 強度（0 不畫），uT = 條紋流動的相位，uSeed = 每架不同的雜訊，uVSun = 太陽方向（共用）。
 *   公式同 vaporAlpha／vaporColor；條紋沿氣流（往後）流動，前緣有一條細的白線（前緣的低壓區最先凝結）；拖出後緣的部分變成一條一條的尾流。
 *   遠處（網格在畫面上很小）高頻的條紋、雲團依 fwidth 淡掉，不閃。
 */
export function vaporSheetMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uI: { value: 0 }, uT: { value: 0 }, uSeed: { value: 0 }, uVSun: VAPOR_SUN },
    vertexShader: `attribute vec3 aVap; attribute float aK; varying vec3 vVap; varying float vK; varying vec3 vN; varying vec3 vV; varying vec3 vWN;
      void main(){ vVap = aVap; vK = aK; vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -mv.xyz; vN = normalMatrix * vec3(0.0, 1.0, 0.0);
        vWN = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0)); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uI; uniform float uT; uniform float uSeed; uniform vec3 uVSun; varying vec3 vVap; varying float vK; varying vec3 vN; varying vec3 vV; varying vec3 vWN;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        float u = vVap.x, v = vVap.y, L = vVap.z;
        float I = clamp(uI * vK, 0.0, 1.4);
        float flow = u * 3.0 - uT;
        // 條紋：翼展方向細、弦向長。高頻那一層依畫面上的頻寬淡掉（遠處不閃）
        float bw = fwidth(v * 61.0), k2 = 1.0 - smoothstep(0.35, 0.9, bw), k1 = 1.0 - smoothstep(0.35, 0.9, fwidth(v * 26.0));
        float n = 0.5 + (n2(vec2(v * 26.0 + uSeed, flow * 1.3)) - 0.5) * 0.55 * k1 + (n2(vec2(v * 61.0 + 7.0 + uSeed, flow * 2.7 + 3.0)) - 0.5) * 0.3 * k2
                + (n2(vec2(v * 9.0 + uSeed, flow * 0.6 + 1.7)) - 0.5) * 0.15;
        // 雲團（中層、頂層）：比條紋粗的團塊，往後流動
        float kp = 1.0 - smoothstep(0.35, 0.9, fwidth(v * 14.0));
        float np = 0.5 + (n2(vec2(v * 14.0 + uSeed * 1.3 + L * 5.1, flow * 0.9 + L * 2.3)) * 0.7 + n2(vec2(v * 31.0 + uSeed + L * 3.7, flow * 1.9 + 5.0)) * 0.3 - 0.5) * 1.6 * kp;
        np = clamp(np, 0.0, 1.0);
        float reach = 0.3 + 0.75 * smoothstep(0.0, 1.1, I) + L * 0.3 * smoothstep(0.4, 1.2, I);
        float chord = smoothstep(-0.035, 0.02, u) * (1.0 - smoothstep(reach * (L > 0.5 ? 0.6 : 0.45), reach, u + (n - 0.5) * 0.22));
        // 拖出後緣：一條一條的尾流，往後淡掉
        float st = 0.5 + (n2(vec2(v * 40.0 + uSeed + 3.1, flow * 0.5)) - 0.5) * (1.0 - smoothstep(0.35, 0.9, fwidth(v * 40.0)));
        chord *= mix(1.0, 0.2 + 1.6 * st, smoothstep(0.92, 1.05, u)) * (1.0 - smoothstep(1.1, 1.45, u));
        float q = (u - 0.05) / 0.07, lePeak = exp(-q * q);      // 前緣的白線（不用 pow：負的底數在部分顯示卡上是 NaN）
        float sR = 0.35 + 0.9 * smoothstep(0.05, 0.8, I);      // 強度越大越往翼尖擴大
        float span = (1.0 - 0.3 * v) * (1.0 - smoothstep(sR - 0.15, sR + 0.1, v)) * (1.0 - 0.7 * smoothstep(0.94, 1.0, v));
        float dens = (chord * (0.6 + 0.4 * n) + lePeak * 0.4) * span;
        float sh = smoothstep(0.08, 0.5, dens);
        if (L > 0.5) sh *= 1.0 + (1.3 * np - 0.65) * 0.6;
        sh = min(sh, 1.0);
        float C = 0.9 * smoothstep(0.0, 0.9, I), thick = C * sh;
        float w = L < 0.5 ? 0.45 : (L < 1.5 ? 0.35 : 0.2);
        float a = 1.0 - pow(max(1.0 - thick, 0.0001), w);
        // 從側面平視（視線貼著翼面）會描出一條硬邊：淡一點（浮起的兩層淡得少：側面看雲本來就厚）
        float facing = abs(dot(normalize(vN), normalize(vV)));
        a *= L < 0.5 ? 0.35 + 0.65 * smoothstep(0.0, 0.35, facing) : 0.55 + 0.45 * smoothstep(0.0, 0.35, facing);
        // 自身陰影：上表面朝太陽時頂層亮、下層在陰影裡（灰藍），越厚越暗，薄的邊緣透光比較亮
        float sunFace = clamp(dot(vWN, uVSun) * 0.5 + 0.5, 0.0, 1.0), lv = L * 0.5;
        float layerLit = sunFace * lv + (1.0 - sunFace) * (1.0 - lv);
        float lit = (0.22 + 0.78 * layerLit) * (1.0 - 0.55 * thick) + 0.3 * (1.0 - sh);
        if (L > 0.5) lit *= 0.8 + 0.4 * np;
        lit = clamp(lit, 0.0, 1.0);
        vec3 col = vec3(0.46, 0.52, 0.63) + vec3(0.54, 0.48, 0.37) * lit;
        col *= 0.25 + 0.75 * smoothstep(-0.08, 0.2, uVSun.y);      // 夜裡不發亮
        gl_FragColor = vec4(col, clamp(a, 0.0, 0.95));
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
}

/**
 * 凝結雲的強度（0～1.3），連續地隨過載、攻角、濕度、空速變化。
 *   nG = 這一側機翼的等效過載（含滾轉造成的單側升力差）；alphaDeg = 攻角；hum = 濕度（約 0.8～1.25）；speed = 空速 m/s；maxG = 機型最大過載；
 *   qn = 動壓（海平面 450 kt 為 1）；highG = High-G 機動中
 */
export function wingVaporIntensity(p: { nG: number; alphaDeg: number; hum: number; speed: number; maxG: number; qn: number; highG: boolean; alt: number }) {
  const spK = Math.min(1, Math.max(0, (p.speed - 125) / 110));
  const ld = Math.min(1, Math.max(0, (p.nG - p.maxG * 0.42 * (1 - 0.25 * Math.min(1, Math.max(0, p.qn - 0.6)))) / (p.maxG * 0.45)));
  const aoa = Math.min(1, Math.max(0, (p.alphaDeg - 6) / 12));
  const dry = Math.min(0.5, Math.max(0, (p.alt - 6000) / 6000));      // 高空空氣乾
  const wet = Math.min(1.25, Math.max(0.6, p.hum - dry));
  const drive = Math.max(aoa, ld * 0.9) * (p.highG ? 1.3 : 1) + (p.highG ? 0.2 : 0);
  return spK * Math.min(1.3, drive) * Math.min(1.25, Math.max(0, (wet - 0.55) / 0.45));
}
