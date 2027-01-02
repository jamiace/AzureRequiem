// FAzrCombat：把網頁版的戰鬥模擬（Sim/）接到自己操控的飛機上。機砲、飛彈、鎖定、熱焰彈、打靶場都在這裡接線，數值在 Sim/，這裡不放
//   飛行仍由 AAzrJetPawn 算（Sim::flyPlayer 只抄狀態），山高讀畫面上的那一份（AAzrIslandActor::LandHeightM），和飛機撞地是同一份
//   空戰：三架僚機、敵機一波一波進場（Sim/AzrAIController），畫在 AAzrPlanes，墜落的殘骸也在這裡走。
//   劇情（任務目標、波次、無線電、過場、配樂）在 Sim/AzrDirector、AzrRadio，照 data/mission-script.json 演
#pragma once
#include "CoreMinimal.h"
#include "Core/AzrFxCore.h"
#include "Core/AzrPlanePath.h"
#include "Flight/AzrFlightCore.h"
#include "Game/AzrAnzuView.h"
#include "Game/AzrHasturView.h"
#include "Game/AzrStage3World.h"
#include "Game/AzrFlightAudioCore.h"
#include "Game/AzrBgmCore.h"
#include "Game/AzrCrashCam.h"
#include "Game/AzrRadioVoice.h"
#include "Hud/AzrCombatHudCore.h"
#include "Hud/AzrHudGlitch.h"
#include "Hud/AzrStage3Hud.h"
#include "Input/AzrDualSense.h"
#include "Input/AzrInputCore.h"
#include "Sim/AzrRange.h"
#include "AzrSortie.h"
#include <functional>

namespace azr { namespace sim { class TestPilot; } }      // 測試用代飛（-AzrHuman）

