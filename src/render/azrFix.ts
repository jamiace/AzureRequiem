/**
 * 46.xx：雲邊緣／粒子閃爍修正的執行期開關（GPU 上 A/B 比較用，不必重新載入）。
 *   在主控台：window.__azrFix.up = false 之類。預設全開。
 *   up   ：雲的時間重建依深度挑低解析度樣本（不再拿到後方雲的樣本 → 物體邊緣的方塊、雲吃進物體）
 *   hist ：深度邊緣不沿用雲的歷史（移動中的物體不被上一幀的雲蓋住）
 *   occ  ：粒子的雲遮擋用 5 點平均（倒數距離）的雲前緣距離，不再每幀跳
 *   sort ：粒子排序用離鏡頭的直線距離＋產生序號當同分的次序（轉鏡頭、粒子死亡交換位置時順序不亂跳）
 *   pool ：粒子池滿了改覆蓋快結束的粒子（原本隨機蓋掉一顆，可能是正濃的煙）
 */
export type AzrFix = { up: boolean; hist: boolean; occ: boolean; sort: boolean; pool: boolean };
const g: any = typeof globalThis !== 'undefined' ? globalThis : {};
export const AZR_FIX: AzrFix = g.__azrFix || (g.__azrFix = { up: true, hist: true, occ: true, sort: true, pool: true });
