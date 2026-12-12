/**
 * 46.82：雲邊緣／粒子閃爍修正的執行期開關（GPU 上 A/B 比較用，不必重新載入）。
 *   在主控台：window.__azrFix.up = false 之類。預設全開。
 *   up   ：雲的時間重建依深度挑低解析度樣本（不再拿到後方雲的樣本 → 物體邊緣的方塊、雲吃進物體）
 *   hist ：深度邊緣不沿用雲的歷史（移動中的物體不被上一幀的雲蓋住）
 *   occ  ：粒子的雲遮擋用 5 點平均（倒數距離）的雲前緣距離，不再每幀跳
 *   sort ：粒子排序用離鏡頭的直線距離＋產生序號當同分的次序（轉鏡頭、粒子死亡交換位置時順序不亂跳）
 *   pool ：粒子池滿了改覆蓋快結束的粒子（原本隨機蓋掉一顆，可能是正濃的煙）
 *   upd  ：粒子從透明度 0 平滑淡入（原本煙一出生就是 25%、逐格動畫 40%：每顆新粒子都是一次跳變）；池滿覆蓋後補上傳那一格
 *   aaSplit：TAA 不作用在體積雲蓋住的像素（不混歷史、不抖動重新取樣、不銳化）
 */
export type AzrFix = { up: boolean; hist: boolean; occ: boolean; sort: boolean; pool: boolean; upd: boolean; aaSplit: boolean };
const g: any = typeof globalThis !== 'undefined' ? globalThis : {};
export const AZR_FIX: AzrFix = g.__azrFix || (g.__azrFix = { up: true, hist: true, occ: true, sort: true, pool: true, upd: true, aaSplit: true });
/** 46.82 診斷：最近 240 次 Effects.update 的 dt（看相鄰幀的 dt 有沒有交替：0／兩倍） */
export const FX_DT_LOG: number[] = g.__azrFxDt || (g.__azrFxDt = []);
