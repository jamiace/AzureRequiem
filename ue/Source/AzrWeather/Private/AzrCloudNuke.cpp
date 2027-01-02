// 核彈推開固定立體雲、火光照亮雲：事件清單，每格算出現在的數值，交給雲的繪製步驟和所有讀雲的材質（MPC_AzrTrueSun）
//   時間曲線在 Core/AzrCloudDisturb.h（數值照網頁版），著色器在 ue/Shaders/AzrCloudDisturb.ush，逐項對照在 tools/ue/cloud_disturb/README.md
#include "AzrWeatherDirector.h"
#include "AzrPlaneTone.h"
#include "AzrCloudPass.h"
#include "AzrNukePass.h"
#include "Camera/PlayerCameraManager.h"
#include "Components/PointLightComponent.h"
#include "Core/AzrCloudBeam.h"
#include "Core/AzrCloudDisturb.h"
#include "Core/AzrNukeShow.h"
#include "Core/AzrTrueSun.h"
#include "Core/AzrWebSkyBlend.h"
#include "HAL/IConsoleManager.h"
#include "Kismet/GameplayStatics.h"
#include "Materials/MaterialParameterCollection.h"
#include "Materials/MaterialParameterCollectionInstance.h"
#include "TimerManager.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrDisturb, Log, All);

namespace
{
constexpr double kPaceFastS = 12.0;      // 引爆後這麼多秒內洞邊每秒走 700 m 以上：立體陽光 1 秒更新一輪、雲影和天空拍攝 2 秒，之後立體陽光 2 秒、另外兩樣照平常 3 秒（洞邊每秒 500 m 以下）。原本不管多久都每格趕著做，一格多 16 毫秒【提案】
constexpr double kSkyFastS = 4.0;      // 引爆後這麼多秒內天色從白轉黃橘：海的倒影裡的雲跟著快更新，不然閃光時的白雲留在海裡，天轉橘了海還偏粉紫（日落、夜裡）【提案】
static TAutoConsoleVariable<float> CVarNukeSkySec(TEXT("azr.Nuke.SkySec"), .25f, TEXT("引爆後頭 4 秒，海的倒影裡的雲幾秒更新完一輪；0＝照平常（2 秒）【提案】"));

TAutoConsoleVariable<float> CVarHold(TEXT("azr.Nuke.HoldSec"), -1.f, TEXT("拍照核對用：0 以上＝在鏡頭前方放一顆測試核彈，時間停在引爆後第幾秒；−1＝關"));
TAutoConsoleVariable<int32> CVarPileThin(TEXT("azr.Nuke.PileThin"), 0, TEXT("洞外被掀起來的低雲，最薄的那幾公尺削掉不畫（0～40 公尺）：只在核爆推雲時有作用。預設 0＝照原本；25 還沒給導演看過，不要打開【提案】"));
TAutoConsoleVariable<float> CVarLampKm(TEXT("azr.CloudLamp.HoldKm"), 0.f, TEXT("拍照核對用：大於 0＝在鏡頭正前方幾公里放一盞一直亮著的爆炸光（網頁版大小 1 的爆炸最亮那一刻）；0＝關"));
TAutoConsoleVariable<int32> CVarNukeSweep(TEXT("azr.Nuke.Sweep"), 1, TEXT("1＝低雲的洞緊跟震波，震波掃到哪、雲就推到哪，不會留在鏡頭前擋住火環；0＝照舊【提案】"));
TAutoConsoleVariable<int32> CVarNukeEvap(TEXT("azr.Nuke.Evap"), 1, TEXT("1＝閃光把火球周圍約 4.8 公里的低雲當下蒸發，看得到整顆火球；0＝照舊，等震波到了才散【提案】"));
TAutoConsoleVariable<float> CVarNukeFrom(TEXT("azr.Nuke.CloudFrom"), 0.f, TEXT("拍照核對用：新的核彈從引爆後第幾秒開始，只看某一段時不用從頭拍"));
TAutoConsoleVariable<float> CVarNukeRate(TEXT("azr.Nuke.Rate"), 1.f, TEXT("拍照核對用：引爆 20 秒以後走快幾倍（整朵要 150 秒才散完，雲端拍一格約 5 秒）；1＝照真的時間"));
TAutoConsoleVariable<float> CVarNukeFootCap(TEXT("azr.Nuke.FootCap"), 6e4f, TEXT("核爆的燈：爆心正下方海面的照度上限（乘上畫面全白的亮度）。1e12＝不限（只給對照用）"));
TAutoConsoleVariable<float> CVarHoldKm(TEXT("azr.Nuke.HoldKm"), 25.f, TEXT("上面那顆放在鏡頭前方幾公里"));

TAutoConsoleVariable<float> CVarFlow(TEXT("azr.CloudFlow"), 0.f, TEXT("雲隨時間慢慢變形（依據見 tools/ue/cloud_flow/README.md）：1＝照真實時間、大於 1＝快幾倍；0＝關。導演還沒看過，預設關"));
TAutoConsoleVariable<float> CVarFlowHold(TEXT("azr.CloudFlow.HoldMin"), -1.f, TEXT("拍照核對用：0 以上＝停在變形幾分鐘後；−1＝關"));

/** 鏡頭前方 Km 公里、離海面 AltM 公尺（引擎座標，cm） */
bool InFront(const UObject* Ctx, double Km, double AltM, FVector& Out, double Deg = 0.0)
{
	const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(Ctx, 0);
	if (!Cam) return false;
	const FVector C = Cam->GetCameraLocation();
	const double Yaw = FMath::DegreesToRadians(Cam->GetCameraRotation().Yaw + Deg);
	Out = FVector(C.X + FMath::Cos(Yaw) * Km * 1e5, C.Y + FMath::Sin(Yaw) * Km * 1e5, AltM * 100.0);
	return true;
}

FAutoConsoleCommandWithWorldAndArgs CmdNuke(TEXT("azr.Nuke"), TEXT("在鏡頭前方放一顆測試核彈：azr.Nuke [前方幾公里，預設 25] [離海面幾公尺，預設 500] [幾秒後，預設 0] [往右偏幾度，預設 0]；azr.Nuke clear＝全部拿掉"),
	FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>& Args, UWorld* World)
	{
		AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(World);
		if (!Dir) { UE_LOG(LogAzrDisturb, Warning, TEXT("azr.Nuke：這個關卡沒有天氣導演")); return; }
		if (Args.Num() > 0 && Args[0] == TEXT("clear")) { Dir->ClearCloudNukes(); return; }
		const double Km = Args.Num() > 0 ? FCString::Atod(*Args[0]) : 25.0, Alt = Args.Num() > 1 ? FCString::Atod(*Args[1]) : 500.0, Wait = Args.Num() > 2 ? FCString::Atod(*Args[2]) : 0.0, Deg = Args.Num() > 3 ? FCString::Atod(*Args[3]) : 0.0;
		const auto Go = [Km, Alt, Deg, At = TWeakObjectPtr<AAzrWeatherDirector>(Dir)]() { FVector P; if (At.IsValid() && InFront(At.Get(), Km, Alt, P, Deg)) At->AddCloudNuke(P); };
		FTimerHandle H;
		if (Wait > 0.0) World->GetTimerManager().SetTimer(H, Go, float(Wait), false); else Go();
	}));
}

