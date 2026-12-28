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
enum EWeight { Regular, Semi, Bold, Serif };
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
	TSharedPtr<const FCompositeFont> Font; TSharedPtr<FSlateDynamicImageBrush> Pic[PicCount], Glow[PicCount], Pic4K[PicCount], Glow4K[PicCount];
	FFace()
	{
		const TSharedRef<FStandaloneCompositeFont> F = MakeShared<FStandaloneCompositeFont>(); const FString Dir = FPaths::ConvertRelativePathToFull(FPaths::Combine(FPaths::ProjectContentDir(), TEXT("AzrWeather/Fonts/SairaSemiCondensed-")));
		const TCHAR* Name[] = {TEXT("Regular"), TEXT("SemiBold"), TEXT("Bold")}; for (const TCHAR* N : Name) if (FPaths::FileExists(Dir + N + TEXT(".ttf"))) F->DefaultTypeface.AppendFont(N, Dir + N + TEXT(".ttf"), EFontHinting::Default, EFontLoadingPolicy::LazyLoad);
		const auto First = [](std::initializer_list<const TCHAR*> L) { for (const TCHAR* P : L) if (FPaths::FileExists(P)) return FString(P); return FString(); };
		// 中文：網頁在 Windows 用的是系統的微軟正黑體；粗的那兩級都是 Bold
		const FString Zh = First({TEXT("C:/Windows/Fonts/msjh.ttc"), TEXT("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc")}), ZhBold = First({TEXT("C:/Windows/Fonts/msjhbd.ttc"), TEXT("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc")});
		const FString Fall = FPaths::ConvertRelativePathToFull(FPaths::EngineContentDir() / TEXT("Slate/Fonts/DroidSansFallback.ttf"));
		F->FallbackTypeface.Typeface.AppendFont(Name[0], Zh.IsEmpty() ? Fall : Zh, EFontHinting::Default, EFontLoadingPolicy::LazyLoad); for (int32 I = 1; I < 3; I++) F->FallbackTypeface.Typeface.AppendFont(Name[I], ZhBold.IsEmpty() ? Fall : ZhBold, EFontHinting::Default, EFontLoadingPolicy::LazyLoad);
		// 襯線大字：網頁的字型清單在 Windows 上第一個有的是 Palatino Linotype
		const FString Se = First({TEXT("C:/Windows/Fonts/palab.ttf"), TEXT("C:/Windows/Fonts/timesbd.ttf"), TEXT("/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf")}); F->DefaultTypeface.AppendFont(TEXT("Serif"), Se.IsEmpty() ? Dir + TEXT("Bold.ttf") : Se, EFontHinting::Default, EFontLoadingPolicy::LazyLoad);
		Font = F;
		const FString Art = FPaths::ConvertRelativePathToFull(FPaths::Combine(FPaths::ProjectContentDir(), TEXT("AzrWeather/Ui/"))); const auto Load = [](const FString& P, float W, float H) { return FPaths::FileExists(P) ? MakeShared<FSlateDynamicImageBrush>(FName(*P), FVector2D(W, H)).ToSharedPtr() : TSharedPtr<FSlateDynamicImageBrush>(); };
		for (int32 I = 0; I < PicCount; I++) { const FPic& Q = Pics[I]; Pic[I] = Load(Art + Q.Name + TEXT(".png"), Q.W, Q.H); if (Q.Pad > 0) Glow[I] = Load(Art + Q.Name + TEXT("_glow.png"), Q.W + 2 * Q.Pad, Q.H + 2 * Q.Pad); if (I >= PicStart) { Pic4K[I] = Load(Art + Q.Name + TEXT("_4k.png"), Q.W, Q.H); Glow4K[I] = Load(Art + Q.Name + TEXT("_glow_4k.png"), Q.W + 2 * Q.Pad, Q.H + 2 * Q.Pad); } }
		if (!Pic[PicBack]) UE_LOG(LogTemp, Warning, TEXT("選單：找不到標題的圖 %s，改用文字"), *Art);
	}
	FSlateFontInfo Info(float Px, EWeight W) const { static const FName N[] = {TEXT("Regular"), TEXT("SemiBold"), TEXT("Bold"), TEXT("Serif")}; return FSlateFontInfo(Font, Px * .75f, N[W]); }      // 字級是點，網頁是像素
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

#define M const_cast<SAzrMenu*>(this)
void SAzrMenu::Construct(const FArguments&, FSettings* InSettings, FAzrMenuHost InHost) { Opt = InSettings; Host = MoveTemp(InHost); Face = MakeShared<FFace>(); SetCanTick(false); ForceVolatile(true); SetVisibility(EVisibility::Collapsed); }

void SAzrMenu::Show(EAzrPage P)
{
	if (P == EAzrPage::Settings && Now != EAzrPage::PadTest && Now != EAzrPage::Credits && Now != EAzrPage::None && Now != EAzrPage::Settings) SettingsBack = Now;
	if (P == EAzrPage::Credits) CreditsBack = Now == EAzrPage::Settings ? EAzrPage::Settings : EAzrPage::Title;
	Now = P; Focus.Reset(); Scroll = 0; PadCapture = KeyCapture = -1; Dragging.Reset(); bAtmosphere = false; Armed = -1; Say(FString()); Held = TEXT("x"); bOkWas = bBackWas = bAnyWas = true; Opened = FPlatformTime::Seconds(); Revealed = bTitleMenu ? Opened - 9 : -1;
	SetVisibility(P == EAzrPage::None ? EVisibility::Collapsed : EVisibility::Visible);
}

void SAzrMenu::Ring(FPainter& P, const FBox2f& R, const FString& Id) const
{
	if (Focus != Id) return; const FVector2f Z = R.GetSize(); const FColor C = Now == EAzrPage::Pause ? Ac::Cyan : Signal;
	P.Frame(R.Min.X - 5, R.Min.Y - 5, Z.X + 10, Z.Y + 10, 5, Signal, .25f); P.Frame(R.Min.X - 5, R.Min.Y - 5, Z.X + 10, Z.Y + 10, 3, C);
}

void SAzrMenu::Button(FPainter& P, TArray<FItem>& Items, const FString& Id, float X, float Y, float W, float H, const FString& Text, float Px, int32 Look, TFunction<void()> Act, bool bPrimary) const
{
	const FBox2f R(FVector2f(X, Y), FVector2f(X + W, Y + H)); const bool bOver = Act && R.IsInside(Mouse); const FColor Hi = Now == EAzrPage::Pause ? Ac::Dim : Muted; const float Dim = Act ? 1.f : .45f, Was = P.A; P.A *= Dim;
	if (Look == LookPrimary || Look == LookAcPrimary) P.Round(X, Y, W, H, 3, Look == LookPrimary ? Signal : Ac::Cyan, 1, Look == LookPrimary ? Signal : Ac::Cyan);
	else P.Round(X, Y, W, H, 3, Panel2, Look == LookNormal || Look == LookAc ? 1 : 0, Look == LookDanger ? Hostile : bOver ? Hi : Look == LookAc ? Ac::Edge : Line, Look == LookAc && !bOver ? .26f : 1);
	P.Text(Text, X + W / 2, Y + H / 2, Px, Semi, Look == LookPrimary || Look == LookAcPrimary ? OnSignal : Look == LookDanger ? Hostile : Look == LookAc ? Ac::Silver : Ink, 1, 0, 0); P.A = Was; Ring(P, R, Id);
	if (Act) Items.Add({Id, R, [this, Act]() { Host.Click(); Act(); }, nullptr, nullptr, bPrimary});
}

// ================================================================= 讀取（網頁版 src/main.ts:530～545，樣式和動畫照抄）
void SAzrMenu::Loading(FPainter& P) const
{
	const FColor Text(0xdf, 0xe9, 0xf2), Gold(0xf7, 0xc9, 0x48); TArray<FString> Rows; Info.LoadText.ParseIntoArray(Rows, TEXT("\n"));
	if (Info.LoadPct <= 0 && Rows.Num() == 1) Rows[0] += FString::Printf(TEXT("（%d 秒）"), int32(FPlatformTime::Seconds() - Opened));      // 還在 0% 時進度條和光帶都不會動，用秒數讓人看得出沒有當掉【提案】
	const float W = FMath::Min(420.f, Wide * .7f), X = (Wide - W) / 2, Msg = Rows.Num() * 24.f; float Y = (1080 - (51 + 14 + Msg + 14 + 6)) / 2;      // 標題行高 51、每行字 24、間隔 14、進度條 6，整疊上下置中
	P.Box(0, 0, Wide, 1080, FColor(0x07, 0x0d, 0x14)); P.Text(TEXT("AZURE REQUIEM"), Wide / 2, Y + 25.5f, 34, Bold, Text, 1, 4.08f, 0); Y += 51 + 14;
	for (const FString& R : Rows) { P.Text(R, Wide / 2, Y + 12, 16, Regular, Text, 1, 0, 0); Y += 24; } Y += 14;
	const float F = W * float(FMath::Clamp(Info.LoadPct, 0.0, 100.0)) / 100; P.Round(X, Y, W, 6, 3, FColor(0x1c, 0x2b, 0x3a), 1, FColor(0x1c, 0x2b, 0x3a), 0, 0); if (F <= 0) return;
	P.Clip(X, Y, F, 6); P.Round(X, Y, FMath::Min(FMath::Max(F + 3, 6.f), W), 6, 3, Gold, 1, Gold, 0, 0);
	const float S = F * .25f, Sx = X + S * (-1 + 5 * float(FMath::Fmod(FPlatformTime::Seconds() - Opened, 1.1) / 1.1)); const FStop Shine[] = {{0, White, 0}, {.5f, White, .75f}, {1, White, 0}}; P.Gradient(Sx, Y, S, 6, Shine); P.Unclip();      // 流動的光帶：1.1 秒從左邊外面走到右邊外面
}

