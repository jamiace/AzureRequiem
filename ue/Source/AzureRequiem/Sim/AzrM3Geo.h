// src/world/tunnel.ts（隧道的查詢：碰撞、近炸、視線）＋ src/game/m3Geo.ts（觀音山隧道、國際會議中心的外形）的 C++ 版
//   資料在 AzrD03Data.generated.h（tools/ue/export-s3-data.ts 產生）。省略：fitTunnelApproaches（引道貼齊，畫面資料已經照改過的匯出）
#pragma once
#include "AzrSimMath.h"
#include <functional>
#include <optional>
#include <vector>

namespace azr {
namespace sim {

/** 第三關建築高度的倍率（world/bldScale.ts） */
constexpr double BLD_HK = 2;

struct TunnelHit {
  double deck, ceil;            // 路面高、頂高
  double cx, cz, dx, dz, lat, hw;      // 中心線上最近的點、前進方向、到中心線的帶號距離、半寬
  int bore; double s, len;      // 第幾管、沿中心線的距離、總長
  double out;                   // 在洞口外面多遠（0 = 洞裡）
  bool open = false;            // 洞口外沒有拱頂的露天段
};
/** 兩端露天段的長度 [起點端, 終點端] */
struct TunnelOpen { double a, b; };
TunnelOpen tunnelOpenLen(int bore);
inline double tunnelArch(double h) { return h / 6; }
/** 隧道斷面頂部的高度（離中心 lat 處；兩側比中間低） */
double tunnelCeil(const TunnelHit& h, double lat);
inline double tunnelCeil(const TunnelHit& h) { return tunnelCeil(h, h.lat); }
/** (x, z) 在哪一管隧道的範圍裡；on = 只有第三關才查 */
std::optional<TunnelHit> tunnelAt(double x, double z, bool on, double margin = 0, double ext = 0);
/** 投影到指定那一管中心線上最近的點（不限離中心多遠） */
std::optional<TunnelHit> tunnelOnBore(double x, double z, int bore);
std::optional<TunnelHit> tunnelInside(double x, double y, double z, bool on, double margin = 0);
/** 爆炸從 a 傳到 b 的有效距離：隔著山體要繞洞口 */
double tunnelBlastDist(const Vector3& a, const Vector3& b, bool on);
/** 隧道裡外看不看得到對方（HUD 用） */
bool tunnelSight(const Vector3& a, const Vector3& b, bool on);
std::function<bool(const Vector3&)> tunnelViewer(const Vector3& a, bool on);
/** terrain.ts 的 terrainHeightAt：隧道一帶的碰撞面（g = 這一點的地表高度）；不受隧道影響 = 空 */
std::optional<double> tunnelTop(double x, double y, double z, double g);

/** 觀音山隧道南管（八里端 → 五股端），每 100 m 一點，y = 路面高 */
const std::vector<Vector3>& M3_TUNNEL();
/** 位置在隧道斷面內：沿隧道的比例（0 = 八里端、1 = 五股端）；不在裡面 = 空 */
std::optional<double> m3TunnelInside(const Vector3& p);
/** 國際會議中心：院區中心 */
constexpr double M3_CENTER_X = 16230, M3_CENTER_Y = 37, M3_CENTER_Z = 26105;
/** 這一點的會議中心頂高（含地面）；不在建築範圍內 = -INF */
double m3CenterTop(double x, double z, double ground);

} // namespace sim
} // namespace azr
