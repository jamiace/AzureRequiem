import * as THREE from 'three';
import { groundHeight } from '../world/terrain';
import { MeshCollider, structAdd } from '../world/meshCollider';
import { U_D3LAMP } from './d03Tex';
import { EXTRA_TOP } from './Buildings';
import { BLD_HK } from '../world/bldScale';

/**
 * 46.17（使用者：新竹巨蛋要做）：竹北「新竹縣立體育館」（俗稱竹北巨蛋，2005 年啟用，室內 8,000 席）。
 *   新竹市的「新竹小巨蛋」仍在規劃、還沒有場址，所以「新竹巨蛋」做的是這一座。
 *   位置與外形：Overture Maps（OSM，ODbL）建築外形 aa7cd25c（class stadium）的最小外接矩形 → 遊戲座標中心 (-78557, 79654)、
 *     長軸 230 m × 短軸 194 m（遊戲；真實約 115 × 97 m），長軸方位 -17°。
 *   高度查不到公開數據：【提案】外牆 11 m、屋頂中央 38 m（47.20 起 × BLD_HK＝22、76 m）。外形：橢圓平面＋圓頂狀金屬屋頂、外牆深色玻璃帶，夜間玻璃帶亮燈。
 *   原本 Overture 的同一棟方塊建築由 Buildings.LANDMARK_SKIP 跳過（座標同上）。
 */
export const HSINCHU_DOME = { cx: -78557.4, cz: 79654.3, a: 230.2 / 2, b: 194.3 / 2, ang: -16.99 * Math.PI / 180, wallH: 11 * BLD_HK, peak: 38 * BLD_HK };      // 47.20（導演：建築高度全都配合地形倍率）：× BLD_HK

export class HsinchuDome03 {
  readonly group = new THREE.Group();
  constructor(prep: (m: THREE.MeshLambertMaterial) => void) {
    const { cx, cz, a, b, ang, wallH, peak } = HSINCHU_DOME;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const P = (u: number, v: number, y: number) => [cx + u * ca - v * sa, y, cz + u * sa + v * ca];
    const N = 72, RINGS = 14;
    let gy = Infinity;
    for (let k = 0; k < N; k++) { const t = k / N * Math.PI * 2; const p = P(Math.cos(t) * a, Math.sin(t) * b, 0); gy = Math.min(gy, groundHeight(p[0], p[2])); }
    gy = Math.min(gy, groundHeight(cx, cz));
    const base = gy - 3, top = gy + wallH;
    // 外牆（玻璃帶）
    const wp: number[] = [], wn: number[] = [], wuv: number[] = [], wi: number[] = [];
    for (let k = 0; k <= N; k++) {
      const t = k / N * Math.PI * 2, u = Math.cos(t) * a, v = Math.sin(t) * b;
      const nu = Math.cos(t) / a, nv = Math.sin(t) / b, nl = Math.hypot(nu, nv);
      const nx = (nu * ca - nv * sa) / nl, nz = (nu * sa + nv * ca) / nl;
      wp.push(...P(u, v, base), ...P(u, v, top)); wn.push(nx, 0, nz, nx, 0, nz); wuv.push(k / N, 0, k / N, 1);
      if (k < N) { const i = k * 2; wi.push(i, i + 2, i + 1, i + 1, i + 2, i + 3); }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3)); wg.setAttribute('normal', new THREE.Float32BufferAttribute(wn, 3)); wg.setAttribute('uv', new THREE.Float32BufferAttribute(wuv, 2)); wg.setIndex(wi);
    // 屋頂：橢圓圓頂 y = top + (peak - wallH)·(1 - r²)^0.62，屋簷外挑 3%
    const rp: number[] = [], ri: number[] = [], OV = 1.03, rise = peak - wallH;
    for (let j = 0; j <= RINGS; j++) {
      const r = 1 - j / RINGS, hgt = top + rise * Math.pow(Math.max(0, 1 - r * r), 0.62) - (j === 0 ? 0.6 : 0);
      for (let k = 0; k <= N; k++) { const t = k / N * Math.PI * 2; rp.push(...P(Math.cos(t) * a * r * OV, Math.sin(t) * b * r * OV, hgt)); }
    }
    for (let j = 0; j < RINGS; j++) for (let k = 0; k < N; k++) { const i = j * (N + 1) + k, n = i + N + 1; ri.push(i, n, i + 1, i + 1, n, n + 1); }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setIndex(ri);
    rg.computeVertexNormals();
    // 繞向：確認屋頂法線朝上（否則翻面）
    if (rg.getAttribute('normal').getY(((RINGS - 1) * (N + 1))) < 0) { for (let q = 0; q < ri.length; q += 3) { const t = ri[q + 1]; ri[q + 1] = ri[q + 2]; ri[q + 2] = t; } rg.setIndex(ri); rg.computeVertexNormals(); }

