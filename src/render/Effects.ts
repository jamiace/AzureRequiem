import { craterDy } from '../world/nukeCrater';
import { bldSmoke, bldWisp, FLIP_GREY, FLIP_GREY_GLSL, SHADE_MIN } from './bldSmoke';
/** 45.97 測試用：old = 用改之前的倒塌煙（只有 azrtest 會打開，做前後對照） */
export const SMOKE_AB = { old: false };
import { registerSeaLight } from './SeaLights';
import { CURV_GLSL, CURV_K } from '../core/three-setup';
import { COMMON } from '../data/common';
import * as THREE from 'three';
import { FX_BANDS, FX_STEP, fxBand2, regFx, segDist } from './fxOrder';
import { rand } from '../core/math';
import { AZR_FIX, FX_DT_LOG } from './azrFix';
import { stableKey, keyIndex, hystQ, pickOverwrite, fadeIn } from './particleOrder';
import { terrainHeight, surfaceBelow, TERRAIN } from '../world/terrain';
import flameUrl from '../../assets/fx/tls-flame-16x4.webp';
import wispUrl from '../../assets/fx/wispysmoke01_8x8.webp';
import exHdUrl from '../../assets/fx/explosion02hd_5x5.webp';
import ex00Url from '../../assets/fx/explosion00_5x5.webp';
import ex01Url from '../../assets/fx/explosion01_5x5.webp';
import fb01Url from '../../assets/fx/fireball01_8x8.webp';

/**
 * 煙／火的點精靈貼圖（第 41.12 版）：啟動時用碎形雜訊畫出 2×2 = 四種不同形狀的煙團，
 * 每顆粒子隨機取一種、隨機旋轉，煙就不會是一顆顆一樣的圓球。
 */
let puffTex: THREE.Texture | null = null;
function puffTexture(): THREE.Texture {
  if (puffTex) return puffTex;
  const N = 256, cv = document.createElement('canvas'); cv.width = cv.height = N * 2;
  const cx = cv.getContext('2d')!, img = cx.createImageData(N * 2, N * 2);
  // 可重複的值雜訊
  const hash = (x: number, y: number, s: number) => { const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return h - Math.floor(h); };
  const noise = (x: number, y: number, s: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell % 2) * N, oy = Math.floor(cell / 2) * N, seed = cell * 13.7;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = (x + 0.5) / N * 2 - 1, v = (y + 0.5) / N * 2 - 1;
      let f = 0, amp = 0.5, fr = 3;
      for (let o = 0; o < 5; o++) { f += amp * noise(u * fr + 10, v * fr + 10, seed + o); amp *= 0.5; fr *= 2.05; }
      // 邊緣不規則：用雜訊扭曲半徑，中間濃、外圍有一團團的突起
      const r = Math.hypot(u, v) * (1.05 + (f - 0.5) * 0.9);
      let al = Math.max(0, 1 - r); al = al * al * (3 - 2 * al);
      al *= 0.55 + 0.75 * f;
      const k = ((oy + y) * N * 2 + ox + x) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = Math.round(255 * Math.min(1, 0.6 + f * 0.6));      // 亮度：細部的明暗
      img.data[k + 3] = Math.round(255 * Math.min(1, al));
    }
  }
  cx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  return (puffTex = t);
}

/**
 * 爆炸的逐格動畫（第 41.24 版）：Unity Labs 用 Houdini 模擬、以 CC0 釋出的爆炸與火球 flipbook
 * （https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks），見 assets/fx/CREDITS.md。
 *   explosion02hd：5×5 = 25 格，2048²（主爆炸）；explosion00／01：5×5，1024²（周圍的小爆炸）；fireball01：8×8 = 64 格，黑底（加亮混合的火球核心）
 */
const FLIP_TEX: Record<string, THREE.Texture> = {};
function flipTexture(url: string): THREE.Texture {
  if (FLIP_TEX[url]) return FLIP_TEX[url];
  const t = new THREE.TextureLoader().load(url);
  t.colorSpace = THREE.NoColorSpace; t.flipY = false; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4;
  return (FLIP_TEX[url] = t);
}

/** 煙的受光（世界座標的太陽方向與顏色、天空的環境光）：天氣改變時由主程式設定 */
export const SMOKE_LIGHT = { sunW: new THREE.Vector3(0.3, 0.8, -0.5).normalize(), sun: new THREE.Color(1, 0.97, 0.9), amb: new THREE.Color(0.55, 0.6, 0.68) };

/** 單一繪製呼叫的粒子池（CPU 更新、點精靈繪製） */
/** 第 41.86 版：粒子在鏡頭前多近開始淡掉（x 以內不畫、y 以外完整）；依鏡頭模式由主程式每幀設定 */
export const NEAR_FADE = { value: new THREE.Vector2(2, 6) };

/**
 * 第 43.39 版（使用者指定：ANZU 完全隱形時，身上的煙霧與爆炸都不能看到）：粒子的來源標記。
 *   cur = 接下來 emit 的粒子要標成哪一種（0 一般、1 ANZU 機身）；alpha[標記] = 這種粒子的透明度倍率（ANZU = 1 − 迷彩程度）。
 *   倍率是 0（完全隱形）時，已經冒出來的這種粒子直接清掉（現身後重新冒，不會把隱形前的煙帶回來）
 */
export const FX_TAG = { cur: 0, alpha: new Float32Array([1, 1]) };

/**
 * 46.87 診斷（煙塵閃爍，主因未找到）：候選原因的開關，只給 ?azrtest=flick 的量測逐一切換用。預設全關 = 目前的畫法。
 *   fixDt ：粒子更新改用固定 1/60 秒（看幀時間不均是不是主因）
 *   noCap ：點精靈大小不夾上限（看近距離大小被夾住、跳變是不是主因）
 *   oneBand：粒子不依距離切層（看 400／900 m 等分層邊界整批換層是不是主因）
 *   subPx ：小於 1.5 像素的粒子依面積降透明度（看遠處次像素粒子閃爍是不是主因）
 *   idCol ：每顆粒子依產生序號上色（看是個別粒子跳動，還是整批換層）
 */
/** 46.87：鏡頭的焦距（像素）：粒子的球面深度要把畫面上的大小換回世界尺寸 */
export const FX_FOCAL = { value: 600 };
export const FX_FLK = (() => { const g: any = typeof globalThis !== 'undefined' ? globalThis : {}; return (g.__azrFlk ||= { fixDt: false, noCap: false, oneBand: false, subPx: false, idCol: false, noSort: false, noBirth: false, noUpd: false, noOcc: false, frz: '', noDepth: false }) as { fixDt: boolean; noCap: boolean; oneBand: boolean; subPx: boolean; idCol: boolean; noSort: boolean; noBirth: boolean; noUpd: boolean; noOcc: boolean; frz: string; noDepth: boolean }; })();

