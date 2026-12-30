// 手感紀錄：每一格從手把原始值、飛行計算到畫面上的機身和鏡頭，記進遊戲原本的紀錄資料夾 Saved/azr_feel_0.bin、azr_feel_1.bin（只在本機、不外傳）
//   只留最近一趟（這次開遊戲以來）：兩個檔各最多 10 MB，寫滿一個換另一個、蓋掉舊的，合計不超過 20 MB【上限和分兩檔是提案】。平常就開；-AzrNoFeelLog 關掉，-AzrFeelLog=路徑（不含 _0.bin）換地方
//   寫檔在背景執行緒，每 2 秒一次；硬碟卡住就先存在記憶體，超過 2 MB 才丟，遊戲這邊不等它
//   讀法：python3 -I tools/ue/feel_log_to_csv.py，再用 tools/ue/export-replay.ts 拿同一串操作跑網頁版來比
#pragma once
#include "CoreMinimal.h"
#include "Async/Future.h"

class FAzrFeelLog
{
public:
	~FAzrFeelLog() { Close(); }
	static bool On();
	/** Cols：逗號分開的欄位名；Info：版本、設定，只寫在檔頭 */
	void Row(TConstArrayView<float> V, const TCHAR* Cols, TFunctionRef<FString()> Info);
	void Close();
private:
	struct FDisk { FString Base, Head; int64 Size = 0; int32 Seg = 0; bool bFresh = true; void Write(const TArray<float>& Data); };
	TSharedPtr<FDisk, ESPMode::ThreadSafe> Disk; TArray<float> Buf; TFuture<void> Job; double SentAt = 0, SumMs = 0, MaxMs = 0; int64 Rows = 0; bool bDropped = false;
};
