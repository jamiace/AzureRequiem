import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { d03FineRaw, groundHeight, terrainHeightSigned } from '../world/terrain';
import { insideBuilding, texInstanced } from './Buildings';
import { DESTRUCT, DES_VERT_HEAD, DES_VERT_BODY, DES_UNIFORMS } from '../world/destruct';
import { MeshCollider, structAdd } from '../world/meshCollider';
import { TREE_PIX } from './TreeField';
import { PORTLIGHT_GLSL, portLightUniforms } from '../world/d03PortLight';
import { U_D3LAMP, U_D3CR, U_D3CRN, U_D3CRB, D3_CRANE_MAX, D03_CRANE_GLSL } from './d03Tex';

/**
 * 第三關的港口設施與地標（第 45.25 版）。原本全部是真實尺寸；45.71 起港口的貨櫃與岸橋改成 ×PORT_K（跟放大 2 倍的地圖、建築一致）。
 *   - 台北港（八里）：碼頭岸線上的貨櫃起重機（面向港池，約每 150 m 一座，最多 70 座）、碼頭後方的貨櫃堆場（照港區的主軸一列一列排，堆 1～5 層）、
 *     更裡面的倉庫、南側港區的油槽區。港區範圍與岸線由港口細格（OpenStreetMap 的岸線）決定。
 *   - 淡江大橋：單塔斜張橋，塔高 211 m（實際尺寸），長度跟著放大的河口（約 2.8 km）。
 *   - 淡水燈塔、台北 101（508 m）。
 * 碰撞：obstacleTop(x, z) 回傳這一點上設施的頂部高度（併入地表高度，見 Buildings.ts 的 TERRAIN_EXTRA）。
 */
const PORT_X_MAX = -3000;
/**
 * 45.71（使用者：碼頭的貨櫃是不是太小）：第三關地圖水平、高度都放大 2 倍，建築外形、淡江大橋（含塔高）也都 ×2，
 *   但港口的貨櫃與岸橋一直是真實尺寸，和周圍的倉庫、地圖比起來只有一半大。港口設施改成跟地圖同一個倍率：
 *   40 呎貨櫃 24.4 × 4.9 × 5.2 m（真實 12.19 × 2.44 × 2.59 的 2 倍），岸橋整台 ×2（橫梁高 90 m、吊臂伸出水面 120 m）。
 */
export const PORT_K = 2;
/** 45.95（使用者：碼頭的吊車太巨大，改回原本大小、數量減少一半；貨櫃維持現在大小）：岸橋模型不再 ×PORT_K（貨櫃、堆場照舊 ×PORT_K） */
export const CRANE_K = 1;
export const BRIDGE = { a: new THREE.Vector2(1928, -499), b: new THREE.Vector2(1150, 2181), deck: 30, width: 34, pylonT: 0.42, pylonH: 211 };
export const TAIPEI101 = { x: 31130, z: 32060, h: 1016 };      // 46.38：整棟 2 倍（見 taipei101Geometry）
const LIGHTHOUSE = { x: 2014, z: 192 };

