// FAzrStage3World 實作。座標：網頁 x＝東、z＝南；引擎 X＝北＝−z、Y＝東＝x
#include "Game/AzrStage3World.h"

#include "Flight/AzrFlightCore.h"
#include "AzrStage3Actor.h"
#if __has_include("AzrStage3Detail.h")      // 會議中心、情人橋、倒塌碎片（地標那一份）；還沒併進來時照常編得過
#include "AzrStage3Detail.h"
#define AZR_S3_DETAIL 1
#else
#define AZR_S3_DETAIL 0
#endif
#include "Sim/AzrDestruct.h"
#include "Sim/AzrHastur.h"
#include "Sim/AzrM3Geo.h"
#include "Sim/AzrPortals.h"
#include "Sim/AzrSim.h"
#include "Sim/AzrTerrain.h"

using namespace azr::sim;

bool FAzrStage3World::Open(UWorld* World)
{
	AAzrStage3Actor* A = AAzrStage3Actor::Open(World); if (!A) { UE_LOG(LogTemp, Error, TEXT("第三關的地圖打不開（要先跑 build_stage3.py），這一關沒有陸地")); Close(); return false; }
	A->ResetDamage(); if (Map.Get() == A) return true;
	const double T0 = FPlatformTime::Seconds(); Map = A; Region.Reset(); Center = Lovers = -1; DestructState& D = DESTRUCT(); structClear();
	std::vector<CityBuilding> City; City.reserve(A->NumBuildings()); FAzrS3Building B;
	for (int32 I = 0; I < A->NumBuildings(); I++)      // 編號就是棟號：Slot::b 直接交回給地圖
	{
		CityBuilding C; if (A->GetBuilding(I, B)) { C.pts.reserve(B.Outline.Num() * 2); for (const FVector2D& Q : B.Outline) { C.pts.push_back(float(Q.Y)); C.pts.push_back(float(-Q.X)); } C.base = float(B.BaseM); C.h = float(B.TopM - B.BaseM); C.id = B.WebIndex; } City.push_back(std::move(C));
	}
	D.setCity(std::move(City));
	for (int32 I = 0; I < A->GetRegions().Num(); I++)
	{
		const FAzrS3Region& Q = A->GetRegions()[I]; DesRegion R; R.name = TCHAR_TO_UTF8(*Q.Name); R.bb[0] = Q.BoxNE.Min.Y; R.bb[1] = -Q.BoxNE.Max.X; R.bb[2] = Q.BoxNE.Max.Y; R.bb[3] = -Q.BoxNE.Min.X; R.floor = Q.FloorM; R.top = Q.TopM; R.cx = Q.CenterNE.Y; R.cz = -Q.CenterNE.X; R.r = Q.RadiusM; R.dropCollision = Q.bBridge;
		R.inside = [W = Map, I](double X, double Z) { return W.IsValid() && W->InRegion(I, -Z, X); }; structAdd(R.bb[0], R.bb[1], R.bb[2], R.bb[3], R.top); const int32 S = D.registerRegion(MoveTemp(R), Q.Missiles); if (S >= 0) Region.Add(S, I);
	}
	{      // 情人橋（Port03.ts:560）：一發飛彈就倒。範圍由地標那一份算好，撞得到的面是 LoversTopM
		DesRegion R; R.name = "lovers"; R.bb[0] = 124; R.bb[1] = -1301; R.bb[2] = 199.5; R.bb[3] = -972.4; R.cx = 161.75; R.cz = -1136.75; R.r = 160.4; R.top = 89; Lovers = D.registerRegion(MoveTemp(R), 1);
	}
	if (!bTook) { bTook = true; Was = [F = TERRAIN().height](double X, double Z) { return F ? F(X, Z) : 0.0; }; }
	TERRAIN().height = [W = Map](double X, double Z) { return W.IsValid() ? portalGrade(X, Z, W->LandHeightM(-Z, X)) : 0.0; };      // 觀音山隧道洞口的山坡和畫面同一條公式
#if AZR_S3_DETAIL
	const auto Bridge = [this](double X, double Y, double Z) { const AAzrStage3Detail* L = X > 100 && X < 230 && Z > -1330 && Z < -940 ? Detail() : nullptr; return L ? L->LoversTopM(-Z, Y, X) : 0.0; };      // 情人橋
#else
	const auto Bridge = [](double, double, double) { return 0.0; };
#endif
	TERRAIN_EXTRA().fn3 = [W = Map, Bridge](double X, double Y, double Z) { return FMath::Max3(DESTRUCT().cityTop(X, Z), Bridge(X, Y, Z), W.IsValid() && !DESTRUCT().droppedAt(X, Z) ? W->StructTopM(-Z, Y, X) : 0.0); };
	TERRAIN_EXTRA().fn = [](double X, double Z) { return TERRAIN_EXTRA().fn3(X, 1e4, Z); };
	TERRAIN_EXTRA().fnStatic = [W = Map, Bridge](double X, double Z) { return FMath::Max3(DESTRUCT().cityTop(X, Z, true), Bridge(X, 1e4, Z), W.IsValid() ? W->StructTopM(-Z, 1e4, X) : 0.0); };
	UE_LOG(LogTemp, Display, TEXT("第三關：登記 %d 棟建築、%d 段橋和地標，%.2f 秒"), A->NumBuildings(), Region.Num(), FPlatformTime::Seconds() - T0); return true;
}

