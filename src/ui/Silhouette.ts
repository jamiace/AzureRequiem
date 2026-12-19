import * as THREE from 'three';
import type { AircraftDefinition } from '../data/aircraft';
import { buildAircraftModel } from '../render/models';

/**
 * HUD 右下角的機體俯視圖示：直接用遊戲裡那架飛機的 3D 模型，從正上方投影成輪廓，
 * 所以外形和實際機體一致（機鼻朝上），不再是手畫的簡化多邊形。
 * 每個機種只算一次遮罩，之後依顏色（正常／受損／危急）各快取一張圖。
 */
const masks = new Map<string, HTMLCanvasElement | null>();
/** 遮罩對應的機體座標範圍（影子用）：x = 左右，z = 前後（機鼻 −z） */
export const maskExtent = new Map<string, { x0: number; x1: number; z0: number; z1: number }>();
const tinted = new Map<string, HTMLCanvasElement>();
const LEN = 300;      // 遮罩的機身長度（像素）；畫到 HUD 時再縮小，邊緣比較平滑

function buildMask(def: AircraftDefinition): HTMLCanvasElement | null {
  try {
    const group = buildAircraftModel(def).group;
    group.position.set(0, 0, 0); group.quaternion.identity(); group.scale.setScalar(1);
    group.updateMatrixWorld(true);
    // 收集要畫的網格：略過隱藏的、尾焰與發光之類的特效（加色混合或自訂著色器）
    const meshes: THREE.Mesh[] = [];
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.proxy || !m.geometry || !m.geometry.getAttribute('position')) return;
      for (let p: THREE.Object3D | null = m; p; p = p.parent) if (!p.visible) return;
      const mat: any = Array.isArray(m.material) ? m.material[0] : m.material;
      if (!mat || mat.isShaderMaterial || mat.blending === THREE.AdditiveBlending) return;
      meshes.push(m);
    });
    if (!meshes.length) return null;
    // 俯視投影：x → 左右，z → 前後（機鼻是 −z，畫在上方）
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    const v = new THREE.Vector3();
    const proj: Float32Array[] = [];
    for (const m of meshes) {
      const pos = m.geometry.getAttribute('position'), out = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(m.matrixWorld);
        out[i * 2] = v.x; out[i * 2 + 1] = v.z;
        if (v.x < minX) minX = v.x; if (v.x > maxX) maxX = v.x; if (v.z < minZ) minZ = v.z; if (v.z > maxZ) maxZ = v.z;
      }
      proj.push(out);
    }
    const half = Math.max(Math.abs(minX), Math.abs(maxX)), len = maxZ - minZ;
    if (!(len > 0.1) || !(half > 0.1)) return null;
    const sc = LEN / len, pad = 8;
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(half * 2 * sc) + pad * 2; cv.height = LEN + pad * 2;
    const c = cv.getContext('2d')!;
    const X = (x: number) => cv.width / 2 + x * sc, Y = (z: number) => pad + (z - minZ) * sc;
    maskExtent.set(def.id, { x0: -cv.width / 2 / sc, x1: cv.width / 2 / sc, z0: minZ - pad / sc, z1: minZ + (cv.height - pad) / sc });
    // 47.21：自己把三角形塗到 4 倍密度的點陣上，再縮回來。原本用 Canvas 的路徑逐三角形填色、描邊：F-14 有 18 萬個三角形，
    //   光這一架就要 8 秒多（ROG 實測），開機第一關因此停住 11.6 秒。圖只有 300 像素長，逐點塗只要幾十毫秒
    const K = 4, w = cv.width * K, h = cv.height * K, bits = new Uint8Array(w * h);
    const dot = (x: number, y: number) => { const ix = x | 0, iy = y | 0; if (ix >= 0 && iy >= 0 && ix < w && iy < h) bits[iy * w + ix] = 1; };
    const line = (x0: number, y0: number, x1: number, y1: number) => { const n = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))) || 1; for (let i = 0; i <= n; i++) dot(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n); };
    meshes.forEach((m, mi) => {
      const p = proj[mi], idx = m.geometry.getIndex(), n = idx ? idx.count : p.length / 2;
      for (let i = 0; i + 2 < n; i += 3) {
        const a = idx ? idx.getX(i) : i, b = idx ? idx.getX(i + 1) : i + 1, d = idx ? idx.getX(i + 2) : i + 2;
        const ax = X(p[a * 2]) * K, ay = Y(p[a * 2 + 1]) * K, bx = X(p[b * 2]) * K, by = Y(p[b * 2 + 1]) * K, dx = X(p[d * 2]) * K, dy = Y(p[d * 2 + 1]) * K;
        line(ax, ay, bx, by); line(bx, by, dx, dy); line(dx, dy, ax, ay);      // 三邊：極細的三角形也不會漏
        const s = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax); if (!s) continue;
        const g = s > 0 ? 1 : -1;      // 上、下表面繞行方向相反：一律當同一個方向
        const y0 = Math.max(0, Math.floor(Math.min(ay, by, dy))), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, dy))), x0 = Math.max(0, Math.floor(Math.min(ax, bx, dx))), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, dx)));
        for (let y = y0; y <= y1; y++) for (let x = x0, k = y * w + x0; x <= x1; x++, k++) {
          if (bits[k]) continue;
          const qx = x + 0.5, qy = y + 0.5;
          if (g * ((bx - ax) * (qy - ay) - (by - ay) * (qx - ax)) >= 0 && g * ((dx - bx) * (qy - by) - (dy - by) * (qx - bx)) >= 0 && g * ((ax - dx) * (qy - dy) - (ay - dy) * (qx - dx)) >= 0) bits[k] = 1;
        }
      }
    });
    // 往外擴 0.6 像素（原本描邊的半寬），再把 4×4 點平均成一個像素的不透明度
    const R = 0.6 * K, off: [number, number][] = [];
    for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) if ((x || y) && x * x + y * y <= R * R) off.push([x, y]);
    const grown = bits.slice();
    for (let y = 0; y < h; y++) for (let x = 0, k = y * w; x < w; x++, k++) {
      if (!bits[k] || (x > 0 && x < w - 1 && y > 0 && y < h - 1 && bits[k - 1] && bits[k + 1] && bits[k - w] && bits[k + w])) continue;      // 只有邊緣的點要往外擴
      for (const [ox, oy] of off) { const nx = x + ox, ny = y + oy; if (nx >= 0 && ny >= 0 && nx < w && ny < h) grown[ny * w + nx] = 1; }
    }
    const img = c.createImageData(cv.width, cv.height);
    for (let y = 0, o = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++, o += 4) {
      let n = 0; for (let j = 0; j < K; j++) for (let i = 0, k = (y * K + j) * w + x * K; i < K; i++, k++) n += grown[k];
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 255; img.data[o + 3] = Math.round(255 * n / (K * K));
    }
    c.putImageData(img, 0, 0);
    return cv;
  } catch { return null; }
}

