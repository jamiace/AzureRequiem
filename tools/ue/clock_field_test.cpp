// 時刻欄打字。編譯：g++ -std=c++20 -I ue/Source/AzureRequiem tools/ue/clock_field_test.cpp -o /tmp/clock_field_test
#include "Ui/AzrClockField.h"
#include <cstdio>
int main()
{
	struct { const char* keys; double was; const char* text; double hour; } T[] = {
		{"", 13.5, "13:30", 13.5}, {"1", 13, "1", 1}, {"14", 13, "14:", 14}, {"143", 13, "14:3", 14 + 3 / 60.}, {"1430", 13, "14:30", 14.5}, {"9", 13, "09:", 9}, {"905", 13, "09:05", 9 + 5 / 60.}, {"0905", 13, "09:05", 9 + 5 / 60.}, {"21", 13, "21:", 21},
		{"25", 13, "02:5", 2 + 5 / 60.}, {"259", 13, "02:59", 2 + 59 / 60.}, {"29", 13, "02:09", 2 + 9 / 60.}, {"147", 13, "14:07", 14 + 7 / 60.}, {"1:30", 13, "01:30", 1.5}, {"9:05", 13, "09:05", 9 + 5 / 60.}, {"14:30", 13, "14:30", 14.5}, {"2359", 13, "23:59", 23 + 59 / 60.}, {"0000", 13, "00:00", 0},
		{"14308", 13, "08:", 8}, {"<", 14.5, "14:3", 14 + 3 / 60.}, {"<<5", 14.5, "14:5", 14 + 5 / 60.}, {"1<", 13, "", 1}, {"1<<7", 13, "07:", 7}, {"<<<<<", 14.5, "", 1}, {"", 23.9999, "00:00", 23.9999}};
	int Bad = 0;
	for (const auto& C : T)
	{
		azrui::ClockField F; double H = C.was; F.Begin();
		for (const char* K = C.keys; *K; K++) { if (*K == '<') F.Erase(H); else if (*K == ':') F.Colon(); else F.Digit(*K - '0'); H = F.Value(H); }
		if (F.Text(H) != C.text) { printf("錯：%s → %s，應該是 %s\n", C.keys, F.Text(H).c_str(), C.text); Bad++; }
		else if (std::fabs(H - C.hour) > 1e-9) { printf("錯：%s 時刻 %.4f，應該是 %.4f\n", C.keys, H, C.hour); Bad++; }
	}
	printf("%d 筆，錯 %d\n", int(sizeof T / sizeof *T), Bad); return Bad != 0;
}
