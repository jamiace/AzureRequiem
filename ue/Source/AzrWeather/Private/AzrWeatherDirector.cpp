// AAzrWeatherDirector 實作（UE 端；純邏輯都在 Core/，這裡只把值套到 UE 元件）
#include "AzrWeatherDirector.h"
#include "AzrCpuParts.h"
#include "AzrSkyInfo.h"

#include "AzrWeatherParamNames.h"
#include "AzrWeatherGameMode.h"
#include "Components/DirectionalLightComponent.h"
#include "Components/PointLightComponent.h"
#include "AzrCloudPass.h"
#include "AzrLocalExposure.h"
#include "AzrSunRing.h"
#include "Ground/AzrIslandActor.h"
#include "Ground/AzrStage3Actor.h"
#include "Components/ExponentialHeightFogComponent.h"
#include "Components/SkyAtmosphereComponent.h"
#include "Components/SkyLightComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Components/VolumetricCloudComponent.h"
#include "Camera/PlayerCameraManager.h"
#include "Kismet/GameplayStatics.h"
#include "Kismet/KismetRenderingLibrary.h"
#include "Core/AzrTrueSun.h"
#include "Core/AzrTakeoff.h"
#include "Core/AzrJsonLite.h"
#include "Core/AzrWeatherMpc.h"
#include "Core/AzrWebSky.h"
#include "Engine/DirectionalLight.h"
#include "Engine/ExponentialHeightFog.h"
#include "Engine/PostProcessVolume.h"
#include "Engine/SkyLight.h"
#include "Engine/Canvas.h"
#include "Engine/TextureRenderTarget2D.h"
#include "Engine/World.h"
#include "Engine/GameViewportClient.h"
#include "UnrealClient.h"
#include "EngineUtils.h"
#include "HAL/FileManager.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Materials/MaterialInterface.h"
#include "Materials/MaterialParameterCollection.h"
#include "Materials/MaterialParameterCollectionInstance.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/PackageName.h"
#include "Misc/PackagePath.h"
#if WITH_EDITOR
#include "TextureCompiler.h"
#endif
#include "UObject/LinkerInstancingContext.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "UObject/UnrealType.h"
#include "UObject/UObjectIterator.h"
#if WITH_EDITOR
#include "TextureCompiler.h"
#endif
#include "HAL/IConsoleManager.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrWeather, Log, All);

using azrw::P;

namespace
{
FString Utf8ToFString(const std::string& S) { return FString(UTF8_TO_TCHAR(S.c_str())); }
std::string FStringToUtf8(const FString& S)
{
	FTCHARToUTF8 Conv(*S);
	return std::string(Conv.Get(), Conv.Length());
}
float F(double V) { return static_cast<float>(V); }
const FName TagSun(TEXT("AzrSun"));
const FName TagMoon(TEXT("AzrMoon"));
// 向量 MPC 名稱（先建好 FName，不每格查名稱表）
const FName NameSunDirection(AzrMpcName::SunDirection);
const FName NameMoonDirection(AzrMpcName::MoonDirection);
const FName NameCloudWindDirection(AzrMpcName::CloudWindDirection);
const FName NameOceanDeepColor(AzrMpcName::OceanDeepColor);
const FName NameSunGroundIlluminance(AzrMpcName::SunGroundIlluminance);
const FName NameSkyHazeParams(AzrMpcName::SkyHazeParams);
const FName NameSkyHazeRayleigh(AzrMpcName::SkyHazeRayleigh);
const FName NameSkyHazeMie(AzrMpcName::SkyHazeMie);
const FName NameSkyHazePost(AzrMpcName::SkyHazePost);
const FName NameSkyHazePostSun(AzrMpcName::SkyHazePostSun);
const FName NameSkyHazePostSky(AzrMpcName::SkyHazePostSky);
const FName NamePostWebLookS(AzrMpcName::PostWebLookS);
const FName NamePostWebLookH(AzrMpcName::PostWebLookH);
const FName NamePostWebLookV(AzrMpcName::PostWebLookV);
const FName NameMoonCloudLight(AzrMpcName::MoonCloudLight);
const FName NameCloudNightAmbient(AzrMpcName::CloudNightAmbient);
const FName NameGroundWebAmbientSky(AzrMpcName::GroundWebAmbientSky);
const FName NameGroundWebAmbientGround(AzrMpcName::GroundWebAmbientGround);
const FName NameSkyHazeWeb[azrw::kWebHazeSkyAz] = {FName(AzrMpcName::SkyHazeWeb0), FName(AzrMpcName::SkyHazeWeb1), FName(AzrMpcName::SkyHazeWeb2),
                                                   FName(AzrMpcName::SkyHazeWeb3), FName(AzrMpcName::SkyHazeWeb4), FName(AzrMpcName::SkyHazeWeb5),
                                                   FName(AzrMpcName::SkyHazeWeb6), FName(AzrMpcName::SkyHazeWeb7), FName(AzrMpcName::SkyHazeWeb8)};
static_assert(azrw::kWebHazeSkyAz == 9, "SkyHazeWeb0～8 的名稱要跟著改（AzrWeatherMpc.h、build_ground_content.py、AzrHaze.ush AzrHaze_WebSkyC）");
const FName NameCloudSkyIrr[azrw::kWebSkyIrrRows] = {FName(AzrMpcName::CloudSkyIrr0), FName(AzrMpcName::CloudSkyIrr1), FName(AzrMpcName::CloudSkyIrr2),
                                                     FName(AzrMpcName::CloudSkyIrr3), FName(AzrMpcName::CloudSkyIrr4), FName(AzrMpcName::CloudSkyIrr5),
                                                     FName(AzrMpcName::CloudSkyIrr6)};
static_assert(azrw::kWebSkyIrrRows == 7, "CloudSkyIrr0～6 的名稱要跟著改（AzrWeatherMpc.h、build_weather_content.py SKY_IRR_ROWS、AzrCloud.ush SkyE[7]）");
/** 網頁 aerial → UE AerialPerspectiveViewDistanceScale：網頁 aerialGain＝aerial×0.85，radiance×mix(1, T, g)＋inscatter×g；
 *  UE 是把距離乘 s（T^s、inscatter 約 ×s），兩者在光學深度小時一階相同（1 − gτ ＝ 1 − sτ）→ s＝aerial×0.85【提案，要並排校正】 */
constexpr double kWebAerialToUE = 0.85;
/** UE 實際用的 AerialPerspectiveViewDistanceScale：SkyAerialMode 1（模式 A）＝1（雲照網頁吃整份）；0、2＝網頁場景的 aerial×0.85 */
/** 外觀＝寫實雲與光柱（CloudLook 1） */
bool RealLook(const azrw::Params& A) { return A.I(P::CloudLook) == 1; }
/** 寫實外觀：日落前後（太陽 −1° 最強、6° 與 −8° 為 0）*/
double LowSun(const azrw::Params& A, double ElDeg) { return RealLook(A) ? FMath::Clamp(1.0 - FMath::Abs(ElDeg + 1.0) / 7.0, 0.0, 1.0) : 0.0; }
/** 日落（日出）那片雲長出來多少：太陽 16 度→5 度慢慢長滿，天黑後 -8→-16 度慢慢退掉【提案】 */
double DuskGrow(const azrw::Params& A, double ElDeg) { return RealLook(A) ? FMath::RoundToDouble(FMath::Clamp(FMath::Min((16.0 - ElDeg) / 11.0, (ElDeg + 16.0) / 8.0), 0.0, 1.0) * 512.0) / 512.0 : 0.0; }
double RealMie(const azrw::Params& A, double ElDeg) { return A[P::SkyRealMie] <= 0.0 ? 0.0 : FMath::Max(A[P::SkyRealMie], A[P::SkyDuskMieMin] * LowSun(A, ElDeg)); }
/** 雨幕要從雲底一路取樣到海面，成本是其他天氣的好幾倍：有雨時步數乘 0.7（同一畫面 40／16／8 倍取樣並排看不出差別） */
double RealRainK(const azrw::Params& A) { return RealLook(A) && A[P::WeatherRain] > 0.0 ? 0.7 : 1.0; }
/** 寫實外觀：太陽低時空氣裡的散射光會整片蓋掉雲的明暗（太陽旁的雲一片平黃）→ 倍率跟著太陽高度收（35° 以上照設定、4° 以下剩 0.15 倍）【提案】 */
double RealAerialK(double ElDeg) { const double T = FMath::Clamp((ElDeg - 4.0) / 31.0, 0.0, 1.0); return FMath::RoundToDouble((0.15 + 0.85 * T * T * (3.0 - 2.0 * T)) * 64.0) / 64.0; }
/** 高空的空氣遠近：鏡頭 2,500～7,000 m（8,200～23,000 ft）之間，倍率從低空的值慢慢換成 SkyRealAerialHigh（0＝不換）。低空的倍率照雲調低了，飛高以後遠處的雲和海少了空氣，不會變藍變淡【提案】 */
double AerialHighK(const azrw::Params& A, double CamM) { if (A[P::SkyRealAerialHigh] <= 0.0) return 0.0; const double T = FMath::Clamp((CamM - 2500.0) / 4500.0, 0.0, 1.0); return FMath::RoundToDouble(T * T * (3.0 - 2.0 * T) * 64.0) / 64.0; }
double AerialScaleUE(const azrw::Params& A, double ElDeg = 90.0, double CamM = 0.0) { return RealLook(A) ? FMath::Lerp(A[P::SkyRealAerial] * RealAerialK(ElDeg), A[P::SkyRealAerialHigh], AerialHighK(A, CamM)) : A.I(P::SkyAerialMode) == 1 ? 1.0 : A[P::SkyAerial] * kWebAerialToUE; }
/** 雲材質的大氣透視補足（模式 B）：遠點距離倍率 K＝1/s；不補時 0（AzrCloud.ush AzrCloud_UE_AerialSeg） */
double CloudAerialK(const azrw::Params& A) { return RealLook(A) ? 0.0 : A.I(P::SkyAerialMode) == 2 ? 1.0 / FMath::Max(AerialScaleUE(A), 1e-3) : 0.0; }
/** 霧照網頁算時 UE 大氣的米氏固定在網頁值（1）；關掉時 ×haze/0.4（和 ApplyToScene 的大氣那段相同） */
double MieHazeFactor(const azrw::Params& A) { return A.B(P::FogFromWebHaze) ? 1.0 : A[P::SkyHaze] / 0.4; }
/** 網頁 takram 的地面反照率 0.3（clouds.frag approximateRadianceFromGround）× groundBounceScale（CloudGroundBounce）＝雲底受地面反光的等效反照率 */
constexpr double kWebGroundAlbedo = 0.3;

TAutoConsoleVariable<float> CVarIsleFillLow(TEXT("azr.IsleFillLow"), .6f, TEXT("島的影子：太陽（夜裡是月亮）貼近海平線時，天空光補幾成；斜照時是 1。.6 配收薄過的島前空氣（azr.AirLow .3）：17:50 影子 19%、06:10 18%；.4 是 17%、.2 是 12%。azr.AirLow 關掉時影子會淡到三、四成【提案】"));
TAutoConsoleVariable<int32> CVarSunByHeight(TEXT("azr.SunByHeight"), 0, TEXT("（還沒並排過，先關）1＝太陽、月亮照到島和飛機的顏色照各點的高度算（山上的空氣薄，低太陽時比較亮、比較金），和雲用同一份；0＝全部用海平面的，低太陽時山上偏磚紅"));
TAutoConsoleVariable<int32> CVarMoonGround(TEXT("azr.MoonGround"), 1, TEXT("夜裡照到島和海的月光：1＝另外一盞只照地面的月光，照網頁版的比例（正照是夜空的 8.4 倍），雲和天空不吃；0＝照月光實際照度"));
TAutoConsoleVariable<float> CVarMoonGroundRatio(TEXT("azr.MoonGroundRatio"), 8.4f, TEXT("地面的月光正照是夜空亮度的幾倍；8.4＝網頁值 0.24（導演 12-23 選「維持網頁值 0.24」）"));
TAutoConsoleVariable<float> CVarIsleFillNight(TEXT("azr.IsleFillNight"), 2.8f, TEXT("夜裡島的天空光補幾倍（白天是 1）：月光照網頁值時影子只剩 17%，靠這個補到斜照三成；顏色就是當下夜空的顏色【提案】"));
TAutoConsoleVariable<int32> CVarVividDay(TEXT("azr.VividDay"), 0, TEXT("1＝超級好天氣：鮮藍的白天（照 基準_平常白天05 配的天空、調色、曝光、雲的陽光、島的補光）。0＝平常：導演 12-28 02:28 選的那張（ROG a86cfc50）。只在太陽 11 度以上有差；起飛、隨機換天氣都不會自己抽到"));
TAutoConsoleVariable<float> CVarSeaMid(TEXT("azr.SeaMid"), .5f, TEXT("平常的晴天，海往藍調幾成（0～1.3；太陽 11 度起漸入、20 度全用）：水吸掉的藍光收到一半、映天空的比例收到一半（太陽的亮光照舊，見 AzrV2_gSun）。預設 .5＝灰的（0，ROG a86cfc50）和 1 的正中間：導演 12-28 04:13「海改的太藍了，再退回接近我講的灰色那個版本一半」。0＝照舊。數值【提案】"));
TAutoConsoleVariable<float> CVarIsleFillDay(TEXT("azr.IsleFillDay"), .6f, TEXT("超級好天氣才用。白天（太陽 20 度以上，11 度起漸入）島的天空光再乘幾倍。背光山坡同機位：2.4 倍時平均 57.6（太亮、草坡洗灰），沒補時 6.9，目標約 20【提案】"));
TAutoConsoleVariable<float> CVarIsleFillNoon(TEXT("azr.IsleFillNoon"), 1.2f, TEXT("島的影子：太陽（夜裡是月亮）升到當天最高時，天空光補幾成；斜照時是 1【提案】"));
TAutoConsoleVariable<float> CVarAzrDuskHiSat(TEXT("azr.DuskHiSat"), 0.50f, TEXT("太陽低時畫面亮部的飽和度倍率（1＝不收）"));
TAutoConsoleVariable<int32> CVarAzrCloudEmissiveFix(TEXT("azr.CloudEmissiveFix"), 1, TEXT("1＝校正 UE 對雲 Emissive 的重複累加（每階多重散射各加一次）；0＝不校正（對照用）"));

// ---- 用屬性名稱設值（UE 5.9 的屬性名稱或設定函式不確定的地方用這個：找不到就記一次警告、不會編譯失敗）
void WarnMissingOnce(const UObject* O, const TCHAR* Name)
{
	static TSet<FString> Logged;
	const FString Key = FString::Printf(TEXT("%s.%s"), O ? *O->GetClass()->GetName() : TEXT("null"), Name);
	if (Logged.Contains(Key)) return;
	Logged.Add(Key);
	UE_LOG(LogAzrWeather, Warning, TEXT("找不到屬性 %s（UE 版本的名稱不同？這一項沒有照網頁設，見 ue/docs/web-to-ue-sky-mapping.md）"), *Key);
}
template <class T>
bool SetStructByName(UObject* O, std::initializer_list<const TCHAR*> Names, const T& V)
{
	if (!O) return false;
	for (const TCHAR* N : Names)
		if (FStructProperty* SP = FindFProperty<FStructProperty>(O->GetClass(), N))
			if (SP->Struct == TBaseStructure<T>::Get()) { *SP->ContainerPtrToValuePtr<T>(O) = V; return true; }
	WarnMissingOnce(O, *Names.begin());
	return false;
}
bool SetFloatByName(UObject* O, const TCHAR* Name, double V)
{
	if (!O) return false;
	if (FFloatProperty* FP = FindFProperty<FFloatProperty>(O->GetClass(), Name)) { FP->SetPropertyValue_InContainer(O, static_cast<float>(V)); return true; }
	if (FDoubleProperty* DP = FindFProperty<FDoubleProperty>(O->GetClass(), Name)) { DP->SetPropertyValue_InContainer(O, V); return true; }
	WarnMissingOnce(O, Name);
	return false;
}
bool SetIntByName(UObject* O, const TCHAR* Name, int32 V, int32* Old = nullptr)
{
	if (!O) return false;
	if (FIntProperty* IP = FindFProperty<FIntProperty>(O->GetClass(), Name))
	{
		if (Old) *Old = IP->GetPropertyValue_InContainer(O);
		IP->SetPropertyValue_InContainer(O, V);
		return true;
	}
	WarnMissingOnce(O, Name);
	return false;
}
/** 第五輪 A/B 用的引擎 CVar：Want＝0 不改（改過就還原原本的值）；其他＝設成 Want。Orig 記第一次改之前的值 */
void ApplyCVarAB(const TCHAR* Name, int32 Want, bool bOn, int32& Orig)
{
	IConsoleVariable* V = IConsoleManager::Get().FindConsoleVariable(Name);
	if (!V) { UE_LOG(LogAzrWeather, Warning, TEXT("找不到 CVar %s（UE 版本不同？）：這個 A/B 開關沒有作用"), Name); return; }
	if (bOn)
	{
		if (Orig < 0) Orig = V->GetInt();
		V->Set(Want, ECVF_SetByCode);
	}
	else if (Orig >= 0)
	{
		V->Set(Orig, ECVF_SetByCode);
		Orig = -1;
	}
}
/** 第六輪：浮點 CVar 版（高空追蹤距離改 DistanceToSampleMaxCount 用）。bOn＝false 時還原 */
void ApplyCVarFloatAB(const TCHAR* Name, float Want, bool bOn, float& Orig)
{
	IConsoleVariable* V = IConsoleManager::Get().FindConsoleVariable(Name);
	if (!V) { UE_LOG(LogAzrWeather, Warning, TEXT("找不到 CVar %s（UE 版本不同？）"), Name); return; }
	if (bOn)
	{
		if (Orig < 0.f) Orig = V->GetFloat();
		V->Set(Want, ECVF_SetByCode);
	}
	else if (Orig >= 0.f)
	{
		V->Set(Orig, ECVF_SetByCode);
		Orig = -1.f;
	}
}
/** 網頁 takram 雲層的最高點（m）：CloudLayerExtent 的雲層頂扣掉平面世界的餘裕與 300 m（＝主雲層塔頂、高積雲、卷雲頂取最高） */
double WebCloudMaxHeightM(const azrw::Params& A, double PlanetRadiusKm)
{
	const azrw::CloudLayerKm L = azrw::CloudLayerExtent(A, PlanetRadiusKm);
	return (L.bottomKm + L.heightKm - L.flatMarginKm) * 1000.0 - 300.0;
}
bool SetBoolByName(UObject* O, const TCHAR* Name, bool V)
{
	if (!O) return false;
	if (FBoolProperty* BP = FindFProperty<FBoolProperty>(O->GetClass(), Name)) { BP->SetPropertyValue_InContainer(O, V); return true; }
	WarnMissingOnce(O, Name);
	return false;
}
FLinearColor Lin(const azrw::Rgb& C) { return FLinearColor(F(C.r), F(C.g), F(C.b), 1.f); }
bool NearColor(const FLinearColor& A, const FLinearColor& B)
{
	const float M = FMath::Max3(FMath::Abs(B.R), FMath::Abs(B.G), FMath::Abs(B.B));
	return FMath::Abs(A.R - B.R) <= 0.01f * M + 1e-6f && FMath::Abs(A.G - B.G) <= 0.01f * M + 1e-6f && FMath::Abs(A.B - B.B) <= 0.01f * M + 1e-6f;
}
/** 網頁的 sunK（SunWeatherScale）只乘場景日光（WorldView.ts）；UE 的平行光同時照天空與雲，所以雲與大氣另外除回 */
double SunKSafe(const azrw::Params& A) { return FMath::Max(A[P::SunWeatherScale], 1e-3); }
/** 晴天布局天空的日落（0～1）：太陽 18° 開始、7° 到滿，落下地平線後交給 RealDuskEV。太陽還在的時候人眼會適應，天空、雲的暗面、海不該是黑的【提案】 */
double DuskLift(const azrw::Params& A, double SunElDeg)
{
	return RealLook(A) ? FMath::Clamp(A[P::CloudRealSky], 0.0, 1.0) * (1.0 - (A[P::CloudRealKit] > 0.5 ? FMath::SmoothStep(7.0, 18.0, SunElDeg) : FMath::SmoothStep(5.0, 15.0, SunElDeg))) * FMath::SmoothStep(-6.0, 0.0, SunElDeg) : 0.0;
}
/** 海面映天空的加強：太陽下去後天還亮著，海要繼續映天色，比 DuskLift 晚收（-8～-14 度）【提案】 */
double DuskSea(const azrw::Params& A, double SunElDeg)
{
	return RealLook(A) ? FMath::Clamp(A[P::CloudRealSky], 0.0, 1.0) * (1.0 - FMath::SmoothStep(7.0, 18.0, SunElDeg)) * FMath::SmoothStep(-14.0, -8.0, SunElDeg) : 0.0;
}
constexpr double DuskLiftEV = 1.25, DuskContrast = 1.0, DuskReflect = 1.5, DuskSkyLight = 1.0;      // 補幾級曝光、對比降到多少、海面映天空多幾倍、天光多幾倍（島的背光面看得到草）【提案】
// 日落的空氣（SkyDuskRayleigh、SkyDuskOzone）：藍光散得多一點＝橘粉、臭氧多一點＝高處偏紫；白天的值直接用到日落會偏黃【提案】
// 空氣比曝光早換好（太陽 18°→10°，曝光是 18°→7°）：不然 17:15 前後曝光先升、空氣還是白天的，地平線會先變成一片亮黃【提案】
double DuskAir(const azrw::Params& A, double El)
{
	return RealLook(A) ? FMath::Clamp(A[P::CloudRealSky], 0.0, 1.0) * (1.0 - FMath::SmoothStep(10.0, 18.0, El)) * FMath::SmoothStep(-6.0, 0.0, El) : 0.0;
}
double SkyRayleighAt(const azrw::Params& A, double El) { return FMath::Lerp(A[P::SkyRayleighScale], A[P::SkyDuskRayleigh], DuskAir(A, El)); }
/** 白天地平線的顏色：靠海面那段空氣很厚，散射早就飽和，顏色只跟「天空亮度的顏色倍率」有關；頭頂的空氣薄，顏色＝倍率 × 散射係數。
    → 倍率除、散射係數乘同一個數：頭頂的藍不變，只有地平線從米白變成淡藍白。日落（傍晚那套）不動【提案】 */
azrw::Rgb SkyHorizonK(const azrw::Params& A, double El)
{
	const double W = RealLook(A) ? A[P::SkyRealHorizon] * FMath::SmoothStep(15.0, 32.0, El) : 0.0;
	return {FMath::Pow(1.36, W), FMath::Pow(1.08, W), FMath::Pow(0.90, W)};
}
FLinearColor SkyRayleighColorAt(const azrw::Params& A, double El) { const azrw::Rgb K = SkyHorizonK(A, El); return FLinearColor(F(0.175287 * K.r), F(0.409607 * K.g), F(K.b)); }
// 元件天空用原本的曲線（太陽 4～6 度多 0.0012）：r19 的新曲線讓 17:35 的 09 高空從紫變灰黃；新曲線只給預設天空（17:15 的地平線才不會亮黃）（2026-12-25 同機位對照）【提案】
double SkyOzoneAt(const azrw::Params& A, double El) { return FMath::Lerp(A[P::SkyOzone], A[P::SkyDuskOzone] + (A[P::CloudRealKit] > 0.5 ? 0.0012 * FMath::Clamp((El - 4.0) / 2.0, 0.0, 1.0) : 0.0045 * FMath::SmoothStep(6.0, 11.0, El)), DuskAir(A, El)); }
/** 第七輪：網頁畫面值 → UE 亮度＝2^(EV100 − 曝光補償)（MPC SkyNightToLum）。固定 EV100 模式用面板的 EV100；自動模式沒有固定值，用網頁模式的 EV100【近似】 */
double NightDisplayToLum(const azrw::Params& A, double SunElDeg)
{
	const double EV = A.I(P::PostExposureMode) == 1 ? A[P::PostManualEV] : azrw::WebFixedEV100(A[P::SunIntensity]);
	return azrw::WebDisplayToLuminance(EV, A[P::PostExposureBias] + azrw::WebExposureBiasEV(A[P::CloudExposure]) + (RealLook(A) ? A[P::PostRealDuskEV] * FMath::Min(1.0, azrw::RealDuskEV(SunElDeg)) + A[P::PostRainDuskEV] * azrw::RainDuskEV(SunElDeg) : 0.0) + DuskLiftEV * DuskLift(A, SunElDeg));
}
// 寫實外觀要的引擎設定（切回網頁雲時還原）：雲影要進天空與空氣，就不能用低解析的天空查表
struct FRealCVarI { const TCHAR* Name; int32 V; int32 Orig = -1; };
// 最後一項：飛機、島不在雲裡投影子。引擎把影子裡的陽光整份拿掉（連散射過的也拿掉），濃雲裡飛機的影子就變成機身下方一塊深藍、帶顆粒的洞；真的雲裡光從四面八方散過來，會把它補滿（安裝版 0.50.0，雲端開關各拍一次確認）
// 海、島前面的空氣讀引擎那份空氣體積（以前逐點另外算）：雲底扣光、島前收薄（azr.AirLow）是照體積扣的，兩邊算法不同就扣過頭，日落太陽正下方變一塊黑藍（12-27）。Width 64＝上下一列約 .7 度【提案】
// FastSkyLUT 用 -1、不用 0：引擎畫法都是看「大於 0」，-1 和 0 畫出來一樣；但剛好是 0 又開了下面的 FastApplyOnOpaque，編輯器會在畫面中間印一條黃字（導演 12-28 02:34 要拿掉）
FRealCVarI GRealCVars[] = {{TEXT("r.VolumetricRenderTarget.Mode"), 0}, {TEXT("r.VolumetricRenderTarget.ReprojectionBoxConstraint"), 1}, {TEXT("r.SkyAtmosphere.FastSkyLUT"), -1}, {TEXT("r.SkyAtmosphere.AerialPerspectiveLUT.FastApplyOnOpaque"), 1}, {TEXT("r.SkyAtmosphere.AerialPerspectiveLUT.Width"), 64}, {TEXT("r.VolumetricCloud.StepSizeOnZeroConservativeDensity"), 1}, {TEXT("r.VolumetricCloud.Shadow.SampleAtmosphericLightShadowmap"), 0}};
struct FRealCVarF { const TCHAR* Name; float V; float Orig = -1.f; };
// 6 km 內的雲不沿用上一格：穿雲、貼著雲飛時沿用會拖出一條條直影、海面邊緣一排鋸齒（2026-12-23 同一段爬升四種設定實錄對照）【提案】
FRealCVarF GRealCVarsF[] = {{TEXT("r.VolumetricCloud.StepSizeOnZeroConservativeDensity"), 4.f}, {TEXT("r.VolumetricRenderTarget.MinimumDistanceKmToEnableReprojection"), 6.f}, {TEXT("r.SkyAtmosphere.SampleCountMin"), 32.f}, {TEXT("r.SkyAtmosphere.SampleCountMax"), 128.f}, {TEXT("r.SkyAtmosphere.DistanceToSampleCountMax"), 60.f}};
// 引擎的反射、環境光隔著點算，中間照深淺和前幾格補（導演 12-27 17:02：每一排要交錯，第一排 010101、第二排 101010）。
// 1 的排法和他說的一樣：每兩點追一條，隔排錯開，下一格換另一半（引擎 LumenReflectionCommon.ush GetScreenTileJitter）。
// 2 多出來的環境光引擎只給四分之一：每 2×2 點算一點，四格輪完，不是棋盤。它要和近處陰影的解析度一樣才有作用，所以一起設 2
TAutoConsoleVariable<int32> CVarLightRate(TEXT("azr.LightRate"), 1, TEXT("引擎的光隔著點算，預設 1：0＝每點都算、1＝反射隔點交錯算一半、2＝1 再加環境光（含近處陰影）算四分之一【提案】"));
struct FLightRateCVar { const TCHAR* Name; int32 From, V, Orig = -1; };      // From：azr.LightRate 幾以上才用
FLightRateCVar GLightRateCVars[] = {{TEXT("r.Lumen.Reflections.DownsampleFactor"), 1, 2}, {TEXT("r.Lumen.Reflections.DownsampleCheckerboard"), 1, 1}, {TEXT("r.Lumen.ScreenProbeGather.IntegrateDownsampleFactor"), 2, 2}, {TEXT("r.Lumen.ScreenProbeGather.ShortRangeAO.DownsampleFactor"), 2, 2}};
// 雲塔和預設寫實雲在雲裡、雲上的畫法：0＝四分之一解析度（省）、1＝二分之一、3＝全解析度；到滿步數的距離（km）。給對照用【提案】
TAutoConsoleVariable<int32> CVarRealHighMode(TEXT("azr.RealHighMode"), 1, TEXT("寫實雲高空解析度模式"));
static TAutoConsoleVariable<float> CVarKitDayViewK(TEXT("azr.KitDayViewK"), 0.5f, TEXT("（azr.KitFast 1 才生效）元件天空、白天、鏡頭在雲頂以上：看畫面的步數倍率（1＝不變）"));
static TAutoConsoleVariable<float> CVarKitDayZero(TEXT("azr.KitDayZero"), 2.0f, TEXT("同上：沒有雲的地方一次跳幾步（4＝不變）。步數減半時要一起改 2，不然會跳過高空薄雲，出現一條條橫線"));
static TAutoConsoleVariable<int32> CVarIsleAmbient(TEXT("azr.IsleAmbient"), 0, TEXT("島的天光遮蔽：1＝查預先算好的圖（溝裡暗、突出的坡亮），關掉 Lumen（r.Lumen.DiffuseIndirect.Allow 0、r.Lumen.Reflections.Allow 0）時用；0＝不用。兩個一起開會暗兩次。要先跑 make_island_ambient.py、build_island_real.py【提案】"));
static TAutoConsoleVariable<int32> CVarKitLite(TEXT("azr.KitLite"), 0, TEXT("元件天空的雲用精簡版材質：1＝用得到的時候換上（用不到的功能從著色器裡拿掉，畫面照理一樣）、0＝一律完整版【提案，未在 Unreal 量】"));
static TAutoConsoleVariable<int32> CVarCloudVol(TEXT("azr.CloudVol"), 0, TEXT("1＝固定在世界座標的立體雲（M_AzrCloudVol，ue/Scripts/build_cloud_vol.py）代替元件天空的低雲；0＝舊的雲【提案】"));
static TAutoConsoleVariable<float> CVarVolStep(TEXT("azr.VolStepM"), 12.f, TEXT("（azr.CloudVol 1 才生效）每條視線每一步多長（m）。打光一步只算一次，25 m 時濃雲的灰面會有砂紙狀顆粒；7 m 時貼著雲底往遠處看，一格要算的光是 25 m 的三倍多，顯示卡會重置（金光 82.7 秒），不要再調小。所有方向、所有高度都一樣長【提案】"));
static double VolStepM() { return FMath::Clamp(double(CVarVolStep.GetValueOnAnyThread()), 5.0, 200.0); }
// 引擎算空氣發的光時，把雲影裡的空氣也當成曬得到太陽：低太陽逆光看海平線，遠雲前面多蓋一層亮光，明暗差只剩照片的三分之一。打開後影子裡的空氣就不發這份光（12-26，離線對照照片 24、26、35、51）
static TAutoConsoleVariable<float> CVarAirShadow(TEXT("azr.AirShadow"), 0.f, TEXT("（真的太陽光才生效；還在雲端 Unreal 比對，先關）雲影落在空氣上幾成：1＝影子裡的空氣曬不到太陽（真的情形）；0＝引擎原本的樣子【提案】"));
static TAutoConsoleVariable<int32> CVarSunVol(TEXT("azr.SunVol"), 1, TEXT("固定立體雲的陽光：1＝散射兩次以上的光讀預先算好的 VolSun（bake_sun.py），0＝引擎的一階多重散射（舊）"));
static TAutoConsoleVariable<int32> CVarTrueSun(TEXT("azr.TrueSun"), 1, TEXT("（azr.CloudVol 1 才生效）1＝真的太陽光：雲、天空、曝光只由太陽和月亮在哪決定；0＝固定立體雲配舊的打光【提案】"));
static TAutoConsoleVariable<int32> CVarCloudHigh(TEXT("azr.CloudHigh"), 1, TEXT("（azr.CloudVol 1、azr.TrueSun 1 才生效）1＝固定立體雲上面加中層雲、卷雲絲、一整片高空薄雲（AzrCloudVolHigh.ush）；2＝中層雲滿天、分兩層（照基準_日落09）；3＝中層雲只有兩側少量（照基準_日落08）；0＝只有低雲。整片雲固定在世界座標，飛行途中不要換【提案】"));
// 中層雲另外兩種分布（T_AzrVolHi2，85 MB）只有 azr.CloudHigh 2、3 會讀；遊戲固定用 1（AzrWeatherGameMode）。材質預設接一張 4×4 的小圖（T_AzrVolHi2_Stub），要用時才載真的、接到每個材質上。著色器在 HiKind < 1.5 時完全不讀這張，所以 CloudHigh 1 的畫面和以前逐點一樣
static TAutoConsoleVariable<int32> CVarHi2Lazy(TEXT("azr.Hi2Lazy"), 1, TEXT("1＝T_AzrVolHi2（中層雲另外兩種分布，azr.CloudHigh 2、3 用）要用到才載；0＝一開始就載、一直接著（舊做法，比對用）"));
// 雲的陽光圖顯示卡裡只留 8 份、一格補一份（AzrSunRing.h）。現在換天空還是照舊載整張，所以開了也還沒省；先拿來比對畫面一不一樣、量補一份要多久。接天空和打包要等 ROG 量過
static TAutoConsoleVariable<int32> CVarSunRing(TEXT("azr.SunRing"), 0, TEXT("1＝雲的陽光讀 8 份的環（Content/AzrWeather/SunSlots 的切檔，azr.ExportSunSlots 切）；0＝讀整張 VT_AzrVolSun（現在的做法）。沒有切檔時自動讀整張【提案】"));
static bool Hi2Wanted() { return CVarHi2Lazy.GetValueOnGameThread() == 0 || CVarCloudHigh.GetValueOnGameThread() >= 2; }
static double VolZeroSteps(bool bHighLayers) { const double N = FMath::Max(1.0, FMath::FloorToDouble(100.0 / VolStepM())); return bHighLayers ? 2.0 * FMath::FloorToDouble((N - 1.0) * 0.5) + 1.0 : N; }      // 空的地方一次跳幾步（約 100 m，和 AzrVol_Near 的 185 m 配合）；有上層雲時一定是單數，同 AzrHi_SkipSteps
static TAutoConsoleVariable<int32> CVarKitWetMode(TEXT("azr.KitWetMode"), -1, TEXT("陰、雨、雷雨的雲：-1＝全解析度直接畫、0＝四分之一解析度累積、1＝二分之一"));
static TAutoConsoleVariable<int32> CVarDuskKeys(TEXT("azr.DuskKeys"), 1, TEXT("日落到入夜的光色照 AzrDuskKeys.json 的關鍵點連續變化：0＝關、1＝開（遊戲預設；拍圖不套）、2＝拍圖也套（拍玩家看到的樣子）。開著時太陽低於 8 度的光色由關鍵點決定，認可的日落 08、09 會變【提案】"));
static TAutoConsoleVariable<float> CVarKitNearMax(TEXT("azr.KitNearMax"), 1.4f, TEXT("元件天空、白天、貼近最低雲底（400 m 內）與在雲裡：看畫面的步數最多乘幾倍（1＝不加；3＝原本寫死的值，多約 20 毫秒）"));
static double GKitNearK = 1.0;      // 這一格實際用的倍率：自發光校正的步長要用同一個
// 高空提速總開關，只在鏡頭高過 CloudTopFt＋300 m 生效。白天、有連片雲或中層雲：步數減半、空處跳步 4→2；日落、只有散布積雲：滿步數距離 32→64 km，27,000 呎以上 128 km（18,000、22,000 呎用 128 受光的雲面會起細砂點）。0＝退回原樣（2026-12-25）【提案】
TAutoConsoleVariable<int32> CVarKitFast(TEXT("azr.KitFast"), 0, TEXT("元件天空高空提速：0＝關（原樣）、1＝開"));
TAutoConsoleVariable<float> CVarKitHighDist(TEXT("azr.KitHighDist"), 32.f, TEXT("元件天空高空滿步數距離 km；小＝步子細、砂點少、較慢"));
TAutoConsoleVariable<float> CVarKitFarDist(TEXT("azr.KitFarDist"), 30.f, TEXT("（2026-12-25 改 85→30：抬頭每步 45→16 m，日出小雲邊緣的細顆粒離線要到 30 才乾淨；雲的計算會變多，未實測）（白天、夜裡；日出日落另有 azr.KitFarDistDusk。2026-12-25 離線量 63→85：白天省約兩成，疊完幀的閃動和 63 幾乎一樣）元件天空、低空、遠雲（KitFar）開著：滿步數距離 km；63＝抬頭看近雲和沒開遠雲時一樣細，再大近處雲邊會起顆粒；4＝和沒開遠雲時一樣"));
TAutoConsoleVariable<float> CVarKitFarDistDusk(TEXT("azr.KitFarDistDusk"), 30.f, TEXT("同上，日出日落（導演程式放細步的那段：太陽約 -16～16 度）用的值"));      //li46
TAutoConsoleVariable<int32> CVarFarStrips(TEXT("azr.FarPanoStrips"), 1, TEXT("遠景圖（CloudRealKitPano）：平常每格算幾條（清楚的一圈 96 條）；多＝更新快、較慢"));
constexpr double kFarFadeSec = 0.3, kFarQuickFadeSec = 0.15;      // 遠景圖換輪淡過去幾秒；換時間、換天空時先換低解析度的，淡得快
constexpr double kFarPanoKm = 14.0, kFarPanoHighKm = 25.0;      // 體積雲只追到這裡；和 AzrFarPano.ush AZR_FAR_B 同一個數。有高空雲時追到 25 km：抬頭 33 度以上圖上沒有，高空雲還要體積雲畫
constexpr int32 kFarW = 6144, kFarH = 384, kFarStrips = 96;      // 清楚的一圈；和 AzrFarPano.ush AZR_FAR_* 同一組數
constexpr int32 kFarLowW = 1536, kFarLowH = 96, kFarLowStrips = 6;      // 低解析度的一圈，放在同一張圖下面；一條的像素數和清楚的一條一樣多
TAutoConsoleVariable<float> CVarKitFarStep(TEXT("azr.KitFarStep"), 0.7f, TEXT("元件天空、低空、遠雲開著：步數倍率（1＝原本 2,700 步）；空的地方跳的距離不變"));
static double GKitFarK = 1.0;      // 這一格遠雲的步數倍率：自發光校正的步長要用同一個
TAutoConsoleVariable<float> CVarRealHighDist(TEXT("azr.RealHighDist"), 64.f, TEXT("寫實雲高空滿步數距離 km"));
}  // namespace

