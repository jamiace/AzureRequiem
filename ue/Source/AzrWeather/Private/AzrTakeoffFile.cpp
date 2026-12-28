#include "AzrTakeoffFile.h"

#include "HAL/FileManager.h"
#include "HAL/PlatformProcess.h"
#include "Misc/CommandLine.h"
#include "Misc/ConfigCacheIni.h"
#include "Misc/Crc.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#if PLATFORM_WINDOWS
#include "Windows/WindowsHWrapper.h"
#endif

namespace
{
	const TCHAR* Section = TEXT("AzrTakeoff"); const TCHAR* CrcKey = TEXT("Template");
	FString Template() { return FString(UTF8_TO_TCHAR(azrw::TakeoffTemplate().c_str())).Replace(TEXT("\n"), TEXT("\r\n")); }
	bool Asked(FString& File) { return FParse::Value(FCommandLine::Get(), TEXT("AzrTakeoff="), File); }

	bool Load(const FString& File, FString& Text)
	{
		TArray<uint8> B; if (!FFileHelper::LoadFileToArray(B, *File, FILEREAD_Silent)) return false;
		FFileHelper::BufferToString(Text, B.GetData(), B.Num());      // UTF-8、UTF-16 都認得
#if PLATFORM_WINDOWS
		const bool bWide = B.Num() > 1 && ((B[0] == 0xFF && B[1] == 0xFE) || (B[0] == 0xFE && B[1] == 0xFF));
		if (!bWide && !azrw::ValidUtf8(std::string(reinterpret_cast<const char*>(B.GetData()), B.Num())))      // 舊的記事本存成 ANSI（繁體中文是 Big5）
			if (const int32 N = MultiByteToWideChar(CP_ACP, 0, reinterpret_cast<const char*>(B.GetData()), B.Num(), nullptr, 0); N > 0)
			{
				TArray<WCHAR> W; W.SetNumZeroed(N + 1); MultiByteToWideChar(CP_ACP, 0, reinterpret_cast<const char*>(B.GetData()), B.Num(), W.GetData(), N); Text = W.GetData();
			}
#endif
		return true;
	}

	/** 做一份預設的；記下內容的檢查碼，下次才知道玩家有沒有改過 */
	void WriteTemplate(const FString& File)
	{
		const FString T = Template();
		if (!FFileHelper::SaveStringToFile(T, *File, FFileHelper::EEncodingOptions::ForceUTF8)) { UE_LOG(LogTemp, Warning, TEXT("起飛設定檔寫不進去：%s，用預設值飛"), *File); return; }
		if (GConfig) { GConfig->SetString(Section, CrcKey, *FString::Printf(TEXT("%08x"), FCrc::StrCrc32(*T)), GGameUserSettingsIni); GConfig->Flush(false, GGameUserSettingsIni); }
	}
}

bool FAzrTakeoffFile::Wanted()
{
	const TCHAR* Cmd = FCommandLine::Get(); FString A; if (Asked(A)) return true;
	for (const TCHAR* P : {TEXT("AzrUnfocused"), TEXT("AzrStickTest"), TEXT("AzrNoTitle"), TEXT("AzrRange")}) if (FParse::Param(Cmd, P)) return false;
	return !FParse::Value(Cmd, TEXT("AzrAutoStick="), A) && !FParse::Value(Cmd, TEXT("AzrGunTest="), A);
}

FString FAzrTakeoffFile::Path()
{
	if (FString F; Asked(F)) return F;
	return FPaths::Combine(FPlatformProcess::UserDir(), TEXT("AzureRequiem"), TEXT("起飛設定.json"));      // UserDir 跟系統問「文件」在哪，搬到 OneDrive 也對
}

azrw::Takeoff FAzrTakeoffFile::Read(TArray<FString>& Notes)
{
	Notes.Reset(); const FString File = Path(); FString Text, Was;
	if (!Load(File, Text)) { if (IFileManager::Get().FileExists(*File)) Notes.Add(TEXT("檔案打不開，全部先用預設值")); else WriteTemplate(File); return azrw::Takeoff(); }
	if (GConfig && GConfig->GetString(Section, CrcKey, Was, GGameUserSettingsIni) && Was == FString::Printf(TEXT("%08x"), FCrc::StrCrc32(*Text)) && Text != Template()) { WriteTemplate(File); return azrw::Takeoff(); }
	std::vector<std::string> N; const azrw::Takeoff T = azrw::ReadTakeoff(TCHAR_TO_UTF8(*Text), N); for (const std::string& S : N) Notes.Add(UTF8_TO_TCHAR(S.c_str()));
	UE_LOG(LogTemp, Display, TEXT("起飛設定檔 %s：時刻 %.2f、流速 %g、天氣 %d、高 %.0f ft、朝 %.0f 度、往北 %g 公里、往東 %g 公里；看不懂 %d 處%s"), *File, T.hour, T.rate, int32(T.sky), T.altFt, T.headDeg, T.northKm, T.eastKm, Notes.Num(), Notes.IsEmpty() ? TEXT("") : *(TEXT("：") + FString::Join(Notes, TEXT("；"))));
	return T;
}

void FAzrTakeoffFile::Open()
{
	const FString File = FPaths::ConvertRelativePathToFull(Path()); if (!IFileManager::Get().FileExists(*File)) WriteTemplate(File);
#if PLATFORM_WINDOWS
	FString Native = File; FPaths::MakePlatformFilename(Native); FProcHandle H = FPlatformProcess::CreateProc(TEXT("notepad.exe"), *FString::Printf(TEXT("\"%s\""), *Native), true, false, false, nullptr, 0, nullptr, nullptr); FPlatformProcess::CloseProc(H);      // 很多電腦沒有設定 .json 用什麼開
#else
	FPlatformProcess::LaunchFileInDefaultExternalApplication(*File);
#endif
}
