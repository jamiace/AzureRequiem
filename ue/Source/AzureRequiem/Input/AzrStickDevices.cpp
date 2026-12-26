#include "Input/AzrStickDevices.h"

#include <atomic>
#include <cstdio>
#include <list>
#include <string>

#include "HAL/PlatformProcess.h"
#include "HAL/PlatformTime.h"
#include "HAL/Runnable.h"
#include "HAL/RunnableThread.h"
#include "Misc/ScopeLock.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrStick, Log, All);

#if PLATFORM_WINDOWS
#include "Windows/AllowWindowsPlatformTypes.h"
#define DIRECTINPUT_VERSION 0x0800
#include <dinput.h>
#include <xinput.h>
#include <setupapi.h>
extern "C" {
#include <hidsdi.h>
}

namespace
{
std::string Utf8(const wchar_t* W) { return std::string(TCHAR_TO_UTF8(WCHAR_TO_TCHAR(W))); }

/** 一個開著的 DualSense 連線。同一支手把同時插線又連藍牙時，系統列成兩個，兩個都開、兩個都送，讀最近有輸入的那個 */
struct FHid
{
	std::wstring Path; HANDLE H = INVALID_HANDLE_VALUE; HIDP_CAPS Caps{}; int Pid = 0; bool bBt = false, bSimple = false, bReading = false, bWriting = false, bDead = false;
	OVERLAPPED In{}, Out{}; std::vector<uint8_t> InBuf, OutBuf; azr::StickState S; double LastIn = -1e9, ModeAt = 0, WriteAt = 0; uint8_t Seq = 0; int Fails = 0;

	bool Open(const std::wstring& P, int InPid, DWORD& Err)
	{
		Path = P; Pid = InPid;
		H = CreateFileW(P.c_str(), GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, nullptr);
		if (H == INVALID_HANDLE_VALUE) { Err = GetLastError(); return false; }
		PHIDP_PREPARSED_DATA Pre = nullptr; if (!HidD_GetPreparsedData(H, &Pre)) { Err = GetLastError(); return false; }
		HidP_GetCaps(Pre, &Caps); HidD_FreePreparsedData(Pre);
		if (Caps.UsagePage != 1 || Caps.Usage != 5 || Caps.InputReportByteLength < 11) { Err = ERROR_BAD_DEVICE; return false; }
		bBt = Caps.InputReportByteLength != 64;      // USB 固定 64；藍牙 78
		In.hEvent = CreateEventW(nullptr, 1, 0, nullptr); Out.hEvent = CreateEventW(nullptr, 1, 0, nullptr); InBuf.resize(Caps.InputReportByteLength); FullMode(); return true;
	}
	/** 藍牙剛連上時是精簡模式，不接受震動；讀一次功能報告 0x05 會切換成完整模式 */
	void FullMode() { std::vector<uint8_t> F(FMath::Max<int32>(Caps.FeatureReportByteLength, 41), 0); F[0] = 0x05; HidD_GetFeature(H, F.data(), ULONG(F.size())); ModeAt = FPlatformTime::Seconds(); }
	void Poll(double Now, std::array<bool, 128>& Tap)
	{
		for (int I = 0; I < 64 && !bDead; I++)
		{
			DWORD N = 0;
			if (!bReading)
			{
				ResetEvent(In.hEvent);
				if (!ReadFile(H, InBuf.data(), DWORD(InBuf.size()), nullptr, &In) && GetLastError() != ERROR_IO_PENDING) { bDead = true; return; }
				bReading = true;
			}
			if (!GetOverlappedResult(H, &In, &N, 0)) { if (GetLastError() != ERROR_IO_INCOMPLETE) { bReading = false; bDead = true; } break; }
			bReading = false;
			if (!azr::ParseDualSense(InBuf.data(), N, bBt, S, bSimple)) continue;
			LastIn = Now; for (int K = 0; K < S.buttons; K++) Tap[K] = Tap[K] || S.btn[K];
			if (bSimple && Now - ModeAt > 2) FullMode();
		}
		if (bWriting)
		{
			DWORD N = 0; if (GetOverlappedResult(H, &Out, &N, 0)) { bWriting = false; Fails = 0; }
			else if (GetLastError() != ERROR_IO_INCOMPLETE) { bWriting = false; Fails++; }
			else if (Now - WriteAt > 0.3) { CancelIoEx(H, &Out); GetOverlappedResult(H, &Out, &N, 1); bWriting = false; Fails++; }
			if (Fails >= 3) bDead = true;
		}
	}
	void Send(double Now, uint8_t W, uint8_t St, const azr::TriggerFx& L, const azr::TriggerFx& R)
	{
		if (bWriting || bDead || bSimple) return;
		OutBuf = azr::DualSenseOut(bBt, Seq, W, St, L, R); Seq = (Seq + 1) & 15; OutBuf.resize(FMath::Max<size_t>(OutBuf.size(), Caps.OutputReportByteLength), 0);      // Windows 規定一次寫滿裝置描述的長度
		ResetEvent(Out.hEvent); WriteAt = Now;
		if (WriteFile(H, OutBuf.data(), DWORD(OutBuf.size()), nullptr, &Out) || GetLastError() == ERROR_IO_PENDING) bWriting = true; else if (++Fails >= 3) bDead = true;
	}
	void Close()
	{
		if (H != INVALID_HANDLE_VALUE)
		{
			DWORD N = 0; CancelIoEx(H, nullptr); if (bReading) GetOverlappedResult(H, &In, &N, 1); if (bWriting) GetOverlappedResult(H, &Out, &N, 1); CloseHandle(H); H = INVALID_HANDLE_VALUE;
		}
		if (In.hEvent) CloseHandle(In.hEvent); if (Out.hEvent) CloseHandle(Out.hEvent); In.hEvent = Out.hEvent = nullptr; bReading = bWriting = false;
	}
};

struct FDi { IDirectInputDevice8W* D = nullptr; GUID Id{}; azr::StickState S; std::array<double, 8> First{}; bool bFirst = true, bSeen = false, bDead = false; };
}

