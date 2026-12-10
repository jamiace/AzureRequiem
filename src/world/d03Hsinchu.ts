import hsinchuBin from '../../assets/terrain/lazy/d03_hsinchu.bin';
import { makeDetailRegion } from './d03Detail';

/**
 * 46.40（導演：清華大學以及其周遭（台積電等等）都要高精度製作）：新竹細部區（外圈 72 m 一格 → 8 m 地形、國土測繪中心 0.5 m 航照）。
 *   tools/d03_hsinchu：dtm_merge.py（內政部 20 m DTM）→ build_dem.py（地形＋真實水體：各自水位、挖河道湖盆）→ fetch_photo.py → dewm_mosaic.py
 *   → patch_mosaic.py → photo.py（低頻色彩對齊外圈 z17）→ cover.py → pack.py。
 *   範圍：2048 m 方塊 9 × 9（遊戲 x -91136～-72704、z 76800～95232；經 120.958～121.049、緯 24.750～24.833），邊上 400 m 漸變回外圈高度。
 *   水面（WAT1 層）由 Shimen03 畫：只有真實水體的地方有水，細部區內不用海面或高度門檻決定水。
 */
export const HC_X0 = -91136, HC_Z0 = 76800, HC_TILE = 2048, HC_NTX = 9, HC_NTZ = 9;
export const HSINCHU_R = makeDetailRegion('hsinchu', HC_X0, HC_Z0, HC_TILE, HC_NTX, HC_NTZ, hsinchuBin, 400);
