// AzrWeather 模組（Default 階段載入；著色器路徑由 AzrWeatherShaders 模組在 PostConfigInit 對應）
#include "Modules/ModuleManager.h"
#if WITH_EDITOR
#include "Interfaces/ITargetPlatform.h"
#include "UObject/ICookInfo.h"
#endif

class FAzrWeatherModule : public FDefaultModuleImpl
{
#if WITH_EDITOR
	FDelegateHandle Hook;
	// 電腦版的安裝檔不帶舊的雲：Materials 整個資料夾都會打包，連帶把只有它們用的貼圖帶進去（硬碟約 458 MB）。手機版還在用，不動
	virtual void StartupModule() override
	{
		Hook = UE::Cook::FDelegates::ModifyCook.AddLambda([](UE::Cook::ICookInfo& Info, TArray<UE::Cook::FPackageCookRule>& Rules)
		{
			for (const ITargetPlatform* T : Info.GetSessionPlatforms()) if (!T->PlatformName().StartsWith(TEXT("Windows"))) return;
			TArray<FString> Skip;
			for (const TCHAR* K : {TEXT("A"), TEXT("B"), TEXT("C"), TEXT("D"), TEXT("E")}) Skip.Add(FString(TEXT("/Game/AzrWeather/Meshes/SM_AzrGroveVox_")) + K);      // 樹的另一種替身，azr.IsleTreeMesh 1 才用，預設 0
			for (const TCHAR* K : {TEXT("A"), TEXT("B"), TEXT("C"), TEXT("D"), TEXT("E")}) Skip.Add(FString(TEXT("/Game/AzrWeather/Meshes/SM_AzrGrove_")) + K);      // 多邊形的樹：導演 12-27 不要，樹用貼圖
			for (const TCHAR* N : {TEXT("M_AzrCloudReal"), TEXT("M_AzrCloudKitDeck"), TEXT("M_AzrCloudKitSea"), TEXT("M_AzrCloudVol"), TEXT("M_AzrFarPano"), TEXT("M_AzrSunVis"),
				TEXT("M_AzrCloud"), TEXT("M_AzrOcean"), TEXT("M_AzrIslandTerrain"), TEXT("M_AzrIslandReal_One"), TEXT("M_AzrIslandReal_NoNear"), TEXT("M_AzrIslandReal_Tree"), TEXT("M_AzrGrove")}) Skip.Add(FString(TEXT("/Game/AzrWeather/Materials/")) + N);
			for (const FString& N : Skip)
			{
				UE::Cook::FPackageCookRule& R = Rules.AddDefaulted_GetRef(); R.PackageName = FName(*N); R.InstigatorName = TEXT("AzrUnused"); R.CookRule = UE::Cook::EPackageCookRule::NeverCook;
			}
		});
	}
	virtual void ShutdownModule() override { UE::Cook::FDelegates::ModifyCook.Remove(Hook); }
#endif
};

IMPLEMENT_MODULE(FAzrWeatherModule, AzrWeather);
