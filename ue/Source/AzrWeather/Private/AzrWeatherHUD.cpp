// AAzrWeatherHUD 實作（文字內容照網頁 CloudView.ts 的左上資訊）
#include "AzrWeatherHUD.h"

#include "AzrDronePawn.h"
#include "AzrWeatherDirector.h"
#include "CanvasItem.h"
#include "Core/AzrWeatherParams.h"
#include "Engine/Canvas.h"
#include "GameFramework/PlayerController.h"
#include "Styling/CoreStyle.h"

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

void AAzrWeatherHUD::DrawHUD()
{
	Super::DrawHUD();
	if (!Canvas) return;
	const AAzrDronePawn* Pawn = PlayerOwner ? Cast<AAzrDronePawn>(PlayerOwner->GetPawn()) : nullptr;
	const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
	TArray<FString> Lines;
	if (Pawn)
	{
		const azrw::DroneState& D = Pawn->GetDrone();
		const double Spd = FMath::Sqrt(D.vx * D.vx + D.vy * D.vy + D.vz * D.vz);
		Lines.Add(FString::Printf(TEXT("高度　%s ft（%s m）"), *Grouped(D.z / 0.3048), *Grouped(D.z)));
		Lines.Add(FString::Printf(TEXT("速度　%s km/h（%s kt）"), *Grouped(Spd * 3.6), *Grouped(Spd * 1.943844)));
		Lines.Add(FString::Printf(TEXT("速度段 ×%s（最高 %s km/h，Shift ×4）"), *Grouped(azrw::kSpeedSteps[D.step]), *Grouped(azrw::DroneStepSpeed(D.step) * 3.6)));
		Lines.Add(FString::Printf(TEXT("方位 %.0f°　仰俯 %.0f°"), FMath::RadiansToDegrees(D.heading), FMath::RadiansToDegrees(D.pitch)));
	}
	if (Dir)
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
	if (Pawn && Pawn->bShowHelp)
	{
		Lines.Add(FString());
		Lines.Add(TEXT("W/S 前後　A/D 平移　E/Q 升降　滑鼠或方向鍵轉視角　V 速度段　Shift ×4"));
		Lines.Add(TEXT("1～6 固定機位（低／中／高空 × 近景／遠景）　F1 參數面板　F9 截圖　H 隱藏說明"));
	}
	if (Pawn && !Pawn->StatusText.IsEmpty() && FPlatformTime::Seconds() < Pawn->StatusUntil)
	{
		Lines.Add(FString());
		Lines.Add(Pawn->StatusText);
	}

	const float K = Canvas->ClipY / 1080.f;
	const FSlateFontInfo Font = FCoreStyle::GetDefaultFontStyle("Regular", FMath::Max(8, FMath::RoundToInt(15.f * K)));
	float Y = 10.f * K;
	for (const FString& L : Lines)
	{
		if (!L.IsEmpty())
		{
			FCanvasTextItem Item(FVector2D(12.f * K, Y), FText::FromString(L), Font, FLinearColor::White);
			Item.EnableShadow(FLinearColor::Black);
			Canvas->DrawItem(Item);
		}
		Y += 24.f * K;
	}
}
