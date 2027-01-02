#include "Game/AzrCombat.h"

#include "AzrBoom.h"
#include "AzrCpuParts.h"
#include "AzrF14.h"
#include "AzrPlanes.h"
#include "AzrPlasmaFx.h"
#include "AzrPrewarm.h"
#include "Ui/SAzrMenu.h"
#include "AzrWeatherDirector.h"
#include "Engine/World.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "Flight/AzrCameraCore.h"
#include "Game/AzrArms.h"
#include "Game/AzrFlightSound.h"
#include "Game/AzrGroundUnits.h"
#include "Game/AzrJetBridge.h"
#include "Game/AzrTestPilot.h"
#include "HAL/PlatformTime.h"
#include "Sim/AzrDestruct.h"
#include "Sim/AzrAIController.h"
#include "Sim/AzrDirector.h"
#include "Sim/AzrHudRange.h"
#include "Sim/AzrMissionScript.h"
#include "Sim/AzrTerrain.h"

using namespace azr::sim;

namespace
{
azrw::fx::P3 P(const Vector3& V) { return {-V.z, V.x, V.y}; }      // 網頁座標（東、上、南）→ 特效座標（北、東、上），公尺
FVector D(const Vector3& V) { return FVector(-V.z, V.x, V.y); }
Vector3 Mix(const Vector3& A, const Vector3& B, double T) { Vector3 O(A); O.lerp(B, T); return O; }
azrw::plane::PlaneState Pose(const Aircraft& A) { azr::AircraftState S; A.state.toCore(S); return azrjet::ToPlane(S); }      // High-G 多抬的角度在 ToPlane 裡加
FQuat Facing(const azrw::plane::PlaneState& S) { return FRotationMatrix::MakeFromXZ(FVector(S.fwd.x, S.fwd.y, S.fwd.z), FVector(S.up.x, S.up.y, S.up.z)).ToQuat(); }
/** 打在建築上（bldSmoke.ts bldAt）：12 m 內有比地面高 4 m 以上的屋頂，而且不高於屋頂 15 m。這種爆炸的煙是灰的 */
bool OnBuilding(const Vector3& At)
{
	for (const auto& [X, Z] : {std::pair{0., 0.}, {12., 0.}, {-12., 0.}, {0., 12.}, {0., -12.}}) { const double Top = terrainHeight(At.x + X, At.z + Z), Gnd = groundHeight(At.x + X, At.z + Z); if (Top > Gnd + 4 && At.y <= Top + 15 && At.y >= Gnd - 5) return true; } return false;
}
FString Kind(const Aircraft& A) { return FString(UTF8_TO_TCHAR(A.def->id.c_str())); }
}

static TAutoConsoleVariable<float> CVarFaceBeam(TEXT("azr.AnzuFaceBeam"), 0.f, TEXT("測試拍攝用：azr.AnzuFace 時，充能到開火後機頭轉去看光束上離 ANZU 幾公尺的地方（0＝不轉）"));
static TAutoConsoleVariable<float> CVarFaceLow(TEXT("azr.AnzuFaceLow"), -1.f, TEXT("測試拍攝用：azr.AnzuFace 時比 ANZU 低幾成（乘上跟的距離；0＝一樣高，負的＝照平常 .09）"));
static FAutoConsoleVariable CVarFace(TEXT("azr.AnzuFace"), 0, TEXT("測試拍攝用：代飛時跟在 ANZU 後下方幾公尺，平行飛（0＝不管，負的＝在它後上方）"));
static FAutoConsoleVariable CVarCrashCam(TEXT("azr.CrashCam"), 1, TEXT("ANZU 墜機的鏡頭：1＝新的運鏡加震動【提案】，0＝網頁版"));
bool FAzrCombat::WebCrashCam() { return CVarCrashCam->GetInt() == 0; }
void FAzrCombat::Init(UWorld* InWorld, AAzrBoom* InBoom, std::function<double(double, double)> GroundNE, azr::ChaseCamera* InCam, azr::RumbleMix* InShake, AAzrF14* Jet)
{
	World = InWorld; Boom = InBoom; Cam = InCam; Shake = InShake; InitSimData(); AircraftRegistry::unlockAll() = true;      /* 四架蘇愷也能選：網頁版要開「全機體解鎖」，這裡直接給（導演 1/2「把其他飛機都導入進來」） */ OwnJet = Jet; LoadStory();
	TERRAIN().height = [Land = MoveTemp(GroundNE)](double X, double Z) { return Land(-Z, X); };      // 飛彈、標靶、鎖定被山擋住，都看畫出來的這座山
	AAzrArms* A = World->SpawnActor<AAzrArms>(); if (A && !A->Build()) { UE_LOG(LogTemp, Warning, TEXT("找不到飛彈、標靶的模型（要先跑 build_arms.py），看不到彈體和靶，其他照常")); A->Destroy(); A = nullptr; } Arms = A;
	AAzrPlanes* Q = World->SpawnActor<AAzrPlanes>(); if (Q && !Q->Build(Jet)) { UE_LOG(LogTemp, Warning, TEXT("找不到敵機的模型（要先跑 build_planes.py），空戰看不到飛機，其他照常")); Q->Destroy(); Q = nullptr; } Sky = Q;
	AAzrPlasmaFx* Pl = Q ? World->SpawnActor<AAzrPlasmaFx>() : nullptr; if (Pl && !Pl->Build()) { UE_LOG(LogTemp, Warning, TEXT("找不到暴君電漿匿蹤的材質（要先跑 build_plasma.py），看不到那層光，規則照常")); Pl->Destroy(); Pl = nullptr; } Plasma = Pl;
	Anzu.Init(World, InBoom, Jet ? Jet->Env() : nullptr); Hastur.Init(World, InBoom, Q);
	AAzrGroundUnits* Forts = World->SpawnActor<AAzrGroundUnits>(); if (Forts && !Forts->Build(Jet ? Jet->Env() : nullptr)) { UE_LOG(LogTemp, Warning, TEXT("找不到防空砲、飛彈車、艦艇的模型（要先跑 build_ground_units.py），島上防空先不放")); Forts->Destroy(); Forts = nullptr; } Units = Forts;
	if (Q)      // 每一波要幾架先做好，進場那一下才不會卡；多兩架給還在往下掉的
	{
		const MissionRoster R = defaultRoster(); std::map<std::string, int> Most; if (R.allies.size() > 1) for (size_t I = 1; I < R.allies.size() && I < 4; I++) Most[R.allies[I].aircraft]++;
		std::map<std::string, int> Foes; for (const WaveDef& W : R.waves) { std::map<std::string, int> C; for (const UnitLoadout& U : W.units) C[U.aircraft]++; for (const auto& K : C) Foes[K.first] = std::max(Foes[K.first], K.second); }
		for (const auto& K : Foes) Most[K.first] += K.second + 2; for (const auto& K : Most) if (!Q->Reserve(UTF8_TO_TCHAR(K.first.c_str()), K.second)) UE_LOG(LogTemp, Warning, TEXT("沒有這種飛機的模型：%s"), UTF8_TO_TCHAR(K.first.c_str()));
	}
}

/** 任務腳本、台詞表、語音包。少了腳本就只有一波波敵機，沒有劇情 */
void FAzrCombat::LoadStory()
{
	if (MissionStore::loaded()) return; Talker.Load(); FString Script, Lines; const FString Dir = FPaths::Combine(FPaths::ProjectContentDir(), TEXT("AzrWeather/Story"));
	if (!FFileHelper::LoadFileToString(Script, *(Dir / TEXT("mission-script.json"))) || !FFileHelper::LoadFileToString(Lines, *(Dir / TEXT("radio-lines.json")))) { UE_LOG(LogTemp, Error, TEXT("找不到任務腳本 %s，這次沒有劇情"), *Dir); return; }
	{
		TSet<TCHAR> Seen; const FString Extra = TEXT("》』【】串仰俯元削卡噴因均存官尺扳抬掃插搖撞擬攝敏昏晴暗朗材柱橘殘沿浪滾濃煞牙盯祖素緒縮繪脈船花蔽薄藍製譯迫遮鍵陰雨霧靈靶驗骸鳥＝");      // 程式裡自己寫的中文
		for (const FString& S : {Lines, Script, Extra}) for (const TCHAR C : S) if (C >= 0x2E80 && !Seen.Contains(C)) { Seen.Add(C); StoryChars.AppendChar(C); }
	}
	try { MissionStore::loadFrom(azr::json::parse(TCHAR_TO_UTF8(*Script)), azr::json::parse(TCHAR_TO_UTF8(*Lines))); } catch (const std::exception& E) { UE_LOG(LogTemp, Error, TEXT("任務腳本讀不懂：%s"), UTF8_TO_TCHAR(E.what())); }
}

static TAutoConsoleVariable<float> CVarTestAlt(TEXT("azr.TestTyrantAlt"), 0.f, TEXT("測試用，配 -AzrTestTyrant：暴君從多高（公尺）進場；0＝照任務"));
void FAzrCombat::Reset(EAzrFight InMode)
{
	const bool bRange = InMode == EAzrFight::Range, bBattle = InMode == EAzrFight::Battle; Range.Reset(); if (Radio && !(bRange && Sim && Mode != InMode)) Radio->reset(); if (bRange && Sim && Mode != InMode) { if (Radio) Radio->setPaused(true); Saved = MoveTemp(Sim); SavedRadio = MoveTemp(Radio); SavedEnd = EndSeq; SavedTune = Tune; SavedMode = Mode; } else if (!bRange) { SavedRadio.Reset(); Saved.Reset(); } Radio.Reset(); Mode = InMode;
	BeamHitAt = -1e9; SparkHits.Reset(); EndSeq = FEnd(); CineCam.Reset(); bTook = bRepair = bPage = bMoved = false; SupplyAt = -1; TuneFade = 0; Talker.stop(); if (Units.IsValid()) { if (Saved) Units->Stash(); else Units->Clear(); }      // 舊的 Sim 下面就要刪，先放手
	// 空戰的名單就是網頁版預設的（data/default-roster.json）：三架僚機、每波的機種和人數都照它，只有自己換成選的那架。劇情照 mission-script.json
	MissionRoster R = defaultRoster(); R.allies[0].aircraft = TCHAR_TO_UTF8(*Plan.Aircraft); Rearm(R.allies[0]); if (!bBattle) { R.allies.resize(1); R.waves.clear(); } else if (int32 Few = 0; FParse::Value(FCommandLine::Get(), TEXT("AzrWaves="), Few) && Few > 0 && Few < int32(R.waves.size())) R.waves.resize(Few);      // 測試用：只打前幾波
	 static const bool bNoStory = FParse::Param(FCommandLine::Get(), TEXT("AzrNoStory")); R.settings.story = bBattle && MissionStore::loaded() && !bNoStory && Plan.bStory; R.settings.groundDefenses = bBattle && Units.IsValid();      // -AzrNoStory：測試用。島上防空照網頁版空戰才有；缺模型就不放，不然會被看不見的東西打
	 Plan.Into(R.settings); R.settings.freeFlight = !bBattle;
	 if (bBattle && R.settings.mission == "D02") { const size_t Few = R.waves.size(); R.waves = mission2Waves(); if (Few < R.waves.size()) R.waves.resize(Few); R.settings.altitude = jsRound(20000 * .3048); }      // 第二關自己的兩波護航機和高度（網頁版 Screens.ts fixMission）
	 if (bBattle && R.settings.mission == "D01") { R.settings.takeoffAlt = 10000 * .3048; R.settings.waveAlt = {10000 * .3048, 12000 * .3048}; }      // 第一關：玩家和隊友 10,000 呎起飛（導演 2027-01-02 03:27），敵機「第一波 10000ft／第二波 12000ft」（03:31），地獄犬不變
	 if (static const bool bTy = FParse::Param(FCommandLine::Get(), TEXT("AzrTestTyrant")); bTy && bBattle && R.settings.mission != "D02" && R.settings.mission != "D03")      // 測試用：第一關只打暴君一架，他一進場就是解放狀態
	 { std::vector<WaveDef> W; for (WaveDef Q : R.waves) { std::vector<UnitLoadout> U; for (const UnitLoadout& X : Q.units) if (X.pilot == "TYRANT") U.push_back(X); if (!U.empty()) { Q.units = U; W.push_back(Q); } } R.waves = W; if (const float Alt = CVarTestAlt.GetValueOnGameThread(); Alt > 0) R.settings.altitude = Alt; }
	 Wrecks.Reset(); Paths.Reset(); Passed.Reset(); HitStop = 0; Anzu.Reset();
	if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(World)) Dir->ClearCloudNukes();
	if (R.settings.mission == "D03") Stage3.Open(World); else Stage3.Close();      // 要在建 Sim 之前：艦艇、防空的高度當場就讀
	Sim = MakeUnique<azr::sim::Sim>(R); Tester = MakeShared<TestPilot>(); Sim->empLate = true; if (Sim->m3) Sim->m3->keepAbove = Sim->m3->stepOnce = true; Hastur.Reset(*Sim); bHasturJump = false; if (Sim->s2 && Sky.IsValid()) for (const auto& K : {std::pair<const TCHAR*, int32>{TEXT("UAV"), 22}, {TEXT("SF37"), 1}, {TEXT("Su-30"), 6}, {TEXT("Su-35"), 6}}) if (!Sky->Reserve(K.first, K.second)) UE_LOG(LogTemp, Warning, TEXT("沒有這種飛機的模型：%s"), K.first);      // 第二關的無人機、RAVEN 1 和自己那兩波護航機：開場先做好（多兩架給還在往下掉的）
	bAnzuJump = false; AnzuPut = 0; NukeQuake = 0; Hud.Reset(); Keys = FKeys(); if (Boom.IsValid()) Boom->Sim.Clear();
	Sim->flyPlayer = [this](Aircraft& A, double) { if (Fly) A.state.fromCore(*Fly); }; if (bBattle && MissionStore::loaded()) { Radio = MakeUnique<azr::sim::Radio>(RadioSet); Radio->audio = Talker.HasPack() ? &Talker : nullptr; }
	if (Units.IsValid()) Units->Begin(*Sim); if (!bRange) { ApplyCheats(); Tune.Reset(); return; }
	Sim->player->weapons->infiniteGun = true; Range = MakeUnique<RangeMode>(*Sim); ApplyCheats(); for (RangeTarget* T : Range->targets) Sim->ground.push_back(T);
	Range->onExplosion = [this](const Vector3& At, double Size) { if (Boom.IsValid()) Boom->Sim.Explosion(P(At), Size); };
	Range->onSmoke = [this](const Vector3& At, double Size, double Dt, double K) { if (Boom.IsValid()) Boom->Sim.SmokeColumn(P(At), Size, Dt, K); };
	Hud.Toast("TARGET RANGE  打靶場");
}

