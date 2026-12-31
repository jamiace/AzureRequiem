// 這一趟飛什麼：出擊準備頁選好交給 AAzrJetPawn::StartSortie，FAzrCombat::Reset 照它建那一場
//   兵裝不在這裡：走 Settings.arms → FAzrCombat::Carry
#pragma once
#include "CoreMinimal.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "Sim/AzrSimData.h"

struct FAzrSortie
{
	FString Mission = TEXT("D01");      // D01、D02、D02S（第二關從搜索階段開始，測試用）、D03M（第三關任務）、D03（第三關地圖預覽）、FREE（自由飛行）
	FString Difficulty = TEXT("normal");      // easy、normal、hard、ace
	bool bStory = true;
	bool Free() const { return Mission == TEXT("FREE"); }
	/** 寫進編成（網頁版 Screens.ts change()：D02S、D03M 是同一關加一個開關） */
	void Into(azr::sim::MissionSettings& S) const
	{
		S.d02Search = Mission == TEXT("D02S"); S.d03Mission = Mission == TEXT("D03M"); S.mission = Mission.StartsWith(TEXT("D02")) ? "D02" : Mission.StartsWith(TEXT("D03")) ? "D03" : "D01"; S.difficulty = TCHAR_TO_UTF8(*Difficulty); S.freeFlight = Free();
	}
	/** 這一關的名稱、天氣時刻查 MISSIONS()、MISSION_ENV() 用的代號 */
	static std::string Key(const FString& M) { return M == TEXT("D02S") ? "D02" : M == TEXT("FREE") ? "D01" : std::string(TCHAR_TO_UTF8(*M)); }
	/** Unreal 版做好、可以出擊的關卡。做好一關就加進來，出擊準備頁會自己亮 */
	static bool Ready(const FString& M) { static const bool bAll = FParse::Param(FCommandLine::Get(), TEXT("AzrAllMissions")); return bAll || M == TEXT("D01") || M == TEXT("D02") || M == TEXT("D03M"); }      // -AzrAllMissions：測試用，還沒做好的也放行
	/** 玩家能開的飛機：可動模型和飛行手感目前只有 F-14 */
	static bool CanFly(const FString& Aircraft) { return Aircraft == TEXT("F-14"); }
};
