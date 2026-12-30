// 選單共用的顏色、字型、圖和畫圖工具。只給 Ui/SAzrMenu.cpp、Ui/AzrSortiePage.cpp 用
#pragma once
#include "Ui/SAzrMenu.h"
#include "Brushes/SlateDynamicImageBrush.h"
#include "Brushes/SlateRoundedBoxBrush.h"
#include "Fonts/CompositeFont.h"
#include "Fonts/FontMeasure.h"
#include "Framework/Application/SlateApplication.h"
#include "HAL/PlatformApplicationMisc.h"
#include "HAL/PlatformProcess.h"
#include "HAL/PlatformTime.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Rendering/DrawElements.h"
#include "Styling/CoreStyle.h"
#include <cmath>

using azrui::FSettings;
namespace
{
// 顏色照抄 src/styles.css 最上面的變數；暫停畫面（.acpause）自己換了一套，記在 Ac
constexpr FColor Line(0x2f, 0x47, 0x64), Ink(0xe9, 0xef, 0xf3), Muted(0x94, 0xa7, 0xba), Signal(0xf4, 0xc4, 0x30), Friend(0x5f, 0xbc, 0xff), Hostile(0xff, 0x6a, 0x55), Ok(0x8d, 0xff, 0xa0), Panel(0x17, 0x26, 0x3a), Panel2(0x1e, 0x31, 0x49), Well(0x0f, 0x1b, 0x29), SegBack(0x0d, 0x18, 0x25), OnSignal(0x1a, 0x14, 0x00);
namespace Ac { constexpr FColor Cyan(0x9f, 0xdc, 0xff), Silver(0xee, 0xf4, 0xfa), Dim(185, 210, 235), Edge(120, 185, 255); }
constexpr FColor White(255, 255, 255), Black(0, 0, 0), Native(59, 59, 59), NativeEdge(133, 133, 133);      // Native：瀏覽器自己畫的下拉選單、輸入框（深色）
const TCHAR* WeatherName[] = {TEXT("晴"), TEXT("多雲"), TEXT("陰"), TEXT("雨"), TEXT("雷雨"), TEXT("霧"), TEXT("超級好天氣")};      // 前六個順序同 azrw::EWeather；最後一個＝晴＋azr.VividDay 1，隨機換天氣不會抽到
enum EWeight { Regular, Semi, Bold, Serif, Mono };
FLinearColor Tint(const FColor& C, float A) { FLinearColor L = FLinearColor::FromSRGBColor(C); L.A = A; return L; }
FColor WithA(FColor C, float A) { C.A = uint8(FMath::Clamp(A, 0.f, 1.f) * 255 + .5f); return C; }
struct FStop { float T; FColor C; float A; };
FColor At(TConstArrayView<FStop> S, float T)
{
	for (int32 I = 0; I + 1 < S.Num(); I++) if (T <= S[I + 1].T) { const float K = FMath::Clamp((T - S[I].T) / FMath::Max(1e-6f, S[I + 1].T - S[I].T), 0.f, 1.f), A = FMath::Lerp(S[I].A, S[I + 1].A, K); return WithA(FColor(uint8(FMath::Lerp(float(S[I].C.R), float(S[I + 1].C.R), K)), uint8(FMath::Lerp(float(S[I].C.G), float(S[I + 1].C.G), K)), uint8(FMath::Lerp(float(S[I].C.B), float(S[I + 1].C.B), K))), A); }
	return WithA(S.Last().C, S.Last().A);
}
float Mask(TConstArrayView<FVector2f> S, float T) { for (int32 I = 0; I + 1 < S.Num(); I++) if (T <= S[I + 1].X) return FMath::Lerp(S[I].Y, S[I + 1].Y, (T - S[I].X) / (S[I + 1].X - S[I].X)); return S.Last().Y; }
float Ease(double T) { T = FMath::Clamp(T, 0.0, 1.0); return float(1 - (1 - T) * (1 - T)); }      // ease-out
FString Pct(double V) { return FString::Printf(TEXT("%d%%"), FMath::RoundToInt32(V * 100)); }
FString Two(double V) { return FString::Printf(TEXT("%.2f"), V); }
float InOut(double T) { T = FMath::Clamp(T, 0.0, 1.0); return float(T * T * (3 - 2 * T)); }      // ease-in-out
enum ELook { LookNormal, LookPrimary, LookGhost, LookDanger, LookAcPrimary, LookAc };

struct FPic { const TCHAR* Name; float W, H, Pad; };      // Pad：發亮版四周多留幾點（make_ui.py 印出來的）
enum EPic { PicBack, PicBlur, PicPanel, PicPress, PicArrow, PicBar, PicStart, PicOption, PicCredits, PicExit, PicCount };
const FPic Pics[PicCount] = {{TEXT("background"), 1672, 941, 0}, {TEXT("background_blur"), 1672, 941, 0}, {TEXT("menu_panel"), 520, 250, 0}, {TEXT("press_any_key"), 616, 207, 14}, {TEXT("select_arrow"), 63, 64, 0}, {TEXT("select_bar"), 479, 185, 0}, {TEXT("choice_start"), 455, 160, 43}, {TEXT("choice_option"), 627, 160, 43}, {TEXT("choice_credits"), 612, 160, 43}, {TEXT("choice_exit"), 111, 74, 23}};
}

