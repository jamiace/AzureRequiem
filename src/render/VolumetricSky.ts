import { gpuPass } from './GpuCapture';
import { gpuFailure, settleByLinkStatus, LINK_CHECK_MS } from './Warmup';
import { SKY_MOODS, SKY_MOOD, MOOD_HOLD_MIN, MOOD_HOLD_MAX, MOOD_BLEND, skyMoodFromUrl, pickMood } from './skyMood';
import { DES_VERT_HEAD, DES_VERT_BODY, DES_UNIFORMS } from '../world/destruct';
import { T101F, T101_VERT_HEAD, T101_VERT_BODY } from '../world/t101Fall';
import { TemporalAAPass } from './TemporalAA';
import { LOD_T } from './lodFade';
import { BLAST_LIGHT, BLAST_LIGHT_GLSL, HORIZON_GLSL } from './BlastLight';
import { NIGHT_SKY, NIGHT_SKY_GLSL } from './NightSky';
import * as THREE from 'three';
import { AZR_NONCE } from '../debug/AzrTest';
import { prepareAtmosphere, setEarthCurve } from '../core/three-setup';
import { LINEAR_OUT, FX_CLOUD, CLOUD_SH, CRISP } from './linear';
import { AZR_FIX } from './azrFix';
/** 46.82：雲的時間重建依深度挑格子／物體邊緣不用歷史（window.__azrFix.up / .hist） */
const NK_UP = { value: 1 }, NK_HIST = { value: 1 };
/** 46.85：雲影圖沒重畫的幀沿用圖畫出來時的矩陣（window.__azrFix.shSnap） */
const NK_SHSNAP = { value: 1 };
/** 46.85：場景表面邊緣的雲改用依深度的雙邊加權＋不透明度上限（window.__azrFix.bil）；uNkProj = 投影矩陣的 [0][0]、[1][1] */
const NK_BIL = { value: 1 }, NK_PROJ = { value: new THREE.Vector2(1, 1) };
import { patchPrimaryCloudMarch, mergeOpticalDepthMarches, mergeGroundMarch } from './cloudMarch';
import { patchCloudBlast } from './cloudBlast';
import { flattenCloudsShader, flattenCloudsVertex, flattenShadowShader, flattenAerialShader, setFlatUv, FLAT_UNIFORMS, LIMB_ATM, CHORD_ATM, FLATSS_ATM, PAIR_ATM, BEND_GEOM, AP_GROUND, patchCloudDebug } from './flatWorld';
import { AIRCRAFT_MIST, AIRCRAFT_MIST_DEFAULT, applyAircraftMist, MIST_STATE } from './aircraftMist';
import { SEA_PL, SEA_PL_N } from './SeaLights';
import { TUN_ADAPT } from './tunnelAdapt';
import { U_D3G, U_D3TA, U_D3TB, U_D3TC, U_D3TD, D03_TUNNEL_CUT_GLSL } from './d03Tex';
import { EffectComposer, EffectPass, RenderPass, Effect, FXAAEffect } from 'postprocessing';
import { CloudsEffect } from '@takram/three-clouds';
import { AerialPerspectiveEffect, PrecomputedTexturesGenerator } from '@takram/three-atmosphere';
import { Geodetic } from '@takram/three-geospatial';
import shapeBin from '../../assets/clouds/shape.bin';
import shapeDetailBin from '../../assets/clouds/shape_detail.bin';
import stbnBin from '../../assets/clouds/stbn.bin';
import localWeatherPng from '../../assets/clouds/local_weather.png';
import turbulencePng from '../../assets/clouds/turbulence.png';

/**
 * 體積雲與大氣（Takram three-clouds／three-atmosphere，MIT）。
 *
 * 雲是用光線步進算出來的立體密度場：有視差、有體積光照，飛進去是真的在雲裡，不是貼圖也不是依高度蓋一層白。
 * 這是一條後製管線（不是丟進場景的物件）：
 *   場景（飛機、海、島、特效）→ 亮度換算 → 體積雲 + 大氣透視與天空 → 色調對應 → 反鋸齒 → 畫面
 * 之後的速度線（PostFX）與 HUD 照舊疊在最上面。
 *
 * 座標：遊戲世界是平面的公尺座標（+X 東、+Y 上、−Z 北，海平面 y = 0）；Takram 用地心座標（ECEF）。
 * 這裡在繪圖端把遊戲原點對應到地球表面的一個固定點（經緯度 0, 0 的切平面），模擬、AI、碰撞完全不受影響。
 * 100 × 100 公里的戰場邊緣與球面的高度差約 200 公尺，視為可接受的近似。
 *
 * 亮度：遊戲場景原本是「顯示用」的亮度（約 0～1），Takram 的天空與雲是物理輻射量。
 * 大氣合成時把場景換成輻射量，最後用同一曝光值做色調對應。
 */
const FT = 0.3048;
const CLOUD_BASE_ROOM = 480;
const EXPOSURE = 10;

/**
 * 第 45.28 版（導演：遠景逐漸打上一層薄霧，依環境色溫，地形不要太清晰；天空不受影響）：
 *   在大氣透視（只對地面、物體的像素；天空走另一條路）之後再疊一層薄霧：濃度依這條視線的光學厚度（同一份大氣模型的穿透率）——
 *   越遠、越低越濃，高空往下看比較清楚；顏色 = 這條視線方向「無限遠處」的大氣散射光（inscatter ÷ (1 − 穿透率)），
 *   所以白天偏藍白、黃昏偏橙、朝太陽的方向偏暖，跟著環境的色溫走。
 *   第 45.28 版（導演：霧不用那麼濃、遠景不要變白）：只取大氣的色相、亮度維持原本，濃度最多 50%。
 *   【提案】晴天：光學厚度 × 1.5（約 10 km 8%、30 km 20%、60 km 35%）
 */
//   第 45.28 版（導演給的淡江大橋空拍照當參考）：照片裡約 2～5 km 的觀音山、八里，深綠的山被抬到接近地平線天空的淺藍
//   （暗部 R 約 60%、G 約 73%、B 約 84% 往天空色靠），色相是明顯的藍（B/R 約 1.25），不是灰白。
//   所以改成：顏色 = 同方位、地平線上方 2 度的天空色（白天藍、黃昏橙，跟著環境走；照片裡遠山也正是融進地平線天空的顏色），再加一點飽和度，亮度往大氣亮度抬一部分，濃度依光學厚度。
//   【提案】晴天濃度（導演：太濃，降一半）：2 km 約 9%、5 km 約 18%、10 km 約 27%、14 km 約 32%、最多 37.5%
//   【提案】飽和度 × 1.9、亮度往天空亮度抬 45%（照片遠山 B/R 約 1.3，這組約 1.2～1.3）
export const DIST_HAZE = { k: 11.4, max: 0.375, sat: 1.9, lift: 0.45 };
(globalThis as any).__distHaze = DIST_HAZE;
const DIST_HAZE_GLSL = `
  { vec3 hzT = clamp(transmittance, vec3(0.0), vec3(1.0));
    float hzOd = -log(max(dot(hzT, vec3(0.2126, 0.7152, 0.0722)), 1e-4));
    float hzF = (1.0 - exp(-hzOd * distHazeK)) * distHazeP.x;
    vec3 hzUp = flatUpDir(), hzD = normalize(positionECEF - vCameraPosition);      // 12-17 平面世界：上方向全世界一樣
    vec3 hzDh = normalize(normalize(hzD - hzUp * dot(hzD, hzUp) + hzUp * 1e-4) + hzUp * 0.035), hzTs;
    vec3 hzC = FlatSkyRadiance(gFlatCamH, hzDh, shadowLength, sunDirection, hzTs);
    float hzL = max(dot(hzC, vec3(0.2126, 0.7152, 0.0722)), 1e-6), rdL = dot(radiance, vec3(0.2126, 0.7152, 0.0722));
    vec3 hzH = max(mix(vec3(1.0), hzC / hzL, distHazeP.y), vec3(0.0));
    hzH /= max(dot(hzH, vec3(0.2126, 0.7152, 0.0722)), 1e-6);
    vec3 hzTgt = hzH * mix(rdL, max(hzL, rdL), distHazeP.z);
    radiance = mix(radiance, hzTgt, hzF); }`;

export interface VolWeather {
  baseFt: number; topFt: number;
  /** 第 41.26 版：雲山的最高高度（ft）。大部分的雲頂在 topFt 以下，少數地方像山一樣隆起到這個高度 */
  towerFt: number;
  /** 第 41.28 版：最高處卷雲的濃度倍率（1 = 預設） */
  cirrus?: number;
  /** 第 41.28 版：主雲層之上那層高積雲的濃度倍率（陰雨天 0：雨雲本身就是一整片） */
  alto?: number;
  coverage: number; density: number; haze: number;
  /** 遠景被大氣染色的強度（1 = 物理正確的量；戰場需要看得清楚遠方的島，所以用得比較少） */
  aerial: number;
  /** 雲受天空光（補光）的比例：越低，背光面越暗 */
  skyLight: number;
  /** 第 43.25 版：雲受直射日光的倍率（1 = 物理正確）。多雲、陰雨天雲層厚，日光弱、漫射光強 */
  cloudSun?: number;
  /** 第 43.25 版：雲受天空光的去飽和（0 = 藍天的藍光；1 = 完全灰白的陰天漫射光） */
  skyGrey?: number;
  /** 第 43.26 版（可在「雲的光線」面板調整）：雲與天空的曝光倍率（陰雨天 0.7） */
  exp?: number;
  /** 地面反光（預設 0.45） */
  groundBounce?: number;
  /** 雲邊緣的 powder 暗化（預設 0.8／150） */
  powderScale?: number; powderExponent?: number;
  /** 散射係數（預設 1）、吸收係數（預設 0：越大雲越灰越暗） */
  scattering?: number; absorption?: number;
  towerForm: [activity: number, breadth: number, anvil: number, underside: number];
  /** 雲型 v2：雲層最低可以往下長到幾 ft（大雲的雲腹、零星低空積雲）；沒有就是 baseFt */
  lowFt?: number;
  /** 第十九輪（晴天樣貌，見 skyMood.ts）：雲塔多寡（1＝預設）、雲底立體起伏倍率（1＝預設）、場景日光倍率、卷雲稀疏度（天氣圖指數，預設 2.2） */
  tower?: number; b3?: number; sunK?: number; cirrusExp?: number; alt?: number;
  /** 47.17（導演 12-18 第二關雲海上方地平線白線）：1＝往上的天空從球面地平線（＋AZ_LIMB_EPS）開始查，和往下貼地平線的雲海接起來（見 flatWorld LIMB_ATM）。【診斷中，預設全關】只用 ?azlimb=1 試 */
  limbSky?: number;
  /** 47.17（導演 12-18 第二關雲海上方白線）：1＝雲的大氣透視查表用等長等高的射線與它自己的透射率（見 flatWorld CHORD_ATM）。【診斷中，預設全關；ROG 12-18 實測白線變寬變亮】只用 ?azchord=1 試 */
  chordAtm?: number;
  /** 47.17（導演 12-18 第二關雲海上方白線）：1＝大氣在查表結果上補「平面與球面的單次散射差」，地平線上下照平面連續（見 flatWorld azFlatSSCorr）。【ROG 12-18 實測白線更亮更寬，預設關】只用 ?azflat=1 試 */
  flatSS?: number;
  /** 47.17（導演 12-18 第二關雲海上方白線，ROG 9ca8f2c 驗過）：1＝雲層照離鏡頭的水平距離往下彎 d²／2R（只彎雲，大氣、天空、海面仍是平面）。
   *   鏡頭夾在卷雲與雲海兩層無限平面中間時，貼地平線那幾列的視線會在濃空氣裡走好幾百公里＝白線；雲往下彎後遠處雲層自然沉到地平線下。只有陰雨天開（各關互不影響） */
  cloudBend?: number;
  /** 47.17（導演 12-19 02:39 第二關地平線下方微亮白線）：1＝雲的大氣透視，往下的視線起點與終點用同一條查表射線（見 flatWorld PAIR_ATM；雲端對照平面真值誤差約 1%）。?azpair=0 關 */
  apPair?: number;
  /** 47.17（導演 12-19 04:45「33000ft那個你想辦法把它fade掉」）：雲往下彎時主雲海最遠邊緣淡出的範圍 [起, 迄]（d_h 的倍數，見 flatWorld azEdgeFade）。【提案】 */
  edgeFade?: [number, number];
  /** 47.17（第二關 33,000 ft 雲海最遠邊暗縫）：3＝雲往下彎時，水平線下 1.1～1.4° 以下、雲沒蓋滿的部分補 0.75×同射線空氣（見 flatWorld uAzGapSky；陰雨天預設 3）。?azgap=0 關，?azgapk=k,起,迄 調 */
  gapSky?: number;
  /** 12-19（導演 04:45「33000ft那個你想辦法把它fade掉」）：雲往下彎時，主雲海最遠段（0.45～0.85 d_h）顏色淡向 0.72×同射線空氣，值＝強度 0～1（陰雨天 1，ROG 實測）。?azfade=起,迄,k 調、?azfade=0 關 */
  airFade?: number;
}
/** 各天候的主雲層（高度與第 39 版相同）：晴天、黃昏 9,000～12,000 ft；陰天 5,000～8,000 ft；雨天 2,700～6,000 ft */
// 第 41.14 版：雲層加厚（雲頂高度依各朵雲的強弱變化，見 patchCloudShaders），積雲才會像山丘一樣隆起
/** 第 43.26 版：「雲的光線」面板可調整的參數（每種天氣各自一組，存在瀏覽器裡） */
/** 第 45.20 版：點光源照雲的倍率、月光照雲的強度（MOON_LIGHT.k）與著色器參數 */
export const CLOUD_PL_GAIN = { value: 0.005 };
export const MOON_LIGHT = { k: 0.1 };      // 第 45.22 版（使用者：夜晚雲太亮、地面全黑）：0.3 → 0.1【提案】
/** 第 45.24 版：雲影的投影方向（world = 遊戲世界座標，uShadowDirE = ECEF）。白天 = 太陽；夜裡 = 月亮（WorldView.csDir） */
export const SHADOW_DIR = { on: true, world: new THREE.Vector3(0, 1, 0), uShadowDirE: { value: new THREE.Vector3(0, 0, 1) } };
export const MOON_CLOUD = { uMoonCol: { value: new THREE.Vector3() }, uMoonDirE: { value: new THREE.Vector3(0, 1, 0) } };
export type VolTuneKey = 'cloudSun' | 'skyLight' | 'skyGrey' | 'groundBounce' | 'powderScale' | 'powderExponent' | 'scattering' | 'absorption' | 'density' | 'haze' | 'aerial' | 'exp';
export const VOL_TUNE_DEFAULT: Record<VolTuneKey, number> = { cloudSun: 1, skyLight: 0.46, skyGrey: 0, groundBounce: 0.45, powderScale: 0.8, powderExponent: 150, scattering: 1, absorption: 0, density: 0.45, haze: 0.4, aerial: 0.28, exp: 1 };
const VOL_TUNE_STORE = 'azure.volTune.v1';
export const VOL_TUNE: Record<string, Partial<Record<VolTuneKey, number>>> = (() => {
  try { const o = JSON.parse(localStorage.getItem(VOL_TUNE_STORE) || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; }
})();
export function saveVolTune() { try { localStorage.setItem(VOL_TUNE_STORE, JSON.stringify(VOL_TUNE)); } catch { /* 無法儲存 */ } }
/**
 * 雲型 v2（導演 12-15：參考 GTA6 的天空，雲的高低延展要大、型態要多）【提案】：雲型第二版。
 *   ① 雲塔不再是「八成雲原、兩成同一種高塔」，改成每格抽雲屬、高度連續分布（淡積雲→中度積雲→濃積雲→積雨雲）；
 *   ② 每朵雲的雲頂跟著這朵雲的大小長高、雲底往下垂：大雲是從低空連到高空的一整塊體積；另有零星低空積雲（lowFt）；
 *   ③ 細節侵蝕照每朵雲自己的高度（底部絲狀、頂部花椰菜）；
 *   ④ 雲塔最高高度提高、高積雲層加厚、卷雲變得看得見（數值見 VOL_V2）。
 *   網址加 ?cloudv2=0 回到舊的雲（比較用）。
 *   47.06：雲型 v2 尚未定案 → 一般遊戲（網址沒帶參數）維持 47.05 的舊雲；只有 ?cloudview=1（體積雲預覽器）、?cloudv2=1、cloudlab 測試才開 v2。
 */
export const CLOUD_V2 = typeof location !== 'undefined' && !/[?&]cloudv2=0(?:&|$)/.test(location.search)
  && /[?&](?:cloudview=1|cloudv2=1|azrtest=cloudlab)(?:&|$)/.test(location.search);
/** 診斷用（第十二輪）：?towerdbg=1 每一格都長雲塔，用來確認雲塔外形本身畫得出來（只給 cloudlab 用，不給導演看） */
const TOWER_DBG = (() => { try { return new URLSearchParams(location.search).get('towerdbg') === '1'; } catch { return false; } })();
export const CLOUD_V2_U = { value: CLOUD_V2 ? 1 : 0 };
/**
 * 47.11（整合 thread 實測：47.06 起一般遊戲 v2 關著，雲著色器仍含 v2 的程式，冷編從 15 秒變 34 秒）：
 *   v2 專屬的程式碼用前處理器整段排除。AZR_V2＝0 時那些程式不會出現在送給顯示卡驅動的原始碼裡；
 *   V2SEL(舊, 新) 取代原本的 mix(舊, 新, uCloudV2)。v2 開著時結果和原本完全一樣
 */
const V2_DEFS = `#define AZR_V2 ${CLOUD_V2 ? 1 : 0}\n#define V2SEL(a, b) ${CLOUD_V2 ? '(b)' : '(a)'}\n`;
/**
 * 47.21（導演：先修好雲底鋸齒）：第一關 10,000 ft 地平線下的雲底是一塊塊方塊。實拍讀出緩衝確認的原因：
 *   鏡頭完全不動時，打到雲的格子的「移動量」仍有最多 15 個像素，大小＝約 0.5～0.9 m ÷ 雲前緣距離。three-clouds 用地心座標
 *   （六百多萬公尺，單精度只分得出 0.5 m）算雲前緣的世界座標再投影，鏡頭在薄雲裡、前緣只有幾十公尺時誤差就放大成好幾個像素，
 *   時間重建拿錯地方的歷史，把地平線上方的雲拖到下面。沒打到雲的那一支原廠本來就用鏡頭座標避開這個誤差，這裡讓打到雲的也用同一種算法。
 *   只改移動量；雲的形狀、密度、光照沒動。?cloudvel=0 回到原本算法（比較用）
 */
export const CLOUD_VEL_U = { value: typeof location !== 'undefined' && /[?&]cloudvel=0(?:&|$)/.test(location.search) ? 0 : 1 };
/** 47.21【提案】：近處薄雲的歷史柔化。x = 像素 × 公里（柔化半徑 = x ÷ 雲前緣距離），y = 半徑上限（像素） */
export const CLOUD_SOFT_U = { value: new THREE.Vector2(0.05, 0.3) };
/** 12-17 診斷（不給導演看）：?cloudscene=0 讓雲完全不被場景物體（海、地形）擋住，用來判斷遠方雲底的直線切口是不是場景深度造成的 */
const CLOUD_SCENE_OFF = typeof location !== 'undefined' && /[?&]cloudscene=0(?:&|$)/.test(location.search);
/**
 * 46.89（導演 12-15：30,000 ft 劇烈俯仰時遠處雲邊出現方格；新雲、舊雲都有）：
 *   雲是低解析度算、靠前幾幀補細節（temporal upscale）。快速轉動時畫面邊緣剛轉進來的像素在上一幀是畫面外、沒有歷史，
 *   three-clouds 這時直接拿這個像素所在的低解析度格子的值（texelFetch）→ 整個 4×4 區塊同一個顏色，就是方格。
 *   改成：沒有歷史的像素用相鄰 2×2 個低解析度格子、依每個格子這一幀實際取樣的位置做雙線性內插（平滑升頻）。
 *   只動「沒有歷史」的那些像素的升頻方式；雲的形狀、密度、光照都沒動。網址加 ?cloudedge=0 回到原本的做法（比較用）
 */
export const CLOUD_EDGE_U = { value: typeof location !== 'undefined' && /[?&]cloudedge=0(?:&|$)/.test(location.search) ? 0 : 1 };
/** 47.21【提案】（導演 12-20 螢幕四邊的雲閃動）：畫面最外圈的雲（讀鄰格不出界、靜止時不丟歷史），見 resolve 的修改；?cloudrim=0 回到 47.20 的做法（比較用） */
export const CLOUD_RIM_U = { value: typeof location !== 'undefined' && /[?&]cloudrim=0(?:&|$)/.test(location.search) ? 0 : 1 };
/** 雲型第二版各天氣的高度【提案】：雲底（baseFt）與一般雲頂（topFt）不動，只把最高的雲塔拉高（熱帶積雨雲頂 12～15 km） */
// 導演 12-15 選「加稀疏低積雲層」：晴天、黃昏 3,000 ft（914 m）、多雲 2,500 ft（762 m）起；雨天雲底本來就低（2,700 ft），不另外降
// 導演 12-15 補充「雲塔還不夠誇張」：雲塔再拉高
// 第四輪：晴天雲量 0.30 → 0.36；第五輪（導演：要很多大塊的）→ 0.40；晴天、黃昏關掉高積雲層（導演：高空雲有明顯馬賽克、低解析度感）【提案】
// 47.12（導演 12-18 06:16「拉到20000ft」）：陰雨主雲海雲頂 11,000 → 20,000 ft；47.15（導演 12-18 10:46「雲頂薄雲，改到 25000ft」）→ 25,000 ft
const VOL_V2: Record<string, Partial<VolWeather>> = {
  clear:  { towerFt: 42000, lowFt: 3000, coverage: 0.4, alto: 0 },
  cloudy: { towerFt: 32000, lowFt: 2500 },
  dusk:   { towerFt: 42000, lowFt: 3000, alto: 0 },
  storm:  { towerFt: 45000 },
};
/** 雲層（主雲層）的最低高度（公尺）：雲型 v2 可往下到 lowFt */
// 第十二輪（v2r11 圖：由下往上看，大塊雲的雲底仍是一刀切齊的水平線）：真正切平的是「雲層的下邊界」本身。
//   大塊雲的雲底往下垂到雲層最底下時，第六輪加寬的雲底漸變有一半在雲層下邊界之外，光線步進只算到下邊界 → 雲在那個高度被一刀切掉。
//   v2 的雲層下邊界改成在最低雲底（lowFt）再往下 1,500 m（最低 150 m），讓雲底漸變整段都在雲層裡
const CLOUD_BASE_ROOM_V2 = 1500;
function cloudLowerEdge(w: VolWeather) {
  const lowest = Math.min(w.baseFt, CLOUD_V2 && w.lowFt ? w.lowFt : w.baseFt) * FT;
  return CLOUD_V2 ? Math.max(150, lowest - CLOUD_BASE_ROOM_V2) : lowest - CLOUD_BASE_ROOM;
}
/** 看得到雲的最低高度（特效被雲遮的估算、雲中霧用；不含第十二輪多留的 1,500 m 空間） */
function cloudFxLowerEdge(w: VolWeather) { return Math.min(w.baseFt, CLOUD_V2 && w.lowFt ? w.lowFt : w.baseFt) * FT - CLOUD_BASE_ROOM; }
/** 雲型第二版：高積雲層厚度（公尺）與卷雲濃度倍率【提案】 */
// 12-16 導演：「45000ft 高度那片雲造型太差勁」＝晴天卷雲層（towerFt＋900 m ≈ 45,000 ft）。第一輪濃度 ×3 讓這片薄層變成看得見的平板 → 改回 ×1，等 cloudlab 圖再決定怎麼改造型
// 第四輪（cloudlab 圖）：從低空往上看，高積雲層是幾大片糊糊的污漬 → 改回 600 m 厚、濃度 ×0.5；
//   45,000 ft 平視時鏡頭正好在卷雲層裡（42,000 ft 雲塔＋900 m ≈ 45,000 ft），這片 400 m 的薄層側看成一條硬亮線 → 卷雲移到雲塔頂上 2,500 m（約 50,000 ft／15.3 km）
const ALTO_H_V2 = 1000,      // 導演 12-17：高積雲層 600 → 1000 m
  ALTO_K_V2 = 0.5, CIRRUS_K_V2 = 1, CIRRUS_ABOVE_V2 = 2500;
/** 第四輪：主雲層細節侵蝕強度 1 → 0.7（cloudlab 圖上雲塔表面是一顆顆棉花球的顆粒格紋）【提案】 */
const DETAIL_V2 = 0.5;      // 第五輪（導演：太破碎、邊緣一塊一塊棉花）0.7 → 0.5，而且「底部絲狀」的範圍從每朵雲下 20～40% 擴大到下 45～85%（邊緣絲絮狀、只有頂端是花椰菜）
/** 第五輪（導演：雲不要這麼散、這麼小塊，應該是很多大塊的）：天氣圖重複 100 → 70（每朵雲約大 1.4 倍）、雲形雜訊 3e-4 → 2e-4（大塊起伏）、亂流位移 350 → 600 m（絲絮邊）【提案】 */
const LW_REPEAT_V2 = 70, SHAPE_REPEAT_V2 = 2e-4, TURB_V2 = 600;
/** 雲型 v2：主雲層的垂直外形【提案】：0.72 → 0.55（最厚處從每朵雲高度的 38% 降到 28%：雲底較平、身體寬、往上收成圓頂，像參考圖的大積雲） */
const SHAPE_BIAS_V2 = 0.55;
/** takram 細節侵蝕用的高度比例（被改成每朵雲自己的高度比例） */
const DETAIL_HF = 'remapClamped(weather.heightFraction, vec4(0.2), vec4(0.4))';
/** 某種天氣的實際參數：預設值＋面板的調整 */
export function volWeatherOf(id: string): VolWeather {
  const base = VOL_WEATHER[id] || VOL_WEATHER.clear;
  return { ...base, ...(CLOUD_V2 ? VOL_V2[id] || {} : {}), ...(VOL_TUNE[id] || {}) } as VolWeather;
}
/** 兩組天氣參數之間的漸變（換天氣、晴天換樣貌共用）。第十九輪：補上 lowFt（原本換天氣過程中掉了，雲型 v2 的低空雲與雲底預留會不見）與晴天樣貌的欄位 */
export function lerpWeather(a: VolWeather, b: VolWeather, mix: number): VolWeather {
  const lerp = (x: number, y: number) => x + (y - x) * mix;
  return {
    baseFt: lerp(a.baseFt, b.baseFt), topFt: lerp(a.topFt, b.topFt), towerFt: lerp(a.towerFt, b.towerFt),
    cirrus: lerp(a.cirrus ?? 1, b.cirrus ?? 1), alto: lerp(a.alto ?? 1, b.alto ?? 1),
    coverage: lerp(a.coverage, b.coverage), density: lerp(a.density, b.density), haze: lerp(a.haze, b.haze),
    aerial: lerp(a.aerial, b.aerial), skyLight: lerp(a.skyLight, b.skyLight),
    cloudSun: lerp(a.cloudSun ?? 1, b.cloudSun ?? 1), skyGrey: lerp(a.skyGrey ?? 0, b.skyGrey ?? 0), exp: lerp(a.exp ?? 1, b.exp ?? 1),
    groundBounce: lerp(a.groundBounce ?? 0.45, b.groundBounce ?? 0.45), powderScale: lerp(a.powderScale ?? 0.8, b.powderScale ?? 0.8),
    powderExponent: lerp(a.powderExponent ?? 150, b.powderExponent ?? 150), scattering: lerp(a.scattering ?? 1, b.scattering ?? 1), absorption: lerp(a.absorption ?? 0, b.absorption ?? 0),
    towerForm: a.towerForm.map((x, i) => lerp(x, b.towerForm[i])) as VolWeather['towerForm'],
    ...(a.lowFt !== undefined || b.lowFt !== undefined ? { lowFt: lerp(a.lowFt ?? a.baseFt, b.lowFt ?? b.baseFt) } : {}),
    limbSky: lerp(a.limbSky ?? 0, b.limbSky ?? 0), chordAtm: lerp(a.chordAtm ?? 0, b.chordAtm ?? 0), flatSS: lerp(a.flatSS ?? 0, b.flatSS ?? 0), cloudBend: lerp(a.cloudBend ?? 0, b.cloudBend ?? 0), apPair: lerp(a.apPair ?? 0, b.apPair ?? 0), edgeFade: (mix < 0.5 ? a : b).edgeFade, gapSky: lerp(a.gapSky ?? 0, b.gapSky ?? 0), airFade: lerp(a.airFade ?? 0, b.airFade ?? 0),
    tower: lerp(a.tower ?? 1, b.tower ?? 1), b3: lerp(a.b3 ?? 1, b.b3 ?? 1), sunK: lerp(a.sunK ?? 1, b.sunK ?? 1), cirrusExp: lerp(a.cirrusExp ?? 2.2, b.cirrusExp ?? 2.2), alt: lerp(a.alt ?? 1, b.alt ?? 1),
  };
}
/** 某個參數在某種天氣的「程式預設值」（面板的重設用） */
export function volTuneBase(id: string, k: VolTuneKey): number {
  const v = (VOL_WEATHER[id] || VOL_WEATHER.clear) as any;
  return typeof v[k] === 'number' ? v[k] : VOL_TUNE_DEFAULT[k];
}
// 47.22（導演 12-21：第三關多雲 14:30 雲裡的水平線，「去修好」）：晴天、多雲、黃昏也開 apPair（雲的大氣透視起點終點同一條查表射線，原本只有陰雨天開）
// 第 43.27 版：使用者在「雲的光線」面板調好的數值寫進預設（晴天、黃昏濃度 0.1；多雲 0.2；陰雨濃度 0.43、散射 0.2、天空光 1.12；黃昏曝光 0.75）
export const VOL_WEATHER: Record<string, VolWeather> = {
  clear:  { baseFt: 9000, topFt: 16000, towerFt: 30000, coverage: 0.3,  density: 0.1, haze: 0.4,  aerial: 0.28, skyLight: 0.46, towerForm: [0.65, 0.80, 0.02, 0.48], apPair: 1 },
  cloudy: { alto: 0.7, baseFt: 5000, topFt: 13000, towerFt: 22000, coverage: 0.52, density: 0.2,  haze: 0.6,  aerial: 0.42, skyLight: 0.75, cloudSun: 0.72, skyGrey: 0.5, towerForm: [0.94, 1.02, 0.16, 0.76], apPair: 1 },
  dusk:   { baseFt: 9000, topFt: 16000, towerFt: 30000, coverage: 0.33, density: 0.1, haze: 0.55, aerial: 0.32, skyLight: 0.46, exp: 0.75, towerForm: [0.78, 0.91, 0.08, 0.63], apPair: 1 },
  storm:  { alto: 0, cirrus: 0.5, baseFt: 2700, topFt: 25000, towerFt: 31000, coverage: 0.78, density: 0.43, haze: 0.7,  aerial: 0.6,  skyLight: 1.12, cloudSun: 0.5, skyGrey: 0.8, exp: 0.7, scattering: 0.2, towerForm: [1.22, 1.16, 1.0, 1.0], apPair: 1, cloudBend: 1, airFade: 1 },
};

/**
 * 雲在垂直方向的外形（Takram 的 shapeAlteringBias）。雲的厚度在「高度比例 = 0.5^(1/這個值)」的地方最大：
 *   0.35（原本的值）→ 最厚的地方在雲層底部往上 14%，底部幾乎是一刀切平的；
 *   0.72 → 最厚的地方在 38%，底部和頂部一樣是圓弧，薄的雲浮在中間、厚的雲才往下垂，雲底高高低低。
 */
const CLOUD_SHAPE_BIAS = 0.72;

/** 遊戲世界 → ECEF：+X 東、+Y 上、+Z 南（右手座標；遊戲的北方是 −Z） */
export function makeGameWorldToECEF(latDeg = 0, lonDeg = 0): THREE.Matrix4 {
  const lat = latDeg * Math.PI / 180, lon = lonDeg * Math.PI / 180;
  const origin = new Geodetic(lon, lat, 0).toECEF();
  const east = new THREE.Vector3(-Math.sin(lon), Math.cos(lon), 0);
  const north = new THREE.Vector3(-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat));
  const up = new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
  return new THREE.Matrix4().makeBasis(east, up, north.negate()).setPosition(origin as unknown as THREE.Vector3);
}

/**
 * 曝光 + 色調對應（Khronos PBR Neutral）：0.8 以下的亮度幾乎原樣保留，只壓縮更亮的部分（太陽、被照亮的雲頂），
 * 所以場景原本的顏色不會被改掉。曝光值自己乘，不依賴繪製器的設定。
 */
class ExposeToneEffect extends Effect {
  constructor(exposure: number) {
    super('ExposeToneEffect', `uniform float exposure;
      vec3 neutralTone(vec3 color) {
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
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) { outputColor = vec4(neutralTone(max(inputColor.rgb, 0.0) * exposure), inputColor.a); }`,
      { uniforms: new Map([['exposure', new THREE.Uniform(exposure)]]) });
  }
}

