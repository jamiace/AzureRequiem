#include "AzrJetPawn.h"
#include "AzrCpuParts.h"
#include "Game/AzrFlightSound.h"
#include "UnrealClient.h"
#include "Game/SAzrJetOverlay.h"

#include "AzrBoom.h"
#include "AzrCloudPass.h"
#include "AzrIslandActor.h"
#include "AzrOceanActor.h"
#include "AzrStage3Actor.h"
#include "Containers/Ticker.h"
#include "RenderTargetPool.h"
#include "AzrStage3Beacon.h"
#include "AzrStage3Detail.h"
#include "AzrJetBridge.h"
#include "AzrPrewarm.h"
#include "AzrTakeoffFile.h"
#include "AzrWeatherDirector.h"
#include "AzrWeatherGameMode.h"
#include "Camera/PlayerCameraManager.h"
#include "ContentStreaming.h"
#include "CoreGlobals.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "Flight/AzrFlightData.generated.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/PlayerInput.h"
#include "Framework/Application/SlateApplication.h"
#include "HAL/IConsoleManager.h"
#include "HAL/PlatformMisc.h"
#include "HAL/PlatformProcess.h"
#include "HAL/PlatformTime.h"
#include "Hud/SAzrFlightHud.h"
#include "InputCoreTypes.h"
#include "Misc/FileHelper.h"
#include "Misc/CommandLine.h"
#include "Misc/CoreDelegates.h"
#include "Misc/ConfigCacheIni.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "PipelineStateCache.h"
#include "Sim/AzrM3Geo.h"
#include "Styling/CoreStyle.h"
#include "Ui/SAzrMenu.h"
#include "Widgets/Images/SImage.h"

namespace { constexpr double SimStep = 1.0 / azrw::plane::PlanePath::Hz; }

AAzrJetPawn::AAzrJetPawn()
{
	HelpLines = {TEXT("按 F2 收起這些資料")};      // 不能空：抬頭顯示靠它認出是在開飛機。操作說明不放畫面上（導演 12-28），和網頁版一樣在「設定」的按鍵分頁
	BaseHelp = HelpLines;
}

static TAutoConsoleVariable<float> CVarTestAltM(TEXT("azr.TestAltM"), 0.f, TEXT("測試用：下一輪從多高（公尺）出發，蓋過 -AzrTestAltM；0＝不管"));
/** 隧道裡眼睛適應暗處：第三關的地圖問鏡頭離洞口多遠（隧道的資料在這個模組） */
static double TunnelDepthM(const FVector& Cm) { const auto T = azr::sim::tunnelInside(Cm.Y * .01, Cm.Z * .01, -Cm.X * .01, true, 1); if (!T) return -1.0; const auto O = azr::sim::tunnelOpenLen(T->bore); return FMath::Max(FMath::Min(T->s - O.a, T->len - O.b - T->s), 0.0); }      // 從洞口算起，不是從中心線的端點（洞口往山裡退了 180～540 m）
/** 機身在隧道裡的燈光（網頁版 tunnelAdapt.ts 的 updateAircraftTunnel）：這一點在哪一管，中心線當直線。洞口外 60 m 也算，機頭先進洞就開始換 */
static bool TunnelAxisM(const FVector& Cm, FVector& O, FVector4f& A, FVector4f& B)
{
	const auto T = azr::sim::tunnelAt(Cm.Y * .01, -Cm.X * .01, true, 6, 60); if (!T || Cm.Z * .01 < T->deck - 10 || Cm.Z * .01 > T->ceil + 10) return false;
	const auto Op = azr::sim::tunnelOpenLen(T->bore); O = FVector(-T->cz, T->cx, T->deck) * 100; A = FVector4f(-T->dz, T->dx, T->s, T->len); B = FVector4f(Op.a, Op.b, 0, 1); return true;
}
static const bool bTunnelDepth = (AAzrStage3Actor::TunnelDepth = &TunnelDepthM, AAzrStage3Actor::TunnelAxis = &TunnelAxisM, true);

void AAzrJetPawn::BeginPlay()
{
	Super::BeginPlay();
#if !WITH_EDITOR
	ScreenshotDir = FPaths::Combine(FPlatformProcess::UserDir(), TEXT("AzureRequiem"));      // 安裝版：截圖放「文件」裡，不用開發電腦的 D 槽
#endif
	Common = azr::MakeFlightCommon();
	Settings.Load(); if (FString N; FParse::Value(FCommandLine::Get(), TEXT("AzrPlane="), N)) Settings.aircraft = N;      // 先知道要開哪一架，只載那一架。-AzrPlane=F-22：測試用
	FString A; TArray<FString> P;
	if (FParse::Value(FCommandLine::Get(), TEXT("AzrJetStart="), A, false) && A.ParseIntoArray(P, TEXT(",")) == 4) Start = FVector4d(FCString::Atod(*P[0]), FCString::Atod(*P[1]), FCString::Atod(*P[2]), FCString::Atod(*P[3]));
	AAzrWeatherDirector* Dir = AAzrWeatherDirector::FindOrSpawn(GetWorld());
	Jet = GetWorld()->SpawnActor<AAzrF14>();
	if (Jet && !Jet->Build(Settings.aircraft) && !Jet->Build()) { Jet->Destroy(); Jet = nullptr; StatusText = TEXT("找不到 F-14 的素材（要先跑 build_f14.py），只剩鏡頭在飛"); StatusUntil = FPlatformTime::Seconds() + 20; }
	Boom = GetWorld()->SpawnActor<AAzrBoom>();
	if (Boom && !Boom->Build(Jet ? Jet->Env() : nullptr)) { Boom->Destroy(); Boom = nullptr; UE_LOG(LogTemp, Warning, TEXT("找不到爆炸的材質（要重跑 build_f14.py），撞地不會有火和煙")); }
	if (Boom) Boom->Sim.ground = [this](double X, double Y) { return GroundAt(X, Y); };
	TakePlane();
	Combat.Init(GetWorld(), Boom, [this](double X, double Y) { return GroundAt(X, Y); }, &Chase, &Shake, Jet);
	if (Dir && Jet) Dir->bVolJet = true;
	if (FParse::Param(FCommandLine::Get(), TEXT("AzrWebTurn"))) azr::RealTurn() = false;      // 比對用：轉動速度改回網頁版
	bUnfocusedOk = FParse::Param(FCommandLine::Get(), TEXT("AzrUnfocused"));      // 自動測試：視窗不在最前面也照飛
	if (FParse::Param(FCommandLine::Get(), TEXT("AzrStickTest"))) TestAt = 0;
	Fight = FParse::Param(FCommandLine::Get(), TEXT("AzrRange")) ? EAzrFight::Range : FParse::Param(FCommandLine::Get(), TEXT("AzrBattle")) ? EAzrFight::Battle : EAzrFight::Free; bAutoFly = FParse::Param(FCommandLine::Get(), TEXT("AzrBattleAI")); if (FString M; FParse::Value(FCommandLine::Get(), TEXT("AzrMission="), M)) { Combat.Plan.Mission = M; MissionIsland(); } if (FString M; FParse::Value(FCommandLine::Get(), TEXT("AzrDifficulty="), M)) Combat.Plan.Difficulty = M;      // 測試用：直接從打靶場、空戰開始；空戰由電腦代飛
	if (FString M; FParse::Value(FCommandLine::Get(), TEXT("AzrGunTest="), M)) { GunMode = M == TEXT("keys") ? 2 : 1; Gunner.arms = M == TEXT("arms"); TestAt = 0; }
	// -AzrAutoStick=航點檔：錄影時由程式推模擬手把（Game/AzrAutoStick.h），飛行、鏡頭、聲音和人飛的完全一樣
	if (FString File; FParse::Value(FCommandLine::Get(), TEXT("AzrAutoStick="), File))
	{
		TArray<FString> Rows; FFileHelper::LoadFileToStringArray(Rows, *File);
		for (const FString& Row : Rows) { TArray<FString> C; if (!Row.StartsWith(TEXT("#")) && Row.ParseIntoArray(C, TEXT(",")) >= 3) Auto.way.push_back({FCString::Atod(*C[0]), FCString::Atod(*C[1]), FCString::Atod(*C[2]), C.Num() > 3 ? FCString::Atod(*C[3]) : 0.0}); }
		UE_LOG(LogTemp, Display, TEXT("自動推桿：%d 個航點（%s）"), int32(Auto.way.size()), *File);
	}
	bHud = !FParse::Param(FCommandLine::Get(), TEXT("AzrNoHud"));      // 跟影片並排、錄風景時不疊字
	if (FParse::Value(FCommandLine::Get(), TEXT("AzrSunSpeed="), ClockRate)) ClockRate = FMath::Clamp(ClockRate, SunSpeedMin, SunSpeedMax);
	if (FParse::Param(FCommandLine::Get(), TEXT("AzrHoldTime"))) ClockRate = 0;
	if (FAzrTakeoffFile::Wanted()) { TakeoffDone = FAzrTakeoffFile::Read(TakeoffNotes); UseTakeoff(TakeoffDone); }      // 時刻和天氣由 AAzrWeatherGameMode::StartPlay 設
	LoadBinds(); Devices = MakeUnique<FAzrStickDevices>(); Sound = UAzrFlightSound::Attach(this); Combat.Voice(Sound); ApplySettings();      // 解析度等第一個 Tick 才設：載入關卡時先畫的那格沒人看得到，用 AAzrWeatherGameMode::InitGame 設的小比例
	if (UGameViewportClient* View = GetWorld()->GetGameViewport()) { SAssignNew(Overlay, SAzrJetOverlay); View->AddViewportWidgetContent(Overlay.ToSharedRef(), 1); }
	Respawn(false); BuildMenu();
	StartLoad();
	// 自動測試、錄影直接起飛，其他一律從標題開始
	if (bUnfocusedOk || TestAt >= 0 || !Auto.way.empty() || FParse::Param(FCommandLine::Get(), TEXT("AzrNoTitle"))) { SongNow = FParse::Param(FCommandLine::Get(), TEXT("AzrMusic")) ? 0 : -1; }
	else { bPaused = bTitle = true; ShowMenu(EAzrPage::Loading); }      // 讀取完才開標題、放標題曲（Waiting）
	FParse::Value(FCommandLine::Get(), TEXT("AzrJetHull="), Hull);      // 測試用：從這個耐久開始（.2＝一撞就墜毀、一路冒濃煙）
}

static TAutoConsoleVariable<FString> CVarJetEye(TEXT("azr.JetEye"), TEXT(""), TEXT("測試拍攝用：鏡頭掛在自己的飛機旁邊，前,右,上（公尺），跟著機身轉；空的＝平常的鏡頭"));
/** 換成出擊準備選的那一架：飛行數字照網頁版那一架（Flight/AzrFlightData），鏡頭照 src/data/aircraft.ts 的 cameraOffsets */
void AAzrJetPawn::TakePlane()
{
	if (Jet && !Jet->Wear(Settings.aircraft)) { StatusText = FString::Printf(TEXT("找不到 %s 的素材，先開原來的 %s"), *Settings.aircraft, *Jet->Worn()); StatusUntil = FPlatformTime::Seconds() + 15; Settings.aircraft = Jet->Worn(); }
	static const struct { const char* Id; double Up, Back, NoseUp, NoseFwd; } Cams[] = {{"F/A-18", 5.2, 30, 1.5, 6.2}, {"F-22", 5.4, 31, 1.5, 6.6}, {"F-35", 5.0, 27, 1.4, 5.4}, {"F-14", 5.6, 33, 1.6, 6.8}, {"Su-30", 5.8, 35, 1.6, 8}, {"Su-35", 5.8, 35, 1.6, 8}, {"Su-47", 5.8, 36, 1.6, 8.5}, {"Su-57", 5.6, 34, 1.5, 7.5}};
	const std::string Id = TCHAR_TO_UTF8(*Settings.aircraft); for (int I = 0; I < azr::AircraftCount(); I++) if (azr::MakeAircraft(I).id == Id) BaseDef = azr::MakeAircraft(I);
	for (const auto& C : Cams) if (Id == C.Id) { CamDef.chase = azr::V3(0, C.Up, C.Back); CamDef.nose = azr::V3(0, C.NoseUp, -C.NoseFwd); }
	Combat.Plan.Aircraft = Settings.aircraft; ApplyCheats();
}
/** 作弊功能改了、換了飛機：飛行用的機體資料照倍率放大（Sim.ts applyPlayerPerf），其餘交給戰鬥那邊 */
void AAzrJetPawn::ApplyCheats()
{
	const double M = Combat.Cheat.maneuverMul, V = Combat.Cheat.speedMul; Def = BaseDef; for (double* P : {&Def.pitchRate, &Def.rollRate, &Def.yawRate}) *P *= M;
	for (double* P : {&Def.maxSpeed, &Def.maxSpeedSL, &Def.milSpeed, &Def.milSpeedSL, &Def.cruiseSpeed, &Def.acceleration, &Def.afterburnerThrust}) *P *= V; Combat.ApplyCheats();
}

void AAzrJetPawn::StartLoad()
{
	bReady = bLoadStuck = false; Load = azrload::Bar(); LoadLast = LoadWorst = 0; LoadStart = FPlatformTime::Seconds();
	if (FParse::Param(FCommandLine::Get(), TEXT("AllowSoftwareRendering"))) { Load.needFrames = 20; Load.needSec = 0; } FParse::Value(FCommandLine::Get(), TEXT("AzrLoadFrames="), Load.needFrames);      // 雲端用處理器算圖一格好幾秒：只等 20 格
}

/** 起點和流速。命令列指定的優先 */
void AAzrJetPawn::UseTakeoff(const azrw::Takeoff& T)
{
	const TCHAR* Cmd = FCommandLine::Get(); FString A;
	if (!FParse::Value(Cmd, TEXT("AzrJetStart="), A, false)) { Start = FVector4d(T.NorthM(), T.EastM(), T.AltM(), T.headDeg); bFileStart = true; }
	if (!FParse::Param(Cmd, TEXT("AzrHoldTime")) && !FParse::Value(Cmd, TEXT("AzrSunSpeed="), A)) { bAutoHour = T.rate > 0; ClockRate = T.rate > 0 ? T.rate : SunSpeed; }      // 固定時流速留著，在選單改回「流動」就照平常走
}

/** 按 START、重新開始時重讀起飛設定檔。傳回 true＝換了天氣或時刻差很多，要再等一次讀取畫面。
 *  檔案是預設內容、也沒改過時什麼都不動：時刻接著走，「換個地方」之後重來也留在那裡（沒有這個檔以前就是這樣）。
 *  玩家在選單調過時間、天氣，而檔案沒再改：以選單為準 */
bool AAzrJetPawn::ReloadTakeoff()
{
	if (Fight != EAzrFight::Free || !FAzrTakeoffFile::Wanted()) return false; azrw::Takeoff T = FAzrTakeoffFile::Read(TakeoffNotes); if (Settings.freeSky > 0) T.sky = azrw::TakeoffSky(Settings.freeSky);      // 出擊準備頁選了天氣就用選的
	if (T == TakeoffDone && (bMenuSky || T == azrw::Takeoff())) return false;
	bMenuSky = false; TakeoffDone = T; UseTakeoff(T); AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); if (!Dir) return false;
	const double HourWas = Dir->Applied()[azrw::P::TimeHour]; const bool bSky = AAzrWeatherGameMode::ApplyTakeoff(*Dir, T); const double Gap = FMath::Abs(Dir->Target()[azrw::P::TimeHour] - HourWas);
	return bSky || FMath::Min(Gap, 24 - Gap) > .1;      // 6 分鐘以上：天空、雲影、反射要重算，躲在讀取畫面後面做完
}

bool AAzrJetPawn::MissionSky()
{
	if (Combat.Plan.Free()) return false;      // 自由飛行途中從暫停選單進的空戰：天空照原來的
	const auto& All = azr::sim::MISSION_ENV(); const auto E = All.find(Combat.Plan.Mission.StartsWith(TEXT("D03")) ? "D03" : FAzrSortie::Key(Combat.Plan.Mission)); AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); if (E == All.end() || !Dir) return false;
	azrw::Takeoff T; T.hour = E->second.hour; T.rate = SunSpeed; const bool bStorm = E->second.weather == "storm"; T.sky = E->second.weather == "clear" ? azrw::TakeoffSky::Fair : bStorm ? azrw::TakeoffSky::Storm : azrw::TakeoffSky::Auto; bMenuSky = false; TakeoffDone = T;      // 記下來：之後按自由飛行，才知道要換回起飛設定檔的天空
	if (FString A; !FParse::Param(FCommandLine::Get(), TEXT("AzrHoldTime")) && !FParse::Value(FCommandLine::Get(), TEXT("AzrSunSpeed="), A)) { bAutoHour = true; ClockRate = SunSpeed; }
	const double HourWas = Dir->Applied()[azrw::P::TimeHour]; const int32 WetWas = Dir->Target().I(azrw::P::WeatherType); const bool bSky = AAzrWeatherGameMode::ApplyTakeoff(*Dir, T);
	const int32 Kind = bStorm && Dir->CurrentSky() != azrw::kOldGreySky ? 3 : 0;      // 5 號雷雨自己帶雨幕、暗雲底、海色，不再疊選單的雷雨
	if (Kind) Dir->SetWeatherType(Kind, true);
	const double Gap = FMath::Abs(Dir->Target()[azrw::P::TimeHour] - HourWas); return bSky || WetWas != Kind || FMath::Min(Gap, 24 - Gap) > .1;
}

/** 這一關要第幾張地圖：1＝第一關、自由飛行，2＝第二關，3＝第三關 */
int32 AAzrJetPawn::MissionMap() const { return Fight != EAzrFight::Battle ? 1 : Combat.Plan.Mission.StartsWith(TEXT("D02")) ? 2 : Combat.Plan.Mission.StartsWith(TEXT("D03")) ? 3 : 1; }

// 叫顯示卡把放掉的東西真的還出來：它要把手上的格子畫完才還。不等的話，下一張地圖先載進來，兩份疊在一起
static void WaitGpuFree()
{
	ENQUEUE_RENDER_COMMAND(AzrDropTargets)([](FRHICommandListImmediate& R) { GRenderTargetPool.FreeUnusedResources(); });      // 沒在用的畫布也先還，下一格要用再建
	for (int32 I = 0; I < 2; I++) { ENQUEUE_RENDER_COMMAND(AzrDropMap)([](FRHICommandListImmediate& R) { R.SubmitAndBlockUntilGPUIdle(true); }); FlushRenderingCommands(); }
}

