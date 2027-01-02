// 島的影子圖：背景算好「多高以下照不到太陽」，分很多格慢慢傳上去；畫面每點查兩次（算法 Core/AzrIslandShadow.h，著色器 AzrIsleShadow.ush）
//   三張輪流：太陽從 A 走到 B 時，背景算再下一步的 C；走到 B 就換成 B→C。混幾成是看太陽真的走到哪，不看時間，所以影子跟太陽一起連續走。
//   換時刻、快轉太快：當格整張重算，不等。
//   一關有好幾座島：全部拼在一張（排法 azr::ground::PackIsles），最下面一列記每座島的中心和邊長；太陽只有一個，方向共用，著色器每座都查，取最暗的
//   開著時島和樹不必再投引擎的影子，引擎的影子圖只剩飛機、船這些會動的東西，每格照算
#include "AzrWeatherDirector.h"
#include "AzrShadowHalf.h"
#include "Async/ParallelFor.h"
#include "Components/DirectionalLightComponent.h"
#include "Core/AzrIslandShadow.h"
#include "Core/AzrTrueSun.h"
#include "Engine/Texture2D.h"
#include "EngineUtils.h"
#include "Ground/AzrIslandActor.h"
#include "HAL/IConsoleManager.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Tasks/Task.h"
#include "UObject/Package.h"
#include "ProfilingDebugging/CsvProfiler.h"

CSV_DEFINE_CATEGORY(AzrShadowCut, true);

DEFINE_LOG_CATEGORY_STATIC(LogAzrIsleShadow, Log, All);

namespace
{
TAutoConsoleVariable<int32> CVarOwn(TEXT("azr.PlaneOwnShadow"), 0, TEXT("（azr.IsleShadowMap 1 時才生效，第二、三關不用）島和樹都改查圖以後，引擎那套管到幾十公里的虛擬影子圖只剩飛機、船在用，每格約 1.1 毫秒。1＝整套關掉，改成引擎內建的一架飛機一張小影子圖；自機投在海上、地上的影子用算的（AzrPlaneShade.ush）。0＝照舊"));
TAutoConsoleVariable<int32> CVarIsleMap(TEXT("azr.IsleShadowMap"), 1, TEXT("（azr.TrueSun 1、azr.CloudVol 1 才生效）0＝島和樹的影子由引擎每格重畫；1＝改查算好的影子圖，島和樹不再投引擎的影子；2＝查圖，但島和樹照樣投（量時間、看近處細部用）"));
TAutoConsoleVariable<int32> CVarNightSkip(TEXT("azr.NightShadowSkip"), 0, TEXT("（夜晚還沒並排過，先關）1＝太陽或月亮已經照不到海面和島時，不畫它的影子（畫面一樣）；0＝照畫"));
TAutoConsoleVariable<int32> CVarNear(TEXT("azr.SunShadowNear"), 0, TEXT("（azr.IsleShadowMap 1 時才生效）引擎的影子圖管到第幾圈，只剩飛機要畫；17＝約 850～1,700 m【提案】、15＝那個的四分之一。更遠的機影用算的（AzrPlaneShade.ush）。0＝照舊管 80 km 以上"));
TAutoConsoleVariable<float> CVarIsleFillCast(TEXT("azr.IsleFillCast"), 0.f, TEXT("（azr.IsleShadowMap 1 時才生效）朝著太陽、但被別的山擋住的坡，天空光補幾成：0＝只看坡朝哪邊（以前的，補四成）；1＝和背光坡一樣補滿【提案，並排看過才開】"));
TAutoConsoleVariable<float> CVarContact(TEXT("azr.SunContact"), 0.f, TEXT("（azr.IsleShadowMap 1 時才生效）幾公尺以內的小影子由螢幕上的深度找（引擎的 Contact Shadow），補山影圖一格 15 m 畫不出的岩縫、石頭。0＝不補"));

constexpr int32 kN = 2048;             // 一格約 15 m，島的高度資料一格 13.7 m
constexpr double kStepDeg = 0.2;       // 太陽走這麼多就要下一張：8 倍速約 6 秒一張【提案】
constexpr double kMinStepSec = 0.75;   // 時間快轉時，一張至少撐這麼久（來得及算和傳）
constexpr double kMaxStepDeg = 2.0;    // 再快就每次整張重算
constexpr int32 kBandBytes = 256 * 1024;      // 每格至少傳這麼多：一座島 64 格傳完，第一關七座 160 格

struct FAim { double Az = 0, El = 0; };
/** 從 A 到 B 差幾度（方位照仰角收窄） */
FVector2D AimDelta(const FAim& A, const FAim& B)
{
	return FVector2D(FMath::FindDeltaAngleDegrees(A.Az, B.Az) * FMath::Cos(FMath::DegreesToRadians(0.5 * (A.El + B.El))), B.El - A.El);
}
FAim AimMove(const FAim& A, const FVector2D& D) { return {A.Az + D.X / FMath::Max(0.05, FMath::Cos(FMath::DegreesToRadians(A.El))), A.El + D.Y}; }
}

