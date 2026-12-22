// AAzrShotRunner：命令列 -AzrShots=<清單> 的自動截圖（格式見 Core/AzrShotList.h）。逐張：套預設、時刻、雲時鐘固定、機位
//   → 等雲與光線穩定（格數＋秒數都要到）→ 截圖 → 等檔案寫出 → 下一張；全部拍完寫 shots_result.json 並結束程式。
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "Core/AzrShotList.h"
#include "AzrShotRunner.generated.h"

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
	enum class EStage : uint8 { Start, Settle, WaitFile, Done };
	void BeginShot();
	void Finish();

	azrw::ShotList List;
	FString OutDir;
	int32 Index = 0;
	EStage Stage = EStage::Start;
	int32 Frames = 0;
	double StageStart = 0;
	FString CurrentPath;
	TArray<FString> Results;      // 每張的結果（JSON 片段）
	int32 Failed = 0;
};
