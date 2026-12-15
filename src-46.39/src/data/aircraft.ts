import MODEL_META from '../../assets/models/models.json';
import { kmh } from '../core/math';
const kt = (v: number) => v / 1.94384;      // 節 → m/s
import { SW_IDS } from './specialWeapons';

export type Faction = 'ally' | 'enemy';
type Vec3 = [number, number, number];

/**
 * 機體資料定義。速度、加速、後燃器依各機種的真實公開資料（第 45.63 版）；
 * 操縱、耐久、兵裝等其餘數值仍是遊戲用調校值，不是任何遊戲原作的內部參數。
 * 座標系：機鼻 -Z、右翼 +X、上方 +Y，單位公尺（未乘 scale）。
 */
export interface AircraftDefinition {
  id: string;
  flyByWire?: boolean;
  stealth?: boolean;      // 第 41.45 版：匿蹤機（會不定時從雷達上消失，追它的飛彈追蹤力下降）
  displayName: string;
  shortName: string;
  factionAvailability: Faction[];
  modelAsset: string;                       // 對應 render/models.ts 的建模函式
  scale: number;
  collisionShape: { type: 'sphere'; radius: number };
  role: string;
  // ---- 速度（m/s，真空速 TAS）----
  // 第 45.63 版（導演指定）：速度、加速、後燃器改用各機種的真實公開性能（見 docs/機種真實性能_45.63.md）。
  // 極速隨高度變化：海平面 maxSpeedSL → 36,000 ft（對流層頂）maxSpeed，中間依高度線性內插；
  // 軍用推力（不開後燃器）的極速同樣分海平面／高空兩個值（milSpeed 大於音速 = 超音速巡航）。
  maxSpeed: number;                         // 高空極速（後燃器，約 36,000 ft）
  maxSpeedSL?: number;                      // 海平面極速（後燃器）；沒有時 = maxSpeed（舊模型：不分高度）
  milSpeed?: number;                        // 高空軍用推力極速（超音速巡航能力）
  milSpeedSL?: number;                      // 海平面軍用推力極速
  cruiseSpeed: number;                      // 巡航速度（放開油門時維持）
  minControllableSpeed: number;
  acceleration: number;                     // 軍用推力加速度 m/s²（海平面靜推力 ÷ 作戰重量，約半油、帶空對空飛彈）
  afterburnerThrust: number;                // 後燃器加速度 m/s²（同上；高空推力隨空氣密度下降，速度越快進氣衝壓越多）
  // ---- 操縱（度/秒）----
  pitchRate: number;
  rollRate: number;
  yawRate: number;
  maxG: number;                             // 巡航速度全拉桿時顯示的 G 值（顯示與特效用）
  highGMultiplier: number;                  // High-G 時航跡轉向率的倍率（AC7 玩家實測：1.31～1.45）
  hgLag: number;                            // High-G 進入延遲（秒；AC7 玩家實測 0.13～0.37）
  speedDownerR: number;                     // 俯衝加速：重力倍率每秒增加多少（AC7／AC8：標準 0.4、快速 0.45）
  /** 操縱反應（1/秒）：[拉桿時角速度建立的快慢, 放桿或反向時角速度消退的快慢]；依 AC8 資料檔的 AddRotR／DecRotR 換算 */
  response: { pitch: [number, number]; roll: [number, number]; yaw: [number, number] };
  energyBleed: number;                      // 轉彎耗能倍率
  drag: number;                             // 空氣煞車／怠速減速倍率
  lowSpeedHandling: number;                 // 0~1，低速操控保留程度
  maxHP: number;
  /** 失速行為。intensity = 失速時機鼻被往下拉的強度（3 平順～10 幾乎立刻指向地面），數值取自 AC7（玩家整理） */
  stallBehavior: { noseDropRate: number; controlRetention: number; recoveryFactor: number; intensity: number };
  supportsPSM: boolean;
  /** 失速後機動：type = cobra（仰起後自動回正）或 kulbit（整圈翻轉，放開即停在當下的角度）；依 AC8 資料檔的 DriftPostStallManeuverability */
  psm: { type: 'cobra' | 'kulbit'; maxEntrySpeed: number; pitchRate: number; maxDuration: number; drag: number } | null;
  sensor: { lockTimeMul: number; lockRangeMul: number };
  cameraOffsets: { chase: Vec3; nose: Vec3 };
  // ---- 兵裝 ----
  gunAmmo: number;
  standardMissiles: { allowed: string[]; count: number };
  specialWeaponSlots: { slots: number; allowed: string[] };
  flareCount: number;
  // ---- 外觀 ----
  engineCount: number;
  visualEffectsAnchors: { engines: Vec3[]; wingtips: Vec3[]; gun: Vec3; pylons: Vec3[] };
  wingAnimationType: 'none' | 'variableSweep';
  notes: string;
  /** 實用升限（ft）：推力隨高度下降，到這裡只夠維持約 330 kt 平飛、爬升率趨近零；再往上會掉速而自然失速。依性能在 30,000～33,000 ft 之間，由下方的程式算出 */
  ceilingFt: number;
  /** 外部 3D 模型（assets/models/<gltf>.glb）；沒有或載入失敗時使用程式建構的模型 */
  gltf?: string;
}

