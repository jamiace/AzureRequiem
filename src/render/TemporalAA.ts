import * as THREE from 'three';
import { LOD_T } from './lodFade';
import { Pass } from 'postprocessing';
import { T101F, T101_NSEC } from '../world/t101Fall';
import { AZR_FIX } from './azrFix';

/**
 * 第 45.27 版（使用者：整個畫面做反鋸齒，用 AMD 那一套）：時間性反鋸齒＋RCAS 銳化，取代原本的 FXAA。
 *   做法和 AMD FidelityFX Super Resolution 2（FSR 2）的「原生解析度反鋸齒」同一套原理（瀏覽器的 WebGL 不能呼叫 FSR 2 本體與 DLSS，
 *   DLSS 只能在原生 DirectX／Vulkan 程式裡用 NVIDIA 的函式庫）：
 *   ① 不透明場景每一幀把投影往次像素方向偏一點（Halton 2、3 序列，16 幀一輪），每個像素在 8 幀裡取到像素內不同的位置；
 *   ①' 這一幀的顏色在偏移前的像素中心重新取樣（Catmull-Rom），每幀的樣本對齊後再累積（FSR 2 也是在輸出的像素中心重建）；
 *   ② 用場景的深度與這一幀、上一幀的鏡頭，把每個像素對回上一幀畫面的位置（取 3 × 3 鄰近最近的深度，物體邊緣跟著前景走），
 *      Catmull-Rom 取樣上一幀的累積畫面（不會越疊越糊）；
 *   ③ 上一幀的顏色限制在這一幀 3 × 3 鄰近顏色的範圍裡（YCoCg 色彩空間、平均 ± 標準差的方盒；被遮住又露出來、會動的東西不會拖影）；
 *   ④ 依亮度加權混合（亮點不會閃）；新的一幀佔 6%，畫面上移動越快佔越多（每幀 24 像素以上佔 25%）【提案】；
 *      鏡頭幾乎不動時顏色範圍放寬到 ± 2.5 個標準差（不超過鄰近的最小最大值），移動超過每幀 3 像素收緊到 ± 1 個【提案】；
 *   ⑤ 最後用 RCAS（FSR 1 的銳化，照 AMD 公開的演算法寫，MIT 授權）把累積造成的些微柔化補回來。
 *   機體、近處的飛機、半透明特效不在這裡（它們在雲之後才直接畫到畫面上，用瀏覽器的多重取樣反鋸齒）。
 *   會移動的物體（遠處的飛機、飛彈、船、Stingray）：每一幀比對它們的世界矩陣，有動的另外畫一張「畫面上的移動量」，對回上一幀時用它（見 VelocityPass）。
 */
const VS = /* glsl */`
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }`;