static TAutoConsoleVariable<float> CVarSwapPct(TEXT("azr.SwapPct"), 0.f, TEXT("換地圖時，讀取畫面後面的頭 60 格用百分之幾的解析度畫（和開遊戲那次同一招，沒人看得到），壓低載入那一秒的顯存。0＝不換【提案，還沒量】"));

static TAutoConsoleVariable<int32> CVarSwapGap(TEXT("azr.SwapGap"), 36, TEXT("換地圖：收掉舊的以後，讀取畫面後面真的過幾格才載新的（至少 30；0＝同一格就載，比對用）。引擎把貼圖、緩衝放在 32～64 MB 一塊的池裡，空塊要到格子結束、而且 20 格沒人用才還給顯示卡；同一格裡等顯示卡幾次都等不到，新舊地圖會疊在一起【提案，還沒在遊戲電腦量】"));

/** 引擎每 61.1 秒把沒人用的物件收一次，那一格主執行緒多 10～12 毫秒，整格 25～30（遊戲電腦 01-03，兩趟 10 次全對上）。飛行中改成很久才自己收，暫停、補給、換關時照收，那時看不到卡 */
static TAutoConsoleVariable<float> CVarGcFly(TEXT("azr.GcFly"), 600.f, TEXT("飛行中隔幾秒才回收沒人用的物件；0＝照引擎的 61.1 秒【提案】"));
static void GcPace(bool bPause)
{
	static float Was = -1; static double Last = 0; const float Want = CVarGcFly.GetValueOnGameThread();
	IConsoleVariable* const C = IConsoleManager::Get().FindConsoleVariable(TEXT("gc.TimeBetweenPurgingPendingKillObjects")); if (!C) return;
	if (Was < 0) Was = C->GetFloat();
	if (const float To = Want > 0 ? Want : Was; C->GetFloat() != To) { C->SetWithCurrentPriority(*FString::SanitizeFloat(To)); UE_LOG(LogTemp, Display, TEXT("回收間隔 %.1f 秒"), C->GetFloat()); }
	if (const double Now = FPlatformTime::Seconds(); bPause && Want > 0 && GEngine && Now - Last > 60) { Last = Now; GEngine->ForceGarbageCollection(true); }
}

/** 換地圖時讓引擎把顯示卡記憶體的池整理勤一點：平常一格只清一塊，零星幾張小圖就佔住整塊不還，來回換關越換越多。一格搬的量照舊有上限（32 MB），讀取完換回原本的值 */
static void PackPools(bool bOn)
{
	static bool bNow = false; static float Was[2] = {1, .9f}; if (bNow == bOn) return; bNow = bOn; const TCHAR* const Names[] = {TEXT("RHIPoolAllocator.DefragMaxPoolsToClear"), TEXT("RHIPoolAllocator.DefragSizeFraction")}; const float To[] = {-1, .98f};
	for (int32 I = 0; I < 2; I++) if (IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(Names[I])) { if (bOn) Was[I] = C->GetFloat(); C->SetWithCurrentPriority(*FString::SanitizeFloat(bOn ? To[I] : Was[I], 0)); }
}

/** 要換地圖時，先把上一關的收乾淨。不收的話，舊島、舊城市要等引擎自己回收（最久約一分鐘），這段時間和新地圖一起佔顯示卡。只在讀取畫面後面叫。傳回 true＝收了 */
bool AAzrJetPawn::DropMap(bool bStarting)
{
	AAzrIslandActor* A = AAzrIslandActor::Find(GetWorld()); if (!A || A->CurrentMap() == MissionMap()) return false;
	A->UseMap(3); if (AAzrStage3Actor* S3 = AAzrStage3Actor::Find(GetWorld())) S3->Destroy();
	for (TActorIterator<AAzrStage3Detail> It(GetWorld()); It; ++It) It->Destroy();      // 第三關的地標、路燈、航空警示燈跟城市是分開的，不一起收就要等下一次回收
	for (TActorIterator<AAzrStage3Beacon> It(GetWorld()); It; ++It) It->Destroy();
	for (TActorIterator<AAzrOceanActor> It(GetWorld()); It; ++It) It->DropIsle();
	if (bStarting) return true;
	if (MissionMap() != 1) Combat.StockPlasma(false);      // 趁這次回收一起放掉
	if (MissionMap() != 2) Combat.StockAnzu(false);      // 趁這次回收一起放掉
	const double T0 = FPlatformTime::Seconds(); CollectGarbage(GARBAGE_COLLECTION_KEEPFLAGS); WaitGpuFree(); SwapWait = 10;      // 第三關換第一關是同一份天空，沒有換天空那次等待；少了這一步，舊城市和新的島疊在一起，顯存 6,239 MB（遊戲電腦 01-01）
	UE_LOG(LogTemp, Display, TEXT("上一關的地圖收掉了，%.2f 秒，ANZU 的貼圖%s"), FPlatformTime::Seconds() - T0, FindObject<UObject>(nullptr, TEXT("/Game/AzrWeather/Anzu/T_Anzu_Base0.T_Anzu_Base0")) ? TEXT("還在") : TEXT("不在")); return true;
}

/** 換成這一關的島：第一關、自由飛行 7 座，第二關 6 座，第三關不用這些島，開那張城市地圖 */
void AAzrJetPawn::OpenMap()
{
	const int32 Map = MissionMap(); AAzrIslandActor* A = AAzrIslandActor::Find(GetWorld()); if (Map == 2) Combat.StockAnzu(true); if (Map == 1) Combat.StockPlasma(true);
	const bool bOk = Map == 3 ? AAzrStage3Actor::Open(GetWorld()) != nullptr : A && A->UseMap(Map); UE_LOG(LogTemp, Display, TEXT("換成第 %d 關的島：%s"), Map, bOk ? TEXT("好了") : TEXT("失敗"));
}

bool AAzrJetPawn::MissionIsland() { if (!DropMap(true)) return false; OpenMap(); return true; }      // 開場時（命令列指定任務）用：那時不能回收，引擎自己會收

void AAzrJetPawn::StartSortie(const FAzrSortie& S) { UE_LOG(LogTemp, Display, TEXT("出擊：%s，難度 %s，兵裝 %s、%s、%s"), *S.Mission, *S.Difficulty, *Settings.arms[0], *Settings.arms[1], *Settings.arms[2]); Combat.Plan = S; Fight = S.Free() ? EAzrFight::Free : EAzrFight::Battle; Away.Reset(); Launch(); }

/** 起點太靠近山就抬高：腳下和正前方 1 公里最高的地再加 100 m */
void AAzrJetPawn::LiftStart()
{
	const double C = FMath::Cos(FMath::DegreesToRadians(Start.W)), S = FMath::Sin(FMath::DegreesToRadians(Start.W)); double Top = 0; for (double D = 0; D <= 1000; D += 25) Top = FMath::Max(Top, GroundAt(Start.X + C * D, Start.Y + S * D));
	if (Top <= 0 || Start.Z >= Top + 100) return;
	Start.Z = Top + 100; TakeoffNotes.Add(FString::Printf(TEXT("這個位置有山，起始高度抬高到 %d ft"), FMath::RoundToInt32(Start.Z / .3048)));
}

void AAzrJetPawn::ShowTakeoffNotes()
{
	if (TakeoffNotes.IsEmpty()) return;
	StatusText = TEXT("起飛設定檔：\n") + FString::Join(TakeoffNotes, TEXT("\n")); StatusUntil = FPlatformTime::Seconds() + 15; TakeoffNotes.Reset();
}

void AAzrJetPawn::EndPlay(const EEndPlayReason::Type Reason)
{
	Feel.Close();
	if (HudView.IsValid()) if (UGameViewportClient* V = GetWorld()->GetGameViewport()) V->RemoveViewportWidgetContent(HudView.ToSharedRef());
	if (UGameViewportClient* V = GetWorld()->GetGameViewport()) { V->bDisableWorldRendering = false; if (Menu.IsValid()) V->RemoveViewportWidgetContent(Menu.ToSharedRef()); }
	Menu.Reset(); HudView.Reset(); Devices.Reset();      // 停掉震動、扳機回到原位
	if (UGameViewportClient* View = GetWorld()->GetGameViewport(); View && Overlay.IsValid()) { View->RemoveViewportWidgetContent(Overlay.ToSharedRef()); if (Curtain.IsValid()) View->RemoveViewportWidgetContent(Curtain.ToSharedRef()); } Overlay.Reset(); Curtain.Reset();
	Super::EndPlay(Reason);
}

double AAzrJetPawn::GroundAt(double NorthM, double EastM) const
{
	if (Combat.InStage3()) return Combat.Land3(NorthM, EastM);
	if (!Island.IsValid()) Island = AAzrIslandActor::Find(GetWorld());      // 島沒有碰撞面，射線永遠打不到：直接讀畫出來的地表高度
	return Island.IsValid() ? Island->LandHeightM(NorthM, EastM) : 0.0;
}

/** 撞到海或地，照網頁版 src/game/Sim.ts:1045 的玩家撞地（普通難度）：扣三成耐久、朝原方向彈回、機頭抬 14 度；耐久用完才算墜毀。墜毀後網頁版是結算，這裡沒有戰鬥，回到這次的起點。傳回 true＝已重飛 */
bool AAzrJetPawn::HitGround(double Dt)
{
	BumpCd = FMath::Max(0.0, BumpCd - Dt);
	double Ground = GroundAt(-Air.pos.z, Air.pos.x); if (Combat.InStage3() && Combat.HitStage3(Air, Dt, Ground)) { Chase.AddShake(1.7); if (Sound) Sound->Bump(); return false; } if (Air.pos.y > Ground + 2) return false;
	if (BumpCd <= 0)
	{
		const azrw::fx::P3 At{-Air.pos.z, Air.pos.x, Air.pos.y};
		Chase.AddShake(1.7); /* 網頁：近處爆炸 .5＋受擊 1.2 */ Shake.Pulse(1, 1, .55, true, FPlatformTime::Seconds());
		if (!Combat.Cheat.noDamage) Hull -= 0.3;      // 作弊「不損傷」：照樣彈開，不扣耐久。 src/data/aiProfiles.ts 普通難度的 crashDamage
		if (Hull <= 0.01)      // 墜毀：普通難度走 Sim.ts hurtPlayer → destroy，GameView.ts 擊毀 2.4、殘骸觸地 2，都 × 3（Sim.ts:1059 的 2.2 只有 ACE 難度和 AI 才有）；飛機不見
		{
			if (Boom) for (double K : {2.4, 2.0}) if (K < 2.2 || Fight != EAzrFight::Battle) Boom->Sim.Explosion(At, K * 3);      // 空戰裡 2.4 那一顆由 Combat 炸
			CrashNow(); return true;
		}
		if (Sound) Sound->Bump(); if (Boom) Boom->Sim.Explosion(At, .9 * 3);
		const double Spd = FMath::Max(Def.minControllableSpeed * 1.5, Air.speed * 0.8);
		Air.SetHeading(FMath::Fmod(FMath::RadiansToDegrees(FMath::Atan2(Air.vel.x, -Air.vel.z)) + 360, 360.0), 14); Air.UpdateAxes();
		Air.vel = azr::V3(Air.fwd.x * Spd, Air.fwd.y * Spd, Air.fwd.z * Spd); Air.speed = Spd;
		Air.pitchRate = Air.rollRate = Air.yawRate = 0; Air.stalled = false; BumpCd = 1.5;
	}
	Air.pos.y = Ground + 12;
	return false;
}

/** 飛機沒了：撞地，或空戰裡被打下來 */
void AAzrJetPawn::CrashNow()
{
	if (Sound) Sound->Crash(); AimCrash(); Hull = 0; DeadFor = Acc = DeadAcc = 0; /* 剩下的模擬時間丟掉，不然下一格會再墜毀一次，爆炸疊成兩份 */
}

/** 墜毀後鏡頭退到哪裡看。網頁版的鏡頭留在撞點後面約 20 m，整個人在直徑兩百多公尺的火球裡，火和煙貼著鏡頭畫不出來，只剩一片地。這裡退到 750 m 外（爆炸最大約 660 m 寬，剛好整團看得到）【提案】
 *  撞在雲裡時（山頂常常罩著雲）退那麼遠只剩一片灰：先挑 14 個地方（來的方向、左右 40、80、120 度，低的和高的各一），問顯示卡隔著雲各看得到多遠，幾格後 PickCrashEye 再決定 */
void AAzrJetPawn::AimCrash()
{
	const FVector At(-Air.pos.z, Air.pos.x, Air.pos.y); FVector Back(Air.fwd.z, -Air.fwd.x, 0); if (!Back.Normalize()) Back = FVector(-1, 0, 0);
	CrashAt = At + FVector(0, 0, 60); CrashTo.Reset(); CrashMove = -1;
	for (const double Up : {120.0, 420.0}) for (const double Turn : {0.0, 40.0, -40.0, 80.0, -80.0, 120.0, -120.0})
	{
		FVector E = At + Back.RotateAngleAxis(Turn, FVector::UpVector) * 750 + FVector(0, 0, Up);
		for (int32 N = 0; N < 12; N++)      // 中間被山擋住就升高
		{
			bool bClear = E.Z > GroundAt(E.X, E.Y) + 40; for (int32 K = 1; K < 15 && bClear; K++) { const FVector Q = FMath::Lerp(CrashAt, E, K / 15.0); bClear = Q.Z > GroundAt(Q.X, Q.Y) + 10; }
			if (bClear) break; E.Z += 60;
		}
		CrashTo.Add(E);
	}
	CrashEye = CrashTo[0]; if (Boom) Boom->bHush = true; if (const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->AskCloud(CrashAt, CrashTo);
}

/** 看得到整團的地方裡挑轉最少的；都被雲擋住就挑看得最遠的那一邊，退到剛好還看得到（最少 140 m）。.25 秒還沒答案（自己的雲沒開）就照沒有雲退 */
void AAzrJetPawn::PickCrashEye()
{
	TArray<float> See; const bool bAnswer = AAzrWeatherDirector::CloudAnswer(See) && See.Num() >= CrashTo.Num(); if (!bAnswer && DeadFor < .25) return;
	int32 Best = 0; double Far = 1e9;
	if (bAnswer)
	{
		for (int32 I = 0; I < CrashTo.Num(); I++) { const double Full = (CrashTo[I] - CrashAt).Size(); if (See[I] >= Full * .98) { Best = I; Far = 1e9; break; } if (I == 0 || See[I] > Far + 20) { Best = I; Far = See[I]; } }
	}
	const FVector D = CrashTo[Best] - CrashAt; const double Full = D.Size(), Stop = FMath::Clamp(Far * 1.3, 140.0, Full); CrashEye = CrashAt + D * (Stop / Full); CrashMove = DeadFor; if (Boom) Boom->bHush = Stop < Full;
	UE_LOG(LogTemp, Display, TEXT("墜毀鏡頭：第 %d 個方向，隔著雲看得到 %.0f m，退到 %.0f m（%.2f 秒才有答案）"), Best, FMath::Min(Far, Full), Stop, DeadFor);
}

void AAzrJetPawn::CrashView(azrw::plane::V3& P, azrw::plane::V3& F, azrw::plane::V3& U)
{
	if (CrashMove < 0) PickCrashEye();
	const double K = CrashMove < 0 ? 0 : 1 - FMath::Pow(1 - FMath::Clamp((DeadFor - CrashMove) / .8, 0.0, 1.0), 3); const FVector At = CrashAt + FVector(0, 0, 50), Eye = FMath::Lerp(FVector(P.x, P.y, P.z), CrashEye, K);
	const FQuat From = FRotationMatrix::MakeFromXZ(FVector(F.x, F.y, F.z), FVector(U.x, U.y, U.z)).ToQuat(), To = FRotationMatrix::MakeFromXZ(At - CrashEye, FVector::UpVector).ToQuat(), Q = FQuat::Slerp(From, To, K); const FVector Fw = Q.GetForwardVector(), Uw = Q.GetUpVector();
	P = {Eye.X, Eye.Y, Eye.Z}; F = {Fw.X, Fw.Y, Fw.Z}; U = {Uw.X, Uw.Y, Uw.Z};
}

void AAzrJetPawn::Respawn(bool bRandom)
{
	// 剛開遊戲那一次不選：時刻還是預設值，會白載一份馬上又換掉的天空；等 AAzrWeatherGameMode::StartPlay 照設定檔選
	bool bNewSky = false;
	if (AAzrWeatherDirector* Sky = GetWorld()->HasBegunPlay() ? AAzrWeatherDirector::Find(GetWorld()) : nullptr) { const int32 SkyWas = Sky->CurrentSky(); AAzrWeatherGameMode::PickSky(*Sky, Sky->Target()[azrw::P::TimeHour], TakeoffDone.sky); bNewSky = Sky->CurrentSky() != SkyWas; }      // 玩家改過時間：飛行途中不換雲，重飛才照新的時刻選；起飛設定檔指定了天氣就照檔案
	bRandom &= Fight == EAzrFight::Free;      // 打靶場、空戰一律回自己的起點
	if (bRandom) bFileStart = false; else if (bFileStart && Fight == EAzrFight::Free) LiftStart();
	// 晴天那份雲（第 1 份天空）：從 16 個算過的點挑一個。前方 12 公里低雲 10% 以下、腳下和頭頂沒有雲、前方 6 公里沒有 200 m 以上的地、離島中心 8～25 公里（12-28 用雲資料和島的高度圖算的）【提案】
	static const double kClear[16][3] = {{19000, -10000, 150}, {21000, 1000, 195}, {5000, 9000, 285}, {-9000, 3000, 315}, {-11000, -12000, 345}, {-7000, -17000, 15}, {-2000, -25000, 75}, {13000, -10000, 120}, {19000, -4000, 45}, {15000, 5000, 315}, {10000, 9000, 195}, {-10000, 8000, 255}, {-11000, -3000, 225}, {-3000, -20000, 150}, {3000, -28000, 285}, {20000, -15000, 75}};      // 北、東、方位
	bool bFound = false;
	if (const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); bRandom && Dir && Dir->CurrentSky() == 1)
	{
		const FVector2D Wind = Dir->GetCloudWindOffsetM(); const int32 First = FMath::RandHelper(16);      // 雲隨風走了多遠，點就跟著移；移了以後前面有山就換下一個
		for (int32 Try = 0; Try < 16 && !bFound; Try++)
		{
			const double* K = kClear[(First + Try) % 16], C = FMath::Cos(FMath::DegreesToRadians(K[2])), S = FMath::Sin(FMath::DegreesToRadians(K[2])); const FVector4d P(K[0] + Wind.X, K[1] + Wind.Y, 700.0, K[2]); double Top = 0;
			for (double D = 0; D <= 6000; D += 500) Top = FMath::Max(Top, double(GroundAt(P.X + C * D, P.Y + S * D)));
			if (Top < 200) { Start = P; bFound = true; }
		}
	}
	if (bRandom && !bFound)      // 島四周 25 km 內隨機一點、隨機方向。起飛要在雲底下（雲底最低約 800 m）、離山遠、前方沒有山：以前 600～3,500 m 隨機，常常一開始就在雲裡一片灰（12-28 ROG 試玩）【提案】
	{
		for (int32 Try = 0; Try < 40; Try++)
		{
			const double Az = FMath::FRandRange(0.0, 2 * UE_DOUBLE_PI), R = 25000 * FMath::Sqrt(FMath::FRand()), Head = FMath::FRandRange(0.0, 360.0), C = FMath::Cos(FMath::DegreesToRadians(Head)), S = FMath::Sin(FMath::DegreesToRadians(Head));
			Start = FVector4d(3750 + R * FMath::Cos(Az), -7500 + R * FMath::Sin(Az), FMath::FRandRange(600.0, 780.0), Head); double Top = 0;
			for (double D = 0; D <= 6000; D += 500) Top = FMath::Max(Top, double(GroundAt(Start.X + C * D, Start.Y + S * D)));
			if (Top < 200) break;
			Start.Z = FMath::Max(Start.Z, GroundAt(Start.X, Start.Y) + 500);      // 40 次都沒找到才會用到：至少不要在山裡
		}
	}
	SettleSky(true);
	Air = azr::AircraftState(); Air.pos = azr::V3(Start.Y, Start.Z, -Start.X); Air.SetHeading(Start.W); Air.UpdateAxes();
	if (Fight != EAzrFight::Range) Combat.Cheat.freezePlayer = false;      /* 出擊時自動解除定住（main.ts:1079）；進出打靶場不算出擊 */
	Air.speed = BaseDef.cruiseSpeed; Air.vel = azr::V3(Air.fwd.x * Air.speed, Air.fwd.y * Air.speed, Air.fwd.z * Air.speed);
	Combat.Reset(Fight); Combat.SetAuto(bAutoFly); if (Fight != EAzrFight::Free) { const auto S = Combat.Spawn(); static const double AltArg = [] { double V = 0; FParse::Value(FCommandLine::Get(), TEXT("AzrTestAltM="), V); return V; }(); const double TestAlt = CVarTestAltM.GetValueOnGameThread() > 0 ? CVarTestAltM.GetValueOnGameThread() : AltArg; Air.pos = azr::V3(S.pos.x, TestAlt > 0 ? TestAlt : S.pos.y, S.pos.z); Air.SetHeading(S.headingDeg, S.pitchDeg); Air.UpdateAxes(); Air.vel = azr::V3(Air.fwd.x * Air.speed, Air.fwd.y * Air.speed, Air.fwd.z * Air.speed); }
	Path.Clear(); Path.Push(azrjet::ToPlane(Air)); Path.Push(azrjet::ToPlane(Air)); Chase.Reset(); Hud.Reset(); Acc = SimStep; /* 先多備一步，畫的就是現在這一刻；從 0 開始會永遠晚 1/60 秒，網頁版沒有這一步 */ Hull = 1; BumpCd = 0; DeadFor = -1; Revive = bReady ? 1.4 : 0; if (Boom) Boom->bHush = false;      // 換位置那一下引擎要重載四周、會頓，張數也會掉：先全黑 .9 秒，再 .5 秒亮回來【提案】
	if (Boom) Boom->Sim.Clear(); if (Sound && Intro >= 3) Sound->Intro = 1; ScoutBegin();
	// 飛的時候重飛，剛好換到另一份天空（例如中午調到 17:45 再重飛）：新天空的著色器還沒編，以前蓋著黑幕邊飛邊編，停 60～230 毫秒（遊戲電腦 01-01）。改成走讀取畫面，全部好了才飛
	if (bNewSky && bReady && !bTitle && Menu.IsValid()) { bFlyNext = bPaused = true; StartLoad(); ShowMenu(EAzrPage::Loading); }      // 讀取中算暫停，同起飛那條路：不然按暫停、手把斷線會把讀取頁換成暫停頁
}

