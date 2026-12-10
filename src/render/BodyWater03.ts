import * as THREE from 'three';
import { WLEV, WLEV_HALF, WLEV_CG, wlevCell } from '../world/d03Wlev';

/**
 * 46.42：主地圖內陸水面（河的上游段、湖、池、埤塘、攔河堰上游）的網格。資料見 world/d03Wlev.ts。
 *   每 16 × 16 塊（12.8 km）一個網格；塊內（40 × 40 格）用四分樹合併：整個方塊都有水而且水面同高（湖、埤塘）就畫成一片，
 *   否則往下分，最小 2 × 2 格（40 m，邊上可能 1 × 2）一片，四個角取周圍格子的最低水面（不會高出岸）。
 *   材質用水庫的湖面材質（Reservoirs03.lakeMat）。地形在水面範圍內由海岸距離場逐像素裁掉，只有洞裡看得到這層。
 */
export class BodyWater03 {
  group = new THREE.Group();
  quads = 0;
  constructor(mat: THREE.Material) {
    this.group.name = 'bodyWater03';
    const W = WLEV; if (!W.ready) return;
    const T = W.T, G = 16, nc = Math.ceil(W.nt / G);
    for (let cj = 0; cj < nc; cj++) for (let ci = 0; ci < nc; ci++) {
      const pos: number[] = [];
      for (let tj = cj * G; tj < Math.min(W.nt, (cj + 1) * G); tj++) for (let ti = ci * G; ti < Math.min(W.nt, (ci + 1) * G); ti++) {
        if (W.idx[tj * W.nt + ti] < 0) continue;
        this.node(pos, ti * T, tj * T, T, T);
      }
      if (!pos.length) continue;
      const g = new THREE.BufferGeometry(), nn = new Float32Array(pos.length); for (let k = 1; k < nn.length; k += 3) nn[k] = 1;
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nn, 3)); g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mat); m.name = 'bodyWater'; m.layers.enable(2); m.matrixAutoUpdate = false; this.group.add(m);
    }
  }
  /** (i0, j0) 起、nw × nh 格的方塊 */
  private node(pos: number[], i0: number, j0: number, nw: number, nh: number) {
    let any = false, all = true, v0 = NaN, flat = true;
    for (let j = j0; j < j0 + nh; j++) for (let i = i0; i < i0 + nw; i++) {
      const v = wlevCell(i, j);
      if (v === v) { any = true; if (v0 !== v0) v0 = v; else if (v !== v0) flat = false; } else all = false;
    }
    if (!any) return;
    if (all && flat) { this.quad(pos, i0, j0, nw, nh, v0, v0, v0, v0); return; }
    if (nw <= 2 && nh <= 2) {
      // 四個角：角周圍（2 × 2 格）的最低水面；缺的用這片的最低
      let mn = Infinity; for (let j = j0; j < j0 + nh; j++) for (let i = i0; i < i0 + nw; i++) { const v = wlevCell(i, j); if (v === v && v < mn) mn = v; }
      const c = (ci: number, cj: number) => { let m = Infinity; for (const [di, dj] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) { const v = wlevCell(ci + di, cj + dj); if (v === v && v < m) m = v; } return m === Infinity ? mn : m; };
      this.quad(pos, i0, j0, nw, nh, c(i0, j0), c(i0 + nw, j0), c(i0, j0 + nh), c(i0 + nw, j0 + nh));
      return;
    }
    const hw = nw >> 1, hh = nh >> 1;
    if (hw && hh) { this.node(pos, i0, j0, hw, hh); this.node(pos, i0 + hw, j0, nw - hw, hh); this.node(pos, i0, j0 + hh, hw, nh - hh); this.node(pos, i0 + hw, j0 + hh, nw - hw, nh - hh); }
    else if (hw) { this.node(pos, i0, j0, hw, nh); this.node(pos, i0 + hw, j0, nw - hw, nh); }
    else { this.node(pos, i0, j0, nw, hh); this.node(pos, i0, j0 + hh, nw, nh - hh); }
  }
  private quad(pos: number[], i0: number, j0: number, nw: number, nh: number, a: number, b: number, c: number, d: number) {
    const x0 = -WLEV_HALF + i0 * WLEV_CG, z0 = -WLEV_HALF + j0 * WLEV_CG, x1 = x0 + nw * WLEV_CG, z1 = z0 + nh * WLEV_CG;
    pos.push(x0, a, z0, x0, c, z1, x1, b, z0, x1, b, z0, x0, c, z1, x1, d, z1);
    this.quads++;
  }
}
