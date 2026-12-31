#include "AzrSunRing.h"
#include "Async/Async.h"
#include "Engine/VolumeTexture.h"
#include "HAL/FileManager.h"
#include "Misc/Crc.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "RenderingThread.h"
#include "RHICommandList.h"
#include "TextureResource.h"
#include <atomic>

DEFINE_LOG_CATEGORY_STATIC(LogAzrSunRing, Log, All);

namespace
{
	constexpr int32 kHead = 64;      // 檔頭："AZRSUN01"、天空、第幾份、位元組數、CRC、來源貼圖的 GUID，後面是 DXT5 區塊
	struct FHead { char Magic[8]; int32 Sky, Slot, Bytes; uint32 Crc; FGuid Src; uint8 Pad[kHead - 8 - 16 - 16]; };
	static_assert(sizeof(FHead) == kHead, "檔頭要 64 位元組");

	class FAzrSunRingResource final : public FTextureResource
	{
	public:
		FAzrSunRingResource(UAzrSunRing* InOwner, ESamplerFilter InFilter) : Owner(InOwner), Filter(InFilter) { bSRGB = false; }      // TextureReferenceRHI 要等 BeginInit 跑完才有值（引擎 Texture.cpp），不能在這裡抄
		virtual uint32 GetSizeX() const override { return UAzrSunRing::kW; }
		virtual uint32 GetSizeY() const override { return UAzrSunRing::kH; }
		virtual uint32 GetSizeZ() const override { return UAzrSunRing::kD * UAzrSunRing::kSlots; }
		virtual void InitRHI(FRHICommandListBase& RHICmdList) override
		{
			const FRHITextureCreateDesc Desc = FRHITextureCreateDesc::Create3D(TEXT("AzrSunRing"), UAzrSunRing::kW, UAzrSunRing::kH, UAzrSunRing::kD * UAzrSunRing::kSlots, PF_DXT5)
				.SetFlags(ETextureCreateFlags::ShaderResource).SetInitialState(ERHIAccess::SRVMask);
			TextureRHI = RHICreateTexture(Desc);
			SamplerStateRHI = GetOrCreateSamplerState(FSamplerStateInitializerRHI(Filter, AM_Wrap, AM_Wrap, AM_Wrap));      // 同 VT_AzrVolSun：三個方向都重複（set_texture_settings）
			RHICmdList.UpdateTextureReference(Owner->TextureReference.TextureReferenceRHI, TextureRHI);      // 同引擎 TextureCube.cpp
		}
		virtual void ReleaseRHI() override { RHIClearTextureReference(Owner->TextureReference.TextureReferenceRHI); FTextureResource::ReleaseRHI(); }
	private:
		UAzrSunRing* Owner;
		ESamplerFilter Filter;
	};
}

UAzrSunRing::UAzrSunRing()
{
	SRGB = false; NeverStream = true; LODGroup = TEXTUREGROUP_Effects; Filter = TF_Bilinear;      // 同 VT_AzrVolSun（build_weather_content.set_texture_settings：不串流、線性、Effects 群組、體積貼圖雙線性）
}

FTextureResource* UAzrSunRing::CreateResource()
{
	return new FAzrSunRingResource(this, SF_Bilinear);      // 整張那張明確設 TF_Bilinear，不跟群組
}

void UAzrSunRing::Upload(int32 Phys, TArray<uint8>&& Data, int32 At)
{
	FTextureResource* const R = GetResource();
	if (!R || Phys < 0 || Phys >= kSlots || Data.Num() < At + kSlotBytes) return;
	ENQUEUE_RENDER_COMMAND(AzrSunRingUpload)([R, Phys, At, D = MoveTemp(Data)](FRHICommandListImmediate& RHICmdList)
	{
		if (!R->TextureRHI) return;
		const FUpdateTextureRegion3D Rg(0, 0, uint32(Phys * kD), 0, 0, 0, kW, kH, kD);
		RHICmdList.UpdateTexture3D(R->TextureRHI, 0, Rg, kRowBytes, kSliceBytes, D.GetData() + At);
	});
}

FString AzrSunRing::SlotFile(int32 Sky, int32 Slot)
{
	return FPaths::ProjectContentDir() / FString::Printf(TEXT("AzrWeather/SunSlots/%d/%02d.bin"), Sky, Slot);
}

