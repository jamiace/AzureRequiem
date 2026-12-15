/**
 * 45.97（使用者：核爆後的地面要像樣——凹陷的彈坑、中心熔岩、邊緣焦灼、地裂、地面掀起）：核爆留下的地面疤痕（彈坑＋焦土），保留到這一關重來。
 *
 * 參考（現實）：地面／低空核爆的彈坑是一個淺碗（直徑約為深度的 8～10 倍），坑緣是被翻起、往外推的土堆（唇），
 *   外面一大圈是噴出物覆蓋的地面，呈放射狀條紋；坑底的沙土被熔成一層玻璃（Trinity 試爆的 trinitite，暗綠到黑）。
 * 參考（遊戲常見表現）：坑底發亮的熔岩裂紋（慢慢冷卻變暗）、坑緣放射狀的地裂與翹起的地塊、往外由黑轉灰的灰燼、
 *   再往外是褐色的焦痕。
 *
 * 形狀（地形頂點往下壓；碰撞也用同一個函式，飛機撞到的就是看到的坑）：
 *   坑：半徑 Rc、深 D 的碗（1 − q²），坑緣用三組正弦擾動，不是正圓
 *   唇：坑緣外一圈隆起約 0.28 D
 *   噴出物：往外到約 3 Rc 的低矮放射條紋
 * 只在爆點離地夠低（火球碰到地面，約 1.5 km 內）時有坑；越高越淺，1.5 km 以上沒有坑（只有焦土）。
 */
export interface NukeScar { x: number; z: number; rc: number; depth: number; born: number }
export const NUKE_CRATER = { rc: 400, depth: 45, maxAgl: 1500 };
export const NUKE_SCARS: NukeScar[] = [];
export function addNukeScar(x: number, z: number, agl: number, t: number) {
  if (agl > 8000) return;      // 太高：地面沒有痕跡（和樹的燃燒一樣）
  const k = Math.max(0, Math.min(1, (NUKE_CRATER.maxAgl - agl) / (NUKE_CRATER.maxAgl - 300)));
  NUKE_SCARS.unshift({ x, z, rc: NUKE_CRATER.rc, depth: NUKE_CRATER.depth * k, born: t });      // 坑可以低於海面：坑裡的海面不畫（見 WorldView 的海面著色器）
  if (NUKE_SCARS.length > 2) NUKE_SCARS.length = 2;      // 著色器只畫最新的兩個
}
export function resetNukeScars() { NUKE_SCARS.length = 0; }

/** 單一個坑的高度變化（公尺；JS 與 GLSL 用同一個公式） */
function craterH1(dx: number, dz: number, rc: number, D: number): number {
  if (D <= 0) return 0;
  const r = Math.hypot(dx, dz); if (r > rc * 3.2) return 0;
  const a = Math.atan2(dz, dx);
  const rn = rc * (1 + 0.05 * Math.sin(3 * a + 1.3) + 0.035 * Math.sin(7 * a + 0.4) + 0.02 * Math.sin(13 * a + 2.1));
  const q = r / rn;
  let h = q < 1 ? -D * (1 - q * q) : 0;
  h += 0.28 * D * Math.exp(-(((q - 1) / 0.22) ** 2)) * (0.8 + 0.2 * Math.sin(5 * a + 0.7) + 0.15 * Math.sin(11 * a + 2.3));
  if (q > 1) { const ray = Math.pow(0.5 + 0.5 * Math.sin(23 * a + 3 * Math.sin(5 * a)), 4); h += 0.07 * D * Math.exp(-(q - 1) / 0.7) * ray; }
  return h;
}
export function craterDy(x: number, z: number): number {
  if (!NUKE_SCARS.length) return 0;
  let h = 0;
  for (const s of NUKE_SCARS) h += craterH1(x - s.x, z - s.z, s.rc, s.depth);
  return h;
}
/** GLSL：uNkCr / uNkCr2 = (x, z, Rc, D) */
export const CRATER_GLSL = `
float nkCr1(vec2 p, vec4 c) {
  if (c.w <= 0.0) return 0.0;
  vec2 dd = p - c.xy; float r = length(dd); if (r > c.z * 3.2) return 0.0;
  float a = atan(dd.y, dd.x);
  float rn = c.z * (1.0 + 0.05 * sin(3.0 * a + 1.3) + 0.035 * sin(7.0 * a + 0.4) + 0.02 * sin(13.0 * a + 2.1));
  float q = r / rn;
  float h = q < 1.0 ? -c.w * (1.0 - q * q) : 0.0;
  h += 0.28 * c.w * exp(-pow((q - 1.0) / 0.22, 2.0)) * (0.8 + 0.2 * sin(5.0 * a + 0.7) + 0.15 * sin(11.0 * a + 2.3));
  if (q > 1.0) { float ray = pow(0.5 + 0.5 * sin(23.0 * a + 3.0 * sin(5.0 * a)), 4.0); h += 0.07 * c.w * exp(-(q - 1.0) / 0.7) * ray; }
  return h;
}
float nkCraterH(vec2 p) { return nkCr1(p, uNkCr) + nkCr1(p, uNkCr2); }
`;