// ================================================================= 標題
void SAzrMenu::Title(FPainter& P, TArray<FItem>& Items) const
{
	const float W = Wide, K = FMath::Min(W / 1672, 1080.f / 941), Ox = (W - 1672 * K) / 2, Oy = (1080 - 941 * K) / 2, Cover = FMath::Max(W / 1672, 1080.f / 941); const double T = FPlatformTime::Seconds(), Age = T - Opened;
	const auto R = [&](float X, float Y, float Wd, float H) { return FBox2f(FVector2f(Ox + X * K, Oy + Y * K), FVector2f(Ox + (X + Wd) * K, Oy + (Y + H) * K)); };
	const auto Pic = [&](const TSharedPtr<FSlateDynamicImageBrush>& B, const FBox2f& Q, float Al, float Br = 1) { P.Image(B, Q.Min.X, Q.Min.Y, Q.GetSize().X, Q.GetSize().Y, Al, Br); };
	P.Box(0, 0, W, 1080, FColor(0x06, 0x10, 0x1e)); const float In = Ease(Age / 1.4), Z = Cover * (1.04f - .04f * In); P.Image(Face->Pic[PicBack], (W - 1672 * Z) / 2, (1080 - 941 * Z) / 2, 1672 * Z, 941 * Z, In);
	if (!Face->Pic[PicBack]) P.Silver(TEXT("AZURE REQUIEM"), Ox + 300 * K, 260, 120, 104, 14);
	const float Menu = Revealed < 0 ? 0 : FMath::Clamp(float((T - Revealed) / .45), 0.f, 1.f), Press = Revealed < 0 ? 1 : 1 - FMath::Clamp(float((T - Revealed) / .35), 0.f, 1.f);
	if (Press > 0)
	{
		const double U = FMath::Fmod(Age, 1.15) / 1.15; const float B = U < .45 ? InOut(U / .45) : U > .55 ? InOut((1 - U) / .45) : 1, Al = Press * (.08f + .92f * B); const FBox2f Q = R(528, 734, 616, 207); const float Pad = Pics[PicPress].Pad;
		Pic(Face->Glow[PicPress], R(528 - Pad, 734 - Pad, 616 + 2 * Pad, 207 + 2 * Pad), Al * B); Pic(Face->Pic[PicPress], Q, Al); if (!Face->Pic[PicPress]) P.Text(TEXT("Press Any Key"), W / 2, Q.GetCenter().Y, 40, Semi, White, Al, 0, 0);
	}
	if (Revealed < 0) { Items.Add({TEXT("any"), FBox2f(FVector2f(0, 0), FVector2f(W, 1080)), [this]() { M->Reveal(); }, nullptr, nullptr, true}); }
	else
	{
		const float Was = P.A; P.A *= Menu; const FVector2f Mx[] = {{0, 0}, {.16f, .55f}, {.34f, 1}, {.7f, 1}, {.84f, .5f}, {1, 0}}, My[] = {{0, 0}, {.22f, 1}, {.78f, 1}, {1, 0}}; const FBox2f Pn = R(1120, 640, 560, 300);
		const auto Uv = [&](const FVector2f& V) { return FVector2f((V.X - W / 2) / (1672 * Cover) + .5f, (V.Y - 540) / (941 * Cover) + .5f); }; P.Soft(Face->Pic[PicBlur], Pn, FBox2f(Uv(Pn.Min), Uv(Pn.Max)), Mx, My); P.Soft(Face->Pic[PicPanel], Pn, FBox2f(FVector2f(0, 0), FVector2f(1, 1)), Mx, My);
		const float Row[] = {-56.5f, 0, 58, 115}, Cy[] = {725.5f, 782, 840, 897}; Pic(Face->Pic[PicBar], R(1193, 692 + TitleRow, 479, 185), 1);
		for (int32 I = 0; I < 4; I++)
		{
			const EPic Id = EPic(PicStart + I); const FPic& Q = Pics[Id]; const float H = I == 3 ? 26 : 30, Sc = H / Q.H, Wd = Q.W * Sc, Pd = Q.Pad * Sc; const bool bSel = TitleSel == I; static const TCHAR* Name[] = {TEXT("START"), TEXT("OPTION"), TEXT("CREDITS"), TEXT("EXIT")};
			const bool b4K = P.K > 1.4f && Face->Pic4K[Id]; if (bSel) Pic(b4K ? Face->Glow4K[Id] : Face->Glow[Id], R(1362 - Pd, Cy[I] - H / 2 - Pd, Wd + 2 * Pd, H + 2 * Pd), 1); Pic(b4K ? Face->Pic4K[Id] : Face->Pic[Id], R(1362, Cy[I] - H / 2, Wd, H), 1, bSel ? 1 : .82f); if (!Face->Pic[Id]) P.Text(Name[I], R(1362, 0, 0, 0).Min.X, Oy + Cy[I] * K, 30, Semi, bSel ? Ac::Cyan : Ac::Silver);
			Items.Add({Name[I], R(1245, 782 + Row[I] - 28, 427, 56), [this, I]() { Host.Click(); if (I == 0) Host.Start(); else if (I == 1) M->Show(EAzrPage::Settings); else if (I == 2) M->Show(EAzrPage::Credits); else Host.Quit(); }, nullptr, nullptr, bSel});
		}
		const double N = FMath::Fmod(Age, 1.1) / 1.1; Pic(Face->Pic[PicArrow], R(1287 - 5.85f * InOut(N < .5 ? N * 2 : 2 - N * 2), 751 + TitleRow, 63, 64), 1); P.A = Was;
	}
	// 左下角小字：版本、顯示卡、手把
	TArray<FString> Small; if (!Info.Version.IsEmpty()) Small.Add(FString::Printf(TEXT("第 %s 版。"), *Info.Version)); if (!Info.Gpu.IsEmpty()) Small.Add(TEXT("顯示卡：") + Info.Gpu);
	Small.Add(Info.Sticks && !Info.Sticks->empty() ? TEXT("已偵測到手把：") + FString(UTF8_TO_TCHAR(Info.Sticks->front().name.c_str())).Left(48) : !Info.PadProblem.IsEmpty() ? TEXT("手把：") + Info.PadProblem : FString(TEXT("未偵測到手把，可用鍵盤操作；接上手把（任何廠牌）後按任一鍵即可啟用。")));
	for (int32 I = 0; I < Small.Num(); I++) { const float Y = 1072 - (Small.Num() - I - .5f) * 23; P.Text(Small[I], 12, Y + 1, 16, Regular, Black, .8f); P.Text(Small[I], 12, Y, 16, Regular, FColor(235, 244, 255), .62f); }
}

