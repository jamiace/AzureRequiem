import { BLAST_BRIGHTNESS } from './BlastLight';
import * as THREE from 'three';
import { regFxByDist } from './fxOrder';
import { CURV_GLSL, CURV_K } from '../core/three-setup';
import { SMOKE_LIGHT } from './Effects';
import { terrainHeight } from '../world/terrain';
import { CLOUD_SH } from './linear';

/**
 * 第 41.56 版：核爆（劇情演出用的特殊兵器）。
 *
 * 時間軸（爆心高度預設 500 公尺；以下是「演出時間」，比真實的核爆快，但順序與比例照真實的照片與影片）：
 *   0 秒        閃光：整個畫面一瞬間全白，太陽光的方向暫時換成爆心的方向（地面、機體的影子全部指離爆心）
 *   0～3 秒     火球：白熱 → 黃 → 橘，0.5 秒內長到約 700 公尺；威爾遜雲（潮濕空氣裡跟著衝擊波往外擴散的一層白色凝結殼）
 *   3～20 秒    火球往上升、外圈翻捲成環狀渦流，變成蕈狀雲的雲帽；海面捲起的水霧沿著海面往外推（基浪）
 *   10 秒以後   煙柱從海面往上長，接到雲帽；雲帽的火光逐漸熄滅，變成灰褐色
 *   之後        雲帽繼續長高、變寬（2 分鐘約 8 公里高、直徑 7 公里），慢慢變淡
 *   衝擊波：沿海面往外擴散（海面上一圈白色的水霧環、畫面的空氣折射），速度由每秒一公里以上逐漸降到音速；
 *     到達雲層時把雲往外推開，留下一個很大的空洞，周圍被擠壓的雲變得更濃（雲影也跟著出現一個洞）
 */
const NPUFF = 1900;
const N_CAP = 470, N_DOME = 150, N_STEM = 230, N_RING = 400;      // 第 41.59 版：凝結環改用煙團（每圈 200 顆）      // 其餘是貼著海面往外擴散的基浪
/** 衝擊波沿水平方向擴散的半徑（公尺）：一開始每秒一公里以上，之後逐漸接近音速 */
export function nukeShockR(t: number) { return t <= 0 ? 0 : 2400 * Math.pow(t, 0.72); }      // 第 41.57 版：加快（1 秒 2.4 km、10 秒 12.6 km、30 秒 27 km）
/** 第 41.57 版：地面起火：火焰（加亮的火舌）與每處火冒出的黑煙 */
const NFIRE = 260, BURN_R = 6500;
/** 45.97：焦土的半徑（演出結束後地面疤痕照這個半徑留著，見 main.applyNukeScars） */
export const NUKE_BURN_R = BURN_R * 1.05;
/** 第 41.57 版：整段演出的長度（秒）；之後火、燒焦、雲洞再慢慢退去，CLEAR_T 秒時完全清除 */
const END = 45, CAP_TAIL = 7, CLEAR_T = 118, SCORCH_T0 = 34, SURGE_END = 47;      // SURGE_END：地面煙塵（基浪）最後一團消失的時間（見 update 的基浪，迴圈也在這裡結束）
      // 第 41.66 版：焦痕從地面煙塵散掉一半（34 秒）起算，維持 60 秒，再用 20 秒褪掉      // 第 41.64 版：焦痕在演出結束後再留 60 秒
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const _v = new THREE.Vector3(), _w = new THREE.Vector3();

export interface NukeHole { x: number; z: number; R: number; R2: number; s: number; boost: number }

export class NukeFX {
  /** 爆炸後經過的秒數（< 0 = 沒有核爆） */
  t = -1;
  pos = new THREE.Vector3();
  /** 雲層高度（公尺）：衝擊波要往上走多遠才碰到雲（由主程式依天氣設定） */
  cloudBase = 2700;
  /** 地面、機體的照明（光源數量固定，開機時就加進場景，不會讓著色器重新編譯） */
  lightPosition = new THREE.Vector3();
  /** 這一幀的閃光強度（0～1）與爆心方向（給主程式改太陽光、畫面全白） */
  flash = 0;
  /** 這一幀要畫的衝擊波（畫面的空氣折射） */
  waves: { p: THREE.Vector3; t: number; size: number; R: number; k: number; gy: number }[] = [];
  /** 衝擊波通過鏡頭了沒（主程式用來觸發震動與聲音） */
  shockPassed = false;
  /** 第 41.57 版：高溫感（0～1）：火球與雲帽的火光有多強；主程式拿來把整個畫面染成橘紅色 */
  glow = 0;
  private shell: THREE.Mesh; private shMat: THREE.ShaderMaterial;
  private rings: { m: THREE.Mesh; mat: THREE.ShaderMaterial; band: THREE.Mesh; bmat: THREE.ShaderMaterial }[] = [];
  private glowCap: THREE.Mesh; private glowBase: THREE.Mesh;
  private fire: THREE.Mesh; private fireMat: THREE.ShaderMaterial; private fireGeo: THREE.InstancedBufferGeometry;
  private fsmoke: THREE.Mesh; private fsMat: THREE.ShaderMaterial; private fsGeo: THREE.InstancedBufferGeometry;
  private fireP = new Float32Array(NFIRE * 4); private fireP3 = new Float32Array(NFIRE * 12);
  private group = new THREE.Group();
  private flashSource: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private fireball: THREE.Mesh; private fbMat: THREE.ShaderMaterial;
  private wilson: THREE.Mesh; private wiMat: THREE.ShaderMaterial;
  private seaRing: THREE.Mesh; private srMat: THREE.ShaderMaterial;
  private puffMesh: THREE.Mesh; private puffGeo: THREE.InstancedBufferGeometry; private puffMat: THREE.ShaderMaterial;
  private iPos = new Float32Array(NPUFF * 3); private iCol = new Float32Array(NPUFF * 4); private iMisc = new Float32Array(NPUFF * 4);
  /** 每顆煙團的固定參數：角度、相位、大小、亂數 */
  private P = new Float32Array(NPUFF * 6);
  private order = new Uint16Array(NPUFF); private dist = new Float32Array(NPUFF);
  private sortPos = new Float32Array(NPUFF * 3); private sortCol = new Float32Array(NPUFF * 4); private sortMisc = new Float32Array(NPUFF * 4);
  humidity = 1;
  /** 第 41.59 版：雲洞（x、z、半徑；給特效判斷鏡頭到特效之間的雲是不是已經被推開） */
  private nkHoleU = { value: new THREE.Vector3(0, 0, 0) };

