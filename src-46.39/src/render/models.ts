import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { regFx } from './fxOrder';
import MODEL_META from '../../assets/models/models.json';
import { gltfInstance, tintMaterial } from './GltfModels';
import { AircraftDefinition, Faction } from '../data/aircraft';
import { AircraftState } from '../flight/FlightPhysics';
import { DEG, clamp, lerp } from '../core/math';

/**
 * 程序化低多邊形機體模型（全部自製，不使用任何外部素材）。
 * 座標：機鼻 -Z、右 +X、上 +Y，原點約在機身中心，單位公尺。
 * 每個機種有自己的建模函式，以 modelAsset 對應（資料驅動）。
 */
type Pt = [number, number];
type MatKey = 'body' | 'dark' | 'accent' | 'canopy' | 'nozzle' | 'mark' | 'glow' | 'intake';
type V3 = [number, number, number];
interface Sec { z: number; w: number; h: number; y?: number; e?: number }

export interface AircraftModel {
  flameLen?: number;      // 後燃器火焰長度倍率（玩家 0.5）
  flameAlpha?: number;    // 尾焰不透明度倍率（玩家 0.75）
  group: THREE.Group;
  update(state: AircraftState | null, dt: number, time: number): void;
  setSweep?(t: number): void;
  /** 翼尖的位置標記（左、右）：掛在實際的翼尖上（F-14 掛在可動的主翼上，會跟著後掠），尾跡從這裡拉出 */
  wingtips?: THREE.Object3D[];
  /** 機翼上方凝結雲的噴發點（沿機翼前緣，從模型量出來） */
  vapor?: THREE.Object3D[];
  /** 第 41.28 版：尾翼（水平尾翼、垂直尾翼）與鴨翼上的凝結雲噴發點（每個舵面中央上方一點） */
  vapor2?: { o: THREE.Object3D; kind: string }[];
}

interface Paint { body: number; dark: number; accent: number; mark: number; canopy: number }

interface Movable { id: string; kind: 'elev' | 'canard' | 'ail' | 'rud'; side: number; key: MatKey; geom: THREE.BufferGeometry; pivot: number[]; axis: number[] }
export interface Surface { group: THREE.Group; axis: THREE.Vector3; kind: Movable['kind']; side: number }

class Builder {
  parts: Record<string, THREE.BufferGeometry[]> = {};
  movables: Movable[] = [];
  surfaces: Surface[] = [];
  private prep(g: THREE.BufferGeometry) { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); n.computeVertexNormals(); return n; }
  /**
   * 擠出翼面並把邊緣削成斜面：前後緣變薄，看起來像翼型而不是一片平板。
   * 回傳的幾何厚度方向為 z ∈ [0, t]，外形輪廓與原本相同。bevel = false 用於很窄的舵面。
   */
  private extrude(sh: THREE.Shape, t: number, bevel = true) {
    if (!bevel) return new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false });
    const bs = Math.min(0.45, Math.max(0.12, t * 1.9)), bt = t * 0.38;
    const g = new THREE.ExtrudeGeometry(sh, { depth: t - bt * 2, bevelEnabled: true, bevelThickness: bt, bevelSize: bs, bevelOffset: -bs, bevelSegments: 1 });
    g.translate(0, 0, bt);
    return g;
  }
  private plateGeom(pts: Pt[], y: number, t: number, bevel = true) {
    const sh = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
    const g = this.extrude(sh, t, bevel);
    g.rotateX(Math.PI / 2); g.translate(0, t / 2 + y, 0);
    return g;
  }
  /** 全動式水平尾翼／鴨翼：繞翼根中點的橫軸轉動 */
  stab(key: MatKey, pts: Pt[], y = 0, t = 0.14, kind: 'elev' | 'canard' = 'elev') {
    const zs = pts.map((p) => p[1]), zm = (Math.min(...zs) + Math.max(...zs)) / 2;
    for (const sign of [1, -1]) this.movables.push({ id: kind + sign, kind, side: sign, key, geom: this.prep(this.plateGeom(pts.map((p) => [p[0] * sign, p[1]] as Pt), y, t)), pivot: [pts[0][0] * sign, y, zm], axis: [1, 0, 0] });
    return this;
  }
  /** 副翼：前兩點為鉸鏈線（內、外），後兩點為後緣（外、內） */
  aileron(key: MatKey, pts: Pt[], y: number, t = 0.26) {
    for (const sign of [1, -1]) {
      let ax = (pts[1][0] - pts[0][0]) * sign, az = pts[1][1] - pts[0][1]; const l = Math.hypot(ax, az); ax /= l; az /= l;
      if (ax < 0) { ax = -ax; az = -az; }
      this.movables.push({ id: 'ail' + sign, kind: 'ail', side: sign, key, geom: this.prep(this.plateGeom(pts.map((p) => [p[0] * sign, p[1]] as Pt), y, t, false)), pivot: [pts[0][0] * sign, y, pts[0][1]], axis: [ax, 0, az] });
    }
    return this;
  }
  add(key: MatKey, g: THREE.BufferGeometry) {
    const n = g.index ? g.toNonIndexed() : g;
    n.deleteAttribute('uv');
    n.computeVertexNormals();
    (this.parts[key] = this.parts[key] || []).push(n);
    return this;
  }
  /** 水平翼面：planform 為 (x, z) 點列（z 向後為正）；mirror = 同時建立左側 */
  plate(key: MatKey, pts: Pt[], y = 0, t = 0.18, mirror = true, dihedralDeg = 0) {
    const mk = (sign: number) => {
      const sh = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0] * sign, p[1])));
      const g = this.extrude(sh, t);
      g.rotateX(Math.PI / 2);                  // shape y → 世界 z，厚度 → -y
      g.translate(0, t / 2, 0);
      if (dihedralDeg) {
        const x0 = pts[0][0] * sign;
        g.translate(-x0, 0, 0); g.rotateZ(dihedralDeg * DEG * sign); g.translate(x0, 0, 0);
      }
      g.translate(0, y, 0);
      this.add(key, g);
    };
    mk(1); if (mirror) mk(-1);
    return this;
  }
  /**
   * 垂直尾翼：(z, y) 點列（依序為 根部前緣、…、翼尖後緣、根部後緣），x 為根部位置，cant 為外傾角（度）；mirror = 左右各一。
   * rudder = true 時，垂直安定面固定不動，只有後段約三分之一的方向舵繞鉸鏈線偏轉；whole = true 則整片轉動（全動式垂尾，例如 Su-57）。
   */
  fin(key: MatKey, pts: Pt[], x: number, cantDeg = 0, t = 0.16, mirror = true, rudder = false, whole = false) {
    const y0 = Math.min(...pts.map((p) => p[1])), yMax = Math.max(...pts.map((p) => p[1]));
    const cs = Math.cos(cantDeg * DEG), sn = Math.sin(cantDeg * DEG);
    const mkGeom = (poly: Pt[], sign: number, th: number, bevel: boolean) => {
      const sh = new THREE.Shape(poly.map((p) => new THREE.Vector2(p[0], p[1] - y0)));
      const g = this.extrude(sh, th, bevel);
      g.rotateY(-Math.PI / 2);                 // shape x → 世界 z，厚度 → -x
      g.translate(th / 2, 0, 0);
      g.rotateZ(-cantDeg * DEG * sign);
      g.translate(x * sign, y0, 0);
      return g;
    };
    // 垂尾平面上的點 (z, y) → 世界座標
    const world = (p: Pt, sign: number) => [x * sign + (p[1] - y0) * sn * sign, y0 + (p[1] - y0) * cs, p[0]];
    const tall = yMax - y0 > 1.6;
    const mk = (sign: number) => {
      if (rudder && whole) {
        const first = this.movables.find((m) => m.id === 'rud' + sign);
        const zs = pts.map((p) => p[0]);
        this.movables.push({ id: 'rud' + sign, kind: 'rud', side: sign, key, geom: this.prep(mkGeom(pts, sign, t, tall)), pivot: first ? first.pivot : [x * sign, y0, (Math.min(...zs) + Math.max(...zs)) / 2], axis: [sn * sign, cs, 0] });
        return;
      }
      if (rudder && tall && pts.length >= 4) {
        const n = pts.length, rootF = pts[0], rootR = pts[n - 1], tipR = pts[n - 2], tipF = pts[n - 3];
        const on = (a: Pt, b2: Pt, f: number): Pt => [a[0] + (b2[0] - a[0]) * f, a[1] + (b2[1] - a[1]) * f];
        const lo = 0.1, hi = 0.84;                                       // 方向舵佔垂尾高度的範圍
        const teLo = on(rootR, tipR, lo), teHi = on(rootR, tipR, hi);     // 後緣上的兩點
        const hLo = on(on(rootF, tipF, lo), teLo, 0.66), hHi = on(on(rootF, tipF, hi), teHi, 0.64);      // 鉸鏈線（弦長約 2/3 處）
        // 固定的安定面：在後緣挖掉方向舵的位置
        this.add(key, mkGeom([...pts.slice(0, n - 1), teHi, hHi, hLo, teLo, rootR], sign, t, false));
        // 方向舵：稍微厚一點，偏轉時看得出是獨立的舵面
        const pv = world(hLo, sign), top = world(hHi, sign);
        const ax = [top[0] - pv[0], top[1] - pv[1], top[2] - pv[2]], al = Math.hypot(ax[0], ax[1], ax[2]);
        this.movables.push({ id: 'rud' + sign, kind: 'rud', side: sign, key: 'dark', geom: this.prep(mkGeom([hLo, hHi, teHi, teLo], sign, t * 1.15, false)), pivot: pv, axis: [ax[0] / al, ax[1] / al, ax[2] / al] });
        return;
      }
      this.add(key, mkGeom(pts, sign, t, tall));
    };
    mk(1); if (mirror && x !== 0) mk(-1);
    return this;
  }
  /**
   * 機身：沿 Z 軸的超橢圓截面放樣。e=2 橢圓、e<2 偏菱形（匿蹤稜線）、e>2 偏方。
   * 相鄰截面之間以曲線插入過渡截面、圓周至少 18 段，並使用平滑法線，機身看起來是圓順的曲面而不是多邊形柱。
   */
  loft(key: MatKey, secs0: Sec[], seg = 10, x = 0) {
    seg = Math.max(seg, 18);
    const N = secs0.length, SUB = 3, secs: Sec[] = [];
    const cr = (p0: number, p1: number, p2: number, p3: number, t: number) => 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
    const lim = (v: number, p: number, q: number) => Math.min(Math.max(v, Math.min(p, q)), Math.max(p, q));      // 不超出兩端的值，避免曲線外凸
    for (let i = 0; i < N - 1; i++) {
      const a = secs0[Math.max(0, i - 1)], b = secs0[i], c = secs0[i + 1], d = secs0[Math.min(N - 1, i + 2)];
      secs.push(b);
      for (let k = 1; k < SUB; k++) {
        const t = k / SUB;
        secs.push({ z: b.z + (c.z - b.z) * t, w: lim(cr(a.w, b.w, c.w, d.w, t), b.w, c.w), h: lim(cr(a.h, b.h, c.h, d.h, t), b.h, c.h),
          y: lim(cr(a.y || 0, b.y || 0, c.y || 0, d.y || 0, t), b.y || 0, c.y || 0), e: (b.e || 2) + ((c.e || 2) - (b.e || 2)) * t });
      }
    }
    secs.push(secs0[N - 1]);
    const ring = (sc: Sec) => {
      const out: number[][] = [];
      const e = sc.e || 2;
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const c = Math.cos(a), sn = Math.sin(a);
        const px = Math.sign(c) * Math.pow(Math.abs(c), 2 / e) * sc.w;
        const py = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / e) * sc.h;
        out.push([x + px, (sc.y || 0) + py, sc.z]);
      }
      return out;
    };
    const rings = secs.map(ring);
    // 側面：共用頂點 → 平滑法線
    const vp: number[] = [], idx: number[] = [];
    for (const R of rings) for (const v of R) vp.push(v[0], v[1], v[2]);
    for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < seg; i++) {
      const j2 = (i + 1) % seg, A = r * seg, B = (r + 1) * seg;
      idx.push(A + i, A + j2, B + i, A + j2, B + j2, B + i);
    }
    const side = new THREE.BufferGeometry();
    side.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3)); side.setIndex(idx); side.computeVertexNormals();
    const sn2 = side.toNonIndexed();
    const pos: number[] = Array.from(sn2.getAttribute('position').array as Float32Array), nor: number[] = Array.from(sn2.getAttribute('normal').array as Float32Array);
    side.dispose(); sn2.dispose();
    // 前後端面：獨立頂點、平面法線
    const cap = (R: number[][], sc: Sec, flip: boolean) => {
      const c = [x, sc.y || 0, sc.z], nz = flip ? 1 : -1;
      for (let i = 0; i < seg; i++) {
        const j2 = (i + 1) % seg;
        const t3 = flip ? [c, R[i], R[j2]] : [c, R[j2], R[i]];
        for (const v of t3) { pos.push(v[0], v[1], v[2]); nor.push(0, 0, nz); }
      }
    };
    cap(rings[0], secs[0], false); cap(rings[rings.length - 1], secs[secs.length - 1], true);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    (this.parts[key] = this.parts[key] || []).push(g);      // 已有平滑法線，不經過 add()（那會重算成平面法線）
    return this;
  }
  /**
   * 任意截面的管狀曲面：rings 是一連串頂點數相同的環（世界座標）。三角形的朝向依環的中心自動判斷
   * （outward = 法線朝外，從外面看得到；false = 朝內，用於進氣道內壁）。capEnd = 在最後一環封一個面。
   */
  tube(key: MatKey, rings: V3[][], outward = true, capEnd = false) {
    const pos: number[] = [];
    const cen = rings.map((r) => r.reduce((a, v) => [a[0] + v[0] / r.length, a[1] + v[1] / r.length, a[2] + v[2] / r.length] as V3, [0, 0, 0] as V3));
    const tri = (a: V3, b: V3, c: V3, ref: V3, out: boolean) => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const mx = (a[0] + b[0] + c[0]) / 3 - ref[0], my = (a[1] + b[1] + c[1]) / 3 - ref[1], mz = (a[2] + b[2] + c[2]) / 3 - ref[2];
      const d = nx * mx + ny * my + nz * mz;
      if ((d >= 0) === out) pos.push(...a, ...b, ...c); else pos.push(...a, ...c, ...b);
    };
    for (let r = 0; r < rings.length - 1; r++) {
      const A = rings[r], B = rings[r + 1], n = A.length;
      const ref: V3 = [(cen[r][0] + cen[r + 1][0]) / 2, (cen[r][1] + cen[r + 1][1]) / 2, (cen[r][2] + cen[r + 1][2]) / 2];
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; tri(A[i], A[j], B[i], ref, outward); tri(A[j], B[j], B[i], ref, outward); }
    }
    if (capEnd) {
      const R = rings[rings.length - 1], c = cen[cen.length - 1], prev = cen[cen.length - 2] || c;
      const ref: V3 = [2 * prev[0] - c[0] * 1, 2 * prev[1] - c[1], 2 * prev[2] - c[2]];     // 從內側往外看
      for (let i = 0; i < R.length; i++) tri(c, R[i], R[(i + 1) % R.length], prev, true);
      void ref;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return this.add(key, g);
  }
  /**
   * 進氣道（左右對稱）：唇口截面 poly（相對於中心 cx, cy 的 [x, y]，x 向外為正），rake(x, y) 給唇口每一點的前後偏移（斜切），
   * 往後 len 公尺收進機身（endScale、endShift 為末端截面的縮放與位移）。產生外殼、唇口厚度、內壁與深處的暗色底，看得出是一個開口。
   */
  inlet(key: MatKey, o: { cx: number; cy: number; z0: number; poly: [number, number][]; rake?: (x: number, y: number) => number; len: number; endScale?: [number, number]; endShift?: [number, number]; lip?: number; depth?: number }) {
    const rake = o.rake || (() => 0), es = o.endScale || [1, 1], ed = o.endShift || [0, 0], lip = o.lip ?? 0.06, depth = o.depth ?? 0.9;
    const pc = o.poly.reduce((a, v) => [a[0] + v[0] / o.poly.length, a[1] + v[1] / o.poly.length], [0, 0]);
    for (const sg of [1, -1]) {
      const P = (x: number, y: number, z: number): V3 => [sg * (o.cx + x), o.cy + y, z];
      const front = o.poly.map(([x, y]) => P(x, y, o.z0 + rake(x, y)));
      const mid = o.poly.map(([x, y]) => P(x * (1 + (es[0] - 1) * 0.35) + ed[0] * 0.35, y * (1 + (es[1] - 1) * 0.35) + ed[1] * 0.35, o.z0 + rake(x, y) * 0.5 + o.len * 0.35));
      const back = o.poly.map(([x, y]) => P(x * es[0] + ed[0], y * es[1] + ed[1], o.z0 + o.len));
      this.tube(key, [front, mid, back]);
      // 內壁：唇口往內縮一圈，再往深處延伸，最後是暗色的底
      const shrink = (x: number, y: number, f: number): [number, number] => [pc[0] + (x - pc[0]) * f, pc[1] + (y - pc[1]) * f];
      const size = Math.max(...o.poly.map(([x, y]) => Math.hypot(x - pc[0], y - pc[1])));
      const f1 = Math.max(0.5, 1 - lip / size);
      const in1 = o.poly.map(([x, y]) => { const q = shrink(x, y, f1); return P(q[0], q[1], o.z0 + rake(x, y) + 0.03); });
      const in2 = o.poly.map(([x, y]) => { const q = shrink(x, y, f1 * 0.92); return P(q[0], q[1], o.z0 + rake(x, y) * 0.3 + depth); });
      this.tube(key, [front, in1], true);                 // 唇口厚度
      this.tube('intake', [in1, in2], false, true);        // 內壁與深處
    }
    return this;
  }
  loft2(key: MatKey, secs: Sec[], x: number, seg = 10) { this.loft(key, secs, seg, x); this.loft(key, secs, seg, -x); return this; }
  box(key: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, mirror = false) {
    const mk = (sx: number) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x * sx, y, z); this.add(key, g); };
    mk(1); if (mirror) mk(-1);
    return this;
  }
  /** 噴嘴：外層 16 片收斂的調節片、內襯、機身接合環，以及內部會隨推力發亮的燃燒室 */
  nozzle(x: number, y: number, z: number, r: number, len = 1.1) {
    const z0 = z - len / 2 + 0.25;
    const outer = new THREE.CylinderGeometry(r * 0.78, r * 1.02, len, 16, 1, true); outer.rotateX(Math.PI / 2); outer.translate(x, y, z0); this.add('nozzle', outer);
    const inner = new THREE.CylinderGeometry(r * 0.7, r * 0.9, len * 0.96, 16, 1, true); inner.rotateX(Math.PI / 2); inner.translate(x, y, z0); this.add('nozzle', inner);
    const lip = new THREE.TorusGeometry(r * 1.03, r * 0.06, 6, 16); lip.translate(x, y, z0 - len / 2); this.add('dark', lip);
    // 調節片之間的縫（深色細條），讓噴嘴看得出是一片一片的
    for (let i = 0; i < 16; i++) {
      const a = ((i + 0.5) / 16) * Math.PI * 2, g = new THREE.BoxGeometry(r * 0.05, r * 0.035, len * 0.92);
      g.translate(0, r * 0.915, 0); g.rotateX(-Math.atan2(r * 0.24, len)); g.rotateZ(a); g.translate(x, y, z0); this.add('dark', g);
    }
    const disc = new THREE.CircleGeometry(r * 0.86, 16); disc.rotateY(Math.PI); disc.translate(x, y, z0 - len * 0.42); this.add('glow', disc);       // 燃燒室（朝後）
    return this;
  }
  glowMat: THREE.MeshBasicMaterial | null = null;
  build(paint: Paint): THREE.Group {
    const group = new THREE.Group();
    const mats: Record<string, THREE.Material> = {
      body: new THREE.MeshPhongMaterial({ color: paint.body, flatShading: false, shininess: 42, specular: 0x30343a }),
      dark: new THREE.MeshPhongMaterial({ color: paint.dark, flatShading: false, shininess: 30, specular: 0x22262a }),
      accent: new THREE.MeshPhongMaterial({ color: paint.accent, flatShading: false, shininess: 30, specular: 0x22262a }),
      mark: new THREE.MeshPhongMaterial({ color: paint.mark, flatShading: false, shininess: 10, emissive: paint.mark, emissiveIntensity: 0.25 }),
      canopy: new THREE.MeshPhongMaterial({ color: paint.canopy, flatShading: false, shininess: 160, specular: 0xffffff, transparent: true, opacity: 0.82 }),
      nozzle: new THREE.MeshPhongMaterial({ color: 0x2a2d33, flatShading: false, shininess: 70, specular: 0x777777, side: THREE.DoubleSide }),
      glow: (this.glowMat = new THREE.MeshBasicMaterial({ color: 0x40160a, side: THREE.DoubleSide })),
      intake: new THREE.MeshPhongMaterial({ color: 0x15181c, shininess: 8, side: THREE.DoubleSide }),
    };
    const pt = panelTexture();
    for (const k of ['body', 'dark', 'accent']) (mats[k] as THREE.MeshPhongMaterial).map = pt;      // 蒙皮分割線與使用痕跡
    for (const k of Object.keys(this.parts)) group.add(new THREE.Mesh(mergeGeoms(this.parts[k]), mats[k]));
    const byId: Record<string, Surface> = {};
    for (const m of this.movables) {
      let sf = byId[m.id];
      if (!sf) {
        const g = new THREE.Group(); g.position.set(m.pivot[0], m.pivot[1], m.pivot[2]); group.add(g);
        sf = byId[m.id] = { group: g, axis: new THREE.Vector3(m.axis[0], m.axis[1], m.axis[2]).normalize(), kind: m.kind, side: m.side };
        this.surfaces.push(sf);
      }
      m.geom.translate(-sf.group.position.x, -sf.group.position.y, -sf.group.position.z);
      sf.group.add(new THREE.Mesh(mergeGeoms([m.geom]), mats[m.key]));
    }
    return group;
  }
  buildMesh(key: MatKey, color: number) {
    const m = new THREE.Mesh(mergeGeoms(this.parts[key]), new THREE.MeshPhongMaterial({ color, flatShading: false, shininess: 42, specular: 0x30343a }));
    return m;
  }
}