namespace
{
TAutoConsoleVariable<int32> CVarBeam(TEXT("azr.CloudBeam"), 1, TEXT("1＝ANZU 的震盪束會把雲打穿、震開；0＝不推雲（並排比對用）"));
TAutoConsoleVariable<float> CVarBeamGlow(TEXT("azr.CloudBeam.Glow"), 1.2f, TEXT("震盪束照亮旁邊的雲多亮：洞邊的雲是畫面全白的幾倍【提案】"));
TAutoConsoleVariable<int32> CVarBeamRedo(TEXT("azr.CloudBeam.Redo"), 0, TEXT("調樣子用：1＝震盪束的網格每格都重算（改了 AzrCloudBeam.ush 的數字、重載著色器後才看得到）；0＝光束熄了就不再算"));
TAutoConsoleVariable<float> CVarBeamHold(TEXT("azr.CloudBeam.HoldSec"), -1.f, TEXT("拍照核對用：0 以上＝震盪束打的洞停在開火後第幾秒；−1＝照時間走"));

FAutoConsoleCommandWithWorldAndArgs CmdBeam(TEXT("azr.CloudBeam.Test"), TEXT("只打洞、沒有光束，核對方向用：azr.CloudBeam.Test 前方幾公里 離海面幾公尺 往右轉幾度 往上幾度 [起點每秒往右移幾公尺]；clear＝拿掉"),
	FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>& Args, UWorld* World)
	{
		AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(World); if (!Dir) return; Dir->ClearCloudBeams(); if (Args.Num() < 4) return;
		FVector P; if (!InFront(Dir, FCString::Atod(*Args[0]), FCString::Atod(*Args[1]), P)) return; const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(World, 0);
		const FRotator R(FCString::Atod(*Args[3]), Cam->GetCameraRotation().Yaw + FCString::Atod(*Args[2]), 0.0); const FVector D = R.Vector(), Side = FRotationMatrix(R).GetUnitAxis(EAxis::Y) * (Args.Num() > 4 ? FCString::Atod(*Args[4]) * 300.0 : 0.0);
		Dir->CloudBeam(P, D, 30480.0, 1.0); Dir->CloudBeam(P + Side, D, 30480.0, 1.0);
	}));
}

