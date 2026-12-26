// 手機版第一次開啟的素材下載：抓清單 → 比對手機裡已有的 → 只下載缺的（大檔分片，斷線後接著下載）→ 全部驗過才算好。
//   清單和檔案在 R2 的 mobile/（ue/docs/mobile-version.md）。檔名帶雜湊，新舊版不會混到；沒有網路但手機裡齊全時照常進入。
#pragma once
#include "CoreMinimal.h"
#include "Interfaces/IHttpRequest.h"
#include "AzrMobileCore.h"

class FAzrMobileLoader : public TSharedFromThis<FAzrMobileLoader>
{
public:
	enum class EState : uint8 { Idle, Manifest, Files, Done, Failed };

	/** BaseUrl 要以 / 結尾；LocalDir＝不讀網路，直接用這個資料夾（電腦上預覽用），空＝照常下載 */
	void Start(const FString& InBaseUrl, const FString& LocalDir);
	void Cancel();

	EState State = EState::Idle;
	FString Error;
	/** 已完成／總共幾位元組（真實數字；清單還沒到時總共＝0） */
	int64 DoneBytes = 0, TotalBytes = 0;
	int64 ProgressBytes() const { return DoneBytes + CurrentBytes; }
	bool bOffline = false;

	/** 完成後：某個素材在手機裡的路徑（沒有＝空字串） */
	FString PathOf(const char* Name) const;
	/** 要掛載的內容包 */
	TArray<FString> Paks() const;

private:
	void OnManifest(const FString& Text, bool bFromNet);
	void Next();
	void Fail(const FString& Why);
	void Finish();
	bool Have(const azrm::AssetFile& F) const;
	static bool Append(const FString& Path, int64 At, const TArray<uint8>& Data);
	FString LocalPath(const azrm::AssetFile& F) const;
	void Request(const FString& Url, TFunction<void(FHttpResponsePtr)> Done);

	FString BaseUrl, Dir, ManifestText;
	azrm::Manifest Man;
	int32 Index = 0, Part = 0, Tries = 0;      // 第幾個檔、那個檔的第幾片、這一片試過幾次
	int64 CurrentBytes = 0, PartAt = 0;
	bool bOpened = false;      // 這個檔的殘檔看過了（接著上次的地方下載）
	bool bLocalOnly = false, bCancelled = false;
	FHttpRequestPtr Active;
};
