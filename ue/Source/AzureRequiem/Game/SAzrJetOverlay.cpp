// SAzrJetOverlay 實作
#include "Game/SAzrJetOverlay.h"
#include "Framework/Application/SlateApplication.h"
#include "Rendering/DrawElements.h"
#include "Styling/CoreStyle.h"

namespace
{
double Damp(double A, double B, double L, double Dt) { return A + (B - A) * (1 - FMath::Exp(-L * Dt)); }
double Hash(double N) { return FMath::Frac(FMath::Sin(N) * 43758.5453); }
constexpr double Density = .1;      // src/data/common.ts 的 speedLines
}  // namespace

void SAzrJetOverlay::Fly(const azr::AircraftState& Air, const azr::AircraftDef& Def, const FVector& Travel, double TanHalf, double Dt)
{
	const double SpK = FMath::Clamp((Air.speed / FMath::Max(1.0, azr::VmaxAt(Def, Air.pos.y)) - .35) / .6, 0.0, 1.0), Want = FMath::Clamp((Air.throttle - .75) / .25, 0.0, 1.0) * (.55 + .45 * Air.abVis) * SpK;
	Strength = Damp(Strength, Want, Want > Strength ? 2.2 : 3, Dt); Time += Dt;
	const double GOver = FMath::Clamp((FMath::Abs(azr::FeelG(Air.g)) - Def.maxG * .9) / (Def.maxG * .75), 0.0, 1.0); Dark += (GOver - Dark) * FMath::Min(1.0, Dt * (GOver > Dark ? 5 : 2.5));
	const FVector D = Travel.GetSafeNormal(); if (D.IsZero()) { Center = FVector2D::ZeroVector; Flow = 1; return; }
	TravelK += (FMath::SmoothStep(.34, .71, FMath::Abs(D.Z)) - TravelK) * FMath::Min(1.0, Dt / .15);      // 看側面時消失點在畫面外很遠，線會忽然一大片：45 度起變淡、70 度以上沒有
	const double Z = FMath::Abs(D.Z) < 1e-4 ? 1e-4 : D.Z; Center = FVector2D(D.X / Z, D.Y / Z) * (.5 / TanHalf); if (Center.Size() > 4) Center *= 4 / Center.Size(); Flow = D.Z >= 0 ? 1 : -1;
}

int32 SAzrJetOverlay::OnPaint(const FPaintArgs&, const FGeometry& G, const FSlateRect&, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle&, bool) const
{
	const FVector2D Size(G.GetLocalSize()); if (Size.Y < 2 || (Strength * TravelK < .02 && Dark < .02)) return Layer;
	TArray<FSlateVertex> V; TArray<SlateIndex> Ix; const FSlateRenderTransform& Tr = G.GetAccumulatedRenderTransform(); const FVector2D Mid = Size / 2;
	const auto Put = [&](const FVector2D& P, const FColor& C) { V.Add(FSlateVertex::Make<ESlateVertexRounding::Disabled>(Tr, FVector2f(P), FVector2f(.5f, .5f), FVector2f(1, 1), C)); };
	const auto Quad = [&](int32 A, int32 B, int32 C, int32 D) { for (int32 I : {A, B, C, A, C, D}) Ix.Add(static_cast<SlateIndex>(I)); };
	// ---- 速度線：從消失點往外的細線，隨時間往外流
	const double S = Strength * TravelK;
	if (S >= .02)
	{
		const double RMin = FMath::Max(0.0, Center.Size() - .6), Fq = 40 * (1 + RMin * 1.6); const int32 N = FMath::CeilToInt(UE_DOUBLE_PI * Fq);
		for (int32 Seg = -N; Seg < N; Seg++)
		{
			const double R1 = Hash(Seg * 12.9898), Run = Time * (1.6 + R1 * 1.4) + R1 * 7; if (Hash(Seg * 3.17 + FMath::FloorToDouble(Run) * 1.31) < 1 - Density) continue;
			const double Ph = Flow > 0 ? FMath::Frac(Run) : 1 - FMath::Frac(Run), Head = .28 + Ph * .75, Tail = Head - .16 - .1 * R1; const int32 V0 = V.Num(); constexpr int32 Steps = 6;
			for (int32 K = 0; K <= Steps; K++)
			{
				const double R = K == Steps ? Head : FMath::Lerp(Tail, Head - .02, K / double(Steps - 1)), Al = K == Steps ? 0 : FMath::SmoothStep(Tail, Head - .02, R) * FMath::SmoothStep(.25, .5, R);
				for (int32 E = 0; E < 4; E++)      // 橫切面：中間滿、兩側淡到 0
				{
					static const double Off[4] = {-.32, -.12, .12, .32}; const double A = (Seg + .5 + Off[E]) / Fq; const FVector2D P = Center + FVector2D(FMath::Cos(A), FMath::Sin(A)) * (FMath::Max(R, 0.0) + RMin);
					Put(Mid + FVector2D(P.X, -P.Y) * Size.Y, FColor(189, 214, 240, uint8(255 * FMath::Min(.5, E == 1 || E == 2 ? Al * .9 * S : 0))));
				}
			}
			for (int32 K = 0; K < Steps; K++) for (int32 E = 0; E < 3; E++) { const int32 A = V0 + K * 4 + E; Quad(A, A + 1, A + 5, A + 4); }
		}
	}
	// ---- 過載超過九成：四周變暗
	if (Dark >= .02)
	{
		const double R = Size.Size() / 2, R0 = R * (.72 - .42 * Dark); const int32 V0 = V.Num(); constexpr int32 N = 64;
		for (int32 I = 0; I < N; I++) { const double A = 2 * UE_DOUBLE_PI * I / N; const FVector2D D(FMath::Cos(A), FMath::Sin(A)); Put(Mid + D * R0, FColor(0, 0, 0, 0)); Put(Mid + D * R * 1.01, FColor(0, 0, 0, uint8(230 * Dark))); }
		for (int32 I = 0; I < N; I++) { const int32 A = V0 + 2 * I, B = V0 + 2 * ((I + 1) % N); Quad(A, A + 1, B + 1, B); }
	}
	if (Ix.Num()) FSlateDrawElement::MakeCustomVerts(Out, Layer, FSlateApplication::Get().GetRenderer()->GetResourceHandle(*FCoreStyle::Get().GetBrush("GenericWhiteBox")), V, Ix, nullptr, 0, 0);
	return Layer + 1;
}
