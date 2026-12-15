import defaultRosterJson from '../../data/default-roster.json';
import { AircraftRegistry, Faction, AIRCRAFT_ALIAS } from './aircraft';
import { WEAPONS } from './weapons';
import { ENEMY_STYLES, WINGMAN_STYLES, DIFFICULTIES } from './aiProfiles';

/** PreflightLoadout：單一機位的編成 */
export interface UnitLoadout {
  slot: string;
  callsign: string;
  aircraft: string;
  std: string;
  sp1: string | null;
  sp2: string | null;
  aiStyle: string;
  difficulty?: 'auto' | 1 | 2 | 3 | 4;
  ace?: boolean;
  tgt?: boolean;      // 是否為任務目標（TGT）；預設為是
  pilot?: string;     // 飛行員名稱
  paint?: string;     // 塗裝：default／red／black，可套用任何機體
  // 僚機個別參數（留空 = 使用參數面板「AI 群組／僚機」的共通值）
  skill?: 1 | 2 | 3 | 4;   // 技術等級（預設 3）
  hpMul?: number;          // 耐久倍率
  aggression?: number;     // 攻擊積極度
  accuracy?: number;       // 命中率
  evasion?: number;        // 閃躲
}
/** 一波敵機：4～12 架 */
export interface WaveDef { units: UnitLoadout[] }

export interface MissionSettings {
  startDistanceKm: number;
  altitude: number;
  weather: 'clear' | 'cloudy' | 'dusk' | 'storm';
  difficulty: 'easy' | 'normal' | 'hard' | 'ace';
  nextWaveRemain: number;   // 場上敵機剩幾架（含）以下時，下一波進場
  waveInterval: number;     // 距上一波進場超過幾秒，下一波也會進場；0 = 不限時
  /** 第 42 版：關卡。D01 = FIRST CONTACT；D02 = 雲海巨獸（Stingray） */
  mission?: 'D01' | 'D02' | 'D03';
  /** 第 42.6 版（測試用）：第二關直接從搜索階段開始，JOKER 1～4 出現在 Stingray 附近 */
  d02Search?: boolean;
  /** 第 45.29 版：第三關的任務「淡水河口保衛戰」（mission = 'D03' 且這個為 true）；false = 地圖預覽 */
  d03Mission?: boolean;
  story?: boolean;          // 劇情模式（DEMO FIRST CONTACT）：波次、台詞、戰術由劇情導演控制；預設開啟
}

/** MissionRoster：整場戰鬥的編成（我方 4 架 + 1～20 波敵機） */
export interface MissionRoster {
  version: 2;
  allies: UnitLoadout[];
  waves: WaveDef[];
  settings: MissionSettings;
}

export const MAX_WAVES = 20, MIN_WAVE_SIZE = 4, MAX_WAVE_SIZE = 12;
export const SQUADRONS = ['BANDIT', 'CERBERUS', 'HYDRA', 'CHIMERA', 'BASILISK', 'WYVERN', 'GORGON', 'MANTICORE', 'KRAKEN', 'GRIFFON',
  'PHANTOM', 'FENRIR', 'LEVIATHAN', 'TALON', 'VIPER', 'SCYTHE', 'ONYX', 'RAVEN', 'SPECTER', 'OBLIVION'];
export const PAINTS: Record<string, string> = { default: '標準塗裝', red: '紅色特別塗裝', black: '黑色特別塗裝' };
/** 第 45.11 版（使用者指定）：正常關卡出擊時固定的天氣與時刻（時：小時，13:21 = 13.35）；自由飛行不套用 */
/**
 * 45.97（使用者指定，包括自由飛行）：各關的天氣、出擊時刻與時間推進（現實幾秒＝遊戲一小時）
 *   第一關：晴朗 08:32，每 120 秒 1 小時
 *   第二關：陰雨 14:45，每 600 秒 1 小時
 *   第三關：晴朗 17:00，每 120 秒 1 小時；到 18:00 起每 30 秒 1 小時；到 05:45 起每 120 秒 1 小時
 */
