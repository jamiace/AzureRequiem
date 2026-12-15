import keelungBin from '../../assets/terrain/lazy/d03_keelung.bin';
import { makeDetailRegion } from './d03Detail';

/**
 * 46.29（coordinator 待做：外圈基隆地面模糊）：基隆細部區（外圈 72 m 一格、衛星 21 m 一像素 → 8 m 地形、國土測繪中心 0.5 m 航照）。
 *   tools/d03_keelung/build_dem.py（內政部 20 m DTM＋外圈真實海岸）→ patch_mosaic.py（原始圖資遮蔽補圖）→ photo.py → cover.py → pack.py。
 *   範圍：2048 m 方塊 7 × 9（遊戲 x 64800～79136、z 2048～20480；經 121.732～121.803、緯 25.086～25.169），邊上 400 m 漸變回外圈高度。
 *   外圈地面在範圍內不畫（OuterTerrain uKlOn），由 Shimen03（共用細部網格）畫；碰撞、建築、樹、道路走 terrainHeightSigned。
 */
export const KL_X0 = 64800, KL_Z0 = 2048, KL_TILE = 2048, KL_NTX = 7, KL_NTZ = 9;
export const KEELUNG_R = makeDetailRegion('keelung', KL_X0, KL_Z0, KL_TILE, KL_NTX, KL_NTZ, keelungBin, 400);
