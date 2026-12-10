import * as THREE from 'three';

export const AIRCRAFT_MIST = {
  tAircraftMist: new THREE.Uniform<THREE.Texture | null>(null),
  uAircraftMistOn: new THREE.Uniform(0),
  uAircraftMistExposure: new THREE.Uniform(1),
  // 第 44.15 版（使用者指定：穿雲時機身上的雲霧很不自然、一直閃，開放參數調整）。預設值 = 原本寫死的數值
  uMistGain: new THREE.Uniform(2.0),      // 整體濃度
  uMistBase: new THREE.Uniform(1),      // 離鏡頭很近的部位也至少蓋這麼多
  uMistPath: new THREE.Uniform(17),        // 幾公尺的路徑長度會蓋到約 63%
  uMistScale: new THREE.Uniform(1),        // 雲絲大小倍率（越大越細碎）
  uMistEven: new THREE.Uniform(0),         // 0 = 一縷一縷；1 = 均勻的一層
  uMistWorld: new THREE.Uniform(1),        // 雲絲座標：1 = 固定在世界（飛機高速穿過，花紋快速流過機身）；0 = 跟著鏡頭（花紋固定在畫面上）
  uMistFlow: new THREE.Uniform(27),         // 跟著鏡頭時，雲絲往鏡頭流動的速度（公尺／秒）
  uMistBright: new THREE.Uniform(1),       // 雲霧亮度倍率
  uMistTime: new THREE.Uniform(0),
  // 第 44.22 版（使用者回報：在濃雲裡機身還被太陽照得很亮、沒有和周圍的雲融在一起）：
  //   uMistLightSrc：1 = 從位置探針的第二個像素讀「太陽還剩多少」；2 = 用 uMistSunT（一般立體雲）；0 = 不調整
  //   機身的直射光（太陽的漫射與反光）乘上這個值；環境反射（天空的倒影）依雲的濃度壓暗
  uMistLightSrc: new THREE.Uniform(0),
  /** 第 44.24 版：雲霧的顏色來源：1 = 這一幀畫面上機體背後的顏色（tMistScreenCol，已是顯示的顏色，不再做曝光與色調映射）；0 = 雲層本身的顏色 */
  uMistColSrc: new THREE.Uniform(0),
  tMistScreenCol: new THREE.Uniform<THREE.Texture | null>(null),
  /** 第 44.24 版：世界座標模式的原點（玩家機的位置）與流動方向（飛行方向），main.ts 每幀設定 */
  uMistAnchor: new THREE.Uniform(new THREE.Vector3()),
  uMistFlowDir: new THREE.Uniform(new THREE.Vector3(0, 0, -1)),
  /** 第 44.26 版：世界 → 玩家機機體座標的矩陣，與機體座標裡的飛行方向（main.ts 每幀設定） */
  uMistBodyInv: new THREE.Uniform(new THREE.Matrix4()),
  uMistFlowBody: new THREE.Uniform(new THREE.Vector3(0, 0, -1)),
  uMistSunT: new THREE.Uniform(1),
  uMistSunFloor: new THREE.Uniform(0.12),      // 再深的雲，直射光至少留這麼多
  uMistEnvDim: new THREE.Uniform(0.8),         // 雲濃度 1 時，環境反射壓掉多少
};
// 第 44.20 版（使用者指定的做法）：預設改成「假的流動雲絲」——跟著鏡頭、往後流（uMistWorld 0、uMistFlow 25），半均勻（uMistEven 0.35），
//   不再依離鏡頭遠近分濃淡（uMistBase 1）；透明度、亮度完全由位置探針（雲濃度、往太陽方向的厚度）決定
/** 第 44.24 版：除錯面板看「機身雲霧」這一幀的狀態（want = 除錯面板開著，才讀回探針的數值） */
export const MIST_STATE = { want: false, autolook: false, mode: 'none' as 'none' | 'vol' | 'classic', dv: false, probe: false, inCloud: 0, sunT: 0, dens: 0, classicDens: 0, frame: 0, readAt: -1e9 };
export const AIRCRAFT_MIST_DEFAULT: Record<string, number> = { uMistGain: 2.0, uMistBase: 1, uMistPath: 17, uMistScale: 1, uMistEven: 0, uMistWorld: 1, uMistFlow: 27, uMistBright: 1, uMistSunFloor: 0.12, uMistEnvDim: 0.8 };

const vertex = '#include <project_vertex>';
const fragment = '#include <tonemapping_fragment>';
const mistNoise = `
float mistHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float mistNoise(vec3 p) {
  vec3 i = floor(p), u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  vec2 lower = mix(vec2(mistHash(i), mistHash(i + vec3(0, 1, 0))),
                   vec2(mistHash(i + vec3(1, 0, 0)), mistHash(i + vec3(1, 1, 0))), u.x);
  i.z += 1.0;
  vec2 upper = mix(vec2(mistHash(i), mistHash(i + vec3(0, 1, 0))),
                   vec2(mistHash(i + vec3(1, 0, 0)), mistHash(i + vec3(1, 1, 0))), u.x);
  return mix(mix(lower.x, lower.y, u.y), mix(upper.x, upper.y, u.y), u.z);
}
`;

