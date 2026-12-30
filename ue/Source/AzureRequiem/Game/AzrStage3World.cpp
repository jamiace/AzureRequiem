// FAzrStage3World 實作。座標：網頁 x＝東、z＝南；引擎 X＝北＝−z、Y＝東＝x
#include "Game/AzrStage3World.h"

#include "Flight/AzrFlightCore.h"
#include "Ground/AzrStage3Actor.h"
#include "Sim/AzrDestruct.h"
#include "Sim/AzrSim.h"
#include "Sim/AzrTerrain.h"

using namespace azr::sim;

bool FAzrStage3World::Open(UWorld* World)
{
	AAzrStage3Actor* A = AAzrStage3Actor::Open(World); if (!A) { UE_LOG(LogTemp, Error, TEXT("第三關的地圖打不開（要先跑 build_stage3.py），這一關沒有陸地")); Close(); return false; }
	A->ResetDamage(); if (Map.Get() == A) return true;
	const double T0 = FPlatformTime::Seconds(); Map = A; Region.Reset(); DestructState& D = DESTRUCT(); structClear();
	std::vector<CityBuilding> City; City.reserve(A->NumBuildings()); FAzrS3Building B;
	for (int32 I = 0; I < A->NumBuildings(); I++)      // 編號就是棟號：Slot::b 直接交回給地圖
	{
		CityBuilding C; if (A->GetBuilding(I, B)) { C.pts.reserve(B.Outline.Num() * 2); for (const FVector2D& Q : B.Outline) { C.pts.push_back(float(Q.Y)); C.pts.push_back(float(-Q.X)); } C.base = float(B.BaseM); C.h = float(B.TopM - B.BaseM); C.id = B.WebIndex; } City.push_back(std::move(C));
	}
	D.setCity(std::move(City));
	for (int32 I = 0; I < A->GetRegions().Num(); I++)
	{
		const FAzrS3Region& Q = A->GetRegions()[I]; DesRegion R; R.name = TCHAR_TO_UTF8(*Q.Name); R.bb[0] = Q.BoxNE.Min.Y; R.bb[1] = -Q.BoxNE.Max.X; R.bb[2] = Q.BoxNE.Max.Y; R.bb[3] = -Q.BoxNE.Min.X; R.floor = Q.FloorM; R.top = Q.TopM; R.cx = Q.CenterNE.Y; R.cz = -Q.CenterNE.X; R.r = Q.RadiusM; R.dropCollision = Q.bBridge;
		R.inside = [W = Map, I](double X, double Z) { return W.IsValid() && W->RegionAt(-Z, 1e4, X) == I; }; structAdd(R.bb[0], R.bb[1], R.bb[2], R.bb[3], R.top); const int32 S = D.registerRegion(MoveTemp(R), Q.Missiles); if (S >= 0) Region.Add(S, I);
	}
	if (!bTook) { bTook = true; Was = [F = TERRAIN().height](double X, double Z) { return F ? F(X, Z) : 0.0; }; }
	TERRAIN().height = [W = Map](double X, double Z) { return W.IsValid() ? W->LandHeightM(-Z, X) : 0.0; };
	TERRAIN_EXTRA().fn3 = [W = Map](double X, double Y, double Z) { return FMath::Max(DESTRUCT().cityTop(X, Z), W.IsValid() ? W->StructTopM(-Z, Y, X) : 0.0); };
	TERRAIN_EXTRA().fn = [](double X, double Z) { return TERRAIN_EXTRA().fn3(X, 1e4, Z); };
	TERRAIN_EXTRA().fnStatic = [W = Map](double X, double Z) { return FMath::Max(DESTRUCT().cityTop(X, Z, true), W.IsValid() ? W->StructTopM(-Z, 1e4, X) : 0.0); };
	UE_LOG(LogTemp, Display, TEXT("第三關：登記 %d 棟建築、%d 段橋和地標，%.2f 秒"), A->NumBuildings(), Region.Num(), FPlatformTime::Seconds() - T0); return true;
}

void FAzrStage3World::Close()
{
	if (!bTook) return; bTook = false; Map.Reset(); Region.Reset(); TERRAIN_EXTRA() = TerrainExtra(); TERRAIN().height = [F = Was](double X, double Z) { return F(X, Z); }; DESTRUCT().clearCity(); structClear();
}

void FAzrStage3World::Sync()
{
	DestructState& D = DESTRUCT(); AAzrStage3Actor* A = Map.Get(); if (A) for (const int S : D.changed)
	{
		const DestructState::Slot* Q = D.slotAt(S); if (!Q) continue; const float Burnt = Q->scorch / 255.f;
		if (Q->b >= 0) A->SetBuildingState(Q->b, Q->k, Burnt); else if (const int32* I = Region.Find(S)) A->SetRegionState(*I, Q->k, Burnt);
	}
	D.changed.clear(); D.hits.clear();
}

bool FAzrStage3World::Hit(Sim& Sim, azr::AircraftState& Air, double Dt, double& Floor)
{
	if (!IsOpen() || terrainMap() != "D03") return false; Aircraft& Me = *Sim.player; Me.state.fromCore(Air); Vector3 From(Me.pos()), At; From.addScaledVector(Me.vel(), -Dt);
	if (Sim.sweepSolid(From, Me.pos(), At) >= 0) { Me.pos().copy(At); Air.pos = azr::V3(At.x, At.y, At.z); }      // 這一步之間穿過的建築、橋墩也算撞到
	const Vector3& P = Me.pos(); Floor = Sim.solidTop(P.x, P.y, P.z); Sim.tunnelNote(Me); if (P.y > Floor + 2 || !Sim.tunnelBounce(Me)) return false;
	Me.state.toCore(Air); return true;
}
