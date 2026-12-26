#include "SAzrFlightHud.h"

#include "Fonts/FontMeasure.h"
#include "Framework/Application/SlateApplication.h"
#include "Rendering/DrawElements.h"
#include "Styling/CoreStyle.h"

namespace
{
// 顏色和光暈照網頁版 src/ui/CombatHUD.ts 的 C 與 halo()
FLinearColor Ink(azr::HudColor C, double A) { static const FColor K[] = {FColor(134, 255, 180), FColor(255, 216, 102), FColor(255, 77, 94), FColor(242, 255, 247)}; FLinearColor L = FLinearColor::FromSRGBColor(K[int32(C)]); L.A = float(A); return L; }
// 網頁版把整個畫面壓暗兩成，綠字才看得見；這裡不動雲的亮度，改在每條線、每個字外面墊一圈深色【提案】
constexpr float Edge = .55f;
FLinearColor Halo(azr::HudColor C, double A) { static const FColor K[] = {FColor(50, 255, 140), FColor(255, 200, 60), FColor(255, 70, 100), FColor(190, 255, 225)}; static const float O[] = {.24f, .24f, .26f, .22f}; FLinearColor L = FLinearColor::FromSRGBColor(K[int32(C)]); L.A = O[int32(C)] * float(A); return L; }
}

void SAzrFlightHud::Construct(const FArguments&)
{
	SetVisibility(EVisibility::HitTestInvisible); SetCanTick(false); ForceVolatile(true);      // 每格都在動，不要存起來重用
}

int32 SAzrFlightHud::OnPaint(const FPaintArgs&, const FGeometry& G, const FSlateRect&, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle&, bool) const
{
	const float K = float(G.GetLocalSize().Y / 1080.0); if (K <= 0) return Layer;
	auto Zone = [&](double X0, double Y0, double X1, double Y1) { Out.PushClip(FSlateClippingZone(G.ToPaintGeometry(FVector2f(float(X1 - X0) * K, float(Y1 - Y0) * K), FSlateLayoutTransform(FVector2f(float(X0) * K, float(Y0) * K))))); };
	auto Stroke = [&](const TArray<FVector2f>& P, const azr::HudLine& L) {
		if (P.Num() < 2) return;
		FSlateDrawElement::MakeLines(Out, Layer, G.ToPaintGeometry(), P, ESlateDrawEffect::None, FLinearColor(0, .01f, .005f, Edge * float(L.alpha)), true, float(L.width + 3) * K);
		FSlateDrawElement::MakeLines(Out, Layer + 1, G.ToPaintGeometry(), P, ESlateDrawEffect::None, Halo(L.col, L.alpha), true, float(L.width + 4.5) * K);
		FSlateDrawElement::MakeLines(Out, Layer + 2, G.ToPaintGeometry(), P, ESlateDrawEffect::None, Ink(L.col, L.alpha), true, FMath::Max(1.f, float(L.width) * K)); };
	for (const azr::HudLine& L : List.lines)
	{
		if (L.clip) Zone(L.cx0, L.cy0, L.cx1, L.cy1);
		TArray<FVector2f> P; for (const auto& Q : L.pts) P.Add(FVector2f(float(Q.first) * K, float(Q.second) * K)); if (L.close && P.Num() > 2) { const FVector2f First = P[0]; P.Add(First); }      // TArray 不能直接加自己裡面的元素，會當掉
		if (L.dashOn <= 0) Stroke(P, L);
		else      // 地平線以下的刻度是虛線
		{
			const float On = float(L.dashOn) * K, Cycle = On + float(L.dashOff) * K; float At = 0; TArray<FVector2f> Run;
			for (int32 I = 0; I + 1 < P.Num(); I++)
			{
				const float Len = FVector2f::Distance(P[I], P[I + 1]); float T = 0;
				while (T < Len)
				{
					const float Phase = FMath::Fmod(At, Cycle); const bool bOn = Phase < On; const float Go = FMath::Max(0.01f, FMath::Min((bOn ? On : Cycle) - Phase, Len - T));
					if (bOn) { if (Run.IsEmpty()) Run.Add(FMath::Lerp(P[I], P[I + 1], T / Len)); Run.Add(FMath::Lerp(P[I], P[I + 1], FMath::Min(1.f, (T + Go) / Len))); }
					else if (!Run.IsEmpty()) { Stroke(Run, L); Run.Reset(); }
					T += Go; At += Go;
				}
			}
			Stroke(Run, L);
		}
		if (L.clip) Out.PopClip();
	}
	for (const azr::HudFill& F : List.fills)
		FSlateDrawElement::MakeBox(Out, Layer + 2, G.ToPaintGeometry(FVector2f(float(F.w) * K, float(F.h) * K), FSlateLayoutTransform(FVector2f(float(F.x) * K, float(F.y) * K))), FCoreStyle::Get().GetBrush("WhiteBrush"), ESlateDrawEffect::None, Ink(F.col, F.alpha));
	const TSharedRef<FSlateFontMeasure> Measure = FSlateApplication::Get().GetRenderer()->GetFontMeasureService();
	for (const azr::HudText& T : List.texts)
	{
		FSlateFontInfo Font = FCoreStyle::GetDefaultFontStyle(T.col == azr::HudColor::Alert ? "Bold" : "Mono", FMath::Max(6, FMath::RoundToInt(float(T.px) * K * 0.75f)));      // 字級是點，網頁是像素：差 0.75 倍
		Font.OutlineSettings = FFontOutlineSettings(FMath::Max(1, FMath::RoundToInt(2.75f * K)), FLinearColor(0, .01f, .005f, Edge * float(T.alpha)));
		const FString S = UTF8_TO_TCHAR(T.s.c_str()); const FVector2D Size = FVector2D(Measure->Measure(S, Font)); const float X = float(T.x) * K - float(Size.X) * (T.align + 1) * 0.5f, Y = float(T.y) * K - float(Size.Y) * 0.5f;
		if (T.clip) Zone(T.cx0, T.cy0, T.cx1, T.cy1);
		FSlateDrawElement::MakeText(Out, Layer + 2, G.ToPaintGeometry(FVector2f(Size), FSlateLayoutTransform(FVector2f(X, Y))), S, Font, ESlateDrawEffect::None, Ink(T.col, T.alpha));
		if (T.clip) Out.PopClip();
	}
	return Layer + 2;
}
