import * as THREE from 'three';
import { cachedBuffer } from '../core/assetCache';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import mFa18 from '../../assets/models/fa18.glb';
import mF22 from '../../assets/models/f22.glb';
import mF35 from '../../assets/models/f35.glb';
import mF14 from '../../assets/models/f14.glb';
import mSu30 from '../../assets/models/su30.glb';
import mSu35 from '../../assets/models/su35.glb';
import mSu47 from '../../assets/models/su47.glb';
import mSu57 from '../../assets/models/su57.glb';
import mAim9 from '../../assets/models/aim9.glb';
import mShip from '../../assets/models/ship.glb';
import mAagun from '../../assets/models/aagun.glb';
import mSam from '../../assets/models/sam.glb';
import mTarget from '../../assets/models/target.glb';      // 第 41.45 版：打靶場的標靶
import { COMMON } from '../data/common';
import { STINGRAY_MODEL } from '../data/stingray';
import { markKeepCpu } from './ReleaseImages';
import { ktx2Loader } from './ktx2Tex';

/**
 * 外部 3D 模型（GLB）。內嵌在遊戲檔案裡；若部署資料夾的 models/ 有同名檔案，會優先使用（方便替換）。
 * 網頁載入時就全部解析好，遊戲中不再讀檔。
 */
const EMBED: Record<string, Uint8Array | null> = { fa18: mFa18, f22: mF22, f35: mF35, f14: mF14, su30: mSu30, su35: mSu35, su47: mSu47, su57: mSu57, aim9: mAim9, ship: mShip, aagun: mAagun, sam: mSam, target: mTarget };      // 第 41.6 版：飛彈、艦艇、防空砲、地對空飛彈發射車
export const STARTUP_MODEL_COUNT = Object.keys(EMBED).length;
const templates: Record<string, THREE.Group> = {};
/** 第 44.04 版：記憶體統計用 */
export const __modelTemplates = templates;
export let onExtraModelLoaded: ((root: THREE.Object3D) => void) | null = null;
export function setOnExtraModelLoaded(f: (root: THREE.Object3D) => void) { onExtraModelLoaded = f; }
let loaded = 0;
export const modelsLoaded = () => loaded;
/** 46.70：這個模型檔已經載入完成（選機預覽用：先用備用外形畫的，載好之後換回模型檔） */
export const modelReady = (key: string) => !!templates[key];
const GLASS = /glass|canopy/i;
const HIDE = /plume|flame|exhaust|afterburn/i;      // 模型自帶的尾焰幾何：遊戲有自己的尾焰效果，隱藏

function parse(buf: ArrayBuffer): Promise<THREE.Group> {
  // 46.xx：F-14、F-22、F-35 的貼圖是 KTX2（KHR_texture_basisu，顯示卡直接用壓縮格式），每張另附一張 WebP 備用：
  //   有 KTX2 轉碼器就用 KTX2；沒有（單檔版、轉碼器載入失敗）GLTFLoader 會自動改用備用圖
  //   KTX2 轉碼失敗時 GLTFLoader 只會少掉那張貼圖（不會報錯中止）：數一下有貼圖的材質，少了就不用 KTX2 重讀一次
  const k2 = location.protocol === 'file:' ? null : ktx2Loader();
  const once = (useK2: boolean) => new Promise<THREE.Group>((res, rej) => { const gl = new GLTFLoader(); if (useK2 && k2) gl.setKTX2Loader(k2); gl.parse(buf, '', (g) => res(g.scene), rej); });
  if (!k2 || !usesBasisu(buf)) return once(false);
  return once(true).then((g) => {
    const want = mapsWanted(buf), got = new Set<THREE.Material>();
    g.traverse((o) => { const m = (o as THREE.Mesh).material; for (const x of (Array.isArray(m) ? m : m ? [m] : []) as THREE.MeshStandardMaterial[]) if (x.map) got.add(x); });
    if (got.size >= want) return g;
    console.warn(`KTX2 貼圖讀取失敗（${got.size}/${want}），模型改用 WebP 備用貼圖`);
    return once(false);
  });
}
/** GLB 的 JSON 區塊 */
function glbJson(buf: ArrayBuffer): any { try { const v = new DataView(buf); const n = v.getUint32(12, true); return JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, n))); } catch { return {}; } }
const usesBasisu = (buf: ArrayBuffer) => (glbJson(buf).extensionsUsed || []).includes('KHR_texture_basisu');
/** 有顏色貼圖、而且有網格用到的材質數 */
function mapsWanted(buf: ArrayBuffer) {
  const j = glbJson(buf), used = new Set<number>();
  for (const me of j.meshes || []) for (const p of me.primitives || []) if (p.material !== undefined) used.add(p.material);
  return [...used].filter((i) => j.materials?.[i]?.pbrMetallicRoughness?.baseColorTexture).length;
}

