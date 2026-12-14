import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { terrainHeightSigned, visualHeight } from '../world/terrain';
import { structAdd } from '../world/meshCollider';
import { outerCoastDist } from '../world/d03OuterCoast';
import { PORT_BW_LINES, PORT_BW_POLYS, PORT_PIER_LINES, PORT_PIER_POLYS, PORT_YARDS, PORT_CRANES } from '../world/d03Ports';
import { craneGeometry, containerYard, box, rod, PORT_K, CRANE_K } from './Port03';
import { PORT_MASTS, PORT_LCRANES } from '../world/d03PortMasts';
import { PORTLIGHT_GLSL, portLightUniforms } from '../world/d03PortLight';
import { insideBuilding, EXTRA_TOP } from './Buildings';
import { U_D3LAMP } from './d03Tex';

/**
 * 46.19（導演：港口要做到基隆、蘇澳、南寮、烏石、永安、台北港等級）：外圈（本體 ±64.8 km 以外）的港口設施。資料見 tools/d03_outer/ports.py。
 *   - 防波堤：線 → 梯形斷面的堤（堤頂寬 12 m、高出海面 6 m、腳寬 36 m、水下 5 m；遊戲尺寸），斜面是消波塊（灰、塊狀明暗）；面 → 堤頂平台＋側壁。
 *   - 碼頭棧橋：線 → 8 m 寬的橋面（海面上 3 m）＋每 12 m 一對樁；面 → 平台（3.2 m）＋側壁。
 *   - 貨櫃場：和台北港（Port03）同一套堆疊模型（containerYard），每格依地面高度分組；壓到建築或離岸 12 m 內的格位不放。
 *   - 岸橋：Port03 同一個模型，吊臂朝水面；夜間燈頭。
 *   碰撞：8 m 一格的頂部高度表（EXTRA_TOP），岸橋、貨櫃、堤、棧橋都畫進去。
 */
