// src/game/Recorder.ts：戰鬥記錄。任務進行中每 0.25 秒記下每一架的位置與姿態、每 0.2 秒記下每一枚飛彈，以及每一次擊墜；戰果報告用它重播整場戰鬥
#pragma once
#include "AzrSimTypes.h"
#include <array>
#include <limits>
#include <map>
#include <set>
#include <string>
#include <vector>

namespace azr {
namespace sim {

struct RecUnit {
  int id = 0; std::string label, type, side /* player ally enemy */, kind /* air ship aagun sam */; bool ace = false, boss = false, tgt = false;
  std::vector<float> t, x, y, z, h, p, r, ux, uy, uz;
  double span = 0, len = 0;                 // 真實翼展、長度（公尺）；0 = 沒有（一般飛機）
  std::vector<int> cut;                     // 被搬移的那一筆：航跡在這裡斷開
  double end = std::numeric_limits<double>::infinity(); bool killed = false;
};
struct RecMissile { std::string side; std::vector<float> t, x, y, z; double end = std::numeric_limits<double>::infinity(); bool hit = false; };
struct RecKill {
  double t = 0, x = 0, y = 0, z = 0; int victim = -1, killer = -1; std::string victimLabel, killerLabel, victimSide, cause, victimType, killerSide;
  bool byPlayer = false, ground = false, part = false, ace = false, boss = false, anzu = false; double value = 0, size = 0, hold = 60;
};
struct RecNuke { double t = 0, x = 0, y = 0, z = 0, waveR = 0; std::string side; };
struct RecBeam { std::vector<float> t, o, e; double end = std::numeric_limits<double>::infinity(), fade = 8; Vector3 dir; };

class Recorder {
public:
  static constexpr double DT = 0.25, DTM = 0.2;
  std::vector<RecUnit> units; std::map<int, RecMissile> missiles; std::vector<RecKill> kills; std::vector<RecNuke> nukes; std::vector<RecBeam> beams;
  double duration = 0, resultT = 0; std::string result;

  void update(Sim& sim);
  void missileEnd(Sim& sim, Missile& m);
  void gone(Sim& sim, Aircraft& a);
  void kill(Sim& sim, Aircraft& victim, Aircraft* killer, const std::string& cause);
  void finish(Sim& sim, const std::string& r);

  struct Frame { std::array<double, 3> f, w, n; };
  struct Sample { double x, y, z, h, p, r; };
  /** 某一刻的機頭、機翼、機背方向（向量插值，翻筋斗經過垂直時不會亂翻） */
  static bool frame(const RecUnit& u, double t, Frame& out);
  /** 某一刻的位置（Catmull-Rom）與角度；超出記錄範圍回傳 false */
  static bool sample(const RecUnit& u, double t, Sample& out);
  /** 這一刻所在那一段航跡從什麼時候開始（最近一次被搬移之後） */
  static double segStart(const RecUnit& u, double t);

private:
  std::map<int, size_t> at; std::set<int> liveM; double nextT = 0, nextM = 0, beamNextT = 0; int beamCur = -1;
  size_t unitOf(Aircraft& a); void push(RecUnit& u, double t, const Aircraft& a); void recBeam(Sim& sim, double t, bool final);
};

} // namespace sim
} // namespace azr