function hash2(i: number, j: number, k: number): number {
  let h = (i * 374761393 + j * 668265263 + k * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
/** 方塊（含頂點色），中心在 (x, y, z)，大小 (w, h, d)，可繞 y 軸轉 ry、繞 x 軸轉 rx */
export function box(w: number, h: number, d: number, x: number, y: number, z: number, col: number, ry = 0, rx = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  const c = new THREE.Color(col), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g;
}
/** 兩點之間的細桿（斜拉索、支撐） */
export function rod(ax: number, ay: number, az: number, bx: number, by: number, bz: number, t: number, col: number): THREE.BufferGeometry {
  const A = new THREE.Vector3(ax, ay, az), B = new THREE.Vector3(bx, by, bz), L = A.distanceTo(B);
  const g = new THREE.BoxGeometry(t, t, L).toNonIndexed();
  const m = new THREE.Matrix4().lookAt(A, B, new THREE.Vector3(0, 1, 0)); m.setPosition(A.clone().add(B).multiplyScalar(0.5));
  g.applyMatrix4(m);
  const c = new THREE.Color(col), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv');
  return g;
}
/** 貨櫃起重機（岸橋）：局部座標 x 沿著岸線、+z 朝水面、y 朝上；腳距 18 m × 30 m，橫梁高 45 m，吊臂伸出水面 60 m */
export function craneGeometry(): THREE.BufferGeometry {
  const R = 0xb03a2e, W = 0xe8e6e0, G = 0x5a5c60, parts: THREE.BufferGeometry[] = [];
  for (const x of [-9, 9]) for (const z of [0, -30]) parts.push(box(2.2, 45, 2.2, x, 22.5, z, R));
  for (const x of [-9, 9]) parts.push(box(2.4, 3.2, 32, x, 44, -15, R));
  for (const z of [0, -30]) parts.push(box(20, 3, 2.4, 0, 44, z, R));
  for (const x of [-9, 9]) parts.push(box(1.2, 1.2, 30, x, 12, -15, R));
  for (const x of [-2.6, 2.6]) parts.push(box(2.2, 3, 92, x, 49, 15, W));      // 吊臂（伸出水面）與後伸臂
  parts.push(box(7.5, 1, 92, 0, 47.6, 15, G));
  parts.push(box(12, 7, 14, 0, 54, -22, W));                                      // 機房
  parts.push(box(3.5, 3.5, 4, 0, 44.5, 8, G));                                    // 吊具小車
  for (const x of [-7, 7]) parts.push(rod(x, 46, -26, x * 0.4, 80, -20, 1.6, R));   // A 字架
  for (const x of [-7, 7]) parts.push(rod(x, 46, -14, x * 0.4, 80, -20, 1.6, R));
  parts.push(box(6, 2, 2, 0, 80, -20, R));
  for (const x of [-2.6, 2.6]) { parts.push(rod(x * 0.6, 80, -20, x, 50, 58, 0.9, G)); parts.push(rod(x * 0.6, 80, -20, x, 50, 30, 0.9, G)); parts.push(rod(x * 0.6, 80, -20, x, 50, -30, 0.9, G)); }      // 第 45.26 版：鋼索 0.6 → 0.9 m（遠處不到一個像素會閃）
  return mergeGeometries(parts)!;
}
function frustum(rb: number, rt: number, h: number, y: number, col: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, 4, 1).toNonIndexed(); g.rotateY(Math.PI / 4); g.translate(0, y + h / 2, 0);
  const c = new THREE.Color(col), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv');
  return g;
}
/**
 * 46.38（使用者：台北 101 要好好做，高度也要符合，2 倍）：照實際外形重做，整棟放大 2 倍（地圖水平是真實的 2 倍，101 原本照真實尺寸、看起來太細太矮）。
 *   真實尺寸（約略）：塔尖 508 m、屋頂 449 m；1–26 樓往上收的基座（底約 62 m 見方）；27–90 樓 8 節、每節 8 層（約 33.6 m）往外展開 7°；
 *   91–101 樓往上一階階收；塔尖約 60 m。平面是四角各兩道內凹的方形；基座頂四面各有一個如意圓飾。乘 2 → 塔尖 1016 m。
 *   每個零件帶 aG（x：沿外牆的周長 m，y：1 = 玻璃帷幕、2 = 每節頂的燈帶）：著色器畫樓層線、豎框，夜間亮窗與燈帶（見 T101_FRAG）。
 */
export const T101_K = 2, T101_TOP = 508 * T101_K;
function t101Outline(): [number, number][] {
  const a = 0.76, b = 0.88, o: [number, number][] = [];
  const c: [number, number][] = [[1, -a], [1, a], [b, a], [b, b], [a, b]];      // 一個角（+x、+z）的兩道內凹，轉 4 次
  for (let r = 0; r < 4; r++) { const cs = Math.cos(r * Math.PI / 2), sn = Math.sin(r * Math.PI / 2); for (const [x, z] of c) o.push([x * cs - z * sn, x * sn + z * cs]); }
  return o;
}
function t101Prism(ol: [number, number][], hb: number, ht: number, y0: number, h: number, col: number, kind: number, cap = true): THREE.BufferGeometry {
  const P: number[] = [], G: number[] = [], n = ol.length, y1 = y0 + h;
  let u = 0;
  for (let k = 0; k < n; k++) {
    const [ax, az] = ol[k], [bx, bz] = ol[(k + 1) % n], len = Math.hypot(bx - ax, bz - az) * (hb + ht) / 2;
    const A0 = [ax * hb, y0, az * hb], B0 = [bx * hb, y0, bz * hb], A1 = [ax * ht, y1, az * ht], B1 = [bx * ht, y1, bz * ht];
    P.push(...A0, ...B1, ...B0, ...A0, ...A1, ...B1); G.push(u, kind, u + len, kind, u + len, kind, u, kind, u, kind, u + len, kind);
    u += len;
  }
  if (cap) for (let k = 0; k < n; k++) { const [ax, az] = ol[k], [bx, bz] = ol[(k + 1) % n]; P.push(0, y1, 0, bx * ht, y1, bz * ht, ax * ht, y1, az * ht); G.push(0, 0, 0, 0, 0, 0); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aG', new THREE.Float32BufferAttribute(G, 2));
  g.computeVertexNormals();
  const c = new THREE.Color(col), m = P.length / 3, a = new Float32Array(m * 3); for (let i = 0; i < m; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function t101Plain(g: THREE.BufferGeometry): THREE.BufferGeometry { g.deleteAttribute('uv'); g.setAttribute('aG', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2)); return g; }
/** 台北 101（局部座標，地面 y = 0，已乘 T101_K） */
function taipei101Geometry(): THREE.BufferGeometry {
  const K = T101_K, GL = 0x4f8580, GD = 0x44736e, BAND = 0xc9d0cc, parts: THREE.BufferGeometry[] = [];
  const OL = t101Outline(), SQ: [number, number][] = [[1, -1], [1, 1], [-1, 1], [-1, -1]].map(([x, z]) => [x, z] as [number, number]);
  const OCT: [number, number][] = []; for (let k = 0; k < 8; k++) OCT.push([Math.cos(k * Math.PI / 4 + Math.PI / 8), Math.sin(k * Math.PI / 4 + Math.PI / 8)]);
  // 裙樓（購物中心）：塔的南側、6 層樓高，頂上一圈退縮
  parts.push(t101Plain(box(150 * K, 36 * K, 90 * K, 0, 18 * K, 40 * K, 0x8e9896)));
  parts.push(t101Plain(box(120 * K, 4 * K, 70 * K, 0, 38 * K, 40 * K, 0x7f8a88)));
  // 基座：1–26 樓（0–110 m），底 62 m、頂 50 m 見方
  parts.push(t101Prism(OL, 31 * K, 25 * K, 0, 110 * K, GD, 1));
  // 基座頂四面的如意圓飾（直徑約 14 m，金色）
  for (let r = 0; r < 4; r++) {
    const d = new THREE.CylinderGeometry(7 * K, 7 * K, 1.6 * K, 20).toNonIndexed(); d.rotateX(Math.PI / 2); d.translate(0, 100 * K, 25.6 * K); d.rotateY(r * Math.PI / 2);
    const c = new THREE.Color(0xb8943c), m = d.getAttribute('position').count, a = new Float32Array(m * 3); for (let i = 0; i < m; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    d.setAttribute('color', new THREE.BufferAttribute(a, 3)); const dg = t101Plain(d), ga = dg.getAttribute('aG') as THREE.BufferAttribute; for (let i = 0; i < ga.count; i++) ga.setY(i, 3); parts.push(dg);
  }
  // 八節（27–90 樓）：每節 33.6 m，底 23 m、頂 27.1 m 半寬（往外 7°），節頂一圈突出的燈帶
  for (let i = 0; i < 8; i++) {
    const y0 = (110 + i * 33.6) * K;
    parts.push(t101Prism(OL, 23 * K, 27.1 * K, y0, 33.6 * K - 1.4 * K, i % 2 ? GL : GD, 1));
    parts.push(t101Prism(OL, 27.6 * K, 27.6 * K, y0 + 33.6 * K - 1.4 * K, 1.4 * K, BAND, 2));
  }
  // 91–101 樓往上收（378.8–438 m）、屋頂機房（到 449 m）
  const top = 110 + 8 * 33.6;
  parts.push(t101Prism(OL, 20 * K, 19 * K, top * K, 16 * K, GL, 1));
  parts.push(t101Prism(OL, 20.5 * K, 20.5 * K, (top + 16) * K, 1 * K, BAND, 2));
  parts.push(t101Prism(OL, 16 * K, 15 * K, (top + 17) * K, 16 * K, GD, 1));
  parts.push(t101Prism(OL, 16.5 * K, 16.5 * K, (top + 33) * K, 1 * K, BAND, 2));
  parts.push(t101Prism(OL, 12 * K, 11 * K, (top + 34) * K, 25.2 * K, GL, 1));      // 到 438 m
  parts.push(t101Prism(SQ, 8 * K, 7 * K, 438 * K, 11 * K, 0x6f7f7c, 0));        // 屋頂（449 m）
  // 塔尖：底座＋八角細尖（449–508 m），中段兩圈環
  parts.push(t101Prism(OCT, 4.5 * K, 3.6 * K, 449 * K, 7 * K, 0x9aa3a1, 0));
  parts.push(t101Prism(OCT, 2.2 * K, 0.35 * K, 456 * K, 52 * K, 0xc4cbca, 0));
  for (const y of [470, 486]) parts.push(t101Prism(OCT, 2.6 * K, 2.6 * K, y * K, 1.2 * K, 0x9aa3a1, 0));
  return mergeGeometries(parts)!;
}
/**
 * 46.58（導演：「101 炸不掉？」「10 發普通飛彈」「過程會變黑，不是整棟黑，是部分焦黑，跟 anzu 一樣」）：
 *   101 登記成可破壞的地標（DESTRUCT，耐久 10 發飛彈；其他武器照既有的換算：MPBM 依距離最多約 5.6 發、機砲每發 1.6 / 72 發、核爆 2 km 內全毀）。
 *   焦黑不用整棟一起變黑的 desScorch（受損越多整棟越黑），改用 ANZU（StingrayView）的局部戰損斑：每中一發，在爆點（投影到外牆上）留一塊燒焦斑，
 *   6 種花樣（大小、細碎程度、覆蓋率）輪流、相鄰的不重複，1.5 秒內燒開；斑裡的夜間亮窗、燈帶熄掉。最多 T101_SPOT_N 塊，滿了就把最近的那塊擴大。
 *   第 10 發：照建築倒塌系統倒下（頂點 aDes 往下壓、MeshCollider 的碰撞跟著降到瓦礫堆高度、bldCollapse 的爆炸／碎片／粉塵／黑煙），燈全滅。
 *   斑的位置用 101 的局部座標（地面中心 = 原點、倒塌前的位置），倒塌時跟著頂點一起壓下去。
 */
export const T101_SPOT_N = 40;
/** 與 StingrayView 的 DMG_VARIANTS 相同（scale = 紋路細碎程度（1/m）、cover = 覆蓋率、r = 半徑倍率） */
const T101_VARS = [
  { scale: 0.08, cover: 0.55, r: 1.3 }, { scale: 0.14, cover: 0.75, r: 1.7 }, { scale: 0.22, cover: 0.9, r: 1.1 },
  { scale: 0.05, cover: 0.6, r: 2.2 }, { scale: 0.3, cover: 0.45, r: 1.5 }, { scale: 0.11, cover: 0.95, r: 2.6 },
];
/** 一發飛彈的焦黑斑基準半徑（m，再乘花樣的 r：約 22～52 m）【提案】 */
const T101_SPOT_R = 20;
/** 101 的外牆半寬（局部座標，m；四角內凹的方形外形，取外接正方形的半寬）：爆點投影到外牆用 */
export function t101HalfW(y: number): number {
  const K = T101_K, sec = 33.6 * K, b0 = 110 * K, b1 = b0 + 8 * sec;
  if (y < b0) return (31 - 6 * y / b0) * K;
  if (y < b1) { const f = (y - b0) / sec - Math.floor((y - b0) / sec); return (23 + 4.1 * f) * K; }
  const top = 110 + 8 * 33.6, yy = y / K;
  if (yy < top + 17) return 20 * K;
  if (yy < top + 34) return 16 * K;
  if (yy < 438) return 12 * K;
  if (yy < 456) return 8 * K;
  return 2.2 * K * Math.max(0.2, 1 - (yy - 456) / 52);
}
/** 101 的外形（局部座標）：塔身（外接正方形）或南側的裙樓 */
export function t101Inside(lx: number, lz: number): boolean {
  const K = T101_K;
  return (Math.abs(lx) <= 31 * K + 1 && Math.abs(lz) <= 31 * K + 1) || (Math.abs(lx) <= 75 * K + 1 && lz >= -5 * K - 1 && lz <= 85 * K + 1);
}
/** 101 的焦黑斑（模組層級：Port03 重建時保留；DESTRUCT.reset 時清掉） */
export const T101_SC = {
  uSpot: { value: Array.from({ length: T101_SPOT_N }, () => new THREE.Vector4()) },
  uSpotP: { value: Array.from({ length: T101_SPOT_N }, () => new THREE.Vector4()) },
  uSpotE: { value: new Array<number>(T101_SPOT_N).fill(0) },
  uSpotN: { value: 0 },
  uT101Off: { value: 0 },
  /** 每塊斑出現的時間（DESTRUCT.time）、花樣 */
  t0: new Array<number>(T101_SPOT_N).fill(0), vi: new Array<number>(T101_SPOT_N).fill(0),
  n: 0,
  /** 機砲、遠處的小傷害累積到 0.5 發才留一塊斑 */
  small: 0, sx: 0, sy: 0, sz: 0, sw: 0,
  slot: -1,
  reset() { this.n = 0; this.small = this.sw = 0; this.uSpotN.value = 0; this.uT101Off.value = 0; for (const p of this.uSpotP.value) p.set(0, 0, 0, 0); this.uSpotE.value.fill(0); },
  /** 爆點（局部座標）投影到外牆上 */
  project(lx: number, ly: number, lz: number, out: THREE.Vector3) {
    const y = Math.min(T101_TOP - 20, Math.max(2, ly));
    if (y < 37 * T101_K && Math.abs(lx) <= 76 * T101_K && lz > 31 * T101_K) {      // 裙樓：照爆點（最高到裙樓頂）
      out.set(lx, Math.min(ly, 38 * T101_K), Math.min(lz, 85 * T101_K)); return out;
    }
    const hw = t101HalfW(y), m = Math.max(Math.abs(lx), Math.abs(lz));
    if (m > hw) { out.set(lx * hw / m, y, lz * hw / m); return out; }
    if (m < 1) { out.set(hw, y, 0); return out; }
    out.set(lx, y, lz); return out;
  },
  /** 受到 dmg 發的傷害，爆點 (lx, ly, lz)（局部座標） */
  hit(dmg: number, lx: number, ly: number, lz: number) {
    if (!(dmg > 0)) return;
    if (dmg < 0.5) {      // 機砲彈著、範圍邊緣：累積（位置取加權平均）
      this.sx += lx * dmg; this.sy += ly * dmg; this.sz += lz * dmg; this.sw += dmg; this.small += dmg;
      if (this.small < 0.5) return;
      lx = this.sx / this.sw; ly = this.sy / this.sw; lz = this.sz / this.sw; dmg = this.small; this.small = this.sx = this.sy = this.sz = this.sw = 0;
    }
    const p = this.project(lx, ly, lz, _t101P), S = this.uSpot.value, P = this.uSpotP.value;
    // 已經滿了：最近的那一塊擴大
    if (this.n >= T101_SPOT_N) {
      let bi = 0, bd = 1e18; for (let i = 0; i < this.n; i++) { const d = (S[i].x - p.x) ** 2 + (S[i].y - p.y) ** 2 + (S[i].z - p.z) ** 2; if (d < bd) { bd = d; bi = i; } }
      S[bi].w = Math.min(90, S[bi].w * (1 + 0.12 * Math.min(2, dmg))); return;
    }
    // 花樣：和附近 4 塊不重複（ANZU 的 assignSpots）
    const near = Array.from({ length: this.n }, (_, i) => i).sort((a, b) => _d2(S[a], p) - _d2(S[b], p)).slice(0, 4).map((i) => this.vi[i]);
    let v = (this.n * 5 + Math.floor(Math.abs(p.y) * 0.37) + Math.floor(Math.abs(p.x + p.z))) % T101_VARS.length;
    for (let k = 0; k < T101_VARS.length && near.includes(v); k++) v = (v + 1) % T101_VARS.length;
    const V = T101_VARS[v], i = this.n++;
    S[i].set(p.x, p.y, p.z, T101_SPOT_R * V.r * Math.min(2, Math.max(0.6, Math.sqrt(dmg))));
    P[i].set(V.scale, V.cover, v * 17.3 + 3.1 + i * 1.37, 0);
    this.vi[i] = v; this.t0[i] = DESTRUCT.time; this.uSpotN.value = this.n;
  },
  /** 每幀：燒開（1.5 秒）、餘燼（約 10 秒內退掉）、倒塌後燈全滅 */
  update() {
    const P = this.uSpotP.value, E = this.uSpotE.value, T = DESTRUCT.time;
    for (let i = 0; i < this.n; i++) { const a = Math.max(0, T - this.t0[i]); P[i].w = Math.max(0.001, Math.min(1, a / 1.5)); E[i] = Math.exp(-a / 4) * 0.8 + 0.2 * Math.exp(-a / 25); }
    this.uT101Off.value = this.slot >= 0 ? Math.min(1, DESTRUCT.K(this.slot) * 3) : 0;
  },
};
const _t101P = new THREE.Vector3();
function _d2(a: THREE.Vector4, b: THREE.Vector3) { return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2; }
DESTRUCT.onReset.push(() => T101_SC.reset());
/** 46.58：101 的焦黑斑（片段著色器，算在 emissivemap 之前：t101K = 這一點的焦黑程度、t101Hot = 餘燼）。花紋照 StingrayView 的戰損斑 */
const T101_SPOT_GLSL = `
float t101K = 0.0, t101Hot = 0.0, t101On = 1.0;
{
  float spot = 0.0, deep = 0.0;
  for (int i = 0; i < ${T101_SPOT_N}; i++) {
    if (i >= uSpotN) break;
    vec4 P = uSpotP[i]; if (P.w <= 0.0) continue;
    float d = distance(vT101L, uSpot[i].xyz) / max(uSpot[i].w, 1.0); if (d > 1.7) continue;
    float n = t1N(vT101L * P.x + P.z), m = t1N(vT101L * P.x * 3.1 + P.z * 1.7);
    float shape = d + (n - 0.5) * 0.9 + (m - 0.5) * 0.35;                  // 不規則的邊緣
    float k = (1.0 - smoothstep(0.25, 1.0, shape)) * smoothstep(1.0 - P.y, 1.05 - P.y * 0.6, n * 0.6 + m * 0.4 + 0.35);
    float g = P.w * P.w * (3.0 - 2.0 * P.w);                               // 1.5 秒內燒開（從中心往外）
    k *= 1.0 - smoothstep(g * 1.25 - 0.3, g * 1.25, shape);
    spot = max(spot, k);
    deep = max(deep, k * (1.0 - smoothstep(0.0, 0.6, shape)));
    t101Hot = max(t101Hot, uSpotE[i] * g * (1.0 - smoothstep(0.0, 0.35, shape)) * smoothstep(0.7, 0.9, m));
  }
  t101K = clamp(spot, 0.0, 1.0);
  t101On = (1.0 - t101K) * (1.0 - uT101Off);
  float n3 = t1N(vT101L * 0.1 + 7.7);
  vec3 charC = mix(vec3(0.13, 0.125, 0.12), vec3(0.015, 0.013, 0.012), clamp(deep * 0.8 + 0.4 * spot * n3, 0.0, 1.0));
  t101Char = charC;
}`;
/** 101 的外牆：樓層線（4.2 m／層）、豎框（約 3 m），遠處依 fwidth 淡成平均色；夜間隨機亮窗、節頂燈帶 */
const T101_FRAG = `
  if (vT101G.y > 0.5) {
    float fl = vT101Y / (4.2 * ${T101_K.toFixed(1)}), pn = vT101G.x / (3.0 * ${T101_K.toFixed(1)});
    vec2 w = max(fwidth(vec2(fl, pn)), 1e-4);
    if (vT101G.y < 1.5) {
      float band = 1.0 - smoothstep(0.16 - w.x, 0.16 + w.x, fract(fl));
      float mull = 1.0 - smoothstep(0.08 - w.y, 0.08 + w.y, fract(pn));
      float fa = clamp(1.0 - max(w.x, w.y) * 1.5, 0.0, 1.0);
      float lin = mix(0.16 + 0.08 * 0.84, max(band, mull * 0.7), fa);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.68, 0.66), lin * 0.55);
      float hsh = fract(sin(dot(floor(vec2(fl, pn)), vec2(12.9898, 78.233))) * 43758.5453);
      float lit = step(0.6, hsh) * (1.0 - band) * (1.0 - mull);
      // 46.38b（ROG t101 夜景：整棟一片均勻淺灰白、看不出亮窗和燈帶）：窗的平均亮度壓低，近看才是一格一格的窗；玻璃白天補一點天空反光（背光面不要近乎全黑）
      totalEmissiveRadiance += vec3(1.0, 0.84, 0.6) * mix(0.4 * 0.45, lit * 0.45, fa) * 0.5 * uD3Lamp * t101On;
      totalEmissiveRadiance += vec3(0.55, 0.66, 0.78) * 0.09 * (1.0 - uD3Lamp) * (1.0 - t101K);
    } else if (vT101G.y < 2.5) {
      totalEmissiveRadiance += vec3(1.0, 0.97, 0.9) * 1.6 * uD3Lamp * t101On;      // 每節頂的燈帶
    } else {
      totalEmissiveRadiance += vec3(1.0, 0.75, 0.32) * 0.7 * uD3Lamp * t101On;      // 如意圓飾（夜裡打金色燈）
    }
  }`;

export class Port03 {
  group = new THREE.Group();
  private obst: Float32Array | null = null;
  private ox = 0; private oz = 0; private onx = 0; private onz = 0; private os = 18;
  private boxes: { x: number; z: number; r: number; top: number; bot?: number; ds?: number }[] = [];
  constructor(prepMat: (m: THREE.Material) => void) {
    this.group.name = 'port03';
    const F = d03FineRaw(); if (!F) return;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true }); prepMat(mat);
    // ---- 港區遮罩與「離水面多遠」（格點距離，沿格子傳遞）
    const nx = Math.min(F.nx, Math.ceil((PORT_X_MAX - F.x0) / F.step)), nz = F.nz, S = F.step;
    const port = new Uint8Array(nx * nz), dist = new Float32Array(nx * nz);
    for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
      const h = F.data[iz * F.nx + ix], k = iz * nx + ix;
      port[k] = Math.abs(h - 1.5) < 0.04 ? 1 : 0;
      dist[k] = h < -1 ? 0 : 1e9;
    }
    const D1 = S, D2 = S * 1.4142;
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) { const i = z * nx + x; let d = dist[i]; if (d === 0) continue; if (x > 0) d = Math.min(d, dist[i - 1] + D1); if (z > 0) { d = Math.min(d, dist[i - nx] + D1); if (x > 0) d = Math.min(d, dist[i - nx - 1] + D2); if (x < nx - 1) d = Math.min(d, dist[i - nx + 1] + D2); } dist[i] = d; }
    for (let z = nz - 1; z >= 0; z--) for (let x = nx - 1; x >= 0; x--) { const i = z * nx + x; let d = dist[i]; if (d === 0) continue; if (x < nx - 1) d = Math.min(d, dist[i + 1] + D1); if (z < nz - 1) { d = Math.min(d, dist[i + nx] + D1); if (x < nx - 1) d = Math.min(d, dist[i + nx + 1] + D2); if (x > 0) d = Math.min(d, dist[i + nx - 1] + D2); } dist[i] = d; }
    const P = (ix: number, iz: number) => (ix >= 0 && iz >= 0 && ix < nx && iz < nz ? port[iz * nx + ix] : 0);
    const Dd = (ix: number, iz: number) => (ix >= 0 && iz >= 0 && ix < nx && iz < nz ? dist[iz * nx + ix] : 0);
    this.obst = new Float32Array(nx * nz); this.ox = F.x0; this.oz = F.z0; this.onx = nx; this.onz = nz; this.os = S;
    const mark = (x: number, z: number, hw: number, hd: number, yaw: number, top: number) => {      // 碰撞：把設施的外形畫進障礙格
      const c = Math.cos(yaw), s = Math.sin(yaw), r = Math.hypot(hw, hd);
      for (let gz = Math.floor((z - r - F.z0) / S); gz <= Math.ceil((z + r - F.z0) / S); gz++) for (let gx = Math.floor((x - r - F.x0) / S); gx <= Math.ceil((x + r - F.x0) / S); gx++) {
        if (gx < 0 || gz < 0 || gx >= nx || gz >= nz) continue;
        const dx = F.x0 + gx * S - x, dz = F.z0 + gz * S - z, u = dx * c + dz * s, v = -dx * s + dz * c;
        if (Math.abs(u) <= hw + S * 0.5 && Math.abs(v) <= hd + S * 0.5) { const k = gz * nx + gx; this.obst![k] = Math.max(this.obst![k], top); }
      }
    };
    const axisOf = (z: number) => (z < 5200 ? -15 : -27) * Math.PI / 180;      // 北側港區主軸約 −15°、南側約 −27°
    const LAND = 4.2;      // 港區地面（畫面上的高度）
    // ---- 貨櫃起重機：岸線上（離水 1～2 格、背後至少 150 m 都是港區），水深夠（隔壁是港池），彼此至少 130 m
    const cranes: { x: number; z: number; yaw: number }[] = [];
    for (let iz = 2; iz < nz - 2 && cranes.length < 70; iz++) for (let ix = 2; ix < nx - 2 && cranes.length < 70; ix++) {
      const k = iz * nx + ix; if (!port[k] || dist[k] > S * 1.6 || dist[k] < S * 0.9) continue;
      // 朝水面的方向：距離場往下降的方向
      const gx = Dd(ix + 1, iz) - Dd(ix - 1, iz), gz = Dd(ix, iz + 1) - Dd(ix, iz - 1), gl = Math.hypot(gx, gz); if (gl < 1e-3) continue;
      const wx = -gx / gl, wz = -gz / gl, x = F.x0 + ix * S, z = F.z0 + iz * S;
      // 背後 150 m 是港區、前方 60 m 是水
      let ok = true;
      for (let t = 30; t <= 150 * PORT_K; t += 30) { const bx = Math.round(ix - wx * t / S), bz = Math.round(iz - wz * t / S); if (!P(bx, bz)) { ok = false; break; } }
      for (let t = 20; t <= 70 * PORT_K && ok; t += 25) { const fx = Math.round(ix + wx * t / S), fz = Math.round(iz + wz * t / S); if (Dd(fx, fz) > 0) ok = false; }
      if (!ok) continue;
      // 岸線要大致和港區主軸平行（只在長直的碼頭上放）
      const ax = axisOf(z), along = Math.abs(Math.cos(ax) * wz - Math.sin(ax) * wx);
      if (along < 0.85) continue;
      if (cranes.some((c) => Math.hypot(c.x - x, c.z - z) < 150 * PORT_K)) continue;
      cranes.push({ x, z, yaw: Math.atan2(wx, wz) });
    }
    // 45.95（使用者：吊車數量減少一半）：選址規則不變，沿著找到的順序隔一座拿掉一座
    for (let i = cranes.length - 1; i >= 0; i--) if (i % 2) cranes.splice(i, 1);
    if (cranes.length) {
      const g = craneGeometry(), m = new THREE.InstancedMesh(g, mat, cranes.length), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
      cranes.forEach((c, i) => { q.setFromAxisAngle(up, c.yaw); M.compose(new THREE.Vector3(c.x, LAND, c.z), q, new THREE.Vector3(CRANE_K, CRANE_K, CRANE_K)); m.setMatrixAt(i, M); this.boxes.push({ x: c.x, z: c.z, r: 26 * CRANE_K, top: LAND + 82 * CRANE_K }); });
      m.computeBoundingSphere(); this.group.add(m);
      // 45.45（導演：港口吊車也有很大的光源，跟路燈一樣做法）：不加真的光源，地形與貨櫃的著色器照吊車位置算地上的大光圈；吊車上掛一排燈頭（夜裡發亮）
      const nC = Math.min(cranes.length, D3_CRANE_MAX), B = U_D3CRB.value.set(1e9, 1e9, -1e9, -1e9);
      for (let i = 0; i < nC; i++) {
        const c = cranes[i]; U_D3CR.value[i].set(c.x, c.z, Math.sin(c.yaw), Math.cos(c.yaw));
        B.x = Math.min(B.x, c.x - 260 * CRANE_K); B.y = Math.min(B.y, c.z - 260 * CRANE_K); B.z = Math.max(B.z, c.x + 260 * CRANE_K); B.w = Math.max(B.w, c.z + 260 * CRANE_K);
      }
      U_D3CRN.value = nC;
      const heads: THREE.BufferGeometry[] = [];
      for (const x of [-9, 9]) for (const z of [-30, -15, 0]) heads.push(box(2.8, 0.8, 2.8, x, 42.2, z, 0xffffff));      // 門架橫梁下
      for (const z of [12, 26, 40, 54]) heads.push(box(2.6, 0.8, 2.6, 0, 46.9, z, 0xffffff));                             // 吊臂下
      const hg = mergeGeometries(heads)!, hm = new THREE.MeshBasicMaterial({ color: 0xfff4e0 });
      hm.toneMapped = false;
      hm.onBeforeCompile = (sh) => {
        sh.uniforms.uD3Lamp = U_D3LAMP;
        sh.fragmentShader = 'uniform float uD3Lamp;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', 'if (uD3Lamp < 0.01) discard;\n outgoingLight *= 2.6 * uD3Lamp;\n#include <opaque_fragment>');
      };
      const lm = new THREE.InstancedMesh(hg, hm, cranes.length);
      for (let i = 0; i < cranes.length; i++) { m.getMatrixAt(i, M); lm.setMatrixAt(i, M); }
      lm.computeBoundingSphere(); lm.name = 'craneLamps'; this.group.add(lm);
    } else U_D3CRN.value = 0;
    // ---- 貨櫃堆場、倉庫、油槽：照港區主軸的格子（沿主軸 14 m、垂直 3 m 一格 = 一列 40 呎貨櫃；45.71 起都 ×PORT_K），依離水的距離分區
    const stacks: number[] = [], sheds: number[] = [], tanks: number[] = [];
    const PAL = [0x1f5fa8, 0x2f7d3a, 0xb7322b, 0xd8792b, 0x8f8f8f, 0xd9d6cf, 0x6b4a2e, 0x2a8a91, 0x9a2f5a, 0xc9a227];
    for (const blk of [{ ax: -15, z0: -1e9, z1: 5200 }, { ax: -27, z0: 5200, z1: 1e9 }]) {
      const a = blk.ax * Math.PI / 180, ux = Math.cos(a), uz = Math.sin(a), vx = -uz, vz = ux;
      // 在旋轉後的座標上掃過整個港區
      const cx = -7300, cz = blk.z1 < 1e8 ? 3000 : 7100;
      for (let iv = -Math.ceil(260 / PORT_K); iv <= Math.ceil(260 / PORT_K); iv++) for (let iu = -Math.ceil(420 / PORT_K); iu <= Math.ceil(420 / PORT_K); iu++) {
        const u = iu * 14 * PORT_K, v = iv * 3 * PORT_K, x = cx + ux * u + vx * v, z = cz + uz * u + vz * v;
        if (z < blk.z0 || z >= blk.z1 || x > PORT_X_MAX) continue;
        const gx = Math.round((x - F.x0) / S), gz = Math.round((z - F.z0) / S);
        if (!P(gx, gz)) continue;
        const d = Dd(gx, gz);
        // 每 70 m × 50 m 一個區塊：決定這一塊是堆場、倉庫還是空地（道路、停車場）
        const bu = Math.floor(iu / 5), bv = Math.floor(iv / 17), r = hash2(bu, bv, blk.ax);
        const lane = (iv % 17 + 17) % 17 >= 14 || (iu % 5 + 5) % 5 === 4;      // 區塊之間的通道
        if (lane) continue;
        // 四個角都要在港區裡（不會懸在水面上）
        let inside = true;
        for (const [du, dv] of [[-7, -1.5], [7, -1.5], [-7, 1.5], [7, 1.5]]) { const qx = x + (ux * du + vx * dv) * PORT_K, qz = z + (uz * du + vz * dv) * PORT_K; if (!P(Math.round((qx - F.x0) / S), Math.round((qz - F.z0) / S))) { inside = false; break; } }
        if (!inside) continue;
        if (d > 50 * PORT_K && d < 420 * PORT_K && r < 0.72 && !insideBuilding(x, z, 9 * PORT_K)) {
          stacks.push(blk.ax, iu, iv, cx, cz);      // 第 45.27 版：先記下可以堆貨櫃的格位，之後整區做成一個堆疊模型
        } else if (false && d >= 420 && r < 0.45 && (iu % 5 + 5) % 5 === 0 && (iv % 17 + 17) % 17 === 0) {      // 第 45.26 版：倉庫、油槽改用真實建築外形（Buildings.ts）
          const L = 50 + hash2(bu, bv, 7) * 15, Wd = 34 + hash2(bu, bv, 8) * 8, H = 12 + hash2(bu, bv, 9) * 8;
          sheds.push(x + ux * L * 0.5 + vx * Wd * 0.5, z + uz * L * 0.5 + vz * Wd * 0.5, a, L, Wd, H, hash2(bu, bv, 10)); mark(x + ux * L * 0.5 + vx * Wd * 0.5, z + uz * L * 0.5 + vz * Wd * 0.5, L / 2, Wd / 2, a, LAND + H);
        } else if (false && blk.ax === -27 && d >= 300 && r > 0.88 && (iu % 5 + 5) % 5 === 1 && (iv % 17 + 17) % 17 === 3) {
          for (let tz = 0; tz < 2; tz++) for (let tx = 0; tx < 2; tx++) { const R = 14 + hash2(bu * 3 + tx, bv * 3 + tz, 11) * 6, px = x + ux * (tx * 36) + vx * (tz * 36), pz = z + uz * (tx * 36) + vz * (tz * 36); tanks.push(px, pz, R, 16 + R * 0.4); mark(px, pz, R, R, 0, LAND + 16 + R * 0.4); }
        }
      }
    }
    // 第 45.27 版（使用者：多個貨櫃做成一個堆疊的模型、合併貼圖）：每一列（同一個 40 呎格位、垂直港區主軸的 14 排）做成一個階梯狀的實心模型，
    //   同高度的相鄰排合併成一個面；每個貨櫃的顏色、門、波浪鋼板、排與排之間的縫都在一張 256 px 的合併貼圖與著色器裡（見 containerYard）
    if (stacks.length) { const y = containerYard(stacks, LAND, mark, prepMat); for (const m of y.meshes) this.group.add(m); this.yardInfo = y.info; }
    if (sheds.length) {
      const n = sheds.length / 7, g = new THREE.BoxGeometry(1, 1, 1); g.translate(0, 0.5, 0);
      const sm = new THREE.MeshLambertMaterial({ color: 0xffffff }); texInstanced(sm, false); prepMat(sm);      // 45.28：外牆貼圖（導演：不要全白）
      const m = new THREE.InstancedMesh(g, sm, n), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
      const SC = [0xb9c0c4, 0x8fa3b3, 0xd3d0c8, 0x6f8fa8, 0xa8a59a];
      for (let i = 0; i < n; i++) { const o = i * 7; q.setFromAxisAngle(up, -sheds[o + 2]); M.compose(new THREE.Vector3(sheds[o], LAND - 0.2, sheds[o + 1]), q, new THREE.Vector3(sheds[o + 3], sheds[o + 5], sheds[o + 4])); m.setMatrixAt(i, M); c.setHex(SC[Math.floor(sheds[o + 6] * SC.length)]); m.setColorAt(i, c); }
      m.computeBoundingSphere(); this.group.add(m);
    }
    if (tanks.length) {
      const n = tanks.length / 4, g = new THREE.CylinderGeometry(1, 1, 1, 24); g.translate(0, 0.5, 0);
      const tm = new THREE.MeshLambertMaterial({ color: 0xc8c8c0 }); texInstanced(tm, true); prepMat(tm);      // 45.28：儲槽鋼板貼圖、顏色壓暗（導演：不要全白）
      const m = new THREE.InstancedMesh(g, tm, n), M = new THREE.Matrix4();
      for (let i = 0; i < n; i++) { const o = i * 4; M.makeScale(tanks[o + 2], tanks[o + 3], tanks[o + 2]); M.setPosition(tanks[o], LAND - 0.2, tanks[o + 1]); m.setMatrixAt(i, M); }
      m.computeBoundingSphere(); this.group.add(m);
    }
    // 第 45.26 版：淡江大橋改到 Viaducts.ts（真實的位置與尺寸）
    // ---- 淡水燈塔（白色八角塔，約 15 m）
    {
      let lx = LIGHTHOUSE.x, lz = LIGHTHOUSE.z;
      for (let r = 0; r < 600 && terrainHeightSigned(lx, lz) < 2; r += 20) { lz -= 20; }
      const gh = groundHeight(lx, lz), parts = [frustum(3.2, 2.4, 14, gh, 0xf0efe8), box(3.4, 3, 3.4, 0, gh + 15.5, 0, 0x3a3a3a), frustum(2.2, 0.4, 2, gh + 17, 0xb43c30)];
      parts[1].translate(0, 0, 0);
      const g = mergeGeometries(parts)!; g.translate(lx, 0, lz); this.group.add(new THREE.Mesh(g, mat));
      this.boxes.push({ x: lx, z: lz, r: 4, top: gh + 19 });
    }
    // ---- 第 45.27 版（使用者：淡水漁港的情人橋與小燈塔，不用太擬真）
    // 45.42（導演：夜間三座橋都有打探照燈）：情人橋用自己的材質（同樣的頂點色＋夜間從橋面往上打的燈）
    const lvOff = { value: 0 };
    const lvMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    lvMat.onBeforeCompile = (sh) => {
      sh.uniforms.uD3Lamp = U_D3LAMP; sh.uniforms.uLvOff = lvOff;
      sh.vertexShader = 'varying vec3 vLvW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vLvW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'uniform float uD3Lamp; uniform float uLvOff; varying vec3 vLvW;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // 白色的桅杆、索、箱梁從橋面往上打燈（淡淡的粉紫白，底下亮、往上漸暗）【提案】
        { float hy = max(vLvW.y - 6.0, 0.0), fall = 0.35 + 0.65 * exp(-hy / 40.0) + 0.5 * exp(-hy / 8.0);
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.84, 0.98) * fall * 1.5 * uD3Lamp * (1.0 - uLvOff); }`);
    };
    prepMat(lvMat);
    this.loversBridge(lvMat, lvOff);
    this.wharfLight(mat);
    // ---- 台北 101
    {
      const gh = groundHeight(TAIPEI101.x, TAIPEI101.z), base = gh - 1, g = taipei101Geometry();
      // 46.58：可破壞（10 發飛彈）。只登記一次（DESTRUCT 的槽跟著整個頁面）
      const D = DESTRUCT as any, X = TAIPEI101.x, Z = TAIPEI101.z, K = T101_K;
      if (D.t101Slot === undefined) {
        D.t101Slot = DESTRUCT.register({ name: 't101', bb: [X - 76 * K, Z - 32 * K, X + 76 * K, Z + 86 * K], inside: (x: number, z: number) => t101Inside(x - X, z - Z),
          floor: base, cx: X, cz: Z, r: 36 * K, top: base + T101_TOP, noClassify: true,
          onHit: (_s: number, h: number, hx: number, hy: number, hz: number) => T101_SC.hit(h, hx - X, hy - base, hz - Z) }, 10);      // 46.58（導演指定）：10 發普通飛彈
      }
      const slot = D.t101Slot as number; T101_SC.slot = slot;
      // 倒塌：頂點帶 aDes =（槽 + 2、離地面的高度），著色器往下壓、MeshCollider 的碰撞跟著降（和城市建築同一套）
      { const pa = g.getAttribute('position'), ad = new Float32Array(pa.count * 2); for (let i = 0; i < pa.count; i++) { ad[i * 2] = slot >= 0 ? slot + 2 : 0; ad[i * 2 + 1] = Math.max(0, pa.getY(i)); } g.setAttribute('aDes', new THREE.BufferAttribute(ad, 2)); }
      g.translate(X, base, Z);
      const tm = new THREE.MeshLambertMaterial({ vertexColors: true });
      tm.onBeforeCompile = (sh) => {
        sh.uniforms.uD3Lamp = U_D3LAMP; sh.uniforms.tDes = DES_UNIFORMS.tDes;
        sh.uniforms.uSpot = T101_SC.uSpot; sh.uniforms.uSpotP = T101_SC.uSpotP; sh.uniforms.uSpotE = T101_SC.uSpotE; sh.uniforms.uSpotN = T101_SC.uSpotN; sh.uniforms.uT101Off = T101_SC.uT101Off;
        sh.vertexShader = DES_VERT_HEAD + 'attribute vec2 aG; varying vec2 vT101G; varying float vT101Y; varying vec3 vT101L;\n' + sh.vertexShader
          .replace('#include <begin_vertex>', `#include <begin_vertex>\n vT101L = transformed - vec3(${X.toFixed(2)}, ${base.toFixed(2)}, ${Z.toFixed(2)}); vT101Y = vT101L.y;\n` + DES_VERT_BODY)
          .replace('#include <project_vertex>', '#include <project_vertex>\n vT101G = aG;');
        sh.fragmentShader = `uniform float uD3Lamp; varying vec2 vT101G; varying float vT101Y; varying vec3 vT101L;
uniform vec4 uSpot[${T101_SPOT_N}]; uniform vec4 uSpotP[${T101_SPOT_N}]; uniform float uSpotE[${T101_SPOT_N}]; uniform int uSpotN; uniform float uT101Off;
float t1H(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float t1N(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(t1H(i), t1H(i + vec3(1,0,0)), f.x), mix(t1H(i + vec3(0,1,0)), t1H(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(t1H(i + vec3(0,0,1)), t1H(i + vec3(1,0,1)), f.x), mix(t1H(i + vec3(0,1,1)), t1H(i + vec3(1,1,1)), f.x), f.y), f.z); }
` + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nvec3 t101Char = vec3(0.0);\n' + T101_SPOT_GLSL + T101_FRAG + `
  diffuseColor.rgb *= 1.0 - 0.3 * uT101Off;      // 46.58：倒塌後的瓦礫堆蒙一層煙灰
  diffuseColor.rgb = mix(diffuseColor.rgb, t101Char, t101K);      // 46.58：局部焦黑斑（在樓層線、豎框之後蓋上去）
  totalEmissiveRadiance *= 1.0 - 0.85 * t101K;
  totalEmissiveRadiance += vec3(1.0, 0.32, 0.06) * t101Hot * 1.6;      // 剛燒開的斑中心：餘燼的暗紅光（約 10 秒內退掉）`);
      };
      prepMat(tm);
      const tmesh = new THREE.Mesh(g, tm); tmesh.name = 'taipei101';
      tmesh.onBeforeRender = () => T101_SC.update();
      this.group.add(tmesh);
      this.boxes.push({ x: TAIPEI101.x, z: TAIPEI101.z, r: 31 * T101_K, top: gh + T101_TOP });
    }
    this.counts = { cranes: cranes.length, stacks: this.yardInfo.containers, sheds: sheds.length / 7, tanks: tanks.length / 4 };
    this.buildColliders();
  }
  /**
   * 45.81（導演回報：有些建築打不到）：起重機、台北 101、燈塔、情人橋的碰撞改成從畫出來的模型產生（MeshCollider）。
   *   原本是以中心為準的正方形（起重機 52 m 見方、101 只有 72 m 見方）：起重機的懸臂、門架腳，101 的裙樓都在方框外，子彈、飛彈直接穿過去。
   *   貨櫃堆場照舊用障礙格（本來就是照每一排的高度畫進去的）。
   */
  private cols: { c: MeshCollider; ds?: number }[] = [];
  private inst: { c: MeshCollider; inv: THREE.Matrix4; bb: number[] }[] = [];
  private buildColliders() {
    const lovers = (DESTRUCT as any).loversSlot as number | undefined;
    const M = new THREE.Matrix4(), MI = new THREE.Matrix4();
    this.group.updateMatrixWorld(true);
    for (const o of this.group.children as any[]) {
      if (!o.isMesh || o.name === 'containerYard' || o.name === 'craneLamps') continue;
      if (o.isInstancedMesh) {
        // 起重機：同一個模型（只繞垂直軸轉、等比縮放 ×CRANE_K；45.95 起 1）→ 只建一份本地座標的碰撞，查詢時把點轉進每一座的本地座標。
        //   起重機的懸臂底下、門架之間可以穿過（under）；101、燈塔是實心的建築（從地面算起，模型內部沒有面的格子也不會被當成可以穿過）
        const local = new MeshCollider([{ g: o.geometry }]);
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, M); MI.multiplyMatrices(o.matrixWorld, M);
          const inv = MI.clone().invert(), bb = new THREE.Box3(new THREE.Vector3(local.bb[0], -1e9, local.bb[1]), new THREE.Vector3(local.bb[2], 1e9, local.bb[3])).applyMatrix4(MI);
          this.inst.push({ c: local, inv, bb: [bb.min.x, bb.min.z, bb.max.x, bb.max.z] });
          structAdd(bb.min.x, bb.min.z, bb.max.x, bb.max.z, local.maxY * MI.elements[5] + MI.elements[13]);      // 45.89：起重機 ×PORT_K 後要乘上縮放
        }
      } else this.cols.push({ c: new MeshCollider([{ g: o.geometry, m: o.matrixWorld.clone() }], 3, { under: o.name === 'loversBridge' }), ds: o.name === 'loversBridge' && lovers !== undefined && lovers >= 0 ? lovers : undefined });
    }
    // 原本的方框（起重機、燈塔、101、情人橋）由模型碰撞取代
    this.boxes.length = 0;
    for (const q of this.cols) structAdd(q.c.bb[0], q.c.bb[1], q.c.bb[2], q.c.bb[3], q.c.maxY);
    if (this.obst) for (let i = 0; i < this.obst.length; i++) if (this.obst[i] > 0) { const gx = i % this.onx, gz = (i - gx) / this.onx, x = this.ox + gx * this.os, z = this.oz + gz * this.os; structAdd(x - this.os, z - this.os, x + this.os, z + this.os, this.obst[i]); }
  }
  /**
   * 情人橋（淡水第二漁港，2003 年 2 月 14 日啟用的白色人行斜張橋，外形像帆船的桅杆與帆索）。位置照 OpenStreetMap 的橋面（八里方向的防波堤 → 北邊的碼頭木棧道，約 155 m）。
   *   簡化：拱起的橋面＋兩側欄杆、一支往北傾斜的白色桅杆、8 條索。【提案】寬 10（真實約 5 m × 2）、中間拱起 14、桅杆高 60（真實約 30 m）、傾斜 20°
   */
  private loversBridge(mat: THREE.Material, lvOff: { value: number } = { value: 0 }) {
    const S0 = new THREE.Vector2(136, -984.5), N0 = new THREE.Vector2(187.5, -1289);
    const L = S0.distanceTo(N0), dx = (N0.x - S0.x) / L, dz = (N0.y - S0.y) / L, nx = dz, nz = -dx;
    const y0 = groundHeight(S0.x, S0.y) + 0.6, y1 = groundHeight(N0.x, N0.y) + 0.6, RISE = 14, W = 10, SEG = 24, WH = 0xf2f2ee, DK = 0xd6d2ca;
    const at = (t: number) => ({ x: S0.x + dx * L * t, z: S0.y + dz * L * t, y: y0 + (y1 - y0) * t + RISE * 4 * t * (1 - t) });
    const parts: THREE.BufferGeometry[] = [], ry = Math.atan2(dx, dz);
    for (let i = 0; i < SEG; i++) {
      const a = at(i / SEG), b = at((i + 1) / SEG), sl = Math.hypot(b.x - a.x, b.z - a.z), rx = -Math.atan2(b.y - a.y, sl), len = Math.hypot(sl, b.y - a.y) + 0.3;
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, cz = (a.z + b.z) / 2;
      parts.push(box(W, 1.2, len, cx, cy - 0.6, cz, DK, ry, rx));
      parts.push(box(W * 0.6, 1.4, len, cx, cy - 1.8, cz, WH, ry, rx));      // 橋面下的箱梁
      for (const sg of [-1, 1]) parts.push(box(0.35, 2.4, len, cx + nx * sg * (W / 2 - 0.2), cy + 1.2, cz + nz * sg * (W / 2 - 0.2), WH, ry, rx));
      this.boxes.push({ x: cx, z: cz, r: 7, top: cy + 2.4, bot: cy - 6.5 });      // 45.28：橋面（含箱梁）的厚度以下可以穿過
    }
    // 兩端的引橋墩
    for (const t of [0, 1]) { const p = at(t); parts.push(box(W + 2, 2.5, 6, p.x, p.y - 1.8, p.z, DK, ry)); }
    // 桅杆：立在橋面東側、t = 0.4 的位置，往北傾斜
    const base = at(0.4), bx = base.x + nx * (W / 2 + 1.5), bz = base.z + nz * (W / 2 + 1.5), H = 60, tilt = 20 * Math.PI / 180;
    const tx = bx + dx * H * Math.sin(tilt), tz = bz + dz * H * Math.sin(tilt), ty = base.y + H * Math.cos(tilt);
    parts.push(rod(bx, base.y - 2, bz, tx, ty, tz, 1.8, WH));
    parts.push(box(3.2, 3, 3.2, bx, base.y - 3, bz, WH, ry));
    for (let i = 0; i < 8; i++) {
      const t = 0.06 + 0.86 * i / 7, p = at(t), hy = ty - 4 - i * 2.2, f = (ty - hy) / H;
      parts.push(rod(tx - dx * H * Math.sin(tilt) * f, hy, tz - dz * H * Math.sin(tilt) * f, p.x + nx * (W / 2 - 0.3), p.y + 2.2, p.z + nz * (W / 2 - 0.3), 0.45, WH));
    }
    // 45.28：桅杆沿著傾斜的方向分 6 段（每段只在自己的高度範圍內算）；索之間可以穿過
    for (let i = 0; i < 6; i++) { const f0 = i / 6, f1 = (i + 1) / 6, fm = (f0 + f1) / 2; this.boxes.push({ x: bx + (tx - bx) * fm, z: bz + (tz - bz) * fm, r: 4.5, top: base.y - 2 + (ty - base.y + 2) * f1 + 1, bot: i === 0 ? -1e9 : base.y - 2 + (ty - base.y + 2) * f0 - 2 }); }
    const g = mergeGeometries(parts)!; g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); m.name = 'loversBridge'; this.group.add(m);
    // 45.31（導演：情人橋可以破壞）：耐久 200【提案】。打塌：整座橋往下掉進水裡、往一側翻倒、桅杆跟著倒（以橋的中點為支點）
    if (!(DESTRUCT as any).loversSlot) {
      const mid = at(0.5), xs = [S0.x, N0.x], zs = [S0.y, N0.y];
      (DESTRUCT as any).loversSlot = DESTRUCT.register({ name: 'lovers', bb: [Math.min(...xs) - 12, Math.min(...zs) - 12, Math.max(...xs) + 12, Math.max(...zs) + 12], floor: 0, cx: mid.x, cz: mid.z, r: L / 2 + 6, top: mid.y + 60 }, 1);      // 45.44（導演指定）：一發飛彈
    }
    const slot = (DESTRUCT as any).loversSlot as number;
    for (const b of this.boxes) if (Math.hypot(b.x - (S0.x + N0.x) / 2, b.z - (S0.y + N0.y) / 2) < L / 2 + 20) b.ds = slot;
    const pivot = at(0.5), Mx = new THREE.Matrix4(), Mq = new THREE.Quaternion(), ax = new THREE.Vector3(dx, 0, dz), Mt = new THREE.Matrix4();
    m.matrixAutoUpdate = false;
    m.onBeforeRender = () => {
      const k = DESTRUCT.K(slot);
      lvOff.value = Math.min(1, k * 3);      // 45.42：打塌了燈就不亮
      if (k <= 0) { if (m.userData.dk) { m.matrix.identity(); m.matrixWorld.identity(); m.userData.dk = 0; } return; }
      Mq.setFromAxisAngle(ax, -0.5 * k);
      Mx.makeTranslation(-pivot.x, -pivot.y, -pivot.z); Mt.makeRotationFromQuaternion(Mq).multiply(Mx);
      Mx.makeTranslation(pivot.x, pivot.y - (pivot.y + 3) * k, pivot.z); m.matrix.multiplyMatrices(Mx, Mt);
      m.matrixWorld.copy(m.matrix); if (m.parent) m.matrixWorld.premultiply(m.parent.matrixWorld); m.userData.dk = k;
    };
  }
  /** 漁人碼頭外側防波堤（八里方向的南堤）西端的小燈塔：白色圓塔、紅色頂。【提案】高 20（真實約 10 m）、位置在 OpenStreetMap 防波堤的西端 */
  private wharfLight(mat: THREE.Material) {
    let x = -892, z = -1046;
    for (let i = 0; i < 20 && terrainHeightSigned(x, z) < 1; i++) { x += 0.99 * 15; z += 0.135 * 15; }
    const gh = groundHeight(x, z);
    const parts = [frustum(3.2, 2.6, 2, gh, 0xd9d6cf), frustum(2.4, 1.9, 14, gh + 2, 0xf4f3ee), frustum(2.0, 1.9, 2.6, gh + 16, 0xc0392b), box(2.6, 2.2, 2.6, 0, gh + 19.7, 0, 0x2b2e33), frustum(2.2, 0.5, 1.8, gh + 20.8, 0xc0392b)];
    const g = mergeGeometries(parts)!; g.translate(x, 0, z); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); m.name = 'wharfLight'; this.group.add(m);
    this.boxes.push({ x, z, r: 4, top: gh + 23 });
  }
  bridgeL = 0;
  yardInfo = { cells: 0, containers: 0, columns: 0, meshes: 0, tris: 0, verts: 0 };
  counts = { cranes: 0, stacks: 0, sheds: 0, tanks: 0 };
  /** 碰撞：(x, z) 上港口設施與地標的頂部高度（畫面上的公尺）；沒有回傳 0 */
  obstacleTop(x: number, z: number, y = Infinity): number {
    let best = 0;
    if (this.obst) {
      const gx = Math.round((x - this.ox) / this.os), gz = Math.round((z - this.oz) / this.os);
      if (gx >= 0 && gz >= 0 && gx < this.onx && gz < this.onz) best = this.obst[gz * this.onx + gx];
    }
    for (const b of this.boxes) if (Math.abs(x - b.x) < b.r && Math.abs(z - b.z) < b.r && !(b.bot !== undefined && y < b.bot) && !(b.ds !== undefined && DESTRUCT.K(b.ds) > 0.35)) best = Math.max(best, b.top);      // 45.31：打塌的情人橋不再擋
    for (const q of this.cols) {      // 45.81：模型碰撞（打塌的情人橋不再擋）
      const bb = q.c.bb; if (x < bb[0] || x >= bb[2] || z < bb[1] || z >= bb[3]) continue;
      if (q.ds !== undefined && DESTRUCT.K(q.ds) > 0.35) continue;
      const t = q.c.at(x, z, y); if (t > best) best = t;
    }
    for (const q of this.inst) {      // 45.81：起重機（本地座標的模型碰撞）
      const bb = q.bb; if (x < bb[0] || x >= bb[2] || z < bb[1] || z >= bb[3]) continue;
      // 45.89：起重機改成 ×PORT_K 之後模型有等比縮放：高度也要換算（本地 y = 世界 y × e5 + e13）
      const e = q.inv.elements, lx = e[0] * x + e[8] * z + e[12], lz = e[2] * x + e[10] * z + e[14], sy = e[5], ty = e[13];
      const t = q.c.at(lx, lz, y * sy + ty); if (t > -Infinity) { const w = (t - ty) / sy; if (w > best) best = w; }
    }
    return best;
  }
}

