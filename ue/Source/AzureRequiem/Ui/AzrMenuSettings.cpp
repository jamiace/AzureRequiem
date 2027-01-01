#include "Ui/AzrMenuSettings.h"
#include "Dom/JsonObject.h"
#include "Misc/ConfigCacheIni.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

namespace azrui
{
const FPadAction PadActions[azr::PA_Count] = {
	{"pitchAxis", TEXT("俯仰"), TEXT("左搖桿 上下"), true, false}, {"rollAxis", TEXT("滾轉"), TEXT("左搖桿 左右"), true, false}, {"lookX", TEXT("觀察 左右"), TEXT("右搖桿 左右"), true, false}, {"lookY", TEXT("觀察 上下"), TEXT("右搖桿 上下"), true, false},
	{"throttle", TEXT("加速／後燃器"), TEXT("R2"), false, true}, {"brake", TEXT("減速／空氣煞車"), TEXT("L2"), false, true}, {"yawL", TEXT("左偏航"), TEXT("L1"), false, false}, {"yawR", TEXT("右偏航"), TEXT("R1"), false, false},
	{"target", TEXT("切換目標／長按追蹤"), TEXT("△"), false, false}, {"weapon", TEXT("切換兵裝"), TEXT("□"), false, false}, {"gun", TEXT("機砲"), TEXT("×"), false, false}, {"fire", TEXT("發射選定武器"), TEXT("○"), false, false},
	{"radar", TEXT("雷達距離切換"), TEXT("觸控板按下"), false, false}, {"radarAlt", TEXT("雷達距離切換（替代鍵）"), TEXT("Create"), false, false}, {"view", TEXT("視角切換"), TEXT("R3"), false, false}, {"l3", TEXT("熱焰彈（與 R3 同按）"), TEXT("L3"), false, false},
	{"dUp", TEXT("僚機：集中攻擊"), TEXT("方向鍵 ↑"), false, false}, {"dDown", TEXT("僚機：掩護玩家"), TEXT("方向鍵 ↓"), false, false}, {"dLeft", TEXT("僚機：分散交戰"), TEXT("方向鍵 ←"), false, false}, {"dRight", TEXT("僚機：特殊兵裝開關"), TEXT("方向鍵 →"), false, false}, {"pause", TEXT("暫停／設定"), TEXT("Options"), false, false}};

const FKeyAction KeyActions[27] = {
	{"pitchUp", TEXT("抬頭（拉桿）"), "KeyS"}, {"pitchDown", TEXT("低頭（推桿）"), "KeyW"}, {"rollL", TEXT("左滾"), "KeyA"}, {"rollR", TEXT("右滾"), "KeyD"}, {"yawL", TEXT("左偏航"), "KeyQ"}, {"yawR", TEXT("右偏航"), "KeyE"},
	{"throttle", TEXT("加速（按住即後燃器）"), "ShiftLeft"}, {"brake", TEXT("減速／空氣煞車"), "KeyX"}, {"highG", TEXT("High-G（或同時按 加速+減速）"), "KeyC"}, {"autoLevel", TEXT("自動回正（或同時按 Q+E）"), "KeyH"},
	{"gun", TEXT("機砲"), "Space"}, {"fire", TEXT("發射選定武器"), "KeyF"}, {"weapon", TEXT("切換兵裝"), "KeyR"}, {"target", TEXT("切換目標／長按追蹤"), "KeyT"}, {"flare", TEXT("熱焰彈"), "KeyG"}, {"radar", TEXT("雷達距離切換"), "KeyM"}, {"view", TEXT("視角切換"), "KeyV"},
	{"lookL", TEXT("觀察 左"), "ArrowLeft"}, {"lookR", TEXT("觀察 右"), "ArrowRight"}, {"lookU", TEXT("觀察 上"), "ArrowUp"}, {"lookD", TEXT("觀察 下"), "ArrowDown"},
	{"dUp", TEXT("僚機：集中攻擊"), "Digit1"}, {"dDown", TEXT("僚機：掩護玩家"), "Digit2"}, {"dLeft", TEXT("僚機：分散交戰"), "Digit3"}, {"dRight", TEXT("僚機：特殊兵裝開關"), "Digit4"}, {"pause", TEXT("暫停／設定"), "Escape"}, {"debug", TEXT("除錯面板"), "Backquote"}};

static const TArray<TPair<FString, FKey>>& KeyTable()
{
	static const TArray<TPair<FString, FKey>> T = [] {
		TArray<TPair<FString, FKey>> R; const auto Add = [&R](const TCHAR* C, const FKey& K) { R.Emplace(FString(C), K); };
		for (TCHAR C = 'A'; C <= 'Z'; C++) R.Emplace(FString::Printf(TEXT("Key%c"), C), FKey(*FString::Chr(C)));
		const FKey Digit[] = {EKeys::Zero, EKeys::One, EKeys::Two, EKeys::Three, EKeys::Four, EKeys::Five, EKeys::Six, EKeys::Seven, EKeys::Eight, EKeys::Nine}, Pad[] = {EKeys::NumPadZero, EKeys::NumPadOne, EKeys::NumPadTwo, EKeys::NumPadThree, EKeys::NumPadFour, EKeys::NumPadFive, EKeys::NumPadSix, EKeys::NumPadSeven, EKeys::NumPadEight, EKeys::NumPadNine};
		for (int32 I = 0; I < 10; I++) { R.Emplace(FString::Printf(TEXT("Digit%d"), I), Digit[I]); R.Emplace(FString::Printf(TEXT("Numpad%d"), I), Pad[I]); }
		for (int32 I = 1; I <= 12; I++) R.Emplace(FString::Printf(TEXT("F%d"), I), FKey(*FString::Printf(TEXT("F%d"), I)));
		Add(TEXT("ShiftLeft"), EKeys::LeftShift); Add(TEXT("ShiftRight"), EKeys::RightShift); Add(TEXT("ControlLeft"), EKeys::LeftControl); Add(TEXT("ControlRight"), EKeys::RightControl); Add(TEXT("AltLeft"), EKeys::LeftAlt); Add(TEXT("AltRight"), EKeys::RightAlt);
		Add(TEXT("Space"), EKeys::SpaceBar); Add(TEXT("Enter"), EKeys::Enter); Add(TEXT("Escape"), EKeys::Escape); Add(TEXT("Backspace"), EKeys::BackSpace); Add(TEXT("Tab"), EKeys::Tab); Add(TEXT("CapsLock"), EKeys::CapsLock);
		Add(TEXT("ArrowLeft"), EKeys::Left); Add(TEXT("ArrowRight"), EKeys::Right); Add(TEXT("ArrowUp"), EKeys::Up); Add(TEXT("ArrowDown"), EKeys::Down); Add(TEXT("Insert"), EKeys::Insert); Add(TEXT("Delete"), EKeys::Delete); Add(TEXT("Home"), EKeys::Home); Add(TEXT("End"), EKeys::End); Add(TEXT("PageUp"), EKeys::PageUp); Add(TEXT("PageDown"), EKeys::PageDown);
		Add(TEXT("Backquote"), EKeys::Tilde); Add(TEXT("Minus"), EKeys::Hyphen); Add(TEXT("Equal"), EKeys::Equals); Add(TEXT("BracketLeft"), EKeys::LeftBracket); Add(TEXT("BracketRight"), EKeys::RightBracket); Add(TEXT("Backslash"), EKeys::Backslash); Add(TEXT("Semicolon"), EKeys::Semicolon); Add(TEXT("Quote"), EKeys::Apostrophe); Add(TEXT("Comma"), EKeys::Comma); Add(TEXT("Period"), EKeys::Period); Add(TEXT("Slash"), EKeys::Slash);
		Add(TEXT("NumpadAdd"), EKeys::Add); Add(TEXT("NumpadSubtract"), EKeys::Subtract); Add(TEXT("NumpadMultiply"), EKeys::Multiply); Add(TEXT("NumpadDivide"), EKeys::Divide); Add(TEXT("NumpadDecimal"), EKeys::Decimal); return R; }();
	return T;
}
FKey KeyOf(const FString& Code) { for (const auto& P : KeyTable()) if (P.Key == Code) return P.Value; return EKeys::Invalid; }
FString CodeOf(const FKey& Key) { for (const auto& P : KeyTable()) if (P.Value == Key) return P.Key; return FString(); }
FString KeyName(const FString& Code)
{
	FString S = Code; if (S.StartsWith(TEXT("Key"), ESearchCase::CaseSensitive)) S.RightChopInline(3); else if (S.StartsWith(TEXT("Digit"), ESearchCase::CaseSensitive)) S.RightChopInline(5);
	const TCHAR* R[][2] = {{TEXT("ShiftLeft"), TEXT("左 Shift")}, {TEXT("ShiftRight"), TEXT("右 Shift")}, {TEXT("ArrowLeft"), TEXT("←")}, {TEXT("ArrowRight"), TEXT("→")}, {TEXT("ArrowUp"), TEXT("↑")}, {TEXT("ArrowDown"), TEXT("↓")}, {TEXT("Backquote"), TEXT("`")}, {TEXT("Escape"), TEXT("Esc")}, {TEXT("Space"), TEXT("空白鍵")}};
	for (const auto& P : R) if (S == P[0]) return P[1]; return S;
}
FString BindName(const azr::PadBind& B) { return B.button ? FString::Printf(TEXT("按鍵 %d"), B.i) : FString::Printf(TEXT("軸 %d%s"), B.i, B.full ? TEXT("（扳機）") : B.s < 0 ? TEXT("（反向）") : TEXT("")); }

azr::PadBind FSettings::Pad(int32 A) const { const azr::PadBind* B = gamepadBindings.Find(PadActions[A].Id); return B ? *B : azr::DefaultPad(azr::PadAct(A)); }
FString FSettings::Key(int32 A) const { const FString* K = keyBindings.Find(KeyActions[A].Id); return K ? *K : FString(KeyActions[A].Code); }

/** 每一項：名稱、位置、範圍（網頁版設定頁滑桿的範圍） */
struct FNum { const TCHAR* Key; double FSettings::* V; double Lo, Hi; };
struct FFlag { const TCHAR* Key; bool FSettings::* V; };
static const FNum Nums[] = {{TEXT("sensitivity"), &FSettings::sensitivity, .5, 1.5}, {TEXT("deadzone"), &FSettings::deadzone, 0, .4}, {TEXT("triggerThreshold"), &FSettings::triggerThreshold, 0, .4}, {TEXT("abThreshold"), &FSettings::abThreshold, .6, 1}, {TEXT("renderScale"), &FSettings::renderScale, .7, 1},
	{TEXT("volume"), &FSettings::volume, 0, 1}, {TEXT("musicVolume"), &FSettings::musicVolume, 0, 1}, {TEXT("flightVolume"), &FSettings::flightVolume, 0, 1}, {TEXT("sfxVolume"), &FSettings::sfxVolume, 0, 1.5}, {TEXT("gunVolume"), &FSettings::gunVolume, 0, 3}, {TEXT("voiceVolume"), &FSettings::voiceVolume, 0, 1}};
static const TCHAR* const ArmKeys[] = {TEXT("std"), TEXT("sp1"), TEXT("sp2")};
static const FFlag Flags[] = {{TEXT("invertPitch"), &FSettings::invertPitch}, {TEXT("vibration"), &FSettings::vibration}, {TEXT("adaptiveTriggers"), &FSettings::adaptiveTriggers}, {TEXT("voice"), &FSettings::voice}, {TEXT("cameraShake"), &FSettings::cameraShake}, {TEXT("showFps"), &FSettings::showFps}};

FString FSettings::ToJson() const
{
	const TSharedRef<FJsonObject> O = MakeShared<FJsonObject>(), P = MakeShared<FJsonObject>(), K = MakeShared<FJsonObject>();
	for (const FFlag& F : Flags) O->SetBoolField(F.Key, this->*F.V); for (const FNum& N : Nums) O->SetNumberField(N.Key, FMath::RoundToDouble(this->*N.V * 1000) / 1000);
	for (int32 I = 0; I < 3; I++) O->SetStringField(ArmKeys[I], arms[I]);
	O->SetStringField(TEXT("aircraft"), aircraft); O->SetStringField(TEXT("mission"), mission); O->SetStringField(TEXT("difficulty"), difficulty); O->SetNumberField(TEXT("freeSky"), freeSky);
	for (const auto& B : gamepadBindings) { const TSharedRef<FJsonObject> J = MakeShared<FJsonObject>(); J->SetStringField(TEXT("t"), B.Value.button ? TEXT("b") : TEXT("a")); J->SetNumberField(TEXT("i"), B.Value.i); if (!B.Value.button) { J->SetNumberField(TEXT("s"), B.Value.s); J->SetBoolField(TEXT("full"), B.Value.full); } P->SetObjectField(B.Key, J); }
	for (const auto& B : keyBindings) K->SetStringField(B.Key, B.Value);
	O->SetObjectField(TEXT("gamepadBindings"), P); O->SetObjectField(TEXT("keyBindings"), K); FString S; FJsonSerializer::Serialize(O, TJsonWriterFactory<>::Create(&S)); return S;
}
bool FSettings::FromJson(const FString& Text)
{
	TSharedPtr<FJsonObject> O; if (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), O) || !O.IsValid()) return false;
	for (const FFlag& F : Flags) O->TryGetBoolField(F.Key, this->*F.V); double V; for (const FNum& N : Nums) if (O->TryGetNumberField(N.Key, V)) this->*N.V = FMath::Clamp(V, N.Lo, N.Hi);
	for (int32 I = 0; I < 3; I++) O->TryGetStringField(ArmKeys[I], arms[I]);      // 認不得的名字由 FAzrCombat::Arm 換掉
	const auto Pick = [&](const TCHAR* Key, FString& To, std::initializer_list<const TCHAR*> Ok) { FString S; if (O->TryGetStringField(Key, S)) for (const TCHAR* K : Ok) if (S == K) To = S; };
	Pick(TEXT("aircraft"), aircraft, {TEXT("F/A-18"), TEXT("F-22"), TEXT("F-35"), TEXT("F-14"), TEXT("Su-30"), TEXT("Su-35"), TEXT("Su-47"), TEXT("Su-57")}); Pick(TEXT("mission"), mission, {TEXT("D01"), TEXT("D02"), TEXT("D02S"), TEXT("D03M"), TEXT("D03")}); Pick(TEXT("difficulty"), difficulty, {TEXT("easy"), TEXT("normal"), TEXT("hard"), TEXT("ace")}); if (O->TryGetNumberField(TEXT("freeSky"), V)) freeSky = FMath::Clamp(int32(V), 0, 3);
	const TSharedPtr<FJsonObject>* P;
	if (O->TryGetObjectField(TEXT("gamepadBindings"), P))
	{
		gamepadBindings.Reset();
		for (const FPadAction& A : PadActions)
		{
			const TSharedPtr<FJsonObject>* J; FString T; double I = -1, S = 1; if (!(*P)->TryGetObjectField(FString(A.Id), J) || !(*J)->TryGetStringField(TEXT("t"), T) || !(*J)->TryGetNumberField(TEXT("i"), I)) continue;
			azr::PadBind B; B.button = T == TEXT("b"); B.i = int(I); (*J)->TryGetNumberField(TEXT("s"), S); B.s = S < 0 ? -1 : 1; (*J)->TryGetBoolField(TEXT("full"), B.full); if (B.i >= 0 && B.i < (B.button ? 128 : 8)) gamepadBindings.Add(A.Id, B);
		}
	}
	if (O->TryGetObjectField(TEXT("keyBindings"), P)) { keyBindings.Reset(); FString C; for (const FKeyAction& A : KeyActions) if ((*P)->TryGetStringField(FString(A.Id), C) && KeyOf(C).IsValid()) keyBindings.Add(A.Id, C); }
	return true;
}
static FString SaveFile() { return FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("azr_settings.json")); }
void FSettings::Load()
{
	if (FString T; FFileHelper::LoadFileToString(T, *SaveFile(), FFileHelper::EHashOptions::None, FILEREAD_Silent)) { FromJson(T); return; }
	const TCHAR* Sec = TEXT("AzrControls"); double D;      // 以前的位置
	GConfig->GetBool(Sec, TEXT("InvertPitch"), invertPitch, GGameUserSettingsIni); GConfig->GetBool(Sec, TEXT("Rumble"), vibration, GGameUserSettingsIni); GConfig->GetBool(Sec, TEXT("TriggerWall"), adaptiveTriggers, GGameUserSettingsIni);
	if (GConfig->GetDouble(Sec, TEXT("Sensitivity"), D, GGameUserSettingsIni)) sensitivity = FMath::Clamp(D, .5, 1.5); if (GConfig->GetDouble(Sec, TEXT("Deadzone"), D, GGameUserSettingsIni)) deadzone = FMath::Clamp(D, 0.0, .4);
}
void FSettings::Save() const { FFileHelper::SaveStringToFile(ToJson(), *SaveFile(), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM); }
}  // namespace azrui
