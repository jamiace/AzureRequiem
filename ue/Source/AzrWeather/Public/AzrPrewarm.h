// 讀取時把這一關會畫的東西全部真的畫過一次，玩的時候才不會第一次出現就卡（導演 11-28「讀取與預熱」、12-27 04:37）
//
// 順序：引擎自己的預先編譯做完 → 自己寫的運算著色器逐個建好 → 名單上的特效各畫一份看不見的，同時把效能開關兩種都切過一次
//       → 連續一段時間沒有新的著色器，才算好。好了以後還在建新的著色器，就寫進記錄（「玩的時候才建著色器」）。
//
// 新增特效、飛機、飛彈：① 建立素材時 Add(名字) ② Drawing() 是真的時候照平常的材質畫一份看不見的（同一種燈、同一種混合），然後 Mark(名字)
//       沒做的話預熱結尾會寫「名單上沒畫到」。
// 新增會換著色器的開關：在 Switches 加一列（兩種值都寫）。
// 量測工具要等的字樣：「預熱完成」；程式裡用 Done()，主控台變數 azr.PrewarmDone＝1。
#pragma once

#include "CoreMinimal.h"

class AZRWEATHER_API FAzrPrewarm
{
public:
	static FAzrPrewarm& Get();
	/** 讀取畫面每格叫一次；真＝可以開始玩了 */
	bool Tick();
	bool Done() const { return Stage == EStage::Done; }
	/** 登記一種會突然出現的東西 */
	void Add(const TCHAR* Name) { if (Stage != EStage::Done) Want.AddUnique(Name); else UE_LOG(LogTemp, Warning, TEXT("[AzrPrewarm] 預熱完才登記，第一次出現可能會卡：%s"), Name); }
	/** 現在要不要畫看不見的那一份 */
	bool Drawing() const { return Stage == EStage::Draw; }
	/** 這一格真的畫了 */
	void Mark(const TCHAR* Name) { if (Drawing()) Drawn.Add(Name); }
	/** 讀取畫面顯示用：還剩幾項 */
	int32 Left() const;
	/** 開始玩以後每格叫一次：有新的著色器就寫進記錄；傳回這一格建了幾個 */
	int32 Watch(double RealSeconds);

private:
	enum class EStage : uint8 { Engine, Compute, Draw, Done };
	void Next(EStage To);
	void Switch(int32 Index, bool bOn);
	EStage Stage = EStage::Engine;
	int32 Frames = 0, Index = 0, StageCount = 0, Quiet = 0;
	uint64 LastCount = 0, StartCount = 0, PlayCount = 0;
	double Start = 0, StageStart = 0, Spent[4] = {};
	bool bTimeout = false;
	TArray<FString> Want;
	TSet<FString> Drawn;
	TMap<FString, FString> Old;
};
