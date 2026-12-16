/**
 * 46.xx（導演：F-14、F-22、F-35 換成自帶可動部位的模型；每個翼面、舵面、後燃器噴嘴、減速板、襟翼都照模型裡設定好的動作去動）。
 *
 * 模型的可動零件、轉軸、行程由 tools/rig_from_glb.mjs 從模型自帶的動畫量出來，存在 models.json 的 rig：
 *   parts：name、role、side（-1 左、1 右、0 中間）、axis（零件自己座標中的轉軸）、min／max（模型動畫裡的行程，度）、poses（特定動畫的定格角度）
 *   角度的正方向（標準方向）：stab／flap／ail 後緣往下、lef／slat 前緣往下、rud 後緣往右、nozzle 噴口往上、
 *     spoiler／brake／bay 打開、petal 收縮、fold 折起
 *   morphs：F-14 的噴口（形變，weight 1 = 收縮）
 *   lockout：F-14 後緣襟翼（內→外 1～3）在主翼後掠時的鎖定規則（見 flapEnvelope）
 * 這裡只決定「遊戲的哪個輸入驅動哪個零件、動多少」，角度一律夾在模型的行程內。
 * 只改看得到的模型：飛行模型、操控、手感、命中判定都不受影響（輸入都是 AircraftState 既有的欄位，只讀不寫）。
 */
import { clamp } from '../core/math';

export type RigRole = 'stab' | 'flap' | 'ail' | 'lef' | 'slat' | 'rud' | 'spoiler' | 'brake' | 'nozzle' | 'petal' | 'bay' | 'fold';
export interface RigPart { name: string; role: RigRole; side: number; axis: number[]; min: number; max: number; idx?: number; pos?: 'upper' | 'lower'; poses?: { brake?: number } }
export interface RigMorph { name: string; role: 'nozzleMorph'; side: number; one: 'closed' | 'open' }
export interface RigLock { idx: number; free: number; lock: number }
export interface RigMeta { parts: RigPart[]; morphs: RigMorph[]; lockout?: RigLock[] }

/** 每幀的輸入（全部取自 AircraftState，不另外算物理） */
export interface RigInput {
  pitch: number; roll: number; yaw: number;      // 操縱輸入（-1～1，已平滑）：拉桿、右滾、右偏為正
  tvc: number;          // 推力向量用的俯仰（再平滑一次，同舊的 F-22 噴嘴）
  throttle: number; ab: number;      // 油門 0～1、後燃器 0～1（漸進）
  brake: number;        // 減速板 0～1（已平滑）
  alphaDeg: number;     // 攻角（度，機鼻在速度向量上方為正）
  sweepDeg: number;     // F-14 主翼後掠角（度，0 = 全展開）
  bay: number;          // F-35 彈艙門 0～1
  speed: number;        // 空速（公尺／秒）：F-14 低速時放下後緣襟翼
  approach?: number;    // 著艦進場 0～1（F-14 直接升力控制：內側兩片擾流板預開 15°）。遊戲目前沒有降落，恆為 0
  ground?: number;      // 觸地且油門慢車 0～1（F-14 八片擾流板全開）。遊戲目前沒有降落，恆為 0
}

/**
 * 每個機種的驅動設定（度）。凡是模型有對應動畫的，直接用動畫的行程；模型沒有示範的組合【提案】另外註明。
 *   F-14：Display_Tail_Horizontal（-10～33）、Display_Tail_Opposite_Motion（差動 ±7）、Display_Tail_Fin_Panel（±30）、
 *         Display_Wing_Top_Panel（擾流板 0～55，F-14 用擾流板滾轉）、Display_Slat_Small_Motion（7）／Display_Flap_Small_Motion（10）＝ 機動襟翼、
 *         Display_Rear_*_Panel（減速板 0～60）、Display_Exhaust_Rim（噴口）
 *   F-22：Check_* 各舵面的行程；噴嘴上下片 ±20（推力向量）
 *   F-35：*_Full_Range 的行程；Speedbrake（襟副翼下 30、方向舵外張 30）；Nozzle_Constrict（0～7）；Bay_Doors_Open（95／100）
 */
