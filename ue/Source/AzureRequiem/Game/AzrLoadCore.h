// 讀取畫面的進度。算法照網頁版 src/main.ts:555～720：資源佔前 40%，出擊預熱佔後 60%（其中 85% 是編譯，15% 是實際畫），只往前走不倒退
//   三樣都要好才開始：貼圖串流的待辦是 0、預熱（AzrPrewarm.h）做完、之後連續 needFrames 格而且 needSec 秒沒有新的貼圖和新的著色器
//   不會因為等太久就放行；連續 kStuckSec 秒沒有進展就說卡在哪一項
#pragma once
#include <algorithm>
#include <cstdint>

namespace azrload
{
	constexpr double kStuckSec = 120;      // 和 AzrPrewarm 的 Stuck() 同一個秒數【提案】

	struct Now { double sec = 0; int tex = 0, warmDone = 0, warmAll = 0; bool warmReady = false; std::uint64_t made = 0; };      // tex 還沒載完的貼圖；made 開機到現在總共建了幾個著色器組合

	class Bar
	{
	public:
		int needFrames = 300; double needSec = 3;      // 同 AzrShotPerf.cpp 開始計時前的條件：夠天空圖分攤更新跑完兩輪
		/** 每格叫一次；真＝可以開始 */
		bool Step(const Now& n)
		{
			if (frames++ == 0) { movedAt = n.sec; lastMade = n.made; texMin = n.tex; }
			texPeak = std::max(texPeak, n.tex); tex = n.tex; warmReady = n.warmReady;
			const bool texDone = n.tex == 0 && frames > kFirst;      // 前幾格貼圖清單還沒排出來，0 不算數
			const double texP = texDone ? 1 : texPeak > 0 ? std::min(.98, 1 - double(n.tex) / texPeak) : 0, warmP = n.warmReady ? 1 : n.warmAll > 0 ? std::min(.98, double(n.warmDone) / n.warmAll) : 0;      // 沒做完最多 98%，同網頁版 run()
			if (!texDone || !n.warmReady || n.made != lastMade || quiet == 0) { quiet = texDone && n.warmReady ? 1 : 0; quietAt = n.sec; } else quiet++;
			lastMade = n.made; const double calm = quiet == 0 ? 0 : std::min({1.0, double(quiet) / needFrames, needSec > 0 ? (n.sec - quietAt) / needSec : 1.0});
			shown = std::max(shown, 40 * texP + 60 * (.85 * warmP + .15 * calm));
			if (n.tex < texMin || n.warmDone > warmMax || quiet > quietMax) movedAt = n.sec;
			texMin = std::min(texMin, n.tex); warmMax = std::max(warmMax, n.warmDone); quietMax = std::max(quietMax, quiet); still = n.sec - movedAt;
			ready = ready || calm >= 1; if (ready) shown = 100;
			drawn = ready ? 100 : std::min(shown, drawn + 40 * std::min(.1, std::max(0.0, n.sec - drawnAt))); drawnAt = n.sec;      // 一次好了好幾項時，數字用跑的過去，不用跳的；只會比實際慢，不會快【提案】
			return ready;
		}
		double Percent() const { return drawn; }
		enum class Phase { Warm, Textures, Settle };
		Phase At() const { return !warmReady ? Phase::Warm : tex > 0 ? Phase::Textures : Phase::Settle; }
		int Textures() const { return tex; }
		bool Stuck() const { return !ready && still >= kStuckSec; }
		double Still() const { return still; }

	private:
		static constexpr int kFirst = 30;
		int frames = 0, texPeak = 0, texMin = 0, tex = 0, warmMax = 0, quiet = 0, quietMax = 0; double shown = 0, drawn = 0, drawnAt = 0, quietAt = 0, movedAt = 0, still = 0; std::uint64_t lastMade = 0; bool warmReady = false, ready = false;
	};
}
