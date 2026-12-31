// 出擊準備：機體 → 兵裝 → 任務（關卡、天氣、難度、出擊、自由飛行、工具）和兵裝清單
//   照網頁版 src/ui/Screens.ts preflight()、src/ui/WeaponPicker.ts、src/styles.css 的 .acui／.wpick；座標是 1920×1080 量到的，和網頁版不同的地方見 ue/docs/menu.md
//   這一頁自己管游標（步驟、列），不用 SAzrMenu 平常的「找最近一格」；FItem 只給滑鼠點
#include "Ui/AzrMenuPaint.h"
#include "Game/AzrSortie.h"

namespace
{
using namespace azr::sim;
const TCHAR* const Sorties[] = {TEXT("D01"), TEXT("D02"), TEXT("D02S"), TEXT("D03M"), TEXT("D03")};
const TCHAR* const Levels[] = {TEXT("easy"), TEXT("normal"), TEXT("hard"), TEXT("ace")};
const TCHAR* const SkyNames[] = {TEXT("照起飛設定檔"), TEXT("晴天"), TEXT("超級好天氣"), TEXT("雲海")};      // 順序同 azrw::TakeoffSky
const TCHAR* const SlotNames[] = {TEXT("STD 標準飛彈"), TEXT("SP1 特殊兵裝"), TEXT("SP2 特殊兵裝")};
const TCHAR* const ToolNames[] = {TEXT("主選單"), TEXT("儲存"), TEXT("讀取"), TEXT("恢復預設"), TEXT("JSON"), TEXT("任務腳本"), TEXT("參數調整")};
constexpr int32 ToolCount = 7, ToolsReady = 4;      // 後三個這一版還沒有
FString U(const std::string& S) { return UTF8_TO_TCHAR(S.c_str()); }
const std::vector<AircraftDefinition*>& Planes() { static const std::vector<AircraftDefinition*> L = AircraftRegistry::listFor("ally"); return L; }
const AircraftDefinition& Plane(const FString& Id) { for (const AircraftDefinition* D : Planes()) if (U(D->id) == Id) return *D; return *Planes()[0]; }
int32 PlaneAt(const FString& Id) { for (size_t I = 0; I < Planes().size(); I++) if (U(Planes()[I]->id) == Id) return int32(I); return 0; }
const WeaponDefinition* Weapon(const FString& Id) { return Id.IsEmpty() ? nullptr : WEAPONS(TCHAR_TO_UTF8(*Id)); }
FString Label(const FString& Id) { const WeaponDefinition* W = Weapon(Id); return W ? U(W->label) : FString(TEXT("— 不掛載")); }
template <int32 N> int32 At1(const TCHAR* const (&L)[N], const FString& V) { for (int32 I = 0; I < N; I++) if (V == L[I]) return I; return 0; }
FString Knots(double Ms) { FString S = FString::FromInt(int32(FMath::FloorToDouble(Ms * 1.94384 + .5))); if (S.Len() > 3) S.InsertAt(S.Len() - 3, ','); return S + TEXT(" kt"); }
FString Num(double V) { return FString::SanitizeFloat(V, 0); }
constexpr FColor Amber(0xff, 0xc9, 0x4a), Deep(16, 34, 60), Text1(0xc5, 0xd3, 0xdf), Blue(0x3b, 0x9c, 0xff);
const FStop OnRow[] = {{0, FColor(0x1a, 0x62, 0xd6), 1}, {.55f, FColor(0x37, 0x97, 0xff), 1}, {1, FColor(70, 160, 255), .3f}};
}

#define M const_cast<SAzrMenu*>(this)
void SAzrMenu::SortieReset() { SStep = SRow = STool = 0; bPick = false; for (bool& B : bMoreWas) B = true; }

