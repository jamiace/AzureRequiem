// 見 AzrMobileLoader.h。未實測（雲端沒有 UE）。
#include "AzrMobileLoader.h"

#include "HAL/FileManager.h"
#include "HAL/PlatformFile.h"
#include "HAL/PlatformFileManager.h"
#include "HttpModule.h"
#include "Interfaces/IHttpResponse.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrMobileLoader, Log, All);

namespace
{
	constexpr int32 MaxTries = 3;      // 一個檔最多試幾次【提案】
	std::string Utf8(const FString& S) { return std::string(TCHAR_TO_UTF8(*S)); }
}

void FAzrMobileLoader::Start(const FString& InBaseUrl, const FString& LocalDir)
{
	Cancel();
	bCancelled = false; bOffline = false; bLocalOnly = !LocalDir.IsEmpty();
	BaseUrl = InBaseUrl; Error.Reset(); Man = azrm::Manifest(); Index = Part = Tries = 0; PartAt = 0; bOpened = false; DoneBytes = TotalBytes = CurrentBytes = 0;
	Dir = bLocalOnly ? LocalDir : FPaths::Combine(FPaths::ProjectPersistentDownloadDir(), TEXT("AzrMobile"));
	State = EState::Manifest;
	auto UseLocal = [this]()
	{
		FString Text;
		if (FFileHelper::LoadFileToString(Text, *FPaths::Combine(Dir, TEXT("manifest.json")))) OnManifest(Text, false);
		else Fail(bLocalOnly ? TEXT("找不到素材清單") : TEXT("連不上網路，手機裡也還沒有素材。請確認網路後再試一次。"));
	};
	if (bLocalOnly) { UseLocal(); return; }
	IFileManager::Get().MakeDirectory(*Dir, true);
	Request(BaseUrl + TEXT("manifest.json"), [this, UseLocal](FHttpResponsePtr R)
	{
		if (R.IsValid()) OnManifest(R->GetContentAsString(), true);
		else { bOffline = true; UseLocal(); }
	});
}

void FAzrMobileLoader::Cancel()
{
	bCancelled = true;
	if (Active.IsValid()) { FHttpRequestPtr R = Active; Active.Reset(); R->OnProcessRequestComplete().Unbind(); R->OnRequestProgress64().Unbind(); R->CancelRequest(); }
}

void FAzrMobileLoader::Fail(const FString& Why)
{
	Error = Why; State = EState::Failed; CurrentBytes = 0;
	UE_LOG(LogAzrMobileLoader, Error, TEXT("%s"), *Why);
}

void FAzrMobileLoader::Request(const FString& Url, TFunction<void(FHttpResponsePtr)> Done)
{
	CurrentBytes = 0;
	const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> R = FHttpModule::Get().CreateRequest();
	R->SetURL(Url); R->SetVerb(TEXT("GET"));
	TWeakPtr<FAzrMobileLoader> Weak = AsShared();
	R->OnRequestProgress64().BindLambda([Weak](FHttpRequestPtr, uint64, uint64 Received)
	{
		if (const TSharedPtr<FAzrMobileLoader> Me = Weak.Pin()) if (Me->State == EState::Files) Me->CurrentBytes = int64(Received);
	});
	R->OnProcessRequestComplete().BindLambda([Weak, Done](FHttpRequestPtr, FHttpResponsePtr Resp, bool bOk)
	{
		const TSharedPtr<FAzrMobileLoader> Me = Weak.Pin();
		if (!Me || Me->bCancelled) return;
		Me->Active.Reset();
		Done(bOk && Resp.IsValid() && Resp->GetResponseCode() == 200 ? Resp : FHttpResponsePtr());
	});
	Active = R;
	if (!R->ProcessRequest()) { Active.Reset(); Done(FHttpResponsePtr()); }
}

FString FAzrMobileLoader::LocalPath(const azrm::AssetFile& F) const { return FPaths::Combine(Dir, UTF8_TO_TCHAR(F.url.c_str())); }

/** 檔名帶內容的雜湊，而且每一片驗過、全部接好才會改成這個名字：檔名和大小對就是對的，不用每次開啟都重讀幾百 MB */
bool FAzrMobileLoader::Have(const azrm::AssetFile& F) const { return IFileManager::Get().FileSize(*LocalPath(F)) == F.bytes; }

void FAzrMobileLoader::OnManifest(const FString& Text, bool bFromNet)
{
	std::string Err;
	if (!azrm::ParseManifest(Utf8(Text), Man, Err)) { Fail(FString(TEXT("素材清單讀不懂：")) + UTF8_TO_TCHAR(Err.c_str())); return; }
	ManifestText = bFromNet ? Text : FString();
	TotalBytes = Man.TotalBytes(); State = EState::Files; Index = 0;
	Next();
}

