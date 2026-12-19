import * as THREE from 'three';
import { F32 } from './f32';
import { SLICE } from './slice';
import { OCOAST, outerCoastDist } from '../world/d03OuterCoast';
import { OWAT, outerInlandDist, owatAt } from '../world/d03OuterWater';
import { terrainHeightSigned, visualHeight } from '../world/terrain';
import { burnGroundPatch } from '../world/treeBurn';

/**
 * 46.19：外圈（本體 ±64.8 km 以外）的護岸。外圈地形在真實海岸線（d03OuterCoast）逐像素切掉海側，切口下面是空的；
 *   沿岸線畫和本體一樣的斜護岸（水平 1.1 : 垂直 1、牆腳最多往外 7.7 m），從牆頂（岸邊地面）到水面下 4 m。
 *   水面那一側用距離場判斷（岸線折線的方向不固定）。灰白水泥／石砌、貼近水面偏暗；
 *   高的岸（ROG：蘇澳港南側山壁上一片片灰白的斜牆）5 m 以上漸變成暗色岩壁。
 */
export class OuterCoastWalls {
  group = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  /** 47.18：分段建的進度 0～1 */
  prog = 0;
  /** inland：46.44 外圈內陸水（河、湖、池）的岸壁，牆腳在該處水面下 4 m（沒有水面網格的地方是海面 0 m） */
  private prep: (m: THREE.Material) => void; private inland: boolean;
  /** 47.18：defer＝true 時建構子不建，改由 buildSliced 分段建（見 BodyWater03.buildSliced）；結果和一次建完一樣 */
  constructor(prep: (m: THREE.Material) => void, inland = false, defer = false) {
    this.group.name = inland ? 'outerInlandWalls03' : 'outerCoastWalls03';
    this.prep = prep; this.inland = inland;
    if (defer) return;
    for (const _ of this.steps()) { /* 一次建完 */ }
  }
  async buildSliced(alive: () => boolean): Promise<void> {
    let t0 = performance.now();
    for (const _ of this.steps()) {
      if (performance.now() - t0 < SLICE.ms) continue;
      await new Promise<void>((r) => setTimeout(r, 0)); t0 = performance.now();
      if (!alive()) return;      // 還沒建網格：沒有東西要釋放
    }
  }
  /** 每 32 條岸線一步，最後一步建網格 */
  private *steps(): Generator<void> {
    const prep = this.prep, inland = this.inland;
    if (inland ? !OWAT.ready : !OCOAST.ready) return;
    const SRC = inland ? OWAT.lines : OCOAST.lines, DIST = inland ? outerInlandDist : outerCoastDist;
    const wy = (x: number, z: number, nx: number, nz: number) => { if (!inland) return 0; let m = Infinity;
      for (const d of [6, 18, 36]) { const v = owatAt(x + nx * d, z + nz * d); if (v === v && v < m) m = v; } return m === Infinity ? 0 : m; };
    let BOT = -4; const SLOPE_H = 7, K = 1.1, ny = 1 / Math.hypot(1, K), kh = K / Math.hypot(1, K);
    const pos = new F32(), nor = new F32(), col = new F32();      // 46.48（記憶體）
    let rock = false;
    const push = (x: number, y: number, z: number, nx: number, nz: number, c: number) => { pos.push(x, y, z); nor.push(nx * kh, ny, nz * kh); if (rock) { if (inland) col.push(c * 0.78, c * 0.92, c * 0.6); else col.push(c * 0.46, c * 0.46, c * 0.38); } else col.push(c, c, c); };      // 46.50：河谷的高岸是長滿植物的土坡，不是黑色岩壁（46.49 接河後外圈水位降低，黑帶露出更多）
    let nLine = 0;
    for (const L of SRC) {
      if (++nLine % 32 === 0) { this.prog = nLine / SRC.length; yield; }
      const n = L.length / 2; if (n < 2) continue;
      const Y = new Float32Array(n);
      for (let k = 0; k < n; k++) Y[k] = visualHeight(terrainHeightSigned(L[k * 2], L[k * 2 + 1]));
      for (let k = 1; k < n; k++) {
        const ax = L[k * 2 - 2], az = L[k * 2 - 1], x = L[k * 2], z = L[k * 2 + 1], py = Y[k - 1], y = Y[k];
        const dx = x - ax, dz = z - az, l = Math.hypot(dx, dz) || 1;
        let nx = dz / l, nz = -dx / l;
        const mx = (ax + x) / 2, mz = (az + z) / 2;
        if (DIST(mx + nx * 12, mz + nz * 12) > DIST(mx - nx * 12, mz - nz * 12)) { nx = -nx; nz = -nz; }      // 法線朝水面
        const W0 = wy(mx, mz, nx, nz);
        if (Math.max(py, y) <= W0 + 0.15) continue;
        BOT = W0 - 4;
        rock = Math.max(py, y) > W0 + 7;      // 高岸（山壁直接入海）：暗色岩壁，不是水泥護岸（ROG 第二輪：蘇澳南側一段段灰米色斜面）
        const e0 = K * Math.min(Math.max(0, py - BOT), SLOPE_H), e1 = K * Math.min(Math.max(0, y - BOT), SLOPE_H);
        push(ax, py + 0.05, az, nx, nz, 0.95); push(ax + nx * e0, BOT, az + nz * e0, nx, nz, 0.75); push(x, y + 0.05, z, nx, nz, 0.95);
        push(x, y + 0.05, z, nx, nz, 0.95); push(ax + nx * e0, BOT, az + nz * e0, nx, nz, 0.75); push(x + nx * e1, BOT, z + nz * e1, nx, nz, 0.75);
      }
    }
    this.prog = 1;
    if (!pos.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos.done(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor.done(), 3));
    g.setAttribute('color', new THREE.BufferAttribute(col.done(), 3));
    g.computeBoundingSphere();
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = 'varying vec2 vWallXZ; varying float vWallY;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWallXZ = position.xz; vWallY = position.y;');
      sh.fragmentShader = 'varying vec2 vWallXZ; varying float vWallY;\n' + sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_HEMI_LIGHTS > 0
        { vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz); reflectedLight.indirectDiffuse += 1.6 * getHemisphereLightIrradiance(hemisphereLights[0], upV) * BRDF_Lambert(material.diffuseColor); }
        #endif`).replace('#include <color_fragment>',
        '#include <color_fragment>\n { float sN = fract(sin(dot(floor(vWallXZ / 3.0), vec2(12.9898, 78.233))) * 43758.5453); diffuseColor.rgb *= vec3(0.5, 0.49, 0.47) * (0.9 + 0.18 * sN) * mix(0.55, 1.0, smoothstep(0.2, 2.2, vWallY)); }');
      burnGroundPatch(sh);      // 46.xx：核爆焦土（world/treeBurn.ts）
    };
    m.toneMapped = false; prep(m);
    this.mesh = new THREE.Mesh(g, m); this.mesh.name = inland ? 'outerInlandWall03' : 'outerCoastWall03'; this.mesh.layers.enable(2);
    this.mesh.matrixAutoUpdate = false; this.mesh.updateMatrix();
    this.group.add(this.mesh);
  }
  dispose() { if (this.mesh) { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh = null; } }
}
