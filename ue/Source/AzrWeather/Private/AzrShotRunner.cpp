// AAzrShotRunner 實作
#include "AzrShotRunner.h"

#include "Algo/BinarySearch.h"
#include "AzrDronePawn.h"
#include "AzrF14.h"
#include "AzrPrewarm.h"
#include "AzrWeatherDirector.h"
#include "AzrWeatherGameMode.h"
#include "Camera/PlayerCameraManager.h"
#include "ContentStreaming.h"
#include "Core/AzrJsonLite.h"
#include "EngineUtils.h"
#include "Ground/AzrOceanActor.h"
#include "PipelineStateCache.h"
#include "ShaderCompiler.h"
#include "ShaderPipelineCache.h"
#include "Core/AzrWeatherParams.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "GameFramework/HUD.h"
#include "GameFramework/PlayerController.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformMisc.h"
#include "Misc/CommandLine.h"
#include "Misc/CoreDelegates.h"
#include "Misc/OutputDeviceRedirector.h"
#include "Misc/ScopeLock.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "UnrealClient.h"
#include "Async/Async.h"
#include "Engine/GameViewportClient.h"
#include "HAL/IConsoleManager.h"
#include "ImageCore.h"
#include "ImageUtils.h"
#include "Engine/Texture2D.h"
#include "RHI.h"
#include "Components/DirectionalLightComponent.h"
#include "Components/ExponentialHeightFogComponent.h"
#include "Components/HeterogeneousVolumeComponent.h"
#include "Components/SkyAtmosphereComponent.h"
#include "Components/VolumetricCloudComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/DirectionalLight.h"
#include "Engine/StaticMesh.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/ExponentialHeightFog.h"
#include "Kismet/KismetMaterialLibrary.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Materials/MaterialInterface.h"
#include "Materials/MaterialParameterCollection.h"
#include "UObject/UnrealType.h"
#include <atomic>
#include "Slate/SceneViewport.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrShots, Log, All);

namespace
{
std::string ToUtf8(const FString& S)
{
	FTCHARToUTF8 C(*S);
	return std::string(C.Get(), C.Length());
}
FString FromUtf8(const std::string& S) { return FString(UTF8_TO_TCHAR(S.c_str())); }
std::atomic<int32> GJpgPending{0};      // 還沒寫完的 JPG

/** 記下引擎的 Nanite 滿載警告（「Nanite … overflow detected」）。滿載時會有東西整塊不見（2026-12-27：島的地面不見、只剩樹），畫面不能算數，拍完要大聲講 */
class FNaniteOverflowWatch : public FOutputDevice
{
public:
	virtual void Serialize(const TCHAR* V, ELogVerbosity::Type, const FName&) override
	{
		if (!V || !FCString::Strstr(V, TEXT("Nanite")) || !FCString::Strstr(V, TEXT("overflow detected"))) return;
		FScopeLock L(&Lock); Lines.Add(V);
	}
	virtual bool CanBeUsedOnAnyThread() const override { return true; }
	virtual bool CanBeUsedOnMultipleThreads() const override { return true; }
	void Start() { if (!bOn && GLog) { bOn = true; GLog->AddOutputDevice(this); } }
	/** 拍完呼叫：有滿載就寫 nanite_overflow.txt 並記成錯誤；沒有就刪掉上次留下的 */
	void Report(const FString& Dir)
	{
		if (!bOn) return;
		if (GLog) { GLog->Flush(); GLog->RemoveOutputDevice(this); }
		bOn = false;
		TArray<FString> Got; { FScopeLock L(&Lock); Got = MoveTemp(Lines); Lines.Reset(); }
		const FString File = FPaths::Combine(Dir, TEXT("nanite_overflow.txt"));
		if (Got.Num() == 0) { IFileManager::Get().Delete(*File, false, true, true); UE_LOG(LogAzrShots, Log, TEXT("Nanite 小塊沒有超量")); return; }
		FFileHelper::SaveStringToFile(FString::Join(Got, TEXT("\n")), *File, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
		UE_LOG(LogAzrShots, Error, TEXT("Nanite 小塊超量 %d 次：畫面可能少東西，這一輪不算過關。最後一次：%s（全部在 %s）"), Got.Num(), *Got.Last(), *File);
	}
private:
	FCriticalSection Lock; TArray<FString> Lines; bool bOn = false;
};
FNaniteOverflowWatch& NaniteWatch() { static FNaniteOverflowWatch* W = new FNaniteOverflowWatch(); return *W; }      // 故意不釋放：程式結束時記錄系統可能還在用
}  // namespace

AAzrShotRunner::AAzrShotRunner()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.TickGroup = TG_PostUpdateWork;
	PrimaryActorTick.bStartWithTickEnabled = false;
}

bool AAzrShotRunner::InitFromCommandLine()
{
	FString Arg;
	if (FParse::Value(FCommandLine::Get(), TEXT("AzrFly="), Arg, false) || FParse::Value(FCommandLine::Get(), TEXT("AzrShots="), Arg, false)) NaniteWatch().Start();
	if (FParse::Value(FCommandLine::Get(), TEXT("AzrFly="), Arg, false)) return InitFly(Arg);
	if (!FParse::Value(FCommandLine::Get(), TEXT("AzrShots="), Arg, false)) return false;
	Arg.TrimStartAndEndInline();
	std::string Err;
	bool bOk = false;
	if (Arg.Equals(TEXT("bookmarks"), ESearchCase::IgnoreCase)) { List = azrw::BookmarkShotList(); bOk = true; }
	else if (Arg.StartsWith(TEXT("[")) || Arg.StartsWith(TEXT("{"))) bOk = azrw::ParseShotList(ToUtf8(Arg), List, Err);
	else
	{
		FString Path = Arg;
		if (FPaths::IsRelative(Path)) Path = FPaths::Combine(FPaths::ProjectDir(), Path);
		FString Text;
		ListPath = Path;
		if (!FFileHelper::LoadFileToString(Text, *Path)) Err = "讀不到清單檔：" + ToUtf8(Path);
		else bOk = azrw::ParseShotList(ToUtf8(Text), List, Err);
	}
	if (!bOk)
	{
		UE_LOG(LogAzrShots, Error, TEXT("-AzrShots 清單錯誤：%s"), *FromUtf8(Err));
		FPlatformMisc::RequestExit(false, TEXT("AzrShots"));
		return true;
	}
	for (const std::string& W : List.warnings) UE_LOG(LogAzrShots, Warning, TEXT("%s"), *FromUtf8(W));
	FString Dir;
	if (FParse::Value(FCommandLine::Get(), TEXT("AzrShotDir="), Dir)) OutDir = Dir;
	else if (!List.outDir.empty()) OutDir = FromUtf8(List.outDir);
	else OutDir = TEXT("D:/Azure_Unreal/ue_shots/auto");
	FParse::Value(FCommandLine::Get(), TEXT("AzrAlign="), AlignFrames);
	FParse::Value(FCommandLine::Get(), TEXT("AzrAlignHold="), AlignHold);
	OutDir.ReplaceInline(TEXT("\\"), TEXT("/"));
	IFileManager::Get().MakeDirectory(*OutDir, true);
	UE_LOG(LogAzrShots, Log, TEXT("自動截圖：%d 張 → %s"), static_cast<int32>(List.shots.size()), *OutDir);
	SetActorTickEnabled(true);
	return true;
}