// ================================================================= 暫停
void SAzrMenu::Pause(FPainter& P, TArray<FItem>& Items) const
{
	const float W = Wide, X0 = FMath::Max(0.f, (W - 1664.8f) / 2), X = X0 + 115.2f; const FColor Night(3, 8, 18);
	P.Blur(W, 1080, 4); const FStop Bg[] = {{0, Night, .94f}, {.34f, Night, .82f}, {.62f, Night, .45f}, {1, Night, .2f}}; P.Gradient(0, 0, W, 1080, Bg);
	for (int32 Y = 0; Y < 1080 && P.Out; Y += 3) P.Box(0, Y, W, 1, FColor(120, 180, 255), .025f);      // 掃描線
	P.Text(TEXT("MISSION PAUSED"), X, 105.9f, 12, Regular, Ac::Cyan, .85f, 5.4f); P.Silver(TEXT("PAUSE"), X, 120.6f, 104, 104, 14.56f); P.Silver(Info.bBattle ? TEXT("FREE MISSION") : TEXT("FREE FLIGHT"), X, 228.6f, 29, 20, 4.4f);
	const int32 Sec = int32(Info.Seconds); P.Text(TEXT("TIME"), X, 289.2f, 10.5f, Regular, Ac::Dim, .6f, 3.675f); P.Text(FString::Printf(TEXT("%02d:%02d"), Sec / 60, Sec % 60), X, 312.8f, 20, Regular, Ac::Silver, 1, 1.6f); P.Text(TEXT("SCORE"), X + 79.3f, 289.2f, 10.5f, Regular, Ac::Dim, .6f, 3.675f); P.Text(FString::Printf(TEXT("%.0f"), Info.Score), X + 79.3f, 312.8f, 20, Regular, Ac::Silver, 1, 1.6f);
	const FStop Ln[] = {{0, FColor(120, 190, 255), .7f}, {1, FColor(120, 190, 255), 0}}; P.Gradient(X, 344.8f, 554.9f, 1, Ln);

	const FString Lab[] = {TEXT("繼續戰鬥"), TEXT("重新開始"), TEXT("返回編成"), TEXT("設定"), TEXT("結束任務")}; const TFunction<void()> Go[] = {Host.Resume, Host.Restart, nullptr, [this]() { M->Show(EAzrPage::Settings); }, Host.ToTitle};
	bool bOther = FBox2f(FVector2f(X, 371.8f), FVector2f(X + 652.8f, 705.8f)).IsInside(Mouse); for (const FString& S1 : Lab) bOther |= Focus == S1;      // 游標不在這一欄時，第一項亮著
	for (int32 I = 0; I < 5; I++)
	{
		const float Y = 371.8f + 68 * I, Wd = 652.8f, H = 62; const FBox2f R(FVector2f(X, Y), FVector2f(X + Wd, Y + H)); const bool bOn = Go[I] && (Focus == Lab[I] || R.IsInside(Mouse) || (I == 0 && !bOther)), bExit = I == 4;
		if (bOn)
		{
			const FStop Blue[] = {{0, FColor(0x16, 0x58, 0xc8), 1}, {.52f, FColor(0x2f, 0x8c, 0xff), 1}, {.85f, FColor(80, 170, 255), .35f}, {1, FColor(80, 170, 255), 0}}, Red[] = {{0, FColor(0xa1, 0x28, 0x1e), 1}, {.52f, FColor(0xe0, 0x50, 0x3a), 1}, {.85f, FColor(255, 110, 90), .3f}, {1, FColor(255, 110, 90), 0}}; const TConstArrayView<FStop> Q = bExit ? TConstArrayView<FStop>(Red) : TConstArrayView<FStop>(Blue);
			const float Xs[] = {X, X + 16, X + Wd * .52f, X + Wd * .85f, X + Wd - 16, X + Wd}; P.Strip(Xs, [&](float V) { const float A = V - X; return FVector2f(Y + (A < 16 ? H * (1 - A / 16) : 0), Y + (A > Wd - 16 ? H * (1 - (A - Wd + 16) / 16) : H)); }, [&](float V) { return At(Q, (V - X) / Wd); });
			P.Lines({FVector2f(X + 16, Y), FVector2f(X, Y + H)}, Q[0].C, 1, 1); const float Ty = Y + H / 2; const float Tx[] = {X + 22, X + 37}; P.Strip(Tx, [&](float V) { const float T = 1 - (V - Tx[0]) / 15; return FVector2f(Ty - 8 * T, Ty + 8 * T); }, [](float) { return White; }); P.Lines({FVector2f(Tx[0], Ty - 8), FVector2f(Tx[1], Ty), FVector2f(Tx[0], Ty + 8)}, White, 1, 1.4f);      // ▶
			P.Halo(Lab[I], X + 52, Ty, 24, Semi, 3.84f, FColor(170, 225, 255), .9f, 5);
		}
		P.Text(Lab[I], X + (bOn ? 52 : 44), Y + H / 2, 24, Semi, bOn && !bExit ? White : bExit ? FColor(255, 170, 160) : FColor(225, 236, 248), !Go[I] ? .82f * .45f : bOn && !bExit ? 1 : bExit ? .8f : .82f, 3.84f);
		if (Go[I]) Items.Add({Lab[I], R, [this, F = Go[I]]() { Host.Click(); F(); }, nullptr, nullptr, I == 0});
	}
	P.Text(TEXT("↑↓ 選擇　Enter／× 確定　Esc／○ 返回戰鬥"), X, 1004.9f, 13, Regular, Ac::Dim, .6f, 1.82f); const FString Ver = Info.Version.IsEmpty() ? FString(TEXT("AZURE REQUIEM")) : TEXT("AZURE REQUIEM  v") + Info.Version; P.Text(Ver, W * .976f - (W - 1664.8f > 0 ? X0 : 0), 33.4f, 11, Regular, Ac::Dim, .4f, 3.3f, 1);

	// 右下：測試與除錯
	struct FTool { FString T; TFunction<void()> F; TFunction<void(int32)> Side; }; TArray<FTool> Tools;
	const TCHAR* const Slot[] = {TEXT("標準："), TEXT("特殊一："), TEXT("特殊二：")}; for (int32 I = 0; I < 3; I++) Tools.Add({Slot[I] + (Info.Arms[I].IsEmpty() ? FString(TEXT("不帶")) : Info.Arms[I]), [this, I]() { Host.Arm(I, 1); }, [this, I](int32 D) { Host.Click(); Host.Arm(I, D); }});      // 選帶哪些飛彈。網頁版在出擊前的編成畫面選，這裡還沒有那一頁【提案】
	Tools.Append({{Info.bAutoFly ? TEXT("自動飛行：開啟中") : TEXT("自動飛行（AI 代飛）"), Info.bBattle ? Host.AutoFly : TFunction<void()>()}, {TEXT("空拍機模式"), nullptr}, {Info.bRange ? TEXT("離開打靶場") : TEXT("打靶場"), Host.Range}, {Info.bBattle ? TEXT("離開空戰") : TEXT("空戰"), Host.Battle}, {Info.bFrozen ? TEXT("解除定住飛機") : TEXT("定住飛機"), Host.Freeze}, {TEXT("作弊功能"), nullptr}, {TEXT("除錯面板"), Host.DebugPanel},
		{TEXT("核爆演出測試"), nullptr}, {FString(), nullptr}, {TEXT("日夜與天氣測試"), [this]() { M->bAtmosphere = !bAtmosphere; if (bAtmosphere) { M->Focus = TEXT("at:hour"); Clock.End(); AtHour = Info.Hour; AtSpeed = Info.SecPerHour; AtWeather = Info.Weather; bAtAuto = Info.bAutoHour; bAtRandom = Info.bAutoWeather; } }}, {TEXT("體積雲診斷（開／關）"), nullptr}, {TEXT("雲的光線（F8）"), nullptr}, {TEXT("雲的效能（F9）"), nullptr},
		{TEXT("開始效能錄製"), nullptr}, {TEXT("匯出效能錄製 JSON"), nullptr}, {Info.bFullscreen ? TEXT("離開全螢幕") : TEXT("全螢幕"), Host.Fullscreen}, {TEXT("換個地方重飛"), Host.Elsewhere}, {TEXT("設定飛行搖桿"), Host.StickWizard}, {TEXT("截圖"), Host.Shot}, {TEXT("起飛設定檔"), [this]() { Host.TakeoffFile(); Say(TEXT("已打開「文件」AzureRequiem 裡的 起飛設定.json。存檔後按「重新開始」")); }}});
	const float Pw = 560, Px = FMath::Min(X0 + 1568.8f, W - 64) - Pw, Rows = 8, Ph = 44.6f + Rows * 39 - 5 + 28 + 18 + (bAtmosphere ? 372.6f : 0), Py = 1015.2f - Ph;
	{
		const float Ys[] = {Py, Py + 18, Py + Ph - 18, Py + Ph}; P.Strip(Ys, [&](float V) { const float A = V - Py, B = Py + Ph - V; return FVector2f(Px + (B < 18 ? 18 - B : 0), Px + Pw - (A < 18 ? 18 - A : 0)); }, [&](float V) { const FStop Q[] = {{0, FColor(10, 24, 44), .72f}, {1, FColor(5, 12, 24), .82f}}; return At(Q, (V - Py) / Ph); }, true);
		P.Box(Px, Py, Pw - 18, 1, Ac::Edge, .26f); P.Box(Px + 18, Py + Ph - 1, Pw - 18, 1, Ac::Edge, .26f); P.Box(Px, Py + 1, 1, Ph - 19, Ac::Edge, .26f); P.Box(Px + Pw - 1, Py + 18, 1, Ph - 19, Ac::Edge, .26f);
	}
	const float Tw = P.Text(TEXT("TEST "), Px + 18, Py + 24, 11.5f, Semi, Ac::Cyan, 1, 4.6f); P.Text(TEXT("& DEBUG"), Px + 18 + Tw, Py + 24, 11.5f, Semi, Ac::Dim, .6f, 4.6f);
	for (int32 I = 0; I < Tools.Num(); I++)
	{
		const float Bx = Px + 18 + (I % 3) * 176.33f, By = Py + 44.6f + (I / 3) * 39, Bw = 171.33f; const FBox2f R(FVector2f(Bx, By), FVector2f(Bx + Bw, By + 34)); const FString Id = FString::Printf(TEXT("tool%d"), I); const bool bOn = Tools[I].F && (Focus == Id || R.IsInside(Mouse)); const float Was = P.A;
		if (Tools[I].T.IsEmpty()) { P.A *= .35f; P.Box(Bx, By, Bw, 34, FColor(18, 38, 66), .6f); P.Box(Bx, By, 2, 34, Ac::Edge, .35f); P.Text(TEXT("核爆距離 km"), Bx + 10, By + 17, 12, Regular, Ac::Dim, .6f); P.A = Was; continue; }
		if (!Tools[I].F) P.A *= .35f; P.Box(Bx, By, Bw, 34, bOn ? FColor(47, 140, 255) : FColor(18, 38, 66), bOn ? .55f : .6f); P.Box(Bx, By, 2, 34, bOn ? White : Ac::Edge, bOn ? 1 : .35f); P.Text(Tools[I].T, Bx + 10, By + 17, 12.5f, Regular, bOn ? White : FColor(215, 230, 245), bOn ? 1 : .8f, .5f); P.A = Was; Ring(P, R, Id);
		if (Tools[I].F) Items.Add({Id, R, [this, F = Tools[I].F]() { Host.Click(); F(); }, Tools[I].Side});
	}
	P.Text(Status, Px + 18, Py + 44.6f + Rows * 39 - 5 + 18, 12, Regular, Ac::Dim, .6f);
	if (!bAtmosphere) return;

	// 日夜與天氣測試
	const float Ax = Px + 18, Ay = Py + Ph - 18 - 356.6f; P.Box(Ax, Ay, 524, 356.6f, FColor(5, 12, 24), .6f); P.Frame(Ax, Ay, 524, 356.6f, 1, Ac::Edge, .26f);
	P.Text(TEXT("日夜與天氣測試"), Ax + 14, Ay + 22.3f, 11.5f, Semi, Ac::Cyan, 1, 4.6f); P.Text(Info.bChangingWeather ? TEXT("目前正在換天氣。下一次切換會等這次完成。") : TEXT("回到飛行後開始。日夜依所選速度推進，天氣轉場為 30 秒。"), Ax + 14, Ay + 58.2f, 16, Regular, Ink);
	const auto Field = [&](const TCHAR* Id, float X1, float Yc, float Wd, float H, const FString& T, bool bArrow, TFunction<void(int32)> Side) {
		const FBox2f R(FVector2f(X1, Yc - H / 2), FVector2f(X1 + Wd, Yc + H / 2)); P.Round(X1, Yc - H / 2, Wd, H, 1, Focus == Id && bArrow ? FColor(107, 107, 107) : Native, 1, NativeEdge); P.Text(T, X1 + 5, Yc, 16, Regular, Ink); if (bArrow) P.Lines({FVector2f(X1 + Wd - 15.5f, Yc - 2), FVector2f(X1 + Wd - 11.5f, Yc + 2), FVector2f(X1 + Wd - 7.5f, Yc - 2)}, White, 1, 2); Ring(P, R, Id);
		Items.Add({Id, R, [this, Side, Id]() { M->Focus = Id; Host.Click(); Side(1); }, Side, nullptr, false, false, true}); };
	const int32 Min = FMath::RoundToInt(AtHour * 60) % 1440; P.Text(TEXT("目標時刻（24 小時制）"), Ax + 14, Ay + 101.3f, 16, Regular, Ink);
	{
		const FBox2f R(FVector2f(Ax + 187.8f, Ay + 85.8f), FVector2f(Ax + 254.8f, Ay + 116.8f)); const FString T(UTF8_TO_TCHAR(Clock.Text(AtHour).c_str())); const bool bAll = Clock.on && Clock.d.empty() && !Clock.blank;      // bAll：剛點進來，整格反白，打字就換掉
		P.Round(R.Min.X, R.Min.Y, 67, 31, 1, Native, 1, NativeEdge); if (bAll) P.Box(R.Min.X + 4, R.Min.Y + 5, 45, 21, FColor(47, 140, 255), .8f);
		const float Tx = P.Text(T, R.Min.X + 5, Ay + 101.3f, 16, Regular, Ink); if (Clock.on && !bAll && FMath::Frac(FPlatformTime::Seconds()) < .5) P.Box(R.Min.X + 6 + (T.IsEmpty() ? 0 : Tx), R.Min.Y + 6, 1.5f, 19, White); Ring(P, R, TEXT("at:hour"));
		Items.Add({TEXT("at:hour"), R, [this]() { M->Focus = TEXT("at:hour"); Host.Click(); Clock.Begin(); }, [this](int32 D) { Clock.End(); AtHour = ((azrui::ClockField::Minutes(AtHour) + D + 1440) % 1440) / 60.0; }, nullptr, false, false, true});
	}
	// 滑鼠點時、點分，一下就到；打字、手把也能用。要更細的分鐘用打的，或停在時刻欄按左右一次一分鐘
	const auto Pick = [&](const FString& Id, float X1, float Y1, int32 V, bool bOn, TFunction<void()> Act) {
		const FBox2f R(FVector2f(X1, Y1), FVector2f(X1 + 36, Y1 + 28)); const bool bOver = Focus == Id || R.IsInside(Mouse); P.Box(X1, Y1, 36, 28, bOn ? Ac::Cyan : bOver ? FColor(47, 140, 255) : FColor(18, 38, 66), bOn ? 1 : bOver ? .55f : .6f); P.Text(FString::Printf(TEXT("%02d"), V), X1 + 18, Y1 + 14, 15, bOn ? Semi : Regular, bOn ? OnSignal : bOver ? White : FColor(215, 230, 245), 1, 0, 0); Ring(P, R, Id);
		Items.Add({Id, R, [this, Id, Act]() { Host.Click(); Clock.End(); Act(); if (!Focus.IsEmpty()) M->Focus = Id; }}); };
	P.Text(TEXT("時"), Ax + 14, Ay + 155.3f, 16, Regular, Ink); P.Text(TEXT("分"), Ax + 14, Ay + 208.3f, 16, Regular, Ink);
	for (int32 I = 0; I < 24; I++) Pick(FString::Printf(TEXT("at:h%d"), I), Ax + 38 + (I % 12) * 39.4f, Ay + 125.3f + (I / 12) * 31, I, I == Min / 60, [this, I, Min]() { AtHour = I + (Min % 60) / 60.0; });
	for (int32 I = 0; I < 12; I++) Pick(FString::Printf(TEXT("at:m%d"), I), Ax + 38 + I * 39.4f, Ay + 194.3f, I * 5, I * 5 == Min % 60, [this, I, Min]() { AtHour = Min / 60 + I / 12.0; });
	P.Text(TEXT("目標天氣"), Ax + 267, Ay + 101.3f, 16, Regular, Ink); Field(TEXT("at:weather"), Ax + 340, Ay + 101.3f, 170, 29, WeatherName[FMath::Clamp(AtWeather, 0, 6)], true, [this](int32 D) { AtWeather = (AtWeather + D + 7) % 7; });
	P.Text(TEXT("日夜速度"), Ax + 14, Ay + 253.3f, 16, Regular, Ink); Field(TEXT("at:speed"), Ax + 87, Ay + 253.3f, 170, 29, FString::Printf(TEXT("每 %g 秒一小時"), AtSpeed), true, [this](int32 D) { const double V[] = {5, 10, 15, 30, 60, 360, 450, 600}; int32 I = 0; while (I < 7 && V[I] < AtSpeed) I++; AtSpeed = V[(I + D + 8) % 8]; });      // 後三個是遊戲正常的 10、8、6 倍速，前五個只給測試快轉
	const auto Check = [&](const TCHAR* Id, float X1, float Yc, const TCHAR* T, bool& bV) {
		const FBox2f R(FVector2f(X1, Yc - 6.5f), FVector2f(X1 + 13, Yc + 6.5f)); if (bV) { P.Round(X1, Yc - 6.5f, 13, 13, 2.5f, FColor(0x99, 0xc8, 0xff), 1, FColor(0x99, 0xc8, 0xff)); P.Lines({FVector2f(X1 + 3, Yc), FVector2f(X1 + 5.5f, Yc + 2.7f), FVector2f(X1 + 10, Yc - 3)}, FColor(0x3b, 0x3b, 0x3b), 1, 2); } else P.Round(X1, Yc - 6.5f, 13, 13, 2.5f, Native, 1, NativeEdge);
		P.Text(T, X1 + 25, Yc, 16, Regular, Ink); Ring(P, R, Id); Items.Add({Id, R, [&bV]() { bV = !bV; }}); };
	for (int32 I = 0; I < 2; I++)      // 網頁版是「自動推進日夜」一個勾，這裡拆成兩顆，一眼看得出現在是哪一種
	{
		const FString Id = I ? TEXT("at:flow") : TEXT("at:hold"); const float X1 = Ax + 271 + I * 84; const FBox2f R(FVector2f(X1, Ay + 238.8f), FVector2f(X1 + 80, Ay + 267.8f)); const bool bOn = bAtAuto == (I == 1), bOver = Focus == Id || R.IsInside(Mouse);
		P.Box(X1, R.Min.Y, 80, 29, bOn ? Ac::Cyan : bOver ? FColor(47, 140, 255) : FColor(18, 38, 66), bOn ? 1 : bOver ? .55f : .6f); P.Text(I ? TEXT("流動") : TEXT("固定"), X1 + 40, Ay + 253.3f, 16, bOn ? Semi : Regular, bOn ? OnSignal : Ink, 1, 0, 0); Ring(P, R, Id); Items.Add({Id, R, [this, I]() { Host.Click(); bAtAuto = I == 1; }});
	}
	Check(TEXT("at:rand"), Ax + 18, Ay + 289.4f, TEXT("定期隨機換天氣"), bAtRandom);
	const auto Send = [this](bool bRandom) { return [this, bRandom]() { Host.Atmosphere(AtHour, AtWeather, AtSpeed, bAtAuto, bAtRandom, bRandom); }; };
	Button(P, Items, TEXT("at:go"), Ax + 14, Ay + 301, 136, 41.6f, TEXT("套用並繼續飛行"), 16, LookAcPrimary, Send(false)); Button(P, Items, TEXT("at:random"), Ax + 150, Ay + 301, 152, 41.6f, TEXT("隨機換天氣並繼續"), 16, LookAc, Send(true));
}

