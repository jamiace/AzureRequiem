/**
 * UE5 移植（邏輯第一階段）：把網頁版「實際生效」的資料表匯出成 C++，並輸出比對用的參考值。
 *   1. 套用 data/default-tuning.json（跟遊戲開機時 TuningStore.init 一樣），再讀 src/data/*.ts 的所有表
 *      → ue/Source/AzureRequiem/Sim/AzrSimData.generated.h、AzrIslandData.generated.h（數值一字不改，由程式產生，不手抄）
 *   2. <輸出資料夾>/data_golden.json：同一批表的 JSON（C++ 的 sim_data_parity_test 把自己的表轉回 JSON 逐欄比對）
 *   3. <輸出資料夾>/data_logic_golden.json：資料層的小函式（sanitizeRoster、mission2Waves、relativeStats…）的參考輸出
 * 用法：node tools/ue/run-ts.mjs tools/ue/export-sim-data.ts <輸出資料夾>
 * 注意：assets/models/models.json（模型量出來的尾焰、翼尖錨點）雲端沒有、這裡是空物件，所以 visualEffectsAnchors 是 aircraft.ts 寫的預設值；
 *       在有 assets 的電腦上重跑才會是模型的錨點（只影響畫面特效位置，不影響邏輯）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { AIRCRAFT, AIRCRAFT_ALIAS, relativeStats } from '../../src/data/aircraft';
import { WEAPONS, GUN, FLARE, HIT_ZONES, weaponLabel } from '../../src/data/weapons';
import { COMMON } from '../../src/data/common';
import { GROUND } from '../../src/data/ground';
import { AIR_BLAST, AIR_BLAST_DEFAULT, GROUND_BLAST, blastImpulse } from '../../src/data/blast';
import { ENEMY_STYLES, WINGMAN_STYLES, SKILLS, TYRANT_SKILL, DIFFICULTIES, AI_GROUPS } from '../../src/data/aiProfiles';
import { defaultRoster, sanitizeRoster, mission2Waves, enemyCallsign, newEnemyUnit, missionKey, MISSION_ENV } from '../../src/data/roster';
import { SW_SPECS, SW_IDS } from '../../src/data/specialWeapons';
import { STINGRAY, STINGRAY_PARTS, STINGRAY_HULL, STINGRAY_NOSE, STINGRAY_PRONGS, SHOCK_ORIGIN_CLEARANCE, STINGRAY_MODEL, UAV_DEF, RAVEN_DEF, UAV_MODEL } from '../../src/data/stingray';
import { ISLAND_HM } from '../../src/world/islandData';
import { ISLAND_HM_D02 } from '../../src/world/islandData_d02';
import defaultRosterJson from '../../data/default-roster.json';

const outDir = process.argv[2];
if (!outDir) { console.error('用法：node tools/ue/run-ts.mjs tools/ue/export-sim-data.ts <輸出資料夾>'); process.exit(1); }
applyTuning(defaultSettings(), defaultTuning as any);
const REPO = process.env.AZR_REPO || process.cwd();

// ---------------------------------------------------------------- C++ 輸出小工具
const num = (v: number) => {
  if (v === Infinity) return 'std::numeric_limits<double>::infinity()';
  if (v === -Infinity) return '-std::numeric_limits<double>::infinity()';
  if (!Number.isFinite(v)) throw new Error('非有限數值：' + v);
  const s = v.toPrecision(17);
  return /[.eE]/.test(s) ? s : s + '.0';
};
/** C++ 字串常值：非 ASCII 一律用八進位跳脫（不依賴編譯器的原始碼編碼設定，MSVC／g++ 都一樣） */
const cstr = (s: string) => {
  const b = Buffer.from(s, 'utf8'); let o = '"';
  for (const c of b) {
    if (c === 0x22) o += '\\"'; else if (c === 0x5c) o += '\\\\'; else if (c === 0x0a) o += '\\n'; else if (c === 0x0d) o += '\\r'; else if (c === 0x09) o += '\\t';
    else if (c < 0x20 || c >= 0x7f) o += '\\' + c.toString(8).padStart(3, '0'); else if (c === 0x3f) o += '\\?'; else o += String.fromCharCode(c);
  }
  return o + '"';
};
type Opt = { maps?: Set<string>; json?: Set<string>; skip?: Set<string>; xf?: Record<string, (v: any) => string | null> };
const isNumArr = (v: any) => Array.isArray(v) && v.every((x) => typeof x === 'number');
const isNumArr2 = (v: any) => Array.isArray(v) && v.length > 0 && v.every((x) => isNumArr(x));
/** 一般化的輸出：TS 物件的每個欄位 → `prefix.欄位 = 值;`（結構與欄位名稱跟 C++ 的 struct 一一對應，不符就編譯不過） */
function emit(L: string[], prefix: string, v: any, rel: string, o: Opt) {
  if (o.skip && o.skip.has(rel)) return;
  if (o.xf && o.xf[rel]) { const s = o.xf[rel](v); if (s !== null) L.push(`${prefix} = ${s};`); return; }
  if (o.json && o.json.has(rel)) { L.push(`${prefix} = json::parse(${cstr(JSON.stringify(v ?? null))});`); return; }
  if (v === undefined || v === null || typeof v === 'function') return;      // 沒有／null：C++ 那邊維持空（std::optional）或預設值
  if (typeof v === 'number') { L.push(`${prefix} = ${num(v)};`); return; }
  if (typeof v === 'boolean') { L.push(`${prefix} = ${v};`); return; }
  if (typeof v === 'string') { L.push(`${prefix} = ${cstr(v)};`); return; }
  if (Array.isArray(v) && v.length === 0) { L.push(`${prefix}.clear();`); return; }
  if (isNumArr(v)) { L.push(`gen_detail::arr(${prefix}, {${v.map(num).join(', ')}});`); return; }
  if (isNumArr2(v)) { L.push(`gen_detail::arr2(${prefix}, {${v.map((r: number[]) => '{' + r.map(num).join(', ') + '}').join(', ')}});`); return; }
  if (Array.isArray(v)) {
    if (v.every((x) => typeof x === 'string')) { L.push(`${prefix} = {${v.map(cstr).join(', ')}};`); return; }
    if (v.length === 0) { L.push(`${prefix}.clear();`); return; }
    L.push(`${prefix}.clear(); ${prefix}.resize(${v.length});`);
    v.forEach((x, i) => emit(L, `${prefix}[${i}]`, x, rel + '[]', o));
    return;
  }
  if (typeof v === 'object') {
    const isMap = o.maps && o.maps.has(rel);
    for (const k of Object.keys(v)) {
      const sub = rel ? rel + '.' + k : k;
      if (isMap) emit(L, `${prefix}[${/^\d+$/.test(k) ? k : cstr(k)}]`, v[k], rel + '{}', o);
      else emit(L, `gen_detail::obj(${prefix}).${k}`, v[k], sub, o);
    }
    return;
  }
  throw new Error('不支援的值 ' + rel);
}
function fn(name: string, sig: string, body: (L: string[]) => void): string {
  const L: string[] = []; body(L);
  return `inline void ${name}(${sig}) {\n${L.map((s) => '  ' + s).join('\n')}\n}\n`;
}
const acOpt: Opt = { skip: new Set(['ceilingFtRaw']) };
function acFn(name: string, d: any) { return fn(name, 'AircraftDefinition& x', (L) => { L.push('x = AircraftDefinition();'); emit(L, 'x', d, '', acOpt); }); }
const diffXf = (v: any) => (v === undefined ? null : v === 'auto' ? '0' : String(v));
const loOpt: Opt = { xf: { difficulty: diffXf, 'allies[].difficulty': diffXf, 'waves[].units[].difficulty': diffXf } };

