// FAzrAnzuView：第二關 ANZU 的戰況 → 畫面。模型和發光的東西交給 AAzrAnzu，煙、火、爆炸、浪花交給 AAzrBoom。對照網頁 src/render/StingrayView.ts
//   接法（Game/AzrCombat）：Init 裡 Init()；Reset 裡 Reset()；Events() 每個事件叫 Event()；Draw() 每格叫 Draw()；Warm() 裡叫 Warm()。Sim 沒有 s2（第一、三關）時什麼都不畫
#pragma once
#include "CoreMinimal.h"
#include "UObject/StrongObjectPtr.h"
#include "Engine/TextureRenderTargetCube.h"
#include "Materials/MaterialInterface.h"
#include "AzrAnzu.h"
#include "Sim/AzrSim.h"
#include "Sim/AzrStingray.h"

class AAzrBoom;

class FAzrAnzuView
{
public:
	void Init(UWorld* World, AAzrBoom* InBoom, UTextureRenderTargetCube* Env);
	/** 這一關要不要 ANZU。不要時把模型、貼圖放掉（第一、三關用不到，約 40 MB），要的時候再載回來。只在讀取畫面後面叫；材質一直留著，載回來不用再編著色器。傳回真＝有載或有放 */
	bool Stock(bool bWant);
	void Reset();
	void Event(const azr::sim::SimEvent& E, azr::sim::Sim& Sim);
	/** ANZU 解體的那顆大火球由這裡自己畫（Sinking 的 Blast），AzrCombat 不要再畫廣域爆炸彈的火球 */
	bool OwnsBlast(const azr::sim::SimEvent& E, const azr::sim::Sim& Sim) const;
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
	void Beam(azr::sim::Sim& Sim, double Dt);
	void Sinking(azr::sim::Sim& Sim, double Dt);
	void Spray(azr::sim::Sim& Sim, double Dt, double SinceCrash);
	void Unveil(azr::sim::Sim& Sim, double Dt);
	void Lasers(azr::sim::Sim& Sim, double Dt, const FVector& EyeM);
	void Throw();
	void Spots(azr::sim::Sim& Sim, double Dt);
	TWeakObjectPtr<AAzrAnzu> Body; TWeakObjectPtr<AAzrBoom> Boom; FAnzuLook L; FVector Pos = FVector::ZeroVector, Vel = FVector::ZeroVector; FQuat Rot = FQuat::Identity, RotWas = FQuat::Identity, RotNow = FQuat::Identity; double RotT = -1, RotSpan = 1;
	TWeakObjectPtr<UWorld> Home; TWeakObjectPtr<UTextureRenderTargetCube> Sky; TArray<TStrongObjectPtr<UMaterialInterface>> Keep;
	TMap<int32, double> Lit;      // 每具引擎點著幾成：修好的那一刻慢慢點燃，不是一格就全亮
	TArray<int32> Variant; TArray<double> Burnt; TMap<int32, FVector> Last; TArray<FBit> Bits;
	double Open = -1, Sweep = 1, Rush = 0; TArray<FAnzuLook::FLaser> Shots; TMap<const void*, double> Hits; struct FBeamOn { FAnzuLook::FLaser Beam; double Born; }; TMap<const void*, FBeamOn> Live;      // 現形；雷射收掉的那一下、正在照的那幾道
	struct FLater { double At; FVector O; double Size; }; TArray<FLater> Later; bool bBoomed = false;      // 墜海大爆炸：排在後面的幾團
	double Char = 0, Charge = 0, Glow = 0, FlameK = 0, SmokeFade = 1, RepAcc = 0, ChgAcc = 0, SeaAcc = 0, SinkAcc = 0, TrailAcc = 0, BitAcc = 0, BurnAcc = 0, BurnSmoke = 0, BurnMp = 0, LocalAcc = 0; bool bSmokeHid = false;
	struct { bool bOn = false; FVector From, Dir; double FireAt = 0, EndAt = -1; } Shot; double LastTime = 0;
public:
	double Glare(double Now) const { const double A = Now - Shot.FireAt; return Shot.bOn && A >= 0 ? FMath::Exp(-A * 3.2) : 0; }      // 剛開火那一下多刺眼（1 → 0）
private:
};
