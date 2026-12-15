/**
 * 45.32：照片類貼圖改用 KTX2（Basis Universal）壓縮格式。
 *   顯示卡直接用壓縮格式存（桌機 BC7、手機 ETC/ASTC），顯示記憶體約為原本的 1/4～1/8，
 *   也省掉主執行緒解 JPEG、產生 mipmap 的時間（mipmap 已經事先做好放在檔案裡）。
 *   讀不到（單檔版、舊瀏覽器、轉碼器載入失敗）時退回原本的 JPEG／WebP，畫面一樣。
 *   只用在照片類的顏色貼圖；距離場、道路遮罩這類資料貼圖不壓縮（有損壓縮會讓邊界跑掉）。
 */
import * as THREE from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';

let loader: KTX2Loader | null = null;
let broken = false;
/** 主程式建好 renderer 後呼叫一次：偵測這台顯示卡支援哪些壓縮格式 */
export function initKtx2(renderer: THREE.WebGLRenderer) {
  if (loader || broken) return;
  try {
    loader = new KTX2Loader().setTranscoderPath('assets/').setWorkerLimit(2).detectSupport(renderer);
  } catch (e) { broken = true; loader = null; console.warn('KTX2 停用：', e); }
}
/** 46.xx：給 GLTFLoader 用（模型裡的 KHR_texture_basisu 貼圖）。轉碼器不能用時回傳 null：模型改用同一張圖的 WebP 備用版 */
export function ktx2Loader(): KTX2Loader | null { return loader && !broken ? loader : null; }
/** KTX2 讀成功就用它，否則退回原本的圖檔。opt 的設定兩種都會套用（KTX2 的 mipmap 用檔案裡的，不重新產生） */
export function loadPhotoTex(ktx2Url: string, fallbackUrl: string, opt: { srgb: boolean; flipY?: boolean; wrap?: THREE.Wrapping; aniso?: number; mip?: boolean }, onLoad: (t: THREE.Texture, ktx: boolean) => void, onError?: () => void) {
  const apply = (t: THREE.Texture) => {
    t.colorSpace = opt.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = opt.wrap ?? THREE.ClampToEdgeWrapping;
    t.minFilter = opt.mip === false ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    if (opt.aniso) t.anisotropy = opt.aniso;
    t.needsUpdate = true;
  };
  const fallback = () => {
    new THREE.TextureLoader().load(fallbackUrl, (t) => { t.flipY = !!opt.flipY; t.generateMipmaps = opt.mip !== false; apply(t); onLoad(t, false); }, undefined, () => onError?.());
  };
  if (!loader || broken || !ktx2Url) { fallback(); return; }
  // KTX2 檔案在壓縮時已經依 opt.flipY 翻好（壓縮貼圖上傳時不能翻轉）
  loader.load(ktx2Url, (t) => { apply(t); onLoad(t, true); }, undefined, (e) => { console.warn('KTX2 讀取失敗，改用原圖：', ktx2Url, e); fallback(); });
}
/** 45.98：直接讀幾個 KTX2（不套設定、不退回圖檔），每個讀完呼叫 each(第幾個, 貼圖或 null)。轉碼器不能用時回傳 false、什麼都不讀 */
export function loadKtx2Raw(urls: string[], each: (k: number, t: THREE.Texture | null) => void): boolean {
  if (!loader || broken || urls.some((u) => !u)) return false;
  urls.forEach((u, k) => loader!.load(u, (t) => each(k, t), undefined, (e) => { console.warn('KTX2 讀取失敗：', u, e); each(k, null); }));
  return true;
}
