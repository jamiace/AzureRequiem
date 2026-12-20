import { CRATER_GLSL } from '../world/nukeCrater';
import { F32 } from './f32';
import { gpuPass } from './GpuCapture';
import { BLAST_BRIGHTNESS, BLAST_LIGHT, BLAST_LIGHT_GLSL, HORIZON_GLSL } from './BlastLight';
import { loadNightGalaxy, NIGHT_SKY, NIGHT_SKY_GLSL } from './NightSky';
import { solarLighting } from './AtmosphereCycle';
import { SKY_MOOD } from './skyMood';
import { skyBlend, sceneLights, moonLight, skinFill, envParams, aircraftNight, AMB_K, SUN_K, type SkyPreset } from './skyLight';
import type { WeatherId } from './AtmosphereCycle';
import * as THREE from 'three';
import { SKIN_FILL, AC_NIGHT_U } from './GltfModels';
import { LOD_T } from './lodFade';
import { islandHeightGrid, ISLANDS, ISLAND_EXTENT, islandCoast, terrainHeight, terrainHeightSigned, visualHeight, Island, terrainMap, D03, D03_FINE_BOX, d03Cover } from '../world/terrain';
import { mulberry32, DEG, clamp, lerp, damp } from '../core/math';
import { CloudField, CloudSpec } from './Clouds';
import { Rain } from './Rain';
import { Water } from 'three/examples/jsm/objects/Water.js';
import { LINEAR_OUT, FX_CLOUD, CLOUD_SH, CLOUD_SH_GLSL } from './linear';
import { SEA_PL, SEA_PL_GLSL, packSeaLights } from './SeaLights';
import { CityBuildings, PORT_TOP, VIADUCT_TOP, VIADUCT_NEAR } from './Buildings';
import { Port03 } from './Port03';
import { Viaducts } from './Viaducts';
import { TreeField, TREE_PIX } from './TreeField';
import { TREE_BURN, BURN_GROUND_GLSL, BURN_WATER_GLSL, burnGroundPatch, burnUniforms } from '../world/treeBurn';
import { D03_LAYER_MEAN, D03_LAYER_SIZE } from '../world/d03Layers';
import d03AlbedoJpg from '../../assets/terrain/d03/albedo.jpg';
import d03NormalJpg from '../../assets/terrain/d03/normal.jpg';
import { D03_GEO_GLSL, d03GeoUniforms, U_D3LAMP, d03LampForHour, d03BldLightsForHour, loadD03GeoTextures, loadD03FarTextures, U_D3FS, U_D3FC, D03_FAR_HALF, D03_LOADING, U_D3DB, U_RTON, RT_READY, U_D3G, D3G_READY } from './d03Tex';
import { d03GroundRegister, d03GroundReset, d03GroundY } from './d03Ground';
import { D03_LMK } from '../world/d03Landmarks';
import { d03Far, d03Coast, d03Struct } from '../world/d03Geo';
import { OuterTerrain } from './OuterTerrain';
import { OuterRoads, loadRoadLines } from './OuterRoads';
import { mainPressGrid, mainGradeGrid } from '../world/d03MainProfile';
import { Airports03 } from './Airports03';
import { SportsFields03, loadSports } from './SportsFields03';
import { traceMark } from '../debug/FrameTrace';
import { compileBoth } from './Warmup';
import { SLICE } from './slice';
import { perfRun } from '../world/perfLog';
import { loadD03Outer, OUTER_LOAD } from '../world/d03Outer';
import { ZB2 } from '../world/zoneFlags';
import { OuterCoastWalls } from './OuterCoastWalls';
import { SEA_MASK_GLSL, seaMaskUniforms, U_SEAMASK, RIVER_TINT_GLSL, riverTintUniforms } from './seaMask';
import { freeGroupAfterUpload, freeOnFirstRender, freeGeoAfterUpload } from './freeCpu';
import { Ports03 } from './Ports03';
import { Keelung03 } from './Keelung03';
import { HsinchuDome03 } from './HsinchuDome03';
import { Reservoirs03, U_SEA_COL, U_RIV_COL, RIV_BODY_V } from './Reservoirs03';
import { BodyWater03 } from './BodyWater03';
import { loadD03Wlev, wlevAt } from '../world/d03Wlev';
import { Shimen03 } from './Shimen03';
import { FEITSUI_R } from '../world/d03Feitsui';
import { KEELUNG_R } from '../world/d03Keelung';
import { HSINCHU_R } from '../world/d03Hsinchu';
import { HC_OV } from './d03HsinchuPhotos';
import { KL_OV } from './d03KeelungPhotos';
import { SH_OV } from './d03ShimenPhotos';
import { SHIMEN_R } from '../world/d03Shimen';
import { FT_OV } from './d03FeitsuiPhotos';
import { ShimenStructs03 } from './ShimenStructs03';
import { photoStreamUpdate } from './d03PhotoStream';
/** 第 45.20 版：海面月光的倍率（可在主控台調） */
export const MOON_SEA = { value: 1 };
/**
 * 第 45.35 版（手機診斷：使用者回報手機上第三關地面全黑，雲端的軟體顯示卡重現不了）：網址加 ?diag=1 時，地面可以逐項切換輸出，看是哪一步變黑。
 *   0 正常、1 底色（光照前）、2 第三關衛星／道路底色（d3Base）、3 法線、4 直射光、5 環境光、6 數值檢查（紅 = NaN／無限大、綠 = 全黑、灰 = 正常）
 */
export const U_DIAG = { value: 0 };
try { const q = new URLSearchParams(location.search); if (q.get('gndlod') !== '1') (window as any).__gndLod0 = true; /* 46.39：遠處粗格 LOD 預設關（ROG ab39b：省不到東西，地平線還多露出一排建築），?gndlod=1 才開 */ } catch { /* 非瀏覽器 */ }
/** 第 45.22 版：夜裡月光照地面、海面、機體的強度（白天直射光的倍數，可在主控台調）【提案】 */
export const MOON_GROUND = { value: 0.24 };      // 46.01（使用者：夜晚太暗，月光＋環境光從白天的 1/12 調到 3/12）：0.08 → 0.24
import { CURV_GLSL } from '../core/three-setup';
import { SMOKE_LIGHT } from './Effects';
import waterNormalJpg from '../../assets/sea/water_normal.jpg';
import sandDiffJpg from '../../assets/terrain/sand_diff.jpg';
import sandNorJpg from '../../assets/terrain/sand_nor.jpg';
import grassDiffJpg from '../../assets/terrain/grass_diff.jpg';
import grassNorJpg from '../../assets/terrain/grass_nor.jpg';
import rockDiffJpg from '../../assets/terrain/rock_diff.jpg';
import rockNorJpg from '../../assets/terrain/rock_nor.jpg';

interface WeatherPreset extends SkyPreset {
  top: number; horizon: number; bottom: number; sea: number; fog: number; fogNear: number; fogFar: number;
  sunElev: number; sunAz: number; sunColor: number; sunIntensity: number; ambient: number;
  /** 天空環境光（機體反射的天空）的亮度倍率：越低，背光面越暗 */
  envMul: number;
  cloud: CloudSpec;
  rain: number;
}
/**
 * 天候：
 *   向光／背光：晴天、黃昏的直射陽光強、環境光弱，背光面明顯變暗；陰天、雨天以散射光為主，差異小。
 *   第 40.7 版：受光面與背光面的亮度比再拉大 30%（直射光加強、環境光與天空反光減弱；平地在陽光下的亮度不變），
 *   遠景的霧往後推（看起來不那麼霧）。
 *   雲層：晴天、黃昏集中在 9,000～12,000 ft；陰天 5,000～8,000 ft；雨天 2,700～6,000 ft。其他高度也有零星的雲。
 */
const AO_DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
/** 46.39：地面網格的各級精細度（索引）與切換距離 */
type GroundLods = { idx: THREE.BufferAttribute[]; dist: number[] };
/**
 * 46.39（效能）：第三關 72 m 粗格（每塊 14.4 km、200×200 格）在遠處用較粗的索引（同一份頂點，只換三角形）。
 *   s×s 格一組（s = 2、4）：整組三角形都在（沒被海面、細格範圍裁掉）而且不在這塊的外框上 → 從中心點拉扇形到四邊；
 *   其他組（外框、海岸、細格邊）保留原本的三角形。扇形靠著「保留原樣」那組的那一邊用全部的邊上頂點，所以沒有 T 形裂縫；
 *   外框一律原樣，和隔壁塊（不管在哪一級）完全接得上。
 *   換級距離：至少 s=2 20 km、s=4 45 km（頂點色、地表權重在那個距離小於約 2 像素），而且被省掉的頂點離扇形平面的最大高度差
 *   在畫面上要小於約 0.5 像素（距離 > 高度差 × 3000）：山脊輪廓不會跳動。
 */
function* buildGroundLods(pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, seg: number, cellK: Uint8Array, tick: () => boolean): Generator<void, GroundLods | null, void> {
  const W1 = seg + 1, out: GroundLods = { idx: [null!], dist: [0] };      // 第 0 級＝原本的索引（呼叫端填）
  for (const [s, dmin] of [[2, 20000], [4, 45000]] as [number, number][]) {
    if (seg % s) break;
    const nb = seg / s, typ = new Uint8Array(nb * nb);      // 0 空、1 原樣、2 扇形
    for (let bz = 0; bz < nb; bz++) for (let bx = 0; bx < nb; bx++) {
      let n = 0; for (let z = 0; z < s; z++) for (let x = 0; x < s; x++) { const q = cellK[(bz * s + z) * seg + bx * s + x]; n += (q & 1) + (q >> 1); }
      typ[bz * nb + bx] = n === 0 ? 0 : n === 2 * s * s && bx > 0 && bz > 0 && bx < nb - 1 && bz < nb - 1 ? 2 : 1;
    }
    const ix: number[] = []; let err = 0, nFan = 0;
    const y = (i: number) => pos.getY(i), px = (i: number) => pos.getX(i), pz = (i: number) => pos.getZ(i);
    const tri = (a: number, b: number, c: number) => {
      const cr = (px(b) - px(a)) * (pz(c) - pz(a)) - (pz(b) - pz(a)) * (px(c) - px(a));
      if (cr > 0) ix.push(a, c, b); else ix.push(a, b, c);      // 和 PlaneGeometry 原本的繞向一致（從上面看順時針，cr < 0）
    };
    for (let bz = 0; bz < nb; bz++) for (let bx = 0; bx < nb; bx++) {
      if (tick()) yield;
      const t = typ[bz * nb + bx]; if (!t) continue;
      const x0 = bx * s, z0 = bz * s;
      if (t === 1) {
        for (let z = 0; z < s; z++) for (let x = 0; x < s; x++) {
          const cz = z0 + z, cx = x0 + x, k = cellK[cz * seg + cx]; if (!k) continue;
          const a = cz * W1 + cx, b = a + W1, c = b + 1, d = a + 1;
          if (k & 1) ix.push(a, b, d);      // cellK：第 1 位＝這格的第一個三角形有留、第 2 位＝第二個
          if (k & 2) ix.push(b, c, d);
        }
        continue;
      }
      nFan++;
      const C = (z0 + s / 2) * W1 + x0 + s / 2;
      const c00 = z0 * W1 + x0, c10 = c00 + s, c01 = (z0 + s) * W1 + x0, c11 = c01 + s;
      for (let z = 0; z <= s; z++) for (let x = 0; x <= s; x++) {
        const u = x / s, w = z / s, i = (z0 + z) * W1 + x0 + x;
        const bl = (y(c00) * (1 - u) + y(c10) * u) * (1 - w) + (y(c01) * (1 - u) + y(c11) * u) * w;
        err = Math.max(err, Math.abs(y(i) - bl));
      }
      // 四邊：鄰組是「原樣」就用整條邊的頂點，否則只用兩端
      const side = (nbT: number, pts: number[]) => { if (nbT === 1) for (let k = 0; k < pts.length - 1; k++) tri(C, pts[k], pts[k + 1]); else tri(C, pts[0], pts[pts.length - 1]); };
      const row = (z: number) => { const r: number[] = []; for (let x = 0; x <= s; x++) r.push((z0 + z) * W1 + x0 + x); return r; };
      const col = (x: number) => { const r: number[] = []; for (let z = 0; z <= s; z++) r.push((z0 + z) * W1 + x0 + x); return r; };
      side(typ[(bz - 1) * nb + bx], row(0)); side(typ[(bz + 1) * nb + bx], row(s));
      side(typ[bz * nb + bx - 1], col(0)); side(typ[bz * nb + bx + 1], col(s));
    }
    if (!nFan) break;
    out.idx.push(new THREE.BufferAttribute(new Uint32Array(ix), 1));
    out.dist.push(Math.max(dmin, err * 3000, out.dist[out.dist.length - 1] * 1.5));
  }
  return out.idx.length > 1 ? out : null;
}
const WEATHER: Record<string, WeatherPreset> = {
  clear:  { top: 0x2a66c8, horizon: 0xb9d6ee, bottom: 0x8fb4d2, sea: 0x1d5682, fog: 0xb4d0e8, fogNear: 14000, fogFar: 110000, sunElev: 52, sunAz: 140, sunColor: 0xfff4e0, sunIntensity: 1.78, ambient: 0.215, envMul: 0.35, rain: 0,
    cloud: { baseFt: 9000, topFt: 12000, clusters: 210, deck: 150, baseDeck: 0, sparse: 45, cirrus: 46, lit: 0xffffff, shadow: 0x8d9bb0, silver: 0.7, alpha: 0.92 } },
  cloudy: { top: 0x587aa6, horizon: 0xc8d2dc, bottom: 0x9aa8b6, sea: 0x2a5874, fog: 0xc0cbd6, fogNear: 7000, fogFar: 68000, sunElev: 45, sunAz: 150, sunColor: 0xf2f0ea, sunIntensity: 1.07, ambient: 0.523, envMul: 0.7, rain: 0,
    cloud: { baseFt: 5000, topFt: 8000, clusters: 330, deck: 230, baseDeck: 170, sparse: 60, cirrus: 20, lit: 0xf4f6f8, shadow: 0xa4adb8, silver: 0.25, alpha: 0.94 } },
  dusk:   { top: 0x26305c, horizon: 0xf2a25e, bottom: 0x8a5a50, sea: 0x5a6b8c, fog: 0xd89a6e, fogNear: 9000, fogFar: 80000, sunElev: 7, sunAz: 250, sunColor: 0xffa860, sunIntensity: 2.04, ambient: 0.246, envMul: 0.35, rain: 0,
    cloud: { baseFt: 9000, topFt: 12000, clusters: 180, deck: 120, baseDeck: 0, sparse: 40, cirrus: 40, lit: 0xffc490, shadow: 0x5e5470, silver: 0.9, alpha: 0.9 } },
  storm:  { top: 0x454f5a, horizon: 0x8c969e, bottom: 0x626c74, sea: 0x2b3c47, fog: 0x87919a, fogNear: 2200, fogFar: 30000, sunElev: 40, sunAz: 120, sunColor: 0xcfd6dc, sunIntensity: 0.884, ambient: 0.677,      /* 第 45.03 版（使用者指定）：陰雨太陽 +20%（0.737）、環境光 +10%（0.615） */  envMul: 0.77, rain: 1,
    cloud: { baseFt: 2700, topFt: 6000, clusters: 360, deck: 280, baseDeck: 300, sparse: 50, cirrus: 0, lit: 0xb4bcc4, shadow: 0x6c747c, silver: 0.05, alpha: 0.96 } },
};

/** 原本（第 38 版）各天候「平地在陽光下」的亮度：環境光 + 直射光 × sin(太陽仰角) */
const REF_FLAT: Record<string, number> = { clear: 1.408, cloudy: 1.266, dusk: 0.6425, storm: 1.104 };

function noiseTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  return t;
}

/** 場景：天空、海面、島嶼與山脈、雲層、日照與遠景霧化 */
/**
 * 環境反射貼圖：在 CPU 上算一張等距長方投影的天空（高動態範圍，以 RGBE 格式儲存），再交給 PMREM 預先模糊。
 * 不依賴顯示卡的浮點貼圖支援。top／horizon 是 sRGB 色碼，bottom 是線性色彩。
 */
/**
 * 45.62（實機剖析：第三關開場 1.3 秒那一格 136 ms，其中 40 ms 是重新編譯著色器）：第三關的時間和現實一樣走，太陽一動就重畫環境反射圖。
 *   以前每次都新建一個 PMREMGenerator、用完 dispose()——它的模糊著色器跟著被刪掉，下一次又要重新編譯、重新配置緩衝。
 *   現在整個遊戲共用一個產生器（著色器只編一次）、天空的半精度貼圖與輸出的緩衝都重複使用（不再每次配置新的顯示卡記憶體）
 */
const _pmGen = new WeakMap<THREE.WebGLRenderer, THREE.PMREMGenerator>(); let _envSrc: THREE.DataTexture | null = null;
export function buildSkyEnvironment(renderer: THREE.WebGLRenderer, topHex: number, horizonHex: number, bot: THREE.Color, sd: THREE.Vector3, sunHex: number, sunIntensity: number, skyMul = 1, reuse: THREE.WebGLRenderTarget | null = null): THREE.WebGLRenderTarget {
  const lin = (h: number) => new THREE.Color(h).convertSRGBToLinear();
  const top = lin(topHex), hor = lin(horizonHex), sun = lin(sunHex).multiplyScalar(sunIntensity);
  const W = 256, H = 128, data = (_envSrc ? _envSrc.image.data : new Uint16Array(W * H * 4)) as Uint16Array, c = new THREE.Color(), t = new THREE.Color();
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const phi = ((i + 0.5) / W - 0.5) * Math.PI * 2, th = ((j + 0.5) / H - 0.5) * Math.PI;
    const dx = Math.cos(th) * Math.cos(phi), dy = Math.sin(th), dz = Math.cos(th) * Math.sin(phi);
    c.copy(hor).lerp(top, Math.pow(Math.max(dy, 0), 0.5));
    if (dy < 0.02) c.lerp(bot, Math.min(1, (0.02 - dy) / 0.14));
    c.multiplyScalar(skyMul);      // 天空散射光的強度（晴天低：背光面較暗；太陽本身的反光不受影響）
    const s2 = Math.max(0, dx * sd.x + dy * sd.y + dz * sd.z);
    c.add(t.copy(sun).multiplyScalar(Math.pow(s2, 600) * 60 + Math.pow(s2, 24) * 0.5));
    // 半精度浮點：可存超過 1 的亮度（太陽）
    const o = (j * W + i) * 4, hf = THREE.DataUtils.toHalfFloat;
    data[o] = hf(Math.min(c.r, 60000)); data[o + 1] = hf(Math.min(c.g, 60000)); data[o + 2] = hf(Math.min(c.b, 60000)); data[o + 3] = hf(1);
  }
  let tex = _envSrc;
  if (!tex) {
    tex = _envSrc = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.colorSpace = THREE.LinearSRGBColorSpace; tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.flipY = false; tex.generateMipmaps = false;
  }
  tex.needsUpdate = true;
  let pm = _pmGen.get(renderer);
  if (!pm) { pm = new THREE.PMREMGenerator(renderer); _pmGen.set(renderer, pm); reuse = null; }      // 第一次：讓它配置自己的緩衝與模糊著色器
  return pm.fromEquirectangular(tex, reuse);
}

// ---------------------------------------------------------------- 逐像素的海岸線（第 41.13 版）
// 地形網格 46 公尺一格，海岸線是三角形和水面的交線，只能是一格一段的直線（近看就是三角形的鋸齒）。
// 鏡頭 1.8 公里內，改在每個像素用島嶼高度資料（貼圖、雙三次 B-spline 取樣，平滑連續）判斷是陸地還是海：
//   地形：低於浪花平面（0.5 公尺）的像素丟掉，露出底下的海面；為了讓網格一定蓋得到平滑的海岸線，淺水處的頂點在近處稍微抬到水面上（抬起的部分正好都會被丟掉）
//   浪花：離岸距離也用同一個逐像素高度，浪花的邊緣和海岸線完全吻合
const COAST_NEAR = 1800.0;
/** 45.98：本機測試用（?urbdbg=1）：市區鋪面遮罩畫成洋紅色 */
const URB_DBG = typeof location !== 'undefined' && (location.hostname === '127.0.0.1' || location.hostname === 'localhost') && /[?&]urbdbg=1/.test(location.search);
const HM_GLSL = `uniform sampler2D uHM; uniform vec4 uHMx;      // 島中心 x、z，高度圖半寬 b，格數 n
vec4 hmCubicW(float v) { vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v; vec4 s = n * n * n; float x = s.x, y = s.y - 4.0 * s.x, z = s.z - 4.0 * s.y + 6.0 * s.x; return vec4(x, y, z, 6.0 - x - y - z) * (1.0 / 6.0); }
float hmRaw(vec2 wxz) {
  float n = uHMx.w;
  vec2 f = (wxz - uHMx.xy + uHMx.z) / (2.0 * uHMx.z) * (n - 1.0);
  if (f.x < 1.0 || f.y < 1.0 || f.x > n - 2.0 || f.y > n - 2.0) return -60.0;
  vec2 tc = f; vec2 fxy = fract(tc); tc -= fxy;
  vec4 xc = hmCubicW(fxy.x), yc = hmCubicW(fxy.y);
  vec4 c = tc.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 sw = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 off = (c + vec4(xc.yw, yc.yw) / sw) / n;
  float s0 = texture2D(uHM, off.xz).r, s1 = texture2D(uHM, off.yz).r, s2 = texture2D(uHM, off.xw).r, s3 = texture2D(uHM, off.yw).r;
  float sx = sw.x / (sw.x + sw.y), sy = sw.z / (sw.z + sw.w);
  return mix(mix(s3, s2, sx), mix(s1, s0, sx), sy);
}
float hmVis(float h) { if (h < 0.0) return max(-120.0, 1.5 + h * 1.6); float t = min(1.0, h / 8.0); return h + 1.5 + 12.5 * t * t * (3.0 - 2.0 * t); }
`;
const hmTexCache = new Map<number, THREE.DataTexture>();
/** 第 44.07 版：黑畫面裡釋放用（地形高度圖的顯示卡副本、地表貼圖） */
export function shaderOnlyTerrainTextures(w?: { terrainTexList(): THREE.Texture[] }): THREE.Texture[] { return [...hmTexCache.values(), ...(w ? w.terrainTexList() : [])]; }
/** 第 45.25 版：第三關港口細格的正方形高度圖（逐像素海岸線用；細格範圍外的部分取粗格） */
function d03FineGrid(): { data: Float32Array; n: number; b: number; x: number; z: number } {
  const F = D03.fine, n = F.nx, b = (n - 1) * F.step / 2, x = F.x0 + b, z = F.z0 + b, data = new Float32Array(n * n);
  for (let iz = 0; iz < n; iz++) for (let ix = 0; ix < n; ix++) data[iz * n + ix] = terrainHeightSigned(F.x0 + ix * F.step, F.z0 + iz * F.step);
  return { data, n, b, x, z };
}
/** 第 45.28 版：海面著色器用的高度圖也要壓深河口的孤立淺點（見 d3Deep） */
function hmDeep(h: number, k: number, n: number, cx: number, cz: number, b: number): number {
  const ix = k % n, iz = Math.floor(k / n);
  return d3Deep(cx - b + ix / (n - 1) * 2 * b, cz - b + iz / (n - 1) * 2 * b, h);
}
function islandHMTexture(i: number): { tex: THREE.DataTexture; x: THREE.Vector4 } | null {
  if (i === -2) {
    const fg = d03FineGrid();
    let t = hmTexCache.get(-2);
    if (!t) {
      const half = new Uint16Array(fg.data.length);
      for (let k = 0; k < half.length; k++) half[k] = THREE.DataUtils.toHalfFloat(hmDeep(fg.data[k], k, fg.n, fg.x, fg.z, fg.b));
      t = new THREE.DataTexture(half, fg.n, fg.n, THREE.RedFormat, THREE.HalfFloatType);
      t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = false; t.needsUpdate = true;
      hmTexCache.set(-2, t);
    }
    return { tex: t, x: new THREE.Vector4(fg.x, fg.z, fg.b, fg.n) };
  }
  const g = islandHeightGrid(i); if (!g) return null;
  let t = hmTexCache.get(i);
  if (!t) {
    const half = new Uint16Array(g.data.length);
    for (let k = 0; k < half.length; k++) half[k] = THREE.DataUtils.toHalfFloat(hmDeep(g.data[k], k, g.n, ISLANDS[i].x, ISLANDS[i].z, g.b));
    t = new THREE.DataTexture(half, g.n, g.n, THREE.RedFormat, THREE.HalfFloatType);
    t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = false; t.needsUpdate = true;
    hmTexCache.set(i, t);
  }
  return { tex: t, x: new THREE.Vector4(ISLANDS[i].x, ISLANDS[i].z, g.b, g.n) };
}

// ---------------------------------------------------------------- 樹的外形（第 41.12 版）
const TREE_TILE = 2500, TREE_NEAR = 2800, TREE_NEAR_ALT = 4000;
/**
 * 第 42.97 版：中遠距離的樹閃爍（使用者回報）。遠處的樹是 7～15 公尺寬的錐體，十公里外在 1080p 畫面上不到一個像素，
 *   每棵畫不畫得出來取決於落在像素的哪個位置，鏡頭一動就一閃一閃。改成：樹在畫面上小於 2 像素寬時（1080p 約 4.6 公里外，細緻樹的範圍之外），錐體逐漸縮小消失，
 *   同時地形依「這裡實際種了多少樹、什麼顏色」漸漸染成同樣的樹冠色；小於 1 像素時（1080p 約 9 公里外）完全由地形顯示。
 *   遠看林地的顏色與深淺不變，只是從幾千個次像素的錐體換成穩定的地表顏色。
 *   GLSL：treeFade(距離) = 0（近，畫錐體）～ 1（遠，畫地表樹冠色）；FOREST_PX = 每公尺在畫面上幾個像素 × 1 公尺距離（每幀更新）
 */
const TREE_FADE_GLSL = `uniform float uTreePx;
float treeFade(float dist) { float px = 10.0 * uTreePx / max(dist, 1.0); return 1.0 - smoothstep(1.0, 2.0, px); }
`;
const TREE_PX = { value: 900.0 };
/** 第三關的沙洲、河灘：淡水河口的沙是灰褐色，不是沙灘材質原本的橘黃（頂點色用這個，近看的貼圖紋理照舊） */
const D03_SAND_TINT = [0.3, 0.27, 0.21];
/** 樹冠在地表上的顏色比樹本身暗一點：錐體側面受光比朝上的地面少，林子裡彼此也有陰影 */
const CANOPY_SHADE = 0.78;      // 樹的細緻度區塊大小、細緻樹的範圍、鏡頭高度上限
// 單位大小：高 1、寬約 1（實例化時再縮放）。頂點色：樹冠下緣與內側暗、尖端與外側亮（自我遮蔽），樹幹是褐色。
// 樹葉的法線往「從樹冠中心往外」偏：受光柔和，不會一面一面的。
function treeHash(i: number) { const h = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return h - Math.floor(h); }
function finishTree(parts: { pos: number[]; nor: number[]; col: number[]; uv: number[] }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(parts.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(parts.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(parts.col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(parts.uv, 2));
  g.computeBoundingSphere();
  return g;
}
type TreeParts = { pos: number[]; nor: number[]; col: number[]; uv: number[] };
// 葉片貼圖集（第 41.14 版）：左 = 冷杉的枝條（一根枝幹兩側長滿針葉），右 = 闊葉的葉叢（一群卵形葉片），下方一條 = 樹皮。
// 貼圖是淺灰綠的明暗，實際的綠色由每棵樹的顏色相乘（同一張貼圖可以有深淺不同的樹）。
const ATLAS_LEAF_V = 0.875;      // 葉片區域的上界（v = 0～0.875），樹皮在 0.875～1
let foliageTex: THREE.Texture | null = null;
function foliageTexture(): THREE.Texture {
  if (foliageTex) return foliageTex;
  const W = 1024, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!, r = mulberry32(4242);
  const LH = H * ATLAS_LEAF_V;
  // ---- 冷杉枝條：從左（樹幹）往右（枝尖）；兩側斜長的細針葉，越往枝尖越短
  const branch = (y0: number, len: number, wid: number) => {
    for (let k = 0; k < 2200; k++) {
      const t = r(), bx = 8 + t * len, by = y0 + Math.sin(t * 3) * 4;
      const side = r() < 0.5 ? -1 : 1, nl = wid * (1 - 0.75 * t) * (0.5 + 0.5 * r());
      const ang = side * (0.6 + 0.5 * r()), ex = bx + Math.cos(ang) * nl * 0.6 + nl * 0.4, ey = by + Math.sin(ang) * nl;
      const v = 150 + Math.floor(r() * 105);
      x.strokeStyle = `rgb(${v * 0.82 | 0},${v},${v * 0.8 | 0})`; x.lineWidth = 1.8 + r() * 2.2;
      x.beginPath(); x.moveTo(bx, by); x.lineTo(ex, ey); x.stroke();
    }
    x.strokeStyle = 'rgb(90,80,60)'; x.lineWidth = 3; x.beginPath(); x.moveTo(4, y0); x.lineTo(8 + len, y0); x.stroke();
  };
  branch(LH * 0.5, 470, LH * 0.42);
  // ---- 闊葉葉叢：圓形範圍裡上百片卵形葉片，外圈較稀疏；上面亮、下面暗
  const cx = 768, cy = LH / 2, R = LH * 0.46;
  for (let k = 0; k < 1400; k++) {
    const a = r() * 6.283, d = Math.sqrt(r()) * R;
    if (d > R * 0.8 && r() < 0.5) continue;
    const lx = cx + Math.cos(a) * d, ly = cy + Math.sin(a) * d;
    const sh = 0.55 + 0.45 * (1 - (ly - (cy - R)) / (2 * R)), v = (120 + r() * 135) * sh;
    x.fillStyle = `rgb(${v * 0.85 | 0},${v | 0},${v * 0.72 | 0})`;
    x.save(); x.translate(lx, ly); x.rotate(r() * 6.283); x.beginPath(); x.ellipse(0, 0, 9 + r() * 7, 4 + r() * 3, 0, 0, 6.283); x.fill(); x.restore();
  }
  // ---- 樹皮
  for (let i = 0; i < W; i += 2) { const v = 70 + r() * 50; x.fillStyle = `rgb(${v | 0},${v * 0.8 | 0},${v * 0.6 | 0})`; x.fillRect(i, LH, 2, H - LH); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.flipY = false;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  return (foliageTex = t);
}
// 卡片：中心 o、兩個邊向量 a（u 方向）、b（v 方向）；uv 範圍 [u0,u1]×[v0,v1]；法線用 nfn(頂點位置)
function card(P: TreeParts, o: number[], a: number[], b: number[], u0: number, u1: number, v0: number, v1: number, nfn: (p: number[]) => number[], shade: (p: number[]) => number) {
  const q = [[-0.5, -0.5, u0, v0], [0.5, -0.5, u1, v0], [0.5, 0.5, u1, v1], [-0.5, 0.5, u0, v1]];
  const vs = q.map(([s, t, u, v]) => ({ p: [o[0] + a[0] * s + b[0] * t, o[1] + a[1] * s + b[1] * t, o[2] + a[2] * s + b[2] * t], u, v }));
  for (const k of [0, 1, 2, 0, 2, 3]) {
    const V = vs[k]; P.pos.push(V.p[0], V.p[1], V.p[2]); const n = nfn(V.p); P.nor.push(n[0], n[1], n[2]);
    const c = shade(V.p); P.col.push(c, c, c); P.uv.push(V.u, V.v);
  }
}
function addTrunk(P: TreeParts, h: number, r: number) {
  const seg = 3;
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const v = [[c0 * r, 0, s0 * r, 0, 1], [c1 * r, 0, s1 * r, 0.1, 1], [c1 * r * 0.6, h, s1 * r * 0.6, 0.1, ATLAS_LEAF_V + 0.01], [c0 * r, 0, s0 * r, 0, 1], [c1 * r * 0.6, h, s1 * r * 0.6, 0.1, ATLAS_LEAF_V + 0.01], [c0 * r * 0.6, h, s0 * r * 0.6, 0, ATLAS_LEAF_V + 0.01]];
    for (const q of v) { P.pos.push(q[0], q[1], q[2]); const l = Math.hypot(q[0], q[2]) || 1; P.nor.push(q[0] / l, 0, q[2] / l); P.col.push(1.6, 1.4, 1.2); P.uv.push(q[3], q[4]); }
  }
}
/** 冷杉（第 41.14 版改成貼圖枝條）：七層、每層 7 根往外下垂的枝條卡片，越往上越短；頂端兩片交叉的直立卡片 */
function coniferGeometry(): THREE.BufferGeometry {
  const P: TreeParts = { pos: [], nor: [], col: [], uv: [] };
  addTrunk(P, 0.35, 0.03);
  const tiers = 8, per = 8;
  const nfn = (p: number[]) => { const l = Math.hypot(p[0], (p[1] - 0.45) * 0.5, p[2]) || 1; return [p[0] / l, 0.35 + (p[1] - 0.45) * 0.5 / l, p[2] / l]; };
  const shade = (p: number[]) => 0.55 + 0.6 * Math.min(1, Math.hypot(p[0], p[2]) / 0.3) * 0.5 + 0.35 * p[1];
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1), y = 0.14 + f * 0.72, R = 0.46 * (1 - f * 0.82) + 0.04;
    for (let i = 0; i < per; i++) {
      const a = (i / per) * Math.PI * 2 + t * 0.9 + treeHash(t * 11 + i) * 0.5;
      const dx = Math.cos(a), dz = Math.sin(a), droop = 0.1 + 0.08 * (1 - f);
      // 枝條：從樹幹（u 0）往外到枝尖（u 0.47），中間微微下垂；寬度方向水平、略為上翹
      const len = R * (0.85 + 0.3 * treeHash(t * 7 + i * 3));
      const o = [dx * len * 0.5, y - droop * 0.5, dz * len * 0.5];
      card(P, o, [dx * len, -droop, dz * len], [-dz * len * 0.95, len * 0.15, dx * len * 0.95], 0.0, 0.47, 0.0, ATLAS_LEAF_V, nfn, shade);
    }
  }
  for (const a of [0, Math.PI / 2]) {      // 頂端
    const dx = Math.cos(a), dz = Math.sin(a);
    card(P, [0, 0.9, 0], [0, 0.22, 0], [dx * 0.14, 0, dz * 0.14], 0.0, 0.47, 0.0, ATLAS_LEAF_V, nfn, () => 1.1);
  }
  return finishTree(P);
}
/** 闊葉樹（第 41.14 版改成貼圖葉叢）：樹冠是幾十片朝各方向的葉叢卡片，分布在幾個重疊的球殼上 */
function broadleafGeometry(): THREE.BufferGeometry {
  const P: TreeParts = { pos: [], nor: [], col: [], uv: [] };
  addTrunk(P, 0.45, 0.04);
  const blobs = [[0, 0.66, 0, 0.3], [0.16, 0.54, 0.05, 0.22], [-0.14, 0.56, 0.09, 0.22], [0.03, 0.52, -0.16, 0.22], [-0.04, 0.8, -0.03, 0.2]];
  const C = [0, 0.62, 0];
  const nfn = (p: number[]) => { const d = [p[0] - C[0], (p[1] - C[1]) * 1.2 + 0.1, p[2] - C[2]]; const l = Math.hypot(d[0], d[1], d[2]) || 1; return [d[0] / l, d[1] / l, d[2] / l]; };
  const shade = (p: number[]) => 0.5 + 0.9 * Math.max(0, (p[1] - 0.35) / 0.6);
  let k = 0;
  for (const [bx, by, bz, R] of blobs) {
    const n = Math.round(10 * R / 0.22);
    for (let i = 0; i < n; i++, k++) {
      // 球殼上的位置；卡片大致面向外側、再隨機轉一點
      const u = treeHash(k * 3.1), v = treeHash(k * 7.7 + 1), th = u * 6.283, ph = Math.acos(2 * v - 1);
      const dir = [Math.sin(ph) * Math.cos(th), Math.cos(ph) * 0.85, Math.sin(ph) * Math.sin(th)];
      const o = [bx + dir[0] * R * 0.6, by + dir[1] * R * 0.6, bz + dir[2] * R * 0.6];
      const up = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      let ax = [up[1] * dir[2] - up[2] * dir[1], up[2] * dir[0] - up[0] * dir[2], up[0] * dir[1] - up[1] * dir[0]];
      let l = Math.hypot(ax[0], ax[1], ax[2]) || 1; ax = ax.map((q) => q / l);
      let bxv = [dir[1] * ax[2] - dir[2] * ax[1], dir[2] * ax[0] - dir[0] * ax[2], dir[0] * ax[1] - dir[1] * ax[0]];
      const rot = (treeHash(k * 5.3) - 0.5) * 2.5, cr = Math.cos(rot), sr = Math.sin(rot);
      const A = ax.map((q, j) => (q * cr + bxv[j] * sr) * R * 1.25), B = ax.map((q, j) => (-q * sr + bxv[j] * cr) * R * 1.25);
      card(P, o, A, B, 0.5, 1.0, 0.0, ATLAS_LEAF_V, nfn, shade);
    }
  }
  return finishTree(P);
}