function mergeGeoms(list: THREE.BufferGeometry[]) {
  let n = 0;
  for (const g of list) n += g.getAttribute('position').count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.getAttribute('position').array as Float32Array, o);
    nor.set(g.getAttribute('normal').array as Float32Array, o);
    o += g.getAttribute('position').count * 3;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  // 貼圖座標：由上往下的平面投影（機體在 ±13 公尺內）
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { uv[i * 2] = pos[i * 3] / 26 + 0.5; uv[i * 2 + 1] = pos[i * 3 + 2] / 26 + 0.5; }
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}

let _panelTex: THREE.Texture | null = null;
/** 蒙皮貼圖（所有機體共用）：左右對稱的分割線、維修口蓋、鉚釘列與輕微的使用痕跡。與塗裝顏色相乘 */
function panelTexture(): THREE.Texture {
  if (_panelTex) return _panelTex;
  const S = 1024, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d')!;
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, S, S);
  let seed = 20261115; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  // 使用痕跡：大片的淡色明暗變化
  for (let i = 0; i < 260; i++) { const r = 14 + rnd() * 60, px = rnd() * S, py = rnd() * S; const g = x.createRadialGradient(px, py, 0, px, py, r); const d = rnd() < 0.6; g.addColorStop(0, d ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.05)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2); }
  const sym = (fn: (m: number) => void) => { fn(1); fn(-1); };      // 左右對稱
  x.strokeStyle = 'rgba(10,14,20,0.42)'; x.lineWidth = 1.3;
  // 橫向分割線（機身框、翼面的展向接縫）
  for (let v = 60; v < S - 40; v += 26 + rnd() * 46) { const a = rnd() * 0.5 * S * 0.5, b = a + (0.08 + rnd() * 0.42) * S; sym((m) => { x.beginPath(); x.moveTo(S / 2 + m * a, v); x.lineTo(S / 2 + m * b, v + (rnd() - 0.5) * 3); x.stroke(); }); }
  // 縱向分割線（翼肋、機身桁條）
  for (let u = 14; u < S / 2; u += 18 + rnd() * 34) { const a = 80 + rnd() * 500, b = a + 60 + rnd() * 380; sym((m) => { x.beginPath(); x.moveTo(S / 2 + m * u, a); x.lineTo(S / 2 + m * u, b); x.stroke(); }); }
  // 維修口蓋與鉚釘列
  for (let i = 0; i < 70; i++) { const u = 10 + rnd() * (S / 2 - 40), v = 80 + rnd() * (S - 160), w = 10 + rnd() * 26, h = 8 + rnd() * 22; sym((m) => { x.strokeRect(S / 2 + m * u - (m < 0 ? w : 0), v, w, h); }); }
  x.fillStyle = 'rgba(10,14,20,0.35)';
  for (let i = 0; i < 46; i++) { const u = 8 + rnd() * (S / 2 - 20), v0 = 80 + rnd() * (S - 300), len = 60 + rnd() * 200; sym((m) => { for (let q = 0; q < len; q += 7) x.fillRect(S / 2 + m * u, v0 + q, 1.6, 1.6); }); }
  // 機背中線與引擎區較深的髒污
  const g2 = x.createLinearGradient(S / 2 - 46, 0, S / 2 + 46, 0); g2.addColorStop(0, 'rgba(0,0,0,0)'); g2.addColorStop(0.5, 'rgba(0,0,0,0.10)'); g2.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g2; x.fillRect(S / 2 - 46, S * 0.55, 92, S * 0.4);
  const t = new THREE.CanvasTexture(c); t.anisotropy = 4; t.needsUpdate = true;
  return (_panelTex = t);
}

/** 後燃器火焰的單位外形：噴口處略為膨脹、往後逐漸收細的柔和焰體（沿 +Z，長度 1、底部半徑 0.5） */
let _plumeGeo: THREE.BufferGeometry | null = null;
function plumeGeometry(): THREE.BufferGeometry {
  if (_plumeGeo) return _plumeGeo;
  const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 20, 18, true);
  g.rotateX(Math.PI / 2); g.translate(0, 0, 0.5);         // z ∈ [0, 1]，0 = 噴口
  const p = g.getAttribute('position'), uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) {
    const t = p.getZ(i), r = Math.pow(1 - t, 0.72) * (1 + 0.2 * Math.sin(Math.min(1, t * 4.5) * Math.PI)) + 0.02;
    p.setX(i, p.getX(i) * 2 * 0.5 * r); p.setY(i, p.getY(i) * 2 * 0.5 * r);
    uv.setY(i, t);
  }
  g.computeVertexNormals();
  return (_plumeGeo = g);
}
/**
 * F-22 二維向量噴嘴的焰體（第 41.9 版）：噴口處是扁平的圓角矩形（寬 1、高約 0.36），往後逐漸變成橢圓、再變圓，
 * 和圓形噴嘴的焰體不同，不是把圓錐壓扁（壓扁的圓錐側面幾乎看不見、正面又像一片紙）。沿 +Z，長度 1。
 */
let _plumeFlatGeo: THREE.BufferGeometry | null = null;
function plumeGeometryFlat(): THREE.BufferGeometry {
  if (_plumeFlatGeo) return _plumeFlatGeo;
  const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 32, 24, true);
  g.rotateX(Math.PI / 2); g.translate(0, 0, 0.5);
  const p = g.getAttribute('position'), uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) {
    const t = p.getZ(i), x0 = p.getX(i), y0 = p.getY(i), th = Math.atan2(y0, x0);
    const m = Math.min(1, t / 0.45), sm = m * m * (3 - 2 * m);
    const n = 6 - 4 * sm;                                        // 超橢圓指數：6 = 圓角矩形 → 2 = 圓／橢圓
    const ax = 0.5 * (1 - 0.18 * sm), ay = 0.5 * (0.36 + 0.42 * sm);      // 半寬、半高：扁 → 漸圓
    const c = Math.cos(th), sn = Math.sin(th);
    const ex = Math.sign(c) * Math.pow(Math.abs(c), 2 / n), ey = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / n);
    const r = Math.pow(1 - t, 0.62) * (1 + 0.16 * Math.sin(Math.min(1, t * 5) * Math.PI)) + 0.02;
    p.setX(i, ex * ax * 2 * r); p.setY(i, ey * ay * 2 * r);
    uv.setY(i, t);
  }
  g.computeVertexNormals();
  return (_plumeFlatGeo = g);
}
/**
 * 後燃器火焰材質（加色混合）。三層焰體由外而內疊加：
 * 沿長度有一節一節的激波鑽石（馬赫盤）、噴口白熱、往後轉橘再轉淡紫並淡出；邊緣依視角柔化，看起來是一團發光的氣體而不是實心錐體。
 */
