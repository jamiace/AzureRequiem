// 雲影圖：把固定立體雲的影子先畫成圖，海面、島、樹、飛機每點查一次（算法和圖的排法在 ue/Shaders/AzrSeaShadow.ush 的 AzrSM_*，數字要一起改）
//   三張輪流：顯示的是「上一張」慢慢混到「這一張」，同時一格一小塊畫下一張；畫完那一刻剛好混完，所以永遠是連續的，沒有哪一格整張換掉。
//   太陽一直在動：每張都照「混到它那一刻」的太陽方向畫（用現在的速度往前估），不是照開始畫的時候。
//   還沒畫好、時間突然跳、鏡頭瞬間移到很遠：圖作廢，材質照舊每點逐步走（一樣的影子，只是慢），畫好再慢慢換上
#include "AzrWeatherDirector.h"
#include "AzrF14.h"
#include "Camera/PlayerCameraManager.h"
#include "Core/AzrTrueSun.h"
#include "Engine/Canvas.h"
#include "Engine/Texture.h"
#include "Engine/TextureRenderTarget2D.h"
#include "HAL/IConsoleManager.h"
#include "Kismet/GameplayStatics.h"
#include "Kismet/KismetRenderingLibrary.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/ScopeExit.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrCloudShadow, Log, All);

namespace
{
TAutoConsoleVariable<int32> CVarShadowMap(TEXT("azr.CloudShadowMap"), 1, TEXT("（azr.CloudVol 1、azr.SeaVolShadow 1 才生效）1＝雲影先畫成圖，每點查一次；0＝每點自己往太陽逐步走（慢，對照用）；2＝每 12 格一次整張重畫，不分塊、不混（拍單張核對用）"));
TAutoConsoleVariable<int32> CVarShadowTiles(TEXT("azr.CloudShadowTiles"), 1, TEXT("雲影圖每格畫幾塊（一塊 512×512，整張 96 塊）【提案】。圖作廢後要趕著補時是四倍"));
TAutoConsoleVariable<float> CVarShadowSec(TEXT("azr.CloudShadowSec"), 3.2f, TEXT("預設 3.2（12-27 ROG 同路線逐格比過，沒有突然跳）。雲影圖一張至少花幾秒畫完：張數高時有的格不畫；0＝照 CloudShadowTiles 每格都畫。每格不會畫得比 CloudShadowTiles 多，所以張數低時和 0 一樣。第一張、核彈推開雲時不作用"));

TAutoConsoleVariable<int32> CVarMoonCloudShadow(TEXT("azr.MoonCloudShadow"), 1, TEXT("（azr.TrueSun 開著時）1＝月光下也有雲影：太陽照不到海面以後，雲影圖改朝月亮畫，掛在月光上的材質查它；0＝月光沒有雲影"));
TAutoConsoleVariable<int32> CVarShadowAlong(TEXT("azr.CloudShadowAlong"), 1, TEXT("預設 1（12-27 離線比過，ROG 影子邊緣太暗還沒看清楚）。1＝雲影圖轉成對準太陽方位，順著太陽的方向用比較少的格（× 2 sin 仰角，30 度以上不省）：太陽低時地上順光方向移 21 m，光線只橫移 21 × sin 仰角，畫那麼細是重複的。橫向不變，每張花的格數（時間）也不變。0＝原本；下一張圖開始才換，照舊慢慢混過去"));

constexpr int32 kTile = 512, kW = 4096, kH = 6144;
struct FLevel { int32 X, Y, N; double SizeM; };      // 在圖上的位置、幾塊見方、蓋多大
constexpr FLevel kLevels[3] = {{0, 0, 8, 86016.0}, {0, 4096, 4, 174080.0}, {2048, 4096, 4, 348160.0}};
constexpr int32 kTiles = 8 * 8 + 4 * 4 + 4 * 4;
/** 編輯器裡貼圖還在編的時候拿到的是代用圖；安裝版沒有這回事，引擎也沒有這個函式 */
bool StillBuilding(const UTexture* T)
{
#if WITH_EDITOR
	return T->IsDefaultTexture();
#else
	return false;
#endif
}
constexpr int32 kDisturbSpeed = 8;      // 核彈推開雲時雲變得快：一格最多畫幾塊。實際照 DisturbSec 秒一張分攤，張數低時才會用到上限【提案】
constexpr double kMinElDeg = 1.0;      // 再低影子已經收光了（AzrSun_Vol 的 K）
}