export const RIG_DRIVE: Record<string, {
  stabDiff: number;      // 滾轉時水平尾翼差動
  flapRoll: number;      // 襟副翼參與滾轉（F-14 沒有）
  maneuverFlap: number; maneuverSlat: number;      // 機動襟翼、前緣（攻角越大放越多）
  brakeFlap?: number; brakeAil?: number; brakeRud?: number;      // 沒有減速板動畫的機種：用舵面當減速板【提案】
  nozzleAb?: number;     // 後燃器時噴嘴上下片張開【提案】
}> = {
  f14: { stabDiff: 7, flapRoll: 0, maneuverFlap: 10, maneuverSlat: 7 },
  f22: { stabDiff: 8, flapRoll: 20, maneuverFlap: 0, maneuverSlat: 1, brakeFlap: 35, brakeAil: -25, brakeRud: 25, nozzleAb: 4 },
  f35: { stabDiff: 8, flapRoll: 25, maneuverFlap: 0, maneuverSlat: 1 },
};
/** 機動前緣、襟翼開始放下與放到最大的攻角（度）【提案】 */
const ALPHA0 = 4, ALPHA1 = 14;
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * F-14 襟翼鎖定（導演：主翼後掠時，三片襟翼由內到外依主翼角度鎖定，避免後掠時襟翼轉了角度插進機身）。
 *   規則由模型的 Display_Wing_Sweep_Flap_Lockout 量出（tools/rig_from_glb.mjs 的 lockout）：
 *   後掠 ≤ free 完全可動、≥ lock 鎖在 0°（收平）、中間平滑遞減。回傳可動的比例 0～1（乘在該片襟翼的角度上）。
 */
export function flapEnvelope(lockout: RigLock[] | undefined, idx: number | undefined, sweepDeg: number): number {
  const l = lockout && idx !== undefined ? lockout.find((x) => x.idx === idx) : undefined;
  if (!l) return 1;
  if (sweepDeg <= l.free) return 1;
  if (sweepDeg >= l.lock) return 0;
  return 1 - smooth(l.free, l.lock, sweepDeg);
}

/**
 * F-14 起降襟翼量 0～1（低速約 190 kt 以下，或著艦進場）【提案：觸發條件】。
 * 47.02（導演：F-14 主翼後緣襟翼在滾轉、俯仰時好像反著動）：真機襟翼不參與滾轉與俯仰（俯仰靠水平尾翼、滾轉靠尾翼差動＋擾流板），
 *   只照襟翼排程放下（永遠後緣往下、左右對稱）。原本機動襟翼也吃拉桿（smooth(0.1, 0.8, pitch)），拉桿時尾翼後緣往上、襟翼後緣同時往下，
 *   看起來像襟翼反著動 → 拿掉拉桿，機動襟翼／縫翼只照攻角排程（rigAngle 的 man，攻角 4°～14°）。
 *   幾何量測（模型頂點）確認：襟翼正角度 = 後緣往下、縫翼正角度 = 前緣往下，方向本來就對。
 */
const f14Low = (i: RigInput) => Math.max(1 - smooth(70, 100, i.speed), clamp(i.approach ?? 0, 0, 1));

/** 噴口收縮量 0～1（F-14 噴口形變、F-35 噴嘴片）：慢車張開、軍用推力收縮、後燃器再張開【提案】 */
export function nozzleClose(i: RigInput) { return smooth(0.25, 0.85, i.throttle) * (1 - clamp(i.ab, 0, 1)); }