// ================================================================= 操作
void SAzrMenu::SortieStep(int32 To, int32 ToRow)
{
	if (To > 0 && !FAzrSortie::CanFly(Opt->aircraft)) { Host.Click(); SStep = 0; SRow = 0; Say(FString::Printf(TEXT("%s 尚未開放，請選 F-14"), *Opt->aircraft), true); return; }
	SStep = To; SRow = ToRow; Host.Click(); Say(FString());
}
void SAzrMenu::SortieChange(int32 D)
{
	const auto Turn = [D](int32 I, int32 N) { return (I + D + N) % N; };
	if (SStep == 0) { const int32 I = PlaneAt(Opt->aircraft), J = I + D; if (J >= 0 && J < int32(Planes().size()) && J / 2 == I / 2) Opt->aircraft = U(Planes()[J]->id); }      // 兩欄的格子：左右在同一列裡移動
	else if (SStep == 1)
	{
		TArray<FString> C = Host.Choices(SRow); if (SRow) C.Remove(Opt->arms[3 - SRow].IsEmpty() ? FString(TEXT("-")) : Opt->arms[3 - SRow]);      // 兩格特殊兵裝不能一樣，都不掛可以
		if (C.Num()) Opt->arms[SRow] = C[Turn(FMath::Max(0, C.IndexOfByKey(Opt->arms[SRow])), C.Num())]; Host.Carry();
	}
	else if (SRow == 0) Opt->mission = Sorties[Turn(At1(Sorties, Opt->mission), UE_ARRAY_COUNT(Sorties))];
	else if (SRow == 1) Opt->freeSky = Turn(Opt->freeSky, UE_ARRAY_COUNT(SkyNames));
	else if (SRow == 2) Opt->difficulty = Levels[Turn(At1(Levels, Opt->difficulty), UE_ARRAY_COUNT(Levels))];
	else if (SRow == 5) STool = Turn(STool, ToolCount);
	else return;
	Host.Click(); Say(FString());
}
void SAzrMenu::SortieMove(int32 Dx, int32 Dy)
{
	if (bPick)
	{
		const TArray<FPickItem> L = PickItems(SRow); if (Dx) { PickTo(PickAt + Dx); return; } if (!L.IsValidIndex(PickAt)) return;      // 左右：清單順序的前後一格，列尾接下一列頭
		const FVector2f C = L[PickAt].R.GetCenter(); int32 Best = -1; float Score = 1e9f;
		for (int32 I = 0; I < L.Num(); I++) { const FVector2f V = L[I].R.GetCenter() - C; const float Along = V.Y * Dy; if (I == PickAt || Along <= 4) continue; const float Q = Along * 3 + FMath::Abs(V.X); if (Q < Score) { Score = Q; Best = I; } }
		if (Best >= 0) PickTo(Best); return;
	}
	if (Dx) { SortieChange(Dx); return; }
	if (SStep == 0) { const int32 J = PlaneAt(Opt->aircraft) + Dy * 2; if (J >= 0 && J < int32(Planes().size())) { Opt->aircraft = U(Planes()[J]->id); Host.Click(); Say(FString()); } return; }
	const int32 K = FMath::Clamp(SRow + Dy, 0, SStep == 1 ? 2 : 5); if (K != SRow) { SRow = K; Host.Click(); }
}
void SAzrMenu::SortieOk()
{
	if (bPick) { PickTake(PickAt); return; }
	if (SStep < 2) SortieStep(SStep + 1, SStep == 1 ? 3 : 0); else if (SRow == 3) SortieGo(false); else if (SRow == 4) SortieGo(true); else if (SRow == 5) SortieTool(STool); else SortieMove(0, 1);
}
void SAzrMenu::SortieBack()
{
	Host.Click(); if (bPick) { bPick = false; return; }
	if (SStep > 0) { SStep--; SRow = 0; Say(FString()); } else Host.Menu();
}
void SAzrMenu::SortieGo(bool bFree)
{
	Host.Click(); if (!FAzrSortie::CanFly(Opt->aircraft)) { SStep = 0; SRow = 0; Say(FString::Printf(TEXT("%s 尚未開放，請選 F-14"), *Opt->aircraft), true); return; }
	if (!bFree && !FAzrSortie::Ready(Opt->mission)) { Say(TEXT("這一關還在做，現在不能出擊。先選 D01、D02，或按自由飛行"), true); return; }
	Host.Go(bFree);
}
void SAzrMenu::SortieTool(int32 I)
{
	STool = I; Host.Click(); if (I == 0) { Host.Menu(); return; } if (I == 1) { Host.Changed(); Say(TEXT("已儲存編成")); return; }
	if (I >= ToolsReady) { Say(FString::Printf(TEXT("「%s」這一版還沒有"), ToolNames[I]), true); return; }
	FSettings From; if (I == 2) From.Load(); for (int32 A = 0; A < 3; A++) Opt->arms[A] = From.arms[A]; Opt->aircraft = From.aircraft; Opt->mission = From.mission; Opt->difficulty = From.difficulty; Opt->freeSky = From.freeSky; Host.Carry(); Say(I == 2 ? TEXT("已讀取儲存的編成") : TEXT("已恢復預設編隊"));
}
void SAzrMenu::PickOpen(int32 Slot)
{
	if ((SStep != 1 && Now != EAzrPage::Supply) || bPick) return; SRow = Slot; bPick = true; Host.Click(); const TArray<FPickItem> L = PickItems(Slot); PickAt = FMath::Max(0, L.IndexOfByPredicate([&](const FPickItem& I) { return I.Id == Arm(Slot); }));
}
void SAzrMenu::PickTake(int32 I) { const TArray<FPickItem> L = PickItems(SRow); Host.Click(); bPick = false; if (L.IsValidIndex(I)) { Arm(SRow) = L[I].Id; if (Now == EAzrPage::Sortie) Host.Carry(); Say(FString()); } }
void SAzrMenu::PickTo(int32 I) { I = FMath::Clamp(I, 0, PickItems(SRow).Num() - 1); if (I != PickAt) { PickAt = I; Host.Click(); } }
/** 滑鼠真的移動時，清單跟著選到底下那一格 */
void SAzrMenu::SortieHover() { if (!bPick) return; const TArray<FPickItem> L = PickItems(SRow); for (int32 I = 0; I < L.Num(); I++) if (L[I].R.IsInside(Mouse)) PickTo(I); }
/** 方向、確定、返回以外的鍵：Tab／△ 開清單，PageUp・PageDown／L1・R1 在清單裡換組、平常換機體，打字母直接跳 */
void SAzrMenu::SortieKeys(const FAzrMenuKeys& K)
{
	bool Pad[3] = {}; if (Info.Sticks) for (const azr::StickState& D : *Info.Sticks) if (D.standard) for (int32 I = 0; I < 3; I++) Pad[I] |= D.btn[3 + I];
	bool Hit[3]; for (int32 I = 0; I < 3; I++) { Hit[I] = Pad[I] && !bMoreWas[I]; bMoreWas[I] = Pad[I]; }
	if (!bPick)
	{
		if (Hit[0] || K.bList) PickOpen(SRow);
		else if (Hit[1] || Hit[2]) { const int32 I = PlaneAt(Opt->aircraft) + (Hit[2] ? 1 : -1); if (I >= 0 && I < int32(Planes().size()) && I / 2 == PlaneAt(Opt->aircraft) / 2) { Opt->aircraft = U(Planes()[I]->id); Host.Click(); Say(FString()); } }
		return;
	}
	const TArray<FPickItem> L = PickItems(SRow); if (!L.IsValidIndex(PickAt)) return;
	if (const int32 D = (Hit[2] || K.bNext ? 1 : 0) - (Hit[1] || K.bPrev ? 1 : 0))
	{
		TArray<int32> First; int32 Mine = 0; for (int32 I = 0; I < L.Num(); I++) { if (!I || L[I].Group != L[I - 1].Group) First.Add(I); if (I == PickAt) Mine = First.Num() - 1; }
		if (First.IsValidIndex(Mine + D)) PickTo(First[Mine + D]);
	}
	if (K.bHome) PickTo(0); if (K.bEnd) PickTo(L.Num() - 1);
	for (const TCHAR C : K.Letters + K.Typed) for (int32 S = 1; S <= L.Num(); S++) if (const int32 I = (PickAt + S) % L.Num(); !L[I].Id.IsEmpty() && FChar::ToUpper(L[I].Id[0]) == C) { PickTo(I); break; }
}

