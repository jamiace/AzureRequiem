import * as THREE from 'three';
import { regFx } from './fxOrder';
import { NIGHT_SKY } from './NightSky';
import { AB_POS, AB_UV, AB_PART, AB_INDEX } from './afterburnerMesh';
import sideUrl from '../../assets/fx/afterburner_side.webp';
import noiseUrl from '../../assets/fx/afterburner_noise.webp';
import rearUrl from '../../assets/fx/afterburner_rear.webp';
import type { AircraftDefinition } from '../data/aircraft';

/**
 * 後燃器尾焰（46.66，導演：「後燃器的火焰真的很假，就是幾圈 polygon，你好好用 blender 去做好，再來套用」）。
 *
 * 素材在 Blender 做（tools/blender/afterburner/build_afterburner.py）：尾焰是一團只發光的體積
 * （藍白核心、橘黃外焰、激波鑽石、亂流），從側面與正後方做體積沿視線的積分，烘成三張小貼圖：
 *   afterburner_side.webp  R 核心 G 外焰（側視）
 *   afterburner_noise.webp R、G 沿軸可無縫重複的亂流，B 一格激波鑽石
 *   afterburner_rear.webp  R 核心 G 外焰 B 雜訊（正後方看）
 * 遊戲裡每具引擎一個網格（一次繪製）：
 *   part 0 沿軸的長條：繞著尾焰的軸轉向鏡頭（軸向看板），側面看永遠是正面、沒有多邊形輪廓；
 *   part 1 正後方的圓盤：鏡頭越接近順著軸看，長條淡出、圓盤淡入；
 *   part 2 機尾光暈：夜間把機尾照亮（加色的光暈，不是真的光源）。
 *   part 1、z ≥ 1（46.87，導演：「新後燃器側面好看，正後方看很無趣」）：正後方另外幾層垂直於軸的圓盤，沿軸排開——
 *     層 1 噴口內部（火焰穩定器的同心環與放射狀 V 形槽、渦輪輪廓、噴口內壁），層 2 起是第 0、1、2… 格激波鑽石的馬赫盤與外圈；
 *     鏡頭稍偏就各層錯開（視差），斜看是橢圓。亮度由 inner（推力、後燃器、高度、夜晚）與 diaGain 決定，熱擾動由 heat 決定。
 *     同一個網格、同一個材質：每具引擎仍是一次繪製。側面的長條、側面與後方之間的切換角度（vAx 0.62～0.97）都不動。
 * 加色混合、不寫深度；由 VolumetricSky.adopt() 移到 FX_LAYER 並接上 patchFxMaterial（雲的距離圖遮擋、遠方霧化），
 * regFx 依距離分層。顏色、長度、激波鑽石的間距與數量都由 afterburnerParams() 依推力、後燃器、高度連續計算。
 */

/** 每種機型的噴口（半徑：公尺，噴流出口；flat = 二維向量噴嘴）。位置一律取機體定義的 visualEffectsAnchors.engines。
 *  半徑：在 Blender 量模型噴口的外緣（tools/blender/afterburner/measure_nozzles.py → nozzle_measure.json），
 *  再對照真實引擎的出口直徑取噴流半徑（比外緣小一圈）。 */
export const NOZZLES: Record<string, { r: number; flat?: boolean; engine: string }> = {
  'F/A-18': { r: 0.46, engine: 'F414' },
  'F-22': { r: 0.55, flat: true, engine: 'F119（二維）' },
  'F-35': { r: 0.56, engine: 'F135' },
  'F-14': { r: 0.55, engine: 'TF30' },
  'Su-30': { r: 0.47, engine: 'AL-31F' },
  'Su-35': { r: 0.48, engine: 'AL-41F1S' },
  'Su-47': { r: 0.52, engine: 'D-30F6' },
  'Su-57': { r: 0.48, engine: 'AL-41F1' },
  UAV: { r: 0.34, engine: '小型渦扇' },
  SF37: { r: 0.6, engine: 'RM8' },
};
export const DEFAULT_NOZZLE_R = 0.5;