const def = (d: Omit<AircraftDefinition, 'ceilingFt'>): AircraftDefinition => ({ ...d, ceilingFt: 33000 });      // ceilingFt 由檔案後面的程式依性能算出

export const AIRCRAFT: Record<string, AircraftDefinition> = {
  'F/A-18': def({
    id: 'F/A-18', flyByWire: true, displayName: 'F/A-18 Super Hornet', shortName: 'F/A-18',
    factionAvailability: ['ally'], modelAsset: 'fa18e', gltf: 'fa18', scale: 1, collisionShape: { type: 'sphere', radius: 9 },
    role: '全方位均衡，低中速操控友善',
    maxSpeed: kt(1030), maxSpeedSL: kt(700), milSpeed: kt(545), milSpeedSL: kt(600), cruiseSpeed: kt(482), minControllableSpeed: kt(127),
    acceleration: 6.1, afterburnerThrust: 10.3,
    pitchRate: 44.4, rollRate: 144, yawRate: 7.8, maxG: 9, highGMultiplier: 1.33, hgLag: 0.34, speedDownerR: 0.45, energyBleed: 1.0, drag: 1.0,
    lowSpeedHandling: 0.85, maxHP: 100,
    response: { pitch: [6.5, 7.2], roll: [6.5, 7.2], yaw: [8, 7.2] },
    stallBehavior: { noseDropRate: 0.9, controlRetention: 0.4, recoveryFactor: 1.12, intensity: 5 },
    supportsPSM: false, psm: null,
    sensor: { lockTimeMul: 1, lockRangeMul: 1 },
    cameraOffsets: { chase: [0, 5.2, 30], nose: [0, 1.5, -6.2] },
    gunAmmo: 1600, standardMissiles: { allowed: ['MSL'], count: 144 },
    specialWeaponSlots: { slots: 2, allowed: ['QAAM', '4AAM', 'SAAM', 'EML', 'TLS', 'MPBM', 'NUKE'] }, flareCount: 12,
    engineCount: 2,
    visualEffectsAnchors: { engines: [[-0.62, 0, 9.0], [0.62, 0, 9.0]], wingtips: [[-6.7, 0.1, 3.2], [6.7, 0.1, 3.2]], gun: [0, 0.6, -8.4], pylons: [[-4.2, -0.5, 1.5], [4.2, -0.5, 1.5], [-2.6, -0.6, 1], [2.6, -0.6, 1]] },
    wingAnimationType: 'none',
    notes: '艦載多用途戰機。各項表現平均，低速仍保有操控。',
  }),
  'F-22': def({
    id: 'F-22', flyByWire: true, displayName: 'F-22 Raptor', shortName: 'F-22',
    factionAvailability: ['ally'], modelAsset: 'f22a', gltf: 'f22', scale: 1, collisionShape: { type: 'sphere', radius: 9.5 },
    role: '高機動、高推重比、優秀加速',
    maxSpeed: kt(1290), maxSpeedSL: kt(800), milSpeed: kt(1010), milSpeedSL: kt(650), cruiseSpeed: kt(490), minControllableSpeed: kt(143),
    acceleration: 9.2, afterburnerThrust: 12.3,
    pitchRate: 44.2, rollRate: 141, yawRate: 7.3, maxG: 10, highGMultiplier: 1.36, hgLag: 0.17, speedDownerR: 0.4, energyBleed: 0.8, drag: 0.95,
    lowSpeedHandling: 0.8, maxHP: 95,
    response: { pitch: [12, 11.2], roll: [12, 11.2], yaw: [10, 11.2] },
    stallBehavior: { noseDropRate: 0.8, controlRetention: 0.45, recoveryFactor: 1.1, intensity: 8 },
    supportsPSM: true, psm: { type: 'kulbit', maxEntrySpeed: kmh(520), pitchRate: 150, maxDuration: 3.0, drag: 38 },
    sensor: { lockTimeMul: 0.9, lockRangeMul: 1.1 },
    cameraOffsets: { chase: [0, 5.4, 31], nose: [0, 1.5, -6.6] },
    gunAmmo: 1400, standardMissiles: { allowed: ['MSL', 'MSL_HS'], count: 132 },
    specialWeaponSlots: { slots: 2, allowed: ['QAAM', '4AAM', 'HVAA', 'SAAM', 'EML', 'TLS', 'MPBM', 'NUKE'] }, flareCount: 12,
    engineCount: 2,
    visualEffectsAnchors: { engines: [[-0.82, 0.12, 9.6], [0.82, 0.12, 9.6]], wingtips: [[-6.7, 0.15, 5.2], [6.7, 0.15, 5.2]], gun: [1.4, 0.9, -3.5], pylons: [[-1.9, -0.5, 0], [1.9, -0.5, 0], [-1.0, -0.6, 0], [1.0, -0.6, 0]] },
    wingAnimationType: 'none',
    notes: '推力強、轉向快且耗能少，但機體較脆。',
  }),
  'F-35': def({
    id: 'F-35', flyByWire: true, displayName: 'F-35 Lightning II', shortName: 'F-35',
    factionAvailability: ['ally'], modelAsset: 'f35c', gltf: 'f35', scale: 1, collisionShape: { type: 'sphere', radius: 8.5 },
    role: '穩定、感測與戰場態勢突出',
    maxSpeed: kt(1043), maxSpeedSL: kt(700), milSpeed: kt(565), milSpeedSL: kt(610), cruiseSpeed: kt(470), minControllableSpeed: kt(124),
    acceleration: 6.9, afterburnerThrust: 10.5,
    pitchRate: 45.5, rollRate: 138, yawRate: 7.3, maxG: 8.5, highGMultiplier: 1.35, hgLag: 0.34, speedDownerR: 0.45, energyBleed: 0.95, drag: 1.05,
    lowSpeedHandling: 0.9, maxHP: 118,
    response: { pitch: [9, 13], roll: [9, 13], yaw: [11, 13] },
    stallBehavior: { noseDropRate: 0.7, controlRetention: 0.5, recoveryFactor: 1.1, intensity: 5 },
    supportsPSM: true, psm: { type: 'cobra', maxEntrySpeed: kmh(500), pitchRate: 130, maxDuration: 2.4, drag: 42 },
    sensor: { lockTimeMul: 0.7, lockRangeMul: 1.25 },
    cameraOffsets: { chase: [0, 5.0, 27], nose: [0, 1.4, -5.4] },
    gunAmmo: 1200, standardMissiles: { allowed: ['MSL'], count: 132 },
    specialWeaponSlots: { slots: 2, allowed: ['4AAM', 'QAAM', 'SAAM', 'EML', 'TLS', 'MPBM', 'NUKE'] }, flareCount: 16,
    engineCount: 1,
    visualEffectsAnchors: { engines: [[0, 0.05, 7.7]], wingtips: [[-6.5, 0.1, 3.4], [6.5, 0.1, 3.4]], gun: [-1.0, 0.9, -2.5], pylons: [[-1.4, -0.6, 0.5], [1.4, -0.6, 0.5], [-3.4, -0.4, 1.5], [3.4, -0.4, 1.5]] },
    wingAnimationType: 'none',
    notes: '鎖定最快、鎖定距離最遠、耐打且反制多；機動偏穩重。',
  }),
  'F-14': def({
    id: 'F-14', flyByWire: false, displayName: 'F-14 Tomcat', shortName: 'F-14',
    factionAvailability: ['ally'], modelAsset: 'f14a', gltf: 'f14', scale: 1, collisionShape: { type: 'sphere', radius: 10 },
    role: '高速截擊；低速與高 G 需謹慎',
    maxSpeed: kt(1342), maxSpeedSL: kt(792), milSpeed: kt(560), milSpeedSL: kt(600), cruiseSpeed: kt(420), minControllableSpeed: kt(140),
    acceleration: 5.8, afterburnerThrust: 9.6,
    pitchRate: 40.7, rollRate: 125, yawRate: 6.6, maxG: 8, highGMultiplier: 1.36, hgLag: 0.3, speedDownerR: 0.4, energyBleed: 1.15, drag: 1.1,
    lowSpeedHandling: 0.6, maxHP: 110,
    response: { pitch: [8, 6.4], roll: [8, 6.4], yaw: [6, 6.4] },
    stallBehavior: { noseDropRate: 1.2, controlRetention: 0.28, recoveryFactor: 1.18, intensity: 5 },
    supportsPSM: false, psm: null,
    sensor: { lockTimeMul: 0.95, lockRangeMul: 1.2 },
    cameraOffsets: { chase: [0, 5.6, 33], nose: [0, 1.6, -6.8] },
    gunAmmo: 1360, standardMissiles: { allowed: ['MSL', 'MSL_HS'], count: 132 },
    specialWeaponSlots: { slots: 2, allowed: ['4AAM', 'HVAA', 'QAAM', 'SAAM', 'EML', 'TLS', 'MPBM', 'NUKE'] }, flareCount: 12,
    engineCount: 2,
    visualEffectsAnchors: { engines: [[-1.45, -0.1, 9.3], [1.45, -0.1, 9.3]], wingtips: [[-9.4, 0.3, 3.5], [9.4, 0.3, 3.5]], gun: [-1.0, 0.3, -6.5], pylons: [[-1.2, -0.9, 0], [1.2, -0.9, 0], [-2.6, -0.5, 0.5], [2.6, -0.5, 0.5]] },
    wingAnimationType: 'variableSweep',
    notes: '可變後掠翼：低速展開、高速後掠。直線極快，急轉會大量掉速且容易失速。',
  }),
  'Su-30': def({
    id: 'Su-30', flyByWire: true, displayName: 'Su-30 Flanker', shortName: 'Su-30',
    factionAvailability: ['enemy'], modelAsset: 'su30sm', gltf: 'su30', scale: 1, collisionShape: { type: 'sphere', radius: 10.5 },
    role: '均衡型：編隊接近、連續追逐',
    maxSpeed: kt(1140), maxSpeedSL: kt(729), milSpeed: kt(560), milSpeedSL: kt(600), cruiseSpeed: kt(460), minControllableSpeed: kt(132),
    acceleration: 6.4, afterburnerThrust: 10.5,
    pitchRate: 43.2, rollRate: 137, yawRate: 6.7, maxG: 9, highGMultiplier: 1.4, hgLag: 0.34, speedDownerR: 0.4, energyBleed: 1.0, drag: 1.0,
    lowSpeedHandling: 0.85, maxHP: 105,
    response: { pitch: [10, 11.6], roll: [10, 11.6], yaw: [8, 11.6] },
    stallBehavior: { noseDropRate: 0.8, controlRetention: 0.45, recoveryFactor: 1.12, intensity: 5 },
    supportsPSM: true, psm: { type: 'cobra', maxEntrySpeed: kmh(480), pitchRate: 130, maxDuration: 2.4, drag: 42 },
    sensor: { lockTimeMul: 1, lockRangeMul: 1 },
    cameraOffsets: { chase: [0, 5.8, 35], nose: [0, 1.6, -8] },
    gunAmmo: 1000, standardMissiles: { allowed: ['MSL'], count: 72 },
    specialWeaponSlots: { slots: 2, allowed: ['4AAM', 'QAAM', 'SAAM', 'EML', 'TLS', 'MPBM', 'NUKE'] }, flareCount: 10,
    engineCount: 2,
    visualEffectsAnchors: { engines: [[-1.25, -0.1, 9.6], [1.25, -0.1, 9.6]], wingtips: [[-7.3, 0.1, 4.6], [7.3, 0.1, 4.6]], gun: [1.3, 0.7, -5], pylons: [[-4.5, -0.4, 2.5], [4.5, -0.4, 2.5], [-3, -0.5, 2], [3, -0.5, 2]] },
    wingAnimationType: 'none',
    notes: '雙座、帶鴨翼的側衛系列。',
  }),
  'Su-35': def({
    id: 'Su-35', flyByWire: true, displayName: 'Su-35', shortName: 'Su-35',
    factionAvailability: ['enemy'], modelAsset: 'su35', gltf: 'su35', scale: 1, collisionShape: { type: 'sphere', radius: 10.5 },
    role: '機動型：積極纏鬥、迴旋與追尾',
    maxSpeed: kt(1290), maxSpeedSL: kt(760), milSpeed: kt(630), milSpeedSL: kt(620), cruiseSpeed: kt(470), minControllableSpeed: kt(135),
    acceleration: 7.0, afterburnerThrust: 11.1,
    pitchRate: 43.2, rollRate: 137, yawRate: 7.6, maxG: 9.5, highGMultiplier: 1.39, hgLag: 0.17, speedDownerR: 0.4, energyBleed: 0.9, drag: 1.0,
    lowSpeedHandling: 0.85, maxHP: 100,
    response: { pitch: [11, 12.4], roll: [11, 12.4], yaw: [9, 12.4] },
    stallBehavior: { noseDropRate: 0.8, controlRetention: 0.45, recoveryFactor: 1.1, intensity: 7 },
    supportsPSM: true, psm: { type: 'kulbit', maxEntrySpeed: kmh(500), pitchRate: 150, maxDuration: 3.0, drag: 40 },
    sensor: { lockTimeMul: 1, lockRangeMul: 1.05 },
    cameraOffsets: { chase: [0, 5.8, 35], nose: [0, 1.6, -8] },
    gunAmmo: 1000, standardMissiles: { allowed: ['MSL', 'MSL_HS'], count: 72 },
    specialWeaponSlots: { slots: 2, allowed: ['QAAM', '4AAM', 'HVAA', 'SAAM', 'EML', 'TLS', 'MPBM', 'NUKE'] }, flareCount: 10,
    engineCount: 2,
    visualEffectsAnchors: { engines: [[-1.25, -0.1, 9.6], [1.25, -0.1, 9.6]], wingtips: [[-7.6, 0.1, 4.6], [7.6, 0.1, 4.6]], gun: [1.3, 0.7, -5], pylons: [[-4.5, -0.4, 2.5], [4.5, -0.4, 2.5], [-3, -0.5, 2], [3, -0.5, 2]] },
    wingAnimationType: 'none',
    notes: '單座、無鴨翼的側衛系列，推力向量。',
  }),
  'Su-47': def({
    id: 'Su-47', flyByWire: true, displayName: 'Su-47 Berkut', shortName: 'Su-47',
    factionAvailability: ['enemy'], modelAsset: 'su47', gltf: 'su47', scale: 1, collisionShape: { type: 'sphere', radius: 10.5 },
    role: '特技型：急劇姿態變化',
    maxSpeed: kt(1200), maxSpeedSL: kt(760), milSpeed: kt(550), milSpeedSL: kt(600), cruiseSpeed: kt(460), minControllableSpeed: kt(130),
    acceleration: 7.2, afterburnerThrust: 11.8,
    pitchRate: 43.5, rollRate: 156, yawRate: 7.6, maxG: 9.5, highGMultiplier: 1.41, hgLag: 0.17, speedDownerR: 0.4, energyBleed: 1.1, drag: 1.05,
    lowSpeedHandling: 0.9, maxHP: 86,
    response: { pitch: [11, 10.4], roll: [11, 10.4], yaw: [8, 10.4] },
    stallBehavior: { noseDropRate: 0.7, controlRetention: 0.5, recoveryFactor: 1.1, intensity: 7 },
    supportsPSM: true, psm: { type: 'cobra', maxEntrySpeed: kmh(520), pitchRate: 140, maxDuration: 2.4, drag: 46 },
    sensor: { lockTimeMul: 1, lockRangeMul: 1 },
    cameraOffsets: { chase: [0, 5.8, 36], nose: [0, 1.6, -8.5] },
    gunAmmo: 900, standardMissiles: { allowed: ['MSL'], count: 60 },
    specialWeaponSlots: { slots: 2, allowed: ['QAAM', 'HVAA', 'SAAM', 'EML', 'TLS', 'MPBM', 'NUKE'] }, flareCount: 10,
    engineCount: 2,
    visualEffectsAnchors: { engines: [[-1.0, -0.1, 10.2], [1.0, -0.1, 10.2]], wingtips: [[-8.2, 0.1, -1.6], [8.2, 0.1, -1.6]], gun: [1.2, 0.6, -5], pylons: [[-4, -0.4, 1], [4, -0.4, 1], [-2.6, -0.5, 1.6], [2.6, -0.5, 1.6]] },
    wingAnimationType: 'none',
    notes: '前掠翼。姿態變化最劇烈、耗能大、機體脆。',
  }),
  'Su-57': def({
    id: 'Su-57', flyByWire: true, displayName: 'Su-57', shortName: 'Su-57',
    factionAvailability: ['enemy'], modelAsset: 'su57', gltf: 'su57', scale: 1, collisionShape: { type: 'sphere', radius: 10 },
    role: '高階型：速度與角度管理、攻擊後脫離',
    maxSpeed: kt(1153), maxSpeedSL: kt(729), milSpeed: kt(756), milSpeedSL: kt(640), cruiseSpeed: kt(480), minControllableSpeed: kt(140),
    acceleration: 7.3, afterburnerThrust: 11.7,
    pitchRate: 47.1, rollRate: 139, yawRate: 7.3, maxG: 10, highGMultiplier: 1.36, hgLag: 0.17, speedDownerR: 0.4, energyBleed: 0.8, drag: 0.95,
    lowSpeedHandling: 0.85, maxHP: 100,
    response: { pitch: [12, 11.2], roll: [11, 11.2], yaw: [8, 11.2] },
    stallBehavior: { noseDropRate: 0.8, controlRetention: 0.45, recoveryFactor: 1.1, intensity: 9 },
    supportsPSM: true, psm: { type: 'kulbit', maxEntrySpeed: kmh(520), pitchRate: 160, maxDuration: 3.0, drag: 38 },
    sensor: { lockTimeMul: 0.88, lockRangeMul: 1.12 },
    cameraOffsets: { chase: [0, 5.6, 34], nose: [0, 1.5, -7.5] },
    gunAmmo: 900, standardMissiles: { allowed: ['MSL', 'MSL_HS'], count: 72 },
    specialWeaponSlots: { slots: 2, allowed: ['QAAM', '4AAM', 'HVAA', 'SAAM', 'EML', 'TLS', 'MPBM', 'NUKE'] }, flareCount: 12,
    engineCount: 2,
    visualEffectsAnchors: { engines: [[-1.75, -0.05, 9.2], [1.75, -0.05, 9.2]], wingtips: [[-7.0, 0.1, 5.4], [7.0, 0.1, 5.4]], gun: [1.3, 0.8, -4], pylons: [[-1.2, -0.6, 0], [1.2, -0.6, 0], [-3.6, -0.4, 2.4], [3.6, -0.4, 2.4]] },
    wingAnimationType: 'none',
    notes: '低可偵測性外形，翼身融合、引擎間距寬。',
  }),
};

