/**
 * 第 41.78 版：蕈狀雲的碰撞範圍。和 render/NukeFX.ts 畫雲團用的是同一組公式（雲帽、圓頂、煙柱、基浪、由下往上淡出），
 * 所以碰撞範圍和看到的雲體一樣大。只算「雲體的外形」，不是每一團煙各自判定。
 * NukeFX 的公式改了，這裡要跟著改。
 */
import { terrainHeight } from '../world/terrain';

const END = 45;      // 和 NukeFX 的 END 相同：演出結束，雲體消失
const smooth01 = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
export const nukeShockR = (t: number) => (t <= 0 ? 0 : 2400 * Math.pow(t, 0.72));

/** 點 (x, y, z) 在不在爆心 c、引爆後 t 秒的蕈狀雲裡面 */
export function insideMushroom(cx: number, cy: number, cz: number, t: number, x: number, y: number, z: number): boolean {
  if (t < 0.3 || t > END) return false;
  const H = cy + 300 * Math.min(1, t / 2) + 8000 * (1 - Math.exp(-Math.max(0, t - 0.8) / 10));      // 雲帽中心高度
  const A = 400 + 2600 * (1 - Math.exp(-t / 9)), a = 300 + 900 * (1 - Math.exp(-t / 8));      // 雲帽的環半徑、厚度
  const grow = Math.min(1, t / 1.8);
  // 由下往上淡出：淡出線以下的雲體已經散掉
  const fadeP = smooth01((t - (END - 17)) / 17), hf = cy - 1500 + (H + a * 1.6 - cy + 3000) * fadeP;
  if (fadeP > 0 && y < hf + 600) return false;
  const dx = x - cx, dz = z - cz, rh = Math.hypot(dx, dz);
  // 雲帽＋圓頂：扁的橢球（水平半徑 = 環半徑 + 厚度，垂直 = 環的上下緣 + 圓頂）
  {
    const Rh = (A + a * 0.95) * grow + a * 0.5, top = H + (a * 0.65 + a * 0.5) * grow, bot = H - a * 0.85 * grow;
    const cyc = (top + bot) / 2, ry = Math.max(50, (top - bot) / 2);
    const q = (rh / Math.max(1, Rh)) ** 2 + ((y - cyc) / ry) ** 2;
    if (q <= 1) return true;
  }
  // 煙柱：從地面到雲帽底部的圓柱，頂端變寬
  {
    const stemVis = Math.min(1, Math.max(0, (t - 1.2) / 6));
    if (stemVis > 0) {
      const stemTop = H - a * 0.55, y0 = cy * 0.2, yTop = y0 + (stemTop - y0) * stemVis;
      if (y >= Math.min(y0, 0) - 50 && y <= yTop) {
        const k = 1 - Math.exp(-t / 10), u = Math.min(1, Math.max(0, (y - y0) / Math.max(1, stemTop - y0)));
        const rs = ((170 + 330 * k) * 0.8 + (330 + 400 * k) * 0.45) * (1 + 1.6 * u * u * u);
        if (rh <= rs) return true;
      }
    }
  }
  // 基浪：貼著地面往外擴散的一大片扁煙塵（24～44 秒之間由外往內散掉）
  if (cy < 2500 && t > 0.8) {
    const Rb = Math.min(5200, 0.65 * nukeShockR(t)), Hb = 250 + 900 * Math.min(1, t / 10);
    const left = 1 - smooth01((t - 24) / 18);      // 還沒散掉的比例（外圈先散）
    const R = Rb * (0.35 + 0.65 * left);
    if (left > 0.02 && rh <= R) {
      const g = Math.max(0, terrainHeight(x, z)), prof = Math.sqrt(Math.max(0, 1 - (rh / (Rb * 1.05)) ** 2));
      if (y <= g + 40 + Hb * prof + 150) return true;
    }
  }
  return false;
}

/**
 * 第 42 版：蕈狀雲在引爆後 t 秒的外形（和 insideMushroom 同一組公式），給結算重播畫簡單的線框用。
 * 回傳 null = 還沒成形或已經散掉。capR／capTop／capBot = 雲帽的水平半徑與上下緣；stem = 煙柱由下到上幾個高度的半徑；fadeY = 這個高度以下已經散掉。
 */
export function mushroomOutline(cy: number, t: number): { capR: number; capTop: number; capBot: number; stem: { y: number; r: number }[]; fadeY: number } | null {
  if (t < 0.3 || t > END) return null;
  const H = cy + 300 * Math.min(1, t / 2) + 8000 * (1 - Math.exp(-Math.max(0, t - 0.8) / 10));
  const A = 400 + 2600 * (1 - Math.exp(-t / 9)), a = 300 + 900 * (1 - Math.exp(-t / 8));
  const grow = Math.min(1, t / 1.8);
  const fadeP = smooth01((t - (END - 17)) / 17), fadeY = fadeP > 0 ? cy - 1500 + (H + a * 1.6 - cy + 3000) * fadeP + 600 : -1e9;
  const capR = (A + a * 0.95) * grow + a * 0.5, capTop = H + (a * 0.65 + a * 0.5) * grow, capBot = H - a * 0.85 * grow;
  const stem: { y: number; r: number }[] = [];
  const stemVis = Math.min(1, Math.max(0, (t - 1.2) / 6));
  if (stemVis > 0) {
    const stemTop = H - a * 0.55, y0 = cy * 0.2, yTop = y0 + (stemTop - y0) * stemVis, k = 1 - Math.exp(-t / 10);
    for (let i = 0; i <= 4; i++) {
      const y = y0 + (yTop - y0) * (i / 4), u = Math.min(1, Math.max(0, (y - y0) / Math.max(1, stemTop - y0)));
      stem.push({ y, r: ((170 + 330 * k) * 0.8 + (330 + 400 * k) * 0.45) * (1 + 1.6 * u * u * u) });
    }
  }
  return { capR, capTop, capBot, stem, fadeY };
}
