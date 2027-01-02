// AAzrAnzu：第二關 ANZU 的模型和身上的畫面（受損、迷彩、尾焰、震盪束、CIWS 雷射、雲頂尾流、墜落的碎片）。只管畫，狀態由 Game/AzrAnzuView 每格給
//   模型：tools/ue/anzu/make_anzu.py；網格和材質：ue/Scripts/build_anzu.py。可動的只有 12 座防空砲，繞模型節點自己的 Z 軸轉（和網頁版同一條規則）
//   煙、火、爆炸走 AAzrBoom，不在這裡。長度一律公尺，引擎的軸（北、東、上）
#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "AzrAnzu.generated.h"

class UInstancedStaticMeshComponent;
class UMaterialInstanceDynamic;
class UPointLightComponent;
class UProceduralMeshComponent;
class UStaticMesh;
class UStaticMeshComponent;
class UTexture2D;
class UTextureRenderTargetCube;

/** 一格的樣子 */
struct FAnzuLook
{
	bool bShow = false;                    // 整架要不要畫
	FTransform Body;                       // 位置（公尺）和姿態
	double VeilFar = 1;                    // 隱身在空戰距離看得見的那一層（深色玻璃、冷光輪廓）幾成；登場演出是 0：現形以前只剩折射，畫面上幾乎看不到牠
	double Show = 1, Cloak = 0;            // 看得到幾成；迷彩折射多強（0＝不畫）
	double Open = 1, Sweep = 1, Rush = 0, Heal = -1;      // 現形幾成；1＝從機首掃到機尾、0＝零星幾片；這一刻變化多快（0～1）；奈米修復走到幾成（−1＝沒在修）
	double Time = 0;
	FVector4 State = FVector4(0, 0, 0, 0); // 戰損、焦黑（0～2）、修復的藍光、充能的藍光
	TArray<bool> Seen;                     // 每個零件（不含本體）要不要畫
	TArray<double> Yaw;                    // 防空砲轉了多少（弧度，網頁的方向）
	TArray<double> Flame;                  // 每個引擎的尾焰幾成
	struct FSpot { FVector4f At, Look; }; TArray<FSpot> Spots;      // 燒焦的地方（網頁的機體座標）
	struct FWakePoint { FVector2D At, Dir; double Age, K, Z; }; TArray<FWakePoint> Wake; double WakeHull = 495;
	struct FBeam { FVector From = FVector::ZeroVector, Dir = FVector::ForwardVector; double K = 0, Radius = 1, Length = 1, Age = 0, Charge = 0, Sea = 0; } Beam;      // Sea＝沿光束多遠碰到海面（m，0＝沒碰到）。      // K＝光束剩幾成（0＝沒射）；Charge＝充能幾成（還沒射的時候），那時 From 是出口
	struct FLaser { FVector From, To; double K, R = 2, Seed = 0; bool bFlare = false; }; TArray<FLaser> Lasers;
	struct FLight { FVector At; double Candela, Range; FVector Dir = FVector::UpVector; double Len = 0, R = 0; }; TArray<FLight> Lights;      // 震盪束的光，最多 4 盞。Len＝0 是一顆球狀的光（充能）；大於 0 是一段發光圓柱：At 中心、Dir 方向、Len 長、R 半徑（公尺），Candela 是整段加起來
	struct FBit { int32 Kind; FTransform At; FVector3f Colour; }; TArray<FBit> Bits;
};

UCLASS()
class AZRWEATHER_API AAzrAnzu : public AActor
{
	GENERATED_BODY()

public:
	AAzrAnzu();
	/** 缺素材回傳 false：照樣能打，只是看不到 */
	bool Build(UTextureRenderTargetCube* Env);
	void Draw(const FAnzuLook& L, double White);
	/** 讀取時：在鏡頭前面照原來大小先畫一份 */
	void Warm(const FVector& EyeCm, const FVector& Ahead, double White);
	/** 每個零件：種類、在機身哪裡（公尺，引擎的軸）、原本的轉向 */
	struct FPartInfo { FName Kind; FVector Pos; FQuat Rest; };
	static const TArray<FPartInfo>& Parts();

private:
	UStaticMeshComponent* Piece(int32 Mesh, USceneComponent* To, bool bGlow);
	UMaterialInstanceDynamic* Glow(int32 Kind);
	void Shine(UStaticMeshComponent* C, UMaterialInstanceDynamic* M, const FVector& AtM, const FQuat& Q, const FVector& Scale, const FVector4& A);
	void DrawWake(const FAnzuLook& L);
	void DrawBeam(const FAnzuLook& L);
	UPROPERTY() TArray<TObjectPtr<UStaticMesh>> Meshes;
	UPROPERTY() TArray<TObjectPtr<UMaterialInstanceDynamic>> Skins;
	UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> Solid;      // 0＝本體，其他是零件
	UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> Veil;       // 同一組網格，只畫迷彩的折射
	UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> Front;      // 同一組網格，只寫自訂深度給迷彩讀
	UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> Shock;      // 光束、充能的光球、射出時的震波：各一個方塊（AzrShock.ush）
	UPROPERTY() TArray<TObjectPtr<UMaterialInstanceDynamic>> ShockMat;
	UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> Shiny;      // 雷射 8、尾焰 16
	UPROPERTY() TArray<TObjectPtr<UMaterialInstanceDynamic>> ShinyMat;
	UPROPERTY() TArray<TObjectPtr<UInstancedStaticMeshComponent>> Bits;
	UPROPERTY() TArray<TObjectPtr<UPointLightComponent>> Lamps;
	UPROPERTY() TObjectPtr<UProceduralMeshComponent> Wake;
	UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> WakeMat;
	UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> VeilMat;
	UPROPERTY() TObjectPtr<UTexture2D> Spots;
	UPROPERTY() TObjectPtr<UMaterialInterface> FxMat;
	FVector4 Span = FVector4(-100, 300, 0, 0);      // 網頁的 z：機首在哪、機身多長
	TArray<int32> PartMesh, Engines; TArray<FAnzuLook::FSpot> Was;
};
