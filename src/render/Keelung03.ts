import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { groundHeight } from '../world/terrain';
import { MeshCollider, structAdd } from '../world/meshCollider';
import { U_D3LAMP } from './d03Tex';
import { EXTRA_TOP } from './Buildings';

/**
 * 46.17（使用者：基隆 KEELUNG 字要做）：基隆港西岸虎仔山上的「KEELUNG」白色大字（面向港口，夜間有變色燈光）。
 *   位置：25.135153N, 121.737364E（公開地標資料）；朝向：面向內港中心（約 25.131N, 121.7436E）。
 *   尺寸查不到公開數據：【提案】字高 18 m（遊戲；地圖水平 ×2）、字寬 0.62 字高、筆畫 0.17 字高、厚 2.2 m，每個字各自坐在自己腳下的山坡上（往下埋 3 m）。
 *   字型：方正的無襯線粗體（自己用長條拼，非任何字型檔）。夜間白光＋緩慢循環的彩色（真實是多段動態燈光）。
 *   碰撞：模型碰撞（MeshCollider），併入 Buildings.EXTRA_TOP。
 */
const LON0 = 121.41, LAT0 = 25.178, KX = 111320 * Math.cos(LAT0 * Math.PI / 180) * 2, KZ = 111320 * 2;
const g = (lon: number, lat: number) => new THREE.Vector2((lon - LON0) * KX, -(lat - LAT0) * KZ);
export const KEELUNG_SIGN = { c: g(121.737364, 25.135153), face: g(121.7436, 25.131), H: 18 };

type Seg = [number, number, number, number];      // 字框內的線段（x0, y0, x1, y1；0～1，左下為原點）
const GLYPH: Record<string, Seg[]> = {
  K: [[0, 0, 0, 1], [0.08, 0.45, 1, 1], [0.3, 0.6, 1, 0]],
  E: [[0, 0, 0, 1], [0, 1, 1, 1], [0, 0.5, 0.85, 0.5], [0, 0, 1, 0]],
  L: [[0, 0, 0, 1], [0, 0, 1, 0]],
  U: [[0, 0.12, 0, 1], [1, 0.12, 1, 1], [0, 0, 1, 0]],
  N: [[0, 0, 0, 1], [1, 0, 1, 1], [0, 1, 1, 0]],
  G: [[0, 0, 0, 1], [0, 1, 1, 1], [0, 0, 1, 0], [1, 0, 1, 0.5], [0.5, 0.5, 1, 0.5]],
};

export class Keelung03 {
  readonly group = new THREE.Group();
  private col: MeshCollider | null = null;
  constructor(prep: (m: THREE.MeshLambertMaterial) => void) {
    const { c, face, H } = KEELUNG_SIGN;
    const f = face.clone().sub(c).normalize();      // 字的正面朝向（水平）
    const right = new THREE.Vector2(f.y, -f.x);      // 從港口看過來的右手邊（字由左往右排）
    const W = H * 0.62, ST = H * 0.17, D = 2.2, GAP = H * 0.22, text = 'KEELUNG';
    const total = text.length * W + (text.length - 1) * GAP;
    const yaw = Math.atan2(right.x, right.y) - Math.PI / 2;      // 局部 +x → right、局部 +z → face
    const parts: THREE.BufferGeometry[] = [], base: THREE.BufferGeometry[] = [];
    for (let i = 0; i < text.length; i++) {
      const off = -total / 2 + i * (W + GAP) + W / 2;
      const cx = c.x + right.x * off, cz = c.y + right.y * off;
      // 字腳下的地面：取字底四個角最低的地方，往下埋 3 m（山坡上不要懸空）
      // 46.17b（ROG 實拍：E、U、G 的底邊被山坡吃掉，看起來像 F、II）：字的底邊放在字腳下最高的地面，下面另外補一塊同色的底座埋進坡裡
      let gy = Infinity, gt = -Infinity;
      for (const a of [-0.5, 0, 0.5]) for (const b of [-1, 0, 1]) { const h = groundHeight(cx + right.x * a * W + f.x * b * D, cz + right.y * a * W + f.y * b * D); gy = Math.min(gy, h); gt = Math.max(gt, h); }
      const y0 = gt + 0.3, hh = H;
      { const ph = y0 - gy + 3, bg = new THREE.BoxGeometry(W, ph, D * 0.8); bg.translate(0, y0 - ph / 2 + 0.01, 0); bg.rotateY(yaw); bg.translate(cx, 0, cz); base.push(bg.toNonIndexed()); }
      for (const [x0, v0, x1, v1] of GLYPH[text[i]]) {
        const ax = (x0 - 0.5) * (W - ST), ay = v0 * (hh - ST) + ST / 2, bx = (x1 - 0.5) * (W - ST), by = v1 * (hh - ST) + ST / 2;
        const len = Math.hypot(bx - ax, by - ay) + ST, ang = Math.atan2(by - ay, bx - ax);
        const bg = new THREE.BoxGeometry(len, ST, D);
        bg.rotateZ(ang); bg.translate((ax + bx) / 2, (ay + by) / 2 + y0, 0);
        bg.rotateY(yaw); bg.translate(cx, 0, cz);
        parts.push(bg.toNonIndexed());
      }
    }
    const geo = mergeGeometries(parts)!;
    const mat = new THREE.MeshLambertMaterial({ color: 0xf4f4f0 });
    const uT = { value: 0 };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uD3Lamp = U_D3LAMP; sh.uniforms.uKT = uT;
      sh.vertexShader = 'varying vec3 vKW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vKW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'uniform float uD3Lamp; uniform float uKT; varying vec3 vKW;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // 夜間：白光為主，沿字的排列方向緩慢流動的彩色（約 24 秒一輪）【提案】
        { float ph = uKT / 24.0 + dot(vKW.xz, vec2(0.004, 0.003));
          vec3 hue = 0.5 + 0.5 * cos(6.2832 * (ph + vec3(0.0, 0.33, 0.67)));
          totalEmissiveRadiance += mix(vec3(1.0), hue, 0.55) * 1.6 * uD3Lamp; }`);
    };
    prep(mat);
    const mesh = new THREE.Mesh(geo, mat); mesh.name = 'keelungSign';
    mesh.onBeforeRender = () => { uT.value = performance.now() / 1000; };
    this.group.add(mesh);
    const bm = new THREE.MeshLambertMaterial({ color: 0xb8b8b2 }); prep(bm);      // 底座：不發光
    const bgeo = mergeGeometries(base)!, bmesh = new THREE.Mesh(bgeo, bm); bmesh.name = 'keelungSignBase'; this.group.add(bmesh);
    this.group.updateMatrixWorld(true);
    this.col = new MeshCollider([{ g: geo }, { g: bgeo }], 2);
    structAdd(this.col.bb[0], this.col.bb[1], this.col.bb[2], this.col.bb[3], this.col.maxY);
    const cc = this.col;
    EXTRA_TOP.push((x, z, y) => (x < cc.bb[0] || x >= cc.bb[2] || z < cc.bb[1] || z >= cc.bb[3]) ? 0 : Math.max(0, cc.at(x, z, y ?? Infinity)));
  }
  dispose() { EXTRA_TOP.length = 0; }
}
