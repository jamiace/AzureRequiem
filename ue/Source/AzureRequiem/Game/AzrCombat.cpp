#include "Game/AzrCombat.h"

#include "AzrBoom.h"
#include "AzrPrewarm.h"
#include "Engine/World.h"
#include "Flight/AzrCameraCore.h"
#include "Game/AzrArms.h"
#include "HAL/PlatformTime.h"
#include "Sim/AzrTerrain.h"

using namespace azr::sim;

namespace
{
azrw::fx::P3 P(const Vector3& V) { return {-V.z, V.x, V.y}; }      // 網頁座標（東、上、南）→ 特效座標（北、東、上），公尺
FVector D(const Vector3& V) { return FVector(-V.z, V.x, V.y); }
Vector3 Mix(const Vector3& A, const Vector3& B, double T) { Vector3 O(A); O.lerp(B, T); return O; }
}

void FAzrCombat::Init(UWorld* InWorld, AAzrBoom* InBoom, std::function<double(double, double)> GroundNE, azr::ChaseCamera* InCam, azr::RumbleMix* InShake)
{
	World = InWorld; Boom = InBoom; Cam = InCam; Shake = InShake; InitSimData();
	TERRAIN().height = [Land = MoveTemp(GroundNE)](double X, double Z) { return Land(-Z, X); };      // 飛彈、標靶、鎖定被山擋住，都看畫出來的這座山
	AAzrArms* A = World->SpawnActor<AAzrArms>(); if (A && !A->Build()) { UE_LOG(LogTemp, Warning, TEXT("找不到飛彈、標靶的模型（要先跑 build_arms.py），看不到彈體和靶，其他照常")); A->Destroy(); A = nullptr; } Arms = A;
}

void FAzrCombat::Reset(bool bRange)
{
	Range.Reset(); if (bRange && Sim && !bInRange) Saved = MoveTemp(Sim); bInRange = bRange; MissionRoster R = defaultRoster(); R.allies.resize(1); R.allies[0].aircraft = "F-14"; R.waves.clear(); R.settings.story = false; R.settings.freeFlight = true; R.settings.mission = "D01";
	Sim = MakeUnique<azr::sim::Sim>(R); Hud.Reset(); Keys = FKeys(); if (Boom.IsValid()) Boom->Sim.Clear();
	Sim->flyPlayer = [this](Aircraft& A, double) { if (Fly) A.state.fromCore(*Fly); };
	if (!bRange) return;
	// 打靶場：彈數無限、沒有冷卻（src/game/Range.ts 開頭的說明）
	Cheats& C = Sim->cheats; C.infMissiles = C.noMslCooldown = C.infFlares = C.noFlareCooldown = true; Sim->player->weapons->infiniteGun = true;
	Range = MakeUnique<RangeMode>(*Sim); for (RangeTarget* T : Range->targets) Sim->ground.push_back(T);
	Range->onExplosion = [this](const Vector3& At, double Size) { if (Boom.IsValid()) Boom->Sim.Explosion(P(At), Size); };
	Range->onSmoke = [this](const Vector3& At, double Size, double Dt, double K) { if (Boom.IsValid()) Boom->Sim.SmokeColumn(P(At), Size, Dt, K); };
	Hud.Toast("TARGET RANGE  打靶場");
}

void FAzrCombat::Leave()
{
	if (!Saved) { Reset(false); return; }
	Range.Reset(); Sim = MoveTemp(Saved); bInRange = false; Hud.Reset(); Keys = FKeys(); if (Boom.IsValid()) Boom->Sim.Clear();
}

bool FAzrCombat::Locked() const { return Sim && !Sim->player->weapons->locks.empty() && Sim->player->weapons->locks[0].locked; }
bool FAzrCombat::OnBigTarget() const { return Sim && Range && Range->targets.size() > 3 && Sim->player->target == Range->targets[3]; }
void FAzrCombat::Warm(const FVector& EyeCm, const FVector& Ahead) { Hud.BuildMap(); if (Arms.IsValid()) Arms->Warm(EyeCm, Ahead); }

void FAzrCombat::Press(const FKeys& K)
{
	Keys.bGun = K.bGun; Keys.bFireHeld = K.bFireHeld; Keys.bTrack = K.bTrack; Keys.bFire |= K.bFire; Keys.bFlare |= K.bFlare;
	if (K.bRadar) Hud.NextRadar();
	if (!Sim || !Sim->player->alive) return;
	if (K.bWeapon) { Sim->player->weapons->cycle(); Sim->retargetForWeapon(*Sim->player); }
	if (K.bTarget) Sim->cycleTarget(*Sim->player);
}

