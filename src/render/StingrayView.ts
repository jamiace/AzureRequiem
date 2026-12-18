import * as THREE from 'three';
import type { Sim, SimEvent } from '../game/Sim';
import type { BossPart, StingrayDirector } from '../game/Stingray';
import { BURN_SEC, BURN_FADE } from '../game/Stingray';
import { terrainHeight } from '../world/terrain';
import { Effects } from './Effects';
import { gltfInstance } from './GltfModels';
import { STINGRAY as C, STINGRAY_SIZE, STINGRAY_NOSE } from '../data/stingray';
import { rand } from '../core/math';
import { CURV_GLSL } from '../core/three-setup';
import { patchCrispMaterial } from './linear';
import { regFx, regFxByDist, segDist, hideSoft, showAll, fxObjects } from './fxOrder';
import { registerSeaLight } from './SeaLights';
const _fxE = new THREE.Vector3();
const SHOCK_PARTICLE_LIFETIME = 2;
const SHOCK_PARTICLE_SPEED = 0.3;
const SHOCK_RINGS = { count: 3, interval: 0.22, speed: 420, life: 2.8 };

const SHOCK_CAP_PROFILE_END = 0.25;

const _q2v = new THREE.Vector3();
function shockBeamGeometry() {
  const profile = Array.from({ length: 13 }, (_, i) => {
    const angle = i * Math.PI / 24;
    return new THREE.Vector2(Math.sin(angle), SHOCK_CAP_PROFILE_END * (1 - Math.cos(angle)));
  });
  profile.push(new THREE.Vector2(1, 1), new THREE.Vector2(0, 1));
  return new THREE.LatheGeometry(profile, 32).rotateX(-Math.PI / 2);
}