class FAzrStickDevices::FWorker : public FRunnable
{
public:
	FCriticalSection Lock; std::vector<azr::StickState> Now; TMap<FString, std::array<bool, 128>> Taps; FString Bad;
	double Weak = 0, Strong = 0; int WallL = 0, WallR = 0; std::atomic<bool> bStop{false};

	virtual uint32 Run() override
	{
		CoInitializeEx(nullptr, COINIT_MULTITHREADED);
		HWND Wnd = CreateWindowExW(0, L"STATIC", L"AzrSticks", WS_POPUP, 0, 0, 1, 1, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);      // DirectInput 一定要一個視窗；看不見，也不搶焦點
		if (FAILED(DirectInput8Create(GetModuleHandleW(nullptr), DIRECTINPUT_VERSION, IID_IDirectInput8W, reinterpret_cast<void**>(&Di), nullptr))) Di = nullptr;
		XLib = LoadLibraryW(L"xinput1_4.dll"); if (XLib) { XGet = reinterpret_cast<decltype(XGet)>(reinterpret_cast<void*>(GetProcAddress(XLib, "XInputGetState"))); XSet = reinterpret_cast<decltype(XSet)>(reinterpret_cast<void*>(GetProcAddress(XLib, "XInputSetState"))); }
		double FindAt = 0;
		while (!bStop)
		{
			const double T = FPlatformTime::Seconds(); MSG M; while (PeekMessageW(&M, nullptr, 0, 0, PM_REMOVE)) { TranslateMessage(&M); DispatchMessageW(&M); }
			if (T >= FindAt) { FindAt = T + 3; FindHid(); FindDi(Wnd); FindX(); }      // 每 3 秒找一次新接上的（同網頁版）
			Step(T); FPlatformProcess::Sleep(0.008f);
		}
		for (FHid& H : Hids) { H.Send(FPlatformTime::Seconds(), 0, 0, azr::TrigOff(), azr::TrigOff()); FPlatformProcess::Sleep(0.03f); H.Close(); }      // 離開時放掉震動和扳機
		for (int I = 0; I < 4; I++) if (bX[I] && XSet) { XINPUT_VIBRATION V{}; XSet(I, &V); }
		for (FDi& D : Dis) { D.D->Unacquire(); D.D->Release(); }
		if (Di) Di->Release(); if (Wnd) DestroyWindow(Wnd); if (XLib) FreeLibrary(XLib); CoUninitialize(); return 0;
	}

private:
	IDirectInput8W* Di = nullptr; std::list<FHid> Hids; std::list<FDi> Dis; HMODULE XLib = nullptr; bool bX[4] = {};
	DWORD(WINAPI* XGet)(DWORD, XINPUT_STATE*) = nullptr; DWORD(WINAPI* XSet)(DWORD, XINPUT_VIBRATION*) = nullptr;
	int SentW = -1, SentS = -1, SentL = -1, SentR = -1; double SentAt = 0;