const parts: string[] = [];
parts.push(`// 由 tools/ue/export-sim-data.ts 產生，不要手改（數值＝網頁版套用 data/default-tuning.json 後實際生效的值）
#pragma once
#include "AzrSimData.h"
#include <limits>
#include <memory>
namespace azr {
namespace sim {
namespace gen_detail {
template <class T> T& obj(T& t) { return t; }
template <class T> T& obj(std::optional<T>& t) { if (!t) t.emplace(); return *t; }
template <size_t N> void arr(std::array<double, N>& a, std::initializer_list<double> v) { size_t i = 0; for (double x : v) if (i < N) a[i++] = x; }
template <size_t N> void arr(std::optional<std::array<double, N>>& a, std::initializer_list<double> v) { a.emplace(); arr(*a, v); }
inline void arr(std::vector<double>& a, std::initializer_list<double> v) { a.assign(v); }
template <size_t N> void arr2(std::vector<std::array<double, N>>& a, std::initializer_list<std::initializer_list<double>> v) { a.clear(); for (auto& r : v) { std::array<double, N> x{}; arr(x, r); a.push_back(x); } }
} // namespace gen_detail
namespace gen {
`);
// ---- 機體
const acList = Object.values(AIRCRAFT);
parts.push(`inline int aircraftCount() { return ${acList.length}; }`);
parts.push(fn('aircraft', 'std::vector<std::unique_ptr<AircraftDefinition>>& v', (L) => {
  L.push('v.clear();');
  acList.forEach((d, i) => { L.push(`v.push_back(std::make_unique<AircraftDefinition>()); { AircraftDefinition& x = *v[${i}];`); emit(L, 'x', d, '', acOpt); L.push('}'); });
}));
parts.push(acFn('uavDef', UAV_DEF));
parts.push(acFn('ravenDef', RAVEN_DEF));
parts.push(fn('aircraftAlias', 'std::map<std::string, std::string>& m', (L) => { L.push('m.clear();'); for (const [k, v] of Object.entries(AIRCRAFT_ALIAS)) L.push(`m[${cstr(k)}] = ${cstr(v)};`); }));
// ---- 兵裝
const wList = Object.values(WEAPONS);
parts.push(fn('weapons', 'std::vector<std::unique_ptr<WeaponDefinition>>& v', (L) => {
  L.push('v.clear();');
  wList.forEach((d, i) => { L.push(`v.push_back(std::make_unique<WeaponDefinition>()); { WeaponDefinition& x = *v[${i}];`); emit(L, 'x', d, '', {}); L.push('}'); });
}));
parts.push(fn('gun', 'GunDef& x', (L) => { L.push('x = GunDef();'); emit(L, 'x', GUN, '', {}); }));
parts.push(fn('flare', 'FlareDef& x', (L) => { L.push('x = FlareDef();'); emit(L, 'x', FLARE, '', {}); }));
parts.push(fn('hitZones', 'std::map<std::string, double>& m', (L) => { L.push('m.clear();'); emit(L, 'm', HIT_ZONES, '', { maps: new Set(['']) }); }));
parts.push(fn('common', 'CommonParams& x', (L) => { L.push('x = CommonParams();'); emit(L, 'x', COMMON, '', {}); }));
parts.push(fn('ground', 'GroundParams& x', (L) => { L.push('x = GroundParams();'); emit(L, 'x', GROUND, '', {}); }));
parts.push(fn('airBlast', 'std::map<std::string, AirBlast>& m, AirBlast& def', (L) => { L.push('m.clear(); def = AirBlast();'); emit(L, 'm', AIR_BLAST, '', { maps: new Set(['']) }); emit(L, 'def', AIR_BLAST_DEFAULT, '', {}); }));
parts.push(fn('groundBlast', 'std::map<std::string, GroundBlast>& m', (L) => { L.push('m.clear();'); emit(L, 'm', GROUND_BLAST, '', { maps: new Set(['']) }); }));
// ---- AI
const mapOpt: Opt = { maps: new Set(['']) };
parts.push(fn('enemyStyles', 'std::map<std::string, AIStyle>& m, std::vector<std::string>& order', (L) => { L.push('m.clear();'); emit(L, 'm', ENEMY_STYLES, '', mapOpt); L.push(`order = {${Object.keys(ENEMY_STYLES).map(cstr).join(', ')}};`); }));
parts.push(fn('wingmanStyles', 'std::map<std::string, WingmanStyle>& m, std::vector<std::string>& order', (L) => { L.push('m.clear();'); emit(L, 'm', WINGMAN_STYLES, '', mapOpt); L.push(`order = {${Object.keys(WINGMAN_STYLES).map(cstr).join(', ')}};`); }));
parts.push(fn('skills', 'std::map<int, SkillLevel>& m, SkillLevel& ty', (L) => { L.push('m.clear(); ty = SkillLevel();'); emit(L, 'm', SKILLS, '', mapOpt); emit(L, 'ty', TYRANT_SKILL, '', {}); }));
parts.push(fn('difficulties', 'std::map<std::string, DifficultyDef>& m', (L) => { L.push('m.clear();'); emit(L, 'm', DIFFICULTIES, '', mapOpt); }));
parts.push(fn('aiGroups', 'std::map<std::string, AIGroup>& m, std::vector<std::string>& order', (L) => { L.push('m.clear();'); emit(L, 'm', AI_GROUPS, '', mapOpt); L.push(`order = {${Object.keys(AI_GROUPS).map(cstr).join(', ')}};`); }));
// ---- 編成
const DR = defaultRoster();
parts.push(fn('defaultRoster', 'MissionRoster& x', (L) => { L.push('x = MissionRoster();'); emit(L, 'x', DR, '', loOpt); }));
parts.push(fn('rawDefaultRoster', 'MissionRoster& x', (L) => { L.push('x = MissionRoster();'); emit(L, 'x', defaultRosterJson, '', loOpt); }));
parts.push(fn('missionEnv', 'std::map<std::string, MissionEnv>& m', (L) => {
  L.push('m.clear();');
  for (const [k, e] of Object.entries(MISSION_ENV)) { L.push(`m[${cstr(k)}].id = ${cstr(k)};`); emit(L, `m[${cstr(k)}]`, { weather: e.weather, hour: e.hour, label: e.label }, '', {}); }
}));
// ---- 特殊兵裝
parts.push(fn('swSpecs', 'std::map<std::string, SWSpec>& m', (L) => {
  L.push('m.clear();');
  for (const [k, s] of Object.entries(SW_SPECS)) {
    const pick: any = {}; for (const f of ['id', 'nameZh', 'type', 'ammo', 'cooldownSec', 'durationSec', 'rangeFt', 'radiusFt', 'damage', 'mechanic', 'playerUse', 'evaluation', 'vfx', 'ai', 'params', 'damageProfileS', 'friendlyFire']) pick[f] = (s as any)[f];
    L.push(`{ SWSpec& x = m[${cstr(k)}];`); emit(L, 'x', pick, '', { json: new Set(['params']), maps: new Set(['damageProfileS']) }); L.push('}');
  }
}));
parts.push(`inline std::vector<std::string> swIds() { return {${SW_IDS.map(cstr).join(', ')}}; }\n`);
// ---- Stingray
parts.push(fn('stingray', 'StingrayParams& x', (L) => { L.push('x = StingrayParams();'); emit(L, 'x', STINGRAY, '', { maps: new Set(['part', 'hullResist']) }); }));
parts.push(fn('stingrayParts', 'std::vector<PartSpec>& v', (L) => { emit(L, 'v', STINGRAY_PARTS, '', {}); }));
parts.push(fn('stingrayGeom', 'std::vector<std::array<double, 4>>& hull, Vec3a& nose, std::vector<Vec3a>& prongs, StingrayModel& model, UavModel& uav, double& shockClear', (L) => {
  emit(L, 'hull', STINGRAY_HULL, '', {}); emit(L, 'nose', STINGRAY_NOSE, '', {}); emit(L, 'prongs', STINGRAY_PRONGS, '', {});
  emit(L, 'model', STINGRAY_MODEL, '', {}); emit(L, 'uav', UAV_MODEL, '', {}); L.push(`shockClear = ${num(SHOCK_ORIGIN_CLEARANCE)};`);
}));
parts.push('} // namespace gen\n} // namespace sim\n} // namespace azr\n');
const simHdr = path.join(REPO, 'ue/Source/AzureRequiem/Sim/AzrSimData.generated.h');
fs.writeFileSync(simHdr, parts.join('\n'));