/** 零件的角度（度，標準方向），已夾在模型的行程內 */
export function rigAngle(key: string, p: RigPart, i: RigInput, lockout?: RigLock[]): number {
  const d = RIG_DRIVE[key] || RIG_DRIVE.f22, sd = p.side;
  const man = smooth(ALPHA0, ALPHA1, i.alphaDeg);
  let a = 0;
  switch (p.role) {
    case 'stab': {
      // 拉桿：後緣往上（模型的最大上偏）；推桿：往下（最大下偏）；滾轉：差動（右滾 → 右側後緣往上）
      const up = Math.max(0, -p.min), dn = Math.max(0, p.max);
      a = (i.pitch > 0 ? -i.pitch * up : -i.pitch * dn) - sd * i.roll * d.stabDiff;
      break;
    }
    case 'ail': a = -sd * i.roll * Math.min(-p.min, p.max) + (d.brakeAil ?? 0) * i.brake; break;
    case 'flap':
      if (key === 'f14') {
        // 47.01（導演 12-16 給的 F-14 真機規格）：後緣單縫襟翼 外側主段＋內側輔助段（idx 1，只在主翼完全展開時用，由模型的後掠鎖定規則處理）
        //   起降：下偏 35°（模型全行程）＋前緣縫翼 17°；格鬥機動：下偏 10°＋縫翼 7°（模型 Display_Flap_Small_Motion／Display_Slat_Small_Motion）
        a = Math.max(man * d.maneuverFlap, f14Low(i) * p.max) * flapEnvelope(lockout, p.idx, i.sweepDeg);
      }
      else a = -sd * i.roll * d.flapRoll + man * d.maneuverFlap + (p.poses?.brake ?? d.brakeFlap ?? 0) * i.brake;
      break;
    case 'lef': a = man * p.max * d.maneuverSlat; break;
    case 'slat': a = key === 'f14' ? Math.max(man * d.maneuverSlat, f14Low(i) * p.max) : man * d.maneuverSlat; break;
    case 'rud': a = i.yaw * Math.min(-p.min, p.max) + (p.poses?.brake ?? (d.brakeRud ? sd * d.brakeRud : 0)) * i.brake; break;
    case 'spoiler': {
      // 47.01（導演 12-16 F-14 真機規格）：主翼沒有副翼，擾流板（每側 4 片，idx 1 最內側）負責
      //   滾轉：真機後掠 < 62°（模型後掠行程 42°）時，轉彎內側的擾流板上掀；更大後掠時鎖定，只靠水平尾翼差動
      //   直接升力控制：著艦進場時內側兩片（idx 1、2）預開約 15°；觸地煞車：觸地且油門慢車時八片全部最大角度
      const roll = Math.max(0, sd * i.roll) * p.max * (1 - smooth(38, 42, i.sweepDeg));
      const dlc = (p.idx ?? 9) <= 2 ? clamp(i.approach ?? 0, 0, 1) * 15 : 0;
      a = Math.max(roll, dlc, clamp(i.ground ?? 0, 0, 1) * p.max);
      break;
    }
    case 'brake': a = i.brake * p.max; break;
    case 'nozzle': {
      // 推力向量：拉桿 → 噴口往上（同舊版：拉一半就有約 15°）；後燃器時上下片張開
      const v = clamp(i.tvc * 1.5, -1, 1) * Math.min(-p.min, p.max);
      a = v + (p.pos === 'upper' ? 1 : -1) * (d.nozzleAb ?? 0) * clamp(i.ab, 0, 1);
      break;
    }
    case 'petal': a = nozzleClose(i) * p.max; break;
    case 'bay': a = i.bay * p.max; break;
    case 'fold': a = 0; break;      // 主翼折疊：遊戲裡沒有停機的狀態，不動
  }
  return clamp(a, p.min, p.max);
}

/** F-35 彈艙門：發射後 0.25 秒內打開、停 1 秒、0.5 秒關上【提案】 */
export function bayOpen(sinceLaunch: number) {
  if (!(sinceLaunch >= 0)) return 0;
  if (sinceLaunch < 0.25) return smooth(0, 0.25, sinceLaunch);
  if (sinceLaunch < 1.25) return 1;
  return 1 - smooth(1.25, 1.75, sinceLaunch);
}