// 導演 12-28 定案的名單：機槍到核彈。後來加的 26 款（data/special-weapons.json）不放
static TArray<FString> Choices(int32 Slot, const FString& Plane)      // 這架能帶的、順序照網頁版 aircraft.ts 的 standardMissiles、specialWeaponSlots
{
	static const TArray<FString> Made = {TEXT("MSL"), TEXT("MSL_HS"), TEXT("4AAM"), TEXT("HVAA"), TEXT("QAAM"), TEXT("SAAM"), TEXT("EML"), TEXT("TLS"), TEXT("MPBM"), TEXT("NUKE")};
	const AircraftDefinition& D = AircraftRegistry::get(TCHAR_TO_UTF8(*Plane)); TArray<FString> C; for (const std::string& Id : Slot ? D.specialWeaponSlots.allowed : D.standardMissiles.allowed) if (const FString N = UTF8_TO_TCHAR(Id.c_str()); Made.Contains(N)) C.Add(N);
	if (Slot) C.Add(FString()); return C;
}
TArray<FString> FAzrCombat::Offer(int32 Slot, const FString& Plane) { TArray<FString> C = Choices(Slot, Plane); if (C.Remove(FString())) C.Insert(FString(), 0); return C; }
FString FAzrCombat::Arm(const FString (&Names)[3], int32 Slot, int32 Dir, const FString& Plane)
{
	const TArray<FString> C = Choices(Slot, Plane); int32 I = C.IndexOfByKey(Names[Slot]); if (I == INDEX_NONE) { if (Slot == 1 && Names[2] != TEXT("QAAM")) return TEXT("QAAM"); for (const FString& N : C) if (!Slot || N != Names[3 - Slot]) return N; return C[0]; }      // 這架不能帶的（例如 Su-47 沒有 4AAM）：換成第一種另一格沒用到的 if (!Dir) return C[I];
	do I = (I + Dir + C.Num()) % C.Num(); while (Slot && !C[I].IsEmpty() && C[I] == Names[3 - Slot]); return C[I];      // 兩格特殊兵裝不能一樣
}
void FAzrCombat::Rearm(UnitLoadout& L) const { const auto S = [](const FString& V) { return std::string(TCHAR_TO_UTF8(*V)); }; L.std = S(Load[0]); L.sp1 = S(Load[1]); L.sp2 = S(Load[2]);
#if !UE_BUILD_SHIPPING
	if (FString T; FParse::Value(FCommandLine::Get(), TEXT("AzrTestArms="), T)) { FString A, B; T.Split(TEXT("+"), &A, &B); L.sp1 = S(A); L.sp2 = S(B); }      // 測試用：帶哪兩種特殊兵裝，例 TLS+QAAM
#endif
}
void FAzrCombat::Carry(const FString (&Names)[3])
{
	bool bSame = true; for (int32 I = 0; I < 3; I++) { bSame &= Load[I] == Names[I]; Load[I] = Names[I]; } if (bSame || !Sim || InBattle()) return;
	Aircraft& Me = *Sim->player; const bool bEndless = Me.weapons->infiniteGun; Rearm(Me.loadout); Me.weapons = std::make_unique<WeaponSystem>(&Me, Me.loadout); Me.weapons->infiniteGun = bEndless; Sim->retargetForWeapon(Me);
}

void FAzrCombat::ApplyCheats()
{
	if (!Sim) return; Cheats& C = Sim->cheats; C = Cheat; static const bool bGod = FParse::Param(FCommandLine::Get(), TEXT("AzrGod")); C.noDamage |= bGod; static const bool bAll = FParse::Param(FCommandLine::Get(), TEXT("AzrCheatAll")); if (bAll) { C.noDamage = C.noMslCooldown = C.infMissiles = C.infFlares = C.noFlareCooldown = C.autoGun = true; C.lockMul = FMath::Max(C.lockMul, 2.0); C.mslSpeedMul = FMath::Max(C.mslSpeedMul, 1.5); }      // -AzrCheatAll 測試用：同作弊頁的「戰鬥輔助全開」，飛彈一直射、煙最多。-AzrGod 測試用：打不死，才測得到打贏的結尾
	if (Range) C.infMissiles = C.noMslCooldown = C.infFlares = C.noFlareCooldown = true;      // 打靶場：彈數無限、沒有冷卻（src/game/Range.ts 開頭的說明）
	Sim->applyPlayerPerf();
}

void FAzrCombat::Leave()
{
	if (!Saved) { Reset(EAzrFight::Free); return; }
	Range.Reset(); Radio.Reset(); Sim = MoveTemp(Saved); Radio = MoveTemp(SavedRadio); EndSeq = SavedEnd; if (Radio) Radio->setPaused(false); Tune = SavedTune; Mode = SavedMode; ApplyCheats(); if (Units.IsValid()) Units->Resume(); Wrecks.Reset(); Paths.Reset(); Hud.Reset(); Keys = FKeys(); if (Boom.IsValid()) Boom->Sim.Clear();
}

azr::sim::RangeMode::Spawn FAzrCombat::Spawn() const
{
	if (Range) return Range->spawn(); const FlightState& S = Sim->player->state; return {S.pos, FMath::RadiansToDegrees(FMath::Atan2(S.fwd.x, -S.fwd.z)), 0};      // 空戰：網頁版的出擊點（Sim 的建構式放好的）
}

bool FAzrCombat::Locked() const { return Sim && !Sim->player->weapons->locks.empty() && Sim->player->weapons->locks[0].locked; }
bool FAzrCombat::OnBigTarget() const { return Sim && Range && Range->targets.size() > 3 && Sim->player->target == Range->targets[3]; }
bool FAzrCombat::TestLook(FVector& EyeM, FRotator& Rot) const { return Sim && Units.IsValid() && Units->TestLook(EyeM, Rot); }
FString FAzrCombat::Forts() const { return Units.IsValid() ? Units->Report() : TEXT("沒有地面單位的模型"); }
bool FAzrCombat::StockPlasma(bool bWant) { return Plasma.IsValid() && Plasma->Stock(bWant); }
// 讀取時飛機照樣往前飛、鏡頭跟著動，擺在鏡頭前面的東西就每一格都在動，「不動」那種深度著色器一直沒用到，起飛後才第一次拿出來（12-31 遊戲電腦）。所以鏡頭位置兩格才更新一次：單數格所有預熱的東西都停在原地
void FAzrCombat::Warm(const FVector& EyeNow, const FVector& AheadNow) { static FVector EyeCm = EyeNow, Ahead = AheadNow; if (GFrameCounter % 2 == 0) { EyeCm = EyeNow; Ahead = AheadNow; } Hud.BuildMap(); if (Arms.IsValid()) Arms->Warm(EyeCm, Ahead); if (Sky.IsValid()) Sky->Warm(EyeCm, Ahead); if (Plasma.IsValid()) Plasma->Warm(EyeCm, Ahead); if (Units.IsValid()) Units->Warm(EyeCm, Ahead); Anzu.Warm(EyeCm, Ahead, White()); Hastur.Warm(EyeCm, Ahead); }

void FAzrCombat::Press(const FKeys& K)
{
	Keys.bGun = K.bGun; Keys.bFireHeld = K.bFireHeld; Keys.bTrack = K.bTrack; Keys.bFire |= K.bFire; Keys.bFlare |= K.bFlare;
	if (K.bRadar) Hud.NextRadar();
	if (!Sim || !Sim->player->alive) return;
	if (K.bWeapon) { Sim->player->weapons->cycle(); Sim->retargetForWeapon(*Sim->player); const WeaponSlot* W = Sim->player->weapons->current(); Say(W && W->kind == "std" ? azrsnd::Play::Select2 : azrsnd::Play::SelectSp); if (AIController* Ai = Sim->player->ai.get()) Ai->manualWeapon = Sim->player->weapons->selected; }
	if (K.bTarget) { Sim->cycleTarget(*Sim->player); if (Auto()) Sim->player->ai->manualTarget = Sim->player->target; }
	if (Auto() && (K.bGun || K.bFire || K.bFireHeld || K.bFlare || K.bWeapon || K.bTarget || K.bRadar || K.Order)) Sim->player->ai->manualAt = Sim->time;
	if (K.Order && InBattle()) { if (K.Order == 'R') Sim->toggleWingSpecial(); else Sim->commandWingmen(K.Order == 'U' ? "attack" : K.Order == 'D' ? "cover" : "free"); }      // main.ts:1922
}

bool FAzrCombat::CleanShot() { static const bool bOn = FParse::Param(FCommandLine::Get(), TEXT("AzrTestClean")); return bOn; }

