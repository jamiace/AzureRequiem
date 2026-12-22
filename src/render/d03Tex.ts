import { tunnelOpenLen } from '../world/tunnel';
import { freeTexAfterUpload } from './freeCpu';
import * as THREE from 'three';
import { D03_TUNNELS } from '../world/d03Tunnels';
import satJpg from '../../assets/terrain/d03/sat.jpg';
import sdfPng from '../../assets/terrain/d03/coast_sdf.png';
import rtPng from '../../assets/terrain/d03/river_tint.png';
import farSatJpg from '../../assets/terrain/d03/far_sat.jpg';
import satKtx from '../../assets/terrain/d03/sat.ktx2';
import farSatKtx from '../../assets/terrain/d03/far_sat.ktx2';
import { loadPhotoTex, loadKtx2Raw } from './ktx2Tex';
import satT00 from '../../assets/terrain/d03/sat_t00.ktx2';
import satT10 from '../../assets/terrain/d03/sat_t10.ktx2';
import satT01 from '../../assets/terrain/d03/sat_t01.ktx2';
import satT11 from '../../assets/terrain/d03/sat_t11.ktx2';
import farSdfPng from '../../assets/terrain/d03/far_sdf.png';
import roadsPng from '../../assets/terrain/d03/roads.png';
import roadMarkPng from '../../assets/terrain/d03/roadmark.png';
import aroadsBin from '../../assets/terrain/lazy/d03_aroads.bin';
import { D03_ROADS } from '../world/d03RoadsMeta';
import { ZONE_X0, ZONE_Z0, ZONE_W, ZONE_H, ZONE_NC, ZONE_NR, ZONE_CODES } from '../world/d03ZoneMeta';
import { PHOTO_T } from '../world/d03PhotoMeta';
import { D03_PHOTO_STREAM_GLSL, photoStreamEnable, photoStreamSlots, photoStreamAttach, photoStreamFail, photoStreamRenderer, photoStreamUniforms, photoStreamList } from './d03PhotoStream';

/**
 * 第三關的衛星底色與海岸距離場（第 45.26 版，tools/build_d03_geo.py 產生）。地形、岸壁、浪花、建築共用。
 *   - 衛星底色：ESA WorldCover 2021 的 Sentinel-2 無雲合成影像（10 m，CC BY 4.0），整張地圖 4096²；
 *     取樣出來是「線性反射率 × 2.5」，乘上 U_D3G.z 就是地表的基本顏色（近看再疊材質細節）。
 *   - 海岸距離場：20 m 一格，R = 128 + 距離（公尺，陸地為正）。著色器依它裁出平順的海岸、河岸（不受 72 m 的網格限制）。
 *     第 45.27 版：距離改用向量岸線（OpenStreetMap，ODbL）算的精確距離（碼頭邊是直線）；G = 浪的外露程度、B = 陸地上離水邊的距離（10 m 一單位）。
 * 都是用到第三關才讀；讀好之前 U_D3G.x／.y = 0，著色器照舊。
 */
export const D03_HALF = 64800;
export const U_D3S = { value: null as THREE.Texture | null };
export const U_D3C = { value: null as THREE.Texture | null };
/** x：距離場已讀好、y：衛星圖已讀好、z：衛星底色的亮度倍率 */
export const U_D3G = { value: new THREE.Vector4(0, 0, 1.0, 0) };
/** 47.16：U_D3G.x／.y／.w 的「讀好了沒」。實際的 U_D3G 由 WorldView 每幀依關卡設（只有第三關是讀好的值，其他關一律 0），
 *  開機預熱跑過第三關之後，第一關、第二關的共用材質（只寫深度的補畫：觀音山隧道洞口挖洞）不會再照第三關的資料 */
export const D3G_READY = new THREE.Vector4(0, 0, 0, 0);
let started = false;
/**
 * 45.62：第三關還在讀的貼圖數（距離場、衛星底色、遠景兩張）。出擊的讀取畫面等它歸零才預熱：
 *   以前遠景與衛星圖常在讀取畫面結束後才讀好，第一次畫的那一格要現場上傳 4096² 的壓縮貼圖、重新編譯材質（實測開場 0.2～0.3 秒的長幀）
 */
/** 47.18：core＝第三關外圈這一批（外圈地形、細部區、內陸水面、岸壁、編譯）還在讀／建的數量（開機預熱等這些，不等衛星航照） */
export const D03_LOADING = { n: 0, core: 0 };
/** 46.34：大張 PNG 資料貼圖改在背景解碼（createImageBitmap），避免上傳那一幀在主執行緒同步解碼；不支援時照舊 */
export function offThreadDecode(t: THREE.Texture, done: () => void) {
  const im = t.image as any;
  if (typeof createImageBitmap !== 'function' || !im || !(im instanceof HTMLImageElement)) { done(); return; }
  createImageBitmap(im, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: 'none' } as ImageBitmapOptions)
    .then((b) => { t.image = b; done(); }).catch(() => done());
}
const track = () => { D03_LOADING.n++; let once = false; return () => { if (!once) { once = true; D03_LOADING.n--; } }; };
/** 46.50：本體每 120 m 的「海色比例」（255＝外海、0＝河水色；tools/d03_water/river_tint.py）：海面畫的大河和內陸水面都讀這張 */
export const U_RTINT = { value: null as THREE.Texture | null }, U_RTON = { value: 0 };
/** 47.16：河水色貼圖讀好了沒有。U_RTON 由 WorldView 每幀依關卡設（只有第三關開），不再讀好就一直開著 */
export const RT_READY = { v: false };
export function loadD03GeoTextures() {
  if (started) return; started = true;
  const L = new THREE.TextureLoader();
  const sdfDone = track(), satDone = track();
  L.load(rtPng as unknown as string, (t) => {
    t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
    U_RTINT.value = t; RT_READY.v = true;      // 47.16：開關改由 WorldView 每幀依關卡設
  });
  L.load(sdfPng as unknown as string, (t) => {
    // 第 45.30 版：海岸距離場 6480 × 6480（RGBA 約 168 MB）。手機（上限 4096）先縮小再上傳，省顯示卡記憶體
    const im = t.image as HTMLImageElement, fs = fitSize(im.width, im.height);
    if (fs.scaled) { try { const c = document.createElement('canvas'); c.width = fs.w; c.height = fs.h; const x = c.getContext('2d')!; x.imageSmoothingEnabled = true; x.drawImage(im, 0, 0, fs.w, fs.h); t.image = c; } catch { /* 縮不了就交給 three.js */ } }
    t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false;
    // 46.34（ROG soak：讀取黑幕裡一幀 1.8 秒，最慢是這張 6480² 的 texSubImage2D 376 ms）：先在背景解碼成 ImageBitmap，上傳時只剩搬資料
    offThreadDecode(t, () => { t.needsUpdate = true; U_D3C.value = t; D3G_READY.x = 1; sdfDone(); });
  }, undefined, sdfDone);
  // 45.32：衛星底色改讀 KTX2 壓縮版（顯示記憶體約 89 MB → 22 MB 以下），讀不到退回 JPEG
  // 45.98（導演：整張地圖高精緻）：電腦版改讀 8192² 的衛星底色（2×2 塊 KTX2，每塊 4096 含 16 像素重疊邊，組成貼圖陣列）；
  //   手機（貼圖上限 4096）或讀不到時退回原本的 4096² 單張（包成一層的貼圖陣列，著色器只有一種取樣器，不會多編一次）
  const single = () => loadPhotoTex(satKtx as unknown as string, satJpg as unknown as string, { srgb: true, aniso: 16 }, (t) => { const a = asArray1(t); if (a) { U_D3S.value = a; U_D3SM.value = 0; D3G_READY.y = 1; } satDone(); }, satDone);
  if (texLimit < 8192 || !loadSatTiles((a) => { if (a) { U_D3S.value = a; U_D3SM.value = 1; D3G_READY.y = 1; satDone(); } else single(); })) single();
  loadD03Roads();
  photoStreamEnable(texLimit >= 8192);      // 46.24：z17 分塊串流航照（手機不開；和 z18 共用貼圖陣列）
  if (texLimit >= 8192) loadPhotos(); else photoStreamFail();
}
/**
 * 46.16（使用者：國土測繪中心 0.5 m 航照可以用）：重點區（永和、五股…）的高解析地面底色。每層 2048²（1 遊戲公尺一像素＝真實 0.5 m），
 *   組成貼圖陣列；d3Sat 在這些範圍內改取航照（乘上對齊 Sentinel-2 平均亮度的增益），區邊 120 m 漸變。手機版不讀
 */
export const U_D3P = { value: (() => { const t = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1); t.needsUpdate = true; return t; })() as THREE.Texture };
/**
 * 46.32（使用者：高解析航照要動態讀取）：z18 重點區不再進關一次讀 40 層（約 224 MB），改成和 z17 一樣依鏡頭位置串流。
 *   這裡只讀一塊樣本決定壓縮格式與 mipmap，建好空白的共用陣列（z18 4×4＋z17 5×5＝41 層；46.57 起再加遠景 5×5＝66 層）交給 d03PhotoStream。
 */