void AAzrShotRunner::SetRenderSize(int32 X, int32 Y)
{
	FSceneViewport* V = GEngine && GEngine->GameViewport ? GEngine->GameViewport->GetGameViewport() : nullptr;
	if (!V || X <= 0 || Y <= 0) return;
	V->SetViewportSize(X, Y);
	V->SetFixedViewportSize(X, Y);
}

void AAzrShotRunner::ApplyOverrides(const azrw::ShotSpec& S)
{
	for (const TPair<FString, FString>& C : SavedCvars)
		if (IConsoleVariable* V = IConsoleManager::Get().FindConsoleVariable(*C.Key)) V->Set(*C.Value, ECVF_SetByConsole);
	SavedCvars.Reset();
	for (const auto& C : S.cvars)
	{
		const FString Name = FromUtf8(C.first);
		IConsoleVariable* V = IConsoleManager::Get().FindConsoleVariable(*Name);
		if (!V) { UE_LOG(LogAzrShots, Error, TEXT("沒有主控台變數 %s"), *Name); continue; }
		SavedCvars.Add(Name, V->GetString());
		V->Set(*FString::SanitizeFloat(C.second, 0), ECVF_SetByConsole);
		UE_LOG(LogAzrShots, Log, TEXT("%s：%s → %s（原值 %s）"), *FromUtf8(S.name), *Name, *V->GetString(), *SavedCvars[Name]);
	}
	if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()))
	{
		if (bParamsDirty || !S.params.empty() || !S.art.empty()) Dir->ResetToDefaults();
		bParamsDirty = !S.params.empty() || !S.art.empty();
		Dir->SetCloudPerSampleTransmittance(S.perSampleTransmittance != 0);
	}
}

// 寫實雲小樣用的覆寫：元件屬性、雲材質、MPC_AzrCloudArt。導演程式換預設、換時刻會重寫元件屬性，所以等幾格後再寫；下一張開始前還原
static UObject* AzrShotComp(UWorld* W, const FString& Key)
{
	if (Key == TEXT("Sun"))
	{
		for (TActorIterator<ADirectionalLight> It(W); It; ++It)
			if (UDirectionalLightComponent* L = It->FindComponentByClass<UDirectionalLightComponent>()) if (L->GetAtmosphereSunLightIndex() == 0) return L;
	}
	else if (Key == TEXT("Cloud")) { TActorIterator<AVolumetricCloud> It(W); return It ? It->FindComponentByClass<UVolumetricCloudComponent>() : nullptr; }
	else if (Key == TEXT("Fog")) { TActorIterator<AExponentialHeightFog> It(W); return It ? It->FindComponentByClass<UExponentialHeightFogComponent>() : nullptr; }
	else if (Key == TEXT("Sky")) { TActorIterator<ASkyAtmosphere> It(W); return It ? It->FindComponentByClass<USkyAtmosphereComponent>() : nullptr; }
	return nullptr;
}
static void AzrSetProp(UObject* O, const FString& Name, double V, double& Old)
{
	Old = 0;
	FProperty* P = O ? O->GetClass()->FindPropertyByName(*Name) : nullptr;
	if (FBoolProperty* B = CastField<FBoolProperty>(P)) { Old = B->GetPropertyValue_InContainer(O) ? 1 : 0; B->SetPropertyValue_InContainer(O, V != 0); }
	else if (FFloatProperty* F = CastField<FFloatProperty>(P)) { Old = F->GetPropertyValue_InContainer(O); F->SetPropertyValue_InContainer(O, float(V)); }
	else { UE_LOG(LogAzrShots, Error, TEXT("沒有屬性 %s"), *Name); return; }
	if (UActorComponent* C = Cast<UActorComponent>(O)) C->MarkRenderStateDirty();
}
void AAzrShotRunner::RestoreArt()
{
	for (const TPair<FString, double>& P : SavedProps)
	{
		FString K, N; double Old;
		if (P.Key.Split(TEXT("."), &K, &N)) AzrSetProp(AzrShotComp(GetWorld(), K), N, P.Value, Old);
	}
	SavedProps.Reset();
	if (HvActor) { HvActor->Destroy(); HvActor = nullptr; }
	if (OrigCloudMat)
	{
		if (UVolumetricCloudComponent* C = Cast<UVolumetricCloudComponent>(AzrShotComp(GetWorld(), TEXT("Cloud")))) C->SetMaterial(OrigCloudMat);
		OrigCloudMat = nullptr;
	}
}
void AAzrShotRunner::ApplyArt(const azrw::ShotSpec& S)
{
	for (const auto& P : S.props)
	{
		FString K, N; double Old;
		const FString Key = FromUtf8(P.first);
		if (!Key.Split(TEXT("."), &K, &N)) continue;
		UObject* O = AzrShotComp(GetWorld(), K);
		if (!O) { UE_LOG(LogAzrShots, Error, TEXT("沒有元件 %s"), *Key); continue; }
		AzrSetProp(O, N, P.second, Old);
		if (!SavedProps.Contains(Key)) SavedProps.Add(Key, Old);
		UE_LOG(LogAzrShots, Log, TEXT("%s：%s = %g（原值 %g）"), *FromUtf8(S.name), *Key, P.second, Old);
	}
	if (!S.hvMaterial.empty())
	{
		auto N = [&S](const char* K, double D) { for (const auto& P : S.hv) if (P.first == K) return P.second; return D; };
		UMaterialInterface* M = LoadObject<UMaterialInterface>(nullptr, *FromUtf8(S.hvMaterial));
		AHeterogeneousVolume* A = M ? GetWorld()->SpawnActor<AHeterogeneousVolume>() : nullptr;
		UHeterogeneousVolumeComponent* H = A ? A->FindComponentByClass<UHeterogeneousVolumeComponent>() : nullptr;
		if (H)
		{
			H->SetMobility(EComponentMobility::Movable);
			H->StepFactor = float(N("step", 1));
			H->ShadowStepFactor = float(N("shadow_step", 2));
			H->bIssueBlockingRequests = true;
			H->bPivotAtCentroid = true;
			H->CastShadow = true;
			H->SetMaterial(0, M);
			if (H->MaterialInstanceDynamic && N("ext", 0) > 0) H->MaterialInstanceDynamic->SetScalarParameterValue(TEXT("Extinction"), float(N("ext", 0)));
			if (H->MaterialInstanceDynamic && N("glow", 0) > 0) { const float G = float(N("glow", 0)); H->MaterialInstanceDynamic->SetVectorParameterValue(TEXT("Emissive"), FLinearColor(G * 0.8f, G * 0.9f, G)); }
			H->SetWorldTransform(FTransform(FRotator(0, N("yaw", 0), 0), FVector(N("x", 0), N("y", 0), N("z", 0)) * 100.0, FVector(N("scale", 1000))));
			H->MarkRenderStateDirty();
			HvActor = A;
			UE_LOG(LogAzrShots, Log, TEXT("%s：SVT 雲 %s，範圍 %s"), *FromUtf8(S.name), *M->GetName(), *H->Bounds.ToString());
		}
		else UE_LOG(LogAzrShots, Error, TEXT("放不了 SVT 雲 %s"), *FromUtf8(S.hvMaterial));
	}
	if (!S.cloudMaterial.empty())
	{
		UVolumetricCloudComponent* C = Cast<UVolumetricCloudComponent>(AzrShotComp(GetWorld(), TEXT("Cloud")));
		UMaterialInterface* M = LoadObject<UMaterialInterface>(nullptr, *FromUtf8(S.cloudMaterial));
		if (C && M) { OrigCloudMat = C->Material.LoadSynchronous(); C->SetMaterial(M); }
		else UE_LOG(LogAzrShots, Error, TEXT("換不了雲材質 %s"), *FromUtf8(S.cloudMaterial));
	}
	AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
	for (const auto& P : S.art)      // art 的名稱＝總表 CloudReal* 去掉前綴
	{
		const int I = azrw::FindParam("CloudReal" + P.first);
		if (Dir && I >= 0) Dir->SetParam(static_cast<azrw::P>(I), P.second);
		else UE_LOG(LogAzrShots, Error, TEXT("沒有寫實雲參數 %s"), *FromUtf8(P.first));
	}
}