void FAzrCombat::Step(double Dt, azr::AircraftState& Air, const azr::ControlInput& In, double Hull, bool bDead)
{
	if (!Sim) return; Aircraft& Me = *Sim->player; Fly = &Air; if (Sim->time == 0) { Me.state.fromCore(Air); Me.prevVel.copy(Me.vel()); if (InBattle()) Sim->formUpWingmen(); }
	const bool bCine = InCine(); if (bCine) Keys = FKeys();      // 演出中不開火（main.ts:1872）；飛彈、熱焰彈暫停，不重複噴同一段尾煙
	const bool bStopAll = Sim->cheats.freezeAll, bStill = bCine || bStopAll;      // 作弊「停止所有物件」：飛彈、砲彈停在空中，煙也不再冒
	// 接近時機砲自動開火（main.ts:1899）：準星壓在選定的目標上、進了射程
	const bool bAutoGun = Cheat.autoGun && !bCine && Me.target && Me.target->active() && !Me.target->plasmaOn() && Me.gunAim.target == Me.target && Me.gunAim.on && Sim->time - Me.gunAim.t < .25 && Me.target->pos().distanceTo(Me.pos()) < GUN().range;
	// 尾煙：畫的是上一步飛過的那一段，才不會跑到彈體前面
	if (Boom.IsValid() && !CleanShot())
	{
		if (!bStill) for (Missile* M : Sim->missiles) if (M->prev.distanceToSquared(M->pos) > .01) Boom->Sim.MissileTrail(P(M->prev), P(M->pos), M->age < M->def->burnTime);
		if (!bStill) for (Flare* F : Sim->flares) Boom->Sim.FlareGlow(P(F->pos));
		if (!bStopAll) for (const Slug& S : Sim->slugs) Boom->Sim.SlugTrail(P(S.pos), P(S.vel), Dt);
		int32 I = 0; for (const Aircraft* A : Sim->aircraft) if (const auto& L = A->weapons->laser; L.on && A->active()) Boom->Sim.BeamStep(I++, Beam(*A), L.surf == "air" ? azrw::fx::Sim::Air : L.surf == "ground" ? azrw::fx::Sim::Ground : L.surf == "sea" ? azrw::fx::Sim::Sea : azrw::fx::Sim::None, Dt);
	}
	if (bDead && Me.alive && InBattle()) { Sim->godMode = false; Sim->destroy(Me, nullptr, "墜毀"); }      // 撞地是外面判的，這裡讓敵我雙方都知道
	Me.alive = !bDead; Me.hp = Me.maxHp * FMath::Max(Hull, 0.0); if (!Auto()) Me.input = In;
	if (!Auto()) { Me.cmdGun = (Keys.bGun || bAutoGun) && !bDead; Me.cmdFire = Keys.bFire; Me.cmdFireHeld = Keys.bFireHeld; Me.cmdFlare = Keys.bFlare; }
	else
	{
		const azr::ControlInput& F = Mine; constexpr double Dead = .05; const auto Pushed = [](double V) { return FMath::Abs(V) > Dead; };
		if (Pushed(F.pitch) || Pushed(F.roll) || Pushed(F.yaw) || F.throttle > Dead || F.brake > Dead || F.highG || F.psm || F.autoLevel || Keys.bGun || Keys.bFireHeld) Me.ai->manualAt = Sim->time;
		Sim->playerManual = [this, F, K = Keys, Pushed, bAutoGun](Aircraft& A)
		{
			azr::ControlInput& Q = A.input; if (Pushed(F.pitch)) Q.pitch = F.pitch; if (Pushed(F.roll)) Q.roll = F.roll; if (Pushed(F.yaw)) Q.yaw = F.yaw;
			if (F.throttle > Dead || F.brake > Dead) { Q.throttle = F.throttle; Q.brake = F.brake; }
			Q.highG |= F.highG; Q.psm |= F.psm; Q.autoLevel |= F.autoLevel; A.cmdGun |= K.bGun || bAutoGun; A.cmdFire |= K.bFire; A.cmdFireHeld = K.bFireHeld; A.cmdFlare |= K.bFlare;
#if !UE_BUILD_SHIPPING
			if (Sim->time < GrazeHold.Z && Sim->time > GrazeHold.Z - 41)      // 直直飛：只固定方向和速度，位置照樣自己往前，不搬
			{ auto& P = A.state; Q = azr::ControlInput(); Q.throttle = .5; A.cmdFire = A.cmdFireHeld = A.cmdGun = A.cmdFlare = false; P.setHeading(FMath::Fmod(GrazeHold.X + 360, 360), GrazeHold.Y); P.speed = 235; P.vel.copy(P.fwd).multiplyScalar(235); P.pitchRate = P.rollRate = P.yawRate = 0; } else
			if (CVarFace->GetInt() != 0 && Tester && Sim->s2) Tester->Face(*Sim, A, CVarFace->GetInt(), CVarFaceLow.GetValueOnGameThread(), CVarFaceBeam.GetValueOnGameThread()); else
			if (static const bool bHuman = FParse::Param(FCommandLine::Get(), TEXT("AzrHuman")); bHuman && Tester) { Tester->Step(*Sim, A); static double Said = 0; if (FMath::Abs(Sim->time - Said) > 15) { Said = Sim->time; UE_LOG(LogTemp, Display, TEXT("測試代飛：%.0f 秒 %s，機體 %.0f"), Sim->time, UTF8_TO_TCHAR(Tester->note.c_str()), A.hp); } }
#endif
		};
	}
	Keys.bFire = Keys.bFlare = false;      // 單次的只在第一步算
	static const double TestNuke = [] { double V = -1; FParse::Value(FCommandLine::Get(), TEXT("AzrTestNuke="), V); return V; }();
	static const double TestNukeM = [] { double V = 9; FParse::Value(FCommandLine::Get(), TEXT("AzrTestNukeKm="), V); return V * 1000; }();
	if (TestNuke >= 0 && Sim->time >= TestNuke && Sim->time - Dt < TestNuke) { const Vector3& At = Me.pos(); static const double Side = [] { double V = 0; FParse::Value(FCommandLine::Get(), TEXT("AzrTestNukeDeg="), V); return FMath::DegreesToRadians(V); }(); const Vector3 F0 = Me.state.fwd, F(F0.x * FMath::Cos(Side) - F0.z * FMath::Sin(Side), 0, F0.x * FMath::Sin(Side) + F0.z * FMath::Cos(Side)); Sim->nukeStrike(Vector3(At.x + F.x * TestNukeM, 1500, At.z + F.z * TestNukeM), Me, *WEAPONS("NUKE")); }      // 測試用：空戰或打靶場第幾秒在前方 9 公里（-AzrTestNukeDeg＝往右偏幾度）引爆一顆核彈
	for (auto& W : Sim->nukeWaves)      // 衝擊波掃過鏡頭：大震一下（main.ts:1374）。光先到、震後到
	{
		const double Far = FVector::Dist(D(W.p), Eye); if (W.heard || nukeShockR(W.t + Dt) < Far) continue; W.heard = true;      // 不能只看「這一小步剛好掃過」：鏡頭每格才動一次，迎面飛會直接跨過波前
		const double K = FMath::Clamp(30000 / FMath::Max(1., Far), .25, 1.); if (!bStopAll && !Cheat.freezePlayer) { Cam->AddShake(1.6 * K); NukeQuake = 1.6 * K; Shake->Pulse(1, 1, 1.6, false, FPlatformTime::Seconds()); } if (Sound.IsValid()) { Sound->Play(azrsnd::Play::Nuke, 0, 0, K); Sound->Play(azrsnd::Play::NukeRumble, 0, 0, K); }
	}
	if (NukeQuake > .02) { Cam->HoldShake(NukeQuake); NukeQuake *= FMath::Exp(-Dt / 1.8); }      // 震動拖 4、5 秒慢慢退（網頁版半秒就停）
	static const bool bNoPlanes = FParse::Param(FCommandLine::Get(), TEXT("AzrTestNoPlanes"));      // 測試用：空戰照跑，僚機、敵機和尾煙不畫，拍核爆時畫面中央才不會有小黑點、小亮點
	if (FVector To; Units.IsValid()) if (double Head = 0; Units->TestStep(*Sim, To, Head)) { Air.pos = azr::V3(To.Y, To.Z, -To.X); Air.SetHeading(Head); Air.UpdateAxes(); Air.vel = azr::V3(Air.fwd.x * Air.speed, Air.fwd.y * Air.speed, Air.fwd.z * Air.speed); Me.state.fromCore(Air); bTook = true; }      // 測試用
	StepResupply(Air); StepRadio(Dt); Sim->step(Dt); if (Range) Range->update(Dt); else if (!Radio) StepBgm();      // 有腳本：換曲由劇情的 music 事件決定，不再另外算
	HasturFollow();
	if (Radio && !bDead && Me.pos().distanceToSquared(Vector3(Air.pos.x, Air.pos.y, Air.pos.z)) > 1e-9) Me.state.toCore(Air);      // 劇情帶著飛：外面那架跟著
	if (Me.frozenVel && Sim->frozen(Me)) { Me.state.toCore(Air); const Vector3& V = *Me.frozenVel; Air.vel = azr::V3(V.x, V.y, V.z); }      // 演出中自機停在空中：Sim 把速度當 0（給前置量用），外面那架要留著原本的速度，不然演出一結束就失速（Sim.ts 981 存起來、解凍還原）
	if (Sim->playerMoved) { Sim->playerMoved = false; bTook = true; Paths.Reset(); }
	AnzuTest(); HasturTest(); TyrantTest(); if (Stage3.IsOpen()) { static const bool bTest = FParse::Param(FCommandLine::Get(), TEXT("AzrStage3Test")); if (bTest) Stage3.Test(*Sim, Dt); Stage3.Sync(*Sim); }
	Events(); if (Units.IsValid() && !bStopAll) Units->Step(*Sim, Dt, Boom.Get()); if (InBattle()) { StepEnd(); if (!bNoPlanes) Planes(bStopAll ? 0 : Dt); }
}

