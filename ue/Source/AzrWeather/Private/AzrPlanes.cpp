// AAzrPlanes 實作
#include "AzrPlanes.h"
#include "AzrF14.h"
#include "AzrPrewarm.h"
#include "AzrTone.h"
#include "AzrWeatherDirector.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/TextureRenderTargetCube.h"
#include "Materials/MaterialInstanceDynamic.h"

using namespace azrw::plane;

namespace
{
struct FRigNode { const char* Name; int32 Parent; float Pos[3], Axis[3], Pitch, Push, Roll, Yaw; bool bNozzle; int32 bMesh; };
struct FRig { const char *Type, *File; TArray<FRigNode> Nodes; struct FTip { int32 Node; float At[3]; }; TArray<FTip> Tips; struct FNoz { float At[3], R; }; TArray<FNoz> Noz; float Metal, Rough; TArray<float> Mats; };
const TArray<FRig>& Rigs()
{
	static const TArray<FRig> R = {
#include "AzrPlaneRig.inc"
	};
	return R;
}
const TCHAR* const WarmPlanes = TEXT("敵機和僚機的模型");
constexpr double Rad = UE_DOUBLE_PI / 180;
FVector V(const float (&A)[3]) { return FVector(A[0], A[1], A[2]); }
FVector3f Web(const float (&A)[3]) { return FVector3f(A[1], A[2], -A[0]); }      // 引擎的軸 → 網頁座標（FAzrF14Fx 用的）
FQuat Facing(const PlaneState& S) { return FRotationMatrix::MakeFromXZ(FVector(S.fwd.x, S.fwd.y, S.fwd.z), FVector(S.up.x, S.up.y, S.up.z)).ToQuat(); }
}  // namespace

AAzrPlanes::AAzrPlanes()
{
	PrimaryActorTick.bCanEverTick = false;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root")); RootComponent->SetMobility(EComponentMobility::Movable);
}

bool AAzrPlanes::Build(AAzrF14* InLead)
{
	Lead = InLead; if (!InLead) return false;
	UMaterialInterface* Skin = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Planes/M_AzrPlane.M_AzrPlane")), *Glass = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/F14/M_AzrF14Glass.M_AzrF14Glass")); if (!Skin || !Glass) return false;
	const auto Mat = [&](UMaterialInterface* M, UTexture* Base, float Metal, float Rough, float Alpha)
	{
		UMaterialInstanceDynamic* D = UMaterialInstanceDynamic::Create(M, this); D->SetTextureParameterValue(TEXT("Env"), InLead->Env()); if (Base) D->SetTextureParameterValue(TEXT("Base"), Base);
		if (M == Glass) D->SetScalarParameterValue(TEXT("GlassAlpha"), Alpha); else { D->SetScalarParameterValue(TEXT("Metal"), Metal); D->SetScalarParameterValue(TEXT("Rough"), Rough); D->SetScalarParameterValue(TEXT("Coat"), .8075f); D->SetScalarParameterValue(TEXT("CoatRough"), .07f); }
		InLead->AddGuest(D); Keep.Add(D); return D;
	};
	for (const FRig& R : Rigs())
	{
		if (FCStringAnsi::Strcmp(R.Type, "F-14") == 0) continue;      // 用自機那份
		FType T; const FString File = R.File; UTexture2D* Tex = LoadObject<UTexture2D>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Planes/T_Plane_%s.T_Plane_%s"), *File, *File)); if (!Tex) return false;
		for (int32 I = 0; I < R.Mats.Num(); I++) T.Mats.Add(I == 0 ? Mat(Skin, Tex, R.Metal, R.Rough, 1) : Mat(Glass, Tex, 0, 0, R.Mats[I]));
		for (int32 I = 0; I < R.Nodes.Num(); I++)
		{
			const FRigNode& N = R.Nodes[I]; FJoint J; J.Name = N.Name; J.Parent = N.Parent; J.Pos = V(N.Pos) * 100; J.Axis = V(N.Axis).GetSafeNormal(); J.Pitch = N.Pitch; J.Push = N.Push; J.Roll = N.Roll; J.Yaw = N.Yaw; J.bNozzle = N.bNozzle; J.bMesh = N.bMesh != 0; T.Joints.Add(J);
			UStaticMesh* M = nullptr; TArray<int32> Slots;
			if (J.bMesh)
			{
				const FString Nm = FString::Printf(TEXT("SM_%s_%02d"), *File, I); M = LoadObject<UStaticMesh>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Planes/%s.%s"), *Nm, *Nm)); if (!M) return false; Keep.Add(M);
				int32 G = 0; for (const FStaticMaterial& S : M->GetStaticMaterials()) Slots.Add(S.MaterialSlotName.ToString().StartsWith(TEXT("glass")) ? FMath::Min(1 + G++, T.Mats.Num() - 1) : 0);
			}
			T.Meshes.Add(M); T.Slots.Add(Slots);
		}
		for (const auto& P : R.Tips) T.Tips.Add({P.Node, Web(P.At)});
		for (const auto& Z : R.Noz) { T.Noz.Add(Web(Z.At)); T.NozR = Z.R; }
		Types.Add(R.Type, MoveTemp(T));
	}
	{
		FType T; for (const AAzrF14::FMat& M : InLead->Mats) { const FString Path = FString(TEXT("/Game/AzrWeather/F14/")) + M.Tex + TEXT(".") + M.Tex; T.Mats.Add(Mat(M.Kind == 1 ? Glass : Skin, LoadObject<UTexture2D>(nullptr, *Path), .75f, .42f, M.Opacity)); }
		for (int32 I = 0; I < InLead->Nodes.Num(); I++)
		{
			const AAzrF14::FNode& N = InLead->Nodes[I]; FJoint J{}; J.Name = N.Name; J.Parent = N.Parent; J.Pos = N.Pos; J.Rest = N.Rest; J.Axis = N.Axis; J.Lead = I; J.bMesh = N.Mats.Num() > 0; T.Joints.Add(J);
			UStaticMesh* M = InLead->Parts[I]->GetStaticMesh(); T.Meshes.Add(M); T.Slots.Add(N.Mats);
		}
		T.Tips = InLead->Fx.TipAt; T.Noz = InLead->Fx.NozAt; T.NozR = InLead->Fx.NozRad; Types.Add(TEXT("F-14"), MoveTemp(T));
	}
	FAzrPrewarm::Get().Add(WarmPlanes); return true;
}