// ================================================================= 設定
void SAzrMenu::Settings(FPainter& P, TArray<FItem>& Items) const
{
	const float W = Wide, Top = 74.7f, Bottom = 1068;
	P.Box(0, 0, W, 1080, FColor(0x0a, 0x12, 0x1c));
	if (P.Out)      // 網頁：radial-gradient(ellipse at 50% 30%, #15283d, #0a121c 78%)＋40 px 的格線
	{
		constexpr int32 Rn = 12, An = 48; const float Rx = W / 2 * UE_SQRT_2 * .78f, Ry = 756 * UE_SQRT_2 * .78f; TArray<FSlateVertex> V; TArray<SlateIndex> Ix; const FSlateRenderTransform Tr = P.G->GetAccumulatedRenderTransform(); const FStop Q[] = {{0, FColor(0x15, 0x28, 0x3d), 1}, {1, FColor(0x0a, 0x12, 0x1c), 1}};
		for (int32 I = 0; I <= Rn; I++) for (int32 J = 0; J < An; J++) { const float T = float(I) / Rn, An1 = J * UE_TWO_PI / An; V.Add(FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, FVector2f(W / 2 + Rx * T * FMath::Cos(An1), 324 + Ry * T * FMath::Sin(An1)) * P.K, FVector2f(.5f, .5f), FVector2f(1, 1), At(Q, T))); if (I < Rn) { const int32 A = I * An + J, B = I * An + (J + 1) % An; Ix.Append({SlateIndex(A), SlateIndex(B), SlateIndex(A + An), SlateIndex(B), SlateIndex(B + An), SlateIndex(A + An)}); } }
		P.Clip(0, 0, W, 1080); FSlateDrawElement::MakeCustomVerts(*P.Out, P.L++, FSlateApplication::Get().GetRenderer()->GetResourceHandle(*FCoreStyle::Get().GetBrush("GenericWhiteBox")), V, Ix, nullptr, 0, 0); P.Unclip();
		for (float X = 0; X < W; X += 40) P.Box(X, 0, 1, 1080, Friend, .04f); for (float Y = 0; Y < 1080; Y += 40) P.Box(0, Y, W, 1, Friend, .04f);
	}
	// 標題列
	P.Text(TEXT("設定"), 32, 32.5f, 26, Bold, Ink, 1, 2.08f); P.Text(TEXT("變更會自動儲存"), 98.2f, 37, 15, Regular, Muted, 1, 2.08f); P.Box(32, 61.7f, W - 64, 1, Friend, .35f);
	float Hx = W - 32 - 50; Button(P, Items, TEXT("返回"), Hx, 15.8f, 50, 34, TEXT("返回"), 14, LookPrimary, [this]() { M->Show(SettingsBack); }, true); const FString Full = Info.bFullscreen ? TEXT("離開全螢幕") : TEXT("全螢幕"); const float Fw = P.Width(Full, 14, Semi) + 22; Hx -= 14 + Fw; Button(P, Items, TEXT("全螢幕"), Hx, 15.8f, Fw, 34, Full, 14, LookGhost, Host.Fullscreen);
	if (!Status.IsEmpty()) P.Text(Status, Hx - 14, 32.8f, 14, Regular, bStatusErr ? Hostile : Ok, 1, 0, 1);
	// 左邊分類
	const TCHAR* Tabs[][2] = {{TEXT("畫面與效能"), TEXT("解析度、震動、FPS")}, {TEXT("聲音"), TEXT("音量、無線電")}, {TEXT("操作"), TEXT("搖桿、震動")}, {TEXT("按鍵配置"), TEXT("手把、鍵盤")}, {TEXT("遊戲"), TEXT("機體、參數")}, {TEXT("資料"), TEXT("匯出匯入、還原、版權")}};
	for (int32 I = 0; I < 6; I++)
	{
		const float X = 32, Y = Top + 72 * I, Bw = 230, H = 66; const bool bSel = int32(Tab) == I; const FString Id = FString::Printf(TEXT("tab%d"), I); const FBox2f R(FVector2f(X, Y), FVector2f(X + Bw, Y + H)); const FColor E = bSel ? Signal : R.IsInside(Mouse) || Focus == Id ? Muted : Line;
		const float Xs[] = {X, X + Bw - 12, X + Bw}; P.Strip(Xs, [&](float V) { return FVector2f(Y + FMath::Max(0.f, V - (X + Bw - 12)), Y + H); }, [&](float) { return bSel ? WithA(FColor(52, 70, 40), .55f) : WithA(FColor(15, 27, 41), .78f); });
		P.Box(X, Y, Bw - 12, 1, E); P.Box(X, Y + H - 1, Bw, 1, E); P.Box(X, Y + 1, bSel ? 5 : 1, H - 2, E); P.Box(X + Bw - 1, Y + 12, 1, H - 13, E);
		P.Text(FString::Printf(TEXT("%02d"), I + 1), 45, Y + 33, 12, Bold, bSel ? Signal : Friend, 1, .96f); P.Text(Tabs[I][0], 83, Y + 23.5f, 16, Bold, Ink, 1, .64f); P.Text(Tabs[I][1], 83, Y + 45.5f, 12, Regular, Muted);
		if (Focus == Id) { P.Frame(X + 1, Y + 1, Bw - 2, H - 2, 2, Signal); }      // 網頁的外框被切角裁掉看不到，這裡畫在裡面，手把才知道選到哪
		Items.Add({Id, R, [this, I, Id]() { if (int32(Tab) == I) return; Host.Click(); M->Tab = ETab(I); M->Scroll = 0; M->PadCapture = M->KeyCapture = -1; M->Armed = -1; Say(FString()); if (!Focus.IsEmpty()) M->Focus = Id; }});
	}

	// 右邊內容：由上往下排
	const float X = 284, Cw = 976, In = X + 17, Re = X + Cw - 17; float Y = Top - Scroll; const int32 FirstItem = Items.Num(); P.Clip(X - 8, Top - 8, Cw + 16, Bottom - Top + 8);
	float CardTop = 0; bool bFirst = true; TArray<TFunction<void()>> Later;      // 卡片的高度排完才知道，底色先留一層
	int32 Under = 0;
	const auto Open = [&](const TCHAR* T, const TCHAR* Sub = nullptr) { CardTop = Y; Under = P.L; P.L += 6; P.Box(In, Y + 15, 3, 17.4f, Friend); const float Wd = P.Text(T, In + 11, Y + 23.7f, 12, Semi, Friend, 1, 3.6f); if (Sub) P.Text(Sub, In + 11 + Wd + 12, Y + 23.7f, 12, Regular, Muted, 1, .72f); Y += 38.4f; bFirst = true; };
	const auto Close = [&]() { Y += 7; const int32 Keep = P.L; P.L = Under; P.Box(X, CardTop, Cw, Y - CardTop, FColor(14, 24, 36), .86f); P.Frame(X, CardTop, Cw, Y - CardTop, 1, Line); P.L = Keep; Y += 14; };
	/** 一列：左邊名稱說明；傳回控制項的正中央 */
	const auto Row = [&](const TCHAR* T, const FString& D, FColor Dc = Muted) { const float B = bFirst ? 0 : 1, H = D.IsEmpty() ? 57 + B : 62.7f + B; if (!bFirst) P.Box(In, Y, Re - In, 1, Line, .55f); bFirst = false; const float C = Y + B + (H - B) / 2; if (D.IsEmpty()) P.Text(T, In, C, 15.5f, Semi, Ink); else { P.Text(T, In, Y + B + 21.2f, 15.5f, Semi, Ink); P.Text(D, In, Y + B + 43.4f, 13, Regular, Dc); } Y += H; return C; };
	const auto Slide = [&](const TCHAR* Id, float C, double FSettings::* V, double Lo, double Hi, double Step, const FString& Out, bool bOff = false) {
		const float X1 = Re - 210.2f, Wd = 129, T = float(FMath::Clamp((Opt->*V - Lo) / (Hi - Lo), 0.0, 1.0)), Knob = X1 + 8 + (Wd - 16) * T, Was = P.A; if (bOff) P.A *= .4f; P.Round(X1, C - 4, Wd, 8, 4, Native, 1, NativeEdge); P.Round(X1, C - 4, Knob - X1 + 4, 8, 4, Signal, 1, NativeEdge); P.Round(Knob - 8, C - 8, 16, 16, 8, Signal, 1, Signal); P.Text(Out, Re, C, 16, Bold, Ink, 1, 0, 1); P.A = Was;
		const FBox2f R(FVector2f(X1, C - 8), FVector2f(X1 + Wd, C + 8)); Ring(P, R, Id); if (bOff) return; const auto Set = [this, V, Lo, Hi, Step](double N) { Opt->*V = FMath::Clamp(Lo + FMath::RoundToDouble((N - Lo) / Step) * Step, Lo, Hi); Host.Changed(); };
		Items.Add({Id, R, []() {}, [this, V, Step, Set](int32 D) { Set(Opt->*V + D * Step); }, [Set, Lo, Hi, X1, Wd](float Mx) { Set(Lo + (Hi - Lo) * FMath::Clamp((Mx - X1 - 8) / (Wd - 16), 0.f, 1.f)); }, false, true, true, Opt->*V <= Lo + Step * .5}); };
	const auto Switch = [&](const TCHAR* Id, float C, bool FSettings::* V) {
		const bool b = Opt->*V; const float X1 = Re - 74.9f; P.Box(X1, C - 12, 46, 24, b ? Signal : SegBack, b ? .2f : 1); P.Frame(X1, C - 12, 46, 24, 1, b ? Signal : Line); P.Box(X1 + (b ? 26 : 4), C - 8, 16, 16, b ? Signal : Muted); P.Text(b ? TEXT("開") : TEXT("關"), X1 + 56, C, 13.5f, Regular, b ? Signal : Muted);
		if (Focus == Id) P.Frame(X1 - 4, C - 16, 54, 32, 2, Signal); Items.Add({Id, FBox2f(FVector2f(X1, C - 19), FVector2f(Re, C + 19)), [this, V]() { Opt->*V = !(Opt->*V); Host.Changed(); }, nullptr, nullptr, false, true}); };
	const auto Seg = [&](const FString& Id, float X1, float C, TConstArrayView<FString> T, int32 Cur, TFunction<void(int32)> Pick) {      // X1 < 0：靠右
		TArray<float> Ws; float Sum = 2; for (int32 I = 0; I < T.Num(); I++) { Ws.Add(FMath::Max(58.f, P.Width(T[I], 14.5f, Bold, .58f) + 28) + (I ? 1 : 0)); Sum += Ws[I]; } float Bx = X1 < 0 ? Re - Sum : X1; P.Box(Bx, C - 20, Sum, 40, SegBack); P.Frame(Bx, C - 20, Sum, 40, 1, Line); Bx += 1; const float L0 = Bx;
		for (int32 I = 0; I < T.Num(); I++)
		{
			const FBox2f R(FVector2f(Bx, C - 19), FVector2f(Bx + Ws[I], C + 19)); const FString Me = FString::Printf(TEXT("%s#%d"), *Id, I); if (I) P.Box(Bx, C - 19, 1, 38, Line); if (I == Cur) P.Box(Bx + (I ? 1 : 0), C - 19, Ws[I] - (I ? 1 : 0), 38, Signal); P.Text(T[I], Bx + (I ? 1 : 0) + (Ws[I] - (I ? 1 : 0) + .58f) / 2, C, 14.5f, Bold, I == Cur ? OnSignal : R.IsInside(Mouse) ? Ink : Muted, 1, .58f, 0);
			const int32 N = T.Num(); Items.Add({Me, R, [this, I, Cur, Pick, Id]() { if (I == Cur) return; Host.Click(); Pick(I); if (!Focus.IsEmpty()) M->Focus = FString::Printf(TEXT("%s#%d"), *Id, I); }, [this, Cur, N, Pick, Id](int32 D) { const int32 J = FMath::Clamp(Cur + D, 0, N - 1); if (J == Cur) return; Host.Click(); Pick(J); M->Focus = FString::Printf(TEXT("%s#%d"), *Id, J); }, nullptr, false, true, false, Cur <= 0}); Bx += Ws[I];
		}
		float Rx = L0; for (int32 I = 0; I < T.Num(); I++) { Ring(P, FBox2f(FVector2f(Rx, C - 19), FVector2f(Rx + Ws[I], C + 19)), FString::Printf(TEXT("%s#%d"), *Id, I)); Rx += Ws[I]; } return Sum; };
	const auto Small = [&](const TCHAR* Id, float C, const FString& T, int32 Look, TFunction<void()> F) { const float Wd = P.Width(T, 14, Semi) + 22; Button(P, Items, Id, Re - Wd, C - 17, Wd, 34, T, 14, Look, F); };

	switch (Tab)
	{
	case ETab::Gfx:
	{
		Open(TEXT("畫質")); const FString Rs[] = {TEXT("70%"), TEXT("85%"), TEXT("100%")}; const int32 Cur = Opt->renderScale >= .99 ? 2 : Opt->renderScale >= .8 ? 1 : 0;
		Seg(TEXT("繪製解析度"), -1, Row(TEXT("繪製解析度"), TEXT("3D 畫面的解析度，HUD 與文字不受影響。降低可以減輕顯示卡負擔，畫面會稍糊")), Rs, Cur, [this](int32 I) { const double V[] = {.7, .85, 1}; Opt->renderScale = V[I]; Host.Changed(); }); Close();
		Open(TEXT("畫面效果")); Switch(TEXT("鏡頭震動"), Row(TEXT("鏡頭震動"), TEXT("後燃器、High-G、爆炸與被命中時的鏡頭震動")), &FSettings::cameraShake); Switch(TEXT("顯示 FPS"), Row(TEXT("顯示 FPS"), TEXT("左上角顯示每秒畫面數")), &FSettings::showFps); Close(); break;
	}
	case ETab::Audio:
		Open(TEXT("音量")); Slide(TEXT("總音量"), Row(TEXT("總音量"), TEXT("所有聲音（警示音與介面音只受這一項影響）")), &FSettings::volume, 0, 1, .05, Pct(Opt->volume)); Slide(TEXT("配樂"), Row(TEXT("配樂"), FString()), &FSettings::musicVolume, 0, 1, .05, Pct(Opt->musicVolume));
		Slide(TEXT("飛行"), Row(TEXT("飛行"), TEXT("引擎、氣流、後燃器、音爆、掠過、其他飛機的飛行聲")), &FSettings::flightVolume, 0, 1, .05, Pct(Opt->flightVolume)); Slide(TEXT("戰鬥音效"), Row(TEXT("戰鬥音效"), TEXT("武器、爆炸、撞擊")), &FSettings::sfxVolume, 0, 1.5, .05, Pct(Opt->sfxVolume));
		Slide(TEXT("自己的機砲"), Row(TEXT("自己的機砲"), TEXT("在戰鬥音效之上再乘的倍率")), &FSettings::gunVolume, 0, 3, .1, FString::Printf(TEXT("×%.1f"), Opt->gunVolume)); Close();
		Open(TEXT("無線電語音")); Switch(TEXT("無線電語音"), Row(TEXT("無線電語音"), TEXT("這一版還沒有無線電，設定會先存著"), FColor(0xe8, 0xb0, 0x4a)), &FSettings::voice); Slide(TEXT("語音音量"), Row(TEXT("語音音量"), FString()), &FSettings::voiceVolume, 0, 1, .05, Pct(Opt->voiceVolume), !Opt->voice); Close(); break;
	case ETab::Ctl:
		Open(TEXT("搖桿手感"), TEXT("手把")); Switch(TEXT("反轉俯仰"), Row(TEXT("反轉俯仰"), Opt->invertPitch ? TEXT("搖桿往上推 = 抬頭") : TEXT("搖桿往下拉 = 抬頭（飛行模擬的慣例）")), &FSettings::invertPitch); Slide(TEXT("靈敏度"), Row(TEXT("靈敏度"), TEXT("搖桿推到底時的轉向量")), &FSettings::sensitivity, .5, 1.5, .05, Two(Opt->sensitivity));
		Slide(TEXT("死區"), Row(TEXT("死區"), TEXT("搖桿回中時的漂移忽略範圍；太小會自己慢慢轉")), &FSettings::deadzone, 0, .4, .01, Two(Opt->deadzone)); Slide(TEXT("扳機啟動門檻"), Row(TEXT("扳機啟動門檻"), TEXT("L2／R2 壓到多深才算有壓")), &FSettings::triggerThreshold, 0, .4, .01, Two(Opt->triggerThreshold)); Slide(TEXT("後燃器門檻"), Row(TEXT("後燃器門檻"), TEXT("R2 壓到多深開啟後燃器")), &FSettings::abThreshold, .6, 1, .01, Two(Opt->abThreshold)); Close();
		Open(TEXT("震動與扳機"), TEXT("DualSense")); Switch(TEXT("手把震動"), Row(TEXT("手把震動"), FString()), &FSettings::vibration); Switch(TEXT("自適應扳機"), Row(TEXT("自適應扳機"), TEXT("High-G 要用力壓 L2＋R2（DualSense）")), &FSettings::adaptiveTriggers);
		Small(TEXT("手把測試"), Row(TEXT("手把測試"), TEXT("看每個按鍵、類比軸的即時數值，並測試震動")), TEXT("開啟手把測試"), LookNormal, [this]() { M->Show(EAzrPage::PadTest); }); Close(); break;
	case ETab::Keys:
	{
		const bool bPad = !bKeyboardTable; Open(bPad ? TEXT("手把按鍵") : TEXT("鍵盤按鍵")); const FString Dv[] = {TEXT("手把"), TEXT("鍵盤")}; const float C = Y + 22, Sw = Seg(TEXT("裝置"), In, C, Dv, bPad ? 0 : 1, [this](int32 I) { M->bKeyboardTable = I == 1; M->Scroll = 0; });
		if (bPad) P.Para(TEXT("預設是標準手把配置（Xbox、DualSense、Switch Pro 等任何廠牌都適用）。某個按鍵沒反應時，先到「操作 → 手把測試」看它的編號，再回來變更。"), In + Sw + 14, C - 19.6f, Re - In - Sw - 14, 13.5f, 19.6f, Muted); else P.Text(TEXT("黃色框是你改過的按鍵。"), In + Sw + 14, C, 13.5f, Regular, Muted);
		Y += 52; const float Xb = In + 401.6f, Xc = bPad ? In + 611.5f : Xb; P.Text(TEXT("功能"), In + 6, Y + 15, 14, Semi, Muted); if (bPad) P.Text(TEXT("標準配置"), Xb, Y + 15, 14, Semi, Muted); P.Text(bPad ? TEXT("目前") : TEXT("按鍵"), Xc, Y + 15, 14, Semi, Muted); Y += 30.5f; P.Box(In, Y - 1, Re - In, 1, Line);
		for (int32 I = 0; I < (bPad ? int32(azr::PA_Count) : 27); I++, Y += 43)
		{
			const FString Id = FString::Printf(TEXT("%s%d"), bPad ? TEXT("pad") : TEXT("key"), I); const bool bSet = bPad ? Opt->gamepadBindings.Contains(azrui::PadActions[I].Id) : Opt->keyBindings.Contains(azrui::KeyActions[I].Id), bSee = Y > Top - 50 && Y < Bottom; const float Yc = Y + 21.5f;
			if (bSee) { P.Text(bPad ? azrui::PadActions[I].Label : azrui::KeyActions[I].Label, In + 6, Yc, 14, Regular, Ink); if (bPad) P.Text(azrui::PadActions[I].Ps, Xb, Yc, 14, Regular, Muted); const FString T = bPad ? azrui::BindName(Opt->Pad(I)) : azrui::KeyName(Opt->Key(I)); const float Kw = FMath::Max(54.f, P.Width(T, 13.5f) + 20); P.Round(Xc, Yc - 15, Kw, 30, 3, Well, 1, bSet ? Signal : Line); P.Box(Xc + 2, Yc + 13, Kw - 4, 1, bSet ? Signal : Line); P.Text(T, Xc + Kw / 2, Yc - .5f, 13.5f, Regular, bSet ? Signal : Ink, 1, 0, 0); P.Box(In, Y + 42, Re - In, 1, Line, .5f); }
			Button(P, Items, Id, Re - 56, Yc - 17, 50, 34, TEXT("變更"), 14, LookGhost, [this, I, bPad]() {
				if (!bPad) { M->PadCapture = -1; M->KeyCapture = I; Say(FString::Printf(TEXT("「%s」：請按下新的按鍵…"), azrui::KeyActions[I].Label)); return; }
				if (!Info.Sticks || Info.Sticks->empty()) { Say(TEXT("請先接上手把並按任一鍵"), true); return; }
				const azrui::FPadAction& A = azrui::PadActions[I]; M->KeyCapture = -1; M->PadCapture = I; M->CaptureT = 0; M->bBase = false; Say(FString::Printf(TEXT("「%s」：請放開所有按鍵，再按下要用的按鍵%s…"), A.Label, A.bAxis || A.bAnalog ? TEXT("或推動搖桿／扳機") : TEXT(""))); });
		}
		P.Box(In, Y, Re - In, 1, Line, .55f); const FString Rt = bPad ? TEXT("手把按鍵還原預設") : TEXT("鍵盤按鍵還原預設"); Button(P, Items, TEXT("按鍵還原"), In, Y + 11, P.Width(Rt, 14, Semi) + 22, 34, Rt, 14, LookGhost, [this, bPad]() { if (bPad) Opt->gamepadBindings.Reset(); else Opt->keyBindings.Reset(); Host.Changed(); Say(bPad ? TEXT("手把按鍵已還原預設") : TEXT("鍵盤按鍵已還原預設")); }); Y += 55; Close(); break;
	}
	case ETab::Game: Open(TEXT("機體")); P.Text(TEXT("這一版只有 F-14，還不能換機體、改遊戲參數。"), In, Y + 14, 13.5f, Regular, Muted); Y += 30; Close(); break;
	case ETab::Data:
	{
		const FString File = FPaths::Combine(FPlatformProcess::UserDir(), TEXT("AzureRequiem"), TEXT("azure-requiem-settings.json"));
		Open(TEXT("備份與搬移")); Small(TEXT("匯出"), Row(TEXT("匯出設定"), TEXT("把所有設定（畫面、聲音、操作、按鍵）存成 JSON，放在「文件」的 AzureRequiem 資料夾，也複製到剪貼簿")), TEXT("匯出"), LookNormal, [this, File]() { const FString T = Opt->ToJson(); FPlatformApplicationMisc::ClipboardCopy(*T); const bool bOk = FFileHelper::SaveStringToFile(T, *File, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM); Say(bOk ? TEXT("已匯出，也複製到剪貼簿了") : TEXT("檔案寫不進去，只複製到剪貼簿"), !bOk); });
		Small(TEXT("匯入"), Row(TEXT("匯入設定"), TEXT("先看剪貼簿有沒有設定，沒有就讀先前匯出的檔案；網頁版匯出的也可以")), TEXT("匯入"), LookNormal, [this, File]() { FString T; FPlatformApplicationMisc::ClipboardPaste(T); bool bOk = T.TrimStart().StartsWith(TEXT("{")) && Opt->FromJson(T); if (!bOk) bOk = FFileHelper::LoadFileToString(T, *File, FFileHelper::EHashOptions::None, FILEREAD_Silent) && Opt->FromJson(T); if (bOk) Host.Changed(); Say(bOk ? TEXT("已匯入設定") : TEXT("找不到匯出的設定，或 JSON 格式有誤"), !bOk); }); Close();
		Open(TEXT("還原")); const bool bArm = Armed > 0 && FPlatformTime::Seconds() - Armed < 4; Small(TEXT("還原預設"), Row(TEXT("全部設定還原預設"), TEXT("畫面、聲音、操作、按鍵全部回到預設值")), bArm ? TEXT("再按一次確定還原") : TEXT("全部設定還原預設"), bArm ? LookDanger : LookGhost, [this, bArm]() { if (!bArm) { M->Armed = FPlatformTime::Seconds(); return; } M->Armed = -1; *Opt = FSettings(); Host.Changed(); Say(TEXT("已還原所有設定")); }); Close();
		Open(TEXT("關於")); P.Text(Info.Version.IsEmpty() ? TEXT("開發版") : *Info.Version, Re, Row(TEXT("版本"), FString()), 16, Regular, Ink, 1, 0, 1); Small(TEXT("版權"), Row(TEXT("版權與製作名單"), FString()), TEXT("開啟"), LookNormal, [this]() { M->Show(EAzrPage::Credits); }); Close(); break;
	}
	}
	P.Unclip(); BodyH = Y - 14 + Scroll - Top; for (int32 I = FirstItem; I < Items.Num(); I++) Items[I].bBody = true;
	if (const float Max = BodyH - (Bottom - Top); Max > 1) { const float H = Bottom - Top, Th = H * H / BodyH; P.Box(X + Cw + 4, Top, 8, H, FColor(0x2c, 0x2c, 0x2c), .6f); P.Round(X + Cw + 5, Top + (H - Th) * Scroll / Max, 6, Th, 3, FColor(0x9f, 0x9f, 0x9f), 1, FColor(0x9f, 0x9f, 0x9f)); }
}

