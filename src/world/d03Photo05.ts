import { PHOTO05_RUNS } from './d03PhotoMeta';

/** 46.57：0.5 m 格的查表（列 → 該列各段 [起欄, 迄欄]），第一次用到時由 PHOTO05_RUNS 建（原本在 Buildings.ts；46.89 運動場也要用，搬出來共用） */
let P05: Map<number, number[]> | null = null;
/** (x, z) 是否在實際是 0.5 m 航照的 100 m 格裡 */
export function in05(x: number, z: number): boolean {
  if (!P05) { P05 = new Map(); for (let k = 0; k < PHOTO05_RUNS.length; k += 3) { const a = P05.get(PHOTO05_RUNS[k]); if (a) a.push(PHOTO05_RUNS[k + 1], PHOTO05_RUNS[k + 2]); else P05.set(PHOTO05_RUNS[k], [PHOTO05_RUNS[k + 1], PHOTO05_RUNS[k + 2]]); } }
  const a = P05.get(Math.floor((z + 194400) / 100)); if (!a) return false;
  const c = Math.floor((x + 194400) / 100);
  for (let k = 0; k < a.length; k += 2) if (c >= a[k] && c <= a[k + 1]) return true;
  return false;
}
