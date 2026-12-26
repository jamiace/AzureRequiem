#include "SAzrFlightHud.h"

#include "Fonts/CompositeFont.h"
#include "Fonts/FontMeasure.h"
#include "Framework/Application/SlateApplication.h"
#include "HAL/IConsoleManager.h"
#include "Misc/Paths.h"
#include "Rendering/DrawElements.h"
#include "Styling/CoreStyle.h"

DECLARE_CYCLE_STAT(TEXT("Azr 抬頭顯示"), STAT_AzrHudPaint, STATGROUP_Slate);

namespace
{
TAutoConsoleVariable<float> CVarGlow(TEXT("azr.HudGlow"), 1.f, TEXT("抬頭顯示光暈強度（0＝沒有光暈）"));
TAutoConsoleVariable<float> CVarGlowWidth(TEXT("azr.HudGlowWidth"), 1.f, TEXT("抬頭顯示光暈寬度倍率"));

// 線和字接近白、光暈是飽和的同色【提案】：亮雲上靠光暈的顏色看得見，暗的地方靠亮線看得見。順序同 azr::HudColor
const FColor CoreColor[] = {FColor(225, 255, 236), FColor(255, 247, 220), FColor(255, 232, 234), FColor(250, 255, 252)};
const FColor GlowColor[] = {FColor(0, 214, 108), FColor(255, 148, 0), FColor(255, 0, 44), FColor(20, 215, 130)};
const FColor FillColor[] = {FColor(134, 255, 180), FColor(255, 216, 102), FColor(255, 77, 94), FColor(242, 255, 247)};      // 油門條：網頁版的原色
FLinearColor Tint(const FColor& C, double A) { FLinearColor L = FLinearColor::FromSRGBColor(C); L.A = float(A); return L; }

constexpr float Reach = 14;      // 光暈最遠多少（畫面高 1080 時的像素）
/** 離線邊 D 的光暈濃度 */
float Halo(float D) { return D >= Reach ? 0 : .66f * (.75f * FMath::Exp(-D * D / 23.f) + .25f * FMath::Exp(-D / 5) * (1 - D / Reach)); }

/** 線的橫切面：離線邊多遠、那裡多濃；線頭往外延伸也用同一張表 */
struct FProfile
{
	TArray<float, TInlineAllocator<8>> Off, Cap; TArray<float, TInlineAllocator<48>> A;      // A[線頭第幾列 * Off 個數 + 第幾點]
	template <typename Fn> FProfile(std::initializer_list<float> InOff, std::initializer_list<float> InCap, float Scale, Fn Alpha)
	{
		for (float C : InCap) for (float D : InOff) A.Add(Alpha(FMath::Sqrt(FMath::Square(FMath::Max(0.f, D)) + FMath::Square(FMath::Max(0.f, C))), FMath::Max(D, C)));
		for (float D : InOff) Off.Add(D * Scale); for (float C : InCap) Cap.Add(C * Scale);
	}
};

/** 一塊網格裝下所有線（光暈一塊、亮線一塊，各只畫一次）。橫切面中間滿、往兩側淡到 0；轉角外側轉圓、內側收住不重疊 */
struct FLineMesh
{
	TArray<FSlateVertex> V; TArray<SlateIndex> Ix; const FSlateRenderTransform& Tr; int32 Prev = -1;
	explicit FLineMesh(const FSlateRenderTransform& InTr) : Tr(InTr) { V.Reserve(8192); Ix.Reserve(40960); }

