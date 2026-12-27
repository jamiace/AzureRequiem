// 自己寫的雲繪製步驟：接在引擎畫完天空、海、島之後，半透明之前。做法見 ue/Shaders/AzrCloudPass.usf 開頭
#include "AzrCloudPass.h"
#include "AzrPlaneTone.h"
#include "AzrNukePass.h"

#include "BlueNoise.h"
#include "Engine/Texture.h"
#include "Engine/TextureRenderTarget2D.h"
#include "EngineModule.h"
#include "GlobalShader.h"
#include "HAL/IConsoleManager.h"
#include "Misc/CoreDelegates.h"
#include "PixelShaderUtils.h"
#include "PostProcess/PostProcessMaterialInputs.h"
#include "SystemTextures.h"
#include "RenderGraphUtils.h"
#include "RHIGPUReadback.h"
#include "RendererInterface.h"
#include "RenderingThread.h"
#include "ScenePrivate.h"      // 天空拍攝的六面圖（FScene::CapturedSkyRenderTarget）
#include "SceneView.h"
#include "SceneViewExtension.h"
#include "SkyAtmosphereRendering.h"
#include "SceneProxies/SkyAtmosphereSceneProxy.h"      // 大氣的參數、透射表、多重散射表
#include "SceneProxies/SkyLightSceneProxy.h"
#include "ShaderParameterStruct.h"
#include "TextureResource.h"
#include <atomic>

DECLARE_GPU_STAT_NAMED(AzrCloud, TEXT("AzrCloud"));
DECLARE_GPU_STAT_NAMED(AzrCloudSky, TEXT("AzrCloudSky"));
DECLARE_GPU_STAT_NAMED(AzrCloudRing, TEXT("AzrCloudRing"));
DECLARE_GPU_STAT_NAMED(AzrCloudLight, TEXT("AzrCloudLight"));
DECLARE_GPU_STAT_NAMED(AzrCloudHide, TEXT("AzrCloudHide"));

static TAutoConsoleVariable<int32> CVarPass(TEXT("azr.CloudPass"), 0, TEXT("（真的太陽光才生效）1＝固定立體雲用自己寫的繪製步驟；0＝引擎內建的體積雲。雲影圖一律還是引擎算【提案】"));
static TAutoConsoleVariable<int32> CVarSky(TEXT("azr.CloudPass.SkyCapture"), 1, TEXT("1＝天空拍攝（海面倒影、天光）裡的雲也用自己的步驟畫；0＝引擎畫。天空拍攝要是分格更新的（TimeSlice 1）才生效【提案】"));
static TAutoConsoleVariable<int32> CVarSunFirst(TEXT("azr.CloudPass.SunFirst"), 0, TEXT("雲端試拍用：VolSun 只裝後面幾份時，第一份是第幾份（同 AZR_SUN_FIRST）"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarSkyFrames(TEXT("azr.CloudPass.SkyFrames"), 64, TEXT("天空拍攝裡的雲分幾格更新完一輪（每格一樣重，不會每十幾格頓一下）【提案】"), ECVF_RenderThreadSafe);
// 背景慢慢更新的資料：原本照格數，張數越高每秒做越多，太陽卻沒有走得比較快。照秒數做，60 張時每格的工作就少一截
static TAutoConsoleVariable<float> CVarSkySec(TEXT("azr.CloudPass.SkySec"), 3.f, TEXT("預設 3（同 CloudShadowSec）。天空拍攝裡的雲幾秒更新完一輪；0＝照 SkyFrames 每格都做。每格不會做得比 SkyFrames 多，所以張數低時和 0 一樣"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarLightSec(TEXT("azr.CloudPass.LightSec"), 3.5f, TEXT("預設 3.5（同 CloudShadowSec）。立體陽光資料（低雲、中層雲、HighTab）幾秒更新完一輪；0＝照 LightFrames 每格都做。每格不會做得比 LightFrames 多。核彈推開雲、換光、整份重算時不作用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarShowSky(TEXT("azr.CloudPass.ShowSky"), 0, TEXT("核對用：1＝畫面改成顯示天空拍攝的六面圖"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarLightXY(TEXT("azr.CloudPass.LightXY"), 512, TEXT("立體陽光資料水平幾格（一圈 87.1 km）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarLightZ(TEXT("azr.CloudPass.LightZ"), 64, TEXT("立體陽光資料高度幾格（整層雲 4,608 m，和雲形的格子一樣 72 m）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarDetail(TEXT("azr.CloudPass.Detail"), 1, TEXT("0＝雲面不加小鼓包，只給量速度用：和 1 相減就是小鼓包那一層花的時間"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarLightFrames(TEXT("azr.CloudPass.LightFrames"), 64, TEXT("立體陽光資料分幾格更新完一輪【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarFwd(TEXT("azr.CloudPass.Fwd"), 1.f, TEXT("逆光的雲邊：轉過一兩次小彎、還是朝前走的陽光補幾成（以前漏算，雲邊只剩一條一樣粗的窄白線）；0＝以前那樣【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarLightTau(TEXT("azr.CloudPass.LightTau"), .4f, TEXT("視線累積多濃（光學厚度）打一次光【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarUpperLight(TEXT("azr.CloudPass.UpperLight"), 1.f, TEXT("低雲的暗面收不收頭上那幾層白雲灑下來的光、島反射上來的光：1＝收（天空光也不再打六折），0＝以前那樣"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarLightOnly(TEXT("azr.CloudPass.LightOnly"), 0, TEXT("核對用，雲只留哪份光：0＝全部、1＝只有天空和海、2＝只有太陽和月亮、3＝全關（低雲、上層雲要全黑）"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarFast(TEXT("azr.CloudPass.Fast"), 2.f, TEXT("預設 2（ROG 12-27：六個圈過的位置畫面平均差 0.6 以內，雲少 19%～28% 時間）。1＝空的、很薄的地方走大步、隔遠一點才打光；2＝再加上前面擋掉 98% 就停、遠處往太陽只取 5 點、很薄的地方打光門檻加倍；0＝照原本密密地走（核對畫質用）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarCapCoarse(TEXT("azr.CloudPass.EnvCoarse"), 1, TEXT("F-14 四周實景（機身反光）裡的雲：1＝算粗一點，0＝和主畫面一樣細"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarCore(TEXT("azr.CloudPass.Core"), .02f, TEXT("預設 .02（兩位專家 12-27 看過 ROG 三段 12 秒並排）。厚雲的核心當成不透明：看得到的光剩這麼多就停（例如 .02），擋掉六成以後步子漸漸放大到最多 4 倍；0＝不用【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarAir(TEXT("azr.CloudPass.AirOpaque"), 1, TEXT("雲和鏡頭之間的空氣多遠：1＝照看得到的雲在哪裡平均，0＝同引擎，照走過的長度平均（近處的雲會罩上遠方的白霧）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRegroup(TEXT("azr.CloudPass.Regroup"), 1, TEXT("預設 1（同 Core）。1＝同一批像素先各自走到該打光的地方，再一起打光（取樣一樣、畫面應該一樣，只換先後）；0＝原本的迴圈【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarHighTab(TEXT("azr.CloudPass.HighTab"), 1, TEXT("預設 1（同 Core）。1＝上層雲擋掉幾成陽光先畫成圖（1024×1024×4，8 MB，16 格更新一輪），低雲每打一次光少讀 3 次大圖；0＝照舊【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarMidCache(TEXT("azr.CloudPass.MidCache"), 0, TEXT("中層雲往太陽的遮光：1＝前 300～1,000 m 現場取 6 點，更遠的讀預先算好的立體圖（跟著中層雲自己的重複長度鋪，遠近一樣細；要配拿掉地球曲率的版本）；0＝每一點現場取 16～60 點。離線試過，還沒在遊戲裡並排【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarFace(TEXT("azr.CloudPass.FaceTab"), 0, TEXT("1＝雲面朝哪邊（每次打光原本讀 6 次貼圖）改讀一次先算好的小立體圖；只跟雲形有關、跟太陽無關，雲形換了才重算（34 MB）；0＝照舊【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarAsync(TEXT("azr.CloudPass.Async"), 0, TEXT("雲什麼時候算：1＝場景的底色畫完就開始，放在顯示卡的另一條隊伍，和影子圖、打光、海同時跑；0＝等海和打光都畫完才算；2＝核對用，提早算但留在同一條隊伍。算出來的東西一樣，顯示卡不支援就照舊【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarSkyPair(TEXT("azr.CloudPass.SkyPair"), 1, TEXT("天空拍攝裡這一格要更新的那幾排雲：1＝和畫面的雲一起送給顯示卡同時算（只有幾百點，單獨算時大半在等最長的那條視線走完）；0＝單獨算。算出來的東西一樣【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarSwap(TEXT("azr.CloudPass.LightSwap"), 0, TEXT("太陽、月亮換手（太陽 −4 度，每天清晨、傍晚各一次）時，新的立體陽光資料分幾格算好才換上（例如 64），這段時間沿用舊的光；0＝那一格全部重算，連天空拍攝六面也一起重畫【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarFxDirect(TEXT("azr.CloudFxDirect"), 0, TEXT("特效要讀的雲：1＝雲直接畫進那兩張圖、不用每格抄；0＝照舊抄。畫面應該完全一樣；專家看過同格並排和 10 秒飛行才改預設"), ECVF_RenderThreadSafe);
std::atomic<uint64> GFxSize{0};      // 雲實際畫多大（寬、高）：特效要讀的圖跟著一樣大，才能直接畫進去
static TAutoConsoleVariable<int32> CVarHide(TEXT("azr.CloudPass.HideSea"), 0, TEXT("1＝海被雲完全擋住（透不到 2%）的地方，海的材質不算浪和倒影。擋住哪裡直接看上一格畫好的雲，不另外走一次雲；0＝照常畫【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarTauFirst(TEXT("azr.CloudPass.TauFirst"), 1, TEXT("預設 1（同 Core）。1＝打光時先讀 300 m 以外預先算好的遮光，光是它就暗到看不出直射光時，前 300 m 那 5～8 點不走；0＝照舊先走再讀【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarExact(TEXT("azr.CloudPass.ExactLight"), 0, TEXT("核對用：1＝不用立體陽光資料，每次打光照原本往太陽取 48 點"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarTiles(TEXT("azr.CloudPass.Tiles"), 4, TEXT("畫雲分幾條橫帶送出：一次送太長，顯示卡會逾時重置"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarVelocity(TEXT("azr.CloudPass.Velocity"), 1, TEXT("1＝把雲自己的移動寫給 TSR，雲才不會拖影【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarResid(TEXT("azr.CloudPass.Resid"), 1, TEXT("1＝每格只算四分之一的點時，借上一格的點照隔壁算過的點補差，飛近雲不會有細格子；0＝照舊【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarDots(TEXT("azr.CloudPass.Dots"), 1, TEXT("1＝隔著點算之後，收掉畫面上「一點亮一點暗」交錯的那一份（導演 12-27 18:55：「1/4 1/8 那個為什麼能明顯看出間隔點？」）；留給下一格沿用的那份不動。0＝不收，只給對照用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarNoAA(TEXT("azr.CloudPass.NoAA"), 1, TEXT("預設 1。1＝抗鋸齒（TSR）不作用在雲、煙塵、水氣、海面上（導演 12-12、12-27 19:02）：TSR 跑完後，它們佔的那幾成換回 TSR 以前的這一格；島、飛機、火光和它們的邊照舊有。0＝全部照套"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarStride(TEXT("azr.CloudPass.Stride"), 2, TEXT("1＝每格每個像素都算；2＝每格算四分之一的像素，四格補滿，其餘照雲的移動沿用上一格【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarSparse(TEXT("azr.CloudPass.Sparse"), 1.f, TEXT("預設 1（導演 12-27 17:06：「雲1/8」）。隔著點算、中間用過渡（導演 12-27「雲1/8」「第一排 010101 第二排要 101010」）：1＝每格只算八分之一的點，棋盤交錯，其餘用上下左右和上一格補；0～1 之間（例如 .1）＝差不到這個比例才補，差得多的照舊細算；0＝每格算四分之一。Stride 2 才作用，核彈、爆炸燈在場時照 0"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarSkyCoarse(TEXT("azr.CloudPass.SkyCoarse"), 0, TEXT("天空拍攝（海面倒影、天空光）的雲用粗的設定：擋掉 95% 就停、隔遠一點才打光、不加小鼓包，同機身實景；0＝照原本"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRays(TEXT("azr.CloudPass.Rays"), 0, TEXT("耶穌光（要 azr.CloudPass.AirTable 1、azr.CloudShadowMap 1）：1＝雲底下的空氣逐點查雲影圖，雲縫漏下來的光自己變成光束；0＝照高度平均扣"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarAirTable(TEXT("azr.CloudPass.AirTable"), 0, TEXT("2＝同 1，但只在太陽 8 度以上（低太陽時太陽旁有直條紋）；1＝雲底下的空氣少掉的光先在小圖上加好，每一點讀 2 次；0＝每一點沿視線走 14 段"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarThinLen(TEXT("azr.CloudPass.ThinLen"), 60.f, TEXT("Thin 開著時一層最長幾公尺：越長打光越少，太長遠雲的邊緣會偏暗【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarThinLight(TEXT("azr.CloudPass.ThinLight"), 0.f, TEXT("在薄雲裡面時隔幾倍才打一次光（2 或 3）；雲面和濃雲不受影響；0＝照原本【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarThin(TEXT("azr.CloudPass.Thin"), 0.f, TEXT("薄雲最多分幾層打光（3、4、6），薄的地方走過一段距離後只讀平均濃度；0＝照原本。看得到飛機、火球附近的像素不作用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarStepK(TEXT("azr.CloudPass.StepK"), 1.5f, TEXT("預設 1.5（同 Core；600 m 內仍照 1 倍）。雲面取樣間隔的倍數，越大越快、越粗【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarStats(TEXT("azr.CloudPass.Stats"), 0, TEXT("核對用：1＝每 4 格把全畫面平均每個像素取樣幾次寫進記錄（會變慢，量速度時要關）"), ECVF_RenderThreadSafe);

// 日落的霧要濃，天空和海平線才好看；同一份霧蓋在島和近海上，島就亮成一片灰，影子到不了導演定的 20%。只收島、海前面 60 km 內；鏡頭 1,000～3,000 m 漸漸不收【提案】
static TAutoConsoleVariable<float> CVarAirLow(TEXT("azr.AirLow"), .3f, TEXT("太陽 4 度以下，島、近海前面的空氣收薄成幾成；10 度以上不收。1＝照舊。改了要重看 azr.IsleFillLow（影子補光）"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarUnder(TEXT("azr.CloudPass.UnderShade"), 1.f, TEXT("太陽 8 度以上、在雲底下飛時，曬不到太陽的空氣扣掉直接照到的那份光（不然海平線上會堆出一條亮白帶）：1＝照量到的扣、0＝不扣"), ECVF_RenderThreadSafe);
static std::atomic<float> GCloudOpen{1.f};
float AzrCloudOpen() { return GCloudOpen.load(); }
static TAutoConsoleVariable<int32> CVarUnderSky(TEXT("azr.CloudPass.UnderShadeSky"), 1, TEXT("天空拍攝（海面倒影）也照 UnderShadeLow 扣掉曬不到太陽的空氣：1＝扣，海映到的天才和看到的天同色；0＝以前那樣（日落後滿天灰雲，海卻映成棕橘色）"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarUnderLow(TEXT("azr.CloudPass.UnderShadeLow"), 1.f, TEXT("太陽 8 度以下時，被雲海擋住陽光的空氣扣掉直接照到的那份光；1＝全扣、0＝不扣"), ECVF_RenderThreadSafe);

static TAutoConsoleVariable<float> CVarFake(TEXT("azr.CloudPass.FakeKm"), 120.f, TEXT("多少公里以外改畫便宜的雲，一路畫到海平線；1000＝全部畫立體雲【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRing(TEXT("azr.CloudRing"), 0, TEXT("海平線那圈預先畫好的雲（導演 12-27）：1＝交接距離以外讀圈圖，不再一路真的畫到底；0＝以前那樣。要跟拿掉地球弧度、遠處的霧一起開【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRingKm(TEXT("azr.CloudRing.Km"), 60.f, TEXT("真的雲畫到幾公里，再遠讀圈圖【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRingFarKm(TEXT("azr.CloudRing.FarKm"), 1500.f, TEXT("圈裡的雲最遠畫到幾公里。120 km 外一步 1.2 km，擋滿就停；交給平均樣子化開，不能停太近，不然高空的海平線下會空一條【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRingSec(TEXT("azr.CloudRing.Sec"), 2.2f, TEXT("幾秒重畫完一整圈。太陽最快每分鐘 2.5 度，2.2 秒走不到 .1 度【提案】"), ECVF_RenderThreadSafe);
bool AzrCloudPassWanted() { return CVarPass.GetValueOnGameThread() > 0; }
bool AzrCloudPassSkyCapture()
{
	static const auto* Slice = IConsoleManager::Get().FindTConsoleVariableDataInt(TEXT("r.SkyLight.RealTimeReflectionCapture.TimeSlice"));
	return CVarSky.GetValueOnAnyThread() > 0 && Slice && Slice->GetValueOnAnyThread() > 0;
}

namespace
{
BEGIN_SHADER_PARAMETER_STRUCT(FAzrCloudCommon, )
	SHADER_PARAMETER_TEXTURE(Texture3D, VolS)
	SHADER_PARAMETER_TEXTURE(Texture3D, VolV)
	SHADER_PARAMETER_TEXTURE(Texture3D, VolG0)
	SHADER_PARAMETER_TEXTURE(Texture3D, VolG1)
	SHADER_PARAMETER_TEXTURE(Texture3D, Shape)
	SHADER_PARAMETER_TEXTURE(Texture2D, VolHi)
	SHADER_PARAMETER_TEXTURE(Texture2D, VolHi2)
	SHADER_PARAMETER_SAMPLER(SamplerState, Smp)
	SHADER_PARAMETER_SAMPLER(SamplerState, HiSmp)
	SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float4>, Aux)
	SHADER_PARAMETER_SAMPLER(SamplerState, AuxSmp)
	SHADER_PARAMETER(FVector3f, CamM)
	SHADER_PARAMETER(FVector3f, SunDir)
	SHADER_PARAMETER(float, FarNight)
	SHADER_PARAMETER(float, HighOn)
	SHADER_PARAMETER(FVector4f, DisA0)
	SHADER_PARAMETER(FVector4f, DisB0)
	SHADER_PARAMETER(FVector4f, DisA1)
	SHADER_PARAMETER(FVector4f, DisB1)
	SHADER_PARAMETER(FVector3f, DisFireAt)
	SHADER_PARAMETER(FVector3f, DisFire)
	SHADER_PARAMETER_ARRAY(FVector4f, LampAt, [4])
	SHADER_PARAMETER_ARRAY(FVector4f, Lamp, [4])
	SHADER_PARAMETER(int32, LampN)
	SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float4>, FlowTex)
	SHADER_PARAMETER_SAMPLER(SamplerState, FlowSmp)
	SHADER_PARAMETER(float, FlowT)
	SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
	SHADER_PARAMETER_STRUCT_REF(FBlueNoise, BlueNoise)
END_SHADER_PARAMETER_STRUCT()

/** 有核彈推開雲的時候才用 1 那一份；沒有時整段沒有編進去（AzrCloudDisturb.ush） */
class FAzrCloudDisturbDim : SHADER_PERMUTATION_BOOL("AZR_DISTURB");
/** 雲隨時間變形，同上 */
class FAzrCloudFlowDim : SHADER_PERMUTATION_BOOL("AZR_FLOW");

bool Supported(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5) && !IsMobilePlatform(P.Platform); }

class FAzrCloudAuxCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudAuxCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudAuxCS, FGlobalShader);
	class FFace : SHADER_PERMUTATION_BOOL("AZRP_FACE");
	class FThrough : SHADER_PERMUTATION_BOOL("AZRP_THROUGH");
	using FPermutationDomain = TShaderPermutationDomain<FFace, FThrough>;
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float4>, OutAux)
		SHADER_PARAMETER(FUintVector3, AuxDim)
		SHADER_PARAMETER(uint32, AuxZ)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { const FPermutationDomain D(P.PermutationId); return Supported(P) && !(D.Get<FFace>() && D.Get<FThrough>()); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_AUX"), 1); E.SetDefine(TEXT("AZR_DISTURB"), 0); E.SetDefine(TEXT("AZR_FLOW"), 0); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudAuxCS, "/Project/AzrWeather/AzrCloudPass.usf", "AuxCS", SF_Compute);

/** 雲隨時間變形：每一處要移動多少，先算成一張小的立體圖 */
class FAzrCloudFlowCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudFlowCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudFlowCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float4>, OutFlow)
		SHADER_PARAMETER(FUintVector3, FlowDim)
		SHADER_PARAMETER(uint32, FlowZ)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E)
	{
		FGlobalShader::ModifyCompilationEnvironment(P, E);
		for (const TCHAR* N : {TEXT("AZRP_AUX"), TEXT("AZRP_FLOWGEN"), TEXT("AZR_FLOW")}) E.SetDefine(N, 1);
		E.SetDefine(TEXT("AZR_DISTURB"), 0);
	}
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudFlowCS, "/Project/AzrWeather/AzrCloudPass.usf", "FlowCS", SF_Compute);

class FAzrCloudLightCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudLightCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudLightCS, FGlobalShader);
	using FPermutationDomain = TShaderPermutationDomain<FAzrCloudDisturbDim, FAzrCloudFlowDim>;
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float>, OutTau)
		SHADER_PARAMETER(FUintVector3, LightDim)
		SHADER_PARAMETER(FUintVector2, RowRange)
		SHADER_PARAMETER(float, Deep)
		SHADER_PARAMETER(uint32, Cascade)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_LIGHT"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudLightCS, "/Project/AzrWeather/AzrCloudPass.usf", "LightCS", SF_Compute);

/** 中層雲往太陽隔著多少雲的立體圖（azr.CloudPass.MidCache，AzrCloudMidTau.ush） */
class FAzrCloudMidCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudMidCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudMidCS, FGlobalShader);
	using FPermutationDomain = TShaderPermutationDomain<FAzrCloudDisturbDim, FAzrCloudFlowDim>;
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float>, OutTau)
		SHADER_PARAMETER(FUintVector3, LightDim)
		SHADER_PARAMETER(FUintVector2, RowRange)
		SHADER_PARAMETER(float, Deep)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_MIDTAU"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudMidCS, "/Project/AzrWeather/AzrCloudPass.usf", "MidCS", SF_Compute);
class FAzrCloudLitCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudLitCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudLitCS, FGlobalShader);
	using FPermutationDomain = TShaderPermutationDomain<FAzrCloudDisturbDim, FAzrCloudFlowDim>;
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_BUFFER_UAV(RWStructuredBuffer<uint>, OutLit)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P) && !FPermutationDomain(P.PermutationId).Get<FAzrCloudDisturbDim>(); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_LIT"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudLitCS, "/Project/AzrWeather/AzrCloudPass.usf", "LitCS", SF_Compute);

class FAzrCloudCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudCS, FGlobalShader);
	class FStats : SHADER_PERMUTATION_BOOL("AZRP_STATS");
	class FCube : SHADER_PERMUTATION_BOOL("AZRP_CUBE");
	class FRing : SHADER_PERMUTATION_BOOL("AZRP_RING");      // 畫海平線那圈預先畫好的雲
	using FPermutationDomain = TShaderPermutationDomain<FStats, FCube, FRing, FAzrCloudDisturbDim, FAzrCloudFlowDim>;
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, Tau0)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, Tau1)
		SHADER_PARAMETER_SAMPLER(SamplerState, TauSmp)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D, FaceTex)
		SHADER_PARAMETER(float, FaceOn)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D, ThrTex)
		SHADER_PARAMETER(float, ThrOn)
		SHADER_PARAMETER(float, MidOn)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, MidTau)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, MidTauB)
		SHADER_PARAMETER(float, MidMix)
		SHADER_PARAMETER_SAMPLER(SamplerState, MidSmp)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float4>, OutCloud)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float>, OutDist)
		SHADER_PARAMETER(FUintVector2, TileMin)
		SHADER_PARAMETER(FVector4f, AaJit)
		SHADER_PARAMETER(FUintVector2, TileMax)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER(FVector4f, RingM)
		SHADER_PARAMETER(float, RingTop)
		SHADER_PARAMETER(FVector3f, RingCam)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, RingA)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, RingB)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, RingAD)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, RingBD)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, RingAS)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, RingBS)
		SHADER_PARAMETER_SAMPLER(SamplerState, RingSmp)
		SHADER_PARAMETER(FVector4f, RingAO)
		SHADER_PARAMETER(FVector4f, RingBO)
		SHADER_PARAMETER(float, RingMix)
		SHADER_PARAMETER(uint32, CubeFace)
		SHADER_PARAMETER(float, CubeSize)
		SHADER_PARAMETER(FVector3f, CubeCam)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D, CubeAP)
		SHADER_PARAMETER_ARRAY(FVector4f, UnderK, [15])
		SHADER_PARAMETER(FVector3f, UnderL)
		SHADER_PARAMETER_ARRAY(FVector4f, UnderLit, [2])
		SHADER_PARAMETER(FVector2f, UnderScat)
		SHADER_PARAMETER(FVector3f, AirR)
		SHADER_PARAMETER(FVector4f, AirM)
		SHADER_PARAMETER(uint32, Stride)
		SHADER_PARAMETER(FUintVector2, Offset)
		SHADER_PARAMETER(uint32, Sparse)
		SHADER_PARAMETER(uint32, Parity)
		SHADER_PARAMETER_RDG_BUFFER_SRV(StructuredBuffer<uint>, SparseList)
		RDG_BUFFER_ACCESS(SparseArgs, ERHIAccess::IndirectArgs)
		SHADER_PARAMETER(float, StepK)
		SHADER_PARAMETER_ARRAY(FVector4f, SkySix, [6])
		SHADER_PARAMETER_ARRAY(FVector4f, SkyBand, [9])
		SHADER_PARAMETER_ARRAY(FVector4f, SkyLid, [6])
		SHADER_PARAMETER(FVector4f, IslePos)
		SHADER_PARAMETER(FVector4f, AwayA)
		SHADER_PARAMETER(FVector4f, AwayB)
		SHADER_PARAMETER(FVector4f, CloudK0)
		SHADER_PARAMETER(FVector4f, CloudK1)
		SHADER_PARAMETER(float, CloudStepM)
		SHADER_PARAMETER(float, MaxKm)
		SHADER_PARAMETER(float, FakeM)
		SHADER_PARAMETER(float, StopT)
		SHADER_PARAMETER(float, MsOcc)
		SHADER_PARAMETER(FVector4f, PhaseG)
		SHADER_PARAMETER(float, LightTau)
		SHADER_PARAMETER(float, FwdK)
		SHADER_PARAMETER_TEXTURE(Texture3D, VolSun)
		SHADER_PARAMETER(FVector4f, SunVol)
		SHADER_PARAMETER(FVector4f, PlanePos)
		SHADER_PARAMETER(FVector4f, PlaneFwd)
		SHADER_PARAMETER(FVector4f, PlaneUp)
		SHADER_PARAMETER(float, Detail)
		SHADER_PARAMETER(float, Fast)
		SHADER_PARAMETER(float, ExactLight)
		SHADER_PARAMETER(float, TauFirst)
		SHADER_PARAMETER(float, Core)
		SHADER_PARAMETER(float, Thin)
		SHADER_PARAMETER(float, ThinLight)
		SHADER_PARAMETER(float, ThinLen)
		SHADER_PARAMETER(float, AirOpaque)
		SHADER_PARAMETER(float, Regroup)
		SHADER_PARAMETER_RDG_BUFFER_UAV(RWStructuredBuffer<uint>, OutStats)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { const FPermutationDomain D(P.PermutationId); return Supported(P) && !(D.Get<FRing>() && (D.Get<FCube>() || D.Get<FStats>())); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_CLOUD"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudCS, "/Project/AzrWeather/AzrCloudPass.usf", "CloudCS", SF_Compute);

/** 海平線那圈雲的平均樣子 */
class FAzrCloudRingSoftCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudRingSoftCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudRingSoftCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SoftIn)
		SHADER_PARAMETER_SAMPLER(SamplerState, SoftSmp)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float4>, OutSoft)
		SHADER_PARAMETER(float, SoftWide)
		SHADER_PARAMETER(FVector2f, SoftK)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_RINGSOFT"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudRingSoftCS, "/Project/AzrWeather/AzrCloudPass.usf", "SoftCS", SF_Compute);

class FAzrCloudReconCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudReconCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudReconCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, CloudTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, DistTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, HistTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, HistDist)
		SHADER_PARAMETER_SAMPLER(SamplerState, LinSmp)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float4>, OutCloud)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float>, OutDist)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER(FIntPoint, Size)
		SHADER_PARAMETER(FUintVector2, Offset)
		SHADER_PARAMETER(FVector3f, MoveCm)
		SHADER_PARAMETER(float, HistOk)
		SHADER_PARAMETER(FVector4f, AaJit)
		SHADER_PARAMETER(float, ResidOn)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, ResidTex)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float4>, OutResid)
		SHADER_PARAMETER(float, HistFast)
		SHADER_PARAMETER_RDG_BUFFER_UAV(RWStructuredBuffer<uint>, OutList)
		SHADER_PARAMETER(float, SparseThr)
		SHADER_PARAMETER(uint32, Parity)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_RECON"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudReconCS, "/Project/AzrWeather/AzrCloudPass.usf", "ReconCS", SF_Compute);
/** ReconCS 前一步：這一格算過的點和上一格搬過來的差多少 */
class FAzrCloudResidCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudResidCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudResidCS, FGlobalShader);
	using FParameters = FAzrCloudReconCS::FParameters;
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_RECON"), 1); E.SetDefine(TEXT("AZRP_RESID"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudResidCS, "/Project/AzrWeather/AzrCloudPass.usf", "ResidCS", SF_Compute);
/** ReconCS 之後：收掉一點亮一點暗的交錯（azr.CloudPass.Dots） */
class FAzrCloudDotsCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudDotsCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudDotsCS, FGlobalShader);
	using FParameters = FAzrCloudReconCS::FParameters;
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_RECON"), 1); E.SetDefine(TEXT("AZRP_DOTS"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudDotsCS, "/Project/AzrWeather/AzrCloudPass.usf", "DotsCS", SF_Compute);

/** 隔著點算（azr.CloudPass.Sparse）：棋盤的另一半能不能用過渡補，不能的排進名單 */
class FAzrCloudSparseCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudSparseCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudSparseCS, FGlobalShader);
	using FParameters = FAzrCloudReconCS::FParameters;
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_RECON"), 1); E.SetDefine(TEXT("AZRP_SPARSE"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudSparseCS, "/Project/AzrWeather/AzrCloudPass.usf", "SparseCS", SF_Compute);
class FAzrCloudSparseArgsCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudSparseArgsCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudSparseArgsCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_BUFFER_SRV(StructuredBuffer<uint>, SparseList)
		SHADER_PARAMETER_RDG_BUFFER_UAV(RWBuffer<uint>, OutArgs)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_SPARSEARGS"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudSparseArgsCS, "/Project/AzrWeather/AzrCloudPass.usf", "SparseArgsCS", SF_Compute);

/** 海前面的雲有沒有完全擋住，分兩步：畫完雲把透過率縮小八倍（取最透的），下一格畫海以前照鏡頭的移動對過去 */
class FAzrCloudHideCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudHideCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudHideCS, FGlobalShader);
	class FMove : SHADER_PERMUTATION_BOOL("AZRP_HIDE_MOVE");
	using FPermutationDomain = TShaderPermutationDomain<FMove>;
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, CloudTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, DistTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float2>, LowTex)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float2>, OutLow)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float>, OutHide)
		SHADER_PARAMETER(FIntPoint, Size)
		SHADER_PARAMETER(FIntPoint, LowSize)
		SHADER_PARAMETER(FIntPoint, HideSize)
		SHADER_PARAMETER(FVector3f, MoveCm)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_HIDE"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudHideCS, "/Project/AzrWeather/AzrCloudPass.usf", "HideCS", SF_Compute);

class FAzrSkyViewCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrSkyViewCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrSkyViewCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float4>, OutSky)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float4>, TransTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, MultiTex)
		SHADER_PARAMETER_SAMPLER(SamplerState, Smp)
		SHADER_PARAMETER(FVector4f, SkySize)
		SHADER_PARAMETER(FVector4f, Air)
		SHADER_PARAMETER(FVector4f, Dens)
		SHADER_PARAMETER(FVector4f, Ozo)
		SHADER_PARAMETER(FVector3f, RayS)
		SHADER_PARAMETER(FVector3f, MieS)
		SHADER_PARAMETER(FVector3f, MieE)
		SHADER_PARAMETER(FVector3f, OzoE)
		SHADER_PARAMETER(FVector3f, Steps)
		SHADER_PARAMETER(FVector3f, Sun0)
		SHADER_PARAMETER(FVector3f, Sun1)
		SHADER_PARAMETER(FVector3f, Fac)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrSkyViewCS, "/Project/AzrWeather/AzrSkyView.usf", "SkyViewCS", SF_Compute);

class FAzrCloudComposePS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudComposePS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudComposePS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, CloudTex)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER(float, Cube)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, DistTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
		SHADER_PARAMETER_ARRAY(FVector4f, UnderK, [15])
		SHADER_PARAMETER(FVector3f, UnderL)
		SHADER_PARAMETER(float, CloudVeil)
		SHADER_PARAMETER(float, FarNight)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, RingAS)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, RingBS)
		SHADER_PARAMETER_SAMPLER(SamplerState, RingSmp)
		SHADER_PARAMETER(FVector4f, RingV)
		SHADER_PARAMETER(FVector2f, RingTop)
		SHADER_PARAMETER_ARRAY(FVector4f, UnderLit, [2])
		SHADER_PARAMETER(FVector2f, UnderScat)
		SHADER_PARAMETER(FVector3f, AirR)
		SHADER_PARAMETER(FVector4f, AirM)
		SHADER_PARAMETER(float, CamZ)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D, AirTex)
		SHADER_PARAMETER_SAMPLER(SamplerState, AirSmp)
		SHADER_PARAMETER(FVector2f, AirSize)
		SHADER_PARAMETER(float, AirSame)
		SHADER_PARAMETER(float, AirThin)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_COMPOSE"), 1); }
};
class FAzrCloudNoAaPS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudNoAaPS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudNoAaPS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, AaTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, RawTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, CloudTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, FxTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, NukeTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, GBufB)
		SHADER_PARAMETER(float, SeaOn)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
		SHADER_PARAMETER_SAMPLER(SamplerState, AaSmp)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER(FVector2f, ViewDim)
		SHADER_PARAMETER(FIntPoint, AaMin)
		SHADER_PARAMETER(FVector2f, AaDim)
		SHADER_PARAMETER(FVector4f, RawUv)
		SHADER_PARAMETER(float, FxOn)
		SHADER_PARAMETER(float, NukeOn)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_NOAA"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudNoAaPS, "/Project/AzrWeather/AzrCloudPass.usf", "NoAaPS", SF_Pixel);
// 海面隔點算之後，中間補過渡（azr.OceanRate）：算過的點排成棋盤，空的那點用鄰近算過的點補
class FAzrSeaSoftPS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrSeaSoftPS);
	SHADER_USE_PARAMETER_STRUCT(FAzrSeaSoftPS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, RawTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, GBufB)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER(FIntPoint, ViewMax)
		SHADER_PARAMETER(int32, SeaRate)
		SHADER_PARAMETER(int32, SeaPass)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SeaHist)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SeaDepth)
		SHADER_PARAMETER_SAMPLER(SamplerState, SeaSmp)
		SHADER_PARAMETER(FVector4f, SeaHistUv)
		SHADER_PARAMETER(float, SeaHistOn)
		SHADER_PARAMETER(float, SeaExp)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_SEASOFT"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrSeaSoftPS, "/Project/AzrWeather/AzrCloudPass.usf", "SeaSoftPS", SF_Pixel);

// 雲底下的空氣少掉多少光，先在小圖上沿視線加好（畫面 1/8 寬、1/4 高、15 層），Compose 每一點只讀兩次
class FAzrCloudAirCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudAirCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudAirCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER_ARRAY(FVector4f, UnderK, [15])
		SHADER_PARAMETER(FVector3f, UnderL)
		SHADER_PARAMETER_ARRAY(FVector4f, UnderLit, [2])
		SHADER_PARAMETER(FVector2f, UnderScat)
		SHADER_PARAMETER(FVector3f, AirR)
		SHADER_PARAMETER(FVector4f, AirM)
		SHADER_PARAMETER(float, CamZ)
		SHADER_PARAMETER(FVector3f, CamM)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, ShA)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, ShB)
		SHADER_PARAMETER_SAMPLER(SamplerState, ShSmp)
		SHADER_PARAMETER(FVector4f, ShC)
		SHADER_PARAMETER(FVector4f, ShW)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float4>, OutAir)
		SHADER_PARAMETER(FUintVector3, AirDim)
		SHADER_PARAMETER(FVector2f, AirView)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_AIR"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudAirCS, "/Project/AzrWeather/AzrCloudPass.usf", "AirCS", SF_Compute);