/** 12-17：雲／雲影著色器裡指定取樣器的 texture(name, …) 改成 textureLod(name, …, lod)（見呼叫處說明） */
export const LOD0_SAMPLERS = ['stbnTexture', 'shapeTexture', 'shapeDetailTexture', 'shadowBuffer', 'transmittance_texture', 'scattering_texture', 'single_mie_scattering_texture', 'higher_order_scattering_texture', 'irradiance_texture'];
export function lodifyTextures(src0: string, lod0: string[], extra: Record<string, string> = { turbulenceTexture: 'mipLevel' }) {
  const src = src0.replace(/\btexture\(/g, '\u0001');
  let out = '', count = 0;
  for (let i = 0; i < src.length; i++) {
    if (src[i] !== '\u0001') { out += src[i]; continue; }
    const nm = /^\s*(\w+)\s*,/.exec(src.slice(i + 1, i + 80));
    const lod = nm ? (lod0.includes(nm[1]) ? '0.0' : extra[nm[1]] || '') : '';
    if (!lod) { out += 'texture('; continue; }
    let d = 1, j = i + 1;      // 找對應的右括號（巢狀的 texture( 也算一層）
    for (; j < src.length && d > 0; j++) { if (src[j] === '(' || src[j] === '\u0001') d++; else if (src[j] === ')') d--; }
    out += 'textureLod(' + lodifyTextures(src.slice(i + 1, j - 1).split('\u0001').join('texture('), lod0, extra).src + ', ' + lod + ')'; count++; i = j - 1;
  }
  return { src: out, count };
}

/** 12-17：大氣函式把查表當參數傳（sampler 參數）。ANGLE 的 D3D 轉譯會把它變成「取樣器陣列＋索引」，在步進迴圈裡索引不是常數，
 *  D3D 編譯器只好把整個迴圈展開（X3577 警告），雲著色器因此要編一兩分鐘。傳進去的一律就是同名的全域查表，
 *  所以把這些參數拿掉、函式直接讀全域查表，計算結果完全相同。回傳 { src, count }，count＝拿掉的參數加引數個數 */
export function deparamSamplers(src0: string) {
  let s = src0, count = 0;
  const rep = (re: RegExp, to: string) => { count += (s.match(re) || []).length; s = s.replace(re, to); };
  // 只給 higher_order 用的單一查表 GetScattering：參數拿掉，函式內改讀 higher_order_scattering_texture
  const hk = '#ifdef HAS_HIGHER_ORDER_SCATTERING_TEXTURE\nIrradianceSpectrum GetScattering(';
  const hi = s.indexOf(hk);
  if (hi >= 0) {
    const he = s.indexOf('#endif', hi);
    let blk = s.slice(hi, he);
    const b2 = blk.replace(/const ReducedScatteringTexture scattering_texture,\s*/, '').replace(/\btexture\(scattering_texture,|\btextureLod\(scattering_texture,/g, (m) => m.replace('scattering_texture', 'higher_order_scattering_texture'));
    if (b2 !== blk) { count++; s = s.slice(0, hi) + b2 + s.slice(he); }
    rep(/(GetScattering\(\s*atmosphere,\s*)higher_order_scattering_texture,\s*/g, '$1');
  }
  rep(/const ReducedScatteringTexture scattering_texture,\s*const ReducedScatteringTexture single_mie_scattering_texture,\s*/g, '');
  rep(/const TransmittanceTexture transmittance_texture,\s*/g, '');
  rep(/const IrradianceTexture irradiance_texture,\s*/g, '');
  rep(/(?<![(\w])scattering_texture,\s*single_mie_scattering_texture,\s*/g, '');
  rep(/(?<![(\w])(transmittance_texture|irradiance_texture),\s*/g, '');
  return { src: s, count };
}
function tex3d(bin: Uint8Array, w: number, h: number, d: number, linear: boolean) {
  const t = new THREE.Data3DTexture(bin, w, h, d);
  t.format = THREE.RedFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = linear ? THREE.LinearFilter : THREE.NearestFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  return t;
}
function tex2d(url: string): Promise<THREE.Texture> {
  return new Promise((res, rej) => new THREE.TextureLoader().load(url, (t) => {
    t.minFilter = THREE.LinearMipMapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true; res(t);
  }, undefined, rej));
}

/** 特效圖層：一般模式時主鏡頭照常看得到；體積雲模式時不進後製管線，最後才畫 */
export const FX_LAYER = 4;
/** 第 42.16 版：只寫深度、用物件自己材質補畫的暫用圖層（樹、Stingray） */
const DEPTH_OWN_LAYER = 6;

/**
 * 特效的雲遮擋與遠方霧化（第 41.12 版）。
 * 體積雲模式下，半透明特效（煙、火焰、航跡、船的尾浪、拍岸浪花、爆炸…）是在雲畫完之後才疊上去的，
 * 原本完全不管雲：人在雲裡也看得一清二楚。現在每個特效像素：
 *   1. 雲：取雲層在這個像素「從鏡頭到地面／海面」的總雲量，乘上「鏡頭到這個特效」這段路在雲層高度範圍內所佔的比例
 *      （雲只有一層，高度範圍已知），就是擋在特效前面的雲量。海面上的東西（尾浪、浪花）比例就是 1。
 *   2. 遠方：和地形一樣依距離淡進霧色（後製的大氣透視只作用在管線裡的場景，特效在管線外，要自己做）。
 */
const FX_VERT_HEAD = `varying float vCloudR; varying vec3 vFxW; uniform vec2 uCloudBand;
float fxBandOverlap(float a, float b) { float lo = min(a, b), hi = max(a, b); return max(0.0, min(hi, uCloudBand.y) - max(lo, uCloudBand.x)); }
float fxCloudRatio(vec3 c, vec3 p) {
  vec3 d = p - c; float L = length(d); if (L < 1.0) return 0.0;
  vec3 dir = d / L;
  if (abs(dir.y) < 0.01) { bool inside = c.y > uCloudBand.x && c.y < uCloudBand.y; return inside ? clamp(L / 30000.0, 0.0, 1.0) : 0.0; }
  float tEnd = dir.y < 0.0 ? c.y / -dir.y : 140000.0;
  float endY = c.y + dir.y * tEnd;
  float total = fxBandOverlap(c.y, endY);
  return total < 0.5 ? 0.0 : clamp(fxBandOverlap(c.y, p.y) / total, 0.0, 1.0);
}
`;
const FX_VERT_TAIL = `  { vec4 fxW = modelMatrix * vec4(position, 1.0); vFxW = fxW.xyz; vCloudR = fxCloudRatio(cameraPosition, fxW.xyz); }
`;
/** 第 41.57 版：在著色器裡自己排位置的看板（核爆的煙團、火焰）：用 pos（世界座標的 vec3 運算式）當特效的位置，mul 再乘上被雲遮的比例 */
const fxVertTail = (pos?: string, mul?: string) => pos
  ? `  { vec3 fxP = ${pos}; vFxW = fxP; vCloudR = fxCloudRatio(cameraPosition, fxP) * (${mul || '1.0'}); }\n`
  : FX_VERT_TAIL;
const WAKE_DEPTH_LAYER = 7;
/** 第 44.43 版：ANZU 清楚繪製那一次用的圖層（槽位用 8～17） */
const CRISP_LAYER = 30;
const wakeDepth = { value: null as THREE.Texture | null };
const wakeDepthOn = { value: 0 };
const captureWakeDepth = { value: 0 };
const wakeDepthSize = new THREE.Vector2();

const FX_FRAG_HEAD = `varying float vCloudR; varying vec3 vFxW; uniform sampler2D tCloudOv; uniform sampler2D tCloudDV; uniform vec2 uCloudRes; uniform vec2 uFxRayScale; uniform float uCloudDepthReady; uniform float uCloudOn; uniform float uFxOccStable; uniform vec3 uHazeCol; uniform vec2 uHazeRange;
`;
const fxFragTail = (additive: boolean, premul = false, depth = false, raster = false) => `  if (uCloudOn > 0.5) {
    vec2 fxUv = gl_FragCoord.xy / uCloudRes;
    float fxD = ${raster ? 'length(vec3((fxUv * 2.0 - 1.0) * uFxRayScale, 1.0)) / max(gl_FragCoord.w, 1e-8)' : 'distance(cameraPosition, vFxW)'};
    float fxCoverage = clamp(texture2D(tCloudOv, fxUv).a, 0.0, 1.0);
    float fxC = fxCoverage * vCloudR;
    ${depth ? `if (uCloudDepthReady > 0.5 && fxCoverage > 0.0) {
      float fxFront = texture2D(tCloudDV, fxUv).r * 1000.0;
      if (uFxOccStable > 0.5) {      // 46.82：雲的距離圖每幀在 4×4 裡換取樣位置，雲邊上的值每幀跳 → 粒子的雲遮擋跟著閃。改成 5 點（約 ±1.5 格）倒數距離平均
        vec2 fxT = 1.5 / vec2(textureSize(tCloudDV, 0));
        float fxInv = 1.0 / max(fxFront, 1.0);
        fxInv += 1.0 / max(texture2D(tCloudDV, fxUv + vec2(fxT.x, fxT.y)).r * 1000.0, 1.0);
        fxInv += 1.0 / max(texture2D(tCloudDV, fxUv + vec2(-fxT.x, fxT.y)).r * 1000.0, 1.0);
        fxInv += 1.0 / max(texture2D(tCloudDV, fxUv + vec2(fxT.x, -fxT.y)).r * 1000.0, 1.0);
        fxInv += 1.0 / max(texture2D(tCloudDV, fxUv + vec2(-fxT.x, -fxT.y)).r * 1000.0, 1.0);
        fxFront = 5.0 / fxInv;
      }
      if (fxFront > 1.0) fxC = fxCoverage * smoothstep(fxFront * 0.9 - 150.0, fxFront * 1.12 + 250.0, fxD);
    }` : ''}
    float fxH = smoothstep(uHazeRange.x * 0.4, uHazeRange.y, fxD) * 0.92;
    ${premul ? 'gl_FragColor *= 1.0 - fxC; gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeCol * gl_FragColor.a, fxH);'      // 預乘透明（雷射光束，第 41.24 版）：顏色跟著透明度一起被雲遮、被霧化
      : additive ? 'gl_FragColor.rgb *= (1.0 - fxC) * (1.0 - fxH);' : 'gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeCol, fxH); gl_FragColor.a *= 1.0 - fxC;'}
  }
`;
/** 把雲遮擋＋遠方霧化接到一個特效材質上（ShaderMaterial 直接改原始碼；內建材質用 onBeforeCompile） */
function patchFxMaterial(m: any) {
  if (!m || m.userData.fxCloud || m.isRawShaderMaterial) return;
  m.userData.fxCloud = true;
  const add = m.blending === THREE.AdditiveBlending;
  const edit = (vs: string, fs: string) => ({
    vs: FX_VERT_HEAD + (m.userData.fxHead || '') + vs.replace(/}\s*$/, fxVertTail(m.userData.fxPos, m.userData.fxMul) + '}'),
    fs: FX_FRAG_HEAD + (m.userData.wakeDepthSource ? 'uniform float uCaptureWakeDepth;\n' : '') +
      (m.userData.wakeDepthTest ? 'uniform sampler2D tWakeDepth; uniform float uWakeDepthOn;\n' : '') +
      fs.replace(/}\s*$/, fxFragTail(add, !!m.userData.premul, m.userData.fxDepth !== false, !!m.userData.fxRasterDepth) +      // 第 44.16 版（使用者指定：看雲、特效、鏡頭的實際前後關係）：所有特效都用雲的距離圖判斷在雲前還是雲後（原本只有粒子池；其他用高度範圍估算，近處的光暈被遠處的雲吃掉）
        (m.userData.wakeDepthSource ? `
          if (uCaptureWakeDepth > 0.5) {
            if (gl_FragColor.a < 0.004) discard;
            gl_FragColor = vec4(distance(cameraPosition, vFxW) * 0.001, gl_FragColor.a, 0.0, 1.0);
          }` : '') +
        (m.userData.wakeDepthTest ? `
          if (uWakeDepthOn > 0.5) {
            vec2 wake = texture2D(tWakeDepth, gl_FragCoord.xy / uCloudRes).rg;
            float behind = smoothstep(0.0, 4.0, distance(cameraPosition, vFxW) - wake.r * 1000.0);
            float transmission = 1.0 - wake.g * behind;
            ${add ? 'gl_FragColor.rgb' : 'gl_FragColor.a'} *= transmission;
          }` : '') + '}'),
  });
  if (m.isShaderMaterial) {
    const r = edit(m.vertexShader, m.fragmentShader);
    m.vertexShader = r.vs; m.fragmentShader = r.fs;
    Object.assign(m.uniforms, FX_CLOUD);
    if (m.userData.wakeDepthSource) m.uniforms.uCaptureWakeDepth = captureWakeDepth;
    if (m.userData.wakeDepthTest) {
      m.uniforms.tWakeDepth = wakeDepth;
      m.uniforms.uWakeDepthOn = wakeDepthOn;
    }
    m.needsUpdate = true;
  } else {
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (sh: any, rr: any) => {
      if (prev) prev.call(m, sh, rr);
      const r = edit(sh.vertexShader, sh.fragmentShader);
      sh.vertexShader = r.vs; sh.fragmentShader = r.fs;
      Object.assign(sh.uniforms, FX_CLOUD);
    };
    const pk = m.customProgramCacheKey ? m.customProgramCacheKey.bind(m) : () => '';
    m.customProgramCacheKey = () => pk() + '|fxCloud' + (add ? 'A' : 'N') + (m.userData.fxDepth !== false ? 'D' : '') + (m.userData.premul ? 'P' : '');      // 第 42.14 版（審查）：不同的變體不能共用同一個編譯好的著色器
    m.needsUpdate = true;
  }
}

export class VolumetricSky {
  private wakeDepthRT?: THREE.WebGLRenderTarget;
  private wakeClearColor = new THREE.Color();

  private captureWake(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera) {
    const source = scene.userData.stingrayWake as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | undefined;
    const effects = scene.userData.stingrayShockEffects as THREE.Mesh[] | undefined;
    if (!source?.visible || !effects?.some(mesh => mesh.visible)) return;
    r.getDrawingBufferSize(wakeDepthSize);
    const width = Math.max(1, Math.ceil(wakeDepthSize.x / 2));
    const height = Math.max(1, Math.ceil(wakeDepthSize.y / 2));
    const target = this.wakeDepthRT ??= new THREE.WebGLRenderTarget(width, height, {
      type: r.extensions.has("EXT_color_buffer_float") ? THREE.FloatType : THREE.HalfFloatType,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      depthBuffer: true, stencilBuffer: false,
    });
    target.setSize(width, height);
    const previous = r.getRenderTarget();
    const clearAlpha = r.getClearAlpha();
    const layerMask = cam.layers.mask;
    const sourceMask = source.layers.mask;
    r.getClearColor(this.wakeClearColor);
    source.layers.enable(WAKE_DEPTH_LAYER);
    cam.layers.set(WAKE_DEPTH_LAYER);
    source.material.depthWrite = true;
    source.material.blending = THREE.NoBlending;
    captureWakeDepth.value = 1;
    FX_CLOUD.uCloudRes.value.set(width, height);
    try {
      r.setRenderTarget(target);
      r.setClearColor(0, 0);
      r.clear(true, true, false);
      gpuPass(r, "wakeDepth", () => r.render(scene, cam));
      wakeDepth.value = target.texture;
      wakeDepthOn.value = 1;
    } finally {
      captureWakeDepth.value = 0;
      source.material.depthWrite = false;
      source.material.blending = THREE.NormalBlending;
      source.layers.mask = sourceMask;
      cam.layers.mask = layerMask;
      r.setRenderTarget(previous);
      r.setClearColor(this.wakeClearColor, clearAlpha);
      r.getDrawingBufferSize(FX_CLOUD.uCloudRes.value);
    }
  }

  ready = false;
  /** 無法使用的原因（空字串 = 可以用或還在準備） */
  failed = '';
  /** 準備進度說明（載入畫面顯示用） */
  status = '';
  private composer: any = null;
  private clouds: any = null;
  private aerial: any = null;
  private fxaaPass: any = null;
  /** 第 45.27 版：時間性反鋸齒＋RCAS（見 TemporalAA.ts）；aaMode = 'taa' 用它，'fxaa' 用原本的 FXAA */
  taa: TemporalAAPass | null = null;
  aaMode: 'taa' | 'fxaa' = 'taa';
  setAA(mode: 'taa' | 'fxaa', sharpStops?: number) {
    this.aaMode = mode === 'fxaa' ? 'fxaa' : 'taa';
    if (sharpStops !== undefined && this.taa) this.taa.sharpStops = sharpStops;
    if (!this.taa || !this.fxaaPass) return;
    const t = this.aaMode === 'taa';
    if (this.taa.enabled !== t) { this.taa.enabled = t; this.fxaaPass.enabled = !t; this.taa.renderToScreen = t; this.fxaaPass.renderToScreen = !t; this.taa.reset(); }
  }
  private toneFx: ExposeToneEffect | null = null;
  private sceneRadianceScale = new THREE.Uniform(1 / EXPOSURE);
  exposure = EXPOSURE;
  /** 曝光：只影響天空與雲相對於場景的亮度（場景先除以它、最後再乘回來） */
  setExposure(e: number) { this.exposure = e; this.sceneRadianceScale.value = 1 / e; NIGHT_SKY.uNightExposure.value = e; if (this.toneFx) this.toneFx.uniforms.get('exposure')!.value = e; }
  // 第 41.1 版：遊戲世界放在東經 25 度，不放在 0 度。Takram 把地球表面分成六個方塊面來貼雲量圖，換算式在每個面的正中央（經度 0 度就是其中一個）
  // 會遇到「兩個幾乎相等的數相減」，32 位元浮點數的精度不夠，算出來的貼圖座標在東西方向變成一階一階的（中線附近每階寬達兩公里、
  // 離中線 10 公里處約 250 公尺），雲因此被切出南北向的筆直邊緣。離開面的中央，同一個式子的誤差只有不到一公尺。
  private toECEF = makeGameWorldToECEF(0, 25);
  private aerialGain = new THREE.Uniform(0.4);
  /** 第 45.28 版：遠景薄霧的濃度（光學厚度的倍數；依天氣的 haze 調整） */
  private distHazeK = new THREE.Uniform(3.5);
  private distHazeP = new THREE.Uniform(new THREE.Vector3(0.375, 1.9, 0.45));
  /** 鏡頭周圍的雲要不要畫（見 build.mjs 的 cloud-near-fade）：1 = 進雲時畫面不會整片變白 */
  nearFadeCut = new THREE.Uniform(CLOUD_V2 ? 0 : 0.5);      // 導演 12-17：鏡頭附近的雲不要淡出（雲型 v2）；舊雲維持 47.05 的 0.5
  private weather: VolWeather = VOL_WEATHER.clear;
  /** 第 44.90 版：畫面上看得到的雲底（ft）：著色器把雲底往上抬（最多 14% 的雲腹＋底部預留），再加上淡入的厚度——沒有雲腹的地方雲從這個高度才變濃
   *  （陰雨：名目雲底 2,700 ft，實際約 4,700 ft）。墜機動畫從這裡再往上 500 ft 開始，ANZU 才會從雲裡出來 */
  get visibleBaseFt() {
    const w = this.weather, lower = w.baseFt * FT - CLOUD_BASE_ROOM, H = w.towerFt * FT - lower;
    const top = (w.topFt * FT - lower) / H, pad = CLOUD_BASE_ROOM / H;
    return (lower + (0.14 * Math.max(0, top - pad) + pad + pad * 0.56) * H) / FT;
  }
  /** 目前的天氣（轉換中時是要轉成的那個） */
  weatherId = 'clear';
  private weatherFrom = 'clear';
  private weatherMix = 1;
  /** 第 43.26 版：「雲的光線」面板改了參數後立刻重新套用 */
  retune() {
    if (this.weatherMix >= 1) this.setWeather(this.weatherId, this.sun);
    else this.transitionWeather(this.weatherFrom, this.weatherId, this.weatherMix, this.sun);
  }
  private topFrac = { value: 0.3 };
  private cloudSun = { value: 1 };
  private skyGrey = { value: 0 };
  private cloudBasePad = { value: 0 };
  private baseFrac = { value: 0 };
  /** 第十九輪：x＝雲塔多寡、y＝雲底立體起伏倍率（晴天樣貌用） */
  private cloudMood = { value: new THREE.Vector4(1, 1, 1, 0) };
  private cloudTowerForm = { value: new THREE.Vector4() };
  /** 第 41.28 版：雲塔的門檻（天氣圖模糊後的值，越高越少）；除錯時可直接改 */
  towerTh = { value: 0.47 };
  private sun = new THREE.Vector3(0, 1, 0);
  quality: 'low' | 'medium' | 'high' = 'medium';
  /** 第 41.56 版：核爆在雲層炸出的洞（見 NukeFX）：x、z（遊戲座標）、洞的半徑 R、被擠壓的雲環外緣 R2 */
  private nkA = { value: new THREE.Vector4(0, 0, 0, 0) };
  /** x = 強度（0 = 沒有洞）、y = 雲環的濃度增加量 */
  private nkB = { value: new THREE.Vector4(0, 0, 0, 0) };
  /** 0～1：雲的形狀正在快速改變（核爆的洞正在擴大）：時間累積少保留歷史，邊緣不拖影 */
  fastChange = 0;
  private nkA2 = { value: new THREE.Vector4(0, 0, 0, 0) };
  private nkB2 = { value: new THREE.Vector4(0, 0, 0, 0) };
  /** 第 41.80 版：除錯模式（設定頁切換，手機上找「中距離少一塊雲」的原因） */
  dbg = { value: 0 };
  /** 第 41.76 版：h2 = 第二顆核彈的洞（同時有兩顆時） */
  setNukeHole(h: { x: number; z: number; R: number; R2: number; s: number; boost: number } | null, h2: { x: number; z: number; R: number; R2: number; s: number; boost: number } | null = null) {
    if (!h) this.nkB.value.set(0, 0, 0, 0); else { this.nkA.value.set(h.x, h.z, h.R, h.R2); this.nkB.value.set(h.s, h.boost, 0, 0); }
    if (!h2) this.nkB2.value.set(0, 0, 0, 0); else { this.nkA2.value.set(h2.x, h2.z, h2.R, h2.R2); this.nkB2.value.set(h2.s, h2.boost, 0, 0); }
  }

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) { this.applyMistOv(); }
  /** 第 44.15 版：機身雲霧的參數不需要體積雲（一般立體雲的穿雲雲霧也用同一套），開網頁就套用 */
  private applyMistOv() { for (const [k, v] of Object.entries(this.perfOv)) if (k.startsWith('mist.') || k === 'sea.gain') this.applyOvKey(k, v); }

  /** 這台裝置能不能跑：需要浮點繪製目標；沒有顯示卡（軟體繪製）時不啟用，光線步進會慢到無法遊玩 */
  static supported(renderer: THREE.WebGLRenderer, force = false) {
    try {
      if (!force) {
        const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
        const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
        if (/swiftshader|llvmpipe|software|basic render/i.test(name)) return false;
      }
    } catch { /* 查不到就照常判斷 */ }
    try { return renderer.capabilities.isWebGL2 && (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float')); } catch { return false; }
  }

  async init(force = false) {
    try {
      if (!VolumetricSky.supported(this.renderer, force)) { this.failed = '這台裝置不支援體積雲（沒有顯示卡加速或不支援浮點繪製目標）'; return; }
      const r = this.renderer, cam = this.camera;
      this.status = '體積雲：計算大氣';
      const clouds: any = new CloudsEffect(cam);
      const aerial: any = new AerialPerspectiveEffect(cam);
      try { clouds.scatterAnisotropy1 = 0.84; clouds.scatterAnisotropy2 = -0.25; clouds.scatterAnisotropyMix = 0.58; } catch { /* 第 45.20 版：加強順光散射（太陽附近的雲邊銀亮、透光） */ }
      clouds.worldToECEFMatrix.copy(this.toECEF); aerial.worldToECEFMatrix.copy(this.toECEF);
      try { clouds.cloudsPass.currentMaterial.uniforms.nearFadeCut = this.nearFadeCut; } catch { /* 找不到材質：維持預設（濃度減半） */ }
      // 大氣散射的查表貼圖：開機時在顯示卡上算一次（不必另外附帶 25 MB 的資料檔）
      const gen = new PrecomputedTexturesGenerator(r);
      const textures = await prepareAtmosphere(r, () => gen.update());
      Object.assign(aerial, textures); Object.assign(clouds, textures);
      this.status = '體積雲：載入雲的形狀';
      clouds.shapeTexture = tex3d(shapeBin, 128, 128, 128, true);
      clouds.shapeDetailTexture = tex3d(shapeDetailBin, 32, 32, 32, true);
      clouds.stbnTexture = tex3d(stbnBin, 128, 128, 64, false);
      clouds.localWeatherTexture = await tex2d(localWeatherPng);
      clouds.turbulenceTexture = await tex2d(turbulencePng);
      // 天空、太陽、大氣透視由 Takram 負責；機體與地形的光照仍用遊戲原本的光源
      aerial.sky = true; aerial.sun = true; aerial.moon = false;
      try { aerial.sunAngularRadius = 0.004675 * 3; } catch { /* 這個版本不能調 */ }      // 第 40.7 版：太陽的圓盤放大三倍（實際大小在畫面上只有幾個像素）
      aerial.sunLight = false; aerial.skyLight = false;
      aerial.transmittance = true; aerial.inscatter = true;
      // 大氣透視的強度可調：物理正確的量會把十幾公里外的島整個染成藍灰色的剪影，空戰需要看得見地形
      try {
        const fs: string = aerial.getFragmentShader();
        const a = 'radiance = radiance * transmittance;', b = 'radiance = radiance + inscatter;';
        if (fs.includes(a) && fs.includes(b)) {
          // 第 41.84 版：雲影的陰影圖改存公里，大氣這邊讀的地方也要乘回 1000
          const sr = 'distanceToTop - shadow.r)', fs2 = fs.includes(sr) ? fs.split(sr).join('distanceToTop - shadow.r * 1000.0)') : fs;
          aerial.setFragmentShader('uniform float aerialGain;\nuniform float distHazeK;\nuniform vec3 distHazeP;\n' + fs2.replace(a, 'radiance = radiance * mix(vec3(1.0), transmittance, aerialGain);').replace(b, 'radiance = radiance + inscatter * aerialGain;' + DIST_HAZE_GLSL));
          aerial.uniforms.set('aerialGain', this.aerialGain);
          aerial.uniforms.set('distHazeK', this.distHazeK);
          aerial.uniforms.set('distHazeP', this.distHazeP);
          const skyFragment: string = aerial.getFragmentShader();
          const skyEnd = '    outputColor.a = 1.0;';
          if (skyFragment.includes(skyEnd)) {
            aerial.setFragmentShader(NIGHT_SKY_GLSL + BLAST_LIGHT_GLSL + HORIZON_GLSL + skyFragment
              .replace('vec4 overlay = texture(overlayBuffer, uv);', `vec4 overlay = texture(overlayBuffer, uv);
  overlay.rgb += vec3(0.012, 0.021, 0.034) * overlay.a * uNightAmount / uNightExposure;`)
              .replace(skyEnd, `
    vec3 worldRay = normalize(transpose(mat3(worldToECEFMatrix)) * rayDirection);
    vec3 gameEye = inverseViewMatrix[3].xyz;
    float dip = 0.0;      // 12-17 平面世界：地平線就在水平方向
    if (uNightAmount > 0.001) {
      outputColor.rgb = mix(outputColor.rgb, renderNightSky(worldRay, fragmentAngle) / uNightExposure, uNightAmount);
    }
    float veil = horizonBlend(worldRay.y + dip, gameEye.y, uNightAmount);
    outputColor.rgb = mix(outputColor.rgb, horizonColor(uNightAmount) / uNightExposure, veil);
    outputColor.rgb += blastSky(gameEye, worldRay) / uNightExposure;
${skyEnd}`)
              .replace('outputColor = vec4(radiance, inputColor.a);', `
  vec3 gameEye = inverseViewMatrix[3].xyz;
  float altitude = max(0.0, gameEye.y);
  float tangent = 0.0;      // 12-17 平面世界：沒有球面的地平線距離（核爆照亮天空的淡入距離改用固定值）
  vec3 gameRay = normalize(worldPosition - gameEye);
  float farDistance = length(viewPosition);
  float distanceFade = smoothstep(max(7500.0, tangent * 0.36), max(18000.0, tangent * 0.86), farDistance);
  float horizonDistance = smoothstep(max(1800.0, tangent * 0.20), max(4300.0, tangent * 0.68), farDistance);
  float horizon = horizonBlend(gameRay.y, altitude, uNightAmount) * horizonDistance;
  radiance = mix(radiance, horizonColor(uNightAmount) / uNightExposure, horizon);
  radiance += blastSky(gameEye, gameRay) * distanceFade * 0.32 / uNightExposure;
  outputColor = vec4(radiance, inputColor.a);`));
            for (const [name, uniform] of Object.entries({ ...NIGHT_SKY, ...BLAST_LIGHT })) aerial.uniforms.set(name, uniform);
          }
        }
      } catch { /* 改不了就維持原本的量 */ }
      // 導演 12-17 18:13「把所有球面的設計都給我拿掉」：天空、遠處霧化改成平面大氣（render/flatWorld.ts）
      try { aerial.correctGeometricError = false; } catch { /* 這個版本沒有 */ }
      try { aerial.setFragmentShader(flattenAerialShader(aerial.getFragmentShader())); } catch (e) { console.error('平面世界：天空／大氣透視改不了', e); }
      try { aerial.uniforms.set('uAzLimb', LIMB_ATM.uAzLimb); } catch { /* 47.17 */ }
      try { aerial.uniforms.set('uAzFlatSS', FLATSS_ATM.uAzFlatSS); } catch { /* 47.17 */ }
      try { aerial.uniforms.set('uApGround', AP_GROUND.uApGround); } catch { /* 12-20 */ }
      try { aerial.uniforms.set('uFarSeaHz', FX_CLOUD.uHazeCol); } catch { /* 沒有遠方海面就不用 */ }      // 遠方海面的霧色（和遊戲海面同一個，依天氣）
      // 雲的畫面先算到緩衝區，交給大氣效果合成（雲和大氣透視才會有正確的前後關係）
      const noApShadow = /[?&]apshadow=0(?:&|$)/.test(location.search);      // 診斷 ?apshadow=0：場景上不畫雲的影子（查第二關島嶼牆面、海面長條影子用）
      const sync = () => { aerial.overlay = clouds.atmosphereOverlay; aerial.shadow = noApShadow ? null : clouds.atmosphereShadow; aerial.shadowLength = clouds.atmosphereShadowLength;
        if (/[?&]trace=1/.test(location.search)) console.info('[trace] aerial sync overlay', !!aerial.overlay, 'shadow', !!aerial.shadow, 'shadowLength', !!aerial.shadowLength, 'defines', JSON.stringify(aerial.defines ? [...aerial.defines.keys()] : null)); };
      clouds.events.addEventListener('change', sync); sync();
      // 風：雲很慢地移動
      clouds.localWeatherVelocity.set(0.00002, 0);
      this.patchCloudShaders(clouds);

      const composer = new EffectComposer(r, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
      type TimedPass = Parameters<EffectComposer['addPass']>[0];
      const timePass = (name: string, pass?: TimedPass) => {
        if (!pass) return;
        const render = pass.render.bind(pass);
        pass.render = (...args: Parameters<typeof render>) => gpuPass(this.renderer, name, () => render(...args));
      };
      const addTimedPass = (name: string, pass: TimedPass) => {
        timePass(name, pass);
        composer.addPass(pass);
      };
      const cloudPasses = clouds as unknown as {
        cloudsPass?: { currentPass?: TimedPass; resolvePass?: TimedPass };
        shadowPass?: { currentPass?: TimedPass; resolvePass?: TimedPass };
      };
      timePass('cloudRaymarch', cloudPasses.cloudsPass?.currentPass);
      timePass('cloudTemporalResolve', cloudPasses.cloudsPass?.resolvePass);
      timePass('cloudShadowRaymarch', cloudPasses.shadowPass?.currentPass);
      timePass('cloudShadowResolve', cloudPasses.shadowPass?.resolvePass);
      const rp = new RenderPass(this.scene, cam);
      const taa = this.taa = new TemporalAAPass(cam as THREE.PerspectiveCamera);
      {      // 第 45.27 版：時間性反鋸齒：不透明場景畫的時候投影偏移次像素，畫完順便畫會動的物體的移動量
        const rr = rp.render.bind(rp);
        rp.render = (...a: Parameters<typeof rr>) => {
          const on = taa.enabled;
          if (on) taa.jitterOn(); else LOD_T.value = 0;
          try { rr(...a); if (on) gpuPass(this.renderer, 'taaMotion', () => taa.captureMotion(this.renderer, this.scene)); }
          finally { if (on) taa.jitterOff(); }
        };
      }
      addTimedPass('opaqueScene', rp);
      // Scale only the scene radiance inside the aerial pass. Its read buffer
      // remains the scene's color + depth; its write buffer is the other target.
      const aerialSource = aerial.getFragmentShader();
      const aerialInput = 'void mainImage(const vec4 inputColor, const vec2 uv, out vec4 outputColor) {';
      if (!aerialSource.includes(aerialInput)) throw new Error('Aerial perspective input shader changed');
      aerial.setFragmentShader('uniform float sceneRadianceScale;\n' + aerialSource.replace(aerialInput,
        'void mainImage(const vec4 sceneColor, const vec2 uv, out vec4 outputColor) {\n  vec4 inputColor = vec4(sceneColor.rgb * sceneRadianceScale, sceneColor.a);'));
      aerial.uniforms.set('sceneRadianceScale', this.sceneRadianceScale);
      this.toneFx = new ExposeToneEffect(this.exposure);
      // 第 43.29 版（效能，結果不變）：色調對應併進大氣合成的同一個全畫面處理（原本自己一個，多讀寫一次整張半浮點數畫面）
      addTimedPass('atmosphereComposite', new EffectPass(cam, clouds, aerial, this.toneFx));
      this.fxaaPass = new EffectPass(cam, new FXAAEffect());
      addTimedPass('fxaa', this.fxaaPass);
      addTimedPass('taa', taa);
      taa.cloudMaskFn = () => { const ov = clouds.atmosphereOverlay; return ov && ov.map ? ov.map : null; };      // 46.82：aaSplit（雲上不做 TAA）
      taa.enabled = false; this.fxaaPass.renderToScreen = true; taa.renderToScreen = false;
      { const m = this.aaMode; this.aaMode = 'fxaa'; this.setAA(m); }
      this.composer = composer; this.clouds = clouds; this.aerial = aerial;
      this.applyQuality(); this.applyWeather();
      const s = r.getSize(new THREE.Vector2());
      composer.setSize(s.x, s.y, false);
      this.ready = true; this.status = '';
    } catch (e: any) {
      this.failed = '體積雲初始化失敗：' + (e && e.message ? e.message : e);
      this.ready = false;
    }
  }

  /**
   * 「每幀完整計算」（第 40.3 版加的選項）在第 40.7 版停用，一律使用時間重建。
   * 原因：那個模式下雲的邊界會變成一格一格的方塊，排成水平與垂直的直線。光線步進在遠處每一幀的結果本來就很零碎
   * （同一個像素這一幀打到雲、下一幀沒打到），要靠好幾幀累積才會變成平滑的雲；而不做時間重建時，
   * Takram 的累積程式會把前幾幀的結果裁到「這一幀鄰近像素的範圍」裡，等於幾乎不累積，零碎的結果就原樣留在畫面上。
   */
  stable = false;
  /** 時間重建的累積比例（每次這個像素重算時，新樣本佔多少）：鏡頭靜止時累積更多 */
  private upAlpha = { value: 0.3 };
  /** 46.82：雲的時間重建已接上依深度挑格子（見 patchCloudShaders） */
  private nkResolve = false;
  /**
   * 第 44.13 版（使用者指定：雲的效能面板可以調時間重建）：原本寫死在每幀計算裡的數值。
   *   upStill／upMove：這一幀有重算的像素，新樣本佔多少（鏡頭靜止／移動）；upFast：急速移動時往這個值靠
   *   taBase／taFast：沒重算的像素，新畫面佔多少（慢／最快）；gBase／gFast：舊畫面偏差容許度（慢／最快）
   *   fastM：鏡頭每幀移動幾公尺算「最快」
   */
  /** 第 44.15 版：機身雲霧的量測：平滑速度（每秒）、是否改用重建後的雲來量 */
  /**
   * 第 44.20 版（使用者指定的做法）：機身雲霧不再從畫面上零星的雲取樣決定，而是：
   *   ① 直接算「飛機所在位置」雲的濃度（用雲本身的密度函式，在鏡頭位置附近取 7 點平均）→ 決定雲霧貼圖多不透明；
   *   ② 往太陽方向走 6 步累積雲的厚度 → 越深的雲裡越暗（不是一片白霧）；
   *   ③ 兩者都做時間平滑（rate），所以不會一閃一閃；
   *   ④ 機身上畫的是一張假的流動雲絲貼圖（跟著鏡頭、往後流），只由上面兩個數值決定透明度與亮度。
   *   probe = 1 用新做法；0 = 回到舊的（畫面取樣）。densK：濃度 → 不透明度的倍率；dark／darkK：深處變暗的程度與速度
   */
  static readonly MIST_DEFAULT = { rate: 5, resolved: 1, probe: 1, screenCol: 1, densK: 60, dark: 0, darkK: 0.06 };      // 第 44.22 版：dark 0.75 → 0（雲霧的顏色直接用周圍雲的顏色，深處本來就比較暗；再壓暗反而比周圍黑、融不進去）
  mist = { ...VolumetricSky.MIST_DEFAULT };
  private probeReading = false; private probeBuf = new Uint16Array(8);
  static readonly RT_DEFAULT = { upStill: 0.12, upMove: 0.3, upFast: 0.7, taBase: 0.04, taFast: 0.16, gBase: 5, gFast: 2.5, fastM: 6 };
  rt = { ...VolumetricSky.RT_DEFAULT };
  private lastCam = new THREE.Matrix4();
  /**
   * 第 41.14 版：Takram 雲的兩個著色器修改。
   * 1. 閃爍與雲內持續擾動的根本原因：時間重建模式下，每個像素每 16 幀重算一次，重算時「完全用這一幀的單一樣本取代」，
   *    完全不累積（temporalAlpha 只有不重建的模式才用）。單一樣本是帶抖動雜訊的光線步進，所以每個像素每 16 幀就跳一次——
   *    鏡頭不動也一直閃，在雲裡面看起來就是不停擾動。改成重算時和歷史混合（鏡頭靜止時新樣本只佔 12%，移動時 30%）。
   * 2. 雲層太平：原本雲在雲層裡的高度輪廓（底部到頂部的半圓）每一朵都一樣，所以所有雲頂一樣高、雲底一樣平。
   *    改成依當地的天氣強度決定這朵雲長多高：強的地方長到雲層頂（積雲塔），弱的地方只有雲層三成高；雲底也跟著上下錯開。
   */
  private patchCloudShaders(clouds: any) {
    const primary = clouds.cloudsPass.currentMaterial;
    const lightSample = 'radiance *= media.scattering;';
    const source = patchPrimaryCloudMarch(primary.fragmentShader);
    if (!source.includes(lightSample)) throw new Error('Cloud scattering shader has changed');
    primary.fragmentShader = 'precision highp float;\n' + BLAST_LIGHT_GLSL + `uniform vec4 uSeaPL[${SEA_PL_N}]; uniform vec3 uSeaPLc[${SEA_PL_N}]; uniform float uCloudPLGain; uniform vec3 uMoonCol; uniform vec3 uMoonDirE;\n` + source.replace(lightSample, `
      if (uBlastEnergy.x + uBlastEnergy.y > 0.001) {
        vec3 toBlast = uBlastPosition - ecefToWorld(position);
        float d2 = dot(toBlast, toBlast);
        vec3 blastDir = transpose(mat3(ecefToWorldMatrix)) * toBlast * inversesqrt(max(1.0, d2));
        float blastMarchDistance = 0.0;
        float blastDepth = marchOpticalDepth(position, blastDir, min(maxIterationCountToSun, 3), mipLevel, jitter, blastMarchDistance);
        float phase = dot(blastDir, rayDirection);
        float direct = (0.21 + 0.54 * approximateMultipleScattering(blastDepth * 1.65, phase)) * exp(-0.53 * blastDepth);
        radiance += blastRadiance() * blastFalloff(d2) * (0.009 + direct * 0.44);
      }
      if (uMoonCol.b > 0.0001) {      // 第 45.20 版：月光
        float moonMarch = 0.0;
        float moonDepth = marchOpticalDepth(position, uMoonDirE, min(maxIterationCountToSun, 3), mipLevel, jitter, moonMarch);
        float moonPhase = dot(uMoonDirE, rayDirection);
        float moonDirect = (0.21 + 0.54 * approximateMultipleScattering(moonDepth * 1.65, moonPhase)) * exp(-0.53 * moonDepth);
        // 遠處（12 km 以外，第 45.23 版從 20 km 拉近）的雲月光漸弱：遠方的雲經過長距離大氣會被染成橘褐色，夜裡看起來不自然；遠雲維持暗色剪影
        radiance += uMoonCol * (0.05 + moonDirect) * exp(-max(0.0, rayNearFar.x + rayDistance - 12000.0) / 15000.0);
      }
      if (uCloudPLGain > 0.0) {      // 第 45.20 版：爆炸、飛彈尾焰、特殊兵裝的點光源照亮附近的雲（不算陰影：只算距離衰減的散射光）
        vec3 cwp = ecefToWorld(position);
        for (int i = 0; i < ${SEA_PL_N}; i++) {
          if (dot(uSeaPLc[i], uSeaPLc[i]) <= 0.0) continue;
          vec3 cL = uSeaPL[i].xyz - cwp; float cd2 = max(dot(cL, cL), 900.0);
          float cR = max(1200.0, uSeaPL[i].w * 1.5); float cw = clamp(1.0 - cd2 / (cR * cR), 0.0, 1.0);
          radiance += min(uSeaPLc[i] * vec3(1.0, 0.8, 0.6) * (cw * cw / cd2) * uCloudPLGain, vec3(8.0));      // 上限：避免半精度緩衝溢位（溢位會讓雲的歷史緩衝變成 NaN、整片變黑）
        }
      }
      radiance *= media.scattering;`);
    Object.assign(primary.uniforms, BLAST_LIGHT); primary.uniforms.uSeaPL = SEA_PL.uSeaPL; primary.uniforms.uSeaPLc = SEA_PL.uSeaPLc; primary.uniforms.uCloudPLGain = CLOUD_PL_GAIN; primary.uniforms.uMoonCol = MOON_CLOUD.uMoonCol; primary.uniforms.uMoonDirE = MOON_CLOUD.uMoonDirE;
    primary.needsUpdate = true;
    // 46.82（導演回報：倒塌的 101 在體積雲前面，邊緣是一格格的方塊、雲的顏色吃進大樓）：
    //   雲是在 1/4 × resolutionScale 的低解析度算的（每幀每個低解析度格子只在 4×4 裡的一個位置取樣，見 three-clouds 的 resolve），
    //   時間重建時整個 4×4 區塊都拿同一個低解析度格子的值；格子的光線若剛好穿過大樓邊緣打到後面的雲，大樓邊上那幾個像素就被蓋上後方的雲。
    //   改成依深度挑格子：這個像素的場景距離（全解析度深度）和格子的雲前緣距離對不上（格子看到比這個像素的表面更遠的東西，
    //   或格子打到更近的物體、沒有雲），就在 3×3 鄰格裡挑距離最接近的（nearest-depth upsampling）；
    //   物體在雲前面的邊緣也不沿用歷史（移動中的物體不被上一幀的雲蓋住）。雲本身的形狀、密度、光照完全沒動
    try {
      const rm = clouds.cloudsPass.resolveMaterial, pu = primary.uniforms;
      const c0 = 'vec4 currentColor = texelFetch(colorBuffer, lowResCoord, 0);', s0 = 'texelFetch(shadowLengthBuffer, lowResCoord, 0)';
      if (rm.fragmentShader.includes(c0) && rm.fragmentShader.includes('vec4 getClosestFragment(const ivec2 coord) {') && pu.depthBuffer && pu.cameraNear && pu.cameraFar) {
        rm.fragmentShader = rm.fragmentShader.replace('uniform float varianceGamma;', `uniform float varianceGamma;
uniform sampler2D depthBuffer; uniform float cameraNear; uniform float cameraFar; uniform float uNkUp; uniform float uNkHist; uniform float uNkBil; uniform vec2 uNkProj;
float gNkCap = 1e4;`).replace('vec4 getClosestFragment(const ivec2 coord) {', `float nkSceneKm() {
  float d = texture(depthBuffer, vUv).r;
  if (d >= 1.0 - 1e-7) return cameraFar * 0.001;
  return cameraNear * cameraFar / (cameraFar - (cameraFar - cameraNear) * d) * 0.001;
}
// 回傳要用的低解析度格子；sw = 有換格子；front = 這個像素是「雲前面的物體」的邊緣（鄰格看到比這個表面遠得多的東西）
ivec2 nkPick(const ivec2 own, out bool sw, out bool front) {
  sw = false; front = false;
  if (uNkUp < 0.5 && uNkHist < 0.5) return own;
  float sk = nkSceneKm();
  bool sceneHit = sk < cameraFar * 0.000999;
  ivec2 hi = textureSize(depthVelocityBuffer, 0) - 1;
  float r0 = texelFetch(depthVelocityBuffer, own, 0).r;
  float a0 = texelFetch(colorBuffer, own, 0).a;
  // 只處理有場景表面的像素（天空的像素不動：雲對天空的邊緣維持原樣）
  bool bad = sceneHit && (r0 > sk * 1.2 + 0.03 || (r0 < sk * 0.8 - 0.03 && a0 < 0.01));
  float ls = log2(max(sk, 1e-4));
  float best = abs(log2(max(r0, 1e-4)) - ls) - 0.05;
  ivec2 sel = own;
  for (int i = 0; i < 9; ++i) {
    ivec2 c = clamp(own + neighborOffsets[i], ivec2(0), hi);
    float r = texelFetch(depthVelocityBuffer, c, 0).r;
    if (sceneHit && r > sk * 1.2 + 0.03) front = true;
    float e = abs(log2(max(r, 1e-4)) - ls);
    if (e < best) { best = e; sel = c; }
  }
  if (!(bad && uNkUp > 0.5)) return own;
  sw = sel != own;
  return sel;
}
// 46.85（導演：背景有雲時山的輪廓才有馬賽克）：場景表面旁邊有「打到表面後方的雲」的低解析度格子時，
//   不再把單一格子放大成 4×4 方塊，改成依深度的雙邊加權：3×3 格子裡只採用「沒有雲」或「雲的前緣在這個表面之前」的格子，
//   用離這個像素的距離加權平均（逐像素，不是整塊同值）；並記下這些有效格子裡雲的最大不透明度，最後的結果（含歷史）不得超過它
//   → 表面後方的雲永遠不會蓋到表面上，靜止的山邊保有時間累積（不閃、不成方塊）。距離一律換成沿視線的距離比（格子存的是沿視線距離）
bool nkBil(const ivec2 coord, const ivec2 own, out vec4 col, out float cap) {
  col = vec4(0.0); cap = 1e4;
  float sk = nkSceneKm();
  if (sk >= cameraFar * 0.000999) return false;      // 天空的像素：照原本
  vec2 ndc = vUv * 2.0 - 1.0;
  float rayK = length(vec3(ndc.x / uNkProj.x, ndc.y / uNkProj.y, 1.0));
  float skR = sk * rayK;
  vec2 p = (vec2(coord) + 0.5) * 0.25 - 0.5;      // 這個像素在低解析度格子座標裡的位置
  ivec2 hi = textureSize(depthVelocityBuffer, 0) - 1;
  float wSum = 0.0, aMax = 0.0; bool edge = false;
  for (int i = 0; i < 9; ++i) {
    ivec2 c = clamp(own + neighborOffsets[i], ivec2(0), hi);
    vec4 cc = texelFetch(colorBuffer, c, 0);
    float r = texelFetch(depthVelocityBuffer, c, 0).r;
    bool cloud = cc.a > 0.002;
    float rR = cloud ? r : r * rayK;
    if (cloud && rR > skR * 1.02 + 0.01) { edge = true; continue; }      // 雲在這個表面的後方：不能用
    vec2 d = abs(vec2(c) - p);
    float w = max(0.0, 1.0 - d.x / 1.5) * max(0.0, 1.0 - d.y / 1.5);
    col += cc * w; wSum += w;
    if (w > 0.0) aMax = max(aMax, cc.a);
  }
  if (!edge) return false;
  col = wSum > 1e-4 ? col / wSum : vec4(0.0);
  cap = aMax + 0.02;
  return true;
}
vec4 getClosestFragment(const ivec2 coord) {`).replace(c0, `bool nkSw, nkFront; ivec2 nkSel = nkPick(lowResCoord, nkSw, nkFront);
  vec4 currentColor = texelFetch(colorBuffer, nkSel, 0);
  bool nkRej = uNkHist > 0.5 && uNkBil < 0.5 && (nkSw || nkFront);
  if (uNkBil > 0.5) { vec4 nkB; float nkC; if (nkBil(coord, lowResCoord, nkB, nkC)) { currentColor = nkB; gNkCap = nkC; } }`).replace(s0, 'texelFetch(shadowLengthBuffer, nkSel, 0)');
        rm.uniforms.depthBuffer = pu.depthBuffer; rm.uniforms.cameraNear = pu.cameraNear; rm.uniforms.cameraFar = pu.cameraFar;
        rm.uniforms.uNkUp = NK_UP; rm.uniforms.uNkHist = NK_HIST; rm.uniforms.uNkBil = NK_BIL; rm.uniforms.uNkProj = NK_PROJ; rm.needsUpdate = true;
        // 最後的結果（含歷史）不得比有效格子的雲更不透明（premultiplied：顏色跟著透明度一起縮）
        const m0 = '  temporalUpscale(coord, lowResCoord, currentFrame, outputColor, outputShadowLength);';
        if (rm.fragmentShader.includes(m0)) rm.fragmentShader = rm.fragmentShader.replace(m0, m0 + '\n  if (outputColor.a > gNkCap) outputColor *= gNkCap / max(outputColor.a, 1e-4);');
        else console.warn('雲的雙邊重建：找不到 temporalUpscale 呼叫');
        this.nkResolve = true;
      } else console.warn('雲的依深度重建：找不到目標程式碼');
    } catch (e) { console.warn('雲的依深度重建失敗', e); }
    try {
      const rm = clouds.cloudsPass.resolveMaterial;
      const a = `  if (currentFrame) {
    // Use the texel just rendered without any accumulation.
    outputColor = currentColor;`;
      if (rm.fragmentShader.includes(a)) {
        rm.fragmentShader = rm.fragmentShader.replace('uniform float varianceGamma;', 'uniform float varianceGamma;\nuniform float upAlpha;').replace(a, `  if (currentFrame) {
    vec2 pv = vUv - getClosestFragment(lowResCoord).gb;
    if (pv.x >= 0.0 && pv.x <= 1.0 && pv.y >= 0.0 && pv.y <= 1.0) {
      vec4 hc = varianceClipping(colorBuffer, vUv, currentColor, texture(colorHistoryBuffer, pv), varianceGamma);
      outputColor = nkSafe(mix(hc, currentColor, upAlpha));
    } else outputColor = currentColor;`);
        // 12-17：D3D 編譯器會把 isnan() 當成「不可能是 NaN」直接拿掉（X3577 警告），擋不住；改用位元判斷（指數全 1＝NaN 或無限大）
        // 第 41.60 版：歷史畫面裡一旦出現無效的數值（NaN／無限大，例如畫面大小切換的那一幀），會一直留在累積裡，整片天空與雲變黑。
        //   讀歷史時先檢查，無效的當作沒有歷史
        rm.fragmentShader = rm.fragmentShader.replace('uniform float upAlpha;', 'uniform float upAlpha;\nvec4 nkSafe(vec4 v) { return any(greaterThanEqual(floatBitsToUint(v) & uvec4(0x7fffffffu), uvec4(0x7f800000u))) ? vec4(0.0) : v; }')
          .replace(/texture\(colorHistoryBuffer, (\w+)\)/g, 'nkSafe(texture(colorHistoryBuffer, $1))');
        rm.uniforms.upAlpha = this.upAlpha; rm.needsUpdate = true;
        if (this.nkResolve) rm.fragmentShader = rm.fragmentShader.replace('  if (currentFrame) {', `  if (nkRej) {      // 46.82：雲前面的物體邊緣：不用歷史（歷史裡可能是上一幀在這裡的雲）
    outputColor = nkSafe(currentColor);
    #ifdef SHADOW_LENGTH
    outputShadowLength = currentShadowLength.r;
    #endif
    return;
  }
  if (currentFrame) {`);
      } else console.warn('雲的時間累積修改：找不到目標程式碼');
    } catch (e) { console.warn('雲的時間累積修改失敗', e); }
    // 47.21：移動量算準之後，近處薄雲的光線步進雜點就不再被錯誤的位移順便抹掉（實測顆粒 0.7% → 3.5%），雲會看起來一粒一粒。
    //   改成明確的柔化：讀歷史時取四個對稱的小偏移平均，偏移量照原本誤差的大小（和雲前緣距離成反比、有上限），
    //   跟這個像素不在同一個表面（天空／海／山）的不取 → 外觀維持原本的柔和，雲不會被拖過地平線
    try {
      const rm = clouds.cloudsPass.resolveMaterial, hk = 'vec4 getClosestFragment(const ivec2 coord) {';
      if (this.nkResolve && rm.fragmentShader.includes(hk) && /nkSafe\(texture\(colorHistoryBuffer, (\w+)\)\)/.test(rm.fragmentShader)) {
        rm.fragmentShader = rm.fragmentShader.replace(/nkSafe\(texture\(colorHistoryBuffer, (\w+)\)\)/g, 'azHist($1)')
          .replace('void temporalUpscale(', `vec4 azHist(const vec2 uv) {
  vec4 c = nkSafe(textureLod(colorHistoryBuffer, uv, 0.0));
  float r = uAzVelV * min(uAzSoft.y, uAzSoft.x / max(getClosestFragment(ivec2(vUv * vec2(textureSize(depthVelocityBuffer, 0)))).r, 1e-3));
  vec2 t = 1.0 / vec2(textureSize(colorHistoryBuffer, 0));
  // 四個斜對角：深度（看向該鄰點的表面）與歷史一次取齊，全部明確指定 mip，不用迴圈與分支（D3D 編譯器會把迴圈裡的 texture() 整個展開，冷編很慢）
  vec4 d = vec4(textureLod(depthBuffer, vUv + vec2(-t.x, -t.y), 0.0).r, textureLod(depthBuffer, vUv + vec2(-t.x, t.y), 0.0).r, textureLod(depthBuffer, vUv + vec2(t.x, -t.y), 0.0).r, textureLod(depthBuffer, vUv + t, 0.0).r);
  float own = textureLod(depthBuffer, vUv, 0.0).r;
  // 同一個表面：距離比在 1.5 倍以內（透視深度 1−d 與距離成反比；天空 1−d＝0，只和天空算同一個）
  vec4 a = max(1.0 - d, 1e-7); float b = max(1.0 - own, 1e-7);
  vec4 w = step(0.66, min(a / b, b / a)) * step(0.01, r);
  vec2 px = r * t;
  vec4 sum = c + w.x * nkSafe(textureLod(colorHistoryBuffer, uv + vec2(-px.x, -px.y), 0.0)) + w.y * nkSafe(textureLod(colorHistoryBuffer, uv + vec2(-px.x, px.y), 0.0))
    + w.z * nkSafe(textureLod(colorHistoryBuffer, uv + vec2(px.x, -px.y), 0.0)) + w.w * nkSafe(textureLod(colorHistoryBuffer, uv + px, 0.0));
  return sum / (1.0 + w.x + w.y + w.z + w.w);
}
void temporalUpscale(`).replace('uniform float varianceGamma;', 'uniform float varianceGamma;\nuniform float uAzVelV;\nuniform vec2 uAzSoft;');
        rm.uniforms.uAzVelV = CLOUD_VEL_U; rm.uniforms.uAzSoft = CLOUD_SOFT_U; rm.needsUpdate = true;
      } else console.warn('雲的歷史柔化：找不到目標程式碼');
    } catch (e) { console.warn('雲的歷史柔化失敗', e); }
    // 46.89：沒有歷史的像素（畫面邊緣剛轉進來）不再露出 4×4 方格，見 CLOUD_EDGE_U
    try {
      const rm = clouds.cloudsPass.resolveMaterial;
      const rj = `  if (prevUv.x < 0.0 || prevUv.x > 1.0 || prevUv.y < 0.0 || prevUv.y > 1.0) {
    outputColor = currentColor;`;
      const at = rm.fragmentShader.indexOf(rj), tu = rm.fragmentShader.indexOf('void temporalUpscale(');
      if (at > tu && tu >= 0 && rm.fragmentShader.includes('uniform vec2 jitterOffset;')) {
        // 格子 c 這一幀的取樣點（全解析度像素座標）= c × 4 + 2 + jitterOffset；依這個位置對相鄰 2×2 格子做雙線性內插
        // 雙邊重建（nkBil）已經處理過的像素（山、建築邊上有表面後方的雲）照它的結果，不再內插，避免後方的雲蓋到表面上
        const capOk = this.nkResolve ? 'gNkCap > 1e3' : 'true';
        rm.fragmentShader = rm.fragmentShader
          // 47.21【提案】：three-clouds 找最近深度時用 texelFetchOffset 讀 3×3 鄰格，在低解析度畫面最外圈會讀到畫面外（WebGL 未定義，D3D 讀到 0）
          //   → 深度 0 被當成最近、移動量變 0 → 最外圈的雲轉動時不跟著鏡頭對回上一幀，一格格亂跳。改成夾在畫面內（?cloudrim=0 回到原本，比較用）
          //   （迴圈在 three-clouds 裡已經展開成 neighborOffsets[0]～[8]）
          .replace(/texelFetchOffset\(depthVelocityBuffer, coord, 0, neighborOffsets\[(\d)\]\)/g, '(uNkRim > 0.5 ? texelFetch(depthVelocityBuffer, clamp(coord + neighborOffsets[$1], ivec2(0), textureSize(depthVelocityBuffer, 0) - 1), 0) : texelFetchOffset(depthVelocityBuffer, coord, 0, neighborOffsets[$1]))')
          .replace('uniform vec2 jitterOffset;', `uniform vec2 jitterOffset;
uniform float uNkEdge;
uniform float uNkRim;
vec4 nkSmoothLow(const ivec2 coord) {
  vec2 q = (vec2(coord) + 0.5 - 2.0 - jitterOffset) * 0.25;
  ivec2 c0 = ivec2(floor(q)); vec2 f = q - floor(q);
  ivec2 hi = textureSize(colorBuffer, 0) - 1;
  vec4 a = texelFetch(colorBuffer, clamp(c0, ivec2(0), hi), 0);
  vec4 b = texelFetch(colorBuffer, clamp(c0 + ivec2(1,0), ivec2(0), hi), 0);      // 注意：後面擋 NaN 的取代用「, 0)」找結尾，這裡不能寫「ivec2(1, 0)」
  vec4 c = texelFetch(colorBuffer, clamp(c0 + ivec2(0,1), ivec2(0), hi), 0);
  vec4 d = texelFetch(colorBuffer, clamp(c0 + ivec2(1,1), ivec2(0), hi), 0);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}`)
          // 歷史位置剛好落在上一幀畫面最邊上 4 個像素內的，也當作沒有歷史（那幾行在上一幀本身就是剛轉進來、還沒累積的，讀過來會拉成直條紋）
          // 47.21【提案】（導演 12-20「雲出現在螢幕邊緣的時候會閃動」）：原本這 4 個像素的邊界不管有沒有在動都成立 → 畫面最外圈 4 個像素（×1/resolutionScale）
          //   的雲永遠沒有歷史、每幀只用這一幀的一個取樣，四個邊一直閃。改成只在畫面真的在動時才留邊界，寬度＝這一幀的移動量（最多 4 像素）；靜止時邊緣照常累積
          .replace(rj, `  vec2 nkM = uNkEdge > 0.5 ? texelSize * (uNkRim > 0.5 ? min(4.0, length(velocity / texelSize)) : 4.0) : vec2(0.0);
  if (prevUv.x < nkM.x || prevUv.x > 1.0 - nkM.x || prevUv.y < nkM.y || prevUv.y > 1.0 - nkM.y) {
    outputColor = (uNkEdge > 0.5 && ${capOk}) ? nkSmoothLow(coord) : currentColor; gNkDbg = (uNkEdge > 0.5 && ${capOk}) ? 1.0 : 2.0;`)
          // 46.90（導演：剛轉進畫面的雲仍有方格）：歷史的修剪範圍原本以「單一低解析度格子」為中心（整個 4×4 同值），
          //   快速轉動時歷史常被修剪到範圍邊上 → 一格一格的方塊。修剪範圍的中心改用同樣的雙線性內插值（逐像素平滑）；
          //   表面後方有雲的像素（雙邊重建處理過的）照舊用原本的格子，避免後方的雲滲到山或建築上
          .replace(/varianceClipping\(colorBuffer, vUv, currentColor,/g, 'varianceClipping(colorBuffer, vUv, nkClipC(coord, currentColor),')
          // 快速轉動時（每幀移動超過 8 個像素）歷史還沒累積好的雲會一顆顆的：依移動速度混入雙線性內插值（最多 60%），靜止時完全不影響
          .replace('  outputColor = clippedColor;', `  outputColor = clippedColor;
  if (uNkEdge > 0.5 && ${capOk}) outputColor = mix(outputColor, nkSmoothLow(coord), 0.6 * smoothstep(8.0, 48.0, length(velocity / texelSize)));`)
          .replace('void temporalUpscale(', `vec4 nkClipC(const ivec2 coord, const vec4 c) { return (uNkEdge > 0.5 && ${capOk}) ? nkSmoothLow(coord) : c; }
void temporalUpscale(`);
        // 除錯（?clouddbg=1，只在本機測試用）：把每個像素走的路徑上色：綠＝沒歷史、平滑升頻；紅＝沒歷史、單格放大；藍＝歷史被大幅修剪（接近單格值）
        if (/[?&]clouddbg=1(?:&|$)/.test(location.search)) {
          const oc = '  outputColor = clippedColor;';
          rm.fragmentShader = rm.fragmentShader.replace('uniform float uNkEdge;', 'uniform float uNkEdge;\nfloat gNkDbg = 0.0;')
            .replace(oc, '  outputColor = clippedColor; if (length(clippedColor - historyColor) > 0.2 * length(historyColor) + 1e-3) gNkDbg = 3.0;');
          const m0 = '  temporalUpscale(coord, lowResCoord, currentFrame, outputColor, outputShadowLength);';
          rm.fragmentShader = rm.fragmentShader.replace(m0, m0 + '\n  if (gNkDbg > 0.5) outputColor = vec4(gNkDbg < 1.5 ? vec3(0.0, 1.0, 0.0) : gNkDbg < 2.5 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0), 1.0);');
          console.log('[clouddbg]', rm.fragmentShader.includes(oc), rm.fragmentShader.includes('gNkDbg > 0.5'));
        } else rm.fragmentShader = rm.fragmentShader.replace('uniform float uNkEdge;', 'uniform float uNkEdge;\nfloat gNkDbg = 0.0;');
        rm.uniforms.uNkEdge = CLOUD_EDGE_U; rm.uniforms.uNkRim = CLOUD_RIM_U; rm.needsUpdate = true;
      } else console.warn('雲的邊緣平滑升頻：找不到目標程式碼');
    } catch (e) { console.warn('雲的邊緣平滑升頻失敗', e); }
    // 第 41.73 版：雲影（分三段距離的陰影圖，各自做時間累積）也擋掉 NaN／無限大。
    //   原本雲影的累積沒有檢查：只要一幀出現 NaN（例如核爆雲洞在手機上算出 atan(0,0)），那一段距離的陰影圖就永遠是 NaN，
    //   這段距離裡所有的雲都算不出來 → 畫面上一整圈沒有雲（近的、遠的都有，中間一道空白）
    try {
      const sm = clouds.shadowPass && clouds.shadowPass.resolveMaterial;
      const c1 = 'vec4 current = texelFetch(inputBuffer, coord, 0);';
      const c2 = 'vec4 history = texture(historyBuffer, vec3(prevUv, float(cascadeIndex)));';
      if (sm && sm.fragmentShader.includes(c1) && sm.fragmentShader.includes(c2)) {
        sm.fragmentShader = sm.fragmentShader
          .replace('void cascade(', 'vec4 nkSafeS(vec4 v) { return any(greaterThanEqual(floatBitsToUint(v) & uvec4(0x7fffffffu), uvec4(0x7f800000u))) ? vec4(0.0) : v; }\nvoid cascade(')
          .replace(c1, 'vec4 current = nkSafeS(texelFetch(inputBuffer, coord, 0));')
          .replace(c2, 'vec4 history = nkSafeS(texture(historyBuffer, vec3(prevUv, float(cascadeIndex))));')
          .replace('outputColor = mix(clippedHistory, current, temporalAlpha);', 'outputColor = nkSafeS(mix(clippedHistory, current, temporalAlpha));');
        sm.needsUpdate = true;
      } else console.warn('雲影的 NaN 防護：找不到目標程式碼');
      // 雲本身這一幀算到的值也擋掉（原本只擋歷史）
      const rm = clouds.cloudsPass.resolveMaterial;
      if (/nkSafe\(texture(Lod)?\(colorHistoryBuffer/.test(rm.fragmentShader)) {
        rm.fragmentShader = rm.fragmentShader.replace(/texture\(colorBuffer, ([\w.]+)\)/g, 'nkSafe(texture(colorBuffer, $1))').replace(/texelFetch\(colorBuffer, ([^;]+?), 0\)/g, 'nkSafe(texelFetch(colorBuffer, $1, 0))');
        rm.needsUpdate = true;
      }
    } catch (e) { console.warn('雲影的 NaN 防護失敗', e); }
    const h = 'vec4 heightScale = shapeAlteringFunction(weather.heightFraction, shapeAlteringBiases);';
    // 第 41.26 版：雲山。雲層的範圍往上延伸到 towerFt；一般的雲頂只到其中的 uTopFrac（原本的 topFt），
    //   另外用同一張天氣圖換一個大小與位置再取一次（幾公里到十幾公里一座），值高而且本來就有雲的地方往上隆起成山，
    //   山與山之間是低矮的雲原。晴天飛在雲層之上，也看得到比島上的山還高、還陡的雲峰
    const h2 = `
  // 第 41.27 版：雲山改用四層不同大小、不同角度、不同顏色通道的天氣圖疊出來（彼此的週期不成整數倍，幾百公里內不會重複）：
  //   山群（約 62 公里一個週期、r）＋中型山頭（約 42 公里、g）＋細碎的峰（約 25 公里、a），各自旋轉不同角度，再乘上約 110 公里一個週期的
  //   「這一帶有沒有雲山」（b；戰場約 100 公里見方，週期要比戰場小，才會有的地方有山、有的地方沒有）——有些地方是一整片山脈、有些地方只有低矮的雲原；每座山的高度也各自不同
  // 第 41.28 版：雲山像尖刺 → 原因是隆起的高度跟著天氣圖的細節（一兩公里大小）變化，六七公里高的雲柱只有一兩公里寬。
  //   改成：隆起高度只用模糊過的天氣圖（多降 3 階 mip，細節約 8 倍寬）與較低的頻率，拿掉最細碎的那一層；
  //   底下要有「一大片本來就有雲」（同樣模糊過的覆蓋率）才會隆起；高度再用平滑的圓頂曲線，
  //   於是是底部寬、頂部圓的積雲塔，不是一根根針。每一帶的山的大小、高度、疏密也用兩張不同週期的圖各自變化
  vec2 tw0 = uv * localWeatherRepeat;
  float tml = 4.0;      // 固定用第 4 階 mip（細節約 16 倍寬）；不能隨距離加 mipLevel，否則遠處模糊過頭、雲塔全部消失
  float twA = textureLod(localWeatherTexture, mat2(0.809, -0.588, 0.588, 0.809) * tw0 * 0.5 + localWeatherOffset * 0.5 + vec2(0.37, 0.61), tml).r;
  float twB = textureLod(localWeatherTexture, mat2(0.276, 0.961, -0.961, 0.276) * tw0 * 0.8 + localWeatherOffset * 0.8 + vec2(0.13, 0.29), tml).g;
  float twR = textureLod(localWeatherTexture, mat2(0.951, 0.309, -0.309, 0.951) * tw0 * 0.61 + localWeatherOffset * 0.61 + vec2(0.52, 0.18), 2.0).b;
  float twH = textureLod(localWeatherTexture, mat2(0.5, -0.866, 0.866, 0.5) * tw0 * 0.39 + localWeatherOffset * 0.39 + vec2(0.24, 0.83), 2.0).a;
  vec4 lwBlur = textureLod(localWeatherTexture, tw0 + localWeatherOffset, tml);
  // 第 41.28 版（參考實景照片）：高聳的雲山是「零星、獨立的一座」積雨雲塔，四周是低矮的積雲；不是一群尖峰擠在一起。
  //   只有模糊過的天氣圖裡少數高峰（門檻很高）才長成雲塔：側面陡、頂部寬而圓（像一根粗柱子／花椰菜），
  //   高度每座不同；雲塔周圍一圈只是稍微隆起的積雲丘。區域圖（twR）讓有些地方整片都沒有雲塔
  float twN = twA * 0.6 + twB * 0.4;
  // A stable, unwrapped seed gives each region a different updraft instead of repeating one silhouette.
  vec2 grid = mat2(0.83, -0.56, 0.56, 0.83) * (tw0 * 6.3) + localWeatherOffset * 1.5
    + vec2(twA - twH, twR - twB) * 0.24;
  vec2 id = floor(grid);
  vec2 p = fract(grid) - 0.5;
  vec3 seed = fract(vec3(id.xyx) * vec3(0.1031, 0.1030, 0.0973));
  seed += dot(seed, seed.yzx + 33.33);
  vec3 kind = fract((seed.xxy + seed.yxx) * seed.zyx);
  vec2 axis = normalize(kind.xy - 0.5 + vec2(0.0001, 0.0));
  vec2 crossAxis = vec2(-axis.y, axis.x);
  vec2 center = (kind.yz - 0.5) * 0.24;
  vec3 maskSeed = fract(vec3(id.yxx + vec3(53.0, 19.0, 71.0)) * vec3(0.11369, 0.13787, 0.09987));
  maskSeed += dot(maskSeed, maskSeed.yzx + 19.19);
  float keepTower = step(0.8, fract((maskSeed.x + maskSeed.y) * maskSeed.z));
  // 雲型 v2（導演 12-15：參考 GTA6，雲的高低延展要大、型態要多）【提案】：
  //   原本每格只有「兩種」：80% 只有雲原、20% 長成同一種高塔 → 天上的雲幾乎都在同一個高度。
  //   改成每格各抽一個「雲屬」，高度連續分布（多數小、少數大）：淡積雲（不隆起）→ 中度積雲 → 濃積雲 → 積雨雲（最高、可能有砧狀頂）。
  //   uCloudV2 = 0 時完全是舊的樣子（?cloudv2=0 可比較）
#if AZR_V2
  float genus = fract((maskSeed.y + maskSeed.z) * 1.37 + maskSeed.x * 0.61);
  float gH = clamp((genus - 0.25) / 0.75, 0.0, 1.0);
#endif
  keepTower = V2SEL(keepTower, smoothstep(0.22, 0.28, genus));
  // 第五輪（導演 12-16 看 cloudlab：中間那根孤立雲塔很差；右邊那團有陰影、大塊起伏的大雲「不錯、做得很棒」，以它為方向）：
  //   雲塔只從大雲（發展程度高的地方）裡長出來，不再在空曠處單獨立一根
  // 第九輪（v2r8 圖和 v2r7 幾乎沒差）：用實際的天氣圖（Takram local_weather.png）算過：模糊到第 5 階後 r 的中位數 0.28、九成位 0.39、最大 0.54，
  //   twN×0.6＋twH×0.4 中位數 0.30、九成位 0.44；舊門檻（0.28～0.72、0.3～0.66）幾乎碰不到 → 「大塊雲」只佔全天 0.06%，等於沒有。
  //   門檻改照實際分布：大塊雲約佔 13%、有發展的約佔 26%【提案】
#if AZR_V2
  float devE = smoothstep(0.24, 0.38, textureLod(localWeatherTexture, tw0 + localWeatherOffset, 5.0).r) * smoothstep(0.22, 0.40, twN * 0.6 + twH * 0.4);
#endif
  // 第七輪（導演 12-16：「你少了大塊雲塔……不是要你直接拿掉」）：第五輪的門檻太嚴，雲塔幾乎消失 → 放寬，只排除完全空曠處
  keepTower *= V2SEL(1.0, smoothstep(0.06, 0.25, devE));
  vec2 cellCenter = transpose(mat2(0.83, -0.56, 0.56, 0.83)) *
    (id + 0.5 + center - localWeatherOffset * 1.5) / (6.3 * (0.83 * 0.83 + 0.56 * 0.56));
  float parentDeck = textureLod(localWeatherTexture, cellCenter + localWeatherOffset, 5.0).r;
  float towerParent = smoothstep(mix(0.29, 0.19, coverage), mix(0.46, 0.32, coverage), parentDeck);
  float activation = smoothstep(0.66 - uCloudTowerForm.x * 0.26, 0.78 - uCloudTowerForm.x * 0.26, kind.z)
    * mix(0.72, 1.0, smoothstep(uTowerTh - 0.19, uTowerTh, twN));
  float summit = mix(0.56, 1.0, kind.x) * mix(0.87, 1.0, twH);
  summit = V2SEL(summit, mix(0.1, 1.0, pow(gH, 1.6)) * mix(0.9, 1.0, twH));
  // 雲型 v2 第四輪（12-16 cloudlab 圖：雲塔是一根浮在半空、底部切平的方柱）：雲塔從這朵雲的雲底附近就開始長（原本從一般雲頂的 76% 才開始）
  float liftStart = V2SEL(uTopFrac * 0.76, uBaseFrac + (uTopFrac - uBaseFrac) * 0.3);
  float lift = clamp((weather.heightFraction.x - liftStart) / max(0.06, 1.0 - liftStart), 0.0, 1.0);
  float climb = clamp(lift / max(summit, 0.1), 0.0, 1.0);

  // Separate seeds for tower width, wind shear, and lobe layout keep a cluster from reading as a repeated stamp.
  vec3 s2 = fract((seed.zyx + vec3(0.21, 0.61, 0.38)) * vec3(0.1099, 0.1147, 0.1027));
  s2 += dot(s2, s2.zxy + 29.73);
  vec3 lobes = fract((s2.yxz + s2.zzy) * s2.yzx);
  vec4 swell = textureLod(localWeatherTexture, tw0 * 2.2 + localWeatherOffset * 0.8
    + vec2(0.18, -0.27) * weather.heightFraction.x + vec2(0.29, 0.41), 0.9);
  float shoulder = mix(0.48, 0.91, lobes.z);
  float foot = 1.0 - smoothstep(0.04, mix(0.31, 0.61, lobes.y), climb);
  float crown = 1.0 - smoothstep(0.02, mix(0.16, 0.39, lobes.x), abs(climb - shoulder));
  float radius = mix(0.074, 0.173, kind.y) + foot * mix(0.056, 0.14, lobes.x)
    + crown * mix(0.016, 0.085, lobes.y);
  radius *= uCloudTowerForm.y * mix(0.84, 1.15, swell.g);
  radius *= V2SEL(1.0, mix(0.9, 1.45, gH));      // 越高的雲塔底越寬，不會變成細針（41.28 的教訓）
  radius *= V2SEL(1.0, mix(1.4, 0.7, smoothstep(0.0, 1.0, climb)));      // 第四輪：下寬上窄的錐形（積雲塔），不是上下一樣粗的柱子
  vec2 shear = axis * climb * climb * mix(-0.075, 0.14, lobes.z)
    + crossAxis * climb * (1.0 - climb * 0.4) * (lobes.x - 0.5) * 0.19;
  vec2 rel = p - center - shear;
  vec2 shape = vec2(dot(rel, axis), dot(rel, crossAxis));
  float anvilSel = V2SEL(smoothstep(0.78, 0.98, lobes.z), max(smoothstep(0.78, 0.98, lobes.z), smoothstep(0.84, 0.97, gH)));
  float anvilAmt = V2SEL(uCloudTowerForm.z, max(uCloudTowerForm.z, smoothstep(0.84, 0.97, gH) * 0.75));      // 晴天最高的少數積雨雲也有砧狀頂
  float anvil = anvilSel * smoothstep(0.58, 0.82, climb)
    * (1.0 - smoothstep(0.88, 1.09, climb)) * anvilAmt;
  shape.x /= 1.0 + 0.78 * anvil;
  shape.y /= mix(0.74, 1.22, lobes.x);
  float erosion = (swell.r - 0.49) * 0.073 + (twR - 0.5) * 0.042;
  float profile = 1.0 - smoothstep(radius * 0.37, radius, length(shape) + erosion);
  vec2 budA = vec2((lobes.y - 0.5) * 0.31, mix(0.062, 0.15, lobes.z));
  vec2 budB = vec2(mix(0.07, 0.175, lobes.x), (lobes.z - 0.5) * 0.24);
  float sideA = 1.0 - smoothstep(radius * 0.15, radius * 0.78, length(shape + budA) - erosion);
  float sideB = 1.0 - smoothstep(radius * 0.13, radius * 0.62, length(shape - budB) + erosion * 0.6);
  float bud = max(
    sideA * (1.0 - smoothstep(0.36, mix(0.59, 0.91, lobes.z), climb)) * smoothstep(0.2, 0.58, lobes.y),
    sideB * (1.0 - smoothstep(0.25, mix(0.58, 0.88, lobes.x), climb)) * smoothstep(0.3, 0.68, kind.x));
  // 第 45.25 版試過把格子邊界改成圓的（導演：先做看看）：雲的外觀幾乎沒有差別，海面雲影的直角也還在（直角不是這裡造成的），已改回方形
  float border = 1.0 - smoothstep(0.38, 0.499, max(abs(p.x), abs(p.y)));
  float cellK = max(profile, bud * 0.83) * activation * border;
  float towerCell = cellK * keepTower * towerParent;
  // 第十輪【提案】雲塔重做（導演 12-16：「雲塔的造型真的好醜」；雲塔＝所有較大塊、較立體、高、覆蓋廣的體積雲，不要都是一根往上長）。
  //   舊做法醜的根本原因：雲塔是「一個 2D 圓形剖面 × 高度」擠出來的旋轉體 → 側面是光滑直立的牆、像柱子或圓錐；
  //   頂部被一個高度面切掉；而且整座只有 2～6 km 寬卻 10 km 高，比例像一根管子；還被方形格子的邊界切直。
  //   真實的濃積雲／積雨雲：底寬好幾公里，由許多大小不一、各自圓頂的「泡泡」（上升氣泡）往上一層層疊起，
  //   泡泡之間有凹縫與陰影；旁邊有一排越往外越矮的小塔（像階梯）；最高的會在頂上往下風處攤成砧狀。
  //   改成：每座雲塔用 3D 的一群橢球泡泡組成（主體 5 個由下往上、往下風偏；上風側 2 個階梯小塔；側邊 1 個；最高的加砧），
  //   泡泡的大小用公里算（天氣圖 1 單位約東西 142 km、南北 121 km，由 Takram 的立方體球面 UV 在經度 25° 赤道上算出）；寬度約為高度的 1/3，最寬 2.8 km 半徑，
  //   表面再由原本的 3D 雜訊切出花椰菜狀細節。雲塔不再被雲頂高度面切平（只有 v2）
  #define AZR_BUB(q, c, r) (1.0 - length(((q) - (c)) / (r)))
  // 第十四輪（在雲端用 SwiftShader 直接跑 sampleWeather 量密度：第十輪的雲塔每座只有 2～3 km 寬、上層泡泡不到 1 km，等於看不到）：
  //   雲塔改用自己一套較大的格子（約 39×34 km 一格，舊格子約 22 km 塞不下大雲塔），寬度約為高度的 45%（半徑 2～5 km，積雨雲底寬約 10 km）【提案】
#if AZR_V2
  vec2 gT = mat2(0.6, 0.8, -0.8, 0.6) * (tw0 * 3.6) + localWeatherOffset * 3.6 + vec2(twA - twH, twR - twB) * 0.15;
  vec2 idT = floor(gT);
  vec2 pT = fract(gT) - 0.5;
  vec3 sT = fract(vec3(idT.xyx) * vec3(0.1031, 0.1030, 0.0973));
  sT += dot(sT, sT.yzx + 33.33);
  vec3 kT = fract((sT.xxy + sT.yxx) * sT.zyx);
  vec3 lT = fract((sT.yzx + 0.37) * (sT.zxy * 7.31 + 1.13));
  vec2 cT = (kT.xy - 0.5) * 0.2;
  vec2 ccT = transpose(mat2(0.6, 0.8, -0.8, 0.6)) * (idT + 0.5 + cT - localWeatherOffset * 3.6) / 3.6;      // 這座雲塔中心的 tw0 座標（不含 0.15 的扭曲）
  float devC = smoothstep(0.12, 0.26, textureLod(localWeatherTexture, ccT + localWeatherOffset, 5.0).r);      // 雲比較多的區域（約佔六成）才長雲塔
  float keepT = smoothstep(1.05 - 0.9 * uCloudMood.x, 1.15 - 0.9 * uCloudMood.x, kT.z) * devC;      // 第十九輪：uCloudMood.x＝晴天樣貌的雲塔多寡（1＝第十七輪的量，0＝沒有）      // 第十七輪：雲塔多一些（導演：大塊雲塔要多）
  float gHT = lT.y;
  vec2 relKm = (transpose(mat2(0.6, 0.8, -0.8, 0.6)) * (pT - cT)) / 3.6 * vec2(9941.0, 8457.0) / localWeatherRepeat;
  vec2 axKm = normalize(lT.xz - 0.5 + vec2(0.0001, 0.0));
  float layerKm = (maxLayerHeights.x - minLayerHeights.x) * 0.001;
  float tBaseF = uBaseFrac - max(0.0, uBaseFrac - uCloudBasePad) * mix(0.15, 0.55, kT.x);
  float tTopF = tBaseF + (0.96 - tBaseF) * mix(0.5, 1.0, pow(gHT, 1.2)) * min(1.0, uCloudTowerForm.x * 1.5);      // 第十七輪：整體更高
  float tHt = max(1.0, (tTopF - tBaseF) * layerKm);
  float tW = clamp(tHt * 0.55, 2.0, 5.5);      // 第十八輪：v2r17 實際畫面上雲塔中段只剩細柱（外圍漸變被 Takram 雜訊吃掉約一半）→ 泡泡加大
  float tZ = (weather.heightFraction.x - tBaseF) * layerKm;
  vec3 tq = vec3(dot(relKm, axKm), dot(relKm, vec2(-axKm.y, axKm.x)), tZ);
  tq.x -= tW * 0.35 * (lT.z - 0.25) * pow(clamp(tZ / tHt, 0.0, 1.0), 2.0);      // 越高越往下風偏（第十五輪減半，v2r14 上下段脫節）
  float tsA = lT.x * 2.0 - 1.0, tsB = kT.y * 2.0 - 1.0, tsC = sT.z * 2.0 - 1.0;
  // 第十七輪（SwiftShader 側面圖：泡泡是扁的，疊起來像一疊鬆餅）：泡泡改成接近圓球（垂直半徑＝水平的 0.9），由下往上 5 顆、越上面越小、左右交錯，彼此重疊一半以上
  float towerSel = keepT * (1.0 - smoothstep(0.35, 0.5, max(abs(pT.x), abs(pT.y))));      // 導演 12-17：格子邊緣淡出 6% → 15%
  // 第十九輪：只有雲塔格子裡才算泡泡群與表面起伏（約佔天空的 1～2%）；其他地方跳過，省下每個取樣點約 10 次運算與 2 次貼圖讀取
  float bub = -1.0;
  if (towerSel > 0.0) {
    bub = AZR_BUB(tq, vec3(0.0, 0.0, 0.15 * tHt), vec3(tW, tW * 0.9, tW * 0.9));
    bub = max(bub, AZR_BUB(tq, vec3(-0.25 * tW, 0.3 * tW * tsA, 0.35 * tHt), vec3(0.8 * tW, 0.75 * tW, 0.72 * tW)));
    bub = max(bub, AZR_BUB(tq, vec3(0.15 * tW, -0.25 * tW * tsB, 0.55 * tHt), vec3(0.66 * tW, 0.62 * tW, 0.6 * tW)));
    bub = max(bub, AZR_BUB(tq, vec3(0.2 * tW, 0.15 * tW * tsC, 0.72 * tHt), vec3(0.52 * tW, 0.5 * tW, 0.48 * tW)));
    bub = max(bub, AZR_BUB(tq, vec3(0.28 * tW, -0.1 * tW * tsA, 0.86 * tHt), vec3(0.4 * tW, 0.38 * tW, 0.37 * tW)));
    bub = max(bub, mix(-1.0, AZR_BUB(tq, vec3(-1.35 * tW, 0.4 * tW * tsB, 0.2 * tHt), vec3(0.5 * tW, 0.45 * tW, max(0.13 * tHt, 0.4 * tW))), step(0.3, lT.z)));
    bub = max(bub, mix(-1.0, AZR_BUB(tq, vec3(-2.0 * tW, -0.3 * tW * tsC, 0.1 * tHt), vec3(0.35 * tW, 0.32 * tW, max(0.08 * tHt, 0.3 * tW))), step(0.5, lT.z)));
    bub = max(bub, mix(-1.0, AZR_BUB(tq, vec3(0.1 * tW, 1.1 * tW * sign(tsA + 0.01), 0.3 * tHt), vec3(0.45 * tW, 0.4 * tW, max(0.12 * tHt, 0.35 * tW))), step(0.4, sT.y)));
    bub = max(bub, mix(-1.0, AZR_BUB(tq, vec3(0.5 * tW, 0.0, 0.92 * tHt), vec3(1.5 * tW, 1.2 * tW, max(0.07 * tHt, 0.4))), step(0.82, gHT) * step(0.3, uCloudTowerForm.z)));      // 第十六輪：砧狀頂只在陰天／雷雨（晴天的像飛碟）      // 砧狀頂
    // 第十五輪（v2r14：雲塔出現了，但泡泡是光滑的球、像飛碟）：Takram 的 3D 雜訊一個週期約 5 km，比泡泡還大，切不出細節 →
    //   泡泡表面再加約 1 km 一團的起伏（用天氣圖在兩個斜切面上取樣，近似 3D 雜訊），上下約 ±0.2 半徑
    float n3 = textureLod(localWeatherTexture, (tq.xz + tq.y * 0.37) * 0.035 + kT.xy, 0.0).r * 0.5
      + textureLod(localWeatherTexture, (tq.yz - tq.x * 0.41) * 0.06 + lT.xy, 0.0).g * 0.5;
    bub += (smoothstep(0.03, 0.45, n3) - 0.5) * 0.35 * smoothstep(-0.02, 0.25, bub);      // 第十七輪：n3 中位數只有約 0.13，原本「1 − n3」幾乎整顆往內縮、雲塔小到看不見 → 改成依實際分布正負各半；泡泡外面不動（不會長出碎雲）      // 第十六輪：只往內凹，不往外長（v2r16：往外長的部分在高空變成滿天的小碎雲）      // 只在泡泡表面附近起伏（否則整片天空長出零星碎點）
  }
  // 第十三輪：泡泡核心密度為 1（密度低於 1 會被 Takram 的 3D 雜訊門檻切光）；第十四輪：外圍約 45% 半徑漸變，讓 3D 雜訊切出一團團花椰菜，不是光滑的球
  float updV2 = smoothstep(-0.05, 0.25, bub) * towerSel * 0.93;      // 第十九輪：核心 1 → 0.93（v2r18 20,000 ft：近處雲塔核心密度 1 不受 3D 雜訊侵蝕，是一顆光滑的大白圓盤）【提案】
#endif
  towerCell = V2SEL(towerCell, towerSel * (1.0 - smoothstep(0.6, 1.0, length(relKm) / (2.4 * tW))));
  vec2 bankShape = vec2(dot(p - center, axis) * 0.87, dot(p - center, crossAxis) * 1.12);
  float bank = (1.0 - smoothstep(0.08, 0.36, length(bankShape) + erosion * 0.7)) * activation * border;
  float baseCloud = max(bank * mix(0.63, 0.78, coverage), towerCell * 0.82);
  localWeather.x = max(localWeather.x, baseCloud);
  // 第七輪【提案】（導演 12-16：雲塔只是稱呼，泛指所有較大塊、較立體、高度高、覆蓋廣的體積雲；不要都是一根往上長）：
  //   「大塊雲」＝很模糊的天氣圖（第 5 階 mip，約 6 公里一塊）裡發展程度高的地方，門檻比第五輪寬（大塊雲更多）。
  //   它的頂不是一個平滑圓頂：再疊兩張中尺度（約 1.5～3 公里）的起伏圖當成「好幾座高低不同的山頭」（turret），
  //   於是一大塊雲上面有幾座不同高度的雲峰，像一整座雲山，不是一根柱子。核心再補一點覆蓋率，讓大塊雲本體是實心一整團，邊緣仍由雜訊決定（保留絲狀邊）
#if AZR_V2
  float dev = devE;
#endif      // 第九輪：和雲塔用同一個門檻（見上面 devE）
  // （第三十一輪起 turret 已不用；47.11 連同 tuA/tuB 的兩次天氣圖取樣一起刪掉，結果不變）
  // 第八輪（v2r7 圖：大塊雲看得到雲底，但沒有一朵長高）：原因是密度門檻＝1 − 覆蓋率 × 外形，晴天覆蓋率只有 0.4，
  //   外形往上收窄後，雲的上半部門檻變成 0.7～0.9，第七輪補的 0.45～0.7 根本過不了 → 雲頂被吃掉，長高只是空的。
  //   改成：大塊雲核心補到 0.6～0.92（山頭越高越實），外形收窄也依大塊程度減弱（見下面 hsV2）
  #if AZR_V2
  float massK = smoothstep(0.3, 0.75, dev);
  localWeather.x = mix(localWeather.x, 0.8, massK);
#endif
  vec4 lwTop = smoothstep(vec4(0.12), vec4(0.8), localWeather);
  float mound = smoothstep(0.38, 0.58, twN) * 0.18 * smoothstep(0.3, 0.55, twR)
    * smoothstep(0.15, 0.4, lwBlur.x) * smoothstep(0.08, 0.3, localWeather.x);
  float tower = pow(towerCell, 0.68) * summit;
  // 雲型 v2【提案】（導演 12-15 補充：一朵雲本身就是高低很大的一整塊體積，起伏非常大；不是平平一片，也不是好幾片疊起來）：
  //   每朵雲的雲頂高度跟著「這朵雲有多大」走：用很模糊的天氣圖（第 5 階 mip，約 6 公里寬的細節）當這朵雲的「發展程度」，
  //   大而濃的雲中心一路長高（最多再往上主雲層以上空間的 75%），邊緣漸低 → 一整朵連續的圓頂積雲（雲底往下垂見下面 hang）。
  //   雲塔（tower）另外照舊再往上長
  // 第七輪：大塊雲最高可長到雲層頂（晴天約 42,000 ft），每塊高度依 twH 不同（45%～100%），塊上的山頭再高低不一（55%～100%）
  // 第十一輪（v2r9 圖：大塊雲頂上一根根尖峰、像白色岩山）：山頭起伏從 55%～100% 收小到 82%～100%，頂部圓弧加寬（見 hsV2），大塊雲是圓鼓的一整團；高聳的部分交給第十輪的泡泡雲塔
  #if AZR_V2
  float devLift = pow(dev, 1.2) * mix(0.45, 1.0, twH) * min(1.0, uCloudTowerForm.x * 1.25) * (1.0 - uTopFrac);
  vec4 lwTopB = vec4(max(smoothstep(0.12, 0.8, textureLod(localWeatherTexture, tw0 + localWeatherOffset, 3.5).r), massK), lwTop.yzw);
#endif
  vec4 topF = uTopFrac * mix(vec4(0.3 + 0.55 * smoothstep(0.4, 0.8, coverage)), vec4(1.0), lwTop);
  // 雲型 v2：雲層往下延伸到 lowFt 之後，一般雲的厚度從「一般雲底」（uBaseFrac）起算，不是從雲層最底下
  topF = V2SEL(topF, uBaseFrac + (uTopFrac - uBaseFrac) * mix(vec4(0.3 + 0.55 * smoothstep(0.4, 0.8, coverage)), vec4(1.0), lwTopB));
  topF.x += V2SEL((1.0 - uTopFrac) * tower, max(0.0, devLift)) + uTopFrac * mound * 0.25;      // 第十輪：v2 雲塔由泡泡群自己長高，一般雲不再跟著被拉成柱子
  vec4 botF = (1.0 - lwTop) * 0.14 * max(0.0, uTopFrac - uCloudBasePad);
  // The underside hangs lower under wet, thick patches, with smaller relief than the towers above.
  float belly = smoothstep(0.26, 0.79, 0.44 * twR + 0.28 * lwBlur.x + 0.28 * twH)
    * smoothstep(0.26, 0.73, V2SEL(localWeather.x, max(lwTopB.x * 0.8, localWeather.x * 0.5)));
  botF.x += uCloudBasePad * (1.0 - 0.87 * belly * uCloudTowerForm.w);
  // 雲型 v2【提案】（導演 12-15：往下的延伸變形太保守，遠看還是一整個平面）：
  //   大雲（dev）與雲塔的雲底往下垂，最多垂到雲層最底下（lowFt）→ 一朵大雲是從低空一路連到高空的一整塊；小雲維持一般雲底。
  //   另外約一成的格子（genus < 0.1）是零星的低空積雲：整朵在 lowFt 到一般雲底之間（導演 12-15 選「加稀疏低積雲層」）
  // 雲型 v2 第三輪（導演 12-16：雲的下面為啥還是那麼平）：第二輪的大雲雲底一律往下垂到雲層最底下（lowFt），
  //   很多朵雲的底停在同一個高度 → 遠看是一條水平直線。改成：
  //   ① 每朵雲垂多少各自不同（baseVar，約 1～2 公里一塊），最多只垂到「一般雲底到雲層底」的 75%，不會碰到雲層底；
  //   ② 雲底再加約 400 公尺一塊的起伏（bump，上下各約 10%），雲底不是平滑的一張面
#if AZR_V2
  float gap = max(0.0, uBaseFrac - uCloudBasePad);
  float baseVar = textureLod(localWeatherTexture, tw0 * 3.1 + localWeatherOffset * 0.9 + vec2(0.71, 0.13), 1.5).g;
  float bump = textureLod(localWeatherTexture, mat2(0.6, -0.8, 0.8, 0.6) * tw0 * 9.0 + localWeatherOffset + vec2(0.37, 0.52), 2.5).r;
  // 第五輪（導演：雲層底部還是一片平，查出原因）：原因是一般的雲（不是大雲、不是雲塔）雲底全都在同一個高度（晴天 9,000 ft），
  //   遠看時同高度的雲底連成一條水平線。改成一般的雲雲底也依區域分布在 9,000 ft 往下約一半的範圍（約 5,500～9,000 ft）
  float spread = smoothstep(0.25, 0.8, textureLod(localWeatherTexture, mat2(0.31, 0.95, -0.95, 0.31) * tw0 * 1.7 + localWeatherOffset * 0.7 + vec2(0.19, 0.64), 3.0).b);
  // 第十一輪（v2r9 圖：大塊雲的雲底還是一條水平線）：原因之一是 hang 被 min(0.85) 截頂，大塊雲很多格都頂到 0.85 → 雲底停在同一個高度；
  //   而且 botV2 被 max(雲層底) 截住，垂到底的雲底全部切在同一個平面。改成平滑飽和（不截頂）＋雲層底也依位置起伏
  // 第十五輪：最多垂 60%（原 85%），大塊雲不再全部貼到雲層底部同一高度；雲底鼓包加大到大塊雲 ±約 1 km、一般雲 ±0.5 km【提案】
  float hang = 0.6 * (1.0 - exp(-1.6 * (max(max(belly * uCloudTowerForm.w * 0.3, pow(dev, 1.2) * 0.9), smoothstep(0.05, 0.5, tower) * 0.8)
    * mix(0.3, 0.75, baseVar) + 0.55 * spread)));
  // 第二十九輪（導演 12-17：「回頭檢查跟雲有關的規則是不是造成雲都擠在那個高度、排排站」）：
  //   密度切片的高度分布（晴天）：6,000 ft 以下幾乎沒有雲，到 6,000 ft 突然出現（0.6% → 2.8%），雲底整排停在同一個高度。
  //   原因是這裡的規則：一般的雲雲底＝9,000 ft 往下「垂」，垂的量 hang 被做成平滑飽和、最多 60%，而且大多數的雲 hang 都在差不多的值 → 雲底擠在約 6,000 ft。
  //   改成：每一區的雲底在雲層底（3,000 ft）到一般雲底（9,000 ft）之間「平均分布」（天氣圖 b 通道，中位數約 0.5），不再擠在同一高度【提案】
  hang = max(hang, 0.95 * smoothstep(0.15, 0.85, textureLod(localWeatherTexture, mat2(0.74, 0.67, -0.67, 0.74) * tw0 * 2.2 + localWeatherOffset * 2.2 + vec2(0.58, 0.27), 3.5).b));
  float botV2 = (1.0 - lwTopB.x) * 0.14 * max(0.0, uTopFrac - uBaseFrac) + uBaseFrac
    - gap * hang + (bump - 0.5) * 0.2 * gap * mix(0.5, 1.0, smoothstep(0.0, 0.2, hang + belly * 0.3)) - uCloudBasePad * 0.87 * belly * uCloudTowerForm.w;
  botF.x = max(uCloudBasePad + gap * 0.15 * bump, botV2);
  // 零星低空積雲（導演 12-15 選）：雲底也各自不同（雲層底往上 5%～35%），不和其他朵對齊
  float lowK = (1.0 - step(0.1, genus)) * bank * step(uCloudBasePad + 0.02, uBaseFrac);
  float lowBot = uCloudBasePad + gap * (mix(0.05, 0.35, kind.y) + (bump - 0.5) * 0.08);
  botF.x = mix(botF.x, lowBot, lowK);
  topF.x = mix(topF.x, lowBot + gap * mix(0.35, 0.6, kind.x), lowK);
#endif
  // 第十三輪（v2r12 由下往上看：大塊雲的雲底仍是一條直線，兩端圓角，像切齊的麵包）：
  //   真正的原因：3D 雜訊只會在雲底漸變裡「挖洞」，不會讓雲往下長；從側面看到的是所有洞之下的最低包絡面，而那個包絡面就是 botF 這張高度面。
  //   botF 自己的起伏（bump）只有上下約 180 m，雲頂卻有好幾公里的起伏 → 雲底看起來是平的。
  //   改成：雲底加上兩種尺度（約 2～4 km 與 1 km）的往下鼓出的團塊，上下約 1.2 km（大塊雲）／0.5 km（一般雲）【提案】，雲底變成一團一團往下垂的鼓包
  // 第三十一輪（導演 12-17「針山怪雲、觸手怪雲」，6b02368 實拍仍有一排排細高直柱，像梳子）：SwiftShader 切片逐項查證，
  //   直柱來自「雲頂高度」被細碎（約 1 km）的 2D 圖帶著走：①雲頂厚度縮放以 botF 為基準，botF 含雲底的細碎起伏與隨高度變的 b3 → 雲頂跟著碎；
  //   ②一般雲頂用細的覆蓋率圖；③大塊雲上的山頭（turret）、雲塔旁的雲頂起伏、核心補覆蓋率都用 1.5～3 km 的圖。2D 細節往上直直延伸，就成了一根根直柱。
  //   改成：雲頂高度只用平滑的量（厚度以一般雲底為基準、覆蓋率用模糊 3.5 階的圖、拿掉 turret 與雲頂起伏），雲頂細節只交給 3D 雜訊切；
  //   雲底的細碎起伏照舊（只影響雲底），但 lobeB 從第 0 階改第 2 階（第 0 階拉成垂下的細鬚）。botSm＝加雲底起伏之前的雲底，給雲頂外形用
  float botSm = botF.x;
  // 第三十二輪（1aec8e7 實拍：雲底往下垂一條條細長觸手，斜下看最明顯）：同第三十一輪的道理用在雲底——雲底高度被約 0.2～1 km 的細圖帶著上下 1～2 km，
  //   就是一根根往下的細柱。雲底的各種起伏（lobeA/lobeB、hang 分布、b3 斜切、bump、belly、雲底基準的覆蓋率）改用模糊 1.5～2.5 階的圖：
  //   起伏的量不變，但每團寬度約大 3～6 倍，變成往下鼓的圓肚，不是觸手。雲底高度分布仍分散（切片 10/50/90%：1.7/2.7/4.1 km）
#if AZR_V2
  float lobeA = textureLod(localWeatherTexture, mat2(0.88, 0.47, -0.47, 0.88) * tw0 * 1.7 + localWeatherOffset * 1.7 + vec2(0.17, 0.71), 3.0).r;
  float lobeB = textureLod(localWeatherTexture, mat2(0.2, -0.98, 0.98, 0.2) * tw0 * 5.3 + localWeatherOffset * 5.3 + vec2(0.53, 0.09), 4.0).g;
  // 第十六輪（導演 12-16 13:40：雲底有凹凸了，但要更激進；雲本來各種形狀，沒道理上面起伏大、底部起伏小）：雲底起伏加到和雲頂同一個量級——大塊雲上下約 ±2 km、一般雲 ±1 km【提案】
  float lobeAmp = mix(1.8, 2.4, max(massK, smoothstep(0.05, 0.5, tower))) / max(1.0, (maxLayerHeights.x - minLayerHeights.x) * 0.001);
  float lobe = smoothstep(0.15, 0.7, lobeA) * 0.95 + smoothstep(0.05, 0.6, lobeB) * 0.15 - 0.55;      // 約 −0.55～+0.55
  lobe *= lobe > 0.0 ? smoothstep(0.03, 0.03 + lobeAmp, botF.x) : 1.0;      // 已經貼近雲層下邊界的地方不再往下推（否則又會在下邊界切成平面），改往上收
  botF.x = max(0.02, botF.x - lobeAmp * lobe);
#else
  botF.x = max(0.02, botF.x);
#endif
  // 第十九輪【提案】（導演 12-16 15:43：雲底雖然有凹凸了，但要更不規則，像雲的上層那樣千變萬化，不因為是底部而受限）：
  //   到第十八輪為止，雲底再怎麼起伏都是「一張高度面」（每個水平位置只有一個雲底高度）→ 只會是一塊塊往下的圓肚，不會有凸出的層架、斜掛的團塊、底下的缺口。
  //   雲頂的千變萬化來自 3D 雜訊。這裡讓雲底的高度本身也隨「離雲底多高」而變：用兩張斜切面上的天氣圖（近似 3D 雜訊，約 1～3 km 一團）
  //   決定雲底在每個高度往上縮或往下凸多少，而且越往上取樣位置越往旁邊偏 → 雲底變成立體的團塊、層架、懸垂與缺口，不再是單一曲面。
  //   起伏大塊雲約 ±1.6 km、一般雲約 ±0.9 km【提案】，uCloudMood.y 是倍率
#if AZR_V2
  {
    float bz = clamp((weather.heightFraction.x - botF.x) * layerKm, -2.0, 4.0);      // 離 2D 雲底多高（km）
    vec2 bq = tw0 * 4.0 + localWeatherOffset * 4.0;      // 天氣圖一個週期約 35 km，用模糊一點的層級 → 團塊約 1.5～4 km（不是細碎的顆粒）
    float b3 = textureLod(localWeatherTexture, mat2(0.8, 0.6, -0.6, 0.8) * bq + vec2(0.05, -0.03) * bz + vec2(0.23, 0.61), 3.5).r * 0.5
      + textureLod(localWeatherTexture, mat2(0.28, -0.96, 0.96, 0.28) * bq * 1.7 + vec2(-0.04, 0.07) * bz + vec2(0.77, 0.35), 3.0).g * 0.5;
    float b3n = smoothstep(0.03, 0.45, b3) * 2.0 - 1.0;      // 依實際分布約正負各半（同 n3）
    float b3Amp = uCloudMood.y * mix(0.9, 1.6, max(massK, smoothstep(0.05, 0.5, tower))) / layerKm;
    float b3d = b3Amp * b3n * (b3n > 0.0 ? 0.35 : 1.0);      // 第三十三輪【提案】（47.09 實拍 8,000 ft 平視：雲塔下面吊著兩團約 1 km 寬、垂到 3,000 ft 以下的袋子）：
      //   往下凸的量減為 35%（往上縮的缺口照舊），雲底仍是立體團塊，但不再吊出袋子；同時雲底起伏改以大團（lobeA）為主、雲塔下方的起伏 3.6 → 2.4 km
    b3d *= b3d > 0.0 ? smoothstep(0.03, 0.03 + b3Amp, botF.x) : 1.0;      // 貼近雲層下邊界不再往下（同第十三輪）
    botF.x = max(0.02, botF.x - b3d);
  }
#endif
  // 第二十三輪【提案】（導演 12-17：「能不能不要都在同一個高度上面？」，遠看所有雲的雲頂、雲底排在同一條水平帶，11 種晴天都要改）：
  //   原因：一般的雲雲底約 9,000 ft、雲頂約 16,000 ft 附近，只有大塊雲與雲塔才長高；遠看就是一整排同高度的雲。
  //   改成：整朵雲（雲底、雲頂一起）依區域上下平移，約 10～20 km 一區，最多約 ±8,200 ft（2.5 km）；另外每區的厚度也不同（0.55～1.6 倍）。
  //   結果雲分散在約 3,000～25,000 ft 的不同高度：有的低低一排碎積雲、有的高掛在中空。uCloudMood.z 是平移量的倍率（晴天樣貌用）
#if AZR_V2
  {
    // 第三十輪（導演 12-17「針山怪雲、觸手怪雲」）：查明是這兩張圖的取樣太細——原本寫「約 10～20 km 一區」，實際只有約 1～2 km 一區，
    //   一朵大雲內部每隔一兩公里就整段上下平移 2.5 km、厚度變 0.55～1.6 倍 → 雲頂變成一排細高尖錐、雲底變成垂下的觸手（SwiftShader 側面切片證實，兩項拿掉就是圓頂）。
    //   改成真的以約 10～20 km 為一區（頻率降 10 倍），整朵雲一起上下、一起變厚薄
    float altN = textureLod(localWeatherTexture, mat2(0.92, -0.39, 0.39, 0.92) * tw0 * 0.26 + localWeatherOffset * 0.26 + vec2(0.31, 0.57), 1.5).b;
    float thkN = textureLod(localWeatherTexture, mat2(-0.53, 0.85, -0.85, -0.53) * tw0 * 0.34 + localWeatherOffset * 0.34 + vec2(0.66, 0.12), 1.5).b;
    float thk = mix(0.55, 1.6, smoothstep(0.25, 0.75, thkN));      // b 通道中位數約 0.5
    topF.x = uBaseFrac + (topF.x - uBaseFrac) * mix(1.0, thk, 1.0 - smoothstep(0.05, 0.5, tower));
    float altS = (smoothstep(0.2, 0.8, altN) * 2.0 - 1.0) * uCloudMood.z * 2.5 / layerKm;
    altS *= 1.0 - smoothstep(0.05, 0.5, tower);      // 雲塔本身由泡泡群決定高度，不平移
    // 第二十九輪（導演 12-17：檢查是不是規則讓雲擠在同一高度、排排站）：密度切片統計，雲底有 28% 剛好停在約 3,400 ft（1,040 m）——
    //   就是這裡原本的「夾住」：往下移超過雲層底的雲全部被夾在同一個高度，等於整排雲底對齊。改成「反彈」：超出多少就往回彈多少，不會堆在邊界上
    float azLo = uCloudBasePad + 0.01, azB = botSm + altS;
    if (azB < azLo) altS += 2.0 * (azLo - azB);
    float azT = topF.x + altS;
    if (azT > 0.9) altS -= 2.0 * (azT - 0.9);
    altS = max(altS, azLo - botSm);      // 反彈後仍超出（極少數很厚的雲）才夾住
    botF.x += altS; topF.x += altS;
  }
#endif
  // 第六輪（導演 12-16：同一個高度的雲，上面有各種形狀，底下卻還是一片平，仔細查原因）：
  //   真正的原因：雲的上半部是「3D 雜訊 × 覆蓋率門檻」切出來的，所以有立體起伏；雲底卻是用一個只看水平位置（2D）的高度面
  //   botF 直接切掉，切面下方密度一律是 0，而且漸變只有約 150～270 m（cloudBasePad × 0.28～0.56）。2D 高度面再怎麼起伏都是一張平滑的面，
  //   由下往上看就是一片平板。改成：雲底的漸變加寬到約 0.9～1.5 km，而且往雲底下方也延伸一半，
  //   這段漸變放在 3D 雜訊門檻之前（weather.density），於是雜訊強的地方往下凸、弱的地方縮上去 → 雲底變成一團一團立體的鼓包
  float fadeW = V2SEL(uCloudBasePad * mix(0.28, 0.56, belly), 0.07 + 0.05 * belly);
  // 第十二輪：漸變的起點不低於雲層下邊界之上一點點，雲層下邊界的密度一定是 0（不會被下邊界切出一個平面）
  float lowerFade = smoothstep(V2SEL(max(botF.x, 0.0), max(botF.x - fadeW * 0.5, 0.01)), botF.x + fadeW, weather.heightFraction.x);

  // Leave room below the marching boundary and erode the top instead of ending dense clouds at one height.
  float towerInfluence = smoothstep(0.05, 0.5, tower);
  float relief = (twR - 0.5) * 0.065 + (twH - twB) * 0.05 + (swell.a - 0.5) * 0.115;
  float capHeight = min(0.965, topF.x + V2SEL(relief * towerInfluence, 0.0));
  float capDepth = mix(0.035, mix(0.095, 0.17, swell.b), towerInfluence);
  float towerCap = 1.0 - smoothstep(capHeight - capDepth, capHeight, weather.heightFraction.x);
  topF.x = capHeight;
  vec4 hfAdj = clamp((weather.heightFraction - botF) / max(topF - botF, vec4(0.05)), 0.0, 1.0);
  hfAdj.yzw = weather.heightFraction.yzw;
  float updraftDensity = towerCell * mix(0.64, 0.84, twH) * V2SEL(smoothstep(0.04, 0.32, hfAdj.x), smoothstep(0.0, 0.05, hfAdj.x));
  updraftDensity = V2SEL(updraftDensity, updV2);      // 第十輪：v2 雲塔改用 3D 泡泡群      // 第四輪：雲塔下段不再淡掉（原本下 30% 變薄 → 看起來浮在半空）
  gCloudHF = hfAdj.x;
  vec4 heightScale = shapeAlteringFunction(hfAdj, shapeAlteringBiases);
  // 雲型 v2 第四輪【提案】：每朵雲的垂直外形改成「雲底附近最寬、往上逐漸收窄、頂部圓」的錐形（積雲、濃積雲的樣子）。
  //   原本的半圓外形在雲柱的下段與上段都接近 0 → 高的雲下段被吃掉、浮在半空，矮的雲上下對稱像棉花球
#if AZR_V2
  float dB = weather.heightFraction.x - botF.x, dT = topF.x - weather.heightFraction.x;
  // 第十六輪：外形不再是「雲底最寬」的錐形（雲底最寬＝底部一大片平面）；改成約下方 30% 處最寬、往下收成圓弧，只有濃的核心垂得下來 → 雲底是往下鼓的圓肚，不是平板
  // 第十九輪：雲底的收窄每朵不同（有的圓肚收得緊、有的寬底下垂、有的上下一樣寬），不再全部同一個外形
  float tpV = textureLod(localWeatherTexture, tw0 * 2.3 + vec2(0.41, 0.83), 1.0).b;
  float hsV2 = smoothstep(-0.035, 0.06, dB) * mix(mix(0.25, 0.9, smoothstep(0.1, 0.6, tpV)), 1.0, smoothstep(0.0, mix(0.12, 0.45, baseVar), hfAdj.x)) *      // 第六輪：雲底的外形漸變也加寬並往下延伸，和 lowerFade 一致
    smoothstep(0.0, 0.02 + mix(0.14, 0.35, massK) * max(topF.x - botSm, 0.0), dT) * (1.0 - 0.8 * pow(clamp((weather.heightFraction.x - botSm) / max(topF.x - botSm, 0.05), 0.0, 1.0), 1.6) * (1.0 - 0.75 * max(massK, towerInfluence)));
  hsV2 *= smoothstep(0.0, 0.01, weather.heightFraction.x);      // 第十二輪：同上，雲層下邊界的外形為 0
  heightScale.x = hsV2;
#endif`;
    // 第 41.27 版：雲層本身的天氣圖也打散。原本同一張 512×512 的圖約每 100 公里重複一次：
    //   改成在「原本的取樣」和「另一個旋轉、縮放、平移過的取樣」之間，依約 600 公里一塊的雜訊漸變（相鄰的地方長得不一樣）
    const lwA = `textureLod(
      localWeatherTexture,
      uv * localWeatherRepeat + localWeatherOffset,
      mipLevel
    ).LOCAL_WEATHER_CHANNELS`;
    const lwB = `mix(textureLod(localWeatherTexture, uv * localWeatherRepeat + localWeatherOffset, dbMip(mipLevel)),
      textureLod(localWeatherTexture, mat2(0.416, -0.909, 0.909, 0.416) * (uv * localWeatherRepeat) * 0.83 + localWeatherOffset * 0.83 + vec2(0.31, 0.77), dbMip(mipLevel)),
      smoothstep(0.3, 0.7, textureLod(localWeatherTexture, mat2(-0.2, 0.98, -0.98, -0.2) * (uv * localWeatherRepeat) * 0.165 + vec2(0.66, 0.41), dbMip(mipLevel)).b)).LOCAL_WEATHER_CHANNELS`;
    // 47.21：打到雲的移動量改用鏡頭座標算（見 CLOUD_VEL_U）
    {
      const m = clouds.cloudsPass && clouds.cloudsPass.currentMaterial, vA = 'vec4 prevClip = reprojectionMatrix * vec4(frontPositionWorld, 1.0);';
      if (m && typeof m.fragmentShader === 'string' && m.fragmentShader.includes(vA) && m.fragmentShader.includes('uniform mat4 viewReprojectionMatrix;')) {
        m.fragmentShader = m.fragmentShader.replace(vA, 'vec4 prevClip = uAzVelV > 0.5 ? viewReprojectionMatrix * vec4(normalize(vViewPosition) * frontDepth, 1.0) : reprojectionMatrix * vec4(frontPositionWorld, 1.0);')
          .replace('uniform mat4 viewReprojectionMatrix;', 'uniform mat4 viewReprojectionMatrix;\nuniform float uAzVelV;');
        m.uniforms.uAzVelV = CLOUD_VEL_U; m.needsUpdate = true;
      } else console.warn('雲的移動量改用鏡頭座標：找不到目標程式碼');
    }
    // 第 41.84 版：手機中遠距離少一塊雲的原因（推測，電腦重現不出來）：雲的距離圖是半精度浮點（最大約 65,504），
    //   距離用公尺存，65 公里外的雲在手機（Adreno）上溢位成無限大 → 時間重建挑「最近的鄰點」時挑不到、速度變成 0 →
    //   鏡頭一動歷史就對不上被丟掉，那一段只剩每幀 1/16 的稀疏樣本（4×4 的方塊、或幾乎透明）。電腦（D3D）溢位時夾在最大值，所以正常。
    //   改成用公里存（讀的地方乘回 1000）
    {
      let dv = 0;
      for (const m of [clouds.cloudsPass && clouds.cloudsPass.currentMaterial, clouds.shadowPass && clouds.shadowPass.currentMaterial]) {
        if (!m || typeof m.fragmentShader !== 'string' || !m.fragmentShader.includes('depthVelocity = vec3(frontDepth, velocity);')) continue;
        m.fragmentShader = m.fragmentShader.split('depthVelocity = vec3(frontDepth, velocity);').join('depthVelocity = vec3(frontDepth * 0.001, velocity);');
        m.needsUpdate = true; dv++;
      }
      if (dv < 1) console.warn('雲的距離圖改用公里：找不到目標程式碼');
      // 雲影的陰影圖也一樣：r 是雲的前緣距離（公尺，沒有雲時是整條光線長、找不到雲層頂時是 1e6），同樣溢位 → 改存公里
      const sm = clouds.shadowPass && clouds.shadowPass.currentMaterial;
      const sA = 'outputColor = color;\n\n  // Velocity for temporal resolution.', sB = 'outputDepthVelocity = vec3(color.x, velocity);';
      if (sm && typeof sm.fragmentShader === 'string' && sm.fragmentShader.includes(sA) && sm.fragmentShader.includes(sB)) {
        sm.fragmentShader = sm.fragmentShader.replace(sA, 'outputColor = vec4(color.x * 0.001, color.yzw);\n\n  // Velocity for temporal resolution.').replace(sB, 'outputDepthVelocity = vec3(color.x * 0.001, velocity);');
        sm.needsUpdate = true;
      } else console.warn('雲影陰影圖改用公里：找不到目標程式碼');
      // 第 45.24 版：雲影的投影方向和雲的受光方向分開（夜裡雲影沿月亮方向投影，雲本身照舊用太陽算大氣與受光）。
      //   陰影圖的光線方向改讀 uShadowDirE（ECEF），陰影圖的投影矩陣也改用同一個方向（包一層 shadowMaps.update）
      const rD = 'vec3 rayDirection = normalize(-sunDirection);';
      if (sm && typeof sm.fragmentShader === 'string' && sm.fragmentShader.includes(rD)) {
        sm.fragmentShader = sm.fragmentShader.replace('precision highp float;', 'precision highp float;\nuniform vec3 uShadowDirE;').replace(rD, 'vec3 rayDirection = normalize(-uShadowDirE);');      // 這個著色器沒有 three.js 的前置宣告：uniform 要放在 precision 之後
        sm.uniforms.uShadowDirE = SHADOW_DIR.uShadowDirE; sm.needsUpdate = true;
        const smaps: any = (clouds as any).shadowMaps;
        if (smaps && typeof smaps.update === 'function') {
          const up0 = smaps.update.bind(smaps);
          smaps.update = (cam: THREE.Camera, dir: THREE.Vector3, far: number) => up0(cam, SHADOW_DIR.on ? dir.copy(SHADOW_DIR.world) : dir, far);
        } else console.warn('雲影投影方向：找不到 shadowMaps.update');
      } else console.warn('雲影投影方向：找不到目標程式碼');
      const cm = clouds.cloudsPass && clouds.cloudsPass.currentMaterial, rA = 'float distanceToFront = max(0.0, distanceToTop - distanceOffset - shadow.r);';
      if (cm && typeof cm.fragmentShader === 'string' && cm.fragmentShader.includes(rA)) { cm.fragmentShader = cm.fragmentShader.replace(rA, 'float distanceToFront = max(0.0, distanceToTop - distanceOffset - shadow.r * 1000.0);'); cm.needsUpdate = true; }
      else console.warn('雲影讀取改用公里：找不到目標程式碼');
    }
    let n = 0;
    for (const m of [clouds.cloudsPass && clouds.cloudsPass.currentMaterial, clouds.shadowPass && clouds.shadowPass.currentMaterial]) {
      if (m && typeof m.fragmentShader === 'string' && m.fragmentShader.includes(lwA)) {
        // 除錯選項：1 = 天氣圖不降解析；2 = 不取雲影；4 = 兩者。舊的空白跳步測試隨跳步邏輯移除。
        m.fragmentShader = m.fragmentShader.replace(lwA, lwB)
          .replace('WeatherSample sampleWeather(', 'uniform float uDbg;\nfloat dbMip(float m) { return (uDbg > 0.5 && uDbg < 1.5) || uDbg > 3.5 ? 0.0 : m; }\nWeatherSample sampleWeather(')
          .split('opticalDepth += sampleShadowOpticalDepth(').join('if (!((uDbg > 1.5 && uDbg < 2.5) || uDbg > 3.5)) opticalDepth += (1.0 - BSM_FADE * smoothstep(35e3, 70e3, rayNearFar.x + rayDistance)) * sampleShadowOpticalDepth(');
        // 12-17 導演：「遠方的雲有些會變成黑色（距離很遠才會這樣，拉近就不會了）」。第 21 輪的大氣散射下限在 ROG 實拍沒有效果 → 不是大氣。
        //   下一個推測【未實測】：雲影圖（BSM）只有 128×128、3 層，最遠一層一格好幾公里，遠處雲塔頂取到的是「整座雲塔」的光學厚度 → 自己把自己整片遮黑；近處那層格子小所以正常。
        //   35～70 km 之外逐漸不用雲影圖，只用往太陽方向實際步進的那段（仍有自身陰影）。網址 ?bsmfade=0 關掉此修正比較
        m.fragmentShader = m.fragmentShader.replace('WeatherSample sampleWeather(', `#define BSM_FADE ${!CLOUD_V2 || /[?&]bsmfade=0(?:&|$)/.test(location.search) ? '0.0' : '1.0'}\nWeatherSample sampleWeather(`);
        m.uniforms.uDbg = this.dbg; m.needsUpdate = true;
      }
      else console.warn('雲的天氣圖打散：找不到目標程式碼');
      if (m && typeof m.fragmentShader === 'string' && m.fragmentShader.includes(h) && m.fragmentShader.includes('WeatherSample sampleWeather(')) {
        m.fragmentShader = m.fragmentShader.replace(h, TOWER_DBG ? h2.replace('float towerSel = keepT *', 'float towerSel = 1.0 *') : h2).replace('return weather;', 'weather.density.x = max(weather.density.x * towerCap, updraftDensity * V2SEL(towerCap, 1.0)) * lowerFade;\n  return weather;').replace('WeatherSample sampleWeather(', V2_DEFS + 'uniform float uTopFrac;\nuniform float uCloudBasePad;\nuniform vec4 uCloudTowerForm;\nuniform float uTowerTh;\nuniform float uCloudV2;\nuniform float uBaseFrac;\nuniform vec4 uCloudMood;\nfloat gCloudHF = 0.0;\nWeatherSample sampleWeather(');
        // 12-17 導演：「遠方的雲被切掉、空中一直線」。實拍查證（v2r26 08、cloudscene=0 仍切）：切線是地球真正的地平線——
        //   畫雲的光線最遠算到 300 km，兩三百公里外的雲雲底剛好落在地平線上、下半被地球擋住，而且還很清楚 → 地平線像尺切過。
        //   （第 27 輪試過把遠雲混成天空色：地平線附近天空本來就接近白色，實拍看不出差別，已撤回）
        //   比較用【未定案，等導演選】：?cloudvis=<km> 讓雲的濃度在 <km>×0.5 到 <km> 之間逐漸變淡（像真實空氣的能見度），地平線附近就不會有一整排雲
        {
          const mv = (() => { try { return Number(new URLSearchParams(location.search).get('cloudvis')) || 0; } catch { return 0; } })();
          const key = 'MediaSample media = sampleMedia(weather, position, uv, mipLevel, jitter, sampleCount);';
          if (mv > 0 && m.fragmentShader.includes(key)) m.fragmentShader = m.fragmentShader.replace(key, key + ` { float azV = 1.0 - smoothstep(${(mv * 500).toFixed(1)}, ${(mv * 1000).toFixed(1)}, rayNearFar.x + rayDistance); media.extinction *= azV; media.scattering *= azV; }`);
        }
        // 12-17 導演：「先把海整個拿掉，只看雲」。cloudlab 本來就不畫場景（海、島）；剩下的「海」是大氣裡的地球球面。
        //   診斷用 ?noground=1：雲的光線不再停在地球表面（等於地球不擋雲），用來確認遠方切線是不是地球擋的（不給一般遊戲用）
        if (/[?&]noground=1(?:&|$)/.test(location.search)) {
          const gk = 'intersections.ground = rayIntersectsGround(cameraPosition, rayDirection);';
          if (m.fragmentShader.includes(gk)) m.fragmentShader = m.fragmentShader.replace(gk, 'intersections.ground = false;');
          else console.warn('noground：找不到目標程式碼');
        }
        if (CLOUD_SCENE_OFF) {
          const rs = '  float rayDistanceToScene = getRayDistanceToScene(rayDirection, sceneViewZ);';
          if (m.fragmentShader.includes(rs)) m.fragmentShader = m.fragmentShader.replace(rs, rs + '\n  rayDistanceToScene = 0.0;');
        }
        // 12-18 診斷 ?cloudscenedbg=1（不給導演看）：夜間 30,000 ft 雲面的方塊格紋在 ?cloudscene=0 時消失，表示雲的光線被「場景深度」提早截斷。
        //   這裡把「場景深度換算回來的那一點」的高度畫出來：高於海平面 30 m 以上的像素整格塗成紅（低）→黃（約 10 km），
        //   雲沒被截斷、或截在海面上的照常畫。用來分辨是場景裡真的有東西擋在雲前面，還是深度換算錯了
        if (/[?&]cloudscenedbg=[12](?:&|$)/.test(location.search)) {      // =2：所有被場景截斷的像素都畫（紅＝高於 30 m；綠＝高度/10 km；藍＝低於海平面的深度/10 km）
          const rs = '  float rayDistanceToScene = getRayDistanceToScene(rayDirection, sceneViewZ);';
          if (m.fragmentShader.includes(rs)) m.fragmentShader = m.fragmentShader.replace(rs, rs + `
  if (rayDistanceToScene > 0.0) { const bool AZ_SDBG_ALL = ${/[?&]cloudscenedbg=2(?:&|$)/.test(location.search)}; float azSH = flatH(cameraPosition + rayDirection * rayDistanceToScene);
    if (azSH > 30.0 || AZ_SDBG_ALL) { outputColor = vec4(azSH > 30.0 ? 1.0 : 0.0, clamp(azSH / 10000.0, 0.0, 1.0), clamp(-azSH / 10000.0, 0.0, 1.0), 1.0); outputDepthVelocity = vec4(0.0);
#ifdef SHADOW_LENGTH
      outputShadowLength = 0.0;
#endif
      return; } }`);
          // 雲影的著色器沒有這一行，不用警告
        }
        // 雲型 v2【提案】：細節侵蝕（「頂部蓬鬆、底部絲狀」）原本照整個雲層（雲底到 towerFt）的高度比例算，
        //   一般高度的積雲全落在下面 40%，整朵都是同一種質感。改照「這朵雲自己」的高度比例算：每朵雲都是底部絲狀、頂部花椰菜
        if (m.fragmentShader.includes(DETAIL_HF)) m.fragmentShader = m.fragmentShader.replace(DETAIL_HF, 'remapClamped(V2SEL(weather.heightFraction, vec4(gCloudHF, weather.heightFraction.yzw)), vec4(V2SEL(0.2, 0.45)), vec4(V2SEL(0.4, 0.85)))');
        else console.warn('雲的細節侵蝕改用每朵雲的高度：找不到目標程式碼');
        m.uniforms.uTopFrac = this.topFrac; m.uniforms.uCloudBasePad = this.cloudBasePad; m.uniforms.uCloudTowerForm = this.cloudTowerForm; m.uniforms.uTowerTh = this.towerTh; m.uniforms.uCloudV2 = CLOUD_V2_U; m.uniforms.uBaseFrac = this.baseFrac; m.uniforms.uCloudMood = this.cloudMood; m.needsUpdate = true; n++;
      }
    }
    if (n < 2) console.warn('雲的高度輪廓修改：只改到 ' + n + ' 個著色器');
    // 12-17 編譯時間（雲型 v2）：Windows Chrome 的 D3D 編譯器遇到「迴圈裡用 texture()（自動算 mip）」會試著把整個步進迴圈展開（X3570 警告），
    //   雲著色器冷編要 110～190 秒，前景視窗被 GPU 看門狗判定當掉 → 畫面黑掉（導演看到的黑天空、黑雲）。
    //   改成明確指定 mip 的 textureLod：雲形狀、細節、雲影圖、大氣查表都沒有 mip，指定第 0 層結果完全相同；
    //   亂流貼圖有 mip，改用該點原本就有的 mipLevel（與天氣圖同一層）【提案，畫面可能有極細微差異】。?lodfix=0 回原本寫法比較
    if (CLOUD_V2 && !/[?&]lodfix=0(?:&|$)/.test(location.search)) {
      const lod0 = LOD0_SAMPLERS;
      for (const m of [clouds.cloudsPass && clouds.cloudsPass.currentMaterial, clouds.shadowPass && clouds.shadowPass.currentMaterial]) {
        if (!m || typeof m.fragmentShader !== 'string') continue;
        const r = lodifyTextures(m.fragmentShader, lod0);
        const d = deparamSamplers(r.src);
        m.fragmentShader = d.src; m.needsUpdate = true;
        console.log('[vol] textureLod ' + r.count + ' 處，查表參數拿掉 ' + d.count + ' 處');
      }
    }
    // 第 43.25 版：天候決定雲的日光與漫射光（只改雲本身的著色器；雲影不受影響）
    {
      const m = clouds.cloudsPass?.currentMaterial, sA = 'vec3 sunIrradiance = getCloudsSunSkyIrradiance(position, height, skyIrradiance);';
      if (m && typeof m.fragmentShader === 'string' && m.fragmentShader.includes(sA) && m.fragmentShader.includes('uniform float skyLightScale;')) {
        m.fragmentShader = m.fragmentShader.split(sA).join(sA + '\n      sunIrradiance *= uCloudSun;\n      skyIrradiance = mix(skyIrradiance, vec3(dot(skyIrradiance, vec3(0.2126, 0.7152, 0.0722))), uSkyGrey);')
          .replace('uniform float skyLightScale;', 'uniform float skyLightScale;\nuniform float uCloudSun;\nuniform float uSkyGrey;');
        m.uniforms.uCloudSun = this.cloudSun; m.uniforms.uSkyGrey = this.skyGrey; m.needsUpdate = true;
      } else console.warn('天候的雲光照：找不到目標程式碼');
    }
    // 核爆位移同時套用到天氣圖、雲體密度與投影。
    let nk = 0;
    for (const m of [clouds.cloudsPass?.currentMaterial, clouds.shadowPass?.currentMaterial]) {
      if (!m || typeof m.fragmentShader !== 'string') continue;
      try { m.fragmentShader = patchCloudBlast(m.fragmentShader); }
      catch (e) { console.warn('核爆的雲洞無法套用', e); continue; }
      m.uniforms.uNk = this.nkA; m.uniforms.uNkB = this.nkB; m.uniforms.uNk2 = this.nkA2; m.uniforms.uNkB2 = this.nkB2; m.needsUpdate = true; nk++;
    }
    if (nk < 2) console.warn('核爆的雲洞：只改到 ' + nk + ' 個著色器');
    // 導演 12-17 18:13「把所有球面的設計都給我拿掉」：碗狀雲（45.03 的虛擬小地球）拿掉；雲、雲影的高度、雲層進出、天氣圖座標、
    //   雲本身的大氣透視全部改成平面（render/flatWorld.ts）。要在核爆、雲影、編譯修正等所有修改之後才套
    {
      const cm = clouds.cloudsPass?.currentMaterial, sm = clouds.shadowPass?.currentMaterial;
      const dep = (g: string) => (CLOUD_V2 && !/[?&]lodfix=0(?:&|$)/.test(location.search) ? deparamSamplers(g).src.split('GetScattering(atmosphere, higher_order_scattering_texture, ').join('GetScattering(atmosphere, ') : g);      // 和上面的編譯修正同一個條件
      setFlatUv(this.toECEF);
      for (const [m, kind] of [[cm, 'clouds'], [sm, 'shadow']] as const) {
        if (!m || typeof m.fragmentShader !== 'string') { console.warn('平面世界：找不到' + kind + '材質'); continue; }
        try {
          m.fragmentShader = kind === 'clouds' ? flattenCloudsShader(m.fragmentShader, dep) : flattenShadowShader(m.fragmentShader);
          if (kind === 'clouds') m.vertexShader = flattenCloudsVertex(m.vertexShader);
          Object.assign(m.uniforms, FLAT_UNIFORMS); m.needsUpdate = true;
        } catch (e) { console.error('平面世界：' + kind + ' 改不了', e); }
      }
      // 12-18（預覽器冷開第一格 26 秒、一般遊戲 12 秒，ROG 實測都算在雲第一次畫的那一格）：往太陽、核爆、月亮的三次光線步進合成一個迴圈，
      //   D3D 編譯器展開的天氣取樣＋雲密度從四份變兩份。結果照原本（雲端逐像素比對）。?odm=0 回原本寫法比較
      if (cm && typeof cm.fragmentShader === 'string' && !/[?&]odm=0(?:&|$)/.test(location.search)) {
        const mo = mergeOpticalDepthMarches(cm.fragmentShader);
        if (mo) {
          cm.fragmentShader = mo; cm.uniforms.uOdN = { value: 3 }; cm.needsUpdate = true;
          // 12-18：地面反光那次往下步進也併進同一個迴圈（?odg=0 回原本）
          const mg = /[?&]odg=0(?:&|$)/.test(location.search) ? null : mergeGroundMarch(mo);
          if (mg) { cm.fragmentShader = mg; cm.uniforms.uOdN.value = 4; }
          else if (!/[?&]odg=0(?:&|$)/.test(location.search)) console.warn('地面反光合併：找不到預期的結構，照原本寫法');
        }
        else console.warn('合併光線步進：找不到預期的結構，照原本寫法');
      }
      { const q = /[?&]cldbg=(\d+)(?:&|$)/.exec(location.search);      // 診斷 ?cldbg=1～13（第二關白線，拆雲緩衝的顏色；見 flatWorld patchCloudDebug）
        if (q && cm && typeof cm.fragmentShader === 'string') { cm.fragmentShader = patchCloudDebug(cm.fragmentShader, +q[1]); cm.needsUpdate = true; } }
    }
  }
  /**
   * 第 41.73 版：把雲的時間累積（雲本身與雲影，所有緩衝區）全部清空。
   *   壞掉的值（NaN）一旦寫進歷史畫面，時間累積會一直把它帶下去，永遠不會自己恢復；核爆結束、每次出擊時清一次。
   */
  resetHistory() {
    const r = this.renderer, c: any = this.clouds;
    if (!c) return;
    const prev = r.getRenderTarget(), pc = r.getClearColor(new THREE.Color()), pa = r.getClearAlpha();
    try {
      r.setClearColor(0x000000, 0);
      const clouds = c.cloudsPass, shadow = c.shadowPass;
      for (const rt of [clouds && clouds.currentRenderTarget, clouds && clouds.resolveRenderTarget, clouds && clouds.historyRenderTarget]) {
        if (!rt) continue; r.setRenderTarget(rt); r.clear(true, false, false);
      }
      for (const rt of [shadow && shadow.currentRenderTarget, shadow && shadow.resolveRenderTarget, shadow && shadow.historyRenderTarget]) {
        if (!rt) continue;
        // 46.72（主控台約 63 次「glClear: Framebuffer is incomplete: All attachments must be unique」）：雲影的緩衝區是分層陣列（每層一個串接），
        //   @takram/three-clouds 每次畫雲影前把第 s 層接到 COLOR_ATTACHMENT0 + s（一次畫所有層）。原本這裡用 setRenderTarget(rt, i) 逐層清除，
        //   three.js 只把 COLOR_ATTACHMENT0 改接到第 i 層 → i ≥ 1 時 ATTACHMENT0 和 ATTACHMENT i 是同一層，緩衝區不完整，glClear 失敗（雲影的歷史畫面其實沒被清掉）。
        //   改成照 takram 的接法（第 s 層 → ATTACHMENT s、全部畫進），一次清除所有層
        const layers = Math.max(1, rt.depth || 1);
        r.setRenderTarget(rt);
        const gl = r.getContext() as WebGL2RenderingContext, tex = layers > 1 ? (r as any).properties.get(rt.texture).__webglTexture : null;
        if (tex && typeof gl.framebufferTextureLayer === 'function') {
          const bufs: number[] = [];
          for (let i = 0; i < layers; i++) { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, tex, 0, i); bufs.push(gl.COLOR_ATTACHMENT0 + i); }
          gl.drawBuffers(bufs);
        }
        r.clear(true, false, false);
      }
    } catch (e) { console.warn('清除雲的歷史畫面失敗', e); }
    r.setRenderTarget(prev); r.setClearColor(pc, pa);
  }
  /** 第 44.00 版（效能錄製：體積雲每幀 18.6 ms、雲影 5.6 ms，佔 GPU 85%）：內部解析度與雲影的更新頻率 */
  resScale = 0.75;
  shadowEvery = 2;
  setPerf(res: number, shadowEvery: number) { this.resScale = Math.max(0.5, Math.min(1, res || 1)); this.shadowEvery = Math.max(1, Math.round(shadowEvery || 1)); if (this.clouds) this.applyQuality(); }
  private shadowSkip = 0;
  /** 45.65：主雲層底部的高度（公尺），強制模式依鏡頭高度調整步數用 */
  private cloudLo = 0;
  /**
   * 45.65：強制模式的主光線步數。鏡頭在雲層底部以下時用 350 步，進入雲層前 400 公尺內平滑加回 500 步。
   *   在使用者電腦上同一鏡頭交錯比對（第三關、晴天）：雲層下方三個視角 350 步與 500 步的畫面差異和 500 步自己重拍的差異一樣（平均差 0.1～0.3／255），
   *   雲體 GPU 時間少約 3～5 毫秒；在雲層裡、雲層上方則量得到些微差異（平均 0.48、1% 的像素差 9 以上），所以那裡維持 500 步
   */
  private forceIterations() {
    if (!this.force || !this.clouds || this.perfOv['clouds.maxIterationCount'] !== undefined) return;
    const lo = this.cloudLo; if (!(lo > 0)) return;
    const k = Math.min(1, Math.max(0, (this.camera.position.y - (lo - 400)) / 400));
    const n = Math.round(350 + 150 * k);
    try { if (this.clouds.clouds.maxIterationCount !== n) this.clouds.clouds.maxIterationCount = n; } catch { /* 這個版本沒有此參數 */ }
  }
  /**
   * 第 44.10 版（使用者指定）：「雲的效能」面板（F9）即時調整的參數，蓋過品質預設與設定頁的值。
   *   鍵是 CloudsEffect 上的路徑（例如 clouds.maxIterationCount、shadow.mapSize），另外 shadowEvery 是本程式自己的「雲影幾幀算一次」。
   *   存在瀏覽器裡（重新整理還在），面板的「全部恢復預設」會清掉
   */
  perfOv: Record<string, number | boolean> = (() => { try { return JSON.parse(localStorage.getItem('azr.cloudPerf') || '{}') || {}; } catch { return {}; } })();
  /** 目前實際生效的值（沒有覆寫就是預設算出來的值） */
  perfGet(k: string): number | boolean | undefined {
    if (k === 'shadowEvery') return this.shadowEvery;
    if (k === 'sea.gain') return SEA_PL.uSeaPLGain.value;
    if (k.startsWith('mist.')) { const n = k.slice(5); if (n === 'resolved' || n === 'probe' || n === 'screenCol') return !!(this.mist as any)[n]; if (n in VolumetricSky.MIST_DEFAULT) return (this.mist as any)[n]; const u = (AIRCRAFT_MIST as any)[n]; return u ? u.value : undefined; }
    const c: any = this.clouds; if (!c) return undefined;
    // 第 44.13 版（使用者指定）：雲的時間重建參數（resolveMaterial）也可以在面板調
    if (k.startsWith('resolve.')) {
      const rm = c.cloudsPass && c.cloudsPass.resolveMaterial; if (!rm) return undefined;
      if (k === 'resolve.var9') return !!rm.defines.VARIANCE_9_SAMPLES;
      const v = (this.rt as any)[k.slice(8)]; return typeof v === 'number' ? v : undefined;
    }
    if (k === 'shadow.mapSize') return c.shadow.mapSize ? c.shadow.mapSize.x : undefined;
    const ps = k.split('.'); let o = c; for (const q of ps) { if (o == null) return undefined; o = o[q]; }
    return typeof o === 'number' || typeof o === 'boolean' ? o : undefined;
  }
  setPerfOv(k: string, v: number | boolean | undefined) {
    if (v === undefined) delete this.perfOv[k]; else this.perfOv[k] = v;
    try { localStorage.setItem('azr.cloudPerf', JSON.stringify(this.perfOv)); } catch { /* 無法儲存 */ }
    if (k === 'sea.gain') { if (v === undefined) SEA_PL.uSeaPLGain.value = 3; else this.applyOvKey(k, v); return; }
    if (k.startsWith('mist.')) {
      if (v === undefined) { const n = k.slice(5); if (n in VolumetricSky.MIST_DEFAULT) (this.mist as any)[n] = (VolumetricSky.MIST_DEFAULT as any)[n]; else if (n in AIRCRAFT_MIST_DEFAULT) (AIRCRAFT_MIST as any)[n].value = AIRCRAFT_MIST_DEFAULT[n]; }
      else this.applyOvKey(k, v);
      return;
    }
    if (!this.clouds) return;
    if (v === undefined) this.applyQuality(); else this.applyOv(k);
  }
  clearPerfOv() { this.perfOv = {}; try { localStorage.removeItem('azr.cloudPerf'); } catch { /* 無法儲存 */ } this.mist = { ...VolumetricSky.MIST_DEFAULT }; for (const [n, v] of Object.entries(AIRCRAFT_MIST_DEFAULT)) (AIRCRAFT_MIST as any)[n].value = v; SEA_PL.uSeaPLGain.value = 3; if (this.clouds) this.applyQuality(); }
  private applyOvKey(k: string, v: number | boolean) { if (k === 'sea.gain') { SEA_PL.uSeaPLGain.value = +v; return; } const n = k.slice(5); if (n in VolumetricSky.MIST_DEFAULT) (this.mist as any)[n] = typeof v === 'boolean' ? (v ? 1 : 0) : +v; else if ((AIRCRAFT_MIST as any)[n]) (AIRCRAFT_MIST as any)[n].value = +v; }
  private applyOv(only?: string, src: Record<string, number | boolean> = this.perfOv) {
    const c: any = this.clouds; if (!c) return;
    for (const [k, v] of Object.entries(src)) {
      if (only && k !== only) continue;
      try {
        if (k === 'shadowEvery') { this.shadowEvery = Math.max(1, Math.round(+v)); continue; }
        if (k.startsWith('mist.') || k === 'sea.gain') { this.applyOvKey(k, v); continue; }
        if (k === 'shadow.mapSize') { if (!c.shadow.mapSize || c.shadow.mapSize.x !== +v) c.shadow.mapSize = new THREE.Vector2(+v, +v); continue; }
        if (k.startsWith('resolve.')) {
          const rm = c.cloudsPass.resolveMaterial;
          if (k === 'resolve.var9') { const on = !!v; if (on !== !!rm.defines.VARIANCE_9_SAMPLES) { if (on) rm.defines.VARIANCE_9_SAMPLES = '1'; else delete rm.defines.VARIANCE_9_SAMPLES; rm.needsUpdate = true; } }
          else if (k.slice(8) in this.rt) (this.rt as any)[k.slice(8)] = +v;
          continue;
        }
        const ps = k.split('.'); let o = c; for (let i = 0; i < ps.length - 1; i++) o = o[ps[i]];
        if (o[ps[ps.length - 1]] === v) continue;      // 第 44.24 版：值沒變不重設（布林選項的 setter 會讓著色器重新編譯）
        o[ps[ps.length - 1]] = v;
      } catch (e) { console.warn('雲的效能參數套用失敗', k, e); }
    }
  }
  setQuality(q: 'low' | 'medium' | 'high', _stable = false) { this.quality = q; this.stable = false; if (this.clouds) this.applyQuality(); }
  /** 第 41.71 版：強制體積雲：光線步進走到最遠、步數加到最多，遠處的雲不會因為步數用完而消失。45.67 起是設定頁的雲「最高」 */
  force = false;
  /** 第 41.84 版：運算量減半（強制體積雲時無效）。45.67 起是設定頁的雲「中」，不再自動切換 */
  half = false;
  setHalf(on: boolean) { if (this.half === on) return; this.half = on; if (this.clouds) this.applyQuality(); }
  setForce(on: boolean) { if (this.force === on) return; this.force = on; if (this.clouds) this.applyQuality(); }
  private applyQuality() {
    const c = this.clouds, q = this.quality;
    c.qualityPreset = q;
    c.lightShafts = false;                    // 光束很貴，不開
    // 光線步進的上限：戰場只有 100 公里見方，不需要預設的 200 公里；步數也不用到 500
    try {
      c.clouds.maxRayDistance = q === 'high' ? 1.4e5 : 1e5;
      // 自動減半時降低取樣數；主光線依實際起訖距離分配步長，仍會覆蓋同一段。
      const hf = this.half && !this.force;
      c.clouds.maxIterationCount = hf ? (q === 'high' ? 150 : q === 'medium' ? 115 : 80) : (q === 'high' ? 300 : q === 'medium' ? 230 : 160);
      // 第 41.63 版：光線步進走得到多遠。每一步比前一步長一點（perspectiveStepScale），步數用完就停：
      //   低品質 160 步、每步 +1% 只走得到約 39 公里（中品質約 88 公里），更遠的雲整片不見，飛近才「長出來」。
      //   低、中品質改成每步多長一點（+2%、+1.3%），同樣的步數走得到 110～140 公里（遠處取樣較粗，但遠處本來就看不出細節）
      c.clouds.perspectiveStepScale = hf ? (q === 'high' ? 1.0265 : q === 'medium' ? 1.032 : 1.057) : (q === 'high' ? 1.01 : q === 'medium' ? 1.013 : 1.02);
      c.clouds.minStepSize = q === 'high' ? 75 : 100;      // 第 41.26 版：雲層變厚（雲山）之後每一步走遠一點，維持原本的運算量
      // 朝太陽方向多取幾個樣本：雲自己的陰影（背光面變暗）靠這個
      c.clouds.maxIterationCountToSun = hf ? (q === 'high' ? 2 : q === 'medium' ? 2 : 1) : (q === 'high' ? 4 : q === 'medium' ? 3 : 2);
      if (this.force) { c.clouds.maxRayDistance = 3e5; c.clouds.maxIterationCount = 500; c.clouds.perspectiveStepScale = 1.012; }
      // 第 45.66 版：雲底受地面反射光的衰減（往地面方向的次要步進）由 3 步改成 1 步。在使用者電腦上同一鏡頭交錯比對
      //   （第三關淡水河口、關渡、高譚市上空；黃昏、早上、中午的晴天，中午的多雲、暴風雨；雲層下方與上方）：1 步和 3 步的畫面差異與 3 步自己重拍的差異相同
      //   （平均差 0.3～0.6／255、99% 的像素差 3 以內），雲體 GPU 時間少 0.4～2.8 毫秒。0 步會關掉地面反射光、畫面有差，所以不用
      if (c.clouds.maxIterationCountToGround > 1) c.clouds.maxIterationCountToGround = 1;      // 強制：最高畫質，不減半      // 約 300 公里內的雲都畫得到
    } catch { /* 這個版本沒有此參數 */ }
    // 時間重建：每幀只算十六分之一的像素，靠前幾幀補齊。內部解析度一定要用 1，
    // 再往下縮（第 40 版的中、低品質用了 0.75、0.5）會糊成一片，而且重建時容易閃動
    c.temporalUpscale = true; c.resolutionScale = this.force ? 1 : this.resScale;      // 第 44.00 版：使用者選了省效能（0.75）；原本 1（第 40 版曾用 0.75、0.5 被回報糊、閃，所以做成設定可以改回 1）
    // 第 44.00 版：雲影（雲投在雲和地面上的陰影）變化很慢，每 shadowEvery 幀才重算一次，其他幀沿用上一次的結果
    try {
      const sp = (c as any).shadowPass;
      if (sp && !sp.__azrSkip) {
        const orig = sp.update.bind(sp); sp.__azrSkip = true;
        // 46.85（導演回報：雲「中」快速俯仰時整片雲像不斷打雷一樣亮暗閃）：雲影圖隔幀才重畫，但陰影圖的位置（分段矩陣）
        //   three-clouds 每幀都照鏡頭重新擺。沒重畫的那一幀，雲拿「這一幀的位置」去讀「上一幀畫的圖」，鏡頭轉得越快錯得越多：
        //   雲讀到錯的陰影 → 失去陽光只剩天空光（偏藍、變暗）或過亮，一幀對一幀錯 = 整片閃。地面的雲影也跟著跳。
        //   修正：沒重畫的那一幀，把分段矩陣還原成「圖畫出來時」的矩陣（雲與地面雲影都讀這一份），圖和位置永遠一致。雲的外觀不變
        const sm = (c as any).shadowMaps;
        const snap: THREE.Matrix4[] = [], snapI: THREE.Matrix4[] = [];
        let snapN = 0;
        sp.update = (r: any, frame: number, dt: number) => {
          const run = this.shadowEvery <= 1 || (this.shadowSkip++ % this.shadowEvery) === 0;
          const cs = sm && sm.cascades, n = cs ? cs.length : 0;
          if (run) {
            orig(r, frame, dt);      // 45.65：強制模式也照「幾幀算一次」（原本強制模式每幀都算，第三關量到雲影每幀約 5 毫秒；隔幀算畫面差異量不出來）
            for (let i = 0; i < n; i++) { (snap[i] ??= new THREE.Matrix4()).copy(cs[i].matrix); (snapI[i] ??= new THREE.Matrix4()).copy(cs[i].inverseMatrix); }
            snapN = n;
          } else if (NK_SHSNAP.value > 0.5 && snapN === n && n > 0) {
            for (let i = 0; i < n; i++) { cs[i].matrix.copy(snap[i]); cs[i].inverseMatrix.copy(snapI[i]); }
          }
        };
      }
    } catch { /* 沒有雲影 */ }
    // 第 41.12 版：遠處、高空的雲一直閃。原因是遠處雲的細節小於一個像素，每幀的取樣抖動讓它忽明忽暗，
    // 時間濾波又只保留九成歷史、並用很窄的範圍（2 個標準差、5 點）裁切歷史，裁切結果每幀不同就變成閃爍。
    //   - 遠處的細節貼圖用較低的 mip（mipLevelScale 1 → 2.5）：小於像素的細節先模糊掉，不再忽明忽暗
    //   - 時間濾波：歷史保留 95%（temporalAlpha 0.1 → 0.05），裁切範圍放寬到 3 個標準差，並改用 9 點估計範圍（較穩定）
    try {
      const cp = (c as any).cloudsPass;
      cp.currentMaterial.uniforms.mipLevelScale.value = 2.5;
      const rm = cp.resolveMaterial;
      // 第 41.13 版：玩家錄影的逐幀差異集中在雲的邊緣（雲和海面／地面交界）：移動中歷史被裁掉、改用這一幀稀疏的樣本，邊緣就微微閃。
      // 雲都在幾公里外，視差小，放寬裁切（5 個標準差）、多保留歷史（96%）造成的拖影幾乎看不到，邊緣的閃動會明顯減少
      rm.uniforms.temporalAlpha.value = 0.04;
      rm.uniforms.varianceGamma.value = 5;
      if (!rm.defines.VARIANCE_9_SAMPLES) { rm.defines.VARIANCE_9_SAMPLES = '1'; rm.needsUpdate = true; }
    } catch (e) { console.warn('雲的時間濾波參數設定失敗', e); }
    this.rt = { ...VolumetricSky.RT_DEFAULT };
    this.mist = { ...VolumetricSky.MIST_DEFAULT };
    for (const [n, v] of Object.entries(AIRCRAFT_MIST_DEFAULT)) (AIRCRAFT_MIST as any)[n].value = v;
    if (!this.half && !this.force) this.applyOv(undefined, VolumetricSky.PERF_BASE);      // 第 44.24 版：使用者指定的預設值（自動減半、強制模式時不套）
    this.applyOv();      // 第 44.10 版：雲的效能面板的覆寫值最後套用
  }
  /** 第 44.24 版（使用者指定「把這些數值設定成預設」）：蓋過品質預設與設定頁的值；面板（F9）的覆寫仍然優先 */
  static readonly PERF_BASE: Record<string, number | boolean> = {
    resolutionScale: 0.8, 'clouds.multiScatteringOctaves': 8, 'shadow.mapSize': 128, 'clouds.maxIterationCountToGround': 1 /* 第 45.66 版：3 → 1，畫面差異量不出來，見 applyQuality */, 'shadow.cascadeCount': 3,
    'clouds.maxIterationCount': 350, shadowEvery: 1, temporalUpscale: true, 'clouds.accurateSunSkyLight': true, haze: true, turbulence: true, shapeDetail: true,
    'clouds.maxRayDistance': 300000,
  };
  setWeather(id: string, sunDir: THREE.Vector3, deck = false) {
    this.weatherId = id; this.weatherFrom = id; this.weatherMix = 1;
    this.weather = this.wOf(id);
    // 第 42.16 版（使用者指定）：第二關和第一關一樣，天氣就是選的那個天氣，不再另外改雲層（原本的「雲海」覆寫是我自己加的參數）
    void deck;
    this.sun.copy(sunDir);
    this.setExposure(EXPOSURE * (this.weather.exp ?? 1));      // 第 42.12 版（使用者指定）：陰雨天的天空與雲也降到 70%（場景物件由 WorldView 把日光、環境光降到 70%；這裡的曝光只影響雲與大氣）
    if (this.clouds) this.applyWeather();
  }
  transitionWeather(from: string, to: string, mix: number, sunDir: THREE.Vector3) {
    this.weatherId = to; this.weatherFrom = from; this.weatherMix = mix;
    this.weather = lerpWeather(this.wOf(from), this.wOf(to), mix);
    this.sun.copy(sunDir);
    this.setExposure(EXPOSURE * (this.weather.exp ?? 1));
    if (this.clouds) this.applyWeather();
    return this.weather.topFt * FT;
  }
  /** 第十九輪：晴天的多種樣貌（skyMood.ts）。目前樣貌 moodA；換樣貌時往 moodB 漸變 */
  private moodA = 0; private moodB = 0; private moodT = 0; private moodHold = MOOD_HOLD_MIN; private moodMix = 0;
  private moodUrl = skyMoodFromUrl();
  private moodInit = false;
  /** 目前的晴天樣貌名稱（除錯、cloudlab 顯示用） */
  get skyMood() { const a = SKY_MOODS[this.moodA], b = SKY_MOODS[this.moodB]; return this.moodMix > 0 ? `${a.key}→${b.key} ${(this.moodMix * 100).toFixed(0)}%` : a.key; }
  private moodStart(hour: number) {
    this.moodInit = true;
    const f = this.moodUrl.fixed;
    this.moodA = this.moodB = f >= 0 ? f : pickMood(-1, hour);
    this.moodT = 0; this.moodMix = 0; this.moodHold = this.holdTime();
  }
  /** 體積雲預覽器：天空檢查失敗（全黑）時重算大氣查表貼圖再套上（推測查表在長時間停住時沒算好；未證實） */
  async regenAtmosphere() {
    const gen = new PrecomputedTexturesGenerator(this.renderer);
    const textures = await prepareAtmosphere(this.renderer, () => gen.update());
    if (this.aerial) Object.assign(this.aerial, textures);
    if (this.clouds) Object.assign(this.clouds, textures);
    this.resetHistory();
  }
  /** 體積雲預覽器（?cloudview=1）：i ≥ 0 固定成第 i 種樣貌（3 秒換過去），-1 回到和遊戲一樣的自動輪換 */
  private moodQuick = 0;
  setSkyMood(i: number) {
    if (!CLOUD_V2) return;
    if (!this.moodInit) this.moodStart(12);
    this.moodUrl.fixed = i;
    if (i >= 0 && (i !== this.moodA || this.moodMix > 0)) { if (this.moodMix > 0) this.moodA = this.moodB; this.moodB = i; this.moodMix = i === this.moodA ? 0 : 1e-4; this.moodT = 0; this.moodQuick = 3; this.retune(); }
    else if (i < 0) { this.moodT = 0; this.moodHold = this.holdTime(); }
  }
  get skyMoodIndex() { return this.moodMix > 0 ? this.moodB : this.moodA; }
  private holdTime() { const d = this.moodUrl.drift; return d > 0 ? d : MOOD_HOLD_MIN + Math.random() * (MOOD_HOLD_MAX - MOOD_HOLD_MIN); }
  /** 某種天氣現在的參數：晴天＝依目前樣貌（雲型 v2 才有） */
  private wOf(id: string): VolWeather {
    if (!CLOUD_V2 || id !== 'clear') return volWeatherOf(id);
    if (!this.moodInit) this.moodStart(12);
    const base = volWeatherOf('clear');
    const a = { ...base, ...SKY_MOODS[this.moodA].w } as VolWeather;
    if (this.moodMix <= 0) return a;
    const b = { ...base, ...SKY_MOODS[this.moodB].w } as VolWeather;
    return lerpWeather(a, b, this.moodMix * this.moodMix * (3 - 2 * this.moodMix));
  }
  /** 第十九輪：每幀（遊戲進行中）推進晴天樣貌；正在漸變時重新套用雲的參數。hour＝遊戲時刻（挑樣貌時參考：午後雲塔多、清晨較乾淨） */
  tickSky(dt: number, hour: number) {
    if (!CLOUD_V2) return;
    if (!this.moodInit) this.moodStart(hour);
    if (this.moodUrl.fixed >= 0 && !this.moodUrl.drift && this.moodMix <= 0) return;
    dt = Math.min(Math.max(dt, 0), 0.25);
    this.moodT += dt;
    if (this.moodMix <= 0 && this.moodT >= this.moodHold) { this.moodB = pickMood(this.moodA, hour); this.moodMix = 1e-4; this.moodT = 0; }
    if (this.moodMix > 0) {
      const blend = this.moodQuick > 0 ? this.moodQuick : this.moodUrl.drift > 0 ? Math.max(5, this.moodUrl.drift * 0.5) : MOOD_BLEND;
      this.moodMix = Math.min(1, this.moodMix + dt / blend);
      if (this.moodMix >= 1) { this.moodA = this.moodB; this.moodMix = 0; this.moodT = 0; this.moodQuick = 0; this.moodHold = this.holdTime(); }
      if (this.weatherId === 'clear' || this.weatherFrom === 'clear') this.retune();
    }
  }
  private applyWeather() {
    const c = this.clouds, w = this.weather;
    // 只用一層主雲層，其餘三層關閉（Takram 預設的低雲會破壞雲層下方清晰的戰場）
    const lowerEdge = cloudLowerEdge(w);
    this.cloudLo = cloudFxLowerEdge(w);      // 第十二輪：步數切換仍以看得到雲的最低高度為準
    const cloudHeight = w.towerFt * FT - lowerEdge;
    c.cloudLayers.set([
      { channel: 'r', altitude: lowerEdge, height: cloudHeight, densityScale: w.density, shapeAmount: 1, shapeDetailAmount: CLOUD_V2 ? DETAIL_V2 : 1, weatherExponent: 1, shapeAlteringBias: CLOUD_V2 ? SHAPE_BIAS_V2 : CLOUD_SHAPE_BIAS, coverageFilterWidth: 0.6, shadow: true },
      // 第 41.28 版：雲的上面還有雲（參考實景照片）：
      //   g：主雲層之上一層零星、較厚的高積雲（約比一般雲頂高 1.5 公里，厚約 600 公尺，天氣圖 g 通道本身就很稀疏，一塊一塊的）；
      //   b：最高處一層很薄、像紗一樣的卷雲（約 10.5 公里，厚 400 公尺，幾乎沒有立體形狀，只是一片片的薄紗）。都不投影、不參與雲山
      { channel: 'g', altitude: (w.topFt * FT) + 1500, height: CLOUD_V2 ? ALTO_H_V2 : 600, densityScale: w.density * 0.55 * (CLOUD_V2 ? ALTO_K_V2 : 1) * (w.alto ?? 1), shapeAmount: 1, shapeDetailAmount: 1, weatherExponent: 2.4, shapeAlteringBias: 0.35, coverageFilterWidth: 0.5, shadow: false },
      { channel: 'b', altitude: Math.max(10500, w.towerFt * FT + (CLOUD_V2 ? CIRRUS_ABOVE_V2 : 900)), height: CLOUD_V2 ? 700 : 400, densityScale: 0.004 * (CLOUD_V2 ? CIRRUS_K_V2 : 1) * (w.cirrus ?? 1) * (/[?&]nocirrus=1(?:&|$)/.test(location.search) ? 0 : 1),      /* 診斷 ?nocirrus=1：卷雲層關掉（第二關白線） */ shapeAmount: 0.4, shapeDetailAmount: 0, weatherExponent: w.cirrusExp ?? 2.2, shapeAlteringBias: 0.5, coverageFilterWidth: 0.5, shadow: false },
      { channel: 'a', altitude: 0, height: 0 },
    ]);
    c.coverage = w.coverage;
    { const q = /[?&]azlimb=([01])(?:&|$)/.exec(location.search);      // 診斷 ?azlimb=0／1（新舊對照）
      LIMB_ATM.uAzLimb.value = q ? +q[1] : (w.limbSky ?? 0) >= 0.5 ? 1 : 0; }      // 47.17
    { const q = /[?&]azchord=([01])(?:&|$)/.exec(location.search);      // 診斷 ?azchord=0／1（新舊對照）
      CHORD_ATM.uAzChord.value = q ? +q[1] : (w.chordAtm ?? 0) >= 0.5 ? 1 : 0; }      // 47.17
    { const q = /[?&]azflat=([01])(?:&|$)/.exec(location.search);      // ?azflat=0／1（開關對照）
      FLATSS_ATM.uAzFlatSS.value = q ? +q[1] : (w.flatSS ?? 0) >= 0.5 ? 1 : 0; }      // 47.17
    BEND_GEOM.uAzBend.value = (w.cloudBend ?? 0) >= 0.5 && !/[?&]azbend=0(?:&|$)/.test(location.search) ? 1 : 0;      // 47.17：只有天氣參數能開（陰雨天），?azbend=0 關掉對照
    { const q = /[?&]azedge=([\d.]+),([\d.]+)(?:&|$)/.exec(location.search);      // 診斷 ?azedge=起,迄（調範圍用；只在已經開著時有效）；?azedge=0 關掉
      const f = /[?&]azedge=0(?:&|$)/.test(location.search) || !BEND_GEOM.uAzBend.value || !w.edgeFade ? null : q ? [+q[1], +q[2]] : w.edgeFade;
      BEND_GEOM.uAzEdge.value.set(w.topFt * FT, f ? f[0] : 0, f ? f[1] : 0); }      // 47.17
    { const q = /[?&]azgap=([01234])(?:&|$)/.exec(location.search);      // 診斷 ?azgap=1（補鏡頭到雲之間的空氣）／2（補到無限遠）／3（只補雲海切線角以下，見 flatWorld）；只在下彎開著（第二關）時有效，預設關
      BEND_GEOM.uAzGapSky.value = BEND_GEOM.uAzBend.value ? (q ? +q[1] : (w.gapSky ?? 0) >= 1.5 ? 3 : 0) : 0;      // 天氣漸變中途不會落到診斷 1／2
      const k = /[?&]azgapk=([\d.]+),([\d.]+),([\d.]+)(?:&|$)/.exec(location.search);      // ?azgapk=k,開始補(度),全補(度)：在 ROG 調 3 的數值用【提案 0.75,1.1,1.4】
      if (k) BEND_GEOM.uAzGapK.value.set(+k[1], +k[2], +k[3]); }      // 47.17
    { const q = /[?&]azfade=([\d.]+),([\d.]+),([\d.]+)(?:&|$)/.exec(location.search);      // 12-19：?azfade=起,迄,k（d_h 比例、空氣倍數）調；?azfade=0 關（對照）
      const on = BEND_GEOM.uAzBend.value && !/[?&]azfade=0(?:&|$)/.test(location.search);
      BEND_GEOM.uAzFade.value.set(q ? +q[1] : 0.45, q ? +q[2] : 0.85, on ? Math.min(1, Math.max(0, w.airFade ?? 0)) : 0, q ? +q[3] : 0.72); }
    { const on = (w.apPair ?? 0) >= 0.5 && !/[?&]azpair=0(?:&|$)/.test(location.search);      // 天氣參數開（47.22 起四種天氣都開），?azpair=0 關掉對照
      PAIR_ATM.uAzPair.value = on ? (BEND_GEOM.uAzBend.value ? 2 : 1) : 0; }      // 47.17：雲往下彎時大氣透視整條照球面射線（2），不彎時只把兩端對齊（1）
    this.cloudMood.value.set(w.tower ?? 1, w.b3 ?? 1, w.alt ?? 1, 0);
    SKY_MOOD.sunK = w.sunK ?? 1;
    if (CLOUD_V2) { try { c.localWeatherRepeat.setScalar(LW_REPEAT_V2); c.shapeRepeat.setScalar(SHAPE_REPEAT_V2); c.turbulenceDisplacement = TURB_V2; } catch { /* 這個版本沒有此參數 */ } }
    this.topFrac.value = (w.topFt * FT - lowerEdge) / cloudHeight;
    this.cloudBasePad.value = (CLOUD_V2 ? Math.min(w.baseFt, w.lowFt ?? w.baseFt) * FT - lowerEdge : CLOUD_BASE_ROOM) / cloudHeight;      // 第十二輪：v2 的預留＝最低雲底到雲層下邊界的實際距離
    this.baseFrac.value = (w.baseFt * FT - lowerEdge) / cloudHeight;      // 雲型 v2：一般雲的雲底在雲層裡的高度比例（沒有往下長時＝cloudBasePad）
    this.cloudTowerForm.value.set(...w.towerForm);
    try { c.clouds.hazeDensityScale = 3e-5 * w.haze; } catch { /* 這個版本沒有此參數 */ }
    // 雲的明暗：天空補光與地面反光調低，受光面和背光面才分得出來（預設值會把陰影補平）
    // 第 43.24 版（使用者回報：遠處雲塔發黑、雲的陰影太強；要所有的雲同一套陰影規則，不能局部變白或加黑）：
    //   在使用者的 RTX 3070 上實測：雲塔的陰影並沒有比一般雲更深（最暗處 48～52 vs 雲海裂縫 42），是雲塔大片背光面整片朝向鏡頭才顯得黑；
    //   真正的問題是所有雲的背光面都太暗（41.21 把天空補光降到 0.85 倍）。改成 1.36 倍（＝當時的 1.6 倍）：
    //   雲塔陰影 52→70、48→66，雲海受光面 178→184（幾乎不變），最深的裂縫 42→42。所有雲用同一個參數，不做局部的加亮。
    //   43.22～43.23 的「雲海反光」（只照亮雲海頂部以上）已移除：會讓雲塔上白下黑或整片變平
    try { c.skyLightScale = w.skyLight * 1.36; c.groundBounceScale = w.groundBounce ?? 0.45; } catch { /* 這個版本沒有此參數 */ }
    try { c.powderScale = w.powderScale ?? 0.8; c.powderExponent = w.powderExponent ?? 150; c.scatteringCoefficient = w.scattering ?? 1; c.absorptionCoefficient = w.absorption ?? 0; } catch { /* 這個版本沒有此參數 */ }
    // 第 43.25 版（使用者指定）：多雲、陰雨天雲層厚 → 日光弱、漫射光強（而且是灰白的陰天光，不是藍天的藍光）。
    //   和場景物件的天候光照同一個方向（WorldView：陰天日光 0.6 倍、雨天 0.41 倍，環境光加強）。
    //   3070 實測（雨天、雲塔）：日光 0.5＋天空光 1.5 倍 → 平均亮度不變（124），受光／背光比 2.64→1.98，所有雲同一套規則
    this.cloudSun.value = w.cloudSun ?? 1;
    this.skyGrey.value = w.skyGrey ?? 0;
    this.aerialGain.value = w.aerial * 0.85;      // 第 41.21 版：大氣漫射（遠處的藍灰色）降低一成五
    this.distHazeK.value = DIST_HAZE.k * w.haze / 0.4; this.distHazeP.value.set(DIST_HAZE.max, DIST_HAZE.sat, DIST_HAZE.lift);      // 第 45.28 版：晴天 1.5，陰天、暴風雨更濃
    const s = _v.copy(this.sun).transformDirection(this.toECEF);
    this.aerial.sunDirection.copy(s);
    c.sunDirection.copy(s);
    // 第 45.20 版：夜間的月光照亮雲（另外一道光：往月亮方向量雲的厚度 → 受光面銀白、背光面暗、靠近月亮方向的雲邊透光）。
    //   不改雲的太陽方向（雲影、海面、大氣都還是照真正的太陽）。太陽 −6° 以下才開始，−12° 完全出現；月亮越低越弱
    const sunElDeg = Math.asin(Math.max(-1, Math.min(1, this.sun.y))) * 57.2958, moon = NIGHT_SKY.uNightMoon.value as THREE.Vector3;
    const tN = Math.min(1, Math.max(0, (-6 - sunElDeg) / 6)), up = Math.min(1, Math.max(0, (moon.y - 0.01) / 0.2));
    const mk = Math.min(4, MOON_LIGHT.k) * tN * tN * (3 - 2 * tN) * up * up * (3 - 2 * up);
    MOON_CLOUD.uMoonCol.value.set(0.70, 0.84, 1.15).multiplyScalar(mk);
    MOON_CLOUD.uMoonDirE.value.copy(moon).normalize().transformDirection(this.toECEF);
  }

  /**
   * 場景裡自訂的 ShaderMaterial（粒子、尾焰、雨絲、航跡）直接輸出顯示用的顏色：
   * 補上一段「進後製管線時先轉回線性」的程式。每次出擊建立新模型後呼叫。
   */
  /**
   * 45.96（開機預熱第一關卡 42 秒）：體積雲整套著色器（雲、雲影、兩個 resolve、合成、霧探針…）不在場景裡，
   *   warmScene 的平行編譯編不到，第一次畫的那一格才同步編譯。這裡把雲物件身上找得到的所有 ShaderMaterial
   *   各掛在一個全螢幕三角形上，用 compileAsync（KHR_parallel_shader_compile）平行編譯：畫到暫存畫面、畫到螢幕兩種都編
   */
  /**
   * lean（體積雲預覽器用）：ROG 冷快取實測，雲的著色器在 D3D 編一次約 95 秒。原本每個材質都編「畫到暫存畫面」與「畫到螢幕」兩種（色調對應的 define 不同＝兩個程式），
   *   再加機身雲霧探針，等於把雲的大著色器編三次。lean 時只有最後畫到螢幕的後製步驟編螢幕版、沒有飛機就不編探針。一般遊戲照舊（不改預熱範圍）
   */
  async compileAsync(lean = false) {
    const r = this.renderer as any; if (!this.composer || typeof r.compileAsync !== 'function') return;
    // 46.25（ROG ?trace=1：讀取時 3～15 秒的凍結是後製合成的 EffectMaterial：雲第一次畫完才把 overlay、shadow 交給大氣效果，
    //   合成著色器多了 HAS_OVERLAY／HAS_SHADOW 又同步重編一次）：預編前先讓雲把這兩個交出去，編到的就是實際會用的版本
    //   大氣效果每幀用 ||= 只套一個改變（先 overlay、下一幀才 shadow）：這裡把四個都套完再一次 setChanged（EffectPass 重組合成著色器）
    try {
      const c: any = this.clouds, a: any = this.aerial;
      if (c && typeof c.updateAtmosphereComposition === 'function') c.updateAtmosphereComposition();
      if (a && typeof a.updateShadow === 'function') {
        let ch = false;
        for (const f of ['updateOverlay', 'updateShadow', 'updateShadowLength', 'updateLightingMask']) if (typeof a[f] === 'function' && a[f]()) ch = true;
        if (ch && typeof a.setChanged === 'function') a.setChanged();
      }
    } catch (e) { console.warn('[vol compileAsync] composition', e); }
    const mats = new Set<THREE.ShaderMaterial>(), seen = new Map<any, number>();
    const walk = (o: any, d: number) => {      // 同一個物件從較淺的路徑再走到時要重走（原本先從 composer 走到雲物件時已經太深，雲的材質都沒收到）
      if (!o || typeof o !== 'object' || d > 9) return;
      const sd = seen.get(o); if (sd !== undefined && sd <= d) return; seen.set(o, d);
      if (o instanceof THREE.ShaderMaterial) { mats.add(o); return; }
      if (o instanceof THREE.Texture || o instanceof THREE.WebGLRenderTarget || o instanceof THREE.WebGLRenderer || o instanceof THREE.BufferGeometry || o instanceof THREE.Scene || o instanceof THREE.Camera) return;
      if (o instanceof THREE.Object3D) { const m = (o as any).material; if (m) walk(m, d + 1); return; }
      if (ArrayBuffer.isView(o)) return;
      if (Array.isArray(o)) { if (o.length <= 64) for (const x of o) walk(x, d + 1); return; }
      if (o instanceof Map) { for (const x of o.values()) walk(x, d + 1); return; }
      for (const k of Object.keys(o)) { let v: any; try { v = o[k]; } catch { continue; } if (v && typeof v === 'object') walk(v, d + 1); }
    };
    walk(this.composer, 0); walk(this.clouds, 0); walk(this.aerial, 0); walk(this, 0);
    let screenMats: Set<THREE.ShaderMaterial> | null = null;
    if (lean) {
      const all = new Set(mats); mats.clear(); seen.clear();
      for (const p of ((this.composer as any)?.passes || []) as any[]) if (p && p.enabled !== false && p.renderToScreen) walk(p, 0);
      for (const fp of [this.taa, this.fxaaPass] as any[]) if (fp && fp.enabled !== false && fp.renderToScreen) walk(fp, 0);
      screenMats = new Set(mats); mats.clear(); for (const m of all) mats.add(m);
      if (!screenMats.size) screenMats = null;      // 找不到畫到螢幕的步驟：照舊全部編兩種
    }
    // 雲的材質有幾個 define 是畫的當下（onBeforeRender、copyCameraSettings）才依設定與攝影機打開（POWDER、GROUND_BOUNCE、PERSPECTIVE_CAMERA）：
    //   先照實際的狀態套好，編出來的才是實際會用的版本（ROG 實測：沒套時預編的版本用不到，第一格又同步重編一次）
    for (const m of mats as Set<any>) {
      if (AZR_NONCE && typeof m.copyCameraSettings !== 'function' && !(m.defines && m.defines.AZR_NONCE)) { m.defines = { ...(m.defines || {}), AZR_NONCE }; m.needsUpdate = true; }      // 46.25：合成著色器也加（測冷快取）
      if (typeof m.copyCameraSettings !== 'function') continue;
      if (AZR_NONCE && !(m.defines && m.defines.AZR_NONCE)) { m.defines = { ...(m.defines || {}), AZR_NONCE }; m.needsUpdate = true; }      // 測試：讓著色器快取失效
      try { m.copyCameraSettings(this.camera); if (typeof m.onBeforeRender === 'function') m.onBeforeRender(this.renderer, this.scene, this.camera, null, null, null); } catch (e) { console.warn('[vol compileAsync] prep', m.name, e); }
    }
    // 機身雲霧的位置探針是照雲的材質（含上面那些 define）產生的：也在這裡先建好、一起編
    if (!lean) try { const cm: any = this.clouds?.cloudsPass?.currentMaterial; if (cm && this.mist.probe && this.buildProbe(cm) && this.mistProbeMat) mats.add(this.mistProbeMat as any); } catch (e) { console.warn('[vol compileAsync] probe', e); }
    if (!mats.size) return;
    const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), geo = new THREE.PlaneGeometry(2, 2);
    for (const m of mats) { const me = new THREE.Mesh(geo, m); me.frustumCulled = false; scene.add(me); }
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType }), prev = this.renderer.getRenderTarget();
    try {
      const ps: Promise<unknown>[] = [];
      // lean：雲、雲影本身與它們的時間累積（resolve）照實際要畫進去的那張多輸出畫面編。
      //   推測（未證實）：Windows 的 Chrome（ANGLE→D3D）連結時只照「第一個輸出」編像素著色器，第一次畫到多輸出畫面時又同步重編一次
      //   （ROG 冷快取：CloudsResolveMaterial 每次都編兩次，第二次在第一格卡 96～184 秒）
      if (lean) {
        // ROG 冷快取兩次實測：雲的時間累積（resolve）預編了也用不到（綁實際畫面也一樣），第一格照樣同步重編 172～184 秒，預編那次白花 100 秒以上。
        //   原因未查明（tools/resolve-shader-bench.js 量測中）；預覽器先不預編這兩個 resolve，第一格再編（畫面會停住，CloudView 先說明）
        const c0: any = this.clouds;
        for (const pass of [c0?.cloudsPass, c0?.shadowPass]) if (pass?.resolveMaterial) for (const o of scene.children.filter((x: any) => x.material === pass.resolveMaterial)) scene.remove(o);
        const c: any = this.clouds, pairs: [any, any][] = [];
        for (const pass of [c?.cloudsPass, c?.shadowPass]) if (pass) pairs.push([pass.currentMaterial, pass.currentRenderTarget]);
        for (const [m, target] of pairs) {
          if (!m || !target || !mats.has(m)) continue;
          const sc1 = new THREE.Scene(), me = new THREE.Mesh(geo, m); me.frustumCulled = false; sc1.add(me);
          this.renderer.setRenderTarget(target); ps.push(r.compileAsync(sc1, cam));
          if (SEQ_COMPILE) { this.renderer.setRenderTarget(prev); await Promise.all(ps); ps.length = 0; await waitAllPrograms(this.renderer, 900000); }
          scene.children.filter((o: any) => o.material === m).forEach((o) => scene.remove(o));
        }
      }
      if (SEQ_COMPILE) {
        // 診斷 ?seqcompile=1（12-18 整合 thread 建議）：一次只送一支程式給驅動，等它回報編完才送下一支（不讓幾支大著色器同時在驅動裡編）
        await Promise.all(ps); ps.length = 0;
        const jobs: [THREE.ShaderMaterial, THREE.WebGLRenderTarget | null][] = [];
        for (const o of scene.children as any[]) jobs.push([o.material, rt]);
        if (screenMats) for (const m of screenMats) jobs.push([m, null]); else for (const o of scene.children as any[]) jobs.push([o.material, null]);
        for (const [m, target] of jobs) {
          const sc1 = new THREE.Scene(), me = new THREE.Mesh(geo, m); me.frustumCulled = false; sc1.add(me);
          this.renderer.setRenderTarget(target); const p1 = r.compileAsync(sc1, cam); this.renderer.setRenderTarget(prev);
          await p1; await waitAllPrograms(this.renderer, lean ? 900000 : 60000);
        }
      } else {
        this.renderer.setRenderTarget(rt); ps.push(r.compileAsync(scene, cam));
        if (screenMats) { scene.clear(); for (const m of screenMats) { const me = new THREE.Mesh(geo, m); me.frustumCulled = false; scene.add(me); } }
        this.renderer.setRenderTarget(null); ps.push(r.compileAsync(scene, cam));
        this.renderer.setRenderTarget(prev);
        await Promise.all(ps);
      }
    } catch (e) { console.warn('[vol compileAsync]', e); }
    finally { this.renderer.setRenderTarget(prev); rt.dispose(); geo.dispose(); }
    // 46.27：three 的 compileAsync 只等「材質最後一次編的那個版本」：同一個材質先編畫到暫存畫面、再編畫到螢幕，
    //   第一個 promise 等到的其實是第二個版本，第一個版本可能還在驅動裡編。這裡把所有已建立的程式都等到編完（不阻塞，每 10 ms 問一次）
    try { await waitAllPrograms(this.renderer, lean ? 900000 : 60000); } catch (e) { console.warn('[vol compileAsync] wait', e); }
    console.info('[vol compileAsync]', lean ? 'lean, screen ' + (screenMats ? screenMats.size : 'all') : '', mats.size, 'materials', [...mats].map((m) => m.name || m.type).join(','));
    if (TRACE_ON) { this.varSnap = new Map(); for (const m of mats) this.varSnap.set(m, progSig(this.renderer, m)); this.varFrames = 0; }
  }
  /** 46.27（?trace=1）：預編之後雲的材質又換成別的著色器版本（define 或原始碼變了）→ 印出差在哪 */
  private varSnap: Map<any, string> | null = null; private varFrames = 0;
  private traceVariants() {
    if (!this.varSnap || ++this.varFrames % 15) return;
    for (const [m, sig] of this.varSnap) {
      const now = progSig(this.renderer, m); if (now === sig || !now) continue;
      let i = 0; while (i < sig.length && i < now.length && sig[i] === now[i]) i++;
      console.warn('[trace] vol variant changed', m.name || m.type, 'frame', this.varFrames, 'pre:', sig.slice(Math.max(0, i - 60), i + 120), '| now:', now.slice(Math.max(0, i - 60), i + 120));
      this.varSnap.set(m, now);
    }
    if (this.varFrames > 20000) this.varSnap = null;
  }
  adopt() {
    this.scene.traverse((o: any) => {
      if (o.isLight) o.layers.enableAll();      // 光源在所有圖層都有效（第 41.34 版：原本只開 3 與特效圖層；各次繪製看到的光源組合不同，three.js 判定光源狀態改變，每幀把所有受光材質的著色器識別字串重組一遍）
      // 半透明特效（飛彈與引擎的火焰、煙、航跡、曳光彈、爆炸、雨絲、座艙玻璃）：移到特效圖層，在雲與天空之後才畫。
      // 這些東西不寫入深度；留在後製管線裡的話，背景是天空的像素會整個被天空取代，特效就消失了。
      // 第 44.16 版（使用者回報：飛彈尾端一塊方形、光暈被背景的雲吃掉）：看板（Sprite）原本漏掉，留在後製管線裡——
      //   「只寫深度」的補畫把整個方形寫進深度（雲在那一塊不畫 → 一塊方形），雲又蓋在沒有深度的光暈上（被背景的雲吃掉）
      if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && !o.userData.fxLayer) {
        const m0 = Array.isArray(o.material) ? o.material[0] : o.material;
        if (m0 && m0.depthTest !== false && ((m0.transparent && m0.depthWrite === false) || m0.blending === THREE.AdditiveBlending)) {
          o.userData.fxLayer = true; o.layers.disable(0); o.layers.disable(3); o.layers.enable(FX_LAYER);
          for (const { layer } of this.slots) o.layers.disable(layer);
        }
        if (o.userData.fxLayer) for (const m of Array.isArray(o.material) ? o.material : [o.material]) patchFxMaterial(m);
      }
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) if (m && m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass) m.forceSinglePass = true;      // 第 41.35 版：見 GltfModels（雙面半透明每幀把材質標成要更新兩次）
      for (const m of mats) setEarthCurve(m, true);      // 第 41.27 版：體積雲是圓的地球，海面與島嶼跟著往下彎
      for (const m of mats) {
        if (!m || !m.isShaderMaterial || m.isRawShaderMaterial || m.userData.linOut) continue;
        m.userData.linOut = true;
        if (/colorspace_fragment|linearToOutputTexel/.test(m.fragmentShader)) continue;
        if (/uniform\s+float\s+uLinOut\b/.test(m.fragmentShader)) { m.uniforms.uLinOut = LINEAR_OUT; continue; }      // 自己已經處理線性輸出（例如拍岸浪花）：再加一次會重複宣告，整個著色器編譯失敗
        m.uniforms.uLinOut = LINEAR_OUT;
        m.fragmentShader = 'uniform float uLinOut;\n' + m.fragmentShader.replace(/}\s*$/, '\n if (uLinOut > 0.5) gl_FragColor.rgb = pow(max(gl_FragColor.rgb, vec3(0.0)), vec3(2.2)); }');
        m.needsUpdate = true;
      }
    });
  }
  /** 開關：關閉時自訂著色器回到直接輸出 */
  setActive(on: boolean) {
    LINEAR_OUT.value = on ? 1 : 0;
    setEarthCurve(this.depthMat, on);      // 第 42.16 版（審查）：深度預跑也要跟著地球彎曲，不然遠處海平面在深度裡比畫出來的高，把遠方的爆炸、浪花切掉
    if (on) this.adopt();
    else this.scene.traverse((o: any) => { const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : []; for (const m of ms) setEarthCurve(m, false); });
  }

  setSize(w: number, h: number) { if (this.composer) this.composer.setSize(w, h, false); }
  // ---- 自機的畫法 -------------------------------------------------------------------------------
  // 兩個需求要同時成立：
  //   1. 還沒進雲時，機體輪廓要清楚。雲是用四分之一解析度計算再放大的，如果自機跟著場景一起進後製管線，
  //      雲的每一格（4×4 像素）只能決定「算到機體為止」或「算到遠處」，機翼邊緣就會出現鋸齒狀的雲或缺口。
  //      所以自機不進管線：其餘場景與雲畫完後，再用一般的畫法把自機畫在上面（邊緣有完整的反鋸齒）。
  //   2. 鑽進雲裡時，機體要被雲霧蓋住。做法是量出「鏡頭到自機之間」真正有多少雲，再用同樣的量把自機蓋上雲霧。
  //      量的方式：在自機的位置放一片只寫深度、不上色的小圓片（藏在機身後面），雲算到那裡就停，
  //      雲的畫面在那一點的不透明度就是鏡頭到自機之間的雲量；顏色也取自同一點，所以和周圍的雲一致。
  //      鏡頭與自機之間沒有雲時，這個量是 0，自機完全不受影響。
  //   第 40.7 版：
  //      (a) 不再閃爍。雲的畫面是分散在好幾幀裡算出來的，單看一個點、單看一幀，數值會跳動；原本每一幀直接拿那個數值來蓋，機身就一直閃。
  //          現在把量到的雲量與顏色存進一張 1×1 的貼圖，每一幀只往新數值靠近一點（約 0.4 秒追上），機身上的雲霧就是平順的。
  //      (b) 有前後的層次。量到的是「鏡頭到機身中心」的雲量；機身上每一點再依它離鏡頭的距離換算
  //          （同樣濃的雲，路徑越長蓋得越多），所以離鏡頭遠的機鼻比近的機尾更深地埋在雲裡，而不是整架平平地蓋一層白。
  //   第 41 版：不只自機。鏡頭附近的其他飛機（敵我都算）在雲裡也會閃、邊緣也會有鋸齒，原因相同，所以用同一套方法處理：
  //      每一架各有一片量測用的圓片、各自一張 1×1 的平滑貼圖（最多 MAX_OVERLAYS 架，各佔一個圖層，蓋雲霧時一次只畫一架）。
  private probeGeo: THREE.BufferGeometry | null = null;
  private probeMat: THREE.Material | null = null;
  private fogMat: THREE.ShaderMaterial | null = null;
  private slots: { obj: THREE.Object3D | null; probe: THREE.Mesh; index: number; gate: number; valid: boolean; layer: number; p: THREE.Vector3; d0: number; rad: number; live: boolean }[] = [];
  static MAX_OVERLAYS = 10;
  private fogScene = new THREE.Scene();
  private fogRT: THREE.WebGLRenderTarget[] = [];
  private fogCur = 0;
  private acFog = new THREE.Fog(0xb4d0e8, 6000, 120000);
  private fogCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private fogAccMat: THREE.ShaderMaterial | null = null;
  private inMat: THREE.ShaderMaterial | null = null;
  private inScene = new THREE.Scene();
  private inRT: THREE.WebGLRenderTarget[] = [];
  private inCur = 0;
  // 第 44.20 版：機身雲霧的「位置探針」（見 MIST_DEFAULT）
  private mistProbeMat: THREE.RawShaderMaterial | null = null;
  private probeVer = -1;
  private probeScene = new THREE.Scene();
  private probeRT: THREE.WebGLRenderTarget[] = [];
  private probeCur = 0;
  /**
   * 第 44.24 版（使用者回報：機身上的雲霧比周圍的雲白、顏色也不一樣）：雲霧的「顏色」改成取自這一幀已經畫好、還沒畫機體的畫面
   *   （畫面中央 3×3 個 8×8 的小塊：機體還沒畫上去，量到的就是機體背後實際顯示的雲／霧的顏色，含大氣、雲間霧氣、色調映射）。
   *   只取顏色；雲霧的多寡仍然只看飛機所在處的雲濃度（位置探針）。顏色每秒用 mist.rate 的速度平滑。
   *   原本的顏色取自雲層本身（沒有大氣與雲間霧氣的染色，也少了色調映射以外的處理），在有霧氣染色的地方會和周圍不同色、偏白。
   */
  private scrTex: THREE.FramebufferTexture[] = [];
  private colRT: THREE.WebGLRenderTarget[] = [];
  private colCur = 0;
  private colMat: THREE.ShaderMaterial | null = null;
  private colScene = new THREE.Scene();
  private readonly _dbs = new THREE.Vector2();
  private readonly _fbp = new THREE.Vector2();
  private sampleScreenCol(r: THREE.WebGLRenderer, dt: number) {
    if (!this.mist.screenCol) { AIRCRAFT_MIST.uMistColSrc.value = 0; return; }
    if (!this.colMat) {
      for (let i = 0; i < 9; i++) { const t = new THREE.FramebufferTexture(8, 8); t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; this.scrTex.push(t); }
      for (let i = 0; i < 2; i++) { const t = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false }); t.texture.colorSpace = THREE.NoColorSpace; this.colRT.push(t); }
      const u: any = { tPrev: { value: null }, uK: { value: 1 } };
      for (let i = 0; i < 9; i++) u['tS' + i] = { value: this.scrTex[i] };
      let body = 'vec3 s = vec3(0.0);\n';
      for (let i = 0; i < 9; i++) body += `for (int y = 0; y < 8; y += 2) for (int x = 0; x < 8; x += 2) s += texture2D(tS${i}, (vec2(float(x), float(y)) + 0.5) / 8.0).rgb;\n`;
      this.colMat = new THREE.ShaderMaterial({
        uniforms: u, depthTest: false, depthWrite: false, toneMapped: false, fog: false,
        vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: `uniform sampler2D ${Array.from({ length: 9 }, (_, i) => 'tS' + i).join(', ')}; uniform sampler2D tPrev; uniform float uK;
          vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
          void main(){ ${body} vec3 cur = toLin(s / 144.0); if (any(isnan(cur))) cur = vec3(0.0);
            gl_FragColor = vec4(mix(texture2D(tPrev, vec2(0.5)).rgb, cur, uK), 1.0); }`,
      });
      const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.colMat); q.frustumCulled = false; this.colScene.add(q);
    }
    r.getDrawingBufferSize(this._dbs);
    const W = this._dbs.x, H = this._dbs.y; if (W < 32 || H < 32) return;
    r.setRenderTarget(null);
    for (let i = 0; i < 9; i++) {
      const ix = i % 3, iy = (i / 3) | 0;
      this._fbp.set(Math.round(W * (0.3 + 0.2 * ix)) - 4, Math.round(H * (0.25 + 0.2 * iy)) - 4);      // 畫面中央偏下（機體通常在那裡）
      r.state.activeTexture(r.getContext().TEXTURE0);      // 見 PostFX.ts 複製畫面前的說明
      r.copyFramebufferToTexture(this.scrTex[i], this._fbp);
    }
    const u = this.colMat.uniforms, nx = this.colRT[1 - this.colCur];
    u.tPrev.value = this.colRT[this.colCur].texture;
    u.uK.value = this.colInit ? 1 - Math.exp(-Math.min(dt, 0.1) * Math.max(0.05, this.mist.rate)) : 1; this.colInit = true;
    r.setRenderTarget(nx); r.render(this.colScene, this.fogCam); r.setRenderTarget(null);
    this.colCur = 1 - this.colCur;
    AIRCRAFT_MIST.tMistScreenCol.value = nx.texture; AIRCRAFT_MIST.uMistColSrc.value = 1;
  }
  private colInit = false;
  private probeFailed = false;
  private buildProbe(cm: any): boolean {
    if (this.probeFailed) return false;
    if (this.mistProbeMat && this.probeVer === cm.version) return true;
    const fs0: string = cm.fragmentShader || '', at = fs0.lastIndexOf('void main() {');
    if (at < 0 || !/sampleMedia/.test(fs0)) { this.probeFailed = true; return false; }
    const main = `
uniform vec3 uProbeP; uniform sampler2D tProbePrev; uniform sampler2D tProbeLook; uniform float uProbeK, uProbeDensK, uProbeDark, uProbeDarkK;
float probeExt0(vec3 p) { vec2 uv = getGlobeUv(p); float h = flatH(p); WeatherSample w = sampleWeather(uv, h, 0.0); MediaSample m = sampleMedia(w, p, uv, 0.0, 0.5); return m.extinction; }
// 第 45.03 版（使用者回報：核爆炸出雲洞後，機身雲霧仍在沒有雲的地方流動）：探針也要套核爆雲洞（和雲本體相同的位移、挖空與恢復）
float probeExt(vec3 p) {
#ifdef NK_PROBE
  vec3 q = p; float rs; float k = nukeWarp(q, rs);
  if (k >= 1.0 && rs <= 0.0 && q == p) return probeExt0(p);
  float e = k > 0.0 ? probeExt0(q) * k : 0.0;
  if (rs > 0.0) e = mix(e, probeExt0(p), rs);
  return e;
#else
  return probeExt0(p);
#endif
}
void main() {
  vec3 p0 = (worldToECEFMatrix * vec4(uProbeP, 1.0)).xyz + altitudeCorrection;
  vec3 ax = normalize(cross(sunDirection, vec3(0.0, 0.0, 1.0) + sunDirection.yzx * 0.01)), ay = cross(sunDirection, ax);
  float ext = probeExt(p0);
  ext += probeExt(p0 + ax * 25.0) + probeExt(p0 - ax * 25.0) + probeExt(p0 + ay * 25.0) + probeExt(p0 - ay * 25.0) + probeExt(p0 + sunDirection * 25.0) + probeExt(p0 - sunDirection * 25.0);
  ext /= 7.0;
  float od = 0.0;
  for (int i = 1; i <= 6; i++) od += probeExt(p0 + sunDirection * (float(i) * 150.0)) * 150.0;
  vec3 look = max(texture(tProbeLook, vec2(0.5)).rgb, vec3(0.0));
  float sunT = exp(-od * uProbeDarkK), dens = 1.0 - exp(-ext * uProbeDensK);
  // 第 44.22 版：2×1：左邊 = 雲霧的顏色與不透明度；右邊 = 太陽還剩多少（機身直射光用）、雲濃度（環境反射用）
  vec4 cur = gl_FragCoord.x < 1.0 ? vec4(look * mix(1.0, sunT, uProbeDark), dens) : vec4(sunT, dens, 0.0, 1.0);
  if (any(isnan(cur)) || any(isinf(cur))) cur = gl_FragCoord.x < 1.0 ? vec4(0.0) : vec4(1.0, 0.0, 0.0, 1.0);
  outputColor = mix(texture(tProbePrev, vec2(gl_FragCoord.x * 0.5, 0.5)), cur, uProbeK);      // 其他輸出（深度、陰影長度）不寫：這個 1×1 目標只有一個顏色附件
}`;
    try {
      if (this.mistProbeMat) this.mistProbeMat.dispose();
      this.mistProbeMat = new ((cm.isRawShaderMaterial ? THREE.RawShaderMaterial : THREE.ShaderMaterial) as any)({      // 雲的材質是 RawShaderMaterial（沒有 three 自動加的宣告）：照它的類型建
        name: 'aircraftMistProbe', glslVersion: cm.glslVersion, defines: { ...cm.defines, ...(fs0.includes('float nukeWarp(') ? { NK_PROBE: 1 } : {}) },
        uniforms: { ...cm.uniforms, uProbeP: { value: new THREE.Vector3() }, tProbePrev: { value: null }, tProbeLook: { value: null }, uProbeK: { value: 1 }, uProbeDensK: { value: 60 }, uProbeDark: { value: 0.75 }, uProbeDarkK: { value: 0.06 } },
        vertexShader: cm.vertexShader, fragmentShader: fs0.slice(0, at) + main,
        depthTest: false, depthWrite: false, toneMapped: false, fog: false,
      });
      this.probeVer = cm.version;
      this.probeScene.clear();
      const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mistProbeMat); q.frustumCulled = false; this.probeScene.add(q);
      if (!this.probeRT.length) for (let i = 0; i < 2; i++) { const t = new THREE.WebGLRenderTarget(2, 1, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false }); t.texture.colorSpace = THREE.NoColorSpace; this.probeRT.push(t); }
      return true;
    } catch (e) { console.warn('機身雲霧的位置探針建立失敗，改用舊做法', e); this.probeFailed = true; return false; }
  }
  private ensureOverlayTools() {
    if (this.probeGeo) return;
    this.probeGeo = new THREE.CircleGeometry(1, 20);
    this.probeMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, fog: false });
    for (let k = 0; k < VolumetricSky.MAX_OVERLAYS; k++) {
      const probe = new THREE.Mesh(this.probeGeo, this.probeMat);
      probe.frustumCulled = false; probe.visible = false; probe.renderOrder = -20;
      this.scene.add(probe);
      (this.scene.userData.mirrorHide ||= []).push(probe);      // 海面的鏡像反射不畫這片量測用的圓片
      this.slots.push({ obj: null, probe, index: k, gate: 0, valid: false, layer: 8 + k, p: new THREE.Vector3(), d0: 30, rad: 0.7, live: false });
    }
    for (let i = 0; i < 2; i++) {
      this.fogRT.push(new THREE.WebGLRenderTarget(VolumetricSky.MAX_OVERLAYS, 1,
        { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false }));
    }
    // 量測：取圓片範圍內九個點的平均，再和上一幀的結果混合（時間平滑）
    this.fogAccMat = new THREE.ShaderMaterial({
      uniforms: { tClouds: { value: null }, tPrev: { value: null }, uSamples: { value: Array.from({ length: VolumetricSky.MAX_OVERLAYS }, () => new THREE.Vector4()) }, uWeights: { value: new Float32Array(VolumetricSky.MAX_OVERLAYS) }, uWidth: { value: 1 } },
      depthTest: false, depthWrite: false, toneMapped: false, fog: false,
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tClouds; uniform sampler2D tPrev; uniform vec4 uSamples[${VolumetricSky.MAX_OVERLAYS}]; uniform float uWeights[${VolumetricSky.MAX_OVERLAYS}]; uniform float uWidth;
        void main(){
          int slot = int(gl_FragCoord.x);
          float uK = uWeights[slot];
          if (uK < 0.0) { gl_FragColor = vec4(0.0); return; }
          vec2 historyUV = vec2(gl_FragCoord.x / uWidth, 0.5);
          if (uK == 0.0) { gl_FragColor = texture2D(tPrev, historyUV); return; }
          vec2 uCenter = uSamples[slot].xy, uRad = uSamples[slot].zw;
          vec4 c = texture2D(tClouds, uCenter) * 0.2;
          c += (texture2D(tClouds, uCenter + vec2(uRad.x, 0.0)) + texture2D(tClouds, uCenter - vec2(uRad.x, 0.0)) + texture2D(tClouds, uCenter + vec2(0.0, uRad.y)) + texture2D(tClouds, uCenter - vec2(0.0, uRad.y))) * 0.12;
          c += (texture2D(tClouds, uCenter + uRad * 0.6) + texture2D(tClouds, uCenter - uRad * 0.6) + texture2D(tClouds, uCenter + vec2(uRad.x, -uRad.y) * 0.6) + texture2D(tClouds, uCenter + vec2(-uRad.x, uRad.y) * 0.6)) * 0.08;
          gl_FragColor = mix(texture2D(tPrev, historyUV), max(c, vec4(0.0)), uK);
        }`,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.fogAccMat); quad.frustumCulled = false;
    this.fogScene.add(quad);
    // 第 41.80 版：「鏡頭在雲裡」的量測：畫面上一圈 12 個點，雲夠濃而且雲就在鏡頭前幾百公尺內的點越多，越像在雲裡
    this.inMat = new THREE.ShaderMaterial({
      uniforms: { tClouds: { value: null }, tDV: { value: null }, tPrev: { value: null }, uK: { value: 1 } },
      depthTest: false, depthWrite: false, toneMapped: false, fog: false,
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tClouds; uniform sampler2D tDV; uniform sampler2D tPrev; uniform float uK;
        void main(){
          float s = 0.0, wa = 0.0; vec3 col = vec3(0.0);
          for (int i = 0; i < 12; i++) {
            float an = float(i) * 0.5236 + 0.26, rr = (i - (i / 2) * 2) == 0 ? 0.4 : 0.24;
            vec2 uv = vec2(0.5) + rr * vec2(cos(an), sin(an));
            vec4 c = max(texture2D(tClouds, uv), vec4(0.0));
            float k = texture2D(tDV, uv).a;
            s += k; col += c.rgb * k; wa += c.a * k;
          }
          vec4 cur = vec4(mix(vec3(0.065, 0.074, 0.085), col / max(wa, 1e-3), smoothstep(0.0, 0.12, wa)), clamp(s / 8.0, 0.0, 1.0));
          if (any(isnan(cur)) || any(isinf(cur))) cur = vec4(0.0);
          gl_FragColor = mix(texture2D(tPrev, vec2(0.5)), cur, uK);
        }`,
    });
    const iq = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.inMat); iq.frustumCulled = false; this.inScene.add(iq);
    for (let i = 0; i < 2; i++) {
      const t = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
      t.texture.colorSpace = THREE.NoColorSpace; this.inRT.push(t);
    }
    this.fogMat = new THREE.ShaderMaterial({
      uniforms: { tFog: { value: null }, uExposure: { value: EXPOSURE }, uGain: { value: 1 }, uD0: { value: 30 }, uFogX: { value: 0.5 }, uGate: { value: 1 } },
      transparent: true, depthWrite: false, depthFunc: THREE.EqualDepth, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false, fog: false,
      vertexShader: `varying float vD;
        void main() {
          vec3 transformed = position;
          #include <project_vertex>
          vD = -mvPosition.z;
        }`,
      fragmentShader: `uniform sampler2D tFog; uniform float uExposure; uniform float uGain; uniform float uD0; uniform float uFogX; uniform float uGate; varying float vD;
        vec3 neutralTone(vec3 color) {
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
        void main(){
          vec4 c = texture2D(tFog, vec2(uFogX, 0.5));                                          // 平滑後的雲量與顏色（鏡頭到機身中心）
          float a0 = clamp(c.a, 0.0, 0.995);
          // 這一點離鏡頭的距離和機身中心不同：同樣濃的雲，路徑越長蓋得越多
          float a = 1.0 - pow(1.0 - a0, clamp(vD / max(uD0, 1.0), 0.25, 3.0));
          a = clamp(a * uGain * uGate, 0.0, 1.0);
          // 第 41.80 版：鏡頭在雲裡時（tIn.a = 在雲裡的程度），機身上流過一絲一絲的雲霧（使用者：穿雲時機身太乾淨）。
          //   雲霧的濃度依這一點離鏡頭的距離（雲裡能見度約數十公尺），再用往鏡頭方向流動的雜訊打散成一縷一縷
          if (a < 0.004) discard;
          vec3 col = neutralTone(max(c.rgb / max(c.a, 1e-4), 0.0) * uExposure);
          col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));                             // 直接畫到畫面上：轉成顯示用的顏色
          gl_FragColor = vec4(col, a);
        }`,
    });
    setEarthCurve(this.fogMat, true);
  }
  private sunRT: THREE.WebGLRenderTarget[] = [];
  private sunCur = 0;
  private sunValid = false;
  /**
   * 量出畫面上某一點（太陽的位置）的雲量，平滑後存進 1×1 的貼圖並回傳（鏡頭光暈用：雲遮住太陽時光暈要淡掉）。
   * 要在 render() 之後呼叫。量不到時回傳 null。
   */
  cloudAt(ndcX: number, ndcY: number, dt: number): THREE.Texture | null {
    this.ensureOverlayTools();
    const ov = this.clouds ? this.clouds.atmosphereOverlay : null, map = ov ? ov.map : null;
    if (!map || !this.fogAccMat) return null;
    if (!this.sunRT.length) for (let i = 0; i < 2; i++) {
      const t = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
      t.texture.colorSpace = THREE.NoColorSpace; this.sunRT.push(t);
    }
    const r = this.renderer, au = this.fogAccMat.uniforms, prev = this.sunRT[this.sunCur], next = this.sunRT[1 - this.sunCur];
    au.tClouds.value = map; au.tPrev.value = prev.texture;
    au.uWidth.value = 1;
    au.uSamples.value[0].set(Math.min(0.995, Math.max(0.005, ndcX * 0.5 + 0.5)),
      Math.min(0.995, Math.max(0.005, ndcY * 0.5 + 0.5)), 0.012 / Math.max(this.camera.aspect, 0.1), 0.012);
    au.uWeights.value[0] = this.sunValid ? 1 - Math.exp(-Math.min(dt, 0.1) * 5) : 1;
    r.setRenderTarget(next); r.render(this.fogScene, this.fogCam); r.setRenderTarget(null);
    this.sunCur = 1 - this.sunCur; this.sunValid = true;
    return next.texture;
  }
  /** 鏡頭到自機之間的雲霧強度倍率（1 = 照實際的雲量） */
  ownFogGain = 1;
  private _p = new THREE.Vector3();
  /**
   * overlays = 不進後製管線、最後才單獨畫上去的飛機：玩家自己的飛機（機後視角時）與鏡頭附近的其他飛機。見上方說明。
   */
  private depthMat = (() => {
    const m = new THREE.MeshBasicMaterial({ colorWrite: false });
    // 45.28：第三關觀音山隧道的洞口。地形在畫面上挖掉了，只寫深度的補畫也要挖掉（範圍往內縮一點，不會挖到隧道自己的牆、路面），
    //   不然從洞外看進去，飛機、特效被看不見的山坡深度擋住
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uD3G = U_D3G; sh.uniforms.uD3TA = U_D3TA; sh.uniforms.uD3TB = U_D3TB; sh.uniforms.uD3TC = U_D3TC; sh.uniforms.uD3TD = U_D3TD;
      // 45.31：打塌的建築、橋：只寫深度的補畫也要照倒塌的形狀（不然雲、特效被原本的外形擋住）
      sh.uniforms.tDes = DES_UNIFORMS.tDes;
      sh.uniforms.uSecM = T101F.U.uSecM; sh.uniforms.uT101F = T101F.U.uT101F; sh.uniforms.uT101J = T101F.U.uT101J;      // 46.68：101 分節倒塌（t101Fall.ts）：深度補畫也照每節的矩陣
      sh.vertexShader = DES_VERT_HEAD + T101_VERT_HEAD + 'varying vec3 vDcW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + DES_VERT_BODY + T101_VERT_BODY).replace('#include <project_vertex>', '#include <project_vertex>\n vDcW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'uniform vec4 uD3G; varying vec3 vDcW;\n' + D03_TUNNEL_CUT_GLSL + sh.fragmentShader.replace('void main() {', 'void main() {\n if (uD3G.x > 0.5 && d3TunnelCut(vDcW, 0.35)) discard;');
    };
    return m;
  })();
  private crispBg: THREE.FramebufferTexture | null = null; private _crSz = new THREE.Vector2(); private _crM: THREE.Object3D[] = []; private _crRoots: THREE.Object3D[] = [];
  private skipVis: boolean[] = [];
  private frame = 0;
  private active: THREE.Object3D[] = [];
  private tag(o: THREE.Object3D, layer: number, on: boolean) {
    o.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (on && mesh.isMesh) {
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) applyAircraftMist(material);
      }
      if (object.userData.fxLayer) { object.layers.disable(layer); return; }
      if (on) { object.layers.enable(3); object.layers.enable(layer); }
      else { object.layers.disable(3); object.layers.disable(layer); }
    });
  }
  render(dt: number, overlays: THREE.Object3D[] | THREE.Object3D | null = null) {
    if (this.varSnap) this.traceVariants();
    const r = this.renderer, cam = this.camera, scene = this.scene;
    // 45.58：隧道裡的明暗適應（出口過曝、出洞後慢慢恢復）：全畫面曝光乘上適應倍數
    if (this.toneFx) this.toneFx.uniforms.get('exposure')!.value = this.exposure * TUN_ADAPT.k;      // 倍數由主迴圈依真實時間更新（遊戲暫停、空拍機也會適應）
    this.forceIterations();
    if (BEND_GEOM.uAzBend.value) cam.getWorldPosition(BEND_GEOM.uAzCamW.value);      // 47.17 雲層下彎用的鏡頭位置
    if (this.frame++ % 2 === 0) this.adopt();      // 戰鬥中才出現的東西（新一波敵機的尾焰等）也要歸到特效圖層
    // 第 41.25 版：雲影。地面與海面的著色器直接讀體積雲算好的陰影圖（上一格的圖配上一格的矩陣）
    SHADOW_DIR.world.copy(SHADOW_DIR.on ? CLOUD_SH.uCsSun.value : this.sun); SHADOW_DIR.uShadowDirE.value.copy(SHADOW_DIR.world).transformDirection(this.toECEF);      // 第 45.24 版
    {
      const sh: any = this.clouds.atmosphereShadow, n = sh && sh.map ? Math.min(4, sh.cascadeCount | 0) : 0;
      CLOUD_SH.uCsMode.value = n > 0 ? 1 : 0;
      if (n > 0) {
        CLOUD_SH.tCsArr.value = sh.map;
        for (let i = 0; i < n; i++) { CLOUD_SH.uCsMat.value[i].copy(sh.matrices[i]); CLOUD_SH.uCsInt.value[i].copy(sh.intervals[i]); }
        CLOUD_SH.uCsView.value.copy(cam.matrixWorldInverse);
        CLOUD_SH.uCsP.value.set(n, cam.near, sh.far, sh.topHeight);
      }
    }
    this.ensureOverlayTools();
    const list = this.active; list.length = 0;
    const src = Array.isArray(overlays) ? overlays : overlays ? [overlays] : [];
    for (const o of src) if (o.visible && list.length < VolumetricSky.MAX_OVERLAYS && list.indexOf(o) < 0) list.push(o);
    // 槽位：已經有的沿用（平滑的雲量才接得上）；這一幀不在名單裡的釋放，圖層還原
    for (const sl of this.slots) { sl.live = false; if (sl.obj && list.indexOf(sl.obj) < 0) { this.tag(sl.obj, sl.layer, false); sl.obj = null; sl.valid = false; } }
    for (const o of list) {
      let sl = this.slots.find((x) => x.obj === o);
      if (!sl) { sl = this.slots.find((x) => !x.obj)!; sl.obj = o; sl.valid = false; this.tag(o, sl.layer, true); }
      sl.live = true;
      o.visible = false;
      // 量測用的圓片：放在機體中心、面向鏡頭。近處半徑約 0.7 公尺（任何角度都藏在機身的輪廓裡）；遠處放大到畫面上約兩個像素，才量得到
      o.getWorldPosition(sl.p);
      sl.d0 = sl.p.distanceTo(cam.position); sl.rad = Math.min(6, Math.max(0.7, sl.d0 * 0.0018));
      sl.probe.position.copy(sl.p); sl.probe.quaternion.copy(cam.quaternion); sl.probe.scale.setScalar(sl.rad); // 46.86（導演：抬頭看雲時機頭上方的雲被擦成一條直柱）：這片圓片在雲的後製裡寫深度，圓片後面的雲被切掉；
      //   鏡頭一轉，這塊「沒有雲」的歷史被雲的時間重建沿著移動方向拖成一條直柱（機身只蓋得住圓片本身）。
      //   圓片只給「距離 1000 公尺以上」的飛機量雲霧用（下面 near 在 1000 公尺內是 0，近的飛機根本不讀這個量測），近的飛機不放圓片
      sl.probe.visible = sl.d0 > 1000;
      sl.probe.updateMatrixWorld(true);
    }
    scene.userData.mirrorShow = list;                    // 海面的鏡像反射裡仍然要有這些飛機
    const mask = cam.layers.mask;
    cam.layers.disable(FX_LAYER);                        // 特效不進後製管線
    // 鏡頭靜止（例如空拍機暫停）時，雲的時間累積多保留歷史：雜訊收斂，不再閃
    {
      const m = this.camera.matrixWorld.elements, l = this.lastCam.elements;
      let d = 0; for (let i = 0; i < 16; i++) d = Math.max(d, Math.abs(m[i] - l[i]) * (i >= 12 ? 0.05 : 20));
      // 第 41.62 版：鏡頭每幀移動了幾公尺。飛行中（每幀好幾公尺）近處的雲在畫面上位移很大，沿用歷史畫面會把「雲」和「雲後面的天空」混在一起，
      //   雲看起來又薄又灰、像被吃掉（空拍機靜止時才會累積成完整的雲）。移動越快，越相信這一幀實際算到的結果、歷史裁得越緊
      const rt = this.rt, mv = Math.hypot(m[12] - l[12], m[13] - l[13], m[14] - l[14]), mk = Math.min(1, mv / Math.max(0.1, rt.fastM));
      this.lastCam.copy(this.camera.matrixWorld);
      // 第 41.76 版：手機上（每幀只算 1/16 的像素、每秒十幾幀）原本的設定把歷史裁得太緊（γ 0.5、只信這一幀），
      //   中距離的薄雲每幀只有零星幾個樣本，被裁成透明 → 中間一段距離的雲消失、飛近才長出來；空拍機靜止時沒有這個問題。
      //   改成溫和許多：γ 最小 2.5、這一幀最多佔 70%
      const fk = Math.min(1, Math.max(this.fastChange, mk * 0.85)) * 0.5;
      const target = Math.max((d < 0.02 ? rt.upStill : rt.upMove) * (1 - fk) + rt.upFast * fk, Math.min(0.92, BLAST_LIGHT.uBlastEnergy.value.x));      // 第 41.59 版：核爆期間這一幀算到的像素完全不混歷史
      this.upAlpha.value += (target - this.upAlpha.value) * (target < this.upAlpha.value ? 0.05 : 1);
      try { const rm = this.clouds.cloudsPass.resolveMaterial; rm.uniforms.temporalAlpha.value = rt.taBase + (rt.taFast - rt.taBase) * fk * 2; rm.uniforms.varianceGamma.value = rt.gBase + (rt.gFast - rt.gBase) * fk * 2; /* 第 41.59 版：核爆期間歷史只能留在當幀取樣的 0.5 個標準差內 */ } catch { /* 略過 */ }
    }
    // 第 44.43 版：ANZU 不進雲的後製管線（只是不寫顏色、不寫深度：陰影圖照樣有它，機體自己的陰影、落在海上的影子都在），之後清楚地畫上去
    const crisp = scene.userData.cloudCrisp as { root: THREE.Object3D; mats: THREE.Material[]; extra?: THREE.Object3D[] } | undefined;
    // 第 44.61 版：清晰繪製的對象 = ANZU 本體＋替身（墜機動畫前段本體隱藏、畫的是滑翔替身；原本本體隱藏時整個清晰繪製關掉，替身進了雲的半解析度合成 → 馬賽克）
    const crRoots = this._crRoots; crRoots.length = 0;
    if (crisp) { if (crisp.root.visible && crisp.root.parent) crRoots.push(crisp.root); for (const o of crisp.extra || []) if (o.visible && o.parent) crRoots.push(o); }
    const crispOn = !!crisp && crRoots.length > 0 && crisp.mats.length > 0;
    if (crispOn) for (const m of crisp!.mats) { m.colorWrite = false; m.depthWrite = false; }
    try { gpuPass(r, "cloudsComposer", () => this.composer.render(dt)); }
    finally { if (crispOn) for (const m of crisp!.mats) { m.colorWrite = true; m.depthWrite = true; } }
    // 第 41.28 版：把後製管線（雲、大氣）的指令先送出去，顯示卡馬上開始算，不要等到這一幀全部畫完。
    //   實測（在使用者的電腦上逐幀量）：不這樣做時，每隔零點幾秒就有一幀卡在後面的普通繪製呼叫上 20～290 毫秒
    //   （顯示卡本身只花約 6 毫秒，是瀏覽器的顯示卡程序積了太多指令）；加上這一行後幾乎消失
    try { r.getContext().flush(); } catch { /* 略過 */ }
    r.setRenderTarget(null);
    for (const sl of this.slots) sl.probe.visible = false;
    if (crispOn) {      // 第 44.43 版：存下「雲已經畫好、還沒有 ANZU」的畫面，ANZU 在雲後面的像素取這張蓋上去
      r.getDrawingBufferSize(this._crSz);
      const w = Math.max(1, this._crSz.x | 0), h = Math.max(1, this._crSz.y | 0);
      if (!this.crispBg || this.crispBg.image.width !== w || this.crispBg.image.height !== h) { this.crispBg?.dispose(); this.crispBg = new THREE.FramebufferTexture(w, h); this.crispBg.colorSpace = THREE.NoColorSpace; }
      r.state.activeTexture(r.getContext().TEXTURE0);      // 見 PostFX.ts 複製畫面前的說明（three 快取省掉切換貼圖單元）
      gpuPass(r, "crispBgCopy", () => r.copyFramebufferToTexture(this.crispBg!));
      CRISP.tCrispBg.value = this.crispBg;
    }

    // ---- 以下直接畫到畫面上（和一般模式相同的畫法）
    const ac = r.autoClear, lin = LINEAR_OUT.value, fog = scene.fog, om = scene.overrideMaterial, su = r.shadowMap.autoUpdate;
    r.autoClear = false; LINEAR_OUT.value = 0; r.shadowMap.autoUpdate = false;
    // 第 41.31 版：不再把 scene.fog 換成 null／另一個霧物件。three.js 只要看到霧物件換了，就會替每個材質重新組一次著色器的識別字串
    //   （每次幾十 KB 的字串），一幀十幾次，每秒產生上百 MB 的垃圾，記憶體回收時整個畫面卡一下（約每 10 秒一次）。
    //   改成同一個霧物件只換參數：「沒有霧」= 起點放到很遠
    const sf = scene.fog as THREE.Fog | null, sfC = sf ? sf.color.getHex() : 0, sfN = sf ? sf.near : 0, sfF = sf ? sf.far : 0;
    const noFog = () => { if (sf) { sf.near = 9e8; sf.far = 1e9; } };
    noFog();      // 陰影沿用剛才算好的，不重算
    // 0. 畫面的深度是空的（場景的深度在後製管線裡）：把不透明的場景只寫深度再畫一次，後面的飛機與特效才會被地形、機體正確遮住
    r.clearDepth();
    cam.layers.set(0); scene.overrideMaterial = this.depthMat;
    // 第 41.14 版：樹葉是透明裁切的貼圖卡片，統一替代材質會把整片卡片寫進深度（後面的煙、飛機出現方形破洞）：這一次不畫樹
    const skip: THREE.Object3D[] = scene.userData.depthSkip || [], sv = this.skipVis; sv.length = skip.length;
    for (let i = 0; i < skip.length; i++) { sv[i] = skip[i].visible; skip[i].visible = false; }
    gpuPass(r, "opaqueDepth", () => r.render(scene, cam));
    for (let i = 0; i < skip.length; i++) skip[i].visible = sv[i];
    scene.overrideMaterial = om;
    // 第 42.16 版（審查）：樹、Stingray 用「自己的材質」只寫深度（鎖住顏色輸出）——樹葉的透明裁切、Stingray 迷彩的抖動透明、地球彎曲都照它們自己的著色器，
    //   不再用「60% 不透明才寫深度」的門檻（迷彩過渡的那 0.5～0.8 秒，後面的浪花、煙、曳光彈會畫到機翼上面）。樹只在低空（2 km 以下）才補，省效能
    {
      const low = cam.position.y < 2000; let any = false;
      for (const o of skip) { if (!o.visible || (!low && !o.userData.depthOwnAlways)) continue; any = true; o.traverse((c) => c.layers.enable(DEPTH_OWN_LAYER)); }
      if (any) {
        const cb = (r as any).state.buffers.color; cb.setMask(false); cb.setLocked(true);
        cam.layers.set(DEPTH_OWN_LAYER); gpuPass(r, "aircraftDepth", () => r.render(scene, cam));
        cb.setLocked(false); cb.setMask(true);
        for (const o of skip) o.traverse((c) => c.layers.disable(DEPTH_OWN_LAYER));
      }
    }
    // 這些飛機不參加上面那次「只寫深度」的補畫：那一次用的是統一的替代材質，不會做貼圖的透明裁切，
    // 尾翼徽章這類「一片四邊形＋透明背景」的貼花會把整片四邊形寫進深度，接著畫機體時，貼花透明處後面的機身被擋掉，
    // 變成一塊看得到背景的方形破洞（第 40.5 版造成）。飛機用自己的材質畫，深度與透明裁切都由它自己處理。
    for (const o of list) o.visible = true;
    scene.userData.mirrorShow = null;
    if (list.length) {
      const ov = this.clouds.atmosphereOverlay, map = ov ? ov.map : null;
      if (map && this.fogMat && this.fogAccMat) {
        const au = this.fogAccMat.uniforms, tan = Math.tan((cam.fov * Math.PI) / 360);
        const base = cloudFxLowerEdge(this.weather), top = this.weather.towerFt * FT;
        const blend = Math.min(0.1, 1 - Math.exp(-Math.min(dt, 0.1) * 2.5));
        const weights: Float32Array = au.uWeights.value;
        weights.fill(-1);
        let anyFog = false;
        for (const sl of this.slots) {
          if (!sl.live) continue;
          const distance = cam.position.distanceTo(sl.p);
          const near = Math.min(1, Math.max(0, (distance - 1000) / 1500));
          sl.gate = cloudGate(cam.position, sl.p, base, top) * near * near * (3 - 2 * near);
          if (sl.gate <= 0) { sl.valid = false; continue; }
          this._p.copy(sl.p).project(cam);
          const pr = 0.8 * sl.rad / Math.max(sl.d0, 1) / tan * 0.5;
          au.uSamples.value[sl.index].set(this._p.x * 0.5 + 0.5, this._p.y * 0.5 + 0.5, pr / Math.max(cam.aspect, 0.1), pr);
          weights[sl.index] = sl.valid ? blend : 1;
          sl.valid = true;
          anyFog = true;
        }
        if (anyFog) {
          const next = 1 - this.fogCur;
          au.uWidth.value = VolumetricSky.MAX_OVERLAYS;
          au.tClouds.value = map;
          au.tPrev.value = this.fogRT[this.fogCur].texture;
          r.setRenderTarget(this.fogRT[next]); r.render(this.fogScene, this.fogCam);
          this.fogCur = next;
        }
        // 2a'. 第 41.80 版：鏡頭在不在雲裡
        let dv: THREE.Texture | null = null;
        try { dv = this.clouds.cloudsPass.currentRenderTarget.depthVelocity || null; } catch { dv = null; }
        if (this.inMat && dv) {
          const iu = this.inMat.uniforms, ip = this.inRT[this.inCur], inx = this.inRT[1 - this.inCur];
          iu.tClouds.value = this.clouds.cloudsPass.currentRenderTarget.texture; iu.tDV.value = dv;
           iu.tPrev.value = ip.texture; iu.uK.value = 1 - Math.exp(-Math.min(dt, 0.1) * Math.max(0.05, this.mist.rate));
          if (this.mist.resolved && map) iu.tClouds.value = map;      // 第 44.15 版：改用重建後（多幀累積）的雲來量，比這一幀零星的樣本穩定
          r.setRenderTarget(inx); r.render(this.inScene, this.fogCam);
          this.inCur = 1 - this.inCur;
        }
        // 第 44.20 版：位置探針（飛機所在處的雲濃度＋往太陽方向的雲厚度），結果平滑後交給機身雲霧
        let probeTex: THREE.Texture | null = null;
        if (dv && this.mist.probe && this.inRT.length) {
          const cm: any = this.clouds.cloudsPass.currentMaterial;
          if (cm && this.buildProbe(cm) && this.mistProbeMat) {
            const pu = this.mistProbeMat.uniforms, prev = this.probeRT[this.probeCur], nx = this.probeRT[1 - this.probeCur];
            pu.uProbeP.value.copy(cam.position); pu.tProbePrev.value = prev.texture; pu.tProbeLook.value = this.inRT[this.inCur].texture;
            pu.uProbeK.value = 1 - Math.exp(-Math.min(dt, 0.1) * Math.max(0.05, this.mist.rate));
            pu.uProbeDensK.value = this.mist.densK; pu.uProbeDark.value = this.mist.dark; pu.uProbeDarkK.value = this.mist.darkK;
            r.setRenderTarget(nx); r.render(this.probeScene, this.fogCam);
            this.probeCur = 1 - this.probeCur; probeTex = nx.texture;
          }
        }
        r.setRenderTarget(null);
        AIRCRAFT_MIST.tAircraftMist.value = probeTex || (dv && this.inRT.length ? this.inRT[this.inCur].texture : BLACK1);
        MIST_STATE.mode = 'vol'; MIST_STATE.dv = !!dv; MIST_STATE.probe = !!probeTex;
        // 第 45.20 版：每 3 幀非同步讀回一次探針（2×1），顯示卡算完才取值，CPU 不等待（不卡頓）；穿雲的白霧效果用 inCloud
        // 第 45.66 版：讀回的值只給除錯面板與 AutoLook 顯示（畫面不用它），平常不讀：顯示卡忙時讀回會卡住主執行緒（高譚市上空超過 50 ms 卡頓的主因）
        if (probeTex && (MIST_STATE.want || MIST_STATE.autolook) && !this.probeReading && (++MIST_STATE.frame % 3) === 0 && (r as any).readRenderTargetPixelsAsync) {
          this.probeReading = true; const rt = this.probeRT[this.probeCur], buf = this.probeBuf;
          (r as any).readRenderTargetPixelsAsync(rt, 0, 0, 2, 1, buf).then(() => { const f = THREE.DataUtils.fromHalfFloat;
            MIST_STATE.inCloud = f(buf[3]); MIST_STATE.sunT = f(buf[4]); MIST_STATE.dens = f(buf[5]); MIST_STATE.readAt = performance.now(); })
            .catch(() => { /* 讀不到就不更新 */ }).finally(() => { this.probeReading = false; });
        }
        AIRCRAFT_MIST.uMistLightSrc.value = probeTex ? 1 : 0;      // 第 44.22 版：有位置探針才調整機身的直射光
        AIRCRAFT_MIST.uAircraftMistExposure.value = this.exposure;
        AIRCRAFT_MIST.uAircraftMistOn.value = dv ? 1 : 0;
        AIRCRAFT_MIST.uMistTime.value = (AIRCRAFT_MIST.uMistTime.value + Math.min(dt, 0.1)) % 3600;
      }
      this.sampleScreenCol(r, dt);
      cam.layers.set(3);
      // 1. 清楚的機體（全部一次畫完，彼此正確遮擋）。第 41.14 版：遠處的飛機也要淡進大氣的霧色（和地形的大氣透視一致；原本遠處的飛機一清二楚）
      this.acFog.color.setHex(FX_CLOUD.uHazeCol.value.getHex(THREE.LinearSRGBColorSpace)); this.acFog.near = FX_CLOUD.uHazeRange.value.x * 0.4; this.acFog.far = FX_CLOUD.uHazeRange.value.y * 1.1;
      if (sf) { sf.color.copy(this.acFog.color); sf.near = this.acFog.near; sf.far = this.acFog.far; } else scene.fog = this.acFog;
      r.render(scene, cam);
      if (sf) noFog(); else scene.fog = null;
      if (map && this.fogMat) {
        const u = this.fogMat.uniforms;
        u.uExposure.value = this.exposure; u.uGain.value = this.ownFogGain;
        scene.overrideMaterial = this.fogMat;
        u.tFog.value = this.fogRT[this.fogCur].texture;
        for (const sl of this.slots) {
          if (!sl.live || sl.gate <= 0) continue;
          u.uFogX.value = (sl.index + 0.5) / VolumetricSky.MAX_OVERLAYS;
          u.uD0.value = sl.d0;
          u.uGate.value = sl.gate;
          cam.layers.set(sl.layer);
          gpuPass(r, "aircraftCloudMist", () => r.render(scene, cam));
        }
        scene.overrideMaterial = om;
      }
    }
    // 3. 半透明特效：火焰、煙、航跡、爆炸、曳光彈、雨（被雲遮擋、遠處淡進霧裡：見 FX_CLOUD）
    {
      const ov = this.clouds ? this.clouds.atmosphereOverlay : null;
      FX_CLOUD.tCloudOv.value = ov && ov.map ? ov.map : null;
      FX_CLOUD.uCloudOn.value = FX_CLOUD.tCloudOv.value && !(globalThis as any).__azrFlk?.noOcc ? 1 : 0;      // 46.87 診斷 noOcc：特效不做雲遮擋
      try { FX_CLOUD.tCloudDV.value = this.clouds.cloudsPass.currentRenderTarget.depthVelocity || null; } catch { FX_CLOUD.tCloudDV.value = null; }
      FX_CLOUD.uCloudDepthReady.value = FX_CLOUD.tCloudDV.value ? 1 : 0;
      FX_CLOUD.uFxOccStable.value = AZR_FIX.occ ? 1 : 0; NK_UP.value = AZR_FIX.up ? 1 : 0; NK_HIST.value = AZR_FIX.hist ? 1 : 0; NK_SHSNAP.value = AZR_FIX.shSnap ? 1 : 0; NK_BIL.value = AZR_FIX.bil ? 1 : 0; NK_PROJ.value.set(cam.projectionMatrix.elements[0], cam.projectionMatrix.elements[5]);      // 46.82：A/B 開關
      const projection = cam.projectionMatrix.elements;
      FX_CLOUD.uFxRayScale.value.set(1 / projection[0], 1 / projection[5]);
      r.getDrawingBufferSize(FX_CLOUD.uCloudRes.value);
      FX_CLOUD.uCloudBand.value.set(cloudFxLowerEdge(this.weather), this.weather.towerFt * FT);
    }
    // 2b. 第 44.43 版：ANZU 用自己的材質、全解析度畫上去（深度在上面「自己的材質只寫深度」那一次已經寫好；這次用同樣的深度測試）。
    //   遠處的大氣霧化和飛機一樣；在雲後面的像素依雲的距離圖蓋上雲（從雲層底下往上看時，雲在它前面就被雲遮住）
    if (crispOn && CRISP.tCrispBg.value) {
      const meshes = this._crM; meshes.length = 0;
      for (const rt of crRoots) rt.traverse((o: any) => { if (!o.isMesh || !o.visible) return; const mm = o.material; const ok = Array.isArray(mm) ? mm.some((x: any) => x.userData?.crisp) : mm?.userData?.crisp; if (ok) { o.layers.enable(CRISP_LAYER); meshes.push(o); } });
      if (sf) { sf.color.copy(this.acFog.color.setHex(FX_CLOUD.uHazeCol.value.getHex(THREE.LinearSRGBColorSpace))); sf.near = FX_CLOUD.uHazeRange.value.x * 0.4; sf.far = FX_CLOUD.uHazeRange.value.y * 1.1; }
      CRISP.uCrispOn.value = 1; cam.layers.set(CRISP_LAYER);
      try { gpuPass(r, "anzuCrisp", () => r.render(scene, cam)); }
      finally { CRISP.uCrispOn.value = 0; for (const o of meshes) o.layers.disable(CRISP_LAYER); meshes.length = 0; if (sf) noFog(); }
    }
    this.captureWake(r, scene, cam);
    cam.layers.set(FX_LAYER);
    gpuPass(r, "transparentEffects", () => r.render(scene, cam));
    wakeDepthOn.value = 0;
    FX_CLOUD.uCloudOn.value = 0;
    AIRCRAFT_MIST.uAircraftMistOn.value = 0;
    cam.layers.mask = mask; r.autoClear = ac; LINEAR_OUT.value = lin; scene.fog = fog; if (sf) { sf.color.setHex(sfC); sf.near = sfN; sf.far = sfF; } r.shadowMap.autoUpdate = su;
  }
}
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
/** 鏡頭 c 到 p 的連線落在雲層高度 [base, top] 內的長度，換算成 0～1 的閘門：完全沒有穿過雲層是 0，穿過幾公尺就全開（雲裡的自機只在鏡頭前 30 公尺） */
/** 第 41.84 版：量不到「鏡頭在雲裡」時用的全黑 1×1 貼圖（三的空貼圖取樣是 (0,0,0,1)，會被當成在雲裡） */
const BLACK1 = (() => { const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); t.needsUpdate = true; return t; })();
function cloudGate(c: THREE.Vector3, p: THREE.Vector3, base: number, top: number) {
  const lo = Math.min(c.y, p.y), hi = Math.max(c.y, p.y);
  const ov = Math.max(0, Math.min(hi, top) - Math.max(lo, base));
  const dy = Math.abs(p.y - c.y), L = c.distanceTo(p);
  let len: number;
  if (dy < 1) len = c.y > base && c.y < top ? L : 0;
  else len = ov / dy * L;
  return Math.min(1, Math.max(0, len / 4));
}

