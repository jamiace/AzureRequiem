// 遊戲邏輯（src/game、src/ai、src/combat）共用的型別：前置宣告、SimEvent、物件的擁有權規則
//
// 擁有權（網頁版靠 GC，C++ 這邊的規則）：
//   - Aircraft（含 GroundUnit、BossPart）、Missile、Flare 一律由 Sim 的 pool（std::vector<std::unique_ptr<…>>）擁有，
//     整場模擬期間不釋放（網頁版從陣列移除後，別的物件可能還拿著參考：threat、incoming、lastHitBy…）。
//     Sim::make<T>(…) 建立並放進 pool；sim.aircraft／missiles／flares 等「場上清單」只放裸指標，照網頁版的 filter 移除。
//   - Bullet、Slug 是純資料（TS 的 interface），在清單裡用值存放。
//   - 所有「參考」欄位（target、owner、lastHitBy…）都是裸指標，nullptr = 網頁版的 null／undefined。
// 亂數：一律 azr3::Random（AzrSimMath.h 的 rand／randSign／mathRandom），呼叫順序見 RANDOM_SITES.md。
#pragma once
#include "AzrSimData.h"
#include "AzrSimMath.h"
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace azr {
namespace sim {

class Aircraft;
class GroundUnit;
class BossPart;
class WeaponSystem;
class Missile;
class Flare;
struct Bullet;
struct Slug;
class AIController;
class Sim;
class Director;
class StingrayDirector;
class SpecialWeapons;
class DroneArsenal;
class Radio;
class Recorder;

/**
 * SimEvent：網頁版 `{ type: string; [k: string]: any }`。C++ 用一個「所有事件欄位的聯集」結構，沒用到的欄位維持預設。
 *   type 一覽（第一、二關）：spawn wave lockOn launch missileEnd missileLost decoyed flare gun gunHit rail railHit splash explosion damage destroyed
 *   noFire targetChange order result resupply cloak decloak sonicBoom nuke laserStart laserEnd swSound music objective scene cineClear
 *   s2beam s2beamHit s2cdAbort s2cloak s2crash s2down s2jam s2laser s2lockTone s2push s2revive s2ripple s2slap s2splash s2static
 *   （第三關的 bldCollapse、m3*** 省略）
 *   同名但型別不同的欄位改名：missile（Missile*）／isMissile（explosion 的 missile: true）、dir（向量）／dirName（wave 的 'north'…）、
 *   part（字串）／partUnit（s2revive 的部件）
 */
struct SimEvent {
  std::string type;
  // ---- 單位
  Aircraft* target = nullptr;
  Aircraft* source = nullptr;
  Aircraft* owner = nullptr;
  Aircraft* victim = nullptr;
  Aircraft* killer = nullptr;
  Aircraft* ac = nullptr;
  Aircraft* aircraft = nullptr;   // spawn
  Aircraft* by = nullptr;         // decoyed
  Aircraft* hitUnit = nullptr;    // explosion
  Aircraft* lead = nullptr;       // wave
  BossPart* partUnit = nullptr;   // s2revive 的 part
  Missile* missile = nullptr;
  const WeaponDefinition* weapon = nullptr;
  // ---- 位置、方向
  std::optional<Vector3> pos, vel, dir, from, to, origin, out;
  // ---- 數值（沒寫 = 空，對應網頁版的 `e.x ?? 預設`）
  std::optional<double> amount, size, mpbm, r, sec, dur, amt, side, pr, delay, fade;
  int cue = 0, wave = 0, count = 0, slot = -1;      // slot：bldCollapse（第三關）
  // ---- 字串
  std::string cause, part, reason, order, en, zh, name, phase, dirName, mute;
  // ---- 旗標
  bool isMissile = false, blue = false, anzu = false, first = false, last = false, ok = false, on = false, sea = false, hold = false;
  bool cover = false, force = false, clear = false, cut = false, purge = false, jump = false, keep = false, glitch = false, noBlast = false;
  // ---- scene（台詞）
  std::vector<std::string> ids;
  std::map<std::string, std::string> names;
  std::function<bool()> okFn;                           // scene 的 ok：輪到這句時再確認一次
  std::function<void()> start;                          // 第一句真的開口時
  std::function<void()> done;                           // 整組說完（或略過）時
  const std::map<std::string, std::function<void()>>* lineDone = nullptr;   // 某一句真的講完時
  static SimEvent of(const std::string& t) { SimEvent e; e.type = t; return e; }
};

/** LogEntry（戰鬥記錄） */
struct LogEntry { double t; std::string text; std::string kind; /* 'kill' | 'loss' | 'radio' | 'warn' | 'info' */ };

/** PilotGoal（game/s2state.ts）：關卡導演告訴自動飛行「劇本現在要你去哪裡、做什麼」 */
struct PilotGoal {
  std::string mode;   // 'go' | 'shadow' | 'analyze' | 'probe'
  Vector3 pos;
  std::optional<Vector3> vel, look;
  std::optional<double> radius;
  std::string note;
};

/** 網頁版的 Record<string, boolean>／Record<string, number> 旗標表（沒有的鍵 = undefined） */
using FlagMap = std::map<std::string, bool>;
using TimeMap = std::map<std::string, double>;

} // namespace sim
} // namespace azr
