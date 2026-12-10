import * as THREE from 'three';
import type { Effects } from './Effects';
import { TREE_BURN } from '../world/treeBurn';

/**
 * 第 45.82 版：燃燒中的樹冒出的火焰與黑煙。
 *   樹本身的火光（樹冠上一圈往上燒的亮帶）由 TreeField 的著色器畫，大片森林同時燒也不花額外的繪製；
 *   這裡只在鏡頭附近挑一些「火場格子」（40 m 一格，記著格子裡有幾棵樹在燒、什麼時候燒完）冒火焰與煙：
 *   - 每 0.25 秒依距離挑最近的 FIRE_CELLS 格（3.5 km 內），每格依樹的數量決定火焰多寡；遠的格子火焰放大，遠看仍是一片火海。
 *   - 粒子用 Effects 的 treeFlame（火焰逐格動畫，自己的粒子池，不和雷射燒灼搶）與 wisp（煙）；總量有上限，核彈燒掉幾十萬棵樹時也不會爆量。
 *   數值都是【提案】。
 */
const CELL = 40, FIRE_CELLS = 36, FIRE_R = 3500;
interface Cell { x: number; y: number; z: number; n: number; t0: number; t1: number; h: number; acc: number; sacc: number }
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const _p = new THREE.Vector3();

class TreeFireState {
  private cells = new Map<number, Cell>();
  private pick: Cell[] = [];
  private nextPick = 0;
  private gen = -1;
  /** 一棵燃燒中的樹（位置、起火時間、燃燒秒數、樹高） */
  add(x: number, y: number, z: number, t0: number, dur: number, h: number) {
    const key = Math.floor(x / CELL) * 65536 + Math.floor(z / CELL);
    const c = this.cells.get(key);
    if (!c) { this.cells.set(key, { x, y, z, n: 1, t0, t1: t0 + dur, h, acc: Math.random(), sacc: Math.random() }); return; }
    if (c.n < 40) c.n++;      // 同一棵樹換細緻度重建時會再登記一次：上限 40 棵就好（只影響火焰多寡）
    c.t0 = Math.min(c.t0, t0); c.t1 = Math.max(c.t1, t0 + dur); c.h = Math.max(c.h, h);
  }
  count() { return this.cells.size; }
  update(fx: Effects, cam: THREE.Vector3, dt: number) {
    if (this.gen !== TREE_BURN.gen) { this.gen = TREE_BURN.gen; this.cells.clear(); this.pick.length = 0; }
    if (!this.cells.size || dt <= 0) return;
    const T = TREE_BURN.uT.value;
    if (T >= this.nextPick) {
      this.nextPick = T + 0.25;
      const pk = this.pick; pk.length = 0;
      const R2 = FIRE_R * FIRE_R;
      for (const [k, c] of this.cells) {
        if (T > c.t1) { this.cells.delete(k); continue; }
        if (T < c.t0) continue;
        const dx = c.x - cam.x, dz = c.z - cam.z, d2 = dx * dx + dz * dz;
        if (d2 > R2) continue;
        (c as any).d2 = d2;
        if (pk.length < FIRE_CELLS) { pk.push(c); continue; }
        // 只留最近的 FIRE_CELLS 格（替換掉最遠的那一格）
        let wi = 0; for (let i = 1; i < pk.length; i++) if ((pk[i] as any).d2 > (pk[wi] as any).d2) wi = i;
        if (d2 < (pk[wi] as any).d2) pk[wi] = c;
      }
    }
    for (const c of this.pick) {
      if (T < c.t0 || T > c.t1) continue;
      const d = Math.sqrt(Math.max(1, (c.x - cam.x) ** 2 + (c.y - cam.y) ** 2 + (c.z - cam.z) ** 2));
      const life = (T - c.t0) / Math.max(1, c.t1 - c.t0);      // 0 起火 → 1 燒完
      const env = Math.min(1, (T - c.t0) / 2) * (1 - Math.max(0, (life - 0.7) / 0.3));      // 燒起來、最後漸漸熄滅
      const big = Math.max(1, d / 700);      // 遠處的火焰放大（畫面上不會只剩一個亮點）
      const sz = Math.min(2.2, 0.8 + c.n * 0.06) * big;
      // 火焰：每格每秒 3～9 團（樹越多越旺）
      c.acc += dt * (3 + Math.min(6, c.n * 0.4)) * env;
      while (c.acc >= 1) {
        c.acc -= 1;
        const s = rand(5, 9) * sz, h = c.h * rand(0.45, 0.95);
        fx.treeFlame.emit(_p.set(c.x + rand(-CELL, CELL) * 0.45, c.y + h, c.z + rand(-CELL, CELL) * 0.45), rand(-0.8, 0.8), rand(1.5, 3.5), rand(-0.8, 0.8), rand(0.7, 1.2), s, s * rand(1.2, 1.6), 1, 0.95, 0.9, 0.9, 1, 0);
      }
      // 黑煙：每格每秒約 1 團，往上飄、被風吹斜
      c.sacc += dt * (0.6 + Math.min(1.2, c.n * 0.05)) * env;
      while (c.sacc >= 1) {
        c.sacc -= 1;
        const g = rand(0.16, 0.26);
        fx.wisp.emit(_p.set(c.x + rand(-15, 15), c.y + c.h * 1.1, c.z + rand(-15, 15)), rand(3, 7), rand(9, 15), rand(-2, 2), rand(7, 11), 18 * Math.min(1.6, sz), rand(80, 120) * Math.min(1.6, sz), g, g * 0.97, g * 0.94, 0.75, 0.5, 3);
      }
    }
  }
}
export const TREE_FIRE = new TreeFireState();
