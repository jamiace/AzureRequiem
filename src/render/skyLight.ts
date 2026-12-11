import * as THREE from 'three';
import { solarLighting } from './AtmosphereCycle';

/**
 * 46.64（導演：「日出跟黃昏，飛機還在用夜晚的光線，有夠不搭」）：天空、地面、機體共用的光照計算（純函式，不碰場景），
 *   WorldView 每幀用它設定日光、天光、環境反射圖、機體補光；test/aclight-test.ts 直接呼叫同一組函式檢查。
 *   全部只由「時刻 → 太陽仰角」（solarLighting）推出來，連續變化，沒有日／夜的開關。
 */

// 第 41.21 版：環境光（大氣漫射）降低兩成、太陽直射光提高兩成；地形與海面的平地亮度另外補償，只有向光／背光的對比變大
export const AMB_K = 0.8, SUN_K = 1.2;
const DEG = Math.PI / 180;
/** 夜晚的天色（環境光、環境反射圖的天空、霧、海…往這些顏色混） */
export const NIGHT_TINT = { top: 0x071227, horizon: 0x192a46, bottom: 0x101b2c, sea: 0x142437, fog: 0x162638, lit: 0x345070 };
/** 夜晚的環境光強度（46.01：0.12 → 0.36） */
export const NIGHT_AMBIENT = 0.36;

export interface SkyPreset {
  top: number; horizon: number; bottom: number; sea: number; fog: number; fogNear: number; fogFar: number;
  sunElev: number; sunAz: number; sunColor: number; sunIntensity: number; ambient: number; envMul: number; rain: number;
  cloud: { lit: number };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const _c1 = new THREE.Color(), _c2 = new THREE.Color(), _c3 = new THREE.Color(), _c4 = new THREE.Color();
// 每幀呼叫：回傳的向量、顏色是共用的暫存物件（呼叫端馬上複製），不配置新物件
const _sun = new THREE.Vector3(), _sol = new THREE.Vector3();
const _L = { sunCol: new THREE.Color(), sunI: 0, hemiSky: new THREE.Color(), hemiGround: new THREE.Color(), hemiI: 0, dim: 1 };
const _moonCol = new THREE.Color(0.55, 0.68, 1.0);

/**
 * 天氣 a → b（mix）與時刻（hour；solarMix = 1 用真實太陽，0 用天氣預設的太陽）混合後的天色與光照參數。
 *   w：交給 WorldView.applyWeatherLighting 的天氣參數（顏色是 sRGB 色碼）
 *   ambDay：天光從夜晚深藍換成白天天色的權重；glow：地平線暖色的權重；dayMix：直射日光的倍數；skyDaylight / nightBase：天空本身的日夜（沒有改）
 */
export function skyBlend<P extends SkyPreset>(a: P, b: P, mix: number, hour: number, solarMix: number) {
  const solar = solarLighting(hour);
  const el = lerp(a.sunElev, b.sunElev, mix) * DEG, az = lerp(a.sunAz, b.sunAz, mix) * DEG;
  const sun = _sun.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el))
    .lerp(_sol.set(solar.x, solar.y, solar.z), solarMix).normalize();
  const dayMix = lerp(1, solar.direct, solarMix), skyDaylight = lerp(1, solar.daylight, solarMix);
  const ambDay = lerp(1, solar.ambDay, solarMix), glow = lerp(1, solar.glow, solarMix);
  const nightBase = solarMix * (1 - solar.daylight);
  const tint = (x: number, y: number, night: number) => _c1.setHex(x).lerp(_c2.setHex(y), mix).lerp(_c2.setHex(night), 1 - ambDay).getHex();
  // 日光顏色：天氣的日光色（45.28 起下午往 #ff995e 混）× 大氣透射（太陽越低越橘紅；solarMix = 0 時不乘）
  _c1.setHex(a.sunColor).lerp(_c2.setHex(b.sunColor), mix).lerp(_c2.setHex(0xff995e), solar.warm * solarMix * 0.85);
  _c1.r *= lerp(1, solar.tint[0], solarMix); _c1.g *= lerp(1, solar.tint[1], solarMix); _c1.b *= lerp(1, solar.tint[2], solarMix);
  const sunColor = _c1.getHex();
  const w: P = {
    ...b,
    top: tint(a.top, b.top, NIGHT_TINT.top), horizon: tint(a.horizon, b.horizon, NIGHT_TINT.horizon),
    bottom: tint(a.bottom, b.bottom, NIGHT_TINT.bottom), sea: tint(a.sea, b.sea, NIGHT_TINT.sea),
    fog: tint(a.fog, b.fog, NIGHT_TINT.fog),
    fogNear: lerp(a.fogNear, b.fogNear, mix), fogFar: lerp(a.fogFar, b.fogFar, mix),
    sunColor,
    sunIntensity: lerp(a.sunIntensity, b.sunIntensity, mix) * dayMix,
    ambient: lerp(NIGHT_AMBIENT, lerp(a.ambient, b.ambient, mix), ambDay),
    envMul: lerp(a.envMul, b.envMul, mix), rain: lerp(a.rain, b.rain, mix),
    cloud: { ...b.cloud, lit: tint(a.cloud.lit, b.cloud.lit, NIGHT_TINT.lit) },
  };
  return { w, sun, solar, sunEl: Math.asin(clamp(sun.y, -1, 1)) / DEG, dayMix, skyDaylight, ambDay, glow, nightBase, envIntensity: 0.78 + ambDay * 0.22 };
}