function plumeMaterial(layer: number) {
  return new THREE.ShaderMaterial({
    uniforms: { uAb: { value: 0 }, uTime: { value: 0 }, uAlpha: { value: 1 }, uLayer: { value: layer }, uDia: { value: 6 }, uDiaGain: { value: 1.1 }, uHeat: { value: 0 }, uWarm: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying float vFace; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vec3 ax = normalize((modelViewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz); vFace = abs(dot(ax, vV)); gl_Position = projectionMatrix * mv; }',
    fragmentShader: `uniform float uAb; uniform float uTime; uniform float uAlpha; uniform float uLayer; uniform float uDia; uniform float uDiaGain; uniform float uHeat; uniform float uWarm; varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying float vFace;
      void main(){
        float t = vUv.y;
        float rim = abs(dot(normalize(vN), normalize(vV)));                 // 正對視線處較亮、輪廓邊緣淡出
        float body = pow(1.0 - t, 1.5);
        float dia = pow(abs(sin(t * uDia * 3.14159)), 2.5) * (1.0 - t);     // 激波鑽石：靠近噴口最明顯
        float shock = mix(1.0, 0.45 + uDiaGain * dia, uAb);
        float flick = 0.88 + 0.12 * sin(uTime * 61.0 + t * 23.0 + uLayer * 2.0);
        vec3 hot = vec3(1.0, 0.95, 0.86), mid = vec3(1.0, 0.56, 0.2), cool = vec3(0.72, 0.3, 0.55);
        vec3 abCol = mix(mix(hot, mid, smoothstep(0.02, 0.4, t)), cool, smoothstep(0.4, 1.0, t));
        abCol = mix(abCol, vec3(0.75, 0.86, 1.0), uLayer * 0.55 * (1.0 - t));      // 內層核心偏藍白
        abCol = mix(abCol, mix(vec3(1.0, 0.78, 0.42), vec3(1.0, 0.42, 0.12), smoothstep(0.05, 0.7, t)) * (0.75 + 0.25 * uLayer), uWarm * (1.0 - uLayer * 0.6));      // uWarm：外層偏橘黃（F-22），只有內層核心白熱
        vec3 dry = mix(vec3(0.42, 0.6, 1.0), vec3(1.0, 0.45, 0.2), uHeat * (1.0 - smoothstep(0.0, 0.25, t)));      // 沒開後燃器：淡淡的藍色熱氣（uHeat：噴口一小段暗橘色的熱）
        vec3 col = mix(dry, abCol, uAb);
        float a = body * shock * flick * mix(0.45, 1.0, pow(rim, 1.25)) * uAlpha * mix(0.3, 1.0, uAb) * (1.0 - 0.35 * uWarm);
        a *= mix(1.0, 0.3 + 0.5 * uLayer, smoothstep(0.55, 0.95, vFace));      // 順著焰體的軸看（正後方、正前方）：外層淡掉，只留核心，不會變成一團半透明的殼
        gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));       // 加色混合：顏色 × 透明度 疊加到畫面上
      }`,
  });
}

const PAINTS: Record<string, Paint> = {
  fa18e:  { body: 0x9aa4ae, dark: 0x6e7781, accent: 0x7d8792, mark: 0x7fd6ff, canopy: 0x2b3e55 },
  fa18f:  { body: 0x939ea9, dark: 0x67717c, accent: 0x77818c, mark: 0x7fd6ff, canopy: 0x2b3e55 },
  f22a:   { body: 0x848d96, dark: 0x5f6870, accent: 0x70797f, mark: 0x7fd6ff, canopy: 0x7a5a22 },
  f35c:   { body: 0x767f88, dark: 0x565e66, accent: 0x666e76, mark: 0x7fd6ff, canopy: 0x5a4a2a },
  f14a:   { body: 0xa6aeb6, dark: 0x4a525b, accent: 0x8a939c, mark: 0x7fd6ff, canopy: 0x2b3e55 },
  su30sm: { body: 0x7890a8, dark: 0x4c6078, accent: 0x9fb2c4, mark: 0xff5a48, canopy: 0x24384a },
  su35:   { body: 0x5f7896, dark: 0x3c4f69, accent: 0x8298b0, mark: 0xff5a48, canopy: 0x24384a },
  su47:   { body: 0x2f333c, dark: 0x1c1f25, accent: 0x444a56, mark: 0xff5a48, canopy: 0x3a2a18 },
  su57:   { body: 0x4b5d76, dark: 0x2f3d52, accent: 0x6a7d95, mark: 0xff5a48, canopy: 0x6a4e22 },
};

/** 特別塗裝：可套用到任何機體 */
const SPECIAL_PAINTS: Record<string, Paint> = {
  red:   { body: 0xb21f2a, dark: 0x4f0d14, accent: 0xe6e7ea, mark: 0xffffff, canopy: 0x2e2226 },
  black: { body: 0x15161a, dark: 0x09090c, accent: 0x7c1017, mark: 0xff2626, canopy: 0x3a1414 },
};

// ------------------------------------------------------------------ 各機種建模
function hornet(b: Builder, twoSeat: boolean) {
  b.loft('body', [
    { z: -9.1, w: 0.06, h: 0.06, y: 0 }, { z: -8.0, w: 0.36, h: 0.38, y: 0 }, { z: -6.0, w: 0.66, h: 0.75, y: 0.1 },
    { z: -4.0, w: 0.86, h: 0.92, y: 0.15 }, { z: -1.5, w: 1.0, h: 0.92, y: 0.1 }, { z: 1.0, w: 1.3, h: 0.82, y: 0 },
    { z: 5.0, w: 1.28, h: 0.72, y: 0 }, { z: 8.2, w: 1.15, h: 0.58, y: 0 }, { z: 9.0, w: 1.0, h: 0.5, y: 0 },
  ]);
  b.loft('dark', [{ z: -9.15, w: 0.05, h: 0.05 }, { z: -8.0, w: 0.37, h: 0.39 }, { z: -7.2, w: 0.48, h: 0.5, y: 0.02 }], 10);   // 雷達罩
  // 進氣道：位於邊條下方的斜切梯形開口（Super Hornet 的 caret 進氣口），唇口上緣在前、外側往後斜
  b.inlet('body', { cx: 1.22, cy: -0.36, z0: -1.9, len: 3.6, endScale: [0.85, 0.9], endShift: [-0.18, 0.02],
    poly: [[-0.3, 0.38], [0.24, 0.38], [0.36, -0.1], [0.22, -0.46], [-0.3, -0.46]], rake: (x, y) => -0.45 * y + 0.35 * x });
  b.plate('body', [[0.55, -5.6], [1.95, -1.1], [1.95, 0.6], [0.55, 0.6]], 0.22, 0.14);   // LERX
  b.plate('body', [[1.3, -1.2], [6.7, 2.3], [6.7, 3.9], [1.3, 4.3]], 0.22, 0.22);        // 主翼
  b.box('dark', 0.16, 0.16, 2.9, 6.78, 0.22, 3.1, true);                                 // 翼尖飛彈
  b.stab('body', [[1.15, 6.5], [4.4, 8.7], [4.4, 9.9], [1.15, 9.3]], 0.0, 0.14);         // 水平尾翼（全動）
  b.aileron('dark', [[3.8, 3.5], [6.6, 3.32], [6.6, 3.93], [3.8, 4.14]], 0.22);          // 副翼
  b.fin('body', [[4.0, 0.55], [6.3, 3.9], [7.5, 3.9], [7.9, 0.55]], 1.0, 20, 0.16, true, true);     // 外傾雙垂尾
  b.fin('mark', [[6.3, 3.9], [7.5, 3.9], [7.42, 3.3], [5.95, 3.3]], 1.0 + Math.sin(20 * DEG) * 3.3, 20, 0.2, true, true);
  const cz = twoSeat ? -2.3 : -3.5;
  b.loft('canopy', [{ z: -6.4, w: 0.1, h: 0.1, y: 0.75 }, { z: -5.6, w: 0.46, h: 0.5, y: 0.92 }, { z: (cz - 5.6) / 2, w: 0.5, h: 0.56, y: 1.0 }, { z: cz + 0.5, w: 0.46, h: 0.46, y: 0.95 }, { z: cz, w: 0.12, h: 0.12, y: 0.8 }], 8);
  if (twoSeat) b.box('dark', 0.9, 0.08, 0.14, 0, 1.5, -4.3);                              // 前後座之間的座艙弓架
  b.nozzle(-0.62, 0, 9.0, 0.5); b.nozzle(0.62, 0, 9.0, 0.5);
}

function raptor(b: Builder) {
  // 機身：菱形截面（匿蹤稜線），前段窄、中段寬扁，後段是兩具引擎艙夾著的扁平尾部
  b.loft('body', [
    { z: -9.4, w: 0.06, h: 0.05, e: 1.3 }, { z: -8.0, w: 0.56, h: 0.36, e: 1.3 }, { z: -6.0, w: 0.98, h: 0.66, y: 0.08, e: 1.35 },
    { z: -3.5, w: 1.5, h: 0.8, y: 0.12, e: 1.45 }, { z: 0, w: 2.05, h: 0.72, y: 0.08, e: 1.55 }, { z: 4, w: 2.15, h: 0.6, e: 1.7 },
    { z: 7.4, w: 1.9, h: 0.42, y: 0.02, e: 1.9 }, { z: 8.6, w: 1.5, h: 0.3, y: 0.05, e: 2.2 },
  ], 14);
  // 兩具引擎艙：在背部隆起，一路延伸到二維噴嘴
  b.loft2('body', [{ z: -1.0, w: 0.3, h: 0.12, y: 0.62 }, { z: 1.5, w: 0.55, h: 0.3, y: 0.58, e: 2.3 }, { z: 5.0, w: 0.6, h: 0.36, y: 0.48, e: 2.4 },
    { z: 7.8, w: 0.58, h: 0.36, y: 0.28, e: 2.8 }, { z: 8.6, w: 0.56, h: 0.34, y: 0.16, e: 3 }], 0.82, 16);
  b.loft2('body', [{ z: 0.0, w: 0.5, h: 0.1, y: -0.62 }, { z: 3.5, w: 0.62, h: 0.24, y: -0.6, e: 2.6 }, { z: 7.6, w: 0.58, h: 0.3, y: -0.3, e: 3 }, { z: 8.6, w: 0.56, h: 0.3, y: 0.0, e: 3 }], 0.82, 14);      // 腹部的引擎艙
  // 尾撐：水平尾翼裝在伸出噴嘴之後的尾撐上
  b.loft2('body', [{ z: 3.0, w: 0.08, h: 0.1, y: 0.05 }, { z: 6.0, w: 0.3, h: 0.16, y: 0.05, e: 2.4 }, { z: 9.6, w: 0.26, h: 0.14, y: 0.04, e: 2.4 }, { z: 10.6, w: 0.08, h: 0.06, y: 0.04 }], 2.0, 10);
  // 進氣口：座艙兩側斜切的菱形（caret）開口，唇口往外、往下都向後掠
  b.inlet('body', { cx: 1.48, cy: -0.08, z0: -4.0, len: 3.8, endScale: [0.8, 0.85], endShift: [-0.3, 0.05],
    poly: [[-0.34, 0.4], [0.34, 0.26], [0.28, -0.44], [-0.34, -0.44]], rake: (x, y) => 0.95 * (x + 0.34) + 0.45 * (0.4 - y) });
  b.plate('body', [[2.0, -2.8], [6.7, 3.9], [6.7, 5.3], [2.0, 6.9]], 0.15, 0.2);          // 菱形主翼
  b.stab('body', [[1.95, 6.4], [4.6, 9.0], [4.6, 10.3], [3.0, 10.7], [1.95, 9.7]], 0.05, 0.14);
  b.aileron('dark', [[3.6, 5.72], [6.5, 4.74], [6.5, 5.39], [3.6, 6.37]], 0.15);
  b.fin('body', [[3.4, 0.45], [6.4, 3.7], [8.0, 3.7], [8.7, 0.45]], 2.0, 28, 0.16, true, true);
  b.fin('mark', [[6.4, 3.7], [8.0, 3.7], [8.12, 3.15], [5.9, 3.15]], 2.0 + Math.sin(28 * DEG) * 3.2, 28, 0.2, true, true);
  // 座艙罩：無框、修長、貼著機背，只比機背高出一點
  b.loft('canopy', [{ z: -7.4, w: 0.06, h: 0.04, y: 0.66, e: 2.2 }, { z: -6.6, w: 0.36, h: 0.2, y: 0.74, e: 2.2 }, { z: -5.4, w: 0.48, h: 0.32, y: 0.84, e: 2.2 },
    { z: -4.0, w: 0.46, h: 0.3, y: 0.9, e: 2.2 }, { z: -2.8, w: 0.32, h: 0.18, y: 0.92, e: 2.2 }, { z: -2.0, w: 0.06, h: 0.04, y: 0.9 }], 16);
  // 二維推力向量噴嘴：扁平的矩形，上下兩片調節片往後收斂
  for (const sx of [1, -1]) {
    const R = (w: number, h: number, z: number, y = 0.12): V3[] => [[sx * 0.82 - w, y + h, z], [sx * 0.82 + w, y + h, z], [sx * 0.82 + w, y - h, z], [sx * 0.82 - w, y - h, z]];
    b.tube('nozzle', [R(0.56, 0.32, 8.3), R(0.54, 0.3, 8.9), R(0.5, 0.16, 9.7)]);
    b.tube('intake', [R(0.47, 0.13, 9.68), R(0.46, 0.12, 9.1)], false, true);
    const gl = new THREE.PlaneGeometry(0.9, 0.22); gl.translate(sx * 0.82, 0.12, 9.15); b.add('glow', gl);
  }
}

function lightning(b: Builder) {
  b.loft('body', [
    { z: -7.8, w: 0.06, h: 0.05, e: 1.4 }, { z: -6.6, w: 0.5, h: 0.44, e: 1.4 }, { z: -4.8, w: 0.95, h: 0.85, y: 0.15, e: 1.5 },
    { z: -2.5, w: 1.6, h: 1.02, y: 0.15, e: 1.6 }, { z: 1, w: 1.9, h: 1.0, y: 0.1, e: 1.7 }, { z: 5, w: 1.55, h: 0.8, y: 0.05, e: 1.9 },
    { z: 7.0, w: 0.85, h: 0.66, y: 0.05 }, { z: 7.6, w: 0.7, h: 0.6, y: 0.05 },
  ], 12);
  // DSI 進氣口：沒有隔道，機身側面的鼓包把氣流導開；唇口是後掠的梯形
  b.inlet('body', { cx: 1.42, cy: 0.12, z0: -3.4, len: 3.2, endScale: [0.8, 0.85], endShift: [-0.25, 0],
    poly: [[-0.3, 0.42], [0.28, 0.3], [0.3, -0.36], [-0.2, -0.42], [-0.34, 0.02]], rake: (x, y) => 0.9 * (x + 0.3) + 0.3 * (0.42 - y) });
  b.loft2('body', [{ z: -4.6, w: 0.05, h: 0.1, y: 0.1 }, { z: -3.9, w: 0.2, h: 0.34, y: 0.12 }, { z: -3.0, w: 0.12, h: 0.3, y: 0.12 }], 1.08, 10);     // DSI 鼓包
  b.plate('body', [[1.8, -1.7], [6.5, 2.6], [6.5, 3.9], [1.8, 4.7]], 0.25, 0.22);          // C 型的大主翼
  b.stab('body', [[1.5, 4.5], [4.3, 7.0], [4.3, 8.2], [1.5, 7.9]], 0.1, 0.15);             // 大型水平尾翼（全動）
  b.aileron('dark', [[3.4, 3.82], [6.3, 3.36], [6.3, 3.95], [3.4, 4.45]], 0.25);
  b.fin('body', [[2.6, 0.55], [5.0, 3.35], [6.3, 3.35], [6.8, 0.55]], 1.5, 22, 0.16, true, true);
  b.fin('mark', [[5.0, 3.35], [6.3, 3.35], [6.4, 2.85], [4.6, 2.85]], 1.5 + Math.sin(22 * DEG) * 2.85, 22, 0.2, true, true);
  b.loft('canopy', [{ z: -5.9, w: 0.1, h: 0.1, y: 0.75 }, { z: -5.2, w: 0.5, h: 0.5, y: 0.95 }, { z: -4.2, w: 0.55, h: 0.56, y: 1.05 }, { z: -3.2, w: 0.5, h: 0.42, y: 1.0 }, { z: -2.7, w: 0.3, h: 0.2, y: 0.95 }], 8);
  b.nozzle(0, 0.05, 7.7, 0.68, 1.3);
}

function tomcat(b: Builder) {
  b.loft('body', [
    { z: -9.5, w: 0.06, h: 0.06, y: 0.3 }, { z: -8.0, w: 0.46, h: 0.46, y: 0.3 }, { z: -5.5, w: 0.8, h: 0.85, y: 0.4 },
    { z: -2.0, w: 0.9, h: 0.92, y: 0.4 }, { z: 0.5, w: 0.9, h: 0.62, y: 0.3 }, { z: 3.5, w: 0.7, h: 0.4, y: 0.25 },
  ]);
  b.loft('dark', [{ z: -9.55, w: 0.05, h: 0.05, y: 0.3 }, { z: -8.0, w: 0.47, h: 0.47, y: 0.3 }, { z: -7.2, w: 0.56, h: 0.58, y: 0.32 }], 10);
  // 扁平中央機身（pancake）與固定翼套：翼套前緣約 68 度後掠，主翼全後掠時與它連成一直線
  b.plate('body', [[0, -6.8], [0.9, -6.8], [1.6, -4.6], [3.4, 0.0], [3.45, 2.6], [2.3, 4.6], [2.25, 9.4], [0, 9.4]], 0.05, 0.5);
  // 左右分離的引擎艙
  b.loft2('body', [{ z: -1.7, w: 0.62, h: 0.7, y: -0.22, e: 3.2 }, { z: 0.5, w: 0.74, h: 0.8, y: -0.25, e: 3.2 }, { z: 6, w: 0.74, h: 0.76, y: -0.2, e: 2.6 }, { z: 9.0, w: 0.64, h: 0.64, y: -0.1 }], 1.45, 14);
  // 進氣口：與機身之間留有隔道的矩形開口，上唇大幅往前斜切
  b.inlet('body', { cx: 1.5, cy: -0.22, z0: -3.6, len: 1.9, endScale: [1.15, 1.12], endShift: [-0.05, 0.0],
    poly: [[-0.5, 0.62], [0.5, 0.62], [0.55, 0.5], [0.55, -0.55], [0.48, -0.62], [-0.5, -0.62]], rake: (x, y) => -0.75 * y - 0.12 * x });
  // 水平尾翼：較靠前的大面積全動尾翼，主翼全後掠時，主翼後緣正好接上它的前緣
  b.stab('body', [[2.15, 4.3], [5.04, 7.45], [5.04, 8.75], [4.0, 9.0], [2.15, 9.7]], 0.0, 0.14);
  b.fin('body', [[4.7, 0.5], [7.2, 3.7], [8.5, 3.7], [8.9, 0.5]], 1.45, 5, 0.16, true, true);
  b.fin('mark', [[7.2, 3.7], [8.5, 3.7], [8.56, 3.15], [6.77, 3.15]], 1.45 + Math.sin(5 * DEG) * 3.15, 5, 0.2, true, true);
  b.fin('body', [[5.5, -1.5], [6.2, -0.9], [8.2, -0.9], [8.4, -1.5]], 1.45, -8, 0.1);        // 腹鰭
  b.loft('canopy', [{ z: -7.1, w: 0.1, h: 0.1, y: 1.0 }, { z: -6.2, w: 0.48, h: 0.46, y: 1.15 }, { z: -4.6, w: 0.52, h: 0.52, y: 1.22 }, { z: -3.0, w: 0.48, h: 0.44, y: 1.18 }, { z: -2.2, w: 0.14, h: 0.12, y: 1.08 }], 14);
  b.box('dark', 0.95, 0.08, 0.14, 0, 1.75, -4.5);
  b.nozzle(-1.45, -0.1, 9.3, 0.62, 1.3); b.nozzle(1.45, -0.1, 9.3, 0.62, 1.3);
}

/** F-14 可變後掠翼：樞軸位置與外形依公開的翼展數據推算（展開 20 度時翼展 19.55 m、全後掠 68 度時 11.65 m） */
const F14_PIVOT: [number, number] = [2.7, -0.77];
const F14_WING: Pt[] = (() => {
  const tip: Pt = [9.78, 1.39], t20 = Math.tan(20 * DEG);
  return [[2.75, tip[1] - (tip[0] - 2.75) * t20], tip, [tip[0], tip[1] + 1.5], [5.6, 3.75], [2.75, 4.15]];
})();

/** 側衛系列共用機身。opts 決定鴨翼、座艙、尾椎等差異 */
function flanker(b: Builder, o: { canards: boolean; twoSeat: boolean; stinger: number; tailTop: 'cut' | 'flat' }) {
  b.loft('body', [
    { z: -10.9, w: 0.06, h: 0.06, y: -0.1 }, { z: -9.0, w: 0.5, h: 0.5, y: 0 }, { z: -6.5, w: 0.85, h: 0.95, y: 0.35 },
    { z: -4.0, w: 0.95, h: 1.0, y: 0.5 }, { z: -1.0, w: 0.9, h: 0.8, y: 0.45 }, { z: 3.0, w: 0.7, h: 0.55, y: 0.3 },
    { z: 9.0, w: 0.36, h: 0.3, y: 0.15 }, { z: o.stinger, w: 0.14, h: 0.14, y: 0.15 },
  ]);
  b.loft('accent', [{ z: -10.95, w: 0.05, h: 0.05, y: -0.1 }, { z: -9.0, w: 0.51, h: 0.51, y: 0 }, { z: -8.2, w: 0.62, h: 0.64, y: 0.08 }], 10);
  // 翼身融合的升力體與邊條
  b.plate('body', [[0, -6.2], [0.95, -5.6], [2.3, -1.6], [2.3, 8.6], [0, 8.6]], 0.12, 0.5);
  b.loft2('dark', [{ z: -1.6, w: 0.62, h: 0.62, y: -0.62, e: 3.4 }, { z: 1.5, w: 0.72, h: 0.76, y: -0.58, e: 3 }, { z: 6, w: 0.72, h: 0.74, y: -0.4 }, { z: 9.3, w: 0.64, h: 0.64, y: -0.15 }], 1.25, 14);
  // 進氣口：邊條下方、左右分開的矩形開口，唇口斜切（下唇在前），上方是可調的進氣斜板
  b.inlet('dark', { cx: 1.25, cy: -0.62, z0: -3.9, len: 2.3, endScale: [1.12, 1.1],
    poly: [[-0.5, 0.5], [0.5, 0.5], [0.56, 0.42], [0.56, -0.5], [-0.5, -0.5], [-0.56, -0.42], [-0.56, 0.42]], rake: (x, y) => 0.55 * y });
  b.plate('body', [[2.3, -1.3], [7.3, 3.6], [7.3, 5.0], [2.3, 6.1]], 0.14, 0.2);
  b.box('dark', 0.14, 0.14, 2.6, 7.36, 0.14, 4.3, true);
  b.stab('body', [[2.0, 7.2], [4.9, 9.9], [4.9, 11.1], [2.0, 10.5]], 0.05, 0.14);
  b.aileron('dark', [[3.8, 5.18], [7.1, 4.46], [7.1, 5.06], [3.8, 5.8]], 0.14);
  const top: Pt[] = o.tailTop === 'cut' ? [[8.0, 4.0], [9.0, 4.0], [9.4, 3.5]] : [[8.0, 4.0], [9.4, 4.0]];
  b.fin('body', [[5.5, 0.45], ...top, [9.7, 0.45]], 2.0, 0, 0.16, true, true);
  b.fin('mark', [[8.0, 4.0], [9.3, 4.0], [9.38, 3.45], [7.62, 3.45]], 2.0, 0, 0.2, true, true);
  b.fin('dark', [[6.6, -1.2], [7.2, -0.6], [9.0, -0.6], [9.2, -1.2]], 2.1, -6, 0.1);
  if (o.canards) b.stab('accent', [[1.25, -4.7], [3.2, -3.0], [3.2, -2.35], [1.25, -2.5]], 0.38, 0.12, 'canard');
  const cz = o.twoSeat ? -2.4 : -4.0;
  const ch = o.twoSeat ? 1.5 : 1.38;
  b.loft('canopy', [{ z: -7.3, w: 0.1, h: 0.1, y: 1.0 }, { z: -6.4, w: 0.48, h: 0.5, y: 1.22 }, { z: (cz - 6.4) / 2, w: 0.55, h: 0.6, y: ch }, { z: cz + 0.6, w: 0.5, h: 0.5, y: ch - 0.05 }, { z: cz, w: 0.16, h: 0.16, y: 1.2 }], 8);
  if (o.twoSeat) b.box('dark', 0.95, 0.08, 0.14, 0, 2.05, -4.6);
  b.nozzle(-1.25, -0.1, 9.6, 0.64, 1.4); b.nozzle(1.25, -0.1, 9.6, 0.64, 1.4);
}

function berkut(b: Builder) {
  b.loft('body', [
    { z: -11.2, w: 0.06, h: 0.06, y: -0.1 }, { z: -9.2, w: 0.5, h: 0.5, y: 0 }, { z: -6.6, w: 0.85, h: 0.92, y: 0.3 },
    { z: -4.0, w: 0.98, h: 1.0, y: 0.42 }, { z: -1.0, w: 1.0, h: 0.8, y: 0.35 }, { z: 4.0, w: 0.9, h: 0.6, y: 0.2 }, { z: 9.5, w: 0.5, h: 0.4, y: 0.1 },
  ]);
  b.plate('body', [[0, -5.8], [1.0, -5.2], [2.3, -1.0], [2.3, 9.0], [0, 9.6]], 0.08, 0.5);
  b.loft2('dark', [{ z: -1.8, w: 0.62, h: 0.66, y: -0.48, e: 3 }, { z: 2, w: 0.7, h: 0.72, y: -0.45 }, { z: 9.9, w: 0.6, h: 0.6, y: -0.12 }], 1.0, 14);
  // 進氣口：機身兩側的 D 形開口（內側平直、外側圓弧），上緣在前
  b.inlet('dark', { cx: 1.12, cy: -0.42, z0: -3.6, len: 1.9, endScale: [1.1, 1.05], endShift: [-0.1, -0.05],
    poly: [[-0.4, 0.5], [0.05, 0.5], [0.32, 0.36], [0.44, 0.0], [0.32, -0.36], [0.05, -0.5], [-0.4, -0.5]], rake: (x, y) => -0.4 * y + 0.2 * x });
  // 前掠主翼：翼尖比翼根更靠前
  b.plate('body', [[2.3, 0.4], [8.2, -2.9], [8.2, -1.5], [2.3, 5.8]], 0.12, 0.22);
  b.plate('accent', [[2.3, 0.4], [8.2, -2.9], [8.2, -2.5], [2.3, 1.1]], 0.14, 0.24);            // 前緣色帶，強調前掠
  b.stab('accent', [[1.3, -3.9], [3.7, -2.5], [3.7, -1.8], [1.3, -1.7]], 0.3, 0.12, 'canard');   // 鴨翼
  b.stab('body', [[2.0, 7.4], [3.9, 9.2], [3.9, 10.3], [2.0, 10.3]], 0.05, 0.14);
  b.aileron('dark', [[4.5, 2.38], [7.9, -1.78], [7.9, -1.1], [4.5, 3.1]], 0.12);
  b.fin('body', [[5.6, 0.45], [8.1, 3.8], [9.3, 3.8], [9.8, 0.45]], 1.9, 8, 0.16, true, true);
  b.fin('mark', [[8.1, 3.8], [9.3, 3.8], [9.38, 3.25], [7.7, 3.25]], 1.9 + Math.sin(8 * DEG) * 3.3, 8, 0.2, true, true);
  b.loft('canopy', [{ z: -7.4, w: 0.1, h: 0.1, y: 0.95 }, { z: -6.5, w: 0.48, h: 0.5, y: 1.15 }, { z: -5.2, w: 0.55, h: 0.6, y: 1.28 }, { z: -4.2, w: 0.48, h: 0.46, y: 1.2 }, { z: -3.7, w: 0.14, h: 0.14, y: 1.05 }], 8);
  b.nozzle(-1.0, -0.1, 10.2, 0.6, 1.3); b.nozzle(1.0, -0.1, 10.2, 0.6, 1.3);
}

function felon(b: Builder) {
  b.loft('body', [
    { z: -10.0, w: 0.06, h: 0.05, e: 1.4 }, { z: -8.5, w: 0.56, h: 0.4, e: 1.4 }, { z: -6, w: 0.92, h: 0.74, y: 0.2, e: 1.5 },
    { z: -3.5, w: 1.02, h: 0.84, y: 0.3, e: 1.6 }, { z: 0, w: 0.9, h: 0.58, y: 0.2 }, { z: 9.2, w: 0.4, h: 0.3, y: 0.1 }, { z: 10.6, w: 0.12, h: 0.12, y: 0.1 },
  ], 12);
  // 寬扁的翼身融合體 + 可動前緣邊條（LEVCON）
  b.plate('body', [[0, -6.6], [1.2, -5.6], [3.0, -2.3], [3.0, 8.7], [0, 8.7]], 0.05, 0.56);
  b.plate('accent', [[1.2, -5.6], [3.0, -2.3], [3.0, -1.7], [1.6, -3.4]], 0.07, 0.6);
  b.loft2('dark', [{ z: -1.2, w: 0.66, h: 0.58, y: -0.44, e: 3 }, { z: 3, w: 0.72, h: 0.66, y: -0.38 }, { z: 9.0, w: 0.62, h: 0.6, y: -0.1 }], 1.75, 14);
  // 進氣口：邊條下方的梯形開口，上寬下窄，唇口在平面上往外後掠
  b.inlet('dark', { cx: 1.75, cy: -0.46, z0: -3.4, len: 2.3, endScale: [1.05, 1.05],
    poly: [[-0.52, 0.42], [0.56, 0.42], [0.42, -0.42], [-0.44, -0.42]], rake: (x, y) => 0.7 * (x + 0.52) + 0.2 * y });
  b.plate('body', [[3.0, -1.7], [7.0, 4.4], [7.0, 5.6], [3.0, 6.7]], 0.08, 0.2);
  b.stab('body', [[2.6, 7.0], [5.3, 9.5], [5.3, 10.5], [2.6, 10.3]], 0.03, 0.14);
  b.aileron('dark', [[4.2, 5.72], [6.8, 5.02], [6.8, 5.67], [4.2, 6.4]], 0.08);
  b.fin('body', [[6.1, 0.4], [7.9, 2.8], [8.9, 2.8], [9.3, 0.4]], 2.6, 26, 0.16, true, true, true);       // 小型全動式外傾垂尾（真實機體即為整片轉動）
  b.fin('mark', [[7.9, 2.8], [8.9, 2.8], [8.98, 2.35], [7.56, 2.35]], 2.6 + Math.sin(26 * DEG) * 2.35, 26, 0.2, true, true, true);
  b.loft('canopy', [{ z: -7.7, w: 0.1, h: 0.1, y: 0.8 }, { z: -6.8, w: 0.5, h: 0.5, y: 1.0 }, { z: -5.6, w: 0.56, h: 0.6, y: 1.12 }, { z: -4.6, w: 0.48, h: 0.44, y: 1.05 }, { z: -4.0, w: 0.14, h: 0.14, y: 0.92 }], 8);
  b.nozzle(-1.75, -0.05, 9.2, 0.62, 1.3); b.nozzle(1.75, -0.05, 9.2, 0.62, 1.3);
}

const MODEL_BUILDERS: Record<string, (b: Builder) => void> = {
  fa18e: (b) => hornet(b, false),
  fa18f: (b) => hornet(b, true),
  f22a: raptor,
  f35c: lightning,
  f14a: tomcat,
  su30sm: (b) => flanker(b, { canards: true, twoSeat: true, stinger: 11.0, tailTop: 'flat' }),
  su35: (b) => flanker(b, { canards: false, twoSeat: false, stinger: 11.6, tailTop: 'cut' }),
  su47: berkut,
  su57: felon,
};

const flameMat = () => new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });

