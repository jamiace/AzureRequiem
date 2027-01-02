// 字的光暈：每個字先算好一張「離筆畫多遠、該多亮」的小圖，全部放在同一張貼圖裡，畫的時候每個字一個方塊、整份清單一次畫完
//   光從筆畫邊緣往外很快變淡；筆畫之間的窄縫（擊、墜、A、8 的洞）壓得很淡，字才讀得出來
//   取代原本用字型外框疊好幾圈的做法：那樣做，窄縫會被外框整個填滿，字也要多畫四到九次
#pragma once

#include "CoreMinimal.h"
#include "Engine/Texture2D.h"
#include "Styling/SlateBrush.h"
#include "UObject/StrongObjectPtr.h"

class FAzrGlyphGlow
{
public:
	struct FCell { FVector2f Uv0 = FVector2f::ZeroVector, Uv1 = FVector2f::ZeroVector; bool bInk = false; FVector2f Wide0 = FVector2f::ZeroVector, Wide1 = FVector2f::ZeroVector; };      // Wide：外面那層寬而淡的柔光
	static constexpr float Pad = .5f, Ascent = .9f, Span = 2;      // 以字級為 1：小圖邊長 2，筆的起點在左邊算起 .5、上面算起 .5 + .9
	static constexpr float WidePad = 1.5f, WideSpan = 4;      // 柔光散得遠，小圖涵蓋四個字寬
	FAzrGlyphGlow(); ~FAzrGlyphGlow();
	/** 照順序加字型檔：前面的沒有這個字才用後面的（和畫字的順序一樣） */
	void AddFont(const FString& File);
	const FCell& Find(TCHAR C);
	/** 之後會用到的字先排隊；Step 每次做到花掉 Ms 毫秒為止（至少一個）。讀取時做完，飛行中字幕第一次出現才不會停一下（01-01 遊戲電腦：一句 58 毫秒） */
	void Later(const FString& Text) { Todo += Text; }
	void Step(double Ms);
	/** 這一格新算的字送上顯示卡 */
	void Flush();
	const FSlateBrush& GetBrush() const { return Brush; }

private:
	void Bake(TCHAR C, FCell& Out);
	struct FFaces; TUniquePtr<FFaces> Faces; TMap<TCHAR, FCell> Cells; TStrongObjectPtr<UTexture2D> Tex; FSlateBrush Brush; FString Todo; int32 Next = 0, Used = 0; double Spent = 0; struct FFresh { int32 At; TUniquePtr<uint8[]> Px; }; TArray<FFresh> Fresh; uint8* Sheet(int32 At); void Uv(int32 At, FVector2f& A, FVector2f& B) const;
};