/**
 * 天光（環境光、環境反射圖地平線）的顏色：太陽低的時候地平線帶日光的色溫（45.28 起環境反射圖就有，最多混 45%）。
 *   46.64：以前這個暖色乘上直射日光（太陽在地平線附近時是 0，日出、黃昏反而沒有暖色），改成乘 glow（太陽 −6° 起出現），
 *   而且環境光（hemi）也用同一個顏色、同一個權重的 60%（環境光是整片天空的平均，天頂還是藍的；以前環境光只有天氣的地平線色往夜晚深藍混）
 */
export const HEMI_GLOW = 0.6;
/**
 * 46.72（導演：06:00、18:00 太陽在地平線上時，地面、市區是深紅橘色，飛機的背光面卻是深藍／紫色，不搭）：
 *   原因：天光（環境光）與環境反射圖的天色在太陽 −6°～+8° 之間依 ambDay 往夜晚深藍（NIGHT_TINT）混——太陽剛好在地平線（0°）時還有 60% 是夜色，
 *   地平線暖色只有 27%；地面的紅橘色主要來自日光色與大氣透視，飛機的背光面只吃天光＋環境反射圖 → 深藍偏紫。
 *   改成：太陽在地平線附近時，天光、環境反射圖再混入「天空散射光」的顏色（暖灰 SCATTER_GREY 混日光色 → 帶粉的橘灰），權重 = glow ×（1 − ambDay），
 *   也就是剛好抵掉往夜色混的那一份：太陽 −6° 以下是 0（夜晚照舊），0° 最大（約 0.6），+7°（06:30／17:30）已經接近 0（白天照舊）。連續、早晚對稱。
 */
export const SCATTER_GREY = 0xc6aca2;
const sstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export function lowSunScatter(sunY: number, glow: number, rain: number): number {
  const el = Math.asin(clamp(sunY, -1, 1)) / DEG;
  return clamp(glow * (1 - sstep(-6, 8, el)), 0, 1) * (1 - 0.8 * rain);
}
/** 天空散射光的顏色（sRGB 色碼）：暖灰往日光色混 45% */
export function scatterColor(w: SkyPreset): number { return _c3.setHex(SCATTER_GREY).lerp(_c2.setHex(w.sunColor), 0.45).getHex(); }
export function skyHorizon(w: SkyPreset, sunY: number, glow: number, k = 0.45): number {
  const low = clamp(1 - sunY / 0.5, 0, 1) * glow * (1 - 0.8 * w.rain);
  const s = lowSunScatter(sunY, glow, w.rain), sc = scatterColor(w);
  return _c1.setHex(w.horizon).lerp(_c2.setHex(w.sunColor), k * low * low).lerp(_c3.setHex(sc), s).getHex();
}