// ================================================================= 畫面
void SAzrMenu::Sortie(FPainter& P, TArray<FItem>& Items) const
{
	const float W = Wide, C1 = (W - 74) * 1.55f / 2.55f, Px = 46 + C1, Pw = W - 74 - C1, Ix = Px + 18, Iw = Pw - 36; const AircraftDefinition& Def = Plane(Opt->aircraft); const FString Id = U(Def.id); const bool bFly = FAzrSortie::CanFly(Id);
	const auto Hit = [&](const TCHAR* Name, float X, float Y, float Wd, float H, TFunction<void()> F) { if (!bPick) Items.Add({Name, FBox2f(FVector2f(X, Y), FVector2f(X + Wd, Y + H)), MoveTemp(F)}); };
	const auto Over = [&](float X, float Y, float Wd, float H) { return !bPick && FBox2f(FVector2f(X, Y), FVector2f(X + Wd, Y + H)).IsInside(Mouse); };
	const auto Flat = [&](float X, float Y, float Wd, float H, float Cl, float Cr, const FColor& C, float Al) { const FStop S[] = {{0, C, Al}, {1, C, Al}}; P.Skew(X, Y, Wd, H, Cl, Cr, S); };

	// ---- 背景、最上面的步驟
	P.Box(0, 0, W, 1080, FColor(5, 12, 24)); if (P.Out) P.Image(Face->Big(TEXT("sortie_back"), 1920, 1080), 0, 0, W, 1080);
	P.Text(TEXT("SORTIE BRIEFING"), 28, 38.4f, 11.5f, Regular, Ac::Cyan, .85f, 3.68f);
	const TCHAR* Tab1[] = {TEXT("機體 AIRCRAFT"), TEXT("兵裝 ARMAMENT"), TEXT("任務 MISSION")}; float Tw[3], Tx = W - 28 - 8; for (int32 I = 0; I < 3; I++) { Tw[I] = 78 + P.Width(Tab1[I], 15, Semi, 1.8f); Tx -= Tw[I]; }
	for (int32 I = 0; I < 3; I++)
	{
		const bool bOn = I == SStep, bDone = I < SStep; const FColor C = bOn ? White : bDone ? Ac::Cyan : Ac::Dim; const float Al = bOn || bDone ? 1 : .6f;
		if (bOn) { const FStop S[] = {{0, FColor(0x16, 0x58, 0xc8), 1}, {.55f, FColor(0x2f, 0x8c, 0xff), 1}, {1, FColor(80, 170, 255), .55f}}; P.Skew(Tx, 16, Tw[I], 42, 14, 14, S); P.Halo(Tab1[I], Tx + 52, 37, 15, Semi, 1.8f, FColor(160, 220, 255), .9f, 4); } else Flat(Tx, 16, Tw[I], 42, 14, 14, bDone ? FColor(20, 52, 90) : FColor(12, 26, 46), bDone ? .7f : .72f);
		P.Round(Tx + 22, 26, 22, 22, 11, Black, 0, C, Al); P.Text(FString::FromInt(I + 1), Tx + 32.1f, 37, 12, Bold, C, Al, 0, 0); P.Text(Tab1[I], Tx + 52, 37, 15, Semi, C, Al, 1.8f); Hit(TEXT("step"), Tx, 16, Tw[I], 42, [this, I]() { M->SortieStep(I, 0); }); Tx += Tw[I] + 4;
	}
	const FStop Ln[] = {{0, FColor(120, 190, 255), .75f}, {.6f, FColor(120, 190, 255), .15f}, {1, FColor(120, 190, 255), 0}}; P.Gradient(28, 69, W - 56, 1, Ln);

	// ---- 左邊：機名、預覽、編隊
	const float Vy = 178.5f, Vh = 782.7f; const FString Name = U(Def.displayName), Short = U(Def.shortName); P.Silver(Name, 28, 100, 72.5f, 50, 5); P.Text(U(Def.role), 42 + P.Width(Name, 50, Serif, 5), 149, 11.5f, Regular, Ac::Cyan, .85f, 3.68f);
	FString Wp; for (const FString& A : Opt->arms) if (const WeaponDefinition* D = Weapon(A)) Wp += (Wp.IsEmpty() ? TEXT("") : TEXT(" · ")) + U(D->name); P.Text(Wp, 28 + C1, 148.5f, 13, Regular, Ac::Cyan, 1, 1.82f, 1);
	if (P.Out)
	{
		P.Image(Face->Big(TEXT("sortie_stage"), 1122, 783), 28, Vy, C1, Vh); P.Clip(28, Vy, C1, Vh); const float Ww = P.Width(Short, 260, Serif, 10.4f); P.Hollow(Short, 28 + (C1 - Ww) / 2, 539.2f, 260, Serif, 10.4f, FColor(140, 200, 255), .13f);
		const FString File = TEXT("plane_") + U(Def.gltf) + (P.K > 1.05f ? TEXT("_4k") : TEXT("")); const float Iw1 = 1122 * Vh / 789; const TSharedPtr<FSlateDynamicImageBrush>& Pic = Face->Big(File, 1122, 789); P.Image(Pic, 28 + (C1 - Iw1) / 2, Vy, Iw1, Vh, 1, bFly ? 1 : .38f); P.Unclip();
		for (int32 I = 0; I < 4; I++) { const float X = I & 1 ? 28 + C1 - 26 : 28, Y = I & 2 ? Vy + Vh - 26 : Vy; const FColor C(150, 210, 255); P.Box(X, I & 2 ? Y + 24 : Y, 26, 2, C, .85f); P.Box(I & 1 ? X + 24 : X, I & 2 ? Y : Y + 2, 2, 24, C, .85f); }
	}
	if (!bFly)      // 還不能選的機體【提案】：飛機壓暗，中間一條寫明，才不會以為是壞掉
	{
		const float By = Vy + Vh - 150; const FString T = Short + TEXT(" 尚未開放"); const FStop S[] = {{0, FColor(5, 12, 24), 0}, {.25f, FColor(5, 12, 24), .82f}, {.75f, FColor(5, 12, 24), .82f}, {1, FColor(5, 12, 24), 0}}, E[] = {{0, Amber, 0}, {.5f, Amber, .7f}, {1, Amber, 0}};
		P.Gradient(28, By, C1, 78, S); P.Gradient(28, By, C1, 1, E); P.Gradient(28, By + 77, C1, 1, E); const float Wt = P.Width(T, 24, Bold, 2.4f), X = 28 + (C1 - Wt - 32) / 2;
		P.Lock(X + 10, By + 27, 24, Amber); P.Text(T, X + 32, By + 28, 24, Bold, Ac::Silver, 1, 2.4f); P.Text(TEXT("可以先看性能，出擊請選 F-14"), 28 + C1 / 2, By + 57, 14, Regular, Ac::Silver, .8f, 0, 0);
	}
	static const MissionRoster Team = defaultRoster(); float Cx = 28;
	for (size_t I = 0; I < Team.allies.size(); I++) { const FString B = I ? U(Team.allies[I].callsign) : FString(TEXT("LEAD")), N = I ? U(AircraftRegistry::get(Team.allies[I].aircraft).shortName) : Short; const float Bw = P.Width(B, 13, Semi, .78f), Wd = 28.7f + Bw + P.Width(N, 13); Flat(Cx, 969.2f, Wd, 26.8f, 8, 8, FColor(12, 28, 50), .7f); P.Text(B, Cx + 12, 981.7f, 13, Semi, Ac::Cyan, 1, .78f); P.Text(N, Cx + 14.7f + Bw, 981.7f, 13, Regular, Ac::Dim, .6f); Cx += Wd + 6; }

	// ---- 右邊的面板：右上、左下切角
	const FStop Bg[] = {{0, FColor(14, 32, 58), .82f}, {1, FColor(6, 14, 28), .9f}}; const float Ys[] = {100, 122, 974, 996}; P.Strip(Ys, [&](float Y) { return FVector2f(Px + FMath::Max(0.f, Y - 974), Px + Pw - FMath::Max(0.f, 122 - Y)); }, [&](float Y) { return At(Bg, (Y - 100) / 896); }, true);
	P.Box(Px, 100, Pw - 22, 1, Ac::Edge, .26f); P.Box(Px + Pw - 1, 122, 1, 874, Ac::Edge, .26f); P.Box(Px + 22, 995, Pw - 22, 1, Ac::Edge, .26f); P.Box(Px, 100, 1, 874, Ac::Edge, .26f); const FStop Top[] = {{0, Blue, 1}, {1, Blue, 0}}; P.Gradient(Px, 100, Pw * .6f, 2, Top);
	const auto Head = [&](const TCHAR* S, float Yc)
	{
		const float Dx[] = {Ix - 1.45f, Ix + 3.5f, Ix + 8.45f}; P.Glow(Ix, Yc - 3.5f, 7, 7, FColor(70, 160, 255), .55f, 9); P.Strip(Dx, [&](float X) { const float T = 4.95f - FMath::Abs(X - Dx[1]); return FVector2f(Yc - T, Yc + T); }, [](float) { return Blue; });
		const float Wd = P.Text(S, Ix + 17, Yc, 11.5f, Semi, Ac::Cyan, 1, 3.91f); const FStop L[] = {{0, Ac::Edge, .26f}, {1, Ac::Edge, 0}}; P.Gradient(Ix + 27 + Wd, Yc, Iw - 27 - Wd, 1, L);
	};
	const auto Cell = [&](float X, float Y, float Wd, float H, const FString& K, const FString& V, float Kp, float Vp, float Dx, EWeight Vw, float Sp, const FColor& Vc) { P.Box(X, Y, Wd, H, FColor(14, 30, 54), .6f); P.Box(X, Y, Wd, 1, Ac::Edge, .26f); P.Text(K, X + Dx, Y + (Kp > 10.6f ? 13.5f : 11.5f), Kp, Regular, Ac::Dim, .6f); P.Text(V, X + Dx, Y + (Kp > 10.6f ? 33.4f : 27.7f), Vp, Vw, Vc, 1, Sp); };
	float Note = 690;
	if (SStep == 0)
	{
		Head(TEXT("選擇機體"), 124); const float Bw = (Iw - 8) / 2;
		for (size_t I = 0; I < Planes().size(); I++)
		{
			const AircraftDefinition& D = *Planes()[I]; const FString Pid = U(D.id); const bool bOn = Pid == Id, bOpen = FAzrSortie::CanFly(Pid); const float X = Ix + (I & 1) * (Bw + 8), Y = 143.7f + 62 * (I / 2);
			if (bOn && bOpen) { const FStop S[] = {{0, FColor(0x1a, 0x62, 0xd6), 1}, {.5f, FColor(0x37, 0x97, 0xff), 1}, {1, FColor(70, 160, 255), .35f}}; P.Skew(X, Y, Bw, 57, .01f, 12, S); } else if (bOn) { const FStop S[] = {{0, FColor(58, 68, 82), 1}, {.5f, FColor(74, 86, 102), 1}, {1, FColor(74, 86, 102), .35f}}; P.Skew(X, Y, Bw, 57, .01f, 12, S); P.Box(X, Y, 3, 57, Amber); } else if (!bOpen) Flat(X, Y, Bw, 57, .01f, 12, FColor(16, 24, 36), Over(X, Y, Bw, 57) ? .85f : .5f); else { const bool bHi = Over(X, Y, Bw, 57); Flat(X, Y, Bw, 57, .01f, 12, bHi ? FColor(30, 64, 110) : Deep, bHi ? .75f : .6f); }
			P.Text(U(D.shortName), X + 14, Y + 18, 18, Serif, Ac::Silver, bOpen || bOn ? 1 : .55f, 1.44f); P.Text(U(D.role), X + 14, Y + 39.5f, 12, Regular, bOn ? FColor(235, 245, 255) : Ac::Dim, bOn ? .85f : .6f);
			if (!bOpen) { P.Text(TEXT("尚未開放"), X + Bw - 24, Y + 18, 13, Semi, Amber, 1, 0, 1); P.Lock(X + Bw - 34 - P.Width(TEXT("尚未開放"), 13, Semi), Y + 17, 15, Amber); }
			Hit(TEXT("plane"), X, Y, Bw, 57, [this, Pid]() { Opt->aircraft = Pid; Host.Click(); Say(FString()); });
		}
		Head(TEXT("PERFORMANCE"), 279.7f); float Y = 299.3f;
		for (const RelativeStat& S : relativeStats(Def)) { P.Text(U(S.key), Ix, Y + 8.5f, 13, Regular, Ac::Dim, .6f); const float Bx = Ix + 58, Wd = Iw - 58, F = Wd * FMath::RoundToFloat(float(S.v) * 100) / 100; P.Cells(Bx, Y + 5.5f, Wd, 8, 12, 9, Ac::Edge, .13f); P.Glow(Bx, Y + 5.5f, F, 8, FColor(90, 180, 255), .85f, 4, .75f); P.Cells(Bx, Y + 5.5f, F, 8, 12, 9, FColor(0xa6, 0xe1, 0xff), 1); Y += 24.85f; }
		const FString Psm = !Def.supportsPSM ? TEXT("—") : Def.psm && Def.psm->type == "kulbit" ? TEXT("Kulbit") : TEXT("Cobra");
		const FString Facts[][2] = {{TEXT("極速（高空）"), Knots(Def.maxSpeed)}, {TEXT("極速（海平面）"), Knots(Def.maxSpeedSL.value_or(Def.maxSpeed))}, {TEXT("巡航"), Knots(Def.cruiseSpeed)}, {TEXT("最低可控"), Knots(Def.minControllableSpeed)}, {TEXT("最大過載"), Num(Def.maxG) + TEXT(" G")}, {TEXT("耐久"), Num(Def.maxHP)},
			{TEXT("機砲"), Num(Def.gunAmmo) + TEXT(" 發")}, {TEXT("熱焰彈"), Num(Def.flareCount)}, {TEXT("發動機"), Def.engineCount == 1 ? TEXT("單發") : TEXT("雙發")}, {TEXT("過失速機動"), Psm}};
		const float Fw = (Iw - 18) / 4; for (int32 I = 0; I < 10; I++) Cell(Ix + (I % 4) * (Fw + 6), 501.1f + 56.1f * (I / 4), Fw, 50.1f, Facts[I][0], Facts[I][1], 11, 16, 7, Bold, .64f, Ac::Silver);
	}
	const auto Row = [&](int32 I, float Y, float H, const FString& Lab, const FString& Val, const FString& Sub, bool bStd, TFunction<void()> Open)
	{
		const bool bOn = I == SRow; if (bOn) P.Skew(Ix, Y, Iw, H, .01f, 14, OnRow); else Flat(Ix, Y, Iw, H, .01f, 14, Deep, .55f); P.Box(Ix, Y, 3, H, bOn ? White : bStd ? Ac::Cyan : Ac::Edge, bOn || bStd ? 1 : .3f);
		P.Text(Lab, Ix + 15, Y + 22, 11.5f, Regular, bOn ? White : Ac::Cyan, bOn ? 1 : .85f, 3.68f); const FColor Ar = bOn ? White : Ac::Cyan; P.Tri(Ix + 30, Y + 49.7f, 10, 12, -1, Ar); P.Tri(Ix + Iw - 27.5f, Y + 49.7f, 10, 12, 1, Ar);
		const float Vw = P.Width(Val, 18, Bold, .54f), Tot = Vw + (Open ? 23 : 0), X = Ix + 55.7f + (Iw - 108.3f - Tot) / 2; P.Text(Val, X, Y + 49.6f, 18, Bold, Ink, 1, .54f); if (Open) for (int32 L = -1; L <= 1; L++) P.Box(X + Vw + 6, Y + 49 + L * 5, 13, 2, Ink);      // ☰
		if (!Sub.IsEmpty()) P.Text(Sub, Ix + 15, Y + 76.6f, 12.5f, Regular, bOn ? FColor(235, 245, 255) : Ac::Dim, bOn ? .85f : .6f);
		Hit(TEXT("prev"), Ix + 8, Y + 30, 46, 40, [this, I]() { M->SRow = I; M->SortieChange(-1); }); Hit(TEXT("next"), Ix + Iw - 54, Y + 30, 46, 40, [this, I]() { M->SRow = I; M->SortieChange(1); }); if (Open) Hit(TEXT("open"), X - 20, Y + 34, Tot + 40, 32, MoveTemp(Open));
		Hit(TEXT("row"), Ix, Y, Iw, H, [this, I]() { if (SRow != I) { M->SRow = I; Host.Click(); } });
	};
	if (SStep == 1)
	{
		Head(TEXT("選擇兵裝"), 124); for (int32 I = 0; I < 3; I++) Row(I, 143.7f + 82.15f * I, 73.2f, SlotNames[I], Label(Opt->arms[I]), FString(), I == 0, [this, I]() { M->PickOpen(I); });
		const WeaponDefinition* D = Weapon(Opt->arms[SRow]); const int32 N = P.Para(D ? U(D->description) : FString(TEXT("這個槽位不掛載兵裝")), Ix, 392.2f, Iw, 13.5f, 19.6f, D ? Text1 : Ac::Dim, D ? 1 : .6f); float Y = 392.2f + 19.6f * N + 8;
		if (D)
		{
			const FString Chips[][2] = {{TEXT("鎖定距離"), FString::Printf(TEXT("%.1f km"), D->lockRange / 1000)}, {TEXT("鎖定時間"), Num(D->lockTime) + TEXT(" s")}, {TEXT("同時鎖定"), Num(D->multiLock)}, {TEXT("速度"), D->kind == "laser" ? FString(TEXT("光速")) : FString::Printf(TEXT("%d kt"), int32(FMath::FloorToDouble(D->speed * 1.94384 + .5)))},
				{TEXT("轉向"), Num(D->turnRate) + TEXT("°/s")}, {TEXT("威力"), Num(D->damage)}, {TEXT("彈數"), Num(D->ammo)}, {TEXT("抗熱焰"), FString::Printf(TEXT("%d%%"), int32(FMath::FloorToDouble(D->flareResist * 100 + .5)))}};
			const float Fw = (Iw - 12) / 4; for (int32 I = 0; I < 8; I++) Cell(Ix + (I % 4) * (Fw + 4), Y + 45.1f * (I / 4), Fw, 41.1f, Chips[I][0], Chips[I][1], 10.5f, 13, 6, Semi, 0, Ink); Y += 90;
		}
		Note = Y + 20;
	}
	if (SStep == 2)
	{
		Head(TEXT("任務設定"), 124); const std::string Key = FAzrSortie::Key(Opt->mission); const bool bReady = FAzrSortie::Ready(Opt->mission), bSearch = Opt->mission == TEXT("D02S"); float Y = 143.7f;
		const auto Mi = MISSIONS().find(Key); const FString Lab = (Mi == MISSIONS().end() ? Opt->mission : U(Mi->second.label)) + (bSearch ? TEXT("｜直接開打（測試）") : TEXT("")); const FString Sub = !bReady ? FString(TEXT("這一關的 Unreal 版還在做，現在不能出擊")) : bSearch ? FString(TEXT("跳過開場與兩波護航機，LUMEN 1～4 直接出現在 Stingray 附近開打")) : FString();
		float H = Sub.IsEmpty() ? 73.2f : 95.3f; Row(0, Y, H, TEXT("關卡"), Lab, Sub, false, nullptr); Y += H + 9;
		const auto En = MISSION_ENV().find(Key == "D03M" ? "D03" : Key); Row(1, Y, 95.3f, TEXT("天氣（自由飛行）"), SkyNames[Opt->freeSky], En == MISSION_ENV().end() ? FString() : TEXT("只管自由飛行。這一關固定：") + U(En->second.label) + TEXT("，時間走 8 倍速"), false, nullptr); Y += 104.3f;
		const auto Df = DIFFICULTIES().find(TCHAR_TO_UTF8(*Opt->difficulty)); Row(2, Y, 95.3f, TEXT("難度"), Df == DIFFICULTIES().end() ? Opt->difficulty : U(Df->second.label), Df == DIFFICULTIES().end() ? FString() : U(Df->second.desc), false, nullptr); Y += 104.3f;
		{
			const bool bOn = SRow == 3; const float Was = P.A; if (!bReady) P.A *= .45f; const FStop Go[] = {{0, FColor(150, 60, 10), .85f}, {.7f, FColor(210, 110, 30), .6f}, {1, FColor(255, 160, 60), .15f}}, GoOn[] = {{0, FColor(0xff, 0x7a, 0x1a), 1}, {.6f, FColor(0xff, 0xb2, 0x4a), 1}, {1, FColor(255, 200, 120), .5f}};
			P.Skew(Ix, Y, Iw, 55.7f, .01f, 14, bOn ? TConstArrayView<FStop>(GoOn) : TConstArrayView<FStop>(Go)); P.Box(Ix, Y, 3, 55.7f, FColor(0xff, 0xb0, 0x4a)); const FColor C = bOn ? FColor(0x2a, 0x0e, 0) : FColor(0xff, 0xe2, 0xc8), C2 = bOn ? C : FColor(255, 220, 190);
			const float Bw = P.Width(TEXT("出擊"), 26, Serif, 7.8f) + 34, Sw = P.Width(TEXT("SORTIE"), 13.33f, Regular, 2.67f), X = Ix + (Iw - Bw - 12 - Sw) / 2; P.Text(TEXT("出擊"), X, Y + 27.5f, 26, Serif, C, 1, 7.8f); P.Tri(X + Bw - 19, Y + 28.5f, 17, 20, 1, C); P.Text(TEXT("SORTIE"), X + Bw + 12, Y + 31.5f, 13.33f, Regular, C2, bOn ? 1 : .75f, 2.67f); P.A = Was;
			Hit(TEXT("go"), Ix, Y, Iw, 55.7f, [this]() { M->SRow = 3; M->SortieGo(false); }); Y += 64.7f;
		}
		{
			const bool bOn = SRow == 4; if (bOn) P.Skew(Ix, Y, Iw, 41.2f, .01f, 14, OnRow); else Flat(Ix, Y, Iw, 41.2f, .01f, 14, Deep, .55f); P.Box(Ix, Y, 3, 41.2f, bOn ? White : Ac::Edge, bOn ? 1 : .3f);
			const float Bw = P.Width(TEXT("自由飛行"), 16, Bold, 1.6f), Sw = P.Width(TEXT("FREE FLIGHT"), 13.33f, Regular, 2.67f), X = Ix + (Iw - Bw - 12 - Sw) / 2; P.Text(TEXT("自由飛行"), X, Y + 20.5f, 16, Bold, Ink, 1, 1.6f); P.Text(TEXT("FREE FLIGHT"), X + Bw + 12, Y + 21.5f, 13.33f, Regular, Ac::Dim, bOn ? 1 : .6f, 2.67f);
			Hit(TEXT("free"), Ix, Y, Iw, 41.2f, [this]() { M->SRow = 4; M->SortieGo(true); }); Y += 50.2f;
		}
		const bool bOn = SRow == 5; if (bOn) P.Skew(Ix, Y, Iw, 47, .01f, 14, OnRow); else Flat(Ix, Y, Iw, 47, .01f, 14, Deep, .55f); P.Box(Ix, Y, 3, 47, bOn ? White : Ac::Edge, bOn ? 1 : .3f); P.Text(TEXT("工具"), Ix + 15, Y + 23.1f, 11.5f, Regular, bOn ? White : Ac::Cyan, bOn ? 1 : .85f, 3.68f); float X = Ix + 55.4f;
		for (int32 I = 0; I < ToolCount; I++)
		{
			const float Bw = 18 + P.Width(ToolNames[I], 13), Was = P.A; const bool bSel = bOn && I == STool; if (I >= ToolsReady) P.A *= .45f;
			P.Round(X, Y + 9, Bw, 29, 0, bSel ? FColor(0x37, 0x97, 0xff) : bOn ? FColor(10, 24, 46) : Deep, bSel ? 1 : .7f, White, bSel ? 1 : 0, bSel ? 1.5f : 0); P.Text(ToolNames[I], X + 9, Y + 23.5f, 13, Regular, bSel ? White : Ac::Silver); P.A = Was;      // 網頁版選到的那格和整列同一個藍，看不出選到哪，這裡加一圈白框
			Hit(TEXT("tool"), X, Y + 9, Bw, 29, [this, I]() { M->SRow = 5; M->SortieTool(I); }); X += Bw + 5;
		}
		Hit(TEXT("toolrow"), Ix, Y, Iw, 47, [this]() { M->SRow = 5; }); Note = Y + 66;
	}
	if (!Status.IsEmpty()) P.Text(Status, Ix, Note, 14, Regular, bStatusErr ? Hostile : Ok);

	// ---- 最下面：上一步、說明、下一步
	const FStop Ft[] = {{0, Ac::Edge, 0}, {.5f, Ac::Edge, .26f}, {1, Ac::Edge, 0}}; P.Gradient(28 + (W - 56) * .1f, 1022, (W - 56) * .8f, 1, Ft);
	const auto Nav = [&](float X, const TCHAR* S, int32 Dir, const FColor& C, TFunction<void()> F, float Fade = 1)
	{
		const float Was = P.A; P.A *= Fade;
		const FString T(S); const float Tx1 = P.Width(T, 14, Semi, 1.12f), X0 = X + (104 - Tx1 - 14) / 2; const bool bHi = Over(X, 1030, 104, 38); Flat(X, 1030, 104, 38, 10, 10, bHi ? FColor(30, 64, 110) : FColor(12, 26, 46), .8f); P.Box(X + 10, 1030, 94, 1, FColor(120, 190, 255), .45f); P.Box(X, 1067, 94, 1, FColor(120, 190, 255), .45f);
		P.Text(T, Dir < 0 ? X0 + 14 : X0, 1049, 14, Semi, C, 1, 1.12f); P.Tri(Dir < 0 ? X0 + 5 : X0 + Tx1 + 9, 1049.5f, 8, 10, Dir, C); P.A = Was; Hit(TEXT("nav"), X, 1030, 104, 38, MoveTemp(F));
	};
	Nav(28, SStep ? TEXT("上一步") : TEXT("主選單"), -1, FColor(0xdb, 0xe9, 0xf7), [this]() { M->SortieBack(); }); if (SStep < 2) Nav(W - 132, TEXT("下一步"), 1, White, [this]() { M->SortieOk(); }, bFly ? 1.f : .45f);
	P.Text(SStep == 0 ? TEXT("↑↓ ←→ 換機體　Enter／× 下一步　Esc／○ 主選單") : SStep == 1 ? TEXT("↑↓ 選槽位　←→ 換兵裝　△／Tab 或點兵裝名稱：兵裝清單　Enter／× 下一步　Esc／○ 上一步") : TEXT("↑↓ 選項目　←→ 改設定／選工具　Enter／× 確定　Esc／○ 上一步"), W / 2, 1048.7f, 13.5f, Regular, Ac::Dim, .6f, 1.62f, 0);
	if (bPick) PickList(P, Items);
}