void AAzrWeatherDirector::CloudBeam(const FVector& FromCm, const FVector& Dir, double LengthM, double K)
{
	const FVector P(FromCm.Y / 100.0 - WindOffsetYM, FromCm.X / 100.0 - WindOffsetXM, FromCm.Z / 100.0), D(Dir.Y, Dir.X, Dir.Z);
	if (CloudBeams.IsEmpty() || !CloudBeams[0].bLive || (CloudBeams[0].Dir | D) < .99999)
	{
		if (CloudBeams.Num() >= kBeams) CloudBeams.Pop();      // 25 秒一發、留 5 分鐘，剛好 12 個：第 13 發打出來時最舊的那個已經補滿
		FCloudBeam B; for (bool bUsed = true; bUsed; ) { bUsed = false; for (const FCloudBeam& Z : CloudBeams) if (Z.Slot == B.Slot) { bUsed = true; B.Slot++; break; } } B.P0 = B.P1 = P; B.Dir = D; B.Len = LengthM; CloudBeams.Insert(B, 0);
		UE_LOG(LogAzrDisturb, Log, TEXT("震盪束打穿雲：起點 東 %.0f、北 %.0f、高 %.0f m，方向 %.3f %.3f %.3f"), FromCm.Y / 100.0, FromCm.X / 100.0, FromCm.Z / 100.0, D.X, D.Y, D.Z);
	}
	FCloudBeam& B = CloudBeams[0]; B.K = K; B.P = P; B.Miss = 0; if (K > .7) { B.P1 = P; B.Held = B.Age; }      // 光束還粗的時候一路掃過去、一路打穿；開始變細以後洞就停在原地【提案】
	FVector At; FVector3f Go; float Len = 0.f; const double Lit = BeamNow(At, Go, Len); AzrSetPlaneBeam(At, Go, Len, float(Lit * DisplayWhite()));
	// 雲也同一格送，不等下一格
	UpdateCloudBeams(0.0); FAzrCloudPassInput In; In.BeamN = BeamN; In.bBeamFast = bBeamFast; In.BeamAge = float(B.Age);
	for (int32 I = 0; I < BeamN; I++) { In.BeamA[I] = BeamA[I]; In.BeamB[I] = BeamB[I]; In.BeamC[I] = BeamC[I]; In.BeamD[I] = BeamD[I]; In.BeamE[I] = BeamE[I]; }
	AzrSetCloudBeams(In);
}

void AAzrWeatherDirector::ClearCloudBeams() { CloudBeams.Reset(); BeamN = 0; }

double AAzrWeatherDirector::BeamNow(FVector& AtCm, FVector3f& Dir, float& LenCm) const
{
	if (CloudBeams.IsEmpty() || !CloudBeams[0].bLive) return 0; const FCloudBeam& B = CloudBeams[0];
	AtCm = FVector(B.P.Y + WindOffsetXM, B.P.X + WindOffsetYM, B.P.Z) * 100; Dir = FVector3f(B.Dir.Y, B.Dir.X, B.Dir.Z); LenCm = float(B.Len * 100); return BeamThin(B.K) * (1 + .8 * FMath::Exp(-4.0 * B.Age));
}

void AAzrWeatherDirector::UpdateCloudBeams(double Dt)
{
	BeamN = 0; bBeamFast = false; if (CloudBeams.IsEmpty()) return;
	const float Hold = CVarBeamHold.GetValueOnGameThread(); const double Glow = CVarBeamGlow.GetValueOnGameThread() * DisplayWhite();
	for (FCloudBeam& B : CloudBeams)
	{
		if (Dt > 0.0) { B.Age += Dt; if (B.bLive && ++B.Miss > 2) { B.bLive = false; B.K = 0.0; } }
		const double Age = Hold >= 0.f ? Hold : B.Age, P0[3] = {B.P0.X, B.P0.Y, B.P0.Z}, P1[3] = {B.P1.X, B.P1.Y, B.P1.Z}, P2[3] = {B.P.X, B.P.Y, B.P.Z}, D[3] = {B.Dir.X, B.Dir.Y, B.Dir.Z}; azrw::CloudBeam O;
		const double Light = Glow * BeamThin(B.K) * (1.0 + 1.2 * FMath::Exp(-4.0 * B.Age));      // 以前 6 倍、射出瞬間再 8 倍，光束斷了還亮著：雲一片死白（1/1 遊戲電腦）
		if (BeamN >= kBeams || CVarBeam.GetValueOnGameThread() == 0 || !azrw::BeamCut(P0, P1, P2, D, B.Len, Age, Light, B.Slot, (B.bLive && (B.K > .7 || GFrameCounter % 4 == 0)) || Hold >= 0.f || CVarBeamRedo.GetValueOnGameThread() != 0, O)) continue;      // 光束變細以後缺口不再動，只剩照光跟著平移：四格算一次網格
		const auto V = [](const float* F) { return FVector4f(F[0], F[1], F[2], F[3]); }; BeamA[BeamN] = V(O.a); BeamB[BeamN] = V(O.b); BeamC[BeamN] = V(O.c); BeamD[BeamN] = V(O.d); BeamE[BeamN] = V(O.e); BeamN++; bBeamFast |= Age - B.Held < 6.0;
	}
	CloudBeams.RemoveAll([](const FCloudBeam& B) { return !B.bLive && B.Age >= azrw::kBeamBack; });
}

