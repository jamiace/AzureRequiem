import { COMMON } from '../data/common';
import type { Aircraft } from './Aircraft';
/**
 * HUD 開始畫敵機方框的距離（公尺）：和 CombatHUD 畫框用同一條規則（第 41.73 版：鎖定距離很遠的兵裝，框跟著放大）。
 * 第 44.37 版（使用者指定）：一波戰鬥的配樂，等這一波任一架敵機的方框出現在 HUD 上才開始播
 */
export function hudRangeM(pl: Aircraft) {
  return Math.max(COMMON.hudRangeFt * 0.3048, pl.weapons && pl.weapons.current ? pl.weapons.current.def.lockRange * 1.1 : 0);
}
export function anyInHud(pl: Aircraft, list: Aircraft[]) { const r = hudRangeM(pl); return list.some((e) => e.active && e.pos.distanceTo(pl.pos) <= r); }
/** 45.86：玩家小隊以外的我方單位，HUD 標示距離。45.94（使用者指定）：45000 ft 改成 15000 ft */
export const ALLY_HUD_M = 15000 * 0.3048;
/** 玩家小隊（玩家＋3 僚機）：和 Sim.wingmen 同一個條件（RAVEN 1、特殊兵裝放出的單元、地面單位都不算） */
export function isSquad(ac: Aircraft) { return !(ac as any).ground && ac.faction === 'ally' && ac.slot !== 'raven' && !(ac as any).swUnit; }
/**
 * 45.86（使用者：除了我方那四架飛機以外，其他我方單位沒有進入 45000 ft 內都不顯示；45.94 改成 15000 ft）：
 *   HUD 上我方單位的框、名字、畫面邊緣箭頭是否要畫。敵方一律回 true（敵方有自己的 HUD 距離規則）。雷達不用這條
 */
export function allyHudVisible(ac: Aircraft, pl: Aircraft) {
  return ac.faction === 'enemy' || isSquad(ac) || ac.pos.distanceTo(pl.pos) <= ALLY_HUD_M;
}