/** 空戰的出擊點是網頁版固定的一點（高 2,500 m），那裡的雲跟網頁版不同，傍晚那份天空剛好在雲裡，前幾秒整片灰。開打前先問顯示卡：從那裡往前 5 km 看不看得到；
 *  看不到就依序換高度，還是不行再往旁邊挪，方向和敵機進場的地方不變。都有雲就挑看得最遠的【提案】。雲不動 */
void AAzrJetPawn::ScoutBegin()
{
	ScoutAt.Reset(); ScoutNow = ScoutPick = 0; ScoutWait = -1; ScoutBest = -1; double Alt = 0; if (Fight != EAzrFight::Battle || FParse::Value(FCommandLine::Get(), TEXT("AzrTestAltM="), Alt)) return;
	static const double Try[][2] = {{0, 0}, {-400, 0}, {400, 0}, {-800, 0}, {800, 0}, {-1200, 0}, {1200, 0}, {-1700, 0}, {0, 1500}, {0, -1500}, {0, 3000}, {0, -3000}, {-800, 3000}, {-800, -3000}};      // 高度差、往右挪（m）
	const FVector At(-Air.pos.z, Air.pos.x, Air.pos.y), Fw = FVector(-Air.fwd.z, Air.fwd.x, 0).GetSafeNormal(), Rt(-Fw.Y, Fw.X, 0);
	for (const auto& T : Try) if (const FVector P = At + Rt * T[1] + FVector(0, 0, T[0]); &T == &Try[0] || P.Z > GroundAt(P.X, P.Y) + 500) ScoutAt.Add(P);
}

/** 還在找＝true（飛機先停著，畫面是讀取頁或黑幕）。一個地方問一次，三、四格有答案 */
bool AAzrJetPawn::Scouting()
{
	if (ScoutAt.IsEmpty()) return false; const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); if (!Dir) return true;
	constexpr double Far = 5000; const FVector Fw = FVector(-Air.fwd.z, Air.fwd.x, 0).GetSafeNormal();
	if (ScoutWait < 0)
	{
		TArray<FVector> To; for (const double Up : {0.0, 4.0, -5.0}) for (const double Turn : {0.0, 12.0, -12.0, 25.0, -25.0}) To.Add(ScoutAt[ScoutNow] + (Fw + FVector(0, 0, FMath::Tan(FMath::DegreesToRadians(Up)))).GetSafeNormal().RotateAngleAxis(Turn, FVector::UpVector) * Far);
		Dir->AskCloud(ScoutAt[ScoutNow], To); ScoutWait = 0; return true;
	}
	TArray<float> See; const bool bAnswer = AAzrWeatherDirector::CloudAnswer(See) && See.Num() >= 15;
	if (!bAnswer) { if (bReady && ++ScoutWait > 30) { UE_LOG(LogTemp, Display, TEXT("空戰出擊點：問不到雲在哪裡，照網頁版的位置")); ScoutAt.Reset(); return false; } return true; }      // 讀取中雲可能還沒開始畫，等它
	double Sum = 0, Mid = Far; for (int32 I = 0; I < 15; I++) { Sum += See[I] / (15 * Far); if (I % 5 < 3) Mid = FMath::Min(Mid, double(See[I])); }
	const double Score = .5 * Sum + .5 * Mid / Far; if (Score > ScoutBest + .02) { ScoutBest = Score; ScoutPick = ScoutNow; }
	ScoutWait = -1; if (Score < .97 && ++ScoutNow < ScoutAt.Num()) return true;
	const FVector P = ScoutAt[ScoutPick], D = P - ScoutAt[0]; UE_LOG(LogTemp, Display, TEXT("空戰出擊點：第 %d 個，高度挪 %.0f m、旁邊挪 %.0f m，前方 5 公里看得到 %.0f%%（問了 %d 個）"), ScoutPick, D.Z, D.Size2D(), ScoutBest * 100, FMath::Min(ScoutNow + 1, ScoutAt.Num())); ScoutAt.Reset();
	if (ScoutPick > 0) { Air.pos = azr::V3(P.Y, P.Z, -P.X); Path.Clear(); Path.Push(azrjet::ToPlane(Air)); Path.Push(azrjet::ToPlane(Air)); Chase.Reset(); Hud.Reset(); SettleSky(true); }
	return false;
}

/** 海面反射、天光用的天空是引擎分很多格慢慢拍的，拍完一輪才整份換過去：平常一輪 16 格（六面分三格拍，兩種各一次，再加 10 步），搬走的那一格剛拍到一半就要等快兩輪。
 *  張數低的時候黑幕先亮了才換，整片海一格內變色（12-30 雲端 1,401 ft 日落，差 7 階）。換位置後這幾格改成六面一次拍完，一輪 12 格，兩輪加一格 25 格；黑幕等它換完才亮。
 *  每秒 29 張以上黑幕照舊 0.9 秒，更低才會多等【提案】 */
void AAzrJetPawn::SettleSky(bool bJump, double Real)
{
	static int32 Old = -1; if (!bJump && SkySettle <= 0) return;
	IConsoleVariable* Faces = IConsoleManager::Get().FindConsoleVariable(TEXT("r.SkyLight.RealTimeReflectionCapture.TimeSlice.SkyCloudCubeFacePerFrame"));
	if (!bJump && Revive > 0) Revive = FMath::Max(Revive, .5 + Real);      // 還沒換完：黑幕不准開始亮
	if (bJump) { SkySettle = 26; if (Faces && Old < 0) { Old = Faces->GetInt(); Faces->SetWithCurrentPriority(6); } return; }
	if (--SkySettle == 0 && Faces && Old >= 0) { Faces->SetWithCurrentPriority(Old); Old = -1; }
}

void AAzrJetPawn::ToggleRange()
{
	if (Fight != EAzrFight::Range) { Away = FAway{Air, Hull, Start, Fight}; Fight = EAzrFight::Range; Respawn(false); return; }
	const FAway Back = Away.Get(FAway{Air, 1, Start, EAzrFight::Free}); const bool bBack = Away.IsSet(); Away.Reset(); Fight = Back.Fight; if (!bBack || Back.Hull <= .01) { Respawn(false); return; }
	const EAzrFight To = Fight; Fight = EAzrFight::Range; Respawn(false); Fight = To; Air = Back.Air; Hull = Back.Hull; Path.Clear(); Path.Push(azrjet::ToPlane(Air)); Path.Push(azrjet::ToPlane(Air)); Combat.Leave();
}

/** 空戰：從網頁版的出擊點開始，再選一次就回到自由飛 */
void AAzrJetPawn::ToggleBattle() { Fight = Fight == EAzrFight::Battle ? EAzrFight::Free : EAzrFight::Battle; Away.Reset(); Respawn(false); }

static const TCHAR* StickSec = TEXT("AzrSticks");
static FString BindKey(int A) { static const TCHAR* K[azr::SA_Count] = {TEXT("Roll"), TEXT("Pitch"), TEXT("Yaw"), TEXT("Throttle"), TEXT("View"), TEXT("Respawn"), TEXT("Gun"), TEXT("Fire"), TEXT("Target"), TEXT("Weapon"), TEXT("Flare")}; return K[A]; }
void AAzrJetPawn::LoadBinds() { for (int A = 0; A < azr::SA_Count; A++) { FString V; if (GConfig->GetString(StickSec, *BindKey(A), V, GGameUserSettingsIni)) Mapper.binds[A] = azr::BindFromText(TCHAR_TO_UTF8(*V)); } }
void AAzrJetPawn::SaveBinds() const { for (int A = 0; A < azr::SA_Count; A++) GConfig->SetString(StickSec, *BindKey(A), UTF8_TO_TCHAR(azr::BindToText(Mapper.binds[A]).c_str()), GGameUserSettingsIni); GConfig->Flush(false, GGameUserSettingsIni); }

