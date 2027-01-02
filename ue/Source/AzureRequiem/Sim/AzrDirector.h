// src/game/Director.ts：劇情導演（波次、敵機戰術、無線電台詞、任務目標、配樂；全部讀任務腳本）
//   實作在 AzrDirector.cpp。腳本 S 是 json::Value（網頁版 any）；對外只透過 sim.emit 送出 scene／music／objective
#pragma once
#include "AzrMissionScript.h"
#include "AzrS2State.h"
#include "AzrSimTypes.h"

namespace azr {
namespace sim {

constexpr int MUSIC_MAX_CUE = 12;      // audio/Music.ts（只取這個常數）
namespace director_detail {
constexpr double FT = 0.3048;
constexpr double START_ALT = 8000 * FT;
const std::vector<std::string>& SLOTS();      // 'wing1', 'wing2', 'wing3'
/** 網頁版 LINE_WHO：這句的說話者（網頁版讀的 linesJson 和 LINES 是同一個物件，腳本覆寫也算在內）；沒有 = 空字串 */
std::string LINE_WHO(const std::string& id);
}

class Director {
public:
  bool story = true;
  int music = 0;
  /** 擊墜時不播台詞的飛機 id（網頁版 Set<number>） */
  std::set<int> muteKill;
  /** 任務名稱（戰果報告用）；腳本沒寫就用網頁版的預設 */
  std::string missionName() const { return S["name"].isString() ? S["name"].asString() : std::string("D01 FIRST CONTACT"); }
private:
  Sim* sim;
  json::Value S;                 // 任務腳本（建構時的 missionScript()）
  FlagMap f;                     // Record<string, boolean>
  TimeMap t;                     // Record<string, number>
  double waveSpawnT = -1;
  double waveClearT = -1;
  int cerbWave = -1;             // Tyrant 所在的波次（1 起算；-1 = 沒有）
  int prevCerb = 0;
  struct Pref { Aircraft* target; double until; };
  std::map<int, Pref> pref;      // 飛機 id → 優先目標（網頁版 Map；只用 get／set／delete）
  double hgStartSpeed = 0;
  int pleas = 0; double lastPlea = -99;
  double c4Flip = 0; int c4Side = 0;
  /** 這一次觸發的情境資料（給台詞的 if 條件用）；hasKiller／hasTarget = 網頁版有沒有這個鍵 */
  struct Ctx { Aircraft* killer = nullptr; Aircraft* target = nullptr; std::optional<std::string> dir; bool hasKiller = false, hasTarget = false; } ctx;
public:
  explicit Director(Sim& sim);
  /** 劇情模式第一波的進場時間（腳本 waves.firstAt，預設 30）＋開場演出秒數 */
  double firstWaveAt() const;
  double introSec() const;
  double baseAltitude() const;
  double startAltitude() const { return baseAltitude(); }
private:
  bool once(const std::string& k);
  struct PendMusic { int cue; std::vector<Aircraft*> list; double t; };
  std::optional<PendMusic> pendMusic;
  double cruiseAt = -1;
  void setMusic(int n);
  void objective(const json::Value& o);
  Aircraft* wing(const std::string& slot);
  Aircraft* slotAc(const std::string& slot);
  double tyrantDiedAt = -99;
  Aircraft* tyrant();
  std::vector<Aircraft*> waveUnits(int w);
  std::vector<Aircraft*> waveAlive(int w);
public:
  int tyrantWave() const { return cerbWave; }
  int cerberusAlive();
private:
  double hold(const std::string& k, bool on, double dt);
  bool onTail(const Aircraft& a, const Aircraft& b, double range);
  /** 腳本 beats[name]（enabled === false → 空） */
  const json::Value* beat(const std::string& name) const;
  const json::Value& pleasCfg() const { return S["tyrant"]["pleas"]; }
  static double num(const json::Value& b, const std::string& k, double def);
  bool needOk(const json::Value& need);
  bool cond(const std::string& name);
  std::vector<std::string> resolve(const json::Value& list);
  struct PlayOpt {
    std::optional<std::string> which; std::map<std::string, std::string> names; std::function<bool()> ok;
    bool force = false, clear = false; std::optional<double> pr; json::Value extra; std::optional<std::string> mute;
    std::optional<double> minDelay; bool glitch = false; std::function<void()> done;
  };
  bool play(const json::Value* b, const PlayOpt& opt);
  bool play(const json::Value* b);      // opt = {}（巢狀結構不能當預設引數，改成多載）
  const json::Value& waveCfg(int w) const;
  bool engagedWith(const std::vector<Aircraft*>& list, double range);
  void spawn(int index, bool skipLines = false);
  struct Form { Aircraft* lead; std::vector<Aircraft*> list; double t0; Vector3 p0, v; Quaternion q; std::map<int, Vector3> start; double tight; std::map<int, std::vector<double>> slots; };
  std::optional<Form> form;
  void lockFormation(const std::vector<Aircraft*>& list, bool instant = false);
  void releaseFormation();
public:
  std::optional<PilotGoal> pilotGoal();
  void afterFlight(double dt);
  bool debugCerbCut();
  /** 鏡頭再過幾秒會切去地獄犬的登場演出（home＝演出完切回玩家）：給畫面先準備用，不影響規則。pos、fwd＝那時候帶頭那架（或玩家）會在的地方、朝哪裡；sure＝時間定了（台詞還沒說完時不知道哪一刻切） */
  bool cineAhead(Vector3& pos, Vector3& fwd, double& sec, bool& home, bool& sure) const;
private:
  json::Value pendObj;
  void flushObj();
  struct Cine { int id; std::string name; json::Value cfg; std::string phase; /* 'wait' | 'lines' | 'hold' */ double at, t0; };
  std::optional<Cine> cine;
  int cineSerial = 0;      // 認得「還是同一段演出」用（網頁版比物件本身）
  bool holdSplit = false;
  int cineMusic = 0;
  std::optional<SimEvent> pendSplit;
  /** Cerberus 隊員說的台詞顯示二號機的呼號；二號機已被擊落就不說 */
  void cerbLines(const json::Value& list, std::vector<std::string>& ids, std::map<std::string, std::string>& names);
  const json::Value* cineCfg(const std::string& name) const;
  std::vector<Aircraft*> cineUnits(const json::Value& cfg);
  void queueCine(const std::string& name, bool now = false);
  void releaseSplit();
  void endCine(bool ok);
  void cineStep();
public:
  bool released = false;
private:
  AIGroup phaseStats(const std::string& name);      // 'held' | 'free'
  double escortsLeftToRelease() const;
  void applyStats(Aircraft& ty, const AIGroup& g, double frac);
  void restrainTyrant(const std::vector<Aircraft*>& list);
  void releaseTyrant(Aircraft& ty, bool talk = true);
public:
  double damageMul(const Aircraft& target);
  bool assist(Aircraft& member);
  double assistChance() const;
  Aircraft* preferTarget(const Aircraft& ac);
private:
  void prefer(Aircraft* ac, Aircraft* target, double sec);
public:
  void onDestroyed(Aircraft& victim, Aircraft* killer);
  void onMissileEnd(Missile& m);
  void onDamage(Aircraft& target, Aircraft* source);
private:
  void plea(Aircraft& member);
public:
  void onResult(const std::string& result, const std::string& reason);      // 'victory' | 'defeat'
  void update(double dt);
};

} // namespace sim
} // namespace azr