class UAzrFlightSound;
class AAzrArms;
class AAzrF14;
class AAzrGroundUnits;
class AAzrPlanes;
class AAzrPlasmaFx;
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
	/** 這一趟的關卡、難度、劇情開關；下一次 Reset 才生效 */
	FAzrSortie Plan;
	TWeakObjectPtr<AAzrF14> OwnJet;      // 自己那架：發射時 F-35 要開彈艙門
	/** 這一格兵裝可以帶哪些；空字串＝不掛載，排第一個 */
	static TArray<FString> Offer(int32 Slot, const FString& Plane);
	/** 換標準飛彈（Slot 0）、特殊兵裝（1、2）：往前或往後一種，回傳新的名字；Dir 0：只檢查，認不得的換成預設。Names 是三格現在的名字 */
	static FString Arm(const FString (&Names)[3], int32 Slot, int32 Dir, const FString& Plane);
	/** 帶這三種。空戰中下一次出擊才換，其他模式馬上換 */
	void Carry(const FString (&Names)[3]);
	/** 暫停選單的作弊功能（Screens.ts cheatsPage）：整個遊戲共用一份，換任務、再戰、進打靶場都留著，不存檔。改完叫 ApplyCheats */
	azr::sim::Cheats Cheat;
	void ApplyCheats();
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
	/** 演出裡剛換鏡頭：前幾格留下來的畫面要丟掉。CineHome：演出的鏡頭已經滑回遊戲原本的位置，結束那一格不算換鏡頭 */
	bool CineCut() { return CineCam.TookCut(); }
	bool CineHome() const { return CineCam.Home(); }
	/** 測試用（skip 秒 cine:名稱）：走到某一段演出開始 */
	bool CineAt(const FString& What) const { if (Sim && Sim->player && ((What == TEXT("msl") && Sim->player->stats.mslFired > 0) || (What == TEXT("gun") && Sim->player->stats.gunFired > 0))) return true; if (azr3::Vector3 To; What == TEXT("ahead")) { bool bHome = false; return CineAhead(To, bHome); } return Sim && Sim->cine() && What == FString(TEXT("cine:")) + UTF8_TO_TCHAR(Sim->cine()->name.c_str()); }
	/** What＝「line:英文字（空白寫底線）」：這句台詞說到最後一秒 */
	bool LineEnding(const FString& What) const { if (!Radio || !What.StartsWith(TEXT("line:"))) return false; const double Left = Radio->lineLeft(TCHAR_TO_UTF8(*What.Mid(5).Replace(TEXT("_"), TEXT(" ")))); return Left >= 0 && Left <= 1; }
	/** 打完了（贏或輸），結尾的無線電講完、大字也演完，畫面已經全黑 */
	bool Over() const { return EndSeq.black >= 0 && Sim->time >= EndSeq.black + .6; }
	bool Won() const { return Sim && Sim->result == "victory"; }
	/** 結尾畫面和聲音淡出幾成（0～1） */
	/** 測試用：第二關走到哪了：beam＝開始充能、aim＝快充滿、fire＝開火、sink＝墜落中 */
	/** 測試用：ANZU 現形、在自機正前方 16 度內、離 1.2～4 公里；bBeam＝還要正在充能 */
	bool AnzuSeen(bool bBeam) const { const auto& S = *Sim->s2; const auto& Q = Sim->player->state; const azr::sim::Vector3 To = azr::sim::Vector3().subVectors(S.pos, Q.pos); const double L = To.length(); return S.cloakK < .1 && !S.sinking && L > 1200 && L < 4000 && To.dot(Q.fwd) > .96 * L && (!bBeam || (S.beam.charge > .05 && S.beam.charge < .35)); }
	bool HasturAhead() const;      // 測試用（skip 秒 near）：Hastur 在正前方、2～3.5 公里，雷射射得到
	bool AnzuNear() const { const double D = Sim->s2->pos.distanceTo(Sim->player->pos()); return D < 2600 && D > 900; }
	bool AnzuAt(const FString& What) const { return (What == TEXT("near") && HasturAhead()) || (Sim && Sim->s2 && Sim->s2->hull && ((What.StartsWith(TEXT("see")) && AnzuSeen(What == TEXT("seebeam"))) || (What == TEXT("beam") && Sim->s2->beam.charge > 0) || (What == TEXT("aim") && Sim->s2->beam.charge > .85) || (What == TEXT("fire") && Sim->s2->beam.firing) || (What == TEXT("sink") && Sim->s2->sinking) || (What == TEXT("laser") && !Sim->s2->cloaked && Sim->s2->beam.charge <= 0 && [this] { for (const auto* Q : Sim->s2->parts) if (Q->laserT > 0 && Q->laserTarget == Sim->player) { azr::sim::Vector3 W; W.subVectors(Q->pos(), Sim->player->pos()); const auto& St = Sim->player->state; const double Ahead = W.dot(St.fwd); if (Ahead > 0 && FMath::Abs(W.dot(St.right)) < Ahead * .42 && FMath::Abs(W.dot(St.up)) < Ahead * .22) return true; } return false; }()) || (What == TEXT("repair") && Sim->s2->reviveFxT >= 0) || (What == TEXT("crash") && InCrash()) || (What == TEXT("veil") && Sim->s2->cloaked && AnzuNear()) || (What == TEXT("cine") && Sim->cine() && Sim->cine()->name == "anzu"))); }
	double EndFade() const { return EndSeq.fadeAt < 0 ? 0 : EndSeq.black >= 0 ? 1 : FMath::Clamp((Sim->time - Sim->resultTime - EndSeq.fadeAt) / EndSeq.fade, 0.0, 1.0); }
	/** 演出（動畫）中：玩家不能操作，鏡頭從 CineCamera 拿 */
	bool InCine() const { return Sim && InBattle() && (Sim->cine().has_value() || InCrash()); }
	/** ANZU 墜機動畫：也算演出（main.ts:1872），但畫面上不畫字 */
	static bool WebCrashCam();
	bool InCrash() const { return Sim && Sim->s2 && Sim->s2->crashCameraActive(); }
	/** 鏡頭快要切去地獄犬登場（Home＝演完切回飛機）：再幾秒就會切時回傳 true，At＝切過去那格鏡頭大概在哪裡 */
	bool CineAhead(azr3::Vector3& At, bool& Home) const
	{
		azr3::Vector3 F; double Sec = 0; bool bSure = false; if (!Sim || !InBattle() || !Sim->d1Owned || !Sim->d1Owned->cineAhead(At, F, Sec, Home, bSure) || Sec > 7) return false;
		if (const int32 After = Radio ? Radio->linesAfter() : -1; !bSure && (After < 0 || After > 1)) return false;      // 台詞說完就切：剩最後兩句（約 9 秒）才開始準備
		if (!Home) At = azrcine::FirstAt("cerbCut", At, F); return true;
	}
	bool CineCamera(double Frac, double Aspect, azr::CameraOut& Out) { CrashCam.bWeb = WebCrashCam(); if (!InCrash()) CrashCam.Reset(); else if (InCine()) { CrashCam.Frame(*Sim->s2, Sim->time, Aspect, Out); return true; } return InCine() && CineCam.Frame(*Sim, (Frac - 1) / 60, Aspect, Out); }
	/** 劇情剛剛把飛機搬到別的地方：軌跡和鏡頭要重來 */
	/** 第二關飛出戰場的補給（main.ts resupplyOpen、resupplyDone）。補給頁：TakeResupply 傳回真的那一刻打開，選好叫 ResupplyDone；自動飛行自己挑，1.8 秒後走 */
	struct FResupply { TArray<FString> Allowed; FString Sp1, Sp2; int32 Slots = 0; bool bAuto = false; };
	bool TakeResupply(FResupply& Out);
	void ResupplyDone(const FString& Sp1, const FString& Sp2);
	/** 補給完：機身修好（受損記在外面那架） */
	bool TakeRepair() { const bool b = bRepair; bRepair = false; return b; }
	bool TookPlayer() { const bool b = bTook; bTook = false; return b; }
	/** 暫停：無線電停在那個字 */
	void Pause(bool b) { if (Radio) Radio->setPaused(b); }
	void RadioVolume(bool bVoice, double Volume, double VoiceVolume) { RadioSet.voice = bVoice; RadioSet.volume = Volume; RadioSet.voiceVolume = VoiceVolume; if (Radio) Radio->settings = RadioSet; }
	double BgmFade() const { return TuneFade; }
	double Score() const;
	/** 戰果報告的數字；整場的重播紀錄搬出去（之後這一場就不能再打） */
	TSharedPtr<const azr::sim::Recorder> Debrief(struct FAzrDebrief& Out);
	bool EnemyAhead(double Far) const;      // 正前方 15 度內、這麼近有敵機（錄影找開頭用）
	/** 擊墜有名號的敵機那一下，時間慢下來（main.ts hitStopT）：這一格的時間要乘多少 */
	double Slow(double Real);
	/** 打靶場、空戰的起飛點（網頁座標）、方位、機頭抬多少 */
	azr::sim::RangeMode::Spawn Spawn() const;

	void Press(const FKeys& K);
	/** 走一步（1/60 秒），飛機已經飛完這一步。Hull 0～1；bDead：墜毀中，武器停、飛彈照飛。劇情帶著飛（開場編隊、地獄犬登場）時會改 Air */
	void Step(double Dt, azr::AircraftState& Air, const azr::ControlInput& In, double Hull, bool bDead);
	/** -AzrTestClean（錄影用）：只畫 ANZU、震盪束、玩家飛機，只出引擎和震盪束的聲音，鏡頭不震。戰況照算，正常玩不受影響 */
	static bool CleanShot();
	/** 每格：把飛彈、標靶、曳光彈擺到畫面上。Frac：這一格落在前後兩步之間的哪裡（0～1） */
	void Draw(double Frac, const FVector& EyeM, double Dt, double Night);
	/** 中央的警告：飛彈來襲、被鎖定、快撐不住、出界。和 PULL UP、STALL 一起排，所以要在畫飛行那一份之前拿 */
	std::vector<azr::HudWarn> Warnings() const { return Sim ? azr::CombatHud::Warnings(*Sim) : std::vector<azr::HudWarn>(); }
	/** 雷達下面那一行的天氣和時刻 */
	void Env(const FString& Weather, double Hour) { Hud.Env(TCHAR_TO_UTF8(*Weather), Hour); }
	static inline FString StoryChars;      // 三關台詞、任務文字用到的每個中文字，抬頭顯示讀取時先做好光暈
	void DrawHud(azr::HudList& Out, const azr::AircraftState& Now, const azr::HudView& View, double Dt, double Frac);
	void ViewDir(const azr::V3& D);
	/** 聲音：放在哪個元件上播、鏡頭的右邊（引擎座標）；Hear 每格把機砲、鎖定、警報、別架飛機的狀態交給它，要在 Sound->Fly 之前叫 */
	void Voice(class UAzrFlightSound* S) { Sound = S; Talker.Speaker(S); }
	void Ears(const FVector& R) { Right = R; }
	void Hear(bool bActive);
	azr::ControlInput Mine;
	/** 近處爆炸、打下王牌那一下的白光（0～.35）；有飛彈追著我時畫面邊上發紅多少（main.ts redPulse、blastFlash） */
	double Blink() const { return FMath::Min(.35, Flash); } double Danger() const { return Red; }
	double BeamGlare() const;      // 震盪束剛射出那一下：抬頭顯示的壓暗放開一部分，整個畫面閃亮一下【提案】
	double BeamRed() const;      // 被震盪束打中：.65 秒的紅色閃爍蓋滿畫面（main.ts:2580）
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
	void Pin(const azr::AircraftState& Air) { if (Sim) Sim->player->state.fromCore(Air); }      // 定住自己的飛機：戰鬥那邊的玩家也放回原位
	bool Tumbling() const { return Sim && Sim->player && Sim->player->tumble.lengthSq() > .0025; }      // 正被核彈震波掀著翻
	/** 讀取時：把模型先畫一份看不見的 */
	bool StockAnzu(bool bWant) { return Anzu.Stock(bWant); }      // 第二關才留著 ANZU
	void Warm(const FVector& EyeCm, const FVector& Ahead);
	bool StockPlasma(bool bWant);      // 第一關才留著暴君的電漿匿蹤
	/** 現在該放第幾號配樂、音量幾倍 */
	const azrbgm::Bgm& Bgm() const { return Tune; }
	FString Report() const;      // 測試紀錄用的一行
	FString Forts() const;      // 地面單位的一行
	bool TestLook(FVector& EyeM, FRotator& Rot) const;      // 測試用：鏡頭盯著一台地面單位（azr.TestGround）