// 核對用：把天空拍攝的六面圖直接鋪滿畫面（往每個像素的方向讀），引擎畫的和自己畫的可以並排看
class FAzrCloudShowSkyPS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudShowSkyPS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudShowSkyPS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_TEXTURE(TextureCube, SkyTex)
		SHADER_PARAMETER_SAMPLER(SamplerState, SkySmp)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_SHOWSKY"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudShowSkyPS, "/Project/AzrWeather/AzrCloudPass.usf", "ShowSkyPS", SF_Pixel);

// 海面映的天空，左右平均過的那幾條：和方位、仰角有關，和像素無關，所以每格算一次就好
class FAzrSeaSkyPS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrSeaSkyPS);
	SHADER_USE_PARAMETER_STRUCT(FAzrSeaSkyPS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_TEXTURE(TextureCube, SkyTex)
		SHADER_PARAMETER_SAMPLER(SamplerState, SkySmp)
		SHADER_PARAMETER(float, SkyMaxMip)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_SEASKY"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrSeaSkyPS, "/Project/AzrWeather/AzrCloudPass.usf", "SeaSkyPS", SF_Pixel);

IMPLEMENT_GLOBAL_SHADER(FAzrCloudComposePS, "/Project/AzrWeather/AzrCloudPass.usf", "ComposePS", SF_Pixel);

class FAzrCloudVelocityCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudVelocityCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudVelocityCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, CloudTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, DistTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D, OutVelocity)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER(FUintVector2, Size)
		SHADER_PARAMETER(FVector3f, WindCm)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_VELOCITY"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudVelocityCS, "/Project/AzrWeather/AzrCloudPass.usf", "VelocityCS", SF_Compute);

