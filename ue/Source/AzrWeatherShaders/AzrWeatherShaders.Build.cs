using System.IO;
using UnrealBuildTool;

// 兩件事：
//   1. 在 PostConfigInit 把 ue/Shaders 對應成 /Project/AzrWeather（材質的 Custom 節點 #include "/Project/AzrWeather/AzrCloud.ush"）。
//   2. 自己寫的雲繪製步驟（AzrCloudPass.cpp／AzrCloudPass.usf）：全域著色器一定要在 PostConfigInit 就登記好。
// 和 AzrWeather 分開的理由（【提案】）：著色器要在 PostConfigInit 登記，但這個階段 Engine 模組的 UObject 類別還沒載入，放 Actor 類別的模組在這時載入有啟動失敗的風險。
//   所以這個模組不可以放 UCLASS；要用的貼圖、光由 AzrWeather 的導演程式每格送進來。
public class AzrWeatherShaders : ModuleRules
{
	public AzrWeatherShaders(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new string[] { "Core", "RHI", "RenderCore" });
		PrivateDependencyModuleNames.AddRange(new string[] { "CoreUObject", "Engine", "Renderer" });
		PrivateIncludePaths.Add(Path.Combine(GetModuleDirectory("Renderer"), "Private"));      // BlueNoise.h、ScenePrivate.h
		PrivateIncludePaths.Add(Path.Combine(GetModuleDirectory("Renderer"), "Internal"));      // ScenePrivate.h 會用到
		PrivateIncludePaths.Add(Path.Combine(ModuleDirectory, "../AzrWeather/Public"));      // 只用 Core/ 底下的純數學標頭（AzrNukeShow.h），不連到 AzrWeather
		PrivateIncludePathModuleNames.Add("Shaders");
	}
}