/**
 * 第 45.27 版：貨櫃堆場的合併貼圖（256 × 256，一張）。所有貨櫃共用，顏色在著色器裡依貨櫃編號從色票挑。
 *   R = 塗裝部分的明暗（波浪鋼板、上下橫梁、角柱），G = 塗裝遮罩（1 = 貨櫃的顏色，0 = 固定的灰階），B = 非塗裝部分的亮度（白色標誌、門閂、排與排之間的縫）
 *   版面：y 0～63 側面 A（素面）、64～127 側面 B（白色公司標誌）、128～191 頂面、192～255 端面（x 0～63 門 A、64～127 門 B）
 *   側面一格 = 12.2 m × 2.6 m；頂面一格 = 12.2 m × 3 m（一排，貨櫃 2.44 m 寬，兩邊各 0.28 m 是縫）；端面一格 = 3 m × 2.6 m。
 *   【提案】貼圖大小 256 px（使用者：那麼小的東西，貼圖也不用太高解析度）、各部位的明暗
 */
let _cAtlas: THREE.DataTexture | null = null;
/** 46.48：同一張圖集只做一次（原本每個貨櫃場各做一張，71 張共 18 MB） */
function containerAtlas(): THREE.DataTexture { if (!_cAtlas) _cAtlas = containerAtlas0(); return _cAtlas; }
function containerAtlas0(): THREE.DataTexture {
  const S = 256, d = new Uint8Array(S * S * 4);
  const put = (x: number, y: number, r: number, g: number, b: number) => { const o = (y * S + x) * 4; d[o] = Math.max(0, Math.min(255, r * 255)); d[o + 1] = Math.max(0, Math.min(255, g * 255)); d[o + 2] = Math.max(0, Math.min(255, b * 255)); d[o + 3] = 255; };
  const nz = (x: number, y: number) => hash2(x, y, 99) - 0.5;
  // 側面
  for (let v = 0; v < 2; v++) for (let y = 0; y < 64; y++) for (let x = 0; x < S; x++) {
    const xm = (x + 0.5) / S * 12.2, ym = (y + 0.5) / 64 * 2.6;
    const t = (xm / 0.278) % 1, rib = t < 0.35 ? 1 : t < 0.5 ? 1 - (t - 0.35) / 0.15 * 0.55 : t < 0.85 ? 0.45 : 0.45 + (t - 0.85) / 0.15 * 0.55;
    let sh = (0.8 + 0.2 * rib) * (0.95 + 0.05 * nz(x, y + v * 64)), g = 1, b = 0;
    if (ym < 0.16) sh = 0.58; else if (ym > 2.46) sh = 0.7;
    if (xm < 0.16 || xm > 12.04) sh = 0.6;
    if (v === 1) {      // 白色公司標誌：抽象的字形（粗細不同的直條）＋右上角的箱號
      if (ym > 0.95 && ym < 1.7 && xm > 2.6 && xm < 9.6) { const k = Math.floor((xm - 2.6) / 0.5), f = ((xm - 2.6) / 0.5) % 1, w = 0.35 + 0.4 * hash2(k, 7, 31); if (f < w && hash2(k, 3, 33) < 0.85) { g = 0; b = 0.82; } }
      if (ym > 2.0 && ym < 2.28 && xm > 10.3 && xm < 11.8 && ((xm * 6.5) % 1) < 0.62) { g = 0; b = 0.8; }
    }
    put(x, y + v * 64, sh, g, b);
  }
  // 頂面（x 沿貨櫃長邊、y 橫跨一排 3 m）
  for (let y = 0; y < 64; y++) for (let x = 0; x < S; x++) {
    const xm = (x + 0.5) / S * 12.2, ym = (y + 0.5) / 64 * 3;
    if (ym < 0.28 || ym > 2.72) { put(x, y + 128, 0, 0, 0.035); continue; }      // 排與排之間的縫
    let sh = (0.74 + 0.08 * Math.cos(xm / 0.6 * Math.PI * 2)) * (0.9 + 0.12 * nz(x, y + 128));
    if (ym < 0.36 || ym > 2.64) sh = 0.6;
    if (xm < 0.16 || xm > 12.04) sh = 0.62;
    put(x, y + 128, sh, 1, 0);
  }
  // 端面（門）：x 橫跨一排 3 m、y 是高度 2.6 m
  for (let v = 0; v < 2; v++) for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const xm = (x + 0.5) / 64 * 3, ym = (y + 0.5) / 64 * 2.6, X = x + v * 64, Y = y + 192;
    if (xm < 0.28 || xm > 2.72) { put(X, Y, 0, 0, 0.03); continue; }
    const cx = xm - 0.28;
    let sh = (0.84 + 0.1 * Math.cos(cx / 0.3 * Math.PI * 2)) * (0.95 + 0.06 * nz(X, Y)), g = 1, b = 0;
    if (ym < 0.14) sh = 0.5; else if (ym > 2.42) sh = 0.62;
    if (cx < 0.12 || cx > 2.32) sh = 0.56;
    if (Math.abs(cx - 1.22) < 0.025) sh = 0.35;
    for (const bx of [0.55, 0.95, 1.49, 1.89]) if (Math.abs(cx - bx) < 0.03 && ym > 0.14 && ym < 2.42) { g = 0; b = 0.3; }
    if (v === 1 && ym > 1.95 && ym < 2.22 && cx > 0.3 && cx < 1.05 && ((cx * 9) % 1) < 0.6) { g = 0; b = 0.8; }
    put(X, Y, sh, g, b);
  }
  for (let y = 192; y < S; y++) for (let x = 128; x < S; x++) put(x, y, 0.8, 1, 0);
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4;
  t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  return t;
}

