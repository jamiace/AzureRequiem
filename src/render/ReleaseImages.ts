import * as THREE from 'three';
/**
 * 第 44.05 版（使用者指定：貼圖上傳顯示卡之後就該從記憶體釋放）：
 *   第 44.06 版（使用者指定）：出擊的黑畫面裡，把這一關場景裡的、以及所有已載入模型的貼圖一次全部上傳到顯示卡，接著釋放記憶體裡的原圖
 *   （ImageBitmap 直接 close），只留寬高。之後不再定期檢查；出擊後才載入完成的模型（例如背景讀的 ANZU）載完時做一次。
 *   不處理：畫布貼圖（會一直更新）、影片、資料貼圖（雲、地形等，程式可能還要讀）。
 *   代價：顯示卡驅動重置（很少發生）之後這些貼圖無法重新上傳，要重新載入頁面。
 */
const KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'specularIntensityMap', 'specularColorMap', 'sheenColorMap', 'transmissionMap', 'thicknessMap', 'lightMap', 'displacementMap'];
let freed = 0, freedBytes = 0;
export function releasedImages() { return { count: freed, MB: Math.round(freedBytes / 1048576) }; }
/**
 * 46.xx（導演：選機畫面的 F-14 偶爾整架白色）：機體模型、塗裝的貼圖一律保留 CPU 端的原圖（userData.keepCpu），
 *   這樣不論之後要在哪裡重新上傳（顯示卡驅動重置、換繪製器、貼圖被 dispose 後重建），都還有原圖可傳，不會變成沒貼圖的白色機體。
 *   其他貼圖照舊上傳後釋放（記憶體優先）。標記在 GltfModels 的 prepare() 裡做。
 */
export function isKeepCpu(t: THREE.Texture | null | undefined) { return !!(t && t.userData && t.userData.keepCpu); }
/** 把 root 底下所有材質用到的貼圖標記成「保留原圖」 */
export function markKeepCpu(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = (o as any).material; if (!m) return;
    for (const mt of (Array.isArray(m) ? m : [m])) {
      if (!mt) continue;
      for (const k of KEYS) { const t = mt[k]; if (t && t.isTexture) t.userData.keepCpu = true; }
    }
  });
}
function tryRelease(r: THREE.WebGLRenderer, t: THREE.Texture | null | undefined, upload = false) {
  if (!t || !(t as any).isTexture || t.userData.released || t.userData.keepCpu || (t as any).isCanvasTexture || (t as any).isVideoTexture || (t as any).isDataTexture || (t as any).isData3DTexture || (t as any).isDataArrayTexture || (t as any).isCompressedTexture || (t as any).isCubeTexture) return;
  const img: any = t.source && (t.source.data as any); if (!img) return;
  const isBitmap = typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap, isImg = typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement;
  if (!isBitmap && !isImg) return;
  if (upload) { try { r.initTexture(t); } catch { return; } }
  const p: any = r.properties.get(t);
  if (!p || !p.__webglInit || p.__version !== t.version || t.version <= 0) return;      // 還沒上傳（或還有更新沒上傳）
  const w = (img as any).width || (img as any).naturalWidth || 0, h = (img as any).height || (img as any).naturalHeight || 0;
  freedBytes += w * h * 4; freed++;
  if (isBitmap) { try { img.close(); } catch { /* 已經關了 */ } }
  t.source.data = { width: w, height: h };
  t.userData.released = true;
}
/** 上傳（upload = true 時先上傳）並釋放 roots 底下所有材質用到的圖片貼圖 */
export function releaseUploadedImages(r: THREE.WebGLRenderer, scene: THREE.Object3D | THREE.Object3D[], upload = false) {
  const roots = Array.isArray(scene) ? scene : [scene];
  for (const root of roots) root.traverse((o) => {
    const m = (o as any).material; if (!m) return;
    const ms = Array.isArray(m) ? m : [m];
    for (const mt of ms) {
      if (!mt) continue;
      for (const k of KEYS) tryRelease(r, mt[k], upload);
      if (mt.uniforms) for (const u of Object.values(mt.uniforms) as any[]) if (u && u.value && u.value.isTexture) tryRelease(r, u.value, upload);
    }
  });
}

/**
 * 第 44.07 版（使用者指定）：出擊的黑畫面裡（預熱已經把整個場景畫過一次＝頂點資料都上傳到顯示卡），
 *   把標記為 releasable 的幾何（機型原型、地形）在記憶體裡的頂點資料釋放，只留顯示卡上的那份。
 *   包圍盒、包圍球事先算好；命中判定、電漿殼改用另外的粗略外形，所以 CPU 不再需要這些頂點。
 */
let geoFreed = 0;
export function releasedGeometryMB() { return Math.round(geoFreed / 1048576); }
export function releaseGeometries(root: THREE.Object3D) {
  root.traverse((o: any) => {
    const g = o.geometry as THREE.BufferGeometry | undefined;
    if (!g || !g.userData.releasable || g.userData.released) return;
    for (const a of Object.values(g.attributes) as any[]) {
      if (!a || a.isInterleavedBufferAttribute || !a.array || !a.array.length) continue;
      geoFreed += a.array.byteLength; a.array = new (a.array.constructor)(0);
    }
    if (g.index && g.index.array && g.index.array.length) { geoFreed += g.index.array.byteLength; (g.index as any).array = new ((g.index.array as any).constructor)(0); }
    g.userData.released = true;
  });
}

/**
 * 第 44.07 版（使用者指定：只給著色器用的資料貼圖，上傳後也釋放）：
 *   目前用在地形高度圖的半精度副本（CPU 端用的是另一份 Float32 高度圖，那份保留）、
 *   以及地形表面貼圖（它們掛在 onBeforeCompile 的 uniforms 裡，一般的走訪找不到）。
 *   天氣相關的雲貼圖、雲影不釋放（天氣變化時要重算）。
 */
export function releaseTextures(r: THREE.WebGLRenderer, list: (THREE.Texture | null | undefined)[]) {
  for (const t of list) {
    if (!t || t.userData.released || t.userData.keepCpu) continue;
    if ((t as any).isDataTexture) {
      const img: any = t.image; if (!img || !img.data || !img.data.length) continue;
      try { r.initTexture(t); } catch { continue; }
      const p: any = r.properties.get(t);
      if (!p || !p.__webglInit || p.__version !== t.version || t.version <= 0) continue;
      freedBytes += img.data.byteLength; freed++;
      img.data = new (img.data.constructor)(0);
      t.userData.released = true;
    } else tryRelease(r, t, true);
  }
}