export interface MissionEnv { weather: string; hour: number; label: string; secPerHour: (hour: number) => number }
const d03Rate = (h: number) => (h >= 18 || h < 5.75 ? 30 : 120);
export const MISSION_ENV: Record<string, MissionEnv> = {
  D01: { weather: 'clear', hour: 8 + 32 / 60, label: '晴朗 08:32', secPerHour: () => 120 },
  D02: { weather: 'storm', hour: 14.75, label: '陰雨 14:45', secPerHour: () => 600 },
  D03: { weather: 'clear', hour: 17, label: '晴朗 17:00', secPerHour: d03Rate },
  D03M: { weather: 'clear', hour: 17, label: '晴朗 17:00', secPerHour: d03Rate },
};
/** 第 45.11 版：正常關卡的遊戲時間倍率（現實 1 秒 = 遊戲 6 秒；場景的太陽、天色跟著走，打久了會到黃昏、夜晚） */
export const MISSION_TIME_SCALE = 6;
export const WEATHERS: Record<string, string> = { clear: '晴朗', cloudy: '多雲', dusk: '黃昏', storm: '陰雨' };
export const START_DISTANCES = [12, 18, 25, 35];
export const ALTITUDES = [2500, 4000, 6000, 8000];

const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o));
export const defaultRoster = (): MissionRoster => sanitizeRoster(clone(defaultRosterJson));
export const DEFAULT_ROSTER_JSON = JSON.stringify(defaultRosterJson, null, 2);
export const newEnemyUnit = (): UnitLoadout => ({ slot: '', callsign: '', pilot: '', paint: 'default', aircraft: 'Su-30', std: 'MSL', sp1: '4AAM', sp2: null, aiStyle: 'balanced', difficulty: 'auto', ace: false, tgt: true });
/** 依波次與位置產生呼號：第 1 波 BANDIT 01…，之後各波用中隊名 */
export const enemyCallsign = (wave: number, i: number) => (wave === 0 ? `BANDIT ${String(i + 1).padStart(2, '0')}` : `${SQUADRONS[wave % SQUADRONS.length]} ${i + 1}`);

/** 修正單一機位，確保機種與兵裝符合資料表定義 */
export function sanitizeUnit(u: UnitLoadout, faction: Faction, fallback: UnitLoadout): UnitLoadout {
  const out: UnitLoadout = { ...fallback, ...u, slot: fallback.slot, callsign: fallback.callsign };
  if (AIRCRAFT_ALIAS[out.aircraft]) out.aircraft = AIRCRAFT_ALIAS[out.aircraft];
  if (faction === 'ally') out.pilot = fallback.pilot || '';
  else out.pilot = String(out.pilot || '').toUpperCase().replace(/[^A-Z0-9 \-]/g, '').slice(0, 14);
  if (!PAINTS[out.paint || '']) out.paint = fallback.paint || 'default';
  const allowedAc = AircraftRegistry.listFor(faction).map((d) => d.id);
  if (!allowedAc.includes(out.aircraft)) out.aircraft = fallback.aircraft;
  const def = AircraftRegistry.get(out.aircraft);
  if (!def.standardMissiles.allowed.includes(out.std)) out.std = def.standardMissiles.allowed[0];
  const sp = def.specialWeaponSlots.allowed;
  if (out.sp1 && (!sp.includes(out.sp1) || !WEAPONS[out.sp1])) out.sp1 = null;
  if (out.sp2 && (!sp.includes(out.sp2) || !WEAPONS[out.sp2])) out.sp2 = null;
  if (out.sp1 && out.sp1 === out.sp2) out.sp2 = null;        // 兩個特殊兵裝槽不可重複
  if (faction === 'enemy') {
    if (!ENEMY_STYLES[out.aiStyle]) out.aiStyle = fallback.aiStyle;
    if (![1, 2, 3, 4, 'auto'].includes(out.difficulty as any)) out.difficulty = 'auto';
    out.ace = !!out.ace;
    out.tgt = out.tgt !== false;
  } else if (out.slot === 'player') {
    out.aiStyle = 'player';
  } else {
    if (!WINGMAN_STYLES[out.aiStyle]) out.aiStyle = fallback.aiStyle;
    // 僚機個別參數：不合理的值視為未設定
    if (![1, 2, 3, 4].includes(out.skill as any)) delete out.skill;
    const num = (k: 'hpMul' | 'aggression' | 'accuracy' | 'evasion', lo: number, hi: number) => { const v = Number(out[k]); if (out[k] == null || !isFinite(v) || v < lo || v > hi) delete out[k]; else out[k] = v; };
    num('hpMul', 0.1, 50); num('aggression', 0.05, 4); num('accuracy', 0.05, 4); num('evasion', 0, 50);
  }
  return out;
}

