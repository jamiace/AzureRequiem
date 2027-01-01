// FAzrHasturView：第三關的戰況 → 畫面：Hastur 的電漿殼、脈衝音爆、雷射、視覺干擾的偏黃、建築倒塌的爆炸和煙。對照網頁 src/render/GameView.ts、src/main.ts 的 m3Emp
//   機身由 AAzrPlanes 畫（種類 UFO-NULL＝無人機模型 × 2.1，網頁版的暫代造型；模型本身沒有可動的部位），倒塌的形狀和碎片在 AAzrStage3Detail，這裡只放爆炸和煙
//   接法（Game/AzrCombat）：Init()；Reset()；Events() 每個事件叫 Event()；Draw() 每格叫 Draw()；Warm() 裡叫 Warm()。Sim 沒有 m3（第一、二關）時什麼都不畫
#pragma once
#include "CoreMinimal.h"
#include "AzrHasturFx.h"
#include "Sim/AzrSim.h"
#include "Sim/AzrHastur.h"

class AAzrBoom;
class AAzrPlanes;

class FAzrHasturView
{
public:
	/** 要在 Sky 開始 Reserve 之前叫：多登記一種飛機 */
	void Init(UWorld* World, AAzrBoom* InBoom, AAzrPlanes* InSky);
	void Reset(const azr::sim::Sim& Sim);
	void Event(const azr::sim::SimEvent& E, azr::sim::Sim& Sim);
	/** Body：這一格機身畫在哪（公尺），沒畫就是空的；Dt：這一格幾秒，暫停是 0；bNuke：核爆正在調整個畫面的顏色，這裡不搶 */
	void Draw(azr::sim::Sim& Sim, const FTransform* Body, double Back, double Dt, const FVector& EyeM, bool bNuke);
	void Warm(const FVector& EyeCm, const FVector& Ahead) { if (Fx.IsValid()) Fx->Warm(EyeCm, Ahead); }
	/** 這一刻的干擾有多重（0～1）：抬頭顯示歪掉、無線電雜訊（main.ts m3Emp） */
	static double Jam(const azr::sim::Sim& Sim);

private:
	struct FFall { FVector P; double Size = 1, T = 0; };
	void Collapse(const FVector& At, double Size);
	void Smoke(double Dt);
	TWeakObjectPtr<AAzrHasturFx> Fx; TWeakObjectPtr<AAzrBoom> Boom; TWeakObjectPtr<AAzrPlanes> Sky; TArray<FFall> Falls; double K = 0, T = 0; bool bType = false;
};
