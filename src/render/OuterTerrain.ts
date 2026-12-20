import * as THREE from 'three';
import { OUTER, OUTER_HALF, OUTER_SB, OUTER_GRID, OUTER_N, OUTER_NSB, outerKey } from '../world/d03Outer';
import { terrainHeightSigned, visualHeight } from '../world/terrain';
import { U_D3FS, U_D3LAMP, U_D3P, offThreadDecode, U_D3BLD, d03CityTex, D03_BLD_LIGHT_GLSL } from './d03Tex';
import { D03_PHOTO_STREAM_GLSL, photoStreamUniforms } from './d03PhotoStream';
import { PORTLIGHT_GLSL, portLightUniforms } from '../world/d03PortLight';
import { KEELUNG_R } from '../world/d03Keelung';
import { HSINCHU_R } from '../world/d03Hsinchu';
import { loadKtx2Raw } from './ktx2Tex';
import { OUTER_SAT } from './outerSat';
import { OCOAST, OCOAST_HALF } from '../world/d03OuterCoast';
import { OWAT, OWAT_HALF } from '../world/d03OuterWater';
import { U_OC } from './seaMask';
import { freeTexAfterUpload } from './freeCpu';
import builtPng from '../../assets/terrain/d03/outer_built.png';
import { SHIMEN, inShimen, SH_X0, SH_Z0, SH_X1, SH_Z1 } from '../world/d03Shimen';
import { burnGroundPatch } from '../world/treeBurn';
import { d03GroundOuter, d03GroundTile } from './d03Ground';
import { ZB2 } from '../world/zoneFlags';
import { ISLAND_HM_D03 } from '../world/islandData_d03';
import { D03_GEO_GLSL, d03GeoUniforms } from './d03Tex';
import { FEITSUI_R } from '../world/d03Feitsui';

/**
 * 46.07（導演：整張地圖都要細部）：第三關外圈（本體 ±64.8 km 以外、到 ±194.4 km）的細部地形畫面。
 *   - 地形：14.4 km 一塊（和本體的方塊一樣大），依離鏡頭的距離換精細度：72 m（同本體）／144／288／576 m 一格；
 *     塊與塊之間精細度不同時的縫用往下垂的「裙邊」蓋住。每格最多重建幾塊（分幀），不會一次卡住。
 *   - 底色：每個 43.2 km 大塊一張 2048² 的 Sentinel-2 衛星圖（遊戲 21 m 一像素＝真實約 10.5 m）；讀好之前用整張遠景圖（far_sat）。
 *     桌機一進關就全部讀（約 18 MB，顯示記憶體約 70 MB，ETC1S → BC1），之後不再串流（遊玩中不會有上傳貼圖的停頓）。
 *   - 夜間：ESA WorldCover 的建成區比例（84 m 一格）× 平滑雜訊，路燈時段（U_D3LAMP）發出暖色燈光。
 *   - 碰撞用同一份高度（world/d03Outer.ts → terrainHeightSigned）。
 */
const TILE = 14400, TSEG = 200, LODS = [200, 100, 50, 25];
const BODY = 64800;
interface OTile { key: number; tx: number; tz: number; cx: number; cz: number; mesh: THREE.Mesh | null; seg: number; want: number; body?: boolean }

/** 全圖 72 m 格點 (GX, GZ)（0～5400）的原始高度：本體範圍內（含邊上）用本體的高度（接縫一致），外圈用外圈資料，沒有資料是海底 */
function hAt(GX: number, GZ: number): number {
  const x = -OUTER_HALF + GX * OUTER_GRID, z = -OUTER_HALF + GZ * OUTER_GRID;
  if (Math.abs(x) <= BODY && Math.abs(z) <= BODY) return terrainHeightSigned(x, z);
  // 46.29：基隆細部區：外圈在那裡不畫；深度補畫（不做 discard）時外圈的 72 m 三角形不能高過細部地面（谷地會被擋住）→ 框內 80 m 以上的頂點壓到附近細部最低點下 10 m
  if (KEELUNG_R.d.ready && x > KEELUNG_R.x0 + 80 && x < KEELUNG_R.x1 - 80 && z > KEELUNG_R.z0 + 80 && z < KEELUNG_R.z1 - 80) {
    let m = Infinity; for (let dz = -144; dz <= 144; dz += 36) for (let dx = -144; dx <= 144; dx += 36) m = Math.min(m, terrainHeightSigned(x + dx, z + dz));
    return m - 10; }
  // 46.40：新竹細部區同上
  if (HSINCHU_R.d.ready && x > HSINCHU_R.x0 + 80 && x < HSINCHU_R.x1 - 80 && z > HSINCHU_R.z0 + 80 && z < HSINCHU_R.z1 - 80) {
    let m = Infinity; for (let dz = -144; dz <= 144; dz += 36) for (let dx = -144; dx <= 144; dx += 36) m = Math.min(m, terrainHeightSigned(x + dx, z + dz));
    return m - 10; }
  if (SHIMEN.ready && inShimen(x, z)) return terrainHeightSigned(x, z);      // 46.22：石門細部區（外圈在那裡不畫，頂點跟細部高度一致，深度補畫不會擋住）
  const cx = Math.max(0, Math.min(5400, GX)), cz = Math.max(0, Math.min(5400, GZ));
  const i = Math.min(OUTER_NSB - 1, (cx / 600) | 0), j = Math.min(OUTER_NSB - 1, (cz / 600) | 0);
  const d = OUTER.sb.get(outerKey(i, j)); if (!d) return -60;
  return d[(cz - j * 600) * OUTER_N + (cx - i * 600)] * 0.5;
}

