// AzrWeatherShaders：PostConfigInit 時把專案的 Shaders 資料夾（ue/Shaders）對應成虛擬路徑 /Project/AzrWeather
#include "Misc/Paths.h"
#include "Modules/ModuleManager.h"
#include "ShaderCore.h"

class FAzrWeatherShadersModule : public IModuleInterface
{
public:
	virtual void StartupModule() override
	{
		const FString Dir = FPaths::ConvertRelativePathToFull(FPaths::Combine(FPaths::ProjectDir(), TEXT("Shaders")));
		if (!AllShaderSourceDirectoryMappings().Contains(TEXT("/Project/AzrWeather")))
		{
			AddShaderSourceDirectoryMapping(TEXT("/Project/AzrWeather"), Dir);
		}
	}
};

IMPLEMENT_MODULE(FAzrWeatherShadersModule, AzrWeatherShaders);
