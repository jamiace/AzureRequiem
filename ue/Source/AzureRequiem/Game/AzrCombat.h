// FAzrCombat：把網頁版的戰鬥模擬（Sim/）接到自己操控的飛機上。機砲、飛彈、鎖定、熱焰彈、打靶場都在這裡接線，數值在 Sim/，這裡不放
//   飛行仍由 AAzrJetPawn 算（Sim::flyPlayer 只抄狀態），山高讀畫面上的那一份（AAzrIslandActor::LandHeightM），和飛機撞地是同一份
//   空戰：三架僚機、敵機一波一波進場（Sim/AzrAIController），畫在 AAzrPlanes，墜落的殘骸也在這裡走。地面和艦艇單位還沒接，要補的地方在 Sim/ 用【待接】標出
#pragma once
#include "CoreMinimal.h"
#include "Core/AzrFxCore.h"
#include "Core/AzrPlanePath.h"
#include "Flight/AzrFlightCore.h"
#include "Game/AzrFlightAudioCore.h"
#include "Game/AzrBgmCore.h"
#include "Hud/AzrCombatHudCore.h"
#include "Hud/AzrHudGlitch.h"
#include "Input/AzrDualSense.h"
#include "Input/AzrInputCore.h"
#include "Sim/AzrRange.h"
#include <functional>

class UAzrFlightSound;
class AAzrArms;
class AAzrF14;
class AAzrPlanes;
class AAzrBoom;
namespace azr { class ChaseCamera; }

enum class EAzrFight : uint8 { Free, Range, Battle };      // 自由飛、打靶場、空戰

class FAzrCombat
{
public:
	/** 這一格玩家按了什麼。單次的（發射、熱焰彈、換兵裝、換目標）按下那一格是 true */
	struct FKeys { bool bGun = false, bFire = false, bFireHeld = false, bFlare = false, bWeapon = false, bTarget = false, bTrack = false, bRadar = false; char Order = 0; };

	void Init(UWorld* World, AAzrBoom* InBoom, std::function<double(double, double)> GroundNE, azr::ChaseCamera* InCam, azr::RumbleMix* InShake, AAzrF14* Jet);
	/** 重新起飛：彈藥全滿、飛彈和標靶歸零 */
	void Reset(EAzrFight InMode);
	/** 換標準飛彈（Slot 0）、特殊兵裝（1、2）：往前或往後一種，回傳新的名字；Dir 0：只檢查，認不得的換成預設。Names 是三格現在的名字 */
	static FString Arm(const FString (&Names)[3], int32 Slot, int32 Dir);
	/** 帶這三種。空戰中下一次出擊才換，其他模式馬上換 */
	void Carry(const FString (&Names)[3]);
	/** 離開打靶場：回到進去之前那一場，彈藥、冷卻、敵機都還在 */
	void Leave();
	bool InBattle() const { return Mode == EAzrFight::Battle; }
	/** 空戰：中彈、相撞以後剩下的耐久（0～1）。只有空戰會被打 */
	double Hull() const;
	/** 電腦代飛（網頁版選單的「自動飛行」）：開著時，飛機要推多少桿從 AutoInput 拿 */
	void SetAuto(bool bOn);
	bool Auto() const { return Sim && Sim->player->ai != nullptr; }
	const azr::ControlInput& AutoInput() const { return Sim->player->input; }
	/** 代飛時玩家自己推的桿：每一軸推出去就用玩家的，放開 3 秒後目標和兵裝也還給 AI（main.ts:1904） */
	void Hand(const azr::ControlInput& In) { Mine = In; }
	/** 輸了，而且 MISSION FAILED 已經演完 */
	bool Lost() const;
	double Score() const;
	bool EnemyAhead(double Far) const;      // 正前方 15 度內、這麼近有敵機（錄影找開頭用）
	static constexpr double EndSec = 15.6;      // 勝負確定後安靜 10.6 秒 → 大字 5 秒（AzrBattleHud.cpp 的 End）
	/** 擊墜有名號的敵機那一下，時間慢下來（main.ts hitStopT）：這一格的時間要乘多少 */
	double Slow(double Real);
	/** 打靶場、空戰的起飛點（網頁座標）、方位、機頭抬多少 */
	azr::sim::RangeMode::Spawn Spawn() const;