export class ParticlePool {
  private tag: Uint8Array;
  /** 46.82：產生序號（排序同分時的穩定次序；粒子死亡被搬動時跟著搬） */
  private serial: Uint32Array; private qb: Int16Array; private serialN = 0; private owCur = 0; private dirty = false; private fkeys: Float64Array;
  points: THREE.Points;
  n = 0;
  private pos: Float32Array; private col: Float32Array; private size: Float32Array; private rot: Float32Array; private spin: Float32Array;
  private vel: Float32Array; private life: Float32Array; private maxLife: Float32Array; private c0: Float32Array;
  private s0: Float32Array; private s1: Float32Array; private a0: Float32Array; private drag: Float32Array; private rise: Float32Array;
  private geo = new THREE.BufferGeometry();
  uniforms = { uScale: { value: 600 }, uMin: { value: 1 }, uMax: { value: 320 }, uNearFade: NEAR_FADE, uFlk: { value: new THREE.Vector2(0, 0) }, tPuff: { value: null as THREE.Texture | null },
    uSunV: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0.6, 0.6, 0.6) },
    uFocal: FX_FOCAL, uPz: { value: new THREE.Vector2(-1, -1) } };
  /** 火：顏色隨時間由白熱 → 橘 → 暗紅（冷卻） */
  cools = false;
  private anchors = new Map<number, { source: THREE.Vector3; previous: THREE.Vector3 }>();

  /** 逐格動畫的火球（第 41.18 版）：貼圖換成 8×8 的火球動畫，依生命週期播放 */
  flip = false;
  /** 逐格動畫：每邊幾格、總格數 */
  private grid = 1; private frames = 1;
  /** 第 41.24 版：火焰的逐格動畫是直立、瘦長的格子（不能轉向） */
  private upright = false;
  /** 循環播放的逐格動畫（火焰、煙）：每秒幾格（0 = 依生命週期播一次）；從隨機的一格開始，頭尾淡入淡出 */
  loopFps = 0;
  constructor(public cap: number, private additive: boolean, flip: { url: string; grid: number; frames: number; gridY?: number; aspect?: number; loop?: number } | null = null) {
    this.flip = !!flip;
    if (flip) { this.grid = flip.grid; this.frames = flip.frames; this.upright = !!flip.aspect; this.loopFps = flip.loop || 0; }
    this.pos = new Float32Array(cap * 3); this.col = new Float32Array(cap * 4); this.size = new Float32Array(cap); this.c0 = new Float32Array(cap * 3);
    this.rot = new Float32Array(cap * 2); this.spin = new Float32Array(cap);
    this.vel = new Float32Array(cap * 3); this.life = new Float32Array(cap); this.maxLife = new Float32Array(cap);
    this.s0 = new Float32Array(cap); this.s1 = new Float32Array(cap); this.a0 = new Float32Array(cap); this.drag = new Float32Array(cap); this.rise = new Float32Array(cap);
    this.tag = new Uint8Array(cap);
    this.serial = new Uint32Array(cap); this.qb = new Int16Array(cap).fill(-1); this.fkeys = new Float64Array(cap);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aRot', new THREE.BufferAttribute(this.rot, 2).setUsage(THREE.DynamicDrawUsage));      // x：旋轉角；y：貼圖的種類（0～3）
    // 第 42.12 版（使用者回報：Stingray 的黑煙和飛彈的白煙前後關係錯）：一般混色（非加亮）的粒子池每幀由遠到近排序後再畫。
    //   原本照粒子在緩衝區裡的順序畫（大致是產生的先後），後冒出來的煙一律蓋在前面，不管誰離鏡頭近
    //   加亮的粒子池（火）互相之間不需要排序，但也要排：排好之後才能依距離切成遠／中／近三段（見 fxOrder.ts）
    if (cap > 32768) throw new Error('ParticlePool 容量超過排序鍵的上限 32768');
    this.order = new Uint32Array(cap); this.keys = new Uint32Array(cap); this.geo.setIndex(new THREE.BufferAttribute(this.order, 1).setUsage(THREE.DynamicDrawUsage));
    this.uniforms.tPuff.value = flip ? flipTexture(flip.url) : puffTexture();
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      defines: flip ? { FLIP: '', 'FLIP_NEXT(c)': flip.loop ? `mod((c) + 1.0, ${flip.frames.toFixed(1)})` : `min((c) + 1.0, ${(flip.frames - 1).toFixed(1)})`, GRID: flip.grid.toFixed(1), GRIDY: (flip.gridY || flip.grid).toFixed(1), ...(flip.aspect ? { ASPECT: flip.aspect.toFixed(3) } : {}), ...(additive ? { FLIP_ADD: '' } : {}) } : additive ? { ADDITIVE: '' } : { SPHERE_DEPTH: '' },      // 46.87：一般混色的煙、粉塵、水花寫球面深度
      vertexShader: `attribute vec4 aColor; attribute float aSize; attribute vec2 aRot; uniform float uScale; uniform float uMin; uniform float uMax; uniform vec2 uNearFade; uniform vec2 uFlk; uniform float uFocal;
        varying vec4 vColor; varying vec2 vRot; varying float vCell; varying float vVZ; varying float vRW;
        ${CURV_GLSL}
        void main(){ vColor = aColor; vRot = vec2(cos(aRot.x), sin(aRot.x)); vCell = aRot.y; vec4 mv = curveMV(modelViewMatrix * vec4(position, 1.0));
          float want = aSize * uScale / max(-mv.z, 1.0);
          float capPx = uFlk.y > 0.5 ? 8192.0 : uMax;      // 46.87 診斷 noCap
          gl_PointSize = clamp(want, uMin, capPx);
          // 貼近鏡頭的煙霧／水花：畫面上的大小有上限，超過上限的部分改成變淡（不然鏡頭前會疊出一塊塊不透明的方塊）
          if (want > capPx) vColor.a *= max(0.2, capPx / want);
          if (uFlk.x > 0.5 && want < 1.5) vColor.a *= (want * want) / 2.25;      // 46.87 診斷 subPx：次像素粒子依面積變淡
          // 第 41.86 版：貼近鏡頭的煙、火淡掉。機鼻鏡頭（鏡頭在機頭前 6 m）：12～30 m 內淡掉——發射飛彈時尾煙與尾焰從鏡頭正前方掠過，
          //   整個畫面被一團白煙蓋住，看起來像飛彈一射出就爆炸；追擊鏡頭（離自機只有 15～22 m）只淡掉 2～6 m 內的，自己的後燃器與冒煙照常看得到
          vColor.a *= smoothstep(uNearFade.x, uNearFade.y, -mv.z);
          vVZ = mv.z; vRW = 0.5 * gl_PointSize * max(-mv.z, 1.0) / uFocal;      // 46.87：畫出來的這顆在世界裡的半徑（球面深度用）
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D tPuff; uniform vec3 uSunV; uniform vec3 uSunCol; uniform vec3 uAmb; uniform vec2 uPz;
        varying vec4 vColor; varying vec2 vRot; varying float vCell; varying float vVZ; varying float vRW;
        void main(){
          #ifdef SPHERE_DEPTH
            // 46.87（導演回報：建築倒塌的煙塵一直閃，核爆的地面煙塵不會）：點精靈整顆只有中心一個深度，
            //   上百公尺的粉塵團在地面、建築旁移動時，中心深度一越過前後關係，整片上千像素就一次出現或消失（量測：凍住移動閃爍降九成）。
            //   改成每個像素寫球面的深度（中心最靠前、邊緣到中心深度）：和地面、建築的交界跟著移動連續滑過，不再整片跳
            vec2 sp = gl_PointCoord * 2.0 - 1.0;
            float zf = min(vVZ + vRW * sqrt(max(0.0, 1.0 - dot(sp, sp))), -0.05);
            gl_FragDepth = 0.5 + 0.5 * (uPz.x * zf + uPz.y) / -zf;
          #endif
          vec2 q = gl_PointCoord - 0.5;
          q = vec2(q.x * vRot.x - q.y * vRot.y, q.x * vRot.y + q.y * vRot.x);      // 每顆粒子各自旋轉
          if (abs(q.x) > 0.5 || abs(q.y) > 0.5) discard;
          #ifdef FLIP
            // 逐格動畫：vCell = 目前的格數；貼圖由上往下、由左往右排（flipY = false）
            vec2 lu = q + 0.5;
            #ifdef ASPECT
              lu.x = 0.5 + (lu.x - 0.5) / ASPECT; if (lu.x < 0.0 || lu.x > 1.0) discard;      // 瘦長的格子：點精靈是正方形，左右兩邊不取樣
            #endif
            lu = clamp(lu, 0.008, 0.992);                                                      // 不取到格子邊緣（縮小的貼圖層會混到隔壁那一格，邊上出現一條線）
            // 第 41.26 版：相鄰兩格之間補間。原本一格一格跳（25 格播 2 秒多，每秒只有十格左右），火球是一頓一頓地變化
            float c0 = floor(vCell), c1 = FLIP_NEXT(c0), cf = vCell - c0;
            vec4 tx = mix(texture2D(tPuff, vec2((mod(c0, GRID) + lu.x) / GRID, (floor(c0 / GRID) + lu.y) / GRIDY)),
                          texture2D(tPuff, vec2((mod(c1, GRID) + lu.x) / GRID, (floor(c1 / GRID) + lu.y) / GRIDY)), cf);
            tx.rgb *= 1.0 + 0.9 * smoothstep(0.5, 0.95, max(tx.r, tx.g) - tx.b * 0.35);        // 火焰的部分（亮、偏黃紅）再提亮：在高動態範圍的管線裡是發光的
            vec3 vc = vColor.rgb;
            // 第 43.35 版：藍白色的爆炸（顏色的藍色分量 > 1.5 當作旗標）：用亮度重新上色，亮處白、暗處藍
            if (vColor.b > 1.5) { float l = max(tx.r, max(tx.g, tx.b)); tx.rgb = mix(vec3(0.38, 0.62, 1.0), vec3(1.0), smoothstep(0.45, 1.0, l)) * l * 1.6; vc = vec3(1.0); }
            #ifdef FLIP_ADD
              float a = max(tx.r, max(tx.g, tx.b)) * vColor.a; if (a < 0.004) discard;
              gl_FragColor = vec4(tx.rgb * vc * vColor.a * 1.25, a);
            #else
              // 46.77：建築的爆炸（粒子顏色 r > 2.5 當作旗標）：煙段改成灰（bldSmoke.ts 的 FLIP_GREY），火光段保持；之後的提亮對灰色不再需要
              ${FLIP_GREY_GLSL}
              // 爆炸動畫裡的煙是燃油大火那種又黑又實的煙：提亮成深灰、稍微透一點，空中的爆炸才不會是一團黑炭
              float sm = vColor.r > 2.5 ? 0.0 : (1.0 - smoothstep(0.06, 0.32, max(tx.r, max(tx.g, tx.b)))) * tx.a;
              tx.rgb += sm * vec3(0.17, 0.16, 0.15);
              float a = tx.a * vColor.a * (1.0 - 0.3 * sm); if (a < 0.004) discard;
              gl_FragColor = vec4(tx.rgb * vc, a);
            #endif
          #else
          // 47.05（導演回報：101 倒塌的粉塵閃動很嚴重）：貼圖種類 vCell 是整數，但點精靈在顯示卡上被展開成方塊後內插，會變成 1.9999999 之類的值；
          //   原本直接 mod／floor，2 → 1.9999999 時取到圖集右緣外（被夾成邊上那一排）、整顆換樣子。粒子在畫面上移動不到一個像素，內插的誤差就在 2 與 1.9999999 之間跳
          //   → 一整顆粉塵一幀出現、一幀消失。先四捨五入成整數再查圖集（101 粉塵、同一份粒子快照實測：一幀跳動像素 0.43% → 0.049%，和粒子完全不動時相同；貼圖、外觀不變）
          float cid = floor(vCell + 0.5);
          vec2 cell = vec2(mod(cid, 2.0), floor(cid / 2.0)) * 0.5;
          vec4 tx = texture2D(tPuff, cell + (q + 0.5) * 0.5);
          float a = tx.a * vColor.a; if (a < 0.004) discard;
          #ifdef ADDITIVE
            // 火：中心較熱（亮），邊緣暗紅
            float core = smoothstep(0.15, 0.85, tx.a);
            gl_FragColor = vec4(vColor.rgb * mix(vec3(0.75, 0.32, 0.12), vec3(1.0), core) * (0.6 + 0.6 * tx.r), a);
          #else
            // 煙：把煙團當成一顆有起伏的球，向陽面亮、背光面暗（加上雜訊的明暗），看起來有體積
            vec2 p2 = vec2(gl_PointCoord.x - 0.5, 0.5 - gl_PointCoord.y) * 2.0;
            vec3 nrm = normalize(vec3(p2 * 0.9, sqrt(max(0.05, 1.0 - dot(p2, p2) * 0.8))));
            float lit = clamp(dot(nrm, uSunV) * 0.6 + 0.45, 0.0, 1.0);
            // 第 41.18 版：天氣、時段的光照最多只影響三成五（黃昏時白煙、浪花不會整片變成土黃色），其餘是中性的白光明暗
            vec3 light = mix(vec3(0.97) * (0.78 + 0.27 * lit), uAmb + uSunCol * lit, 0.35);
            gl_FragColor = vec4(vColor.rgb * max(light * (0.72 + 0.4 * tx.r), vec3(${SHADE_MIN.toFixed(2)})), a);      // 46.77：背光面最暗 × ${SHADE_MIN}（建築的灰煙背光面不會壓成炭灰）
          #endif
          #endif
        }`,
    });
    if (!additive) mat.userData.maskAlpha = true;      // 第 42.18 版：迷彩遮罩的「特效標記」對一般混合的煙用不透明度判斷（煙是暗的，不能用亮度）
    mat.userData.fxDepth = true;      // 第 42.12 版（審查）：體積雲模式依雲的距離圖逐顆判斷在雲前或雲後（原本用高度範圍估算，平視時雲前面的煙也被後面的雲蓋淡）
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    // 中、近兩段：另外兩個幾何共用同一組頂點資料與排序好的索引，只有繪製範圍不同
    for (let b = 0; b < FX_BANDS - 1; b++) {      // 第 44.16 版：10 層（見 fxOrder.ts 的 FX_EDGES）
      const g = new THREE.BufferGeometry();
      for (const nm of Object.keys(this.geo.attributes)) g.setAttribute(nm, this.geo.attributes[nm]);
      g.setIndex(this.geo.getIndex()); g.setDrawRange(0, 0);
      const pt = new THREE.Points(g, mat); pt.frustumCulled = false; this.bands.push(pt);
    }
    this.setOrder(additive ? 6 : 5);
    // 每次畫之前把太陽方向換到鏡頭座標
    const sortHook = (r: THREE.WebGLRenderer, _s: THREE.Scene, cam: THREE.Camera) => { this.sortFor(r, cam); };
    for (const pt of this.bands) pt.onBeforeRender = sortHook as any;
    this.points.onBeforeRender = (r, _s, cam) => {
      this.uniforms.uFlk.value.set(FX_FLK.subPx ? 1 : 0, FX_FLK.noCap ? 1 : 0);
      { const m = this.points.material as THREE.Material, want = !FX_FLK.noDepth; if (m.depthTest !== want) m.depthTest = want; for (const b of this.bands) { const mb = b.material as THREE.Material; if (mb.depthTest !== want) mb.depthTest = want; } }      // 46.87 診斷 noDepth
      this.sortFor(r, cam);
      this.uniforms.uSunV.value.copy(SMOKE_LIGHT.sunW).transformDirection(cam.matrixWorldInverse);
      { const pe = (cam as THREE.PerspectiveCamera).projectionMatrix.elements; this.uniforms.uPz.value.set(pe[10], pe[14]); }
      this.uniforms.uSunCol.value.copy(SMOKE_LIGHT.sun); this.uniforms.uAmb.value.copy(SMOKE_LIGHT.amb);
    };
  }

  private order: Uint32Array | null = null; private keys: Uint32Array | null = null;
  private bandCnt = new Uint32Array(FX_BANDS); private bandStart = new Uint32Array(FX_BANDS); private bandAt = new Uint32Array(FX_BANDS);
  private sortFrame = -1; private sortCam = -1; private sortN = -1; private upN = 0;
  /** 中、近兩段的點精靈（遠段就是 points） */
  bands: THREE.Points[] = [];
  /** 三段都要加進場景 */
  get objects(): THREE.Object3D[] { return [this.points, ...this.bands]; }
  /** 第 42.18 版：所有粒子池的繪製物件（給 Stingray 迷彩遮罩判斷前後） */
  /** 種類的繪製順序（遠段 = base，中段 +10，近段 +20） */
  setOrder(base: number) { this.points.renderOrder = base; this.bands.forEach((b, i) => { b.renderOrder = base + (i + 1) * FX_STEP; }); }
  /** 由遠到近排序（鍵 = 反轉的距離（對數，15 位元以上）＋粒子編號（15 位元）；容量必須 ≤ 32,768） */
  private sortFor(r: THREE.WebGLRenderer, cam: THREE.Camera) {
    const n = this.n, f = r.info.render.frame;
    if (f === this.sortFrame && cam.id === this.sortCam && n === this.sortN) return;      // 同一次 render() 的三段只排一次（frame 是 render() 的呼叫次數）
    if (n !== this.upN || this.dirty) { this.dirty = false; for (const nm of ['position', 'aColor', 'aSize', 'aRot']) upRange(this.geo.getAttribute(nm) as THREE.BufferAttribute, n); this.upN = n; }      // update() 之後又有新粒子

    this.sortFrame = f; this.sortCam = cam.id; this.sortN = n;
    const e = cam.matrixWorld.elements, cx = e[12], cy = e[13], cz = e[14];
    const P = this.pos, keys = this.keys!, order = this.order!;
    const view = cam.matrixWorldInverse.elements;
    const material = this.points.material as THREE.ShaderMaterial;
    const curvature = material.defines?.EARTH_CURVE !== undefined ? CURV_K : 0;
    // 第 44.16 版：10 層。鍵 = 層號（4 位元）＋反轉的距離（對數，13 位元）＋粒子編號（15 位元）
    const cnt = this.bandCnt; cnt.fill(0);
    const stable = AZR_FIX.sort && !this.additive, fk = this.fkeys;
    for (let i = 0; i < n; i++) {
      const x = P[i * 3] - cx, y = P[i * 3 + 1] - cy, z = P[i * 3 + 2] - cz;
      const horizontal = x * x + z * z;
      const band = FX_FLK.oneBand ? 0 : fxBand2(horizontal + y * y);
      cnt[band]++;
      if (this.additive) {
        keys[i] = band;
      } else if (stable) {
        // 46.82：用直線距離（和層號同一個量；轉鏡頭時不變）＋產生序號，同分不再依會變動的粒子編號亂跳
        // 距離的量化格加遲滯：離目前的格超過 ±2 格（約 ±0.35%）才換格，鏡頭晃動、粒子飄動時不在格子邊上來回換順序
        const qc = Math.min(8191, Math.log2(1 + Math.sqrt(horizontal + y * y)) * 400), qb = this.qb;
        qb[i] = hystQ(qb[i], qc);
        fk[i] = stableKey(band, qb[i], this.serial[i], i);
      } else {
        const depth = -(view[2] * x + view[6] * (y - horizontal * curvature) + view[10] * z);
        const quantized = Math.min(8191, (Math.log2(1 + Math.max(0, depth)) * 400) | 0);
        keys[i] = ((band << 28) | ((8191 - quantized) << 15) | i) >>> 0;
      }
    }
    const start = this.bandStart; start[0] = 0;
    for (let k = 1; k < FX_BANDS; k++) start[k] = start[k - 1] + cnt[k - 1];
    if (this.additive) {
      const at = this.bandAt; at.set(start);
      for (let i = 0; i < n; i++) order[at[keys[i]]++] = i;
    } else if (stable && FX_FLK.noSort) {
      // 46.87 診斷 noSort：不依距離排，改成固定照產生序號（每幀順序不變；前後關係會錯，只用來判斷閃爍是不是排序造成的）
      for (let i = 0; i < n; i++) fk[i] = this.serial[i] * 32768 + i;
      const sorted = fk.subarray(0, n); sorted.sort();
      for (let i = 0; i < n; i++) order[i] = sorted[i] % 32768;
      cnt.fill(0); cnt[0] = n;
    } else if (stable) {
      const sorted = fk.subarray(0, n);
      sorted.sort();
      for (let i = 0; i < n; i++) order[i] = keyIndex(sorted[i]);
    } else {
      const sorted = keys.subarray(0, n);
      sorted.sort();
      for (let i = 0; i < n; i++) order[i] = sorted[i] & 0x7fff;
    }
    upRange(this.geo.getIndex() as THREE.BufferAttribute, n);
    this.geo.setDrawRange(0, cnt[0]);
    for (let k = 1; k < FX_BANDS; k++) this.bands[k - 1].geometry.setDrawRange(start[k], cnt[k]);
  }

  emit(p: THREE.Vector3, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, r: number, g: number, b: number, a: number, drag = 1.5, rise = 0, anchor?: THREE.Vector3) {
    if (FX_FLK.noBirth) return;      // 46.87 診斷 noBirth：不產生新粒子
    let i = this.n;
    if (i >= this.cap) {
      // 46.82：池滿時覆蓋快淡出的那一顆（原本隨機：正濃的煙突然消失／換成新的一顆 → 閃）
      if (AZR_FIX.pool) { i = pickOverwrite(this.life, this.maxLife, this.cap, this.owCur); this.owCur = (this.owCur + 32) % this.cap; }
      else i = Math.floor(Math.random() * this.cap);
      if (AZR_FIX.upd) this.dirty = true;      // 46.82：update() 之後才覆蓋的那一格（n 沒變）原本這一幀不會上傳，畫的是舊資料
    } else this.n++;
    this.serial[i] = this.serialN++ >>> 0; this.qb[i] = -1;
    if (anchor) this.anchors.set(i, { source: anchor, previous: anchor.clone() });
    else this.anchors.delete(i);
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = life; this.maxLife[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = a;
    this.col[i * 4] = r; this.col[i * 4 + 1] = g; this.col[i * 4 + 2] = b;
    // 46.82：還沒經過 update() 就被畫出來的新粒子（update 之後才產生的）原本是滿透明度 → 下一幀 update 才降到 25%：一幀亮一下。改成出生時的值（煙、逐格動畫 = 0；火 = 滿）
    this.col[i * 4 + 3] = AZR_FIX.upd && !this.cools ? 0 : a;
    this.c0[i * 3] = r; this.c0[i * 3 + 1] = g; this.c0[i * 3 + 2] = b;
    this.size[i] = s0; this.drag[i] = drag; this.rise[i] = rise; this.tag[i] = FX_TAG.cur;
    this.rot[i * 2] = Math.random() * Math.PI * 2; this.rot[i * 2 + 1] = Math.floor(Math.random() * 4);
    this.spin[i] = (Math.random() - 0.5) * (this.additive ? 2.4 : 0.5);
    if (this.flip) { this.rot[i * 2] = this.upright ? 0 : (Math.random() - 0.5) * 0.6; this.spin[i] = this.loopFps ? Math.random() * this.frames : 0; this.rot[i * 2 + 1] = 0; }      // 逐格動畫：煙要往上冒，不能整張轉向
  }

  /** 延後出現：和 emit 相同，但過了 delay 秒才開始（爆炸的第二波火球、之後才冒出來的煙） */
  emitD(delay: number, p: THREE.Vector3, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, r: number, g: number, b: number, a: number, drag = 1.5, rise = 0) {
    const full = this.n >= this.cap;
    this.emit(p, vx, vy, vz, life, s0, s1, r, g, b, a, drag, rise);
    if (!full) { const i = this.n - 1; this.life[i] = life + delay; this.col[i * 4 + 3] = 0; }
  }

  update(dt: number) {
    if (FX_FLK.fixDt && dt > 0) dt = 1 / 60;      // 46.87 診斷
    if (FX_FLK.noUpd) dt = 0;      // 46.87 診斷 noUpd：粒子整個停住（位置、大小、透明度都不變），世界其他部分照常跑
    const ta = FX_TAG.alpha, hideAny = ta[1] < 1;
    if (ta[1] <= 0) for (let i = 0; i < this.n; i++) if (this.tag[i] === 1) this.life[i] = 0;      // ANZU 完全隱形：它的煙、火、爆炸全部清掉
    for (let i = 0; i < this.n; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        const l = --this.n;
        const anchor = this.anchors.get(l);
        this.anchors.delete(l); this.anchors.delete(i);
        if (i !== l) {
          if (anchor) this.anchors.set(i, anchor);
          for (let k = 0; k < 3; k++) { this.pos[i * 3 + k] = this.pos[l * 3 + k]; this.vel[i * 3 + k] = this.vel[l * 3 + k]; this.c0[i * 3 + k] = this.c0[l * 3 + k]; }
          for (let k = 0; k < 4; k++) this.col[i * 4 + k] = this.col[l * 4 + k];
          this.rot[i * 2] = this.rot[l * 2]; this.rot[i * 2 + 1] = this.rot[l * 2 + 1]; this.spin[i] = this.spin[l];
          this.life[i] = this.life[l]; this.maxLife[i] = this.maxLife[l]; this.s0[i] = this.s0[l]; this.s1[i] = this.s1[l];
          this.a0[i] = this.a0[l]; this.drag[i] = this.drag[l]; this.rise[i] = this.rise[l]; this.size[i] = this.size[l]; this.tag[i] = this.tag[l]; this.serial[i] = this.serial[l]; this.qb[i] = this.qb[l];
        }
        i--; continue;
      }
      if (this.life[i] > this.maxLife[i]) { this.col[i * 4 + 3] = 0; continue; }      // 延後出現的粒子：時間還沒到
      const anchor = this.anchors.size ? this.anchors.get(i) : undefined;
      if (anchor) {
        const { source, previous } = anchor;
        this.pos[i * 3] += source.x - previous.x;
        this.pos[i * 3 + 1] += source.y - previous.y;
        this.pos[i * 3 + 2] += source.z - previous.z;
        previous.copy(source);
      }
      const t = 1 - this.life[i] / this.maxLife[i];
      const k = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= k; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k + this.rise[i] * dt; this.vel[i * 3 + 2] *= k;
      if (!FX_FLK.frz.includes('m')) { this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt; }      // 46.87 診斷 frz m：不移動
      // 擴散：一開始長得快、之後變慢（像真的煙），不是等速變大
      const tg = 1 - (1 - t) * (1 - t);
      if (!FX_FLK.frz.includes('g')) this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * tg;      // 46.87 診斷 frz g：不變大
      if (!this.flip && !FX_FLK.frz.includes('r')) this.rot[i * 2] += this.spin[i] * dt;      // 46.87 診斷 frz r：不旋轉
      if (this.flip && this.loopFps) {
        this.rot[i * 2 + 1] = (this.spin[i] + (this.maxLife[i] - this.life[i]) * this.loopFps) % this.frames;
        this.col[i * 4 + 3] = this.a0[i] * Math.min(1, t * 8) * Math.min(1, (1 - t) * 2.5); continue;
      }
      if (this.flip) { this.rot[i * 2 + 1] = Math.min(this.frames - 1, t * this.frames); this.col[i * 4 + 3] = this.a0[i] * (AZR_FIX.upd ? fadeIn(t * 30) : Math.min(1, t * 30 + 0.4)) * Math.min(1, (1 - t) / 0.45); continue; }      // 後半段逐漸淡出，不會整團煙突然消失
      if (this.cools) {
        // 火的冷卻：白熱 → 橘 → 暗紅，亮度也一起下降
        const c = Math.min(1, t * 1.4), cr = 1 - c * 0.35, cg = 1 - c * 0.75, cb = 1 - c * 0.92;
        this.col[i * 4] = this.c0[i * 3] * cr; this.col[i * 4 + 1] = this.c0[i * 3 + 1] * cg; this.col[i * 4 + 2] = this.c0[i * 3 + 2] * cb;
        this.col[i * 4 + 3] = this.a0[i] * (1 - t) * (1 - t);
      } else if (FX_FLK.frz.includes('a')) { /* 46.87 診斷 frz a：透明度不變 */ } else this.col[i * 4 + 3] = this.a0[i] * (1 - t) * (1 - t * 0.3) * (AZR_FIX.upd ? fadeIn(t * 12) : Math.min(1, t * 12 + 0.25));      // 煙：剛冒出來時淡入一下，不會一出現就是一顆實心的球
    }
    if (hideAny) for (let i = 0; i < this.n; i++) if (this.tag[i] === 1) this.col[i * 4 + 3] *= ta[1];      // 迷彩漸漸開啟：ANZU 的粒子跟著變淡
    if (FX_FLK.idCol) for (let i = 0; i < this.n; i++) { let h = Math.imul(this.serial[i] ^ 0x9e3779b9, 0x85ebca6b); h ^= h >>> 13; this.col[i * 4] = ((h & 255) / 255) * 1.5; this.col[i * 4 + 1] = (((h >>> 8) & 255) / 255) * 1.5; this.col[i * 4 + 2] = Math.min(1.4, (((h >>> 16) & 255) / 255) * 1.5); }      // 46.87 診斷：依產生序號上色（藍色上限 1.4，避開逐格動畫 b > 1.5 的藍白爆炸旗標）
    this.geo.setDrawRange(0, this.n); for (const b of this.bands) b.geometry.setDrawRange(0, 0);      // 排序前的預設（排序時再切成三段）
    this.upN = this.n;
    // 第 41.28 版：只上傳用到的那一段（原本每幀把整個容量的緩衝區全部重傳，幾千個粒子 × 四種資料，大部分是空的）
    for (const nm of ['position', 'aColor', 'aSize', 'aRot']) upRange(this.geo.getAttribute(nm) as THREE.BufferAttribute, this.n);
  }
  clear() { this.anchors.clear(); this.n = 0; this.geo.setDrawRange(0, 0); for (const b of this.bands) b.geometry.setDrawRange(0, 0); }
}

