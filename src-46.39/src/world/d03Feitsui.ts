import feitsuiBin from '../../assets/terrain/lazy/d03_feitsui.bin';
import { makeDetailRegion } from './d03Detail';

/**
 * 46.27（coordinator 待做：翡翠溢洪道與下游峽谷）：翡翠水庫細部區（本體 72 m 一格 → 8 m 一格）。
 *   tools/d03_feitsui/build_dem.py（內政部 20 m DTM）→ shape.py（湖淹到滿水位、大壩下游挖出落水池、北勢溪斜水面）→ cover.py → pack.py。
 *   範圍：2048 m 方塊 8 × 6（遊戲 x 27136～43520、z 51200～63488；經 121.545～121.626、緯 24.893～24.948），邊上 400 m 漸變回本體高度。
 *   本體地面在範圍內不畫（d03Tex U_D3DB），由 Shimen03（共用的細部網格）畫；碰撞、建築、樹走 terrainHeightSigned。
 */
export const FT_X0 = 27136, FT_Z0 = 51200, FT_TILE = 2048, FT_NTX = 8, FT_NTZ = 6;
export const FEITSUI_R = makeDetailRegion('feitsui', FT_X0, FT_Z0, FT_TILE, FT_NTX, FT_NTZ, feitsuiBin, 400);