// ---------------------------------------------------------------- 島嶼高度圖索引（world/islandData.ts、islandData_d02.ts）
{
  const L: string[] = ['// 由 tools/ue/export-sim-data.ts 產生，不要手改（來源：src/world/islandData.ts、islandData_d02.ts，由 tools/build_islands*.py 產生）', '#pragma once', '#include <string>', '#include <vector>',
    'namespace azr {', 'namespace sim {', '/** 一座島的高度圖索引：n × n 格、涵蓋島中心 ±b 公尺、資料從第 off 個 uint16 開始、peak = 最高點、z0 = 高度基準（高度 = 值 × 0.1 + z0）。D02 另有 x、z、r、seed */',
    'struct IslandHM { int n; double b; int off; double peak; double z0; std::string name; double x = 0, z = 0, r = 0; int seed = 0; };'];
  const one = (m: any) => `  {${m.n}, ${num(m.b)}, ${m.off}, ${num(m.peak)}, ${num(m.z0)}, ${cstr(m.name)}, ${num(m.x ?? 0)}, ${num(m.z ?? 0)}, ${num(m.r ?? 0)}, ${m.seed ?? 0}},`;
  L.push('inline const std::vector<IslandHM>& ISLAND_HM() {', '  static const std::vector<IslandHM> v = {', ...ISLAND_HM.map(one), '  };', '  return v;', '}');
  L.push('inline const std::vector<IslandHM>& ISLAND_HM_D02() {', '  static const std::vector<IslandHM> v = {', ...ISLAND_HM_D02.map(one), '  };', '  return v;', '}');
  L.push('} // namespace sim', '} // namespace azr', '');
  fs.writeFileSync(path.join(REPO, 'ue/Source/AzureRequiem/Sim/AzrIslandData.generated.h'), L.join('\n'));
}

