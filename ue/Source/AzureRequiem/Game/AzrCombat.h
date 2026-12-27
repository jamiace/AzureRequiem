// FAzrCombat：把網頁版的戰鬥模擬（Sim/）接到自己操控的飛機上。機砲、飛彈、鎖定、熱焰彈、打靶場都在這裡接線，數值在 Sim/，這裡不放
//   飛行仍由 AAzrJetPawn 算（Sim::flyPlayer 只抄狀態），山高讀畫面上的那一份（AAzrIslandActor::LandHeightM），和飛機撞地是同一份
//   敵機、僚機、地面單位之後從 Sim 加進來就會有鎖定、中彈、擊毀；那時要補的地方在 Sim/ 用【待接】標出
#pragma once
#include "CoreMinimal.h"
#include "Flight/AzrFlightCore.h"
#include "Hud/AzrCombatHudCore.h"
#include "Input/AzrDualSense.h"
#include "Input/AzrInputCore.h"
#include "Sim/AzrRange.h"
#include <functional>

class AAzrArms;
class AAzrBoom;
namespace azr { class ChaseCamera; }

class FAzrCombat
{
public:
	/** 這一格玩家按了什麼。單次的（發射、熱焰彈、換兵裝、換目標）按下那一格是 true */
	struct FKeys { bool bGun = false, bFire = false, bFireHeld = false, bFlare = false, bWeapon = false, bTarget = false, bTrack = false, bRadar = false; };

	void Init(UWorld* World, AAzrBoom* InBoom, std::function<double(double, double)> GroundNE, azr::ChaseCamera* InCam, azr::RumbleMix* InShake);
	/** 重新起飛：彈藥全滿、飛彈和標靶歸零。bRange：進打靶場 */
	void Reset(bool bRange);
	/** 離開打靶場：回到進去之前那一場，彈藥和冷卻都還在 */
	void Leave();
	bool InRange() const { return bInRange; }
	/** 打靶場的起飛點（網頁座標）、方位、機頭抬多少 */
	azr::sim::RangeMode::Spawn Spawn() const { return Range->spawn(); }

	void Press(const FKeys& K);
	/** 走一步（1/60 秒），飛機已經飛完這一步。Hull 0～1；bDead：墜毀中，武器停、飛彈照飛 */
	void Step(double Dt, const azr::AircraftState& Air, const azr::ControlInput& In, double Hull, bool bDead);
	/** 每格：把飛彈、標靶、曳光彈擺到畫面上。Frac：這一格落在前後兩步之間的哪裡（0～1） */
	void Draw(double Frac, const FVector& EyeM);
	/** 中央的警告：飛彈來襲、被鎖定、快撐不住、出界。和 PULL UP、STALL 一起排，所以要在畫飛行那一份之前拿 */
	std::vector<azr::HudWarn> Warnings() const { return Sim ? azr::CombatHud::Warnings(*Sim) : std::vector<azr::HudWarn>(); }
	/** 雷達下面那一行的天氣和時刻 */
	void Env(const FString& Weather, double Hour) { Hud.Env(TCHAR_TO_UTF8(*Weather), Hour); }
	void DrawHud(azr::HudList& Out, const azr::AircraftState& Now, const azr::HudView& View, double Dt);
	void ViewDir(const azr::V3& D);
	const azr::V3* TrackPoint();      // 鏡頭注視用：選定的目標在哪，沒有就是空的
	bool Tracking() const { return Keys.bTrack; }
	bool Locked() const;
	bool OnBigTarget() const;      // 自動測試用：選中的是 SHIP ×5
	/** 讀取時：把模型先畫一份看不見的 */
	void Warm(const FVector& EyeCm, const FVector& Ahead);
	FString Report() const;      // 測試紀錄用的一行

private:
	void Events();
	bool bInRange = false;
	UWorld* World = nullptr; TWeakObjectPtr<AAzrBoom> Boom; TWeakObjectPtr<AAzrArms> Arms; azr::ChaseCamera* Cam = nullptr; azr::RumbleMix* Shake = nullptr;
	TUniquePtr<azr::sim::Sim> Sim, Saved; TUniquePtr<azr::sim::RangeMode> Range; azr::CombatHud Hud; FKeys Keys; azr::V3 Track; FVector Eye = FVector::ZeroVector; const azr::AircraftState* Fly = nullptr;
};