double FAzrCombat::White() const { AAzrWeatherDirector* W = AAzrWeatherDirector::Find(World); return W ? W->DisplayWhite() : 1.0; }
static TAutoConsoleVariable<FString> CVarHasturFx(TEXT("azr.HasturFx"), TEXT(""), TEXT("測試用：和 -AzrHasturFx= 一樣，遊戲開著也能換（none＝都不開）"));
static TAutoConsoleVariable<FString> CVarAnzuStage(TEXT("azr.AnzuStage"), TEXT(""), TEXT("測試用：第二關開始 6 秒後跳到哪一段：search、reveal、1～4、end；nocine+3＝不看現身演出，nocine+4+end＝第四階段打下來"));
static TAutoConsoleVariable<FString> CVarAnzuKill(TEXT("azr.AnzuKill"), TEXT(""), TEXT("測試用：這幾個部件當作已經打掉，例：3+7"));
static TAutoConsoleVariable<int32> CVarAnzuSeed(TEXT("azr.AnzuSeed"), 0, TEXT("測試拍攝用：大於 0＝azr.AnzuStage 跳段那一刻把戰況的亂數固定成這個，ANZU 每次都在同一個地方；前後對照才會是同一個畫面"));
static TAutoConsoleVariable<FString> CVarAnzuShot(TEXT("azr.AnzuShot"), TEXT(""), TEXT("測試拍攝用，配 azr.AnzuPut：打哪裡的北,東,高, ANZU 搬到北,東（azr.AnzuPut 那一刻）, 玩家在出口往前,往左幾公尺,離海面多高, 看哪裡：出口往前幾公尺,離海面多高。ANZU、震波圈、雲被打穿都在同一個畫面"));
static TAutoConsoleVariable<FString> CVarAnzuPut(TEXT("azr.AnzuPut"), TEXT(""), TEXT("測試拍攝用：第幾秒,往北,往東,往上（離 ANZU 幾公尺）,機頭方位幾度[,鎖定後往左挪幾公尺]：那一刻把玩家搬過去，ANZU 馬上開始充能（要先跳到第三階段）。寫在 -ExecCmds 時逗號改用冒號。不用等戰況走到"));
static TAutoConsoleVariable<FString> CVarAnzuGraze(TEXT("azr.AnzuGraze"), TEXT(""), TEXT("測試拍攝用：光束貼著雲海水平射過來。第幾秒開始充能,光束離海面多高,開砲那一刻玩家離 ANZU 幾公尺,在 ANZU 機頭偏右幾度,玩家在光束右邊幾公尺,上面幾公尺。只有拍攝時 ANZU 才降到那個高度，遊戲裡照規則是 6,096 公尺"));
void FAzrCombat::AnzuGraze(StingrayDirector& S)
{
	using Vec = azr::sim::Vector3; TArray<FString> W; CVarAnzuGraze.GetValueOnGameThread().Replace(TEXT(":"), TEXT(",")).ParseIntoArray(W, TEXT(",")); if (W.Num() < 6) return; double V[6] = {}; for (int32 I = 0; I < 6; I++) V[I] = FCString::Atod(*W[I]);
	// 每秒只降 60 公尺，所以充能要排在 90 秒以後
	auto& Path = azr::sim::STINGRAY().path; Path.alt = Path.bossAlt = V[1]; if (!bAnzuJump || Sim->time < V[0]) return; static double Done = -1; static Vec Aim; if (Sim->time < Done) Done = -1; if (Done > 0 && Sim->time > Done + 40) return;
	if (Done < 0)
	{
		S.beam.shots = FMath::Max(S.beam.shots, 1); if (S.seq != "charge" || !S.beamLead) { S.seq = "post"; S.seqT = 0; return; } const double ToFire = S.beam.dur - S.beam.t; if (ToFire > 9) return; Done = Sim->time;
		// 開砲那一刻兩邊在哪裡先算好，再倒推玩家現在站哪：之後直直飛，不再搬
		const double Way = FMath::Atan2(S.fwd.x, -S.fwd.z) + FMath::DegreesToRadians(V[3]); const Vec Out(FMath::Sin(Way), 0, -FMath::Cos(Way)), Side(FMath::Cos(Way), 0, FMath::Sin(Way)); Vec A(S.pos); A.addScaledVector(S.vel, ToFire); Aim.copy(A).addScaledVector(Out, V[2]);
		auto& P = Sim->player->state; Vec At(Aim), See(A), F; At.addScaledVector(Side, V[4]); At.y += V[5]; See.addScaledVector(S.vel, 2); See.y += V[5] * .6; F.subVectors(See, At).normalize(); const double Nose = FMath::RadiansToDegrees(FMath::Atan2(F.x, -F.z)), El = FMath::RadiansToDegrees(FMath::Asin(F.y));
		P.pos.copy(At).addScaledVector(F, -235 * ToFire); P.setHeading(FMath::Fmod(Nose + 360, 360), El); P.speed = 235; P.vel.copy(P.fwd).multiplyScalar(235); P.pitchRate = P.rollRate = P.yawRate = 0; Sim->player->prevVel.copy(P.vel); Paths.Reset(); bMoved = true; GrazeHold = FVector(Nose, El, Sim->time + 40);
		UE_LOG(LogTemp, Display, TEXT("貼雲海：%.1f 秒就位，%.1f 秒後開砲"), Sim->time, ToFire);
	}
	if (S.beam.dirLocked && !S.beam.firing) { S.beam.aimPoint.set(Aim.x, S.beam.origin.y, Aim.z); S.beamLineTo(S.beam.aimPoint, S.beam.origin, S.beam.dir); S.beam.aimPoint.y = S.beam.origin.y; S.beamLineTo(S.beam.aimPoint, S.beam.origin, S.beam.dir); }
	if (FMath::Fmod(Sim->time, .5) < 1 / 60.) { const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(World); const FVector2D Wind = Dir ? Dir->GetCloudWindOffsetM() : FVector2D::ZeroVector; Vec Gap; Gap.subVectors(Sim->player->pos(), S.beam.origin); const double T = Gap.dot(S.beam.dir); Gap.addScaledVector(S.beam.dir, -T); UE_LOG(LogTemp, Display, TEXT("貼雲海：%.1f 秒，鎖定 %d 開火 %d，光束高 %.0f（斜 %.3f），玩家離光束 %.0f m、沿光束 %.0f m、高 %.0f；砲口 東 %.0f 北 %.0f 方向 %.3f %.3f，風吹走 東 %.0f 北 %.0f"), Sim->time, int32(S.beam.dirLocked), int32(S.beam.firing), S.beam.origin.y, S.beam.dir.y, Gap.length(), T, Sim->player->pos().y, S.beam.origin.x, -S.beam.origin.z, S.beam.dir.x, -S.beam.dir.z, Wind.Y, Wind.X); }
}
void FAzrCombat::AnzuTest()
{
	if (!Sim->s2) return; AnzuGraze(*Sim->s2); StingrayDirector& S = *Sim->s2; const FString Go = CVarAnzuStage.GetValueOnGameThread(), Kill = CVarAnzuKill.GetValueOnGameThread();
	if (!bAnzuJump && Sim->time > 6) { bAnzuJump = true; if (const int32 Seed = CVarAnzuSeed.GetValueOnGameThread(); Seed > 0) azr3::Random::seed(uint32(Seed)); TArray<FString> To; Go.ParseIntoArray(To, TEXT("+")); if (To.Num() && To[0] == TEXT("nocine")) { S.decloaks = 1; To.RemoveAt(0); } for (const FString& Q : To) S.debugStage(TCHAR_TO_UTF8(*Q)); TArray<FString> K; Kill.ParseIntoArray(K, TEXT("+")); for (const FString& Q : K) { const int32 N = FCString::Atoi(*Q); if (N > 0 && N < int32(S.parts.size())) { S.parts[N]->alive = false; S.parts[N]->hp = 0; } } }
	TArray<FString> Put; CVarAnzuPut.GetValueOnGameThread().Replace(TEXT(":"), TEXT(",")).ParseIntoArray(Put, TEXT(","));
	const TArray<double> Spot = [] { TArray<FString> W; CVarAnzuShot.GetValueOnGameThread().ParseIntoArray(W, TEXT(",")); TArray<double> V; for (const FString& Q : W) V.Add(FCString::Atod(*Q)); return V; }();
	if (Put.Num() >= 5 && bAnzuJump && AnzuPut < 2 && Sim->time > FCString::Atod(*Put[0]))
	{
		if (AnzuPut == 0) { AnzuPut = 1; if (Spot.Num() > 9) { S.pos.z = -Spot[3]; S.pos.x = Spot[4]; } auto& P = Sim->player->state; P.pos.copy(S.pos); P.pos.x += FCString::Atod(*Put[2]); P.pos.y += FCString::Atod(*Put[3]); P.pos.z -= FCString::Atod(*Put[1]); P.setHeading(FCString::Atod(*Put[4])); P.speed = 270; P.vel.copy(P.fwd).multiplyScalar(270); P.pitchRate = P.rollRate = P.yawRate = 0; Sim->player->prevVel.copy(P.vel); Paths.Reset(); bMoved = true; }
		S.beam.shots = FMath::Max(S.beam.shots, 1); const bool bWait = Put.Num() > 5;      // 第一發會等台詞講完、瞄在僚機旁邊，所以當作已經開過一發
		if (S.seq == "charge" && (S.beamLead || !bWait)) AnzuPut = 2; else { S.seq = "post"; S.seqT = 0; }      // 每次現身有一半機會充能，擲到為止；要閃開的話再擲到「開火前 2 秒就鎖定方向」那種
	}
	if (Spot.Num() > 9 && AnzuPut == 2 && S.beam.dirLocked)
	{
		AnzuPut = 3; auto& P = Sim->player->state; S.cloaked = false; S.beam.aimPoint.set(Spot[1], Spot[2], -Spot[0]); S.beamLineTo(S.beam.aimPoint, S.beam.origin, S.beam.dir);
		Vector3 F(S.beam.dir.x, 0, S.beam.dir.z), L, To; F.normalize(); L.set(F.z, 0, -F.x); P.pos.copy(S.beam.origin).addScaledVector(F, Spot[5]).addScaledVector(L, Spot[6]); P.pos.y = Spot[7]; To.copy(S.beam.origin).addScaledVector(F, Spot[8]); To.y = Spot[9]; if (Tester) Tester->See(To); To.sub(P.pos);
		P.setHeading(FMath::Fmod(FMath::RadiansToDegrees(FMath::Atan2(To.x, -To.z)) + 360, 360), FMath::RadiansToDegrees(FMath::Atan2(To.y, FMath::Sqrt(To.x * To.x + To.z * To.z)))); P.speed = 235; P.vel.copy(P.fwd).multiplyScalar(235); Sim->player->prevVel.copy(P.vel); Paths.Reset(); bMoved = true;
	}
	if (AnzuPut == 3 && Spot.Num() > 9 && !S.beam.firing && S.beam.charge <= 0) { AnzuPut = 4; if (Tester) Tester->See(Vector3(Spot[1], Spot[2], -Spot[0])); }      // 打完了：飛過去看那個洞還在不在
	if (Put.Num() > 5 && AnzuPut == 2 && S.beam.dirLocked)      // 方向一鎖定就把玩家往光束左邊挪這麼多公尺：代飛閃不掉，被打中會整片粉紅、噴火花，看不清楚雲
	{
		AnzuPut = 3; auto& P = Sim->player->state; const double M = FCString::Atod(*Put[5]); Vector3 L(S.beam.dir.z, 0, -S.beam.dir.x); L.normalize();
		if (CleanShot()) { S.beam.aimPoint.addScaledVector(L, -M); S.beamLineTo(S.beam.aimPoint, S.beam.origin, S.beam.dir); }      // 搬飛機會在開砲前約 2 秒整個畫面跳一下（導演 2027-01-01 14:19「不要在錄影時跳動」）：改成光束瞄偏同樣的距離，飛機不動
		else { P.pos.addScaledVector(L, M); Paths.Reset(); bMoved = true; }
	}
	if (Go.Len() && FMath::Fmod(Sim->time, 2) < 1 / 60.) UE_LOG(LogTemp, Display, TEXT("ANZU %.1f 秒：%s %s，北 %.0f 東 %.0f 高 %.0f，匿蹤 %.2f，充能 %.2f，開火 %d，墜落 %.1f，離我 %.0f m、偏機頭 %.0f 度"), Sim->time, UTF8_TO_TCHAR(S.stage.c_str()), UTF8_TO_TCHAR(S.sub.c_str()), -S.pos.z, S.pos.x, S.pos.y, S.cloakK, S.beam.charge, int32(S.beam.firing), S.crashT, S.pos.distanceTo(Sim->player->pos()), FMath::RadiansToDegrees(FMath::Acos(FMath::Clamp(azr::sim::Vector3().subVectors(S.pos, Sim->player->pos()).normalize().dot(Sim->player->state.fwd), -1.0, 1.0))));
}

bool FAzrCombat::HasturAhead() const
{
	if (!Sim || !Sim->m3 || !Sim->m3->hastur || !Sim->m3->hastur->active()) return false;
	Vector3 To; To.subVectors(Sim->m3->hastur->pos(), Sim->player->pos()); const double D = To.length(); return D > 2000 && D < 3500 && To.dot(Sim->player->state.fwd) / D > .97;
}
bool FAzrCombat::TyrantDrawn(FVector& AtM, FVector& Fwd) const { if (!TyrantBody) return false; AtM = TyrantBody->GetLocation(); Fwd = TyrantBody->GetRotation().GetForwardVector(); return true; }
/** 測試用 azr.TestCloak 第幾秒開,開幾秒,隔幾秒：照固定的時刻開關暴君的匿蹤，改前改後拍同一刻。平常（空的）完全照規則 */
static TAutoConsoleVariable<FString> CVarTestCloak(TEXT("azr.TestCloak"), TEXT(""), TEXT("測試用：暴君的電漿匿蹤照固定時刻開關，第幾秒開,開幾秒,隔幾秒；空的＝照規則"));
/** 測試用 azr.TestTyrantAt 距離(公尺),左右幾度,上下幾度,機頭轉幾度：暴君一直擺在自機前方固定的地方，用玩家的鏡頭看不同交戰距離認不認得出來 */
static TAutoConsoleVariable<FString> CVarTestAt(TEXT("azr.TestTyrantAt"), TEXT(""), TEXT("測試用：暴君擺在自機前方，距離,左右度,上下度,機頭轉幾度[,到第幾秒放手讓他自己飛]；空的＝照戰鬥"));
void FAzrCombat::TyrantTest()
{
	if (const FString V = CVarTestAt.GetValueOnGameThread(); !V.IsEmpty())
	{
		TArray<FString> W; V.ParseIntoArray(W, TEXT(",")); if (W.Num() >= 4 && (W.Num() < 5 || Sim->time < FCString::Atod(*W[4]))) for (Aircraft* A : Sim->aircraft) if (A->pilot == "TYRANT" && A->active())
		{
			azr::AircraftState S; Sim->player->state.toCore(S); const double Dist = FCString::Atod(*W[0]), H = FMath::RadiansToDegrees(FMath::Atan2(S.fwd.x, -S.fwd.z)), Az = FMath::DegreesToRadians(H + FCString::Atod(*W[1])), El = FMath::DegreesToRadians(FCString::Atod(*W[2]));
			S.pos = azr::V3(S.pos.x + Dist * FMath::Sin(Az) * FMath::Cos(El), S.pos.y + Dist * FMath::Sin(El), S.pos.z - Dist * FMath::Cos(Az) * FMath::Cos(El)); S.SetHeading(H + FCString::Atod(*W[3])); S.UpdateAxes(); A->state.fromCore(S);
		}
	}
	const FString V = CVarTestCloak.GetValueOnGameThread(); if (V.IsEmpty()) return; TArray<FString> W; V.ParseIntoArray(W, TEXT(",")); if (W.Num() < 3) return; const double On = FCString::Atod(*W[1]), Loop = On + FCString::Atod(*W[2]), T = Sim->time - FCString::Atod(*W[0]); if (On <= 0) return;
	for (Aircraft* A : Sim->aircraft) if (A->pilot == "TYRANT" && A->active()) { A->plasma = true; A->cloakNext = 1e9; if (T >= 0 && FMath::Fmod(T, Loop) < On) A->cloakT = 1; else if (A->cloakT > .02) A->cloakT = .01; }
}
bool FAzrCombat::HasturDrawn(FVector& AtM, FVector& Fwd) const { if (!FallAt.IsZero()) { AtM = FallAt; Fwd = FVector::ForwardVector; return true; } if (!HasturBody) return false; AtM = HasturBody->GetLocation(); if (Sim && Sim->m3 && Sim->m3->hastur) { const Vector3& Q = Sim->m3->hastur->pos(); AtM = FVector(-Q.z, Q.x, Q.y); } Fwd = HasturBody->GetRotation().GetForwardVector(); return true; }
double FAzrCombat::Interference() const { return FMath::Max(Sim->nukeInterference(*Sim->player), FAzrHasturView::Jam(*Sim)); }
/** 測試：-AzrHasturFollow。代飛鑽不過隧道，這個開關讓飛機從 Hastur 往隧道飛開始，照它 2 秒前的位置跟著，出隧道後還給代飛。撞牆、撞地照常判，正好驗真的地圖 */
void FAzrCombat::HasturFollow()
{
	static const bool bOn = FParse::Param(FCommandLine::Get(), TEXT("AzrHasturFollow")); if (!bOn || !Sim->m3 || !Sim->m3->hastur) return;
	const HasturDirector& M = *Sim->m3; if (!M.marker || (M.phase != "chase" && M.phase != "tunnel")) { Trail.Reset(); return; }
	const auto& H = M.hastur->state; Trail.Add({H.pos, H.fwd, H.up, H.right, H.vel, H.quat, H.speed}); if (Trail.Num() <= 120) return;
	const FTrail Q = Trail[0]; Trail.RemoveAt(0); auto& S = Sim->player->state; S.pos.copy(Q.Pos); S.fwd.copy(Q.Fwd); S.up.copy(Q.Up); S.right.copy(Q.Right); S.vel.copy(Q.Vel); S.quat.copy(Q.Quat); S.speed = Q.Speed;
}