AAzrWeatherDirector::AAzrWeatherDirector()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.TickGroup = TG_PrePhysics;
	WeatherMPCPath = FSoftObjectPath(TEXT("/Game/AzrWeather/MPC_AzrWeather.MPC_AzrWeather"));
	WebTonemapMaterialPath = FSoftObjectPath(TEXT("/Game/AzrWeather/Materials/M_AzrWebTonemap.M_AzrWebTonemap"));
	WebHazeMaterialPath = FSoftObjectPath(TEXT("/Game/AzrWeather/Materials/M_AzrWebHaze.M_AzrWebHaze"));
	NightSkyMaterialPath = FSoftObjectPath(TEXT("/Game/AzrWeather/Materials/M_AzrNightSky.M_AzrNightSky"));
	MoonCloudShadowMaterialPath = FSoftObjectPath(TEXT("/Game/AzrWeather/Materials/M_AzrMoonCloudShadow.M_AzrMoonCloudShadow"));
	RealCloudMaterialPath = FSoftObjectPath(TEXT("/Game/AzrWeather/Materials/M_AzrCloudReal.M_AzrCloudReal"));
	RealArtMPCPath = FSoftObjectPath(TEXT("/Game/AzrWeather/Materials/MPC_AzrCloudArt.MPC_AzrCloudArt"));
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
	BlastPoint = CreateDefaultSubobject<UPointLightComponent>(TEXT("BlastPoint"));
	BlastPoint->SetupAttachment(RootComponent);
	BlastPoint->SetMobility(EComponentMobility::Movable);
	BlastPoint->IntensityUnits = ELightUnits::Candelas;
	BlastPoint->bUseInverseSquaredFalloff = true;
	BlastPoint->AttenuationRadius = 1.2e7f;      // 120 km：網頁版沒有上限，這麼遠已經看不出來
	BlastPoint->SpecularScale = 0.f;      // 海的反光自己算（AzrOceanV2.ush），引擎再加一條會重複
	BlastPoint->SetCastShadows(false);
	BlastPoint->SetVisibility(false);
}

AAzrWeatherDirector* AAzrWeatherDirector::Find(const UWorld* World)
{
	if (!World) return nullptr;
	TActorIterator<AAzrWeatherDirector> It(const_cast<UWorld*>(World));
	return It ? *It : nullptr;
}

AAzrWeatherDirector* AAzrWeatherDirector::FindOrSpawn(UWorld* World)
{
	if (AAzrWeatherDirector* D = Find(World)) return D;
	if (!World) return nullptr;
	FActorSpawnParameters SP;
	SP.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
	return World->SpawnActor<AAzrWeatherDirector>(AAzrWeatherDirector::StaticClass(), FTransform::Identity, SP);
}

double AAzrWeatherDirector::DisplayWhite() const
{
	if (!PostVolume) return 1; const FPostProcessSettings& S = PostVolume->Settings;
	return FMath::Pow(2.0, .5 * (S.AutoExposureMinBrightness + S.AutoExposureMaxBrightness) - S.AutoExposureBias);      // 固定曝光時最低＝最高
}

void AAzrWeatherDirector::BeginPlay()
{
	Super::BeginPlay();
	Slots[0] = azrw::GameDefaults();      // 遊戲預設＝寫實雲與光柱；網頁雲：面板「寫實雲」分類的 CloudLook 改 0
	Slots[1] = azrw::GameDefaults();
	AppliedParams = Slots[0];

	ScalarNames.Reset();
	for (const azrw::MpcEntry& E : azrw::MpcScalars()) ScalarNames.Add(FName(*Utf8ToFString(E.name)));
	LastScalarValues.Init(TNumericLimits<float>::Max(), ScalarNames.Num());

	MPC = Cast<UMaterialParameterCollection>(WeatherMPCPath.TryLoad());
	if (!MPC) UE_LOG(LogAzrWeather, Warning, TEXT("找不到 MPC：%s（雲、海面材質讀不到參數；先跑 ue/Scripts 建資產）"), *WeatherMPCPath.ToString());

	{
		const FString DuskPath = FPaths::Combine(FPaths::ProjectConfigDir(), TEXT("AzrDuskKeys.json"));
		FString Text; std::string Err;
		if (!FFileHelper::LoadFileToString(Text, *DuskPath)) { UE_LOG(LogAzrWeather, Log, TEXT("沒有 %s：日落到入夜的連續變化不作用"), *DuskPath); }
		else if (!DuskKeys.Load(FStringToUtf8(Text), Err)) { UE_LOG(LogAzrWeather, Warning, TEXT("讀 AzrDuskKeys.json 失敗：%s"), *Utf8ToFString(Err)); }
	}
	FindOrCreateSceneActors();
	UpdateSunMoon();
	UpdateFarPano();
	ApplyToScene(true);
	PushMPC();
	UpdateNightDome();
}

void AAzrWeatherDirector::FindOrCreateSceneActors()
{
	UWorld* W = GetWorld();
	FActorSpawnParameters SP;
	SP.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;

	// 大氣
	for (TActorIterator<ASkyAtmosphere> It(W); It && !SkyComp; ++It) SkyComp = It->FindComponentByClass<USkyAtmosphereComponent>();
	if (!SkyComp)
	{
		ASkyAtmosphere* A = W->SpawnActor<ASkyAtmosphere>(ASkyAtmosphere::StaticClass(), FTransform::Identity, SP);
		if (A) SkyComp = A->FindComponentByClass<USkyAtmosphereComponent>();
	}
	if (SkyComp)
	{
		// 星球中心放在元件位置；元件每格移到鏡頭正下方 R（UpdatePlanetUnderCamera）。預設模式「星球頂端在世界原點」會讓遠離原點時球殼偏掉
		if (SkyComp->GetMobility() != EComponentMobility::Movable) SkyComp->SetMobility(EComponentMobility::Movable);
		if (SkyComp->TransformMode != ESkyAtmosphereTransformMode::PlanetCenterAtComponentTransform)
		{
			SkyComp->TransformMode = ESkyAtmosphereTransformMode::PlanetCenterAtComponentTransform;      // 沒有設定函式（Cesium 也是直接改）；未實測
			SkyComp->MarkRenderStateDirty();
		}
	}

	// 太陽、月亮：先找標籤，再找沒標籤的
	TArray<ADirectionalLight*> Untagged;
	for (TActorIterator<ADirectionalLight> It(W); It; ++It)
	{
		UDirectionalLightComponent* C = Cast<UDirectionalLightComponent>(It->GetLightComponent());
		if (!C) continue;
		if (It->ActorHasTag(TagSun) && !SunLight) SunLight = C;
		else if (It->ActorHasTag(TagMoon) && !MoonLight) MoonLight = C;
		else Untagged.Add(*It);
	}
	auto TakeOrSpawn = [&](TObjectPtr<UDirectionalLightComponent>& Out, const FName& Tag)
	{
		if (Out) return;
		if (Untagged.Num() > 0)
		{
			Out = Cast<UDirectionalLightComponent>(Untagged[0]->GetLightComponent());
			Untagged.RemoveAt(0);
			return;
		}
		ADirectionalLight* L = W->SpawnActorDeferred<ADirectionalLight>(ADirectionalLight::StaticClass(), FTransform::Identity, nullptr, nullptr,
		                                                               ESpawnActorCollisionHandlingMethod::AlwaysSpawn);
		if (!L) return;
		L->Tags.Add(Tag);
		if (ULightComponent* LC = L->GetLightComponent()) LC->SetMobility(EComponentMobility::Movable);
		L->FinishSpawning(FTransform::Identity);
		Out = Cast<UDirectionalLightComponent>(L->GetLightComponent());
	};
	TakeOrSpawn(SunLight, TagSun);
	TakeOrSpawn(MoonLight, TagMoon);
	if (Untagged.Num() > 0) UE_LOG(LogAzrWeather, Warning, TEXT("關卡裡另外還有 %d 盞平行光沒被天氣系統控制（會跟太陽一起照）"), Untagged.Num());
	for (UDirectionalLightComponent* C : {SunLight.Get(), MoonLight.Get()})
	{
		if (!C) continue;
		if (C->GetMobility() != EComponentMobility::Movable) C->SetMobility(EComponentMobility::Movable);
		C->SetAtmosphereSunLight(true);
		C->SetUseTemperature(true);
		C->SetCastShadows(true);
	}
	if (SunLight) SunLight->SetAtmosphereSunLightIndex(0);
	if (MoonLight) MoonLight->SetAtmosphereSunLightIndex(1);

	// 天光（即時擷取天空＋雲）
	for (TActorIterator<ASkyLight> It(W); It && !SkyLightComp; ++It) SkyLightComp = It->GetLightComponent();
	if (!SkyLightComp)
	{
		ASkyLight* S = W->SpawnActorDeferred<ASkyLight>(ASkyLight::StaticClass(), FTransform::Identity, nullptr, nullptr,
		                                               ESpawnActorCollisionHandlingMethod::AlwaysSpawn);
		if (S)
		{
			if (USkyLightComponent* C = S->GetLightComponent()) C->SetMobility(EComponentMobility::Movable);
			S->FinishSpawning(FTransform::Identity);
			SkyLightComp = S->GetLightComponent();
		}
	}
	if (SkyLightComp)
	{
		if (SkyLightComp->GetMobility() != EComponentMobility::Movable) SkyLightComp->SetMobility(EComponentMobility::Movable);
		SkyLightComp->SetRealTimeCapture(true);
	}

	// 高度霧
	for (TActorIterator<AExponentialHeightFog> It(W); It && !FogComp; ++It) { FogActor = *It; FogComp = It->FindComponentByClass<UExponentialHeightFogComponent>(); }
	if (!FogComp)
	{
		FogActor = W->SpawnActor<AExponentialHeightFog>(AExponentialHeightFog::StaticClass(), FTransform::Identity, SP);
		if (FogActor) FogComp = FogActor->FindComponentByClass<UExponentialHeightFogComponent>();
	}
	if (FogActor && FogActor->GetRootComponent() && FogActor->GetRootComponent()->GetMobility() != EComponentMobility::Movable)
		FogActor->GetRootComponent()->SetMobility(EComponentMobility::Movable);

	// 體積雲
	for (TActorIterator<AVolumetricCloud> It(W); It && !CloudComp; ++It) CloudComp = It->FindComponentByClass<UVolumetricCloudComponent>();
	if (!CloudComp)
	{
		AVolumetricCloud* V = W->SpawnActor<AVolumetricCloud>(AVolumetricCloud::StaticClass(), FTransform::Identity, SP);
		if (V) CloudComp = V->FindComponentByClass<UVolumetricCloudComponent>();
	}
	if (CloudComp && CloudMaterialPath.IsValid())
	{
		if (UMaterialInterface* M = Cast<UMaterialInterface>(CloudMaterialPath.TryLoad())) CloudComp->SetMaterial(M);
		else UE_LOG(LogAzrWeather, Warning, TEXT("找不到雲材質：%s"), *CloudMaterialPath.ToString());
	}
	if (CloudComp) WebCloudMat = CloudComp->Material.LoadSynchronous();
	RainLensMat = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Materials/M_AzrRainLens.M_AzrRainLens"), nullptr, LOAD_NoWarn | LOAD_Quiet);      // 開場就載，第一次下雨才不會停一下
	VolSunMat = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Materials/M_AzrCloudVolSun.M_AzrCloudVolSun"), nullptr, LOAD_NoWarn | LOAD_Quiet);
	if (int32 N = 0; FParse::Value(FCommandLine::Get(), TEXT("AzrSkySet="), N)) ChooseSky(N);
	SunMPC = LoadObject<UMaterialParameterCollection>(nullptr, TEXT("/Game/AzrWeather/Materials/MPC_AzrTrueSun.MPC_AzrTrueSun"), nullptr, LOAD_NoWarn | LOAD_Quiet);
	ArtMPC = Cast<UMaterialParameterCollection>(RealArtMPCPath.TryLoad());
	if (!VolSunMat || (OldCloudWanted() && !KitSky())) LoadOldClouds(); else RealCloudMat = KitCloudMat = VolSunMat;      // 後面很多地方只看這兩個是不是空的
	if (KitSky()) KitOn(true);
	if (!RealCloudMat || !ArtMPC) UE_LOG(LogAzrWeather, Warning, TEXT("找不到寫實雲的材質或參數（先跑 ue/Scripts/build_real_cloud.py）：畫面用網頁雲"));
	// 每個取樣點各自算大氣透射（日落時雲塔頂被照紅、雲底已經沒光：網頁每一步都依高度查日光，見 clouds.frag getCloudsSunSkyIrradiance）
	if (CloudComp) CloudComp->SetbUsePerSampleAtmosphericLightTransmittance(true);

	// 後製（無邊界）
	for (TActorIterator<APostProcessVolume> It(W); It && !PostVolume; ++It) if (It->bUnbound) PostVolume = *It;
	if (!PostVolume)
	{
		PostVolume = W->SpawnActor<APostProcessVolume>(APostProcessVolume::StaticClass(), FTransform::Identity, SP);
		if (PostVolume) { PostVolume->bUnbound = true; PostVolume->Priority = 10.f; }
	}
}

// 舊的雲：貼圖約 1.4 GB，全部進顯示卡，玩的時候畫不到（導演 12-29 20:33 問 9 GB 浪費在哪）。只有 azr.CloudVol 0 或 azr.TrueSun 0 的對照才載；安裝檔裡沒有（AzrWeatherModule.cpp）
bool AAzrWeatherDirector::OldCloudWanted() { return CVarCloudVol.GetValueOnGameThread() <= 0 || CVarTrueSun.GetValueOnGameThread() <= 0; }

void AAzrWeatherDirector::LoadOldClouds()
{
	bOldClouds = true; const auto M = [](const TCHAR* N) { return LoadObject<UMaterialInterface>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Materials/%s.%s"), N, N), nullptr, LOAD_NoWarn | LOAD_Quiet); };
	RealCloudMat = Cast<UMaterialInterface>(RealCloudMaterialPath.TryLoad()); KitCloudMat = M(TEXT("M_AzrCloudKit")); VolCloudMat = M(TEXT("M_AzrCloudVol")); KitDeckMat = M(TEXT("M_AzrCloudKitDeck")); KitSeaMat = M(TEXT("M_AzrCloudKitSea"));
	if (!RealCloudMat && VolSunMat) RealCloudMat = VolSunMat;
	if (!KitCloudMat && VolSunMat) KitCloudMat = VolSunMat;      // 安裝檔裡沒有舊的雲：照用現在的
	UE_LOG(LogAzrWeather, Display, TEXT("載入舊的雲（對照用）"));
}

void AAzrWeatherDirector::Tick(float DeltaSeconds)
{
	const azrcpu::FScope Cpu(azrcpu::Sky);
	Super::Tick(DeltaSeconds);
	const double Dt = bWorldPaused ? 0.0 : DeltaSeconds;
	azrw::AdvanceClock(Slots[ActiveSlot], Dt);
	Blender.Tick(Dt);
	AppliedParams = BaseApplied = Blender.Applied(Slots[ActiveSlot]);
	SkyVar.Tick(AppliedParams, Dt, bCloudClockFrozen);      // 關著的時候完全不改；拍圖（雲的時鐘凍住）直接到位
	if (KitSky() && CVarCloudVol.GetValueOnGameThread() > 0) KitOn(true);      // 拍照單會把雲海的開關打開
	if (KitSky() && AppliedParams.I(P::WeatherType) != 0) ChooseSky(0);      // 這片天空只有晴天；玩家換成雨、霧就回到雲海那份
	if (!bOldClouds && OldCloudWanted() && !KitSky()) { LoadOldClouds(); bHaveLastApplied = false; }
	if (!bOldClouds) AppliedParams[P::CloudRealKit] = 1;      // 選單換天氣時這個數字會短暫變 0，那幾秒以前會換成舊的雲
	azrw::GreyDusk(AppliedParams, azrw::DuskSunElevation(AppliedParams));      // 灰雲蓋滿時的日出、日落；拍圖也套
	if (!bCloudClockFrozen || AppliedParams.B(P::WeatherSkyAuto) || AppliedParams.I(P::WeatherSkyPick) > 0) azrw::NightLook(AppliedParams, azrw::DuskSunElevation(AppliedParams), SkyVar.NightLookWeight());      // 夜晚的海、島；拍照單自己寫光色的不套
	DuskKeys.enabled = CVarDuskKeys.GetValueOnGameThread() != 0;
	if (DuskKeys.enabled && (!bCloudClockFrozen || CVarDuskKeys.GetValueOnGameThread() >= 2 || AppliedParams.B(P::WeatherSkyAuto) || AppliedParams.I(P::WeatherSkyPick) > 0))      // 拍圖（雲的時鐘凍住）不套，清單的光色照原樣；照遊戲的天空拍（WeatherSkyAuto／Pick）時和遊戲一樣要套；每格從原本的參數重算，不累積
	{
		const APlayerCameraManager* DuskCam = UGameplayStatics::GetPlayerCameraManager(this, 0);
		const double KeyW = SkyVar.DuskKeyWeight();      // 拍照單的天空自己帶光色：不套；過渡中按比例混
		if (KeyW > 0.0)
		{
			const azrw::Params Before = AppliedParams;
			DuskKeys.Apply(AppliedParams, azrw::DuskSunElevation(AppliedParams), DuskCam ? DuskCam->GetCameraLocation().Z / 30.48 : 0.0);
			if (KeyW < 1.0) for (int32 i = 0; i < azrw::kParamCount; i++) { const P Q = static_cast<P>(i); AppliedParams[Q] = FMath::Lerp(Before[Q], AppliedParams[Q], KeyW); }
		}
	}
	if (!bCloudClockFrozen || AppliedParams.B(P::WeatherSkyAuto) || AppliedParams.I(P::WeatherSkyPick) > 0)
		if (const APlayerCameraManager* TopCam = UGameplayStatics::GetPlayerCameraManager(this, 0); TopCam) azrw::CloudTopLight(AppliedParams, azrw::DuskSunElevation(AppliedParams), TopCam->GetCameraLocation().Z / 30.48, SkyVar.NightLookWeight());      // 自己帶光色的天空不套
	if (KitSky()) KitLook(AppliedParams);
	if (const int32 SkyId = SkyVar.Current() ? SkyVar.Current()->id : 0; SkyId != LoggedSkyId)
	{
		LoggedSkyId = SkyId;
		UE_LOG(LogAzrWeather, Log, TEXT("天空：%d %s（種子 %d）"), SkyId, SkyVar.Current() ? *Utf8ToFString(SkyVar.Current()->label) : TEXT("原本的天空"), AppliedParams.I(P::WeatherSkySeed));
	}

	if (!bCloudClockFrozen)
	{
		// 演變時鐘以 12,500 s 折回（演變位移 0.4 m/s × 12,500 s＝雜訊週期 5,000 m；折回前後完全相同，float 精度不隨時間變差）
		CloudTimeSec = azrw::WrapPeriod(CloudTimeSec + Dt * AppliedParams[P::CloudEvolution], azrw::kCloudEvolutionPeriodSec);
		// 風從 CloudWindDir 吹來 → 往 CloudWindDir＋180° 吹
		const double To = FMath::DegreesToRadians(AppliedParams[P::CloudWindDir] + 180.0);
		const double Spd = AppliedParams[P::CloudWindKt] * 0.514444;
		const double DX = FMath::Cos(To) * Spd * Dt, DY = FMath::Sin(To) * Spd * Dt;
		// 天氣圖的位移不折回：天氣圖裡有依格子編號算的亂數（雲屬、雲塔），沒有比約 2.8×10¹⁰ m 更短的真週期，任何折回都會跳。
		//   double 累加；寫進 MPC 時是 float（1,000 km 精度 0.06 m、10,000 km 精度 1 m，20 kt 要吹 6 天才到 10,000 km）
		WindOffsetXM += DX;
		WindOffsetYM += DY;
		// 3D 雜訊的位移以真週期 5,000 m 折回（tools/ue/cloud_parity_test 驗證折回前後相同）
		NoiseShiftXM = azrw::WrapPeriod(NoiseShiftXM + DX, azrw::kCloudNoisePeriodM);
		NoiseShiftYM = azrw::WrapPeriod(NoiseShiftYM + DY, azrw::kCloudNoisePeriodM);
	}

	CloudFrameIndex = (CloudFrameIndex + 1) % 64;      // 雲的細節侵蝕每像素抖動：每格換花樣（IGN 平移），64 格折回（float 不會越來越大）
	UpdatePlanetUnderCamera();
	UpdateSunMoon();
	// 真的太陽光（azr.CloudVol 1）：開、關的那一格整組重設一次，之後舊的日落染色、曝光各段都不跑
	const bool bSun = TrueSun();
	// 照原樣搬回來的舊陰雨天：空氣、最後調色、曝光也照當時的參數（和晴天、日落共用的那套不跑）；換進、換出都整組重設一次
	const bool bGrey = bSun && SkySet >= azrw::kOldGreySky; const int32 Look = bGrey ? SkySet : 0; const bool bSunSwitched = bSun != bTrueSunWas || Look != GreyLook;
	bTrueSunWas = bSun; bOldGrey = bGrey;
	// 在這種天氣裡重新開始、或從選單換天氣，外面會把整組參數重設，畫面會變成晴天的光配陰雨的雲：天氣種類不是我們設的那個，就當成重設過，再換進來一次
	const bool bGreyLost = Look != 0 && Look == GreyLook && Target().I(P::WeatherType) != GreyWeather;
	if (Look != GreyLook || bGreyLost)
	{
		// 換進來：雲以外的參數（曝光、調色、雨、空氣、浪）換成當時的，原本的記著；換出去：還原。時間、地點照玩家的。這幾份天空沒有上層雲，那張圖放的是雲底的細紋理，所以上層雲要關
		struct FRow { int32 Sky; P Key; double V; }; static const FRow Rows[] = {
#include "AzrOldGreyLooks.inc"
		};
		if (GreyLook == 0 || bGreyLost) GreySaved = Target();
		azrw::Params N = Target(); int32 Set = 0;
		for (const FRow& R : Rows) if (R.Sky == GreyLook) N[R.Key] = GreySaved[R.Key];
		for (const FRow& R : Rows) if (R.Sky == Look) { N[R.Key] = R.V; Set++; }
		SetAllParams(N, true); GreyLook = Look; GreyWeather = Target().I(P::WeatherType);
		if (bGrey) { if (OrigCloudHigh < 0) OrigCloudHigh = CVarCloudHigh.GetValueOnGameThread(); CVarCloudHigh->Set(0, ECVF_SetByConsole); }      // 要用主控台的權限：啟動時、主控台設過的值，程式的權限蓋不掉
		else if (OrigCloudHigh >= 0) { CVarCloudHigh->Set(OrigCloudHigh, ECVF_SetByConsole); OrigCloudHigh = -1; }
		UE_LOG(LogAzrWeather, Display, TEXT("以前的陰雨天：換成第 %d 份的參數 %d 個（0＝還原成原本的）"), Look, Set);
	}
	if (bSunSwitched && !bSun) { EndTrueSun(); EndIsleShadow(); }
	UpdateFarPano();
	ApplyToScene(bSunSwitched);
	if (bSun) ApplyTrueSun(bSunSwitched);
	PushMPC();
	UpdateCloudDisturb(Dt);
	UpdateCloudShadowMap();
	UpdateIsleShadow(Dt);
	UpdateIsleCloudMap();
	PushCloudPass();
	UpdateNightDome();
}

double AAzrWeatherDirector::GetPlanetRadiusKm() const
{
	return SkyComp && SkyComp->BottomRadius > 1.f ? double(SkyComp->BottomRadius) : azrw::kDefaultPlanetRadiusKm;
}

void AAzrWeatherDirector::UpdatePlanetUnderCamera()
{
	if (!SkyComp) return;
	const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0);
	if (!Cam) return;
	// 讀到的是上一格的鏡頭位置：一格內飛 140 m（×1500 速度段）時星球頂端離鏡頭 140 m，高度差 140²/2R ≈ 1.5 mm，看不出來
	const FVector C = Cam->GetCameraLocation();
	const FVector Want(C.X, C.Y, -GetPlanetRadiusKm() * 100000.0);      // km → cm
	if (!SkyComp->GetComponentLocation().Equals(Want, 100.0)) SkyComp->SetWorldLocation(Want);      // 1 m 以內不動（d²/2R＜0.1 µm）
}

void AAzrWeatherDirector::UpdateSunMoon()
{
	const azrw::Params& A = AppliedParams;
	const double Jd = azrw::JulianDayUT(azrw::ToSkyTime(A));
	const azrw::GeoPos G = azrw::ToGeo(A);
	SunState = azrw::SunPosition(Jd, G);
	if (TrueSun()) SunState.elevationDeg = azrw::SunElevationForClouds(SunState.elevationGeomDeg, SunState.elevationDeg);
	if (A.B(P::SunManual))
	{
		SunState.azimuthDeg = A[P::SunManualAzimuth];
		SunState.elevationDeg = SunState.elevationGeomDeg = A[P::SunManualElevation];
	}
	MoonState = azrw::MoonPosition(Jd, G);
	if (A.B(P::MoonWebSchedule))
	{
		// 網頁的月亮（WorldView.ts:2260 uNightMoon＝solarLighting(時刻＋11.1)）：太陽 11.1 小時後的位置、不分月相（受光比例當 1）。
		//   用 UE 自己的太陽星曆往後推 11.1 小時（網頁的太陽模型是春分、緯度 24° 的簡化版；這裡和 UE 的太陽同一套，日期差一天時赤緯差不到 0.4°）
		const azrw::SunState M = azrw::SunPosition(Jd + 11.1 / 24.0, G);
		MoonState.azimuthDeg = M.azimuthDeg;
		MoonState.elevationDeg = M.elevationDeg;
		MoonState.elevationGeomDeg = M.elevationGeomDeg;
		MoonState.illumination = 1.0;
	}
}

// 島的影子裡補多少天空光：看太陽多高，太陽下山後（−6 到 −12 度之間交接）看月亮多高，同一條規則
double AAzrWeatherDirector::IsleShadowFill() const
{
	const double Low = CVarIsleFillLow.GetValueOnGameThread(), High = CVarIsleFillNoon.GetValueOnGameThread();
	const double Jd = azrw::JulianDayUT(azrw::ToSkyTime(AppliedParams)); const azrw::GeoPos G = azrw::ToGeo(AppliedParams);
	const double MoonMax = AppliedParams.B(P::MoonWebSchedule) ? azrw::SunMaxElevation(Jd + 11.1 / 24.0, G) : 90.0 - FMath::Abs(G.latDeg - MoonState.decDeg);
	const double Sun = azrw::ShadowFill(SunState.elevationDeg, azrw::SunMaxElevation(Jd, G), Low, High), Moon = azrw::ShadowFill(MoonState.elevationDeg, MoonMax, Low, High);
	// 白天的調色把暗的地方壓下去（TrueSunShadowSoft），背光的山坡會變全黑：要補天空光（操控版以前 SkyIslandFill 是 0，補光從來沒開過），倍率是 azr.IsleFillDay。朝太陽的坡在材質裡收回去（AZR_FILL_LIT_DAY），曬到太陽的草不會洗灰【提案】
	return FMath::Lerp(Sun * FMath::Lerp(1.0, double(CVarIsleFillDay.GetValueOnGameThread()), azrw::TrueSunClear(SunState.elevationDeg)), Moon * FMath::Max(0.f, CVarIsleFillNight.GetValueOnGameThread()), FMath::SmoothStep(6.0, 12.0, -SunState.elevationDeg));
}

bool AAzrWeatherDirector::Changed(std::initializer_list<P> List) const
{
	if (!bHaveLastApplied) return true;
	for (P Item : List) if (AppliedParams[Item] != LastApplied[Item]) return true;
	return false;
}

UMaterialInterface* AAzrWeatherDirector::KitMaterial() const
{
	if (TrueSun()) return SkyMat ? static_cast<UMaterialInterface*>(SkyMat.Get()) : VolSunMat.Get();
	if (VolCloudMat && CVarCloudVol.GetValueOnGameThread() > 0) return VolCloudMat.Get();
	const int32 Lite = CVarKitLite.GetValueOnGameThread() > 0 ? azrw::KitLite(AppliedParams) : 0;
	UMaterialInterface* M = Lite == 1 ? KitDeckMat.Get() : Lite == 2 ? KitSeaMat.Get() : nullptr;
	return M ? M : KitCloudMat.Get();
}