void AAzrWeatherDirector::AddCloudNuke(const FVector& PosCm)
{
	if (CloudNukes.Num() >= 3) CloudNukes.Pop();      // 同網頁版：最多 3 顆，洞只算最新的 2 顆
	CloudNukes.Insert({PosCm.Y / 100.0, PosCm.X / 100.0, FMath::Max(PosCm.Z / 100.0, 0.0), double(CVarNukeFrom.GetValueOnGameThread())}, 0);
	UE_LOG(LogAzrDisturb, Log, TEXT("核彈引爆：東 %.0f、北 %.0f、高 %.0f m"), PosCm.Y / 100.0, PosCm.X / 100.0, PosCm.Z / 100.0);
}

void AAzrWeatherDirector::ClearCloudNukes() { CloudNukes.Reset(); }

void AAzrWeatherDirector::AddCloudLamp(const FVector& PosCm, const FLinearColor& Rgb, double RangeM) { CloudLamps.Add({PosCm, Rgb, RangeM}); }

// 挑最亮的 4 盞（強度 ÷ 離鏡頭距離²），數值照網頁版 SeaLights.ts 的 packSeaLights 和 VolumetricSky.ts 的 uCloudPLGain
void AAzrWeatherDirector::AskCloud(const FVector& From, TConstArrayView<FVector> To) const
{
	const auto M = [this](const FVector& P) { return FVector3f(float(P.Y - WindOffsetYM), float(P.X - WindOffsetXM), float(P.Z)); };
	TArray<FVector3f, TInlineAllocator<16>> Q; for (const FVector& P : To) Q.Add(M(P)); AzrCloudAsk(M(From), Q);
}
bool AAzrWeatherDirector::CloudAnswer(TArray<float>& SeeM) { return AzrCloudAnswer(SeeM); }

void AAzrWeatherDirector::UpdateCloudLamps()
{
	const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0);
	const float Km = CVarLampKm.GetValueOnGameThread();
	if (Km > 0.f && Cam) AddCloudLamp(Cam->GetCameraLocation() + Cam->GetCameraRotation().Vector() * Km * 1e5, FLinearColor(1.f, .69f, .376f) * 2.5e6f);

	const FVector Eye = Cam ? Cam->GetCameraLocation() : FVector::ZeroVector;
	const auto Weight = [&Eye](const FCloudLamp& L) { return L.Rgb.GetMax() / FMath::Max(FVector::DistSquared(L.Pos, Eye), 1e4); };
	if (CloudLamps.Num() > 4) CloudLamps.Sort([&Weight](const FCloudLamp& A, const FCloudLamp& B) { return Weight(A) > Weight(B); });

	LampN = FMath::Min(CloudLamps.Num(), 4);
	for (int32 I = 0; I < 4; I++)
	{
		LampAt[I] = FVector4f(0, 0, 0, 1);
		Lamp[I] = FVector4f(0, 0, 0, 0);
		if (I >= LampN) continue;
		const FCloudLamp& L = CloudLamps[I];
		const double Reach = L.Range > 0.0 ? FMath::Max(900.0, L.Range * 6.0) : 0.0;
		LampAt[I] = FVector4f(float(L.Pos.Y / 100.0 - WindOffsetYM), float(L.Pos.X / 100.0 - WindOffsetXM), float(L.Pos.Z / 100.0), float(FMath::Max(1200.0, Reach * 1.5)));
		Lamp[I] = FVector4f(L.Rgb.R, L.Rgb.G, L.Rgb.B, 0.f) * 3.f;      // 3＝uSeaPLGain
		SeaAt[I] = FLinearColor(float(L.Pos.X / 100.0), float(L.Pos.Y / 100.0), float(L.Pos.Z / 100.0), float(Reach));
		SeaRgb[I] = L.Rgb * float(3.0 * DisplayWhite());
	}
	SeaN = LampN;
	if (SeaFireRgb.R > 0.f)      // 火球的光排第一盞；閃光和它在同一個地方就取亮的那個，不加兩次
	{
		const FLinearColor At(float(SeaFireAt.X / 100.0), float(SeaFireAt.Y / 100.0), float(SeaFireAt.Z / 100.0), 0.f), Rgb = SeaFireRgb * float(3.0 * DisplayWhite()); int32 Same = INDEX_NONE;
		for (int32 I = 0; I < SeaN; I++) if (FVector::DistSquared(FVector(SeaAt[I].R, SeaAt[I].G, SeaAt[I].B), SeaFireAt / 100.0) < 1.0) Same = I;
		if (Same == INDEX_NONE) { SeaN = FMath::Min(SeaN + 1, 4); for (int32 I = SeaN - 1; I > 0; I--) { SeaAt[I] = SeaAt[I - 1]; SeaRgb[I] = SeaRgb[I - 1]; } SeaAt[0] = At; SeaRgb[0] = Rgb; }
		else if (Rgb.R > SeaRgb[Same].R) SeaRgb[Same] = Rgb;
	}
	SeaFireRgb = FLinearColor(0, 0, 0, 0);
	CloudLamps.Reset();
}