	void Press(const FKeys& K);
	/** 走一步（1/60 秒），飛機已經飛完這一步。Hull 0～1；bDead：墜毀中，武器停、飛彈照飛 */
	void Step(double Dt, const azr::AircraftState& Air, const azr::ControlInput& In, double Hull, bool bDead);
	/** 每格：把飛彈、標靶、曳光彈擺到畫面上。Frac：這一格落在前後兩步之間的哪裡（0～1） */
	void Draw(double Frac, const FVector& EyeM, double Dt, double Night);
	/** 中央的警告：飛彈來襲、被鎖定、快撐不住、出界。和 PULL UP、STALL 一起排，所以要在畫飛行那一份之前拿 */
	std::vector<azr::HudWarn> Warnings() const { return Sim ? azr::CombatHud::Warnings(*Sim) : std::vector<azr::HudWarn>(); }
	/** 雷達下面那一行的天氣和時刻 */
	void Env(const FString& Weather, double Hour) { Hud.Env(TCHAR_TO_UTF8(*Weather), Hour); }
	void DrawHud(azr::HudList& Out, const azr::AircraftState& Now, const azr::HudView& View, double Dt);
	void ViewDir(const azr::V3& D);
	/** 聲音：放在哪個元件上播、鏡頭的右邊（引擎座標）；Hear 每格把機砲、鎖定、警報、別架飛機的狀態交給它，要在 Sound->Fly 之前叫 */
	void Voice(class UAzrFlightSound* S) { Sound = S; }
	void Ears(const FVector& R) { Right = R; }
	void Hear(bool bActive);
	azr::ControlInput Mine;
	/** 近處爆炸、打下王牌那一下的白光（0～.35）；有飛彈追著我時畫面邊上發紅多少（main.ts redPulse、blastFlash） */
	double Blink() const { return FMath::Min(.35, Flash); } double Danger() const { return Red; }
	double NukeWhite() const;      // 核爆閃光還剩幾成
	void Feel(double Real, bool bActive);
	const azr::V3* TrackPoint();      // 鏡頭注視用：選定的目標在哪，沒有就是空的
	bool Tracking() const { return Keys.bTrack; }
	bool Locked() const;
	bool OnBigTarget() const;      // 自動測試用：選中的是 SHIP ×5
	bool bHideMe = false;      // 看不到自機的視角（機鼻）：雷射從畫面下緣伸進來
	/** 電磁干擾之後真正送進飛行的桿量；衝擊波把姿態和位置推了多少（網頁版寫在 Sim.step，自己這架在外面飛，所以由 AAzrJetPawn 叫） */
	void Jam(azr::ControlInput& In, double Dt);
	void Knock(azr::AircraftState& Air, double Dt, bool bAfter);
	bool Tumbling() const { return Sim && Sim->player && Sim->player->tumble.lengthSq() > .0025; }      // 正被核彈震波掀著翻
	/** 讀取時：把模型先畫一份看不見的 */
	void Warm(const FVector& EyeCm, const FVector& Ahead);
	/** 現在該放第幾號配樂、音量幾倍 */
	const azrbgm::Bgm& Bgm() const { return Tune; }
	FString Report() const;      // 測試紀錄用的一行

private:
	void Events();
	void Voices(const azr::sim::SimEvent& E) const; void Say(azrsnd::Play What) const; void Say(azrsnd::Play What, const FVector& AtM) const;      // 自己的；從某個地方傳來的
	TWeakObjectPtr<UAzrFlightSound> Sound; FVector Right = FVector::RightVector; TMap<int32, double> Passed; double Emp = 0, NukeQuake = 0, Flash = 0, Red = 0; bool bEnded = false;
	void StepBgm(); azrbgm::Bgm Tune, SavedTune;      // 打靶場裡不換曲，離開後接回去之前那一場的
	void Rearm(azr::sim::UnitLoadout& L) const; FString Load[3] = {TEXT("MSL"), TEXT("QAAM"), TEXT("4AAM")};
	azrw::fx::Sim::Beam Beam(const azr::sim::Aircraft& A) const;      // 這架飛機的雷射
	void Planes(double Dt);      // 走一步：記下每架這一刻的姿態、受損冒煙、殘骸往下掉
	EAzrFight Mode = EAzrFight::Free;
	struct FWreck { int32 Id; FString Type; FVector Pos, Was, Vel, Spin; FQuat Q, WasQ; double Age = 0; }; TArray<FWreck> Wrecks; TMap<int32, TUniquePtr<azrw::plane::PlanePath>> Paths; double HitStop = 0; TWeakObjectPtr<AAzrPlanes> Sky;
	UWorld* World = nullptr; TWeakObjectPtr<AAzrBoom> Boom; TWeakObjectPtr<AAzrArms> Arms; azr::ChaseCamera* Cam = nullptr; azr::RumbleMix* Shake = nullptr;
	TUniquePtr<azr::sim::Sim> Sim, Saved; EAzrFight SavedMode = EAzrFight::Free; TUniquePtr<azr::sim::RangeMode> Range; azr::CombatHud Hud; azr::HudGlitch Glitch; FKeys Keys; azr::V3 Track; FVector Eye = FVector::ZeroVector; const azr::AircraftState* Fly = nullptr;
};