struct FAzrIsleShadowState
{
	struct FIsle { TSharedPtr<const azrw::IsleHeights> H; azrw::IsleShadowArea Area; azr::ground::AtlasTile At; };
	TArray<FIsle> Isles;
	TArray<azrw::IsleShadowMap> Map[3];      // 每座島一份；方向、斜率都一樣
	int32 Serial = 0, Total = 0;      // Total＝全部的島加起來幾個位元組
	FAim Aim[3], Last;
	FVector2D Rate = FVector2D::ZeroVector;      // 每秒幾度
	UE::Tasks::FTask Job;
	int32 A = 0, B = 0, Next = -1, Isle = 0, Row = 0;      // Next＝正在算或正在傳的那張；Isle、Row＝傳到第幾座島的第幾列
	bool bHave = false, bSun = true;
	double Mix = 1.0, K0 = 0.0;      // K0＝換到這一段時太陽已經走了幾成：從那裡開始混，換張的那一格才不會跳
	~FAzrIsleShadowState() { if (Job.IsValid()) Job.Wait(); }
};

static void SendRows(UTexture2D* T, const azr::ground::AtlasTile& At, const azrw::IsleShadowMap& M, int32 Row, int32 Rows)
{
	const uint32 Pitch = At.n * 4;
	uint8* Copy = static_cast<uint8*>(FMemory::Malloc(SIZE_T(Pitch) * Rows));
	FMemory::Memcpy(Copy, M.px.data() + SIZE_T(Row) * At.n * 2, SIZE_T(Pitch) * Rows);
	T->UpdateTextureRegions(0, 1, new FUpdateTextureRegion2D(At.x, At.y + Row, 0, 0, At.n, Rows), Pitch, 4, Copy,
		[](uint8* D, const FUpdateTextureRegion2D* R) { FMemory::Free(D); delete R; });
}

bool AAzrWeatherDirector::IsleShadowReplacesCasters() const { return IsleSh && IsleSh->bHave && CVarIsleMap.GetValueOnGameThread() == 1; }