/** 場景的日光與天光（WorldView.applyWeatherLighting 設定給 DirectionalLight、HemisphereLight 的值；顏色是線性色彩） */
export function sceneLights(w: SkyPreset, sunY: number, glow: number) {
  const dim = 1 - 0.3 * w.rain;      // 第 42.12 版（使用者指定）：陰雨天氣的日光與環境光降到 70%
  const L = _L;
  L.sunCol.setHex(w.sunColor).convertSRGBToLinear(); L.sunI = w.sunIntensity * SUN_K * Math.PI * dim;      // r170：光源強度為物理單位，乘 π 才和原本一樣亮
  L.hemiSky.setHex(skyHorizon(w, sunY, glow, 0.45 * HEMI_GLOW)).convertSRGBToLinear(); L.hemiGround.setHex(w.sea).lerp(_c3.setHex(scatterColor(w)).multiplyScalar(0.55), 0.7 * lowSunScatter(sunY, glow, w.rain)).convertSRGBToLinear();      // 46.72：地面的反光也帶散射光的暖色（太陽低時地面是紅橘色）
  L.hemiI = w.ambient * AMB_K * Math.PI * dim; L.dim = dim;
  return L;
}

/**
 * 第 45.22 版：夜裡的直射光改由月亮來。太陽 −6° 以下才開始，−12° 完全換成月光；月亮越低越弱；陰雨被雲擋住大半。
 *   回傳月光的權重 mw、強度（白天直射光的 ground 倍）、顏色（線性）
 */
export function moonLight(sunY: number, moon: { y: number }, solarMix: number, storm: number, ground: number) {
  const sEl = Math.asin(clamp(sunY, -1, 1)) / DEG;
  const tN = clamp((-6 - sEl) / 6, 0, 1), up = clamp((moon.y - 0.01) / 0.2, 0, 1);
  const k = tN * tN * (3 - 2 * tN) * up * up * (3 - 2 * up);
  const mw = k * solarMix * (1 - 0.8 * storm);
  return { tN, up, k, mw, intensity: ground * SUN_K * Math.PI * mw, color: _moonCol };
}

/** 45.28：機體補光 = 天光 × 1.6 ＋ 日光 × 0.4（k 可整體調整）（GltfModels 的 uSkinFill） */
export function skinFill(out: THREE.Color, hemiCol: THREE.Color, hemiI: number, sunCol: THREE.Color, sunI: number, k = 1) {
  return out.copy(hemiCol).multiplyScalar(hemiI * 1.6).add(_c2.copy(sunCol).multiplyScalar(sunI * 0.4)).multiplyScalar(k);
}

/** 環境反射圖（buildSkyEnvironment）的參數：天空頂、地平線（帶日光色溫）、下半部（海）、太陽顏色與強度、天空亮度倍率 */
export function envParams(w: SkyPreset, sunY: number, glow: number) {
  return {
    top: _c4.setHex(scatterColor(w)).lerp(_c3.setHex(w.top), 1 - 0.9 * lowSunScatter(sunY, glow, w.rain)).getHex(), horizon: skyHorizon(w, sunY, glow),      // 46.72：天頂也混散射光（權重 0.9 倍；機體金屬面的反射主要是上半球的天色）
    bottom: _c1.setHex(w.sea).convertSRGBToLinear().multiplyScalar(0.7),
    sunHex: w.sunColor, sunI: Math.min(w.sunIntensity, 1.2), skyMul: w.envMul * (w.rain > 0 ? 0.7 : 1),      // 第 42.12 版：陰雨天的環境反射也 70%
  };
}

/**
 * 46.75（導演：「夜晚飛機太暗，要反射月光；夜裡飛機要比地面亮很多很多」）：只給機體的夜間月光與環境光倍率。
 *   地面、城市、海面不受影響（它們不經過這裡；場景的月光 moonLight 照舊）。機體材質（GltfModels 的 toSkin、座艙玻璃、備用的程序模型）
 *   在著色器裡多一道「機體專用」的直射光（同一套 PBR：漫射＋高光＋亮漆），並把間接光（天光、環境反射圖、uSkinFill）乘 amb。
 *   權重 w 只由太陽仰角連續推出：太陽 +10° 起漸強、−4° 以下完全是夜晚。太陽 +10° 以上 w = 0：白天（08:00～16:00 太陽在 27° 以上）的機體光照和以前完全一樣。
 *   為什麼從 +6° 開始：日落那一刻（太陽 0°）直射日光已經被大氣吃掉大半、月光還沒出來，機體（和地面）是一天裡最暗的時候；
 *   夜裡機體變亮之後，如果只在太陽下山後才補，18:00 → 18:30 會一口氣亮好幾倍。從 +10° 開始補，正好填平日落前後的暗谷。
 *   方向與顏色：太陽 −1° 以上沿太陽那一側、帶日光色（和 46.72 晨昏的暖色一致，不會在日落時把飛機照藍）；
 *   −1°～−8° 之間轉到月亮那一側、冷白略藍的月光色。月亮低或在地平線下時把仰角墊到至少約 24°（機體總有一側受光），全部連續變化。
 *   場景月光 moonLight 還弱（19:00 月出前後、太陽 −6°～−12° 的暮光）時，機體月光多補 lowMoon 倍，補上場景月光少掉的那份：機體整夜亮度幾乎不變。
 *   陰雨被雲擋掉大半。
 */
