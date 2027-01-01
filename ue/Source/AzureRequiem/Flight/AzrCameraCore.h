// Azure Requiem UE5 驗證：機後／機鼻鏡頭（移植自 src/render/CameraController.ts，只取 chase、nose 與右搖桿觀察）
//   觀音山隧道內的鏡頭限制在 confine（第三關才掛，見 Game/AzrStage3World.cpp）
//   地面高度由呼叫端提供（UE 那一層用地形做射線）
#pragma once
#include "AzrFlightCore.h"
#include <cmath>
#include <functional>
#include <random>

namespace azr {

struct CameraDef { V3 chase, nose; double scale = 1; };
struct CameraOut { V3 pos; Q4 quat; double fovDeg = 62; };   // quat：鏡頭看 -Z、上方 +Y（同 three.js）；fovDeg 是垂直視野

class ChaseCamera {
public:
  bool noseView = false;
  bool shakeEnabled = true;
  double viewFov = 62;      // 平飛的直向視角。62＝網頁版；縮小時鏡頭往後退，飛機在畫面上的大小和位置不變，加速變寬的幅度等比縮小
  /** 第三關隧道：把鏡頭 pos 留在隧道裡，傳回這裡該用的地面；plane＝自機位置。沒掛就只看地面高度 */
  std::function<double(V3& pos, const V3& plane, double ground)> confine;
  void Reset();
  CameraOut Update(double dt, const AircraftState& s, const AircraftDef& def, const FlightCommon& C, const CameraDef& cd,
                   double lookX, double lookY, const std::function<double(double, double)>& groundHeight, const V3* target = nullptr, bool trackHeld = false);      // target：選定的目標；trackHeld：△ 長按，看著它
  void AddShake(double a);
  void HoldShake(double a) { shake = a > shake ? a : shake; }      // 核爆震波：震動拖著慢慢退
  /** 右搖桿把鏡頭轉開多少（弧度），同網頁版 lookAmount */
  double LookAmount() const { return std::hypot(lookYaw, lookPitch); }
private:
  Q4 smoothQ;
  double lookYaw = 0, lookPitch = 0, shake = 0, fov = 62, hg = 0, psmCam = 0;
  V3 psmUp{0, 1, 0}; bool psmUpSet = false;
  V3 camFwd{0, 0, -1}, camUp{0, 1, 0};
  bool first = true, first2 = true;
  double abPrev = 0, abKick = 0;
  double track = 0, trackRoll = 0; bool tracking = false; V3 lastUp{0, 1, 0};
  V3 LimitRoll(const V3& view, V3 up, double dt);
  std::mt19937 rng{12345};
  double Rand(double a, double b);
};

} // namespace azr