void AAzrShotRunner::RequestJpg(const FString& Path)
{
	if (!JpgHandle.IsValid())
	{
		JpgHandle = UGameViewportClient::OnScreenshotCaptured().AddLambda([this](int32 W, int32 H, const TArray<FColor>& Px)
		{
			TArray<FColor> Copy = Px;
			++GJpgPending;
			Async(EAsyncExecution::ThreadPool, [Copy = MoveTemp(Copy), W, H, File = CurrentPath]()
			{
				TArray64<uint8> Out;
				static const bool bPng = FParse::Param(FCommandLine::Get(), TEXT("AzrShotPng"));      // 查細紋時用：jpg 自己會畫出 8 個像素一格的紋，會被當成遊戲的毛病
				if (FImageUtils::CompressImage(Out, bPng ? TEXT("png") : TEXT("jpg"), FImageView(Copy.GetData(), W, H), bPng ? 0 : 95)) FFileHelper::SaveArrayToFile(Out, bPng ? *FPaths::ChangeExtension(File, TEXT("png")) : *File);
				--GJpgPending;
			});
		});
	}
	CurrentPath = Path;
	FScreenshotRequest::RequestScreenshot(Path, false, false);
}

void AAzrShotRunner::EndPlay(const EEndPlayReason::Type Reason)
{
	if (JpgHandle.IsValid()) UGameViewportClient::OnScreenshotCaptured().Remove(JpgHandle);
	Super::EndPlay(Reason);
}

void AAzrShotRunner::NextShot()
{
	Index++;
	Stage = EStage::Start;
}

void AAzrShotRunner::BeginShot()
{
	const azrw::ShotSpec& S = List.shots[Index];
	if (Index == 0) SetRenderSize(List.resX, List.resY);
	RestoreArt();
	ApplyOverrides(S);
	GpuMsSum = 0; GpuMsCount = 0;
	AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
	APlayerController* PC = GetWorld()->GetFirstPlayerController();
	AAzrDronePawn* Pawn = PC ? Cast<AAzrDronePawn>(PC->GetPawn()) : nullptr;
	if (Dir)
	{
		if (!S.preset.empty())
		{
			FString Msg;
			if (!Dir->ApplyPresetByName(FromUtf8(S.preset), true, Msg)) UE_LOG(LogAzrShots, Warning, TEXT("%s"), *Msg);
		}
		Dir->SetParam(azrw::P::TimeRate, 0.0);      // 拍照時時間停住
		if (S.hour >= 0) Dir->SetParam(azrw::P::TimeHour, S.hour);
		if (S.date[0] > 0)
		{
			Dir->SetParam(azrw::P::TimeYear, S.date[0]);
			Dir->SetParam(azrw::P::TimeMonth, S.date[1]);
			Dir->SetParam(azrw::P::TimeDay, S.date[2]);
		}
		// 曝光：預設固定 EV100（並排比較、回歸對照時兩張的亮度才可以比）；清單或這一張寫 "auto" 才用面板的曝光設定
		const bool bFixed = S.fixedExposure >= 0 ? S.fixedExposure == 1 : List.fixedExposure;
		if (bFixed && Dir->Applied().I(azrw::P::PostExposureMode) == 0) Dir->SetParam(azrw::P::PostExposureMode, 1.0);      // 2（網頁）本來就是固定的
		Dir->SetCloudClock(S.cloudTimeSec, true);
		for (const auto& C : S.params)
		{
			const int I = azrw::FindParam(C.first);
			if (I < 0) { UE_LOG(LogAzrShots, Error, TEXT("沒有參數 %s"), *FromUtf8(C.first)); }
			else Dir->SetParam(static_cast<azrw::P>(I), C.second);
		}
	}
	// 海面時間固定（每次拍的浪一樣）
	for (TActorIterator<AAzrOceanActor> It(GetWorld()); It; ++It) It->SetOceanTime(S.oceanTimeSec, true);
	if (Pawn)
	{
		Pawn->bInputLocked = true;
		if (Pawn->IsPanelOpen()) Pawn->TogglePanel();
		Pawn->VerticalFovDeg = static_cast<float>(S.vfovDeg);
		Pawn->Teleport(S.posM[0], S.posM[1], S.posM[2], S.yawDeg, S.pitchDeg);
		static TWeakObjectPtr<AStaticMeshActor> Plane;
		if (S.hasPlane && !Plane.IsValid())
		{
			if (UStaticMesh* M = LoadObject<UStaticMesh>(nullptr, TEXT("/Game/AzrWeather/Local/SM_F14.SM_F14")))
			{
				Plane = GetWorld()->SpawnActor<AStaticMeshActor>();
				Plane->SetMobility(EComponentMobility::Movable);
				Plane->GetStaticMeshComponent()->SetStaticMesh(M);
			}
			else UE_LOG(LogAzrShots, Warning, TEXT("沒有飛機模型（只在本機），略過"));
		}
		if (Plane.IsValid())
		{
			Plane->SetActorHiddenInGame(!S.hasPlane);
			// 航向 0＝北；世界座標的軸向跟鏡頭一樣，用鏡頭的航向差算
			FMinimalViewInfo View; Pawn->CalcCamera(0.f, View); const FRotator Cam = View.Rotation;
			const FRotationMatrix R(FRotator(0, Cam.Yaw, 0));
			Plane->SetActorLocationAndRotation(View.Location + (R.GetScaledAxis(EAxis::X) * S.plane[0] + R.GetScaledAxis(EAxis::Y) * S.plane[1] + FVector::UpVector * S.plane[2]) * 100.0,
				FRotator(S.plane[4], Cam.Yaw + S.plane[3] - S.yawDeg, S.plane[5]), false, nullptr, ETeleportType::TeleportPhysics);
		}
	}
	// 鏡頭瞬移：告訴 TSR／動態模糊這一格是鏡頭切換，不沿用上一張的歷史（Settle 第一格再設一次）
	if (PC && PC->PlayerCameraManager) PC->PlayerCameraManager->SetGameCameraCutThisFrame();
	if (PC && PC->GetHUD()) PC->GetHUD()->bShowHUD = false;
	Frames = 0;
	StageStart = FPlatformTime::Seconds();
	ShotStart = StageStart;
	ReadyAt = CaptureAt = 0;
	ReadyFrames = 0;
	AlignCount = -1;
	bWaitTimedOut = false;
	ChangeT = -1;
	bChangeHourDone = false;
	LastFileSize = -1;
	PendingWork(ShadersAtStart, PsoAtStart, StreamingAtStart);
	Stage = EStage::Settle;
}

