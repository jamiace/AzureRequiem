/**
 * 兵裝資料表（資料驅動）。所有數值為「原型設計預設值」，不代表任何真實武器或原作數值。
 */
export interface WeaponDefinition {
  id: string;
  name: string;            // HUD 顯示
  label: string;           // 選單顯示
  category: 'standard' | 'special';
  lockRange: number;       // m
  lockCone: number;        // 半角，度
  lockTime: number;        // 秒
  multiLock: number;       // 同時鎖定數
  lockTimeNext?: number;   // 多目標兵裝：第一個目標鎖定之後，其餘每個目標的鎖定時間（秒）
  airOnly?: boolean;       // 只能鎖定空中目標（地面、海上目標無法鎖定）
  /** 近炸破片（SAAM）：沒有直接命中時，在離目標最近、且在這個半徑內的那一刻自爆（公尺） */
  proxRadius?: number;
  /** 近炸的傷害比例：最近（剛好擦過）→ 最遠（proxRadius）*/
  proxDmg?: [number, number];
  /** 廣域爆炸（MPBM）：引爆時，這個半徑內所有敵對目標都受傷（公尺） */
  burstRadius?: number;
  /** 廣域爆炸的傷害：爆心 → 邊緣（HP） */
  burstDmg?: [number, number];
  /** 最大飛行距離（公尺）：飛到這個距離就自爆（不管還在不在推進） */
  maxRange?: number;
  /** 核彈（NUKE）：引爆時觸發核爆演出；衝擊波往外擴張，掃過目標的那一刻才造成傷害 */
  nuke?: boolean;
  /** 'rail' = 電磁砲：不導引的高速彈，連發 burst 發 */
  kind?: 'missile' | 'rail' | 'laser' | 'sw';      // 'sw' = 第 44.19 版的 26 款原創特殊兵裝（見 specialWeapons.ts）      // 'laser' = 戰術雷射：按一下照射 burnTime 秒、一次用一發，reload = 照射後的冷卻（秒），damage = 每秒傷害
  burst?: number;
  burstGap?: number;
  speed: number;           // 最高飛行速度 m/s
  accel: number;           // 推進加速度 m/s²
  burnTime: number;        // 推進時間 s
  turnRate: number;        // 最大轉向率 度/s
  seekerFov: number;       // 尋標器半角，度；超出即失鎖
  life: number;            // 最長飛行時間 s
  damage: number;          // 傷害（HP）
  fuseRadius: number;      // 近炸引信 m
  rails: number;           // 掛架數（可連續發射數）
  reload: number;          // 每掛架重新裝填 s
  ammo: number;            // 預設攜帶量（標準飛彈由機體資料覆寫）
  flareResist: number;     // 0~1，抗熱焰彈能力
  description: string;
}

