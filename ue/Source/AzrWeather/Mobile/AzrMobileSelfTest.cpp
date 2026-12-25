// 見 AzrMobileSelfTest.h。走真的觸控事件（Slate 的 ProcessTouch…），不動作業系統的滑鼠。
#include "AzrMobileSelfTest.h"

#include "AzrMobileGameMode.h"
#include "Containers/Ticker.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Framework/Application/SlateApplication.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformMisc.h"
#include "Input/Events.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "PipelineStateCache.h"
#include "RHI.h"
#include "UnrealClient.h"
#include "Widgets/SWindow.h"
#include "Widgets/Text/STextBlock.h"
#if WITH_EDITOR
#include "ShaderCompiler.h"
#endif

DEFINE_LOG_CATEGORY_STATIC(LogAzrMobileTest, Log, All);
#define AZR_SAY(Fmt, ...) SayLine(FString::Printf(Fmt, ##__VA_ARGS__))

namespace
{
	// 正式版（Shipping）沒有記錄檔，結果另外寫一份到輸出資料夾
	FString OutFile;
	void SayLine(const FString& L)
	{
		UE_LOG(LogAzrMobileTest, Display, TEXT("%s"), *L);
		if (!OutFile.IsEmpty()) FFileHelper::SaveStringToFile(L + LINE_TERMINATOR, *OutFile, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM, &IFileManager::Get(), FILEWRITE_Append);
	}
	struct FMobileTest
	{
		TWeakObjectPtr<AAzrMobileGameMode> Game;
		FString Dir;
		struct FStep { double Wait; TFunction<void()> Do; TFunction<bool()> Until; };
		TArray<FStep> Steps;
		int32 Step0 = 0, At = 0, Frames = 0, Bad = 0;
		double Left = 0, Secs = 0, Worst = 0;
		FVector2D Finger[2] = {FVector2D::ZeroVector, FVector2D::ZeroVector};
		double WaitT = 0, QuietT = 0;      // 等著色器用
		double X0 = 0, Y0 = 0, Z0 = 0, H0 = 0;

		AAzrMobileGameMode* G() const { return Game.Get(); }
		TSharedPtr<SWindow> Window() const { return GEngine && GEngine->GameViewport ? GEngine->GameViewport->GetWindow() : nullptr; }

		void Check(const TCHAR* What, bool bOk, const FString& Detail)
		{
			if (!bOk) Bad++;
			AZR_SAY(TEXT("[走查] %s %s：%s"), bOk ? TEXT("通過") : TEXT("沒過"), What, *Detail);
		}
		/** 找看得見的元件：Text 有給＝文字開頭相同的字塊；沒給＝型別名稱相同 */
		static void Visit(const TSharedRef<SWidget>& W, TFunctionRef<void(const TSharedRef<SWidget>&)> F)
		{
			if (!W->GetVisibility().IsVisible()) return;
			F(W);
			if (FChildren* C = W->GetChildren()) for (int32 I = 0; I < C->Num(); I++) Visit(C->GetChildAt(I), F);
		}
		bool Find(const TCHAR* Text, const TCHAR* Type, FSlateRect& Out) const
		{
			bool bHit = false; const TSharedPtr<SWindow> Win = Window(); if (!Win) return false;
			Visit(Win.ToSharedRef(), [&](const TSharedRef<SWidget>& W)
			{
				if (bHit || W->GetTypeAsString() != Type) return;
				if (Text && !StaticCastSharedRef<STextBlock>(W)->GetText().ToString().StartsWith(Text)) return;
				Out = W->GetTickSpaceGeometry().GetLayoutBoundingRect(); bHit = true;
			});
			return bHit;
		}
		FPointerEvent Event(int32 Id, const FVector2D& P, const FVector2D& Last) const { return FPointerEvent(uint32(0), uint32(Id), P, Last, 1.f, true, false, false, FModifierKeysState()); }
		void Down(int32 Id, const FVector2D& P) { Finger[Id] = P; const TSharedPtr<SWindow> W = Window(); FSlateApplication::Get().ProcessTouchStartedEvent(W ? W->GetNativeWindow() : nullptr, Event(Id, P, P)); }
		void MoveTo(int32 Id, const FVector2D& P) { FSlateApplication::Get().ProcessTouchMovedEvent(Event(Id, P, Finger[Id])); Finger[Id] = P; }
		void Up(int32 Id) { FSlateApplication::Get().ProcessTouchEndedEvent(Event(Id, Finger[Id], Finger[Id])); }