/** 46.28：門座起重機（一般貨物碼頭）：門架 10 m 寬、旋轉機房、A 字架、斜吊臂伸向水面（局部 +z），約 38 m 高 */
function portalCraneGeometry(): THREE.BufferGeometry {
  const W = 0xe6e3da, B = 0x2d5f9a, G = 0x55585c, p: THREE.BufferGeometry[] = [];
  for (const x of [-4.6, 4.6]) for (const z of [-4.6, 4.6]) p.push(box(1.3, 10, 1.3, x, 5, z, B));
  for (const z of [-4.6, 4.6]) p.push(box(10.5, 1.4, 1.4, 0, 10, z, B));
  for (const x of [-4.6, 4.6]) p.push(box(1.4, 1.4, 10.5, x, 10, 0, B));
  p.push(box(3.2, 3, 3.2, 0, 12, 0, G));                                   // 回轉座
  p.push(box(7, 6, 9, 0, 16.5, -1.5, W));                                    // 機房
  p.push(box(5, 2.4, 4, 0, 14.5, -7, G));                                    // 配重
  p.push(box(3.4, 2.6, 3, 0, 18, 4.4, W));                                   // 駕駛室
  for (const x of [-1.6, 1.6]) p.push(rod(x, 19.5, -3, x * 0.4, 30, 0, 0.9, W));      // A 字架
  for (const x of [-1.6, 1.6]) p.push(rod(x, 19.5, 2.5, x * 0.4, 30, 0, 0.9, W));
  for (const x of [-1.1, 1.1]) p.push(rod(x, 19.5, 3, x * 0.5, 38, 34, 1.0, W));     // 吊臂（往水面斜上）
  p.push(rod(0, 30, 0, 0, 38, 34, 0.35, G));                                 // 拉索
  p.push(rod(0, 38, 34, 0, 26, 34, 0.25, G));                                // 吊鉤鋼索
  p.push(box(1.6, 1.2, 1.6, 0, 25.5, 34, 0xc9a227));                         // 吊鉤
  return mergeGeometries(p)!;
}
const C = 8;
export class Ports03 {
  group = new THREE.Group();
  private top = new Map<number, number>();
  counts = { bw: 0, piers: 0, cranes: 0, containers: 0, lcranes: 0, masts: 0 };
  constructor(prep: (m: THREE.Material) => void, low: boolean) {
    this.group.name = 'ports03';
    const key = (i: number, j: number) => (i + 40000) * 80000 + (j + 40000);
    const put = (x: number, z: number, y: number) => { const k = key(Math.floor(x / C), Math.floor(z / C)), o = this.top.get(k); if (o === undefined || y > o) this.top.set(k, y); };
    const rect = (x: number, z: number, hw: number, hd: number, yaw: number, top: number) => {
      const c = Math.cos(yaw), s = Math.sin(yaw), r = Math.hypot(hw, hd);
      for (let gz = Math.floor((z - r) / C); gz <= Math.floor((z + r) / C); gz++) for (let gx = Math.floor((x - r) / C); gx <= Math.floor((x + r) / C); gx++) {
        const dx = (gx + 0.5) * C - x, dz = (gz + 0.5) * C - z, u = dx * c + dz * s, v = -dx * s + dz * c;
        if (Math.abs(u) <= hw + C * 0.5 && Math.abs(v) <= hd + C * 0.5) put((gx + 0.5) * C, (gz + 0.5) * C, top);
      }
      structAdd(x - r, z - r, x + r, z + r, top);
    };
    const seg = (ax: number, az: number, bx: number, bz: number, hw: number, top: number) => {
      const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 4));
      for (let k = 0; k <= n; k++) { const x = ax + (bx - ax) * k / n, z = az + (bz - az) * k / n; for (let w = -hw; w <= hw; w += 4) put(x + (az - bz) / (L || 1) * w, z + (bx - ax) / (L || 1) * w, top); }
      structAdd(Math.min(ax, bx) - hw, Math.min(az, bz) - hw, Math.max(ax, bx) + hw, Math.max(az, bz) + hw, top);
    };
    const poly = (p: number[], top: number) => {
      let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; const n = p.length / 2;
      for (let k = 0; k < n; k++) { x0 = Math.min(x0, p[k * 2]); x1 = Math.max(x1, p[k * 2]); z0 = Math.min(z0, p[k * 2 + 1]); z1 = Math.max(z1, p[k * 2 + 1]); }
      for (let gz = Math.floor(z0 / C); gz <= Math.floor(z1 / C); gz++) for (let gx = Math.floor(x0 / C); gx <= Math.floor(x1 / C); gx++) {
        const x = (gx + 0.5) * C, z = (gz + 0.5) * C; let ins = false;
        for (let a = 0, b = n - 1; a < n; b = a++) { const za = p[a * 2 + 1], zb = p[b * 2 + 1]; if ((za > z) !== (zb > z) && x < p[a * 2] + (p[b * 2] - p[a * 2]) * (z - za) / (zb - za)) ins = !ins; }
        if (ins) put(x, z, top);
      }
      structAdd(x0, z0, x1, z1, top);
    };
    // ---- 防波堤、棧橋（一個合併的模型，頂點色 × 著色器的塊狀明暗）
    const pos: number[] = [], col: number[] = [], kind: number[] = [];
    const tri = (a: number[], b: number[], c: number[], cl: number[], k: number) => { pos.push(...a, ...b, ...c); for (let i = 0; i < 3; i++) { col.push(...cl); kind.push(k); } };
    const quad = (a: number[], b: number[], c: number[], d: number[], cl: number[], k: number) => { tri(a, b, c, cl, k); tri(a, c, d, cl, k); };
    const ROCK = [0.62, 0.61, 0.58], CONC = [0.78, 0.76, 0.72], DECK = [0.66, 0.64, 0.6], PILE = [0.45, 0.44, 0.42];
    // 線：斷面沿折線掃（轉角用兩段法線的平均）
    const sweep = (p: number[], prof: number[][], cls: number[][], ks: number[]) => {
      const n = p.length / 2; if (n < 2) return;
      const N: number[][] = [];
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = p[b * 2] - p[a * 2], dz = p[b * 2 + 1] - p[a * 2 + 1], l = Math.hypot(dx, dz) || 1;
        N.push([dz / l, -dx / l]);
      }
      const V = (i: number, q: number[]) => [p[i * 2] + N[i][0] * q[0], q[1], p[i * 2 + 1] + N[i][1] * q[0]];
      for (let i = 0; i + 1 < n; i++) for (let s = 0; s + 1 < prof.length; s++) quad(V(i, prof[s]), V(i + 1, prof[s]), V(i + 1, prof[s + 1]), V(i, prof[s + 1]), cls[s], ks[s]);
      for (const [i, sg] of [[0, 1], [n - 1, -1]]) { const c0 = V(i, [0, prof[0][1]]); for (let s = 0; s + 1 < prof.length; s++) { if (sg > 0) tri(c0, V(i, prof[s + 1]), V(i, prof[s]), cls[s], ks[s]); else tri(c0, V(i, prof[s]), V(i, prof[s + 1]), cls[s], ks[s]); } }
    };
    const BW_TOP = 6, BW_BOT = -5;
    for (const p of PORT_BW_LINES) {
      sweep(p, [[-18, BW_BOT], [-6, BW_TOP], [6, BW_TOP], [18, BW_BOT]], [ROCK, CONC, ROCK], [1, 0, 1]);
      for (let i = 0; i + 2 < p.length; i += 2) seg(p[i], p[i + 1], p[i + 2], p[i + 3], 10, BW_TOP);
      this.counts.bw++;
    }
    const slab = (p: number[], y: number, yb: number, cl: number[], k: number) => {
      const n = p.length / 2, pts = [] as THREE.Vector2[];
      for (let i = 0; i < n; i++) pts.push(new THREE.Vector2(p[i * 2], p[i * 2 + 1]));
      for (const t of THREE.ShapeUtils.triangulateShape(pts, [])) { const v = t.map((i) => [p[i * 2], y, p[i * 2 + 1]]); tri(v[0], v[2], v[1], cl, k); }
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; quad([p[i * 2], yb, p[i * 2 + 1]], [p[j * 2], yb, p[j * 2 + 1]], [p[j * 2], y, p[j * 2 + 1]], [p[i * 2], y, p[i * 2 + 1]], cl, k); }
      poly(p, y);
    };
    for (const p of PORT_BW_POLYS) { slab(p, BW_TOP - 1, BW_BOT, CONC, 1); this.counts.bw++; }
    for (const p of PORT_PIER_POLYS) { slab(p, 3.2, -3, DECK, 0); this.counts.piers++; }
    for (const p of PORT_PIER_LINES) {
      sweep(p, [[-4, 2.4], [-4, 3.0], [4, 3.0], [4, 2.4]], [DECK, DECK, DECK], [0, 0, 0]);
      for (let i = 0; i + 2 < p.length; i += 2) {
        const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3], L = Math.hypot(bx - ax, bz - az), m = Math.max(1, Math.round(L / 12)), nx = (az - bz) / (L || 1), nz = (bx - ax) / (L || 1);
        for (let k = 0; k <= m; k++) for (const sg of [-3, 3]) { const x = ax + (bx - ax) * k / m + nx * sg, z = az + (bz - az) * k / m + nz * sg;
          quad([x - 0.4, -3, z], [x + 0.4, -3, z], [x + 0.4, 2.4, z], [x - 0.4, 2.4, z], PILE, 0); quad([x, -3, z - 0.4], [x, -3, z + 0.4], [x, 2.4, z + 0.4], [x, 2.4, z - 0.4], PILE, 0); }
        seg(ax, az, bx, bz, 4, 3.0);
      }
      this.counts.piers++;
    }
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
      g.computeVertexNormals(); g.computeBoundingSphere();
      const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
      m.onBeforeCompile = (sh) => {
        portLightUniforms(sh.uniforms); sh.uniforms.uD3Lamp = U_D3LAMP;
        sh.vertexShader = 'attribute float aKind; varying float vKind; varying vec3 vPW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vKind = aKind; vPW = position;');
        // 消波塊：2.4 m 一格的塊狀明暗＋縫（遠處依像素大小淡掉）；水面附近偏暗（濕）
        sh.fragmentShader = 'varying float vKind; varying vec3 vPW; uniform float uD3Lamp;\n' + PORTLIGHT_GLSL + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n if (uD3Lamp > 0.0) totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.9, 0.74) * d3PortLt(vPW.xz) * 0.85 * uD3Lamp;').replace('#include <color_fragment>', `#include <color_fragment>
          { float fp = length(fwidth(vPW)); vec3 c = floor(vPW / 2.4); float r = fract(sin(dot(c, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
            vec3 f = abs(fract(vPW / 2.4) - 0.5); float gap = smoothstep(0.36, 0.5, max(f.x, max(f.y, f.z)));
            float k = vKind * (1.0 - smoothstep(0.8, 3.0, fp));
            diffuseColor.rgb *= mix(1.0, (0.78 + 0.4 * r) * (1.0 - 0.45 * gap), k) * mix(0.6, 1.0, smoothstep(0.0, 2.5, vPW.y)); }`);
      };
      m.toneMapped = false; prep(m);
      const mesh = new THREE.Mesh(g, m); mesh.name = 'portsBw03'; mesh.layers.enable(2); mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      this.group.add(mesh);
    }
    // ---- 岸橋
    const gY = (x: number, z: number) => visualHeight(terrainHeightSigned(x, z));
    if (PORT_CRANES.length) {
      const mat = new THREE.MeshLambertMaterial({ vertexColors: true }); mat.toneMapped = false; prep(mat);
      const cg = craneGeometry(), im = new THREE.InstancedMesh(cg, mat, PORT_CRANES.length), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
      const heads: THREE.BufferGeometry[] = [];
      for (const x of [-9, 9]) for (const z of [-30, -15, 0]) heads.push(box(4.5, 1.4, 4.5, x, 42.0, z, 0xffffff));      // 比本體台北港的燈頭大（ROG 夜間：遠看不到）
      for (const z of [12, 26, 40, 54]) heads.push(box(4.2, 1.4, 4.2, 0, 46.6, z, 0xffffff));
      const hm = new THREE.MeshBasicMaterial({ color: 0xfff4e0 }); hm.toneMapped = false;
      hm.onBeforeCompile = (sh) => { sh.uniforms.uD3Lamp = U_D3LAMP; sh.fragmentShader = 'uniform float uD3Lamp;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', 'if (uD3Lamp < 0.01) discard;\n outgoingLight *= 2.6 * uD3Lamp;\n#include <opaque_fragment>'); };
      const lm = new THREE.InstancedMesh(mergeGeometries(heads)!, hm, PORT_CRANES.length);
      PORT_CRANES.forEach(([x, z, yaw], i) => {
        // 四隻腳底下取最低的地面（岸邊地形 72 m 一格，不會懸空）
        const c = Math.cos(yaw), s = Math.sin(yaw); let y = Infinity;
        for (const [lx, lz] of [[-9, 0], [9, 0], [-9, -30], [9, -30]]) y = Math.min(y, gY(x + lx * c + lz * s, z - lx * s + lz * c));
        y = Math.max(2.5, y);
        q.setFromAxisAngle(up, yaw); M.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(CRANE_K, CRANE_K, CRANE_K)); im.setMatrixAt(i, M); lm.setMatrixAt(i, M);
        rect(x + (-15) * s, z + (-15) * c, 11 * CRANE_K, 20 * CRANE_K, -yaw, y + 82 * CRANE_K);
      });
      im.computeBoundingSphere(); lm.computeBoundingSphere(); im.name = 'portsCranes03'; lm.name = 'portsCraneLamps03';
      this.group.add(im, lm); this.counts.cranes = PORT_CRANES.length;
    }
    // ---- 46.28：門座起重機（一般貨物碼頭：基隆、牛稠港、蘇澳、和平；tools/d03_outer/port_lights.py）
    const lampMat = () => {
      const hm = new THREE.MeshBasicMaterial({ color: 0xfff4e0 }); hm.toneMapped = false;
      hm.onBeforeCompile = (sh) => { sh.uniforms.uD3Lamp = U_D3LAMP; sh.fragmentShader = 'uniform float uD3Lamp;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', 'if (uD3Lamp < 0.01) discard;\n outgoingLight *= 2.6 * uD3Lamp;\n#include <opaque_fragment>'); };
      return hm;
    };
    if (PORT_LCRANES.length) {
      const mat = new THREE.MeshLambertMaterial({ vertexColors: true }); mat.toneMapped = false; prep(mat);
      const im = new THREE.InstancedMesh(portalCraneGeometry(), mat, PORT_LCRANES.length), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
      const heads = [box(2.2, 1.0, 2.2, 0, 22.6, 4.2, 0xffffff), box(2.2, 1.0, 2.2, -3.4, 19.6, -1, 0xffffff), box(2.2, 1.0, 2.2, 3.4, 19.6, -1, 0xffffff)];
      const lm = new THREE.InstancedMesh(mergeGeometries(heads)!, lampMat(), PORT_LCRANES.length);
      PORT_LCRANES.forEach(([x, z, yaw], i) => {
        const c = Math.cos(yaw), s = Math.sin(yaw); let y = Infinity;
        for (const [lx, lz] of [[-5, 5], [5, 5], [-5, -5], [5, -5]]) y = Math.min(y, gY(x + lx * c + lz * s, z - lx * s + lz * c));
        y = Math.max(2.5, y);
        q.setFromAxisAngle(up, yaw); M.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1)); im.setMatrixAt(i, M); lm.setMatrixAt(i, M);
        rect(x, z, 7, 7, -yaw, y + 30); rect(x + 20 * s, z + 20 * c, 2.5, 16, -yaw, y + 38);
      });
      im.computeBoundingSphere(); lm.computeBoundingSphere(); im.name = 'portsLCranes03'; lm.name = 'portsLCraneLamps03';
      this.group.add(im, lm); this.counts.lcranes = PORT_LCRANES.length;
    }
    // ---- 46.28：高桿燈（岸壁、貨櫃場；地面光圈由 d03PortLight 的貼圖畫）
    if (PORT_MASTS.length && !low) {
      const mat = new THREE.MeshLambertMaterial({ vertexColors: true }); mat.toneMapped = false; prep(mat);
      const pole = mergeGeometries([box(0.9, 30, 0.9, 0, 15, 0, 0x8e9094), box(4.2, 0.6, 4.2, 0, 30.2, 0, 0x6a6c70)])!;
      const im = new THREE.InstancedMesh(pole, mat, PORT_MASTS.length), lm = new THREE.InstancedMesh(box(3.6, 0.9, 3.6, 0, 29.5, 0, 0xffffff), lampMat(), PORT_MASTS.length), M = new THREE.Matrix4();
      PORT_MASTS.forEach(([x, z, st], i) => {
        const y = Math.max(1.5, gY(x, z)), k = st < 0.8 ? 0.6 : 1;      // 漁港的燈桿矮一點（18 m）
        M.makeScale(1, k, 1).setPosition(x, y, z); im.setMatrixAt(i, M); lm.setMatrixAt(i, M);
        rect(x, z, 1.5, 1.5, 0, y + 31 * k);
      });
      im.computeBoundingSphere(); lm.computeBoundingSphere(); im.name = 'portsMasts03'; lm.name = 'portsMastLamps03';
      this.group.add(im, lm); this.counts.masts = PORT_MASTS.length;
    }
    // ---- 貨櫃場（手機版不放）
    if (!low) for (const Y of PORT_YARDS) {
      const a = Y.ax * Math.PI / 180, ux = Math.cos(a), uz = Math.sin(a), vx = -uz, vz = ux;
      const bins = new Map<number, number[]>();
      for (let k = 0; k < Y.c.length; k += 2) {
        const iu = Y.c[k], iv = Y.c[k + 1], u = iu * 14 * PORT_K, v = iv * 3 * PORT_K, x = Y.cx + ux * u + vx * v, z = Y.cz + uz * u + vz * v;
        if (insideBuilding(x, z, 9 * PORT_K)) continue;
        const cd = outerCoastDist(x, z); if (cd === cd && cd < 12) continue;
        let g = -Infinity;
        for (const [du, dv] of [[-7, -1.5], [7, -1.5], [-7, 1.5], [7, 1.5]]) g = Math.max(g, gY(x + (ux * du + vx * dv) * PORT_K, z + (uz * du + vz * dv) * PORT_K));
        const b = Math.ceil(g / 1.5) * 1.5;
        let l = bins.get(b); if (!l) bins.set(b, (l = [])); l.push(Y.ax, iu, iv, Y.cx, Y.cz);
      }
      for (const [b, cells] of bins) {
        const y = containerYard(cells, b + 0.2, rect, prep);
        for (const m of y.meshes) { m.name = 'portsYard03'; this.group.add(m); }
        this.counts.containers += y.info.containers;
      }
    }
    const T = this.top;
    EXTRA_TOP.push((x, z) => { const v = T.get(key(Math.floor(x / C), Math.floor(z / C))); return v === undefined ? 0 : v; });
  }
  dispose() {
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); const mt = m.material as THREE.Material; mt.dispose?.(); } });
  }
}