/** 任何飛機都不能超過的絕對高度（ft） */
export const HARD_CEILING_FT = 33500;
/**
 * 強制失速高度：性能越強撐得越高。性能分數 = 後燃器推力 50% + 極速 30% + 俯仰率 20%（各自在全部機型中正規化），
 * 分數最低的機型 30,000 ft，最高的 33,000 ft。
 */
{
  const all = Object.values(AIRCRAFT), norm = (k: 'afterburnerThrust' | 'maxSpeed' | 'pitchRate') => {
    const v = all.map((d) => d[k]), lo = Math.min(...v), hi = Math.max(...v);
    return (d: AircraftDefinition) => (hi > lo ? (d[k] - lo) / (hi - lo) : 0.5);
  };
  const nT = norm('afterburnerThrust'), nS = norm('maxSpeed'), nP = norm('pitchRate');
  const score = all.map((d) => 0.5 * nT(d) + 0.3 * nS(d) + 0.2 * nP(d)), lo = Math.min(...score), hi = Math.max(...score);
  all.forEach((d, i) => { d.ceilingFt = Math.round((30000 + 3000 * (hi > lo ? (score[i] - lo) / (hi - lo) : 0.5)) / 100) * 100; });
}

/** 外部模型的錨點（由 tools/process_models.py 從模型量出來）：尾焰位置、翼尖位置 */
for (const d of Object.values(AIRCRAFT)) {
  const m = d.gltf ? (MODEL_META as any)[d.gltf] : null;
  if (!m) continue;
  d.visualEffectsAnchors.engines = m.engines;
  const [x, y, z] = m.wingtip;
  d.visualEffectsAnchors.wingtips = [[-x, y, z], [x, y, z]];
}

