using System.IO;
using UnrealBuildTool;

public class AzureRequiem : ModuleRules
{
	public AzureRequiem(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "InputCore", "AzrWeather", "AudioMixer" });
		// 飛控與輸入核心是純 C++（double），要和網頁版逐格一致：不開快速浮點
		PrivateIncludePaths.Add(ModuleDirectory);
		if (Target.Platform == UnrealTargetPlatform.Win64) PublicSystemLibraries.AddRange(new string[] { "dinput8.lib", "dxguid.lib", "hid.lib", "setupapi.lib", "ole32.lib", "dxgi.lib" });      // 手把、搖桿：Input/AzrStickDevices.cpp；dxgi：Game/AzrRunRecord.cpp 問顯示記憶體
		PrivateDependencyModuleNames.AddRange(new string[] { "Slate", "SlateCore", "Json", "VorbisAudioDecoder", "ApplicationCore", "RHI", "RenderCore", "MoviePlayer", "ProceduralMeshComponent", "AzrWeatherShaders" });
		AddEngineThirdPartyPrivateStaticDependencies(Target, "FreeType2");      // Hud/AzrGlyphGlow.cpp：讀字的形狀算光暈
		if (Target.Platform == UnrealTargetPlatform.Win64) AddEngineThirdPartyPrivateStaticDependencies(Target, "zlib", "UElibPNG");      // freetype.lib 要用到這兩個；引擎自己也一起加（FreeType2.Build.cs）
		// 抬頭顯示的字型（網頁版同一套 Share Tech Mono，OFL 授權）：編譯時複製到 Content，打包時放進 pak
		PrivateIncludePathModuleNames.Add("TargetPlatform");      // 只用 ogg 解碼的資料結構（IAudioFormat.h），引擎自己的解碼模組也這樣引用
		RuntimeDependencies.Add("$(ProjectDir)/Content/AzrWeather/Fonts/ShareTechMono-Regular.ttf", Path.Combine(ModuleDirectory, "Hud/Font/ShareTechMono-Regular.ttf"), StagedFileType.UFS);
		// 選單的字型（網頁版同一套 Saira Semi Condensed，OFL 授權）
		foreach (string W in new string[] { "Regular", "SemiBold", "Bold" }) RuntimeDependencies.Add("$(ProjectDir)/Content/AzrWeather/Fonts/SairaSemiCondensed-" + W + ".ttf", Path.Combine(ModuleDirectory, "Ui/Font/SairaSemiCondensed-" + W + ".ttf"), StagedFileType.UFS);
		// 任務腳本、台詞表：和網頁版同一份（data/），編譯時複製到 Content，打包時放進 pak
		foreach (string F in new string[] { "mission-script", "radio-lines" }) RuntimeDependencies.Add("$(ProjectDir)/Content/AzrWeather/Story/" + F + ".json", Path.Combine(ModuleDirectory, "../../../data/" + F + ".json"), StagedFileType.UFS);
		bUseUnity = false;
		bEnableExceptions = true;      // 讀任務腳本用 try/catch（檔案不在或壞掉＝沒有）
	}
}