		void Add(double Wait, TFunction<void()> Do) { Steps.Add({Wait, MoveTemp(Do), nullptr}); }
		/** 還有幾個著色器沒編好。沒編好的材質畫不出來（雲會整片不見）、張數也不準，所以拍圖和量張數都要先等它歸零 */
		static int32 Compiling()
		{
			int32 N = int32(PipelineStateCache::NumActivePrecacheRequests());
#if WITH_EDITOR
			if (GShaderCompilingManager) N += GShaderCompilingManager->GetNumRemainingJobs();
#endif
			return N;
		}
		/** 等到連續 3 秒沒有東西在編；最多等 15 分鐘，等不到就記成沒過 */
		void Ready(const TCHAR* Name)
		{
			Steps.Add({0.1, [this]() { WaitT = QuietT = 0; }, nullptr});
			Steps.Add({0.05, [this, Name]() { Check(TEXT("著色器編完"), WaitT < 900, FString::Printf(TEXT("%s：等了 %.0f 秒，還剩 %d 個"), Name, WaitT, Compiling())); }, [this]() { return QuietT > 3 || WaitT >= 900; }});
		}
		void Key(const FKey& K, bool bDown)
		{
			const FKeyEvent E(K, FModifierKeysState(), 0, false, 0, 0);
			if (bDown) FSlateApplication::Get().ProcessKeyDownEvent(E); else FSlateApplication::Get().ProcessKeyUpEvent(E);
		}
		/** 按住一個鍵幾秒再放開 */
		void Hold(const FKey& K, double Sec, TFunction<void()> After) { Add(0.2, [this, K]() { Mark(); Key(K, true); }); Add(Sec, []() {}); Add(0.05, [this, K, After]() { After(); Key(K, false); }); }
		void Press(const TCHAR* Label) { FSlateRect R; if (Find(Label, TEXT("STextBlock"), R)) Down(0, FVector2D((R.Left + R.Right) / 2, (R.Top + R.Bottom) / 2)); else Check(Label, false, TEXT("畫面上找不到這顆按鈕")); }
		void Tap(const TCHAR* Label, double Wait) { Add(0.15, [this, Label]() { Press(Label); }); Add(Wait, [this]() { Up(0); }); }
		void Shot(const TCHAR* Name) { Add(1.5, [this, Name]() { FScreenshotRequest::RequestScreenshot(FPaths::Combine(Dir, FString(Name) + TEXT(".png")), true, false); }); }
		void Fps(const TCHAR* Name, double Sec)
		{
			Add(Sec, [this]() { Frames = 0; Secs = Worst = 0; });
			Add(0.05, [this, Name]() { AZR_SAY(TEXT("[走查] 每秒張數 %s：平均 %.1f、最慢一格 %.0f ms（%d 格）"), Name, Secs > 0 ? Frames / Secs : 0.0, Worst * 1000.0, Frames); });
		}
		void Layout()
		{
			const TSharedPtr<SWindow> Win = Window(); if (!Win) return;
			const FSlateRect V = Win->GetClientRectInScreen(); TArray<TPair<FString, FSlateRect>> L;
			Visit(Win.ToSharedRef(), [&](const TSharedRef<SWidget>& W)
			{
				if (W->GetTypeAsString() != TEXT("STextBlock")) return;
				const FString T = StaticCastSharedRef<STextBlock>(W)->GetText().ToString(); if (!T.IsEmpty()) L.Emplace(T.Replace(TEXT("\n"), TEXT(" ")), W->GetTickSpaceGeometry().GetLayoutBoundingRect());
			});
			int32 Out = 0, Over = 0;
			for (int32 I = 0; I < L.Num(); I++)
			{
				const FSlateRect& R = L[I].Value; const bool bIn = R.Left >= V.Left - 1 && R.Right <= V.Right + 1 && R.Top >= V.Top - 1 && R.Bottom <= V.Bottom + 1; Out += bIn ? 0 : 1;
				AZR_SAY(TEXT("[走查] 字「%s」 %.0f,%.0f － %.0f,%.0f%s"), *L[I].Key, R.Left - V.Left, R.Top - V.Top, R.Right - V.Left, R.Bottom - V.Top, bIn ? TEXT("") : TEXT("　超出畫面"));
				for (int32 J = 0; J < I; J++) if (FSlateRect::DoRectanglesIntersect(R, L[J].Value)) { Over++; AZR_SAY(TEXT("[走查] 「%s」和「%s」重疊"), *L[I].Key, *L[J].Key); }
			}
			Check(TEXT("排版"), Out == 0 && Over == 0, FString::Printf(TEXT("%d 個字塊、超出 %d、重疊 %d；視窗 %.0f×%.0f"), L.Num(), Out, Over, V.Right - V.Left, V.Bottom - V.Top));
		}
		void Mark() { if (const AAzrMobileGameMode* M = G()) { X0 = M->Drone.x; Y0 = M->Drone.y; Z0 = M->Drone.z; H0 = M->Drone.heading; Step0 = int32(M->Drone.step); } }