/** 字型和圖 */
struct SAzrMenu::FFace
{
	FString Dir; TMap<FString, TSharedPtr<FSlateDynamicImageBrush>> Art;      // 出擊準備頁的大圖：用到才讀，離開那一頁就放掉
	const TSharedPtr<FSlateDynamicImageBrush>& Big(const FString& Name, float W, float H) { if (const TSharedPtr<FSlateDynamicImageBrush>* B = Art.Find(Name)) return *B; const FString P = Dir + Name + TEXT(".png"); return Art.Add(Name, FPaths::FileExists(P) ? MakeShared<FSlateDynamicImageBrush>(FName(*P), FVector2D(W, H)).ToSharedPtr() : nullptr); }
	TSharedPtr<const FCompositeFont> Font; TSharedPtr<FSlateDynamicImageBrush> Pic[PicCount], Glow[PicCount], Pic4K[PicCount], Glow4K[PicCount];
	FFace()
	{
		const TSharedRef<FStandaloneCompositeFont> F = MakeShared<FStandaloneCompositeFont>(); const FString Ttf = FPaths::ConvertRelativePathToFull(FPaths::Combine(FPaths::ProjectContentDir(), TEXT("AzrWeather/Fonts/SairaSemiCondensed-")));
		const TCHAR* Name[] = {TEXT("Regular"), TEXT("SemiBold"), TEXT("Bold")}; for (const TCHAR* N : Name) if (FPaths::FileExists(Ttf + N + TEXT(".ttf"))) F->DefaultTypeface.AppendFont(N, Ttf + N + TEXT(".ttf"), EFontHinting::Default, EFontLoadingPolicy::LazyLoad);
		const auto First = [](std::initializer_list<const TCHAR*> L) { for (const TCHAR* P : L) if (FPaths::FileExists(P)) return FString(P); return FString(); };
		// 中文：網頁在 Windows 用的是系統的微軟正黑體；粗的那兩級都是 Bold
		const FString Zh = First({TEXT("C:/Windows/Fonts/msjh.ttc"), TEXT("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc")}), ZhBold = First({TEXT("C:/Windows/Fonts/msjhbd.ttc"), TEXT("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc")});
		const FString Fall = FPaths::ConvertRelativePathToFull(FPaths::EngineContentDir() / TEXT("Slate/Fonts/DroidSansFallback.ttf"));
		F->FallbackTypeface.Typeface.AppendFont(Name[0], Zh.IsEmpty() ? Fall : Zh, EFontHinting::Default, EFontLoadingPolicy::LazyLoad); for (int32 I = 1; I < 3; I++) F->FallbackTypeface.Typeface.AppendFont(Name[I], ZhBold.IsEmpty() ? Fall : ZhBold, EFontHinting::Default, EFontLoadingPolicy::LazyLoad);
		// 襯線大字：網頁的字型清單在 Windows 上第一個有的是 Palatino Linotype
		const FString Se = First({TEXT("C:/Windows/Fonts/palab.ttf"), TEXT("C:/Windows/Fonts/timesbd.ttf"), TEXT("/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf")}); F->DefaultTypeface.AppendFont(TEXT("Serif"), Se.IsEmpty() ? Ttf + TEXT("Bold.ttf") : Se, EFontHinting::Default, EFontLoadingPolicy::LazyLoad);
		// 戰果報告：網頁版用 Share Tech Mono，中文是正黑
		const FString Mn = FPaths::ConvertRelativePathToFull(FPaths::Combine(FPaths::ProjectContentDir(), TEXT("AzrWeather/Fonts/ShareTechMono-Regular.ttf"))); F->DefaultTypeface.AppendFont(TEXT("Mono"), Mn, EFontHinting::Default, EFontLoadingPolicy::LazyLoad); F->FallbackTypeface.Typeface.AppendFont(TEXT("Mono"), Zh.IsEmpty() ? Fall : Zh, EFontHinting::Default, EFontLoadingPolicy::LazyLoad);
		Font = F;
		const FString Ui = FPaths::ConvertRelativePathToFull(FPaths::Combine(FPaths::ProjectContentDir(), TEXT("AzrWeather/Ui/"))); const auto Load = [](const FString& P, float W, float H) { return FPaths::FileExists(P) ? MakeShared<FSlateDynamicImageBrush>(FName(*P), FVector2D(W, H)).ToSharedPtr() : TSharedPtr<FSlateDynamicImageBrush>(); };
		for (int32 I = 0; I < PicCount; I++) { const FPic& Q = Pics[I]; Pic[I] = Load(Ui + Q.Name + TEXT(".png"), Q.W, Q.H); if (Q.Pad > 0) Glow[I] = Load(Ui + Q.Name + TEXT("_glow.png"), Q.W + 2 * Q.Pad, Q.H + 2 * Q.Pad); if (I >= PicStart) { Pic4K[I] = Load(Ui + Q.Name + TEXT("_4k.png"), Q.W, Q.H); Glow4K[I] = Load(Ui + Q.Name + TEXT("_glow_4k.png"), Q.W + 2 * Q.Pad, Q.H + 2 * Q.Pad); } }
		Dir = Ui; if (!Pic[PicBack]) UE_LOG(LogTemp, Warning, TEXT("選單：找不到標題的圖 %s，改用文字"), *Ui);
	}
	FSlateFontInfo Info(float Px, EWeight W) const { static const FName N[] = {TEXT("Regular"), TEXT("SemiBold"), TEXT("Bold"), TEXT("Serif"), TEXT("Mono")}; return FSlateFontInfo(Font, Px * .75f, N[W]); }      // 字級是點，網頁是像素
};