	void FindHid()
	{
		GUID G; HidD_GetHidGuid(&G); FString Why;
		HDEVINFO L = SetupDiGetClassDevsW(&G, nullptr, nullptr, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE); if (L == INVALID_HANDLE_VALUE) return;
		SP_DEVICE_INTERFACE_DATA I{}; I.cbSize = sizeof(I);
		for (DWORD K = 0; SetupDiEnumDeviceInterfaces(L, nullptr, &G, K, &I); K++)
		{
			DWORD N = 0; SetupDiGetDeviceInterfaceDetailW(L, &I, nullptr, 0, &N, nullptr); if (!N) continue;
			std::vector<uint8_t> B(N); auto* D = reinterpret_cast<SP_DEVICE_INTERFACE_DETAIL_DATA_W*>(B.data()); D->cbSize = sizeof(*D); if (!SetupDiGetDeviceInterfaceDetailW(L, &I, D, N, nullptr, nullptr)) continue;
			const std::wstring P = D->DevicePath; bool bHave = false; for (const FHid& H : Hids) bHave |= H.Path == P; if (bHave) continue;
			// 先不要求讀寫，只問編號，別的裝置（鍵盤、滑鼠）不會被打開來讀
			HANDLE Q = CreateFileW(P.c_str(), 0, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, 0, nullptr); if (Q == INVALID_HANDLE_VALUE) continue;
			HIDD_ATTRIBUTES A{}; A.Size = sizeof(A); const bool bDs = HidD_GetAttributes(Q, &A) && azr::IsDualSense(A.VendorID, A.ProductID); CloseHandle(Q); if (!bDs) continue;
			FHid H; DWORD Err = 0;
			if (!H.Open(P, A.ProductID, Err)) { H.Close(); if (Err != ERROR_BAD_DEVICE) Why = FString::Printf(TEXT("找到 DualSense 但打不開（錯誤 %u），可能被 Steam 或 DS4Windows 占用"), uint32(Err)); continue; }
			char Id[32]; std::snprintf(Id, sizeof Id, "054C:%04X", unsigned(A.ProductID)); H.S.id = Id; H.S.pid = A.ProductID; H.S.name = std::string(A.ProductID == 0x0DF2 ? "DualSense Edge" : "DualSense") + (H.bBt ? "（藍牙）" : "（USB）");
			UE_LOG(LogAzrStick, Display, TEXT("接上 %s，輸入 %d、輸出 %d 位元組"), UTF8_TO_TCHAR(H.S.name.c_str()), int32(H.Caps.InputReportByteLength), int32(H.Caps.OutputReportByteLength));
			Hids.push_back(std::move(H)); SentW = -1;
		}
		SetupDiDestroyDeviceInfoList(L); FScopeLock S(&Lock); Bad = Hids.empty() ? Why : FString();
	}