void FAzrCombat::HasturTest()      // 測試：-AzrHasturPhase=ys1／tunnel／city／final：第 1 秒跳段；-AzrHasturFx=hud+radar+gauge+visual+blind+sensor+audio+laser+fire+cloak+pulse+fall（fall＝打垮離它最近的一棟 40 m 以上的樓、鏡頭改看那裡；laser 只畫光束，fire 走正常規則）：第 3 秒起輪流強制打開
{
	if (!Sim->m3) return; if (Sim->time < 1) FallAt = FVector::ZeroVector; HasturDirector& M = *Sim->m3; static const FString Go = [] { FString V; FParse::Value(FCommandLine::Get(), TEXT("AzrHasturPhase="), V); return V; }(); if (!bHasturJump && Sim->time > 1) { bHasturJump = true; if (Go.Len()) M.debugPhase(TCHAR_TO_UTF8(*Go)); }
	static const double Weak = [] { double V = 0; FParse::Value(FCommandLine::Get(), TEXT("AzrHasturWeak="), V); return V / 100; }();      // -AzrHasturWeak=15：進城市段就把 Hastur 剩的血改成 15%。電腦代飛打得太慢，會議中心先垮；要從起飛走到成功用
	if (Weak > 0 && M.phase == "city" && M.hastur && M.hastur->hp > M.hastur->maxHp * Weak) { M.hastur->hp = M.hastur->maxHp * Weak; UE_LOG(LogTemp, Display, TEXT("Hastur 測試：%.1f 秒把血改成 %.0f%%"), Sim->time, Weak * 100); }
	static const FString Arg = [] { FString V; FParse::Value(FCommandLine::Get(), TEXT("AzrHasturFx="), V, false); return V; }(); const FString Pick = CVarHasturFx.GetValueOnGameThread(); TArray<FString> Force; (Pick.IsEmpty() ? Arg : Pick).ParseIntoArray(Force, TEXT("+")); const double T = Sim->time, S = T - 3;
	if (Force.Num() && S >= 0) if (const double In = FMath::Fmod(S, 5); In < 1 / 60.)
	{
		const FString& F = Force[int32(S / 5) % Force.Num()]; UE_LOG(LogTemp, Display, TEXT("Hastur 測試：%.1f 秒強制 %s"), T, *F);
		if (F == TEXT("hud")) M.fx.hud = T + 4; else if (F == TEXT("radar")) { M.fx.radar = T + 4; if (M.fakes.empty()) for (int32 I = 0; I < 4; I++) M.fakes.push_back(Vector3(FMath::Cos(I * 1.7) * 900, 0, FMath::Sin(I * 1.7) * 900)); } else if (F == TEXT("gauge")) { M.fx.gauge = T + 4; M.gaugeOff.spd = 300; M.gaugeOff.alt = 2500; }
		else if (F == TEXT("visual")) M.fx.visual = T + 10; else if (F == TEXT("blind")) { M.fx.blindWarn = T + 2; M.fx.blind = T + 4.6; } else if (F == TEXT("sensor")) M.fx.sensor = T + 4; else if (F == TEXT("cloak") && M.hastur) M.hastur->cloakT = 4;
		else if (F == TEXT("fall") && M.hastur && FallAt.IsZero())
		{
			DestructState& Des = DESTRUCT(); const auto& City = Des.city(); int32 Best = -1; double Near = 1e18; const Vector3& H = M.hastur->pos();
			for (int32 I = 0; I < int32(City.size()); I++) { const CityBuilding& B = City[I]; if (B.fixed || B.h < 40 || B.pts.size() < 6 || Des.citySlot(I) < 0) continue; const double Q = FMath::Square(B.pts[0] - H.x) + FMath::Square(B.pts[1] - H.z); if (Q < Near) { Near = Q; Best = I; } }
			if (Best >= 0) { const CityBuilding& B = City[Best]; FallAt = FVector(-B.pts[1], B.pts[0], B.base + B.h * .4); Des.damage(Des.citySlot(Best), 1e5, B.pts[0], B.base + B.h * .5, B.pts[1], 1.5); UE_LOG(LogTemp, Display, TEXT("Hastur 測試：打垮第 %d 棟，高 %.0f m，離它 %.0f m"), Best, B.h, FMath::Sqrt(Near)); }
		}
		else if (F == TEXT("laser") && M.hastur) M.laser = HasturDirector::Laser{M.hastur->pos(), Sim->player->pos(), T + 1}; else if (F == TEXT("fire") && M.hastur) M.debugCast("laser"); else if (F == TEXT("pulse") && M.hastur) { M.pulseUntil = T + 1.5; M.hastur->cloakT = 0; SimEvent E = SimEvent::of("m3Pulse"); E.ac = M.hastur; Sim->emit(MoveTemp(E)); }
	}
	if (FMath::Fmod(T, 2) < 1 / 60.) UE_LOG(LogTemp, Display, TEXT("Hastur %.1f 秒：%s 剩 %.0f%%、會議中心 %.0f%%、離我 %.0f m、電漿 %.1f 秒"), T, UTF8_TO_TCHAR(M.phase.c_str()), M.hasturFrac() * 100, M.centerFrac() * 100, M.hastur ? M.hastur->pos().distanceTo(Sim->player->pos()) : -1.0, M.hastur ? M.hastur->cloakT : 0.0);
}
void FAzrCombat::SetAuto(bool bOn) { if (Sim && InBattle()) { if (!bOn) Sim->player->ai.reset(); else if (!Auto()) Sim->player->ai = std::make_unique<AIController>(Sim->player, Sim.Get(), 0, true); } }
/** 網頁版的順序：先走無線電，再走戰鬥，最後把這一步的事件交給無線電（Events） */
void FAzrCombat::StepRadio(double Dt) { if (!Radio) return; Talker.Tick(Dt); Radio->emp = Interference(); Radio->update(Dt, *Sim); if (Sound.IsValid()) { Sound->Duck(Radio->storySpeaking()); Sound->FullMusic(Sim->s2 && Sim->s2->musicFull()); } }

/** 結束演出（main.ts endSeq）：安靜 5 秒 → 結尾的無線電講完 → 再 5 秒出現大字 → 再 5 秒，畫面和聲音 2.5 秒內一起淡掉 → 全黑。打下 ANZU：大字馬上出，2.1 秒後用 .9 秒變黑 */
void FAzrCombat::StepEnd()
{
	if (Sim->result.empty()) return; const double T = Sim->time - Sim->resultTime; FEnd& Q = EndSeq; const bool bAnzu = Won() && Sim->s2 && Sim->s2->sinking; Q.fade = bAnzu ? .9 : 2.5;
	if (T >= 5.6 && (!Radio || Radio->idle())) { if (Q.idleAt < 0) Q.idleAt = T; } else Q.idleAt = -1;
	if (Q.banner < 0 && (bAnzu || (Q.idleAt >= 0 && T - Q.idleAt >= 5) || T >= 60)) { Q.banner = Hud.endAt = T; Say(Won() ? azrsnd::Play::Victory : azrsnd::Play::Defeat); UE_LOG(LogTemp, Display, TEXT("任務%s：%.1f 秒（%s）"), Won() ? TEXT("成功") : TEXT("失敗"), Sim->time, UTF8_TO_TCHAR(Sim->resultReason.c_str())); }      // 60 秒是網頁版的上限
	if (Q.banner >= 0 && Q.fadeAt < 0 && T >= Q.banner + (bAnzu ? 2.1 : 5)) Q.fadeAt = T;
	if (Q.fadeAt >= 0 && Q.black < 0 && T >= Q.fadeAt + Q.fade) { Q.black = Sim->time; if (Radio) Radio->stop(); Tune.cue = 0; TuneFade = .1; Hud.endAt = -1; }
}
bool FAzrCombat::EnemyAhead(double Far) const
{
	const Aircraft& Me = *Sim->player; for (const Aircraft* A : Sim->enemies()) if (A->active()) { const FVector To = D(A->pos()) - D(Me.pos()); if (To.Size() < Far && (To.GetSafeNormal() | D(Me.state.fwd)) > .966) return true; } return false;
}
double FAzrCombat::Score() const { return Sim ? Sim->score : 0; }
double FAzrCombat::Hull() const { return Sim && Sim->player->alive ? FMath::Clamp(Sim->player->hp / FMath::Max(1.0, Sim->player->maxHp), 0.0, 1.0) : 0; }
double FAzrCombat::Slow(double Real) { const double T = HitStop; HitStop = FMath::Max(0.0, T - Real); return T <= 0 ? 1 : T > .08 ? .3 : .3 + .7 * (1 - T / .08); }

TSharedPtr<const azr::sim::Recorder> FAzrCombat::Debrief(FAzrDebrief& O)
{
	if (!Sim) return nullptr; const azr::sim::Sim& S = *Sim; const Aircraft& Me = *S.player; O.bWin = Won(); O.Score = S.score; O.Time = S.resultTime; O.MslFired = Me.stats.mslFired; O.MslHits = Me.stats.mslHits; O.GunFired = Me.stats.gunFired; O.GunHits = Me.stats.gunHits; O.Damage = Me.damagePct();
	const std::string Name = !S.story.story() ? std::string() : S.story.m3 ? std::string("D03 DEFENSE OF THE ESTUARY") : S.story.s2 ? std::string("D02 CLOUD LEVIATHAN") : S.story.d1 ? S.story.d1->missionName() : std::string();      // 同網頁版各關導演的 S.name
	O.Mission = Name.empty() ? FString(TEXT("FREE MISSION")) : FString(TEXT("MISSION ")) + UTF8_TO_TCHAR(Name.c_str());
	for (const Aircraft* W : Sim->wingmen()) O.Wing.Add({UTF8_TO_TCHAR(W->callsign.c_str()), UTF8_TO_TCHAR(W->pilot.c_str()), W->alive, int32(W->stats.kills)});
	if (O.bWin)      // 評價：玩家擊墜的比例 60%、完成時間 40%（7 分鐘內滿分、15 分鐘以上 0），受損超過一半扣一級（Debrief.ts buildResults）
	{
		int32 Air = 0; for (const azr::sim::RecKill& K : S.rec.kills) Air += K.victimSide == "enemy" && K.byPlayer && !K.ground; const double All = double(S.enemies().size()), Q = .6 * (All > 0 ? Air / All : 1) + .4 * FMath::Clamp((900 - O.Time) / 480, 0.0, 1.0) - (O.Damage > 50 ? .15 : 0);
		O.Rank = Q >= .75 ? TEXT("S") : Q >= .6 ? TEXT("A") : Q >= .45 ? TEXT("B") : Q >= .3 ? TEXT("C") : TEXT("D");
	}
	return MakeShared<azr::sim::Recorder>(MoveTemp(Sim->rec));
}
void FAzrCombat::Jam(azr::ControlInput& In, double Dt) { if (Sim && !Range && !Sim->nukeWaves.empty()) In = Sim->nukeInput(*Sim->player, In, Dt); }
void FAzrCombat::Knock(azr::AircraftState& Air, double Dt, bool bAfter)
{
	if (!Sim) return; const Aircraft& Me = *Sim->player;
	static const bool bLog = FParse::Param(FCommandLine::Get(), TEXT("AzrKnockLog"));      // 測試用：震波前後每 .25 秒印飛機的左右傾、被推多快、被翻多快
	if (bLog && bAfter && !Sim->nukeWaves.empty() && FMath::Fmod(Sim->time, .25) < Dt) UE_LOG(LogTemp, Display, TEXT("掀飛 爆後 %.2f 秒：離爆心 %.0f m、波前 %.0f m、推 %.1f m/s、翻 %.2f 弧度/秒、機頭 (%.2f %.2f %.2f)、機背朝上 %.2f、桿 滾 %.2f 拉 %.2f"), Sim->nukeWaves[0].t, Me.pos().distanceTo(Sim->nukeWaves[0].p), nukeShockR(Sim->nukeWaves[0].t), Me.blastDrift.length(), Me.tumble.length(), Air.fwd.x, Air.fwd.y, Air.fwd.z, Air.up.y, Me.input.roll, Me.input.pitch);
	if (bAfter) { if (const Vector3& V = Me.blastDrift; V.lengthSq() > 0) Air.pos = azr::V3(Air.pos.x + V.x * Dt, Air.pos.y + V.y * Dt, Air.pos.z + V.z * Dt); }
	else if (Me.tumble.lengthSq() > 0) { FlightState S; S.fromCore(Air); azr::sim::Sim::Spin(S, Me.tumble, Dt); S.toCore(Air); }
}

