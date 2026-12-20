// src/game/SpecialWeapons.ts：26 款原創特殊兵裝（效果、狀態、對飛行與鎖定的影響）
//   只有宣告（實作待寫：約 1,300 行）。
//   畫面：SWDrawList 是渲染端的介面（UE 實作），這裡只宣告；Effect.draw 只在畫面用，不影響模擬。
//   亂數：activate 時 seed = (Math.random() * 2**31) | 0（全域亂數一次），之後這個效果自己的 rnd = mulberry(seed)（不動全域亂數）
#pragma once
#include "AzrFlightBridge.h"
#include "AzrSimTypes.h"

namespace azr {
namespace sim {

/** 'glow' | 'plasma' | 'ring' | 'smoke' | 'spark' | 'vortex' | 'hex' | 'beam' */
using SWTex = std::string;
/** 'fire' | 'plasma' | 'disk' | 'lens' | 'streak' | 'bloom' | 'orb' */
using SWFlip = std::string;
/** 渲染端（UE）實作；有預設實作的是網頁版的可選方法 */
class SWDrawList {
public:
  virtual ~SWDrawList() = default;
  virtual void sprite(const Vector3& p, double size, int color, double alpha, const SWTex& tex = "glow", double rot = 0) = 0;
  virtual void beam(const Vector3& a, const Vector3& b, double radius, int color, double alpha, int core = 0xffffff) = 0;
  virtual void line(const std::vector<Vector3>& pts, int color, double alpha, double width = 1) = 0;
  virtual void light(const Vector3& p, int color, double intensity, double range) = 0;
  virtual bool hasFlip() const { return false; }
  virtual void flip(const Vector3&, double, const SWFlip&, double, int, double, double = 0, double = 0) {}
  virtual bool hasRibbon() const { return false; }
  virtual void ribbon(const Vector3&, const Vector3&, double, int, double, int = 0xffffff, double = 0, bool = false) {}
  virtual bool hasWave() const { return false; }
  virtual void wave(const Vector3&, double, double) {}
  virtual bool hasHeat() const { return false; }
  virtual void heat(const Vector3&, const Vector3&, double, double) {}
};

namespace sw_detail {
/** SpecialWeapons 自己的 mulberry32（與 core/math 的 mulberry32 同演算法） */
std::function<double()> mulberry(uint32_t seed);
/** SW_SPECS[id].params（json） */
const json::Value& P(const std::string& id);
const SWSpec& SP(const std::string& id);
double segDist2(const Vector3& p, const Vector3& a, const Vector3& b);
std::vector<Vector3> jag(const Vector3& a, const Vector3& b, int n, double amp, uint32_t seed);
void arc(SWDrawList& dl, const std::vector<Vector3>& pts, double halfW, int color, double alpha, int core = 0xffffff);
Vector3& randUnit(const std::function<double()>& rnd, Vector3& out);
}

/** 加在飛機身上的狀態（沒寫 = 空） */
struct Status {
  std::string key; double until = 0;
  std::optional<double> thrust, turn; bool noAB = false, noHighG = false; std::optional<double> highG, yaw; bool jam = false;
  std::optional<double> gunRate, reload;
};

/** 一個作用中的效果。網頁版是物件字面值＋閉包；C++ 用 std::function（閉包狀態放在 lambda 捕捉的 shared_ptr 裡） */
struct Effect {
  std::string id, wid; Aircraft* owner = nullptr; double t0 = 0; bool alive = true; int seed = 0;
  std::function<void(double)> update;
  std::function<void(SWDrawList&, double)> draw;          // 可選
  std::function<std::optional<std::string>()> hud;        // 可選
  /** 再按一次發射鍵：回傳 true = 已處理（不耗彈）；可選 */
  std::function<bool()> press;
  std::function<void()> end;                              // 可選
  // ---- 網頁版用 `(e as any).xxx` 加的欄位
  std::optional<Vector3> at;                              // 作用位置（特效瀏覽器用）
  std::optional<Vector3> pos, center, core;
  bool hot = false;                                       // OVERCLOCK：已過熱
  std::optional<double> flash, pulse;                     // AEGIS 轉換的時間、REQUIEM 脈衝的時間
  std::string mode;                                       // SERAPH：'GUARD' | 'SCREEN' …
  std::function<double(double)> absorb;                   // AEGIS
  std::function<bool(const Vector3&)> inside;             // TEMPEST
  std::function<void()> gain;                             // SALVAGE
  struct Mine { Vector3 pos; bool live = true; double t = 0; };
  std::vector<Mine> mines;                                // PANDORA（欄位依實作補齊）
  std::vector<Vector3> beams;                             // REQUIEM
};

struct SWActivate { std::optional<Vector3> origin, dir; Aircraft* target = nullptr; bool hasTarget = false; /* 網頁版 target !== undefined */ bool free = false; };
/** w_XXX 收到的情境 */
struct SWCtx { int seed; std::function<double()> rnd; Vector3 origin, dir; Aircraft* tgt; bool free; };
/** w_XXX 的回傳：效果、true（立即型，沒有持續效果）或失敗 */
struct SWResult { std::shared_ptr<Effect> effect; bool ok = false; };

class SpecialWeapons {
public:
  std::vector<std::shared_ptr<Effect>> effects;
  std::vector<std::string> log;
private:
  /** 網頁版 Map<Aircraft, Status[]>（只用 get／set／clear，順序不影響結果） */
  std::map<Aircraft*, std::vector<Status>> status;
  struct DefCache { const AircraftDefinition* base; std::string key; std::shared_ptr<AircraftDefinition> def; };
  std::map<Aircraft*, DefCache> defCache;      // 網頁版 WeakMap
  int seq = 0;
  Sim* sim;
public:
  /** 'missile' | 'gun' | 'repair' | 'special'（網頁版存在 localStorage azr.salvagePref） */
  static std::string salvagePref;
  explicit SpecialWeapons(Sim& sim);
  /** 標準飛彈的傷害（沒有 std 槽 → WEAPONS.MSL.damage） */
  double S(const Aircraft& o) const;
  std::vector<Aircraft*> foes(const Aircraft& o);
  std::vector<Aircraft*> targets(const Aircraft& o);
  std::vector<Missile*> hostileMissiles(const Aircraft& o);
private:
  void dmg(Aircraft& t, double amount, Aircraft& o, const std::string& cause, const std::string& part = "sw");
  void boom(const Vector3& p, double size);
  void snd(const std::string& name, const Vector3& p);
  std::string newId(const std::string& w);
public:
  std::vector<std::shared_ptr<Effect>> active(const std::string& wid, const Aircraft& o);
private:
  void addStatus(Aircraft& ac, const Status& s);
  void removeStatus(Aircraft& ac, const std::string& key);
  std::vector<Status>* statuses(Aircraft& ac);
public:
  bool has(Aircraft& ac, const std::string& key);
  /** 狀態影響飛行：回傳換過推力／轉彎的機體資料與輸入；沒有狀態 = 空 */
  struct FlightOverride { const AircraftDefinition* def; ControlInput input; };
  std::optional<FlightOverride> flight(Aircraft& ac, const ControlInput& input);
  void afterFlight(Aircraft& ac, double dt);
  double absorb(Aircraft& target, double amount);
  double lockTimeMul(Aircraft& o, Aircraft& t);
  bool lockBlocked(Aircraft& o, Aircraft& t);
  bool jammed(Aircraft& o);
  double gunRate(Aircraft& o);
  double reloadRate(Aircraft& o);
  double coneMul(const Aircraft& o) const;
  void onKill(Aircraft& victim, Aircraft* killer);
  std::vector<std::string> hud(const Aircraft& o);
  struct Rear { Aircraft* o = nullptr; Aircraft* target = nullptr; double p = 0; } rear;
  void update(double dt);
  void draw(SWDrawList& dl, double time);
  void clear();
private:
  void updateRearLock(Aircraft& o, double dt);
public:
  bool activate(Aircraft& o, const std::string& wid, const SWActivate& opt = SWActivate());
private:
  std::shared_ptr<Effect> eff(Aircraft& o, const std::string& wid, Effect e);
  /** 依兵裝建立一枚飛彈（over = 覆寫部分欄位的 WeaponDefinition 複本；飛彈自己擁有這份資料） */
  Missile* missile(Aircraft& o, const std::string& wid, double damage, const Vector3& origin, const Vector3& dir, Aircraft* target, const std::function<void(WeaponDefinition&)>& over = nullptr);
  Vector3 deployPoint(const SWCtx& c, double rangeM, double dist);
  Aircraft* spawnUnit(Aircraft& o, const Vector3& pos, double headingDeg, const std::string& name, double hp);
  void removeUnit(Aircraft& ac, const std::string& cause = "到期");
public:
  SWResult w_MIRROR(Aircraft& o);
  SWResult w_WRAITH(Aircraft& o);
  SWResult w_NEXUS(Aircraft& o);
  SWResult w_SERAPH(Aircraft& o, const SWCtx& c);
  SWResult w_RAIN(Aircraft& o, const SWCtx& c);
  SWResult w_REAPER(Aircraft& o, const SWCtx& c);
  SWResult w_HALO(Aircraft& o, const SWCtx& c);
  SWResult w_FROST(Aircraft& o, const SWCtx& c);
  SWResult w_RIPPER(Aircraft& o, const SWCtx& c);
  SWResult w_PHANTOM(Aircraft& o, const SWCtx& c);
  SWResult w_BASTION(Aircraft& o, const SWCtx& c);
  SWResult w_DOMINO(Aircraft& o, const SWCtx& c);
  SWResult w_OVERCLOCK(Aircraft& o);
  SWResult w_PARADOX(Aircraft& o, const SWCtx& c);
  SWResult w_VORTEX(Aircraft& o, const SWCtx& c);
  SWResult w_AEGIS(Aircraft& o);
  SWResult w_ORBIT(Aircraft& o, const SWCtx& c);
  SWResult w_SPECTER(Aircraft& o, const SWCtx& c);
  SWResult w_SIREN(Aircraft& o, const SWCtx& c);
  SWResult w_TEMPEST(Aircraft& o, const SWCtx& c);
  SWResult w_SALVAGE(Aircraft& o);
  SWResult w_VECTOR(Aircraft& o, const SWCtx& c);
  SWResult w_GRAVITY(Aircraft& o, const SWCtx& c);
  SWResult w_PANDORA(Aircraft& o, const SWCtx& c);
  SWResult w_OMEN(Aircraft& o);
  SWResult w_REQUIEM(Aircraft& o, const SWCtx& c);
  /** 網頁版 (this as any)['w_' + wid]：依名稱派送；沒有這款 = 空 */
  std::optional<SWResult> dispatch(const std::string& wid, Aircraft& o, const SWCtx& c);
};

} // namespace sim
} // namespace azr
