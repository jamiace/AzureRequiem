import * as THREE from 'three';
import { COMMON } from '../data/common';

/**
 * 鏡頭光暈（第 41 版）：鏡頭朝向太陽時，畫面上出現的光芒、橫向光條、彩色光環與一串鬼影。
 *
 * 全部在一片蓋滿畫面的四邊形上用著色器算出來，不用任何貼圖：
 *   - 太陽位置的柔光與一圈細密的放射光絲
 *   - 一道很淡的橫向光條
 *   - 圍繞太陽的彩虹光環（紅、綠、藍的半徑略有不同）
 *   - 沿著「太陽 → 畫面中心 → 對面」這條線排開的鬼影：大小、顏色、實心或空心各不相同
 * 所有場景、雲、特效都畫完之後才疊上去（加色混合），在 HUD 底下。
 *
 * 強度由呼叫的人決定（太陽是否在畫面內、被山擋住、被機體擋住、天氣）；
 * 體積雲模式另外給一張 1×1 的貼圖（太陽方向上的雲量），雲遮住太陽時光暈跟著淡掉。
 */
export class LensFlare {
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  private _v = new THREE.Vector3();
  /** 目前實際畫出來的強度（已平滑），供測試讀取 */
  level = 0;
  constructor() {
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uSun: { value: new THREE.Vector2() }, uAspect: { value: 1.6 }, uI: { value: 0 }, uTint: { value: new THREE.Color(1, 0.96, 0.88) },
        tVis: { value: null }, uUseVis: { value: 0 }, uRot: { value: 0 }, uGain: { value: 2 },
      },
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform vec2 uSun; uniform float uAspect; uniform float uI; uniform vec3 uTint; uniform sampler2D tVis; uniform float uUseVis; uniform float uRot; uniform float uGain;
        varying vec2 vUv;
        float disc(vec2 p, vec2 c, float r, float soft) { return 1.0 - smoothstep(r * (1.0 - soft), r, length(p - c)); }
        float ring(vec2 p, vec2 c, float r, float w) { return 1.0 - smoothstep(0.0, w, abs(length(p - c) - r)); }
        // 六角形光圈的鬼影：邊緣比圓形銳利一點
        float hexa(vec2 p, vec2 c, float r) {
          vec2 q = abs(p - c); float d = max(q.x * 0.866 + q.y * 0.5, q.y);
          return 1.0 - smoothstep(r * 0.86, r, d);
        }
        void main() {
          float I = uI;
          if (uUseVis > 0.5) I *= 1.0 - smoothstep(0.03, 0.75, texture2D(tVis, vec2(0.5)).a);      // 雲遮住太陽
          if (I < 0.003) discard;
          vec2 p = vUv * 2.0 - 1.0; p.x *= uAspect;
          vec2 d = p - uSun; float r = length(d), a = r > 1e-5 ? atan(d.y, d.x) : 0.0;
          vec3 col = vec3(0.0);
          // ---- 太陽本身：柔光
          col += uTint * (0.14 * exp(-r * 9.0) + 0.045 * exp(-r * 2.4) + 0.005 / (r + 0.05));      // 天空裡的太陽本身已經很亮，這裡只補一圈淡淡的光
          // ---- 第 41.1 版：拿掉六道星芒（真實的鏡頭不會長那樣）。改成貼著太陽的一圈細密、長短不一的放射光絲，離太陽稍遠就消失；
          //      橫向光條只留一道很淡的。
          float fine = 0.5 + 0.5 * sin(a * 37.0 + uRot * 3.0) * sin(a * 23.0 - uRot * 2.0 + 1.3);
          col += uTint * fine * exp(-r * 11.0) * 0.16;
          col += vec3(0.6, 0.75, 1.0) * exp(-abs(d.y) * 150.0) * exp(-abs(d.x) * 2.2) * 0.13;
          // ---- 彩虹光環
          float hm = 0.55 + 0.45 * cos(a * 2.0 + uRot * 0.6);
          col += vec3(ring(p, uSun, 0.47, 0.03), ring(p, uSun, 0.49, 0.03), ring(p, uSun, 0.515, 0.035)) * 0.13 * hm;
          // ---- 鬼影：沿著 太陽 → 畫面中心 → 對面 的直線
          float edge = 1.0 - smoothstep(0.9, 1.6, length(uSun));      // 太陽越靠畫面邊緣，鬼影越淡
          vec3 g = vec3(0.0);
          g += vec3(0.35, 0.9, 0.55) * disc(p, uSun * 0.62, 0.045, 0.6) * 0.20;
          g += vec3(0.95, 0.65, 0.3) * hexa(p, uSun * 0.34, 0.085) * 0.085;
          g += vec3(0.5, 0.6, 1.0) * disc(p, uSun * 0.12, 0.028, 0.5) * 0.28;
          g += vec3(1.0, 0.45, 0.6) * ring(p, uSun * -0.22, 0.07, 0.014) * 0.16 + vec3(1.0, 0.45, 0.6) * disc(p, uSun * -0.22, 0.07, 0.9) * 0.03;
          g += vec3(0.4, 0.75, 1.0) * hexa(p, uSun * -0.48, 0.13) * 0.06;
          g += vec3(0.9, 0.85, 0.4) * disc(p, uSun * -0.7, 0.036, 0.4) * 0.2;
          g += vec3(0.55, 0.4, 1.0) * disc(p, uSun * -1.05, 0.2, 0.95) * 0.07;
          g += vec3(0.3, 1.0, 0.8) * ring(p, uSun * -1.42, 0.26, 0.02) * 0.07;
          g += vec3(1.0, 0.7, 0.45) * disc(p, uSun * -1.8, 0.1, 0.8) * 0.06;
          col += g * edge * (0.6 + 0.4 * uTint) * 2.3;
          // ---- 整個畫面微微泛白（逆光時對比下降）
          col += uTint * 0.018 * exp(-r * 0.9);
          gl_FragColor = vec4(col * I * uGain, 1.0);
        }`,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat); quad.frustumCulled = false;
    this.scene.add(quad);
  }
  /**
   * 太陽在畫面上的位置對應的強度（0～1）：在畫面內最強，出了畫面邊緣一小段距離後消失；在鏡頭背後是 0。
   * 回傳時 out 是太陽的畫面座標（-1～1）。
   */
  onScreen(cam: THREE.PerspectiveCamera, sunDir: THREE.Vector3, out: THREE.Vector3): number {
    const fwd = this._v.set(0, 0, -1).applyQuaternion(cam.quaternion);
    if (fwd.dot(sunDir) <= 0.05) return 0;
    out.copy(cam.position).addScaledVector(sunDir, 1e5).project(cam);
    const m = Math.max(Math.abs(out.x), Math.abs(out.y));
    const k = 1 - Math.min(1, Math.max(0, (m - 0.85) / 0.4));
    return k * k * (3 - 2 * k) * (0.6 + 0.4 * (1 - Math.min(1, Math.hypot(out.x, out.y) / 1.2)));
  }
  /**
   * target = 這一幀應有的強度（0～1.3）；ndc = 太陽的畫面座標；vis = 太陽方向的雲量貼圖（沒有就給 null）
   */
  render(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, ndc: THREE.Vector3, target: number, tint: THREE.Color, vis: THREE.Texture | null, dt: number) {
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * (target > this.level ? 9 : 6));
    this.level += (target - this.level) * k;
    if (this.level < 0.004) return;
    const u = this.mat.uniforms;
    u.uAspect.value = cam.aspect; u.uSun.value.set(ndc.x * cam.aspect, ndc.y); u.uI.value = this.level;
    u.uGain.value = Math.max(0, COMMON.flareGain);
    u.uTint.value.copy(tint); u.tVis.value = vis; u.uUseVis.value = vis ? 1 : 0;
    u.uRot.value = (ndc.x * 0.9 + ndc.y * 0.6);      // 光芒的角度隨太陽在畫面上的位置慢慢轉
    const ac = r.autoClear; r.autoClear = false;
    r.setRenderTarget(null);
    r.render(this.scene, this.cam);
    r.autoClear = ac;
  }
}
