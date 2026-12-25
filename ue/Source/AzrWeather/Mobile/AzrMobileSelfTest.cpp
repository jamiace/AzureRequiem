// 見 AzrMobileSelfTest.h。走真的觸控事件（Slate 的 ProcessTouch…），不動作業系統的滑鼠。
#include "AzrMobileSelfTest.h"

#include "AzrMobileGameMode.h"
#include "Containers/Ticker.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Framework/Application/SlateApplication.h"
#include "HAL/PlatformMisc.h"
#include "Input/Events.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "RHI.h"
#include "UnrealClient.h"
#include "Widgets/SWindow.h"
#include "Widgets/Text/STextBlock.h"

#if !UE_BUILD_SHIPPING
DEFINE_LOG_CATEGORY_STATIC(LogAzrMobileTest, Log, All);

namespace
{
	struct FMobileTest
	{
		TWeakObjectPtr<AAzrMobileGameMode> Game;
		FString Dir;
		struct FStep { double Wait; TFunction<void()> Do; };
		TArray<FStep> Steps;
		int32 At = 0, Frames = 0, Bad = 0;
		double Left = 0, Secs = 0, Worst = 0;
		FVector2D Finger[2] = {FVector2D::ZeroVector, FVector2D::ZeroVector};
		double X0 = 0, Y0 = 0, Z0 = 0, H0 = 0;

		AAzrMobileGameMode* G() const { return Game.Get(); }
		TSharedPtr<SWindow> Window() const { return GEngine && GEngine->GameViewport ? GEngine->GameViewport->GetWindow() : nullptr; }

		void Check(const TCHAR* What, bool bOk, const FString& Detail)
		{
			if (!bOk) Bad++;
			UE_LOG(LogAzrMobileTest, Display, TEXT("[走查] %s %s：%s"), bOk ? TEXT("通過") : TEXT("沒過"), What, *Detail);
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

		void Add(double Wait, TFunction<void()> Do) { Steps.Add({Wait, MoveTemp(Do)}); }
		void Press(const TCHAR* Label) { FSlateRect R; if (Find(Label, TEXT("STextBlock"), R)) Down(0, FVector2D((R.Left + R.Right) / 2, (R.Top + R.Bottom) / 2)); else Check(Label, false, TEXT("畫面上找不到這顆按鈕")); }
		void Tap(const TCHAR* Label, double Wait) { Add(0.15, [this, Label]() { Press(Label); }); Add(Wait, [this]() { Up(0); }); }
		void Shot(const TCHAR* Name) { Add(1.5, [this, Name]() { FScreenshotRequest::RequestScreenshot(FPaths::Combine(Dir, FString(Name) + TEXT(".png")), true, false); }); }
		void Fps(const TCHAR* Name, double Sec)
		{
			Add(Sec, [this]() { Frames = 0; Secs = Worst = 0; });
			Add(0.05, [this, Name]() { UE_LOG(LogAzrMobileTest, Display, TEXT("[走查] 每秒張數 %s：平均 %.1f、最慢一格 %.0f ms（%d 格）"), Name, Secs > 0 ? Frames / Secs : 0.0, Worst * 1000.0, Frames); });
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
				UE_LOG(LogAzrMobileTest, Display, TEXT("[走查] 字「%s」 %.0f,%.0f － %.0f,%.0f%s"), *L[I].Key, R.Left - V.Left, R.Top - V.Top, R.Right - V.Left, R.Bottom - V.Top, bIn ? TEXT("") : TEXT("　超出畫面"));
				for (int32 J = 0; J < I; J++) if (FSlateRect::DoRectanglesIntersect(R, L[J].Value)) { Over++; UE_LOG(LogAzrMobileTest, Display, TEXT("[走查] 「%s」和「%s」重疊"), *L[I].Key, *L[J].Key); }
			}
			Check(TEXT("排版"), Out == 0 && Over == 0, FString::Printf(TEXT("%d 個字塊、超出 %d、重疊 %d；視窗 %.0f×%.0f"), L.Num(), Out, Over, V.Right - V.Left, V.Bottom - V.Top));
		}
		void Mark() { if (const AAzrMobileGameMode* M = G()) { X0 = M->Drone.x; Y0 = M->Drone.y; Z0 = M->Drone.z; H0 = M->Drone.heading; } }

