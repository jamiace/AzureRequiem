// 起飛設定檔放在哪、什麼時候讀。內容怎麼解讀在 Core/AzrTakeoff.h
//   位置：文件\AzureRequiem\起飛設定.json（和截圖同一個資料夾；安裝、更新、移除都不碰這裡）。沒有就做一份預設的
//   玩家沒改過、而新版的預設換了，就跟著換新；改過的一律不動
#pragma once
#include "CoreMinimal.h"
#include "Core/AzrTakeoff.h"

struct AZRWEATHER_API FAzrTakeoffFile
{
	/** 這次開遊戲要不要看這個檔。自動測試、錄影不看，除非寫 -AzrTakeoff=完整路徑 */
	static bool Wanted();
	static FString Path();
	/** 讀檔；Notes＝看不懂的地方，一行一個。命令列指定的起點、時刻、流速優先，由叫的人處理 */
	static azrw::Takeoff Read(TArray<FString>& Notes);
	/** 用記事本打開 */
	static void Open();
};
