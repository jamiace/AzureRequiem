// 所有手把與飛行搖桿（導演：不限某一牌）。引擎自己只讀 Xbox 相容手把（XInput）；導演用的 DualSense、飛行搖桿、分離式油門、腳舵都讀不到，安裝版 0.50.0 就是這樣沒反應。
//   這裡是純 C++（不依賴 UE，tools/ue/stick_test.cpp 會測）：裝置狀態 → 飛行輸入，和一步一步設定搖桿的精靈。真正去讀裝置在 AzrStickDevices.cpp（DualSense 直接讀 HID、Xbox 用 XInput、其他用 DirectInput）
#pragma once
#include "AzrInputCore.h"
#include <array>
#include <string>
#include <vector>

namespace azr {

enum class StickKind { Pad, Joystick, Other };      // Pad＝遊戲手把；Joystick＝飛行搖桿；Other＝油門座、腳舵等

struct StickState {
  std::string id;            // 同一支裝置每次開都一樣（VID、PID＋第幾支），設定檔用它認
  std::string name;
  int vid = 0, pid = 0;
  StickKind kind = StickKind::Joystick;
  std::array<double, 8> ax{};        // X、Y、Z、Rx、Ry、Rz、滑桿 1、滑桿 2，-1～1，順序同網頁（瀏覽器）的軸
  std::array<bool, 8> has{};
  std::array<bool, 128> btn{};
  int buttons = 0;
  int pov = -1;              // 苦力帽角度（度，0＝上、順時針），-1＝放開
  // 手把一律整理成網頁版「標準映射」：軸 0、1 左搖桿，2、3 右搖桿（右、下＝+1）；鍵 0～17＝× ○ □ △ L1 R1 L2 R2 Create Options L3 R3 上 下 左 右 PS 觸控板
  bool standard = false; double l2 = 0, r2 = 0;
};
/** DirectInput 讀到的手把（PS4、一般手把）→ 標準映射。放著沒動過的扳機可能讀到 0，不能當成半油門，所以要給上一次的結果 */
StickState ToStandard(const StickState& raw, bool trigSeen);
/** 畫面左上角那一行：讀到哪一支、每根軸現在多少、按著哪些鍵（UTF-8） */
std::string Describe(const StickState& d);

/** 手把的 21 個功能，順序與預設同網頁版 src/input/Input.ts 的 PAD_ACTIONS */
enum PadAct { PA_Pitch, PA_Roll, PA_LookX, PA_LookY, PA_Throttle, PA_Brake, PA_YawL, PA_YawR, PA_Target, PA_Weapon, PA_Gun, PA_Fire, PA_Radar, PA_RadarAlt, PA_View, PA_L3, PA_DUp, PA_DDown, PA_DLeft, PA_DRight, PA_Pause, PA_Count };
struct PadBind { bool button = true; int i = 0; int s = 1; bool full = false; };      // 按鍵 i，或軸 i（s＝方向；full＝整支軸當扳機，-1＝放開）
PadBind DefaultPad(PadAct a);
/** 照標準映射讀一個功能的值：按鍵 0～1（扳機有行程），軸 -1～1 */
double ReadPad(const StickState& d, const PadBind& b);

enum StickAct { SA_Roll, SA_Pitch, SA_Yaw, SA_Throttle, SA_View, SA_Respawn, SA_Gun, SA_Fire, SA_Target, SA_Weapon, SA_Flare, SA_Count };
struct StickBind { std::string dev; int axis = -1; int sign = 1; int button = -1; bool Set() const { return axis >= 0 || button >= 0; } };
using StickBinds = std::array<StickBind, SA_Count>;

std::string BindToText(const StickBind& b);
StickBind BindFromText(const std::string& s);

/** 一格讀完的結果。沒有推桿時所有值都是 0，和鍵盤、Xbox 手把並用時取大的那個 */
struct StickOut { double pitch = 0, roll = 0, yaw = 0, throttle = 0, brake = 0, lookX = 0, lookY = 0; bool l1 = false, r1 = false, view = false, l3 = false, respawn = false, pause = false, gun = false, fire = false, target = false, weapon = false, flare = false, radar = false; int povX = 0, povY = 0; };

class StickMapper {
public:
  StickBinds binds;      // 使用者自己設過的，優先；沒設的照預設
  std::array<PadBind, PA_Count> pad;      // 手把按鍵，設定頁「按鍵配置」可以改
  StickMapper() { for (int a = 0; a < PA_Count; a++) pad[a] = DefaultPad(PadAct(a)); }
  StickOut Map(const std::vector<StickState>& devs);
private:
  struct Rest { std::string id; std::array<double, 8> first{}; std::array<bool, 8> moved{}; };
  std::vector<Rest> rests;      // 推桿、踏板插著時停在哪裡不一定，動過才開始聽它
  bool Moved(const StickState& d, int axis);
};

/** 設定精靈：畫面一次問一個動作，推哪根軸、按哪個鍵就用哪個。不管哪一牌都設得起來 */
class StickWizard {
public:
  bool Active() const { return step >= 0; }
  void Begin(const std::vector<StickState>& devs, const StickBinds& now);
  bool Skip(const std::vector<StickState>& devs);      // 沒有這個動作；回傳 true＝那是最後一項，設完了
  void Cancel() { step = -1; }
  /** 每格呼叫；回傳 true＝全部設完，結果在 result */
  bool Update(const std::vector<StickState>& devs, double dt);
  int Step() const { return step; }
  static const char* Ask(int act);      // UTF-8
  StickBinds result;
private:
  bool Next(const std::vector<StickState>& devs);
  int step = -1; double hold = 0; bool waitRelease = false; std::vector<StickState> base;
};

/** 武器的按鍵：手把和鍵盤合在一起，照網頁版 src/input/Input.ts。L3＋R3 熱焰彈、單獨 R3 放 .16 秒才換視角、△ 短按換目標、長按 .35 秒追蹤 */
struct CombatPress { bool gun = false, fire = false, fireHeld = false, flare = false, weapon = false, target = false, track = false, view = false, radar = false; char order = 0; };      // order：僚機命令，上 U、下 D、左 L、右 R
class CombatKeys {
public:
  /** live：正在飛（沒有暫停）。從選單回來要先放開全部的鍵，最少 .35 秒，選單按的 × 才不會變成開砲 */
  CombatPress Step(const StickOut& pad, const StickOut& keys, double dt, bool live);
private:
  StickOut was; bool latch = false, longPress = false, locked = true; double r3 = -1, held = -1, back = 0;
};

} // namespace azr