	/** Cap：線頭表的第幾列；LeftScale：轉角要拉長多少 */
	void Row(const FProfile& F, int32 Cap, const FVector2f& P, const FVector2f& Left, const FVector2f& Right, float LeftMax, float RightMax, float LeftScale, float RightScale, float Half, const FColor& C, float A)
	{
		const int32 N = F.Off.Num(), At = V.Num(); V.AddUninitialized(2 * N); FSlateVertex* W = V.GetData() + At;
		for (int32 J = 0; J < N; J++)
		{
			const float O = FMath::Max(0.f, Half + F.Off[J]); FColor Dot = C; Dot.A = uint8(255 * FMath::Clamp(A * F.A[Cap * N + J], 0.f, 1.f) + .5f);
			W[N - 1 - J] = FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, P + Left * (FMath::Min(O, LeftMax) * LeftScale), FVector2f(.5f, .5f), FVector2f(1, 1), Dot);
			W[N + J] = FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, P + Right * (FMath::Min(O, RightMax) * RightScale), FVector2f(.5f, .5f), FVector2f(1, 1), Dot);
		}
		if (Prev >= 0)
		{
			SlateIndex* X = Ix.GetData() + Ix.AddUninitialized(6 * (2 * N - 1));
			for (int32 I = 0; I + 1 < 2 * N; I++, X += 6) { X[0] = X[3] = SlateIndex(Prev + I); X[1] = SlateIndex(Prev + I + 1); X[2] = X[4] = SlateIndex(At + I + 1); X[5] = SlateIndex(At + I); }
		}
		Prev = At;
	}

	void Add(const FProfile& F, TConstArrayView<FVector2f> P, bool bClose, float Half, const FColor& C, float A)
	{
		const int32 N = P.Num(), Caps = F.Cap.Num(); if (N < 2 || A <= 0) return;
		bClose = bClose && N > 2; Prev = -1; constexpr float Far = 1e9f;
		const auto Side = [](const FVector2f& T) { return FVector2f(T.Y, -T.X); }; const auto Dir = [&](int32 I) { return (P[(I + 1) % N] - P[I % N]).GetSafeNormal(); };
		const auto End = [&](const FVector2f& At, const FVector2f& T, bool bStart) { const FVector2f L = Side(T); for (int32 I = 0; I < Caps; I++) { const int32 E = bStart ? Caps - 1 - I : I; Row(F, E, At + T * (bStart ? -F.Cap[E] : F.Cap[E]), L, -L, Far, Far, 1, 1, Half, C, A); } };      // 線頭外面也有光暈
		if (!bClose) End(P[0], Dir(0), true);
		for (int32 S = bClose ? 0 : 1; S < (bClose ? N + 1 : N - 1); S++)
		{
			const int32 I = S % N; const FVector2f T0 = Dir(I + N - 1), T1 = Dir(I), N0 = Side(T0), N1 = Side(T1); const float Turn = FMath::Atan2(T0.X * T1.Y - T0.Y * T1.X, FVector2f::DotProduct(T0, T1)), HalfTurn = FMath::Min(FMath::Abs(Turn) / 2, 1.4f);
			const FVector2f Mid = (N0 + N1).GetSafeNormal(); const float Miter = 1 / FMath::Cos(HalfTurn), Len = FMath::Min(FVector2f::Distance(P[I], P[(I + 1) % N]), FVector2f::Distance(P[I], P[(I + N - 1) % N]));
			const float InMax = HalfTurn < .01f ? Far : Len / (2 * FMath::Tan(HalfTurn)); const bool bRightIn = Turn > 0;      // 畫面座標 y 向下：正的轉角往右轉，右側是內側
			const int32 Fan = FMath::Abs(Turn) < .35f ? 0 : FMath::CeilToInt(FMath::Abs(Turn) / .5f);
			for (int32 Q = bClose && S == 0 ? Fan : 0; Q <= Fan; Q++)      // 封閉的線：起點的轉角留到繞回來再畫，不重複
			{
				const FVector2f Outer = Fan ? (bRightIn ? N0 : -N0).GetRotated(FMath::RadiansToDegrees(Turn * Q / Fan)) : bRightIn ? Mid : -Mid; const float OutScale = Fan ? 1 : Miter;
				if (bRightIn) Row(F, 0, P[I], Outer, -Mid, Far, InMax, OutScale, Miter, Half, C, A); else Row(F, 0, P[I], Mid, Outer, InMax, Far, Miter, OutScale, Half, C, A);
			}
		}
		if (!bClose) End(P[N - 1], Dir(N - 2), false);
	}
};

/** 線段裁到框裡；全在框外就沒有 */
bool ClipSegment(FVector2f& A, FVector2f& B, const FVector2f& Lo, const FVector2f& Hi)
{
	const FVector2f D = B - A; float T0 = 0, T1 = 1;
	for (int32 X = 0; X < 2; X++)
	{
		if (FMath::Abs(D[X]) < 1e-6f) { if (A[X] < Lo[X] || A[X] > Hi[X]) return false; continue; }
		float U = (Lo[X] - A[X]) / D[X], W = (Hi[X] - A[X]) / D[X]; if (U > W) Swap(U, W); T0 = FMath::Max(T0, U); T1 = FMath::Min(T1, W);
	}
	if (T0 >= T1) return false; const FVector2f A0 = A; A = A0 + D * T0; B = A0 + D * T1; return true;
}
}  // namespace