private:
	void Events();
	struct FFall { double At = -1, Far = 0, Dop = 1, Pop = 0; } Fall; void CrashHear(bool bActive);      // ANZU 墜機演出的聲音：上一格的時間、多遠、都普勒、下一聲小爆炸
	void Voices(const azr::sim::SimEvent& E) const; void Say(azrsnd::Play What) const; void Say(azrsnd::Play What, const FVector& AtM) const;      // 自己的；從某個地方傳來的
	TWeakObjectPtr<UAzrFlightSound> Sound; FVector Right = FVector::RightVector; TMap<int32, double> Passed; double Emp = 0, NukeQuake = 0, Flash = 0, Red = 0, Buzz = 0; 
	void StepRadio(double Dt); void StepEnd(); void LoadStory();
	void StepBgm(); azrbgm::Bgm Tune, SavedTune; double TuneFade = 0;      // 打靶場裡不換曲，離開後接回去之前那一場的
	void Rearm(azr::sim::UnitLoadout& L) const; FString Load[3] = {TEXT("MSL"), TEXT("QAAM"), TEXT("4AAM")};
	azrw::fx::Sim::Beam Beam(const azr::sim::Aircraft& A) const;      // 這架飛機的雷射
	void Planes(double Dt);      // 走一步：記下每架這一刻的姿態、受損冒煙、殘骸往下掉
	EAzrFight Mode = EAzrFight::Free;
	struct FWreck { int32 Id; FString Type; FVector Pos, Was, Vel, Spin; FQuat Q, WasQ; double Age = 0; }; TArray<FWreck> Wrecks; TMap<int32, TUniquePtr<azrw::plane::PlanePath>> Paths; double HitStop = 0; TWeakObjectPtr<AAzrPlanes> Sky; TWeakObjectPtr<AAzrPlasmaFx> Plasma; TOptional<FTransform> TyrantBody; FAzrAnzuView Anzu; TWeakObjectPtr<AAzrGroundUnits> Units; FAzrHasturView Hastur; FAzrStage3World Stage3; TOptional<FTransform> HasturBody;
