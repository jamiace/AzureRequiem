/**
 * 第 41.74 版：核彈衝擊波把飛機、艦艇、地面車輛掀翻用的物理資料。數值是遊戲用的估計值，不是真實數據。
 *
 * 衝擊波掃過的那一刻，給目標一個「衝量」：每平方公尺的衝量 i(d)（隨距離遞減）× 迎風面積 A。
 *   - 往外推：速度變化 Δv = i·A ÷ 質量
 *   - 翻轉：風壓作用在「壓力中心」，壓力中心和重心不在同一點 → 產生力矩；角速度變化 Δω = i·A·力臂 ÷ 轉動慣量（質量 × 迴轉半徑²）
 * 越重、越矮（重心低）、底盤越寬的越難翻。
 */

/** 每平方公尺的衝量（Pa·s）：爆心約 60,000，1.5 公里約 14,000，4.4 公里約 4,000 */
export function blastImpulse(d: number) { return 60000 * Math.pow(1000 / (Math.max(0, d) + 1000), 1.6); }

/** 飛機翻滾的放大倍率：機身各處受力不均（機翼、尾翼、進氣道）的效果，單用重心到壓力中心的力臂算出來太溫和 */
export const AIR_TUMBLE_GAIN = 3;

export interface AirBlast {
  /** 戰鬥重量（kg） */
  mass: number;
  /** 迎風面積（m²，約為機翼面積） */
  area: number;
  /** 壓力中心在重心後方幾公尺（力臂；越大越容易被打得翻滾） */
  cpBehind: number;
  /** 壓力中心在重心上方幾公尺（垂直尾翼） */
  cpAbove: number;
  /** 迴轉半徑（m）：轉動慣量 = 質量 × 迴轉半徑² */
  gyr: number;
}
export const AIR_BLAST: Record<string, AirBlast> = {
  'F/A-18': { mass: 21000, area: 46, cpBehind: 1.1, cpAbove: 0.5, gyr: 4.2 },
  'F-22':   { mass: 29000, area: 78, cpBehind: 1.2, cpAbove: 0.6, gyr: 4.8 },
  'F-35':   { mass: 22000, area: 43, cpBehind: 1.0, cpAbove: 0.5, gyr: 4.2 },
  'F-14':   { mass: 27000, area: 52, cpBehind: 1.4, cpAbove: 0.6, gyr: 5.0 },
  'Su-30':  { mass: 26000, area: 62, cpBehind: 1.3, cpAbove: 0.6, gyr: 5.0 },
  'Su-35':  { mass: 25300, area: 62, cpBehind: 1.3, cpAbove: 0.6, gyr: 5.0 },
  'Su-47':  { mass: 25000, area: 56, cpBehind: 0.9, cpAbove: 0.5, gyr: 4.8 },
  'Su-57':  { mass: 25000, area: 78, cpBehind: 1.2, cpAbove: 0.6, gyr: 5.0 },
};
export const AIR_BLAST_DEFAULT: AirBlast = { mass: 25000, area: 60, cpBehind: 1.2, cpAbove: 0.6, gyr: 4.8 };

export interface GroundBlast {
  /** 重量（kg） */
  mass: number;
  /** 側面迎風面積（m²） */
  area: number;
  /** 壓力中心離翻轉軸（地面／水線）的高度（m） */
  cpH: number;
  /** 迴轉半徑（m） */
  gyr: number;
  /** 車輛：重心高度與底盤半寬（m）。重心高、底盤窄 → 傾斜到 atan(半寬 ÷ 重心高) 就會翻倒 */
  cgH?: number; halfW?: number;
  /** 艦艇：穩心高度 GM（m；越大扶正力越強）與傾覆角（超過就翻船） */
  gm?: number; capsize?: number;
}
export const GROUND_BLAST: Record<'aagun' | 'sam' | 'ship', GroundBlast> = {
  aagun: { mass: 20000, area: 14, cpH: 1.4, gyr: 1.4, cgH: 1.2, halfW: 1.5 },
  sam:   { mass: 30000, area: 25, cpH: 1.8, gyr: 1.6, cgH: 1.5, halfW: 1.4 },
  ship:  { mass: 14.5e6, area: 3600, cpH: 8, gyr: 8, gm: 1.5, capsize: 55 * Math.PI / 180 },      // DDG-1000 級（約 14,500 噸）
};
