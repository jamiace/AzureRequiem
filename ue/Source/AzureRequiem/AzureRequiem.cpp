#include "AzrWeatherGameMode.h"
#include "Modules/ModuleManager.h"
#include "MoviePlayer.h"
#include "Ui/SAzrMenu.h"

/** 載入地圖時主執行緒停住，畫面會是黑的：交給引擎的載入畫面執行緒，先放出同一張讀取畫面（0%）。地圖好了由 AAzrJetPawn 接著放，進度從那裡開始走 */
class FAzrGameModule : public FDefaultGameModuleImpl
{
	virtual void StartupModule() override
	{
		if (!IsMoviePlayerEnabled() || !AAzrWeatherGameMode::JetMode()) return;
		Prepare = GetMoviePlayer()->OnPrepareLoadingScreen().AddLambda([]()
		{
			static azrui::FSettings Settings; const TSharedRef<SAzrMenu> Page = SNew(SAzrMenu, &Settings, FAzrMenuHost()); Page->Show(EAzrPage::Loading);
			FLoadingScreenAttributes A; A.WidgetLoadingScreen = Page; A.bAutoCompleteWhenLoadingCompletes = true; A.bMoviesAreSkippable = false; GetMoviePlayer()->SetupLoadingScreen(A);
		});
	}
	virtual void ShutdownModule() override { if (Prepare.IsValid() && IsMoviePlayerEnabled()) GetMoviePlayer()->OnPrepareLoadingScreen().Remove(Prepare); }
	FDelegateHandle Prepare;
};
IMPLEMENT_PRIMARY_GAME_MODULE(FAzrGameModule, AzureRequiem, "AzureRequiem");