const RESOLVE_FS = /* glsl */`
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tHist;
uniform sampler2D tVel;
uniform vec2 uTexel;
uniform mat4 uInvProj;
uniform mat3 uCurRot;
uniform mat3 uPrevRotInv;
uniform vec3 uDelta;
uniform mat4 uPrevProj;
uniform float uValid;
uniform float uVelOn;
uniform vec2 uBlend;
uniform vec2 uJit;
uniform sampler2D tCloudM;
uniform float uSplit;
varying vec2 vUv;
vec3 toYC(vec3 c) { return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b); }
vec3 fromYC(vec3 y) { return vec3(y.x + y.y - y.z, y.x + y.z, y.x - y.y - y.z); }
// Catmull-Rom 取樣（5 次雙線性）
vec3 texCR(sampler2D tx, vec2 uv) {
  vec2 sp = uv / uTexel, tp = floor(sp - 0.5) + 0.5, f = sp - tp;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, o12 = w2 / w12;
  vec2 t0 = (tp - 1.0) * uTexel, t3 = (tp + 2.0) * uTexel, t12 = (tp + o12) * uTexel;
  vec3 r = texture(tx, vec2(t12.x, t0.y)).rgb * (w12.x * w0.y) + texture(tx, vec2(t0.x, t12.y)).rgb * (w0.x * w12.y)
         + texture(tx, t12).rgb * (w12.x * w12.y) + texture(tx, vec2(t3.x, t12.y)).rgb * (w3.x * w12.y) + texture(tx, vec2(t12.x, t3.y)).rgb * (w12.x * w3.y);
  float ws = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(r / ws, vec3(0.0));
}
void main() {
  ivec2 P = ivec2(gl_FragCoord.xy), MX = textureSize(tColor, 0) - 1;
  vec3 cur = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), mn = vec3(1e9), mx = vec3(-1e9);
  float dmin = 2.0; ivec2 dP = P;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 Q = clamp(P + ivec2(i, j), ivec2(0), MX);
    vec3 c = toYC(max(texelFetch(tColor, Q, 0).rgb, vec3(0.0)));
    m1 += c; m2 += c * c; mn = min(mn, c); mx = max(mx, c);
    float d = texelFetch(tDepth, Q, 0).r;
    if (d < dmin) { dmin = d; dP = Q; }
  }
  // 這一幀的畫面整個偏了一個次像素（投影偏移）：在偏移前的像素中心重新取樣（Catmull-Rom），每幀的樣本才對得齊（不然鏡頭靜止時邊緣會跟著偏移的序列輕微抖動）
  cur = clamp(toYC(texCR(tColor, vUv - uJit)), mn, mx);
  // 對回上一幀：先看會動的物體的移動量，沒有就用鏡頭的移動（靜止的場景）
  vec2 vel;
  vec4 mv = uVelOn > 0.5 ? texelFetch(tVel, dP, 0) : vec4(0.0);
  // 46.81：b = 1 → 這裡上一幀是倒塌中的 101（著色器裡移動的網格），這一幀露出背景：不相信歷史（不然塔的殘影留在原處、半透明）
  float disocc = uVelOn > 0.5 ? texelFetch(tVel, P, 0).b : 0.0;
  if (mv.a > 0.5) vel = mv.xy;
  else {
    vec2 uvD = (vec2(dP) + 0.5) * uTexel;
    vec4 vp = uInvProj * vec4(uvD * 2.0 - 1.0, dmin * 2.0 - 1.0, 1.0); vp.xyz /= vp.w;
    vec4 pc = uPrevProj * vec4(uPrevRotInv * (uCurRot * vp.xyz + uDelta), 1.0);
    vel = (pc.w > 0.0 ? pc.xy / pc.w * 0.5 + 0.5 : vec2(-9.0)) - uvD;
  }
  vec2 huv = vUv + vel;
  float a = uBlend.x;
  float vpx = length(vel / uTexel);
  a = mix(a, uBlend.y, clamp(vpx / 24.0, 0.0, 1.0));
  // 鏡頭幾乎不動（畫面上每幀移動不到半個像素）時，上一幀的顏色可以離這一幀的鄰近範圍遠一點（細線、遠處的細節才收斂得穩，不會因為每幀偏移不同而閃）；移動越快範圍越緊（不拖影）
  float gam = mix(2.5, 1.0, smoothstep(0.5, 3.0, vpx));
  if (disocc > 0.5 || mv.a > 0.5) gam = 1.0;
  if (disocc > 0.5 && mv.a < 0.5) a = max(a, uBlend.y);
  if (uValid < 0.5 || any(lessThan(huv, vec2(0.0))) || any(greaterThan(huv, vec2(1.0)))) a = 1.0;
  vec3 res = cur;
  if (a < 1.0) {
    vec3 mean = m1 / 9.0, sd = sqrt(max(m2 / 9.0 - mean * mean, vec3(0.0)));
    vec3 bmn = max(mn, mean - sd * gam), bmx = min(mx, mean + sd * gam);
    vec3 h = toYC(texCR(tHist, huv));
    vec3 hRaw = h, cc = 0.5 * (bmx + bmn), ex = 0.5 * (bmx - bmn) + vec3(1e-4), v = h - cc, av = abs(v / ex);
    float ma = max(av.x, max(av.y, av.z));
    if (ma > 1.0) h = cc + v / ma;
    // 畫面上幾乎沒有移動的像素：歷史只差一點點（次像素的細線、遠處的小東西這一幀剛好沒取到）就相信歷史，不裁（不然這類細節每幾幀就跳一次）；
    //   差很多（爆炸閃光、天色變化）才照裁切的結果【提案】：每幀移動 0.15～1 像素之間漸變，差距 0.06～0.25（亮度 0～1）之間漸變
    float stat = (disocc > 0.5 || mv.a > 0.5) ? 0.0 : 1.0 - smoothstep(0.15, 1.0, vpx);
    h = mix(h, hRaw, stat * (1.0 - smoothstep(0.06, 0.25, length(hRaw - h))));
    float wc = a / (1.0 + cur.x), wh = (1.0 - a) / (1.0 + h.x);
    res = (cur * wc + h * wh) / (wc + wh);
  }
  // 46.82（導演：抗鋸齒不作用在雲、霧、煙塵上）：體積雲蓋住的像素用這一幀原本的值——不混歷史、不做抖動的重新取樣
  //   （雲是在沒有抖動的位置算的，重新取樣會讓雲每幀偏 ±0.5 像素）。雲的覆蓋率用雲本身 resolve 後的不透明度（tCloudOv）
  if (uSplit > 0.5) {
    float cm = smoothstep(0.03, 0.35, texture(tCloudM, vUv).a);
    if (cm > 0.0) res = mix(res, toYC(max(texelFetch(tColor, P, 0).rgb, vec3(0.0))), cm);
  }
  gl_FragColor = vec4(max(fromYC(res), vec3(0.0)), 1.0);
}`;