	static BOOL CALLBACK OnDevice(const DIDEVICEINSTANCEW* I, void* P) { static_cast<std::vector<DIDEVICEINSTANCEW>*>(P)->push_back(*I); return DIENUM_CONTINUE; }
	static BOOL CALLBACK OnAxis(const DIDEVICEOBJECTINSTANCEW* O, void* P)
	{
		FDi& D = *static_cast<FDi*>(P); const DWORD Ofs[8] = {DIJOFS_X, DIJOFS_Y, DIJOFS_Z, DIJOFS_RX, DIJOFS_RY, DIJOFS_RZ, DWORD(DIJOFS_SLIDER(0)), DWORD(DIJOFS_SLIDER(1))};
		for (int K = 0; K < 8; K++) if (O->dwOfs == Ofs[K])
		{
			DIPROPRANGE R{}; R.diph.dwSize = sizeof(R); R.diph.dwHeaderSize = sizeof(DIPROPHEADER); R.diph.dwObj = O->dwType; R.diph.dwHow = DIPH_BYID; R.lMin = -10000; R.lMax = 10000;
			D.S.has[K] = SUCCEEDED(D.D->SetProperty(DIPROP_RANGE, &R.diph));
			DIPROPDWORD Z{}; Z.diph = R.diph; Z.diph.dwSize = sizeof(Z); Z.dwData = 0; D.D->SetProperty(DIPROP_DEADZONE, &Z.diph);      // 死區只用網頁版那一層
		}
		return DIENUM_CONTINUE;
	}
	void FindDi(HWND Wnd)
	{
		if (!Di) return;
		std::vector<DIDEVICEINSTANCEW> V; Di->EnumDevices(DI8DEVCLASS_GAMECTRL, OnDevice, &V, DIEDFL_ATTACHEDONLY);
		for (const DIDEVICEINSTANCEW& I : V)
		{
			bool bHave = false; for (const FDi& D : Dis) bHave |= IsEqualGUID(D.Id, I.guidInstance) != 0; if (bHave) continue;
			const int Vid = LOWORD(I.guidProduct.Data1), Pid = HIWORD(I.guidProduct.Data1); if (azr::IsDualSense(Vid, Pid) && !Hids.empty()) continue;      // 已經直接讀了；打不開時才退回這裡
			FDi D; D.Id = I.guidInstance; if (FAILED(Di->CreateDevice(I.guidInstance, &D.D, nullptr))) continue;
			DIPROPGUIDANDPATH G{}; G.diph.dwSize = sizeof(G); G.diph.dwHeaderSize = sizeof(DIPROPHEADER); G.diph.dwHow = DIPH_DEVICE;
			if (SUCCEEDED(D.D->GetProperty(DIPROP_GUIDANDPATH, &G.diph))) { std::wstring P = G.wszPath; for (wchar_t& C : P) C = towlower(C); if (P.find(L"ig_") != std::wstring::npos) { D.D->Release(); continue; } }      // Xbox 相容手把走 XInput
			if (FAILED(D.D->SetDataFormat(&c_dfDIJoystick2)) || FAILED(D.D->SetCooperativeLevel(Wnd, DISCL_BACKGROUND | DISCL_NONEXCLUSIVE))) { D.D->Release(); continue; }
			const int Type = GET_DIDEVICE_TYPE(I.dwDevType); D.S.kind = Type == DI8DEVTYPE_GAMEPAD || Vid == azr::kSonyVid ? azr::StickKind::Pad : Type == DI8DEVTYPE_JOYSTICK || Type == DI8DEVTYPE_FLIGHT || Type == DI8DEVTYPE_1STPERSON ? azr::StickKind::Joystick : azr::StickKind::Other;
			D.S.vid = Vid; D.S.pid = Pid; D.S.name = Utf8(I.tszProductName); int Same = 0; for (const FDi& O : Dis) Same += O.S.vid == Vid && O.S.pid == Pid;
			char Id[32]; std::snprintf(Id, sizeof Id, "%04X:%04X#%d", unsigned(Vid), unsigned(Pid), Same); D.S.id = Id;
			DIDEVCAPS C{}; C.dwSize = sizeof(C); if (SUCCEEDED(D.D->GetCapabilities(&C))) D.S.buttons = FMath::Min<int32>(int32(C.dwButtons), 128);
			D.D->EnumObjects(OnAxis, &D, DIDFT_AXIS); D.D->Acquire();
			UE_LOG(LogAzrStick, Display, TEXT("接上 %s（%s），%d 個鍵，種類 %d"), I.tszProductName, UTF8_TO_TCHAR(Id), D.S.buttons, Type); Dis.push_back(std::move(D));
		}
	}
	void FindX() { if (XGet) for (int I = 0; I < 4; I++) if (!bX[I]) { XINPUT_STATE S; bX[I] = XGet(I, &S) == ERROR_SUCCESS; if (bX[I]) SentW = -1; } }

