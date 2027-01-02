// AAzrF14：自己開的飛機。預設 F-14（導演給的可動模型），Wear() 換成其他七架；一次只載一架。舵面、機翼、噴口都只轉模型做好的關節：樞紐、轉軸、行程照模型，角度規則同網頁 aircraftRig.ts（Core/AzrPlanePath.h）。
//   素材不在 repo：tools/ue/f14/make_f14.py 產生 f14.bin＋貼圖，ue/Scripts/build_f14.py 匯進 /Game/AzrWeather/F14。說明 ue/docs/f14.md
//   開關：-AzrFly=@路線 後面加 -AzrFlyPlane=1；鏡頭 -AzrFlyCam="0:chase;18:side;30:front"（AzrPlanePath.h 的 CamByName）
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "Core/AzrPlanePath.h"
namespace azrw { struct FRigNode; }
#include "AzrF14Fx.h"
#include "AzrF14.generated.h"

class UMaterialInstanceDynamic;
class USceneCaptureComponent2D;
class USceneCaptureComponentCube;
class UStaticMesh;
class UStaticMeshComponent;
class UTextureRenderTarget2D;
class UTextureRenderTargetCube;

/** 飛機四周實景下一次在第幾格拍（GFrameCounter）：雲影圖那一格先不畫 */
extern uint64 GAzrEnvCapFrame;
/** 這一格已經另外畫過一張小圖了（azr.SmallDrawPace）：別的小圖讓到下一格 */
extern uint64 GAzrSmallFrame;
extern AZRWEATHER_API TAutoConsoleVariable<int32> CVarAzrSmallPace;

UCLASS()
class AZRWEATHER_API AAzrF14 : public AActor
{
	GENERATED_BODY()

public:
	AAzrF14();
	/** 載入網格、貼圖，組好關節；缺素材回傳 false */
	bool Build(const FString& Type = TEXT("F-14"));
	/** 換一架（"F-22"、"Su-57"…）：機身、關節、材質、噴口整組換，四周實景和火焰的材質沿用。缺素材回傳 false，原來那架留著 */
	bool Wear(const FString& Type);
	const FString& Worn() const { return Type; }
	/** 剛發射飛彈：F-35 的彈艙門開一下 */
	void Launched() { if (BayT > 1.25) BayT = 0; }
	/** 擺到這一刻的位置、姿態，轉所有舵面 */
	void Apply(const azrw::plane::PlaneState& S);
	/** 機鼻視角：藏起機身和火焰，煙和水花照畫（同網頁） */
	void SetNose(bool bOn);
	/** 這一格剛好突破音速（鏡頭震一下） */
	bool TakeBoom() { const bool b = Fx.bBoomed; Fx.bBoomed = false; return b; }
	/** 飛機四周的實景：爆炸的煙也用它當天光 */
	UTextureRenderTargetCube* Env() const { return EnvRT; }
	/** 後燃器、翼尖尾跡、水氣（鏡頭擺好以後才叫，看板要朝向鏡頭） */
	void UpdateFx(const azrw::plane::PlanePath& Path, double T, const FVector& CamCm, double Night) { Fx.Update(Path, T, CamCm, Night); }
	/** 這一刻各舵面實際轉了幾度（寫 fly_plane.csv，查舵面有沒有動用） */
	FString SurfaceCsv(bool bHeader) const;
	/** 編輯器：f14.bin → /Game/AzrWeather/F14/SM_F14_00…（傳回存了幾個）。給了 Prefix 就存成 Prefix00、Prefix01…（飛彈、標靶，build_arms.py） */
	UFUNCTION(BlueprintCallable, Category = "AzrWeather")
	static int32 SaveMeshes(const FString& BinPath, const FString& Prefix = TEXT(""));