function loadPhotos() {
  const ns = photoStreamSlots(), done = track();
  if (!ns) { photoStreamFail(); done(); return; }
  // ⑦階段 a：塊都在 assets_local/photo_tiers（不打包）；先讀清單，用清單裡的一塊當樣本。讀不到（本機沒有 assets_local）就維持衛星底色
  void photoStreamList().then((u) => {
  if (!u) { console.info('[d03] 沒有航照清單（assets_local/photo_tiers），維持衛星底色'); photoStreamFail(); done(); return; }
  if (!loadKtx2Raw([u], (_q, t) => {
    const t0 = t as THREE.CompressedTexture | null;
    if (!t0 || !t0.mipmaps || (t0.image as any).width !== PHOTO_T) { console.warn('[d03] 航照讀取失敗，維持衛星底色'); t0?.dispose(); photoStreamFail(); done(); return; }
    // 46.57（記憶體）：第一次上傳只傳全 0（各層共用同一塊全 0 的記憶體，傳完 d03PhotoStream 就丟掉）；航照塊之後由 d03PhotoStream 分條上傳
    const zero = new Uint8Array(t0.mipmaps[0].data.length * ns);
    const mips = t0.mipmaps.map((m: any) => ({ data: zero.subarray(0, m.data.length * ns), width: m.width, height: m.height }));
    const a = new THREE.CompressedArrayTexture(mips as any, PHOTO_T, PHOTO_T, ns, t0.format as THREE.CompressedPixelFormat, t0.type);
    a.colorSpace = THREE.SRGBColorSpace; a.wrapS = a.wrapT = THREE.ClampToEdgeWrapping;
    a.minFilter = THREE.LinearMipmapLinearFilter; a.magFilter = THREE.LinearFilter; a.anisotropy = 16; a.generateMipmaps = false; a.needsUpdate = true;
    t0.dispose();
    U_D3P.value = a; photoStreamAttach(a); done();
  })) { photoStreamFail(); done(); }
  });
}
/** 45.98：衛星底色是 2×2 塊（1：陣列 4 層，依象限取；0：單張 1 層） */
export const U_D3SM = { value: 0 };
const SAT_T = 4096, SAT_G = 16, SAT_PX = D03_HALF / (SAT_T - 2 * SAT_G);
/** 讀 4 塊 KTX2 → 一張壓縮貼圖陣列（各層同格式、同 mipmap）。讀不到 KTX2 轉碼器時回傳 false */
function loadSatTiles(done: (a: THREE.Texture | null) => void): boolean {
  const urls = [satT00, satT10, satT01, satT11] as unknown as string[];      // 層 = i + 2j（i：x ≥ 0、j：z ≥ 0）
  const got: (THREE.CompressedTexture | null)[] = [null, null, null, null]; let n = 0, bad = false;
  const fin = () => {
    if (++n < 4) return;
    const t0 = got[0];
    if (bad || !t0 || got.some((t) => !t || t.format !== t0.format || t.mipmaps!.length !== t0.mipmaps!.length || (t.image as any).width !== SAT_T)) { for (const t of got) t?.dispose(); done(null); return; }
    const mips = t0.mipmaps!.map((m: any, l: number) => {
      const len = m.data.length, d = new Uint8Array(len * 4);
      for (let k = 0; k < 4; k++) d.set((got[k]!.mipmaps![l] as any).data, len * k);
      return { data: d, width: m.width, height: m.height };
    });
    const a = new THREE.CompressedArrayTexture(mips as any, SAT_T, SAT_T, 4, t0.format as THREE.CompressedPixelFormat, t0.type);
    a.colorSpace = THREE.SRGBColorSpace; a.wrapS = a.wrapT = THREE.ClampToEdgeWrapping;
    a.minFilter = THREE.LinearMipmapLinearFilter; a.magFilter = THREE.LinearFilter; a.anisotropy = 16; a.generateMipmaps = false;
    a.needsUpdate = true; freeTexAfterUpload(a);      // 46.48：上傳後丟掉 CPU 端的 4 層 mipmap（約 85 MB）
    for (const t of got) t!.dispose();
    done(a);
  };
  return loadKtx2Raw(urls, (k, t) => { if (t) got[k] = t as THREE.CompressedTexture; else bad = true; fin(); });
}
/** 單張衛星圖包成一層的貼圖陣列（KTX2 直接搬 mipmap；JPEG 退回版畫到畫布取像素） */
function asArray1(t: THREE.Texture): THREE.Texture | null {
  try {
    let a: THREE.Texture;
    if ((t as THREE.CompressedTexture).isCompressedTexture) {
      const c = t as THREE.CompressedTexture, im = c.image as any;
      a = new THREE.CompressedArrayTexture(c.mipmaps as any, im.width, im.height, 1, c.format as THREE.CompressedPixelFormat, c.type);
      a.generateMipmaps = false;
    } else {
      const im = t.image as HTMLImageElement, fs = fitSize(im.width, im.height);
      const cv = document.createElement('canvas'); cv.width = fs.w; cv.height = fs.h;
      const x = cv.getContext('2d')!; x.drawImage(im, 0, 0, fs.w, fs.h);
      const d = new Uint8Array(x.getImageData(0, 0, fs.w, fs.h).data.buffer);
      a = new THREE.DataArrayTexture(d, fs.w, fs.h, 1); a.generateMipmaps = true;
    }
    a.colorSpace = THREE.SRGBColorSpace; a.wrapS = a.wrapT = THREE.ClampToEdgeWrapping;
    a.minFilter = THREE.LinearMipmapLinearFilter; a.magFilter = THREE.LinearFilter; a.anisotropy = 16; a.needsUpdate = true;
    t.dispose();
    return a;
  } catch (e) { console.warn('[d03] 衛星底色轉貼圖陣列失敗', e); return null; }
}
/**
 * 第 45.28 版：地面道路的距離場（tools/build_d03_roads.py；Overture Maps 道路，ODbL）。8 m 一格，值 = 128 + 到路緣的距離 × 8（路面上為負）。
 *   只涵蓋淡水、八里、林口、關渡（高精緻度範圍）。CPU 也留一份（種樹時避開路面）。讀好之前 U_D3G.w = 0。
 */
export const U_D3R = { value: null as THREE.Texture | null };      // 45.34：16 m 一格的縮小版＋區塊索引表（見 loadD03Roads）
export const U_D3MK = { value: 0 };
/** 45.28：路燈亮度（0～1，依時刻：18:00 亮、06:00 熄） */
export const U_D3LAMP = { value: 0 };
/** 45.45（導演：港口吊車也有很大的光源，跟路燈一樣做法）：貨櫃起重機的位置（x, z, 朝水面的方向 x, z；最多 72 座）、數量、範圍（x0, z0, x1, z1） */
export const D3_CRANE_MAX = 72;
export const U_D3CR = { value: Array.from({ length: D3_CRANE_MAX }, () => new THREE.Vector4()) };
export const U_D3CRN = { value: 0 };
export const U_D3CRB = { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) };
/** 吊車光圈的 GLSL（地形、貨櫃共用）：回傳照度（0～約 1.3） */
export const D03_CRANE_GLSL = `
uniform vec4 uD3CR[${D3_CRANE_MAX}]; uniform float uD3CRN; uniform vec4 uD3CRB;
float d3CranePool(vec2 xz) {
  if (uD3CRN < 0.5 || xz.x < uD3CRB.x || xz.y < uD3CRB.y || xz.x > uD3CRB.z || xz.y > uD3CRB.w) return 0.0;
  float s = 0.0;
  for (int i = 0; i < ${D3_CRANE_MAX}; i++) {
    if (float(i) >= uD3CRN) break;
    vec4 c = uD3CR[i]; vec2 d = xz - c.xy - c.zw * 12.0;      // 45.95：吊車改回原本大小（Port03 的 CRANE_K = 1），光圈也改回 45.71 之前      // 光圈中心在吊車腳下、略往水面
    float dd = dot(d, d);
    s += exp(-dd / 7200.0) * 0.75 + exp(-dd / 1100.0) * 0.55;      // 大範圍（σ 60 m）＋腳下較亮的一圈（σ 23 m）【提案】
  }
  return s / (1.0 + 0.4 * max(s - 1.0, 0.0));
}
`;
/**
 * 45.28（導演：觀音山隧道必須挖空進得去）：隧道洞口的地形挖洞。每個洞口 A = (x, z, 路面高, 半寬)、B = (往洞內的方向 dx, dz, 每公尺升降, 淨高)。
 *   地形在洞口往內 0～150 m、隧道斷面（路面到拱頂）以內的像素不畫；再往內地形一律在拱頂之上，不必挖。
 */
/**
 * 45.58（使用者回報：隧道牆上有黑色的不規則形狀、斜線）：原本每個洞口用「洞口往內 100 m 的方向」一條直線挖地形，
 *   隧道往內轉彎時，挖的範圍和真正的隧道錯開，沒挖到的山坡（從底下看是背面、全黑）穿進隧道牆裡。
 *   改成：挖開的那一段沿中心線每 20 m 一小段（照真正的彎道與坡度），每個洞口先用包圍圓篩掉。
 *   uD3TP[洞口] = (包圍圓心 x, z, 半徑, 第幾段開始 + 段數 / 1000)；uD3TA/TB/TC[段] = (起點 x, z, 路面高, 半寬)、(方向 x, z, 坡度, 淨高)、(段長, 起點往外放寬, 0, 0)
 */
/**
 * 45.58（使用者回報：隧道牆上有黑色的不規則形狀、黑色斜線）：原本每個洞口用「洞口往內 100 m 的方向」一條直線挖地形，
 *   隧道往內轉彎（洞口挖開的 330～470 m 內最多偏 9 m），挖的範圍和真正的隧道錯開，沒挖到的山坡（從底下看是背面、全黑）穿進隧道牆裡。
 *   改成：中心線的橫向偏移用三次多項式、路面高用二次多項式照真正的彎道與坡度（誤差 0.6 m 內），每個洞口仍然只用 4 個 vec4（不加貼圖、不多佔 uniform）。
 *   uD3TA = (洞口 x, z, 路面高, 半寬)、uD3TB = (方向 x, z, 挖多長, 淨高)、uD3TC = (橫向偏移 c1, c2, c3, c0)、uD3TD = (路面坡度 d1, d2, 0, 0)
 */