const TRACE_ON = typeof location !== 'undefined' && /[?&]trace=1/.test(location.search);
const SEQ_COMPILE = typeof location !== 'undefined' && /[?&]seqcompile=1(?:&|$)/.test(location.search);
/** 程式版本簽章：three 的 cacheKey（define 等）＋原始碼長度與雜湊 */
function progSig(r: THREE.WebGLRenderer, m: any): string {
  try {
    const p: any = (r as any).properties.get(m).currentProgram; if (!p) return '';
    const h = (t: string) => { let x = 0; for (let i = 0; i < t.length; i++) x = (x * 31 + t.charCodeAt(i)) | 0; return (x >>> 0).toString(16); };
    return `fs${(m.fragmentShader || '').length}:${h(m.fragmentShader || '')} vs${(m.vertexShader || '').length} ${p.cacheKey}`;
  } catch { return ''; }
}
/** 等 renderer 裡所有程式（KHR_parallel_shader_compile）都編完；沒有這個擴充就直接回來 */
export function waitAllPrograms(r: THREE.WebGLRenderer, maxMs: number): Promise<void> {
  const gl = r.getContext(); if (!gl.getExtension('KHR_parallel_shader_compile')) return Promise.resolve();
  const t0 = performance.now(); let linkChecked = false;
  return new Promise((res) => {
    const tick = () => {
      const ps: any[] = (r.info as any).programs || [];
      if (!linkChecked && performance.now() - t0 > LINK_CHECK_MS) linkChecked = settleByLinkStatus(r);      // 47.11：完成狀態一直沒變的程式改用連結狀態確認（見 Warmup.ts）
      if (gl.isContextLost() || gpuFailure(r)) { console.warn('[vol compileAsync] 顯示卡失敗，不再等'); res(); return; }      // 47.11：顯示卡重啟後舊程式永遠不會回報完成
      let left = 0; for (const p of ps) { try { if (!p.isReady()) left++; } catch { /* 已釋放 */ } }
      if (!left || performance.now() - t0 > maxMs) { if (left) console.warn('[vol compileAsync] programs still compiling', left); res(); return; }
      setTimeout(tick, 10);
    };
    tick();
  });
}
