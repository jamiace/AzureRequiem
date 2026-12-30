// 戰果報告左邊的 3D 重播（移植自 src/ui/Debrief.ts 的 tick、updateRibbons、draw）：地形方格線、航跡彩帶、箭頭、高度線、飛彈、擊墜、蕈狀雲、震盪束
//   資料是 Sim/AzrRecorder。只用 Slate 的頂點網格和字，不另外畫一張 3D 圖。座標是網頁像素（高 1080），鏡頭方向固定從西南往東北看
//   遮擋：網頁版靠深度；這裡鏡頭方向固定，地形由遠到近一格一格蓋上去，山後面的格線一樣看不到。彩帶、箭頭一律畫在地形上面（網頁版的彩帶會被山擋住）
#pragma once
#include "CoreMinimal.h"
#include "Fonts/SlateFontInfo.h"
#include "Layout/Geometry.h"
#include "Rendering/DrawElements.h"
#include "Rendering/RenderingCommon.h"
#include "Sim/AzrRecorder.h"

class FAzrReplayView
{
public:
	/** 開始看這一場；地形格線在這裡建一次 */
	void Begin(TSharedPtr<const azr::sim::Recorder> InRec);
	void End() { Rec.Reset(); Cells.Empty(); }
	bool Valid() const { return Rec.IsValid(); }
	void Tick(double Dt, float W, float H);
	/** R：畫在哪（網頁像素），K：網頁像素 → 元件座標 */
	void Paint(const FGeometry& G, FSlateWindowElementList& Out, int32& Layer, const FBox2f& R, float K, const FSlateFontInfo& Mono) const;

	double T = 0, Speed = 6, Age = 0; bool bPlaying = true, bAuto = true, bFull = false, bSliding = false;
	double Length() const { return Rec ? FMath::Max(1.0, Rec->duration) : 1; }
	void Free() { bAuto = bFull = false; }
	void Pan(float Dx, float Dy); void Zoom(float Wheel);
	const azr::sim::Recorder* Data() const { return Rec.Get(); }

private:
	struct FView { double x = 0, y = 0, z = 0, span = 30000; } View; float ViewW = 1200, ViewH = 800;
	struct FCell { FVector3f P[4]; bool bCoast = false; float C[4] = {}; uint8 Land = 0; }; TArray<FCell> Cells;      // 由遠到近；Land：四個角誰在陸地上
	TSharedPtr<const azr::sim::Recorder> Rec;
	double Dist() const; FVector Eye() const; bool Proj(double X, double Y, double Z, FVector2f& Q) const; double Px() const;
	void Aim(double X, double Y, double Z, double Span, double F); void FitAll(bool bSmooth);
};