const TUN_N = 8;      // 46.00：其他大條隧道也挖洞口；洞口共 90 個，著色器只放離鏡頭最近的 8 個（d03TunnelCutsNear 每幀挑）
export const U_D3TA = { value: Array.from({ length: TUN_N }, () => new THREE.Vector4()) };
export const U_D3TB = { value: Array.from({ length: TUN_N }, () => new THREE.Vector4()) };
export const U_D3TC = { value: Array.from({ length: TUN_N }, () => new THREE.Vector4()) };
export const U_D3TD = { value: Array.from({ length: TUN_N }, () => new THREE.Vector4()) };
/** 最小平方法多項式（次數 deg）：回傳 [c0, c1, …] */
function polyFit(x: number[], y: number[], deg: number): number[] {
  const m = deg + 1, A = Array.from({ length: m }, () => new Float64Array(m + 1));
  for (let i = 0; i < x.length; i++) { const p: number[] = []; let v = 1; for (let k = 0; k < m; k++) { p.push(v); v *= x[i]; } for (let r = 0; r < m; r++) { for (let c = 0; c < m; c++) A[r][c] += p[r] * p[c]; A[r][m] += p[r] * y[i]; } }
  for (let c = 0; c < m; c++) { let piv = c; for (let r = c + 1; r < m; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r; [A[c], A[piv]] = [A[piv], A[c]]; for (let r = 0; r < m; r++) if (r !== c) { const f = A[r][c] / (A[c][c] || 1e-30); for (let k = c; k <= m; k++) A[r][k] -= f * A[c][k]; } }
  return Array.from({ length: m }, (_, k) => A[k][m] / (A[k][k] || 1e-30));
}
/** 46.00：所有洞口的挖洞參數（同 uD3TA～TD 的格式），每幀挑離鏡頭最近的 TUN_N 個放進 uniform */
export const TUN_ALL: { x: number; z: number; v: THREE.Vector4[]; bi: number; e: number; E: number }[] = [];
/** 46.01：洞口外引道挖開的長度（公尺；0 = 不挖） */
export function tunApproachCut(bi: number, e: number): number { const p = TUN_ALL.find((q) => q.bi === bi && q.e === e); return p ? p.E : 0; }
{
  D03_TUNNELS.forEach((t, bi) => {
    const P = t.pts, n = P.length / 3;
    const S = new Float64Array(n); for (let k = 1; k < n; k++) S[k] = S[k - 1] + Math.hypot(P[k * 3] - P[k * 3 - 3], P[k * 3 + 1] - P[k * 3 - 2]);
    for (const e of [0, 1]) {
      const a = e ? n - 1 : 0, b = e ? Math.max(0, n - 11) : Math.min(n - 1, 10), cut = (t.cut ? t.cut[e] : 150) + 20;
      const dx = P[b * 3] - P[a * 3], dz = P[b * 3 + 1] - P[a * 3 + 1], L = Math.hypot(dx, dz) || 1, ux = dx / L, uz = dz / L;
      const al: number[] = [], lt: number[] = [], dk: number[] = [];
      for (let j = 0; j < n; j++) {
        const k = e ? n - 1 - j : j, s = e ? S[n - 1] - S[k] : S[k];
        if (s > cut + 15) break;
        const rx = P[k * 3] - P[a * 3], rz = P[k * 3 + 1] - P[a * 3 + 1];
        al.push(rx * ux + rz * uz); lt.push(rx * -uz + rz * ux); dk.push(P[k * 3 + 2] - P[a * 3 + 2]);
      }
      // 自變數縮到 0～1 左右再擬合（數值穩定），再換回公尺
      const sc = Math.max(1, al[al.length - 1]), xs = al.map((v) => v / sc);
      const cl = polyFit(xs, lt, 3), cd = polyFit(xs, dk, 2);
      // 46.01（使用者：洞口內有山坡地面穿進來）：洞口外的引道也挖：引道中心線在洞口座標裡（al < 0）用 c0 + c1·al + k·al² 近似，
      //   k 用引道前 60 m 擬合；誤差 0.8 m 以內的長度 = 往外挖的長度 E（最多 50 m，不到 10 m 就不挖）。Viaducts 在這一段的兩側補擋土牆
      let kq = 0, E = 0;
      const Q = (t as { ap?: number[][] }).ap?.[e];
      if (Q && Q.length >= 4) {
        const qa: number[] = [], ql: number[] = [], qd: number[] = [];
        let cum = 0;
        for (let i = 0; i + 3 < Q.length; i += 2) {
          const sl = Math.hypot(Q[i + 2] - Q[i], Q[i + 3] - Q[i + 1]);
          for (let f = 0; f < sl; f += 2) {
            const x = Q[i] + (Q[i + 2] - Q[i]) * f / sl, z = Q[i + 1] + (Q[i + 3] - Q[i + 1]) * f / sl, rx = x - P[a * 3], rz = z - P[a * 3 + 1];
            if (cum + f > 60) break;
            qa.push(rx * ux + rz * uz); ql.push(rx * -uz + rz * ux - cl[0] - qa[qa.length - 1] * cl[1] / sc); qd.push(cum + f);
          }
          cum += sl; if (cum > 60) break;
        }
        let num = 0, den = 0; for (let i = 0; i < qa.length; i++) { num += ql[i] * qa[i] * qa[i]; den += qa[i] ** 4; }
        kq = den > 0 ? num / den : 0;
        for (let i = 0; i < qa.length; i++) { if (Math.abs(ql[i] - kq * qa[i] * qa[i]) > 0.8 || qa[i] > 0.5) break; E = Math.min(50, -qa[i]); }
        if (E < 10) { E = 0; kq = 0; }
      }
      // 46.05（ROG：北口洞門後上方山坡有三角形破洞）：露天段長度要用「沿 (ux, uz) 的投影距離」（著色器的 al），不是沿彎道的弧長；
      //   彎道上弧長比投影長，照弧長挖會挖過洞門、把封閉段頂上的山坡整片挖掉
      const oL = tunnelOpenLen(bi)[e];
      let opAl = 0;
      if (oL > 0) { let kk = e ? n - 1 : 0; while (kk > 0 && kk < n - 1 && (e ? S[n - 1] - S[kk] : S[kk]) < oL - 0.01) kk += e ? -1 : 1; opAl = Math.max(0, (P[kk * 3] - P[a * 3]) * ux + (P[kk * 3 + 1] - P[a * 3 + 1]) * uz - 0.5); }
      TUN_ALL.push({ x: P[a * 3] + ux * cut * 0.5, z: P[a * 3 + 1] + uz * cut * 0.5, v: [
        new THREE.Vector4(P[a * 3], P[a * 3 + 1], P[a * 3 + 2] + cd[0], t.w / 2),
        new THREE.Vector4(ux, uz, cut + Math.floor(opAl) * 10000, t.h),      // 46.04：露天段長度編在萬位以上
        new THREE.Vector4(cl[1] / sc, cl[2] / sc ** 2, cl[3] / sc ** 3, cl[0]),
        new THREE.Vector4(cd[1] / sc, cd[2] / sc ** 2, kq, E)], bi, e, E });
    }
  });
}
let tunSel = '';
/** 46.00：把離 (x, z) 最近的 TUN_N 個洞口放進著色器（觀音山隧道以外的洞口太多，全部放進去每個地形像素都要跑一輪） */
export function d03TunnelCutsNear(x: number, z: number, ready?: (bi: number) => boolean) {
  // 46.00（ROG 實測：鏡頭跳到遠處時，隧道還沒建好、地形先挖洞，山坡上出現看得到海面／全黑的破洞）：只挖已經建好的隧道
  const ord = TUN_ALL.map((p, i) => [ready && !ready(p.bi) ? 1e30 : (p.x - x) ** 2 + (p.z - z) ** 2, i]).filter((q) => q[0] < 1e30).sort((a, b) => a[0] - b[0]).slice(0, TUN_N).map((q) => q[1]).sort((a, b) => a - b);
  const key = ord.join(','); if (key === tunSel) return; tunSel = key;
  for (let i = 0; i < TUN_N; i++) {
    const p = i < ord.length ? TUN_ALL[ord[i]] : null;
    if (!p) { U_D3TA.value[i].set(0, 0, 0, 0); continue; }
    U_D3TA.value[i].copy(p.v[0]); U_D3TB.value[i].copy(p.v[1]); U_D3TC.value[i].copy(p.v[2]); U_D3TD.value[i].copy(p.v[3]);
  }
}
d03TunnelCutsNear(0, 12000);
/**
 * 夜間熄燈（導演 2026-12-20）：建築的燈光 郊區 21:00 開始逐漸熄滅、24:00 完全熄滅；城市 22:30 開始、02:30 完全熄滅；地標與道路不受影響。
 *   導演同日歸類：港口、機場（含機場裡的航廈、機庫）、三座橋的打燈 24 小時亮；外圈地面燈點照市郊；低於 6% 的鄉村照郊區；廠房、倉庫、油槽維持沒有窗燈。
 *   x = 郊區（含鄉村）還亮著的比例、y = 城市還亮著的比例（0～1）。每一戶（窗段）有自己的熄燈門檻，比例往下掉時一戶一戶熄，不是整片一起變暗。
 *   【提案】期間內線性遞減；熄了之後一直到中午才回到 1（白天窗燈本來就不亮，不會在清晨突然全亮）。
 *   分類：每 2 km 分區格（d03ZoneMeta，建成區 ≥25%）代碼 1 = 城市，其他陸地 = 郊區；機場圍界內的建築 = 24 小時（見 Buildings.ts lightClass）。
 */
export const U_D3BLD = { value: new THREE.Vector2(1, 1) };
/** 熄燈分類用：每 2 km 分區格是不是城市（1）的資料貼圖（線性內插，格與格之間 2 km 內漸變）。外圈地面燈點用 */
let ZCITY: THREE.DataTexture | null = null;
export function d03CityTex(): THREE.DataTexture {
  if (ZCITY) return ZCITY;
  const d = new Uint8Array(ZONE_NC * ZONE_NR);
  for (let k = 0; k < d.length; k++) d[k] = ZONE_CODES.charCodeAt(k) === 49 ? 255 : 0;
  const t = new THREE.DataTexture(d, ZONE_NC, ZONE_NR, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = false; t.needsUpdate = true;
  return (ZCITY = t);
}
/** 需要 uniform vec2 uD3Bld、sampler2D tD3ZCity：(x, z) 這一點建築燈光還亮著的比例（郊區與城市之間依分區格內插） */
export const D03_BLD_LIGHT_GLSL = `
uniform vec2 uD3Bld; uniform sampler2D tD3ZCity;
float d3BldLightK(vec2 xz) {
  vec2 uv = (xz - vec2(${ZONE_X0.toFixed(3)}, ${ZONE_Z0.toFixed(3)})) / vec2(${(ZONE_W * ZONE_NC).toFixed(3)}, ${(ZONE_H * ZONE_NR).toFixed(3)});
  return mix(uD3Bld.x, uD3Bld.y, texture2D(tD3ZCity, uv).r);
}
`;
export function d03BldLightsForHour(h: number, out = U_D3BLD.value) {
  h = ((h % 24) + 24) % 24;
  const k = (t: number, t0: number, len: number) => Math.min(1, Math.max(0, 1 - (t - t0) / len));
  const sub = h >= 21 ? k(h, 21, 3) : h < 12 ? 0 : 1;
  const city = h >= 22.5 ? k(h, 22.5, 4) : h < 2.5 ? k(h + 24, 22.5, 4) : h < 12 ? 0 : 1;
  return out.set(sub, city);
}
export function d03LampForHour(h: number) { const on = (a: number) => Math.min(1, Math.max(0, a)); return Math.max(on((h - 17.75) / 0.5), on((6.25 - h) / 0.5)); }
export const ROADS = { data: null as Uint8Array | null, failed: false };
/**
 * 第 45.30 版（使用者回報：手機上第三關的地面、市區、觀音山整片黑）：道路距離場與標線是 4534 × 5288 的資料貼圖。
 *   手機的顯示卡貼圖邊長上限常是 4096（記憶體也吃緊），資料貼圖 three.js 不會自動縮小，上傳失敗 → 取樣全是 0 →「到路緣的距離」變成 −16 m，
 *   整個高精緻度範圍都被當成柏油路面畫成深灰黑色。改成：超過上限（觸控裝置一律以 4096 為上限）就先縮小再上傳；上傳仍失敗就不畫道路，地面照衛星底色。
 */
let texLimit = 16384, texRenderer: THREE.WebGLRenderer | null = null;
export function setD03TexLimit(renderer: THREE.WebGLRenderer, mobile: boolean) {
  texRenderer = renderer; texLimit = renderer.capabilities.maxTextureSize || 4096; photoStreamRenderer(renderer);
  if (mobile) texLimit = Math.min(texLimit, 4096);
}
/** 圖要縮成多大才放得進貼圖上限（不用縮就回傳原尺寸） */
function fitSize(w: number, h: number) { const k = Math.min(1, texLimit / Math.max(w, h)); return { w: Math.max(1, Math.floor(w * k)), h: Math.max(1, Math.floor(h * k)), scaled: k < 1 }; }
/** 先把貼圖送上顯示卡，失敗（尺寸超過上限、記憶體不足）就回傳 false */
function uploadOk(t: THREE.Texture): boolean {
  const r = texRenderer; if (!r) return true;
  try {
    const gl = r.getContext(); for (let i = 0; i < 8 && gl.getError() !== gl.NO_ERROR; i++) { /* 清掉之前的錯誤 */ }
    r.initTexture(t);
    const e = gl.getError();
    if (e !== gl.NO_ERROR) { console.warn('[d03] 貼圖上傳失敗 0x' + e.toString(16) + '（' + (t.image as any)?.width + '×' + (t.image as any)?.height + '）'); return false; }
  } catch (e) { console.warn('[d03] 貼圖上傳失敗', e); return false; }
  return true;
}
/**
 * 第 45.34 版（導演：道路貼圖只存有路的區塊，其他地方靠原本的地形與衛星貼圖）：
 *   道路距離場（roads.png）與標線（roadmark.png）都是 4534 × 5288（8 m 一格）。整張上傳要約 150 MB 顯示記憶體，而且超過手機 4096 的貼圖上限。
 *   改成讀進來後切成 64 × 64 格（512 m 見方）的區塊，只把有路（或有標線）的區塊放進一個貼圖陣列（每層 1020²，15 × 15 塊，每塊四周多留 2 格接縫）：
 *     陣列 RGBA = 標線 R、G、B ＋ 到路緣的距離（roads 的 R）。
 *   另外一張 16 m 一格、有 mipmap 的縮小版（tD3R）：R = 到路緣的距離（遠處用）、G = 市區鋪面；B、A 存區塊索引表（每個區塊用第 0 層的兩個像素：(2x, z)、(2x+1, z) 的 BA = 區塊編號的低、高位元組，65535 = 沒有）。
 *   著色器用的貼圖數量和原本一樣是 2 個（45.33 試做的版本多了 2 個，開陰影時超過顯示卡的 16 個上限，市區地面整片變成水面）。
 *   沒有路的區塊著色器直接當作「離路很遠、沒有標線」，地面照衛星底色。每一層都遠小於手機的上限，近看照樣 8 m 一格。CPU 的距離場（種樹避開路面）照舊用完整的一份。
 */
export const U_D3RT = { value: null as THREE.Texture | null };      // 區塊陣列（RGBA8）
const RT = 64, RP = 2, RS = RT + RP * 2, RL = 15, RW = RS * RL;       // 區塊 64 格、接縫 2 格、每層 15 × 15 塊（1020²）
function readPx(im: HTMLImageElement, w: number, h: number) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' } as any) as CanvasRenderingContext2D;
  ctx.drawImage(im, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data; c.width = c.height = 1;
  return px;
}
function loadD03Roads() {
  const R = D03_ROADS, nx = R.nx, nz = R.nz, ntx = Math.ceil(nx / RT), ntz = Math.ceil(nz / RT);
  let roadPx: Uint8ClampedArray | null = null, markPx: Uint8ClampedArray | null = null, roadIm: HTMLImageElement | null = null, pending = 3;
  const rDone = track();      // 45.98：出擊的讀取畫面等道路貼圖建好（整張地圖的區塊要組裝、上傳，不能留到飛行中）
  const finish = () => {
    if (--pending > 0) return;
    try {
      if (!roadPx || !roadIm) { ROADS.failed = true; return; }
      const rp = roadPx, mp = markPx;
      // 哪些區塊要存：區塊（含四周 2 格接縫）裡有路（R < 255）或有標線（B > 0）
      const list: number[] = [], idx = new Uint16Array(ntx * ntz).fill(65535);
      for (let k = 0; k < ntx * ntz; k++) {
        const tx = k % ntx, tz = (k / ntx) | 0;
        const x0 = Math.max(0, tx * RT - RP), x1 = Math.min(nx, tx * RT + RT + RP), z0 = Math.max(0, tz * RT - RP), z1 = Math.min(nz, tz * RT + RT + RP);
        let has = false;
        for (let z = z0; z < z1 && !has; z++) for (let o = z * nx + x0, e = z * nx + x1; o < e; o++) if (rp[o * 4] < 255 || (mp && mp[o * 4 + 2] > 0)) { has = true; break; }
        if (has) { idx[k] = list.length; list.push(k); }
      }
      const A = AROADS.idx ? AROADS : null, aSlots = A ? Math.ceil(A.n / 2) : 0, mSlots = A && A.midx ? Math.ceil(A.mn / 2) : 0;
      const layers = Math.max(1, Math.ceil((list.length + aSlots + mSlots) / (RL * RL))), data = new Uint8Array(RW * RW * layers * 4);
      for (let s = 0; s < list.length; s++) {
        const k = list[s], tx = k % ntx, tz = (k / ntx) | 0, L = (s / (RL * RL)) | 0, q = s % (RL * RL), ox = (q % RL) * RS, oz = ((q / RL) | 0) * RS;
        for (let y = 0; y < RS; y++) {
          const gz = Math.min(nz - 1, Math.max(0, tz * RT - RP + y)), row = ((L * RW + oz + y) * RW + ox) * 4;
          for (let x = 0; x < RS; x++) {
            const si = (gz * nx + Math.min(nx - 1, Math.max(0, tx * RT - RP + x))) * 4, di = row + x * 4;
            if (mp) { data[di] = mp[si]; data[di + 1] = mp[si + 1]; data[di + 2] = mp[si + 2]; }
            data[di + 3] = rp[si];
          }
        }
      }
      // 45.98：整張地圖的道路／市區鋪面區塊（16 m 一格）接在後面，兩塊共用一格：偶數塊 = R 鋪面、G 距離；奇數塊 = B、A
      if (A) {
        const at = A.t, an = A.nt, ai = A.idx!, ad = A.data!;
        for (let s = 0; s < A.n; s++) {
          const k = A.list![s], tx = k % an, tz = (k / an) | 0, slot = list.length + (s >> 1), L = (slot / (RL * RL)) | 0, q = slot % (RL * RL), ox = (q % RL) * RS, oz = ((q / RL) | 0) * RS, ch = (s & 1) * 2;
          for (let y = 0; y < RS; y++) {
            const gz = tz * at - RP + y, row = ((L * RW + oz + y) * RW + ox) * 4;
            for (let x = 0; x < RS; x++) {
              const gx = tx * at - RP + x, di = row + x * 4 + ch;
              let u = 0, d = 255;
              if (gx >= 0 && gz >= 0 && gx < an * at && gz < an * at) {
                const id = ai[((gz / at) | 0) * an + ((gx / at) | 0)];
                if (id !== 65535) { const o = (id * at * at + (gz % at) * at + (gx % at)) * 2; u = ad[o]; d = ad[o + 1]; }
              }
              data[di] = u; data[di + 1] = d;
            }
          }
        }
        // 46.00：整張地圖的道路標線（16 m 一格；AZR2）：兩塊共用一格（偶數塊 RG、奇數塊 BA）= 到中心線的帶號距離、虛線相位＋單向
        if (A.midx) {
          const mi = A.midx, md = A.mdata!;
          for (let s = 0; s < A.mn; s++) {
            const k = A.mlist![s], tx = k % an, tz = (k / an) | 0, slot = list.length + aSlots + (s >> 1), L = (slot / (RL * RL)) | 0, q = slot % (RL * RL), ox = (q % RL) * RS, oz = ((q / RL) | 0) * RS, ch = (s & 1) * 2;
            for (let y = 0; y < RS; y++) {
              const gz = tz * at - RP + y, row = ((L * RW + oz + y) * RW + ox) * 4;
              for (let x = 0; x < RS; x++) {
                const gx = tx * at - RP + x, di = row + x * 4 + ch;
                let r = 0, gg = 0;
                if (gx >= 0 && gz >= 0 && gx < an * at && gz < an * at) {
                  const id = mi[((gz / at) | 0) * an + ((gx / at) | 0)];
                  if (id !== 65535) { const o = (id * at * at + (gz % at) * at + (gx % at)) * 2; r = md[o]; gg = md[o + 1]; }
                }
                data[di] = r; data[di + 1] = gg;
              }
            }
          }
        }
      }
      const arr = new THREE.DataArrayTexture(data, RW, RW, layers);
      arr.format = THREE.RGBAFormat; arr.type = THREE.UnsignedByteType; arr.colorSpace = THREE.NoColorSpace; arr.flipY = false; arr.unpackAlignment = 1;
      arr.wrapS = arr.wrapT = THREE.ClampToEdgeWrapping; arr.minFilter = THREE.LinearFilter; arr.magFilter = THREE.LinearFilter; arr.generateMipmaps = false; arr.needsUpdate = true;
      // 縮小版（16 m 一格，有 mipmap）＋ 區塊索引表
      const hw = Math.ceil(nx / 2), hh = Math.ceil(nz / 2), sp = readPx(roadIm, hw, hh), ov = new Uint8Array(hw * hh * 4);
      for (let i = 0, n = hw * hh; i < n; i++) { ov[i * 4] = sp[i * 4]; ov[i * 4 + 1] = sp[i * 4 + 1]; }
      for (let k = 0; k < ntx * ntz; k++) { const tx = k % ntx, tz = (k / ntx) | 0, o = (tz * hw + tx * 2) * 4, v = idx[k]; ov[o + 2] = v & 255; ov[o + 6] = v >> 8; }
      // 45.98：A = 整張地圖的區塊索引表（(2x, z)、(2x+1, z) 的 A = 低、高位元組；值 = 陣列格號 × 2 + 奇偶，65535 = 沒有）
      for (let i = 0, n = hw * hh; i < n; i++) ov[i * 4 + 3] = 255;
      for (let z = 127; z < Math.min(hh, 254); z++) for (let x = 0; x < Math.min(hw, 254); x++) ov[(z * hw + x) * 4 + 2] = 255;
      if (A && A.nt * 2 <= hw && A.nt <= hh) {
        for (let s = 0; s < A.n; s++) { const k = A.list![s], tx = k % A.nt, tz = (k / A.nt) | 0, o = (tz * hw + tx * 2) * 4, v = (list.length + (s >> 1)) * 2 + (s & 1); ov[o + 3] = v & 255; ov[o + 7] = v >> 8; }
        // 46.00：標線區塊的索引放在 B（第 127 列以下；高精緻度範圍的區塊索引只用到前 83 列）
        if (A.midx && ntz <= 127 && 254 <= hh) for (let s = 0; s < A.mn; s++) { const k = A.mlist![s], tx = k % A.nt, tz = (k / A.nt) | 0, o = ((tz + 127) * hw + tx * 2) * 4, v = (list.length + aSlots + (s >> 1)) * 2 + (s & 1); ov[o + 2] = v & 255; ov[o + 6] = v >> 8; }
        else console.warn('[d03] 全圖標線索引放不下');
      }
      const ot = new THREE.DataTexture(ov, hw, hh, THREE.RGBAFormat, THREE.UnsignedByteType);
      ot.colorSpace = THREE.NoColorSpace; ot.flipY = false; ot.wrapS = ot.wrapT = THREE.ClampToEdgeWrapping; ot.unpackAlignment = 1;
      ot.minFilter = THREE.LinearMipmapLinearFilter; ot.magFilter = THREE.LinearFilter; ot.generateMipmaps = true; ot.anisotropy = 16; ot.needsUpdate = true;
      if (!uploadOk(ot) || !uploadOk(arr)) { ot.dispose(); arr.dispose(); ROADS.failed = true; return; }      // 上傳失敗：不畫道路，地面照衛星底色
      U_D3R.value = ot; U_D3RT.value = arr; D3G_READY.w = 1; if (mp) U_D3MK.value = 1;
      // 46.48（記憶體）：上面 uploadOk 已經上傳到顯示卡，這兩張之後不會再更新：馬上丟掉 CPU 端資料（原本留到出擊預熱後才釋放，進關時多占約 190 MB）
      if (texRenderer) for (const t of [arr, ot] as any[]) { const p: any = texRenderer.properties.get(t); if (p && p.__webglInit && p.__version === t.version) { t.image.data = new Uint8Array(0); t.userData.released = true; } }
      const mb = (n: number) => (n / 1048576).toFixed(0);
      console.info(`[d03] 道路貼圖：${list.length}／${ntx * ntz} 個區塊、${layers} 層，約 ${mb(data.length + ov.length * 4 / 3)} MB（整張上傳約 ${mb(nx * nz * (2 * 4 / 3 + 4))} MB）`);
    } catch (e) { console.warn('[d03] roads', e); ROADS.failed = true; }
    finally { roadPx = markPx = null; roadIm = null; rDone(); }
  };
  const im = new Image();
  im.onload = () => {
    try {
      const px = readPx(im, nx, nz), d = new Uint8Array(nx * nz);
      for (let i = 0, n = d.length; i < n; i++) d[i] = px[i * 4];
      ROADS.data = d; roadPx = px; roadIm = im;      // CPU 的距離場（種樹避開路面）用完整的一份
    } catch (e) { console.warn('[d03] roads', e); }
    finish();
  };
  im.onerror = () => { ROADS.failed = true; finish(); };
  im.src = roadsPng as unknown as string;
  if (texLimit >= 8192) loadArenaRoads().then(finish, (e) => { console.warn('[d03] 全圖道路', e); finish(); });      // 手機（貼圖上限 4096）不讀
  else finish();
  const mi = new Image();
  mi.onload = () => { try { markPx = readPx(mi, nx, nz); } catch (e) { console.warn('[d03] roadmark', e); } finish(); };
  mi.onerror = () => finish();
  mi.src = roadMarkPng as unknown as string;
}
/**
 * 45.98（導演：整張地圖高精緻）：高精緻度範圍以外的道路與市區鋪面（tools 產生的 d03_aroads.bin，gzip）。
 *   ±64.8 km、16 m 一格、64 × 64 格一塊，只存有路或有鋪面的區塊；每格 2 位元組 = 鋪面比例（0～255）、到路緣的距離（128 + 公尺 × 8）。
 *   道路只有三級路以上（16 m 一格畫不出更窄的路）；市區鋪面 = 建築密度（Overture）扣掉綠地、農地、水域、植被。
 */
export const AROADS_HALF = 64800, AROADS_CELL = 16;
export const AROADS = { idx: null as Uint16Array | null, data: null as Uint8Array | null, list: null as number[] | null, n: 0, nt: 0, t: 64, midx: null as Uint16Array | null, mdata: null as Uint8Array | null, mlist: null as number[] | null, mn: 0 };
async function loadArenaRoads() {
  const src = aroadsBin as unknown;
  if (typeof DecompressionStream !== 'function') return;
  const st = src instanceof Uint8Array ? new Blob([src]).stream() : (await fetch(String(src))).body;
  if (!st) return;
  const b = await new Response(st.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const h = new DataView(b);
  const fmt = h.getUint32(0, true);
  if (fmt !== 0x31525a41 && fmt !== 0x32525a41) throw new Error('格式不符');
  const nt = h.getUint16(4, true), n = h.getUint32(8, true), t = h.getUint32(12, true);
  const idx = new Uint16Array(b, 16, nt * nt), off = 16 + nt * nt * 2;
  const list: number[] = new Array(n);
  for (let k = 0; k < nt * nt; k++) if (idx[k] !== 65535) list[idx[k]] = k;
  Object.assign(AROADS, { idx, data: new Uint8Array(b, off, n * t * t * 2), list, n, nt, t });
  if (fmt === 0x32525a41) {      // 46.00 AZR2：後面接標線區塊
    let o = off + n * t * t * 2; const mn = h.getUint32(o, true); o += 4;
    const midx = new Uint16Array(b.slice(o, o + nt * nt * 2)); o += nt * nt * 2;
    const mlist: number[] = new Array(mn);
    for (let k = 0; k < nt * nt; k++) if (midx[k] !== 65535) mlist[midx[k]] = k;
    Object.assign(AROADS, { midx, mdata: new Uint8Array(b, o, mn * t * t * 2), mlist, mn });
  }
}
/** CPU：(x, z) 到最近路緣的距離（公尺，路面上為負；範圍外或還沒讀好時 99） */
export function roadSdfAt(x: number, z: number): number {
  const d = ROADS.data; if (!d) return 99;
  const R = D03_ROADS, fx = (x - R.x0) / R.cell - 0.5, fz = (z - R.z0) / R.cell - 0.5;
  const i = Math.floor(fx), j = Math.floor(fz);
  if (i < 0 || j < 0 || i >= R.nx - 1 || j >= R.nz - 1) return arenaRoadAt(x, z);
  const tx = fx - i, tz = fz - j, o = j * R.nx + i;
  const v = (d[o] * (1 - tx) + d[o + 1] * tx) * (1 - tz) + (d[o + R.nx] * (1 - tx) + d[o + R.nx + 1] * tx) * tz;
  return (v - 128) / 8;
}
/** 45.98：高精緻度範圍外（整張地圖 16 m 一格的資料，取最近一格；沒有就 99） */
function arenaRoadAt(x: number, z: number): number {
  const A = AROADS; if (!A.idx || !A.data) return 99;
  const gx = Math.floor((x + AROADS_HALF) / AROADS_CELL), gz = Math.floor((z + AROADS_HALF) / AROADS_CELL), t = A.t;
  if (gx < 0 || gz < 0 || gx >= A.nt * t || gz >= A.nt * t) return 99;
  const id = A.idx[((gz / t) | 0) * A.nt + ((gx / t) | 0)]; if (id === 65535) return 99;
  return (A.data[(id * t * t + (gz % t) * t + (gx % t)) * 2 + 1] - 128) / 8 - 3;      // 同著色器往外擴 3 m
}
/** 著色器共用：d3Sdf(世界 xz) = 到海岸的距離（公尺，陸地正、水面負；沒讀好時 999）；d3Sat(世界 xz) = 衛星底色（線性） */
export const D03_TUNNEL_CUT_GLSL = `uniform vec4 uD3TA[${TUN_N}]; uniform vec4 uD3TB[${TUN_N}]; uniform vec4 uD3TC[${TUN_N}]; uniform vec4 uD3TD[${TUN_N}];
/** 這個地形像素在不在隧道洞口挖掉的範圍裡（斷面：路面以上、拱頂以下；拱頂兩側比中間低 淨高 / 6）。45.58：中心線照彎道（三次多項式）、路面照坡度 */
bool d3TunnelCut(vec3 w, float sh) {
  for (int i = 0; i < ${TUN_N}; i++) {
    vec4 A = uD3TA[i], B = uD3TB[i], C = uD3TC[i], D = uD3TD[i];
    if (A.w <= 0.0) continue;
    vec2 r = w.xz - A.xy;
    float al = dot(r, B.xy), op = floor(B.z / 10000.0), cl = B.z - op * 10000.0;
    if (al < -max(D.w, 1.5) || al > cl) continue;
    float c = al >= 0.0 ? C.w + al * (C.x + al * (C.y + al * C.z)) : C.w + al * (C.x + al * D.z);      // 46.01：洞口外（引道）用另一條二次式
    float lt = abs(r.y * B.x - r.x * B.y - c);
    if (lt > A.w + 0.45 - sh * 2.0) continue;      // 牆外 0.45 m 以內也挖（中心線擬合誤差 0.6 m；外殼在牆外 0.6 m，挖到的地方被外殼蓋住）
    float ap = max(al, 0.0), dk = A.z + ap * (D.x + ap * D.y), q = min(1.0, lt / A.w);
    if (al < -1.5 || al < op - 0.5) { if (w.y > dk - 0.6 + sh * 3.0) return true; continue; }      // 46.04：露天段（沒有拱頂）也是路面以上全部挖掉      // 46.01：引道那一段：路面以上全部挖掉（兩側有擋土牆）
    if (w.y > dk - 0.6 + sh * 3.0 && w.y < dk + B.w - B.w / 6.0 * q * q + 0.4 - sh) return true;      // 45.45：拱高 = 淨高 / 6（同 tunnelArch）
  }
  return false;
}
`;
/**
 * d3Sat(世界 xz)：衛星底色＋國土測繪中心航照（線性），地形用的就是這個；d3SatRaw 是不含航照的衛星底色（⑦階段 b2，外圈地形也用）。
 *   需要 tD3S、uD3SM、uD3G、tD3P、d3PhK 與 D03_PHOTO_STREAM_GLSL 在前面。46.89：運動場（SportsFields03）也用，和底下的地形取同一個顏色。
 */
export const D03_SAT_GLSL = `/** ⑦階段 b2：衛星底色本身（不含航照；gx、gy＝世界座標的導數，由呼叫端在一致的流程裡先算好） */
vec3 d3SatRaw(vec2 xz, vec2 gx, vec2 gy) {
  // 45.98：2×2 塊（各塊多 16 像素重疊邊）；用世界座標的導數取 mipmap，跨塊的接縫不會跳到最模糊的那層。單張（手機）時 uD3SM = 0
  vec2 q = step(vec2(0.0), xz) * uD3SM;
  vec2 o = mix(vec2(-${D03_HALF.toFixed(1)}), q * ${D03_HALF.toFixed(1)} - ${(D03_HALF + SAT_G * SAT_PX).toFixed(3)}, uD3SM);
  float span = mix(${(2 * D03_HALF).toFixed(1)}, ${(SAT_T * SAT_PX).toFixed(3)}, uD3SM);
  vec2 uv = (xz - o) / span;
  return textureGrad(tD3S, vec3(uv, q.x + 2.0 * q.y), gx / span, gy / span).rgb;
}
vec3 d3Sat(vec2 xz) {
  vec3 s = d3SatRaw(xz, dFdx(xz), dFdy(xz));
  // 46.16／46.24／46.57：國土測繪中心航照（遠景 4 m、z17 1.1／2.2 m、z18 0.5 m 分塊串流，見 d03PhotoStream）
  s = d3PhotoAll(xz, s);
  return s * uD3G.z;
}
`;
/** 46.89：只要 d3Sat 的材質（運動場）：宣告＋航照串流＋d3Sat，搭配 d03SatUniforms */
export const D03_SAT_ONLY_GLSL = `uniform highp sampler2DArray tD3S; uniform float uD3SM; uniform vec4 uD3G; uniform highp sampler2DArray tD3P;
float d3PhK = 0.0;
${D03_PHOTO_STREAM_GLSL}
${D03_SAT_GLSL}`;
export function d03SatUniforms(u: Record<string, THREE.IUniform>) { Object.assign(u, photoStreamUniforms()); u.tD3P = U_D3P; u.tD3S = U_D3S; u.uD3SM = U_D3SM; u.uD3G = U_D3G; }
/** 46.27：本體裡的細部地形區（翡翠）範圍 [x0, z0, x1, z1]：細部網格建好後，本體地面在這個範圍內不畫（Shimen03 畫） */
export const U_D3DB = { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) };
export const D03_GEO_GLSL = `uniform vec4 uD3DB; uniform sampler2DArray tD3S; uniform float uD3SM; uniform sampler2DArray tD3P; uniform sampler2D tD3C; uniform vec4 uD3G;
float d3Sdf(vec2 xz) { if (uD3G.x < 0.5) return 999.0; vec2 uv = (xz + ${D03_HALF.toFixed(1)}) / ${(2 * D03_HALF).toFixed(1)}; if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 999.0; return texture2D(tD3C, uv).r * 255.0 - 128.0; }
/** 第 45.27 版：x = 到海岸的距離（同 d3Sdf）、y = 浪的外露程度（0 = 河道、港池裡，1 = 面向外海）、z = 陸地上離水邊的距離（公尺，最多 2550） */
vec3 d3CoastAll(vec2 xz) { if (uD3G.x < 0.5) return vec3(999.0, 1.0, 0.0); vec2 uv = (xz + ${D03_HALF.toFixed(1)}) / ${(2 * D03_HALF).toFixed(1)}; if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec3(999.0, 1.0, 0.0); vec3 t = texture2D(tD3C, uv).rgb * 255.0; return vec3(t.x - 128.0, t.y / 255.0, t.z * 10.0); }
precision highp sampler2DArray;
uniform sampler2D tD3R; uniform sampler2DArray tD3RT;
/** 45.34：道路資料分塊（見 loadD03Roads）。g = 格子座標（8 m 一格）。回傳區塊在陣列的位置（xy = 區塊左上角含接縫的像素、z = 層；沒有這一塊時 z = -1），loc = 區塊內的格子座標 */
vec3 d3Tile(vec2 g, out vec2 loc) {
  vec2 t = floor(g / 64.0); loc = g - t * 64.0;
  ivec2 ti = clamp(ivec2(t), ivec2(0), ivec2(${Math.ceil(D03_ROADS.nx / 64) - 1}, ${Math.ceil(D03_ROADS.nz / 64) - 1}));
  float lo = floor(texelFetch(tD3R, ivec2(ti.x * 2, ti.y), 0).b * 255.0 + 0.5), hi = floor(texelFetch(tD3R, ivec2(ti.x * 2 + 1, ti.y), 0).b * 255.0 + 0.5);
  float id = lo + hi * 256.0;
  if (id > 65534.5) return vec3(0.0, 0.0, -1.0);
  float L = floor(id / 225.0), q = id - L * 225.0, sy = floor(q / 15.0), sx = q - sy * 15.0;
  return vec3(vec2(sx, sy) * 68.0 + 2.0, L);
}
/** 45.98：整張地圖 16 m 一格的道路／市區鋪面（見 loadArenaRoads）。fp = 一個像素蓋住幾公尺：路窄於像素時淡掉（遠處看衛星底色就有路） */
vec2 d3ArenaRU(vec2 xz, float fp) {
  vec2 g = (xz + ${AROADS_HALF.toFixed(1)}) / ${AROADS_CELL.toFixed(1)}, t = floor(g / 64.0);
  if (any(lessThan(t, vec2(0.0))) || any(greaterThan(t, vec2(126.0)))) return vec2(99.0, 0.0);
  ivec2 ti = ivec2(t);
  float id = floor(texelFetch(tD3R, ivec2(ti.x * 2, ti.y), 0).a * 255.0 + 0.5) + floor(texelFetch(tD3R, ivec2(ti.x * 2 + 1, ti.y), 0).a * 255.0 + 0.5) * 256.0;
  if (id > 65534.5) return vec2(99.0, 0.0);
  float slot = floor(id / 2.0), hf = id - slot * 2.0, L = floor(slot / 225.0), q = slot - L * 225.0, sy = floor(q / 15.0), sx = q - sy * 15.0;
  vec4 m = textureLod(tD3RT, vec3((vec2(sx, sy) * 68.0 + 2.0 + g - t * 64.0) / 1020.0, L), 0.0);
  vec2 ud = hf < 0.5 ? m.rg : m.ba;
  return vec2(mix((ud.y * 255.0 - 128.0) / 8.0 - 3.0, 16.0, smoothstep(16.0, 40.0, fp)), ud.x);      // 往外擴 3 m：16 m 一格內插出來的分隔島、路中間的米黃圓塊補成路面
}
/** x = 到最近路緣的距離（公尺，路面上為負；範圍外 99）、y = 市區鋪面的比例 */
float d3RdArena = 0.0, d3RdArenaD = 99.0;      // 45.98：這一點的道路來自整張地圖 16 m 一格的資料（不畫細的路緣：16 m 格子畫不出 1.2 m 的邊，會變成波浪狀的淺色紋）
vec2 d3RoadRG(vec2 xz) {
  d3RdArena = 0.0;
  if (uD3G.w < 0.5) return vec2(99.0, 0.0);
  vec2 g = (xz - vec2(${D03_ROADS.x0.toFixed(1)}, ${D03_ROADS.z0.toFixed(1)})) / ${D03_ROADS.cell.toFixed(1)}, uv = g / vec2(${D03_ROADS.nx.toFixed(1)}, ${D03_ROADS.nz.toFixed(1)});
  vec2 jx = dFdx(xz), jy = dFdy(xz); float fp = sqrt(length(jx) * length(jy)), kF = smoothstep(10.0, 16.0, fp);      // 一個像素平均蓋住 10 m 以上：改用 16 m 一格的縮小版（有 mipmap＋異向過濾，不閃）
  vec2 v = texture2D(tD3R, uv).rg;
  vec2 ar = d3ArenaRU(xz, fp);      // 45.98：高精緻度範圍外用整張地圖的資料；範圍內的市區鋪面取兩者較大的
  d3RdArenaD = ar.x;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) { d3RdArena = 1.0; return ar; }
  if (kF < 1.0) {
    vec2 loc; vec3 tl = d3Tile(g, loc);
    float n = tl.z < 0.0 ? 1.0 : textureLod(tD3RT, vec3((tl.xy + loc) / 1020.0, tl.z), 0.0).a;      // 沒有這一塊 = 離路很遠
    v.r = mix(n, v.r, kF);
  }
  return vec2((v.r * 255.0 - 128.0) / 8.0, max(v.g, ar.y));
}
/** 第 45.28 版：到最近路緣的距離（公尺，路面上為負；範圍外 99） */
float d3Road(vec2 xz) { return d3RoadRG(xz).x; }
/** 45.28：市區鋪面的比例（三重區建築之間的空地：0～1）。45.34：取 16 m 一格的縮小版 */
float d3Urban(vec2 xz) { return d3RoadRG(xz).y; }
/** 45.28：道路標線。roadmark.png：R = 到中心線的帶號距離 ×4 + 128、G = 沿路距離 ÷ 32 m 的小數、B = 0 不畫，否則 128（單向車道）＋ 路寬的一半 ×4。
 *  回傳 x = 到中心線的帶號距離、y = 虛線相位（0～1）、z = 路寬的一半（0 = 不是標線道路）、w = 1 單向車道。45.34：從分塊的陣列讀（沒有這一塊 = 沒有標線） */
float d3HwMax = 0.0;      // 45.42：周圍 2×2 格裡最寬的路寬一半（路燈用：最近一格在路緣外是 0，會讓光的邊緣照 8 m 格子呈鋸齒）
/**
 * 46.00（使用者：大馬路要有標線，照淡水、八里、三重的做法）：高精緻度範圍外的標線（16 m 一格，見 loadD03Roads 的 AZR2）。
 *   各格：到中心線的帶號距離（0 = 沒有標線）、沿路 64 m 的相位＋單向。路寬 = |中心線距離| − 到路緣的距離（d3RoadRG 先算好的 d3RdArenaD）。
 *   四個角有任一格沒有標線（路口、範圍邊緣）就不畫（線性內插會混出錯的距離）。
 */
vec4 d3ArenaMark(vec2 xz, out float lin) {
  lin = 0.0;
  vec2 g = (xz + ${AROADS_HALF.toFixed(1)}) / ${AROADS_CELL.toFixed(1)}, t = floor(g / 64.0);
  if (any(lessThan(t, vec2(0.0))) || any(greaterThan(t, vec2(126.0)))) return vec4(0.0);
  ivec2 ti = ivec2(t);
  float id = floor(texelFetch(tD3R, ivec2(ti.x * 2, ti.y + 127), 0).b * 255.0 + 0.5) + floor(texelFetch(tD3R, ivec2(ti.x * 2 + 1, ti.y + 127), 0).b * 255.0 + 0.5) * 256.0;
  if (id > 65534.5) return vec4(0.0);
  float slot = floor(id / 2.0), hf = id - slot * 2.0, Lf = floor(slot / 225.0), q = slot - Lf * 225.0, sy = floor(q / 15.0), sx = q - sy * 15.0;
  int L = int(Lf + 0.5); vec2 loc = g - t * 64.0; ivec2 o = ivec2(vec2(sx, sy) * 68.0 + 2.0);
  vec2 gi = loc - 0.5, f = fract(gi); ivec2 i0 = o + ivec2(floor(gi));
  vec4 c00 = texelFetch(tD3RT, ivec3(i0, L), 0), c10 = texelFetch(tD3RT, ivec3(i0 + ivec2(1, 0), L), 0), c01 = texelFetch(tD3RT, ivec3(i0 + ivec2(0, 1), L), 0), c11 = texelFetch(tD3RT, ivec3(i0 + ivec2(1, 1), L), 0);
  vec2 a00 = hf < 0.5 ? c00.rg : c00.ba, a10 = hf < 0.5 ? c10.rg : c10.ba, a01 = hf < 0.5 ? c01.rg : c01.ba, a11 = hf < 0.5 ? c11.rg : c11.ba;
  vec4 r = vec4(a00.x, a10.x, a01.x, a11.x) * 255.0, gg = floor(vec4(a00.y, a10.y, a01.y, a11.y) * 255.0 + 0.5);
  if (min(min(r.x, r.y), min(r.z, r.w)) < 0.5) return vec4(0.0);
  lin = 1.0;
  vec4 ph = floor(gg / 2.0) / 128.0, on = gg - floor(gg / 2.0) * 2.0;
  ph.y -= floor(ph.y - ph.x + 0.5); ph.z -= floor(ph.z - ph.x + 0.5); ph.w -= floor(ph.w - ph.x + 0.5);
  float p = fract(mix(mix(ph.x, ph.y, f.x), mix(ph.z, ph.w, f.x), f.y) * 2.0);      // 64 m 一圈 → 32 m 的虛線週期（同高精緻度範圍）
  float off = (mix(mix(r.x, r.y, f.x), mix(r.z, r.w, f.x), f.y) - 128.0) / 4.0;
  vec2 fn = step(0.5, f); float one = mix(mix(on.x, on.y, fn.x), mix(on.z, on.w, fn.x), fn.y);
  float hw = max(abs(off) - d3RdArenaD, 0.0);
  d3HwMax = hw;
  return vec4(off, p, hw, one);
}
vec4 d3MarkData(vec2 xz, out float lin) {
  lin = 0.0; d3HwMax = 0.0;
  vec2 g = (xz - vec2(${D03_ROADS.x0.toFixed(1)}, ${D03_ROADS.z0.toFixed(1)})) / ${D03_ROADS.cell.toFixed(1)};
  if (any(lessThan(g, vec2(0.0))) || any(greaterThan(g, vec2(${D03_ROADS.nx.toFixed(1)}, ${D03_ROADS.nz.toFixed(1)})))) return vec4(0.0);      // 46.26：高精緻區外的大馬路改成立體路面（OuterRoads body，自己有標線與路燈）；地面 16 m 格標線（d3ArenaMark）不再畫
  vec2 loc; vec3 tl = d3Tile(g, loc);
  if (tl.z < 0.0) return vec4(0.0);
  int L = int(tl.z + 0.5); ivec2 o = ivec2(tl.xy);
  vec4 m = textureLod(tD3RT, vec3((tl.xy + loc) / 1020.0, tl.z), 0.0);
  lin = smoothstep(0.04, 0.2, m.b);      // 平滑的「標線道路」遮罩（線性內插的 B）
  // 路寬、單向：取最近的格子（不內插：0 和路寬之間混出來的值沒有意義）
  float bN = texelFetch(tD3RT, ivec3(o + ivec2(floor(loc)), L), 0).b * 255.0;
  float one = step(127.5, bN), hw = (bN - one * 128.0) / 4.0;
  // 虛線相位：四個格子各自讀出，以左上角為準展開（0 與 1 接在一起）後再內插（區塊四周有 2 格接縫，不會讀到別的區塊）
  vec2 gi = loc - 0.5, f = fract(gi); ivec2 i0 = o + ivec2(floor(gi));
  float p00 = texelFetch(tD3RT, ivec3(i0, L), 0).g, p10 = texelFetch(tD3RT, ivec3(i0 + ivec2(1, 0), L), 0).g, p01 = texelFetch(tD3RT, ivec3(i0 + ivec2(0, 1), L), 0).g, p11 = texelFetch(tD3RT, ivec3(i0 + ivec2(1, 1), L), 0).g;
  p10 -= floor(p10 - p00 + 0.5); p01 -= floor(p01 - p00 + 0.5); p11 -= floor(p11 - p00 + 0.5);
  float ph = fract(mix(mix(p00, p10, f.x), mix(p01, p11, f.x), f.y));
  { vec4 hb = vec4(texelFetch(tD3RT, ivec3(i0, L), 0).b, texelFetch(tD3RT, ivec3(i0 + ivec2(1, 0), L), 0).b, texelFetch(tD3RT, ivec3(i0 + ivec2(0, 1), L), 0).b, texelFetch(tD3RT, ivec3(i0 + ivec2(1, 1), L), 0).b) * 255.0;
    hb -= step(127.5, hb) * 128.0; d3HwMax = max(max(hb.x, hb.y), max(hb.z, hb.w)) / 4.0; }
  return vec4(m.r * 255.0 / 4.0 - 32.0, ph, hw, one);
}
/** 標線的顏色與覆蓋率。md = d3MarkData；rd：到路緣的距離（d3Road）。線寬 0.3 m（真實 0.15 m × 2），比一個像素細時依面積淡掉 */
vec4 d3Mark(vec4 md, float rd, vec2 xz) {
  float off = md.x, ao = abs(off), hw = md.z, cd = hw >= 1.0 ? hw - ao : -rd;      // cd：到最近路緣的距離（路面上為正）。45.28：用道路中心線算（平順、和中央虛線一致），不用 8 m 一格的距離場（邊線會歪扭）
  float mk = step(1.0, hw) * step(rd, 0.0);      // 微分要在所有像素都算（不提早 return）
  float fo = max(fwidth(off), 0.02), fc = max(fwidth(cd), 0.02), fp = fwidth(md.y * 32.0);
  float dash = clamp((min(md.y * 32.0 + fp * 0.5, 12.8) - max(md.y * 32.0 - fp * 0.5, 0.0)) / max(fp, 1e-3), 0.0, 1.0);
  dash = mix(dash, 0.4, smoothstep(2.0, 8.0, fp));      // 遠處：虛線平均成 40% 的亮度（不閃）
  // 路邊的白色實線：離路緣 1.2 m（真實 0.6 m）
  float edge = clamp((min(cd + fc * 0.5, 1.38) - max(cd - fc * 0.5, 1.02)) / fc, 0.0, 1.0);
  // 車道線：從路緣往內每 7 m（真實 3.5 m）一條白色虛線（道路的寬度資料不準、兩條車道線靠在一起時，照實際路面畫才不會重疊）
  float q = (cd - 1.2) / 7.0, qd = abs(q - floor(q + 0.5)) * 7.0;
  float wl = q > 0.5 ? clamp((0.18 - qd) / fc + 0.5, 0.0, 1.0) * dash : 0.0;
  float gk = 1.0;
  // 路面中央的「稜線」（兩側路緣的距離相等的地方）距離場的斜率變小：那附近不畫車道線（不會出現 V 形的線）
  { vec2 jx = dFdx(xz), jy = dFdy(xz); float dx = dFdx(off), dy = dFdy(off), det = jx.x * jy.y - jx.y * jy.x;
    vec2 gr = abs(det) > 1e-6 ? vec2(jy.y * dx - jx.y * dy, -jy.x * dx + jx.x * dy) / det : vec2(1.0);
    float gl = length(gr); gk = smoothstep(0.7, 0.9, gl) * (1.0 - smoothstep(1.12, 1.35, gl));      // 45.28：兩條線交界（中心線距離換邊）的地方斜率不是 1：不畫任何標線（不會出現菱形）
    wl *= gk; edge *= gk; }
  float yel = 0.0;
  if (md.w < 0.5) {
    // 雙向道路：中央一條白色虛線（導演給的參考圖，45.28 改：不用雙黃線），兩側 2.5 m 內不畫車道線
    wl = max(wl * smoothstep(2.0, 3.0, ao), clamp((min(off + fo * 0.5, 0.18) - max(off - fo * 0.5, -0.18)) / fo, 0.0, 1.0) * step(ao, hw) * dash * gk);
  }
  float wk = max(edge, wl) * mk, yk = yel * mk;
  vec3 col = mix(vec3(1.55, 1.56, 1.52), vec3(1.5, 1.12, 0.25), yk / max(wk + yk, 1e-3));
  return vec4(col, clamp(wk + yk, 0.0, 1.0) * 0.85);
}
uniform float uD3Lamp;
/**
 * 45.28（導演：晚上 18:00～06:00，14 m 以上的道路有路燈）：不加真的點光源，著色器直接算路燈照在路面上的光圈。
 *   路燈在兩側路緣內 1.5 m，每側 64 m 一盞（真實 32 m），兩側錯開；光圈半徑約 9 m（高斯；45.42 起 ×3）；燈頭是一個小亮點（從空中看是一串光點）。
 *   遠處（光圈比像素小）改成沿路平均的亮度（不閃）。回傳 xyz = 照度（乘上地面顏色）、w = 燈頭亮點。【提案】間距、光圈大小、亮度
 */
// 45.42（導演：夜間的路燈範圍 300%）：光圈半徑 ×3（高斯 σ 7 → 21 m）。光圈變大後會和相鄰的燈、對面那一側的燈重疊：
//   每側算最近的五盞（md.y 每 32 m 一圈，所以實際是每側 32 m 一盞、兩側錯開 16 m），對面那一側的橫向距離 = 路寬的一半 + 到中心線的距離。
//   原本 al 只在燈的一側正確（另一半會跳回 0），光圈小時看不出來，光圈放大後會有接縫，所以一起改成以最近的燈為準
float d3LampSide(float al, float ac) { float s = 0.0; for (int i = -2; i <= 2; i++) { float d = al + float(i) * 32.0; s += exp(-(d * d + ac * ac) / 882.0); } return s; }
vec4 d3Lamp(vec4 md, float rd, float lin) {
  float mk = lin * (1.0 - smoothstep(0.0, 3.0, rd)) * uD3Lamp * max(step(13.9, d3HwMax), md.w);      // 路燈只在 14 m（真實）以上的道路
  float hwL = max(md.z, d3HwMax), cd = hwL >= 1.0 ? hwL - abs(md.x) : -rd, side = md.x >= 0.0 ? 1.0 : 0.0;
  float al = (fract(md.y + 0.5 - side * 0.5) - 0.5) * 32.0;              // 到最近一盞燈的沿路距離（這一側）
  float alO = (fract(md.y + side * 0.5) - 0.5) * 32.0;                   // 對面那一側
  float ac = cd - 1.5, acO = hwL * 2.0 - cd - 1.5;            // 燈在路緣內 1.5 m
  float fp = fwidth(md.y * 32.0), fc = max(fwidth(cd), 0.02);
  float near = d3LampSide(al, ac) + d3LampSide(alO, acO);
  float avg = 1.32 * (exp(-(ac * ac) / (882.0 + fc * fc)) + exp(-(acO * acO) / (882.0 + fc * fc)));      // 沿路平均（σ√2π ÷ 32 × 0.8）
  float k = smoothstep(18.0, 60.0, fp);
  float pool = mix(near, avg, k);
  pool *= 0.3; pool = pool / (1.0 + 0.45 * max(pool - 1.0, 0.0));      // 光圈放大後整條路連成一片：每盞的亮度降到 0.3，重疊後大約和原本光圈中心一樣亮（不要整條路一片白）【提案】
  float head = clamp(1.0 - (sqrt(al * al + ac * ac) - 0.6) / max(fc, 0.3), 0.0, 1.0) * (1.0 - smoothstep(6.0, 20.0, fp));
  return vec4(vec3(1.0, 0.6, 0.28) * pool * 1.2 * mk, head * mk);
}
${D03_CRANE_GLSL}
${D03_TUNNEL_CUT_GLSL}
float d3PhK = 0.0;      // 46.16：剛才那一點有多少是航照（0～1；地形著色器用來減掉程序鋪面）
${D03_PHOTO_STREAM_GLSL}
${D03_SAT_GLSL}`;
export function d03GeoUniforms(u: Record<string, THREE.IUniform>) { u.uD3DB = U_D3DB; Object.assign(u, photoStreamUniforms()); u.tD3P = U_D3P; u.tD3S = U_D3S; u.uD3SM = U_D3SM; u.tD3C = U_D3C; u.uD3G = U_D3G; u.tD3R = U_D3R; u.tD3RT = U_D3RT; u.uD3MK = U_D3MK; u.uD3Lamp = U_D3LAMP; u.uD3CR = U_D3CR; u.uD3CRN = U_D3CRN; u.uD3CRB = U_D3CRB; u.uD3TA = U_D3TA; u.uD3TB = U_D3TB; u.uD3TC = U_D3TC; u.uD3TD = U_D3TD; }

/** 第 45.26 版：遠景地形（±194.4 km）的底色與海岸距離場（每單位 48 m） */
export const D03_FAR_HALF = 194400;
export const U_D3FS = { value: null as THREE.Texture | null };
export const U_D3FC = { value: null as THREE.Texture | null };
export function loadD03FarTextures(onReady: () => void) {
  const L = new THREE.TextureLoader(); let n = 0;
  const fcDone = track(), fsDone = track();
  const done = () => { if (++n === 2) onReady(); };
  L.load(farSdfPng as unknown as string, (t) => {
    fcDone();
    t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
    U_D3FC.value = t; done();
  }, undefined, fcDone);
  loadPhotoTex(farSatKtx as unknown as string, farSatJpg as unknown as string, { srgb: true, aniso: 8 }, (t) => { U_D3FS.value = t; done(); fsDone(); }, fsDone);      // 45.32：KTX2
}

/**
 * 第 45.92 版（手機模擬實測第三關：JS 記憶體出擊後 1.3 GB、飛行中約 670 MB；記憶體統計最大的是道路區塊陣列 75 MB、
 *   縮小後的海岸距離場畫布 64 MB〔手機才有〕、道路縮小版 23 MB）：這幾張只給著色器用、上傳顯示卡後不會再更新，
 *   出擊預熱畫過一次之後釋放瀏覽器記憶體裡的原始資料（和 44.07 版釋放其他地形資料貼圖同一個做法）
 */
export function releaseD03GeoData(r: THREE.WebGLRenderer) {
  let bytes = 0;
  for (const u of [U_D3RT, U_D3R, U_D3C]) {
    const t = u.value as any; if (!t || t.userData.released) continue;
    try { r.initTexture(t); } catch { continue; }
    const p: any = r.properties.get(t);
    if (!p || !p.__webglInit || p.__version !== t.version || t.version <= 0) continue;      // 還沒上傳完：下次再說
    const img: any = t.image; if (!img) continue;
    if (img.data && img.data.length) { bytes += img.data.byteLength; img.data = new (img.data.constructor)(0); }
    else if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) { bytes += img.width * img.height * 4; const w = img.width, h = img.height; img.width = img.height = 0; t.source.data = { width: w, height: h }; }
    else if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) { bytes += img.naturalWidth * img.naturalHeight * 4; t.source.data = { width: img.naturalWidth, height: img.naturalHeight }; }
    else continue;
    t.userData.released = true;
  }
  if (bytes) console.info(`[d03] 釋放只給著色器用的地形資料 ${(bytes / 1048576).toFixed(0)} MB`);
}
