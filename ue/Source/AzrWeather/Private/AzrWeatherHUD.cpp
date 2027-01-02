// AAzrWeatherHUD 實作（文字內容照網頁 CloudView.ts 的左上資訊）
#include "AzrWeatherHUD.h"

#include "AzrDronePawn.h"
#include "AzrUiText.h"
#include "AzrWeatherDirector.h"
#include "CanvasItem.h"
#include "Misc/App.h"
#include "RHI.h"
#include "Core/AzrWeatherParams.h"
#include "Engine/Canvas.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "Styling/CoreStyle.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
FString Grouped(double V)
{
	// 千位逗號（1,000 ft）
	const int64 N = static_cast<int64>(FMath::RoundToDouble(V));
	FString S = FString::Printf(TEXT("%lld"), static_cast<long long>(N < 0 ? -N : N));
	for (int32 I = S.Len() - 3; I > 0; I -= 3) S.InsertAt(I, TEXT(','));
	return N < 0 ? TEXT("-") + S : S;
}
}  // namespace

void AAzrWeatherHUD::PrewarmGlyphs(float K)
{
	if (PrewarmText.IsEmpty()) PrewarmText = AzrUiText::All();
	// 左上資訊的字級，與面板用的 9～12 級（面板是 Slate，同一個字型快取；Slate 的 DPI 縮放不同時那幾級仍會第一次才點陣化）
	const int32 Sizes[] = {FMath::Max(8, FMath::RoundToInt(15.f * K)), 9, 10, 11, 12};
	const FLinearColor Faint(1.f, 1.f, 1.f, 0.004f);
	for (int32 Sz : Sizes)
	{
		const FSlateFontInfo Font = FCoreStyle::GetDefaultFontStyle("Regular", Sz);
		for (int32 I = 0; I < PrewarmText.Len(); I += 96)
		{
			FCanvasTextItem Item(FVector2D(4.f, 4.f), FText::FromString(PrewarmText.Mid(I, 96)), Font, Faint);
			Canvas->DrawItem(Item);
		}
	}
}

void AAzrWeatherHUD::DrawHUD()
{
	Super::DrawHUD();
	if (!Canvas) return;
	if (PrewarmFramesLeft > 0) { PrewarmFramesLeft--; PrewarmGlyphs(Canvas->ClipY / 1080.f); }
	if (JetText.IsValid()) return;      // 開飛機時改用 Slate 疊字（下面的 Tick）
	BuildLines();
	const TArray<FString>& Lines = LineBuffer;
	const float K = Canvas->ClipY / 1080.f;
	const FSlateFontInfo Font = FCoreStyle::GetDefaultFontStyle("Regular", FMath::Max(8, FMath::RoundToInt(15.f * K)));
	float Y = 10.f * K;
	for (const FString& L : Lines)
	{
		if (!L.IsEmpty())
		{
			const bool bWarnLine = L.StartsWith(TEXT("警告"));
			FCanvasTextItem Item(FVector2D(12.f * K, Y), FText::FromString(L), Font, bWarnLine ? FLinearColor(1.f, 0.35f, 0.25f) : FLinearColor::White);
			Item.EnableShadow(FLinearColor::Black);
			Canvas->DrawItem(Item);
		}
		Y += 24.f * K;
	}
}