void AAzrWeatherDirector::UpdateCloudFlow(double Dt)
{
	const double Was = FlowT, Hold = CVarFlowHold.GetValueOnGameThread(), Speed = CVarFlow.GetValueOnGameThread();
	FlowT = Hold >= 0.0 ? Hold * 60.0 : Speed > 0.0 ? FlowT + Dt * Speed : 0.0;
	bFlowJump = FMath::Abs(FlowT - Was) > 30.0;
}

void AAzrWeatherDirector::UpdateCloudDisturb(double Dt)
{
	UpdateCloudLamps();
	UpdateCloudFlow(Dt);
	UpdateCloudBeams(Dt);
	const float Hold = CVarHold.GetValueOnGameThread();
	if (Hold != NukeHoldWas)
	{
		FVector P;
		ClearCloudNukes();
		if (Hold < 0.f) NukeHoldWas = Hold;
		else if (InFront(this, CVarHoldKm.GetValueOnGameThread(), 500.0, P)) { AddCloudNuke(P); NukeHoldWas = Hold; }
	}

	const bool bWas = bDisturb;
	bWarmNuke = bWarmDisturb; bDisturb = bWarmDisturb; bDisturbFast = bWarmDisturb = false;
	for (int32 I = 0; I < 2; I++) DisA[I] = DisB[I] = FVector4f(0, 0, 0, 0);
	DisFireAt = DisFire = FVector4f(0, 0, 0, 0); BlastEn = FVector2f(0.f, 0.f);
	int32 Slot = 0;
	double Best = 0.0, Lit = 1;
	DisturbSec = 2.f; SkyFastSec = 0.f;
	const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0);
	const FVector Eye = Cam ? Cam->GetCameraLocation() / 100.0 : FVector::ZeroVector;      // X＝北、Y＝東
	for (FCloudNuke& N : CloudNukes)
	{
		if (Hold >= 0.f) N.Age = Hold; else N.Age += N.Age > 20.0 ? Dt * CVarNukeRate.GetValueOnGameThread() : Dt;
		if (N.Age < kPaceFastS) DisturbSec = 1.f;
		if (N.Age < kSkyFastS) SkyFastSec = FMath::Max(CVarNukeSkySec.GetValueOnGameThread(), 0.f);
		bDisturbFast |= N.Age < 45.0;      // 網頁版 main.ts：洞還在擴大的 45 秒內 fastChange＝1
		azrw::CloudDisturb D;
		if (Slot < 2 && azrw::NukeHole(N.East - WindOffsetYM, N.North - WindOffsetXM, N.Alt, N.Age, D, LowCloudUpM, CVarNukeSweep.GetValueOnGameThread() > 0, CVarNukeEvap.GetValueOnGameThread() > 0))
		{
			DisA[Slot] = FVector4f(D.a[0], D.a[1], D.a[2], D.a[3]);
			DisB[Slot++] = FVector4f(D.b[0], D.b[1], D.b[2], D.b[3] + 2048.f * float(FMath::Clamp(CVarPileThin.GetValueOnGameThread(), 0, 40)));      // 和移高幾公尺一起塞在第四個數（AzrDis_SetUp 拆開）
			bDisturb = true;
		}
		float Z, Rgb[3], En[2];      // 好幾顆時只算照到鏡頭最亮的那一顆（網頁版 main.ts updateNuke 的 lightScore）
		if (!azrw::NukeFire(N.Alt, N.Age, Z, Rgb, En, azrw::NukeDayAt(FMath::Sin(FMath::DegreesToRadians(SunElevationDeg())), N.Age)) || En[0] + En[1] < 0.001f) continue;
		const double Score = (En[0] + En[1]) / (1.0 + (FMath::Square(N.East - Eye.Y) + FMath::Square(N.North - Eye.X) + FMath::Square(N.Alt - Eye.Z)) / 3.8e8);
		if (Score > Best)
		{
			Best = Score; Lit = 1.0;      // 海、島、飛機和雲都照足（導演 12-29 准的第 2 項；之前 .8 秒後壓到兩成，整張地圖看不出被照亮）；遠方的天空另外在 AzrP_BlastSky 壓低
			DisFireAt = FVector4f(float(N.East - WindOffsetYM), float(N.North - WindOffsetXM), Z, 0.f);
			const double Far = FVector::Dist(FVector(N.East, N.North, N.Alt), FVector(Eye.Y, Eye.X, Eye.Z)), Up = azrw::NukeExposure(N.Age, Far, 0) / azrw::NukeExposure(N.Age, Far, azrw::NukeDayAt(FMath::Sin(FMath::DegreesToRadians(SunElevationDeg())), N.Age));
			DisFire = FVector4f(FVector3f(Rgb[0], Rgb[1], Rgb[2]) * float(Up), 0.f); BlastEn = FVector2f(En[0], En[1]) * float(Up);
			bDisturb = true;
		}
	}
	UpdateBlastLight(Lit);
	PushNukeShow();
	CloudNukes.RemoveAll([](const FCloudNuke& N) { return azrw::NukeOver(N.Age); });

	// 材質讀的那一份：沒有事件時全部是 0，著色器一個整數判斷就跳過；不用每格重送
	if (!bDisturb && !bWas && bDisturbSent && FlowT == FlowSent) return;
	const UWorld* W = GetWorld();
	UMaterialParameterCollectionInstance* Inst = W && SunMPC ? const_cast<UWorld*>(W)->GetParameterCollectionInstance(SunMPC) : nullptr;
	if (!Inst) return;
	const TPair<const TCHAR*, FVector4f> All[] = {{TEXT("DisA0"), DisA[0]}, {TEXT("DisB0"), DisB[0]}, {TEXT("DisA1"), DisA[1]}, {TEXT("DisB1"), DisB[1]}, {TEXT("DisFireAt"), DisFireAt}, {TEXT("DisFire"), FVector4f(DisFire.X * FireWhite(), DisFire.Y * FireWhite(), DisFire.Z * FireWhite(), float(FlowT))}};      // 第四個數：雲隨時間變形到第幾秒，雲影照著變
	bool bOk = true;
	for (const auto& P : All) bOk &= Inst->SetVectorParameterValue(P.Key, FLinearColor(P.Value));
	if (!bOk && bDisturb && !bWas) UE_LOG(LogAzrDisturb, Warning, TEXT("MPC_AzrTrueSun 沒有核彈的參數：海面和島上的雲影不會有洞。重跑 ue/Scripts/build_cloud_vol_sun.py 和 build_ground_content.py（AZR_GROUND_ONLY=ocean_v2）"));
	bDisturbSent = !bDisturb;
	FlowSent = FlowT;
}