AAzrPlanes::FPlane* AAzrPlanes::Take(int32 Id, const FString& Type)
{
	const FType* T = Types.Find(Type); if (!T) return nullptr; FPlane* Free = nullptr;
	for (TUniquePtr<FPlane>& P : Planes) { if (P->Id == Id && P->Type == Type) { P->Seen = Mark; return P.Get(); } if (P->Id < 0 && P->Type == Type) Free = P.Get(); }
	if (!Free)
	{
		Free = Planes.Add_GetRef(MakeUnique<FPlane>()).Get(); FPlane& P = *Free; P.Type = Type; P.Root = NewObject<USceneComponent>(this); P.Root->SetMobility(EComponentMobility::Movable); P.Root->SetupAttachment(RootComponent); P.Root->RegisterComponent();
		for (int32 I = 0; I < T->Joints.Num(); I++)
		{
			const FJoint& J = T->Joints[I]; UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this); C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(J.Parent >= 0 ? static_cast<USceneComponent*>(P.Parts[J.Parent]) : P.Root); C->SetRelativeLocationAndRotation(J.Pos, J.Rest);
			if (UStaticMesh* M = T->Meshes[I]) { C->SetStaticMesh(M); for (int32 K = 0; K < T->Slots[I].Num(); K++) C->SetMaterial(K, T->Mats[T->Slots[I][K]]); }
			C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->SetCastShadow(true); C->bLightAttachmentsAsGroup = I == 0; C->bVisibleInReflectionCaptures = false; C->bVisibleInRealTimeSkyCaptures = false; C->bAffectDistanceFieldLighting = false; C->bAffectDynamicIndirectLighting = false;
			C->RegisterComponent(); P.Parts.Add(C); P.Deg.Add(1e9);
		}
		P.Fx.bOther = true; P.Fx.NozAt = T->Noz; P.Fx.NozRad = T->NozR * T->Scale; P.Fx.TipAt = T->Tips; P.Fx.PointAt = [this, &P, T](const PlaneState& S, int32 N, const FVector3f& At) { return PointAt(P, *T, S, N, At); }; P.Fx.Build(this, Lead->Env());
	}
	Free->Id = Id; Free->Seen = Mark; for (double& X : Free->Tv) X = 0; Free->Root->SetVisibility(true, true); return Free;
}

bool AAzrPlanes::Reserve(const FString& Type, int32 N)
{
	if (!Types.Contains(Type)) return false;
	Begin(); for (int32 I = 0; I < N; I++) Take(2000000 + I, Type); Begin(); End(); return true;
}

bool AAzrPlanes::Scaled(const FString& Type, const FString& From, double Scale, double NozR)
{
	const FType* F = Types.Find(From); if (!F || !Planes.IsEmpty()) return false;      // 做好的飛機記著 Types 裡的位置，之後再加會搬家
	FType T = *F; T.Scale = Scale; T.NozR = NozR; Types.Add(Type, MoveTemp(T)); return true;
}

double AAzrPlanes::Deg(const FJoint& J, const PlaneState& S) { return (S.pitch >= 0 ? S.pitch * J.Pitch : -S.pitch * J.Push) + S.roll * J.Roll + S.yaw * J.Yaw; }

