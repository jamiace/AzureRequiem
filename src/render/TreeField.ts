import { D03_PORTALS } from '../world/d03Portals';
import { freeTexAfterUpload } from './freeCpu';
import * as THREE from 'three';
import { BUILD_MS, finishJob, runJob, type BuildJob } from './buildBudget';
import { d03Cover, terrainHeightSigned, visualHeight, terrainMap } from '../world/terrain';
import { IMPOSTOR } from './treeImpostorData';
import { d03GroundY } from './d03Ground';
import { insideBuilding, VIADUCT_NEAR } from './Buildings';
import { ROADS, roadSdfAt } from './d03Tex';
import { D03_LMK } from '../world/d03Landmarks';
import { tunnelAt } from '../world/tunnel';
import { d03ShoreDist } from '../world/d03Water';
import { D03_TUNNELS } from '../world/d03Tunnels';
import { tunApproachDist } from '../world/d03TunApproach';
import { onAirportPavement } from '../world/d03AirportMask';
import { onBodyStreet } from '../world/d03StreetMask';
import { onSportsField } from '../world/d03SportsMask';
import { TREE_BURN, TB, TB_NEVER, type BurnZone } from '../world/treeBurn';
import { TREE_FIRE } from './TreeFire';
import colJpg from '../../assets/trees/impostor_col.jpg';
import norJpg from '../../assets/trees/impostor_nor.jpg';
import alphaPng from '../../assets/trees/impostor_alpha.png';

/**
 * 第三關的樹（第 45.25 版）：用真實的樹木模型（Poly Haven，CC0）烘焙成的替身貼圖畫。
 *   每種樹從 8 個方位、3 個仰角（0°、35°、70°）各拍一張顏色、法線與透明度（沙盒裡的烘焙頁，見 treeImpostorData.ts）；
 *   畫面上是一片面向鏡頭的四邊形，依「鏡頭在這棵樹的哪個方位、多高的仰角」從最接近的 4 張混合，用烘焙的法線受光，
 *   所以從側面、斜上方、正上方看都是立體的樹，而且受光方向正確。
 * 分布：鏡頭附近 3.5 km 內，以 1 km 為一塊動態建立（每一格最多建一塊）。林地約每 11 m 一棵；農地、草地零星幾棵；市區有行道樹。
 *   樹種依地點（7 種）：低海拔兩種闊葉大樹為主，中海拔混入小喬木；成片的竹林、較高處的針葉造林；農地邊的檳榔與竹叢；
 *   市區是樹冠展開的行道樹。每棵大小、方向、色調都不同，每 90 m 一片另有整體色差。
 *   更遠的地方由地形畫出樹冠色（依地表資料的林地比例），遠看是連續的森林。
 */
/** 第 45.28 版（使用者回報：可視距離的隱藏太粗糙）【提案】樹的範圍 3.5 → 7 km：以前 3.5 km 外整片沒有樹，邊緣是一格一格的直線（1 km 的塊）；
 *  現在依「樹在畫面上多大」和「水平距離」一棵一棵退場（最後 1.5 km 漸漸變稀），沒有塊的邊 */