// RCAS（Robust Contrast Adaptive Sharpening，AMD FidelityFX FSR 1，MIT 授權）：十字形 5 點，依局部對比決定銳化量，不會產生亮暗邊
const RCAS_FS = /* glsl */`
uniform sampler2D tSrc;
uniform float uSharp;
uniform sampler2D tCloudM;
uniform float uSplit;
varying vec2 vUv;
void main() {
  ivec2 P = ivec2(gl_FragCoord.xy), MX = textureSize(tSrc, 0) - 1;
  vec3 b = texelFetch(tSrc, clamp(P + ivec2(0, 1), ivec2(0), MX), 0).rgb;
  vec3 d = texelFetch(tSrc, clamp(P + ivec2(-1, 0), ivec2(0), MX), 0).rgb;
  vec3 e = texelFetch(tSrc, P, 0).rgb;
  vec3 f = texelFetch(tSrc, clamp(P + ivec2(1, 0), ivec2(0), MX), 0).rgb;
  vec3 h = texelFetch(tSrc, clamp(P + ivec2(0, -1), ivec2(0), MX), 0).rgb;
  float sharp = uSharp;
  if (uSplit > 0.5) sharp *= 1.0 - smoothstep(0.03, 0.35, texture(tCloudM, vUv).a);      // 46.82：雲上不銳化
  if (sharp > 0.0) {
    float bL = b.g + 0.5 * (b.b + b.r), dL = d.g + 0.5 * (d.b + d.r), eL = e.g + 0.5 * (e.b + e.r), fL = f.g + 0.5 * (f.b + f.r), hL = h.g + 0.5 * (h.b + h.r);
    float nz = 0.25 * (bL + dL + fL + hL) - eL;
    float lmx = max(max(max(bL, dL), max(eL, fL)), hL), lmn = min(min(min(bL, dL), min(eL, fL)), hL);
    nz = clamp(abs(nz) / max(lmx - lmn, 1e-5), 0.0, 1.0);
    nz = -0.5 * nz + 1.0;
    vec3 mn4 = min(min(b, d), min(f, h)), mx4 = max(max(b, d), max(f, h));
    vec3 hitMin = mn4 / (4.0 * mx4 + 1e-5), hitMax = (1.0 - mx4) / (4.0 * mn4 - 4.0 - 1e-5);
    vec3 lobeRGB = max(-hitMin, hitMax);
    float lobe = max(-0.1875, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * sharp * nz;
    e = clamp((lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0), 0.0, 1.0);
  }
  gl_FragColor = vec4(e, 1.0);
  #include <colorspace_fragment>
}`;