// ================================================================= 手把測試
void SAzrMenu::PadTest(FPainter& P, TArray<FItem>& Items) const
{
	const float W = Wide, Cw = (W - 96) / 3, Tx = Cw - 30; if (SettingsBack == EAzrPage::Title) P.Box(0, 0, W, 1080, Black); P.Box(0, 0, W, 1080, FColor(12, 20, 30), .93f); P.Text(TEXT("手把偵測與按鍵測試"), 32, 36.5f, 26, Bold, Ink, 1, .26f);
	const azr::StickState* D = nullptr; if (Info.Sticks) for (const azr::StickState& Q : *Info.Sticks) if (!D || (Q.vid == 0x054C && D->vid != 0x054C)) D = &Q;
	struct FTop { const TCHAR* T; TFunction<void()> F; int32 L; }; const FTop Tops[] = {{TEXT("返回"), [this]() { M->Show(EAzrPage::Settings); }, LookPrimary}, {TEXT("按鍵配置"), [this]() { M->Tab = ETab::Keys; M->Show(EAzrPage::Settings); }, LookNormal}, {TEXT("測試扳機阻力"), Host.TestTriggers, LookNormal}, {TEXT("測試震動"), Host.TestRumble, LookNormal}};
	float X = W - 32; TArray<FItem> Tmp; for (const FTop& T : Tops) { const float Bw = P.Width(T.T, 14, Semi) + 22; X -= Bw; Button(P, Tmp, T.T, X, 19.8f, Bw, 34, T.T, 14, T.L, T.F, T.L == LookPrimary); X -= 14; } for (int32 I = Tmp.Num(); I-- > 0;) Items.Add(Tmp[I]);
	const int32 Under = P.L; P.L += 20; float Y = 84.7f; const auto H3 = [&](float X1, float& Yy, const TCHAR* T) { P.Text(T, X1, Yy + 11.6f, 16, Bold, Ink, 1, .16f); Yy += 33.2f; }; const auto Note = [&](const FString& T, const FColor& C) { Y += P.Para(T, 47, Y, Tx, 14, 20.3f, C) * 20.3f + 10; };
	H3(47, Y, TEXT("裝置")); if (D) { int32 Ax = 0; for (const bool b : D->has) Ax += b; Note(FString::Printf(TEXT("%s｜mapping：%s｜按鍵 %d｜軸 %d"), UTF8_TO_TCHAR(D->name.c_str()), D->standard ? TEXT("standard") : TEXT("（非標準）"), D->buttons, Ax), Muted); } else Note(TEXT("未偵測到手把。請接上手把後按任一按鍵。"), Muted);
	H3(47, Y, TEXT("震動與自適應扳機")); Note(!Info.PadProblem.IsEmpty() ? Info.PadProblem : !D ? FString(TEXT("還沒有手把")) : D->vid == 0x054C && D->pid != 0x05C4 && D->pid != 0x09CC ? FString(TEXT("DualSense：震動與扳機阻力由遊戲直接控制")) : FString(TEXT("這支手把沒有扳機阻力；震動要看手把支不支援")), Signal);
	Note(TEXT("逐一按下手把按鍵，亮起的格子就是它的編號；格子下方是目前綁定到該編號的功能。若編號與預期不同，到「按鍵配置」重新綁定。"), Muted); H3(47, Y, TEXT("組合鍵與優先權"));
	const auto Is = [&](int32 A) { return D && azr::ReadPad(*D, Opt->Pad(A)) > .5; }; const azr::ControlInput& C = Info.Input; const struct { const TCHAR* T; bool b; } Combos[] = {{TEXT("L2 + R2　High-G"), C.highG}, {TEXT("L1 + R1　自動回正"), C.autoLevel}, {TEXT("L3 + R3　熱焰彈"), Is(azr::PA_L3) && Is(azr::PA_View)}, {TEXT("單獨 L1／R1　偏航"), C.yaw != 0}, {TEXT("長按 △　追蹤視角"), TrackT > .35}, {TEXT("R2 全壓　後燃器"), C.throttle >= 1}};
	float Cx = 47; for (const auto& Q : Combos) { const float Bw = P.Width(Q.T, 13.5f) + 22; if (Cx + Bw > 47 + Tx) { Cx = 47; Y += 33.6f; } P.Round(Cx, Y, Bw, 27.6f, 2, Panel, 0, Q.b ? Ok : Line); P.Text(Q.T, Cx + 11, Y + 13.8f, 13.5f, Regular, Q.b ? Ok : Muted); Cx += Bw + 6; } Y += 37.6f;
	Y += P.Para(FString::Printf(TEXT("解析後的輸入　俯仰 %.2f　滾轉 %.2f　偏航 %.0f　加速 %.2f　減速 %.2f　觀察 %.2f, %.2f"), C.pitch, C.roll, C.yaw, C.throttle, C.brake, Info.LookX, Info.LookY), 47, Y, Tx, 14, 20.3f, Muted) * 20.3f + 25; float Bot = Y;

	const float X2 = 32 + Cw + 16 + 15, X3 = X2 + Cw + 16; float Y2 = 84.7f, Y3 = 84.7f; H3(X2, Y2, TEXT("按鍵")); H3(X3, Y3, TEXT("類比軸"));
	if (D)
	{
		const int32 N = FMath::Max(1, int32((Tx + 6) / 92)); const float Gw = (Tx - 6 * (N - 1)) / N; const int32 Count = FMath::Min(D->buttons, 48);
		for (int32 I = 0; I < Count; I++)
		{
			const float Gx = X2 + (I % N) * (Gw + 6), Gy = Y2 + (I / N) * 74.5f; const float V = float(azr::ReadPad(*D, {true, I, 1, false})); FString Use; if (D->standard) for (int32 A = 0; A < azr::PA_Count; A++) if (const azr::PadBind B = Opt->Pad(A); B.button && B.i == I) Use += (Use.IsEmpty() ? TEXT("") : TEXT("、")) + FString(azrui::PadActions[A].Label);
			P.Round(Gx, Gy, Gw, 68.5f, 2, V > .5f ? FColor(0x3a, 0x32, 0x10) : Well, 1, V > .5f ? Signal : Line); P.Text(FString::Printf(TEXT("按鍵 %d"), I), Gx + 8, Gy + 16.1f, 14, Bold, Ink); P.Clip(Gx, Gy, Gw, 66); P.Para(Use.IsEmpty() ? FString(TEXT("—")) : Use, Gx + 8, Gy + 25.8f, Gw - 16, 12.5f, 18.1f, Ink); P.Unclip(); if (V > 0) P.Box(Gx + 1, Gy + 64.5f, (Gw - 2) * V, 3, Signal);
		}
		Bot = FMath::Max(Bot, Y2 + ((Count + N - 1) / N) * 74.5f + 9); int32 Slot = 0;
		for (int32 I = 0; I < 8; I++) if (D->has[I]) { const float V = float(D->ax[I]), Yc = Y3 + Slot++ * 23.8f + 9.4f, Bw = Tx - 122; P.Text(FString::Printf(TEXT("軸 %d"), I), X3, Yc, 13, Regular, Ink); P.Box(X3 + 62, Yc - 4.5f, Bw, 9, FColor(0x0d, 0x16, 0x20)); P.Frame(X3 + 62, Yc - 4.5f, Bw, 9, 1, Line); const float Mid = X3 + 62 + Bw / 2, Len = FMath::Abs(V) * (Bw - 2) / 2; P.Box(V >= 0 ? Mid : Mid - Len, Yc - 3.5f, Len, 7, Signal); P.Text(FString::Printf(TEXT("%.2f"), V), X3 + Tx - 52, Yc, 13, Regular, Ink); }
	}
	const int32 Keep = P.L; P.L = Under; for (int32 I = 0; I < 3; I++) P.Round(32 + I * (Cw + 16), 69.7f, Cw, Bot - 69.7f, 3, Panel, 1, Line); P.L = Keep;
}

