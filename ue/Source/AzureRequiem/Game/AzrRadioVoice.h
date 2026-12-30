// 無線電的錄音：從 Content/AzrWeather/Story/voice.bin（tools/ue/story/make_story.py 從網頁版的語音包轉的）拿一句，在背景解碼，交給 UAzrFlightSound 播
//   整包壓縮檔放記憶體（約 23 MB），說到哪句才解哪句，說完就丟；全部解開要三百多 MB
//   沒有這個檔：HasPack() 是 false，無線電只有字幕，遊戲照跑
#pragma once
#include "CoreMinimal.h"
#include "Game/AzrVoiceCore.h"
#include "Sim/AzrRadio.h"

class UAzrFlightSound;

class FAzrRadioVoice : public azr::sim::RadioVoiceHost
{
public:
	/** 讀語音包（讀取畫面時叫一次） */
	bool Load();
	bool HasPack() const { return Lines.Num() > 0; }
	void Speaker(UAzrFlightSound* S);
	/** 每格叫：這一段播完了就通知無線電說下一句。沒有音效裝置（或 -nosound）時沒人會回報播完，照錄音的長度算 */
	void Tick(double Dt);
	virtual bool hasRecording(const std::string& File) const override { return Find(File) != nullptr; }
	virtual double duration(const std::string& File) const override { const FLine* L = Find(File); return L ? L->Sec : 0; }
	virtual bool play(const std::string& File, double Vol, double Glitch, std::function<void()> OnEnd) override;
	virtual void radioStatic(double Sec, double Vol) override;
	virtual void stop() override;
	virtual void setPaused(bool b) override;
	int32 Played = 0;      // 測試記錄用

private:
	struct FLine { int64 At; int32 Size; double Sec; }; const FLine* Find(const std::string& File) const;
	void Send();
	TMap<FString, FLine> Lines; TSharedPtr<TArray<uint8>, ESPMode::ThreadSafe> Pack; TWeakObjectPtr<UAzrFlightSound> Sound; azrsnd::VoiceWant Want; std::function<void()> End; double Left = 0;
};