void FAzrCombat::Planes(double Dt)
{
	static const double Wing = [] { double V = 0; FParse::Value(FCommandLine::Get(), TEXT("AzrTestWing="), V); return V; }(); int32 WingN = 0;      // 測試用：僚機畫在自己前面這麼多公尺、左右隔 22 m，跟著一起飛，量好幾架全精細度要多久。只改畫出來的位置，戰鬥照舊
	for (Aircraft* A : Sim->aircraft)
	{
		if (A == Sim->player || !A->active()) { Paths.Remove(A->id); continue; }
		TUniquePtr<azrw::plane::PlanePath>& W = Paths.FindOrAdd(A->id); azrw::plane::PlaneState S = Pose(*A);
		if (Sim->cine() && Sim->cine()->name == "intro" && A->faction == "ally") { const azrcine::Bob B = azrcine::Float(Sim->time - Sim->cine()->t0, A->id); const FVector F(S.fwd.x, S.fwd.y, S.fwd.z), U(S.up.x, S.up.y, S.up.z), Q = FVector(S.pos.x, S.pos.y, S.pos.z) + (U ^ F) * B.right + U * B.up; S.pos = {Q.X, Q.Y, Q.Z}; }
		if (Wing > 0 && A->faction == "ally") { S = Pose(*Sim->player); const FVector F(S.fwd.x, S.fwd.y, S.fwd.z), R = FVector(S.up.x, S.up.y, S.up.z) ^ F, Q = FVector(S.pos.x, S.pos.y, S.pos.z) + F * Wing + R * ((WingN++ - 1) * 22.0); S.pos = {Q.X, Q.Y, Q.Z}; } if (!W) { W = MakeUnique<azrw::plane::PlanePath>(); W->Push(S); } W->Push(S);
		const double Hurt = A->damagePct(); if (Hurt < 45 || Dt <= 0 || !Boom.IsValid() || A->def->visualEffectsAnchors.engines.empty() || FMath::FRand() >= (Hurt >= 75 ? .9 : .45)) continue;      // GameView.ts:612：從第一具發動機後面 2 m 冒
		const auto& E = A->def->visualEffectsAnchors.engines[0]; const double K = A->def->scale; const FVector At = FVector(S.pos.x, S.pos.y, S.pos.z) + Facing(S).RotateVector(FVector(-(E[2] - 2) * K, E[0] * K, E[1] * K)); Boom->Sim.DamageSmoke({At.X, At.Y, At.Z}, Hurt >= 75);
	}
	for (int32 I = Wrecks.Num() - 1; I >= 0; I--)      // 殘骸：帶著火和濃煙往下掉，碰到地面再炸一次（GameView.ts:795）
	{
		FWreck& W = Wrecks[I]; W.Age += Dt; W.Was = W.Pos; W.WasQ = W.Q; W.Vel.Z -= 9.81 * Dt; W.Vel *= FMath::Exp(-.25 * Dt); W.Pos += W.Vel * Dt;
		// 網頁的自轉是 (俯仰 x, 偏航 y, 滾轉 z)；換成引擎的軸，軸 (−z, x, y)、左手系所以反轉
		const FVector Turn(-W.Spin.Z, W.Spin.X, W.Spin.Y); if (const double A = Turn.Size(); A > 1e-6) W.Q = (W.Q * FQuat(Turn / A, -A * Dt)).GetNormalized();
		const bool bHit = W.Pos.Z <= terrainHeight(W.Pos.Y, -W.Pos.X) + 2;
		if (Boom.IsValid() && Dt > 0)
		{
			const azrw::fx::P3 Q{W.Pos.X, W.Pos.Y, W.Pos.Z}; Boom->Sim.DamageSmoke(Q, true); if (FMath::FRand() < .6) Boom->Sim.WreckFire(Q);
			if (bHit) Boom->Sim.Explosion(Q, 2 * COMMON().boomAircraft);
		}
		if (bHit || W.Age > 14) Wrecks.RemoveAt(I);
	}
}

azrw::fx::Sim::Beam FAzrCombat::Beam(const Aircraft& A) const { const auto& L = A.weapons->laser; return {P(L.start), P(L.end), L.power, bHideMe && &A == Sim->player ? 120.0 : 0.0}; }

void FAzrCombat::Say(azrsnd::Play What) const { if (Sound.IsValid()) Sound->Play(What); }
void FAzrCombat::Say(azrsnd::Play What, const FVector& AtM) const { if (!Sound.IsValid()) return; const FVector To = AtM - Eye; const double L = To.Size(); Sound->Play(What, L, L > 1 ? (To | Right) / L : 0); }

/** ANZU 墜機演出的聲音（src/main.ts crashSound()）：下墜的引擎轟鳴、每 .5～1.6 秒一聲小爆炸、碰海後的水流聲；鏡頭離它多遠決定大小、多悶和都普勒 */
void FAzrCombat::CrashHear(bool bActive)
{
	azrsnd::State& O = Sound->Loops(); O.crEngine = O.crSkim = 0; const StingrayDirector* S = Sim ? Sim->s2.get() : nullptr; if (!S || !S->sinking || !S->crashCameraActive() || S->crashElapsed() < 0) { Fall = FFall(); return; }
	const double Now = Sim->time, Dt = Fall.At < 0 ? 0 : Now - Fall.At, El = S->crashElapsed(); const FVector To = D(S->pos) - Eye; const double L = To.Size(), Pan = L > 1 ? (To | Right) / L : 0; Fall.At = Now;
	if (Dt > 0) { const double Raw = FMath::Clamp(343 / FMath::Max(1.0, 343 + (L - Fall.Far) / Dt), .75, 1.25); Fall.Dop += (Raw - Fall.Dop) * (1 - FMath::Exp(-Dt / .3)); } Fall.Far = L; if (!bActive) return;
	const double Wet = S->seaT < 0 ? -1 : Now - S->seaT; O.crEngine = FMath::Min(1.0, El) * (Wet < 0 ? 1 : FMath::Max(0.0, 1 - Wet / 1.2)); O.crDist = L; O.crPan = Pan; O.crDop = Fall.Dop;
	if (Wet >= 0) { O.crSkim = FMath::Min(1.0, Wet / .2) * FMath::Max(.2, 1 - FMath::Square(FMath::Min(8.0, Wet)) / 64); if (S->crashT >= 0) O.crSkim *= FMath::Max(0.0, 1 - (Now - S->crashT) / 1.5); }
	else if (Dt > 0 && (Fall.Pop -= Dt) <= 0) { Fall.Pop = FMath::FRandRange(.5, 1.6); Sound->Play(azrsnd::Play::CrashPop, L, Pan, 1, Fall.Dop); }
}

void FAzrCombat::Hear(bool bActive)      // src/main.ts「持續音」那一段
{
	if (!Sound.IsValid()) return; { const HasturDirector* M3 = Sim && !Sim->freeFlight ? Sim->m3.get() : nullptr; Sound->Deafen(M3 ? M3->deaf : 1, M3 ? M3->deafMuffle * .8 : 0); } azrsnd::State& O = Sound->Loops(); O.gun = O.laser = O.locking = O.locked = O.missile = false; O.missileDist = O.jetDist = 1e9; O.jetClosing = O.jetPan = 0; if (!Sim) return;
	Aircraft& Me = *Sim->player;
	const double E = Range ? 0 : Sim->nukeInterference(Me); if (Emp < .05 && E > .2) Sound->Play(azrsnd::Play::Static, 0, 0, FMath::Min(1.0, .5 + E)); Emp = E;
	CrashHear(bActive);
	if (!bActive || !Me.alive || CleanShot()) return;
	O.gun = Me.weapons->gunFiring; O.laser = Me.weapons->laser.on; O.locked = Me.weapons->hasLock(); for (const LockState& L : Me.weapons->locks) O.locking |= !L.locked;
	O.missile = !Me.incoming.empty(); for (const Missile* M : Me.incoming) O.missileDist = FMath::Min(O.missileDist, M->pos.distanceTo(Me.pos()));
	for (const Aircraft* A : Sim->aircraft)
	{
		if (A == &Me || !A->active() || A->ground) continue; const FVector To = D(A->pos()) - Eye; const double L = To.Size();
		if (L < O.jetDist) { O.jetDist = L; O.jetPan = L > 1 ? (To | Right) / L : 0; O.jetClosing = L > 1 ? -(To | (D(A->vel()) - D(Me.vel()))) / L : 0; }
	}
	for (const Missile* M : Sim->missiles) if (M->owner != &Me && M->age >= .6) if (const FVector At = D(M->pos); FVector::Dist(At, Eye) < 130 && !Passed.Contains(M->id)) { Passed.Add(M->id, Sim->time); Say(azrsnd::Play::PassMissile, At); }
}

void FAzrCombat::Feel(double Real, bool bActive)
{
	const double To = bActive && Sim && Sim->player->alive && !Sim->player->incoming.empty() ? .10 : 0; Red += (To - Red) * FMath::Min(1.0, Real * (To > Red ? 30 : 6)); Flash = FMath::Max(0.0, Flash - Real * 2.6);      // 網頁的 .32 跟著嗶聲跳，只在用舊的單發警報檔時才有；現在三段循環警報，網頁也只有 .10
	if ((Buzz -= Real) <= 0 && bActive && Sim && Sim->player->alive && !InCine()) { Buzz = .36; if (!Sim->player->incoming.empty()) Shake->Pulse(.3, .15, .11, false, FPlatformTime::Seconds()); }      // 飛彈追著自己：手把每 .36 秒震一下（main.ts:2254）
}

void FAzrCombat::Voices(const azr::sim::SimEvent& E) const      // src/main.ts dispatch() 裡的 audio.play
{
	const std::string& T = E.type; if (CleanShot() && T != "s2beam" && T != "s2lockTone") return; const Aircraft* Me = Sim->player; using enum azrsnd::Play; const bool bMine = E.owner == Me; const auto From = [&](azrsnd::Play What) { if (bMine) Say(What); else if (E.owner) Say(What, D(E.owner->pos())); };
	if (T == "gun") { if (!bMine) From(GunFar); } else if (T == "launch") From(Launch); else if (T == "rail") From(Eml); else if (T == "laserStart") { if (!bMine) From(TlsStart); } else if (T == "laserEnd") { if (!bMine) From(TlsEnd); } else if (T == "flare") From(Flare);
	else if (T == "cloak") { if (E.ac) Say(Cloak, D(E.ac->pos())); } else if (T == "sonicBoom") { if (E.ac != Me && E.pos) Say(azrsnd::Play::Boom, D(*E.pos)); } else if (T == "gunHit") Say(Spark, D(*E.pos)); else if (T == "railHit") { if (bMine) Say(ExplHit, D(*E.pos)); }
	else if (T == "explosion") { if (E.blue) Say(ExplBig, D(*E.pos)); else if (E.mpbm) { Say(ExplBig, D(*E.pos)); Say(azrsnd::Play::Crash, D(*E.pos)); } else if (E.size.value_or(1) < 2) Say(Explosion, D(*E.pos)); } else if (T == "destroyed") { if (E.victim != Me) Say(E.cause == "墜毀" ? azrsnd::Play::Crash : ExplBig, D(*E.pos)); }      // 自己墜毀由 UAzrFlightSound::Crash 放
	else if (T == "damage") { if (E.target == Me && Me->alive) Say(E.cause == "GUN" ? Hit : HitMissile); } else if (T == "missileEnd") { if (E.missile && E.missile->owner == Me && E.missile->outcome == "hit" && E.missile->target && E.missile->target->alive) Say(ExplHit, D(E.missile->pos)); }
	else if (T == "noFire") Say(E.reason == "EMPTY" ? Empty : Deny); else if (T == "order") Say(E.ok ? Radio : Deny); else if (T == "targetChange") Say(Select);
	// 第二關（main.ts:1991～2017）
	const double Talk = FMath::Min(1.0, RadioSet.volume * RadioSet.voiceVolume); const auto Noise = [&](double K, double Sec, bool bFade) { if (Sound.IsValid()) Sound->Play(Static, 0, 0, K, Sec, bFade); };
	if (T == "s2static") { Say(ExplBig); Noise(Talk, E.sec.value_or(2), false); } else if (T == "s2lockTone") Say(BeamLock); else if (T == "s2ripple") { if (Me->pos().distanceTo(Sim->s2->pos) < 40000) Say(Select); }
	else if (T == "s2cloak") { if (Sound.IsValid() && E.pos) { const FVector At = D(*E.pos) - Eye; Sound->Play(Cloak, FMath::Min(5500 / 3.28084, At.Size() * .15), At.GetSafeNormal() | Right); } }
	else if (T == "s2laser") Say(TlsStart, D(*E.pos)); else if (T == "s2beam") { if (E.phase == "fire") Say(BeamFire); } else if (T == "s2down") { Say(ExplBig, D(*E.pos)); Say(azrsnd::Play::Crash, D(*E.pos)); }
	else if ((T == "s2splash" || T == "s2slap") && E.pos && Sound.IsValid()) { const FVector To = D(*E.pos) - Eye; const double L = To.Size(); Sound->Play(T == "s2splash" ? CrashSplash : CrashSlap, L, L > 1 ? (To | Right) / L : 0, E.amt.value_or(1), Fall.Dop); }
	else if (T == "s2beamHit" && E.target == Me) { if (const double Left = Sim->s2->blackoutUntil - Sim->time; Left > 0) Noise(Talk * 1.6, Left + 3, true); Say(HitMissile); }
}

void FAzrCombat::BeamHit(const SimEvent& E)
{
	if (E.target) SparkHits.Add(E.target->id, Sim->time);
	Aircraft* Me = Sim->player; if (E.target != Me) return;
	BeamHitAt = Sim->time; Cam->AddShake(1.6); Shake->Pulse(1, 1, .85, true, FPlatformTime::Seconds());
	Vector3 A(Me->pos()), B(Me->pos()); A.addScaledVector(Me->state.right, -Me->radius() * .65); B.addScaledVector(Me->state.fwd, -Me->radius() * .6);
	if (Boom.IsValid()) { Boom->Sim.Explosion(P(A), .65); Boom->Sim.Explosion(P(B), .45); }
	Me->tumble.addScaledVector(Me->state.fwd, .38); Me->tumble.addScaledVector(Me->state.right, -.22); Sim->blasted.insert(Me);
}

void FAzrCombat::BeamSparks(double Dt)
{
	if (SparkHits.IsEmpty() || Dt <= 0) return;
	for (auto It = SparkHits.CreateIterator(); It; ++It)
	{
		const Aircraft* A = nullptr; for (const Aircraft* Q : Sim->aircraft) if (Q->id == It.Key()) { A = Q; break; }
		const double Age = Sim->time - It.Value(); if (!A || Age >= 10 || !A->active()) { It.RemoveCurrent(); continue; }
		const double K = 1 - Age / 10, N = 70 * K * K * Dt; const int32 Whole = FMath::FloorToInt(N) + (FMath::FRand() < N - FMath::FloorToDouble(N));
		for (int32 I = 0; I < Whole; I++) { Vector3 At(A->pos()); At.addScaledVector(A->state.fwd, (FMath::FRand() - .5) * A->radius() * 1.4); At.addScaledVector(A->state.right, (FMath::FRand() - .5) * A->radius() * 1.2); Boom->Sim.SparksMoving(P(At), P(A->vel()), 1, 30 + 60 * K, .45 + .6 * K); }
	}
}