/** 依機體定義建立 3D 模型（含尾焰、可變後掠翼等動態部件） */
export function buildAircraftModel(def: AircraftDefinition, _faction?: Faction, paintId?: string): AircraftModel {
  const ext = def.gltf ? buildFromGltf(def, paintId) : null;
  if (ext) return ext;
  const fn = MODEL_BUILDERS[def.modelAsset];
  if (!fn) throw new Error('沒有對應的模型: ' + def.modelAsset);
  const paint = (paintId && SPECIAL_PAINTS[paintId]) || PAINTS[def.modelAsset];
  const b = new Builder();
  fn(b);
  // ---- 共通細節：翼下掛架與飛彈（匿蹤機使用機內彈艙，不外掛）----
  if (!['f22a', 'f35c', 'su57'].includes(def.modelAsset)) {
    for (const py of def.visualEffectsAnchors.pylons) {
      const [mx, my0, mz] = py, my = my0 - 0.12;
      b.box('dark', 0.14, 0.34, 1.7, mx, my + 0.24, mz + 0.2);                                        // 掛架
      const body = new THREE.CylinderGeometry(0.11, 0.11, 2.7, 10); body.rotateX(Math.PI / 2); body.translate(mx, my, mz + 0.2); b.add('accent', body);
      const nose = new THREE.ConeGeometry(0.11, 0.5, 10); nose.rotateX(-Math.PI / 2); nose.translate(mx, my, mz - 1.4); b.add('dark', nose);
      for (const [fw, fh] of [[0.62, 0.03], [0.03, 0.62]]) { b.box('accent', fw, fh, 0.42, mx, my, mz + 1.3); b.box('accent', fw * 0.6, fh * 0.6 + 0.012, 0.3, mx, my, mz - 0.7); }   // 尾翼與前翼
    }
  }
  const group = b.build(paint);
  // ---- 翼尖航行燈：左紅右綠 ----
  {
    const pos: number[] = [], col: number[] = [];
    for (const w of def.visualEffectsAnchors.wingtips) {
      const sg = new THREE.SphereGeometry(0.11, 6, 4).toNonIndexed(); sg.translate(w[0], w[1], w[2]);
      const arr = sg.getAttribute('position').array as Float32Array;
      for (let q = 0; q < arr.length; q += 3) { pos.push(arr[q], arr[q + 1], arr[q + 2]); if (w[0] < 0) col.push(1, 0.15, 0.12); else col.push(0.15, 1, 0.3); }
      sg.dispose();
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); lg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    if (def.wingAnimationType !== 'variableSweep') group.add(new THREE.Mesh(lg, new THREE.MeshBasicMaterial({ vertexColors: true })));
  }
  group.scale.setScalar(def.scale);

  // ---- F-14A：可變後掠翼（獨立可動部件）----
  let wings: THREE.Object3D[] = [];
  if (def.wingAnimationType === 'variableSweep') {
    for (const sign of [1, -1]) {
      const wb = new Builder();
      wb.plate('body', F14_WING.map((p) => [(p[0] - F14_PIVOT[0]) * sign, p[1] - F14_PIVOT[1]] as Pt), 0, 0.18, false);
      const mesh = wb.buildMesh('body', paint.body);
      const pivot = new THREE.Group();
      pivot.position.set(F14_PIVOT[0] * sign, 0.2, F14_PIVOT[1]);       // 樞軸在翼套內，主翼根部藏在扁平機身裡
      pivot.add(mesh);
      pivot.userData.sign = sign;
      group.add(pivot);
      wings.push(pivot);
    }
  }
  const setSweep = (t: number) => {
    const ang = lerp(0, 48, clamp(t, 0, 1)) * DEG;
    for (const w of wings) w.rotation.y = -ang * w.userData.sign;      // 右翼負轉 = 向後掠
  };
  setSweep(0);
  return finishModel(def, group, wings, setSweep, b.surfaces, b.glowMat);
}