/**
 * 取得某機種、某顏色的圖示。回傳 null = 做不出來（呼叫端改用舊的簡化輪廓）。
 * fill = 機身的半透明填色，line = 輪廓線顏色。
 */
/** 機體的俯視遮罩（白色、透明背景）；影子也用它 */
export function planformMask(def: AircraftDefinition): HTMLCanvasElement | null {
  if (!masks.has(def.id)) masks.set(def.id, buildMask(def));
  return masks.get(def.id) || null;
}
/** 第 44.07 版：先把這個機種的遮罩算好（出擊時頂點資料釋放前） */
export function prepareMask(def: AircraftDefinition) { if (!masks.has(def.id)) masks.set(def.id, buildMask(def)); }
export function aircraftIcon(def: AircraftDefinition, line: string, fill: string): HTMLCanvasElement | null {
  const key = def.id + '|' + line + '|' + fill;
  const hit = tinted.get(key); if (hit) return hit;
  if (!masks.has(def.id)) masks.set(def.id, buildMask(def));
  const mask = masks.get(def.id); if (!mask) return null;
  const w = mask.width, h = mask.height, t = 3.2;      // t = 輪廓線粗細（遮罩像素）
  const mk = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  // 輪廓：把遮罩往八個方向各偏移一點疊起來，再挖掉遮罩本身，剩下外圈
  const ring = mk(), rc = ring.getContext('2d')!;
  for (let a = 0; a < 16; a++) rc.drawImage(mask, Math.cos(a * Math.PI / 8) * t, Math.sin(a * Math.PI / 8) * t);
  rc.globalCompositeOperation = 'destination-out'; rc.drawImage(mask, 0, 0);
  rc.globalCompositeOperation = 'source-in'; rc.fillStyle = line; rc.fillRect(0, 0, w, h);
  // 機身填色
  const body = mk(), bc = body.getContext('2d')!;
  bc.drawImage(mask, 0, 0); bc.globalCompositeOperation = 'source-in'; bc.fillStyle = fill; bc.fillRect(0, 0, w, h);
  bc.globalCompositeOperation = 'source-over'; bc.drawImage(ring, 0, 0);
  tinted.set(key, body);
  return body;
}