export const AC_NIGHT = { moon: 3.0, amb: 2.2, lowMoon: 1.6, dim: 0.4, dimDusk: 0.18 };
/**
 * 46.76（導演：「太亮了，降低40%亮度」）：機體的「總受光」（場景直射光＋機體月光＋間接光）整體乘 k：
 *   k = 1 − dimDusk × 平滑(太陽 10°→6°) − (dim − dimDusk) × 平滑(太陽 −1°→−6°)；夜裡（−6° 以下）k = 0.6，剛好是 46.75 的 60%（任何天氣都一樣）。
 *   分兩段是因為 46.75 在日落那一刻（太陽 0°）本來就有個暗谷：一段到底的話 17:30→18:00 會掉 40%；分段後相鄰 30 分鐘都在 25% 以內。
 *   太陽 +10° 以上 k = 1（白天不變）。
 *   著色器：直射光（場景的日光／月光）乘 k（uAcDirK），間接光乘 amb × k，機體月光的顏色乘 k。地面、城市、海面不經過這裡
 */
const _acMoonCol = new THREE.Color(0.78, 0.87, 1.0);      // 冷白、略帶藍（線性）
const _acOut = { w: 0, dir: new THREE.Vector3(0, 1, 0), col: new THREE.Color(0, 0, 0), amb: 1, dirK: 1 };
const _acSun = new THREE.Vector3(), _acCol = new THREE.Color();
/** sun：太陽方向；sunHex：日光色碼（sRGB，skyBlend 的 w.sunColor）；moon：月亮方向 */
export function aircraftNight(sun: { x: number; y: number; z: number }, sunHex: number, moon: { x: number; y: number; z: number }, solarMix: number, storm: number) {
  const sEl = Math.asin(clamp(sun.y, -1, 1)) / DEG;
  const w = sstep(10, -4, sEl) * clamp(solarMix, 0, 1) * (1 - 0.6 * clamp(storm, 0, 1));
  const f = sstep(-1, -8, sEl);      // 0：太陽那側、日光色；1：月亮那側、月光色
  const o = _acOut;
  o.w = w;
  o.dir.set(moon.x, Math.max(moon.y, 0.42), moon.z).normalize().multiplyScalar(f)
    .add(_acSun.set(sun.x, Math.max(sun.y, 0.42), sun.z).normalize().multiplyScalar(1 - f)).normalize();
  const tN = clamp((-6 - sEl) / 6, 0, 1), up = clamp((moon.y - 0.01) / 0.2, 0, 1), sceneK = tN * tN * (3 - 2 * tN) * up * up * (3 - 2 * up);      // = moonLight 的 k（場景月光的權重）
  _acCol.setHex(sunHex).convertSRGBToLinear(); _acCol.multiplyScalar(0.86 / Math.max(0.05, 0.2126 * _acCol.r + 0.7152 * _acCol.g + 0.0722 * _acCol.b));      // 日光色調成和月光色同樣的亮度
  const k = 1 - (AC_NIGHT.dimDusk * sstep(10, 6, sEl) + (AC_NIGHT.dim - AC_NIGHT.dimDusk) * sstep(-1, -6, sEl)) * clamp(solarMix, 0, 1);      // 46.76：總受光 × k
  o.col.copy(_acCol).lerp(_acMoonCol, f).multiplyScalar((AC_NIGHT.moon + AC_NIGHT.lowMoon * (1 - sceneK) * f) * w * k);
  o.amb = (1 + AC_NIGHT.amb * w) * k; o.dirK = k;
  return o;
}
