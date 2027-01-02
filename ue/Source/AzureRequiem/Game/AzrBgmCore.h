// 空戰中什麼時候換哪一首配樂：照網頁版第一關 src/game/Director.ts（setMusic、pendMusic、cruiseAt）和 data/mission-script.json 的 music。純 C++，不依賴 UE
//   每走一步把戰況交進來（Now），拿回現在該放第幾號（編號見 AzrMusicCore.h）。比對：tools/ue/ui/bgm_parity.mjs（網頁版真的打一場，逐步比）
//   核爆不換曲（網頁版也沒有）。無線電還沒搬，所以沒有「台詞播出時壓低音樂」；登場動畫也沒有，地獄犬那一波一進場就換（網頁版沒有動畫時的規則）
#pragma once

namespace azrbgm
{
enum Cue { Calm = 1, First = 2, Second = 3, Cerberus = 4, Tyrant = 5 };      // mission-script.json：music.start、waves.list 1／2（other 同 2）、waves.tyrant、tyrant.free
constexpr double CalmAfter = 20;      // 一波清空後，這麼久沒有新的事就回到平常那首
constexpr double DefeatLevel = .6;      // 打輸時結尾那首小聲一點（main.ts:1991）

struct Now
{
	double time = 0; int wave = 0, waves = 0, cerbWave = -1;      // 進到第幾波、一共幾波、TYRANT 在哪一波（沒有＝-1）
	int alive = 0; bool onHud = false;      // 這一波還剩幾架、有沒有任一架近到 HUD 會畫框（hudRange.ts anyInHud）
	bool tyrant = false; int escorts = 0;      // TYRANT 還在不在、他的隊員剩幾架
	bool over = false, defeat = false;
};

class Bgm
{
public:
	int cue = Calm; double level = 1;
	void Reset() { *this = Bgm(); }
	void Step(const Now& N)
	{
		if (N.over) { if (!Over) { Over = true; Set(Calm); level = N.defeat ? DefeatLevel : 1; } return; }
		if (N.wave != Wave)      // 新的一波進場
		{
			Wave = N.wave; CalmAt = -1; bCleared = false;
			if (Wave == N.cerbWave) Set(Cerberus); else Pend = Wave == 1 ? First : Second;
		}
		if (Pend && N.onHud) Set(Pend); else if (Pend && !N.alive) Pend = 0;      // 等方框出現在 HUD 上才換成戰鬥曲
		if (Wave > 0 && Wave == N.cerbWave)
		{
			if (N.tyrant) Seen = true;
			if (N.tyrant && !N.escorts && !Free) { Free = true; Set(Tyrant); }      // 隊員全滅：暴君解放
			if (Seen && !N.tyrant && !Dead) { Dead = true; Set(Calm); }
		}
		else if (Wave > 0 && Wave < N.waves && !N.alive && !bCleared) { bCleared = true; CalmAt = N.time + CalmAfter; }
		if (CalmAt > 0 && N.time >= CalmAt) Set(Calm);
	}

private:
	void Set(int n) { CalmAt = -1; Pend = 0; cue = n; }
	int Wave = 0, Pend = 0; double CalmAt = -1; bool bCleared = false, Seen = false, Free = false, Dead = false, Over = false;
};
}  // namespace azrbgm