void FAzrCombat::Step(double Dt, const azr::AircraftState& Air, const azr::ControlInput& In, double Hull, bool bDead)
{
	if (!Sim) return; Aircraft& Me = *Sim->player; Fly = &Air; if (Sim->time == 0) { Me.state.fromCore(Air); Me.prevVel.copy(Me.vel()); }
	// 尾煙：畫的是上一步飛過的那一段，才不會跑到彈體前面
	if (Boom.IsValid())
	{
		for (Missile* M : Sim->missiles) if (M->prev.distanceToSquared(M->pos) > .01) Boom->Sim.MissileTrail(P(M->prev), P(M->pos), M->age < M->def->burnTime);
		for (Flare* F : Sim->flares) Boom->Sim.FlareGlow(P(F->pos));
	}
	Me.alive = !bDead; Me.hp = Me.maxHp * FMath::Max(Hull, 0.0); Me.input = In;
	Me.cmdGun = Keys.bGun && !bDead; Me.cmdFire = Keys.bFire; Me.cmdFireHeld = Keys.bFireHeld; Me.cmdFlare = Keys.bFlare; Keys.bFire = Keys.bFlare = false;      // 單次的只在第一步算
	Sim->step(Dt); if (Range) Range->update(Dt); Events();
}

void FAzrCombat::Events()
{
	const double Now = FPlatformTime::Seconds(); const Aircraft* Me = Sim->player; const auto Boomed = [this](const Vector3& At, double Size) { if (Boom.IsValid()) Boom->Sim.Explosion(P(At), Size); };
	for (const SimEvent& E : Sim->events)      // 對照 src/main.ts 的 dispatch() 和 GameView.ts 的 handleEvent()。聲音還沒接（導演 12-27：先把畫面搞定）
	{
		const std::string& T = E.type;
		if (T == "gun") { if (E.owner == Me) { Cam->AddShake(.03); Shake->Pulse(.16, .04, .05, false, Now); } }
		else if (T == "launch") { if (E.owner == Me) Shake->Pulse(.3, .3, .12, false, Now); }
		else if (T == "gunHit") { if (Boom.IsValid()) Boom->Sim.HitSpark(P(*E.pos)); }
		else if (T == "splash") { if (Boom.IsValid()) Boom->Sim.Splash(P(*E.pos)); }
		else if (T == "explosion") { Boomed(*E.pos, E.size.value_or(1) * (E.isMissile ? COMMON().boomMissile : COMMON().boomAircraft)); if (FVector::Dist(D(*E.pos), Eye) < 400) Cam->AddShake(.5); }
		else if (T == "destroyed")
		{
			Boomed(*E.pos, (E.victim && E.victim->ground ? 1.6 : 2.4) * COMMON().boomAircraft); if (E.killer == Me) Hud.Band("DESTROYED", true);
			if (const double Far = FVector::Dist(D(*E.pos), Eye); Far < 1500) Cam->AddShake(.7 * (1 - Far / 1500));
		}
		else if (T == "damage") { if (E.target == Me) { const bool bGun = E.cause == "GUN"; if (const auto L = HIT_ZONE_LABEL().find(E.part); L != HIT_ZONE_LABEL().end()) Hud.Toast("DAMAGE  " + L->second + (E.part == "cockpit" ? "  DIRECT HIT" : "")); Cam->AddShake(bGun ? .35 : 1.2); } }
		else if (T == "decoyed") { if (E.by == Me) Hud.Toast("熱焰彈誘開了來襲飛彈"); }
		else if (T == "noFire") { if (E.reason != "EMPTY" && E.reason != "RELOADING") Hud.Toast(E.reason, 1.6); }      // 沒彈、裝填中：網頁版只有聲音，兵裝清單的 --- 和百分比就看得出來
		else if (T == "railHit") { if (E.owner == Me) Hud.Band(E.target && E.target->alive ? "HIT" : "DESTROYED", true); }
		else if (T == "missileEnd" && E.missile && E.missile->owner == Me)
		{
			if (E.missile->outcome != "hit") Hud.Band("MISSED", false);
			else if (E.missile->target && E.missile->target->alive)
			{
				const std::string& Z = E.missile->hitPart; const auto L = HIT_ZONE_LABEL().find(Z); const auto M = HIT_ZONES().find(Z); const double K = Z == "prox" ? E.missile->proxMul : M != HIT_ZONES().end() ? M->second : 1;
				Hud.Band(Z == "cockpit" ? "DIRECT HIT" : "HIT  " + (L != HIT_ZONE_LABEL().end() ? L->second : std::string()) + " " + std::to_string(FMath::FloorToInt(K * 100 + .5)) + "%", true);
			}
		}
	}
	Sim->events.clear();
}

