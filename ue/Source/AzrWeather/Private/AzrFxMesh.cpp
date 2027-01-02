#include "AzrFxMesh.h"
#include "DynamicMeshBuilder.h"
#include "LocalVertexFactory.h"
#include "MaterialDomain.h"
#include "Materials/Material.h"
#include "Materials/MaterialRenderProxy.h"
#include "PrimitiveSceneProxy.h"
#include "PrimitiveUniformShaderParametersBuilder.h"
#include "RHICommandList.h"
#include "SceneInterface.h"
#include "SceneManagement.h"
#include "StaticMeshResources.h"

namespace
{
using FFrame = UAzrFxMesh::FFrame;

struct FSection
{
	FStaticMeshVertexBuffers Vb; FDynamicMeshIndexBuffer32 Ib; FLocalVertexFactory Vf; int32 VertCap = 0, IndexCap = 0, Verts = 0, Index = 0;
	explicit FSection(ERHIFeatureLevel::Type L) : Vf(L, "AzrFxMesh") {}
	void Release() { Vb.PositionVertexBuffer.ReleaseResource(); Vb.StaticMeshVertexBuffer.ReleaseResource(); Vb.ColorVertexBuffer.ReleaseResource(); Ib.ReleaseResource(); Vf.ReleaseResource(); VertCap = IndexCap = Verts = Index = 0; }
	void Room(FRHICommandListBase& Cmd, int32 V, int32 I)
	{
		if (V <= VertCap && I <= IndexCap) return;
		const int32 Nv = FMath::Max<int32>(FMath::RoundUpToPowerOfTwo(V), VertCap ? VertCap : 1024), Ni = FMath::Max<int32>(FMath::RoundUpToPowerOfTwo(I), IndexCap ? IndexCap : 2048); Release();      // 不夠才換大一倍的
		TArray<FDynamicMeshVertex> Blank; Blank.Init(FDynamicMeshVertex(FVector3f::ZeroVector, FVector2f::ZeroVector, FColor(255, 255, 255)), Nv); Vb.InitFromDynamicVertex(Cmd, &Vf, Blank, 4);
		Ib.Indices.SetNumZeroed(Ni); Ib.InitResource(Cmd); VertCap = Nv; IndexCap = Ni;
	}
	void Write(FRHICommandListBase& Cmd, const UAzrFxMesh::FPart& P, const FVector3f& Normal)
	{
		Verts = P.Pos.Num(); Index = P.Index.Num(); if (Index == 0) return; const int32 Nv = Verts, Ni = Index; Room(Cmd, Nv, Ni); Verts = Nv; Index = Ni;
		const auto Put = [&](FRHIBuffer* B, const void* From, int32 Bytes) { void* To = Cmd.LockBuffer(B, 0, Bytes, RLM_WriteOnly); FMemory::Memcpy(To, From, Bytes); Cmd.UnlockBuffer(B); };
		Put(Vb.PositionVertexBuffer.VertexBufferRHI, P.Pos.GetData(), Nv * sizeof(FVector3f)); Put(Vb.StaticMeshVertexBuffer.TexCoordVertexBuffer.VertexBufferRHI, P.Uv.GetData(), Nv * sizeof(UAzrFxMesh::FUv)); Put(Ib.IndexBufferRHI, P.Index.GetData(), Ni * sizeof(uint32));
		// 照引擎的寫法壓；每個頂點的法線都一樣時（朝鏡頭）只壓一個，再整片抄
		using FTan = TStaticMeshVertexTangentDatum<FPackedNormal>; static_assert(sizeof(FTan) == 8); const auto Tan = [this](const FVector3f& N) { Vb.StaticMeshVertexBuffer.SetVertexTangents(0, FVector3f(1, 0, 0), FVector3f::CrossProduct(N, FVector3f(1, 0, 0)), FPackedNormal(N).ToFVector3f()); return *static_cast<const FTan*>(Vb.StaticMeshVertexBuffer.GetTangentData()); };
		const bool bEach = P.Nrm.Num() == Nv; const FTan One = Tan(Normal); FRHIBuffer* B = Vb.StaticMeshVertexBuffer.TangentsVertexBuffer.VertexBufferRHI; FTan* To = static_cast<FTan*>(Cmd.LockBuffer(B, 0, Nv * sizeof(FTan), RLM_WriteOnly)); for (int32 K = 0; K < Nv; K++) To[K] = bEach ? Tan(P.Nrm[K]) : One; Cmd.UnlockBuffer(B);
	}
};

class FAzrFxProxy final : public FPrimitiveSceneProxy
{
public:
	explicit FAzrFxProxy(UAzrFxMesh* C) : FPrimitiveSceneProxy(C), Seen(C->GetMaterialRelevance(GetScene().GetShaderPlatform()))
	{
		for (int32 K = 0; K < C->Used; K++) { Part.Add(MakeUnique<FSection>(GetScene().GetFeatureLevel())); UMaterialInterface* M = C->GetMaterial(K); if (!M) M = UMaterial::GetDefaultMaterial(MD_Surface); Skin.Add(M->GetRenderProxy()); }
	}
	virtual ~FAzrFxProxy() { for (auto& P : Part) P->Release(); }
	virtual SIZE_T GetTypeHash() const override { static size_t Unique; return reinterpret_cast<size_t>(&Unique); }
	virtual uint32 GetMemoryFootprint() const override { return sizeof(*this) + GetAllocatedSize(); }
	virtual bool CanBeOccluded() const override { return !Seen.bDisableDepthTest; }
	void Take(FRHICommandListBase& Cmd, const FFrame& F) { for (int32 K = 0; K < Part.Num(); K++) Part[K]->Write(Cmd, F.Part[K], F.Normal); }
	virtual FPrimitiveViewRelevance GetViewRelevance(const FSceneView* View) const override
	{
		FPrimitiveViewRelevance R; R.bDrawRelevance = IsShown(View); R.bShadowRelevance = IsShadowCast(View); R.bDynamicRelevance = true; R.bRenderInMainPass = ShouldRenderInMainPass(); R.bUsesLightingChannels = GetLightingChannelMask() != GetDefaultLightingChannelMask(); R.bRenderCustomDepth = ShouldRenderCustomDepth();
		Seen.SetPrimitiveViewRelevance(R); R.bVelocityRelevance = DrawsVelocity() && R.bOpaque && R.bRenderInMainPass; return R;
	}
	virtual void GetDynamicMeshElements(const TArray<const FSceneView*>& Views, const FSceneViewFamily& Family, uint32 Map, FMeshElementCollector& Out) const override
	{
		for (int32 K = 0; K < Part.Num(); K++) for (int32 V = 0; V < Views.Num(); V++)
		{
			const FSection& S = *Part[K]; if (S.Index == 0 || !(Map & (1 << V))) continue;
			FMeshBatch& M = Out.AllocateMesh(); M.VertexFactory = &S.Vf; M.MaterialRenderProxy = Skin[K]; M.ReverseCulling = IsLocalToWorldDeterminantNegative(); M.Type = PT_TriangleList; M.DepthPriorityGroup = SDPG_World; M.bCanApplyViewModeOverrides = false;
			FDynamicPrimitiveUniformBuffer& U = Out.AllocateOneFrameResource<FDynamicPrimitiveUniformBuffer>(); FPrimitiveUniformShaderParametersBuilder B; BuildUniformShaderParameters(B); U.Set(Out.GetRHICommandList(), B);
			FMeshBatchElement& E = M.Elements[0]; E.IndexBuffer = &S.Ib; E.PrimitiveUniformBufferResource = &U.UniformBuffer; E.FirstIndex = 0; E.NumPrimitives = S.Index / 3; E.MinVertexIndex = 0; E.MaxVertexIndex = S.Verts - 1; Out.AddMesh(V, M);
		}
	}

private:
	TArray<TUniquePtr<FSection>> Part; TArray<const FMaterialRenderProxy*> Skin; FMaterialRelevance Seen;
};
}

