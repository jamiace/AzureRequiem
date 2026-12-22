// AzrWeather 全部參數與 MPC_AzrWeather（/Game/AzrWeather/MPC_AzrWeather）參數的名稱（UE 端，TCHAR）。
//
// 名稱的唯一來源是純 C++ 的兩份總表：
//   - Core/AzrWeatherParamTable.h：面板上的全部參數（識別名＝JSON 鍵）。帶 FM 旗標的會每格寫進 MPC（純量，名稱＝識別名）。
//   - Core/AzrWeatherMpc.h：導演程式每格算出來再寫進 MPC 的純量（AZR_MPC_DERIVED_SCALARS）與向量（AZR_MPC_VECTORS）。
//   檔案版清單：ue/Config/AzrWeather_MPC.json（給 ue/Scripts 建 MPC 資產；tools/ue/run-weather-tests.sh 檢查一致）。
//
// 前綴分工（和雲、海面兩位對名稱時看這裡）：
//   Cloud*  主雲層、高積雲、卷雲、風、演變（雲材質 AzrCloud.ush 讀）。高度一律 ft（…Ft），厚度 ft，亂流 m，雲層上下界 km。
//   Ocean*  海面（AzrOcean.ush 讀）。浪高、波長 m；方向 °（從哪裡來，0＝北、90＝東）；網格 km。
//   Sun*／Moon*／Sky*  日月與大氣（材質需要時讀方向、仰角、夜晚程度）。
//   Fog*／Post*  目前只套到 UE 元件，不進 MPC。
// 座標：UE +X＝北、+Y＝東、+Z＝上。
#pragma once

#include "CoreMinimal.h"
#include "Core/AzrWeatherMpc.h"
#include "Core/AzrWeatherParamTable.h"

/** 面板全部參數的名稱：AzrParamName::CloudCoverage == TEXT("CloudCoverage") */
namespace AzrParamName
{
#define AZRW_X_TCHAR_NAME(Id, Cat, Kind, Flags, Min, Max, Def, Step, Label, Unit, Web) inline constexpr const TCHAR* Id = TEXT(#Id);
AZR_WEATHER_PARAMS(AZRW_X_TCHAR_NAME)
#undef AZRW_X_TCHAR_NAME
}

/** 導演程式算出來寫進 MPC 的純量與向量名稱：AzrMpcName::SunDirection == TEXT("SunDirection") */
namespace AzrMpcName
{
#define AZRW_X_TCHAR_DERIVED(Name, Def, Note) inline constexpr const TCHAR* Name = TEXT(#Name);
AZR_MPC_DERIVED_SCALARS(AZRW_X_TCHAR_DERIVED)
#undef AZRW_X_TCHAR_DERIVED
#define AZRW_X_TCHAR_VEC(Name, Note) inline constexpr const TCHAR* Name = TEXT(#Name);
AZR_MPC_VECTORS(AZRW_X_TCHAR_VEC)
#undef AZRW_X_TCHAR_VEC
}
