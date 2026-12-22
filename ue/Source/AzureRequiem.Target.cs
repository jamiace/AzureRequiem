using UnrealBuildTool;

public class AzureRequiemTarget : TargetRules
{
	public AzureRequiemTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.AddRange(new string[] { "AzureRequiem", "AzrWeatherShaders", "AzrWeather" });
	}
}