bool FAzrCombat::TakeResupply(FResupply& Out)
{
	if (!Sim || !Sim->s2 || SupplyAt < 0 || bPage) return false; bPage = true;
	const Aircraft& Me = *Sim->player; const auto S = [](const std::string& V) { return FString(UTF8_TO_TCHAR(V.c_str())); }; const auto& Q = Me.def->specialWeaponSlots; Out = FResupply();
	Out.Slots = int32(Q.slots); Out.Sp1 = S(Me.loadout.sp1.value_or("")); Out.Sp2 = S(Me.loadout.sp2.value_or("")); Out.bAuto = Auto(); const TArray<FString> Made = Offer(1, Plan.Aircraft); for (const std::string& Id : Q.allowed) if (Made.Contains(S(Id))) Out.Allowed.Add(S(Id)); if (!Out.bAuto) return true;      // 網頁版那 26 款新特殊兵裝 Unreal 沒有，和出擊準備同一份清單
	const bool bBoss = Sim->s2->stage == "boss"; const auto Score = [bBoss](const FString& Id) { const auto* W = WEAPONS(TCHAR_TO_UTF8(*Id)); if (!W) return -1e9; if (bBoss && W->kind == "rail") return 100.; if (bBoss && W->kind == "laser") return 90.; return 25 + FMath::Min(30., W->damage / 15) + FMath::Min(20., W->lockRange / 1000) + W->ammo * .25; };
	TArray<FString> Best = Out.Allowed.FilterByPredicate([&](const FString& Id) { return WEAPONS(TCHAR_TO_UTF8(*Id)) != nullptr; }); Best.StableSort([&](const FString& A, const FString& B) { return Score(A) > Score(B); });
	Out.Sp1 = Out.Slots >= 1 && Best.Num() > 0 ? Best[0] : FString(); Out.Sp2 = Out.Slots >= 2 && Best.Num() > 1 ? Best[1] : FString();
#if !UE_BUILD_SHIPPING
	if (FString T; FParse::Value(FCommandLine::Get(), TEXT("AzrTestArms="), T)) T.Split(TEXT("+"), &Out.Sp1, &Out.Sp2);
#endif
	return true;
}

void FAzrCombat::ResupplyDone(const FString& Sp1, const FString& Sp2)
{
	if (!Sim || !Sim->s2 || SupplyAt < 0) return; const auto Id = [](const FString& V) { return V.IsEmpty() ? std::optional<std::string>() : std::optional<std::string>(TCHAR_TO_UTF8(*V)); };
	Sim->s2->resupplyDone(Id(Sp1), Id(Sp2)); SupplyAt = -1; bPage = false; bTook = bRepair = true; Paths.Reset(); bMoved = true; Hud.Toast("RESUPPLY COMPLETE｜補給完成，返回戰場", 5);
}

/** 補給頁由 AAzrJetPawn::OpenSupply 開。沒有選單的時候（自動測試）沒人來拿：1.8 秒後照原本的兵裝補滿、從邊界進場，不會卡在場外 */
void FAzrCombat::StepResupply(azr::AircraftState& Air)
{
	if (SupplyAt >= 0 && !bPage && Sim->time >= SupplyAt + 1.8) if (FResupply Q; TakeResupply(Q)) ResupplyDone(Q.Sp1, Q.Sp2);
	static double Out = [] { double V = -1; FParse::Value(FCommandLine::Get(), TEXT("AzrTestSupply="), V); return V; }(); if (Out >= 0 && Sim->s2 && Sim->time > Out && SupplyAt < 0) { Out = -1; Air.pos.x = azr::sim::ARENA_HALF * 1.01; }      // 測試用（-AzrTestSupply=秒）：第二關開打這麼久以後搬到戰場外面，測補給頁，只做一次
	if (bMoved) { bMoved = false; Sim->player->state.toCore(Air); }      // 進場的位置要先給外面那架，不然下一步又被拉回場外
}

double FAzrCombat::BeamGlare() const { return Sim && Sim->s2 ? Anzu.Glare(Sim->time) : 0; }
double FAzrCombat::BeamRed() const
{
	if (!Sim || (Sim->s2 && Sim->s2->crashCameraActive())) return 0;
	const double Age = Sim->time - BeamHitAt; return Age >= 0 && Age < .65 ? .53 * (.28 + .72 * FMath::Square(FMath::Cos(Age * 20))) * (1 - Age / .65) : 0;
}

/** 這一步的戰況交給換曲的規則 */
void FAzrCombat::StepBgm()
{
	azrbgm::Now N; N.time = Sim->time; N.wave = Sim->wave; N.waves = int32(Sim->roster.waves.size()); N.over = !Sim->result.empty(); N.defeat = Sim->result == "defeat";
	for (int32 I = N.waves; I-- > 0;) for (const UnitLoadout& U : Sim->roster.waves[I].units) if (U.pilot == "TYRANT") N.cerbWave = I + 1;
	std::vector<Aircraft*> Foes; for (Aircraft* A : Sim->aircraft) if (A->active() && A->faction == "enemy" && A->wave == N.wave) { Foes.push_back(A); if (A->pilot == "TYRANT") N.tyrant = true; }
	N.alive = int32(Foes.size()); N.escorts = N.alive - N.tyrant; N.onHud = anyInHud(*Sim->player, Foes);
	const int32 Was = Tune.cue; Tune.Step(N); if (Tune.cue != Was) UE_LOG(LogTemp, Display, TEXT("配樂：%.1f 秒，%d 號換 %d 號（第 %d 波剩 %d 架）"), Sim->time, Was, Tune.cue, N.wave, N.alive);
}

