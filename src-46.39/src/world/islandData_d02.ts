/** 由 tools/build_islands_d02.py 產生（第 43.08 版）：第二關地圖（開闊海域＋零星小島與礁岩）的島嶼與高度圖索引。不要手動修改。
 *  x、z = 遊戲座標（x 東、z 南），r = 範圍（高度圖涵蓋中心 ±r × 1.75）。地形資料：AWS Terrain Tiles（SRTM、GMTED、ETOPO1 等公開資料） */
import type { IslandHM } from './islandData';
export const ISLAND_HM_D02: (IslandHM & { x: number; z: number; r: number; seed: number })[] = [
 {
  "n": 456,
  "b": 9100.0,
  "off": 0,
  "peak": 804.3,
  "z0": -100.0,
  "name": "Lord Howe Island（澳洲）",
  "x": -25000,
  "z": 15000,
  "r": 5200,
  "seed": 111
 },
 {
  "n": 141,
  "b": 2800.0,
  "off": 207936,
  "peak": 333.2,
  "z0": -100.0,
  "name": "Boreray, St Kilda（蘇格蘭）",
  "x": -17000,
  "z": 34000,
  "r": 1600,
  "seed": 123
 },
 {
  "n": 229,
  "b": 4550.0,
  "off": 227817,
  "peak": 405.0,
  "z0": -100.0,
  "name": "Hirta, St Kilda（蘇格蘭）",
  "x": 12000,
  "z": -30000,
  "r": 2600,
  "seed": 137
 },
 {
  "n": 211,
  "b": 4200.0,
  "off": 280258,
  "peak": 328.7,
  "z0": -100.0,
  "name": "Pitcairn（南太平洋）",
  "x": 30000,
  "z": 22000,
  "r": 2400,
  "seed": 141
 },
 {
  "n": 150,
  "b": 2975.0,
  "off": 324779,
  "peak": 206.0,
  "z0": -100.0,
  "name": "Malpelo（哥倫比亞）",
  "x": 2000,
  "z": 5000,
  "r": 1700,
  "seed": 153
 },
 {
  "n": 132,
  "b": 2625.0,
  "off": 347279,
  "peak": 267.5,
  "z0": -100.0,
  "name": "Redonda（加勒比海）",
  "x": 40000,
  "z": -10000,
  "r": 1500,
  "seed": 167
 }
];
