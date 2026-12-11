import * as THREE from 'three';

/**
 * 46.48（導演：記憶體優先）：只用來畫的大網格、貼圖，上傳到顯示卡之後丟掉 CPU 端的陣列。
 *   第三關量到：場景網格陣列約 460 MB、貼圖 CPU 端資料約 340 MB 一直留在 JS 記憶體裡，畫面只用顯示卡上的那一份。
 *   幾何：先算好包圍球、包圍盒（視錐剔除要用），每個屬性上傳完就把 array 設成 null（three.js 的 count 是建構時存好的，不受影響）。
 *   只用在不會再改頂點、不做射線、不讀頂點的網格；之後若有人要讀這些網格的頂點，要先拿掉這裡的處理。
 */
const DONE = new WeakSet<object>();
function freeArr(this: { array: unknown }) { this.array = null; }
export function freeGeoAfterUpload(g: THREE.BufferGeometry) {
  if (DONE.has(g)) return; DONE.add(g);
  if (!g.boundingSphere) g.computeBoundingSphere();
  if (!g.boundingBox) g.computeBoundingBox();
  for (const k in g.attributes) { const a = g.attributes[k] as THREE.BufferAttribute; if (a && (a as any).isBufferAttribute && !(a as any).isInterleavedBufferAttribute) a.onUpload(freeArr as any); }
  if (g.index) g.index.onUpload(freeArr as any);
}
/** 群組底下所有網格（含之後才加進來的：重複呼叫，已處理過的會跳過） */
export function freeGroupAfterUpload(o: THREE.Object3D | null | undefined) {
  if (!o) return;
  o.traverse((c) => { const m = c as THREE.Mesh; if ((m.isMesh || (m as any).isLine) && m.geometry && !(m as any).isInstancedMesh && !(m as any).isSkinnedMesh) freeGeoAfterUpload(m.geometry); });
}
/** 靜態貼圖：上傳完丟掉 CPU 端的像素（DataTexture／DataArrayTexture 的 image.data、壓縮貼圖的 mipmaps 資料）。之後不可以再設 needsUpdate */
export function freeTexAfterUpload(t: THREE.Texture) {
  const prev = t.onUpdate as ((tx: THREE.Texture) => void) | null;
  (t as any).onUpdate = (tx: THREE.Texture) => {
    if (prev) prev.call(tx, tx);
    if (tx.userData && tx.userData.keepCpu) { (tx as any).onUpdate = prev || null; return; }      // 46.xx：機體／塗裝貼圖保留原圖（見 ReleaseImages.isKeepCpu）
    const im = tx.image as any;
    if (im && im.data && (im.data as ArrayBufferView).byteLength) im.data = new (im.data.constructor)(0);
    const mm = (tx as any).mipmaps as any[] | undefined;
    if (mm && mm.length && (tx as any).isCompressedTexture) for (const m of mm) if (m && m.data) m.data = new Uint8Array(0);
    (tx as any).onUpdate = prev || null;
  };
}
/**
 * 46.48：已經在場景裡、可能已經上傳過的網格（例如分幀建的地形塊：建到一半就加進場景，後面的步驟還會讀頂點）。
 *   建完才呼叫：下一次真的畫到它之後（屬性都已上傳）丟掉頂點陣列；之後才第一次用到的索引（地形 LOD）上傳時丟。
 *   只處理 userData.releasable 的幾何（出擊預熱後本來就會釋放的那些；這裡讓之後才建好的也一樣釋放）。
 */
const NOOP = () => { /* 已處理 */ };
export function freeOnFirstRender(m: THREE.Mesh, extraIdx: (THREE.BufferAttribute | null | undefined)[] = []) {
  const g = m.geometry as THREE.BufferGeometry; if (!g || !g.userData.releasable || g.userData.released) return;
  if (!g.boundingSphere) g.computeBoundingSphere();
  if (!g.boundingBox) g.computeBoundingBox();
  for (const ix of extraIdx) if (ix && ix !== g.index) ix.onUpload(freeArr as any);
  m.onAfterRender = function () {
    m.onAfterRender = NOOP;
    if (g.userData.released) return;
    for (const k in g.attributes) { const a = g.attributes[k] as any; if (a && a.isBufferAttribute && !a.isInterleavedBufferAttribute && a.array && a.array.length) a.array = new a.array.constructor(0); }
    const ix: any = g.index; if (ix && ix.array && ix.array.length) ix.array = new ix.array.constructor(0);
    g.userData.released = true;
  } as any;
}