bool FAzrMobileLoader::Append(const FString& Path, int64 At, const TArray<uint8>& Data)
{
	// 接在第 At 個位元組：上次寫到一半被關掉的殘尾會被蓋掉
	IPlatformFile& P = FPlatformFileManager::Get().GetPlatformFile();
	const TUniquePtr<IFileHandle> H(P.OpenWrite(*Path, true, false));
	return H && H->Seek(At) && H->Write(Data.GetData(), Data.Num()) && H->Flush();
}

void FAzrMobileLoader::Next()
{
	const int32 N = int32(Man.files.size());
	while (Index < N && !bOpened && Have(Man.files[size_t(Index)])) { DoneBytes += Man.files[size_t(Index)].bytes; Index++; }
	if (Index >= N) { Finish(); return; }
	const azrm::AssetFile& F = Man.files[size_t(Index)];
	const FString Tmp = LocalPath(F) + TEXT(".part");
	if (!bOpened)
	{
		bOpened = true;
		// 接著上次下載到的地方（整片整片算）
		const int64 Size = FMath::Max<int64>(0, IFileManager::Get().FileSize(*Tmp)); PartAt = 0;
		while (Part < int32(F.parts.size()) && PartAt + F.parts[size_t(Part)].bytes <= Size) { PartAt += F.parts[size_t(Part)].bytes; Part++; }
		DoneBytes += PartAt;
	}
	if (Part >= int32(F.parts.size()))
	{
		if (IFileManager::Get().FileSize(*Tmp) != F.bytes || !IFileManager::Get().Move(*LocalPath(F), *Tmp, true)) { IFileManager::Get().Delete(*Tmp); Fail(TEXT("素材存不進手機，請確認儲存空間。")); return; }
		Index++; Part = 0; PartAt = 0; Tries = 0; bOpened = false; Next(); return;
	}
	if (bLocalOnly || bOffline) { Fail(bLocalOnly ? TEXT("素材檔缺少或不對") : TEXT("連不上網路，手機裡的素材還沒下載完。請確認網路後再試一次。")); return; }
	if (Tries++ >= MaxTries) { Fail(TEXT("素材下載中斷，已經下載的會留著。請確認網路後再試一次。")); return; }
	const azrm::AssetPart P = F.parts[size_t(Part)];
	Request(BaseUrl + TEXT("assets/") + UTF8_TO_TCHAR(P.url.c_str()), [this, P, Tmp](FHttpResponsePtr R)
	{
		CurrentBytes = 0;
		if (R.IsValid())
		{
			const TArray<uint8>& C = R->GetContent();
			if (int64(C.Num()) == P.bytes && azrm::Sha256Hex(C.GetData(), size_t(C.Num())) == P.sha256)      // 先驗過才寫進手機
			{
				if (!Append(Tmp, PartAt, C)) { Fail(TEXT("素材存不進手機，請確認儲存空間。")); return; }
				PartAt += P.bytes; DoneBytes += P.bytes; Part++; Tries = 0;
			}
			else UE_LOG(LogAzrMobileLoader, Warning, TEXT("%s 內容不對（%d 位元組），重抓"), UTF8_TO_TCHAR(P.url.c_str()), C.Num());
		}
		Next();
	});
}

void FAzrMobileLoader::Finish()
{
	if (!ManifestText.IsEmpty())
	{
		// 新的全部到齊，才換清單、刪掉清單上沒有的舊檔（只動自己的資料夾）
		FFileHelper::SaveStringToFile(ManifestText, *FPaths::Combine(Dir, TEXT("manifest.json")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
		TArray<FString> Old; IFileManager::Get().FindFiles(Old, *FPaths::Combine(Dir, TEXT("*")), true, false);
		for (const FString& O : Old)
		{
			bool bKeep = O == TEXT("manifest.json");
			for (const azrm::AssetFile& F : Man.files) bKeep |= O == UTF8_TO_TCHAR(F.url.c_str());
			if (!bKeep) IFileManager::Get().Delete(*FPaths::Combine(Dir, O));
		}
	}
	State = EState::Done;
	UE_LOG(LogAzrMobileLoader, Log, TEXT("素材 %s 齊全：%lld 位元組"), UTF8_TO_TCHAR(Man.version.c_str()), TotalBytes);
}

TArray<FString> FAzrMobileLoader::Paks() const
{
	TArray<FString> R;
	for (const azrm::AssetFile& F : Man.files) { const FString P = FPaths::ConvertRelativePathToFull(LocalPath(F)); if (P.EndsWith(TEXT(".pak"))) R.Add(P); }
	return R;
}

FString FAzrMobileLoader::PathOf(const char* Name) const
{
	const azrm::AssetFile* F = Man.Find(Name);
	return F ? FPaths::ConvertRelativePathToFull(LocalPath(*F)) : FString();
}
