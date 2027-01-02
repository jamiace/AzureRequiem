#include "SAzrFlightHud.h"

#include "AzrCpuParts.h"
#include "Fonts/CompositeFont.h"
#include "Fonts/FontMeasure.h"
#include "Framework/Application/SlateApplication.h"
#include "HAL/IConsoleManager.h"
#include "ImageUtils.h"
#include "Misc/Paths.h"
#include "Rendering/DrawElements.h"
#include "Styling/CoreStyle.h"

#include <cmath>

DECLARE_CYCLE_STAT(TEXT("Azr 抬頭顯示"), STAT_AzrHudPaint, STATGROUP_Slate);

namespace
{
// 顏色和光暈照抄網頁版 src/ui/CombatHUD.ts 的 C 與 halo()，順序同 azr::HudColor。改這裡之前先改網頁版
//   List 以後是打靶場的字（main.ts drawRangeHud）和中央橫條；深綠字沒有光暈
const FColor CoreColor[] = {FColor(0x86, 0xff, 0xb4), FColor(0xff, 0xd8, 0x66), FColor(0xff, 0x4d, 0x5e), FColor(0xf2, 0xff, 0xf7), FColor(0xff, 0x6f, 0x86), FColor(0x55, 0xd4, 0xff), FColor(134, 255, 180), FColor(255, 255, 255), FColor(200, 255, 220), FColor(90, 255, 150), FColor(255, 70, 100), FColor(8, 40, 22),
	FColor(2, 20, 11), FColor(70, 220, 130), FColor(110, 255, 170), FColor(120, 255, 170), FColor(255, 77, 94), FColor(120, 205, 255), FColor(255, 95, 105), FColor(160, 170, 175),
	FColor(255, 66, 52), FColor(242, 255, 247), FColor(0, 0, 0), FColor(232, 185, 92), FColor(216, 38, 44), FColor(185, 190, 196), FColor(241, 230, 214), FColor(244, 241, 236), FColor(238, 240, 242), FColor(244, 246, 248), FColor(4, 8, 14),
	FColor(70, 6, 10), FColor(170, 20, 28), FColor(0xff, 0x3a, 0x46), FColor(120, 20, 26), FColor(150, 255, 235), FColor(255, 34, 38), FColor(190, 255, 215), FColor(0xff, 0x2a, 0x3a), FColor(0x2a, 0xe6, 0xff), FColor(150, 0, 0), FColor(0xff, 0xcf, 0x4a)};      // 第三行是第二關：震盪束警告的底、鎖定那一下、亮格、熄掉的格、雷達漣漪、射擊軌道、干擾雪花、恢復時的紅青錯開、紅閃
//      // 第二行：雷達底、島、島的線、格線、作戰區邊界、任務成功、失敗、墜落的僚機
constexpr float CoreAlpha[] = {1, 1, 1, 1, 1, 1, .5f, .72f, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, .55f, 1, .82f, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1};
const FColor HaloColor[] = {FColor(50, 255, 140), FColor(255, 200, 60), FColor(255, 70, 100), FColor(190, 255, 225), FColor(255, 70, 100), FColor(70, 200, 255), FColor(50, 255, 140), FColor(255, 255, 255), FColor(50, 255, 140), FColor(50, 255, 140), FColor(255, 70, 100), FColor(8, 40, 22),
	FColor(2, 20, 11), FColor(70, 220, 130), FColor(110, 255, 170), FColor(50, 255, 140), FColor(255, 77, 94), FColor(120, 205, 255), FColor(255, 95, 105), FColor(50, 255, 140), FColor(255, 255, 255), FColor(50, 255, 140), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(255, 40, 40), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(0, 0, 0), FColor(255, 200, 60)};
constexpr float HaloAlpha[] = {.24f, .24f, .26f, .22f, .26f, .34f, .24f, .14f, .24f, .24f, .26f, 0, 0, 0, 0, .24f, 0, 0, 0, .24f, .55f, .24f, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, .45f, 0, 0, 0, 0, .24f};
static_assert(UE_ARRAY_COUNT(CoreColor) == int32(azr::HudColor::Count) && UE_ARRAY_COUNT(HaloColor) == int32(azr::HudColor::Count) && UE_ARRAY_COUNT(CoreAlpha) == int32(azr::HudColor::Count) && UE_ARRAY_COUNT(HaloAlpha) == int32(azr::HudColor::Count));
constexpr float HaloWidth = 4.5f;      // 光暈比線寬多少
TAutoConsoleVariable<float> CVarHudWide(TEXT("azr.HudGlowWide"), .24f, TEXT("字外面那層寬而淡的柔光多濃；0 只留貼著筆畫的光"));
constexpr float GlowBlur[] = {9, 4};      // 發光：抄網頁版 textGlow()，同色模糊兩層，寬 9 和 4
FLinearColor Tint(const FColor& C, double A) { FLinearColor L = FLinearColor::FromSRGBColor(C); L.A = float(A); return L; }

/** 寬 2*Half 的線模糊兩層之後，離中線 D、超出線頭 E 的地方多濃 */
float Blurred(float Half, float D, float E, float K)
{
	float Clear = 1; for (const float B : GlowBlur) { const float S = B * K / 2 * UE_SQRT_2; Clear *= 1 - (std::erf((D + Half) / S) - std::erf((D - Half) / S)) / 2 * std::erfc(E / S) / 2; }
	return 1 - Clear;
}

/** 線的橫切面：離線邊多遠、那裡多濃。線頭往外也用同一張表 */
struct FProfile
{
	float Half; TArray<float, TInlineAllocator<8>> Off, Cap; TArray<float, TInlineAllocator<48>> A;      // A[第幾列 * Off 個數 + 第幾點]，第 0 列是線身，後面是線頭各列
	template <typename Fn> FProfile(float InHalf, std::initializer_list<float> InOff, std::initializer_list<float> InCap, float Scale, Fn Alpha) : Half(InHalf)
	{
		for (float D : InOff) Off.Add(D * Scale); for (float C : InCap) Cap.Add(C * Scale);
		for (float D : Off) A.Add(Alpha(D, -1e6f)); for (float C : Cap) for (float D : Off) A.Add(Alpha(D, C));
	}
	/** 邊緣一個像素淡出的實心線；E：半個螢幕像素 */
	static FProfile Solid(float Half, float E) { return FProfile(Half, {-1, 1}, {-1, 1}, E, [](float D, float C) { return D < 0 && C < 0 ? 1.f : 0.f; }); }
	static FProfile Glow(float Half, float K) { return FProfile(Half, {0, 1.5f, 3.5f, 6, 10}, {-3, 0, 3, 9}, K, [=](float D, float C) { return D > 9.5f * K || C > 8.5f * K ? 0.f : Blurred(Half, Half + D, C, K); }); }
};

/** 一塊網格裝下所有線，照順序畫：發光、網頁版的淡光暈、亮線。轉角外側轉圓、內側收住不重疊 */
struct FLineMesh
{
	TArray<FSlateVertex> V; TArray<SlateIndex> Ix; const FSlateRenderTransform& Tr; int32 Prev = -1;
	explicit FLineMesh(const FSlateRenderTransform& InTr) : Tr(InTr) { V.Reserve(32768); Ix.Reserve(131072); }

