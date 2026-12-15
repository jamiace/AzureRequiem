import shimenBin from '../../assets/terrain/lazy/d03_shimen.bin';
import { makeDetailRegion } from './d03Detail';

/**
 * 46.22（導演：石門水庫那邊太粗糙）：石門水庫細部區的地形（外圈 72 m 一格 → 這裡 8 m 一格）。
 *   tools/d03_shimen/build_dem.py → shape.py → pack.py：DEM 雙三次取樣、湖底下壓、土石壩壩體、溢洪道、後池堰等造形。
 *   範圍是 2048 m 方塊 11 × 6 塊（遊戲座標），邊上 SH_FEATHER 內漸變回外圈高度（接縫和外圈一致）。
 *   碰撞、地面警告、建築、樹都走 terrainHeightSigned（⑦階段 b 起 terrain.ts 在 72 m 底圖上疊四個細部區）。
 *   46.27：讀取／取樣改用共用的 d03Detail（翡翠細部區也用）
 */
export const SH_X0 = -37376, SH_Z0 = 74752, SH_TILE = 2048, SH_NTX = 11, SH_NTZ = 6;
export const SH_X1 = SH_X0 + SH_TILE * SH_NTX, SH_Z1 = SH_Z0 + SH_TILE * SH_NTZ;
export const SH_FEATHER = 400;
export const SHIMEN_R = makeDetailRegion('shimen', SH_X0, SH_Z0, SH_TILE, SH_NTX, SH_NTZ, shimenBin, SH_FEATHER);
export const SHIMEN = SHIMEN_R.d;
export const loadShimen = () => SHIMEN_R.load();
export const inShimen = SHIMEN_R.inside;
export const shimenRaw = SHIMEN_R.raw;
export const shimenWeight = SHIMEN_R.weight;
export const shimenCover = SHIMEN_R.cover;