void AAzrShotRunner::PendingWork(int32& OutShaders, int32& OutPso, int32& OutStreaming) const
{
	OutShaders = GShaderCompilingManager ? GShaderCompilingManager->GetNumRemainingJobs() : 0;
	// PSO：舊的 PSO 快取預編譯（FShaderPipelineCache）＋ UE5 的 PSO 預先快取請求（未實測兩者在 5.9 的名稱）
	OutPso = static_cast<int32>(FShaderPipelineCache::NumPrecompilesRemaining()) + static_cast<int32>(PipelineStateCache::NumActivePrecacheRequests());
	OutStreaming = IStreamingManager::Get().GetNumWantingResources();
}

bool AAzrShotRunner::FileComplete()
{
	const int64 Size = IFileManager::Get().FileSize(*CurrentPath);
	const bool bStable = Size > 0 && Size == LastFileSize;
	LastFileSize = Size;
	if (!bStable || FScreenshotRequest::IsScreenshotRequested()) return false;
	// PNG 最後 12 位元組是 IEND 區塊（長度 0、"IEND"、CRC）：看到才算整個檔寫完。只讀最後 12 位元組（不把整張圖讀進記憶體）
	if (Size < 12) return false;
	TUniquePtr<FArchive> Ar(IFileManager::Get().CreateFileReader(*CurrentPath, FILEREAD_AllowWrite | FILEREAD_Silent));
	if (!Ar || Ar->TotalSize() < 12) return false;
	uint8 T[12];
	Ar->Seek(Ar->TotalSize() - 12);
	Ar->Serialize(T, 12);
	if (Ar->IsError()) return false;
	return T[4] == 'I' && T[5] == 'E' && T[6] == 'N' && T[7] == 'D';
}

void AAzrShotRunner::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	const double Now = FPlatformTime::Seconds();
	switch (Stage)
	{
		case EStage::Start:
			if (Index >= static_cast<int32>(List.shots.size())) { Finish(); return; }
			{
				// 第一張之前等玩家的空拍機生成（最多 10 秒）
				APlayerController* PC = GetWorld()->GetFirstPlayerController();
				if (Index == 0 && !(PC && Cast<AAzrDronePawn>(PC->GetPawn())))
				{
					if (StageStart == 0) StageStart = Now;
					if (Now - StageStart < 10.0) return;
					UE_LOG(LogAzrShots, Error, TEXT("10 秒內沒有空拍機（GameMode 不是 AzrWeatherGameMode？），照樣拍"));
				}
			}
			BeginShot();
			return;
		case EStage::Settle:
		{
			const azrw::ShotSpec& S = List.shots[Index];
			if (Frames == 0)
			{
				APlayerController* PC = GetWorld()->GetFirstPlayerController();
				if (PC && PC->PlayerCameraManager) PC->PlayerCameraManager->SetGameCameraCutThisFrame();
			}
			if (Frames == 4) ApplyArt(S);
			if (Frames == 5)      // 時刻、太陽已經套好：雲、陽光拿錯的這一張不拍
				if (const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); Dir && !Dir->RecordingSkyOk()) { Failed++; UE_LOG(LogAzrShots, Error, TEXT("沒拍：%s（原因看上一行）"), *FromUtf8(S.name)); NextShot(); return; }
			const int32 Need = S.settleFrames >= 0 ? S.settleFrames : List.settleFrames;
			++Frames;
			if (ReadyFrames > 5) { GpuMsSum += FPlatformTime::ToMilliseconds(RHIGetGPUFrameCycles()); ++GpuMsCount; }
			// 著色器編譯、PSO 預編譯、貼圖串流都做完才算準備好；做完之後再等 kAfterReadyFrames 格（新編好的材質、天光即時擷取要幾格才到位）【提案】
			constexpr int32 kAfterReadyFrames = 30;
			int32 Sh = 0, Pso = 0, Str = 0;
			PendingWork(Sh, Pso, Str);
			const bool bReadyNow = Sh == 0 && Pso == 0 && Str == 0;
			if (bReadyNow) { if (ReadyAt == 0) ReadyAt = Now; ++ReadyFrames; }
			else { ReadyAt = 0; ReadyFrames = 0; }
			const bool bTimeout = Now - ShotStart > List.maxWaitSeconds;
			const bool bSettled = Frames >= Need && Now - StageStart >= List.settleSeconds;
			if (!(bSettled && ReadyFrames >= kAfterReadyFrames) && !bTimeout) return;
			if (!(bSettled && ReadyFrames >= kAfterReadyFrames))
			{
				bWaitTimedOut = true;
				UE_LOG(LogAzrShots, Warning, TEXT("等待逾時（%.0f 秒）：著色器 %d、PSO %d、串流 %d 還沒做完，照樣拍：%s"), List.maxWaitSeconds, Sh, Pso, Str, *FromUtf8(S.name));
			}
			// 換天氣的過程：和遊戲選單一樣，先換天氣、一秒後換時刻，再等 change_after 秒
			if (S.changeAfterSec >= 0)
			{
				AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
				if (!Dir) return;
				if (ChangeT < 0)
				{
					ChangeT = 0;
					Dir->SetCloudClock(S.cloudTimeSec, false);      // 雲的時鐘凍住時天空會直接到位，看不到過程
					Dir->SetParam(azrw::P::WeatherTransitionSec, 8.0);      // 和遊戲（FullWeatherBlendSec）一樣
					if (S.changeWeather >= 0) Dir->SetWeatherType(S.changeWeather, false);
					return;
				}
				ChangeT += DeltaSeconds;
				const double HourAt = S.changeWeather >= 0 ? 1.0 : 0.0;
				if (!bChangeHourDone && ChangeT >= HourAt) { bChangeHourDone = true; if (S.changeHour >= 0) Dir->SetParam(azrw::P::TimeHour, S.changeHour); }
				if (ChangeT < (S.changeHour >= 0 ? HourAt : 0.0) + S.changeAfterSec) return;
				UE_LOG(LogAzrShots, Log, TEXT("%s：換天氣後 %.1f 秒拍，天空 %s"), *FromUtf8(S.name), ChangeT, *Dir->CurrentSkyName());
			}
			else if (AlignFrames > 0 && !bTimeout)
			{
				if (AlignCount < 0)
				{
					if (GFrameCounter % static_cast<uint64>(AlignFrames) != 0) return;
					APlayerController* PC = GetWorld()->GetFirstPlayerController();
					if (PC && PC->PlayerCameraManager) PC->PlayerCameraManager->SetGameCameraCutThisFrame();
					AlignCount = 0;
					return;
				}
				if (++AlignCount < AlignHold) return;
			}
			SettleFramesDone = Frames;
			// 清單的 exec：穩定之後、拍之前執行一次（例如 profilegpu：這一格的顯示卡分項時間寫進記錄檔）
			for (const std::string& Cmd : S.exec)
			{
				const FString C = FromUtf8(Cmd);
				UE_LOG(LogAzrShots, Log, TEXT("%s：執行 %s"), *FromUtf8(S.name), *C);
				if (GEngine) GEngine->Exec(GetWorld(), *C);
			}
			CurrentPath = FPaths::Combine(OutDir, FromUtf8(S.name) + TEXT(".png"));
			IFileManager::Get().Delete(*CurrentPath, false, true, true);
			FScreenshotRequest::RequestScreenshot(CurrentPath, false, false);
			CaptureAt = Now;
			StageStart = Now;
			LastFileSize = -1;
			Stage = EStage::WaitFile;
			return;
		}
		case EStage::WaitFile:
		{
			const bool bDone = FileComplete();
			const bool bTimeout = Now - StageStart > 30.0;
			if (!bDone && !bTimeout) return;
			const azrw::ShotSpec& S = List.shots[Index];
			if (!bDone) { Failed++; UE_LOG(LogAzrShots, Error, TEXT("截圖逾時（30 秒，檔案沒有完整寫出）：%s"), *CurrentPath); }
			else UE_LOG(LogAzrShots, Log, TEXT("已拍 %d/%d：%s"), Index + 1, static_cast<int32>(List.shots.size()), *CurrentPath);
			if (bWaitTimedOut) Failed++;
			const azrw::Params* A = nullptr;
			if (const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) A = &Dir->Applied();
			Results.Add(FString::Printf(
				TEXT("    { \"name\": \"%s\", \"file\": \"%s\", \"ok\": %s, \"bytes\": %lld, \"settle_frames\": %d, \"wait_total_s\": %.2f, ")
				TEXT("\"ready_after_s\": %.2f, \"write_s\": %.2f, \"shaders_pending_at_start\": %d, \"pso_pending_at_start\": %d, ")
				TEXT("\"streaming_pending_at_start\": %d, \"wait_timed_out\": %s, \"exposure_fixed\": %s, \"ocean_time\": %g, \"cloud_time\": %g, \"gpu_ms\": %.2f }"),
				*FromUtf8(azrw::json::Escape(S.name)), *FromUtf8(azrw::json::Escape(ToUtf8(CurrentPath))), bDone && !bWaitTimedOut ? TEXT("true") : TEXT("false"),
				static_cast<long long>(FMath::Max<int64>(LastFileSize, 0)), SettleFramesDone, CaptureAt - ShotStart, ReadyAt > 0 ? ReadyAt - ShotStart : -1.0,
				Now - CaptureAt, ShadersAtStart, PsoAtStart, StreamingAtStart, bWaitTimedOut ? TEXT("true") : TEXT("false"),
				A && A->I(azrw::P::PostExposureMode) >= 1 ? TEXT("true") : TEXT("false"), S.oceanTimeSec, S.cloudTimeSec, GpuMsCount > 0 ? GpuMsSum / GpuMsCount : 0.0));
			if (S.seqFrames > 0)
			{
				SeqFrame = 0;
				Stage = EStage::Sequence;
				return;
			}
			NextShot();
			return;
		}
		case EStage::Sequence:
		{
			const azrw::ShotSpec& S = List.shots[Index];
			if (GJpgPending > 24) return;      // 寫檔跟不上就等（固定時間步長，畫面內容不受影響；時間性的歷史會多疊幾格）
			if (SeqFrame >= S.seqFrames) { StageStart = Now; Stage = EStage::SequenceFlush; return; }
			if (S.seqSpeed != 0)
			{
				const double D = S.seqSpeed * (SeqFrame + 1) / 60.0, Yaw = FMath::DegreesToRadians(S.yawDeg), Pitch = FMath::DegreesToRadians(S.pitchDeg);
				if (AAzrDronePawn* Pawn = FindDrone())
					Pawn->Teleport(S.posM[0] + D * FMath::Cos(Pitch) * FMath::Cos(Yaw), S.posM[1] + D * FMath::Cos(Pitch) * FMath::Sin(Yaw), S.posM[2] + D * FMath::Sin(Pitch), S.yawDeg, S.pitchDeg);
			}
			RequestJpg(FPaths::Combine(OutDir, FromUtf8(S.name) + TEXT("_seq"), FString::Printf(TEXT("%04d.jpg"), SeqFrame++)));
			return;
		}
		case EStage::SequenceFlush:
			if (FScreenshotRequest::IsScreenshotRequested() || GJpgPending > 0) return;
			if (JpgHandle.IsValid()) { UGameViewportClient::OnScreenshotCaptured().Remove(JpgHandle); JpgHandle.Reset(); }
			NextShot();
			return;
		case EStage::FlySettle:
		case EStage::Fly:
		case EStage::FlyFlush:
			TickFly(DeltaSeconds);
			return;
		case EStage::PerfHold:
		case EStage::PerfRun:
			TickPerf(DeltaSeconds);
			return;
		case EStage::Watch:
			TickWatch(Now);
			return;
		case EStage::Done:
		default:
			return;
	}
}

