// 島的影子圖：背景算好「多高以下照不到太陽」，分很多格慢慢傳上去；畫面每點查兩次（算法 Core/AzrIslandShadow.h，著色器 AzrIsleShadow.ush）
//   三張輪流：太陽從 A 走到 B 時，背景算再下一步的 C；走到 B 就換成 B→C。混幾成是看太陽真的走到哪，不看時間，所以影子跟太陽一起連續走。
//   換時刻、快轉太快：當格整張重算，不等。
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
TAutoConsoleVariable<int32> CVarIsleMap(TEXT("azr.IsleShadowMap"), 1, TEXT("（azr.TrueSun 1、azr.CloudVol 1 才生效）0＝島和樹的影子由引擎每格重畫；1＝改查算好的影子圖，島和樹不再投引擎的影子；2＝查圖，但島和樹照樣投（量時間、看近處細部用）"));
TAutoConsoleVariable<int32> CVarNightSkip(TEXT("azr.NightShadowSkip"), 0, TEXT("（夜晚還沒並排過，先關）1＝太陽或月亮已經照不到海面和島時，不畫它的影子（畫面一樣）；0＝照畫"));
TAutoConsoleVariable<int32> CVarNear(TEXT("azr.SunShadowNear"), 0, TEXT("（azr.IsleShadowMap 1 時才生效）引擎的影子圖管到第幾圈，只剩飛機要畫；17＝約 850～1,700 m【提案】、15＝那個的四分之一。更遠的機影用算的（AzrPlaneShade.ush）。0＝照舊管 80 km 以上"));
TAutoConsoleVariable<float> CVarIsleFillCast(TEXT("azr.IsleFillCast"), 0.f, TEXT("（azr.IsleShadowMap 1 時才生效）朝著太陽、但被別的山擋住的坡，天空光補幾成：0＝只看坡朝哪邊（以前的，補四成）；1＝和背光坡一樣補滿【提案，並排看過才開】"));
TAutoConsoleVariable<float> CVarContact(TEXT("azr.SunContact"), 0.f, TEXT("（azr.IsleShadowMap 1 時才生效）幾公尺以內的小影子由螢幕上的深度找（引擎的 Contact Shadow），補山影圖一格 15 m 畫不出的岩縫、石頭。0＝不補"));

constexpr int32 kN = 2048;             // 一格約 15 m，島的高度資料一格 13.7 m
constexpr double kStepDeg = 0.2;       // 太陽走這麼多就要下一張：8 倍速約 6 秒一張【提案】
constexpr double kMinStepSec = 0.75;   // 時間快轉時，一張至少撐這麼久（來得及算和傳）
constexpr double kMaxStepDeg = 2.0;    // 再快就每次整張重算
constexpr int32 kBandRows = 32;        // 每格至少傳幾列（約 256 KB）；64 格傳完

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
	azrw::IsleHeights H;
	azrw::IsleShadowArea Area;
	azrw::IsleShadowMap Map[3];
	FAim Aim[3], Last;
	FVector2D Rate = FVector2D::ZeroVector;      // 每秒幾度
	UE::Tasks::FTask Job;
	int32 A = 0, B = 0, Next = -1, Row = 0;      // Next＝正在算或正在傳的那張；Row＝傳到第幾列
	bool bHave = false, bSun = true;
	double Mix = 1.0, K0 = 0.0;      // K0＝換到這一段時太陽已經走了幾成：從那裡開始混，換張的那一格才不會跳
	~FAzrIsleShadowState() { if (Job.IsValid()) Job.Wait(); }
};