// ================================================================= 版權
void SAzrMenu::Credits(FPainter& P, TArray<FItem>& Items) const
{
	const TCHAR* Rows[][2] = {{TEXT("機體模型"), TEXT("SIpriv、andertan（CC BY 4.0）與 bohmerang（CC BY-NC-SA 4.0）。F-14、F-22、F-35 的可動模型由導演提供（模型檔內未標示作者與授權）。")}, {TEXT("Stingray（ANZU）"), TEXT("改作自 cakcibor3315 的「Arkbird」（CC BY 4.0）。")}, {TEXT("RAVEN 1（SF 37）"), TEXT("改作自 manilov.ap 的 JA37（CC BY 4.0）。")}, {TEXT("飛彈、艦艇與防空武器"), TEXT("RickSlash、yakudami、seangorman、Muhamad Mirza Arrafi（CC BY 4.0）。")},
		{TEXT("島嶼地形"), TEXT("Mapzen Terrain Tiles（USGS SRTM／GMTED2010、NOAA ETOPO1、EU-DEM／Copernicus）。")}, {TEXT("第三關地圖（淡水・八里）"), TEXT("地形：Mapzen Terrain Tiles。地表分類：ESA WorldCover 10 m 2021 v200（© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium，CC BY 4.0）。港口岸線：© OpenStreetMap contributors（ODbL）。")},
		{TEXT("第三關衛星底色、建築與高架道路（第 45.26 版）"), TEXT("衛星底色：ESA WorldCover 2021 Sentinel-2 合成影像（© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium，CC BY 4.0）。建築、道路與橋梁：Overture Maps Foundation（© OpenStreetMap contributors，ODbL；Shi et al. 2023 East Asian building data，CC BY 4.0）。")}, {TEXT("第三關永和、五股地面航照（第 46.16 版）"), TEXT("內政部國土測繪中心 正射影像（通用版，約 0.5 m）。依政府資料開放授權條款第 1 版使用；來源：內政部國土測繪中心。")},
		{TEXT("地表材質與樹木"), TEXT("ambientCG（ambientcg.com，CC0）、Poly Haven（polyhaven.com，CC0）。樹木的替身貼圖由 Poly Haven 的模型烘焙而成。")}, {TEXT("體積雲與大氣"), TEXT("@takram/three-clouds、@takram/three-atmosphere（MIT）。")}, {TEXT("夜空銀河"), TEXT("The Milky Way panorama，ESO/S. Brunier（CC BY 4.0）。")}, {TEXT("字型"), TEXT("Saira Semi Condensed、Share Tech Mono（SIL Open Font License 1.1）。")}};
	float H = 122.7f + 10 + 45 + 23 + 3; TArray<int32> N; for (const auto& R : Rows) { N.Add(P.Wrap(R[1], 710, 14).Num()); H += 32.9f + 21.7f * N.Last(); } H -= 3;
	const float X = (Wide - 760) / 2, Y0 = FMath::Max(8.f, (1080 - H) / 2); float Y = Y0 + 122.7f; if (SettingsBack == EAzrPage::Title) P.Box(0, 0, Wide, 1080, Black); P.Box(0, 0, Wide, 1080, FColor(8, 14, 22), .72f); P.Round(X, Y0, 760, H, 3, Panel, 1, Line); P.Box(X, Y0, 760, 4, Signal); P.Text(TEXT("版權與素材來源"), X + 25, Y0 + 47.5f, 30, Bold, Ink, 1, .3f); P.Text(TEXT("Azure Requiem - Ballad of the Silent Sky"), X + 25, Y0 + 97.1f, 16, Regular, Muted);
	for (int32 I = 0; I < N.Num(); I++) { P.Text(Rows[I][0], X + 25, Y + 8.5f, 13, Semi, Muted); P.Para(Rows[I][1], X + 25, Y + 22.9f, 710, 14, 21.7f, Muted); Y += 32.9f + 21.7f * N[I]; }
	Button(P, Items, TEXT("返回"), X + 25, Y0 + H - 68, 66, 45, TEXT("返回"), 16, LookPrimary, [this]() { M->Show(CreditsBack); }, true);
}