AAzrDronePawn* AAzrShotRunner::FindDrone() const
{
	APlayerController* PC = GetWorld()->GetFirstPlayerController();
	return PC ? Cast<AAzrDronePawn>(PC->GetPawn()) : nullptr;
}

bool AAzrShotRunner::InitFly(const FString& Arg)
{
	TArray<FString> Parts;
	Arg.TrimQuotes().ParseIntoArray(Parts, TEXT(","));
	if (Arg.TrimQuotes().StartsWith(TEXT("@")))      // 路線檔：每列 8 個數字，第 9 個（選填）是垂直視角；中間用直線內插；方位不折回（可以大於 360）
	{
		TArray<FString> Lines;
		FFileHelper::LoadFileToStringArray(Lines, *Arg.TrimQuotes().RightChop(1));
		for (const FString& L : Lines)
		{
			TArray<FString> V;
			const int32 N = L.ParseIntoArray(V, TEXT(","));
			if ((N != 8 && N != 9) || !V[0].IsNumeric()) continue;
			TStaticArray<double, 9> R;
			for (int32 I = 0; I < 9; I++) R[I] = I < N ? FCString::Atod(*V[I]) : 0.0;      // 視角 0＝用預設
			FlyPath.Add(R);
		}
		if (FlyPath.Num() >= 2) FlyArgs = {0.0, 0.0, FlyPath.Last()[0], 0.0, 0.0, 0.0};
	}
	else for (const FString& S : Parts) FlyArgs.Add(FCString::Atod(*S));
	if (FlyArgs.Num() < 6 || FlyArgs[2] <= 0)
	{
		UE_LOG(LogAzrShots, Error, TEXT("-AzrFly 要 6 或 8 個數字，或 @路線檔：%s"), *Arg);
		FPlatformMisc::RequestExit(false, TEXT("AzrFly"));
		return true;
	}
	FlyArgs.SetNumZeroed(8);
	// -AzrFlyPlane=1：路線上飛的是 F-14，鏡頭跟著它；-AzrFlyCam="0:chase;18:side;30:front"＝第幾秒換到哪個角度（名稱、數字寫法、慢慢轉的寫法見 AzrPlanePath.h 的 CamByName、CamScript）
	int32 WantPlane = 0;
	if (FlyPath.Num() >= 2 && FParse::Value(FCommandLine::Get(), TEXT("AzrFlyPlane="), WantPlane) && WantPlane > 0)
	{
		std::vector<std::array<double, 4>> P;
		for (const TStaticArray<double, 9>& R : FlyPath) P.push_back({R[0], R[1], R[2], R[3]});
		PlanePath.Build(P);
		FString Cam;
		if (FParse::Value(FCommandLine::Get(), TEXT("AzrFlyCam="), Cam, false)) PlaneCams = azrw::plane::CamScript(ToUtf8(Cam.TrimQuotes()));
	}
	FlyPreset = TEXT("clear");
	FParse::Value(FCommandLine::Get(), TEXT("AzrPreset="), FlyPreset);
	bFlyDump = FParse::Param(FCommandLine::Get(), TEXT("AzrFlyDump"));
	FParse::Value(FCommandLine::Get(), TEXT("AzrFlyEvery="), FlyEvery);
	FlyEvery = FMath::Max(1, FlyEvery);
	if (FlyExec.IsEmpty() && FlyQueue.Num() == 0 && FlyTime <= 0) OutDir = TEXT("D:/Azure_Unreal/ue_shots/auto"), FParse::Value(FCommandLine::Get(), TEXT("AzrShotDir="), OutDir);
	OutDir.ReplaceInline(TEXT("\\"), TEXT("/"));
	IFileManager::Get().MakeDirectory(*OutDir, true);
	FlyCsv = TEXT("frame,sim_s,alt_ft,real_ms,x_m,y_m,z_m,yaw,pitch,roll,vfov,hour,cloud_dx_m,cloud_dy_m\n");
	FString PerfArg;
	if (FParse::Value(FCommandLine::Get(), TEXT("AzrPerf="), PerfArg, false))
	{
		bPerf = InitPerf(PerfArg);
		if (bPerf && bFlyDump) { UE_LOG(LogAzrShots, Error, TEXT("-AzrPerf 不可和 -AzrFlyDump 一起用（存圖會拖慢）")); bPerf = false; }
		if (!bPerf) { FPlatformMisc::RequestExit(false, TEXT("AzrPerf")); return true; }
	}
	Stage = EStage::FlySettle;
	SetActorTickEnabled(true);
	return true;
}