FString& SAzrMenu::Arm(int32 Slot) const { return Now == EAzrPage::Supply && Slot ? M->Supplies.Sp[Slot - 1] : Opt->arms[Slot]; }

// ================================================================= 第二關飛出戰場的補給（Screens.ts resupplyPage）
void SAzrMenu::Supply(FPainter& P, TArray<FItem>& Items) const
{
	const float X0 = (Wide - 380) / 2, X = X0 + 25; TArray<FItem> Mine; P.Box(0, 0, Wide, 1080, FColor(8, 14, 22), .72f); P.Round(X0, 353.9f, 380, 372.3f, 3, Panel, 1, Line); P.Box(X0, 353.9f, 380, 4, Signal);
	P.Text(TEXT("補給｜RESUPPLY"), X, 401.4f, 30, Bold, Ink, 1, .3f); P.Para(TEXT("已離開戰場。彈藥、機砲、熱焰彈、機體耐久全部補滿，可以更換特殊兵裝。補給不花時間：回到戰場時，ANZU 與所有單位都在離開時的位置。"), X, 439.4f, 330, 16, 23.2f, Muted);
	for (int32 I = 0; I < 2; I++) Button(P, Mine, FString::Printf(TEXT("su%d"), I + 1), X, 548.1f + 55 * I, 330, 45, FString::Printf(TEXT("SP%d 特殊兵裝：%s　　"), I + 1, *Label(Supplies.Sp[I])), 16, LookNormal, I < Supplies.Slots ? TFunction<void()>([this, I]() { M->PickOpen(I + 1); }) : TFunction<void()>());
	for (int32 I = 0; I < 2; I++) { const float Tw = P.Width(FString::Printf(TEXT("SP%d 特殊兵裝：%s　　"), I + 1, *Label(Supplies.Sp[I])), 16, Semi); for (int32 Bar = -1; Bar <= 1; Bar++) P.Box(X + 165 + Tw / 2 - 14.5f, 569.6f + 55 * I + Bar * 5, 13, 2, Ink, I < Supplies.Slots ? 1 : .45f); }      // ☰
	Button(P, Mine, TEXT("su:go"), X, 658.1f, 330, 45, TEXT("補給完成，返回戰場"), 16, LookPrimary, [this]() { Host.SupplyDone(); }, true);
	if (bPick) PickList(P, Items); else Items.Append(MoveTemp(Mine));
}

