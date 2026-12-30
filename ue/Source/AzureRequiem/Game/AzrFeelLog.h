// 手感紀錄：每一格從手把原始值、飛行計算到畫面上的機身和鏡頭，記進遊戲原本的紀錄資料夾 Saved/azr_feel_<開始時間>_<第幾段>.bin（只在本機、不外傳）
//   留最近三趟（開一次遊戲算一趟），全部合計不超過 20 MB，滿了先丟最舊的；飛不到 30 秒的不寫進硬碟，也就不會擠掉舊的【協調者選的】。每 2 MB 一段【提案】，丟的時候一次丟一段
//   平常就開；-AzrNoFeelLog 關掉，-AzrFeelLog=路徑（檔名開頭）換地方
//   寫檔在背景執行緒，每 2 秒一次；硬碟卡住就先存在記憶體，超過 4 MB 才丟，遊戲這邊不等它
//   讀法：python3 -I tools/ue/feel_log_to_csv.py，再用 tools/ue/export-replay.ts 拿同一串操作跑網頁版來比
#pragma once
#include "CoreMinimal.h"
#include "Async/Future.h"

class FAzrFeelLog
{
public:
	~FAzrFeelLog() { Close(); }
	static bool On();
	/** Real：這一格幾秒；Cols：逗號分開的欄位名；Info：版本、設定，只寫在檔頭 */
	void Row(double Real, TConstArrayView<float> V, const TCHAR* Cols, TFunctionRef<FString()> Info);
	void Close();
private:
	struct FDisk { FString Base, Trip, Head, File; int64 Size = 0; int32 Seg = 0; void MakeRoom(int64 Need) const; void Write(const TArray<float>& Data); };
	TSharedPtr<FDisk, ESPMode::ThreadSafe> Disk; TArray<float> Buf; TFuture<void> Job; double SentAt = 0, Flown = 0, SumMs = 0, MaxMs = 0; int64 Rows = 0; bool bDropped = false;
};
