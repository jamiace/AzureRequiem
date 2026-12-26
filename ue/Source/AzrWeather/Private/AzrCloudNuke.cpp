// 核彈推開固定立體雲、火光照亮雲：事件清單，每格算出現在的數值，交給雲的繪製步驟和所有讀雲的材質（MPC_AzrTrueSun）
//   時間曲線在 Core/AzrCloudDisturb.h（數值照網頁版），著色器在 ue/Shaders/AzrCloudDisturb.ush，逐項對照在 tools/ue/cloud_disturb/README.md
#include "AzrWeatherDirector.h"
#include "AzrNukePass.h"
#include "Camera/PlayerCameraManager.h"
#include "Core/AzrCloudDisturb.h"
#include "Core/AzrWebSkyBlend.h"
#include "HAL/IConsoleManager.h"
#include "Kismet/GameplayStatics.h"
#include "Materials/MaterialParameterCollection.h"
#include "Materials/MaterialParameterCollectionInstance.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrDisturb, Log, All);

namespace
{
constexpr double kCloudBaseM = 1100.0;      // 固定立體雲的雲底（m）：衝擊波推到這個高度才開始有洞

TAutoConsoleVariable<float> CVarHold(TEXT("azr.Nuke.HoldSec"), -1.f, TEXT("拍照核對用：0 以上＝在鏡頭前方放一顆測試核彈，時間停在引爆後第幾秒；−1＝關"));
TAutoConsoleVariable<bool> CVarFold(TEXT("azr.Nuke.Fold"), false, TEXT("【提案】洞邊的雲不要橫向拉長；0＝完全照網頁版"));
TAutoConsoleVariable<float> CVarLampKm(TEXT("azr.CloudLamp.HoldKm"), 0.f, TEXT("拍照核對用：大於 0＝在鏡頭正前方幾公里放一盞一直亮著的爆炸光（網頁版大小 1 的爆炸最亮那一刻）；0＝關"));
TAutoConsoleVariable<float> CVarHoldKm(TEXT("azr.Nuke.HoldKm"), 25.f, TEXT("上面那顆放在鏡頭前方幾公里"));

TAutoConsoleVariable<float> CVarFlow(TEXT("azr.CloudFlow"), 0.f, TEXT("雲隨時間慢慢變形（依據見 tools/ue/cloud_flow/README.md）：1＝照真實時間、大於 1＝快幾倍；0＝關。導演還沒看過，預設關"));
TAutoConsoleVariable<float> CVarFlowHold(TEXT("azr.CloudFlow.HoldMin"), -1.f, TEXT("拍照核對用：0 以上＝停在變形幾分鐘後；−1＝關"));

/** 鏡頭前方 Km 公里、離海面 AltM 公尺（引擎座標，cm） */
bool InFront(const UObject* Ctx, double Km, double AltM, FVector& Out)
{
	const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(Ctx, 0);
	if (!Cam) return false;
	const FVector C = Cam->GetCameraLocation();
	const double Yaw = FMath::DegreesToRadians(Cam->GetCameraRotation().Yaw);
	Out = FVector(C.X + FMath::Cos(Yaw) * Km * 1e5, C.Y + FMath::Sin(Yaw) * Km * 1e5, AltM * 100.0);
	return true;
}

FAutoConsoleCommandWithWorldAndArgs CmdNuke(TEXT("azr.Nuke"), TEXT("在鏡頭前方放一顆測試核彈：azr.Nuke [前方幾公里，預設 25] [離海面幾公尺，預設 500]；azr.Nuke clear＝全部拿掉"),
	FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>& Args, UWorld* World)
	{
		AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(World);
		if (!Dir) { UE_LOG(LogAzrDisturb, Warning, TEXT("azr.Nuke：這個關卡沒有天氣導演")); return; }
		if (Args.Num() > 0 && Args[0] == TEXT("clear")) { Dir->ClearCloudNukes(); return; }
		FVector P;
		if (InFront(Dir, Args.Num() > 0 ? FCString::Atod(*Args[0]) : 25.0, Args.Num() > 1 ? FCString::Atod(*Args[1]) : 500.0, P)) Dir->AddCloudNuke(P);
	}));
}

void AAzrWeatherDirector::AddCloudNuke(const FVector& PosCm)
{
	if (CloudNukes.Num() >= 3) CloudNukes.Pop();      // 同網頁版：最多 3 顆，洞只算最新的 2 顆
	CloudNukes.Insert({PosCm.Y / 100.0, PosCm.X / 100.0, FMath::Max(PosCm.Z / 100.0, 0.0), 0.0}, 0);
	Flash.CloudSerial++;
	UE_LOG(LogAzrDisturb, Log, TEXT("核彈引爆：東 %.0f、北 %.0f、高 %.0f m"), PosCm.Y / 100.0, PosCm.X / 100.0, PosCm.Z / 100.0);
}