/** 舊存檔裡的機種代號 → 新代號 */
export const AIRCRAFT_ALIAS: Record<string, string> = { 'F/A-18E': 'F/A-18', 'F/A-18F': 'F/A-18', 'F-22A': 'F-22', 'F-35C': 'F-35', 'F-14A': 'F-14', 'Su-30SM': 'Su-30' };

/** AircraftRegistry：查詢機種、依陣營列出可選機種 */
export const AircraftRegistry = {
  get(id: string): AircraftDefinition {
    const d = AIRCRAFT[id];
    if (!d) throw new Error('未知機種: ' + id);
    return d;
  },
  has: (id: string) => !!AIRCRAFT[id],
  /** 設定「我方可使用所有機體」：打開後，我方（玩家與僚機）的機種清單包含敵方機種 */
  unlockAll: false,
  listFor(f: Faction) { return Object.values(AIRCRAFT).filter((d) => d.factionAvailability.includes(f) || (f === 'ally' && this.unlockAll)); },
  all: () => Object.values(AIRCRAFT),
};

/** 相對性能圖用（0~1），依全機種正規化 */
export function relativeStats(d: AircraftDefinition) {
  const all = AircraftRegistry.all();
  const n = (f: (a: AircraftDefinition) => number) => {
    const vs = all.map(f); const lo = Math.min(...vs), hi = Math.max(...vs);
    return 0.25 + 0.75 * ((f(d) - lo) / Math.max(1e-6, hi - lo));
  };
  return [
    { key: '極速', v: n((a) => a.maxSpeed) },
    { key: '加速', v: n((a) => a.afterburnerThrust) },
    { key: '俯仰', v: n((a) => a.pitchRate * a.highGMultiplier) },
    { key: '滾轉', v: n((a) => a.rollRate) },
    { key: '低速', v: n((a) => a.lowSpeedHandling - a.minControllableSpeed / 400) },
    { key: '續能', v: n((a) => -a.energyBleed) },
    { key: '耐久', v: n((a) => a.maxHP) },
    { key: '感測', v: n((a) => a.sensor.lockRangeMul - a.sensor.lockTimeMul) },
  ];
}

// 第 44.19 版（使用者指定）：26 款原創特殊兵裝，所有機種都可以在出擊前選（AI 目前不會使用）
for (const d of Object.values(AIRCRAFT)) for (const id of SW_IDS) if (!d.specialWeaponSlots.allowed.includes(id)) d.specialWeaponSlots.allowed.push(id);
