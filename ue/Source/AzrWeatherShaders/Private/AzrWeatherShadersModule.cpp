// AzrWeatherShaders：PostConfigInit 時把專案的 Shaders 資料夾（ue/Shaders）對應成虛擬路徑 /Project/AzrWeather
#include "HAL/IConsoleManager.h"
#include "HAL/PlatformMemory.h"
#include "Misc/Paths.h"
#include "Modules/ModuleManager.h"
#include "ShaderCore.h"

// 同時編幾個著色器，看這台還剩多少記憶體（實體加分頁檔）。引擎預設是執行緒的 75%：ROG 24 個、導演的 Blade15 12 個，不管記憶體夠不夠。
//   ROG 12-29 實測：24 個同時編多吃 12.1 GB，3 個 2.0 GB，差不多每多一個多 0.5 GB。扣掉遊戲平常要的 9 GB 和留給別的程式的 3 GB 才拿來編；最多 8 個（推算整個遊戲最高約 13.5 GB）、最少 2 個。
//   導演 12-29 20:46：「這個遊戲占用到的ＤＲＡＭ不能超過 20GB」；他的電腦在 19～21 GB 就用光，所以自己抓 14 GB 以內【提案】
static void LimitCompileThreads()
{
	IConsoleVariable* Max = IConsoleManager::Get().FindConsoleVariable(TEXT("r.pso.PrecompileThreadPoolSizeMax"));
	if (!Max || Max->GetInt() != MAX_int32) return;      // 設定檔指定了就照設定檔
	const double FreeGB = FPlatformMemory::GetStats().AvailableVirtual / 1073741824.0;
	const int32 N = FMath::Clamp(int32((FreeGB - 12.0) / 0.5), 2, 8);
	Max->Set(N, ECVF_SetByCode);
	UE_LOG(LogTemp, Display, TEXT("[AzrPsoPlan] 這台還能用 %.1f GB 記憶體，同時編 %d 個著色器"), FreeGB, N);
}

class FAzrWeatherShadersModule : public IModuleInterface
{
public:
	virtual void StartupModule() override
	{
		const FString Dir = FPaths::ConvertRelativePathToFull(FPaths::Combine(FPaths::ProjectDir(), TEXT("Shaders")));
		LimitCompileThreads();
		if (!AllShaderSourceDirectoryMappings().Contains(TEXT("/Project/AzrWeather")))
		{
			AddShaderSourceDirectoryMapping(TEXT("/Project/AzrWeather"), Dir);
		}
	}
};

IMPLEMENT_MODULE(FAzrWeatherShadersModule, AzrWeatherShaders);