// ================================================================= 共用
void SAzrMenu::Layout(FPainter& P, TArray<FItem>& Items) const { switch (Now) { case EAzrPage::Loading: Loading(P); break; case EAzrPage::Title: Title(P, Items); break; case EAzrPage::Pause: Pause(P, Items); break; case EAzrPage::Settings: Settings(P, Items); break; case EAzrPage::PadTest: PadTest(P, Items); break; case EAzrPage::Credits: Credits(P, Items); break; default: break; } }
TArray<SAzrMenu::FItem> SAzrMenu::Current() const { FPainter P(*Face); TArray<FItem> R; Layout(P, R); return R; }
int32 SAzrMenu::OnPaint(const FPaintArgs&, const FGeometry& G, const FSlateRect&, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle&, bool) const
{
	const FVector2f Z(G.GetLocalSize()); if (Z.Y < 2) return Layer; FPainter P(*Face); P.G = &G; P.Out = &Out; P.L = Layer; P.K = Z.Y / 1080; Wide = Z.X / P.K; TArray<FItem> Items; Layout(P, Items); return P.L + 1;
}

void SAzrMenu::Reveal() { if (Revealed >= 0) return; Revealed = FPlatformTime::Seconds(); bTitleMenu = true; TitleSel = 0; TitleRow = -56.5f; bOkWas = bBackWas = true; Held = TEXT("x"); Host.Click(); }
void SAzrMenu::ToBody(const FItem& I) { if (!I.bBody) return; const float Top = 74.7f, Bottom = 1068; if (I.R.Min.Y < Top) Scroll += I.R.Min.Y - Top; else if (I.R.Max.Y > Bottom) Scroll += I.R.Max.Y - Bottom; Scroll = FMath::Clamp(Scroll, 0.f, FMath::Max(0.f, BodyH - (Bottom - Top))); }