/** 太陽已經照不到海面、月亮照得到：雲影圖換成朝月亮畫。兩個不會同時用，月光比日光暗四十萬倍 */
bool AAzrWeatherDirector::CloudShadowFromMoon() const { return bTrueSunWas && LastSunSurf <= 0.f && LastMoonSpec > 0.f && CVarMoonCloudShadow.GetValueOnGameThread() > 0; }

FLinearColor AAzrWeatherDirector::MoonShadowDir() const
{
	double N, E, U;
	azrw::DirectionFromAzEl(MoonState.azimuthDeg, MoonState.elevationDeg, N, E, U);
	return FLinearColor(float(N), float(E), float(U), CloudShadowFromMoon() ? 1.f : 0.f);
}

float AAzrWeatherDirector::MoonCloudShadowK() const { return CloudShadowFromMoon() ? float(AppliedParams[azrw::P::SunCloudShadowStrength]) : 0.f; }

void AAzrWeatherDirector::BeginShadowMapRound(int32 Round)
{
	ShBuild = Round;
	ShTile = 0;
	const bool bMoon = CloudShadowFromMoon();
	const double LightEl = bMoon ? MoonState.elevationDeg : SunState.elevationDeg, LightAz = bMoon ? MoonState.azimuthDeg : SunState.azimuthDeg;
	// 這張開始完全顯示的時刻：第一張一畫好就用；之後是畫完、再混完一輪
	const double Ahead = double(kTiles) / (FMath::Max(1, CVarShadowTiles.GetValueOnGameThread()) * (bDisturb ? kDisturbSpeed : 1)) * (ShHave == 0 ? 0.25 : 2.0 * ShSlow);
	const double El = FMath::Max(kMinElDeg, LightEl + ShElRate * Ahead);
	double E, N, U;
	azrw::DirectionFromAzEl(LightAz + ShAzRate * Ahead, El, N, E, U);
	ShCenter[Round] = ShLastPos;
	// 圖的方向和順光方向的格數，包成一個整數（同 AzrSeaShadow.ush 的 AzrSM_Turn）：格數 ÷ 8 ＋ 128 ×（方位，一圈 4096 份）。0＝不轉、不省。剛好 sin 倍時查出來的誤差會變大（tools/ue/cloud_pass/shadow_along.cpp），所以多畫一倍
	const int32 Along = CVarShadowAlong.GetValueOnGameThread() > 0 ? FMath::Clamp(FMath::CeilToInt32(2.0 * U * kTile / 8), 10, kTile / 8) : kTile / 8;
	ShTurn[Round] = Along < kTile / 8 ? Along + 128 * (FMath::RoundToInt32(FMath::Atan2(N, E) / UE_DOUBLE_TWO_PI * 4096.0) & 4095) : 0;
	static const IConsoleVariable* HighVar = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.CloudHigh"));
	for (int32 L = 0; L < 3; L++)
	{
		UMaterialInstanceDynamic* M = ShMid[Round * 3 + L];
		M->SetVectorParameterValue(TEXT("AzrShSq"), FLinearColor(float(ShLastPos.X), float(ShLastPos.Y), float(kLevels[L].SizeM), float(ShTurn[Round])));
		M->SetVectorParameterValue(TEXT("AzrShSunL"), FLinearColor(float(E), float(N), float(U), 0.f));
		M->SetScalarParameterValue(TEXT("SunVolShadow"), VolShadowUp() + (bTrueSunWas && HighVar ? 1.f + FMath::Clamp(HighVar->GetInt(), 0, 3) : 1.f));
	}
}