/** 畫圖。Out 是空的時候只量字、不畫（拿項目清單用） */
struct SAzrMenu::FPainter
{
	const FFace& Face; const FGeometry* G = nullptr; FSlateWindowElementList* Out = nullptr; int32 L = 0; float K = 1, A = 1;
	explicit FPainter(const FFace& F) : Face(F) {}
	FPaintGeometry Geo(float X, float Y, float W, float H) const { return G->ToPaintGeometry(FVector2f(W * K, H * K), FSlateLayoutTransform(FVector2f(X * K, Y * K))); }
	void Box(float X, float Y, float W, float H, const FColor& C, float Al = 1) { if (Out && Al * A > 0) FSlateDrawElement::MakeBox(*Out, L++, Geo(X, Y, W, H), FCoreStyle::Get().GetBrush("GenericWhiteBox"), ESlateDrawEffect::None, Tint(C, Al * A)); }
	void Frame(float X, float Y, float W, float H, float T, const FColor& C, float Al = 1) { Box(X, Y, W, T, C, Al); Box(X, Y + H - T, W, T, C, Al); Box(X, Y + T, T, H - 2 * T, C, Al); Box(X + W - T, Y + T, T, H - 2 * T, C, Al); }
	void Round(float X, float Y, float W, float H, float R, const FColor& Fill, float Fa, const FColor& Edge, float Ea = 1, float T = 1)
	{
		if (!Out) return; const FSlateRoundedBoxBrush B(Tint(Fill, 1), R * K, Tint(Edge, Ea * A), T * K); FSlateDrawElement::MakeBox(*Out, L++, Geo(X, Y, W, H), &B, ESlateDrawEffect::None, Tint(Fill, Fa * A));
	}
	/** 方塊往外淡掉的柔光（box-shadow、drop-shadow 的模糊）：圓角框由大到小疊，每 1 px 一圈，補到那個距離該有的濃度。Std＝模糊的標準差，Fill＝方塊實心的比例 */
	void Glow(float X, float Y, float W, float H, const FColor& C, float Al, float Std, float Fill = 1)
	{
		if (!Out) return; const float Q = Std * UE_SQRT_2, Lo = FMath::Min(W, H), Hi = FMath::Max(W, H), Top = Al * Fill * std::erf(Hi * .5f / Q); float Had = 0;
		for (float E = FMath::CeilToFloat(Std * 2.4f); E > -Lo * .5f; E -= 1)
		{
			const float D = E - .5f, Want = Top * .5f * (std::erf((Lo + D) / Q) - std::erf(D / Q)), One = (Want - Had) / (1 - Had); if (One < .008f) continue;      // 太淡的一圈畫面存不下（8 位元），累積到夠了才畫
			Round(X - E, Y - E, W + 2 * E, H + 2 * E, FMath::Max(E, 0.f) + Lo * .25f, C, One, C, 0, 0); Had = Want;
		}
	}
	void Image(const TSharedPtr<FSlateDynamicImageBrush>& B, float X, float Y, float W, float H, float Al = 1, float Bright = 1) { if (Out && B && Al * A > 0) { const float V = FMath::Pow(Bright, 2.2f); FSlateDrawElement::MakeBox(*Out, L++, Geo(X, Y, W, H), B.Get(), ESlateDrawEffect::None, FLinearColor(V, V, V, Al * A)); } }
	/** 直條網格：X 由左到右幾個切點，每個切點的上緣、下緣、顏色（顏色只看 X）。bTurn＝整個轉成橫條（顏色只看 Y） */
	void Strip(TConstArrayView<float> Xs, TFunctionRef<FVector2f(float)> Span, TFunctionRef<FColor(float)> Col, bool bTurn = false)
	{
		if (!Out) return; TArray<FSlateVertex> V; TArray<SlateIndex> Ix; const FSlateRenderTransform Tr = G->GetAccumulatedRenderTransform();
		for (const float X : Xs)
		{
			const FVector2f S = Span(X); FColor C = Col(X); C.A = uint8(C.A * A + .5f); const SlateIndex N = SlateIndex(V.Num()); for (const float Y : {S.X, S.Y}) V.Add(FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, bTurn ? FVector2f(Y * K, X * K) : FVector2f(X * K, Y * K), FVector2f(.5f, .5f), FVector2f(1, 1), C));
			if (N > 0) Ix.Append({SlateIndex(N - 2), SlateIndex(N - 1), N, N, SlateIndex(N - 1), SlateIndex(N + 1)});
		}
		FSlateDrawElement::MakeCustomVerts(*Out, L++, FSlateApplication::Get().GetRenderer()->GetResourceHandle(*FCoreStyle::Get().GetBrush("GenericWhiteBox")), V, Ix, nullptr, 0, 0);
	}
	/** 斜切的長條：左邊由下往上縮 Cl、右邊由上往下縮 Cr（clip-path: polygon(Cl 0, 100% 0, calc(100% - Cr) 100%, 0 100%)），顏色由左到右 */
	void Skew(float X, float Y, float W, float H, float Cl, float Cr, TConstArrayView<FStop> S)
	{
		TArray<float, TInlineAllocator<12>> Xs; Xs.Append({X, X + Cl, X + W - Cr, X + W}); for (const FStop& Q : S) Xs.Add(X + Q.T * W); Xs.Sort();
		Strip(Xs, [&](float V) { const float A = V - X; return FVector2f(Y + (A < Cl ? H * (1 - A / Cl) : 0), Y + (A > W - Cr ? H * (1 - (A - W + Cr) / Cr) : H)); }, [&](float V) { return At(S, (V - X) / W); });
	}
	/** 一格一格的段落條：每 Step 一格、每格寬 Fill，畫到 W 為止。一次畫完，不會每格一層 */
	void Cells(float X, float Y, float W, float H, float Step, float Fill, const FColor& C, float Al)
	{
		if (!Out || W <= 0) return; TArray<FSlateVertex> V; TArray<SlateIndex> Ix; const FSlateRenderTransform Tr = G->GetAccumulatedRenderTransform(); const FColor Q = WithA(C, Al * A);
		for (float O = 0; O < W; O += Step)
		{
			const SlateIndex N = SlateIndex(V.Num()); const float E = FMath::Min(O + Fill, W); for (const FVector2f& T : {FVector2f(X + O, Y), FVector2f(X + E, Y), FVector2f(X + O, Y + H), FVector2f(X + E, Y + H)}) V.Add(FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, T * K, FVector2f(.5f, .5f), FVector2f(1, 1), Q));
			Ix.Append({N, SlateIndex(N + 1), SlateIndex(N + 2), SlateIndex(N + 1), SlateIndex(N + 3), SlateIndex(N + 2)});
		}
		FSlateDrawElement::MakeCustomVerts(*Out, L++, FSlateApplication::Get().GetRenderer()->GetResourceHandle(*FCoreStyle::Get().GetBrush("GenericWhiteBox")), V, Ix, nullptr, 0, 0);
	}
	/** 小三角形 ◀ ▶：不靠字型，Cx、Cy 是中心，Dir -1 朝左、1 朝右 */
	void Tri(float Cx, float Cy, float W, float H, int32 Dir, const FColor& C, float Al = 1) { const float Xs[] = {Cx - W / 2, Cx + W / 2}; Strip(Xs, [&](float V) { const float T = (V > Cx) == (Dir > 0) ? 0.f : H / 2; return FVector2f(Cy - T, Cy + T); }, [&](float) { return WithA(C, Al); }); }
	/** 小鎖頭（還沒開放）：不靠字型，Cx、Cy 是中心，S 是高度 */
	void Lock(float Cx, float Cy, float S, const FColor& C, float Al = 1) { Round(Cx - S * .27f, Cy - S * .5f, S * .54f, S * .7f, S * .27f, Black, 0, C, Al, FMath::Max(1.f, S * .12f)); Round(Cx - S * .4f, Cy - S * .08f, S * .8f, S * .58f, S * .08f, C, Al, C, 0, 0); }
	/** 空心字（-webkit-text-stroke） */
	void Hollow(const FString& S, float X, float Yc, float Px, EWeight W, float Sp, const FColor& C, float Alpha) { if (!Out) return; FSlateFontInfo F = Face.Info(Px * K, W); F.OutlineSettings = FFontOutlineSettings(FMath::Max(1, FMath::RoundToInt32(K)), Tint(C, Alpha * A)); F.OutlineSettings.bSeparateFillAlpha = true; Draw(S, X, Yc, F, Sp, FLinearColor(0, 0, 0, .0005f)); }      // 填色全透明時引擎連外框都不畫
	void Gradient(float X, float Y, float W, float H, TConstArrayView<FStop> S, bool bDown = false) { TArray<float, TInlineAllocator<8>> Xs; const float O = bDown ? Y : X, Len = bDown ? H : W; for (const FStop& Q : S) Xs.Add(O + Q.T * Len); Strip(Xs, [&](float) { return bDown ? FVector2f(X, X + W) : FVector2f(Y, Y + H); }, [&](float V) { return At(S, (V - O) / Len); }, bDown); }
	/** 貼圖的格子，每個角各自的透明度（四邊柔和淡出用） */
	void Soft(const TSharedPtr<FSlateDynamicImageBrush>& B, const FBox2f& R, const FBox2f& Uv, TConstArrayView<FVector2f> Mx, TConstArrayView<FVector2f> My)
	{
		if (!Out || !B) return; const FSlateResourceHandle H = FSlateApplication::Get().GetRenderer()->GetResourceHandle(*B); if (!H.IsValid()) return; constexpr int32 N = 50; TArray<FSlateVertex> V; TArray<SlateIndex> Ix; const FSlateRenderTransform Tr = G->GetAccumulatedRenderTransform();
		for (int32 J = 0; J <= N; J++) for (int32 I = 0; I <= N; I++)
		{
			const FVector2f T(float(I) / N, float(J) / N); V.Add(FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, (R.Min + T * R.GetSize()) * K, Uv.Min + T * Uv.GetSize(), FVector2f(1, 1), WithA(White, A * Mask(Mx, T.X) * Mask(My, T.Y))));
			if (I < N && J < N) { const int32 Q = J * (N + 1) + I; Ix.Append({SlateIndex(Q), SlateIndex(Q + 1), SlateIndex(Q + N + 1), SlateIndex(Q + 1), SlateIndex(Q + N + 2), SlateIndex(Q + N + 1)}); }
		}
		FSlateDrawElement::MakeCustomVerts(*Out, L++, H, V, Ix, nullptr, 0, 0);
	}
	void Lines(TConstArrayView<FVector2f> P, const FColor& C, float Al, float T) { if (!Out) return; TArray<FVector2f> Q; for (const FVector2f& V : P) Q.Add(V * K); FSlateDrawElement::MakeLines(*Out, L++, G->ToPaintGeometry(), Q, ESlateDrawEffect::None, Tint(C, Al * A), true, T * K); }
	/** 後面的畫面模糊；Std＝CSS blur() 的像素 */
	void Blur(float W, float H, float Std)
	{
		if (!Out) return; const FSlateRect R = G->GetRenderBoundingRect(); const float S = Std * K * G->GetAccumulatedLayoutTransform().GetScale(); int32 Kernel = FMath::RoundToInt(S * 3), Down = 0; if (Kernel > 9) { Down = 2; Kernel /= 2; } Kernel |= 1;
		int32 Tw = FMath::RoundToInt(R.GetSize().X), Th = FMath::RoundToInt(R.GetSize().Y); float Strength = FMath::Max(.5f, S); if (Down) { Tw = FMath::DivideAndRoundUp(Tw, Down); Th = FMath::DivideAndRoundUp(Th, Down); Strength /= Down; }
		if (Tw > 0 && Th > 0) FSlateDrawElement::MakePostProcessBlur(*Out, L++, FPaintGeometry(R.GetTopLeft(), R.GetSize(), G->GetAccumulatedLayoutTransform().GetScale()), FVector4f(float(FMath::Clamp(Kernel, 3, 255)), Strength, float(Tw), float(Th)), Down);
	}
	void Clip(float X, float Y, float W, float H) { if (Out) Out->PushClip(FSlateClippingZone(Geo(X, Y, W, H))); }
	void Unclip() { if (Out) Out->PopClip(); }

	float Width(const FString& S, float Px, EWeight W = Regular, float Sp = 0) const { return S.IsEmpty() ? 0 : float(FSlateApplication::Get().GetRenderer()->GetFontMeasureService()->Measure(S, Face.Info(Px * K, W)).X) / K + S.Len() * Sp; }
	/** Yc＝網頁那一行的正中央。字的基線照網頁排：正中央往下 .348 個字高（Saira 的上下伸）。Al＝對齊：-1 左、0 中、1 右。傳回寬度 */
	float Text(const FString& S, float X, float Yc, float Px, EWeight W, const FColor& C, float Alpha = 1, float Sp = 0, int32 Align = -1) { const float Wd = Width(S, Px, W, Sp); if (Out) Draw(S, X - Wd * (Align + 1) / 2, Yc, Face.Info(Px * K, W), Sp, Tint(C, Alpha * A)); return Wd; }
	void Draw(const FString& S, float X, float Yc, const FSlateFontInfo& F, float Sp, const FLinearColor& C, float Shift = 0)
	{
		const TSharedRef<FSlateFontMeasure> M = FSlateApplication::Get().GetRenderer()->GetFontMeasureService(); const float Hi = float(M->GetMaxCharacterHeight(F)), Up = Hi + float(M->GetBaseline(F)), Px = F.Size / .75f;
		const auto Put = [&](const FString& T, float Dx) { const FVector2f At(X * K + Dx - Shift, Yc * K + .348f * Px - Up - Shift); FSlateDrawElement::MakeText(*Out, L, G->ToPaintGeometry(FVector2f(float(M->Measure(T, F).X) + 2 * Shift + 4, Hi + 2 * Shift), FSlateLayoutTransform(At)), T, F, ESlateDrawEffect::None, C); };
		if (Sp == 0) Put(S, 0); else { FSlateFontInfo Plain = F; Plain.OutlineSettings = FFontOutlineSettings(); for (int32 I = 0; I < S.Len(); I++) if (S[I] != ' ') Put(S.Mid(I, 1), float(M->Measure(S.Left(I + 1), Plain).X - M->Measure(S.Mid(I, 1), Plain).X) + I * Sp * K); }      // 有字距：一個字一個字放。引擎的字距只有另一種文字排版才吃，而且只能整數像素
		L++;
	}
	/** 字的模糊光暈（text-shadow、drop-shadow）：字型外框由大到小疊，每圈補到那個距離該有的濃度，同抬頭顯示的做法 */
	void Halo(const FString& S, float X, float Yc, float Px, EWeight W, float Sp, const FColor& C, float Alpha, float Std)
	{
		if (!Out) return; FSlateFontInfo F = Face.Info(Px * K, W); const float Half = Px * K * .06f, Q = Std * K * UE_SQRT_2, Dpi = FMath::Max(.1f, G->GetAccumulatedLayoutTransform().GetScale()); float Have = 0; int32 Last = MAX_int32;
		for (const float R : {2.f, 1.5f, 1.1f, .75f, .45f, .2f})
		{
			const int32 Ring = FMath::RoundToInt(R * Std * K); if (Ring < 1 || Ring >= Last) continue; Last = Ring; const float D = Half + Ring, Want = Alpha * A * (std::erf((D + Half) / Q) - std::erf((D - Half) / Q)) / 2;
			F.OutlineSettings = FFontOutlineSettings(Ring, Tint(C, 1 - (1 - Want) / (1 - Have))); Have = Want; Draw(S, X, Yc, F, Sp, FLinearColor(0, 0, 0, .0005f), FMath::RoundToFloat(Ring * Dpi) / Dpi);
		}
	}
	/** 銀色襯線字：上到下的漸層（切成薄薄的橫條，每條一個顏色）＋兩層陰影 */
	void Silver(const FString& S, float X, float Top, float H, float Px, float Sp)
	{
		if (!Out) return; const float Yc = Top + H / 2, Wd = Width(S, Px, Serif, Sp); Halo(S, X, Yc + 2, Px, Serif, Sp, Black, .6f, 3); Halo(S, X, Yc, Px, Serif, Sp, FColor(90, 160, 255), .25f, 5);
		const FStop G4[] = {{0, White, 1}, {.42f, FColor(0xdf, 0xe8, 0xf2), 1}, {.58f, FColor(0x9f, 0xb0, 0xc4), 1}, {1, FColor(0xe9, 0xf0, 0xf7), 1}}; const int32 N = FMath::Clamp(FMath::RoundToInt(H / 2), 10, 52); const FSlateFontInfo F = Face.Info(Px * K, Serif);
		for (int32 I = 0; I < N; I++) { const float Y0 = FMath::RoundToFloat(H * K * I / N) / K, Y1 = FMath::RoundToFloat(H * K * (I + 1) / N) / K; Clip(X - 4, Top + Y0 - (I ? 0 : 20), Wd + 20, Y1 - Y0 + (I == N - 1 ? 20 : I ? 0 : 20)); Draw(S, X, Yc, F, Sp, Tint(At(G4, (I + .5f) / N), A)); Unclip(); }
	}
	TArray<FString> Wrap(const FString& S, float Max, float Px) const
	{
		TArray<FString> R; FString Cur; int32 Cut = 0; const auto Cjk = [](TCHAR C) { return C >= 0x2e80; }; const auto NoStart = [](TCHAR C) { return FString(TEXT("，。、）」；：／・")).Contains(FString::Chr(C)); };
		for (int32 I = 0; I < S.Len(); I++)
		{
			if (Cur.Len() && !NoStart(S[I]) && S[I] != ' ' && (Cjk(S[I]) || Cjk(S[I - 1]) || S[I - 1] == ' ') && S[I - 1] != TEXT('（') && S[I - 1] != TEXT('「')) Cut = Cur.Len();
			Cur += S[I]; if (Cut && Width(Cur, Px) > Max) { R.Add(Cur.Left(Cut)); Cur.RightChopInline(Cut); Cut = 0; }
		}
		if (Cur.Len()) R.Add(Cur); return R;
	}
	int32 Para(const FString& S, float X, float Y, float Max, float Px, float LineH, const FColor& C, float Alpha = 1) { const TArray<FString> R = Wrap(S, Max, Px); if (Out) for (int32 I = 0; I < R.Num(); I++) Text(R[I], X, Y + (I + .5f) * LineH, Px, Regular, C, Alpha); return R.Num(); }
};