void AAzrWeatherDirector::UpdateIsleShadow(double Dt)
{
	// 已經照不到地面的那盞燈不畫影子
	if (bTrueSunWas && SunLight && MoonLight)
	{
		const bool bSkip = CVarNightSkip.GetValueOnGameThread() > 0;
		const bool bSunCast = !bSkip || LastSunSurf > 0.f, bMoonCast = !bSkip || LastMoonSpec > 0.f || WarmNight();
		if (bool(SunLight->CastShadows) != bSunCast) SunLight->SetCastShadows(bSunCast);
		if (bool(MoonLight->CastShadows) != bMoonCast) MoonLight->SetCastShadows(bMoonCast);
	}

	const bool bWant = CVarIsleMap.GetValueOnGameThread() > 0 && bTrueSunWas && bSunShadowOn;
	// 掛在月光上的材質：島影（azr.IsleShadowMap）和月光下的雲影（azr.MoonCloudShadow）共用。真的太陽光一開就先載好，天黑時才不會卡一下
	if (bTrueSunWas && bSunShadowOn && !IsleMoonMid && !bIsleMoonTried)
	{
		bIsleMoonTried = true;
		IsleMoonMat = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Materials/M_AzrIsleShadow.M_AzrIsleShadow"));
		if (IsleMoonMat) { IsleMoonMid = UMaterialInstanceDynamic::Create(IsleMoonMat, this); BindSky(IsleMoonMid); }
		else UE_LOG(LogAzrIsleShadow, Warning, TEXT("找不到 M_AzrIsleShadow（先用 AZR_GROUND_ONLY=ocean_v2 跑 build_ground_content.py）：月光下沒有雲影"));
	}
	const AAzrIslandActor* Isle = AAzrIslandActor::Find(GetWorld());
	if (Isle && Isle->GetSerial() != IsleShSerial)      // 換關：島重建過
	{
		if (IsleShTex.Num() > 0) for (TObjectIterator<UMaterialInstanceDynamic> It; It; ++It) for (const FName N : {FName(TEXT("AzrIsA")), FName(TEXT("AzrIsB"))})      // 材質還抓著上一關的圖，那兩張（各 37.5 MB）就一直佔著顯示卡（12-31 遊戲電腦），換回空的
			if (UTexture* T = nullptr, *D = nullptr; It->GetTextureParameterValue(FHashedMaterialParameterInfo(N), T) && IsleShTex.Contains(T) && It->GetTextureParameterDefaultValue(FHashedMaterialParameterInfo(N), D) && D) It->SetTextureParameterValue(N, D);
		IsleSh.Reset(); IsleShTex.Reset(); bIsleShTried = false; IsleShSerial = Isle->GetSerial();
	}
	if (bWant && !IsleSh && !bIsleShTried)
	{
		if (!Isle || !Isle->HasActorBegunPlay()) return;      // 島還沒建好：下一格再看
		bIsleShTried = true;
		TSharedPtr<FAzrIsleShadowState> S = MakeShared<FAzrIsleShadowState>();
		const TArray<const AAzrIslandActor*> All = Isle->AllIsles();
		bool bOk = All.Num() > 0; std::vector<int> Sizes;
		for (int32 I = 0; I < All.Num(); I++)
		{
			FAzrIsleShadowState::FIsle One; One.H = All[I]->GetRockHeights();
			if (One.H) One.Area = azrw::FitIsleShadow(*One.H, All.Num() > 1);
			bOk &= One.Area.ok; Sizes.push_back(azr::ground::IsleTileN(I, kN, One.Area.sizeM, azr::ground::kIsleShadowCellM, azr::ground::kIsleShadowStep)); S->Total += Sizes.back() * Sizes.back() * 4; S->Isles.Add(MoveTemp(One));
		}
		const azr::ground::IslePack Pack = azr::ground::PackIsles(Sizes, azr::ground::kIsleShadowStep);
		for (int32 I = 0; I < All.Num(); I++) S->Isles[I].At = Pack.t[size_t(I)];
		if (All.Num() == 0) return;      // 這一關沒有島
		if (!bOk || !IsleMoonMat)
		{
			UE_LOG(LogAzrIsleShadow, Warning, TEXT("島的影子圖沒開：%s。島和樹照舊由引擎投影子"), bOk ? TEXT("缺 M_AzrIsleShadow（先用 AZR_GROUND_ONLY=ocean_v2 跑 build_ground_content.py）") : TEXT("沒有立體島的高度檔"));
			return;
		}
		for (int32 I = 0; I < 3; I++)
		{
			const int32 W = Pack.w, Rows = Pack.h, H = All.Num() > 1 ? Rows + 1 : Rows;
			UTexture2D* T = UTexture2D::CreateTransient(W, H, PF_G16R16);
			uint16* P = static_cast<uint16*>(T->GetPlatformData()->Mips[0].BulkData.Lock(LOCK_READ_WRITE));
			FMemory::Memzero(P, SIZE_T(W) * H * 4);
			for (int32 K = 0; H > Rows && K < All.Num(); K++)      // 最下面一列：第 3K 格＝中心 X、Y，第 3K＋1 格＝邊長（都是 2 m 一級，中心加 65,536）和拼圖裡的邊長（像素），第 3K＋2 格＝拼圖裡的左上角
			{
				uint16* Q = P + (SIZE_T(Rows) * W + K * 3) * 2; const azrw::IsleShadowArea& Ar = S->Isles[K].Area;
				Q[0] = uint16(FMath::RoundToInt32((Ar.cx + 65536.0) / 2)); Q[1] = uint16(FMath::RoundToInt32((Ar.cy + 65536.0) / 2)); Q[2] = uint16(FMath::RoundToInt32(Ar.sizeM / 2)); Q[3] = uint16(S->Isles[K].At.n); Q[4] = uint16(S->Isles[K].At.x); Q[5] = uint16(S->Isles[K].At.y);
			}
			T->GetPlatformData()->Mips[0].BulkData.Unlock();
			T->SRGB = false;
			T->Filter = TF_Bilinear;
			T->AddressX = T->AddressY = TA_Clamp;
			T->NeverStream = true;
			T->UpdateResource();
			IsleShTex.Add(T);
		}
		IsleSh = S;
		UE_LOG(LogAzrIsleShadow, Log, TEXT("島的影子圖：%d 座島，主島 %d×%d、一格 %.1f m，每張 %d×%d，三張共 %.0f MB"), All.Num(), kN, kN, S->Isles[0].Area.sizeM / kN, Pack.w, Pack.h, 12.0 * Pack.w * Pack.h / 1048576.0);
	}

	if (!bWant && IsleSh) IsleSh->bHave = false;
	if (bWant && IsleSh)
	{
		FAzrIsleShadowState& S = *IsleSh;
		// 太陽還照得到就跟太陽，沉下去以後換月亮（月光比日光暗四十萬倍，同時在天上時看不到月影）
		const bool bSun = LastSunSurf > 0.f || LastMoonSpec <= 0.f;
		const FRotator R = (bSun ? SunLight : MoonLight)->GetComponentRotation();
		const FVector To = -R.Vector();      // 指向太陽；X 北、Y 東
		const FAim Now{FMath::RadiansToDegrees(FMath::Atan2(To.Y, To.X)), FMath::RadiansToDegrees(FMath::Asin(FMath::Clamp(To.Z, -1.0, 1.0)))};

		const auto Build = [&S](int32 K, const FAim& T) { S.Aim[K] = T; S.Map[K].SetNum(S.Isles.Num()); for (int32 I = 0; I < S.Isles.Num(); I++) azrw::BuildIsleShadow(*S.Isles[I].H, S.Isles[I].Area, S.Isles[I].At.n, T.Az, T.El, S.Map[K][I]); };
		const FVector2D Moved = AimDelta(S.Last, Now);
		if (S.bHave && bSun == S.bSun && Dt > 1e-4) S.Rate = FMath::Lerp(S.Rate, Moved / Dt, 0.2);

		// 太陽走到 A→B 的哪裡
		double Off = 0.0;
		const auto Along = [&]()
		{
			const FVector2D Seg = AimDelta(S.Aim[S.A], S.Aim[S.B]), P = AimDelta(S.Aim[S.A], Now);
			const double L2 = Seg.SizeSquared();
			const double K = L2 > 1e-10 ? FVector2D::DotProduct(P, Seg) / L2 : 1.0;
			Off = (P - Seg * FMath::Clamp(K, 0.0, 1.0)).Size();
			S.Mix = FMath::Clamp((K - S.K0) / (1.0 - S.K0), 0.0, 1.0);
			return K;
		};
		const double Speed = S.Rate.Size(), Step = FMath::Max(kStepDeg, Speed * kMinStepSec);
		double K = S.bHave ? Along() : 0.0;
		if (S.bHave && K >= 1.0 && S.Next >= 0 && S.Isle >= S.Isles.Num())
		{
			S.A = S.B; S.B = S.Next; S.Next = -1; S.K0 = 0.0;
			S.K0 = FMath::Clamp(Along(), 0.0, 0.9);
			K = Along();
		}
		// 換時刻、快轉太快、倒轉：這一格就整張重算（約幾十分之一秒，分給所有核心）
		if (!S.bHave || bSun != S.bSun || Off > FMath::Max(0.3, 0.6 * FMath::Min(Step, kMaxStepDeg)))
		{
			if (S.Job.IsValid()) S.Job.Wait();
			if (S.bHave && bSun != S.bSun) S.Rate = FVector2D::ZeroVector;
			S.Aim[0] = Now;
			S.Map[0].SetNum(S.Isles.Num());
			for (int32 I = 0; I < S.Isles.Num(); I++) azrw::BeginIsleShadow(S.Isles[I].At.n, Now.Az, Now.El, S.Map[0][I]);
			ParallelFor(64 * S.Isles.Num(), [&S](int32 Q) { const FAzrIsleShadowState::FIsle& O = S.Isles[Q / 64]; const int32 J = Q % 64, R = O.At.n / 64; azrw::BuildIsleShadowRows(*O.H, O.Area, S.Map[0][Q / 64], J * R, (J + 1) * R); });
			for (int32 I = 0; I < S.Isles.Num(); I++) SendRows(IsleShTex[0], S.Isles[I].At, S.Map[0][I], 0, S.Isles[I].At.n);
			S.A = S.B = 0; S.Next = -1; S.Mix = 1.0; S.K0 = 0.0; S.bHave = true; S.bSun = bSun;
			UE_LOG(LogAzrIsleShadow, Log, TEXT("影子圖整張重算：%s 方位 %.2f、仰角 %.2f"), bSun ? TEXT("太陽") : TEXT("月亮"), Now.Az, Now.El);
		}
		// 準備下一張
		if (S.Next < 0 && Speed > 1e-5 && Step <= kMaxStepDeg)
		{
			S.Next = 0;
			while (S.Next == S.A || S.Next == S.B) S.Next++;
			S.Row = S.Isle = 0;
			const FAim From = S.A == S.B ? Now : S.Aim[S.B], Target = AimMove(From, S.Rate * (Step / Speed));
			const int32 N = S.Next;
			S.Job = UE::Tasks::Launch(TEXT("AzrIsleShadow"), [Build, N, Target] { Build(N, Target); }, UE::Tasks::ETaskPriority::BackgroundNormal);
		}
		else if (S.Next >= 0 && S.Isle < S.Isles.Num() && S.Job.IsCompleted())
		{
			// 至少在太陽走完三分之一步以前傳完：格數低、快轉時一格多傳一點
			for (int64 Left = FMath::Max<int64>(kBandBytes, FMath::CeilToInt64(S.Total * 3.0 * Dt * Speed / Step)); Left > 0 && S.Isle < S.Isles.Num();)
			{
				const azr::ground::AtlasTile& At = S.Isles[S.Isle].At;
				const int32 Rows = int32(FMath::Min<int64>(At.n - S.Row, FMath::Max<int64>(1, Left / (At.n * 4))));
				SendRows(IsleShTex[S.Next], At, S.Map[S.Next][S.Isle], S.Row, Rows);
				Left -= int64(Rows) * At.n * 4; S.Row += Rows;
				if (S.Row >= At.n) { S.Row = 0; S.Isle++; }
			}
		}
		S.Last = Now;
	}

	UpdatePlaneOwnShadow();
	UpdateSunShadowNear(!bPlaneOwn && IsleShadowReplacesCasters() && CVarNear.GetValueOnGameThread() > 0);
	const float Contact = IsleShadowReplacesCasters() ? 100.f * FMath::Clamp(CVarContact.GetValueOnGameThread(), 0.f, 200.f) : 0.f;
	for (UDirectionalLightComponent* Li : {SunLight.Get(), MoonLight.Get()})
		if (Li && Li->ContactShadowLength != Contact) { Li->ContactShadowLengthInWS = true; Li->ContactShadowLength = Contact; Li->MarkRenderStateDirty(); }
	const bool bHave = IsleSh && IsleSh->bHave, bMoonCloud = bSunShadowOn && IsleMoonMid && CloudShadowFromMoon(), bMoon = (bHave && !IsleSh->bSun) || bMoonCloud || (WarmNight() && GFrameCounter % 8 >= 4 && IsleMoonMid);      // 讀取時前 4 格不掛材質、後 4 格掛：天亮換光那一下月光會有一格是沒掛的
	ApplyIsleShadow(SunShadowMid, true);
	ApplyIsleShadow(IsleMoonMid, false);
	if (IsleMoonMid)
	{
		// 月光下的雲影：濃度和太陽同一個規則（導演 12-27「看月亮的高度，跟太陽一樣規則」），仰角 3 度以下慢慢收（AzrSun_Vol）
		static const IConsoleVariable* HighVar = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.CloudHigh"));
		IsleMoonMid->SetScalarParameterValue(TEXT("SunVolShadow"), bMoonCloud ? 1.f + VolShadowUp() + (HighVar ? FMath::Clamp(HighVar->GetInt(), 0, 3) : 0) : 0.f);
		IsleMoonMid->SetScalarParameterValue(TEXT("SunVolShadowK"), bMoonCloud ? MoonCloudShadowK() : 0.f);
	}
	if (MoonLight && bTrueSunWas && bMoon != bIsleMoonOn)
	{
		MoonLight->SetLightFunctionMaterial(bMoon ? IsleMoonMid.Get() : nullptr);
		MoonLight->SetLightFunctionFadeDistance(3e7f);
		MoonLight->SetLightFunctionDisabledBrightness(1.f);
		MoonLight->MarkRenderStateDirty();
	}
	bIsleMoonOn = bTrueSunWas && bMoon;
	AzrSetShadowHalf(0, bSunShadowOn ? SunShadowMid.Get() : nullptr);
	AzrSetShadowHalf(1, bIsleMoonOn ? IsleMoonMid.Get() : nullptr);
	if (MoonGroundLight)
	{
		UMaterialInterface* Want = bIsleMoonOn ? IsleMoonMid.Get() : nullptr;
		if (MoonGroundLight->LightFunctionMaterial != Want)
		{
			MoonGroundLight->SetLightFunctionMaterial(Want);
			MoonGroundLight->SetLightFunctionFadeDistance(3e7f);
			MoonGroundLight->SetLightFunctionDisabledBrightness(1.f);
			MoonGroundLight->MarkRenderStateDirty();
		}
		const bool bCast = !(bHave && (!IsleSh->bSun || WarmNight()));      // 山影圖沒開時用引擎的影子
		if (bool(MoonGroundLight->CastShadows) != bCast) MoonGroundLight->SetCastShadows(bCast);
	}
}