void FAzrCombat::Draw(double Frac, const FVector& EyeM)
{
	Eye = EyeM; if (!Sim || !Boom.IsValid()) return; azrw::fx::Sim& X = Boom->Sim; X.tracers.clear(); X.jets.clear(); X.lamps.clear();
	const double Back = (Frac - 1) / 60;      // 畫的是前一步和這一步之間
	// 曳光彈（Effects.ts setTracers）：光條長 .06 秒的距離；剛出砲口的，尾端留在砲口
	const int32 N = FMath::Min(int32(Sim->bullets.size()), 600); double Best = 4e6; int32 Near = -1; TArray<FVector> At; At.Reserve(N);
	for (int32 I = 0; I < N; I++)
	{
		const Bullet& B = Sim->bullets[I]; const FVector H = D(Mix(B.prev, B.pos, Frac)), V = D(B.vel); constexpr double L = .06; const double Age = B.age + Back; FVector Tail = V * L; if (Age < L * 1.2 && B.owner) if (const FVector S = (V - D(B.owner->vel())) * FMath::Max(0.0, Age) * .95; S.SizeSquared() < Tail.SizeSquared()) Tail = S;
		X.tracers.push_back({{H.X, H.Y, H.Z}, {H.X - Tail.X, H.Y - Tail.Y, H.Z - Tail.Z}}); At.Add(H); if (const double Q = FVector::DistSquared(H, EyeM); Q < Best) { Best = Q; Near = I; }
	}
	if (Near >= 0) { FVector Sum(0); int32 C = 0; for (const FVector& H : At) if (FVector::DistSquared(H, At[Near]) < 90000) { Sum += H; C++; } Sum /= C; azrw::fx::Sim::Lamp L; L.p = {Sum.X, Sum.Y, Sum.Z}; L.g = .761f; L.b = .478f; L.cd = 2e5 * FMath::Min(1.0, C / 12.0); X.lamps.push_back(L); }
	// 飛彈：彈體、火箭尾焰、最近兩枚照亮四周
	TArray<FTransform> Shots; struct FBurn { double D; FVector P; }; TArray<FBurn> Burn;
	for (const Missile* M : Sim->missiles)
	{
		const FVector O = D(Mix(M->prev, M->pos, Frac)), F = D(M->dir); Shots.Add(FTransform(FRotationMatrix::MakeFromX(F).ToQuat(), O * 100));
		if (M->age >= M->def->burnTime) continue;
		const FVector T = O - F * 1.5; X.jets.push_back({{T.X, T.Y, T.Z}, {-F.X, -F.Y, -F.Z}, .12, FMath::FRandRange(.85, 1.15)}); Burn.Add({FVector::DistSquared(O, EyeM), O - F * 3});
	}
	Burn.Sort([](const FBurn& A, const FBurn& B) { return A.D < B.D; });
	for (int32 I = 0; I < FMath::Min(2, Burn.Num()); I++) { azrw::fx::Sim::Lamp L; L.p = {Burn[I].P.X, Burn[I].P.Y, Burn[I].P.Z}; L.g = .439f; L.b = .188f; L.cd = 2400; L.range = 140; L.ground = true; X.lamps.push_back(L); }
	if (!Arms.IsValid()) return;
	Arms->Missiles(Shots); TArray<FTransform> Boards;
	if (Range) for (const RangeTarget* T : Range->targets) Boards.Add(FTransform(FRotator(-FMath::RadiansToDegrees(T->angle), 0, 0), D(T->foot) * 100, FVector(T->scale)));
	Arms->Boards(Boards);
}

void FAzrCombat::DrawHud(azr::HudList& Out, const azr::AircraftState& Now, const azr::HudView& View, double Dt) { if (Sim) Hud.Build(Out, *Sim, Range.Get(), Now, View, Dt); }
void FAzrCombat::ViewDir(const azr::V3& V) { if (Sim) Sim->viewDir = Vector3(V.x, V.y, V.z); }
const azr::V3* FAzrCombat::TrackPoint() { const Aircraft* T = Sim ? Sim->player->target : nullptr; if (!T || !T->active()) return nullptr; Track = azr::V3(T->pos().x, T->pos().y, T->pos().z); return &Track; }

FString FAzrCombat::Report() const
{
	if (!Sim) return FString(); const Aircraft& Me = *Sim->player; const WeaponSlot* W = Me.weapons->current(); const LockState* L = Me.weapons->locks.empty() ? nullptr : &Me.weapons->locks[0]; const auto S = [](const std::string& V) { return FString(UTF8_TO_TCHAR(V.c_str())); };
	return FString::Printf(TEXT("兵裝 %s、目標 %s（%.0f m）、鎖定 %.0f%%%s、空中飛彈 %d 枚、砲彈 %d 發、開砲 %.0f 發中 %.0f、飛彈 %.0f 枚中 %.0f、標靶命中 %d、熱焰彈放 %.0f 次"), W ? *S(W->def->name) : TEXT("無"), Me.target ? *S(Me.target->def->shortName) : TEXT("無"), Me.target ? Me.target->pos().distanceTo(Me.pos()) : 0.0, L ? L->progress * 100 : 0.0, L && L->locked ? TEXT("（鎖定）") : TEXT(""), int32(Sim->missiles.size()), int32(Sim->bullets.size()), Me.stats.gunFired, Me.stats.gunHits, Me.stats.mslFired, Me.stats.mslHits, Range ? Range->totalHits : 0, double(Me.stats.flaresUsed));
}