	/** 其他飛機的機身材質（AzrPlanes.h）：光、天空、夜間月光跟自機同一組數字，一起給 */
	void AddGuest(UMaterialInstanceDynamic* M) { Guests.Add(M); SkyBound = -1; }

private:
	friend class AAzrPlanes;      // 僚機的 F-14 用同一份關節和網格
	struct FNode { const azrw::FRigNode* Rig = nullptr; FString Name; int32 Parent = -1; FVector Pos = FVector::ZeroVector; FQuat Rest = FQuat::Identity; FVector Axis = FVector::UpVector; azrw::plane::RigPart Part; double Deg = 0; TArray<int32> Mats; };
	struct FMat { FString Name, Tex; int32 Kind = 0; float Rough = 1, Opacity = 1; };
	static bool ReadBin(const FString& Path, TArray<FMat>& Mats, TArray<FNode>& Nodes, TFunction<void(int32, const TArray<FIntVector>&, const float*, int32, const uint32*, int32)> OnMesh);

	FVector PointAt(const azrw::plane::PlaneState& S, int32 Node, const FVector3f& Web) const;      // 某一刻，節點上的一點在世界哪裡（網頁座標公尺 → 公分）
	static double NodeDeg(const FNode& N, const azrw::plane::PlaneState& S);      // F-14
	static bool Turns(const FNode& N);
	double Angle(const FNode& N, const azrw::plane::PlaneState& S) const;      // 現在這架
	static bool ReadF14(TArray<FMat>& Mats, TArray<FNode>& Nodes);
	static UStaticMesh* MeshF14(int32 I);
	void Aim(const azrw::plane::PlaneState& S, int32 K, FVector& At, FVector& Aft) const;      // 向量噴嘴：火焰跟著噴口轉
	FString Type;
	float Metal = .75f; double HalfSpan = 0, Slow[3] = {}, BayT = 1e9;      // Slow：噴嘴跟得比舵面慢（俯仰、滾轉、偏航）；BayT：發射後幾秒
	TArray<FNode> Nodes;
	TArray<FMat> Mats;
	UPROPERTY() TObjectPtr<USceneComponent> Root;
	UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> Parts;
	UPROPERTY() TArray<TObjectPtr<UMaterialInstanceDynamic>> Mids;
	UPROPERTY() TArray<TObjectPtr<UMaterialInstanceDynamic>> Guests;
	UPROPERTY() TObjectPtr<USceneCaptureComponentCube> EnvCap;
	UPROPERTY() TObjectPtr<UTextureRenderTargetCube> EnvRT;
	UPROPERTY() TObjectPtr<USceneCaptureComponent2D> EnvFaceCap;
	UPROPERTY() TObjectPtr<UTextureRenderTarget2D> EnvFaceRT;
public:
	static int32 EnvBurst;      // 設成 1：下一格六面一次拍滿（震盪束開砲）。平常一格拍一面，四周突然變亮時機身會先全黑、再一塊一塊亮（1/1 遊戲電腦）
private:
	void StepEnv(const FVector& At);      // 四周實景每格更新一面
	bool bEnvFresh = true, bEnvWarmed = false;      // 換位置後還沒清掉舊的混色；開場那 60 格拍滿過沒有
	int32 EnvFace = -1, EnvWarm = 0, EnvStep = 0, EnvDense = 0;      // EnvDense：四周變得快，還要密集拍幾格
	TSharedPtr<struct FAzrEnvHistory, ESPMode::ThreadSafe> EnvHistory;
	bool bNoTransVolume = false;
	uint64 EnvFrame = 0;
	FVector EnvAt = FVector(1e12), EnvSun = FVector::ZeroVector;
	void WarmShade();      // 讀取時把飛機影子會用到的幾種著色器都畫過
	UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> ShadeWarm;
	FAzrF14Fx Fx;
	bool bNightMoon = false;
	double NozzleSet = -1;
	int32 SkyBound = -1;      // 機身材質讀的是第幾次換上的雲（雲把太陽的倒影散開要讀同一片雲）
	int32 WxSky = -1;      // 上次算的時候是第幾份天空
	double WxC = -1, WxS = 0, WxT = 0;      // 多雲、陰雨各幾成（換天氣時照天氣轉換的秒數漸變），上次算的時間
	int32 ApplyCount = 0;
};