const mistToneGlsl = `
float mistField(vec3 p) { return 0.62 * mistNoise(p) + 0.38 * mistNoise(p * 2.3 + vec3(5.6, 3.8, 8.2)); }
vec3 mistNeutral(vec3 color) {
  const float startCompression = 0.76; const float desaturation = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < startCompression) return color;
  float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / (peak + d - startCompression);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}
`;
const mistFragment = `
  if (uAircraftMistOn > 0.5) {
    vec4 mist = texture2D(tAircraftMist, vec2(uMistLightSrc > 0.5 && uMistLightSrc < 1.5 ? 0.25 : 0.5, 0.5));
    if (mist.a > 0.003) {
      float path = length(vAircraftMistView);
      // Sample a continuous field in world space so the same fog crosses adjacent aircraft parts.
      // 第 44.24 版：世界座標模式改成「以玩家機為原點、方向跟世界走」，再沿飛行方向往後流（uMistFlow 公尺／秒）。
      //   原本直接用世界座標：飛機以兩三百公尺／秒穿過花紋，等於花紋以飛行速度掃過機身
      // 第 44.26 版（使用者回報：穿雲時有些情況花紋突然流得很快、像在閃）：查到兩個原因——
      //   ① 流動位移 = 方向 × 時間 × 速度，時間一直累加（10 分鐘就是 16 公里），只要飛行方向轉 1°，整片花紋就跳 280 公尺：
      //      轉彎、甚至平飛時的小晃動，花紋就以每秒幾百公尺掃過機身；玩越久越嚴重
      //   ② 座標以玩家機為原點、方向跟著世界：飛機一滾轉，翼尖就以每秒幾十公尺在花紋裡劃過；僚機則是相對玩家移動多少就掃多少
      //   改成：花紋用玩家機的機體座標（跟著機身轉，不會因為滾轉而掃過；僚機用的也是玩家機的座標，相對玩家移動時仍會掃過），
      //   流動方向是把飛行方向換到機體座標（只隨攻角、側滑小幅變化），位移改成兩層交替、每層最多 30 公尺（不再乘上越來越大的時間）。
      //   流速就固定是 uMistFlow 公尺／秒。uMistWorld = 0 時照舊跟著鏡頭。
      float n;
      if (uMistWorld > 0.5) {
        vec3 fd = normalize(uMistFlowBody + vec3(1e-5));
        float ph = fract(uMistTime * uMistFlow / 30.0), wA = 1.0 - abs(2.0 * ph - 1.0), wB = 1.0 - wA;
        float nA = mistField((vAircraftMistLocal + fd * (ph * 30.0)) * vec3(0.24, 0.34, 0.27) * uMistScale);
        float nB = mistField((vAircraftMistLocal + fd * (fract(ph + 0.5) * 30.0)) * vec3(0.24, 0.34, 0.27) * uMistScale + vec3(17.3, 9.1, 4.7));
        n = 0.5 + ((nA - 0.5) * wA + (nB - 0.5) * wB) / max(0.5, sqrt(wA * wA + wB * wB));      // 兩層混合時起伏會變小：補回來
      } else {
        n = mistField((vAircraftMistView + vec3(0.0, 0.0, uMistTime * uMistFlow)) * vec3(0.24, 0.34, 0.27) * uMistScale);
      }
      // 第 44.24 版（使用者回報：流動時會週期性地整架飛機幾乎沒有雲霧）：原本的花紋格子比機身還大（約 9～28 公尺），
      //   而且花紋是「乘」在雲霧量上（暗的地方 → 0）：整架飛機流進一塊暗的格子，雲霧就整片消失，和周圍的雲無關。
      //   改成：格子縮小到 3～5 公尺（機身上永遠同時有濃有淡），花紋只在平均值 1 的上下起伏（不會讓整體變少）；
      //   雲霧的總量只由飛機所在處的雲濃度決定。uMistEven = 起伏多小（1 = 完全均勻）。
      float coverage = max(0.0, 1.0 + (n - 0.5) * 2.4 * (1.0 - uMistEven));
      float pathFactor = 1.0 - exp(-path / max(uMistPath, 0.1));
      float opticalDepth = mist.a * (uMistBase + (1.0 - uMistBase) * pathFactor) * uMistGain;
      float veil = clamp((1.0 - exp(-opticalDepth)) * coverage, 0.0, 1.0);
      // 第 44.24 版（使用者回報：機身上的雲霧比周圍的雲還白）：原本用自己的簡化壓縮，和畫面上的雲走的色調映射不一樣。
      //   改成和雲完全相同的曝光＋色調映射（ExposeToneEffect 的 neutralTone）
      vec3 scattered = uMistColSrc > 0.5 ? texture2D(tMistScreenCol, vec2(0.5)).rgb * uMistBright : mistNeutral(max(mist.rgb, 0.0) * uAircraftMistExposure * uMistBright);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, scattered, veil);
    }
  }
`;

