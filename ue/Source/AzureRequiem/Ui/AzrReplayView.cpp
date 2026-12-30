#include "Ui/AzrReplayView.h"
#include "Fonts/FontMeasure.h"
#include "Framework/Application/SlateApplication.h"
#include "Sim/AzrNukeShape.h"
#include "Sim/AzrTerrain.h"
#include "Styling/CoreStyle.h"

using namespace azr::sim;
namespace
{
constexpr double Trail = 32, CamEl = 34 * UE_DOUBLE_PI / 180, CamFov = 40 * UE_DOUBLE_PI / 180;      // 航跡 32 秒；俯角 34 度、視角 40 度，照網頁版
const FVector CamDir(UE_HALF_SQRT_2 * FMath::Cos(CamEl), -FMath::Sin(CamEl), -UE_HALF_SQRT_2 * FMath::Cos(CamEl));      // x 東、y 上、z 南
const FVector CamR(UE_HALF_SQRT_2, 0, UE_HALF_SQRT_2), CamU = FVector::CrossProduct(CamR, CamDir);
const FColor Sea(0x5f, 0xbc, 0xff), Coast(0x9f, 0xe0, 0xff), Night(0x07, 0x12, 0x1d), Red(0xff, 0x5a, 0x6e);
FColor SideCol(const std::string& S) { return S == "player" ? FColor(0xf4, 0xff, 0xf8) : S == "ally" ? FColor(0x55, 0xc8, 0xff) : Red; }
FColor UnitCol(const RecUnit& U) { return U.boss ? FColor(0xff, 0xd8, 0x66) : U.ace ? FColor(0xcc, 0x66, 0xff) : SideCol(U.side); }
FColor Al(FColor C, double A) { C.A = uint8(FMath::Clamp(A, 0.0, 1.0) * 255 + .5); return C; }
FColor Shade(const FColor& C, double S) { return FColor(uint8(FMath::Min(255.0, C.R * S)), uint8(FMath::Min(255.0, C.G * S)), uint8(FMath::Min(255.0, C.B * S))); }
FString Clock(double T) { return FString::Printf(TEXT("%02d:%02d"), int32(T) / 60, int32(T) % 60); }
FString Up(const std::string& S) { return FString(UTF8_TO_TCHAR(S.c_str())).ToUpper(); }

struct FMeshOut
{
	TArray<FSlateVertex> V; TArray<SlateIndex> Ix; FSlateRenderTransform Tr; FVector2f Org; float K;
	int32 Pt(const FVector2f& P, const FColor& C) { return V.Add(FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, (P + Org) * K, FVector2f(.5f, .5f), FVector2f(1, 1), C)); }
	void Tri(const FVector2f& A, const FVector2f& B, const FVector2f& C, const FColor& Col) { const int32 N = Pt(A, Col); Pt(B, Col); Pt(C, Col); Ix.Append({SlateIndex(N), SlateIndex(N + 1), SlateIndex(N + 2)}); }
	void Quad(const FVector2f& A, const FVector2f& B, const FVector2f& C, const FVector2f& D, const FColor& C0, const FColor& C1) { const int32 N = Pt(A, C0); Pt(B, C0); Pt(C, C1); Pt(D, C1); Ix.Append({SlateIndex(N), SlateIndex(N + 1), SlateIndex(N + 2), SlateIndex(N), SlateIndex(N + 2), SlateIndex(N + 3)}); }
	/** 一段線：中間實、兩邊各半個像素淡出 */
	void Line(const FVector2f& A, const FVector2f& B, float W, const FColor& C0, const FColor& C1)
	{
		const FVector2f D = (B - A).GetSafeNormal(); if (D.IsZero()) return; const FVector2f N(-D.Y, D.X); const float E = .5f / K, In = FMath::Max(0.f, W / 2 - E), O = W / 2 + E; const FColor Z0 = Al(C0, 0), Z1 = Al(C1, 0); const int32 I = V.Num();
		Pt(A - N * O, Z0); Pt(A - N * In, C0); Pt(A + N * In, C0); Pt(A + N * O, Z0); Pt(B - N * O, Z1); Pt(B - N * In, C1); Pt(B + N * In, C1); Pt(B + N * O, Z1);
		for (int32 J = 0; J < 3; J++) Ix.Append({SlateIndex(I + J), SlateIndex(I + J + 1), SlateIndex(I + J + 5), SlateIndex(I + J), SlateIndex(I + J + 5), SlateIndex(I + J + 4)});
	}
	void Line(const FVector2f& A, const FVector2f& B, float W, const FColor& C) { Line(A, B, W, C, C); }
	void Path(TConstArrayView<FVector2f> P, float W, const FColor& C, bool bClose = false) { for (int32 I = 0; I + 1 < P.Num(); I++) Line(P[I], P[I + 1], W, C); if (bClose && P.Num() > 2) Line(P.Last(), P[0], W, C); }
	void Disc(const FVector2f& P, float R, const FColor& C) { for (int32 I = 0; I < 24; I++) { const float A = I * UE_TWO_PI / 24, B = (I + 1) * UE_TWO_PI / 24; Tri(P, P + FVector2f(FMath::Cos(A), FMath::Sin(A)) * R, P + FVector2f(FMath::Cos(B), FMath::Sin(B)) * R, C); } }
	void Oval(const FVector2f& P, float Rx, float Ry, float W, const FColor& C) { TArray<FVector2f, TInlineAllocator<32>> Q; for (int32 I = 0; I < 28; I++) Q.Add(P + FVector2f(FMath::Cos(I * UE_TWO_PI / 28) * Rx, FMath::Sin(I * UE_TWO_PI / 28) * Ry)); Path(Q, W, C, true); }
	void Flush(FSlateWindowElementList& Out, int32& L) { if (Ix.Num()) FSlateDrawElement::MakeCustomVerts(Out, L, FSlateApplication::Get().GetRenderer()->GetResourceHandle(*FCoreStyle::Get().GetBrush("GenericWhiteBox")), V, Ix, nullptr, 0, 0); L++; V.Reset(); Ix.Reset(); }
};
}