#if WITH_EDITOR
int32 AzrSunRing::ExportSky(UTexture* Full, int32 Sky, FString& Err)
{
	UVolumeTexture* const V = Cast<UVolumeTexture>(Full);
	FTexturePlatformData* const PD = V ? V->GetPlatformData() : nullptr;
	if (!PD || PD->Mips.Num() == 0) { Err = TEXT("不是體積貼圖或還沒編好"); return 0; }
	if (PD->PixelFormat != PF_DXT5) { Err = FString::Printf(TEXT("格式是 %s，不是 DXT5"), GetPixelFormatString(PD->PixelFormat)); return 0; }
	FTexture2DMipMap& M = PD->Mips[0];
	if (M.SizeX % UAzrSunRing::kW || M.SizeY != UAzrSunRing::kH || M.SizeZ % UAzrSunRing::kD) { Err = FString::Printf(TEXT("大小 %d×%d×%d 不是 512×512×32 的整數倍"), M.SizeX, M.SizeY, M.SizeZ); return 0; }
	const int32 Cols = M.SizeX / UAzrSunRing::kW, Per = M.SizeZ / UAzrSunRing::kD, N = Cols * Per;
	if (N != UAzrSunRing::kAll) { Err = FString::Printf(TEXT("只有 %d 份，不是 32 份"), N); return 0; }
	const int64 RowB = int64(M.SizeX / 4) * 16, SliceB = RowB * (M.SizeY / 4);
	const uint8* const Src = static_cast<const uint8*>(M.BulkData.LockReadOnly());
	if (!Src || M.BulkData.GetBulkDataSize() != SliceB * M.SizeZ) { M.BulkData.Unlock(); Err = FString::Printf(TEXT("記憶體裡沒有貼圖資料（%lld 位元組，要 %lld）"), M.BulkData.GetBulkDataSize(), SliceB * M.SizeZ); return 0; }
	int32 Done = 0;
	for (int32 S = 0; S < N; S++)
	{
		const int32 Col = S / Per, Z0 = UAzrSunRing::kD * (S - Per * Col);      // 同 AzrVolSun_Slot：先排滿左欄再右欄
		TArray<uint8> Out; Out.SetNumZeroed(kHead + UAzrSunRing::kSlotBytes);
		uint8* Dst = Out.GetData() + kHead;
		for (int32 Z = 0; Z < UAzrSunRing::kD; Z++)
			for (int32 Row = 0; Row < UAzrSunRing::kH / 4; Row++, Dst += UAzrSunRing::kRowBytes)
				FMemory::Memcpy(Dst, Src + (Z0 + Z) * SliceB + Row * RowB + Col * UAzrSunRing::kRowBytes, UAzrSunRing::kRowBytes);
		FHead& H = *reinterpret_cast<FHead*>(Out.GetData());
		FMemory::Memcpy(H.Magic, "AZRSUN01", 8); H.Sky = Sky; H.Slot = S; H.Bytes = UAzrSunRing::kSlotBytes;
		H.Crc = FCrc::MemCrc32(Out.GetData() + kHead, UAzrSunRing::kSlotBytes);
#if WITH_EDITORONLY_DATA
		H.Src = V->Source.GetId();
#endif
		if (FFileHelper::SaveArrayToFile(Out, *SlotFile(Sky, S))) Done++;
	}
	M.BulkData.Unlock();
	if (Done != N) Err = FString::Printf(TEXT("只寫出 %d 份"), Done);
	return Done == N ? N : 0;
}
#endif

struct FAzrSunRingFeeder::FJob
{
	int32 Sky = -1;
	TArray<int32> Slots;
	TArray<TArray<uint8>> Data;
	std::atomic<bool> bDone{false};
	bool bOk = false;
	FString Err;
};

void FAzrSunRingFeeder::Reset(int32 NewSky, UTexture* Full)
{
	Sky = NewSky; Job.Reset(); bLive = false;      // 讀到一半的那份不要了（換天空）：背景執行緒照跑完，結果丟掉
	for (int32& H : Has) H = -1;
	bFiles = true;
	for (int32 S = 0; S < UAzrSunRing::kAll && bFiles; S++) bFiles = IFileManager::Get().FileSize(*AzrSunRing::SlotFile(Sky, S)) == kHead + UAzrSunRing::kSlotBytes;
#if WITH_EDITORONLY_DATA
	// 編輯器裡對得到整張的話，看切檔是不是這張切的（重匯陽光圖以後沒重切，環就是舊的光）
	if (bFiles && Full)
	{
		TArray<uint8> B;
		if (FFileHelper::LoadFileToArray(B, *AzrSunRing::SlotFile(Sky, 0)) && B.Num() >= kHead && reinterpret_cast<const FHead*>(B.GetData())->Src != Full->Source.GetId())
		{
			bFiles = false; UE_LOG(LogAzrSunRing, Error, TEXT("第 %d 份天空的陽光切檔和現在的 VT_AzrVolSun 不是同一張：重跑 azr.ExportSunSlots。這次照舊讀整張"), Sky);
		}
	}
#endif
	if (!bFiles) UE_LOG(LogAzrSunRing, Warning, TEXT("第 %d 份天空沒有陽光切檔（Content/AzrWeather/SunSlots/%d）：照舊讀整張"), Sky, Sky);
}