void AAzrShotRunner::PlaceFly(double T)
{
	if (FlyPath.Num() >= 2)
	{
		int32 J = FMath::Clamp(Algo::UpperBoundBy(FlyPath, T, [](const TStaticArray<double, 9>& R) { return R[0]; }), 1, FlyPath.Num() - 1);
		const TStaticArray<double, 9>&A = FlyPath[J - 1], &B = FlyPath[J];
		const double K = FMath::Clamp((T - A[0]) / FMath::Max(B[0] - A[0], 1e-6), 0.0, 1.0);
		double V[9];
		for (int32 I = 0; I < 9; I++) V[I] = FMath::Lerp(A[I], B[I], K);
		if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->SetParam(azrw::P::TimeHour, V[7]);
		if (AAzrDronePawn* Pawn = FindDrone(); Pawn && Jet)
		{
			const azrw::plane::PlaneState S = PlanePath.At(T); Jet->Apply(S);
			static const float CamMove = [] { float K = 4.f; FParse::Value(FCommandLine::Get(), TEXT("AzrFlyCamMove="), K); return FMath::Max(K, .001f); }();      // 換角度花幾秒
			azrw::plane::V3 C, L; if (V[8] > 1.0) Pawn->VerticalFovDeg = static_cast<float>(FMath::Clamp(V[8], 10.0, 90.0)); azrw::plane::PlaceCam(S, azrw::plane::ForFov(azrw::plane::CamAt(PlaneCams, T, CamMove), Pawn->VerticalFovDeg), C, L);      // 第 9 欄＝垂直視角；鏡頭距離跟著調，飛機大小不變
			const FRotator R = FRotationMatrix::MakeFromXZ(FVector(L.x, L.y, L.z), FVector(S.camUp.x, S.camUp.y, S.camUp.z)).Rotator();
			Pawn->RollDeg = R.Roll;
			Pawn->Teleport(C.x, C.y, C.z, R.Yaw, R.Pitch);
			const double SunEl = AAzrWeatherDirector::Find(GetWorld()) ? AAzrWeatherDirector::Find(GetWorld())->SunElevationDeg() : 30.0; Jet->UpdateFx(PlanePath, T, FVector(C.x, C.y, C.z) * 100.0, azrw::plane::NightAt(SunEl));
			// 這裡排在這一格更新鏡頭之後：不補更新的話，鏡頭會比飛機慢一格，飛機看起來遠好幾公尺，格率不穩時還會前後抖
			if (APlayerController* PC = GetWorld()->GetFirstPlayerController(); PC && PC->PlayerCameraManager) PC->PlayerCameraManager->UpdateCamera(0.f);
		}
		else if (Pawn)
		{
			Pawn->RollDeg = V[6];
			if (V[8] > 1.0) Pawn->VerticalFovDeg = static_cast<float>(FMath::Clamp(V[8], 10.0, 90.0));
			Pawn->Teleport(V[1], V[2], V[3], V[4], V[5]);
		}
		return;
	}
	const double K0 = FMath::Clamp(T / FlyArgs[2], 0.0, 1.0);
	// -AzrFlyTime=起,迄,月,日：錄影期間時刻從起走到迄（看下午到日落的連續變化）
	FString Clk; TArray<FString> CP;
	if (FParse::Value(FCommandLine::Get(), TEXT("AzrFlyTime="), Clk, false) && Clk.ParseIntoArray(CP, TEXT(",")) == 4)
		if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()))
		{
			Dir->SetParam(azrw::P::TimeMonth, FCString::Atod(*CP[2]));
			Dir->SetParam(azrw::P::TimeDay, FCString::Atod(*CP[3]));
			Dir->SetParam(azrw::P::TimeHour, FMath::Lerp(FCString::Atod(*CP[0]), FCString::Atod(*CP[1]), K0));
		}
	double Cycles = 0.0;      // -AzrFlyCycles=n：高度來回 n 趟（穿雲底測試用），水平照樣一直往前
	FParse::Value(FCommandLine::Get(), TEXT("AzrFlyCycles="), Cycles);
	const double K = Cycles > 0.0 ? 0.5 - 0.5 * FMath::Cos(2.0 * UE_DOUBLE_PI * Cycles * K0) : K0;
	const double Yaw = FMath::DegreesToRadians(FlyArgs[4]), Dist = FlyArgs[5] * K0 * FlyArgs[2];
	// -AzrOrbit=北ft,東ft,半徑m,起始角,轉幾度：繞著一點飛、鏡頭一直對著它（看一朵雲的每一面）；高度、秒數、俯仰照 -AzrFly
	FString Orb; TArray<FString> OP;
	if (FParse::Value(FCommandLine::Get(), TEXT("AzrOrbit="), Orb, false) && Orb.ParseIntoArray(OP, TEXT(",")) == 5)
	{
		const double Ang = FMath::DegreesToRadians(FCString::Atod(*OP[3]) + FCString::Atod(*OP[4]) * K0), Rad = FCString::Atod(*OP[2]);
		if (AAzrDronePawn* Pawn = FindDrone())
			Pawn->Teleport(FCString::Atod(*OP[0]) * 0.3048 + FMath::Cos(Ang) * Rad, FCString::Atod(*OP[1]) * 0.3048 + FMath::Sin(Ang) * Rad,
			               FMath::Lerp(FlyArgs[0], FlyArgs[1], K) * 0.3048, FMath::Fmod(FMath::RadiansToDegrees(Ang) + 180.0, 360.0), FlyArgs[3]);
		return;
	}
	if (AAzrDronePawn* Pawn = FindDrone())
		Pawn->Teleport(FlyArgs[6] * 0.3048 + FMath::Cos(Yaw) * Dist, FlyArgs[7] * 0.3048 + FMath::Sin(Yaw) * Dist,
		               FMath::Lerp(FlyArgs[0], FlyArgs[1], K) * 0.3048, FlyArgs[4], FlyArgs[3]);
}

