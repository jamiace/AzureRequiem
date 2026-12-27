// 時刻欄的打字：只收數字，冒號自己補。1430 → 14:30、9 → 09:、905 → 09:05；超過 23 時的第二個數字算到分，分的第一個數字超過 5 就補 0
//   不碰引擎；測試在 tools/ue/clock_field_test.cpp
#pragma once
#include <cmath>
#include <string>

namespace azrui
{
struct ClockField
{
	bool on = false;       // 正在改這一欄
	std::string d;         // 已經打的數字，最多 4 個；空的＝還沒開始打，照舊顯示現在的時刻

	static int Minutes(double hour) { const int m = int(std::lround(hour * 60)) % 1440; return m < 0 ? m + 1440 : m; }
	static std::string Two(int v) { return {char('0' + v / 10), char('0' + v % 10)}; }

	bool blank = false;    // 全部刪光了，欄位空著等人打

	void Begin() { on = true; blank = false; d.clear(); }
	void End() { Begin(); on = false; }
	void Digit(int v)
	{
		on = true; blank = false; if (d.size() >= 4) d.clear();
		const char c = char('0' + v);
		if (d.empty()) d = v > 2 ? std::string("0") + c : std::string(1, c);
		else if (d.size() == 1) { if (d[0] == '2' && v > 3) { d = "02"; Digit(v); } else d += c; }
		else if (d.size() == 2) d += v > 5 ? std::string("0") + c : std::string(1, c);
		else d += c;
	}
	void Colon() { if (d.size() == 1) d = "0" + d; }      // 1: → 01:
	void Erase(double hour)
	{
		on = true; if (blank) return;
		if (d.empty()) { const int m = Minutes(hour); d = Two(m / 60) + Two(m % 60); }
		d.pop_back(); blank = d.empty();
	}
	/** 打到一半也算得出時刻：14:3 是 14:03（同網頁版） */
	double Value(double hour) const
	{
		if (d.empty()) return hour;
		const int h = std::stoi(d.substr(0, 2)), m = d.size() > 2 ? std::stoi(d.substr(2)) : 0;
		return h + m / 60.0;
	}
	std::string Text(double hour) const
	{
		if (blank) return "";
		if (d.empty()) { const int m = Minutes(hour); return Two(m / 60) + ":" + Two(m % 60); }
		return d.size() < 2 ? d : d.substr(0, 2) + ":" + d.substr(2);
	}
};
}
