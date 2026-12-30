#include "Core/AzrTakeoff.h"
#include "Core/AzrJsonLite.h"
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <utility>

namespace azrw {
namespace {

using Fields = std::vector<std::pair<std::string, std::string>>;

void Swap(std::string& s, const std::string& from, const std::string& to) { for (size_t i = 0; (i = s.find(from, i)) != std::string::npos; i += to.size()) s.replace(i, from.size(), to); }
std::string Trim(const std::string& s, const char* cut = " \t\r\n") { const size_t a = s.find_first_not_of(cut), b = s.find_last_not_of(cut); return a == std::string::npos ? std::string() : s.substr(a, b - a + 1); }

/** 中文輸入法打出來的全形數字和符號換成半形，去掉空白 */
std::string Plain(std::string s)
{
	for (int i = 0; i < 10; i++) Swap(s, std::string("\xEF\xBC") + char(0x90 + i), std::string(1, char('0' + i)));
	static const char* const kPairs[][2] = {{"：", ":"}, {"．", "."}, {"－", "-"}, {"−", "-"}, {"，", ","}, {"（", "("}, {"）", ")"}, {"　", ""}, {" ", ""}, {"\t", ""}};
	for (const auto& p : kPairs) Swap(s, p[0], p[1]);
	return s;
}

/** 手改常見的小錯先修好：全形引號、冒號、逗號，// 註解，最後多一個逗號。字串裡的字不動 */
std::string Tidy(const std::string& in)
{
	std::string s = in, o; if (s.rfind("\xEF\xBB\xBF", 0) == 0) s.erase(0, 3);
	Swap(s, "“", "\""); Swap(s, "”", "\""); Swap(s, "＂", "\"");
	bool str = false;
	for (size_t i = 0; i < s.size(); i++)
	{
		const char c = s[i];
		if (c == '\n') { str = false; o += c; continue; }      // JSON 的字串不能換行：少一個引號只影響那一行
		if (str) { o += c; if (c == '\\' && i + 1 < s.size() && s[i + 1] != '\n') o += s[++i]; else if (c == '"') str = false; continue; }
		if (c == '"') { str = true; o += c; continue; }
		if (c == '/' && i + 1 < s.size() && s[i + 1] == '/') { while (i + 1 < s.size() && s[i + 1] != '\n') i++; continue; }
		if (s.compare(i, 3, "：") == 0) { o += ':'; i += 2; continue; }
		if (s.compare(i, 3, "，") == 0) { o += ','; i += 2; continue; }
		if (s.compare(i, 3, "　") == 0) { o += ' '; i += 2; continue; }
		if (c == '}' || c == ']') if (const size_t k = o.find_last_not_of(" \t\r\n"); k != std::string::npos && o[k] == ',') o.erase(k, 1);
		o += c;
	}
	return o;
}

/** 整個檔讀不懂（少逗號、少引號）時一行一行認：「名稱」: 值 */
Fields ByLine(const std::string& text)
{
	Fields f;
	for (size_t a = 0; a < text.size();)
	{
		size_t b = text.find('\n', a); if (b == std::string::npos) b = text.size();
		const std::string line = Trim(text.substr(a, b - a), " \t\r\n{},"); a = b + 1;
		size_t colon = std::string::npos; std::string key;
		if (!line.empty() && line[0] == '"') { const size_t q = line.find('"', 1); if (q == std::string::npos) continue; colon = line.find_first_not_of(" \t", q + 1); if (colon == std::string::npos || line[colon] != ':') continue; key = line.substr(1, q - 1); }
		else { colon = line.find(':'); if (colon == std::string::npos) continue; key = Trim(line.substr(0, colon), " \t\""); }
		f.emplace_back(key, Trim(line.substr(colon + 1), " \t\r\n\",}"));
	}
	return f;
}

/** 「高度（ft）」→「高度」 */
std::string KeyName(const std::string& k) { const std::string s = Plain(k); return s.substr(0, s.find('(')); }

/** 開頭是數字就取出來，rest＝後面的單位 */
bool Number(const std::string& v, double& out, std::string& rest)
{
	std::string s = Plain(v); if (s.find('.') == std::string::npos || s.find(',') < s.find('.')) Swap(s, ",", "");      // 2,300
	if (s.empty() || !(std::isdigit(static_cast<unsigned char>(s[0])) || s[0] == '-' || s[0] == '+' || s[0] == '.')) return false;
	const size_t n = std::min(s.find_first_not_of("+-.0123456789"), s.size()); char* end = nullptr; const std::string num = s.substr(0, n); out = std::strtod(num.c_str(), &end); rest = s.substr(n);
	return end == num.c_str() + num.size() && std::isfinite(out);
}

bool Clock(const std::string& v, double& hour)
{
	std::string s = Plain(v); Swap(s, "點", ":"); Swap(s, "時", ":"); Swap(s, "分", "");
	double h = 0, m = 0; std::string rest; const size_t c = s.find(':');
	if (c != std::string::npos) { if (!Number(s.substr(0, c), h, rest) || !rest.empty()) return false; const std::string ms = s.substr(c + 1); if (!ms.empty() && (!Number(ms, m, rest) || !rest.empty())) return false; }
	else { if (!Number(s, h, rest) || !rest.empty()) return false; if (h > 24 && h == std::floor(h) && s.size() >= 3 && s.size() <= 4) { m = std::fmod(h, 100); h = std::floor(h / 100); } }      // 1530
	if (h < 0 || h > 24 || m < 0 || m >= 60 || (c != std::string::npos && h != std::floor(h)) || (h == 24 && m > 0)) return false;
	hour = std::fmod(h + m / 60, 24.0); return true;
}

bool Heading(const std::string& v, double& deg)
{
	static const char* const kDir[][3] = {{"北", "正北", "N"}, {"東北", "北東", "NE"}, {"東", "正東", "E"}, {"東南", "南東", "SE"}, {"南", "正南", "S"}, {"西南", "南西", "SW"}, {"西", "正西", "W"}, {"西北", "北西", "NW"}};
	std::string s = Plain(v), rest; if (s.rfind("朝", 0) == 0) s.erase(0, 3); std::string up = s; for (char& c : up) if (c >= 'a' && c <= 'z') c = char(c - 32);
	for (int i = 0; i < 8; i++) for (const char* n : kDir[i]) if (up == n) { deg = i * 45; return true; }
	double d = 0; if (!Number(s, d, rest) || !(rest.empty() || rest == "度" || rest == "°") || d < 0 || d > 360) return false;
	deg = std::fmod(d, 360.0); return true;
}

std::string Short(double v) { char b[40]; std::snprintf(b, sizeof b, "%.10g", v); return b; }

}  // namespace

bool ValidUtf8(const std::string& s)
{
	for (size_t i = 0; i < s.size();)
	{
		const unsigned char c = static_cast<unsigned char>(s[i]); const size_t n = c < 0x80 ? 1 : c >= 0xC2 && c < 0xE0 ? 2 : (c & 0xF0) == 0xE0 ? 3 : c >= 0xF0 && c < 0xF5 ? 4 : 0;
		if (n == 0 || i + n > s.size()) return false;
		for (size_t k = 1; k < n; k++) if ((static_cast<unsigned char>(s[i + k]) & 0xC0) != 0x80) return false;
		i += n;
	}
	return true;
}

std::string TakeoffTemplate()
{
	return R"J({
  "說明": [
    "改完存檔，回遊戲按 START 或「重新開始」就會用新的。",
    "時間：24 小時制，例如 15:48。",
    "時間流速：0＝固定不動，1＝跟真實一樣，8＝快 8 倍。最多 720（5 秒一小時）。",
    "天氣：自動、晴天、超級好天氣、雲海、陰雨，選一個。自動＝白天晴天，清晨、傍晚、夜裡雲海。超級好天氣只有白天看得出來。",
    "朝向：東、南、西、北、東北…，或 0～360（0＝北、90＝東）。",
    "位置從島中心算起，單位公里。往南寫負的往北，往西寫負的往東。都寫 0 就在島的正上方。",
    "想回到預設：把這個檔刪掉，遊戲會重新做一份。"
  ],
  "時間": "15:48",
  "時間流速": 8,
  "天氣": "自動",
  "高度（ft）": 2300,
  "朝向": "195",
  "往北（公里）": 17,
  "往東（公里）": 7
}
)J";
}