	void Row(const FProfile& F, int32 R, const FVector2f& P, const FVector2f& Left, const FVector2f& Right, float LeftMax, float RightMax, const FColor& C, float A)
	{
		const int32 N = F.Off.Num(), At = V.Num(); V.AddUninitialized(2 * N); FSlateVertex* W = V.GetData() + At;
		for (int32 J = 0; J < N; J++)
		{
			const float O = FMath::Max(0.f, F.Half + F.Off[J]); FColor Dot = C; Dot.A = uint8(255 * FMath::Clamp(A * F.A[R * N + J], 0.f, 1.f) + .5f);
			W[N - 1 - J] = FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, P + Left * FMath::Min(O, LeftMax), FVector2f(.5f, .5f), FVector2f(1, 1), Dot);
			W[N + J] = FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, P + Right * FMath::Min(O, RightMax), FVector2f(.5f, .5f), FVector2f(1, 1), Dot);
		}
		if (Prev >= 0)
		{
			const int32 I0 = Ix.AddUninitialized(6 * (2 * N - 1)); SlateIndex* X = Ix.GetData() + I0;      // 先加長再取位址：寫成一行會先取到舊位址，索引超過預留的個數、陣列搬家那一格就可能畫出一條橫過畫面的雜線
			for (int32 I = 0; I + 1 < 2 * N; I++, X += 6) { X[0] = X[3] = SlateIndex(Prev + I); X[1] = SlateIndex(Prev + I + 1); X[2] = X[4] = SlateIndex(At + I + 1); X[5] = SlateIndex(At + I); }
		}
		Prev = At;
	}

	void Add(const FProfile& F, TConstArrayView<FVector2f> P, bool bClose, const FColor& C, float A)
	{
		const int32 N = P.Num(), Caps = F.Cap.Num(); if (N < 2 || A <= 0) return;
		bClose = bClose && N > 2; Prev = -1; constexpr float Far = 1e9f;
		const auto Side = [](const FVector2f& T) { return FVector2f(T.Y, -T.X); }; const auto Dir = [&](int32 I) { return (P[(I + 1) % N] - P[I % N]).GetSafeNormal(); };
		const auto End = [&](int32 I, const FVector2f& T, float Len, bool bStart) { for (int32 J = 0; J < Caps; J++) { const int32 E = bStart ? Caps - 1 - J : J; const float O = FMath::Max(F.Cap[E], -Len / 2); Row(F, E + 1, P[I] + T * (bStart ? -O : O), Side(T), -Side(T), Far, Far, C, A); } };
		if (!bClose) End(0, Dir(0), FVector2f::Distance(P[0], P[1]), true);
		for (int32 S = bClose ? 0 : 1; S < (bClose ? N + 1 : N - 1); S++)
		{
			const int32 I = S % N; const FVector2f T0 = Dir(I + N - 1), T1 = Dir(I), N0 = Side(T0), N1 = Side(T1); const float Turn = FMath::Atan2(T0.X * T1.Y - T0.Y * T1.X, FVector2f::DotProduct(T0, T1)), HalfTurn = FMath::Min(FMath::Abs(Turn) / 2, 1.4f);
			const float Miter = 1 / FMath::Cos(HalfTurn), Len = FMath::Min(FVector2f::Distance(P[I], P[(I + 1) % N]), FVector2f::Distance(P[I], P[(I + N - 1) % N])); const FVector2f Mid = (N0 + N1).GetSafeNormal() * Miter;
			const float InMax = HalfTurn < .01f ? Far : Len / (2 * FMath::Tan(HalfTurn)); const bool bRightIn = Turn > 0;      // 畫面座標 y 向下：正的轉角往右轉，右側是內側
			const int32 Fan = FMath::Abs(Turn) < .35f ? 0 : FMath::CeilToInt(FMath::Abs(Turn) / .5f);
			for (int32 Q = bClose && S == 0 ? Fan : 0; Q <= Fan; Q++)      // 封閉的線：起點的轉角留到繞回來再畫，不重複
			{
				const FVector2f Outer = Fan ? (bRightIn ? N0 : -N0).GetRotated(FMath::RadiansToDegrees(Turn * Q / Fan)) : bRightIn ? Mid : -Mid;
				if (bRightIn) Row(F, 0, P[I], Outer, -Mid, Far, InMax, C, A); else Row(F, 0, P[I], Mid, Outer, InMax, Far, C, A);
			}
		}
		if (!bClose) End(N - 1, Dir(N - 2), FVector2f::Distance(P[N - 1], P[N - 2]), false);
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

/** 一份清單裡所有字的光暈，一個字一個方塊，一次畫完 */
inline FColor Shadow(float A) { return FColor(30, 10, 0, uint8(255 * FMath::Clamp(A, 0.f, 1.f) + .5f)); }      // 火前面的字、線墊的深褐柔影
struct FGlowMesh { TArray<FSlateVertex> V; TArray<SlateIndex> Ix; };

void SAzrFlightHud::Construct(const FArguments&)
{
	SetVisibility(EVisibility::HitTestInvisible); SetCanTick(false); ForceVolatile(true);      // 每格都在動，不要存起來重用
	const FString File = FPaths::ConvertRelativePathToFull(FPaths::Combine(FPaths::ProjectContentDir(), TEXT("AzrWeather/Fonts/ShareTechMono-Regular.ttf")));
	if (FPaths::FileExists(File))
	{
		const TSharedRef<FStandaloneCompositeFont> F = MakeShared<FStandaloneCompositeFont>(NAME_None, File, EFontHinting::Default, EFontLoadingPolicy::LazyLoad); FString Zh = FPaths::ConvertRelativePathToFull(FPaths::EngineContentDir() / TEXT("Slate/Fonts/DroidSansFallback.ttf"));
		for (const TCHAR* W : {TEXT("C:/Windows/Fonts/msjh.ttc"), TEXT("C:/Windows/Fonts/msjhbd.ttc")}) if (FPaths::FileExists(W)) { Zh = W; break; }      // 中文和 ∞：網頁在 Windows 用的是微軟正黑體標準粗細（沒有指定粗體）；粗體的筆畫會把小字的縫填滿
		F->FallbackTypeface.Typeface.AppendFont(TEXT("Regular"), Zh, EFontHinting::Default, EFontLoadingPolicy::LazyLoad); Face = F;
		GlyphGlow = MakeUnique<FAzrGlyphGlow>(); GlyphGlow->AddFont(File); GlyphGlow->AddFont(Zh);
	}
	else UE_LOG(LogTemp, Warning, TEXT("抬頭顯示：找不到字型 %s，改用引擎的等寬字"), *File);
	// 演出的介紹：網頁在 Windows 用的是 Palatino Linotype 粗體，中文用正黑粗體
	FString Latin; for (const TCHAR* W : {TEXT("C:/Windows/Fonts/palab.ttf"), TEXT("C:/Windows/Fonts/timesbd.ttf"), TEXT("/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf")}) if (Latin.IsEmpty() && FPaths::FileExists(W)) Latin = W;
	if (!Latin.IsEmpty())
	{
		const TSharedRef<FStandaloneCompositeFont> F = MakeShared<FStandaloneCompositeFont>(NAME_None, Latin, EFontHinting::Default, EFontLoadingPolicy::LazyLoad); FString Zh = FPaths::ConvertRelativePathToFull(FPaths::EngineContentDir() / TEXT("Slate/Fonts/DroidSansFallback.ttf")); if (FPaths::FileExists(TEXT("C:/Windows/Fonts/msjhbd.ttc"))) Zh = TEXT("C:/Windows/Fonts/msjhbd.ttc");
		F->FallbackTypeface.Typeface.AppendFont(TEXT("Regular"), Zh, EFontHinting::Default, EFontLoadingPolicy::LazyLoad); Serif = F;
	}
	LoadPics();
}

void SAzrFlightHud::LoadPics()
{
	const auto Keep = [this](const FString& Name, UTexture2D* T) { if (!T) return; TSharedPtr<FPic> P = MakeShared<FPic>(); P->Tex.Reset(T); P->Brush.SetResourceObject(T); P->Brush.ImageSize = FVector2f(float(T->GetSizeX()), float(T->GetSizeY())); P->Brush.DrawAs = ESlateBrushDrawType::Image; Pics.Add(Name, P); };
	for (const TCHAR* N : {TEXT("J2"), TEXT("J3"), TEXT("J4"), TEXT("TY"), TEXT("CB"), TEXT("LG"), TEXT("RV"), TEXT("lumen_logo"), TEXT("lumen_title"), TEXT("cerberus_logo"), TEXT("cerberus_title"), TEXT("anzu_logo"), TEXT("anzu_title")})
	{
		const FString File = FPaths::Combine(FPaths::ProjectContentDir(), TEXT("AzrWeather/Story"), FString(N) + TEXT(".png")); UTexture2D* T = FPaths::FileExists(File) ? FImageUtils::ImportFileAsTexture2D(File) : nullptr;
		if (T) Keep(N, T); else UE_LOG(LogTemp, Warning, TEXT("無線電：少了圖 %s（要先跑 make_story.py）"), *File);
	}
	for (int32 I = 0; I < 4; I++)      // 電子花：96 點見方，一半的點透明
	{
		UTexture2D* T = UTexture2D::CreateTransient(96, 96, PF_B8G8R8A8); if (!T) continue; T->Filter = TF_Nearest; T->SRGB = true; FRandomStream R(I + 1); FColor* D = static_cast<FColor*>(T->GetPlatformData()->Mips[0].BulkData.Lock(LOCK_READ_WRITE));
		for (int32 J = 0; J < 96 * 96; J++) D[J] = FColor(255, 255, 255, R.FRand() < .5f ? uint8(R.RandRange(0, 255)) : 0); T->GetPlatformData()->Mips[0].BulkData.Unlock(); T->UpdateResource(); Keep(FString::Printf(TEXT("noise%d"), I), T);      // 網頁是「加上去」，這裡用白點照亮度當濃度蓋過去，看起來一樣
	}
}

/** 同一張圖的很多條併成一塊網格一次畫 */
void SAzrFlightHud::PaintImages(const FGeometry& G, FSlateWindowElementList& Out, int32 Layer, const azr::HudList& Src, float K) const
{
	const FSlateRenderTransform Tr = G.GetAccumulatedRenderTransform(); TArray<FSlateVertex> V; TArray<SlateIndex> Ix;
	for (size_t I = 0; I < Src.images.size();)
	{
		const char* Name = Src.images[I].name; V.Reset(); Ix.Reset(); const TSharedPtr<FPic>* P = Pics.Find(UTF8_TO_TCHAR(Name));
		for (; I < Src.images.size() && !FCStringAnsi::Strcmp(Src.images[I].name, Name); I++)
		{
			const azr::HudImage& M = Src.images[I]; const int32 At = V.Num(); const FColor C(255, 255, 255, uint8(255 * FMath::Clamp(M.alpha, 0., 1.) + .5));
			for (int32 J = 0; J < 4; J++) { const bool bR = J == 1 || J == 2, bB = J >= 2; V.Add(FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, FVector2f(float(M.x + (bR ? M.w : 0)) * K, float(M.y + (bB ? M.h : 0)) * K), FVector2f(float(bR ? M.u1 : M.u0), float(bB ? M.v1 : M.v0)), FVector2f(1, 1), C)); }
			for (const int32 J : {0, 1, 2, 0, 2, 3}) Ix.Add(SlateIndex(At + J));
		}
		if (P) FSlateDrawElement::MakeCustomVerts(Out, Layer, FSlateApplication::Get().GetRenderer()->GetResourceHandle((*P)->Brush), V, Ix, nullptr, 0, 0);
	}
}