void AAzrWeatherDirector::ClearCloudNukes() { if (CloudNukes.Num() > 0) Flash.CloudSerial++; CloudNukes.Reset(); }

void AAzrWeatherDirector::AddCloudLamp(const FVector& PosCm, const FLinearColor& Rgb, double RangeM) { CloudLamps.Add({PosCm, Rgb, RangeM}); }

// 挑最亮的 4 盞（強度 ÷ 離鏡頭距離²），數值照網頁版 SeaLights.ts 的 packSeaLights 和 VolumetricSky.ts 的 uCloudPLGain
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
		Flash.LampAt[I] = FVector4f(0, 0, 0, 0);
		Flash.Lamp[I] = FVector3f::ZeroVector;
		Lamp[I] = FVector4f(0, 0, 0, 0);
		if (I >= LampN) continue;
		const FCloudLamp& L = CloudLamps[I];
		const double Reach = L.Range > 0.0 ? FMath::Max(900.0, L.Range * 6.0) : 0.0;
		LampAt[I] = FVector4f(float(L.Pos.Y / 100.0 - WindOffsetYM), float(L.Pos.X / 100.0 - WindOffsetXM), float(L.Pos.Z / 100.0), float(FMath::Max(1200.0, Reach * 1.5)));
		Lamp[I] = FVector4f(L.Rgb.R, L.Rgb.G, L.Rgb.B, 0.f) * 3.f;      // 3＝uSeaPLGain
		Flash.LampAt[I] = FVector4f(float(L.Pos.Y / 100.0), float(L.Pos.X / 100.0), float(L.Pos.Z / 100.0), float(Reach));
		Flash.Lamp[I] = FVector3f(Lamp[I]);
	}
	Flash.LampN = LampN;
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
	const float Hold = CVarHold.GetValueOnGameThread();
	if (Hold != NukeHoldWas)
	{
		FVector P;
		ClearCloudNukes();
		if (Hold < 0.f) NukeHoldWas = Hold;
		else if (InFront(this, CVarHoldKm.GetValueOnGameThread(), 500.0, P)) { AddCloudNuke(P); NukeHoldWas = Hold; }
	}

	const bool bWas = bDisturb;
	bDisturb = bDisturbFast = false;
	for (int32 I = 0; I < 2; I++) DisA[I] = DisB[I] = FVector4f(0, 0, 0, 0);
	DisFireAt = DisFire = FVector4f(0, 0, 0, 0);
	int32 Slot = 0;
	double Best = 0.0;
	const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0);
	const FVector Eye = Cam ? Cam->GetCameraLocation() / 100.0 : FVector::ZeroVector;      // X＝北、Y＝東
	Flash.bBlast = false;
	Flash.Energy = FVector2f::ZeroVector;
	Flash.ZoneN = 0;
	for (FCloudNuke& N : CloudNukes)
	{
		if (Hold >= 0.f) N.Age = Hold; else N.Age += Dt;
		bDisturbFast |= N.Age < 45.0;      // 網頁版 main.ts：洞還在擴大的 45 秒內 fastChange＝1
		azrw::CloudDisturb D;
		if (Slot < 2 && azrw::NukeDisturb(N.East - WindOffsetYM, N.North - WindOffsetXM, N.Alt, kCloudBaseM, N.Age, D))
		{
			DisA[Slot] = FVector4f(D.a[0], D.a[1], D.a[2], D.a[3]);
			Flash.ZoneS[Flash.ZoneN] = D.b[0];
			Flash.Zone[Flash.ZoneN++] = DisA[Slot];
			DisB[Slot++] = FVector4f(D.b[0], D.b[1], CVarFold.GetValueOnGameThread() ? -D.b[2] : D.b[2], D.b[3]);
			bDisturb = true;
		}
		float Z, Rgb[3], En[2];      // 好幾顆時只算照到鏡頭最亮的那一顆（網頁版 main.ts updateNuke 的 lightScore）
		if (!azrw::NukeFire(N.Alt, N.Age, Z, Rgb, En) || En[0] + En[1] < 0.001f) continue;
		const double Score = (En[0] + En[1]) / (1.0 + (FMath::Square(N.East - Eye.Y) + FMath::Square(N.North - Eye.X) + FMath::Square(N.Alt - Eye.Z)) / 3.8e8);
		if (Score > Best)
		{
			Best = Score;
			Flash.bBlast = true;
			Flash.BlastAt = FVector3f(float(N.East), float(N.North), Z);
			Flash.Energy = FVector2f(En[0], En[1]);
			DisFireAt = FVector4f(float(N.East - WindOffsetYM), float(N.North - WindOffsetXM), Z, 0.f);
			DisFire = FVector4f(Rgb[0], Rgb[1], Rgb[2], 0.f);
			bDisturb = true;
		}
	}
	Flash.bZoneFast = bDisturbFast && Flash.ZoneN > 0;
	if (bFlowJump) Flash.CloudSerial++;
	PushNukeShow();
	CloudNukes.RemoveAll([](const FCloudNuke& N) { return azrw::NukeOver(N.Age); });

	// 材質讀的那一份：沒有事件時全部是 0，著色器一個整數判斷就跳過；不用每格重送
	if (!bDisturb && !bWas && bDisturbSent && FlowT == FlowSent) return;
	const UWorld* W = GetWorld();
	UMaterialParameterCollectionInstance* Inst = W && SunMPC ? const_cast<UWorld*>(W)->GetParameterCollectionInstance(SunMPC) : nullptr;
	if (!Inst) return;
	const TPair<const TCHAR*, FVector4f> All[] = {{TEXT("DisA0"), DisA[0]}, {TEXT("DisB0"), DisB[0]}, {TEXT("DisA1"), DisA[1]}, {TEXT("DisB1"), DisB[1]}, {TEXT("DisFireAt"), DisFireAt}, {TEXT("DisFire"), FVector4f(DisFire.X, DisFire.Y, DisFire.Z, float(FlowT))}};      // 第四個數：雲隨時間變形到第幾秒，雲影照著變
	bool bOk = true;
	for (const auto& P : All) bOk &= Inst->SetVectorParameterValue(P.Key, FLinearColor(P.Value));
	if (!bOk && bDisturb && !bWas) UE_LOG(LogAzrDisturb, Warning, TEXT("MPC_AzrTrueSun 沒有核彈的參數：海面和島上的雲影不會有洞。重跑 ue/Scripts/build_cloud_vol_sun.py 和 build_ground_content.py（AZR_GROUND_ONLY=ocean_v2）"));
	bDisturbSent = !bDisturb;
	FlowSent = FlowT;
}