// ---------------------------------------------------------------- 比對用的參考值
fs.mkdirSync(outDir, { recursive: true });
const golden = {
  aircraft: acList, uavDef: UAV_DEF, ravenDef: RAVEN_DEF, aircraftAlias: AIRCRAFT_ALIAS,
  weapons: wList, gun: GUN, flare: FLARE, hitZones: HIT_ZONES, common: COMMON, ground: GROUND,
  airBlast: AIR_BLAST, airBlastDefault: AIR_BLAST_DEFAULT, groundBlast: GROUND_BLAST,
  enemyStyles: ENEMY_STYLES, wingmanStyles: WINGMAN_STYLES, skills: SKILLS, tyrantSkill: TYRANT_SKILL, difficulties: DIFFICULTIES, aiGroups: AI_GROUPS,
  defaultRoster: DR, rawDefaultRoster: defaultRosterJson, missionEnv: Object.fromEntries(Object.entries(MISSION_ENV).map(([k, e]) => [k, { weather: e.weather, hour: e.hour, label: e.label, rate: [0, 5, 5.75, 12, 17.99, 18, 23].map((h) => e.secPerHour(h)) }])),
  swSpecs: Object.fromEntries(Object.entries(SW_SPECS).map(([k, s]) => [k, { id: s.id, nameZh: s.nameZh, type: s.type, ammo: s.ammo, cooldownSec: s.cooldownSec, durationSec: s.durationSec, rangeFt: s.rangeFt, radiusFt: s.radiusFt, damage: s.damage, mechanic: s.mechanic, playerUse: s.playerUse, evaluation: s.evaluation, vfx: s.vfx, ai: s.ai, params: s.params, damageProfileS: s.damageProfileS, friendlyFire: s.friendlyFire }])),
  swIds: SW_IDS,
  stingray: STINGRAY, stingrayParts: STINGRAY_PARTS, stingrayHull: STINGRAY_HULL, stingrayNose: STINGRAY_NOSE, stingrayProngs: STINGRAY_PRONGS,
  stingrayModel: STINGRAY_MODEL, uavModel: UAV_MODEL, shockOriginClearance: SHOCK_ORIGIN_CLEARANCE,
};
fs.writeFileSync(path.join(outDir, 'data_golden.json'), JSON.stringify(golden));