export function sanitizeRoster(r: any): MissionRoster {
  const base = defaultRosterJson as any;
  const src = r && typeof r === 'object' && Array.isArray(r.waves) ? r : base;      // 舊格式（沒有 waves）直接用預設
  const out: MissionRoster = { version: 2, allies: [], waves: [], settings: { ...base.settings } };
  out.allies = base.allies.map((fb: UnitLoadout, i: number) => sanitizeUnit((src.allies && src.allies[i]) || fb, 'ally', fb));
  const waves: any[] = src.waves.slice(0, MAX_WAVES);
  if (!waves.length) waves.push(base.waves[0]);
  // 暴君（TYRANT）所在的那一波固定稱為 CERBERUS，且暴君一定排在 1 號；其餘各波依序使用其他中隊名
  const isTyrant = (u: any) => u && String(u.pilot || '').toUpperCase() === 'TYRANT';
  const tw = waves.findIndex((w) => Array.isArray(w && w.units) && w.units.some(isTyrant));
  const others = SQUADRONS.filter((n) => n !== 'BANDIT' && n !== 'CERBERUS');
  let oi = 0;
  out.waves = waves.map((w, wi) => {
    let units: any[] = Array.isArray(w && w.units) ? w.units.slice(0, MAX_WAVE_SIZE) : [];
    while (units.length < MIN_WAVE_SIZE) units.push(newEnemyUnit());
    if (wi === tw) { const ti = units.findIndex(isTyrant); if (ti > 0) units.unshift(units.splice(ti, 1)[0]); }
    const sq = wi === tw ? 'CERBERUS' : wi === 0 ? 'BANDIT' : others[oi++ % others.length];
    const name = (ui: number) => (sq === 'BANDIT' ? `BANDIT ${String(ui + 1).padStart(2, '0')}` : `${sq} ${ui + 1}`);
    const us = units.map((u, ui) => sanitizeUnit(u || newEnemyUnit(), 'enemy', { ...newEnemyUnit(), slot: `w${wi}u${ui}`, callsign: name(ui) }));
    // 第 41.28 版：Tyrant 固定掛 EML（電磁砲）與 TLS（戰術雷射）
    for (const u of us) if (isTyrant(u)) { u.sp1 = 'EML'; u.sp2 = 'TLS'; }
    return { units: us };
  });
  const s = { ...base.settings, ...(src.settings || {}) };
  s.startDistanceKm = Math.max(4, Math.min(40, +s.startDistanceKm || 12));
  s.altitude = Math.max(1500, Math.min(10000, +s.altitude || 4000));
  if (!WEATHERS[s.weather]) s.weather = 'clear';
  if (!DIFFICULTIES[s.difficulty]) s.difficulty = 'normal';
  s.nextWaveRemain = Math.max(0, Math.min(8, Math.round(Number.isFinite(+s.nextWaveRemain) ? +s.nextWaveRemain : 1)));
  s.waveInterval = Math.max(0, Math.min(1800, Math.round(Number.isFinite(+s.waveInterval) ? +s.waveInterval : 150)));
  out.settings = { startDistanceKm: s.startDistanceKm, altitude: s.altitude, weather: s.weather, difficulty: s.difficulty, nextWaveRemain: s.nextWaveRemain, waveInterval: s.waveInterval, story: s.story !== false, mission: s.mission === 'D03' ? 'D03' : D02_ENABLED && s.mission === 'D02' ? 'D02' : 'D01', d02Search: D02_ENABLED && s.mission === 'D02' && !!s.d02Search, d03Mission: s.mission === 'D03' && !!(s as any).d03Mission };
  return out;
}

