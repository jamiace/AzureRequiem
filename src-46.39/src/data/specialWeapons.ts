import SPEC from '../../data/special-weapons.json';
import { WEAPONS, type WeaponDefinition } from './weapons';

/**
 * 第 44.19 版（使用者指定：交接包的 26 款原創特殊兵裝全部做）：資料表 = data/special-weapons.json（交接包的 weapons.zh-TW.json 原樣複製）。
 *   每款註冊成一個特殊兵裝（kind 'sw'），出擊前和其他特殊兵裝一樣在兵裝槽選；發射、彈數、冷卻走原本的兵裝欄，
 *   實際的效果由 game/SpecialWeapons.ts 處理，畫面由 render/SWView.ts 畫。
 *   單位：資料是 ft／秒；遊戲是公尺（1 ft = 0.3048 m）。S = 發射機標準飛彈的基礎傷害。
 */
export interface SWSpec {
  id: string; nameZh: string; type: string; ammo: number; cooldownSec: number; durationSec: number; rangeFt: number; radiusFt: number;
  damage: string; mechanic: string; playerUse: string; evaluation: string; vfx: string; ai: string;
  params: Record<string, any>; damageProfileS: Record<string, number>; friendlyFire: boolean;
}
export const FT = 0.3048;
const LIST = (SPEC as any).weapons as SWSpec[];
export const SW_SPECS: Record<string, SWSpec> = Object.fromEntries(LIST.map((w) => [w.id, w]));
/** 第 44.73 版（使用者指定）：特殊兵裝只分五類，清單依這個順序排（同一類照資料檔的原本順序） */
export const SW_TYPES = ['攻擊', '防禦', '增強', '削弱', '其他'];
export const SW_IDS: string[] = LIST.map((w, i) => ({ id: w.id, i, k: SW_TYPES.indexOf(w.type) < 0 ? SW_TYPES.length : SW_TYPES.indexOf(w.type) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.id);
export const isSW = (id: string | null | undefined) => !!id && !!SW_SPECS[id];

// 用飛彈形式飛出去的幾款：飛行性能（以標準飛彈為底）
const MSL_LIKE: Record<string, Partial<WeaponDefinition>> = {
  FROST: { speed: 900, accel: 330, burnTime: 6, turnRate: 32, seekerFov: 55, life: 12, lockTime: 1.0, lockCone: 20 },
  PHANTOM: { speed: 860, accel: 300, burnTime: 9, turnRate: 26, seekerFov: 50, life: 16, lockTime: 1.2, lockCone: 18 },
  SPECTER: { speed: 860, accel: 360, burnTime: 6, turnRate: 34, seekerFov: 80, life: 14, lockTime: 0.8, lockCone: 80 },
  RAIN: { speed: 700, accel: 260, burnTime: 12, turnRate: 14, seekerFov: 60, life: 12, lockTime: 1.0, lockCone: 25 },
  REAPER: { speed: 520, accel: 200, burnTime: 45, turnRate: 30, seekerFov: 179, life: 45, lockTime: 1.0, lockCone: 25 },
  RIPPER: { speed: 820, accel: 300, burnTime: 12, turnRate: 26, seekerFov: 55, life: 12, lockTime: 1.0, lockCone: 20 },
  REQUIEM: { speed: 620, accel: 240, burnTime: 12, turnRate: 0, seekerFov: 0, life: 12, lockTime: 0, lockCone: 0 },
};

for (const w of LIST) {
  const m = MSL_LIKE[w.id] || {};
  const rangeM = Math.max(w.rangeFt, w.radiusFt, 3000) * FT;
  WEAPONS[w.id] = {
    id: w.id, name: w.id, label: `${w.id} ${w.nameZh}`, category: 'special', kind: 'sw' as any,
    lockRange: w.rangeFt > 0 ? w.rangeFt * FT : rangeM, lockCone: m.lockCone ?? 25, lockTime: m.lockTime ?? 1, multiLock: 1,
    speed: m.speed ?? 0, accel: m.accel ?? 0, burnTime: m.burnTime ?? 0, turnRate: m.turnRate ?? 0, seekerFov: m.seekerFov ?? 0,
    life: m.life ?? 0, damage: WEAPONS.MSL.damage, fuseRadius: 16, rails: 1, reload: w.cooldownSec, ammo: w.ammo, flareResist: 0.3,
    description: `${w.nameZh}（${w.type}）：${w.mechanic} 彈數 ${w.ammo}、冷卻 ${w.cooldownSec} 秒。${w.playerUse}`,
  } as WeaponDefinition;
}