public:
	const azr::sim::StingrayDirector* Boss() const { return Sim ? Sim->s2.get() : nullptr; }
	/** 第三關的任務（Hastur）；別的關是空的 */
	const azr::sim::HasturDirector* Mission3() const { return Sim ? Sim->m3.get() : nullptr; }
	/** 第三關：玩家撞到的地面、建築、橋、隧道（見 FAzrStage3World::Hit）；要拉起來的警告也要照那張地圖 */
	bool InStage3() const { return Stage3.IsOpen(); }
	double Land3(double NorthM, double EastM) const { return azr::sim::groundHeight(EastM, -NorthM); }
	bool HitStage3(azr::AircraftState& Air, double Dt, double& Floor) { return Sim && Stage3.Hit(*Sim, Air, Dt, Floor); }
	bool PullUp(const azr::AircraftState& S) const { return azr::sim::groundDanger({S.pos.x, S.pos.y, S.pos.z}, {S.vel.x, S.vel.y, S.vel.z}); }
	void TyrantTest();
	bool TyrantDrawn(FVector& AtM, FVector& Fwd) const;      // 暴君這一格在哪、朝哪（測試鏡頭用）
	double MPerPx = .0005;      // 離鏡頭 1 公尺的東西，一個像素幾公尺（AzrJetPawn 每格給）
	bool HasturDrawn(FVector& AtM, FVector& Fwd) const;      // Hastur 這一格在哪、上一格朝哪（測試鏡頭用；azr.HasturFx fall 之後改看倒塌的那一棟）
	FVector FallAt = FVector::ZeroVector;
	/** 儀表被改掉（第三關）：抬頭顯示上的速度多幾公尺/秒、高度多幾公尺 */
	void Gauge(double& SpeedOff, double& AltOff) const { if (Sim) azr::Stage3Gauge(*Sim, SpeedOff, AltOff); }
