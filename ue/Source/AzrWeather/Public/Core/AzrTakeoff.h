// 起飛設定檔（文件\AzureRequiem\起飛設定.json）：高度、位置、朝向、時間、時間流速、天氣。純 C++，不依賴 UE（tools/ue/takeoff_test.cpp 會測）
//   導演 12-28 02:35：「要簡易版本，不要出現那種超長的座標數字以及看不懂的天氣設定」
//   寫錯、少一欄、整個檔壞掉都照預設飛，看不懂的那幾欄寫進 notes 給玩家看
#pragma once
#include <string>
#include <vector>

namespace azrw {

inline constexpr int kStormSky = 2;      // 第二關的陰雨是第幾份天空（ue/docs/storm-sky.md）
inline constexpr int kOldGreySky = 3;    // 3 起＝導演 12-30 選的舊陰雨天，照原樣轉存（tools/ue/cloud_vol/kit_to_vol.py）：3＝5 號雷雨

enum class TakeoffSky { Auto, Fair, Super, Sea, Storm };      // 自動、晴天、超級好天氣、雲海、陰雨

/** 預設值＝沒有這個檔以前的起飛點、時刻、流速 */
struct Takeoff
{
	double hour = 15.8, rate = 8, altFt = 2300, headDeg = 195, northKm = 17, eastKm = 7;      // rate：比真實世界快幾倍，0＝固定；位置從島中心算
	TakeoffSky sky = TakeoffSky::Auto;
	bool operator==(const Takeoff&) const = default;
	/** 遊戲座標（公尺）。島中心同 AzrGroundCore.cpp 的 El Hierro */
	double NorthM() const { return 4000 + northKm * 1000; }
	double EastM() const { return -6000 + eastKm * 1000; }
	double AltM() const { return altFt * 0.3048; }
};

/** 給玩家改的檔案內容 */
std::string TakeoffTemplate();
/** 是不是正確的 UTF-8；不是的話多半是舊的記事本存成 Big5 */
bool ValidUtf8(const std::string& s);
/** 讀 UTF-8 文字。看不懂的欄位用預設值，每一欄在 notes 加一行白話 */
Takeoff ReadTakeoff(const std::string& text, std::vector<std::string>& notes);

}  // namespace azrw
