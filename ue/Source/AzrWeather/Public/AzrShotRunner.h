// AAzrShotRunner：命令列 -AzrShots=<清單> 的自動截圖（格式見 Core/AzrShotList.h）。逐張：套預設、時刻、雲時鐘固定、機位
//   → 等雲與光線穩定（格數＋秒數都要到）→ 截圖 → 等檔案寫出 → 下一張；全部拍完寫 shots_result.json 並結束程式。
// 自動飛行 -AzrFly=<起始 ft>,<結束 ft>,<秒>,<俯仰>,<方位>,<水平 m/s>[,<起點北 ft>,<起點東 ft>]：空拍機等速爬升，每格時間寫 fly_frames.csv；
//   加 -AzrFlyDump 每格存一張 fly_00000.png（要搭配 -UseFixedTimeStep -FPS=60，存檔再慢動作也是 60 fps）；-AzrPreset=<預設> 選天氣（沒寫＝clear）。
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "Core/AzrShotList.h"
#include "AzrShotRunner.generated.h"

class AAzrDronePawn;

UCLASS()
class AZRWEATHER_API AAzrShotRunner : public AActor
{
	GENERATED_BODY()

public:
	AAzrShotRunner();
	/** 解析命令列；沒有 -AzrShots 回傳 false。成功時之後每格自己跑 */
	bool InitFromCommandLine();
	virtual void Tick(float DeltaSeconds) override;

private:
	enum class EStage : uint8 { Start, Settle, WaitFile, FlySettle, Fly, FlyFlush, Done };
	void BeginShot();
	void Finish();
	bool InitFly(const FString& Arg);
	void TickFly(float DeltaSeconds);
	void PlaceFly(double T);
	AAzrDronePawn* FindDrone() const;

	azrw::ShotList List;
	FString OutDir;
	int32 Index = 0;
	EStage Stage = EStage::Start;
	int32 Frames = 0;
	double StageStart = 0;
	FString CurrentPath;
	TArray<FString> Results;      // 每張的結果（JSON 片段）
	int32 Failed = 0;

	TArray<double> FlyArgs;      // 順序同 -AzrFly
	FString FlyPreset;
	bool bFlyDump = false;
	double FlyTime = 0;
	double FlyLastReal = 0;
	FString FlyCsv;
};