void SAzrMenu::Move(const TCHAR* Dir, bool bRepeat)
{
	const TArray<FItem> All = Current(); if (All.IsEmpty()) return; const FString D(Dir); const int32 Sx = D == TEXT("right") ? 1 : D == TEXT("left") ? -1 : 0, Sy = D == TEXT("down") ? 1 : D == TEXT("up") ? -1 : 0;
	if (Now == EAzrPage::Title) { if (Revealed < 0 || !Sy) return; TitleSel = (TitleSel + Sy + 4) % 4; Host.Click(); return; }
	const FItem* Cur = All.FindByPredicate([this](const FItem& I) { return I.Id == Focus; });
	if (!Cur) { const FItem* Pr = All.FindByPredicate([](const FItem& I) { return I.bPrimary; }); Focus = Pr ? Pr->Id : All[0].Id; Host.Click(); return; }
	if (Sx < 0 && Now == EAzrPage::Settings && Cur->R.Min.X > 284)      // 右邊內容裡，左邊沒有東西了：回到左邊的分類。網頁版在這裡按左沒有反應或跳去別列，手把回不去；分段按鈕、滑桿要先到最左邊，按著不放不會跳走。最上面的「完成」也一樣，不然會斜著跳到滑桿上
	{
		const FVector2f A = Cur->R.GetCenter(); const bool bOut = Cur->Side ? Cur->bLeftEnd : !All.ContainsByPredicate([&](const FItem& I) { const FVector2f B = I.R.GetCenter(); return B.X > 284 && B.X < A.X - 4 && FMath::Abs(B.Y - A.Y) < 20; });
		if (bOut) { if (!bRepeat) { Focus = FString::Printf(TEXT("tab%d"), int32(Tab)); Host.Click(); } return; }
	}
	if (!bRepeat) bLanded = false;
	if (Sx && Cur->Side && bLanded) return;      // 按著左右不放才剛移到這一格：放開再按才會改數值
	if (Sx && Cur->Side) { const bool bSeg = !Cur->bValue; Cur->Side(Sx); if (!bSeg) Host.Click(); return; }      // 分段按鈕：真的換了才有聲音
	const FVector2f C = Cur->R.GetCenter(); const FItem* Best = nullptr; float Score = 1e9f;
	for (const FItem& I : All) { if (&I == Cur) continue; const FVector2f V = I.R.GetCenter() - C; const float Along = V.X * Sx + V.Y * Sy; if (Along <= 4) continue; const float Q = Along + FMath::Abs(V.X * Sy - V.Y * Sx) * 2.2f; if (Q < Score) { Score = Q; Best = &I; } }
	if (Best) { bLanded = Sx != 0; Focus = Best->Id; ToBody(*Best); Host.Click(); }
}
void SAzrMenu::Press(const FItem& I) { if (I.Act) { const TFunction<void()> F = I.Act; F(); } }
void SAzrMenu::Confirm()
{
	const TArray<FItem> All = Current(); const FItem* Cur = Now == EAzrPage::Title ? nullptr : All.FindByPredicate([this](const FItem& I) { return I.Id == Focus; });
	if (Cur && Cur->Id == TEXT("at:hour") && Clock.on) Cur = All.FindByPredicate([](const FItem& I) { return I.Id == TEXT("at:go"); });      // 打完時刻按 Enter：直接套用
	if (Cur) { if (!Cur->bValue) Press(*Cur); return; } if (const FItem* Pr = All.FindByPredicate([](const FItem& I) { return I.bPrimary; })) Press(*Pr);
}
void SAzrMenu::Back()
{
	switch (Now) { case EAzrPage::Pause: Host.Resume(); break; case EAzrPage::Settings: Host.Click(); Show(SettingsBack); break; case EAzrPage::PadTest: Host.Click(); Show(EAzrPage::Settings); break; case EAzrPage::Credits: Host.Click(); Show(CreditsBack); break; default: break; }
}

/** 選單用的方向。每根軸、每個方向鍵都要先看過它回到中間才算數；軸往同一邊超過 12 秒當成卡住（同 Input.ts menuDir） */
const TCHAR* SAzrMenu::PadDir(double Dt)
{
	if (!Info.Sticks) return TEXT(""); const TCHAR* Name[] = {TEXT("up"), TEXT("down"), TEXT("left"), TEXT("right")}, *R = TEXT("");
	for (const azr::StickState& D : *Info.Sticks)
	{
		if (D.kind == azr::StickKind::Other) continue; const FString Id = UTF8_TO_TCHAR(D.id.c_str());
		const auto Read = [&](const FString& Key, bool bOn, bool bMid, bool bAxis) { FArm& A = Arms.FindOrAdd(Id + Key); if (bMid) { A.bOk = true; A.T = 0; return false; } if (!bOn || !A.bOk) return false; if (bAxis && (A.T += Dt) > 12) { A.bOk = false; A.T = 0; return false; } return true; };
		const int32 H = D.pov < 0 ? -1 : ((D.pov + 45) / 90) & 3; const bool Pov[] = {H == 0, H == 2, H == 3, H == 1}; const double V[] = {-D.ax[1], D.ax[1], -D.ax[0], D.ax[0]};
		for (int32 I = 0; I < 4; I++) { const bool b = D.standard ? D.btn[12 + I] : Pov[I]; const bool A = Read(FString::Printf(TEXT("b%d"), I), b, !b, false), B = Read(FString::Printf(TEXT("a%d"), I), V[I] > .6, V[I] < .3, true); if ((A || B) && !*R) R = Name[I]; }
	}
	return R;
}
bool SAzrMenu::PadButton(int32 B) const { if (Info.Sticks) for (const azr::StickState& D : *Info.Sticks) if (D.kind != azr::StickKind::Other && B < D.buttons && D.btn[B]) return true; return false; }
bool SAzrMenu::PadAny() { if (Info.Sticks) for (const azr::StickState& D : *Info.Sticks) for (int32 I = 0; I < D.buttons; I++) if (D.btn[I]) return true; return false; }

void SAzrMenu::CapturePad(double Dt)
{
	CaptureT += Dt; const auto Stop = [this]() { PadCapture = -1; bOkWas = bBackWas = bAnyWas = true; Held = TEXT("x"); };
	const azr::StickState* D = nullptr; if (Info.Sticks) for (const azr::StickState& Q : *Info.Sticks) if (Q.standard) { D = &Q; break; }
	if (CaptureT > 8) { Stop(); Say(TEXT("已取消")); return; } if (!D) return; const auto Val = [](const azr::StickState& Q, int32 I) { return azr::ReadPad(Q, {true, I, 1, false}); };
	if (!bBase) { bool bFree = CaptureT > .25; for (int32 I = 0; I < D->buttons; I++) bFree &= Val(*D, I) < .3; if (bFree) { Base = *D; bBase = true; } return; }      // 先全部放開，免得把剛剛按的 × 綁進去
	azr::PadBind B; bool bGot = false; for (int32 I = 0; I < D->buttons && !bGot; I++) if (Val(*D, I) > .6 && Val(Base, I) < .3) { B.button = true; B.i = I; bGot = true; }
	for (int32 I = 0; I < 8 && !bGot; I++) if (const double V = D->ax[I] - Base.ax[I]; FMath::Abs(V) > .6) { B.button = false; B.i = I; B.s = V < 0 ? -1 : 1; B.full = Base.ax[I] < -.7; bGot = true; }
	if (!bGot) return; const int32 A = PadCapture; Stop(); if (azrui::PadActions[A].bAxis && B.button) { Say(TEXT("這個功能要用類比軸（搖桿或扳機）"), true); return; } Opt->gamepadBindings.Add(azrui::PadActions[A].Id, B); Say(FString()); Host.Changed();
}
void SAzrMenu::KeyCaptured(const FString& Code) { if (KeyCapture < 0 || Code.IsEmpty()) return; Opt->keyBindings.Add(azrui::KeyActions[KeyCapture].Id, Code); KeyCapture = -1; bOkWas = bBackWas = true; Say(FString()); Host.Changed(); }

void SAzrMenu::Input(double Dt, const FAzrMenuKeys& K)
{
	if (Now == EAzrPage::None) return; const double T = FPlatformTime::Seconds(); TrackT = Info.Sticks && !Info.Sticks->empty() && azr::ReadPad(Info.Sticks->front(), Opt->Pad(azr::PA_Target)) > .5 ? TrackT + Dt : 0;
	if (Now == EAzrPage::Title) { const float To[] = {-56.5f, 0, 58, 115}; TitleRow = FMath::Lerp(To[TitleSel], TitleRow, FMath::Exp(float(-Dt / .045))); }      // .16 秒滑過去
	if (Armed > 0 && T - Armed > 4) Armed = -1;
	if (Now == EAzrPage::Pause && bAtmosphere && (K.bErase || !K.Typed.IsEmpty()))      // 這一塊開著時直接打數字就是改時刻，不用先點那一格
	{
		Focus = TEXT("at:hour"); if (K.bErase) Clock.Erase(AtHour);
		for (const TCHAR C : K.Typed) if (C == TEXT(':')) Clock.Colon(); else Clock.Digit(C - TEXT('0'));
		AtHour = Clock.Value(AtHour); Host.Click();
	}
	if (PadCapture >= 0) { CapturePad(Dt); return; } if (KeyCapture >= 0) return;
	const TCHAR* Pd = PadDir(Dt); const FString Dir = *Pd ? Pd : K.bUp ? TEXT("up") : K.bDown ? TEXT("down") : K.bLeft ? TEXT("left") : K.bRight ? TEXT("right") : TEXT("");
	const bool bOk = PadButton(0) || K.bOk, bBack = PadButton(1) || K.bBack, bAny = PadAny() || K.bAny;
	if (Now == EAzrPage::Title && Revealed < 0) { if (bAny && !bAnyWas) Reveal(); bAnyWas = bAny; return; } bAnyWas = bAny;
	if (Dir.IsEmpty()) Held.Reset(); else if (Dir != Held) { if (Held != TEXT("x")) { Held = Dir; Hold = .38; Move(*Dir); } } else if ((Hold -= Dt) <= 0) { Hold = Now == EAzrPage::Title ? .16 : .13; Move(*Dir, true); }
	const EAzrPage Was = Now; if (bOk && !bOkWas && T - LastOk > .3) { LastOk = T; bOkWas = true; Confirm(); } if (Now != Was) return; bOkWas = bOk;      // 換頁後要放開再按才算
	if (bBack && !bBackWas && T - LastBack > .3) { LastBack = T; bBackWas = true; Back(); } if (Now != Was) return; bBackWas = bBack;
}

// ================================================================= 滑鼠
FVector2f SAzrMenu::Local(const FGeometry& G, const FPointerEvent& E) const { return FVector2f(G.AbsoluteToLocal(E.GetScreenSpacePosition())) * (1080 / FMath::Max(1.f, float(G.GetLocalSize().Y))); }
FReply SAzrMenu::OnMouseMove(const FGeometry& G, const FPointerEvent& E)
{
	Mouse = Local(G, E); const TArray<FItem> All = Current();
	if (!Dragging.IsEmpty()) { if (const FItem* I = All.FindByPredicate([this](const FItem& Q) { return Q.Id == Dragging; }); I && I->Drag) I->Drag(Mouse.X); }
	else if (Now == EAzrPage::Title && Revealed >= 0 && !E.GetCursorDelta().IsNearlyZero()) for (int32 I = 0; I < All.Num(); I++) if (All[I].R.IsInside(Mouse) && TitleSel != I) { TitleSel = I; Host.Click(); }
	return FReply::Handled();
}
FReply SAzrMenu::OnMouseButtonDown(const FGeometry& G, const FPointerEvent& E)
{
	Mouse = Local(G, E); if (E.GetEffectingButton() != EKeys::LeftMouseButton || PadCapture >= 0) return FReply::Handled(); Focus.Reset();
	for (const FItem& I : Current()) if (I.R.IsInside(Mouse) && !(I.bBody && (Mouse.Y < 74 || Mouse.Y > 1068))) { if (I.Drag) { Dragging = I.Id; I.Drag(Mouse.X); return FReply::Handled().CaptureMouse(AsShared()); } Press(I); break; }
	return FReply::Handled();
}
FReply SAzrMenu::OnMouseButtonUp(const FGeometry&, const FPointerEvent&) { const bool b = !Dragging.IsEmpty(); Dragging.Reset(); return b ? FReply::Handled().ReleaseMouseCapture() : FReply::Handled(); }
FReply SAzrMenu::OnMouseWheel(const FGeometry&, const FPointerEvent& E) { if (Now == EAzrPage::Settings) Scroll = FMath::Clamp(Scroll - E.GetWheelDelta() * 100, 0.f, FMath::Max(0.f, BodyH - (1068 - 74.7f))); return FReply::Handled(); }
#undef M
