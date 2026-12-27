using UnrealBuildTool;

// AzrWeather：雲與天氣模擬系統（之後遊戲也用）。純 C++ 的部分在 Public/Core、Private/Core（不依賴 UE，雲端 g++ 測過）。
public class AzrWeather : ModuleRules
{
	public AzrWeather(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "InputCore" });
		// ProceduralMeshComponent：給 Ground/（地面參考：島與海面網格，另一位寫）用
		// RHI：自動截圖等 PSO 預編譯（PipelineStateCache）、左上顯示 GPU 一格的時間（RHIGetGPUFrameCycles）
		PrivateDependencyModuleNames.AddRange(new string[] { "Slate", "SlateCore", "RenderCore", "RHI", "ImageCore", "ProceduralMeshComponent", "MeshDescription", "StaticMeshDescription", "AzrWeatherShaders" });
		// Mobile/（手機版空拍機）：HTTP＝第一次開啟從 R2 下載素材；ApplicationCore＝飛行時不要關螢幕
		PrivateDependencyModuleNames.AddRange(new string[] { "HTTP", "ApplicationCore" });
		// Ground/ 不在 Public/Private 底下：把模組根目錄加進 include 路徑
		PrivateIncludePaths.Add(ModuleDirectory);
		PublicIncludePaths.Add(System.IO.Path.Combine(ModuleDirectory, "Ground"));      // 遊戲要問島的地面高度（AzrIslandActor.h）
		// 純 C++ 檔各自有同名的匿名 namespace 小函式（Wrap360…），合併編譯（unity）會撞名
		bUseUnity = false;
	}
}