/**
 * 機體蒙皮的質感。
 *   反光：材質的環境反射強度、粗糙度、金屬感由 COMMON.skin* 決定（參數調整畫面可改，即時生效）。
 *   凹凸（第 41.2 版重做）：第 41.1 版是在所有機體上套同一張程式算出來的方格，和機體的外形無關，看起來像烤肉的網痕。
 *         現在改用每一架飛機自己的塗裝貼圖當高度：貼圖上畫的壁板線、鉚釘、艙蓋接縫本來就是照著那架飛機的外形畫的，
 *         顏色深的地方（壁板線）往下凹，受光時就有沿著機體輪廓的刻線與蒙皮起伏。不改變外形，只影響受光與反光。
 *         已經自帶法線貼圖的材質（Su-35 的一部分）不另外加。
 */
/**
 * 第 41.12 版：機體蒙皮改成金屬漆面。
 *   - 拿掉「用塗裝貼圖當凹凸」的刻線效果（看起來像一道道凸起的線）。
 *   - 底層：金屬感較高，粗糙度用一張低頻的斑駁貼圖（有的地方反光銳利、有的地方模糊，像用過的金屬）。
 *   - 表面：一層透明亮漆（clearcoat），清楚映出天空與太陽。
 *   - 細部：很密的拉絲紋法線貼圖（貼在機體上每 4～5 公分一條），只在反光與高光裡看得出來。
 */
const skinMats = new Set<THREE.MeshPhysicalMaterial>();
let _brushed: THREE.Texture | null = null, _smudge: THREE.Texture | null = null;
function brushedNormal(): THREE.Texture {
  if (_brushed) return _brushed;
  const N = 512, cv = document.createElement('canvas'); cv.width = cv.height = N;
  const cx = cv.getContext('2d')!, img = cx.createImageData(N, N);
  let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  // 高度：每一列一條長長的拉絲（沿 x 方向緩慢變化），再加一點細碎的雜點
  const h = new Float32Array(N * N), rowA = new Float32Array(N), rowF = new Float32Array(N), rowP = new Float32Array(N);
  for (let y = 0; y < N; y++) { rowA[y] = rnd() * rnd(); rowF[y] = 1 + Math.floor(rnd() * 4); rowP[y] = rnd() * 6.28; }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N * Math.PI * 2;
    h[y * N + x] = rowA[y] * (0.6 + 0.4 * Math.sin(u * rowF[y] + rowP[y])) + (rnd() - 0.5) * 0.08;
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const xl = (x + N - 1) % N, xr = (x + 1) % N, yu = (y + N - 1) % N, yd = (y + 1) % N;
    const dx = h[y * N + xr] - h[y * N + xl], dy = h[yd * N + x] - h[yu * N + x];
    const nx = -dx * 2.2, ny = -dy * 2.2, l = Math.hypot(nx, ny, 1);
    const k = (y * N + x) * 4;
    img.data[k] = Math.round((nx / l * 0.5 + 0.5) * 255); img.data[k + 1] = Math.round((ny / l * 0.5 + 0.5) * 255); img.data[k + 2] = Math.round((1 / l * 0.5 + 0.5) * 255); img.data[k + 3] = 255;
  }
  cx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8;
  t.repeat.set(22, 22);
  return (_brushed = t);
}
function smudgeRough(): THREE.Texture {
  if (_smudge) return _smudge;
  const N = 256, cv = document.createElement('canvas'); cv.width = cv.height = N;
  const cx = cv.getContext('2d')!;
  cx.fillStyle = 'rgb(200,200,200)'; cx.fillRect(0, 0, N, N);
  let seed = 11; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 160; i++) {
    const r = 8 + rnd() * 46, x = rnd() * N, y = rnd() * N, v = rnd() < 0.5 ? 150 + rnd() * 40 : 225 + rnd() * 30;
    const g = cx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `rgba(${v},${v},${v},0.55)`); g.addColorStop(1, `rgba(${v},${v},${v},0)`);
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) { cx.save(); cx.translate(ox, oy); cx.fillStyle = g; cx.fillRect(x - r, y - r, r * 2, r * 2); cx.restore(); }
  }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.repeat.set(3, 3);
  return (_smudge = t);
}
/** 45.28：機體補光的顏色與強度（WorldView 每幀依天光、日光設定） */
export const SKIN_FILL = { value: new THREE.Color(0, 0, 0), k: 1 };
(globalThis as any).__skinFill = SKIN_FILL;
/**
 * 46.75（導演：夜晚飛機太暗，要反射月光、比地面亮很多）：機體專用的夜間月光（WorldView 每幀由 skyLight.aircraftNight 設定）。
 *   uAcMoonDir：世界座標方向；uAcMoonCol：顏色 × 強度（白天是 0）；uAcAmb：間接光（天光、環境反射、補光）的倍率（白天是 1）。
 *   只有機體材質吃這組值，地面、城市、海面、特效不受影響
 */