/**
 * 一架飛機一張的小影子圖，引擎原本的數字是給站在地上的東西用的：擋光的離表面不到全長的 1／60（F-14 約 40 cm）影子會變淡，再加上偏移最多約 47 cm。
 * 機翼後緣離機背只有約 8 cm，那道細影子就不見了（ROG 01-02 停格圖）。第一關只有飛機用這種影子，跟著開關一起換、一起還原【提案】。
 * 變淡改 1500（約 1.6 cm），正對太陽的面偏移改 2。影子邊緣的柔化從 5x5 格改 3x3 格（ShadowQuality 3）：柔化越寬，斜的面越要往外推才不會自己擋到自己，
 * 推多了翼縫那道又變淺（ROG 01-03：斜率 9 時那道從 138 淺到 165）。窄一點，斜率 6、最多 3 倍就夠：左主翼差 .5%，那道和最深的那版一樣深
 */
static const TPair<const TCHAR*, float> kOwnSet[] = {{TEXT("r.Shadow.TransitionScale"), 1500.f}, {TEXT("r.Shadow.PerObjectDirectionalDepthBias"), 2.f}, {TEXT("r.Shadow.PerObjectDirectionalSlopeDepthBias"), 6.f}, {TEXT("r.Shadow.ShadowMaxSlopeScaleDepthBias"), 3.f}, {TEXT("r.Shadow.TexelsPerPixel"), 2.5f}, {TEXT("r.ShadowQuality"), 3.f}};