/**
 * ⑦階段 b：外圈「畫出來的」地面高度（最細一級：72 m 一格，三角形切法同 rebuild：(GX+1, GZ)–(GX, GZ+1) 對角線），給 d03Ground 用
 *   （樹、建築、機場、運動場貼地，和本體一樣照網格）。四個細部區裡（那裡由 Shimen03 畫）、整格在海面下（不畫）回傳 null
 */
export function outerDrawnY(x: number, z: number): number | null {
  if ((SHIMEN.ready && inShimen(x, z)) || (KEELUNG_R.d.ready && KEELUNG_R.inside(x, z)) || (HSINCHU_R.d.ready && HSINCHU_R.inside(x, z)) || (FEITSUI_R.d.ready && FEITSUI_R.inside(x, z))) return null;
  const fx = (x + OUTER_HALF) / OUTER_GRID, fz = (z + OUTER_HALF) / OUTER_GRID;
  if (!(fx >= 0 && fz >= 0 && fx < 5400 && fz < 5400)) return null;
  const GX = Math.floor(fx), GZ = Math.floor(fz), u = fx - GX, v = fz - GZ;
  const ha = visualHeight(hAt(GX, GZ)), hd = visualHeight(hAt(GX + 1, GZ)), hb = visualHeight(hAt(GX, GZ + 1)), hc = visualHeight(hAt(GX + 1, GZ + 1));
  if (ha <= 0 && hb <= 0 && hc <= 0 && hd <= 0) return null;
  return u + v <= 1 ? ha + u * (hd - ha) + v * (hb - ha) : hc + (1 - u) * (hb - hc) + (1 - v) * (hd - hc);
}