/** 清單的內容和每一格的位置。分組：不掛載、標準飛彈／特殊兵裝；Top、Height 傳回整個視窗的上緣和高度 */
TArray<SAzrMenu::FPickItem> SAzrMenu::PickItems(int32 Slot, float* Top, float* Height) const
{
	TArray<FPickItem> L; TArray<FString> C; if (Now == EAzrPage::Supply) { C = Supplies.Allowed; C.Add(FString()); } else C = Host.Choices(Slot); if (Slot && !Arm(3 - Slot).IsEmpty()) C.Remove(Arm(3 - Slot));
	for (const FString& Id : C) if (const WeaponDefinition* D = Weapon(Id)) L.Add({Id, U(D->label), TEXT("彈數 ") + Num(D->ammo), D->category == "standard" ? TEXT("標準飛彈") : TEXT("特殊兵裝"), U(D->description)}); else L.Insert({FString(), TEXT("— 不掛載"), FString(), TEXT("不掛載"), TEXT("這個槽位不掛載兵裝")}, 0);
	const float Dw = FMath::Min(1180.f, Wide * .96f), Gw = Dw - 48, X0 = (Wide - Dw) / 2 + 21; const int32 Cols = FMath::Max(1, int32((Gw + 6) / 206)); const float Iw = (Gw - 6 * (Cols - 1)) / Cols; float Y = 60; int32 K = 0;
	for (int32 I = 0; I < L.Num(); I++)
	{
		const float H = L[I].Sub.IsEmpty() ? 36 : 54; if (!I || L[I].Group != L[I - 1].Group) { Y += (I ? (L[I - 1].Sub.IsEmpty() ? 36 : 54) : 0) + 29.4f; K = 0; } else if (++K % Cols == 0) Y += H + 6;
		const float X = X0 + (K % Cols) * (Iw + 6); L[I].R = FBox2f(FVector2f(X, Y), FVector2f(X + Iw, Y + H));
	}
	const float Tall = (L.Num() ? Y + L.Last().R.GetSize().Y : Y) + 104, Off = FMath::Max(8.f, (1080 - Tall) / 2); for (FPickItem& I : L) { I.R.Min.Y += Off; I.R.Max.Y += Off; } if (Top) *Top = Off; if (Height) *Height = Tall; return L;
}

