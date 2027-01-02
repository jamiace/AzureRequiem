// src/world/destruct.ts（第三關可破壞的建築、橋、地標：耐久、倒塌進度、核爆一圈一圈受損）
//   ＋ render/Buildings.ts 的 cityBlast、buildingTop、耐久分配（城市建築的外形判定）＋ world/meshCollider.ts 的 structAdd／structMaxAlong
//   畫面不在這裡：每一棟的倒塌進度 K、焦黑程度 scorch 給外面讀；changed 是這一步有變的槽
//   省略：著色器片段、資料貼圖、台北 101 的倒塌（crushSlot、fallOf；101 不在 Unreal 第三關的地圖範圍內）
#pragma once
#include "AzrSimMath.h"
#include <functional>
#include <map>
#include <string>
#include <unordered_map>
#include <vector>

namespace azr {
namespace sim {

constexpr int DES_MAX = 1024 * 640, DES_LMK = 256;
/** 倒塌後剩下的高度比例、倒塌時間（秒）、一發飛彈 = 多少傷害 */
constexpr double DES_RUBBLE = 0.12, DES_FALL = 2.5, HIT_DMG = 72;
/** 核爆對建築的範圍：全倒、最遠、傷害歸零的距離、傷害 */
struct NukeBld { double full = 2000, edge = 8000, zero = 10000, peak = 360; };
constexpr NukeBld NUKE_BLD{};

struct DesRegion {
  int slot = -1; std::string name;
  double bb[4] = { 0, 0, 0, 0 };                    // x0, z0, x1, z1
  std::function<bool(double, double)> inside;       // 外框內再細判（沒給 = 整個外框）
  double floor = 0, cx = 0, cz = 0, r = 0, top = 0;
  std::function<void(int)> onCollapse;
  bool dropCollision = false;                       // 倒塌後碰撞直接不算（橋）
  std::function<void(int slot, double shots, const Vector3& at)> onHit;
};
/** 一棟城市建築：外形 x0, z0, x1, z1…（網頁座標，公尺）、底高、高度（已乘 BLD_HK）、外面的編號 */
struct CityBuilding { std::vector<float> pts; float base = 0, h = 0; int id = -1; bool fixed = false; /* 精細地標取代的外形：擋得住但打不壞 */ };

class DestructState {
public:
  struct Slot { float hp = 0, hp0 = 0, k = 0, t0 = -1, x = 0, y = 0, z = 0; bool nuked = false; uint8_t scorch = 0; int b = -1; };
  std::vector<DesRegion> regions;
  /** 開始倒塌時通知（Sim 設定：發出 bldCollapse 事件） */
  std::function<void(int slot, const Vector3& at, double size)> onCollapse;
  bool nuking = false;
  /** 哪一場（Sim）正在用：回呼指著它，結束時由它拿掉 */
  const void* owner = nullptr;
  double time = 0;
  /** 這一步倒塌進度或焦黑程度有變的槽（外面讀完自己清） */
  std::vector<int> changed;
  /** 被打中的紀錄（受損煙用；外面讀完自己清，沒人讀時最多留 256 筆） */
  struct HitNote { int slot; Vector3 at; double shots; bool nuke; };
  std::vector<HitNote> hits;

  int alloc(double hp, int b, double x, double y, double z);
  /** 城市建築先建好時，把槽 0 留給會議中心 */
  void reserve0();
  int registerRegion(DesRegion r, double hp);
  void reset();
  double K(int slot) const { const Slot* s = slotAt(slot); return s ? double(s->k) : 0; }
  double mul(int slot) const { return 1 - (1 - DES_RUBBLE) * K(slot); }
  const Slot* slotAt(int slot) const;
  void damage(int slot, double dmg, double x, double y, double z, double size);
  /** shots > 0 = 地標算幾發飛彈（不遞減）；0 = 照 dmg 換算、依距離遞減；skip = 不算的槽 */
  void blast(double x, double y, double z, double r, double dmg, double shots = 0, int skip = -1);
  void nukeRing(double x, double y, double z, double r0, double r1, double R);
  void update(double dt);
  bool droppedAt(double x, double z) const;

  // ---- 城市建築
  void setCity(std::vector<CityBuilding> list);
  void clearCity();
  /** (x, z) 上建築的頂高（倒塌中照瓦礫堆）；沒有 = 0。whole = 只看完好的高度 */
  double cityTop(double x, double z, bool whole = false) const;
  const std::vector<CityBuilding>& city() const { return _city; }
  /** 建築索引 → 槽（-1 = 打不壞） */
  int citySlot(int i) const { return size_t(i) < _slotOf.size() ? _slotOf[size_t(i)] : -1; }

private:
  std::vector<Slot> front, lmk;      // 城市建築＋會議中心／其他地標（最後 DES_LMK 格）
  bool res0 = false;
  int fxBudget = -1;                 // 倒塌特效的額度（-1 = 不限；核爆 = 0）
  Vector3 hit;                       // 這一下傷害的爆點
  std::vector<int> live;
  struct Ring { std::vector<int> s; std::vector<float> d, h; size_t i = 0; };
  std::map<std::string, Ring> rings;
  std::vector<CityBuilding> _city; std::vector<int> _slotOf; std::vector<double> bcx, bcz, br;
  std::unordered_map<int64_t, std::vector<int>> cells;
  Slot* slotAt(int slot) { return const_cast<Slot*>(static_cast<const DestructState*>(this)->slotAt(slot)); }
  const DesRegion* regionOf(int slot) const;
  bool insideCity(int i, double x, double z) const;
  double edgeDist(int i, double x, double z) const;
  void cityBlast(double x, double y, double z, double r, double dmg, double shots);
};
DestructState& DESTRUCT();

// ---- world/meshCollider.ts：128 m 粗格子的「這一格固定物件最高到哪裡」
void structAdd(double x0, double z0, double x1, double z1, double top);
void structClear();
double structMaxAlong(double ax, double az, double bx, double bz);

} // namespace sim
} // namespace azr
