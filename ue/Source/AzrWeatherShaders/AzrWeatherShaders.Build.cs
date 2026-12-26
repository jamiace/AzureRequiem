using UnrealBuildTool;

// 只做一件事：在 PostConfigInit 把 ue/Shaders 對應成 /Project/AzrWeather（材質的 Custom 節點 #include "/Project/AzrWeather/AzrCloud.ush"）。
// 和 AzrWeather 分開的理由（【提案】）：著色器路徑必須在 PostConfigInit 加，但這個階段 Engine 模組的 UObject 類別還沒載入，
// 放 Actor 類別的模組在 PostConfigInit 載入有啟動失敗的風險；Epic 的做法是另開一個只依賴 RenderCore 的小模組。
public class AzrWeatherShaders : ModuleRules
{
	public AzrWeatherShaders(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PrivateDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "RenderCore", "Renderer", "RHI", "Projects" });      // AzrCloudMotion：全域著色器一定要在 PostConfigInit 登記，所以放這裡
		PrivateIncludePaths.Add(System.IO.Path.Combine(GetModuleDirectory("Renderer"), "Internal"));      // PostProcess/PostProcessInputs.h
	}
}