export const AC_NIGHT_U = { uAcMoonDir: { value: new THREE.Vector3(0, 1, 0) }, uAcMoonCol: { value: new THREE.Color(0, 0, 0) }, uAcAmb: { value: 1 }, uAcDirK: { value: 1 } };      // 46.76：uAcDirK＝直射光（場景日光／月光）的倍率（白天 1）
const AC_NIGHT_GLSL = `
        if (uAcMoonCol.r + uAcMoonCol.g + uAcMoonCol.b > 0.0) {
          reflectedLight.indirectDiffuse *= uAcAmb; reflectedLight.indirectSpecular *= uAcAmb; reflectedLight.directDiffuse *= uAcDirK; reflectedLight.directSpecular *= uAcDirK;
          IncidentLight acMoon; acMoon.direction = normalize((viewMatrix * vec4(uAcMoonDir, 0.0)).xyz); acMoon.color = uAcMoonCol; acMoon.visible = true;
          RE_Direct(acMoon, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
        }`;
/**
 * 47.21（導演：飛機的打光，進了隧道要有隧道的打光）：機體進第三關的道路隧道時，照不到太陽與天空，改由隧道燈照亮。
 *   燈具位置、顏色、亮度與隧道牆面著色器（Viaducts 的 VTUNNEL）同一套：拱頂兩條燈帶、兩側牆上每 12 m 一盞的投光燈（往下、往內的光錐）、
 *   相互反射的環境光；亮度除以明暗適應倍數（uAcTunInv）、夜間調暗偏暖（uAcTunNight）。洞口往內 4～60 m 漸漸換過去（跟牆面一樣）。
 *   main 每幀用自機的位置找所在的那一管（tunnelAdapt.updateAircraftTunnel），把那一段當成直線的局部座標給著色器；
 *   著色器逐像素判斷這個點在不在那一管的斷面裡（沿路 ±80 m、橫向、高度），所以同一個材質的其他飛機在隧道外不受影響。
 *   uAcTunK = 0（不在隧道附近、別的關卡、選機畫面）時整段跳過；這是 uniform 分支，不會多出新的著色器版本（不影響預熱）
 */
