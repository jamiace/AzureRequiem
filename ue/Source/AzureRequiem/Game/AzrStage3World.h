// 第三關地圖接到戰鬥模擬：地面高度、建築和橋的碰撞、打壞了要倒。整關只有這一個接口
//   用法（Game/AzrCombat 的 Reset）：任務是 D03 時，建 Sim 之前叫 FAzrStage3World::Open(World)；之後每走一步叫 Sync()。別的關叫 Close()
//   地圖本身（網格、材質、高度資料）在 AzrWeather/Ground/AzrStage3Actor，耐久和倒塌的規則在 Sim/AzrDestruct
#pragma once
#include "CoreMinimal.h"

class AAzrStage3Actor;
namespace azr { struct AircraftState; struct V3; namespace sim { class Sim; } }

class FAzrStage3World
{
public:
	/** 開地圖（第一關的島會拿掉）、登記 17 萬棟建築和可以打倒的橋段，把 Sim 看的地面換成這張。素材不在回傳 false */
	bool Open(UWorld* World);
	/** 把 Sim 看的地面還回原來那一份 */
	void Close();
	bool IsOpen() const { return Map.IsValid(); }
	/** 倒塌進度、燒黑程度有變的建築和橋段交給畫面 */
	void Sync(const azr::sim::Sim& Sim);
	/** 一棟、一段開始倒的那一下（bldCollapse 事件）：碎片和貼地的粉塵。爆炸和灰煙由 AzrHasturView 放 */
	void Fall(int32 Slot, const FVector& AtM);
	/** 玩家這一步的撞地：Floor＝腳下撞得到的最高面（含建築、橋、隧道的路面）；穿過建築時把飛機拉回撞到的那一點。傳回 true＝在隧道裡撞牆，已經彈回去了 */
	static double KeepCamera(azr::V3& P, const azr::V3& Plane, double Ground);      // 鏡頭在隧道裡就留在隧道裡，傳回該用的地面高度
	bool Hit(azr::sim::Sim& Sim, azr::AircraftState& Air, double Dt, double& Floor);
	/** 測試（-AzrStage3Test）：第 2 秒打一棟、一段橋、情人橋，第 6 秒看有沒有倒；順便驗穿過建築、隧道撞牆 */
	void Test(azr::sim::Sim& Sim, double Dt);

private:
	int32 Aim[3] = {-1, -1, -1};
	TWeakObjectPtr<AAzrStage3Actor> Map; TMap<int32, int32> Region; int32 Center = -1, Lovers = -1; class AAzrStage3Detail* Detail() const; mutable TWeakObjectPtr<AActor> Look; TFunction<double(double, double)> Was; bool bTook = false;      // Look＝會議中心、情人橋那一個
};
