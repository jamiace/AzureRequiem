// src/game/Range.ts：打靶場（5 個大小不同的標靶；打中會爆、往後倒下冒煙，5 秒後重新立起）
//   純邏輯：爆炸、冒煙、聲音用 callback 交給畫面層，標靶的倒下角度放在 Board::angle。畫面在 Game/AzrRangeActor
#pragma once
#include "AzrSim.h"

namespace azr {
namespace sim {

/** 模型：靶面半徑 3.529 m（面向 +X），中心到支架底部 8.101 m */
constexpr double RANGE_BOARD_R = 3.529, RANGE_POST = 8.101;
/** 靶場原點：第二座島（Faial）正南方，從島中心往南找到連續 400 m 的海，再往外 1.1 km */
Vector3 rangeOrigin();

class RangeTarget : public Aircraft {
public:
  std::string tname;
  double R;
  double downT = 0;      // 倒下後經過的秒數（0 = 立著）
  double hitT = 99;      // 最近一次命中後經過的秒數（「命中」字樣用）
  int hits = 0;
  /** 畫面用：支架底部（世界座標）、模型倍率、往後倒的角度（弧度） */
  Vector3 foot; double scale = 1, angle = 0;
  RangeTarget(const std::string& label, double R, int index);
};

class RangeMode {
public:
  std::vector<RangeTarget*> targets;      // 由 sim 的 pool 擁有
  int totalHits = 0;
  std::function<void(const Vector3& pos, double size)> onExplosion;                          // fx.explosion
  std::function<void(const Vector3& pos, double size, double dt, double k)> onSmoke;         // fx.smokeColumn
  explicit RangeMode(Sim& sim);
  /** 玩家出發的位置與朝向：靶場正南方 2,600 m、高 160 m、朝北、機頭抬 6° */
  struct Spawn { Vector3 pos; double headingDeg, pitchDeg; };
  Spawn spawn() const;
  void update(double dt);
private:
  Vector3 origin;
  void hit(RangeTarget& t);
};

} // namespace sim
} // namespace azr