private:
	double BeamHitAt = -1e9; TMap<int32, double> SparkHits; void BeamHit(const azr::sim::SimEvent& E); void BeamSparks(double Dt);      // 打中後 10 秒機身冒火花
	double White() const; void AnzuTest(); void AnzuGraze(azr::sim::StingrayDirector& S); FVector GrazeHold = FVector(0, 0, -1);      // azr.AnzuGraze：機頭朝幾度、抬幾度、撐到第幾秒
	 bool bAnzuJump = false; int32 AnzuPut = 0; void HasturTest(); void HasturFollow(); struct FTrail { azr::sim::Vector3 Pos, Fwd, Up, Right, Vel; azr::sim::Quaternion Quat; double Speed = 0; }; TArray<FTrail> Trail; bool bHasturJump = false; double Interference() const;      // 核爆和 Hastur 的干擾取大的
	UWorld* World = nullptr; TWeakObjectPtr<AAzrBoom> Boom; TWeakObjectPtr<AAzrArms> Arms; azr::ChaseCamera* Cam = nullptr; azr::RumbleMix* Shake = nullptr;
	TSharedPtr<azr::sim::TestPilot> Tester; TUniquePtr<azr::sim::Sim> Sim, Saved; EAzrFight SavedMode = EAzrFight::Free; TUniquePtr<azr::sim::RangeMode> Range; azr::CombatHud Hud; azr::HudGlitch Glitch; FKeys Keys; azr::V3 Track; FVector Eye = FVector::ZeroVector; const azr::AircraftState* Fly = nullptr;
	FAzrRadioVoice Talker; azr::sim::RadioSettings RadioSet; TUniquePtr<azr::sim::Radio> Radio, SavedRadio;      // 排隊的台詞記著 Sim 的東西：一定要排在 Sim 後面宣告（先刪），Sim 換掉之前先清
	struct FEnd { double idleAt = -1, banner = -1, fadeAt = -1, black = -1, fade = 2.5; } EndSeq, SavedEnd; azrcine::Camera CineCam; azrcine::CrashCamera CrashCam; bool bTook = false, bRepair = false, bPage = false; double SupplyAt = -1; bool bMoved = false; void StepResupply(azr::AircraftState& Air);
};