export const AC_TUN_U = {
  uAcTunK: { value: 0 }, uAcTunO: { value: new THREE.Vector3() }, uAcTunD: { value: new THREE.Vector2(1, 0) },
  uAcTunS: { value: new THREE.Vector4(0, 1, 18.75, 22.5) }, uAcTunE: { value: new THREE.Vector2(0, 0) },
  uAcTunInv: { value: 1 } as THREE.IUniform<number>, uAcTunG: { value: 1.8 }, uAcTunNight: { value: 0 } as THREE.IUniform<number>,
};
const AC_TUN_DECL = 'uniform float uAcTunK; uniform vec3 uAcTunO; uniform vec2 uAcTunD; uniform vec4 uAcTunS; uniform vec2 uAcTunE; uniform float uAcTunInv; uniform float uAcTunNight; uniform float uAcTunG;\n';
const AC_TUN_GLSL = `
        if (uAcTunK > 0.0) {
          vec3 acW = (vec4(-vViewPosition, 0.0) * viewMatrix).xyz + cameraPosition;
          vec3 eS = vec3(uAcTunD.x, 0.0, uAcTunD.y), eO = vec3(-eS.z, 0.0, eS.x), rq = acW - uAcTunO;
          float ds = dot(rq, eS), to = dot(rq, eO), th = rq.y, ts = uAcTunS.x + ds, THW = uAcTunS.z, TH = uAcTunS.w;
          float dep = min(ts - uAcTunE.x, uAcTunS.y - uAcTunE.y - ts);
          float inB = step(abs(ds), 80.0) * step(abs(to), THW + 2.0) * step(-4.0, th) * step(th, TH + 2.0) * uAcTunK;
          float tk = smoothstep(4.0, 60.0, dep) * inB, lk = smoothstep(-10.0, 60.0, dep) * inB;
          if (lk > 0.0) {
            vec3 nt = mix(vec3(1.0), vec3(0.62, 0.55, 0.45), clamp(uAcTunNight, 0.0, 1.0)) * uAcTunInv * uAcTunG;      // uAcTunG【提案】：機體塗裝反照率低，照牆面的亮度算會比路面還黑
            vec3 wN = (vec4(normal, 0.0) * viewMatrix).xyz;
            // 太陽（直射光）與天空（環境光、環境反射、亮漆的天空反光）照不進來
            reflectedLight.directDiffuse *= 1.0 - tk; reflectedLight.directSpecular *= 1.0 - tk;
            #ifdef USE_CLEARCOAT
            clearcoatSpecularDirect *= 1.0 - tk; clearcoatSpecularIndirect *= mix(1.0, 0.12 * uAcTunInv, tk);
            #endif
            reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, diffuseColor.rgb * vec3(0.95, 0.9, 0.82) * (0.16 + 0.06 * wN.y) * nt, tk);
            // 47.21【提案】（ROG 實測：機體是金屬，漫射幾乎沒有，只剩壓暗的天空反射 → 比路面還黑）：環境反射換成隧道自己的牆、拱頂、路面、遠處的燈霧
            //   （沿路／橫向／上下三個方向的平均亮度，照反射方向的平方混合）
            vec3 acR = reflect(normalize(acW - cameraPosition), normalize(wN)); float rS = dot(acR, eS), rO = dot(acR, eO);
            vec3 acEnv = vec3(0.3, 0.285, 0.26) * rS * rS + vec3(0.55, 0.47, 0.35) * rO * rO + (acR.y > 0.0 ? vec3(0.3, 0.26, 0.2) : vec3(0.1, 0.09, 0.08)) * acR.y * acR.y;
            reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, material.specularColor * acEnv * nt, tk);
            // 隧道燈（同牆面：亮度 / 距離衰減；RE_Direct 的漫射會除以 PI，所以乘回 PI 才跟牆面一樣亮）
            vec3 cStrip = vec3(1.0, 0.94, 0.84) * 11.0 * PI * nt * lk, cFix = vec3(1.0, 0.88, 0.7) * 26.0 * PI * nt * lk;
            IncidentLight tl; tl.visible = true;
            for (int i = 0; i < 2; i++) {
              float oL = (i == 0 ? -0.45 : 0.45) * THW, hL = TH - TH / 6.0 * 0.2025 - 0.3;
              vec3 Lv = eO * (oL - to) + vec3(0.0, hL - th, 0.0); float d = length(Lv);
              tl.direction = normalize((viewMatrix * vec4(Lv / max(d, 1e-3), 0.0)).xyz); tl.color = cStrip / (d + 2.0);
              RE_Direct(tl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
            }
            for (int sd = 0; sd < 2; sd++) {
              float sg = sd == 0 ? 1.0 : -1.0, ph = sd == 0 ? 8.0 : 14.0, oL = sg * (THW - 0.6);
              float base = floor((ts - ph) / 12.0 + 0.5) * 12.0 + ph;
              vec3 aim = normalize(vec3(0.0, -1.0, 0.0) - eO * sg * 0.55);
              for (int j = -1; j <= 1; j++) {
                vec3 Lv = eS * (base + float(j) * 12.0 - ts) + eO * (oL - to) + vec3(0.0, 7.2 - th, 0.0);
                float d2 = dot(Lv, Lv); vec3 Ld = Lv * inversesqrt(max(d2, 1e-6));
                float cone = smoothstep(-0.15, 0.75, dot(-Ld, aim)) * step(0.0, 7.2 - th + 0.4);
                if (cone <= 0.0) continue;
                tl.direction = normalize((viewMatrix * vec4(Ld, 0.0)).xyz); tl.color = cFix * cone / (d2 + 3.0);
                RE_Direct(tl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
              }
            }
          }
        }`;