const CHUNK = 1008, R_TREE = 7000, SPACING = 11;
/** 細緻度（第 45.25 版）：鏡頭 1.6 km 外的塊只種 45% 的樹（留下的放大一點，樹冠覆蓋率不掉）；鏡頭靠近時那一塊重建成全密度 */
const LOD_NEAR = 1600, LOD_KEEP = 0.45, LOD_GROW = 1.18;
/** 第 45.28 版【提案】第三級細緻度：3.6 km 外只種 18% 的樹，每棵放大 1.5 倍（遠處一片林子在畫面上的濃密程度接近，實例數少很多） */
const LOD_FAR = 3600, LOD2_KEEP = 0.18, LOD2_GROW = 1.5;
const R_SYNC = 4500;
const lodOf = (d: number) => (d < LOD_NEAR ? 0 : d < LOD_FAR ? 1 : 2);
/** 每公尺在畫面上幾個像素（距離 1 m 處）：由 WorldView 每幀更新，用來依「樹在畫面上多大」淡出 */
export const TREE_PIX = { value: 900.0 };
const SPECIES = IMPOSTOR.species;
function hash2(i: number, j: number, k: number): number {
  let h = (i * 374761393 + j * 668265263 + k * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const _cov = { built: 0, tree: 0, crop: 0, grass: 0 };
const _zones: BurnZone[] = [], _xs = new Float32Array(7);
/** 第 45.28 版：不種樹的地標範圍（三重綜合運動場的跑道與場內、司令台、向日葵廣場；外圍 4 m） */
const NO_TREE = [D03_LMK.trackOut, D03_LMK.stand, D03_LMK.plaza].map((P) => {
  const bb = [1e9, 1e9, -1e9, -1e9]; for (let i = 0; i < P.length; i += 2) { bb[0] = Math.min(bb[0], P[i]); bb[1] = Math.min(bb[1], P[i + 1]); bb[2] = Math.max(bb[2], P[i]); bb[3] = Math.max(bb[3], P[i + 1]); }
  return { P, bb };
});
/** 45.99：山區隧道洞門（D03_PORTALS）前面不種樹：洞門往外 20 m、兩側翼牆外 14 m（256 m 格子索引） */
const PORTAL_IDX = new Map<number, number[]>();
D03_PORTALS.forEach((P, i) => { for (let a = Math.floor((P.x - 120) / 256); a <= Math.floor((P.x + 120) / 256); a++) for (let b = Math.floor((P.z - 120) / 256); b <= Math.floor((P.z + 120) / 256); b++) { const k = a * 65536 + b; (PORTAL_IDX.get(k) || PORTAL_IDX.set(k, []).get(k)!).push(i); } });
function nearPortal(x: number, z: number): boolean {
  const L = PORTAL_IDX.get(Math.floor(x / 256) * 65536 + Math.floor(z / 256)); if (!L) return false;
  for (const i of L) {
    const P = D03_PORTALS[i], rx = x - P.x, rz = z - P.z, s = rx * P.dx + rz * P.dz, o = -rx * P.dz + rz * P.dx;
    if (s < -60 || s > 3) continue;
    let o0 = 1e9, o1 = -1e9; for (const [c, w] of P.o) { o0 = Math.min(o0, c - w / 2); o1 = Math.max(o1, c + w / 2); }
    if (o > o0 - 22 && o < o1 + 22) return true;
  }
  return false;
}
function noTree(x: number, z: number): boolean {
  if (nearPortal(x, z)) return true;
  if (tunApproachDist(x, z) < 6) return true;
  if (onAirportPavement(x, z)) return true;
  if (onSportsField(x, z)) return true;      // 46.14：跑道、球場、泳池上不種樹
  if (onBodyStreet(x, z)) return true;      // 46.13：大台北的街、巷（立體路面）上不種樹      // 46.13：機場跑道、滑行道、停機坪上不種樹      // 46.00：大條隧道的洞口段與引道兩側 6 m 內不種樹
  if (Math.hypot(x - 16230, z - 26105) < 160) return true;      // 45.28：國際會議中心（取代三重聯合醫院）的用地
  { const t = tunnelAt(x, z, true, 10, 6); if (t) { const c = D03_TUNNELS[t.bore].cut || [150, 150]; if (t.s < c[0] + 20 || t.len - t.s < c[1] + 20) return true; } }      // 45.28：觀音山隧道的洞口（挖開的地方、洞門）
  for (const { P, bb } of NO_TREE) {
    if (x < bb[0] - 4 || x > bb[2] + 4 || z < bb[1] - 4 || z > bb[3] + 4) continue;
    const n = P.length / 2; let inside = false, dmin = 1e9;
    for (let k = 0, j = n - 1; k < n; j = k++) {
      const xi = P[k * 2], zi = P[k * 2 + 1], xj = P[j * 2], zj = P[j * 2 + 1];
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
      const dx = xj - xi, dz = zj - zi, t = Math.max(0, Math.min(1, ((x - xi) * dx + (z - zi) * dz) / (dx * dx + dz * dz || 1)));
      dmin = Math.min(dmin, Math.hypot(x - xi - dx * t, z - zi - dz * t));
    }
    if (inside || dmin < 4) return true;
  }
  return false;
}

/** 47.xx：樹依水平距離淡出的範圍（第三關 7 km，鏡頭附近才建；第一、二關的島一次整座建好，不依距離，只依畫面上的大小淡出）。WorldView 依地圖每幀設定 */
export const TREE_FAR = { value: R_TREE };
export const TREE_RANGE_D03 = R_TREE;
/** 47.xx：替身樹的材質、四邊形與貼圖（第三關 TreeField 與第一、二關島上的樹共用同一份：同一個著色器、同一組樹種貼圖） */
export interface TreeImpostor {
  mat: THREE.MeshLambertMaterial; geo: THREE.BufferGeometry; ready: boolean;
  /** 47.xx：每個樹種貼圖的平均顏色（線性、依不透明度加權；7 種 × rgb）。貼圖讀好才有 */
  mean: Float32Array;
  /** 貼圖讀好時呼叫（已經讀好的話 whenReady 當下就呼叫） */
  whenReady(fn: () => void): void;
}
let SHARED: TreeImpostor | null = null;
export function treeImpostor(prepMat: (m: THREE.Material) => void): TreeImpostor {
  if (SHARED) return SHARED;
  const uTex = { col: { value: null as THREE.DataArrayTexture | null }, nor: { value: null as THREE.DataArrayTexture | null } };
  const g = new THREE.PlaneGeometry(1, 1); g.translate(0, 0.5, 0);      // 四邊形：寬 1、高 1，底邊中心在原點
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const waits: (() => void)[] = [];
  const S: TreeImpostor = { mat, geo: g, ready: false, mean: new Float32Array(SPECIES.length * 3), whenReady: (fn) => { if (S.ready) fn(); else waits.push(fn); } };
  SHARED = S;
  loadTextures(uTex, S.mean, () => { S.ready = true; for (const fn of waits.splice(0)) fn(); });
  {
    const fw = IMPOSTOR.frame, nAz = IMPOSTOR.az, nEl = IMPOSTOR.el.length;
    mat.defines = { TREE_IMPOSTOR: 1 };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.tTC = uTex.col; sh.uniforms.tTN = uTex.nor; sh.uniforms.uTreePix = TREE_PIX; sh.uniforms.uBurnT = TREE_BURN.uT; sh.uniforms.uTreeFar = TREE_FAR;
      sh.vertexShader = `uniform float uTreePix; uniform float uBurnT; uniform float uTreeFar; attribute vec4 aTree; attribute vec4 aBurn; varying vec4 vBurn; varying vec4 vTree; varying vec4 vFr; varying vec2 vTuv; varying float vYaw; varying float vFade;
\n` + sh.vertexShader.replace('#include <begin_vertex>', `
        // 面向鏡頭的四邊形：中心在樹的半高，大小 = 拍攝範圍（2 × half）× 這棵樹的倍率
        vec3 tPos = instanceMatrix[3].xyz; float tS = length(instanceMatrix[0].xyz); vYaw = aTree.y;
        // 45.82：被爆炸波及（見 world/treeBurn.ts）：vBurn = (下場, 燃燒進度, 起火後幾秒, 燃燒秒數)。炸毀的樹 0.7 秒內燒黑縮小後消失；燒完的枯樹矮一點
        float bAge = uBurnT - aBurn.x, bK = aBurn.y, bShr = 1.0;
        vBurn = vec4(0.0);
        if (bK > 0.5 && bAge >= 0.0) {
          vBurn = vec4(bK, bAge / max(aBurn.z, 0.1), bAge, aBurn.z);
          if (bK > 2.5) bShr = 1.0 - 0.55 * smoothstep(0.0, 0.7, bAge);
          else if (bK > 1.5) bShr = 1.0 - 0.14 * smoothstep(0.4, 1.1, vBurn.y);
        }
        float tHalf = aTree.z * tS * bShr, cy = aTree.w * tS * bShr;
        vec3 ctr = tPos + vec3(0.0, cy, 0.0);
        vec3 toCam = cameraPosition - ctr; float dl = length(toCam); vec3 vd = toCam / max(dl, 1e-3);
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), vd + vec3(0.0, 0.0, 1e-4))); vec3 upv = cross(vd, right);
        // 第 45.26 版：卡片往鏡頭移樹冠半徑的 0.35 倍：密林裡相鄰的卡片不會互相穿插（鏡頭一動交界就跳動），斜坡上卡片底部也不會被地面切掉
        vec3 tW = ctr + vd * tHalf * 0.35 + (right * position.x + upv * (position.y - 0.5)) * 2.0 * tHalf;
        vec3 transformed = (tW - tPos) / tS;      // 換回這個實例的局部座標：後面照一般的實例化流程投影（雲影、地球彎曲、霧都照常）
        vTuv = vec2(position.x + 0.5, position.y);
        // 鏡頭在這棵樹的方位與仰角 → 從哪幾張替身圖混合
        float az = atan(vd.x, vd.z) - vYaw; az = mod(az, 6.2831853); float fa = az / 6.2831853 * ${nAz.toFixed(1)};
        float el = degrees(asin(clamp(vd.y, 0.0, 1.0))); float fe = clamp(el / 35.0, 0.0, ${(nEl - 1).toFixed(1)});
        vFr = vec4(fa, fe, 0.0, 0.0); vTree = aTree;
        // 防閃爍：樹在畫面上小於約 5 px 高時開始一棵一棵（依每棵的亂數）退場，2 px 時全部消失，交給地表的樹冠色（次像素的透明裁切卡片會閃、產生摩爾紋）
        float px = 2.0 * tHalf * uTreePix / max(dl, 1.0);
        // 第 45.28 版：再乘上水平距離的淡出（範圍最後 1.5 km 一棵一棵變稀），不會在塊的邊上整排消失
        float dh = length(tPos.xz - cameraPosition.xz);
        vFade = smoothstep(2.0, 5.0, px) * (1.0 - smoothstep(uTreeFar - 1700.0, uTreeFar - 200.0, dh));
        if (vFade < fract(aTree.y * 7.131) || (bK > 2.5 && bAge > 0.7)) transformed = vec3(0.0, -1e5, 0.0);`);
      sh.fragmentShader = `precision highp sampler2DArray; uniform sampler2DArray tTC; uniform sampler2DArray tTN; uniform float uBurnT; varying vec4 vBurn;
        float tbGlow = 0.0;
        float tbHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        varying vec4 vTree; varying vec4 vFr; varying vec2 vTuv; varying float vYaw; varying float vFade;
        vec4 trFrame(float a, float e) {
          float ai = mod(a, ${nAz.toFixed(1)}), ei = e;
          vec2 uv = vec2((ai + vTuv.x) / ${nAz.toFixed(1)}, (ei + 1.0 - vTuv.y) / ${nEl.toFixed(1)});      // 貼圖第 0 列在最上面（仰角 0、樹頂朝上）
          return vec4(uv, 0.0, 0.0);
        }
        vec3 trN; float trA;
        vec3 trSample(out vec3 nOut, out float aOut) {
          float a0 = floor(vFr.x), ta = vFr.x - a0, e0 = floor(vFr.y), te = vFr.y - e0, e1 = min(e0 + 1.0, ${(nEl - 1).toFixed(1)});
          vec3 c = vec3(0.0), n = vec3(0.0); float al = 0.0;
          for (int k = 0; k < 4; k++) {
            float aa = (k == 1 || k == 3) ? a0 + 1.0 : a0, ee = k >= 2 ? e1 : e0;
            float w = ((k == 1 || k == 3) ? ta : 1.0 - ta) * (k >= 2 ? te : 1.0 - te);
            if (w < 0.01) continue;
            vec2 uv = trFrame(aa, ee).xy;
            vec4 tc = texture(tTC, vec3(uv, vTree.x)); vec4 tn = texture(tTN, vec3(uv, vTree.x));
            c += tc.rgb * tc.a * w; al += tc.a * w; n += (tn.rgb * 2.0 - 1.0) * tc.a * w;
          }
          nOut = n; aOut = al; return c / max(al, 1e-3);
        }
        ` + sh.fragmentShader.replace('#include <map_fragment>', `
        { vec3 nn; float aa; vec3 tcol = trSample(nn, aa);
          // 遠處（縮小的 mip）葉子的覆蓋率會變小：門檻跟著放寬，樹冠不會越遠越稀
          float lod = log2(max(fwidth(vTuv.x) * ${(fw * IMPOSTOR.az).toFixed(1)}, 1.0));
          // 45.82：燒焦、燃燒、焦黑（見 world/treeBurn.ts）。燃燒時焦黑從樹底往上蔓延，交界一圈發出火光；焦黑的部分葉子燒掉（透明度門檻提高，只剩較密的枝幹）
          float thr = 0.5;
          if (vBurn.x > 0.5) {
            vec2 cq = floor(vTuv * vec2(10.0, 18.0)); float nz = tbHash(cq + vTree.y * 17.0);
            float nz2 = tbHash(floor(vTuv * vec2(3.0, 5.0)) + vTree.y * 3.0);
            if (vBurn.x < 1.5) {      // 外圈：葉子烤成褐色
              tcol = mix(tcol, tcol * vec3(0.7, 0.48, 0.24) + vec3(0.02, 0.01, 0.0), smoothstep(0.0, 1.2, vBurn.z) * (0.5 + 0.4 * nz2));
            } else {
              float gone = step(2.5, vBurn.x);
              float p = gone > 0.5 ? 1.2 + vBurn.z * 4.0 : vBurn.y;      // 燃燒進度（炸毀的樹一瞬間全黑）
              float front = p * 1.3 - 0.12, hy = vTuv.y + (nz2 - 0.5) * 0.3;
              float ch = smoothstep(front + 0.1, front - 0.06, hy);      // 1 = 已經燒黑
              thr = 0.5 + ch * 0.28 * (gone > 0.5 ? 0.0 : 1.0);
              tcol = mix(tcol, vec3(0.032, 0.028, 0.025) * (0.6 + 0.8 * nz), ch);
              float live = gone > 0.5 ? 1.0 - smoothstep(0.0, 0.6, vBurn.z) : 1.0 - smoothstep(1.0, 1.35, p);      // 燒完之後火光熄滅
              float band = exp(-pow((hy - front) / 0.11, 2.0));
              float flick = 0.55 + 0.45 * sin(uBurnT * (7.0 + 5.0 * nz2) + nz * 31.0);
              tbGlow = (band * 1.8 * (0.5 + 0.5 * nz) + ch * step(0.82, nz) * 0.6 * flick) * live * (0.6 + 0.4 * flick) + gone * live * 2.5;
            }
          }
          if (aa * (1.0 + 0.35 * lod) < thr) discard;
          diffuseColor.rgb *= tcol;
          float cy = cos(vYaw), sy = sin(vYaw);
          trN = normalize(vec3(nn.x * cy + nn.z * sy, nn.y, -nn.x * sy + nn.z * cy) + vec3(0.0, 0.25, 0.0)); }`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = normalize((viewMatrix * vec4(trN, 0.0)).xyz);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vec3(1.0, 0.36, 0.07) * tbGlow * 2.2;');      // 45.82：燃燒的火光
    };
    prepMat(mat);
  }
  return S;
}
function loadTextures(uTex: { col: { value: THREE.DataArrayTexture | null }; nor: { value: THREE.DataArrayTexture | null } }, mean: Float32Array, onReady: () => void) {
    const imgs: HTMLImageElement[] = [];
    let n = 0;
    const done = () => {
      if (++n < 3) return;
      const [ic, inr, ia] = imgs, W = ic.width, H = ic.height, L = SPECIES.length, fh = H / L;
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const cx = cv.getContext('2d', { willReadFrequently: true })!;
      const read = (im: HTMLImageElement) => { cx.clearRect(0, 0, W, H); cx.drawImage(im, 0, 0); return cx.getImageData(0, 0, W, H).data; };
      const c = read(ic), nr = read(inr), a = read(ia);
      for (let i = 0; i < W * H; i++) { c[i * 4 + 3] = a[i * 4]; }
      // 47.xx：每個樹種的平均顏色（線性，依不透明度加權）：第一、二關的樹照地表的綠色上色時，用來換算每種樹要乘多少
      { const lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        for (let L0 = 0; L0 < L; L0++) { let r = 0, gg = 0, b = 0, w = 0;
          for (let i = L0 * W * fh; i < (L0 + 1) * W * fh; i += 3) { const al = c[i * 4 + 3] / 255; if (al < 0.5) continue; r += lin(c[i * 4]) * al; gg += lin(c[i * 4 + 1]) * al; b += lin(c[i * 4 + 2]) * al; w += al; }
          w = Math.max(w, 1e-6); mean[L0 * 3] = r / w; mean[L0 * 3 + 1] = gg / w; mean[L0 * 3 + 2] = b / w; } }
      const mk = (d: Uint8ClampedArray, srgb: boolean) => {
        const t = new THREE.DataArrayTexture(new Uint8Array(d.buffer.slice(0)), W, fh, L);
        t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
        t.generateMipmaps = true; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.needsUpdate = true; freeTexAfterUpload(t);      // 46.48
        return t;
      };
      uTex.col.value = mk(c, true); uTex.nor.value = mk(nr, false);
      onReady();
    };
    for (const u of [colJpg, norJpg, alphaPng] as unknown as string[]) { const im = new Image(); im.onload = done; im.src = u; imgs.push(im); }
}

/**
 * 47.xx（導演：第一關跟第二關海島上面的樹木，也要用第三關的種類）：第一、二關島上一棵樹的樹種與高度（公尺），照第三關的選法。
 *   h = 畫面上的地面高度（公尺）；r、patch、rh = 0～1 的亂數（patch 是這一片林子的亂數）。顏色另外照地表的綠色上（islandTreeTint）
 */
export function islandTreeKind(h: number, r: number, patch: number, rh: number): { sp: number; hgt: number } {
  let sp: number;
  // 和第三關林地同一套：低處成片的竹林、高處成片的針葉造林，其餘是兩種闊葉大樹為主、混入小喬木（高處小喬木多一些）
  if (h < 380 && patch < 0.12) sp = r < 0.8 ? 5 : 1;
  else if (h > 650 && patch > 0.62) sp = r < 0.85 ? 6 : 2;
  else { sp = r < 0.45 ? 0 : r < 0.85 ? 1 : 2; if (h > 500 && r > 0.6) sp = 2; }
  const hgt = sp === 5 ? 8 + rh * 6 : sp === 6 ? 15 + rh * 8 : 10 + rh * 8;
  return { sp, hgt };
}
/**
 * 47.xx（導演看 47.21：新樹在草地上偏褐像枯樹；「調顏色不調高度，舊版的樹也太深綠，請用地表的綠色去做成樹木綠色」）：
 *   第一、二關的樹，畫出來的平均顏色 = 樹底下地表的顏色（地形頂點色，線性）× 每棵的深淺 v（0.88～1.12）。
 *   做法：每棵的色調 = 地表色 ÷ 這個樹種貼圖的平均色（貼圖的明暗與葉形保留，整體色相與亮度換成地表的綠）
 */
export function islandTreeTint(sp: number, ground: ArrayLike<number>, o: number, v: number, mean: Float32Array, col: THREE.Color) {
  const b = 0.88 + 0.24 * v, m = sp * 3;
  col.setRGB(Math.min(4, ground[o] / Math.max(mean[m], 1e-3)) * b, Math.min(4, ground[o + 1] / Math.max(mean[m + 1], 1e-3)) * b, Math.min(4, ground[o + 2] / Math.max(mean[m + 2], 1e-3)) * b);
}
/** 每棵樹的色調（乘在替身貼圖上）：第三關與第一、二關共用 */
function treeTint(sp: number, v: number, pv: number, col: THREE.Color) {
  const b = 0.88 + 0.24 * v;
  // 46.33（ROG：一片竹子是螢光綠）：竹子、檳榔的貼圖平均亮度（線性綠）是闊葉樹的 2.4、2.0 倍。調到闊葉樹預設色調的約 1.3 倍亮、同樣色相
  if (sp === 5) col.setRGB(0.66 * b, 0.58 * b, 0.9 * b);
  else if (sp === 4) col.setRGB(0.73 * b, 0.68 * b, 0.45 * b);
  else if (pv < 0.18) col.setRGB(0.95 * b, 1.18 * b, 0.62 * b);
  else if (pv < 0.4) col.setRGB(0.62 * b, 0.92 * b, 0.78 * b);
  else col.setRGB(0.78 * b, 1.06 * b, 0.7 * b);
}
/** 一批替身樹的實例資料（位置、樹種、倍率、方向）：aTree、aBurn 屬性（第一、二關的樹不會被燒，aBurn 全部是「沒燒過」） */
export function islandTreeAttrs(g: THREE.BufferGeometry, sp: ArrayLike<number>, yaw: ArrayLike<number>, n: number) {
  const info = new Float32Array(n * 4), burn = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) { const S = SPECIES[sp[k]]; info[k * 4] = sp[k]; info[k * 4 + 1] = yaw[k]; info[k * 4 + 2] = S.half; info[k * 4 + 3] = S.H / 2; burn[k * 4] = TB_NEVER; }
  g.setAttribute('aTree', new THREE.InstancedBufferAttribute(info, 4));
  g.setAttribute('aBurn', new THREE.InstancedBufferAttribute(burn, 4));
}
export const TREE_SPECIES = SPECIES;

export class TreeField {
  group = new THREE.Group();
  private mat: THREE.MeshLambertMaterial;
  private geo: THREE.BufferGeometry;
  private shared: TreeImpostor;
  private chunks = new Map<string, { mesh: THREE.InstancedMesh | null; cx: number; cz: number; lod: number }>();
  /** 樹的貼圖讀好、可以開始建（45.62：讀取畫面等它） */
  get ready() { return this.shared.ready; }
  constructor(prepMat: (m: THREE.Material) => void) {
    this.group.name = 'trees03';
    this.shared = treeImpostor(prepMat);
    this.mat = this.shared.mat; this.geo = this.shared.geo;
    const mat = this.mat;
    // 45.96（使用者：第三關自由飛行從起點飛向台北港，第一次看到樹時停頓 2～5 秒）：起點在海上，出擊預熱時場景裡一棵樹都沒有，
    //   樹的著色器（含地球曲率、畫到畫面／畫到暫存畫面的各版本）要等第一次畫到樹才現場編譯。這裡常駐一個隱藏的一棵樹，
    //   出擊預熱（warmScene、黑畫面的實際管線繪製）會把它打開畫一次，所有版本就在讀取畫面裡編好。平常是隱藏的，不會畫出來
    {
      const g = this.geo.clone(), wm = new THREE.InstancedMesh(g, mat, 1);
      wm.setMatrixAt(0, new THREE.Matrix4()); wm.setColorAt(0, new THREE.Color(1, 1, 1));
      g.setAttribute('aTree', new THREE.InstancedBufferAttribute(new Float32Array([0, 0, 1, 1]), 4));
      g.setAttribute('aBurn', new THREE.InstancedBufferAttribute(new Float32Array([TB_NEVER, 0, 0, 0]), 4));
      wm.visible = false; wm.frustumCulled = false; wm.name = 'treeWarm';
      this.group.add(wm);
    }
    TREE_BURN.listeners.push(this.onBurn);
  }
  /** 45.62：讀取時鏡頭附近的樹還沒一次建完（貼圖或道路資料還在讀） */
  get pending() { return this.syncNext || !this.ready || (!ROADS.data && !ROADS.failed); }
  update(cam: THREE.Vector3) {
    if (terrainMap() !== 'D03') { if (this.chunks.size) this.clear(); return; }
    if (!this.ready) return;
    if (this.burnGen !== TREE_BURN.gen) { this.burnGen = TREE_BURN.gen; if (this.chunks.size) { this.clear(); this.syncNext = true; } }      // 45.82：新的一局：燒過的樹恢復
    if (!ROADS.data && !ROADS.failed) return;      // 第 45.28 版：等道路資料讀好（樹不種在路面上）
    const ci = Math.floor(cam.x / CHUNK), cj = Math.floor(cam.z / CHUNK), R = Math.ceil(R_TREE / CHUNK) + 1;
    let best: [number, number] | null = null, bd = 1e18, missing = 0;
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
      const i = ci + a, j = cj + b;
      const dx = Math.max(0, Math.abs((i + 0.5) * CHUNK - cam.x) - CHUNK / 2), dz = Math.max(0, Math.abs((j + 0.5) * CHUNK - cam.z) - CHUNK / 2), d2 = dx * dx + dz * dz;
      if (d2 > R_TREE * R_TREE || this.chunks.has(i + ',' + j)) continue;
      missing++;
      if (d2 < bd) { bd = d2; best = [i, j]; }
    }
    // 第 45.26 版：分幀建立（一塊約 8,000 個候選位置，以前一次做完要 20 ms）。正在建的那一塊做完才挑下一塊
    if (this.syncNext) {      // 讀取時（出擊的黑畫面）：鏡頭附近的樹一次建完，開始時不會一塊一塊冒出來
      this.syncNext = false;
      if (this.job) { finishJob(this.job); this.job = null; }
      for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
        const i = ci + a, j = cj + b;
        const dx = Math.max(0, Math.abs((i + 0.5) * CHUNK - cam.x) - CHUNK / 2), dz = Math.max(0, Math.abs((j + 0.5) * CHUNK - cam.z) - CHUNK / 2), d2 = dx * dx + dz * dz;
        if (d2 > R_SYNC * R_SYNC || this.chunks.has(i + ',' + j)) continue;      // 第 45.28 版：讀取時只建 4.5 km 內（更遠的開始後分幀補上，那裡的樹在畫面上只有幾個像素）
        finishJob(this.build(i, j, lodOf(Math.sqrt(d2))));
      }
      return;
    }
    const ms = missing > 6 ? BUILD_MS.trees * 2.2 : BUILD_MS.trees;      // 落後很多（高速飛行）時多給一些時間
    if (this.job) { if (runJob(this.job, ms)) this.job = null; }
    else if (best) { this.job = this.build(best[0], best[1], lodOf(Math.sqrt(bd))); if (runJob(this.job, ms)) this.job = null; }
    else {
      // 沒有新塊要建時：細緻度不對的塊（鏡頭靠近了或離開了）重建一塊。舊的那一塊留到新的建好才換掉（中間不會空一段）
      for (const c of this.chunks.values()) {
        const dx = Math.max(0, Math.abs(c.cx - cam.x) - CHUNK / 2), dz = Math.max(0, Math.abs(c.cz - cam.z) - CHUNK / 2), d = Math.hypot(dx, dz);
        const want = c.lod === lodOf(d) ? c.lod : lodOf(Math.max(0, d + (lodOf(d) > c.lod ? -400 : 400)));      // 400 m 的緩衝，不會在邊界來回重建
        if (want !== c.lod) {
          this.job = this.build(Math.round((c.cx - CHUNK / 2) / CHUNK), Math.round((c.cz - CHUNK / 2) / CHUNK), want);
          if (runJob(this.job, ms)) this.job = null;
          break;
        }
      }
    }
    for (const [key, c] of this.chunks) {
      const dx = Math.max(0, Math.abs(c.cx - cam.x) - CHUNK / 2), dz = Math.max(0, Math.abs(c.cz - cam.z) - CHUNK / 2);
      if (Math.hypot(dx, dz) > R_TREE + 1000) { if (c.mesh) { this.group.remove(c.mesh); c.mesh.geometry.dispose(); } this.chunks.delete(key); }
    }
  }
  /** 45.82：一棵樹（xs 裡位置 o 的那一棵）被燒毀區影響的結果寫進 burn[b..b+3]；燃燒中的樹登記到火焰 */
  private burnTree(xs: ArrayLike<number>, o: number, burn: Float32Array, b: number, zs: BurnZone[]): boolean {
    const x = xs[o], y = xs[o + 1], z = xs[o + 2], seed = xs[o + 6];
    if (!TREE_BURN.evalTree(x, y, z, seed, zs, burn, b)) return false;
    if (burn[b + 1] === TB.Burn && burn[b] + burn[b + 2] > TREE_BURN.uT.value) TREE_FIRE.add(x, y, z, burn[b], burn[b + 2], SPECIES[xs[o + 3]].H * xs[o + 4]);
    return true;
  }
  /** 45.82：新的爆炸：已經建好的樹依距離更新（核彈一次可能幾十萬棵：只看和範圍有交集的塊） */
  private onBurn = (q: BurnZone) => {
    if (terrainMap() !== 'D03') return;
    const zs = [q], R = q.r * 1.5;
    for (const c of this.chunks.values()) {
      const m = c.mesh; if (!m) continue;
      if (Math.abs(c.cx - q.x) > CHUNK / 2 + R || Math.abs(c.cz - q.z) > CHUNK / 2 + R) continue;
      const at = m.geometry.getAttribute('aBurn') as THREE.InstancedBufferAttribute, tr = m.geometry.getAttribute('aTree') as THREE.InstancedBufferAttribute;
      const burn = at.array as Float32Array, me = m.instanceMatrix.array, ti = tr.array as Float32Array;
      let ch = false;
      for (let k = 0; k < m.count; k++) {
        const x = me[k * 16 + 12], z = me[k * 16 + 14];
        const dx = x - q.x, dz = z - q.z; if (dx * dx + dz * dz > R * R) continue;
        _xs[0] = x; _xs[1] = me[k * 16 + 13]; _xs[2] = z; _xs[3] = ti[k * 4]; _xs[4] = Math.hypot(me[k * 16], me[k * 16 + 1], me[k * 16 + 2]); _xs[6] = this.seedOf(m, k);
        if (this.burnTree(_xs, 0, burn, k * 4, zs)) ch = true;
      }
      if (ch) at.needsUpdate = true;
    }
  };
  /** 每棵樹的亂數（建立時的 hash2(…, 7)，存在 seeds） */
  private seedOf(m: THREE.InstancedMesh, k: number) { const s = m.userData.seeds as Float32Array | undefined; return s ? s[k] : 0.5; }
  private burnGen = TREE_BURN.gen;
  count() { let n = 0; for (const c of this.chunks.values()) n += c.mesh?.count || 0; return n; }
  clear() { this.job = null; for (const c of this.chunks.values()) if (c.mesh) { this.group.remove(c.mesh); c.mesh.geometry.dispose(); } this.chunks.clear(); }
  /** 正在分幀建立的那一塊（第 45.26 版） */
  private job: BuildJob | null = null;
  /** 下一次 update 把鏡頭附近的樹一次建完（讀取時由 WorldView 設定） */
  syncNext = false;
  private *build(ci: number, cj: number, lod: number): BuildJob {
    const n = Math.round(CHUNK / SPACING), x0 = ci * CHUNK, z0 = cj * CHUNK, key = ci + ',' + cj;
    if (!this.chunks.has(key)) this.chunks.set(key, { mesh: null, cx: x0 + CHUNK / 2, cz: z0 + CHUNK / 2, lod });      // 先登記：建到一半不會被重複挑中
    const xs: number[] = [];
    for (let a = 0; a < n; a++) { if (a && (a & 3) === 0) yield; for (let b = 0; b < n; b++) {
      const gi = ci * n + a, gj = cj * n + b;
      const x = x0 + (a + 0.15 + hash2(gi, gj, 1) * 0.7) * SPACING, z = z0 + (b + 0.15 + hash2(gi, gj, 2) * 0.7) * SPACING;
      d03Cover(x, z, _cov);
      const p = _cov.tree * 0.92 + _cov.crop * 0.025 + _cov.grass * 0.05 + _cov.built * 0.035;
      if (hash2(gi, gj, 3) > p) continue;
      if (lod === 1 && hash2(gi, gj, 9) > LOD_KEEP) continue;
      if (lod === 2 && hash2(gi, gj, 9) > LOD2_KEEP) continue;      // 留下的是第一級的子集（換細緻度時留下來的樹不會跳）
      const hs = terrainHeightSigned(x, z);
      if (hs < 3 || hs > 2000) continue;
      // 第 45.26 版：樹貼在「畫出來的」地面上（網格三角形內插；原本用資料的高度，72 m 的網格在山坡上差好幾公尺，樹浮在半空或埋進地裡、
      //   面向鏡頭轉動的卡片底部被地面切到的位置一直變，看起來在閃）；不長在真實建築裡
      const gy = d03GroundY(x, z);
      if (gy !== null && gy < 0.8) continue;
      if (_cov.built > 0.15 && insideBuilding(x, z, 3)) continue;
      // 第 45.27 版：高架道路、橋的正下方與兩側 8 m 內不種（樹冠會穿出橋面）
      if (VIADUCT_NEAR.fn && VIADUCT_NEAR.fn(x, z, 8) > 0) continue;
      // 第 45.28 版：不種在地面道路上（樹冠離路緣至少 2.5 m；路邊的行道樹照常）
      if (roadSdfAt(x, z) < 2.5) continue;
      if (terrainMap() === 'D03' && noTree(x, z)) continue;
      // 45.78（使用者回報：一堆樹種在河道上面）：畫面上的水是依海岸距離場逐像素畫的，72 m 格的高度在河岸、窄河道常 ≥ 3 m。
      //   改用同一張距離場判斷：樹冠（下面依樹種、大小再算一次）整個在岸上才種
      const shore = terrainMap() === 'D03' ? d03ShoreDist(x, z) : 999;
      if (shore < 1.5) continue;
      const r = hash2(gi, gj, 4);
      // 樹種（第 45.25 版：7 種）。林地以成片的方式換樹種：每 160 m 一格決定這一片是闊葉林、竹林或（較高處）針葉造林
      // 46.33（ROG 截圖：竹林是一塊方方正正的亮綠色）：片的邊界用平滑的座標扭曲打散，不再是 160 m 正方格
      const wx = x + 46 * Math.sin(z * 0.019 + 1.3) + 23 * Math.sin(z * 0.061 + x * 0.013), wz = z + 46 * Math.sin(x * 0.021 + 0.7) + 23 * Math.sin(x * 0.057 - z * 0.011);
      const pi = Math.floor(wx / 160), pj = Math.floor(wz / 160), patch = hash2(pi, pj, 11);
      let sp: number;
      if (_cov.tree >= 0.4) {
        if (hs < 380 && patch < 0.12) sp = r < 0.8 ? 5 : 1;                          // 竹林（低海拔的山坡、溪邊）
        else if (hs > 650 && patch > 0.62) sp = r < 0.85 ? 6 : 2;                    // 針葉造林（柳杉、松）
        else { sp = r < 0.45 ? 0 : r < 0.85 ? 1 : 2; if (hs > 500 && r > 0.6) sp = 2; }
      } else if (_cov.built > 0.3) sp = r < 0.6 ? 3 : 1;                            // 市區：行道樹
      else {                                                                        // 農地、草地邊的零星樹：檳榔、竹叢、樹冠展開的大樹
        sp = hs > 8 && hs < 420 && r < 0.38 ? 4 : r < 0.55 ? 5 : r < 0.8 ? 3 : 1;
      }
      const S = SPECIES[sp];
      const hgt = sp === 4 ? 11 + hash2(gi, gj, 5) * 5 : sp === 5 ? 8 + hash2(gi, gj, 5) * 6 : sp === 6 ? 15 + hash2(gi, gj, 5) * 8 : (sp === 3 ? 9 : 10) + hash2(gi, gj, 5) * 8;
      if (shore < S.R * (hgt / S.H) * 0.85 + 1.5) continue;      // 樹冠半徑（第一級細緻度的大小：換細緻度時留下的樹不會跳）離水邊至少 1.5 m
      xs.push(x, (gy ?? visualHeight(hs)) - 0.5, z, sp, hgt / S.H * (lod === 2 ? LOD2_GROW : lod === 1 ? LOD_GROW : 1), hash2(gi, gj, 6) * Math.PI * 2, hash2(gi, gj, 7));
    } }
    const cnt = xs.length / 7;
    let mesh: THREE.InstancedMesh | null = null;
    if (cnt) {
      const g = this.geo.clone(), info = new Float32Array(cnt * 4);
      mesh = new THREE.InstancedMesh(g, this.mat, cnt);
      const M = new THREE.Matrix4(), col = new THREE.Color();
      for (let k = 0; k < cnt; k++) {
        if (k && (k & 255) === 0) yield;
        const o = k * 7, sp = xs[o + 3], s = xs[o + 4], S = SPECIES[sp];
        M.makeScale(s, s, s); M.setPosition(xs[o], xs[o + 1], xs[o + 2]); mesh.setMatrixAt(k, M);
        // 色調：台灣常綠闊葉林偏翠綠，每棵深淺不一
        // 每棵深淺不一，另外每 90 m 一片有整體的色差（新葉偏黃綠、老林偏深的藍綠），遠看不會是一整片同樣的綠
        treeTint(sp, xs[o + 6], hash2(Math.floor(xs[o] / 90), Math.floor(xs[o + 2] / 90), 13), col);
        mesh.setColorAt(k, col);
        info[k * 4] = sp; info[k * 4 + 1] = xs[o + 5]; info[k * 4 + 2] = S.half; info[k * 4 + 3] = S.H / 2;
      }
      g.setAttribute('aTree', new THREE.InstancedBufferAttribute(info, 4));
      // 45.82：被爆炸波及的樹（這一局之前的爆炸；之後的由 onBurn 更新）
      const burn = new Float32Array(cnt * 4), zs = TREE_BURN.near(x0, z0, x0 + CHUNK, z0 + CHUNK, _zones);
      for (let k = 0; k < cnt; k++) { burn[k * 4] = TB_NEVER; if (zs.length) this.burnTree(xs, k * 7, burn, k * 4, zs); }
      g.setAttribute('aBurn', new THREE.InstancedBufferAttribute(burn, 4));
      { const sd = new Float32Array(cnt); for (let k = 0; k < cnt; k++) sd[k] = xs[k * 7 + 6]; mesh.userData.seeds = sd; }
      mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      if (mesh.boundingSphere) mesh.boundingSphere.radius += 40;
      mesh.matrixAutoUpdate = false;
    }
    const cur = this.chunks.get(key);
    if (!cur) { if (mesh) mesh.geometry.dispose(); return; }      // 建到一半時這一塊已經離開範圍
    if (cur.mesh) { this.group.remove(cur.mesh); cur.mesh.geometry.dispose(); }      // 換掉舊的（細緻度不同的那一份）
    if (mesh) this.group.add(mesh);
    this.chunks.set(key, { mesh, cx: x0 + CHUNK / 2, cz: z0 + CHUNK / 2, lod });
  }
}