export interface NozzleSpec { pos: [number, number, number]; r: number; flat: boolean }
/** 一架飛機的所有噴口（機體座標，未乘 def.scale） */
export function nozzlesFor(def: AircraftDefinition): NozzleSpec[] {
  const n = NOZZLES[def.id];
  const r = n ? n.r : DEFAULT_NOZZLE_R, flat = !!n?.flat || def.modelAsset === 'f22a';
  return def.visualEffectsAnchors.engines.map((e) => ({ pos: [e[0], e[1], e[2]] as [number, number, number], r, flat }));
}

export interface AbInput { throttle: number; ab: number; alt: number; flameLen?: number; flameAlpha?: number; night?: number }
export interface AbParams {
  len: number; wide: number; core: number; mantle: number; dry: number;
  diaGain: number; diaSpace: number; diaCount: number; flow: number; gain: number; halo: number; haloR: number; visible: boolean;
  /** 46.87 正後方：噴口內部的亮度、熱擾動強度（只給正後方的層用，側面不讀） */
  inner: number; heat: number;
}
const cl = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const sstep = (a: number, b: number, x: number) => { const t = cl((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/**
 * 尾焰參數（純函式，全部對推力 throttle、後燃器 ab（0～1 的點燃程度）、高度連續）。r = 噴口半徑（公尺）。
 *   高度：環境氣壓越低，噴流越欠膨脹 → 焰體變寬變長、激波鑽石間距變大、數量變少變淡。
 *   推力：噴口壓力比越高，鑽石間距越大、越亮、越多。
 */
export function afterburnerParams(r: number, i: AbInput): AbParams {
  const thr = cl(i.throttle), ab = cl(i.ab), fl = i.flameLen ?? 1, fa = i.flameAlpha ?? 1, night = cl(i.night ?? 0);
  const altK = cl(1 - Math.exp(-Math.max(0, i.alt) / 8500));          // 海平面 0 → 10 km 約 0.7
  const abE = Math.pow(ab, 1.25), ign = Math.sin(Math.PI * ab);
  const dryLen = r * (2.4 + 5.0 * thr);
  const abLen = r * 20 * fl * (1 + 0.25 * altK);
  const len = dryLen + Math.max(0, abLen - dryLen) * abE;
  const wide = (1 + 0.12 * ab + 0.35 * altK * ab) * (1 + 0.2 * ign);     // 點燃時先在噴口膨脹一下
  const dry = fa * 0.4 * sstep(0.12, 1, thr) * (1 - ab);                  // 沒開後燃器：淡淡的藍色熱氣
  const core = fa * (0.22 * sstep(0.5, 1, thr) * (1 - ab) + ab * (0.85 + 0.15 * thr));
  const mantle = fa * Math.pow(ab, 0.8) * (0.75 + 0.25 * thr);
  const diaSpace = r * 2 * (0.75 + 0.6 * thr + 0.25 * ab) * (1 + 0.9 * altK);
  const diaCount = (1.5 + 3.5 * thr * ab) * (1 - 0.35 * altK);
  const diaGain = fa * ab * (0.45 + 0.55 * thr) * (1 - 0.4 * altK);
  const flow = 60 + 140 * thr + 220 * ab;
  const gain = 0.62 + 0.38 * night;                                       // 白天壓低（加色疊在亮的天空上很容易過曝），夜間全亮
  const halo = fa * ab * (0.1 + 0.9 * night);
  const haloR = r * 7;
  // 46.87 正後方的噴口內部：沒開後燃器時是推力帶起的暗橘熱光，後燃器時白熱；推力、後燃器都單調增加。
  //   高空外焰較淡、噴口內部相對顯眼（+15%），夜間再亮一點（+20%）。【提案】0.3／0.15／0.7／0.3／0.15／0.2
  //   沒開後燃器時和 dry 同一個門檻（推力 0.12 以下為 0）：顯示與否的判斷（visible）不變，門檻附近 inner 也只有 0.01 以下。
  const dryK = sstep(0.12, 1, thr);
  const inner = fa * ((0.3 + 0.15 * altK) * dryK * (1 - ab) + ab * (0.7 + 0.3 * thr) * (1 + 0.15 * altK)) * (1 + 0.2 * night);
  const heat = fa * (0.4 * dryK * (1 - ab) + ab * (0.7 + 0.3 * thr));      // 熱擾動【提案】
  return { len, wide, core, mantle, dry, diaGain, diaSpace, diaCount, flow, gain, halo, haloR, visible: core + mantle + dry + halo > 0.003, inner, heat };
}

/** 46.87 正後方各層的排法（頂點著色器用同一組常數；測試也用這裡驗證）。【提案】
 *   噴口內部：在噴口出口面往後 REAR_INNER_Z 個噴口半徑，半徑 = 噴流半徑。
 *   第 k 格激波鑽石環：在 (k + 0.5) × diaSpace（和側面激波鑽石的馬赫盤同一個位置），半徑 REAR_RING_R0 × (1 − REAR_RING_SHRINK × k) 個噴口半徑。 */
export const REAR_RINGS = 5, REAR_INNER_Z = 0.02, REAR_RING_R0 = 1.15, REAR_RING_SHRINK = 0.07;
/** 環的亮度在焰長的這段比例之間淡到 0（高空間距變大，最後一兩格會落到焰體外）【提案】 */
export const REAR_RING_FADE: [number, number] = [0.7, 1.0];
export interface RearLayer { kind: 'inner' | 'ring'; k: number; z: number; R: number }
export function rearLayerLayout(r: number, p: Pick<AbParams, 'diaSpace'>): RearLayer[] {
  const out: RearLayer[] = [{ kind: 'inner', k: -1, z: REAR_INNER_Z * r, R: r }];
  for (let k = 0; k < REAR_RINGS; k++) out.push({ kind: 'ring', k, z: (k + 0.5) * p.diaSpace, R: r * REAR_RING_R0 * (1 - REAR_RING_SHRINK * k) });
  return out;
}
const glf = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

let _geo: THREE.BufferGeometry | null = null;
/** Blender 做的看板網格（所有引擎共用） */
export function afterburnerGeometry() {
  if (_geo) return _geo;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(AB_POS, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(AB_UV, 2));
  g.setAttribute('part', new THREE.BufferAttribute(AB_PART, 1));
  g.setIndex(new THREE.BufferAttribute(AB_INDEX, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 40);      // 頂點在著色器裡重排：包圍球給大一點（另外關掉視錐剔除）
  return (_geo = g);
}

const TEX: { side: THREE.Texture | null; noise: THREE.Texture | null; rear: THREE.Texture | null } = { side: null, noise: null, rear: null };
const BLANK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); BLANK.needsUpdate = true;
function tex(key: 'side' | 'noise' | 'rear', url: string, repeatU: boolean) {
  if (TEX[key]) return TEX[key]!;
  if (typeof window === 'undefined') return BLANK;      // 節點測試：沒有影像載入器
  const t = new THREE.TextureLoader().load(url);
  t.colorSpace = THREE.NoColorSpace; t.flipY = true; t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4;
  t.wrapS = repeatU ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  return (TEX[key] = t);
}

const VS = `attribute float part;
uniform float uLen, uRad, uWide, uFlat, uHaloR;
uniform float uDiaSpace;
varying vec2 vUv; varying float vPart; varying float vAx;
varying float vLay, vRz;
vec3 abW;
void main() {
  vUv = uv; vPart = part;
  vLay = (part > 0.5 && part < 1.5) ? position.z : 0.0; vRz = 0.0;
  float sc = length(modelMatrix[0].xyz);
  vec3 axW = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
  vec3 nozW = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 toCam = cameraPosition - nozW; float dc = max(length(toCam), 1e-3);
  vAx = dot(axW, toCam / dc);                                   // +1 = 鏡頭在正後方（順著尾焰看向噴口）
  float hw = 2.5 * uRad * uWide * sc;                           // 貼圖橫向範圍 ±2.5 噴口半徑
  if (part < 0.5) {
    vec3 c = nozW + axW * (position.z * uLen * sc - 0.12 * sc);  // 從噴口內一點點開始（被噴嘴擋住，看不到起頭的直線）
    vec3 sd = cross(axW, normalize(cameraPosition - c)); float sl = length(sd);
    sd = sl > 1e-4 ? sd / sl : normalize(mat3(modelMatrix) * vec3(1.0, 0.0, 0.0));
    if (uFlat > 0.5) {                                          // 二維噴嘴：剛出口是扁的橢圓（寬 1.12、高 0.45），往後漸圓
      vec3 upW = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0)), rtW = normalize(mat3(modelMatrix) * vec3(1.0, 0.0, 0.0));
      float m = smoothstep(0.0, 0.45, position.z);
      hw *= length(vec2(1.12 * dot(sd, rtW), mix(0.45, 0.85, m) * dot(sd, upW)));
    }
    abW = c + sd * position.x * hw;
  } else if (part < 1.5 && position.z > 0.5) {
    // 46.87 正後方的層：垂直於軸、沿軸排開（層 1 噴口內部，層 2 起第 k = 層 - 2 格激波鑽石的馬赫盤，和側面的鑽石同一個位置）
    vec3 rtW = normalize(mat3(modelMatrix) * vec3(1.0, 0.0, 0.0)), upW = normalize(cross(axW, rtW));
    float zc, R; vec2 ell = vec2(1.0);
    if (position.z < 1.5) {
      zc = ${glf(REAR_INNER_Z)} * uRad; R = uRad;                                // 噴口出口面（噴流半徑）
      if (uFlat > 0.5) ell = vec2(1.12, 0.45);                   // 二維噴嘴：和側面剛出口的扁橢圓同比例
    } else {
      float k = position.z - 2.0;
      zc = (k + 0.5) * uDiaSpace;                                // 每格鑽石的中央（馬赫盤）
      R = uRad * ${glf(REAR_RING_R0)} * (1.0 - ${glf(REAR_RING_SHRINK)} * k);                        // 往後略收；和側面一樣不跟外焰膨脹
      if (uFlat > 0.5) ell = vec2(1.12, mix(0.45, 0.85, smoothstep(0.0, 0.45, zc / max(uLen, 1e-3))));
    }
    vRz = zc;
    abW = nozW + axW * zc * sc + (rtW * position.x * ell.x + upW * position.y * ell.y) * R * sc;
  } else {
    vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 c = nozW;
    float R = hw;
    if (part < 1.5) c += axW * 0.3 * uRad * sc;
    else { R = uHaloR * sc; c += normalize(cameraPosition - c) * min(3.0 * sc, dc * 0.5); }      // 光暈往鏡頭拉近一點：不被機身切掉
    abW = c + (camR * position.x + camU * position.y) * R;
  }
  gl_Position = projectionMatrix * viewMatrix * vec4(abW, 1.0);
}`;

const FS = `uniform sampler2D tSide, tNoise, tRear;
uniform float uTime, uLen, uRad, uWide, uCore, uMantle, uDry, uDiaGain, uDiaSpace, uDiaCount, uPh1, uPh2, uGain, uHalo, uSeed;
uniform float uInner, uHeat;
varying vec2 vUv; varying float vPart; varying float vAx;
varying float vLay, vRz;
float gss(float x) { return exp(-x * x); }                       // 46.87 正後方的層用（pow 不能吃負數）
vec3 mantleCol(float t) {                                        // 外焰：黃 → 橘 → 暗紅（往外、往後淡出）
  vec3 a = vec3(1.0, 0.74, 0.32), b = vec3(1.0, 0.43, 0.1), c = vec3(0.62, 0.13, 0.04);
  return t < 0.3 ? mix(a, b, t / 0.3) : mix(b, c, (t - 0.3) / 0.7);
}
void main() {
  vec3 col = vec3(0.0);
  float tm = uTime + uSeed;
  float flick = 0.92 + 0.08 * sin(tm * 53.0) * sin(tm * 31.7 + 1.3);
  if (vPart < 0.5) {
    float t = vUv.x, v = vUv.y, vc = 0.5 + (vUv.y - 0.5) * uWide;      // vc：核心、鑽石不跟著外焰膨脹
    vec2 s = vec2(texture2D(tSide, vec2(t, vc)).r, texture2D(tSide, vec2(t, v)).g);
    float zm = t * uLen;                                              // 離噴口的公尺數
    float n1 = texture2D(tNoise, vec2(zm / (uRad * 14.0) - uPh1, v)).r;              // 亂流順著軸往後流（相位在 CPU 累加，數字不會越來越大）
    float n2 = texture2D(tNoise, vec2(zm / (uRad * 6.0) - uPh2, v * 0.9 + 0.05)).g;
    float turb = mix(1.0, clamp(0.25 + 1.5 * (n1 * 0.6 + n2 * 0.4), 0.0, 2.0), smoothstep(0.02, 0.3, t));
    float dcl = zm / uDiaSpace;
    float dia = texture2D(tNoise, vec2(dcl, vc)).b * exp(-dcl / max(uDiaCount, 0.1)) * (1.0 - smoothstep(uDiaCount, uDiaCount + 1.2, dcl));
    col = s.x * vec3(0.55, 0.72, 1.0) * uCore * (0.85 + 0.3 * n2)
        + s.y * mantleCol(t) * uMantle * turb
        + dia * vec3(1.0, 0.94, 0.8) * uDiaGain
        + (s.x * vec3(0.35, 0.52, 1.0) + s.y * vec3(0.25, 0.36, 0.8) * 0.3 * turb) * uDry;
    col *= 1.0 - smoothstep(0.62, 0.97, abs(vAx));                   // 順著軸看：長條淡出（由圓盤接手）
    col *= smoothstep(0.0, 0.025, t);
  } else if (vPart < 1.5 && vLay > 0.5) {
    // 46.87 正後方的層（數值皆【提案】）
    vec2 q = vUv * 2.0 - 1.0;
    // 熱擾動的雜訊：正後方烘焙圖的放射狀雜訊（B），兩層以固定速度反向慢轉（直接在 q 上取樣，沒有 atan 的接縫；強度由 uHeat 連續控制）
    float a1 = tm * 0.7 + vLay * 1.7, a2 = -tm * 1.13 + vLay * 0.9;
    vec2 hn = vec2(texture2D(tRear, mat2(cos(a1), -sin(a1), sin(a1), cos(a1)) * q * 0.5 + 0.5).b,
                   texture2D(tRear, mat2(cos(a2), -sin(a2), sin(a2), cos(a2)) * q * 0.42 + 0.5).b) - 0.5;
    q *= 1.0 + (hn.x * 0.9 + hn.y * 0.5) * 0.1 * uHeat;             // 熱擾動：半徑方向抖動（幅度跟推力、後燃器）
    float d = length(q), a = atan(q.y, q.x);
    if (vLay < 1.5) {                                                // 噴口內部
      float turb = smoothstep(0.17, 0.24, d) * (1.0 - smoothstep(0.42, 0.5, d)) * (0.7 + 0.3 * cos(a * 23.0));   // 渦輪葉片圈（中央輪轂暗）
      float holder = gss((d - 0.62) / 0.045) + 0.7 * gss((d - 0.36) / 0.04);                                         // 兩圈火焰穩定器
      float gut = pow(abs(cos(a * 4.0)), 18.0) * smoothstep(0.3, 0.38, d) * (1.0 - smoothstep(0.62, 0.7, d));  // 8 條放射狀 V 形槽
      float wall = gss((d - 0.9) / 0.07);                            // 噴口內壁
      float base = 1.0 - smoothstep(0.55, 0.98, d);
      float w = clamp(uMantle, 0.0, 1.0);                            // 沒開後燃器暗橘、後燃器白熱
      vec3 hot = mix(vec3(1.0, 0.42, 0.12), vec3(1.0, 0.86, 0.62), w), rim = mix(vec3(1.0, 0.6, 0.25), vec3(1.0, 0.95, 0.85), w);
      col = (hot * (0.35 * base + 0.45 * turb + 0.5 * wall) + rim * (0.9 * holder + 0.6 * gut)) * uInner * (0.85 + 0.3 * hn.y);
    } else {                                                         // 第 k 格激波鑽石：馬赫盤＋外圈
      float k = vLay - 2.0, dcl = k + 0.5;
      float w = exp(-dcl / max(uDiaCount, 0.1)) * (1.0 - smoothstep(uDiaCount, uDiaCount + 1.2, dcl));   // 和側面鑽石同一條衰減
      w *= 1.0 - smoothstep(${glf(REAR_RING_FADE[0])}, ${glf(REAR_RING_FADE[1])}, vRz / max(uLen, 1e-3));      // 超出焰體尾端的格淡掉
      float disk = exp(-d * d / 0.2), ring = gss((d - 0.76) / 0.08);
      col = (disk * 0.5 * vec3(1.0, 0.94, 0.8) + ring * 0.55 * vec3(1.0, 0.78, 0.5) * (0.8 + 0.6 * hn.x)) * uDiaGain * w;
    }
    col *= (1.0 - smoothstep(0.92, 1.0, d)) * smoothstep(0.62, 0.97, vAx) * 0.8;   // 切換角度和烘焙圓盤相同
  } else if (vPart < 1.5) {
    vec2 q = vUv * 2.0 - 1.0;
    vec3 r = texture2D(tRear, vUv).rgb;
    float a = tm * 0.9; vec2 qr = mat2(cos(a), -sin(a), sin(a), cos(a)) * q;
    float n = texture2D(tRear, qr * 0.5 + 0.5).b;
    col = r.r * vec3(0.7, 0.82, 1.0) * (uCore + 0.5 * uDiaGain) + r.g * vec3(1.0, 0.58, 0.2) * uMantle * (0.6 + 0.8 * n)
        + (r.r * vec3(0.35, 0.52, 1.0) + r.g * vec3(0.25, 0.36, 0.8) * 0.3) * uDry;
    col *= smoothstep(0.62, 0.97, vAx) * 0.8;                           // 只有鏡頭在後方
  } else {
    vec2 q = vUv * 2.0 - 1.0; float d2 = dot(q, q);
    col = vec3(1.0, 0.55, 0.26) * exp(-d2 * 4.5) * (1.0 - smoothstep(0.55, 1.0, d2)) * uHalo * 0.35;
  }
  col *= uGain * flick;
  col = col / (1.0 + 0.3 * col);                                     // 柔和的上限：不會一片死白
  gl_FragColor = vec4(col, 1.0);
}`;

export type AbMaterial = THREE.ShaderMaterial;
/** 一架飛機一個材質（同一架的引擎共用參數） */
export function afterburnerMaterial(r: number, flat: boolean): AbMaterial {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      tSide: { value: tex('side', sideUrl, false) }, tNoise: { value: tex('noise', noiseUrl, true) }, tRear: { value: tex('rear', rearUrl, false) },
      uTime: { value: 0 }, uSeed: { value: Math.random() * 100 }, uLen: { value: 1 }, uRad: { value: r }, uWide: { value: 1 }, uFlat: { value: flat ? 1 : 0 },
      uCore: { value: 0 }, uMantle: { value: 0 }, uDry: { value: 0 }, uDiaGain: { value: 0 }, uDiaSpace: { value: 1 }, uDiaCount: { value: 1 },
      uPh1: { value: 0 }, uPh2: { value: 0 }, uGain: { value: 1 }, uHalo: { value: 0 }, uHaloR: { value: r * 7 },
      uInner: { value: 0 }, uHeat: { value: 0 },
    },
    vertexShader: VS, fragmentShader: FS,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  m.userData.fxPos = 'abW';      // patchFxMaterial：雲的遮擋用著色器裡重排後的世界座標
  m.name = 'afterburner';
  return m;
}

/** 一具引擎的尾焰網格（位置 = 噴口；掛在機體群組或推力向量噴嘴的轉軸上） */
export function afterburnerMesh(mat: AbMaterial) {
  const mesh = new THREE.Mesh(afterburnerGeometry(), mat);
  mesh.name = 'afterburner'; mesh.frustumCulled = false; mesh.visible = false;
  regFx(mesh, 5.05);
  return mesh;
}

/** 每幀：把參數寫進材質 */
export function applyAfterburner(mat: AbMaterial, p: AbParams, time: number) {
  const u = mat.uniforms, r = u.uRad.value as number;
  const dt = Math.min(0.1, Math.max(0, time - (mat.userData.lastT ?? time))); mat.userData.lastT = time;
  u.uPh1.value = (u.uPh1.value + dt * p.flow / (r * 14)) % 1;      // 兩層雜訊的捲動相位（流速隨推力連續變化，不會跳）
  u.uPh2.value = (u.uPh2.value + dt * p.flow * 1.37 / (r * 6)) % 1;
  u.uTime.value = time % 600; u.uLen.value = p.len; u.uWide.value = p.wide; u.uCore.value = p.core; u.uMantle.value = p.mantle; u.uDry.value = p.dry;
  u.uDiaGain.value = p.diaGain; u.uDiaSpace.value = p.diaSpace; u.uDiaCount.value = p.diaCount; u.uGain.value = p.gain;
  u.uHalo.value = p.halo; u.uHaloR.value = p.haloR;
  u.uInner.value = p.inner; u.uHeat.value = p.heat;
}
export const nightAmount = () => NIGHT_SKY.uNightAmount.value;