void AAzrWeatherHUD::BuildLines()
{
	const AAzrDronePawn* Pawn = PlayerOwner ? Cast<AAzrDronePawn>(PlayerOwner->GetPawn()) : nullptr;
	const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
	TArray<FString>& Lines = LineBuffer;
	Lines.Reset();      // 重用上一格的配置
	const bool bJet = Pawn && !Pawn->HelpLines.IsEmpty();
	const bool bInfo = !bJet || Pawn->bShowHelp;      // 開飛機時資料和說明一起收，畫面只留 FPS 和抬頭顯示
	if (Pawn && !bJet)      // 開飛機時高度、速度只看抬頭顯示：這裡讀的是鏡頭，會和飛機差二十幾 ft
	{
		const azrw::DroneState& D = Pawn->GetDrone();
		const double Spd = FMath::Sqrt(D.vx * D.vx + D.vy * D.vy + D.vz * D.vz);
		Lines.Add(FString::Printf(TEXT("高度　%s ft（%s m）"), *Grouped(D.z / 0.3048), *Grouped(D.z)));
		Lines.Add(FString::Printf(TEXT("速度　%s km/h（%s kt）"), *Grouped(Spd * 3.6), *Grouped(Spd * 1.943844)));
		Lines.Add(FString::Printf(TEXT("速度段 ×%s（最高 %s km/h，Shift ×4）"), *Grouped(azrw::kSpeedSteps[D.step]), *Grouped(azrw::DroneStepSpeed(D.step) * 3.6)));
		Lines.Add(FString::Printf(TEXT("方位 %.0f°　仰俯 %.0f°"), FMath::RadiansToDegrees(D.heading), FMath::RadiansToDegrees(D.pitch)));
	}
	if (Dir && bInfo)
	{
		const azrw::Params& A = Dir->Applied();
		const azrw::SkyTime T = azrw::ToSkyTime(A);
		const int32 Min = FMath::Clamp(static_cast<int32>(FMath::FloorToDouble(T.hourLocal * 60.0 + 1e-6)), 0, 24 * 60 - 1);
		Lines.Add(FString::Printf(TEXT("時刻　%04d-%02d-%02d %02d:%02d（UTC%s%g）　時間流速 ×%g"), T.year, T.month, T.day, Min / 60, Min % 60,
		                          T.utcOffset < 0 ? TEXT("") : TEXT("+"), T.utcOffset, A[azrw::P::TimeRate]));
		FString W = FString(UTF8_TO_TCHAR(azrw::WeatherLabel(Dir->Target().I(azrw::P::WeatherType))));
		if (Dir->IsTransitioning()) W += FString::Printf(TEXT("（轉換中 %d%%）"), FMath::RoundToInt(Dir->GetTransitionProgress() * 100.f));
		Lines.Add(FString::Printf(TEXT("天氣　%s　參數組 %s"), *W, Dir->GetActiveSlot() ? TEXT("B") : TEXT("A")));
		const azrw::SunState& S = Dir->GetSun();
		const azrw::MoonState& M = Dir->GetMoon();
		Lines.Add(FString::Printf(TEXT("太陽　方位 %.1f° 仰角 %.1f°%s　月亮　仰角 %.1f° 受光 %.0f%%（%s）"), S.azimuthDeg, S.elevationDeg,
		                          A.B(azrw::P::SunManual) ? TEXT("（手動）") : TEXT(""), M.elevationDeg, M.illumination * 100.0,
		                          M.waxing ? TEXT("漸盈") : TEXT("漸虧")));
	}
	// 效能：GPU 一格（整張畫面，不是只有雲；UE 沒有不開 stat GPU 就能讀的單項時間）與畫面一格；極端面板值的警告（不會自動降任何設定）
	const double GpuMs = FPlatformTime::ToMilliseconds(RHIGetGPUFrameCycles());
	const double FrameMs = FApp::GetDeltaTime() * 1000.0;
	const double Cost = Dir ? Dir->GetCloudCostEstimate() : 1.0;
	const bool bWarn = GpuMs > azrw::kGpuFrameWarnMs || Cost > azrw::kCloudCostWarn;
	if (!bJet) Lines.Add(FString::Printf(TEXT("GPU 一格 %.1f ms　畫面一格 %.1f ms　雲的成本估計為預設的 %.1f 倍"), GpuMs, FrameMs, Cost));
	if (bWarn && !bJet) Lines.Add(TEXT("警告：可能讓顯示卡逾時（不會自動降低設定，請自行調低取樣倍率或追蹤距離）"));
	if (Pawn && Pawn->bShowHelp)
	{
		Lines.Add(FString());
		if (!Pawn->HelpLines.IsEmpty()) Lines.Append(Pawn->HelpLines);
		else Lines.Add(TEXT("W/S 前後　A/D 平移　E/Q 升降　滑鼠或方向鍵轉視角　V 速度段　Shift ×4"));
		if (Pawn->HelpLines.IsEmpty()) Lines.Add(TEXT("1～6 固定機位（低／中／高空 × 近景／遠景）　F1 參數面板　F9 截圖　H 隱藏說明"));
	}
	if (Pawn && !Pawn->StatusText.IsEmpty() && FPlatformTime::Seconds() < Pawn->StatusUntil)
	{
		Lines.Add(FString());
		Lines.Add(Pawn->StatusText);
	}
}

void AAzrWeatherHUD::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	const AAzrDronePawn* Pawn = PlayerOwner ? Cast<AAzrDronePawn>(PlayerOwner->GetPawn()) : nullptr;
	UGameViewportClient* View = GetWorld()->GetGameViewport();
	if (!Pawn || Pawn->HelpLines.IsEmpty() || !View) return;
	if (!JetText.IsValid())
	{
		SAssignNew(JetText, SVerticalBox).Visibility(EVisibility::HitTestInvisible)
			+ SVerticalBox::Slot().AutoHeight().Padding(16.f, 12.f, 0.f, 4.f)[SAssignNew(FpsBlock, STextBlock).Font(FCoreStyle::GetDefaultFontStyle("Bold", 22)).ColorAndOpacity(FLinearColor(1.f, 0.85f, 0.3f)).ShadowOffset(FVector2D(1, 1)).ShadowColorAndOpacity(FLinearColor::Black)]
			+ SVerticalBox::Slot().AutoHeight().Padding(16.f, 0.f, 0.f, 0.f)[SAssignNew(InfoBlock, STextBlock).Font(FCoreStyle::GetDefaultFontStyle("Regular", 16)).ColorAndOpacity(FLinearColor::White).ShadowOffset(FVector2D(1, 1)).ShadowColorAndOpacity(FLinearColor::Black).LineHeightPercentage(1.2f)];
		View->AddViewportWidgetContent(JetText.ToSharedRef(), 5);
	}
	// 導演 12-26：「記得顯示FPS數字」。每半秒更新一次，是這半秒真正畫出來的張數
	const double Now = FPlatformTime::Seconds(); FpsFrames++;
	if (FpsSince == 0) { FpsSince = Now; FpsFrames = 0; }
	else if (Now - FpsSince >= 0.5) { FpsBlock->SetText(FText::FromString(FString::Printf(TEXT("FPS　%.1f"), FpsFrames / (Now - FpsSince)))); FpsSince = Now; FpsFrames = 0; }
	FpsBlock->SetVisibility(Pawn->bShowFps ? EVisibility::HitTestInvisible : EVisibility::Collapsed);
	BuildLines(); InfoBlock->SetText(FText::FromString(FString::Join(LineBuffer, TEXT("\n"))));
}

void AAzrWeatherHUD::EndPlay(const EEndPlayReason::Type Reason)
{
	if (JetText.IsValid()) if (UGameViewportClient* View = GetWorld()->GetGameViewport()) View->RemoveViewportWidgetContent(JetText.ToSharedRef());
	JetText.Reset(); FpsBlock.Reset(); InfoBlock.Reset();
	Super::EndPlay(Reason);
}
