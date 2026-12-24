// AAzrWeatherGameMode 實作
#include "AzrWeatherGameMode.h"

#include "AzrDronePawn.h"
#include "AzrShotRunner.h"
#include "AzrWeatherDirector.h"
#include "AzrWeatherHUD.h"
#include "Engine/World.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"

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
	const bool bRunner = Runner && Runner->InitFromCommandLine();
	if (Runner && !bRunner) Runner->Destroy();
	FString FlyArg;
	const bool bFly = FParse::Value(FCommandLine::Get(), TEXT("AzrFly="), FlyArg);
	if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->InitSkyVariation(bRunner && !(bFly && FParse::Value(FCommandLine::Get(), TEXT("AzrSky="), FlyArg)));      // 自動飛行要明寫 -AzrSky= 才變
}