void FAzrReplayView::Begin(TSharedPtr<const Recorder> InRec)
{
	Rec = InRec; T = Age = 0; Speed = 6; bPlaying = bAuto = true; bFull = bSliding = false; Cells.Reset(); if (!Rec) return;
	// 全部島嶼共用一張對齊世界座標的 300 公尺網格，由遠（東北）到近（西南）排好
	double X0 = 1e9, X1 = -1e9, Z0 = 1e9, Z1 = -1e9; for (const Island& I : ISLANDS()) { const double B = I.r * ISLAND_EXTENT; X0 = FMath::Min(X0, I.x - B); X1 = FMath::Max(X1, I.x + B); Z0 = FMath::Min(Z0, I.z - B); Z1 = FMath::Max(Z1, I.z + B); }
	double S = 300;
	if (terrainMap() == "D03")      // 第三關是整片陸地，沒有島的名單：畫這一場飛過的範圍再往外 10 公里；太大就放粗格子，畫得動
	{
		constexpr double Edge = 57600; for (const RecUnit& U : Rec->units) for (size_t I = 0; I < U.x.size() && I < U.z.size(); I++) { X0 = FMath::Min(X0, double(U.x[I])); X1 = FMath::Max(X1, double(U.x[I])); Z0 = FMath::Min(Z0, double(U.z[I])); Z1 = FMath::Max(Z1, double(U.z[I])); }
		X0 = FMath::Max(X0 - 10000, -Edge); X1 = FMath::Min(X1 + 10000, Edge); Z0 = FMath::Max(Z0 - 10000, -Edge); Z1 = FMath::Min(Z1 + 10000, Edge); if (X1 > X0 && Z1 > Z0) while ((X1 - X0) * (Z1 - Z0) / (S * S) > 40000) S *= 1.25;
	}
	const int32 I0 = FMath::FloorToInt32(X0 / S), I1 = FMath::CeilToInt32(X1 / S), J0 = FMath::FloorToInt32(Z0 / S), J1 = FMath::CeilToInt32(Z1 / S), Nx = I1 - I0 + 1;
	if (I1 > I0 && J1 > J0 && double(Nx) * (J1 - J0 + 1) < 4e6)
	{
		TArray<float> Hs; Hs.SetNumUninitialized(Nx * (J1 - J0 + 1)); for (int32 J = J0; J <= J1; J++) for (int32 I = I0; I <= I1; I++) { const double H = terrainHeight(I * S, J * S); Hs[(J - J0) * Nx + I - I0] = H > 0 ? float(H) : -30.f; }      // 和畫面、碰撞同一份山；海算 30 公尺深，海岸線才內插得出來
		for (int32 J = J0; J < J1; J++) for (int32 I = I0; I < I1; I++)
		{
			const int32 Q = (J - J0) * Nx + I - I0; const float H[4] = {Hs[Q], Hs[Q + 1], Hs[Q + Nx + 1], Hs[Q + Nx]}; FCell C; for (int32 N = 0; N < 4; N++) if (H[N] > 0) C.Land |= 1 << N; if (!C.Land) continue;
			for (int32 N = 0; N < 4; N++) C.P[N] = FVector3f(float((I + (N == 1 || N == 2 ? 1 : 0)) * S), FMath::Max(0.f, H[N]), float((J + (N >= 2 ? 1 : 0)) * S));
			if (C.Land != 15)      // 海岸線：高度 0 在哪兩條邊上
			{
				int32 N = 0; for (int32 E = 0; E < 4 && N < 4; E++) { const int32 B = (E + 1) & 3; if ((H[E] > 0) == (H[B] > 0)) continue; const FVector3f W = FMath::Lerp(C.P[E], C.P[B], H[E] / (H[E] - H[B])); C.C[N++] = W.X; C.C[N++] = W.Z; }
				C.bCoast = N == 4;
			}
			Cells.Add(C);
		}
		Cells.Sort([](const FCell& A, const FCell& B) { return A.P[0].X - A.P[0].Z > B.P[0].X - B.P[0].Z; });
	}
	FitAll(false);
}