void SAzrFlightHud::PaintText(const FGeometry& G, FSlateWindowElementList& Out, int32 Layer, const azr::HudText& T, float K, FGlowMesh& Glow) const
{
	const FString S = UTF8_TO_TCHAR(T.s.c_str()); float Want = float(T.px) * K; bool bZh = false; for (const TCHAR W : S) bZh |= W >= 0x3400 && W < 0xA000;
	if (bZh) Want = FMath::Max(Want, FMath::Min3(15.f, float(T.px), Want * 1.35f));      // 小視窗裡的中文：12 點放不下「擊、墜」的筆畫，放大到 15 點，最多三成半，也不比 1080 時大（1080 以上不變）【提案】
	const float Px = FMath::Max(9.f, FMath::RoundToFloat(Want)) * .75f;      // 字級是點，網頁是像素：差 0.75 倍
	FSlateFontInfo Font = Face.IsValid() ? FSlateFontInfo(Face, Px) : FCoreStyle::GetDefaultFontStyle("Mono", Px);
	if (T.serif && Serif.IsValid()) { Font = FSlateFontInfo(Serif, Px); Font.LetterSpacing = 113; }
	const FVector2f Size(FSlateApplication::Get().GetRenderer()->GetFontMeasureService()->Measure(S, Font)); const FVector2f At(float(T.x) * K - Size.X * (T.align + 1) * .5f, float(T.y) * K - Size.Y * .5f);
	if (T.serif)      // 演出的介紹：深色描邊，沒有發光
	{
		const auto Draw = [&](int32 L, float Shift, const FLinearColor& C) { FSlateDrawElement::MakeText(Out, L, G.ToPaintGeometry(Size + FVector2f(2 * Shift), FSlateLayoutTransform(At - FVector2f(Shift))), S, Font, ESlateDrawEffect::None, C); };
		const float Dpi = FMath::Max(.1f, G.GetAccumulatedLayoutTransform().GetScale()); const int32 Ring = FMath::Max(1, FMath::RoundToInt(float(T.px) * .07f * K));      // 引擎的外框只能是整數像素
		Font.OutlineSettings = FFontOutlineSettings(Ring, Tint(FColor::Black, .85f * float(T.alpha))); Draw(Layer, FMath::RoundToFloat(Ring * Dpi) / Dpi, FLinearColor(0, 0, 0, .0005f));      // 只要外框不要字（完全透明的字引擎會整個跳過，連外框也不畫）；加了外框的字會往右下推一個框寬，這裡推回來
		Font.OutlineSettings = FFontOutlineSettings::NoOutline; Draw(Layer + 1, 0, Tint(CoreColor[int32(T.col)], T.alpha)); return;
	}
	const int32 C = int32(T.col); const FPaintGeometry Geo = G.ToPaintGeometry(Size, FSlateLayoutTransform(At)); const float Dpi = FMath::Max(.1f, Geo.DrawScale);
	const FShapedGlyphSequenceRef Run = FSlateApplication::Get().GetRenderer()->GetFontCache()->ShapeUnidirectionalText(S, Font, Dpi, TextBiDi::ETextDirection::LeftToRight, ETextShapingMethod::KerningOnly);
	if (HaloAlpha[C] > 0 && GlyphGlow.IsValid())
	{
		const float Side = Px / .75f, Base = (Run->GetMaxTextHeight() + Run->GetTextBaseline()) / Dpi; FColor Col = HaloColor[C]; Col.A = uint8(255 * FMath::Clamp(float(T.alpha) * CoreAlpha[C], 0.f, 1.f) + .5f); float Pen = 0; const FSlateRenderTransform Tr = G.GetAccumulatedRenderTransform();
		const FVector2f Lo = T.clip ? FVector2f(float(T.cx0) * K, float(T.cy0) * K) : FVector2f(-1e9f), Hi = T.clip ? FVector2f(float(T.cx1) * K, float(T.cy1) * K) : FVector2f(1e9f);
		const TArray<FShapedGlyphEntry>& All = Run->GetGlyphsToRender(); const auto Seen = [&](int32 I) { return All.IsValidIndex(I) && All[I].bIsVisible; }; const float Blend = .13f * Side, Wide = CVarHudWide.GetValueOnAnyThread() * FMath::Clamp((float(T.px) - 10) / 16, .4f, 1.f);      // 小字的柔光淡一點，僚機名字在白雲前才讀得出來
		for (int32 N = 0; N < All.Num(); N++)
		{
			const FShapedGlyphEntry& E = All[N]; const float X0 = At.X + Pen / Dpi, X1 = X0 + E.XAdvance / Dpi; Pen += E.XAdvance; if (!E.bIsVisible || !S.IsValidIndex(E.SourceIndex)) continue;
			const FAzrGlyphGlow::FCell Q = GlyphGlow->Find(S[E.SourceIndex]); if (!Q.bInk) continue;
			if (Wide > 0)      // 寬的柔光先畫在底下；相鄰的字本來就該連成一片，不用接手
			{
				const FVector2f W0(X0 - FAzrGlyphGlow::WidePad * Side, At.Y + Base - (FAzrGlyphGlow::WidePad + FAzrGlyphGlow::Ascent) * Side), W1 = W0 + FVector2f(FAzrGlyphGlow::WideSpan * Side), A = FVector2f::Max(W0, Lo), B = FVector2f::Min(W1, Hi);
				if (A.X < B.X && A.Y < B.Y)
				{
					FColor Dot = Col; Dot.A = uint8(Col.A * Wide + .5f); const int32 I0 = Glow.V.Num();
					for (int32 J = 0; J < 4; J++) { const FVector2f P(J & 1 ? B.X : A.X, J & 2 ? B.Y : A.Y); Glow.V.Add(FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, P, Q.Wide0 + (P - W0) / (W1 - W0) * (Q.Wide1 - Q.Wide0), FVector2f(1, 1), Dot)); }
					for (const int32 J : {0, 1, 3, 0, 3, 2}) Glow.Ix.Add(SlateIndex(I0 + J));
				}
			}
			// 隔壁有字的那一側，光在兩個字的交界互相接手，不會兩份疊在一起把字距填滿
			const FVector2f P0(X0 - FAzrGlyphGlow::Pad * Side, At.Y + Base - (FAzrGlyphGlow::Pad + FAzrGlyphGlow::Ascent) * Side), P1 = P0 + FVector2f(FAzrGlyphGlow::Span * Side); const float Y0 = FMath::Max(P0.Y, Lo.Y), Y1 = FMath::Min(P1.Y, Hi.Y); if (Y0 >= Y1) continue;
			TArray<FVector2f, TInlineAllocator<8>> Cut;      // X＝位置，Y＝幾成
			if (Seen(N - 1)) { Cut.Add({X0 - Blend, 0}); Cut.Add({X0, .35f}); Cut.Add({X0 + Blend, 1}); } else Cut.Add({P0.X, 1});
			if (Seen(N + 1)) { Cut.Add({FMath::Max(X1 - Blend, Cut.Last().X), 1}); Cut.Add({X1, .35f}); Cut.Add({X1 + Blend, 0}); } else Cut.Add({P1.X, 1});
			int32 Before = -1;
			for (const FVector2f& W : Cut)
			{
				const float X = FMath::Clamp(W.X, Lo.X, Hi.X); FColor Dot = Col; Dot.A = uint8(Col.A * W.Y + .5f); const int32 I0 = Glow.V.Num();
				for (const float Y : {Y0, Y1}) Glow.V.Add(FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, FVector2f(X, Y), Q.Uv0 + (FVector2f(X, Y) - P0) / (P1 - P0) * (Q.Uv1 - Q.Uv0), FVector2f(1, 1), Dot));
				if (Before >= 0) for (const int32 J : {Before, I0, I0 + 1, Before, I0 + 1, Before + 1}) Glow.Ix.Add(SlateIndex(J));
				Before = I0;
			}
		}
	}
	const int32 Fills = CVarHudWide.GetValueOnAnyThread() > 0 && HaloAlpha[C] > 0 && (!bZh || K >= 1) ? 2 : 1;      // 網頁版 textGlow() 也是同一行字填兩次：細筆畫的邊才夠實，字比光亮。小視窗的中文只填一次，筆畫才不會黏在一起
	for (int32 N = 0; N < Fills; N++) FSlateDrawElement::MakeShapedText(Out, Layer + 1, Geo, Run, ESlateDrawEffect::None, Tint(CoreColor[C], T.alpha * CoreAlpha[C]), FLinearColor::Transparent);
}