    const roofM = new THREE.MeshLambertMaterial({ color: 0x8e979f });      // 46.18b（ROG：白天整片白、看不出結構）：壓暗
    roofM.onBeforeCompile = (sh) => {
      sh.vertexShader = 'varying vec3 vRW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vRW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'varying vec3 vRW;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        // 屋頂：放射狀的鋼骨肋（48 條）與同心環（金屬板接縫）【提案】，依像素大小淡出
        { vec2 d = vRW.xz - vec2(${cx.toFixed(1)}, ${cz.toFixed(1)});
          float a = atan(d.y, d.x) / 6.2832 * 48.0, r = length(d) / 14.0;
          float fa = fwidth(a), fr = fwidth(r);
          float rib = smoothstep(0.0, max(fa, 0.04), abs(fract(a) - 0.5) - 0.42) * (1.0 - smoothstep(0.2, 0.6, fa));
          float ring = smoothstep(0.0, max(fr, 0.03), abs(fract(r) - 0.5) - 0.45) * (1.0 - smoothstep(0.2, 0.6, fr));
          diffuseColor.rgb *= 1.0 - 0.22 * max(rib, ring * 0.7); }`);
    };
    prep(roofM);
    const wallM = new THREE.MeshLambertMaterial({ color: 0x55636f, side: THREE.DoubleSide });
    wallM.onBeforeCompile = (sh) => {
      sh.uniforms.uD3Lamp = U_D3LAMP;
      sh.vertexShader = 'varying vec2 vHU;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vHU = uv;');
      sh.fragmentShader = 'uniform float uD3Lamp; varying vec2 vHU;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // 玻璃帶：地面上 3.5～9 m（v 0.48～0.92），直向窗框每 1/180 圈【提案】；夜間暖白燈光
        { float y = vHU.y * 14.0; float band = step(6.5, y) * step(y, 12.0);
          float mull = step(0.12, fract(vHU.x * 180.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.38, 0.45), band * mull);
          totalEmissiveRadiance += vec3(1.0, 0.86, 0.66) * 0.9 * band * mull * uD3Lamp; }`);
    };
    prep(wallM);
    const wall = new THREE.Mesh(wg, wallM); wall.name = 'hsinchuDomeWall';
    const roof = new THREE.Mesh(rg, roofM); roof.name = 'hsinchuDomeRoof';
    this.group.add(wall, roof);
    this.group.updateMatrixWorld(true);
    const col = new MeshCollider([{ g: rg }, { g: wg }], 3);
    structAdd(col.bb[0], col.bb[1], col.bb[2], col.bb[3], col.maxY);
    EXTRA_TOP.push((x, z, y) => (x < col.bb[0] || x >= col.bb[2] || z < col.bb[1] || z >= col.bb[3]) ? 0 : Math.max(0, col.at(x, z, y ?? Infinity)));
  }
  dispose() { EXTRA_TOP.length = 0; }
}