// ---- 以下只在繪圖執行緒用
struct FState
{
	FAzrCloudPassInput In;
	FTextureReferenceRHIRef Tex[8];      // 最後兩張（VolSun、VolHi2）可以沒有
	FTextureRHIRef Fx[4];      // 給半透明特效讀的雲：顏色和透過率、距離，各兩張輪流（azr.CloudFxDirect）
	FTextureRHIRef Sh[2];      // 雲影圖上一張、這一張（耶穌光）
	TRefCountPtr<IPooledRenderTarget> Tau[2], Aux, Flow;
	int32 FlowZ = 0;      // 下一格從第幾層更新
	TRefCountPtr<IPooledRenderTarget> Thr; int32 ThrRow = 0; float ThrKind = 0.f; FVector3f ThrSun = FVector3f::ZeroVector; FVector2D ThrAt = FVector2D::ZeroVector; FRHITexture* ThrFrom[2] = {};      // 上層雲擋掉幾成陽光（azr.CloudPass.HighTab）、是照什麼算的
	TRefCountPtr<IPooledRenderTarget> Face; FRHITexture* FaceFrom = nullptr;      // 雲面朝哪邊（azr.CloudPass.FaceTab）、是照哪一張雲形算的
	FRHITexture* AuxFrom[2] = {};      // Aux 是照哪一張雲形、哪一張濃度算的：開機時貼圖可能先給一張空的代替，真的到了要重算
	FIntVector Dim = FIntVector::ZeroValue;
	TRefCountPtr<IPooledRenderTarget> Hist, HistDist;      // 上一格的雲（每格只算四分之一像素時沿用）
	FVector LastCam = FVector::ZeroVector;      // cm
	FTextureRHIRef Hide; bool bHideClear = false;      // 雲完全擋住海的地方（海的材質讀）；bHideClear＝已經清成 0
	TRefCountPtr<IPooledRenderTarget> Low; uint32 LowFrame = 0;      // 上一格的雲縮小八倍：最透的透過率、最近的距離（m）；是第幾格畫的
	uint32 Phase = 0;
	uint32 CubeFrame = 0;
	TRefCountPtr<IPooledRenderTarget> Sky[6];      // 天空拍攝的雲，六面，自己存著一條一條更新
	int32 SkyRow = 0;      // 下一格從第幾排更新（六面接著算）
	bool bSkyFull = true;
	int32 Row[2] = {};      // 兩份各自下一格從第幾排更新
	uint32 LightFrame = 0;
	TRefCountPtr<IPooledRenderTarget> Mid;      // 中層雲往太陽的立體圖（azr.CloudPass.MidCache）；MidKind＝照哪一種分布算的、MidRow＝下一格從第幾排更新
	float MidKind = 0.f;
	int32 MidRow = 0;
	// 平常不直接改正在看的那張：畫面從 Mid 慢慢換到 MidB，同時在 MidC 算下一張；一輪算完，三張往前輪一格。所以沒有一排一排跳的地方
	TRefCountPtr<IPooledRenderTarget> MidB, MidC;
	float MidMix = 0.f;
	FVector3f MidSun = FVector3f::ZeroVector, MidAim = FVector3f::ZeroVector;      // 上一輪開始時的光源方向（零＝還沒有）、正在算的這張照哪個方向
	void MidDrop() { MidB.SafeRelease(); MidC.SafeRelease(); MidMix = 0.f; MidSun = FVector3f::ZeroVector; }
	// 太陽、月亮換手（azr.CloudPass.LightSwap）：新的光在 TauNew 慢慢算，算完以前整份沿用舊的方向和資料
	TRefCountPtr<IPooledRenderTarget> TauNew[2], MidNew;
	bool bHold = false; int32 HoldRow = 0;
	FVector3f NewSun = FVector3f::ZeroVector, HoldSun = FVector3f::ZeroVector, GoalSun = FVector3f::ZeroVector;      // 導演程式這一格給的、沿用中的、正在算的
	FVector4f NewAway = FVector4f(0, 0, 0, 0), HoldAway = FVector4f(0, 0, 0, 0);
	// 海平線那圈雲：上一份、這一份、正在畫的
	struct FRing { TRefCountPtr<IPooledRenderTarget> Tex, Dist, Soft; FVector At = FVector::ZeroVector; float Top = 0.f; } Ring[3];      // At＝中心（雲的座標：東、北、高，m）
	int32 RingStrip = -1;      // 正在畫的那份畫到第幾條；-1＝沒有在畫
	float SkyOwe = 0.f, LightOwe = 0.f;      // 照秒數更新時欠了幾排，湊滿 8 排才送一次
	float RingMix = 1.f, RingOwe = 0.f;
	bool bRingFull = true;
	FVector RingLast = FVector::ZeroVector, RingVel = FVector::ZeroVector;      // 上一格鏡頭在哪裡、飛多快（m/s）
	FVector2f RingKm = FVector2f::ZeroVector;      // 照哪個交接距離畫的
	FVector3f RingSun = FVector3f::ZeroVector;
	FRHITexture* RingFrom[8] = {};      // 圈是照哪幾張雲畫的
	FVector3f BakedSun = FVector3f::ZeroVector;      // 上一格的光源方向
	FVector4f Lit[2] = {FVector4f(.3f, .3f, .4f, .6f), FVector4f(.9f, 1.f, 1.f, 1.f)};      // 雲底下的空氣曬得到幾成太陽（MeasureLit 量的；第一次讀回來以前先用這組）
	float Scat = .1f;      // 雲打散後漏到雲底下的光（同上）
	float Open = 1.f;      // 天空彈來彈去的光穿過這片雲剩幾成（同上）
	FVector2D LastWind = FVector2D::ZeroVector;      // 上一格的風位移（m，X＝北、Y＝東）
	FVector2D BakedAt = FVector2D::ZeroVector;      // 上一格鏡頭在雲座標的哪裡（m）
};
FState G;

constexpr int32 kFullSplit = 16;      // 整份重算時分幾次送出

// 畫面和天空拍攝共用的：光、相位、資料
void FillLight(FRDGBuilder& GB, FAzrCloudCS::FParameters* X, const FAzrCloudCommon& C, FRDGTextureRef const (&Tau)[2], FRDGTextureRef Mid, bool bSky)
{
	FRDGTextureRef Face = G.Face ? GB.RegisterExternalTexture(G.Face) : nullptr;
	X->ThrOn = G.Thr ? 1.f : 0.f; X->ThrTex = G.Thr ? GB.RegisterExternalTexture(G.Thr) : GSystemTextures.GetVolumetricBlackDummy(GB);
	X->ThinLen = FMath::Max(CVarThinLen.GetValueOnRenderThread(), 1.f); X->ThinLight = FMath::Clamp(CVarThinLight.GetValueOnRenderThread(), 1.f, 4.f); X->Thin = bSky ? 0.f : FMath::Clamp(CVarThin.GetValueOnRenderThread(), 0.f, 16.f); X->Core = bSky ? 0.f : FMath::Clamp(CVarCore.GetValueOnRenderThread(), 0.f, .2f); X->AirOpaque = float(CVarAir.GetValueOnRenderThread()); X->Regroup = float(CVarRegroup.GetValueOnRenderThread()); X->C = C; X->Tau0 = Tau[0]; X->Tau1 = Tau[1]; X->TauSmp = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Wrap, AM_Clamp>::GetRHI(); X->FaceOn = Face ? 1.f : 0.f; X->FaceTex = Face ? Face : GSystemTextures.GetVolumetricBlackDummy(GB);
	X->MidOn = Mid ? 1.f : 0.f; X->MidTau = Mid ? Mid : Tau[0]; X->MidTauB = Mid && G.MidB ? GB.RegisterExternalTexture(G.MidB) : X->MidTau; X->MidMix = Mid && G.MidB ? G.MidMix : 0.f; X->MidSmp = X->TauSmp;
	for (int32 I = 0; I < 6; I++) X->SkySix[I] = G.In.Sky[I];
	for (int32 I = 0; I < 9; I++) X->SkyBand[I] = G.In.Band[I];
	// 天空拍攝、飛機四周實景不加：海、島、飛機收到的光維持原樣（導演 12-27 01:28 說新版的天空、海、島、飛機光線比較好）
	const float Lid = bSky ? 0.f : FMath::Clamp(CVarUpperLight.GetValueOnRenderThread(), 0.f, 1.f);
	for (int32 I = 0; I < 6; I++) X->SkyLid[I] = G.In.Lid[I] * Lid;
	X->SkyLid[0].W = Lid; if (G.In.Isle.Z <= 0.f) X->SkyLid[1] = FVector4f(0, 0, 0, 0);
	X->IslePos = G.In.Isle - FVector4f(float(G.In.WindM.Y), float(G.In.WindM.X), 0.f, 0.f);
	X->AwayA = G.In.AwayA; X->AwayB = G.In.AwayB; X->CloudK0 = FVector4f(G.In.CloudK[0]); X->CloudK1 = FVector4f(G.In.CloudK[1]);
	X->CloudStepM = G.In.CloudStepM; X->MaxKm = G.In.MaxKm; X->FakeM = CVarFake.GetValueOnRenderThread() * 1000.f; X->StopT = G.In.StopT;
	X->MsOcc = .016f; X->PhaseG = FVector4f(.852f, -.46f, .096f, .07f);      // 同 ue/Scripts/build_cloud_vol_sun.py 的 VAO，那邊改了這裡要一起改
	const bool bSun = G.Tex[6] && G.Tex[6]->GetReferencedTexture();
	if (bSun) X->VolSun = G.Tex[6]; else X->VolSun = GBlackVolumeTexture->TextureRHI;
	X->SunVol = G.In.SunVol - FVector4f(float(CVarSunFirst.GetValueOnRenderThread()), 0.f, 0.f, 0.f); if (!bSun) X->SunVol.Z = 0.f;
	X->FwdK = FMath::Max(CVarFwd.GetValueOnRenderThread(), 0.f);
	X->LightTau = FMath::Max(CVarLightTau.GetValueOnRenderThread(), .01f); X->PlanePos = G.In.PlanePos - FVector4f(float(G.In.WindM.Y), float(G.In.WindM.X), 0.f, 0.f); X->PlaneFwd = G.In.PlaneFwd; X->PlaneUp = G.In.PlaneUp; X->Fast = CVarFast.GetValueOnRenderThread(); X->Detail = CVarDetail.GetValueOnRenderThread() ? 1.f : 0.f; X->ExactLight = CVarExact.GetValueOnRenderThread() ? 1.f : 0.f; X->TauFirst = CVarTauFirst.GetValueOnRenderThread() > 0 ? 1.f : 0.f;
	if (const int32 Only = bSky ? 0 : CVarLightOnly.GetValueOnRenderThread(); Only > 0)
	{
		if (Only & 2) { for (int32 I = 0; I < 6; I++) { X->SkySix[I] = FVector4f(0, 0, 0, 0); X->SkyLid[I] = FVector4f(0, 0, 0, X->SkyLid[I].W); } for (int32 I = 0; I < 9; I++) X->SkyBand[I] = FVector4f(0, 0, 0, X->SkyBand[I].W); }
		if (Only & 1) { X->SunVol.Z = 1e-6f; X->CloudK0 = X->CloudK1 = FVector4f(1e-6f, 1e-6f, 1e-6f, 0.f); }
	}
}

FTextureRHIRef GSeaSky; uint32 GSeaSkyGen = 0; std::atomic<uint32> GSeaSkyDone{0};      // 目標圖、它的編號；最後一次畫好的是幾號（海面重建換新圖時編號加 1，新圖沒畫過就不給海讀，不會閃一格黑）
void RenderSeaSky(FRDGBuilder& GB, FGlobalShaderMap* Map, const FSceneView& View)
{
	const FScene* Scene = View.Family->Scene ? View.Family->Scene->GetRenderScene() : nullptr;
	if (!GSeaSky || !Scene || Scene->ConvolvedSkyRenderTargetReadyIndex < 0 || !Scene->ConvolvedSkyRenderTarget[Scene->ConvolvedSkyRenderTargetReadyIndex]) return;
	FRDGTextureRef Sky = GB.RegisterExternalTexture(Scene->ConvolvedSkyRenderTarget[Scene->ConvolvedSkyRenderTargetReadyIndex]), To = RegisterExternalTexture(GB, GSeaSky, TEXT("Azr.SeaSky"));
	FAzrSeaSkyPS::FParameters* X = GB.AllocParameters<FAzrSeaSkyPS::FParameters>();
	X->SkyTex = Sky; X->SkySmp = TStaticSamplerState<SF_Trilinear>::GetRHI(); X->SkyMaxMip = float(Sky->Desc.NumMips) - 1.f;
	X->RenderTargets[0] = FRenderTargetBinding(To, ERenderTargetLoadAction::ENoAction);
	FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("SeaSky"), TShaderMapRef<FAzrSeaSkyPS>(Map), X, FIntRect(0, 0, 128, 32));
	GB.UseExternalAccessMode(To, ERHIAccess::SRVMask); GSeaSkyDone = GSeaSkyGen;
}

// 這一格要替別的東西讓路（飛機四周實景正在拍）：照秒數更新的先不做，欠著，後面幾格補
uint32 GRestFrame = 0;

// 雲底下的空氣少掉的光＝（1 − 直接照到幾成 − 雲打散後漏下來幾成）× 空氣的光裡「太陽直接照到」佔幾成。前兩個在這片雲上量（MeasureLit）。同 tools/ue/sunlight/light.py 的 undershade、airshade，兩邊要一起改。
//   三色分開：直接照到的偏紅、彈來彈去的偏藍，彈來彈去的不扣。以前三色一起扣，日落海平線兩側剩死橘、白天變灰棕
//   白天（太陽 8 度以上）只在雲底附近以下（1,100～1,450 m 漸出）才扣：導演 12-26 說好的那幾格（1,505 m 四面、3,000 m 遠處）完全不受影響【提案】
#include "AzrAirDirect.inc"
template <class TParam> void FillUnder(TParam* X, double CamZ, double AirZ = -1.0)      // AirZ＝真的鏡頭高度（空氣收薄幾成照它）；沒給就同 CamZ
{
	const auto Ss = [](double A, double B, double V) { const double T = FMath::Clamp((V - A) / (B - A), 0.0, 1.0); return T * T * (3.0 - 2.0 * T); };
	const double El = FMath::RadiansToDegrees(FMath::Asin(FMath::Clamp(double(G.In.SunDir.Z), -1.0, 1.0)));
	// 空氣的光裡「太陽直接照到」佔幾成：照遊戲當下那套大氣算的表（tools/ue/sunlight/make_table.py），三種視線高度、五種和太陽的夾角。以前是手抄的舊大氣比例，霧改濃後紅綠扣太多，厚雲底下的海平線變成一團紫光（12-27，17:58）
	int32 Row = 0; while (Row < kAirDirectRows - 2 && El > kAirDirect[Row + 1][0]) Row++;
	const double RowT = FMath::Clamp((El - kAirDirect[Row][0]) / (kAirDirect[Row + 1][0] - kAirDirect[Row][0]), 0.0, 1.0);
	const double K = FMath::Lerp(double(CVarUnderLow.GetValueOnRenderThread()), CVarUnder.GetValueOnRenderThread() * (1.0 - Ss(1100.0, 1450.0, CamZ)), Ss(5.0, 8.0, El));
	// 太陽 1.2 度以下漸漸改用固定的一組：陽光貼著海走幾百公里，雲海裡和雲底都照不到，高過雲頂才照得到（以前照試作6 量的）
	static const FVector4f DuskLit[2] = {FVector4f(.02f, .02f, .05f, .1f), FVector4f(.25f, .5f, .75f, .95f)};
	X->UnderL = FVector3f(G.In.SunDir.Y, G.In.SunDir.X, G.In.SunDir.Z);
	for (int32 I = 0; I < 15; I++) { X->UnderK[I] = FVector4f(0.f, 0.f, 0.f, float(K)); for (int32 J = 0; J < 3; J++) X->UnderK[I][J] = float(K * FMath::Lerp(kAirDirect[Row][1 + I * 3 + J], kAirDirect[Row + 1][1 + I * 3 + J], RowT)); }
	X->UnderK[1].W = 1.f;      // 整片空氣不收；島和近海那段在 ComposePS 自己收（AirThin）
	// 太陽低時疏雲少扣、厚雲照扣（取次方）：兩張認可的日落沒扣過這份，照量到的扣，海平線兩側太暗【提案】。同 light.py 的 LITSOFT
	const float Soft = float(1.0 - 0.7 * (1.0 - Ss(5.0, 8.0, El)) * Ss(0.6, 0.9, G.Open));      // 只給疏雲（G.Open＝天光穿得過幾成：認可的兩片 .92、.97）；厚雲（試作6 .53）放軟的話，太陽被擋住了，下面的空氣和島還是一團橘
	for (int32 I = 0; I < 8; I++) X->UnderLit[I >> 2][I & 3] = FMath::Lerp(DuskLit[I >> 2][I & 3], FMath::Pow(G.Lit[I >> 2][I & 3], Soft), float(Ss(0.2, 1.2, El)));
	X->UnderScat = FVector2f(G.Scat * float(Ss(0.2, 1.2, El)), FMath::Lerp(G.Open, 1.f, float(Ss(5.0, 8.0, El)))); X->AirR = G.In.AirR; X->AirM = G.In.AirM;
}

// 量這片雲底下的空氣曬得到幾成太陽（LitCS）。每 8 格、或太陽移動 .2 度就重量一次，三、四格後讀回來
void MeasureLit(FRDGBuilder& GB, FGlobalShaderMap* Map, const FAzrCloudCommon& C)
{
	static TUniquePtr<FRHIGPUBufferReadback> Back; static FVector3f Sun(0.f, 0.f, 0.f); static uint32 Wait = 0;
	if (Back)
	{
		if (!Back->IsReady()) return;
		const uint32* D = static_cast<const uint32*>(Back->Lock(72)); for (int32 I = 0; I < 8; I++) G.Lit[I >> 2][I & 3] = D[9 + I] ? FMath::Clamp(float(D[I] / (65536.0 * D[9 + I])), 0.f, 1.f) : 1.f;      // 後八個＝那個高度有幾點不在雲裡
		G.Scat = FMath::Max(float(D[8] / (65536.0 * 144.0) - 1.0), 0.f); G.Open = D[17] ? FMath::Clamp(float(D[17] / (65536.0 * 144.0)), 0.f, 1.f) : 1.f; GCloudOpen = G.Open; Back->Unlock(); Back.Reset();
	}
	if (++Wait < 8 && FVector3f::DotProduct(Sun, G.In.SunDir) > .999994f) return;
	Wait = 0; Sun = G.In.SunDir;
	if (Sun.Z < .003f) return;      // 太陽貼海：一條線要走幾百公里，量不準；FillUnder 那時改用固定的一組
	FRDGBufferRef B = GB.CreateBuffer(FRDGBufferDesc::CreateStructuredDesc(4, 18), TEXT("Azr.CloudLit")); AddClearUAVPass(GB, GB.CreateUAV(B), 0u);
	FAzrCloudLitCS::FPermutationDomain Perm; Perm.Set<FAzrCloudDisturbDim>(false); Perm.Set<FAzrCloudFlowDim>(C.FlowT > 0.f);
	FAzrCloudLitCS::FParameters* X = GB.AllocParameters<FAzrCloudLitCS::FParameters>(); X->C = C; X->C.SunDir = Sun; X->OutLit = GB.CreateUAV(B);
	FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("LitCS"), TShaderMapRef<FAzrCloudLitCS>(Map, Perm), X, FIntVector(1, 1, 8));
	Back = MakeUnique<FRHIGPUBufferReadback>(TEXT("Azr.CloudLit")); AddEnqueueCopyPass(GB, Back.Get(), B, 72);
}

// 照秒數更新：這一格該做幾排（8 的倍數，0＝這格不做）。Max＝照格數時一格做幾排，不會超過它
int32 PacedRows(float& Owe, const FSceneView& View, float Sec, int32 Total, int32 Max)
{
	const float World = View.Family->Time.GetDeltaWorldTimeSeconds(), Dt = FMath::Clamp(World > 0.f ? World : View.Family->Time.GetDeltaRealTimeSeconds(), 0.f, .1f);
	const uint32 Now = GFrameNumberRenderThread; const bool bShared = GRestFrame > 0 && Now - GRestFrame < 8; Max = FMath::Max(Max, 8);
	Owe = FMath::Min(Owe + Dt * Total / FMath::Max(Sec, .1f), float(bShared ? Max * 2 : Max));
	if (GRestFrame > 0 && Now == GRestFrame) return 0;
	const int32 Rows = FMath::Min(FMath::FloorToInt(Owe / 8.f) * 8, FMath::DivideAndRoundUp(Max, 8) * 8); Owe -= Rows; return Rows;
}

// 一步裡送兩份：畫面的雲＋天空拍攝這一格的幾排。寫的是不同的圖，中間不用等
BEGIN_SHADER_PARAMETER_STRUCT(FAzrCloudPairParameters, )
	SHADER_PARAMETER_STRUCT(FAzrCloudCS::FParameters, Main)
	SHADER_PARAMETER_STRUCT(FAzrCloudCS::FParameters, Sky)
END_SHADER_PARAMETER_STRUCT()
struct FAzrSkyJob { const FAzrCloudCS::FParameters* X = nullptr; TShaderRef<FAzrCloudCS> CS; FIntVector Groups = FIntVector::ZeroValue; };

