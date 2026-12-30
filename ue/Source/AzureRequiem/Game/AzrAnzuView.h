// FAzrAnzuView：第二關 ANZU 的戰況 → 畫面。模型和發光的東西交給 AAzrAnzu，煙、火、爆炸、浪花交給 AAzrBoom。對照網頁 src/render/StingrayView.ts
//   接法（Game/AzrCombat）：Init 裡 Init()；Reset 裡 Reset()；Events() 每個事件叫 Event()；Draw() 每格叫 Draw()；Warm() 裡叫 Warm()。Sim 沒有 s2（第一、三關）時什麼都不畫
#pragma once
#include "CoreMinimal.h"
#include "AzrAnzu.h"
#include "Sim/AzrSim.h"
#include "Sim/AzrStingray.h"

class AAzrBoom;
class UTextureRenderTargetCube;

class FAzrAnzuView
{
public:
	void Init(UWorld* World, AAzrBoom* InBoom, UTextureRenderTargetCube* Env);
	void Reset();
	void Event(const azr::sim::SimEvent& E, azr::sim::Sim& Sim);
	/** Back：畫的時刻比最後一步早幾秒（0 或負的）；Dt：這一格幾秒，暫停是 0 */
	void Draw(azr::sim::Sim& Sim, double Back, double Dt, const FVector& EyeM, double White);
	void Warm(const FVector& EyeCm, const FVector& Ahead, double White) { if (Body.IsValid()) Body->Warm(EyeCm, Ahead, White); }
	bool Ready() const { return Body.IsValid(); }

private:
	struct FBit { FVector P, V, Spin, Scale; FRotator R; double S, T = 0, Life; int32 K; FVector3f Colour; };
	FVector At(const FVector& Local) const { return Pos + Rot.RotateVector(Local); }      // 機體座標（引擎的軸）→ 世界
	void Turrets(azr::sim::Sim& Sim, double Dt);
	void Trail(azr::sim::Sim& Sim, double Dt);
	void DamageTrail(int32 I, bool bCore, bool bBig, const FVector& Cur, double Dt, bool bHeavy, double Severity, bool bBurst, const FVector* Heading);
	void Engines(azr::sim::Sim& Sim, double Dt);
	void Beam(azr::sim::Sim& Sim);
	void Sinking(azr::sim::Sim& Sim, double Dt);
	void Spray(azr::sim::Sim& Sim, double Dt, double SinceCrash);
	void Throw();
	void Spots(azr::sim::Sim& Sim, double Dt);
	TWeakObjectPtr<AAzrAnzu> Body; TWeakObjectPtr<AAzrBoom> Boom; FAnzuLook L; FVector Pos = FVector::ZeroVector, Vel = FVector::ZeroVector; FQuat Rot = FQuat::Identity;
	TArray<int32> Variant; TArray<double> Burnt; TMap<int32, FVector> Last; TArray<FBit> Bits;
	double Char = 0, Charge = 0, Glow = 0, FlameK = 0, SmokeFade = 1, RepAcc = 0, ChgAcc = 0, SinkAcc = 0, TrailAcc = 0, BitAcc = 0, BurnAcc = 0, BurnSmoke = 0, BurnMp = 0, LocalAcc = 0; bool bSmokeHid = false;
	struct { bool bOn = false; FVector From, Dir; double FireAt = 0, EndAt = -1; } Shot; double LastTime = 0;
};