void FAzrReplayView::Aim(double X, double Y, double Z, double Span, double F) { View.x += (X - View.x) * F; View.y += (Y - View.y) * F; View.z += (Z - View.z) * F; View.span += (Span - View.span) * F; }
void FAzrReplayView::FitAll(bool bSmooth)
{
	double X0 = 1e9, X1 = -1e9, Z0 = 1e9, Z1 = -1e9, Ys = 0; int64 N = 0;
	for (const RecUnit& U : Rec->units) if (U.kind == "air") for (size_t I = 0; I < U.t.size(); I += 4) { X0 = FMath::Min(X0, double(U.x[I])); X1 = FMath::Max(X1, double(U.x[I])); Z0 = FMath::Min(Z0, double(U.z[I])); Z1 = FMath::Max(Z1, double(U.z[I])); Ys += U.y[I]; N++; }
	if (!N) { X0 = Z0 = -ARENA_HALF; X1 = Z1 = ARENA_HALF; } Aim((X0 + X1) / 2, N ? Ys / N * .7 : 0, (Z0 + Z1) / 2, FMath::Max(X1 - X0, Z1 - Z0) * 1.05 + 4000, bSmooth ? .08 : 1);
}
double FAzrReplayView::Dist() const { return View.span * .62 * .65 * .65 * .8 * .75 / FMath::Tan(CamFov / 2); }
FVector FAzrReplayView::Eye() const { return FVector(View.x, View.y, View.z) - CamDir * Dist(); }
double FAzrReplayView::Px() const { return ViewH / 2 / FMath::Tan(CamFov / 2); }
bool FAzrReplayView::Proj(double X, double Y, double Z, FVector2f& Q) const
{
	const FVector D = FVector(X, Y, Z) - Eye(); const double W = D | CamDir; if (W < FMath::Max(30.0, Dist() * .02)) return false; const double F = Px() / W; Q = FVector2f(float(ViewW / 2 + (D | CamR) * F), float(ViewH / 2 - (D | CamU) * F)); return true;
}
void FAzrReplayView::Pan(float Dx, float Dy) { Free(); const double S = View.span / FMath::Max(1.f, ViewW), X = Dx * S, Y = Dy * S * 1.6; View.x -= (X - Y) * UE_HALF_SQRT_2; View.z -= (X + Y) * UE_HALF_SQRT_2; }
void FAzrReplayView::Zoom(float Wheel) { Free(); View.span = FMath::Clamp(View.span * FMath::Exp(-Wheel * .12), 3000.0, ARENA_HALF * 3); }

void FAzrReplayView::Tick(double Dt, float W, float H)
{
	if (!Rec) return; ViewW = W; ViewH = H; Age += Dt; if (bPlaying && !bSliding && Age > 1.2) { T += Dt * Speed; if (T >= Length()) T = 0; }      // 先讓成績跳出來再播；播完從頭再播
	if (!bAuto) { if (bFull) FitAll(true); return; }
	const RecUnit* Me = nullptr; for (const RecUnit& U : Rec->units) if (U.side == "player") { Me = &U; break; }
	Recorder::Sample Pp; const bool bMe = Me && Recorder::sample(*Me, FMath::Min(T, Me->end), Pp); TArray<FVector> Pts; bool bNuke = false;
	for (const RecUnit& U : Rec->units) { Recorder::Sample P; if (U.kind != "air" || !Recorder::sample(U, T, P) || (bMe && FMath::Square(P.x - Pp.x) + FMath::Square(P.z - Pp.z) > 25000.0 * 25000)) continue; Pts.Add(FVector(P.x, P.y, P.z)); }
	for (const RecNuke& N : Rec->nukes)      // 正在長的蕈狀雲：頭 20 秒框進來
	{
		const double E = T - N.t; if (E < 0 || E > 20 || (bMe && FMath::Square(N.x - Pp.x) + FMath::Square(N.z - Pp.z) > 40000.0 * 40000)) continue; const auto O = mushroomOutline(N.y, E); if (!O) continue; bNuke = true; Pts.Add(FVector(N.x, N.y, N.z)); Pts.Add(FVector(N.x, O->capTop, N.z));
		if (N.waveR > 0 && E < FMath::Pow(N.waveR / 2400, 1 / .72) + 12) { const double R = FMath::Min(N.waveR, nukeShockR(E)); for (int32 I = -1; I <= 1; I += 2) { Pts.Add(FVector(N.x + I * R, N.y, N.z)); Pts.Add(FVector(N.x, N.y, N.z + I * R)); } }
	}
	if (bMe) Pts.Add(FVector(Pp.x, Pp.y, Pp.z)); if (Pts.IsEmpty()) { FitAll(true); return; }
	const FBox B(Pts); FVector C = B.GetCenter(); if (bMe) C = FVector(Pp.x + (C.X - Pp.x) * .25, C.Y * .3 + Pp.y * .7, Pp.z + (C.Z - Pp.z) * .25);      // 以主角為中心，別的飛機最多拉過去四分之一
	double Rr = 0; for (const FVector& P : Pts) Rr = FMath::Max3(Rr, FMath::Sqrt(FMath::Square(P.X - C.X) + FMath::Square(P.Z - C.Z)), FMath::Abs(P.Y - C.Y) * 1.1);
	Aim(C.X, C.Y, C.Z, FMath::Min(bNuke ? 90000.0 : 40000.0, FMath::Max(9000.0, Rr * 2.2 + 4000)), FMath::Min(1.0, Dt * 1.6));
	FVector2f Q; if (bMe && Proj(Pp.x, Pp.y, Pp.z, Q)) { const float M = FMath::Max(FMath::Abs(Q.X / ViewW * 2 - 1), FMath::Abs(Q.Y / ViewH * 2 - 1)); if (M > .55f) { const double K = 1 - .55 / M; View.x += (Pp.x - View.x) * K; View.y += (Pp.y - View.y) * K; View.z += (Pp.z - View.z) * K; } }
}