// 第 44.22 版：在雲裡時壓暗機身的直射光與環境反射（太陽被上方的雲擋掉多少，就少照多少）
const mistLight = `
  if (uAircraftMistOn > 0.5 && uMistLightSrc > 0.5) {
    vec2 ml = uMistLightSrc < 1.5 ? texture2D(tAircraftMist, vec2(0.75, 0.5)).rg : vec2(uMistSunT, 1.0 - uMistSunT);
    float sunK = mix(uMistSunFloor, 1.0, clamp(ml.r, 0.0, 1.0));
    reflectedLight.directDiffuse *= sunK; reflectedLight.directSpecular *= sunK;
    reflectedLight.indirectSpecular *= 1.0 - uMistEnvDim * clamp(ml.g, 0.0, 1.0);
  }
`;
export function applyAircraftMist(material: THREE.Material) {
  if (material.userData.aircraftMist || material.blending === THREE.AdditiveBlending ||
      (material as THREE.ShaderMaterial).isShaderMaterial) return;
  material.userData.aircraftMist = true;
  const compile = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    if (!shader.vertexShader.includes(vertex) || !shader.fragmentShader.includes(fragment)) return;
    Object.assign(shader.uniforms, AIRCRAFT_MIST);
    shader.vertexShader = 'varying vec3 vAircraftMistView, vAircraftMistWorld, vAircraftMistLocal; uniform mat4 uMistBodyInv;\n' +
      shader.vertexShader.replace(vertex, vertex + '\nvAircraftMistView = mvPosition.xyz; vAircraftMistWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;' +
        '\nvAircraftMistLocal = (uMistBodyInv * vec4(vAircraftMistWorld, 1.0)).xyz;');      // 第 44.26 版：玩家機的機體座標（公尺；整架飛機同一個座標，零件之間花紋連續）
    shader.fragmentShader = 'varying vec3 vAircraftMistView, vAircraftMistWorld, vAircraftMistLocal; uniform sampler2D tAircraftMist;\n' +
      'uniform float uAircraftMistOn; uniform float uAircraftMistExposure;\n' +
      'uniform float uMistGain, uMistBase, uMistPath, uMistScale, uMistEven, uMistWorld, uMistFlow, uMistBright, uMistTime;\n' +
      'uniform float uMistLightSrc, uMistSunT, uMistSunFloor, uMistEnvDim; uniform vec3 uMistAnchor, uMistFlowDir, uMistFlowBody; uniform float uMistColSrc; uniform sampler2D tMistScreenCol;\n' +
      mistNoise + mistToneGlsl + shader.fragmentShader.replace(fragment, mistFragment + fragment).replace('#include <lights_fragment_end>', '#include <lights_fragment_end>' + mistLight);
  };
  material.customProgramCacheKey = () => cacheKey() + '|aircraftMist';
  material.needsUpdate = true;
}

const classicTexel = new Uint8Array(4);
const classicMist = new THREE.DataTexture(classicTexel, 1, 1);
export function setClassicAircraftMist(density: number, color: THREE.Color, group: THREE.Object3D) {
  if (density <= 0.01) return;
  classicTexel[0] = Math.round(255 * THREE.MathUtils.clamp(color.r, 0, 1));
  classicTexel[1] = Math.round(255 * THREE.MathUtils.clamp(color.g, 0, 1));
  classicTexel[2] = Math.round(255 * THREE.MathUtils.clamp(color.b, 0, 1));
  classicTexel[3] = Math.round(255 * Math.min(1, density * 1.8));
  classicMist.needsUpdate = true;
  group.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) applyAircraftMist(material);
  });
  AIRCRAFT_MIST.tAircraftMist.value = classicMist;
  MIST_STATE.mode = 'classic'; MIST_STATE.classicDens = density;
  AIRCRAFT_MIST.uMistColSrc.value = 0;
  AIRCRAFT_MIST.uMistLightSrc.value = 2; AIRCRAFT_MIST.uMistSunT.value = 1 - Math.min(1, density * 1.8) * 0.85;      // 第 44.22 版：一般立體雲：雲越濃，直射光越少
  AIRCRAFT_MIST.uAircraftMistExposure.value = 1;
  AIRCRAFT_MIST.uAircraftMistOn.value = 1;
}