void SAzrFlightHud::PaintGlow(FSlateWindowElementList& Out, int32 Layer, FGlowMesh& Glow) const
{
	if (Glow.Ix.IsEmpty() || !GlyphGlow.IsValid()) return;
	GlyphGlow->Flush();
	if (Bright > .002)      // 同一份光暈的形狀先墊一層深褐，亮的光暈收淡【提案】
	{
		TArray<FSlateVertex> Ink = Glow.V; for (FSlateVertex& V : Ink) V.Color = Shadow(V.Color.A / 255.f * float(Bright)); for (FSlateVertex& V : Glow.V) V.Color.A = uint8(V.Color.A * (1 - .45 * Bright) + .5);
		FSlateDrawElement::MakeCustomVerts(Out, Layer, FSlateApplication::Get().GetRenderer()->GetResourceHandle(GlyphGlow->GetBrush()), Ink, Glow.Ix, nullptr, 0, 0);
	}
	FSlateDrawElement::MakeCustomVerts(Out, Layer, FSlateApplication::Get().GetRenderer()->GetResourceHandle(GlyphGlow->GetBrush()), Glow.V, Glow.Ix, nullptr, 0, 0);
}

/** 一份清單：塗滿的面、線、實心塊、字，照這個順序疊 */
int32 SAzrFlightHud::PaintList(const FGeometry& G, FSlateWindowElementList& Out, int32 Layer, const azr::HudList& Src, float K) const
{
	auto Zone = [&](double X0, double Y0, double X1, double Y1) { Out.PushClip(FSlateClippingZone(G.ToPaintGeometry(FVector2f(float(X1 - X0) * K, float(Y1 - Y0) * K), FSlateLayoutTransform(FVector2f(float(X0) * K, float(Y0) * K))))); };
	const FSlateBrush* Solid = FCoreStyle::Get().GetBrush("WhiteBrush");
	if (!Src.images.empty()) PaintImages(G, Out, Layer, Src, K);
	const FSlateRenderTransform Tr = G.GetAccumulatedRenderTransform(); FLineMesh Mesh(Tr); const float Edge = .5f / FMath::Max(.1f, G.GetAccumulatedLayoutTransform().GetScale());
	const auto Stroke = [&](TConstArrayView<FVector2f> P, const azr::HudLine& L, bool bClose) {
		if (P.Num() < 2) return; const float W = FMath::Max(1.f, float(L.width) * K); const int32 C = int32(L.col);
		const FProfile Glow = FProfile::Glow(W / 2, K), Halo = FProfile::Solid((W + HaloWidth * K) / 2, Edge), Core = FProfile::Solid(W / 2, Edge); const float A = float(L.alpha);
		const auto Both = [&](TConstArrayView<FVector2f> Q, bool b) { if (L.plain) { Mesh.Add(Core, Q, b, CoreColor[C], A * CoreAlpha[C]); return; } if (Bright > .002) Mesh.Add(Glow, Q, b, Shadow(1), .8f * A * float(Bright)); Mesh.Add(Glow, Q, b, CoreColor[C], A * CoreAlpha[C] * float(1 - .45 * Bright)); Mesh.Add(Halo, Q, b, HaloColor[C], HaloAlpha[C] * A); Mesh.Add(Core, Q, b, CoreColor[C], A * CoreAlpha[C]); };
		if (!L.clip) { Both(P, bClose); return; }
		const FVector2f Lo(float(L.cx0) * K, float(L.cy0) * K), Hi(float(L.cx1) * K, float(L.cy1) * K); bool bIn = true; for (const FVector2f& Q : P) bIn &= Q.X >= Lo.X && Q.X <= Hi.X && Q.Y >= Lo.Y && Q.Y <= Hi.Y;
		if (bIn) { Both(P, bClose); return; }
		for (int32 I = 0; I + 1 < P.Num(); I++) { FVector2f S[2] = {P[I], P[I + 1]}; if (ClipSegment(S[0], S[1], Lo, Hi)) Both(S, false); } };
	for (const azr::HudQuad& Q : Src.quads)      // 塗滿的面畫在線的底下
	{
		FColor C = CoreColor[int32(Q.col)]; const int32 At = Mesh.V.Num(); for (int32 I = 0; I < 4; I++) { const bool bRight = I == 1 || I == 2; C.A = uint8(255 * FMath::Clamp((I >= 2 && Q.b[0] >= 0 ? Q.b[bRight] : Q.a[bRight]) * CoreAlpha[int32(Q.col)], 0., 1.) + .5); Mesh.V.Add(FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, FVector2f(float(Q.p[I * 2]) * K, float(Q.p[I * 2 + 1]) * K), FVector2f(.5f, .5f), FVector2f(1, 1), C)); }
		for (const int32 I : {0, 1, 2, 0, 2, 3}) Mesh.Ix.Add(SlateIndex(At + I));
	}
	for (const azr::HudLine& L : Src.lines)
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
	if (Mesh.Ix.Num()) FSlateDrawElement::MakeCustomVerts(Out, Layer + 1, White, Mesh.V, Mesh.Ix, nullptr, 0, 0);
	for (const azr::HudFill& F : Src.fills)
		FSlateDrawElement::MakeBox(Out, Layer + 1, G.ToPaintGeometry(FVector2f(float(F.w) * K, float(F.h) * K), FSlateLayoutTransform(FVector2f(float(F.x) * K, float(F.y) * K))), Solid, ESlateDrawEffect::None, Tint(CoreColor[int32(F.col)], F.alpha * CoreAlpha[int32(F.col)]));
	FGlowMesh Glow; for (const azr::HudText& T : Src.texts)
	{
		if (T.clip) Zone(T.cx0, T.cy0, T.cx1, T.cy1);
		PaintText(G, Out, Layer + 2, T, K, Glow);
		if (T.clip) Out.PopClip();
	}
	PaintGlow(Out, Layer + 2, Glow);
	return Layer + 3;
}