UAzrFxMesh::FFrame& UAzrFxMesh::Begin()
{
	// 繪圖那邊還拿著的不能寫：找一份只剩這裡拿著的，平常三份就夠輪
	Now.Reset(); for (const auto& F : Pool) if (F.GetSharedReferenceCount() == 1) { Now = F; break; }
	if (!Now) { Now = MakeShared<FFrame, ESPMode::ThreadSafe>(); Pool.Add(Now); } Now->Reset(); return *Now;
}

void UAzrFxMesh::Commit()
{
	FBox3f B(ForceInit); for (const FPart& P : Now->Part) for (const FVector3f& V : P.Pos) B += V;
	Local = B.IsValid ? FBoxSphereBounds(FBox(B)) : FBoxSphereBounds(FVector::ZeroVector, FVector::ZeroVector, 0); UpdateBounds(); MarkRenderTransformDirty(); MarkRenderDynamicDataDirty();
}

FPrimitiveSceneProxy* UAzrFxMesh::CreateSceneProxy() { return new FAzrFxProxy(this); }
FBoxSphereBounds UAzrFxMesh::CalcBounds(const FTransform& T) const { return Local.TransformBy(T); }
void UAzrFxMesh::CreateRenderState_Concurrent(FRegisterComponentContext* Context) { Super::CreateRenderState_Concurrent(Context); SendRenderDynamicData_Concurrent(); }

void UAzrFxMesh::SendRenderDynamicData_Concurrent()
{
	Super::SendRenderDynamicData_Concurrent(); FAzrFxProxy* P = static_cast<FAzrFxProxy*>(SceneProxy); if (!P || !Now) return;
	ENQUEUE_RENDER_COMMAND(AzrFxMesh)([P, F = Now](FRHICommandListImmediate& Cmd) { P->Take(Cmd, *F); });
}