	void Step(double T)
	{
		std::vector<azr::StickState> Out; auto Add = [&Out, this](const azr::StickState& S, const std::array<bool, 128>& Tap) { Out.push_back(S); FScopeLock L(&Lock); std::array<bool, 128>& A = Taps.FindOrAdd(FString(UTF8_TO_TCHAR(S.id.c_str()))); for (int K = 0; K < 128; K++) A[K] = A[K] || Tap[K]; };
		const FHid* Best = nullptr; std::array<bool, 128> HidTap{};
		for (auto It = Hids.begin(); It != Hids.end();) { It->Poll(T, HidTap); if (It->bDead) { It->Close(); It = Hids.erase(It); } else ++It; }
		for (const FHid& H : Hids) if (T - H.LastIn < 0.5 && (!Best || H.LastIn > Best->LastIn)) Best = &H;
		if (Best) Add(Best->S, HidTap);
		if (XGet) for (int I = 0; I < 4; I++) if (bX[I])
		{
			XINPUT_STATE X{}; if (XGet(I, &X) != ERROR_SUCCESS) { bX[I] = false; continue; }
			azr::StickState S; char Id[16]; std::snprintf(Id, sizeof Id, "XINPUT#%d", I); S.id = Id; S.name = "Xbox 相容手把"; S.kind = azr::StickKind::Pad; S.standard = true; S.has = {1, 1, 1, 1}; S.buttons = 18; const XINPUT_GAMEPAD& G = X.Gamepad;
			auto A = [](SHORT V) { return FMath::Clamp(V / 32767.0, -1.0, 1.0); }; S.ax[0] = A(G.sThumbLX); S.ax[1] = -A(G.sThumbLY); S.ax[2] = A(G.sThumbRX); S.ax[3] = -A(G.sThumbRY); S.l2 = G.bLeftTrigger / 255.0; S.r2 = G.bRightTrigger / 255.0;
			const WORD K[16] = {XINPUT_GAMEPAD_A, XINPUT_GAMEPAD_B, XINPUT_GAMEPAD_X, XINPUT_GAMEPAD_Y, XINPUT_GAMEPAD_LEFT_SHOULDER, XINPUT_GAMEPAD_RIGHT_SHOULDER, 0, 0, XINPUT_GAMEPAD_BACK, XINPUT_GAMEPAD_START, XINPUT_GAMEPAD_LEFT_THUMB, XINPUT_GAMEPAD_RIGHT_THUMB, XINPUT_GAMEPAD_DPAD_UP, XINPUT_GAMEPAD_DPAD_DOWN, XINPUT_GAMEPAD_DPAD_LEFT, XINPUT_GAMEPAD_DPAD_RIGHT};
			for (int B = 0; B < 16; B++) S.btn[B] = (G.wButtons & K[B]) != 0; S.btn[6] = G.bLeftTrigger > 30; S.btn[7] = G.bRightTrigger > 30; Add(S, S.btn);
		}
		for (auto It = Dis.begin(); It != Dis.end();)
		{
			FDi& D = *It; DIJOYSTATE2 J{}; HRESULT R = D.D->Poll(); if (FAILED(R)) { D.D->Acquire(); D.D->Poll(); } R = D.D->GetDeviceState(sizeof(J), &J);
			if (FAILED(R)) { if (R == HRESULT(DIERR_UNPLUGGED) || R == HRESULT(DIERR_INPUTLOST) || R == HRESULT(DIERR_NOTACQUIRED)) { if (FAILED(D.D->Acquire())) { D.D->Release(); It = Dis.erase(It); continue; } } ++It; continue; }
			if (azr::IsDualSense(D.S.vid, D.S.pid) && Best) { ++It; continue; }
			const LONG A[8] = {J.lX, J.lY, J.lZ, J.lRx, J.lRy, J.lRz, J.rglSlider[0], J.rglSlider[1]}; for (int K = 0; K < 8; K++) D.S.ax[K] = D.S.has[K] ? FMath::Clamp(A[K] / 10000.0, -1.0, 1.0) : 0;
			for (int K = 0; K < D.S.buttons; K++) D.S.btn[K] = (J.rgbButtons[K] & 0x80) != 0;
			D.S.pov = LOWORD(J.rgdwPOV[0]) == 0xFFFF ? -1 : int(J.rgdwPOV[0] / 100);
			if (D.bFirst) { D.First = D.S.ax; D.bFirst = false; } for (int K = 0; K < 8; K++) D.bSeen |= FMath::Abs(D.S.ax[K] - D.First[K]) > 0.02;
			const azr::StickState S = D.S.kind == azr::StickKind::Pad ? azr::ToStandard(D.S, D.bSeen) : D.S; Add(S, S.btn); ++It;
		}
		double W, St; int L, R; { FScopeLock K(&Lock); Now = std::move(Out); W = Weak; St = Strong; L = WallL; R = WallR; }
		// 有變才送；沒變也固定補送（震動中 .25 秒、其餘 1 秒），手把睡醒或換模式後才追得回來（同網頁版）
		const int Wi = FMath::RoundToInt32(W * 255), Si = FMath::RoundToInt32(St * 255); const bool bNew = Wi != SentW || Si != SentS || L != SentL || R != SentR;
		if (T - SentAt < 0.012 || (!bNew && T - SentAt < (Wi || Si ? 0.25 : 1.0))) return;
		const azr::TriggerFx Fl = L ? azr::TrigWall(0.7, L) : azr::TrigOff(), Fr = R ? azr::TrigWall(0.7, R) : azr::TrigOff(); bool bBusy = false;
		for (FHid& H : Hids) { bBusy |= H.bWriting; H.Send(T, uint8_t(Wi), uint8_t(Si), Fl, Fr); }
		if (XSet && bNew) for (int I = 0; I < 4; I++) if (bX[I]) { XINPUT_VIBRATION V; V.wLeftMotorSpeed = WORD(St * 65535); V.wRightMotorSpeed = WORD(W * 65535); XSet(I, &V); }
		if (!bBusy) { SentW = Wi; SentS = Si; SentL = L; SentR = R; } SentAt = T;
	}
};
#include "Windows/HideWindowsPlatformTypes.h"

