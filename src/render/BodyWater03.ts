import * as THREE from 'three';
import { F32 } from './f32';
import { SLICE } from './slice';
import { WLEV, WLEV_HALF, WLEV_CG, wlevCell } from '../world/d03Wlev';
import { OWAT, OWAT_HALF, owatCell } from '../world/d03OuterWater';
import { mouthIn, seaAttr } from '../world/d03Mouth';

interface WaterGrid { nt: number; T: number; cg: number; half: number; has: (ti: number, tj: number) => boolean; cell: (i: number, j: number) => number }

/**
 * 46.42：主地圖內陸水面（河的上游段、湖、池、埤塘、攔河堰上游）的網格。資料見 world/d03Wlev.ts。
 *   46.44：外圈的河、湖、池、埤塘也用這個（world/d03OuterWater.ts，24 m 格、96 格一塊、每 6 × 6 塊一個網格）。
 *   每 16 × 16 塊（12.8 km）一個網格；塊內（40 × 40 格）用四分樹合併：整個方塊都有水而且水面同高（湖、埤塘）就畫成一片，
 *   否則往下分，最小 2 × 2 格（40 m，邊上可能 1 × 2）一片，四個角取周圍格子的最低水面（不會高出岸）。
 *   材質用水庫的湖面材質（Reservoirs03.lakeMat）。地形在水面範圍內由海岸距離場逐像素裁掉，只有洞裡看得到這層。
 */
