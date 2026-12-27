// 起飛設定檔：預設值不變、好的檔讀得對、壞的檔不當掉而且說得出哪一欄。
// 編譯：g++ -std=c++20 -O2 -fsanitize=address,undefined -I ue/Source/AzrWeather/Public tools/ue/takeoff_test.cpp ue/Source/AzrWeather/Private/Core/AzrTakeoff.cpp ue/Source/AzrWeather/Private/Core/AzrJsonLite.cpp -o <暫存>/takeoff && <暫存>/takeoff
#include "Core/AzrTakeoff.h"
#include "Core/AzrJsonLite.h"
#include <cmath>
#include <cstdio>
#include <random>
using namespace azrw; static int Bad = 0; static std::vector<std::string> N;
static void Ck(bool ok, const char* s) { std::printf("%s%s\n", ok ? "  通過：" : "  錯：", s); if (!ok) { Bad++; for (auto& n : N) std::printf("      %s\n", n.c_str()); } }
static Takeoff R(const std::string& s) { N.clear(); return ReadTakeoff(s, N); }
static std::string With(const std::string& from, const std::string& to) { std::string s = TakeoffTemplate(); const size_t i = s.rfind(from); if (i == std::string::npos) { std::printf("測試寫錯：找不到 %s\n", from.c_str()); Bad++; return s; } return s.replace(i, from.size(), to); }
static bool Near(double a, double b) { return std::fabs(a - b) < 1e-6; }
int main()
{
	const Takeoff D; std::string err; json::Value v; Takeoff t;
	Ck(json::Parse(TakeoffTemplate(), v, err), "給玩家的檔是正規的 JSON");
	t = R(TakeoffTemplate()); Ck(N.empty() && Near(t.hour, D.hour) && t.rate == D.rate && t.altFt == D.altFt && t.headDeg == D.headDeg && t.northKm == D.northKm && t.eastKm == D.eastKm && t.sky == D.sky, "沒改的檔＝原本的起飛方式");
	Ck(t.NorthM() == 21000 && t.EastM() == 1000 && std::fabs(t.AltM() - 700) < 2, "預設起點和原本同一點（北 21000、東 1000、700 m）");
	t = R("{\"時間\":\"6:05\",\"時間流速\":0,\"天氣\":\"雲海\",\"高度（ft）\":30000,\"朝向\":\"西南\",\"往北（公里）\":-3.5,\"往東（公里）\":0}"); Ck(N.empty() && Near(t.hour, 6 + 5 / 60.) && t.rate == 0 && t.sky == TakeoffSky::Sea && t.altFt == 30000 && t.headDeg == 225 && t.NorthM() == 500 && t.EastM() == -6000, "全部改掉、寫成一行");
	Ck(R("\xEF\xBB\xBF" + TakeoffTemplate()).hour > 15 && N.empty(), "檔頭有 BOM");
	Ck(R(With("\"自動\"", "\"超級好天氣\"")).sky == TakeoffSky::Super && N.empty(), "超級好天氣");
	Ck(R("{\"時間\":20,\"天氣\":\"超級好天氣\",\"時間流速\":8,\"高度\":2300,\"朝向\":1,\"往北\":1,\"往東\":1}").sky == TakeoffSky::Super && N.size() == 1, "夜裡選超級好天氣：照做，但說明看不出來");
	Ck(R(With("\"自動\",", "\"晴天\"")).sky == TakeoffSky::Fair && N.empty(), "少一個逗號照讀");
	Ck(R(With("\"自動\"", "晴天")).sky == TakeoffSky::Fair && N.empty(), "值沒加引號照讀");
	Ck(Near(R(With("\"15:48\"", "15:30")).hour, 15.5) && N.empty(), "時間沒加引號照讀");
	Ck(Near(R(With("\"15:48\"", "\"１５：３０\"")).hour, 15.5) && N.empty(), "全形數字和冒號");
	Ck(Near(R(With("\"15:48\"", "\"1530\"")).hour, 15.5) && N.empty() && Near(R(With("\"15:48\"", "18")).hour, 18) && N.empty() && Near(R(With("\"15:48\"", "\"24:00\"")).hour, 0) && N.empty(), "1530、18、24:00");
	Ck(R(With("7\n}", "7,\n}")) .eastKm == 7 && N.empty(), "最後多一個逗號");
	Ck(R(With("\"天氣\": \"自動\",", "“天氣”：“雲海”，")).sky == TakeoffSky::Sea && N.empty(), "中文引號、冒號、逗號");
	Ck(R(With("\"195\"", "90")).headDeg == 90 && N.empty() && R(With("\"195\"", "\"東\"")).headDeg == 90 && N.empty() && R(With("\"195\"", "360")).headDeg == 0 && N.empty(), "朝向寫數字或中文");
	Ck(R(With("2300", "\"2,300 ft\"")).altFt == 2300 && N.empty() && R(With("2300", "\"1000 公尺\"")).altFt == 3281 && N.empty(), "高度帶逗號、單位");
	Ck(R(With("\"往北（公里）\": 17", "\"往南\": 20")).northKm == -20 && N.empty(), "寫往南也可以");
	t = R(With("\"自動\"", "\"下雪\"")); Ck(t.sky == TakeoffSky::Auto && N.size() == 1 && N[0].find("天氣") != std::string::npos && N[0].find("下雪") != std::string::npos, "沒有的天氣：用預設、說出是哪一欄");
	Ck(Near(R(With("\"15:48\"", "\"25:00\"")).hour, 15.8) && N.size() == 1 && Near(R(With("\"15:48\"", "\"12:75\"")).hour, 15.8) && N.size() == 1, "不存在的時間");
	Ck(R(With("2300", "999999")).altFt == 33000 && N.size() == 1 && R(With("2300", "-50")).altFt == 200 && N.size() == 1, "太高、太低夾住並說明");
	Ck(R(With("2300", "true")).altFt == 2300 && N.size() == 1, "型別不對");
	Ck(R(With("  \"朝向\": \"195\",\n", "")).headDeg == 195 && N.size() == 1 && N[0].find("朝向") != std::string::npos, "少一欄");
	Ck(R(With("\"朝向\"", "\"方向\"")).headDeg == 195 && N.size() == 2, "欄位名字打錯");
	Ck(R("") == D && N.size() == 1 && R("亂七八糟") == D && N.size() == 1 && R("[1,2]") == D && N.size() == 1 && R("{") == D && N.size() == 1, "空檔、亂寫、只剩半個括號");
	Ck(ValidUtf8(TakeoffTemplate()) && ValidUtf8("") && !ValidUtf8("\xAE\xC9\xB6\xA1") && !ValidUtf8("\xE6\x99"), "分得出 Big5 和 UTF-8");
	std::mt19937 g(7); const std::string base = TakeoffTemplate();
	for (int i = 0; i < 60000; i++) { std::string s = base; for (int k = 1 + g() % 6; k--;) switch (const size_t p = g() % s.size(); g() % 3) { case 0: s.erase(p, 1 + g() % 9); break; case 1: s[p] = char(g()); break; default: s.insert(p, 1, "\"{}[]:,\\/-.9"[g() % 12]); }
		t = R(s); if (!(t.hour >= 0 && t.hour < 24 && t.rate >= 0 && t.rate <= 720 && t.altFt >= 200 && t.altFt <= 33000 && t.headDeg >= 0 && t.headDeg < 360 && std::fabs(t.northKm) <= 60 && std::fabs(t.eastKm) <= 60)) { Ck(false, "亂改六萬次"); break; } }
	Ck(true, "亂改六萬次都不當掉、數值都在範圍內");
	std::printf(Bad ? "有 %d 項錯\n" : "全部通過\n", Bad); return Bad;
}