// 火球、蕈狀雲、衝擊波：位置和引爆後幾秒交給 AzrNukePass 畫。煙受的光、遠方霧的顏色照網頁版，會隨太陽高度變暗
void AAzrWeatherDirector::PushNukeShow()
{
	if (CloudNukes.Num() == 0 && !bNukeShown) return;
	bNukeShown = CloudNukes.Num() > 0;
	FAzrNukeInput In;
	for (const FCloudNuke& N : CloudNukes) In.Shots.Add({FVector(N.East, N.North, N.Alt), N.Age, 0.0});
	const double El = SunState.elevationDeg, Az = FMath::DegreesToRadians(SunState.azimuthDeg), E = FMath::DegreesToRadians(El);
	In.SunDir = FVector(FMath::Sin(Az) * FMath::Cos(E), FMath::Cos(Az) * FMath::Cos(E), FMath::Sin(E));
	// 煙受的光、遠方霧、濕度：網頁版的天氣預設，加上隨太陽高度變暗的整段算式（AzrWebSkyBlend.h）。陰天、霧網頁版沒有，用多雲那組【提案】
	const auto Look = [](int32 Type) -> const azrw::WebWeatherLook& { return Type == int32(azrw::EWeather::Clear) ? azrw::kWebClear : Type == int32(azrw::EWeather::Rain) || Type == int32(azrw::EWeather::Thunderstorm) ? azrw::kWebStorm : azrw::kWebCloudy; };
	const int32 To = Target().I(azrw::P::WeatherType);
	const azrw::WebSmokeLook L = azrw::WebSkyBlendSmoke(Look(Blender.Active() ? BlendFromType : To), Look(To), Blender.Active() ? azrw::Ease(Blender.Progress()) : 1.0, El);
	const auto V = [](const azrw::Rgb& C) { return FVector3f(float(C.r), float(C.g), float(C.b)); };
	In.SmokeSun = V(L.sun); In.SmokeAmb = V(L.amb); In.HazeCol = V(L.fog); In.HazeM = FVector2f(float(L.fogNear), float(L.fogFar)); In.Humidity = L.humidity;
	AzrSetNukes(In);
}