void FAzrStage3World::Close()
{
#if AZR_S3_DETAIL
	if (AAzrStage3Detail* V = Detail()) V->Destroy();
#endif
	Look.Reset(); if (AAzrStage3Actor* A = Map.Get()) A->Destroy();      // 別的關不能看到這座城市，也不佔顯示卡記憶體
	if (!bTook) return; bTook = false; Map.Reset(); Region.Reset(); Center = Lovers = -1; TERRAIN_EXTRA() = TerrainExtra(); TERRAIN().height = [F = Was](double X, double Z) { return F(X, Z); }; DESTRUCT().clearCity(); structClear();
}

#if AZR_S3_DETAIL
AAzrStage3Detail* FAzrStage3World::Detail() const { if (!Look.IsValid() && Map.IsValid()) Look = AAzrStage3Detail::Find(Map->GetWorld()); return static_cast<AAzrStage3Detail*>(Look.Get()); }

void FAzrStage3World::Fall(int32 Slot, const FVector& AtM)
{
	AAzrStage3Detail* V = Detail(); const DestructState& D = DESTRUCT(); const DestructState::Slot* Q = D.slotAt(Slot); if (!V || !Q || Q->nuked) return;
	if (Q->b >= 0) V->FallBuilding(Q->b, AtM); else for (const DesRegion& R : D.regions) if (R.slot == Slot) V->FallNamed(UTF8_TO_TCHAR(R.name.c_str()), AtM);
}
#else
void FAzrStage3World::Fall(int32, const FVector&) {}
#endif

