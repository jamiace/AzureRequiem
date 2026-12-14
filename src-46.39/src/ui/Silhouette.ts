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
    c.fillStyle = '#fff'; c.strokeStyle = '#fff'; c.lineWidth = 1.2; c.lineJoin = 'round';
    const X = (x: number) => cv.width / 2 + x * sc, Y = (z: number) => pad + (z - minZ) * sc;
    maskExtent.set(def.id, { x0: -cv.width / 2 / sc, x1: cv.width / 2 / sc, z0: minZ - pad / sc, z1: minZ + (cv.height - pad) / sc });
    meshes.forEach((m, mi) => {
      const p = proj[mi], idx = m.geometry.getIndex(), n = idx ? idx.count : p.length / 2;
      c.beginPath();
      for (let i = 0; i + 2 < n; i += 3) {
        const a = idx ? idx.getX(i) : i, b = idx ? idx.getX(i + 1) : i + 1, d = idx ? idx.getX(i + 2) : i + 2;
        const ax = X(p[a * 2]), ay = Y(p[a * 2 + 1]), bx = X(p[b * 2]), by = Y(p[b * 2 + 1]), dx = X(p[d * 2]), dy = Y(p[d * 2 + 1]);
        // 上表面與下表面的三角形繞行方向相反，疊在一起會互相抵銷成破洞：一律改成同一個方向再填色
        const ccw = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax) > 0;
        c.moveTo(ax, ay); if (ccw) { c.lineTo(bx, by); c.lineTo(dx, dy); } else { c.lineTo(dx, dy); c.lineTo(bx, by); } c.closePath();
        if ((i / 3) % 4000 === 3999) { c.fill('nonzero'); c.stroke(); c.beginPath(); }      // 分批畫，路徑不會太大
      }
      c.fill('nonzero'); c.stroke();      // 描一圈細線把三角形之間的縫補起來
    });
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