/**
 * 翼尖渦流的凝結尾跡：只有在高速、大過載時才出現的細白線（翼尖渦流中心的低壓讓水氣凝結）。
 * 面向攝影機的三角帶：從翼尖極細地拉出、稍微變寬、很快淡掉；邊緣是柔的，沿途濃淡不均（氣流擾動），
 * 所以看起來是一縷水氣，不是一條實心的彩帶。
 */
class Ribbon {
  static MAX = 180; static LIFE = 1.7;      // 45.28（導演：高 G 的翼尖渦流拉長、誇張一些）：0.62 → 1.7 秒、最多 180 點（約 400 m）【提案】
  pts: { x: number; y: number; z: number; a: number; age: number; n: number }[] = [];
  mesh: THREE.Mesh; idle = 0; cut = true;
  private pos = new Float32Array(Ribbon.MAX * 6); private alpha = new Float32Array(Ribbon.MAX * 2);
  constructor(mat: THREE.Material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const side = new Float32Array(Ribbon.MAX * 2);
    for (let i = 0; i < Ribbon.MAX; i++) { side[i * 2] = 1; side[i * 2 + 1] = -1; }
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    const idx: number[] = [];
    for (let i = 0; i < Ribbon.MAX - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx); g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 4;
  }
  add(p: THREE.Vector3, a: number) {
    const h = this.pts[0];
    if (a <= 0.03) { if (!this.cut && h) { this.pts.unshift({ x: p.x, y: p.y, z: p.z, a: 0, age: 0, n: 1 }); this.cut = true; } return; }
    if (h && (h.x - p.x) ** 2 + (h.y - p.y) ** 2 + (h.z - p.z) ** 2 > 200 * 200) { this.pts.length = 0; this.cut = true; }      // 一次跳太遠（重生、傳送）：舊的尾跡不接過來
    // 最前端那一點永遠跟著翼尖；離「上一個固定點」不到 2.5 公尺時只移動最前端，夠遠了才固定下來、再開一個新的最前端。
    // （原本是和最前端自己比：幀率高、每幀移動不到 2.5 公尺時，最前端一直被拉著走，尾跡永遠只有一小段，長不出來）
    const k = this.pts[1];
    if (h && k && !this.cut && (k.x - p.x) ** 2 + (k.y - p.y) ** 2 + (k.z - p.z) ** 2 < 6) { h.x = p.x; h.y = p.y; h.z = p.z; h.a = a; h.age = 0; return; }
    if (this.cut) this.pts.unshift({ x: p.x, y: p.y, z: p.z, a: 0, age: 0, n: 1 });      // 重新開始一段：先放一個透明起點
    this.pts.unshift({ x: p.x, y: p.y, z: p.z, a, age: 0, n: 0.55 + 0.45 * Math.random() });      // n = 這一小段的濃淡（氣流擾動）
    this.cut = false; this.idle = 0;
    if (this.pts.length > Ribbon.MAX) this.pts.length = Ribbon.MAX;
  }
  update(dt: number, cam: THREE.Vector3) {
    const P = this.pts;
    for (const q of P) q.age += dt;
    while (P.length && P[P.length - 1].age > Ribbon.LIFE) P.pop();
    this.idle += dt;
    const n = P.length;
    let along = 0;      // 第 41.85 版：離最前端的距離（沿著尾跡），用來把前端收成尖頭
    for (let i = 0; i < n; i++) {
      const q = P[i], a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
      if (i > 0) { const pp = P[i - 1]; along += Math.hypot(q.x - pp.x, q.y - pp.y, q.z - pp.z); if (q.a === 0) along = 0; }      // 透明的斷點之後是新的一段：重新從尖頭開始
      // 側向 = 尾跡方向 × 朝攝影機方向
      const tx = a.x - b.x, ty = a.y - b.y, tz = a.z - b.z, cx = cam.x - q.x, cy = cam.y - q.y, cz = cam.z - q.z;
      let sx = ty * cz - tz * cy, sy = tz * cx - tx * cz, sz = tx * cy - ty * cx; const sl = Math.hypot(sx, sy, sz) || 1;
      // 半寬：翼尖 0.12 公尺 → 尾端約 0.6 公尺（著色器再把邊緣淡掉，看得到的核心只有一半寬）；遠處至少維持約一個像素的寬度
      const t = q.age / Ribbon.LIFE, dist = Math.hypot(cx, cy, cz);
      // 在畫面上永遠是一條細線：離鏡頭很近的那一段（機後視角時尾跡會從鏡頭旁邊掠過）不讓它變成一條寬帶子
      // 第 41.9 版：整條加粗一倍（半寬 0.24 → 1.2 公尺、遠處至少約兩個像素）
      // 第 41.18 版：再加粗一倍。第 41.24 版：修正——上一版把註解寫在同一行，後面的 sx *= w… 被註解掉，彩帶變成超寬的帶子
      const ww = Math.min(Math.max((0.24 + 0.96 * t) * 2, dist * 0.0036), dist * 0.028);
      // 第 41.85 版：前端收成尖頭（使用者：不要方形拉出去，要「頭很鈍、身體很長的五角形」）：最前端寬度 0，
      //   在約 1.6 倍半寬（至少 2.5 m）的距離內線性變寬到全寬 → 前面一個鈍角三角形、後面接長方形
      const taper = Math.min(1, along / Math.max(2.5, ww * 1.6));
      const w = ww * taper / sl; sx *= w; sy *= w; sz *= w;
      this.pos[i * 6] = q.x + sx; this.pos[i * 6 + 1] = q.y + sy; this.pos[i * 6 + 2] = q.z + sz;
      this.pos[i * 6 + 3] = q.x - sx; this.pos[i * 6 + 4] = q.y - sy; this.pos[i * 6 + 5] = q.z - sz;
      // 濃度：離開翼尖後很快變淡（渦流中心的低壓只維持一瞬間）
      const al = Math.min(1, q.a * q.n * Math.pow(1 - t, 1.15) * 0.9 * 1.6) * (1) *      /* 第 41.18 版：不透明度 +30% */ Math.min(1, i / 2 + 0.45) * Math.min(1, Math.max(0, (dist - 6) / 18));      // 貼近鏡頭的部分淡掉
      this.alpha[i * 2] = al; this.alpha[i * 2 + 1] = al;
    }
    const g = this.mesh.geometry;
    g.setDrawRange(0, Math.max(0, n - 1) * 6);
    for (const nm of ['position', 'aAlpha']) upRange(g.getAttribute(nm) as THREE.BufferAttribute, g.drawRange.count);      // 索引數 ≥ 用到的頂點數
  }
}

const _p = new THREE.Vector3(), _p2 = new THREE.Vector3(), _p3 = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0);
/** 第 42.12 版（審查）：光束網格的容量 8 → 16（五座 CIWS＋幾架飛機的戰術雷射會超過 8，多的不畫） */
const BEAM_CAP = 16;

/** 特效：飛彈尾煙、尾焰光、爆炸、受損煙霧、高 G 凝結尾流、熱焰彈、機砲曳光 */
/** 第 41.28 版：緩衝區只上傳前 n 個項目 */
function upRange(a: THREE.BufferAttribute, n: number) {
  n = Math.min(n, a.count);
  if (n <= 0) return;
  a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true;
}