// 會動的物體：這一幀與上一幀的位置投影到畫面上，輸出移動量（uv 單位）；被場景擋住的部分丟掉（和場景的深度比，留一點誤差：地球曲率、植被等著色器的位移）
const VEL_VS = /* glsl */`
uniform mat4 uPrevModel;
uniform mat4 uPrevVP;
uniform mat4 uCurVP;
varying vec4 vCurC;
varying vec4 vPrevC;
varying float vViewZ;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vCurC = uCurVP * wp;
  vPrevC = uPrevVP * (uPrevModel * vec4(position, 1.0));
  vec4 mvp = viewMatrix * wp;
  vViewZ = -mvp.z;
  gl_Position = projectionMatrix * mvp;
}`;
const VEL_FS = /* glsl */`
uniform sampler2D tDepth;
uniform vec2 uNF;
varying vec4 vCurC;
varying vec4 vPrevC;
varying float vViewZ;
void main() {
  float d = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r;
  float sz = uNF.x * uNF.y / (uNF.y - d * (uNF.y - uNF.x));
  if (vViewZ > sz * 1.01 + 3.0) discard;
  vec2 c = vCurC.xy / vCurC.w * 0.5 + 0.5, pr = vPrevC.xy / max(vPrevC.w, 1e-4) * 0.5 + 0.5;
  gl_FragColor = vec4(vPrevC.w > 0.0 ? pr - c : vec2(-9.0), 0.0, 1.0);
}`;

// 46.81：倒塌中的 101（Port03：頂點帶 aSec，著色器照 uSecM 每節的矩陣移動；網格自己的世界矩陣不動 → 原本的移動量偵測抓不到）：
//   這一幀用 uSecM、上一幀用 uSecP 算每個頂點在畫面上的移動量。另外先把上一幀的位置畫成 b = 1（露出背景的範圍，見 RESOLVE_FS）
const SEC_HEAD = `attribute float aSec; uniform mat4 uSecM[${T101_NSEC}]; uniform mat4 uSecP[${T101_NSEC}];
vec3 secCur(vec3 p) { return aSec > 1.5 ? (uSecM[int(aSec + 0.5) - 2] * vec4(p, 1.0)).xyz : p; }
vec3 secPrev(vec3 p) { return aSec > 1.5 ? (uSecP[int(aSec + 0.5) - 2] * vec4(p, 1.0)).xyz : p; }
`;
const VEL_SEC_VS = SEC_HEAD + VEL_VS.replace('vec4 wp = modelMatrix * vec4(position, 1.0);', 'vec4 wp = modelMatrix * vec4(secCur(position), 1.0);').replace('(uPrevModel * vec4(position, 1.0))', '(uPrevModel * vec4(secPrev(position), 1.0))');
const PREV_SEC_VS = SEC_HEAD + `void main() { gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(secPrev(position), 1.0); }`;
const PREV_SEC_FS = `void main() { gl_FragColor = vec4(0.0, 0.0, 1.0, 0.0); }`;
/** 46.81 實機 A/B：window.__azrT101Vel = false → 倒塌中的 101 不畫移動量（回到 46.80 的做法） */
const t101VelOn = () => (globalThis as any).__azrT101Vel !== false;

function fsMesh(mat: THREE.Material) { const m = new THREE.Mesh((Pass as any).fullscreenGeometry, mat); m.frustumCulled = false; const s = new THREE.Scene(); s.add(m); return s; }