void AAzrJetPawn::ReadSticks(float Dt, bool bActive)
{
	const double Now = FPlatformTime::Seconds(); Sticks = Devices ? Devices->Read() : std::vector<azr::StickState>(); HelpLines = BaseHelp;
	// -AzrPadFile=檔案：檔案裡是 DualSense USB 報告第 1～9 個位元組（十六進位，空白分開），每格讀一次。外面的程式改檔案就等於按手把，測選單用；檔案不在＝沒接手把
	if (static const FString Pad = [] { FString V; FParse::Value(FCommandLine::Get(), TEXT("AzrPadFile="), V); return V; }(); !Pad.IsEmpty())
	{
		FString T; TArray<FString> H; if (FPaths::FileExists(Pad) && FFileHelper::LoadFileToString(T, *Pad) && T.ParseIntoArrayWS(H) >= 9) { uint8 B[64] = {0x01}; for (int32 I = 0; I < 9; I++) B[I + 1] = uint8(FParse::HexNumber(*H[I])); azr::StickState S; bool bSimple = false; S.id = "TEST"; S.name = "模擬的 DualSense"; azr::ParseDualSense(B, 64, false, S, bSimple); Sticks = {S}; }
	}
	if (TestAt >= 0 && bReady)      // -AzrStickTest：餵一份 DualSense 的 USB 原始報告（R2 到底，第 4 秒右滾、第 7 秒拉桿、第 10 秒方向舵），沒接手把也能驗證從解讀到飛機動的整條路；真的打開裝置那一步驗不到
	{
		TestAt += Dt; uint8 B[64] = {0x01, 128, 128, 128, 128, 0, 255, 0, 0x08}; if (Combat.Auto() && !FParse::Param(FCommandLine::Get(), TEXT("AzrTestHand"))) B[6] = 0;      // 代飛：手放開（-AzrTestHand：同一套動作蓋在代飛上）
		else if (GunMode) { B[6] = 0; GunTestTick(Dt, B); } else if (static const bool bStraight = FParse::Param(FCommandLine::Get(), TEXT("AzrTestStraight")); !bStraight) { static const double PullSec = [] { double Sec = 0; FParse::Value(FCommandLine::Get(), TEXT("AzrTestPull="), Sec); return Sec; }();      // -AzrTestPull=秒：第 2 秒起一直拉桿，量翻一圈幾秒用
			if (PullSec > 0) { if (TestAt > 2 && TestAt < 2 + PullSec) { B[2] = 255; if (FParse::Param(FCommandLine::Get(), TEXT("AzrTestHighG"))) B[5] = 255; } } else { if (TestAt > 4 && TestAt < 6) B[1] = 255; if (TestAt > 7 && TestAt < 9) { B[2] = 255; if (static const bool bHg = FParse::Param(FCommandLine::Get(), TEXT("AzrTestHighG")); bHg) B[5] = 255; } if (TestAt > 10 && TestAt < 13) B[9] = 2; } }
		azr::StickState T; bool bSimple = false; T.id = "TEST"; T.name = "模擬的 DualSense"; azr::ParseDualSense(B, 64, false, T, bSimple); if (GunMode != 2) Sticks = {T};
		static double ShotFps = [] { double V = 2; FParse::Value(FCommandLine::Get(), TEXT("AzrTestShotFps="), V); return V; }(); static FString Dir = [] { FString V; FParse::Value(FCommandLine::Get(), TEXT("AzrTestShots="), V); return V; }();
		// -AzrTestCmd=檔案：雲端載入一次要十幾分鐘，所以開著不關。一輪拍到 -AzrTestSecs= 秒就停著等這個檔出現；裡面每行一個主控台指令，「run 時刻 每秒幾張 秒數 資料夾 [eye]」＝從頭再拍一輪，「quit」＝關掉
		static const FString Cmd = [] { FString V; FParse::Value(FCommandLine::Get(), TEXT("AzrTestCmd="), V); return V; }(); static double Secs = [] { double V = 10; FParse::Value(FCommandLine::Get(), TEXT("AzrTestSecs="), V); return V; }();
		static double SkipSec = 0; static FString SkipTo; static bool bStay = false;
		static TArray<FString> Queue; static double Step = 0.0;      // Queue：排著還沒做的指令，一輪拍完才做下一行。Step：一格幾秒，要在遊戲這一拍以外設，在裡面設會被引擎還原（5.9）
		if (!Cmd.IsEmpty() && (TestAt >= Secs || FPaths::FileExists(Cmd)))
		{
			TArray<FString> Lines; if (FPaths::FileExists(Cmd)) Queue.Reset(); while (Queue.Num() == 0) { if (FFileHelper::LoadFileToStringArray(Lines, *Cmd)) { IFileManager::Get().Delete(*Cmd); Queue = Lines; } else FPlatformProcess::Sleep(1.f); }
			while (Queue.Num() > 0)
			{
				const FString L = Queue[0]; Queue.RemoveAt(0);
				TArray<FString> W; L.ParseIntoArrayWS(W); if (W.Num() == 0) continue; UE_LOG(LogTemp, Display, TEXT("測試指令：%s"), *L);
				if (W[0] == TEXT("plane") && W.Num() > 1) { Settings.aircraft = W[1]; TakePlane(); continue; }      // plane F-22：換一架，下一次 run 就開它
				if (W[0] == TEXT("quit")) FPlatformMisc::RequestExit(false);
				else if (W[0] == TEXT("skip") && W.Num() >= 2) { SkipSec = FCString::Atod(*W[1]); SkipTo = W.Num() > 2 ? W[2] : FString(); }      // skip 秒 [beam／aim／fire／sink／msl 自己射第一枚飛彈／gun 自己開第一砲／cine:演出名稱／line:台詞裡的英文字]：下一次 run 先不畫，走這麼久（或走到 ANZU 開始充能、墜落為止）
				else if (W[0] == TEXT("stay")) bStay = true;      // 下一次 run 接著上一段拍，不重新開始：同一刻換開關比對用
				else if (W[0] == TEXT("run") && W.Num() >= 5)
				{
					ShotFps = FCString::Atod(*W[2]); Secs = FCString::Atod(*W[3]); Dir = W[4]; bTestEye = W.Num() > 5; TestEyeAt.Reset(); static const FDelegateHandle Begin = FCoreDelegates::OnBeginFrame.AddLambda([] { if (Step > 0.0) { FApp::SetFixedDeltaTime(Step); Step = 0.0; } }); Step = 1 / ShotFps; IFileManager::Get().MakeDirectory(*Dir, true);
					if (AAzrWeatherDirector* Sky = AAzrWeatherDirector::Find(GetWorld())) Sky->SetParam(azrw::P::TimeHour, FCString::Atod(*W[1])); TestAt = 0; if (!bStay) Respawn(false); bStay = false; if (SkipSec > 0) { double Went = 0; while (Went < SkipSec && !Combat.AnzuAt(SkipTo) && !Combat.CineAt(SkipTo) && !Combat.LineEnding(SkipTo)) { if (!SimOnce()) break; Went += SimStep; azr::CameraOut Skipped; Combat.CineCamera(1, 16 / 9., Skipped); /* 演出的鏡頭要從頭跟著走 */ } Revive = 0; ScoutAt.Reset(); UE_LOG(LogTemp, Display, TEXT("測試：先走 %.1f 秒（%s）"), Went, *SkipTo); SkipSec = 0; } break;
				}
				else GEngine->Exec(GetWorld(), *L);
			}
		}
		// 加 -AzrTestShots=資料夾：每半秒（-AzrTestShotFps=每秒幾張）存一張含抬頭顯示的畫面，沒有人在電腦前也看得到
		static bool bSkyChecked = false; if (TestAt - Dt <= 0) bSkyChecked = false;
		if (!Dir.IsEmpty() && !bSkyChecked && FApp::CanEverRender() && int32(TestAt * ShotFps) != int32((TestAt - Dt) * ShotFps))      // 存第一張以前：雲、陽光拿錯就不錄
		{
			bSkyChecked = true; const AAzrWeatherDirector* const W = AAzrWeatherDirector::Find(GetWorld());
			if (W && !W->RecordingSkyOk()) { Dir.Empty(); if (Cmd.IsEmpty()) FPlatformMisc::RequestExit(false); else TestAt = Secs; }      // 有指令檔的不關：停著等下一個指令，不用重新載入
		}
		if (!Dir.IsEmpty() && int32(TestAt * ShotFps) != int32((TestAt - Dt) * ShotFps)) FScreenshotRequest::RequestScreenshot(FPaths::Combine(Dir, FString::Printf(TEXT("jet_%05.2f.png"), TestAt)), true, false);
		// -AzrTestSkim=N：雲端一格要畫幾秒到幾分鐘，整關看一遍只畫存圖前的 N 格，其他只算不畫
		static const int32 Skim = [] { int32 V = 0; FParse::Value(FCommandLine::Get(), TEXT("AzrTestSkim="), V); return V; }(); if (UGameViewportClient* V = GetWorld()->GetGameViewport(); V && Skim > 0 && !Dir.IsEmpty() && Dt > 0) { const bool bSkip = int32((TestAt + Skim * Dt) * ShotFps) == int32(TestAt * ShotFps) && int32(TestAt * ShotFps) == int32((TestAt - Dt) * ShotFps); V->bDisableWorldRendering = bSkip; if (static IConsoleVariable* const Env = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.F14Env")); Env) { static const int32 EnvWas = Env->GetInt(); Env->Set(bSkip ? 0 : EnvWas, ECVF_SetByConsole); } }
		if (int32(TestAt) != int32(TestAt - Dt)) UE_LOG(LogTemp, Display, TEXT("搖桿測試 %.0f 秒：位置 %s、鏡頭 %s、速度 %.0f m/s、傾斜 %.0f 度、俯仰 %.0f 度"), TestAt, *FVector(-Air.pos.z, Air.pos.x, Air.pos.y).ToCompactString(), *(GetActorLocation() / 100).ToCompactString(), Air.speed, FMath::RadiansToDegrees(Air.Bank()), FMath::RadiansToDegrees(Air.PitchAngle()));
		if (!GunMode && Combat.InBattle() && int32(TestAt) != int32(TestAt - Dt)) UE_LOG(LogTemp, Display, TEXT("空戰測試 %.0f 秒：%s。飛機 北 %.0f 東 %.0f 高 %.0f"), TestAt, *Combat.Report(), -Air.pos.z, Air.pos.x, Air.pos.y);
		if (Combat.InBattle() && int32(TestAt) != int32(TestAt - Dt)) UE_LOG(LogTemp, Display, TEXT("地面單位 %.0f 秒：%s"), TestAt, *Combat.Forts());
	}
	// 導演要一眼看得出有沒有讀到：裝置名稱、每根軸的數值、按著的鍵
	if (Sticks.empty()) { const FString Bad = Devices ? Devices->Problem() : FString(); HelpLines.Add(Bad.IsEmpty() ? TEXT("搖桿：沒有讀到任何手把或搖桿（插上 USB 或連上藍牙後約 3 秒會出現）") : FString::Printf(TEXT("搖桿：%s"), *Bad)); }
	// 左上角的資料（時刻、天氣、太陽、搖桿讀數）：只有按 F2 才出現，再按收起
	bShowHelp = bHelpPinned && !(Menu.IsValid() && Menu->Page() != EAzrPage::None);
	for (const azr::StickState& S : Sticks) HelpLines.Add(TEXT("搖桿：") + FString(UTF8_TO_TCHAR(azr::Describe(S).c_str())));
	if (Wizard.Active())
	{
		if (Wizard.Update(Sticks, Dt)) { Mapper.binds = Wizard.result; SaveBinds(); StatusText = TEXT("搖桿設定好了，已經存起來"); StatusUntil = Now + 5; }
		else { StatusText = FString::Printf(TEXT("設定搖桿 %d／%d：%s　（空白鍵＝沒有這個，跳過　B＝取消）"), Wizard.Step() + 1, int32(azr::SA_Count), UTF8_TO_TCHAR(azr::StickWizard::Ask(Wizard.Step()))); StatusUntil = Now + 2; }
	}
	// 手把拔掉 1.5 秒自動暫停（同網頁版）
	if (!Sticks.empty()) { bHadPad = true; PadLost = 0; }
	else if (bHadPad) { if (PadLost == 0) PadLost = Now; else if (Now - PadLost > 1.5) { bHadPad = false; if (!bPaused) SetPaused(true); } }
	azr::StickOut O; if (bActive && !Wizard.Active()) O = Mapper.Map(Sticks);
	Raw.hasPad = true; Raw.padPitch = O.pitch; Raw.padRoll = O.roll; Raw.padYaw = O.yaw; Raw.padThrottle = O.throttle; Raw.padBrake = O.brake; Raw.padL1 = O.l1; Raw.padR1 = O.r1;
	LookX = Input.Stick(O.lookX); LookY = Input.Stick(O.lookY);
	if (O.pause && !Was.pause) TogglePause();
	if (Fight == EAzrFight::Battle) O.radar |= O.respawn; else if (O.respawn && !Was.respawn && !bPaused) Respawn(true);      // 空戰裡照網頁版：Create 是雷達、方向鍵是僚機命令；平常是換地方重飛、調時間【提案】
	if (!bPaused && Fight != EAzrFight::Battle && O.povX != 0) TurnClock(O.povX * .5 * Dt);
	Was = PadNow = O;
}

void AAzrJetPawn::GunTestTick(double Dt, uint8* B)
{
	static const bool bToggle = FParse::Param(FCommandLine::Get(), TEXT("AzrRangeToggle"));      // 測試用：第 3 秒進打靶場、第 9 秒離開
	for (const double At : {3.0, 9.0}) if (bToggle && TestAt >= At && TestAt - Dt < At) { UE_LOG(LogTemp, Display, TEXT("武器測試：進出打靶場之前。%s。飛機 北 %.0f 東 %.0f 高 %.0f"), *Combat.Report(), -Air.pos.z, Air.pos.x, Air.pos.y); ToggleRange(); UE_LOG(LogTemp, Display, TEXT("武器測試：之後（%s）。%s。飛機 北 %.0f 東 %.0f 高 %.0f"), Fight == EAzrFight::Range ? TEXT("在打靶場") : TEXT("自由飛"), *Combat.Report(), -Air.pos.z, Air.pos.x, Air.pos.y); }
	const bool bNew = Gunner.Step(Air, Combat.TrackPoint(), Combat.Locked(), Combat.OnBigTarget(), Dt); const azrjet::GunKey K = Gunner.now; static const TCHAR* const Name[] = {TEXT("放開"), TEXT("發射"), TEXT("換目標"), TEXT("機砲"), TEXT("熱焰彈"), TEXT("換兵裝"), TEXT("換視角")};
	if (bNew || int32(TestAt) != int32(TestAt - Dt)) UE_LOG(LogTemp, Display, TEXT("武器測試（%s）%.2f 秒：%s。%s。飛機 北 %.0f 東 %.0f 高 %.0f"), GunMode == 2 ? TEXT("鍵盤") : TEXT("手把"), TestAt, Name[int32(K)], *Combat.Report(), -Air.pos.z, Air.pos.x, Air.pos.y);
	B[1] = uint8(FMath::Clamp(127.5 + Gunner.fly.roll * 127.5, 0.0, 255.0)); B[2] = uint8(FMath::Clamp(127.5 + Gunner.fly.pitch * 127.5, 0.0, 255.0));
	if (GunMode == 1)      // DualSense 的位元：□ 0x10、× 0x20、○ 0x40、△ 0x80；第 9 位元組 L3 0x40、R3 0x80
	{
		if (K == azrjet::GunKey::Weapon) B[8] |= 0x10; if (K == azrjet::GunKey::Gun) B[8] |= 0x20; if (K == azrjet::GunKey::Fire) B[8] |= 0x40; if (K == azrjet::GunKey::Target) B[8] |= 0x80; if (K == azrjet::GunKey::Flare) B[9] |= 0xC0; if (K == azrjet::GunKey::View) B[9] |= 0x80; return;
	}
	APlayerController* PC = Cast<APlayerController>(GetController()); if (!PC) return; const FKey Keys[] = {EKeys::Invalid, EKeys::F, EKeys::T, EKeys::SpaceBar, EKeys::G, EKeys::R, EKeys::V}; const FKey Want = Keys[int32(K)];
	const auto Send = [PC](const FKey& Id, bool bDown) { if (Id.IsValid()) PC->InputKey(FInputKeyEventArgs(nullptr, FInputDeviceId::CreateFromInternalId(0), Id, bDown ? IE_Pressed : IE_Released, bDown ? 1.f : 0.f, false, FPlatformTime::Cycles64())); };
	if (Want != GunHeld) { Send(GunHeld, false); Send(Want, true); GunHeld = Want; }
	const auto Fly = [&](const FKey& Id, bool bDown) { if (PC->IsInputKeyDown(Id) != bDown) Send(Id, bDown); }; Fly(EKeys::D, Gunner.fly.roll > .3); Fly(EKeys::A, Gunner.fly.roll < -.3); Fly(EKeys::S, Gunner.fly.pitch > .3); Fly(EKeys::W, Gunner.fly.pitch < -.3);
}

void AAzrJetPawn::SetPaused(bool b)
{
	if (!Menu.IsValid() || bTitle || b == bPaused) return;      // 標題、出擊準備、戰果報告本來就停著，沒有飛行可以暫停或繼續
	bPaused = b; StatusText = TEXT(""); StatusUntil = 0; if (Sound) Sound->PauseMusic(b); Combat.Pause(b); ShowMenu(b ? EAzrPage::Pause : EAzrPage::None);
}
/** 第二關飛出戰場（main.ts resupplyOpen）：和暫停一樣全部停住，開補給頁；自動飛行 1.8 秒後自己回去 */
void AAzrJetPawn::OpenSupply(const FAzrCombat::FResupply& R)
{
	SetPaused(true); FAzrSupply& S = Menu->Supplies; S.Allowed = R.Allowed; S.Slots = R.Slots; S.Sp[0] = R.Sp1; S.Sp[1] = R.Sp2; SupplyLeft = R.bAuto ? 1.8 : -1; ShowMenu(EAzrPage::Supply); UE_LOG(LogTemp, Display, TEXT("補給頁：打開，%s、%s"), *R.Sp1, *R.Sp2);
}
/** Options、P、Esc：飛行中＝暫停；在暫停畫面＝繼續；在標題、設定裡不作用（那裡用 ○ 返回）。戰果報告按了＝開暫停選單，再按一次回到戰果報告 */
void AAzrJetPawn::TogglePause() { if (Menu->bEnded) { if (Menu->Page() == EAzrPage::Debrief) ShowMenu(EAzrPage::Pause); else if (Menu->Page() == EAzrPage::Pause) ShowMenu(EAzrPage::Debrief); } else if (!bPaused) SetPaused(true); else if (Menu->Page() == EAzrPage::Pause) SetPaused(false); }

/** 讀取畫面只有關名：和出擊準備頁同一個名字，自由飛行和暫停頁一樣寫 FREE FLIGHT。剛開遊戲還沒有關，放遊戲名稱 */
void AAzrJetPawn::ShowMenu(EAzrPage Page)
{
	GcPace(Page != EAzrPage::None);
	if (Page == EAzrPage::Loading)
	{
		const auto& All = azr::sim::MISSIONS(); const auto M = All.find(FAzrSortie::Key(Combat.Plan.Mission));
		Menu->Info.bBoot = !bBooted; Menu->Info.Stage = Fight == EAzrFight::Battle && M != All.end() ? FString(UTF8_TO_TCHAR(M->second.label.c_str())) : FString(TEXT("FREE FLIGHT"));
	}
	Menu->Show(Page); FreeMouse(Page != EAzrPage::None);
}

void AAzrJetPawn::FreeMouse(bool bOn)
{
	APlayerController* PC = Cast<APlayerController>(GetController()); if (!PC || (!bOn && IsPanelOpen())) return; PC->bShowMouseCursor = bOn;
	if (bOn) { FInputModeGameAndUI Mode; Mode.SetHideCursorDuringCapture(false); Mode.SetLockMouseToViewportBehavior(EMouseLockMode::DoNotLock); PC->SetInputMode(Mode); } else { PC->SetInputMode(FInputModeGameOnly()); FSlateApplication::Get().SetAllUserFocusToGameViewport(); }
}

void AAzrJetPawn::Launch(bool bLoaded)
{
	if (SwapGap > 0) return;      // 正在等舊地圖還掉，等一下自己會接著載
	// 要換地圖，而且現在正在世界的 Tick 裡（手把、自動測試按的）：等這一格跑完再做。同一格收掉第三關又馬上回收記憶體，引擎照排好的名單去叫已經不在的東西，當掉（遊戲電腦 01-01，Pure virtual）
	if (const AAzrIslandActor* const Isle = AAzrIslandActor::Find(GetWorld()); !bLoaded && GetWorld()->bInTick && Isle && Isle->CurrentMap() != MissionMap())
	{
		if (!bLaunchLater) { bLaunchLater = true; FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateWeakLambda(this, [this](float) { bLaunchLater = false; Launch(); return false; })); }
		return;
	}
	// 收舊地圖和載新地圖隔開幾格（azr.SwapGap），這段時間飛機、戰鬥都停住（Tick 開頭就回去），只有讀取畫面
	if (const int32 Gap = CVarSwapGap.GetValueOnGameThread(); !bLoaded && !bSwapped && Gap > 0 && DropMap())
	{
		SwapGap = FMath::Max(Gap, 30); PackPools(true); bReady = false; ShowMenu(EAzrPage::Loading);
		FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateWeakLambda(this, [this, Again = SwapGap - 6](float)      // 世界的 Tick 外面：在裡面回收會當掉
		{
			if (--SwapGap == Again) { CollectGarbage(GARBAGE_COLLECTION_KEEPFLAGS); WaitGpuFree(); }      // 海面的材質隔幾格才放手，再收一次；後面還有 24 格以上，夠引擎把空塊還掉
			if (SwapGap > 0) return true;
			UE_LOG(LogTemp, Display, TEXT("上一關收完，開始載新地圖")); bSwapped = true; Launch(); return false;
		}));
		return;
	}
	TakePlane(); MenuSong = -1; const bool bIsle = !bLoaded && (bSwapped || DropMap()), bSky = !bLoaded && (Fight == EAzrFight::Battle ? MissionSky() : ReloadTakeoff());
	if (const float Pct = CVarSwapPct.GetValueOnGameThread(); bIsle && Pct > 0)
	{
		SwapHold = 60; for (const TCHAR* N : {TEXT("r.ScreenPercentage"), TEXT("r.TSR.History.ScreenPercentage")}) if (IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(N)) C->Set(N[2] == TEXT('S') ? Pct : FMath::Max(100.f, 2 * Pct), ECVF_SetByCode);
	}
	bSwapped = false; if (bIsle) OpenMap();      // 先收舊地圖，再換天空，最後才載新地圖：顯示卡記憶體的最高點最低
	if (bIsle || bSky) { bLaunchNext = bTitle = bPaused = true; Respawn(false); StartLoad(); ShowMenu(EAzrPage::Loading); return; }      // 讀完由 Waiting 接著起飛
	bTitle = bPaused = false; FlySeconds = 0; Intro = -1; Respawn(false); ShowMenu(EAzrPage::None); StatusText = TEXT(""); StatusUntil = 0; ShowTakeoffNotes();
	if (Sound) { Sound->PauseMusic(false); Sound->Music(0, .4); } SongAt = FPlatformTime::Seconds() + .4;      // 網頁版出擊：0.4 秒淡出標題曲，再接關卡的第一首
}

void AAzrJetPawn::ApplySettings()
{
	for (int32 I = 0; I < 3; I++) Settings.arms[I] = FAzrCombat::Arm(Settings.arms, I, 0, Settings.aircraft); if (FString A; FParse::Value(FCommandLine::Get(), TEXT("AzrArms="), A, false)) { TArray<FString> V; A.ParseIntoArray(V, TEXT(","), false); for (int32 I = 0; I < FMath::Min(2, V.Num()); I++) Settings.arms[I + 1] = V[I]; }      // -AzrArms=EML,TLS：測試、錄影用
	Combat.Carry(Settings.arms);
	azr::InputSettings& I = Input.settings; I.invertPitch = Settings.invertPitch; I.sensitivity = Settings.sensitivity; I.deadzone = Settings.deadzone; I.triggerThreshold = Settings.triggerThreshold; I.abThreshold = Settings.abThreshold; TestInput.settings = I;
	for (int32 A = 0; A < azr::PA_Count; A++) Mapper.pad[A] = Settings.Pad(A);
	Chase.shakeEnabled = Settings.cameraShake && !FAzrCombat::CleanShot(); LastView = FIntPoint(0, 0);      // 下一格 FitResolution 重設解析度
	if (Sound) { Sound->Volume = Settings.volume; Sound->FlightVolume = Settings.flightVolume; Sound->SfxVolume = Settings.sfxVolume; Sound->GunVolume = Settings.gunVolume; Sound->MusicVolume = Settings.musicVolume; }
	if (FAzrCombat::CleanShot()) { if (Sound) Sound->MusicVolume = 0; Combat.RadioVolume(Settings.voice, 0, 0); } else Combat.RadioVolume(Settings.voice, Settings.volume, Settings.voiceVolume);
}