float AAzrWeatherDirector::FireWhite() const
{
	static const double Ref = FMath::Pow(2.0, azrw::ComputeTrueSun(250.0, 3.8, 0.0, -30.0).ev100);      // 17:45 那一張的曝光
	return bTrueSunWas ? float(FMath::Min(1.0, DisplayWhite() / Ref)) : 1.f;
}

FLinearColor AAzrWeatherDirector::NukeDimNow() const
{
	static TAutoConsoleVariable<FString> CVarDim(TEXT("azr.Nuke.DuskLight"), TEXT(".20,.135,.155"), TEXT("白天引爆時，太陽和天空光的紅、綠、藍剩幾成；1,1,1＝不壓"));
	TArray<FString> V; CVarDim.GetValueOnGameThread().ParseIntoArray(V, TEXT(",")); if (V.Num() < 3 || !CloudNukes.Num()) return FLinearColor::White;
	const float D[3] = {FCString::Atof(*V[0]), FCString::Atof(*V[1]), FCString::Atof(*V[2])};
	const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0); const FVector Eye = Cam ? Cam->GetCameraLocation() / 100.0 : FVector::ZeroVector;
	// 夜裡、日落引爆：天上還有火光時就把天光的藍還回去，橘光加藍，整片天、雲變粉紫（雲端 22:00 98 秒、17:45 90 秒）。改成等火光快退完才還，到 150 秒收完；白天照舊
	static TAutoConsoleVariable<float> CVarNight(TEXT("azr.Nuke.NightBack"), 122.f, TEXT("夜裡、日落引爆，天空的黃橘褐從第幾秒開始還給原本的天色（150 秒還完）；0＝照舊（45～130 秒）【提案】"));
	const double Night = CVarNight.GetValueOnGameThread() > 0.f ? 1.0 - azrw::NukeDay(FMath::Sin(FMath::DegreesToRadians(SunElevationDeg()))) : 0.0;
	double K = 0.0;
	for (const FCloudNuke& N : CloudNukes)
	{
		const double Far = FVector::Dist(FVector(N.North, N.East, N.Alt), Eye), Day0 = azrw::NukeDimK(N.Age, Far), From = FMath::Clamp(double(CVarNight.GetValueOnGameThread()), 1.0, 149.0);
		K = FMath::Max(K, Night > 0.0 ? FMath::Lerp(Day0, azrw::NukeDimK(FMath::Min(N.Age, 45.0), Far) * (1.0 - FMath::SmoothStep(From, 150.0, N.Age)), Night) : Day0);
	}
	// 日落、夜裡不壓暗，只把天光的藍、紫收掉，天空才是黃橘褐的末日感（導演 12-29 18:39「我就是要天空偏黃偏橘偏褐的感覺，才有末日感」）【提案：三個數】
	static const float Low[3] = {.90f, .60f, .28f}; const double Day = azrw::NukeDay(FMath::Sin(FMath::DegreesToRadians(SunElevationDeg())));
	// 白天還光的時候藍的要最後才還：三色一起還，還到一半是橘光疊在藍天上，整張天和海變紫（雲端 12-30，引爆 75 秒後）。頭尾（全壓、不壓）和以前一樣【提案：三個次方】
	const double Kd[3] = {FMath::Pow(K, 1.5), 1.0 - FMath::Pow(1.0 - K, 1.15), 1.0 - FMath::Pow(1.0 - K, 2.5)}; const auto M = [&](int32 C) { return float(1.0 + (D[C] - 1.0) * Kd[C] * Day + (Low[C] - 1.0) * K * (1.0 - Day)); };
	return FLinearColor(M(0), M(1), M(2), float(1.0 - K));
}