export class OuterTerrain {
  group = new THREE.Group();
  private tiles: OTile[] = [];
  private mats = new Map<number, THREE.MeshLambertMaterial>();
  private uniforms = new Map<number, { tSat: { value: THREE.Texture }; uSatOn: { value: number }; uSb0: { value: THREE.Vector2 } }>();
  private uFar = { value: null as THREE.Texture | null };
  private uBuilt = { value: null as THREE.Texture | null };
  // 46.19：真實海岸線（d03OuterCoast）：塊索引（RGBA8，code = 層號 + 2；0 全海、1 全陸地）＋各塊的距離場（R8 陣列貼圖）
  private uCIdx = U_OC.idx;      // 46.46：和海面遮罩（seaMask）共用
  private uCLay = U_OC.lay;
  private uCOn = U_OC.on;
  private uWIdx = { value: null as THREE.Texture | null };
  private uWLay = { value: null as THREE.Texture | null };
  private uWOn = { value: 0 };
  private uWAC = { value: 1 };
  /** 46.22：石門細部區（Shimen03）建好後，外圈在那個範圍內不畫 */
  uShOn = { value: 0 };
  uKlOn = { value: 0 };      // 46.29：基隆細部區建好後外圈在框內不畫
  uHcOn = { value: 0 };      // 46.40：新竹細部區
  private placeholder = new THREE.DataTexture(new Uint8Array([90, 110, 80, 255]), 1, 1);
  built = false;
  /** ⑦階段 b2：?zb2（桌機）＝本體也由這裡畫 */
  readonly zb: number;
  constructor(private prep: (m: THREE.Material) => void, private low: boolean) {
    this.zb = low ? 0 : ZB2;
    this.group.name = 'outer03';
    this.placeholder.needsUpdate = true;
    this.uFar.value = U_D3FS.value || this.placeholder;
    const L = new THREE.TextureLoader();
    L.load(builtPng as unknown as string, (t) => {
      t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
      offThreadDecode(t, () => { t.needsUpdate = true; this.uBuilt.value = t; });      // 46.34：4608² 背景解碼（原本上傳那幀 207 ms）
    });
    this.uBuilt.value = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); this.uBuilt.value.needsUpdate = true;
    const ci = new THREE.DataTexture(new Uint8Array([1, 0, 0, 0]), 1, 1); ci.needsUpdate = true; if (!this.uCOn.value) this.uCIdx.value = ci;
    const cl = new THREE.DataArrayTexture(new Uint8Array([255]), 1, 1, 1); cl.format = THREE.RedFormat; cl.needsUpdate = true; if (!this.uCOn.value) this.uCLay.value = cl;
    this.uWIdx.value = ci; this.uWLay.value = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat); this.uWLay.value.needsUpdate = true;
  }
  /** 46.19：海岸距離場讀好後上傳（d03Outer 讀取時已一併讀好） */
  private coastTex() {
    if (!OCOAST.ready || this.uCOn.value) return;
    const { N, PX, K, idx, layers } = OCOAST;
    const a = new Uint8Array(N * N * 4);
    for (let k = 0; k < N * N; k++) { const c = idx[k] + 2; a[k * 4] = c & 255; a[k * 4 + 1] = c >> 8; }
    const ti = new THREE.DataTexture(a, N, N); ti.minFilter = ti.magFilter = THREE.NearestFilter; ti.generateMipmaps = false; ti.needsUpdate = true;
    const tl = new THREE.DataArrayTexture(layers, PX, PX, K); tl.format = THREE.RedFormat; tl.type = THREE.UnsignedByteType;
    tl.minFilter = tl.magFilter = THREE.LinearFilter; tl.generateMipmaps = false; tl.wrapS = tl.wrapT = THREE.ClampToEdgeWrapping; tl.unpackAlignment = 1; tl.needsUpdate = true;
    this.uCIdx.value = ti; this.uCLay.value = tl; this.uCOn.value = 1;
    this.waterTex();
  }
  /** 46.44：外圈內陸水（河、湖、池）的距離場：水面範圍逐像素裁掉，洞裡由 BodyWater03('outer') 畫水面、OuterCoastWalls 畫護岸 */
  private waterTex() {
    if (!OWAT.ready || this.uWOn.value || !OWAT.K) return;
    const { N, PX, K, idx, sdf } = OWAT;
    const a = new Uint8Array(N * N * 4);
    for (let k = 0; k < N * N; k++) { const c = idx[k] + 1; a[k * 4] = c & 255; a[k * 4 + 1] = c >> 8; }
    const ti = new THREE.DataTexture(a, N, N); ti.minFilter = ti.magFilter = THREE.NearestFilter; ti.generateMipmaps = false; ti.needsUpdate = true;
    // 塊數（約 2,800）超過貼圖陣列的層數上限（常見 2048），改拼成一張 2D 圖集：AC × AC 塊
    const AC = Math.ceil(Math.sqrt(K)), AW = AC * PX, at = new Uint8Array(AW * AW).fill(255);
    for (let k = 0; k < K; k++) { const ox = (k % AC) * PX, oy = Math.floor(k / AC) * PX;
      for (let y = 0; y < PX; y++) at.set(sdf.subarray(k * PX * PX + y * PX, k * PX * PX + y * PX + PX), (oy + y) * AW + ox); }
    const tl = new THREE.DataTexture(at, AW, AW, THREE.RedFormat, THREE.UnsignedByteType); freeTexAfterUpload(tl);      // 46.48：靜態圖集，上傳後丟掉 CPU 端（約 25 MB）
    tl.minFilter = tl.magFilter = THREE.LinearFilter; tl.generateMipmaps = false; tl.wrapS = tl.wrapT = THREE.ClampToEdgeWrapping; tl.unpackAlignment = 1; tl.needsUpdate = true;
    this.uWIdx.value = ti; this.uWLay.value = tl; this.uWAC.value = AC; this.uWOn.value = 1;
  }
  /** 外圈資料讀好之後呼叫：建立每一塊（先用最粗的精細度），並開始讀衛星底色 */
  build(onSatDone?: () => void) {
    if (this.built || !OUTER.ready) return;
    this.built = true;
    d03GroundOuter(outerDrawnY);      // ⑦階段 b：全圖都有「畫出來的」地面高度
    this.coastTex();
    if (U_D3FS.value) this.uFar.value = U_D3FS.value;
    for (const key of OUTER.keys) {
      const i = key % OUTER_NSB, j = (key / OUTER_NSB) | 0;
      const d = OUTER.sb.get(key)!;
      this.material(key, i, j);
      for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) {
        let land = false;
        for (let gz = b * TSEG; gz <= b * TSEG + TSEG && !land; gz += 2) for (let gx = a * TSEG; gx <= a * TSEG + TSEG; gx += 2) if (d[gz * OUTER_N + gx] > 0) { land = true; break; }
        if (!land) continue;
        const tx = i * 3 + a, tz = j * 3 + b;
        this.tiles.push({ key, tx, tz, cx: -OUTER_HALF + (tx + 0.5) * TILE, cz: -OUTER_HALF + (tz + 0.5) * TILE, mesh: null, seg: 0, want: LODS[LODS.length - 1] });
      }
    }
    // ⑦階段 b2（?zb2）：本體 9×9 塊也由這裡畫（頂點高度直接取本體網格登記的高度：海岸抬高、路壓、翡翠壓低等修正都相同）
    if (this.zb) for (const m of ISLAND_HM_D03) {
      const tx = m.tx + 9, tz = m.tz + 9, i = Math.floor(tx / 3), j = Math.floor(tz / 3), key = outerKey(i, j);
      if (!this.mats.has(key)) this.material(key, i, j);
      this.tiles.push({ key, tx, tz, cx: -OUTER_HALF + (tx + 0.5) * TILE, cz: -OUTER_HALF + (tz + 0.5) * TILE, mesh: null, seg: 0, want: LODS[LODS.length - 1], body: true });
    }
    for (const t of this.tiles) this.rebuild(t, LODS[LODS.length - 1]);
    // 衛星底色：一次全部讀（手機版不讀，用遠景圖）
    const keys = this.low ? [] : OUTER.keys.filter((k) => OUTER_SAT[k]);
    let left = keys.length;
    const fin = () => { if (--left === 0) onSatDone?.(); };
    if (!left) { onSatDone?.(); return; }
    const ok = loadKtx2Raw(keys.map((k) => OUTER_SAT[k]), (n, t) => {
      const u = this.uniforms.get(keys[n]);
      if (t && u) {
        t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.needsUpdate = true; freeTexAfterUpload(t);      // 46.51：外圈航照上傳後丟掉 CPU 端的 mipmap
        u.tSat.value = t; u.uSatOn.value = 1;
      }
      fin();
    });
    if (!ok) onSatDone?.();
  }
  private material(key: number, i: number, j: number) {
    const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const u = { tSat: { value: this.placeholder as THREE.Texture }, uSatOn: { value: 0 }, uSb0: { value: new THREE.Vector2(-OUTER_HALF + i * OUTER_SB, -OUTER_HALF + j * OUTER_SB) } };
    this.uniforms.set(key, u);
    const uFar = this.uFar, uBuilt = this.uBuilt, uCIdx = this.uCIdx, uCLay = this.uCLay, uCOn = this.uCOn, uShOn = this.uShOn, zb = this.zb;
    m.onBeforeCompile = (sh) => {
      if (zb) d03GeoUniforms(sh.uniforms);      // ⑦階段 b2：本體的海岸距離場、衛星底色、隧道洞口、（zb2=2）道路
      Object.assign(sh.uniforms, u, { tFar: uFar, tBuilt: uBuilt, uD3Lamp: U_D3LAMP, uD3Bld: U_D3BLD, tD3ZCity: { value: d03CityTex() }, tCIdx: uCIdx, tCLay: uCLay, uCOn, tWIdx: this.uWIdx, tWLay: this.uWLay, uWOn: this.uWOn, uWAC: this.uWAC, uShOn, uKlOn: this.uKlOn, uHcOn: this.uHcOn, tD3P: U_D3P, ...photoStreamUniforms() }); portLightUniforms(sh.uniforms);
      sh.vertexShader = 'uniform vec2 uSb0; varying vec2 vOUv; varying vec2 vOFv; varying vec2 vOW; varying float vOY;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec4 w4 = modelMatrix * vec4(transformed, 1.0); vec2 w = w4.xz; vOW = w; vOY = w4.y;
          vOUv = (w - uSb0) / ${OUTER_SB.toFixed(1)} * (2047.0 / 2048.0) + 0.5 / 2048.0;
          vOFv = (w + ${OUTER_HALF.toFixed(1)}) / ${(2 * OUTER_HALF).toFixed(1)}; }`);
      sh.fragmentShader = (zb ? '#define ZB2 ' + zb + '\n' : '') + D03_BLD_LIGHT_GLSL + 'uniform sampler2D tSat; uniform sampler2D tFar; uniform sampler2D tBuilt; uniform float uSatOn; varying vec2 vOUv; varying vec2 vOFv; varying vec2 vOW; varying float vOY;\n' +
        'uniform sampler2D tCIdx; uniform highp sampler2DArray tCLay; uniform float uCOn; uniform sampler2D tWIdx; uniform sampler2D tWLay; uniform float uWOn; uniform float uWAC; uniform float uShOn; uniform float uKlOn; uniform float uHcOn;\n' + PORTLIGHT_GLSL +
        // 46.39：外圈 z17 航照（本機 assets_local，和本體共用串流貼圖陣列）。⑦階段 b2：改帶本體的整套（D03_GEO_GLSL 裡已含航照串流與 uD3Lamp）
        (zb ? D03_GEO_GLSL : 'uniform float uD3Lamp; uniform highp sampler2DArray tD3P; float d3PhK = 0.0;\n' + D03_PHOTO_STREAM_GLSL) +
        'float zbSpan(float c, float c0, float c1, float fw) { fw = max(fw, 1e-3); return clamp((min(c + fw * 0.5, c1) - max(c - fw * 0.5, c0)) / fw, 0.0, 1.0); }\n' +
        'float oNz(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5), b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5), c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5), d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5); return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }\n' +
        sh.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          bool zbBody = false;
          #ifdef ZB2
          // ⑦階段 b2：本體範圍：照本體地面的裁切（20 m 海岸距離場、隧道洞口、翡翠細部區）；外圈的裁切只在本體外
          zbBody = abs(vOW.x) < ${BODY.toFixed(1)} && abs(vOW.y) < ${BODY.toFixed(1)};
          if (zbBody) {
            if (d3CoastAll(vOW).x < 0.0) discard;
            if (d3TunnelCut(vec3(vOW.x, vOY, vOW.y), 0.0)) discard;
            if (vOW.x > uD3DB.x && vOW.x < uD3DB.z && vOW.y > uD3DB.y && vOW.y < uD3DB.w) discard;
          } else {
          #endif
          if (uShOn > 0.5 && vOW.x > ${SH_X0.toFixed(1)} && vOW.x < ${SH_X1.toFixed(1)} && vOW.y > ${SH_Z0.toFixed(1)} && vOW.y < ${SH_Z1.toFixed(1)}) discard;      // 46.22：石門細部區由 Shimen03 畫
          if (uKlOn > 0.5 && vOW.x > ${KEELUNG_R.x0.toFixed(1)} && vOW.x < ${KEELUNG_R.x1.toFixed(1)} && vOW.y > ${KEELUNG_R.z0.toFixed(1)} && vOW.y < ${KEELUNG_R.z1.toFixed(1)}) discard;      // 46.29：基隆細部區由 Shimen03 畫
          if (uHcOn > 0.5 && vOW.x > ${HSINCHU_R.x0.toFixed(1)} && vOW.x < ${HSINCHU_R.x1.toFixed(1)} && vOW.y > ${HSINCHU_R.z0.toFixed(1)} && vOW.y < ${HSINCHU_R.z1.toFixed(1)}) discard;      // 46.40：新竹細部區由 Shimen03 畫
          // 46.19：真實海岸線以外（海側）不畫：港池、海灣照 OSM 海岸線逐像素切出，底下是海面
          if (uCOn > 0.5) { vec2 cf = (vOW + ${OCOAST_HALF.toFixed(1)}) / ${OCOAST.T.toFixed(1)}; ivec2 ci = ivec2(floor(cf));
            int cn = textureSize(tCIdx, 0).x;
            if (ci.x >= 0 && ci.y >= 0 && ci.x < cn && ci.y < cn) { vec4 cc = texelFetch(tCIdx, ci, 0); int code = int(cc.r * 255.0 + 0.5) + 256 * int(cc.g * 255.0 + 0.5);
              if (code == 0) discard;
              if (code >= 2 && texture(tCLay, vec3(fract(cf), float(code - 2))).r * 255.0 - 128.0 < 0.0) discard; } }
          // 46.44：內陸水（河、湖、池）範圍不畫地面：洞裡是各自水位的水面
          if (uWOn > 0.5) { vec2 wf = (vOW + ${OWAT_HALF.toFixed(1)}) / ${OWAT.T.toFixed(1)}; ivec2 wi = ivec2(floor(wf));
            int wn = textureSize(tWIdx, 0).x;
            if (wi.x >= 0 && wi.y >= 0 && wi.x < wn && wi.y < wn) { vec4 wc = texelFetch(tWIdx, wi, 0); int wcode = int(wc.r * 255.0 + 0.5) + 256 * int(wc.g * 255.0 + 0.5);
              if (wcode >= 1) { float wl = float(wcode - 1); vec2 wp = vec2(mod(wl, uWAC), floor(wl / uWAC)) * ${OWAT.PX.toFixed(1)} + clamp(fract(wf) * ${OWAT.PX.toFixed(1)}, 0.5, ${(OWAT.PX - 0.5).toFixed(1)});
                if (texture(tWLay, wp / (uWAC * ${OWAT.PX.toFixed(1)})).r * 255.0 - 128.0 < 0.0) discard; } } }
          #ifdef ZB2
          }
          #endif
          `).replace('#include <map_fragment>', `
          #ifdef ZB2
          // ⑦階段 b2：本體用本體的衛星底色（sat_t*，和外圈 sb_* 同來源同編碼），外圈照舊；航照串流兩邊一樣（取樣在一致的流程裡做）
          { vec2 zgx = dFdx(vOW), zgy = dFdy(vOW);
            vec3 zbS = d3SatRaw(vOW, zgx, zgy) * uD3G.z;
            vec3 zoS = uSatOn > 0.5 ? texture2D(tSat, vOUv).rgb : vec3(0.16, 0.19, 0.13);
            diffuseColor.rgb *= zbBody ? (uD3G.y > 0.5 ? zbS : vec3(0.16, 0.19, 0.13)) : zoS;
            vec3 zph = d3PhotoAll(vOW, diffuseColor.rgb);
            if (zbBody || uSatOn > 0.5) diffuseColor.rgb = zph; }
          #if ZB2 >= 2
          // 本體畫在地面上的道路（同 WorldView 地面材質的柏油、標線；路燈在下面的自發光）
          float zRd = d3Road(vOW), zRdFw = max(fwidth(zRd), 0.04);
          float zRk = (1.0 - smoothstep(-zRdFw, zRdFw, zRd)) * (zbBody ? 1.0 : 0.0);
          float zMl; vec4 zMd = d3MarkData(vOW, zMl); vec4 zMk = d3Mark(zMd, zRd, vOW); zMk.a *= zMl; vec4 zLp = d3Lamp(zMd, zRd, zMl) * (zbBody ? 1.0 : 0.0);
          { vec3 asph = vec3(0.075, 0.076, 0.08) * (0.84 + 0.26 * oNz(vOW / 55.0) + 0.12 * (oNz(vOW / 9.0 + 3.7) - 0.5));
            float curb = zbSpan(zRd, 0.0, 1.2, zRdFw * 2.0) * (1.0 - d3RdArena) * (zbBody ? 1.0 : 0.0);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.62, 0.6), curb * 0.45);
            diffuseColor.rgb = mix(diffuseColor.rgb, asph, zRk);
            diffuseColor.rgb = mix(diffuseColor.rgb, zMk.rgb, zMk.a * zRk); }
          #endif
          #else
          diffuseColor.rgb *= uSatOn > 0.5 ? texture2D(tSat, vOUv).rgb : texture2D(tFar, vOFv).rgb;
          if (uSatOn > 0.5) diffuseColor.rgb = d3PhotoAll(vOW, diffuseColor.rgb);      // 46.57：遠景 4 m＋z17／郊區＋z18（新竹基地）
          #endif
          // 近看的細節（衛星圖一像素 21 m，低空只剩色塊）：6 m／24 m 兩層平滑雜訊讓地面有顆粒，一個像素蓋住的範圍大於雜訊時淡掉（遠處不閃）
          { float fp = length(fwidth(vOW)); float k1 = 1.0 - smoothstep(2.0, 6.0, fp), k2 = 1.0 - smoothstep(8.0, 24.0, fp);
            diffuseColor.rgb *= 1.0 + ((oNz(vOW / 6.0) - 0.5) * 0.22 * k1 + (oNz(vOW / 24.0 + 3.1) - 0.5) * 0.26 * k2) * (1.0 - d3PhK); }`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          #ifdef ZB2
          #if ZB2 >= 2
          if (uD3Lamp > 0.0) totalEmissiveRadiance += diffuseColor.rgb * zLp.xyz + vec3(1.0, 0.86, 0.66) * zLp.w * 3.0;      // ⑦階段 b2：本體的路燈
          #endif
          #endif
          if (uD3Lamp > 0.0 && !zbBody) {
            // 46.07（ROG 實拍：整片乳白色的斑塊）：改成一點一點的燈：18 m 一格，建成區越密亮的格子越多；
            //   一個像素蓋住好幾格時改用平均亮度（遠處不閃），整體亮度壓低
            float bt = texture2D(tBuilt, vOFv).r, fp = length(fwidth(vOW));
            // 第二輪 ROG：燈點排成整齊的格子、中景是一片平的米色 → 每格的燈點位置隨機偏移；平均亮度也乘上雜訊（街區有明有暗），整體再暗一些
            vec2 cl = floor(vOW / 18.0);
            // 46.11（ROG 夜間：低空時空地上滿是大顆橢圓光點，很假；路燈已改由道路畫）：近看時燈點變小、變少、變暗
            float nk = 1.0 - smoothstep(2.0, 8.0, fp);
            float hs = fract(sin(dot(cl, vec2(12.9898, 78.233))) * 43758.5453), on = step(1.0 - bt * mix(0.55, 0.22, nk), hs);
            // 導演 12-20：外圈燈點代表建築燈光，照市郊熄燈（城市 22:30→02:30、郊區 21:00→24:00，依 2 km 分區格內插）；每個燈點有自己的熄燈門檻，遠處的平均亮度乘上還亮著的比例
            float bLtK = d3BldLightK(vOW);
            on *= bLtK >= 1.0 ? 1.0 : step(fract(hs * 57.31 + 0.27), bLtK - 1e-4);
            vec2 jt = vec2(fract(hs * 13.7), fract(hs * 31.3)) * 0.5 - 0.25, fr = fract(vOW / 18.0) - 0.5 - jt;
            float rr = mix(1.0, 0.35, nk);
            float dotK = on * (1.0 - smoothstep(0.08 * rr, 0.22 * rr, length(fr))) * mix(5.0, 3.0, nk);
            float blk = oNz(vOW / 140.0) * 0.7 + oNz(vOW / 47.0 + 2.7) * 0.6;
            float avg = bt * 0.55 * 0.12 * 5.0 * blk * blk * bLtK;
            float lt = mix(dotK, avg, smoothstep(5.0, 28.0, fp));
            totalEmissiveRadiance += mix(vec3(1.0, 0.62, 0.3), vec3(0.95, 0.9, 0.82), step(0.8, fract(hs * 7.0))) * lt * 0.26 * uD3Lamp;
            // 46.28：港區高桿燈、岸橋的地面光圈（照亮地面本身的顏色）
            totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.9, 0.74) * d3PortLt(vOW) * 0.85 * uD3Lamp;
          }`);
      burnGroundPatch(sh);      // 46.xx：核爆焦土（world/treeBurn.ts）
    };
    m.toneMapped = false;
    this.prep(m);
    this.mats.set(key, m);
    return m;
  }
  /** 重建一塊（seg = 每邊幾格）：頂點高度直接取資料的格點（72 m 的整數倍），法線用相鄰格點的高度差 */
  private rebuild(t: OTile, seg: number) {
    const st = TSEG / seg, W1 = seg + 1, nv = W1 * W1, ne = seg * 4;
    // ⑦階段 b2：本體的塊要等本體網格登記好高度；還沒好時放一個空的網格（材質照樣在預熱時編譯），之後每幀再試
    const bp = t.body ? d03GroundTile(t.tx - 9, t.tz - 9) : null;
    if (t.body && (!bp || bp.seg !== TSEG)) {
      if (!t.mesh) { const g0 = new THREE.BufferGeometry(); g0.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)); g0.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3)); g0.setIndex([0, 1, 2]);
        t.mesh = new THREE.Mesh(g0, this.mats.get(t.key)!); t.mesh.receiveShadow = true; t.mesh.position.set(t.cx, 0, t.cz); t.mesh.name = 'outerTile'; t.mesh.layers.enable(2); t.mesh.matrixAutoUpdate = false; t.mesh.updateMatrix(); this.group.add(t.mesh); }
      return;
    }
    const pos = new Float32Array((nv + ne) * 3), nor = new Float32Array((nv + ne) * 3);
    const GX0 = t.tx * TSEG, GZ0 = t.tz * TSEG, cell = OUTER_GRID * st;
    const Y = new Float32Array(nv);
    if (bp) for (let iz = 0; iz < W1; iz++) for (let ix = 0; ix < W1; ix++) Y[iz * W1 + ix] = bp.y[iz * st * (TSEG + 1) + ix * st];
    else for (let iz = 0; iz < W1; iz++) for (let ix = 0; ix < W1; ix++) Y[iz * W1 + ix] = visualHeight(hAt(GX0 + ix * st, GZ0 + iz * st));
    const vy = (ix: number, iz: number) => (ix >= 0 && iz >= 0 && ix < W1 && iz < W1) ? Y[iz * W1 + ix]
      : bp ? Y[Math.min(W1 - 1, Math.max(0, iz)) * W1 + Math.min(W1 - 1, Math.max(0, ix))]      // ⑦階段 b2：本體塊的邊用塊內的值（外圈資料在本體範圍沒有）
      : visualHeight(hAt(GX0 + ix * st, GZ0 + iz * st));
    for (let iz = 0; iz < W1; iz++) for (let ix = 0; ix < W1; ix++) {
      const k = iz * W1 + ix;
      pos[k * 3] = (ix - seg / 2) * cell; pos[k * 3 + 1] = Y[k]; pos[k * 3 + 2] = (iz - seg / 2) * cell;
      const dx = vy(ix + 1, iz) - vy(ix - 1, iz), dz = vy(ix, iz + 1) - vy(ix, iz - 1), l = Math.hypot(dx, 2 * cell, dz);
      nor[k * 3] = -dx / l; nor[k * 3 + 1] = 2 * cell / l; nor[k * 3 + 2] = -dz / l;
    }
    // 裙邊：四條邊的頂點往下垂（精細度越粗垂越深），蓋住和相鄰塊之間的縫
    const drop = 6 + 2.5 * st * st;
    const edge: number[] = [];
    for (let k = 0; k < seg; k++) edge.push(k);                                  // 北邊 (k, 0)
    for (let k = 0; k < seg; k++) edge.push(seg + k * W1);                       // 東邊 (seg, k)
    for (let k = 0; k < seg; k++) edge.push(seg * W1 + seg - k);                 // 南邊 (seg-k, seg)
    for (let k = 0; k < seg; k++) edge.push((seg - k) * W1);                     // 西邊 (0, seg-k)
    edge.forEach((v, e) => { const o = (nv + e) * 3; pos[o] = pos[v * 3]; pos[o + 1] = pos[v * 3 + 1] - drop; pos[o + 2] = pos[v * 3 + 2]; nor[o] = nor[v * 3]; nor[o + 1] = nor[v * 3 + 1]; nor[o + 2] = nor[v * 3 + 2]; });
    const ix: number[] = [];
    for (let iz = 0; iz < seg; iz++) for (let x = 0; x < seg; x++) {
      const a = iz * W1 + x, b = a + 1, c = a + W1, d = c + 1;
      if (!bp && Y[a] <= 0 && Y[b] <= 0 && Y[c] <= 0 && Y[d] <= 0) continue;      // 整格在海面下：不畫（⑦階段 b2：本體塊照本體網格全畫，海岸由距離場裁）
      ix.push(a, c, b, b, c, d);
    }
    for (let e = 0; e < ne; e++) {
      const v0 = edge[e], v1 = edge[(e + 1) % ne];
      if (Y[v0] <= 0 && Y[v1] <= 0) continue;
      const s0 = nv + e, s1 = nv + (e + 1) % ne;
      ix.push(v0, s0, v1, v1, s0, s1);      // 雙面都畫（材質是 FrontSide：兩種繞向各一組）
      ix.push(v0, v1, s0, v1, s1, s0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setIndex(ix.length ? ix : [0, 0, 0]);
    g.boundingBox = null; g.computeBoundingSphere();
    if (t.mesh) { t.mesh.geometry.dispose(); t.mesh.geometry = g; }
    else {
      t.mesh = new THREE.Mesh(g, this.mats.get(t.key)!);
      t.mesh.position.set(t.cx, 0, t.cz); t.mesh.name = 'outerTile'; t.mesh.layers.enable(2);
      if (t.body) t.mesh.receiveShadow = true;      // ⑦階段 b2：同本體地面（附近飛機的影子）
      t.mesh.matrixAutoUpdate = false; t.mesh.updateMatrix();
      this.group.add(t.mesh);
    }
    t.seg = seg;
  }
  /** 每幀：依鏡頭距離決定每一塊的精細度，最多花 ~3 ms 重建 */
  update(cam: THREE.Vector3) {
    if (!this.built) return;
    const maxSeg = this.low ? 100 : 200;
    for (const t of this.tiles) {
      const dx = Math.max(0, Math.abs(cam.x - t.cx) - TILE / 2), dz = Math.max(0, Math.abs(cam.z - t.cz) - TILE / 2);
      const d = Math.hypot(dx, dz, Math.max(0, cam.y) * 0.6);
      let w = d < 14000 ? 200 : d < 32000 ? 100 : d < 70000 ? 50 : 25;
      // 遲滯：精細度降級要多離開 8%（不會在界線上來回重建）
      if (w < t.seg) { const d2 = d / 1.08; w = d2 < 14000 ? 200 : d2 < 32000 ? 100 : d2 < 70000 ? 50 : 25; w = Math.min(w, t.seg); }
      t.want = Math.min(w, maxSeg);
    }
    const t0 = performance.now();
    const todo = this.tiles.filter((t) => t.want !== t.seg).sort((a, b) => b.want - a.want);
    for (const t of todo) { this.rebuild(t, t.want); if (performance.now() - t0 > 3) break; }
  }
  /** 出擊前：把鏡頭附近的塊一次建到應有的精細度（黑幕裡） */
  prebuild(cam: THREE.Vector3) { if (!this.built) return; this.update(cam); for (const t of this.tiles) if (t.want !== t.seg) this.rebuild(t, t.want); }
}