/** 網頁版是後製著色器裡改顏色，這裡用一張 24×14 格、每個角自己有濃度的網格蓋上去：不多畫全螢幕的圖 */
void SAzrFlightHud::PaintFeel(const FGeometry& G, FSlateWindowElementList& Out, int32 Layer) const
{
	constexpr int32 Nx = 24, Ny = 14; const FVector2f Sz(G.GetLocalSize()); const float Asp = Sz.X / FMath::Max(1.f, Sz.Y); const FSlateRenderTransform Tr = G.GetAccumulatedRenderTransform(); TArray<FSlateVertex> V; TArray<SlateIndex> Ix;
	const auto Ease = [](double A, double B, double X) { const double T = FMath::Clamp((X - A) / (B - A), 0.0, 1.0); return T * T * (3 - 2 * T); };
	for (int32 Y = 0; Y <= Ny; Y++) for (int32 X = 0; X <= Nx; X++)
	{
		const double Qx = (double(X) / Nx - .5) * Asp * .62, Qy = double(Y) / Ny - .5, D = Qx * Qx + Qy * Qy, Dark = Ease(.06, .42, D) * .14 * FMath::Min(1.0, Danger * 10), Hot = Ease(.08, .40, D) * Danger * .8;      // 畫面變成 色×(.55,.12,.10)＋(.30,.015,.01)
		const double A = 1 - (1 - Dark) * (1 - Hot), H = A > 1e-4 ? Hot / A : 0; const FColor C(uint8(255 * .375 * H), uint8(255 * .019 * H), uint8(255 * .0125 * H), uint8(255 * A + .5));
		V.Add(FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, FVector2f(Sz.X * X / Nx, Sz.Y * Y / Ny), FVector2f(.5f, .5f), FVector2f(1, 1), C));
		if (X < Nx && Y < Ny) { const int32 I = Y * (Nx + 1) + X; for (const int32 K : {I, I + 1, I + Nx + 2, I, I + Nx + 2, I + Nx + 1}) Ix.Add(SlateIndex(K)); }
	}
	FSlateDrawElement::MakeCustomVerts(Out, Layer, FSlateApplication::Get().GetRenderer()->GetResourceHandle(*FCoreStyle::Get().GetBrush("GenericWhiteBox")), V, Ix, nullptr, 0, 0);
	if (Flash > .002 || bWarm) FSlateDrawElement::MakeBox(Out, Layer, G.ToPaintGeometry(), FCoreStyle::Get().GetBrush("WhiteBrush"), ESlateDrawEffect::None, FLinearColor(1, .86f, .66f, float(FMath::Max(Flash, .002))));      // 網頁是加上去，這裡是蓋過去，亮的地方會淡一點
	if (Hit > .002) FSlateDrawElement::MakeBox(Out, Layer, G.ToPaintGeometry(), FCoreStyle::Get().GetBrush("WhiteBrush"), ESlateDrawEffect::None, FLinearColor(FColor(245, 22, 32)).CopyWithNewOpacity(float(Hit)));      // 被震盪束打中的紅閃
}

