import { rand } from '../core/math';
import { terrainHeight, groundHeight } from '../world/terrain';

/**
 * 46.77（導演：「建築物也不要再冒黑煙了，應該是灰煙 2 黑煙 1 的比例，而且不是純黑，是淺灰跟中灰」）：
 *   建築（一般城市建築、外圈、細部區、地標、被 101 壓垮的建築、101）被炸、倒塌、燃燒、壓垮時的煙與粉塵，一律從這裡取色：
 *   2 份淺灰（亮度 0.70～0.80）：1 份中灰（0.47～0.55），帶一點點暖色（r × 1.03、b × 0.96，最暗的一個色版 ≥ 0.45）。
 *   取代 45.56／45.97「倒塌煙減量混灰」（黑煙 0.17 ＋ 灰煙）與 46.72 的米灰／土黃粉塵。飛機、船艦、車輛的爆炸黑煙不受影響（不走這裡）。
 *   數值是 sRGB 顯示色（粒子池的顏色照舊直接當顯示色用）。
 */
export const BLD_SMOKE = { light: [0.7, 0.8], mid: [0.47, 0.55], lightShare: 2 / 3 };
const _c = [0, 0, 0];
/** 一顆建築煙／粉塵粒子的顏色（結果放在共用陣列，立刻用掉） */
export function bldSmoke(): number[] {
  const B = BLD_SMOKE, L = Math.random() < B.lightShare ? rand(B.light[0], B.light[1]) : rand(B.mid[0], B.mid[1]);
  _c[0] = Math.min(1, L * 1.03); _c[1] = L; _c[2] = L * 0.96;
  return _c;
}
/**
 * 爆點 p 是不是打在建築上（或緊貼建築）：terrainHeight 含建築的屋頂（Buildings.ts 的 TERRAIN_EXTRA：城市建築、外圈、細部區、港口設施與地標、101），
 *   爆點周圍 12 m 內有比地面高 4 m 以上的建築，而且爆點不高於它的屋頂 15 m → 是
 */
export function bldAt(p: { x: number; y: number; z: number }): boolean {
  for (const [ox, oz] of BLD_PROBE) {
    const x = p.x + ox, z = p.z + oz, top = terrainHeight(x, z), g = groundHeight(x, z);
    if (top > g + 4 && p.y <= top + 15 && p.y >= g - 5) return true;
  }
  return false;
}
const BLD_PROBE: [number, number][] = [[0, 0], [12, 0], [-12, 0], [0, 12], [0, -12]];
/**
 * 46.77（實機：建築被飛彈打中後 2～8 秒仍有一大團暗灰近黑的煙＝爆炸逐格貼圖 exBig／exA／exB 最後幾格的燃油黑煙）：
 *   bldSmoke 為真時，這三個逐格動畫的粒子顏色 r 帶旗標（≥ FLAG = 3；> 2.5：wisp 的蒸氣白煙 r = 1.95 不能被誤判），片段著色器把貼圖的煙段改成灰：
 *   亮度 l（貼圖 rgb 最大值）0 → K 對應到灰 LO → HI（暗的煙 → 中灰、較亮的煙 → 淺灰），權重 w = 1 − smoothstep(W0, W1, l)：
 *   暗的煙段整個換成灰，亮的火光段（l ≥ W1）保持原樣。飛機、船、車的爆炸不帶旗標，不受影響。
 *   46.77（實機：建築被打中後 5～9 秒、上方 50～150 m 仍有一團深炭灰的煙＝wisp（飄散煙的逐格貼圖本身是深灰）乘上灰色後變暗）：
 *   r = FLAG + c（c = bldSmoke 的灰，0.47～0.80）：煙段改成 c × (TLO～THI)（貼圖只留一點濃淡），不再被貼圖壓暗；r = FLAG 剛好 → 照 LO～HI 對應
 */
export const FLIP_GREY = { LO: 0.47, HI: 0.8, K: 0.3, W0: 0.32, W1: 0.6, FLAG: 3, TLO: 1, THI: 1.08 };
const F = FLIP_GREY, f3 = (v: number) => v.toFixed(3);
/** 片段著色器（tx = 貼圖、vc = 粒子顏色；放在 tx 算完、輸出之前） */
export const FLIP_GREY_GLSL = `if (vColor.r > 2.5) { float fgL = max(tx.r, max(tx.g, tx.b)); float gw = 1.0 - smoothstep(${f3(F.W0)}, ${f3(F.W1)}, fgL);
  float fgC = vColor.r - ${f3(F.FLAG)}; float gg = fgC > 0.01 ? fgC * mix(${f3(F.TLO)}, ${f3(F.THI)}, smoothstep(0.0, ${f3(F.K)}, fgL)) : mix(${f3(F.LO)}, ${f3(F.HI)}, smoothstep(0.0, ${f3(F.K)}, fgL)); tx.rgb = mix(tx.rgb, vec3(gg * 1.03, gg, gg * 0.96), gw); vc = vec3(1.0); }`;
/** 同一個對應（CPU 版，測試用）：貼圖顏色 → 顯示色 */
export function flipGrey(r: number, g: number, b: number, c = 0): number[] {
  const sm = (a: number, c: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (c - a))); return t * t * (3 - 2 * t); };
  const l = Math.max(r, g, b), w = 1 - sm(F.W0, F.W1, l), gg = c > 0.01 ? c * (F.TLO + (F.THI - F.TLO) * sm(0, F.K, l)) : F.LO + (F.HI - F.LO) * sm(0, F.K, l);
  return [r + (gg * 1.03 - r) * w, g + (gg - g) * w, b + (gg * 0.96 - b) * w];
}
/** wisp（飄散煙的逐格動畫）用：bldSmoke 的灰帶旗標（r = FLAG + 灰），著色器照這個灰上色 */
export function bldWisp(): number[] { const c = bldSmoke(); c[0] = FLIP_GREY.FLAG + c[1]; return c; }
/** 煙粒子（smoke／skirt 池）受光的下限：背光面最暗 = 顏色 × SHADE_MIN（中灰 0.47 → 0.28，約中灰的 0.6 倍） */
export const SHADE_MIN = 0.6;