/** 45.97：出擊預熱格（main 設定） */
export const TAA_WARM = { on: false };
export class TemporalAAPass extends Pass {
  /** RCAS 的銳化程度（AMD 的單位：stops，0 = 最強，越大越弱；負數 = 關閉） 【提案】0.5 */
  sharpStops = 0.5;
  /** 新的一幀佔多少：靜止／畫面上移動 24 像素以上 【提案】0.06／0.25 */
  blend = new THREE.Vector2(0.06, 0.25);
  private hist: THREE.WebGLRenderTarget[];
  private cur = 0;
  private valid = false;
  private resolveMat: THREE.ShaderMaterial;
  private rcasMat: THREE.ShaderMaterial;
  private resolveScene: THREE.Scene;
  private rcasScene: THREE.Scene;
  private fsCam = new THREE.Camera();
  private w = 1; private h = 1;
  private prevPos = new THREE.Vector3();
  private prevRotInv = new THREE.Matrix3();
  private prevProj = new THREE.Matrix4();
  private jIdx = 0;
  private jit = new THREE.Vector2();
  private savedP = [0, 0];
  private savedPI = new THREE.Matrix4();
  /** 會動的物體的移動量（VelocityPass 填）；null = 只用鏡頭的移動 */
  velTex: THREE.Texture | null = null;
  /** 46.82：雲的覆蓋率（每幀 render 時用 cloudMaskFn 取；null = 沒有雲，整張照常做 TAA）；split 由 window.__azrFix.aaSplit 控制 */
  cloudMaskFn: (() => THREE.Texture | null) | null = null;
  private cloudM = { value: null as THREE.Texture | null };
  private split = { value: 0 };
  constructor(private cam: THREE.PerspectiveCamera) {
    super('TemporalAAPass');
    const mk = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false });
    this.hist = [mk(), mk()];
    this.resolveMat = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: RESOLVE_FS, depthTest: false, depthWrite: false,
      uniforms: {
        tColor: { value: null }, tDepth: { value: null }, tHist: { value: null }, tVel: { value: null },
        uTexel: { value: new THREE.Vector2(1, 1) }, uInvProj: { value: new THREE.Matrix4() }, uCurRot: { value: new THREE.Matrix3() },
        uPrevRotInv: { value: new THREE.Matrix3() }, uDelta: { value: new THREE.Vector3() }, uPrevProj: { value: new THREE.Matrix4() },
        uValid: { value: 0 }, uVelOn: { value: 0 }, uBlend: { value: this.blend }, uJit: { value: new THREE.Vector2() },
        tCloudM: this.cloudM, uSplit: this.split,
      },
    });
    this.rcasMat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: RCAS_FS, depthTest: false, depthWrite: false, uniforms: { tSrc: { value: null }, uSharp: { value: 0 }, tCloudM: this.cloudM, uSplit: this.split } });
    this.resolveScene = fsMesh(this.resolveMat); this.rcasScene = fsMesh(this.rcasMat);
    this.needsDepthTexture = true;
  }
  setDepthTexture(t: THREE.Texture) { this.resolveMat.uniforms.tDepth.value = t; }
  setSize(w: number, h: number) {
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h; for (const t of this.hist) t.setSize(w, h);
    this.resolveMat.uniforms.uTexel.value.set(1 / w, 1 / h); this.valid = false;
  }
  /** 下一次的歷史作廢（換場景、鏡頭瞬間移動） */
  reset() { this.valid = false; }
  private static halton(i: number, b: number) { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }
  /** 不透明場景畫之前：投影偏移次像素 */
  jitterOn() {
    const p = this.cam.projectionMatrix.elements;
    this.savedP[0] = p[8]; this.savedP[1] = p[9]; this.savedPI.copy(this.cam.projectionMatrixInverse);
    this.jIdx = (this.jIdx % 16) + 1;
    LOD_T.value = this.jIdx;      // 第 45.28 版：遠處淡出的抖動跟著換（TAA 平均成平順的淡出）
    const jx = TemporalAAPass.halton(this.jIdx, 2) - 0.5, jy = TemporalAAPass.halton(this.jIdx, 3) - 0.5;
    p[8] += jx * 2 / this.w; p[9] += jy * 2 / this.h;
    // 投影矩陣第 3 欄加 δ，畫面上的東西往 −δ 移：這一幀像素 p 看到的是沒有偏移時 p + j 的位置 → 要取 q 的顏色就讀 q − j
    this.jit.set(jx / this.w, jy / this.h);
    this.cam.projectionMatrixInverse.copy(this.cam.projectionMatrix).invert();
  }
  jitterOff() {
    const p = this.cam.projectionMatrix.elements; p[8] = this.savedP[0]; p[9] = this.savedP[1];
    this.cam.projectionMatrixInverse.copy(this.savedPI);
  }
  render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget, outputBuffer: THREE.WebGLRenderTarget) {
    const cam = this.cam, u = this.resolveMat.uniforms;
    const pos = cam.getWorldPosition(_v);
    // 鏡頭瞬間移動（換場景、回放跳鏡頭）：歷史作廢
    if (pos.distanceTo(this.prevPos) > 800) this.valid = false;
    u.tColor.value = inputBuffer.texture;
    u.tHist.value = this.hist[this.cur ^ 1].texture;
    u.tVel.value = this.velTex; u.uVelOn.value = this.velTex ? 1 : 0;
    u.uInvProj.value.copy(cam.projectionMatrixInverse);
    u.uCurRot.value.setFromMatrix4(cam.matrixWorld);
    u.uPrevRotInv.value.copy(this.prevRotInv);
    u.uDelta.value.copy(pos).sub(this.prevPos);
    u.uPrevProj.value.copy(this.prevProj);
    u.uValid.value = this.valid ? 1 : 0;
    u.uJit.value.copy(this.jit);
    this.cloudM.value = this.cloudMaskFn ? this.cloudMaskFn() : null;
    this.split.value = this.cloudM.value && AZR_FIX.aaSplit ? 1 : 0;
    renderer.setRenderTarget(this.hist[this.cur]);
    renderer.render(this.resolveScene, this.fsCam);
    this.rcasMat.uniforms.tSrc.value = this.hist[this.cur].texture;
    this.rcasMat.uniforms.uSharp.value = this.sharpStops >= 0 ? Math.pow(2, -this.sharpStops) : 0;
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer);
    renderer.render(this.rcasScene, this.fsCam);
    // 這一幀的鏡頭存起來給下一幀用
    this.prevPos.copy(pos);
    this.prevRotInv.setFromMatrix4(cam.matrixWorld).transpose();
    this.prevProj.copy(cam.projectionMatrix);
    this.prevVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.cur ^= 1; this.valid = true;
  }
  // ---- 會動的物體的移動量
  private velRT: THREE.WebGLRenderTarget | null = null;
  private velMat: THREE.ShaderMaterial | null = null;
  private velScene = new THREE.Scene();
  private prevM = new WeakMap<THREE.Object3D, Float32Array>();
  private seen = new WeakMap<THREE.Object3D, number>();
  private proxies: THREE.Mesh[] = [];
  private frameNo = 0;
  private prevVP = new THREE.Matrix4();
  private curVP = new THREE.Matrix4();
  /** 這一幀有幾個會動的物體畫進移動量（量測用） */
  moving = 0;
  /**
   * 不透明場景畫完之後（投影還在偏移中）呼叫：找出世界矩陣和上一幀不同的網格，畫它們的移動量。
   *   只處理一般網格（Mesh）；實例化網格、點、線照鏡頭的移動處理。蒙皮網格用綁定姿勢的外形（大致的範圍）
   */
  captureMotion(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    const depth = this.resolveMat.uniforms.tDepth.value as THREE.Texture | null;
    const cam = this.cam, f = ++this.frameNo, list = this._mv; list.length = 0;
    const secList = this._sec; secList.length = 0;
    const secOn = T101F.U.uT101F.value > 0.5 && T101F.elapsed() <= T101F.end + 0.5 && t101VelOn();      // 上段沉完之後殘段不動：不再畫
    const mask = cam.layers;
    const visit = (o: THREE.Object3D) => {
      if (!o.visible) return;
      const m = o as THREE.Mesh;
      if (secOn && m.isMesh && m.geometry && m.geometry.getAttribute('aSec') && o.layers.test(cam.layers)) secList.push(m);
      if (m.isMesh && !(m as any).isInstancedMesh && o.frustumCulled && !(m.material as any).isShaderMaterial && o.layers.test(mask)) {      // 自訂著色器（海面、天空、地形）多半跟著鏡頭移動、表面的花紋卻固定在世界上：照鏡頭的移動處理
        const e = o.matrixWorld.elements; let p = this.prevM.get(o);
        if (!p) { p = new Float32Array(16); this.prevM.set(o, p); p.set(e); }
        else if (this.seen.get(o) === f - 1) {
          let moved = false; for (let i = 0; i < 16; i++) if (Math.abs(e[i] - p[i]) > 1e-4) { moved = true; break; }
          if (moved) list.push(o as THREE.Mesh);
        } else p.set(e);      // 隔了幾幀才又出現：從這一幀開始算
        this.seen.set(o, f);
      }
      const ch = o.children; for (let i = 0; i < ch.length; i++) visit(ch[i]);
    };
    visit(scene);
    // 45.97（ROG 實測：第三關出擊 3 秒，移動量的著色器才第一次編譯）：出擊預熱的那兩格沒有東西在動，這條路徑從沒畫過。預熱格放一個看不見的小方塊當成「會動的物體」畫一次
    if (TAA_WARM.on && !list.length && depth && this.valid) {
      const d = (this._warmBox ||= new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.01)));
      d.matrixWorld.copy(cam.matrixWorld); this.prevM.set(d, new Float32Array(d.matrixWorld.elements)); list.push(d);
    }
    // 46.81：101 每節上一幀的矩陣（上一幀沒畫 → 從這一幀開始算）
    const SP = this.secPrev;
    if (secList.length && this.secSeen !== f - 1) for (let i = 0; i < T101_NSEC; i++) SP[i].copy(T101F.mats[i]);
    if (secList.length) this.secSeen = f;
    this.moving = list.length + secList.length;
    this.velTex = null;
    if ((list.length || secList.length) && depth && this.valid) {
      if (!this.velRT) {
        this.velRT = new THREE.WebGLRenderTarget(this.w, this.h, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, stencilBuffer: false, generateMipmaps: false });
        this.velMat = new THREE.ShaderMaterial({ vertexShader: VEL_VS, fragmentShader: VEL_FS, uniforms: { uPrevModel: { value: new THREE.Matrix4() }, uPrevVP: { value: this.prevVP }, uCurVP: { value: this.curVP }, tDepth: { value: null }, uNF: { value: new THREE.Vector2() } } });
      }
      if (!this.velSecMat) {
        this.velSecMat = new THREE.ShaderMaterial({ vertexShader: VEL_SEC_VS, fragmentShader: VEL_FS, uniforms: { uPrevModel: { value: new THREE.Matrix4() }, uPrevVP: { value: this.prevVP }, uCurVP: { value: this.curVP }, tDepth: { value: null }, uNF: { value: new THREE.Vector2() }, uSecM: T101F.U.uSecM, uSecP: { value: this.secPrev } } });
        this.prevSecMat = new THREE.ShaderMaterial({ vertexShader: PREV_SEC_VS, fragmentShader: PREV_SEC_FS, depthTest: false, depthWrite: false, uniforms: { uSecP: { value: this.secPrev } } });
      }
      if (this.velRT.width !== this.w || this.velRT.height !== this.h) this.velRT.setSize(this.w, this.h);
      const vm = this.velMat!, pm = vm.uniforms.uPrevModel.value as THREE.Matrix4;
      vm.uniforms.tDepth.value = depth; vm.uniforms.uNF.value.set(cam.near, cam.far);
      const vs = this.velSecMat!; vs.uniforms.tDepth.value = depth; vs.uniforms.uNF.value.set(cam.near, cam.far);
      // 這一幀沒有偏移的投影 × 鏡頭
      const p = cam.projectionMatrix.elements, j8 = p[8], j9 = p[9]; p[8] = this.savedP[0]; p[9] = this.savedP[1];
      this.curVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); p[8] = j8; p[9] = j9;
      while (this.proxies.length < list.length) {
        const px = new THREE.Mesh(undefined, vm); px.matrixAutoUpdate = false; px.matrixWorldAutoUpdate = false; px.frustumCulled = false;
        px.onBeforeRender = () => { pm.fromArray(this.prevM.get(px.userData.src)!); vm.uniformsNeedUpdate = true; };
        this.proxies.push(px); this.velScene.add(px);
      }
      for (let i = 0; i < this.proxies.length; i++) {
        const px = this.proxies[i];
        if (i < list.length) { const o = list[i]; px.visible = true; px.geometry = o.geometry; (px as any).morphTargetInfluences = (o as any).morphTargetInfluences; (px as any).morphTargetDictionary = (o as any).morphTargetDictionary; px.matrixWorld.copy(o.matrixWorld); px.userData.src = o; px.layers.mask = 0xffffffff; }
        else { px.visible = false; px.userData.src = null; }
      }
      // 47.01：代理網格換成有形變的幾何（F-14 噴口、F-35 噴嘴片…）時，也要帶上原網格的形變權重；
      //   沒帶的話 three.js 在畫的時候讀 morphTargetInfluences.length 出錯，整幀中斷（截圖讀不到畫面就是這個）
      // 46.81：101（先畫上一幀的位置 b = 1，再畫這一幀的移動量蓋上去）
      while (this.secPx.length < secList.length * 2) {
        const k = this.secPx.length, px = new THREE.Mesh(undefined, k % 2 ? vs : this.prevSecMat!); px.matrixAutoUpdate = false; px.matrixWorldAutoUpdate = false; px.frustumCulled = false; px.renderOrder = k % 2 ? 1 : -1;
        this.secPx.push(px); this.velScene.add(px);
      }
      for (let i = 0; i < this.secPx.length; i++) {
        const px = this.secPx[i], o = secList[i >> 1];
        if (o) { px.visible = true; px.geometry = o.geometry; (px as any).morphTargetInfluences = (o as any).morphTargetInfluences; (px as any).morphTargetDictionary = (o as any).morphTargetDictionary; px.matrixWorld.copy(o.matrixWorld); px.layers.mask = 0xffffffff; (px.material as THREE.ShaderMaterial).uniforms.uPrevModel?.value.copy(o.matrixWorld); }
        else px.visible = false;
      }
      const prevRT = renderer.getRenderTarget(), cc = renderer.getClearColor(_c), ca = renderer.getClearAlpha(), ac = renderer.autoClear, cm = cam.layers.mask;
      renderer.setRenderTarget(this.velRT); renderer.setClearColor(0x000000, 0); renderer.clear(true, true, false);
      renderer.autoClear = false; cam.layers.enableAll();
      renderer.render(this.velScene, cam);
      cam.layers.mask = cm; renderer.autoClear = ac; renderer.setClearColor(cc, ca); renderer.setRenderTarget(prevRT);
      this.velTex = this.velRT.texture;
    }
    // 這一幀的矩陣存起來
    for (const o of list) this.prevM.get(o)!.set(o.matrixWorld.elements);
    if (secList.length) for (let i = 0; i < T101_NSEC; i++) SP[i].copy(T101F.mats[i]);
  }
  private _sec: THREE.Mesh[] = [];
  private secPx: THREE.Mesh[] = [];
  private secSeen = -9;
  private readonly secPrev: THREE.Matrix4[] = Array.from({ length: T101_NSEC }, () => new THREE.Matrix4());
  private velSecMat: THREE.ShaderMaterial | null = null;
  private prevSecMat: THREE.ShaderMaterial | null = null;
  private _mv: THREE.Mesh[] = [];
  private _warmBox: THREE.Mesh | null = null;
  dispose() { this.velRT?.dispose(); this.velMat?.dispose(); this.velSecMat?.dispose(); this.prevSecMat?.dispose(); for (const t of this.hist) t.dispose(); this.resolveMat.dispose(); this.rcasMat.dispose(); super.dispose(); }
}
const _v = new THREE.Vector3(), _c = new THREE.Color();