int32 SAzrFlightHud::OnPaint(const FPaintArgs&, const FGeometry& G, const FSlateRect&, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle&, bool) const
{
	SCOPE_CYCLE_COUNTER(STAT_AzrHudPaint); const azrcpu::FScope Cpu(azrcpu::HudPaint);
	const float K = float(G.GetLocalSize().Y / 1080.0); if (K <= 0) return Layer;
	if (GlyphGlow.IsValid()) GlyphGlow->Step(bWarm ? 12.0 : .1);      // 讀取時一格做 12 毫秒；沒做完就起飛的話，一格一個字慢慢補
	if (Danger > .002 || Flash > .002 || Hit > .002 || bWarm) PaintFeel(G, Out, Layer);
	if (bWarm && List.Empty())      // 幾乎看不見地畫一次，字型貼圖就做好了
	{
		FGlowMesh Glow; const auto Make = [&](const char* S, double Px, azr::HudColor C) { azr::HudText T; T.s = S; T.x = 100; T.y = 100; T.px = Px; T.col = C; T.align = -1; T.alpha = .004; PaintText(G, Out, Layer, T, K, Glow); };
		Make("0123456789SPEEDALTNW", 25, azr::HudColor::Hud); Make("-0123456789", 15, azr::HudColor::Hud); Make("A/B", 17, azr::HudColor::Warn); Make("PULL UP STALL", 30, azr::HudColor::Alert);
		for (const azr::HudColor C : {azr::HudColor::Hud, azr::HudColor::Tgt, azr::HudColor::Dim}) { Make("0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ-×", 16, C); Make("0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ-×", 20, C); }
		Make("GUNMSLQA4FLRDMG0123456789%->∞", 27, azr::HudColor::Hud); Make("0123456789%-", 27, azr::HudColor::Dim); Make("MSLQA4READY", 22, azr::HudColor::Hud); Make("SHOOT", 25, azr::HudColor::Hud); Make("NEXT", 15, azr::HudColor::Hud);
		Make("ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789%", 25, azr::HudColor::BandText); Make("0123456789 READYSTHIPMCF.s×", 15, azr::HudColor::List); Make("HITS 0123456789", 20, azr::HudColor::Hud);
		Make("MISSILE ALERT", 30, azr::HudColor::Alert); Make("WARNING", 28, azr::HudColor::Alert); Make("CRITICAL", 22, azr::HudColor::Alert); Make("LASER WARNINGAAFIRE", 26, azr::HudColor::Alert); Make("SYSTEM REBOOTUNKNOWN ALERT", 30, azr::HudColor::Alert); Make("00:123456789", 40, azr::HudColor::Alert); Make("SHOCK WARNING", 19, azr::HudColor::Alert); Make("INCOMING SHOCK WAVE", 13, azr::HudColor::Alert); Make(TCHAR_TO_UTF8(TEXT("倒數12秒鎖定打前置量（預測位）你當下的")), 13, azr::HudColor::Alert); Make("MODE AB", 16, azr::HudColor::Alert); Make("ANZU ENGINES 0123456789/SHOCK GEN", 16, azr::HudColor::Warn); Make("0123456789. KM", 26, azr::HudColor::Hud); Make("0123456789. KM", 26, azr::HudColor::Warn); Make("0123456789. KM", 26, azr::HudColor::Alert); Make("LOST", 11, azr::HudColor::Friend); Make(TCHAR_TO_UTF8(TEXT("ANZU → FIRING POSITION OPTICAL CAMOUFLAGE ACTIVE ANALYZE — CLOSE 1,000%")), 15, azr::HudColor::Dim); Make("ANALYZING 0123456789%", 15, azr::HudColor::Warn); Make("OUT OF AREA 0123456789", 24, azr::HudColor::Alert); Make("RETURN TO COMBAT AREA", 22, azr::HudColor::Warn);
		Make("TIME: SCORE TARGET <> + 0123456789 ABDFHJKLNPQUVWXYZ-", 26, azr::HudColor::Hud); Make("NESWADCFTOYRMBPI 0123456789:", 18, azr::HudColor::Hud); Make("NESW", 22, azr::HudColor::Hud); Make("0123456789 AREMP", 18, azr::HudColor::Dim); Make("MISSION ACCOMPLISHED FAILED", 25, azr::HudColor::White);
		for (const double Px : {15., 16., 19., 20., 22., 32., 36.}) { Make("YELOWSIGHKPNATURTC 0123456789:.%/", Px, azr::HudColor::Sigh); Make("0123456789./ TARGELOSFIHDNY", Px, azr::HudColor::Alert); }      // 第三關
		Make("FRIENDLY FIRE DEFENSES COMPROMISED IFF UNRELIABLE CHECK", 17, azr::HudColor::Alert); Make("SENSORY ATTACK", 28, azr::HudColor::Alert); Make("SENSOR DAMAGE CONTACT JUMP", 24, azr::HudColor::Warn); Make("CENTER INTEGRITY EVAC DONE 0123456789%", 16, azr::HudColor::Friend);
		Make(TCHAR_TO_UTF8(TEXT("晴多雲海陰雨雷霧超級好天氣")), 18, azr::HudColor::Hud); Make("DAMAGE COCKPITFUSELAGEWINGTAILPROXIMITYBURSTDIRECTHIT熱焰彈誘開了來襲飛彈", 22, azr::HudColor::White);
		PaintGlow(Out, Layer, Glow);
	}
	if (List.Empty()) return Layer;
	const FSlateBrush* Solid = FCoreStyle::Get().GetBrush("WhiteBrush");
	if (!List.cine) FSlateDrawElement::MakeBox(Out, Layer, G.ToPaintGeometry(), Solid, ESlateDrawEffect::None, Tint(FColor(0, 7, 4), .2 * (1 - Bleach) * Shade));      // 網頁版：整體畫面壓暗一點，凸顯 HUD 的發光感。核爆閃光那一下不壓，不然全白只會是灰的
	for (const azr::HudLayer& R : List.layers)      // 雷達：只在自己的框裡
	{
		Out.PushClip(FSlateClippingZone(G.ToPaintGeometry(FVector2f(float(R.x1 - R.x0) * K, float(R.y1 - R.y0) * K), FSlateLayoutTransform(FVector2f(float(R.x0) * K, float(R.y0) * K)))));
		Layer = PaintList(G, Out, Layer + 1, R.list, K); Out.PopClip();
	}
	Layer = PaintList(G, Out, Layer + 1, List, K); for (const azr::HudLayer& R : List.over) Layer = PaintList(G, Out, Layer + 1, R.list, K);
	if (List.veil > 0) FSlateDrawElement::MakeBox(Out, ++Layer, G.ToPaintGeometry(), Solid, ESlateDrawEffect::None, FLinearColor(0, 0, 0, float(List.veil)));      // 第三關的全盲：連抬頭顯示一起蓋掉
	return Layer;
}
