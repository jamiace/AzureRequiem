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
		if (Target.Platform == UnrealTargetPlatform.Win64) PublicSystemLibraries.AddRange(new string[] { "dinput8.lib", "dxguid.lib", "hid.lib", "setupapi.lib", "ole32.lib" });      // 手把、搖桿：Input/AzrStickDevices.cpp
		PrivateDependencyModuleNames.AddRange(new string[] { "Slate", "SlateCore" });
		// 抬頭顯示的字型（網頁版同一套 Share Tech Mono，OFL 授權）：編譯時複製到 Content，打包時放進 pak
		RuntimeDependencies.Add("$(ProjectDir)/Content/AzrWeather/Fonts/ShareTechMono-Regular.ttf", Path.Combine(ModuleDirectory, "Hud/Font/ShareTechMono-Regular.ttf"), StagedFileType.UFS);
		bUseUnity = false;
		bEnableExceptions = true;      // 讀任務腳本用 try/catch（檔案不在或壞掉＝沒有）
	}
}