FAzrSunRingFeeder::EUse FAzrSunRingFeeder::Tick(int32 InSky, UTexture* Full, double Slot, double Gain, double& OutX)
{
	static const IConsoleVariable* const First = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.CloudPass.SunFirst"));
	if (First && First->GetInt() != 0) return EUse::Full;      // 雲端試拍只裝後面幾份：和環不能一起開
	if (InSky != Sky) Reset(InSky, Full);
	if (!bFiles) return EUse::Full;
	if (!Ring.IsValid()) { Ring.Reset(NewObject<UAzrSunRing>()); Ring->UpdateResource(); }
	// 讀好的那一兩份：這一格就傳（渲染執行緒在畫這一格之前傳完），同一格開始用
	if (Job && Job->bDone.load())
	{
		const TSharedPtr<FJob> J = MoveTemp(Job);
		if (J->Sky == Sky && J->bOk)
			for (int32 I = 0; I < J->Slots.Num(); I++) { const int32 S = J->Slots[I]; Ring->Upload(S % UAzrSunRing::kSlots, MoveTemp(J->Data[I]), kHead); Has[S % UAzrSunRing::kSlots] = S; }
		else if (J->Sky == Sky) { bFiles = false; UE_LOG(LogAzrSunRing, Error, TEXT("陽光切檔讀不進來：%s。這次照舊讀整張"), *J->Err); return EUse::Full; }
	}
	const int32 I = Gain > 0.0 ? FMath::Clamp(int32(Slot), 0, UAzrSunRing::kAll - 2) : -1;      // TrueSunVol 最大 30（下一份 31）；入夜不用
	const auto Got = [this](int32 S) { return S < 0 || S >= UAzrSunRing::kAll || Has[S % UAzrSunRing::kSlots] == S; };
	if (!Job)
	{
		// 先補這一格要的兩份，再往前補到 i+6，最後補 i-1（剛好在交界來回）；入夜補早上的 0～7
		TArray<int32, TInlineAllocator<8>> Want;
		if (I >= 0) { for (int32 S = I; S <= FMath::Min(I + 6, UAzrSunRing::kAll - 1); S++) Want.Add(S); if (I > 0) Want.Add(I - 1); }
		else for (int32 S = 0; S < UAzrSunRing::kSlots; S++) Want.Add(S);
		TArray<int32> Read;
		for (const int32 S : Want) if (!Got(S)) { Read.Add(S); break; }
		if (Read.Num() && I >= 0 && Read[0] == I && !Got(I + 1)) Read.Add(I + 1);      // 這兩份一起進來、同一格換，舊的兩份被蓋掉的那一格就不再讀它們
		if (Read.Num())
		{
			Job = MakeShared<FJob>(); Job->Sky = Sky; Job->Slots = Read;
			Async(EAsyncExecution::ThreadPool, [J = Job]()
			{
				J->Data.SetNum(J->Slots.Num()); J->bOk = true;
				for (int32 K = 0; K < J->Slots.Num() && J->bOk; K++)
				{
					TArray<uint8>& B = J->Data[K]; const FString F = AzrSunRing::SlotFile(J->Sky, J->Slots[K]);
					const FHead* H = FFileHelper::LoadFileToArray(B, *F, FILEREAD_Silent) && B.Num() == kHead + UAzrSunRing::kSlotBytes ? reinterpret_cast<const FHead*>(B.GetData()) : nullptr;
					if (!H || FMemory::Memcmp(H->Magic, "AZRSUN01", 8) || H->Slot != J->Slots[K] || H->Bytes != UAzrSunRing::kSlotBytes) { J->bOk = false; J->Err = F + TEXT(" 檔頭不對"); }
					else if (FCrc::MemCrc32(B.GetData() + kHead, UAzrSunRing::kSlotBytes) != H->Crc) { J->bOk = false; J->Err = F + TEXT(" 內容壞了（CRC）"); }
				}
				J->bDone.store(true);
			});
		}
	}
	const bool bReady = I < 0 || (Got(I) && Got(I + 1));
	if (bReady) { bLive = true; OutX = I < 0 ? 0.0 : double(I % UAzrSunRing::kSlots); return EUse::Ring; }
	if (Full) { bLive = false; return EUse::Full; }      // 整張還在（現在都還在）：先照舊讀整張
	return bLive ? EUse::Hold : EUse::Full;
}

FString FAzrSunRingFeeder::Describe() const
{
	FString S = FString::Printf(TEXT("天空 %d：%s"), Sky, bFiles ? TEXT("") : TEXT("沒有切檔 "));
	for (const int32 H : Has) S += FString::Printf(TEXT("%d "), H);
	return S;
}