FLinearColor AAzrWeatherDirector::NukeMoonNow() const
{
	static TAutoConsoleVariable<FString> CVarMoon(TEXT("azr.Nuke.MoonLight"), TEXT(".5,.4,.1"), TEXT("夜裡引爆時，月光的紅、綠、藍剩幾成；1,1,1＝不壓【提案】"));
	const double K = 1.0 - NukeDimWas.A; if (K <= 0.0 || !CloudNukes.Num()) return FLinearColor::White;
	TArray<FString> V; CVarMoon.GetValueOnGameThread().ParseIntoArray(V, TEXT(",")); if (V.Num() < 3) return FLinearColor::White;
	const auto M = [&](int32 C) { return float(1.0 + (FMath::Clamp(FCString::Atod(*V[C]), .02, 1.0) - 1.0) * K); };
	return FLinearColor(M(0), M(1), M(2));      // 三色一起還：藍的晚還，火光退完那幾秒整片會偏青綠（雲端 22:00，134 秒）
}

double AAzrWeatherDirector::NukeSea() const
{
	const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0); const FVector Eye = Cam ? Cam->GetCameraLocation() / 100.0 : FVector::ZeroVector;
	double K = 0.0; for (const FCloudNuke& N : CloudNukes) K = FMath::Max(K, azrw::NukeSeaK(N.Age, FVector::Dist(FVector(N.North, N.East, N.Alt), Eye)));
	return K;
}

double AAzrWeatherDirector::NukeCover(const FVector& CamM, const FVector& AtM) const
{
	double Most = 0.0;
	for (const FCloudNuke& N : CloudNukes)
	{
		const double C[3] = {CamM.Y - N.East, CamM.X - N.North, CamM.Z}, P[3] = {AtM.Y - N.East, AtM.X - N.North, AtM.Z};
		Most = FMath::Max(Most, azrw::NukeCover(C, P, N.Alt, N.Age));
	}
	return Most;
}