		void Build()
		{
			AAzrMobileGameMode* M = G(); const double Hour0 = M->HourNow;
			AZR_SAY(TEXT("[走查] 開始；渲染 %s／%s，時間 %.2f"), GDynamicRHI ? GDynamicRHI->GetName() : TEXT("無"), *LexToString(GMaxRHIShaderPlatform), Hour0);
			Add(6, []() {}); Add(0.1, [this]() { Layout(); });
			Tap(TEXT("正午"), 12); Ready(TEXT("正午晴")); Add(0.05, [this]() { Check(TEXT("正午"), FMath::Abs(G()->HourNow - 12.0) < 0.05, FString::Printf(TEXT("時間 %.2f"), G()->HourNow)); });
			Fps(TEXT("正午晴"), 5); Shot(TEXT("day"));
			// 右半邊拖＝轉視角
			Add(0.1, [this]() { Mark(); const FSlateRect V = Window()->GetClientRectInScreen(); Down(1, FVector2D(FMath::Lerp(V.Left, V.Right, 0.60f), FMath::Lerp(V.Top, V.Bottom, 0.30f))); });
			for (int32 I = 0; I < 6; I++) Add(0.05, [this]() { MoveTo(1, Finger[1] + FVector2D(12, 0)); });
			Add(0.5, [this]() { Up(1); }); Add(0.05, [this]() { Check(TEXT("拖畫面轉視角"), FMath::Abs(G()->Drone.heading - H0) > 0.005, FString::Printf(TEXT("方向變了 %.3f 弧度"), G()->Drone.heading - H0)); });
			// 左半邊按住往上推＝往前飛
			Add(0.1, [this]() { Mark(); const FSlateRect V = Window()->GetClientRectInScreen(); Down(0, FVector2D(FMath::Lerp(V.Left, V.Right, 0.15f), FMath::Lerp(V.Top, V.Bottom, 0.50f))); });
			Add(3.0, [this]() { MoveTo(0, Finger[0] + FVector2D(0, -90)); });
			Add(1.0, [this]() { const double D = FMath::Sqrt(FMath::Square(G()->Drone.x - X0) + FMath::Square(G()->Drone.y - Y0)); Check(TEXT("搖桿往前"), D > 1.0, FString::Printf(TEXT("水平移動 %.0f 公尺，搖桿 %.2f,%.2f"), D, G()->Stick.x, G()->Stick.y)); Up(0); });
			Add(1.5, [this]() { Check(TEXT("搖桿放開"), !G()->Stick.on, TEXT("放開後回到中間")); });
			Add(3.0, [this]() { Mark(); Press(TEXT("升")); }); Add(1.5, [this]() { Check(TEXT("升"), G()->Drone.z > Z0 + 1.0, FString::Printf(TEXT("高度變了 %.0f 公尺"), G()->Drone.z - Z0)); Up(0); });
			Add(3.0, [this]() { Mark(); Press(TEXT("降")); }); Add(1.5, [this]() { Check(TEXT("降"), G()->Drone.z < Z0 - 1.0, FString::Printf(TEXT("高度變了 %.0f 公尺"), G()->Drone.z - Z0)); Up(0); });
			Add(0.05, [this]() { X0 = G()->Drone.step; }); Tap(TEXT("速度"), 0.5); Add(0.05, [this]() { Check(TEXT("速度"), G()->Drone.step != int32(X0), FString::Printf(TEXT("第 %d 檔 → 第 %d 檔"), int32(X0), int32(G()->Drone.step))); });
			// 時間滑桿：按在三成的地方，拖到七成
			Add(0.2, [this]() { FSlateRect R; if (Find(nullptr, TEXT("SSlider"), R)) Down(0, FVector2D(FMath::Lerp(R.Left, R.Right, 0.3f), (R.Top + R.Bottom) / 2)); else Check(TEXT("時間滑桿"), false, TEXT("找不到")); });
			Add(0.3, [this]() { X0 = G()->HourNow; FSlateRect R; if (Find(nullptr, TEXT("SSlider"), R)) MoveTo(0, FVector2D(FMath::Lerp(R.Left, R.Right, 0.7f), (R.Top + R.Bottom) / 2)); });
			Add(0.3, [this]() { Check(TEXT("時間滑桿"), FMath::Abs(G()->HourNow - X0) > 1.0, FString::Printf(TEXT("%.2f 時 → %.2f 時"), X0, G()->HourNow)); Up(0); });
			Tap(TEXT("日落"), 14); Add(0.05, [this]() { Check(TEXT("日落"), FMath::Abs(G()->HourNow - 17.75) < 0.05, FString::Printf(TEXT("時間 %.2f"), G()->HourNow)); });
			Ready(TEXT("日落晴")); Fps(TEXT("日落晴"), 5); Shot(TEXT("sunset"));
			Tap(TEXT("正午"), 1); Tap(TEXT("雨"), 16); Add(0.05, [this]() { Check(TEXT("雨"), G()->WeatherLabel(G()->WeatherIndex) == TEXT("雨"), G()->WeatherLabel(G()->WeatherIndex)); });
			Ready(TEXT("正午雨")); Fps(TEXT("正午雨"), 5); Shot(TEXT("rain"));
			Tap(TEXT("收起"), 1); Shot(TEXT("hidden")); Tap(TEXT("顯示"), 1); Tap(TEXT("晴"), 1);
			Add(0.1, [this]() { AZR_SAY(TEXT("[走查] 結束：%d 項沒過"), Bad); FPlatformMisc::RequestExit(false); });
		}
		/** 短測（再加 -AzrMobileShort）：正午量兩次 GPU 各項時間（寫進記錄檔）、按「雨」等 15 秒以上再拍。只量，不改畫質設定 */
		void BuildShort()
		{
			auto Exec = [this](const TCHAR* C) { if (GEngine && G()) GEngine->Exec(G()->GetWorld(), C); };
			Add(6, []() {}); Tap(TEXT("正午"), 14); Ready(TEXT("正午晴"));
			Add(0.1, [Exec]() { Exec(TEXT("r.ProfileGPU.ShowUI 0")); Exec(TEXT("r.ScreenPercentage")); });
			Fps(TEXT("正午晴"), 5); Shot(TEXT("day"));
			for (int32 I = 0; I < 2; I++) Add(3, [Exec, I]() { AZR_SAY(TEXT("[走查] ProfileGPU 第 %d 次"), I + 1); Exec(TEXT("ProfileGPU")); });
			Tap(TEXT("雨"), 17); Add(0.05, [this]() { Check(TEXT("雨"), G()->WeatherLabel(G()->WeatherIndex) == TEXT("雨"), TEXT("按下後 17 秒")); }); Shot(TEXT("rain17"));
			Add(15, []() {}); Shot(TEXT("rain35"));
			Add(0.1, [this]() { AZR_SAY(TEXT("[走查] 結束：%d 項沒過"), Bad); FPlatformMisc::RequestExit(false); });
		}
		/** 電腦版（鍵盤滑鼠）：操作各試一次、各時刻天氣拍圖，並量三種解析度的張數。只量，不替人改設定（最後回到 100%） */
		void BuildPc()
		{
			AZR_SAY(TEXT("[走查] 電腦版開始；渲染 %s／%s，視窗 %s"), GDynamicRHI ? GDynamicRHI->GetName() : TEXT("無"), *LexToString(GMaxRHIShaderPlatform), GEngine->GameViewport ? *GEngine->GameViewport->Viewport->GetSizeXY().ToString() : TEXT("?"));
			Add(3, []() {}); Add(0.1, [this]() { Layout(); }); Ready(TEXT("起點")); Shot(TEXT("start_menu"));
			Add(0.1, [this]() { Mark(); }); Hold(EKeys::W, 3, [this]() { const double D = FMath::Sqrt(FMath::Square(G()->Drone.x - X0) + FMath::Square(G()->Drone.y - Y0)); Check(TEXT("W 往前"), D > 1, FString::Printf(TEXT("移動 %.0f 公尺"), D)); });
			Hold(EKeys::E, 2, [this]() { Check(TEXT("E 上升"), G()->Drone.z > Z0 + 1, FString::Printf(TEXT("高度變了 %.0f 公尺"), G()->Drone.z - Z0)); });
			Hold(EKeys::Right, 1, [this]() { Check(TEXT("右鍵轉視角"), FMath::Abs(G()->Drone.heading - H0) > 0.05, FString::Printf(TEXT("方向變了 %.3f 弧度"), G()->Drone.heading - H0)); });
			Hold(EKeys::V, 0.3, [this]() { Check(TEXT("V 換速度"), G()->Drone.step != Step0, FString::Printf(TEXT("第 %d 檔 → 第 %d 檔"), Step0, int32(G()->Drone.step))); });
			Add(0.1, [this]() { Mark(); const FSlateRect V = Window()->GetClientRectInScreen(); Down(1, FVector2D(FMath::Lerp(V.Left, V.Right, 0.50f), FMath::Lerp(V.Top, V.Bottom, 0.35f))); });
			for (int32 I = 0; I < 6; I++) Add(0.05, [this]() { MoveTo(1, Finger[1] + FVector2D(12, 0)); });
			Add(0.5, [this]() { Up(1); }); Add(0.05, [this]() { Check(TEXT("拖畫面轉視角"), FMath::Abs(G()->Drone.heading - H0) > 0.005, FString::Printf(TEXT("方向變了 %.3f 弧度"), G()->Drone.heading - H0)); });
			struct FLook { const TCHAR* Time; const TCHAR* Weather; const TCHAR* Shot; };
			static const FLook Looks[] = {{TEXT("正午"), TEXT("晴"), TEXT("noon_clear")}, {TEXT("日落"), TEXT("晴"), TEXT("sunset_clear")}, {TEXT("夜晚"), TEXT("晴"), TEXT("night_clear")}, {TEXT("正午"), TEXT("雨"), TEXT("noon_rain")}, {TEXT("正午"), TEXT("陰"), TEXT("noon_overcast")}, {TEXT("正午"), TEXT("多雲"), TEXT("noon_cloudy")}, {TEXT("正午"), TEXT("雷雨"), TEXT("noon_thunder")}, {TEXT("日出"), TEXT("晴"), TEXT("sunrise_clear")}};
			for (const FLook& L : Looks)
			{
				Tap(L.Weather, 1); Tap(L.Time, 20); Ready(L.Shot);
				// 收起選單拍乾淨的畫面，再打開
				Hold(EKeys::Tab, 0.2, []() {}); Add(0.5, [this]() { Check(TEXT("Tab 收起選單"), !G()->bMenu, TEXT("")); }); Add(5, []() {}); Shot(L.Shot);
				for (const EAzrMobileQuality Q : {EAzrMobileQuality::High, EAzrMobileQuality::Mid, EAzrMobileQuality::Low}) { Add(3, [this, Q]() { G()->SetQuality(Q); }); Ready(L.Shot); Fps(Q == EAzrMobileQuality::High ? TEXT("100%") : Q == EAzrMobileQuality::Mid ? TEXT("75%") : TEXT("50%"), 6); }
				Add(1, [this]() { G()->SetQuality(EAzrMobileQuality::High); });
				Hold(EKeys::Tab, 0.2, []() {}); Add(0.5, [this]() { Check(TEXT("Tab 打開選單"), G()->bMenu, TEXT("")); });
			}
			// 峭壁、海島：位置照整合組拍照單 r44_shots.json 的 cliff1、cliff2、isl_low1、isl_high（呎；朝向、仰角是度）
			struct FSpot { const TCHAR* Shot; double N, E, Z, Yaw, Pitch, Hour, VFov; int32 Sky; };      // Sky＝天空樣式選單的第幾個（0＝自動）
			int32 Gold = 0; for (int32 I = 0; I < G()->SkyCount(); I++) if (G()->SkyLabel(I).StartsWith(TEXT("金色日落"))) Gold = I;
			static const int32 SkyGold = Gold;
			static const FSpot Spots[] = {{TEXT("cliff1"), 4921.26, -4921.26, 1640.42, 250, -8, 9, 55, 0}, {TEXT("cliff2"), -8202.1, 8202.1, 820.21, 330, -4, 9, 55, 0}, {TEXT("isl_low1"), 9000, 9000, 1200, 215, -28, 14, 60, 0}, {TEXT("isl_high"), 9000, 9000, 3500, 235, -20, 14, 60, 0},
				{TEXT("cliff_director_1400_3500ft"), 9000, 9000, 3500, 265, -1.3, 14, 11, 0}, {TEXT("day_1612"), -98425, 32808, 400, 335, 17, 16.2, 50, 0}, {TEXT("dusk08_1758"), -40250, 10790, 400, 281, 14, 17.96, 50, SkyGold}};
			Tap(TEXT("晴"), 12); Hold(EKeys::Tab, 0.2, []() {});
			for (const FSpot& P : Spots)
			{
				Add(0.1, [this, &P]() { azrw::DroneState& D = G()->Drone; const int32 Step = int32(D.step); D = azrw::DroneState(); D.step = Step; D.x = P.N * 0.3048; D.y = P.E * 0.3048; D.z = P.Z * 0.3048; D.heading = FMath::DegreesToRadians(P.Yaw); D.pitch = FMath::DegreesToRadians(P.Pitch); G()->TestVFovDeg = P.VFov; G()->PickSky(P.Sky); G()->HourNow = P.Hour; });
				Add(10, []() {}); Ready(P.Shot); Fps(P.Shot, 5); Shot(P.Shot);
			}
			Add(0.1, [this]() { G()->TestVFovDeg = 0; }); Hold(EKeys::Tab, 0.2, []() {}); Add(1, []() {});
			Tap(TEXT("日落後雲海"), 3); Add(0.05, [this]() { Check(TEXT("天空樣式"), FMath::Abs(G()->HourNow - 18.323) < 0.02, FString::Printf(TEXT("時間 %.2f"), G()->HourNow)); });
			Hold(EKeys::Six, 0.2, []() {}); Hold(EKeys::Tab, 0.2, []() {}); Add(6, []() {}); Ready(TEXT("日落後雲海")); Fps(TEXT("日落後雲海 30,000 ft 100%"), 6); Shot(TEXT("sea_dusk_30k")); Hold(EKeys::Tab, 0.2, []() {}); Add(1, []() {});
			Shot(TEXT("end_menu"));
			Add(0.1, [this]() { AZR_SAY(TEXT("[走查] 結束：%d 項沒過"), Bad); FPlatformMisc::RequestExit(false); });
		}
		bool Tick(float Dt)
		{
			if (!Game.IsValid()) return false;
			Frames++; Secs += Dt; Worst = FMath::Max(Worst, double(Dt)); Left -= Dt;
			WaitT += Dt; QuietT = Compiling() == 0 ? QuietT + Dt : 0;
			if (Left > 0) return true;
			if (At >= Steps.Num()) return false;
			const FStep& S = Steps[At]; if (S.Until && !S.Until()) return true;
			At++; Left = S.Wait; S.Do();
			return true;
		}
	};
}

void AzrMobileSelfTestStart(AAzrMobileGameMode* Game)
{
	static bool bOnce = false; FString Dir;
	if (bOnce || !Game || !FParse::Value(FCommandLine::Get(), TEXT("AzrMobileTest="), Dir)) return;
	bOnce = true; OutFile = FPaths::Combine(Dir, TEXT("result.txt"));
	const TSharedRef<FMobileTest> T = MakeShared<FMobileTest>(); T->Game = Game; T->Dir = Dir; 
	if (Game->bPc) T->BuildPc(); else if (FParse::Param(FCommandLine::Get(), TEXT("AzrMobileShort"))) T->BuildShort(); else T->Build();
	FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateLambda([T](float Dt) { return T->Tick(Dt); }));
}