static void SendRows(UTexture2D* T, const azrw::IsleShadowMap& M, int32 Row, int32 Rows)
{
	const uint32 Pitch = kN * 4;
	uint8* Copy = static_cast<uint8*>(FMemory::Malloc(SIZE_T(Pitch) * Rows));
	FMemory::Memcpy(Copy, M.px.data() + SIZE_T(Row) * kN * 2, SIZE_T(Pitch) * Rows);
	T->UpdateTextureRegions(0, 1, new FUpdateTextureRegion2D(0, Row, 0, 0, kN, Rows), Pitch, 4, Copy,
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
	if (bWant && !IsleSh && !bIsleShTried)
	{
		TActorIterator<AAzrIslandActor> It(GetWorld());
		if (!It || !It->HasActorBegunPlay()) return;      // 島還沒建好：下一格再看
		bIsleShTried = true;
		TSharedPtr<FAzrIsleShadowState> S = MakeShared<FAzrIsleShadowState>();
		if (It->GetRockHeights(S->H)) S->Area = azrw::FitIsleShadow(S->H);
		if (!S->Area.ok || !IsleMoonMat)
		{
			UE_LOG(LogAzrIsleShadow, Warning, TEXT("島的影子圖沒開：%s。島和樹照舊由引擎投影子"), S->Area.ok ? TEXT("缺 M_AzrIsleShadow（先用 AZR_GROUND_ONLY=ocean_v2 跑 build_ground_content.py）") : TEXT("沒有立體島的高度檔"));
			return;
		}
		for (int32 I = 0; I < 3; I++)
		{
			UTexture2D* T = UTexture2D::CreateTransient(kN, kN, PF_G16R16);
			T->SRGB = false;
			T->Filter = TF_Bilinear;
			T->AddressX = T->AddressY = TA_Clamp;
			T->NeverStream = true;
			T->UpdateResource();
			IsleShTex.Add(T);
		}
		IsleSh = S;
		UE_LOG(LogAzrIsleShadow, Log, TEXT("島的影子圖：%d×%d、一格 %.1f m"), kN, kN, S->Area.sizeM / kN);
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

		const auto Build = [&S](int32 K, const FAim& T) { S.Aim[K] = T; azrw::BuildIsleShadow(S.H, S.Area, kN, T.Az, T.El, S.Map[K]); };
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
		if (S.bHave && K >= 1.0 && S.Next >= 0 && S.Row >= kN)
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
			azrw::BeginIsleShadow(kN, Now.Az, Now.El, S.Map[0]);
			ParallelFor(64, [&S](int32 J) { azrw::BuildIsleShadowRows(S.H, S.Area, S.Map[0], J * (kN / 64), (J + 1) * (kN / 64)); });
			SendRows(IsleShTex[0], S.Map[0], 0, kN);
			S.A = S.B = 0; S.Next = -1; S.Mix = 1.0; S.K0 = 0.0; S.bHave = true; S.bSun = bSun;
			UE_LOG(LogAzrIsleShadow, Log, TEXT("影子圖整張重算：%s 方位 %.2f、仰角 %.2f"), bSun ? TEXT("太陽") : TEXT("月亮"), Now.Az, Now.El);
		}
		// 準備下一張
		if (S.Next < 0 && Speed > 1e-5 && Step <= kMaxStepDeg)
		{
			S.Next = 0;
			while (S.Next == S.A || S.Next == S.B) S.Next++;
			S.Row = 0;
			const FAim From = S.A == S.B ? Now : S.Aim[S.B], Target = AimMove(From, S.Rate * (Step / Speed));
			const int32 N = S.Next;
			S.Job = UE::Tasks::Launch(TEXT("AzrIsleShadow"), [Build, N, Target] { Build(N, Target); }, UE::Tasks::ETaskPriority::BackgroundNormal);
		}
		else if (S.Next >= 0 && S.Row < kN && S.Job.IsCompleted())
		{
			const int32 Rows = FMath::Min(kN - S.Row, FMath::Max(kBandRows, FMath::CeilToInt32(kN * 3.0 * Dt * Speed / Step)));      // 至少在太陽走完三分之一步以前傳完：格數低、快轉時一格多傳一點
			SendRows(IsleShTex[S.Next], S.Map[S.Next], S.Row, Rows);
			S.Row += Rows;
		}
		S.Last = Now;
	}

	UpdateSunShadowNear(IsleShadowReplacesCasters() && CVarNear.GetValueOnGameThread() > 0);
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
	UpdateSunShadowNear(false);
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
		const float Reach = Last && ShadowLevelWas >= 0 && To.Z > 0.02 ? 0.33f * FMath::Pow(2.f, float(Last->GetInt() + 1)) / 100.f : 0.f;      // 引擎影子一定管得到多遠：解析度越低管得越近，取 1080p 的一半
		Mid->SetVectorParameterValue(TEXT("AzrPlL"), FLinearColor(float(To.X), float(To.Y), float(To.Z), Reach));
	}
	FLinearColor Box(0.f, 0.f, 1.f, 0.f);
	if (IsleSh && IsleSh->bHave && IsleSh->bSun == bForSun)
	{
		const FAzrIsleShadowState& S = *IsleSh;
		const auto Ax = [](const azrw::IsleShadowMap& M) { return FLinearColor(float(M.ux), float(M.uy), float(M.tanDark), float(M.tanLit)); };
		Box = FLinearColor(float(S.Area.cx), float(S.Area.cy), float(S.Area.sizeM), 1.f);
		Mid->SetTextureParameterValue(TEXT("AzrIsA"), IsleShTex[S.A]);
		Mid->SetTextureParameterValue(TEXT("AzrIsB"), IsleShTex[S.B]);
		Mid->SetVectorParameterValue(TEXT("AzrIsAxA"), Ax(S.Map[S.A]));
		Mid->SetVectorParameterValue(TEXT("AzrIsAxB"), Ax(S.Map[S.B]));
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
