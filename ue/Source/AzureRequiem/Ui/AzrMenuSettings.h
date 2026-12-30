// 玩家設定與按鍵表，照搬網頁版 src/core/settings.ts、src/input/Input.ts：名稱、範圍、預設值都一樣，匯出的檔案兩邊可以互相匯入
//   存在 Saved/azr_settings.json；以前存在 GameUserSettings.ini [AzrControls] 的五項第一次會搬過來
#pragma once
#include "CoreMinimal.h"
#include "Input/AzrInputCore.h"
#include "Input/AzrSticks.h"
#include "InputCoreTypes.h"

namespace azrui
{
struct FPadAction { const char* Id; const TCHAR* Label; const TCHAR* Ps; bool bAxis, bAnalog; };      // 順序同 azr::PadAct
struct FKeyAction { const char* Id; const TCHAR* Label; const char* Code; };
extern const FPadAction PadActions[azr::PA_Count];
extern const FKeyAction KeyActions[27];
/** 瀏覽器的按鍵代號（KeyS、ShiftLeft…）←→ 引擎的按鍵 */
FKey KeyOf(const FString& Code);
FString CodeOf(const FKey& Key);
FString KeyName(const FString& Code);
FString BindName(const azr::PadBind& B);

struct FSettings
{
	bool invertPitch = false, vibration = true, adaptiveTriggers = true, voice = true, cameraShake = true, showFps = true;
	double sensitivity = 1, deadzone = .12, triggerThreshold = .08, abThreshold = .92, renderScale = 1;
	double volume = 1, musicVolume = .6, flightVolume = .2, sfxVolume = 1, gunVolume = 1.6, voiceVolume = 1;
	FString arms[3] = {TEXT("MSL"), TEXT("QAAM"), TEXT("4AAM")};      // 帶哪些飛彈：標準、特殊一、特殊二（網頁版的預設編隊）；空的＝不帶
	FString aircraft = TEXT("F-14"), mission = TEXT("D01"), difficulty = TEXT("normal"); int32 freeSky = 0;      // 出擊準備頁上次選的。freeSky：自由飛行的天氣，0＝照起飛設定檔、1 晴天、2 超級好天氣、3 雲海（azrw::TakeoffSky）
	TMap<FString, azr::PadBind> gamepadBindings; TMap<FString, FString> keyBindings;      // 只記改過的

	azr::PadBind Pad(int32 Action) const;
	FString Key(int32 Action) const;
	void Load(); void Save() const;
	FString ToJson() const;
	/** 只接受認得的項目，型別不對就跳過、數值夾在範圍裡；不是 JSON 傳回 false */
	bool FromJson(const FString& Text);
};
}  // namespace azrui