const _glowCol = new THREE.Color(1.0, 0.42, 0.12);
const _flashCol = new THREE.Color(1, 0.93, 0.82);
/** 雲影最深處擋掉多少直射陽光（依天氣；陰天、雨天本來就沒什麼直射光，影子淡） */
const CS_K: Record<string, number> = { clear: 0.78, dusk: 0.7, cloudy: 0.4, storm: 0.2 };
/**
 * 替 Lambert 材質（樹、地面物件）加上雲影：只減少直射的陽光，天空的環境光不變。保留材質原本的 onBeforeCompile。
 */
/**
 * 第 41.31 版：樹葉閃動。樹葉是「透明裁切」的貼圖卡片：遠處降到小張的貼圖時，透明度被平均掉、低於門檻，葉子整片被挖空，
 *   密集的林子裡每片葉子在「有／沒有」之間跳，飛機一動就一閃一閃。
 *   依這個像素用到的貼圖縮小倍數（mip 階數）把透明度補回去（每降一階約 ×1.3）：遠處的樹冠保持實心、穩定，近處的葉形不變。
 *   做法參考 Ben Golus〈Anti-aliased Alpha Test: The Esoteric Alpha To Coverage〉的 mip 透明度修正
 */
function addFoliageAA(mat: THREE.Material) {
  const inner = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    inner.call(mat, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', `
      #ifdef USE_MAP
      {
        vec2 fTs = vec2(textureSize(map, 0));
        vec2 fDx = dFdx(vMapUv * fTs), fDy = dFdy(vMapUv * fTs);
        float fLod = max(0.0, 0.5 * log2(max(dot(fDx, fDx), dot(fDy, fDy))));
        diffuseColor.a *= 1.0 + fLod * 0.3;
      }
      #endif
      #include <alphatest_fragment>`);
  };
  const pk = mat.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : () => '';
  mat.customProgramCacheKey = () => pk() + '|foliageAA';
}
const NO_OBJ: THREE.Object3D[] = [];
/** 平滑的值雜訊（0～1），格點用整數雜湊、五次曲線內插：沒有沿著網格的方塊感 */
function nHash(x: number, z: number) { let h = (x * 374761393 + z * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function smoothNoise2(x: number, z: number) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = nHash(ix, iz), b = nHash(ix + 1, iz), c = nHash(ix, iz + 1), d = nHash(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
function hashStr(t: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519) + (h1 >>> 7); }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + t.length.toString(36);
}
/**
 * 第 45.28 版（導演：河口這一塊要消除）：高程資料在淡水河口、台北港北側水道裡有幾個孤立的淺點（離水面 1～2 m，一兩個 72 m 格），
 *   海面著色器把它畫成一圈圈的拍岸浪花和鋸齒狀的淺灘。這些點周圍 200 m 內的海床往下壓到至少 −10 m（中心最深，往外平滑接回）。
 *   位置：tools 以 .tmp/d03_height.npy 找「最高點在水面下、而且四周都更深」的連通區（門檻 −3 m）。岸邊、防波堤端的淺處不動。
 */
const D3_SHOALS = [[-4320, 5220], [2520, 2952]];
function d3DeepK(x: number, z: number): number {
  let k = 0;
  for (const p of D3_SHOALS) { const d = Math.hypot(x - p[0], z - p[1]); if (d < 200) k = Math.max(k, 1 - Math.max(0, d - 110) / 90); }
  return k;
}
function d3Deep(x: number, z: number, h: number): number {
  if (terrainMap() !== 'D03') return h;
  const k = d3DeepK(x, z); return k > 0 ? Math.min(h, h + (-10 - h) * k) : h;
}
/** 45.28：第三關高架、引道的線段索引（地形壓平用）：segs = [ax, az, bx, bz, 寬, 0]×n、y = 兩端橋面高；已落地（兩端離地 < 0.6 m、不畫）的段不算 */
let D3RIB: { segs: Float32Array; y: Float32Array; cells: Map<number, number[]> } | null | undefined;
function d3RibbonIdx() {
  if (D3RIB !== undefined) return D3RIB;
  try {
    const L = d03Struct().lines, segs: number[] = [], y: number[] = [], cells = new Map<number, number[]>();
    for (const l of L) {
      const P = l.pts, n = P.length / 4;
      for (let k = 0; k < n - 1; k++) {
        if (P[k * 4 + 2] - P[k * 4 + 3] < 0.6 && P[k * 4 + 6] - P[k * 4 + 7] < 0.6) continue;
        const si = y.length / 2, ax = P[k * 4], az = P[k * 4 + 1], bx = P[k * 4 + 4], bz = P[k * 4 + 5], rc = (l as { reach?: number }).reach || 15, m = l.w / 2 + rc + 1;      // 46.69 reach（d03T64Ends）
        segs.push(ax, az, bx, bz, l.w, rc); y.push(P[k * 4 + 2], P[k * 4 + 6]);
        for (let a = Math.floor((Math.min(ax, bx) - m) / 64); a <= Math.floor((Math.max(ax, bx) + m) / 64); a++) for (let b = Math.floor((Math.min(az, bz) - m) / 64); b <= Math.floor((Math.max(az, bz) + m) / 64); b++) { const key = a * 65536 + b; let c = cells.get(key); if (!c) cells.set(key, (c = [])); c.push(si); }
      }
    }
    D3RIB = { segs: new Float32Array(segs), y: new Float32Array(y), cells };
  } catch (e) { D3RIB = null; }
  return D3RIB;
}
function addCloudShadow(mat: THREE.Material) {
  const inner = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    inner.call(mat, sh, r);
    Object.assign(sh.uniforms, CLOUD_SH, BLAST_LIGHT);
    sh.vertexShader = 'varying vec3 vCsW;\nuniform vec4 uNkCr; uniform vec4 uNkCr2;\n' + CRATER_GLSL + sh.vertexShader.replace('#include <project_vertex>', `
      // 45.97：核爆彈坑：地面（以及坑裡的瓦礫、樹）往下壓；地形的法線跟著坑的坡度轉（碰撞用同一個公式，見 world/nukeCrater.ts）
      if (uNkCr.w > 0.0 || uNkCr2.w > 0.0) {
        mat4 crM = modelMatrix;
        #ifdef USE_INSTANCING
          crM = modelMatrix * instanceMatrix;
        #endif
        vec3 crW = (crM * vec4(transformed, 1.0)).xyz;
        float crH = nkCraterH(crW.xz);
        if (crH != 0.0) {
          transformed += inverse(mat3(crM)) * vec3(0.0, crH, 0.0);
          #ifndef FLAT_SHADED
          vec2 crG = vec2(nkCraterH(crW.xz + vec2(6.0, 0.0)) - nkCraterH(crW.xz - vec2(6.0, 0.0)), nkCraterH(crW.xz + vec2(0.0, 6.0)) - nkCraterH(crW.xz - vec2(0.0, 6.0))) / 12.0;
          vNormal = normalize(vNormal + (viewMatrix * vec4(-crG.x, 0.0, -crG.y, 0.0)).xyz);
          #endif
        }
      }
      #include <project_vertex>
      { vec4 csP = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          csP = instanceMatrix * csP;
        #endif
        vCsW = (modelMatrix * csP).xyz; }`);
    // 45.97：彈坑的法線逐像素算（只用頂點的話，坑壁看得到一塊塊三角形的稜角）；只改朝上的面（地面），牆面不動
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      if (uNkCr.w > 0.0 || uNkCr2.w > 0.0) {
        if (nkCraterH(vCsW.xz) != 0.0) {
          vec3 crUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          if (dot(normal, crUp) > 0.55) {
            vec2 crG = vec2(nkCraterH(vCsW.xz + vec2(1.5, 0.0)) - nkCraterH(vCsW.xz - vec2(1.5, 0.0)), nkCraterH(vCsW.xz + vec2(0.0, 1.5)) - nkCraterH(vCsW.xz - vec2(0.0, 1.5))) / 3.0;
            normal = normalize((viewMatrix * vec4(-crG.x, 1.0, -crG.y, 0.0)).xyz);
          }
        }
      }`);
    sh.fragmentShader = 'varying vec3 vCsW;\n' + CLOUD_SH_GLSL + CRATER_GLSL + BLAST_LIGHT_GLSL + sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      float skyShadow = cloudShadow(vCsW);
      if (uBlastEnergy.x > 0.001) {
        vec3 toFlash = uBlastPosition - vCsW;
        float flashFill = clamp(uBlastEnergy.x * blastFalloff(dot(toFlash, toFlash)) * 0.8, 0.0, 1.0);
        skyShadow = mix(skyShadow, 1.0, flashFill);
      }
      reflectedLight.directDiffuse *= skyShadow;`).replace('#include <opaque_fragment>', 'if (uNkBurn.w > 0.0) { vec3 nkIrr = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) / max(diffuseColor.rgb, vec3(0.03)); outgoingLight = nukeApply(vCsW, outgoingLight, nkIrr);\n/* 45.97：焦土範圍內的牆面（倒塌後的殘牆）燻黑、有直條的煙痕；原本只有地面的焦土顏色，低角度陽光下殘牆像一片片米色紙板 */ { float nkWall = 1.0 - smoothstep(0.35, 0.8, abs(dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)))); if (nkWall > 0.0 && nbCov > 0.0) { float nkSt = fract(sin(floor((vCsW.x + vCsW.z) * 0.6) * 91.37) * 437.58); float nkSoot = 0.3 + 0.22 * nkSt + 0.25 * nbN(vCsW.xz / 30.0 + vCsW.y / 45.0); outgoingLight *= mix(1.0, nkSoot, nkWall * nbCov); } } if (uCsDbg > 2.5) outgoingLight = mix(vec3(1.0), nbAlb * 3.0, nbCov); }\nif (uCsDbg > 2.5) {} else if (uCsDbg > 1.5) outgoingLight = csDebug(vCsW); else if (uCsDbg > 0.5) outgoingLight = vec3(skyShadow, skyShadow, 0.2 + 0.8 * skyShadow);\n#include <opaque_fragment>');
  };
  // 第 41.35 版：識別字串只放原本 onBeforeCompile 原始碼的雜湊值。原本整段原始碼（約 1.4 萬字、含中文註解）放進去，
  //   three.js 每次判斷要不要換著色器都會把它和其他參數接成一個好幾萬位元組的字串，是每幀垃圾的主要來源之一
  const key = hashStr(inner.toString());
  // 46.40（新竹細部區高空遠看整片條紋）：材質自己設過的識別字串要保留——Shimen03 各區（石門、翡翠、基隆、新竹）的 onBeforeCompile 原始碼相同、
  //   範圍常數執行時才代入，只用原始碼雜湊會共用第一區編好的程式，其他區的整區縮圖座標用錯（貼圖夾在邊上拉成條紋）
  const own = Object.prototype.hasOwnProperty.call(mat, 'customProgramCacheKey') ? mat.customProgramCacheKey.bind(mat) : null;
  mat.customProgramCacheKey = own ? () => 'cs|' + key + '|' + own() : () => 'cs|' + key;
}

/** 46.50：海面畫的大河的河水色亮度（對照內陸水面網格的河水色在畫面上調） */
const RIV_SEA_K = 1.6;
/** 47.16 診斷：?seadbg=1／2（-1＝不作用） */
const SEA_DBG = (() => { const m = typeof location !== 'undefined' ? /[?&]seadbg=(\d)/.exec(location.search) : null; return m ? +m[1] : -1; })();
/** 47.16 診斷：?seafloor=0／2（-1＝不作用） */
const SEAFLOOR_DBG = (() => { const m = typeof location !== 'undefined' ? /[?&]seafloor=(\d)/.exec(location.search) : null; return m ? +m[1] : -1; })();
/** 47.13 診斷（海面明暗交界查證用）：?seacs=0、?csdbg=N */
const CS_URL = (() => { const q = typeof location !== 'undefined' ? location.search : ''; const m = /[?&]csdbg=(\d)/.exec(q); return { k0: /[?&]seacs=0(?:&|$)/.test(q), dbg: m ? +m[1] : -1 }; })();

/** 47.15：體積雲模式下雨的顯示上限用的雲頂高度（公尺）＝47.11 的陰雨雲頂 11,000 ft（47.12 雲頂拉到 20,000 ft，雨不跟） */
const RAIN_TOP_VOL = 11000 * 0.3048;
export class WorldView {
  scene = new THREE.Scene();
  // 第 41.35 版：three.js 每次 render() 都會把整個場景（一千五百多個物件）的世界矩陣重算一遍；體積雲模式一幀畫十幾次，
  //   使用者的效能錄製檔裡 updateMatrixWorld 佔了主執行緒約 12% 的時間。改成主迴圈每幀只更新一次（main.ts）
  private _mwa = (this.scene.matrixWorldAutoUpdate = false);
  sky: THREE.Mesh;
  sea: THREE.Mesh;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  clouds: CloudField;
  rain: Rain;
  private groundMats: THREE.Material[] = [];
  sunDir = new THREE.Vector3();
  private skyUniforms: any;
  private islandsBuilt = false;
  private refl = { tRefl: { value: null as THREE.Texture | null }, uReflMatrix: { value: new THREE.Matrix4() }, uReflStrength: { value: 0 }, uReflTime: { value: 0 } };
  private reflRT: THREE.WebGLRenderTarget | null = null;
  private reflCam = new THREE.PerspectiveCamera(60, 1, 1, 130000);
  /**
   * 海面倒影：以海面（y = 0）為鏡面的平面鏡反射。鏡像攝影機的位置、視線、上方向都對海面鏡射，投影和主畫面相同；
   * 只拍圖層 2（飛機）。海面著色器用每一點的世界座標投影回這張畫面取色，所以倒影的位置與角度和真的鏡子一致。
   * 倒影本來就在飛機正下方、深度等於飛行高度：貼海飛行、壓坡度、往下看時看得到，平飛時大多在畫面之外。
   * alt = 玩家的高度（公尺），null = 不需要倒影。要在畫主畫面之前呼叫。
   */
  renderReflection(renderer: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, alt: number | null, time: number) {
    const u = this.refl; u.uReflTime.value = time; u.uReflStrength.value = 0;
    if (alt === null || this.low || this.water || cam.position.y < 0.3) return;      // 使用 Water 海面時，倒影由它的鏡像畫面負責
    const k = 1 - Math.min(1, Math.max(0, (alt - 120) / 120));      // 約 400 ft 以下全強，800 ft 淡出（再高倒影太小，也幾乎不會在畫面裡）
    if (k <= 0.001) return;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const w = Math.max(4, Math.floor(size.x / 2)), h = Math.max(4, Math.floor(size.y / 2));
    if (!this.reflRT) { this.reflRT = new THREE.WebGLRenderTarget(w, h, { format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }); u.tRefl.value = this.reflRT.texture; }
    if (this.reflRT.width !== w || this.reflRT.height !== h) this.reflRT.setSize(w, h);
    const vc = this.reflCam, e = cam.matrixWorld.elements;
    const C = cam.position;
    vc.position.set(C.x, -C.y, C.z);
    vc.up.set(e[4], -e[5], e[6]);
    vc.lookAt(C.x - e[8], -(C.y - e[9]), C.z - e[10]);
    vc.projectionMatrix.copy(cam.projectionMatrix); vc.projectionMatrixInverse.copy(cam.projectionMatrixInverse);
    vc.updateMatrixWorld(true); vc.matrixWorldInverse.copy(vc.matrixWorld).invert();
    vc.layers.set(2);
    u.uReflMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
    // 第 41.31 版：倒影不加霧，但不把 scene.fog 換成 null（換了霧物件，three.js 會替每個材質重組著色器識別字串，產生大量垃圾、定期卡頓）：同一個霧物件，起點放到很遠
    const prevRT = renderer.getRenderTarget(), prevColor = renderer.getClearColor(this._prevClear), prevAlpha = renderer.getClearAlpha(), fog = this.scene.fog as THREE.Fog | null;
    const fN = fog ? fog.near : 0, fF = fog ? fog.far : 0;
    if (fog) { fog.near = 9e8; fog.far = 1e9; }
    renderer.setRenderTarget(this.reflRT); renderer.setClearColor(0x000000, 0); renderer.clear();
    gpuPass(renderer, "seaReflection", () => renderer.render(this.scene, vc));
    renderer.setRenderTarget(prevRT); renderer.setClearColor(prevColor, prevAlpha);
    if (fog) { fog.near = fN; fog.far = fF; }
    u.uReflStrength.value = k * 0.8;
  }
  private cloudPreview: CloudField | null = null;
  private previewWeather: WeatherId | null = null;
  private cloudWeather = 'clear';
  private skyDaylight = 1;
  private weatherMix = 0;
  private weatherFrom = 'clear';
  private weatherTo = 'clear';
  private dayMix = 1;
  /** 46.64：地平線暖色的權重（skyLight.skyBlend 的 glow；天氣預設的太陽 = 1） */
  private skyGlow = 1;
  private _solarSun = new THREE.Vector3();
  private weatherValue(values: Record<string, number>, fallback: number) {
    return lerp(values[this.weatherFrom] ?? fallback, values[this.weatherTo] ?? fallback, this.weatherMix);
  }
  private weather: WeatherPreset | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envKey = ''; private envT = 0;
  /** 46.52：和城市建築同一套地面材質處理（不經色調對應、雲影、依天氣乘亮度係數 gk）：給 WorldView 以外建立的建築材質用（國際會議中心） */
  prepGround(m: THREE.Material) { m.toneMapped = false; addCloudShadow(m); this.groundMats.push(m); }
  /** 取得繪製器後才能產生環境反射貼圖 */
  attachRenderer(r: THREE.WebGLRenderer) { this.renderer = r; this.updateEnvironment(); }
  /**
   * 環境反射：把目前天候的天空（含太陽）畫成一張預先模糊的環境貼圖，機體的金屬與座艙玻璃會反射天空、
   * 下半部反射海面的顏色。只在換天候時重算。
   */
  private updateEnvironment() {
    if (!this.renderer || !this.weather) return;
    // 45.28：太陽低的時候，地平線一圈帶太陽的色溫（畫面上的天空是體積大氣算的，黃昏時地平線是橘的；預設的天色表只有藍灰）【提案】最多混 45%
    //   46.64：參數由 skyLight.envParams 算（和環境光同一個地平線色；暖色依 glow，太陽在地平線附近時也有）
    const e = envParams(this.weather, this.sunDir.y, this.skyGlow);
    const rt = buildSkyEnvironment(this.renderer, e.top, e.horizon, e.bottom, this.sunDir, e.sunHex, e.sunI, e.skyMul, this.envRT);
    if (this.envRT && this.envRT !== rt) this.envRT.dispose();      // 45.62：同一個緩衝重複使用
    this.envRT = rt;
    this.scene.environment = rt.texture;
  }