  /** 第 41.76 版：這一顆的焦痕（x、z、半徑、強度）與餘燼（強度、時間、熔岩），由 main.ts 合併到 CLOUD_SH */
  burn = new THREE.Vector4(); emb = new THREE.Vector4();
  /** 引爆的順序（越大越新） */
  born = 0;
  constructor(scene: THREE.Scene) {
          // 第 41.76 版：同時存在好幾顆時只有第一個有光源（光源數量變多，所有受光材質都要重新編譯、變慢）
    scene.add(this.group);
    // ---- 火球：白熱的表面，翻騰的雜訊；邊緣暗、中央亮
    const flashMaterial = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uPulse: { value: 0 } },
      vertexShader: `varying vec2 vFlash;
        ${CURV_GLSL}
        void main() {
          vFlash = position.xy;
          vec4 center = curveMV(modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0));
          float width = min(7800.0, max(28.0, -center.z * 0.57));
          center.xy += vFlash * width;
          gl_Position = projectionMatrix * center;
        }`,
      fragmentShader: `varying vec2 vFlash; uniform float uPulse;
        void main() {
          float r = dot(vFlash, vFlash);
          float flare = 9.5 * exp(-r * 105.0) + 2.15 * exp(-r * 11.0) + 0.67 * exp(-r * 4.4);
          float intensity = uPulse * flare * (1.0 - smoothstep(0.47, 1.0, r));
          if (intensity < 0.002) discard;
          gl_FragColor = vec4(vec3(1.0, 0.98, 0.94) * intensity, 1.0);
        }`,
    });
    this.flashSource = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), flashMaterial);
    this.flashSource.frustumCulled = false;
    this.flashSource.visible = false;
    this.flashSource.renderOrder = 6.8;

    this.fbMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uT: { value: 0 }, uI: { value: 0 }, uHeat: { value: 1 }, uA: { value: 1 } },
      vertexShader: `varying vec3 vN; varying vec3 vP; varying vec3 vV;
        ${CURV_GLSL}
        void main(){ vN = normalize(normalMatrix * normal); vP = position; vec4 mv = curveMV(modelViewMatrix * vec4(position, 1.0)); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uT; uniform float uI; uniform float uHeat; uniform float uA; varying vec3 vN; varying vec3 vP; varying vec3 vV;
        float h31(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float vn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
        float fbm3(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vn3(p); p = p * 2.07 + 11.3; a *= 0.5; } return s; }
        void main(){
          float mu = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
          vec3 q = vP * 2.6 + vec3(0.0, -uT * 0.35, 0.0);
          float n = fbm3(q + fbm3(q * 0.7 + uT * 0.2) * 1.4);
          // 溫度：中央最熱，邊緣與雜訊的凹處較冷；整體隨時間（uHeat）冷卻
          float T = uHeat * (0.55 + 0.55 * n) * (0.45 + 0.55 * pow(mu, 0.5));
          vec3 c = mix(vec3(0.35, 0.05, 0.01), vec3(1.0, 0.32, 0.05), smoothstep(0.1, 0.45, T));
          c = mix(c, vec3(1.0, 0.75, 0.32), smoothstep(0.4, 0.75, T));
          c = mix(c, vec3(1.0, 0.97, 0.9), smoothstep(0.7, 1.0, T));
          float a = smoothstep(0.0, 0.25, mu) * uA * (0.55 + 0.45 * smoothstep(0.2, 0.6, T));      // 冷卻的部分比較透（後面的雲帽煙團接手）
          gl_FragColor = vec4(c * uI * (0.6 + 1.6 * T), a);
        }`,
    });
    this.fireball = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), this.fbMat);
    this.fireball.renderOrder = 6.5; this.fireball.frustumCulled = false; this.fireball.visible = false;
    // ---- 威爾遜雲：跟著衝擊波擴散的一層白色凝結殼（邊緣最濃，中央看得穿；有破碎的雜訊）
    this.wiMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
      uniforms: { uA: { value: 0 }, uT: { value: 0 } },
      vertexShader: `varying vec3 vN; varying vec3 vP; varying vec3 vV;
        ${CURV_GLSL}
        void main(){ vN = normalize(normalMatrix * normal); vP = position; vec4 mv = curveMV(modelViewMatrix * vec4(position, 1.0)); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uA; uniform float uT; varying vec3 vN; varying vec3 vP; varying vec3 vV;
        float h31(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float vn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
        void main(){
          float mu = abs(dot(normalize(vN), normalize(vV)));
          float n = vn3(vP * 9.0) * 0.6 + vn3(vP * 23.0) * 0.4;
          float rim = pow(1.0 - mu, 1.6);
          float a = uA * (0.12 + 0.88 * rim) * smoothstep(0.25, 0.65, n + 0.15 * (1.0 - rim)) * smoothstep(-0.05, 0.2, vP.y + 0.1);
          if (a < 0.004) discard;
          gl_FragColor = vec4(vec3(0.97, 0.98, 1.0), a);
        }`,
    });
    this.wilson = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), this.wiMat);
    this.wilson.renderOrder = 5.6; this.wilson.frustumCulled = false; this.wilson.visible = false;
    // ---- 海面上沿著衝擊波往外擴散的白色水霧環
    this.srMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uR: { value: 0 }, uW: { value: 100 }, uA: { value: 0 } },
      vertexShader: `varying vec2 vXZ;
        ${CURV_GLSL}
        void main(){ vXZ = position.xy; vec4 mv = curveMV(modelViewMatrix * vec4(position, 1.0)); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uR; uniform float uW; uniform float uA; varying vec2 vXZ;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
        void main(){
          float d = length(vXZ), ang = d > 1e-5 ? atan(vXZ.y, vXZ.x) : 0.0;
          float x = (d - uR) / uW;
          float band = exp(-x * x * 2.0) * (x < 0.0 ? 1.0 : 0.7) + 0.25 * exp(-max(0.0, -x) * 0.35) * step(x, 0.0);      // 前緣最濃，後面拖著淡淡的水霧
          float n = vn(vec2(ang * 40.0, d / 90.0)) * 0.6 + vn(vec2(ang * 140.0, d / 25.0)) * 0.4;
          float a = uA * band * (0.45 + 0.75 * n);
          if (a < 0.004) discard;
          gl_FragColor = vec4(vec3(0.93, 0.95, 0.97), a);
        }`,
    });
    this.seaRing = new THREE.Mesh(new THREE.PlaneGeometry(2, 2, 1, 1), this.srMat);
    this.seaRing.rotation.x = -Math.PI / 2; this.seaRing.renderOrder = 5.05; this.seaRing.frustumCulled = false; this.seaRing.visible = false;
    // ---- 第 41.57 版：衝擊波本體：3D 的球殼（邊緣一圈被壓縮的空氣發白發亮，從哪個角度看都是透視正確的球面，貼海面的部分就是一圈水霧）
    this.shMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
      uniforms: { uA: { value: 0 }, uT: { value: 0 }, uGlow: { value: 0 } },
      vertexShader: `varying vec3 vN; varying vec3 vP; varying vec3 vV;
        ${CURV_GLSL}
        void main(){ vN = normalize(normalMatrix * normal); vP = position; vec4 mv = curveMV(modelViewMatrix * vec4(position, 1.0)); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uA; uniform float uT; uniform float uGlow; varying vec3 vN; varying vec3 vP; varying vec3 vV;
        float h31(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float vn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
        void main(){
          float mu = abs(dot(normalize(vN), normalize(vV)));
          float rim = pow(1.0 - mu, 5.0);
          float n = vn3(vP * 16.0 + uT * 0.4) * 0.6 + vn3(vP * 47.0) * 0.4;
          float ground = smoothstep(0.12, 0.0, vP.y);      // 貼海面的那一圈特別濃（水霧被掀起來）
          float a = uA * (rim * 0.85 + 0.035 + ground * 0.35) * (0.55 + 0.9 * n) * smoothstep(-0.01, 0.02, vP.y);
          if (a < 0.004) discard;
          vec3 c = mix(vec3(1.0, 0.95, 0.88), vec3(1.0, 0.62, 0.3), uGlow * 0.7);
          gl_FragColor = vec4(c * (1.0 + 0.6 * rim), min(a, 0.9));
        }`,
    });
    this.shell = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 48), this.shMat);
    this.shell.renderOrder = 5.65; this.shell.frustumCulled = false; this.shell.visible = false;
    // 第 45.14 版（使用者：核爆上面的光環多邊形的感覺太明顯）：圓盤與側面帶子都拿掉高頻的放射狀條紋（原本 ang × 34、× 47，看起來像一片片的面），
    //   邊緣改成更寬的柔邊；從側面平視時淡掉（原本平視會壓成一條硬邊的亮帶、看得到筒狀的邊）；帶子 96 → 256 段
    // ---- 第 41.57 版：凝結環：蕈狀雲周圍水平的圓盤狀光環（衝擊波經過潮濕空氣層時凝結；被火球照成橘紅色）
    for (let k = 0; k < 3; k++) {
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
        uniforms: { uA: { value: 0 }, uIn: { value: 0.5 }, uGlow: { value: 0 }, uSeed: { value: k * 17.3 }, uLit: { value: 1 } },
        vertexShader: `varying vec2 vXY; varying vec3 vWP;
          ${CURV_GLSL}
          void main(){ vXY = position.xy; vWP = (modelMatrix * vec4(position, 1.0)).xyz; vec4 mv = curveMV(modelViewMatrix * vec4(position, 1.0)); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform float uA; uniform float uIn; uniform float uGlow; uniform float uSeed; uniform float uLit; varying vec2 vXY; varying vec3 vWP;
          float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
          void main(){
            float d = length(vXY), ang = d > 1e-5 ? atan(vXY.y, vXY.x) : 0.0;
            float n = vn(vec2(ang * 7.0 + uSeed, d * 5.0)) * 0.65 + vn(vec2(ang * 15.0 + uSeed, d * 11.0)) * 0.35;
            float band = smoothstep(uIn, uIn + (1.0 - uIn) * 0.55, d) * (1.0 - smoothstep(0.55, 1.0, d + (n - 0.5) * 0.1));
            float side = smoothstep(0.03, 0.3, abs(normalize(cameraPosition - vWP).y));
            float a = uA * band * (0.4 + 0.75 * n) * side;
            if (a < 0.004) discard;
            vec3 cool = vec3(0.88, 0.88, 0.9) * uLit;
            vec3 hot = mix(vec3(1.0, 0.42, 0.1), vec3(1.0, 0.8, 0.45), smoothstep(0.85, 0.5, d)) * 1.7;
            gl_FragColor = vec4(mix(cool, hot, uGlow), a);
          }`,
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2, 1, 1), mat);
      m.rotation.x = -Math.PI / 2; m.renderOrder = 5.4; m.frustumCulled = false; m.visible = false;
      // 環的厚度：側面看時是一條發亮的帶子（只有一片圓盤的話，側面看會變成一條線）
      const bmat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
        uniforms: { uA: { value: 0 }, uGlow: { value: 0 }, uSeed: { value: k * 17.3 }, uLit: { value: 1 } },
        vertexShader: `varying vec3 vP; varying vec3 vWP; varying vec3 vWN;
          ${CURV_GLSL}
          void main(){ vP = position; vWP = (modelMatrix * vec4(position, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * vec3(position.x, 0.0, position.z)); vec4 mv = curveMV(modelViewMatrix * vec4(position, 1.0)); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform float uA; uniform float uGlow; uniform float uSeed; uniform float uLit; varying vec3 vP; varying vec3 vWP; varying vec3 vWN;
          float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
          void main(){
            float ang = length(vP.xz) > 1e-5 ? atan(vP.z, vP.x) : 0.0;
            float n = vn(vec2(ang * 9.0 + uSeed, vP.y * 2.5)) * 0.7 + vn(vec2(ang * 19.0 + uSeed, vP.y * 5.0)) * 0.3;
            float v = 1.0 - abs(vP.y) * 2.0;
            float facing = abs(dot(normalize(vWN), normalize(cameraPosition - vWP)));
            float a = uA * pow(smoothstep(0.0, 1.0, v), 1.6) * (0.4 + 0.75 * n) * smoothstep(0.08, 0.45, facing);
            if (a < 0.004) discard;
            vec3 c = mix(vec3(0.88, 0.88, 0.9) * uLit, vec3(1.0, 0.55, 0.18) * 1.8, uGlow);
            gl_FragColor = vec4(c, a);
          }`,
      });
      const band = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 256, 1, true), bmat);      // 第 45.14 版：96 → 256 段（遠看不再一段一段）
      band.renderOrder = 5.42; band.frustumCulled = false; band.visible = false;
      this.rings.push({ m, mat, band, bmat });
    }
    // ---- 蕈狀雲：一千多顆面向鏡頭的煙團（每幀由參數算出位置；由遠到近排序，半透明疊色才正確）
    const base = new THREE.PlaneGeometry(1, 1);
    this.puffGeo = new THREE.InstancedBufferGeometry();
    this.puffGeo.index = base.index; this.puffGeo.setAttribute('position', base.getAttribute('position'));
    this.puffGeo.setAttribute('iPos', new THREE.InstancedBufferAttribute(this.sortPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.puffGeo.setAttribute('iCol', new THREE.InstancedBufferAttribute(this.sortCol, 4).setUsage(THREE.DynamicDrawUsage));
    this.puffGeo.setAttribute('iMisc', new THREE.InstancedBufferAttribute(this.sortMisc, 4).setUsage(THREE.DynamicDrawUsage));
    this.puffGeo.instanceCount = 0;
    this.puffMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uSunV: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0.5, 0.5, 0.5) }, uHeatGain: { value: 3.4 } },
      vertexShader: `attribute vec3 iPos; attribute vec4 iCol; attribute vec4 iMisc;
        varying vec2 vUv; varying vec4 vCol; varying float vHeat; varying float vSeed;
        ${CURV_GLSL}
        void main(){
          vUv = position.xy * 2.0; vCol = iCol; vHeat = iMisc.z; vSeed = iMisc.w;
          vec4 mv = curveMV(viewMatrix * vec4(iPos, 1.0));
          float c = cos(iMisc.y), s = sin(iMisc.y);
          mv.xy += vec2(c * position.x - s * position.y, s * position.x + c * position.y) * iMisc.x;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `uniform vec3 uSunV; uniform vec3 uSunCol; uniform vec3 uAmb; uniform float uHeatGain;
        varying vec2 vUv; varying vec4 vCol; varying float vHeat; varying float vSeed;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
        float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
        void main(){
          float r = length(vUv);
          if (r > 1.0) discard;
          vec2 np = vUv * 1.7 + vSeed * 13.7;
          float n = fbm(np);
          float n2 = fbm(np * 2.6 + 5.3);
          // 花椰菜狀的輪廓：邊緣被雜訊咬出一團一團的起伏（第 41.57 版：邊緣更硬、細節更多）
          float a = smoothstep(1.0, 0.72, r + (n - 0.5) * 0.75 + (n2 - 0.5) * 0.25) * vCol.a;
          if (a < 0.004) discard;
          vec2 g = vec2(fbm(np + 3.1), fbm(np + 7.7)) - 0.5;
          vec3 nrm = normalize(vec3(vUv * 0.85 + g * 0.9, sqrt(max(0.05, 1.0 - r * r * 0.8))));
          float lit = clamp(dot(nrm, uSunV) * 0.6 + 0.45, 0.0, 1.0);
          vec3 col = vCol.rgb * (uAmb + uSunCol * lit) * (0.6 + 0.75 * n2);
          col *= mix(0.5, 1.0, smoothstep(0.3, 0.62, n2));      // 煙灰：凹處較暗，襯出火光
          // 火光：煙團中央、雜訊凹處最亮（從裡面透出來的火）
          float hk = vHeat * pow(clamp(1.15 - n2 * 0.9 - n * 0.25, 0.0, 1.0), 1.4) * (1.0 - 0.4 * r) * 1.35;
          vec3 hc = mix(vec3(1.0, 0.24, 0.03), vec3(1.0, 0.62, 0.18), clamp(vHeat * 1.4 - 0.1, 0.0, 1.0));
          hc = mix(hc, vec3(1.0, 0.92, 0.7), clamp(vHeat * 1.6 - 0.9, 0.0, 1.0));      // 最熱的地方白熱
          col += hc * hk * uHeatGain;
          gl_FragColor = vec4(col, a);
        }`,
    });
    this.puffMesh = new THREE.Mesh(this.puffGeo, this.puffMat);
    this.puffMesh.frustumCulled = false; this.puffMesh.renderOrder = 5.5;
    this.puffMesh.onBeforeRender = (_r, _s, cam) => {
      this.puffMat.uniforms.uSunV.value.copy(SMOKE_LIGHT.sunW).transformDirection(cam.matrixWorldInverse);
      this.puffMat.uniforms.uSunCol.value.copy(SMOKE_LIGHT.sun).multiplyScalar(1.35); this.puffMat.uniforms.uAmb.value.copy(SMOKE_LIGHT.amb).multiplyScalar(1.1);
    };
    // ---- 第 41.57 版：高溫的光暈（雲帽、爆心各一個：加亮的柔和光團，看起來像過曝的火光）
    const gc = document.createElement('canvas'); gc.width = gc.height = 128;
    const gx = gc.getContext('2d')!, gr = gx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.15)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    gx.fillStyle = gr; gx.fillRect(0, 0, 128, 128);
    const gtex = new THREE.CanvasTexture(gc);
    void gtex;
    const glowGeo = new THREE.PlaneGeometry(1, 1);
    const mkGlow = () => {
      const m = new THREE.Mesh(glowGeo, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
        uniforms: { uCol: { value: new THREE.Color(0, 0, 0) }, uS: { value: 1 } },
        vertexShader: `uniform float uS; varying vec2 vUv;
          ${CURV_GLSL}
          void main(){ vUv = position.xy * 2.0; vec4 mv = curveMV(viewMatrix * vec4(modelMatrix[3].xyz, 1.0)); mv.xy += position.xy * uS; gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform vec3 uCol; varying vec2 vUv;
          void main(){ float r = length(vUv); if (r > 1.0) discard; float g = exp(-r * r * 5.0) * 0.8 + exp(-r * r * 18.0) * 0.6; gl_FragColor = vec4(uCol * g, 1.0); }`,
      }));
      m.renderOrder = 6.6; m.frustumCulled = false; m.visible = false; return m;
    };
    this.glowCap = mkGlow(); this.glowBase = mkGlow();
    // ---- 第 41.57 版：地面的火：每個火點一組火舌（加亮混色、會閃動）；火點在引爆時沿著陸地撒下去
    const quad = new THREE.PlaneGeometry(1, 1);
    const mkInst = (arr: Float32Array) => { const g = new THREE.InstancedBufferGeometry(); g.index = quad.index; g.setAttribute('position', quad.getAttribute('position')); g.setAttribute('iF', new THREE.InstancedBufferAttribute(arr, 4)); g.instanceCount = 0; return g; };
    this.fireGeo = mkInst(this.fireP); this.fsGeo = mkInst(this.fireP3);
    this.fireMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
      uniforms: { uT: { value: 0 }, uK: { value: 0 } },
      vertexShader: `attribute vec4 iF; uniform float uT; uniform float uK; varying vec2 vUv; varying float vSeed;
        ${CURV_GLSL}
        void main(){
          vSeed = fract(iF.w * 0.731); vUv = position.xy + 0.5;
          float sz = iF.w * (0.8 + 0.25 * sin(uT * 6.0 + vSeed * 40.0)) * uK;
          vec4 mv = curveMV(viewMatrix * vec4(iF.xyz, 1.0));
          vec2 up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xy; float l = length(up); vec2 u = l > 0.05 ? up / l : vec2(0.0, 1.0); vec2 r = vec2(u.y, -u.x);
          mv.xy += r * position.x * sz * 0.8 + u * (position.y + 0.45) * sz * 1.7;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `uniform float uT; varying vec2 vUv; varying float vSeed;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
        void main(){
          vec2 q = vUv; float x = (q.x - 0.5) * 2.0;
          float n = vn(vec2(q.x * 5.0 + vSeed * 20.0, q.y * 3.0 - uT * 3.5)) * 0.6 + vn(vec2(q.x * 11.0, q.y * 7.0 - uT * 6.0)) * 0.4;
          float w = (1.0 - q.y) * 0.9 + 0.1;
          float f = smoothstep(w, w * 0.25, abs(x) + (n - 0.5) * 0.6) * smoothstep(1.0, 0.35, q.y + (n - 0.5) * 0.45) * smoothstep(0.0, 0.08, q.y);
          if (f < 0.01) discard;
          vec3 c = mix(vec3(1.0, 0.25, 0.03), vec3(1.0, 0.75, 0.3), f * (1.0 - q.y));
          gl_FragColor = vec4(c * f * 1.6, 1.0);
        }`,
    });
    this.fire = new THREE.Mesh(this.fireGeo, this.fireMat); this.fire.frustumCulled = false; this.fire.renderOrder = 5.3; this.fire.visible = false;
    // 黑煙：每個火點三團煙一直往上冒、變大、變淡（全部在著色器裡算，不用每幀更新）
    this.fsMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uT: { value: 0 }, uK: { value: 0 }, uAmb: { value: new THREE.Color(0.5, 0.5, 0.5) } },
      vertexShader: `attribute vec4 iF; uniform float uT; uniform float uK; varying vec2 vUv; varying float vA; varying float vSeed;
        ${CURV_GLSL}
        void main(){
          vSeed = fract(iF.w * 0.731); vUv = position.xy * 2.0;
          float k = float(gl_InstanceID - (gl_InstanceID / 3) * 3);
          float u = fract(uT * 0.035 + k / 3.0 + vSeed);
          vec3 p = iF.xyz + vec3(140.0 * u * u + 30.0 * sin(vSeed * 50.0), 60.0 + 1100.0 * u, 60.0 * u * u);
          float sz = (iF.w * 0.9 + 650.0 * u) * uK;
          vA = 0.42 * smoothstep(0.0, 0.08, u) * (1.0 - u) * uK;
          vec4 mv = curveMV(viewMatrix * vec4(p, 1.0));
          mv.xy += position.xy * sz;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `uniform vec3 uAmb; varying vec2 vUv; varying float vA; varying float vSeed;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
        void main(){
          float r = length(vUv);
          float n = vn(vUv * 2.2 + vSeed * 9.0) * 0.6 + vn(vUv * 5.0 + vSeed * 3.0) * 0.4;
          float a = smoothstep(1.0, 0.5, r + (n - 0.5) * 0.6) * vA;
          if (a < 0.004) discard;
          gl_FragColor = vec4(uAmb * vec3(0.32, 0.29, 0.27) * (0.7 + 0.5 * n), a);
        }`,
    });
    this.fsmoke = new THREE.Mesh(this.fsGeo, this.fsMat); this.fsmoke.frustumCulled = false; this.fsmoke.renderOrder = 5.35; this.fsmoke.visible = false;
    this.group.add(this.fire, this.fsmoke);
    this.group.add(this.seaRing, this.wilson, this.shell, ...this.rings.flatMap(r => [r.m, r.band]), this.puffMesh, this.fireball, this.flashSource, this.glowCap, this.glowBase);
    this.group.visible = false;
    this.fireball.renderOrder = 5.44; this.glowBase.renderOrder = 5.43; this.flashSource.renderOrder = 5.45;
    this.group.traverse((o) => { if (o !== this.group) o.userData.ro0 = o.renderOrder; });
    // 第 42.17 版（使用者回報：核爆的地面煙塵蓋在更近的 Stingray V 字航跡上面）：核爆的元件也加入距離分層（見 fxOrder.ts），不再永遠排在最前面的固定順序
    this.group.traverse((o) => { if (o !== this.group && o.userData.ro0 !== undefined) regFxByDist(o, (o.renderOrder - 5) * 0.04, (c) => c.distanceTo(this.pos)); });      // 組內先後：原本 5.05～6.6 → 偏移 0～0.064（約 1.4 km 的距離差）      // 不含群組本身（群組的 renderOrder 會變成所有子物件的群組順序）      // 第 41.88 版：記下各元件原本的繪製順序（見 setRank）
    // 第 41.60 版：體積雲模式下，每個核爆元件依「離鏡頭的實際距離」和雲比前後（見 VolumetricSky 的 fxFragTail）：
    //   每個像素拿雲的距離圖比對，比雲近就畫在雲前面，比雲遠就被雲遮住。看板（煙團、火焰、黑煙、光暈）用每顆自己的位置算距離
    const occl = (m: THREE.ShaderMaterial, pos: string) => { m.userData.fxPos = pos; m.userData.fxDepth = true; m.userData.fxRasterDepth = true; };
    occl(this.puffMat, 'iPos'); occl(this.fireMat, 'iF.xyz'); occl(this.fsMat, 'p');
    occl(this.glowBase.material as THREE.ShaderMaterial, 'modelMatrix[3].xyz'); occl(this.glowCap.material as THREE.ShaderMaterial, 'modelMatrix[3].xyz');
    occl(flashMaterial, 'modelMatrix[3].xyz');
    for (const m of [this.fbMat, this.wiMat, this.shMat, this.srMat, ...this.rings.flatMap(r => [r.mat, r.bmat])]) occl(m, '(modelMatrix * vec4(position, 1.0)).xyz');
    (scene.userData.mirrorHide ||= []).push(this.puffMesh, this.wilson, this.seaRing, this.shell, ...this.rings.flatMap(r => [r.m, r.band]), this.glowCap, this.glowBase);
    // 每顆煙團的固定參數
    for (let i = 0; i < NPUFF; i++) {
      const P = this.P, o = i * 6;
      P[o] = i < N_CAP ? (i / N_CAP) * Math.PI * 2 * 7.0 + rand(-0.2, 0.2) : rand(0, Math.PI * 2);      // 雲帽：沿環的角度（繞 7 圈，打散）
      P[o + 1] = rand(0, Math.PI * 2);      // 剖面上的角度（渦流）
      P[o + 2] = rand(0.7, 1.15);           // 半徑的變化
      P[o + 3] = rand(0.75, 1.3);           // 大小
      P[o + 4] = Math.random();             // 亂數（貼圖、高度）
      P[o + 5] = Math.random();
    }
  }

  get active() { return this.t >= 0; }
  /** 第 45.06 版：空中的蘑菇雲還看得到嗎（演出結束〔END〕後頂部還留 CAP_TAIL 秒）；星空、銀河要等它消失才淡入 */
  get mushroomVisible() { return this.t >= 0 && this.t < END + CAP_TAIL; }
  /**
   * 星空、銀河的減淡量（1 = 全部減淡，0 = 完全出現）。
   * 第 45.17 版（使用者指定）：地面煙塵（基浪）完全消失的那一刻開始，用 30 秒淡入（不管蘑菇雲上層）。
   *   基浪每一團在 24 + 9·prof + 5·rand 秒開始散、9 秒散完，最後一團在爆炸後 47 秒消失（基浪迴圈也在 47 秒結束）→ 47～77 秒淡入
   */
  get mushroomCover() {
    if (this.t < 0) return 0;
    // 第 45.18 版（使用者看過 45.17 的「47 秒開始」後指定：提前 10 秒）：爆炸後 37 秒開始淡入，30 秒完成（67 秒完全出現）
    const t0 = SURGE_END - 10;
    if (this.t <= t0) return 1;
    const u = Math.min(1, (this.t - t0) / 30);
    return 1 - u * u * (3 - 2 * u);
  }
  detonate(pos: THREE.Vector3) {
    this.pos.copy(pos); this.t = 0; this.shockPassed = false; this.group.visible = true; this.surgeT0 = -1; this.surgeSeen = false; this.surgeGoneT = -1;
    // 火點：在爆心周圍的陸地上隨機撒（海面不會起火）；越靠近爆心越密
    let nf = 0;
    for (let i = 0; i < NFIRE * 12 && nf < NFIRE; i++) {
      const r = BURN_R * Math.pow(Math.random(), 0.7), th = Math.random() * Math.PI * 2;
      const x = pos.x + r * Math.cos(th), z = pos.z + r * Math.sin(th), h = terrainHeight(x, z);
      if (h < 4) continue;
      this.fireP[nf * 4] = x; this.fireP[nf * 4 + 1] = h; this.fireP[nf * 4 + 2] = z; this.fireP[nf * 4 + 3] = rand(70, 190) * (1.3 - 0.5 * r / BURN_R) + Math.random() * 0.001;
      for (let k = 0; k < 3; k++) for (let j = 0; j < 4; j++) this.fireP3[(nf * 3 + k) * 4 + j] = this.fireP[nf * 4 + j];
      nf++;
    }
    for (const g of [this.fireGeo, this.fsGeo]) { (g.getAttribute('iF') as THREE.InstancedBufferAttribute).needsUpdate = true; }
    this.fireGeo.instanceCount = nf; this.fsGeo.instanceCount = nf * 3;
    this.fire.visible = this.fsmoke.visible = false;      // 第 41.65 版：不畫火焰與一柱一柱的黑煙（品質不好，從上面看是一粒一粒黑點），改成地面的焦痕與熔岩裂紋
  }
  /** 第 41.81 版：地面煙塵開始翻起的時間（衝擊波碰到地面／海面），-1 = 還沒 */
  private surgeT0 = -1;
  /** 第 45.18 版：地面煙塵出現過了嗎；最後一團消失的時間（-1 = 還沒） */
  private surgeSeen = false; surgeGoneT = -1;
  /**
   * 第 41.88 版：同時有好幾顆核爆時，各元件的繪製順序原本是固定值，不同核爆的元件互相穿插（遠處的蕈狀雲帽畫在近處的雲柱上面）。
   *   主程式每幀依離鏡頭的距離排名（0 = 最遠）呼叫：遠的整組先畫、近的整組後畫，每一組內部維持原本的先後
   */
  setRank(rank: number) {
    void rank;      // 第 42.17 版：多顆核爆之間改由距離排序（fxOrder 的 regFxByDist），不再用排名
  }
  clear() { this.t = -1; this.glow = 0; this.group.visible = false; this.burn.set(0, 0, 0, 0); this.emb.set(0, 0, 0, 0); this.flash = 0; this.waves.length = 0; this.puffGeo.instanceCount = 0; }

  /** 雲帽中心的高度（公尺）。第 41.57 版：整段演出約 45 秒，雲帽 20 秒內衝上 7～8 公里 */
  private capH(t: number) { return this.pos.y + 300 * Math.min(1, t / 2) + 8000 * (1 - Math.exp(-Math.max(0, t - 0.8) / 10)); }
  /** 雲層的洞（給體積雲與一般立體雲）；沒有核爆時是 null */
  hole(): NukeHole | null {
    if (this.t < 0) return null;
    const recoveryStart = END - 9;
    const t = this.t, Rs = nukeShockR(Math.min(t, recoveryStart)), dz = Math.max(300, this.cloudBase - this.pos.y);
    const reach = Rs > dz ? Math.sqrt(Rs * Rs - dz * dz) : 0;
    const Rmax = 22500;      // 第 41.70 版：推開雲的半徑 200%（11,250 → 22,500）
    const R = Rmax * Math.tanh((1.1 * reach) / Rmax);
    if (R < 1) return null;
    const recovery = smooth01((t - recoveryStart) * 1.35 / 37.5);
    const s = 1 - recovery * recovery * recovery;
    if (s <= 0) return null;
    return { x: this.pos.x, z: this.pos.z, R, R2: R * 1.8 + 1500, s, boost: 0.7 * Math.exp(-t / 20) + 0.3 };      // 被擠開的雲分散在較寬的一圈（太濃會變成一面雲牆擋住視線）
  }

  update(dt: number, cam: THREE.Camera) {
    if (this.t < 0) return;
    this.t += dt;
    const t = this.t, P = this.P, c = this.pos;
    if (t > CLEAR_T) { this.clear(); return; }
    { const h = this.hole(); this.nkHoleU.value.set(c.x, c.z, h ? h.R * Math.min(1, h.s * 1.5) : 0); }
    // ---- 地面燒焦與起火：熱輻射一瞬間把爆心周圍燒黑，火一直燒；演出結束後慢慢退去
    // 第 41.64 版：火與黑煙在演出結束後 25 秒內熄滅；地面的焦痕留 60 秒，慢慢褪掉（先從外緣縮回來，再整體變淡）
    const afterK = t < END ? 1 : Math.max(0, 1 - (t - END) / 25);
    const scorchK = 1;      // 45.97：焦土不再褪掉（保留到這一關重來，見 main.applyNukeScars）
    const fireK = Math.min(1, Math.max(0, (t - 0.4) / 2.5)) * afterK;
    this.burn.set(c.x, c.z, BURN_R * 1.05 * (0.55 + 0.45 * scorchK), Math.min(1, t / 0.4) * Math.min(1, scorchK * 1.6));
    this.emb.set(fireK, t, Math.min(1, Math.max(0, (t - 1.5) / 5)) * (1 - smooth01((t - (SCORCH_T0 + 25)) / 45)), 0);
    this.fireMat.uniforms.uT.value = t; this.fireMat.uniforms.uK.value = fireK;
    this.fsMat.uniforms.uT.value = t * 3; this.fsMat.uniforms.uK.value = Math.min(1, Math.max(0, (t - 1.5) / 5)) * afterK;
    this.fsMat.uniforms.uAmb.value.copy(SMOKE_LIGHT.amb).add(SMOKE_LIGHT.sun);
    if (t >= END + CAP_TAIL) {
      // The cloud opening and ground scorch still update during this phase.
      // All visible explosion smoke and light have already faded out.
      this.group.visible = false;
      this.puffGeo.instanceCount = 0;
      this.flash = this.glow = 0;
      this.waves.length = 0;
      if (!this.shockPassed && nukeShockR(t) >= cam.position.distanceTo(c)) this.shockPassed = true;
      return;
    }
    // ---- 閃光與照明（第 41.57 版：火光從頭到尾都是整個場景的主光源）
    const fl = t < 0.04 ? t / 0.04 : Math.exp(-(t - 0.04) / 0.76) * 0.88 + 0.12 * Math.exp(-(t - 0.04) / 2.0);
    this.flash = fl > 0.00001 ? fl : 0;
    // 瞬間眩光比場景照明退得快，讓玩家能看到餘下的受光面與陰影
    const pulse = t < 0.04 ? t / 0.04 : Math.exp(-(t - 0.04) / 0.16);
    this.flashSource.visible = pulse > 0.007;
    this.flashSource.material.uniforms.uPulse.value = pulse * BLAST_BRIGHTNESS;
    this.flashSource.position.set(c.x, c.y + 140, c.z);
    const fbI = (t < 0.12 ? t / 0.12 : 1) * Math.exp(-t / 4);
    const capGlow = Math.min(1, t) * (0.4 + 0.6 * Math.exp(-Math.max(0, t - 6) / 12));
    // ---- 火球
    const Rf = 950 * (1 - Math.exp(-t / 0.45)) * (1 + 0.2 * Math.min(1, t / 4));
    this.fireball.visible = fbI > 0.01;
    if (this.fireball.visible) {
      this.fireball.position.set(c.x, Math.max(c.y, this.capH(t) - 150 * Math.min(1, t / 3)), c.z);
      this.fireball.scale.set(Rf, Rf * (1 - 0.25 * Math.min(1, t / 4)), Rf);
      this.fbMat.uniforms.uT.value = t; this.fbMat.uniforms.uI.value = (1.4 + 9 * fl + 3 * fbI) * BLAST_BRIGHTNESS;
      this.fbMat.uniforms.uHeat.value = 0.45 + 0.75 * Math.exp(-t / 2.5);
      this.fbMat.uniforms.uA.value = Math.min(1, fbI * 4);      // 火球逐漸變透明、由雲帽的煙團接手
    }
    // ---- 威爾遜雲
    const Rs = nukeShockR(t);
    const wa = t < 0.2 ? 0 : t < 0.7 ? (t - 0.2) / 0.5 : Math.max(0, 1 - (t - 0.7) / 2.2);
    this.wilson.visible = wa > 0.01;
    if (this.wilson.visible) { this.wilson.position.copy(c); this.wilson.scale.setScalar(Rs * 0.97); this.wiMat.uniforms.uA.value = 0.55 * wa * Math.min(1.3, this.humidity); }
    // ---- 海面的水霧環
    // 第 41.81 版：原本只有爆心高度 < 2,500 m 才有地面煙塵與水霧環；用 NUKE 打空中目標（海面上方幾千公尺）時常常完全沒有地面煙霧。
    //   改成離地 8,000 m 內都有：衝擊波碰到地面／海面那一刻才開始翻起來，越高越淡（2,500 m 以下照原本）
    const gy = Math.max(0, terrainHeight(c.x, c.z)), hAg = Math.max(0, c.y - gy);
    const ground = hAg < 8000, groundK = hAg < 2500 ? 1 : Math.max(0.45, 1 - (hAg - 2500) / 10000);
    if (ground && this.surgeT0 < 0 && (Rs >= hAg || t > 0.8 && hAg < 2500)) this.surgeT0 = Math.max(0.8, t);
    const surgeOn = ground && this.surgeT0 >= 0;
    this.seaRing.visible = surgeOn && t > 0.2 && t < 25;
    if (this.seaRing.visible) {
      const groundR = Rs > hAg ? Math.sqrt(Rs * Rs - hAg * hAg) : 0;
      const half = groundR + 900;
      this.seaRing.position.set(c.x, 3, c.z); this.seaRing.scale.set(half, half, 1);
      this.srMat.uniforms.uR.value = groundR / half; this.srMat.uniforms.uW.value = (90 + 0.035 * groundR) / half;
      this.srMat.uniforms.uA.value = 0.8 * groundK * Math.min(1, (t - this.surgeT0 + 0.6) / 0.6) * Math.max(0, 1 - t / 25);
    }
    // ---- 衝擊波：3D 的球殼（第 41.57 版起不用畫面上的正圓折射）
    this.waves.length = 0;
    this.shell.visible = t < 25;
    if (this.shell.visible) {
      this.shell.position.copy(c); this.shell.scale.setScalar(Math.max(1, Rs));
      this.shMat.uniforms.uA.value = 0.65 * Math.min(1, t / 0.1) * Math.max(0, 1 - t / 25) * (0.6 + 0.4 * Math.min(1.3, this.humidity));
      this.shMat.uniforms.uT.value = t; this.shMat.uniforms.uGlow.value = Math.max(fbI, capGlow);
    }
    // 第 41.70 版：衝擊波經過的空氣扭曲（和飛彈爆炸的擠壓效果同一個後製）：沿著球殼在畫面上的輪廓擴散，頭幾秒最強、之後慢慢消失
    if (t < 12 && Rs > 50) {
      const k = 10 * (2.2 * Math.min(1, t / 0.08) * Math.exp(-t / 3.2) + 0.25 * Math.max(0, 1 - t / 12));      // 第 41.73 版：使用者要求顯著 1000%（強度 ×10）
      this.waves.push({ p: _w.copy(c), t: Math.min(0.999, t / 12), size: 0, R: Rs, k: k * 0.5, gy: Math.max(0, terrainHeight(c.x, c.z)) });
    }
    const camD = cam.position.distanceTo(c);
    if (!this.shockPassed && Rs >= camD) this.shockPassed = true;
    // ---- 蕈狀雲
    const H = this.capH(t), A = 400 + 2600 * (1 - Math.exp(-t / 9)), a = 300 + 900 * (1 - Math.exp(-t / 8));
    const grow = Math.min(1, t / 1.8);      // 頭兩秒雲帽從火球裡長出來
    const smokeK = Math.min(1, t / 40);
    // 由下往上淡出：淡出的高度從爆心往上掃到雲帽頂
    const fadeP = smooth01((t - (END - 17)) / 17), hf = c.y - 1500 + (H + a * 1.6 - c.y + 3000) * fadeP;
    const vfade = (y: number) => fadeP <= 0 ? 1 : smooth01((y - hf) / 1800);
    const capFadeProgress = smooth01((t - (END - 17)) / (17 + CAP_TAIL));
    const capFadeHeight = c.y - 1500 + (H + a * 1.6 - c.y + 3000) * capFadeProgress;
    const capFade = (y: number) => capFadeProgress <= 0 ? 1 : smooth01((y - capFadeHeight) / 2400);
    const sun = SMOKE_LIGHT.sunW;
    const view = cam.matrixWorldInverse.elements, projection = cam.projectionMatrix.elements;
    const curvature = this.puffMat.defines?.EARTH_CURVE !== undefined ? CURV_K : 0;
    const perspective = (cam as THREE.PerspectiveCamera).isPerspectiveCamera && projection[12] === 0 && projection[13] === 0;
    const cp = cam.position;
    let n = 0, capVisibility = 0;
    const put = (x: number, y: number, z: number, size: number, r: number, g: number, b: number, alpha: number, heat: number, seed: number, shade: number, ownFade = false) => {
      if (!ownFade) alpha *= vfade(y);
      if (alpha < 0.01) return;
      if (perspective) {
        const dx = x - cp.x, dz = z - cp.z;
        const dy = y - cp.y - (dx * dx + dz * dz) * curvature;
        const depth = -(view[2] * dx + view[6] * dy + view[10] * dz);
        if (depth <= 0) return;
        // A rotated, camera-facing square fits inside this radius in view space.
        const radius = size * 0.708 + 2;
        const vx = view[0] * dx + view[4] * dy + view[8] * dz;
        const vy = view[1] * dx + view[5] * dy + view[9] * dz;
        if (Math.abs(vx * projection[0] - depth * projection[8]) > depth + radius * Math.abs(projection[0]) ||
            Math.abs(vy * projection[5] - depth * projection[9]) > depth + radius * Math.abs(projection[5])) return;
      }
      const o3 = n * 3, o4 = n * 4;
      this.iPos[o3] = x; this.iPos[o3 + 1] = y; this.iPos[o3 + 2] = z;
      this.iCol[o4] = r * shade; this.iCol[o4 + 1] = g * shade; this.iCol[o4 + 2] = b * shade; this.iCol[o4 + 3] = alpha;
      this.iMisc[o4] = size; this.iMisc[o4 + 1] = seed * 6.28 + t * 0.03 * (seed - 0.5); this.iMisc[o4 + 2] = heat; this.iMisc[o4 + 3] = seed;
      n++;
    };
    // 煙的顏色：火光還很強時是被燻黑的紅褐色（襯出火光），冷卻後變成被太陽照亮的灰白色
    const sr = 0.42 + 0.5 * smokeK, sg = 0.27 + 0.65 * smokeK, sb = 0.2 + 0.72 * smokeK;
    // 雲帽：環狀渦流（外側往上、頂部往外、外緣往下、底部往內捲）
    for (let i = 0; i < N_CAP; i++) {
      const o = i * 6, phi = P[o], psi = P[o + 1] - t * 0.22, rr = P[o + 2], sz = P[o + 3];
      const ar = a * rr * grow, rad = A * grow + ar * Math.cos(psi) * 0.95;
      const x = c.x + rad * Math.cos(phi), z = c.z + rad * Math.sin(phi), y = H + ar * Math.sin(psi) * 0.75;
      _v.set(x - c.x, (y - H) * 1.3, z - c.z).normalize();
      const shade = 0.55 + 0.45 * Math.max(0, _v.dot(sun) * 0.5 + 0.5);
      const bottom = Math.max(0, -Math.sin(psi));
      const core = Math.max(0, 1 - Math.abs(rad - A * grow) / (ar + 1) * 0.6);
      capVisibility = Math.max(capVisibility, capFade(y));
      const heat = capGlow * (0.55 + 0.6 * bottom) * (0.8 + 0.5 * core) + fbI * 0.9;
      put(x, y, z, a * 1.45 * sz * grow + 60, sr, sg, sb, 0.88 * capFade(y), heat, P[o + 4], shade, true);
    }
    // 雲帽頂部：圓頂（從上面看不會是一個甜甜圈）
    for (let i = 0; i < N_DOME; i++) {
      const o = (N_CAP + i) * 6, phi = P[o], u = Math.sqrt(P[o + 4]) * 0.95, sz = P[o + 3];
      const rad = (A + a * 0.4) * u * grow;
      const x = c.x + rad * Math.cos(phi), z = c.z + rad * Math.sin(phi), y = H + a * 0.55 * (1 - u * u) * grow + a * 0.1;
      _v.set(x - c.x, (y - H) * 1.3 + a * 0.3, z - c.z).normalize();
      const shade = 0.6 + 0.4 * Math.max(0, _v.dot(sun) * 0.5 + 0.5);
      capVisibility = Math.max(capVisibility, capFade(y));
      put(x, y, z, a * 1.6 * sz * grow + 60, sr, sg, sb, 0.82 * capFade(y), capGlow * (0.7 + 0.8 * (1 - u)) + fbI * 0.8, P[o + 5], shade, true);
    }
    // The last illuminated puff controls the tail of the scene light.
    const capLight = capGlow * smooth01((capVisibility - 0.013) / 0.987);
    this.glow = Math.max(this.fireball.visible ? fbI : 0, capLight);
    const rise = smooth01((t - 0.4) / 4.6);
    const lightY = Math.max(c.y + 140, H - 150) + a * 0.48 * rise;
    this.lightPosition.set(c.x, lightY, c.z);
    // 煙柱：從地面往上長到雲帽底部，往上翻滾流動，頂端變寬（接到雲帽）；下半段被火光照亮
    const stemTop = H - a * 0.55, stemVis = Math.min(1, Math.max(0, (t - 1.2) / 6));
    if (stemVis > 0) for (let i = 0; i < N_STEM; i++) {
      const o = (N_CAP + N_DOME + i) * 6;
      const u = (P[o + 4] + t * 0.05) % 1, h = c.y * 0.2 + u * (stemTop - c.y * 0.2) * stemVis;
      if (h < 5) continue;
      const rs = (170 + 330 * (1 - Math.exp(-t / 10))) * (0.35 + 0.65 * P[o + 2]) * (1 + 1.6 * Math.pow(u, 3));
      const th = P[o] + t * 0.15;
      const x = c.x + rs * Math.cos(th), z = c.z + rs * Math.sin(th);
      const fade = Math.min(1, u / 0.06) * Math.min(1, (1 - u) / 0.12);
      _v.set(Math.cos(th), 0, Math.sin(th));
      const shade = 0.5 + 0.5 * Math.max(0, _v.dot(sun) * 0.5 + 0.5);
      put(x, h, z, (330 + 400 * (1 - Math.exp(-t / 10))) * P[o + 3] * (1 + Math.pow(u, 3)), sr, sg, sb, 0.78 * fade, capGlow * (0.55 + 0.5 * (1 - u)) + fbI * 0.5, P[o + 5], shade);
    }
    // 基浪：爆心周圍貼著地面往外翻滾的一圈煙塵（被火光照成橘紅色）
    let surgeLive = 0;
    if (surgeOn && t < SURGE_END) {
      // 第 41.57 版：不是一圈甜甜圈，而是蓋住地面的一大片扁橢圓形煙塵（中間厚、邊緣薄，一直往外翻滾擴大）
      // 第 41.64 版：退場不再是被一條高度線由下往上切掉。每一團煙各自在 24～44 秒之間（外圈先、中心最後）慢慢散掉：
      //   變淡的同時變大、往上飄、顏色褪成灰白，火光先熄
      const Rb = 5200 * (1 - Math.exp(-(t - this.surgeT0) / 7.5)),      // 高空引爆：從衝擊波碰到地面的那一圈（由 0 長大），不會一出現就很大
        surgeA = groundK * Math.min(1, (t - this.surgeT0) / 2), Hb = 250 + 900 * Math.min(1, t / 10);
      for (let i = N_CAP + N_DOME + N_STEM; i < NPUFF - N_RING; i++) {
        const o = i * 6, phi = P[o] + t * 0.02 * (P[o + 5] - 0.5), q = Math.sqrt((P[o + 2] - 0.7) / 0.45);
        const rr = Rb * (0.12 + 0.88 * q), onset = smooth01((t - this.surgeT0 - 1.4 * q) / 1.6), prof = Math.sqrt(Math.max(0, 1 - Math.pow(rr / (Rb * 1.05), 2)));
        const x = c.x + rr * Math.cos(phi), z = c.z + rr * Math.sin(phi);
        const y = Math.max(30, terrainHeightCached(this, i, x, z)) + 40 + Hb * prof * (0.25 + 0.75 * P[o + 4]);
        _v.set(Math.cos(phi), 0.5, Math.sin(phi)).normalize();
        const shade = 0.65 + 0.35 * Math.max(0, _v.dot(sun) * 0.5 + 0.5);
        const d = smooth01((t - (24 + 9 * prof + 5 * P[o + 5])) / 9);      // 這一團散掉的進度 0～1
        if (d >= 1) continue;
        const wsh = d * 0.35, sa = 0.7 * onset * surgeA * (0.55 + 0.45 * prof) * (1 - d) * (1 - d);
        if (sa >= 0.01) surgeLive++;      // 和 put 一樣的門檻：還會被畫出來的煙團
        put(x, y + d * (350 + 500 * P[o + 4]), z, (300 + 0.17 * Rb) * P[o + 3] * (0.7 + 0.5 * prof) * (1 + 0.9 * d), sr + 0.06 + wsh, sg + 0.05 + wsh, sb + 0.04 + wsh,
          sa, capGlow * (0.25 + 0.75 * prof * prof) * 0.85 * (1 - smooth01(d * 2.5)), P[o + 5], shade, true);
      }
    }
    // 第 45.18 版（使用者：不要用推算的）：地面煙塵「實際上最後一團不再畫出來」的那一刻記下來，星空、銀河從這一刻起 30 秒淡入。
    //   沒有地面煙塵的高空引爆，以基浪結束的時間（SURGE_END）代替
    if (surgeLive > 0) this.surgeSeen = true;
    else if (this.surgeGoneT < 0 && (this.surgeSeen || t >= SURGE_END)) this.surgeGoneT = t;
    // The two halos use their own heights. Ground haze can clear while the cap
    // is still visibly lighting the scene.
    const g1 = this.glow * BLAST_BRIGHTNESS;
    const g2 = Math.max(fbI, capGlow) * vfade(c.y + 200) * BLAST_BRIGHTNESS;
    this.glowCap.visible = g1 > 0.001 && t > 0.15;
    this.glowBase.visible = g2 > 0.001 && t > 0.15;
    if (this.glowCap.visible) {
      const uniforms = (this.glowCap.material as THREE.ShaderMaterial).uniforms;
      this.glowCap.position.copy(this.lightPosition);
      uniforms.uS.value = (A + a) * 3.0 * grow + 900;
      uniforms.uCol.value.setRGB(0.95 * g1, 0.42 * g1, 0.1 * g1);
    }
    if (this.glowBase.visible) {
      const uniforms = (this.glowBase.material as THREE.ShaderMaterial).uniforms;
      this.glowBase.position.set(c.x, c.y + 200, c.z);
      uniforms.uS.value = 3200 + 2200 * Math.min(1, t / 10);
      uniforms.uCol.value.setRGB(0.9 * g2, 0.36 * g2, 0.08 * g2);
    }
    // 凝結環：雲帽下緣、雲帽上方各一圈；半徑跟著衝擊波長出來，最後停在雲帽寬度的幾倍
    // 第 41.59 版：凝結環改成一圈一圈的煙團（被火光照成橘色的薄煙，有厚度、會翻動），不再是一片平面
    const RING = [[H - a * 0.35, 0.58, 4.6 * A], [H + a * 0.6, 0.64, 3.3 * A]];
    const perRing = N_RING / 2, ringBase = NPUFF - N_RING;
    for (const r of this.rings) r.m.visible = r.band.visible = false;
    for (let k = 0; k < 2; k++) {
      const ra = Math.min(1, Math.max(0, (t - 1.5 - k) / 2.5)) * Math.min(1.3, this.humidity);
      if (ra < 0.01) continue;
      const rad = Math.max(200, Math.min(RING[k][2], Rs * 0.9)), rIn = RING[k][1], w = rad * (1 - rIn);
      const glowK = Math.min(1, capGlow * 1.1);
      // 光環本體（平面＋側面的帶子）淡一點，外面包一層薄薄的橘色煙
      const rg = this.rings[k];
      rg.m.visible = rg.band.visible = true;
      rg.m.position.set(c.x, RING[k][0], c.z); rg.m.scale.set(rad, rad, 1);
      rg.mat.uniforms.uA.value = 0.5 * ra * vfade(RING[k][0]); rg.mat.uniforms.uIn.value = rIn; rg.mat.uniforms.uGlow.value = glowK;
      rg.mat.uniforms.uLit.value = rg.bmat.uniforms.uLit.value = SMOKE_LIGHT.amb.r + SMOKE_LIGHT.sun.r * 0.6;
      rg.band.position.set(c.x, RING[k][0], c.z); rg.band.scale.set(rad * (rIn + 0.45 * (1 - rIn)), w * 0.1, rad * (rIn + 0.45 * (1 - rIn)));
      rg.bmat.uniforms.uA.value = 0.3 * ra * vfade(RING[k][0]); rg.bmat.uniforms.uGlow.value = glowK;
      for (let j = 0; j < perRing; j++) {
        const o = (ringBase + k * perRing + j) * 6;
        const phi = (j / perRing) * Math.PI * 2 + P[o] * 0.05 + t * 0.01 * (k ? -1 : 1);
        const u = P[o + 4], rr = rad * rIn + w * (0.3 + 0.4 * u);      // 煙只貼著環的中線，不蓋住整圈的形狀
        const x = c.x + rr * Math.cos(phi), z = c.z + rr * Math.sin(phi);
        const y = RING[k][0] + (P[o + 5] - 0.5) * w * 0.05;
        _v.set(Math.cos(phi), 0.6, Math.sin(phi)).normalize();
        const shade = 0.75 + 0.25 * Math.max(0, _v.dot(sun) * 0.5 + 0.5);
        const edge = 1 - Math.abs(u - 0.45) * 1.4;      // 環的中線最濃，內外緣淡
        put(x, y, z, w * (0.05 + 0.04 * P[o + 3]) + 90, 0.92, 0.88, 0.84, 0.12 * ra * Math.max(0.15, edge), glowK * (0.3 + 0.25 * (1 - u)), P[o + 5], shade);
      }
    }
    // Billboards are view-aligned planes. Their compositing order is view depth,
    // including the same curvature adjustment used by the vertex shader.
    for (let i = 0; i < n; i++) {
      const x = this.iPos[i * 3] - cp.x, z = this.iPos[i * 3 + 2] - cp.z;
      const y = this.iPos[i * 3 + 1] - cp.y - (x * x + z * z) * curvature;
      this.dist[i] = -(view[2] * x + view[6] * y + view[10] * z);
      this.order[i] = i;
    }
    const ord = this.order.subarray(0, n);
    ord.sort((p, q) => this.dist[q] - this.dist[p]);
    for (let k = 0; k < n; k++) {
      const i = ord[k];
      this.sortPos[k * 3] = this.iPos[i * 3]; this.sortPos[k * 3 + 1] = this.iPos[i * 3 + 1]; this.sortPos[k * 3 + 2] = this.iPos[i * 3 + 2];
      for (let j = 0; j < 4; j++) { this.sortCol[k * 4 + j] = this.iCol[i * 4 + j]; this.sortMisc[k * 4 + j] = this.iMisc[i * 4 + j]; }
    }
    this.puffGeo.instanceCount = n;
    for (const nm of ['iPos', 'iCol', 'iMisc']) { const at = this.puffGeo.getAttribute(nm) as THREE.InstancedBufferAttribute; at.clearUpdateRanges(); at.addUpdateRange(0, n * at.itemSize); at.needsUpdate = true; }
  }
  /** 基浪煙團底下的地面高度（每顆煙團的方向固定，只隨半徑變；每 0.5 秒重算一次） */
  _surgeH = new Float32Array(NPUFF); _surgeT = new Float32Array(NPUFF).fill(-9);
}
function terrainHeightCached(fx: NukeFX, i: number, x: number, z: number) {
  if (fx.t - fx._surgeT[i] > 0.5) { fx._surgeH[i] = terrainHeight(x, z); fx._surgeT[i] = fx.t; }
  return fx._surgeH[i];
}
function smooth01(x: number) { const v = Math.min(1, Math.max(0, x)); return v * v * (3 - 2 * v); }