export const WEAPONS: Record<string, WeaponDefinition> = {
  MSL: {
    id: 'MSL', name: 'MSL', label: 'MSL 標準飛彈', category: 'standard',
    lockRange: 3657.6,      // 12,000 ft
    lockCone: 20, lockTime: 1.0, multiLock: 1,
    speed: 880, accel: 320, burnTime: 4.5, turnRate: 30, seekerFov: 55,
    life: 9, damage: 46, fuseRadius: 16, rails: 2, reload: 3.2, ammo: 144, flareResist: 0.25,
    description: '均衡的標準空對空飛彈，兩發連射。',
  },
  MSL_HS: {
    id: 'MSL_HS', name: 'MSL-HS', label: 'MSL-HS 高速型標準飛彈', category: 'standard',
    lockRange: 4572, lockCone: 16, lockTime: 1.2, multiLock: 1,
    speed: 1080, accel: 380, burnTime: 5, turnRate: 21, seekerFov: 45,
    life: 9, damage: 50, fuseRadius: 16, rails: 2, reload: 3.8, ammo: 108, flareResist: 0.3,
    description: '射程與速度較高、轉向較差，適合對頭與追擊直線逃離的目標。',
  },
  QAAM: {
    id: 'QAAM', name: 'QAAM', label: 'QAAM 高機動飛彈', category: 'special',
    lockRange: 2987.04, lockCone: 48, lockTime: 0.8, multiLock: 1, airOnly: true,
    speed: 780, accel: 440, burnTime: 7, turnRate: 75, seekerFov: 95,
    life: 11, damage: 52, fuseRadius: 18, rails: 2, reload: 5.5, ammo: 30, flareResist: 0.45,
    description: '大離軸角鎖定、極高轉向率，近距離纏鬥用。射程短、裝填慢。只能鎖定空中目標。',
  },
  '4AAM': {
    id: '4AAM', name: '4AAM', label: '4AAM 四目標飛彈', category: 'special',
    lockRange: 4572, lockCone: 24, lockTime: 1.2, lockTimeNext: 0.5, multiLock: 4, airOnly: true,      // 15,000 ft
    speed: 900, accel: 320, burnTime: 6, turnRate: 13, seekerFov: 32,
    life: 10, damage: 26, fuseRadius: 13, rails: 4, reload: 8, ammo: 48, flareResist: 0.1,
    description: '最多鎖定四個目標並齊射，逐一鎖定（第一個 1.2 秒，之後每個 0.5 秒）。只能鎖定空中目標。單發威力低、轉向差、容易被熱焰彈誘開；對正面接近或急轉的目標命中率低。',
  },
  HVAA: {
    id: 'HVAA', name: 'HVAA', label: 'HVAA 高速長程飛彈', category: 'special',
    lockRange: 6705.6, lockCone: 14, lockTime: 1.8, multiLock: 1, airOnly: true,      // 22,000 ft
    speed: 1350, accel: 460, burnTime: 7, turnRate: 10, seekerFov: 35,
    life: 12, damage: 72, fuseRadius: 18, rails: 2, reload: 8, ammo: 36, flareResist: 0.45,      // 第 44.73 版（使用者指定）：彈藥數 36
    description: '極高速、長射程、高威力，但轉向遲鈍；對高機動目標容易落空。只能鎖定空中目標。',
  },
  SAAM: {
    id: 'SAAM', name: 'SAAM', label: 'SAAM 近炸破片飛彈', category: 'special', airOnly: true,
    lockRange: 3048, lockCone: 20, lockTime: 1.0, multiLock: 1,      // 10,000 ft
    speed: 880, accel: 320, burnTime: 4.5, turnRate: 30, seekerFov: 55,      // 追蹤與速度和標準飛彈相同
    life: 9, damage: 46, fuseRadius: 30.48, rails: 2, reload: 6, ammo: 36, flareResist: 0.3,
    proxRadius: 30.5, proxDmg: [0.5, 0.1],      // 沒打中時，在 100 ft 內離目標最近的那一刻自爆：傷害 50%（擦過）→ 10%（100 ft）
    description: '直接命中和標準飛彈一樣；沒打中時，會在離目標最近的那一刻自爆（100 ft 內），破片造成 10～50% 的傷害（越近越痛）。只能鎖定空中目標。',
  },
  EML: {
    id: 'EML', name: 'EML', label: 'EML 電磁砲', category: 'special', kind: 'rail', burst: 3, burstGap: 0.11,
    lockRange: 5200, lockCone: 7, lockTime: 0.5, multiLock: 1,       // 「鎖定」只用來算前置量：選定的目標在機鼻 7° 內、5.2 km 內時，自動瞄準前置點
    speed: 3200, accel: 0, burnTime: 0, turnRate: 0, seekerFov: 0,
    life: 2.1, damage: 20, fuseRadius: 9.144, rails: 1, reload: 5.5, ammo: 30, flareResist: 1,
    description: '電磁加速的高速彈，一次三連發。不導引、熱焰彈騙不走；彈速約 3,200 m/s，射程約 6.7 km，每發傷害約標準飛彈的一半（第 43.28 版 -50%）。準不準看飛行員：選定的目標在機鼻附近時會自動算前置量。',
  },
};

// 第 41.68 版：MPBM（Multi-Purpose Burst Missile，參考 ACE COMBAT ZERO 的 ADFX-01 Morgan）：
//   鎖定一個目標（空中、地面、海上都可以），飛到目標附近引爆成一顆大火球，半徑 300 ft 內的敵對目標全部受傷：爆心 80、邊緣 30，依距離遞減。
//   追蹤力普通、飛得不快；沒打中也會在離目標最近的那一刻引爆。撞地、被熱焰彈誘開、飛到盡頭同樣會引爆。不傷自己與友軍。
WEAPONS.MPBM = {
  id: 'MPBM', name: 'MPBM', label: 'MPBM 多用途炸裂飛彈', category: 'special',
  lockRange: 9144, lockCone: 18, lockTime: 1.6, multiLock: 1,      // 30,000 ft
  speed: 820, accel: 280, burnTime: 10, turnRate: 17, seekerFov: 50,
  life: 15, damage: 80, fuseRadius: 24, rails: 2, reload: 12, ammo: 16, flareResist: 0.55,
  burstRadius: 182.88, burstDmg: [80, 30],      // 第 41.77 版：600 ft（原本 300 ft 的 2 倍）
  description: '多用途炸裂飛彈（參考 ADFX-01 Morgan）：鎖定距離 30,000 ft，空中、地面、海上目標都能鎖定。在目標附近引爆成一顆大火球，半徑 600 ft 內的敵人全部受傷（爆心 80 → 邊緣 30）。追蹤力普通；沒直接打中也會在最接近目標時引爆。共 16 發，裝填 12 秒。',
};

