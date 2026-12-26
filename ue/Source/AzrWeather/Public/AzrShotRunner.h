// AAzrShotRunner：命令列 -AzrShots=<清單> 的自動截圖（格式見 Core/AzrShotList.h）。逐張：套預設、時刻、曝光（預設固定 EV100）、
//   雲時鐘與海面時間固定、機位（鏡頭切換：不沿用上一張的 TSR 歷史）→ 等雲與光線穩定（格數＋秒數都要到）且著色器編譯、PSO 預編譯、
//   貼圖串流都做完（最多 max_wait_seconds）→ 截圖 → 等檔案完整寫出（PNG 結尾 IEND、大小連續兩次不變）→ 下一張；
//   全部拍完寫 shots_result.json（每張實際等了多久、等了什麼）並結束程式。
// 自動飛行 -AzrFly=<起始 ft>,<結束 ft>,<秒>,<俯仰>,<方位>,<水平 m/s>[,<起點北 ft>,<起點東 ft>]：空拍機等速爬升，每格時間寫 fly_frames.csv；
//   路線檔加 -AzrFlyPlane=1：放進 F-14（AzrF14.h）。
//   加 -AzrFlyDump 每格存一張 fly_00000.png（要搭配 -UseFixedTimeStep -FPS=60，存檔再慢動作也是 60 fps）；-AzrPreset=<預設> 選天氣（沒寫＝clear）。
#pragma once

#include "CoreMinimal.h"
#include "Containers/StaticArray.h"
#include "GameFramework/Actor.h"
#include "Core/AzrPlanePath.h"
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
	enum class EStage : uint8 { Start, Settle, WaitFile, Sequence, SequenceFlush, FlySettle, Fly, FlyFlush, PerfHold, PerfRun, Watch, Done };
	void BeginShot();
	void Finish();
	/** 還在進行的著色器編譯工作數、PSO 預編譯數、想串流的貼圖數 */
	void PendingWork(int32& OutShaders, int32& OutPso, int32& OutStreaming) const;
	/** 檔案寫完了嗎（PNG 結尾 IEND，且大小和上次查的一樣） */
	bool FileComplete();
	bool InitFly(const FString& Arg);
	void TickFly(float DeltaSeconds);
	void PlaceFly(double T);
	// 飛行量測 -AzrPerf=@設定檔（AzrShotPerf.cpp）
	struct FPerfSet { FString Name; TArray<FString> Cmds; };
	struct FPerfPass { int32 Set = 0, Round = -1, Try = 0; FString Why; double WaitSec = 0; TArray<double> Ms, Gpu; };      // Round -1＝暖機；Why 有字＝作廢
	bool InitPerf(const FString& Arg);
	void StartPerfHold();
	void TickPerf(float DeltaSeconds);
	void SavePerf();
	TArray<FPerfSet> PerfSets;
	TArray<FPerfPass> PerfQueue;
	int32 PerfPass = 0, PerfRounds = 4;
	double PerfSkip = 4.0;
	uint32 PerfPso = 0;
	bool bPerf = false, bPerfCsv = true, bPerfTiming = false;
	FString PerfFrames;
	AAzrDronePawn* FindDrone() const;
	/** 還原上一張改過的參數與主控台變數，再套這一張的 */
	void ApplyOverrides(const azrw::ShotSpec& S);
	/** 算圖解析度與視窗大小分開：視窗留在 -WinX／-WinY／-ResX／-ResY 的位置，畫面以這個解析度算 */
	void SetRenderSize(int32 X, int32 Y);
	/** 下一次截圖改成 JPG，壓縮與寫檔在背景執行緒做（連續存圖用） */
	void RequestJpg(const FString& Path);
	void NextShot();
	/** -AzrShotWatch：拍完不關，等 <清單>.go 出現就照它做（tex／exec／quit），重讀清單再拍 → 改著色器不用重開 */
	void TickWatch(double Now);
	FString ListPath;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

	azrw::ShotList List;
	FString OutDir;
	int32 Index = 0;
	EStage Stage = EStage::Start;
	int32 Frames = 0;
	double StageStart = 0;
	FString CurrentPath;
	TArray<FString> Results;      // 每張的結果（JSON 片段）
	int32 Failed = 0;
	// 這一張的等待紀錄（寫進 shots_result.json）
	double ShotStart = 0, ReadyAt = 0, CaptureAt = 0;
	double ChangeT = -1;      // 清單的 change_*：開始換天氣之後過了幾秒；-1＝還沒開始
	bool bChangeHourDone = false;
	int32 SettleFramesDone = 0, ShadersAtStart = 0, PsoAtStart = 0, StreamingAtStart = 0, ReadyFrames = 0;
	int32 AfterReadyFrames = 30;      // -AzrAfterReady=N：著色器、貼圖都好了之後每張再等幾格；預設 30 不變，雲端用 CPU 算圖（一格十幾秒）時改小，換時刻的那幾張在拍照單寫大一點的 settle_frames
	int32 AlignFrames = 0;       // -AzrAlign=N：可重現拍攝。穩定後等到格數是 N 的倍數才清掉畫面歷史，再固定 AlignHold 格後拍（抖動、雜訊的相位每次一樣）；0＝關
	int32 AlignHold = 128;       // -AzrAlignHold=
	int32 AlignCount = -1;       // ≥ 0：對齊之後過了幾格
	bool bWaitTimedOut = false;
	int64 LastFileSize = -1;

	TArray<double> FlyArgs;      // 順序同 -AzrFly
	TArray<TStaticArray<double, 9>> FlyPath;      // -AzrFly=@檔案：秒、北 m、東 m、高 m、方位、俯仰、傾斜、時刻、[垂直視角]（tools/ue/sky_world/flight_path.py 產生）
	FString FlyPreset;
	azrw::plane::PlanePath PlanePath;      // -AzrFlyPlane=1 才有
	std::vector<azrw::plane::CamKey> PlaneCams;
	UPROPERTY() TObjectPtr<class AAzrF14> Jet;
	FString PlaneCsv;
	bool bFlyDump = false;
	bool bFlyWeatherDone = false;      // -AzrFlyWeather=天氣@秒 已經切過
	int32 FlyEvery = 1;      // -AzrFlyEvery=n：每 n 格存一張圖（長時間錄影用）
	double FlyTime = 0;
	double FlyLastReal = 0;
	FString FlyCsv;

	void RestoreArt();
	void ApplyArt(const azrw::ShotSpec& S);
	TMap<FString, double> SavedProps;      // 這一張改過的元件屬性的原值
	UPROPERTY(Transient) TObjectPtr<class UMaterialInterface> OrigCloudMat;
	UPROPERTY(Transient) TObjectPtr<AActor> HvActor;      // 小樣 B 的 SVT 雲
	TMap<FString, FString> SavedCvars;      // 這一輪改過的主控台變數的原值
	bool bParamsDirty = false;
	int32 SeqFrame = 0;
	double GpuMsSum = 0;
	int32 GpuMsCount = 0;
	FDelegateHandle JpgHandle;
};