void SAzrMenu::PickList(FPainter& P, TArray<FItem>& Items) const
{
	float Y0 = 0, H = 0; const TArray<FPickItem> L = PickItems(SRow, &Y0, &H); const float Dw = FMath::Min(1180.f, Wide * .96f), X0 = (Wide - Dw) / 2, X = X0 + 21, Ih = Dw - 42;
	P.Box(0, 0, Wide, 1080, FColor(8, 14, 22), .72f); P.Round(X0, Y0, Dw, H, 3, Panel, 1, Line); P.Box(X0, Y0, Dw, 4, Signal); P.Text(SlotNames[SRow], X, Y0 + 37.6f, 24, Bold, Ink, 1, .24f);
	P.Round(X0 + Dw - 87, Y0 + 20, 66, 40, 3, FColor(0xff, 0x6a, 0x55), 1, FColor(0xff, 0x8a, 0x78)); P.Text(TEXT("關閉"), X0 + Dw - 54, Y0 + 40, 16, Bold, FColor(0x1a, 5, 0), 1, 0, 0); Items.Add({TEXT("close"), FBox2f(FVector2f(X0 + Dw - 87, Y0 + 20), FVector2f(X0 + Dw - 21, Y0 + 60)), [this]() { M->SortieBack(); }});
	for (int32 I = 0; I < L.Num(); I++)
	{
		const FPickItem& Q = L[I]; const FVector2f A = Q.R.Min, Z = Q.R.GetSize(); const bool bOn = I == PickAt, bCur = Q.Id == Arm(SRow); if (!I || Q.Group != L[I - 1].Group) P.Text(Q.Group, X, A.Y - 12.9f, 12, Bold, Muted, 1, .72f);
		P.Round(A.X, A.Y, Z.X, Z.Y, 3, Panel2, 1, Line); if (bOn) { P.Box(A.X, A.Y, Z.X, Z.Y, Signal, .14f); P.Frame(A.X - 2, A.Y - 2, Z.X + 4, Z.Y + 4, 3, Signal); } if (bCur) P.Box(A.X, A.Y, 4, Z.Y, bOn ? Signal : Ok);      // 網頁的 .on 寫在 .cur 後面，選到時左邊線也是黃的
		const float Tx = A.X + (bCur ? 14 : 11);
		P.Text(Q.Label, Tx, A.Y + 18, 14, Bold, Ink); if (!Q.Sub.IsEmpty()) P.Text(Q.Sub, Tx, A.Y + 38.5f, 11, Regular, Muted); Items.Add({TEXT("pick"), Q.R, [this, I]() { M->PickTake(I); }});
	}
	const float Dy = Y0 + H - 94; P.Box(X, Dy, 3, 41.6f, Signal); if (L.IsValidIndex(PickAt)) P.Para(L[PickAt].Desc, X + 13, Dy, Ih - 13, 13, 19.5f, Ink);
	P.Text(TEXT("方向鍵／十字鍵 移動　Enter／× 選定　Esc／○ 取消　L1・R1／PageUp・PageDown 換組　打字母 直接跳"), X, Dy + 56, 12, Regular, Muted);
	Items.Add({TEXT("body"), FBox2f(FVector2f(X0, Y0), FVector2f(X0 + Dw, Y0 + H)), []() {}}); Items.Add({TEXT("shade"), FBox2f(FVector2f(0, 0), FVector2f(Wide, 1080)), [this]() { M->SortieBack(); }});
}
#undef M
