/** 第 42.7 版：第二關 Stingray 的共用狀態（避免 WeaponSystem ↔ Stingray 互相 import）。本體中心的高度：所有部件都在機背與尾部，在它下方選不到、鎖不到任何部位 */
export const S2STATE = { hullY: -1e9 };
export function belowStingray(y: number) { return y < S2STATE.hullY; }

/**
 * 第 43.19 版（使用者：pilot AI 要照劇本有目標地執行，不要漫無目的亂飛）：關卡導演告訴自動飛行「劇本現在要你去哪裡、做什麼」。
 *   go = 飛到 pos（到了就在 radius 內盤旋待命）；shadow = 跟著 vel 移動的位置保持隊形（同速）；analyze = 貼近並把機頭對著 look；
 *   probe = 到 pos 之後朝 look 發射一枚飛彈（試射）。只在沒有可以打的目標時才照這個飛
 */
export interface PilotGoal {
  mode: 'go' | 'shadow' | 'analyze' | 'probe';
  pos: { x: number; y: number; z: number };
  vel?: { x: number; y: number; z: number };
  look?: { x: number; y: number; z: number };
  radius?: number;
  note: string;
}