void FAzrCombat::Events()
{
	const double Now = FPlatformTime::Seconds(); const Aircraft* Me = Sim->player; const auto Boomed = [this](const Vector3& At, double Size) { if (Boom.IsValid()) Boom->Sim.Explosion(P(At), Size); };
	for (size_t I = 0; I < Sim->events.size(); I++)      // 處理中可能又丟出新事件，陣列會搬家：照編號走、先抄一份。對照 src/main.ts 的 dispatch() 和 GameView.ts 的 handleEvent()。聲音也照那裡（Say）
	{
		const SimEvent E = Sim->events[I]; const std::string& T = E.type; if (Radio) Radio->onEvent(E, *Sim); if (CleanShot() && T != "s2beam" && T != "s2lockTone" && T != "objective") continue; Voices(E); Anzu.Event(E, *Sim); Hastur.Event(E, *Sim); if (T == "bldCollapse" && E.pos && Stage3.IsOpen()) Stage3.Fall(E.slot, D(*E.pos));
		if (T == "music" && E.hold) { if (Radio && Sound.IsValid()) Sound->HoldMusic(); }
		else if (T == "music") { if (Radio) { const int32 Was = Tune.cue; Tune.cue = E.cue; Tune.level = Sim->result == "defeat" && E.cue == 1 ? .6 : 1; TuneFade = E.fade.value_or(0); UE_LOG(LogTemp, Display, TEXT("配樂：%.1f 秒，%d 號換 %d 號"), Sim->time, Was, Tune.cue); } }
		else if (T == "objective") { Hud.Objective(E.en, E.zh, Sim->time); UE_LOG(LogTemp, Display, TEXT("任務目標：%.1f 秒，%s"), Sim->time, UTF8_TO_TCHAR(E.zh.c_str())); }
		else if (T == "cineClear") { if (Sound.IsValid()) Sound->Cut(); UE_LOG(LogTemp, Display, TEXT("演出開始：%.1f 秒"), Sim->time); }
		else if (T == "gun") { if (E.owner == Me) { Cam->AddShake(.03); Shake->Pulse(.16, .04, .05, false, Now); } }
		else if (T == "launch") { if (E.owner == Me) { Shake->Pulse(.3, .3, .12, false, Now); if (OwnJet.IsValid()) OwnJet->Launched(); } }
		else if (T == "gunHit") { if (Boom.IsValid()) Boom->Sim.HitSpark(P(*E.pos)); }
		else if (T == "splash") { if (Boom.IsValid()) Boom->Sim.Splash(P(*E.pos)); }
		else if (T == "rail") { if (Boom.IsValid() && E.dir) Boom->Sim.RailShot(P(*E.pos), P(*E.dir)); if (E.owner == Me) { Shake->Pulse(.055, .075, .16, false, Now); Cam->AddShake(.045); } }
		else if (T == "laserStart") { if (E.owner == Me) Shake->Pulse(.08, .12, .2, false, Now); }
		else if (T == "nuke") { if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(World)) Dir->AddCloudNuke(D(*E.pos) * 100); }
		else if (T == "explosion" && E.mpbm) { if (Boom.IsValid() && !Anzu.OwnsBlast(E, *Sim)) Boom->Sim.Mpbm(P(*E.pos), *E.mpbm); if (const double Far = FVector::Dist(D(*E.pos), Eye); Far < 2500) { Cam->AddShake(1.2 * (1 - Far / 2500)); const double Q = 1 - Far / 2500; Shake->Pulse(.6 * Q, .8 * Q, .42, false, Now); } }
		else if (T == "explosion" && E.blue) { if (Boom.IsValid()) Boom->Sim.ExplosionBlue(P(*E.pos), E.size.value_or(1)); if (const double Far = FVector::Dist(D(*E.pos), Eye); Far < 4000) Cam->AddShake(1.4 * (1 - Far / 4000)); }
		else if (T == "s2beam") { if (E.phase == "fire") if (const double Far = FVector::Dist(D(*E.origin), Eye); Far < 20000) { Cam->AddShake(.5 * (1 - Far / 20000)); Shake->Pulse(.4, .6, .5, false, Now); } }
		else if (T == "s2beamHit") BeamHit(E);
		else if (T == "resupply") { SupplyAt = Sim->time; bPage = false; UE_LOG(LogTemp, Display, TEXT("補給：%.1f 秒飛出戰場"), Sim->time); }
		else if (T == "s2down") Cam->AddShake(.8);
		else if (T == "explosion") { if (Boom.IsValid()) { auto& X = Boom->Sim; X.bld = OnBuilding(*E.pos); X.Explosion(P(*E.pos), E.size.value_or(1) * (E.isMissile ? COMMON().boomMissile : COMMON().boomAircraft)); X.bld = false; } if (FVector::Dist(D(*E.pos), Eye) < 400) Cam->AddShake(.5); }
		else if (T == "destroyed")
		{
			if (!E.victim || !E.victim->bossPart) Boomed(*E.pos, (E.victim && E.victim->ground ? 1.6 : 2.4) * COMMON().boomAircraft); if (E.killer == Me) Hud.Band("DESTROYED", true);
			if (InBattle() && E.victim) UE_LOG(LogTemp, Display, TEXT("空戰：%.1f 秒，%s 擊墜 %s（%s），離我 %.0f m"), Sim->time, E.killer ? UTF8_TO_TCHAR(E.killer->label().c_str()) : TEXT("（沒有人）"), UTF8_TO_TCHAR(E.victim->label().c_str()), UTF8_TO_TCHAR(E.cause.c_str()), FVector::Dist(D(*E.pos), D(Me->pos())));
			if (E.killer == Me && E.victim && E.victim->ace && !InCine()) { HitStop = .3; Cam->AddShake(.6); Flash = FMath::Max(Flash, .18); }      // 打下有名號的敵機：頓一下（main.ts:1977）
			if (Aircraft* V = E.victim; V && InBattle() && V != Me && !V->ground)
			{
				const azrw::plane::PlaneState S = Pose(*V); FWreck W; W.Id = V->id; W.Type = Kind(*V); W.Pos = W.Was = D(*E.pos); W.Vel = D(*E.vel) * .8; W.Q = W.WasQ = Facing(S); W.Spin = FVector(FMath::FRandRange(-1.5, 1.5), FMath::FRandRange(-.6, .6), FMath::FRandRange(-3.0, 3.0)); Wrecks.Add(W); Paths.Remove(V->id);
			}
			if (const double Far = FVector::Dist(D(*E.pos), Eye); Far < 1500) { Cam->AddShake(.7 * (1 - Far / 1500)); Flash = FMath::Max(Flash, .32 * (1 - Far / 1500)); }
		}
		else if (T == "damage") { if (E.target == Me) { const bool bGun = E.cause == "GUN"; if (const auto L = HIT_ZONE_LABEL().find(E.part); L != HIT_ZONE_LABEL().end()) Hud.Toast("DAMAGE  " + L->second + (E.part == "cockpit" ? "  DIRECT HIT" : "")); Cam->AddShake(bGun ? .35 : 1.2); if (bGun) Shake->Pulse(COMMON().rumbleGunHit, COMMON().rumbleGunHit, .17, false, Now); else Shake->Pulse(COMMON().rumbleMslHit, COMMON().rumbleMslHit, .55, true, Now); } }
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

void FAzrCombat::Draw(double Frac, const FVector& EyeM, double Dt, double Night)
{
	const azrcpu::FScope Cpu(azrcpu::FightDraw);
	Eye = EyeM; if (!Sim || !Boom.IsValid()) return; azrw::fx::Sim& X = Boom->Sim; X.tracers.clear(); X.jets.clear(); X.lamps.clear(); X.slugs.clear(); X.beams.clear();
	const double MyBack = (Frac - 1) / 60; if (Sim->cheats.freezeAll) Frac = 1;      // 全部停住時就畫在停的地方，不在前後兩步之間來回跳
	const double Back = (Frac - 1) / 60;      // 畫的是前一步和這一步之間
	{ const azrcpu::FScope Cpu2(azrcpu::Boss); Anzu.Draw(*Sim, Back, Dt, EyeM, White()); } if (CleanShot()) { if (Sim->s2) { const auto& S = *Sim->s2; const FVector B = D(S.pos) + D(S.vel) * Back; UE_LOG(LogTemp, Display, TEXT("錄影每格,%.4f,%.3f,%.3f,%.3f,%.4f,%.3f,%.3f,%.3f,%d,%.2f"), Sim->time + Back, B.X, B.Y, B.Z, FMath::RadiansToDegrees(FMath::Atan2(S.vel.x, -S.vel.z)), EyeM.X, EyeM.Y, EyeM.Z, int32(S.beam.firing), S.beam.charge); } if (Sky.IsValid()) { Sky->Begin(); Sky->End(); } if (Arms.IsValid()) Arms->Missiles({}); return; } BeamSparks(Dt);
	// 曳光彈（Effects.ts setTracers）：光條長 .06 秒的距離；剛出砲口的，尾端留在砲口
	const int32 N = FMath::Min(int32(Sim->bullets.size()), 600); double Best = 4e6; int32 Near = -1; TArray<FVector> At; At.Reserve(N);
	for (int32 I = 0; I < N; I++)
	{
		const Bullet& B = Sim->bullets[I]; const FVector H = D(Mix(B.prev, B.pos, Frac)), V = D(B.vel); constexpr double L = .06; const double Age = B.age + Back; FVector Tail = V * L; if (Age < L * 1.2 && B.owner) if (const FVector S = (V - D(B.owner->vel())) * FMath::Max(0.0, Age) * .95; S.SizeSquared() < Tail.SizeSquared()) Tail = S;
		X.tracers.push_back({{H.X, H.Y, H.Z}, {H.X - Tail.X, H.Y - Tail.Y, H.Z - Tail.Z}}); At.Add(H); if (const double Q = FVector::DistSquared(H, EyeM); Q < Best) { Best = Q; Near = I; }
	}
	if (Near >= 0) { FVector Sum(0); int32 C = 0; for (const FVector& H : At) if (FVector::DistSquared(H, At[Near]) < 90000) { Sum += H; C++; } Sum /= C; azrw::fx::Sim::Lamp L; L.p = {Sum.X, Sum.Y, Sum.Z}; L.g = .761f; L.b = .478f; L.cd = 2e5 * FMath::Min(1.0, C / 12.0); X.lamps.push_back(L); }
	for (const Slug& S : Sim->slugs) { if (X.slugs.size() >= 64) break; const FVector H = D(Mix(S.prev, S.pos, Frac)), V = D(S.vel).GetSafeNormal(), E = H - V * FMath::Min(140.0, FVector::Dist(H, D(S.start))); X.slugs.push_back({{H.X, H.Y, H.Z}, {E.X, E.Y, E.Z}}); }      // 光條長 140 公尺，剛射出時短一點
	for (const Aircraft* A : Sim->aircraft) if (A->weapons->laser.on && A->active()) { azrw::fx::Sim::Beam B = Beam(*A); const FVector S = D(A->vel()) * (A == Sim->player ? MyBack : Back); B.s = {B.s.x + S.X, B.s.y + S.Y, B.s.z + S.Z}; X.beams.push_back(B); }
	// 飛彈：彈體、火箭尾焰、最近兩枚照亮四周
	TArray<FTransform> Shots; struct FBurn { double D; FVector P; }; TArray<FBurn> Burn;
	for (const Missile* M : Sim->missiles)
	{
		const FVector O = D(Mix(M->prev, M->pos, Frac)), F = D(M->dir); Shots.Add(FTransform(FRotationMatrix::MakeFromX(F).ToQuat(), O * 100, FVector(M->owner && M->owner->ground ? 1.3 : 1)));      // 地對空飛彈大三成（GameView.ts:451）
		if (M->age >= M->def->burnTime) continue;
		const FVector T = O - F * 1.5; X.jets.push_back({{T.X, T.Y, T.Z}, {-F.X, -F.Y, -F.Z}, .12, FMath::FRandRange(.85, 1.15)}); Burn.Add({FVector::DistSquared(O, EyeM), O - F * 3});
	}
	Burn.Sort([](const FBurn& A, const FBurn& B) { return A.D < B.D; });
	for (int32 I = 0; I < FMath::Min(2, Burn.Num()); I++) { azrw::fx::Sim::Lamp L; L.p = {Burn[I].P.X, Burn[I].P.Y, Burn[I].P.Z}; L.g = .439f; L.b = .188f; L.cd = 2400; L.range = 140; L.ground = true; X.lamps.push_back(L); }
	if (Sky.IsValid())
	{
		const azrcpu::FScope Cpu2(azrcpu::Planes); Sky->Begin(); const double Sight = COMMON().visualRangeFt * .3048;      // 60,000 ft 以外不畫（抬頭顯示照樣有框）
		for (const Aircraft* A : Sim->aircraft) if (const auto* W = Paths.Find(A->id); W && FVector::Dist(D(A->pos()), EyeM) <= Sight) Sky->Fly(A->id, Kind(*A), **W, (*W)->End() + Back, Dt, EyeM * 100, Night);
		for (const FWreck& W : Wrecks) Sky->Wreck(W.Id, W.Type, FTransform(FQuat::Slerp(W.WasQ, W.Q, Frac), FMath::Lerp(W.Was, W.Pos, Frac)));
		static const bool bLineup = FParse::Param(FCommandLine::Get(), TEXT("AzrTestLineup"));
		if (bLineup)      // 測試用：六架敵機、僚機的模型排在自機前方慢慢轉，近看外形和塗裝
		{
			const FVector O = D(Sim->player->pos()), F = D(Sim->player->state.fwd), U = FVector::UpVector, Rt = FVector::CrossProduct(U, F).GetSafeNormal(); int32 I = 0;
			for (const TCHAR* T : {TEXT("Su-30"), TEXT("Su-35"), TEXT("Su-47"), TEXT("Su-57"), TEXT("F/A-18"), TEXT("F-14")}) { const double Side = (I % 3 - 1) * 24, Up = I < 3 ? 16 : 4; Sky->Wreck(90000 + I, T, FTransform(FQuat(U, F.HeadingAngle() + Sim->time * .5 + I), O + F * 45 + Rt * Side + U * Up)); I++; }
		}
		Sky->End();
	}
	if (Plasma.IsValid())      // 暴君的電漿匿蹤（GameView.ts updatePlasma：解放後 cloakT > 0 的期間）
	{
		const Aircraft* Ty = nullptr; for (const Aircraft* A : Sim->aircraft) if (A->pilot == "TYRANT" && A->active()) { Ty = A; break; }
		TyrantBody.Reset(); if (Ty) if (const auto* W = Paths.Find(Ty->id); W) { const azrw::plane::PlaneState S = (*W)->At((*W)->End() + Back); TyrantBody = FTransform(Facing(S), FVector(S.pos.x, S.pos.y, S.pos.z)); }
		const bool bNear = TyrantBody && FVector::Dist(TyrantBody->GetLocation(), EyeM) <= COMMON().visualRangeFt * .3048;      // 飛機本身也是這麼遠才畫
		Plasma->Draw(bNear ? TyrantBody.GetPtrOrNull() : nullptr, Ty && Ty->plasmaOn(), Dt, EyeM, MPerPx);
	}
	if (const azrcpu::FScope Cpu2(azrcpu::Units); Units.IsValid()) Units->Draw(Back, EyeM, MPerPx);
	{
		TOptional<FTransform>& Body = HasturBody; Body.Reset(); if (const HasturDirector* M = Sim->m3.get(); M && M->hastur) if (const auto* W = Paths.Find(M->hastur->id)) { const azrw::plane::PlaneState S = (*W)->At((*W)->End() + Back); Body = FTransform(Facing(S), FVector(S.pos.x, S.pos.y, S.pos.z)); }
		Hastur.Draw(*Sim, Body.GetPtrOrNull(), Back, Dt, EyeM, !Sim->nukeWaves.empty());
	}
	if (!Arms.IsValid()) return;
	Arms->Missiles(Shots); TArray<FTransform> Boards;
	if (Range) for (const RangeTarget* T : Range->targets) Boards.Add(FTransform(FRotator(-FMath::RadiansToDegrees(T->angle), 0, 0), D(T->foot) * 100, FVector(T->scale)));
	Arms->Boards(Boards);
}

void FAzrCombat::DrawHud(azr::HudList& Out, const azr::AircraftState& Now, const azr::HudView& View, double Dt, double Frac) {
	if (!Sim) return; const double E = Radio ? Radio->emp : 0; if (InCrash()) { Out.Clear(); return; }      // 墜毀鏡頭整個抬頭顯示都清掉（main.ts 2578）
	 if (InCine()) { Hud.Cine(Out, *Sim, Radio.Get(), View, E, Dt); return; }
	Hud.where = [this, Back = Sim->cheats.freezeAll ? 0 : (Frac - 1) / 60](const Aircraft& A)      // 和 Draw 畫機身的算法同一套
	{
		if (const auto* W = Paths.Find(A.id)) { const azrw::plane::PlaneState S = (*W)->At((*W)->End() + Back); return azr::V3(S.pos.y, S.pos.z, -S.pos.x); }
		const Vector3& P = A.pos(); const Vector3& V = A.bossPart && Sim->s2 ? Sim->s2->vel : A.vel(); return azr::V3(P.x + V.x * Back, P.y + V.y * Back, P.z + V.z * Back);
	};
	Hud.Build(Out, *Sim, Range.Get(), Now, View, Dt); if (Radio) Hud.Story(Out, *Sim, Radio.Get(), View, E); Hud.Stage2(Out, *Sim, View, Dt); Glitch.Apply(Out, Range ? 0 : Interference(), FPlatformTime::Seconds(), Dt, View.w, View.h);
}
void FAzrCombat::ViewDir(const azr::V3& V) { if (Sim && !InCine()) Sim->viewDir = Vector3(V.x, V.y, V.z); }
const azr::V3* FAzrCombat::TrackPoint() { const Aircraft* T = Sim ? Sim->player->target : nullptr; if (!T || !T->active()) return nullptr; Track = azr::V3(T->pos().x, T->pos().y, T->pos().z); return &Track; }

FString FAzrCombat::Report() const
{
	if (!Sim) return FString(); const Aircraft& Me = *Sim->player; const WeaponSlot* W = Me.weapons->current(); const LockState* L = Me.weapons->locks.empty() ? nullptr : &Me.weapons->locks[0]; const auto S = [](const std::string& V) { return FString(UTF8_TO_TCHAR(V.c_str())); };
	return FString::Printf(TEXT("兵裝 %s、目標 %s（%.0f m）、鎖定 %.0f%%%s、空中飛彈 %d 枚、砲彈 %d 發、開砲 %.0f 發中 %.0f、飛彈 %.0f 枚中 %.0f、標靶命中 %d、熱焰彈放 %.0f 次"), W ? *S(W->def->name) : TEXT("無"), Me.target ? *S(Me.target->def->shortName) : TEXT("無"), Me.target ? Me.target->pos().distanceTo(Me.pos()) : 0.0, L ? L->progress * 100 : 0.0, L && L->locked ? TEXT("（鎖定）") : TEXT(""), int32(Sim->missiles.size()), int32(Sim->bullets.size()), Me.stats.gunFired, Me.stats.gunHits, Me.stats.mslFired, Me.stats.mslHits, Range ? Range->totalHits : 0, double(Me.stats.flaresUsed)) + (Mode != EAzrFight::Battle ? FString() : FString::Printf(TEXT("、第 %d 波、場上敵機 %d 架、還剩 %d 架、我擊墜 %.0f 架、耐久 %.0f%%、朝我來的飛彈 %d 枚、殘骸 %d、近的敵機 %.0f m%s"), Sim->wave, Sim->enemiesOnField(), Sim->enemiesRemaining(), double(Me.stats.kills), Hull() * 100, int32(Me.incoming.size()), Wrecks.Num(), [this, &Me]() { double B = 1e9; for (const Aircraft* A : Sim->enemies()) if (A->active()) B = FMath::Min(B, A->pos().distanceTo(Me.pos())); return B; }(), Sim->result.empty() ? TEXT("") : *(TEXT("、結果 ") + S(Sim->result) + TEXT(" ") + S(Sim->resultReason))));
}

double FAzrCombat::NukeWhite() const
{
	double K = 0; if (Sim) for (const auto& W : Sim->nukeWaves) if (W.t < 1.8) K = FMath::Max(K, 1 - FMath::SmoothStep(.3, 1.8, W.t)); return K;
}