void SAzrFlightHud::Construct(const FArguments&)
{
	SetVisibility(EVisibility::HitTestInvisible); SetCanTick(false); ForceVolatile(true);      // 每格都在動，不要存起來重用
	const FString File = FPaths::ConvertRelativePathToFull(FPaths::Combine(FPaths::ProjectContentDir(), TEXT("AzrWeather/Fonts/ShareTechMono-Regular.ttf")));
	if (FPaths::FileExists(File)) Face = MakeShared<FStandaloneCompositeFont>(NAME_None, File, EFontHinting::Default, EFontLoadingPolicy::LazyLoad);
	else UE_LOG(LogTemp, Warning, TEXT("抬頭顯示：找不到字型 %s，改用引擎的等寬字"), *File);
}

void SAzrFlightHud::PaintText(const FGeometry& G, FSlateWindowElementList& Out, int32 Layer, const azr::HudText& T, float K, float Glow, float Wide) const
{
	const float Px = FMath::Max(6.f, float(T.px) * K * .75f);      // 字級是點，網頁是像素：差 0.75 倍
	FSlateFontInfo Font = Face.IsValid() ? FSlateFontInfo(Face, Px) : FCoreStyle::GetDefaultFontStyle("Mono", Px);
	const FString S = UTF8_TO_TCHAR(T.s.c_str()); const FVector2f Size(FSlateApplication::Get().GetRenderer()->GetFontMeasureService()->Measure(S, Font)); const FVector2f At(float(T.x) * K - Size.X * (T.align + 1) * .5f, float(T.y) * K - Size.Y * .5f);
	const auto Draw = [&](int32 L, float Shift, const FLinearColor& C) { FSlateDrawElement::MakeText(Out, L, G.ToPaintGeometry(Size + FVector2f(2 * Shift), FSlateLayoutTransform(At - FVector2f(Shift))), S, Font, ESlateDrawEffect::None, C); };
	// 光暈：外框由大到小疊，每一圈補到那個距離該有的濃度
	const float Dpi = FMath::Max(.1f, G.GetAccumulatedLayoutTransform().GetScale()); float Have = 0; int32 Last = MAX_int32;
	for (const float R : {12.f, 10.f, 8.f, 6.5f, 5.f, 4.f, 3.f, 2.f, 1.f})
	{
		const int32 Ring = FMath::RoundToInt(R * K * Wide); if (Ring < 1 || Ring >= Last) continue; Last = Ring;
		const float Want = FMath::Min(.98f, Halo(FMath::Max(0.f, Ring / (K * Wide) * .8f)) * .85f * Glow * float(T.alpha)); if (Want <= Have) continue;      // 字的筆畫密，光暈疊起來會變一塊實心，淡 15%
		Font.OutlineSettings = FFontOutlineSettings(Ring, Tint(GlowColor[int32(T.col)], 1 - (1 - Want) / (1 - Have))); Have = Want;
		Draw(Layer, FMath::RoundToFloat(Ring * Dpi) / Dpi, FLinearColor(0, 0, 0, .0005f));      // 只要外框不要字（完全透明的字引擎會整個跳過，連外框也不畫）；加了外框的字會往右下推一個框寬，這裡推回來
	}
	Font.OutlineSettings = FFontOutlineSettings::NoOutline; Draw(Layer + 2, 0, Tint(CoreColor[int32(T.col)], T.alpha));
}

