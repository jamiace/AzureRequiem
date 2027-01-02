// AzrTone.h：把 Unreal 調色曲線的表（AzrToneCore.h）交給材質的 ToneF0、ToneF1、ToneI0、ToneI1（材質由 ue/Scripts/build_f14.py 建，讀法見 AzrAircraft.ush AzrTone_*）
#pragma once
#include "Core/AzrToneCore.h"
#include "Materials/MaterialInstanceDynamic.h"

/** 只在夜裡換算：太陽 −1 度以上是 0（全部照舊，白天的火焰、爆炸、機身一點都不變），−8 度以下全開 */
inline double AzrToneNight(double SunEl) { return 1 - FMath::SmoothStep(-8.0, -1.0, SunEl); }
inline azrw::ToneTable AzrToneAt(double SunEl)
{
	static double Was = 1e9; static azrw::ToneTable T; if (SunEl == Was) return T; Was = SunEl;      // 一張表 320 次 pow，自機、每架敵機、爆炸同一格要的都一樣，算一次就好（只在遊戲主執行緒用）
	T = azrw::MakeToneTable(SunEl); const double W = AzrToneNight(SunEl); for (int32 K = 0; K < 8; K++) { T.f[K] *= W; T.i[K] *= W; } return T;
}
/** 尾焰專用。核爆時（Nuke＞0）調色混到 17:45 那一套（AzrWeatherDirector 的 bMix），表也照同一個比例混；另外把 Nuke（分 63 級）×64 藏在 F0.x 裡，AzrFx_Add 讀它來保住火的顏色。Nuke＝0 時和 AzrToneAt 一模一樣 */
inline azrw::ToneTable AzrFlameToneAt(double SunEl, double Nuke)
{
	if (Nuke <= 0) return AzrToneAt(SunEl); const double Nk = FMath::Min(Nuke, 1.0); azrw::ToneTable T = AzrToneAt(SunEl); static const azrw::ToneTable D = AzrToneAt(3.8); for (int32 K = 0; K < 8; K++) { T.f[K] += (D.f[K] - T.f[K]) * Nk; T.i[K] += (D.i[K] - T.i[K]) * Nk; }
	T.f[0] += 64.0 * FMath::RoundToDouble(63.0 * FMath::Min(Nuke, 1.0)); return T;
}
inline void AzrSetTone(UMaterialInstanceDynamic* M, const azrw::ToneTable& T)
{
	if (!M) return; const auto V = [&](const TCHAR* N, const double* A) { M->SetVectorParameterValue(N, FLinearColor(float(A[0]), float(A[1]), float(A[2]), float(A[3]))); };
	V(TEXT("ToneF0"), T.f); V(TEXT("ToneF1"), T.f + 4); V(TEXT("ToneI0"), T.i); V(TEXT("ToneI1"), T.i + 4);
}