void AAzrWeatherDirector::UpdatePlaneOwnShadow()
{
	// 只照地面的月光晚一點才建，所以每格看：距離不是 0，天亮換光那一下會改用串接影子
	if (MoonGroundLight) if (const float Want = bPlaneOwn ? 0.f : GetDefault<UDirectionalLightComponent>()->DynamicShadowDistanceMovableLight; MoonGroundLight->DynamicShadowDistanceMovableLight != Want) MoonGroundLight->SetDynamicShadowDistanceMovableLight(Want);
	// 打開以後，換關、重建島時影子圖會空一下：不跟著關，不然引擎要把全部東西重新登記兩次
	const bool bOn = bPlaneOwnOk && SunLight && MoonLight && CVarOwn.GetValueOnGameThread() > 0 && (bPlaneOwn || IsleShadowReplacesCasters()); if (bOn == bPlaneOwn) return;
	static IConsoleVariable* const V = IConsoleManager::Get().FindConsoleVariable(TEXT("r.Shadow.Virtual.Enable")); if (!V) return;
	bPlaneOwn = bOn;
	static_assert(UE_ARRAY_COUNT(kOwnSet) == UE_ARRAY_COUNT(OwnWas)); for (int32 I = 0; I < UE_ARRAY_COUNT(kOwnSet); I++) if (IConsoleVariable* const S = IConsoleManager::Get().FindConsoleVariable(kOwnSet[I].Key)) { if (bOn) OwnWas[I] = S->GetFloat(); S->SetWithCurrentPriority(bOn ? kOwnSet[I].Value : OwnWas[I]); }
	if (bOn)
	{
		VirtualWas = V->GetInt(); SunReachWas = SunLight->DynamicShadowDistanceMovableLight; MoonReachWas = MoonLight->DynamicShadowDistanceMovableLight;
		SunLight->SetDynamicShadowDistanceMovableLight(0.f); MoonLight->SetDynamicShadowDistanceMovableLight(0.f); if (VirtualWas) V->SetWithCurrentPriority(0);      // 距離設 0：引擎才不會改用一圈圈的串接影子
	}
	else { SunLight->SetDynamicShadowDistanceMovableLight(SunReachWas); MoonLight->SetDynamicShadowDistanceMovableLight(MoonReachWas); if (VirtualWas) V->SetWithCurrentPriority(VirtualWas); }
	UE_LOG(LogTemp, Display, TEXT("影子：%s"), bOn ? TEXT("一架飛機一張小影子圖，虛擬影子圖關掉") : TEXT("還原成虛擬影子圖"));
}

