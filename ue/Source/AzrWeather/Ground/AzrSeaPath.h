// 太陽、月亮在海面的光路該長什麼樣子：只看仰角，每格算一次，整片海共用（azr.OceanPath 1）。海面著色器只拿結果，不再每點自己查。
// 顏色、亮度不寫在這裡：每格跟著引擎的太陽、月亮光和天空走，所以時間、色溫一變就跟著變，不另外染色。
// 依據：一天的光影表（攝影大師，導演 12-27 05:58 同意）＋有風浪海面的算法（浪面左右傾斜約 .12）。3 度以下＝認可的日落 08、09。
#pragma once

namespace azr {
struct SeaPath
{
	float Width = 0.0092f;   // 海平線那端的半寬（弧度）；太陽看起來就是 .0093
	float Gain = 1.f;        // 一片海面多亮（倍）：越寬，同樣的光分給越多浪面，所以越淡
	float Reach = 0.029f;    // 光路往鏡頭、往遠處拉多長：2 × 浪面斜率平方。大＝拉得長
	float On = 0.f;          // 有沒有光路：太陽下山就收掉（光影表：日落後只映天空的粉橘）；月亮要離開海平線 3 度才全開
};

inline float SeaPathSmooth(float A, float B, float X) { float t = (X - A) / (B - A); t = t < 0.f ? 0.f : t > 1.f ? 1.f : t; return t * t * (3.f - 2.f * t); }

/** ElDeg＝太陽或月亮的仰角（度） */
inline SeaPath SeaPathAt(float ElDeg, bool bMoon)
{
	// 仰角、半寬、亮度、長度。3 度以上的寬和亮是算的，還沒跟照片對過【提案】
	static const float Tab[7][4] = {
		{ 0.f, 0.0092f, 1.00f, 0.029f},      // 日落 17:58（08）：細碎的一條，一路到畫面底
		{ 3.f, 0.0105f, 1.00f, 0.029f},      // 黃昏 17:50（09）
		{ 6.f, 0.0145f, 0.95f, 0.029f},
		{10.f, 0.0235f, 0.85f, 0.029f},      // 17:00 前後、月亮剛升起
		{20.f, 0.0450f, 0.65f, 0.029f},      // 月亮斜照
		{45.f, 0.0850f, 0.50f, 0.029f},
		{65.f, 0.1100f, 0.45f, 0.029f}};     // 月亮很高：光路離開海平線，變成腳下一片碎銀
	SeaPath P; P.Width = Tab[0][1]; P.Gain = Tab[0][2]; P.Reach = Tab[0][3];
	for (int i = 1; i < 7; i++)
	{
		const float t = SeaPathSmooth(Tab[i - 1][0], Tab[i][0], ElDeg);
		P.Width += t * (Tab[i][1] - Tab[i - 1][1]); P.Gain += t * (Tab[i][2] - Tab[i - 1][2]); P.Reach += t * (Tab[i][3] - Tab[i - 1][3]);
	}
	P.On = bMoon ? SeaPathSmooth(0.f, 3.f, ElDeg) : SeaPathSmooth(-1.2f, -0.1f, ElDeg);
	return P;
}
}  // namespace azr