// 天空拍攝（海面倒影、天光用的六面圖）：引擎分十幾格慢慢更新一輪，其中 State 1 那幾格輪到雲。引擎的雲那時不畫（導演程式把 bVisibleInRealTimeSkyCaptures 關掉），由這裡疊上同樣那幾面
//   Job：最後那一小條不在這裡算，交給呼叫的人和畫面的雲同一步送出去；沒給就在這裡算
void RenderSkyCapture(FRDGBuilder& GB, FGlobalShaderMap* Map, const FSceneView& View, FAzrCloudCommon C, FRDGTextureRef const (&Tau)[2], FRDGTextureRef Mid, FAzrSkyJob* Job)
{
	const FScene* Scene = View.Family->Scene ? View.Family->Scene->GetRenderScene() : nullptr;
	if (!AzrCloudPassSkyCapture() || !Scene || !Scene->SkyLight || !Scene->CapturedSkyRenderTarget || !Scene->RealTimeReflectionCaptureCamera360APLutTexture || G.CubeFrame == GFrameNumberRenderThread) return;
	G.CubeFrame = GFrameNumberRenderThread;
	FRDGTextureRef Sky = GB.RegisterExternalTexture(Scene->CapturedSkyRenderTarget); const int32 N = Sky->Desc.Extent.X;
	const FVector Pos = Scene->SkyLight->CapturePosition;
	C.CamM = FVector3f(Pos.Y * .01 - G.In.WindM.Y, Pos.X * .01 - G.In.WindM.X, Pos.Z * .01);
	RDG_EVENT_SCOPE_STAT(GB, AzrCloudSky, "AzrCloudSky");
	FRDGTextureRef Tex[6];
	for (int32 F = 0; F < 6; F++)
	{
		if (G.Sky[F] && G.Sky[F]->GetDesc().Extent.X == N) { Tex[F] = GB.RegisterExternalTexture(G.Sky[F]); continue; }
		Tex[F] = GB.CreateTexture(FRDGTextureDesc::Create2D(FIntPoint(N, N), PF_FloatRGBA, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudSkyFace"));
		G.Sky[F] = GB.ConvertToExternalTexture(Tex[F]); G.bSkyFull = true;
	}
	// 每格更新幾排，六面輪流；直接改在同一份上，所以每次只差一點點，不會一整片忽然換掉
	int32 Rows = G.bSkyFull ? 6 * N : FMath::DivideAndRoundUp(6 * N, 8 * FMath::Clamp(CVarSkyFrames.GetValueOnRenderThread(), 1, 512)) * 8;
	if (const float Sec = CVarSkySec.GetValueOnRenderThread(); Sec > 0.f && !G.bSkyFull && !G.In.bDisturb) Rows = PacedRows(G.SkyOwe, View, Sec, 6 * N, Rows);
	if (G.bSkyFull) G.SkyRow = 0;
	FAzrCloudCS::FPermutationDomain Perm; Perm.Set<FAzrCloudCS::FCube>(true); Perm.Set<FAzrCloudDisturbDim>(G.In.bDisturb); Perm.Set<FAzrCloudFlowDim>(C.FlowT > 0.f);
	const TShaderMapRef<FAzrCloudCS> CS(Map, Perm);
	for (int32 Left = Rows; Left > 0;)
	{
		const int32 Face = G.SkyRow / N, Y0 = G.SkyRow % N, Num = FMath::Min3(Left, N - Y0, FMath::Max(N / 4, 8));
		FAzrCloudCS::FParameters* X = GB.AllocParameters<FAzrCloudCS::FParameters>();
		FillLight(GB, X, C, Tau, Mid, true);
		if (CVarUnderSky.GetValueOnRenderThread() > 0) FillUnder(X, 1.0e9, View.ViewMatrices.GetViewOrigin().Z * 0.01);      // 高度給很大＝白天那份不扣（白天的海導演說好，不動）
		X->OutCloud = GB.CreateUAV(Tex[Face]); X->TileMin = FUintVector2(0, Y0); X->TileMax = FUintVector2(N, Y0 + Num); X->ViewMin = FIntPoint::ZeroValue; X->Sparse = X->Parity = 0; X->SparseList = nullptr; X->SparseArgs = nullptr; X->Stride = 1; X->Offset = FUintVector2(0, 0); X->StepK = 1.f;
		X->CubeFace = Face; X->CubeSize = float(N); X->CubeCam = FVector3f(Pos + View.ViewMatrices.GetPreViewTranslation()); X->CubeAP = GB.RegisterExternalTexture(Scene->RealTimeReflectionCaptureCamera360APLutTexture);
		if (CVarSkyCoarse.GetValueOnRenderThread() > 0) { X->StopT = .05f; X->LightTau = FMath::Max(X->LightTau, .8f); X->StepK = 1.5f; X->Detail = 0.f; X->Fast = FMath::Max(X->Fast, 2.f); }
		const FIntVector Groups = FComputeShaderUtils::GetGroupCount(FIntPoint(N, Num), 8);
		if (Job && Left == Num) { Job->X = X; Job->CS = CS; Job->Groups = Groups; }
		else FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("SkyFace %d y%d", Face, Y0), CS, X, Groups);
		Left -= Num; G.SkyRow = (G.SkyRow + Num) % (6 * N);
	}
	G.bSkyFull = false;

	const auto& Cap = Scene->RealTimeSlicedReflectionCapture;
	if (Cap.FirstFrameState != FScene::FRealTimeSlicedReflectionCapture::EFirstFrameState::BEYOND_FIRST_FRAME || Cap.State != 1) return;
	static const auto* PerFrame = IConsoleManager::Get().FindTConsoleVariableDataInt(TEXT("r.SkyLight.RealTimeReflectionCapture.TimeSlice.SkyCloudCubeFacePerFrame"));
	const int32 A = FMath::Clamp(Cap.StateSubStep, 0, 5), B = FMath::Min(A + FMath::Clamp(PerFrame ? PerFrame->GetValueOnRenderThread() : 2, 1, 6), 6);
	for (int32 Face = A; Face < B; Face++)
	{
		FAzrCloudComposePS::FParameters* Y = GB.AllocParameters<FAzrCloudComposePS::FParameters>();
		Y->View = C.View; Y->CloudTex = Tex[Face]; Y->ViewMin = FIntPoint::ZeroValue; Y->Cube = 1.f; Y->AirThin = 1.f; Y->DistTex = Y->SceneDepth = GSystemTextures.GetBlackDummy(GB); Y->CloudVeil = 1.f; Y->FarNight = 0.f; Y->RingAS = Y->RingBS = Y->DistTex; Y->RingSmp = C.Smp; Y->RingV = FVector4f(0.f, 0.f, 0.f, 1.f); Y->RingTop = FVector2f::ZeroVector; for (int32 K = 0; K < 15; K++) Y->UnderK[K] = FVector4f(0.f, 0.f, 0.f, 0.f); Y->UnderL = FVector3f(0.f, 0.f, 1.f); Y->UnderLit[0] = Y->UnderLit[1] = FVector4f(1.f, 1.f, 1.f, 1.f); Y->UnderScat = FVector2f(0.f, 1.f); Y->AirR = FVector3f(1.f, 1.f, 1.f); Y->AirM = FVector4f(0.f, 0.f, 0.f, 0.f); Y->CamZ = 0.f; Y->AirTex = GSystemTextures.GetVolumetricBlackDummy(GB); Y->AirSmp = C.Smp; Y->AirSize = FVector2f::ZeroVector; Y->RenderTargets[0] = FRenderTargetBinding(Sky, ERenderTargetLoadAction::ELoad, 0, Face);
		FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("SkyFace %d Compose", Face), TShaderMapRef<FAzrCloudComposePS>(Map), Y, FIntRect(0, 0, N, N), TStaticBlendState<CW_RGB, BO_Add, BF_One, BF_SourceAlpha>::GetRHI());
	}
}

// 每個步驟都要的：雲形、鏡頭、太陽、推開雲的事件。傳回鏡頭在雲的座標（東、北）
FVector2D FillCommon(FAzrCloudCommon& C, const FVector& Cam, const TUniformBufferRef<FViewUniformShaderParameters>& ViewUB)
{
	C.FlowT = 0.f;      // 結構不會自己歸零：殘值大於 0 會選到雲變形的著色器，卻沒有 FlowTex，隨機閃退（ROG 12-27 02:25）
	C.VolS = G.Tex[0]; C.VolV = G.Tex[1]; C.VolG0 = G.Tex[2]; C.VolG1 = G.Tex[3]; C.Shape = G.Tex[4]; C.VolHi = G.Tex[5]; const bool bHi2 = G.Tex[7] && G.Tex[7]->GetReferencedTexture(); C.VolHi2 = bHi2 ? G.Tex[7] : G.Tex[5];
	C.Smp = C.HiSmp = TStaticSamplerState<SF_Trilinear, AM_Wrap, AM_Wrap, AM_Wrap>::GetRHI();
	const FVector2D At(Cam.Y - G.In.WindM.Y, Cam.X - G.In.WindM.X);      // 東、北
	C.CamM = FVector3f(FVector(At.X, At.Y, Cam.Z));
	C.SunDir = G.In.SunDir; C.FarNight = G.In.FarNight;
	C.HighOn = bHi2 ? G.In.High : FMath::Min(G.In.High, 1.f);
	C.DisA0 = G.In.DisA[0]; C.DisB0 = G.In.DisB[0]; C.DisA1 = G.In.DisA[1]; C.DisB1 = G.In.DisB[1]; C.DisFireAt = G.In.DisFireAt; C.DisFire = G.In.DisFire; C.LampN = G.In.LampN; for (int32 I = 0; I < 4; I++) { C.LampAt[I] = G.In.LampAt[I]; C.Lamp[I] = G.In.Lamp[I]; }
	C.View = ViewUB;
	C.BlueNoise = CreateUniformBufferImmediate(GetBlueNoiseGlobalParameters(), EUniformBufferUsage::UniformBuffer_SingleDraw);
	C.AuxSmp = C.Smp; return At;
}

// 畫海以前：把上一格的雲照鏡頭的移動對到這一格，海的材質讀到 1 就不算浪和倒影
//   只在有把握時給 1：這一格剛轉進畫面的、離雲很近（移動看得出來）的、機身反光用的擷取、核彈推開雲、火球和爆炸燈亮著時都給 0，海照常畫
class FAzrCloudHideExtension : public FSceneViewExtensionBase
{
public:
	const FSceneView* Seen = nullptr;
	FAzrCloudHideExtension(const FAutoRegister& R) : FSceneViewExtensionBase(R) {}
	virtual void SetupViewFamily(FSceneViewFamily&) override {}
	virtual void SetupView(FSceneViewFamily&, FSceneView&) override {}
	virtual void BeginRenderViewFamily(FSceneViewFamily&) override {}
	virtual void PreRenderView_RenderThread(FRDGBuilder&, FSceneView& V) override { Seen = &V; }
	virtual void PreRenderBasePass_RenderThread(FRDGBuilder& GB, bool) override
	{
		const FSceneView* V = Seen; Seen = nullptr; if (!V || !G.Hide) return;
		FRDGTextureRef To = RegisterExternalTexture(GB, G.Hide, TEXT("Azr.CloudHideRT"));
		const bool bOk = G.In.bOn && CVarHide.GetValueOnRenderThread() > 0 && !V->bIsSceneCapture && !V->bIsReflectionCapture && !V->bCameraCut && G.Low && GFrameNumberRenderThread - G.LowFrame <= 1
			&& !G.In.bDisturb && G.In.LampN <= 0 && G.In.DisFire.X <= 0.f && V->Family && V->Family->EngineShowFlags.Cloud;
		if (!bOk)
		{
			if (!G.bHideClear) { AddClearRenderTargetPass(GB, To, FLinearColor::Black); G.bHideClear = true; }
			GB.UseExternalAccessMode(To, ERHIAccess::SRVMask); return;
		}
		G.bHideClear = false;
		RDG_EVENT_SCOPE_STAT(GB, AzrCloudHide, "AzrCloudHide");
		const FIntPoint N = To->Desc.Extent; FRDGTextureRef Out = GB.CreateTexture(FRDGTextureDesc::Create2D(N, To->Desc.Format, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudHide"));
		FAzrCloudHideCS::FParameters* X = GB.AllocParameters<FAzrCloudHideCS::FParameters>();
		X->View = static_cast<const FViewInfo*>(V)->ViewUniformBuffer; X->LowTex = GB.RegisterExternalTexture(G.Low); X->OutHide = GB.CreateUAV(Out); X->LowSize = X->LowTex->Desc.Extent; X->HideSize = N;
		X->MoveCm = FVector3f(V->ViewMatrices.GetViewOrigin() - G.LastCam);
		FAzrCloudHideCS::FPermutationDomain Perm; Perm.Set<FAzrCloudHideCS::FMove>(true); const TShaderMapRef<FAzrCloudHideCS> CS(GetGlobalShaderMap(GMaxRHIFeatureLevel), Perm);
		ClearUnusedGraphResources(CS, X); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("HideMove"), CS, X, FComputeShaderUtils::GetGroupCount(N, 8));
		AddCopyTexturePass(GB, Out, To, FRHICopyTextureInfo()); GB.UseExternalAccessMode(To, ERHIAccess::SRVMask);
	}
};
TSharedPtr<FAzrCloudHideExtension, ESPMode::ThreadSafe> GHide;

// 天空顏色表重算（AzrSkyView.usf）。式子同 ue/Shaders/AzrFlatSky.ush 的 _Dip、_K、_Alt、_Dir，改了要一起改（flat_world_check.py 會比對）
//   只換主畫面讀的那一張；天空拍攝（海面倒影、天光）是引擎另外一張，太陽還是打光的方向，所以打在東西上的光不會跟著鏡頭高度變
double FlatSkyDip(double H) { constexpr double R = 6360000.0; H = FMath::Max(H, 0.0); return FMath::Atan(FMath::Sqrt(H * (2.0 * R + H)) / R); }
double FlatSkyK(double SunZ) { const double X = FMath::Clamp((SunZ - 0.0872) / (0.2588 - 0.0872), 0.0, 1.0); return 1.0 - X * X * (3.0 - 2.0 * X); }
double FlatSkyAlt(double H, double K) { H = FMath::Max(H, 0.0); return H / (1.0 + K * H / 8860.0); }
FVector3f FlatSkyLight(const FVector& L, double H, double Alt, double K)      // 太陽放低：天空球在 L 這個方向讀到的那一格，就是表裡太陽的位置。少放低 400 ft 那 0.3 度：兩張認可的日落就是那樣拍的，400 ft 的天空才和它們相同；光暈中心只比圓盤高 0.3 度，圓盤半徑 0.8 度，看不出來
{
	const double E = FMath::Asin(FMath::Clamp(L.Z, -1.0, 1.0)), Fd = FMath::Clamp(1.0 - FMath::Max(E, 0.0) / 0.70, 0.0, 1.0), Q = E - K * FMath::Max(FlatSkyDip(H) - 0.0009, 0.0) * Fd * Fd, Hp = UE_DOUBLE_HALF_PI;
	const double Keep = K * FMath::Max(FMath::Min(FlatSkyDip(H), FlatSkyDip(122.0)) - 0.0009, 0.0) * Fd * Fd, A = Hp - (Hp - Q) * (Hp + FlatSkyDip(Alt)) / (Hp + FlatSkyDip(H)) + Keep; const FVector2D F = FVector2D(L.X, L.Y).GetSafeNormal();
	return FVector3f(F.X * FMath::Cos(A), F.Y * FMath::Cos(A), FMath::Sin(A));
}
class FAzrFlatSkyExtension : public FSceneViewExtensionBase
{
public:
	TArray<const FSceneView*, TInlineAllocator<2>> Seen;
	FAzrFlatSkyExtension(const FAutoRegister& R) : FSceneViewExtensionBase(R) {}
	virtual void SetupViewFamily(FSceneViewFamily&) override {}
	virtual void SetupView(FSceneViewFamily&, FSceneView&) override {}
	virtual void BeginRenderViewFamily(FSceneViewFamily&) override {}
	virtual void PreRenderViewFamily_RenderThread(FRDGBuilder&, FSceneViewFamily&) override { Seen.Reset(); }
	virtual void PreRenderView_RenderThread(FRDGBuilder&, FSceneView& V) override { Seen.Add(&V); }
	virtual void PreRenderBasePass_RenderThread(FRDGBuilder& GB, bool) override
	{
		for (const FSceneView* V : Seen) Draw(GB, *static_cast<const FViewInfo*>(V));
		Seen.Reset();
	}
	static void Draw(FRDGBuilder& GB, const FViewInfo& V)
	{
		FScene* const Scene = V.Family && V.Family->Scene ? V.Family->Scene->GetRenderScene() : nullptr; if (!G.In.bOn || !Scene || !Scene->HasSkyAtmosphere() || !V.SkyAtmosphereViewLutTexture || !V.CachedViewUniformShaderParameters || !V.Family->EngineShowFlags.Atmosphere) return;
		FSkyAtmosphereRenderSceneInfo& Sky = *Scene->GetSkyAtmosphereSceneInfo(); const FAtmosphereUniformShaderParameters* A = Sky.GetAtmosphereShaderParameters(); const FViewUniformShaderParameters& U = *V.CachedViewUniformShaderParameters;
		const double R = A->BottomRadiusKm, H = FMath::Max((double(U.SkyPlanetTranslatedWorldCenterAndViewHeight.W) * 1.0e-5 - R) * 1000.0, 0.0), K = FlatSkyK(U.AtmosphereLightDirection[0].Z);
		if (K <= 0.0 || !Sky.GetTransmittanceLutTexture() || !Sky.GetMultiScatteredLuminanceLutTexture()) return;      // 白天：天空不抬、太陽不用放低，引擎那一張就是對的
		// 要排在引擎算完那張表之後、貼到畫面之前。引擎預設把它排在這裡的後面，所以要開 r.SkyAtmosphereAsyncCompute（見 GSky）
		static const auto* Async = IConsoleManager::Get().FindConsoleVariable(TEXT("r.SkyAtmosphereAsyncCompute")); static bool bSaid = false;
		if (Async && Async->GetInt() == 0) { if (!bSaid) { bSaid = true; UE_LOG(LogTemp, Error, TEXT("[AzrFlatSky] r.SkyAtmosphereAsyncCompute 是 0：天空顏色表沒有重算，日落時太陽和光暈會分開")); } return; }
		static const auto* Smin = IConsoleManager::Get().FindTConsoleVariableDataFloat(TEXT("r.SkyAtmosphere.FastSkyLUT.SampleCountMin")); static const auto* Smax = IConsoleManager::Get().FindTConsoleVariableDataFloat(TEXT("r.SkyAtmosphere.FastSkyLUT.SampleCountMax")); static const auto* Skm = IConsoleManager::Get().FindTConsoleVariableDataFloat(TEXT("r.SkyAtmosphere.FastSkyLUT.DistanceToSampleCountMax"));
		const double Alt = FlatSkyAlt(H, K); FRDGTextureRef Out = GB.RegisterExternalTexture(V.SkyAtmosphereViewLutTexture); const FIntPoint N = Out->Desc.Extent; const auto Rgb = [](const FLinearColor& C) { return FVector3f(C.R, C.G, C.B); };
		FAzrSkyViewCS::FParameters* X = GB.AllocParameters<FAzrSkyViewCS::FParameters>();
		X->View = V.ViewUniformBuffer; X->OutSky = GB.CreateUAV(Out); X->TransTex = GB.RegisterExternalTexture(Sky.GetTransmittanceLutTexture()); X->MultiTex = GB.RegisterExternalTexture(Sky.GetMultiScatteredLuminanceLutTexture()); X->Smp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI();
		X->SkySize = FVector4f(N.X, N.Y, 1.f / N.X, 1.f / N.Y); X->Air = FVector4f(float(R), A->TopRadiusKm, float(R + FMath::Max(Alt, 2.0) * 0.001), A->MiePhaseG); X->Dens = FVector4f(A->RayleighDensityExpScale, A->MieDensityExpScale, A->AbsorptionDensity0LayerWidth, 0.f);
		X->Ozo = FVector4f(A->AbsorptionDensity0LinearTerm, A->AbsorptionDensity0ConstantTerm, A->AbsorptionDensity1LinearTerm, A->AbsorptionDensity1ConstantTerm); X->RayS = Rgb(A->RayleighScattering); X->MieS = Rgb(A->MieScattering); X->MieE = Rgb(A->MieExtinction); X->OzoE = Rgb(A->AbsorptionExtinction);
		const float Lo = Smin ? Smin->GetValueOnRenderThread() : 4.f, Hi = FMath::Max(Smax ? Smax->GetValueOnRenderThread() : 32.f, Lo + 1.f); X->Steps = FVector3f(Lo, Hi, 1.f / FMath::Max(Skm ? Skm->GetValueOnRenderThread() : 150.f, .001f));
		const auto L = [&](int32 I) { const FVector4f D = U.AtmosphereLightDirection[I]; return FlatSkyLight(FVector(D.X, D.Y, D.Z), H, Alt, K); }; X->Sun0 = L(0); X->Sun1 = L(1); X->Fac = Rgb(Sky.GetSkyAtmosphereSceneProxy().GetSkyAndAerialPerspectiveLuminanceFactor());
		const TShaderMapRef<FAzrSkyViewCS> CS(V.ShaderMap); ClearUnusedGraphResources(CS, X); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("AzrFlatSky"), CS, X, FComputeShaderUtils::GetGroupCount(N, 8));
	}
};
TSharedPtr<FAzrFlatSkyExtension, ESPMode::ThreadSafe> GSky;

// 海平線那圈雲（azr.CloudRing）。從鏡頭所在的地方畫一整圈，8192 × 512 格，每格只畫一小條，約兩秒換一份，新舊兩份慢慢混過去。
//   鏡頭、太陽都沒動就不畫。每一格存雲有多遠，鏡頭離開中心時照那個距離修正方向，所以不會跟著鏡頭跑
constexpr int32 kRingW = 8192, kRingH = 512, kRingStrip = 64;      // kRingH 和 AzrCloudPass.usf 的 AZRP_RINGH、kRingW 和 AZRP_RINGK 要一起改
constexpr float kRingStep = 0.03f * PI / 180.f;      // 一列幾弧度：1080p、視角 72 度時一個像素約 .037 度
constexpr float kRingMixSec = .8f;      // 新舊兩份幾秒混過去。混得越久，舊的那份離鏡頭越遠【提案】
constexpr float kRingTopM = 5308.f;      // 低雲最高到哪裡（AZRV_Z0 + AZRV_H）
FVector4f RingShape(float Km) { return FVector4f(Km * 1000.f, Km * 920.f, FMath::Max(CVarRingFarKm.GetValueOnRenderThread(), Km + 10.f) * 1000.f, kRingStep); }