// 資料層的小函式
const lg: any = {};
lg.relativeStats = acList.map((d) => relativeStats(d));
lg.blastImpulse = [0, 1, 50, 300, 1000, 1500, 4400, 12000, -5].map((d) => [d, blastImpulse(d)]);
lg.weaponLabel = [null, 'MSL', 'QAAM', 'NUKE', 'MIRROR', 'NOPE'].map((id) => [id, weaponLabel(id)]);
lg.enemyCallsign = [[0, 0], [0, 11], [1, 0], [3, 5], [19, 2], [20, 3], [25, 1]].map(([w, i]) => [w, i, enemyCallsign(w, i)]);
lg.newEnemyUnit = newEnemyUnit();
lg.mission2Waves = mission2Waves();
lg.missionKey = [{ mission: 'D01' }, { mission: 'D02' }, {}, { mission: 'D03', d03Mission: true }, { mission: 'D03' }].map((s) => [s, missionKey(s)]);
// sanitizeRoster：預設編成、亂改過的編成
{
  const bad: any = JSON.parse(JSON.stringify(DR));
  bad.allies[1].aircraft = 'Su-30'; bad.allies[1].sp1 = 'NUKE'; bad.allies[1].sp2 = 'NUKE'; bad.allies[1].skill = 7; bad.allies[1].hpMul = 99; bad.allies[1].aggression = 1.2;
  bad.allies[2].aircraft = 'F-14A'; bad.allies[2].std = 'MSL_HS'; bad.allies[2].aiStyle = 'nope'; bad.allies[3].paint = 'pink';
  bad.waves[0].units[0].pilot = 'tyrant-x!!lowercase long name'; bad.waves[0].units[1].aircraft = 'F-22'; bad.waves[0].units[2].difficulty = 9; bad.waves[0].units[2].aiStyle = 'xx';
  bad.waves[0].units[3].sp1 = 'QAAM'; bad.waves[0].units[3].sp2 = 'QAAM'; bad.waves[0].units[3].tgt = false; bad.waves[0].units[3].ace = 1;
  bad.waves[1].units = bad.waves[1].units.slice(0, 2);
  bad.waves.push({ units: [{ ...newEnemyUnit(), pilot: 'TYRANT', aircraft: 'Su-57' }] });
  bad.waves[bad.waves.length - 1].units.unshift({ ...newEnemyUnit(), aircraft: 'Su-35' });
  bad.settings = { startDistanceKm: 99, altitude: 100, weather: 'snow', difficulty: 'ace', nextWaveRemain: 3.6, waveInterval: 5000, mission: 'D02', d02Search: true, story: false };
  lg.sanitize = [sanitizeRoster(JSON.parse(JSON.stringify(DR))), sanitizeRoster(bad)];
  lg.sanitizeInput = bad;
}
fs.writeFileSync(path.join(outDir, 'data_logic_golden.json'), JSON.stringify(lg));
console.log(`機種 ${acList.length}、兵裝 ${wList.length}、特殊兵裝 ${SW_IDS.length} → ${simHdr}；參考值 → ${outDir}`);