void AAzrWeatherDirector::ApplyToScene(bool bForce)
{
	const azrw::Params& A = AppliedParams;
	if (bForce) bHaveLastApplied = false;

	// ---- 外觀（網頁雲／寫實雲與光柱）：雲材質、引擎設定
	if (Changed({P::CloudLook, P::CloudRealKit}))
	{
		const bool bReal = RealLook(A) && RealCloudMat && ArtMPC;
		if (CloudComp) if (UMaterialInterface* M = bReal ? (A[P::CloudRealKit] > 0.5 && KitCloudMat ? KitMaterial() : RealCloudMat.Get()) : WebCloudMat.Get()) CloudComp->SetMaterial(M);
		for (FRealCVarI& C : GRealCVars) ApplyCVarAB(C.Name, C.V, bReal, C.Orig);
		for (FRealCVarF& C : GRealCVarsF) ApplyCVarFloatAB(C.Name, C.V, bReal, C.Orig);
	}
	if (const int32 Rate = CVarLightRate.GetValueOnGameThread(); Rate != LastLightRate) { LastLightRate = Rate; for (FLightRateCVar& C : GLightRateCVars) ApplyCVarAB(C.Name, C.V, Rate >= C.From, C.Orig); }
	// 精簡版：天空的內容變了、或開關改了就重選；元件自己會略過同一個材質，這裡先比是為了不要每格重設
	if (CloudComp && KitCloudMat && RealLook(A) && RealCloudMat && ArtMPC && A[P::CloudRealKit] > 0.5) if (UMaterialInterface* M = KitMaterial(); CloudComp->Material.Get() != M) CloudComp->SetMaterial(M);

	// 中層雲另外兩種分布：azr.CloudHigh 換到 2、3 才載（真的太陽光開著時下面那段不跑，所以放在外面）
	if (const bool bHi2 = Hi2Wanted(); bHi2 != bHi2Was) { bHi2Was = bHi2; RebindHi2(bHi2); }
	// ---- 太陽（每格：方向會跟時間走）
	if (SunLight && !bTrueSunWas)
	{
		static auto CVSA = IConsoleManager::Get().RegisterConsoleVariable(TEXT("azr.SunShadowAmount"), 1.f, TEXT("太陽影子的濃度")); if (const float SA = CVSA->GetFloat(); SA != SunLight->ShadowAmount) { SunLight->ShadowAmount = SA; SunLight->MarkRenderStateDirty(); }
		double Pitch, Yaw;
		azrw::LightRotationFromAzEl(SunState.azimuthDeg, SunState.elevationDeg, Pitch, Yaw);
		// 方向一樣就不呼叫（時間流速 0 時不讓虛擬陰影貼圖的快取每格失效）
		const FRotator R(Pitch, Yaw, 0.0);
		if (bForce || R != LastSunRot) { SunLight->SetWorldRotation(R); LastSunRot = R; }
		// 寫實外觀：太陽貼近海平線時，大氣把日光濾得只剩深紅；補綠、藍（最多 2.6、3.6 倍）讓晚霞是橘粉色【提案】
		if (const APlayerCameraManager* AeCam = UGameplayStatics::GetPlayerCameraManager(this, 0)) AerialCamM = AeCam->GetCameraLocation().Z * 0.01;
		if (const double AeK = AerialScaleUE(A, SunState.elevationDeg, AerialCamM); SkyComp && RealLook(A) && AeK != LastRealAerial) { LastRealAerial = AeK; SkyComp->SetAerialPespectiveViewDistanceScale(F(AeK)); }
		if (const double Dl = FMath::RoundToDouble((DuskLift(A, SunState.elevationDeg) + DuskSea(A, SunState.elevationDeg)) * 128.0) / 128.0; SkyComp && RealLook(A) && Dl != LastDuskLift)
		{
			LastDuskLift = Dl;
			if (SkyLightComp) SkyLightComp->SetIntensity(F(AppliedParams[P::SkyLightIntensity] * (1.0 + DuskSkyLight * DuskSea(A, SunState.elevationDeg))));
			SkyComp->SetRayleighScatteringScale(F(SkyRayleighAt(A, SunState.elevationDeg)));
		}
		// 臭氧在太陽 6 度→4 度還會變，但上面的 DuskLift 那時已經到頂、不再觸發：慢慢日落時天空會停在偏粉紅的舊值，和直接跳到日落不一樣（2026-12-24 對照拍到）
		if (const double Oz = FMath::RoundToDouble(SkyOzoneAt(A, SunState.elevationDeg) * 65536.0) / 65536.0; SkyComp && RealLook(A) && Oz != LastOzone) { LastOzone = Oz; SkyComp->SetOtherAbsorptionScale(F(Oz)); }
		const double Low = LowSun(A, SunState.elevationDeg), LowQ = FMath::RoundToDouble(Low * 64.0) / 64.0;
		if (LowQ != LastLowSun)
		{
			LastLowSun = LowQ;
			const FLinearColor C0 = A.B(P::SunWebColor) ? Lin(azrw::WebSunColor()) : FLinearColor::White;
			const FLinearColor C1(C0.R * F(1.0 - 0.45 * LowQ), C0.G * F(1.0 + 0.62 * LowQ), C0.B * F(1.0 + 1.9 * LowQ));
			const float M = FMath::Max3(C1.R, C1.G, C1.B);
			SunLight->SetLightColor(C1 * (1.f / M));
			SunLight->SetIntensity(F(A[P::SunIntensity] * A[P::SunWeatherScale] / (A.B(P::SunWebColor) ? azrw::WebSunColorLuminance() : 1.0)) * M);
			// 地面的日光收紅（島不再整片暗紅），雲吃到的日光另外染暖、壓一點亮度（高處的卷雲是橘的，不是過曝的黃白）
			{
				const float K = F(A[P::SunCloudLight] / SunKSafe(A) * (1.0 - 0.45 * LowQ));
				SunLight->CloudScatteredLuminanceScale = FLinearColor(K, K * F(1.0 - 0.26 * LowQ), K * F(1.0 - 0.5 * LowQ), 1.f);
				SunLight->MarkRenderStateDirty();
			}
			// 傍晚空氣裡的水氣多一點：太陽那邊的地平線有一大片暖光
			if (SkyComp && RealLook(A)) SkyComp->SetMieScatteringScale(F(RealMie(A, SunState.elevationDeg)));
		}
		// 太陽在地平線下 10° 以下關燈（大氣透射本來就是 0，只省掉陰影計算）【提案】
		const bool bVisible = SunState.elevationDeg > -10.0;
		if (SunLight->IsVisible() != bVisible) SunLight->SetVisibility(bVisible);
		if (Changed({P::SunIntensity, P::SunWeatherScale, P::SunTemperature, P::SunWebColor, P::SunDiskAngle, P::SunDiskBrightness, P::SunIndirect, P::SunSpecular, P::SunVolumetricScatter, P::CloudLook, P::SunRealShaftBloom}))
		{
			// 網頁日光顏色：three-atmosphere 的大氣頂光譜 (1, 0.8939, 0.8777)，不用色溫；強度 ÷ 顏色亮度 0.9153（照度不變）
			const bool bWebColor = A.B(P::SunWebColor);
			SunLight->SetUseTemperature(!bWebColor);
			SunLight->SetLightColor(bWebColor ? Lin(azrw::WebSunColor()) : FLinearColor::White);
			SunLight->SetIntensity(F(A[P::SunIntensity] * A[P::SunWeatherScale] / (bWebColor ? azrw::WebSunColorLuminance() : 1.0)));
			SunLight->SetTemperature(F(A[P::SunTemperature]));
			LastLowSun = -1.0;
			SunLight->SetLightSourceAngle(F(A[P::SunDiskAngle]));
			const float DiskK = F(A[P::SunDiskBrightness]);
			SunLight->SetAtmosphereSunDiskColorScale(FLinearColor(DiskK, DiskK, DiskK, 1.f));
			SunLight->SetIndirectLightingIntensity(F(A[P::SunIndirect]));
			SunLight->SetSpecularScale(F(A[P::SunSpecular]));
			SunLight->SetVolumetricScatteringIntensity(F(A[P::SunVolumetricScatter]));
			const bool bBloom = RealLook(A) && A[P::SunRealShaftBloom] > 0.0;
			SunLight->SetEnableLightShaftBloom(bBloom);
			if (bBloom) SunLight->SetBloomScale(F(A[P::SunRealShaftBloom]));
		}
		if (Changed({P::SunCastCloudShadow, P::SunCloudLight, P::SunWeatherScale, P::SunCloudShadowOnAtmosphere, P::CloudShadowMapResolution, P::CloudShadowMapRaySamples, P::CloudLook, P::SunRealShadowKm}))
		{
			// 這兩個沒有設定函式（CloudScatteredLuminanceScale 是 BlueprintReadOnly，UE 論壇 Epic 人員證實；bCastCloudShadows 也查不到）：
			//   直接改屬性、讓渲染狀態重建（只在值有變時做；未實測）
			SunLight->bCastCloudShadows = A.B(P::SunCastCloudShadow);
			// 網頁 cloudSun 只乘雲的日光、和 sunK 無關；UE 的平行光已經乘了 sunK → 這裡除回
			const float K = F(A[P::SunCloudLight] / SunKSafe(A));
			SunLight->CloudScatteredLuminanceScale = FLinearColor(K, K, K, 1.f);
			LastLowSun = -1.0;      // 傍晚的雲光染色下一格重算
			SetFloatByName(SunLight, TEXT("CloudShadowOnAtmosphereStrength"), A[P::SunCloudShadowOnAtmosphere]);      // 網頁 lightShafts 關 → 0
			// 雲影圖（投到地面、海面）的解析度與取樣數倍率：屬性名稱照 UE 5.x 的 UDirectionalLightComponent（5.9 未實測，找不到會記一次警告）
			SetFloatByName(SunLight, TEXT("CloudShadowExtent"), RealLook(A) ? A[P::SunRealShadowKm] : 150.0);
			SetFloatByName(SunLight, TEXT("CloudShadowMapResolutionScale"), A[P::CloudShadowMapResolution]);
			SetFloatByName(SunLight, TEXT("CloudShadowRaySampleCountScale"), A[P::CloudShadowMapRaySamples] * (bCloudThickWas ? 4.8 : 1.0));
			SunLight->MarkRenderStateDirty();
		}
		// 上層雲開著時雲層厚 4.8 倍，投到海、島的雲影圖是沿整層平分取樣：取樣數跟著乘，低雲的影子才不會變糊
		const bool bThick = bTrueSunWas && CVarCloudHigh.GetValueOnGameThread() > 0;
		if (bThick != bCloudThickWas)
		{
			bCloudThickWas = bThick;
			if (IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VolumetricCloud.ShadowMap.RaySampleMaxCount"))) C->Set(bThick ? 512.f : 128.f, ECVF_SetByCode);
			SetFloatByName(SunLight, TEXT("CloudShadowRaySampleCountScale"), A[P::CloudShadowMapRaySamples] * (bThick ? 4.8 : 1.0));
			SunLight->MarkRenderStateDirty();
		}
	}

	// ---- 月亮：照度 × 受光比例
	if (MoonLight && !bTrueSunWas)
	{
		double Pitch, Yaw;
		azrw::LightRotationFromAzEl(MoonState.azimuthDeg, MoonState.elevationDeg, Pitch, Yaw);
		const FRotator R(Pitch, Yaw, 0.0);
		if (bForce || R != LastMoonRot) { MoonLight->SetWorldRotation(R); LastMoonRot = R; }
		// 太陽在地平線上時月亮不投影（月光比日光弱 5 個數量級，影子看不到，只會多一份陰影貼圖的成本與快取失效）
		const bool bMoonShadow = SunState.elevationDeg < 0.0;
		if (bForce || static_cast<bool>(MoonLight->CastShadows) != bMoonShadow) MoonLight->SetCastShadows(bMoonShadow);
		const bool bWebMoon = A.B(P::MoonWebSchedule);
		// 網頁的月光（第七輪）：照度＝網頁 MOON_GROUND × 白天日光（azrw::WebMoonGroundLux【提案】），已含「太陽 −6°～−12° 漸強、月亮越低越弱、陰雨 ×(1−0.8 storm)」；
		//   真實月亮（第六輪）：MoonIntensity × 受光比例
		const double Lux = bWebMoon ? azrw::WebMoonGroundLux(A[P::SunIntensity], SunState.elevationDeg, MoonState.elevationDeg, A[P::MoonWebGround], A[P::PostWebStorm])
		                            : A[P::MoonIntensity] * MoonState.illumination;
		// 太陽在地平線上（仰角 > 0°【提案】）時整盞月光關掉：月光比日光弱 5 個數量級看不出來，關掉省下第二盞大氣光源（天空、雲每一步多算一次透射與散射）。
		//   月盤也一起不畫：網頁的月盤畫在夜空（NightSky.ts，依夜晚程度出現），白天本來就沒有
		const bool bVisible = MoonState.elevationDeg > -10.0 && Lux > 1e-5 && SunState.elevationDeg <= 0.0;
		if (MoonLight->IsVisible() != bVisible) MoonLight->SetVisibility(bVisible);
		// 網頁月光顏色 (0.55, 0.68, 1.0)：強度 ÷ 顏色亮度（照度的亮度不變）
		MoonLight->SetIntensity(F(bWebMoon ? Lux / azrw::WebMoonLightColorLuminance() : Lux));      // SetIntensity 內部值沒變就不做事
		if (bForce || MoonModeApplied != int32(bWebMoon))
		{
			// 網頁的月光只照場景（skyLight.moonLight），夜空與月盤另外畫（NightSky.ts）→ 不當 UE 大氣光源：不然 8,000 lux 的月光會把 UE 大氣照成藍天、
			//   遠景的大氣透視也會被照亮。雲的月光由雲材質照網頁算（MPC MoonCloudLight）；UE 體積雲只吃大氣光源，所以月亮不會在雲上算兩次。
			//   代價：月亮沒有雲影投到地面（UE 的雲影只給大氣光源；網頁 45.24 版有月光雲影）——未搬
			MoonLight->SetAtmosphereSunLight(!bWebMoon);
			MoonLight->SetUseTemperature(!bWebMoon);
			MoonLight->SetLightColor(bWebMoon ? Lin(azrw::WebMoonLightColor()) : FLinearColor::White);
			MoonModeApplied = int32(bWebMoon);
		}
		if (Changed({P::MoonTemperature, P::MoonDiskAngle, P::MoonDiskBrightness}))
		{
			MoonLight->SetTemperature(F(A[P::MoonTemperature]));
			MoonLight->SetLightSourceAngle(F(A[P::MoonDiskAngle]));
			const float B = F(A[P::MoonDiskBrightness]);
			MoonLight->SetAtmosphereSunDiskColorScale(FLinearColor(B, B, B, 1.f));
		}
	}

	// ---- 天光
	if (SkyLightComp && !bTrueSunWas && Changed({P::SkyLightIntensity})) SkyLightComp->SetIntensity(F(A[P::SkyLightIntensity] * (1.0 + DuskSkyLight * DuskSea(A, SunState.elevationDeg))));
	// 第五輪 A/B（海面倒影的網點紋）：天光擷取解析度。0＝不改（改過就還原）；改了要重新擷取
	if (SkyLightComp && Changed({P::SkyLightCubemapRes}))
	{
		const int32 Want = A.I(P::SkyLightCubemapRes);
		int32 Old = 0;
		bool bDid = false;
		if (Want > 0)
		{
			bDid = SetIntByName(SkyLightComp, TEXT("CubemapResolution"), static_cast<int32>(FMath::RoundUpToPowerOfTwo(static_cast<uint32>(FMath::Max(Want, 16)))), &Old);
			if (bDid && OrigCubemapRes < 0) OrigCubemapRes = Old;
		}
		else if (OrigCubemapRes >= 0)
		{
			bDid = SetIntByName(SkyLightComp, TEXT("CubemapResolution"), OrigCubemapRes);
			OrigCubemapRes = -1;
		}
		if (bDid)
		{
			SkyLightComp->SetCaptureIsDirty();
			SkyLightComp->RecaptureSky();
			SkyLightComp->MarkRenderStateDirty();
		}
	}
	// r13：海面倒影用的是天光擷取。擷取點原本停在地圖原點，鏡頭在幾十公里外時倒影就是別處的雲。
	//   放在鏡頭在海面下的鏡像點，平海面的倒影方向正好對（寫實外觀才移，網頁外觀不動）
	if (SkyLightComp && A.I(P::CloudLook) == 1)
		if (const APlayerCameraManager* SkyCam = UGameplayStatics::GetPlayerCameraManager(this, 0))
		{
			const FVector Cp = SkyCam->GetCameraLocation();
			const FVector Want(Cp.X, Cp.Y, -FMath::Max(Cp.Z, 0.0));
			if (FVector::DistSquared(Want, SkyLightComp->GetComponentLocation()) > 1.0) SkyLightComp->SetWorldLocation(Want);
		}
	if (Changed({P::SkyLightCaptureTimeSlice}))
	{
		const int32 M = A.I(P::SkyLightCaptureTimeSlice);
		ApplyCVarAB(TEXT("r.SkyLight.RealTimeReflectionCapture.TimeSlice"), M == 2 ? 1 : 0, M != 0, OrigTimeSlice);
	}
	// 天光擷取要不要包含雲（2026-12-22 第四輪：預設改回開＝UE 預設）：雲的天光走網頁天光表（CloudSkyIrradiance 1），不受這個開關影響；
	//   開＝海面、地面的天光與反射有雲（雲的倒影）。CloudSkyIrradiance 0（UE 天光）時雲的 Emissive 天光才會讀到含雲的天光（見 AzrCloud.ush）
	if (CloudComp && Changed({P::SkyLightCaptureClouds}))
	{
		if (SetBoolByName(CloudComp, TEXT("bVisibleInRealTimeSkyCaptures"), A.B(P::SkyLightCaptureClouds))) CloudComp->MarkRenderStateDirty();
	}

	// ---- 大氣
	if (SkyComp && (!bTrueSunWas || bOldGrey) && (Changed({P::SkyRayleighScale, P::SkyRayleighHeight, P::SkyHaze, P::SkyMieAnisotropy, P::SkyMieHeight, P::SkyOzone,
	                        P::SkyAtmosphereHeight, P::SkyMultiScatter, P::SkyAerial, P::SkyHeightFogContribution, P::SkyGroundAlbedo, P::SunWeatherScale,
	                        P::FogFromWebHaze, P::SkyAerialMode, P::SkySpectralFix, P::CloudLook, P::SkyRealMie, P::SkyDuskMieMin, P::SkyRealAerial, P::SkyRealAerialHigh, P::SkyRealHorizon, P::SkyDuskRayleigh, P::SkyDuskOzone}) || SkyHorizonK(A, SunState.elevationDeg).r != LastHorizonK))
	{
		// 網頁的 haze 只進 takram 的薄霧（hazeDensityScale），大氣（Bruneton）的米氏散射是固定的 → 霧照網頁算（FogFromWebHaze）時米氏固定在網頁值；
		//   關掉時照舊：haze 0.4 ＝ UE 預設米氏，其他值等比例放大（【提案】，網頁沒有這個做法）
		const double Haze = MieHazeFactor(A);
		const azrw::Rgb Hk = SkyHorizonK(A, SunState.elevationDeg);
		LastHorizonK = Hk.r;
		SkyComp->SetRayleighScattering(SkyRayleighColorAt(A, SunState.elevationDeg));
		SkyComp->SetRayleighScatteringScale(F(SkyRayleighAt(A, SunState.elevationDeg)));
		SkyComp->SetRayleighExponentialDistribution(F(A[P::SkyRayleighHeight]));
		SkyComp->SetMieScatteringScale(F(RealLook(A) ? RealMie(A, SunState.elevationDeg) : 0.003996 * Haze));
		SkyComp->SetMieAbsorptionScale(F(RealLook(A) ? A[P::SkyRealMie] / 9.0 : 0.000444 * Haze));
		SkyComp->SetMieAnisotropy(F(A[P::SkyMieAnisotropy]));
		SkyComp->SetMieExponentialDistribution(F(A[P::SkyMieHeight]));
		SkyComp->SetOtherAbsorptionScale(F(SkyOzoneAt(A, SunState.elevationDeg)));
		SkyComp->SetAtmosphereHeight(F(A[P::SkyAtmosphereHeight]));
		SkyComp->SetMultiScatteringFactor(F(A[P::SkyMultiScatter]));
		SkyComp->SetAerialPespectiveViewDistanceScale(F(AerialScaleUE(A, SunState.elevationDeg, AerialCamM)));      // UE 的函式名就是拼成 Pespective；模式見 SkyAerialMode
		SkyComp->SetHeightFogContribution(F(A[P::SkyHeightFogContribution]));
		// 網頁 three-atmosphere ground_albedo 0.1（UE 預設約 0.4）；FColor 是 sRGB
		const float Ga = F(A[P::SkyGroundAlbedo]);
		SetStructByName<FColor>(SkyComp, {TEXT("GroundAlbedo")}, FLinearColor(Ga, Ga, Ga, 1.f).ToFColor(true));
		// sunK 不影響網頁的天空 → UE 的天空與大氣透視亮度除回 sunK
		const float Inv = F(1.0 / SunKSafe(A));
		// 第六輪 SkySpectralFix：網頁的散射光多乘 sky2lum ÷ sun2lum（(1.1703, 1.0193, 0.9825)，AzrWebSky.h WebSkySpectralFactor）；關＝第五輪（灰色 Inv）
		const azrw::Rgb Sf = A.B(P::SkySpectralFix) ? azrw::WebSkySpectralFactor() : azrw::Rgb{1.0, 1.0, 1.0};
		SetStructByName<FLinearColor>(SkyComp, {TEXT("SkyAndAerialPerspectiveLuminanceFactor"), TEXT("SkyLuminanceFactor")},
		                              FLinearColor(Inv * F(Sf.r / Hk.r), Inv * F(Sf.g / Hk.g), Inv * F(Sf.b / Hk.b), 1.f));
		SkyComp->MarkRenderStateDirty();
	}

	// ---- 日落濃橘（SkyDuskGlow）：低空薄霧吸藍、臭氧壓掉橄欖綠，橘色鋪得更開。前面日落的幾段會各自改回瑞利、米氏、臭氧，所以有開時每格都設（值沒變時引擎的 Set 函式不重建）【提案】
	if (SkyComp && !bTrueSunWas && RealLook(A))
	{
		const double El = FMath::RoundToDouble(SunState.elevationDeg * 32.0) / 32.0, T = FMath::Clamp((El - 2.0) / 4.0, 0.0, 1.0);
		const double G = FMath::RoundToDouble(A[P::SkyDuskGlow] * (1.0 - T * T * (3.0 - 2.0 * T)) * 64.0) / 64.0;
		if (G > 0.0 || LastDuskGlow > 0.0)      // G 回到 0 時再跑一次，把顏色還原
		{
			auto L = [G](double X, double Y) { return F(X + (Y - X) * G); };
			const double M = A[P::SkyRealMie] / 9.0;
			SkyComp->SetRayleighScatteringScale(L(SkyRayleighAt(A, El), .0408));
			SkyComp->SetMieScatteringScale(L(RealMie(A, El), .0515));
			SkyComp->SetMieScattering(FLinearColor(1.f, L(1, 1.753), L(1, 3.037)));
			SkyComp->SetMieAbsorptionScale(1.f);      // 倍率併進顏色，中途才不會變色
			SkyComp->SetMieAbsorption(FLinearColor(L(M, .00023), L(M, .0008), L(M, .1145)));
			SkyComp->SetMieAnisotropy(L(A[P::SkyMieAnisotropy], .758));
			SkyComp->SetMieExponentialDistribution(L(A[P::SkyMieHeight], .97));
			SkyComp->SetOtherAbsorptionScale(L(SkyOzoneAt(A, El), .00294));
			SkyComp->SetOtherAbsorption(FLinearColor(L(.345561, .087), 1.f, L(.045189, .073)));
			SkyComp->SetMultiScatteringFactor(L(A[P::SkyMultiScatter], 2.0));
			if (G != LastDuskGlow)
			{
				SkyComp->OtherTentDistribution.TipAltitude = L(25, 2); SkyComp->OtherTentDistribution.Width = L(15, 17.7);      // 沒有 Set 函式
				SkyComp->MarkRenderStateDirty();
			}
			if (G <= 0.0) { SkyComp->SetMieAbsorption(FLinearColor::White); SkyComp->SetMieAbsorptionScale(F(M)); }
			LastDuskGlow = G;
		}
	}

	// ---- 霧
	if (FogComp && Changed({P::FogDensity, P::FogHeightFalloff, P::FogBaseFt, P::FogStartDistance, P::FogMaxOpacity, P::FogVolumetric,
	                        P::FogVolumetricAlbedo, P::FogVolumetricExtinction, P::FogVolumetricDistance, P::FogScatterDistribution,
	                        P::FogFromWebHaze, P::SkyHaze, P::CloudCoverage, P::SkyHazeMode, P::CloudLook}))
	{
		// 霧照網頁 takram 的 haze：濃度＝3e-4 × haze × remap(coverage, 0.2, 0.4) ÷ ln2、高度衰減 0.01 ÷ ln2、反照率 0.643、
		//   方向性＝雲的雙瓣相位的平均餘弦 0.208（見 AzrWebSky.h）。入射光在 ApplySunDependent（跟太陽高度變）
		const bool bWebFog = A.B(P::FogFromWebHaze) && !RealLook(A);      // 寫實外觀的晴天本來就沒有高度霧：不走網頁那一套，切到霧天時濃度才不會過半一次跳出來
		// 天光擷取不拍霧：網頁的天光是沒有霧的大氣照度；網頁霧的入射光很亮，不該讓即時天光拍進去照亮地面、海面
		SetBoolByName(FogComp, TEXT("bVisibleInRealTimeSkyCaptures"), !bWebFog);
		FogComp->MarkRenderStateDirty();
		const double Phase = azrw::WebPhaseMeanCosine(0.84, -0.25, 0.58);
		// SkyHazeMode 1：網頁的薄霧改由後製 M_AzrWebHaze 算（a²），UE 高度霧濃度 0（ApplySunDependent）。FogFromWebHaze 關的天氣（陰、雷雨、霧）照用 UE 的霧
		// 寫實外觀不用高度霧（霧天除外）：遠方變淡全部交給大氣。高度霧會在低空的海平線畫一條全黑（夜）／暗紅（傍晚）的帶子
		//   （2026-12-23 單一改動對照：r.Fog 0 時黑帶消失，關雲、關泛光、關大氣都還在）
		const double RealFogK = RealLook(A) ? FMath::SmoothStep(0.005, 0.08, A[P::FogDensity]) : 1.0;      // 霧天 0.08＝原樣，其他天氣 0～0.002＝沒有霧；中間慢慢來
		if (!bWebFog) FogComp->SetFogDensity(F(RealFogK * A[P::FogDensity]));      // 網頁霧的濃度與基準高度在 ApplySunDependent（跟鏡頭高度換算）
		FogComp->SetFogHeightFalloff(F(bWebFog ? azrw::WebHazeFogHeightFalloff() : A[P::FogHeightFalloff]));
		FogComp->SetStartDistance(F(A[P::FogStartDistance] * 100.0));
		FogComp->SetFogMaxOpacity(F(A[P::FogMaxOpacity]));
		FogComp->SetVolumetricFog(A.B(P::FogVolumetric));
		const float Al = F(bWebFog ? azrw::WebHazeAlbedo() : A[P::FogVolumetricAlbedo]);
		FogComp->SetVolumetricFogAlbedo(FLinearColor(Al, Al, Al, 1.f).ToFColor(true));
		FogComp->SetVolumetricFogExtinctionScale(F(A[P::FogVolumetricExtinction]));
		FogComp->SetVolumetricFogDistance(F(A[P::FogVolumetricDistance] * 100.0));
		FogComp->SetVolumetricFogScatteringDistribution(F(bWebFog ? Phase : A[P::FogScatterDistribution]));
		if (FogActor && !bWebFog) FogActor->SetActorLocation(FVector(0.0, 0.0, A[P::FogBaseFt] * 30.48));
		FogAnchorM = -1.0;      // 重算網頁霧的基準高度
	}
	// 第八輪 A/B：霧不畫在比 FogSkyCutoffKm 更遠的地方（UE FogCutoffDistance，cm；天空像素的深度是無限遠 → 不吃霧）。0＝還原成原本的值
	if (FogComp && Changed({P::FogSkyCutoffKm}))
	{
		const double Km = AppliedParams[P::FogSkyCutoffKm];
		if (FFloatProperty* CutProp = FindFProperty<FFloatProperty>(FogComp->GetClass(), TEXT("FogCutoffDistance")))
		{
			if (Km > 0.0)
			{
				if (OrigFogCutoff < 0.f) OrigFogCutoff = CutProp->GetPropertyValue_InContainer(FogComp);
				CutProp->SetPropertyValue_InContainer(FogComp, F(Km * 1e5));
			}
			else if (OrigFogCutoff >= 0.f)
			{
				CutProp->SetPropertyValue_InContainer(FogComp, OrigFogCutoff);
				OrigFogCutoff = -1.f;
			}
			FogComp->MarkRenderStateDirty();
		}
		else if (Km > 0.0) WarnMissingOnce(FogComp, TEXT("FogCutoffDistance"));
	}

	// ---- 體積雲：層的上下界（km）與取樣品質
	if (CloudComp)
	{
		// 第六輪：鏡頭在一般雲頂以上時加長追蹤距離（CloudTracingHighKm，azrw::CloudTraceHigh；雲頂以下和第五輪相同）。讀上一格的鏡頭位置
		const APlayerCameraManager* TraceCam = UGameplayStatics::GetPlayerCameraManager(this, 0);
		// 固定立體雲：從低到高是同一片，取樣也用同一組（舊雲 10,000 呎的那組），不隨鏡頭高度換，爬升時顆粒和濃淡才不會在某個高度跳一下【提案，未在 Unreal 飛過】
		const bool bFixedVol = (VolCloudMat || VolSunMat) && CVarCloudVol.GetValueOnGameThread() > 0;
		const bool bVolHigh = bFixedVol && bTrueSunWas && CVarCloudHigh.GetValueOnGameThread() > 0;      // 固定立體雲上面的中層雲、高空雲
		const bool bHigh = bFixedVol || azrw::CloudTraceHigh(A, TraceCam ? TraceCam->GetCameraLocation().Z * 0.01 : 0.0, bCloudTraceHigh);
		// 雲底以下：合成模式 0 會把山後面的雲塗到山稜上，留下一格格黑階梯（2026-12-24 四種設定對照）→ 改用 1；進雲以後回到 0。上下各留幾百呎，不會來回跳【提案】
		const double LowCamFt = bFixedVol ? 10000.0 : TraceCam ? TraceCam->GetCameraLocation().Z / 30.48 : 0.0;
		const bool bLow = !bFixedVol && RealLook(A) && TraceCam && LowCamFt < A[P::CloudBaseFt] + (bCloudLowMode ? 200.0 : -300.0);
		// 日落用原本那套雲和原本的步長；白天的立體雲才用細步（跳的步數跟著改，跳的距離一樣）【提案】
		// 白天在雲底以下也用同一套：看畫面的步數減半、空白處改細步（跳的距離一樣）。中午風暴 47 → 31 毫秒，靜態放大對照看不出差別（2026-12-24）【提案】
		const bool bDuskSteps = bLow || DuskGrow(A, SunState.elevationDeg) > 0.0005;
		// 日落：往太陽看的取樣從原值慢慢降到 1 倍（太陽 8.5 度→5 度；再早雲還很淡，取樣一降就看得到跳一下）。1 倍和 4 倍放大對照看不出差別，時間少四成（2026-12-24，非獨占）。
		//   看畫面用的步數不能這樣減：減半就起顆粒【提案】
		const auto ShadowScale = [&]() -> float
		{
			if (bTrueSunWas) return F(azrw::kTrueSunShadowSamples);
			// 雲底以下：2 倍和 4 倍放大對照看不出差別（中午 67 → 46 毫秒）；1 倍會漏光，薄雲擋住的地方變亮，不能用【提案】
			// 雲底以上也一樣：20,000 呎平視雲塔 157 → 114 毫秒（各兩張），放大對照看不出差別；1 倍時右塔亮面會變、縮短距離會整片不見（2026-12-24）【提案】
			const double Full = RealLook(A) ? FMath::Min(A[P::CloudShadowSamples], 2.0) : A[P::CloudShadowSamples];
			if (!bDuskSteps || Full <= 1.0) return F(Full);
			return F(FMath::RoundToDouble(FMath::Lerp(Full, 1.0, FMath::Clamp((8.5 - SunState.elevationDeg) / 3.5, 0.0, 1.0)) * 2.0) * 0.5);
		};
		if (bHaveCloudTraceMode && CloudComp->ShadowViewSampleCountScale != ShadowScale()) CloudComp->SetShadowViewSampleCountScale(ShadowScale());
		const auto ShadowKm = [&]() -> float
		{
			// 真的太陽光：太陽下山後照的是月亮。每 0.02 km 一格：原本 0.5 km 一格，換格時近雲會閃一下（金光 68.2、68.6 秒，2026-12-26）【未在 Unreal 飛過】
			if (bTrueSunWas) return F(FMath::CeilToDouble(azrw::TrueSunShadowKm(SunState.elevationDeg > -1.0 ? SunState.elevationDeg : MoonState.elevationDeg) * 50.0) * 0.02);
			// 只有積雲的天空：追到雲頂就夠，步子才細（8 km 平分時暗面會出現一塊邊界很硬的灰藍，2026-12-24）【提案】
			const double Full = A[P::CloudShadowTracingKm];
			if (!RealLook(A) || A[P::CloudRealKit] < 0.5 || A[P::CloudRealKitUCov] <= 0.0 || A[P::CloudRealKitACov] > 0.0 || A[P::CloudRealKitBCov] > 0.0) return F(Full);
			const double Need = 1.1 * A[P::CloudRealKitUThickM] * 0.001 / FMath::Max(FMath::Sin(FMath::DegreesToRadians(SunState.elevationDeg)), 0.05);
			return F(FMath::Min(Full, FMath::Max(3.0, FMath::CeilToDouble(Need * 2.0) * 0.5)));
		};
		if (bHaveCloudTraceMode && CloudComp->ShadowTracingDistance != ShadowKm()) CloudComp->SetShadowTracingDistance(ShadowKm());
		const bool bKitFast = CVarKitFast.GetValueOnGameThread() > 0;
		const bool bKitFastDay = bKitFast && bHigh && !bDuskSteps && A[P::CloudRealKit] > 0.5 && (A[P::CloudRealKitACov] > 0.0 || A[P::CloudRealKitBCov] > 0.0);
		const float KitFastKm = !bKitFast || !bHigh || !bDuskSteps ? 0.f : LowCamFt > 27000.0 ? 128.f : 64.f;
		// 遠雲（KitFar）在低空：追蹤從 100 km 拉到 190 km、步數沒變時，每步 99 → 189 m，雲上每格起伏變成四倍以上、亮面變暗（離線連續小樣）。
		//   步數跟追蹤距離一起加，連片雲的空白處一次跳 6 步（跳的距離和原本差不多）；小積雲 3 步，跳太遠會落在雲裡，亮面變暗；63 km 內每步約 23 m（沒開遠雲、抬頭 35 度原本約 26 m），海平線約 70 m；原本 120 會讓抬頭看的近雲邊起顆粒。
		//   190 km 時 2,700 步。離線量：日落 08 遠雲的逐格閃動約剩三分之一，材質多算約一成半。遠雲沒開時全部照舊【提案，未在 Unreal 量】
		//   打光的時間跟著步數走（顯示卡 32 個像素一組，步數少三成，一組打光的次數也少約三成）→ 2,700 改 1,890 步。離線量單格顆粒：08、09、正午都比 2,700 步粗，但不比沒開遠雲時粗【提案，未在 Unreal 量】
		const double KitFarStep = FMath::Clamp(double(CVarKitFarStep.GetValueOnGameThread()), 0.3, 1.0);
		const double KitFarK = bLow && A[P::CloudRealKit] > 0.5 && A[P::CloudRealKitFar] > 0.0 && A[P::CloudTracingMaxKm] > 100.0 ? FMath::Max(1.001, FMath::Clamp(A[P::CloudTracingMaxKm] * (2.68 / 190.0), 1.0, 2.68) * KitFarStep) : 1.0;
		const float KitFarDist = DuskGrow(A, SunState.elevationDeg) > 0.0005 ? CVarKitFarDistDusk.GetValueOnGameThread() : CVarKitFarDist.GetValueOnGameThread();      // 只有遠雲開著（KitFarK > 1）才會用到      //li46
		const float DistKey = CVarRealHighDist.GetValueOnGameThread() + 1000.f * CVarKitHighDist.GetValueOnGameThread() + (bKitFast ? 0.5f : 0.f) + 0.01f * KitFastKm + 0.001f * KitFarDist + (bFixedVol ? 1.0e5f + float(VolStepM()) : 0.f) + (bVolHigh ? 2.0e5f : 0.f);
		static float LastRealHighDist = -1.f;
		static bool bFarWas = false;
		const bool bTraceModeChanged = !bHaveCloudTraceMode || bHigh != bCloudTraceHigh || bLow != bCloudLowMode || bDuskSteps != bCloudDuskSteps || LastRealHighDist != DistKey || KitFarK != GKitFarK || bFarReady != bFarWas;
		bFarWas = bFarReady;
		LastRealHighDist = DistKey;
		GKitFarK = KitFarK;
		bCloudDuskSteps = bDuskSteps;
		if (RealLook(A)) if (IConsoleVariable* ZC = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VolumetricCloud.StepSizeOnZeroConservativeDensity"))) if (const float Z = bFixedVol ? F(VolZeroSteps(bVolHigh)) : bDuskSteps ? (KitFarK > 1.0 ? FMath::Max(2.f, FMath::RoundToFloat(F((A[P::CloudRealKitUCov] <= 0.0 ? 6.0 : 3.0) * KitFarStep))) : 2.f) : bKitFastDay ? CVarKitDayZero.GetValueOnGameThread() : 4.f; ZC->GetFloat() != Z) ZC->Set(Z, ECVF_SetByCode);
		if (RealLook(A) && (!bHaveCloudTraceMode || bLow != bCloudLowMode))
		{
			if (IConsoleVariable* ModeCVar = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VolumetricRenderTarget.Mode"))) ModeCVar->Set(bLow ? 1 : 0, ECVF_SetByCode);
			// 在雲底下飛：雲都在島後面，雙邊取樣（4）山稜才不會漏出一排天空的亮點；在上空雲會疊在島前面，4 會鋸齒，照舊用 2（2026-12-24 對照）【提案】
			if (IConsoleVariable* UpCVar = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VolumetricRenderTarget.UpsamplingMode"))) UpCVar->Set(bLow ? 4 : 2, ECVF_SetByCode);
		}
		// 元件天空在雲裡和雲上：模式 0 在 6 km 內不沿用上一格，近雲只剩四分之一解析度（糊、雲緣鋸齒）。白天改 1（二分之一）、日落改 3（全解析度）；多的時間由下面 64 km 的步長省回來（2026-12-24 對照）【提案】
		const bool bKitHigh = RealLook(A) && !bLow && A[P::CloudRealKit] > 0.5;
		// 只有散布積雲的天空：遠處的小雲在二分之一解析度會糊成一條條短橫線，改全解析度；時間由 128 km 的步長省回來（步長細四倍畫面一樣）【提案】
		// 陰、雨、雷雨：雲整片又糊，改用中繼畫布的四分之一解析度、每格沿用上一格補滿（16 格補齊）；飛很快時雲邊可能拖影。azr.KitWetMode -1＝照舊直接畫滿、0＝四分之一、1＝二分之一【提案，未在 Unreal 量】
		const int32 WetMode = RealLook(A) && A[P::CloudRealKit] > 0.5 && A[P::CloudRealKitFull] >= 1.0 && A[P::CloudRealKitACov] >= 1.0 && A[P::CloudRealKitFront] <= 0.0 && A.I(P::WeatherType) >= 2 && A.I(P::WeatherType) <= 4 ? CVarKitWetMode.GetValueOnGameThread() : -1;
		const bool bKitCu = bKitHigh && A[P::CloudRealKitUCov] > 0.0 && A[P::CloudRealKitACov] <= 0.0 && A[P::CloudRealKitBCov] <= 0.0;
		if (static IConsoleVariable* KitMode = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VolumetricRenderTarget.Mode")); KitMode && RealLook(A)) if (const int32 Want = WetMode >= 0 ? WetMode : bLow ? 1 : bKitHigh ? (bDuskSteps || bKitCu ? 3 : 1) : CVarRealHighMode.GetValueOnGameThread(); KitMode->GetInt() != Want) KitMode->Set(Want, ECVF_SetByCode);
		bCloudLowMode = bLow;
		// 元件天空在雲底下飛：雲便宜，用全解析度畫，雲邊和逆光的金邊才不會一格一格（多約 9 毫秒）。在雲上也直接畫：經過中繼畫布時，遠處雲脊到海平線全是階梯鋸齒（導演 2026-12-25「雲頂有很多小小尖尖的東西」，一次關一項查到）；現在步長 64 km，日落 10,000 呎 39.2 對 39.9 毫秒，幾乎不花時間【提案】
		if (static IConsoleVariable* RT = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VolumetricRenderTarget")); RT) if (const int32 Want = WetMode < 0 && RealLook(A) && A[P::CloudRealKit] > 0.5 ? 0 : 1; RT->GetInt() != Want) RT->Set(Want, ECVF_SetByCode);
		bCloudTraceHigh = bHigh;
		bHaveCloudTraceMode = true;
		// 穿雲：鏡頭貼近雲層時，雲和天空都不沿用上一格（沿用會留下鋸齒缺口和直影）；離開雲層一、兩千呎慢慢恢復成只有 6 km 內不沿用，遠處維持最清楚的畫法【提案】
		if (RealLook(A) && TraceCam)
		{
			static IConsoleVariable* ReprojCVar = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VolumetricRenderTarget.MinimumDistanceKmToEnableReprojection"));
			const double CamFt = TraceCam->GetCameraLocation().Z / 30.48;
			double In = FMath::SmoothStep(A[P::CloudBaseFt] - 2500.0, A[P::CloudBaseFt] - 1000.0, CamFt) * (1.0 - FMath::SmoothStep(A[P::CloudBaseFt] + 3000.0, A[P::CloudBaseFt] + 4800.0, CamFt));
			// 三朵立體雲比雲層高（塔頂約 12,000 呎）：離它們 7 km 內也算貼近，不然塔邊的天空會拖出一圈暗、一排梳紋。位置和著色器 AZR_BAKE_AT 一致（東、北、寬度 m）【提案】
			static const FVector BakeAt[] = {{-8774.0, 5346.0, 4536.0}, {-1500.0, 3500.0, 2772.0}, {5200.0, -2200.0, 3024.0}};
			const FVector CamM = TraceCam->GetCameraLocation() * 0.01;
			for (const FVector& B : BakeAt)
			{
				const double D = FMath::Sqrt(FMath::Square(CamM.Y - WindOffsetYM - B.X) + FMath::Square(CamM.X - WindOffsetXM - B.Y)) - B.Z;
				In = FMath::Max(In, (1.0 - FMath::SmoothStep(4000.0, 7000.0, D)) * (1.0 - FMath::SmoothStep(A[P::CloudBaseFt] + 9000.0, A[P::CloudBaseFt] + 12000.0, CamFt)) * FMath::SmoothStep(A[P::CloudBaseFt] - 2500.0, A[P::CloudBaseFt] - 1000.0, CamFt));
			}
			const float Km = WetMode >= 0 ? 0.01f : In > 0.99 ? 100000.f : F(6.0 * FMath::Pow(20.0, In));
			if (ReprojCVar && FMath::Abs(ReprojCVar->GetFloat() - Km) > 0.02f * Km) ReprojCVar->Set(Km, ECVF_SetByCode);
		}
		// 寫實外觀：視線往天空和往海面的長度差好幾倍，步長跟著差好幾倍 → 飛進雲裡時畫面在海平線高度有一條橫線、上半部有細顆粒
		//   （2026-12-23 單一改動對照：追蹤距離 60 km 或步長全部拉齊時橫線消失）。所以到滿步數的距離＝追蹤距離，低空時每條視線的步長都一樣；
		//   高空（鏡頭一定在雲頂以上）步數最多乘 2，省成本
		const bool bReal = RealLook(A);
		// 預設天空、白天在高空：看畫面的步數 2 倍 → 1.4 倍，雲塔平視 109 → 88 毫秒，放大對照看不出差別；1 倍以下亮面會變白，不能用（2026-12-24）【提案】
		const double SampleK = bReal ? FMath::Min(A[P::CloudRealKit] < 0.5 && bHigh && !bDuskSteps ? 1.4 : 2.0, azrw::CloudTraceSampleK(A, bHigh)) * (bLow ? 0.5 : 1.0) : azrw::CloudTraceSampleK(A, bHigh);
		// 元件天空：低空的步數只有四分之一，平視時每步約 100 m，飛近雲會起顆粒。貼近最低雲底 400 m 內分四級加到 azr.KitNearMax 倍；3 倍要多約 20 毫秒，太貴，顆粒改由著色器的近處細節壓（//near19）。日落不加，太陽 20 度到 12 度之間收掉（2026-12-25）【提案】
		const auto KitNearK = [&]() -> double
		{
			if (!bReal || !bLow || A[P::CloudRealKit] < 0.5) return 1.0;
			if (A[P::CloudRealKitFull] >= 1.0) return 1.0;      // 陰雨：整片灰雲底，沒有近處的白雲邊，不用加步數      //li46
			double BaseM = 1e9;
			if (A[P::CloudRealKitACov] > 0.0) BaseM = FMath::Min(BaseM, A[P::CloudRealKitABaseM] - 0.6 * A[P::CloudRealKitAThickM]);
			if (A[P::CloudRealKitBCov] > 0.0) BaseM = FMath::Min(BaseM, A[P::CloudRealKitBBaseM] - 0.6 * A[P::CloudRealKitBThickM]);
			if (A[P::CloudRealKitUCov] > 0.0) BaseM = FMath::Min(BaseM, A[P::CloudRealKitUBaseM] - 480.0 * A[P::CloudRealKitUBelly]);
			const double Extra = FMath::Clamp(double(CVarKitNearMax.GetValueOnGameThread()), 1.0, 3.0) - 1.0;
			return 1.0 + 0.25 * Extra * FMath::RoundToDouble(4.0 * FMath::SmoothStep(BaseM - 400.0, BaseM - 200.0, LowCamFt * 0.3048) * FMath::Clamp((SunState.elevationDeg - 12.0) / 8.0, 0.0, 1.0));
		};
		// 固定立體雲：原本 32 km 以上的視線步數不再增加，每步從 31 m 變 185 m，海平線那幾排像素和上下差六倍 → 橫線、顆粒、遠處鋸齒、薄霧幾格內就不見。
		//   改成每條視線都是 VolStepM（步數上限用到追蹤的最遠處），步長也照實交給材質（ROG 逐格圖 2026-12-26；改完還沒在 Unreal 飛過）
		const double VolTraceKm = azrw::CloudTraceKm(A, true), VolSteps = VolTraceKm * 1000.0 / VolStepM();
		const float ViewScale = bFixedVol ? F(VolSteps / 96.0) : F(A[P::CloudViewSamples] * SampleK * RealRainK(A) * (bCloudDuskSteps ? 0.488 : bKitFastDay ? FMath::Clamp(double(CVarKitDayViewK.GetValueOnGameThread()), 0.1, 2.0) : 1.0) * (GKitNearK = KitNearK()) * KitFarK);
		if (bReal && A[P::CloudRealKit] > 0.5 && CloudComp->ViewSampleCountScale != ViewScale) CloudComp->SetViewSampleCountScale(ViewScale);
		{
			// 【提案】薄雲透光（KitThin）開著時，透光低到 0.0002 才當成全擋。引擎預設 0.005：太陽圓盤比天空亮太多，被雲切到的地方會是一刀切的鋸齒。KitThin 0 時不動（認可的天空不變）
			constexpr float kThinStopT = 0.0002f;      // 和 AzrFarPano.ush 的 AZR_FAR_STOP 一樣
			const float StopT = bReal && A[P::CloudRealKit] > 0.5 && A[P::CloudRealKitThin] > 0.0 ? kThinStopT : GetDefault<UVolumetricCloudComponent>()->StopTracingTransmittanceThreshold;
			if (CloudComp->StopTracingTransmittanceThreshold != StopT) CloudComp->SetStopTracingTransmittanceThreshold(StopT);
		}
		if (bTraceModeChanged || Changed({P::CloudLowFt, P::CloudBaseFt, P::CloudTopFt, P::CloudTowerFt, P::CloudAltoAmount, P::CloudAltoBaseFt, P::CloudAltoThickFt,
		             P::CloudCirrusAmount, P::CloudCirrusBaseFt, P::CloudCirrusThickFt, P::CloudTracingMaxKm, P::CloudTracingHighKm, P::CloudRealFloorM,
		             P::CloudLook, P::CloudRealKit, P::CloudRealKitFar, P::CloudRealKitHaze, P::CloudRealKitCity, P::CloudRealKitUnder, P::CloudRealKitFog, P::CloudRealKitFogTopM,
		             P::CloudRealKitCAmt, P::CloudRealKitACov, P::CloudRealKitABaseM, P::CloudRealKitAThickM, P::CloudRealKitBCov, P::CloudRealKitBBaseM, P::CloudRealKitBThickM, P::CloudRealKitUCov, P::CloudRealKitUBaseM, P::CloudRealKitUThickM, P::CloudRealKitFront}))
		{
			azrw::CloudLayerKm L = azrw::CloudLayerExtent(A, GetPlanetRadiusKm(), azrw::CloudTraceKm(A, bHigh));
			if (bFixedVol) { L.bottomKm = 0.02; L.heightKm = bVolHigh ? 13.8 : azrw::kVolTopKm; }      // 立體雲高 700～2,748 m，上層雲到 13,000 m；世界是平的，但引擎的雲層是球殼：90 km 外的平雲在殼裡高 640 m，所以多留
			CloudComp->SetLayerBottomAltitude(F(L.bottomKm));
			CloudComp->SetLayerHeight(F(L.heightKm));
		}
		if (bTraceModeChanged || Changed({P::CloudViewSamples, P::CloudShadowSamples, P::CloudReflectionSamples, P::CloudReflectionRayMax, P::CloudTracingMaxKm, P::CloudTracingHighKm, P::CloudLook, P::WeatherRain, P::CloudRealKit, P::CloudRealKitUCov, P::CloudRealKitACov, P::CloudRealKitBCov,
		                                  P::CloudTracingStartKm, P::CloudShadowTracingKm}))
		{
			// 高空：步數上限、到滿步數的距離、步數倍率一起乘 k，步長不變粗（見 AzrWeatherParams.h CloudTraceHigh）。k＝1 時還原原本的 CVar
			static IConsoleVariable* CapCVar = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VolumetricCloud.ViewRaySampleMaxCount"));
			static IConsoleVariable* DistCVar = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VolumetricCloud.DistanceToSampleMaxCount"));
			const int32 CapBase = OrigViewRayMax >= 0 ? OrigViewRayMax : (CapCVar ? CapCVar->GetInt() : 2048);
			// 寫實雲：8 km 以上的光線就用滿步數（原本要到追蹤上限才滿，近處的雲每一步太長 → 雲面一粒粒的砂紙雜點，r13d 對照拍過）【提案】
			const float DistBase = bReal ? FMath::Min(bKitHigh ? (bKitCu && !bDuskSteps ? 128.f : bKitCu && KitFastKm > 0.f ? KitFastKm : CVarKitHighDist.GetValueOnGameThread()) : bLow ? (KitFarK > 1.0 ? F(KitFarDist / SampleK) : 8.f) : CVarRealHighDist.GetValueOnGameThread(), F(A[P::CloudTracingMaxKm])) : OrigDistToSampleMax >= 0.f ? OrigDistToSampleMax : (DistCVar ? DistCVar->GetFloat() : 50.f);
			ApplyCVarAB(TEXT("r.VolumetricCloud.ViewRaySampleMaxCount"), bFixedVol ? FMath::CeilToInt(VolSteps) + 1 : FMath::RoundToInt(CapBase * SampleK), bFixedVol || SampleK > 1.0001, OrigViewRayMax);
			ApplyCVarFloatAB(TEXT("r.VolumetricCloud.DistanceToSampleMaxCount"), bFixedVol ? F(VolTraceKm) : F(DistBase * SampleK), bFixedVol || bReal || SampleK > 1.0001, OrigDistToSampleMax);
			CloudComp->SetViewSampleCountScale(ViewScale);
			CloudComp->SetShadowViewSampleCountScale(ShadowScale());
			// 天光擷取（海面倒影）和主畫面共用 DistanceToSampleMaxCount（VolumetricCloudRendering.cpp:1782），步數要一起乘 k：
			//   只改距離的話高空的倒影步長變粗一倍，換模式時海面倒影會跳一下（第六輪 ROG 實拍）
			static IConsoleVariable* ReflCVar = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VolumetricCloud.ReflectionRaySampleMaxCount"));
			const int32 ReflM = A.I(P::CloudReflectionRayMax);
			const double ReflK = bFixedVol ? VolTraceKm / 32.0 : SampleK * KitFarK;      // 倒影的步長維持原本 32 km 時那樣
			const int32 ReflBase = ReflM > 0 ? ReflM : (OrigReflRayMax >= 0 ? OrigReflRayMax : (ReflCVar ? ReflCVar->GetInt() : 80));
			ApplyCVarAB(TEXT("r.VolumetricCloud.ReflectionRaySampleMaxCount"), FMath::RoundToInt(ReflBase * ReflK), ReflM > 0 || ReflK > 1.0001, OrigReflRayMax);
			CloudComp->SetReflectionViewSampleCountScale(F(A[P::CloudReflectionSamples] * ReflK));
			CloudComp->SetTracingMaxDistance(F(bFarReady ? FMath::Min(A[P::CloudRealKitCAmt] > 0.0 ? kFarPanoHighKm : kFarPanoKm, azrw::CloudTraceKm(A, bHigh)) : azrw::CloudTraceKm(A, bHigh)));      // 遠景圖可用時只追近處；材質的 CloudTraceMaxKm 不變，雲的樣子才不會變
			CloudComp->SetTracingStartMaxDistance(F(A[P::CloudTracingStartKm]));
			CloudComp->SetShadowTracingDistance(ShadowKm());
		}
		if (Changed({P::CloudGroundBounce}))
		{
			// 雲底的地面反光：UE 用元件的 GroundAlbedo（FColor，sRGB；預設約 0.4）。網頁等效反照率＝0.3 × groundBounce（晴 0.45 → 0.135）【提案】
			const float G = F(kWebGroundAlbedo * A[P::CloudGroundBounce]);
			CloudComp->SetGroundAlbedo(FLinearColor(G, G, G, 1.f).ToFColor(true));
		}
	}

	// ---- 後製（直接改 Settings，沒有渲染狀態要重建）
	if (PostVolume)
	{
		FPostProcessSettings& S = PostVolume->Settings;
		S.bOverride_AutoExposureMethod = true;
		S.AutoExposureMethod = EAutoExposureMethod::AEM_Histogram;
		S.bOverride_AutoExposureBias = true;
		// 網頁整個畫面的曝光 EXPOSURE 10 × 天氣 exp：exp 走曝光補償 log2(exp)（三種模式都算）
		S.AutoExposureBias = F(A[P::PostExposureBias] + azrw::WebExposureBiasEV(A[P::CloudExposure]) + (RealLook(A) ? A[P::PostRealDuskEV] * azrw::RealDuskEV(SunState.elevationDeg) + A[P::PostRainDuskEV] * azrw::RainDuskEV(SunState.elevationDeg) : 0.0) + DuskLiftEV * DuskLift(A, SunState.elevationDeg));
		S.AutoExposureBias += FMath::Log2(FMath::Max(1.f, AAzrStage3Actor::EyeGain));      // 第三關：鏡頭在隧道深處時眼睛適應暗處
		// 布局天空：爬高以後畫面幾乎全是被太陽直射的雲頂，像相機一樣收光（8,000 呎起、28,000 呎收 0.6 級），雲頂才有起伏、不會一片死白；只在白天【提案】
		if (RealLook(A) && A[P::CloudRealSky] > 0.0)      // 換天空的途中 CloudRealSky 是 0～1：這幾處都照比例，不要過半才一次跳
		{
			const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0);
			const double Ft = Cam ? Cam->GetCameraLocation().Z / 30.48 : 0.0;
			S.AutoExposureBias -= F(0.6 * FMath::Min(1.0, A[P::CloudRealSky]) * FMath::SmoothStep(8000.0, 28000.0, Ft) * FMath::Clamp((SunState.elevationDeg - 2.0) / 15.0, 0.0, 1.0));
		}
		if (RealLook(A) && A[P::PostHighDim] > 0.0)      // 高空收光（總表 PostHighDim）：比上面那條早開始
		{
			const APlayerCameraManager* DimCam = UGameplayStatics::GetPlayerCameraManager(this, 0);
			const double DimFt = DimCam ? DimCam->GetCameraLocation().Z / 30.48 : 0.0;
			S.AutoExposureBias -= F(A[P::PostHighDim] * FMath::SmoothStep(5000.0, 14000.0, DimFt) * FMath::Clamp((SunState.elevationDeg - 2.0) / 15.0, 0.0, 1.0));
		}
		const int32 Mode = A.I(P::PostExposureMode);
		const bool bFixed = Mode >= 1;      // 1 固定、2 網頁：最低＝最高＝固定 EV100
		const double FixedEV = Mode == 2 ? azrw::WebFixedEV100(A[P::SunIntensity]) : A[P::PostManualEV];
		S.bOverride_AutoExposureMinBrightness = true;
		S.bOverride_AutoExposureMaxBrightness = true;
		S.AutoExposureMinBrightness = F(bFixed ? FixedEV : FMath::Min(A[P::PostEVMin], A[P::PostEVMax]));
		S.AutoExposureMaxBrightness = F(bFixed ? FixedEV : FMath::Max(A[P::PostEVMin], A[P::PostEVMax]));
		// 固定模式：直方圖的最低＝最高＝固定 EV100（DefaultEngine.ini 開了 ExtendDefaultLuminanceRange，單位是 EV100），
		//   適應速度用 UE 面板上限 20（不到 1 秒就到位）。沒有用 AEM_Manual：Manual 模式下 EV100 與曝光補償的關係文件寫法不清楚（未實測），
		//   min＝max 是 UE 文件寫的鎖定曝光做法。自動截圖、並排比較一律用固定模式（AzrShotRunner）。
		S.bOverride_AutoExposureSpeedUp = true;
		S.AutoExposureSpeedUp = F(bFixed ? 20.0 : A[P::PostAdaptUp]);
		S.bOverride_AutoExposureSpeedDown = true;
		S.AutoExposureSpeedDown = F(bFixed ? 20.0 : A[P::PostAdaptDown]);
		S.bOverride_WhiteTemp = true;
		S.WhiteTemp = F(A[P::PostWhiteTemp]);
		S.bOverride_WhiteTint = true;
		S.WhiteTint = F(A[P::PostWhiteTint]);
		S.bOverride_BloomIntensity = true;
		S.BloomIntensity = F(A[P::PostBloom]);
		S.bOverride_BloomThreshold = true;
		S.BloomThreshold = F(A[P::PostBloomThreshold]);
		S.bOverride_LensFlareIntensity = true;
		S.LensFlareIntensity = F(A[P::PostLensFlare]);
		S.bOverride_LensFlareThreshold = true;
		S.LensFlareThreshold = F(A[P::PostLensFlareThreshold]);
		S.bOverride_VignetteIntensity = true;
		S.VignetteIntensity = F(A[P::PostVignette]);
		// 寫實外觀：日落前後 UE 的低角度日光紅得過頭，飽和度收一點
		const double Low = LowSun(A, SunState.elevationDeg);
		const float Sat = F(A[P::PostSaturation] * (1.0 - 0.15 * Low)), Con = F(FMath::Lerp(A[P::PostContrast], FMath::Min(A[P::PostContrast], DuskContrast), DuskLift(A, SunState.elevationDeg))), Gam = F(A[P::PostGamma]), Gain = F(A[P::PostGain]);
		S.bOverride_ColorSaturation = true;
		S.ColorSaturation = FVector4(Sat, Sat, Sat, 1.f);
		// 太陽低時，太陽旁邊的天空紅、綠都到頂、藍是 0，變成一片死黃：只把亮部的飽和度收一點，並且不讓引擎把顏色再往外撐【提案】
		// Low 要到太陽 6 度以下才開始，17:15～17:50 的太陽旁邊還是死黃：PostDuskHiSoft 讓這一段也收（0＝原樣）【提案】
		const double HiLow = RealLook(A) ? FMath::Max(Low, FMath::Clamp((double)A[P::PostDuskHiSoft], 0.0, 1.0)) : Low;
		S.bOverride_ColorSaturationHighlights = true;
		{ const double Hs = FMath::Lerp(1.0, (double)CVarAzrDuskHiSat.GetValueOnGameThread(), HiLow); S.ColorSaturationHighlights = FVector4(Hs, Hs, Hs, 1.0); }
		S.bOverride_ColorCorrectionHighlightsMin = true;
		S.ColorCorrectionHighlightsMin = F(FMath::Lerp(0.5, 0.25, HiLow));
		S.bOverride_ExpandGamut = true;
		S.ExpandGamut = F(1.0 - HiLow);
		S.bOverride_ColorContrast = true;
		S.ColorContrast = FVector4(Con, Con, Con, 1.f);
		S.bOverride_ColorGamma = true;
		S.ColorGamma = FVector4(Gam, Gam, Gam, 1.f);
		S.bOverride_ColorGain = true;
		S.ColorGain = FVector4(Gain, Gain, Gain, 1.f);
		S.bOverride_FilmGrainIntensity = true;
		S.FilmGrainIntensity = F(A[P::PostFilmGrain]);
		// 網頁色調映射（PBR Neutral → sRGB）：後製材質取代 UE 的色調映射
		const bool bWebTone = A.B(P::PostWebTonemap);
		if (bForce || bWebTone != bTonemapApplied)
		{
			if (!WebTonemapMat && WebTonemapMaterialPath.IsValid()) WebTonemapMat = Cast<UMaterialInterface>(WebTonemapMaterialPath.TryLoad());
			S.WeightedBlendables.Array.RemoveAll([this](const FWeightedBlendable& B) { return WebTonemapMat && B.Object == WebTonemapMat; });
			if (bWebTone)
			{
				if (WebTonemapMat) S.WeightedBlendables.Array.Add(FWeightedBlendable(1.f, WebTonemapMat));
				else UE_LOG(LogAzrWeather, Warning, TEXT("找不到網頁色調映射材質 %s（先跑 ue/Scripts/build_weather_content.py）：畫面用 UE 的色調映射"), *WebTonemapMaterialPath.ToString());
			}
			bTonemapApplied = bWebTone;
		}
		// takram 薄霧後製（SkyHazeMode 1，第五輪；ROG 實拍：雲上會有橫線，預設不用）：色調映射之前加，輸入在 PushMPC（SkyHazePost*）
		const bool bWebHaze = A.I(P::SkyHazeMode) == 1 && A.B(P::FogFromWebHaze);
		if (bForce || bWebHaze != bWebHazeApplied)
		{
			if (!WebHazeMat && WebHazeMaterialPath.IsValid()) WebHazeMat = Cast<UMaterialInterface>(WebHazeMaterialPath.TryLoad());
			S.WeightedBlendables.Array.RemoveAll([this](const FWeightedBlendable& B) { return WebHazeMat && B.Object == WebHazeMat; });
			if (bWebHaze)
			{
				if (WebHazeMat) S.WeightedBlendables.Array.Add(FWeightedBlendable(1.f, WebHazeMat));
				else UE_LOG(LogAzrWeather, Warning, TEXT("找不到 takram 薄霧後製材質 %s（先跑 ue/Scripts/build_weather_content.py）：SkyHazeMode 1 沒有薄霧"), *WebHazeMaterialPath.ToString());
			}
			bWebHazeApplied = bWebHaze;
		}
	}
	ApplySunDependent(bForce);

	LastApplied = AppliedParams;
	bHaveLastApplied = true;
}

void AAzrWeatherDirector::ApplySunDependent(bool bForce)
{
	const azrw::Params& A = AppliedParams;
	const double SinEl = FMath::Sin(FMath::DegreesToRadians(SunState.elevationDeg));
	// 地面／海面雲影濃度：網頁 1 − CS_K × lowK × (1 − exp(−od))，lowK＝smoothstep(0.07, 0.3, sin 仰角)（linear.ts cloudShadow）
	if (SunLight)
	{
		// 寫實外觀：太陽低時一樣投雲影（傍晚的大塊雲影），只在快落到海平線時收掉
		const double Lo = RealLook(A) ? 0.0 : 0.07, Hi = RealLook(A) ? 0.05 : 0.3;
		const float T = F(FMath::Clamp((SinEl - Lo) / (Hi - Lo), 0.0, 1.0));
		CloudShadowK = F(A[P::SunCloudShadowStrength]) * T * T * (3.f - 2.f * T);
		if (bOldGrey) CloudShadowK *= 1.449f;      // 以前的陰雨天：雲再厚也留三成陽光（AzrSea_Through 的 .31）是照晴天、日落的雲縫量的；整片蓋滿的雷雨留著，島上會有一塊塊硬邊的山影。÷ .69 剛好扣到 0，跟當時一樣
		if (bForce) LastCloudShadowOnSurface = -1.f;
		UpdateSunCloudShadow();
	}
	// 霧的入射光（網頁 haze 的日光與天光項；體積霧範圍以外的 UE 高度霧）
	if (FogComp && A.B(P::FogFromWebHaze) && !RealLook(A))
	{
		// 日光（不乘 sin 仰角）、天光都用網頁在鏡頭高度取的 scalar 照度（和 takram 後製同一組）；高度每 250 m 才換一次，不必每格重設霧
		const APlayerCameraManager* LightCam = UGameplayStatics::GetPlayerCameraManager(this, 0);
		const double LightH = LightCam ? FMath::RoundToDouble(FMath::Max(0.0, LightCam->GetCameraLocation().Z * 0.01) / 250.0) * 250.0 : 0.0;
		const azrw::WebHazePost Lt = azrw::WebHazePostInputs(A[P::SunIntensity], SunState.elevationDeg, LightH, A[P::SkyHaze], A[P::CloudCoverage], A[P::CloudSkyLight], 0.0);
		const azrw::FogInscatterUE In = azrw::WebHazeFogInscatter(Lt.sun, Lt.skyLightScale, 0.84, -0.25, 0.58, &Lt.sky);
		// UE 5.9 FogRendering.cpp:459：View.DirectionalInscatteringColor＝這個顏色 × 太陽燈顏色的亮度（＝lux），所以這裡要先除掉，
		//   不除會亮約 12 萬倍（ROG 實拍：太陽那一側的雲、海面、被天光拍到的地面整片白）
		const double SunLum = FMath::Max(A[P::SunIntensity] * A[P::SunWeatherScale], 1e-3);
		const FLinearColor Iso = Lin(In.isotropic), Dir = Lin(In.directional) * FLinearColor(F(1.0 / SunLum), F(1.0 / SunLum), F(1.0 / SunLum), 1.f);
		// UE 把鏡頭高度夾在「霧基準高度＋655 m」以內（FogRendering.cpp MaxObserverHeightDifference），網頁霧的高度尺度是 1 km，鏡頭在高空時會多算十幾倍。
		//   指數霧換基準高度是同一個場：基準移到鏡頭附近、濃度乘 2^(−衰減×基準高度) → 完全等價。基準最高 9.5 km（再高濃度低於 UE 的門檻、霧會整個關掉）
		{
			const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0);
			const double CamM = Cam ? Cam->GetCameraLocation().Z * 0.01 : 0.0;
			// 網頁的門檻：鏡頭高度的密度太低就不畫薄霧（晴天約 15,700 ft 以上）
			const double CutK = azrw::WebHazeCutoff(A[P::SkyHaze], A[P::CloudCoverage], CamM);
			if (FogAnchorM < 0.0 || FMath::Abs(CamM - (FogAnchorM + 300.0)) > 300.0 || FMath::Abs(CutK - FogCutK) > 0.004 || (CutK != FogCutK && (CutK == 0.0 || CutK == 1.0)))
			{
				const double NewM = FMath::Clamp(CamM - 300.0, 0.0, 9500.0);
				if (NewM != FogAnchorM || CutK != FogCutK)
				{
					FogCutK = CutK;
					FogAnchorM = NewM;
					const double ModeK = A.I(P::SkyHazeMode) == 1 || RealLook(A) ? 0.0 : 1.0;      // SkyHazeMode 1：後製算薄霧，UE 高度霧 0
					FogComp->SetFogDensity(F(ModeK * CutK * azrw::WebHazeFogDensity(A[P::SkyHaze], A[P::CloudCoverage]) * FMath::Pow(2.0, -azrw::WebHazeFogHeightFalloff() / 1000.0 * FogAnchorM * 100.0)));
					if (FogActor) FogActor->SetActorLocation(FVector(0.0, 0.0, FogAnchorM * 100.0));
				}
			}
		}
		if (bForce || !NearColor(Iso, LastFogIso) || !NearColor(Dir, LastFogDir))
		{
			SetStructByName<FLinearColor>(FogComp, {TEXT("FogInscatteringLuminance"), TEXT("FogInscatteringColor")}, Iso);
			SetStructByName<FLinearColor>(FogComp, {TEXT("DirectionalInscatteringLuminance"), TEXT("DirectionalInscatteringColor")}, Dir);
			SetFloatByName(FogComp, TEXT("DirectionalInscatteringExponent"), In.directionalExponent);
			SetFloatByName(FogComp, TEXT("DirectionalInscatteringStartDistance"), 0.0);
			const float Sk = F(In.skyAmbientScale);
			SetStructByName<FLinearColor>(FogComp, {TEXT("SkyAtmosphereAmbientContributionColorScale")}, FLinearColor(Sk, Sk, Sk, 1.f));
			FogComp->MarkRenderStateDirty();
			LastFogIso = Iso;
			LastFogDir = Dir;
		}
	}
	else if (FogComp && LastFogIso.A >= 0.f)
	{
		// 從網頁霧切回 UE 霧：入射光還原成 UE 的預設值
		SetStructByName<FLinearColor>(FogComp, {TEXT("FogInscatteringLuminance"), TEXT("FogInscatteringColor")}, FLinearColor(0.447f, 0.638f, 1.0f, 1.f));
		SetStructByName<FLinearColor>(FogComp, {TEXT("DirectionalInscatteringLuminance"), TEXT("DirectionalInscatteringColor")}, FLinearColor(0.25f, 0.25f, 0.125f, 1.f));
		SetFloatByName(FogComp, TEXT("DirectionalInscatteringExponent"), 4.0);
		SetStructByName<FLinearColor>(FogComp, {TEXT("SkyAtmosphereAmbientContributionColorScale")}, FLinearColor::White);
		FogComp->MarkRenderStateDirty();
		LastFogIso = LastFogDir = FLinearColor(-1, -1, -1, -1);
	}
}

void AAzrWeatherDirector::SetRainLens(bool bOn)
{
	if (bOn == bRainLens || !PostVolume) return;
	if (!RainLensMat) RainLensMat = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Materials/M_AzrRainLens.M_AzrRainLens"), nullptr, LOAD_NoWarn | LOAD_Quiet);
	if (!RainLensMat) return;
	PostVolume->Settings.WeightedBlendables.Array.RemoveAll([this](const FWeightedBlendable& B) { return B.Object == RainLensMat; });
	if (bOn) PostVolume->Settings.WeightedBlendables.Array.Add(FWeightedBlendable(1.f, RainLensMat));
	bRainLens = bOn;
}

void AAzrWeatherDirector::ResetFarPano()
{
	bFarReady = false;
	bFarPending = true;
	FarFade = 1.0;
	for (FAzrFarRound& R : FarRounds) R = FAzrFarRound();
}

FVector AAzrWeatherDirector::FarRef(int32 Round) const
{
	const FAzrFarRound& R = FarRounds[Round];
	return R.Cam + FVector(WindOffsetXM - R.Wind.X, WindOffsetYM - R.Wind.Y, 0.0);      // 雲被風吹走多少，算圖的位置就跟著移多少
}

void AAzrWeatherDirector::BeginFarRound(int32 Round, const FVector& CamM, bool bQuick)
{
	FAzrFarRound& R = FarRounds[Round];
	R = FAzrFarRound();
	R.Cam = CamM;
	R.Wind = FVector2D(WindOffsetXM, WindOffsetYM);
	R.SunEl = SunState.elevationDeg;
	R.bStarted = true;
	R.bQuick = bQuick;
	R.Done.Init(0, kFarStrips);
	UKismetRenderingLibrary::ClearRenderTarget2D(this, FarRT[Round * 3 + 2], FLinearColor(1.f, 0.f, 0.f, 0.f));      // 藍色 0＝還沒算，天空球改讀低解析度那一圈
	for (int32 K = 0; K < 3; K++)
	{
		UMaterialInstanceDynamic* M = FarMid[Round * 3 + K];
		M->SetVectorParameterValue(TEXT("FarCam"), FLinearColor(F(CamM.X), F(CamM.Y), F(CamM.Z), 0.f));
		M->SetScalarParameterValue(TEXT("FarShadowKm"), CloudComp ? CloudComp->ShadowTracingDistance : F(AppliedParams[P::CloudShadowTracingKm]));      // 照體積雲現在實際用的距離（白天會縮短），不然交界兩邊明暗不同
		M->SetScalarParameterValue(TEXT("FarShadowN"), F(10.0 * (CloudComp ? CloudComp->ShadowViewSampleCountScale : 1.f)));
	}
}

void AAzrWeatherDirector::DrawFarRect(int32 Round, const FVector2D& Pos, const FVector2D& Size, const FVector2D& Uv, const FVector2D& UvSize)
{
	for (int32 K = 0; K < 3; K++)
	{
		UCanvas* Canvas = nullptr;
		FVector2D CanvasSize;
		FDrawToRenderTargetContext Ctx;
		UKismetRenderingLibrary::BeginDrawCanvasToRenderTarget(this, FarRT[Round * 3 + K], Canvas, CanvasSize, Ctx);
		if (Canvas) Canvas->K2_DrawMaterial(FarMid[Round * 3 + K], Pos, Size, Uv, UvSize);
		UKismetRenderingLibrary::EndDrawCanvasToRenderTarget(this, Ctx);
	}
}

// 三輪輪流用：Front＝最新一輪、Prev＝上一輪（換的時候淡過去）、Back＝正在算的一輪。同一輪都用同一個鏡頭位置算，貼的時候照距離移到現在的位置。
//   每格只算 azr.FarPanoStrips 條；剛換時間天氣、或轉頭每秒超過 25 度時兩倍，沒有別的例外，所以不會有一格突然多算很多而頓一下。
//   每一輪先算低解析度的一圈（6 條），再算看得到的範圍（左右各多 12 度，轉頭時往轉的方向再多留）。轉得太快、清楚的還沒算到的方位先看低解析度的，下一輪補清楚；海面倒影和天光看的其他方向一直用低解析度的。
//   換時間、換天空：舊的圖撐到新的一圈算好（約 20～30 格）再淡過去；時間軸一直拖超過半秒，才先換低解析度的跟上光線。體積雲不必回頭算到最遠。
//   瞬間移動：圖作廢，低解析度的一圈算好之前（約 4 格）體積雲照舊算到最遠。【提案，未在 Unreal 編譯、實拍】
void AAzrWeatherDirector::UpdateFarPano()
{
	const azrw::Params& A = AppliedParams;
	const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0);
	const bool bWant = !bTrueSunWas && Cam && ArtMPC && KitCloudMat && NightDome && RealLook(A) && bCloudLowMode && A[P::CloudRealKit] > 0.5 && A[P::CloudRealKitPano] > 0.5 && A[P::CloudRealKitFar] > 0.0 && A[P::CloudTracingMaxKm] > 100.0 && A[P::CloudRealKitFront] <= 0.0;      // 鋒面的雨牆不走遠景圖
	if (!bWant)
	{
		if (bFarReady) ResetFarPano();
		if (NightDomeMid) NightDomeMid->SetScalarParameterValue(TEXT("FarOn"), 0.f);
		return;
	}
	if (!bFarTried)
	{
		bFarTried = true;
		if (UMaterialInterface* Mat = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Materials/M_AzrFarPano.M_AzrFarPano"), nullptr, LOAD_NoWarn | LOAD_Quiet))
		{
			for (int32 I = 0; I < 9; I++)
			{
				UTextureRenderTarget2D* RT = NewObject<UTextureRenderTarget2D>(this);
				RT->RenderTargetFormat = RTF_RGBA16f;
				RT->AddressX = TA_Wrap;      // 方位繞一圈
				RT->AddressY = TA_Clamp;
				RT->Filter = TF_Bilinear;
				RT->ClearColor = I % 3 == 2 ? FLinearColor(1.f, 0.f, 0.f, 0.f) : FLinearColor(0.f, 0.f, 0.f, 0.f);      // 還沒算的地方＝沒有雲
				RT->bAutoGenerateMips = false;
				RT->InitAutoFormat(kFarW, kFarH + kFarLowH);
				RT->UpdateResourceImmediate(true);
				FarRT.Add(RT);
				UMaterialInstanceDynamic* M = UMaterialInstanceDynamic::Create(Mat, this);
				M->SetScalarParameterValue(TEXT("FarOut"), float(I % 3));
				FarMid.Add(M);
			}
			NightDomeMid = NightDome->CreateAndSetMaterialInstanceDynamic(0);
		}
		else UE_LOG(LogAzrWeather, Warning, TEXT("找不到 M_AzrFarPano（先跑 ue/Scripts/build_sky_kit.py）：遠處的雲照舊每格算"));
		ResetFarPano();
	}
	if (FarMid.Num() != 9 || !NightDomeMid) return;
	if (!FarMid[0]->GetBaseMaterial()->IsComplete()) return;      // 著色器還在編譯：現在畫會把預設材質畫進圖裡

	const FVector C = Cam->GetCameraLocation() * 0.01;
	uint32 Key = 0;
	for (int32 I = 0; I < azrw::kParamCount; I++)
		if (FCStringAnsi::Strncmp(azrw::DescAt(I).key, "CloudReal", 9) == 0) Key = HashCombine(Key, GetTypeHash(F(A.v[I])));
	// 日落的關鍵點、換天氣的過渡會讓參數每格慢慢變：那種不重來，跟著一輪一輪更新；突然跳才先換低解析度的
	const double SunEl = SunState.elevationDeg, Dt = FMath::Max(double(GetWorld()->GetDeltaSeconds()), 1e-3), Yaw = Cam->GetCameraRotation().Yaw;
	const bool bSlow = Blender.Active() || SkyVar.Active() || FMath::Abs(SunEl - FarLastSunEl) > 1e-6;
	const bool bLook = FMath::Abs(SunEl - FarLastSunEl) > 0.5 || (Key != FarKey && !bSlow) || (bFarReady && FMath::Abs(SunEl - FarRounds[FarRounds[FarBack].bStarted ? FarBack : FarFront].SunEl) > 1.0);
	const FVector Rel = C - FVector(WindOffsetXM, WindOffsetYM, 0.0);      // 對著雲的位置：瞬間移動、風的累積歸零都算
	const bool bGo = bFarPending;      // 上一格就等著重算。材質參數（MPC）在這之後才送出去，跳的那一格就算會拿到舊的日光，所以晚一格開始
	if (FVector::Dist(Rel, FarLastCam) > 1500.0) ResetFarPano();
	else if (bLook) { bFarPending = true; if (!bFarReady) FarRounds[FarBack].bStarted = false; }
	FarYawRate += (FMath::Clamp(FMath::FindDeltaAngleDegrees(FarLastYaw, Yaw) / Dt, -180.0, 180.0) - FarYawRate) * FMath::Min(Dt / 0.2, 1.0);
	FarKey = Key;
	FarLastCam = Rel;
	FarLastSunEl = SunEl;
	FarLastYaw = Yaw;

	if (bFarReady) FarFade = FMath::Min(1.0, FarFade + Dt / (FarRounds[FarFront].bQuick ? kFarQuickFadeSec : kFarFadeSec));
	if (bFarPending) FarStaleSec += Dt;
	const bool bQuick = FarStaleSec > 0.5;      // 只跳一次：舊的清楚的圖撐到新的算好；一直拖才先換低解析度的
	bool bDraw = true;
	if (!bFarReady && !bGo && !FarRounds[FarBack].bStarted) bDraw = false;
	else if (!bFarReady && !FarRounds[FarBack].bStarted) { BeginFarRound(FarBack, C, true); bFarPending = bLook; }
	else if (bFarReady && bGo && !(FarRounds[FarBack].bStarted && FarRounds[FarBack].bQuick)) { BeginFarRound(FarBack, C, bQuick); bFarHurry = true; bFarPending = bLook; }      // 時間軸一直拖的時候，讓這一圈先算完換上，再算下一圈
	else if (!FarRounds[FarBack].bStarted) BeginFarRound(FarBack, C, false);

	// 看得到的條：從正中間往兩側；轉頭時往轉的方向多留 2 秒的量
	const double Pitch = FMath::Abs(Cam->GetCameraRotation().Pitch), Lead = FMath::Clamp(FarYawRate * 2.0, -60.0, 60.0);
	const double HalfDeg = Pitch > 55.0 ? 180.0 : (0.5 * Cam->GetFOVAngle() + 12.0) / FMath::Max(FMath::Cos(FMath::DegreesToRadians(Pitch)), 0.5) + 0.5 * FMath::Abs(Lead);      // 抬頭、壓坡度時看到的方位更寬
	const int32 Mid = FMath::FloorToInt32((Yaw + 0.5 * Lead) / 360.0 * kFarStrips), Need = FMath::Min(kFarStrips, 2 * FMath::CeilToInt32(HalfDeg / 360.0 * kFarStrips) + 3);
	const auto At = [&](int32 I) { const int32 S = (Mid + ((I & 1) ? (I + 1) / 2 : -(I / 2))) % kFarStrips; return S < 0 ? S + kFarStrips : S; };

	FAzrFarRound& B = FarRounds[FarBack];
	const FVector BackRef = FarRef(FarBack);
	for (int32 K = 0; K < 3; K++) FarMid[FarBack * 3 + K]->SetVectorParameterValue(TEXT("FarCam"), FLinearColor(F(BackRef.X), F(BackRef.Y), F(BackRef.Z), 0.f));
	int32 Left = FMath::Clamp(CVarFarStrips.GetValueOnGameThread(), 1, 12) * (!bDraw ? 0 : !bFarReady || bFarHurry || FMath::Abs(FarYawRate) > 25.0 ? 2 : 1);
	for (; Left > 0 && B.Low < kFarLowStrips; Left--, B.Low++)
	{
		const int32 W = kFarLowW / kFarLowStrips, X0 = B.Low == 0 ? 0 : 1 + W * B.Low, X1 = 1 + W * (B.Low + 1) + (B.Low == kFarLowStrips - 1 ? 1 : 0);      // 左右各多一格重複，繞一圈才接得上
		DrawFarRect(FarBack, FVector2D(double(X0), double(kFarH)), FVector2D(double(X1 - X0), double(kFarLowH)), FVector2D(double(X0 - 1) / kFarLowW, 1.0), FVector2D(double(X1 - X0) / kFarLowW, 1.0));      // 直向 1～2＝低解析度（AzrFar_Cell）
	}
	bool bAll = B.Low >= kFarLowStrips;
	if (bAll && !B.bQuick)
		for (int32 I = 0; I < Need; I++)
		{
			const int32 S = At(I);
			if (B.Done[S]) continue;
			if (Left <= 0) { bAll = false; break; }
			DrawFarRect(FarBack, FVector2D(double(S * kFarW / kFarStrips), 0.0), FVector2D(double(kFarW / kFarStrips), double(kFarH)), FVector2D(double(S) / kFarStrips, 0.0), FVector2D(1.0 / kFarStrips, 1.0));
			B.Done[S] = 1;
			Left--;
		}
	if (bAll && !bFarReady)
	{
		Swap(FarFront, FarBack);
		FarPrev = FarFront;
		FarFade = 1.0;
		bFarReady = true;
		bFarHurry = true;      // 先頂著的是低解析度的，清楚的快點算
		FarStaleSec = 0.0;
		FarRounds[FarBack].bStarted = false;
	}
	else if (bAll && FarFade >= 1.0)
	{
		const int32 Free = FarPrev == FarFront ? 3 - FarFront - FarBack : FarPrev;
		FarPrev = FarFront;
		FarFront = FarBack;
		FarBack = Free;
		FarFade = 0.0;
		if (!bFarPending) { bFarHurry = false; FarStaleSec = 0.0; }
		FarRounds[FarBack].bStarted = false;
	}

	static const FName TexN[2][3] = {{TEXT("FarA0"), TEXT("FarB0"), TEXT("FarC0")}, {TEXT("FarA1"), TEXT("FarB1"), TEXT("FarC1")}};
	for (int32 S = 0; S < 2; S++)
	{
		const int32 R = S ? FarPrev : FarFront;
		for (int32 K = 0; K < 3; K++) NightDomeMid->SetTextureParameterValue(TexN[S][K], FarRT[R * 3 + K]);
		const FVector Ref = FarRef(R);
		NightDomeMid->SetVectorParameterValue(S ? TEXT("FarCam1") : TEXT("FarCam0"), FLinearColor(F(Ref.X), F(Ref.Y), F(Ref.Z), 0.f));
	}
	NightDomeMid->SetScalarParameterValue(TEXT("FarFade"), F(FMath::SmoothStep(0.0, 1.0, FarFade)));
	NightDomeMid->SetScalarParameterValue(TEXT("FarThin"), F(A[P::CloudRealKitThin]));
	NightDomeMid->SetScalarParameterValue(TEXT("FarLayer"), F(A[P::CloudRealKitACov] > 0.0 ? A[P::CloudRealKitABaseM] + 0.4 * A[P::CloudRealKitAThickM] : A[P::CloudRealKitUCov] > 0.0 ? A[P::CloudRealKitUBaseM] + 0.4 * A[P::CloudRealKitUThickM] : A[P::CloudRealKitBBaseM]));
	NightDomeMid->SetScalarParameterValue(TEXT("FarOn"), bFarReady ? 1.f : 0.f);
	NightDomeMid->SetVectorParameterValue(TEXT("FarSunScale"), SunLight ? SunLight->CloudScatteredLuminanceScale : FLinearColor::White);
}

bool AAzrWeatherDirector::TrueSun() const
{
	return VolSunMat && SunMPC && ArtMPC && RealCloudMat && SunLight && MoonLight && SkyComp && CloudComp && PostVolume && CVarCloudVol.GetValueOnGameThread() > 0 && CVarTrueSun.GetValueOnGameThread() > 0 && RealLook(AppliedParams) && AppliedParams[P::CloudRealKit] > 0.5;
}

void AAzrWeatherDirector::SetPlaneShade(const FVector& PosCm, const FVector& Fwd, const FVector& Up, double TipM)
{
	UWorld* W = GetWorld(); UMaterialParameterCollectionInstance* Inst = W && SunMPC ? W->GetParameterCollectionInstance(SunMPC) : nullptr; if (!Inst) return;
	auto Set = [Inst](const TCHAR* Name, const FVector& V, double A) { Inst->SetVectorParameterValue(Name, FLinearColor(F(V.Y), F(V.X), F(V.Z), F(A))); };      // 雲的著色器用東、北、高
	Set(TEXT("PlanePos"), PosCm / 100.0, 1.0); Set(TEXT("PlaneFwd"), Fwd, TipM); Set(TEXT("PlaneUp"), Up, 0.0);
}

static TAutoConsoleVariable<float> CVarLocalExp(TEXT("azr.LocalExposure"), 1.f, TEXT("傍晚的局部曝光：1＝照 TrueSunCamera、0＝關（並排比對用）"));
static TAutoConsoleVariable<int32> CVarNukeGradeMix(TEXT("azr.Nuke.GradeMix"), 1, TEXT("核爆時的調色：1＝現在時刻和日落兩套直接混，0＝照舊把太陽高度滑過去（夜裡、白天引爆約 1 秒天空會一沉一浮）"));
static TAutoConsoleVariable<float> CVarLocalExpHi(TEXT("azr.LocalExposure.Highlight"), 0.f, TEXT("試拍用：高光反差剩幾成；0＝照 TrueSunCamera"));
static TAutoConsoleVariable<float> CVarLocalExpDetail(TEXT("azr.LocalExposure.Detail"), 0.f, TEXT("試拍用：小地方的明暗放大幾倍；0＝照 TrueSunCamera"));
static TAutoConsoleVariable<int32> CVarLocalExpOwn(TEXT("azr.LocalExposure.Own"), 1, TEXT("局部曝光用誰的：1＝自己那份（鏡頭動的時候雲不變色，AzrLocalExposure.cpp）、0＝引擎內建（並排比對用）"));
/** 局部曝光：亮的大區塊壓、暗的大區塊提，小地方的明暗另外放大 */
static void SetLocalExposure(FPostProcessSettings& S, bool bOn, float Highlight, float Shadow, float Detail)
{
	S.bOverride_LocalExposureMethod = S.bOverride_LocalExposureHighlightContrastScale = S.bOverride_LocalExposureShadowContrastScale = S.bOverride_LocalExposureDetailStrength = S.bOverride_LocalExposureBlurredLuminanceBlend = bOn;
	S.LocalExposureMethod = ELocalExposureMethod::Bilateral;
	S.LocalExposureHighlightContrastScale = Highlight;
	S.LocalExposureShadowContrastScale = Shadow;
	S.LocalExposureDetailStrength = Detail;
	S.LocalExposureBlurredLuminanceBlend = .3f;
}

/** 泛光六層的比重；null＝不管，用引擎預設 */
static void SetBloomTints(FPostProcessSettings& S, const double* T)
{
	static const FPostProcessSettings Def;
	const auto C = [T](int32 I, const FLinearColor& D) { return T ? FLinearColor(F(T[I]), F(T[I]), F(T[I]), 1.f) : D; };
	S.bOverride_Bloom1Tint = S.bOverride_Bloom2Tint = S.bOverride_Bloom3Tint = S.bOverride_Bloom4Tint = S.bOverride_Bloom5Tint = S.bOverride_Bloom6Tint = T != nullptr;
	S.Bloom1Tint = C(0, Def.Bloom1Tint);
	S.Bloom2Tint = C(1, Def.Bloom2Tint);
	S.Bloom3Tint = C(2, Def.Bloom3Tint);
	S.Bloom4Tint = C(3, Def.Bloom4Tint);
	S.Bloom5Tint = C(4, Def.Bloom5Tint);
	S.Bloom6Tint = C(5, Def.Bloom6Tint);
}

// ---- 這次起飛的天空。同一份雲要同時給：雲（自己的步驟、引擎的雲材質）、海和島的雲影、太陽被雲擋住幾成。少接一個，影子就會對不上雲
static const TCHAR* const SkyVols[6] = {TEXT("VT_AzrVolS"), TEXT("VT_AzrVolV"), TEXT("VT_AzrVolG0"), TEXT("VT_AzrVolG1"), TEXT("T_AzrVolHi"), TEXT("VT_AzrVolSun")};      // 去掉前綴就是材質參數的名稱
static FString SkyPath(int32 N, const TCHAR* Name) { return N == 0 ? FString::Printf(TEXT("/Game/AzrWeather/Textures/CloudsReal/%s"), Name) : FString::Printf(TEXT("/Game/AzrWeather/Skies/%d/%s"), N, Name); }

bool AAzrWeatherDirector::HasSky(int32 N)
{
	if (N < 0) return false;
	if (IsKit(N)) { for (const TCHAR* Name : {TEXT("Textures/CloudsReal/T_AzrSkyKit"), TEXT("Textures/CloudsReal/VT_AzrRealShape"), TEXT("Textures/CloudsReal/VT_AzrRealDetail"), TEXT("Materials/M_AzrCloudKit")}) if (!FPackageName::DoesPackageExist(FString(TEXT("/Game/AzrWeather/")) + Name)) return false; return true; }
	for (const TCHAR* Name : SkyVols) if (!FPackageName::DoesPackageExist(SkyPath(N, Name))) return false;
	return true;
}

int32 AAzrWeatherDirector::RandomSky()
{
	TArray<int32> Have;
	for (int32 N = 0; N < 16; N++) if (!IsKit(N) && HasSky(N)) Have.Add(N);
	return Have.Num() > 0 ? Have[FMath::RandRange(0, Have.Num() - 1)] : 0;
}

UTexture* AAzrWeatherDirector::SkyTexture(const TCHAR* Name) const
{
	bool bPerSky = false;      // 雜訊圖（VT_AzrRealShape）全部天空共用
	for (int32 I = 0; I < 6; I++) if (FCString::Strcmp(SkyVols[I], Name) == 0) { bPerSky = true; if (SkyNow.IsValidIndex(I)) return SkyNow[I]; if (KitSky()) return nullptr; }
	return LoadObject<UTexture>(nullptr, *FString::Printf(TEXT("%s.%s"), *SkyPath(bPerSky ? SkySet : 0, Name), Name));
}

void AAzrWeatherDirector::BindSky(UMaterialInstanceDynamic* Mid) const
{
	if (!Mid) return;
	for (const TCHAR* Name : SkyVols)
	{
		const FName Param(FString(Name).RightChop(FString(Name).Find(TEXT("_")) + 1));
		UTexture* Old = nullptr;
		if (!Mid->GetTextureParameterValue(FHashedMaterialParameterInfo(Param), Old)) continue;
		if (UTexture* T = SkyTexture(Name); T && T != Old) Mid->SetTextureParameterValue(Param, T);
	}
	// T_AzrVolHi2：要用時接真的；不用時接回材質原本的（小圖），真的那張才放得掉
	static const FName PHi2(TEXT("AzrVolHi2"));
	if (UTexture* Old = nullptr; Mid->GetTextureParameterValue(FHashedMaterialParameterInfo(PHi2), Old))
	{
		UTexture* Def = nullptr; if (Mid->Parent) Mid->Parent->GetTextureParameterValue(FHashedMaterialParameterInfo(PHi2), Def);
		UTexture* const T = Hi2Tex ? Hi2Tex.Get() : Def;
		if (T && T != Old) Mid->SetTextureParameterValue(PHi2, T);
	}
}

// 引擎的雲平常直接用材質本身：要換接貼圖時換成一份實例才接得上
void AAzrWeatherDirector::EnsureSkyMat()
{
	if (SkyMat || !VolSunMat) return;
	const UMaterialInterface* const Drawn = CloudComp ? CloudComp->Material.Get() : nullptr;
	SkyMat = UMaterialInstanceDynamic::Create(VolSunMat, this); BindSky(SkyMat);
	if (CloudComp && Drawn == VolSunMat) CloudComp->SetMaterial(SkyMat);
}

// 引擎的雲材質讀陽光的那張跟著環開關換（自己的雲繪製步驟在 PushCloudPass 換）。換天空時 BindSky 會接回整張，這裡每格看一次
void AAzrWeatherDirector::BindSunRing()
{
	static const FName PSun(TEXT("AzrVolSun"));
	if (bSunRingOn) EnsureSkyMat();
	if (!SkyMat) return;
	UTexture* Old = nullptr;
	if (!SkyMat->GetTextureParameterValue(FHashedMaterialParameterInfo(PSun), Old)) return;
	UTexture* const Want = bSunRingOn && SunRingFeed ? SunRingFeed->Texture() : SkyTexture(TEXT("VT_AzrVolSun"));
	if (Want && Want != Old) SkyMat->SetTextureParameterValue(PSun, Want);
}

#if WITH_EDITOR
// 從每份天空的 VT_AzrVolSun 切出 32 個檔（AzrSunRing::ExportSky）。重匯陽光圖以後要重跑（ue/Scripts/export_sun_slots.py）
static FAutoConsoleCommand CmdExportSunSlots(TEXT("azr.ExportSunSlots"), TEXT("把每份天空的雲陽光圖 VT_AzrVolSun 切成 32 個檔，放 Content/AzrWeather/SunSlots/<天空>/（azr.SunRing 讀）"), FConsoleCommandDelegate::CreateLambda([]()
{
	for (int32 N = 0; N < 6; N++)
	{
		const FString P = SkyPath(N, TEXT("VT_AzrVolSun"));
		if (!FPackageName::DoesPackageExist(P)) continue;
		UTexture* const T = LoadObject<UTexture>(nullptr, *FString::Printf(TEXT("%s.VT_AzrVolSun"), *P));
		if (T) FTextureCompilingManager::Get().FinishCompilation({T});      // 還在編的貼圖拿不到資料
		FString Err; const int32 K = T ? AzrSunRing::ExportSky(T, N, Err) : 0;
		if (K) { UE_LOG(LogAzrWeather, Display, TEXT("陽光切檔：第 %d 份天空切好 %d 份"), N, K); }
		else { UE_LOG(LogAzrWeather, Error, TEXT("陽光切檔：第 %d 份天空失敗：%s"), N, T ? *Err : TEXT("載不到 VT_AzrVolSun")); }
	}
}));
#endif

// 載 T_AzrVolHi2（打包時在 Textures/CloudsHi2，DefaultGame.ini 整個資料夾帶；舊專案還在 CloudsReal）
UTexture* AAzrWeatherDirector::LoadHi2()
{
	for (const TCHAR* P : {TEXT("/Game/AzrWeather/Textures/CloudsHi2/T_AzrVolHi2.T_AzrVolHi2"), TEXT("/Game/AzrWeather/Textures/CloudsReal/T_AzrVolHi2.T_AzrVolHi2")})
		if (UTexture* T = LoadObject<UTexture>(nullptr, P, nullptr, LOAD_NoWarn | LOAD_Quiet)) return T;
	UE_LOG(LogAzrWeather, Error, TEXT("找不到 T_AzrVolHi2：azr.CloudHigh 2、3 的中層雲只剩原本那種"));
	return nullptr;
}

// azr.CloudHigh 換到 2、3（或從 2、3 換回）時：載或放 T_AzrVolHi2，所有接雲圖的材質重接一次（海、F-14 看 SkySerial 換了自己重接）
void AAzrWeatherDirector::RebindHi2(bool bWant)
{
	Hi2Tex = bWant ? LoadHi2() : nullptr;
	if (bWant) EnsureSkyMat();
	SkySerial++;
	BindSky(SkyMat);
	for (UMaterialInstanceDynamic* M : ShMid) BindSky(M);
	if (IcMid) BindSky(IcMid);
	BindSky(SunShadowMid);
	BindSky(IsleMoonMid);
	CloudPassTex.Reset();      // 自己的雲繪製步驟下一次重抓七張
	UE_LOG(LogAzrWeather, Display, TEXT("中層雲另外兩種分布 T_AzrVolHi2：%s"), Hi2Tex ? TEXT("載入") : TEXT("不載"));
}

// 顯示記憶體只留這次起飛的那份天空。兩份都留著會頂到上限，飛行中一直搬進搬出：約 5 秒頓一下、18 秒大頓一下（12-29 ROG）
static TAutoConsoleVariable<float> CVarDayHorizon(TEXT("azr.DayHorizon"), 1.f, TEXT("白天海平線不要黃：貼著海平線的天空改查高 5 度的，0＝關（比對用）、1＝開。太陽 11 度以下、陰雨天不作用【提案】"));
static TAutoConsoleVariable<int32> CVarSkyFree(TEXT("azr.SkyFree"), 1, TEXT("1＝換到別份天空後，把上一份的雲圖從顯示卡拿掉；0＝兩份都留著（比對用）"));

static TAutoConsoleVariable<int32> CVarSkyIdle(TEXT("azr.SkyIdle"), 1, TEXT("1＝換天空時，等顯示卡真的放掉舊的那份才載新的；0＝不等（比對用）"));

// 打包後，雲圖上傳過顯示卡就不留在記憶體，原來那個物件拿掉以後叫不回來：再用到時，用新的名字從檔案重新載一份
bool AAzrWeatherDirector::LoadSky(int32 N, TArray<TObjectPtr<UTexture>>& Out)
{
	Out.Reset(); if (IsKit(N)) return true;      // 這片天空沒有立體雲海那六張圖
	if (SkyOldN.Contains(N)) { for (int32 I = 0; I < SkyOld.Num(); I++) if (SkyOldN[I] == N) Out.Add(SkyOld[I]); return Out.Num() == 6; }      // 剛換下來、還沒拿掉：直接拿回來用
	const bool bCopy = (SkyFreed >> N & 1) != 0; FString Pkg[6];
	if (bCopy)
	{
		SkyCopies++;
		for (int32 I = 0; I < 6; I++)
		{
			const FString From = SkyPath(N, SkyVols[I]); Pkg[I] = FString::Printf(TEXT("/Temp/AzrSky/%d_%s"), SkyCopies, SkyVols[I]);
			FLinkerInstancingContext Ctx; Ctx.AddPackageMapping(FName(*From), FName(*Pkg[I]));
			LoadPackageAsync(FPackagePath::FromPackageNameChecked(From), FName(*Pkg[I]), FLoadPackageAsyncDelegate(), PKG_None, INDEX_NONE, 0, &Ctx);
		}
		FlushAsyncLoading();
	}
	for (int32 I = 0; I < 6; I++)
	{
		UTexture* T = bCopy ? FindObject<UTexture>(nullptr, *FString::Printf(TEXT("%s.%s"), *Pkg[I], SkyVols[I])) : LoadObject<UTexture>(nullptr, *FString::Printf(TEXT("%s.%s"), *SkyPath(N, SkyVols[I]), SkyVols[I]));
		if (!T) { UE_LOG(LogAzrWeather, Error, TEXT("第 %d 份天空的 %s 載不進來"), N, SkyVols[I]); return false; }
		Out.Add(T);
	}
#if WITH_EDITOR
	// 編輯器裡貼圖是背景轉檔，沒轉好先給一張空的代替：換天空後好幾格雲沒有散開的光，變成死白（12-29 雲端）。安裝版的圖早就轉好，沒有這件事
	{ TArray<UTexture*> Busy; for (UTexture* T : Out) if (T->IsCompiling()) Busy.Add(T); if (Busy.Num() > 0) FTextureCompilingManager::Get().FinishCompilation(Busy); }
#endif
	return true;
}

// 從顯示卡拿掉一份雲圖；還在載入的拿不掉，回 false
bool AAzrWeatherDirector::DropSky(const TArray<TObjectPtr<UTexture>>& Tex, const TArray<int32>& Set)
{
	FlushRenderingCommands();
	for (UTexture* T : Tex)      // 還在載入的拿不掉，之後才會自己跑進顯示記憶體，沒人用也沒人放（12-29 ROG 日落起飛）：等它載完
	{
		bool bBusy = T && (!T->GetResource() || T->HasPendingInitOrStreaming() || !T->IsFullyStreamedIn());
#if WITH_EDITOR
		bBusy |= T && T->IsDefaultTexture();
#endif
		if (bBusy) return false;
	}
	double MB = 0;
	for (int32 I = 0; I < Tex.Num(); I++) if (UTexture* T = Tex[I]; T && T->GetResource())
	{
		MB += T->CalcTextureMemorySizeEnum(TMC_AllMips) / 1048576.0; T->ReleaseResource();
		if (!T->GetPathName().StartsWith(TEXT("/Temp/"))) SkyFreed |= 1u << Set[I];
	}
	UE_LOG(LogAzrWeather, Display, TEXT("上一份天空的雲圖已從顯示卡拿掉，約 %.0f MB"), MB); return true;
}

void AAzrWeatherDirector::FreeOldSky()
{
	if (SkyFreeIn <= 0 || --SkyFreeIn > 0) return;
	if (!DropSky(SkyOld, SkyOldN)) { SkyFreeIn = 1; return; }
	SkyOld.Reset(); SkyOldN.Reset();
}

bool AAzrWeatherDirector::ChooseSky(int32 N)
{
	if (N == SkySet) return true;
	if (!HasSky(N)) { UE_LOG(LogAzrWeather, Error, TEXT("天空第 %d 份不完整（要 %s 等六張），照舊用第 %d 份"), N, *SkyPath(N, SkyVols[0]), SkySet); return false; }
	UTexture* Old = nullptr;
	if (!VolSunMat || !VolSunMat->GetTextureParameterValue(FHashedMaterialParameterInfo(TEXT("AzrVolS")), Old)) { UE_LOG(LogAzrWeather, Error, TEXT("雲的材質還是舊的，換不了天空：重跑 build_cloud_vol_sun.py 和 build_ground_content.py（AZR_GROUND_ONLY=ocean_v2）")); return false; }
	TArray<TObjectPtr<UTexture>> Next, Was = SkyNow;
	if (Was.Num() == 0 && !KitSky() && !LoadSky(SkySet, Was)) return false;
	const bool bKitWas = KitSky(); if (bKitWas) KitOn(false);
	// 先拿掉再載新的，兩份不會同時在顯示卡裡（多 0.9 GB；導演 12-29 20:46：顯存不能超過 6 GB）。還在載入、拿不掉時才走 10 格後再拿掉的路
	bool bDropped = false; const bool bDrawing = CloudPassTex.Num() > 0;
	if (CVarSkyFree.GetValueOnGameThread() != 0 && !SkyOld.Num())
	{
		// 開場時上一份可能還沒載完，拿不掉：先等它載完，不然兩份會疊在一起（12-29 雲端試開查到，那時走了 10 格後的路）
#if WITH_EDITOR
		{ TArray<UTexture*> Busy; for (UTexture* T : Was) if (T && T->IsCompiling()) Busy.Add(T); if (Busy.Num() > 0) FTextureCompilingManager::Get().FinishCompilation(Busy); }
#endif
		for (UTexture* T : Was) if (T) T->WaitForPendingInitOrStreaming();
		TArray<int32> Set; Set.Init(SkySet, Was.Num()); bDropped = DropSky(Was, Set);
		// 叫顯示卡放掉以後，它要把手上的格子畫完才真的還。不等的話新的那份先載進來，兩份疊一段（ROG 12-29 換的當下多 0.4 GB，推測是這個，還沒量證）
		if (bDropped) { const bool bIdle = CVarSkyIdle.GetValueOnGameThread() != 0; for (int32 I = 0; I < (bIdle ? 2 : 1); I++) { ENQUEUE_RENDER_COMMAND(AzrDropSky)([bIdle](FRHICommandListImmediate& R) { if (bIdle) R.SubmitAndBlockUntilGPUIdle(true); else R.ImmediateFlush(EImmediateFlushType::FlushRHIThreadFlushResources); }); FlushRenderingCommands(); } }
	}
	bool bOk = LoadSky(N, Next);
	if (!bOk)      // 原本那份已經拿掉的話要重新載，材質也要跟著下面全部重接
	{
		if (!bDropped) return false;
		UE_LOG(LogAzrWeather, Error, TEXT("天空第 %d 份載不進來，重新載原本的第 %d 份"), N, SkySet); N = SkySet; if (!LoadSky(N, Next)) return false;
	}
	for (int32 I = SkyOld.Num() - 1; I >= 0; I--) if (SkyOldN[I] == N) { SkyOld.RemoveAt(I); SkyOldN.RemoveAt(I); }
	if (!bDropped && CVarSkyFree.GetValueOnGameThread() != 0) { for (UTexture* T : Was) { SkyOld.Add(T); SkyOldN.Add(SkySet); } SkyFreeIn = 10; }      // 海、飛機下一格才換接，等 10 格再拿掉
	SkyNow = Next; SkySet = N; SkySerial++;
	if (IsKit(N)) KitOn(true);
	const UMaterialInterface* const Drawn = CloudComp ? CloudComp->Material.Get() : nullptr; const bool bSwap = Drawn && (Drawn == VolSunMat || Drawn == SkyMat);
	SkyMat = IsKit(N) || (N == 0 && (SkyFreed & 1) == 0 && !Hi2Tex && !bSunRingOn) ? nullptr : UMaterialInstanceDynamic::Create(VolSunMat, this); BindSky(SkyMat);
	if (IsKit(N)) { if (CloudComp) CloudComp->SetMaterial(KitCloudMat); }
	else if (bSwap || (bKitWas && CloudComp)) CloudComp->SetMaterial(SkyMat ? static_cast<UMaterialInterface*>(SkyMat.Get()) : VolSunMat.Get());      // 引擎的雲也當場換，不等下一次 ApplyToScene
	CloudPassTex.Reset(); CloudPassSun = nullptr; bCloudPassSunTried = bCloudPassSunCounted = false;
	// 雲影圖整張重畫：等新的雲形載完才開始，不留舊影子
	ShVol.Reset(); bShVolReady = false; ShHave = ShTile = 0; ShValid = 0.f; ShLastEl = 1e9; IcHave = IcTile = 0; IcValid = 0.f;
	for (UMaterialInstanceDynamic* M : ShMid) BindSky(M);
	if (IcMid) BindSky(IcMid);
	if (ShMid.Num() > 0) { ShVol.Add(SkyTexture(SkyVols[0])); ShVol.Add(SkyTexture(SkyVols[1])); }
	BindSky(SunShadowMid);
	BindSky(IsleMoonMid);
	// 海、飛機、海面的陽光圖各有自己的材質，平常下一格才換接；舊的已經拿掉，這裡就一起換，不讓它們有一格讀到空的
	if (bDropped) for (TObjectIterator<UMaterialInstanceDynamic> It; It; ++It) if (It->GetWorld() == GetWorld()) BindSky(*It);
	if (bDropped && bDrawing) PushCloudPass();      // 舊的已經拿掉了：這一格就要接上新的
	UE_LOG(LogAzrWeather, Display, TEXT("這次起飛的天空：第 %d 份"), N);
	return bOk;
}

bool AAzrWeatherDirector::RecordingSkyOk() const
{
	if (KitSky()) { UE_LOG(LogAzrWeather, Display, TEXT("錄影檢查：天空第 %d 份（導演認可的日落，日落0%d）"), SkySet, SkySet == kKitSky ? 9 : 8); return true; }      // 不用雲海那份陽光圖
	const TCHAR* const Cmd = FCommandLine::Get(); const auto Bytes = [](int32 N) { FString F; return FPackageName::DoesPackageExist(SkyPath(N, TEXT("VT_AzrVolS")), &F) ? IFileManager::Get().FileSize(*F) : int64(-1); };
	const auto Clock = [](double H) { const int32 M = FMath::RoundToInt(H * 60); return FString::Printf(TEXT("%d:%02d"), M / 60, M % 60); };
	const double Hour = Applied()[P::TimeHour]; const int64 Size = Bytes(SkySet); FString Bad, A;
	UTexture* const Sun = SkyTexture(TEXT("VT_AzrVolSun"));
#if WITH_EDITOR
	if (Sun && Sun->IsCompiling()) FTextureCompilingManager::Get().FinishCompilation({Sun});
#endif
	const IConsoleVariable* const FirstVar = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.CloudPass.SunFirst"));
	const int32 Num = Sun ? FMath::RoundToInt(Sun->GetSurfaceWidth() / 512.f * Sun->GetSurfaceDepth() / 32.f) : 0, First = FirstVar ? FirstVar->GetInt() : 0;
	const azrw::TrueSunVolSlot Need = azrw::TrueSunVol(SunState.azimuthDeg, SunState.elevationDeg); const int32 Lo = int32(Need.slot), Hi = Lo + (Need.mix > .001 ? 1 : 0);      // 要混的兩份都要有；太陽 −4 度以下不用這張
	if (Need.gain > 0 && (Lo < First || Hi >= First + Num))
		Bad += FString::Printf(TEXT("陽光圖只裝了第 %d～%d 份，%s 要第 %d～%d 份，雲的明暗會是別的時刻的。正式的有 32 份。雲端縮小版要寫對第一份的編號：晴天裝 Content_晴天雲_認可白天05_只給雲端_1231.tar、加 azr.CloudPass.SunFirst=18，只能拍 13:30～17:20；雲海 0607 那包加 azr.CloudPass.SunFirst=27，只能拍 17:44～17:53。"), First, First + Num - 1, *Clock(Hour), Lo, Hi);
#if WITH_EDITOR      // 打包後雲圖的資料不在這個檔裡，大小比不出來
	if (SkySet > 0 && Size > 0 && FMath::Abs(Size - Bytes(0)) < 4096)      // 內容一樣時只差路徑長度，十幾個位元組
		Bad += FString::Printf(TEXT("第 %d 份天空其實是雲海的複製品（Content_AzrWeather_0607 那包就是），不是晴天。裝 Content_晴天雲_認可白天05_只給雲端_1231.tar。"), SkySet);
#endif
	// 開飛機時天空照關卡選（AAzrWeatherGameMode::PickSky）；拍照單、AzrFly 沒有關卡，白天沒寫要哪一份就會默默拍成雲海
	if (SkySet == 0 && Hour >= 8.0 && Hour < 17.0 && !AAzrWeatherGameMode::JetMode() && !SkyVar.Current() && Applied().I(P::WeatherType) == 0 && !FParse::Value(Cmd, TEXT("AzrSkySet="), A))
		Bad += TEXT("白天的晴天在第 1 份，現在是第 0 份雲海。加 -AzrSkySet=1；真的要雲海就寫 -AzrSkySet=0。");
	UE_LOG(LogAzrWeather, Display, TEXT("錄影檢查：%s，天空第 %d 份（%s），VT_AzrVolS %lld 位元組，陽光 %d 份（第 %d～%d 份）"), *Clock(Hour), SkySet, SkySet == 0 ? TEXT("雲海") : SkySet == 1 ? TEXT("晴天") : TEXT("其他"), Size, Num, First, First + Num - 1);
	if (Bad.IsEmpty()) return true;
	if (FParse::Param(Cmd, TEXT("AzrAnySky"))) { UE_LOG(LogAzrWeather, Warning, TEXT("錄影檢查沒過，寫了 -AzrAnySky 所以照拍，不能給導演看：%s"), *Bad); return true; }
	UE_LOG(LogAzrWeather, Error, TEXT("錄影檢查沒過，不錄：%s 故意要拍（只比程式）就加 -AzrAnySky"), *Bad);
	return false;
}

// 飛行中直接換天空，量「換的那一下」顯示記憶體最高多少、雲有沒有空一格用；遊戲裡重新起飛走的是同一段
static FAutoConsoleCommandWithWorldAndArgs CmdSky(TEXT("azr.Sky"), TEXT("azr.Sky 0 或 1：馬上換成那一份天空（測試用）"), FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>& A, UWorld* W)
{
	if (AAzrWeatherDirector* D = A.Num() > 0 ? AAzrWeatherDirector::Find(W) : nullptr) D->ChooseSky(FCString::Atoi(*A[0]));
}));

// 自己的雲繪製步驟（AzrWeatherShaders/AzrCloudPass）：開著時，主畫面的雲不給引擎畫；海面倒影、雲影圖照舊由引擎算
static TAutoConsoleVariable<int32> CVarCloudKit(TEXT("azr.CloudKit"), 1, TEXT("1＝導演認可的那片日落雲用自己的繪製步驟畫（AzrCloudKit.usf）；0＝引擎的體積雲。只在舊的光（azr.CloudVol 0）時有用"));
// 認可的日落（日落09）：遊戲裡的第 4 份天空。雲形、天空、海的設定就是認可圖那一組（基準參數_r18.json 的 f09），再加海的兩項；數值不准跟著別的天空改
static TAutoConsoleVariable<FString> CVarKitTry(TEXT("azr.CloudKit.Try"), TEXT(""), TEXT("日落那兩片天空試參數：名字=數字，用逗號分開；空的＝不改"));
static TAutoConsoleVariable<float> CVarKitNightSea(TEXT("azr.CloudKit.NightSea"), 0.f, TEXT("認可的那片日落飛進夜裡：入夜的海（映沒有雲的天）留幾成【提案】"));
void AAzrWeatherDirector::KitLook(azrw::Params& A) const
{
	static const auto Make = [](bool b8)
	{
		azrw::Params K = azrw::GameDefaults(), B; if (azrw::BuiltinPreset("clear", B, K.I(P::CloudLook))) azrw::CopyFlagged(K, B, azrw::FW);
		const struct { P K; double V; } Set[] = {{P::OceanGrid, 0}, {P::PostBloom, 0.3}, {P::CloudRealKit, 1}, {P::CloudRealKitACov, 0.62}, {P::CloudRealKitABaseM, 2400}, {P::CloudRealKitAThickM, 950}, {P::CloudRealKitAKm, 66.8}, {P::CloudRealKitADir, 327.7}, {P::CloudRealKitAOffE, 27}, {P::CloudRealKitAOffN, 13}, {P::CloudRealKitBCov, 0.55}, {P::CloudRealKitBBaseM, 1300}, {P::CloudRealKitBThickM, 520}, {P::CloudRealKitCAmt, 0}, {P::PostRealDuskEV, 0.1}, {P::CloudRealKitBMix, 1}, {P::CloudRealKitWarm, 0.3}, {P::CloudRealKitShade, 1.3}, {P::CloudRealKitARag, 1.4}, {P::CloudRealKitBKm, 62}, {P::CloudRealKitBDir, 250}, {P::CloudRealKitBOffE, 0}, {P::CloudRealKitBOffN, 0}, {P::PostSaturation, 1.5}, {P::SkyDuskOzone, 0.0045}, {P::SkyDuskRayleigh, 0.05}, {P::OceanReflection, 0.55}, {P::OceanSea22Sky, 0}, {P::OceanSea22Spark, 0}, {P::OceanSea22Trough, 0}, {P::OceanSea22Isle, 0}, {P::OceanSea22Near, 0}, {P::OceanSea22Fly, 0}, {P::OceanSea22Grad, 0}, {P::OceanSea22Ripple, 0}, {P::OceanSea22Glow, 0}, {P::OceanSea22Even, 0}, {P::OceanSea22Fan, 0}, {P::OceanSea22Real, 0}, {P::OceanSea22Surf, 0}, {P::OceanSea22Occ, 0}};
		// 日落08 和 09 不一樣的（基準參數_r18.json 的 du_a08，照抄；日落的空氣兩個數字那份沒寫，是當年 65caf44d 的預設，現在的預設後來改過。OceanReflection 那份是 1.3：現在的海比當年暗兩成，加到 1.75 補回來）
		const struct { P K; double V; } Set8[] = {{P::CloudRealKitACov, 0.66}, {P::CloudRealKitABaseM, 2300}, {P::CloudRealKitAThickM, 650}, {P::CloudRealKitAKm, 54.2}, {P::CloudRealKitADir, 295.4}, {P::CloudRealKitAOffE, 29.69}, {P::CloudRealKitAOffN, 10.86}, {P::CloudRealKitARag, 0.7}, {P::CloudRealKitBCov, 0.44}, {P::CloudRealKitBBaseM, 4200}, {P::CloudRealKitBThickM, 450}, {P::CloudRealKitBKm, 69.9}, {P::CloudRealKitBDir, 143}, {P::CloudRealKitBOffE, -4.87}, {P::CloudRealKitBOffN, 27.39}, {P::CloudRealKitUCov, 0}, {P::CloudRealKitCBaseM, 3000}, {P::CloudRealKitCKm, 45}, {P::CloudRealKitCDir, 278}, {P::CloudRealKitCOffE, 3}, {P::CloudRealKitCOffN, -12}, {P::CloudRealKitShade, 0.9}, {P::CloudRealKitWarm, 0.15}, {P::CloudRealSky, 0}, {P::SkyDuskOzone, 0.0070}, {P::SkyDuskRayleigh, 0.066}, {P::OceanReflection, 1.75}, {P::PostContrast, 1.1}, {P::PostExposureBias, 1.6}, {P::PostRealDuskEV, 0.2}, {P::PostSaturation, 1.6}, {P::PostWhiteTemp, 6000}, {P::SkyLightIntensity, 1.8}, {P::SkyOzone, 0.0005}, {P::SkyRayleighScale, 0.05}, {P::SkyRealMie, 0.055}};
		for (const auto& V : Set) K[V.K] = V.V;
		if (b8) for (const auto& V : Set8) K[V.K] = V.V;
		return K;
	};
	static const azrw::Params Kits[2] = {Make(false), Make(true)}; const azrw::Params& Kit = Kits[SkySet == kKitSky8];
	// 太陽在海平線上：整組照認可圖。下山以後，光、天空、海慢慢交給平常的夜晚；雲從頭到尾是同一片
	const double W = FMath::SmoothStep(-3.0, 0.3, azrw::DuskSunElevation(A));
	const azrw::Params M = azrw::Lerp(A, Kit, W);
	for (int32 I = 0; I < azrw::kParamCount; I++)
	{
		const P Q = static_cast<P>(I); const FAnsiStringView Name(azrw::DescAt(I).key);
		if (azrw::DescAt(I).cat == azrw::ECat::Time || Name.StartsWith("Time") || Name.StartsWith("Weather")) continue;
		A[Q] = Name.StartsWith("Cloud") || Q == P::PostExposureMode ? Kit[Q] : M[Q];
	}
	// 入夜的海那一套只映沒有雲的天，這片天空雲蓋了八成，海會比天還亮：收小，剩下的交給引擎自己的倒影（那份有雲）
	A[P::OceanSea22Night] *= CVarKitNightSea.GetValueOnGameThread();
	// 試數字用：azr.CloudKit.Try "OceanSea22Spark=0.3,PostBloom=0.2"，不用重編
	if (const FString Try = CVarKitTry.GetValueOnGameThread(); !Try.IsEmpty())
	{
		TArray<FString> Bits; Try.ParseIntoArray(Bits, TEXT(","));
		for (const FString& B : Bits) if (FString Key, Val; B.Split(TEXT("="), &Key, &Val)) for (int32 I = 0; I < azrw::kParamCount; I++) if (Key == ANSI_TO_TCHAR(azrw::DescAt(I).key)) A[static_cast<P>(I)] = FCString::Atod(*Val);
	}
}

// 進、出這片天空：光走認可圖當時那一套（不是立體雲海那套），雲用 AzrCloudKit.usf 畫。只載它自己的材質和一張分布圖；離開就放掉
void AAzrWeatherDirector::KitOn(bool bOn)
{
	IConsoleVariable* const V[3] = {CVarCloudVol.AsVariable(), CVarCloudHigh.AsVariable(), IConsoleManager::Get().FindConsoleVariable(TEXT("azr.CloudPass"))};
	for (int32 I = 0; I < 3; I++) if (V[I])
	{
		if (bOn) { if (KitCVar[I] < 0) KitCVar[I] = V[I]->GetInt(); V[I]->Set(0, ECVF_SetByConsole); }
		else if (KitCVar[I] >= 0) { V[I]->Set(KitCVar[I], ECVF_SetByConsole); KitCVar[I] = -1; }
	}
	if (bOn) { if (!bOldClouds) KitCloudMat = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Materials/M_AzrCloudKit.M_AzrCloudKit")); if (!KitCloudMat) KitCloudMat = VolSunMat; }
	else { if (!bOldClouds) KitCloudMat = VolSunMat; KitTex.Reset(); }
	bHaveLastApplied = false;
}

/** 認可的那片日落雲：和雲材質讀同一份參數，兩種畫法才會是同一片雲 */
bool AAzrWeatherDirector::PushKit(FAzrCloudPassInput& In)
{
	const azrw::Params& A = AppliedParams; UWorld* W = GetWorld(); if (bTrueSunWas || CVarCloudKit.GetValueOnGameThread() <= 0 || !RealLook(A) || A[P::CloudRealKit] < 0.5 || !W || !MPC || !ArtMPC || !SunLight || !CloudComp) return false;
	if (KitTex.Num() == 0) for (const TCHAR* N : {TEXT("T_AzrSkyKit"), TEXT("VT_AzrRealShape"), TEXT("VT_AzrRealDetail")}) { KitTex.Add(LoadObject<UTexture>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Textures/CloudsReal/%s.%s"), N, N))); if (!KitTex.Last()) UE_LOG(LogAzrWeather, Error, TEXT("azr.CloudKit 開不了：沒有貼圖 %s"), N); }
	UMaterialParameterCollectionInstance* const Inst = W->GetParameterCollectionInstance(MPC); UMaterialParameterCollectionInstance* const Art = W->GetParameterCollectionInstance(ArtMPC); if (!Inst || !Art || KitTex.Contains(nullptr)) return false;
	const auto S = [](UMaterialParameterCollectionInstance* I, const TCHAR* N) { float X = 0.f; if (!I->GetScalarParameterValue(FName(N), X)) UE_LOG(LogAzrWeather, Error, TEXT("azr.CloudKit：沒有參數 %s"), N); return X; };
	int32 At = 0; float K[80] = {};
	for (const P I : {P::CloudRealKitACov, P::CloudRealKitABaseM, P::CloudRealKitAThickM, P::CloudRealKitAKm, P::CloudRealKitADir, P::CloudRealKitAOffE, P::CloudRealKitAOffN, P::CloudRealKitARag,
	                  P::CloudRealKitBCov, P::CloudRealKitBBaseM, P::CloudRealKitBThickM, P::CloudRealKitBKm, P::CloudRealKitBDir, P::CloudRealKitBOffE, P::CloudRealKitBOffN, P::CloudRealKitBMix,
	                  P::CloudRealKitCAmt, P::CloudRealKitCBaseM, P::CloudRealKitCKm, P::CloudRealKitCDir, P::CloudRealKitCOffE, P::CloudRealKitCOffN,
	                  P::CloudRealKitUCov, P::CloudRealKitUBaseM, P::CloudRealKitUThickM, P::CloudRealKitUKm, P::CloudRealKitUDir, P::CloudRealKitUOffE, P::CloudRealKitUOffN,
	                  P::CloudRealKitDens, P::CloudRealKitShade, P::CloudRealKitLit, P::CloudRealKitWarm}) K[At++] = F(A[I]);
	const auto V = [&](const TCHAR* N, int32 To, int32 Num) { FLinearColor C(ForceInitToZero); if (!Inst->GetVectorParameterValue(FName(N), C)) UE_LOG(LogAzrWeather, Error, TEXT("azr.CloudKit：沒有參數 %s"), N); for (int32 I = 0; I < Num; I++) K[To + I] = C.Component(I); };
	check(At == 33); for (int32 I = 0; I < 7; I++) V(*FString::Printf(TEXT("CloudSkyIrr%d"), I), 33 + I * 3, 3);
	V(TEXT("SunGroundIlluminance"), 54, 3); K[57] = F(CloudTimeSec * 0.4); K[58] = S(Inst, TEXT("CloudTraceMaxKm")); V(TEXT("CloudNightAmbient"), 59, 4); V(TEXT("MoonCloudLight"), 63, 3);
	FLinearColor Mo(ForceInitToZero); Inst->GetVectorParameterValue(FName(TEXT("MoonDirection")), Mo); K[66] = Mo.G; K[67] = Mo.R; K[68] = Mo.B;
	K[69] = CloudComp->ShadowTracingDistance * 1000.f;      // 往太陽找遮光找多遠（m）：和引擎同一個數（這片天空是 8 km）
	for (int32 I = 0; I < 20; I++) In.DuskK[I] = FVector4f(K[I * 4], K[I * 4 + 1], K[I * 4 + 2], K[I * 4 + 3]);
	In.DuskPhase = FVector4f(S(Art, TEXT("PhaseG")), S(Art, TEXT("PhaseG2")), S(Art, TEXT("PhaseBlend")), S(Art, TEXT("MsEccentricity"))); In.DuskMs = FVector4f(S(Art, TEXT("MsContribution")), S(Art, TEXT("MsOcclusion")), 0.f, 0.f);
	In.VolHi = KitTex[0]; In.Shape = KitTex[1]; In.VolS = KitTex[2]; In.VolV = In.VolG0 = In.VolG1 = KitTex[1];      // 後面三格這種畫法不讀，只是不能空著
	double X, Y, Z; azrw::DirectionFromAzEl(SunState.azimuthDeg, SunState.elevationDeg, X, Y, Z); In.SunDir = FVector3f(F(Y), F(X), F(Z)); In.SunEl = F(double(SunState.elevationDeg));
	In.KitNight = FVector3f(AppliedParams.B(azrw::P::SkyNightDome) ? F(azrw::NightDomeAmount(SunState.elevationDeg, AppliedParams[azrw::P::SkyNightLate])) : 0.f, F(NightDisplayToLum(AppliedParams, SunState.elevationDeg)), F(AppliedParams[azrw::P::SkyNightLate]));      // 同 UpdateMPC 給夜空球的那兩個
	In.bKit = In.bOn = true; In.High = 0.f; In.WindM = GetCloudWindOffsetM(); In.SkySerial = SkySerial; In.Redone = 0.f;
	In.CloudK[0] = SunLight->CloudScatteredLuminanceScale; if (MoonLight) In.CloudK[1] = MoonLight->CloudScatteredLuminanceScale;
	if (UMaterialParameterCollectionInstance* const Sun = SunMPC ? W->GetParameterCollectionInstance(SunMPC) : nullptr)      // 飛機投在雲上的影子
		for (const TPair<const TCHAR*, FVector4f*>& N : {TPair<const TCHAR*, FVector4f*>(TEXT("PlanePos"), &In.PlanePos), TPair<const TCHAR*, FVector4f*>(TEXT("PlaneFwd"), &In.PlaneFwd), TPair<const TCHAR*, FVector4f*>(TEXT("PlaneUp"), &In.PlaneUp)}) { FLinearColor C(ForceInitToZero); Sun->GetVectorParameterValue(N.Key, C); *N.Value = FVector4f(C); }
	In.CloudStepM = F(VolStepM()); In.MaxKm = CloudComp->TracingMaxDistance; In.StopT = CloudComp->StopTracingTransmittanceThreshold; return true;
}

void AAzrWeatherDirector::PushCloudPass()
{
	FreeOldSky();
	FAzrCloudPassInput In;
	In.bOn = bTrueSunWas && AzrCloudPassWanted(); const bool bKit = !In.bOn && PushKit(In);
	if (In.bOn && !bKit && CloudPassTex.Num() == 0)
		for (const TCHAR* N : {TEXT("VT_AzrVolS"), TEXT("VT_AzrVolV"), TEXT("VT_AzrVolG0"), TEXT("VT_AzrVolG1"), TEXT("VT_AzrRealShape"), TEXT("T_AzrVolHi"), TEXT("T_AzrVolHi2")})
		{
			const bool bHi2 = FCString::Strcmp(N, TEXT("T_AzrVolHi2")) == 0;
			CloudPassTex.Add(bHi2 ? Hi2Tex.Get() : SkyTexture(N));
			if (bHi2) continue;      // 沒要用就是空的（照跑，中層雲只剩原本那種）
			if (!CloudPassTex.Last()) UE_LOG(LogAzrWeather, Error, TEXT("azr.CloudPass 開不了：沒有貼圖 %s"), N);
			// 匯入到一半被中斷時，貼圖會停在單色格式：G0 只剩「朝上」，雲分不出哪面朝哪，日落的雲整片又平又青（12-27 雲端踩到）
			if (const int32 I = CloudPassTex.Num(); I >= 2 && I <= 4 && CloudPassTex.Last() && CloudPassTex.Last()->CompressionSettings != TC_VectorDisplacementmap) UE_LOG(LogAzrWeather, Error, TEXT("%s 是單色格式（匯入沒做完），雲的光是錯的，不能拿來錄影或比對：重跑 build_cloud_vol_sun.py"), N);
		}
	for (int32 I = 0; I < 6 && I < CloudPassTex.Num() && !bKit; I++) if (!CloudPassTex[I]) In.bOn = false;      // 第 7 張（T_AzrVolHi2）沒有時照跑，只是中層雲只剩原本那種
	if (CloudComp && CloudComp->bRenderInMainPass == In.bOn) CloudComp->SetRenderInMainPass(!In.bOn);
	if (const bool bSky = AppliedParams.B(P::SkyLightCaptureClouds) && !(In.bOn && !bKit && AzrCloudPassSkyCapture()); CloudComp && bool(CloudComp->bVisibleInRealTimeSkyCaptures) != bSky)
	{
		CloudComp->bVisibleInRealTimeSkyCaptures = bSky; CloudComp->MarkRenderStateDirty();
	}
	if (In.bOn)      // 遊戲裡會動到雲的東西：核彈、光束、爆炸和尾焰的燈。兩種雲都要
	{
		In.BlastDust = BlastDust; In.DisFireW = FireWhite(); In.bDisturb = bDisturb; In.bDisturbFast = bDisturbFast; In.DisturbSec = bDisturb ? DisturbSec : 0.f; In.SkyFastSec = bDisturb ? SkyFastSec : 0.f; In.DisFireAt = FVector3f(DisFireAt); In.DisFire = FVector3f(DisFire); In.BlastAt = FVector3f(BlastAt.R, BlastAt.G, BlastAt.B); In.BlastRgb = FVector3f(BlastRgb.R, BlastRgb.G, BlastRgb.B);
		for (int32 I = 0; I < 2; I++) { In.DisA[I] = DisA[I]; In.DisB[I] = DisB[I]; }
		for (int32 I = 0; I < BeamN; I++) { In.BeamA[I] = BeamA[I]; In.BeamB[I] = BeamB[I]; In.BeamC[I] = BeamC[I]; In.BeamD[I] = BeamD[I]; In.BeamE[I] = BeamE[I]; }
		In.BeamN = BeamN; In.bBeamFast = bBeamFast; In.BeamAge = BeamN > 0 ? float(CloudBeams[0].Age) : 1.0e9f;
		In.LampN = LampN; for (int32 I = 0; I < 4; I++) { In.LampAt[I] = LampAt[I]; In.Lamp[I] = Lamp[I]; }
	}
	if (In.bOn && !bKit)
	{
		In.VolS = CloudPassTex[0]; In.VolV = CloudPassTex[1]; In.VolG0 = CloudPassTex[2]; In.VolG1 = CloudPassTex[3]; In.Shape = CloudPassTex[4]; In.VolHi = CloudPassTex[5]; In.VolHi2 = CloudPassTex[6];
		if (!bCloudPassSunTried) { bCloudPassSunTried = true; CloudPassSun = SkyTexture(TEXT("VT_AzrVolSun"));
		}
		// 引擎的立體圖超過 512 層會默默丟掉後面的：份數不對就大聲說（12-26 有一半陽光沒進遊戲，沒人發現）。貼圖還在編譯時引擎先給一張很小的代用圖，數出來是 0 份，等真的那張好了再數
		if (CloudPassSun && !bCloudPassSunCounted && CloudPassSun->GetSurfaceWidth() > 0.f && CloudPassSun->GetSurfaceDepth() > 0.f)
		{
			const int32 N = FMath::RoundToInt(CloudPassSun->GetSurfaceWidth() / 512.f * CloudPassSun->GetSurfaceDepth() / 32.f);
			bCloudPassSunCounted = N > 0;
			if (N == 0) {}
			else if (N == 32) { UE_LOG(LogAzrWeather, Display, TEXT("雲的陽光：裝了 32 份（要 32 份）")); }
			else { UE_LOG(LogAzrWeather, Error, TEXT("雲的陽光只有 %d 份，不是 32 份：除了對應的那個時刻，雲的明暗都是錯的，不能拿來錄影或比對"), N); }
		}
		In.VolSun = bSunRingOn && SunRingFeed ? SunRingFeed->Texture() : CloudPassSun.Get();      // 和雲材質讀同一張（BindSunRing）
		In.WindM = GetCloudWindOffsetM();
		// 和雲材質讀同一份參數（ApplyTrueSun 剛寫進去的），兩邊的光才會一模一樣
		const UWorld* W = GetWorld(); UMaterialParameterCollectionInstance* Inst = W ? const_cast<UWorld*>(W)->GetParameterCollectionInstance(SunMPC) : nullptr;
		const auto V = [Inst](const TCHAR* N) { FLinearColor C(ForceInitToZero); if (Inst) Inst->GetVectorParameterValue(N, C); return FVector4f(C); };
		static const TCHAR* const Names[6] = {TEXT("SkyUp"), TEXT("SkyDown"), TEXT("SkyUPos"), TEXT("SkyUNeg"), TEXT("SkyVNeg"), TEXT("SkyVPos")};
		for (int32 I = 0; I < 6; I++) In.Sky[I] = V(Names[I]);
		for (int32 I = 0; I < 9; I++) In.Band[I] = FVector4f(TrueSunBand[I]);
		for (int32 I = 0; I < 6; I++) In.Lid[I] = FVector4f(TrueSunLid[I]);
		if (const AAzrIslandActor* It = AAzrIslandActor::Find(W)) { const FVector L = It->GetActorLocation() * .01; In.Isle = FVector4f(F(L.Y), F(L.X), F(It->GetIslandHalfM()), 0.f); }
		if (In.VolSun) In.SunVol = V(TEXT("SunVol"));
		In.PlanePos = V(TEXT("PlanePos")); In.PlaneFwd = V(TEXT("PlaneFwd")); In.PlaneUp = V(TEXT("PlaneUp"));
		if (LowUpOf != SkySerial)      // 低雲移高幾公尺寫在雲圖自己身上，換雲圖就跟著換；沒寫的是舊雲圖＝0
		{
			LowUpOf = SkySerial; UTexture* Shape = SkyTexture(SkyVols[0]); const UAzrSkyInfo* Info = Shape ? Cast<UAzrSkyInfo>(Shape->GetAssetUserDataOfClass(UAzrSkyInfo::StaticClass())) : nullptr;
			LowCloudUpM = Info ? Info->LowUpM : 0.0; UE_LOG(LogAzrWeather, Display, TEXT("第 %d 份天空：低雲移高 %.0f m（%s）"), SkySet, LowCloudUpM, Info ? TEXT("雲圖寫的") : TEXT("雲圖沒寫，照原本高度"));
		}
		In.LookUp = float(LowCloudUpM); In.LowCover = SkySet == 1 ? .2f : .82f;      // 晴天的低雲只蓋兩成。以前晴天也照雲海的八成扣空氣的光，藍光扣掉太多，海平線和雲底之間剩一條灰褐色的帶子（導演 12-31 18:05 圈的第一關 08:32、2,300 ft）【提案】
		if (GreyLid.W > 0.f)
		{
			if (!bGreyLidTried) { bGreyLidTried = true; GreyLidTex = LoadObject<UTexture>(nullptr, TEXT("/Game/AzrWeather/Skies/3/T_AzrGreyLid.T_AzrGreyLid")); if (!GreyLidTex) UE_LOG(LogAzrWeather, Error, TEXT("沒有 T_AzrGreyLid：雷雨頭上的灰雲會是一片平的灰")); }
			In.GreyLid = FVector4f(GreyLid.X, GreyLid.Y, GreyLid.Z, 1.f); In.GreyQ = GreyLid.W; In.GreyPass = GreyPassed; In.GreyTex = GreyLidTex;
		}
		else if (bGreyLidTried) { bGreyLidTried = false; GreyLidTex = nullptr; }
		In.SkySerial = SkySerial; In.Redone = SkySet == 0 ? 1.f : SkySet >= azrw::kOldGreySky && !KitSky() ? -1.f : 0.f; if (In.Redone < 0.f) { const FLinearColor E = Lin(azrw::WebSkyIrradianceLux(Target()[P::SunIntensity], 1.2, SunState.elevationDeg)); const float K = F(azrw::ComputeTrueSun(SunState.azimuthDeg, SunState.elevationDeg, MoonState.azimuthDeg, MoonState.elevationDeg).sunLux / OldSunLux()); In.KitSky = FVector3f(E.R, E.G, E.B) * K; const auto& Kp = AppliedParams; const float Lum = In.KitSky.X * .2126f + In.KitSky.Y * .7152f + In.KitSky.Z * .0722f; In.KitTint = FMath::Lerp(In.KitSky, FVector3f(1.04f, .99f, .98f) * Lum, F(Kp[P::CloudRealKitGray])); In.KitRain = FVector3f(F(Kp[P::CloudRealKitRain] * FMath::SmoothStep(.5, .95, double(Kp[P::CloudRealKitACov]))), F(FMath::Max(double(Kp[P::CloudRealKitABaseM]), 1.0)), F(FMath::Min(double(Kp[P::CloudRealKitShade]), 2.0))); } In.FlowT = float(FlowT); In.bFlowJump = bFlowJump;
		In.LampN = LampN; for (int32 I = 0; I < 4; I++) { In.LampAt[I] = LampAt[I]; In.Lamp[I] = Lamp[I]; }
		In.AwayA = V(TEXT("AwayA")); In.AwayB = V(TEXT("AwayB"));
		const FVector4f L = V(TEXT("LimbDir")); In.SunDir = FVector3f(L.X, L.Y, L.Z); In.High = L.W; In.FarNight = F(FMath::SmoothStep(4.0, 9.0, -double(SunState.elevationDeg))); In.SunEl = F(double(SunState.elevationDeg));
		In.CloudK[0] = SunLight->CloudScatteredLuminanceScale; In.CloudK[1] = MoonLight->CloudScatteredLuminanceScale;
		if (In.Redone < 0.f)      // 以前的陰雨天的雲底：陽光多亮、散射照當時的雲材質（ue/Scripts/build_sky_kit.py 的 Ms…、Phase…），雲底才會一樣暗
		{
			const auto& Kp = AppliedParams; const float K = F(Kp[P::SunCloudLight] / SunKSafe(Kp)); const FLinearColor C0 = In.CloudK[0]; In.KitK = FVector4f(K / FMath::Max(C0.R, 1e-4f), K / FMath::Max(C0.G, 1e-4f), K / FMath::Max(C0.B, 1e-4f), F(Kp[P::CloudRealMsContribution])); In.KitMsOcc = F(Kp[P::CloudRealMsOcclusion]);
			In.KitPhase = FVector4f(F(Kp[P::CloudRealPhaseG]), F(Kp[P::CloudRealPhaseG2]), F(Kp[P::CloudRealPhaseBlend]), F(Kp[P::CloudRealMsEccentricity]));
		}
		In.CloudStepM = F(VolStepM()); In.MaxKm = CloudComp->TracingMaxDistance; In.StopT = CloudComp->StopTracingTransmittanceThreshold;
	}
	// 特效要讀的雲：跟畫面一樣大；關掉時清成沒有雲
	if (!bCloudFxTried)
	{
		bCloudFxTried = true;
		for (const TCHAR* N : {TEXT("RT_AzrCloudCover"), TEXT("RT_AzrCloudDist"), TEXT("RT_AzrCloudCover2"), TEXT("RT_AzrCloudDist2")})
		{
			UTextureRenderTarget2D* T = LoadObject<UTextureRenderTarget2D>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Textures/%s.%s"), N, N)); CloudFxRT.Add(T);
			if (T && !T->bCanCreateUAV) { T->bCanCreateUAV = true; T->UpdateResource(); }      // 雲用計算著色器直接畫進去
		}
		CloudHideRT = LoadObject<UTextureRenderTarget2D>(nullptr, TEXT("/Game/AzrWeather/Textures/RT_AzrCloudHide.RT_AzrCloudHide"), nullptr, LOAD_NoWarn | LOAD_Quiet);      // 沒有這張就不做，海照常畫
		if (CloudFxRT.Contains(nullptr)) { CloudFxRT.Reset(); UE_LOG(LogAzrWeather, Warning, TEXT("少了 RT_AzrCloudCover、RT_AzrCloudDist（或 2）：特效不會被雲擋住，要跑 ue/Scripts/azr_cloud_fx.py")); }
	}
	if (CloudHideRT)
	{
		FIntPoint Sz(0, 0); if (const UWorld* W = GetWorld(); W && W->GetGameViewport() && W->GetGameViewport()->Viewport) Sz = W->GetGameViewport()->Viewport->GetSizeXY();
		Sz = FIntPoint(FMath::DivideAndRoundUp(Sz.X, 8), FMath::DivideAndRoundUp(Sz.Y, 8)); if (Sz.X > 0 && Sz.Y > 0 && (CloudHideRT->SizeX != Sz.X || CloudHideRT->SizeY != Sz.Y)) CloudHideRT->ResizeTarget(Sz.X, Sz.Y);
		In.Hide = CloudHideRT;
	}
	if (CloudFxRT.Num() == 4)
	{
		if (In.bOn)
		{
			FIntPoint Sz = AzrCloudPassSize(); if (Sz.X <= 0) if (const UWorld* W = GetWorld(); W && W->GetGameViewport() && W->GetGameViewport()->Viewport) Sz = W->GetGameViewport()->Viewport->GetSizeXY();
			if (Sz.X > 0 && Sz.Y > 0) for (int32 I = 0; I < 4; I++) { UTextureRenderTarget2D* T = CloudFxRT[I]; if (T->SizeX != Sz.X || T->SizeY != Sz.Y) T->ResizeTarget(Sz.X, Sz.Y); In.Fx[I] = T; }
		}
		else if (bCloudFxOn) for (int32 I = 0; I < 4; I++) UKismetRenderingLibrary::ClearRenderTarget2D(this, CloudFxRT[I], I & 1 ? FLinearColor(1.e9f, 0.f, 0.f, 0.f) : FLinearColor(0.f, 0.f, 0.f, 1.f));
		bCloudFxOn = In.Fx[0] != nullptr;
	}
	AzrSetCloudPass(In);
}

// 真的太陽光：每格把燈、大氣、六向天空亮度、曝光照太陽和月亮的位置設好。沒有任何一項是看時刻、鏡頭或天空編號調的（數值來源見 tools/ue/sunlight/README.md）
// 雷雨那份天空，雲海上面也要是陰的（導演說好的 ANZU 登場那支就是）：頭上 32,000 ft 加一整片灰雲。灰不是寫死的，是太陽穿過那片雲剩下的光
static TAutoConsoleVariable<float> CVarGreyLid(TEXT("azr.GreyLid"), 1.f, TEXT("雷雨（第 3 份天空）頭上那片灰雲的亮度倍率；0＝沒有那片雲，並排用【提案】"));
static TAutoConsoleVariable<float> CVarGreyLidTau(TEXT("azr.GreyLidTau"), 10.f, TEXT("那片灰雲平均多厚（光學厚度）：10＝陽光穿過來約四成，照說好的那支 ANZU 登場（12-30）的灰調的；36（那支的原值）在雷雨的曝光下暗了一半。越厚越暗、深淺越重。太陽一律看不到【提案】"));
float AAzrWeatherDirector::ScreenSaturation() const { return PostVolume ? float(PostVolume->Settings.ColorSaturation.X) : 1.f; }
static TAutoConsoleVariable<float> CVarGreyLidSun(TEXT("azr.GreyLidSun"), .18f, TEXT("那片灰雲底下，雲頂和飛機還剩幾成直射的陽光【提案】"));

/** 舊陰雨天當時的太陽照度（lux） */
double AAzrWeatherDirector::OldSunLux() const { return FMath::Max(AppliedParams[P::SunIntensity] * AppliedParams[P::SunWeatherScale], 1.0); }

void AAzrWeatherDirector::ApplyTrueSun(bool bFirst)
{
	{	// 換成超級好天氣、海調藍：跟換天氣一樣慢慢變；第一格直接到位
		const double Sec = AppliedParams[P::WeatherTransitionSec], Step = bFirst || Sec <= 0.0 || !GetWorld() ? 1.0 : GetWorld()->GetDeltaSeconds() / Sec;
		const auto To = [Step](double Now, double Goal) { return Now + FMath::Clamp(Goal - Now, -Step, Step); };
		azrw::SetTrueSunVivid(To(bFirst ? 0.0 : azrw::TrueSunVivid(), CVarVividDay.GetValueOnGameThread() > 0 ? 1.0 : 0.0));
		SeaMidNow = To(SeaMidNow, Target().I(P::WeatherType) == 0 ? FMath::Clamp(double(CVarSeaMid.GetValueOnGameThread()), 0.0, 1.3) : 0.0);
	}
	azrw::TrueSunLight T = azrw::ComputeTrueSun(SunState.azimuthDeg, SunState.elevationDeg, MoonState.azimuthDeg, MoonState.elevationDeg);
	if (const FLinearColor Dim = NukeDimNow(); Dim != FLinearColor::White || NukeDimWas != FLinearColor::White)      // 核爆：太陽和天空一起壓低、變暖，曝光不動
	{
		const float Top = FMath::Max3(Dim.R, Dim.G, Dim.B); const double D[3] = {Dim.R, Dim.G, Dim.B};
		T.sunLux *= Top; SunLight->SetLightColor(FLinearColor(Dim.R / Top, Dim.G / Top, Dim.B / Top), false);
		for (int32 C = 0; C < 3; C++) { for (auto& S : T.sky) S[C] *= D[C]; for (auto& S : T.band) S[C] *= D[C]; for (auto& S : T.lid) S[C] *= D[C]; }
		NukeDimWas = Dim;
	}
	const auto Aim = [bFirst](UDirectionalLightComponent* L, double Az, double El, FRotator& Last)
	{
		double Pitch, Yaw;
		azrw::LightRotationFromAzEl(Az, El, Pitch, Yaw);
		const FRotator R(Pitch, Yaw, 0.0);
		if (bFirst || R != Last) { L->SetWorldRotation(R); Last = R; }
	};
	const auto CloudK = [bFirst](UDirectionalLightComponent* L, double El, FLinearColor& Last)
	{
		const float K = F(FMath::RoundToDouble(azrw::TrueSunCloudScale(El) * 256.0) / 256.0);
		const FLinearColor C(K, K, K, 1.f);
		if (bFirst || C != Last) { L->CloudScatteredLuminanceScale = C; L->MarkRenderStateDirty(); Last = C; }
	};

	// ---- 太陽、月亮：白光，照度固定；紅、橘都由大氣自己濾出來
	Aim(SunLight, SunState.azimuthDeg, T.sunElevationDeg, LastSunRot);
	SunLight->SetIntensity(F(T.sunLux));
	CloudK(SunLight, T.sunElevationDeg, LastSunCloudK);
	const bool bWarmMoon = WarmNight(); const double WarmLux = bWarmMoon ? .05 : 0.0;      // 再小引擎就當成全黑、整盞跳過（FLinearColor::IsAlmostBlack 約 .003）
	const bool bMoon = T.moonLux > 0.0 || bWarmMoon;
	Aim(MoonLight, MoonState.azimuthDeg, bWarmMoon ? FMath::Max(MoonState.elevationDeg, 20.0) : MoonState.elevationDeg, LastMoonRot);
	if (MoonLight->IsVisible() != bMoon) MoonLight->SetVisibility(bMoon);
	const double MoonMax = azrw::kTrueSunMoonColor[2];      // 燈的顏色存不下大於 1 的值：除下來乘進照度
	MoonLight->SetIntensity(F(FMath::Max(T.moonLux, WarmLux) * MoonMax));
	CloudK(MoonLight, MoonState.elevationDeg, LastMoonCloudK);
	// 引擎給海、島、飛機的直射只看海平面的大氣，太陽沉下去以後還會紅好幾分鐘：照太陽盤露出幾成收掉。雲和天空不吃這兩個值
	const auto Surf = [bFirst](UDirectionalLightComponent* L, double V, float& Last)
	{
		const float K = F(FMath::RoundToDouble(V * 256.0) / 256.0);
		if (!bFirst && K == Last) return;
		SetFloatByName(L, TEXT("DiffuseScale"), K);
		L->SetSpecularScale(K);
		L->MarkRenderStateDirty();
		Last = K;
	};
	// 雷雨頭上的灰雲：底有多亮照雙流近似（穿過來的陽光 ÷ π）。飛機收到的直射光只在鏡頭高過雲海頂時收（1,300～1,900 m，那時人在雲裡），飛到灰雲上面還回來；雲底下照舊
	GreyLid = FVector4f(0.f, 0.f, 0.f, 0.f); double GreySun = 1.0, PlaneSun = 1.0, Between = 0.0, Above = 0.0;
	if (const double On = bOldGrey && SkySet >= azrw::kOldGreySky ? FMath::Max(double(CVarGreyLid.GetValueOnGameThread()), 0.0) : 0.0; On > 0.0)
	{
		const double SinEl = FMath::Max(FMath::Sin(FMath::DegreesToRadians(double(SunState.elevationDeg))), .06), Q = .1125 * FMath::Max(double(CVarGreyLidTau.GetValueOnGameThread()), 1.0) / SinEl, Up = On * T.sunLux * SinEl / (1.0 + Q) / UE_DOUBLE_PI;
		GreyLid = FVector4f(F(Up * .82), F(Up * 1.0), F(Up * 1.32), F(Q)); GreyPassed = FMath::Clamp(CVarGreyLidSun.GetValueOnGameThread(), 0.f, 1.f);      // 偏藍的灰：照說好的那支的天空量的（169、178、194），雷雨的飽和度只有五成，所以要先給多一點【提案】
		if (const APlayerCameraManager* Cm = UGameplayStatics::GetPlayerCameraManager(this, 0)) { const double Z = Cm->GetCameraLocation().Z * .01; const double Under = 1.0 - FMath::SmoothStep(double(AzrGreyZ0), double(AzrGreyZ1), Z); Between = FMath::SmoothStep(1300.0, 1900.0, Z) * Under; Above = 1.0 - Under; GreySun = FMath::Lerp(1.0, double(GreyPassed), Between); PlaneSun = FMath::Lerp(1.0, double(GreyPassed), Under) / FMath::Max(GreySun, .01); }
	}
	GreySunNow = F(GreySun); GreyPlaneNow = F(PlaneSun); GreyBetween = F(Between); GreyAbove = F(Above);
	Surf(SunLight, T.sunOnSea * GreySun, LastSunSurf);
	{
		// 地面的月光換成另一盞燈：同一個月亮的方向和顏色，不進大氣和雲（引擎把 DiffuseScale 夾在 1，不能直接乘大）
		const bool bGround = CVarMoonGround.GetValueOnGameThread() > 0;
		const double Own = bGround ? T.moonGroundK : 0.0;
		const float K = FMath::Max(F(FMath::RoundToDouble(T.moonOnSea * (1.0 - Own) * 256.0) / 256.0), bWarmMoon ? .5f : 0.f), Spec = F(FMath::RoundToDouble(T.moonOnSea * 256.0) / 256.0);
		if (bFirst || K != LastMoonSurf || Spec != LastMoonSpec)
		{
			SetFloatByName(MoonLight, TEXT("DiffuseScale"), K);
			MoonLight->SetSpecularScale(Spec);
			MoonLight->MarkRenderStateDirty();
			LastMoonSurf = K; LastMoonSpec = Spec;
		}
		if (!MoonGroundLight)
		{
			MoonGroundLight = NewObject<UDirectionalLightComponent>(this, TEXT("AzrMoonGround"));
			MoonGroundLight->SetMobility(EComponentMobility::Movable);
			MoonGroundLight->SetVisibility(false);
			MoonGroundLight->SetAtmosphereSunLight(false);
			MoonGroundLight->SetUseTemperature(false);
			MoonGroundLight->SetCastShadows(false);
			MoonGroundLight->SetSpecularScale(0.f);      // 海面和岩石的反光照舊由真的月亮算
			MoonGroundLight->SetLightSourceAngle(0.54f);
			MoonGroundLight->ForwardShadingPriority = -1;
			MoonGroundLight->SetLightColor(FLinearColor(F(azrw::kTrueSunMoonColor[0] / MoonMax), F(azrw::kTrueSunMoonColor[1] / MoonMax), 1.f));
			MoonGroundLight->SetupAttachment(GetRootComponent());
			MoonGroundLight->SetAbsolute(true, true, true);
			MoonGroundLight->RegisterComponent();
		}
		const bool bShow = bGround && (T.moonGroundLux > 1e-4 || bWarmMoon);
		if (MoonGroundLight->IsVisible() != bShow) MoonGroundLight->SetVisibility(bShow);
		if (bShow) { MoonGroundLight->SetWorldRotation(MoonLight->GetComponentRotation()); MoonGroundLight->SetIntensity(F(FMath::Max(T.moonGroundLux * FMath::Max(0.f, CVarMoonGroundRatio.GetValueOnGameThread()) / 8.4, WarmLux) * MoonMax)); }
	}
	TrueSunOnSea = F(T.sunOnSea);
	if (const int32 ByH = CVarSunByHeight.GetValueOnGameThread() > 0 ? 1 : 0; bFirst || ByH != LastSunByHeight)
	{
		LastSunByHeight = ByH;
		for (UDirectionalLightComponent* L : {SunLight.Get(), MoonLight.Get()})
			if (SetBoolByName(L, TEXT("bPerPixelAtmosphereTransmittance"), ByH > 0)) L->MarkRenderStateDirty();
	}
	if (const double Disc = FMath::RoundToDouble(azrw::TrueSunDisc(SunState.elevationDeg) * 512.0) / 512.0; bFirst || Disc != LastTrueSunDisc)
	{
		SunLight->SetAtmosphereSunDiskColorScale(FLinearColor(F(Disc), F(Disc), F(Disc), 1.f));
		LastTrueSunDisc = Disc;
	}

	if (bFirst)
	{
		SunLight->SetVisibility(true);
		SunLight->SetUseTemperature(false);
		SunLight->SetLightColor(FLinearColor::White);
		SunLight->SetIndirectLightingIntensity(1.f);
		SunLight->SetEnableLightShaftBloom(false);
		SunLight->SetLightSourceAngle(0.54f);
		SunLight->bCastCloudShadows = true;
		SetFloatByName(SunLight, TEXT("CloudShadowExtent"), AppliedParams[P::SunRealShadowKm]);
		SunLight->MarkRenderStateDirty();
		MoonLight->SetAtmosphereSunLight(true);
		MoonLight->SetUseTemperature(false);
		MoonLight->SetLightColor(FLinearColor(F(azrw::kTrueSunMoonColor[0] / MoonMax), F(azrw::kTrueSunMoonColor[1] / MoonMax), 1.f));
		MoonLight->SetLightSourceAngle(0.54f);
		MoonLight->SetAtmosphereSunDiskColorScale(FLinearColor(1.f, 1.f, 1.f, 1.f));
		MoonLight->SetCastShadows(true);

		// ---- 大氣：全時刻同一組，只有傍晚多一層薄霧氣（下面每格看太陽仰角）
		if (!bOldGrey)
		{
		SkyComp->SetAtmosphereHeight(60.f);
		SkyComp->SetRayleighScatteringScale(1.f);
		SkyComp->SetRayleighExponentialDistribution(8.f);
		SkyComp->SetOtherAbsorptionScale(1.f);
		SkyComp->OtherTentDistribution.TipAltitude = 25.f;
		SkyComp->OtherTentDistribution.Width = 15.f;
		SkyComp->SetMultiScatteringFactor(1.f);
		SkyComp->SetAerialPespectiveViewDistanceScale(1.f);
		SkyComp->SetHeightFogContribution(1.f);
		SetStructByName<FColor>(SkyComp, {TEXT("GroundAlbedo")}, FLinearColor(.1f, .1f, .1f, 1.f).ToFColor(true));
		SetStructByName<FLinearColor>(SkyComp, {TEXT("SkyAndAerialPerspectiveLuminanceFactor"), TEXT("SkyLuminanceFactor")}, FLinearColor::White);
		SkyComp->MarkRenderStateDirty();
		}
		else
		{
			// 晴天、日落會把霧和臭氧染色（下面每格那段），ApplyToScene 只寫倍率、不寫顏色：不還原成引擎預設，從別的天氣換進來的雷雨，海和海平線會少一截藍（12-31 量到少 8 級）
			SkyComp->SetMieScattering(FLinearColor::White);
			SkyComp->SetMieAbsorption(FLinearColor::White);
			SkyComp->SetOtherAbsorption(FLinearColor(.345561f, 1.f, .045189f));
			SkyComp->OtherTentDistribution.TipAltitude = 25.f;
			SkyComp->OtherTentDistribution.Width = 15.f;
			SkyComp->MarkRenderStateDirty();
		}
		ApplyCVarAB(TEXT("r.SkyAtmosphere.MultiScatteringLUT.HighQuality"), 1, true, OrigMsHQ);
		ApplyCVarAB(TEXT("r.SkyAtmosphere.MultiScatteringLUT.SampleCount"), 30, true, OrigMsSamples);
		if (SkyLightComp) SkyLightComp->SetIntensity(1.f);
	}
	// 核爆：太陽、天空光都壓低轉暖了，月光也要，不然火光變弱後月光照出來的藍天、藍海疊上紅的火光，整片變粉紫（雲端 22:00，引爆後 98 秒）
	if (const FLinearColor Mt = NukeMoonNow(); Mt != NukeMoonWas)
	{
		const FLinearColor C(F(azrw::kTrueSunMoonColor[0] / MoonMax) * Mt.R, F(azrw::kTrueSunMoonColor[1] / MoonMax) * Mt.G, Mt.B); NukeMoonWas = Mt;
		for (UDirectionalLightComponent* L : {MoonLight.Get(), MoonGroundLight.Get()}) if (L) L->SetLightColor(C);
	}

	for (int32 I = 0; I < 9; I++) TrueSunBand[I] = FLinearColor(F(T.band[I][0]), F(T.band[I][1]), F(T.band[I][2]), F(T.bandK));
	// 晴天那份雲（第 1 份天空）：頭上只有薄雲，灑下來的光收成四分之一；[1] 的第四個數＝暗面照光子追蹤壓暗幾成。同 light.py 的 clrsky【提案】
	const double ClrSky = SkySet == 1 ? azrw::TrueSunClear(SunState.elevationDeg) : 0.0, LidK = 1.0 - (1.0 - azrw::kTrueSunClearLid) * ClrSky;
	for (int32 I = 0; I < 6; I++) TrueSunLid[I] = FLinearColor(F(T.lid[I][0] * LidK), F(T.lid[I][1] * LidK), F(T.lid[I][2] * LidK), I == 1 ? F(ClrSky) : 1.f);
	// 灰雲底下的雲頂看不到藍天，看到的是那片灰：換掉九成的天光；側面看到的一半是灰雲、一半是別的雲
	if (GreyLid.W > 0.f) for (int32 I = 0; I < 6; I++) if (I != 1) { const double W = I == 0 ? 1.0 : .5; TrueSunLid[I] = FLinearColor(F(GreyLid.X * W - .9 * T.sky[I][0]), F(GreyLid.Y * W - .9 * T.sky[I][1]), F(GreyLid.Z * W - .9 * T.sky[I][2]), 1.f); }      // 陰天的天空頭頂最亮、水平線只剩三分之一（CIE 標準陰天），側面收到的約一半：雲的頂和側面才分得開
	TrueSunSkyE = FLinearColor(F(T.sky[0][0] * UE_DOUBLE_PI), F(T.sky[0][1] * UE_DOUBLE_PI), F(T.sky[0][2] * UE_DOUBLE_PI), 0.f);
	// ---- 六個方向的天空亮度 → 雲材質
	if (UWorld* W = GetWorld())
		if (UMaterialParameterCollectionInstance* Inst = W->GetParameterCollectionInstance(SunMPC))
		{
			static const FName Names[6] = {TEXT("SkyUp"), TEXT("SkyDown"), TEXT("SkyUPos"), TEXT("SkyUNeg"), TEXT("SkyVNeg"), TEXT("SkyVPos")};
			Inst->SetVectorParameterValue(TEXT("AwayA"), FLinearColor(F(T.away[0]), F(T.away[1]), F(T.away[2]), F(T.away[3])));
			Inst->SetVectorParameterValue(TEXT("AwayB"), FLinearColor(F(T.away[4]), F(T.away[5]), F(azrw::TrueSunMsContribution(SunState.elevationDeg > -4.0 ? T.sunElevationDeg : MoonState.elevationDeg)), bVolJet ? 1.f : 0.f));      // z＝多重散射強度，接到雲材質
			const bool bSunLimb = SunState.elevationDeg > -4.0;      // 太陽 −4 度以下連 100 km 外的雲都照不到了，換成月亮
			const double LAz = FMath::DegreesToRadians(bSunLimb ? SunState.azimuthDeg : MoonState.azimuthDeg), LEl = FMath::DegreesToRadians(bSunLimb ? SunState.elevationDeg : MoonState.elevationDeg);
			Inst->SetVectorParameterValue(TEXT("LimbDir"), FLinearColor(F(FMath::Sin(LAz) * FMath::Cos(LEl)), F(FMath::Cos(LAz) * FMath::Cos(LEl)), F(FMath::Sin(LEl)), FMath::Clamp(CVarCloudHigh.GetValueOnGameThread(), 0, 3)));      // 第四個數＝有沒有上層雲
			const azrw::TrueSunVolSlot Vol = CVarSunVol.GetValueOnGameThread() > 0 ? azrw::TrueSunVol(SunState.azimuthDeg, SunState.elevationDeg) : azrw::TrueSunVolSlot{};
			const double VolGain = Vol.gain > 0.0 ? Vol.gain + (azrw::kTrueSunClearVol - azrw::kTrueSunClearSun) * ClrSky : 0.0;
			FLinearColor SunVolNow(F(Vol.slot), F(Vol.mix), F(VolGain), F(FMath::RoundToDouble(azrw::TrueSunCloudScale(T.sunElevationDeg) * 256.0) / 256.0));
			bSunRingOn = false;
			if (CVarSunRing.GetValueOnGameThread() > 0)      // 環：x 換成「在環裡第幾格」；要的兩份還沒進來就照用上一格
			{
				if (!SunRingFeed) SunRingFeed = MakeShared<FAzrSunRingFeeder>();
				double X = Vol.slot;
				switch (SunRingFeed->Tick(SkySet, SkyTexture(TEXT("VT_AzrVolSun")), Vol.slot, Vol.gain, X))
				{
				case FAzrSunRingFeeder::EUse::Ring: SunVolNow.R = F(X); SunRingHeld = SunVolNow; bSunRingOn = true; break;
				case FAzrSunRingFeeder::EUse::Hold: SunVolNow = SunRingHeld; bSunRingOn = true; break;
				default: break;
				}
			}
			else if (SunRingFeed) SunRingFeed.Reset();      // 關掉就把環（64 MB）放掉，比對顯存時才準
			Inst->SetVectorParameterValue(TEXT("SunVol"), SunVolNow);
			BindSunRing();      // 第四個數和 CloudK 送給引擎的一樣
			for (int32 I = 0; I < 6; I++) Inst->SetVectorParameterValue(Names[I], FLinearColor(F(T.sky[I][0]), F(T.sky[I][1]), F(T.sky[I][2]), 1.f));
		}

	if (const float Air = bOldGrey ? F(AppliedParams[P::SunCloudShadowOnAtmosphere]) : FMath::Clamp(CVarAirShadow.GetValueOnGameThread(), 0.f, 1.f); bFirst || Air != LastAirShadow)
	{
		LastAirShadow = Air;
		SetFloatByName(SunLight, TEXT("CloudShadowOnAtmosphereStrength"), Air);
		SunLight->MarkRenderStateDirty();
	}

	// ---- 白天的海平線：幾成寫在大氣厚度多出來的 .1 km 裡，著色器用 AzrFlatSky_Day 讀（60 km 高的空氣只剩萬分之五，多 .1 km 看不出來）
	if (SkyComp)
	{
		const double Dy = bOldGrey ? 0.0 : FMath::RoundToDouble(azrw::TrueSunDayRamp(SunState.elevationDeg) * FMath::Clamp(double(CVarDayHorizon.GetValueOnGameThread()), 0.0, 1.0) * 64.0) / 64.0;
		if (const float Km = (bOldGrey ? F(AppliedParams[P::SkyAtmosphereHeight]) : 60.f) + .1f * F(Dy); SkyComp->AtmosphereHeight != Km) SkyComp->SetAtmosphereHeight(Km);
	}

	// ---- 傍晚的薄霧氣：散射、吸收、顏色、厚度一起慢慢換
	if (const double Hz = FMath::RoundToDouble(azrw::TrueSunHaze(SunState.elevationDeg) * 512.0) / 512.0, Dh = FMath::RoundToDouble(azrw::TrueSunDayHaze(SunState.elevationDeg) * 512.0) / 512.0, Tw = FMath::RoundToDouble(azrw::TrueSunTwilight(SunState.elevationDeg) * 512.0) / 512.0, O3 = FMath::RoundToDouble(azrw::TrueSunOzoneMix(SunState.elevationDeg) * 512.0) / 512.0,
		St = FMath::RoundToDouble(azrw::TrueSunSet(SunState.elevationDeg) * 512.0) / 512.0, Vi = FMath::RoundToDouble(azrw::TrueSunSetViolet(SunState.elevationDeg) * 512.0) / 512.0, Cl = FMath::RoundToDouble(azrw::TrueSunClear(SunState.elevationDeg) * 512.0) / 512.0; SkyComp && !bOldGrey && (bFirst || Hz != LastTrueSunHaze || Dh != LastTrueSunDayHaze || Tw != LastTrueSunTwilight || O3 != LastTrueSunOzone || St != LastTrueSunSet || Vi != LastTrueSunSetViolet || Cl != LastTrueSunClear))
	{
		LastTrueSunHaze = Hz;
		LastTrueSunDayHaze = Dh;
		LastTrueSunTwilight = Tw;
		LastTrueSunOzone = O3;
		LastTrueSunSet = St;
		LastTrueSunSetViolet = Vi;
		LastTrueSunClear = Cl;
		const auto Mix = [Hz](double X, double Y) { return X + (Y - X) * Hz; };
		const auto Day = [Dh](double X, double Y) { return X + (Y - X) * Dh; };      // 先換成白天的霧，再混傍晚的（同 light.py 的 atmo）
		const auto Set = [St](double X, double Y) { return X + (Y - X) * St; };      // 最後混日落的天空（同 light.py 的 atmo）
		const auto Clear = [Cl](double X, double Y) { return X + (Y - X) * Cl; };      // 太陽 11 度以上換成白天的天空，和 Set 不會同時大於 0
		// 引擎把顏色當 0～1 存，大於 1 會不會被夾住沒查到：先除成最大 1，再乘進倍率，結果一樣
		double Mie[3];
		for (int32 I = 0; I < 3; I++) Mie[I] = Set(Clear(Mix(Day(azrw::kTrueSunMie[I], azrw::kTrueSunDayMie[I]), azrw::kTrueSunHazeMie[I]), azrw::kTrueSunClearMie[I]), azrw::kTrueSunSetMie[I]);
		const double Top = FMath::Max3(Mie[0], Mie[1], Mie[2]);
		const FLinearColor C(F(Mie[0] / Top), F(Mie[1] / Top), F(Mie[2] / Top));
		SkyComp->SetMieScatteringScale(F(Set(Clear(Mix(Day(azrw::kTrueSunMieScatter, azrw::kTrueSunDayMieScatter), azrw::kTrueSunHazeScatter), azrw::kTrueSunClearScatter), azrw::kTrueSunSetScatter) * Top));
		SkyComp->SetMieScattering(C);
		SkyComp->SetMieAbsorptionScale(F(Set(Clear(Mix(Day(azrw::kTrueSunMieAbsorb, azrw::kTrueSunDayMieAbsorb), azrw::kTrueSunHazeAbsorb), azrw::kTrueSunClearAbsorb), azrw::kTrueSunSetAbsorb) * Top));
		SkyComp->SetMieAbsorption(C);
		SkyComp->SetMieAnisotropy(F(Set(Mix(.8, .86), azrw::kTrueSunSetG)));
		SkyComp->SetMieExponentialDistribution(F(Set(Clear(Mix(Day(1.2, azrw::kTrueSunDayMieKm), 1.0), azrw::kTrueSunClearKm), azrw::kTrueSunSetKm)));
		const auto Ray = [&](int32 I) { return F(Set(Clear(Mix(azrw::kTrueSunRayleigh[I], azrw::kTrueSunHazeRayleigh[I]), azrw::kTrueSunClearRayleigh[I]), azrw::kTrueSunSetRayleigh[I])); };
		SkyComp->SetRayleighScattering(FLinearColor(Ray(0), Ray(1), Ray(2)));
		const auto Oz = [&](int32 I) { const double V = Mix(azrw::kTrueSunOzone[I], azrw::kTrueSunHazeOzone[I]); const double T = V + (azrw::kTrueSunTwilightOzone[I] - V) * Tw; return F(Set(Clear(T + (azrw::kTrueSunDuskOzone[I] - T) * O3, azrw::kTrueSunClearOzone[I]), azrw::kTrueSunSetTeal[I] + (azrw::kTrueSunSetPurple[I] - azrw::kTrueSunSetTeal[I]) * Vi)); };
		SkyComp->SetOtherAbsorption(FLinearColor(Oz(0), Oz(1), Oz(2)));
	}

	// ---- 曝光與最後調色：曝光只看天空和太陽有多亮，調色只看太陽仰角
	FPostProcessSettings& S = PostVolume->Settings;
	if (bOldGrey)
	{
		// 舊陰雨天：ApplyToScene 這一格剛照當時的參數寫好，只把曝光換算成現在太陽的亮度單位（當時和現在的太陽照度不同，比例不變畫面就一樣亮）
		const float Ev = F(FMath::Log2(FMath::Max(T.sunLux, 1.0) / OldSunLux()));
		S.AutoExposureMinBrightness += Ev; S.AutoExposureMaxBrightness += Ev;
		if (bFirst)
		{
			SetBloomTints(S, nullptr); SetLocalExposure(S, false, 1.f, 1.f, 1.f); AzrSetLocalExposure(1.f, 1.f, 1.f);
			S.bOverride_ColorContrastShadows = S.bOverride_ColorGainShadows = S.bOverride_ColorCorrectionShadowsMax = S.bOverride_FilmToe = S.bOverride_FilmShoulder = false;
			S.ColorContrastShadows = S.ColorGainShadows = FVector4(1.f, 1.f, 1.f, 1.f);
			UE_LOG(LogAzrWeather, Display, TEXT("舊陰雨天：太陽 %.0f lux（當時 %.0f）、曝光 EV %.2f 補償 %.2f、飽和 %.2f、對比 %.2f、現在那套的 EV 是 %.2f"), T.sunLux, OldSunLux(), S.AutoExposureMinBrightness, S.AutoExposureBias, S.ColorSaturation.X, S.ColorContrast.X, T.ev100);
		}
		return;
	}
	S.AutoExposureMinBrightness = S.AutoExposureMaxBrightness = F(T.ev100);
	S.AutoExposureBias = 0.f;
	S.AutoExposureSpeedUp = S.AutoExposureSpeedDown = 20.f;
	// 核爆時調色也走到 17:45 那一套（3.8 度），不然白天、夜裡的淡反差會把金橘洗白。兩套直接混：以前是把太陽高度滑過去，中間 −5～−1 度亮部壓得最重，夜裡引爆約 1.1 秒天空會一沉一浮（12-31）。
	// 讀取時傍晚、白天的調色輪流用：局部曝光只有傍晚和核爆才開，不先畫，引爆或飛到日落那一格會臨時編
	const double NukeK = bWarmNuke ? 0.0 : 1.0 - NukeDimWas.A; const bool bMix = NukeK > 0.0 && CVarNukeGradeMix.GetValueOnGameThread() > 0;
	const double GradeEl = bWarmNuke ? (WarmNight() ? 3.8 : 60.0) : bMix ? SunState.elevationDeg : SunState.elevationDeg + (3.8 - SunState.elevationDeg) * NukeK;
	const double Wt = azrw::TrueSunWhiteTemp(GradeEl); S.WhiteTemp = F(bMix ? FMath::Lerp(Wt, azrw::TrueSunWhiteTemp(3.8), NukeK) : Wt);
	S.WhiteTint = 0.f;
	const azrw::TrueSunShadowGrade Soft = bMix ? azrw::MixGrade(azrw::TrueSunShadowSoft(GradeEl), azrw::TrueSunShadowSoft(3.8), NukeK) : azrw::TrueSunShadowSoft(GradeEl);
	const float Con = F(Soft.mid), Sat = F(Soft.saturation);
	S.ColorSaturation = FVector4(Sat, Sat, Sat, 1.f);
	S.ColorContrast = FVector4(Con, Con, Con, 1.f);
	const float ConS = F(Soft.contrast);
	S.bOverride_ColorContrastShadows = true;
	S.ColorContrastShadows = FVector4(ConS, ConS, ConS, 1.f);
	S.bOverride_ColorGainShadows = true;
	S.ColorGainShadows = FVector4(F(Soft.gain[0]), F(Soft.gain[1]), F(Soft.gain[2]), 1.f);
	S.bOverride_ColorCorrectionShadowsMax = S.bOverride_FilmToe = S.bOverride_FilmShoulder = true;
	S.ColorCorrectionShadowsMax = F(Soft.shadowsMax);
	S.FilmToe = F(Soft.filmToe);
	S.FilmShoulder = F(Soft.filmShoulder);
	S.ColorGamma = S.ColorGain = S.ColorSaturationHighlights = FVector4(1.f, 1.f, 1.f, 1.f);
	S.ColorCorrectionHighlightsMin = 0.5f;
	S.ExpandGamut = 1.f;
	// 傍晚的局部曝光。三個都是 1 時等於沒開
	const azrw::TrueSunCam Cam = bMix ? azrw::MixCam(azrw::TrueSunCamera(GradeEl), azrw::TrueSunCamera(3.8), NukeK) : azrw::TrueSunCamera(GradeEl);
	{
		const float On = FMath::Clamp(CVarLocalExp.GetValueOnGameThread(), 0.f, 1.f), Hi = CVarLocalExpHi.GetValueOnGameThread(), De = CVarLocalExpDetail.GetValueOnGameThread();
		const float H = FMath::Lerp(1.f, Hi > 0.f ? Hi : F(Cam.highlight), On), Sh = FMath::Lerp(1.f, F(Cam.shadow), On), D = FMath::Lerp(1.f, De > 0.f ? De : F(Cam.detail), On);
		const bool bOwn = CVarLocalExpOwn.GetValueOnGameThread() > 0; SetLocalExposure(S, true, bOwn ? 1.f : H, bOwn ? 1.f : Sh, bOwn ? 1.f : D); AzrSetLocalExposure(bOwn ? H : 1.f, bOwn ? Sh : 1.f, bOwn ? D : 1.f);
	}
	// 太陽的光暈：引擎的泛光，細的幾層收小、寬的加大
	S.bOverride_BloomIntensity = true;
	S.BloomIntensity = F(azrw::kTrueSunBloom);
	SetBloomTints(S, azrw::kTrueSunBloomTint);
}

// 關掉時：把記住的「上一次」清掉，下一次 ApplyToScene(true) 就會把舊的打光整組設回去
void AAzrWeatherDirector::EndTrueSun()
{
	if (PostVolume) { SetBloomTints(PostVolume->Settings, nullptr); SetLocalExposure(PostVolume->Settings, false, 1.f, 1.f, 1.f); AzrSetLocalExposure(1.f, 1.f, 1.f); PostVolume->Settings.bOverride_ColorContrastShadows = PostVolume->Settings.bOverride_ColorGainShadows = false; PostVolume->Settings.ColorGainShadows = FVector4(1.f, 1.f, 1.f, 1.f); PostVolume->Settings.bOverride_ColorCorrectionShadowsMax = PostVolume->Settings.bOverride_FilmToe = PostVolume->Settings.bOverride_FilmShoulder = false; PostVolume->Settings.ColorContrastShadows = FVector4(1.f, 1.f, 1.f, 1.f); }
	for (UDirectionalLightComponent* L : {SunLight.Get(), MoonLight.Get()}) if (L) { SetFloatByName(L, TEXT("DiffuseScale"), 1.0); L->SetSpecularScale(1.f); L->MarkRenderStateDirty(); }
	LastSunSurf = LastMoonSurf = LastMoonSpec = -1.f;
	if (MoonGroundLight) MoonGroundLight->SetVisibility(false);
	LastLowSun = LastDuskLift = LastOzone = LastRealAerial = LastHorizonK = -1.0;
	LastDuskGlow = 1.0;
	LastSunRot = LastMoonRot = FRotator(1e9, 0, 0);
	MoonModeApplied = -1;
	LastCloudShadowOnSurface = -1.f;
	ApplyCVarAB(TEXT("r.SkyAtmosphere.MultiScatteringLUT.HighQuality"), 0, false, OrigMsHQ);
	ApplyCVarAB(TEXT("r.SkyAtmosphere.MultiScatteringLUT.SampleCount"), 0, false, OrigMsSamples);
}

void AAzrWeatherDirector::UpdateNightDome()
{
	const azrw::Params& A = AppliedParams;
	// 剛建好先畫幾格暖身：引擎第一次畫這個材質時管線還沒備好會跳過不畫，天空就黑一格；放在開場就看不到【提案】
	// 真的太陽光：整片天空都由這顆球畫（顏色查引擎的大氣）。世界是平的，天空要抬到海平線剛好在 0 度（AzrFlatSky.ush），引擎自己畫的抬不了，所以整天都要擺著
	const bool bWant = bTrueSunWas || (A.B(P::SkyNightDome) && (azrw::WebNightAmount(SunState.elevationDeg) > 1e-3 || azrw::HorizonCumulusAmount(A) > 1e-3 /* 白天也要這顆球：遠方積雲畫在上面 */ || bFarReady /* 遠景圖也貼在上面 */ || (NightDome && NightDomeWarm < 30)));
	if (NightDome && NightDomeWarm < 30) NightDomeWarm++;
	// 一開始就建好藏著：傍晚要用到才建的話，球的網格第一格還沒備好，天空會整片黑一格（2026-12-24 連續錄影抓到，16:36）
	if (!NightDome && (bTrueSunWas || A.B(P::SkyNightDome)) && !bNightDomeTried)
	{
		bNightDomeTried = true;
		UStaticMesh* Sphere = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Sphere.Sphere"));
		UMaterialInterface* Mat = NightSkyMaterialPath.IsValid() ? Cast<UMaterialInterface>(NightSkyMaterialPath.TryLoad()) : nullptr;
		if (!Sphere || !Mat)
		{
			UE_LOG(LogAzrWeather, Warning, TEXT("網頁夜空球建不出來（球 %s、材質 %s；先跑 ue/Scripts/build_weather_content.py）：夜晚用 UE 物理天空（幾乎全黑）"),
			       Sphere ? TEXT("有") : TEXT("沒有"), Mat ? TEXT("有") : *NightSkyMaterialPath.ToString());
			return;
		}
		NightDome = NewObject<UStaticMeshComponent>(this, TEXT("AzrNightDome"));
		NightDome->SetMobility(EComponentMobility::Movable);
		NightDome->SetStaticMesh(Sphere);
		NightDome->SetMaterial(0, Mat);
		// 半徑 20,000 km（引擎的球半徑 50 cm）：比海面外圈（OceanOuterHalfKm 預設 10,000 km）和雲（最遠 300 km）都遠，畫在所有東西後面
		NightDome->SetWorldScale3D(FVector(2e9 / 50.0));
		NightDome->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		NightDome->SetCastShadow(false);
		NightDome->bAffectDistanceFieldLighting = false;
		NightDome->bNeverDistanceCull = true;
		NightDome->SetVisibleInRayTracing(false);
		NightDome->SetUsingAbsoluteLocation(true);
		NightDome->SetUsingAbsoluteRotation(true);
		NightDome->SetUsingAbsoluteScale(true);
		NightDome->SetupAttachment(GetRootComponent());
		NightDome->RegisterComponent();
		NightDome->SetVisibility(false);
		UE_LOG(LogAzrWeather, Log, TEXT("網頁夜空球已建立（%s）"), *NightSkyMaterialPath.ToString());
	}
	if (!NightDome) return;
	if (bWant)
	{
		// 跟著鏡頭（球心在鏡頭，視線方向＝球面方向；1 m 以內不動）
		if (const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0))
		{
			const FVector C = Cam->GetCameraLocation();
			if (!NightDome->GetComponentLocation().Equals(C, 100.0)) NightDome->SetWorldLocation(C);
			// 寫實外觀：球縮到看得到的海面盡頭（低空 65 km、越高越遠），蓋住更遠那一條全黑的海 → 海面接到地平線的天空色，沒有黑帶。
			//   高度每 250 m 一格才換大小，不會每格重設
			const double RKm = RealLook(A) && !bTrueSunWas ? 65.0 + 25.0 * FMath::RoundToDouble(FMath::Max(0.0, C.Z * 1e-5) * 4.0) / 4.0 : 20000.0;
			const FVector Sc(RKm * 1e5 / 50.0);
			if (!NightDome->GetComponentScale().Equals(Sc, 1.0)) NightDome->SetWorldScale3D(Sc);
		}
	}
	if (NightDome->IsVisible() != bWant) NightDome->SetVisibility(bWant);
}

void AAzrWeatherDirector::UpdateSunCloudShadow()
{
	if (!SunLight) return;
	static const IConsoleVariable* SeaVar = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.SeaVolShadow"));
	const bool bWant = CVarCloudVol.GetValueOnGameThread() > 0 && (!SeaVar || SeaVar->GetInt() > 0);
	if (bWant && !SunShadowMid && !bSunShadowTried)
	{
		bSunShadowTried = true;
		if (UMaterialInterface* M = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Materials/M_AzrSunCloudShadow.M_AzrSunCloudShadow"))) { SunShadowMid = UMaterialInstanceDynamic::Create(M, this); BindSky(SunShadowMid); }
		else UE_LOG(LogAzrWeather, Warning, TEXT("找不到 M_AzrSunCloudShadow（先用 AZR_GROUND_ONLY=ocean_v2 跑 ue/Scripts/build_ground_content.py）：島上的雲影改用引擎的雲影圖，影子會一塊塊跳"));
	}
	const bool bOn = bWant && SunShadowMid;
	if (bOn != bSunShadowOn)
	{
		SunLight->SetLightFunctionMaterial(bOn ? SunShadowMid.Get() : nullptr);
		SunLight->SetLightFunctionFadeDistance(3e7f);
		SunLight->SetLightFunctionDisabledBrightness(1.f);
		SunLight->MarkRenderStateDirty();
		bSunShadowOn = bOn;
	}
	if (bOn)
	{
		SunShadowMid->SetScalarParameterValue(TEXT("SunVolShadow"), VolShadowUp() + (bTrueSunWas ? 1.f + FMath::Clamp(CVarCloudHigh.GetValueOnGameThread(), 0, 3) : 1.f));
		SunShadowMid->SetScalarParameterValue(TEXT("SunVolShadowK"), CloudShadowK);
	}
	// 引擎的雲影圖取樣太疏，又跟著鏡頭重新對位，影子會一格之內整塊跳掉（原因見 AzrSeaShadow.ush）：自己算時關到 0
	const float K = bOn ? 0.f : CloudShadowK;
	if (FMath::Abs(K - LastCloudShadowOnSurface) > 0.004f)
	{
		if (SetFloatByName(SunLight, TEXT("CloudShadowOnSurfaceStrength"), K)) SunLight->MarkRenderStateDirty();
		LastCloudShadowOnSurface = K;
	}
	// 空氣也沒用到它時（azr.AirShadow 0）整張不算：1024×1024、每點最多 541 步，白算。立體雲自己往太陽走，不讀這張
	if (const bool bNeed = bTrueSunWas ? !bOn || LastAirShadow > 0.f : AppliedParams.B(P::SunCastCloudShadow); bool(SunLight->bCastCloudShadows) != bNeed)
	{
		SunLight->bCastCloudShadows = bNeed;
		SunLight->MarkRenderStateDirty();
	}
}

void AAzrWeatherDirector::UpdateMoonCloudShadow(double ShadowK)
{
	if (!MoonLight) return;
	const bool bWant = !bTrueSunWas && ShadowK > 1e-4;
	if (bWant && !MoonShadowMat && !bMoonShadowTried)
	{
		bMoonShadowTried = true;
		MoonShadowMat = MoonCloudShadowMaterialPath.IsValid() ? Cast<UMaterialInterface>(MoonCloudShadowMaterialPath.TryLoad()) : nullptr;
		if (!MoonShadowMat)
			UE_LOG(LogAzrWeather, Warning, TEXT("找不到月光雲影材質 %s（先跑 ue/Scripts/build_weather_content.py）：月光沒有雲影（＝第七輪）"), *MoonCloudShadowMaterialPath.ToString());
	}
	const bool bOn = bWant && MoonShadowMat;
	if (bOn == bMoonShadowOn) return;
	// Light Function：材質的 Emissive（0～1）乘在月光上（網頁 cloudShadow 只乘直射光）。淡出距離 300 km【提案】（UE 預設 1 km 以外就淡成 DisabledBrightness）；
	//   DisabledBrightness 1（淡出後＝沒有雲影）。強度、月亮低時的淡出在材質裡讀 MPC MoonCloudShadowK、MoonDirection（K＝0 時材質回傳 1）
	MoonLight->SetLightFunctionMaterial(bOn ? MoonShadowMat.Get() : nullptr);
	MoonLight->SetLightFunctionFadeDistance(3e7f);
	MoonLight->SetLightFunctionDisabledBrightness(1.f);
	MoonLight->MarkRenderStateDirty();
	bMoonShadowOn = bOn;
}

void AAzrWeatherDirector::PushMPC()
{
	if (!MPC) return;
	UWorld* W = GetWorld();
	UMaterialParameterCollectionInstance* Inst = W ? W->GetParameterCollectionInstance(MPC) : nullptr;
	if (!Inst) { if (!bLoggedNoMpc) { UE_LOG(LogAzrWeather, Warning, TEXT("MPC 實例取不到")); bLoggedNoMpc = true; } return; }
	const azrw::Params& A = AppliedParams;
	const azrw::CloudLayerKm L = azrw::CloudLayerExtent(A, GetPlanetRadiusKm(), azrw::CloudTraceKm(A, bCloudTraceHigh));
	const double Night = azrw::Ease(FMath::Clamp(-SunState.elevationDeg / 12.0, 0.0, 1.0));

	// 純量：先總表 FM 參數（順序同 MpcScalars），再算出來的（順序同 AZR_MPC_DERIVED_SCALARS）
	TArray<float>& Values = MpcValues;
	Values.Reset(ScalarNames.Num());      // 保留上一格的配置
	// 操控版的 SkyIslandFill 是 0，島的補光沒開。超級好天氣的反差大，背光山坡會全黑，只有它在白天打開；平常的白天、日落、夜裡維持原來的值
	const double IsleFill = FMath::Max(A[P::SkyIslandFill], bTrueSunWas ? azrw::TrueSunClear(SunState.elevationDeg) : 0.0) * IsleShadowFill();
	for (int32 I = 0; I < azrw::kParamCount; I++)
		if (azrw::DescAt(I).flags & azrw::FM) Values.Add(F(I == static_cast<int32>(P::SkyIslandFill) ? IsleFill : I == static_cast<int32>(P::SkyHorizonCumulus) ? (bTrueSunWas ? 0.0 : azrw::HorizonCumulusAmount(A)) : I == static_cast<int32>(P::OceanSea22Occ) && !(RealLook(A) && A[P::CloudRealKit] > 0.5) ? 0.0 : A.v[I]));      // 太陽被雲擋住：只認得「會變化的天空」的雲
	// 雲視線每一步的長度：材質用它把 Emissive 校正成「只算一次」（UE 5.9 VolumetricCloud.usf 每一階多重散射都各加一次 Emissive，見 AzrCloud.ush AzrCloud_UE_EmissiveFix）
	static IConsoleVariable* CapVar = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VolumetricCloud.ViewRaySampleMaxCount"));
	static IConsoleVariable* DistVar = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VolumetricCloud.DistanceToSampleMaxCount"));
	const double StepFullKm = DistVar ? FMath::Max(1.0, double(DistVar->GetFloat())) : 50.0;
	const double Steps = FMath::Max(2.0, FMath::Min(96.0 * A[P::CloudViewSamples] * RealRainK(A) * (bCloudDuskSteps ? 0.488 : 1.0) * (RealLook(A) ? FMath::Min(2.0, azrw::CloudTraceSampleK(A, bCloudTraceHigh)) * (bCloudLowMode ? 0.5 : 1.0) * GKitNearK * GKitFarK : azrw::CloudTraceSampleK(A, bCloudTraceHigh)), CapVar ? double(CapVar->GetInt()) : 768.0));
	const double StepM = (VolCloudMat || VolSunMat) && CVarCloudVol.GetValueOnGameThread() > 0 ? VolStepM() : CVarAzrCloudEmissiveFix.GetValueOnGameThread() != 0 ? StepFullKm * 1000.0 / Steps : 0.0;
	// 第七輪：網頁夜空（NightSky.ts）的輸入
	// 真的太陽光：網頁那一套夜景（把海、島、雲墊亮）全部關掉，海和島的光只來自月亮和天空。SkyNightWeb 給負數＝夜空球只加星星，數字是亮度
	const double NightN = bTrueSunWas ? 0.0 : A.B(P::SkyNightDome) ? azrw::NightDomeAmount(SunState.elevationDeg, A[P::SkyNightLate]) : 0.0;
	const double NightToLum = bTrueSunWas ? 0.0 : NightDisplayToLum(A, SunState.elevationDeg);
	// 第八輪：月光雲影強度（月光沒亮、真實月亮模式、開關關＝0）
	const bool bMoonLit = MoonLight && MoonLight->IsVisible();
	const double MoonShadowK = (A.B(P::MoonCloudShadow) && A.B(P::MoonWebSchedule) && bMoonLit)
	                               ? azrw::WebMoonCloudShadowK(A[P::SunCloudShadowStrength], SunState.elevationDeg, MoonState.elevationDeg) : 0.0;
	UpdateMoonCloudShadow(MoonShadowK);
	const double Derived[] = {L.bottomKm, L.heightKm, CloudTimeSec, WindOffsetXM, WindOffsetYM, NoiseShiftXM, NoiseShiftYM, A[P::CloudWindKt] * 0.514444,
	                          SunState.elevationDeg, SunState.azimuthDeg, MoonState.elevationDeg, MoonState.azimuthDeg, MoonState.illumination,
	                          Night, Blender.Active() ? azrw::Ease(Blender.Progress()) : 1.0, double(CloudFrameIndex), StepM, StepFullKm, azrw::CloudTraceKm(A, bCloudTraceHigh),
	                          GetPlanetRadiusKm(), CloudAerialK(A), AerialScaleUE(A, SunState.elevationDeg, AerialCamM), A[P::SkyAerial] * kWebAerialToUE,
	                          bTrueSunWas ? -azrw::kTrueSunStarLum : NightN, NightToLum, A[P::TimeHour] * UE_DOUBLE_PI / 12.0,
	                          A[P::SkyNightStars] * azrw::WebTwilight(SunState.elevationDeg, -3.0, -8.0),
	                          A[P::SkyNightGalaxy] * azrw::WebTwilight(SunState.elevationDeg, -12.0, -18.0),
	                          MoonShadowK};
	static_assert(sizeof(Derived) / sizeof(Derived[0]) == 29, "AZR_MPC_DERIVED_SCALARS 改了要同步這裡（順序也要一樣）");
	for (double D : Derived) Values.Add(F(D));
	check(Values.Num() == ScalarNames.Num());
	for (int32 I = 0; I < ScalarNames.Num(); I++)
	{
		if (Values[I] == LastScalarValues[I]) continue;
		LastScalarValues[I] = Values[I];
		if (!Inst->SetScalarParameterValue(ScalarNames[I], Values[I]) && !MissingMpcNames.Contains(ScalarNames[I]))
		{
			MissingMpcNames.Add(ScalarNames[I]);
			UE_LOG(LogAzrWeather, Warning, TEXT("MPC 裡沒有純量 %s（見 ue/Config/AzrWeather_MPC.json）"), *ScalarNames[I].ToString());
		}
	}

	// 寫實雲的造形參數 → MPC_AzrCloudArt（名稱＝去掉 CloudReal；Rain＝雨量）
	if (!RealLook(A)) SetRainLens(false);
	if (ArtMPC && RealLook(A))
		if (UMaterialParameterCollectionInstance* Art = W->GetParameterCollectionInstance(ArtMPC))
		{
			static const TArray<TPair<int32, FName>> ArtNames = []
			{
				TArray<TPair<int32, FName>> R;
				for (int32 I = 0; I < azrw::kParamCount; I++)
				{
					const FString K = Utf8ToFString(azrw::DescAt(I).key);
					if (K.StartsWith(TEXT("CloudReal"))) R.Emplace(I, FName(*K.RightChop(9)));
				}
				R.Emplace(int32(P::WeatherRain), FName(TEXT("Rain")));
				return R;
			}();
			ArtValues.SetNumZeroed(ArtNames.Num());
			for (int32 I = 0; I < ArtNames.Num(); I++)
			{
				float V = F(A.v[ArtNames[I].Key]);
				if (ArtNames[I].Key == int32(P::CloudRealAmbient)) V *= F(1.0 + 1.8 * LowSun(A, SunState.elevationDeg));      // 日落前後雲的背光面補天光
				if (ArtNames[I].Key == int32(P::CloudRealKitPano)) V = bFarReady ? 1.f : 0.f;      // 圖還沒好之前，體積雲照舊算到底
				if (bArtPushed && V == ArtValues[I]) continue;
				ArtValues[I] = V;
				Art->SetScalarParameterValue(ArtNames[I].Value, V);
			}
			// 鏡頭前的雨：下雨、鏡頭在雲底以下才有（往上穿進雲裡慢慢消失）
			{
				const APlayerCameraManager* Cm = UGameplayStatics::GetPlayerCameraManager(this, 0);
				const double CamM = Cm ? Cm->GetCameraLocation().Z * 0.01 : 0.0, BaseM = A[P::CloudBaseFt] * 0.3048;
				const float Wet = F(FMath::Clamp(A[P::WeatherRain], 0.0, 1.0) * A[P::PostRealRain] * FMath::Clamp((BaseM + 200.0 - CamM) / 400.0, 0.0, 1.0));
				Art->SetScalarParameterValue(TEXT("LensRain"), Wet);
				SetRainLens(Wet > 0.f);
			}
			const float Dusk = F(LowSun(A, SunState.elevationDeg) * A[P::PostRealDuskGlow]);
			const float Grow = F(DuskGrow(A, SunState.elevationDeg));
			if (!bArtPushed || Grow != LastDuskGrow) { LastDuskGrow = Grow; Art->SetScalarParameterValue(TEXT("DuskGrow"), Grow); }
			if (!bArtPushed || Dusk != LastDusk) { LastDusk = Dusk; Art->SetScalarParameterValue(TEXT("Dusk"), Dusk); }
			bArtPushed = true;
		}

	// 向量
	double Sx, Sy, Sz, Mx, My, Mz;
	azrw::DirectionFromAzEl(SunState.azimuthDeg, SunState.elevationDeg, Sx, Sy, Sz);
	azrw::DirectionFromAzEl(MoonState.azimuthDeg, MoonState.elevationDeg, Mx, My, Mz);
	const double To = FMath::DegreesToRadians(A[P::CloudWindDir] + 180.0);
	const APlayerCameraManager* HazeCam = UGameplayStatics::GetPlayerCameraManager(this, 0);
	const azrw::WebHazePost HazePost = azrw::WebHazePostInputs(A[P::SunIntensity], SunState.elevationDeg, HazeCam ? FMath::Max(0.0, HazeCam->GetCameraLocation().Z * 0.01) : 0.0,
	                                                           A[P::SkyHaze], A[P::CloudCoverage], A[P::CloudSkyLight], WebCloudMaxHeightM(A, GetPlanetRadiusKm()));
	const azrw::WebLook Look = azrw::WebLookInputs(SunState.elevationDeg, A[P::PostWebStorm]);
	const TPair<FName, FLinearColor> Vecs[] = {
		// 第四個數只有海在讀（太陽幾度，決定走夜裡還是日落那一套）。夜裡引爆時海也走 17:45 那一套，不然夜裡的海不收天空的倒影，火光照亮的天整片映上去就死白。什麼時候還給夜裡見 NukeSeaK
		{NameSunDirection, FLinearColor(F(Sx), F(Sy), F(Sz), F(FMath::Lerp(SunState.elevationDeg, FMath::Max(SunState.elevationDeg, 3.8), NukeSea())))},
		{NameMoonDirection, FLinearColor(F(Mx), F(My), F(Mz), F(MoonState.illumination))},
		{NameCloudWindDirection, FLinearColor(F(FMath::Cos(To)), F(FMath::Sin(To)), F(A[P::CloudWindKt] * 0.514444), 0.f)},
		{NameOceanDeepColor, FLinearColor(F(A[P::OceanDeepR]), F(A[P::OceanDeepG]), F(A[P::OceanDeepB]), 1.f)},
		{NameSunGroundIlluminance, Lin(azrw::SunGroundIlluminance(A[P::SunIntensity], SunState.elevationDeg)) * FLinearColor(1.f, 1.f, 1.f, 0.f) * (bTrueSunWas ? TrueSunOnSea : 1.f) * (bTrueSunWas ? NukeDimWas : FLinearColor::White)},
		// 遠景薄霧（網頁 DIST_HAZE，海面與島材質；ue/Shaders/AzrHaze.ush）：k＝11.4×haze/0.4（VolumetricSky.ts:1888），關掉＝0。
		//   光學厚度用和 UE 大氣相同的係數（瑞利顏色是 UE 預設 (0.175287, 0.409607, 1)，這裡沒有改它；米氏同 ApplyToScene）
		{NameSkyHazeParams, FLinearColor(A.B(P::SkyDistHaze) ? F(11.4 * A[P::SkyHaze] / 0.4) : 0.f, 0.375f, 1.9f, 0.45f)},
		{NameSkyHazeRayleigh, FLinearColor(F(SkyRayleighAt(A, SunState.elevationDeg) * 0.175287), F(SkyRayleighAt(A, SunState.elevationDeg) * 0.409607), F(SkyRayleighAt(A, SunState.elevationDeg)), F(A[P::SkyRayleighHeight]))},
		{NameSkyHazeMie, FLinearColor(F((0.003996 + 0.000444) * MieHazeFactor(A)), F(A[P::SkyMieHeight]), 0.f, 0.f)},
		// takram 薄霧後製（SkyHazeMode 1）：網頁的係數＋鏡頭高度的日光／天光（azrw::WebHazePostInputs），W 分量放雲層頂與 cameraNear
		{NameSkyHazePost, FLinearColor(F(HazePost.densityScale), F(HazePost.exponent), F(HazePost.coverage), F(HazePost.skyLightScale))},
		{NameSkyHazePostSun, FLinearColor(F(HazePost.sun.r), F(HazePost.sun.g), F(HazePost.sun.b), F(HazePost.maxHeightM))},
		{NameSkyHazePostSky, FLinearColor(F(HazePost.sky.r), F(HazePost.sky.g), F(HazePost.sky.b), F(HazePost.cameraNearM))},
		// 網頁最後一道電影調色與暗角（M_AzrWebTonemap，AzrPost.ush AzrPost_WebLook）
		{NamePostWebLookS, FLinearColor(F(Look.s[0]), F(Look.s[1]), F(Look.s[2]), F(Look.s[3]))},
		{NamePostWebLookH, FLinearColor(F(Look.h[0]), F(Look.h[1]), F(Look.h[2]), F(Look.h[3]))},
		{NamePostWebLookV, FLinearColor(F(Look.vignette), 0.f, A.B(P::PostWebLook) ? 1.f : 0.f, 0.f)},
		// 第七輪：網頁的月光照雲（MoonWebSchedule 關＝0，雲材質整段不跑）與夜間雲的環境光（夜晚程度 0＝0）
		{NameMoonCloudLight, A.B(P::MoonWebSchedule) && !bTrueSunWas ? Lin(azrw::WebMoonCloudColor(A[P::SunIntensity], SunState.elevationDeg, MoonState.elevationDeg, A[P::MoonWebCloud])) * FLinearColor(1.f, 1.f, 1.f, 0.f) + FLinearColor(0.f, 0.f, 0.f, 3.f)
		                                             : FLinearColor(0.f, 0.f, 0.f, 3.f)},
		{NameCloudNightAmbient, FLinearColor(F(0.012 * NightN * NightToLum), F(0.021 * NightN * NightToLum), F(0.034 * NightN * NightToLum), RealLook(A) ? 1.f / 45000.f : 0.f)},
	};
	auto SetVec = [&](const FName& Name, const FLinearColor& Value)
	{
		if (!Inst->SetVectorParameterValue(Name, Value) && !MissingMpcNames.Contains(Name))
		{
			MissingMpcNames.Add(Name);
			UE_LOG(LogAzrWeather, Warning, TEXT("MPC 裡沒有向量 %s"), *Name.ToString());
		}
	};
	for (const auto& V : Vecs) SetVec(V.Key, V.Value);
	// 海水的吸收與散射（1/cm，M_AzrOcean 的 Single Layer Water）：寫實外觀可往熱帶海的碧綠調
	{
		// 日落前後海面反光加強：背著太陽那一半的海才看得到浪和天色，不是一片黑（白天和夜裡不變）【提案】
		// 平常的晴天，海介於導演給的兩張之間：只動水本身（散射、吸收）和映天空的比例，沒有另外疊顏色，天空和雲不變；日落、夜裡、超級好天氣是 0【提案】
		const float SeaK = bTrueSunWas && RealLook(A) ? F(SeaMidNow * azrw::TrueSunDayRamp(SunState.elevationDeg) * (1.0 - azrw::TrueSunVivid())) : 0.f;
		Inst->SetScalarParameterValue(TEXT("IsleAmbient"), CVarIsleAmbient.GetValueOnGameThread() > 0 ? 1.f : 0.f);
		if (RealLook(A)) Inst->SetScalarParameterValue(TEXT("OceanReflection"), F(A[P::OceanReflection] * (1.0 + DuskReflect * DuskSea(A, SunState.elevationDeg))) * (1.f - .50f * SeaK));
		// 太陽低的時候海水不再透出碧綠（光斜斜進水、走不深），海面主要是天空的倒影
		const float LowSun = FMath::Clamp((F(SunState.elevationDeg) - 6.f) / 22.f, 0.f, 1.f);
		const float Body = RealLook(A) ? FMath::Lerp(0.3f, 1.f, FMath::Clamp(F(SunState.elevationDeg) / 25.f, 0.f, 1.f)) : 1.f;      // 日落的橘光照進藍綠水會變成螢光綠：水裡透出來的光一起收
		const float Tq = RealLook(A) ? F(A[P::OceanRealTint]) * LowSun : 0.f;
		static const FName NameScat(TEXT("OceanScattering")), NameAbs(TEXT("OceanAbsorption"));
		SetVec(NameScat, FMath::Lerp(FLinearColor(0.00004f, 0.000164f, 0.000316f, 0.f), FLinearColor(0.00007f, 0.00085f, 0.00080f, 1.f), Tq));
		SetVec(NameAbs, FMath::Lerp(FLinearColor(0.0033f, 0.0016f, 0.0011f, 0.f), FLinearColor(0.0042f, 0.00085f, 0.00105f, 0.f), Tq));
		// 新海面（M_AzrOceanV2）：上面那組＝岸邊（導演 12-23：「離岸邊近的，是目前這種翠綠色」），這組＝外海深藍（約離岸 100 m 起漸漸換過去，
		//   OceanV2ShallowM／OceanV2DeepM）。深藍用原本網頁海色 #1d5682 反推的那組（OceanRealTint 0）【提案】
		static const FName NameScatDeep(TEXT("OceanScatteringDeep")), NameAbsDeep(TEXT("OceanAbsorptionDeep"));
		// 白天補亮：新的雲讓天光變少，海比定案（r13h）暗一成多【提案】
		const float DayK = RealLook(A) ? 1.f + 0.52f * FMath::Clamp((F(SunState.elevationDeg) - 12.f) / 15.f, 0.f, 1.f) * (1.f - FMath::Clamp((F(HazeCam ? HazeCam->GetCameraLocation().Z * 0.01 : 0.0) - 600.f) / 1200.f, 0.f, 1.f)) : 1.f;
		SetVec(NameScatDeep, FLinearColor(0.00004f, 0.00030f * Body * FMath::Lerp(0.6f, 1.f, Body) * DayK, 0.00050f * Body * DayK, 0.f) * FLinearColor(1.f - .50f * SeaK, 1.f + .063f * SeaK, 1.f + .063f * SeaK, 1.f));      // 和 r12 定案的外海同一組（AzrOcean.ush AzrOcean_Scat／_Abs；導演 12-23：「海水漸層色很漂亮」）
		SetVec(NameAbsDeep, FLinearColor(0.0045f, 0.00125f, 0.00080f * (1.f - .50f * SeaK), 0.f));
	}
	// 雲受的天光（網頁 three-atmosphere 的照度表，高度 0～24 km 每 4 km 一格；材質依每一步的高度內插，見 AzrCloud.ush AzrCloud_SkyERow）
	//   不乘 sunK：網頁 sunK 只乘場景日光，天空與雲的天光不受影響
	for (int32 K = 0; K < azrw::kWebSkyIrrRows; K++)
	{
		const double Hkm = K * azrw::kWebSkyIrrRowKm;
		SetVec(NameCloudSkyIrr[K], bTrueSunWas ? TrueSunSkyE + FLinearColor(0.f, 0.f, 0.f, F(Hkm)) : Lin(azrw::WebSkyIrradianceLux(A[P::SunIntensity], Hkm, SunState.elevationDeg)) * FLinearColor(1.f, 1.f, 1.f, 0.f) +
		                               FLinearColor(0.f, 0.f, 0.f, F(Hkm)));
	}
	// 第八輪 SkyHazeSkySource 1：網頁薄霧的天空色（鏡頭高度、太陽仰角，相對太陽方位每 22.5° 一格；材質依方位內插，見 AzrHaze.ush AzrHaze_WebSkyC）。
	//   鏡頭高度每 50 m 才換一次（表的高度格最密 250 m）
	{
		const double CamKm = HazeCam ? FMath::RoundToDouble(FMath::Max(0.0, HazeCam->GetCameraLocation().Z * 0.01) / 50.0) * 0.05 : 0.0;
		const float Src = F(A.I(P::SkyHazeSkySource));
		for (int32 K = 0; K < azrw::kWebHazeSkyAz; K++)
		{
			const FLinearColor C = Src > 0.5f ? Lin(azrw::WebHazeSkyLux(A[P::SunIntensity], CamKm, SunState.elevationDeg, K * 180.0 / (azrw::kWebHazeSkyAz - 1))) : FLinearColor::Black;
			SetVec(NameSkyHazeWeb[K], FLinearColor(C.R, C.G, C.B, Src));
		}
	}
	// 第八輪：網頁夜間環境光（島材質 Emissive；SkyGroundNightAmbient 0＝0）
	{
		const double Gk = bTrueSunWas ? 0.0 : A[P::SkyGroundNightAmbient];
		const azrw::WebGroundAmbient Ga = Gk > 0.0 ? azrw::WebGroundAmbientLux(A[P::SunIntensity], SunState.elevationDeg, A[P::PostWebStorm], A[P::SunWeatherScale], true)
		                                           : azrw::WebGroundAmbient{};
		SetVec(NameGroundWebAmbientSky, FLinearColor(F(Ga.sky.r * Gk), F(Ga.sky.g * Gk), F(Ga.sky.b * Gk), 0.f));
		SetVec(NameGroundWebAmbientGround, FLinearColor(F(Ga.ground.r * Gk), F(Ga.ground.g * Gk), F(Ga.ground.b * Gk), 0.f));
	}
}

// ---------------------------------------------------------------- 參數操作

void AAzrWeatherDirector::SetParam(P Param, double Value)
{
	if (Param == P::WeatherType)
	{
		SetWeatherType(static_cast<int32>(FMath::RoundToInt(Value)), false);
		return;
	}
	if (Param == P::CloudLook)
	{
		azrw::ApplyLook(Slots[ActiveSlot], static_cast<int32>(FMath::RoundToInt(Value)));
		return;
	}
	Slots[ActiveSlot].Set(Param, Value);
	if (SkyVar.Controls(Param)) SkyVar.Pin(Param);      // 面板拖過、拍圖清單寫的值優先，天空表不再蓋掉
	else if ((Param == P::WeatherSkyAuto || Param == P::WeatherSkyPick) && !bCloudClockFrozen) SkyVar.ClearPins();      // 重新選天空＝整套都要；拍圖時清單的先後不影響
}

FString AAzrWeatherDirector::CurrentSkyName() const
{
	return SkyVar.Current() ? Utf8ToFString(SkyVar.Current()->label) : FString(TEXT("原本的天空"));
}

void AAzrWeatherDirector::InitSkyVariation(bool bShots)
{
	if (bShots) return;
	azrw::Params& T = Slots[ActiveSlot];
	int32 SeedArg = 0;
	FString Arg;
	// 沒指定種子：每次開局不同；記錄檔會寫出種子，用 -AzrSkySeed= 可以重現
	T.Set(P::WeatherSkySeed, FParse::Value(FCommandLine::Get(), TEXT("AzrSkySeed="), SeedArg) ? SeedArg : 1 + static_cast<int32>(FDateTime::Now().ToUnixTimestamp() % 9999));
	if (!FParse::Value(FCommandLine::Get(), TEXT("AzrSky="), Arg)) { T.Set(P::WeatherSkyAuto, azrw::kSkyAutoInGame ? 1 : 0); return; }
	T.Set(P::WeatherSkyAuto, Arg.Equals(TEXT("auto"), ESearchCase::IgnoreCase) ? 1 : 0);
	T.Set(P::WeatherSkyPick, 0);
	for (const azrw::SkyEntry& Entry : azrw::SkyTable())
		if (Arg == Utf8ToFString(Entry.key) || Arg == FString::FromInt(Entry.id)) T.Set(P::WeatherSkyPick, Entry.id);
}

void AAzrWeatherDirector::SetWeatherType(int32 Type, bool bInstant)
{
	azrw::Params& T = Slots[ActiveSlot];
	azrw::ApplyWeatherType(T, Type);
	if (bInstant) Blender.Cancel();
	else BeginBlend(T[P::WeatherTransitionSec]);
}

void AAzrWeatherDirector::SetAllParams(const azrw::Params& NewParams, bool bInstant)
{
	azrw::Params N = NewParams;
	N.ClampAll();
	if (bInstant) { Blender.Cancel(); SkyVar.Restart(); }
	else BeginBlend(N[P::WeatherTransitionSec]);
	SkyVar.ClearPins();
	Slots[ActiveSlot] = N;
	if (bInstant) AppliedParams = N;
}

FString AAzrWeatherDirector::SavedPresetDir() { return FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("AzrWeatherPresets")); }

FString AAzrWeatherDirector::SanitizePresetName(const FString& Name)
{
	FString Out = Name.TrimStartAndEnd();
	for (TCHAR& C : Out)
		if (C == TEXT('\\') || C == TEXT('/') || C == TEXT(':') || C == TEXT('*') || C == TEXT('?') || C == TEXT('"') || C == TEXT('<') ||
		    C == TEXT('>') || C == TEXT('|') || C < 32)
			C = TEXT('_');
	if (Out.EndsWith(TEXT(".json"))) Out.LeftChopInline(5);
	return Out.IsEmpty() ? FString(TEXT("preset")) : Out;
}

bool AAzrWeatherDirector::SavePreset(const FString& Name, FString& OutMessage) const
{
	const FString Safe = SanitizePresetName(Name);
	const FString Dir = SavedPresetDir();
	IFileManager::Get().MakeDirectory(*Dir, true);
	const FString Path = FPaths::Combine(Dir, Safe + TEXT(".json"));
	const std::string Js = azrw::ToJson(Target(), FStringToUtf8(Safe));
	if (!FFileHelper::SaveStringToFile(Utf8ToFString(Js), *Path, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM))
	{
		OutMessage = FString::Printf(TEXT("存檔失敗：%s"), *Path);
		return false;
	}
	OutMessage = FString::Printf(TEXT("已存：%s"), *Path);
	return true;
}

bool AAzrWeatherDirector::LoadPreset(const FString& Name, FString& OutMessage) { return ApplyPresetByName(Name, true, OutMessage); }

bool AAzrWeatherDirector::ApplyPresetByName(const FString& Name, bool bInstant, FString& OutMessage)
{
	const std::string Key = FStringToUtf8(Name.TrimStartAndEnd());
	azrw::Params Builtin;
	if (azrw::BuiltinPreset(Key, Builtin, Target().I(P::CloudLook)))
	{
		// 內建預設只帶天氣欄位：時間、地點、品質、調色保留目前的值
		azrw::Params N = Target();
		azrw::CopyFlagged(N, Builtin, azrw::FW);
		N[P::WeatherType] = Builtin[P::WeatherType];
		SetAllParams(N, bInstant);
		OutMessage = FString::Printf(TEXT("內建預設：%s"), *Utf8ToFString(azrw::BuiltinPresetLabel(Key)));
		return true;
	}
	const FString Safe = SanitizePresetName(Name);
	const FString Candidates[] = {FPaths::Combine(SavedPresetDir(), Safe + TEXT(".json")),
	                              FPaths::Combine(FPaths::ProjectConfigDir(), TEXT("WeatherPresets"), Safe + TEXT(".json"))};
	for (const FString& Path : Candidates)
	{
		FString Text;
		if (!FFileHelper::LoadFileToString(Text, *Path)) continue;
		azrw::Params N = Target();
		const azrw::JsonLoadResult R = azrw::FromJson(FStringToUtf8(Text), N);
		if (!R.ok)
		{
			OutMessage = FString::Printf(TEXT("讀檔失敗（%s）：%s"), *Path, *Utf8ToFString(R.error));
			return false;
		}
		SetAllParams(N, bInstant);
		OutMessage = FString::Printf(TEXT("已讀：%s（%d 個參數%s）"), *Path, R.applied, R.warnings.empty() ? TEXT("") : TEXT("，有警告見記錄檔"));
		for (const std::string& Wn : R.warnings) UE_LOG(LogAzrWeather, Warning, TEXT("%s：%s"), *Path, *Utf8ToFString(Wn));
		return true;
	}
	OutMessage = FString::Printf(TEXT("找不到預設：%s"), *Name);
	return false;
}

TArray<FString> AAzrWeatherDirector::ListSavedPresets() const
{
	TArray<FString> Files;
	IFileManager::Get().FindFiles(Files, *FPaths::Combine(SavedPresetDir(), TEXT("*.json")), true, false);
	for (FString& F2 : Files) F2.LeftChopInline(5);
	Files.Sort();
	return Files;
}

void AAzrWeatherDirector::ResetToDefaults()
{
	Blender.Cancel();
	SkyVar.ClearPins();
	SkyVar.Restart();
	Slots[ActiveSlot] = azrw::GameDefaults();
	AppliedParams = Slots[ActiveSlot];
}

void AAzrWeatherDirector::ToggleAB()
{
	const int32 Other = 1 - ActiveSlot;
	azrw::CopyCategory(Slots[Other], Slots[ActiveSlot], azrw::ECat::Time);
	ActiveSlot = Other;
	SkyVar.Restart();
	Blender.Cancel();
	AppliedParams = Slots[ActiveSlot];
}

void AAzrWeatherDirector::CopyActiveToOther() { Slots[1 - ActiveSlot] = Slots[ActiveSlot]; }

void AAzrWeatherDirector::SetCloudPerSampleTransmittance(bool bOn)
{
	if (CloudComp) CloudComp->SetbUsePerSampleAtmosphericLightTransmittance(bOn);
}

void AAzrWeatherDirector::SetCloudClock(double TimeSec, bool bFreeze)
{
	CloudTimeSec = azrw::WrapPeriod(TimeSec, azrw::kCloudEvolutionPeriodSec);
	WindOffsetXM = WindOffsetYM = 0;
	NoiseShiftXM = NoiseShiftYM = 0;
	bCloudClockFrozen = bFreeze;
}