Takeoff ReadTakeoff(const std::string& text, std::vector<std::string>& notes)
{
	const std::string tidy = Tidy(text); Fields f; json::Value root; std::string err;
	if (json::Parse(tidy, root, err) && root.IsObject())
		for (const auto& kv : root.obj) f.emplace_back(kv.first, kv.second.IsString() ? kv.second.str : kv.second.IsNumber() ? Short(kv.second.num) : std::string());
	else f = ByLine(tidy);

	Takeoff t; bool time = false, rate = false, sky = false, alt = false, head = false, north = false, east = false; int known = 0;
	const auto Bad = [&notes](const std::string& k, const std::string& v, const std::string& use) { notes.push_back("「" + k + "」看不懂「" + v + "」，先用 " + use); };
	const auto Range = [&notes](const std::string& k, double v, double lo, double hi) { const double c = std::clamp(v, lo, hi); if (c != v) notes.push_back("「" + k + "」只能 " + Short(lo) + "～" + Short(hi) + "，先用 " + Short(c)); return c; };
	const auto Km = [&](const std::string& k, const std::string& v, double sign, double& out) { double d = 0; std::string u; if (!Number(v, d, u) || !(u.empty() || u == "公里" || u == "km" || u == "KM")) Bad(k, v, "預設的位置"); else out = sign * Range(k, d, -60, 60); };
	for (const auto& [rawKey, v] : f)
	{
		const std::string k = KeyName(rawKey); double d = 0; std::string u; known++;
		if (k == "時間") { time = true; if (!Clock(v, t.hour)) Bad(k, v, "15:48"); }
		else if (k == "時間流速") { rate = true; if (Plain(v) == "固定") t.rate = 0; else if (!Number(v, d, u) || !(u.empty() || u == "倍")) Bad(k, v, "8"); else t.rate = Range(k, d, 0, 720); }
		else if (k == "天氣")
		{
			sky = true; const std::string s = Plain(v);
			if (s == "自動") t.sky = TakeoffSky::Auto; else if (s == "晴天" || s == "晴") t.sky = TakeoffSky::Fair; else if (s == "超級好天氣") t.sky = TakeoffSky::Super; else if (s == "雲海") t.sky = TakeoffSky::Sea; else if (s == "陰雨") t.sky = TakeoffSky::Storm;
			else Bad(k, v, "自動（可以選：自動、晴天、超級好天氣、雲海、陰雨）");
		}
		else if (k == "高度")
		{
			alt = true; const bool ok = Number(v, d, u); const bool m = u == "m" || u == "M" || u == "公尺";
			if (!ok || !(m || u.empty() || u == "ft" || u == "FT" || u == "呎" || u == "英尺" || u == "英呎")) Bad(k, v, "2300"); else t.altFt = Range(k, m ? std::round(d / 0.3048) : d, 200, 33000);      // 上限比飛行模型的 33,500 ft 低一點
		}
		else if (k == "朝向") { head = true; if (!Heading(v, t.headDeg)) Bad(k, v, "195"); }
		else if (k == "往北") { north = true; Km(k, v, 1, t.northKm); }
		else if (k == "往南") { north = true; Km(k, v, -1, t.northKm); }
		else if (k == "往東") { east = true; Km(k, v, 1, t.eastKm); }
		else if (k == "往西") { east = true; Km(k, v, -1, t.eastKm); }
		else { known--; if (k.rfind("說明", 0) != 0) notes.push_back("沒有「" + rawKey + "」這一欄，不理它"); }
	}
	if (known == 0) { notes.assign(1, "整個檔都看不懂，全部先用預設值。把檔案刪掉，遊戲會重新做一份"); return Takeoff(); }
	if (t.sky == TakeoffSky::Super && (t.hour < 7 || t.hour >= 17)) notes.push_back("「超級好天氣」只有白天（約 7～17 點）看得出來");
	std::string miss; const std::pair<bool, const char*> all[] = {{time, "時間"}, {rate, "時間流速"}, {sky, "天氣"}, {alt, "高度"}, {head, "朝向"}, {north, "往北"}, {east, "往東"}};
	for (const auto& [has, name] : all) if (!has) miss += (miss.empty() ? "" : "、") + std::string(name);
	if (!miss.empty()) notes.push_back("沒寫「" + miss + "」，先用預設值");
	return t;
}

}  // namespace azrw