/**
 * 第 45.27 版：貨櫃堆場。cells 每 5 個數一格：(主軸角度°, iu, iv, 中心 x, 中心 z)。
 *   一列（同一個 iu、同一個區塊的 14 排）做成一個階梯狀的實心模型：同高度的相鄰排合併成一個頂面與兩個端面，高度不同的排之間才有側面；底面不畫。
 *   高度：每一列一個基準層數（3～5 層），每一排 68% 是基準、20% 少一層、12% 隨機 1 層到基準；3.5% 的格位空著【提案】（實際的堆場一整塊大致等高，邊上參差）
 *   碰撞：每一排照它的高度畫進障礙格（和原本一樣）。
 *   模型依 1.5 km 一格分塊（視錐裁切），四邊形共用 4 個頂點（有索引）；頂點屬性：位置、法線、aC = (面上的連續座標 a, b, 排號或層數, 面的種類 + 列的亂數 × 0.9)
 */
export function containerYard(cells: number[], LAND: number, mark: (x: number, z: number, hw: number, hd: number, yaw: number, top: number) => void, prepMat: (m: THREE.Material) => void) {
  const LV = 2.6 * PORT_K, BASE = LAND - 0.1, HL = 6.1 * PORT_K, HR = 1.5 * PORT_K;      // 45.71：×PORT_K（見檔頭）
  type Col = { ax: number; iu: number; bv: number; cx: number; cz: number; ok: boolean[] };
  const cols = new Map<string, Col>();
  for (let i = 0; i < cells.length; i += 5) {
    const ax = cells[i], iu = cells[i + 1], iv = cells[i + 2], bv = Math.floor(iv / 17), key = ax + ',' + iu + ',' + bv;
    let c = cols.get(key); if (!c) { c = { ax, iu, bv, cx: cells[i + 3], cz: cells[i + 4], ok: new Array(14).fill(false) }; cols.set(key, c); }
    c.ok[iv - bv * 17] = true;
  }
  const chunks = new Map<string, { p: number[]; n: number[]; c: number[]; i: number[] }>();
  let containers = 0, quads = 0;
  for (const c of cols.values()) {
    const a = c.ax * Math.PI / 180, ux = Math.cos(a), uz = Math.sin(a), vx = -uz, vz = ux;
    const H = 3 + Math.floor(hash2(c.iu, c.bv, 21 + c.ax) * 3), h: number[] = [];
    for (let r = 0; r < 14; r++) {
      const iv = c.bv * 17 + r;
      if (!c.ok[r] || hash2(c.iu, iv, 6) < 0.035) { h.push(0); continue; }
      const q = hash2(c.iu, iv, 3);
      h.push(q < 0.68 ? H : q < 0.88 ? H - 1 : 1 + Math.floor(hash2(c.iu, iv, 4) * H));
    }
    const uc = c.iu * 14 * PORT_K, seed = hash2(c.iu, c.bv, 5 + c.ax);
    const W = (u: number, v: number): [number, number] => [c.cx + ux * u + vx * v, c.cz + uz * u + vz * v];
    const vr = (r: number) => (c.bv * 17 + r) * 3 * PORT_K;
    // 碰撞（和原本一樣，一排一個方塊）
    for (let r = 0; r < 14; r++) if (h[r] > 0) { const [x, z] = W(uc, vr(r)); mark(x, z, HL, 1.25 * PORT_K, a, LAND + h[r] * LV); containers += h[r]; }
    const [mx, mz] = W(uc, vr(7)), ck = Math.floor(mx / 1500) + ',' + Math.floor(mz / 1500);
    let ch = chunks.get(ck); if (!ch) { ch = { p: [], n: [], c: [], i: [] }; chunks.set(ck, ch); }
    const P = ch.p, N = ch.n, C = ch.c;
    const w = (ty: number) => ty + seed * 0.9;
    // 四邊形：角 = [u, v, y, a, b]，法線 (nx, ny, nz)，cz = aC.z；三角形的繞向照法線決定（正面朝外）
    const quad = (k: number[][], nx: number, ny: number, nz: number, cz: number, ty: number) => {
      const p = k.map((q) => { const [x, z] = W(q[0], q[1]); return [x, q[2], z]; });
      const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]], e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
      const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const b0 = P.length / 3;
      for (let i = 0; i < 4; i++) { P.push(p[i][0], p[i][1], p[i][2]); N.push(nx, ny, nz); C.push(k[i][3], k[i][4], cz, w(ty)); }
      if (cr[0] * nx + cr[1] * ny + cr[2] * nz >= 0) ch!.i.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3); else ch!.i.push(b0, b0 + 2, b0 + 1, b0, b0 + 3, b0 + 2);
      quads++;
    };
    const Ux = ux, Uz = uz, Vx = vx, Vz = vz;
    for (let s = 0; s < 14;) {
      if (h[s] === 0) { s++; continue; }
      let e = s; while (e + 1 < 14 && h[e + 1] === h[s]) e++;
      const v0 = vr(s) - HR, v1 = vr(e) + HR, y1 = BASE + h[s] * LV;
      // 頂面：a = 排（s → e + 1），b = 沿長邊 0 → 1，aC.z = 層數
      quad([[uc - HL, v0, y1, s, 0], [uc + HL, v0, y1, s, 1], [uc + HL, v1, y1, e + 1, 1], [uc - HL, v1, y1, e + 1, 0]], 0, 1, 0, h[s], 0);
      // 兩個端面（門）：a = 排，b = 層
      for (const sg of [-1, 1]) quad([[uc + sg * HL, v0, BASE, s, 0], [uc + sg * HL, v1, BASE, e + 1, 0], [uc + sg * HL, v1, y1, e + 1, h[s]], [uc + sg * HL, v0, y1, s, h[s]]], Ux * sg, 0, Uz * sg, 0, 2);
      s = e + 1;
    }
    // 側面：排與排之間（含最外側）高度不同的地方
    for (let r = -1; r < 14; r++) {
      const hl = r >= 0 ? h[r] : 0, hr = r + 1 < 14 ? h[r + 1] : 0; if (hl === hr) continue;
      const lo = Math.min(hl, hr), hi = Math.max(hl, hr), v = vr(r) + HR, sg = hl > hr ? 1 : -1, row = hl > hr ? r : r + 1;
      quad([[uc - HL, v, BASE + lo * LV, 0, lo], [uc + HL, v, BASE + lo * LV, 1, lo], [uc + HL, v, BASE + hi * LV, 1, hi], [uc - HL, v, BASE + hi * LV, 0, hi]], Vx * sg, 0, Vz * sg, row, 1);
    }
  }
  const atlas = containerAtlas();
  const PAL = [0x1f5fa8, 0x2f7d3a, 0xb7322b, 0xd8792b, 0x8f8f8f, 0xd9d6cf, 0x6b4a2e, 0x2a8a91, 0x9a2f5a, 0xc9a227];
  const avg = PAL.reduce((s, h) => { const c = new THREE.Color(h); return [s[0] + c.r / PAL.length, s[1] + c.g / PAL.length, s[2] + c.b / PAL.length]; }, [0, 0, 0]);
  const cm = new THREE.MeshLambertMaterial({ color: 0xffffff });
  cm.onBeforeCompile = (sh) => {
    sh.uniforms.tCt = { value: atlas };
    sh.uniforms.uD3Lamp = U_D3LAMP; sh.uniforms.uD3CR = U_D3CR; sh.uniforms.uD3CRN = U_D3CRN; sh.uniforms.uD3CRB = U_D3CRB; portLightUniforms(sh.uniforms);      // 45.45：吊車的光圈也照在貨櫃上（46.28：外圈港口光圈）
    sh.vertexShader = 'attribute vec4 aC; varying vec4 vC; varying vec3 vCrW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vC = aC;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n { vec4 crP = vec4(transformed, 1.0);\n #ifdef USE_INSTANCING\n crP = instanceMatrix * crP;\n #endif\n vCrW = (modelMatrix * crP).xyz; }');
    sh.fragmentShader = 'uniform sampler2D tCt; varying vec4 vC; varying vec3 vCrW; uniform float uD3Lamp;\n' + D03_CRANE_GLSL + PORTLIGHT_GLSL + '\nvec3 ctPal(float k) { k = floor(k * 10.0); ' + PAL.map((c, i) => { const cc = new THREE.Color(c); return `if (k < ${i + 1}.0) return vec3(${cc.r.toFixed(3)}, ${cc.g.toFixed(3)}, ${cc.b.toFixed(3)});`; }).join(' ') + ' return vec3(0.5); }\n' +
      'float ctHash(float a, float b, float c) { return fract(sin(a * 91.7 + b * 7.31 + c * 13.1) * 437.5853); }\n' +
      // 合併貼圖的一格：f = 格子裡的座標（0～1），g1、g2 = f 的螢幕導數（取樣時用連續座標的導數，格子接縫不會跳到最模糊的一層）；最模糊只到 16 px 一格
      'vec4 ctTile(vec4 tl, vec2 f, vec2 g1, vec2 g2) { vec2 sz = tl.zw * 256.0; vec2 uv = tl.xy + (f * (sz - 1.0) + 0.5) / 256.0; g1 *= tl.zw; g2 *= tl.zw; g1 *= min(1.0, 0.0625 / max(length(g1), 1e-6)); g2 *= min(1.0, 0.0625 / max(length(g2), 1e-6)); return textureGrad(tCt, uv, g1, g2); }\n' +
      sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      { float ty = floor(vC.w + 0.001), seed = fract(vC.w) / 0.9;
        vec2 q = vC.xy, qx = dFdx(q), qy = dFdy(q);
        float row, lvl, cpx; vec4 tx;
        if (ty < 0.5) {      // 頂面：a = 排（連續），b = 沿長邊
          row = floor(q.x); lvl = vC.z - 1.0; cpx = 1.0 / max(abs(qx.x) + abs(qy.x), 1e-5);
          tx = ctTile(vec4(0.0, 0.5, 1.0, 0.25), vec2(q.y, fract(q.x)), qx.yx, qy.yx);
        } else if (ty < 1.5) {      // 側面：a = 沿長邊，b = 層（連續）
          row = vC.z; lvl = floor(q.y); cpx = 1.0 / max(abs(qx.y) + abs(qy.y), 1e-5);
          float vb = step(0.55, ctHash(seed, row, lvl + 40.0));
          tx = ctTile(vec4(0.0, 0.25 * vb, 1.0, 0.25), vec2(q.x, fract(q.y)), qx, qy);
        } else {      // 端面：a = 排，b = 層
          row = floor(q.x); lvl = floor(q.y); cpx = 1.0 / max(max(abs(qx.x) + abs(qy.x), abs(qx.y) + abs(qy.y)), 1e-5);
          float vb = step(0.6, ctHash(seed, row, lvl + 70.0));
          tx = ctTile(vec4(0.25 * vb, 0.75, 0.25, 0.25), fract(q), qx, qy);
        }
        // 一個貨櫃在畫面上小於約 4 個像素時，顏色淡成平均色（次像素的五顏六色會閃爍、產生摩爾紋）
        vec3 pc = mix(vec3(${avg.map((v) => v.toFixed(3)).join(', ')}), ctPal(ctHash(seed, row, lvl)), smoothstep(1.5, 4.0, cpx));
        diffuseColor.rgb = mix(vec3(tx.b), pc * tx.r, tx.g); }`).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n if (uD3Lamp > 0.0) totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.92, 0.8) * (d3CranePool(vCrW.xz) * 1.4 + d3PortLt(vCrW.xz) * 0.9) * uD3Lamp;');      // 45.45
  };
  prepMat(cm);
  const meshes: THREE.Mesh[] = []; let verts = 0;
  for (const ch of chunks.values()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(ch.p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(ch.n.map((v) => Math.round(v * 127))), 3, true));
    g.setAttribute('aC', new THREE.Float32BufferAttribute(ch.c, 4));
    g.setIndex(ch.p.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(ch.i, 1) : new THREE.Uint16BufferAttribute(ch.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    verts += ch.p.length / 3;
    const m = new THREE.Mesh(g, cm); m.name = 'containerYard'; m.matrixAutoUpdate = false; meshes.push(m);
  }
  return { meshes, info: { cells: cells.length / 5, containers, columns: cols.size, meshes: meshes.length, tris: quads * 2, verts } };
}