// 天氣 6＝超級好天氣：晴，天空換成鮮藍那組（azr.VividDay）。只有選單選得到，隨機換天氣只抽 0～5
static int32 WeatherNow(const AAzrWeatherDirector& Dir) { const int32 W = Dir.Target().I(azrw::P::WeatherType); const IConsoleVariable* V = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.VividDay")); return W == 0 && V && V->GetInt() > 0 ? 6 : W; }

void AAzrJetPawn::ChangeWeather(int32 Type) { if (IConsoleVariable* V = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.VividDay"))) V->Set(Type == 6 ? 1 : 0, ECVF_SetByConsole); if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->SetWeatherType(Type == 6 ? 0 : Type); WeatherNext = FlySeconds + 120 + FMath::FRand() * 100; }      // 秒數同網頁版 AtmosphereCycle.ts

void AAzrJetPawn::SetAtmosphere(double Hour, int32 Weather, double SecPerHour, bool bAuto, bool bAutoW, bool bRandom)
{
	AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); if (!Dir) return; const int32 Cur = WeatherNow(*Dir); bMenuSky = true; bAutoHour = bAuto; bAutoWeather = bAutoW; ClockRate = 3600 / SecPerHour; Dir->SetParam(azrw::P::WeatherTransitionSec, 30);
	if (bRandom) ChangeWeather((Cur + FMath::RandRange(1, 5)) % 6); else
	{
		if (FMath::Abs(Hour - Dir->Target()[azrw::P::TimeHour]) > .01) ClockCut = 2;
		Dir->SetParam(azrw::P::TimeHour, Hour); if (Weather != Cur) ChangeWeather(Weather);
	}
	SetPaused(false);
}

void AAzrJetPawn::ToTitle(EAzrPage To)
{
	bTitle = bPaused = true; Fight = EAzrFight::Free; Away.Reset(); Respawn(false); Menu->bTitleMenu = true; ShowMenu(To); SongAt = SongNow = -1; if (Sound) Sound->PauseMusic(false); MenuSong = 0;      // 曲子由 MenuTick 照頁面換
}

/** 打完了，畫面已經全黑：戰果報告（main.ts:2287）。配樂接著結尾那一首 */
void AAzrJetPawn::MissionOver()
{
	FAzrDebrief R; const TSharedPtr<const azr::sim::Recorder> Rec = Combat.Debrief(R); UE_LOG(LogTemp, Display, TEXT("戰果報告：%s，評價 %s，%.0f 分，%.0f 秒"), R.bWin ? TEXT("成功") : TEXT("失敗"), *R.Rank, R.Score, R.Time);
	bTitle = bPaused = true; Fight = EAzrFight::Free; Away.Reset(); Respawn(false); R.bNext = R.bWin && !NextMission().IsEmpty(); Menu->ShowDebrief(MoveTemp(R), Rec); FreeMouse(true); SongAt = SongNow = -1;      // 算暫停，和開遊戲的標題一樣：不然切視窗、手把斷線、方向鍵還會當成在飛
}

/** 打贏這一關以後接哪一關；最後一關、自由飛行裡的空戰＝空的 */
FString AAzrJetPawn::NextMission() const { const FString& M = Combat.Plan.Mission; return M == TEXT("D01") ? TEXT("D02") : M.StartsWith(TEXT("D02")) ? TEXT("D03M") : TEXT(""); }

/** 戰果報告、戰果報告上的暫停選單按「繼續」：打贏就讀下一關（導演 2027-01-02 07:19「應該要去讀取第二關阿」），走和出擊準備同一條路，舊地圖會先收掉。打輸重打這一關；第三關打贏沒有下一關，回主選單【提案】 */
void AAzrJetPawn::NextStage(bool bWin)
{
	const FString To = NextMission(); UE_LOG(LogTemp, Display, TEXT("繼續：%s %s，接 %s"), *Combat.Plan.Mission, bWin ? TEXT("成功") : TEXT("失敗"), !bWin ? TEXT("同一關") : To.IsEmpty() ? TEXT("主選單") : *To);
	if (bWin && To.IsEmpty()) { ToTitle(EAzrPage::Title); return; }
	FAzrSortie S = Combat.Plan; if (bWin) { S.Mission = Settings.mission = To; Settings.Save(); } Fight = EAzrFight::Battle;
	if (bWin) StartSortie(S); else Launch();
}

void AAzrJetPawn::BuildMenu()
{
	UGameViewportClient* View = GetWorld()->GetGameViewport(); if (!View) return; FAzrMenuHost H;
	H.Click = [this]() { if (Sound) Sound->Click(); };
	H.Start = H.Restart = [this]() { Launch(); };
	H.Resume = [this]() { SetPaused(false); };
	H.ToTitle = H.Menu = [this]() { ToTitle(EAzrPage::Title); };
	H.SupplyDone = [this]() { SupplyLeft = -1; Combat.ResupplyDone(Menu->Supplies.Sp[0], Menu->Supplies.Sp[1]); SetPaused(false); };
	H.Sortie = [this]() { ToTitle(EAzrPage::Sortie); };
	H.Go = [this](bool bFree) { ApplySettings(); Settings.Save(); FAzrSortie S; S.Mission = bFree ? FString(TEXT("FREE")) : Settings.mission; S.Difficulty = Settings.difficulty; StartSortie(S); };
	H.Carry = [this]() { for (int32 I = 0; I < 3; I++) Settings.arms[I] = FAzrCombat::Arm(Settings.arms, I, 0, Settings.aircraft); };      // 按出擊或儲存才存檔，同網頁版
	H.Choices = [this](int32 Slot) { return FAzrCombat::Offer(Slot, Settings.aircraft); };
	H.Next = [this](bool bWin) { NextStage(bWin); };
	H.Again = [this]() { Fight = EAzrFight::Battle; Launch(); };
	H.Quit = []() { FPlatformMisc::RequestExit(false); };
	H.Fullscreen = [View]() { View->ConsoleCommand(TEXT("ToggleFullscreen")); };
	H.DebugPanel = [this]() { TogglePanel(); };
	H.Freeze = [this]() { Combat.Cheat.freezePlayer = !Combat.Cheat.freezePlayer; ApplyCheats(); SetPaused(false); };      // 和作弊頁的「定住自己的飛機」是同一個開關（Screens.ts:1383）
	H.Cheats = &Combat.Cheat; H.ApplyCheats = [this]() { ApplyCheats(); };
	H.Elsewhere = [this]() { SetPaused(false); Respawn(true); };      // 先關暫停頁：重飛可能要打開讀取畫面
	H.Range = [this]() { SetPaused(false); ToggleRange(); };
	H.Battle = [this]() { SetPaused(false); ToggleBattle(); };
	H.Arm = [this](int32 Slot, int32 Dir) { Settings.arms[Slot] = FAzrCombat::Arm(Settings.arms, Slot, Dir, Settings.aircraft); Settings.Save(); Combat.Carry(Settings.arms); };
	H.AutoFly = [this]() { bAutoFly = !Combat.Auto(); Combat.SetAuto(bAutoFly); SetPaused(false); };
	H.StickWizard = [this]() { bWizardFromMenu = true; ShowMenu(EAzrPage::None); Wizard.Begin(Sticks, Mapper.binds); };
	H.TakeoffFile = []() { FAzrTakeoffFile::Open(); };
	H.Shot = [this]() { SetPaused(false); RequestShot(FString(), FString()); };
	H.TestRumble = [this]() { RumbleTest = 0; };
	H.TestTriggers = [this]() { WallUntil = FPlatformTime::Seconds() + 8; };
	H.Changed = [this]() { ApplySettings(); Settings.Save(); };
	H.Atmosphere = [this](double Hour, int32 Weather, double Sec, bool bAuto, bool bAutoW, bool bRandom) { SetAtmosphere(Hour, Weather, Sec, bAuto, bAutoW, bRandom); };
	SAssignNew(Menu, SAzrMenu, &Settings, MoveTemp(H)); View->AddViewportWidgetContent(Menu.ToSharedRef(), 50);      // 蓋住抬頭顯示（4）和左上角文字（5），在天氣面板（100）下面
	FConfigCacheIni* Ini = GConfig; if (Ini) Ini->GetString(TEXT("/Script/EngineSettings.GeneralProjectSettings"), TEXT("ProjectVersion"), Menu->Info.Version, GGameIni);
	Menu->Info.Gpu = GRHIAdapterName;
}

void AAzrJetPawn::MenuTick(float Dt)
{
	APlayerController* PC = Cast<APlayerController>(GetController()); if (!Menu.IsValid() || !PC) return; const double Now = FPlatformTime::Seconds(); const EAzrPage Page = Menu->Page();
	if (SongAt > 0 && Now >= SongAt) { SongAt = -1; SongNow = 0; }      // 標題曲淡完，下面接關卡的第一首
	if (const azrbgm::Bgm& B = Combat.Bgm(); Sound && SongNow >= 0 && !bTitle && SongAt < 0 && (B.cue != SongNow || B.level != SongLevel)) Sound->Music(SongNow = B.cue, Combat.BgmFade(), SongLevel = B.level);
	if (bWizardFromMenu && !Wizard.Active()) { bWizardFromMenu = false; if (bPaused) ShowMenu(EAzrPage::Pause); return; }      // 搖桿設定完或取消：回到暫停選單
	if (const int32 Want = Page == EAzrPage::Sortie ? 6 : Page == EAzrPage::Title ? 7 : 0; bTitle && Want && MenuSong != Want) { MenuSong = Want; if (Sound) Sound->Music(Want); }      // 網頁版 main.ts：標題 7、編成 6；設定、版權頁不換
	UGameViewportClient* View = GetWorld()->GetGameViewport(); if (View) View->bDisableWorldRendering = bReady && bTitle && Page != EAzrPage::None;      // 標題把整個畫面蓋住，後面的 3D 就不用畫；準備畫面期間照畫
	if (Page == EAzrPage::Supply && SupplyLeft >= 0 && (SupplyLeft -= Dt) < 0) { Menu->SupplyDone(); return; }
	if (Page == EAzrPage::None) return; Menu->Animate(Dt); if (!PC->bShowMouseCursor) FreeMouse(true);      // 開場時玩家可能比飛機晚接上
	FAzrMenuInfo& I = Menu->Info; if (const auto Op = azr::sim::MISSIONS().find(FAzrSortie::Key(Combat.Plan.Mission)); (Fight == EAzrFight::Battle || Menu->bEnded) && Op != azr::sim::MISSIONS().end()) I.Op = UTF8_TO_TCHAR(Op->second.op.c_str()); else I.Op.Reset(); for (int32 A = 0; A < 3; A++) I.Arms[A] = Settings.arms[A].Replace(TEXT("_"), TEXT("-")); I.Seconds = FlySeconds; I.bFrozen = Combat.Cheat.freezePlayer; I.bRange = Fight == EAzrFight::Range; I.bBattle = Fight == EAzrFight::Battle; I.Score = Combat.Score(); I.bAutoFly = Combat.Auto(); I.bAutoHour = bAutoHour; I.bAutoWeather = bAutoWeather; I.SecPerHour = ClockRate > 0 ? 3600 / ClockRate : 3600 / SunSpeed; I.Sticks = &Sticks; I.PadProblem = Devices ? Devices->Problem() : FString(); I.bFullscreen = View && View->IsFullScreenViewport();
	if (const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) { I.Hour = Dir->Applied()[azrw::P::TimeHour]; I.Weather = WeatherNow(*Dir); I.bChangingWeather = Dir->IsTransitioning(); }
	if (Page == EAzrPage::PadTest) { const azr::StickOut O = Mapper.Map(Sticks); azr::RawFlightInput R; R.hasPad = !Sticks.empty(); R.padPitch = O.pitch; R.padRoll = O.roll; R.padYaw = O.yaw; R.padThrottle = O.throttle; R.padBrake = O.brake; R.padL1 = O.l1; R.padR1 = O.r1; I.Input = TestInput.Poll(R, Dt); I.LookX = TestInput.Stick(O.lookX); I.LookY = TestInput.Stick(O.lookY); }
	if (!bWasActive || IsPanelOpen()) return;      // 切到別的視窗、天氣面板開著時不吃按鍵
	if (Menu->WantsKey()) { TArray<FKey> All; EKeys::GetAllKeys(All); for (const FKey& K : All) if (!K.IsMouseButton() && !K.IsGamepadKey() && PC->WasInputKeyJustPressed(K)) if (const FString C = azrui::CodeOf(K); !C.IsEmpty()) { Menu->KeyCaptured(C); break; } return; }
	auto Down = [PC](const FKey& K) { return PC->IsInputKeyDown(K); }; FAzrMenuKeys K; const bool bAlt = Down(EKeys::LeftAlt) || Down(EKeys::RightAlt);
	K.bUp = Down(EKeys::Up); K.bDown = Down(EKeys::Down); K.bLeft = Down(EKeys::Left); K.bRight = Down(EKeys::Right); K.bOk = !bAlt && (Down(EKeys::Enter) || Down(EKeys::SpaceBar)); K.bBack = Down(EKeys::Escape); K.bAny = !bAlt && Down(EKeys::AnyKey);
	static const FKey Digits[] = {EKeys::Zero, EKeys::One, EKeys::Two, EKeys::Three, EKeys::Four, EKeys::Five, EKeys::Six, EKeys::Seven, EKeys::Eight, EKeys::Nine}, Pads[] = {EKeys::NumPadZero, EKeys::NumPadOne, EKeys::NumPadTwo, EKeys::NumPadThree, EKeys::NumPadFour, EKeys::NumPadFive, EKeys::NumPadSix, EKeys::NumPadSeven, EKeys::NumPadEight, EKeys::NumPadNine};
	for (int32 D = 0; D < 10; D++) if (PC->WasInputKeyJustPressed(Digits[D]) || PC->WasInputKeyJustPressed(Pads[D])) K.Typed.AppendChar(TCHAR('0' + D));
	if (PC->WasInputKeyJustPressed(EKeys::Semicolon) || PC->WasInputKeyJustPressed(EKeys::Colon)) K.Typed.AppendChar(':'); K.bErase = PC->WasInputKeyJustPressed(EKeys::BackSpace);
	const auto Hit = [PC](const FKey& Q) { return PC->WasInputKeyJustPressed(Q); }; K.bList = Hit(EKeys::Tab) && !bAlt; K.bPrev = Hit(EKeys::PageUp); K.bNext = Hit(EKeys::PageDown); K.bHome = Hit(EKeys::Home); K.bEnd = Hit(EKeys::End);
	if ((Page == EAzrPage::Sortie || Page == EAzrPage::Supply) && !bAlt) for (TCHAR C = TEXT('A'); C <= TEXT('Z'); C++) if (Hit(FKey(*FString::Chr(C)))) K.Letters.AppendChar(C);
	Menu->Input(Dt, K);
}

void AAzrJetPawn::TurnClock(double Hours)
{
	Hours = FMath::Clamp(Hours, -.025, .025);      // 一格最多走 .05 秒的份：卡一下就跳一大段的話，雲的光、機身四周實景會當成換時間全部重算，那一格更慢，下一格又跳更遠
	if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->SetParam(azrw::P::TimeHour, FMath::Fmod(Dir->Applied()[azrw::P::TimeHour] + Hours + 24.0, 24.0));      // 按住每秒半小時【提案】
}

void AAzrJetPawn::Rumble(bool bFlying)
{
	if (!Devices) return;
	const double Now = FPlatformTime::Seconds(); double W = 0, S = 0;
	Shake.contWeak = Shake.contStrong = 0;
	if (bFlying && Air.afterburner) { Shake.contWeak = .1; Shake.contStrong = .03; }      // src/data/common.ts 的 rumbleAB、rumbleHG
	if (bFlying && Air.highG) { Shake.contWeak = FMath::Max(Shake.contWeak, .2); Shake.contStrong = FMath::Max(Shake.contStrong, .15); }
	if (RumbleTest >= 0)      // 手把測試頁的「測試震動」：後燃器、高 G、音爆、中彈四種依序，同網頁版 testRumble
	{
		const double T0 = RumbleTest, T1 = RumbleTest += FMath::Min(GetWorld()->GetDeltaSeconds(), .1f); auto At = [T0, T1](double T) { return T0 <= T && T1 > T; };
		if (At(0)) Shake.Pulse(.1, .03, .7, false, Now); if (At(1)) Shake.Pulse(.2, .15, .7, false, Now); if (At(2)) Shake.Pulse(.34, .34, .17, false, Now); if (At(2.8)) Shake.Pulse(1, 1, .55, true, Now); if (T1 > 3.6) RumbleTest = -1;
	}
	Shake.Mix(Now, W, S); if (!bWasActive || (bPaused && RumbleTest < 0) || !Settings.vibration) W = S = 0;
	const bool bWall = Now < WallUntil || (bFlying && Settings.adaptiveTriggers); Devices->Feedback(W, S, bWall ? 6 : 0, bWall ? 6 : 0);      // 扳機 70% 起的阻力牆（trigWallL、trigWallR）
}

void AAzrJetPawn::SonicBoom(double Dt)
{
	if (!MachWatch.Step(Air.speed, Dt)) return;
	if (Sound) Sound->SonicBoom(); Shake.Pulse(.5, .35, .26, false, FPlatformTime::Seconds()); Chase.AddShake(.12);
}

void AAzrJetPawn::FadeDead(double Dt)
{
	if (Intro >= 0 && Intro < 2.2 && !bUnfocusedOk) { Revive = 0; if (bBlack && Curtain.IsValid()) Curtain->SetVisibility(EVisibility::Collapsed); bBlack = false; return; }      // 開場正在淡入，黑幕歸 FadeIn 管
	Revive = DeadFor >= 0 ? 0 : FMath::Max(0.0, Revive - Dt); const double End = Combat.InBattle() ? Combat.EndFade() : 0; if (End > 0 && Sound) Sound->Intro = 1 - End;
	const double Black = End > 0 ? End : DeadFor >= 0 ? FMath::Clamp(DeadFor - DeadWait() + 1, 0.0, 1.0) : FMath::Min(1.0, Revive / .5); if (Black <= 0 && !bBlack) return;
	// 黑幕是一張蓋在抬頭顯示和文字上面、選單下面的黑圖：引擎的鏡頭淡出只蓋 3D，抬頭顯示會浮在黑畫面上
	if (UGameViewportClient* V = GetWorld()->GetGameViewport(); V && !Curtain.IsValid()) V->AddViewportWidgetContent(SAssignNew(Curtain, SImage).Image(FCoreStyle::Get().GetBrush("WhiteBrush")).Visibility(EVisibility::HitTestInvisible), 45);
	bBlack = Black > 0; if (Curtain.IsValid()) { Curtain->SetColorAndOpacity(FLinearColor(0, 0, 0, float(Black))); Curtain->SetVisibility(bBlack ? EVisibility::HitTestInvisible : EVisibility::Collapsed); }
}

void AAzrJetPawn::FadeIn(double Real)
{
	SettleSky(false, FMath::Min(Real, .1));
	bShowFps = Settings.showFps && TestAt < 0 && (bUnfocusedOk || (!bTitle && Intro >= 2.2));      // 讀取、淡入時不顯示 FPS（導演 46.70）；設定頁也可以關
	if (bUnfocusedOk || Intro >= 3) return;
	if (bReady && !bPaused && SongAt < 0) Intro = Intro < 0 || (Intro == 0 && SkySettle > 0) ? 0 : Intro + FMath::Min(Real, 0.1);
	auto Ease = [](double X) { X = FMath::Clamp(X, 0.0, 1.0); return X * X * (3 - 2 * X); };
	if (bPaused && Intro >= 0) Intro = 3;      // 淡入中暫停：直接亮，選單才不會被黑幕蓋住（網頁版 main.ts:1234）
	if (APlayerController* PC = Cast<APlayerController>(GetController()); PC && PC->PlayerCameraManager)
	{
		if (Intro >= 2.2) PC->PlayerCameraManager->StopCameraFade(); else PC->PlayerCameraManager->SetManualCameraFade(float(1 - Ease(Intro / 2.2)), FLinearColor::Black, false);
	}
	if (Sound) Sound->Intro = bTitle || SongAt >= 0 ? 1 : Ease(Intro / 3);      // 標題曲不淡入；按 START 後先讓它 0.4 秒淡出
}

void AAzrJetPawn::WatchFrames(double Real)
{
	if (!bReady) return;
	const int32 NewPso = FAzrPrewarm::Get().Watch(Real);
	if (bPaused) return;
	const float Ms = float(Real * 1000);
	if (Ms > 50) UE_LOG(LogTemp, Display, TEXT("卡頓：這一格 %.0f 毫秒（主執行緒 %.0f、繪圖執行緒 %.0f、顯示卡 %.0f；新著色器 %d 個、還在等載入的貼圖和模型 %d 個）起飛後 %.1f 秒、高 %.0f m 速度 %.0f m/s"), Ms, FPlatformTime::ToMilliseconds(GGameThreadTime), FPlatformTime::ToMilliseconds(GRenderThreadTime), FPlatformTime::ToMilliseconds(RHIGetGPUFrameCycles()), NewPso, IStreamingManager::Get().GetNumWantingResources(), FlySeconds, Air.pos.y, Air.speed);
	FrameMs.Add(Ms); double Sum = 0; for (const float V : FrameMs) Sum += V;
	if (Sum < 60000) return;
	FrameMs.Sort(); const int32 N = FrameMs.Num(); auto At = [this, N](double Q) { return FrameMs[FMath::Min(N - 1, int32(N * Q))]; };
	int32 Slow = 0; for (const float V : FrameMs) Slow += V > 33.4f;
	UE_LOG(LogTemp, Display, TEXT("畫面間隔（一分鐘 %d 張）：平均 %.1f、中間 %.1f、最慢 5%% %.1f、最慢 1%% %.1f、最長 %.1f 毫秒，超過 33 毫秒 %d 張"), N, Sum / N, At(.5), At(.95), At(.99), FrameMs.Last(), Slow);
	FrameMs.Reset();
}

void AAzrJetPawn::ReadKeys(float Dt)
{
	APlayerController* PC = Cast<APlayerController>(GetController()); Raw = azr::RawFlightInput(); LookX = LookY = 0;
	const bool bMenuKeys = Menu.IsValid() && Menu->WantsKey();      // 正在改按鍵：按到的鍵都給它
	auto Key = [this](const TCHAR* Id) { for (int32 I = 0; I < 27; I++) if (FCString::Strcmp(ANSI_TO_TCHAR(azrui::KeyActions[I].Id), Id) == 0) return azrui::KeyOf(Settings.Key(I)); return EKeys::Invalid; };
	if (!PC || bInputLocked) return;
	const bool bActive = bUnfocusedOk || (FSlateApplication::IsInitialized() && FSlateApplication::Get().IsActive());
	if (!bActive && !bPaused && bReady && !bUnfocusedOk) SetPaused(true);      // 切到別的視窗就暫停（同網頁版）
	bWasActive = bActive; ReadSticks(Dt, bActive); const bool bWasPaused = bPaused; MenuTick(Dt);
	auto Hit = [PC](const FKey& K) { return PC->WasInputKeyJustPressed(K); };
	if (Hit(EKeys::B) && (!bPaused || Wizard.Active())) { if (Wizard.Active()) { Wizard.Cancel(); StatusUntil = 0; } else Wizard.Begin(Sticks, Mapper.binds); }
	if (Wizard.Active() && Hit(EKeys::SpaceBar) && Wizard.Skip(Sticks)) { Mapper.binds = Wizard.result; SaveBinds(); StatusText = TEXT("搖桿設定好了，已經存起來"); StatusUntil = FPlatformTime::Seconds() + 5; }
	if (Hit(EKeys::F1)) TogglePanel();
	if (Hit(EKeys::F9)) RequestShot(FString(), FString());
	if (!Wizard.Active() && !bMenuKeys && bWasPaused == bPaused && (Hit(EKeys::P) || (!bPaused && Hit(Key(TEXT("pause")))))) TogglePause();      // P 是這一版本來就有的，和網頁版的 Esc 都能用
	if (bPaused || bWasPaused || Wizard.Active()) Trigger.Step(PadNow, azr::StickOut(), Dt, false);
	if (bPaused || bWasPaused) return;      // 選單開著時，鍵盤、滑鼠不碰飛機
	auto Down = [PC](const FKey& K) { return PC->IsInputKeyDown(K); };
	auto Act = [&](const TCHAR* Id) { return Down(Key(Id)); };
	Raw.kPitchUp = Act(TEXT("pitchUp")); Raw.kPitchDown = Act(TEXT("pitchDown")); Raw.kRollL = Act(TEXT("rollL")); Raw.kRollR = Act(TEXT("rollR")); Raw.kThrottle = Act(TEXT("throttle")) || (!Settings.keyBindings.Contains(TEXT("throttle")) && Down(EKeys::RightShift)); Raw.kBrake = Act(TEXT("brake"));
	Raw.kYawL = Act(TEXT("yawL")); Raw.kYawR = Act(TEXT("yawR")); Raw.kHighG = Act(TEXT("highG")); Raw.kAutoLevel = Act(TEXT("autoLevel"));
	auto Ease = [Dt](double& V, bool P, bool N) { V = FMath::FInterpConstantTo(V, double(P) - double(N), double(Dt), 4.0); }; Ease(KeyLookX, Act(TEXT("lookR")), Act(TEXT("lookL"))); Ease(KeyLookY, Act(TEXT("lookD")), Act(TEXT("lookU")));
	if (FMath::Abs(KeyLookX) > FMath::Abs(LookX)) LookX = KeyLookX; if (FMath::Abs(KeyLookY) > FMath::Abs(LookY)) LookY = KeyLookY;
	// 滑鼠左鍵拖曳看四周：約三分之一個畫面寬轉到底，放開回正（同網頁版）
	if (Down(EKeys::LeftMouseButton)) { float Mx = 0, My = 0; PC->GetInputMouseDelta(Mx, My); FInputAxisProperties Axis; const double Px = PC->PlayerInput && PC->PlayerInput->GetAxisProperties(EKeys::MouseX, Axis) && Axis.Sensitivity > 0 ? 1 / Axis.Sensitivity : 1; if (LastView.X > 0) { DragX = FMath::Clamp(DragX + Mx * Px / (LastView.X * .33), -1.0, 1.0); DragY = FMath::Clamp(DragY - My * Px / (LastView.Y * .4), -1.0, 1.0); } }      // 引擎給的值已經乘過設定檔的滑鼠倍率，除回來才是像素
	else { DragX = FMath::FInterpConstantTo(DragX, 0.0, double(Dt), 3.5); DragY = FMath::FInterpConstantTo(DragY, 0.0, double(Dt), 3.5); }
	if (FMath::Abs(DragX) > FMath::Abs(LookX)) LookX = DragX; if (FMath::Abs(DragY) > FMath::Abs(LookY)) LookY = DragY;
	if (!Wizard.Active())
	{
		auto Tap = [&](const TCHAR* Id) { return Down(Key(Id)) || Hit(Key(Id)); }; azr::StickOut K; K.gun = Tap(TEXT("gun")); K.fire = Tap(TEXT("fire")); K.weapon = Tap(TEXT("weapon")); K.target = Tap(TEXT("target")); K.flare = Tap(TEXT("flare")); K.radar = Tap(TEXT("radar")); K.povY = Tap(TEXT("dUp")) ? 1 : Tap(TEXT("dDown")) ? -1 : 0; K.povX = Tap(TEXT("dRight")) ? 1 : Tap(TEXT("dLeft")) ? -1 : 0;
		const azr::CombatPress P = Trigger.Step(PadNow, K, Dt, bReady); if (P.view) Chase.noseView = !Chase.noseView;
		FAzrCombat::FKeys C; C.bGun = P.gun; C.bFire = P.fire; C.bFireHeld = P.fireHeld; C.bFlare = P.flare; C.bWeapon = P.weapon; C.bTarget = P.target; C.bTrack = P.track; C.bRadar = P.radar; C.Order = P.order; Combat.Press(C);
	}
	if (Hit(Key(TEXT("view")))) Chase.noseView = !Chase.noseView;
	static bool bTestNose = FParse::Param(FCommandLine::Get(), TEXT("AzrTestNose")); if (bTestNose) { bTestNose = false; Chase.noseView = true; }      // 測試用：一開始就用機鼻視角
	if (Hit(Key(TEXT("debug")))) TogglePanel();
	if (Hit(EKeys::BackSpace)) Respawn(true);
	if (Hit(EKeys::F2)) bHelpPinned = !bHelpPinned;
	if (Hit(EKeys::F3)) bHud = !bHud;
	if (const int Turn = (Down(EKeys::RightBracket) ? 1 : 0) - (Down(EKeys::LeftBracket) ? 1 : 0)) TurnClock(Turn * .5 * Dt);
}

bool AAzrJetPawn::Waiting()
{
	if (bReady) return false;
	FAzrPrewarm& Warm = FAzrPrewarm::Get(); azrload::Now N; N.warmReady = Warm.Tick(); const FIntPoint C = Warm.Count(); N.warmDone = C.X; N.warmAll = C.Y;
	N.sec = FPlatformTime::Seconds(); N.tex = int32(IStreamingManager::Get().GetNumWantingResources()); N.made = PipelineStateCache::GetPSORuntimeCreationStats().TotalPSOCreations;
	if (LoadLast > 0 && N.sec - LoadLast > LoadWorst) LoadWorst = N.sec - LoadLast;
	if (LoadLast > 0 && N.sec - LoadLast > 1) UE_LOG(LogTemp, Display, TEXT("讀取中畫面停住 %.1f 秒（%.0f%%，%s）"), N.sec - LoadLast, Load.Percent(), *Warm.Doing());
	LoadLast = N.sec;
	if (SwapWait > 0 && --SwapWait == 0 && GEngine) GEngine->ForceGarbageCollection(true);      // 換過地圖：海面換材質那些要到載入途中才放手，趁讀取畫面還蓋著，這一格結束時再收一次，不等引擎自己收（最久約一分鐘）
	const bool bDone = Load.Step(N);
	// 畫面上不寫正在讀什麼（導演 2027-01-02 07:19）；卡住了只寫進記錄
	if (Menu.IsValid()) Menu->Info.LoadPct = Load.Percent();
	const FString Why = Warm.Stuck(); const bool bStuck = Load.Stuck() || !Why.IsEmpty();
	if (bStuck && !bLoadStuck) UE_LOG(LogTemp, Error, TEXT("讀取卡住：%s，%s，已經 %.0f 秒沒有進展"), !Why.IsEmpty() ? *Why : Load.At() == azrload::Bar::Phase::Textures ? *FString::Printf(TEXT("貼圖還剩 %d 張載不完"), Load.Textures()) : TEXT("一直有新的著色器要編譯"), *Warm.Doing(), Load.Still()); bLoadStuck = bStuck;
	if (!bDone && !GUsingNullRHI) return true;      // -nullrhi（雲端不畫畫面、整關快轉驗收）：沒有畫面可以預熱，等不到
	bReady = bBooted = true; PackPools(false); Warm.Loaded(); UE_LOG(LogTemp, Display, TEXT("讀取完成：%.1f 秒，畫面最久停住 %.1f 秒"), N.sec - LoadStart, LoadWorst);
	const bool bPlasmaOff = MissionMap() != 1 && Combat.StockPlasma(false), bAnzuOff = MissionMap() != 2 && Combat.StockAnzu(false);
	if (bPlasmaOff || bAnzuOff)      // 開遊戲時為了預熱載過一次 ANZU 和暴君的電漿匿蹤：趁讀取畫面還蓋著就放掉，不等引擎自己收
	{
		const double T0 = FPlatformTime::Seconds(); CollectGarbage(GARBAGE_COLLECTION_KEEPFLAGS); UE_LOG(LogTemp, Display, TEXT("回收 %.2f 秒，ANZU 的貼圖%s"), FPlatformTime::Seconds() - T0, FindObject<UObject>(nullptr, TEXT("/Game/AzrWeather/Anzu/T_Anzu_Base0.T_Anzu_Base0")) ? TEXT("還在") : TEXT("放掉了"));
	}
	if (bLaunchNext) { bLaunchNext = bFlyNext = false; Launch(true); return false; }
	if (bFlyNext) { bFlyNext = bPaused = false; if (Menu.IsValid()) ShowMenu(EAzrPage::None); Revive = .6; return false; }      // 重飛時換了天空：接著飛
	if (Menu.IsValid() && Menu->Page() == EAzrPage::Loading) { ShowMenu(EAzrPage::Title); MenuSong = 0; }
	else if (bFileStart) { Respawn(false); ShowTakeoffNotes(); }      // 自動測試沒有標題：島到這時才讀好，山的高度重看一次
	return false;
}

void AAzrJetPawn::FitResolution()
{
	GcPace(false);
	if (!bReady && GFrameCounter < 60) return;      // 開遊戲的頭 60 格都被讀取畫面蓋著，照 InitGame 設的一半比例畫：第 3、4 格引擎的暫存和正式大小的緩衝疊在一起，顯存 6,150 MB（遊戲電腦全螢幕實量），第 37 格起暫存自己會還
	if (SwapHold > 0) { if (--SwapHold > 0) return; LastView = FIntPoint(0, 0); }      // 換地圖的頭 60 格：照 azr.SwapPct
	FVector2D S(0, 0); if (UGameViewportClient* V = GetWorld()->GetGameViewport()) V->GetViewportSize(S);
	const FIntPoint P(FMath::RoundToInt(S.X), FMath::RoundToInt(S.Y)); if (P.Y < 2 || P == LastView) return;
	LastView = P;
	const float Pct = FMath::Min(100.f, 108000.f / P.Y) * float(Settings.renderScale);      // 錄影是 1920 × 1080、歷史 200%；大螢幕照比例，運算量才不會超過錄影時驗過的範圍【提案】
	auto Set = [](const TCHAR* Name, float V) { if (IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(Name)) C->Set(V, ECVF_SetByCode); };
	Set(TEXT("r.ScreenPercentage"), Pct); Set(TEXT("r.TSR.History.ScreenPercentage"), FMath::Max(100.f, 2 * Pct));
}

static TAutoConsoleVariable<FString> CVarTyrantEye(TEXT("azr.TyrantEye"), TEXT(""), TEXT("測試用：鏡頭掛在第一關暴君旁邊，前,右,上（公尺），只跟航向；或 秒,前,右,上 好幾組，鏡頭照時間走；空的＝玩家的鏡頭。這時不畫抬頭顯示"));
static TAutoConsoleVariable<float> CVarHasturStop(TEXT("azr.HasturStop"), 99999.f, TEXT("測試用：這一輪拍到第幾秒起，azr.HasturEye 的鏡頭停在原地不跟（看脈衝那圈水氣用）"));
static TAutoConsoleVariable<FString> CVarHasturEye(TEXT("azr.HasturEye"), TEXT(""), TEXT("測試用：鏡頭掛在 Hastur 旁邊，前,右,上（公尺）；0,0,0＝回到玩家的鏡頭"));
static TAutoConsoleVariable<FString> CVarAnzuEye(TEXT("azr.AnzuEye"), TEXT(""), TEXT("測試用：鏡頭掛在 ANZU 旁邊，前,右,上（公尺）[,看哪裡的前,右,上[,1＝前後左右照震盪束的方向，不照機頭]]；這時不畫抬頭顯示"));

void AAzrJetPawn::DrawFlightHud(const azr::AircraftState& Now, const azr::CameraOut& C, double Dt, double Frac)
{
	UGameViewportClient* V = GetWorld()->GetGameViewport(); if (!V) return;
	if (!HudView.IsValid()) { V->AddViewportWidgetContent(SAssignNew(HudView, SAzrFlightHud), 4); HudView->WarmText(Combat.StoryChars); }      // 在左上角的 FPS 和裝置文字下面
	bPullUp = bReady && !bPaused && DeadFor < 0 && (Combat.InStage3() ? Combat.PullUp(Now) : azr::GroundDanger(Now.pos, Now.vel, 30.48, [this](double X, double Z) { return GroundAt(-Z, X); }));      // 100 ft，網頁版 src/data/common.ts 的 pullUpAlt
	const AAzrWeatherDirector* NukeSky = AAzrWeatherDirector::Find(GetWorld()); double NukeLight = NukeSky ? FMath::Clamp(NukeSky->NukeLook(), 0.0, 1.0) : 0.0;      // 核爆的火光照著場景的那段時間，字後面不壓暗：壓了火最亮只到 205，比導演認可的圖（沒有抬頭顯示）暗兩成。1.5 秒放開、45 秒後跟著火光慢慢回來
	if (AAzrWeatherDirector* const Dw = AAzrWeatherDirector::Find(GetWorld())) Dw->SetPlaneOwnShadowOk(MissionMap() == 1);      // 第三關的樓、第二關的 ANZU 還要引擎整套的影子
	{
		// 引擎的全景光和反射（Lumen）：海、天、飛機都不靠它，第一、二關關掉看不出差別；第三關的樓和玻璃照舊開
		static TAutoConsoleVariable<int32> CVarOff(TEXT("azr.NoLumen"), 1, TEXT("1＝第一、二關關掉引擎的全景光和反射，第三關照舊；2＝第三關也關（比圖用）；0＝都開著【提案】"));
		static IConsoleVariable* const Gi = IConsoleManager::Get().FindConsoleVariable(TEXT("r.Lumen.DiffuseIndirect.Allow")); static int32 GiWas = -1;      // 這一個關掉，反射跟著關
		if (const bool bOff = CVarOff.GetValueOnGameThread() > (MissionMap() == 3 ? 1 : 0); Gi && bOff != (GiWas >= 0)) { if (bOff) GiWas = Gi->GetInt(); Gi->SetWithCurrentPriority(bOff ? 0 : GiWas); if (!bOff) GiWas = -1; }
	}
	{
		// 島是單獨浮在海上，很少互相擋住：引擎每格「先畫一半、算遮擋、再補畫一次」在這裡省不到東西，光步驟就要時間。關掉後全部一次畫完，只會多畫、不會少畫。城市（第三關）擋得多，照舊
		static TAutoConsoleVariable<int32> CVarOne(TEXT("azr.NaniteOnePass"), 0, TEXT("1＝第一、二關的島一次畫完，不做第二輪遮擋；2＝第三關也是（比圖用）；0＝照引擎【提案】"));
		static IConsoleVariable* const Two[] = {IConsoleManager::Get().FindConsoleVariable(TEXT("r.Nanite.Culling.TwoPass")), IConsoleManager::Get().FindConsoleVariable(TEXT("r.Shadow.Virtual.UseHZB"))};
		static bool bOneWas = false;
		if (const bool bOne = CVarOne.GetValueOnGameThread() > (MissionMap() == 3 ? 1 : 0); bOne != bOneWas) { bOneWas = bOne; for (IConsoleVariable* Pass : Two) if (Pass) Pass->SetWithCurrentPriority(bOne ? 0 : 1); }
	}
	HudView->bWarm = !bReady; if (FAzrCombat::FResupply Rs; Menu.IsValid() && !bPaused && !bTitle && Combat.TakeResupply(Rs)) OpenSupply(Rs); if (!bPaused) Combat.Feel(Dt, bReady && DeadFor < 0); HudView->Danger = Combat.Danger(); HudView->Flash = Combat.Blink(); HudView->Hit = Combat.BeamRed(); HudView->Bleach = Combat.NukeWhite(); HudView->Dim0 = Combat.InCine() ? 0 : Combat.CineHome() ? FMath::Min(1.0, HudView->Dim0 + Dt / 1.2) : 1 - .8 * Combat.BeamGlare(); HudView->Shade = HudView->Dim0 * (1 - NukeLight); HudView->Bright = NukeLight; if (FAzrCombat::CleanShot()) HudView->Danger = HudView->Flash = HudView->Hit = 0;
	if (!bReady || (DeadFor >= 0 && !Combat.InBattle())) { HudView->List.Clear(); return; }      // 墜毀後不顯示速度、高度、機頭（同網頁版）；空戰還有無線電和 MISSION FAILED
	azr::HudView W; W.pos = C.pos; W.quat = C.quat; W.fovDeg = VerticalFovDeg; W.nose = Chase.noseView; W.look = Chase.LookAmount(); W.h = 1080; W.w = LastView.Y > 0 ? 1080.0 * LastView.X / LastView.Y : 1920;
	azr::HudPlane P; P.throttle = LastInput.throttle; P.brake = LastInput.brake; P.highG = LastInput.highG; P.warns = Combat.Warnings(); Combat.Gauge(P.speedOff, P.altOff);
	if (const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) { static const TCHAR* const Sky[] = {TEXT("晴"), TEXT("多雲"), TEXT("陰"), TEXT("雨"), TEXT("雷雨"), TEXT("霧"), TEXT("超級好天氣")}; const int32 Wx = FMath::Clamp(WeatherNow(*Dir), 0, 6); Combat.Env(Wx == 0 && Dir->CurrentSky() == 0 && TakeoffDone.sky == azrw::TakeoffSky::Sea ? TEXT("雲海") : Sky[Wx], Dir->Applied()[azrw::P::TimeHour]); }      // 名稱同選單 SAzrMenu；起飛設定檔指定雲海就寫雲海
	if (DeadFor >= 0) HudView->List.Clear(); else Hud.Build(HudView->List, Now, W, P, bPullUp, Dt, FPlatformTime::Seconds()); if (Combat.InCine()) Hud.Reset();      // 演出時鏡頭不在機後：速度、高度框的位置不要記著，切回來直接放在定位，不會滑一下
	Combat.DrawHud(HudView->List, Now, W, Dt, Frac); if (!bHud || !CVarAnzuEye.GetValueOnGameThread().IsEmpty() || !CVarTyrantEye.GetValueOnGameThread().IsEmpty()) HudView->List.Clear();      // 藏起來也要算：機砲往準星指的地方打
}

/** 走 1/60 秒。傳回 false＝飛機剛剛沒了，這一格剩下的時間丟掉 */
bool AAzrJetPawn::SimOnce()
{
	if (!Auto.way.empty()) { Auto.Step(Air, SimStep); Raw.hasPad = true; const bool bLetGo = Combat.Tumbling(); if (bLetGo) Auto.Release(); Raw.padRoll = bLetGo ? 0 : Auto.roll; Raw.padPitch = bLetGo ? 0 : Auto.pitch; Raw.padYaw = bLetGo ? 0 : Auto.yaw;      /* 被震波掀翻時放手：不然自動推桿兩秒就扳平，錄出來像沒被掀（導演 12-29） */ Raw.padThrottle = Auto.throttle; }
	LastInput = Input.Poll(Raw, SimStep); if (Combat.Auto()) { Combat.Hand(LastInput); LastInput = Combat.AutoInput(); } else if (Combat.InCine()) { const double Thr = LastInput.throttle; LastInput = azr::ControlInput(); LastInput.throttle = Thr; LastInput.autoLevel = true; }      // 演出中自動改平、維持油門（main.ts:1872）
	static const double Dive = [] { double V = -1; FParse::Value(FCommandLine::Get(), TEXT("AzrTestDive="), V); return V; }(); if (Dive >= 0 && Fight == EAzrFight::Battle && !Combat.InCine() && FlySeconds > Dive) { LastInput = azr::ControlInput(); LastInput.throttle = 1; LastInput.pitch = Air.fwd.y > -.7 ? -1 : 0; }      // 測試用（-AzrTestDive=秒）：起飛這麼久以後一路往下推到撞地，看失敗的結尾
	const bool bPin = Combat.Cheat.freezePlayer; const azr::V3 PinPos = Air.pos, PinVel = Air.vel; const azr::Q4 PinQuat = Air.quat;      // 定住自己的飛機：這一步照算，算完位置、姿態、速度放回去（main.ts:2238）
	azr::ControlInput Real = LastInput; Combat.Jam(Real, SimStep); Combat.Knock(Air, SimStep, false); azr::StepFlight(Air, Def, Common, azr::kHardCeilingFt, Real, SimStep); Combat.Knock(Air, SimStep, true);
	SonicBoom(SimStep); const bool bDied = HitGround(SimStep); if (Combat.TakeRepair()) Hull = 1; Combat.Step(SimStep, Air, LastInput, Hull, bDied); if (bDied) { DeadAcc = 0; return false; }
	if (Fight == EAzrFight::Battle && (Hull = Combat.Hull()) <= 0) { CrashNow(); return false; }      // 中彈、相撞：耐久由戰鬥那邊算
	if (bPin) { Air.pos = PinPos; Air.vel = PinVel; Air.quat = PinQuat; Air.UpdateAxes(); Combat.Pin(Air); }
	azrw::plane::PlaneState St = azrjet::ToPlane(Air); if (Combat.TookPlayer()) { Path.Clear(); Path.Push(St); Chase.Reset(); } if (Air.pos.y < 70) St.land = GroundAt(-Air.pos.z, Air.pos.x) > .1; Path.Push(St); return true;      // 貼海水花只在海上
}

/** -AzrTestAltM=公尺：測試、錄影用，空戰或打靶場改從這個高度出發（出擊點剛好在雲裡時看不到東西） */
/** -AzrBattleSkip=秒：測試、錄影用。讀取完先不畫，把空戰往前走這麼久，再走到有敵機在正前方 -AzrBattleNear 公尺（預設 900）內為止 */
void AAzrJetPawn::SkipAhead()
{
	double Sec = 0, Near = 900; if (!FParse::Value(FCommandLine::Get(), TEXT("AzrBattleSkip="), Sec) || Fight != EAzrFight::Battle) return; FParse::Value(FCommandLine::Get(), TEXT("AzrBattleNear="), Near); int32 Seed = 1; FParse::Value(FCommandLine::Get(), TEXT("AzrSeed="), Seed); FMath::RandInit(Seed); if (Seed > 1) azr3::Random::seed(uint32(Seed));
	double T = 0; for (const double Most = FMath::Max(900.0, Sec); T < Most && (T < Sec || !Combat.EnemyAhead(Near)); T += SimStep) if (!SimOnce()) break;
	if (Boom) Boom->Sim.Clear(); UE_LOG(LogTemp, Display, TEXT("空戰測試：先走了 %.1f 秒（亂數 %d）。%s"), T, Seed, *Combat.Report());
}

/** 每格記一筆，從手把原始值、飛行計算到畫面上的機身和鏡頭（AzrFeelLog.h）；導演覺得手感不對時，拿他真的操作去跑網頁版比 */
void AAzrJetPawn::FeelLog(double Real, double Dt, const azrw::plane::PlaneState& S, const azr::CameraOut& C)
{
	if (!FAzrFeelLog::On() || !bReady || bPaused || bTitle || DeadFor >= 0) return;
	static const double T0 = FPlatformTime::Seconds(); const azr::Q4 &Q = Air.quat, &K = C.quat; const azr::V3 F = azrjet::W(S.fwd), U = azrjet::W(S.up); const azr::RawFlightInput& I = Raw; const azr::StickOut& P = PadNow;
	int32 Keys = 0, Bit = 1; for (const bool b : {I.kPitchUp, I.kPitchDown, I.kRollL, I.kRollR, I.kThrottle, I.kBrake, I.kYawL, I.kYawR, I.kHighG, I.kAutoLevel}) { if (b) Keys |= Bit; Bit <<= 1; }
	const int32 Mode = int32(Fight) | (Chase.noseView ? 16 : 0) | (Combat.Auto() ? 32 : 0) | (Combat.Tumbling() ? 64 : 0) | (Combat.InCine() ? 128 : 0) | (Combat.Tracking() ? 256 : 0);      // 哪種玩法＋機鼻視角、代飛、被震波掀翻、演出中、鏡頭盯著目標
	const double V[] = {FPlatformTime::Seconds() - T0, Real, Dt, P.roll, P.pitch, P.brake, P.throttle, double(P.l1), double(P.r1), double(Keys), double(Mode), LastInput.pitch, LastInput.roll, LastInput.yaw, LastInput.throttle, LastInput.brake, double(LastInput.highG),
		Air.pos.x, Air.pos.y, Air.pos.z, Q.x, Q.y, Q.z, Q.w, Air.vel.x, Air.vel.y, Air.vel.z, Air.speed, Air.pitchRate, Air.rollRate, Air.g, Air.visPitch, Air.hgGain, Air.pathRate, Air.throttle, Air.abVis, Acc,
		F.x, F.y, F.z, U.x, U.y, U.z, C.pos.x, C.pos.y, C.pos.z, K.x, K.y, K.z, K.w, C.fovDeg, double(StepsRun), StepsMs};
	constexpr int32 N = UE_ARRAY_COUNT(V); float Out[N]; for (int32 A = 0; A < N; A++) Out[A] = float(V[A]);
	Feel.Row(Real, Out, TEXT("t,real,dt,lx,ly,l2,r2,l1,r1,keys,mode,inPitch,inRoll,inYaw,inThr,inBrk,highG,px,py,pz,qx,qy,qz,qw,vx,vy,vz,speed,pitchRate,rollRate,g,visPitch,hgGain,pathRate,throttle,abVis,acc,fx,fy,fz,ux,uy,uz,cx,cy,cz,cqx,cqy,cqz,cqw,fov,steps,ms"),
		[this] { const azr::InputSettings& O = Input.settings; FString Pads; for (const azr::StickState& D : Sticks) Pads += FString(UTF8_TO_TCHAR(D.name.c_str())) + TEXT("; "); return FString::Printf(TEXT("%s | %s | 反轉 %d 靈敏度 %.3f 死區 %.3f 扳機 %.3f 後燃器 %.3f 急轉 %.3f | %s"), *FDateTime::Now().ToString(), UTF8_TO_TCHAR(Def.id.c_str()), int32(O.invertPitch), O.sensitivity, O.deadzone, O.triggerThreshold, O.abThreshold, O.hgTrigger, *Pads); });
}

void AAzrJetPawn::Tick(float DeltaSeconds)
{
	const azrcpu::FScope Cpu(azrcpu::Pilot);
	APawn::Tick(DeltaSeconds);      // 不走空拍機那一套移動
	if (SwapGap > 0) return;      // 換地圖，舊的還在還：什麼都不動（Launch）
	// 測試直接從 -AzrMission= 開打、不經過選單：第一格補做選單那條路的「換成這一關的天空、時刻、天氣」，錄到的才是玩家看到的。明寫 -AzrSkySet= 就照它，都不換
	if (static bool bAsked = false; !bAsked) { bAsked = true; FString A; if (!bTitle && Fight == EAzrFight::Battle && FParse::Value(FCommandLine::Get(), TEXT("AzrMission="), A) && !FParse::Value(FCommandLine::Get(), TEXT("AzrSkySet="), A)) MissionSky(); }
	ReadKeys(DeltaSeconds); FitResolution();
	// 時間跳一段：前幾格留下來的光（TSR、雲、海、反射）全部不用，馬上就是新的時刻，不會慢慢換過去。做兩格，因為天氣導演可能比飛機先跑，新的時刻要到下一格才生效
	if (ClockCut > 0) { ClockCut--; if (APlayerController* PC = Cast<APlayerController>(GetController()); PC && PC->PlayerCameraManager) PC->PlayerCameraManager->SetGameCameraCutThisFrame(); }
	// 讀取時每 8 格有一格當成換鏡頭：飛機的材質會讓噴口變形，引擎平常都走「會動的東西」那一步，停著也一樣；只有換鏡頭那一格改走深度那一步，用的是另一個著色器。以前讀取時沒換過鏡頭，起飛、登場換鏡頭時才第一次拿出來（12-31 遊戲電腦：第一關 0 秒、核爆 5.8 秒各 2 個）
	if (FAzrPrewarm::Get().Drawing() && GFrameCounter % 8 == 5) if (APlayerController* PC = Cast<APlayerController>(GetController()); PC && PC->PlayerCameraManager) PC->PlayerCameraManager->SetGameCameraCutThisFrame();
	const bool bWas = bReady, bScout = Scouting(), bHold = Waiting() || bPaused || bScout || bTitle;      // 標題、戰果報告蓋滿整個畫面：後面的飛機停住
	const auto AheadOnGround = [this]() { const double N = -Air.pos.z - Air.fwd.z * 900, E = Air.pos.x + Air.fwd.x * 900; return azrw::fx::P3{N, E, GroundAt(N, E) + 1}; };
	if (double Size = 0; bReady && !bWas && Boom && FParse::Value(FCommandLine::Get(), TEXT("AzrBoomTest="), Size)) Boom->Sim.Explosion(AheadOnGround(), Size);      // 測試用：起飛時正前方 900 m 的地面炸一次，和網頁版並排
	static const double Every = [] { double V = 0; FParse::Value(FCommandLine::Get(), TEXT("AzrBoomEvery="), V); return V; }();      // 測試用：每隔幾秒在正前方 900 m 的地面再炸一次（大小照 -AzrBoomTest，沒寫就 2.7），量連續爆炸的負擔
	if (Every > 0 && bReady && !bPaused && Boom && (BoomClock += FMath::Min(double(DeltaSeconds), 0.05)) >= Every) { BoomClock = 0; double Size = 2.7; FParse::Value(FCommandLine::Get(), TEXT("AzrBoomTest="), Size); Boom->Sim.Explosion(AheadOnGround(), Size); }
	if (bReady && !bWas) SkipAhead(); if (bScout && bReady) Revive = FMath::Max(Revive, .6);
	static const double Most = [] { double V = 0.1; FParse::Value(FCommandLine::Get(), TEXT("AzrTestStep="), V); return V; }();      // 一格最多走 0.1 秒（10 張以上都是正常速度），裡面照樣拆成 1/60 秒一步一步算；停頓更久的不補【提案，協調者 12-30 選的；網頁版是 .05，20 張以下會變慢動作】
	// -AzrTestStep：雲端一格算好幾秒，要快轉看整朵蕈狀雲就讓一格跨大一點
	const double Slow = bHold ? 1.0 : Combat.Slow(DeltaSeconds), Dt = FMath::Min(double(DeltaSeconds), Most) * Slow;      // 卡頓後不往前跳（網頁版 main.ts:2226）
	const bool bStopAll = Combat.Cheat.freezeAll; const double FxDt = bHold || bStopAll ? 0.0 : Dt;      // 作弊「停止所有物件」：雲、海、時刻、煙火都停，只有自己的飛機照飛（main.ts:2446、GameView.ts:591）
	if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->SetWorldPaused(bPaused || bStopAll);
	if (const double Rate = bHold || bStopAll || !bAutoHour ? 0.0 : ClockRate; Rate != ClockNow) if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) { Dir->SetParam(azrw::P::TimeRate, Rate); ClockNow = Rate; }      // 等開場、暫停時時間也停
	if (!bHold) FlySeconds += Dt; if (!bHold && !bStopAll && bAutoWeather && FlySeconds >= WeatherNext) if (const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); Dir && !Dir->IsTransitioning()) ChangeWeather((Dir->Target().I(azrw::P::WeatherType) + FMath::RandRange(1, 5)) % 6);
	if (!bHold)
	{
		if (DeadFor >= 0) { DeadFor += Dt; if (DeadFor >= DeadWait()) Respawn(false); } else Acc += Dt;      // 停 5 秒看爆炸，最後 1 秒變黑【提案】：網頁版墜毀後也是先安靜 5 秒，再變黑進結算，沒有重飛可以照抄
		if (DeadFor >= 0) for (DeadAcc += Dt; DeadAcc >= SimStep; DeadAcc -= SimStep) Combat.Step(SimStep, Air, LastInput, 0, true);      // 墜毀後飛彈和標靶照走
		{ const azrcpu::FScope Cpu2(azrcpu::Steps); const double At0 = FPlatformTime::Seconds(); int32 N = 0; while (Acc > SimStep + 5e-4) { Acc -= SimStep; N++; if (!SimOnce()) break; } StepsRun = N; StepsMs = (FPlatformTime::Seconds() - At0) * 1000; }      // 留 0.5 毫秒的餘地：固定 60 張時每格時間有極小誤差，不留就會多算一步，又變回晚 1/60 秒
	}
	if (Combat.InBattle() && Combat.Over()) { MissionOver(); return; }
	// 測試用（-AzrTestAgain=次數）：戰果報告看 -AzrTestAgainSee= 秒（預設 5）後按「再次出擊」，打滿次數就關掉；每次印記憶體，看重打會不會越吃越多
	static int32 AgainLeft = [] { int32 V = -1; FParse::Value(FCommandLine::Get(), TEXT("AzrTestAgain="), V); return V; }(); static double AgainWait = 0; static const double AgainSee = [] { double V = 5; FParse::Value(FCommandLine::Get(), TEXT("AzrTestAgainSee="), V); return V; }();
	if (AgainLeft >= 0 && bTitle && bReady && Menu->Page() == EAzrPage::Debrief && (AgainWait += FMath::Min(double(DeltaSeconds), .5)) > AgainSee)
	{
		AgainWait = 0; UE_LOG(LogTemp, Display, TEXT("測試：戰果報告看完，記憶體 %.2f GB，還要再打 %d 次；背後的飛機飛了 %.1f 秒、高 %.0f m、墜毀 %.1f"), FPlatformMemory::GetStats().UsedPhysical / 1073741824.0, AgainLeft, FlySeconds, Air.pos.y, DeadFor);
		if (AgainLeft-- > 0)
		{
			static TArray<FString> Next = [] { TArray<FString> V; FString A; if (FParse::Value(FCommandLine::Get(), TEXT("AzrTestNext="), A, false)) A.ParseIntoArray(V, TEXT(",")); return V; }();      // -AzrTestNext=D03M,D02,D01：每次換一關，看換關時舊地圖有沒有收乾淨
			Fight = EAzrFight::Battle; if (Next.Num() > 0) { Combat.Plan.Mission = Next[0]; Next.RemoveAt(0); } Launch();
		} else FPlatformMisc::RequestExit(false);
		return;
	}
	Rumble(!bHold && !Combat.InCine()); FadeIn(DeltaSeconds); FadeDead(bHold ? 0.0 : Dt); WatchFrames(DeltaSeconds);
	const double T = FMath::Min(Path.End(), Path.End() - SimStep + Acc); const azrw::plane::PlaneState S = Path.At(T); azr::AircraftState Now = Air; Now.pos = azrjet::W(S.pos); Now.fwd = azrjet::W(S.camFwd); Now.up = azrjet::W(S.camUp);
	static TAutoConsoleVariable<float> CVarView(TEXT("azr.ViewFov"), 62.f, TEXT("平飛的直向視角（度）。62＝網頁版，導演 2027-01-02「改成一樣62度」，取代 12-29 的 30")); Chase.viewFov = FMath::Clamp(double(CVarView.GetValueOnGameThread()), 15.0, 90.0);
	Chase.confine = Combat.InStage3() ? &FAzrStage3World::KeepCamera : nullptr;      // 第三關隧道：鏡頭不推到山頂
	azr::CameraOut C = Chase.Update(bHold ? 0.0 : Dt / Slow, Now, Def, Common, CamDef, LookX, LookY, [this](double X, double Z) { return GroundAt(-Z, X); }, Combat.TrackPoint(), Combat.Tracking());
	const double Frac = FMath::Min(1.0, (DeadFor >= 0 ? DeadAcc : Acc) / SimStep); const bool bCine = Combat.CineCamera(Frac, LastView.Y > 0 ? double(LastView.X) / LastView.Y : 16 / 9., C);      // 演出：換成演出的鏡頭
	if (const bool bTurn = bCine != bWasCine, bCut = Combat.CineCut(); bTurn || bCut) { bWasCine = bCine; if (bCine || !Combat.CineHome()) if (APlayerController* PC = Cast<APlayerController>(GetController()); PC && PC->PlayerCameraManager) PC->PlayerCameraManager->SetGameCameraCutThisFrame(); if (bTurn && Overlay.IsValid()) Overlay->SetVisibility(bCine ? EVisibility::Collapsed : EVisibility::HitTestInvisible); }
	bool bHome = false; if (azr3::Vector3 To; Combat.CineAhead(To, bHome)) { const azrw::plane::V3 W = azrjet::N(azr::V3(To.x, To.y, To.z)); AzrCloudPassAhead(FVector(W.x, W.y, W.z) * 100.0, bHome); }      // 快要切鏡頭：那邊的遠雲先慢慢畫好
	const bool bNose = Chase.noseView && !bCine; const azr::Q4& Q = C.quat; auto Rot = [&Q](double X, double Y, double Z) {      // 四元數轉向量
		const double Tx = 2 * (Q.y * Z - Q.z * Y), Ty = 2 * (Q.z * X - Q.x * Z), Tz = 2 * (Q.x * Y - Q.y * X);
		return azrjet::N(azr::V3(X + Q.w * Tx + Q.y * Tz - Q.z * Ty, Y + Q.w * Ty + Q.z * Tx - Q.x * Tz, Z + Q.w * Tz + Q.x * Ty - Q.y * Tx)); };
	azrw::plane::V3 F = Rot(0, 0, -1), U = Rot(0, 1, 0), P = azrjet::N(C.pos); if (DeadFor >= 0 && !bCine) CrashView(P, F, U);
	FRotator R = FRotationMatrix::MakeFromXZ(FVector(F.x, F.y, F.z), FVector(U.x, U.y, U.z)).Rotator();
	static const float TestFov = [] { float V = 62.f; FParse::Value(FCommandLine::Get(), TEXT("AzrTestFov="), V); return V; }();
	const FVector AnzuEye = [] { TArray<FString> W; CVarAnzuEye.GetValueOnGameThread().ParseIntoArray(W, TEXT(",")); return W.Num() > 2 ? FVector(FCString::Atod(*W[0]), FCString::Atod(*W[1]), FCString::Atod(*W[2])) : FVector(0); }();
	const TArray<double> AnzuSee = [] { TArray<FString> W; CVarAnzuEye.GetValueOnGameThread().ParseIntoArray(W, TEXT(",")); TArray<double> V; for (int32 I = 3; I < W.Num(); I++) V.Add(FCString::Atod(*W[I])); return V; }();
	const FVector HasturEye = [] { static const FString Arg = [] { FString V; FParse::Value(FCommandLine::Get(), TEXT("AzrHasturEye="), V, false); return V; }(); const FString Now = CVarHasturEye.GetValueOnGameThread(); TArray<FString> W; (Now.IsEmpty() ? Arg : Now).ParseIntoArray(W, TEXT(",")); return W.Num() > 2 ? FVector(FCString::Atod(*W[0]), FCString::Atod(*W[1]), FCString::Atod(*W[2])) : FVector(0); }();
	FVector HasturAt, HasturFwd; const bool bHasturEye = bReady && !HasturEye.IsZero() && Combat.HasturDrawn(HasturAt, HasturFwd);      // 測試用：鏡頭掛在 Hastur 旁邊（前、右、上，公尺）
	const FVector TyrantEye = [this]
	{
		TArray<FString> W; CVarTyrantEye.GetValueOnGameThread().ParseIntoArray(W, TEXT(",")); auto At = [&](int32 I) { return FVector(FCString::Atod(*W[I]), FCString::Atod(*W[I + 1]), FCString::Atod(*W[I + 2])); }; if (W.Num() < 3) return FVector(0); if (W.Num() < 8) return At(0);
		int32 K = 0; const int32 Keys = W.Num() / 4; while (K < Keys - 2 && TestAt >= FCString::Atod(*W[K * 4 + 4])) K++;      // 秒,前,右,上 一組一組：鏡頭照時間走過去
		auto Tm = [&](int32 I) { return FCString::Atod(*W[FMath::Clamp(I, 0, Keys - 1) * 4]); }; auto Pt = [&](int32 I) { return At(FMath::Clamp(I, 0, Keys - 1) * 4 + 1); }; auto Go = [&](int32 I) { return (Pt(I + 1) - Pt(I - 1)) / FMath::Max(Tm(I + 1) - Tm(I - 1), .01); };
		const double Dur = FMath::Max(Tm(K + 1) - Tm(K), .01), X = FMath::Clamp((TestAt - Tm(K)) / Dur, 0.0, 1.0); return FMath::CubicInterp(Pt(K), Go(K) * Dur, Pt(K + 1), Go(K + 1) * Dur, X);
	}();
	FVector TyrantAt, TyrantFwd; const bool bTyrantEye = bReady && !TyrantEye.IsZero() && Combat.TyrantDrawn(TyrantAt, TyrantFwd);
	if (bTyrantEye) { static FVector Last(0); FVector Go = TyrantAt - Last; Last = TyrantAt; if (Go.Size() < 200) TyrantAt += Go; const FVector Eye = TyrantAt + FRotator(0, TyrantFwd.Rotation().Yaw, 0).RotateVector(TyrantEye); P = {Eye.X, Eye.Y, Eye.Z}; R = (TyrantAt - Eye).Rotation(); const FVector Fe = R.Vector(); F = {Fe.X, Fe.Y, Fe.Z}; U = {0, 0, 1}; }
	if (bHasturEye)
	{
		static FVector Eye, At;
		if (TestAt < CVarHasturStop.GetValueOnGameThread()) { At = HasturAt; Eye = HasturAt + FRotator(0, HasturFwd.Rotation().Yaw, 0).RotateVector(HasturEye); }
		P = {Eye.X, Eye.Y, Eye.Z}; R = (At - Eye).Rotation(); const FVector Fe = R.Vector(); F = {Fe.X, Fe.Y, Fe.Z}; U = {0, 0, 1}; }
	const auto* Boss = Combat.Boss(); const bool bAnzuEye = bReady && Boss && !AnzuEye.IsZero();      // 測試用：鏡頭掛在 ANZU 旁邊（前、右、上，公尺），只跟它的航向
	if (bAnzuEye) { const FVector At(-Boss->pos.z, Boss->pos.x, Boss->pos.y); const auto& Face = AnzuSee.Num() > 3 ? Boss->beam.dir : Boss->fwd; const double Yaw = FMath::RadiansToDegrees(FMath::Atan2(Face.x, -Face.z)); FVector Eye = At + FRotator(0, Yaw, 0).RotateVector(AnzuEye); Eye.Z = FMath::Max(Eye.Z, 40.0); P = {Eye.X, Eye.Y, Eye.Z}; R = (At + (AnzuSee.Num() > 2 ? FRotator(0, Yaw, 0).RotateVector(FVector(AnzuSee[0], AnzuSee[1], AnzuSee[2])) : FVector(0)) - Eye).Rotation(); const FVector Fe = R.Vector(); F = {Fe.X, Fe.Y, Fe.Z}; U = {0, 0, 1}; }
	if (bTestEye && bReady)      // 測試用（-AzrTestEye）：鏡頭停在引爆那一刻的位置、對著爆心，飛機照飛但不畫；核爆每一版從同一個地方比
	{
		static const double Turn = [] { double V = 0; FParse::Value(FCommandLine::Get(), TEXT("AzrTestNukeDeg="), V); return V; }();
		if (!TestEyeAt) TestEyeAt = FTransform(FRotator(TestFov < 45 ? 0 : -3, FVector(S.fwd.x, S.fwd.y, S.fwd.z).Rotation().Yaw + Turn, 0), FVector(P.x, P.y, P.z)); const FVector At = TestEyeAt->GetLocation();
		P = {At.X, At.Y, At.Z}; R = TestEyeAt->Rotator(); const FVector Fe = R.RotateVector(FVector::ForwardVector); F = {Fe.X, Fe.Y, Fe.Z}; U = {0, 0, 1};
	}
	bool bLook = false; if (FVector Te; bReady) if (FRotator Tr; Combat.TestLook(Te, Tr)) { bLook = true; P = {Te.X, Te.Y, Te.Z}; R = Tr; const FVector Fe = Tr.Vector(); F = {Fe.X, Fe.Y, Fe.Z}; const FVector Ue = FRotationMatrix(Tr).GetScaledAxis(EAxis::Z); U = {Ue.X, Ue.Y, Ue.Z}; }      // 測試用（azr.TestGround）
	static bool bLooked = false; if (bLook != bLooked) { bLooked = bLook; bHud = !bLook; if (Overlay.IsValid()) Overlay->SetVisibility(bLook ? EVisibility::Collapsed : EVisibility::HitTestInvisible); if (APlayerController* PC = Cast<APlayerController>(GetController()); PC && PC->PlayerCameraManager) PC->PlayerCameraManager->SetGameCameraCutThisFrame(); }
	bool bJetEye = false; { TArray<FString> W; CVarJetEye.GetValueOnGameThread().ParseIntoArray(W, TEXT(",")); if (bReady && W.Num() > 2) { bJetEye = true; const FQuat Mine = FRotationMatrix::MakeFromXZ(FVector(S.fwd.x, S.fwd.y, S.fwd.z), FVector(S.up.x, S.up.y, S.up.z)).ToQuat(); const FVector At(S.pos.x, S.pos.y, S.pos.z), Eye = At + Mine.RotateVector(FVector(FCString::Atod(*W[0]), FCString::Atod(*W[1]), FCString::Atod(*W[2]))), Ue = Mine.GetUpVector(); P = {Eye.X, Eye.Y, Eye.Z}; R = FRotationMatrix::MakeFromXZ(At - Eye, Ue).Rotator(); const FVector Fe = R.Vector(); F = {Fe.X, Fe.Y, Fe.Z}; U = {Ue.X, Ue.Y, Ue.Z}; } }
	VerticalFovDeg = bTestEye || bAnzuEye || bJetEye || bHasturEye || bTyrantEye || bLook ? TestFov : float(C.fovDeg);      // 加速、後燃器、High-G 時變寬，同網頁版
	Now.vel = Air.vel; Now.right = azr::V3(Now.fwd.y * Now.up.z - Now.fwd.z * Now.up.y, Now.fwd.z * Now.up.x - Now.fwd.x * Now.up.z, Now.fwd.x * Now.up.y - Now.fwd.y * Now.up.x); { const azrcpu::FScope Cpu2(azrcpu::HudList); DrawFlightHud(Now, C, bHold ? 0.0 : Dt, Frac); }
	{ const azrcpu::FScope Cpu2(azrcpu::Sound); Combat.Hear(!bHold && DeadFor < 0); if (Sound) Sound->Fly(Air, Def, !bHold, bPullUp); }
	RollDeg = R.Roll; Teleport(P.x, P.y, P.z, R.Yaw, R.Pitch); FeelLog(DeltaSeconds, Dt, S, C);
	if (const azrcpu::FScope Cpu2(azrcpu::Lines); Overlay.IsValid()) { if (bTestEye || FAzrCombat::CleanShot()) Overlay->SetVisibility(EVisibility::Collapsed);      /* 固定鏡頭：風線是飛機加速的效果，不畫 */ const FVector Vel(-Air.vel.z, Air.vel.x, Air.vel.y), Fw(F.x, F.y, F.z), Up(U.x, U.y, U.z); Overlay->Fly(Air, Def, FVector(Vel | (Up ^ Fw), Vel | Up, Vel | Fw), FMath::Tan(FMath::DegreesToRadians(VerticalFovDeg / 2)), bHold ? 0.0 : Dt); }
	Drone.vx = -Air.vel.z; Drone.vy = Air.vel.x; Drone.vz = Air.vel.y;      // 左上角的速度顯示用
	if (Jet)
	{
		Jet->SetNose(bNose); Jet->SetActorHiddenInGame(DeadFor >= 0 || (bTestEye && bReady)); const bool bBoom = Jet->TakeBoom();      // 白氣和震波；聲音、手把、鏡頭在 SonicBoom()
		Jet->Apply(S);
		AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
		if (const azrcpu::FScope Cpu2(azrcpu::JetFx); true) Jet->UpdateFx(Path, T, FVector(P.x, P.y, P.z) * 100, azrw::plane::NightAt(Dir ? Dir->SunElevationDeg() : 30.0));
		if (Boom)
		{
			azrw::fx::Sim& X = Boom->Sim; const azrw::fx::P3 Me{S.pos.x, S.pos.y, S.pos.z}; X.followP = Me; if (bBoom) X.BoomWave(Me, 1.5);
			if (const double Hurt = 100 * (1 - Hull); !bHold && DeadFor < 0 && Hurt >= 45)      // 受損冒煙：GameView.ts，每秒 60 次各抽一次
				for (SmokeAcc += FxDt * 60; SmokeAcc >= 1; SmokeAcc--) if (FMath::FRand() < (Hurt >= 75 ? .9 : .45)) { const azrw::plane::V3 Rg = azrw::plane::Cross(S.up, S.fwd); X.DamageSmoke({S.pos.x - S.fwd.x * 6.97 - Rg.x * 1.434 - S.up.x * .33, S.pos.y - S.fwd.y * 6.97 - Rg.y * 1.434 - S.up.y * .33, S.pos.z - S.fwd.z * 6.97 - Rg.z * 1.434 - S.up.z * .33}, Hurt >= 75); }
			const FVector Eye(P.x, P.y, P.z); Combat.ViewDir(azrjet::W(F)); { const FVector Fw(F.x, F.y, F.z), Uw(U.x, U.y, U.z); Combat.Ears(FVector::CrossProduct(Uw, Fw).GetSafeNormal()); } Combat.bHideMe = bNose || bTestEye || bLook; if (LastView.Y > 0) Combat.MPerPx = 2 * FMath::Tan(FMath::DegreesToRadians(VerticalFovDeg / 2.0)) / LastView.Y; if (bReady) Combat.Draw(Frac, Eye, FxDt, azrw::plane::NightAt(Dir ? Dir->SunElevationDeg() : 30.0)); else Combat.Warm(Eye * 100, FVector(F.x, F.y, F.z));
			Boom->Draw(FxDt, FVector(P.x, P.y, P.z), R, VerticalFovDeg, Dir ? Dir->DisplayWhite() : 1.0, bNose);
		}
	}
}