const KEY = 'acx.roster.v4';
export const RosterStore = {
  save(r: MissionRoster): boolean {
    try { localStorage.setItem(KEY, JSON.stringify(r)); return true; } catch { return false; }
  },
  load(): MissionRoster | null {
    try {
      const s = localStorage.getItem(KEY);
      if (!s) { localStorage.setItem('acx.cerbAce', '1'); return null; }      // 沒存過：預設編成本來就是 ACE
      const r = sanitizeRoster(JSON.parse(s));
      // 第 41.51 版：地獄犬（CERBERUS）2～4 號改成 ACE 飛行員——已存過的編成也升級一次（之後照使用者自己的選擇）
      if (localStorage.getItem('acx.cerbAce') !== '1') {
        for (const w of r.waves) if (w.units.some((u) => u.pilot === 'TYRANT')) for (const u of w.units) if (u.pilot !== 'TYRANT') u.ace = true;
        localStorage.setItem(KEY, JSON.stringify(r)); localStorage.setItem('acx.cerbAce', '1');
      }
      // 第 44.02 版（使用者指定：僚機擊墜數最高的應該是 KING）：已存過的編成也升級一次——
      //   KING（LUMEN 3）命中率 0.30、閃避 30、兵裝 QAAM＋SAAM；BISHOP（LUMEN 2）命中率 0.24、閃避 19。耐久倍率不變（看機體本身）
      if (localStorage.getItem('azr.roster.kb') !== '1') {
        for (const a of r.allies) {
          if (a.slot === 'wing2') { a.accuracy = 0.30; a.evasion = 30; a.sp1 = 'QAAM'; a.sp2 = 'SAAM'; }
          if (a.slot === 'wing1') { a.accuracy = 0.24; a.evasion = 19; }
        }
        localStorage.setItem(KEY, JSON.stringify(r)); localStorage.setItem('azr.roster.kb', '1');
      }
      return r;
    } catch { return null; }
  },
  has(): boolean { try { return !!localStorage.getItem(KEY); } catch { return false; } },
};

/** 第 42 版：第二關「雲海巨獸」的兩波護航機（第一波 Su-30 ×4、Su-35 ×2；第二波 Su-30 ×4、Su-35 ×4）與固定設定 */
export function mission2Waves(): WaveDef[] {
  const mk = (wi: number, list: string[]) => ({ units: list.map((ac, ui) => ({ ...newEnemyUnit(), slot: `w${wi}u${ui}`, callsign: `BANDIT ${String(ui + 1 + (wi === 0 ? 0 : 6)).padStart(2, '0')}`,      /* 第 43.12 版（v10 劇本）：第一、二波都是無名部隊，第二波是 BANDIT 07～14 */ aircraft: ac, sp1: ac === 'Su-35' ? 'QAAM' : '4AAM', aiStyle: ['balanced', 'formation', 'aggressive', 'aggressive'][ui % 4] })) });
  return [mk(0, ['Su-30', 'Su-30', 'Su-30', 'Su-30', 'Su-35', 'Su-35']), mk(1, ['Su-30', 'Su-30', 'Su-30', 'Su-30', 'Su-35', 'Su-35', 'Su-35', 'Su-35'])];
}
export const MISSIONS: Record<string, { label: string; op: string }> = { D01: { label: 'D01 FIRST CONTACT', op: 'OPERATION FIRST CONTACT' }, D02: { label: 'D02 雲海巨獸 CLOUD LEVIATHAN', op: 'OPERATION CLOUD LEVIATHAN' }, D03: { label: 'D03 淡水・八里（地圖預覽）', op: 'TAMSUI HARBOR' }, D03M: { label: 'D03 淡水河口保衛戰 DEFENSE OF THE ESTUARY', op: 'DEFENSE OF THE ESTUARY' } };
/** 第 45.29 版：MISSIONS／MISSION_ENV 的鍵（第三關的任務版是 D03M，地圖預覽是 D03） */
export function missionKey(st: any): string { return st && st.mission === 'D03' && st.d03Mission ? 'D03M' : (st && st.mission) || 'D01'; }

/** 第二關是否開放（製作中先關閉：關卡那一列只顯示 D01、不能切換，也不下載第二關的模型） */
export const D02_ENABLED = true;