int32 SAzrFlightHud::OnPaint(const FPaintArgs&, const FGeometry& G, const FSlateRect&, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle&, bool) const
{
	SCOPE_CYCLE_COUNTER(STAT_AzrHudPaint);
	const float K = float(G.GetLocalSize().Y / 1080.0); if (K <= 0) return Layer;
	const float Glow = FMath::Clamp(CVarGlow.GetValueOnGameThread(), 0.f, 1.5f), Wide = FMath::Clamp(CVarGlowWidth.GetValueOnGameThread(), .3f, 3.f);
	if (bWarm && List.texts.empty())      // 幾乎看不見地畫一次，字型貼圖就做好了
	{
		const auto Make = [&](const char* S, double Px, azr::HudColor C) { azr::HudText T; T.s = S; T.x = 100; T.y = 100; T.px = Px; T.col = C; T.align = -1; T.alpha = .004; PaintText(G, Out, Layer, T, K, 1, Wide); };
		Make("0123456789SPEEDALTNW", 25, azr::HudColor::Hud); Make("-0123456789", 15, azr::HudColor::Hud); Make("A/B", 17, azr::HudColor::Warn); Make("PULL UP STALL", 30, azr::HudColor::Alert);
	}
	if (List.lines.empty() && List.texts.empty()) return Layer;
	auto Zone = [&](double X0, double Y0, double X1, double Y1) { Out.PushClip(FSlateClippingZone(G.ToPaintGeometry(FVector2f(float(X1 - X0) * K, float(Y1 - Y0) * K), FSlateLayoutTransform(FVector2f(float(X0) * K, float(Y0) * K))))); };
	const FSlateRenderTransform Tr = G.GetAccumulatedRenderTransform(); FLineMesh Glows(Tr), Cores(Tr);
	const auto Halo2 = [](float D, float) { return Halo(D); };
	const FProfile Wide1({0, 1.5f, 3, 5, 7.5f, 10.5f, Reach}, {0, 2.5f, 6, Reach}, K * Wide, Halo2), Thin({0, 3, 7}, {0, 5}, K * Wide, [](float D, float) { return D >= 5 ? 0 : Halo(D); });
	const FProfile Solid({-.5f, .5f}, {-.5f, .5f}, 1 / FMath::Max(.1f, G.GetAccumulatedLayoutTransform().GetScale()), [](float, float M) { return M < 0 ? 1.f : 0.f; });      // 亮線：邊緣一個像素淡出，等於抗鋸齒
	const auto Stroke = [&](TConstArrayView<FVector2f> P, const azr::HudLine& L, bool bClose) {
		if (P.Num() < 2) return; const float Half = FMath::Max(1.f, float(L.width) * K) / 2; const bool bFine = L.width >= 1.7;      // 密密麻麻的小刻度光暈淡一點，不然糊成一整條
		const auto Both = [&](TConstArrayView<FVector2f> Q, bool b) { Glows.Add(bFine ? Wide1 : Thin, Q, b, Half, GlowColor[int32(L.col)], Glow * float(L.alpha) * (bFine ? 1.f : .35f)); Cores.Add(Solid, Q, b, Half, CoreColor[int32(L.col)], float(L.alpha)); };
		if (!L.clip) { Both(P, bClose); return; }
		const FVector2f Lo(float(L.cx0) * K, float(L.cy0) * K), Hi(float(L.cx1) * K, float(L.cy1) * K); bool bIn = true; for (const FVector2f& Q : P) bIn &= Q.X >= Lo.X && Q.X <= Hi.X && Q.Y >= Lo.Y && Q.Y <= Hi.Y;
		if (bIn) { Both(P, bClose); return; }
		for (int32 I = 0; I + 1 < P.Num(); I++) { FVector2f S[2] = {P[I], P[I + 1]}; if (ClipSegment(S[0], S[1], Lo, Hi)) Both(S, false); } };
	for (const azr::HudLine& L : List.lines)
	{
		TArray<FVector2f> P; P.Reserve(int32(L.pts.size()) + 1); for (const auto& Q : L.pts) P.Add(FVector2f(float(Q.first) * K, float(Q.second) * K)); const bool bClose = L.close && P.Num() > 2;
		if (L.dashOn <= 0) Stroke(P, L, bClose);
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
					else if (!Run.IsEmpty()) { Stroke(Run, L, false); Run.Reset(); }
					T += Go; At += Go;
				}
			}
			Stroke(Run, L, false);
		}
	}
	const FSlateResourceHandle White = FSlateApplication::Get().GetRenderer()->GetResourceHandle(*FCoreStyle::Get().GetBrush("GenericWhiteBox"));
	if (Glows.Ix.Num()) FSlateDrawElement::MakeCustomVerts(Out, Layer, White, Glows.V, Glows.Ix, nullptr, 0, 0);
	if (Cores.Ix.Num()) FSlateDrawElement::MakeCustomVerts(Out, Layer + 2, White, Cores.V, Cores.Ix, nullptr, 0, 0);
	for (const azr::HudFill& F : List.fills)
		FSlateDrawElement::MakeBox(Out, Layer + 2, G.ToPaintGeometry(FVector2f(float(F.w) * K, float(F.h) * K), FSlateLayoutTransform(FVector2f(float(F.x) * K, float(F.y) * K))), FCoreStyle::Get().GetBrush("WhiteBrush"), ESlateDrawEffect::None, Tint(FillColor[int32(F.col)], F.alpha));
	for (const azr::HudText& T : List.texts)
	{
		if (T.clip) Zone(T.cx0, T.cy0, T.cx1, T.cy1);
		PaintText(G, Out, Layer, T, K, Glow, Wide);
		if (T.clip) Out.PopClip();
	}
	return Layer + 2;
}