void AAzrWeatherDirector::UpdateSunShadowNear(bool bOn)
{
	static IConsoleVariable* Last = IConsoleManager::Get().FindConsoleVariable(TEXT("r.Shadow.Virtual.Clipmap.LastLevel"));
	if (Last) { CSV_CUSTOM_STAT(AzrShadowCut, SunLastLevel, Last->GetInt(), ECsvCustomStatOp::Set); }      // 上一格用的圈數：平常 22、azr.SunShadowNear 17 時 17
	if (!Last || (!bOn && ShadowLevelWas < 0)) return;
	if (bOn && ShadowLevelWas < 0) ShadowLevelWas = Last->GetInt();
	const int32 Want = bOn ? FMath::Clamp(CVarNear.GetValueOnGameThread(), 13, ShadowLevelWas) : ShadowLevelWas;
	if (Last->GetInt() != Want) Last->SetWithCurrentPriority(Want);
	if (!bOn) ShadowLevelWas = -1;
}

void AAzrWeatherDirector::EndIsleShadow()
{
	UpdateSunShadowNear(false); bPlaneOwnOk = false; UpdatePlaneOwnShadow();
	if (SunLight && !SunLight->CastShadows) SunLight->SetCastShadows(true);
	if (MoonLight && bIsleMoonOn && !bMoonShadowOn) { MoonLight->SetLightFunctionMaterial(nullptr); MoonLight->MarkRenderStateDirty(); }
	bIsleMoonOn = false;
}