void AAzrWeatherDirector::UpdateCloudShadowMap()
{
	ON_SCOPE_EXIT { ApplyCloudShadowMap(SunShadowMid); ApplyCloudShadowMap(IsleMoonMid); };      // 每格都要交：換張以後，舊的那張下一格就會被畫掉
	const bool bMoon = CloudShadowFromMoon();
	double LightEl = bMoon ? MoonState.elevationDeg : SunState.elevationDeg; const double LightAz = bMoon ? MoonState.azimuthDeg : SunState.azimuthDeg;
	if (bWarmNuke && LightEl < kMinElDeg) LightEl = 10.0;      // 日落後、月亮還沒出來時起飛：讀取時照樣畫一張（畫面用不到，起飛前作廢），不然月光一接手才建著色器，卡 .2～.3 秒兩次（ROG 12-30）
	const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0);
	if (!Cam || !bSunShadowOn || CVarShadowMap.GetValueOnGameThread() <= 0 || LightEl < kMinElDeg)
	{
		ShHave = 0; ShValid = 0.f; ShTile = 0; ShLastEl = 1e9;
		return;
	}
	if (!bShTried)
	{
		bShTried = true;
		if (UMaterialInterface* Mat = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Materials/M_AzrCloudShadowMap.M_AzrCloudShadowMap")))
		{
			for (int32 I = 0; I < 3; I++)
			{
				UTextureRenderTarget2D* RT = NewObject<UTextureRenderTarget2D>(this);
				RT->RenderTargetFormat = RTF_R16f;
				RT->AddressX = RT->AddressY = TA_Clamp;
				RT->Filter = TF_Bilinear;
				RT->ClearColor = FLinearColor::White;
				RT->bAutoGenerateMips = false;
				RT->InitAutoFormat(kW, kH);
				RT->UpdateResourceImmediate(true);
				ShRT.Add(RT);
				for (int32 L = 0; L < 3; L++) { ShMid.Add(UMaterialInstanceDynamic::Create(Mat, this)); BindSky(ShMid.Last()); }
			}
			for (const TCHAR* Name : {TEXT("VT_AzrVolS"), TEXT("VT_AzrVolV")})
				if (UTexture* T = SkyTexture(Name)) ShVol.Add(T);
		}
		else UE_LOG(LogAzrCloudShadow, Warning, TEXT("找不到 M_AzrCloudShadowMap（先用 AZR_GROUND_ONLY=ocean_v2 跑 ue/Scripts/build_ground_content.py）：雲影照舊每點逐步走，比較慢"));
	}
	if (ShRT.Num() < 3) return;
	// 剛開遊戲時雲形貼圖還在載入（由糊到細；用編輯器執行時還會先給佔位圖）：這時就畫，圖裡會少掉一大半雲影，要好幾輪才換掉
	if (!bShVolReady)
	{
		for (UTexture* T : ShVol)
			if (T && (!T->GetResource() || StillBuilding(T) || T->HasPendingInitOrStreaming() || !T->IsFullyStreamedIn())) return;
		bShVolReady = true;
	}

	// 太陽這一格走多少；鏡頭在雲的座標裡走多遠。跳太多＝換時間或瞬間移動
	const FVector C = Cam->GetCameraLocation();
	const FVector2D Wind = GetCloudWindOffsetM(), Pos(C.Y * 0.01 - Wind.Y, C.X * 0.01 - Wind.X);
	const double DEl = LightEl - ShLastEl, DAz = FMath::FindDeltaAngleDegrees(ShLastAz, LightAz);
	const bool bFirst = ShLastEl > 1e8, bFar = bFirst || bFlowJump || (Pos - ShLastPos).Size() > 5000.0;
	// 按住改時間：太陽一格走 .03～.4 度、一直走。每格都當成跳時間的話，圖永遠畫不好，雲影整段退回每點逐步走，就是那個頓。
	// 所以照用手上這張、快一點畫下一張（對準現在的太陽，不往前猜）；放手後再快畫三張，影子就跟太陽對上【提案】
	const double Turn = FMath::RadiansToDegrees(FMath::Acos(FMath::Clamp(FVector::DotProduct(FRotator(ShLastEl > 1e8 ? 0.0 : ShLastEl, ShLastAz, 0.0).Vector(), FRotator(LightEl, LightAz, 0.0).Vector()), -1.0, 1.0)));
	const bool bJump = bFar || Turn > 0.6, bGlide = !bJump && Turn > 0.02;
	if (bJump) ShCatch = 0; else if (bGlide) ShCatch = 3;
	ShElRate = bJump || bGlide ? 0.0 : FMath::Lerp(ShElRate, DEl, ShElRate == 0.0 ? 1.0 : 0.1);
	ShAzRate = bJump || bGlide ? 0.0 : FMath::Lerp(ShAzRate, DAz, ShAzRate == 0.0 ? 1.0 : 0.1);
	ShLastEl = LightEl; ShLastAz = LightAz; ShLastPos = Pos;
	if (bJump)
	{
		ShHave = 0; ShValid = 0.f;
		BeginShadowMapRound(0);
		if (bFirst) return;      // 第一格還不知道太陽走多快
	}

	const bool bOnce = CVarShadowMap.GetValueOnGameThread() == 2;
	if (bOnce && ShHave > 0 && GFrameCounter % 12 != 0) return;
	int32 Count = bOnce ? kTiles : FMath::Clamp(CVarShadowTiles.GetValueOnGameThread() * (bDisturb ? kDisturbSpeed : ShHave == 0 || ShCatch > 0 ? 4 : 1), 1, kTiles);
	const float Sec0 = CVarShadowSec.GetValueOnGameThread(), Sec = bDisturb && Sec0 > 0.f ? FMath::Min(Sec0, 2.f * DisturbSec) : ShCatch > 0 ? FMath::Min(Sec0, .8f) : Sec0, Dt = FMath::Clamp(GetWorld()->GetDeltaSeconds(), 0.f, 0.1f);
	if (Sec > 0.f && Dt > 0.f && !bOnce)
	{
		const float Due = Dt * kTiles / Sec;      // 照秒數，這一格該畫幾塊
		// 一張實際要幾倍格數：下一張照這個估「換上時太陽在哪」。第一張趕著畫的時候就先估好
		ShSlow = FMath::Lerp(ShSlow, FMath::Max(1.0, double(FMath::Max(1, CVarShadowTiles.GetValueOnGameThread()) * (bDisturb ? kDisturbSpeed : 1)) / Due), ShSlow == 1.0 ? 1.0 : 0.05);
		if (ShHave > 0)
		{
			const bool bRest = GFrameCounter == GAzrEnvCapFrame, bShared = GAzrEnvCapFrame > 0 && GFrameCounter < GAzrEnvCapFrame + 8;      // 這一格在拍飛機四周實景：先欠著，下幾格補
			ShOwe = FMath::Min(ShOwe + Due, float(bShared ? Count * 2 : Count)); Count = bRest ? 0 : FMath::Min(FMath::FloorToInt(ShOwe), Count); ShOwe -= Count;
			if (Count == 0) { ShValid = FMath::Min(1.f, ShValid + 1.f / 30.f); return; }
		}
	}
	else ShSlow = 1.0;
	UCanvas* Canvas = nullptr;
	FVector2D CanvasSize;
	FDrawToRenderTargetContext Ctx;
	GAzrSmallFrame = GFrameCounter;
	UKismetRenderingLibrary::BeginDrawCanvasToRenderTarget(this, ShRT[ShBuild], Canvas, CanvasSize, Ctx);
	for (int32 I = 0; I < Count && ShTile < kTiles; I++, ShTile++)
	{
		int32 L = 0, T = ShTile;
		while (T >= kLevels[L].N * kLevels[L].N) { T -= kLevels[L].N * kLevels[L].N; L++; }
		const FLevel& V = kLevels[L];
		const int32 X = T % V.N, Y = T / V.N;
		const double Uv = 1.0 / V.N;
		const int32 Px = ShTurn[ShBuild] ? (ShTurn[ShBuild] & 127) * 8 : kTile;      // 這一塊順光方向幾格
		if (Canvas) Canvas->K2_DrawMaterial(ShMid[ShBuild * 3 + L], FVector2D(V.X + X * Px, V.Y + Y * kTile), FVector2D(Px, kTile), FVector2D(X * Uv, Y * Uv), FVector2D(Uv, Uv));
	}
	UKismetRenderingLibrary::EndDrawCanvasToRenderTarget(this, Ctx);
	if (ShHave > 0) ShValid = FMath::Min(1.f, ShValid + 1.f / 30.f);
	if (bOnce) ShValid = 1.f;
	if (ShTile < kTiles) return;

	// 畫完一張：剛才顯示的已經混到底，往下輪
	ShPrev = ShHave == 0 || bOnce ? ShBuild : ShCur;
	ShCur = ShBuild;
	if (ShHave == 0) UE_LOG(LogAzrCloudShadow, Log, TEXT("雲影圖第一張畫好，開始使用"));
	ShHave = FMath::Min(ShHave + 1, 2);
	if (ShCatch > 0) ShCatch--;      // 還按著的話，下一格又會補回 3
	BeginShadowMapRound(ShPrev == ShCur ? (ShCur + 1) % 3 : 3 - ShPrev - ShCur);
}

void AAzrWeatherDirector::ApplyCloudShadowMap(UMaterialInstanceDynamic* Mid) const
{
	if (!Mid) return;
	const bool bOk = ShHave > 0 && ShRT.Num() == 3;
	if (bOk)
	{
		Mid->SetTextureParameterValue(TEXT("AzrShA"), ShRT[ShPrev]);
		Mid->SetTextureParameterValue(TEXT("AzrShB"), ShRT[ShCur]);
		Mid->SetVectorParameterValue(TEXT("AzrShC"), FLinearColor(float(ShCenter[ShPrev].X), float(ShCenter[ShPrev].Y), float(ShCenter[ShCur].X), float(ShCenter[ShCur].Y)));
	}
	Mid->SetVectorParameterValue(TEXT("AzrShW"), FLinearColor(bOk ? float(ShTile) / kTiles : 0.f, bOk ? ShValid : 0.f, bOk ? float(ShTurn[ShPrev]) : 0.f, bOk ? float(ShTurn[ShCur]) : 0.f));
}