void FAzrStage3World::Sync(const azr::sim::Sim& Sim)
{
	DestructState& D = DESTRUCT(); const DestructState& Read = D; AAzrStage3Actor* A = Map.Get();
#if AZR_S3_DETAIL
	if (AAzrStage3Detail* V = Detail())
	{
		if (Center < 0) for (const DesRegion& R : D.regions) if (R.name == "center") Center = R.slot;      // 會議中心由任務登記
		const CenterUnit* C = Sim.m3 ? Sim.m3->center : nullptr; const double Lost = C ? 1 - C->hp / C->maxHp : 0;
		if (const DestructState::Slot* Q = Center >= 0 ? Read.slotAt(Center) : nullptr) V->SetConference(Q->k, Q->scorch / 255., Lost, Q->nuked && Q->k > 0);
		if (const DestructState::Slot* Q = Lovers >= 0 ? Read.slotAt(Lovers) : nullptr) V->SetLovers(Q->k, Q->scorch / 255., Q->nuked && Q->k > 0);
	}
#endif
	if (A) for (const int S : D.changed)
	{
		const DestructState::Slot* Q = Read.slotAt(S); if (!Q) continue; const float Burnt = Q->scorch / 255.f;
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

double FAzrStage3World::KeepCamera(azr::V3& P, const azr::V3& Plane, double Ground)      // 逐行照 src/render/CameraController.ts 45.28、46.04；ground 已含離地 3 m
{
	if (terrainMap() != "D03" || Ground <= 60) return Ground;
	const auto C = tunnelAt(P.x, P.z, true, 40, 3); if (!C) return Ground;
	if (C->open) { if (std::fabs(C->lat) < C->hw - 2 && P.y < C->ceil + 4 && P.y > C->deck - 30) Ground = C->deck + 1.5; return Ground; }      // 露天段（沒有拱頂）：地面就是路面
	if (P.y < C->ceil + 4 && P.y > C->deck - 30 && (P.y < Ground || (Plane.y < C->ceil && tunnelAt(Plane.x, Plane.z, true, 0, 3))))
	{
		const double Lim = C->hw - 2, Lat = FMath::Clamp(C->lat, -Lim, Lim), D = C->lat - Lat; P.x -= -C->dz * D; P.z -= C->dx * D;
		P.y = FMath::Max(C->deck + 1.5, FMath::Min(tunnelCeil(*C, Lat) - 1.5, P.y)); Ground = C->deck + 1.5;
	}
	return Ground;
}

void FAzrStage3World::Test(Sim& Sim, double Dt)
{
	const double T = Sim.time; DestructState& D = DESTRUCT(); const DestructState& Read = D; if (!IsOpen()) return;
	// 情人橋：順著橋身切 24 刀、每刀 5 個高度，從西側一步穿到東側，數有幾次被擋
	const auto Lover = [&](const TCHAR* When) { int32 Hits = 0; double Top = 0; for (int32 I = 0; I < 24; I++) for (const double Y : {3., 12., 30., 50., 75.}) { const double Z = FMath::Lerp(-1295., -978., I / 23.); Vector3 At; if (Sim.sweepSolid(Vector3(100, Y, Z), Vector3(225, Y, Z), At) >= 0) Hits++; } for (double X = 124; X < 200; X += .5) for (double Z = -1301; Z < -972; Z += .5) Top = FMath::Max(Top, Sim.solidTop(X, 1e4, Z)); UE_LOG(LogTemp, Display, TEXT("第三關測試：情人橋%s，120 次橫穿被擋 %d 次，最高撞得到 %.1f m"), When, Hits, Top); };
	// 淡江大橋第一段：橋面範圍裡每 4 m 一點（倒掉以後地圖就不再認得範圍，所以先記下來），數有幾點撞得到橋（比地面高 5 m 以上）
	static TArray<FVector2D> SpanAt; if (T >= 2 && T - Dt < 2) { SpanAt.Reset(); for (const DesRegion& R : D.regions) if (R.name.rfind("danjiang", 0) == 0) { for (double X = R.bb[0]; X < R.bb[2]; X += 4) for (double Z = R.bb[1]; Z < R.bb[3]; Z += 4) if (!R.inside || R.inside(X, Z)) SpanAt.Add({X, Z}); break; } }
	const auto Span = [&](const TCHAR* When) { int32 Up = 0; double Top = 0, Land = 0; for (const FVector2D& Q : SpanAt) { const double H = Sim.solidTop(Q.X, 1e4, Q.Y), L = FMath::Max(0.0, TERRAIN().height(Q.X, Q.Y)); if (H > L + 5) Up++; Top = FMath::Max(Top, H); Land = FMath::Max(Land, L); } UE_LOG(LogTemp, Display, TEXT("第三關測試：淡江大橋這一段%s，%d 點裡 %d 點撞得到，最高 %.1f m、底下的地最高 %.1f m"), When, SpanAt.Num(), Up, Top, Land); };
	if (T >= 2 && T - Dt < 2)
	{
		Lover(TEXT("完好")); Span(TEXT("完好"));
		// 一棟夠高的建築：從外面 300 m 一步穿過去，要在牆上被擋下來
		FAzrS3Building B; int32 Best = -1; double Tall = 0; for (int32 I = 0; I < Map->NumBuildings(); I++) if (Map->GetBuilding(I, B) && B.Outline.Num() > 3 && B.TopM - B.BaseM > Tall) { Tall = B.TopM - B.BaseM; Best = I; }
		Map->GetBuilding(Best, B); const FBox2D X(B.Outline); const FVector2D C = X.GetCenter(); const double Y = B.BaseM + Tall * .5; Vector3 At; const double Hit = Sim.sweepSolid(Vector3(C.Y - 300, Y, -C.X), Vector3(C.Y + 300, Y, -C.X), At);
		UE_LOG(LogTemp, Display, TEXT("第三關測試：最高的一棟是第 %d 棟（網頁版 %d），高 %.1f m，南北 %.0f 東西 %.0f m；屋頂 %.1f m；穿過去%s，停在離中心 %.1f m"), Best, B.WebIndex, Tall, X.GetSize().X, X.GetSize().Y, Sim.solidTop(C.Y, 1e4, -C.X), Hit >= 0 ? TEXT("被擋下") : TEXT("沒有被擋"), FMath::Abs(At.x - C.Y));
		const auto Slot = [&](const char* Name) { for (const DesRegion& R : D.regions) if (R.name.rfind(Name, 0) == 0) return R.slot; return -1; };
		Aim[0] = D.citySlot(Best); Aim[1] = Slot("danjiang"); Aim[2] = Lovers; for (const int32 S : Aim) if (const auto* Q = S >= 0 ? Read.slotAt(S) : nullptr) D.damage(S, 1e5, Q->x, Q->y, Q->z, 1.5);
		// 隧道中段：山在頭上，但是撞得到的面要是隧道的路面
		const auto& P = M3_TUNNEL(); const Vector3 &A0 = P[P.size() / 2 - 1], &A1 = P[P.size() / 2]; Vector3 Mid; Mid.addVectors(A0, A1).multiplyScalar(.5); UE_LOG(LogTemp, Display, TEXT("第三關測試：隧道中段地面 %.1f m、隧道 %.1f m、撞得到的面 %.1f m，%s"), terrainHeight(Mid.x, Mid.z), Mid.y, Sim.solidTop(Mid.x, Mid.y, Mid.z), m3TunnelInside(Mid) ? TEXT("算在隧道裡") : TEXT("不算在隧道裡"));
	}
	if (T >= 6 && T - Dt < 6) { Lover(TEXT("倒了以後")); Span(TEXT("倒了以後")); }
	if (T >= 6 && T - Dt < 6) for (const int32 S : Aim) { const auto* Q = S >= 0 ? Read.slotAt(S) : nullptr; UE_LOG(LogTemp, Display, TEXT("第三關測試：槽 %d%s"), S, Q ? *FString::Printf(TEXT(" 倒了 %.0f%%、燒黑 %d、撞得到的面 %.1f m"), Q->k * 100, Q->scorch, Sim.solidTop(Q->x, 1e4, Q->z)) : TEXT(" 找不到")); }
}
