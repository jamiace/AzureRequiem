using UnrealBuildTool;

public class AzureRequiemEditorTarget : TargetRules
{
	public AzureRequiemEditorTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Editor;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.AddRange(new string[] { "AzureRequiem", "AzrWeatherShaders", "AzrWeather" });
	}
}