void RenderRing(FRDGBuilder& GB, FGlobalShaderMap* Map, const FSceneView& View, FAzrCloudCommon C, FRDGTextureRef const (&Tau)[2], FRDGTextureRef Mid)
{
	const FVector2f Km(FMath::Clamp(CVarRingKm.GetValueOnRenderThread(), 20.f, 150.f), CVarRingFarKm.GetValueOnRenderThread()); const FVector Cam(C.CamM);
	if (Km != G.RingKm) { G.RingKm = Km; G.bRingFull = true; }
	FRDGTextureRef Tex[3], Dist[3], Soft[3];
	for (int32 I = 0; I < 3; I++)
	{
		auto& R = G.Ring[I];
		if (!R.Tex)
		{
			Tex[I] = GB.CreateTexture(FRDGTextureDesc::Create2D(FIntPoint(kRingW, kRingH), PF_FloatRGBA, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudRing")); R.Tex = GB.ConvertToExternalTexture(Tex[I]);
			Dist[I] = GB.CreateTexture(FRDGTextureDesc::Create2D(FIntPoint(kRingW, kRingH), PF_R16F, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudRingDist")); R.Dist = GB.ConvertToExternalTexture(Dist[I]); G.bRingFull = true;
			Soft[I] = GB.CreateTexture(FRDGTextureDesc::Create2D(FIntPoint(256, 128), PF_FloatRGBA, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudRingSoft")); R.Soft = GB.ConvertToExternalTexture(Soft[I]);
			AddClearUAVPass(GB, GB.CreateUAV(Soft[I]), FVector4f(0.f, 0.f, 0.f, 1.f)); AddClearUAVPass(GB, GB.CreateUAV(Tex[I]), FVector4f(0.f, 0.f, 0.f, 1.f)); AddClearUAVPass(GB, GB.CreateUAV(Dist[I]), FVector4f(0.f, 0.f, 0.f, 0.f));
		}
		else { Tex[I] = GB.RegisterExternalTexture(R.Tex); Dist[I] = GB.RegisterExternalTexture(R.Dist); Soft[I] = GB.RegisterExternalTexture(R.Soft); }
	}
	constexpr int32 Total = kRingW / kRingStrip; const auto Turn = [](const FVector3f& A, const FVector3f& B) { return FMath::RadiansToDegrees(FMath::Acos(FMath::Clamp(FVector3f::DotProduct(A, B), -1.f, 1.f))); };
	if ((Cam - G.Ring[1].At).Size() > 6000.0 || Turn(G.RingSun, G.In.SunDir) > 1.f) G.bRingFull = true;      // 換位置、跳時間：整圈重畫
	const float World = View.Family->Time.GetDeltaWorldTimeSeconds(), Dt = FMath::Clamp(World > 0.f ? World : View.Family->Time.GetDeltaRealTimeSeconds(), 0.f, .1f), Step = Dt / FMath::Max(CVarRingSec.GetValueOnRenderThread(), .2f);
	// 一份從開始畫到換掉要好幾秒，爬升時鏡頭早就不在原地。所以畫在「用到一半時鏡頭會在的地方」，不多花時間；猜錯（突然轉彎）也不會比畫在原地差多少
	const float Real = World > 0.f ? World : View.Family->Time.GetDeltaRealTimeSeconds(), Sec = FMath::Max(CVarRingSec.GetValueOnRenderThread(), .2f);
	if (Real > 1e-4f) { const FVector V = (Cam - G.RingLast) / Real; G.RingVel = V.Size() > 1500.0 ? FVector::ZeroVector : FMath::Lerp(G.RingVel, V, double(FMath::Min(Real / .3f, 1.f))); G.RingLast = Cam; }
	const bool bFull = G.bRingFull; const int32 Into = bFull ? 1 : 2; int32 From = 0, To = 0;
	if (bFull) { To = Total; G.RingMix = 1.f; G.RingStrip = -1; G.RingOwe = 0.f; G.bRingFull = false; UE_LOG(LogTemp, Display, TEXT("[AzrCloudPass] 海平線那圈雲整份重畫：中心 %s m、交接 %.0f km"), *Cam.ToString(), Km.X); }
	else
	{
		G.RingMix = FMath::Min(G.RingMix + Dt / kRingMixSec, 1.f);
		if (G.RingStrip < 0 && G.RingMix >= 1.f && ((Cam - G.Ring[1].At).Size() > 200.0 || Turn(G.RingSun, G.In.SunDir) > .02f || C.FlowT > 0.f || G.In.bDisturb)) { G.RingStrip = 0; G.RingOwe = 0.f; }
		if (G.RingStrip >= 0) { G.RingOwe += Step * Total; From = G.RingStrip; To = FMath::Min(From + FMath::FloorToInt(G.RingOwe), Total); G.RingOwe -= To - From; }
	}
	auto& R = G.Ring[Into];
	if (bFull || (To > From && From == 0)) { R.At = bFull ? Cam : Cam + (G.RingVel * (1.5f * Sec + kRingMixSec)).GetClampedToMaxSize(2500.0); R.At.Z = FMath::Max(R.At.Z, FMath::Min(Cam.Z, 100.0)); R.Top = FMath::Atan2(FMath::Max(kRingTopM - float(FMath::Min(Cam.Z, R.At.Z)), 0.f) + 600.f, Km.X * 920.f); G.RingSun = G.In.SunDir; }
	if (To > From)
	{
		RDG_EVENT_SCOPE_STAT(GB, AzrCloudRing, "AzrCloudRing");
		FAzrCloudCS::FPermutationDomain Perm; Perm.Set<FAzrCloudCS::FRing>(true); Perm.Set<FAzrCloudDisturbDim>(G.In.bDisturb); Perm.Set<FAzrCloudFlowDim>(C.FlowT > 0.f); const TShaderMapRef<FAzrCloudCS> CS(Map, Perm);
		C.CamM = FVector3f(R.At); C.DisFire = FVector3f::ZeroVector; C.LampN = 0;      // 火光、爆炸燈一閃就過去，不存進圈
		FRDGTextureUAVRef A = GB.CreateUAV(Tex[Into], ERDGUnorderedAccessViewFlags::SkipBarrier), B = GB.CreateUAV(Dist[Into], ERDGUnorderedAccessViewFlags::SkipBarrier); const int32 Each = bFull ? 1 : To - From;      // 整份重畫也一條一條送，一次送太長顯示卡會逾時
		for (int32 T = From; T < To; T += Each)
		{
			FAzrCloudCS::FParameters* X = GB.AllocParameters<FAzrCloudCS::FParameters>(); FillLight(GB, X, C, Tau, Mid, false);
			X->OutCloud = A; X->OutDist = B; X->TileMin = FUintVector2(T * kRingStrip, 0); X->TileMax = FUintVector2((T + Each) * kRingStrip, kRingH); X->ViewMin = FIntPoint::ZeroValue; X->Sparse = X->Parity = 0; X->SparseList = nullptr; X->SparseArgs = nullptr; X->Stride = 1; X->Offset = FUintVector2(0, 0); X->StepK = 1.f;
			X->PlanePos.W = 0.f; X->RingM = RingShape(Km.X); X->RingTop = R.Top; X->RingCam = FVector3f(FVector(R.At.Y + G.In.WindM.X, R.At.X + G.In.WindM.Y, R.At.Z) * 100.0 + View.ViewMatrices.GetPreViewTranslation());
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("Ring %d +%d", T, Each), CS, X, FComputeShaderUtils::GetGroupCount(FIntPoint(Each * kRingStrip, kRingH), 8));
		}
	}
	if (To > From && To >= Total)
	{
		// 整圈畫完：做一份平均的樣子
		FRDGTextureRef Small = GB.CreateTexture(Soft[Into]->Desc, TEXT("Azr.CloudRingSmall")); const TShaderMapRef<FAzrCloudRingSoftCS> CS(Map);
		for (int32 I = 0; I < 2; I++)
		{
			FAzrCloudRingSoftCS::FParameters* X = GB.AllocParameters<FAzrCloudRingSoftCS::FParameters>(); X->SoftIn = I ? Small : Tex[Into]; X->OutSoft = GB.CreateUAV(I ? Soft[Into] : Small); X->SoftWide = float(I); { const float Hv = FMath::Clamp((float(R.At.Z) - 3000.f) / 5000.f, 0.f, 1.f); X->SoftK = FVector2f(1.f - .75f * Hv, 1.f - .5f * Hv); } X->SoftSmp = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Clamp, AM_Clamp>::GetRHI();
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("RingSoft %d", I), CS, X, FComputeShaderUtils::GetGroupCount(FIntPoint(256, 128), 8));
		}
	}
	if (!bFull && G.RingStrip >= 0) { G.RingStrip = To; if (To >= Total) { Swap(G.Ring[0], G.Ring[1]); Swap(G.Ring[1], G.Ring[2]); G.RingMix = 0.f; G.RingStrip = -1; } }      // 畫完：這一份變上一份，新的上場
}

// 畫面那邊讀圈要的東西。沒開時給空圖、交接距離 0，CloudCS 整段跳過
void FillRing(FRDGBuilder& GB, FAzrCloudCS::FParameters* X, const FVector3f& CamM, bool bOn)
{
	FRDGTextureRef const None = GSystemTextures.GetBlackDummy(GB); X->RingM = bOn ? RingShape(G.RingKm.X) : FVector4f(0, 0, 0, 0); X->RingMix = G.RingMix; X->RingSmp = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Clamp, AM_Clamp>::GetRHI();
	const auto Off = [&CamM](const FState::FRing& R) { return FVector4f(FVector3f(FVector(CamM) - R.At), R.Top); };
	X->RingA = bOn ? GB.RegisterExternalTexture(G.Ring[0].Tex) : None; X->RingAD = bOn ? GB.RegisterExternalTexture(G.Ring[0].Dist) : None; X->RingAO = Off(G.Ring[0]);
	X->RingAS = bOn ? GB.RegisterExternalTexture(G.Ring[0].Soft) : None; X->RingBS = bOn ? GB.RegisterExternalTexture(G.Ring[1].Soft) : None;
	X->RingB = bOn ? GB.RegisterExternalTexture(G.Ring[1].Tex) : None; X->RingBD = bOn ? GB.RegisterExternalTexture(G.Ring[1].Dist) : None; X->RingBO = Off(G.Ring[1]);
}

// 雲不套抗鋸齒（azr.CloudPass.NoAA）：景深之後、TSR 之前記住這一格的畫面，TSR 之後把雲的部分換回來。三張都只在同一格裡用，不留到下一格
struct FNoAa { FRDGTextureRef Cloud = nullptr, Raw = nullptr, Fx = nullptr, Depth = nullptr, GBufB = nullptr; const FSceneView* View = nullptr; FIntRect Rect; uint32 Frame = 0; FRDGTextureRef Nuke = nullptr; } GNoAaNow;
class FAzrCloudNoAaExtension : public FSceneViewExtensionBase
{
public:
	FAzrCloudNoAaExtension(const FAutoRegister& R) : FSceneViewExtensionBase(R) {}
	virtual void SetupViewFamily(FSceneViewFamily&) override {}
	virtual void SetupView(FSceneViewFamily&, FSceneView&) override {}
	virtual void BeginRenderViewFamily(FSceneViewFamily&) override {}
	static bool Ready(const FSceneView& V) { return GNoAaNow.Cloud && GNoAaNow.View == &V && GNoAaNow.Frame == GFrameNumberRenderThread; }
	virtual void SubscribeToPostProcessingPass(EPostProcessingPass Pass, const FSceneView& V, FPostProcessingPassDelegateArray& Out, bool) override
	{
		if (CVarNoAA.GetValueOnRenderThread() <= 0 || !Ready(V)) return;
		if (Pass == EPostProcessingPass::AfterDOF) Out.Add(FPostProcessingPassDelegate::CreateLambda([](FRDGBuilder& GB, const FSceneView& V, const FPostProcessMaterialInputs& In)
		{
			const FScreenPassTexture Color(In.GetInput(EPostProcessMaterialInput::SceneColor)), Fx(In.GetInput(EPostProcessMaterialInput::SeparateTranslucency));
			GNoAaNow.Raw = Color.Texture; GNoAaNow.Fx = Fx.IsValid() ? Fx.Texture : nullptr; return In.ReturnUntouchedSceneColorForPostProcessing(GB);
		}));
		else if (Pass == EPostProcessingPass::MotionBlur) Out.Add(FPostProcessingPassDelegate::CreateLambda([](FRDGBuilder& GB, const FSceneView& V, const FPostProcessMaterialInputs& In)
		{
			const FScreenPassTexture Aa(In.GetInput(EPostProcessMaterialInput::SceneColor));
			if (!Ready(V) || !GNoAaNow.Raw || !Aa.IsValid()) return In.ReturnUntouchedSceneColorForPostProcessing(GB);
			RDG_EVENT_SCOPE_STAT(GB, AzrCloud, "AzrCloud");
			FRDGTextureDesc D = Aa.Texture->Desc; D.Flags |= TexCreate_RenderTargetable | TexCreate_ShaderResource; D.NumMips = 1; D.ArraySize = 1; D.Dimension = ETextureDimension::Texture2D; D.Format = PF_FloatRGBA;      // TSR 給的是 R11G11B10：藍色只有 5 位尾數，一階差 1.5～3%，它自己寫的時候有加抖動；這裡直接寫會讓平滑的雲面出現一塊塊色階（12-27 ROG 911 m）
			FScreenPassRenderTarget To = In.OverrideOutput.IsValid() ? In.OverrideOutput : FScreenPassRenderTarget(GB.CreateTexture(D, TEXT("Azr.CloudNoAA")), Aa.ViewRect, ERenderTargetLoadAction::ENoAction);
			FAzrCloudNoAaPS::FParameters* X = GB.AllocParameters<FAzrCloudNoAaPS::FParameters>(); const FIntPoint E = GNoAaNow.Raw->Desc.Extent; const FIntRect R = GNoAaNow.Rect;
			X->View = static_cast<const FViewInfo&>(V).ViewUniformBuffer; X->AaTex = Aa.Texture; X->RawTex = GNoAaNow.Raw; X->CloudTex = GNoAaNow.Cloud; X->SceneDepth = GNoAaNow.Depth; X->SeaOn = GNoAaNow.GBufB ? 1.f : 0.f; X->GBufB = GNoAaNow.GBufB ? GNoAaNow.GBufB : GSystemTextures.GetBlackDummy(GB); X->FxOn = GNoAaNow.Fx && GNoAaNow.Fx->Desc.Extent == E ? 1.f : 0.f; X->FxTex = X->FxOn > 0.f ? GNoAaNow.Fx : GSystemTextures.GetBlackDummy(GB); X->NukeOn = GNoAaNow.Nuke ? 1.f : 0.f; X->NukeTex = GNoAaNow.Nuke ? GNoAaNow.Nuke : GSystemTextures.GetBlackDummy(GB);
			X->AaSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI(); X->ViewMin = R.Min; X->ViewDim = FVector2f(R.Size()); X->AaMin = Aa.ViewRect.Min; X->AaDim = FVector2f(Aa.ViewRect.Size()); X->RawUv = FVector4f(1.f / E.X, 1.f / E.Y, (R.Max.X - .5f) / E.X, (R.Max.Y - .5f) / E.Y);
			X->RenderTargets[0] = To.GetRenderTargetBinding();
			FPixelShaderUtils::AddFullscreenPass(GB, GetGlobalShaderMap(GMaxRHIFeatureLevel), RDG_EVENT_NAME("CloudNoAA"), TShaderMapRef<FAzrCloudNoAaPS>(GetGlobalShaderMap(GMaxRHIFeatureLevel)), X, To.ViewRect);
			return FScreenPassTexture(To);
		}));
	}
};
TSharedPtr<FAzrCloudNoAaExtension, ESPMode::ThreadSafe> GNoAa;
void EarlyCloud(FRDGBuilder& GB, const FViewInfo& V, FRDGTextureRef Depth);

// 雲往哪邊動（VelocityCS）要寫進引擎的移動圖，TSR 才知道雲在動。引擎只有畫面上有會動的不透明東西時才產生那張圖；
//   只看天空、飛機不在畫面裡時沒有，雲的移動就沒地方寫，TSR 把整片雲當成不動，一飛就拖糊（12-27 雲端 Unreal 平飛查到）。
//   所以沒有的時候先清成 0（＝只有鏡頭在動），要在引擎重建場景貼圖清單以前做，後面的 TSR 才讀得到
class FAzrCloudVelocityExtension : public FSceneViewExtensionBase
{
public:
	FAzrCloudVelocityExtension(const FAutoRegister& R) : FSceneViewExtensionBase(R) {}
	virtual void SetupViewFamily(FSceneViewFamily&) override {}
	virtual void SetupView(FSceneViewFamily&, FSceneView&) override {}
	virtual void BeginRenderViewFamily(FSceneViewFamily&) override {}
	virtual void PostRenderBasePassDeferred_RenderThread(FRDGBuilder& GB, FSceneView& V, const FRenderTargetBindingSlots&, TRDGUniformBufferRef<FSceneTextureUniformParameters>) override
	{
		if (!G.In.bOn || V.bIsSceneCapture || V.bIsReflectionCapture || !V.bIsViewInfo) return;
		const FSceneTextures* T = static_cast<const FViewInfo&>(V).GetSceneTexturesChecked();
		if (T) EarlyCloud(GB, static_cast<const FViewInfo&>(V), T->Depth.Target);
		if (T && CVarVelocity.GetValueOnRenderThread() > 0 && T->Velocity && !T->Velocity->HasBeenProduced()) AddClearRenderTargetPass(GB, T->Velocity, FLinearColor::Transparent);
	}
};
TSharedPtr<FAzrCloudVelocityExtension, ESPMode::ThreadSafe> GVel;

// 導演 12-27 16:57：「海面不必每個點都算，只要算1/4或1/2就好　隔著點算，中間用過渡」；17:02：「記得要交錯　例如第一排 010101　第二排要101010」。算幾分之幾由 AzrOceanActor 設在海的材質上，這裡只補過渡
TAutoConsoleVariable<int32> CVarOceanRate(TEXT("azr.OceanRate"), 2, TEXT("海面每幾點算一次（預設 2，導演 12-27 17:06：「海1/4」）：0＝每點都算；1＝算一半（1/2）；2＝算四分之一（1/4）；算的點一排排交錯。中間用過渡補（azr.OceanRateSoft）。顯示卡不支援就照舊每點算"), ECVF_RenderThreadSafe);
TAutoConsoleVariable<int32> CVarOceanRateSoft(TEXT("azr.OceanRateSoft"), 1, TEXT("azr.OceanRate 開著時：1＝中間補過渡，0＝不補（只給對照用，會看到一格一格）"), ECVF_RenderThreadSafe);
TRefCountPtr<IPooledRenderTarget> GSeaHist; uint32 GSeaHistFrame = 0; float GSeaHistExp = 1.f; FIntRect GSeaHistRect; int32 GSeaHistRate = 0;      // 上一格補好的海（只給主畫面）
void SeaSoft(FRDGBuilder& GB, const FSceneView& V, FRDGTextureRef Color, FRDGTextureRef Depth)
{
	const int32 Rate = FMath::Clamp(CVarOceanRate.GetValueOnRenderThread(), 0, 2);
	if (Rate == 0 || CVarOceanRateSoft.GetValueOnRenderThread() <= 0 || !GRHISupportsPipelineVariableRateShading || V.bIsSceneCapture || !V.bIsViewInfo) { if (!V.bIsSceneCapture) GSeaHist.SafeRelease(); return; }
	const FViewInfo& VI = static_cast<const FViewInfo&>(V); const FSceneTextures* const T = VI.GetSceneTexturesChecked();
	if (!T || !T->GBufferB || !T->GBufferB->HasBeenProduced() || T->GBufferB->Desc.Extent != Color->Desc.Extent) return;
	RDG_EVENT_SCOPE_STAT(GB, AzrCloud, "AzrSeaSoft");
	const FIntRect R = VI.ViewRect; const FIntPoint E = Color->Desc.Extent;
	const bool bHist = GSeaHist && GSeaHist->GetDesc().Extent == E && GSeaHistRect == R && GSeaHistRate == Rate && GFrameNumberRenderThread - GSeaHistFrame == 1 && !VI.bCameraCut;
	const FRDGTextureDesc D = FRDGTextureDesc::Create2D(E, PF_FloatRGBA, FClearValueBinding::Transparent, TexCreate_ShaderResource | TexCreate_RenderTargetable);
	FRDGTextureRef const Black = GSystemTextures.GetBlackDummy(GB); FRDGTextureRef Moved = Black; FRDGTextureRef const Next = GB.CreateTexture(D, TEXT("Azr.SeaHist"));
	const TShaderMapRef<FAzrSeaSoftPS> PS(GetGlobalShaderMap(GMaxRHIFeatureLevel));
	auto Go = [&](int32 Pass, FRDGTextureRef Raw, FRDGTextureRef Hist, const FRenderTargetBinding& To)
	{
		FAzrSeaSoftPS::FParameters* const X = GB.AllocParameters<FAzrSeaSoftPS::FParameters>();
		X->View = VI.ViewUniformBuffer; X->RawTex = Raw; X->GBufB = T->GBufferB; X->ViewMin = R.Min; X->ViewMax = R.Max - 1; X->SeaRate = Rate; X->SeaPass = Pass;
		X->SeaHist = Hist; X->SeaDepth = Depth; X->SeaSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI();
		X->SeaHistUv = FVector4f(1.f / E.X, 1.f / E.Y, (R.Max.X - .5f) / E.X, (R.Max.Y - .5f) / E.Y); X->SeaHistOn = bHist ? 1.f : 0.f; X->SeaExp = VI.PreExposure / FMath::Max(GSeaHistExp, 1e-9f);
		X->RenderTargets[0] = To;
		FPixelShaderUtils::AddFullscreenPass(GB, GetGlobalShaderMap(GMaxRHIFeatureLevel), RDG_EVENT_NAME("SeaSoft %d", Pass), PS, X, R);
	};
	if (bHist) { Moved = GB.CreateTexture(D, TEXT("Azr.SeaMoved")); Go(0, Black, GB.RegisterExternalTexture(GSeaHist), FRenderTargetBinding(Moved, ERenderTargetLoadAction::EClear)); }
	Go(1, Color, Moved, FRenderTargetBinding(Next, ERenderTargetLoadAction::EClear));
	Go(2, Black, Next, FRenderTargetBinding(Color, ERenderTargetLoadAction::ELoad));
	GB.QueueTextureExtraction(Next, &GSeaHist); GSeaHistFrame = GFrameNumberRenderThread; GSeaHistExp = VI.PreExposure; GSeaHistRect = R; GSeaHistRate = Rate;
}

// 一格算好的雲，等著疊上去
struct FAzrCloudFrame
{
	FRDGBuilder* GB = nullptr; const FSceneView* View = nullptr; FRDGTextureRef Cloud = nullptr, Dist = nullptr, FxNow[2] = {}; FAzrCloudCommon C; FVector Cam; FVector2D Wind; FIntRect R; int32 FxSet = 0; bool bRing = false, bFxDirect = false;
};
FAzrCloudFrame GEarly;      // 提早算好的（azr.CloudPass.Async），只有同一格、同一個畫面能用

bool CanRender(const FSceneView& View)
{
	if (!G.In.bOn || View.bIsReflectionCapture || !View.Family || !View.Family->EngineShowFlags.Cloud) return false;
	for (int32 I = 0; I < 6; I++) if (!G.Tex[I] || !G.Tex[I]->GetReferencedTexture()) return false;
	// F-14 四周實景（機身反光）也是場景擷取：那裡的引擎雲跟著主畫面一起關了，所以由這裡畫。只借用主畫面算好的陽光資料，不更新、不沿用上一格
	return !View.bIsSceneCapture || (G.Aux && G.Tau[0] && G.Tau[1]);
}

// 算雲（還沒疊上去）。Fl：放在顯示卡哪一條隊伍
void Compute(FPostOpaqueRenderParameters& P, ERDGPassFlags Fl, FAzrCloudFrame& O)
{
	const FSceneView& View = reinterpret_cast<const FSceneView&>(*P.View); const bool bCap = View.bIsSceneCapture;
	FRDGBuilder& GB = *P.GraphBuilder; FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel);

	const FVector Cam = P.ViewMatrix.Inverse().GetOrigin() * 0.01;      // m
	FAzrCloudCommon C; const FVector2D At = FillCommon(C, Cam, TUniformBufferRef<FViewUniformShaderParameters>(P.ViewUniformBuffer));

	// ---- 雲形的三個大尺度的量：雲形貼圖換了才重算
	if (!bCap) for (int32 I = 0; I < 8; I++) { FRHITexture* const Now = G.Tex[I] ? G.Tex[I]->GetReferencedTexture() : nullptr; if (Now != G.RingFrom[I]) { G.RingFrom[I] = Now; if (I != 5 && I != 7) G.bRingFull = true; } }      // 換了雲：圈整份重畫。5、7＝上層雲的平面圖，縮小層一層層載進來都會換一次，不為它整份重畫（一次就頓一下），照平常 2 秒多換完
	FRHITexture* const Shape = G.Tex[0]->GetReferencedTexture(); FRHITexture* const Dens = G.Tex[1]->GetReferencedTexture();
	if (!bCap && (!G.Aux || G.AuxFrom[0] != Shape || G.AuxFrom[1] != Dens))
	{
		const FIntVector AD(FMath::Max(Shape->GetDesc().Extent.X / 2, 64), FMath::Max(Shape->GetDesc().Extent.Y / 2, 64), FMath::Max(Shape->GetDesc().Depth / 2, 8)); constexpr int32 Mips = 4;
		FRDGTextureRef Aux = GB.CreateTexture(FRDGTextureDesc::Create3D(AD, PF_R8G8B8A8, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV, Mips), TEXT("Azr.CloudAux"));
		UE_LOG(LogTemp, Display, TEXT("[AzrCloudPass] 重算雲形大尺度資料：雲形 %s、濃度 %s"), *Shape->GetDesc().Extent.ToString(), *Dens->GetDesc().Extent.ToString());
		const TShaderMapRef<FAzrCloudAuxCS> CS(Map, FAzrCloudAuxCS::FPermutationDomain());
		for (int32 M = 0; M < Mips; M++)
		{
			const FIntVector D(AD.X >> M, AD.Y >> M, AD.Z >> M);
			for (int32 Z = 0; Z < D.Z; Z += 4)
			{
				FAzrCloudAuxCS::FParameters* X = GB.AllocParameters<FAzrCloudAuxCS::FParameters>();
				X->C = C; X->OutAux = GB.CreateUAV(FRDGTextureUAVDesc(Aux, M)); X->AuxDim = FUintVector3(D.X, D.Y, D.Z); X->AuxZ = Z;
				ClearUnusedGraphResources(CS, X);
				FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("AuxCS mip%d z%d", M, Z), CS, X, FIntVector(FMath::DivideAndRoundUp(D.X, 8), FMath::DivideAndRoundUp(D.Y, 8), FMath::Min(4, D.Z - Z)));
			}
		}
		G.Aux = GB.ConvertToExternalTexture(Aux); G.AuxFrom[0] = Shape; G.AuxFrom[1] = Dens; G.Tau[0].SafeRelease(); G.Tau[1].SafeRelease(); G.Mid.SafeRelease(); G.MidDrop(); G.bSkyFull = true;
		C.Aux = Aux;
	}
	else C.Aux = GB.RegisterExternalTexture(G.Aux);
	if (!bCap && CVarFace.GetValueOnRenderThread() == 0) { G.Face.SafeRelease(); G.FaceFrom = nullptr; }
	else if (!bCap && G.FaceFrom != Shape)
	{
		const FIntVector D(FMath::Max(Shape->GetDesc().Extent.X / 4, 64), FMath::Max(Shape->GetDesc().Extent.Y / 4, 64), FMath::Max(Shape->GetDesc().Depth / 2, 8));
		FRDGTextureRef Face = GB.CreateTexture(FRDGTextureDesc::Create3D(D, PF_R8G8B8A8_SNORM, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudFace"));
		FAzrCloudAuxCS::FPermutationDomain Perm; Perm.Set<FAzrCloudAuxCS::FFace>(true); const TShaderMapRef<FAzrCloudAuxCS> CS(Map, Perm);
		FAzrCloudAuxCS::FParameters* X = GB.AllocParameters<FAzrCloudAuxCS::FParameters>(); X->C = C; X->OutAux = GB.CreateUAV(Face); X->AuxDim = FUintVector3(D.X, D.Y, D.Z); X->AuxZ = 0;
		ClearUnusedGraphResources(CS, X); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("FaceCS"), CS, X, FIntVector(FMath::DivideAndRoundUp(D.X, 8), FMath::DivideAndRoundUp(D.Y, 8), D.Z));
		G.Face = GB.ConvertToExternalTexture(Face); G.FaceFrom = Shape;
	}

	// ---- 雲隨時間變形：每格更新兩層，16 格換完一輪；變形每秒最多約 2 m，差這半秒看不出來【提案】
	if (G.In.FlowT > 0.f && (!bCap || G.Flow))
	{
		const FIntVector FD(256, 256, 32);      // 一格 340 × 340 × 144 m；最小的泡約 900 m
		const bool bNew = !G.Flow;
		FRDGTextureRef Flow = bNew ? GB.CreateTexture(FRDGTextureDesc::Create3D(FD, PF_FloatRGBA, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudFlow")) : GB.RegisterExternalTexture(G.Flow);
		if (bNew) G.Flow = GB.ConvertToExternalTexture(Flow);
		C.FlowT = G.In.FlowT;
		if (!bCap)
		{
			const TShaderMapRef<FAzrCloudFlowCS> CS(Map); const int32 Num = bNew || G.In.bFlowJump ? FD.Z : 2;
			FAzrCloudFlowCS::FParameters* X = GB.AllocParameters<FAzrCloudFlowCS::FParameters>();
			X->C = C; X->OutFlow = GB.CreateUAV(Flow); X->FlowDim = FUintVector3(FD.X, FD.Y, FD.Z); X->FlowZ = Num == FD.Z ? 0 : G.FlowZ;
			ClearUnusedGraphResources(CS, X);
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("FlowCS z%d", X->FlowZ), CS, X, FIntVector(FD.X / 8, FD.Y / 8, FMath::DivideAndRoundUp(Num, 4)));
			G.FlowZ = (G.FlowZ + Num) % FD.Z;
		}
		C.FlowTex = Flow; C.FlowSmp = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Wrap, AM_Clamp>::GetRHI();
	}
	else if (!bCap) G.Flow.SafeRelease();

	// ---- 立體陽光資料：平常每格更新幾排；第一次、光源或鏡頭突然跳很遠時整份重算
	const FIntVector Dim(FMath::Clamp(CVarLightXY.GetValueOnRenderThread(), 64, 2048), FMath::Clamp(CVarLightXY.GetValueOnRenderThread(), 64, 2048), FMath::Clamp(CVarLightZ.GetValueOnRenderThread(), 8, 128));
	const auto Far = [](const FVector3f& A, const FVector3f& B) { return FVector3f::DotProduct(A, B) < FMath::Cos(FMath::DegreesToRadians(0.5f)); };
	const bool bStale = !G.Tau[0] || G.Dim != Dim || (G.BakedAt - At).Size() > 5000.0;
	if (!bCap)
	{
		if (!bStale && !G.bHold && CVarSwap.GetValueOnRenderThread() > 0 && CVarExact.GetValueOnRenderThread() == 0 && Far(G.BakedSun, G.In.SunDir))
		{
			// 舊的那個光還在原來的位置＝只是換手；不在了＝時間被快轉，照舊整份重算
			const FViewUniformShaderParameters& U = *static_cast<const FViewInfo&>(View).CachedViewUniformShaderParameters;
			for (int32 I = 0; I < 2; I++) if (const FVector4f D = U.AtmosphereLightDirection[I]; !Far(FVector3f(D.Y, D.X, D.Z), G.BakedSun)) G.bHold = true;
			if (G.bHold) { G.HoldRow = 0; G.HoldSun = G.BakedSun; G.GoalSun = G.In.SunDir; UE_LOG(LogTemp, Display, TEXT("[AzrCloudPass] 換光：新的立體陽光資料分 %d 格算"), CVarSwap.GetValueOnRenderThread()); }
		}
		else if (G.bHold && (bStale || Far(G.GoalSun, G.NewSun))) { G.bHold = false; G.In.SunDir = G.NewSun; G.In.AwayB = G.NewAway; C.SunDir = G.In.SunDir; }
		if (G.bHold) { G.In.SunDir = G.HoldSun; G.In.AwayB = G.HoldAway; C.SunDir = G.In.SunDir; }
		else { G.HoldAway = G.In.AwayB; G.TauNew[0].SafeRelease(); G.TauNew[1].SafeRelease(); G.MidNew.SafeRelease(); }
	}
	const int32 MidWas = G.HoldRow;      // 換光中，這一格從第幾排開始
	const bool bFull = bStale || Far(G.BakedSun, G.In.SunDir);
	const float LightSec = CVarLightSec.GetValueOnRenderThread(); const int32 LightMax = FMath::DivideAndRoundUp(Dim.Y, FMath::Clamp(CVarLightFrames.GetValueOnRenderThread(), 1, 256));
	const bool bPace = !bCap && LightSec > 0.f && !bFull && !G.bHold && !G.In.bDisturb; const int32 Paced = bPace ? PacedRows(G.LightOwe, View, LightSec, Dim.Y, LightMax) : 0;
	const bool bRest = bPace && Paced == 0;      // 這一格立體陽光資料不更新，照用現有的
	FRDGTextureRef Tau[2];
	for (int32 I = 0; I < 2; I++)
	{
		if (G.Tau[I] && (bCap || G.Dim == Dim)) Tau[I] = GB.RegisterExternalTexture(G.Tau[I]);
		else { Tau[I] = GB.CreateTexture(FRDGTextureDesc::Create3D(Dim, PF_R16F, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudTau")); G.Tau[I] = GB.ConvertToExternalTexture(Tau[I]); }
	}
	if (!bCap) { G.Dim = Dim; G.BakedSun = G.In.SunDir; G.BakedAt = At; }
	if (!bCap && CVarExact.GetValueOnRenderThread() == 0)
	{
		RDG_EVENT_SCOPE_STAT(GB, AzrCloudLight, "AzrCloudLight");
		// 核彈推開雲時雲變得快，立體陽光資料更新快四倍，影子才跟得上【提案】
		const int32 N = FMath::Max(FMath::Clamp(CVarLightFrames.GetValueOnRenderThread(), 1, 256) / (G.In.bDisturb ? 4 : 1), 1), Rows = Paced > 0 ? Paced : FMath::DivideAndRoundUp(Dim.Y, bFull ? kFullSplit : N);
		FAzrCloudLightCS::FPermutationDomain LightPerm; LightPerm.Set<FAzrCloudDisturbDim>(G.In.bDisturb); LightPerm.Set<FAzrCloudFlowDim>(C.FlowT > 0.f);
		const TShaderMapRef<FAzrCloudLightCS> CS(Map, LightPerm);
		if (G.bHold)
		{
			FAzrCloudCommon Cn = C; Cn.SunDir = G.GoalSun; const int32 Step = FMath::DivideAndRoundUp(Dim.Y, FMath::Clamp(CVarSwap.GetValueOnRenderThread(), 1, 256)), A = G.HoldRow, B = FMath::Min(A + Step, Dim.Y);
			for (int32 I = 0; I < 2; I++)
			{
				FRDGTextureRef T = G.TauNew[I] ? GB.RegisterExternalTexture(G.TauNew[I]) : GB.CreateTexture(Tau[I]->Desc, TEXT("Azr.CloudTauNew")); if (!G.TauNew[I]) G.TauNew[I] = GB.ConvertToExternalTexture(T);
				FAzrCloudLightCS::FParameters* X = GB.AllocParameters<FAzrCloudLightCS::FParameters>();
				X->C = Cn; X->OutTau = GB.CreateUAV(T); X->LightDim = FUintVector3(Dim.X, Dim.Y, Dim.Z); X->RowRange = FUintVector2(A, B); X->Cascade = I; X->Deep = G.Tex[6] && G.Tex[6]->GetReferencedTexture() && G.In.SunVol.Z > 0.f ? 40.f : 400.f;
				FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("LightCS new %d rows %d-%d", I, A, B), CS, X, FIntVector(FMath::DivideAndRoundUp(Dim.X, 8), FMath::DivideAndRoundUp(B - A, 8), FMath::DivideAndRoundUp(Dim.Z, 4)));
			}
			G.HoldRow = B;
		}
		else if (!bRest) for (int32 I = 0; I < 2; I++)
		{
			FRDGTextureUAVRef Uav = GB.CreateUAV(Tau[I], ERDGUnorderedAccessViewFlags::SkipBarrier);
			if (I == 1 && !bFull && (G.LightFrame++ & 3)) continue;      // 第 1 份只給約 30 km 外的雲用，每四格才更新一次
			for (int32 S = 0; S < (bFull ? kFullSplit : 1); S++)
			{
				const int32 A = bFull ? S * Rows : G.Row[I], B = FMath::Min(A + Rows, Dim.Y); if (A >= B) continue;
				FAzrCloudLightCS::FParameters* X = GB.AllocParameters<FAzrCloudLightCS::FParameters>();
				X->C = C; X->OutTau = Uav; X->LightDim = FUintVector3(Dim.X, Dim.Y, Dim.Z); X->RowRange = FUintVector2(A, B); X->Cascade = I; X->Deep = G.Tex[6] && G.Tex[6]->GetReferencedTexture() && G.In.SunVol.Z > 0.f ? 40.f : 400.f;
				FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("LightCS %d rows %d-%d", I, A, B), Fl, CS, X, FIntVector(FMath::DivideAndRoundUp(Dim.X, 8), FMath::DivideAndRoundUp(B - A, 8), FMath::DivideAndRoundUp(Dim.Z, 4)));
			}
			if (!bFull) G.Row[I] = G.Row[I] + Rows >= Dim.Y ? 0 : G.Row[I] + Rows;
		}
	}
	// ---- 上層雲擋掉幾成陽光的平面圖。鏡頭、太陽、雲圖沒有大變動時一格更新 64 排
	if (!bCap && (CVarHighTab.GetValueOnRenderThread() == 0 || C.HighOn < .5f || CVarExact.GetValueOnRenderThread() != 0)) G.Thr.SafeRelease();
	else if (!bCap)
	{
		constexpr int32 N = 1024; FRHITexture* const From[2] = {G.Tex[5]->GetReferencedTexture(), G.Tex[7] ? G.Tex[7]->GetReferencedTexture() : nullptr}; const FVector2D Here(C.CamM.X, C.CamM.Y);
		const bool bAll = !G.Thr || G.ThrKind != C.HighOn || Far(G.ThrSun, C.SunDir) || (G.ThrAt - Here).Size() > 4000.0 || G.ThrFrom[0] != From[0] || G.ThrFrom[1] != From[1];
		FRDGTextureRef Thr = G.Thr ? GB.RegisterExternalTexture(G.Thr) : GB.CreateTexture(FRDGTextureDesc::Create3D(FIntVector(N, N, 4), PF_R16F, FClearValueBinding::White, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudHighTab")); if (!G.Thr) G.Thr = GB.ConvertToExternalTexture(Thr);
		if (bAll) G.ThrRow = 0;
		if (bAll || !bRest)
		{
		const int32 A = G.ThrRow, B = bAll ? N : FMath::Min(A + 64, N);
		FAzrCloudAuxCS::FPermutationDomain Perm; Perm.Set<FAzrCloudAuxCS::FThrough>(true); const TShaderMapRef<FAzrCloudAuxCS> CS(Map, Perm);
		FAzrCloudAuxCS::FParameters* X = GB.AllocParameters<FAzrCloudAuxCS::FParameters>(); X->C = C; X->OutAux = GB.CreateUAV(Thr); X->AuxDim = FUintVector3(N, B, 4); X->AuxZ = A;
		ClearUnusedGraphResources(CS, X); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("HighTab rows %d-%d", A, B), Fl, CS, X, FIntVector(N / 8, FMath::DivideAndRoundUp(B - A, 8), 4));
		G.ThrRow = B >= N ? 0 : B; G.ThrKind = C.HighOn; G.ThrSun = C.SunDir; G.ThrAt = Here; G.ThrFrom[0] = From[0]; G.ThrFrom[1] = From[1];
		}
	}
	// ---- 中層雲往太陽的立體圖：同樣平常每格更新幾排。分布 2 有兩層、格子多，一輪慢一倍（太陽每分鐘最多 2.5 度，一輪走 .09 度）【提案】
	//   一輪裡全部的格子照同一個太陽方向算，而且是「等到完全換上去時（兩輪後）太陽會在的位置」，所以慢慢換不會讓光落後
	FRDGTextureRef Mid = nullptr;
	if (CVarMidCache.GetValueOnRenderThread() == 0 || C.HighOn < .5f) { if (!bCap) { G.Mid.SafeRelease(); G.MidDrop(); } }
	else if (bCap) { if (G.Mid && G.MidKind == C.HighOn) Mid = GB.RegisterExternalTexture(G.Mid); }
	else
	{
		const int32 Layers = C.HighOn < 1.5f ? 16 : C.HighOn < 2.5f ? 44 : 24;      // 同 AzrCloudMidTau.ush 的 AzrMid_Depth
		const FIntVector MD(512, 512, Layers); const bool bAll = bFull || !G.Mid || G.MidKind != C.HighOn, bNew = G.bHold && !bAll;      // bNew＝換光中：舊的先不動，新的光算在 MidNew，跟低雲那兩份同一格換上
		const bool bFade = !bAll && !bNew && !G.In.bDisturb;      // 核彈推開雲時要跟得快：直接改正在看的那張
		if (bFade && !bRest && G.MidRow >= MD.Y) { TRefCountPtr<IPooledRenderTarget> Old = G.Mid; if (G.MidB) G.Mid = G.MidB; else Old = nullptr; G.MidB = G.MidC; G.MidC = Old; G.MidRow = 0; }
		if (bAll || G.In.bDisturb) { if (!bAll && G.MidB && G.MidMix > .5f) G.Mid = G.MidB; G.MidDrop(); if (G.MidRow >= MD.Y) G.MidRow = 0; }
		if (G.Mid && G.MidKind == C.HighOn) Mid = GB.RegisterExternalTexture(G.Mid);
		else { Mid = GB.CreateTexture(FRDGTextureDesc::Create3D(MD, PF_R16F, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudMidTau")); G.Mid = GB.ConvertToExternalTexture(Mid); G.MidKind = C.HighOn; G.MidRow = 0; }
		RDG_EVENT_SCOPE_STAT(GB, AzrCloudLight, "AzrCloudMidLight");
		FRDGTextureRef Out = Mid; FAzrCloudCommon Cm = C;
		if (bNew) { Cm.SunDir = G.GoalSun; Out = G.MidNew ? GB.RegisterExternalTexture(G.MidNew) : GB.CreateTexture(Mid->Desc, TEXT("Azr.CloudMidNew")); if (!G.MidNew) G.MidNew = GB.ConvertToExternalTexture(Out); }
		if (bFade && !bRest)
		{
			if (!G.MidC) { Out = GB.CreateTexture(Mid->Desc, TEXT("Azr.CloudMidNext")); G.MidC = GB.ConvertToExternalTexture(Out); G.MidRow = 0; } else Out = GB.RegisterExternalTexture(G.MidC);
			if (G.MidRow == 0)
			{
				const FVector3f Sun = C.SunDir; const bool bStep = !G.MidSun.IsZero() && FVector3f::DotProduct(G.MidSun, Sun) > FMath::Cos(FMath::DegreesToRadians(.5f));
				G.MidAim = bStep ? (Sun + (Sun - G.MidSun) * 2.f).GetSafeNormal() : Sun; G.MidSun = Sun;
			}
			Cm.SunDir = G.MidAim; G.MidMix = float(G.MidRow) / MD.Y;
		}
		const int32 Round = FMath::Max(FMath::Clamp(CVarLightFrames.GetValueOnRenderThread(), 1, 256) * (Layers > 40 ? 2 : 1) / (G.In.bDisturb ? 4 : 1), 1), Rows = FMath::DivideAndRoundUp(MD.Y, bAll ? kFullSplit : Round);
		FAzrCloudMidCS::FPermutationDomain Perm; Perm.Set<FAzrCloudDisturbDim>(G.In.bDisturb); Perm.Set<FAzrCloudFlowDim>(C.FlowT > 0.f);
		const TShaderMapRef<FAzrCloudMidCS> CS(Map, Perm); FRDGTextureUAVRef Uav = GB.CreateUAV(Out, ERDGUnorderedAccessViewFlags::SkipBarrier);
		for (int32 S = 0; S < (bAll ? kFullSplit : 1); S++)
		{
			if (bRest && !bAll) break;
			const int32 A = bNew ? MidWas * MD.Y / Dim.Y : bAll ? S * Rows : G.MidRow, B = bNew ? G.HoldRow * MD.Y / Dim.Y : FMath::Min(A + Rows, MD.Y); if (A >= B) continue;
			FAzrCloudMidCS::FParameters* X = GB.AllocParameters<FAzrCloudMidCS::FParameters>();
			X->C = Cm; X->OutTau = Uav; X->LightDim = FUintVector3(MD.X, MD.Y, MD.Z); X->RowRange = FUintVector2(A, B); X->Deep = 40.f;
			ClearUnusedGraphResources(CS, X);
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("MidCS rows %d-%d", A, B), Fl, CS, X, FIntVector(FMath::DivideAndRoundUp(MD.X, 8), FMath::DivideAndRoundUp(B - A, 8), FMath::DivideAndRoundUp(MD.Z, 4)));
		}
		if (!bAll && !bNew && !bRest) G.MidRow += Rows;      // 滿了下一格才歸零、換張
	}
	FAzrSkyJob SkyJob;
	if (!bCap) { if (bFull) G.bSkyFull = true; MeasureLit(GB, Map, C); RenderSkyCapture(GB, Map, View, C, Tau, Mid, CVarSkyPair.GetValueOnRenderThread() > 0 ? &SkyJob : nullptr); }
	if (!bCap && G.bHold && G.HoldRow >= Dim.Y)
	{
		// 算好了，下一格換上。天空拍攝不整份重畫，照平常一塊一塊換過去
		for (int32 I = 0; I < 2; I++) { G.Tau[I] = G.TauNew[I]; G.TauNew[I].SafeRelease(); G.Row[I] = 0; }
		if (G.MidNew) { G.Mid = G.MidNew; G.MidNew.SafeRelease(); G.MidDrop(); }
		G.bHold = false; G.BakedSun = G.GoalSun;
	}
	// 鏡頭拉近到圈圖的一格比兩個像素還粗時不用圈，照舊真的畫
	const FMatrix& Proj = View.ViewMatrices.GetProjectionMatrix(); const bool bRing = !bCap && CVarRing.GetValueOnRenderThread() > 0 && 2.0 / (Proj.M[1][1] * FMath::Max(P.ViewportRect.Height(), 1)) > PI / kRingW;
	if (bRing) RenderRing(GB, Map, View, C, Tau, Mid);

	// ---- 畫雲
	RDG_EVENT_SCOPE_STAT(GB, AzrCloud, "AzrCloud");
	const FIntRect R = P.ViewportRect; const FIntPoint Size = R.Size();
	FRDGTextureRef Cloud = GB.CreateTexture(FRDGTextureDesc::Create2D(Size, PF_FloatRGBA, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.Cloud"));
	FRDGTextureRef Dist = GB.CreateTexture(FRDGTextureDesc::Create2D(Size, PF_R32_FLOAT, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudDist"));
	FRDGTextureUAVRef CloudUav = GB.CreateUAV(Cloud, ERDGUnorderedAccessViewFlags::SkipBarrier), DistUav = GB.CreateUAV(Dist, ERDGUnorderedAccessViewFlags::SkipBarrier);
	const int32 Tiles = FMath::Clamp(CVarTiles.GetValueOnRenderThread(), 1, 64), H = FMath::DivideAndRoundUp(FMath::DivideAndRoundUp(Size.Y, Tiles), 8) * 8;
	const int32 Stride = !bCap && CVarStride.GetValueOnRenderThread() >= 2 ? 2 : 1;
	static const FUintVector2 Order[4] = {{0, 0}, {1, 1}, {1, 0}, {0, 1}};
	// TSR 每 8 格重複同一組次像素偏移；四點的順序若固定，同一點永遠碰到同兩種偏移，海平線那種上下變化很快的地方就會留下一格一格的直紋。
	//   所以每輪和上一輪對調相鄰兩個，32 格裡每一點把八種偏移都輪過；最久 5 格重算一次
	static const uint8 Turn[8][4] = {{0, 1, 2, 3}, {1, 0, 3, 2}, {1, 3, 0, 2}, {3, 1, 2, 0}, {3, 2, 1, 0}, {2, 3, 0, 1}, {2, 0, 3, 1}, {0, 2, 1, 3}};
	// 只算 1/8 時也要這樣輪：每 2×2 四點 × 棋盤兩半＝八組，64 格裡每一組把八種偏移各碰一次（8×8 拉丁方，值＝四點的第幾點＋4×棋盤哪一半），最久 10 格重算一次，每 4 格四點都走過。
	//   以前棋盤每 4 格對調，一半的點永遠只碰到前四種偏移、另一半只碰到後四種，兩半的雲邊上下差約 .2 個像素，停著也看得到一點一點（12-27 導演指出）
	static const uint8 Turn8[8][8] = {{6, 7, 0, 1, 2, 5, 4, 3}, {1, 6, 7, 4, 0, 2, 3, 5}, {4, 1, 6, 3, 7, 0, 5, 2}, {3, 4, 1, 6, 5, 7, 2, 0}, {5, 3, 4, 2, 1, 6, 0, 7}, {2, 5, 3, 0, 4, 1, 7, 6}, {0, 2, 5, 7, 3, 4, 6, 1}, {7, 0, 2, 5, 6, 3, 1, 4}};
	const uint32 Tick = G.Phase++, Who = Turn8[(Tick >> 3) & 7][Tick & 7];
	const bool bStats = !bCap && CVarStats.GetValueOnRenderThread() > 0;
	FAzrCloudCS::FPermutationDomain Perm; Perm.Set<FAzrCloudCS::FStats>(bStats); Perm.Set<FAzrCloudDisturbDim>(G.In.bDisturb || G.In.LampN > 0); Perm.Set<FAzrCloudFlowDim>(C.FlowT > 0.f);
	const TShaderMapRef<FAzrCloudCS> CS(Map, Perm);
	FRDGBufferRef Stats = nullptr; FRDGBufferUAVRef StatsUav = nullptr;
	if (bStats)
	{
		Stats = GB.CreateBuffer(FRDGBufferDesc::CreateStructuredDesc(4, 8), TEXT("Azr.CloudStats"));
		StatsUav = GB.CreateUAV(FRDGBufferUAVDesc(Stats), ERDGUnorderedAccessViewFlags::SkipBarrier);
		AddClearUAVPass(GB, GB.CreateUAV(Stats), 0u);
	}
	// 雲不套抗鋸齒時，雲照沒偏的鏡頭畫（AzrCloudPass.usf 的 AaJit）
	FVector4f AaJit(0, 0, 0, 0);
	if (!bCap && CVarNoAA.GetValueOnRenderThread() > 0 && View.bIsViewInfo)
	{
		const FViewInfo& I = static_cast<const FViewInfo&>(View); const FVector2D A = I.ViewMatrices.GetTemporalAAJitter(), B = I.PrevViewInfo.ViewMatrices.GetTemporalAAJitter(); AaJit = FVector4f(.5f * A.X * Size.X, -.5f * A.Y * Size.Y, .5f * B.X * Size.X, -.5f * B.Y * Size.Y);
	}
	// 鏡頭這一格相對於雲移動多少（隔著點算、沿用上一格都要）
	FVector2D Wind = (G.In.WindM - G.LastWind) * 100.0; if (!bCap) G.LastWind = G.In.WindM;
	if (Wind.Size() > 10000.0) Wind = FVector2D::ZeroVector;      // 風的累積歸零、第一格：當作沒動
	const FVector Move = Cam * 100.0 - G.LastCam - FVector(Wind.X, Wind.Y, 0.0); if (!bCap) G.LastCam = Cam * 100.0;
	const bool bHist = Stride == 2 && G.Hist && G.HistDist && G.Hist->GetDesc().Extent == Size && Move.Size() < 100000.0 && !View.bCameraCut;
	const bool bSparse = bHist && CVarSparse.GetValueOnRenderThread() > 0.f && !G.In.bDisturb && G.In.LampN == 0; const uint32 Parity = Who >> 2;
	const FUintVector2 Off = Stride == 2 ? Order[bSparse ? Who & 3 : Turn[(Tick >> 2) & 7][Tick & 3]] : FUintVector2(0, 0);
	FRDGBufferSRVRef const NoList = GB.CreateSRV(GSystemTextures.GetDefaultStructuredBuffer<uint32>(GB));
	const auto Fill = [&](FRDGTextureUAVRef OutC, FRDGTextureUAVRef OutD, int32 Y0, int32 Y1, uint32 Sparse, FRDGBufferSRVRef List, FRDGBufferRef Args)
	{
		FAzrCloudCS::FParameters* X = GB.AllocParameters<FAzrCloudCS::FParameters>();
		X->SceneDepth = P.DepthTexture; X->OutCloud = OutC; X->OutDist = OutD; X->Sparse = Sparse; X->Parity = Parity; X->SparseList = List; X->SparseArgs = Args;
		X->TileMin = FUintVector2(0, Y0); X->TileMax = FUintVector2(Size.X, Y1); X->ViewMin = R.Min; X->AaJit = AaJit; X->Stride = Stride; X->Offset = Off; X->StepK = FMath::Clamp(CVarStepK.GetValueOnRenderThread(), .25f, 4.f);
		FillLight(GB, X, C, Tau, Mid, bCap); FillRing(GB, X, C.CamM, bRing); X->OutStats = StatsUav;
		if (bCap && CVarCapCoarse.GetValueOnRenderThread() > 0)
		{
			// F-14 四周實景只給機身反光用，讀的時候本來就會抹開：擋掉 95% 就停、隔遠一點才打光、不加小鼓包【提案】。每格六面時，它佔雲的時間很大（ROG 島上空：整格少 12 毫秒）
			X->StopT = .05f; X->LightTau = FMath::Max(X->LightTau, .8f); X->StepK = FMath::Max(X->StepK, 1.5f); X->Detail = 0.f; X->Fast = FMath::Max(X->Fast, 2.f);
		}
		return X;
	};
	for (int32 Y = 0; Y < Size.Y; Y += H)
	{
		const int32 Y1 = FMath::Min(Y + H, Size.Y); const FIntPoint N(Size.X, Y1 - Y);
		FAzrCloudCS::FParameters* const X = Fill(CloudUav, DistUav, Y, Y1, bSparse ? 1 : 0, NoList, nullptr); const FIntVector Groups = bSparse ? FIntVector(FMath::DivideAndRoundUp(N.X, 32), FMath::DivideAndRoundUp(N.Y, 16), 1) : FComputeShaderUtils::GetGroupCount(N, 8 * Stride);
		if (Y > 0 || !SkyJob.X) { FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("CloudCS y%d", Y), Fl, CS, X, Groups); continue; }
		FAzrCloudPairParameters* const Two = GB.AllocParameters<FAzrCloudPairParameters>(); Two->Main = *X; Two->Sky = *SkyJob.X;
		GB.AddPass(RDG_EVENT_NAME("CloudCS y%d + SkyFace %d", Y, SkyJob.X->CubeFace), Two, Fl, [Two, CS, Groups, SkyJob](FRDGAsyncTask, FRHIComputeCommandList& RHICmdList)
		{
			FComputeShaderUtils::Dispatch(RHICmdList, SkyJob.CS, Two->Sky, SkyJob.Groups);      // 最長的那條先走
			FComputeShaderUtils::Dispatch(RHICmdList, CS, Two->Main, Groups);
		});
	}
	const auto FillRecon = [&](FRDGTextureRef OutC, FRDGTextureRef OutD)
	{
		FAzrCloudReconCS::FParameters* X = GB.AllocParameters<FAzrCloudReconCS::FParameters>();
		X->View = C.View; X->CloudTex = Cloud; X->DistTex = Dist; X->HistTex = bHist ? GB.RegisterExternalTexture(G.Hist) : Cloud; X->HistDist = bHist ? GB.RegisterExternalTexture(G.HistDist) : Dist;
		X->LinSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI(); X->OutCloud = GB.CreateUAV(OutC); X->OutDist = GB.CreateUAV(OutD); X->SceneDepth = P.DepthTexture;
		X->ViewMin = R.Min; X->AaJit = AaJit; X->Size = Size; X->Offset = Off; X->MoveCm = FVector3f(Move); X->HistOk = bHist ? 1.f : 0.f; X->HistFast = G.In.bDisturbFast ? 1.f : 0.f;
		return X;
	};
	if (bSparse)
	{
		FRDGTextureRef Cloud2 = GB.CreateTexture(Cloud->Desc, TEXT("Azr.CloudSparse")), Dist2 = GB.CreateTexture(Dist->Desc, TEXT("Azr.CloudSparseDist"));
		FRDGBufferRef const List = GB.CreateBuffer(FRDGBufferDesc::CreateStructuredDesc(4, FMath::DivideAndRoundUp(Size.X, 2) * FMath::DivideAndRoundUp(Size.Y, 2) / 2 + Size.X + 65), TEXT("Azr.CloudSparseList")), Args = GB.CreateBuffer(FRDGBufferDesc::CreateIndirectDesc<FRHIDispatchIndirectParameters>(1), TEXT("Azr.CloudSparseArgs"));
		AddClearUAVPass(GB, GB.CreateUAV(List), 0u, Fl);
		FAzrCloudReconCS::FParameters* X = FillRecon(Cloud2, Dist2); X->OutList = GB.CreateUAV(List); X->SparseThr = CVarSparse.GetValueOnRenderThread(); X->Parity = Parity;
		const TShaderMapRef<FAzrCloudSparseCS> SparseCS(Map); ClearUnusedGraphResources(SparseCS, X); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("SparseCS"), Fl, SparseCS, X, FComputeShaderUtils::GetGroupCount(Size, 16));
		if (X->SparseThr < 1.f)      // 1＝一律 1/8，沒有要補算的
		{
			FAzrCloudSparseArgsCS::FParameters* A = GB.AllocParameters<FAzrCloudSparseArgsCS::FParameters>(); A->SparseList = GB.CreateSRV(List); A->OutArgs = GB.CreateUAV(Args, PF_R32_UINT);
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("SparseArgs"), Fl, TShaderMapRef<FAzrCloudSparseArgsCS>(Map), A, FIntVector(1, 1, 1));
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("CloudCS sparse"), Fl, CS, Fill(GB.CreateUAV(Cloud2), GB.CreateUAV(Dist2), 0, Size.Y, 2, GB.CreateSRV(List), Args), Args, 0);
		}
		Cloud = Cloud2; Dist = Dist2;
	}

	if (bStats)
	{
		static TUniquePtr<FRHIGPUBufferReadback> Back; static int32 Px = 1;
		if (Back && Back->IsReady())
		{
			const uint32* D = static_cast<const uint32*>(Back->Lock(32)); const double N = Px;
			UE_LOG(LogTemp, Display, TEXT("[AzrCloudPass] 每像素平均：走 %.1f 圈、雲面取樣 %.1f、往太陽取樣 %.1f、低雲打光 %.2f、上層雲 %.1f 段、上層雲打光 %.2f；最多 %u 圈、往太陽最多 %u 次（%d 像素）"), D[0] / N, D[1] / N, D[2] / N, D[3] / N, D[4] / N, D[5] / N, D[6], D[7], Px);
			Back->Unlock(); Back.Reset();
		}
		if (!Back && GFrameCounterRenderThread % 4 == 0) { Back = MakeUnique<FRHIGPUBufferReadback>(TEXT("Azr.CloudStats")); Px = Size.X * Size.Y; AddEnqueueCopyPass(GB, Back.Get(), Stats, 32); }
	}

	const int32 FxSet = int32(static_cast<const FViewInfo&>(View).CachedViewUniformShaderParameters->StateFrameIndex & 1u) * 2; bool bFxDirect = false; FRDGTextureRef FxNow[2] = {};      // 材質用同一個格數挑（AzrCloudFx.ush）
	if (!bCap) GFxSize = (uint64(Size.X) << 32) | uint32(Size.Y);
	if (Stride == 2)
	{
		// 直接畫進特效要讀的那兩張，不用抄：兩組輪流，這一格寫一組、上一格那組當歷史。大小、格式不合或剛好就是上一格那張（暫停時格數不動）就照舊另開再抄
		FRDGTextureRef Full = nullptr, FullDist = nullptr;
		if (!bCap && CVarFxDirect.GetValueOnRenderThread() > 0 && G.Fx[FxSet] && G.Fx[FxSet + 1])
		{
			const auto Ok = [&](const FTextureRHIRef& T, FRDGTextureRef Like, const TRefCountPtr<IPooledRenderTarget>& H) { const FRHITextureDesc& D = T->GetDesc(); return D.Extent == Size && D.Format == Like->Desc.Format && EnumHasAnyFlags(D.Flags, TexCreate_UAV) && (!H || H->GetRHI() != T.GetReference()); };
			if (Ok(G.Fx[FxSet], Cloud, G.Hist) && Ok(G.Fx[FxSet + 1], Dist, G.HistDist)) { Full = RegisterExternalTexture(GB, G.Fx[FxSet], TEXT("Azr.CloudFxCover")); FullDist = RegisterExternalTexture(GB, G.Fx[FxSet + 1], TEXT("Azr.CloudFxDist")); bFxDirect = true; }
		}
		if (!Full) { Full = GB.CreateTexture(Cloud->Desc, TEXT("Azr.CloudFull")); FullDist = GB.CreateTexture(Dist->Desc, TEXT("Azr.CloudFullDist")); }
		FAzrCloudReconCS::FParameters* X = FillRecon(Full, FullDist);
		X->ResidOn = bHist && CVarResid.GetValueOnRenderThread() > 0 ? 1.f : 0.f; X->ResidTex = GSystemTextures.GetBlackDummy(GB);
		if (X->ResidOn > 0.f)
		{
			const FIntPoint Half = FIntPoint::DivideAndRoundUp(Size, 2); FRDGTextureRef const Rt = GB.CreateTexture(FRDGTextureDesc::Create2D(Half, PF_FloatRGBA, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudResid"));
			FAzrCloudReconCS::FParameters* const Y = GB.AllocParameters<FAzrCloudReconCS::FParameters>(); *Y = *X; Y->OutResid = GB.CreateUAV(Rt); X->ResidTex = Rt;
			const TShaderMapRef<FAzrCloudResidCS> ResidCS(Map); ClearUnusedGraphResources(ResidCS, Y); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("ResidCS"), Fl, ResidCS, Y, FComputeShaderUtils::GetGroupCount(Half, 8));
		}
		const TShaderMapRef<FAzrCloudReconCS> ReconCS(Map); ClearUnusedGraphResources(ReconCS, X); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("ReconCS"), Fl, ReconCS, X, FComputeShaderUtils::GetGroupCount(Size, 8));
		Cloud = Full; Dist = FullDist;
		GB.QueueTextureExtraction(Cloud, &G.Hist); GB.QueueTextureExtraction(Dist, &G.HistDist); if (bFxDirect) { FxNow[0] = Cloud; FxNow[1] = Dist; }
		if (!bCap && CVarDots.GetValueOnRenderThread() > 0)
		{
			FRDGTextureRef const Clean = GB.CreateTexture(FRDGTextureDesc::Create2D(Size, PF_FloatRGBA, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudDots"));
			FAzrCloudReconCS::FParameters* const Y = GB.AllocParameters<FAzrCloudReconCS::FParameters>(); *Y = *X; Y->OutCloud = GB.CreateUAV(Clean); Y->OutDist = nullptr; Y->CloudTex = Full; const TShaderMapRef<FAzrCloudDotsCS> DotsCS(Map); ClearUnusedGraphResources(DotsCS, Y);
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("DotsCS"), Fl, DotsCS, Y, FComputeShaderUtils::GetGroupCount(Size, 8)); Cloud = Clean;
		}
	}
	else if (!bCap) { G.Hist.SafeRelease(); G.HistDist.SafeRelease(); }
	O.GB = &GB; O.View = &View; O.Cloud = Cloud; O.Dist = Dist; O.C = C; O.Cam = Cam; O.Wind = Wind; O.R = R; O.FxSet = FxSet; O.bRing = bRing; O.bFxDirect = bFxDirect; O.FxNow[0] = FxNow[0]; O.FxNow[1] = FxNow[1];
}

// 底色畫完、影子圖和打光還沒開始：先把雲送進另一條隊伍
void EarlyCloud(FRDGBuilder& GB, const FViewInfo& V, FRDGTextureRef Depth)
{
	GEarly = FAzrCloudFrame(); const int32 Mode = CVarAsync.GetValueOnRenderThread(); if (Mode <= 0 || (Mode == 1 && !GSupportsEfficientAsyncCompute) || !Depth || !CanRender(V)) return;
	// 海的深度這時還沒寫進去：先抄一份給雲用，後面寫海的深度才不用等雲算完。少了海沒關係，雲都在海面以上，視線碰到海以前就走完雲了
	FRDGTextureRef const Copy = GB.CreateTexture(Depth->Desc, TEXT("Azr.CloudDepth")); AddCopyTexturePass(GB, Depth, Copy, FRHICopyTextureInfo()); Depth = Copy;
	FPostOpaqueRenderParameters P; P.ViewMatrix = V.ViewMatrices.GetWorldToView(); P.ProjMatrix = V.ViewMatrices.GetViewToClip(); P.DepthTexture = Depth; P.ViewUniformBuffer = V.ViewUniformBuffer; P.ViewportRect = V.ViewRect; P.GraphBuilder = &GB; P.View = &V;
	Compute(P, Mode == 1 ? ERDGPassFlags::AsyncCompute : ERDGPassFlags::Compute, GEarly);
}

void Render(FPostOpaqueRenderParameters& P)
{
	if (!P.View || !P.ColorTexture || !P.DepthTexture) return;
	const FSceneView& View = reinterpret_cast<const FSceneView&>(*P.View); if (!CanRender(View)) return;
	const bool bCap = View.bIsSceneCapture;
	if (!bCap) AzrRenderPlaneTone(P);      // 要在雲疊上去之前
	FRDGBuilder& GB = *P.GraphBuilder;
	FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel); SeaSoft(GB, View, P.ColorTexture, P.DepthTexture);

	FAzrCloudFrame Now; if (!bCap && GEarly.GB == &GB && GEarly.View == &View) Now = GEarly; else Compute(P, ERDGPassFlags::Compute, Now);
	if (!bCap) GEarly = FAzrCloudFrame();
	RDG_EVENT_SCOPE_STAT(GB, AzrCloud, "AzrCloud");
	const FRDGTextureRef Cloud = Now.Cloud, Dist = Now.Dist; const FAzrCloudCommon& C = Now.C; const FVector Cam = Now.Cam; const FVector2D Wind = Now.Wind; const FIntRect R = Now.R; const FIntPoint Size = R.Size(); const int32 FxSet = Now.FxSet; const bool bRing = Now.bRing, bFxDirect = Now.bFxDirect; const FRDGTextureRef FxNow[2] = {Now.FxNow[0], Now.FxNow[1]};

	// 給下一格的海：這一格的雲縮小八倍，每塊留最透的那一點
	if (!bCap && G.Hide && CVarHide.GetValueOnRenderThread() > 0)
	{
		const FIntPoint N(FMath::DivideAndRoundUp(Size.X, 8), FMath::DivideAndRoundUp(Size.Y, 8));
		FRDGTextureRef Low = GB.CreateTexture(FRDGTextureDesc::Create2D(N, PF_G16R16F, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudLow"));
		FAzrCloudHideCS::FParameters* X = GB.AllocParameters<FAzrCloudHideCS::FParameters>(); X->CloudTex = Cloud; X->DistTex = Dist; X->OutLow = GB.CreateUAV(Low); X->Size = Size; X->LowSize = N;
		FAzrCloudHideCS::FPermutationDomain LowPerm; LowPerm.Set<FAzrCloudHideCS::FMove>(false); const TShaderMapRef<FAzrCloudHideCS> LowCS(Map, LowPerm);
		ClearUnusedGraphResources(LowCS, X); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("HideLow"), LowCS, X, FComputeShaderUtils::GetGroupCount(N, 8));
		GB.QueueTextureExtraction(Low, &G.Low); G.LowFrame = GFrameNumberRenderThread;
	}
	else if (!bCap) G.Low.SafeRelease();

	if (!bCap) RenderSeaSky(GB, Map, View);
	if (!bCap)
	{
		const FSceneTextures* const Sc = View.bIsViewInfo ? static_cast<const FViewInfo&>(View).GetSceneTexturesChecked() : nullptr; FRDGTextureRef const Gb = Sc && Sc->GBufferB && Sc->GBufferB->HasBeenProduced() && Sc->GBufferB->Desc.Extent == P.ColorTexture->Desc.Extent ? Sc->GBufferB : nullptr;
		GNoAaNow = {Cloud, nullptr, nullptr, P.DepthTexture, Gb, &View, R, GFrameNumberRenderThread};
	}

	// 抄一份給半透明特效（在這之後才畫）；已經直接畫進去的不用抄
	if (!bCap && !bFxDirect) for (int32 I = 0; I < 2; I++)
	{
		FRDGTextureRef From = I == 0 ? Cloud : Dist; if (!G.Fx[FxSet + I] || G.Fx[FxSet + I]->GetFormat() != From->Desc.Format) continue;
		FRDGTextureRef To = RegisterExternalTexture(GB, G.Fx[FxSet + I], I == 0 ? TEXT("Azr.CloudFxCover") : TEXT("Azr.CloudFxDist"));
		FRHICopyTextureInfo Info; Info.Size = FIntVector(FMath::Min(Size.X, To->Desc.Extent.X), FMath::Min(Size.Y, To->Desc.Extent.Y), 1);
		AddCopyTexturePass(GB, From, To, Info); GB.UseExternalAccessMode(To, ERHIAccess::SRVMask);
	}

	FAzrCloudComposePS::FParameters* X = GB.AllocParameters<FAzrCloudComposePS::FParameters>();
	X->View = C.View; X->CloudTex = Cloud; X->ViewMin = R.Min; X->Cube = 0.f; X->DistTex = Dist; X->SceneDepth = P.DepthTexture; X->CamZ = float(Cam.Z); X->CloudVeil = bRing ? .375f : 1.f; X->FarNight = G.In.FarNight;
	{
		// 海、島最遠的地方化進「海平線上真正看得到的雲和天」，讀圈雲的平均樣子
		FRDGTextureRef const None = GSystemTextures.GetBlackDummy(GB); X->RingSmp = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Clamp, AM_Clamp>::GetRHI();
		X->RingAS = bRing ? GB.RegisterExternalTexture(G.Ring[0].Soft) : None; X->RingBS = bRing ? GB.RegisterExternalTexture(G.Ring[1].Soft) : None;
		X->RingV = FVector4f(bRing ? 1.f : 0.f, G.RingMix, kRingStep * kRingH, 0.f); X->RingTop = FVector2f(G.Ring[0].Top, G.Ring[1].Top);
	}
	{
		const auto Ss = [](double A, double B, double V) { const double T = FMath::Clamp((V - A) / (B - A), 0.0, 1.0); return T * T * (3.0 - 2.0 * T); }; const double El = FMath::RadiansToDegrees(FMath::Asin(FMath::Clamp(double(G.In.SunDir.Z), -1.0, 1.0)));
		X->AirThin = float(FMath::Lerp(double(FMath::Clamp(CVarAirLow.GetValueOnRenderThread(), .02f, 1.f)), 1.0, FMath::Max3(Ss(4.0, 10.0, El), Ss(1000.0, 3000.0, Cam.Z), double(FMath::Clamp(G.In.FarNight, 0.f, 1.f)))));      // 夜裡（月亮）不收
	}
	FillUnder(X, Cam.Z);
	X->AirTex = GSystemTextures.GetVolumetricBlackDummy(GB); X->AirSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI(); X->AirSize = FVector2f::ZeroVector; { static const IConsoleVariable* Fast = IConsoleManager::Get().FindConsoleVariable(TEXT("r.SkyAtmosphere.AerialPerspectiveLUT.FastApplyOnOpaque")); X->AirSame = Fast && Fast->GetInt() > 0 ? 1.f : 0.f; }
	if (X->UnderK[0].W > 0.f && (CVarAirTable.GetValueOnRenderThread() == 1 || (CVarAirTable.GetValueOnRenderThread() == 2 && G.In.SunDir.Z >= .1392f)))
	{
		const FIntVector D(FMath::DivideAndRoundUp(Size.X, 8), FMath::DivideAndRoundUp(Size.Y, 4), 15);
		FRDGTextureRef Air = GB.CreateTexture(FRDGTextureDesc::Create3D(D, PF_FloatRGBA, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudAir"));
		FAzrCloudAirCS::FParameters* A = GB.AllocParameters<FAzrCloudAirCS::FParameters>();
		A->View = C.View; A->ViewMin = R.Min; for (int32 I = 0; I < 15; I++) A->UnderK[I] = X->UnderK[I]; A->UnderL = X->UnderL; for (int32 I = 0; I < 2; I++) A->UnderLit[I] = X->UnderLit[I]; A->UnderScat = X->UnderScat; A->AirR = X->AirR; A->AirM = X->AirM; A->CamZ = X->CamZ; A->CamM = C.CamM; A->OutAir = GB.CreateUAV(Air); A->AirDim = FUintVector3(D.X, D.Y, D.Z); A->AirView = FVector2f(Size);
		const bool bRays = CVarRays.GetValueOnRenderThread() > 0 && G.Sh[0] && G.Sh[1] && G.In.ShW.Y > 0.f;
		A->ShA = A->ShB = GSystemTextures.GetBlackDummy(GB); A->ShSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI(); A->ShC = G.In.ShC; A->ShW = FVector4f(0.f, 0.f, 0.f, 0.f);
		if (bRays)
		{
			A->ShA = RegisterExternalTexture(GB, G.Sh[0], TEXT("Azr.CloudShadowA")); A->ShB = G.Sh[1] == G.Sh[0] ? A->ShA : RegisterExternalTexture(GB, G.Sh[1], TEXT("Azr.CloudShadowB"));
			A->ShW = G.In.ShW;
		}
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("AirCS"), TShaderMapRef<FAzrCloudAirCS>(Map), A, FComputeShaderUtils::GetGroupCount(FIntPoint(D.X, D.Y), 8));
		X->AirTex = Air; X->AirSize = FVector2f(Size);
	}
	X->RenderTargets[0] = FRenderTargetBinding(P.ColorTexture, ERenderTargetLoadAction::ELoad);
	FRHIBlendState* Blend = TStaticBlendState<CW_RGB, BO_Add, BF_One, BF_SourceAlpha>::GetRHI();
	FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("Compose"), TShaderMapRef<FAzrCloudComposePS>(Map), X, R, Blend);

	if (bCap) return;
	FRDGTextureRef const Nuke = AzrRenderNukes(GB, View, TUniformBufferRef<FViewUniformShaderParameters>(P.ViewUniformBuffer), P.ColorTexture, P.DepthTexture, Cloud, Dist, R, Cam * 100.0, !bCap && CVarNoAA.GetValueOnRenderThread() > 0); if (!bCap) GNoAaNow.Nuke = Nuke;      // 沒有核彈時直接返回
	if (CVarVelocity.GetValueOnRenderThread() > 0 && P.VelocityTexture && P.VelocityTexture->HasBeenProduced() && EnumHasAnyFlags(P.VelocityTexture->Desc.Flags, TexCreate_UAV))
	{
		FAzrCloudVelocityCS::FParameters* V = GB.AllocParameters<FAzrCloudVelocityCS::FParameters>();
		V->View = C.View; V->CloudTex = Cloud; V->DistTex = Dist; V->SceneDepth = P.DepthTexture; V->OutVelocity = GB.CreateUAV(P.VelocityTexture);
		V->ViewMin = R.Min; V->Size = FUintVector2(Size.X, Size.Y); V->WindCm = FVector3f(Wind.X, Wind.Y, 0.f);
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("VelocityCS"), TShaderMapRef<FAzrCloudVelocityCS>(Map), V, FComputeShaderUtils::GetGroupCount(Size, 8));
	}

	if (bFxDirect) for (FRDGTextureRef T : FxNow) GB.UseExternalAccessMode(T, ERHIAccess::SRVMask);      // 都讀寫完了，半透明特效接著讀

	if (const FScene* Scene = View.Family->Scene ? View.Family->Scene->GetRenderScene() : nullptr; CVarShowSky.GetValueOnRenderThread() > 0 && Scene && Scene->ConvolvedSkyRenderTargetReadyIndex >= 0)
	{
		FAzrCloudShowSkyPS::FParameters* Y = GB.AllocParameters<FAzrCloudShowSkyPS::FParameters>();
		Y->View = C.View; Y->SkyTex = GB.RegisterExternalTexture(Scene->ConvolvedSkyRenderTarget[Scene->ConvolvedSkyRenderTargetReadyIndex]); Y->SkySmp = TStaticSamplerState<SF_Trilinear>::GetRHI();
		Y->RenderTargets[0] = FRenderTargetBinding(P.ColorTexture, ERenderTargetLoadAction::ELoad);
		FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("ShowSky"), TShaderMapRef<FAzrCloudShowSkyPS>(Map), Y, R);
	}
}
}  // namespace

bool AzrSetSeaSky(UTextureRenderTarget2D* RT)
{
	FTextureRenderTargetResource* Res = RT ? RT->GameThread_GetRenderTargetResource() : nullptr;
	static TWeakObjectPtr<UTextureRenderTarget2D> Last; static uint32 Gen = 0;
	if (!RT || Last.Get() != RT) { Last = RT; Gen++; }
	ENQUEUE_RENDER_COMMAND(AzrSetSeaSky)([Res, NewGen = Gen](FRHICommandListImmediate&) { GSeaSky = Res ? Res->GetRenderTargetTexture() : nullptr; GSeaSkyGen = NewGen; });
	return RT && GSeaSkyDone.load() == Gen;
}

FIntPoint AzrCloudPassSize() { const uint64 V = GFxSize.load(); return FIntPoint(int32(V >> 32), int32(V & 0xffffffffu)); }

void AzrCloudPassRest()
{
	ENQUEUE_RENDER_COMMAND(AzrCloudPassRest)([](FRHICommandListImmediate&) { GRestFrame = GFrameNumberRenderThread; });
}

void AzrSetCloudPass(const FAzrCloudPassInput& In)
{
	static bool bHooked = false;
	if (!bHooked && In.bOn)
	{
		bHooked = true;
		GetRendererModule().RegisterPostOpaqueRenderDelegate(FPostOpaqueRenderDelegate::CreateStatic(&Render));
	}
	if (!bHooked) return;
	FAzrCloudPassInput Copy = In;
	UTexture* const T[8] = {In.VolS, In.VolV, In.VolG0, In.VolG1, In.Shape, In.VolHi, In.VolSun, In.VolHi2};
	// 保險：引擎只替「材質有用到」的貼圖載入大的那幾級，這裡直接綁貼圖，它不一定知道。沒有證實過真的少載（12-27 的又平又青是匯入中斷，見 AzrWeatherDirector.cpp）
	for (UTexture* X : T) if (X) { X->bForceMiplevelsToBeResident = true; X->bIgnoreStreamingMipBias = true; }
	TStaticArray<FTextureReferenceRHIRef, 8> Ref;
	for (int32 I = 0; I < 8; I++) if (T[I]) Ref[I] = T[I]->TextureReference.TextureReferenceRHI; else if (I < 6) Copy.bOn = false;
	if (!GSky)
	{
		GSky = FSceneViewExtensions::NewExtension<FAzrFlatSkyExtension>();
		if (IConsoleVariable* Async = IConsoleManager::Get().FindConsoleVariable(TEXT("r.SkyAtmosphereAsyncCompute"))) Async->Set(1, ECVF_SetByCode);
	}
	FTextureRenderTargetResource* const HideRes = In.Hide ? In.Hide->GameThread_GetRenderTargetResource() : nullptr; if (In.bOn && !GNoAa) GNoAa = FSceneViewExtensions::NewExtension<FAzrCloudNoAaExtension>(); if (HideRes && !GHide) GHide = FSceneViewExtensions::NewExtension<FAzrCloudHideExtension>();
	if (In.bOn && !GVel) GVel = FSceneViewExtensions::NewExtension<FAzrCloudVelocityExtension>();
	TStaticArray<FTextureRenderTargetResource*, 4> FxRes; for (int32 I = 0; I < 4; I++) FxRes[I] = In.Fx[I] ? In.Fx[I]->GameThread_GetRenderTargetResource() : nullptr;
	FTextureRenderTargetResource* const ShRes[2] = {In.Sh[0] ? In.Sh[0]->GameThread_GetRenderTargetResource() : nullptr, In.Sh[1] ? In.Sh[1]->GameThread_GetRenderTargetResource() : nullptr};
	ENQUEUE_RENDER_COMMAND(AzrSetCloudPass)([Copy, Ref, HideRes, FxRes, S0 = ShRes[0], S1 = ShRes[1]](FRHICommandListImmediate&)
	{
		FTextureRHIRef H = HideRes ? FTextureRHIRef(HideRes->GetRenderTargetTexture()) : nullptr; if (H != G.Hide) { G.Hide = H; G.bHideClear = false; }
		G.In = Copy; G.NewSun = Copy.SunDir; G.NewAway = Copy.AwayB; if (G.bHold) { G.In.SunDir = G.HoldSun; G.In.AwayB = G.HoldAway; }
		for (int32 I = 0; I < 4; I++) G.Fx[I] = FxRes[I] ? FxRes[I]->GetRenderTargetTexture() : nullptr;
		G.Sh[0] = S0 ? S0->GetRenderTargetTexture() : nullptr; G.Sh[1] = S1 ? S1->GetRenderTargetTexture() : nullptr;
		for (int32 I = 0; I < 8; I++) G.Tex[I] = Ref[I];
		if (!Copy.bOn) { G.bHold = false; G.Thr.SafeRelease(); G.Face.SafeRelease(); G.FaceFrom = nullptr; G.Tau[0].SafeRelease(); G.Tau[1].SafeRelease(); G.Mid.SafeRelease(); G.MidDrop(); G.MidNew.SafeRelease(); G.Aux.SafeRelease(); G.Flow.SafeRelease(); G.Low.SafeRelease(); G.AuxFrom[0] = G.AuxFrom[1] = nullptr; for (auto& S : G.Sky) S.SafeRelease(); for (auto& R : G.Ring) R = FState::FRing(); }
	});
}