void FAzrReplayView::Paint(const FGeometry& Geo, FSlateWindowElementList& Out, int32& L, const FBox2f& Area, float K, const FSlateFontInfo& Mono) const
{
	if (!Rec) return; const FVector2f Z = Area.GetSize(); FMeshOut M; M.Tr = Geo.GetAccumulatedRenderTransform(); M.Org = Area.Min; M.K = K; M.V.Reserve(60000); M.Ix.Reserve(200000);
	Out.PushClip(FSlateClippingZone(Geo.ToPaintGeometry(FVector2f(Z * K), FSlateLayoutTransform(Area.Min * K)))); const FVector Cam = Eye(); const double Far = Dist(), Fpx = Px(); TArray<TFunction<void()>> Texts;
	const auto Fog = [&](const FVector& P) { return 1 - FMath::Clamp((((P - Cam) | CamDir) - Far * .9) / (Far * 2.3), 0.0, 1.0); };
	const auto See = [&](const FVector2f& A, const FVector2f& B) { return FMath::Max(A.X, B.X) > 0 && FMath::Min(A.X, B.X) < Z.X && FMath::Max(A.Y, B.Y) > 0 && FMath::Min(A.Y, B.Y) < Z.Y; };
	const auto Seg = [&](const FVector& A, const FVector& B, float W, const FColor& C, double Alpha) { FVector2f P, Q; if (Proj(A.X, A.Y, A.Z, P) && Proj(B.X, B.Y, B.Z, Q) && See(P, Q)) M.Line(P, Q, W, Al(C, Alpha * Fog(A)), Al(C, Alpha * Fog(B))); };
	const auto Text = [&](const FString& S, FVector2f At, float Px1, const FColor& C, double Alpha, int32 Align = -1, bool bHalo = false) { Texts.Add([=, &Geo, &Out, &L, &Area]() {
		FSlateFontInfo F = Mono; F.Size = Px1 * K * .75f; const FVector2f Sz(FSlateApplication::Get().GetRenderer()->GetFontMeasureService()->Measure(S, F)); const FVector2f P((At.X + Area.Min.X) * K - Sz.X * (Align + 1) / 2, (At.Y + Area.Min.Y) * K - Sz.Y / 2); const auto Tint = [](FColor Q, double A) { FLinearColor N = FLinearColor::FromSRGBColor(Q); N.A = float(A); return N; };
		if (bHalo) { F.OutlineSettings = FFontOutlineSettings(FMath::Max(1, FMath::RoundToInt32(2.4f * K)), Tint(C, .28)); FSlateDrawElement::MakeText(Out, L, Geo.ToPaintGeometry(Sz, FSlateLayoutTransform(P)), S, F, ESlateDrawEffect::None, FLinearColor(0, 0, 0, .0005f)); F.OutlineSettings = FFontOutlineSettings::NoOutline; }
		FSlateDrawElement::MakeText(Out, L + 1, Geo.ToPaintGeometry(Sz, FSlateLayoutTransform(P)), S, F, ESlateDrawEffect::None, Tint(C, Alpha)); }); };

	// ---- 海面 2 公里大方格、作戰區邊界、島（每格先蓋底色再畫線，後面的就看不到）
	const double E = ARENA_HALF + 10000; for (double A = -E; A <= E + 1; A += 2000) for (double B = -E; B < E; B += 10000) { Seg(FVector(B, 0, A), FVector(B + 10000, 0, A), 1, Sea, .09); Seg(FVector(A, 0, B), FVector(A, 0, B + 10000), 1, Sea, .09); }
	for (double B = -ARENA_HALF; B < ARENA_HALF; B += 1500) { const double C = FMath::Min(B + 900, ARENA_HALF); for (const double A : {-ARENA_HALF, ARENA_HALF}) { Seg(FVector(B, 0, A), FVector(C, 0, A), 1, Red, .45); Seg(FVector(A, 0, B), FVector(A, 0, C), 1, Red, .45); } }
	for (const FCell& C : Cells)
	{
		FVector2f Q[4]; bool b = true; for (int32 I = 0; I < 4 && b; I++) b = Proj(C.P[I].X, C.P[I].Y, C.P[I].Z, Q[I]); if (!b) continue; const FBox2f Bx(Q, 4); if (Bx.Max.X < 0 || Bx.Min.X > Z.X || Bx.Max.Y < 0 || Bx.Min.Y > Z.Y) continue; const double Fg = Fog(FVector(C.P[0])); if (Fg <= .01) continue;
		M.Quad(Q[0], Q[1], Q[2], Q[3], Al(Night, .96), Al(Night, .96)); const FColor Ln = Al(Sea, .4 * Fg);
		if ((C.Land & 3) != 0) M.Line(Q[0], Q[1], 1, Ln); if ((C.Land & 9) != 0) M.Line(Q[0], Q[3], 1, Ln);
		if (C.bCoast) Seg(FVector(C.C[0], 3, C.C[1]), FVector(C.C[2], 3, C.C[3]), 1.2f, Coast, .85);
	}
	M.Flush(Out, L);

	// ---- 地面單位與艦艇
	const auto Cross = [&](const FVector2f& P, float S, float W, const FColor& C) { M.Line(P - FVector2f(S, S), P + FVector2f(S, S), W, C); M.Line(P + FVector2f(S, -S), P + FVector2f(-S, S), W, C); };
	for (const RecUnit& U : Rec->units)
	{
		Recorder::Sample P; if (U.kind == "air" || !Recorder::sample(U, FMath::Min(T, U.end), P)) continue; const bool bDead = U.killed && T >= U.end, bShip = U.kind == "ship"; const FColor C = Al(SideCol(U.side), bDead ? .35 : .85); const double Gy = bShip ? 8 : terrainHeight(P.x, P.z); FVector2f Q; if (!Proj(P.x, Gy, P.z, Q)) continue;
		if (bShip)      // 船舷兩條平行線、尖船首、船尾開口，平放在海面上
		{
			const double Lm = FMath::Max(260.0, View.span * .03), Wm = Lm * .57, Fx = FMath::Sin(P.h), Fz = -FMath::Cos(P.h); TArray<FVector2f, TInlineAllocator<8>> S; for (const FVector2D& A : {FVector2D(-.5, .5), FVector2D(.2, .5), FVector2D(.5, 0), FVector2D(.2, -.5), FVector2D(-.5, -.5)}) { FVector2f O; if (Proj(P.x + Fx * A.X * Lm - Fz * A.Y * Wm, Gy, P.z + Fz * A.X * Lm + Fx * A.Y * Wm, O)) S.Add(O); }
			M.Path(S, 6, Al(C, .3 * C.A / 255.)); M.Path(S, 2.2f, C); FVector2f Top; if (Proj(P.x, Gy + FMath::Max(500.0, View.span * .045), P.z, Top)) { M.Line(Q, Top, 1, C); Text(Up(U.label), Top + FVector2f(3, -4), 12, SideCol(U.side), C.A / 255., -1, true); }
		}
		else if (bDead) Cross(Q, 3, 1.4f, C); else if (U.kind == "sam") M.Path({Q + FVector2f(0, -3.9f), Q + FVector2f(3, 2.4f), Q + FVector2f(-3, 2.4f)}, 1.4f, C, true); else M.Path({Q + FVector2f(-3, -3), Q + FVector2f(3, -3), Q + FVector2f(3, 3), Q + FVector2f(-3, 3)}, 1.4f, C, true);
	}

	// ---- 航跡彩帶：寬度方向是機翼，翻滾時跟著扭；越舊越透明，面對鏡頭的那一面較亮
	const double Step = View.span > 60000 ? .5 : .125;
	for (const RecUnit& U : Rec->units)
	{
		if (U.kind != "air" || U.t.empty() || T < U.t[0]) continue; const double Dead = U.killed && T > U.end ? FMath::Max(0.0, 1 - (T - U.end) / 6) : 1; if (Dead <= 0) continue; const double T1 = FMath::Min(T, U.end), T0 = FMath::Max(Recorder::segStart(U, T1), T1 - Trail);
		Recorder::Sample Cur; if (!Recorder::sample(U, T1, Cur)) continue; const double D = FMath::Max(1.0, FVector::Dist(Cam, FVector(Cur.x, Cur.y, Cur.z))), Sz = U.ace ? 9.5 : 7.5, Half = U.span > 0 ? U.span / 2 : .8 * Sz * D / Fpx, SzPx = U.span > 0 ? U.len / 2.1 * Fpx / D : Sz, Need = (.85 - .25 * 2.1 + (U.span > 0 ? .3 * 2.1 : 0)) * SzPx;
		double Cut = T1; FVector2f Q0; if (Proj(Cur.x, Cur.y, Cur.z, Q0)) for (double Dt = .02; Dt <= 4 && T1 - Dt > T0; Dt += .04) { Recorder::Sample S; FVector2f Q; if (!Recorder::sample(U, T1 - Dt, S) || !Proj(S.x, S.y, S.z, Q)) break; Cut = T1 - Dt; if (FVector2f::Distance(Q, Q0) >= Need) break; }      // 從機尾才開始
		const FColor C = UnitCol(U); int32 Was = -1; const auto Row = [&](double Tm) {
			Recorder::Sample S; Recorder::Frame F; FVector2f A, B; if (!Recorder::sample(U, Tm, S) || !Recorder::frame(U, Tm, F) || !Proj(S.x - F.w[0] * Half, S.y - F.w[1] * Half, S.z - F.w[2] * Half, A) || !Proj(S.x + F.w[0] * Half, S.y + F.w[1] * Half, S.z + F.w[2] * Half, B)) { Was = -1; return; }
			const double Face = FMath::Abs(FVector(F.n[0], F.n[1], F.n[2]) | (Cam - FVector(S.x, S.y, S.z)).GetSafeNormal()), Ap = Dead * FMath::Pow(FMath::Max(0.0, 1 - (Cut - Tm) / Trail), .8) * .8; const FColor In = Al(Shade(C, .42 + .5 * Face), Ap * .9), Ed = Al(Shade(C, .6 + .5 * Face), Ap); const int32 N = M.V.Num();
			M.Pt(A, Ed); M.Pt(FMath::Lerp(A, B, .19f), In); M.Pt(FMath::Lerp(A, B, .81f), In); M.Pt(B, Ed); if (Was >= 0) for (int32 J = 0; J < 3; J++) M.Ix.Append({SlateIndex(Was + J), SlateIndex(Was + J + 1), SlateIndex(N + J + 1), SlateIndex(Was + J), SlateIndex(N + J + 1), SlateIndex(N + J)}); Was = N; };
		Row(T0); for (double Tm = (FMath::FloorToDouble(T0 / Step) + 1) * Step; Tm < Cut; Tm += Step) Row(Tm); Row(Cut);
	}

	// ---- 震盪束、飛彈
	for (const RecBeam& B : Rec->beams)
	{
		if (B.t.empty() || T < B.t[0]) continue; const double Fin = FMath::Min(B.end, double(B.t.back())), Fd = B.fade; if (T > Fin + Fd) continue; size_t I = 0; while (I + 1 < B.t.size() && B.t[I + 1] <= T) I++; const double A = T <= Fin ? 1 : FMath::Max(0.0, 1 - (T - Fin) / Fd);
		const FVector O(B.o[I * 3], B.o[I * 3 + 1], B.o[I * 3 + 2]), N(B.e[I * 3], B.e[I * 3 + 1], B.e[I * 3 + 2]); FVector2f P, Q; if (!Proj(O.X, O.Y, O.Z, P)) continue; bool b = false; for (int32 S = 60; S > 0 && !b; S--) { const FVector W = FMath::Lerp(O, N, S / 60.); b = Proj(W.X, W.Y, W.Z, Q); } if (!b) continue;
		M.Line(P, Q, float(14 * A), Al(FColor(0x5c, 0x9c, 0xff), .25 * A)); M.Line(P, Q, float(6 * A), Al(FColor(0x9f, 0xd0, 0xff), .6 * A)); M.Line(P, Q, FMath::Max(.5f, float(2 * A)), Al(FColor::White, .95 * A));
	}
	for (const auto& It : Rec->missiles)
	{
		const RecMissile& S = It.second; if (S.t.empty() || T < S.t[0] || T > S.end + .3) continue; const FColor C = SideCol(S.side); FVector2f Was, Q; bool b = false;
		for (size_t I = size_t(std::lower_bound(S.t.begin(), S.t.end(), float(T - 2.2)) - S.t.begin()); I < S.t.size() && S.t[I] <= T; I++) { if (!Proj(S.x[I], S.y[I], S.z[I], Q)) continue; if (b) M.Line(Was, Q, 1, Al(C, .75)); Was = Q; b = true; } if (b) M.Line(Was - FVector2f(1.3f, 0), Was + FVector2f(1.3f, 0), 2.6f, C);
	}

	// ---- 核爆：閃光、衝擊波的圈、蕈狀雲線框
	for (const RecNuke& N : Rec->nukes)
	{
		const double E1 = T - N.t; if (E1 < 0) continue; FVector2f Q; if (E1 < 1.5 && Proj(N.x, N.y, N.z, Q)) M.Disc(Q, float(6 + 40 * E1), Al(FColor(0xff, 0xf4, 0xd0), 1 - E1 / 1.5));
		const auto Loop = [&](int32 Cnt, float W, const FColor& C, TFunctionRef<FVector(double)> F, bool bDash = false) { FVector2f P0; bool b = false; for (int32 I = 0; I <= Cnt; I++) { const FVector P = F(I * UE_DOUBLE_TWO_PI / Cnt); FVector2f P1; if (N.y + P.Y < 0 || !Proj(N.x + P.X, N.y + P.Y, N.z + P.Z, P1)) { b = false; continue; } if (b && !(bDash && (I & 1))) M.Line(P0, P1, W, C); P0 = P1; b = true; } };
		const double Te = N.waveR > 0 ? FMath::Pow(N.waveR / 2400, 1 / .72) : 0;
		if (N.waveR > 0 && E1 < Te + 12)
		{
			const double Rn = FMath::Min(N.waveR, nukeShockR(E1)); const bool bGrow = Rn < N.waveR - 1; const double A = bGrow ? 1 : FMath::Clamp((Te + 12 - E1) / 4, 0.0, 1.0) * .8; const FColor C = bGrow ? FColor::White : FColor(0xff, 0xd9, 0xa0); const int32 Cnt = bGrow ? 48 : 96;
			Loop(Cnt, bGrow ? 2.4f : 1.4f, Al(C, A), [&](double S) { return FVector(FMath::Cos(S) * Rn, 0, FMath::Sin(S) * Rn); }, !bGrow); Loop(Cnt, 1.2f, Al(C, A * .55), [&](double S) { return FVector(FMath::Cos(S) * Rn, FMath::Sin(S) * Rn, 0); }, !bGrow); Loop(Cnt, 1.2f, Al(C, A * .55), [&](double S) { return FVector(0, FMath::Sin(S) * Rn, FMath::Cos(S) * Rn); }, !bGrow);
			if (N.y < Rn) { const double Rg = FMath::Sqrt(Rn * Rn - N.y * N.y); Loop(Cnt, 1.2f, Al(C, A * .8), [&](double S) { return FVector(FMath::Cos(S) * Rg, -N.y, FMath::Sin(S) * Rg); }, !bGrow); }
			if (!bGrow && Proj(N.x + Rn, N.y, N.z, Q)) Text(FString::Printf(TEXT("BLAST %.1f km"), Rn / 1000), Q + FVector2f(5, -4), 10, C, A);
		}
		const auto O = mushroomOutline(N.y, E1); if (!O) continue; const FColor C(0xff, 0xb0, 0x56); const double Fd = E1 > 40 ? FMath::Max(0.0, (45 - E1) / 5) : 1; struct FRing { double Y, R; }; const auto Ring = [&](const FRing& Rg, double A) { if (Rg.Y >= O->fadeY) Loop(20, 1.2f, Al(C, A * Fd), [&](double S) { return FVector(FMath::Cos(S) * Rg.R, Rg.Y - N.y, FMath::Sin(S) * Rg.R); }); };
		const auto Join = [&](const FRing& A, const FRing& B, int32 St, double Ap) { if (A.Y < O->fadeY || B.Y < O->fadeY) return; for (int32 I = 0; I < 20; I += St) { const double S = I * UE_DOUBLE_TWO_PI / 20; FVector2f P, W; if (Proj(N.x + FMath::Cos(S) * A.R, A.Y, N.z + FMath::Sin(S) * A.R, P) && Proj(N.x + FMath::Cos(S) * B.R, B.Y, N.z + FMath::Sin(S) * B.R, W)) M.Line(P, W, 1.2f, Al(C, Ap * Fd)); } };
		const double Mid = (O->capTop + O->capBot) / 2, Ry = (O->capTop - O->capBot) / 2; const FRing Cap[] = {{Mid - .95 * Ry, .31 * O->capR}, {Mid - .5 * Ry, .87 * O->capR}, {Mid, O->capR}, {Mid + .5 * Ry, .87 * O->capR}, {Mid + .85 * Ry, .53 * O->capR}, {Mid + Ry, 0}}; for (int32 I = 0; I < 5; I++) { Ring(Cap[I], I == 2 ? .95 : .6); Join(Cap[I], Cap[I + 1], 2, .5); }
		for (size_t I = 0; I < O->stem.size(); I++) { const FRing S{O->stem[I].y, O->stem[I].r}; Ring(S, .6); if (I) Join({O->stem[I - 1].y, O->stem[I - 1].r}, S, 4, .45); } if (O->capTop >= O->fadeY && Proj(N.x, O->capTop, N.z, Q)) Text(TEXT("NUKE"), Q - FVector2f(0, 12), 11, C, .9 * Fd, 0);
	}

	// ---- 擊墜：閃一圈，留一個小叉
	for (const RecKill& Kl : Rec->kills)
	{
		FVector2f Q; if (T < Kl.t || !Proj(Kl.x, Kl.y, Kl.z, Q)) continue; const double E1 = T - Kl.t; const FColor C = Kl.victimSide == "enemy" ? FColor(0xff, 0x6a, 0x7a) : FColor(0x55, 0xc8, 0xff);
		if (E1 < 2.5) { const double P = E1 / 2.5; const float Rr = float(6 + 26 * FMath::Sqrt(P)); M.Oval(Q, Rr, Rr, 2, Al(Kl.byPlayer ? FColor::White : C, (1 - P) * .9)); if (E1 < .25) M.Disc(Q, 7, Al(FColor::White, 1 - E1 / .25)); }
		if ((!Kl.ground || Kl.part) && E1 < Kl.hold) { float S = 4, W = 1.4f; if (Kl.anzu) { S = FMath::Max(S, float(4 / 7.5 / .8 * Kl.size * Fpx / FMath::Max(1.0, FVector::Dist(Cam, FVector(Kl.x, Kl.y, Kl.z))))); W = FMath::Max(W, FMath::Min(S * .12f, 6.f)); } Cross(Q, S, W, Al(C, .55 * FMath::Min(1.0, (Kl.hold - E1) / 5))); }
	}

	// ---- 飛機：離地高度線、落點小圓、立體箭頭、名牌
	struct FTag { FVector2f P; float Sz; FColor C; int32 Pri; FString S; }; TArray<FTag> Tags;
	for (const RecUnit& U : Rec->units)
	{
		Recorder::Sample P; Recorder::Frame F; FVector2f Q, Gq; if (U.kind != "air" || !Recorder::sample(U, T, P) || !Recorder::frame(U, T, F) || !Proj(P.x, P.y, P.z, Q)) continue; const bool bMe = U.side == "player"; const FColor C = UnitCol(U); const float Sz = U.ace ? 9.5f : 7.5f;
		if (Proj(P.x, terrainHeight(P.x, P.z), P.z, Gq)) { const FColor Lc = Al(C, bMe ? .75 : .5); M.Line(Q, Gq, 1, Lc); M.Oval(Gq, 4.5f, 2.2f, 1, Lc); }
		const FVector O(P.x, P.y, P.z), Fw(F.f[0], F.f[1], F.f[2]), Wg(F.w[0], F.w[1], F.w[2]), Nm(F.n[0], F.n[1], F.n[2]); const double Mw = U.span > 0 ? U.span / 1.6 : Sz * FVector::Dist(Cam, O) / Fpx, Ml = U.span > 0 ? U.len / 2.1 : Mw;
		const FVector V[4] = {O + Fw * 1.25 * Ml, O - Fw * .85 * Ml - Wg * .8 * Mw, O - Fw * .85 * Ml + Wg * .8 * Mw, O - Fw * .35 * Ml + Nm * .3 * Ml}; FVector2f S[4]; bool b = true; for (int32 I = 0; I < 4; I++) b &= Proj(V[I].X, V[I].Y, V[I].Z, S[I]);
		if (b)
		{
			M.Path({S[0], S[1], S[3], S[2]}, bMe ? 6 : 4, Al(C, bMe ? .36 : .26), true); const FVector Sun = FVector(-.35, .85, .4).GetSafeNormal(); struct FFace { int32 A, B, C; double Lit, D; FColor Col; }; FFace Fc[2] = {{0, 1, 3}, {0, 3, 2}};
			for (FFace& X : Fc) { X.Lit = FMath::Abs(FVector::CrossProduct(V[X.B] - V[X.A], V[X.C] - V[X.A]).GetSafeNormal() | Sun); X.D = FVector::DistSquared((V[X.A] + V[X.B] + V[X.C]) / 3, Cam); X.Col = Shade(C, FMath::Clamp(1 - 1.05 * (1 - X.Lit), 0.0, 1.0)); }
			const bool bSwap = Fc[0].D < Fc[1].D; for (int32 I = 0; I < 2; I++) { const FFace& X = Fc[I ^ int32(bSwap)]; M.Tri(S[X.A], S[X.B], S[X.C], X.Col); } M.Path({S[0], S[1], S[3]}, .9f, Fc[0].Col); M.Path({S[0], S[2], S[3]}, .9f, Fc[1].Col); M.Line(S[0], S[3], .9f, Fc[bSwap ? 0 : 1].Col);
		}
		if (bMe || U.ace || U.side == "ally") { FString Nn = Up(U.label), A, B2; if (U.ace && Nn.Split(TEXT("\""), &A, &B2)) { B2.Split(TEXT("\""), &A, nullptr); Nn = A.IsEmpty() ? B2 : A; } Tags.Add({Q, Sz, C, bMe ? 0 : U.ace ? 1 : 2, Nn}); }
	}
	// 名牌避讓：自己、王牌、僚機照順序放，撞到就換位置，再不行往下找空位並拉一條細線
	Tags.StableSort([](const FTag& A, const FTag& B) { return A.Pri < B.Pri; }); TArray<FBox2f> Used; const float Lh = 14; FSlateFontInfo Fm = Mono; Fm.Size = 11 * K * .75f;
	for (const FTag& A : Tags)
	{
		const float W = float(FSlateApplication::Get().GetRenderer()->GetFontMeasureService()->Measure(A.S, Fm).X) / K + 4, Gp = A.Sz + 4; const auto Fit = [&](float X, float Y) { const FBox2f B(FVector2f(X, Y - Lh / 2), FVector2f(X + W, Y + Lh / 2)); for (const FBox2f& Q : Used) if (Q.Intersect(B)) return false; return true; };
		FVector2f At; bool b = false, bLead = false; for (const FVector2f& C : {FVector2f(A.P.X + Gp, A.P.Y - A.Sz), FVector2f(A.P.X + Gp, A.P.Y + A.Sz), FVector2f(A.P.X - Gp - W, A.P.Y - A.Sz), FVector2f(A.P.X - Gp - W, A.P.Y + A.Sz), FVector2f(A.P.X - W / 2, A.P.Y - A.Sz - Lh), FVector2f(A.P.X - W / 2, A.P.Y + A.Sz + Lh)}) if (!b && Fit(C.X, C.Y)) { At = C; b = true; }
		for (int32 I = 2; I < 12 && !b; I++) if (Fit(A.P.X + Gp, A.P.Y + A.Sz + I * Lh)) { At = FVector2f(A.P.X + Gp, A.P.Y + A.Sz + I * Lh); b = bLead = true; } if (!b) continue; Used.Add(FBox2f(FVector2f(At.X, At.Y - Lh / 2), FVector2f(At.X + W, At.Y + Lh / 2)));
		if (bLead) M.Line(A.P + FVector2f(A.Sz * .6f), At, .8f, Al(A.C, .5)); M.Quad(At + FVector2f(-2, 1 - Lh / 2), At + FVector2f(W - 2, 1 - Lh / 2), At + FVector2f(W - 2, Lh / 2 - 1), At + FVector2f(-2, Lh / 2 - 1), Al(FColor(6, 16, 26), .72), Al(FColor(6, 16, 26), .72)); Text(A.S, At, 11, A.C, A.Pri ? .85 : 1, -1, true);
	}
	M.Flush(Out, L);

	// ---- 時間、最近的擊墜、圖例
	Text(TEXT("T+") + Clock(T), FVector2f(30, 34), 22, FColor(0xdf, 0xf2, 0xff), 1); Text(FString::Printf(TEXT("×%d   %s   %d km"), int32(Speed), bAuto ? TEXT("AUTO VIEW") : bFull ? TEXT("FULL VIEW") : TEXT("FREE VIEW"), FMath::RoundToInt32(View.span / 1000)), FVector2f(30, 56), 12, FColor(0x6f, 0x8e, 0xa8), 1);
	int32 N = 0; for (size_t I = Rec->kills.size(); I-- > 0 && N < 5;)
	{
		const RecKill& Kl = Rec->kills[I]; if (Kl.t > T) continue; const FColor C = Kl.byPlayer ? FColor(0xf4, 0xff, 0xf8) : Kl.victimSide == "enemy" ? FColor(0xff, 0x8a, 0x96) : FColor(0x7f, 0xd2, 0xff);
		Text(Clock(Kl.t) + TEXT("  ") + (Kl.killerLabel.empty() ? FString() : Up(Kl.killerLabel) + TEXT(" ▶ ")) + Up(Kl.victimLabel) + TEXT("  DESTROYED"), FVector2f(30, Z.Y - (30 + N * 19)), 13, C, .45 + .55 * FMath::Max(0.0, 1 - (T - Kl.t) / 20)); N++;
	}
	for (const TFunction<void()>& F : Texts) F(); L += 2; Out.PopClip();
}
