// 真正去讀手把、搖桿的那一層（Windows）。自己一條執行緒每 8 毫秒讀一次，畫面張數低時短按也不會漏
//   DualSense：直接讀 HID，USB、藍牙都行（藍牙完整模式下系統的手把介面看不懂輸入，網頁版 47.01 也是這樣才有反應）；震動、扳機阻力也走這裡
//   Xbox 相容手把：XInput。其他手把、飛行搖桿、油門座、腳舵：DirectInput，不限廠牌
#pragma once
#include "AzrDualSense.h"
#include "CoreMinimal.h"

class FAzrStickDevices
{
public:
	FAzrStickDevices();
	~FAzrStickDevices();
	/** 現在接著的全部裝置。上次讀完之後短按過的鍵也算按著 */
	std::vector<azr::StickState> Read();
	/** 震動（0～1）與扳機阻力（0＝沒有；1～8 從 70% 行程起），每格設定 */
	void Feedback(double Weak, double Strong, int WallL, int WallR);
	/** 有裝置打不開等問題（給畫面顯示），空＝沒有 */
	FString Problem() const;

private:
	class FWorker;
	TUniquePtr<FWorker> Worker;
	class FRunnableThread* Thread = nullptr;
};
