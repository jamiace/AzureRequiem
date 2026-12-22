// 介面上會出現的全部文字（給「讀取時先把中日韓字形建好」用）：參數總表的標籤、單位、網頁對應（滑鼠提示）、分類、選項、內建預設，
//   加上面板（SAzrWeatherPanel.cpp）與左上資訊（AzrWeatherHUD.cpp）寫死的字。改了那兩個檔的字，把新字也加進 kFixedUiText。
#pragma once

#include "CoreMinimal.h"
#include "Core/AzrWeatherParams.h"

namespace AzrUiText
{
/** 面板與左上資訊寫死的字（不用完全一樣，只要每個字都出現過） */
static const TCHAR* const kFixedUiText =
	TEXT("雲與天氣參數（F1 關閉；拖滑桿即時生效）存檔讀檔 A/B 切換（目前 A）（目前 B）複製到另一組重設為預設截圖 F9 關閉 F1 內建預設套用（平滑轉換）")
	TEXT("目前：A 組 B 組已複製到另一組已重設為預設值已存：已讀：讀檔失敗找不到預設：個參數，有警告見記錄檔開關＊網頁版：預設值是【提案】")
	TEXT("高度　ft（m）速度 km/h（kt）速度段 ×（最高 km/h，Shift ×4）方位°　仰俯°時刻　（UTC+）時間流速天氣（轉換中%）參數組")
	TEXT("太陽　方位仰角（手動）月亮受光漸盈漸虧 W/S 前後 A/D 平移 E/Q 升降滑鼠或方向鍵轉視角 V 速度段 1～6 固定機位（低／中／高空 × 近景／遠景）")
	TEXT("F1 參數面板 F9 截圖 H 隱藏說明截圖：GPU 一格 ms 畫面一格 ms 雲的成本估計為預設的倍，警告：可能讓顯示卡逾時（不會自動降低設定，請自行調低取樣倍率或追蹤距離）")
	TEXT("0123456789.,-+:%()/×＝ ");

/** 全部文字接成一串（重複的字沒關係） */
inline FString All()
{
	FString S(kFixedUiText);
	for (int32 I = 0; I < azrw::kParamCount; I++)
	{
		const azrw::ParamDesc& D = azrw::DescAt(I);
		S += UTF8_TO_TCHAR(D.label);
		S += UTF8_TO_TCHAR(D.unit);
		S += UTF8_TO_TCHAR(D.web);
		for (const char* L : azrw::EnumLabels(static_cast<azrw::P>(I))) S += UTF8_TO_TCHAR(L);
	}
	for (int32 C = 0; C < static_cast<int32>(azrw::ECat::Count); C++) S += UTF8_TO_TCHAR(azrw::CategoryLabel(static_cast<azrw::ECat>(C)));
	for (const std::string& K : azrw::BuiltinPresetKeys()) S += UTF8_TO_TCHAR(azrw::BuiltinPresetLabel(K).c_str());
	for (int32 W = 0; W < static_cast<int32>(azrw::EWeather::Count); W++) S += UTF8_TO_TCHAR(azrw::WeatherLabel(W));
	return S;
}
}  // namespace AzrUiText