export class Effects {
  /** 第 42.18 版：煙、火、爆炸各粒子池的繪製物件（Stingray 迷彩：在機體前面的不被扭曲） */
  get poolObjects(): THREE.Object3D[] { return [this.smoke, this.skirt, this.stingraySpray, this.fire, this.exBig, this.exA, this.exB, this.fball, this.flame, this.wisp, this.treeFlame].flatMap((p) => p.objects); }
  smoke = new ParticlePool(18000, false);
  /** 第 44.16 版（使用者指定）：地面／海面爆炸貼地的一圈小煙塵、水霧。畫在爆炸動畫之後，蓋住爆炸看板被地面、海面切出的那條直線 */
  skirt = new ParticlePool(4000, false);      // 46.80：1500 → 4000（101 倒塌的大顆粉塵改用 skirt 池：上限 1100 px，不會在中距離被 smoke 池的 320 px 夾小）
  /** 46.79：skirt 池畫面大小的修正（實際的 uScale ÷ skirt 的 uScale）；setViewport 更新 */
  skirtK = 1;
  stingraySpray = new ParticlePool(32768, false);
  fire = new ParticlePool(3000, true);
  /** 第 41.24 版：爆炸的逐格動畫（Unity Labs 的 CC0 flipbook）：主爆炸、周圍的小爆炸兩種、加亮的火球核心 */
  exBig = new ParticlePool(80, false, { url: exHdUrl, grid: 5, frames: 25 });
  exA = new ParticlePool(160, false, { url: ex00Url, grid: 5, frames: 25 });
  exB = new ParticlePool(160, false, { url: ex01Url, grid: 5, frames: 25 });
  fball = new ParticlePool(120, true, { url: fb01Url, grid: 8, frames: 64 });
  /** 第 41.24 版：雷射燒灼用的火焰（Unity Labs Flame02，16×4 直立格）與煙／蒸氣（WispySmoke01，8×8） */
  flame = new ParticlePool(260, true, { url: flameUrl, grid: 16, gridY: 4, frames: 64, aspect: 0.5, loop: 30 });
  wisp = new ParticlePool(900, false, { url: wispUrl, grid: 8, frames: 64, loop: 20 });
  /** 第 45.82 版：燃燒中的樹冒出的火焰（同一張火焰動畫，自己的粒子池；見 TreeFire.ts） */
  treeFlame = new ParticlePool(420, true, { url: flameUrl, grid: 16, gridY: 4, frames: 64, aspect: 0.5, loop: 30 });
  private get flipPools() { return [this.exBig, this.exA, this.exB, this.fball, this.flame, this.wisp, this.treeFlame]; }
  /** 火星：沿速度方向拉長的亮線（每顆是一段面向鏡頭的細長四邊形） */
  private sparkN = 0; private sparkCap = 700;
  private sp = { p: new Float32Array(700 * 3), v: new Float32Array(700 * 3), life: new Float32Array(700), max: new Float32Array(700), w: new Float32Array(700) };
  /** 第 44.00 版：跟著飛機走的火星：每一顆記住要跟的速度（飛機當下的速度，活的參考）；null = 不跟 */
  private spRef: (THREE.Vector3 | null)[] = new Array(700).fill(null);
  private sparkPos = new Float32Array(700 * 12); private sparkOther = new Float32Array(700 * 12); private sparkA = new Float32Array(700 * 4);
  private sparkMesh: THREE.Mesh | null = null;
  /** 衝擊波環與爆炸的閃光（照亮附近的機體、地面） */
  private rings: { m: THREE.Mesh; t: number; life: number; size: number }[] = [];
  private flashes: { l: THREE.PointLight; t: number; life: number; i0: number }[] = [];
  tracers: THREE.Mesh;
  private camP = new THREE.Vector3(); private _tlp = new THREE.Vector3();
  /** 第 45.20 版：曳光彈的光（虛擬光源：只交給海面與雲） */
  tracerLight = (() => { const l = new THREE.PointLight(0xffc27a, 0, 0, 2); l.userData.virtual = true; registerSeaLight(l); return l; })();
  /** 曳光彈：每發 4 個頂點（彈頭兩個、尾端兩個），在著色器裡沿「垂直於光條與視線」的方向撐開成有寬度的光條 */
  private tracerPos = new Float32Array(600 * 4 * 3);
  private tracerOther = new Float32Array(600 * 4 * 3);
  private tracerMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { uWidth: { value: 0.45 }, uMinPx: { value: 0.0026 }, uGain: { value: 1 } },
    vertexShader: `
      attribute vec3 aOther; attribute vec2 aUv; uniform float uWidth; uniform float uMinPx;
      varying vec2 vUv; varying float vHW;
      void main(){
        vUv = aUv;
        vec4 a = modelViewMatrix * vec4(position, 1.0);
        vec4 b = modelViewMatrix * vec4(aOther, 1.0);
        vec3 seg = (b.xyz - a.xyz) * (aUv.y < 0.5 ? 1.0 : -1.0); if (dot(seg, seg) < 1e-6) seg = vec3(0.0, 0.0, 1.0);      // 彈頭與尾端用同一個方向，四邊形不會扭成蝴蝶結
        vec3 perp = cross(seg, a.xyz); float pl = length(perp); perp = pl > 1e-6 ? perp / pl : vec3(1.0, 0.0, 0.0);
        float w = max(uWidth, -a.z * uMinPx);              // 遠處至少維持約 2.5 個像素寬
        a.xyz += perp * w * aUv.x;
        // 第 41.39 版：橫向座標改成「離中線幾公尺」與「這裡的半寬」分開內插，片段著色器再相除。
        //   光束兩端的寬度差很多（機鼻端幾公尺、4 公里外幾十公尺）時，梯形被切成兩個三角形，直接內插 -1～1 的座標會讓中線歪向一邊
        //  （使用者截圖：雷射每次都偏右）；這兩個量在平面上都是線性的，分開內插就完全正確
        vUv.x = aUv.x * w; vHW = w;
        gl_Position = projectionMatrix * a;
      }`,
    fragmentShader: `
      uniform float uGain; varying vec2 vUv; varying float vHW;
      void main(){
        float e = 1.0 - (vUv.x / max(vHW, 1e-4)) * (vUv.x / max(vHW, 1e-4));                       // 中央最亮、往兩側淡掉
        float core = pow(e, 6.0), glow = pow(e, 1.6);
        float along = mix(1.0, 0.12, vUv.y);                 // 彈頭亮、尾巴淡
        vec3 col = vec3(1.0, 0.96, 0.82) * core + vec3(1.0, 0.62, 0.22) * glow * 0.75;
        gl_FragColor = vec4(col * along * uGain, (core + glow * 0.6) * along);
      }`,
  });
  private ribbons = new Map<number, Ribbon>();
  private ribbonMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'attribute float aAlpha; attribute float aSide; varying float vA; varying float vS; void main(){ vA = aAlpha; vS = aSide; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying float vA; varying float vS; void main(){ float e = 1.0 - vS * vS; gl_FragColor = vec4(1.0, 1.0, 1.0, vA * e * e); }',      // 中央最濃、往兩側淡掉
  });
  private scene: THREE.Scene;
  private trailGroup = new THREE.Group();
  /** 空氣濕度（依天氣：晴 0.8、陰 1、雨 1.25）：越潮濕，凝結的水氣越明顯 */
  humidity = 1;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.smoke.uniforms.uMin.value = 1.5; this.fire.uniforms.uMin.value = 2.6; this.fire.uniforms.uMax.value = 400;      /* 第 41.86 版：150 → 400 像素：MPBM 等大爆炸的火光、閃光原本被夾在 150 像素，半徑再怎麼調畫面上都一樣小（鏡頭 30 m 內另外會淡掉） */
    this.fire.cools = true;    // 遠處的煙與火光至少佔幾個像素，不會消失
    scene.add(...this.smoke.objects, ...this.skirt.objects, ...this.stingraySpray.objects, ...this.fire.objects);
    this.skirt.uniforms.uMin.value = 1.5; this.skirt.uniforms.uMax.value = 1100; this.skirt.setOrder(5.5);      // 第 44.16 版：在爆炸動畫（5.3～5.4）之後、火光（6 以上）之前
    for (const pl of this.flipPools) { scene.add(...pl.objects); pl.uniforms.uMin.value = 2; pl.uniforms.uMax.value = 1100; }
    // 爆炸動畫在煙之後、火光之前畫
    this.exBig.setOrder(5.4); this.exA.setOrder(5.3); this.exB.setOrder(5.31); this.fball.setOrder(6.2); this.wisp.setOrder(5.2); this.flame.setOrder(6.1); this.treeFlame.setOrder(6.15);      // 第 42.12 版：每一種都不同（相同的值會依「離世界原點多遠」決定先後，飛過地圖時忽前忽後）
    // 第 41.18 版：電磁砲彈與雷射光束的網格在開始時就建立（原本第一次用到才建立，體積雲模式下沒被移到特效圖層，背景是天空時看不見）
    this.ensureSlugMesh(); this.ensureBeamMesh(); this.ensureBurnMesh();
    // 火星
    {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aOther', new THREE.BufferAttribute(this.sparkOther, 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aA', new THREE.BufferAttribute(this.sparkA, 1).setUsage(THREE.DynamicDrawUsage));
      const uv = new Float32Array(700 * 8), idx = new Uint16Array(700 * 6);
      for (let i = 0; i < 700; i++) { uv.set([-1, 0, 1, 0, -1, 1, 1, 1], i * 8); const o = i * 4; idx.set([o, o + 1, o + 2, o + 1, o + 3, o + 2], i * 6); }
      g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1));
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
        uniforms: { uWidth: { value: 0.5 }, uMinPx: { value: 0.0028 } },      // 第 41.28 版：火星加粗（原本 0.22 公尺、遠處一下就看不到）
        vertexShader: this.tracerMat.vertexShader.replace('varying vec2 vUv;', 'varying vec2 vUv; attribute float aA; varying float vA;').replace('vUv = aUv;', 'vUv = aUv; vA = aA;'),
        fragmentShader: `varying vec2 vUv; varying float vHW; varying float vA;
          void main(){ float e = 1.0 - (vUv.x / max(vHW, 1e-4)) * (vUv.x / max(vHW, 1e-4)); float core = pow(e, 4.0), glow = pow(e, 1.4); float along = mix(1.0, 0.0, vUv.y);
            vec3 col = mix(vec3(1.0, 0.45, 0.1), vec3(1.0, 0.92, 0.7), vA) * (core * 2.6 + glow * 1.0);
            gl_FragColor = vec4(col * along * vA, (core + glow * 0.4) * along * vA); }`,
      });
      this.sparkMesh = new THREE.Mesh(g, mat); this.sparkMesh.frustumCulled = false; this.sparkMesh.renderOrder = 7.02 + (FX_BANDS - 1) * FX_STEP;      /* 第 42.12 版：火星與曳光彈（加亮）放在近層 */
      scene.add(this.sparkMesh);
    }
    // 衝擊波環（6 個輪流用）與閃光（2 盞點光源輪流用；光源數量固定，不會造成著色器重新編譯）
    {
      const rg = new THREE.RingGeometry(0.82, 1, 64);
      for (let i = 0; i < 6; i++) {
        const m = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0xfff1dc, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
        m.visible = false; regFx(m, 7); scene.add(m); this.rings.push({ m, t: 1, life: 0.4, size: 1 });
      }
      for (let i = 0; i < 2; i++) { const l = new THREE.PointLight(0xffb060, 0, 0, 2); l.layers.enableAll(); scene.add(l); registerSeaLight(l); this.flashes.push({ l, t: 1, life: 0.3, i0: 0 }); }
    }
    scene.add(this.trailGroup);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.tracerPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aOther', new THREE.BufferAttribute(this.tracerOther, 3).setUsage(THREE.DynamicDrawUsage));
    const uv = new Float32Array(600 * 4 * 2), idx = new Uint16Array(600 * 6);
    for (let i = 0; i < 600; i++) {
      uv.set([-1, 0, 1, 0, -1, 1, 1, 1], i * 8);           // x：左右（-1～1）；y：0 = 彈頭、1 = 尾端
      const o = i * 4; idx.set([o, o + 1, o + 2, o + 1, o + 3, o + 2], i * 6);
    }
    g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.tracerMat.userData.fxRasterDepth = true;
    this.tracerMat.userData.fxDepth = true;      // 第 42.16 版：曳光彈同上
    this.tracers = new THREE.Mesh(g, this.tracerMat);
    this.tracers.frustumCulled = false; this.tracers.renderOrder = 7.03 + (FX_BANDS - 1) * FX_STEP;
    scene.add(this.tracers);
    // 海面的鏡像反射不畫這些半透明特效（倒影裡只有天空、島嶼與飛機）
    (scene.userData.mirrorHide ||= []).push(...this.smoke.objects, ...this.skirt.objects, ...this.stingraySpray.objects, this.tracers, this.trailGroup, this.sparkMesh!, ...this.rings.map((r) => r.m));      // 火光（飛彈與引擎的火焰、爆炸）留在倒影裡：海面上看得到一點亮光
  }
  setViewport(heightPx: number, fovDeg: number) {
    const s = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
    this.skirtK = s / this.skirt.uniforms.uScale.value; FX_FOCAL.value = s;      // 46.79：skirt 池的 uScale 固定 600（沒跟著視窗）：要照世界尺寸畫的（101 的粉塵牆）乘上這個
    this.smoke.uniforms.uScale.value = s; this.stingraySpray.uniforms.uScale.value = s; this.fire.uniforms.uScale.value = s; for (const pl of this.flipPools) pl.uniforms.uScale.value = s;
  }
  update(dt: number, cam?: THREE.Vector3) {
    if (cam) this.camP.copy(cam);
    FX_DT_LOG.push(dt); if (FX_DT_LOG.length > 240) FX_DT_LOG.shift();      // 46.82 診斷：window.__azrFxDt
    this.updateDebris(dt); this.updateFallers(dt);
    this.smoke.update(dt); this.skirt.update(dt); this.stingraySpray.update(dt); this.fire.update(dt); for (const pl of this.flipPools) pl.update(dt);
    this.updateSparks(dt); this.updateShells(dt); this.updateFireballs(dt);
    // 第 41.28 版：白色震波環不再畫出來，改由後製的畫面折射表現（見 PostFX 與 shockWaves）
    for (let i = this.shockWaves.length - 1; i >= 0; i--) { const w = this.shockWaves[i]; w.t += dt / w.life; if (w.follow) w.p.copy(w.follow); if (w.t >= 1) this.shockWaves.splice(i, 1); }
    for (const f of this.flashes) { if (f.t >= 1) { f.l.intensity = 0; continue; } f.t = Math.min(1, f.t + dt / f.life); f.l.intensity = f.i0 * (1 - f.t) * (1 - f.t); }
    if (cam) for (const [k, r] of this.ribbons) {
      r.update(dt, cam);
      if (!r.pts.length && r.idle > 3) { this.trailGroup.remove(r.mesh); r.mesh.geometry.dispose(); this.ribbons.delete(k); }
    }
  }
  clear() {
    this.smoke.clear(); this.skirt.clear(); this.stingraySpray.clear(); this.fire.clear(); for (const pl of this.flipPools) pl.clear(); this.setTracers([]); this.debris.length = 0; this.fallers.length = 0; this.sparkN = 0; this.burns.length = 0; if (this.burnMesh) this.burnMesh.count = 0;
    for (const sh of this.shells) { sh.t = 1; sh.m.visible = false; }
    for (const r of this.rings) { r.t = 1; r.m.visible = false; } for (const fb of this.fballs) { fb.t = 1; fb.m.visible = false; fb.glow.visible = false; } this.shockWaves.length = 0; this.activeBeams = []; for (const f of this.flashes) { f.t = 1; f.l.intensity = 0; }
    for (const r of this.ribbons.values()) { this.trailGroup.remove(r.mesh); r.mesh.geometry.dispose(); }
    this.ribbons.clear();
  }
  /** 翼尖凝結尾跡：每幀呼叫，intensity 為 0 時該段尾跡結束並自行淡出 */
  trail(key: number, pos: THREE.Vector3, intensity: number) {
    let r = this.ribbons.get(key);
    if (!r) { if (intensity <= 0.03) return; r = new Ribbon(this.ribbonMat); this.ribbons.set(key, r); this.trailGroup.add(r.mesh); const rr = r; regFx(r.mesh, 4.1, (c) => rr.pts.length ? Math.hypot(rr.pts[0].x - c.x, rr.pts[0].y - c.y, rr.pts[0].z - c.z) : 1e9); }
    r.add(pos, intensity);
  }

  /**
   * 曳光彈：每一發畫成一小段光條（彈頭往後拖 0.03 秒的距離，約 30 公尺）。
   * 第 41.1 版：剛出膛的砲彈，光條的尾端不能超過砲口。原本一律往後拖 30 公尺，砲口在機鼻、鏡頭在機尾後方三十幾公尺，
   * 剛射出的那幾發光條的尾巴就一路拖到鏡頭前面，看起來像是從鏡頭射出去的。現在尾端固定在砲口（跟著飛機一起前進），飛出去之後才拉到全長。
   */
  setTracers(bullets: { pos: THREE.Vector3; vel: THREE.Vector3; age?: number; owner?: { vel: THREE.Vector3; active?: boolean } }[]) {
    const n = Math.min(bullets.length, 600);
    { // 第 45.20 版：曳光彈的光（只照海面與雲，不加進場景光源）：放在離鏡頭最近的那一串砲彈附近，砲彈越多越亮
      let bd = 4e6, bi = -1;
      for (let i = 0; i < n; i++) { const d = bullets[i].pos.distanceToSquared(this.camP); if (d < bd) { bd = d; bi = i; } }
      const tl = this.tracerLight;
      if (bi < 0) tl.intensity = 0;
      else { let c = 0; const p0 = bullets[bi].pos; this._tlp.set(0, 0, 0); for (let i = 0; i < n; i++) if (bullets[i].pos.distanceToSquared(p0) < 90000) { this._tlp.add(bullets[i].pos); c++; }
        tl.position.copy(this._tlp.multiplyScalar(1 / c)); tl.intensity = 2e5 * Math.min(1, c / 12); }
    }
    for (let i = 0; i < n; i++) {
      const b = bullets[i], age = b.age ?? 1;
      const L = 0.03 * Math.min(2, COMMON.tracerFx);      // 光條長度：原本 0.03 秒的飛行距離，第 41.9 版 ×2（約 60 公尺）
      let tx = b.vel.x * L, ty = b.vel.y * L, tz = b.vel.z * L;
      if (age < L * 1.2 && b.owner) {      // 第 41.10 版：光條加長後（0.06 秒）門檻要跟著光條長度，否則 0.045～0.06 秒的砲彈尾巴會拖到機身後面
        // 相對於發射機的速度 × 已經飛行的時間 = 砲彈離砲口多遠
        const k = Math.max(0, age) * 0.95, ov = b.owner.vel;
        const rx = (b.vel.x - ov.x) * k, ry = (b.vel.y - ov.y) * k, rz = (b.vel.z - ov.z) * k;
        if (rx * rx + ry * ry + rz * rz < tx * tx + ty * ty + tz * tz) { tx = rx; ty = ry; tz = rz; }
      }
      const hx = b.pos.x, hy = b.pos.y, hz = b.pos.z, ex = hx - tx, ey = hy - ty, ez = hz - tz;
      const P = this.tracerPos, O = this.tracerOther, o = i * 12;
      P[o] = hx; P[o + 1] = hy; P[o + 2] = hz; P[o + 3] = hx; P[o + 4] = hy; P[o + 5] = hz;
      P[o + 6] = ex; P[o + 7] = ey; P[o + 8] = ez; P[o + 9] = ex; P[o + 10] = ey; P[o + 11] = ez;
      O[o] = ex; O[o + 1] = ey; O[o + 2] = ez; O[o + 3] = ex; O[o + 4] = ey; O[o + 5] = ez;
      O[o + 6] = hx; O[o + 7] = hy; O[o + 8] = hz; O[o + 9] = hx; O[o + 10] = hy; O[o + 11] = hz;
    }
    const sc = COMMON.tracerFx;
    this.tracerMat.uniforms.uWidth.value = 0.18 * sc; this.tracerMat.uniforms.uMinPx.value = 0.00105 * sc; this.tracerMat.uniforms.uGain.value = 0.7 + 0.12 * sc;
    this.tracers.geometry.setDrawRange(0, n * 6);
    for (const nm of ['aOther', 'position']) upRange(this.tracers.geometry.getAttribute(nm) as THREE.BufferAttribute, n * 6);
  }

  /**
   * 爆炸（第 41.12 版重做）：
   *   閃光（一瞬間的白光）→ 火球（白熱的核心往外翻滾、冷卻成橘紅、再變暗）→ 黑灰色的濃煙（受光，向陽面亮）往上翻騰，
   *   加上往外噴、被重力拉下來的碎片：每塊碎片自己拖著一道煙與火星（飛機爆炸時特別明顯）。
   */
  /** 第 43.35 版（使用者指定）：震盪束產生器被打爆——巨大的爆炸，火球與爆炸動畫改成藍白色 */
  explosionBlue(pos: THREE.Vector3, size: number) {
    const S = Math.max(0.3, size), B = 2;
    this.fire.emit(pos, 0, 0, 0, 0.14, 90 * S, 160 * S, 0.8, 0.92, 1, 1, 0);
    this.fball.emit(pos, 0, 0, 0, 0.7, 22 * S, 54 * S, 1, 1, B, 1, 2, 0);
    this.exBig.emit(pos, 0, 1.5, 0, 3.0, 36 * S, 90 * S, 1, 1, B, 1, 1.2, 0.8);
    const nb = Math.round(3 + 3 * S);
    for (let i = 0; i < nb; i++) {
      _p2.set(rand(-1, 1), rand(-0.6, 0.8), rand(-1, 1)).normalize().multiplyScalar(rand(12, 26) * S);
      (i % 2 ? this.exA : this.exB).emitD(rand(0.04, 0.4), _p.copy(pos).add(_p2), _p2.x * 0.9, _p2.y * 0.9 + 1, _p2.z * 0.9, rand(1.8, 2.6), rand(16, 22) * S, rand(40, 60) * S, 1, 1, B, 1, 1.4, 1);
      this.fball.emitD(rand(0.02, 0.3), _p.copy(pos).add(_p2.multiplyScalar(0.6)), 0, 0, 0, rand(0.5, 0.8), rand(10, 16) * S, rand(26, 40) * S, 1, 1, B, 1, 2, 0);
    }
    this.sparks(pos, Math.round(80 + 50 * S), 180 + 100 * S, 1.8, 0.15);
  }
  /** 45.97：建築倒塌用（導演：倒塌黑煙濃度降 40%、數量減 20%，加入濃淡不一的灰煙）；GameView 的 bldCollapse 呼叫 explosion 前後切換 */
  softSmoke = false;
  /** 46.77（導演：建築不要再冒黑煙）：打在建築上、建築倒塌的爆炸：煙、塵土、拖煙一律走 bldSmoke（2 淺灰：1 中灰）；GameView 呼叫 explosion 前後切換 */
  bldSmoke = false;
  explosion(pos: THREE.Vector3, size: number) {
    const S = Math.max(0.3, size), BS = this.bldSmoke || this.softSmoke;
    this.fire.emit(pos, 0, 0, 0, 0.09, 70 * S, 120 * S, 1, 0.95, 0.85, 1, 0);                  // 閃光
    // 第 41.26 版重做：整個爆炸只用專業模擬的逐格動畫（Unity Labs 以 Houdini 製作、CC0）組成，不再混用程式畫的圓球煙。
    //   1. 白熱的火球核心（一瞬間）  2. 主爆炸：火球 → 翻滾 → 黑煙  3. 晚 0.05～0.3 秒才炸開的幾團小爆炸（各自偏一點、大小不一）
    //   4. 火熄了之後才冒出來、慢慢飄散的灰黑色煙（和 TLS 的煙相同的逐格動畫）  5. 火星與衝擊波環
    //   動畫的相鄰兩格之間補間、最後三成時間淡出（見 ParticlePool）
    {
      const gy0 = Math.max(0, surfaceBelow(pos.x, pos.y, pos.z)), gr = pos.y - gy0 < 30;
      const lifeK = 0.85 + 0.15 * Math.min(2, S);
      // 地面爆炸：動畫的中心抬到地面上方（點精靈是以中心為準的方塊，放在地面上會有一半埋進地形裡），再多一團往上衝的火球與煙柱
      const base = gr ? _p3.set(pos.x, gy0 + 20 * S, pos.z) : pos;
      this.fball.emit(base, 0, gr ? 4 : 0, 0, 0.55 * lifeK, 18 * S, 44 * S, 1, 1, 1, 1, 2, 0);
      const FR = BS ? FLIP_GREY.FLAG : 1;      // 46.77：建築：逐格動畫的煙段轉灰
      this.exBig.emit(base, 0, gr ? 6 : 1.5, 0, 2.6 * lifeK, (gr ? 40 : 34) * S, (gr ? 92 : 80) * S, FR, 1, 1, 1, 1.2, gr ? 3 : 0.8);
      if (gr) this.exBig.emitD(rand(0.05, 0.1), _p.set(pos.x, gy0 + 30 * S, pos.z), 0, 9 * S, 0, 2.8 * lifeK, 26 * S, 80 * S, FR, 1, 1, 0.9, 0.9, 3);      // 往上衝的第二團：煙柱（第 44.18 版使用者指定：比主爆晚 50～100 ms 才出現；原本晚 120 ms、離地 45 → 30、往上衝 14 → 9）
      const nb = Math.round(2 + 2 * S);
      for (let i = 0; i < nb; i++) {
        _p2.set(rand(-1, 1), gr ? rand(0.1, 0.8) : rand(-0.6, 0.8), rand(-1, 1)).normalize().multiplyScalar(rand(10, 22) * S);
        (i % 2 ? this.exA : this.exB).emitD(rand(0.04, 0.32), _p.copy(base).add(_p2), _p2.x * 0.9, _p2.y * 0.9 + (gr ? 5 : 1), _p2.z * 0.9, rand(1.7, 2.4) * lifeK, rand(14, 20) * S, rand(38, 56) * S, FR, 1, 1, 1, 1.4, gr ? 3 : 0.6);
      }
      // 之後慢慢飄散的煙：火球熄滅時接手，往上飄、擴散、越來越淡（地面爆炸）。
      // 第 41.28 版：空中爆炸不留一大坨停在原地的黑煙，改成「往下掉的殘骸拖出來的一道煙」（見 fallers）
      if (!gr && S >= 0.8) {
        const nfl = S >= 1.5 ? 2 : 1;
        for (let i = 0; i < nfl; i++) this.fallers.push({ p: pos.clone(), v: new THREE.Vector3(rand(-14, 14), rand(-4, 6), rand(-14, 14)), age: 0, life: rand(3.2, 4.4), acc: 0, S, bld: BS });
      }
      const ns = gr ? Math.round((5 + 4 * S) * (this.softSmoke ? 0.8 : 1)) : 0;
      for (let i = 0; i < ns; i++) {
        _p2.set(rand(-1, 1), rand(-0.3, 1), rand(-1, 1)).normalize().multiplyScalar(rand(6, 24) * S);
        // 45.97：倒塌（softSmoke）：一半改成濃淡不一的灰煙，黑煙不透明度 ×0.6
        const grey = this.softSmoke && Math.random() < 0.5, c = grey ? rand(0.42, 0.7) : rand(0.16, 0.34);      // 45.97（ROG 實測：灰煙太濃，9 秒時還是一顆實心深色球）：灰煙更淡、更亮
        const bc = BS ? bldWisp() : null;      // 46.77：建築：2 淺灰：1 中灰（取代 45.97 的黑灰各半；wisp 帶旗標，貼圖不再壓暗）
        this.wisp.emitD(rand(0.5, 1.3), _p.copy(base).add(_p2), _p2.x * 0.5 + rand(-1, 1), _p2.y * 0.4 + 3, _p2.z * 0.5 + rand(-1, 1), rand(4.5, 8), rand(28, 40) * S, rand(64, 100) * S, bc ? bc[0] : c, bc ? bc[1] : c * 0.97, bc ? bc[2] : c * 0.94, bc ? rand(0.22, 0.4) : grey ? rand(0.1, 0.28) : rand(0.4, 0.6) * (this.softSmoke ? 0.6 : 1), 0.8, 2.5);
      }
      this.sparks(pos, Math.round(55 + 45 * S), 150 + 90 * S, 1.7, gr ? 0.6 : 0.15);      // 第 41.28 版：火星加多、飛得更遠、更久
      if (S >= 0.8) this.shock(pos, S);
      else if (S >= 0.25) { if (this.shockWaves.length >= 8) this.shockWaves.shift(); this.shockWaves.push({ p: pos.clone(), t: 0, life: 0.45 + 0.12 * S, size: S }); }      // 第 41.36 版：飛彈命中等較小的爆炸也有氣流擠壓（原本只有 0.8 以上）
    }
    for (let i = 0; i < 8; i++) {                                                                // 火星：細小、很快
      _p2.set(rand(-1, 1), rand(-0.3, 1), rand(-1, 1)).normalize().multiplyScalar(rand(60, 140) * S);
      this.fire.emit(pos, _p2.x, _p2.y, _p2.z, rand(0.25, 0.6), 2.2 * S, 0.6, 1, 0.8, 0.45, 1, 1.2, -9.8);
    }
    // 第 41.14 版：空中與地面的爆炸分開（參考 AC7）。
    //   地面／海面：火球貼地往上翻、被往外推開的塵土（褐色、貼地擴散）、往上噴再落下的土石，接著一道黑煙往上竄；海面則是白色水柱。
    //   空中：碎片多、每塊都拖著火與黑煙，四散的火星較多
    const gy = craterDy(pos.x, pos.z) < -0.2 ? surfaceBelow(pos.x, pos.y, pos.z) : Math.max(0, surfaceBelow(pos.x, pos.y, pos.z)), agl = pos.y - gy;
    if (agl < 30) {
      const sea = gy <= 0.5 && !TERRAIN.flat && craterDy(pos.x, pos.z) > -0.2;      // 45.97：彈坑裡（低於海面也一樣）是地面      // 第 41.45 版：打靶場是平地，不是海面
      const nd2 = Math.round(10 + 8 * S);
      for (let i = 0; i < nd2; i++) {                                                            // 塵土（海面：水花）往外貼地推開
        const a = Math.random() * 6.283, sp = rand(14, 30) * S;
        const c = sea ? rand(0.85, 0.95) : rand(0.36, 0.48), bc = BS && !sea ? bldSmoke() : null;
        if (bc) this.smoke.emit(_p.set(pos.x, gy + rand(1, 4), pos.z), Math.cos(a) * sp, rand(1, 4), Math.sin(a) * sp, rand(2.5, 4.5), 8 * S, rand(30, 46) * S, bc[0], bc[1], bc[2], 0.62, 1.6, 0.6);
        else this.smoke.emit(_p.set(pos.x, gy + rand(1, 4), pos.z), Math.cos(a) * sp, rand(1, 4), Math.sin(a) * sp, rand(2.5, 4.5), 8 * S, rand(30, 46) * S, c, c * (sea ? 1 : 0.88), c * (sea ? 1.03 : 0.74), sea ? 0.55 : 0.7, 1.6, 0.6);
      }
      for (let i = 0; i < Math.round(8 + 6 * S); i++) {                                          // 往上噴的土石／水柱
        const c = sea ? 0.92 : rand(0.16, 0.26), bc = BS && !sea ? bldSmoke() : null;
        if (bc) this.smoke.emit(_p.set(pos.x + rand(-3, 3) * S, gy + 2, pos.z + rand(-3, 3) * S), rand(-12, 12) * S, rand(25, 55) * S, rand(-12, 12) * S, rand(1.6, 2.6), 3 * S, rand(10, 16) * S, bc[0], bc[1], bc[2], 0.75, 1.4, -9.8);
        else this.smoke.emit(_p.set(pos.x + rand(-3, 3) * S, gy + 2, pos.z + rand(-3, 3) * S), rand(-12, 12) * S, rand(25, 55) * S, rand(-12, 12) * S, rand(1.6, 2.6), 3 * S, rand(10, 16) * S, c, c * 0.92, c * 0.85, 0.85, 1.4, -9.8);
      }
      // 第 44.16 版（使用者指定）：貼著地面／海面的一圈低矮煙塵（海面是白色水霧＋水花）。爆炸動畫是正對鏡頭的方塊，
      //   下半部穿到地面、海面底下被切成一條直線；這一圈畫在爆炸之後，剛好蓋住那條線。中心離地約自身大小的三成（煙團的邊緣是淡的，自己被切到也看不出來）
      for (let w = 0; w < 2; w++) {
        const nk = Math.round(9 + 6 * S), delay = w * 0.45;
        for (let i = 0; i < nk; i++) {
          const a = (i + Math.random()) / nk * 6.283, r = rand(6, 22) * S * (1 + w * 0.6), sp = rand(5, 13) * S;
          const s0 = rand(18, 28) * S, s1 = rand(55, 85) * S * (1 + w * 0.3);
          const c = sea ? rand(0.86, 0.95) : rand(0.34, 0.46), bc = BS && !sea ? bldSmoke() : null;
          this.skirt.emitD(delay + rand(0, 0.12), _p.set(pos.x + Math.cos(a) * r, gy + s0 * 0.3, pos.z + Math.sin(a) * r), Math.cos(a) * sp, rand(0.5, 2.5), Math.sin(a) * sp,
            rand(2.6, 4.0), s0, s1, bc ? bc[0] : c, bc ? bc[1] : c * (sea ? 0.99 : 0.9), bc ? bc[2] : c * (sea ? 1.03 : 0.78), sea ? rand(0.5, 0.65) : rand(0.55, 0.7), 1.3, 0.25);
        }
      }
      if (sea) for (let i = 0; i < Math.round(6 + 4 * S); i++) {                                 // 海面：往外濺開的水花（低、快、很快落下）
        const a = Math.random() * 6.283, sp = rand(18, 36) * S;
        this.skirt.emit(_p.set(pos.x, gy + 3 * S, pos.z), Math.cos(a) * sp, rand(8, 16) * S, Math.sin(a) * sp, rand(0.9, 1.5), 4 * S, rand(16, 24) * S, 0.93, 0.96, 1.0, 0.7, 1.6, -9.8);
      }
      const soft = this.softSmoke;
      if (!sea) for (let i = 0; i < Math.round(10 * S * (soft ? 0.8 : 1)); i++) {                                   // 黑煙往上竄（之後由燒毀目標的煙柱接手）
        const bc = BS ? bldWisp() : null, c = rand(0.1, 0.2);      // 46.77：建築：不再是黑煙柱（wisp 帶旗標）
        const sp = soft ? 10 : 4;      // 45.97（ROG 實測：倒塌 5～9 秒仍是一顆實心深色球）：倒塌的煙散得更開、不疊成一團
        this.wisp.emitD(rand(0.3, 1.2), _p.set(pos.x + rand(-sp, sp) * S, gy + rand(8, 20) * S, pos.z + rand(-sp, sp) * S), rand(-2, 2) * (soft ? 2 : 1), rand(12, 22) * S, rand(-2, 2) * (soft ? 2 : 1), rand(6, 9), 26 * S, rand(70, 110) * S, bc ? bc[0] : c, bc ? bc[1] : c, bc ? bc[2] : c, bc ? 0.4 : soft ? 0.36 : 0.7, 0.6, 2.5);
      }
      if (!sea && soft) for (let i = 0; i < Math.round(5 * S); i++) {                                   // 45.97：倒塌：混進濃淡不一的灰煙
        const c = bldWisp();      // 46.77：2 淺灰：1 中灰（wisp 帶旗標）
        this.wisp.emitD(rand(0.2, 1.6), _p.set(pos.x + rand(-12, 12) * S, gy + rand(6, 24) * S, pos.z + rand(-12, 12) * S), rand(-5, 5), rand(9, 20) * S, rand(-5, 5), rand(6, 10), 26 * S * rand(0.8, 1.2), rand(70, 120) * S, c[0], c[1], c[2], rand(0.12, 0.34), 0.6, 2.5);
      }
    }
    const nd = agl < 30 ? 0 : size >= 1.5 ? 16 : size >= 0.8 ? 9 : 0;                              // 碎片（第 41.28 版：飛彈爆炸也有，數量加多）
    for (let i = 0; i < nd; i++) {
      if (this.debris.length >= 120) this.debris.shift();
      _p2.set(rand(-1, 1), rand(-0.2, 1), rand(-1, 1)).normalize().multiplyScalar(rand(40, 110));
      this.debris.push({ p: pos.clone(), v: _p2.clone(), life: rand(2.2, 4.5), age: 0, burn: Math.random() < 0.75, acc: 0, bld: BS });
    }
  }
  /** 火星（第 41.18 版）：高速飛出、被重力拉下、拖著拉長的亮線，越冷越暗越紅 */
  sparks(pos: THREE.Vector3, n: number, speed: number, life: number, up = 0) {
    for (let k = 0; k < n; k++) {
      let i = this.sparkN; if (i >= this.sparkCap) i = Math.floor(Math.random() * this.sparkCap); else this.sparkN++;
      _p2.set(rand(-1, 1), rand(-1, 1) + up, rand(-1, 1)).normalize().multiplyScalar(speed * rand(0.35, 1));
      this.sp.p.set([pos.x, pos.y, pos.z], i * 3); this.sp.v.set([_p2.x, _p2.y, _p2.z], i * 3); this.spRef[i] = null;
      this.sp.life[i] = this.sp.max[i] = life * rand(0.5, 1.1);
    }
  }
  /** 第 43.35 版：帶著初速的火星（被震盪束打中後機身持續冒的火花：先跟著飛機走，很快落到後面） */
  sparksMoving(pos: THREE.Vector3, base: THREE.Vector3, n: number, speed: number, life: number) {
    for (let k = 0; k < n; k++) {
      let i = this.sparkN; if (i >= this.sparkCap) i = Math.floor(Math.random() * this.sparkCap); else this.sparkN++;
      // 第 44.00 版（使用者指定）：火星一直以飛機「當下」速度的 98% 跟著機身走（原本只在噴出時帶 92% 的初速，接著被空氣阻力拖慢，一下子就掉到後面）；
      //   自己噴出去的那一點速度照樣受阻力與重力
      _p2.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(speed * rand(0.35, 1));
      this.sp.p.set([pos.x, pos.y, pos.z], i * 3); this.sp.v.set([_p2.x, _p2.y, _p2.z], i * 3); this.spRef[i] = base;
      this.sp.life[i] = this.sp.max[i] = life * rand(0.5, 1.1);
    }
  }
  private updateSparks(dt: number) {
    const S = this.sp, P = this.sparkPos, O = this.sparkOther, A = this.sparkA;
    for (let i = 0; i < this.sparkN; i++) {
      S.life[i] -= dt;
      if (S.life[i] <= 0) {
        const l = --this.sparkN;
        if (i !== l) { for (let k = 0; k < 3; k++) { S.p[i * 3 + k] = S.p[l * 3 + k]; S.v[i * 3 + k] = S.v[l * 3 + k]; } S.life[i] = S.life[l]; S.max[i] = S.max[l]; this.spRef[i] = this.spRef[l]; }
        this.spRef[l] = null;
        i--; continue;
      }
      const kd = Math.exp(-1.1 * dt);
      S.v[i * 3] *= kd; S.v[i * 3 + 1] = S.v[i * 3 + 1] * kd - 9.8 * dt; S.v[i * 3 + 2] *= kd;
      S.p[i * 3] += S.v[i * 3] * dt; S.p[i * 3 + 1] += S.v[i * 3 + 1] * dt; S.p[i * 3 + 2] += S.v[i * 3 + 2] * dt;
      { const r = this.spRef[i]; if (r) { S.p[i * 3] += r.x * 0.99 * dt; S.p[i * 3 + 1] += r.y * 0.99 * dt; S.p[i * 3 + 2] += r.z * 0.99 * dt; } }
      const hx = S.p[i * 3], hy = S.p[i * 3 + 1], hz = S.p[i * 3 + 2], st = 0.075;
      const ex = hx - S.v[i * 3] * st, ey = hy - S.v[i * 3 + 1] * st, ez = hz - S.v[i * 3 + 2] * st, o = i * 12;
      P[o] = hx; P[o + 1] = hy; P[o + 2] = hz; P[o + 3] = hx; P[o + 4] = hy; P[o + 5] = hz;
      P[o + 6] = ex; P[o + 7] = ey; P[o + 8] = ez; P[o + 9] = ex; P[o + 10] = ey; P[o + 11] = ez;
      O[o] = ex; O[o + 1] = ey; O[o + 2] = ez; O[o + 3] = ex; O[o + 4] = ey; O[o + 5] = ez;
      O[o + 6] = hx; O[o + 7] = hy; O[o + 8] = hz; O[o + 9] = hx; O[o + 10] = hy; O[o + 11] = hz;
      const a = S.life[i] / S.max[i]; A[i * 4] = A[i * 4 + 1] = A[i * 4 + 2] = A[i * 4 + 3] = a;
    }
    if (this.sparkMesh) {
      const g = this.sparkMesh.geometry; g.setDrawRange(0, this.sparkN * 6);
      for (const nm of ['position', 'aOther', 'aA']) upRange(g.getAttribute(nm) as THREE.BufferAttribute, this.sparkN * 6);
    }
  }
  private ringI = 0; private flashI = 0;
  /** 第 41.28 版：震波（畫面折射）：位置、進度 0→1、持續秒數、大小倍率。PostFX 讀這個清單 */
  shockWaves: { p: THREE.Vector3; t: number; life: number; size: number; r0?: number; rv?: number; amp?: number; follow?: THREE.Vector3; nonExplosion?: boolean }[] = [];
  /** 衝擊波環：一瞬間往外擴散的淡白色圓環；閃光：照亮附近 0.3 秒 */
  /**
   * 第 41.68 版：MPBM 的爆炸（參考 ACE COMBAT ZERO／7 的 MPBM）：
   *   一瞬間的白光 → 一大顆由好幾團翻滾火球擠成的橘黃色火球（邊緣是黑煙）→ 一圈透明的球形衝擊波迅速往外擴張（邊緣發亮、折射背景）
   *   → 火球熄滅成黑煙、殘骸拖著白煙往下掉。R = 殺傷半徑（公尺）。
   */
  mpbm(pos: THREE.Vector3, R: number) {
    const gy0 = Math.max(0, surfaceBelow(pos.x, pos.y, pos.z)), gr = pos.y - gy0 < R * 0.5;
    const c = gr ? _p3.set(pos.x, Math.max(pos.y, gy0 + R * 0.35), pos.z) : _p3.copy(pos);
    // 第 41.71 版：整個爆炸（火球、煙、衝擊波球殼）的外緣都對齊殺傷半徑 R（使用者：特效要跟傷害的直徑一樣大）。
    //   逐格動畫的火球只佔貼圖的中間約 55%，所以貼圖大小 ≈ 看得到的直徑 ÷ 0.55；各團的偏移＋半徑 ≤ R。
    // 第 41.73 版：和一般爆炸做出區別：黑煙大幅減少，改成白熱、黃白色的高溫火光（使用者：更高溫的感覺）。
    // 白光＋持續兩秒多、慢慢轉黃的輝光（加亮混合）
    this.fire.emit(c, 0, 0, 0, 0.2, R * 2.0, R * 3.6, 1, 0.98, 0.94, 1, 0);
    // 第 41.86 版：閃光縮短（貼圖上限放寬後，原本 0.6／1.8 秒的白光會把橘色的火球整個蓋成一團白）；大閃光改由網格的發光球負責
    this.fire.emit(c, 0, 0, 0, 0.3, R * 1.8, R * 2.4, 1, 0.82, 0.5, 0.35, 0);
    this.fire.emitD(0.15, c, 0, 0, 0, 0.7, R * 1.6, R * 2.0, 1, 0.5, 0.18, 0.18, 0);
    // 第 41.80 版：改成「雲爆彈（燃料空氣炸藥）」的感覺：一整顆實心、翻滾的巨大火球一瞬間撐滿殺傷半徑，
    //   不再用好幾張燃燒的序列圖拼湊，也幾乎沒有黑煙（使用者：要一個巨大爆炸球體的攻擊感、雲爆彈那種感覺）
    this.fireballMesh(c, R, gr);
    // 火球熄滅後：只留下一點淡淡的灰褐色熱煙往上飄
    for (let i = 0; i < 3; i++) {
      _p2.set(rand(-1, 1), rand(0, 0.8), rand(-1, 1)).normalize().multiplyScalar(R * rand(0.2, 0.5));
      const g = rand(0.55, 0.68);
      this.wisp.emitD(rand(2.6, 3.4), _p.copy(c).add(_p2), 0, rand(4, 8), 0, rand(4, 6), R * rand(1.0, 1.3), R * rand(1.8, 2.2), g, g * 0.92, g * 0.82, rand(0.07, 0.11), 0.7, 1.2);
    }
    // 火星、碎片、往下掉的殘骸（飛出去的距離大約到 R）
    this.sparks(c, 260, R * 1.7, 1.0, gr ? 0.6 : 0.15);
    for (let i = 0; i < 10; i++) {
      if (this.debris.length >= 120) this.debris.shift();
      _p2.set(rand(-1, 1), rand(-0.3, 1), rand(-1, 1)).normalize().multiplyScalar(R * rand(0.5, 0.9));
      this.debris.push({ p: c.clone(), v: _p2.clone(), life: rand(1.2, 2.0), age: 0, burn: Math.random() < 0.8, acc: 0 });
    }
    if (!gr) for (let i = 0; i < 2; i++) this.fallers.push({ p: c.clone(), v: new THREE.Vector3(rand(-0.3, 0.3) * R, rand(-6, 6), rand(-0.3, 0.3) * R), age: 0, life: rand(3.0, 4.0), acc: 0, S: 2 });
    // 球形衝擊波：畫面折射（兩層：快的一圈＋慢的一圈）＋看得見的透明球殼
    while (this.shockWaves.length >= 7) this.shockWaves.shift();
    this.shockWaves.push({ p: c.clone(), t: 0, life: 0.9, size: 0, r0: R * 0.3 * 0.8, rv: R * 0.78 * 0.8, amp: 6.6 });      // 第 41.73 版：擠壓效果 ×3      // 0.9 秒內 0.3R → 1.0R
    this.shockWaves.push({ p: c.clone(), t: -0.05, life: 1.4, size: 0, r0: R * 0.2 * 0.8, rv: R * 0.55 * 0.8, amp: 3.6 });
    const f = this.flashes[this.flashI++ % this.flashes.length]; f.l.position.copy(c); f.t = 0; f.life = 0.9; f.i0 = 6e7;
    this.burstShell(c, R);
  }
  /**
   * 第 41.80 版：雲爆彈火球。一顆用雜訊把表面推得凹凸不平、會翻滾的實心球（不是貼圖），
   *   0～0.2 秒從 0.25R 撐到 0.9R（白熱）→ 1.2 秒前長到約 1.05R（黃橘色、表面翻騰）→ 1.2～3.4 秒從表面一塊塊冷卻、
   *   變暗紅、燒穿出洞、淡出（只剩很淡的灰褐色，不是黑煙）
   */
  private fballs: { m: THREE.Mesh; t: number; life: number; R: number; rise: number; glow: THREE.Mesh }[] = [];
  private fballGeo: THREE.SphereGeometry | null = null;
  private fireballMesh(pos: THREE.Vector3, R: number, ground: boolean) {
    let fb = this.fballs.find((x) => x.t >= 1);
    if (!fb) {
      if (this.fballs.length >= 4) fb = this.fballs.reduce((a, b) => (a.t > b.t ? a : b));
      else {
        if (!this.fballGeo) this.fballGeo = new THREE.SphereGeometry(1, 96, 48);
        const NOISE = `float h31(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
          float vn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
                       mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
          float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vn3(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; } return s; }`;
        const mat = new THREE.ShaderMaterial({
          transparent: true, depthWrite: false, fog: false, side: THREE.FrontSide,
          uniforms: { uT: { value: 0 }, uHeat: { value: 1 }, uA: { value: 0 }, uSeed: { value: 0 } },
          vertexShader: `uniform float uT; uniform float uSeed; varying vec3 vD; varying vec3 vN; varying vec3 vV; varying float vBump;
            ${NOISE}
            void main(){
              vec3 d = normalize(position); vD = d;
              // 表面一團團往外鼓（翻滾的火球），雜訊隨時間往外、往上流動
              float b = fbm(d * 2.6 + vec3(uSeed, uSeed * 0.7 - uT * 0.9, uT * 0.4)) * 0.7 + fbm(d * 6.0 + vec3(uT * 0.7, uSeed, -uT)) * 0.3;
              vBump = b;
              vec3 p = d * (0.74 + 0.36 * b);      // 第 41.84 版：外緣最多約 1.05R（殺傷半徑）
              vN = normalize(normalMatrix * d);
              vec4 mv = modelViewMatrix * vec4(p, 1.0); vV = -mv.xyz;
              gl_Position = projectionMatrix * mv;
            }`,
          fragmentShader: `uniform float uT; uniform float uHeat; uniform float uA; uniform float uSeed; varying vec3 vD; varying vec3 vN; varying vec3 vV; varying float vBump;
            ${NOISE}
            void main(){
              float mu = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
              float n = fbm(vD * 4.0 + vec3(uSeed, -uT * 1.6, uT * 0.5));
              float n2 = fbm(vD * 11.0 + vec3(uT * 1.3, uSeed, uT));
              // 溫度：時間（uHeat）＋雜訊（冷熱不均的翻騰紋路）＋凸起處較熱、正對鏡頭的中心較熱（邊緣較冷）
              float heat = uHeat + (n - 0.5) * 1.0 + (n2 - 0.5) * 0.5 + (vBump - 0.5) * 0.7 + (mu - 0.6) * 0.8;
              vec3 smoke = vec3(0.34, 0.26, 0.2);
              vec3 red = vec3(1.1, 0.28, 0.04), ora = vec3(1.9, 0.75, 0.16), yel = vec3(2.6, 1.9, 0.75), wht = vec3(3.2, 3.0, 2.6);
              vec3 col = heat < 0.2 ? mix(smoke, red, smoothstep(-0.1, 0.2, heat))
                       : heat < 0.5 ? mix(red, ora, (heat - 0.2) / 0.3)
                       : heat < 0.85 ? mix(ora, yel, (heat - 0.5) / 0.35)
                       : mix(yel, wht, clamp((heat - 0.85) / 0.35, 0.0, 1.0));
              // 冷掉的地方一塊塊燒穿、透明；邊緣柔和（不是一顆硬邊的球）
              float a = uA * smoothstep(-0.35, 0.05, heat) * smoothstep(0.0, 0.35, mu);
              if (a < 0.004) discard;
              gl_FragColor = vec4(col, a);
            }`,
        });
        const m = new THREE.Mesh(this.fballGeo, mat); m.frustumCulled = false; regFx(m, 7.1); m.visible = false;
        this.scene.add(m); (this.scene.userData.mirrorHide ||= []).push(m);
        // 第 41.86 版：引爆瞬間的大閃光：一顆往外發亮的球（網格，不受貼圖像素上限影響），約 2.6 倍半徑，0.7 秒內淡掉
        const gm = new THREE.ShaderMaterial({
          transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,      // 鏡頭在閃光球裡面時也看得到
          uniforms: { uA: { value: 0 } },
          vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }',
          fragmentShader: 'uniform float uA; varying vec3 vN; varying vec3 vV; void main(){ float mu = abs(dot(normalize(vN), normalize(vV))); float k = pow(mu, 2.2) * uA * (gl_FrontFacing ? 1.0 : 0.5); gl_FragColor = vec4(vec3(1.0, 0.86, 0.6) * k * 1.6, k); }',
        });
        const glow = new THREE.Mesh(this.fballGeo, gm); glow.frustumCulled = false; regFx(glow, 7.2); glow.visible = false;
        this.scene.add(glow); (this.scene.userData.mirrorHide ||= []).push(glow);
        fb = { m, t: 1, life: 1, R: 1, rise: 0, glow }; this.fballs.push(fb);
      }
    }
    fb.m.position.copy(pos); fb.t = 0; fb.life = 3.4; fb.R = R; fb.rise = ground ? 0.09 : 0.05; fb.m.visible = true; fb.glow.position.copy(pos); fb.glow.visible = true;
    fb.m.rotation.set(0, rand(0, 6.28), 0);      // 只繞垂直軸轉：雜訊往上流的方向維持朝上
    (fb.m.material as THREE.ShaderMaterial).uniforms.uSeed.value = rand(0, 8);      // 小一點：手機的 sin 在大數值時精度不夠，雜訊會變成方塊
  }
  private updateFireballs(dt: number) {
    for (const fb of this.fballs) {
      if (fb.t >= 1) continue;
      fb.t += dt / fb.life;
      if (fb.t >= 1) { fb.m.visible = false; fb.glow.visible = false; continue; }
      const s = fb.t * fb.life, u = (fb.m.material as THREE.ShaderMaterial).uniforms;
      // 大小：0.2 秒內撐到 0.9R，之後慢慢長到約 1.08R
      const g = s < 0.2 ? 0.25 + 0.65 * (1 - Math.pow(1 - s / 0.2, 3)) : 0.9 + 0.05 * (1 - Math.exp(-(s - 0.2) / 0.9));
      // 第 41.86 版：火球整體放大到殺傷半徑的約 1.3 倍（使用者：視覺始終太小，要一個巨大的爆炸球體）
      fb.m.scale.setScalar(fb.R * g * 1.3);
      const gs = s < 0.7 ? s / 0.7 : 1; fb.glow.visible = s < 0.7; fb.glow.scale.setScalar(fb.R * (1.6 + 1.0 * gs)); fb.glow.position.copy(fb.m.position);
      (fb.glow.material as THREE.ShaderMaterial).uniforms.uA.value = s < 0.7 ? Math.pow(1 - gs, 1.5) * 1.2 : 0;
      fb.m.position.y += fb.R * fb.rise * dt;      // 熱氣往上浮
      u.uT.value = s;
      // 溫度：白熱 → 黃橘 → 1.2 秒後開始冷卻燒穿
      u.uHeat.value = s < 0.1 ? 1.5 : s < 0.9 ? 1.5 - 0.8 * (s - 0.1) / 0.8 : 0.7 - 1.2 * (s - 0.9) / 2.1;
      u.uA.value = Math.min(1, s / 0.04) * (s < 2.5 ? 1 : 1 - (s - 2.5) / 0.9);
    }
  }
  private shells: { m: THREE.Mesh; t: number; life: number; R: number }[] = [];
  private shellGeo: THREE.SphereGeometry | null = null;
  private burstShell(pos: THREE.Vector3, R: number) {
    let sh = this.shells.find((x) => x.t >= 1);
    if (!sh) {
      if (this.shells.length >= 4) sh = this.shells.reduce((a, b) => (a.t > b.t ? a : b));
      else {
        if (!this.shellGeo) this.shellGeo = new THREE.SphereGeometry(1, 48, 24);
        const mat = new THREE.ShaderMaterial({
          transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
          uniforms: { uA: { value: 0 }, uT: { value: 0 } },
          vertexShader: 'varying vec3 vN; varying vec3 vP; varying vec3 vV; void main(){ vN = normalize(normalMatrix * normal); vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }',
          fragmentShader: `uniform float uA; uniform float uT; varying vec3 vN; varying vec3 vP; varying vec3 vV;
            float h31(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
            float vn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
              return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
                         mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
            void main(){
              float mu = abs(dot(normalize(vN), normalize(vV)));
              float rim = pow(1.0 - mu, 3.5);
              // 從爆心往外放射的細紋（參考圖：球殼上一絲一絲的放射線）
              vec3 d = normalize(vP); float ang = length(d.xz) > 1e-4 ? atan(d.z, d.x) : 0.0, el = asin(clamp(d.y, -1.0, 1.0));
              float streak = vn3(vec3(ang * 22.0, el * 22.0, uT * 2.0)) * 0.6 + vn3(vec3(ang * 61.0, el * 61.0, 3.0)) * 0.4;
              float a = uA * (rim * (0.55 + 0.9 * streak) + 0.03 * streak);
              if (a < 0.003) discard;
              gl_FragColor = vec4(mix(vec3(0.75, 0.9, 1.0), vec3(1.0, 0.92, 0.78), rim) * a, a);
            }`,
        });
        const m = new THREE.Mesh(this.shellGeo, mat); m.frustumCulled = false; regFx(m, 7.25); m.visible = false;
        this.scene.add(m); (this.scene.userData.mirrorHide ||= []).push(m);
        sh = { m, t: 1, life: 1, R: 1 }; this.shells.push(sh);
      }
    }
    sh.m.position.copy(pos); sh.t = 0; sh.life = 0.9; sh.R = R; sh.m.visible = true;
  }
  private updateShells(dt: number) {
    for (const sh of this.shells) {
      if (sh.t >= 1) continue;
      sh.t += dt / sh.life;
      if (sh.t >= 1) { sh.m.visible = false; continue; }
      const e = 1 - Math.pow(1 - sh.t, 2.2), u = (sh.m.material as THREE.ShaderMaterial).uniforms;
      sh.m.scale.setScalar(sh.R * (0.3 + 0.72 * e));      // 第 41.71 版：球殼停在殺傷半徑（≈ 1.02R）
      u.uA.value = Math.min(1, sh.t * 14) * Math.pow(1 - sh.t, 1.6) * 0.75; u.uT.value = sh.t;
    }
  }
  shock(pos: THREE.Vector3, size: number) {
    if (this.shockWaves.length >= 8) this.shockWaves.shift();
    this.shockWaves.push({ p: pos.clone(), t: 0, life: 0.55 + 0.12 * size, size });
    const f = this.flashes[this.flashI++ % this.flashes.length]; f.l.position.copy(pos); f.t = 0; f.life = 0.35; f.i0 = 2.5e6 * size;
  }

  /**
   * 第 41.28 版：空中爆炸的煙。一個看不見的「殘骸」從爆炸點往下掉（越掉越快），沿途一直冒出煙團：
   * 煙團本身只是慢慢擴散、稍微往上飄，往下的是冒煙的位置，所以是一道往下拉長、逐漸變淡的煙；頭一秒半還帶著火
   */
  private fallers: { p: THREE.Vector3; v: THREE.Vector3; age: number; life: number; acc: number; S: number; bld?: boolean }[] = [];
  private updateFallers(dt: number) {
    for (let i = this.fallers.length - 1; i >= 0; i--) {
      const f = this.fallers[i];
      f.age += dt;
      if (f.age > f.life || f.p.y < Math.max(0, terrainHeight(f.p.x, f.p.z))) { this.fallers.splice(i, 1); continue; }
      f.v.x *= Math.exp(-0.6 * dt); f.v.z *= Math.exp(-0.6 * dt); f.v.y = Math.max(-75, f.v.y - 14 * dt);
      _p2.copy(f.p); f.p.addScaledVector(f.v, dt);
      f.acc += dt;
      const k = 1 - f.age / f.life, S = f.S;
      while (f.acc > 0.05) {
        f.acc -= 0.05;
        const c = rand(0.11, 0.2), bc = f.bld ? bldWisp() : null;      // 46.77：建築的殘骸拖灰煙（wisp 帶旗標）
        this.wisp.emit(_p.copy(f.p).addScaledVector(_p3.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)), 4 * S), rand(-1.5, 1.5), rand(0.5, 2.5), rand(-1.5, 1.5),
          rand(2.4, 3.4), (10 + 8 * k) * S, (34 + 14 * k) * S, bc ? bc[0] : c, bc ? bc[1] : c * 0.97, bc ? bc[2] : c * 0.94, 0.62 * k + 0.12, 0.9, 1.2);
        if (f.age < 1.5) this.fire.emit(f.p, 0, 0, 0, rand(0.18, 0.32), 9 * S, 4 * S, 1, 0.72, 0.38, 0.9 * (1 - f.age / 1.5), 0);
      }
    }
  }
  /** 碎片：自己往下掉、沿途拖煙（燒著的還有火） */
  private debris: { p: THREE.Vector3; v: THREE.Vector3; life: number; age: number; burn: boolean; acc: number; bld?: boolean }[] = [];
  private updateDebris(dt: number) {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.age += dt;
      if (d.age > d.life || d.p.y < 0) { this.debris.splice(i, 1); continue; }
      d.v.multiplyScalar(Math.exp(-0.35 * dt)); d.v.y -= 9.8 * dt;
      _p2.copy(d.p); d.p.addScaledVector(d.v, dt);
      d.acc += d.p.distanceTo(_p2);
      const k = 1 - d.age / d.life;
      while (d.acc > 4) {
        d.acc -= 4;
        const c = d.burn ? 0.22 : 0.4, bc = d.bld ? bldSmoke() : null;
        this.smoke.emit(d.p, rand(-1, 1), rand(-1, 1), rand(-1, 1), rand(1.8, 3), 3, 16, bc ? bc[0] : c, bc ? bc[1] : c, bc ? bc[2] : c, 0.6 * k, 1.2, 2);
        // 第 41.28 版：燒著的碎片火光加大加亮（遠處也看得到一顆顆拖著火的碎片）
        if (d.burn) this.fire.emit(d.p, 0, 0, 0, rand(0.25, 0.45), 8, 3, 1, 0.78, 0.42, 0.95 * k, 0);
      }
    }
  }
  /**
   * 第 44.02 版（使用者指定）：打在玩家機身上的機砲火花——和震盪束的受損火花一樣，一直以機身當下速度的 98% 跟著走
   *   （原本的火花粒子噴出後就停在空中，飛機很快，一下子就掉到後面）。改用會跟著走的火星
   */
  sparkOn(pos: THREE.Vector3, vel: THREE.Vector3) { this.sparksMoving(pos, vel, 8, 40, 0.3); }
  spark(pos: THREE.Vector3) {
    for (let i = 0; i < 4; i++) this.fire.emit(pos, rand(-40, 40), rand(-40, 40), rand(-40, 40), rand(0.12, 0.3), 2.5, 0.5, 1, 0.85, 0.4, 1, 3);
  }
  splash(pos: THREE.Vector3) {
    if (TERRAIN.flat) { this.smoke.emit(pos, rand(-3, 3), 7, rand(-3, 3), 0.9, 2, 7, 0.55, 0.47, 0.36, 0.55, 2); return; }      // 第 41.45 版：打靶場的地面：塵土
    this.smoke.emit(pos, 0, 14, 0, 0.7, 3, 9, 0.9, 0.95, 1, 0.6, 2);
  }
  /**
   * 飛彈尾跡：濃白煙（存活 6～8 秒、逐漸擴散）＋ 橘色火光拖曳 ＋ 噴口白熱光暈。
   * 第 40.7 版：煙的量加倍（每段路徑放兩倍的煙團、濃度提高），火光的亮度降到原本的三成。
   */
  missileTrail(prev: THREE.Vector3, pos: THREE.Vector3, burning: boolean) {
    // 第 41.12 版：煙改成密集、半透明、各自旋轉的雜訊煙團（受陽光照射），連成一道連續、自然擴散的煙；
    // 噴口的火光放在彈體尾端（原本放在彈體中心，整枚飛彈被光暈包住，看起來像彈體在發光）
    const d = prev.distanceTo(pos);
    _p2.subVectors(pos, prev); const len = _p2.length() || 1; _p2.multiplyScalar(1 / len);      // 飛行方向
    const tail = _p3.copy(pos).addScaledVector(_p2, -2.8);
    const n = Math.max(2, Math.min(24, Math.round(d / 3.2)));
    for (let i = 0; i < n; i++) {
      _p.lerpVectors(prev, tail, (i + Math.random()) / n);
      if (burning) {
        this.smoke.emit(_p, rand(-2, 2), rand(-2, 2), rand(-2, 2), rand(7, 10), 5.5, rand(28, 40), 0.92, 0.92, 0.94, 0.8, 0.9, 1.0);
        if (i % 3 === 0) this.fire.emit(_p, rand(-1, 1), rand(-1, 1), rand(-1, 1), rand(0.12, 0.22), 3.2, 1.2, 1, 0.5, 0.16, 0.3, 0);
      } else {
        this.smoke.emit(_p, rand(-2, 2), rand(-2, 2), rand(-2, 2), rand(2.5, 3.5), 2.2, 10, 0.85, 0.85, 0.88, 0.25, 1, 1);
      }
    }
    // 噴口的光暈改由飛彈模型上的精靈畫（GameView），跟著飛彈移動
  }

  flare(pos: THREE.Vector3) {
    this.fire.emit(pos, rand(-3, 3), rand(-3, 3), rand(-3, 3), 0.12, 16, 8, 1, 0.95, 0.75, 1, 0);
    if (Math.random() < 0.5) this.smoke.emit(pos, 0, 0, 0, 1.4, 2, 8, 0.95, 0.95, 0.95, 0.35, 1, 2);
  }
  /**
   * 燒毀目標冒出的黑煙柱（第 41.9 版）：濃黑的煙團往上升、越升越大、慢慢被風帶偏，一直升到幾百公尺高才散掉；底部偶爾有火光。
   * 每幀呼叫；size = 規模（地面防空 1、艦艇約 2），k = 強度（0～1，快熄滅時變小）。
   */
  private windT = Math.random() * 100;
  smokeColumn(pos: THREE.Vector3, size: number, dt: number, k = 1, soft = false) {
    this.windT += dt * 0.05;
    // 第 41.14 版：風大一點，煙柱斜斜地被吹成一道長長的煙（參考 AC7 地面目標的冒煙）；顏色有黑有灰
    const wx = 10 + 3 * Math.sin(this.windT), wz = 4 * Math.cos(this.windT * 0.7);
    const n0 = dt * 14 * k * Math.min(2, size);
    // 45.97（導演：會議中心黑煙濃度降 40%、數量減 20%，加入濃淡不一的灰煙）：soft = 會議中心用
    if (soft) {
      const ng = n0 * 0.55;
      for (let i = 0; i < Math.floor(ng) + (Math.random() < ng % 1 ? 1 : 0); i++) {
        const c = rand(0.2, 0.56);
        _p.set(pos.x + rand(-3, 3) * size, pos.y + rand(0, 3), pos.z + rand(-3, 3) * size);
        this.smoke.emit(_p, wx + rand(-2, 2), rand(7, 13) * (0.7 + 0.3 * size), wz + rand(-2, 2), rand(26, 34), 10 * size * rand(0.8, 1.2), (110 + rand(0, 50)) * size, c, c, c * 1.03, 0.72 * (0.4 + 0.6 * k) * rand(0.3, 0.8), 0.08, 1.6);
      }
    }
    const n = soft ? n0 * 0.7 * 0.8 : n0;
    for (let i = 0; i < Math.floor(n) + (Math.random() < n % 1 ? 1 : 0); i++) {
      const c = soft ? rand(0.04, 0.11) : Math.random() < 0.7 ? rand(0.04, 0.11) : rand(0.18, 0.3);
      _p.set(pos.x + rand(-3, 3) * size, pos.y + rand(0, 3), pos.z + rand(-3, 3) * size);
      // 上升加速度 2.4、阻力 0.12：最後約每秒 20 公尺往上飄；存在 20～28 秒，煙柱約 400～500 公尺高、往上越散越寬
      this.smoke.emit(_p, wx + rand(-2, 2), rand(7, 13) * (0.7 + 0.3 * size), wz + rand(-2, 2), rand(26, 34), 10 * size, (110 + rand(0, 50)) * size, c, c, c * 1.05, 0.72 * (0.4 + 0.6 * k) * (soft ? 0.6 : 1), 0.08, 1.6);
    }
    if (Math.random() < dt * 6 * k) this.fire.emit(_p.set(pos.x + rand(-2, 2) * size, pos.y, pos.z + rand(-2, 2) * size), rand(-2, 2), rand(4, 9), rand(-2, 2), rand(0.4, 0.8), 4 * size, 7 * size, 1, 0.5, 0.15, 0.8, 1, 2);
  }
  /**
   * 電磁砲（EML，第 41.9 版）：參考 AC7 的描述（極高速的單發彈、射出後留下殘留的衝擊波）。
   *   彈體：一條很亮的藍白色光條（約 140 公尺長、1.6 公尺寬）；
   *   射出瞬間：砲口一團藍白閃光，外加一圈往外擴散的衝擊波環；
   *   飛行途中：沿途留下淡淡的電離尾跡與一圈圈很快擴散、消失的衝擊波。
   */
  private slugMesh: THREE.Mesh | null = null;
  private slugPos = new Float32Array(64 * 4 * 3);
  private slugOther = new Float32Array(64 * 4 * 3);
  private slugMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    // 第 41.18 版：明顯三倍——加粗、更不透明、帶光暈，藍金色（金白色的彈芯、藍色的光暈）
    uniforms: { uWidth: { value: 1.7 }, uMinPx: { value: 0.009 } },
    vertexShader: this.tracerMat.vertexShader,
    fragmentShader: `
      varying vec2 vUv; varying float vHW;
      void main(){
        float e = 1.0 - (vUv.x / max(vHW, 1e-4)) * (vUv.x / max(vHW, 1e-4));
        float core = pow(e, 7.0), glow = pow(e, 1.8), halo = pow(e, 0.6);
        float along = mix(1.0, 0.12, vUv.y);
        vec3 col = vec3(1.0, 0.9, 0.62) * core * 2.4 + vec3(0.35, 0.65, 1.0) * glow * 1.6 + vec3(0.25, 0.5, 1.0) * halo * 0.45;
        gl_FragColor = vec4(col * along, min(1.0, core * 1.5 + glow + halo * 0.3) * along);
      }`,
  });
  private ensureSlugMesh() {
    if (this.slugMesh) return this.slugMesh;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.slugPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aOther', new THREE.BufferAttribute(this.slugOther, 3).setUsage(THREE.DynamicDrawUsage));
    const uv = new Float32Array(64 * 8), idx = new Uint16Array(64 * 6);
    for (let i = 0; i < 64; i++) { uv.set([-1, 0, 1, 0, -1, 1, 1, 1], i * 8); const o = i * 4; idx.set([o, o + 1, o + 2, o + 1, o + 3, o + 2], i * 6); }
    g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.slugMat.userData.fxDepth = true;
    this.slugMat.userData.fxRasterDepth = true;
    const m = new THREE.Mesh(g, this.slugMat); m.frustumCulled = false; m.renderOrder = 7;
    this.scene.add(m); (this.scene.userData.mirrorHide ||= []).push(m);
    return (this.slugMesh = m);
  }
  setSlugs(slugs: { pos: THREE.Vector3; vel: THREE.Vector3; start: THREE.Vector3; age: number }[], dt: number) {
    const mesh = this.ensureSlugMesh(), n = Math.min(64, slugs.length), P = this.slugPos, O = this.slugOther;
    for (let i = 0; i < n; i++) {
      const b = slugs[i], sp = b.vel.length() || 1;
      const len = Math.min(140, b.pos.distanceTo(b.start));
      const hx = b.pos.x, hy = b.pos.y, hz = b.pos.z, ex = hx - (b.vel.x / sp) * len, ey = hy - (b.vel.y / sp) * len, ez = hz - (b.vel.z / sp) * len, o = i * 12;
      P[o] = hx; P[o + 1] = hy; P[o + 2] = hz; P[o + 3] = hx; P[o + 4] = hy; P[o + 5] = hz;
      P[o + 6] = ex; P[o + 7] = ey; P[o + 8] = ez; P[o + 9] = ex; P[o + 10] = ey; P[o + 11] = ez;
      O[o] = ex; O[o + 1] = ey; O[o + 2] = ez; O[o + 3] = ex; O[o + 4] = ey; O[o + 5] = ez;
      O[o + 6] = hx; O[o + 7] = hy; O[o + 8] = hz; O[o + 9] = hx; O[o + 10] = hy; O[o + 11] = hz;
      // 沿途的電離尾跡與衝擊波環（這一幀飛過的路徑上，每 45 公尺一團）
      if (dt > 0) {
        const step = sp * dt, k = Math.max(1, Math.min(8, Math.round(step / 45)));
        for (let j = 0; j < k; j++) {
          const f = j / k;
          _p.set(hx - (b.vel.x / sp) * step * f, hy - (b.vel.y / sp) * step * f, hz - (b.vel.z / sp) * step * f);
          this.smoke.emit(_p, rand(-1, 1), rand(-1, 1), rand(-1, 1), rand(0.7, 1.1), 1.2, 5, 0.75, 0.88, 1, 0.66, 2);
          if (Math.random() < 0.35) { this.smoke.emit(_p, 0, 0, 0, 0.45, 2, 16, 0.85, 0.93, 1, 0.48, 0); this.fire.emit(_p, 0, 0, 0, 0.3, 3, 12, 0.45, 0.7, 1, 0.5, 0); }      // 第 41.18 版：沿途的衝擊波環明顯三倍，帶藍色光暈
        }
      }
    }
    mesh.geometry.setDrawRange(0, n * 6);
    (mesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (mesh.geometry.getAttribute('aOther') as THREE.BufferAttribute).needsUpdate = true;
  }
  // ---- 戰術雷射（TLS，第 41.24 版重做）
  //   光束：三層（白熱的細芯、紅橙色的內光、深紅色的外暈），沿光束有往前流動的亮紋與細微閃爍；充能時由細變粗、閃動。
  //   從正後方看光束幾乎是一個點，所以沿光束再撒一些會漂動的小光點，任何角度都看得出是一道雷射。
  //   落點：打到目標噴火花與熔融的亮光；打到地面燒出焦痕（剛燒到時是橘紅色的熾熱邊緣，慢慢冷卻變成焦黑，幾十秒後淡去）、冒煙與火星；
  //   打到海面冒出大量白色蒸氣、水面沸騰發亮。
  private beamMesh: THREE.Mesh | null = null;
  private beamPos = new Float32Array(BEAM_CAP * 4 * 3);
  private beamOther = new Float32Array(BEAM_CAP * 4 * 3);
  private beamPow = new Float32Array(BEAM_CAP * 4);
  private beamMat = new THREE.ShaderMaterial({
    // 預乘透明：外暈會蓋掉一部分背景（明亮的天空前面也看得到紅色的光暈，而不是被加亮成粉白色）
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { uWidth: { value: 4.2 }, uMinPx: { value: 0.014 }, uTime: { value: 0 } },
    vertexShader: this.tracerMat.vertexShader
      .replace('varying vec2 vUv;', 'varying vec2 vUv; varying float vLen; attribute float aPow; varying float vPow; varying float vBlue;')
      .replace('vUv = aUv;', 'vUv = aUv; vLen = length(aOther - position); float powerCode = mod(aPow, 4.0); vBlue = step(1.5, powerCode); vPow = powerCode - 2.0 * vBlue;')      // 第 42.1 版：aPow ≥ 2 = 藍白色的光束（Stingray 的雷射 CIWS），強度 = aPow − 2
      .replace('float w = max(uWidth, -a.z * uMinPx);', 'float w = max(uWidth, -a.z * uMinPx) * (0.35 + 0.65 * vPow);')
      .replace('gl_Position = projectionMatrix * a;', `
        gl_Position = projectionMatrix * a;
        if (aPow >= 4.0) {
          // Keep both cross-sections horizontal in screen space. Interpolate
          // the signed offset and width in screen space across both triangles.
          vec4 center = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          float halfWidth = projectionMatrix[0][0] * w / max(center.w, 1e-4);
          if (aUv.y > 0.5) {
            float nearZ = projectionMatrix[3][2] / (projectionMatrix[2][2] - 1.0);
            center = projectionMatrix * vec4(0.0, 0.0, -nearZ * 1.15, 1.0);
            center.y = -1.32 * center.w;
            halfWidth = 1.55;
          }
          gl_Position = center;
          gl_Position.x += aUv.x * halfWidth * center.w;
          vHW = halfWidth * center.w;
          vUv.x = aUv.x * vHW;
        }
      `),
    fragmentShader: `
      uniform float uTime; varying vec2 vUv; varying float vHW; varying float vLen; varying float vPow; varying float vBlue;
      float h1(float x) { return fract(sin(x * 91.7) * 43758.5); }
      void main(){
        float x = abs((vUv.x / max(vHW, 1e-4))), along = vUv.y * vLen;        // 0 = 終點、vLen = 機鼻
        float flick = 0.9 + 0.1 * h1(floor(uTime * 60.0)) ;
        float core = exp(-x * x * 160.0), inner = exp(-x * x * 20.0), halo = exp(-x * x * 4.0);
        float flow = 0.75 + 0.25 * sin(along * 0.09 - uTime * 55.0) * sin(along * 0.023 + uTime * 9.0);
        float tip = smoothstep(0.0, 6.0, along) * smoothstep(0.0, 4.0, vLen - along + 0.5);
        float p = vPow * (vPow < 0.999 ? 0.65 + 0.35 * h1(floor(uTime * 40.0) + 3.0) : 1.0);
        vec3 col = mix(vec3(1.0, 0.96, 0.93), vec3(0.94, 0.98, 1.0), vBlue) * core * 2.2 + mix(vec3(1.0, 0.16, 0.1), vec3(0.3, 0.68, 1.0), vBlue) * inner * 1.5 * flow + mix(vec3(0.8, 0.02, 0.08), vec3(0.08, 0.3, 0.85), vBlue) * halo * 0.45;
        float cov = clamp(inner * 0.7 + halo * 0.32, 0.0, 0.9);       // 光暈遮住背景的程度
        float edgeFade = 1.0 - smoothstep(0.65, 1.0, x);
        float opacity = tip * p * edgeFade;
        gl_FragColor = vec4(col * flick * opacity, cov * opacity);
      }`,
  });
  /** 第 42.15 版：給 Stingray 迷彩的遮擋用（雷射光束在 Stingray 前面時不被折射扭曲） */
  get beamObj(): THREE.Mesh { return this.ensureBeamMesh(); }
  private ensureBeamMesh() {
    if (this.beamMesh) return this.beamMesh;
    this.beamMat.userData.premul = true;      // 體積雲模式的雲遮擋／霧化要照預乘透明處理
    this.beamMat.userData.fxDepth = true;      // 第 42.16 版（審查：從雲層下方看，雷射穿透 3 km 厚的雲照樣清楚）：逐像素依雲的距離圖判斷在雲前或雲後
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.beamPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aOther', new THREE.BufferAttribute(this.beamOther, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aPow', new THREE.BufferAttribute(this.beamPow, 1).setUsage(THREE.DynamicDrawUsage));
    const uv = new Float32Array(BEAM_CAP * 8), idx = new Uint16Array(BEAM_CAP * 6);
    for (let i = 0; i < BEAM_CAP; i++) { uv.set([-1, 0, 1, 0, -1, 1, 1, 1], i * 8); const o = i * 4; idx.set([o, o + 1, o + 2, o + 1, o + 3, o + 2], i * 6); }
    g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    const m = new THREE.Mesh(g, this.beamMat); m.frustumCulled = false;
    regFx(m, 8, (c) => { let d = 1e9; for (const b of this.activeBeams) d = Math.min(d, segDist(c, b.s, b.e)); return d; });      // 第 42.12 版：依最近那一道光束換層
    this.scene.add(m); (this.scene.userData.mirrorHide ||= []).push(m);
    return (this.beamMesh = m);
  }
  // 焦痕：平放在地面上的貼片（一次繪製），每片各自的熱度、焦黑程度、亂數
  private burnCap = 640; private burnN = 0; private burnHead = 0;
  private burns: { x: number; y: number; z: number; age: number; size: number; rot: number; seed: number; q: THREE.Quaternion }[] = [];
  private burnMesh: THREE.InstancedMesh | null = null;
  // 每道光束各自記錄上一個焦痕點（多架飛機同時照地面時不會互相連線）
  private lastBurn = Array.from({ length: 8 }, () => new THREE.Vector3(1e9, 0, 0)); private lastBurnT = new Float32Array(8); private lastEmber = Array.from({ length: 8 }, () => new THREE.Vector3(1e9, 0, 0));
  private ensureBurnMesh() {
    if (this.burnMesh) return this.burnMesh;
    const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
      vertexShader: `varying vec2 vUv; varying vec3 vIc;
        ${CURV_GLSL}
        void main(){ vUv = uv; vIc = instanceColor; gl_Position = projectionMatrix * curveMV(modelViewMatrix * instanceMatrix * vec4(position, 1.0)); }`,
      fragmentShader: `varying vec2 vUv; varying vec3 vIc;
        float hs(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float ns(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hs(i), hs(i + vec2(1.0, 0.0)), f.x), mix(hs(i + vec2(0.0, 1.0)), hs(i + vec2(1.0, 1.0)), f.x), f.y); }
        void main(){
          float heat = vIc.r, charA = vIc.g; vec2 o = vec2(vIc.b * 37.0, vIc.b * 91.0);
          vec2 p = vUv - 0.5; float r = length(p) * 2.0;
          float n = ns(p * 7.0 + o) * 0.6 + ns(p * 19.0 + o * 1.7) * 0.4;
          float rr = r + (n - 0.5) * 0.55;
          float ch = 1.0 - smoothstep(0.55, 1.0, rr);                       // 焦黑的範圍（邊緣不規則）
          float core = 1.0 - smoothstep(0.0, 0.65, rr + (n - 0.5) * 0.3);   // 中心：最熱（邊緣不規則，沒有一圈圈的環）
          float glow = heat * core * (0.45 + 0.75 * n);
          vec3 charC = vec3(0.045, 0.038, 0.032) * (0.7 + 0.6 * n);
          vec3 glowC = mix(vec3(0.75, 0.1, 0.02), vec3(1.0, 0.43, 0.16), clamp(heat * heat * core * 1.3, 0.0, 1.0));   // 剛燒到：黃白 → 橘 → 暗紅
          vec3 col = charC + glowC * glow * 1.8;
          float a = max(ch * charA * (1.0 - smoothstep(0.0, 0.85, heat)) * 0.88, min(1.0, glow));
          if (a < 0.01) discard;
          gl_FragColor = vec4(col, a);
        }`,
    });
    const m = new THREE.InstancedMesh(g, mat, this.burnCap);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.burnCap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.count = 0; m.frustumCulled = false; m.renderOrder = 3;
    this.scene.add(m); (this.scene.userData.mirrorHide ||= []).push(m);
    return (this.burnMesh = m);
  }
  private addBurn(p: THREE.Vector3, size: number) {
    // 貼合地形的坡度：用地形高度的差分求法線，焦痕平貼在斜坡上
    const e = 3, hx = terrainHeight(p.x + e, p.z) - terrainHeight(p.x - e, p.z), hz = terrainHeight(p.x, p.z + e) - terrainHeight(p.x, p.z - e);
    _p3.set(-hx, 2 * e, -hz).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(_Y, _p3).multiply(new THREE.Quaternion().setFromAxisAngle(_Y, Math.random() * 6.283));
    const y = Math.max(p.y, terrainHeight(p.x, p.z));
    const b = { x: p.x, y, z: p.z, age: 0, size, rot: 0, seed: Math.random(), q };
    if (this.burns.length < this.burnCap) this.burns.push(b); else { this.burns[this.burnHead] = b; this.burnHead = (this.burnHead + 1) % this.burnCap; }
  }
  private _bm = new THREE.Matrix4(); private _bq = new THREE.Quaternion(); private _bs = new THREE.Vector3();
  private updateBurns(dt: number) {
    if (!this.burns.length) return;
    const m = this.ensureBurnMesh(), ic = m.instanceColor!.array as Float32Array;
    let n = 0;
    for (const b of this.burns) {
      b.age += dt;
      const charA = b.age < 40 ? 1 : Math.max(0, 1 - (b.age - 40) / 20);
      if (charA <= 0) continue;
      const heat = Math.pow(Math.max(0, 1 - Math.max(0, b.age - 3)), 1.55);
      this._bs.set(b.size, 1, b.size * 0.8);
      this._bm.compose(_p3.set(b.x, b.y + 0.5, b.z), b.q, this._bs);
      m.setMatrixAt(n, this._bm); ic[n * 3] = heat; ic[n * 3 + 1] = charA; ic[n * 3 + 2] = b.seed;
      n++;
    }
    this.burns = this.burns.filter((b) => b.age < 60); this.burnHead = this.burnHead % Math.max(1, this.burnCap);
    m.count = n; m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true;
  }
  private beamT = 0;
  activeBeams: { s: THREE.Vector3; e: THREE.Vector3; power: number }[] = [];
  /** 第 41.36 版：後燃器（含 High-G）噴嘴後方的熱擾動，GameView 每幀填入（物件重複使用），PostFX 讀取 */
  plumes = Array.from({ length: 6 }, () => ({ s: new THREE.Vector3(), e: new THREE.Vector3(), w: 2, power: 0 }));
  plumeN = 0;
  setBeams(beams: { s: THREE.Vector3; e: THREE.Vector3; surf: string; power: number; blue?: boolean; extendBack?: number }[], dt: number) {
    this.updateBurns(dt);
    const mesh = this.ensureBeamMesh(), n = Math.min(BEAM_CAP, beams.length), P = this.beamPos, O = this.beamOther, W = this.beamPow;
    this.activeBeams = beams;      // 第 41.36 版：後製的熱擾動讀這個
    this.beamT += dt; this.beamMat.uniforms.uTime.value = this.beamT;
    for (let i = 0; i < n; i++) {
      const { s: a, e: b, surf, power } = beams[i], o = i * 12, bl = !!beams[i].blue, cg = bl ? 0.75 : 0.45, cb = bl ? 1 : 0.38, cr = bl ? 0.55 : 1;
      // 起點（機鼻）是 vUv.y = 1 那一端
      const len = a.distanceTo(b);
      _p2.subVectors(b, a).multiplyScalar(1 / Math.max(len, 1));
      const start = _p.copy(a).addScaledVector(_p2, -(beams[i].extendBack ?? 0));
      P.set([b.x, b.y, b.z, b.x, b.y, b.z, start.x, start.y, start.z, start.x, start.y, start.z], o);
      O.set([start.x, start.y, start.z, start.x, start.y, start.z, b.x, b.y, b.z, b.x, b.y, b.z], o);
      W.fill(power + (bl ? 2 : 0) + (beams[i].extendBack ? 4 : 0), i * 4, i * 4 + 4);
      if (dt <= 0) continue;
      // 機鼻：發射口的強光
      if (!bl && power > 0.1) {
        this.fire.emit(_p.copy(a).addScaledVector(_p2, beams[i].extendBack ? 12 : 0), 0, 0, 0, 0.08,
          10 + 4 * Math.sin(this.beamT * 41), 18, 1, 0.035, 0.018, 0.62 * power, 0);
        this.fire.emit(_p, 0, 0, 0, 0.055, 4, 7, 1, 0.24, 0.12, 0.9 * power, 0);
      }
      this.fire.emit(a, 0, 0, 0, 0.05, 6 + 4 * power, 3, cr, cg, cb, 0.95, 0);
      this.fire.emit(_p.copy(a).addScaledVector(_p2, 3), 0, 0, 0, 0.04, 14 * power, 6, cr, cg * 0.7, cb * 0.7, 0.5, 0);
      // 沿光束漂動的小光點（從任何角度看都有體積感）
      const k = Math.min(10, Math.round(len / 160));
      for (let j = 0; j < k; j++) if (Math.random() < 0.7) {
        _p.copy(a).addScaledVector(_p2, Math.random() * len);
        this.fire.emit(_p, rand(-2, 2), rand(-1, 2), rand(-2, 2), rand(0.15, 0.35), rand(1.5, 3.2) * power, 0.4, cr, bl ? 0.7 : 0.35, bl ? 1 : 0.3, 0.9, 1);
      }
      if (power < 0.05) continue;
      if (surf === 'air') {
        // 打在機體上：熔融的亮光、四濺的火星、黑煙

        if (Math.random() < dt * 25) this.sparks(b, 4, 90, 0.7, 0.2);
        if (Math.random() < dt * 14) this.wisp.emit(b, rand(-3, 3), rand(2, 6), rand(-3, 3), rand(1.5, 2.5), 6, 18, 0.45, 0.42, 0.4, 0.75, 1, 2);
      } else if (surf === 'ground') {
        // 打在地面：白熱的燒灼點、竄起的火焰、火星、往上冒的黑煙；沿著光束掃過的路徑留下一串焦痕
        this.fire.emit(b, 0, 2, 0, 0.06, 9, 10, 1, 0.8, 0.55, 1, 0);
        if (Math.random() < dt * 30) this.sparks(b, 3, 60, 0.9, 0.9);
        if (Math.random() < dt * 22) this.flame.emit(_p.set(b.x + rand(-2, 2), b.y + 1.5, b.z + rand(-2, 2)), 0, rand(0.5, 1.4), 0, rand(0.6, 1.1), rand(5, 8), rand(7, 10), 1, 1, 1, 0.95, 1, 0);
        if (Math.random() < dt * 16) this.wisp.emit(_p.set(b.x, b.y + 8, b.z), rand(-2, 2), rand(14, 22), rand(-2, 2), rand(7, 10), 20, rand(100, 140), 0.3, 0.29, 0.28, 0.85, 0.5, 4);      // 黑煙柱：遠處（1～3 公里）也看得到
        // 焦痕：光束掃得快時，上一個點到這一點之間補滿（每 4 公尺一片，彼此重疊成一條連續的焦黑帶）
        const lb = this.lastBurn[i], le = this.lastEmber[i], gap = lb.distanceTo(b), fresh = this.beamT - this.lastBurnT[i] > 0.3;
        if (gap > 4 || this.beamT - this.lastBurnT[i] > 0.2) {
          const steps = gap > 400 || fresh ? 1 : Math.min(40, Math.max(1, Math.round(gap / 4)));
          for (let j = 1; j <= steps; j++) {
            _p.lerpVectors(lb, b, steps === 1 ? 1 : j / steps);
            this.addBurn(_p, rand(9, 13));
            // 焦痕上留下的殘火：每隔十幾公尺一團，光束掃過之後還會燒一陣子
            if (le.distanceToSquared(_p) > 14 * 14) {
              le.copy(_p);
              this.flame.emit(_p3.set(_p.x + rand(-2, 2), _p.y + 1.5, _p.z + rand(-2, 2)), 0, 0.5, 0, rand(0.9, 1.6), rand(4, 6), rand(5, 8), 1, 0.9, 0.85, 0.85, 1, 0);
              if (Math.random() < 0.5) this.wisp.emit(_p3.set(_p.x, _p.y + 8, _p.z), rand(-1, 1), rand(8, 13), rand(-1, 1), rand(6, 9), 14, rand(60, 85), 0.36, 0.34, 0.32, 0.65, 0.5, 3);
            }
          }
          lb.copy(b); this.lastBurnT[i] = this.beamT;
        }
      } else if (surf === 'sea') {
        // 打在海面：大量白色蒸氣往上冒、水面沸騰發亮、少量水花
        this.fire.emit(_p.set(b.x, 0.5, b.z), 0, 0, 0, 0.08, 16, 22, 1, 0.8, 0.65, 1, 0);
        // 蒸氣柱：往上衝得快、越往上越大，飄散得慢；光束掃過的路徑留下一整排
        for (let j = 0; j < 2; j++) if (Math.random() < dt * 22) this.wisp.emit(_p.set(b.x + rand(-5, 5), 3, b.z + rand(-5, 5)), rand(-3, 3), rand(24, 38), rand(-3, 3), rand(6, 8.5), 18, rand(100, 140), 1.95, 2.0, 2.08, 0.8, 0.5, 5);
        if (Math.random() < dt * 20) this.smoke.emit(_p.set(b.x, 0.6, b.z), rand(-10, 10), rand(6, 14), rand(-10, 10), rand(0.7, 1.2), 1.5, 5, 0.95, 0.97, 1, 0.75, 1.2, -9.8);
      }
    }
    mesh.geometry.setDrawRange(0, n * 6);
    (mesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (mesh.geometry.getAttribute('aOther') as THREE.BufferAttribute).needsUpdate = true;
    (mesh.geometry.getAttribute('aPow') as THREE.BufferAttribute).needsUpdate = true;
  }
  /** 電磁砲射出的瞬間：砲口藍白閃光＋往外擴散的衝擊波環 */
  /**
   * 第 41.45 版：音爆（突破音速的瞬間）。S = 機體大小倍率。
   *   爆震：機頭的激波跟著飛機走，畫面折射從機身往外急速擴散；機尾的第二道激波（N 型波的後震）留在原地、稍晚、較弱。
   *   凝結環：垂直於航向的一圈白色水氣瞬間往外炸開，跟著飛機一起走一小段後散掉；中心一下白閃。
   */
  sonicBoom(pos: THREE.Vector3, dir: THREE.Vector3, vel: THREE.Vector3, S: number, follow?: THREE.Vector3) {
    const add = (w: any) => { if (this.shockWaves.length >= 8) this.shockWaves.shift(); this.shockWaves.push(w); };
    // 第 41.47 版：持續時間 3 倍、擴散速度減半
    add({ p: pos.clone(), t: 0, life: 2.55, size: 0, r0: 3 * S, rv: 47.5 * S, amp: 1.5, follow, nonExplosion: true });
    // 第 42.14 版（使用者指定）：只留第一道（最明顯的那一次），後面較弱的第二道激波拿掉
    const ax = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(dir, ax).normalize(), v = new THREE.Vector3().crossVectors(dir, u).normalize();
    const N = 44;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2 + rand(-0.05, 0.05), cx = Math.cos(a), sy = Math.sin(a), sp = rand(32, 52) * S;
      const rx = u.x * cx + v.x * sy, ry = u.y * cx + v.y * sy, rz = u.z * cx + v.z * sy;
      _p.copy(pos).addScaledVector(dir, rand(-1.5, 1.5) * S); _p.x += rx * 2.5 * S; _p.y += ry * 2.5 * S; _p.z += rz * 2.5 * S;
      this.smoke.emit(_p, vel.x * 0.94 + rx * sp * 0.5, vel.y * 0.94 + ry * sp * 0.5, vel.z * 0.94 + rz * sp * 0.5, rand(2.1, 3.45), 2.6 * S, 12 * S, 0.97, 0.98, 1, 0.8, 1.2);
      if (i % 2 === 0) this.smoke.emit(_p, vel.x * 0.9 + rx * sp * 0.28, vel.y * 0.9 + ry * sp * 0.28, vel.z * 0.9 + rz * sp * 0.28, rand(2.7, 4.2), 3.5 * S, 15 * S, 0.93, 0.95, 0.98, 0.45, 1.0);
    }
    this.fire.emit(pos, vel.x, vel.y, vel.z, 0.12, 10 * S, 22 * S, 0.85, 0.92, 1, 0.55, 0);
  }
  railShot(pos: THREE.Vector3, dir: THREE.Vector3) {
    // 第 41.36 版：衝擊波環也有氣流擠壓（畫面折射），和爆炸同一套，較小、較快
    if (this.shockWaves.length >= 8) this.shockWaves.shift();
    this.shockWaves.push({ p: pos.clone(), t: 0, life: 0.4, size: 0, r0: 1.5, rv: 26, amp: 0.6, nonExplosion: true });      // 第 41.37 版：和白色衝擊波環同一個位置、同樣大小一起擴散（約 1.5→12 公尺），不再大到超出半個畫面
    this.fire.emit(pos, 0, 0, 0, 0.09, 9, 2, 0.75, 0.9, 1, 1, 0);
    this.fire.emit(pos, dir.x * 60, dir.y * 60, dir.z * 60, 0.14, 6, 3, 0.6, 0.85, 1, 0.9, 1);
    // 垂直於射擊方向的一圈
    const ax = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(dir, ax).normalize(), v = new THREE.Vector3().crossVectors(dir, u).normalize();
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2, cx = Math.cos(a), sy = Math.sin(a);
      const vx = (u.x * cx + v.x * sy) * 38 + dir.x * 25, vy = (u.y * cx + v.y * sy) * 38 + dir.y * 25, vz = (u.z * cx + v.z * sy) * 38 + dir.z * 25;
      this.smoke.emit(pos, vx, vy, vz, 0.55, 1.5, 6, 0.85, 0.93, 1, 1.0, 3.5);
      this.fire.emit(pos, vx * 1.1, vy * 1.1, vz * 1.1, 0.4, 1.8, 5, 0.5, 0.75, 1, 0.8, 3);      // 第 41.18 版：衝擊波環明顯三倍：不透明的白環＋一圈藍金色的光
      if (i % 2 === 0) this.fire.emit(pos, vx * 0.8, vy * 0.8, vz * 0.8, 0.3, 1.4, 3.5, 1, 0.82, 0.45, 0.7, 3);
    }
  }
  damageSmoke(pos: THREE.Vector3, heavy: boolean) {
    const c = heavy ? 0.12 : 0.4;
    this.smoke.emit(pos, rand(-3, 3), rand(-3, 3), rand(-3, 3), heavy ? 2.6 : 1.6, 3, heavy ? 16 : 9, c, c, c, heavy ? 0.7 : 0.4, 1, 3);
    if (heavy && Math.random() < 0.4) this.fire.emit(pos, rand(-4, 4), rand(-4, 4), rand(-4, 4), 0.25, 5, 2, 1, 0.55, 0.15, 0.9, 1);
  }
  /**
   * 低空掠海激起的水花：高度低於 200 ft（61 公尺）才有；飛得越低、空速越高，水花越高、越白、越濃。
   * pos = 機體位置，vel = 速度向量，speed = 空速（m/s），alt = 離海面的高度（公尺）。
   */
  /**
   * 低空掠海的水花（第 41 版重做）。飛機、飛彈、敵我都用同一套：
   *   - 水花出現在機體「後方」：下洗氣流要一小段時間才打到海面，所以起點落在機尾後面，而不是機腹正下方
   *   - 水霧一開始被氣流帶著往前衝一小段、很快就被空氣拖住留在原地：從機尾開始往後甩出一道水幕，
   *     後面在海面上拉出一條長長的白色尾跡，停留 2.5～6 秒才散
   *   - 高度與大小是原本的 200%
   * scale = 大小倍率（飛彈較小）；maxAlt = 這個高度以上不起水花
   */
  spray(pos: THREE.Vector3, vel: THREE.Vector3, speed: number, alt: number, dt: number, scale = 1, maxAlt = 61) {
    const ka = 1 - alt / maxAlt, ks = Math.min(1, Math.max(0, (speed - 90) / 210));      // 空速約 175 kt 以下不起水花，約 580 kt 以上最強
    const k = Math.pow(Math.max(0, ka), 1.2) * ks;
    if (k < 0.03) return;
    const h = Math.hypot(vel.x, vel.z) || 1, dx = vel.x / h, dz = vel.z / h;
    // 沿著這一幀飛過的路徑平均灑下水花（每公尺的數量固定），幀率高低看起來都一樣連續
    const dist = speed * dt, n = Math.min(24, Math.floor(dist * (0.22 + 0.42 * k) * Math.min(1, 0.5 + scale * 0.5) + Math.random()));
    const lag = (7 + alt * 0.3) * scale + 3;      // 起點在機尾後方：飛得越高，氣流越晚打到海面
    for (let i = 0; i < n; i++) {
      const lat = rand(-1, 1) * (2.25 + 10.5 * k) * scale, back = lag + rand(0, dist) + rand(0, 6) * scale, out = Math.sign(lat) * rand(2.2, 6 + 12 * k);
      _p.set(pos.x - dz * lat - dx * back, 0.4, pos.z + dx * lat - dz * back);
      const c = 0.74 + 0.26 * k;      // 越強越白
      const f = rand(0.3, 0.62);      // 起初帶著前進速度，但阻力大，零點幾秒內就被拖住：水霧一直落在機尾後面，不會跟著飛機跑到機腹下
      const core = Math.random() < 0.3;      // 三成是又高又濃的水柱，其餘是貼著海面散開的水霧
      this.smoke.emit(_p, dx * speed * f - dz * out, (core ? rand(9, 14 + 22 * k) : rand(3, 6 + 12 * k)) * scale, dz * speed * f + dx * out,
        rand(2.5, 3.6 + 2.6 * k), (5 + 7 * k) * scale, (core ? 20 + 30 * k : 14 + 26 * k) * scale, c, Math.min(1, c + 0.02), Math.min(1, c + 0.05), (core ? 0.34 + 0.5 * k : 0.22 + 0.42 * k), 3.4, core ? -7 : -2.5);
    }
  }
  vapor(pos: THREE.Vector3, strength: number) {
    this.smoke.emit(pos, 0, 0, 0, 0.45 + strength * 0.4, 1.2, 3 + strength * 3, 1, 1, 1, 0.28 * strength, 1);
  }
}
