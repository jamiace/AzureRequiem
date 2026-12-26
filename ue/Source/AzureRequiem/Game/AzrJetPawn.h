// AAzrJetPawn：自己操控的 F-14，在同一片固定立體雲裡自由飛，不限航線。命令列加 -AzrJet 就換成它。
//   飛行、輸入、鏡頭全部是網頁版搬過來的（Flight/、Input/），這裡只接線，不放手感數值
//   飛行模型固定每秒 60 步，畫面在前後兩步之間取中間，所以畫面張數多少手感都一樣
//   -AzrJetStart=北,東,高,方位（公尺、度）指定起點；-AzrJetHour=時刻
#pragma once

#include "CoreMinimal.h"
#include "AzrDronePawn.h"
#include "AzrF14.h"
#include "Flight/AzrCameraCore.h"
#include "Input/AzrInputCore.h"
#include "AzrJetPawn.generated.h"

UCLASS()
class AZUREREQUIEM_API AAzrJetPawn : public AAzrDronePawn
{
	GENERATED_BODY()

public:
	AAzrJetPawn();
	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;

private:
	void Respawn(bool bRandom);
	void ReadKeys(float Dt);
	/** 開場等著色器準備好才起飛；回傳 true＝還在等 */
	bool Waiting();
	/** 雲一律算 1080 條線（和錄影同樣多的點），視窗更大時由 TSR 放大到滿 */
	void FitResolution();
	double GroundAt(double NorthM, double EastM) const;

	UPROPERTY() TObjectPtr<AAzrF14> Jet;
	azr::AircraftState Air;
	azr::AircraftDef Def;
	azr::FlightCommon Common;
	azr::CameraDef CamDef;
	azr::ChaseCamera Chase;
	azr::FlightInputProcessor Input;
	azr::RawFlightInput Raw;
	azrw::plane::PlanePath Path;
	FVector4d Start = FVector4d(-4064.0, 5298.0, 1500.0, 90.0);      // 北、東、高（m）、方位【提案】
	double Acc = 0, LookX = 0, LookY = 0;
	bool bPaused = false, bReady = false;
	int32 WaitFrames = 0;
	double WaitStart = 0, EscUntil = 0;
	FIntPoint LastView = FIntPoint(0, 0);
};
