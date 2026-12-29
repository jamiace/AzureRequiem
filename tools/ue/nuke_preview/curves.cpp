// 時間曲線直接用遊戲那一份，不另外抄。單獨編：畫圖那份把常數當單精度，標頭檔會編不過
#include "../../../ue/Source/AzrWeather/Public/Core/AzrNukeShow.h"
void Curves(float t, float altM, float o[20]) { const azrw::NukeVol V = azrw::NukeVolume(t, altM); for (int i = 0; i < 16; i++) o[i] = V.v[i / 4][i % 4]; o[16] = V.gone; o[17] = V.lean; o[19] = V.wave; o[18] = float(azrw::NukeExposure(t, 20000, 1)); }