FAzrStickDevices::FAzrStickDevices() : Worker(MakeUnique<FWorker>()) { Thread = FRunnableThread::Create(Worker.Get(), TEXT("AzrSticks"), 0, TPri_AboveNormal); }
FAzrStickDevices::~FAzrStickDevices() { if (Thread) { Worker->bStop = true; Thread->WaitForCompletion(); delete Thread; } }
std::vector<azr::StickState> FAzrStickDevices::Read()
{
	FScopeLock L(&Worker->Lock); std::vector<azr::StickState> V = Worker->Now;
	for (azr::StickState& S : V) if (const std::array<bool, 128>* T = Worker->Taps.Find(FString(UTF8_TO_TCHAR(S.id.c_str())))) for (int K = 0; K < 128; K++) S.btn[K] = S.btn[K] || (*T)[K];
	Worker->Taps.Empty(); return V;
}
void FAzrStickDevices::Feedback(double Weak, double Strong, int WallL, int WallR) { FScopeLock L(&Worker->Lock); Worker->Weak = FMath::Clamp(Weak, 0.0, 1.0); Worker->Strong = FMath::Clamp(Strong, 0.0, 1.0); Worker->WallL = WallL; Worker->WallR = WallR; }
FString FAzrStickDevices::Problem() const { FScopeLock L(&Worker->Lock); return Worker->Bad; }

#else
class FAzrStickDevices::FWorker {};
FAzrStickDevices::FAzrStickDevices() {}
FAzrStickDevices::~FAzrStickDevices() {}
std::vector<azr::StickState> FAzrStickDevices::Read() { return {}; }
void FAzrStickDevices::Feedback(double, double, int, int) {}
FString FAzrStickDevices::Problem() const { return FString(); }
#endif