const TINTS: Record<string, THREE.Color> = { red: new THREE.Color(0.9, 0.1, 0.12), black: new THREE.Color(0.055, 0.055, 0.065) };
/** 每個模型的翼尖位置（快取）：左右最外側的頂點，以及它所屬的節點（F-14 為 wing_L／wing_R）與在該節點中的位置 */
const TIP_CACHE = new Map<string, { node: string; local: THREE.Vector3 }[]>();
function wingtipSpots(key: string, root: THREE.Object3D) {
  const hit = TIP_CACHE.get(key);
  if (hit) return hit;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const best: { x: number; p: THREE.Vector3; mesh: THREE.Mesh }[] = [{ x: Infinity, p: new THREE.Vector3(), mesh: null! }, { x: -Infinity, p: new THREE.Vector3(), mesh: null! }];
  const v = new THREE.Vector3(), m = new THREE.Matrix4();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    if (/^(stab|rud|canard)_/.test(mesh.name) || (mesh.parent && /^(stab|rud|canard)_/.test(mesh.parent.name))) return;      // 尾翼不算
    m.multiplyMatrices(inv, mesh.matrixWorld);
    const pos = mesh.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      if (v.x < best[0].x) { best[0].x = v.x; best[0].p.copy(v); best[0].mesh = mesh; }
      if (v.x > best[1].x) { best[1].x = v.x; best[1].p.copy(v); best[1].mesh = mesh; }
    }
  });
  const out = best.filter((b) => b.mesh).map((b) => {
    // 所屬節點：往上找名稱為 wing_L／wing_R 的節點（可動主翼）；沒有就掛在模型根節點
    let n: THREE.Object3D | null = b.mesh, node = '';
    while (n && n !== root) { if (/^wing_[LR]$/.test(n.name)) { node = n.name; break; } n = n.parent; }
    const holder = node ? root.getObjectByName(node)! : root;
    const local = b.p.clone().applyMatrix4(root.matrixWorld).applyMatrix4(new THREE.Matrix4().copy(holder.matrixWorld).invert());
    return { node, local };
  });
  TIP_CACHE.set(key, out);
  return out;
}

/**
 * 機翼前緣（第 41.9 版）：機翼上方凝結雲的噴發點。原本所有飛機共用「翼尖位置 × 固定比例」，和實際機翼對不上。
 * 改成從模型本身量：沿翼展取 6 個位置（半翼展的 26%～80%，避開機身），每個位置找機翼上表面附近最前面的頂點（掛載的飛彈在機翼下方，不算），
 * 噴發點放在前緣往後 15% 弦長、上表面上方一點。點掛在所屬的零件上（F-14 的可動主翼會跟著後掠）。
 */
const LE_CACHE = new Map<string, { node: string; local: THREE.Vector3 }[]>();
function leadingEdgeSpots(key: string, root: THREE.Object3D) {
  const hit = LE_CACHE.get(key);
  if (hit) return hit;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const v = new THREE.Vector3(), m = new THREE.Matrix4();
  const pts: { p: THREE.Vector3; mesh: THREE.Mesh }[] = [];
  let tipX = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    if (/^(stab|rud|canard)_/.test(mesh.name) || (mesh.parent && /^(stab|rud|canard)_/.test(mesh.parent.name))) return;
    m.multiplyMatrices(inv, mesh.matrixWorld);
    const pos = mesh.geometry.getAttribute('position');
    const step = Math.max(1, Math.floor(pos.count / 6000));
    for (let i = 0; i < pos.count; i += step) { v.fromBufferAttribute(pos, i).applyMatrix4(m); pts.push({ p: v.clone(), mesh }); tipX = Math.max(tipX, Math.abs(v.x)); }
  });
  const out: { node: string; local: THREE.Vector3 }[] = [];
  if (!tipX) { LE_CACHE.set(key, out); return out; }
  // 第 45.03 版（使用者回報：凝結雲沒有出現在機翼上，F-14 展開後仍擠在機身中間）：原本每一段取「最高的頂點」當上表面，
  //   靠內側的幾段量到的常是垂直尾翼、座艙、引擎艙頂，噴發點落在機身上。改成先從翼尖附近量出機翼所在的高度，
  //   每一段只在這個高度上下 0.9 公尺內找上表面（排除尾翼、座艙、機背）；找不到就跳過這一段
  const tipSt = pts.filter((q) => Math.abs(q.p.x) > tipX * 0.82);
  const tipYs = tipSt.map((q) => q.p.y).sort((a, b) => a - b), wingY = tipYs.length ? tipYs[Math.floor(tipYs.length * 0.75)] : 0;
  for (const side of [-1, 1]) for (const f of [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.88]) {
    const x0 = side * tipX * f, tol = tipX * 0.05;
    const st = pts.filter((q) => Math.abs(q.p.x - x0) < tol && Math.abs(q.p.y - wingY) < 0.9 + (1 - f) * 0.4);
    if (st.length < 4) continue;
    const top = Math.max(...st.map((q) => q.p.y));
    const surf = st.filter((q) => q.p.y > top - 0.45);                 // 上表面附近（不含機翼下方的飛彈與掛架）
    let le = surf[0]; for (const q of surf) if (q.p.z < le.p.z) le = q;
    const te = Math.max(...surf.map((q) => q.p.z));
    const p = new THREE.Vector3(x0, top + 0.12, le.p.z + (te - le.p.z) * 0.15);
    let n: THREE.Object3D | null = le.mesh, node = '';
    while (n && n !== root) { if (/^wing_[LR]$/.test(n.name)) { node = n.name; break; } n = n.parent; }
    const holder = node ? root.getObjectByName(node)! : root;
    out.push({ node, local: p.applyMatrix4(root.matrixWorld).applyMatrix4(new THREE.Matrix4().copy(holder.matrixWorld).invert()) });
  }
  LE_CACHE.set(key, out);
  return out;
}

/**
 * 第 41.14 版：F/A-18 的模型在切舵面時，噴嘴（外殼、調節片、內襯）被分到水平尾翼的零件裡，拉桿時噴嘴跟著尾翼上下擺動，
 * 看起來像推力向量噴嘴。全動尾翼的零件裡，位於尾翼轉軸內側（往機身中心超過 0.5 公尺）的三角形一律留在機身上，不跟著轉。
 */
/** 第 41.45 版：用平面 x = X（在 local 座標中）把幾何切成兩份：內側（x·side < X·side）與外側；跨界的三角形會被切開、插值出新頂點 */
function clipGeometryX(g0: THREE.BufferGeometry, local: THREE.Matrix4, X: number, side: number): [THREE.BufferGeometry | null, THREE.BufferGeometry | null] {
  const g = g0.index ? g0.toNonIndexed() : g0;
  const names = Object.keys(g.attributes), atts = names.map((n) => g.getAttribute(n) as THREE.BufferAttribute);
  const pa = g.getAttribute('position') as THREE.BufferAttribute, v = new THREE.Vector3();
  const outIn: number[][] = names.map(() => []), outOut: number[][] = names.map(() => []);
  const vert = (i: number) => atts.map((a) => { const r: number[] = []; for (let c = 0; c < a.itemSize; c++) r.push(a.array[i * a.itemSize + c] as number); return r; });
  const lerp = (A: number[][], B: number[][], t: number) => A.map((a, k) => a.map((x, c) => x + (B[k][c] - x) * t));
  const emit = (dst: number[][], poly: number[][][]) => { for (let i = 1; i + 1 < poly.length; i++) for (const P of [poly[0], poly[i], poly[i + 1]]) P.forEach((arr, k) => dst[k].push(...arr)); };
  for (let i = 0; i < pa.count; i += 3) {
    const V = [0, 1, 2].map((j) => vert(i + j));
    const d = [0, 1, 2].map((j) => { v.fromBufferAttribute(pa, i + j).applyMatrix4(local); return (v.x - X) * side; });      // > 0 = 外側
    const pin: number[][][] = [], pout: number[][][] = [];
    for (let j = 0; j < 3; j++) {
      const a = j, b = (j + 1) % 3;
      if (d[a] <= 0) pin.push(V[a]); if (d[a] >= 0) pout.push(V[a]);
      if ((d[a] < 0 && d[b] > 0) || (d[a] > 0 && d[b] < 0)) { const I = lerp(V[a], V[b], d[a] / (d[a] - d[b])); pin.push(I); pout.push(I); }
    }
    if (pin.length >= 3) emit(outIn, pin);
    if (pout.length >= 3) emit(outOut, pout);
  }
  const make = (arrs: number[][]) => { if (!arrs[0].length) return null; const ng = new THREE.BufferGeometry(); names.forEach((n, k) => ng.setAttribute(n, new THREE.Float32BufferAttribute(arrs[k], atts[k].itemSize))); ng.computeBoundingSphere(); return ng; };
  return [make(outIn), make(outOut)];
}

function detachInboard(node: THREE.Object3D, side: number, keepIn = -0.5, clipAt?: number) {
  node.updateMatrix();
  const rest = node.matrix.clone(), parent = node.parent;
  if (!parent) return;
  const meshes: THREE.Mesh[] = [];
  node.traverse((c) => { if ((c as THREE.Mesh).isMesh) meshes.push(c as THREE.Mesh); });
  for (const m of meshes) {
    const g = m.geometry as THREE.BufferGeometry, pa = g.getAttribute('position') as THREE.BufferAttribute;
    if (!pa) continue;
    m.updateMatrix();
    // 網格相對於尾翼零件。第 41.41 版：尾翼零件本身就是網格時（Su-57 等），相對矩陣是單位矩陣；
    //   原本誤用了零件自己對機身的矩陣，算出來的座標是機身座標，判斷不到內側，什麼都沒切出來
    const local = m === node ? new THREE.Matrix4() : m.matrix;
    // 同一個模型的每個實例共用幾何資料：第一次切好後記在幾何上，之後的實例直接沿用
    if (g.userData.inboard !== undefined) {
      if (g.userData.outboard) m.geometry = g.userData.outboard;      // 第 41.45 版：真正切開的版本（外側另存一份幾何）
      if (g.userData.inboard) { const st = new THREE.Mesh(g.userData.inboard, m.material); st.matrixAutoUpdate = false; st.matrix.multiplyMatrices(rest, local); parent.add(st); }
      continue;
    }
    g.userData.inboard = null;
    if (clipAt !== undefined) {
      // 第 41.45 版：沿著平面 x = clipAt 把三角形真的切開（跨過界線的三角形切成兩半），內側留在機身、外側跟著尾翼轉。
      //   之前只看三角形的中心點分邊，模型裡有幾片從尾樑一路延伸到尾翼的長三角形，切完兩側各留下一條殘片
      const [gin, gout] = clipGeometryX(g, local, clipAt * side, side);
      if (!gin) continue;
      const go = gout || new THREE.BufferGeometry();
      g.userData.inboard = gin; g.userData.outboard = go;
      m.geometry = go;
      const st = new THREE.Mesh(gin, m.material);
      st.matrixAutoUpdate = false; st.matrix.multiplyMatrices(rest, local);
      st.castShadow = m.castShadow; st.receiveShadow = m.receiveShadow;
      parent.add(st);
      continue;
    }
    const idx = g.getIndex(), n = idx ? idx.count : pa.count;
    const keep: number[] = [], move: number[] = [], v = new THREE.Vector3();
    for (let i = 0; i < n; i += 3) {
      let cx = 0;
      for (let j = 0; j < 3; j++) { const k = idx ? idx.getX(i + j) : i + j; v.fromBufferAttribute(pa, k).applyMatrix4(local); cx += v.x; }
      cx /= 3;
      const tri = [0, 1, 2].map((j) => (idx ? idx.getX(i + j) : i + j));
      if (cx * side < keepIn) move.push(...tri); else keep.push(...tri);
    }
    if (!move.length) continue;
    const gs = g.clone(); gs.userData = { inboard: null };      // 第 41.24 版：clone() 會共用同一個 userData 物件，必須換一個新的（否則後面的實例都拿不到噴嘴）
    gs.setIndex(move); g.setIndex(keep); g.userData.inboard = gs;
    const st = new THREE.Mesh(gs, m.material);
    st.matrixAutoUpdate = false; st.matrix.multiplyMatrices(rest, local);
    st.castShadow = m.castShadow; st.receiveShadow = m.receiveShadow;
    parent.add(st);
  }
}

