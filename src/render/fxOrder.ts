import * as THREE from 'three';

/**
 * 第 42.12 版（使用者要求全面修正「誰在前面」）：半透明特效的距離分層。
 *   three.js 對半透明物件先比 renderOrder、再比物件位置；粒子池、光束這類把所有東西放在一個網格裡的特效，位置都在世界原點，
 *   原本完全靠固定的 renderOrder 決定誰蓋誰——遠處的爆炸、光束一律畫在近處的煙上面。
 *   改成三層：遠（> 4 km）、中（400 m～4 km）、近（< 400 m）（第 44.16 版改成 10 層，見 FX_EDGES）。每一層 renderOrder 加 10：遠層的所有特效先畫，近層的最後畫；
 *   同一層內才照原本的種類順序。粒子池依距離拆成三段（排序後切開，見 Effects.ts 的 ParticlePool），其他網格每幀依離鏡頭的距離換層。
 */
export const FX_NEAR = 400, FX_FAR = 4000, FX_STEP = 10;
/**
 * 第 44.16 版（使用者回報：近處的飛彈尾煙蓋不住後面的爆炸）：三層太粗——同一層（例如 400 m～4 km）裡，
 *   爆炸的粒子池固定畫在一般煙之後，300 m 的尾煙也被 3 km 的爆炸蓋過去。改成 10 層（大約每層距離加倍），
 *   相差兩倍以上距離的特效一定照遠近順序畫；只有距離很接近的才照種類順序。
 *   層號：0 = 最遠（最先畫）… FX_BANDS - 1 = 最近（最後畫）
 */
export const FX_EDGES = [60, 150, 400, 900, 2000, 4000, 8000, 16000, 32000];
export const FX_BANDS = FX_EDGES.length + 1;
export const fxBand = (d: number) => { let b = 0; for (const e of FX_EDGES) if (d < e) b++; return b; };
const FX_EDGES2 = FX_EDGES.map((e) => e * e);
/** 用距離的平方算層號（粒子排序用，省一次開根號） */
export const fxBand2 = (d2: number) => { let b = 0; for (const e of FX_EDGES2) if (d2 < e) b++; return b; };
type Entry = { o: THREE.Object3D; base: number; dist?: (cam: THREE.Vector3) => number; gone: number; byDist?: number; after?: THREE.Object3D };
const REG: Entry[] = [];
/** 第 44.43 版：登記過的戰鬥特效（迷彩的前景不透明度用；天氣、雲、雨不在裡面） */
export function fxObjects(out: THREE.Object3D[]) { for (const e of REG) out.push(e.o); return out; }
/** 登記一個依距離換層的特效網格。dist 省略 = 用物件的世界位置量距離 */
export function regFx(o: THREE.Object3D, base: number, dist?: (cam: THREE.Vector3) => number, after?: THREE.Object3D) { REG.push({ o, base, dist, gone: 0, after }); o.renderOrder = base; }
const _w = new THREE.Vector3();
/**
 * 第 42.17 版（使用者回報：核爆的地面煙塵蓋在比它近的 V 字航跡上）：很大的特效（核爆各元件、30 km 長的 V 字航跡）光靠三層不夠——
 *   同一層裡原本照固定的種類順序（航跡 2 最先、核爆 5～6.6），遠的核爆永遠蓋在近的航跡上。
 *   這類特效改成「同一層內也依距離排」：順序 = 2.05～4.85 之間，越近越大（60 km 內線性），再加上元件自己的微小偏移（保持同一組內部的先後）
 */
export const distKey = (d: number) => 4.85 - 2.8 * Math.min(1, Math.max(0, d / 60000));      // 2.05～4.85：比同一層的煙、火、爆炸粒子（5 以上）先畫，近處的戰鬥特效照樣蓋在大型背景特效上
export function regFxByDist(o: THREE.Object3D, off: number, dist: (cam: THREE.Vector3) => number) { REG.push({ o, base: 2, dist, gone: 0, byDist: off }); o.renderOrder = 2; }
/** 第 42.17 版：改登記過的特效的基本順序（例如核爆依排名換順序），距離分層照樣加在上面 */
export function setFxBase(o: THREE.Object3D, base: number) { for (const e of REG) if (e.o === o) { e.base = base; return; } o.renderOrder = base; }
/** 每幀畫之前呼叫 */
export function updateFxOrder(cam: THREE.Vector3) {
  for (let i = REG.length - 1; i >= 0; i--) {
    const e = REG[i];
    // 已經不在場景裡的（換關卡、飛機模型重建、尾跡結束）：連續 600 幀不在就從名單移除
    let r: THREE.Object3D = e.o; while (r.parent) r = r.parent;
    if (!(r as THREE.Scene).isScene) { if (++e.gone > 600) REG.splice(i, 1); continue; }
    e.gone = 0;
    if (!e.o.visible) continue;
    const d = e.dist ? e.dist(cam) : e.o.getWorldPosition(_w).distanceTo(cam);
    e.o.renderOrder = (e.byDist !== undefined ? distKey(d) + e.byDist : e.base) + fxBand(d) * FX_STEP;
  }
  // Apply pairwise ordering after the current frame's distance bands are known.
  for (const { o, base, after } of REG) {
    if (after?.visible && o.visible) o.renderOrder = Math.max(o.renderOrder, after.renderOrder + base);
  }
}
/** 點到線段的距離 */
export function segDist(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z, l2 = abx * abx + aby * aby + abz * abz;
  let t = l2 > 1e-6 ? ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / l2 : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(a.x + abx * t - p.x, a.y + aby * t - p.y, a.z + abz * t - p.z);
}

/**
 * 第 42.16 版（審查）：用「統一替代材質」畫遮擋物（前景距離圖、迷彩遮罩）之前，先把裡面半透明、不寫深度的子物件
 *   （尾焰、音爆雲、凝結錐這些）藏起來——替代材質會把它們當成實心的，尾焰的熱擾動被自己的尾焰擋掉、迷彩折射被挖出尾焰形狀的洞。
 *   回傳被藏起來的物件，畫完呼叫 showAll 還原
 */
export function hideSoft(roots: Iterable<any>, out: any[] = []): any[] {
  out.length = 0;
  for (const r of roots) r.traverse((c: any) => {
    const m0 = Array.isArray(c.material) ? c.material[0] : c.material;
    if (c.visible && m0 && m0.transparent && !m0.depthWrite) { c.visible = false; out.push(c); }
  });
  return out;
}
export function showAll(list: any[]) { for (const c of list) c.visible = true; list.length = 0; }
