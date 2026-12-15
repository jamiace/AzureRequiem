import * as THREE from 'three';
import { mulberry32 } from '../core/math';

/**
 * 雨：鏡頭周圍一個會跟著移動的立體空間裡的雨絲（線段）。
 * 每條雨絲的位置以世界座標計算、在空間邊界循環，所以雨絲的方向與流動是「雨滴相對於飛機的速度」：
 *   雨滴本身往下落（加上一點風），減去飛機的速度向量。
 * 結果：雨絲的方向跟著飛機的姿態與飛行方向（高速平飛時從前方迎面打來、俯衝時從下方、爬升時從上方），
 * 轉動鏡頭（自由觀察、機鼻／機後視角）不會改變雨的方向。
 */
export class Rain {
  mesh: THREE.LineSegments;
  private u: any;
  private drift = new THREE.Vector3();
  // 第 41.28 版：下落速度加大（-11 → -38 公尺／秒，誇張化）。真實雨滴只有約 9 公尺／秒，飛機 100 公尺／秒以上時雨絲幾乎都是水平的，
  //   看不出快慢的差別；加大之後：慢速（PSM、低速盤旋）雨絲明顯斜向下、越慢越垂直，高速時越來越水平。
  //   方向一律用「飛機的速度向量」（實際移動方向），不是機鼻指向：High-G 時機鼻抬高、飛機其實往別的方向滑，雨跟著滑的方向打來
  private fall = new THREE.Vector3(4, -38, 2);
  private rel = new THREE.Vector3();
  private box = new THREE.Vector3(110, 80, 110);
  amount = 0;

  constructor(low = false) {
    const n = low ? 700 : 1600      /* 第 40.7 版：雨絲數量減少 60%；第 41.18 版：再減一半 */, r = mulberry32(555);
    const pos = new Float32Array(n * 2 * 3), end = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const x = r(), y = r(), z = r();
      pos.set([x, y, z, x, y, z], i * 6); end[i * 2] = 0; end[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    this.u = {
      uCam: { value: new THREE.Vector3() }, uBox: { value: this.box }, uDrift: { value: this.drift },
      uTail: { value: new THREE.Vector3(0, 1, 0) }, uAlpha: { value: 0 }, uColor: { value: new THREE.Color(0xc8d2dc) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, fog: false,
      vertexShader: `attribute float aEnd; uniform vec3 uCam; uniform vec3 uBox; uniform vec3 uDrift; uniform vec3 uTail; varying float vA;
        void main(){
          vec3 w = position * uBox + uDrift;                       // 雨滴的世界座標（在空間內循環）
          vec3 rel = mod(w - uCam, uBox) - 0.5 * uBox;             // 相對於鏡頭的位置
          float edge = length(rel / (0.5 * uBox));
          vA = (1.0 - smoothstep(0.55, 1.0, edge)) * smoothstep(1.5, 6.0, length(rel)) * (aEnd > 0.5 ? 0.15 : 1.0);
          rel -= uTail * aEnd;                                     // 尾端：沿相對速度往後拉出雨絲
          gl_Position = projectionMatrix * viewMatrix * vec4(uCam + rel, 1.0);
        }`,
      fragmentShader: 'uniform vec3 uColor; uniform float uAlpha; varying float vA; void main(){ gl_FragColor = vec4(uColor, vA * uAlpha * 0.5);      /* 第 41.18 版：更透明（不透明度減半） */ }',
    });
    this.mesh = new THREE.LineSegments(g, mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 4 + 2 * 10;      // 第 42.12 版：雨絲在鏡頭周圍，畫在近層（見 fxOrder.ts） this.mesh.visible = false;
  }

  /**
   * amount：0～1（天氣與高度決定）；vel：玩家飛機的速度（世界座標，公尺／秒；選單中為 null）
   */
  update(cam: THREE.Camera, vel: THREE.Vector3 | null, dt: number) {
    const a = this.amount;
    this.mesh.visible = a > 0.01;
    if (!this.mesh.visible) return;
    this.drift.addScaledVector(this.fall, dt);
    this.drift.set(this.drift.x % this.box.x, this.drift.y % this.box.y, this.drift.z % this.box.z);
    // 雨滴相對於飛機的速度 → 雨絲方向與長度（相當於約 1/40 秒的曝光；太短時至少 1.2 公尺）
    this.rel.copy(this.fall); if (vel) this.rel.sub(vel);
    const len = Math.max(1.2, Math.min(14, this.rel.length() / 40));
    this.u.uTail.value.copy(this.rel).normalize().multiplyScalar(len);
    this.u.uCam.value.copy(cam.position);
    this.u.uAlpha.value = Math.min(0.4, 0.32 * a);      // 單一雨絲的不透明度上限 40%
  }
}