void AAzrWeatherDirector::ApplyIsleShadow(UMaterialInstanceDynamic* Mid, bool bForSun) const
{
	if (!Mid) return;
	if (const ULightComponent* Li = bForSun ? static_cast<const ULightComponent*>(SunLight) : static_cast<const ULightComponent*>(MoonLight))
	{
		const FVector To = -Li->GetComponentRotation().Vector();
		static const IConsoleVariable* Last = IConsoleManager::Get().FindConsoleVariable(TEXT("r.Shadow.Virtual.Clipmap.LastLevel"));
		const float Reach = bPlaneOwn ? (To.Z > 0.02 ? 1.f : 0.f) : Last && ShadowLevelWas >= 0 && To.Z > 0.02 ? 0.33f * FMath::Pow(2.f, float(Last->GetInt() + 1)) / 100.f : 0.f;      // 引擎影子一定管得到多遠：解析度越低管得越近，取 1080p 的一半
		Mid->SetVectorParameterValue(TEXT("AzrPlL"), FLinearColor(float(To.X), float(To.Y), float(To.Z), Reach));
	}
	FLinearColor Box(0.f, 0.f, 1.f, 0.f);
	if (IsleSh && IsleSh->bHave && IsleSh->bSun == bForSun)
	{
		const FAzrIsleShadowState& S = *IsleSh;
		const auto Ax = [](const azrw::IsleShadowMap& M) { return FLinearColor(float(M.ux), float(M.uy), float(M.tanDark), float(M.tanLit)); };
		const azrw::IsleShadowArea& Ar = S.Isles[0].Area; double Most = 0; for (const FAzrIsleShadowState::FIsle& O : S.Isles) Most = FMath::Max(Most, O.Area.sizeM);
		Box = S.Isles.Num() == 1 ? FLinearColor(float(Ar.cx), float(Ar.cy), float(Ar.sizeM), 1.f) : FLinearColor(0.f, 0.f, float(Most), float(S.Isles.Num()));      // 好幾座：每座的範圍在圖的最下面一列，這裡只給最大的邊長和幾座
		Mid->SetTextureParameterValue(TEXT("AzrIsA"), IsleShTex[S.A]);
		Mid->SetTextureParameterValue(TEXT("AzrIsB"), IsleShTex[S.B]);
		Mid->SetVectorParameterValue(TEXT("AzrIsAxA"), Ax(S.Map[S.A][0]));
		Mid->SetVectorParameterValue(TEXT("AzrIsAxB"), Ax(S.Map[S.B][0]));
		Mid->SetScalarParameterValue(TEXT("AzrIsMix"), float(S.Mix));
	}
	Mid->SetVectorParameterValue(TEXT("AzrIsBox"), Box);
}

void AAzrWeatherDirector::ApplyIsleShadowNow(UMaterialInstanceDynamic* Mid) const
{
	if (!Mid) return;
	ApplyIsleShadow(Mid, !IsleSh || IsleSh->bSun);
	Mid->SetScalarParameterValue(TEXT("AzrIsCastK"), FMath::Clamp(CVarIsleFillCast.GetValueOnGameThread(), 0.f, 1.f));
}
