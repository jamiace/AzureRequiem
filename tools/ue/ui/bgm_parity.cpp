// bgm_parity.mjs 用：每行一步的戰況進來，每行「第幾號 音量倍率」出去
#include "Game/AzrBgmCore.h"
#include <cstdio>
#include <fstream>
int main(int, char** a)
{
	std::ifstream f(a[1]); azrbgm::Bgm B; azrbgm::Now N; int over;
	while (f >> N.time >> N.wave >> N.waves >> N.cerbWave >> N.alive >> N.onHud >> N.tyrant >> N.escorts >> over) { N.over = over > 0; N.defeat = over == 2; B.Step(N); std::printf("%d %g\n", B.cue, B.level); }
}