/** 舵面只繞模型自己的樞紐和轉軸轉；引擎的軸是左手系，轉的方向和網頁相反 */
void AAzrPlanes::Pose(FPlane& P, const FType& T, const PlaneState& S)
{
	for (int32 I = 0; I < T.Joints.Num(); I++)
	{
		const FJoint& J = T.Joints[I]; double D = 0;
		if (J.Lead >= 0) { const AAzrF14::FNode& N = Lead->Nodes[J.Lead]; if (N.Part.role < 1 || N.Part.role > 7) continue; D = AAzrF14::NodeDeg(N, S); }
		else if (J.bNozzle)      // Su-57 的噴嘴：上下（拉桿 18 度、滾轉時左右差 10 度，合計最多 20）和左右 15 度，跟得比舵面慢（models.ts）
		{
			const double Up = FMath::Clamp(P.Tv[0] * J.Pitch + P.Tv[1] * J.Roll, -20.0, 20.0), Side = P.Tv[2] * FMath::Abs(J.Yaw); P.Parts[I]->SetRelativeRotation(FQuat(J.Axis, -Up * Rad) * FQuat(FVector::UpVector, -Side * Rad)); continue;
		}
		else D = Deg(J, S);
		if (FMath::Abs(D - P.Deg[I]) < .02) continue; P.Deg[I] = D; P.Parts[I]->SetRelativeRotation(J.Rest * FQuat(J.Axis, -D * Rad));
	}
}

FVector AAzrPlanes::PointAt(const FPlane& P, const FType& T, const PlaneState& S, int32 Node, const FVector3f& W) const
{
	FVector A(-W.Z * 100.0, W.X * 100.0, W.Y * 100.0);
	for (int32 I = Node; I >= 0; I = T.Joints[I].Parent) { const FJoint& J = T.Joints[I]; double D = 0; if (J.Lead >= 0) { const AAzrF14::FNode& N = Lead->Nodes[J.Lead]; if (N.Part.role >= 1 && N.Part.role <= 7) D = AAzrF14::NodeDeg(N, S); } else if (!J.bNozzle) D = Deg(J, S); A = J.Pos + (J.Rest * FQuat(J.Axis, -D * Rad)).RotateVector(A); }
	return FVector(S.pos.x, S.pos.y, S.pos.z) * 100.0 + Facing(S).RotateVector(A * T.Scale);
}

void AAzrPlanes::Fly(int32 Id, const FString& Type, const PlanePath& Path, double T, double Dt, const FVector& CamCm, double Night)
{
	FPlane* P = Take(Id, Type); if (!P) return; const PlaneState S = Path.At(T); const double K = FMath::Min(1.0, Dt * 9), In[3] = {S.pitch, S.roll, S.yaw}; for (int32 I = 0; I < 3; I++) P->Tv[I] += (In[I] - P->Tv[I]) * K;
	const FType& Ty = Types[Type]; P->Root->SetWorldTransform(FTransform(Facing(S), FVector(S.pos.x, S.pos.y, S.pos.z) * 100.0, FVector(Ty.Scale))); Pose(*P, Ty, S);
	if (const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) P->Fx.SetTone(AzrFlameToneAt(Dir->GetSun().elevationDeg, Dir->NukeLook()));
	P->Fx.Update(Path, T, CamCm, Night);
}

void AAzrPlanes::Wreck(int32 Id, const FString& Type, const FTransform& At)
{
	if (FPlane* P = Take(Id, Type)) { P->Root->SetWorldTransform(FTransform(At.GetRotation(), At.GetLocation() * 100.0, FVector(Types[Type].Scale))); P->Fx.Hide(); }
}

void AAzrPlanes::End()
{
	for (TUniquePtr<FPlane>& P : Planes) if (P->Id >= 0 && P->Seen != Mark) { P->Id = -1; P->Root->SetVisibility(false, true); P->Fx.Hide(); }
}

void AAzrPlanes::Warm(const FVector& EyeCm, const FVector& Ahead)
{
	if (Types.IsEmpty() || !FAzrPrewarm::Get().Drawing()) return;
	// 照原來大小排在前方 90 m（讀取頁蓋著，看不到），每格挪一點：縮成一個點的話太小不投影子，不動的話不畫「會動的東西」那一步，這兩種著色器就要等第一次遇敵才建（12-28 ROG 抓到 9 個）
	const FVector Rt = (FVector::UpVector ^ Ahead).GetSafeNormal(), Up = Ahead ^ Rt; const double Nudge = GFrameCounter % 4 < 2 ? 40 : 0;      // 兩格動、兩格不動：剛擺好還沒動的那一格走深度那一步，用的是另外兩個著色器；以前每格都動，空中開場的第一格才編（12-31 遊戲電腦，同 AzrGroundUnits::Warm）
	Begin(); int32 I = 0; for (const TPair<FString, FType>& T : Types) if (FPlane* P = Take(1000000 + I, T.Key)) { P->Root->SetWorldTransform(FTransform(FQuat::Identity, EyeCm + Ahead * 9000 + Rt * ((I % 4 - 1.5) * 3500 + Nudge) + Up * ((I / 4 - .5) * 3000))); I++; }
	End(); FAzrPrewarm::Get().Mark(WarmPlanes);
}