export class BodyWater03 {
  group = new THREE.Group();
  quads = 0;
  /** 47.18：分段建的進度 0～1 */
  prog = 0;
  private wg: WaterGrid;
  /** which：'body' 主地圖（d03_wlev.bin，20 m 格、40 格一塊）、'outer' 外圈（d03_owat.bin，24 m 格、96 格一塊） */
  private mat: THREE.Material; private which: 'body' | 'outer';
  /**
   * 47.18（ROG 冷開逐幀紀錄：開機預熱第三關收尾時主執行緒一次卡 20 秒，其中外圈內陸水面約 11 秒、主地圖內陸水面約 5 秒，都在同一個工作裡同步建完）：
   *   defer＝true 時建構子不建網格，改由 buildSliced 分段建（每段約 budget 毫秒、讓出主執行緒）；建出來的網格和一次建完完全一樣（同樣的順序、同樣的四分樹）
   */
  constructor(mat: THREE.Material, which: 'body' | 'outer' = 'body', defer = false) {
    this.group.name = which === 'body' ? 'bodyWater03' : 'outerWater03';
    this.mat = mat; this.which = which;
    this.wg = which === 'body'
      ? { nt: WLEV.nt, T: WLEV.T, cg: WLEV_CG, half: WLEV_HALF, has: (ti, tj) => WLEV.idx[tj * WLEV.nt + ti] >= 0, cell: wlevCell }
      : { nt: OWAT.N, T: OWAT.PX, cg: OWAT.T / OWAT.PX, half: OWAT_HALF, has: (ti, tj) => OWAT.idx[tj * OWAT.N + ti] >= 0, cell: owatCell };
    if (defer) return;
    for (const _ of this.steps()) { /* 一次建完 */ }
  }
  /** 分段建：alive() 為 false（已離開第三關、這組被丟掉）就停下、釋放已建的幾何 */
  async buildSliced(alive: () => boolean): Promise<void> {
    let t0 = performance.now();
    for (const _ of this.steps()) {
      if (performance.now() - t0 < SLICE.ms) continue;
      await new Promise<void>((r) => setTimeout(r, 0)); t0 = performance.now();
      if (!alive()) { this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.geometry) m.geometry.dispose(); }); this.group.clear(); return; }
    }
  }
  /** 一個網格（G × G 塊）一步 */
  private *steps(): Generator<void> {
    const which = this.which, mat = this.mat;
    if (which === 'body' ? !WLEV.ready : !OWAT.ready) return;
    const W = this.wg, T = W.T, G = which === 'body' ? 16 : 6, nc = Math.ceil(W.nt / G);
    for (let cj = 0; cj < nc; cj++) for (let ci = 0; ci < nc; ci++) {
      this.prog = (cj * nc + ci) / (nc * nc);
      const pos = new F32();      // 46.48（記憶體）
      for (let tj = cj * G; tj < Math.min(W.nt, (cj + 1) * G); tj++) for (let ti = ci * G; ti < Math.min(W.nt, (ci + 1) * G); ti++) {
        if (!W.has(ti, tj)) continue;
        this.node(pos, ti * T, tj * T, T, T);
      }
      if (!pos.length) { yield; continue; }
      const g = new THREE.BufferGeometry(), nn = new Float32Array(pos.length); for (let k = 1; k < nn.length; k += 3) nn[k] = 1;
      const pa = pos.done(); g.setAttribute('position', new THREE.BufferAttribute(pa, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nn, 3)); g.computeBoundingSphere();
      g.setAttribute('aSea', new THREE.BufferAttribute(seaAttr(pa), 1));      // 46.50：河口往海漸變
      const m = new THREE.Mesh(g, mat); m.name = which === 'body' ? 'bodyWater' : 'outerWater'; m.layers.enable(2); m.matrixAutoUpdate = false; this.group.add(m);
      yield;
    }
    this.prog = 1;
  }
  /** (i0, j0) 起、nw × nh 格的方塊 */
  private node(pos: F32, i0: number, j0: number, nw: number, nh: number) {
    let any = false, all = true, v0 = NaN, flat = true;
    for (let j = j0; j < j0 + nh; j++) for (let i = i0; i < i0 + nw; i++) {
      const v = this.wg.cell(i, j);
      if (v === v) { any = true; if (v0 !== v0) v0 = v; else if (v !== v0) flat = false; } else all = false;
    }
    if (!any) return;
    // 46.50：河口漸變範圍內的大方塊切細（頂點太稀，漸變會變成斜的色塊）
    const cg = this.wg.cg, mx0 = -this.wg.half + i0 * cg, mz0 = -this.wg.half + j0 * cg;
    if (all && flat && nw * cg > 100 && mouthIn(mx0, mz0, mx0 + nw * cg, mz0 + nh * cg)) flat = false;
    if (all && flat) { this.quad(pos, i0, j0, nw, nh, v0, v0, v0, v0); return; }
    if (nw <= 2 && nh <= 2) {
      // 四個角：角周圍（2 × 2 格）的最低水面；缺的用這片的最低
      let mn = Infinity; for (let j = j0; j < j0 + nh; j++) for (let i = i0; i < i0 + nw; i++) { const v = this.wg.cell(i, j); if (v === v && v < mn) mn = v; }
      const c = (ci: number, cj: number) => { let m = Infinity; for (const [di, dj] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) { const v = this.wg.cell(ci + di, cj + dj); if (v === v && v < m) m = v; } return m === Infinity ? mn : m; };
      this.quad(pos, i0, j0, nw, nh, c(i0, j0), c(i0 + nw, j0), c(i0, j0 + nh), c(i0 + nw, j0 + nh));
      return;
    }
    const hw = nw >> 1, hh = nh >> 1;
    if (hw && hh) { this.node(pos, i0, j0, hw, hh); this.node(pos, i0 + hw, j0, nw - hw, hh); this.node(pos, i0, j0 + hh, hw, nh - hh); this.node(pos, i0 + hw, j0 + hh, nw - hw, nh - hh); }
    else if (hw) { this.node(pos, i0, j0, hw, nh); this.node(pos, i0 + hw, j0, nw - hw, nh); }
    else { this.node(pos, i0, j0, nw, hh); this.node(pos, i0, j0 + hh, nw, nh - hh); }
  }
  private quad(pos: F32, i0: number, j0: number, nw: number, nh: number, a: number, b: number, c: number, d: number) {
    const cg = this.wg.cg, x0 = -this.wg.half + i0 * cg, z0 = -this.wg.half + j0 * cg, x1 = x0 + nw * cg, z1 = z0 + nh * cg;
    pos.push(x0, a, z0, x0, c, z1, x1, b, z0, x1, b, z0, x0, c, z1, x1, d, z1);
    this.quads++;
  }
}