  constructor(private low = false, seaMode: 'water' | 'legacy' = 'water') {
    loadNightGalaxy();
    this.skyUniforms = {
      ...NIGHT_SKY, ...BLAST_LIGHT,
      top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, bottom: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color() }, uLinOut: LINEAR_OUT, uSunDisc: { value: 1 },
    };
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(500, 24, 16),
      new THREE.ShaderMaterial({
        uniforms: this.skyUniforms, side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false,
        // 深度固定在最遠處：海面鏡像用的斜切投影會把鏡面以下的東西全部裁掉，半徑只有 500 的天空球在低仰角會整片被裁成黑色
        vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w * 0.999999; }',
        fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 bottom; uniform vec3 sunDir; uniform vec3 sunColor; uniform float uLinOut; uniform float uSunDisc; varying vec3 vDir;
          ${NIGHT_SKY_GLSL}
          ${BLAST_LIGHT_GLSL}
          ${HORIZON_GLSL}
          void main(){ vec3 d = normalize(vDir); float h = d.y;
            vec3 c = mix(horizon, top, pow(max(h, 0.0), 0.42));
            c = mix(c, bottom, smoothstep(0.0, -0.22, h));
            float s = max(dot(d, sunDir), 0.0);
            c += sunColor * ((pow(s, 67.0) * 1.6 + pow(s, 12.0) * 0.16) * uSunDisc + pow(s, 4.0) * 0.05);      // 第 40.7 版：太陽的大小放大三倍（角半徑 ×3 → 指數 ÷9）
            float pixel = length(dFdx(d)) + length(dFdy(d));
            if (uNightAmount > 0.001) {
              vec3 nightColor = pow(max(renderNightSky(d, pixel), vec3(0.0)), vec3(1.0 / 2.2));
              c = mix(c, nightColor, uNightAmount);
            }
            vec3 linearSky = pow(max(c, vec3(0.0)), vec3(2.2));
            linearSky = mix(linearSky, horizonColor(uNightAmount), horizonBlend(h, cameraPosition.y, uNightAmount));
            linearSky += blastSky(cameraPosition, d);
            c = pow(linearSky, vec3(1.0 / 2.2));
            if (uLinOut > 0.5) c = pow(max(c, vec3(0.0)), vec3(2.2));      // 畫進線性緩衝區（體積雲管線、海面鏡像）時輸出線性色彩
            gl_FragColor = vec4(c, 1.0); }`,
      }),
    );
    (this.sky.material as THREE.Material).userData.linOut = true;      // 已自帶線性輸出，VolumetricSky.adopt() 不必再補
    this.sky.renderOrder = -10; this.sky.frustumCulled = false;
    this.scene.add(this.sky);

    this.hemi = new THREE.HemisphereLight(0xcfe2ff, 0x2a4660, 0.6);
    this.hemi.layers.enableAll();      // 第 41.34 版：光源在所有圖層都有效（見 VolumetricSky.adopt）
    this.blastPoint.layers.enableAll();
    this.scene.add(this.blastPoint);
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.layers.enableAll();
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.sun.layers.enable(2); this.hemi.layers.enable(2);      // 圖層 2 = 會出現在海面倒影裡的東西（飛機），光源也要照到
    // 陰影（第 41.9 版）：太陽的陰影範圍跟著玩家的飛機，約 360 公尺見方（原本 64 公尺）：
    //   編隊中的僚機、旁邊的敵機、底下的艦艇與島嶼都會接到附近飛機的影子；更遠的影子由 PlanarShadows 投到海面、地面、雲上
    this.sun.castShadow = !low;
    this.sun.shadow.mapSize.set(4096, 4096);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -180; sc.right = 180; sc.top = 180; sc.bottom = -180; sc.near = 1; sc.far = 2400;
    this.sun.shadow.bias = -0.0004; (this.sun.shadow as any).normalBias = 0.04;

    // 海面：重複的波紋貼圖，低空時能感覺到速度
    const tex = noiseTexture(256, (ctx, s) => {
      ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, s, s);
      const r = mulberry32(7);
      for (let i = 0; i < 900; i++) {
        const v = 100 + Math.floor(r() * 90);
        ctx.strokeStyle = `rgba(${v},${v},${v},0.5)`; ctx.lineWidth = 1 + r() * 1.5;
        const x = r() * s, y = r() * s, l = 6 + r() * 22;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + l, y + (r() - 0.5) * 4); ctx.stroke();
      }
    });
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(3214, 3214); tex.anisotropy = 16;      // 第 45.26 版：4 → 16（海面紋理每 280 m 重複一次，斜看遠處時 4 倍的異向過濾不夠，出現摩爾紋） tex.colorSpace = THREE.SRGBColorSpace;
    this.sea = new THREE.Mesh(
      new THREE.PlaneGeometry(900000, 900000, 200, 200),      // 切成小格：貼近海面時，超大的三角形在裁切時會有精度問題（整片海面破掉或變黑）
      new THREE.MeshPhongMaterial({ color: 0x1d5682, map: tex, bumpMap: low ? null : tex, bumpScale: 2.2, shininess: 70, specular: new THREE.Color(0x1a2a38).convertSRGBToLinear().multiplyScalar(0.45) }),      // 太陽在海面的反光：柔和、不刺眼
    );
    (this.sea.material as THREE.Material).toneMapped = false;
    // 海面倒影：真正的平面鏡反射。鏡像攝影機（對海面鏡射）拍下飛機，海面每一點用它的世界座標投影回那張畫面取色，
    // 倒影的位置、角度、方向都和照鏡子一樣；再加上隨時間變化的細小波紋扭曲
    (this.sea.material as THREE.Material).onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.refl, BLAST_LIGHT, { uNightAmount: NIGHT_SKY.uNightAmount, uSeaVolumetric: this.seaVolumetric, uNkCr: CLOUD_SH.uNkCr, uNkCr2: CLOUD_SH.uNkCr2 });
      sh.vertexShader = 'varying vec3 vSeaW;\n' + sh.vertexShader.replace('#include <project_vertex>',
        '#include <project_vertex>\n vSeaW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      // 凹凸貼圖在某些視角（貼近海面、鏡頭正對座標軸方向）會算出無效的法線，整片海面變黑：算壞時退回平面的法線
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n if (!(dot(normal, normal) > 0.25)) normal = normalize(vNormal);');
      sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'void main() {\n if ((uNkCr.w > 0.0 || uNkCr2.w > 0.0) && nkCraterH(vSeaW.xz) < -0.2) discard;\n if (seaIsLand(vSeaW.xz)) discard;');      // 45.97：彈坑裡不畫海面；46.46：第三關陸地上不畫海面
      seaMaskUniforms(sh.uniforms); sh.fragmentShader = SEA_MASK_GLSL + RIVER_TINT_GLSL + BURN_GROUND_GLSL + BURN_WATER_GLSL + 'uniform vec3 uRivC;\n' + sh.fragmentShader; riverTintUniforms(sh.uniforms); sh.uniforms.uRivC = U_RIV_COL; burnUniforms(sh.uniforms);      // 46.xx：大河的核爆焦痕（只在河水色比例 > 0 的像素）
      sh.fragmentShader = 'uniform vec4 uNkCr; uniform vec4 uNkCr2;\n' + CRATER_GLSL + BLAST_LIGHT_GLSL + HORIZON_GLSL + 'uniform float uNightAmount, uSeaVolumetric; uniform sampler2D tRefl; uniform mat4 uReflMatrix; uniform float uReflStrength; uniform float uReflTime; varying vec3 vSeaW;\n' + sh.fragmentShader.replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
         if (uReflStrength > 0.001) {
           vec4 ruv = uReflMatrix * vec4(vSeaW, 1.0);
           vec2 rip = vec2(sin(vSeaW.x * 0.9 + uReflTime * 1.3) + sin(vSeaW.z * 1.7 - uReflTime), sin(vSeaW.z * 1.1 + uReflTime * 1.1) + sin(vSeaW.x * 1.9 + uReflTime * 0.7)) * 0.004;
           vec2 uv = ruv.xy / ruv.w + rip;
           if (ruv.w > 0.0 && uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
             vec4 rf = texture2D(tRefl, uv);
             gl_FragColor.rgb = mix(gl_FragColor.rgb, rf.rgb * 1.25, clamp(rf.a, 0.0, 1.0) * uReflStrength);
           }
         }`).replace('#include <colorspace_fragment>', `
          vec3 seaRay = vSeaW - cameraPosition;
          float seaDistance = max(1.0, length(seaRay));
          { float rv = riverTint(vSeaW.xz); if (rv > 0.0) { gl_FragColor.rgb = mix(gl_FragColor.rgb, uRivC + gl_FragColor.rgb * 0.12, rv); gl_FragColor.rgb = treeBurnWater(gl_FragColor.rgb, vSeaW.xz, rv); } }      // 46.xx：核爆範圍內的河段變暗（rv：河水色比例，海那一側是 0，海不變）；46.50：海面畫的大河（淡水河、基隆河…）離外海越遠越接近河水色（和內陸水面同一張比例圖）
          if (uSeaVolumetric < 0.5) {
            float veil = horizonBlend(seaRay.y / seaDistance, cameraPosition.y, uNightAmount) * smoothstep(3500.0, 34000.0, seaDistance);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, horizonColor(uNightAmount), veil);
          }
          vec3 seaNormal = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          gl_FragColor.rgb += blastWater(vSeaW, seaNormal, -seaRay / seaDistance) * 0.75;
          #include <colorspace_fragment>
        `);
    };
    this.sea.rotation.x = -Math.PI / 2;
    this.sea.renderOrder = -5;
    this.scene.add(this.sea);
    this.setSeaMode(low ? 'legacy' : seaMode);
    this.clouds = new CloudField(low);
    this.scene.add(this.clouds.group);
    this.rain = new Rain(low);
    this.scene.add(this.rain.mesh);
    this.scene.fog = new THREE.Fog(0xb4d0e8, 9000, 78000);
  }

  // ---- 海面：Three.js 官方 Water（平面鏡像反射＋會流動的法線波紋）--------------------------------------
  // 原本的海面（Phong＋凹凸貼圖）保留：低畫質、設定選「原始海面」、或 Water 建立／編譯失敗時使用。同一時間只有一個海面可見。
  // Water 會在畫自己之前，用一台鏡像攝影機把場景再畫一次（倒影）。這裡替那一次繪製把關：
  //   1. 只在主畫面那一次畫倒影。體積雲管線之後還有一次「只寫深度」的補畫（scene.overrideMaterial），那一次不重畫倒影。
  //   2. 倒影裡只有天空、島嶼、飛機。煙、火、航跡、雨、一般立體雲、淺水環都先藏起來（省時間，也避免半透明特效在鏡像裡出錯）。
  //   3. 體積雲模式下天空是後製算的，鏡像攝影機看不到：改用天空球（依天氣的漸層＋太陽）當倒影裡的天空，雲不會出現在倒影裡。
  //   4. 鏡像畫面是線性色彩的緩衝區：天空球在這一次輸出線性色彩（LINEAR_OUT）。
  water: any = null;
  /** Water 無法使用的原因（空字串 = 正常或沒有啟用） */
  waterFailed = '';
  seaMode: 'water' | 'legacy' = 'legacy';
  /** 鏡像反射裡不畫的東西（特效、雨、淺水環…）；其他模組透過 scene.userData.mirrorHide 加入 */
  private mirrorHide: THREE.Object3D[] = [];
  private mirrorVis: boolean[] = [];
  private seaLight = 1.4;
  private waterTime = 0;
  /** 鏡像畫面的邊長（像素）。第 41 版 512 → 1024：飛機與飛彈在倒影裡很小，512 時幾乎看不出來 */
  mirrorSize = 1024;
  setSeaMode(mode: 'water' | 'legacy') {
    if (this.low) mode = 'legacy';
    this.seaMode = mode;
    if (mode === 'water' && !this.water && !this.waterFailed) {
      try { this.buildWater(); } catch (e: any) { this.waterFailed = 'Water 海面建立失敗：' + (e && e.message ? e.message : e); this.water = null; }
    }
    const on = mode === 'water' && !!this.water && !this.waterFailed;
    if (this.water) this.water.visible = on;
    this.sea.visible = !on;
    this.applyWaterWeather();
  }
  /** 著色器編譯失敗等情況：退回原本的海面（由 main 在繪製器回報錯誤時呼叫） */
  failWater(reason: string) {
    if (!this.water || this.waterFailed) return;
    this.waterFailed = reason; this.water.visible = false; this.sea.visible = true;
  }
  get waterActive() { return !!this.water && this.water.visible; }
  private buildWater() {
    const normals = new THREE.TextureLoader().load(waterNormalJpg);      // 自行產生的可無縫重複法線圖（assets/sea，見 CREDITS.md）
    normals.wrapS = normals.wrapT = THREE.RepeatWrapping; normals.colorSpace = THREE.NoColorSpace; normals.anisotropy = 16;      // 斜看海面時的貼圖濾波（瀏覽器會限制在顯示卡支援的上限）
    // 第 41.27 版：海面加大到 900 公里見方（跟著鏡頭移動）：海面跟著地球曲率往下彎之後，要一直延伸到真正的地平線（高度 9 公里時約 340 公里外）
    const water: any = new Water(new THREE.PlaneGeometry(900000, 900000, 200, 200), {
      textureWidth: this.mirrorSize, textureHeight: this.mirrorSize, waterNormals: normals,
      sunDirection: this.sunDir,                 // 共用同一個向量：換天氣時自動跟著變
      sunColor: 0xffffff, waterColor: 0x1d5682, distortionScale: 3.2, fog: true,
    });
    const mat = water.material as THREE.ShaderMaterial;
    mat.toneMapped = false;
    // 地球曲率（見 three-setup.ts）
    if (mat.vertexShader.includes('gl_Position = projectionMatrix * mvPosition;'))
      mat.vertexShader = mat.vertexShader.replace('void main() {', CURV_GLSL + 'void main() {').replace('gl_Position = projectionMatrix * mvPosition;', 'mvPosition = curveMV(mvPosition); gl_Position = projectionMatrix * mvPosition;');
    else console.warn('海面的地球曲率：找不到目標程式碼');                      // 和原本的海面、地形一樣不做色調對應
    // 官方著色器的兩處小調整（只改字串，找不到就維持原樣）：
    //   霧要在轉成顯示色彩之前加（原本排在之後，遠方海面的霧色會和島嶼不一致，海平線出現一條色差）
    //   倒影固定加上的 10% 灰改成 2%（黃昏、陰雨時海面不會泛灰發亮）
    let fs = mat.fragmentShader;
    const tail = /#include <tonemapping_fragment>\s*#include <colorspace_fragment>\s*#include <fog_fragment>/;
    if (tail.test(fs)) fs = fs.replace(tail, '#include <fog_fragment>\n#include <tonemapping_fragment>\n#include <colorspace_fragment>');
    fs = fs.replace('vec3( 0.1 ) + reflectionSample * 0.9', 'vec3( 0.02 ) + reflectionSample * 0.98');
    //   波紋的強度改成可調（原本固定 1.5）：依天氣設定，風浪大時波紋更明顯
    if (fs.includes('noise.xzy * vec3( 1.5, 1.0, 1.5 )')) { fs = 'uniform float uWave;\n' + fs.replace('noise.xzy * vec3( 1.5, 1.0, 1.5 )', 'noise.xzy * vec3( uWave, 1.0, uWave )'); mat.uniforms.uWave = { value: 2.2 }; }
    //   正上方往下看時的反射率 0.3 → 0.2：俯視時海水的顏色深一點，不會像泳池
    fs = fs.replace('float rf0 = 0.3;', 'float rf0 = 0.2;');
    // 第 45.24 版（使用者：有雲影的地方不該倒映出日光）：水面內建的太陽高光（倒影 × 高光）乘上雲影；雲影只算一次，後面的碎光、光路共用
    if (fs.includes('reflectionSample * specularLight )') && fs.includes('vec3 outgoingLight = albedo;')) fs = fs.replace('vec3 albedo = mix(', 'seaCs = cloudShadow(worldPosition.xyz); seaSunK = smoothstep(0.25, 0.9, (seaCs - (1.0 - uCsK)) / max(uCsK, 0.001)); { float rL = dot(reflectionSample, vec3(0.3, 0.59, 0.11)); float alS = smoothstep(0.55, 0.97, dot(reflect(-eyeDirection, surfaceNormal), normalize(uCsSun))); reflectionSample = mix(reflectionSample * min(1.0, 0.75 / max(rL, 0.001)) * mix(1.0, 0.62, alS), reflectionSample, seaSunK); }      /* 雲影裡的倒影：朝太陽（夜裡月亮）的反射光線會穿過擋住光的那朵雲，但倒影圖沒有畫體積雲 → 壓暗；太陽本身壓到天空的亮度 */\n          vec3 albedo = mix(').replace('reflectionSample * specularLight )', 'reflectionSample * specularLight * seaSunK )');
    else console.warn('海面高光乘上雲影：找不到目標程式碼');
    // 第 41.10c 版：長浪與白浪。原本海面只有法線貼圖的細波紋（四層重複的貼圖），看起來像一片有材質的平面。
    //   長浪：六道不同方向、波長 27～210 公尺的深水波疊在一起（波速依波長，長浪跑得快），改變海面的法線——
    //         倒影、太陽反光跟著一道道的浪起伏；離得太遠的短浪淡掉，避免閃爍。
    //   白浪：浪峰最高的地方依雜訊打散，冒出白色的碎浪；風浪越大越多。
    if (fs.includes('vec3 surfaceNormal = normalize( noise.xzy * vec3( uWave, 1.0, uWave ) );') && fs.includes('vec3 outgoingLight = albedo;')) {
      fs = fs.replace('void main() {', CLOUD_SH_GLSL + `#define SEA_FAR_GLINT
        uniform float uSwell; uniform float uFoam; uniform vec3 uFoamCol; vec3 seaFarGlint = vec3(0.0); float seaCs = 1.0; float seaSunK = 1.0;
        float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float wNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y); }
        // 第 41.12 版：依「一個像素內這道浪的相位變化多少」做頻寬限制（真正的濾波），浪長小於幾個像素就淡掉，
        // 遠處與斜看的海面不再出現一圈一圈的摩爾紋（原本只依距離淡出，斜看時一個像素已經跨過好幾道浪）
        vec2 gDx, gDy; float swGrp = 1.0;
        void wv(vec2 p, float t, vec2 d, float L, float ph, float fd, inout float h, inout vec2 g, inout float amp) {
          float k = 6.2831853 / L, w = sqrt(9.81 * k), A = L * 0.011;
          float fade = 1.0 - smoothstep(L * 18.0, L * 110.0, fd);      // 第 41.10f 版：在一般飛行高度（兩三公里）也看得到長浪
          float dph = k * (abs(dot(gDx, d)) + abs(dot(gDy, d)));        // 相鄰像素之間的相位差（弧度）
          fade *= 1.0 - smoothstep(0.5, 1.4, dph);
          float a = k * dot(d, p) - w * t + ph;
          h += A * sin(a) * fade; g += A * k * cos(a) * d * fade; amp += A * fade;
        }
        void main() {`);
      fs = fs.replace('vec3 surfaceNormal = normalize( noise.xzy * vec3( uWave, 1.0, uWave ) );', `vec3 surfaceNormal = normalize( noise.xzy * vec3( uWave, 1.0, uWave ) );
        float swH = 0.0, swA = 0.0; vec2 swG = vec2(0.0);
        {
          // 第 41.25 版：十四道浪（波長 13～263 公尺，彼此不成整數倍；長浪方向集中、短浪散開），原本只有六道，
          //   疊起來是一格一格、排得很整齊的花紋。再用大尺度的雜訊把浪的座標扭曲一點（浪峰不是筆直的平行線），
          //   並讓各處浪的大小不同（一群一群的浪、有的海面比較平靜）
          vec2 wp0 = worldPosition.xz; float fd = length(eye - worldPosition.xyz), t = time;
          vec2 wp = wp0 + 26.0 * vec2(wNoise(wp0 / 310.0), wNoise(wp0 / 310.0 + 7.3)) + 110.0 * vec2(wNoise(wp0 / 1700.0 + 3.1), wNoise(wp0 / 1700.0 + 11.9));
          swGrp = 0.45 + 1.1 * wNoise(wp0 / 1300.0 + vec2(t * 0.004, 0.0)) * (0.6 + 0.8 * wNoise(wp0 / 5200.0 + 4.7));
          gDx = dFdx(wp); gDy = dFdy(wp);
          wv(wp, t, vec2(0.9818, 0.1900), 263.0, 0.948, fd, swH, swG, swA);
          wv(wp, t, vec2(0.9057, 0.4239), 211.0, 0.455, fd, swH, swG, swA);
          wv(wp, t, vec2(0.9401, 0.3409), 173.0, 2.298, fd, swH, swG, swA);
          wv(wp, t, vec2(0.9881, -0.1540), 139.0, 3.188, fd, swH, swG, swA);
          wv(wp, t, vec2(0.9731, -0.2302), 113.0, 2.725, fd, swH, swG, swA);
          wv(wp, t, vec2(0.9699, -0.2435), 89.0, 0.570, fd, swH, swG, swA);
          wv(wp, t, vec2(0.9787, 0.2053), 71.0, 5.195, fd, swH, swG, swA);
          wv(wp, t, vec2(0.9647, -0.2635), 59.0, 1.403, fd, swH, swG, swA);
          wv(wp, t, vec2(0.8647, 0.5023), 47.0, 5.954, fd, swH, swG, swA);
          wv(wp, t, vec2(0.8996, 0.4366), 37.0, 2.492, fd, swH, swG, swA);
          wv(wp, t, vec2(0.3417, 0.9398), 29.0, 0.293, fd, swH, swG, swA);
          wv(wp, t, vec2(0.5055, 0.8628), 23.0, 1.820, fd, swH, swG, swA);
          wv(wp, t, vec2(0.9004, -0.4350), 17.0, 0.740, fd, swH, swG, swA);
          wv(wp, t, vec2(0.9928, -0.1201), 13.0, 5.128, fd, swH, swG, swA);
          surfaceNormal = normalize(surfaceNormal + vec3(-swG.x, 0.0, -swG.y) * uSwell * 3.0 * swGrp);
        }`);
      fs = fs.replace('vec3 outgoingLight = albedo;', `vec3 outgoingLight = albedo;
        {
          float fd = length(eye - worldPosition.xyz);
          float hn = swA > 0.001 ? swH / swA : 0.0;
          // 白浪的雜訊也做頻寬限制：一個像素涵蓋的海面比雜訊格子還大時，用平均值（0.5）代替
          float fpx = max(length(dFdx(worldPosition.xz)), length(dFdy(worldPosition.xz)));
          float w13 = 1.0 - smoothstep(4.0, 11.0, fpx), w55 = 1.0 - smoothstep(1.8, 4.5, fpx);
          float br = mix(0.5, wNoise(worldPosition.xz / 13.0 + vec2(time * 0.05, 0.0)), w13) * 0.65 + mix(0.5, wNoise(worldPosition.xz / 5.5 - vec2(0.0, time * 0.15)), w55) * 0.35;
          float patchK = smoothstep(0.45, 0.8, wNoise(worldPosition.xz / 60.0 + vec2(time * 0.012, -time * 0.008)));
          // 第 41.25 版：白浪只出現在「這一帶浪比較大」而且「剛好是浪峰」的地方，稀疏、不規則；原本是六道浪的浪峰全部打白，排成整齊的點陣
          float cap = smoothstep(0.5, 0.85, hn * (0.55 + 0.45 * swGrp) + (br - 0.5) * 0.55) * patchK * smoothstep(0.7, 1.25, swGrp) * uFoam * 2.2 * (1.0 - smoothstep(5000.0, 14000.0, fd));
          outgoingLight = mix(outgoingLight, uFoamCol, clamp(cap, 0.0, 0.6));
          // 雲影：雲底下的海面少了直射的陽光，顏色深一點、反光弱
          float csS = seaCs;
          outgoingLight *= 1.0 - 0.5 * (1.0 - csS);
          // 陽光在海面上的碎亮反光：每一道小波紋把太陽反射到不同方向，朝太陽的那一片海面是一大片閃爍的光斑（雲影裡沒有）
          {
            // 反光用比較平緩的法線（波紋的傾斜只取三成）：光斑集中在朝太陽的那一片，不會散到整個海面而看不出來
            vec3 gN = normalize(mix(vec3(0.0, 1.0, 0.0), surfaceNormal, 0.3));
            float gd = max(0.0, dot(eyeDirection, reflect(-sunDirection, gN)));
            outgoingLight += sunColor * (pow(gd, 420.0) * 3.0 + pow(gd, 60.0) * 0.22) * seaSunK * (1.0 - smoothstep(9000.0, 26000.0, fd));
            // 第 45.03 版（使用者：日出日落的海面反光不好）：太陽低的時候，反光是一條從腳下一路延伸到海平線的「光之路」。
            //   遠處一個像素裡有很多道小波紋，平均起來就是一片比較寬、比較柔的光（濾波後的閃光：越遠，反光的範圍越寬）；
            //   斜看時海面反射率變高（菲涅耳）。原本的閃光在 26 公里外整個淡掉，又被海平線的霧色蓋掉，夕陽下的海面就沒有那條光。
            //   這一項放到霧色之後才加（見下方 seaFarGlint），霧裡的光路仍然看得到（略減）
            {
              float low = 1.0 - smoothstep(0.04, 0.42, sunDirection.y);
              float fw = smoothstep(1500.0, 60000.0, fd);
              vec3 fN = normalize(mix(vec3(0.0, 1.0, 0.0), surfaceNormal, mix(0.45, 0.12, fw)));
              float fg = max(0.0, dot(eyeDirection, reflect(-sunDirection, fN)));
              float fres = 0.02 + 0.98 * pow(1.0 - max(0.0, eyeDirection.y), 5.0);
              seaFarGlint = sunColor * low * seaSunK * (pow(fg, mix(90.0, 14.0, fw)) * mix(0.5, 1.6, fw) + pow(fg, 6.0) * 0.05) * (0.35 + 2.4 * fres) * smoothstep(0.0, 0.03, sunDirection.y + 0.01);
            }
          }
        }`);
      Object.assign(mat.uniforms, CLOUD_SH);
      mat.uniforms.uSwell = { value: 1 }; mat.uniforms.uFoam = { value: 0.3 }; mat.uniforms.uFoamCol = { value: new THREE.Color(0.8, 0.84, 0.88) };
    }
    // 第 41.14 版：海面貼圖的重複接縫。官方的法線是同一張貼圖以 103、107、1091、8907 公尺四種大小、全部和座標軸對齊地重複，
    //   從高空看就是一格一格、排得很整齊的花紋。改成：每一層轉不同的角度、大小錯開，並用大尺度的雜訊在「原本的貼圖」和
    //   「另一個旋轉、平移過的取樣」之間漸變（貼圖打散），相鄰的格子不再長得一樣。
    {
      const gn = /vec4 getNoise\( vec2 uv \) \{[\s\S]*?return noise \* 0\.5 - 1\.0;\s*\}/;
      if (gn.test(fs)) fs = fs.replace(gn, `float dtH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float dtN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(dtH(i), dtH(i + vec2(1.0, 0.0)), f.x), mix(dtH(i + vec2(0.0, 1.0)), dtH(i + vec2(1.0, 1.0)), f.x), f.y); }
        vec4 dtTex(vec2 uv, float a, vec2 o) {
          float c = cos(a), s = sin(a);
          vec2 r = mat2(c, -s, s, c) * uv;
          float m = smoothstep(0.3, 0.7, dtN(uv * 0.41 + o));
          vec2 r2 = mat2(c, s, -s, c) * (uv * 1.13) + vec2(0.37, 0.71) + o;
          return mix(texture2D(normalSampler, r), texture2D(normalSampler, r2), m);
        }
        vec4 getNoise( vec2 uv ) {
          vec2 uv0 = ( uv / 103.0 ) + vec2(time / 17.0, time / 29.0);
          vec2 uv1 = uv / 167.0 - vec2( time / -19.0, time / 31.0 );
          vec2 uv2 = uv / vec2( 8907.0, 9803.0 ) + vec2( time / 101.0, time / 97.0 );
          vec2 uv3 = uv / vec2( 1091.0, 1027.0 ) - vec2( time / 109.0, time / -113.0 );
          // 第 41.28 版：海面的摩爾紋。兩層大小相近（103、131 公尺）的細浪在斜看、遠處時互相干涉，出現一條條規則的斜紋。
          //   改成：細浪層依「一個像素涵蓋多少貼圖」淡出（遠處、斜看的地方只剩大浪），淡出的部分用平的法線（0.5, 0.5, 1）補上，
          //   兩層細浪也錯開更多（131 → 167 公尺、角度差更大）
          vec2 fw = fwidth(uv0);
          float near = 1.0 - smoothstep(0.008, 0.04, max(fw.x, fw.y));
          vec4 flat4 = vec4(0.5, 0.5, 1.0, 1.0);
          vec4 n0 = mix(flat4, dtTex( uv0, 0.31, vec2(0.0) ), near);
          vec4 n1 = mix(flat4, dtTex( uv1, 2.03, vec2(5.3, 1.1) ), near);
          vec4 noise = n0 + n1 + dtTex( uv2, 2.09, vec2(2.2, 7.7) ) + dtTex( uv3, 2.71, vec2(9.1, 3.4) );
          return noise * 0.5 - 1.0;
        }`);
      else console.warn('海面貼圖打散：找不到 getNoise');
    }
    // 第 41.14 版：倒影的扭曲量有上限。官方算法是「法線 × 1/距離」，長浪把法線放大後，鏡頭附近的海面會偏移到倒影圖很遠的地方取樣，
    //   在島邊的海水上看到其他地方（不存在）的樹與山的倒影。改成距離至少以 250 公尺計，偏移量再限制在畫面的 1.5% 以內。
    fs = fs.replace('vec2 distortion = surfaceNormal.xz * ( 0.001 + 1.0 / distance ) * distortionScale;',
      'vec2 distortion = surfaceNormal.xz * ( 0.001 + 1.0 / max( distance, 250.0 ) ) * distortionScale; distortion = clamp( distortion, vec2( -0.015 ), vec2( 0.015 ) );');
    // 第 41.20 版：遠方的海面逐漸淡進大氣的霧色，海平線是朦朧的，不是一條清楚的線。
    //   用和特效霧化相同的霧色與距離（依天氣），越接近海平線（越遠）越淡；最遠處約九成是霧色
    if (fs.includes('#include <fog_fragment>')) {
      fs = 'uniform vec3 uHzCol; uniform vec2 uHzRange;\n' + fs.replace('#include <fog_fragment>', `{
          float hd = length(eye - worldPosition.xyz);
          float hz = smoothstep(uHzRange.x * 0.8, uHzRange.y * 0.75, hd);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, pow(uHzCol, vec3(2.2)), hz * hz * (3.0 - 2.0 * hz) * 0.9);
          #ifdef SEA_FAR_GLINT
          gl_FragColor.rgb += seaFarGlint * (1.0 - 0.55 * hz);
          #endif
          ${SEA_DBG === 1 ? 'gl_FragColor.rgb = reflectionSample;' : SEA_DBG === 2 ? 'gl_FragColor.rgb = vec3(seaSunK, seaCs, 0.0);' : ''}      // 47.16 診斷 ?seadbg=1 只畫倒影貼圖、=2 紅＝seaSunK 綠＝雲影係數
        }
        #include <fog_fragment>`);
      mat.uniforms.uHzCol = FX_CLOUD.uHazeCol; mat.uniforms.uHzRange = FX_CLOUD.uHazeRange;
    }
    Object.assign(mat.uniforms, BLAST_LIGHT, SEA_PL, { uSeaVolumetric: this.seaVolumetric });
    fs = BLAST_LIGHT_GLSL + SEA_PL_GLSL + HORIZON_GLSL + 'uniform float uSeaVolumetric; uniform float uNightAmount; uniform vec2 uNightClarity; uniform vec3 uNightMoon; uniform float uMoonSea;\n' +
      fs.replace('#include <tonemapping_fragment>', `
        #ifdef SEA_FAR_GLINT
        #define SEA_MOON_K seaSunK
        #else
        #define SEA_MOON_K 1.0
        #endif
        if (uNightAmount > 0.001) {
          gl_FragColor.rgb *= mix(1.0, 0.255, uNightAmount);
          float moonGlint = max(0.0, dot(eyeDirection, reflect(-uNightMoon, surfaceNormal)));
          float moonRise = smoothstep(0.01, 0.24, uNightMoon.y);
          gl_FragColor.rgb += vec3(0.42, 0.52, 0.68) * uMoonSea * (0.30 * pow(moonGlint, 160.0) + 0.07 * pow(moonGlint, 26.0) + 0.012 * pow(moonGlint, 6.0)) *      // 第 45.20 版：月光在海面的銀色光帶加強
            moonRise * uNightAmount * (0.06 + 0.94 * uNightClarity.x) * SEA_MOON_K;      // 第 45.24 版：雲影裡沒有月光的反光
        }
        { float rv = riverTint(worldPosition.xz); if (rv > 0.0) { gl_FragColor.rgb = mix(gl_FragColor.rgb, uRivC + gl_FragColor.rgb * 0.12, rv); gl_FragColor.rgb = treeBurnWater(gl_FragColor.rgb, worldPosition.xz, rv); } }      // 46.xx：核爆範圍內的河段變暗（rv：河水色比例，海那一側是 0，海不變）；46.50：海面畫的大河（淡水河、基隆河…）離外海越遠越接近河水色（和內陸水面同一張比例圖）
        if (uSeaVolumetric < 0.5) {
          vec3 seaRay = worldPosition.xyz - eye;
          float seaDistance = max(1.0, length(seaRay));
          float veil = horizonBlend(seaRay.y / seaDistance, eye.y, uNightAmount) * smoothstep(3500.0, 34000.0, seaDistance);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, horizonColor(uNightAmount), veil);
        }
        gl_FragColor.rgb += blastWater(worldPosition.xyz, surfaceNormal, eyeDirection);
        gl_FragColor.rgb += seaPointLights(worldPosition.xyz, surfaceNormal, eyeDirection);      // 第 44.16 版：飛彈尾焰、爆炸閃光照到海面
        #ifdef SEA_FAR_GLINT
        if (uCsDbg > 1.5) gl_FragColor.rgb = csDebug(worldPosition.xyz); else if (uCsDbg > 0.5) gl_FragColor.rgb = vec3(seaCs * 0.6, seaCs * 0.6 + 0.1, seaCs * 0.6 + 0.3);      // 第 45.24 版：畫面測試（雲影係數）
        #endif
        #include <tonemapping_fragment>
      `);
    mat.uniforms.uNightAmount = NIGHT_SKY.uNightAmount;
    mat.uniforms.uNightClarity = NIGHT_SKY.uNightClarity;
    mat.uniforms.uNightMoon = NIGHT_SKY.uNightMoon; mat.uniforms.uMoonSea = MOON_SEA;
    // 45.97（使用者：地面往下挖不要出現水體，坑可以低於海平面）：彈坑範圍內（地面被壓低的地方）不畫海面
    if (fs.includes('uniform vec4 uNkCr;')) fs = fs.replace('void main() {', CRATER_GLSL + SEA_MASK_GLSL + RIVER_TINT_GLSL + BURN_GROUND_GLSL + BURN_WATER_GLSL + 'uniform vec3 uRivC;\nvoid main() {\n if ((uNkCr.w > 0.0 || uNkCr2.w > 0.0) && nkCraterH(worldPosition.xz) < -0.2) discard;\n if (seaIsLand(worldPosition.xz)) discard;');      // 46.46：第三關海面只畫在海上
    else console.warn('海面的彈坑挖空：找不到 uNkCr');
    seaMaskUniforms(mat.uniforms); riverTintUniforms(mat.uniforms); mat.uniforms.uRivC = U_RIV_COL; burnUniforms(mat.uniforms);      // 46.xx：大河的核爆焦痕
    mat.fragmentShader = fs;
    water.rotation.x = -Math.PI / 2; water.renderOrder = -5; water.frustumCulled = false;
    const viewCorner = new THREE.Vector3();
    const seaBelowFrustum = (camera: THREE.Camera) => {
      const eyeHeight = camera.matrixWorld.elements[13];
      if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera || eyeHeight <= 0) return false;
      for (const x of [-1, 1]) for (const y of [-1, 1]) {
        viewCorner.set(x, y, 0.5).unproject(camera);
        if (viewCorner.y <= eyeHeight) return false;
      }
      return true;
    };
    const inner = water.onBeforeRender;
    water.onBeforeRender = (renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, ...rest: any[]) => {
      if (scene.overrideMaterial || this.inMirror || (!this.warmWaterReflection && seaBelowFrustum(camera))) return;        // 不是主畫面那一次，或已經在畫倒影：不重入
      this.inMirror = true;
      const hide = this.mirrorHide, ext: THREE.Object3D[] = scene.userData.mirrorHide || [], vis = this.mirrorVis;
      let n = 0;
      for (const o of hide) { vis[n++] = o.visible; o.visible = false; }
      for (const o of ext) { vis[n++] = o.visible; o.visible = false; }
      // 第 41.37 版：鏡頭在 800 公尺以上時，倒影裡不畫細緻的樹（從高處看海面倒影裡的樹幾乎看不出來，省下幾百個樹木區塊的繪製）
      const trees: THREE.Object3D[] = camera.matrixWorld.elements[13] > 800 ? (scene.userData.depthSkip || []) : NO_OBJ;
      for (const o of trees) { vis[n++] = o.visible; o.visible = false; }
      // 體積雲模式下，這一刻自機與附近的飛機是先藏起來的（它們最後才單獨畫）：倒影裡要把它們放回來
      const back: THREE.Object3D[] = scene.userData.mirrorShow || [];
      for (const o of back) o.visible = true;
      // 第三關的樹（同上；它也在 depthSkip 裡，不能放進 mirrorHide，這裡單獨藏、最先還原）
      const t3 = this.trees3 ? this.trees3.group : null, t3v = t3 ? t3.visible : false; if (t3) t3.visible = false;
      // 46.39：外圈地形、細部區、海岸牆、港口、101、水庫的倒影（ROG ab39c：每幀約 270 次繪製、66 萬個三角形）。
      //   使用者 2026-12-10 決定：維持現在（照常映）。只留量測用開關 window.__d3ReflCut
      const d3x = (window as any).__d3ReflCut === true && terrainMap() === 'D03' ? this.d3ReflHide() : NO_OBJ, d3v = this._d3v; d3v.length = d3x.length;
      for (let i = 0; i < d3x.length; i++) { d3v[i] = d3x[i].visible; d3x[i].visible = false; }
      // 第 41.34 版：倒影是畫到線性色彩、不做色調對應的緩衝區，主畫面是 sRGB＋ACES。同一個材質輪流畫這兩種地方，
      //   three.js 每次都判定「要換著色器」而重組一次著色器識別字串（每幀幾十次、每次數 KB 的字串），產生大量垃圾，
      //   記憶體回收時卡頓（使用者的效能錄製檔）。倒影改用每個材質自己的一份複本：兩邊各自固定，不再來回切換
      // 第 41.35 版：不只飛機，倒影裡畫得到的所有網格（島嶼地表、樹、艦艇、地面單位…）都改用自己的一份材質。
      //   倒影那一次繪製在 three.js 裡是另一份光源狀態（版本號不同），同一個受光材質在主畫面與倒影之間來回時，
      //   每次都被判定「光源變了」而重算著色器參數與識別字串（使用者的效能錄製檔：每秒數百毫秒、大量垃圾，記憶體回收時卡頓）
      this.swapped.length = 0;
      scene.traverseVisible(this.swapOne);
      const cv = this.clouds.group.visible, rv = this.rain.mesh.visible, sv = this.sky.visible, lin = LINEAR_OUT.value;
      const sx = this.sky.position.x, sy = this.sky.position.y, sz = this.sky.position.z;
      this.clouds.group.visible = false; this.rain.mesh.visible = false;
      // 天空球搬到鏡像攝影機的位置（主鏡頭對海面的鏡射點），並輸出線性色彩
      this.sky.visible = true; this.sky.position.set(camera.matrixWorld.elements[12], -camera.matrixWorld.elements[13], camera.matrixWorld.elements[14]);
      this.sky.updateMatrixWorld(true);
      LINEAR_OUT.value = 1;
      // 第 41.25 版：倒影裡不畫太陽的圓盤（放大三倍的太陽映在海面上是一個平平的大圓餅）；海面上的陽光改由波浪的反光（一片碎亮的光斑）表現
      this.skyUniforms.uSunDisc.value = 0.12;
      // 第 45.28 版（使用者回報：淡江大橋下方的水面一直閃）：倒影沒有經過 TAA 的平均，遠處淡出的逐像素抖動在倒影裡是一粒粒跳動的雜點：
      //   倒影那一次改成固定門檻（淡出到一半就整個不畫），不抖動
      const lodT0 = LOD_T.value; LOD_T.value = -1;
      try { gpuPass(renderer, "waterMaterialReflection", () => inner.call(water, renderer, scene, camera, ...rest)); }
      finally {
        LOD_T.value = lodT0;
        this.skyUniforms.uSunDisc.value = 1;
        LINEAR_OUT.value = lin;
        this.sky.visible = sv; this.sky.position.set(sx, sy, sz); this.sky.updateMatrixWorld(true);
        this.clouds.group.visible = cv; this.rain.mesh.visible = rv;
        // 倒著還原（第 45.25 版）：同一個物件若同時在兩份清單裡，最後還原的是最早記下的狀態，不會被設成永遠隱藏
        if (t3) t3.visible = t3v;
        for (let i = d3x.length - 1; i >= 0; i--) d3x[i].visible = d3v[i];
        n = hide.length + ext.length + trees.length;
        for (let i = trees.length - 1; i >= 0; i--) trees[i].visible = vis[--n];
        for (let i = ext.length - 1; i >= 0; i--) ext[i].visible = vis[--n];
        for (let i = hide.length - 1; i >= 0; i--) hide[i].visible = vis[--n];
        for (const o of back) o.visible = false;
        for (let i = 0; i < this.swapped.length; i += 2) (this.swapped[i] as any).material = this.swapped[i + 1];
        this.swapped.length = 0;
        this.inMirror = false;
      }
    };
    this.scene.add(water);
    this.water = water;
  }
  warmWaterReflection = false;
  private inMirror = false;
  private swapped: any[] = [];
  private swapOne = (o: any) => {
    if (!o.isMesh || !o.material || Array.isArray(o.material) || o === this.water) return;
    this.swapped.push(o, o.material); o.material = this.mirrorMat(o.material);
  };
  private mirrorMats = new WeakMap<THREE.Material, { m: THREE.Material; v: number }>();
  /** 倒影用的材質複本（原材質有更新時重做一份）；共用貼圖與著色器修改 */
  private mirrorMat(src: THREE.Material): THREE.Material {
    let e = this.mirrorMats.get(src);
    if (!e || e.v !== src.version) {
      if (e) e.m.dispose();
      // 46.18b（?trace=1 抓到：白天 1644 筆 UniformsUtils「Textures of render targets cannot be cloned」都來自這裡）：
      //   ShaderMaterial 複製時會逐一複製 uniforms（含 render target 貼圖就警告）；複本本來就改用原材質的 uniforms（下面），複製時先拿掉
      const su = (src as any).isShaderMaterial ? (src as any).uniforms : null;
      if (su) (src as any).uniforms = {};
      let m: THREE.Material; try { m = src.clone(); } finally { if (su) (src as any).uniforms = su; }
      m.onBeforeCompile = src.onBeforeCompile; m.customProgramCacheKey = src.customProgramCacheKey;
      if ((src as any).userData?.crisp) { m.colorWrite = true; m.depthWrite = true; }      // 第 44.43 版：ANZU 的材質在雲的後製管線那一刻暫時不寫顏色、深度，倒影裡要照常畫
      if ((src as any).defines) (m as any).defines = { ...(src as any).defines };
      e = { m, v: src.version }; this.mirrorMats.set(src, e);
    }
    const m = e.m as any, s = src as any;
    // 每幀會變的值跟著原材質（透明度、顏色、發光）
    m.opacity = s.opacity; m.visible = s.visible; if (s.color && m.color) m.color.copy(s.color); if (s.emissive && m.emissive) { m.emissive.copy(s.emissive); m.emissiveIntensity = s.emissiveIntensity; }
    if (s.uniforms && m.uniforms) m.uniforms = s.uniforms;      // ShaderMaterial：共用同一組 uniform（數值即時同步）
    // 47.01（海面白色長條、奶油色硬邊色塊）：後燃器尾焰是沿噴流軸、朝鏡頭撐開的加亮面片；在倒影（翻轉＋斜切近平面的鏡像投影）裡
    //   頂點會被撐到整個畫面，變成從一點放射的長白條，再乘上海面反光就飽和成奶油色。倒影裡不畫尾焰（海面上那一點亮光看不出差別）
    if (s.name === 'afterburner' && !(window as any).__mirrorAB) m.visible = false;
    return e.m;
  }
  private _wc = new THREE.Color();
  private applyWaterWeather() {
    const w = this.weather, water = this.water;
    if (!w || !water) return;
    const u = water.material.uniforms;
    // Water 的海水顏色不受場景光源影響：把目前天氣的受光量乘進去，亮度才會和原本的海面、島嶼一致
    u.waterColor.value.setHex(w.sea).convertSRGBToLinear().multiplyScalar(this.seaLight * 0.62);
    { // 45.28（導演：海的顏色要隨時間、天氣、色溫變化）：太陽越低，海水越帶陽光的色溫（午後偏金、黃昏偏橘紅），並混入一點地平線天色；陰雨被雲擋住效果減弱【提案】
      const wc = u.waterColor.value as THREE.Color, sc = this._wc.setHex(w.sunColor).convertSRGBToLinear();
      const mx = Math.max(sc.r, sc.g, sc.b, 1e-3); sc.multiplyScalar(1 / mx);
      const low = clamp(1 - this.sunDir.y / 0.6, 0, 1), k = low * low * this.dayMix * (1 - 0.75 * this.weatherValue({ clear: 0, cloudy: 0.6, dusk: 0, storm: 1 }, 0.3));
      wc.multiply(sc.lerp(new THREE.Color(1, 1, 1), 1 - 0.8 * k));
      const hz = new THREE.Color().setHex(w.horizon).convertSRGBToLinear().multiplyScalar(this.seaLight * 0.3);
      wc.lerp(hz, 0.3 * k);
    }
    U_SEA_COL.value.copy(u.waterColor.value);      // 46.50：河口往海漸變的目標色
    { const k = this.seaLight * RIV_SEA_K; U_RIV_COL.value.setRGB(RIV_BODY_V[0] * k, RIV_BODY_V[1] * k, RIV_BODY_V[2] * k); }      // 46.50：海面畫的大河的河水色（和內陸水面的河水色對齊）
    // 太陽在海面的反光：晴天、黃昏明顯；陰天、雨天陽光被雲擋住，幾乎沒有
    const glint = this.weatherValue({ clear: 0.55, cloudy: 0.2, dusk: 0.95, storm: 0.06 }, 0.4);
    u.sunColor.value.setHex(w.sunColor).convertSRGBToLinear().multiplyScalar(glint * this.dayMix);
    // 波紋對倒影的扭曲：風浪越大越強
    u.distortionScale.value = this.weatherValue({ clear: 3.2, cloudy: 4.2, dusk: 3.0, storm: 7.5 }, 3.5);
    if (u.uWave) u.uWave.value = this.weatherValue({ clear: 1.9, cloudy: 2.5, dusk: 1.8, storm: 4.0 }, 2.4);
    if (u.uSwell) u.uSwell.value = this.weatherValue({ clear: 1.0, cloudy: 1.25, dusk: 0.9, storm: 2.0 }, 1.1);
    if (u.uFoam) u.uFoam.value = this.weatherValue({ clear: 0.35, cloudy: 0.55, dusk: 0.3, storm: 1.0 }, 0.4);
    if (u.uFoamCol) u.uFoamCol.value.setRGB(0.86, 0.9, 0.94).multiplyScalar(clamp(this.seaLight * 0.55, 0.25, 0.95));
    this.waterSpeed = this.weatherValue({ clear: 1.0, cloudy: 1.25, dusk: 0.9, storm: 2.2 }, 1);
  }
  private waterSpeed = 1;
  /** 暫停中：波紋停住 */
  seaPaused = false;
  private updateWater(dt: number) {
    if (!this.seaPaused) this.waterTime += Math.min(Math.max(dt, 0), 0.1) * this.waterSpeed;      // 暫停時波紋不動；切回分頁時不會一次跳一大段
    this.uWaterT.value = this.waterTime;
    const water = this.water;
    if (!water || !water.visible) return;
    water.position.copy(this.sea.position);
    water.material.uniforms.time.value = this.waterTime;
  }

  // ---- 島嶼的地表：貼圖、法線細節、樹 ---------------------------------------------------------------
  private terTex: Record<string, THREE.Texture> | null = null;
  terrainTexList(): THREE.Texture[] { return this.terTex ? Object.values(this.terTex) : []; }
  /** 第 45.25 版：第三關的地表材質陣列（12 層，ambientCG CC0）：用到第三關才讀；讀好之前 uD3.value.x = 0，著色器照舊用三種貼圖 */
  private d3Tex: { alb: THREE.DataArrayTexture | null; nor: THREE.DataArrayTexture | null } | null = null;
  readonly uD3 = { value: new THREE.Vector4(0, 0, 0, 0) };
  private uD3A = { value: null as THREE.DataArrayTexture | null };
  private uD3N = { value: null as THREE.DataArrayTexture | null };
  private d03LayerTextures() {
    if (this.d3Tex) return;
    this.d3Tex = { alb: null, nor: null };
    const S = D03_LAYER_SIZE, L = D03_LAYER_MEAN.length;
    const load = (url: string, srgb: boolean, set: (t: THREE.DataArrayTexture) => void) => {
      const img = new Image();
      img.onload = () => {
        const cv = document.createElement('canvas'); cv.width = S; cv.height = S * L;
        const cx = cv.getContext('2d', { willReadFrequently: true })!; cx.drawImage(img, 0, 0);
        const data = new Uint8Array(cx.getImageData(0, 0, S, S * L).data.buffer);
        const t = new THREE.DataArrayTexture(data, S, S, L);
        t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 16;
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.needsUpdate = true;
        set(t);
        if (this.d3Tex!.alb && this.d3Tex!.nor) this.uD3.value.x = 1;
      };
      img.src = url;
    };
    load(d03AlbedoJpg as unknown as string, true, (t) => { this.d3Tex!.alb = t; this.uD3A.value = t; });
    load(d03NormalJpg as unknown as string, false, (t) => { this.d3Tex!.nor = t; this.uD3N.value = t; });
  }
  private terrainTextures() {
    if (this.terTex) return this.terTex;
    const L = new THREE.TextureLoader(), mk = (url: string) => { const t = L.load(url); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 16; return t; };      // 第 41.30 版：非等向濾波 8 → 16（斜看的地面較不閃）
    // CC0 貼圖（Poly Haven，見 assets/terrain/CREDITS.md）
    return (this.terTex = { sandD: mk(sandDiffJpg), sandN: mk(sandNorJpg), grassD: mk(grassDiffJpg), grassN: mk(grassNorJpg), rockD: mk(rockDiffJpg), rockN: mk(rockNorJpg) });
  }
  /**
   * 地形材質：原本的頂點色（依高度與坡度決定的大範圍顏色）保留，再疊上真實的地表貼圖與法線細節。
   *   貼圖只當「明暗與色偏的變化」用（除以整張圖的平均色），所以島嶼整體的顏色、各天氣的亮度都和原本一致，
   *   近看才看得出草地、岩石、沙灘的紋理。同一張貼圖用兩種大小各取一次（近 38 公尺、遠 410 公尺），遠看不會出現重複的格子。
   *   陡坡的岩石另外從側面投影取樣，峭壁上的紋理不會被拉成長條。
   *   法線細節：依貼圖的法線圖擾動地表法線，受光時有凹凸感；約 3 公里外淡出（太遠只會變成閃爍的雜點）。
   * 低畫質時不用貼圖，只保留原本的顆粒細節圖。
   */
  /** 海浪的時間（秒，暫停時不走）：海面、拍岸浪花、沙灘上的浪共用 */
  private uWaterT = { value: 0 };
  private _prevClear = new THREE.Color();
  private uSurfLight = { value: 1 };
  /**
   * 拍岸的浪花（第 41.10c 版）：島嶼周圍的海面上，依「離岸多遠」畫出一道道往岸邊推進的白色浪花，
   * 越靠近岸越密、越碎，貼著海岸有一圈持續翻騰的白浪。不做深度測試，排在海面之後、地形之前（陸地會蓋住它）。
   */
  private surfMaterial(islIdx = -1): THREE.ShaderMaterial {
    const hm = islandHMTexture(islIdx), d3 = terrainMap() === 'D03';
    const m = new THREE.ShaderMaterial({
      // 第 41.12 版：要做深度測試（原本關掉，浪花會穿過山看得到）；用多邊形偏移避免和海面、沙灘搶深度
      transparent: true, depthTest: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, side: THREE.DoubleSide, toneMapped: false, fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uT: this.uWaterT, uLight: this.uSurfLight, uLinOut: LINEAR_OUT,
        uHM: { value: hm ? hm.tex : null }, uHMx: { value: hm ? hm.x : new THREE.Vector4(0, 0, 1, 0) } },
      vertexShader: 'attribute float aDist; varying float vD; varying vec2 vW;\n#include <fog_pars_vertex>\n' + CURV_GLSL + 'void main(){ vD = aDist; vW = position.xz; vec4 mvPosition = curveMV(modelViewMatrix * vec4(position, 1.0)); gl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>\n}',
      fragmentShader: (d3 ? '#define D03_SURF\n' + D03_GEO_GLSL : '') + HM_GLSL + `varying float vD; varying vec2 vW; uniform float uT; uniform float uLight; uniform float uLinOut;
        #include <fog_pars_fragment>
        float sHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float sNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(sHash(i), sHash(i + vec2(1.0, 0.0)), f.x), mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), f.x), f.y); }
        void main(){
          float d = vD;
          // 第 41.13 版：近處用逐像素的高度算離岸距離（和地形的逐像素海岸線一致）；超過 25 公尺深才接回頂點的距離
          float vz = gl_FragCoord.z / gl_FragCoord.w;
          if (uHMx.w > 0.0 && vz < ${COAST_NEAR.toFixed(1)}) {
            float hs = hmVis(hmRaw(vW));
            float dp = (0.5 - hs) / 0.51;
            d = mix(dp, d, smoothstep(-25.0, -40.0, hs));
            d = mix(d, vD, smoothstep(${(COAST_NEAR - 300).toFixed(1)}, ${COAST_NEAR.toFixed(1)}, vz));
          }
          #ifdef D03_SURF
          // 第 45.26 版：第三關的離岸距離直接用海岸距離場（和地形的岸線同一份），陸地那一側不畫（以前浪花會畫到岸上，成為一條寬的白帶）
          // 第 45.27 版：距離場只存到 ±127 m，再遠改用頂點的距離（原本整片停在 127 m，離岸幾百公尺內一律是碎浪帶：河面、港池裡一大塊一大塊的白斑，網格邊上一條直線）；
          //   浪的外露程度：河道、港池裡（被陸地、防波堤擋住的水域）沒有外海的湧浪，只留貼岸很細的一圈水花
          // 第 45.28 版（使用者回報：淡水河口方塊狀的浪花）：127 m 以外改用距離場 B 通道的離岸距離（20 m 一格、平滑內插），
          //   不再用浪花網格頂點的距離（那份距離來自舊的粗格地形，河中央也只有一兩百公尺，網格邊上切出直線、圓洞）
          float expo = 1.0;
          { vec3 cs = d3CoastAll(vW); float sd = cs.x; if (sd < 900.0) { if (sd > 0.0) discard; d = sd > -118.0 ? -sd : max(-sd, cs.z); expo = cs.y; } }
          #else
          float expo = 1.0;
          #endif
          float n1 = sNoise(vW * 0.012 + vec2(uT * 0.01, 0.0)), n2 = sNoise(vW * 0.09 - vec2(0.0, uT * 0.06)), n3 = sNoise(vW * 0.35 + vec2(uT * 0.2, -uT * 0.13));
          // 第 44.15 版（使用者回報：岸邊浪花有明顯的閃爍、摩爾紋）：細的雜訊和一道道浪頭比一個像素還細時，每個像素取到的值跳來跳去。
          //   依「一個像素蓋住多少公尺」把太細的雜訊淡成平均值，浪頭的邊緣至少有 1.5 個像素寬，浪頭密到看不清時改成平均的泡沫亮度
          float pxM = max(length(dFdx(vW)), length(dFdy(vW)));
          n3 = mix(0.5, n3, 1.0 - smoothstep(0.35, 0.9, pxM * 0.35));
          n2 = mix(0.5, n2, 1.0 - smoothstep(0.35, 0.9, pxM * 0.09));
          // 一道道往岸邊推進的浪：等「離岸距離」的線就是浪頭（和海岸線平行），約 7.5 秒一道、相隔約 45 公尺
          if (d < -1.0) discard;                                                           // 陸地上（地形會蓋住，不必畫）
          float ph = d / 62.0 + uT / 7.5 + n1 * 1.3;
          float cr = fract(ph);
          float fw = max(pxM / 62.0, fwidth(d) / 62.0);      // 一個像素跨過幾道浪（d 在近處改用逐像素高度，兩者取大）
          float ew = clamp(fw * 1.5, 0.05, 0.55);
          float band = smoothstep(0.0, ew, cr) * (1.0 - smoothstep(ew, 0.6, cr));      // 浪頭前緣銳利、後面拖著一大片散開的泡沫
          band = mix(band, 0.3, smoothstep(0.2, 0.6, fw));      // 第 44.15 版：浪頭比兩三個像素還密時，改用平均亮度（不再一條條閃）
          float zone = 1.0 - smoothstep(60.0, 420.0, d + (n1 - 0.5) * 140.0);               // 離岸三、四百公尺內開始碎成白浪，越近越白
          float brk = smoothstep(0.3, 0.75, n2 * 0.7 + n3 * 0.3 + zone * 0.3);
          float f = band * zone * brk * (0.6 + 0.4 * n3) * smoothstep(0.3, 0.75, expo);
          // 貼著海岸的白水帶：浪打上岸翻起的泡沫（寬度隨時間、位置起伏）
          float wash = (70.0 + 60.0 * n1 + 25.0 * sin(uT * 0.8 + n2 * 6.0)) * mix(0.12, 1.0, expo);      // 貼岸白水帶 50～150 公尺：在幾公里外也看得出一圈白浪（河道、港池裡只有幾公尺）
          float lip = (1.0 - smoothstep(wash * 0.35, wash, d)) * (0.5 + 0.5 * smoothstep(0.25, 0.7, n2 * 0.6 + n3 * 0.4)) * mix(0.35, 1.0, expo);
          float a = clamp(max(f, lip), 0.0, 1.0);
          #ifdef USE_FOG
            #ifdef FOG_EXP2
              float fogF = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
            #else
              float fogF = smoothstep(fogNear, fogFar, vFogDepth);
            #endif
            a *= 1.0 - clamp(fogF * 1.6, 0.0, 1.0);
          #endif
          a *= 1.0 - smoothstep(12000.0, 22000.0, gl_FragCoord.z / gl_FragCoord.w);
          vec3 col = vec3(0.9, 0.95, 1.0) * uLight;
          if (uLinOut > 0.5) col = pow(col, vec3(2.2));
          gl_FragColor = vec4(col, a * 0.92);
        }`,
    });
    if (d3) d03GeoUniforms(m.uniforms);
    return m;
  }
  private terrainMaterial(detail: THREE.Texture, ext: number, islIdx = -1, d3 = false): THREE.Material {
    if (this.low) { const tx = detail.clone(); tx.needsUpdate = true; tx.repeat.set(ext / 420, ext / 420); return new THREE.MeshLambertMaterial({ vertexColors: true, map: tx }); }
    const T = this.terrainTextures();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    if (d3) mat.defines = { D03_MAT: 1 };      // 第 45.25 版：著色器快取的識別要和一般地形分開（同一個 onBeforeCompile，產生的程式不同）
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { tSandD: { value: T.sandD }, tSandN: { value: T.sandN }, tGrassD: { value: T.grassD }, tGrassN: { value: T.grassN }, tRockD: { value: T.rockD }, tRockN: { value: T.rockN } });
      sh.uniforms.uWaterT = this.uWaterT;
      const hm = islandHMTexture(islIdx);
      sh.uniforms.uHM = { value: hm ? hm.tex : null }; sh.uniforms.uHMx = { value: hm ? hm.x : new THREE.Vector4(0, 0, 1, 0) };
      // 第 41.10c 版：海岸附近的陸地在畫面上只比水面高 1.5 公尺（沙灘平緩地接進海裡，浪才沖得上去）；
      // 離鏡頭越遠，海岸一帶整體往上抬（最多 12 公尺），避免遠處的沙灘和海面搶深度而閃爍
      sh.uniforms.uTreePx = TREE_PX;
      if (d3) {
        sh.uniforms.uD3 = this.uD3; sh.uniforms.tD3A = this.uD3A; sh.uniforms.tD3N = this.uD3N;
        sh.uniforms.uTBz = TREE_BURN.uBigZ; sh.uniforms.uTBk = TREE_BURN.uBigK; sh.uniforms.uTBt = TREE_BURN.uT;      // 45.82：MPBM、核彈燒過的地面
        sh.uniforms.uD3Mean = { value: D03_LAYER_MEAN.map((m) => new THREE.Vector3(m[0], m[1], m[2])) };
        d03GeoUniforms(sh.uniforms);
        sh.vertexShader = '#define D03_LAYERS\nattribute vec4 aW0; attribute vec4 aW1; attribute vec4 aW2; varying vec4 vW0; varying vec4 vW1; varying vec4 vW2;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vW0 = aW0; vW1 = aW1; vW2 = aW2;');
      }
      sh.vertexShader = 'uniform vec4 uHMx; attribute vec3 aTer; attribute float aH; attribute vec4 aFor; varying vec4 vFor; varying vec3 vTer; varying vec3 vTerW; varying vec3 vTerN;\n' + sh.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n#ifndef D03_LAYERS\n { vec3 wp0 = (modelMatrix * vec4(transformed, 1.0)).xyz; float cd = distance(wp0, cameraPosition); transformed.y += clamp((cd - 1800.0) * 0.0011, 0.0, 12.0) * (1.0 - smoothstep(0.0, 8.0, aH));\n' +
        `   /* 第 41.13 版：近處淺水的頂點抬到水面上 0.6 公尺（逐像素的海岸線會把多出來的部分丟掉） */ if (uHMx.w > 0.0 && transformed.y > -20.0 && transformed.y < 0.6) transformed.y = mix(transformed.y, 0.6, 1.0 - smoothstep(${(COAST_NEAR - 300).toFixed(1)}, ${COAST_NEAR.toFixed(1)}, cd)); }\n#endif\n`).replace('#include <project_vertex>',
        '#include <project_vertex>\n vFor = aFor; vTer = aTer; vTerW = (modelMatrix * vec4(transformed, 1.0)).xyz; vTerN = normalize(mat3(modelMatrix) * objectNormal);');
      sh.fragmentShader = HM_GLSL + TREE_FADE_GLSL + `varying vec4 vFor;
        uniform sampler2D tSandD; uniform sampler2D tSandN; uniform sampler2D tGrassD; uniform sampler2D tGrassN; uniform sampler2D tRockD; uniform sampler2D tRockN; uniform float uWaterT;
        varying vec3 vTer; varying vec3 vTerW; varying vec3 vTerN;
        vec3 terN;      // 貼圖法線（切線空間 xy）：留給法線那一段用
        float d3RdK = 0.0;      // 第 45.28 版：這個像素是路面的比例
        float d3PortK = 0.0;    // 45.28：港區鋪面的比例（法線用）
        vec4 d3Mk = vec4(0.0);  // 45.28：道路標線（顏色、覆蓋率）
        vec4 d3Lp = vec4(0.0);  // 45.28：路燈（照度、燈頭）
        // 第 41.12 版：消除貼圖重複（Inigo Quilez 的 texture repetition 技巧）：依低頻雜訊在幾組隨機位移之間平順切換，
        // 每次取兩個樣本混合；用 textureGrad 保留原本的 mip／各向異性濾波（位移不會造成接縫）
        float ntHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float ntNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(ntHash(i), ntHash(i + vec2(1.0, 0.0)), f.x), mix(ntHash(i + vec2(0.0, 1.0)), ntHash(i + vec2(1.0, 1.0)), f.x), f.y); }
        // 第 41.30 版：地面閃動（法線細節的鋸齒）。一個像素蓋住好幾個貼圖像素時，細的法線起伏在畫面上變成忽明忽暗的雜點，
        //   飛機一動就閃。依「這一層貼圖在這個像素的取樣密度」把法線強度淡掉（取兩個方向中較細的那個：斜看時另一方向交給非等向濾波）
        float nrmAA(vec2 uv) { float fp = min(length(dFdx(uv)), length(dFdy(uv))) * 1024.0; return 1.0 - smoothstep(0.9, 3.5, fp); }
        float pnoise(vec2 p) {      // 值雜訊，五次曲線內插（0～1）
          vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
          float a = ntHash(i), b = ntHash(i + vec2(1.0, 0.0)), c = ntHash(i + vec2(0.0, 1.0)), d = ntHash(i + vec2(1.0, 1.0));
          return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
        }
        vec4 texNT(sampler2D s, vec2 uv) {
          vec2 gx = dFdx(uv), gy = dFdy(uv);
          float l = ntNoise(uv * 0.37) * 8.0, f = fract(l), ia = floor(l), ib = ia + 1.0;
          vec4 a = textureGrad(s, uv + sin(vec2(3.0, 7.0) * ia), gx, gy);
          vec4 b = textureGrad(s, uv + sin(vec2(3.0, 7.0) * ib), gx, gy);
          vec4 d = a - b;
          return mix(a, b, smoothstep(0.2, 0.8, f - 0.1 * (d.x + d.y + d.z)));
        }
        #ifdef D03_LAYERS
        // 第 45.25 版：貼圖陣列版的 texNT（第三關的 12 層地表材質）
        // 45.55（手機地面全黑）：原本在「依權重跳過」的迴圈裡算 dFdx／dFdy 和用 texture() 取樣（隱含微分）。
        //   這在非一致的流程裡結果是未定義的：桌機和軟體顯示卡剛好算對，Adreno 等手機顯示卡會算出 0 或 NaN，整片地面變黑。
        //   改成：微分全部在迴圈外先算好，迴圈裡一律用 textureGrad；12 層也展開成固定的呼叫（不用區域陣列的動態索引）
        vec4 texNTA(sampler2DArray s, vec2 uv, float L, vec2 gx, vec2 gy) {
          float l = ntNoise(uv * 0.37 + L * 3.1) * 8.0, f = fract(l), ia = floor(l), ib = ia + 1.0;
          vec4 a = textureGrad(s, vec3(uv + sin(vec2(3.0, 7.0) * ia), L), gx, gy);
          vec4 b = textureGrad(s, vec3(uv + sin(vec2(3.0, 7.0) * ib), L), gx, gy);
          vec4 d = a - b;
          return mix(a, b, smoothstep(0.2, 0.8, f - 0.1 * (d.x + d.y + d.z)));
        }
        vec2 d3uN, d3uR, d3uF, d3uM, d3gNx, d3gNy, d3gRx, d3gRy, d3gFx, d3gFy, d3gMx, d3gMy;
        float d3nearK, d3microK, d3Ws;
        vec3 d3SumN, d3TnD;
        void d3Layer(float w, float Li, vec3 mean, bool rock) {
          if (w < 0.03) return;
          vec2 un = rock ? d3uR : d3uN, gx = rock ? d3gRx : d3gNx, gy = rock ? d3gRy : d3gNy;      // 岩石：陡坡從側面投影
          vec3 a = mix(textureGrad(tD3A, vec3(d3uF, Li), d3gFx, d3gFy).rgb, texNTA(tD3A, un, Li, gx, gy).rgb, d3nearK);
          if (d3microK > 0.01) a *= mix(vec3(1.0), textureGrad(tD3A, vec3(d3uM, Li), d3gMx, d3gMy).rgb / mean, d3microK * 0.6);
          d3SumN += w * a / mean;
          d3TnD += w * (texNTA(tD3N, un, Li, gx, gy).xyz * 2.0 - 1.0);
          d3Ws += w;
        }
        // 不重複的單一色帶 [c0, c1]：在一個像素（寬 fw）裡佔的比例（盒狀濾波，遠處自然收斂成平均值，不會閃）
        float pgSpan(float c, float c0, float c1, float fw) { fw = max(fw, 1e-3); return clamp((min(c + fw * 0.5, c1) - max(c - fw * 0.5, c0)) / fw, 0.0, 1.0); }
        /**
         * 台北港的鋪面（單位和 d3Sat 一樣：線性反射率 × 2.5），只依「離水邊多遠」（dW）分帶，不再有寫死的港區主軸與原點：
         *   45.28（導演：世界上不會有這種斜的道路格子）起堆場、後線就不畫格線；46.62（導演：台北港的貨櫃、吊車要根據新的地圖去調整）
         *   貨櫃與岸橋改照真實資料（d03TaipeiPort.ts）後，把只為斜格子留著的主軸（−15°／−27°）、原點 (−7300, 3000)／(−7300, 7100) 與格位、車道的計算拿掉。
         *   碼頭邊 0～42 m：淺色水泥，岸邊一條黃色警戒線，兩道岸橋軌道（照 tools/d03_port/taipei_port.py 的擺法：海側的腳離岸 8 m、陸側再往內 30 m），
         *   42 m 一條白線（貨櫃場從離水 44 m 開始）；再往內是一般水泥鋪面。【提案】反射率、標線尺寸
         */
        vec3 portGround(vec2 xz, float dW, float dWfw) {
          float n1 = pnoise(xz / 230.0), n2 = pnoise(xz / 41.0 + 5.1);
          vec3 white = vec3(1.55, 1.56, 1.52), yellow = vec3(1.5, 1.15, 0.28);
          vec3 conc = vec3(0.54, 0.553, 0.57) * (0.88 + 0.2 * n1 + 0.08 * (n2 - 0.5));
          vec3 ap = conc * 1.04;
          float rail = pgSpan(dW, 7.5, 8.5, dWfw) + pgSpan(dW, 37.5, 38.5, dWfw);
          float chan = pgSpan(dW, 6.6, 9.4, dWfw) + pgSpan(dW, 36.6, 39.4, dWfw);
          ap *= 1.0 - 0.25 * chan; ap = mix(ap, vec3(0.16, 0.155, 0.15), rail * 0.8);
          ap = mix(ap, yellow, pgSpan(dW, 2.4, 3.4, dWfw) * 0.8);
          ap = mix(ap, white * 0.85, pgSpan(dW, 41.7, 42.3, dWfw) * 0.7);
          float kAp = 1.0 - smoothstep(41.0, 44.0, dW);
          return ap * kAp + conc * (1.0 - kAp);
        }
        #endif
        ` + sh.fragmentShader.replace('void main() {', `void main() {
          #ifdef D03_LAYERS
          // 第 45.26 版：第三關的海岸、河岸照海岸距離場（20 m 一格的真實岸線，平順的曲線）逐像素裁切，遠近都一樣（不再隨距離換算法）；
          //   網格在海岸外一圈抬到水面上（見 d03Geo.ts），裁掉的地方看到底下的海面與岸壁
          vec3 d3cs = d3CoastAll(vTerW.xz);
          float d3sdf = d3cs.x;
          if (d3sdf < 0.0) discard;
          if (d3TunnelCut(vTerW, 0.0)) discard;      // 45.28：觀音山隧道的洞口
          if (vTerW.x > uD3DB.x && vTerW.x < uD3DB.z && vTerW.z > uD3DB.y && vTerW.z < uD3DB.w) discard;      // 46.27：翡翠細部區由 Shimen03（Detail）畫
          // 第 45.27 版：港區鋪面用（微分在分支外先算好）：離水邊的距離（近處用精確的距離場）與它在一個像素內的變化
          float pgDW = d3sdf < 118.0 ? d3sdf : max(d3sdf, d3cs.z);
          float pgDWfw = fwidth(pgDW);
          vec2 pgDx = dFdx(vTerW.xz), pgDy = dFdy(vTerW.xz);
          // 第 45.28 版：地面道路（真實街道的距離場）：路面的覆蓋率依「一個像素蓋住幾公尺」做邊緣反鋸齒，路比像素還細時是按面積淡掉（不閃）
          float d3Rd = d3Road(vTerW.xz), d3RdFw = max(fwidth(d3Rd), 0.04);
          d3RdK = (1.0 - smoothstep(-d3RdFw, d3RdFw, d3Rd)) * (1.0 - smoothstep(0.3, 0.6, vW2.x));      // 港區的鋪面另外畫
          { float mlin; vec4 md = d3MarkData(vTerW.xz, mlin); d3Mk = d3Mark(md, d3Rd, vTerW.xz); d3Mk.a *= mlin; ${/[?&]nogm=1/.test(typeof location !== 'undefined' ? location.search : '') ? 'd3Mk.a = 0.0;' : ''} d3Lp = d3Lamp(md, d3Rd, mlin); }
          if (uD3Lamp > 0.0) d3Lp.xyz += vec3(1.0, 0.92, 0.8) * d3CranePool(vTerW.xz) * 0.8 * uD3Lamp;      // 45.45（導演：港口吊車也有很大的光源）
          #else
          if (uHMx.w > 0.0 && length(vViewPosition) < ${COAST_NEAR.toFixed(1)} && hmVis(hmRaw(vTerW.xz)) < 0.5) discard;      // 逐像素的海岸線：這裡是海
          ${SEAFLOOR_DBG === 0 ? 'if (vTerW.y < 0.0) discard;' : SEAFLOOR_DBG === 2 ? 'if (vTerW.y < 0.0) { gl_FragColor = vec4(1.0, 0.0, 1.0, 1.0); return; }' : ''}      // 47.16 診斷 ?seafloor=0 海平面以下的地形不畫、=2 塗洋紅（查第一關海面綠灰色塊）
          #endif
        `).replace('#include <map_fragment>', `#include <map_fragment>
        {
          float dist = length(vViewPosition);
          float nearK = 1.0 - smoothstep(500.0, 2600.0, dist);
          vec2 uvN = vTerW.xz / 38.0, uvF = vTerW.xz / 410.0;
          float wSand = vTer.x, wRock = vTer.y, wSnow = vTer.z, wGrass = max(0.0, 1.0 - wSand - wRock - wSnow);
          // 岩石：陡坡改從側面投影
          float side = smoothstep(0.45, 0.75, 1.0 - abs(normalize(vTerN).y));
          vec2 uvS = vec2(vTerW.x + vTerW.z, vTerW.y) / 46.0;
          vec3 rockNear = mix(texNT(tRockD, uvN).rgb, texNT(tRockD, uvS).rgb, side);
          vec3 dRock = mix(texNT(tRockD, uvF).rgb, rockNear, nearK) / vec3(0.431, 0.363, 0.205);
          vec3 dGrass = mix(texNT(tGrassD, uvF).rgb, texNT(tGrassD, uvN).rgb, nearK) / vec3(0.446, 0.381, 0.143);
          vec3 dSand = mix(texNT(tSandD, uvF * 2.0).rgb, texNT(tSandD, uvN).rgb, nearK) / vec3(0.568, 0.524, 0.481);
          vec3 det = dSand * wSand + dRock * wRock + dGrass * wGrass + vec3(1.0) * wSnow;
          // 第 41.2 版：貼近地面時再疊一層 7 公尺一塊的細紋（原本最細是 38 公尺一塊，低空掠過時地面是糊的）
          float microK = 1.0 - smoothstep(90.0, 480.0, dist);
          vec2 uvM = vTerW.xz / 7.0, gMx = dFdx(uvM), gMy = dFdy(uvM); float aaM = nrmAA(uvM);      // 45.55：微分在分支外先算（手機顯示卡）
          if (microK > 0.01) {
            vec3 mic = (textureGrad(tSandD, uvM, gMx, gMy).rgb / vec3(0.568, 0.524, 0.481)) * wSand + (textureGrad(tRockD, uvM, gMx, gMy).rgb / vec3(0.431, 0.363, 0.205)) * wRock + (textureGrad(tGrassD, uvM, gMx, gMy).rgb / vec3(0.446, 0.381, 0.143)) * wGrass + vec3(1.0) * wSnow;
            det *= mix(vec3(1.0), mic, microK * 0.75);
          }
          det = max(vec3(0.0), vec3(1.0) + (det - 1.0) * (1.0 + 0.7 * wGrass + 1.5 * wSand));      // 草地與沙灘的貼圖本身對比很低，加強一些才看得出紋理
          // 第 45.25 版：第三關用 12 層的真實地表材質（頂點色就是各層平均色的加權，所以「貼圖 ÷ 平均色」乘上去，近看就是真實的材質）
          float d3on = 0.0; vec3 d3tn = vec3(0.0);
          vec3 portAlb = vec3(0.0); float portK = 0.0;
          #ifdef D03_LAYERS
          if (uD3.x > 0.5) {
            d3uN = uvN; d3uR = mix(uvN, uvS, side); d3uF = uvF; d3uM = vTerW.xz / 7.0;
            d3gNx = dFdx(d3uN); d3gNy = dFdy(d3uN); d3gRx = dFdx(d3uR); d3gRy = dFdy(d3uR);
            d3gFx = dFdx(d3uF); d3gFy = dFdy(d3uF); d3gMx = dFdx(d3uM); d3gMy = dFdy(d3uM);
            d3nearK = nearK; d3microK = microK; d3SumN = vec3(0.0); d3TnD = vec3(0.0); d3Ws = 0.0;
            d3Layer(vW0.x, 0.0, uD3Mean[0], false); d3Layer(vW0.y, 1.0, uD3Mean[1], false); d3Layer(vW0.z, 2.0, uD3Mean[2], false); d3Layer(vW0.w, 3.0, uD3Mean[3], true);
            d3Layer(vW1.x, 4.0, uD3Mean[4], true); d3Layer(vW1.y, 5.0, uD3Mean[5], false); d3Layer(vW1.z, 6.0, uD3Mean[6], false); d3Layer(vW1.w, 7.0, uD3Mean[7], false);
            d3Layer(vW2.x, 8.0, uD3Mean[8], false); d3Layer(vW2.y, 9.0, uD3Mean[9], false); d3Layer(vW2.z, 10.0, uD3Mean[10], false); d3Layer(vW2.w, 11.0, uD3Mean[11], false);
            vec3 sumN = d3SumN, tnD = d3TnD; float ws = d3Ws;
            if (ws > 0.0) { det = sumN / ws; d3tn = tnD / ws; d3on = 1.0; }
          }
          #endif
          // 遠處的變化收斂一點（太遠只剩雜訊）；色偏只保留一部分，島嶼的主色仍由頂點色決定
          float amt = mix(0.8, 1.0, nearK);
          float lum = dot(det, vec3(0.3, 0.55, 0.15));
          if (d3on > 0.5) diffuseColor.rgb *= mix(vec3(1.0), det, mix(0.85, 1.0, nearK));
          #ifdef D03_LAYERS
          vec2 d3fwW = fwidth(vTerW.xz);      // 45.55：微分在分支外先算（分支裡的 fwidth 在手機顯示卡上是未定義的）
          if (d3on > 0.5) {
            // 第 45.25 版：市區道路（和建築的街廓對齊：每 216 m 一條、寬 24 m，從 x、z = 0 起算）；線條依像素大小淡出（不會有摩爾紋）
            float wUrb = vW1.w + vW2.x * 0.3;
            if (wUrb > 0.05 && uD3G.y < 0.5) {      // 第 45.26 版：有衛星底色時不畫（真實的道路在衛星圖裡，建築也改成真實的位置）
              vec2 bp = vTerW.xz / 216.0, bf = fract(bp), fwb = d3fwW / 216.0;
              float aaR = 1.0 - smoothstep(0.03, 0.09, max(fwb.x, fwb.y));
              float rw = 24.0 / 216.0, ed = 1.5 / 216.0;
              float road = max(1.0 - smoothstep(rw - ed, rw, bf.x), 1.0 - smoothstep(rw - ed, rw, bf.y));
              float lane = max(smoothstep(rw * 0.5 - 0.6 / 216.0, rw * 0.5, bf.x) * (1.0 - smoothstep(rw * 0.5, rw * 0.5 + 0.6 / 216.0, bf.x)), smoothstep(rw * 0.5 - 0.6 / 216.0, rw * 0.5, bf.y) * (1.0 - smoothstep(rw * 0.5, rw * 0.5 + 0.6 / 216.0, bf.y)));
              lane *= step(0.5, fract((vTerW.x + vTerW.z) / 9.0)) * (1.0 - smoothstep(0.004, 0.012, max(fwb.x, fwb.y)));
              vec3 rc = mix(vec3(0.085, 0.087, 0.09), vec3(0.75, 0.74, 0.62), lane);
              diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * 0.62, rc, aaR), road * clamp(wUrb * 1.3, 0.0, 1.0));
            }
            // 樹冠（林地，從空中看到的是樹冠不是林下）：約 9 m 一株，一團一團受光的圓頂，彼此之間的縫隙偏暗；
            //   每株顏色不同（深綠、淺綠、少數偏黃綠）。小到快和像素一樣大時淡成平均的樹冠色（和遠處地形的樹冠色一致）
            float wFor = vW0.z;
            if (wFor > 0.05) {
              vec2 cp = vTerW.xz / 9.0, ci = floor(cp), cf = fract(cp), fwc = d3fwW / 9.0;
              float aaC = 1.0 - smoothstep(0.25, 0.6, max(fwc.x, fwc.y));
              vec3 avgC = vec3(0.0975, 0.1609, 0.0536);   // = 遠處樹冠色 (0.1,0.165,0.055) × CANOPY_SHADE × 1.25（和近處替身樹的亮度相近）
              vec3 cc = avgC; vec2 cn = vec2(0.0);
              if (aaC > 0.01) {
                float best = 9.0, best2 = 9.0; vec2 bo = vec2(0.0), bid = vec2(0.0);
                for (int yy = -1; yy <= 1; yy++) for (int xx = -1; xx <= 1; xx++) {
                  vec2 o = vec2(float(xx), float(yy)), id = ci + o;
                  vec2 jit = vec2(fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5), fract(sin(dot(id, vec2(269.5, 183.3))) * 43758.5));
                  float rad = 0.55 + 0.35 * jit.x;
                  vec2 dv = o + jit - cf; float dd = length(dv) / rad;
                  if (dd < best) { best2 = best; best = dd; bo = dv / rad; bid = id; } else if (dd < best2) best2 = dd;
                }
                float hsh = fract(sin(dot(bid, vec2(41.7, 289.3))) * 43758.5);
                vec3 tint = hsh < 0.45 ? vec3(0.78, 0.95, 0.72) : hsh < 0.8 ? vec3(1.05, 1.18, 0.85) : hsh < 0.93 ? vec3(1.2, 1.2, 0.7) : vec3(0.85, 0.9, 0.7);
                float dome = sqrt(max(0.0, 1.0 - best * best));
                float gap = smoothstep(0.75, 1.05, best);
                vec3 crown = avgC * tint * (0.75 + 0.5 * dome) * (1.0 - 0.55 * gap);
                cc = mix(avgC, crown, aaC);
                cn = -bo * (1.0 - gap) * 0.9 * aaC;      // 圓頂的法線（朝外傾）：受光面亮、背光面暗
              }
              float cov = clamp(wFor * 1.3, 0.0, 1.0);
              // 第 45.26 版：有衛星底色時樹冠只當明暗變化（顏色是衛星圖的林地顏色）
              if (uD3G.y > 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * cc / avgC, cov * 0.85);
              else diffuseColor.rgb = mix(diffuseColor.rgb, cc, cov);
              d3tn.xy = mix(d3tn.xy, cn, cov);
            }
            // 水田：田埂圍出約 42 × 26 m 的田塊，每塊的生長階段不同（剛灌水的水面、秧苗、成熟）
            float wPad = vW2.y;
            if (wPad > 0.05) {
              vec2 fp = vTerW.xz / vec2(42.0, 26.0), id = floor(fp), ff = fract(fp), fwp = d3fwW / vec2(42.0, 26.0);
              float aaP = 1.0 - smoothstep(0.15, 0.45, max(fwp.x, fwp.y));
              float hs = fract(sin(dot(id + floor(vTerW.xz / 600.0) * 3.1, vec2(12.9898, 78.233))) * 43758.5453);
              vec3 stage = hs < 0.28 ? vec3(0.62, 0.78, 0.92) : hs < 0.62 ? vec3(0.9, 1.08, 0.75) : hs < 0.9 ? vec3(0.8, 0.95, 0.62) : vec3(1.25, 1.12, 0.6);
              float bw = vec2(0.9 / 42.0, 0.9 / 26.0).x;
              float bund = max(1.0 - smoothstep(0.0, 1.0 / 42.0, min(ff.x, 1.0 - ff.x)), 1.0 - smoothstep(0.0, 1.0 / 26.0, min(ff.y, 1.0 - ff.y)));
              vec3 pc = mix(diffuseColor.rgb * stage, uD3G.y > 0.5 ? diffuseColor.rgb * 0.72 : vec3(0.23, 0.22, 0.14), bund * 0.8);
              diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * mix(vec3(1.0), stage, 0.5), pc, aaP), clamp(wPad * 1.4, 0.0, 1.0));
            }
            // 第 45.27 版：台北港的鋪面（取代 45.26 版疊在衛星色上的格線；衛星影像拍的是填海中的港區）：見 portGround
            if (uD3G.y > 0.5 && vTerW.x < -3000.0) { portK = smoothstep(0.3, 0.6, vW2.x); d3PortK = portK; if (portK > 0.0) portAlb = portGround(vTerW.xz, pgDW, pgDWfw); }
          }
          #endif
          else diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(lum), det, 0.75), amt);
          // ---- 第 41.1 版：逐像素的地表變化（原本地表種類只記在網格頂點上，每 80 公尺一個值，中間是平滑的漸層，遠看是一片糊糊的綠）
          //      三種尺度的雜訊（直接取現有貼圖的大範圍取樣，不必另外帶圖）：約 2.9 公里的大塊、780 公尺的林地、190 公尺的碎塊
          float hT = vTerW.y - 14.0;
          // 第 41.38 版：這三個雜訊改成程式算的平滑雜訊（五次曲線內插、座標轉一個角度），不再借用地表貼圖。
          //   原本照一般貼圖取樣：mip 隨距離改變，加上林地／乾草地的門檻很銳利，中距離時貼圖像素被放大成一塊一塊沿著東西南北排列的方格，
          //   靠近時 mip 換了，花樣也跟著變（使用者截圖：地面明顯切塊、靠近時會變化）
          float nA = (pnoise(mat2(0.8, -0.6, 0.6, 0.8) * vTerW.xz / 1450.0) - 0.5) * 0.9;
          float nB = (pnoise(mat2(0.6, 0.8, -0.8, 0.6) * vTerW.xz / 390.0 + 7.3) - 0.5) * 0.9;
          float nC = (pnoise(mat2(0.96, -0.28, 0.28, 0.96) * vTerW.xz / 95.0 + 3.1) - 0.5) * 0.9;
          float land = (1.0 - wSand) * (1.0 - wSnow);
          // 林地與草地：邊界清楚的一塊一塊，林地深、乾草地偏黃
          float forestK = smoothstep(-0.04, 0.10, nB * 0.8 + nA * 0.6 + nC * 0.15) * wGrass * land * (1.0 - d3on);
          float dryK = smoothstep(0.06, 0.22, -(nB * 0.7 + nA * 0.5) + nC * 0.2) * wGrass * land * (1.0 - d3on);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.68, 0.82, 0.64), forestK * 0.6);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(1.22, 1.12, 0.74), dryK * 0.6);
          diffuseColor.rgb *= 1.0 + clamp(nA, -0.5, 0.5) * 0.22 * land;
          // 露岩：依每個像素的坡度（加上碎塊雜訊打散邊界），不再只靠頂點
          float slopeP = 1.0 - normalize(vTerN).y;
          float rockP = smoothstep(0.24, 0.40, slopeP + nC * 0.10 + nB * 0.04) * land * (1.0 - d3on);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.33, 0.31, 0.27) * dRock * (0.9 + 0.3 * nC), rockP * 0.75);
          // 岩壁上的橫向層理（沉積岩的條紋），只在陡坡出現
          float strata = sin(hT * 0.085 + nA * 5.0 + nC * 1.5) * 0.5 + 0.5;
          diffuseColor.rgb *= 1.0 - 0.12 * strata * smoothstep(0.38, 0.6, slopeP) * land;
          // 雪線：被雜訊打散，沿著山脊往下延伸
          float snowP = smoothstep(1420.0, 1640.0, hT + nB * 160.0 + nC * 60.0) * (1.0 - smoothstep(0.45, 0.62, slopeP));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.91, 0.93), snowP * (1.0 - wSnow) * 0.9 * (1.0 - d3on));
          // 海岸：貼近水面的沙是濕的，顏色較深
          float wy = vTerW.y;
          #ifdef D03_LAYERS
          if (uD3G.x > 0.5) wy = min(vTerW.y, 0.5 + d3sdf * 0.16);      // 第 45.26 版：網格在海岸被抬過，濕沙與沖上岸的浪改用「離岸距離」換算的高度
          #endif
          diffuseColor.rgb *= mix(mix(0.66, 1.0, smoothstep(0.8, 4.5, wy)), 1.0, portK);      // 45.27：碼頭邊是乾的水泥（原本沿岸一條深色的濕沙帶）
          // 第 41.10c 版：浪沖上沙灘。水面以上 0～3 公尺的地方，一道白色的浪花線週期性地往上沖、再退回去，
          // 浪花線以下蓋一層薄薄的海水（偏青藍、比較暗）；沿著海岸的位置不同，沖上來的時間與高度也不同
          {
            float washK = (1.0 - smoothstep(4000.0, 9000.0, dist)) * (1.0 - smoothstep(5.0, 6.5, wy));
            // 第 41.30 版：海岸閃動。浪花線只有約 0.5 公尺高，遠一點在畫面上不到一個像素，飛機一動就一閃一閃（實測閃動最集中的地方）。
            //   依一個像素涵蓋的高度差淡掉：一個像素超過約 0.35 公尺高時浪花線開始變淡、0.9 公尺以上不畫（薄薄的海水色保留一部分）
            float wAA = 1.0 - smoothstep(0.35, 0.9, fwidth(wy));
            if (washK > 0.001) {
              float wn = texture2D(tRockD, vTerW.xz / 70.0).g / 0.363 - 1.0;
              float wn2 = texture2D(tGrassD, vTerW.xz / 23.0 + vec2(uWaterT * 0.01, 0.0)).r / 0.446 - 1.0;
              float cyc = uWaterT * 0.62 + nA * 7.0 + wn * 2.2;
              float run = pow(0.5 + 0.5 * sin(cyc), 1.8);                     // 沖上來快、停一下、退回去
              float washH = 0.3 + 4.2 * run + wn2 * 0.35;      // 浪最高沖到水面以上約 4.5 公尺（沙灘上約 40～60 公尺寬的一帶）
              #ifdef D03_LAYERS
              // 第 45.25 版：第三關有大片很平的低地（沙洲、填海地、碼頭）：浪只沖到水面上 1.8 公尺以內（否則整片都是白泡沫），碼頭水泥地上沒有浪
              washH = 0.3 + 1.2 * run + wn2 * 0.2; washK *= 1.0 - smoothstep(0.3, 0.6, vW2.x);
              #endif
              float film = 1.0 - smoothstep(washH - 0.45, washH, wy);
              float lip = smoothstep(washH - 0.7, washH - 0.15, wy) * (1.0 - smoothstep(washH - 0.1, washH + 0.12, wy));
              float bub = smoothstep(0.1, 0.6, wn2 + 0.35);                   // 浪花有疏有密
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.75, 0.85), film * 0.7 * washK * mix(0.5, 1.0, wAA));
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.45, 1.5, 1.55), lip * bub * washK * wAA * (0.55 + 0.45 * run));
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.3, 1.35, 1.4), film * smoothstep(0.55, 0.9, wn2 + 0.2) * 0.35 * washK * wAA);   // 退浪留下的泡沫
            }
          }
          float nK = 1.0 - smoothstep(1500.0, 5200.0, dist);
          vec3 tn = (texNT(tSandN, uvN).xyz * 2.0 - 1.0) * wSand * 0.6 + (texNT(tRockN, mix(uvN, uvS, side)).xyz * 2.0 - 1.0) * wRock * 1.5 + (texNT(tGrassN, uvN).xyz * 2.0 - 1.0) * wGrass * 0.9;
          if (d3on > 0.5) tn = d3tn;
          terN = vec3(tn.xy * nK * nrmAA(uvN), 0.0);
          if (microK > 0.01) { terN.xy += ((textureGrad(tRockN, uvM, gMx, gMy).xy * 2.0 - 1.0) * (wRock * 1.2 + wSand * 0.3) + (textureGrad(tGrassN, uvM, gMx, gMy).xy * 2.0 - 1.0) * wGrass * 0.8) * microK * aaM; }
          // 中尺度的法線起伏（約 260 公尺一塊，16 公里外才淡出）：遠看山體有稜有角，不是光滑的土丘
          vec3 tnM = texture2D(tRockN, vTerW.xz / 260.0 + 0.23).xyz * 2.0 - 1.0;
          vec3 tnL = texture2D(tRockN, vTerW.xz / 1150.0 + 0.61).xyz * 2.0 - 1.0;
          terN.xy += (tnM.xy * (0.55 + 0.9 * max(wRock, rockP)) * nrmAA(vTerW.xz / 260.0) + tnL.xy * 0.5 * nrmAA(vTerW.xz / 1150.0)) * land * (1.0 - smoothstep(7000.0, 17000.0, dist));
          // 42.97：遠處的樹（次像素）改由地表畫出樹冠色，見 TREE_FADE_GLSL
          #ifdef D03_LAYERS
          if (uD3G.y > 0.5) {
            d3Base = mix(d3Sat(vTerW.xz), portAlb, portK);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), d3PhK * 0.75);      // 46.16：航照範圍：程序地表細節色（沙、草）大幅減弱，照片本身就有細節      // 第 45.26 版：衛星底色（遠處的林地本來就是樹冠的顏色，不再另外疊樹冠色）；45.27：港區是鋪面
            // 第 45.28 版（使用者回報：市區與道路沒做好）：真實街道的柏油路面（單位同 d3Sat：線性反射率 × 2.5）【提案】反射率約 0.07、路緣 1.2 m 的淺色水泥邊
            if (uD3G.w > 0.5) {
              float aN = pnoise(vTerW.xz / 55.0), aM = pnoise(vTerW.xz / 9.0 + 3.7);
              vec3 asph = vec3(0.075, 0.076, 0.08) * (0.84 + 0.26 * aN + 0.12 * (aM - 0.5));      // 45.28（導演給的參考圖：深色柏油）
              float curb = pgSpan(d3Rd, 0.0, 1.2, d3RdFw * 2.0) * (1.0 - smoothstep(0.3, 0.6, vW2.x)) * (1.0 - d3RdArena);      // 45.98：範圍外（16 m 一格）不畫路緣
              // 45.28（導演：三重區完整化、精緻化）：建築之間的空地是水泥鋪面：衛星底色去掉米黃色、壓暗，保留明暗變化【提案】
              { float ub = d3Urban(vTerW.xz) * (1.0 - d3PortK);
                ub = mix(ub, smoothstep(0.0, 0.55, ub) * (1.0 - smoothstep(14.0, 40.0, length(pgDx) + length(pgDy))), d3RdArena);
                ub *= 1.0 - d3PhK;      // 46.16：航照範圍不再疊程序鋪面（照片裡就是真的鋪面、屋頂）      // 45.98：整張地圖的鋪面遮罩（建築密度推估）中間值拉高；很遠（一個像素蓋住幾十公尺）就不鋪，免得遠山上零星的點、地平線一條帶
                if (ub > 0.0) { float lu = dot(d3Base, vec3(0.3, 0.55, 0.15));
                  // 45.98（士林、內湖的鋪面在陽光下仍像米黃沙地）：範圍外的鋪面改成固定的偏冷灰水泥／柏油混合（反射率約 0.05～0.07），只留一點衛星圖的明暗
                  vec3 pave = mix(vec3(0.98, 0.98, 1.0) * min(lu, 0.42) * 0.78, vec3(0.92, 0.96, 1.04) * mix(0.15, min(lu, 0.3) * 0.6, 0.35), d3RdArena) * (0.9 + 0.2 * pnoise(vTerW.xz / 23.0 + 5.3));
                  d3Base = mix(d3Base, pave, ub);
                  #ifdef D3_URB_DBG
                  d3Base = mix(d3Base, vec3(2.0, 0.0, 2.0), ub);
                  #endif
                  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9 + 0.1 * pnoise(vTerW.xz / 7.3 + 2.1)), ub * 0.85); } }      // 45.98（士林、內湖的鋪面看起來仍偏米黃）：鋪面上不再疊沙地／草地的細節色，只留中性的水泥紋理
              d3Base = mix(d3Base, vec3(0.62, 0.62, 0.6), curb * 0.45);
              d3Base = mix(d3Base, asph, d3RdK);
              d3Base = mix(d3Base, d3Mk.rgb, d3Mk.a * d3RdK);
              float mK = 1.0 - smoothstep(0.4, 1.2, length(pgDx) + length(pgDy));      // 柏油的細碎紋理（約 3 m）只在看得出來的距離
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.94 + 0.12 * mix(0.5, pnoise(vTerW.xz / 3.1 + 9.1), mK)), d3RdK);
            }
          }
          else
          #endif
          diffuseColor.rgb = mix(diffuseColor.rgb, vFor.rgb, vFor.a * treeFade(dist));
        }`).replace('#include <color_fragment>', `#ifdef D03_LAYERS
          if (uD3G.y > 0.5) diffuseColor.rgb *= d3Base; else diffuseColor.rgb *= vColor;
          diffuseColor.rgb = treeBurnGround(diffuseColor.rgb, vTerW.xz);      // 45.82：MPBM、核彈燒過的地面（見 world/treeBurn.ts）
        #else
        #include <color_fragment>
        #endif`).replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        // 貼圖是沿世界的 X／Z 鋪的：法線圖的紅色 = 朝 +X、綠色 = 朝 +Z
        normal = normalize(normal + (viewMatrix * vec4(terN.x, 0.0, terN.y, 0.0)).xyz * 0.9 * (1.0 - 0.85 * d3RdK));      // 45.28：路面是平的
        #ifdef D03_LAYERS
        normal = normalize(mix(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), d3PortK));      // 45.28（導演：人造水泥地不該有地形起伏）：港區鋪面的法線一律朝上
        #endif`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        #ifdef D03_LAYERS
        totalEmissiveRadiance += diffuseColor.rgb * d3Lp.xyz + vec3(1.0, 0.86, 0.66) * d3Lp.w * 3.0;      // 45.28：路燈的光圈（照在路面上）＋燈頭
        #endif`);
      // 第 45.25 版：第三關的定義與貼圖陣列要放在整段著色器最前面（上面那一段會把共用的函式接在前面，定義放早了會被擠到後面）
      if (d3) sh.fragmentShader = (URB_DBG ? '#define D3_URB_DBG\n' : '') + '#define D03_LAYERS\nprecision highp sampler2DArray;\nuniform vec4 uD3; uniform sampler2DArray tD3A; uniform sampler2DArray tD3N; uniform vec3 uD3Mean[12]; varying vec4 vW0; varying vec4 vW1; varying vec4 vW2;\nvec3 d3Base = vec3(1.0);\n' + D03_GEO_GLSL + BURN_GROUND_GLSL + sh.fragmentShader;
      // 第 45.35 版：手機診斷（見 U_DIAG）：蓋過最後的輸出
      sh.uniforms.uDiag = U_DIAG;
      sh.fragmentShader = 'uniform float uDiag;\n' + sh.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
        if (uDiag > 0.5) {
          vec3 dg = diffuseColor.rgb;
          #ifdef D03_LAYERS
          if (uDiag > 1.5 && uDiag < 2.5) dg = d3Base;
          #endif
          if (uDiag > 2.5 && uDiag < 3.5) dg = normal * 0.5 + 0.5;
          if (uDiag > 3.5 && uDiag < 4.5) dg = reflectedLight.directDiffuse;
          if (uDiag > 4.5 && uDiag < 5.5) dg = reflectedLight.indirectDiffuse;
          if (uDiag > 5.5) { bvec3 bn = isnan(outgoingLight), bi = isinf(outgoingLight); dg = (any(bn) || any(bi)) ? vec3(1.0, 0.0, 0.0) : dot(outgoingLight, vec3(1.0)) < 1e-4 ? vec3(0.0, 1.0, 0.0) : vec3(0.5); }
          gl_FragColor = vec4(sqrt(clamp(dg, 0.0, 1.0)), 1.0);
        }`);
    };
    addCloudShadow(mat);      // 第 41.25 版：雲影
    return mat;
  }
  /**
   * 樹：每座島一批實例化的針葉樹（四面的錐體，一棵 4 個三角形）。只是畫面上的東西，不影響碰撞與地形高度。
   * 長在 30 公尺以上、半山腰以下、坡度不陡的地方，成片分布（用雜訊決定哪裡是樹林、哪裡是空地）；位置由島的種子決定，每次都一樣。
   * 每座島最多 36,000 棵（第 41.1 版由 16,000 提高，樹幹改六面）。
   */
  private addTrees(isl: Island, cand: number[], cell: number, meshH: (x: number, z: number) => number, treeCap?: number, onTree?: (x: number, z: number, c: THREE.Color) => void) {
    const r = mulberry32(isl.seed * 7919 + 13), cap = treeCap ?? 36000;
    const xs: number[] = [];
    // cand = 地形網格上適合長樹的格點（高度、坡度已經篩過）；每一格依樹林的分布放 0～3 棵，位置在格子裡隨機錯開
    const keep = Math.min(1, (cap / 3.1) / Math.max(1, cand.length / 2 * 0.55));      // 格點太多時等比例抽稀，總數不超過上限
    for (let i = 0; i < cand.length && xs.length < cap * 4; i += 2) {
      const cx = cand[i], cz = cand[i + 1];
      // 樹林的分布：大塊的林地＋邊緣零散的樹
      const f = Math.sin(cx / 730 + isl.seed) * Math.cos(cz / 610 - isl.seed * 0.7) + 0.6 * Math.sin(cx / 190 + cz / 240);
      if (f < -0.35 + r() * 0.5 || r() > keep) continue;
      const k = 2 + Math.floor(r() * 3);
      for (let j = 0; j < k; j++) {
        const x = cx + (r() - 0.5) * cell, z = cz + (r() - 0.5) * cell, h = meshH(x, z);
        if (h < 44) continue;      // 原始海拔 30 公尺以上（畫面上 +14）
        xs.push(x, h, z, r());
      }
    }
    const n = xs.length / 4;
    if (!n) return;
    // 第 41.12 版：兩種樹。低處（畫面高度 150 公尺以下）多半是闊葉樹，高處是針葉樹，林子看起來是混合林，不是一片尖錐
    if (!this.treeGeo) {
      this.treeGeo = coniferGeometry(); this.broadGeo = broadleafGeometry();
      // 第 41.14 版：樹葉用貼圖卡片（枝條、葉叢），透明的部分以 alpha 測試挖掉；樹幹用同一張貼圖的樹皮區域
      this.treeMat = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, map: foliageTexture(), alphaTest: 0.42 });
      this.treeMat.toneMapped = false; this.groundMats.push(this.treeMat); addCloudShadow(this.treeMat); addFoliageAA(this.treeMat);
    }
    const isBroad = (i: number) => { const h = xs[i * 4 + 1], k = xs[i * 4 + 3]; return h < 150 ? ((k * 13.1) % 1) < 0.7 : h < 260 ? ((k * 13.1) % 1) < 0.25 : false; };
    // 遠處用簡單的錐體（一棵 6 個三角形）：幾公里外看不出差別，畫面上的三角形數量才不會暴增
    if (!this.farTreeGeo) {
      const g = new THREE.ConeGeometry(0.5, 1, 6, 1, true); g.translate(0, 0.5, 0); this.farTreeGeo = g;
      const m = new THREE.MeshLambertMaterial({ color: 0xffffff }); m.toneMapped = false; this.groundMats.push(m);
      // 一座島的簡單樹是一次繪製；正在用細緻樹的區塊，在著色器裡把那些錐體縮成一點（和 updateTreeLod 用同一套區塊判斷，不會有缺口）
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uTreeCam = this.uTreeCam; sh.uniforms.uTreePx = TREE_PX;
        sh.vertexShader = 'uniform vec3 uTreeCam;\n' + TREE_FADE_GLSL + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          {
            vec2 tp = vec2(instanceMatrix[3].x, instanceMatrix[3].z);
            vec2 tc = (floor(tp / ${TREE_TILE.toFixed(1)}) + 0.5) * ${TREE_TILE.toFixed(1)};
            if (uTreeCam.y < ${TREE_NEAR_ALT.toFixed(1)} && distance(tc, uTreeCam.xz) < ${(TREE_TILE * 0.71 + TREE_NEAR).toFixed(1)}) transformed = vec3(0.0);
            // 42.97：太小的樹（次像素）縮掉，由地表的樹冠色接手
            transformed *= 1.0 - treeFade(distance((modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz, cameraPosition));
          }`);
      };
      addCloudShadow(m);
      this.farTreeMat = m;
    }
    // 依 2.5 公里的區塊分組：每一塊各自決定用細緻的樹或簡單的錐體（鏡頭附近幾公里才用細緻的）
    const TILE = TREE_TILE, tiles = new Map<string, number[]>();
    const far = new THREE.InstancedMesh(this.farTreeGeo!, this.farTreeMat!, n);
    let fi = 0;
    for (let i = 0; i < n; i++) { const key = Math.floor(xs[i * 4] / TILE) + ',' + Math.floor(xs[i * 4 + 2] / TILE); let a = tiles.get(key); if (!a) tiles.set(key, (a = [])); a.push(i); }
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    const tilt = new THREE.Quaternion(), ax = new THREE.Vector3();
    for (const [key, ids] of tiles) {
      let nb = 0; for (const i of ids) if (isBroad(i)) nb++;
      const meshC = new THREE.InstancedMesh(this.treeGeo, this.treeMat!, Math.max(1, ids.length - nb));
      const meshB = new THREE.InstancedMesh(this.broadGeo!, this.treeMat!, Math.max(1, nb));
      let ic = 0, ib = 0;
      for (const i of ids) {
        const k = xs[i * 4 + 3], broad = isBroad(i);
        const ht = broad ? 13 + 9 * k : 18 + 18 * k, w = ht * (broad ? 0.8 + 0.25 * ((k * 7.3) % 1) : 0.42 + 0.14 * ((k * 7.3) % 1));
        p.set(xs[i * 4], xs[i * 4 + 1] - 1.0, xs[i * 4 + 2]);      // 樹放在畫出來的網格表面；再往下埋一點，斜坡上不會懸空
        q.setFromAxisAngle(up, k * 6.283);
        ax.set(Math.cos(k * 40), 0, Math.sin(k * 40)); tilt.setFromAxisAngle(ax, (((k * 91.7) % 1) - 0.5) * 0.1); q.premultiply(tilt);      // 每棵稍微歪一點
        sc.set(w, ht, w * (0.9 + 0.2 * ((k * 5.1) % 1)));
        M.compose(p, q, sc);
        const v = 0.78 + 0.44 * ((k * 3.7) % 1), hue = ((k * 17.3) % 1);
        // 第 41.14 版：深綠（原本偏黃綠，黃昏的光一照整片變成黃色）
        if (broad) col.setRGB((0.17 + 0.06 * hue) * v, (0.3 + 0.05 * hue) * v, (0.1 - 0.02 * hue) * v);
        else col.setRGB((0.09 + 0.03 * hue) * v, (0.21 + 0.04 * hue) * v, (0.12 + 0.03 * hue) * v);
        col.convertSRGBToLinear();
        if (broad) { meshB.setMatrixAt(ib, M); meshB.setColorAt(ib, col); ib++; }
        else { meshC.setMatrixAt(ic, M); meshC.setColorAt(ic, col); ic++; }
        far.setMatrixAt(fi, M); far.setColorAt(fi, col.multiplyScalar(broad ? 0.85 : 0.8)); fi++;
        if (onTree) onTree(xs[i * 4], xs[i * 4 + 2], col);
      }
      meshC.count = ic; meshB.count = ib;
      for (const mesh of [meshC, meshB]) {
        mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.frustumCulled = false; mesh.visible = false;
        if (mesh.count) { this.scene.add(mesh); (this.scene.userData.depthSkip ||= []).push(mesh); }
      }
      const [tx, tz] = key.split(',').map(Number);
      this.treeLod.push({ x: (tx + 0.5) * TILE, z: (tz + 0.5) * TILE, r: TILE * 0.71, near: [meshC, meshB] });
    }
    far.instanceMatrix.needsUpdate = true; if (far.instanceColor) far.instanceColor.needsUpdate = true;
    far.frustumCulled = false; this.scene.add(far);
    // 第 41.37 版：遠處的簡單樹也不參加「只寫深度」的補畫：那一次的統一材質在實例化與一般網格之間切換，three.js 每幀重算兩次著色器參數
    (this.scene.userData.depthSkip ||= []).push(far);
    this.treeCount += n;
  }
  private broadGeo: THREE.BufferGeometry | null = null;
  private farTreeGeo: THREE.BufferGeometry | null = null;
  private farTreeMat: THREE.MeshLambertMaterial | null = null;
  private treeLod: { x: number; z: number; r: number; near: THREE.InstancedMesh[] }[] = [];
  private uTreeCam = { value: new THREE.Vector3(0, 1e9, 0) };
  /** 樹的細緻度：每 2.5 公里一塊，鏡頭附近 3.5 公里內（而且高度 4 公里以下）用細緻的樹，其餘用簡單的錐體 */
  private updateTreeLod(cam: THREE.Vector3) {
    for (const t of this.treeLod) {
      const near = Math.hypot(cam.x - t.x, cam.z - t.z) < t.r + TREE_NEAR && cam.y < TREE_NEAR_ALT;
      for (const m of t.near) m.visible = near && m.count > 0;
    }
    this.uTreeCam.value.copy(cam);
  }
  private treeGeo: THREE.BufferGeometry | null = null;
  private treeMat: THREE.MeshLambertMaterial | null = null;
  /** 樹的總數（除錯與驗收用） */
  treeCount = 0;

  /**
   * 第 43.08 版：換地圖（第二關有自己的地形）。目前這張地圖的島嶼網格、樹、淺水環全部拿掉，再照 terrain.ts 目前的地圖重建。
   * 共用的東西（樹的形狀與材質）留著。setWeather 每次出擊都會呼叫，地圖沒變就什麼都不做
   */
  private islandObjs: THREE.Object3D[] = [];
  /** 46.39：本體地形網格（粗格有 userData.lods 的每幀換精細度） */
  private gndMeshes: THREE.Mesh[] = [];
  private islandsMap = '';
  /** 47.12：每次換地圖重建島嶼 +1；非同步建的東西（岸壁）回來時比對，不是同一次就丟掉 */
  private islandGen = 0;
  private syncIslands() {
    if (this.islandsBuilt && this.islandsMap === terrainMap()) return;
    if (this.patchQ) { this.patchQ = null; D03_LOADING.n--; }      // 46.15：分幀建到一半換地圖
    if (this.islandsBuilt) {
      const gone = new Set(this.islandObjs), keep = new Set<any>([this.treeMat, this.farTreeMat]), shared = new Set<any>([this.treeGeo, this.broadGeo, this.farTreeGeo]);
      for (const o of this.islandObjs) {
        this.scene.remove(o);
        const m = o as THREE.Mesh;
        if (m.geometry && !shared.has(m.geometry)) m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const mt of mats) if (!keep.has(mt)) { mt.dispose(); const i = this.groundMats.indexOf(mt); if (i >= 0) this.groundMats.splice(i, 1); }
      }
      this.mirrorHide = this.mirrorHide.filter((o) => !gone.has(o));
      if (this.scene.userData.depthSkip) this.scene.userData.depthSkip = (this.scene.userData.depthSkip as THREE.Object3D[]).filter((o) => !gone.has(o));
      this.treeLod.length = 0; this.treeCount = 0; this.islandObjs = []; this.gndMeshes.length = 0;
      for (const t of hmTexCache.values()) t.dispose();
      hmTexCache.clear();
      this.islandsBuilt = false;
    }
    this.islandGen++;
    const before = new Set(this.scene.children);
    this.buildIslands();
    this.islandObjs = this.scene.children.filter((o) => !before.has(o));
    this.islandsMap = terrainMap();
  }
  private buildIslands() {
    if (this.islandsBuilt) return; this.islandsBuilt = true;
    // 細節貼圖：近看時地表有顆粒變化，不會是一整片平滑色塊
    const detail = noiseTexture(256, (ctx, sz) => {
      const r = mulberry32(99), img = ctx.createImageData(sz, sz);
      for (let i = 0; i < sz * sz; i++) { const v = 150 + Math.floor(r() * 105); img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255; }
      ctx.putImageData(img, 0, 0);
      ctx.globalAlpha = 0.35; ctx.filter = 'blur(2px)'; ctx.drawImage(ctx.canvas, 0, 0); ctx.filter = 'none'; ctx.globalAlpha = 1;
    });
    detail.wrapS = detail.wrapT = THREE.RepeatWrapping; detail.anisotropy = 8;      // 第 45.26 版：2 → 8（斜看的地面細節紋理不再糊成條紋、閃爍） detail.colorSpace = THREE.SRGBColorSpace;
    const sand = new THREE.Color(0xd9cba0), grass = new THREE.Color(0x5d8a3e), forest = new THREE.Color(0x2c5530), scrub = new THREE.Color(0x7d8a52),
      rock = new THREE.Color(0x7c766b), cliff = new THREE.Color(0x5e594f), snow = new THREE.Color(0xf2f5f7);
    const c = new THREE.Color();
    const shallowTex = noiseTexture(128, (ctx, sz) => {
      const g = ctx.createRadialGradient(sz / 2, sz / 2, sz * 0.18, sz / 2, sz / 2, sz / 2);
      g.addColorStop(0, 'rgba(90,215,205,0.85)'); g.addColorStop(0.55, 'rgba(60,180,190,0.5)'); g.addColorStop(1, 'rgba(40,140,170,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, sz, sz);
    });
    // 第 45.25 版：地形一塊一塊建（第一、二關：一座島一塊）。第三關：14.4 km 的方塊各一塊（格距 72 m，和資料一樣），
    //   台北港＋淡水河口另外用 36 m 的細網格；粗網格把細格範圍內的三角形拿掉，細網格只留範圍內的三角形，兩者剛好拼起來
    const D3 = terrainMap() === 'D03';
    const fb = D03_FINE_BOX, inFine = (x: number, z: number) => x > fb[0] && x < fb[2] && z > fb[1] && z < fb[3];
    const patches: { isl: Island; hm: number; seg?: number; keep?: (x: number, z: number) => boolean; treeCap?: number }[] =
      ISLANDS.map((isl, i) => D3 ? { isl, hm: i, seg: D03.tile, keep: (x: number, z: number) => !inFine(x, z), treeCap: 6000 } : { isl, hm: i });
    if (D3) {
      const F = D03.fine, b = (F.nx - 1) * F.step / 2;
      patches.push({ isl: { x: F.x0 + b, z: F.z0 + b, r: b / ISLAND_EXTENT, h: 1200, seed: 4525 }, hm: -2, seg: Math.round(2 * b / 36), keep: inFine, treeCap: 8000 });
    }
    const cov = { built: 0, tree: 0, crop: 0, grass: 0 }, d3w = new Float32Array(12);
    if (D3) { d03GroundReset(); perfRun('islands.geoTex', () => loadD03GeoTextures()); }
    // 46.15（逐幀追蹤：第三關進關時這段同步建了 82 塊地形，一幀卡 5.1～5.6 秒、讀取畫面整個凍住）：第三關改成分幀建，每幀最多約 35 ms
    let yc = 0;      // 46.38：分幀讓出的計數（細格 36 m 那塊約 800 ms，一幀做不完）
    const doPatch = function* (this: WorldView, P: typeof patches[number]): Generator<void, void, void> {
      const gm0 = this.gndMeshes.length;      // 46.48：這一塊建出的地形網格（建完後釋放頂點陣列用）
      const isl = P.isl;
      const ext = isl.r * ISLAND_EXTENT * 2;       // 島嶼不再是圓形，網格要涵蓋它可能延伸到的範圍
      // 格距約 80 公尺（低畫質約 2 倍）：侵蝕刻出的溝谷最細約 420 公尺，要有五格左右才畫得出來，也才和碰撞用的高度對得上
      // 第 41.1 版：高畫質的格距 80 → 56 公尺（頂點數約兩倍），山脊與溝谷的輪廓更銳利
      // 第 41.2 版：56 → 46 公尺
      const seg = P.seg ? (this.low ? Math.round(P.seg / 2) : P.seg) : this.low ? Math.round(70 + isl.r / 140) : Math.min(730, Math.round(ext / 46));
      const g = new THREE.PlaneGeometry(ext, ext, seg, seg);
      g.rotateX(-Math.PI / 2);
      const pos = g.getAttribute('position');
      const hs = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i++) { if (++yc >= 4096) { yc = 0; yield; }
        // 第 41.10 版：用含海面下的高度（連續穿過 0），海岸線落在格子之間的內插位置，是平順的曲線（原本是「陸地抬高、海上壓到 -120」的二分法，海岸線沿著三角形走成鋸齒）。
        // 陸地仍整體抬高 14 公尺，海面下用較陡的坡接下去：海岸以一道斜坡穿過海面，遠看不會與海面搶深度。
        const h = d3Deep(pos.getX(i) + isl.x, pos.getZ(i) + isl.z, terrainHeightSigned(pos.getX(i) + isl.x, pos.getZ(i) + isl.z));
        hs[i] = h; pos.setY(i, visualHeight(h));
      }
      // 46.27：翡翠細部區裡的本體網格（畫面上 discard，但只寫深度的補畫還是會寫）：壓到細部地形最低處以下，深度不會擋住峽谷裡的東西
      if (D3 && FEITSUI_R.d.ready) {
        const FR = FEITSUI_R, st = ext / seg, mg = st + 8;
        for (let i = 0; i < pos.count; i++) { if (++yc >= 4096) { yc = 0; yield; }
          const wx = pos.getX(i) + isl.x, wz = pos.getZ(i) + isl.z;
          if (wx < FR.x0 + mg || wx > FR.x1 - mg || wz < FR.z0 + mg || wz > FR.z1 - mg) continue;
          let mn = Infinity; for (let dz = -st; dz <= st; dz += st / 3) for (let dx = -st; dx <= st; dx += st / 3) { const v = FR.raw(wx + dx, wz + dz); if (v < mn) mn = v; }
          if (mn < Infinity) pos.setY(i, Math.min(pos.getY(i), visualHeight(mn) - 8));
        }
      }
      if (D3) {
        // 第 45.26 版：成像用的高度修正（tools/build_d03_geo.py）：海岸外一圈的頂點抬到水面上，「海岸距離場說是陸地」的地方網格一定在水面上；
        //   著色器再依距離場裁掉水面那一側（平順的真實岸線，不受網格大小限制）。碰撞仍然用原本的高度
        const C = d03Coast(), F = D03.fine, fine = P.hm === -2, N1 = D03.nt * D03.tile + 1;
        for (let i = 0; i < pos.count; i++) { if (++yc >= 4096) { yc = 0; yield; }
          const wx = pos.getX(i) + isl.x, wz = pos.getZ(i) + isl.z;
          let v: number | undefined;
          if (fine) { const gx = Math.round((wx - F.x0) / F.step), gz = Math.round((wz - F.z0) / F.step); if (gx >= 0 && gz >= 0 && gx < F.nx && gz < F.nz) v = C.fine.get(gz * F.nx + gx); }
          else { const gx = Math.round((wx + D03.half) / D03.grid), gz = Math.round((wz + D03.half) / D03.grid); if (gx >= 0 && gz >= 0 && gx < N1 && gz < N1) v = C.coarse.get(gz * N1 + gx); }
          if (v !== undefined) pos.setY(i, v);
          if (d3DeepK(wx, wz) > 0) pos.setY(i, Math.min(pos.getY(i), visualHeight(hs[i])));      // 第 45.27 版：岸線兩側的高度是平滑過的（可能比原本低一點），直接取代
        }
        if (fine) {
          // 細格（36 m）和粗格（72 m）的接縫：細格邊上多出來的中間點改成兩端的平均（和粗格那條邊完全重合，不會有裂縫／看穿）
          const W1f = seg + 1, x0 = pos.getX(0) + isl.x, z0 = pos.getZ(0) + isl.z, st = ext / seg;
          const fb = D03_FINE_BOX, onX = (v: number) => Math.abs(v - fb[0]) < 1 || Math.abs(v - fb[2]) < 1, onZ = (v: number) => Math.abs(v - fb[1]) < 1 || Math.abs(v - fb[3]) < 1;
          for (let iz = 1; iz < seg; iz++) for (let ix = 1; ix < seg; ix++) { if (++yc >= 4096) { yc = 0; yield; }
            const wx = x0 + ix * st, wz = z0 + iz * st, i = iz * W1f + ix;
            if (wx < fb[0] - 1 || wx > fb[2] + 1 || wz < fb[1] - 1 || wz > fb[3] + 1) continue;
            if (onX(wx) && iz % 2 === 1 && wz > fb[1] && wz < fb[3]) pos.setY(i, (pos.getY(i - W1f) + pos.getY(i + W1f)) / 2);
            else if (onZ(wz) && ix % 2 === 1 && wx > fb[0] && wx < fb[2]) pos.setY(i, (pos.getY(i - 1) + pos.getY(i + 1)) / 2);
          }
        }
        // 第 45.28 版：漁人碼頭的防波堤（上面有商店街＋木棧道，Viaducts.buildWharf）：高程資料在防波堤中段有一座十幾公尺的假山丘（資料把建築算進去了），
        //   把防波堤外形 45 m 內（45～75 m 漸漸放開）、岸上那一端以外的頂點壓到不高於 4 m（只往下壓）
        { const P = D03_LMK.wharf, n = P.length / 2;
          for (let i = 0; i < pos.count; i++) { if (++yc >= 4096) { yc = 0; yield; }
            const wx = pos.getX(i) + isl.x, wz = pos.getZ(i) + isl.z;
            if (wx < -320 || wx > 700 || wz < -1080 || wz > -760 || pos.getY(i) <= 4) continue;
            let inside = false, dmin = 1e9;
            for (let k = 0, j = n - 1; k < n; j = k++) {
              const xi = P[k * 2], zi = P[k * 2 + 1], xj = P[j * 2], zj = P[j * 2 + 1];
              if ((zi > wz) !== (zj > wz) && wx < (xj - xi) * (wz - zi) / (zj - zi) + xi) inside = !inside;
              const dx = xj - xi, dz = zj - zi, t = Math.max(0, Math.min(1, ((wx - xi) * dx + (wz - zi) * dz) / (dx * dx + dz * dz || 1)));
              dmin = Math.min(dmin, Math.hypot(wx - xi - dx * t, wz - zi - dz * t));
            }
            if (inside || dmin < 75) pos.setY(i, Math.min(pos.getY(i), 4 + Math.max(0, dmin - 45) * 0.3));
          } }
        // 第 45.28 版：三重綜合運動場（Viaducts.buildSanchong 的跑道、草地是平的）：公園外框 90 m 內的頂點壓平到公園裡最低的頂點（只往下壓）
        { const P = D03_LMK.park, n = P.length / 2, bb = [1e9, 1e9, -1e9, -1e9];
          for (let k = 0; k < n; k++) { bb[0] = Math.min(bb[0], P[k * 2]); bb[1] = Math.min(bb[1], P[k * 2 + 1]); bb[2] = Math.max(bb[2], P[k * 2]); bb[3] = Math.max(bb[3], P[k * 2 + 1]); }
          const sel: number[] = []; let lo = 1e9;
          for (let i = 0; i < pos.count; i++) { if (++yc >= 4096) { yc = 0; yield; }
            const wx = pos.getX(i) + isl.x, wz = pos.getZ(i) + isl.z;
            if (wx < bb[0] - 90 || wx > bb[2] + 90 || wz < bb[1] - 90 || wz > bb[3] + 90) continue;
            let inside = false, dmin = 1e9;
            for (let k = 0, j = n - 1; k < n; j = k++) {
              const xi = P[k * 2], zi = P[k * 2 + 1], xj = P[j * 2], zj = P[j * 2 + 1];
              if ((zi > wz) !== (zj > wz) && wx < (xj - xi) * (wz - zi) / (zj - zi) + xi) inside = !inside;
              const dx = xj - xi, dz = zj - zi, t = Math.max(0, Math.min(1, ((wx - xi) * dx + (wz - zi) * dz) / (dx * dx + dz * dz || 1)));
              dmin = Math.min(dmin, Math.hypot(wx - xi - dx * t, wz - zi - dz * t));
            }
            if (inside || dmin < 90) { sel.push(i); if (inside) lo = Math.min(lo, pos.getY(i)); }
          }
          if (lo < 1e8) for (const i of sel) pos.setY(i, Math.min(pos.getY(i), lo));
        }
        // 45.28（導演：道路全程不會被地形隆起蓋住）：高架／引道橋面底下與兩側 3 m 內的地形頂點壓到橋面下 0.6 m，再往外 12 m 內平順接回（只往下壓）
        { const R = d3RibbonIdx();
          if (R) for (let i = 0; i < pos.count; i++) { if (++yc >= 4096) { yc = 0; yield; }
            const wx = pos.getX(i) + isl.x, wz = pos.getZ(i) + isl.z, c = R.cells.get(Math.floor(wx / 64) * 65536 + Math.floor(wz / 64));
            if (!c) continue;
            let y = pos.getY(i);
            for (const si of c) {
              const S = R.segs, o = si * 6, ax = S[o], az = S[o + 1], bx = S[o + 2], bz = S[o + 3], dx = bx - ax, dz = bz - az;
              const t = Math.max(0, Math.min(1, ((wx - ax) * dx + (wz - az) * dz) / (dx * dx + dz * dz || 1)));
              const d = Math.hypot(wx - ax - dx * t, wz - az - dz * t) - S[o + 4] / 2;
              if (d > S[o + 5]) continue;
              const top = R.y[si * 2] + (R.y[si * 2 + 1] - R.y[si * 2]) * t - 0.6 + Math.max(0, d - (S[o + 5] > 15 ? S[o + 5] - 15 : 3)) * 0.5;      // 46.69：reach 放大的線（d03T64Ends 的路塹）平的範圍也放大到 reach − 15 m（36／72 m 格點之間的三角形才不會蓋到路面）
              if (y > top) y = top;
            }
            pos.setY(i, y);
          } }
        // 46.74：主要道路的設計縱斷面（d03MainProfile.ts）：路面寬內地形會冒出路面的三角形，三個頂點壓到路面下
        //   畫在地形上的主要道路（roads.png）：路面底下的地形頂點設成設計高（整平）
        { const F = D03.fine, X0 = P.hm === -2 ? F.x0 : -D03.half, Z0 = P.hm === -2 ? F.z0 : -D03.half, st = ext / seg, M = mainPressGrid(X0, Z0, st), Gd = mainGradeGrid(X0, Z0, st);
          if (M.size || Gd.size) for (let i = 0; i < pos.count; i++) { if (++yc >= 4096) { yc = 0; yield; }
            const k = Math.round((pos.getZ(i) + isl.z - Z0) / st) * 100000 + Math.round((pos.getX(i) + isl.x - X0) / st), gv = Gd.get(k), v = M.get(k);
            if (v !== undefined && pos.getY(i) > v) pos.setY(i, v);
            if (gv !== undefined) pos.setY(i, gv); } }      // 整平優先（畫在地形上的路面＝設計高；接到高架端點的地方剛好在橋面下 0.05 m）
        const yy = new Float32Array(pos.count); for (let i = 0; i < pos.count; i++) yy[i] = pos.getY(i);
        if (!(fine && ZB2 && !this.low)) d03GroundRegister(fine, pos.getX(0) + isl.x, pos.getZ(0) + isl.z, ext / seg, seg, yy);      // ⑦階段 b2：港口細格不畫，「畫出來的」高度用 72 m 那一層
      }
      g.setAttribute('aH', new THREE.BufferAttribute(hs.slice(), 1));      // 實際高度（含海面下），著色器用：遠處把海岸抬高、沖上沙灘的浪
      // 完全在海面下的三角形不繪製
      const idx = g.getIndex()!, keep: number[] = [], cellK = new Uint8Array(seg * seg);
      for (let i = 0; i < idx.count; i += 3) { if (++yc >= 4096) { yc = 0; yield; }
        const a = idx.getX(i), b = idx.getX(i + 1), d = idx.getX(i + 2);
        if ((pos.getY(a) > 0 || pos.getY(b) > 0 || pos.getY(d) > 0) && (!P.keep || P.keep(isl.x + (pos.getX(a) + pos.getX(b) + pos.getX(d)) / 3, isl.z + (pos.getZ(a) + pos.getZ(b) + pos.getZ(d)) / 3))) { keep.push(a, b, d); cellK[(i / 6) | 0] |= i % 6 === 0 ? 1 : 2; }
      }
      g.setIndex(keep);
      g.computeVertexNormals(); yield;
      // 46.39（效能）：第三關 72 m 粗格的遠處精細度（LOD）。見 buildGroundLods
      const gLods = D3 && P.hm >= 0 && !this.low ? yield* buildGroundLods(pos, seg, cellK, () => ++yc >= 4096 ? (yc = 0, true) : false) : null;
      // 依高度與坡度上色：沙灘 → 草地／森林（帶雜色）→ 陡坡露岩 → 高處積雪
      const nor = g.getAttribute('normal'), col = new Float32Array(pos.count * 3), ter = new Float32Array(pos.count * 3);
      const wl = D3 ? new Float32Array(pos.count * 12) : null!;      // 第 45.25 版：第三關 12 層地表材質的權重
      const d3for = D3 ? new Float32Array(pos.count * 4) : null!;
      const W1 = seg + 1, cellM = ext / seg;
      const treeCand: number[] = [];
      for (let i = 0; i < pos.count; i++) { if (++yc >= 4096) { yc = 0; yield; }
        // 第 41.38 版：頂點色的雜色改用平滑的空間雜訊。原本每個頂點各自一個亂數（格距 46 公尺），內插後變成沿著網格排列的
        //   一塊一塊深淺不同的方格（使用者截圖：地面有明顯切塊），再加上近遠貼圖的過渡，靠近時看起來還會變化
        const wx = pos.getX(i) + isl.x, wz = pos.getZ(i) + isl.z;
        const h = hs[i], slope = 1 - nor.getY(i), t = h / isl.h, n = smoothNoise2(wx / 640, wz / 640) * 0.65 + smoothNoise2(wx / 210 + 17.3, wz / 210 - 5.1) * 0.35;
        // 地表種類（沙、岩、雪；其餘是草）：決定用哪一張貼圖與法線細節
        let wSand = 0, wRock = 0, wSnow = 0;
        if (D3) {
          // 第 45.25 版：第三關依地表資料（ESA WorldCover）、高度與坡度決定 12 層地表材質的權重；頂點色＝各層平均色的加權
          //   （著色器把貼圖除以平均色再乘上去，近看就是真實的材質，遠看仍是穩定的頂點色）
          d03Cover(wx, wz, cov);
          const L = d3w; L.fill(0);
          const flat = slope < 0.06, nn = n - 0.5;
          // 第 45.27 版：碼頭外一圈（水面那一側、抬到碼頭高度的頂點）也算港區：原本算成沙灘，跨過岸線的三角形是水泥和沙的漸層，沿著碼頭邊一條鋸齒狀的土黃色帶
          const nearPort = h < 1.46 && P.hm === -2 && (() => { const ix = i % W1, iz = (i / W1) | 0; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const jx = ix + dx, jz = iz + dz; if (jx >= 0 && jz >= 0 && jx < W1 && jz < W1 && Math.abs(hs[jz * W1 + jx] - 1.5) < 0.04) return true; } return false; })();
          if (Math.abs(h - 1.5) < 0.04 || nearPort) { L[8] = 0.72; L[7] = 0.2; L[11] = 0.08; }      // 港口細格的填海地、碼頭、防波堤（高度剛好 1.5 m）：水泥地
          else if (h < 3 && cov.built < 0.5 && h > -40) { L[5] = 0.75 + nn * 0.3; L[6] = 0.15 - nn * 0.2; L[11] = 0.1; }      // 沙灘、沙洲（濕的地方偏泥）
          else {
            L[2] += cov.tree * 0.82; L[0] += cov.tree * 0.18;
            if (h < 60 && flat) { L[9] += cov.crop * 0.78; L[1] += cov.crop * 0.22; } else { L[10] += cov.crop * 0.55; L[1] += cov.crop * 0.45; }
            L[0] += cov.grass * (0.6 + nn * 0.6); L[1] += cov.grass * (0.4 - nn * 0.6);
            L[7] += cov.built * 0.78; L[8] += cov.built * 0.22;
            const bare = Math.max(0, 1 - cov.tree - cov.crop - cov.grass - cov.built);
            if (h < 14) { L[6] += bare * 0.65; L[11] += bare * 0.35; } else if (h < 400) { L[1] += bare * 0.5; L[4] += bare * 0.5; } else L[4] += bare;
            const kr = Math.min(1, Math.max(0, (slope - 0.2) / 0.22)) * (1 - cov.built);      // 陡坡：長青苔的岩石，更陡是裸岩
            if (kr > 0) { for (let q = 0; q < 12; q++) L[q] *= 1 - kr; const kc = Math.min(1, Math.max(0, (slope - 0.36) / 0.2)); L[3] += kr * (1 - kc); L[4] += kr * kc; }
          }
          let ws = 0; for (let q = 0; q < 12; q++) { L[q] = Math.max(0, L[q]); ws += L[q]; }
          if (ws < 1e-3) { L[0] = 1; ws = 1; }
          let lr = 0, lg = 0, lb = 0;
          for (let q = 0; q < 12; q++) { L[q] /= ws; const mm = q === 5 ? D03_SAND_TINT : D03_LAYER_MEAN[q]; lr += mm[0] * L[q]; lg += mm[1] * L[q]; lb += mm[2] * L[q]; }
          // 平均色是線性的；這裡的 c 是 sRGB（後面統一轉線性）。整體亮度拉到和原本的地表差不多（材質的平均色偏暗）
          c.setRGB(lr, lg, lb).convertLinearToSRGB().multiplyScalar(Math.abs(h - 1.5) < 0.04 ? 0.78 : 1.12);      // 港區水泥：材質本身很白，壓暗一些
          for (let q = 0; q < 12; q++) wl[i * 12 + q] = L[q];
        }
        else if (h < 22) { c.copy(sand); wSand = 1; }
        else {
          wSand = Math.max(0, 1 - (h - 22) / 16);
          c.copy(grass).lerp(forest, Math.min(1, t * 2.2 + n * 0.5));
          if (t > 0.35) c.lerp(scrub, Math.min(1, (t - 0.35) * 2));
          if (slope > 0.2) { const k = Math.min(1, (slope - 0.2) * 3.2); c.lerp(slope > 0.42 ? cliff : rock, k); wRock = k; }
          if (t > 0.55) { const k = Math.min(1, (t - 0.55) * 2.5); c.lerp(rock, k); wRock = Math.max(wRock, k); }
          if (h > 1500 && slope < 0.5) { wSnow = Math.min(1, (h - 1500) / 380); c.lerp(snow, wSnow); }
          if (wSand > 0) c.lerp(sand, wSand * 0.7);
        }
        // 第 41.2 版：烘進頂點色的遮蔽陰影。和周圍（約 2 格與 6 格外的八個方向）的平均高度比：比周圍低的地方（溝谷、山坳）照不到天光，壓暗；
        // 比周圍高的地方（山脊、山頂）稍微提亮。地形因此有立體的明暗層次，不是只靠太陽的受光面。
        let occ = 1;
        if (h > 0) {
          const ix = i % W1, iz = (i - ix) / W1; let acc = 0;
          for (const [rr, wgt] of [[2, 0.7], [6, 1.0]] as [number, number][]) {
            let sum = 0;
            for (const [ox, oz] of AO_DIRS) { const x = Math.min(seg, Math.max(0, ix + ox * rr)), z = Math.min(seg, Math.max(0, iz + oz * rr)); sum += Math.max(0, hs[z * W1 + x]); }
            acc += wgt * (sum / 8 - h) / (rr * cellM);
          }
          occ = 1 - Math.min(0.5, Math.max(0, acc) * 1.25) + Math.min(0.14, Math.max(0, -acc) * 0.3);
        }
        const v = (0.92 + n * 0.16) * occ;
        c.setRGB(c.r * v, c.g * v, c.b * v).convertSRGBToLinear();      // 頂點色以線性色彩儲存（畫面輸出為 sRGB）
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
        if (D3) { const o4 = i * 4, tc = Math.min(1, cov.tree * 1.15) * (h > 3 ? 1 : 0); d3for[o4] = 0.1 * CANOPY_SHADE; d3for[o4 + 1] = 0.165 * CANOPY_SHADE; d3for[o4 + 2] = 0.055 * CANOPY_SHADE; d3for[o4 + 3] = tc; }      // 第三關：遠處的樹冠色直接依地表資料（樹由 TreeField 在鏡頭附近種）
        else if (h > 30 && t < 0.5 && slope < 0.12) treeCand.push(pos.getX(i) + isl.x, pos.getZ(i) + isl.z);      // 樹：30 公尺以上、半山腰以下、坡度約 28 度以內（第三關：地表資料是林地的地方）
        wRock *= 1 - wSnow; wSand *= (1 - wSnow) * (1 - wRock);
        ter[i * 3] = wSand; ter[i * 3 + 1] = wRock; ter[i * 3 + 2] = wSnow;
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setAttribute('aTer', new THREE.BufferAttribute(D3 ? new Float32Array(pos.count * 3) : ter, 3));
      if (D3) for (let q = 0; q < 3; q++) { const a = new Float32Array(pos.count * 4); for (let k = 0; k < pos.count; k++) for (let e = 0; e < 4; e++) a[k * 4 + e] = wl[k * 12 + q * 4 + e]; g.setAttribute('aW' + q, new THREE.BufferAttribute(a, 4)); }
      g.setAttribute('aFor', new THREE.BufferAttribute(D3 ? d3for : new Float32Array(pos.count * 4), 4));      // 42.97：遠處的樹冠色（rgb）與覆蓋率（a）；沒有樹的地方全為 0
      if (D3) this.d03LayerTextures();
      const m = new THREE.Mesh(g, this.terrainMaterial(detail, ext, P.hm, D3));
      g.userData.releasable = true;      // 第 44.07 版：建好之後 CPU 不再讀，出擊的黑畫面上傳顯示卡後釋放頂點資料（換地圖時整份重建）
      m.receiveShadow = true;      // 附近飛機的影子（太陽陰影範圍內）
      this.groundMats.push(m.material as THREE.Material);
      (m.material as THREE.Material).toneMapped = false;
      m.position.set(isl.x, 0, isl.z);
      this.gndMeshes.push(m);
      if (gLods) { gLods.idx[0] = g.getIndex()!; m.userData.lods = gLods; m.userData.lod = 0; }
      if (D3 && P.hm === -2) {
        // 46.39（效能）：細格（36 m、約 100 萬個三角形）原本是一整塊，只要看得到一角就整塊都畫。
        //   切成 4×4 小塊（頂點資料共用同一份，只有索引分開），鏡頭外的小塊不畫；外形、頂點完全不變
        const NC = 4, ix = g.getIndex()!.array as ArrayLike<number>, nt = ix.length / 3, half = ext / 2, cw = ext / NC;
        const lists: number[][] = []; for (let k = 0; k < NC * NC; k++) lists.push([]);
        for (let t = 0; t < nt; t++) { if (++yc >= 4096) { yc = 0; yield; }
          const a = ix[t * 3], b = ix[t * 3 + 1], d = ix[t * 3 + 2];
          const cx = (pos.getX(a) + pos.getX(b) + pos.getX(d)) / 3 + half, cz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(d)) / 3 + half;
          const kx = Math.min(NC - 1, Math.max(0, Math.floor(cx / cw))), kz = Math.min(NC - 1, Math.max(0, Math.floor(cz / cw)));
          lists[kz * NC + kx].push(a, b, d);
        }
        for (const L of lists) {
          if (!L.length) continue;
          const cg = new THREE.BufferGeometry();
          for (const [k, at] of Object.entries(g.attributes)) cg.setAttribute(k, at);
          cg.setIndex(L);
          const bb = new THREE.Box3(), v = new THREE.Vector3();
          for (let q = 0; q < L.length; q++) { if (++yc >= 16384) { yc = 0; yield; } const i = L[q]; bb.expandByPoint(v.set(pos.getX(i), pos.getY(i), pos.getZ(i))); }
          cg.boundingBox = bb; cg.boundingSphere = bb.getBoundingSphere(new THREE.Sphere()); cg.boundingSphere.radius += 300;      // 300 m：地球曲率（著色器把遠處往下彎）的餘裕
          cg.userData.releasable = true;
          const cm = new THREE.Mesh(cg, m.material); cm.receiveShadow = true; cm.position.copy(m.position);
          this.gndMeshes.push(cm);
          this.scene.add(cm); if (D3) this.mirrorHide.push(cm);
        }
        this.gndMeshes.splice(this.gndMeshes.indexOf(m), 1);
      } else {
        this.scene.add(m);
        // 第 45.28 版（導演：淡江大橋下的水面有一塊綠色三角形）：第三關的建築、高架不進倒影，只有地形進倒影時，水面映出的是「城市後面的山和綠地」，
        //   沒有前面的城市擋住，變成一塊突兀的綠色倒三角。第三關的地形和樹都不進倒影（水面只映天空、雲、飛機）
        if (D3) this.mirrorHide.push(m);
      }
      if (!this.low) {
        // 第 41.14 版：樹放在「畫出來的地形網格」上（照網格的三角形內插），不是用解析的地形高度——
        //   網格每格幾十公尺，凸起的山坡上兩者差好幾公尺，樹就會浮在半空中或埋進地裡
        const x0 = pos.getX(0), z0 = pos.getZ(0), dxg = pos.getX(1) - x0, dzg = pos.getZ(W1) - z0;
        const meshH = (wx: number, wz: number) => {
          const fx = (wx - isl.x - x0) / dxg, fz = (wz - isl.z - z0) / dzg;
          const ix = Math.min(seg - 1, Math.max(0, Math.floor(fx))), iz = Math.min(seg - 1, Math.max(0, Math.floor(fz)));
          const u = fx - ix, v = fz - iz;
          const ha = pos.getY(iz * W1 + ix), hb = pos.getY((iz + 1) * W1 + ix), hc = pos.getY((iz + 1) * W1 + ix + 1), hd = pos.getY(iz * W1 + ix + 1);
          return u + v <= 1 ? ha + u * (hd - ha) + v * (hb - ha) : hc + (1 - u) * (hb - hc) + (1 - v) * (hd - hc);
        };
        // 42.97：記下每個地形頂點附近實際種了幾棵樹、平均什麼顏色（遠處由地形畫出樹冠色，見 TREE_FADE_GLSL）
        const fc = new Float32Array(pos.count * 4);
        this.addTrees(isl, treeCand, ext / seg, meshH, P.treeCap, (wx, wz, tc) => {
          const ix = Math.round((wx - isl.x - x0) / dxg), iz = Math.round((wz - isl.z - z0) / dzg);
          if (ix < 0 || iz < 0 || ix > seg || iz > seg) return;
          const k = (iz * W1 + ix) * 4; fc[k] += tc.r; fc[k + 1] += tc.g; fc[k + 2] += tc.b; fc[k + 3] += 1;
        }); yield;
        // 3×3 平滑（樹是隨機錯開放的，逐頂點的棵數會一格多一格少）；覆蓋率：一格平均 3 棵 = 全林
        const fa = g.getAttribute('aFor') as THREE.BufferAttribute, out = fa.array as Float32Array;
        for (let iz = 0; iz <= seg; iz++) for (let ix = 0; ix <= seg; ix++) { if (++yc >= 4096) { yc = 0; yield; }
          let r = 0, gg = 0, b = 0, cnt = 0, wsum = 0;
          for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
            const x = ix + ox, z = iz + oz; if (x < 0 || z < 0 || x > seg || z > seg) continue;
            const k = (z * W1 + x) * 4, w = ox === 0 && oz === 0 ? 4 : ox === 0 || oz === 0 ? 2 : 1;
            r += fc[k] * w; gg += fc[k + 1] * w; b += fc[k + 2] * w; cnt += fc[k + 3] * w; wsum += w;
          }
          const o = (iz * W1 + ix) * 4;
          if (cnt > 0) { out[o] = r / cnt * CANOPY_SHADE; out[o + 1] = gg / cnt * CANOPY_SHADE; out[o + 2] = b / cnt * CANOPY_SHADE; out[o + 3] = Math.min(1, cnt / wsum / 3); }
        }
        fa.needsUpdate = true;
      }
      // 島嶼周圍的淺水（第 41.2 版重做）。
      // 原本是「從島的中心點往海岸線拉扇形、再往外放大 1.22 倍」：島的輪廓一複雜（海灣、半島、新月形），扇形就會自己疊在一起或跨過陸地，
      // 海灣裡出現一塊一塊破掉的藍色，往外淡出的寬度也忽寬忽窄。
      // 現在用地形的同一張網格：先算出每個海面格點「離最近的陸地多遠」（沿格子傳遞的距離），離岸越近越青綠，560 公尺外完全淡掉。
      // 海灣、內海、兩塊陸地之間的水道都是照實際距離算的，不會破面，寬度也一致。
      const sp: number[] = [], sa: number[] = [], sd: number[] = [];
      {
        const dist = new Float32Array(W1 * W1), INF = 1e9, D1 = cellM, D2 = cellM * 1.4142, R = 560;
        for (let i = 0; i < dist.length; i++) dist[i] = pos.getY(i) > 0 ? 0 : INF;      // 畫面上露出海面的地方算陸地
        for (let z = 0; z < W1; z++) for (let x = 0; x < W1; x++) { if (++yc >= 4096) { yc = 0; yield; }
          const i = z * W1 + x; let d = dist[i]; if (d === 0) continue;
          if (x > 0) d = Math.min(d, dist[i - 1] + D1);
          if (z > 0) { d = Math.min(d, dist[i - W1] + D1); if (x > 0) d = Math.min(d, dist[i - W1 - 1] + D2); if (x < seg) d = Math.min(d, dist[i - W1 + 1] + D2); }
          dist[i] = d;
        }
        for (let z = seg; z >= 0; z--) for (let x = seg; x >= 0; x--) { if (++yc >= 4096) { yc = 0; yield; }
          const i = z * W1 + x; let d = dist[i]; if (d === 0) continue;
          if (x < seg) d = Math.min(d, dist[i + 1] + D1);
          if (z < seg) { d = Math.min(d, dist[i + W1] + D1); if (x < seg) d = Math.min(d, dist[i + W1 + 1] + D2); if (x > 0) d = Math.min(d, dist[i + W1 - 1] + D2); }
          dist[i] = d;
        }
        const al = (i: number) => { const f = Math.max(0, 1 - dist[i] / R); return 0.72 * f * f * (3 - 2 * f); };      // 平滑的 S 形淡出
        // 拍岸浪花用的「離岸距離」：要在格子之間連續（否則貼岸的白浪會沿著三角形變成鋸齒）。
        // 海岸附近用高度換算（海面下的坡度 0.32、沙灘坡度 0.07；畫面上的海岸線在實際高度約 -0.94 公尺處），陸地上是負的；太遠才用格點距離。
        // 第 41.12 版：海岸附近改成「畫面上的頂點高度」的線性函數，零點正好在浪花平面（0.5 公尺）和地形相交的地方。
        // 地形的海岸線也是同一批頂點、同一種三角形切法的線性內插，所以浪花的邊緣和沙灘邊緣完全重合，不會再留下一條鋸齒狀的縫。
        const lin = (y: number) => (0.5 - y) / 0.51;
        const smoothD = (i: number) => {
          const y = pos.getY(i);
          if (y > -25) return Math.max(-60, lin(y));
          const far = Math.max(dist[i], lin(y));
          if (y > -40) { const t = (-25 - y) / 15; return lin(y) * (1 - t) + far * t; }      // 往外海平順地接到格點距離
          return far;
        };
        const vx = (i: number) => { sp.push(pos.getX(i) + isl.x, 0.5, pos.getZ(i) + isl.z); sa.push(al(i)); sd.push(Math.min(smoothD(i), R)); };
        for (let z = 0; z < seg; z++) for (let x = 0; x < seg; x++) { if (++yc >= 4096) { yc = 0; yield; }
          const i0 = z * W1 + x, i1 = i0 + 1, i2 = i0 + W1, i3 = i2 + 1;
          const dm = Math.min(dist[i0], dist[i1], dist[i2], dist[i3]), dM = Math.max(dist[i0], dist[i1], dist[i2], dist[i3]);
          if (dm >= R || dM === 0) continue;      // 太遠，或整格都是陸地（會被地形蓋住，不必畫）
          vx(i0); vx(i2); vx(i1); vx(i1); vx(i2); vx(i3);
        }
      }
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); rg.setAttribute('aAlpha', new THREE.Float32BufferAttribute(sa, 1)); rg.setAttribute('aDist', new THREE.Float32BufferAttribute(sd, 1));
      // 第 41.4 版：淺水改成「把底下的海面調亮」——用乘法混合（畫面上的顏色 × 這裡算出的倍率），離岸最近處只比海面亮約 10%，帶一點青綠。
      // 原本是直接蓋上一層青綠色（最高 72% 不透明），比海面亮很多，遠處和雲霧裡也看得到。
      // 霧與雲：倍率隨霧的濃度回到 1（完全沒有效果），在雲裡、遠處不會透出來。
      // 不做深度測試，排在「海面之後、地形之前」繪製：陸地會自然蓋住它。
      const ring = new THREE.Mesh(rg, new THREE.ShaderMaterial({
        transparent: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor,
        depthTest: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, side: THREE.DoubleSide, toneMapped: false,
        fog: true, uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uLinOut: LINEAR_OUT, uGain: { value: 0.1 } },
        vertexShader: 'attribute float aAlpha; varying float vA; varying vec2 vRW;\n#include <fog_pars_vertex>\n' + CURV_GLSL + 'void main(){ vA = aAlpha; vRW = position.xz; vec4 mvPosition = curveMV(modelViewMatrix * vec4(position, 1.0)); gl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>\n}',
        fragmentShader: (D3 ? '#define D03_SURF\n' + D03_GEO_GLSL : '') + `varying float vA; varying vec2 vRW; uniform float uLinOut; uniform float uGain;
          #include <fog_pars_fragment>
          void main(){
            float k = vA / 0.72;                                          // 0（外緣）～1（貼著海岸）
            #ifdef D03_SURF
            float sdv = d3Sdf(vRW);
            if (sdv > 0.0) discard;      // 第 45.26 版：陸地那一側不畫
            // 第 45.27 版（使用者截圖：岸邊水面有斜的方塊）：原本的倍率是地形格點（數十公尺一格）沿格子傳遞的距離，
            //   在三角形裡線性內插，沿著海岸變成一階一階的斜方塊。第三關改用逐像素的真實岸線距離（海岸距離場，118 m 內精確），平順淡出【提案】
            { float t = clamp(-sdv / 118.0, 0.0, 1.0); k = (1.0 - t) * (1.0 - t); }
            #endif
            vec3 mul = vec3(1.0) + uGain * k * vec3(0.75, 1.15, 1.1);    // 平均約 +10%，偏青綠
            #ifdef USE_FOG
              #ifdef FOG_EXP2
                float fogF = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
              #else
                float fogF = smoothstep(fogNear, fogFar, vFogDepth);
              #endif
              mul = mix(mul, vec3(1.0), clamp(fogF * 1.6, 0.0, 1.0));     // 霧越濃越淡（比霧本身更快消失）
            #endif
            if (uLinOut > 0.5) mul = pow(mul, vec3(2.2));                 // 體積雲模式輸出線性色彩：倍率換算成同樣的視覺亮度
            gl_FragColor = vec4(mul, 1.0);
          }`,
      }));
      ring.frustumCulled = false; ring.renderOrder = -4;
      if (D3) d03GeoUniforms((ring.material as THREE.ShaderMaterial).uniforms);
      if (sp.length) { rg.userData.releasable = true; this.scene.add(ring); this.mirrorHide.push(ring); }
      if (sp.length && !this.low) {
        const surf = new THREE.Mesh(rg, this.surfMaterial(P.hm));
        surf.frustumCulled = false; surf.renderOrder = -3.9;
        this.scene.add(surf); this.mirrorHide.push(surf);
      }
      // 46.48（記憶體）：這塊建完了，畫過一次之後丟掉 CPU 端的頂點陣列（原本只在出擊預熱時釋放一次，之後才建好的塊一直留著）
      // ⑦階段 b2（?zb2，桌機）：本體地面改由 OuterTerrain 畫（同一個網格產生器、同一個材質）；這裡只留下登記的頂點高度（d03Ground）、樹、岸邊淺水，
      //   本體的地面網格不放進場景（頂點高度和 OuterTerrain 用的是同一份登記資料）
      if (D3 && ZB2 && !this.low) { for (let q = gm0; q < this.gndMeshes.length; q++) { const gm = this.gndMeshes[q] as THREE.Mesh; this.scene.remove(gm); gm.geometry.dispose(); } this.gndMeshes.length = gm0; }
      else if (D3) for (let q = gm0; q < this.gndMeshes.length; q++) { const gm = this.gndMeshes[q] as THREE.Mesh; freeOnFirstRender(gm, (gm.userData.lods as GroundLods | undefined)?.idx); }
    };
    const finish = () => { if (D3 && !this.low) { const gen = this.islandGen; const alive = () => gen === this.islandGen && terrainMap() === 'D03'; D03_LOADING.n++; D03_LOADING.core++; traceMark('d03.coastWalls', 'start'); let once = false; const done = () => { if (once) return; once = true; D03_LOADING.n--; D03_LOADING.core--; traceMark('d03.coastWalls', 'end'); }; const wb = () => { if (alive()) this.buildCoastWalls(alive).then(done, done); else done(); }; loadD03Wlev().then(wb, wb); }      /* 47.12：等資料回來時已換關（或又重建）就不建（原本第三關的岸壁會被加進第二關的場景） */ if (D3) this.buildFarRing(); };      // 46.42：岸壁的牆腳要內陸水面的高度
    if (!D3) { for (const P of patches) { const it = doPatch.call(this, P); while (!it.next().done); } finish(); return; }
    this.patchQ = { list: patches, i: 0, it: null, doPatch: (P: any) => doPatch.call(this, P), finish }; D03_LOADING.n++; if (!this.low) void loadD03Outer().catch(() => undefined);      /* 47.18：外圈資料和島嶼分幀同時讀（原本島嶼建完才開始讀） */ traceMark('d03.islands', 'start');
  }
  /**
   * 第 45.26 版：第三關的岸壁。海岸距離場的 0 等高線（真實岸線）上立一道從地面到水面下 4 m 的牆：
   *   網格在海岸外抬到水面上、再被著色器裁掉，低角度看過去，陸地邊緣底下不會看穿（以前的「破面」）。
   *   台北港是混凝土碼頭岸壁；其他地方是潮濕的泥沙、岩石色。牆頂照畫出來的網格高度，和地面密合。
   */
  /**
   * 第 45.26 版：第三關地圖外圍的遠景地形（±64.8 km 到 ±194.4 km，576 m 一格，tools/build_d03_far.py）：
   * 台北盆地、陽明山、基隆、桃園一路延伸到地平線。沒有建築與樹，只貼衛星底色；海岸由遠景的距離場裁出（平順，不是網格的鋸齒）。
   * 和地圖本體重疊的一圈壓低 25 m，藏在本體底下。不參與碰撞（作戰區在 ±50 km 內）。
   */
  private buildFarRing() {
    const F = d03Far(), n = F.n, st = F.step, h0 = -(n - 1) * st / 2, Y = F.y;
    const remap = new Int32Array(n * n).fill(-1), pos: number[] = [], uv: number[] = [], idx: number[] = [];
    const vert = (i: number, j: number) => {
      const k = j * n + i;
      if (remap[k] < 0) { remap[k] = pos.length / 3; const x = h0 + i * st, z = h0 + j * st; pos.push(x, Y[k], z); uv.push((x + D03_FAR_HALF) / (2 * D03_FAR_HALF), (z + D03_FAR_HALF) / (2 * D03_FAR_HALF)); }
      return remap[k];
    };
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      if (Number.isNaN(Y[a]) || Number.isNaN(Y[a + 1]) || Number.isNaN(Y[a + n]) || Number.isNaN(Y[a + n + 1])) continue;
      const v0 = vert(i, j), v1 = vert(i + 1, j), v2 = vert(i, j + 1), v3 = vert(i + 1, j + 1);
      idx.push(v0, v2, v1, v1, v2, v3);
    }
    if (!idx.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere(); g.userData.releasable = true;
    const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
    m.toneMapped = false;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.tD3FC = U_D3FC;
      sh.vertexShader = 'varying vec2 vFarUv;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vFarUv = uv;');
      sh.fragmentShader = 'uniform sampler2D tD3FC; varying vec2 vFarUv;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\n if (texture2D(tD3FC, vFarUv).r * 255.0 < 128.0) discard;');
      burnGroundPatch(sh);      // 46.xx：核爆焦土（world/treeBurn.ts）
    };
    addCloudShadow(m); this.groundMats.push(m);
    const mesh = new THREE.Mesh(g, m); mesh.name = 'farRing03'; mesh.layers.enable(2); mesh.visible = false;
    this.scene.add(mesh);
    // 46.07：外圈細部地形（OuterTerrain）建好之後取代這圈遠景；讀不到外圈資料時仍用遠景
    const outer = this.outer3 = new OuterTerrain((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }, this.low);
    this.scene.add(outer.group);
    if (!this.low) { this.outerRoads3 = new OuterRoads((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }); this.scene.add(this.outerRoads3.group); this.mirrorHide.push(this.outerRoads3.group); }
    if (!this.low) { this.bodyStreets3 = new OuterRoads((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }, 'body'); this.scene.add(this.bodyStreets3.group); this.mirrorHide.push(this.bodyStreets3.group); }
    if (!this.low) { this.sports3 = new SportsFields03((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }); this.scene.add(this.sports3.group); this.mirrorHide.push(this.sports3.group); }
    if (!this.low) { this.airports3 = new Airports03((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }); this.scene.add(this.airports3.group); this.mirrorHide.push(this.airports3.group); }
    let farTexReady = false, pend = 0;
    let trN = 0; const tr = (nm = 'load' + (++trN), core = false) => { D03_LOADING.n++; if (core) D03_LOADING.core++; pend++; traceMark('d03.' + nm, 'start'); let once = false; return () => { if (!once) { once = true; D03_LOADING.n--; if (core) D03_LOADING.core--; pend--; traceMark('d03.' + nm, 'end'); } }; };
    const gen3 = this.islandGen, alive3 = () => gen3 === this.islandGen && terrainMap() === 'D03';
    const outerDone = tr('outer', true);
    if (!this.low) { const bd = tr('bodyStreets'); loadRoadLines('body').then(bd, bd); const sp = tr('sports'); loadSports().then(sp, sp); }      // 46.14：運動場讀好才種樹      // 46.13：大台北街巷讀好才種樹（樹避開路面）
    const outerShown = () => outer.built && outer.group.parent === this.scene;      // 47.18：外圈編好、加進場景之後才藏遠景環
    const tryBuild = () => {
      if (!farTexReady || outer.built) return;
      const satDone = tr('sat');
      outer.build(satDone);
      if (!outer.built) satDone();
      else if (outerShown()) mesh.visible = false;      // 47.18：外圈資料還沒讀好時 build 直接返回、不會呼叫 satDone：原本這個 'sat' 永遠不結束，讀取計數一直大於 0
    };
    loadD03FarTextures(() => { m.map = U_D3FS.value; m.needsUpdate = true; farTexReady = true; mesh.visible = !outerShown(); tryBuild(); if (outerShown()) mesh.visible = false; });
    loadD03Outer().then(() => {
      // 47.18（ROG 冷開逐幀紀錄：外圈這一批在開機預熱的繪製中途才加進場景時，下一格同步編譯 14 個著色器、一幀 24 秒）：
      //   這一批（含外圈地形本身）先放在場景外，用 compileAsync 平行編好（畫面、離屏兩種），編好才加進場景
      const staged: THREE.Object3D[] = []; const stage = (o: THREE.Object3D) => { staged.push(o); };
      this.scene.remove(outer.group); stage(outer.group);
      tryBuild(); outerDone();
      // 46.17：基隆 KEELUNG 字（在外圈，地面高度要外圈資料讀好）
      if (terrainMap() === 'D03' && !this.keelung3) { this.keelung3 = new Keelung03((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }); stage(this.keelung3.group); this.hsDome3 = new HsinchuDome03((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }); stage(this.hsDome3.group); this.mirrorHide.push(this.hsDome3.group); }
      // 46.18：水庫水面與壩（地形在水面內壓低了，手機也要畫水面）
      if (terrainMap() === 'D03' && !this.res3) { this.res3 = new Reservoirs03((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }); stage(this.res3.group); }
      // 46.22：石門水庫細部區（8 m 地形＋正射影像）：建好後外圈在那個範圍內不畫
      if (terrainMap() === 'D03' && !this.shimen3) { const sd = tr('shimen'); this.shimen3 = new Shimen03((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }, this.low, SHIMEN_R, SH_OV, this.res3 ? this.res3.lakeMat : null /* 46.45：河、池水面（WAT1） */); stage(this.shimen3.group); this.shimen3.build(sd); if (this.shimen3.built) outer.uShOn.value = 1; }
      if (terrainMap() === 'D03' && !this.shimenSt3) { this.shimenSt3 = new ShimenStructs03((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }); stage(this.shimenSt3.group); }
      // 46.42：主地圖的河（各自水位，河口接海面）、湖、池、埤塘的水面
      if (terrainMap() === 'D03' && !this.bodyWater3) { const wd = tr('bodywater', true); loadD03Wlev().then(() => { if (!this.bodyWater3 && this.res3 && terrainMap() === 'D03') {      /* 47.12：回來時已換關就不加 */ const bw = this.bodyWater3 = new BodyWater03(this.res3.lakeMat, 'body', true);      /* 47.18：分段建（原本同步約 5 秒），建好、編好才加進場景 */
        const ok = () => this.bodyWater3 === bw && alive3(); this.d03Prog.bw = () => bw.prog;
        void bw.buildSliced(ok).then(() => ok() ? this.addCompiled([bw.group], ok) : undefined).then(() => { if (ok()) console.info('[d03] 內陸水面', bw.quads, '片'); wd(); }, wd); return; } wd(); }, wd); }
      // 46.27：翡翠細部區（本體裡）：建好後本體地面在那個範圍內不畫；河道水面用水庫的水面材質
      if (terrainMap() === 'D03' && !this.feitsui3 && FEITSUI_R.d.ready) { const fd = tr('feitsui'); this.feitsui3 = new Shimen03((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }, this.low, FEITSUI_R, FT_OV, this.res3 ? this.res3.lakeMat : null); stage(this.feitsui3.group); this.feitsui3.build(fd); if (this.feitsui3.built) U_D3DB.value.set(FEITSUI_R.x0, FEITSUI_R.z0, FEITSUI_R.x1, FEITSUI_R.z1); }
      // 46.29：基隆細部區（外圈）：建好後外圈地面在框內不畫
      if (terrainMap() === 'D03' && !this.klDet3 && KEELUNG_R.d.ready) { const kd = tr('kldetail'); this.klDet3 = new Shimen03((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }, this.low, KEELUNG_R, KL_OV, this.res3 ? this.res3.lakeMat : null /* 46.45：河、池水面（WAT1） */); stage(this.klDet3.group); this.klDet3.build(kd); if (this.klDet3.built) outer.uKlOn.value = 1; }
      // 46.40：新竹細部區（清大、交大、園區）；水面（真實水體，WAT1 層）用水庫的湖面材質
      if (terrainMap() === 'D03' && !this.hcDet3 && HSINCHU_R.d.ready) { const hd = tr('hcdetail'); this.hcDet3 = new Shimen03((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }, this.low, HSINCHU_R, HC_OV, this.res3 ? this.res3.lakeMat : null); stage(this.hcDet3.group); this.hcDet3.build(hd); if (this.hcDet3.built) outer.uHcOn.value = 1; }
      // 46.19：外圈真實海岸線的護岸（外圈地形在岸線切掉海側）
      if (terrainMap() === 'D03' && !this.oWalls3) { this.oWalls3 = new OuterCoastWalls((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }); stage(this.oWalls3.group); }
      // 46.44：外圈的河、湖、池（各自水位）：水面網格＋護岸（外圈地形在水面範圍逐像素切掉）
      if (terrainMap() === 'D03' && !this.oWater3 && this.res3) { // 47.18（ROG 冷開逐幀紀錄：這兩項同步建約 11 秒，開機預熱第三關收尾時整個主執行緒停住）：分段建，結果一樣
        const ow = this.oWater3 = new BodyWater03(this.res3.lakeMat, 'outer', true); const owd = tr('outerwater', true);
        const iw = this.low ? null : (this.oIWalls3 = new OuterCoastWalls((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }, true, true));
        const okW = () => this.oWater3 === ow && alive3(), okI = () => this.oIWalls3 === iw && alive3(); this.d03Prog.ow = () => ow.prog; if (iw) this.d03Prog.iw = () => iw.prog;
        void (async () => { await ow.buildSliced(okW); if (okW()) { await this.addCompiled([ow.group], okW); console.info('[d03] 外圈內陸水面', ow.quads, '片'); }
          if (iw) { await iw.buildSliced(okI); if (okI()) await this.addCompiled([iw.group], okI); } })().then(owd, owd); }
      // 46.19：外圈港口（防波堤、棧橋、基隆貨櫃場、岸橋）
      if (terrainMap() === 'D03' && !this.ports3) { this.ports3 = new Ports03((mt) => { addCloudShadow(mt); this.groundMats.push(mt); }, this.low); stage(this.ports3.group); console.info('[d03] 外圈港口', JSON.stringify(this.ports3.counts)); }
      const cd = tr('outerCompile', true); void this.addCompiled(staged, alive3).then(() => { if (outerShown()) mesh.visible = false; }).then(cd, cd);
    }, outerDone);
    void pend;
  }
  /** 47.18：第三關外圈這一批的建置進度（開機預熱等待時進度條用）：各項 0～1 */
  d03Prog: Record<string, () => number> = {};
  /**
   * 47.18（ROG 冷開逐幀紀錄）：非同步才建好的第三關物件，先在場景外用 compileAsync 平行編好「畫到畫面」與「畫到離屏緩衝」兩種
   *   （用當下真實場景的光源、霧；同 Warmup.jitCompile），編好才加進場景：第一次繪製時不會在一格裡同步編譯。alive() 為 false（已換關）就不加
   */
  private async addCompiled(objs: THREE.Object3D[], alive: () => boolean): Promise<void> {
    const list = objs.filter(Boolean);
    if (!list.length) return;
    if (this.renderer) {
      const cam = new THREE.PerspectiveCamera(70, 1, 1, 400000); cam.layers.enableAll(); cam.updateMatrixWorld(true);
      await Promise.all(list.map((o) => compileBoth(this.renderer!, o, cam, this.scene).catch((e) => console.warn('[d03 compile]', e))));
    }
    if (!alive()) return;
    for (const o of list) this.scene.add(o);
  }
  /** 47.18（ROG 冷開逐幀紀錄：資料讀好時同步建約 5 秒，接在第三關預熱的著色器編譯後面，合起來一幀 16.7 秒）：分段建（每段約 8 毫秒、讓出主執行緒），網格和一次建完一樣；alive() 為 false（已換關）就不建 */
  private async buildCoastWalls(alive: () => boolean) {
    let t0 = performance.now();
    const C = d03Coast(), pos = new F32(), col = new F32(), nor = new F32();      // 46.48（記憶體）
    const fb = D03_FINE_BOX, BOT = -4, STEP = 9;
    const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number, r: number, g: number, b: number) => { pos.push(x, y, z); nor.push(nx, ny, nz); col.push(r, g, b); };
    let npl = 0; this.d03Prog.cw = () => npl / Math.max(1, C.polys.length);
    for (const pl of C.polys) {
      npl++;
      if (performance.now() - t0 > SLICE.ms) { await new Promise<void>((r) => setTimeout(r, 0)); t0 = performance.now(); if (!alive()) return; }
      const n = pl.length / 2;
      let px = pl[0], pz = pl[1], py = d03GroundY(px, pz) ?? 0;
      for (let k = 1; k < n; k++) {
        if ((k & 255) === 0 && performance.now() - t0 > SLICE.ms) { await new Promise<void>((r) => setTimeout(r, 0)); t0 = performance.now(); if (!alive()) return; }
        const qx = pl[k * 2], qz = pl[k * 2 + 1], L = Math.hypot(qx - px, qz - pz), m = Math.max(1, Math.ceil(L / STEP));
        for (let j = 1; j <= m; j++) {
          const x = px + (qx - px) * j / m, z = pz + (qz - pz) * j / m, y = d03GroundY(x, z) ?? 0;
          const ax = x - (qx - px) / m, az = z - (qz - pz) / m;
          if (Math.max(y, py) > 0.15) {
            const dx = x - ax, dz = z - az, l = Math.hypot(dx, dz) || 1;
            let nx = dz / l, nz = -dx / l;
            const port = ax < -3000 && ax > fb[0] && ax < fb[2] && az > fb[1] && az < fb[3];
            // 第 45.27 版（導演：岸邊一圈黑帶）：法線朝水面（原本方向不一定，背光的直立面只吃到海色的半球光，整圈發黑）；
            //   港區以外的岸是斜的護岸（石砌、拋石，水平 1.1 : 垂直 1【提案】），朝上的斜面照得到天光，從遠處看是灰白的一圈，不是黑邊
            // 第 45.50 版（導演：海岸有破圖）：朝水面的方向原本比較兩側 25 m 處的地形高度，約 12% 的段落判斷反了（碰撞地形和距離場的岸線不一致），
            //   斜面倒向陸地、水面那一側沒有岸壁：岸邊出現缺口、一根根往外戳的尖角。岸線折線是距離場 0 等高線（skimage find_contours），
            //   方向固定：法線 (dz, −dx) 那一側一律是水面（工具檢查過全部 104 條），直接用，不再比地形。
            // 第 45.50 版：斜面往外伸的距離原本是 1.1 ×（牆頂高度 + 4 m），高岸（陸地畫面高度 20～40 m）會伸出水面 25～50 m，
            //   從空中看是一片灰色的板子浮在水面上、外緣隨牆頂高度鋸齒狀起伏（一格一格的尖齒）。改成牆腳往外最多伸 7.7 m（牆高 7 m 以內照舊是 1.1 : 1 的斜護岸，
            //   更高的岸壁變陡）：從空中看是一條寬度固定、和岸線平行的窄邊。
            const SLOPE_H = 7;
            const K = port ? 0 : 1.1, ny = port ? 0 : 1 / Math.hypot(1, K);
            const hx = port ? nx : nx * K / Math.hypot(1, K), hz = port ? nz : nz * K / Math.hypot(1, K);
            // 46.42：內陸水面（河的上游、湖、埤塘）的岸：牆腳在水面下 4 m（原本一律到 −4，山裡的河岸會是一道幾百公尺高、藏在水面下的牆）
            const wl0 = wlevAt(ax, az), wl1 = wlevAt(x, z), B0 = wl0 === wl0 ? Math.max(BOT, wl0 - 4) : BOT, B1 = wl1 === wl1 ? Math.max(BOT, wl1 - 4) : BOT;
            const e0 = K * Math.min(py - B0, SLOPE_H), e1 = K * Math.min(y - B1, SLOPE_H);
            const ox0 = nx * e0, oz0 = nz * e0, ox1 = nx * e1, oz1 = nz * e1;
            // 第 45.26 版：顏色是「衛星底色的倍率」（著色器裡乘上岸邊的衛星底色）：岸壁和旁邊的地面同色，從高處看不會是一圈黑邊
            const [r, g, b] = port ? [1.05, 1.05, 1.05] : [0.95, 0.95, 0.95];
            const [r2, g2, b2] = port ? [0.8, 0.8, 0.8] : [0.75, 0.75, 0.75];
            push(ax, py + 0.05, az, hx, ny, hz, r, g, b); push(ax + ox0, B0, az + oz0, hx, ny, hz, r2, g2, b2); push(x, y + 0.05, z, hx, ny, hz, r, g, b);
            push(x, y + 0.05, z, hx, ny, hz, r, g, b); push(ax + ox0, B0, az + oz0, hx, ny, hz, r2, g2, b2); push(x + ox1, B1, z + oz1, hx, ny, hz, r2, g2, b2);
          }
          py = y;
        }
        px = qx; pz = qz;
      }
    }
    if (!pos.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos.done(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor.done(), 3));
    g.setAttribute('color', new THREE.BufferAttribute(col.done(), 3));
    g.computeBoundingSphere(); g.userData.releasable = true; freeGeoAfterUpload(g);      // 46.48：上傳後丟掉 CPU 端陣列（建好時常已過了出擊預熱的釋放）
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      d03GeoUniforms(sh.uniforms);
      sh.vertexShader = 'varying vec2 vWallXZ; varying float vWallY;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWallXZ = position.xz; vWallY = position.y;');
      sh.fragmentShader = 'varying vec2 vWallXZ; varying float vWallY;\n' + D03_GEO_GLSL + sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // 第 45.27 版：背光的護岸只吃到半球光（側面的法線一半是海色），比地面暗十幾倍，遠看是一圈黑邊。
        //   加上朝上的天光當作水面、地面反射上來的光（白天、黃昏、夜裡跟著半球光一起變）【提案】1.6 倍
        #if NUM_HEMI_LIGHTS > 0
        { vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz); reflectedLight.indirectDiffuse += 1.6 * getHemisphereLightIrradiance(hemisphereLights[0], upV) * BRDF_Lambert(material.diffuseColor); }
        #endif`).replace('#include <color_fragment>',
        // 第 45.27 版（導演：岸邊一圈黑色的鋸齒帶）：岸壁是灰白的水泥、石砌護岸（反射率約 0.2【提案】），貼近水面的一段是濕的、偏暗；不再乘衛星底色
        //   （岸邊的衛星色常常是水、樹或陰影，乘上去就是一圈黑邊）
        '#include <color_fragment>\n { float sN = fract(sin(dot(floor(vWallXZ / 3.0), vec2(12.9898, 78.233))) * 43758.5453); diffuseColor.rgb *= vec3(0.5, 0.49, 0.47) * (0.9 + 0.18 * sN) * mix(0.55, 1.0, smoothstep(0.2, 2.2, vWallY)); }');
    };
    m.toneMapped = false; addCloudShadow(m); this.groundMats.push(m);
    const mesh = new THREE.Mesh(g, m); mesh.name = 'coastWall03'; mesh.layers.enable(2); this.islandObjs.push(mesh);      // 47.12：非同步建好才加入場景，原本不在 islandObjs，換關時收不到
    await this.addCompiled([mesh], alive);      // 47.18：編好才加進場景（見 addCompiled）
    this._d3named.length = 0;      // 47.18：分段建好的時間更晚，倒影要隱藏的名單（d3ReflHide）重新找一次，岸壁才會在裡面
  }

  /** 第 42.16 版：體積雲主雲層的雲頂（公尺，由 main 在設定天氣時填入；0 = 未知） */
  volTop = 0;
  /** 第 44.58 版：目前畫面上實際的雲頂（公尺）：體積雲模式用體積雲的雲頂，否則用立體雲的雲層頂 */
  get cloudTop() { return this.volumetric ? (this.volTop || this.clouds.layerTop) : this.clouds.layerTop; }
  /**
   * 第 45.03 版（使用者指定）：核爆時星空、銀河減淡，核爆消失後再淡入。
   *   target 0～1（核爆的閃光／火球亮度）；變暗快（約 0.4 秒），恢復慢（約 6 秒）
   */
  private nightBase = 0; nukeSkyDim = 0;
  cgGolden = 0; cgNight = 0; cgStorm = 0;
  tickNightSky(dt: number, target: number) {
    const t = Math.max(0, Math.min(1, target)), rate = t > this.nukeSkyDim ? 1 / 0.4 : 1 / 1.5;      // 第 45.12 版：淡回來直接跟著蘑菇雲的淡出（目標本身就是慢慢變小的），這裡只做一點平滑
    this.nukeSkyDim += Math.sign(t - this.nukeSkyDim) * Math.min(Math.abs(t - this.nukeSkyDim), rate * Math.max(0, dt));
    // 第 45.10 版（使用者：核爆後夜空變黑很怪，要的是銀河慢慢淡入）：減淡只作用在星星、銀河（uNightClarity），夜空本身（uNightAmount）不動
    NIGHT_SKY.uNightAmount.value = this.nightBase;
    NIGHT_SKY.uNightClarity.value.copy(this.clarityBase).multiplyScalar(1 - this.nukeSkyDim);
  }
  private clarityBase = new THREE.Vector2();
  /** 第 45.26 版：出擊時把鏡頭附近的建築、高架橋、樹一次建好（之後才分幀建立） */
  private d3Sync = false;
  /**
   * 45.62（使用者回報：第三關剛開始飛的那幾秒一定嚴重卡頓）：鏡頭附近的建築、高架橋、樹是不是都在讀取畫面裡建好了。
   *   樹的貼圖是非同步解碼的，以前常常在讀取畫面的預熱（warmScene）之後、甚至淡入開始後才一次建完 4.5 km 內的樹，
   *   那一格要建幾百毫秒，新的網格、貼圖、著色器又是第一次畫（現場上傳、編譯）。出擊的準備流程先等這裡回 false 才預熱
   */
  /**
   * 47.18：開機預熱的第三關要等的「外圈這一批」（外圈地形、細部區、內陸水面、岸壁，含編好加進場景）；不等衛星航照、街巷、運動場。
   *   其他條件同 d03Pending
   */
  d03CorePending(): boolean {
    if (terrainMap() !== 'D03') return false;
    if (this.patchQ || !this.city || !this.via3 || !this.port3 || this.d3Sync || D03_LOADING.core > 0) return true;
    return !!this.trees3 && this.trees3.pending;
  }
  /** 47.18：上面那一批的進度 0～1（島嶼分幀、外圈讀取、各項分段建置；照實際完成的量） */
  d03CoreProgress(): number {
    const q = this.patchQ as any;
    const isl = q ? q.i / Math.max(1, q.list.length) : this.islandsBuilt ? 1 : 0;
    const ld = Math.min(1, OUTER_LOAD.done / OUTER_LOAD.total);
    const ks = this.low ? ['bw', 'ow'] : ['bw', 'ow', 'iw', 'cw'];
    const bd = ks.reduce((a, k) => a + (this.d03Prog[k] ? Math.min(1, this.d03Prog[k]()) : 0), 0) / ks.length;
    return Math.min(1, 0.35 * isl + 0.3 * ld + 0.35 * bd);
  }
  d03Pending(): boolean {
    if (terrainMap() !== 'D03') return false;
    if (this.patchQ || !this.city || !this.via3 || !this.port3 || this.d3Sync || D03_LOADING.n > 0) return true;      // 地面、遠景的貼圖也要讀好（讀好時材質會換版本）
    return !!this.trees3 && this.trees3.pending;
  }
  setWeather(id: string, deck = false) {
    this.d3Sync = true;
    const w = WEATHER[id] || WEATHER.clear;
    perfRun('setWeather.syncIslands', () => this.syncIslands());
    this.weatherFrom = this.weatherTo = this.cloudWeather = id;
    this.weatherMix = 0;
    this.dayMix = this.skyDaylight = this.skyGlow = 1;
    NIGHT_SKY.uNightAmount.value = 0; this.nightBase = 0;
    AC_NIGHT_U.uAcMoonCol.value.setRGB(0, 0, 0); AC_NIGHT_U.uAcAmb.value = 1; AC_NIGHT_U.uAcDirK.value = 1;      // 46.75：沒有時刻（天氣預設的太陽）時沒有機體夜間月光
    this.scene.environmentIntensity = 1;
    if (this.cloudPreview) this.cloudPreview.group.visible = false;
    this.previewWeather = null;
    perfRun('setWeather.lighting', () => this.applyWeatherLighting(w));
    perfRun('setWeather.env', () => this.updateEnvironment());
    perfRun('setWeather.clouds', () => this.clouds.build(w.cloud));
    this.rain.amount = 0;
  }

  transitionWeather(from: WeatherId, to: WeatherId, mix: number, hour: number, solarMix: number) {
    U_D3LAMP.value = d03LampForHour(hour);      // 45.28：路燈 18:00 亮、06:00 熄
    d03BldLightsForHour(hour);      // 導演 12-20：建築燈光 郊區 21:00→24:00、城市 22:30→02:30 逐漸熄滅
    const a = WEATHER[from], b = WEATHER[to];
    this.weatherFrom = from; this.weatherTo = to; this.weatherMix = mix;
    // 46.64（導演：「日出跟黃昏，飛機還在用夜晚的光線，有夠不搭」）：天色、日光、天光、環境反射全部由 skyLight.skyBlend 依太陽仰角連續算出
    //   （直射日光照大氣透射，越低越橘紅；天光 −6°～+8° 從夜晚深藍換成白天天色，帶地平線暖色）
    const sky = skyBlend(a, b, mix, hour, solarMix), solar = sky.solar;
    const el = lerp(a.sunElev, b.sunElev, mix) * DEG;
    this.dayMix = sky.dayMix; this.skyDaylight = sky.skyDaylight; this.skyGlow = sky.glow;
    this.scene.environmentIntensity = sky.envIntensity;      // 46.01：夜裡機體的環境反射 ×3（0.26 → 0.78）
    const moon = solarLighting((hour + 11.1) % 24);
    NIGHT_SKY.uNightMoon.value.set(moon.x, moon.y, moon.z).normalize();
    NIGHT_SKY.uNightSpin.value = hour * Math.PI / 12;
    this.nightBase = sky.nightBase;
    NIGHT_SKY.uNightAmount.value = this.nightBase;
    // 第 45.03 版（使用者回報 17:30～17:45 就看得到銀河）：星星、銀河依太陽「在地平線下幾度」出現，照真實的暮光分段——
    //   亮星：民用暮光結束前後（太陽 −3°～−8°）淡入；銀河：要到天文暮光（太陽 −12°～−18°）才看得到。
    //   原本兩者都跟著天空變暗的程度（太陽還在地平線上 7° 時就有 43%）
    const sunEl = Math.asin(clamp(solar.y, -1, 1)) / DEG, twi = (a: number, b: number) => { const t = clamp((a - sunEl) / (a - b), 0, 1); return t * t * (3 - 2 * t); };
    const starVis = lerp(1, twi(-3, -8), solarMix), galVis = lerp(1, twi(-12, -18), solarMix);
    { // 第 45.20 版：電影調色的權重（晨昏金光 / 夜晚 / 陰雨）。太陽高度用實際時刻（自由飛行沒有時刻時用天氣預設的太陽高度）
      const effEl = lerp(el / DEG, sunEl, solarMix);
      this.cgStorm = this.weatherValue({ clear: 0, cloudy: 0.45, dusk: 0, storm: 1 }, 0);
      this.cgGolden = clamp((20 - effEl) / 16, 0, 1) * clamp((effEl + 7) / 7, 0, 1) * (1 - this.cgStorm * 0.85);
      this.cgNight = clamp((-2 - effEl) / 9, 0, 1);
    }
    this.clarityBase.set(
      this.weatherValue({ clear: 1, cloudy: 0.24, dusk: 0.88, storm: 0 }, 0) * starVis,
      this.weatherValue({ clear: 1, cloudy: 0, dusk: 0.82, storm: 0 }, 0) * galVis,
    );
    NIGHT_SKY.uNightClarity.value.copy(this.clarityBase).multiplyScalar(1 - this.nukeSkyDim);
    this.applyWeatherLighting(sky.w, this._solarSun.copy(sky.sun));
    // 45.28（導演：機體受光、反射的色溫和場景、天空不一樣）：環境反射圖原本只在換天氣時重畫（黃昏時機體還在反射中午的藍天、白色太陽）。
    //   改成天色、太陽方向或顏色變了就重畫（最多每 0.4 秒一次；一張 256×128 的天空 + PMREM，約 2～3 ms）
    { const w = this.weather, now = performance.now();
      if (w && now - this.envT > 400) {
        const key = [w.top, w.horizon, w.sea, w.sunColor, Math.round(this.sunDir.x * 200), Math.round(this.sunDir.y * 200), Math.round(this.sunDir.z * 200), Math.round(w.sunIntensity * 50), Math.round(w.envMul * 50)].join(',');
        if (key !== this.envKey) { this.envKey = key; this.envT = now; this.updateEnvironment(); }
      } }
    { // 第 45.22 版（使用者：夜裡雲被月光照亮、地面卻全黑，光線不一致）：夜裡的直射光改由月亮來——照亮島、海面與機體，有月光的影子。
      //   太陽在 −6° 以下才開始，−12° 完全換成月光；月亮越低越弱；陰雨被雲擋住大半。強度是白天直射光的 MOON_GROUND 倍【提案】
      const sEl = Math.asin(clamp(this.sunDir.y, -1, 1)) / DEG, moon = NIGHT_SKY.uNightMoon.value as THREE.Vector3;
      const ml = moonLight(this.sunDir.y, moon, solarMix, this.cgStorm, MOON_GROUND.value), mw = ml.mw;
      // 第 45.24 版（使用者：雲影也要投到地面；雲影裡不該有日光／月光的反光）：太陽 −4° 以下（太陽的雲影在 4° 以下本來就是 0），
      //   雲影改沿月亮的方向投影，強度跟著月光（−6°～−12° 漸強、月亮越低越弱）。白天照舊沿太陽
      if (sEl < -4 && moon.y > 0.01) { this.csDir.copy(moon).normalize(); this.csK = ml.k; }
      else { this.csDir.copy(this.sunDir); this.csK = 1; }
      if (mw > 0.001) {
        this.lightDir.copy(moon).normalize();
        this.sun.color.copy(ml.color);
        this.sun.intensity = Math.max(this.sun.intensity, ml.intensity);
        this.sunBaseI = this.sun.intensity; this.sunBaseCol.copy(this.sun.color);
      }
      // 46.75（導演：夜晚飛機太暗，要反射月光、比地面亮很多）：只給機體的夜間月光與環境光倍率（skyLight.aircraftNight；太陽 +6° 以下才有，白天是 0）
      const an = aircraftNight(this.sunDir, sky.w.sunColor, moon, solarMix, this.cgStorm);
      AC_NIGHT_U.uAcMoonDir.value.copy(an.dir); AC_NIGHT_U.uAcMoonCol.value.copy(an.col); AC_NIGHT_U.uAcAmb.value = an.amb; AC_NIGHT_U.uAcDirK.value = an.dirK;      // 46.76：dirK
    }
    if (from !== to && this.cloudWeather !== to && this.previewWeather !== to) {
      if (!this.cloudPreview) { this.cloudPreview = new CloudField(this.low); this.scene.add(this.cloudPreview.group); }
      this.cloudPreview.setHalf(this.clouds.half);
      this.cloudPreview.build(b.cloud);
      this.previewWeather = to;
    }
    if (this.cloudPreview && this.previewWeather === to && from !== to && mix >= 1) {
      const old = this.clouds; this.clouds = this.cloudPreview; this.cloudPreview = old;
      old.group.visible = false;
      this.previewWeather = null;
      this.cloudWeather = to;
      this.weatherFrom = to;
      this.weatherMix = 0;
    }
  }

  get secondaryClouds() { return this.previewWeather ? this.cloudPreview : null; }

  private applyWeatherLighting(w: WeatherPreset, solar?: THREE.Vector3) {
    this.skyUniforms.top.value.setHex(w.top);
    this.skyUniforms.horizon.value.setHex(w.horizon);
    this.skyUniforms.bottom.value.setHex(w.bottom);
    this.skyUniforms.sunColor.value.setHex(w.sunColor).multiplyScalar(w.sunIntensity);
    const el = w.sunElev * DEG, az = w.sunAz * DEG;
    if (solar) this.sunDir.copy(solar);
    else this.sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    this.skyUniforms.sunDir.value.copy(this.sunDir);
    // 光源與霧的顏色以線性色彩設定（畫面輸出為 sRGB）
    // 46.64：日光、天光的值由 skyLight.sceneLights 算（測試用同一個函式）；天光的顏色帶地平線暖色（和環境反射圖同一個）
    const L = sceneLights(w, this.sunDir.y, this.skyGlow), dim = L.dim;
    // 雲型 v2 第十九輪【提案】：晴天樣貌（skyMood.ts）的日光倍率——薄雲舒適晴天、霾晴的陽光較弱，散射到天空光補回一部分
    const mk = SKY_MOOD.sunK;
    this.sun.color.copy(L.sunCol); this.sun.intensity = L.sunI * mk; this.sunBaseI = this.sun.intensity; this.sunBaseCol.copy(this.sun.color);
    this.hemi.intensity = L.hemiI * (1 + 0.6 * (1 - mk)); this.hemi.color.copy(L.hemiSky); this.hemi.groundColor.copy(L.hemiGround);
    this.lightDir.copy(this.sunDir);      // 第 45.22 版：直射光的方向（夜裡改成月亮，見 transitionWeather）
    for (const k of ['top', 'horizon', 'bottom'] as const) (this.skyUniforms[k].value as THREE.Color).multiplyScalar(dim);      // 一般立體雲模式的天空也暗一些
    // 地形與海面不經過色調對應：直射光加強、環境光減弱後，用材質亮度補償，讓「平地在陽光下」的亮度與原本相同，
    // 只有背光的坡面與陰影變暗（向光／背光的差異變大）
    const se = Math.max(0.15, this.sunDir.y);
    const flat = (w.ambient * AMB_K + w.sunIntensity * SUN_K * se), ref = this.weatherValue(REF_FLAT, flat);
    const gk = clamp(ref / flat, 0.5, 1.5);
    for (const m of this.groundMats) (m as THREE.MeshLambertMaterial).color.setScalar(gk);
    const seaMat = this.sea.material as THREE.MeshPhongMaterial;
    const seaNight = 1 - 0.74 * NIGHT_SKY.uNightAmount.value;
    seaMat.color.setHex(w.sea).convertSRGBToLinear().multiplyScalar(gk * seaNight);
    seaMat.specular.setHex(0x1a2a38).convertSRGBToLinear().multiplyScalar(0.45 * seaNight);
    this.seaLight = flat * gk * dim; this.weather = w; this.applyWaterWeather();
    // 煙的受光（第 41.12 版）：太陽方向與顏色、天空的環境光（煙直接輸出顯示用顏色，用 sRGB 的數值）
    SMOKE_LIGHT.sunW.copy(this.sunDir);
    SMOKE_LIGHT.sun.setHex(w.sunColor, THREE.LinearSRGBColorSpace).multiplyScalar(clamp(w.sunIntensity * 0.4, 0.22, 0.75));
    SMOKE_LIGHT.amb.setHex(w.horizon, THREE.LinearSRGBColorSpace).multiplyScalar(clamp(0.42 + w.ambient * 0.45, 0.45, 0.8));
    SMOKE_LIGHT.sun.multiplyScalar(dim); SMOKE_LIGHT.amb.multiplyScalar(dim);
    this.uSurfLight.value = clamp(this.seaLight * 0.62, 0.3, 1.05) * seaNight;
    const fog = this.scene.fog as THREE.Fog;
    fog.color.setHex(w.fog).convertSRGBToLinear(); fog.near = w.fogNear; fog.far = w.fogFar;
    FX_CLOUD.uHazeCol.value.setHex(w.fog, THREE.LinearSRGBColorSpace); FX_CLOUD.uHazeRange.value.set(w.fogNear, w.fogFar);      // 體積雲模式的特效霧化（直接輸出顯示用顏色）
    this.weather = w;

  }
  /** 鏡頭光暈的強度與顏色：晴天、黃昏的直射陽光才有；陰天很淡，雨天沒有 */
  get flareLevel() { const w = this.weather; return w ? (1 - w.rain) * clamp((w.sunIntensity - 0.95) / 0.7, 0, 1) * (1 - this.cloudDens * this.whiteout) : 0; }
  get sunTint() { return this.weather ? this.weather.sunColor : 0xffffff; }

  /** 每幀：天空、海面、太陽跟著攝影機移動（視覺上無限延伸）；雲的排序與鏡頭所在位置的雲濃度；雨 */
  /** 42.97：畫面高度（繪圖緩衝區的像素），由主程式每幀設定；樹的遠近淡換用 */
  viewHeight = 1080;
  /** 第 45.25 版：第三關的市區建築（鏡頭附近動態建立） */
  city: CityBuildings | null = null;
  trees3: TreeField | null = null;
  port3: Port03 | null = null;
  via3: Viaducts | null = null;
  private freeTick = 0;
  /** 46.07：第三關外圈的細部地形 */
  outer3: OuterTerrain | null = null;
  outerRoads3: OuterRoads | null = null;
  airports3: Airports03 | null = null;
  keelung3: Keelung03 | null = null;
  hsDome3: HsinchuDome03 | null = null;
  res3: Reservoirs03 | null = null;
  bodyWater3: BodyWater03 | null = null;      // 46.42：主地圖內陸水面（河的上游、湖、池、埤塘）
  shimen3: Shimen03 | null = null;
  feitsui3: Shimen03 | null = null;
  klDet3: Shimen03 | null = null;
  hcDet3: Shimen03 | null = null;
  shimenSt3: ShimenStructs03 | null = null;
  oWalls3: OuterCoastWalls | null = null;
  oIWalls3: OuterCoastWalls | null = null;      // 46.44：外圈內陸水的護岸
  oWater3: BodyWater03 | null = null;      // 46.44：外圈內陸水面
  ports3: Ports03 | null = null;
  sports3: SportsFields03 | null = null;
  /** 46.15：第三關地形分幀建置的佇列 */
  private patchQ: { list: any[]; i: number; it: Generator<void, void, void> | null; doPatch: (P: any) => Generator<void, void, void>; finish: () => void } | null = null;
  private stepPatches() {
    const q = this.patchQ; if (!q) return;
    const t0 = performance.now();
    const track = (f: () => void) => { const before = new Set(this.scene.children); f(); for (const o of this.scene.children) if (!before.has(o)) this.islandObjs.push(o); };
    // 46.38：一塊地形也可以跨幀建（doPatch 是 generator，迴圈裡每約 4096 個頂點讓出一次）；細格那塊原本一幀約 800 ms
    const bud = SLICE.ms > 8 ? 150 : 35;      // 47.18：開機預熱等第三關時只有讀取畫面，每格多建一些
    while ((q.it || q.i < q.list.length) && performance.now() - t0 < bud) {
      if (!q.it) q.it = q.doPatch(q.list[q.i++]);
      const it = q.it;
      perfRun('island.patch', () => track(() => { while (performance.now() - t0 < bud) if (it.next().done) { q.it = null; break; } }));
    }
    if (!q.it && q.i >= q.list.length) { this.patchQ = null; perfRun('island.finish', () => track(q.finish)); D03_LOADING.n--; traceMark('d03.islands', 'end'); }
  }
  bodyStreets3: OuterRoads | null = null;
  /**
   * 46.39（效能）：本體 72 m 粗格依鏡頭距離換精細度（buildGroundLods）。
   *   曾試過「地面排在其他不透明物件之後畫」（省被建築擋住的地面像素），但 ROG ab39：1～2 km 外的建築整片被地面蓋掉
   *   （深度精度不夠，地面和建築的深度在遠處相等時，後畫的贏）→ 繪製順序維持原樣（地面 renderOrder 0、照材質編號）
   */
  private orderGround(c: THREE.Vector3) {
    const v = this._gv;
    const one = (m: THREE.Object3D) => {
      if (!m.userData.lods) return;
      const bs = (m as THREE.Mesh).geometry?.boundingSphere; if (!bs) return;
      v.copy(bs.center).add(m.position);
      const d = Math.max(0, v.distanceTo(c) - bs.radius);
      const L = m.userData.lods as GroundLods | undefined;
      if (L) {
        // 遲滯：往粗的方向要多離開 8%，往細的方向馬上換（不會在界線上來回切）
        let k = 0; for (let q = L.idx.length - 1; q >= 1; q--) if (d > L.dist[q] * (q > m.userData.lod ? 1.08 : 1)) { k = q; break; }
        if ((window as any).__gndLod0 === true) k = 0;
        if (k !== m.userData.lod) { m.userData.lod = k; (m as THREE.Mesh).geometry.setIndex(L.idx[k]); }
      }
    };
    for (const m of this.gndMeshes) one(m);
  }
  private _gv = new THREE.Vector3();
  /**
   * 47.12（導演回報第二關海上有牆、綠色平地）：離開第三關時原本漏收這幾組（開機預編最後一關是第三關，換新版第一次開進第二關就看得到）：
   *   主地圖／外圈內陸水面、外圈內陸護岸、翡翠／基隆／新竹細部區。移除、釋放幾何（水面材質是 res3 的湖面材質，res3.dispose 已釋放），翡翠框歸零
   */
  private dropD03Leftovers() {
    const geoOnly = (grp: THREE.Object3D) => { this.scene.remove(grp); grp.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.geometry) m.geometry.dispose(); }); };
    if (this.bodyWater3) { geoOnly(this.bodyWater3.group); this.bodyWater3 = null; }
    if (this.oWater3) { geoOnly(this.oWater3.group); this.oWater3 = null; }
    if (this.oIWalls3) { this.scene.remove(this.oIWalls3.group); this.oIWalls3.dispose(); this.oIWalls3 = null; }
    for (const k of ['feitsui3', 'klDet3', 'hcDet3'] as const) { const r = this[k]; if (r) { this.scene.remove(r.group); r.dispose(); this[k] = null; } }
    U_D3DB.value.set(1e9, 1e9, -1e9, -1e9);      // 翡翠細部區的框（初值同 d03Tex.ts）；uKlOn／uHcOn 在 outer3 裡，outer3 已整個丟掉，重建時是 0
  }
  private _d3v: boolean[] = []; private _d3x: THREE.Object3D[] = []; private _d3named: THREE.Object3D[] = [];
  /** 46.39：第三關水面倒影裡不畫的陸地類物件（外圈地形、細部區、海岸牆、港口、101、水庫…） */
  private d3ReflHide(): THREE.Object3D[] {
    const a = this._d3x; a.length = 0;
    for (const o of [this.outer3, this.shimen3, this.feitsui3, this.klDet3, this.hcDet3, this.oWalls3, this.oIWalls3, this.ports3, this.port3, this.res3, this.shimenSt3, this.keelung3, this.hsDome3] as any[]) if (o && o.group) a.push(o.group);
    const c = this._d3named; if (!c.length || c.some((o) => o.parent !== this.scene)) { c.length = 0; for (const o of this.scene.children) if (o.name === 'coastWall03' || o.name === 'farRing03') c.push(o); }      // 只在第一次／換地圖後找（每幀走訪整個場景太貴）
    for (const o of c) a.push(o);
    return a;
  }
  update(cam: THREE.Camera, dt = 1 / 60, vel: THREE.Vector3 | null = null) {
    U_SEAMASK.value = terrainMap() === 'D03' ? 1 : 0;      // 46.46：海面遮罩只在第三關
    // 47.16（導演：第一關海面「有島跟沒島」都有一塊顏色不一樣）：第三關的河水色貼圖（淡水河、基隆河的形狀）讀好之後一直開著，
    //   開機預熱跑過第三關、再出擊第一關／第二關時，海面中央 ±64.8 km 照那張貼圖塗上河水的綠灰色，倒影的天空也被蓋掉。只在第三關開
    U_RTON.value = terrainMap() === 'D03' && RT_READY.v ? 1 : 0;
    { const on = terrainMap() === 'D03' ? 1 : 0; U_D3G.value.x = D3G_READY.x * on; U_D3G.value.y = D3G_READY.y * on; U_D3G.value.w = D3G_READY.w * on; }      // 47.16：同上，第三關的資料只在第三關生效
    // 46.48（記憶體）：只用來畫的大網格（建築、高架、內陸水面、護岸），上傳到顯示卡後丟掉 CPU 端的頂點陣列（每秒檢查一次新建的）
    if (++this.freeTick % 60 === 0) for (const o of [this.bodyWater3?.group, this.oWater3?.group, this.oWalls3?.group, this.oIWalls3?.group]) freeGroupAfterUpload(o);
    this.sky.position.copy(cam.position);
    // 45.28：機體補光 = 天光 × 1.6 ＋ 日光 × 0.4（SKIN_FILL.k 可整體調整）（跟著時間、天氣、色溫）【提案】
    skinFill(SKIN_FILL.value, this.hemi.color, this.hemi.intensity, this.sun.color, this.sun.intensity, SKIN_FILL.k);
    if (this.patchQ) this.stepPatches();
    if (terrainMap() === 'D03' && !this.city) {
      this.city = new CityBuildings((m) => { m.toneMapped = false; addCloudShadow(m); this.groundMats.push(m); });
      this.scene.add(this.city.group); this.mirrorHide.push(this.city.group);
      (this.scene.userData.depthSkip ||= []).push(this.city.farGroup);      // 46.53：LOD3 長方體（自己組的實例幾何）不用統一材質補深度（見 Buildings.ts farGroup）
    }
    if (this.city) { this.city.uNight.value = this.nightBase; perfRun('city.update', () => this.city!.update(cam.position)); this.city.group.updateMatrixWorld(true); }
    if (terrainMap() === 'D03' && !this.trees3 && !this.low) {
      this.trees3 = new TreeField((m) => { m.toneMapped = false; addCloudShadow(m); this.groundMats.push(m); });
      this.scene.add(this.trees3.group);      // 不要同時放進 mirrorHide：倒影那一次會先後藏兩次、還原時第二筆把它設回隱藏（樹整個消失的原因）
      (this.scene.userData.depthSkip ||= []).push(this.trees3.group);      // 透明裁切的卡片：不用統一材質補深度（見 azr-render-order）
    }
    if (this.trees3) { perfRun('trees3.update', () => this.trees3!.update(cam.position)); this.trees3.group.updateMatrixWorld(true); }
    if (terrainMap() === 'D03' && !this.port3) {
      this.port3 = new Port03((m) => { m.toneMapped = false; addCloudShadow(m); this.groundMats.push(m); });
      this.port3.group.updateMatrixWorld(true); this.scene.add(this.port3.group);
      const pt = this.port3; PORT_TOP.fn = (x, z, y) => pt.obstacleTop(x, z, y);
    }
    if (this.port3 && terrainMap() !== 'D03') { this.scene.remove(this.port3.group); this.port3 = null; PORT_TOP.fn = null; }
    // 第 45.26 版：淡江大橋與高架道路
    if (terrainMap() === 'D03' && !this.via3) {
      this.via3 = new Viaducts((m) => { m.toneMapped = false; addCloudShadow(m); this.groundMats.push(m); });
      this.scene.add(this.via3.group); this.mirrorHide.push(this.via3.group);
      const v = this.via3; VIADUCT_TOP.fn = (x, z, y) => v.top(x, z, 0, y); VIADUCT_NEAR.fn = (x, z, m) => v.top(x, z, m);
      this.d3Sync = true;
    }
    if (this.d3Sync && !this.patchQ && this.via3 && terrainMap() === 'D03') { this.d3Sync = false; perfRun('via.prebuild', () => this.via3!.prebuild(cam.position)); perfRun('city.prebuild', () => this.city?.prebuild(cam.position)); perfRun('outer.prebuild', () => this.outer3?.prebuild(cam.position)); perfRun('shimen.prebuild', () => { const r = this.shimen3; if (!r) return; D03_LOADING.n++; let once = false; r.prebuild(cam.position, () => { if (!once) { once = true; D03_LOADING.n--; } }); }); perfRun('feitsui.prebuild', () => { const r = this.feitsui3; if (!r) return; D03_LOADING.n++; let once = false; r.prebuild(cam.position, () => { if (!once) { once = true; D03_LOADING.n--; } }); }); perfRun('kldetail.prebuild', () => { const r = this.klDet3; if (!r) return; D03_LOADING.n++; let once = false; r.prebuild(cam.position, () => { if (!once) { once = true; D03_LOADING.n--; } }); }); perfRun('hcdetail.prebuild', () => { const r = this.hcDet3; if (!r) return; D03_LOADING.n++; let once = false; r.prebuild(cam.position, () => { if (!once) { once = true; D03_LOADING.n--; } }); }); { D03_LOADING.n++; let once = false; photoStreamUpdate(cam.position, true, () => { if (!once) { once = true; D03_LOADING.n--; } }); } this.outerRoads3?.prebuild(cam.position); this.bodyStreets3?.prebuild(cam.position); this.sports3?.prebuild(cam.position); this.airports3?.update(); if (this.trees3) this.trees3.syncNext = true; }
    if (this.via3 && terrainMap() !== 'D03') { this.scene.remove(this.via3.group); this.via3 = null; VIADUCT_TOP.fn = null; VIADUCT_NEAR.fn = null; }
    if (this.via3) { perfRun('via3.update', () => this.via3!.update(cam.position)); this.via3.group.updateMatrixWorld(true); }
    perfRun('gnd.lod', () => this.orderGround(cam.position));
    if (this.outer3) { if (terrainMap() === 'D03') { perfRun('outer3.update', () => this.outer3!.update(cam.position)); perfRun('detail.update', () => { this.shimen3?.update(cam.position); this.feitsui3?.update(cam.position); this.klDet3?.update(cam.position); this.hcDet3?.update(cam.position); }); perfRun('photo.update', () => photoStreamUpdate(cam.position)); perfRun('oroads.update', () => this.outerRoads3?.update(cam.position)); perfRun('bstreets.update', () => this.bodyStreets3?.update(cam.position)); perfRun('sports.update', () => this.sports3?.update(cam.position)); this.airports3?.update(); } else { if (this.sports3) { this.scene.remove(this.sports3.group); this.sports3 = null; } this.scene.remove(this.outer3.group); this.outer3 = null; if (this.outerRoads3) { this.scene.remove(this.outerRoads3.group); this.outerRoads3 = null; } if (this.airports3) { this.scene.remove(this.airports3.group); this.airports3 = null; } if (this.keelung3) { this.scene.remove(this.keelung3.group); this.keelung3.dispose(); this.keelung3 = null; } if (this.hsDome3) { this.scene.remove(this.hsDome3.group); this.hsDome3.dispose(); this.hsDome3 = null; } if (this.res3) { this.scene.remove(this.res3.group); this.res3.dispose(); this.res3 = null; } if (this.shimen3) { this.scene.remove(this.shimen3.group); this.shimen3.dispose(); this.shimen3 = null; } if (this.shimenSt3) { this.scene.remove(this.shimenSt3.group); this.shimenSt3.dispose(); this.shimenSt3 = null; } if (this.oWalls3) { this.scene.remove(this.oWalls3.group); this.oWalls3.dispose(); this.oWalls3 = null; } if (this.ports3) { this.scene.remove(this.ports3.group); this.ports3.dispose(); this.ports3 = null; } if (this.bodyStreets3) { this.scene.remove(this.bodyStreets3.group); this.bodyStreets3 = null; } this.dropD03Leftovers(); } }
    TREE_PX.value = (cam as THREE.PerspectiveCamera).projectionMatrix.elements[5] * this.viewHeight * 0.5; TREE_PIX.value = TREE_PX.value;
    this.seaVolumetric.value = this.volumetric ? 1 : 0;
    this.updateTreeLod(cam.position);
    this.sky.visible = !this.volumetric; this.clouds.group.visible = !this.volumetric;      // 第 41.80 版：體積雲與立體雲不並存（41.75 的疊加功能移除）
    const preview = this.secondaryClouds;
    this.clouds.uniforms.uMix.value = preview ? 1 - this.weatherMix : 1;
    if (preview) {
      preview.group.visible = !this.volumetric;
      preview.uniforms.uMix.value = this.weatherMix;
    }
    // 第 41.25 版：雲影。體積雲模式的天氣圖由 VolumetricSky 每一格填入；一般立體雲用烘焙的覆蓋圖
    CLOUD_SH.uCsSun.value.copy(this.csDir);      // 第 45.24 版：夜裡沿月亮方向（見 transitionWeather）
    CLOUD_SH.uCsK.value = this.low || !this.weather ? 0 : this.weatherValue(CS_K, 0.6) * this.csK;
    if (CS_URL.k0) CLOUD_SH.uCsK.value = 0;      // 47.13 診斷：?seacs=0 地面與海面不畫雲影
    if (CS_URL.dbg >= 0) CLOUD_SH.uCsDbg.value = CS_URL.dbg;      // 47.13 診斷：?csdbg=1 雲影係數、2 陰影圖範圍（紅＝在範圍內）
    if (!this.volumetric) {
      const cl = preview && this.weatherMix >= 0.5 ? preview : this.clouds, h = cl.shadowHalf;
      if (preview) CLOUD_SH.uCsK.value *= Math.abs(1 - 2 * this.weatherMix);
      CLOUD_SH.tCsMap.value = cl.shadowTex; CLOUD_SH.uCsMode.value = cl.shadowTex ? 2 : 0;
      CLOUD_SH.uCsRect.value.set(-h, -h, 1 / (2 * h), 1 / (2 * h)); CLOUD_SH.uCsH.value = (cl.layerBase + cl.layerTop) / 2;
    }
    if (this.volumetric) {
      // 體積雲：雲與大氣透視在後製管線裡算，這裡不加霧
      const fog = this.scene.fog as THREE.Fog; fog.near = 9e8; fog.far = 1e9; this.cloudDens = 0;
      const wv = this.weather;
      if (wv) this.rain.amount = wv.rain * (1 - clamp((cam.position.y - ((this.volumetric ? RAIN_TOP_VOL : (this.volTop || this.clouds.layerTop)) - 100)) / 150, 0, 1));      // 47.15（導演：47.12 只搬雲，其他不動）：體積雲模式雨的上限固定在 47.11 的陰雨雲頂 11,000 ft（減 100 m），不跟 20,000 ft 的雲頂；一般立體雲照舊      // 第 42.16 版（審查）：體積雲的雲頂和一般雲不同，雨在體積雲的雲頂以上停（原本雲上 300 m 還有雨）
      this.rain.update(cam, vel, dt);
      const tile0 = 900000 / 3214;
      this.sea.position.set(Math.round(cam.position.x / tile0) * tile0, 0, Math.round(cam.position.z / tile0) * tile0);
      this.updateWater(dt);
      this.sun.position.copy(this.shadowAt || cam.position).addScaledVector(this.lightDir, 1200);
      this.sun.target.position.copy(this.shadowAt || cam.position);
      this.applyFlash();
      packSeaLights(cam.position);      // 第 45.20 版：體積雲模式原本漏了這一行（海面點光源從 44.16 起在體積雲模式其實沒有作用；雲的點光源也用這組資料）
      return;
    }
    // 只有真的進入雲團才白茫茫：取鏡頭位置的雲濃度（平滑，避免邊界跳動）
    const d = lerp(this.clouds.densityAt(cam.position), preview?.densityAt(cam.position) ?? 0, preview ? this.weatherMix : 0);
    this.cloudDens = damp(this.cloudDens, d, d > this.cloudDens ? 5 : 3, Math.min(dt, 0.1));
    this.updateAtmosphere(cam.position.y);
    this.clouds.setDaylight(this.skyDaylight);
    this.clouds.update(cam, this.sunDir, dt);
    preview?.setDaylight(this.skyDaylight);
    preview?.update(cam, this.sunDir, dt);
    // 雨：雲層頂以下下雨；在雲層上方漸漸停止
    const w = this.weather;
    if (w) this.rain.amount = w.rain * (1 - clamp((cam.position.y - this.clouds.layerTop) / 300, 0, 1));
    this.rain.update(cam, vel, dt);
    const tile = 900000 / 3214;
    this.sea.position.set(Math.round(cam.position.x / tile) * tile, 0, Math.round(cam.position.z / tile) * tile);
    this.updateWater(dt);
    this.sun.position.copy(this.shadowAt || cam.position).addScaledVector(this.lightDir, 1200);
    this.sun.target.position.copy(this.shadowAt || cam.position);
    this.applyFlash();
    packSeaLights(cam.position);      // 第 44.16 版
  }
  private readonly blastPoint = new THREE.PointLight(0xffffff, 0, 0, 2);
  private seaVolumetric = { value: 0 };
  private sunBaseI = 1;
  /** 第 45.22 版：直射光的方向（白天 = 太陽，夜裡 = 月亮） */
  readonly lightDir = new THREE.Vector3(0, 1, 0);
  /** 第 45.24 版：雲影的投影方向與強度倍率（白天 = 太陽、1；夜裡 = 月亮、依月光） */
  readonly csDir = new THREE.Vector3(0, 1, 0); csK = 1;
  private sunBaseCol = new THREE.Color(1, 1, 1);
  private blastDirection = new THREE.Vector3();
  private flashDirection = new THREE.Vector3();

  setBlastLight(position: THREE.Vector3 | null, flash = 0, glow = 0) {
    if (position) {
      BLAST_LIGHT.uBlastPosition.value.copy(position);
      this.blastPoint.position.copy(position);
    }
    this.blastPoint.color.copy(_glowCol).lerp(_flashCol, Math.min(1, flash * 3.0));
    this.blastPoint.intensity = position ? BLAST_BRIGHTNESS * (1.6e10 * flash + 2e9 * glow) : 0;
    BLAST_LIGHT.uBlastEnergy.value.set(flash * 2.8 * BLAST_BRIGHTNESS, glow * 0.22 * BLAST_BRIGHTNESS);
  }

  private applyFlash() {
    const energy = BLAST_LIGHT.uBlastEnergy.value;
    this.sun.intensity = this.sunBaseI;
    this.sun.color.copy(this.sunBaseCol);
    if (energy.x + energy.y < 0.001) return;

    const toBlast = this.blastDirection.subVectors(BLAST_LIGHT.uBlastPosition.value, this.sun.target.position);
    const falloff = 1 / (1 + toBlast.lengthSq() / 380000000);
    if (toBlast.lengthSq() < 1) toBlast.set(0, 1, 0);
    const flash = energy.x * falloff;
    const glow = energy.y * falloff;
    const weight = Math.min(1, flash * 2.2 + glow * 0.4);
    const direction = this.flashDirection.copy(this.lightDir).lerp(toBlast.normalize(), weight);
    if (direction.lengthSq() < 1e-4) direction.copy(toBlast);
    this.sun.position.copy(this.sun.target.position).addScaledVector(direction.normalize(), 1200);
    this.sun.intensity = this.sunBaseI * (1 - weight * 0.88) + flash * 2.2 + glow * 0.9;
    this.sun.color.lerp(_glowCol, Math.min(0.65, glow * 4)).lerp(_flashCol, Math.min(1, flash * 2.5));
  }
  /** 體積雲模式：天空、雲、霧改由後製管線（VolumetricSky）負責，這裡的天空球、雲與高度霧都關掉 */
  volumetric = false;
  /** 第 41.75 版：體積雲模式時疊加一般立體雲的濃度 */
  /** 陰影的中心（玩家的飛機） */
  shadowAt: THREE.Vector3 | null = null;
  /** 鏡頭所在位置的雲濃度（0～1） */
  cloudDens = 0;
  /** 鑽進雲裡時整個畫面變白（設定可關；關閉時只剩雲本身擋住視線） */
  whiteout = 1;      // 0～1：白霧的強度
  private _c1 = new THREE.Color(); private _c2 = new THREE.Color(); private _c3 = new THREE.Color();
  /**
   * 依攝影機位置調整大氣：
   *   在雲團裡（依雲濃度，不是依高度）：濃白霧、天空偏白
   *   主要雲層之上：空氣清澈，遠處清楚
   *   12,000 ft 以上：越高天空越深藍越暗，30,000 ft 時亮度為 12,000 ft 的 40%
   */
  private updateAtmosphere(y: number) {
    const w = this.weather; if (!w) return;
    const ft = y / 0.3048;
    const inCloud = this.cloudDens * this.whiteout;
    const above = clamp((y - this.clouds.layerTop) / 300, 0, 1);    // 穿出主要雲層
    const dark = ft <= 12000 ? 1 : ft <= 30000 ? 1 - 0.6 * (ft - 12000) / 18000 : Math.max(0.25, 0.4 - 0.15 * (ft - 30000) / 10000);
    const deep = clamp((ft - 12000) / 18000, 0, 1);               // 越高越偏深藍
    // 雲裡的顏色：晴天是亮白，陰雨天是灰
    const white = this._c3.setHex(w.cloud.lit).lerp(this._c1.setHex(0xe9eef3), 0.5).multiplyScalar(0.38 + 0.62 * this.skyDaylight).getHex();
    // 天空
    const su = this.skyUniforms;
    su.top.value.setHex(w.top).lerp(this._c1.setHex(0x0b2a78), deep * 0.55).lerp(this._c2.setHex(white), inCloud * 0.85).multiplyScalar(dark);
    su.horizon.value.setHex(w.horizon).lerp(this._c1.setHex(0x5d86c8), deep * 0.5).lerp(this._c2.setHex(white), inCloud * 0.9).multiplyScalar(lerp(1, dark, 0.8));
    su.bottom.value.setHex(w.bottom).lerp(this._c2.setHex(white), Math.max(inCloud, above * 0.6) * 0.8).multiplyScalar(lerp(1, dark, 0.5));
    // 霧：雲裡很濃；雲層之上空氣清澈
    const fog = this.scene.fog as THREE.Fog;
    const fogNear = lerp(lerp(w.fogNear, 25000, above), 60, inCloud), fogFar = lerp(lerp(w.fogFar, 160000, above), 1400, inCloud);
    fog.near = fogNear; fog.far = fogFar;
    fog.color.setHex(w.fog);
    if (above > 0) fog.color.lerp(this._c1.setHex(white), above * 0.4);
    fog.color.lerp(this._c2.setHex(white), inCloud).convertSRGBToLinear();
    if (above > 0) fog.color.lerp(this._c1.copy(su.horizon.value).convertSRGBToLinear(), above * 0.6 * (1 - inCloud));
    const cloudFog = this._c1.copy(fog.color).convertLinearToSRGB(), cloudFar = Math.max(fogFar, 9000 * (1 - inCloud) + 1400);
    this.clouds.setFog(cloudFog, fogNear, cloudFar);
    this.secondaryClouds?.setFog(cloudFog, fogNear, cloudFar);
  }
}