		void Build()
		{
			AAzrMobileGameMode* M = G(); const double Hour0 = M->HourNow;
			UE_LOG(LogAzrMobileTest, Display, TEXT("[走查] 開始；渲染 %s／%s，時間 %.2f"), GDynamicRHI ? GDynamicRHI->GetName() : TEXT("無"), *LexToString(GMaxRHIShaderPlatform), Hour0);
			Add(6, []() {}); Add(0.1, [this]() { Layout(); });
			Tap(TEXT("正午"), 12); Add(0.05, [this]() { Check(TEXT("正午"), FMath::Abs(G()->HourNow - 12.0) < 0.05, FString::Printf(TEXT("時間 %.2f"), G()->HourNow)); });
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
			Fps(TEXT("日落晴"), 5); Shot(TEXT("sunset"));
			Tap(TEXT("正午"), 1); Tap(TEXT("雨"), 16); Add(0.05, [this]() { Check(TEXT("雨"), G()->WeatherLabel(G()->WeatherIndex) == TEXT("雨"), G()->WeatherLabel(G()->WeatherIndex)); });
			Fps(TEXT("正午雨"), 5); Shot(TEXT("rain"));
			Tap(TEXT("收起"), 1); Shot(TEXT("hidden")); Tap(TEXT("顯示"), 1); Tap(TEXT("晴"), 1);
			Add(0.1, [this]() { UE_LOG(LogAzrMobileTest, Display, TEXT("[走查] 結束：%d 項沒過"), Bad); FPlatformMisc::RequestExit(false); });
		}
		/** 短測（再加 -AzrMobileShort）：正午量兩次 GPU 各項時間（寫進記錄檔）、按「雨」等 15 秒以上再拍。只量，不改畫質設定 */
		void BuildShort()
		{
			auto Exec = [this](const TCHAR* C) { if (GEngine && G()) GEngine->Exec(G()->GetWorld(), C); };
			Add(6, []() {}); Tap(TEXT("正午"), 14);
			Add(0.1, [Exec]() { Exec(TEXT("r.ProfileGPU.ShowUI 0")); Exec(TEXT("r.ScreenPercentage")); });
			Fps(TEXT("正午晴"), 5); Shot(TEXT("day"));
			for (int32 I = 0; I < 2; I++) Add(3, [Exec, I]() { UE_LOG(LogAzrMobileTest, Display, TEXT("[走查] ProfileGPU 第 %d 次"), I + 1); Exec(TEXT("ProfileGPU")); });
			Tap(TEXT("雨"), 17); Add(0.05, [this]() { Check(TEXT("雨"), G()->WeatherLabel(G()->WeatherIndex) == TEXT("雨"), TEXT("按下後 17 秒")); }); Shot(TEXT("rain17"));
			Add(15, []() {}); Shot(TEXT("rain35"));
			Add(0.1, [this]() { UE_LOG(LogAzrMobileTest, Display, TEXT("[走查] 結束：%d 項沒過"), Bad); FPlatformMisc::RequestExit(false); });
		}
		bool Tick(float Dt)
		{
			if (!Game.IsValid()) return false;
			Frames++; Secs += Dt; Worst = FMath::Max(Worst, double(Dt)); Left -= Dt;
			if (Left > 0) return true;
			if (At >= Steps.Num()) return false;
			const FStep& S = Steps[At++]; Left = S.Wait; S.Do();
			return true;
		}
	};
}

void AzrMobileSelfTestStart(AAzrMobileGameMode* Game)
{
	static bool bOnce = false; FString Dir;
	if (bOnce || !Game || !FParse::Value(FCommandLine::Get(), TEXT("AzrMobileTest="), Dir)) return;
	bOnce = true;
	const TSharedRef<FMobileTest> T = MakeShared<FMobileTest>(); T->Game = Game; T->Dir = Dir; if (FParse::Param(FCommandLine::Get(), TEXT("AzrMobileShort"))) T->BuildShort(); else T->Build();
	FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateLambda([T](float Dt) { return T->Tick(Dt); }));
}
#else
void AzrMobileSelfTestStart(AAzrMobileGameMode*) {}
#endif