// 第 41.73 版：NUKE（戰術核彈）：鎖定與飛行性能和 MPBM 相同；最大飛行距離 100,000 ft（41.74 版更正：100,000 ft 是射程，不是鎖定距離）。
//   引爆時觸發核爆演出（白光、火球、蕈狀雲、衝擊波、推開雲層、地面焦痕、電磁干擾）。
//   傷害半徑 15,000 ft（4,572 m）：衝擊波以約 2.4 km/s 往外擴張，掃過目標的那一刻才受傷；越遠（衝擊波越晚到）傷害越低：爆心 1,000 → 邊緣 100。
//   2 發、冷卻 30 秒。不傷自己與友軍。
WEAPONS.NUKE = {
  id: 'NUKE', name: 'NUKE', label: 'NUKE 戰術核彈', category: 'special', nuke: true,
  lockRange: 9144, lockCone: 18, lockTime: 1.6, multiLock: 1,      // 第 41.74 版：鎖定與 MPBM 相同（30,000 ft）
  speed: 820, accel: 280, burnTime: 60, turnRate: 17, seekerFov: 50,
  life: 60, damage: 1000, fuseRadius: 24, rails: 1, reload: 30, ammo: 2, flareResist: 0.55,      // 47.03（導演：「核彈改成60秒」）：拿掉 100,000 ft 射程，飛滿 60 秒才引爆（約 49 km）
  burstRadius: 4572, burstDmg: [1000, 100],      // 15,000 ft
  description: '戰術核彈：鎖定和 MPBM 相同（30,000 ft），沒命中時飛滿 60 秒引爆；空中、地面、海上目標都能鎖定。引爆後衝擊波往外擴張，15,000 ft 內的敵人在衝擊波掃過時受傷：爆心 1,000，越遠越晚、越弱（邊緣 100）。引爆時會有完整的核爆演出（白光、蕈狀雲、推開雲層、電磁干擾）。共 2 發，冷卻 30 秒。',
};

// 第 41.24 版：TLS（Tactical Laser System）依 Ace Combat 7 的 ADF-01 FALKEN 重做：
//   按一下發射鍵就自動照射約 6 秒（burnTime），一次用掉一發，共 12 發；照射結束後冷卻 reload 秒才能再發。
//   光速命中、熱焰彈無效；照射時間越長傷害越高（damage = 每秒傷害）；光束跟著機鼻走。
WEAPONS.TLS = {
  id: 'TLS', name: 'TLS', label: 'TLS 戰術雷射', category: 'special', kind: 'laser',
  lockRange: 6900, lockCone: 3, lockTime: 0.4, multiLock: 1,
  speed: 299792458, accel: 0, burnTime: 6.0, turnRate: 0, seekerFov: 0,
  life: 0, damage: 120, fuseRadius: 4, rails: 1, reload: 5.0, ammo: 12, flareResist: 1,
  description: '戰術雷射（參考 ADF-01 FALKEN）：按一下發射鍵就自動照射約 6 秒，光速命中、熱焰彈無效，射程約 6.9 km；照射期間光束跟著機鼻走，持續照在目標上才有傷害（每秒約 2.6 發標準飛彈）。共 12 發，每發照射完要冷卻 5 秒。照到地面會燒出焦痕，照到海面會冒出蒸氣。',
};

export const GUN = {
  name: 'GUN',
  rof: 25,            // 發/秒
  bulletSpeed: 1100,  // m/s（相對於機體）
  life: 1.7,          // s → 有效射程約 1.8 km
  range: 1828.8,
  damage: 3.4,
  spread: 0.0035,     // 弧度
  // ---- 玩家專屬（AI 不適用）----
  playerDamageMul: 1.5,   // 玩家機砲傷害倍率
  playerHitMul: 1.7,      // 玩家機砲命中判定半徑倍率
  assistDeg: 4.5,         // 瞄準輔助：準星與目標的夾角小於這個角度時，砲彈會直接射向正確的前置點
  reticleRange: 1.4,    // 準星在「有效射程 × 這個倍率」內才出現（第 41.18 版）
  track: 1,               // 機砲準星自動追瞄（第 41.3 版）：目標進入射程後，準星移到前置點、砲彈朝準星射出；
                          // 數值 = 準星可以移動的範圍佔中央框的比例（1 = 整個中央框，0 = 關閉，改回只在機鼻附近 assistDeg 內輔助）
};

export const FLARE = {
  cooldown: 5,
  life: 3.2,
  baseDecoyChance: 0.78,
  tooLateDistance: 220,   // 飛彈已太近，成功率大降
};

export const weaponLabel = (id: string | null) => (id && WEAPONS[id] ? WEAPONS[id].label : '— 不掛載');

/** 飛彈命中部位的傷害倍率。「完全命中」= 打中機艙（100%） */
export const HIT_ZONES: Record<string, number> = { cockpit: 1, fuselage: 0.7, wing: 0.35, tail: 0.5 };
export const HIT_ZONE_LABEL: Record<string, string> = { cockpit: 'COCKPIT', fuselage: 'FUSELAGE', wing: 'WING', tail: 'TAIL', prox: 'PROXIMITY', burst: 'BURST' };