void AAzrShotRunner::TickFly(float DeltaSeconds)
{
	const double Now = FPlatformTime::Seconds();
	if (Stage == EStage::FlySettle)
	{
		AAzrDronePawn* Pawn = FindDrone();
		AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
		if (!Pawn || !Dir) return;
		if (Frames++ == 0)
		{
			FString Msg;
			if (!Dir->ApplyPresetByName(FlyPreset, true, Msg)) UE_LOG(LogAzrShots, Warning, TEXT("%s"), *Msg);
			if (bPerf) AAzrWeatherGameMode::ApplyFlightLook(*Dir);
			FString FSet; TArray<FString> FP;      // -AzrFlySet=名稱=值,名稱=值：錄影時改總表參數
			if (FParse::Value(FCommandLine::Get(), TEXT("AzrFlySet="), FSet, false) && FSet.ParseIntoArray(FP, TEXT(",")) > 0)
				for (const FString& One : FP)
				{
					FString Kk, Vv;
					const int I = One.Split(TEXT("="), &Kk, &Vv) ? azrw::FindParam(TCHAR_TO_UTF8(*Kk)) : -1;
					if (I >= 0) Dir->SetParam(static_cast<azrw::P>(I), FCString::Atod(*Vv));
					else UE_LOG(LogAzrShots, Warning, TEXT("AzrFlySet 不認得：%s"), *One);
				}
			Dir->SetParam(azrw::P::TimeRate, 0.0);
			Dir->SetParam(azrw::P::TimeHour, 13.0);
			Dir->SetCloudClock(0.0, false);
			Pawn->bInputLocked = true;
			APlayerController* PC = GetWorld()->GetFirstPlayerController();
			if (PC && PC->GetHUD()) PC->GetHUD()->bShowHUD = false;
			StageStart = Now;
			int32 RX = 0, RY = 0;
			FParse::Value(FCommandLine::Get(), TEXT("AzrRenderX="), RX);
			FParse::Value(FCommandLine::Get(), TEXT("AzrRenderY="), RY);
			SetRenderSize(RX, RY);
			if (PlanePath.Valid())
			{
				Jet = GetWorld()->SpawnActor<AAzrF14>();
				if (Jet && !Jet->Build()) { Jet->Destroy(); Jet = nullptr; }      // 缺素材：照舊只飛鏡頭，記錄裡有錯誤
				if (Jet) Dir->bVolJet = true;
				if (Jet) PlaneCsv = TEXT("frame,sim_s,speed_ms,alpha,n_g,pitch,roll,yaw,throttle,ab,brake,sweep") + Jet->SurfaceCsv(true) + TEXT("\n");
			}
		}
		PlaceFly(0.0);
		Dir->SetCloudClock(0.0, false);      // 等待時風不吹，每次起飛雲都在同一個位置（12-26 第一次錄：等著色器時雲被吹走 27 km）
		// 著色器沒編完，雲整層不會畫：跟拍照一樣等編完（最多 15 分鐘），編完再等 240 格讓曝光、雲的歷史穩定
		int32 NSh = 0, NPso = 0, NStr = 0; PendingWork(NSh, NPso, NStr);
		if (NSh > 0 && Now - StageStart < 900.0) { if (Frames % 600 == 1) UE_LOG(LogAzrShots, Log, TEXT("起飛前等著色器：剩 %d"), NSh); Frames = 1 + Frames % 600; ReadyAt = 0; return; }
		if (!FAzrPrewarm::Get().Tick()) { Frames = 1 + Frames % 600; ReadyAt = 0; return; }      // 和自己飛的時候用同一套預熱
		if (ReadyAt == 0) { ReadyAt = Now; Frames = 1; UE_LOG(LogAzrShots, Log, TEXT("著色器剩 %d，等了 %.0f 秒，準備起飛"), NSh, Now - StageStart); if (!bPerf && !Dir->RecordingSkyOk()) { Stage = EStage::Done; FPlatformMisc::RequestExit(false, TEXT("AzrFly")); return; } }      // 雲、陽光拿錯就不錄
		int32 Warm = 240; FParse::Value(FCommandLine::Get(), TEXT("AzrFlySettle="), Warm);      // 雲端用 CPU 算圖時改小；預設不變
		if (Frames < Warm || Now - ReadyAt < 6.0) return;
		if (bPerf) { StartPerfHold(); return; }
		Frames = 0;
		FlyLastReal = Now;
		Stage = EStage::Fly;
		return;
	}
	if (Stage == EStage::Fly)
	{
		FAzrPrewarm::Get().Watch(DeltaSeconds);
		if (bFlyDump && GJpgPending > 24) return;
		static const float Skip = [] { float K = 1.f; FParse::Value(FCommandLine::Get(), TEXT("AzrFlySkip="), K); return K; }();      // -AzrFlySkip=8：一格跨 8 格的路程（雲端很慢，只抽看幾格用；風不會跟著跳）
		FlyTime += DeltaSeconds * Skip;
		PlaceFly(FlyTime);
		FString FX;      // -AzrFlyExec=指令：飛到第 2 格時在主控台打這個指令（ProfileGPU 看一格的時間花在哪）
		if (Frames == 2 && GEngine && (FlyExec.IsEmpty() ? FParse::Value(FCommandLine::Get(), TEXT("AzrFlyExec="), FX, false) : !(FX = FlyExec).IsEmpty())) GEngine->Exec(GetWorld(), *FX);
		// -AzrFlyWeather=rain@5：飛到第 5 秒時切成這種天氣，照遊戲裡的過渡慢慢變（錄晴轉雨用）
		FString FW, FWName, FWAt;
		if (!bFlyWeatherDone && FParse::Value(FCommandLine::Get(), TEXT("AzrFlyWeather="), FW, false) && FW.Split(TEXT("@"), &FWName, &FWAt) && FlyTime >= FCString::Atod(*FWAt))
		{
			bFlyWeatherDone = true;
			FString Msg;
			AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
			const bool bOk = Dir && Dir->ApplyPresetByName(FWName, false, Msg);
			UE_LOG(LogAzrShots, Log, TEXT("錄影第 %.1f 秒切天氣 %s：%s %s"), FlyTime, *FWName, bOk ? TEXT("成功") : TEXT("失敗"), *Msg);
		}
		{
			const AAzrDronePawn* Pawn = FindDrone();
			const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
			const azrw::DroneState Dr = Pawn ? Pawn->GetDrone() : azrw::DroneState();
			const FVector2D Wind = Dir ? Dir->GetCloudWindOffsetM() : FVector2D::ZeroVector;
			FlyCsv += FString::Printf(TEXT("%d,%.4f,%.0f,%.3f,%.3f,%.3f,%.3f,%.4f,%.4f,%.4f,%.3f,%.5f,%.3f,%.3f\n"), Frames, FlyTime, Dr.z / 0.3048, (Now - FlyLastReal) * 1000.0,
			                          Dr.x, Dr.y, Dr.z, FMath::RadiansToDegrees(Dr.heading), FMath::RadiansToDegrees(Dr.pitch), Pawn ? Pawn->RollDeg : 0.0, Pawn ? Pawn->VerticalFovDeg : 60.f,
			                          Dir ? Dir->Applied()[azrw::P::TimeHour] : 0.0, Wind.X, Wind.Y);
		}
		if (Jet)
		{
			const azrw::plane::PlaneState S = PlanePath.At(FlyTime);
			PlaneCsv += FString::Printf(TEXT("%d,%.4f,%.1f,%.2f,%.2f,%.3f,%.3f,%.3f,%.3f,%.3f,%.3f,%.3f"), Frames, FlyTime, S.speed, S.alphaDeg, S.nG, S.pitch, S.roll, S.yaw, S.throttle, S.ab, S.brake, S.sweep) + Jet->SurfaceCsv(false) + TEXT("\n");
		}
		FlyLastReal = Now;
		if (bFlyDump && Frames % FlyEvery == 0) RequestJpg(FPaths::Combine(OutDir, FString::Printf(TEXT("fly_%05d.jpg"), Frames)));
		Frames++;
		// 在輸出資料夾放一個 stop.txt 就提早正常結束（不用強制關）
		const bool bStop = Frames % 60 == 0 && IFileManager::Get().FileExists(*FPaths::Combine(OutDir, TEXT("stop.txt")));
		if (FlyTime < FlyArgs[2] && !bStop) return;
		FFileHelper::SaveStringToFile(FlyCsv, *FPaths::Combine(OutDir, TEXT("fly_frames.csv")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
		if (Jet) FFileHelper::SaveStringToFile(PlaneCsv, *FPaths::Combine(OutDir, TEXT("fly_plane.csv")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
		UE_LOG(LogAzrShots, Log, TEXT("自動飛行完成：%d 格 → %s"), Frames, *OutDir);
		StageStart = Now;
		Stage = EStage::FlyFlush;
		return;
	}
	if (Now - StageStart < 3.0 || GJpgPending > 0) return;      // 等最後幾張截圖寫完
	if (FlyAgain()) return;
	Stage = EStage::Done;
	NaniteWatch().Report(OutDir);
	FPlatformMisc::RequestExit(false, TEXT("AzrFly"));
}

// -AzrFlyAgain=檔案：雲端載入一次要十幾分鐘，所以飛完不關，等這個檔出現。每行一個主控台指令（例如 recompileshaders changed），
//   「fly 路線檔 每秒幾格 輸出資料夾 [起飛後打的指令…]」＝從頭再飛一趟，「quit」＝關掉。一趟飛完自動接下一行
bool AAzrShotRunner::FlyAgain()
{
	FString File; if (!FParse::Value(FCommandLine::Get(), TEXT("AzrFlyAgain="), File)) return false;
	TArray<FString> Lines;
	if (FPaths::FileExists(File)) { FFileHelper::LoadFileToStringArray(Lines, *File); IFileManager::Get().Delete(*File); FlyQueue = Lines; }
	if (FlyQueue.Num() == 0) { FPlatformProcess::Sleep(1.f); return true; }
	const FString L = FlyQueue[0]; FlyQueue.RemoveAt(0); TArray<FString> W; L.ParseIntoArrayWS(W); if (W.Num() == 0) return true;
	UE_LOG(LogAzrShots, Display, TEXT("再飛指令：%s"), *L);
	if (W[0] == TEXT("quit")) { FlyQueue.Reset(); return false; }
	if (W[0] != TEXT("fly") || W.Num() < 4) { GEngine->Exec(GetWorld(), *L); return true; }
	FlyPath.Reset(); FlyArgs.Reset(); OutDir = W[3]; IFileManager::Get().MakeDirectory(*OutDir, true); FlyExec.Reset(); for (int32 I = 4; I < W.Num(); I++) FlyExec += (I > 4 ? TEXT(" ") : TEXT("")) + W[I];
	InitFly(TEXT("@") + W[1]); FlyTime = 0; ReadyAt = 0; Frames = 1; StageStart = FPlatformTime::Seconds();
	static double Step = 0.0; Step = 1.0 / FMath::Max(FCString::Atod(*W[2]), 0.1);      // 一格幾秒要在遊戲這一拍以外設，在裡面設會被引擎還原（5.9）
	static const FDelegateHandle Begin = FCoreDelegates::OnBeginFrame.AddLambda([] { if (Step > 0.0) { FApp::SetFixedDeltaTime(Step); Step = 0.0; } });
	GEngine->Exec(GetWorld(), TEXT("azr.Nuke clear")); return true;
}

void AAzrShotRunner::Finish()
{
	Stage = EStage::Done;
	NaniteWatch().Report(OutDir);
	const FString Json = FString::Printf(TEXT("{\n  \"shots\": [\n%s\n  ],\n  \"failed\": %d\n}\n"), *FString::Join(Results, TEXT(",\n")), Failed);
	FFileHelper::SaveStringToFile(Json, *FPaths::Combine(OutDir, TEXT("shots_result.json")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
	UE_LOG(LogAzrShots, Log, TEXT("自動截圖完成：%d 張，失敗 %d"), Results.Num(), Failed);
	if (FParse::Param(FCommandLine::Get(), TEXT("AzrShotWatch")) && !ListPath.IsEmpty())
	{
		StageStart = FPlatformTime::Seconds();
		Stage = EStage::Watch;
		return;
	}
	FPlatformMisc::RequestExit(false, TEXT("AzrShots"));
}

void AAzrShotRunner::TickWatch(double Now)
{
	const FString Go = ListPath + TEXT(".go");
	TArray<FString> Lines;
	bool bQuit = Now - StageStart > 1800.0;      // 半小時沒有新工作就自己關，不留在使用者電腦上
	if (!bQuit)
	{
		if (!IFileManager::Get().FileExists(*Go) || !FFileHelper::LoadFileToStringArray(Lines, *Go)) return;
		IFileManager::Get().Delete(*Go);
	}
	for (const FString& L : Lines)
	{
		TArray<FString> W;
		L.TrimStartAndEnd().ParseIntoArrayWS(W);
		if (W.Num() == 0) continue;
		if (W[0] == TEXT("quit")) bQuit = true;
		else if (W[0] == TEXT("exec") && GEngine) GEngine->Exec(GetWorld(), *L.TrimStartAndEnd().RightChop(5));
#if WITH_EDITORONLY_DATA
		else if (W[0] == TEXT("tex") && W.Num() == 3)
		{
			UTexture2D* T = LoadObject<UTexture2D>(nullptr, *W[1]);
			FImage Img;
			if (T && FImageUtils::LoadImage(*W[2], Img)) { T->Source.Init(Img); T->PostEditChange(); }
			else UE_LOG(LogAzrShots, Error, TEXT("換貼圖失敗：%s"), *L);
		}
#endif
	}
	if (bQuit) { Stage = EStage::Done; FPlatformMisc::RequestExit(false, TEXT("AzrShots")); return; }
	FString Text;
	std::string Err;
	azrw::ShotList New;
	if (!FFileHelper::LoadFileToString(Text, *ListPath) || !azrw::ParseShotList(ToUtf8(Text), New, Err))
	{
		UE_LOG(LogAzrShots, Error, TEXT("重讀清單失敗：%s"), *FromUtf8(Err));
		StageStart = Now;
		return;
	}
	List = New;
	Index = 0;
	Results.Reset();
	Failed = 0;
	StageStart = 0;
	Stage = EStage::Start;
}
