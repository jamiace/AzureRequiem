using UnrealBuildTool;

public class AzureRequiem : ModuleRules
{
	public AzureRequiem(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "InputCore", "AzrWeather" });
		// 飛控與輸入核心是純 C++（double），要和網頁版逐格一致：不開快速浮點
		PrivateIncludePaths.Add(ModuleDirectory);
		bUseUnity = false;
		bEnableExceptions = true;      // 讀任務腳本用 try/catch（檔案不在或壞掉＝沒有）
	}
}
