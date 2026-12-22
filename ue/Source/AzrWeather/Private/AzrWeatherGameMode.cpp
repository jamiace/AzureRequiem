// AAzrWeatherGameMode 實作
#include "AzrWeatherGameMode.h"

#include "AzrDronePawn.h"
#include "AzrShotRunner.h"
#include "AzrWeatherDirector.h"
#include "AzrWeatherHUD.h"
#include "Engine/World.h"

AAzrWeatherGameMode::AAzrWeatherGameMode()
{
	DefaultPawnClass = AAzrDronePawn::StaticClass();
	HUDClass = AAzrWeatherHUD::StaticClass();
}

void AAzrWeatherGameMode::StartPlay()
{
	AAzrWeatherDirector::FindOrSpawn(GetWorld());
	Super::StartPlay();
	FActorSpawnParameters SP;
	SP.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
	AAzrShotRunner* Runner = GetWorld()->SpawnActor<AAzrShotRunner>(AAzrShotRunner::StaticClass(), FTransform::Identity, SP);
	if (Runner && !Runner->InitFromCommandLine()) Runner->Destroy();
}