// 核爆照海、照天空、照機體和島（網頁版 BlastLight.ts、WorldView.ts 的 setBlastLight）。NukeFire 給的是合起來的顏色，先拆回閃光和餘光兩份
void AAzrWeatherDirector::UpdateBlastLight(double Lit)
{
	const double White = DisplayWhite();
	BlastRgb = FLinearColor(DisFire.X, DisFire.Y, DisFire.Z, 0.f) * float(White * Lit);
	{	// 炸起來的塵土飄在空氣裡，被火光照成黃褐色：白天天空本來就亮，不用加；日落、夜裡加一點【提案：多少】
		double K = 0.0; for (const FCloudNuke& N : CloudNukes) K = FMath::Max(K, azrw::NukeDusk(N.Age)); const double El = SunElevationDeg();
		BlastDust = float(K * (1.0 - azrw::NukeDay(FMath::Sin(FMath::DegreesToRadians(El)))) * FMath::Lerp(.10, .09, FMath::SmoothStep(-8.0, 3.0, El)));
	}
	BlastAt = FLinearColor(float(DisFireAt.Y + WindOffsetXM), float(DisFireAt.X + WindOffsetYM), DisFireAt.Z, -1.f);
	const bool bOn = DisFire.X > 0.f;
	if (BlastPoint->IsVisible() != (bOn || bWarmNuke)) BlastPoint->SetVisibility(bOn || bWarmNuke);
	if (!bOn && !bWarmNuke) return;
	// 山的影子從爆心往外拉長：掛一張會往爆心走高度圖的材質。火球升高時影子跟著縮短、移動
	if (!BlastShadeMid && IcHeight && !bBlastShadeTried)
	{
		bBlastShadeTried = true;
		if (UMaterialInterface* M = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Materials/M_AzrBlastShade.M_AzrBlastShade")))
		{
			BlastShadeMid = UMaterialInstanceDynamic::Create(M, this); BlastShadeMid->SetTextureParameterValue(TEXT("AzrIcH"), IcHeight); BlastShadeMid->SetVectorParameterValue(TEXT("AzrIcBox"), FLinearColor(float(IcBox.X), float(IcBox.Y), float(IcBox.Z), 1.f));
			BlastPoint->SetLightFunctionMaterial(BlastShadeMid); BlastPoint->SetLightFunctionFadeDistance(1e9f); BlastPoint->SetLightFunctionDisabledBrightness(1.f);
		}
		else UE_LOG(LogAzrDisturb, Warning, TEXT("缺 M_AzrBlastShade（AZR_GROUND_ONLY=ocean_v2 跑 build_ground_content.py）：核爆的光沒有山影"));
	}
	if (BlastShadeMid && IcHeight) { BlastShadeMid->SetTextureParameterValue(TEXT("AzrIcH"), IcHeight); BlastShadeMid->SetVectorParameterValue(TEXT("AzrIcBox"), FLinearColor(float(IcBox.X), float(IcBox.Y), float(IcBox.Z), 1.f)); }      // 圖會換成離爆心最近的那座島
	if (!bOn) { BlastPoint->SetIntensity(1e-3f); return; }      // 讀取時也亮一下（看不出來），第一次引爆才不用臨時編。山影材質要先掛上：掛了走的是另一條畫法，漏掉的話引爆那幾格共卡約 0.2 秒（ROG 12-29）
	const double Flash = BlastEn.X / 14.0, Glow = BlastEn.Y / 1.1;
	const FLinearColor Col = FMath::Lerp(FLinearColor(1.f, .56f, .24f), FLinearColor(1.f, .93f, .82f), float(FMath::Min(1.0, Flash * 3.0)));
	BlastPoint->SetWorldLocation(FVector(BlastAt.R, BlastAt.G, BlastAt.B) * 100.0);
	BlastPoint->SetLightColor(Col, false);
	if (BlastShadeMid) BlastShadeMid->SetVectorParameterValue(TEXT("AzrBlastAt"), BlastAt);
	const double Foot = CVarNukeFootCap.GetValueOnGameThread() * FMath::Square(FMath::Max(double(BlastAt.B), 100.0));      // 爆心正下方的海面最多這麼亮【提案】。原本拿它修「海面白一格」，那一格的原因是下面這個上限，不是它
	// 引擎給海用的那份燈（LightGridInjection.cpp 的 PackLightColor）先把紅、綠、藍平方相加再開根號：顏色乘亮度（每平方公分）超過 1.84e19，平方就超過單精度上限變成無限大，整片海死白一格。
	// 正午全白的亮度最高，閃光頭 .7 秒（被全白蓋住）和爆後 1.0 秒前後會超過（ROG 12-31：關掉燈就沒有）。島和飛機走另一條路，不會。收在 1.7e19：太陽 44 度以上、頭 1.4 秒才碰得到，1.0 秒那一格最多暗約一成半
	const double Most = 1.7e19 / 1e4 / FMath::Sqrt(double(Col.R * Col.R + Col.G * Col.G + Col.B * Col.B));
	BlastPoint->SetIntensity(float(FMath::Min(FMath::Min(5.0 * (FMath::Min(1.6e10 * Flash, 1.5e9) + 2e9 * Glow), Foot) * White, Most)));
}

// 火球、蕈狀雲、衝擊波：位置和引爆後幾秒交給 AzrNukePass 畫。煙受的光、遠方霧的顏色照網頁版，會隨太陽高度變暗
void AAzrWeatherDirector::PushNukeShow()
{
	const bool bWarm = bWarmNuke && CloudNukes.Num() == 0; if (CloudNukes.Num() == 0 && !bNukeShown && !bWarm) return;
	bNukeShown = CloudNukes.Num() > 0 || bWarm;
	FAzrNukeInput In;
	for (const FCloudNuke& N : CloudNukes) if (N.Age < azrw::kNukeSmoke) In.Shots.Add({FVector(N.East, N.North, N.Alt), N.Age, 0.0});      // 煙散光以後只剩雲洞
	if (bWarm) In.Shots.Add({FVector::ZeroVector, 1.0, 0.0, true});
	const double El = SunState.elevationDeg, Az = FMath::DegreesToRadians(SunState.azimuthDeg), E = FMath::DegreesToRadians(El);
	In.SunDir = FVector(FMath::Sin(Az) * FMath::Cos(E), FMath::Cos(Az) * FMath::Cos(E), FMath::Sin(E));
	// 煙受的光、遠方霧、濕度：網頁版的天氣預設，加上隨太陽高度變暗的整段算式（AzrWebSkyBlend.h）。陰天、霧網頁版沒有，用多雲那組【提案】
	const auto Look = [](int32 Type) -> const azrw::WebWeatherLook& { return Type == int32(azrw::EWeather::Clear) ? azrw::kWebClear : Type == int32(azrw::EWeather::Rain) || Type == int32(azrw::EWeather::Thunderstorm) ? azrw::kWebStorm : azrw::kWebCloudy; };
	const int32 To = Target().I(azrw::P::WeatherType);
	const azrw::WebSmokeLook L = azrw::WebSkyBlendSmoke(Look(Blender.Active() ? BlendFromType : To), Look(To), Blender.Active() ? azrw::Ease(Blender.Progress()) : 1.0, El);
	const auto V = [](const azrw::Rgb& C) { return FVector3f(float(C.r), float(C.g), float(C.b)); };
	In.HazeCol = V(L.fog); In.HazeM = FVector2f(float(L.fogNear), float(L.fogFar)); In.Humidity = L.humidity;
	AzrSetNukes(In);
}