/**
 * 第 41.40 版：推力向量噴嘴。F-22 只能上下（二維噴嘴），Su-57 全向（上下＋左右，左右噴嘴上下差動幫忙滾轉）。
 *   模型裡噴嘴沒有獨立零件：載入時把每具引擎噴口附近（噴口往前 L 公尺、矩形或圓形範圍內）的三角形切出來，
 *   掛在噴嘴根部的轉軸上；同一個模型的實例共用切好的幾何。尾焰也掛在同一個轉軸上，跟著噴嘴轉。
 */
type IslandBox = { x: [number, number]; y: [number, number]; z: [number, number] };
const TVC_CFG: Record<string, { mode: 'pitch' | '3d'; rx: number; ry: number; L: number; island?: IslandBox }> = {
  // 第 42.12 版（使用者：噴嘴切得不對；審查 agent 解析 f22.glb）：原本用「三角形中心落在噴口附近的方框內」切，
  //   每具多切了 76 個機身（尾段邊緣、尾桁內側）、4 個垂直尾翼根部的三角形，又漏掉 24 個噴嘴內側壁與前緣——噴嘴裂成幾塊、機身出現方形的洞。
  //   改成依「相連的網格島」選：噴嘴（側壁＋上下調節片，120 個三角形）與引擎面（16 個）在模型裡各自是獨立的島，和機身不共用頂點；
  //   整個島的範圍落在方框內才算（x 取絕對值）。轉軸在噴嘴與機身鋸齒接縫的中間（z 6.19 = 噴口 7.34 往前 1.15）
  f22: { mode: 'pitch', rx: 0.62, ry: 0.45, L: 1.15, island: { x: [0.15, 1.24], y: [-0.46, 0.57], z: [6.07, 7.35] } },      // 第 41.45 版：噴口後段 1.1 公尺改用「剪切」變形（見 update），整段連續彎上彎下，不會露出破洞
  su57: { mode: '3d', rx: 0.66, ry: 0.66, L: 1.25 },
};
interface TvcNozzle { pivot: THREE.Object3D; side: number; L: number }
/** 第 42.12 版：依相連的網格島選噴嘴的三角形（跨所有網格以位置焊接頂點；同一個島可能分屬好幾個材質）。結果記在各幾何的 userData.tvc */
function islandCarve(meshes: THREE.Mesh[], Ms: THREE.Matrix4[], engines: number[][], box: IslandBox) {
  const v = new THREE.Vector3(), key = new Map<string, number>(), par: number[] = [];
  const find = (a: number): number => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  const tris: { mi: number; tri: number[]; g: number[]; c: number[] }[] = [];
  const pts: number[][] = [];
  meshes.forEach((m, mi) => {
    const g = m.geometry as THREE.BufferGeometry, pa = g.getAttribute('position') as THREE.BufferAttribute, idx = g.getIndex(), n = idx ? idx.count : pa.count;
    for (let i = 0; i < n; i += 3) {
      const tri = [0, 1, 2].map((j) => (idx ? idx.getX(i + j) : i + j)), gid: number[] = [];
      for (const k of tri) {
        v.fromBufferAttribute(pa, k).applyMatrix4(Ms[mi]);
        const kk = `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
        let id = key.get(kk); if (id === undefined) { id = par.length; par.push(id); pts.push([v.x, v.y, v.z]); key.set(kk, id); }
        gid.push(id);
      }
      const a = find(gid[0]); par[find(gid[1])] = a; par[find(gid[2])] = a;
      tris.push({ mi, tri, g: gid, c: [] });
    }
  });
  // 每個島的範圍
  const bb = new Map<number, number[]>();
  for (let id = 0; id < par.length; id++) {
    const r = find(id), p = pts[id]; let b = bb.get(r);
    if (!b) bb.set(r, (b = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity, 0, 0]));
    b[0] = Math.min(b[0], p[0]); b[1] = Math.max(b[1], p[0]); b[2] = Math.min(b[2], p[1]); b[3] = Math.max(b[3], p[1]); b[4] = Math.min(b[4], p[2]); b[5] = Math.max(b[5], p[2]);
  }
  const owner = new Map<number, number>();
  for (const [r, b] of bb) {
    engines.forEach((e, ei) => {
      if (owner.has(r)) return;
      const sg = Math.sign(e[0]) || 1, x0 = Math.min(b[0] * sg, b[1] * sg), x1 = Math.max(b[0] * sg, b[1] * sg);
      if (x0 >= box.x[0] && x1 <= box.x[1] && b[2] >= box.y[0] && b[3] <= box.y[1] && b[4] >= box.z[0] && b[5] <= box.z[1]) owner.set(r, ei);
    });
  }
  const keep: number[][] = meshes.map(() => []), parts: number[][][] = meshes.map(() => engines.map(() => []));
  for (const t of tris) { const ei = owner.get(find(t.g[0])); if (ei === undefined) keep[t.mi].push(...t.tri); else parts[t.mi][ei].push(...t.tri); }
  const counts = engines.map((_, ei) => parts.reduce((s2, p) => s2 + p[ei].length / 3, 0));
  meshes.forEach((m, mi) => {
    const g = m.geometry as THREE.BufferGeometry;
    if (parts[mi].every((p) => !p.length)) { g.userData.tvc = { keep: null, parts: [] }; return; }
    const kg = g.clone(); kg.userData = {}; kg.setIndex(keep[mi]);
    g.userData.tvc = { keep: kg, parts: parts[mi].map((p) => { if (!p.length) return null; const pg = g.clone(); pg.userData = {}; pg.setIndex(p); return pg; }) };
  });
  console.info('[tvc] 依網格島切出噴嘴：每具', counts.join(' / '), '個三角形');
}
/** 第 42.13 版（使用者指定：金屬材質）：F-22 噴嘴有一部分三角形的材質名叫 glass，被當成座艙玻璃（高反光、可能半透明）——噴嘴上改用金屬 */
const NOZZLE_MAT = new WeakMap<THREE.Material, THREE.Material>();
function nozzleMat(mat: THREE.Material): THREE.Material {
  if (!mat || !mat.userData.glass) return mat;
  let m = NOZZLE_MAT.get(mat);
  if (!m) {
    const sm = (mat as THREE.MeshStandardMaterial).clone();
    sm.userData = { ...mat.userData, glass: false }; sm.transparent = false; sm.opacity = 1; sm.depthWrite = true;
    if ((sm as any).isMeshStandardMaterial) { sm.color.setHex(0x55595f); sm.metalness = 0.7; sm.roughness = 0.42; sm.envMapIntensity = 1; if ((sm as any).transmission) (sm as any).transmission = 0; }
    m = sm; NOZZLE_MAT.set(mat, m);
  }
  return m;
}
function carveNozzles(inst: THREE.Object3D, engines: number[][], cfg: { mode: string; rx: number; ry: number; L: number; island?: IslandBox }, skip: Set<THREE.Object3D>): TvcNozzle[] {
  inst.updateMatrixWorld(true);
  const invI = new THREE.Matrix4().copy(inst.matrixWorld).invert();
  const pivots: TvcNozzle[] = engines.map((e) => {
    const o = new THREE.Object3D(); o.name = 'tvc'; o.position.set(e[0], e[1], e[2] - cfg.L); inst.add(o);
    return { pivot: o, side: Math.sign(e[0]) || 0, L: cfg.L };
  });
  inst.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  inst.traverse((c) => { const m = c as THREE.Mesh; if (!m.isMesh || !m.visible) return; let p: THREE.Object3D | null = m; while (p && p !== inst) { if (skip.has(p)) return; p = p.parent; } meshes.push(m); });
  const v = new THREE.Vector3(), M = new THREE.Matrix4();
  if (cfg.island && meshes.some((m) => !m.geometry.userData.tvc)) islandCarve(meshes, meshes.map((m) => new THREE.Matrix4().multiplyMatrices(invI, m.matrixWorld)), engines, cfg.island);
  for (const m of meshes) {
    const g = m.geometry as THREE.BufferGeometry, pa = g.getAttribute('position') as THREE.BufferAttribute;
    if (!pa) continue;
    M.multiplyMatrices(invI, m.matrixWorld);
    let cache = g.userData.tvc as { keep: THREE.BufferGeometry | null; parts: (THREE.BufferGeometry | null)[] } | undefined;
    if (!cache) {
      const idx = g.getIndex(), n = idx ? idx.count : pa.count;
      const keep: number[] = [], parts: number[][] = engines.map(() => []);
      for (let i = 0; i < n; i += 3) {
        let cx = 0, cy = 0, cz = 0;
        const tri = [0, 1, 2].map((j) => (idx ? idx.getX(i + j) : i + j));
        for (const k of tri) { v.fromBufferAttribute(pa, k).applyMatrix4(M); cx += v.x; cy += v.y; cz += v.z; }
        cx /= 3; cy /= 3; cz /= 3;
        let hit = -1;
        engines.forEach((e, ei) => {
          if (hit >= 0 || cz < e[2] - cfg.L || cz > e[2] + 0.5) return;
          const dx = (cx - e[0]) / cfg.rx, dy = (cy - e[1]) / cfg.ry;
          if (cfg.mode === 'pitch' ? Math.abs(dx) < 1 && Math.abs(dy) < 1 : dx * dx + dy * dy < 1) hit = ei;
        });
        if (hit >= 0) parts[hit].push(...tri); else keep.push(...tri);
      }
      if (parts.every((p) => !p.length)) cache = { keep: null, parts: [] };
      else {
        const kg = g.clone(); kg.userData = {}; kg.setIndex(keep);
        cache = { keep: kg, parts: parts.map((p) => { if (!p.length) return null; const pg = g.clone(); pg.userData = {}; pg.setIndex(p); return pg; }) };
      }
      g.userData.tvc = cache;
    }
    if (!cache.keep) continue;
    m.geometry = cache.keep;
    cache.parts.forEach((pg, ei) => {
      if (!pg) return;
      const pv = pivots[ei].pivot, nm = new THREE.Mesh(pg, nozzleMat(m.material as THREE.Material));
      nm.matrixAutoUpdate = false; nm.matrix.copy(pv.matrixWorld).invert().premultiply(new THREE.Matrix4()).multiply(inst.matrixWorld).multiply(M);
      nm.castShadow = m.castShadow; nm.receiveShadow = m.receiveShadow; nm.layers.mask = m.layers.mask;
      pv.add(nm);
    });
  }
  return pivots;
}

/**
 * 第 41.48 版：Su-57 水平尾翼下方的兩個凸起（作動器整流罩之類）在模型裡屬於機身，尾翼轉動時它們留在原地。
 *   找出「每個頂點都在這片尾翼的俯視輪廓內、離中心線至少 xMin 公尺、高度在尾翼上下附近」的機身三角形，搬到尾翼零件底下一起轉。
 *   同機種的實例共用切好的幾何（記在幾何的 userData，依左右分開）。
 */
function attachToStab(inst: THREE.Object3D, stab: THREE.Object3D, side: number, xMin: number, zMin: number) {
  inst.updateMatrixWorld(true);
  const invI = new THREE.Matrix4().copy(inst.matrixWorld).invert(), M = new THREE.Matrix4(), v = new THREE.Vector3();
  // 尾翼的俯視輪廓（x、z 的凸包）
  const pts: [number, number][] = [];
  stab.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; const pa = m.geometry.getAttribute('position') as THREE.BufferAttribute; M.multiplyMatrices(invI, m.matrixWorld); for (let i = 0; i < pa.count; i++) { v.fromBufferAttribute(pa, i).applyMatrix4(M); pts.push([v.x, v.z]); } });
  if (pts.length < 3) return;
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [], hi: [number, number][] = [];
  for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  const hull = lo.slice(0, -1).concat(hi.slice(0, -1));
  const inHull = (x: number, z: number) => hull.every((a, i) => cr(a, hull[(i + 1) % hull.length], [x, z]) >= -1e-6);
  const hullDist = (x: number, z: number) => {
    let d = 1e9;
    hull.forEach((a, i) => { const b = hull[(i + 1) % hull.length], ex = b[0] - a[0], ez = b[1] - a[1], L2 = ex * ex + ez * ez || 1e-9; const t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / L2)); d = Math.min(d, Math.hypot(a[0] + ex * t - x, a[1] + ez * t - z)); });
    return d;
  };
  const key = 'toStab' + side, stabInv = new THREE.Matrix4();
  const meshes: THREE.Mesh[] = [];
  inst.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; let p: THREE.Object3D | null = m; while (p && p !== inst) { if (p === stab || /^(stab|rud|flap|ail|canard)_/.test(p.name)) return; p = p.parent; } meshes.push(m); });
  for (const m of meshes) {
    const g = m.geometry as THREE.BufferGeometry;
    let cache = g.userData[key] as { keep: THREE.BufferGeometry; part: THREE.BufferGeometry } | null | undefined;
    M.multiplyMatrices(invI, m.matrixWorld);
    if (cache === undefined) {
      cache = null;
      const pa = g.getAttribute('position') as THREE.BufferAttribute;
      if (pa) {
        const idx = g.getIndex(), n = idx ? idx.count : pa.count, keep: number[] = [], part: number[] = [];
        for (let i = 0; i < n; i += 3) {
          const tri = [0, 1, 2].map((j) => (idx ? idx.getX(i + j) : i + j));
          // 三角形的中心在尾翼輪廓內（輪廓往外放寬 0.35 公尺：凸起物有一部分伸出尾翼後緣）、尾翼後半段、高度在尾翼上下附近
          let cx = 0, cy = 0, cz = 0;
          for (const k of tri) { v.fromBufferAttribute(pa, k).applyMatrix4(M); cx += v.x / 3; cy += v.y / 3; cz += v.z / 3; }
          const mv = cx * side >= xMin && cy > -0.45 && cy < 0.35 && cz > zMin && (inHull(cx, cz) || hullDist(cx, cz) < 0.35);
          (mv ? part : keep).push(...tri);
        }
        if (part.length) { const kg = g.clone(); kg.userData = { ...g.userData, [key]: null }; kg.setIndex(keep); const pg = g.clone(); pg.userData = {}; pg.setIndex(part); cache = { keep: kg, part: pg }; }
      }
      g.userData[key] = cache;
    }
    if (!cache) continue;
    m.geometry = cache.keep;
    stab.updateMatrixWorld(true);
    stabInv.copy(stab.matrixWorld).invert();
    const pm = new THREE.Mesh(cache.part, m.material); pm.matrixAutoUpdate = false;
    pm.matrix.multiplyMatrices(stabInv, m.matrixWorld);      // 位置不變，改掛在尾翼零件底下
    pm.castShadow = m.castShadow; pm.receiveShadow = m.receiveShadow;
    stab.add(pm);
  }
}

/** 第 41.47 版：刪掉機鼻前方的細長空速管：三角形的每個頂點都在 z < zCut（模型座標，機頭朝 -Z）而且離機身中心線 0.3 公尺內。同機種的實例共用切好的幾何 */
function removeNoseBoom(inst: THREE.Object3D, zCut: number) {
  inst.updateMatrixWorld(true);
  const invI = new THREE.Matrix4().copy(inst.matrixWorld).invert(), M = new THREE.Matrix4(), v = new THREE.Vector3();
  inst.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    const g = m.geometry as THREE.BufferGeometry;
    if (g.userData.noBoom) { m.geometry = g.userData.noBoom; return; }
    const pa = g.getAttribute('position') as THREE.BufferAttribute; if (!pa) return;
    M.multiplyMatrices(invI, m.matrixWorld);
    const idx = g.getIndex(), n = idx ? idx.count : pa.count, keep: number[] = [];
    let cut = 0;
    for (let i = 0; i < n; i += 3) {
      const tri = [0, 1, 2].map((j) => (idx ? idx.getX(i + j) : i + j));
      const out = tri.every((k) => { v.fromBufferAttribute(pa, k).applyMatrix4(M); return v.z < zCut && Math.abs(v.x) < 0.3; });
      if (out) cut++; else keep.push(...tri);
    }
    if (!cut) return;
    const ng = g.clone(); ng.userData = {}; ng.setIndex(keep); g.userData.noBoom = ng; m.geometry = ng;
  });
}

/**
 * 第 41.50 版：Su-57 的可動前緣邊條（LEVCON）。模型裡叫 canard，原本像鴨翼一樣繞翼展方向的軸整片轉，
 *   但真機（使用者提供的照片）是繞它的後緣——和主翼前緣相接的那條斜線——轉：後緣不動、前端尖角往下垂（或往上）。
 *   在零件和父節點之間插一個轉軸節點：原點放在後緣內側那一點、轉軸沿後緣（往外後方），零件本身的位置扣掉轉軸的位置。
 *   後緣兩端（模型座標，左側；右側鏡像）：內側 (-1.27, 0.01, -1.58)、外側 (-2.52, -0.11, -0.88)。
 *   轉軸方向取「正角度 = 前端往下」（左右各自判定）。
 */
function levconHinge(sf: Surface) {
  const part = sf.group, parent = part.parent; if (!parent) return;
  const sx = sf.side < 0 ? 1 : -1;
  const inner = new THREE.Vector3(-1.27 * sx, 0.01, -1.58), outer = new THREE.Vector3(-2.52 * sx, -0.11, -0.88);
  const apex = new THREE.Vector3(-0.95 * sx, 0, -3.11);      // 前端尖角
  const axis = outer.clone().sub(inner).normalize();
  if (axis.clone().cross(apex.clone().sub(inner)).y > 0) axis.negate();      // 正角度要讓前端往下
  const hinge = new THREE.Group(); hinge.name = part.name + '_hinge';
  hinge.position.copy(inner);
  parent.add(hinge); hinge.add(part);
  part.position.sub(inner);
  sf.group = hinge; sf.axis = axis; (sf as any).levcon = true;
}

/**
 * 第 44.07 版（使用者指定）：每種機型只處理一次——舵面拆開、噴嘴切割、子網格合併、翼尖與凝結點、機鼻位置、粗略外形（命中判定、電漿殼）。
 *   結果存成原型（PROTO），之後每一架都只複製原型（共用幾何，不再各自切割、合併），出擊的黑畫面上傳顯示卡後就能釋放原始頂點資料
 */
function prepareGltf(def: AircraftDefinition): Proto | null {
  const inst = gltfInstance(def.gltf!);
  if (!inst) return null;
  const group = new THREE.Group();
  group.add(inst);
  const meta = (MODEL_META as any)[def.gltf!] || {};
  const wings: THREE.Object3D[] = [];
  for (const n of ['wing_L', 'wing_R']) { const o = inst.getObjectByName(n); if (o) { o.userData.sign = n === 'wing_R' ? 1 : -1; o.userData.q0 = o.quaternion.clone(); wings.push(o); } }
  // sweepDeg = 全後掠時比模型原本的姿勢再往後多少度；spreadDeg = 全展開時比原本的姿勢再往前張開多少度（第 41 版：F-14 兩端都加大）
  const maxSweep = (meta.sweepDeg || 0) * DEG, minSweep = -((meta as any).spreadDeg || 0) * DEG, _q = new THREE.Quaternion(), _Y = new THREE.Vector3(0, 1, 0);
  const setSweep = (t: number) => { for (const w of wings) w.quaternion.copy(w.userData.q0).multiply(_q.setFromAxisAngle(_Y, -(minSweep + (maxSweep - minSweep) * clamp(t, 0, 1)) * w.userData.sign)); };
  setSweep(0);
  // 舵面：模型裡的水平尾翼、方向舵、副翼、鴨翼是獨立零件，原點在轉軸上；轉軸方向記在 models.json
  const surfaces: Surface[] = [];
  for (const sf of (meta.surfaces || []) as { name: string; kind: string; side: number; axis: number[] }[]) {
    const o = inst.getObjectByName(sf.name);
    if (!o) continue;
    const kind = sf.kind as Surface['kind'];
    surfaces.push({ group: o as THREE.Group, kind, side: sf.side, axis: new THREE.Vector3(sf.axis[0], sf.axis[1], sf.axis[2]).normalize() });
    // 第 41.41 版：Su-57 的水平尾翼零件把引擎艙旁邊那條長長的尾樑整流罩也包進去了（離轉軸 0.36 公尺以內），
    //   轉動時連引擎旁邊那一塊一起轉。真機只有尾樑外側的整片尾翼繞根部的轉軸轉（使用者提供的照片），尾樑留在機身上
    if (kind === 'elev') { if (def.gltf === 'su57') { detachInboard(o, sf.side, 0.36, 0.47); attachToStab(inst, o, sf.side, 3.3, 7.6); } else detachInboard(o, sf.side, -0.5); }      // 第 41.45 版：Su-57 改成沿 x = 0.47（尾樑外緣）真正切開
  }
  if (def.gltf === 'su57') removeNoseBoom(inst, -8.5);      // 第 41.47 版：拿掉機鼻那根空速管（細長的針）
  if (def.gltf === 'su57') for (const sf of surfaces) if (sf.kind === 'canard') levconHinge(sf);      // 第 41.50 版：LEVCON 改繞後緣轉
  const tvcCfg = TVC_CFG[def.gltf!];
  const tvc = tvcCfg ? carveNozzles(inst, def.visualEffectsAnchors.engines as any, tvcCfg, new Set(surfaces.map((x) => x.group as THREE.Object3D))) : null;
  group.scale.setScalar(def.scale);
  // 翼尖標記：從模型本身找出最外側的頂點，掛在它所屬的零件上
  const tips = wingtipSpots(def.gltf!, inst);
  const markers = tips.map((t) => { const o = new THREE.Object3D(); o.position.copy(t.local); (t.node ? inst.getObjectByName(t.node) || inst : inst).add(o); return o; });
  const fm: { wingtips?: THREE.Object3D[]; vapor?: THREE.Object3D[]; vapor2?: { o: THREE.Object3D; kind: string }[] } = {};
  if (markers.length === 2) fm.wingtips = markers;
  const le = leadingEdgeSpots(def.gltf!, inst);
  if (le.length) fm.vapor = le.map((t) => { const o = new THREE.Object3D(); o.position.copy(t.local); (t.node ? inst.getObjectByName(t.node) || inst : inst).add(o); return o; });
  // 第 41.28 版：尾翼與鴨翼也會有凝結雲——每個舵面量出它的範圍，在中央、表面上方掛一個噴發點（跟著舵面轉）
  group.updateMatrixWorld(true);
  const v2: { o: THREE.Object3D; kind: string }[] = [];
  for (const sf of surfaces) {
    if (sf.kind === 'ail') continue;
    const bb = new THREE.Box3().setFromObject(sf.group);
    if (bb.isEmpty()) continue;
    const c = bb.getCenter(new THREE.Vector3());
    if (sf.kind !== 'rud') c.y = bb.max.y;
    const o = new THREE.Object3D(); o.position.copy(sf.group.worldToLocal(c)); sf.group.add(o);
    v2.push({ o, kind: sf.kind });
  }
  if (v2.length) fm.vapor2 = v2;
  // 第 44.00 版（效能錄製：UAV 每架 23 個子網格，40 架就 900 多次繪圖呼叫）：不會動的子網格依材質合併成一個
  const dyn = new Set<THREE.Object3D>([...wings, ...surfaces.map((x) => x.group as THREE.Object3D), ...(tvc || []).map((n) => n.pivot)]);
  mergeStatic(def.gltf!, inst, dyn);
  // 粗略外形：命中判定（彈孔焦痕）與電漿殼用；不畫出來（只在圖層 31）
  inst.updateMatrixWorld(true);
  const proxy = buildProxy(inst);
  if (proxy) inst.add(proxy);
  // 機鼻尖（戰術雷射的發射點）：模型座標的最前端
  { let minZ = 0; const v = new THREE.Vector3(), inv = new THREE.Matrix4().copy(group.matrixWorld).invert(); group.updateMatrixWorld(true);
    inst.traverse((o: any) => { if (!o.isMesh || o.userData.proxy || !o.geometry?.attributes?.position) return; const P = o.geometry.attributes.position; for (let i = 0; i < P.count; i += 2) { v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld).applyMatrix4(inv); if (v.z < minZ) minZ = v.z; } });
    (def as any).noseTip = minZ < -2 ? minZ : null; }
  // 包圍盒、包圍球先算好（之後頂點資料釋放了，視錐裁切與影子大小照樣用得到）；可以釋放的幾何做記號（粗略外形除外，CPU 要用）
  inst.traverse((o: any) => { if (o.isMesh && o.geometry) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); if (!o.userData.proxy) o.geometry.userData.releasable = true; } });
  group.remove(inst);
  const P = (o: THREE.Object3D) => pathOf(o, inst);
  return {
    inst, mode: tvcCfg ? tvcCfg.mode : '', meta,
    wings: wings.map((w) => ({ path: P(w), q0: (w.userData.q0 as THREE.Quaternion).clone(), sign: w.userData.sign as number })),
    maxSweep, minSweep,
    surfaces: surfaces.map((sf) => ({ path: P(sf.group), axis: sf.axis.clone(), kind: sf.kind, side: sf.side, levcon: !!(sf as any).levcon })),
    tvc: tvc && tvc.length === def.visualEffectsAnchors.engines.length ? tvc.map((n) => ({ path: P(n.pivot), side: n.side, L: n.L })) : null,
    wingtips: fm.wingtips ? fm.wingtips.map(P) : null, vapor: fm.vapor ? fm.vapor.map(P) : null, vapor2: fm.vapor2 ? fm.vapor2.map((x) => ({ path: P(x.o), kind: x.kind })) : null,
  };
}

/**
 * 第 44.00 版：把模型裡「不會動」的網格依材質合併（畫面完全一樣，只是少畫很多次）。
 *   不合併：在會動的零件（主翼、舵面、向量噴嘴）底下的、自己有子物件的（掛了標記點）、隱藏的、多材質的、蒙皮或形變的。
 *   合併後的幾何以模型種類快取，同機種的每一架共用同一份（不另外佔記憶體）
 */
const mergeCache = new Map<string, { geo: THREE.BufferGeometry; first: number }[]>();
function mergeStatic(key: string, inst: THREE.Object3D, dyn: Set<THREE.Object3D>) {
  if ((globalThis as any).__noMerge) return;      // 測試用：比對合併前後
  inst.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(inst.matrixWorld).invert();
  const cand: THREE.Mesh[] = [];
  inst.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m === inst) return;
    if ((m as any).isSkinnedMesh || (m as any).isInstancedMesh || Array.isArray(m.material) || m.children.length || !m.geometry?.attributes?.position) return;
    if (m.geometry.morphAttributes && Object.keys(m.geometry.morphAttributes).length) return;
    for (let q: THREE.Object3D | null = m; q && q !== inst; q = q.parent) { if (dyn.has(q) || !q.visible) return; }
    cand.push(m);
  });
  if (cand.length < 2) return;
  // 同一種材質在載入時可能被複製成好幾份（toSkin 逐一轉換）：用材質的內容比對，不用物件本身
  const msig = (mt: any) => [mt.uuid && mt.type, mt.name, mt.color?.getHex(), mt.emissive?.getHex(), mt.map?.uuid, mt.normalMap?.uuid, mt.roughnessMap?.uuid, mt.metalnessMap?.uuid, mt.emissiveMap?.uuid, mt.aoMap?.uuid, mt.alphaMap?.uuid,
    mt.roughness, mt.metalness, mt.transparent, mt.opacity, mt.side, mt.alphaTest, mt.envMapIntensity, mt.clearcoat, mt.userData?.glass, mt.userData?.skinK].join('~');
  const sig = (m: THREE.Mesh) => msig(m.material) + '|' + Object.keys(m.geometry.attributes).sort().join(',') + '|' + (m.geometry.index ? 'i' : 'n');
  let plan = mergeCache.get(key);
  // 群組：同材質＋同屬性組合
  const groups = new Map<string, number[]>();
  cand.forEach((m, i) => { const k = sig(m); (groups.get(k) || groups.set(k, []).get(k)!).push(i); });
  const multi = [...groups.values()].filter((g) => g.length > 1);
  if (!multi.length) return;
  if (!plan) {
    plan = [];
    const mtx = new THREE.Matrix4();
    for (const g of multi) {
      const geos = g.map((i) => { const m = cand[i]; mtx.multiplyMatrices(inv, m.matrixWorld); const c = m.geometry.clone(); c.applyMatrix4(mtx); for (const k of Object.keys(c.attributes)) if (!['position', 'normal', 'uv', 'uv1', 'uv2', 'color', 'tangent'].includes(k)) c.deleteAttribute(k); return c; });
      const merged = mergeGeometries(geos, false);
      for (const c of geos) c.dispose();
      if (merged) { merged.computeBoundingSphere(); plan.push({ geo: merged, first: g[0] }); }
    }
    mergeCache.set(key, plan);
  }
  // 依計畫換掉：每組的第一個網格換成合併的幾何（材質、陰影、圖層照舊），其他的拿掉
  const keep = new Set<number>();
  for (const p of plan) {
    const m = cand[p.first]; if (!m) continue;
    const g = multi.find((x) => x[0] === p.first); if (!g) continue;
    const mesh = new THREE.Mesh(p.geo, m.material);
    mesh.castShadow = m.castShadow; mesh.receiveShadow = m.receiveShadow; mesh.layers.mask = m.layers.mask; mesh.renderOrder = m.renderOrder;
    mesh.name = 'merged:' + ((m.material as THREE.Material).name || '');
    inst.add(mesh); keep.add(p.first);
    for (const i of g) cand[i].removeFromParent();
  }
}


interface Proto {
  inst: THREE.Object3D; mode: string; meta: any;
  wings: { path: number[]; q0: THREE.Quaternion; sign: number }[]; maxSweep: number; minSweep: number;
  surfaces: { path: number[]; axis: THREE.Vector3; kind: Surface['kind']; side: number; levcon: boolean }[];
  tvc: { path: number[]; side: number; L: number }[] | null;
  wingtips: number[][] | null; vapor: number[][] | null; vapor2: { path: number[]; kind: string }[] | null;
}
const PROTO = new Map<string, Proto | null>();
/** 第 44.07 版：已經處理好的機型原型（main 在黑畫面上傳顯示卡後釋放頂點資料用） */
export function gltfProtos(): THREE.Object3D[] { return [...PROTO.values()].filter((p): p is Proto => !!p).map((p) => p.inst); }
function pathOf(o: THREE.Object3D, root: THREE.Object3D): number[] {
  const out: number[] = [];
  for (let q: THREE.Object3D | null = o; q && q !== root; q = q.parent) { if (!q.parent) return []; out.unshift(q.parent.children.indexOf(q)); }
  return out;
}
function atPath(root: THREE.Object3D, path: number[]): THREE.Object3D { let o = root; for (const i of path) o = o.children[i]; return o; }
const NAV_GEO = new THREE.SphereGeometry(0.1, 6, 4), NAV_MAT = { L: new THREE.MeshBasicMaterial({ color: 0xff2a20 }), R: new THREE.MeshBasicMaterial({ color: 0x30ff60 }) };
const TINT_MATS = new Map<string, Map<THREE.Material, THREE.Material>>();
/** 外部 GLB 模型：機體來自模型檔，尾焰與航行燈沿用遊戲的效果；F-14 的左右主翼是獨立零件，可依速度後掠 */
function buildFromGltf(def: AircraftDefinition, paintId?: string): AircraftModel | null {
  const key = def.gltf!;
  let pr = PROTO.get(key);
  if (pr === undefined) { pr = prepareGltf(def); if (pr || gltfInstance(key)) PROTO.set(key, pr); }      // 模型還沒載入（背景讀取中）：先不記，下次再試
  if (!pr) return null;
  if ((def as any).noseTip === undefined) (def as any).noseTip = null;
  const inst = pr.inst.clone(true);      // 共用幾何與材質
  // 特別塗裝：材質換成上色的版本（同一種塗裝的材質共用）
  const tint = paintId ? TINTS[paintId] : undefined;
  if (tint) {
    let cache = TINT_MATS.get(key + '|' + paintId); if (!cache) { cache = new Map(); TINT_MATS.set(key + '|' + paintId, cache); }
    inst.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh || m.userData.proxy) return;
      const one = (mat: THREE.Material) => {
        if ((mat as any).userData.glass) return mat;
        let c = cache!.get(mat);
        if (!c) { c = tintMaterial(mat, tint); cache!.set(mat, c); }
        return c;
      };
      m.material = Array.isArray(m.material) ? m.material.map(one) : one(m.material);
    });
  }
  const group = new THREE.Group();
  group.add(inst);
  // 翼尖航行燈
  for (const w of def.visualEffectsAnchors.wingtips) {
    if (def.wingAnimationType === 'variableSweep') break;
    const l = new THREE.Mesh(NAV_GEO, w[0] < 0 ? NAV_MAT.L : NAV_MAT.R);
    l.position.set(w[0], w[1], w[2]); group.add(l);
  }
  const wings = pr.wings.map((w) => atPath(inst, w.path));
  const _q = new THREE.Quaternion(), _Y = new THREE.Vector3(0, 1, 0), wd = pr.wings, maxSweep = pr.maxSweep, minSweep = pr.minSweep;
  const setSweep = (t: number) => { for (let i = 0; i < wings.length; i++) wings[i].quaternion.copy(wd[i].q0).multiply(_q.setFromAxisAngle(_Y, -(minSweep + (maxSweep - minSweep) * clamp(t, 0, 1)) * wd[i].sign)); };
  setSweep(0);
  const surfaces: Surface[] = pr.surfaces.map((x) => { const sf: Surface = { group: atPath(inst, x.path) as THREE.Group, kind: x.kind, side: x.side, axis: x.axis }; if (x.levcon) (sf as any).levcon = true; return sf; });
  const tvc = pr.tvc ? pr.tvc.map((n) => ({ pivot: atPath(inst, n.path), side: n.side, L: n.L })) : null;
  group.scale.setScalar(def.scale);
  const fm = finishModel(def, group, wings, setSweep, surfaces, null, tvc ? { nozzles: tvc, mode: pr.mode } : null);
  if (pr.wingtips) fm.wingtips = pr.wingtips.map((p) => atPath(inst, p));
  if (pr.vapor) fm.vapor = pr.vapor.map((p) => atPath(inst, p));
  if (pr.vapor2) fm.vapor2 = pr.vapor2.map((x) => ({ o: atPath(inst, x.path), kind: x.kind }));
  return fm;
}
/**
 * 第 44.07 版：粗略外形——把整架（看得到的網格）的頂點吸附到格子上合併（格子 = 機身最長尺寸的 1/70，至少 0.2 m），
 *   只留幾百～幾千個面。命中判定（彈孔焦痕的位置）與電漿殼都用它，不再讀原本的模型頂點
 */
function buildProxy(inst: THREE.Object3D): THREE.Mesh | null {
  const inv = new THREE.Matrix4().copy(inst.matrixWorld).invert(), mtx = new THREE.Matrix4();
  const box = new THREE.Box3(), v = new THREE.Vector3();
  const meshes: THREE.Mesh[] = [];
  inst.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh || !m.geometry?.attributes?.position) return; for (let q: THREE.Object3D | null = m; q && q !== inst; q = q.parent) if (!q.visible) return; if ((m.material as any)?.userData?.glass === undefined && !(m.material as any)?.isMeshStandardMaterial) return; meshes.push(m); });
  if (!meshes.length) return null;
  for (const m of meshes) { mtx.multiplyMatrices(inv, m.matrixWorld); const P = m.geometry.attributes.position as THREE.BufferAttribute; for (let i = 0; i < P.count; i += 3) box.expandByPoint(v.fromBufferAttribute(P, i).applyMatrix4(mtx)); }
  const size = box.getSize(new THREE.Vector3()), cell = Math.max(0.2, Math.max(size.x, size.y, size.z) / 70);
  const key = new Map<string, number>(), pos: number[] = [], acc: number[] = [], idx: number[] = [];
  const vid = (p: THREE.Vector3) => { const k = Math.round(p.x / cell) + ',' + Math.round(p.y / cell) + ',' + Math.round(p.z / cell); let i = key.get(k); if (i === undefined) { i = pos.length / 3; key.set(k, i); pos.push(0, 0, 0); acc.push(0); } pos[i * 3] += p.x; pos[i * 3 + 1] += p.y; pos[i * 3 + 2] += p.z; acc[i]++; return i; };
  const tri = new Set<string>(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const m of meshes) {
    mtx.multiplyMatrices(inv, m.matrixWorld);
    const g = m.geometry, P = g.attributes.position as THREE.BufferAttribute, I = g.index, n = I ? I.count : P.count;
    for (let t = 0; t + 2 < n; t += 3) {
      const ia = I ? I.getX(t) : t, ib = I ? I.getX(t + 1) : t + 1, ic = I ? I.getX(t + 2) : t + 2;
      const A = vid(a.fromBufferAttribute(P, ia).applyMatrix4(mtx)), B = vid(b.fromBufferAttribute(P, ib).applyMatrix4(mtx)), C = vid(c.fromBufferAttribute(P, ic).applyMatrix4(mtx));
      if (A === B || B === C || A === C) continue;
      const s = [A, B, C].sort((x, y) => x - y).join(','); if (tri.has(s)) continue; tri.add(s);
      idx.push(A, B, C);
    }
  }
  for (let i = 0; i < acc.length; i++) { pos[i * 3] /= acc[i]; pos[i * 3 + 1] /= acc[i]; pos[i * 3 + 2] /= acc[i]; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals(); geo.computeBoundingBox(); geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
  mesh.name = '__proxy'; mesh.userData.proxy = true; mesh.userData.fxLayer = false; mesh.layers.set(31); mesh.frustumCulled = false; mesh.renderOrder = -999;
  return mesh;
}
/** 共用收尾：尾焰、氣動面與可變後掠翼的動畫（程式建構的模型與外部模型都用這個） */
function finishModel(def: AircraftDefinition, group: THREE.Group, wings: THREE.Object3D[], setSweep: (t: number) => void, surfaces: Surface[], glowMat: THREE.MeshBasicMaterial | null, tvc: { nozzles: TvcNozzle[]; mode: string } | null = null): AircraftModel {
  // ---- 尾焰：每具引擎三層由外而內的柔和焰體（著色器繪製，含激波鑽石）----
  const LAYERS = [{ r: 1, l: 1 }, { r: 0.66, l: 0.82 }, { r: 0.36, l: 0.6 }];
  // F-22：二維噴嘴的扁平焰體、較多較亮的激波鑽石、噴口寬約 1.1 公尺（其他機型維持圓形噴嘴）
  const flat = def.modelAsset === 'f22a';
  const plumeMats = LAYERS.map((_, i) => plumeMaterial(i / 2));
  if (flat) for (const pm of plumeMats) { pm.uniforms.uDia.value = 7.5; pm.uniforms.uDiaGain.value = 1.6; pm.uniforms.uHeat.value = 1; pm.uniforms.uWarm.value = 1; }
  const plumes: { m: THREE.Mesh; r: number; l: number }[] = [];
  def.visualEffectsAnchors.engines.forEach((e, ei) => {
    LAYERS.forEach((L, i) => {
      const m = new THREE.Mesh(flat ? plumeGeometryFlat() : plumeGeometry(), plumeMats[i]);
      const nz = tvc ? tvc.nozzles[ei] : null;
      // 推力向量：尾焰掛在噴嘴的轉軸上（噴口在轉軸後方 L 公尺），跟著噴嘴轉
      if (nz) { m.position.set(0, 0, nz.L + (flat ? 0.02 : 0.1)); nz.pivot.add(m); }
      else { m.position.set(e[0], e[1], e[2] + (flat ? 0.02 : 0.1)); group.add(m); }
      m.visible = false; regFx(m, 5.05); m.frustumCulled = false;      // 第 42.12 版：尾焰依距離換層（原本和煙同為 5，誰先畫看離世界原點多遠）
      plumes.push({ m, r: L.r, l: L.l });
    });
  });
  let tvP = 0, tvR = 0, tvY = 0;
  const flatW = flat ? 1.12 : 1;

  return {
    group,
    setSweep: wings.length ? setSweep : undefined,
    flameLen: 1, flameAlpha: 1,
    update(s, _dt, time) {
      if (!s) return;
      if (wings.length) setSweep(s.sweep);
      // 氣動面依操縱輸入偏轉：拉桿 → 尾翼後緣上翹；滾轉 → 副翼與尾翼差動；偏航 → 垂尾轉動；鴨翼與尾翼反向
      for (const sf of surfaces) {
        let ang = 0;
        if (sf.kind === 'elev') ang = -(s.ctlPitch * 18 + sf.side * s.ctlRoll * 8);
        else if (sf.kind === 'canard') ang = (sf as any).levcon
          ? (s.ctlPitch > 0 ? s.ctlPitch * 30 : s.ctlPitch * 10) + sf.side * s.ctlRoll * 6      // LEVCON：拉桿 → 前端往下垂（最多 30°），推桿 → 往上 10°；滾轉時左右差動
          : s.ctlPitch * 14;
        else if (sf.kind === 'ail') ang = -(sf.side * s.ctlRoll * 24);
        else ang = s.ctlYaw * 24;       // 偏航：方向舵後緣朝轉向的一側偏
        sf.group.quaternion.setFromAxisAngle(sf.axis, ang * DEG);
      }
      // 推力向量：拉桿 → 噴口往上（把機尾往下壓、機頭抬起）最多 20°；Su-57 另有左右（偏航）15°、左右噴嘴上下差動（滾轉）10°
      if (tvc) {
        const k = Math.min(1, _dt * 9);
        tvP += (s.ctlPitch - tvP) * k; tvR += (s.ctlRoll - tvR) * k; tvY += (s.ctlYaw - tvY) * k;
        for (const nz of tvc.nozzles) {
          if (tvc.mode === 'pitch') {
            // 第 41.45 版：F-22 二維噴嘴。之前整段剛體旋轉，轉動時根部露出破洞，而且從機尾後上方幾乎看不出來；
            //   改成剪切：越往噴口越往上（下）偏，根部不動、噴口最多偏 20°。拉桿一半就有約 15°（反應更明顯）
            const a = clamp(tvP * 1.5, -1, 1) * 20 * DEG, k = Math.tan(a), q = nz.pivot.position, M = nz.pivot.matrix;
            nz.pivot.matrixAutoUpdate = false;
            M.set(1, 0, 0, q.x, 0, 1, k, q.y, 0, 0, 1, q.z, 0, 0, 0, 1);
            nz.pivot.matrixWorldNeedsUpdate = true;
            continue;
          }
          const up = tvc.mode === '3d' ? tvP * 18 + nz.side * tvR * 10 : tvP * 20;
          const yaw = tvc.mode === '3d' ? tvY * 15 : 0;
          nz.pivot.rotation.set(-clamp(up, -20, 20) * DEG, yaw * DEG, 0);
        }
      }
      // 後燃器點燃是一段過程：焰體先在噴口膨脹，再拉長收束；沒開後燃器時只有一小段淡藍色的熱氣
      const ab = clamp(s.abVis, 0, 1), fl = this.flameLen ?? 1, fa = this.flameAlpha ?? 1;
      const dry = 1.2 + s.throttle * 2.4;
      const len = dry + Math.max(0, 11 * fl - dry) * Math.pow(ab, 1.25);
      const rad = (1.05 + 0.3 * ab) * (1 + 0.45 * Math.sin(Math.PI * ab));
      const vis = s.throttle > 0.12 || ab > 0.02;
      for (const pm of plumeMats) { pm.uniforms.uAb.value = ab; pm.uniforms.uTime.value = time; pm.uniforms.uAlpha.value = fa * (0.35 + 0.65 * Math.max(ab, s.throttle * 0.6)); }
      // F-22：焰體比較短而集中（二維噴嘴）、靠近噴口不膨脹；寬度依噴口
      const fr = flat ? (0.95 + 0.25 * ab) * flatW : rad, fl2 = flat ? 0.85 : 1;
      for (const pl of plumes) { pl.m.visible = vis; pl.m.scale.set(fr * pl.r, fr * pl.r, len * pl.l * fl2); }
      // 噴嘴內的燃燒室：推力越大越亮，後燃器時白熱
      if (glowMat) { const k2 = Math.max(s.throttle * 0.35, ab); glowMat.color.setRGB(lerp(0.2, 1, k2), lerp(0.07, 0.72, k2 * k2), lerp(0.03, 0.42, k2 * k2 * k2)); }
    },
  };
}