function shockBeamMaterial(core: boolean) {
  const mat = new THREE.ShaderMaterial({
    defines: core ? { SHOCK_CORE: 1 } : {},
    uniforms: { uOpacity: { value: 0 }, uTime: { value: 0 }, uBreakup: { value: 0 }, uLength: { value: 1 }, uCapFraction: { value: 0.01 } },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float uCapFraction;
      varying vec3 vLocal;
      varying vec3 vViewNormal;
      varying vec3 vToEye;
      varying vec3 vBeamAxis;
      void main() {
        const float capEnd = ${SHOCK_CAP_PROFILE_END.toFixed(2)};
        float axial = clamp(-position.z, 0.0, 1.0);
        float capScale = uCapFraction / capEnd;
        float bodyScale = (1.0 - uCapFraction) / (1.0 - capEnd);
        float beamDepth = axial <= capEnd ? axial * capScale : uCapFraction + (axial - capEnd) * bodyScale;
        vLocal = vec3(position.xy, -beamDepth);
        float capNormalZ = max(0.0, 1.0 - axial / capEnd) / uCapFraction;
        vec3 shapeNormal = vec3(position.xy, capNormalZ);
        if (axial >= 1.0 && dot(position.xy, position.xy) < 1e-6) shapeNormal.z = -1.0;
        vViewNormal = normalize(normalMatrix * shapeNormal);
        vec4 mv = modelViewMatrix * vec4(vLocal, 1.0);
        vToEye = -mv.xyz;
        vBeamAxis = mat3(modelViewMatrix) * vec3(0.0, 0.0, -1.0);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      uniform float uOpacity, uTime, uBreakup, uLength;
      varying vec3 vLocal, vViewNormal, vToEye, vBeamAxis;
      float shockHash(float x) { return fract(sin(x * 127.1) * 43758.5453); }
      float shockNoise(float x) {
        float cell = floor(x), f = fract(x);
        return mix(shockHash(cell), shockHash(cell + 1.0), f * f * (3.0 - 2.0 * f));
      }
      void main() {
        #include <logdepthbuf_fragment>
        float axial = clamp(-vLocal.z, 0.0, 1.0), meters = axial * uLength;
        float face = abs(dot(normalize(vViewNormal), normalize(vToEye)));
        float axialView = abs(dot(normalize(vToEye), normalize(vBeamAxis)));
        float nearFade = smoothstep(0.0, 8.0, meters);
        float farFade = 1.0 - smoothstep(0.91, 1.0, axial);
        float drift = meters * 0.004 - uTime * 4.0;
        float eddies = shockNoise(drift + vLocal.x * 2.6 + vLocal.y * 1.9);
        float filament = 0.5 + 0.5 * sin(drift * 3.4 + 8.0 * vLocal.x + 4.0 * vLocal.y + eddies * 3.0);
        float gaps = 0.62 * shockNoise(meters * 0.005 - uTime * 3.4) + 0.38 * shockNoise(meters * 0.013 + uTime * 2.2);
        float interrupted = mix(1.0, smoothstep(0.21, 0.51, gaps), uBreakup);
        #ifdef SHOCK_CORE
          float crossSection = pow(face, 1.8);
          vec3 light = mix(vec3(0.71, 0.86, 1.0), vec3(1.0), face * (0.65 + 0.35 * filament));
          float density = crossSection * (0.78 + 0.22 * filament);
        #else
          float rim = smoothstep(0.58, 0.9, face) * (1.0 - smoothstep(0.9, 1.0, face));
          vec3 light = mix(vec3(0.45, 0.66, 0.85), vec3(0.83, 0.93, 1.0), eddies);
          float density = face * (0.33 + 0.28 * eddies) + rim * 0.34 * filament;
        #endif
        float axialBoost = smoothstep(0.45, 0.96, axialView);
        float caps = axialBoost * smoothstep(0.8, 0.99, abs(dot(normalize(vViewNormal), normalize(vBeamAxis)))) *
          (1.0 - smoothstep(0.12, 0.99, length(vLocal.xy)));
        float alpha = uOpacity * max(max(density, 0.56 * axialBoost) * nearFade * farFade, 0.68 * caps) * interrupted;
        if (alpha < 0.002) discard;
        gl_FragColor = vec4(light, alpha);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: core ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  mat.userData.fxPos = "(modelMatrix * vec4(vLocal, 1.0)).xyz";
  mat.userData.maskAlpha = true;
  return mat;
}

/**
 * 第 42 版：Stingray（第二關頭目）的畫面。
 *   - 機體：models/stingray.glb（背景載入；還沒載好時先用簡單的三角翼外形）。
 *   - 光學迷彩：材質用「抖動透明」（alphaHash）淡出淡入——不是半透明混合，所以不必換到特效圖層，體積雲照樣能擋住它。
 *     完全隱形時整架不畫；只剩雲頂被推開的尾流。
 *   - 被擊毀的部件：武器類直接從模型上拿掉並冒煙；引擎熄火、冒黑煙。第四階段復活時裝回去。
 *   - 引擎噴焰、震盪束（充能時一條細線、發射時直徑 200 ft 的光柱）、CIWS 的雷射、沉沒時的連環爆炸。
 */
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _Y = new THREE.Vector3(0, 1, 0);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** 雲海的頂（公尺）：尾流畫在這個高度 */
const _Z = new THREE.Vector3(0, 0, 1);
const _q2 = new THREE.Quaternion();
const _tq = new THREE.Quaternion(), _tq2 = new THREE.Quaternion(), _tv = new THREE.Vector3(), _TZ = new THREE.Vector3(0, 0, 1);
/** 第 44.58 版（使用者指定：第二關就用陰雨天氣本身，不另外假設雲海）：尾流貼在目前天氣實際的雲頂（公尺，主程式每幀填入：
 *   體積雲模式＝體積雲主雲層的雲頂，陰雨 20,000 ft（47.12 前 11,000 ft）；一般立體雲模式＝立體雲的雲層頂）。原本固定 13,500／14,000 ft */
/** 47.15（導演 12-18：「主角，anzu，anzu尾流，都在20000ft」）：ANZU 尾流高度固定 20,000 ft，不跟雲頂（陰雨雲頂 25,000 ft）。47.14 是 11,000 ft */
export const WAKE_TOP_FIXED = 20000 * 0.3048;
export const WAKE_TOP = { value: WAKE_TOP_FIXED };
const wakeY = () => WAKE_TOP.value + 12;


/**
 * 第 42.6 版：雲頂的 V 字尾流（劇本：「這種體積的目標在雲中移動，雲頂一定會留下尾流」「那道尾流前方什麼都沒有」「從尾流寬度判斷……比航艦還大」）。
 *   Stingray 貼著雲頂飛（機體中心在雲頂下方幾十公尺）時，每 0.4 秒記一個點；每個點往兩側擴散（像船的尾浪，約 19.5° 的 V 字）。
 *   畫法：沿航跡一條帶子，著色器依「離航跡中線幾公尺」畫出：兩條翻起的亮白雲脊（V 字的兩臂）＋中間被機體推開、較暗的凹槽（很快填平）；
 *   雜訊讓邊緣碎裂、慢慢翻滾。起點就在（隱形的）機體所在處，前方沒有任何東西。影武者（漣漪的假目標）沒有尾流——這是分辨真假的線索之一。
 *   放在特效圖層（半透明、不寫深度）：會被雲頂凸起的雲團依距離遮住，看起來是嵌在雲裡，不是浮在上面的一張貼片。
 */
/** 第 42.7 版（使用者指定）：V 字航跡長 100,000 ft。每移動 120 m 記一點（用距離不用時間：空拍機模式凍結時不會疊成一條線）；V 字兩臂的張角約 4.6°（tan = 0.08），尾端半寬約 2.9 km */
/** 第 42.12 版：翼尖（模型座標，公尺；+z 往後）——從載入的 stingray.glb 量得 */
const WING_TIP = [495, 10.6, 128.4];
const _wt = new THREE.Vector3();
/** 第 42.14 版：機體戰損的格數與 6 種花樣（scale = 紋路細碎程度、cover = 覆蓋率、r = 範圍是部件命中半徑的幾倍） */
const SPOT_N = 40;
const DMG_VARIANTS = [
  { scale: 0.08, cover: 0.55, r: 1.3 }, { scale: 0.14, cover: 0.75, r: 1.7 }, { scale: 0.22, cover: 0.9, r: 1.1 },
  { scale: 0.05, cover: 0.6, r: 2.2 }, { scale: 0.3, cover: 0.45, r: 1.5 }, { scale: 0.11, cover: 0.95, r: 2.6 },
];
const WAKE_LEN = 100000 * 0.3048, WAKE_STEP = 120, WAKE_N = Math.ceil((WAKE_LEN / WAKE_STEP) * 1.3) + 3, WAKE_TAN = 0.08;
class CloudWake {
  private px = new Float32Array(WAKE_N); private pz = new Float32Array(WAKE_N); private dx = new Float32Array(WAKE_N); private dz = new Float32Array(WAKE_N);
  private age = new Float32Array(WAKE_N); private kk = new Float32Array(WAKE_N);
  private n = 0;
  private geo = new THREE.BufferGeometry();
  private pos = new Float32Array(WAKE_N * 2 * 3); private aw = new Float32Array(WAKE_N * 2 * 4);
  mesh: THREE.Mesh;
  private mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uHull: { value: 0 } },
    vertexShader: `${CURV_GLSL}
      attribute vec4 aW; varying vec4 vW; varying vec2 vXZ; varying vec3 vWP;
      void main(){ vW = aW; vec4 wp = modelMatrix * vec4(position, 1.0); vXZ = wp.xz; vWP = wp.xyz;
        vec4 mv = curveMV(viewMatrix * wp); gl_Position = projectionMatrix * mv; }`,
    // aW = (離中線幾公尺, 這一點的半寬 hw, 年齡 s, 強度)
    fragmentShader: `uniform float uTime; uniform float uHull; varying vec4 vW; varying vec2 vXZ; varying vec3 vWP;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
      float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
      void main(){
        float x = abs(vW.x), hw = vW.y, age = vW.z, k = vW.w;
        // 第 42.12 版（使用者指定：和玩家翼尖彩帶一樣，用尖頭延伸出來）：雲脊從翼尖的一個點開始，前 400 m 由 0 線性變寬到全寬；
        //   雜訊造成的左右擺動也從 0 開始，雲脊的起點一定落在翼尖上
        float tip = clamp(age / 400.0, 0.0, 1.0), nz = clamp(age / 1500.0, 0.0, 1.0);
        float rw = (110.0 + age * 0.02) * max(tip, 0.02);      // age = 離頂點的距離（m）                                         // 雲脊的寬度：越後面越寬、越散
        float n1 = fbm(vXZ / 340.0 + vec2(uTime * 0.010, -uTime * 0.008));      // 大塊的起伏（慢慢翻滾）
        float n2 = fbm(vXZ / 110.0 - vec2(uTime * 0.025, uTime * 0.018));       // 雲團
        float n3 = fbm(vXZ / 38.0 + vec2(uTime * 0.04, 0.0));                    // 細碎的邊緣
        float s = (x - hw) / rw + ((n1 - 0.5) * 1.6 + (n3 - 0.5) * 0.7) * nz;
        float lump = smoothstep(0.25, 0.75, n2);
        float crest = exp(-s * s * 2.0) * mix(1.0, 0.35 + 0.65 * lump, nz);                  // 兩條翻起的亮白雲脊（V 字的兩臂）
        float shIn = smoothstep(-1.6, -0.8, s) * (1.0 - smoothstep(-0.8, -0.1, s));      // 雲脊內側的陰影（第 42.11 版：只留緊貼雲脊的一條，中間那一片拿掉）
        float shOut = smoothstep(0.5, 1.1, s) * (1.0 - smoothstep(1.1, 2.6, s)) * 0.55;  // 雲脊外側的陰影（讓雲脊看起來是隆起的）
        float trench = 0.0;      // 第 42.11 版（使用者指定）：V 字只留兩臂，中間被推開的凹槽拿掉      // 中間被機體推開的凹槽（慢慢填平）
        float shade = clamp(max(max(shIn * 0.8, shOut), trench) * (0.35 + 0.75 * lump) * (0.6 + 0.6 * n3), 0.0, 1.0);
        float life = smoothstep(0.0, 6.0, age) * pow(max(0.0, 1.0 - age / ${WAKE_LEN.toFixed(1)}), 0.8) * k;
        float aS = shade * 0.72 * life, aC = clamp(crest, 0.0, 1.0) * 0.95 * life;
        float a = aS + aC * (1.0 - aS); if (a < 0.004) discard;
        vec3 cS = vec3(0.50, 0.56, 0.70), cC = vec3(1.0, 1.0, 1.0);
        gl_FragColor = vec4((cS * aS + cC * aC * (1.0 - aS)) / a, a);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  constructor(scene: THREE.Scene) {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aW', new THREE.BufferAttribute(this.aw, 4).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = []; for (let i = 0; i < WAKE_N - 1; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    this.geo.setIndex(idx); this.geo.setDrawRange(0, 0);
    this.mat.userData.wakeDepthSource = true;
    this.mat.userData.fxDepth = true;      // 依實際距離判斷被雲遮住多少（見 VolumetricSky 的 patchFxMaterial）
    this.mesh = new THREE.Mesh(this.geo, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 2; this.mesh.visible = false;
    // 第 42.17 版（使用者回報：核爆地面煙塵蓋住了比它近的 V 字航跡）：航跡原本固定 renderOrder 2，永遠最先畫、被所有半透明特效蓋掉。
    //   改成加入距離分層：距離 = 鏡頭到航跡最近一點（航跡長 30 km，取樣每 8 段）
    regFxByDist(this.mesh, 0, (c) => { const P = this.pos, m = this.n * 2; let d = 1e9; for (let i = 0; i < m; i += 8) d = Math.min(d, Math.hypot(P[i * 3] - c.x, P[i * 3 + 1] - c.y, P[i * 3 + 2] - c.z)); return d; });
    scene.add(this.mesh); (scene.userData.mirrorHide ||= []).push(this.mesh);
  }
  clear() { this.n = 0; this.mesh.visible = false; this.geo.setDrawRange(0, 0); }
  /** 依機體離雲頂的高度決定這一刻會不會留下尾流：貼在雲頂（上方 60 m 到下方 400 m）時全強；飛出雲上 250 m 或潛到 900 m 以下就沒有 */
  static strength(y: number) {
    const above = y - WAKE_TOP.value;
    if (above > 0) return Math.max(0, 1 - Math.max(0, above - 60) / 190);
    return Math.max(0, 1 - Math.max(0, -above - 400) / 500);
  }
  update(s2: StingrayDirector, dt: number, t: number, live: boolean) {
    const k = live ? 1 : 0;      // 第 42.11 版（使用者指定）：全程都有（不再只限機體貼著雲頂的搜索階段）
    const fl = Math.hypot(s2.fwd.x, s2.fwd.z) || 1, fx = s2.fwd.x / fl, fz = s2.fwd.z / fl;
    // 第 42.12 版修正：記錄的點是兩翼尖連線的中點（機體中心後方 128 m），移動距離也要用同一點量——
    //   上一版拿機體中心和它比，永遠差 128 m（> 120 m），每一幀都新增一點，點距只剩每幀移動的幾公尺，整條航跡被壓到約 1.5 km
    const tipNow = _wt.set(0, WING_TIP[1], WING_TIP[2]).applyQuaternion(s2.quat).add(s2.pos);
    const moved = this.n < 2 ? 1e9 : Math.hypot(tipNow.x - this.px[1], tipNow.z - this.pz[1]);
    if (this.n === 0 || moved >= WAKE_STEP) {      // 新增一點（最舊的往後推）
      if (k > 0.01 || this.n > 0) {
        const m = Math.min(this.n, WAKE_N - 1);
        this.px.copyWithin(1, 0, m); this.pz.copyWithin(1, 0, m); this.dx.copyWithin(1, 0, m); this.dz.copyWithin(1, 0, m); this.age.copyWithin(1, 0, m); this.kk.copyWithin(1, 0, m);
        this.n = m + 1;
      }
    }
    if (this.n === 0) { this.mesh.visible = false; return; }
    // 第 0 點永遠跟著機體（V 字的頂點就在隱形的機體那裡）
    // 第 42.12 版（使用者指定）：V 字的兩臂連在兩個翼尖上——頂點改在兩翼尖連線的中點（機體中心後方 128 m），
    //   起點的半寬＝半翼展（翼尖在模型的 ±495 m），雲脊一出來就在翼尖上
    const hull = WING_TIP[0];
    const tipC = _wt.set(0, WING_TIP[1], WING_TIP[2]).applyQuaternion(s2.quat).add(s2.pos);
    this.px[0] = tipC.x; this.pz[0] = tipC.z; this.dx[0] = fx; this.dz[0] = fz; this.kk[0] = k;
    let any = false;
    // 沿航跡從頂點（機體）量起的距離：age[] 這裡存的是距離（m）；超過 100,000 ft 的點丟掉
    this.age[0] = 0;
    for (let i = 1; i < this.n; i++) { this.age[i] = this.age[i - 1] + Math.hypot(this.px[i] - this.px[i - 1], this.pz[i] - this.pz[i - 1]); if (this.age[i] > WAKE_LEN) { this.n = i + 1; break; } }
    const tail = this.age[this.n - 1];      // 最尾端那一點：航跡還沒長滿時，尾端也要淡出（不能一刀切齊）
    const y0 = wakeY();
    // 機體在雲頂上方時（Boss 戰約高 900 m），尾流從翼尖的高度往後慢慢沉到雲頂（約 2.5 km 降到 1/e），看起來是從翼尖拖出來的
    const yTip = tipC.y;      // 第 42.12 版：起點和翼尖重疊（翼尖的高度，不論在雲頂上方或下方），往後慢慢回到雲頂
    for (let i = 0; i < this.n; i++) {
      const a = this.age[i], hw = hull + a * WAKE_TAN, y = y0 + (yTip - y0) * Math.exp(-a / 2500), ext = hw + 4 * (110 + a * 0.02) + 200;
      const rx = -this.dz[i], rz = this.dx[i];
      const o = i * 6;
      this.pos[o] = this.px[i] + rx * ext; this.pos[o + 1] = y; this.pos[o + 2] = this.pz[i] + rz * ext;
      this.pos[o + 3] = this.px[i] - rx * ext; this.pos[o + 4] = y; this.pos[o + 5] = this.pz[i] - rz * ext;
      const w = i * 8;
      const kv = this.kk[i] * Math.min(1, (tail - a) / 400);
      this.aw[w] = ext; this.aw[w + 1] = hw; this.aw[w + 2] = a; this.aw[w + 3] = kv;
      this.aw[w + 4] = -ext; this.aw[w + 5] = hw; this.aw[w + 6] = a; this.aw[w + 7] = kv;
      if (this.kk[i] > 0.01) any = true;
    }
    if (!any) { this.n = 0; this.mesh.visible = false; return; }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true; (this.geo.attributes.aW as THREE.BufferAttribute).needsUpdate = true;
    this.geo.setDrawRange(0, Math.max(0, this.n - 1) * 6);
    this.mat.uniforms.uTime.value = t % 3600; this.mat.uniforms.uHull.value = hull;
    this.mesh.visible = this.n > 1;
  }
}

export class StingrayView {
  root = new THREE.Group();
  private s2: StingrayDirector | null = null;
  private crashCopy: THREE.Object3D | null = null;
  /** 第 44.61 版（使用者回報：墜機動畫 ANZU 又出現雲的馬賽克）：滑翔替身也要走清晰繪製（原本只有 root 有，替身直接進了雲的半解析度合成） */
  private crispExtra: THREE.Object3D[] = [];
  private body: THREE.Object3D | null = null;
  private real = false;
  private mats: THREE.Material[] = [];
  private nodes = new Map<BossPart, THREE.Object3D>();
  beam: THREE.Mesh; beamCore: THREE.Mesh;
  private beamMat = shockBeamMaterial(false);
  private coreMat = shockBeamMaterial(true);
  private laserMat = new THREE.MeshBasicMaterial({ color: 0xff3a2a, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  private lasers: THREE.Mesh[] = [];
  private turretBase = new Map<THREE.Object3D, THREE.Quaternion>(); private turretYaw = new Map<THREE.Object3D, number>();
  // ---- 第 42.14 版：擊落後的碎片（InstancedMesh，最多 900 片）與焦黑
  private debrisAcc = 0; private localSmokeAcc = 0; private charK = 0; private burnAcc = 0; private burnSmoke = 0; private burnMp = 0;
  private crashSmokeLast = new Map<BossPart, THREE.Vector3>();
  private crashFxAnchors = new Map<BossPart, THREE.Vector3>();
  private smokeLast = new Map<BossPart, THREE.Vector3>();
  private charU = { uChg: { value: 0 }, uChgP: { value: new THREE.Vector3() }, uGlow: { value: 0 }, uChgT: { value: 0 }, uChar: { value: 0 }, uRootInv: { value: new THREE.Matrix4() }, uDmg: { value: 0 },
    uSpot: { value: Array.from({ length: SPOT_N }, () => new THREE.Vector4()) }, uSpotP: { value: Array.from({ length: SPOT_N }, () => new THREE.Vector4()) } };
  /** 第 42.14 版：每個部件的戰損花樣（相鄰的部件不用同一種）與被擊毀後的時間 */
  private spotVar = new Map<BossPart, number>(); private spotT = new Map<BossPart, number>();
  private assignSpots(s2: StingrayDirector) {
    this.spotVar.clear();
    const ps = s2.parts.filter((p) => p !== s2.hull).sort((a, b) => a.local.x - b.local.x || a.local.z - b.local.z);
    const done: BossPart[] = [];
    for (const p of ps) {
      const near = done.map((q) => ({ q, d: q.local.distanceTo(p.local) })).sort((a, b) => a.d - b.d).slice(0, 4).map((o) => this.spotVar.get(o.q));
      let v = Math.floor(Math.random() * DMG_VARIANTS.length);
      for (let k = 0; k < DMG_VARIANTS.length && near.includes(v); k++) v = (v + 1) % DMG_VARIANTS.length;
      this.spotVar.set(p, v); done.push(p);
    }
  }
  // ---- 第 43.35 版（使用者指定）：發動機尾焰（現身時才有；被打爆的引擎沒有）、震盪束充能時產生器冒藍光與藍白色的煙
  private flames: { p: BossPart; ms: THREE.Mesh[] }[] = [];
  private flameMats: THREE.ShaderMaterial[] = [];
  private flameK = 0;
  private chgAnchor = new THREE.Vector3(); private chgAcc = 0;
  private buildFlames(s2: StingrayDirector) {
    const geo = new THREE.CylinderGeometry(0.35, 1, 1, 18, 1, true); geo.translate(0, 0.5, 0); geo.rotateX(Math.PI / 2);      // 噴口在原點、往 +Z（機尾方向）延伸
    // 第 43.39 版（使用者回報：火焰反了，越遠越白越亮）：圓柱的 uv.y 在遠端是 1、噴口是 0，原本當成相反的用。t = 0 噴口（藍白最亮）→ 1 尾端（橘紅、淡出）
    const mk = (hot: number) => new THREE.ShaderMaterial({
      uniforms: { uA: { value: 0 }, uT: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying float vAx; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vAx = abs(dot(normalize((modelViewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz), vV)); gl_Position = projectionMatrix * mv; }',
      // 第 44.52 版（使用者回報：從機頭往機尾看，尾焰被噴口那一圈吃掉）：原本亮度只看「表面正對視線的程度」，順著尾焰的軸看過去時側面都是斜切，整條尾焰幾乎透明、只剩噴口一圈。
      //   現在越順著軸看，越不靠表面朝向（看起來是一團實心的火）
      fragmentShader: `uniform float uA; uniform float uT; varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying float vAx;
        void main(){ float t = vUv.y; float f = max(abs(dot(vN, vV)), 0.75 * smoothstep(0.35, 0.95, vAx)); float fl = 0.82 + 0.18 * sin(uT * 37.0 + t * 19.0) * sin(uT * 23.0);
          vec3 c = mix(vec3(0.82, 0.92, 1.0), vec3(1.0, 0.5, 0.16), smoothstep(0.1, ${hot ? '0.9' : '0.55'}, t));
          float a = pow(1.0 - t, ${hot ? '1.2' : '2.0'}) * pow(f, 1.5) * uA * fl * ${hot ? '1.3' : '0.7'};
          gl_FragColor = vec4(c * a, a); }`,
    });
    this.flameMats = [mk(1), mk(0)];
    for (const p of s2.parts) {
      if (p.part !== 'engine' && p.part !== 'mainEngine') continue;
      const r = p.def.collisionShape.radius * (p.part === 'mainEngine' ? 0.5 : 0.42), len = r * (p.part === 'mainEngine' ? 6 : 4.5);
      const ms = [[0.55, 1.15, 0], [1, 0.8, 1]].map(([rk, lk, mi]) => {
        const m = new THREE.Mesh(geo, this.flameMats[mi]); m.scale.set(r * rk, r * rk, len * lk);
        m.position.set(p.local.x, p.local.y, p.local.z + p.def.collisionShape.radius * 0.7);
        m.frustumCulled = false; m.renderOrder = 7.5; m.visible = false; this.root.add(m); return m;
      });
      this.flames.push({ p, ms });
    }
  }
  private updateEngineFx(s2: StingrayDirector, dt: number) {
    // 第 43.81 版（使用者指定）：尾焰只看兩件事——這具引擎沒壞、ANZU 沒在迷彩狀態，就顯示（不再看「現身過沒」「墜落中」）。
    //   尾焰的模型跟著目前這一場的部件：部件換了（新的一場）就重建
    if (s2.parts.length && (!this.flames.length || !s2.parts.includes(this.flames[0].p) || this.flames[0].ms[0].parent !== this.root)) {
      for (const f of this.flames) for (const m of f.ms) m.removeFromParent();
      this.flames.length = 0; for (const m of this.flameMats) m.dispose(); this.flameMats.length = 0;
      this.buildFlames(s2);
    }
    // 迷彩中（含部分浮現）不顯示；解除迷彩跟著本體淡入、重新迷彩跟著本體淡出（和 cloakK 一樣 0.9 秒的平滑）
    this.flameK += ((s2.cloaked ? 0 : 1) - this.flameK) * Math.min(1, dt / 0.9);
    if (this.flameK < 0.004) this.flameK = 0;
    const op = Math.min(this.flameK, 1 - s2.cloakK), show = op > 0.03;
    for (const m of this.flameMats) { m.uniforms.uA.value = op; m.uniforms.uT.value = this.simT; }
    for (const f of this.flames) { const on = show && f.p.alive; for (const m of f.ms) m.visible = on; }
    // 第 44.43 版（使用者指定）：奈米修復——震盪束集氣的光點與藍白煙，從全身各處冒出（跟著機體移動）
    this.charU.uChgT.value = this.simT % 1000;
    if (this.charU.uGlow.value > 0.02 && !s2.sinking) {
      const fx = this.fx, g = this.charU.uGlow.value, ps = s2.parts;
      this.repAnchor.copy(s2.pos);
      this.repAcc += dt * 260 * g;
      while (this.repAcc >= 1 && ps.length) {
        this.repAcc -= 1;
        const p = ps[Math.floor(Math.random() * ps.length)];
        _v.copy(p.pos).add(_w.set(rand(-1, 1), rand(0, 0.6), rand(-1, 1)).multiplyScalar(22 * STINGRAY_SIZE));
        fx.fire.emit(_v, rand(-3, 3), rand(4, 14), rand(-3, 3), rand(0.5, 0.9), 70, 140, 0.55, 0.8, 1, 0.85, 0.7, 0, this.repAnchor);
        if (Math.random() < 0.5) fx.smoke.emit(_v, rand(-4, 4), rand(6, 16), rand(-4, 4), rand(2.5, 4), 40, 150, 0.8, 0.9, 1, 0.5, 0.9, 1.5, this.repAnchor);
      }
    }
    // 充能：產生器（加速核心的位置）周圍發藍光、冒藍白色的光點與煙
    const b = s2.beam, core = s2.parts.find((p) => p.part === 'core');
    const on = !!core && core.alive && b.charge > 0 && !b.firing && !s2.sinking;
    const want = on ? 0.35 + 0.65 * b.charge : 0;
    this.charU.uChg.value += (want - this.charU.uChg.value) * Math.min(1, dt * 5);
    if (this.charU.uChg.value < 0.01) this.charU.uChg.value = 0;
    if (!core || !on) return;
    this.charU.uChgP.value.copy(core.local);
    this.chgAnchor.copy(core.pos);
    const fx = this.fx, k = b.charge;
    this.chgAcc += dt * (14 + 46 * k);
    while (this.chgAcc >= 1) {
      this.chgAcc -= 1;
      _v.copy(core.pos).add(_w.set(rand(-1, 1), rand(0, 0.7), rand(-1, 1)).multiplyScalar(16 * STINGRAY_SIZE));
      fx.fire.emit(_v, rand(-3, 3), rand(4, 14), rand(-3, 3), rand(0.3, 0.6), 10 + 22 * k, 18 + 34 * k, 0.55, 0.8, 1, 0.85, 0.7, 0, this.chgAnchor);
      if (Math.random() < 0.6) fx.smoke.emit(_v, rand(-4, 4), rand(6, 16), rand(-4, 4), rand(2.5, 4), 14 + 16 * k, 50 + 60 * k, 0.8, 0.9, 1, 0.5, 0.9, 1.5, this.chgAnchor);
    }
  }
  private updateSpots(s2: StingrayDirector, dt: number) {
    if (this.spotVar.size === 0) this.assignSpots(s2);
    const S = this.charU.uSpot.value, P = this.charU.uSpotP.value;
    let i = 0;
    for (const p of s2.parts) {
      if (p === s2.hull || i >= SPOT_N) continue;
      const vi = this.spotVar.get(p) ?? 0, V = DMG_VARIANTS[vi];
      let t = this.spotT.get(p) ?? 0;
      t = p.alive ? 0 : Math.min(1, t + dt / 1.5);      // 被擊毀後 1.5 秒內燒開
      this.spotT.set(p, t);
      const r = (p.def.collisionShape.radius || 20) * V.r;
      S[i].set(p.local.x, p.local.y, p.local.z, r);
      P[i].set(V.scale, V.cover, vi * 17.3 + 3.1, t);
      i++;
    }
    for (; i < SPOT_N; i++) P[i].w = 0;
    this.charU.uDmg.value = s2.pristine ? 0 : 1 - s2.hpFrac;      // 第 43.08 版：登場演出中照全新的機身畫
    { const e = this.simT - s2.reviveFxT; this.charU.uGlow.value = s2.reviveFxT < 0 || e < 0 ? 0 : e < 8.8 ? 1 : Math.max(0, 1 - (e - 8.8) / 1.2); }      // 第 43.35 版：維持後淡出；第 44.00 版（使用者指定）：整段 10 秒（亮 8.8 秒＋淡出 1.2 秒），跑完的那一刻部件恢復
  }
  // 第 42.16 版（使用者指定）：墜機噴出的碎片不要只有方形——各種形狀（不規則的鋸齒板、三角碎片、長條、彎折的蒙皮、團塊、管子），
  //   大小呈「小的很多、大的很少」的分布（冪次分布：1～30 m），每片長寬比例也不同，顏色從焦黑、燒灰到少數還帶原本塗裝
  private repAnchor = new THREE.Vector3(); private repAcc = 0; private smokeFade = 1;
  private debrisMeshes: THREE.InstancedMesh[] = [];
  private get debris() { return this.debrisMeshes.length ? this.debrisMeshes[0] : null; }
  private deb: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3; s: number; sc: THREE.Vector3; k: number; col: THREE.Color; t: number; life: number }[] = [];
  private static debrisGeos(): THREE.BufferGeometry[] {
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const ex = (sh: THREE.Shape, d: number) => { const g = new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: false }); g.translate(0, 0, -d / 2); g.rotateX(Math.PI / 2); return g; };
    const jag = (n: number, r0: number, rj: number) => { const sh = new THREE.Shape(); for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.5, r = r0 * (1 - rj + rj * 2 * rnd()); const x = Math.cos(a) * r, y = Math.sin(a) * r; if (i) sh.lineTo(x, y); else sh.moveTo(x, y); } sh.closePath(); return sh; };
    const geos: THREE.BufferGeometry[] = [];
    geos.push(ex(jag(7, 0.5, 0.45), 0.06));                    // 鋸齒狀的蒙皮破片
    geos.push(ex(jag(9, 0.5, 0.6), 0.05));                     // 更碎的邊
    { const sh = new THREE.Shape(); sh.moveTo(-0.5, -0.3); sh.lineTo(0.55, -0.1); sh.lineTo(-0.2, 0.5); sh.closePath(); geos.push(ex(sh, 0.05)); }      // 三角碎片
    { const g = ex(jag(6, 0.5, 0.25), 0.05); g.scale(1.6, 1, 0.28); geos.push(g); }      // 長條
    { const g = ex(jag(8, 0.5, 0.35), 0.05); const P = g.attributes.position as THREE.BufferAttribute; for (let i = 0; i < P.count; i++) { const x = P.getX(i); P.setY(i, P.getY(i) + x * x * 0.7); } g.computeVertexNormals(); geos.push(g); }      // 彎折的蒙皮
    { const g = ex(jag(5, 0.53, 0.42), 0.072); g.scale(0.8, 1.25, 1.25); geos.push(g); }
    { const g = ex(jag(8, 0.58, 0.55), 0.062); g.scale(0.5, 1, 1.6); geos.push(g); }
    geos.push(ex(jag(11, 0.48, 0.48), 0.08));
    return geos;
  }
  private spawnDebris(s2: StingrayDirector) {
    this.ensureDebris();
    this.spawnDebrisNow(s2);
  }
  /** 第 44.38 版（使用者：關卡裡會出現的東西都要在讀取時準備好）：碎片的網格在 ANZU 模型建好時就建（原本第一次掉碎片才建，著色器現場編譯） */
  private ensureDebris() {
    if (!this.debrisMeshes.length && this.root.parent) {
      const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.3, flatShading: true, side: THREE.DoubleSide });
      for (const g of StingrayView.debrisGeos()) {
        const im = new THREE.InstancedMesh(g, m, 1800); im.frustumCulled = false; im.count = 0;
        im.setColorAt(0, new THREE.Color(1, 1, 1));
        this.root.parent!.add(im); this.debrisMeshes.push(im);
      }
    }
  }
  private spawnDebrisNow(s2: StingrayDirector) {
    if (this.deb.length >= 1800) this.deb.shift();
    const lp = _w.set(rand(-180, 180) * STINGRAY_SIZE, rand(0, 6) * STINGRAY_SIZE, rand(-55, 50) * STINGRAY_SIZE);
    const p = lp.applyQuaternion(s2.quat).add(s2.pos).clone();
    // 大小：冪次分布（指數 1.7），1 m 的碎屑最多，偶爾才有十幾、二十幾公尺的大塊
    const sz = Math.min(30, 1.0 * Math.pow(1 - Math.random() * 0.999, -1 / 1.7));
    const big = Math.min(1, sz / 15);
    const v = new THREE.Vector3(rand(-30, 30), rand(5, 30), rand(-30, 30)).multiplyScalar(1 - 0.6 * big).addScaledVector(s2.vel, 0.25);      // 大塊噴得比較慢
    const kind = Math.random() < 0.12 ? 7 : Math.floor(Math.random() * 7);
    const sc = new THREE.Vector3(rand(0.6, 1.4), rand(0.7, 1.3), rand(0.6, 1.4));
    const c = Math.random(), col = c < 0.6 ? new THREE.Color().setScalar(rand(0.06, 0.13)) : c < 0.9 ? new THREE.Color(rand(0.16, 0.24), rand(0.15, 0.22), rand(0.14, 0.2)) : new THREE.Color(0.32, 0.35, 0.4).multiplyScalar(rand(0.7, 1));      // 焦黑／燒灰／殘留塗裝
    this.deb.push({ p, v, r: new THREE.Euler(rand(0, 6.28), rand(0, 6.28), rand(0, 6.28)), w: new THREE.Vector3(rand(-3, 3), rand(-3, 3), rand(-3, 3)).multiplyScalar(1 - 0.7 * big), s: sz, sc, k: kind, col, t: 0, life: rand(20, 30) });
  }
  private _dm = new THREE.Matrix4(); private _dq = new THREE.Quaternion(); private _ds = new THREE.Vector3();
  private updateDebris(dt: number) {
    const Ms = this.debrisMeshes; if (!Ms.length) return;
    const n = Ms.map(() => 0);
    for (let i = this.deb.length - 1; i >= 0; i--) { if ((this.deb[i].t += dt) >= this.deb[i].life) this.deb.splice(i, 1); }
    for (const d of this.deb) {
      // 空氣阻力很大：很快失去噴出的速度，之後慢慢飄落、翻滾（大塊掉得比較快）
      const k = Math.exp(-1.2 * dt);
      d.v.x *= k; d.v.z *= k; d.v.y = d.v.y * k + (-5 - d.s * 0.5) * (1 - k);
      d.p.addScaledVector(d.v, dt);
      d.r.x += d.w.x * dt; d.r.y += d.w.y * dt; d.r.z += d.w.z * dt;
      const fade = Math.min(1, (d.life - d.t) / 2);      // 最後 2 秒縮小消失
      this._dq.setFromEuler(d.r); this._ds.copy(d.sc).multiplyScalar(d.s * fade);
      const M = Ms[d.k], i = n[d.k]++;
      M.setMatrixAt(i, this._dm.compose(d.p, this._dq, this._ds)); M.setColorAt(i, d.col);
    }
    Ms.forEach((M, j) => { M.count = n[j]; M.instanceMatrix.needsUpdate = true; if (M.instanceColor) M.instanceColor.needsUpdate = true; M.visible = n[j] > 0; });
  }
  /** 焦黑：在機體材質上依位置（機體座標）用雜訊混出一塊塊灰黑、焦黑與保留原色的地方，焦黑最深處有一點餘燼的暗紅光 */
  private charMat(m: THREE.Material) {
    const U = this.charU, prev = m.onBeforeCompile;
    m.onBeforeCompile = (sh: any, r: any) => {
      if (prev) prev.call(m, sh, r);
      sh.uniforms.uGlow = U.uGlow; sh.uniforms.uChgT = U.uChgT; sh.uniforms.uChg = U.uChg; sh.uniforms.uChgP = U.uChgP; sh.uniforms.uChar = U.uChar; sh.uniforms.uRootInv = U.uRootInv; sh.uniforms.uDmg = U.uDmg; sh.uniforms.uSpot = U.uSpot; sh.uniforms.uSpotP = U.uSpotP;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uRootInv; varying vec3 vChP;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvChP = (uRootInv * modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform float uChg; uniform vec3 uChgP; uniform float uGlow; uniform float uChgT; uniform float uChar; uniform float uDmg; uniform vec4 uSpot[${SPOT_N}]; uniform vec4 uSpotP[${SPOT_N}]; varying vec3 vChP;
float chH(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float chN(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(chH(i), chH(i + vec3(1,0,0)), f.x), mix(chH(i + vec3(0,1,0)), chH(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(chH(i + vec3(0,0,1)), chH(i + vec3(1,0,1)), f.x), mix(chH(i + vec3(0,1,1)), chH(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
float chK = 0.0, chHot = 0.0;
{
  // 第 42.14 版：戰損累積的三層——
  //   1. 被擊毀的部件周圍：一塊燒焦的戰損（6 種花樣：大小、細碎程度、覆蓋率不同，相鄰的部件不會一樣），擊毀後 1.5 秒內燒開；
  //   2. 本體耐久掉越多，整架散落的灰黑燒痕越多（戰鬥中不斷受到打擊）；
  //   3. 擊落（uChar）：大面積焦黑、更深，最焦處有餘燼的暗紅光
  float n1 = chN(vChP * 0.006), n2 = chN(vChP * 0.025 + 3.1), n3 = chN(vChP * 0.1 + 7.7);
  float deep = smoothstep(0.35, 0.8, n2 * 0.55 + n3 * 0.45);
  float spot = 0.0, spotHot = 0.0;
  for (int i = 0; i < ${SPOT_N}; i++) {
    vec4 P = uSpotP[i]; if (P.w <= 0.0) continue;
    float d = distance(vChP, uSpot[i].xyz) / max(uSpot[i].w, 1.0); if (d > 1.7) continue;
    float n = chN(vChP * P.x + P.z), m = chN(vChP * P.x * 3.1 + P.z * 1.7);
    float shape = d + (n - 0.5) * 0.9 + (m - 0.5) * 0.35;                  // 不規則的邊緣
    float k = (1.0 - smoothstep(0.25, 1.0, shape)) * smoothstep(1.0 - P.y, 1.05 - P.y * 0.6, n * 0.6 + m * 0.4 + 0.35);
    spot = max(spot, k * P.w);
    spotHot = max(spotHot, P.w * (1.0 - smoothstep(0.0, 0.35, shape)) * smoothstep(0.7, 0.9, m));
  }
  float area = smoothstep(0.12, 0.42, n1 * 0.7 + n2 * 0.3);
  float wear = uDmg * 0.55 * smoothstep(0.55, 0.85, n2 * 0.6 + n3 * 0.4);      // 戰鬥中累積的零星燒痕
  float crash = uChar * area * (0.85 + 0.15 * n3);
  float burnt = clamp(uChar - 1.0, 0.0, 1.0);      // 第 42.16 版：墜毀後持續燃燒，整架逐漸完全焦黑
  chK = clamp(max(max(max(spot, wear), crash), burnt), 0.0, 1.0);
  vec3 charC = mix(vec3(0.13, 0.125, 0.12), vec3(0.015, 0.013, 0.012), clamp(deep + 0.35 * uChar + 0.4 * spot, 0.0, 1.0));
  charC *= 1.0 - 0.6 * burnt;
  diffuseColor.rgb *= 1.0 - 0.3 * min(uChar, 1.0);      // 擊落：整架蒙上一層煙灰
  diffuseColor.rgb = mix(diffuseColor.rgb, charC, chK);
  chHot = max(min(uChar, 1.0) * (1.0 - smoothstep(0.6, 1.0, burnt)) * area * smoothstep(0.8, 0.95, n2 * 0.5 + n3 * 0.5), spotHot * 0.8);
}`)
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.05, chK); roughnessFactor = mix(roughnessFactor, 0.95, chK);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.32, 0.06) * chHot * 1.6;\nif (uGlow > 0.0) { float gn = chN(vChP * 0.012 + vec3(0.0, uChgT * 0.8, uChgT * 0.3)), gm = chN(vChP * 0.05 - vec3(uChgT * 1.7)); totalEmissiveRadiance += vec3(0.25, 0.55, 1.0) * uGlow * (0.2 + 1.7 * smoothstep(0.4, 0.95, gn * 0.65 + gm * 0.35)); }      /* 第 44.43 版（使用者指定）：奈米修復改用震盪束集氣的藍光，流動的光斑覆蓋全身 */\nif (uChg > 0.0) totalEmissiveRadiance += vec3(0.45, 0.75, 1.0) * uChg * 4.0 * exp(-distance(vChP, uChgP) / 55.0);');      // 第 43.35 版：充能時產生器周圍發藍光      // 第 43.35 版：第三階段恢復時的藍白光（邊緣更亮）
    };
    const pk = m.customProgramCacheKey ? m.customProgramCacheKey.bind(m) : () => '';
    m.customProgramCacheKey = () => pk() + '|s2char';
    m.needsUpdate = true;
  }
  private acc = 0; private beamAcc = 0; private sinkAcc = 0; private smokeI = 0;

  // ---- 光學迷彩的折射遮罩（第 42.1 版）：隱形時把機體另外畫到一張小圖上（只記法線方向），後製用它把背景推開
  private maskScene = new THREE.Scene();
  private maskRoot = new THREE.Group();
  private maskBounds = new THREE.Box3();
  private maskCorner = new THREE.Vector3();
  private projectMask(cam: THREE.PerspectiveCamera, w: number, h: number, target: THREE.Vector4) {
    const box = this.maskBounds;
    if (box.isEmpty()) { target.set(0, 0, w, h); return true; }
    let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
    this.maskRoot.updateMatrixWorld(true);
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const point = this.maskCorner.set(x, y, z).applyMatrix4(this.maskRoot.matrixWorld).applyMatrix4(cam.matrixWorldInverse);
      if (point.z > -cam.near) { target.set(0, 0, w, h); return true; }
      point.applyMatrix4(cam.projectionMatrix);
      left = Math.min(left, point.x); right = Math.max(right, point.x);
      bottom = Math.min(bottom, point.y); top = Math.max(top, point.y);
    }
    const x0 = Math.max(0, Math.floor((left * 0.5 + 0.5) * w) - 3), x1 = Math.min(w, Math.ceil((right * 0.5 + 0.5) * w) + 3);
    const y0 = Math.max(0, Math.floor((bottom * 0.5 + 0.5) * h) - 3), y1 = Math.min(h, Math.ceil((top * 0.5 + 0.5) * h) + 3);
    target.set(x0, y0, x1 - x0, y1 - y0);
    return x1 > x0 && y1 > y0;
  }
  private maskRT: THREE.WebGLRenderTarget | null = null;
  private maskMat = new THREE.ShaderMaterial({
    vertexShader: `varying vec3 vN; void main(){ vN = normalMatrix * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec3 vN; void main(){ vec3 n = normalize(vN); float fr = 1.0 - abs(n.z); gl_FragColor = vec4(n.xy * 0.5 + 0.5, fr, 1.0); }`,
    side: THREE.DoubleSide,
  });
  private _mc = new THREE.Color(); private _mv = new THREE.Vector3(); private _md = new THREE.Vector3(); private _h1 = new THREE.Vector3(); private _h2 = new THREE.Vector3(); private _ms = new THREE.Vector2();
  /**
   * 畫遮罩。回傳 { tex, k }（k = 折射強度）；不需要時回傳 null。
   * 強度 = 迷彩程度（cloakK）× 距離（3 公里內全強、7 公里外沒有）——遠處只看得到雷達上的漣漪，要飛近才看得出空氣裡有一架飛機的形狀。
   */
  /** 第 42.10 版：遮罩的遮擋物（比 Stingray 近的飛機）——先只寫深度、顏色寫成 0，迷彩的折射就不會疊在它們上面 */
  private occScene = new THREE.Scene();
  private occMat = new THREE.ShaderMaterial({ vertexShader: `void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`, fragmentShader: `void main(){ gl_FragColor = vec4(0.0); }`, side: THREE.DoubleSide });
  /** 第 42.15 版：特效遮擋物的「只寫深度」材質（每個原材質一份；共用 uniforms，頂點著色器照原樣，看板式的光束才會在正確位置） */
  private _soft: any[] = [];
  private eraseMat = new WeakMap<THREE.Material, THREE.Material>();
  private eraseOf(m: THREE.Material) {
    let d = this.eraseMat.get(m);
    if (!d) {
      const sm = m as THREE.ShaderMaterial;
      d = sm.isShaderMaterial
        ? new THREE.ShaderMaterial({ uniforms: sm.uniforms, defines: { ...(sm.defines || {}) }, vertexShader: sm.vertexShader, fragmentShader: sm.fragmentShader.replace(/void\s+main\s*\(\s*\)/, 'void azrBeamMain()') + `
              // 第 42.16 版（使用者回報：雷射外圍的光暈讓後面隱形的機體整段消失）：只有光束「看得見的亮芯」才標記，外圍淡淡的光暈不算
              void main(){ azrBeamMain(); float m = ${m.userData.maskAlpha ? 'gl_FragColor.a * 1.17' : 'max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b))'}; if (m < 0.35) discard; gl_FragColor = vec4(0.0, 0.0, 1.0, 0.0); }`, side: sm.side })
        : new THREE.ShaderMaterial({ vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: 'void main(){ gl_FragColor = vec4(0.0, 0.0, 1.0, 0.0); }', side: THREE.DoubleSide });
      // 第 42.16 版（使用者說明正確的前後關係）：要做深度測試——
      //   我 → 雷射 → 迷彩：雷射在機體前面，通過深度測試、標記成「光束」→ 不折射；
      //   我 → 迷彩 → 雷射：雷射在機體後面，被遮罩裡機體的深度擋掉、不標記 → 透過迷彩看到的雷射照樣被扭曲（被推移的來源像素也可以取到它）
      d.depthTest = true; d.depthFunc = THREE.LessEqualDepth; d.depthWrite = false; d.transparent = false; d.blending = THREE.NoBlending;
      this.eraseMat.set(m, d);
    }
    return d;
  }
  /**
   * 第 43.15 版（使用者：任何東西第一次出現都不能卡一下）：遮罩這一趟是在另一個沒有霧、沒有燈光的小場景裡畫的，
   *   煙、火、爆炸、光束各自要一份「擦除用材質」，第一次遇到時才建立、才編譯——ANZU 迷彩狀態下第一次有爆炸或火在它前面就卡
   *   （實測：ANZU 登場動畫時新編譯 5～9 個著色器，全是這裡的）。出擊淡入的黑畫面時先全部編譯一次
   */
  warmMask(r: THREE.WebGLRenderer, cam: THREE.Camera, fxOcc: (THREE.Mesh | THREE.Points)[] = [], solid: THREE.Object3D | null = null) {
    this.frontSolid = solid; this.fxOccList = fxOcc;
    const fm: [THREE.Mesh | THREE.Points, THREE.Object3D | null, THREE.Material | THREE.Material[], boolean, boolean][] = [];
    const dummy = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.occMat);
    try {
      this.occScene.add(dummy);
      // 第 44.43 版：光束、粒子不再「擦掉」遮罩（改畫前景不透明度，見 renderFront），擦除用材質不必再編譯
      // 要在「畫到暫存畫面」的狀態下編譯（輸出色彩空間、色調對應和畫到螢幕時不同，是另一個版本的著色器）
      //   遮罩的暫存畫面也在這時候先建好（和 renderMask 同樣的大小），第一次用時不用現場配置
      r.getDrawingBufferSize(this._ms);
      const w = Math.max(64, Math.floor(this._ms.x / 2)), h = Math.max(64, Math.floor(this._ms.y / 2));
      if (!this.maskRT || this.maskRT.width !== w || this.maskRT.height !== h) {
        if (this.maskRT) this.maskRT.dispose();
        this.maskRT = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, samples: 4 });      // 第 44.43 版：迷彩輪廓反鋸齒（多重取樣，邊緣的 a 是覆蓋比例）
        this.maskRT.texture.generateMipmaps = false;
      }
      const prev = r.getRenderTarget();
      try { r.setRenderTarget(this.maskRT); r.compile(this.occScene, cam); r.compile(this.maskScene, cam); }
      finally { r.setRenderTarget(prev); }
      // 第 44.43 版：前景不透明度的材質（每個特效材質一份）也在這時候全部編譯（讀取規則：會出現的都要預熱）
      if (!this.frontRT || this.frontRT.width !== w || this.frontRT.height !== h) { this.frontRT?.dispose(); this.frontRT = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, samples: 4 }); this.frontRT.texture.generateMipmaps = false; }
      const list: THREE.Object3D[] = [], mats: any[] = []; this.collectFront(list, true);
      // 父節點可能是隱藏的（例如還沒用到的特效池）：連同父節點暫時打開，在主場景裡編譯（光源、陰影的狀態和實際畫的時候一樣；不搬動任何物件），編完還原
      const vis: [any, boolean][] = [];
      for (const o of list as any[]) {
        mats.push([o, o.material]); o.material = Array.isArray(o.material) ? o.material.map((m: THREE.Material) => this.opOf(m)) : this.opOf(o.material);
        for (let q: any = o; q; q = q.parent) { if (!q.visible) { vis.push([q, false]); q.visible = true; } }
      }
      try { r.setRenderTarget(this.frontRT); r.compile(this.scene, cam); this.maskScene.overrideMaterial = this.frontDepthMat; r.compile(this.maskScene, cam); }
      finally { this.maskScene.overrideMaterial = null; r.setRenderTarget(prev); for (const [o, m] of mats) o.material = m; for (const [q, v] of vis) q.visible = v; }
    } catch (e) { console.warn('迷彩遮罩預熱失敗（不影響遊戲）', e); }
    finally {
      for (const [o, p, m, v, f] of fm) { o.material = m; o.visible = v; o.frustumCulled = f; if (p) p.add(o); else o.removeFromParent(); }
      dummy.removeFromParent(); dummy.geometry.dispose();
    }
  }
  // ---- 第 44.43 版：前景不透明度（見 renderMask）
  private frontRT: THREE.WebGLRenderTarget | null = null;
  private frontSolid: THREE.Object3D | null = null;
  private frontDepthMat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  private frontSolidMat = new THREE.ShaderMaterial({ vertexShader: 'void main(){ vec4 p = vec4(position, 1.0);\n#ifdef USE_INSTANCING\n p = instanceMatrix * p;\n#endif\n gl_Position = projectionMatrix * modelViewMatrix * p; }', fragmentShader: 'void main(){ gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0); }', side: THREE.DoubleSide,
    depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
  private opMats = new WeakMap<THREE.Material, THREE.Material>();
  private opSync = new WeakMap<THREE.Material, THREE.Material>();
  /** 不畫進前景的（Points／Sprite 的內建材質）：這個材質完全不輸出 */
  private frontNone = new THREE.ShaderMaterial({ vertexShader: 'void main(){ gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }', fragmentShader: 'void main(){ discard; }' });
  private _fl: THREE.Object3D[] = []; private _fm: (THREE.Material | THREE.Material[])[] = [];
  private static FRONT_LAYER = 29;
  /** 這個材質是半透明特效嗎（和體積雲的特效圖層同一個判斷） */
  private static isFx(m: any) { return !!m && m.depthTest !== false && ((m.transparent && m.depthWrite === false) || m.blending === THREE.AdditiveBlending); }
  /** 某個材質的「不透明度」版本：照原本的頂點、形狀、貼圖，輸出 r = 蓋住背景的程度（加亮混合用亮度、一般／預乘用透明度；實心的 = 1） */
  private opOf(m: THREE.Material): THREE.Material {
    let d = this.opMats.get(m);
    if (d) return d;
    const add = m.blending === THREE.AdditiveBlending || (m.blending === THREE.CustomBlending && (m as any).blendDst === THREE.OneFactor);
    const fx = StingrayView.isFx(m) || m.blending === THREE.CustomBlending;
    if (!fx) { this.opMats.set(m, this.frontSolidMat); return this.frontSolidMat; }      // 實心的（飛機、飛彈）：共用一個不受光的材質（不隨光源數量變成另一個著色器）
    // 加亮混合的光不會擋住後面的東西：只有很亮的芯（亮度 0.8～2.5）才算前景；一般／預乘混合照不透明度（0.25 以下的淡煙、光暈不算，0.85 以上全算）
    const tail = (c: string) => `float azrOp = ${!fx ? '1.0' : add ? 'smoothstep(0.8, 2.5, max(' + c + '.r, max(' + c + '.g, ' + c + '.b)))' : 'smoothstep(0.25, 0.85, ' + c + '.a)'}; gl_FragColor = vec4(azrOp, 0.0, 0.0, 1.0);`;
    const sm = m as THREE.ShaderMaterial;
    if (sm.isShaderMaterial && !(sm as any).isRawShaderMaterial) {
      d = new THREE.ShaderMaterial({ uniforms: sm.uniforms, defines: { ...(sm.defines || {}) }, vertexShader: sm.vertexShader, side: sm.side, fog: false,
        fragmentShader: sm.fragmentShader.replace(/void\s+main\s*\(\s*(void)?\s*\)/, 'void azrOpMain()') + `\nvoid main(){ azrOpMain(); ${tail('gl_FragColor')} }` });
      (d as any).extensions = (sm as any).extensions;
    } else {
      // 內建材質（MeshBasic 的爆炸環、閃光…）：共用一個不受光的通用著色器（照貼圖的透明度與材質的不透明度；每幀從原材質同步）
      const mm = m as any;
      if ((mm.isPointsMaterial || mm.isSpriteMaterial)) { this.opMats.set(m, this.frontNone); return this.frontNone; }
      d = new THREE.ShaderMaterial({ uniforms: { uOp: { value: 1 }, tMap: { value: null }, uMapOn: { value: 0 }, uAdd: { value: add ? 1 : 0 }, uCol: { value: new THREE.Color() } }, side: m.side,
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; vec4 p = vec4(position, 1.0);\n#ifdef USE_INSTANCING\n p = instanceMatrix * p;\n#endif\n gl_Position = projectionMatrix * modelViewMatrix * p; }',
        fragmentShader: 'uniform float uOp; uniform sampler2D tMap; uniform float uMapOn; uniform float uAdd; uniform vec3 uCol; varying vec2 vUv;\nvoid main(){ vec4 t = uMapOn > 0.5 ? texture2D(tMap, vUv) : vec4(1.0); float a = uAdd > 0.5 ? smoothstep(0.8, 2.5, max(uCol.r * t.r, max(uCol.g * t.g, uCol.b * t.b)) * uOp) : smoothstep(0.25, 0.85, t.a * uOp); gl_FragColor = vec4(a, 0.0, 0.0, 1.0); }' });
      this.opSync.set(d as THREE.ShaderMaterial, m);
    }
    d.transparent = false; d.depthWrite = false; d.depthTest = true; d.depthFunc = THREE.LessEqualDepth;
    d.blending = THREE.CustomBlending; d.blendEquation = THREE.MaxEquation; d.blendSrc = THREE.OneFactor; d.blendDst = THREE.OneFactor;
    d.colorWrite = true;
    this.opMats.set(m, d);
    return d;
  }
  /**
   * 收集要畫進前景不透明度的東西：戰鬥特效（fxOrder 登記的：雷射、曳光彈、煙火粒子、航跡、爆炸、核爆、特殊兵裝…，加上 fxOcc 清單）
   *   ＋ solid（GameView.root：飛機、飛彈，連同它們身上的音爆傘、尾焰、電漿殼）。天氣（雨、雲）不算——那是整片的，會把整架 ANZU 的迷彩一起壓掉。ANZU 自己不算
   */
  private _roots: THREE.Object3D[] = []; private _seen = new Set<THREE.Object3D>();
  private fxOccList: THREE.Object3D[] = [];
  /** 不算前景的（ANZU 自己捲起的雲霧粒子；主程式設定） */
  frontExclude: THREE.Object3D[] = [];
  private collectFront(out: THREE.Object3D[], all = false) {
    out.length = 0;
    const solid = this.frontSolid, skip = this.root, seen = this._seen; seen.clear();
    seen.add(this.wake.mesh);      // ANZU 推開雲的雲霧（整片包著機體）：當背景，照樣被迷彩扭曲
    for (const o of this.frontExclude) seen.add(o);
    const walk = (o: any, sol: boolean) => {
      if (!o || o === skip || seen.has(o) || (!all && !o.visible)) return;
      seen.add(o);
      if ((o.isMesh || o.isPoints) && o.material) {
        const m0 = Array.isArray(o.material) ? o.material[0] : o.material;
        if (StingrayView.isFx(m0) || m0.blending === THREE.CustomBlending || (sol && m0.colorWrite !== false)) out.push(o);
      }
      for (const c of o.children) walk(c, sol);
    };
    if (solid) walk(solid, true);
    const roots = this._roots; roots.length = 0; fxObjects(roots);
    for (const o of roots) { let p: any = o, inSkip = false; while (p) { if (p === skip) { inSkip = true; break; } p = p.parent; } if (!inSkip) walk(o, false); }
    for (const o of this.fxOccList) walk(o, false);
  }
  private renderFront(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, w: number, h: number) {
    if (!this.frontRT || this.frontRT.width !== w || this.frontRT.height !== h) {
      this.frontRT?.dispose();
      this.frontRT = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, samples: 4 });
      this.frontRT.texture.generateMipmaps = false;
    }
    r.setRenderTarget(this.frontRT); r.setClearColor(0x000000, 0); r.clear();
    // ANZU 只寫深度：在它後面的特效不算前景（照樣被迷彩扭曲）
    this.maskScene.overrideMaterial = this.frontDepthMat; cam.layers.set(0);
    r.render(this.maskScene, cam);
    this.maskScene.overrideMaterial = null;
    const list = this._fl, mats = this._fm; this.collectFront(list); mats.length = 0;
    const L = StingrayView.FRONT_LAYER;
    const op = (m: THREE.Material) => {
      const d = this.opOf(m), src = this.opSync.get(d);
      if (src) { const u = (d as THREE.ShaderMaterial).uniforms, mm = src as any; u.uOp.value = mm.opacity ?? 1; u.tMap.value = mm.map || mm.alphaMap || null; u.uMapOn.value = u.tMap.value ? 1 : 0; if (mm.color) u.uCol.value.copy(mm.color); }
      return d;
    };
    for (const o of list as any[]) { mats.push(o.material); o.material = Array.isArray(o.material) ? o.material.map(op) : op(o.material); o.layers.enable(L); }
    const bg = this.scene.background, fog = this.scene.fog, om = this.scene.overrideMaterial;
    this.scene.background = null; this.scene.overrideMaterial = null;
    cam.layers.set(L);
    try { if (list.length) r.render(this.scene, cam); }
    finally {
      this.scene.background = bg; this.scene.fog = fog; this.scene.overrideMaterial = om;
      list.forEach((o: any, i) => { o.material = mats[i]; o.layers.disable(L); });
      list.length = 0; mats.length = 0;
    }
  }
  renderMask(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, occluders: THREE.Object3D[] = [], fxOcc: (THREE.Mesh | THREE.Points)[] = [], solid: THREE.Object3D | null = null): { tex: THREE.Texture; k: number; d: number; front: THREE.Texture | null } | null {
    const s2 = this.s2;
    if (!s2 || !this.body || s2.sinking || s2.stage === 'end' || s2.stage === 'intro') return null;
    const d = cam.position.distanceTo(s2.pos);
    const k = s2.cloakK * (1 - Math.min(1, Math.max(0, (d - 3000) / 4000)));
    if (k < 0.02) return null;
    this._mv.subVectors(s2.pos, cam.position); if (this._mv.dot(cam.getWorldDirection(this._md)) < -250) return null;      // 在鏡頭後面
    r.getDrawingBufferSize(this._ms);
    const w = Math.max(64, Math.floor(this._ms.x / 2)), h = Math.max(64, Math.floor(this._ms.y / 2));
    if (!this.maskRT || this.maskRT.width !== w || this.maskRT.height !== h) {
      if (this.maskRT) this.maskRT.dispose();
      this.maskRT = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, samples: 4 });      // 第 44.43 版：迷彩輪廓反鋸齒（多重取樣，邊緣的 a 是覆蓋比例）
      this.maskRT.texture.generateMipmaps = false;
    }
    this.maskRoot.position.copy(s2.pos); this.maskRoot.quaternion.copy(s2.quat);
    if (!this.projectMask(cam, w, h, this.maskRT.scissor)) return null;
    const prevRT = r.getRenderTarget(), a0 = r.getClearAlpha(), ac = r.autoClear, lm = cam.layers.mask;
    r.getClearColor(this._mc);
    r.setRenderTarget(this.maskRT); r.setClearColor(0x000000, 0); r.clear();
    // 第 44.46 版（使用者回報：畫面上多一塊透明的 ANZU）：遮罩改成多重取樣之後，three.js 在畫完時把多重取樣的內容「複製」到貼圖，
    //   這個複製也受剪裁範圍限制——剪裁範圍外的貼圖沒有更新，留著前幾格 ANZU 在別的位置的遮罩，畫面折射就在那裡多出一架透明的 ANZU。
    //   遮罩只有半解析度，整張畫不貴：不再用剪裁範圍
    this.maskRT.scissorTest = false; r.setRenderTarget(this.maskRT); this.fxOccList = fxOcc; this.frontSolid = solid;
    r.autoClear = false; cam.layers.set(0);
    // 第 42.10 版（使用者回報：匿蹤的折射疊在玩家飛機上，空間關係錯了）：
    //   原本只靠「自機周圍一個橢圓不扭曲」，近距離追尾時機翼超出橢圓就被扭曲。改成真的做遮擋——
    //   比 Stingray 近的飛機先畫進遮罩的深度（顏色 = 0），Stingray 的遮罩再做深度測試，被擋住的部分就沒有折射
    const moved: [THREE.Object3D, THREE.Object3D][] = [];
    for (const o of occluders) {
      if (!o.visible || !o.parent) continue;
      const pe = o.parent.matrixWorld.elements; if (pe[12] !== 0 || pe[13] !== 0 || pe[14] !== 0 || pe[0] !== 1 || pe[5] !== 1 || pe[10] !== 1) continue;      // 只搬父節點是單位矩陣的（GameView.root），世界位置才不會變
      if (o.position.distanceTo(cam.position) > d + 1500) continue;
      moved.push([o, o.parent]); this.occScene.add(o);
    }
    this.occScene.overrideMaterial = this.occMat;
    hideSoft(moved.map((m) => m[0]), this._soft);
    r.render(this.occScene, cam);
    showAll(this._soft);
    for (const [o, p] of moved) p.add(o);
    r.autoClear = false;
    this.maskRT.scissorTest = false; r.setRenderTarget(this.maskRT);
    r.render(this.maskScene, cam);
    // The eraser is sampled at displaced source UVs, which can lie outside the hull.
    this.maskRT.scissorTest = false; r.setRenderTarget(this.maskRT);
    // 第 44.43 版（使用者回報：雷射光束、飛彈、自機、音爆傘、機翼凝結雲都讓光學迷彩畫錯）：
    //   原本把雷射、曳光彈、煙火的粒子「擦掉」遮罩（a = 0），只要亮度超過門檻就整片不折射——玩家雷射的外暈在畫面上很寬，一大片 ANZU 的迷彩跟著消失；
    //   音爆傘、飛彈這些不在清單裡的，反而被迷彩一起扭曲。改成另外畫一張「前景不透明度」（frontRT）：
    //   ANZU 先只寫深度，所有半透明特效（不分種類，整個場景找）和飛彈、飛機照各自的形狀畫上去，只算在 ANZU 前面的部分，值 = 這個像素前景蓋住背景的程度（取最大）。
    //   畫面折射時：前景蓋住多少就少扭曲多少（淡淡的光暈底下照樣看得到迷彩，實心的光束芯、飛彈、機體本身不被扭曲），被推過來的來源像素是前景也一樣
    this.maskRT.scissorTest = false;
    this.renderFront(r, cam, w, h);
    cam.layers.mask = lm; r.autoClear = ac; r.setClearColor(this._mc, a0); r.setRenderTarget(prevRT);
    return { tex: this.maskRT.texture, k, d: Math.max(1, d - 300), front: this.frontRT ? this.frontRT.texture : null };      // d：機體最近的那一面大約多遠（給畫面折射判斷雲在不在它前面）
  }
  /** 震盪束發射中：沿著波的路徑、離鏡頭最近的前後各 2.5 公里加一段折射擾動（不分畫質都要有，否則低畫質完全看不到震盪束） */
  addBeamHeat(post: { addHeat(c: THREE.PerspectiveCamera, s: THREE.Vector3, e: THREE.Vector3, maxLen: number, halfW: number, power: number, kind: number): void }, cam: THREE.PerspectiveCamera) {
    const V = this.bv; if (!V.on || V.k <= 0.01) return;
    const B = C.beam;
    const along = Math.max(0, Math.min(B.range, this._mv.subVectors(cam.position, V.origin).dot(V.dir)));
    const P = this._h1.copy(V.origin).addScaledVector(V.dir, along);
    // 第 42.7 版：和戰術雷射一樣的光束周圍空氣擾動（強度跟著光束淡出）
    const hw = Math.min(B.radius * 1.6, 60) * (V.endAt < 0 ? 1 : Math.max(0.05, V.k));      // 第 42.15 版：淡出時擾動也跟著變細      // 第 42.14 版（審查）：熱擾動的半寬上限 60 m（光束 600 ft 寬時原本約占畫面四成，把雲海的亮像素整片拖過來）
    post.addHeat(cam, P, this._h2.copy(P).addScaledVector(V.dir, Math.min(2500, B.range - along) + 1), 2500, hw, V.k, 0);
    if (along > 5) post.addHeat(cam, P, this._h2.copy(P).addScaledVector(V.dir, -Math.min(2500, along)), 2500, hw, V.k, 0);
  }
  /** 第 42.7 版：震盪束的畫面狀態——發射 3 秒（照設定）＋ 8 秒淡出；k = 目前的強度（0～1） */
  private bv = { on: false, aimPoint: new THREE.Vector3(), origin: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, -1), endAt: -1, fireAt: 0, k: 0, rings: [] as { p: THREE.Vector3; t: number; life: number; size: number; R: number; k: number }[] };
  /** 遮罩用的網格：和機體共用幾何（不複製），各自放在機體座標裡原本的位置 */
  private buildMask() {
    while (this.maskRoot.children.length) this.maskRoot.remove(this.maskRoot.children[0]);
    if (!this.body) return;
    this.root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    this.maskBounds.makeEmpty();
    const bounds = new THREE.Box3();
    this.body.traverse((o: any) => {
      if (!o.isMesh) return;
      const m = new THREE.Mesh(o.geometry, this.maskMat);
      m.matrixAutoUpdate = false; m.matrix.multiplyMatrices(inv, o.matrixWorld); m.frustumCulled = false;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      if (o.geometry.boundingBox) this.maskBounds.union(bounds.copy(o.geometry.boundingBox).applyMatrix4(m.matrix));
      this.maskRoot.add(m);
    });
  }

  private wake: CloudWake;
  private simT = 0;
  private beamLights: THREE.PointLight[] = [];

  private trailAcc = 0;
  private bubbles: { m: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];
  private rings: { r: THREE.Mesh; h: THREE.Mesh; rm: THREE.ShaderMaterial; hm: THREE.ShaderMaterial }[] = [];
  constructor(private scene: THREE.Scene, private fx: Effects) {
    scene.add(this.root);
    // 第 42.12 版（審查）：體積雲模式「只寫深度」的補畫不做透明，Stingray 淡入淡出（迷彩）時整個輪廓被寫進深度，後面的煙、光束被挖出一個飛機形狀的洞。
    //   半透明的時候不參加那次補畫（完全不透明時照常寫，後面的特效才會被它擋住）
    (scene.userData.depthSkip ||= []).push(this.root); this.root.userData.depthOwnAlways = true;
    scene.userData.cloudCrisp = { root: this.root, mats: this.mats, extra: this.crispExtra };      // 第 44.61 版：extra = 也要清晰繪製的替身（墜機動畫前段的滑翔替身）      // 第 44.43 版：體積雲模式下 ANZU 不進雲的後製管線，之後清楚地畫上去（見 linear.ts 的 CRISP）
    this.wake = new CloudWake(scene);
    scene.userData.stingrayWake = this.wake.mesh;
    const shockEffects: THREE.Mesh[] = [];
    scene.userData.stingrayShockEffects = shockEffects;
    const registerShockDepth = (mesh: THREE.Mesh) => {
      (mesh.material as THREE.ShaderMaterial).userData.wakeDepthTest = true;
      shockEffects.push(mesh);
    };
    this.maskScene.add(this.maskRoot);
    // 第 44.31 版（使用者指定）：震盪束要帶強烈的點光源，射過來時照亮附近的機體。
    //   一盞在發射口（照亮 Stingray 本身與前方空域），三盞跟著「離光束最近的三架飛機」：放在光束軸上離那架最近的點，光束掃過、擦過時機體被照成藍白色
    //   （數量固定，強度 0 時不關掉，避免光源數量改變造成所有材質重新編譯）
    for (let i = 0; i < 4; i++) { const l = new THREE.PointLight(0x5c9cff, 0, 0, 2); l.layers.enableAll(); scene.add(l); registerSeaLight(l); this.beamLights.push(l); }
    const g = shockBeamGeometry();
    this.beam = new THREE.Mesh(g, this.beamMat); this.beamCore = new THREE.Mesh(g, this.coreMat);
    for (const m of [this.beamMat, this.coreMat]) m.userData.fxDepth = true;      // 第 42.14 版（審查）：體積雲模式逐像素依雲的距離判斷前後（原本用高度範圍估算，雲層上方的光束被後面的雲海切掉）
    for (const m of [this.beam, this.beamCore]) { registerShockDepth(m); m.frustumCulled = false; m.visible = false; regFx(m, m === this.beam ? 8.1 : 8.11, (c) => segDist(c, this.bv.origin, _fxE.copy(this.bv.origin).addScaledVector(this.bv.dir, C.beam.range)), this.wake.mesh); scene.add(m); (scene.userData.mirrorHide ||= []).push(m); }
    // 第 42.8 版：震盪束出口的空氣擠壓氣泡（照使用者給的參考圖：一顆大球＋沿光束往前疊的三顆拉長的小球，輪廓是亮白色的折射邊）
    const bg = new THREE.SphereGeometry(1, 48, 24);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uA: { value: 0 }, uT: { value: 0 } },
        vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP;
          void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vP = position; vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz); gl_Position = projectionMatrix * viewMatrix * wp; }`,
        fragmentShader: `uniform float uA; uniform float uT; varying vec3 vN; varying vec3 vV; varying vec3 vP;
          void main(){
            float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
            float rim = smoothstep(0.55, 0.97, f);                                   // 亮白色的邊（像透明氣泡的輪廓）
            float e2 = (f - 0.82) / 0.05; float rim2 = exp(-e2 * e2) * 0.6;      // 不用 pow（負的底數在部分顯示卡上是 NaN）                    // 內側再一條細的折射線
            float w = 0.75 + 0.25 * sin(vP.x * 9.0 + vP.y * 7.0 + uT * 5.0);          // 邊緣微微扭動
            float a = clamp((rim * 0.85 + rim2) * w, 0.0, 1.0) * uA;
            if (a < 0.004) discard;
            gl_FragColor = vec4(vec3(0.96, 0.98, 1.0), a);
          }`,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
      });
      mat.userData.fxDepth = true;
      const m = new THREE.Mesh(bg, mat); m.frustumCulled = false; m.visible = false; registerShockDepth(m); regFx(m, 9, undefined, this.wake.mesh); scene.add(m); (scene.userData.mirrorHide ||= []).push(m);
      this.bubbles.push({ m, mat });
    }
    // 出口的三圈光環，每圈由亮邊和外層光暈組成。
    const tg = new THREE.TorusGeometry(1, 0.055, 16, 128), hg = new THREE.TorusGeometry(1, 0.15, 12, 128);
    const ringMat = (glow: boolean) => new THREE.ShaderMaterial({
      uniforms: { uA: { value: 0 } },
      vertexShader: `varying vec3 vN; varying vec3 vV;
        void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz); gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: glow
        ? `uniform float uA; varying vec3 vN; varying vec3 vV;
           void main(){ float f = abs(dot(normalize(vN), normalize(vV))); float a = f * f * 0.22 * uA; if (a < 0.003) discard; gl_FragColor = vec4(0.85, 0.92, 1.0, a); }`
        : `uniform float uA; varying vec3 vN; varying vec3 vV;
           void main(){ float f = abs(dot(normalize(vN), normalize(vV))); float a = (0.55 + 0.45 * f) * uA; if (a < 0.003) discard; gl_FragColor = vec4(vec3(1.0, 1.0, 1.0) * (0.9 + 0.3 * f), a); }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    for (let i = 0; i < SHOCK_RINGS.count; i++) {
      const rm = ringMat(false), hm = ringMat(true); rm.userData.fxDepth = true; hm.userData.fxDepth = true;
      const r = new THREE.Mesh(tg, rm), h = new THREE.Mesh(hg, hm);
      for (const m of [r, h]) { registerShockDepth(m); m.frustumCulled = false; m.visible = false; regFx(m, m === r ? 10 : 10.01, undefined, this.wake.mesh); scene.add(m); (scene.userData.mirrorHide ||= []).push(m); }
      this.rings.push({ r, h, rm, hm });
    }
    const lg = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true); lg.rotateX(Math.PI / 2); lg.translate(0, 0, -0.5);
    for (let i = 0; i < 8; i++) { const m = new THREE.Mesh(lg, this.laserMat); m.frustumCulled = false; m.visible = false; m.renderOrder = 8; scene.add(m); this.lasers.push(m); }
    this.root.visible = false;
  }

  begin(sim: Sim) {
    this.clear();
    this.s2 = sim.s2 && !sim.freeFlight ? sim.s2 : null;
    if (!this.s2) return;
    this.setBody(false);
  }
  clear() {
    this.crashCopy?.removeFromParent(); this.crashCopy = null; this.crispExtra.length = 0;
    this.crashSmokeLast.clear();
    this.crashFxAnchors.clear();
    while (this.root.children.length) this.root.remove(this.root.children[0]);
    // 第 43.80 版（使用者回報：ANZU 現身動畫有時沒有引擎火焰，重新開始後也是）：尾焰的模型掛在 root 底下，上面這行把它們拿掉了，
    //   清單卻還留著（指向上一場的部件），下一場就不會重建 → 永遠沒有火焰。現在一起清掉，下一場重新建立
    this.flames.length = 0; for (const m of this.flameMats) m.dispose(); this.flameMats.length = 0; this.flameK = 0;
    for (const m of this.mats) m.dispose(); this.mats.length = 0;
    this.body = null; this.real = false; this.nodes.clear(); this.turretBase.clear(); this.turretYaw.clear(); this.s2 = null; this.charK = 0; this.burnAcc = 0; this.burnSmoke = 0; this.burnMp = 0; this.charU.uChar.value = 0; this.smokeLast.clear(); this.spotVar.clear(); this.spotT.clear(); this.deb.length = 0; this.debrisAcc = 0; this.localSmokeAcc = 0; for (const M of this.debrisMeshes) { M.count = 0; M.visible = false; }
    while (this.maskRoot.children.length) this.maskRoot.remove(this.maskRoot.children[0]);
    this.root.visible = false; this.beam.visible = this.beamCore.visible = false;
    this.bv.on = false; this.bv.k = 0; for (const bb of this.bubbles) bb.m.visible = false; for (const rg of this.rings) rg.r.visible = rg.h.visible = false; for (const r of this.bv.rings) { const i = this.fx.shockWaves.indexOf(r as any); if (i >= 0) this.fx.shockWaves.splice(i, 1); } this.bv.rings.length = 0;
    for (const l of this.lasers) l.visible = false;
    this.wake.clear();
  }
  /** 建立機體：模型載好了用模型，否則用簡單的外形頂著 */
  private setBody(force: boolean) {
    const inst = gltfInstance('stingray');
    if (!inst && this.body && !force) return;
    if (this.body) this.root.remove(this.body);
    for (const m of this.mats) m.dispose(); this.mats.length = 0; this.nodes.clear(); this.turretBase.clear(); this.turretYaw.clear();
    if (inst) {
      this.real = true; this.body = inst;
      // 每架各自的材質（要改透明度）
      const cache = new Map<THREE.Material, THREE.Material>();
      const byName = new Map<string, THREE.Object3D>();
      inst.traverse((o: any) => {
        if (o.name) byName.set(norm(o.name), o);
        if (!o.isMesh) return;
        const one = (m: THREE.Material) => { let c = cache.get(m); if (!c) { c = m.clone(); (c as any).alphaHash = true; c.transparent = false; c.depthWrite = true; cache.set(m, c); this.mats.push(c); if ((c as any).isMeshStandardMaterial) this.charMat(c); patchCrispMaterial(c); } return c; };
        o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
        o.castShadow = true; o.receiveShadow = true;
      });
      for (const p of this.s2!.parts) { if (!p.node) continue; const n = byName.get(norm(p.node)); if (n) this.nodes.set(p, n); }
      // 第 42.13 版：部件的位置以資料表為準（防空武器已移到機身後緣上方）——把模型的節點搬到部件的位置
      this.root.updateMatrixWorld(true);
      for (const [p, n] of this.nodes) { if (!n.parent || !(p.part === 'ciws' || p.part === 'sam' || p.part === 'aagun')) continue; n.parent.updateWorldMatrix(true, false); n.position.copy(n.parent.worldToLocal(this.root.localToWorld(p.local.clone()))); n.updateMatrixWorld(true); }
    } else {
      // 佔位外形：扁平的三角翼（翼展 396 m）
      const sh = new THREE.Shape(); sh.moveTo(0, -70); sh.lineTo(198, 35); sh.lineTo(150, 58); sh.lineTo(0, 48); sh.lineTo(-150, 58); sh.lineTo(-198, 35); sh.closePath();
      const g = new THREE.ExtrudeGeometry(sh, { depth: 9, bevelEnabled: false }); g.rotateX(Math.PI / 2); g.translate(0, 4.5, 0); g.scale(STINGRAY_SIZE, STINGRAY_SIZE, STINGRAY_SIZE);
      const m = new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.6, metalness: 0.4 }); (m as any).alphaHash = true; patchCrispMaterial(m); this.mats.push(m);
      this.body = new THREE.Mesh(g, m);
    }
    this.root.add(this.body);
    this.buildMask();
    this.ensureDebris();
  }

  /** 後製的空氣擠壓（畫面折射）：從半徑 r0 往外擴到 r0 + rv（公尺），amp = 強度，life = 秒 */
  private wave(p: THREE.Vector3, r0: number, rv: number, amp: number, life: number) {
    const W = this.fx.shockWaves; if (W.length >= 8) W.shift();
    W.push({ p: p.clone(), t: 0, life, size: 0, r0, rv, amp });
  }
  handleEvent(e: SimEvent) {
    const s2 = this.s2; if (!s2) return;
    switch (e.type) {
      // 第 42.12 版（使用者指定：Stingray 不用音爆特效）：現形前推開雲、開關迷彩、震盪束發射時那一圈往外擴散的氣壓殼（看起來就是音爆）全部拿掉
      case 's2splash':
        // 第 42.15 版：最後的大爆炸（約核爆的 1/10；火球由 explosion 事件的 mpbm 畫）＋落海時一根巨大的水柱
        for (let i = 0; i < 480; i++) {
          const a = Math.random() * Math.PI * 2, r = Math.random() * 52, up = rand(45, 145);
          _v.set(e.pos.x + Math.cos(a) * r, 2, e.pos.z + Math.sin(a) * r);
          const c = rand(0.85, 0.98);
          this.fx.stingraySpray.emit(_v, Math.cos(a) * rand(10, 60), up * 2, Math.sin(a) * rand(10, 60), rand(4, 7), 16, rand(48, 105), c, c, c * 1.02, 0.9, 0.5, -32);
        }
        break;
      case 's2slap': {
        // 第 44.98 版：碰海擺動時，機翼拍到水（擺到最低點）、機頭栽下去（點到最低點）的那一刻，從翼尖／機頭打出一團水花；amt 0～1 = 這一下多用力
        const amt = e.amt as number, cnt = Math.round(140 + 360 * amt), ox = e.out.x as number, oz = e.out.z as number, vx = (e.vel?.x ?? 0) * 0.3, vz = (e.vel?.z ?? 0) * 0.3;
        for (let i = 0; i < cnt; i++) {
          const a = Math.random() * Math.PI * 2, r = Math.random() * 30 * STINGRAY_SIZE;
          _v.set(e.pos.x + Math.cos(a) * r, 1, e.pos.z + Math.sin(a) * r);
          const H = (40 + 160 * amt) * (0.25 + 0.75 * Math.pow(Math.random(), 1.6)), T = 2.2 + 7 * Math.pow(H / 300, 0.8);
          const g = 8 * H / (T * T), up = 4 * H / T, sp = rand(8, 30) * (0.6 + amt), c = rand(0.88, 0.98);
          this.fx.stingraySpray.emit(_v, ox * sp + Math.cos(a) * rand(2, 10) + vx, up, oz * sp + Math.sin(a) * rand(2, 10) + vz, T * 1.05, 10, rand(40, 85), c, c, c * 1.02, 0.85, 0.02, -g);
        }
        break;
      }
      case 's2crash':
        this.wave(e.pos.clone().setY(Math.max(e.pos.y, 2)), 60 * 0.8 * 0.8, 1400 * 0.8 * 0.8, 3.5, 2.2);      // 第 43.28 版：80%      // 衝擊波（畫面折射）
        break;
      case 's2push': break;
      case 's2cloak': break;
      case 's2revive': { const n = this.nodes.get(e.part); if (n) n.visible = true; break; }
      case 's2beam':
        if (e.phase === 'fire') {
          const beam = this.bv;
          beam.on = true; beam.aimPoint.copy(s2.beam.aimPoint); beam.dir.copy(s2.beam.dir); beam.origin.copy(s2.beam.origin);
          beam.endAt = -1; beam.fireAt = this.simT;
        }
        else if (e.phase === 'end' && this.bv.on && this.bv.endAt < 0) this.bv.endAt = this.simT;      // 停止發射：開始 8 秒淡出
        break;
      case 's2beamHit': this.wave(e.target.pos, 5, 70, 2.4, 0.5); break;
      case 'destroyed': {
        const p = e.victim as BossPart;
        if (!(p as any).bossPart) break;
        const n = this.nodes.get(p);
        if (n && p.part !== 'engine' && p.part !== 'mainEngine') n.visible = false;
        if (p.part === 'core') this.wave(e.pos, 30, 600, 2.6, 1.2); else this.fx.explosion(e.pos, p.isHull ? 5 : p.part === 'mainEngine' ? 2.2 : 1.1);
        if (p.part === 'engine' || p.part === 'mainEngine') this.fx.sparks(e.pos, 60, 160, 1.6, 0.2);      // 第 43.35 版：引擎被打爆——尾焰熄掉，換成爆炸、火星、碎片與煙      // 第 43.35 版：產生器的爆炸由 explosionBlue 畫，這裡只加一圈衝擊波
        break;
      }
    }
  }

  private smokeHid = false;
  /** 第 44.93 版：鏡頭導演從頭重播墜機動畫：焦黑、連續爆炸的計時、冒煙的上一格位置歸零 */
  crashReset() { this.charK = 0; this.burnAcc = 0; this.burnSmoke = 0; this.burnMp = 0; this.charU.uChar.value = 0; this.smokeLast.clear(); this.crashSmokeLast.clear(); this.root.visible = true; }
  private emitDamageTrail(p: BossPart, cur: THREE.Vector3, history: Map<BossPart, THREE.Vector3>, dt: number,
    heavy: boolean, severity: number, attached: boolean, initialBurst = false, wakeHeading?: THREE.Vector3) {
    if (dt <= 0 && !initialBurst) return;
    const fx = this.fx, F = this.smokeFade, W = 0.25 + 0.75 * F;      // 第 44.45 版：奈米修復中越來越淡（F）、越來越細（W）
    if (F <= 0.001) { history.delete(p); return; }
    const previous = history.get(p);
    if (previous && previous.distanceToSquared(cur) > 400 * 400) previous.copy(cur);      // 第 44.90 版：ANZU 被搬到別處（墜機動畫開始、除錯跳關）：不在舊位置和新位置之間補一整排煙（原本會在 ANZU 前方出現一串煙）
    const last = previous || cur.clone();
    if (!previous) history.set(p, last);
    const n = previous ? Math.min(40, Math.ceil(last.distanceTo(cur) / 6)) : heavy ? 5 : initialBurst ? 3 : 0;
    for (let k = 0; k < n; k++) {
      _v.lerpVectors(last, cur, (k + Math.random()) / n);
      const c = heavy ? rand(0.026, 0.075) : rand(0.3, 0.42);
      if (heavy) fx.smoke.emit(_v, rand(-2, 2), rand(0, 3), rand(-2, 2), rand(6, 9), rand(28, 40) * W, rand(78, 108) * W, c, c, c * 1.04, 0.88 * severity * F, 0.9, 2.5);
      else fx.smoke.emit(_v, rand(-2, 2), rand(0, 3), rand(-2, 2), rand(2.8, 3.5), 5 * W, 22 * W, c, c, c * 1.04, 0.62 * F, 0.9, 2.5);
    }
    // The cinematic wake advects independently of the slow descent.
    if (heavy && wakeHeading && (initialBurst || Math.random() < dt * 22)) {
      const speed = rand(115, 185), shade = rand(0.035, 0.075);
      _v.copy(cur).add(_w.set(rand(-9, 9), rand(-4, 8), rand(-9, 9)));
      fx.smoke.emit(_v, -wakeHeading.x * speed + rand(-8, 8), rand(3, 11),
        -wakeHeading.z * speed + rand(-8, 8), rand(8, 12), rand(34, 52),
        rand(115, 155), shade, shade, shade * 1.05, 0.82, 0.055, 1.8);
    }
    last.copy(cur);
    if (heavy && (initialBurst || Math.random() < dt * 18 * severity * F)) {
      const scale = p.part === 'engine' ? 1 : 1.45;
      _v.copy(cur).add(_w.set(rand(-9, 9), rand(-4, 8), rand(-9, 9)));
      fx.fire.emit(_v, rand(-4, 4), rand(10, 24), rand(-4, 4), rand(0.24, 0.46),
        12 * scale, 22 * scale, 1, rand(0.29, 0.54), 0.08, 0.86, 0.7, 0, attached ? cur : undefined);
      fx.fire.emit(_v, 0, rand(5, 14), 0, 0.16, 7 * scale, 11 * scale, 1, 0.82, 0.41, 0.96, 0.7, 0, attached ? cur : undefined);
    }
    if (heavy && Math.random() < dt * 0.32 * severity) {
      _v.copy(cur).add(_w.set(rand(-13, 13), rand(-3, 11), rand(-13, 13)));
      fx.explosion(_v, rand(0.7, 1.5) * (p.part === 'core' ? 1.5 : 1));
      fx.sparks(_v, 7, 48, 0.85, 0.35);
    }
  }

  update(sim: Sim, dt: number, cam: THREE.Vector3) {
    const s2 = this.s2;
    if (!s2) return;
    if (!this.real) this.setBody(false);
    const t = sim.time, fx = this.fx;
    // ---- 機體與迷彩
    const op = 1 - s2.cloakK, shown = (s2.revealed || s2.stage === 'reveal' || s2.stage === 'search') && op > 0.03 || s2.sinking;
    if (s2.crashRunIn && this.body) {
      const newCopy = !this.crashCopy;
      if (!this.crashCopy) {
        this.crashCopy = this.body.clone(true);
        this.scene.add(this.crashCopy);
        this.crispExtra.push(this.crashCopy);
      }
      s2.crashLeadPosition(this.crashCopy.position);
      const heading = s2.crashFlightHeading;
      this.crashCopy.quaternion.setFromAxisAngle(_Y, Math.atan2(-heading.x, -heading.z));
      for (const part of s2.parts) {
        if (part === s2.hull) continue;
        const heavy = part.part === 'engine' || part.part === 'mainEngine' || part.part === 'core';
        if (!heavy && part.alive && part.damagePct < 65) continue;
        let pos = this.crashFxAnchors.get(part);
        if (!pos) {
          pos = new THREE.Vector3();
          this.crashFxAnchors.set(part, pos);
        }
        pos.copy(part.local).applyQuaternion(this.crashCopy.quaternion).add(this.crashCopy.position);
        this.emitDamageTrail(part, pos, this.crashSmokeLast, dt, heavy, 1, true, newCopy, heading);
      }
    } else if (this.crashCopy) {
      this.crashCopy.removeFromParent();
      this.crispExtra.length = 0;
      this.crashCopy = null;
      this.smokeLast.clear();
      if (s2.crashCameraActive) {
        for (const [part, position] of this.crashSmokeLast) this.smokeLast.set(part, position);
      }
      this.crashSmokeLast.clear();
    }
    if (!s2.crashRunIn) {
      for (const [part, pos] of this.crashFxAnchors) pos.copy(part.pos);
      this.crashFxAnchors.clear();
    }
    this.root.visible = shown && !s2.crashRunIn;      // 第 44.47 版：墜機動畫前段（固定鏡頭）只畫滑翔進場的那一架
    this.root.position.copy(s2.pos); this.root.quaternion.copy(s2.quat);
    this.root.updateMatrixWorld(); this.charU.uRootInv.value.copy(this.root.matrixWorld).invert();      // 第 42.14 版：焦黑的雜訊用機體座標
    // 第 42.16 版：墜毀後燒 30 秒，之後 6 秒內完全焦黑並消失
    const ct = s2.crashT >= 0 ? t - s2.crashT : -1, gone = ct > BURN_SEC ? Math.min(1, (ct - BURN_SEC) / BURN_FADE) : 0;
    if (gone >= 1) this.root.visible = false;
    if (shown) for (const m of this.mats) (m as any).opacity = Math.min(1, op) * (1 - gone);
    // 第 42.15 版修正（使用者回報：海岸線畫在機翼上）：迷彩的透明度是慢慢逼近 0 的（現身好幾秒後還有 0.3%），原本要 99.9% 不透明才寫深度，
    //   現身時大多沒寫進體積雲模式的深度補畫，海岸線、煙這些特效就畫到機體上面。改成六成不透明以上就寫深度
    this.root.userData.depthOpaque = op >= 0.6 && gone < 0.4;
    // 部件的顯示每幀照實際狀態同步（從打靶場切回來、或模型在戰鬥中才載完時，節點會重建成全部可見）
    for (const [p, n] of this.nodes) n.visible = p.alive || p.part === 'engine' || p.part === 'mainEngine';
    // ---- 第 42.12 版（使用者指定）：AA GUN 的砲塔轉向瞄準玩家與僚機。模型的砲管朝節點的 −Y、底座朝 +Z（量過：預設 −Y 指向機首）。
    //   正在掃射的那一座對準它的目標；其餘的對準瞄準範圍內最近的我方飛機；沒有目標就慢慢轉回機首方向。只轉水平（雙聯裝的球形砲塔沒有獨立的砲管）
    if (dt > 0 && shown) {
      const aim = s2.gunAim, R2 = (C.aagun.range * 1.5) ** 2;
      for (const [p, n] of this.nodes) {
        if (p.part !== 'aagun' || !p.alive) continue;
        let q0 = this.turretBase.get(n); if (!q0) { q0 = n.quaternion.clone(); this.turretBase.set(n, q0); this.turretYaw.set(n, 0); }
        let tg: { pos: THREE.Vector3 } | null = aim && aim.by === p ? aim.at : null;
        if (!tg) { let best = R2; for (const a of sim.allies) { if (!a.active) continue; const d2 = a.pos.distanceToSquared(p.pos); if (d2 < best) { best = d2; tg = a; } } }
        let want = 0;
        if (tg) {
          n.parent!.updateWorldMatrix(true, false);
          const qb = _tq.copy(n.parent!.getWorldQuaternion(_tq2)).multiply(q0).invert();
          const d = _tv.subVectors(tg.pos, p.pos).applyQuaternion(qb);
          want = Math.atan2(d.x, -d.y);
        }
        let cur = this.turretYaw.get(n) || 0, dd = want - cur;
        dd = Math.atan2(Math.sin(dd), Math.cos(dd));
        const st = (tg ? 2.4 : 0.6) * dt; cur += Math.max(-st, Math.min(st, dd));      // 每秒約 140°（回正 35°）
        this.turretYaw.set(n, cur);
        n.quaternion.copy(q0).multiply(_tq.setFromAxisAngle(_TZ, cur));
      }
    }
    if (dt <= 0) return;
    // ---- 雲頂的 V 字尾流（第 42.6 版）
    this.wake.update(s2, dt, t, !s2.sinking && s2.stage !== 'intro' && s2.stage !== 'end' && s2.hull.alive);
    this.acc += dt;
    const near = cam.distanceToSquared(s2.pos) < 30000 ** 2;
    // ---- 引擎噴焰（現形時）
    if (shown && near && !s2.sinking) {
      for (const p of s2.parts) {
        if (!p.ex || !p.alive) continue;
        _v.copy(p.ex).applyQuaternion(s2.quat).add(s2.pos);
        const big = p.part === 'mainEngine' ? 1.5 : 1;
        fx.fire.emit(_v, s2.vel.x - s2.fwd.x * 60, s2.vel.y, s2.vel.z - s2.fwd.z * 60, 0.22, 9 * big * op, 3 * big, 0.55, 0.8, 1, 0.8 * op, 0.5);
      }
    }
    // ---- 被擊毀的部件冒煙。第 42.14 版（使用者指定：要像飛彈的尾煙一樣非常密集、幾乎不斷開）：
    //   每個殘骸記住上一幀的位置，沿著這一幀移動的路徑每 4 m 放一團煙（Stingray 每秒飛 278 m，約每秒 70 團），連成一條連續的煙帶；
    //   防空武器：灰煙、存在 3.15 秒；引擎與核心：黑煙、存在 6 秒、更粗。隱形中也照冒
    // 第 43.35 版（使用者指定）：迷彩中暫停冒煙與爆炸（只停發射，不清掉粒子池）；現身的那一刻從機體表面重新冒出一團煙
    // 第 44.45 版（使用者指定）：奈米修復的 10 秒裡，損壞部件的煙跟著藍光一起慢慢變淡變細，修好那一刻剛好完全停
    { const e = this.simT - s2.reviveFxT; this.smokeFade = s2.reviveFxT < 0 || e < 0 || e >= 10.5 ? 1 : Math.max(0, 1 - e / 10); }      // 修好之後（部件已恢復）再被打壞照常冒煙
    const hid = s2.cloakK > 0.5 && !s2.sinking, burst = !hid && this.smokeHid;
    this.smokeHid = hid;
    if (near && (s2.revealed || s2.sinking)) {
      for (const p of s2.parts) {
        if (hid || s2.pristine || (p.alive && p.damagePct < 65 && !s2.sinking) || p === s2.hull || p.pos.y < 3 || s2.crashT >= 0) { this.smokeLast.delete(p); continue; }      // 沉進海裡、最後爆炸之後不再冒煙
        const heavy = p.part === 'engine' || p.part === 'mainEngine' || p.part === 'core';
        const severity = !p.alive || s2.sinking ? 1 : (p.damagePct - 60) / 40;
        this.emitDamageTrail(p, p.pos, this.smokeLast, dt, heavy, severity, true, burst,
          s2.crashCameraActive && s2.seaT < 0 ? s2.crashFlightHeading : undefined);
      }
    }
    // ---- 沉沒（第 42.14 版，使用者指定）：只有副引擎、主引擎、核心會冒大煙與爆炸，其他地方照平常的煙（上面「被擊毀的部件冒煙」）；
    //   不斷噴出小碎片（飄在空中慢慢往下掉，存在 20～30 秒）；機身慢慢變成焦黑（見 charMat）
    if (s2.sinking) {
      const hot = s2.parts.filter((p) => p.part === 'engine' || p.part === 'mainEngine' || p.part === 'core');
      const live = s2.pos.y > 25 && s2.seaT < 0;
      this.sinkAcc += dt;
      if (this.sinkAcc > 2.2 && hot.length && live) {      // 第 42.11 版：爆炸頻率 1.1 秒一次；第 42.14 版：只在引擎、核心。第 43.28 版（使用者指定）：所有墜機爆炸大小 80%、分布範圍 −50%、頻率 −50%
        this.sinkAcc = 0;
        const p = hot[Math.floor(Math.random() * hot.length)];
        _v.copy(p.local).add(_w.set(rand(-3, 3), rand(0, 4), rand(-3, 3))).applyQuaternion(s2.quat).add(s2.pos);
        fx.explosion(_v, rand(1.2, 3) * 0.8);
      }
      this.trailAcc += dt;
      if (this.trailAcc > 0.045 && live) {
        this.trailAcc = 0;
        for (const p of hot) {
          _v.copy(p.local).applyQuaternion(s2.quat).add(s2.pos);
          const c = rand(0.07, 0.16);
          fx.smoke.emit(_v, rand(-4, 4), rand(-2, 3), rand(-4, 4), 14, rand(32, 48), 150, c, c, c * 1.05, 0.75, 0.6, 2);
        }
      }
      // 碎片：每秒約 30 片，從機身各處噴出
      this.debrisAcc += dt * (live ? 60 : 0);
      while (this.debrisAcc >= 1) { this.debrisAcc -= 1; this.spawnDebris(s2); }
      this.charK = Math.min(1, this.charK + dt / 4);      // 4 秒內燒成焦黑
      // 第 42.16 版（使用者指定）：砸到地面／海面之後不斷爆炸 30 秒（整架各處，最後幾秒漸漸停），焦黑一路加深到全黑（uChar 1 → 2），之後消失
      if (s2.crashT >= 0) {
        const ct = t - s2.crashT;
        this.charK = 1 + Math.min(1, ct / (BURN_SEC + BURN_FADE * 0.5));
        if (ct < BURN_SEC) {
          const taper = 1 - Math.max(0, (ct - BURN_SEC + 6) / 6);      // 最後 6 秒漸漸停
          this.burnAcc += dt * 4.2 * 1.4 * 0.5 * taper; this.burnMp -= dt;
          while (this.burnAcc >= 1) {
            this.burnAcc -= 1;
            const useHot = hot.length && Math.random() < 0.45, hp = useHot ? hot[Math.floor(Math.random() * hot.length)] : null;
            if (hp) _w.copy(hp.local).add(_v.set(rand(-7.5, 7.5), rand(0, 5), rand(-7.5, 7.5)));
            else _w.set(rand(-210, 210) * STINGRAY_SIZE, rand(2, 8), rand(-55, 45) * STINGRAY_SIZE);
            _v.copy(_w).applyQuaternion(s2.quat).add(s2.pos); _v.y = Math.max(_v.y, s2.pos.y + 4, terrainHeight(_v.x, _v.z) + 6);
            // 第 42.24 版（使用者指定）：持續 30 秒的各種大爆炸，穿插 MPBM 規模的巨型爆炸，型態有變化：
            //   普通大爆炸 ／ 連環小爆（一小塊區域連炸好幾顆）／ MPBM 規模火球（半徑 150～457 m，最少隔 2 秒）／ 沖天火柱（燃料起火）
            const kind = Math.random();
            if (kind < 0.16 && this.burnMp <= 0) {
              this.burnMp = rand(4.0, 8.0) * (1.4 - 0.6 * taper) / 1.4;
              fx.mpbm(_v, rand(150, 457) * (0.55 + 0.45 * taper) * 1.3 * 0.8);
            } else if (kind < 0.40) {
              const cx = _v.x, cy = _v.y, cz = _v.z, nn = 4 + Math.floor(Math.random() * 3);
              for (let q = 0; q < nn; q++) { _v.set(cx + rand(-30, 30), cy + rand(0, 15), cz + rand(-30, 30)); fx.explosion(_v, rand(1.5, 3.2) * 1.3 * 0.8); }
            } else if (kind < 0.55) {
              const cx = _v.x, cy = _v.y, cz = _v.z;
              for (let q = 0; q < 16; q++) {
                _v.set(cx + rand(-12.5, 12.5), cy, cz + rand(-12.5, 12.5));
                fx.fire.emit(_v, rand(-6, 6), rand(40, 95) * 0.8, rand(-6, 6), rand(1.4, 2.6), rand(22, 40) * 0.8, rand(60, 110) * 0.8, 1, rand(0.55, 0.8), rand(0.15, 0.35), 0.95, 0.6);
                if (q % 3 === 0) { const c = rand(0.08, 0.16); fx.smoke.emit(_v, rand(-8, 8), rand(35, 80), rand(-8, 8), rand(6, 10), 40, 170, c, c, c * 1.05, 0.8, 0.5, 4); }
              }
              fx.explosion(_v.set(cx, cy, cz), rand(3, 5) * 1.3 * 0.8);
            } else fx.explosion(_v, rand(2.5, hp ? 6.5 : 5.5) * 1.3 * 0.8);
          }
          this.burnSmoke += dt;
          if (this.burnSmoke > 0.08) {      // 整片火場冒出的濃煙柱
            this.burnSmoke = 0;
            for (let i = 0; i < 3; i++) {
              _w.set(rand(-380, 380) * STINGRAY_SIZE, rand(4, 12), rand(-100, 80) * STINGRAY_SIZE).applyQuaternion(s2.quat);
              _v.copy(s2.pos).add(_w); _v.y = Math.max(_v.y, s2.pos.y + 4, terrainHeight(_v.x, _v.z) + 6);
              const c = rand(0.06, 0.14);
              fx.smoke.emit(_v, rand(-5, 5), rand(10, 22), rand(-5, 5), 16, 34 * STINGRAY_SIZE * 0.4, 200, c, c, c * 1.05, 0.8 * taper + 0.1, 0.6, 2);
              if (Math.random() < 0.7 * taper) fx.fire.emit(_v, rand(-3, 3), rand(4, 12), rand(-3, 3), 0.6, 14, 5, 1, 0.5, 0.12, 0.9, 1);
            }
          }
          this.debrisAcc += dt * 24 * taper;
        }
      }
      // 第 42.24 版（使用者指定）：落海的浪花 ×500%——碰到海面起越掀越高（最高 200 m），越高的水花停留越久（最長 15 秒），激起後慢慢落下；
      //   墜毀爆炸後的 30 秒內也持續（逐漸減弱）。低的多、高的少
      const cts = s2.crashT >= 0 ? t - s2.crashT : -1;
      if (s2.sprayT >= 0 && (cts < 0 || cts < BURN_SEC)) {
        const wetTime = sim.time - s2.sprayT;
        const front = Math.min(1, wetTime / 2.8);
        const k = Math.min(1, wetTime / 6), f = cts < 0 ? 1 : 0.5 * Math.max(0, 1 - cts / BURN_SEC);
        const n = Math.min(500, Math.floor((400 + 2600 * k) * f * dt + Math.random())), Hmax = 50 + 350 * Math.max(k, cts >= 0 ? 1 : 0);
        // 第 44.98 版（使用者指定：浪花要配合擺動的形狀與時機）：哪一邊的機翼往下壓，那一邊的浪花就多、就高；機頭往下點時前緣的浪花變多
        //   每次機翼拍到水、機頭栽下去的那一刻，另外由 s2slap 事件從翼尖／機頭打出一團水花（見 handleEvent）
        const wb = s2.skimWobble, D = Math.PI / 180;
        const sdN = wb && cts < 0 ? Math.max(-1, Math.min(1, wb.sideDown / (14 * D))) : 0, ndN = wb && cts < 0 ? Math.max(-1, Math.min(1, wb.noseDown / (6 * D))) : 0;
        for (let i = 0; i < n; i++) {
          const reach = front * 145 * STINGRAY_SIZE;
          const depth = reach * Math.sqrt(Math.random()) * (Math.random() < 0.35 * Math.max(0, ndN) ? 0.3 : 1);
          const spread = Math.min(1, depth / (82 * STINGRAY_SIZE));
          const sideSign = Math.random() < 0.5 + 0.42 * sdN ? 1 : -1;
          _w.set(sideSign * Math.random() * (26 + 164 * spread) * STINGRAY_SIZE, 0, STINGRAY_NOSE[2] + depth).applyQuaternion(s2.quat);
          _v.set(s2.pos.x + _w.x, 1, s2.pos.z + _w.z);
          const hk = Math.max(0.35, 1 + 0.9 * sdN * sideSign);      // 往下壓的那一邊更高、翹起來的那一邊較低
          const out = _w.setY(0).normalize(), H = Math.max(16, Hmax * hk * Math.pow(Math.random(), 1.8)), T = 2.5 + 12.5 * Math.pow(Math.min(1.5, H / 400), 0.8);      // 頂點高度 H、滯空 T 秒
          const g = 8 * H / (T * T), up = 4 * H / T, side = rand(2, 10) * (0.5 + k);
          const c = rand(0.88, 0.98);
          fx.stingraySpray.emit(_v, out.x * side + s2.vel.x * 0.2, up, out.z * side + s2.vel.z * 0.2, T * 1.05, 8 + 10 * k, 30 + 70 * k, c, c, c * 1.02, 0.85, 0.02, -g);
        }
      }
    }
    if (near && (s2.revealed || s2.sinking)) {
      this.localSmokeAcc += dt * 24;
      const count = Math.floor(this.localSmokeAcc);
      this.localSmokeAcc -= count;
      const burning = s2.crashT < 0 || t - s2.crashT < BURN_SEC;
      if (burning) for (const part of s2.parts) {
        if ((part.alive && !s2.sinking) || (part.part !== 'engine' && part.part !== 'mainEngine' && part.part !== 'core') || part.pos.y < 1) continue;
        for (let i = 0; i < count; i++) {
          _v.copy(part.pos).add(_w.set(rand(-12, 12), rand(-3, 8), rand(-12, 12)));
          const c = rand(0.045, 0.13);
          fx.smoke.emit(_v, rand(-3, 3), rand(3, 7), rand(-3, 3), rand(0.75, 1.2),
            rand(32, 46), rand(48, 60), c, c, c * 1.03, 0.92, 0.55, 0, part.pos);
        }
      }
    }
    this.updateDebris(dt);
    this.charU.uChar.value = this.charK;
    this.updateSpots(s2, dt);
    this.updateEngineFx(s2, dt);
    // 震盪束發射後依舊跟著機體移動與轉向，直到收束結束。
    this.simT = sim.time;
    const V = this.bv, B = C.beam;
    if (V.on) {
      s2.beamShift(V.origin, V.dir);      // 第 44.77 版（使用者指定）：發射後方向固定在射出角度，起點跟著 ANZU 平移（淡出期間也一樣）
      const fade = V.endAt < 0 ? 1 : 1 - (sim.time - V.endAt) / B.fadeSec;
      V.k = Math.max(0, fade);
      if (V.k <= 0) { V.on = false; }
    } else V.k = 0;
    const W = this.fx.shockWaves;
    for (const r of V.rings) { const i = W.indexOf(r as any); if (i >= 0) W.splice(i, 1); }
    V.rings.length = 0;
    if (V.on && V.k > 0) {
      const R = B.radius, L = B.range;
      this.beam.visible = this.beamCore.visible = true;
      this.beam.position.copy(V.origin); this.beamCore.position.copy(V.origin);
      this.beam.quaternion.setFromUnitVectors(_Z, _v.copy(V.dir).negate()); this.beamCore.quaternion.copy(this.beam.quaternion);
      // 第 42.15 版（使用者指定）：傷害時間結束、開始淡出後，光束同時逐漸變細，淡出結束時細到消失
      const thin = V.endAt < 0 ? 1 : Math.max(0.001, V.k);
      this.beam.scale.set(R * 1.5 * thin, R * 1.5 * thin, L); this.beamCore.scale.set(R * thin, R * thin, L);
      const breakup = 1 - THREE.MathUtils.smoothstep(V.k, 0.06, 0.34);
      for (const mat of [this.beamMat, this.coreMat]) {
        const radius = R * thin * (mat === this.coreMat ? 1 : 1.5);
        mat.uniforms.uCapFraction.value = Math.min(0.5, 4.8 * radius / L);
        mat.uniforms.uOpacity.value = V.k * (mat === this.coreMat ? 0.58 : 0.56);
        mat.uniforms.uTime.value = (sim.time - V.fireAt);
        mat.uniforms.uBreakup.value = breakup;
        mat.uniforms.uLength.value = L;
      }
      const age = (sim.time - V.fireAt) / SHOCK_PARTICLE_LIFETIME, grow = 0.6 + 0.4 * Math.min(1, age / 0.5);
      const Rb = R * 2 * B.ringK * 0.5 * grow;
      const q = _q2.setFromUnitVectors(_Z, V.dir);
      const lay = [ { c: 0.95, r: [1, 1, 1] }, { c: 1.7, r: [0.58, 0.58, 0.72] }, { c: 2.3, r: [0.5, 0.5, 0.64] }, { c: 2.85, r: [0.42, 0.42, 0.56] } ];
      this.bubbles.forEach((bb, i) => {
        const l = lay[i], a0 = age - i * 0.08, life = i === 0 ? 1.4 : 1.0;
        const fadeK = a0 <= 0 ? 0 : Math.max(0, 1 - a0 / life);
        bb.m.visible = fadeK > 0.01;
        if (!bb.m.visible) return;
        const push = i === 0 ? 0 : Math.max(0, a0) * SHOCK_PARTICLE_LIFETIME * 900 * SHOCK_PARTICLE_SPEED;      // 小氣泡往前衝
        const sc = Rb * (1 + 0.6 * Math.max(0, a0) / life);      // 散開時再脹大一些
        bb.m.position.copy(V.origin).addScaledVector(V.dir, l.c * Rb + push);
        bb.m.quaternion.copy(q); bb.m.scale.set(l.r[0] * sc, l.r[1] * sc, l.r[2] * sc);
        const A = fadeK * fadeK * Math.min(1, a0 / 0.08);
        bb.mat.uniforms.uA.value = A * (i === 0 ? 0.75 : 0.9); bb.mat.uniforms.uT.value = sim.time;
        const ring = { p: bb.m.position.clone(), t: 0.5, life: 1e9, size: 0, R: l.r[0] * sc, k: (i === 0 ? 0.5 : 0.3) * A };
        if (W.length >= 8) W.shift();
        W.push(ring as any); V.rings.push(ring);
      });
      this.rings.forEach((rg, i) => {
        const a0 = age - i * SHOCK_RINGS.interval, life = SHOCK_RINGS.life;
        rg.r.visible = rg.h.visible = a0 > 0 && a0 < life;
        if (!rg.r.visible) return;
        const sc = Rb * (0.62 - 0.075 * i) * (0.7 + 0.3 * Math.min(1, a0 / 0.3)) * (1 + 0.9 * a0 / life);
        for (const m of [rg.r, rg.h]) { m.position.copy(V.origin).addScaledVector(V.dir, a0 * SHOCK_PARTICLE_LIFETIME * SHOCK_RINGS.speed * SHOCK_PARTICLE_SPEED); m.quaternion.copy(q); m.scale.set(sc, sc, sc); }
        const A = THREE.MathUtils.smoothstep(a0, 0, 0.18) * (1 - THREE.MathUtils.smoothstep(a0, 1.1, life));
        rg.rm.uniforms.uA.value = 0.85 * A; rg.hm.uniforms.uA.value = A;
      });
      // 點光源：發射瞬間最亮（3 倍，0.4 秒內降回），之後隨光束淡出
      const surge = V.k * (1 + 1.2 * Math.exp(-(sim.time - V.fireAt) * 6));      // 第 44.31 版：實機看過，白天被照到的機體偏白：光色加深藍色、強度調低
      const L0 = this.beamLights[0]; L0.position.copy(V.origin).addScaledVector(V.dir, R * 3); L0.intensity = 6e7 * surge;
      const near: { ac: any; d: number; t: number }[] = [];
      for (const ac of sim.aircraft) {
        if (!ac.active || (ac as any).bossPart || (ac as any).isHull) continue;
        _v.subVectors(ac.pos, V.origin); const t = THREE.MathUtils.clamp(_v.dot(V.dir), 0, L);
        const d = _v.addScaledVector(V.dir, -t).length();
        if (d < 2500) near.push({ ac, d, t });
      }
      near.sort((a, b) => a.d - b.d);
      for (let i = 1; i < 4; i++) {
        const n = near[i - 1], l = this.beamLights[i];
        if (!n) { l.intensity = 0; continue; }
        // 光放在軸上離機體最近的點，往機體方向移到光束表面（光從光束表面發出）
        l.position.copy(V.origin).addScaledVector(V.dir, n.t); _v.subVectors(n.ac.pos, l.position); const dd = _v.length();
        if (dd > R) l.position.addScaledVector(_v, R * thin / dd);
        // 離機體至少 80 m（被光束正面打中時光源不會貼在機身上，把整架照成一片死白）
        { const q = _q2v.subVectors(l.position, n.ac.pos); const dq = q.length(); if (dq < 80) { if (dq < 1) q.set(0, 1, 0); else q.divideScalar(dq); l.position.copy(n.ac.pos).addScaledVector(q, 80); } }
        l.intensity = 9e6 * surge;
      }
    } else { for (const l of this.beamLights) l.intensity = 0; this.beam.visible = this.beamCore.visible = false; for (const bb of this.bubbles) bb.m.visible = false; for (const rg of this.rings) rg.r.visible = rg.h.visible = false; }
    void _Y;
  }
}