// 已加上夜間月光的材質（不用 userData 記：clone() 會複製 userData，卻不會複製 onBeforeCompile）
const AC_PATCHED = new WeakSet<THREE.Material>();
/** 給不經過 toSkin 的機體材質（座艙玻璃、備用的程序模型）加上夜間月光；已加過的不重複 */
export function addAircraftNight(m: THREE.Material) {
  if (!m || AC_PATCHED.has(m) || !((m as any).isMeshStandardMaterial || (m as any).isMeshPhongMaterial)) return;
  AC_PATCHED.add(m);
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = function (sh, r) {
    prev.call(this, sh, r);
    Object.assign(sh.uniforms, AC_NIGHT_U, AC_TUN_U);
    sh.fragmentShader = 'uniform vec3 uAcMoonDir; uniform vec3 uAcMoonCol; uniform float uAcAmb; uniform float uAcDirK;\n' + AC_TUN_DECL + sh.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>' + AC_NIGHT_GLSL + AC_TUN_GLSL);      // 47.21：隧道燈
  };
  const ck = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => ck() + '|acNight|acTun';
  m.needsUpdate = true;
}
/** 標準材質 → 物理材質（保留貼圖與顏色），加上蒙皮的設定 */
function toSkin(mat: THREE.MeshStandardMaterial, reflectK = 1): THREE.MeshPhysicalMaterial {
  let pm: THREE.MeshPhysicalMaterial;
  if ((mat as any).isMeshPhysicalMaterial) pm = mat as THREE.MeshPhysicalMaterial;
  else {
    pm = new THREE.MeshPhysicalMaterial();
    THREE.MeshStandardMaterial.prototype.copy.call(pm, mat);      // 只複製標準材質的欄位，物理材質的欄位用預設值
    pm.name = mat.name; pm.userData = { ...mat.userData };
  }
  pm.userData.skinK = reflectK;
  // 45.28（導演：追尾視角時自機暗暗的，打個自帶光）：機體補光。朝鏡頭的面多一點環境光（顏色＝當下的天光＋一點日光，跟著時間、天氣、色溫），背光面不再是一片黑
  if (!pm.userData.skinFill) {
    pm.userData.skinFill = true;
    const prev = pm.onBeforeCompile;
    pm.onBeforeCompile = function (sh, r) {
      prev.call(this, sh, r);
      sh.uniforms.uSkinFill = SKIN_FILL; Object.assign(sh.uniforms, AC_NIGHT_U, AC_TUN_U);
      sh.fragmentShader = 'uniform vec3 uSkinFill; uniform vec3 uAcMoonDir; uniform vec3 uAcMoonCol; uniform float uAcAmb; uniform float uAcDirK;\n' + AC_TUN_DECL + sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse += uSkinFill * diffuseColor.rgb * RECIPROCAL_PI * (0.35 + 0.65 * max(dot(normal, normalize(vViewPosition)), 0.0));` + AC_NIGHT_GLSL + AC_TUN_GLSL);      // 47.21：隧道燈（補光、夜間月光之後；補光是天光，在隧道裡一起換掉）      // 46.75：夜間機體月光（補光之後，補光也乘夜間倍率）
    };
    const ck = pm.customProgramCacheKey.bind(pm);
    pm.customProgramCacheKey = () => ck() + '|skinFill|acNight|acTun'; AC_PATCHED.add(pm);
  }
  addAircraftNight(pm);      // 46.75：特別塗裝的複製材質（clone 不帶 onBeforeCompile）也要有夜間月光；已經有的不重複
  pm.userData.skinOwnRough = !!pm.roughnessMap; pm.userData.skinOwnMetal = !!pm.metalnessMap;
  if (pm.userData.skinBumpMap || (pm.bumpMap && pm.bumpMap === pm.map)) { pm.bumpMap = null; pm.userData.skinBumpMap = false; }      // 拿掉刻線效果
  if (!pm.normalMap) { pm.normalMap = brushedNormal(); pm.userData.skinMicro = true; }
  if (!pm.roughnessMap) { pm.roughnessMap = smudgeRough(); pm.userData.skinSmudge = true; }
  pm.needsUpdate = true;
  skinMats.add(pm);
  return pm;
}
/** 把 COMMON.skin* 套到所有機體材質（載入後與參數調整套用時呼叫） */
export function applySkin() {
  for (const m of skinMats) {
    const k = m.userData.skinK ?? 1;
    m.envMapIntensity = Math.max(0, COMMON.skinReflect) * k;
    if (!m.userData.skinOwnRough) m.roughness = Math.min(1, Math.max(0.05, k < 1 ? Math.max(0.6, COMMON.skinRough) : COMMON.skinRough));
    if (!m.userData.skinOwnMetal) m.metalness = Math.min(1, Math.max(0, COMMON.skinMetal * (k < 1 ? 0.4 : 1)));
    // 透明亮漆：消光塗裝（k < 1）幾乎沒有
    m.clearcoat = k < 1 ? 0.12 : Math.min(1, 0.85 * Math.max(0, COMMON.skinReflect));
    m.clearcoatRoughness = 0.07;
    // 46.91（導演：微弱金屬反光＋太陽紋）：底層金屬加各向異性（沿貼圖 U 方向拉長的高光）。消光塗裝只留一點
    m.anisotropy = Math.min(1, Math.max(0, COMMON.skinAniso * (k < 1 ? 0.4 : 1))); m.anisotropyRotation = 0;
    if (m.userData.skinMicro) m.normalScale.setScalar(Math.max(0, COMMON.skinBump) * 1.2);
  }
}

/** 整理載入的模型：材質改為 PBR 設定、標記座艙玻璃、開啟陰影 */
function prepare(root: THREE.Group, aircraft: boolean, keepTex = aircraft) {
  // 46.70：機體的塗裝貼圖保留原圖（不讓出擊時的「上傳後釋放」拿掉，見 ReleaseImages.isKeepCpu）
  if (keepTex) markKeepCpu(root);
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = true; m.receiveShadow = true;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats as THREE.MeshStandardMaterial[]) {
      if (!mat || !(mat as any).isMeshStandardMaterial) continue;
      if (HIDE.test(mat.name)) { m.visible = false; continue; }
      // 座艙玻璃：依材質名稱判斷，或確實是半透明的材質；很多模型把整架飛機的材質都標成「透明混合」，那種就改回不透明
      const glass = GLASS.test(mat.name) || (mat.transparent && mat.opacity < 0.9);
      if (mat.transparent && !glass) { mat.transparent = false; mat.depthWrite = true; mat.opacity = 1; }
      mat.userData.glass = glass;
      // 第 41.35 版：雙面的半透明材質（座艙玻璃）three.js 預設分兩次畫（先背面再正面），每次都把材質標成「要更新」，
      //   每幀重算著色器參數兩次並產生大量垃圾（使用者的效能錄製檔）。玻璃改成一次畫完
      if (mat.transparent) mat.forceSinglePass = true;
      if (glass) { mat.metalness = 0.85; mat.roughness = 0.08; mat.envMapIntensity = 1.6; if (aircraft) addAircraftNight(mat); }      // 46.75：座艙玻璃也反射夜間月光
      else {
        // 機體蒙皮：低反光的漆面，帶一點金屬感，讓天空的反射看得出曲面
        // 原始模型多半把金屬度設得很高（沒有金屬度貼圖時整架像鏡子），統一成戰機塗裝的質感
        if (!mat.metalnessMap) mat.metalness = 0.25; else mat.metalness = Math.min(mat.metalness, 0.35);
        if (!mat.roughnessMap) mat.roughness = 0.5;
        mat.envMapIntensity = 1.0;
        // 升級到 Three.js r170 之後，載入器開始支援 KHR_materials_specular／emissive_strength（r128 會忽略）。
        // F-22 的材質把反射強度設成 0.29，升級後天空的反光變少、整架偏暗偏褐：這兩個擴充一律還原成升級前的效果
        const pm = mat as any;
        if (pm.isMeshPhysicalMaterial) { pm.specularIntensity = 1; if (pm.specularColor) pm.specularColor.setRGB(1, 1, 1); pm.specularIntensityMap = null; pm.specularColorMap = null; }
        if (pm.emissiveIntensity !== undefined && pm.emissiveIntensity !== 1) pm.emissiveIntensity = 1;
        if (aircraft && !skinMats.has(mat as any)) {
          const pm = toSkin(mat);
          if (pm !== (mat as any)) { if (Array.isArray(m.material)) m.material[m.material.indexOf(mat)] = pm; else m.material = pm; }
        }
      }
      if (mat.map) mat.map.anisotropy = 4;
    }
  });
}

/**
 * 46.70（導演：選機畫面的 F-14 變成「你自己做的版本」、整架白色，重新載入就好）：
 *   原本用 cachedBuffer(url, 12000)：12 秒內沒讀完就中止下載、回傳 null。拆檔版的模型不內嵌（EMBED 是 null），
 *   於是這架飛機就沒有模型檔，改用程式做的備用外形（淺灰、沒有塗裝貼圖），而且這次開啟網頁期間不會再讀。
 *   瀏覽器快取是空的（第一次開、改版後）又網路慢時，13 個模型同時下載很容易超過 12 秒。
 *   現在不設逾時、一直等到讀完；失敗（網路錯誤）就隔一下重讀，拆檔版最多 6 次，有內嵌的版本讀不到就直接用內嵌的。
 */
// 46.90：拆檔版的模型檔名帶內容雜湊（build.mjs 產生對照表）；沒有對照表（單檔版、測試）時用原檔名
declare const __AZR_MODEL_FILES__: Record<string, string> | undefined;
const MODEL_FILES: Record<string, string> = typeof __AZR_MODEL_FILES__ !== 'undefined' ? __AZR_MODEL_FILES__ : {};
export const modelUrl = (k: string) => 'models/' + (MODEL_FILES[k] || k + '.glb');
export const MODEL_RETRY_MS = [1000, 2000, 4000, 8000, 15000];
async function loadModelBuffer(k: string, mustLoad: boolean): Promise<ArrayBuffer | null> {
  const tries = mustLoad ? MODEL_RETRY_MS.length + 1 : 1;
  for (let i = 0; i < tries; i++) {
    try { const b = await cachedBuffer(modelUrl(k)); if (b && b.byteLength) return b; } catch { /* 網路錯誤：重讀 */ }      // 第 42.13 版：本機有同一版就不重新下載
    if (i + 1 < tries) { console.warn(`模型 models/${k}.glb 讀取失敗，${MODEL_RETRY_MS[i] / 1000} 秒後重讀（第 ${i + 2} 次）`); await new Promise((r) => setTimeout(r, MODEL_RETRY_MS[i])); }
  }
  if (mustLoad) console.error('模型 models/' + k + '.glb 多次讀取失敗：這架飛機只能用備用外形');
  return null;
}
/** 預先載入全部模型。report(已完成, 總數) */
export async function preloadModels(report?: (done: number, total: number) => void) {
  const keys = Object.keys(EMBED);
  let done = 0;
  report?.(0, keys.length);
  await Promise.all(keys.map(async (k) => {
    let buf: ArrayBuffer | null = null;
    if (location.protocol !== 'file:') buf = await loadModelBuffer(k, !EMBED[k]);
    // 第 41.28 版：拆檔版不內嵌模型（EMBED 是 null），只從 models/ 讀
    if (!buf) { const e = EMBED[k]; if (!e) { console.warn('找不到模型檔 models/' + k + '.glb'); done++; if (report) report(done, keys.length); return; } buf = e.buffer.slice(e.byteOffset, e.byteOffset + e.byteLength) as ArrayBuffer; }
    try { const g = await parse(buf); prepare(g, !/^(aim9|ship|aagun|sam|target)$/.test(k)); applySkin(); templates[k] = g; loaded++; } catch (err) { console.warn('模型載入失敗', k, err); }
    done++; if (report) report(done, keys.length);
  }));
}

/** 第 44.07 版：特別塗裝的材質（和 gltfInstance 的上色相同：消光漆，反光較少） */
export function tintMaterial(mat: THREE.Material, tint: THREE.Color): THREE.Material {
  const sm = mat.clone() as THREE.MeshStandardMaterial; sm.color.multiply(tint); sm.metalness *= 0.4; sm.roughness = Math.max(sm.roughness, 0.6); sm.envMapIntensity = 0.3;
  const c = toSkin(sm, 0.3); applySkin(); return c;
}
/** 取得一份可以放進場景的模型副本（共用幾何與貼圖）。tint = 特別塗裝的顏色倍率（座艙玻璃不受影響） */
export function gltfInstance(key: string, tint?: THREE.Color): THREE.Group | null {
  const t = templates[key]; if (!t) return null;
  const g = t.clone(true);
  if (tint) {
    const cache = new Map<THREE.Material, THREE.Material>();
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const one = (mat: THREE.Material) => {
        if ((mat as any).userData.glass) return mat;
        let c = cache.get(mat);
        if (!c) { const sm = mat.clone() as THREE.MeshStandardMaterial; sm.color.multiply(tint); sm.metalness *= 0.4; sm.roughness = Math.max(sm.roughness, 0.6); sm.envMapIntensity = 0.3; c = toSkin(sm, 0.3); applySkin(); cache.set(mat, c); }      // 特別塗裝是消光漆，反光較少
        return c;
      };
      m.material = Array.isArray(m.material) ? m.material.map(one) : one(m.material);
    });
  }
  return g;
}

/**
 * 第 42 版：第二關才用到的大模型（Stingray、無人機）。不內嵌、不擋開場的載入畫面：
 * 主要模型載完之後在背景讀 models/<key>.glb；畫面每幀用 gltfInstance(key) 問，讀好了才換上。
 */
const EXTRA = ['stingray', 'uav', 'sf37'];      // 第 43.12 版：sf37 = RAVEN 1（第二關）
const extraState: Record<string, 'idle' | 'loading' | 'ok' | 'fail'> = {};
export function extraModelState(key: string) { return extraState[key] || 'idle'; }
export function loadExtraModels(): Promise<void> {
  return Promise.all(EXTRA.map(async (k) => {
    if (extraState[k] === 'ok' || extraState[k] === 'loading') return;
    extraState[k] = 'loading';
    try {
      const ab = await cachedBuffer(modelUrl(k));      // 第 42.13 版：本機有同一版就不重新下載（Stingray 10 MB）
      if (!ab) throw new Error('找不到 models/' + k + '.glb');
      const g = await parse(ab);
      prepare(g, k === 'uav', k !== 'stingray'); applySkin();      // 46.70：UAV、RAVEN 1 也是機體，貼圖保留原圖
      // 原始模型：Z 軸朝上已經由根節點轉好，但機頭朝 +Z、單位不是公尺、原點不在中心 → 包一層轉成遊戲的座標（機頭 -Z、公尺、中心在原點）
      g.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(g), c = box.getCenter(new THREE.Vector3());
      let sc = 1;
      if (k === 'uav') sc = 9 / Math.max(1e-3, box.max.x - box.min.x);
      else if (k === 'sf37') sc = 10.6 / Math.max(1e-3, box.max.x - box.min.x);      // 翼展 10.6 m
      else {
        // 部件的位置表（data/stingray.ts）是照「翼展 4224 單位」量的；模型檔的根節點縮放如果不同，照實際翼展換算
        const kk = (box.max.x - box.min.x) / 4224;
        sc = STINGRAY_MODEL.scale / kk; c.set(STINGRAY_MODEL.center[0] * kk, STINGRAY_MODEL.center[1] * kk, STINGRAY_MODEL.center[2] * kk);
      }
      console.info('[model]', k, 'bbox', box.min.toArray().map((v) => +v.toFixed(1)), box.max.toArray().map((v) => +v.toFixed(1)), 'scale', +sc.toFixed(5));
      g.position.sub(c);
      const rot = new THREE.Group(); rot.rotation.y = k === 'sf37' ? 0 : Math.PI; rot.scale.setScalar(sc); rot.add(g);      // sf37 的機頭本來就朝 -Z
      const tpl = new THREE.Group(); tpl.add(rot);
      templates[k] = tpl; extraState[k] = 'ok';
      onExtraModelLoaded?.(tpl);      // 第 44.06 版：出擊後才載好的模型：由 main 上傳貼圖並釋放原圖
    } catch (err) { extraState[k] = 'fail'; console.warn('模型載入失敗 models/' + k + '.glb', err); }
  })).then(() => undefined);
}
