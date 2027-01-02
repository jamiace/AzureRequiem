// 自己寫的雲繪製步驟：接在引擎畫完天空、海、島之後，半透明之前。做法見 ue/Shaders/AzrCloudPass.usf 開頭
#include "AzrCloudPass.h"
#include "ProfilingDebugging/CsvProfiler.h"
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
#include "SceneProxies/SkyLightSceneProxy.h"
#include "ShaderParameterStruct.h"
#include "TextureResource.h"
#include <atomic>

DECLARE_GPU_STAT_NAMED(AzrCloud, TEXT("AzrCloud"));
DECLARE_GPU_STAT_NAMED(AzrCloudSky, TEXT("AzrCloudSky"));
DECLARE_GPU_STAT_NAMED(AzrCloudRing, TEXT("AzrCloudRing"));
CSV_DEFINE_CATEGORY(AzrCloudLamp, true);
CSV_DEFINE_CATEGORY(AzrCloudCut, true);
DECLARE_GPU_STAT_NAMED(AzrCloudLight, TEXT("AzrCloudLight"));
DECLARE_GPU_STAT_NAMED(AzrCloudHide, TEXT("AzrCloudHide"));

static TAutoConsoleVariable<int32> CVarBeamStill(TEXT("azr.CloudBeam.Still"), 1, TEXT("1＝光束沒推動的雲不縮步（畫面一樣，只省時間）；0＝照舊，測速對照用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarBeamSplit(TEXT("azr.CloudBeam.Split"), 2, TEXT("碰不到光束的洞的點用平常那一份著色器（畫面一樣，只省時間）。2＝穿過推雲範圍、但一路都沒有雲的也算碰不到；1＝只看範圍；0＝整個畫面都用光束那一份，測速對照用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarBeamWide(TEXT("azr.CloudBeam.Wide"), 254, TEXT("比對用：合成的大網格往四周用到幾格（一格 42.53 m），外面改成一發一發問；0＝全部一發一發問"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarBeamClear(TEXT("azr.CloudBeam.Clear"), 1, TEXT("1＝推開後哪裡是空的先算進網格，畫雲時一步跨過（畫面一樣，只省時間）；0＝一步一步問，測速對照用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarBeamWall(TEXT("azr.CloudBeam.Wall"), 1, TEXT("1＝缺口的壁朝哪直接從光束軸心算；0＝現場讀六點，測速和畫面對照用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarBeamOff(TEXT("azr.CloudBeam.Off"), 0, TEXT("測速用，畫面會錯，平常 0。要關的加起來：1 推開、2 刪雲、4 光束照雲、8 撕碎花紋、16 往太陽取樣時的推開、32 縮步、64 光的表往上挪、128 缺口裡大步跨"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarPass(TEXT("azr.CloudPass"), 0, TEXT("（真的太陽光才生效）1＝固定立體雲用自己寫的繪製步驟；0＝引擎內建的體積雲。雲影圖一律還是引擎算【提案】"));
static TAutoConsoleVariable<int32> CVarSky(TEXT("azr.CloudPass.SkyCapture"), 1, TEXT("1＝天空拍攝（海面倒影、天光）裡的雲也用自己的步驟畫；0＝引擎畫。天空拍攝要是分格更新的（TimeSlice 1）才生效【提案】"));
static TAutoConsoleVariable<int32> CVarSunFirst(TEXT("azr.CloudPass.SunFirst"), 0, TEXT("雲端試拍用：VolSun 只裝後面幾份時，第一份是第幾份（同 AZR_SUN_FIRST）"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarSkyFrames(TEXT("azr.CloudPass.SkyFrames"), 64, TEXT("天空拍攝裡的雲分幾格更新完一輪（每格一樣重，不會每十幾格頓一下）【提案】"), ECVF_RenderThreadSafe);
// 背景慢慢更新的資料：原本照格數，張數越高每秒做越多，太陽卻沒有走得比較快。照秒數做，60 張時每格的工作就少一截
static TAutoConsoleVariable<int32> CVarFront(TEXT("azr.CloudPass.Front"), 1, TEXT("1＝蕈狀雲前面的雲另外交一份，煙夾在前後兩份雲中間；煙不透明的地方雲走到煙就停。0＝照舊只有一份"), ECVF_RenderThreadSafe);
TAutoConsoleVariable<int32> CVarNukeTest(TEXT("azr.CloudPass.NukeTest"), 0, TEXT("量核爆時哪一件事貴，相加：1＝雲不推開、2＝火光不照雲、4＝一律用全部都有的那份著色器、8＝畫面的雲用平常那份著色器（不推、不照火光、煙前面不另交一份）、16＝不補拍天空裡的雲、32＝鏡頭前 2 公里放一盞幾乎不亮的爆炸燈、64＝鏡頭前 800 公尺放一盞飛彈尾焰；0＝正常"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarSkySec(TEXT("azr.CloudPass.SkySec"), 3.f, TEXT("預設 3（同 CloudShadowSec）。天空拍攝裡的雲幾秒更新完一輪；0＝照 SkyFrames 每格都做。每格不會做得比 SkyFrames 多，所以張數低時和 0 一樣"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarLightSec(TEXT("azr.CloudPass.LightSec"), 3.5f, TEXT("預設 3.5（同 CloudShadowSec）。立體陽光資料（低雲、中層雲、HighTab）幾秒更新完一輪；0＝照 LightFrames 每格都做。每格不會做得比 LightFrames 多。核彈推開雲、換光、整份重算時不作用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarShowSky(TEXT("azr.CloudPass.ShowSky"), 0, TEXT("核對用：1＝畫面改成顯示天空拍攝的六面圖"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarLightXY(TEXT("azr.CloudPass.LightXY"), 512, TEXT("立體陽光資料水平幾格（一圈 87.1 km）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarLightZ(TEXT("azr.CloudPass.LightZ"), 64, TEXT("立體陽光資料高度幾格（整層雲 4,608 m，和雲形的格子一樣 72 m）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarDetail(TEXT("azr.CloudPass.Detail"), 1, TEXT("0＝雲面不加小鼓包，只給量速度用：和 1 相減就是小鼓包那一層花的時間"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarLightFrames(TEXT("azr.CloudPass.LightFrames"), 64, TEXT("立體陽光資料分幾格更新完一輪【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarLightTau(TEXT("azr.CloudPass.LightTau"), .4f, TEXT("視線累積多濃（光學厚度）打一次光【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarUpperLight(TEXT("azr.CloudPass.UpperLight"), 1.f, TEXT("低雲的暗面收不收頭上那幾層白雲灑下來的光、島反射上來的光：1＝收（天空光也不再打六折），0＝以前那樣"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarLightOnly(TEXT("azr.CloudPass.LightOnly"), 0, TEXT("核對用，雲只留哪份光：0＝全部、1＝只有天空和海、2＝只有太陽和月亮、3＝全關（低雲、上層雲要全黑）"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarFast(TEXT("azr.CloudPass.Fast"), 2.f, TEXT("預設 2（ROG 12-27：六個圈過的位置畫面平均差 0.6 以內，雲少 19%～28% 時間）。1＝空的、很薄的地方走大步、隔遠一點才打光；2＝再加上前面擋掉 98% 就停、遠處往太陽只取 5 點、很薄的地方打光門檻加倍；0＝照原本密密地走（核對畫質用）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarCapCoarse(TEXT("azr.CloudPass.EnvCoarse"), 1, TEXT("F-14 四周實景（機身反光）裡的雲：1＝算粗一點，0＝和主畫面一樣細"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarCore(TEXT("azr.CloudPass.Core"), .02f, TEXT("預設 .02（兩位專家 12-27 看過 ROG 三段 12 秒並排）。厚雲的核心當成不透明：看得到的光剩這麼多就停（例如 .02），擋掉六成以後步子漸漸放大到最多 4 倍；0＝不用【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarAir(TEXT("azr.CloudPass.AirOpaque"), 1, TEXT("雲和鏡頭之間的空氣多遠：1＝照看得到的雲在哪裡平均，0＝同引擎，照走過的長度平均（近處的雲會罩上遠方的白霧）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarLampOnly(TEXT("azr.CloudPass.LampOnly"), 1, TEXT("預設 1：ROG 01-02 空戰 8 次，整格 31.09 → 24.86 毫秒。1＝空戰只有爆炸、尾焰的燈、沒有核爆時，用平常那份雲著色器加上照燈；0＝以前的做法，整個畫面換成核爆那份。畫面應該一樣【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarLampSee(TEXT("azr.CloudPass.LampSee"), 0.f, TEXT("預設 0：ROG 01-02 空戰 7 次，LampOnly 開著再加它看不出多省。建議值 .2。爆炸、飛彈尾焰的燈附近，厚雲後面還要不要繼續算：燈在那裡照出來的光超過天光的幾成才算（那裡只剩 2% 看得到，.2 成＝最多差天光的千分之四）。以前一律算到燈的範圍外（飛彈 1.35 公里），鏡頭在範圍裡時整個畫面都省不到；0＝以前的做法【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRegroup(TEXT("azr.CloudPass.Regroup"), 1, TEXT("預設 1（同 Core）。1＝同一批像素先各自走到該打光的地方，再一起打光（取樣一樣、畫面應該一樣，只換先後）；0＝原本的迴圈【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarCiJump(TEXT("azr.CloudPass.CiJump"), 0, TEXT("預設 0：ROG 01-02 量過沒省（平飛 −.13±.18、空戰 −.08±.16 毫秒）。1＝最高那兩層薄雲：高度碰不到的幾段一次走完，不再每段讀一次圖（停的位置和逐段走一樣，畫面逐點相同）；0＝逐段走【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarHighTab(TEXT("azr.CloudPass.HighTab"), 1, TEXT("預設 1（同 Core）。1＝上層雲擋掉幾成陽光先畫成圖（1024×1024×4，8 MB，16 格更新一輪），低雲每打一次光少讀 3 次大圖；0＝照舊【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarMidTight(TEXT("azr.CloudPass.MidTight"), 1, TEXT("1＝中層雲每個取樣點先看高度，碰不到雲就不讀雜訊（離線：往前走的讀圖少兩到四成，畫面一模一樣，差 0）；0＝照舊。ROG 毫秒還沒量"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarMidPts(TEXT("azr.CloudPass.MidPts"), 5, TEXT("中層雲每一段（96～192 m）取幾點，4～8，8＝以前；預設 5（ROG 01-02：平飛省 .48±.13、空戰 .89±.38 毫秒）。雲端爬升、3 萬呎、黃昏連續片和 8 比，差跟同一設定重拍一樣大（12-30）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarMidThin(TEXT("azr.CloudPass.MidThin"), 0.f, TEXT("中層雲的一段佔畫面不到這麼多（建議 .06），往太陽就取 4 段、每段讀 1 點，不是 6 段、遠的 4 點；0＝照舊，預設 0，等連續片和 ROG 毫秒【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarCiLite(TEXT("azr.CloudPass.CiLite"), 0, TEXT("1＝最高那兩層薄雲：已經用薄面算好的那一段，不再讀只影響打光、差不到百分之一的細節（雲形一樣，離線薄雲讀圖少約兩成）；0＝照舊。預設 0，等連續片和 ROG 毫秒【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarMidShare(TEXT("azr.CloudPass.MidShare"), 1, TEXT("1＝中層雲一段的八個取樣點共用頭尾兩次的糊圖（離線：往前走的讀圖再少約一成；被核彈推開的地方每讀一次還要重算，省的應該更多，沒量過，平均透光差 .0002 以內）；0＝照舊每點各讀。等 ROG 毫秒和飛行影片【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarMidMap(TEXT("azr.CloudPass.MidMap"), 1, TEXT("1＝中層雲先記好哪裡有雲（512×512×16，鏡頭 27 公里內），空的直接跨過去。離線：往前走的讀圖少五到七成，透光平均差 .00001；核彈推開的地方照舊。ROG 毫秒還沒量；0＝照舊【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarMidCache(TEXT("azr.CloudPass.MidCache"), 1, TEXT("中層雲往太陽的遮光：1＝前 300～1,000 m 現場取 6 點，更遠的讀預先算好的立體圖（跟著中層雲自己的重複長度鋪，遠近一樣細；要配拿掉地球曲率的版本）；0＝每一點現場取 16～60 點。離線試過，還沒在遊戲裡並排【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarFace(TEXT("azr.CloudPass.FaceTab"), 0, TEXT("1＝雲面朝哪邊（每次打光原本讀 6 次貼圖）改讀一次先算好的小立體圖；只跟雲形有關、跟太陽無關，雲形換了才重算（34 MB）；0＝照舊【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarAsync(TEXT("azr.CloudPass.Async"), 1, TEXT("預設 1。雲什麼時候算：1＝場景的底色畫完就開始，放在顯示卡的另一條隊伍，和影子圖、打光、海同時跑；0＝等海和打光都畫完才算；2＝核對用，提早算但留在同一條隊伍；3＝只給量時間用，再提早到底色之前，畫面不對。算出來的東西一樣，顯示卡不支援就照舊【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarEnvPair(TEXT("azr.CloudPass.EnvPair"), 1, TEXT("機身反光的小圖（飛機四周實景，一次一面）裡的雲：1＝先記下這一面，和主畫面的雲一起送給顯示卡同時算，算完再疊上去（只有幾千點，單獨算時大半在等最長的那條視線走完）；0＝拍的時候單獨算。算法一樣【提案】"), ECVF_RenderThreadSafe);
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
static TAutoConsoleVariable<int32> CVarNukeSplit(TEXT("azr.CloudPass.NukeSplit"), 1, TEXT("1＝引爆後，碰不到洞、火光也看不出來的點用沒有核爆的那份著色器；0＝整個畫面都用核爆那份"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarDots(TEXT("azr.CloudPass.Dots"), 1, TEXT("1＝隔著點算之後，收掉畫面上「一點亮一點暗」交錯的那一份（導演 12-27 18:55：「1/4 1/8 那個為什麼能明顯看出間隔點？」）；留給下一格沿用的那份不動。0＝不收，只給對照用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarNoAA(TEXT("azr.CloudPass.NoAA"), 1, TEXT("預設 1。1＝抗鋸齒（TSR）不作用在雲、煙塵、水氣、海面上（導演 12-12、12-27 19:02）：TSR 跑完後，它們佔的那幾成換回 TSR 以前的這一格；島、飛機、火光和它們的邊照舊有。0＝全部照套"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarStill(TEXT("azr.CloudPass.Still"), 1, TEXT("預設 1。1＝雲和海的遠霧、扣光照沒偏的鏡頭算（不套抗鋸齒時引擎每一格偏的那一點不算進去），整排海平線才不會每格一起變亮變暗；0＝以前的樣子，對照用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarStride(TEXT("azr.CloudPass.Stride"), 2, TEXT("1＝每格每個像素都算；2＝每格算四分之一的像素，四格補滿，其餘照雲的移動沿用上一格【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarScale(TEXT("azr.CloudPass.Scale"), 1.f, TEXT("雲用畫面的幾成大小算（寬、高各乘），算完再照遠近放大回來；1＝照畫面大小。網頁版「高」是 .8。試作，要導演看過並排才可以改預設。核爆、震波、認可的日落雲照舊用原大小"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRest(TEXT("azr.CloudPass.Rest"), 0, TEXT("遠的雲、空的天慢一點重算：輪到要算的點，幾輪才真的重算一次（2、4），其他輪把上一格的搬過來。0＝每輪都算。近的雲、機身和島的輪廓旁邊、剛轉進畫面的一律照算；核爆、按住改時間時整個停用【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRestKm(TEXT("azr.CloudPass.RestKm"), 1.5f, TEXT("azr.CloudPass.Rest 用：附近的雲都離鏡頭幾公里以上才能歇【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRedoPx(TEXT("azr.CloudPass.RedoPx"), -1.f, TEXT("核爆推雲：上一格對不上的點，這一格的雲真的被推著走超過幾個像素才重算；沒怎麼動的跟平常飛行一樣用四周補。-1＝一律重算"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarListLog(TEXT("azr.CloudPass.ListLog"), 0, TEXT("1＝記錄寫出這一格有幾成的點是名單上真的重算的（量省多少用，計時的時候不要開）"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarSparse(TEXT("azr.CloudPass.Sparse"), 1.f, TEXT("預設 1（導演 12-27 17:06：「雲1/8」）。隔著點算、中間用過渡（導演 12-27「雲1/8」「第一排 010101 第二排要 101010」）：1＝每格只算八分之一的點，棋盤交錯，其餘用上下左右和上一格補；0～1 之間（例如 .1）＝差不到這個比例才補，差得多的照舊細算；0＝每格算四分之一。Stride 2 才作用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarSkyPart(TEXT("azr.CloudPass.SkyPart"), 0, TEXT("海面倒影那份雲，一條視線最多分幾格走完（2～8）；0、1＝一格走完。一次只有一千多點，時間都在等最長的那條，集中在更新的那幾格（ROG 01-02：顯示卡最慢 1% 多 1.5 毫秒）。一次多拿幾排、分幾格走，總份量、幾秒一輪、結果都一樣。有核彈、換鏡頭時照舊【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarSkyCoarse(TEXT("azr.CloudPass.SkyCoarse"), 0, TEXT("天空拍攝（海面倒影、天空光）的雲用粗的設定：擋掉 95% 就停、隔遠一點才打光、不加小鼓包，同機身實景；0＝照原本"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarAirTable(TEXT("azr.CloudPass.AirTable"), 0, TEXT("2＝同 1，但只在太陽 8 度以上（低太陽時太陽旁有直條紋）；1＝雲底下的空氣少掉的光先在小圖上加好，每一點讀 2 次；0＝每一點沿視線走 14 段"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarThinLen(TEXT("azr.CloudPass.ThinLen"), 60.f, TEXT("Thin 開著時一層最長幾公尺：越長打光越少，太長遠雲的邊緣會偏暗【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarThinLight(TEXT("azr.CloudPass.ThinLight"), 0.f, TEXT("在薄雲裡面時隔幾倍才打一次光（2 或 3）；雲面和濃雲不受影響；0＝照原本【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarThin(TEXT("azr.CloudPass.Thin"), 0.f, TEXT("薄雲最多分幾層打光（3、4、6），薄的地方走過一段距離後只讀平均濃度；0＝照原本。看得到飛機、火球附近的像素不作用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarStepK(TEXT("azr.CloudPass.StepK"), 1.5f, TEXT("預設 1.5（同 Core；600 m 內仍照 1 倍）。雲面取樣間隔的倍數，越大越快、越粗【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarStats(TEXT("azr.CloudPass.Stats"), 0, TEXT("核對用：1＝每 4 格把全畫面平均每個像素取樣幾次寫進記錄（會變慢，量速度時要關）"), ECVF_RenderThreadSafe);

// 日落的霧要濃，天空和海平線才好看；同一份霧蓋在島和近海上，島就亮成一片灰，影子到不了導演定的 20%。只收島、海前面 60 km 內；鏡頭 1,000～3,000 m 漸漸不收【提案】
static TAutoConsoleVariable<float> CVarAirLow(TEXT("azr.AirLow"), .3f, TEXT("太陽 4 度以下，島、近海前面的空氣收薄成幾成；10 度以上不收。1＝照舊。改了要重看 azr.IsleFillLow（影子補光）"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarUnder(TEXT("azr.CloudPass.UnderShade"), .5f, TEXT("白天在雲底下飛時，雲底下的空氣少掉幾成光（不然海平線上會堆出一條亮白帶）；0＝不扣【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarUnderLow(TEXT("azr.CloudPass.UnderShadeLow"), 1.f, TEXT("太陽 8 度以下時，被雲海擋住陽光的空氣扣掉直接照到的那份光；1＝全扣、0＝不扣"), ECVF_RenderThreadSafe);

static TAutoConsoleVariable<float> CVarFake(TEXT("azr.CloudPass.FakeKm"), 120.f, TEXT("多少公里以外改畫便宜的雲，一路畫到海平線；1000＝全部畫立體雲【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRing(TEXT("azr.CloudRing"), 1, TEXT("海平線那圈預先畫好的雲（導演 12-27，23:31 要預設打開、日落也開）。1＝任何時刻都用：交接距離以外讀圈圖，不再一路真的畫到底。2＝只有白天、夜裡用，太陽 15 度以下慢慢退、10 度到 −6 度不用，−9 度以下全用（查日落問題時對照）。0＝不用，畫面和沒有這個功能時一樣"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRingKm(TEXT("azr.CloudRing.Km"), 60.f, TEXT("真的雲畫到幾公里，再遠讀圈圖【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRingFarKm(TEXT("azr.CloudRing.FarKm"), 1500.f, TEXT("圈裡的雲最遠畫到幾公里。120 km 外一步 1.2 km，擋滿就停；交給平均樣子化開，不能停太近，不然高空的海平線下會空一條【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRingSeaHaze(TEXT("azr.CloudRing.SeaHaze"), 0.f, TEXT("低空時海平線下 .25 度的貼海霧幾成。假雲已經直接壓在海平線上，預設不用（導演 12-27 23:37）；留著對照"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRingOnly(TEXT("azr.CloudRing.Only"), 0.f, TEXT("雲端拍單張用：整份重畫時只畫鏡頭左右各幾度；0＝整圈（遊戲裡一律 0）"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRingSec(TEXT("azr.CloudRing.Sec"), 2.2f, TEXT("幾秒重畫完一整圈。太陽最快每分鐘 2.5 度，2.2 秒走不到 .1 度【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRingSlow(TEXT("azr.CloudRing.Slow"), 0.f, TEXT("只是太陽動了才重畫時，幾秒慢慢畫完一整圈，每格份量約剩三分之一；飛遠、高度差太多、登場、核彈的洞、拉時刻、太陽 10 度以下照舊照 azr.CloudRing.Sec。0＝一律照 Sec。依據：第一關空戰 32 次重畫有 27 次是太陽走了 .3 度（8 倍速 9 秒就到）。ROG 01-02 量 6 對 0：整格 .00±.08，沒省，所以預設 0【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarSweep(TEXT("azr.Sweep"), 0, TEXT("只給量時間用，畫面會不對：把整項關掉，數字相加。1 近的雲走視線那一步、2 遠雲圈不再重畫、4 機身調色（AzrPlaneTone）"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRingStiff(TEXT("azr.CloudRing.Stiff"), 4.5f, TEXT("快速爬升、俯衝穿過雲的高度時，遠雲不准被拉成直立刷毛：換算仰角時，鏡頭和圈的高度差超過 200 m 的部分乘這個數，雲就當成離得更遠那麼多；會飛到雲另一邊時，圈也直接畫在另一邊。0＝舊做法（ROG 01-02 爬升 3,880～4,700 m 看得到刷毛）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRingYield(TEXT("azr.CloudRing.Yield"), 0, TEXT("1＝這一格要拍機身反光，畫到一半的遠雲圈就停一格，兩件貴的事不擠在同一格（ROG 01-02：拍反光多 1.9～3.0 毫秒、畫圈多 1.6～3.5，最慢的格就是撞在一起）。停的那格不補趕，整圈晚一點換好；核彈的洞、換鏡頭、拉時刻、登場照舊不等。0＝照舊"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRingSunDeg(TEXT("azr.CloudRing.SunDeg"), .3f, TEXT("太陽走幾度才重畫遠雲圈（.1～.9；10 度以下的太陽照舊 .1 度）。太陽 8 倍速時 .3 度＝每 9 秒重畫一圈，ROG 01-03 空戰平飛時每 9 秒一次的就是它；.8 度約 24 秒，改由飛了多遠決定。1 度以上會整圈一格重畫，所以最多 .9【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRingCalm(TEXT("azr.CloudRing.Calm"), 0, TEXT("1＝遠雲圈少重畫幾次：太陽走 1 度才換（原本 .3）、平的距離 2,500 m（原本 azr.CloudRing.Keep 的 1,500）、高度差到鏡頭離雲高度的兩成才換（至少 200 m）。太陽 10 度以下、登場、核彈的洞照舊。依據：第一關空戰路線模擬，在畫的格 25% 變約一成【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarRingKeep(TEXT("azr.CloudRing.Keep"), 1500.f, TEXT("圈圖畫好就存著當貼圖讀，鏡頭離開它的中心幾公尺（平的距離）才重畫。0＝舊做法，離開 200 m、太陽動 .02 度就重畫，飛行中等於每格都在畫。依據：舊做法換上場的那份，中心本來就可能在鏡頭前面 2,500 m（預測的上限），讀的時候照每一格存的距離修正方向；1,500 m 再加重畫那兩秒多飛的，仍在那個範圍附近【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarHiRing(TEXT("azr.CloudHiRing"), 12.f, TEXT("預設 12。中層雲幾公里外改讀存好的貼圖，跟著海平線那圈一起畫、飛遠才重畫；0＝每格真的算。鏡頭在 5,700 m 以下、沒有核彈時才用"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarHiRingCi(TEXT("azr.CloudHiRing.Ci"), 30.f, TEXT("卷雲幾公里外改讀存好的貼圖"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarHiRingFix(TEXT("azr.CloudHiRing.Fix"), 1, TEXT("1＝照每一點的雲真的多高換算，鏡頭離開存的位置雲才不會偏；0＝當整層雲一樣高（只給比對）"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRingAhead(TEXT("azr.CloudRing.Ahead"), 1, TEXT("登場鏡頭切過去之前，先把那邊的遠雲畫好（遊戲提早幾秒就知道要切去哪裡）：1＝開；0＝切的那格才處理，高度差太多就整圈重畫，卡約 200 毫秒"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRingCut(TEXT("azr.CloudRing.Cut"), 1, TEXT("鏡頭一格換到別的地方（登場鏡頭切過去、切回飛機）時：1＝切回來就用回原來那圈，切過去時先用手上這圈、分兩秒換成新的；0＝舊做法，那一格把整圈和海面倒影的雲全部重畫，卡約 300 毫秒"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRingPart(TEXT("azr.CloudRing.Part"), 8, TEXT("圈圖一條分幾格走完（2～8）；0、1＝一格走完。最遠的視線要走上千步，別的點早就走完、整張顯示卡都在等它；分開走、同時走好幾條，一格就不會多出一大截。算的東西一樣。整份重畫時照舊一格走完【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRingPartN(TEXT("azr.CloudRing.PartN"), 192, TEXT("Part 開時，一條在一格裡最多走幾步（打一次光算 12 步）；最後一格走到完。雲端數 8 條：平均 82 步，最多 1,383 步【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRingAsync(TEXT("azr.CloudRing.Async"), 0, TEXT("1＝圈圖放到顯示卡的另一條隊伍畫，和近的雲、合成、後製同時跑；0＝排在近的雲前面畫。算的東西一樣，顯示卡不支援就照舊。整份重畫那一格照舊排隊，當格就要用。ROG 01-01 短飛鎖 60：整格省約 .75 毫秒、多約 7 瓦【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarRingBatch(TEXT("azr.CloudRing.Batch"), 1, TEXT("圈圖湊滿幾條才一次送去畫；1＝有一條就畫一條。ROG 12-30：一條改兩條，圈的毫秒只多兩成。可是圈和近的雲同時在跑，整格只差 .6～1.4 毫秒，而且會一張快一張慢，所以預設不湊，留著量圈的上限【提案】"), ECVF_RenderThreadSafe);
// 認可的那片日落雲（AzrCloudKit.usf）
static TAutoConsoleVariable<float> CVarKitIn(TEXT("azr.CloudKit.In"), .003f, TEXT("雲裡一步＝離鏡頭距離的幾倍【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarKitOut(TEXT("azr.CloudKit.Out"), .008f, TEXT("雲外一步＝離鏡頭距離的幾倍【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarKitLight(TEXT("azr.CloudKit.Light"), .05f, TEXT("擋掉多少光才往太陽算一次遮光【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarKitMin(TEXT("azr.CloudKit.Min"), 4.f, TEXT("最短一步幾公尺。8 的時候 2.5 公里內的薄雲是一片細沙（12-31 查證）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarKitSkip(TEXT("azr.CloudKit.Skip"), 1, TEXT("1＝沒有雲的地方不讀圖、一次跨過去（讀圖少三到六成，畫面一樣）；0＝每一步都讀，拿來比毫秒"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarKitFine(TEXT("azr.CloudKit.Fine"), 1, TEXT("1＝近雲取樣加密（最短一步 4 公尺、近處打光密一倍、差 .08 就真的算）；0＝退回 12-31 加密之前的 24e4e315（8 公尺、.2），拿來比毫秒"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarKitThr(TEXT("azr.CloudKit.Sparse"), .08f, TEXT("隔著點算，跟隔壁差超過幾成的點（雲的金邊）真的算；.2 的時候剛穿出雲頂那條雲脊是一粒粒粉紅小點（12-31 查證）；1＝一律用補的，金邊會有斷斷續續的點【提案】"), ECVF_RenderThreadSafe);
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
	SHADER_PARAMETER(float, LookUp)
	SHADER_PARAMETER(FVector3f, SunDir)
	SHADER_PARAMETER(float, FarNight)
	SHADER_PARAMETER(float, HighOn)
	SHADER_PARAMETER(float, LidPass)
	SHADER_PARAMETER(float, MidTight)
	SHADER_PARAMETER(float, MidPts)
	SHADER_PARAMETER(float, CiLite)
	SHADER_PARAMETER(float, MidThin)
	SHADER_PARAMETER(float, MidShare)
	SHADER_PARAMETER(float, RedoneOn)
	SHADER_PARAMETER(FVector3f, KitSky)
	SHADER_PARAMETER(FVector3f, KitTint)
	SHADER_PARAMETER(FVector3f, KitRain)
	SHADER_PARAMETER(FVector4f, DisA0)
	SHADER_PARAMETER(FVector4f, DisB0)
	SHADER_PARAMETER(FVector4f, DisA1)
	SHADER_PARAMETER(FVector4f, DisB1)
	SHADER_PARAMETER(FVector3f, DisFireAt)
	SHADER_PARAMETER(FVector3f, DisFire)
	SHADER_PARAMETER(float, DisFireW)
	SHADER_PARAMETER(int32, BeamN)
	SHADER_PARAMETER_ARRAY(FVector4f, BeamA, [12])
	SHADER_PARAMETER_ARRAY(FVector4f, BeamB, [12])
	SHADER_PARAMETER_ARRAY(FVector4f, BeamC, [12])
	SHADER_PARAMETER_ARRAY(FVector4f, BeamD, [12])
	SHADER_PARAMETER_ARRAY(FVector4f, BeamE, [12])
	SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float4>, BeamTex)
	SHADER_PARAMETER_SAMPLER(SamplerState, BeamSmp)
	SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float4>, BeamLit)
	SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float2>, TearTex)
	SHADER_PARAMETER(FVector4f, BeamOpt)
	SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float2>, BeamWide)
	SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float4>, BeamMove)
	SHADER_PARAMETER_SAMPLER(SamplerState, BeamWrap)
	SHADER_PARAMETER(FVector4f, BeamWin)
	SHADER_PARAMETER_ARRAY(FVector4f, LampAt, [4])
	SHADER_PARAMETER_ARRAY(FVector4f, Lamp, [4])
	SHADER_PARAMETER(int32, LampN)
	SHADER_PARAMETER(float, LampSee)
	SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float4>, FlowTex)
	SHADER_PARAMETER_SAMPLER(SamplerState, FlowSmp)
	SHADER_PARAMETER(float, FlowT)
	SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
	SHADER_PARAMETER_STRUCT_REF(FBlueNoise, BlueNoise)
END_SHADER_PARAMETER_STRUCT()

/** 0＝沒有核彈，整段沒有編進去；2＝一顆、還沒開始恢復（引爆後 36 秒內），不編兩片雲混合；1＝全部都有，加上 ANZU 的光束（AzrCloudDisturb.ush）；3＝只有光束，只有畫面的雲用（AzrCloudBeam.ush） */
class FAzrCloudDisturbDim : SHADER_PERMUTATION_RANGE_INT("AZR_DISTURB", 0, 4);
/** 雲隨時間變形，同上 */
class FAzrCloudFlowDim : SHADER_PERMUTATION_BOOL("AZR_FLOW");

bool Supported(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5) && !IsMobilePlatform(P.Platform); }

class FAzrCloudAuxCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudAuxCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudAuxCS, FGlobalShader);
	class FFace : SHADER_PERMUTATION_BOOL("AZRP_FACE");
	class FThrough : SHADER_PERMUTATION_BOOL("AZRP_THROUGH");
	using FPermutationDomain = TShaderPermutationDomain<FFace, FThrough, FAzrCloudDisturbDim>;
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float4>, OutAux)
		SHADER_PARAMETER(FUintVector3, AuxDim)
		SHADER_PARAMETER(uint32, AuxZ)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { const FPermutationDomain D(P.PermutationId); return Supported(P) && !(D.Get<FFace>() && D.Get<FThrough>()) && D.Get<FAzrCloudDisturbDim>() < 3 && (D.Get<FThrough>() || D.Get<FAzrCloudDisturbDim>() == 0); }      // 只有 HighTab 要帶核彈的洞
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_AUX"), 1); E.SetDefine(TEXT("AZR_FLOW"), 0); }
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


/** ANZU 震盪束的網格：一發一塊（AzrCloudBeam.ush） */
class FAzrCloudBeamCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudBeamCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudBeamCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float4>, OutBeam)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float4>, OutLit)
		SHADER_PARAMETER(int32, BeamK)
		SHADER_PARAMETER(int32, BeamTurn)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E)
	{
		FGlobalShader::ModifyCompilationEnvironment(P, E); for (const TCHAR* N : {TEXT("AZRP_AUX"), TEXT("AZRP_BEAMGEN")}) E.SetDefine(N, 1); for (const TCHAR* N : {TEXT("AZR_DISTURB"), TEXT("AZR_FLOW")}) E.SetDefine(N, 0);
	}
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudBeamCS, "/Project/AzrWeather/AzrCloudPass.usf", "BeamCS", SF_Compute);

/** 所有缺口合成一張跟著鏡頭走的大網格：雲每步只讀一次，幾道溝都一樣快（導演 1/1 14:28） */
class FAzrCloudBeamMergeCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudBeamMergeCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudBeamMergeCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float2>, OutWide)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float4>, OutMove)
		SHADER_PARAMETER(FIntVector4, MergeAt)
		SHADER_PARAMETER(uint32, MergeMask)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FAzrCloudBeamCS::ModifyCompilationEnvironment(P, E); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudBeamMergeCS, "/Project/AzrWeather/AzrCloudPass.usf", "BeamMergeCS", SF_Compute);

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
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P) && FPermutationDomain(P.PermutationId).Get<FAzrCloudDisturbDim>() < 3; }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_LIGHT"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudLightCS, "/Project/AzrWeather/AzrCloudPass.usf", "LightCS", SF_Compute);

/** 從一點往 16 個方向看，隔著雲各看得到多遠（AzrCloudAsk） */
class FAzrCloudProbeCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudProbeCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudProbeCS, FGlobalShader);
	using FPermutationDomain = TShaderPermutationDomain<FAzrCloudFlowDim>;
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_BUFFER_UAV(RWBuffer<float>, OutProbe)
		SHADER_PARAMETER(FVector3f, ProbeFrom)
		SHADER_PARAMETER_ARRAY(FVector4f, ProbeTo, [16])
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_LIGHT"), 1); E.SetDefine(TEXT("AZRP_PROBE"), 1); E.SetDefine(TEXT("AZR_DISTURB"), 0); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudProbeCS, "/Project/AzrWeather/AzrCloudPass.usf", "ProbeCS", SF_Compute);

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
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P) && FPermutationDomain(P.PermutationId).Get<FAzrCloudDisturbDim>() < 3; }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_MIDTAU"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudMidCS, "/Project/AzrWeather/AzrCloudPass.usf", "MidCS", SF_Compute);

/** 中層雲「哪裡有雲」的立體圖（azr.CloudPass.MidMap，AzrCloudMidMap.ush） */
class FAzrCloudMapCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudMapCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudMapCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float>, OutTau)
		SHADER_PARAMETER(FIntPoint, MapAt)
		SHADER_PARAMETER(FIntPoint, MapFrom)
		SHADER_PARAMETER(FIntPoint, MapSize)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_MIDMAP"), 1); E.SetDefine(TEXT("AZR_DISTURB"), 0); E.SetDefine(TEXT("AZR_FLOW"), 0); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudMapCS, "/Project/AzrWeather/AzrCloudPass.usf", "MapCS", SF_Compute);

class FAzrCloudCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudCS, FGlobalShader);
	class FStats : SHADER_PERMUTATION_BOOL("AZRP_STATS");
	class FCube : SHADER_PERMUTATION_BOOL("AZRP_CUBE");
	class FRing : SHADER_PERMUTATION_BOOL("AZRP_RING");      // 畫海平線那圈預先畫好的雲
	class FLamps : SHADER_PERMUTATION_BOOL("AZRP_LAMPS");      // 只有爆炸、尾焰的燈，沒有核爆
	class FPart : SHADER_PERMUTATION_BOOL("AZRP_RINGPART");      // 圈一條分幾格走完（azr.CloudRing.Part）
	using FPermutationDomain = TShaderPermutationDomain<FStats, FCube, FRing, FAzrCloudDisturbDim, FAzrCloudFlowDim, FLamps, FPart>;
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, Tau0)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, Tau1)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, TauP0)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, TauP1)
		SHADER_PARAMETER(FVector3f, TauK)
		SHADER_PARAMETER_SAMPLER(SamplerState, TauSmp)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D, FaceTex)
		SHADER_PARAMETER(float, FaceOn)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D, ThrTex)
		SHADER_PARAMETER(float, ThrOn)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, MidMap)
		SHADER_PARAMETER(float, MidMapOn)
		SHADER_PARAMETER(float, MidOn)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, MidTau)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, MidTauB)
		SHADER_PARAMETER(float, MidMix)
		SHADER_PARAMETER_SAMPLER(SamplerState, MidSmp)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float4>, OutCloud)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float>, OutDist)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float4>, OutFront)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float>, OutFrontDist)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float2>, SmokeTex)
		SHADER_PARAMETER(FIntPoint, SmokeMax)
		SHADER_PARAMETER(float, SmokeOn)
		SHADER_PARAMETER(int32, BeamSplit)
		SHADER_PARAMETER(float, BeamSkip)
		SHADER_PARAMETER(FUintVector2, TileMin)
		SHADER_PARAMETER(FVector4f, AaJit)
		SHADER_PARAMETER(FUintVector2, TileMax)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER(FVector4f, RingM)
		SHADER_PARAMETER(float, RingTop)
		SHADER_PARAMETER(uint32, RingHi)
		SHADER_PARAMETER(FVector4f, HiM)
		SHADER_PARAMETER(FVector4f, HiRA)
		SHADER_PARAMETER(FVector4f, HiRB)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, HiTA)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, HiTB)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, HiHA)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, HiHB)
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
		SHADER_PARAMETER(float, RingStiff)
		SHADER_PARAMETER(float, RingW)
		SHADER_PARAMETER(uint32, CubeFace)
		SHADER_PARAMETER(float, CubeSize)
		SHADER_PARAMETER(FVector3f, CubeCam)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D, CubeAP)
		SHADER_PARAMETER(uint32, Stride)
		SHADER_PARAMETER(FUintVector2, Offset)
		SHADER_PARAMETER(uint32, Sparse)
		SHADER_PARAMETER(uint32, Parity)
		SHADER_PARAMETER_RDG_BUFFER_SRV(StructuredBuffer<uint>, SparseList)
		RDG_BUFFER_ACCESS(SparseArgs, ERHIAccess::IndirectArgs)
		SHADER_PARAMETER_RDG_BUFFER_UAV(RWStructuredBuffer<uint>, OutNear)
		SHADER_PARAMETER(uint32, NearW)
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
		SHADER_PARAMETER(FVector4f, OldPhase)
		SHADER_PARAMETER(FVector4f, OldK)
		SHADER_PARAMETER(float, OldOcc)
		SHADER_PARAMETER(float, LightTau)
		SHADER_PARAMETER_TEXTURE(Texture3D, VolSun)
		SHADER_PARAMETER(FVector4f, SunVol)
		SHADER_PARAMETER_RDG_BUFFER_SRV(StructuredBuffer<float>, OldRain)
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
		SHADER_PARAMETER(float, CiJump)
		SHADER_PARAMETER_RDG_BUFFER_UAV(RWStructuredBuffer<uint>, OutStats)
		SHADER_PARAMETER_RDG_BUFFER_UAV(RWStructuredBuffer<FUintVector4>, PartSt)
		SHADER_PARAMETER(FUintVector4, PartV)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { const FPermutationDomain D(P.PermutationId); return Supported(P) && !(D.Get<FPart>() && (!(D.Get<FRing>() || D.Get<FCube>()) || D.Get<FAzrCloudDisturbDim>() > (D.Get<FCube>() ? 0 : 2))) && int32(D.Get<FRing>()) + int32(D.Get<FCube>()) + int32(D.Get<FStats>()) + int32(D.Get<FLamps>()) <= 1 && !(D.Get<FAzrCloudDisturbDim>() == 3 && (D.Get<FRing>() || D.Get<FCube>())) && !(D.Get<FLamps>() && D.Get<FAzrCloudDisturbDim>() > 0); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_CLOUD"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudCS, "/Project/AzrWeather/AzrCloudPass.usf", "CloudCS", SF_Compute);

/** 導演認可的那片日落雲（AzrCloudKit.usf）：參數沿用上面那一份，只多雲的造形 */
class FAzrCloudKitCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudKitCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudKitCS, FGlobalShader);
	using FPermutationDomain = TShaderPermutationDomain<FAzrCloudDisturbDim, FAzrCloudCS::FLamps>;
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCS::FParameters, M)
		SHADER_PARAMETER_ARRAY(FVector4f, KitK, [20])
		SHADER_PARAMETER(FVector4f, KitPhase)
		SHADER_PARAMETER(FVector4f, KitMs)
		SHADER_PARAMETER(FVector4f, KitStep)
		SHADER_PARAMETER(float, KitSkip)
		SHADER_PARAMETER(float, KitFine)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { const FPermutationDomain D(P.PermutationId); return Supported(P) && !(D.Get<FAzrCloudCS::FLamps>() && D.Get<FAzrCloudDisturbDim>() > 0); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E)
	{
		FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_CLOUD"), 1); for (const TCHAR* N : {TEXT("AZR_FLOW"), TEXT("AZRP_CUBE"), TEXT("AZRP_RING"), TEXT("AZRP_RINGPART"), TEXT("AZRP_STATS")}) E.SetDefine(N, 0);
	}
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudKitCS, "/Project/AzrWeather/AzrCloudKit.usf", "KitCS", SF_Compute);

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
		SHADER_PARAMETER(FVector3f, PushAt)
		SHADER_PARAMETER(FVector4f, PushNow)
		SHADER_PARAMETER(FVector4f, PushWas)
		SHADER_PARAMETER(float, HistOk)
		SHADER_PARAMETER(FVector4f, AaJit)
		SHADER_PARAMETER(float, ResidOn)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, ResidTex)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float4>, OutResid)
		SHADER_PARAMETER(float, HistFast)
		SHADER_PARAMETER(float, FrontOn)
		SHADER_PARAMETER(float, Soft)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float2>, SmokeTex)
		SHADER_PARAMETER(FIntPoint, SmokeMax)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, BackTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, BackDist)
		SHADER_PARAMETER_RDG_BUFFER_UAV(RWStructuredBuffer<uint>, OutList)
		SHADER_PARAMETER(float, SparseThr)
		SHADER_PARAMETER(float, SparseRedo) SHADER_PARAMETER(float, RedoPx)
		SHADER_PARAMETER(uint32, Parity)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, PrevDepth)
		SHADER_PARAMETER_RDG_BUFFER_SRV(StructuredBuffer<uint>, WasNear)
		SHADER_PARAMETER(FVector4f, RestK)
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

/** 雲用小一點的畫面算（azr.CloudPass.Scale）：先縮小深度，算完再照遠近放大回原本大小 */
class FAzrCloudScaleCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudScaleCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudScaleCS, FGlobalShader);
	class FUp : SHADER_PERMUTATION_BOOL("AZRS_UP");
	using FPermutationDomain = TShaderPermutationDomain<FUp>;
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, SceneDepth)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, LowDepth)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float4>, LowCloud)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, LowDist)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float>, OutDepth)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float4>, OutCloud)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float>, OutDist)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER(FIntPoint, Size)
		SHADER_PARAMETER(FIntPoint, LowSize)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudScaleCS, "/Project/AzrWeather/AzrCloudScale.usf", "ScaleCS", SF_Compute);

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
/** 輪到要算的點，遠的先歇（azr.CloudPass.Rest）：搬上一格的過來，其餘排進名單真的算 */
class FAzrCloudRestCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudRestCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudRestCS, FGlobalShader);
	using FParameters = FAzrCloudReconCS::FParameters;
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_RECON"), 1); E.SetDefine(TEXT("AZRP_REST"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudRestCS, "/Project/AzrWeather/AzrCloudPass.usf", "RestCS", SF_Compute);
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

class FAzrCloudComposePS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudComposePS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudComposePS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, CloudTex)
		SHADER_PARAMETER(FVector2f, AaJit)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER(float, Cube)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, DistTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
		SHADER_PARAMETER(FVector2f, UnderK)
		SHADER_PARAMETER(FVector3f, UnderL)
		SHADER_PARAMETER(FVector2f, UnderZ)
		SHADER_PARAMETER(float, UnderKeep)
		SHADER_PARAMETER(float, UnderNear)
		SHADER_PARAMETER(float, CloudVeil)
		SHADER_PARAMETER(float, FarNight)
		SHADER_PARAMETER(float, RedoneOn)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, RingAS)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, RingBS)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, AboveTex)
		SHADER_PARAMETER_SAMPLER(SamplerState, RingSmp)
		SHADER_PARAMETER(FVector4f, RingV)
		SHADER_PARAMETER(float, KitSea)
		SHADER_PARAMETER(FVector3f, KitNight)
		SHADER_PARAMETER(FVector2f, RingTop)
		SHADER_PARAMETER(FVector3f, SunDir)
		SHADER_PARAMETER(float, CamZ)
		SHADER_PARAMETER(float, LookUp)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D, AirTex)
		SHADER_PARAMETER_SAMPLER(SamplerState, AirSmp)
		SHADER_PARAMETER(FVector2f, AirSize)
		SHADER_PARAMETER(FVector3f, BlastAt)
		SHADER_PARAMETER(FVector3f, BlastRgb)
		SHADER_PARAMETER(float, BlastDust)
		SHADER_PARAMETER(float, AirThin)
		SHADER_PARAMETER(FVector4f, GreyLid)
		SHADER_PARAMETER(FVector4f, GreyLidK)
		SHADER_PARAMETER(FVector2f, GreyWind)
		SHADER_PARAMETER_TEXTURE(Texture2D, GreyTex)
		SHADER_PARAMETER_SAMPLER(SamplerState, GreySmp)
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
		SHADER_PARAMETER(float, SeaFollowOld)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_SEASOFT"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrSeaSoftPS, "/Project/AzrWeather/AzrCloudPass.usf", "SeaSoftPS", SF_Pixel);

// 雲提早算時（azr.CloudPass.Async）海還沒畫，深度裡沒有海：先照海平面（高度 0 的平面）補上，不然低空看海的方向會讀到海後面的遠雲圈，海平線那排也會跟天混在一起
class FAzrCloudSeaDepthCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudSeaDepthCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudSeaDepthCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER(FIntPoint, ViewMax)
		SHADER_PARAMETER(float, CamCm)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float>, OutDepth)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_SEADEPTH"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudSeaDepthCS, "/Project/AzrWeather/AzrCloudPass.usf", "SeaDepthCS", SF_Compute);

// 雲底下的空氣少掉多少光，先在小圖上沿視線加好（畫面 1/8 寬、1/4 高、15 層），Compose 每一點只讀兩次
class FAzrCloudAirCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudAirCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudAirCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER(FVector2f, UnderK)
		SHADER_PARAMETER(FVector3f, UnderL)
		SHADER_PARAMETER(FVector2f, UnderZ)
		SHADER_PARAMETER(float, UnderKeep)
		SHADER_PARAMETER(float, CamZ)
		SHADER_PARAMETER(float, LookUp)
		SHADER_PARAMETER(FVector3f, CamM)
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
// 每個方位、海平線正上方看得到的顏色，先算成一小條給遠海讀（AzrCloudPass.usf 的 AzrP_AboveRead）
constexpr int32 kAboveN = 1024;
class FAzrCloudAbovePS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudAbovePS);
	using FParameters = FAzrCloudComposePS::FParameters;
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudAbovePS, FGlobalShader);
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FAzrCloudComposePS::ModifyCompilationEnvironment(P, E); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudAbovePS, "/Project/AzrWeather/AzrCloudPass.usf", "AbovePS", SF_Pixel);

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
		SHADER_PARAMETER(float, OldSky)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_VELOCITY"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudVelocityCS, "/Project/AzrWeather/AzrCloudPass.usf", "VelocityCS", SF_Compute);

// ---- 以下只在繪圖執行緒用
struct FState
{
	FAzrCloudPassInput In;
	FTextureReferenceRHIRef GreyTex;      // 雷雨頭上那片灰雲的厚薄圖；別的天空沒有
	FTextureReferenceRHIRef Tex[8];      // 最後兩張（VolSun、VolHi2）可以沒有
	FTextureRHIRef Fx[4];      // 給半透明特效讀的雲：顏色和透過率、距離，各兩張輪流（azr.CloudFxDirect）
	TRefCountPtr<IPooledRenderTarget> Tau[2], Aux, Flow;
	TRefCountPtr<IPooledRenderTarget> Tear;      // 切口撕開的樣子（192³、14 MB）：和下面那張同進退，只算一次
	uint32 BeamTurn = 0; int32 BeamLeft[12] = {}; float BeamOpen[12] = {};      // 每一發的網格是照缺口開幾成算的
	TRefCountPtr<IPooledRenderTarget> Lit;      // 裂開以後每格收到多少光、周圍多遠以內沒有雲（同 Beam 的格子，21 MB）：和 Beam 同進退
	TRefCountPtr<IPooledRenderTarget> Wide, Shift;      // 所有缺口合成的大網格：512×512×64 兩個 8 位元（34 MB）、256×256×32 半精度（17 MB）
	FVector4f BeamFrom[12], BeamTo[12];      // 每一塊上次是哪一發（起點、方向）：同一塊換了一發，兩張網格都要重算
	FIntPoint WideAt = FIntPoint::ZeroValue; float WideOpen[12] = {-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1};      // 上次的中心在第幾格；每一塊上次開著幾成，-1＝沒有
	TRefCountPtr<IPooledRenderTarget> Beam;      // 震盪束的網格，12 塊（192×48×576，42 MB）：有光束時才有，全部補滿就還回去
	int32 FlowZ = 0;      // 下一格從第幾層更新
	TRefCountPtr<IPooledRenderTarget> Thr; int32 ThrRow = 0; float ThrKind = 0.f; FVector3f ThrSun = FVector3f::ZeroVector; FVector2D ThrAt = FVector2D::ZeroVector; FRHITexture* ThrFrom[2] = {};      // 上層雲擋掉幾成陽光（azr.CloudPass.HighTab）、是照什麼算的
	TRefCountPtr<IPooledRenderTarget> Face; FRHITexture* FaceFrom = nullptr;      // 雲面朝哪邊（azr.CloudPass.FaceTab）、是照哪一張雲形算的
	FRHITexture* AuxFrom[2] = {};      // Aux 是照哪一張雲形、哪一張濃度算的：開機時貼圖可能先給一張空的代替，真的到了要重算
	FIntVector Dim = FIntVector::ZeroValue;
	TRefCountPtr<IPooledRenderTarget> FrontHist, FrontHistDist;      // 同下，蕈狀雲前面的雲那一份（只有核爆時）
	TRefCountPtr<FRDGPooledBuffer> WasNear;      // 每 16×16 點最近的雲從幾公尺開始
	TRefCountPtr<IPooledRenderTarget> Hist, HistDist, WasDepth;      // WasDepth＝同一格的場景深度，只有 azr.CloudPass.Rest 開著才留；WasNear 也是。 上一格的雲（每格只算四分之一像素時沿用）
	FVector LastCam = FVector::ZeroVector;      // cm
	float BeamWas = 1.0e9f;      // 上一格最新那發光束開砲後幾秒
	FVector4f LastDis = FVector4f(0, 0, 0, 0); FVector2f LastDisAt = FVector2f::ZeroVector;      // 上一格最新那顆核彈：低雲、上層雲洞半徑、還剩幾成推開；爆心
	FTextureRHIRef Hide; bool bHideClear = false;      // 雲完全擋住海的地方（海的材質讀）；bHideClear＝已經清成 0
	TRefCountPtr<IPooledRenderTarget> Low; uint32 LowFrame = 0;      // 上一格的雲縮小八倍：最透的透過率、最近的距離（m）；是第幾格畫的
	uint32 Phase = 0;
	uint32 CubeFrame = 0;
	TRefCountPtr<IPooledRenderTarget> Sky[6];      // 天空拍攝的雲，六面，自己存著一條一條更新
	int32 SkyRow = 0;      // 下一格從第幾排更新（六面接著算）
	bool bSkyFull = true;
	float SkyEl = -999.f; bool bSkyJump = false;      // 上一格的太陽仰角；上一格時刻是不是突然跳了
	int32 Row[2] = {};      // 兩份各自下一格從第幾排更新
	uint32 LightFrame = 0;
	TRefCountPtr<IPooledRenderTarget> Mid;      // 中層雲往太陽的立體圖（azr.CloudPass.MidCache）；MidKind＝照哪一種分布算的、MidRow＝下一格從第幾排更新
	float MidKind = 0.f;
	int32 MidRow = 0;
	// 平常不直接改正在看的那張：畫面從 Mid 慢慢換到 MidB，同時在 MidC 算下一張；一輪算完，三張往前輪一格。所以沒有一排一排跳的地方
	TRefCountPtr<IPooledRenderTarget> MidB, MidC;
	float MidMix = 0.f;
	FVector3f MidSun = FVector3f::ZeroVector, MidAim = FVector3f::ZeroVector;      // 上一輪開始時的光源方向（零＝還沒有）、正在算的這張照哪個方向
	// 「哪裡有雲」的立體圖：MapAt＝照鏡頭在第幾格算的、MapRow＝第一次算到第幾排（512＝全好了，才能用）、MapFrom＝照哪兩張圖算的
	TRefCountPtr<IPooledRenderTarget> Map;
	FIntPoint MapAt = FIntPoint::ZeroValue; int32 MapRow = 0; FRHITexture* MapFrom[2] = {};
	void MidDrop() { MidB.SafeRelease(); MidC.SafeRelease(); MidMix = 0.f; MidSun = FVector3f::ZeroVector; }
	// 太陽、月亮換手（azr.CloudPass.LightSwap）：新的光在 TauNew 慢慢算，算完以前整份沿用舊的方向和資料
	TRefCountPtr<IPooledRenderTarget> TauNew[2], MidNew;
	TRefCountPtr<IPooledRenderTarget> TauPrev[2];      // 核彈推開雲時：每一排上一次算的，畫面從它慢慢走到 Tau
	bool bHold = false; int32 HoldRow = 0;
	FVector3f NewSun = FVector3f::ZeroVector, HoldSun = FVector3f::ZeroVector, GoalSun = FVector3f::ZeroVector;      // 導演程式這一格給的、沿用中的、正在算的
	FVector4f NewAway = FVector4f(0, 0, 0, 0), HoldAway = FVector4f(0, 0, 0, 0);
	// 海平線那圈雲：上一份、這一份、正在畫的
	struct FRing { TRefCountPtr<IPooledRenderTarget> Hi, HiZ; FVector4f HiRow = FVector4f(0, 0, 0, 0); FVector2f HiKm = FVector2f::ZeroVector; TRefCountPtr<IPooledRenderTarget> Tex, Dist, Soft; FVector At = FVector::ZeroVector; float Top = 0.f; FVector3f Sun = FVector3f::ZeroVector; bool bDone = false; int32 Ahead = 0; } Ring[2];      // 1＝正在用的、0＝上一份。混完（RingMix＝1）上一份就沒人讀了，新的直接畫在它上面，所以兩份就夠，不用第三份。At＝中心（雲的座標：東、北、高，m）
	int32 RingStrip = -1;      // 正在畫的那份畫到第幾條；-1＝沒有在畫
	FVector AheadAt = FVector::ZeroVector; uint32 AheadFrame = 0; int32 AheadKind = 0; bool bRingAhead = false;      // 鏡頭快要切到哪裡（東、北、高，m）、哪一格說的、1＝切去演出 2＝切回飛機；正在畫的這份是不是給那邊用的
	TRefCountPtr<FRDGPooledBuffer> RingPart; int32 RingTail = 0; uint8 RingAge[16] = {};      // 分幾格走的那幾條：走到哪裡、還沒走完的從第幾條起、各走了幾格
	TRefCountPtr<FRDGPooledBuffer> SkyPart; int32 SkyAge = 0, SkyParts = 0, SkyNum = 0; FVector SkyFrom = FVector::ZeroVector; FVector3f SkyCamM = FVector3f::ZeroVector;      // 倒影的雲分幾格走的那一條：走到哪裡、走了幾格、分幾格（0＝沒有）、幾排、開始走時的位置
	float SkyOwe = 0.f, LightOwe = 0.f;      // 照秒數更新時欠了幾排，湊滿 8 排才送一次
	float RingMix = 1.f, RingOwe = 0.f;
	bool bRingCut = false; int32 RingPark = 0, SkyHurry = 0;      // Cut＝這一格鏡頭換了地方；Park＝1：正在畫切過去那裡的、2：畫好了，上一份是切走以前那裡的，先別蓋掉；SkyHurry＝倒影的雲還有幾排要趕
	FVector4f RingDisA[2] = {FVector4f(0, 0, 0, 0), FVector4f(0, 0, 0, 0)}, RingDisB[2] = {FVector4f(0, 0, 0, 0), FVector4f(0, 0, 0, 0)};      // 正在畫（剛畫完）的這一圈照哪一刻的核彈洞；沒碰到圈＝0
	TStaticArray<FVector3f, 6> RingSky{InPlace, FVector3f::ZeroVector};      // 開始畫這一圈時的天光（核爆的橘光會照亮天空，再慢慢退）
	bool bRingFull = true, bRingAgain = false, bRingHole = false, bRingUrge = true; int32 RingWhy = 0;      // Why＝為什麼換新（紀錄用，RenderRing 裡有對照）。Urge＝這一份要趕著畫完（不照 azr.CloudRing.Slow）。Again＝照平常一條一條換一份新的
	FVector RingLast = FVector::ZeroVector, RingVel = FVector::ZeroVector;      // 上一格鏡頭在哪裡、飛多快（m/s）
	bool bRingSeen = false, bRingReady = false;      // 有沒有上一格；這一份能不能用了（日落停掉一陣子，要重畫一圈才能用）
	float RingEl = 0.f, RingW = 0.f;      // 上一格太陽多高（度）；圈雲開幾成
	TRefCountPtr<FRDGPooledBuffer> OldRain;      // 以前的陰雨天：雨下在哪裡
	FVector2f HiWas = FVector2f::ZeroVector;      // 遠處的上層雲：上一格要存的是幾公里外
	FVector2f RingKm = FVector2f::ZeroVector;      // 照哪個交接距離畫的
	FVector3f RingSun = FVector3f::ZeroVector;
	FVector3f SunWas = FVector3f::ZeroVector; int32 Glide = 0; uint32 SunFrame = 0; bool bRingCatch = false;      // 按住改時間：太陽一格走不到半度、可是一直走。Glide＝還要當作在滑幾格；bRingCatch＝圈還在追，追上以前不整圈重畫
	FRHITexture* RingFrom[8] = {};      // 圈是照哪幾張雲畫的
	FVector3f BakedSun = FVector3f::ZeroVector;      // 上一格的光源方向
	FVector2D LastWind = FVector2D::ZeroVector;      // 上一格的風位移（m，X＝北、Y＝東）
	FVector2D BakedAt = FVector2D::ZeroVector;      // 上一格鏡頭在雲座標的哪裡（m）
};
FState& G = *new FState;      // 不解構：主函式跑完才輪到全域變數收尾，那時顯示卡那邊早就關了，去減引用計數會當掉（ROG 12-31，結束碼 777003）

// 「往哪邊看得最遠」（AzrCloudAsk）：遊戲問一次，這裡算一次，過幾格從顯示卡讀回來
struct FProbe { uint32 Id = 0; FVector3f From = FVector3f::ZeroVector; FVector4f To[16]; } GProbe;      // Id＝0：沒有人在問
TUniquePtr<FRHIGPUBufferReadback>& GProbeBack = *new TUniquePtr<FRHIGPUBufferReadback>; FCriticalSection GProbeLock; uint32 GProbeAsked = 0, GProbeDone = 0; TArray<float> GProbeSee;
void RunProbe(FRDGBuilder& GB, FGlobalShaderMap* Map, const FAzrCloudCommon& C)
{
	if (GProbe.Id == 0) return;
	if (GProbeBack)
	{
		if (!GProbeBack->IsReady()) return;
		const float* See = static_cast<const float*>(GProbeBack->Lock(16 * sizeof(float))); { FScopeLock Lock(&GProbeLock); GProbeSee = TArray<float>(See, 16); GProbeDone = GProbe.Id; }
		GProbeBack->Unlock(); GProbeBack.Reset(); GProbe.Id = 0; return;
	}
	FRDGBufferRef Buf = GB.CreateBuffer(FRDGBufferDesc::CreateBufferDesc(sizeof(float), 16), TEXT("Azr.CloudProbe")); FAzrCloudProbeCS::FPermutationDomain Perm; Perm.Set<FAzrCloudFlowDim>(C.FlowT > 0.f); const TShaderMapRef<FAzrCloudProbeCS> CS(Map, Perm);
	FAzrCloudProbeCS::FParameters* X = GB.AllocParameters<FAzrCloudProbeCS::FParameters>(); X->C = C; X->OutProbe = GB.CreateUAV(Buf, PF_R32_FLOAT); X->ProbeFrom = GProbe.From; for (int32 I = 0; I < 16; I++) X->ProbeTo[I] = GProbe.To[I];
	ClearUnusedGraphResources(CS, X); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("ProbeCS"), CS, X, FIntVector(1, 1, 1));
	GProbeBack = MakeUnique<FRHIGPUBufferReadback>(TEXT("Azr.CloudProbe")); AddEnqueueCopyPass(GB, GProbeBack.Get(), Buf, 16 * sizeof(float));
}

constexpr int32 kFullSplit = 16;      // 整份重算時分幾次送出

// 鏡頭在「哪裡有雲」那張圖的第幾格（不繞回）。同 AzrCloudMidMap.ush 的 AzrQ_Uv
constexpr int32 kMapN = 512, kMapZ = 16;
FIntPoint MapCell(const FVector3f& M) { return FIntPoint(FMath::FloorToInt32((M.X * .9397f - M.Y * .3420f) / 64000.f * kMapN), FMath::FloorToInt32((M.Y * .9397f + M.X * .3420f) / 64000.f * kMapN)); }

// 平常只補鏡頭移動後換圈的那幾排（每飛 500 m 一次）；第一次、瞬移後整張重算，算好以前照舊畫法
void UpdateMap(FRDGBuilder& GB, FGlobalShaderMap* Shaders, const FAzrCloudCommon& C, bool bAll)
{
	if (CVarMidMap.GetValueOnRenderThread() == 0 || C.HighOn < .5f || C.HighOn > 1.5f || C.FlowT > 0.f) { G.Map.SafeRelease(); return; }
	FRHITexture* From[2] = { G.Tex[5]->GetReferencedTexture(), G.Tex[4]->GetReferencedTexture() };      // 換了貼圖、或細的那幾級剛讀進來，要重算
	const FIntPoint Now = MapCell(C.CamM), Move = Now - G.MapAt;
	if (!G.Map || G.MapFrom[0] != From[0] || G.MapFrom[1] != From[1] || FMath::Max(FMath::Abs(Move.X), FMath::Abs(Move.Y)) > 24) { G.MapRow = 0; G.MapAt = Now; G.MapFrom[0] = From[0]; G.MapFrom[1] = From[1]; }
	FRDGTextureRef Tex = G.Map ? GB.RegisterExternalTexture(G.Map) : GB.CreateTexture(FRDGTextureDesc::Create3D(FIntVector(kMapN, kMapN, kMapZ), PF_R8, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudMidMap")); if (!G.Map) G.Map = GB.ConvertToExternalTexture(Tex);
	FRDGTextureUAVRef Uav = GB.CreateUAV(Tex, ERDGUnorderedAccessViewFlags::SkipBarrier); const TShaderMapRef<FAzrCloudMapCS> CS(Shaders);
	auto Run = [&](FIntPoint At, FIntPoint Size)
	{
		FAzrCloudMapCS::FParameters* X = GB.AllocParameters<FAzrCloudMapCS::FParameters>(); X->C = C; X->OutTau = Uav; X->MapAt = G.MapAt; X->MapFrom = At; X->MapSize = Size; ClearUnusedGraphResources(CS, X);
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("MapCS %dx%d", Size.X, Size.Y), CS, X, FIntVector(FMath::DivideAndRoundUp(Size.X, 4), FMath::DivideAndRoundUp(Size.Y, 4), kMapZ / 4));
	};
	RDG_EVENT_SCOPE_STAT(GB, AzrCloudLight, "AzrCloudMidMap");
	if (G.MapRow < kMapN) { do { Run(FIntPoint(0, G.MapRow), FIntPoint(kMapN, 16)); G.MapRow += 16; } while (bAll && G.MapRow < kMapN); return; }
	const FIntPoint Old = G.MapAt; if (FMath::Max(FMath::Abs(Move.X), FMath::Abs(Move.Y)) < 4) return;
	G.MapAt = Now;      // 換圈的是離鏡頭半圈（256 格）那邊
	if (Move.X != 0) Run(FIntPoint(FMath::Min(Old.X, Now.X) + kMapN / 2, 0), FIntPoint(FMath::Abs(Move.X), kMapN));
	if (Move.Y != 0) Run(FIntPoint(0, FMath::Min(Old.Y, Now.Y) + kMapN / 2), FIntPoint(kMapN, FMath::Abs(Move.Y)));
}

// 畫面和天空拍攝共用的：光、相位、資料
// 雷雨那份天空頭上的灰雲：給合成那一步。天空拍攝（海、飛機收到的光）不畫，雲底下的樣子才不會變
void SetGrey(FAzrCloudComposePS::FParameters* X, const FAzrCloudCommon& C, bool bMain)
{
	X->SunDir = C.SunDir;      // 灰雲頂面朝太陽的坡要用
	const bool bOn = bMain && G.In.GreyLid.W > 0.f; FRHITexture* const T = G.GreyTex ? G.GreyTex->GetReferencedTexture() : nullptr;
	X->GreyLid = bOn ? G.In.GreyLid : FVector4f(0.f, 0.f, 0.f, 0.f); X->GreyLidK = FVector4f(T ? G.In.GreyQ : 0.f, 4.f, .6f, FMath::SmoothStep(1000.f, 1700.f, C.CamM.Z)); X->GreyWind = FVector2f(C.CamM.X, C.CamM.Y);
	X->GreyTex = T ? T : GWhiteTexture->TextureRHI.GetReference(); X->GreySmp = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Wrap, AM_Wrap>::GetRHI();
}

void FillLight(FRDGBuilder& GB, FAzrCloudCS::FParameters* X, const FAzrCloudCommon& C, FRDGTextureRef const (&Tau)[2], FRDGTextureRef Mid, bool bSky)
{
	FRDGTextureRef Face = G.Face ? GB.RegisterExternalTexture(G.Face) : nullptr;
	X->ThrOn = G.Thr ? 1.f : 0.f;
	X->ThrTex = G.Thr ? GB.RegisterExternalTexture(G.Thr) : GSystemTextures.GetVolumetricBlackDummy(GB);
	X->ThinLen = FMath::Max(CVarThinLen.GetValueOnRenderThread(), 1.f); X->ThinLight = FMath::Clamp(CVarThinLight.GetValueOnRenderThread(), 1.f, 4.f); X->Thin = bSky ? 0.f : FMath::Clamp(CVarThin.GetValueOnRenderThread(), 0.f, 16.f); X->Core = bSky ? 0.f : FMath::Clamp(CVarCore.GetValueOnRenderThread(), 0.f, .2f); X->AirOpaque = float(CVarAir.GetValueOnRenderThread()); X->Regroup = float(CVarRegroup.GetValueOnRenderThread()); X->CiJump = float(CVarCiJump.GetValueOnRenderThread()); X->C = C; X->Tau0 = Tau[0]; X->Tau1 = Tau[1]; const bool bPrev = G.TauPrev[0] && G.TauPrev[1]; X->TauP0 = bPrev ? GB.RegisterExternalTexture(G.TauPrev[0]) : Tau[0]; X->TauP1 = bPrev ? GB.RegisterExternalTexture(G.TauPrev[1]) : Tau[1]; X->TauK = FVector3f(float(G.Row[0]) / FMath::Max(G.Dim.Y, 1), float(G.Row[1]) / FMath::Max(G.Dim.Y, 1), bPrev ? 1.f : 0.f); X->TauSmp = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Wrap, AM_Clamp>::GetRHI(); X->FaceOn = Face ? 1.f : 0.f; X->FaceTex = Face ? Face : GSystemTextures.GetVolumetricBlackDummy(GB);
	const FIntPoint Cell = MapCell(C.CamM) - G.MapAt; const bool bMap = G.Map && G.MapRow >= kMapN && C.HighOn > .5f && C.HighOn < 1.5f && C.FlowT <= 0.f && FMath::Max(FMath::Abs(Cell.X), FMath::Abs(Cell.Y)) <= 24;
	X->MidMapOn = bMap ? 1.f : 0.f; X->MidMap = bMap ? GB.RegisterExternalTexture(G.Map) : Tau[0];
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
	X->OldOcc = G.In.Redone < 0.f ? FMath::Max(G.In.KitMsOcc, 1e-3f) : X->MsOcc; X->OldPhase = G.In.Redone < 0.f ? G.In.KitPhase : X->PhaseG; X->OldK = G.In.KitK;      // 以前的陰雨天：雲底的陽光照當時的雲材質算（引擎兩階）；上面照平常的，讀 VolSun
	// 以前的陰雨天：雨下在哪裡（一張小表，換進這種天空才上傳一次）
	if (G.In.Redone < 0.f && G.In.KitRain.X > 0.f)
	{
		if (!G.OldRain)
		{
			static const uint8 Old[] = {
#include "AzrOldRain.inc"
			};
			static_assert(UE_ARRAY_COUNT(Old) == 64 * 64 * 2); TArray<float> F; F.SetNumUninitialized(UE_ARRAY_COUNT(Old)); for (int32 I = 0; I < F.Num(); I++) F[I] = Old[I] / 255.f;
			G.OldRain = GB.ConvertToExternalBuffer(CreateStructuredBuffer(GB, TEXT("AzrOldRain"), F));
		}
		X->OldRain = GB.CreateSRV(GB.RegisterExternalBuffer(G.OldRain));
	}
	else X->OldRain = GB.CreateSRV(GSystemTextures.GetDefaultStructuredBuffer<float>(GB));
	const bool bSun = G.Tex[6] && G.Tex[6]->GetReferencedTexture();
	if (bSun) X->VolSun = G.Tex[6]; else X->VolSun = GBlackVolumeTexture->TextureRHI;
	X->SunVol = G.In.SunVol - FVector4f(float(CVarSunFirst.GetValueOnRenderThread()), 0.f, 0.f, 0.f); if (!bSun) X->SunVol.Z = 0.f;
	X->LightTau = FMath::Max(CVarLightTau.GetValueOnRenderThread(), .01f); X->PlanePos = G.In.PlanePos - FVector4f(float(G.In.WindM.Y), float(G.In.WindM.X), 0.f, 0.f); X->PlaneFwd = G.In.PlaneFwd; X->PlaneUp = G.In.PlaneUp; X->Fast = CVarFast.GetValueOnRenderThread(); X->Detail = CVarDetail.GetValueOnRenderThread() ? 1.f : 0.f; X->ExactLight = CVarExact.GetValueOnRenderThread() ? 1.f : 0.f; X->TauFirst = CVarTauFirst.GetValueOnRenderThread() > 0 ? 1.f : 0.f;
	if (const int32 Only = bSky ? 0 : CVarLightOnly.GetValueOnRenderThread(); Only > 0)
	{
		if (Only & 2) { for (int32 I = 0; I < 6; I++) { X->SkySix[I] = FVector4f(0, 0, 0, 0); X->SkyLid[I] = FVector4f(0, 0, 0, X->SkyLid[I].W); } for (int32 I = 0; I < 9; I++) X->SkyBand[I] = FVector4f(0, 0, 0, X->SkyBand[I].W); }
		if (Only & 1) { X->SunVol.Z = 1e-6f; X->CloudK0 = X->CloudK1 = FVector4f(1e-6f, 1e-6f, 1e-6f, 0.f); }
	}
}

FTextureRHIRef& GSeaSky = *new FTextureRHIRef; uint32 GSeaSkyGen = 0; std::atomic<uint32> GSeaSkyDone{0};      // 目標圖、它的編號；最後一次畫好的是幾號（海面重建換新圖時編號加 1，新圖沒畫過就不給海讀，不會閃一格黑）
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

// 用哪一份推雲的著色器（FAzrCloudDisturbDim）。暖機時（沒有核彈卻打開）兩份輪流畫，第一次用到才不會卡
int32 DisturbKind()
{
	if (CVarNukeTest.GetValueOnRenderThread() & 4) return 1;
	const bool bWarm = G.In.bDisturb && G.In.DisA[0].Z <= 1.f && G.In.DisFire.X <= 0.f; if (bWarm) return GFrameNumberRenderThread & 1 ? 1 : 2;
	return G.In.DisA[1].Z <= 1.f ? 2 : 1;
}
// 畫面的雲用哪一份：只有光束＝3，核彈和光束同時在＝1；暖機時三份輪流，第四格留給只有燈的那份（FLamps）
int32 MainKind(bool bOther)
{
	const bool bWarm = G.In.bDisturb && G.In.DisA[0].Z <= 1.f && G.In.DisFire.X <= 0.f; if (bWarm) return FMath::Max(int32(GFrameNumberRenderThread & 3), 1);
	if (G.In.BeamN > 0 && !(CVarNukeTest.GetValueOnRenderThread() & 1)) return G.In.bDisturb ? 1 : 3;
	return G.In.bDisturb || bOther ? DisturbKind() : 0;
}

// 有核彈時照秒數更新的東西快一點：最慢 DisturbSec 秒一輪。以前是每格趕著做（一輪 4～16 格），引爆後一格多十幾毫秒
float DisturbPace(float Sec) { return G.In.bDisturb && G.In.DisturbSec > 0.f ? FMath::Min(Sec, G.In.DisturbSec) : Sec; }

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

constexpr double kCutFar = 45000.0;      // 換鏡頭跳多遠以內算同一個地方附近，手上的遠雲還能先用（m）【提案】
// 天空拍攝（海面倒影、天光用的六面圖）：引擎分十幾格慢慢更新一輪，其中 State 1 那幾格輪到雲。引擎的雲那時不畫（導演程式把 bVisibleInRealTimeSkyCaptures 關掉），由這裡疊上同樣那幾面
//   Job：最後那一小條不在這裡算，交給呼叫的人和畫面的雲同一步送出去；沒給就在這裡算
void RenderSkyCapture(FRDGBuilder& GB, FGlobalShaderMap* Map, const FSceneView& View, FAzrCloudCommon C, FRDGTextureRef const (&Tau)[2], FRDGTextureRef Mid, FAzrSkyJob* Job)
{
	FScene* Scene = View.Family->Scene ? View.Family->Scene->GetRenderScene() : nullptr;
	if (!AzrCloudPassSkyCapture() || !Scene || !Scene->SkyLight || !Scene->CapturedSkyRenderTarget || !Scene->RealTimeReflectionCaptureCamera360APLutTexture || G.CubeFrame == GFrameNumberRenderThread) return;
	G.CubeFrame = GFrameNumberRenderThread;
	// 時刻突然跳（選單改時間、重飛）：天空拍攝要十幾格到三秒才換完，從日落跳到夜裡，那段時間整片海還映著亮幾千倍的天，死白帶橫紋。
	// 等一格，太陽、天空光都換好了，雲和引擎的拍攝整份重來一次；平常飛太陽一格動不到 3 度，不會進來
	if (G.bSkyJump) { G.bSkyFull = true; Scene->RealTimeSlicedReflectionCapture.FirstFrameState = FScene::FRealTimeSlicedReflectionCapture::EFirstFrameState::INIT; UE_LOG(LogTemp, Display, TEXT("[AzrCloudPass] 時刻跳了：天空拍攝整份重來（太陽 %.1f 度）"), G.In.SunEl); }
	G.bSkyJump = G.SkyEl > -900.f && FMath::Abs(G.In.SunEl - G.SkyEl) > 3.f; G.SkyEl = G.In.SunEl;
	if (G.bSkyJump) G.bSkyFull = false;      // 跳的這一格不先重畫（下一格反正要整份重來）：總共還是只畫一次，換時刻不會停更久
	FRDGTextureRef Sky = GB.RegisterExternalTexture(Scene->CapturedSkyRenderTarget); const int32 N = Sky->Desc.Extent.X;
	const FVector Pos = Scene->SkyLight->CapturePosition;
	static FVector From = Pos; if (const double Far = FVector::Dist(Pos, From); Far > 200000.0) { if (CVarRingCut.GetValueOnRenderThread() > 0 && Far < kCutFar * 100.0) G.SkyHurry = 6 * N; else G.bSkyFull = true; } From = Pos;      // 一格跳了 2 公里以上（重飛、換關）：裡面的雲整份重畫，不留上一個地方的
	C.CamM = FVector3f(Pos.Y * .01 - G.In.WindM.Y, Pos.X * .01 - G.In.WindM.X, Pos.Z * .01); C.LidPass = 1.f;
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
	bool bPart = false; if (G.bSkyFull) G.SkyHurry = 0;
	if (G.SkyHurry > 0) { Rows = FMath::DivideAndRoundUp(6 * N, 8 * 16) * 8; G.SkyHurry -= Rows; }      // 換鏡頭：16 格換完
	else if (G.In.SkyFastSec > 0.f && !G.bSkyFull) Rows = PacedRows(G.SkyOwe, View, G.In.SkyFastSec, 6 * N, FMath::DivideAndRoundUp(6 * N, 8 * 16) * 8);      // 剛引爆：最快 16 格一輪，和引擎拍一輪一樣長
	else if (const float Sec = CVarSkySec.GetValueOnRenderThread(); Sec > 0.f && !G.bSkyFull && !G.In.bDisturb && CVarSkyPart.GetValueOnRenderThread() > 1)
	{
		bPart = true; Rows = 0; const float World = View.Family->Time.GetDeltaWorldTimeSeconds(), Rate = FMath::Clamp(World > 0.f ? World : View.Family->Time.GetDeltaRealTimeSeconds(), .001f, .1f) * 6 * N / FMath::Max(Sec, .1f);      // 這一格該更新幾排
		const bool bShared = GRestFrame > 0 && GFrameNumberRenderThread - GRestFrame < 8; G.SkyOwe = FMath::Min(G.SkyOwe + Rate, 64.f);
		if (!(GRestFrame > 0 && GFrameNumberRenderThread == GRestFrame))      // 輪到機身反光的那一格讓開
		{
			if (G.SkyParts == 0)
			{
				const float Free = (bShared ? .5f : 1.f) / Rate; int32 Num = Free * 16.f >= 4.f ? 16 : 32; Num = FMath::Min(Num, N - G.SkyRow % N);
				if (G.SkyOwe >= Num) { G.SkyOwe -= Num; G.SkyAge = 0; G.SkyNum = Num; G.SkyParts = FMath::Clamp(FMath::FloorToInt(Free * Num), 1, FMath::Min(CVarSkyPart.GetValueOnRenderThread(), 8)); G.SkyFrom = Pos; G.SkyCamM = C.CamM; }
			}
			if (G.SkyParts > 0) Rows = G.SkyNum;
		}
	}
	else if (Sec > 0.f && !G.bSkyFull) Rows = PacedRows(G.SkyOwe, View, G.In.bDisturb && G.In.DisturbSec > 0.f ? FMath::Min(Sec, 2.f * G.In.DisturbSec) : Sec, 6 * N, Rows);
	if (!bPart) G.SkyParts = 0;      // 走到一半改成照舊的做法：那一條從頭重畫（走完才換下一條，所以不會漏）
	if (G.bSkyFull) G.SkyRow = 0;
	FAzrCloudCS::FPermutationDomain Perm; Perm.Set<FAzrCloudCS::FCube>(true); Perm.Set<FAzrCloudDisturbDim>(G.In.bDisturb ? DisturbKind() : 0); Perm.Set<FAzrCloudFlowDim>(C.FlowT > 0.f);
	if (bPart)
	{
		Perm.Set<FAzrCloudCS::FPart>(true); C.CamM = G.SkyCamM;      // 一條從頭到尾用開始走時的位置
		if (Rows > 0 && !G.SkyPart) { AllocatePooledBuffer(FRDGBufferDesc::CreateStructuredDesc(sizeof(FUintVector4), 32 * N * 4), G.SkyPart, TEXT("Azr.CloudSkyPart")); }
	}
	const TShaderMapRef<FAzrCloudCS> CS(Map, Perm);
	for (int32 Left = Rows; Left > 0;)
	{
		const int32 Face = G.SkyRow / N, Y0 = G.SkyRow % N, Num = bPart ? Left : FMath::Min3(Left, N - Y0, FMath::Max(N / 4, 8));
		FAzrCloudCS::FParameters* X = GB.AllocParameters<FAzrCloudCS::FParameters>(); X->BeamSplit = 0; X->BeamSkip = CVarBeamSplit.GetValueOnRenderThread() > 1 ? 1.f : 0.f;
		FillLight(GB, X, C, Tau, Mid, true);
		X->OutCloud = GB.CreateUAV(Tex[Face]); X->TileMin = FUintVector2(0, Y0); X->TileMax = FUintVector2(N, Y0 + Num); X->ViewMin = FIntPoint::ZeroValue; X->Sparse = X->Parity = 0; X->SparseList = nullptr; X->SparseArgs = nullptr; X->Stride = 1; X->Offset = FUintVector2(0, 0); X->StepK = 1.f;
		X->CubeFace = Face; X->CubeSize = float(N); X->CubeCam = FVector3f((bPart ? G.SkyFrom : Pos) + View.ViewMatrices.GetPreViewTranslation()); X->CubeAP = GB.RegisterExternalTexture(Scene->RealTimeReflectionCaptureCamera360APLutTexture);
		if (CVarSkyCoarse.GetValueOnRenderThread() > 0) { X->StopT = .05f; X->LightTau = FMath::Max(X->LightTau, .8f); X->StepK = 1.5f; X->Detail = 0.f; X->Fast = FMath::Max(X->Fast, 2.f); }
		if (bPart) { X->PartSt = GB.CreateUAV(GB.RegisterExternalBuffer(G.SkyPart)); X->PartV = FUintVector4(0, G.SkyAge == 0 ? 1 : 0, G.SkyAge + 1 >= G.SkyParts ? 0 : uint32(FMath::DivideAndRoundUp(960, G.SkyParts)), 0); }      // 最長約九百多步：平均分到每一格，最後一格走到完
		const FIntVector Groups = FComputeShaderUtils::GetGroupCount(FIntPoint(N, Num), 8);
		if (Job && Left == Num) { Job->X = X; Job->CS = CS; Job->Groups = Groups; }
		else FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("SkyFace %d y%d", Face, Y0), CS, X, Groups);
		Left -= Num; if (!bPart || ++G.SkyAge >= G.SkyParts) { G.SkyRow = (G.SkyRow + Num) % (6 * N); G.SkyParts = 0; }
	}
	G.bSkyFull = false;

	const auto& Cap = Scene->RealTimeSlicedReflectionCapture;
	if (Cap.FirstFrameState != FScene::FRealTimeSlicedReflectionCapture::EFirstFrameState::BEYOND_FIRST_FRAME || Cap.State != 1) return;
	static const auto* PerFrame = IConsoleManager::Get().FindTConsoleVariableDataInt(TEXT("r.SkyLight.RealTimeReflectionCapture.TimeSlice.SkyCloudCubeFacePerFrame"));
	const int32 A = FMath::Clamp(Cap.StateSubStep, 0, 5), B = FMath::Min(A + FMath::Clamp(PerFrame ? PerFrame->GetValueOnRenderThread() : 2, 1, 6), 6);
	for (int32 Face = A; Face < B; Face++)
	{
		FAzrCloudComposePS::FParameters* Y = GB.AllocParameters<FAzrCloudComposePS::FParameters>();
		Y->View = C.View; Y->CloudTex = Tex[Face]; Y->ViewMin = FIntPoint::ZeroValue; Y->AaJit = FVector2f::ZeroVector; Y->Cube = 1.f; Y->AirThin = 1.f; Y->BlastAt = Y->BlastRgb = FVector3f::ZeroVector; Y->BlastDust = 0.f; Y->DistTex = Y->SceneDepth = GSystemTextures.GetBlackDummy(GB); Y->CloudVeil = 1.f; Y->FarNight = 0.f; Y->RedoneOn = C.RedoneOn; Y->RingAS = Y->RingBS = Y->AboveTex = Y->DistTex; Y->RingSmp = C.Smp; Y->RingV = FVector4f(0.f, 0.f, 0.f, 1.f); Y->RingTop = FVector2f::ZeroVector; Y->UnderK = FVector2f::ZeroVector; Y->UnderL = FVector3f(0.f, 0.f, 1.f); Y->UnderZ = FVector2f(0.f, 1.f); Y->CamZ = 0.f; Y->AirTex = GSystemTextures.GetVolumetricBlackDummy(GB); Y->AirSmp = C.Smp; Y->AirSize = FVector2f::ZeroVector; SetGrey(Y, C, false); Y->RenderTargets[0] = FRenderTargetBinding(Sky, ERenderTargetLoadAction::ELoad, 0, Face);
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
	C.CamM = FVector3f(FVector(At.X, At.Y, Cam.Z)); C.LidPass = G.In.GreyLid.W > 0.f ? G.In.GreyPass : 1.f; C.LookUp = G.In.LookUp;
	C.SunDir = G.In.SunDir; C.FarNight = G.In.FarNight;
	C.MidTight = CVarMidTight.GetValueOnRenderThread() != 0 ? 1.f : 0.f; C.MidPts = float(FMath::Clamp(CVarMidPts.GetValueOnRenderThread(), 4, 8)); C.CiLite = CVarCiLite.GetValueOnRenderThread() != 0 ? 1.f : 0.f; C.MidThin = FMath::Clamp(CVarMidThin.GetValueOnRenderThread(), 0.f, .2f); C.MidShare = CVarMidShare.GetValueOnRenderThread() != 0 ? 1.f : 0.f; C.RedoneOn = G.In.Redone; C.KitSky = G.In.KitSky; C.KitTint = G.In.KitTint; C.KitRain = G.In.KitRain; C.HighOn = bHi2 ? G.In.High : FMath::Min(G.In.High, 1.f);
	C.DisA0 = G.In.DisA[0]; C.DisB0 = G.In.DisB[0]; C.DisA1 = G.In.DisA[1]; C.DisB1 = G.In.DisB[1]; C.DisFireAt = G.In.DisFireAt; C.DisFire = G.In.DisFire; C.DisFireW = G.In.DisFireW; C.BeamN = G.In.BeamN; for (int32 I = 0; I < 12; I++) { const bool b = I < G.In.BeamN; const FVector4f Z(0, 0, 0, 0); C.BeamA[I] = b ? G.In.BeamA[I] : Z; C.BeamB[I] = b ? G.In.BeamB[I] : Z; C.BeamC[I] = b ? G.In.BeamC[I] : Z; C.BeamD[I] = b ? G.In.BeamD[I] : Z; C.BeamE[I] = b ? G.In.BeamE[I] : Z; } C.LampN = G.In.LampN; C.LampSee = FMath::Max(CVarLampSee.GetValueOnRenderThread(), 0.f); if (const int32 Test = CVarNukeTest.GetValueOnRenderThread()) { if (Test & 1) C.DisA0 = C.DisA1 = FVector4f(0, 0, 0, 0); if (Test & 2) C.DisFire = FVector3f::ZeroVector; } for (int32 I = 0; I < 4; I++) { C.LampAt[I] = G.In.LampAt[I]; C.Lamp[I] = G.In.Lamp[I]; }
	C.View = ViewUB;
	C.BlueNoise = CreateUniformBufferImmediate(GetBlueNoiseGlobalParameters(), EUniformBufferUsage::UniformBuffer_SingleDraw);
	C.AuxSmp = C.Smp; return At;
}

// 核爆時海的倒影、天光慢慢換。引擎把天空拍攝分成十幾格算，算完那一格整份換上；核爆的光變得快，整片海會一格變色（12-31 量到每秒 60 張也有）。
// 做法：快換上之前，把舊的、新的各留一份，換上以後每格混進去一點，混完剛好接下一份。只在有核彈時開始混；沒有核彈時引擎的東西一點都不碰
TAutoConsoleVariable<int32> CVarSkyEase(TEXT("azr.Nuke.SkyEase"), 1, TEXT("核爆時海的倒影、天光：1＝新舊兩份慢慢混過去，0＝照引擎算完一次換上（整片海會一格變色）"), ECVF_RenderThreadSafe);
class FAzrSkyEaseCubeCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrSkyEaseCubeCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrSkyEaseCubeCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_TEXTURE(Texture2DArray<float4>, CubeFrom)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2DArray<float4>, CubeTo)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2DArray<float4>, OutCube)
		SHADER_PARAMETER(uint32, Mip)
		SHADER_PARAMETER(float, MixK)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrSkyEaseCubeCS, "/Project/AzrWeather/AzrSkyEase.usf", "CubeCS", SF_Compute);
class FAzrSkyEaseShCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrSkyEaseShCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrSkyEaseShCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_BUFFER_SRV(StructuredBuffer<float4>, ShFrom)
		SHADER_PARAMETER_RDG_BUFFER_SRV(StructuredBuffer<float4>, ShTo)
		SHADER_PARAMETER_RDG_BUFFER_UAV(RWStructuredBuffer<float4>, OutSh)
		SHADER_PARAMETER(float, MixK)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZR_SKYEASE_SH"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrSkyEaseShCS, "/Project/AzrWeather/AzrSkyEase.usf", "ShCS", SF_Compute);

struct FAzrSkyEase
{
	TRefCountPtr<IPooledRenderTarget> From, To;      // 倒影：換上以前那份、剛算好那份
	TRefCountPtr<FRDGPooledBuffer> ShFrom, ShTo, ShShown;      // 天光：同上；ShShown＝把引擎的先換開時，正在用的那份
	FScene* Of = nullptr; int32 Step = 0, ShStep = 0; uint32 Frame = 0; bool bShNew = false;

	// 引擎這一格把新的天光寫到旁邊那份，畫面先用舊的；算完馬上換回來
	void Restore() { if (ShShown && Of) { Of->SkyIrradianceEnvironmentMap = ShShown; bShNew = true; } ShShown.SafeRelease(); }
	void Reset() { ShShown.SafeRelease(); Step = ShStep = 0; bShNew = false; }

	void Run(FRDGBuilder& GB, FScene* S)
	{
		if (!S || !S->SkyLight || !S->SkyLight->bRealTimeCaptureEnabled) return;
		if (S != Of) { Reset(); Of = S; }
		Restore();
		const auto& Cap = S->RealTimeSlicedReflectionCapture; const int32 Ready = S->ConvolvedSkyRenderTargetReadyIndex;
		if (Cap.FirstFrameState != FScene::FRealTimeSlicedReflectionCapture::EFirstFrameState::BEYOND_FIRST_FRAME || Ready < 0 || !S->ConvolvedSkyRenderTarget[0] || !S->ConvolvedSkyRenderTarget[1] || !S->SkyIrradianceEnvironmentMap) { Step = ShStep = 0; bShNew = false; return; }
		const bool bGo = G.In.bOn && G.In.bDisturb && CVarSkyEase.GetValueOnRenderThread() > 0;
		static const auto* PerFrame = IConsoleManager::Get().FindTConsoleVariableDataInt(TEXT("r.SkyLight.RealTimeReflectionCapture.TimeSlice.SkyCloudCubeFacePerFrame"));
		const int32 Steps = 10 + 2 * FMath::DivideAndRoundUp(6, FMath::Clamp(PerFrame ? PerFrame->GetValueOnRenderThread() : 2, 1, 6));      // 引擎一輪幾格
		if (Frame != GFrameNumberRenderThread)
		{
			Frame = GFrameNumberRenderThread; const FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel);
			const bool bSwap = Cap.State == 11;      // 這一格引擎會把新的那份換上
			if (bSwap) Step = 0;
			if (bSwap && bGo)
			{
				Keep(GB, S->ConvolvedSkyRenderTarget[Ready], From, TEXT("Azr.SkyEaseFrom")); Keep(GB, S->ConvolvedSkyRenderTarget[1 - Ready], To, TEXT("Azr.SkyEaseTo")); Step = 1;
			}
			if (Step > 0 && Step <= Steps)
			{
				FRDGTextureRef A = GB.RegisterExternalTexture(From), B = GB.RegisterExternalTexture(To), Out = GB.RegisterExternalTexture(S->ConvolvedSkyRenderTarget[bSwap ? 1 - Ready : Ready]); const TShaderMapRef<FAzrSkyEaseCubeCS> CS(Map);
				for (int32 M = 0; M < Out->Desc.NumMips; M++)
				{
					FAzrSkyEaseCubeCS::FParameters* X = GB.AllocParameters<FAzrSkyEaseCubeCS::FParameters>(); FRDGTextureUAVDesc U(Out, M); U.DimensionOverride = ETextureDimension::Texture2DArray;
					X->CubeFrom = A; X->CubeTo = B; X->OutCube = GB.CreateUAV(U); X->Mip = M; X->MixK = float(Step) / Steps; const int32 W = FMath::Max(Out->Desc.Extent.X >> M, 1);
					FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("SkyEase %d", M), CS, X, FIntVector(FMath::DivideAndRoundUp(W, 8), FMath::DivideAndRoundUp(W, 8), 6));
				}
				Step++;
			}
			if (bShNew) { FRDGBufferRef Shown = GB.RegisterExternalBuffer(S->SkyIrradianceEnvironmentMap, ERDGBufferFlags::ForceImmediateFirstBarrier); GB.UseInternalAccessMode(Shown); AddCopyBufferPass(GB, GB.RegisterExternalBuffer(ShFrom), Shown); ShStep = 1; bShNew = false; }
			if (ShStep > 0 && ShStep <= Steps)
			{
				FRDGBufferRef Shown = GB.RegisterExternalBuffer(S->SkyIrradianceEnvironmentMap, ERDGBufferFlags::ForceImmediateFirstBarrier); GB.UseInternalAccessMode(Shown);
				FAzrSkyEaseShCS::FParameters* X = GB.AllocParameters<FAzrSkyEaseShCS::FParameters>(); X->ShFrom = GB.CreateSRV(GB.RegisterExternalBuffer(ShFrom)); X->ShTo = GB.CreateSRV(GB.RegisterExternalBuffer(ShTo, ERDGBufferFlags::ForceImmediateFirstBarrier)); X->OutSh = GB.CreateUAV(Shown); X->MixK = float(ShStep) / Steps;
				FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("SkyEase SH"), TShaderMapRef<FAzrSkyEaseShCS>(Map), X, FIntVector(1, 1, 1)); GB.UseExternalAccessMode(Shown, ERHIAccess::SRVMask); ShStep++;
			}
		}
		if (Cap.State == 10)      // 這一格引擎會算新的天光
		{
			ShStep = 0; if (!bGo) return;
			for (TRefCountPtr<FRDGPooledBuffer>* P : { &ShFrom, &ShTo }) if (!*P) *P = AllocatePooledBuffer(S->SkyIrradianceEnvironmentMap->Desc, TEXT("Azr.SkyEaseSh"));
			ShShown = S->SkyIrradianceEnvironmentMap; S->SkyIrradianceEnvironmentMap = ShTo;
		}
	}

	void Keep(FRDGBuilder& GB, const TRefCountPtr<IPooledRenderTarget>& Src, TRefCountPtr<IPooledRenderTarget>& Dst, const TCHAR* Name)
	{
		FRDGTextureRef In = GB.RegisterExternalTexture(Src), Out;
		if (Dst && Dst->GetDesc().Extent.X == In->Desc.Extent.X && Dst->GetDesc().NumMips == In->Desc.NumMips) Out = GB.RegisterExternalTexture(Dst);
		else { Out = GB.CreateTexture(FRDGTextureDesc::Create2DArray(In->Desc.Extent, In->Desc.Format, FClearValueBinding::Black, TexCreate_ShaderResource, 6, In->Desc.NumMips), Name); Dst = GB.ConvertToExternalTexture(Out); }
		FRHICopyTextureInfo I; I.NumSlices = 6; I.NumMips = In->Desc.NumMips; AddCopyTexturePass(GB, In, Out, I);
	}
};
FAzrSkyEase& GSkyEase = *new FAzrSkyEase;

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
	virtual void PreRenderView_RenderThread(FRDGBuilder&, FSceneView& V) override { Seen = &V; GSkyEase.Restore(); }
	virtual void PostRenderBasePassDeferred_RenderThread(FRDGBuilder&, FSceneView&, const FRenderTargetBindingSlots&, TRDGUniformBufferRef<FSceneTextureUniformParameters>) override { GSkyEase.Restore(); }
	virtual void PreRenderBasePass_RenderThread(FRDGBuilder& GB, bool) override
	{
		if (Seen && Seen->Family && Seen->Family->Scene) GSkyEase.Run(GB, Seen->Family->Scene->GetRenderScene());
		const FSceneView* V = Seen; Seen = nullptr; if (!V || !G.Hide) return;
		FRDGTextureRef To = RegisterExternalTexture(GB, G.Hide, TEXT("Azr.CloudHideRT"));
		const bool bOk = G.In.bOn && CVarHide.GetValueOnRenderThread() > 0 && !V->bIsSceneCapture && !V->bIsReflectionCapture && !V->bCameraCut && G.Low && GFrameNumberRenderThread - G.LowFrame <= 1
			&& !G.In.bDisturb && G.In.BeamN <= 0 && G.In.LampN <= 0 && G.In.DisFire.X <= 0.f && V->Family && V->Family->EngineShowFlags.Cloud;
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
TSharedPtr<FAzrCloudHideExtension, ESPMode::ThreadSafe>& GHide = *new TSharedPtr<FAzrCloudHideExtension, ESPMode::ThreadSafe>;

// 海平線那圈雲（azr.CloudRing）。從鏡頭所在的地方畫一整圈，8192 × 512 格，每格只畫一小條，約兩秒換一份，新舊兩份慢慢混過去。
//   鏡頭、太陽都沒動就不畫。每一格存雲有多遠，鏡頭離開中心時照那個距離修正方向，所以不會跟著鏡頭跑
constexpr int32 kRingW = 8192, kRingReal = 512, kRingBack = 144, kRingH = kRingReal + kRingBack, kRingStrip = 64;      // kRingReal、kRingBack 和 AzrCloudPass.usf 的 AZRP_RINGR、AZRP_RINGB、kRingW 和 AZRP_RINGK 要一起改
constexpr int32 kPartMax = 8;      // 最多幾條同時在走：一條 2.7 MB
constexpr float kRingStep = 0.03f * PI / 180.f;      // 一列幾弧度：1080p、視角 72 度時一個像素約 .037 度
constexpr float kRingMixSec = .8f;      // 新舊兩份幾秒混過去。混得越久，舊的那份離鏡頭越遠【提案】
constexpr float kBackZ = 1300.f, kBackFrom = 45000.f;      // 海平線以上那層背景：從多高平看（低雲雲底附近，雲底才會壓在海平線上）、從多遠的雲開始畫（m）【提案】
constexpr float kRingTopM = 5308.f;      // 低雲最高到哪裡（AZRV_Z0 + AZRV_H）
FVector4f RingShape(float Km) { return FVector4f(Km * 1000.f, Km * 920.f, FMath::Max(CVarRingFarKm.GetValueOnRenderThread(), Km + 10.f) * 1000.f, kRingStep); }

// 圈雲這一格開幾成。太陽貼近海平線時不用（日落 30,000 ft 的交界還沒修好，ROG 12-27）；快要用到時先花兩秒多把圈一條一條畫好，畫好才慢慢混進來，不會頓、也不會跳
float RingWant(const FVector& Cam, float Dt, bool& bRun)
{
	const auto Ss = [](float A, float B, float V) { const float T = FMath::Clamp((V - A) / (B - A), 0.f, 1.f); return T * T * (3.f - 2.f * T); };
	const int32 Mode = CVarRing.GetValueOnRenderThread(); const float El = G.In.SunEl; const bool bMoved = G.bRingSeen && ((Cam - G.RingLast).Size() > 6000.0 || FMath::Abs(Cam.Z - G.RingLast.Z) > 600.0), bJump = !G.bRingSeen || bMoved || FMath::Abs(El - G.RingEl) > 1.f;      // 剛開始、換位置、跳時間。一格就高低差 600 m 以上也算（飛機做不到，是重飛或拍照換機位）：拿低處畫的圈從高處看，遠雲會被上下拉成一排尖刺【提案】
	const FVector V = bJump || Dt < 1e-4f ? FVector::ZeroVector : FVector(Cam - G.RingLast) / Dt; if (Dt > 1e-4f) G.RingVel = V.Size() > 1500.0 ? FVector::ZeroVector : FMath::Lerp(G.RingVel, V, double(FMath::Min(Dt / .3f, 1.f)));
	G.bRingSeen = true; G.RingLast = Cam; G.RingEl = El;
	const float Goal = Mode <= 0 ? 0.f : Mode == 1 ? 1.f : FMath::Max(Ss(10.f, 15.f, El), Ss(6.f, 9.f, -El)); bRun = Mode > 0 && (Mode == 1 || El > 8.5f || El < -4.5f);
	if (!bRun) { G.RingStrip = -1; G.bRingReady = G.bRingFull = false; G.RingW = 0.f; return 0.f; }
	if (bMoved && FMath::Abs(El - G.RingEl) <= 1.f && CVarRingCut.GetValueOnRenderThread() > 0) G.bRingCut = true; else if (bJump) G.bRingFull = true;
	if (G.bRingFull) G.RingW = Goal; else G.RingW = G.bRingReady ? FMath::Clamp(Goal, G.RingW - .3f * Dt, G.RingW + .3f * Dt) : 0.f;
	return G.RingW;
}

constexpr int32 kHiRows = 448;      // ＝AzrCloudPass.usf 的 AZRP_HIROWS
// 遠處的上層雲要不要存（azr.CloudHiRing）、中層雲和卷雲各從幾公里起。只有平常那種上層雲用：陰雨那層厚雲的高度不同
FVector2f HiWant(const FAzrCloudCommon& C)
{
	const float K = CVarHiRing.GetValueOnRenderThread(); if (K <= 0.f || C.HighOn < .5f || C.HighOn > 1.5f || G.In.bKit || C.CamM.Z > 5900.f) return FVector2f::ZeroVector;
	return FVector2f(FMath::Clamp(K, 8.f, 45.f), FMath::Clamp(CVarHiRingCi.GetValueOnRenderThread(), 15.f, 60.f));
}
void RenderRing(FRDGBuilder& GB, FGlobalShaderMap* Map, const FSceneView& View, FAzrCloudCommon C, FRDGTextureRef const (&Tau)[2], FRDGTextureRef Mid, float Pix)      // Pix＝畫面正中間一個像素幾弧度
{
	const FVector2f Km(FMath::Clamp(CVarRingKm.GetValueOnRenderThread(), 20.f, 150.f), CVarRingFarKm.GetValueOnRenderThread()); const FVector Cam(C.CamM);
	if (Km != G.RingKm) { G.RingKm = Km; G.bRingFull = true; }
	if (G.Glide > 0) G.bRingCatch = true;
	FRDGTextureRef Tex[2], Dist[2], Soft[2], HiT = nullptr, HiZ = nullptr; const FVector2f HiKm = HiWant(C);
	if (HiKm != G.HiWas) { if (HiKm.X > 0.f) G.bRingAgain = true; G.HiWas = HiKm; }      // 剛打開、剛飛回中層雲底下：照平常一條一條換一份有它的
	for (int32 I = 0; I < 2; I++)
	{
		auto& R = G.Ring[I];
		if (!R.Tex)
		{
			Tex[I] = GB.CreateTexture(FRDGTextureDesc::Create2D(FIntPoint(kRingW, kRingH), PF_FloatRGBA, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudRing")); R.Tex = GB.ConvertToExternalTexture(Tex[I]);
			Dist[I] = GB.CreateTexture(FRDGTextureDesc::Create2D(FIntPoint(kRingW, kRingH), PF_R16F, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudRingDist")); R.Dist = GB.ConvertToExternalTexture(Dist[I]); G.bRingReady = false;
			Soft[I] = GB.CreateTexture(FRDGTextureDesc::Create2D(FIntPoint(256, 164), PF_FloatRGBA, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudRingSoft")); R.Soft = GB.ConvertToExternalTexture(Soft[I]);
			AddClearUAVPass(GB, GB.CreateUAV(Soft[I]), FVector4f(0.f, 0.f, 0.f, 1.f)); AddClearUAVPass(GB, GB.CreateUAV(Tex[I]), FVector4f(0.f, 0.f, 0.f, 1.f)); AddClearUAVPass(GB, GB.CreateUAV(Dist[I]), FVector4f(0.f, 0.f, 0.f, 0.f));
		}
		else { Tex[I] = GB.RegisterExternalTexture(R.Tex); Dist[I] = GB.RegisterExternalTexture(R.Dist); Soft[I] = GB.RegisterExternalTexture(R.Soft); }
	}
	constexpr int32 Total = kRingW / kRingStrip; const auto Turn = [](const FVector3f& A, const FVector3f& B) { return FMath::RadiansToDegrees(FMath::Acos(FMath::Clamp(FVector3f::DotProduct(A, B), -1.f, 1.f))); };
	bool bPart = false;      // 整份重畫，但只畫鏡頭看得到的那幾條，背後的照平常慢慢換
	if (G.bRingReady && Turn(G.RingSun, G.In.SunDir) > 1.f && !G.bRingCatch) G.bRingFull = true;      // 跳時間：整圈重畫。按住改時間時不行：太陽每 8 格就走 1 度，會每 8 格重畫一整圈、一直頓
	else if (G.bRingReady && !G.bRingFull && CVarRingCut.GetValueOnRenderThread() > 0 && (G.bRingCut || (Cam - G.Ring[1].At).Size() > 6000.0))
	{
		// 從這一份的中心搬到鏡頭這裡，還能不能看：太遠、或高度差太多（遠雲會被上下拉長，同 AzrP_RingUv 的換算）就不行
		const auto Fits = [&](const FState::FRing& R) { const double H = R.At.Z, Dn = FMath::Min(2500.0 + G.In.LookUp, Cam.Z - 500.0), Up = FMath::Max(2500.0 + G.In.LookUp, Cam.Z + 700.0), A = (Dn - H) / (Dn - Cam.Z), B = (Up - H) / (Up - Cam.Z); return (Cam - R.At).Size() < kCutFar && FMath::Min(A, B) > .5 && FMath::Max(A, B) < 2.0; };
		if (G.bRingCut)
		{
			const bool bBack = G.RingStrip < 0 && G.Ring[0].bDone && (Cam - G.Ring[0].At).Size() < (Cam - G.Ring[1].At).Size() && Fits(G.Ring[0]) && Turn(G.Ring[0].Sun, G.In.SunDir) <= 1.f;
			const int32 Kind = bBack ? G.Ring[0].Ahead : 0; if (bBack) { Swap(G.Ring[0], G.Ring[1]); G.RingSun = G.Ring[1].Sun; G.Ring[1].Ahead = 0; UE_LOG(LogTemp, Display, TEXT("[AzrCloudPass] 換鏡頭：直接用%s的那圈遠雲，中心離鏡頭 %.1f km"), Kind ? TEXT("先畫好") : TEXT("切走以前"), (Cam - G.Ring[1].At).Size() * .001); }      // 切回來：切走以前那圈還在，直接用
			const bool bStay = Fits(G.Ring[1]); G.RingMix = 1.f; G.RingStrip = -1; G.bRingAhead = false; G.RingOwe = 0.f; G.RingPark = Kind == 1 ? 2 : 0;
			if (!bStay) bPart = G.bRingFull = true; else if (FVector(Cam - G.Ring[1].At).Size2D() > 3000.0) { G.bRingAgain = true; G.RingPark = 1; }
		}
		else if (!Fits(G.Ring[1])) bPart = G.bRingFull = true;
	}
	else if (G.bRingReady && (Cam - G.Ring[1].At).Size() > 6000.0) G.bRingFull = true;      // 換位置：整圈重畫
	G.bRingCut = false;
	// 圈只畫 kBackFrom 以外的雲：核彈的洞伸不到那麼遠時，照平常畫、照平常的條件更新（還沒有洞的那幾格算有，讀取畫面預熱才編得到）
	const bool bHoleWarm = G.In.bDisturb && G.In.DisA[0].Z <= 1.f && G.In.DisFire.X <= 0.f; bool bHole = bHoleWarm; for (const FVector4f& A : G.In.DisA) bHole |= G.In.bDisturb && A.Z > 1.f && FVector2D(A.X - Cam.X, A.Y - Cam.Y).Size() + A.W > FMath::Min(kBackFrom, Km.X * 900.f);
	if (G.bRingHole && !bHole) G.bRingAgain = true; G.bRingHole = bHole;
	// 洞跟這一圈畫的時候比，變了夠多才再畫一圈：大小差 400 m，或推開的程度差 2%（推最遠的地方差約 200 m）。洞還在長大的 36 秒內幾乎照樣連著畫；之後洞停著、慢慢合起來，不用一直重畫【提案】
	bool bHoleNew = bHoleWarm; for (int32 I = 0; bHole && I < 2; I++) bHoleNew |= FMath::Abs(G.In.DisA[I].Z - G.RingDisA[I].Z) > 400.f || FMath::Abs(G.In.DisB[I].Z - G.RingDisB[I].Z) > 400.f || FMath::Abs(G.In.DisB[I].X - G.RingDisB[I].X) > .02f;
	// 天光變了 4% 也要再畫：圈裡存的雲是照那時候的天光打亮的；畫的途中天光在變，頭尾（正北）會接不起來，光穩下來以後這樣才會補畫一圈【提案】
	float SkyOff = 0.f; if (bHole) { float Was = 0.f; for (int32 I = 0; I < 6; I++) { const FVector3f A(G.In.Sky[I]), B = G.RingSky[I]; SkyOff += (A - B).GetAbs().Dot(FVector3f::OneVector); Was += B.Dot(FVector3f::OneVector); } SkyOff /= FMath::Max(Was, 1e-6f); bHoleNew |= SkyOff > .04f; }
	const float World = View.Family->Time.GetDeltaWorldTimeSeconds(), Dt = FMath::Clamp(World > 0.f ? World : View.Family->Time.GetDeltaRealTimeSeconds(), 0.f, .1f), Step = Dt / FMath::Max(CVarRingSec.GetValueOnRenderThread() * (G.bRingCatch ? .5f : 1.f), .2f);      // 在追的時候快一倍【提案】
	// 一份從開始畫到換掉要好幾秒，爬升時鏡頭早就不在原地。所以畫在「用到一半時鏡頭會在的地方」，不多花時間；猜錯（突然轉彎）也不會比畫在原地差多少
	const float Slow = CVarRingSlow.GetValueOnRenderThread(); const bool bCanSlow = Slow > CVarRingSec.GetValueOnRenderThread() && FMath::Abs(G.In.SunEl) >= 10.f;
	const float Sec = FMath::Max(CVarRingSec.GetValueOnRenderThread(), .2f), Keep0 = FMath::Clamp(CVarRingKeep.GetValueOnRenderThread(), 0.f, 2500.f); const bool bCalm = CVarRingCalm.GetValueOnRenderThread() > 0 && Keep0 > 0.f && FMath::Abs(G.In.SunEl) >= 10.f; const float Keep = bCalm ? FMath::Max(Keep0, 2500.f) : Keep0;
	// 快要切鏡頭：那邊的還沒有，就等手上這份畫完、混完，再把那邊的畫進沒人在用的那份。畫好以後先不換新的，免得蓋掉；等太久、飛太遠了照舊換，換完再畫一次
	const bool bAhead = CVarRingAhead.GetValueOnRenderThread() > 0 && CVarRingCut.GetValueOnRenderThread() > 0 && G.AheadKind > 0 && GFrameNumberRenderThread - G.AheadFrame <= 2 && G.bRingReady && !G.bRingFull && !G.bRingCatch && G.Glide == 0;
	const auto Near = [&](const FState::FRing& R) { const double Zc = 2500.0 + G.In.LookUp, H = G.AheadAt.Z, D = FMath::Min(Zc, H - 500.0), U = FMath::Max(Zc, H + 700.0), A = (D - R.At.Z) / (D - H), B = (U - R.At.Z) / (U - H); return R.bDone && (G.AheadAt - R.At).Size() < 8000.0 && FMath::Min(A, B) > .7 && FMath::Max(A, B) < 1.4 && Turn(R.Sun, G.In.SunDir) <= .9f; };
	const bool bReadyThere = bAhead && Near(G.Ring[0]);
	const bool bFull = G.bRingFull; const int32 Parts = !bFull && !(bHoleWarm && (GFrameNumberRenderThread & 4)) /* 暖機：一格走完、分格走的兩種都要編到 */ && CVarRingOnly.GetValueOnRenderThread() <= 0.f ? FMath::Clamp(CVarRingPart.GetValueOnRenderThread(), 1, G.bRingCatch ? kPartMax / 2 : kPartMax) : 1; const int32 Into = bFull ? 1 : 0; int32 From = 0, To = 0;
	if (bFull) { To = Total; G.RingMix = 1.f; G.RingStrip = -1; G.bRingAhead = false; G.RingOwe = 0.f; G.bRingFull = false; G.bRingReady = true; UE_LOG(LogTemp, Display, TEXT("[AzrCloudPass] 海平線那圈雲整份重畫：中心 %s m、交接 %.0f km"), *Cam.ToString(), Km.X); }
	else
	{
		G.RingMix = FMath::Min(G.RingMix + Dt / kRingMixSec, 1.f);
		// 存著的那份還能不能用（azr.CloudRing.Keep）。平的距離：還在往中心飛就先不換（中心本來就放在前面），飛過頭才算。高度照舊 200 m，爬升、俯衝時遠雲不會被拉長。太陽 .3 度，低於 10 度時顏色變得快，.1 度
		const FVector Off = Cam - G.Ring[1].At; const double Flat = Off.Size2D(); const bool bKeep = Keep > 0.f && G.Glide == 0 && !G.bRingCatch;
		const bool bPark = (G.RingPark == 2 || bAhead) && Flat < 5000.0 && FMath::Abs(Off.Z) < 600.0;      // 登場那十幾秒先不換，切回飛機才有原來那圈可以用
		const double ZMost = bCalm ? FMath::Max(200.0, .2 * FMath::Abs(Cam.Z - 2500.0 - G.In.LookUp)) : 200.0;      // 遠雲的仰角照「離雲多高」的比例換算，差兩成拉長兩成，和 200 m 在 3,500 m 高時一樣
		const bool bFar = bPark ? false : bKeep ? FMath::Abs(Off.Z) > ZMost || Flat > (bCalm ? 4000.0 : FMath::Max(3000.0, 1.6 * Keep)) || (Flat > Keep && (Off.X * G.RingVel.X + Off.Y * G.RingVel.Y) >= 0.0) : Off.Size() > 200.0;
		if (bAhead && !bReadyThere && !G.bRingAhead && G.RingStrip >= 0 && G.RingStrip < Total * 6 / 10) { G.RingStrip = -1; G.RingTail = 0; G.RingOwe = 0.f; }      // 手上這份才畫不到六成：放掉，先畫要切過去的，不然 5 秒內來不及
		if (bAhead && !bReadyThere && G.RingStrip < 0 && G.RingMix >= 1.f) { G.RingStrip = G.RingTail = 0; G.RingOwe = 0.f; G.bRingAhead = G.bRingUrge = true; }
		else if (G.RingStrip < 0 && (!G.bRingReady || G.RingMix >= 1.f) && (!G.bRingReady || bFar || Turn(G.RingSun, G.In.SunDir) > (bPark ? .9f : !bKeep ? .02f : FMath::Abs(G.In.SunEl) < 10.f ? .1f : bCalm ? 1.f : FMath::Clamp(CVarRingSunDeg.GetValueOnRenderThread(), .1f, .9f)) || C.FlowT > 0.f || bHoleNew || (G.bRingAgain && !bReadyThere))) { G.bRingUrge = !G.bRingReady || G.bRingAgain || bHoleNew; G.RingWhy = (G.bRingAgain ? 16 : 0) | (Turn(G.RingSun, G.In.SunDir) > .1f ? 1 : 0); G.RingStrip = G.RingTail = 0; G.bRingAhead = false; G.RingOwe = 0.f; G.bRingAgain = false; if (G.Glide == 0) G.bRingCatch = false; }      // 停手以後開始畫的這一份就是新的時刻
		if (G.RingStrip >= 0 && Parts == 1 && G.RingTail < G.RingStrip) G.RingStrip = G.RingTail;      // 剛改回一格走完：還沒走完的幾條重畫
		if (G.RingStrip >= 0) G.RingWhy |= (FMath::Abs(Off.Z) > ZMost ? 2 : 0) | (bFar && FMath::Abs(Off.Z) <= ZMost ? 4 : 0) | (bHoleNew ? 8 : 0) | (G.bRingCatch || G.Glide != 0 ? 32 : 0) | (C.FlowT > 0.f ? 64 : 0) | (!bCanSlow ? 128 : 0) | (bAhead ? 256 : 0);
		G.bRingUrge |= !bCanSlow || bFar || bHoleNew || bAhead || G.bRingCatch || G.Glide != 0 || C.FlowT > 0.f;      // 慢慢畫的途中才飛遠：剩下的改回快的畫完
		if (G.RingStrip >= 0) { G.RingOwe += (G.bRingUrge ? Step : FMath::Min(Dt / FMath::Max(Slow, .2f), Step)) * Total; From = G.RingStrip; To = FMath::Min(From + FMath::FloorToInt(G.RingOwe), Total);
			if (Parts > 1 && To > G.RingTail + kPartMax) { To = FMath::Max(G.RingTail + kPartMax, From); G.RingOwe = FMath::Min(G.RingOwe, float(To - From) + 1.f); }      // 位置滿了就等前面的走完，不趕
			if (To < Total && To - From < CVarRingBatch.GetValueOnRenderThread()) To = From; G.RingOwe -= To - From; }      // 還沒湊滿就先欠著
	}
	auto& R = G.Ring[Into];
	if (bFull || (To > From && From == 0)) for (int32 I = 0; I < 6; I++) G.RingSky[I] = FVector3f(G.In.Sky[I]);
	if (bFull || bHoleWarm || (To > From && From == 0)) for (int32 I = 0; I < 2; I++) { G.RingDisA[I] = bHole ? G.In.DisA[I] : FVector4f(0, 0, 0, 0); G.RingDisB[I] = bHole ? G.In.DisB[I] : FVector4f(0, 0, 0, 0); }      // 一整圈都照同一刻的洞畫，頭尾才接得上
	if (bFull || (To > From && From == 0)) { R.bDone = bFull && !bPart; R.Ahead = 0; R.Sun = G.In.SunDir; if (bFull) { G.RingPark = 0; G.bRingAgain |= bPart; if (!bPart) G.Ring[0].bDone = false; } else if (G.RingPark == 2 && !G.bRingAhead) G.RingPark = 0;
		FVector Fly = G.RingVel * (1.5f * Sec + kRingMixSec); if (!G.bRingUrge && !bFull) { const float K = (1.5f * Slow + kRingMixSec) / (1.5f * Sec + kRingMixSec); Fly.X *= K; Fly.Y *= K; }      // 慢慢畫：平的方向放得更前面，高度照舊猜
		R.At = bFull ? Cam : Cam + Fly.GetClampedToMaxSize(2500.0);
		if (G.bRingAhead) R.At = G.AheadAt;
		else if (!bFull && Keep > 0.f) { const FVector2D Lead = FVector2D(R.At - Cam) + FVector2D(G.RingVel).GetSafeNormal() * Keep * .5; const double L = FMath::Max(Lead.Size(), 1.0), K = FMath::Min(1.0, 2500.0 / L); R.At.X = Cam.X + Lead.X * K; R.At.Y = Cam.Y + Lead.Y * K; }      // 存得久，中心就再往前放一點，前後兩頭離得差不多遠

		// 高度別猜到雲的高度去：著色器照「(雲高 − 圈的高) ÷ (雲高 − 鏡頭高)」換算仰角，圈的高度太接近雲，遠雲就被上下拉長到 2.9 倍，變成一條條直邊、一塊方框（12-31 10,000 ft 上下飛 ±300 ft，圈猜成 2,660 m）。
		//   往雲的高度靠近最多兩成；離開雲的那個方向照舊猜，爬升時才跟得上【提案】。雲高同 AzrP_RingUv 的 zc
		//   一路穿過雲的高度、會到另一邊 300 m 以外時不用擋：擋住的話圈停在雲的這一邊，飛機穿過去以後看到的還是從另一邊畫的雲（01-02 ROG 全力爬升的刷毛）【提案】
		const double PassZ = 2500.0 + G.In.LookUp; const bool bPass = CVarRingStiff.GetValueOnRenderThread() > 0.f && (Cam.Z > PassZ ? R.At.Z < PassZ - 300.0 : R.At.Z > PassZ + 300.0);
		if (!bFull && !G.bRingAhead && !bPass) { const double CloudZ = 2500.0 + G.In.LookUp; if (Cam.Z > CloudZ) R.At.Z = FMath::Max(R.At.Z, Cam.Z - 0.2 * FMath::Max(Cam.Z - CloudZ, 500.0)); else R.At.Z = FMath::Min(R.At.Z, Cam.Z + 0.2 * FMath::Max(CloudZ - Cam.Z, 700.0)); }
		R.At.Z = FMath::Max(R.At.Z, FMath::Min(Cam.Z, 100.0)); R.Top = FMath::Atan2(FMath::Max(kRingTopM - float(G.bRingAhead ? R.At.Z : FMath::Min(Cam.Z, R.At.Z)), 0.f) + 600.f, Km.X * 920.f); R.Top = FMath::Max(R.Top, .08f); if (!G.bRingAhead) G.RingSun = G.In.SunDir;
		// 上下各留 .4 度：鏡頭離開中心、換高度時讀得到外面一點。中層雲 6,500～7,470 m、畫到 60 km；卷雲 10,130～12,860 m、畫到 107 km（同 AzrCloudVolHigh.ush）
		R.HiKm = HiKm; if (HiKm.X > 0.f) { const float Z = float(R.At.Z); const auto El = [&](float H, float D) { return FMath::Atan2(H - Z, D * 1000.f); }; const float M0 = El(6500.f, Km.X * 1.04f) - .007f, M1 = El(7470.f, HiKm.X) + .007f, C0 = El(10130.f, 107.f) - .007f, C1 = El(12860.f, HiKm.Y) + .007f; R.HiRow = FVector4f(M1, (M1 - M0) / kHiRows, C1, (C1 - C0) / kHiRows); } }
	const bool bLive = Parts > 1 && G.RingStrip >= 0 && (To > From || G.RingTail < G.RingStrip);      // 有還沒走完的
	if (To > From || bLive)
	{
		RDG_EVENT_SCOPE_STAT(GB, AzrCloudRing, "AzrCloudRing");
		FAzrCloudCS::FPermutationDomain Perm; Perm.Set<FAzrCloudCS::FRing>(true); Perm.Set<FAzrCloudFlowDim>(C.FlowT > 0.f); const TShaderMapRef<FAzrCloudCS> Calm(Map, Perm); Perm.Set<FAzrCloudDisturbDim>(DisturbKind()); const TShaderMapRef<FAzrCloudCS> Pushed(Map, Perm);
		C.DisA0 = G.RingDisA[0]; C.DisB0 = G.RingDisB[0]; C.DisA1 = G.RingDisA[1]; C.DisB1 = G.RingDisB[1]; C.CamM = FVector3f(R.At); C.DisFire = FVector3f::ZeroVector; C.LampN = 0;      // 火光、爆炸燈一閃就過去，不存進圈
		FRDGTextureUAVRef A = GB.CreateUAV(Tex[Into], ERDGUnorderedAccessViewFlags::SkipBarrier), B = GB.CreateUAV(Dist[Into], ERDGUnorderedAccessViewFlags::SkipBarrier); int32 Each = 1; const bool bOne = bFull || CVarRingOnly.GetValueOnRenderThread() > 0.f;      // 整份重畫也一條一條送，一次送太長顯示卡會逾時
		const ERDGPassFlags Fl = !bFull && CVarRingAsync.GetValueOnRenderThread() > 0 && GSupportsEfficientAsyncCompute ? ERDGPassFlags::AsyncCompute : ERDGPassFlags::Compute;
		const float Only = CVarRingOnly.GetValueOnRenderThread(); const FVector See = View.GetViewDirection(); const double Yaw = FMath::RadiansToDegrees(FMath::Atan2(See.Y, See.X)); const FMatrix& Pm = View.ViewMatrices.GetProjectionMatrix();
		const double SeeHalf = See.Size2D() < .5 ? 180.0 : FMath::RadiansToDegrees(FMath::Atan(FMath::Sqrt(FMath::Square(1.0 / Pm.M[0][0]) + FMath::Square(1.0 / Pm.M[1][1])) / See.Size2D())) + 4.0;      // 歪著也蓋得到：照畫面對角線算
		// 只有朝著洞、看得到圈的起點以外那一截的幾條要算推開；其餘照平常畫
		const auto Hit = [&](int32 T)
		{
			if (bHoleWarm) return true;
			for (const FVector4f& D : G.RingDisA) if (D.Z > 1.f)
			{
				const FVector2D V(D.X - R.At.X, D.Y - R.At.Y); const double Az = 2.0 * PI * (T + .5) / Total, W = D.W + 500.0, Along = V.X * FMath::Sin(Az) + V.Y * FMath::Cos(Az), Near = FMath::Min(double(kBackFrom), Km.X * 900.0), Reach = FMath::Max(Along, Near), Off2 = V.SizeSquared() - Along * Along + FMath::Square(Reach - Along);
				if (Off2 < FMath::Square(W + (V.Size() + W) * PI / Total)) return true;      // 這一條離圓心最近的地方（近的一頭從圈的起點算）；加上半條的寬
			}
			return false;
		};
		if (R.HiKm.X > 0.f)
		{
			if (!R.Hi) { HiT = GB.CreateTexture(FRDGTextureDesc::Create2D(FIntPoint(kRingW, kHiRows * 2), PF_FloatRGBA, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudHiRing")); R.Hi = GB.ConvertToExternalTexture(HiT); AddClearUAVPass(GB, GB.CreateUAV(HiT), FVector4f(0.f, 0.f, 0.f, 1.f));
				HiZ = GB.CreateTexture(FRDGTextureDesc::Create2D(FIntPoint(kRingW / 4, kHiRows / 2), PF_R16F, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudHiRingZ")); R.HiZ = GB.ConvertToExternalTexture(HiZ); AddClearUAVPass(GB, GB.CreateUAV(HiZ), FVector4f(0.f, 0.f, 0.f, 0.f)); }
			else { HiT = GB.RegisterExternalTexture(R.Hi); HiZ = GB.RegisterExternalTexture(R.HiZ); }
		}
		FRDGTextureUAVRef const HiU = HiT ? GB.CreateUAV(HiT, ERDGUnorderedAccessViewFlags::SkipBarrier) : nullptr, HiZU = HiZ ? GB.CreateUAV(HiZ, ERDGUnorderedAccessViewFlags::SkipBarrier) : nullptr;
		const auto March = [&](int32 T, int32 Each, bool bBack, const TShaderRef<FAzrCloudCS>& CS, FRDGBufferUAVRef St, FUintVector4 Part)
		{
			FAzrCloudCS::FParameters* X = GB.AllocParameters<FAzrCloudCS::FParameters>(); X->BeamSplit = 0; X->BeamSkip = CVarBeamSplit.GetValueOnRenderThread() > 1 ? 1.f : 0.f; C.CamM.Z = bBack ? kBackZ + G.In.LookUp : float(R.At.Z); FillLight(GB, X, C, Tau, Mid, false);
			X->OutCloud = A; X->OutDist = B; X->TileMin = FUintVector2(T * kRingStrip, bBack ? kRingReal : 0); X->TileMax = FUintVector2((T + Each) * kRingStrip, bBack ? kRingH : kRingReal); X->ViewMin = FIntPoint::ZeroValue; X->Sparse = X->Parity = 0; X->SparseList = nullptr; X->SparseArgs = nullptr; X->Stride = 1; X->Offset = FUintVector2(0, 0); X->StepK = 1.f; X->RingHi = 0; X->PartSt = St; X->PartV = Part;
			X->PlanePos.W = 0.f; X->RingM = RingShape(Km.X); if (bBack) X->RingM.Y = FMath::Min(kBackFrom, .8f * X->RingM.X); X->RingTop = bBack ? kRingH * kRingStep : R.Top; X->RingCam = FVector3f(FVector(R.At.Y + G.In.WindM.X, R.At.X + G.In.WindM.Y, C.CamM.Z) * 100.0 + View.ViewMatrices.GetPreViewTranslation());
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("Ring %d +%d %d", T, Each, bBack ? 1 : 0), Fl, CS, X, FComputeShaderUtils::GetGroupCount(FIntPoint(Each * kRingStrip, bBack ? kRingBack : kRingReal), 8));
		};
		for (int32 T = From; T < To; T += Each)
		{
			const bool bPush = Hit(T); Each = 1; if (!bOne) while (T + Each < To && Hit(T + Each) == bPush) Each++;
			const TShaderRef<FAzrCloudCS> CS = bPush ? TShaderRef<FAzrCloudCS>(Pushed) : TShaderRef<FAzrCloudCS>(Calm);
			if (Only > 0.f && FMath::Abs(FMath::FindDeltaAngleDegrees(Yaw, 360.0 * (T + 0.5) / Total)) > Only) continue;
			if (bPart && FMath::Abs(FMath::FindDeltaAngleDegrees(Yaw, 360.0 * (T + 0.5) / Total)) > SeeHalf) continue;
			// 前 kRingReal 列：遠雲，照鏡頭真的高度，一排排都在自己的位置。後 kRingBack 列：貼在海平線的那層背景，從雲底的高度平看
			for (int32 Hi = 1; HiU && Hi <= 2; Hi++)
			{
				// 上層雲：只畫那一層，從圓柱開始。沒有核彈時才用，所以一律平常那份算式
				FAzrCloudCS::FParameters* X = GB.AllocParameters<FAzrCloudCS::FParameters>(); X->BeamSplit = 0; X->BeamSkip = 0.f; C.CamM.Z = float(R.At.Z); FillLight(GB, X, C, Tau, Mid, false); const float St = Hi == 1 ? R.HiRow.Y : R.HiRow.W;
				X->OutCloud = HiU; X->OutDist = HiZU; X->TileMin = FUintVector2(T * kRingStrip, (Hi - 1) * kHiRows); X->TileMax = FUintVector2((T + Each) * kRingStrip, Hi * kHiRows); X->ViewMin = FIntPoint::ZeroValue; X->Sparse = X->Parity = 0; X->SparseList = nullptr; X->SparseArgs = nullptr; X->Stride = 1; X->Offset = FUintVector2(0, 0); X->StepK = 1.f; X->RingHi = Hi;
				const float From0 = (Hi == 1 ? R.HiKm.X : R.HiKm.Y) * 1000.f; X->PlanePos.W = 0.f; X->RingM = FVector4f(From0, From0, Hi == 1 ? Km.X * 1040.f : 107000.f, St); X->RingTop = Hi == 1 ? R.HiRow.X : R.HiRow.Z + kHiRows * St; X->RingCam = FVector3f(FVector(R.At.Y + G.In.WindM.X, R.At.X + G.In.WindM.Y, C.CamM.Z) * 100.0 + View.ViewMatrices.GetPreViewTranslation()); X->HiM = FVector4f(0.f, 0.f, 0.f, FMath::Max(.9f * Pix, .00055f));
				FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("HiRing %d +%d %d", T, Each, Hi), Fl, TShaderRef<FAzrCloudCS>(Calm), X, FComputeShaderUtils::GetGroupCount(FIntPoint(Each * kRingStrip, kHiRows), 8));
			}
			if (Parts == 1) for (const bool bBack : {false, true}) March(T, Each, bBack, CS, nullptr, FUintVector4(0, 0, 0, 0));
		}
		if (bLive)
		{
			if (!G.RingPart) { AllocatePooledBuffer(FRDGBufferDesc::CreateStructuredDesc(sizeof(FUintVector4), kPartMax * kRingStrip * kRingH * 4), G.RingPart, TEXT("Azr.CloudRingPart")); }
			FRDGBufferUAVRef const St = GB.CreateUAV(GB.RegisterExternalBuffer(G.RingPart), ERDGUnorderedAccessViewFlags::SkipBarrier);
			Perm.Set<FAzrCloudCS::FPart>(true); const TShaderMapRef<FAzrCloudCS> BitPushed(Map, Perm); Perm.Set<FAzrCloudDisturbDim>(0); const TShaderMapRef<FAzrCloudCS> Bit(Map, Perm); const uint32 N = uint32(FMath::Max(CVarRingPartN.GetValueOnRenderThread(), 16));
			for (int32 T = From; T < To; T++) G.RingAge[T % kPartMax] = 0;
			for (int32 T = G.RingTail; T < To; T++) { uint8& Age = G.RingAge[T % kPartMax]; const TShaderRef<FAzrCloudCS> CS = Hit(T) ? TShaderRef<FAzrCloudCS>(BitPushed) : TShaderRef<FAzrCloudCS>(Bit); for (const bool bBack : {false, true}) March(T, 1, bBack, CS, St, FUintVector4(T % kPartMax, Age == 0 ? 1 : 0, Age + 1 >= Parts ? 0 : N, 0)); Age++; }
			while (G.RingTail < To && G.RingAge[G.RingTail % kPartMax] >= Parts) G.RingTail++;
		}
	}
	if (Parts == 1) G.RingTail = To;
	const bool bAll = (To > From || bLive) && G.RingTail >= Total;
	if (bAll)
	{
		// 整圈畫完：做一份平均的樣子
		FRDGTextureRef Small = GB.CreateTexture(Soft[Into]->Desc, TEXT("Azr.CloudRingSmall")); const TShaderMapRef<FAzrCloudRingSoftCS> CS(Map);
		for (int32 I = 0; I < 2; I++)
		{
			FAzrCloudRingSoftCS::FParameters* X = GB.AllocParameters<FAzrCloudRingSoftCS::FParameters>(); X->SoftIn = I ? Small : Tex[Into]; X->OutSoft = GB.CreateUAV(I ? Soft[Into] : Small); X->SoftWide = float(I); { const float Hv = FMath::Clamp((float(R.At.Z) - G.In.LookUp - 3000.f) / 5000.f, 0.f, 1.f); X->SoftK = FVector2f(1.f - .75f * Hv, 1.f - .5f * Hv); } X->SoftSmp = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Clamp, AM_Clamp>::GetRHI();
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("RingSoft %d", I), CS, X, FComputeShaderUtils::GetGroupCount(FIntPoint(256, 164), 8));
		}
	}
	if (!bFull && G.RingStrip >= 0 && G.bRingAhead) { G.RingStrip = To; if (bAll) { R.bDone = true; R.Ahead = G.AheadKind; G.RingStrip = -1; G.bRingAhead = false; UE_LOG(LogTemp, Display, TEXT("[AzrCloudPass] 切鏡頭之前先把那邊的遠雲畫好了：中心 %s m"), *R.At.ToString()); } }      // 先放著，切過去那格才上場
	else if (!bFull && G.RingStrip >= 0) { G.RingStrip = To; if (bAll) { UE_LOG(LogTemp, Verbose, TEXT("[AzrCloudPass] 遠雲圈換新：%s，畫的時候太陽走了 %.2f 度，中心離鏡頭 %.0f m，高度差 %.0f m，原因 %d（1 太陽、2 高度超過 200 m、4 飛遠、8 洞、16 換貼圖或剛回到中層雲下、32 有人在拉時刻、64 雲在變形、128 太陽低於 10 度、256 登場）"), G.bRingUrge ? TEXT("趕著畫") : TEXT("慢慢畫"), Turn(R.Sun, G.In.SunDir), (Cam - R.At).Size(), Cam.Z - G.Ring[1].At.Z, G.RingWhy); G.Ring[0].bDone = true; if (G.RingPark == 1) G.RingPark = 2; Swap(G.Ring[0], G.Ring[1]); G.RingMix = G.bRingReady ? 0.f : 1.f; G.RingStrip = -1; G.bRingReady = true; } }      // 畫完：這一份變上一份，新的上場
}

// 畫面那邊讀圈要的東西。沒開時給空圖、交接距離 0，CloudCS 整段跳過
void FillRing(FRDGBuilder& GB, FAzrCloudCS::FParameters* X, const FVector3f& CamM, bool bOn)
{
	FRDGTextureRef const None = GSystemTextures.GetBlackDummy(GB); X->RingM = bOn ? RingShape(G.RingKm.X) : FVector4f(0, 0, 0, 0); X->RingMix = G.RingMix; X->RingStiff = FMath::Clamp(CVarRingStiff.GetValueOnRenderThread(), 0.f, 10.f); X->RingW = bOn ? G.RingW : 0.f; X->RingSmp = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Clamp, AM_Clamp>::GetRHI();
	const FState::FRing& Was = G.Ring[G.RingMix < 1.f ? 0 : 1];      // 混完以後上一份可能正在重畫，不綁它
	const auto Off = [&CamM](const FState::FRing& R) { return FVector4f(FVector3f(FVector(CamM) - R.At), R.Top); };
	X->RingA = bOn ? GB.RegisterExternalTexture(Was.Tex) : None; X->RingAD = bOn ? GB.RegisterExternalTexture(Was.Dist) : None; X->RingAO = Off(Was);
	X->RingAS = bOn ? GB.RegisterExternalTexture(Was.Soft) : None; X->RingBS = bOn ? GB.RegisterExternalTexture(G.Ring[1].Soft) : None;
	X->RingB = bOn ? GB.RegisterExternalTexture(G.Ring[1].Tex) : None; X->RingBD = bOn ? GB.RegisterExternalTexture(G.Ring[1].Dist) : None; X->RingBO = Off(G.Ring[1]);
	// 遠處的上層雲：兩份都有才用。5,200 m 起漸漸改回真的算，5,700 m 以上、有核彈時不用
	const auto& A = G.Ring[0]; const auto& B = G.Ring[1]; const bool bMixed = G.RingMix >= 1.f, bHi = bOn && G.RingW > .999f && G.HiWas.X > 0.f && !G.In.bDisturb && B.Hi && B.HiKm == G.HiWas && (CVarRingCut.GetValueOnRenderThread() <= 0 || (FVector(FVector(CamM) - B.At).Size2D() < 5000.0 && (bMixed || FVector(FVector(CamM) - A.At).Size2D() < 5000.0))) && (bMixed || (A.Hi && A.HiKm == G.HiWas)); const float W = bHi ? FMath::Clamp((5700.f - CamM.Z) / 500.f, 0.f, 1.f) : 0.f;
	X->RingHi = 0; X->HiM = FVector4f(W > 0.f ? G.HiWas.X * 1000.f : 0.f, G.HiWas.Y * 1000.f, W, CVarHiRingFix.GetValueOnRenderThread() > 0 ? 1.f : 0.f); X->HiRA = A.HiRow; X->HiRB = B.HiRow; X->HiTB = W > 0.f ? GB.RegisterExternalTexture(B.Hi) : None; X->HiTA = W > 0.f && !bMixed ? GB.RegisterExternalTexture(A.Hi) : X->HiTB; X->HiHB = W > 0.f ? GB.RegisterExternalTexture(B.HiZ) : None; X->HiHA = W > 0.f && !bMixed ? GB.RegisterExternalTexture(A.HiZ) : X->HiHB;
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
TSharedPtr<FAzrCloudNoAaExtension, ESPMode::ThreadSafe>& GNoAa = *new TSharedPtr<FAzrCloudNoAaExtension, ESPMode::ThreadSafe>;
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
	const FSceneView* Seen = nullptr;
	virtual void PreRenderView_RenderThread(FRDGBuilder&, FSceneView& V) override { Seen = &V; }
	// 只給量時間用（azr.CloudPass.Async 3）：深度畫完、底色還沒畫就送出去，看提早能省多少。這時引擎這一格的空氣表還沒算，雲的空氣讀到舊的，畫面不對
	virtual void PreRenderBasePass_RenderThread(FRDGBuilder& GB, bool bDepth) override
	{
		const FSceneView* const V = Seen; Seen = nullptr; if (!V || !bDepth || CVarAsync.GetValueOnRenderThread() != 3 || !G.In.bOn || V->bIsSceneCapture || V->bIsReflectionCapture || !V->bIsViewInfo) return;
		if (const FSceneTextures* const T = static_cast<const FViewInfo&>(*V).GetSceneTexturesChecked()) EarlyCloud(GB, static_cast<const FViewInfo&>(*V), T->Depth.Target);
	}
	virtual void PostRenderBasePassDeferred_RenderThread(FRDGBuilder& GB, FSceneView& V, const FRenderTargetBindingSlots&, TRDGUniformBufferRef<FSceneTextureUniformParameters>) override
	{
		if (!G.In.bOn || V.bIsSceneCapture || V.bIsReflectionCapture || !V.bIsViewInfo) return;
		const FSceneTextures* T = static_cast<const FViewInfo&>(V).GetSceneTexturesChecked();
		if (T && CVarAsync.GetValueOnRenderThread() != 3) EarlyCloud(GB, static_cast<const FViewInfo&>(V), T->Depth.Target);
		if (T && CVarVelocity.GetValueOnRenderThread() > 0 && T->Velocity && !T->Velocity->HasBeenProduced()) AddClearRenderTargetPass(GB, T->Velocity, FLinearColor::Transparent);
	}
};
TSharedPtr<FAzrCloudVelocityExtension, ESPMode::ThreadSafe>& GVel = *new TSharedPtr<FAzrCloudVelocityExtension, ESPMode::ThreadSafe>;

// 導演 12-27 16:57：「海面不必每個點都算，只要算1/4或1/2就好　隔著點算，中間用過渡」；17:02：「記得要交錯　例如第一排 010101　第二排要101010」。算幾分之幾由 AzrOceanActor 設在海的材質上，這裡只補過渡
TAutoConsoleVariable<int32> CVarOceanRate(TEXT("azr.OceanRate"), 2, TEXT("海面每幾點算一次（預設 2，導演 12-27 17:06：「海1/4」）：0＝每點都算；1＝算一半（1/2）；2＝算四分之一（1/4）；算的點一排排交錯。中間用過渡補（azr.OceanRateSoft）。顯示卡不支援就照舊每點算"), ECVF_RenderThreadSafe);
TAutoConsoleVariable<int32> CVarOceanRateSoft(TEXT("azr.OceanRateSoft"), 1, TEXT("azr.OceanRate 開著時：1＝中間補過渡，2＝12-27 晚以前的補法（中遠景會多閃，只給對照用），0＝不補（只給對照用，會看到一格一格）"), ECVF_RenderThreadSafe);
TRefCountPtr<IPooledRenderTarget>& GSeaHist = *new TRefCountPtr<IPooledRenderTarget>; uint32 GSeaHistFrame = 0; float GSeaHistExp = 1.f; FIntRect GSeaHistRect; int32 GSeaHistRate = 0;      // 上一格補好的海（只給主畫面）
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
		X->SeaHistUv = FVector4f(1.f / E.X, 1.f / E.Y, (R.Max.X - .5f) / E.X, (R.Max.Y - .5f) / E.Y); X->SeaHistOn = bHist ? 1.f : 0.f; X->SeaExp = VI.PreExposure / FMath::Max(GSeaHistExp, 1e-9f); X->SeaFollowOld = CVarOceanRateSoft.GetValueOnRenderThread() == 2 ? 1.f : 0.f;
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
	FRDGBuilder* GB = nullptr; const FSceneView* View = nullptr; FRDGTextureRef Cloud = nullptr, Dist = nullptr, Front = nullptr, FxNow[2] = {}; FAzrCloudCommon C; FVector Cam; FVector2D Wind; FVector2f AaJit = FVector2f::ZeroVector; FIntRect R; int32 FxSet = 0; bool bRing = false, bFxDirect = false;
};
bool GEnvShot = false;      // 這一格有真的拍機身反光（azr.CloudRing.Yield），主畫面畫雲時讀完就清掉
FAzrCloudFrame& GEarly = *new FAzrCloudFrame;      // 提早算好的（azr.CloudPass.Async），只有同一格、同一個畫面能用

bool CanRender(const FSceneView& View)
{
	if (!G.In.bOn || View.bIsReflectionCapture || !View.Family || !View.Family->EngineShowFlags.Cloud) return false;
	for (int32 I = 0; I < 6; I++) if (!G.Tex[I] || !G.Tex[I]->GetReferencedTexture()) return false;
	// F-14 四周實景（機身反光）也是場景擷取：那裡的引擎雲跟著主畫面一起關了，所以由這裡畫。只借用主畫面算好的陽光資料，不更新、不沿用上一格
	return !View.bIsSceneCapture || (G.Aux && G.Tau[0] && G.Tau[1]);
}

// ---- 機身反光那一面（azr.CloudPass.EnvPair）：拍的時候只留下深度和鏡頭，等同一格的主畫面算雲時一起算，再疊回那張小圖
//   azr.F14EnvSplit：六面各留一份沒有雲的底（天、海、島）。輪到的那一面不用再拍場景，拿底、只重算雲（雲用飛機現在的位置），底隔久一點才重拍
struct FAzrEnvWait
{
	TUniquePtr<FSceneView> View; TUniformBufferRef<FViewUniformShaderParameters> Ub; FMatrix ViewM, ProjM; FIntRect R; FVector From = FVector::ZeroVector, At = FVector::ZeroVector; uint32 Frame = 0;      // From＝拍底的位置、At＝現在的位置（cm）
	TRefCountPtr<IPooledRenderTarget> Depth, Base, Keep[2];      // Base：沒有雲的底。Keep：這個鏡頭的天空表，不抓住的話會被還回去，主畫面拿去重畫，疊雲時就讀到別人的
	FTextureRHIRef To; uint32 ToFrame = 0; FAzrSkyJob Job; FAzrCloudFrame Now; bool bWait = false, bShot = false;
};
FAzrEnvWait* const GEnvs = new FAzrEnvWait[6]; FAzrEnvWait* GEnv = GEnvs;      // GEnv＝這一格輪到的那一面
std::atomic<uint32> GEnvHeld{0};      // 哪幾面有底可以用（主執行緒看這個決定要不要拍）
void EnvDrop() { GEnvHeld = 0; for (int32 I = 0; I < 6; I++) { GEnvs[I].bWait = false; GEnvs[I].Now = FAzrCloudFrame(); GEnvs[I].Job = FAzrSkyJob(); } }

bool EnvHold(const FPostOpaqueRenderParameters& P, const FSceneView& V)
{
	if (V.bIsSceneCaptureCube) return false; const uint32 Had = GEnvHeld; EnvDrop();
	if (CVarEnvPair.GetValueOnRenderThread() <= 0 || !V.bIsViewInfo || !GEnv->To || GFrameNumberRenderThread - GEnv->ToFrame > 1) return false;
	const FViewInfo& I = static_cast<const FViewInfo&>(V); if (!I.CachedViewUniformShaderParameters || I.PreExposure != 1.f || FIntPoint(GEnv->To->GetSizeXY()) != P.ViewportRect.Size() || P.ViewportRect.Min != FIntPoint::ZeroValue) return false;
	GEnv->View = MakeUnique<FSceneView>(V); GEnv->View->bIsViewInfo = false; GEnv->Ub = TUniformBufferRef<FViewUniformShaderParameters>::CreateUniformBufferImmediate(*I.CachedViewUniformShaderParameters, UniformBuffer_MultiFrame);      // 自己存一份。引擎那份只保證活一格，Windows 上記憶體會被別人蓋掉：沿用舊底的那幾面讀到亂的鏡頭資料，進雲時整架機身一格變暗（ROG 2027-01-03）
	GEnv->ViewM = P.ViewMatrix; GEnv->ProjM = P.ProjMatrix; GEnv->R = P.ViewportRect; GEnv->Frame = GFrameNumberRenderThread; GEnv->From = GEnv->At = FVector(P.ViewMatrix.Inverse().GetOrigin());
	GEnv->Keep[0] = I.SkyAtmosphereViewLutTexture; GEnv->Keep[1] = I.SkyAtmosphereCameraAerialPerspectiveVolume; P.GraphBuilder->QueueTextureExtraction(P.DepthTexture, &GEnv->Depth, ERHIAccess::SRVMask); GEnv->bWait = GEnv->bShot = true; GEnvHeld = Had; return true;
}

void EnvParams(FRDGBuilder& GB, FPostOpaqueRenderParameters& P)
{
	P.ViewMatrix = FTranslationMatrix(GEnv->From - GEnv->At) * GEnv->ViewM; P.ProjMatrix = GEnv->ProjM; P.DepthTexture = GB.RegisterExternalTexture(GEnv->Depth, TEXT("Azr.EnvDepth")); P.ViewUniformBuffer = GEnv->Ub; P.ViewportRect = GEnv->R; P.GraphBuilder = &GB; P.View = reinterpret_cast<const FViewInfo*>(GEnv->View.Get());
}

// 算雲（還沒疊上去）。Fl：放在顯示卡哪一條隊伍。Later：最後那一步先不送，交給呼叫的人和主畫面一起送（只給機身反光那一面）
void Compute(FPostOpaqueRenderParameters& P, ERDGPassFlags Fl, FAzrCloudFrame& O, FAzrSkyJob* Later = nullptr)
{
	const FSceneView& View = reinterpret_cast<const FSceneView&>(*P.View); const bool bCap = View.bIsSceneCapture;
	FRDGBuilder& GB = *P.GraphBuilder; FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel);

	const FVector Cam = P.ViewMatrix.Inverse().GetOrigin() * 0.01;      // m
	FAzrCloudCommon C; const FVector2D At = FillCommon(C, Cam, TUniformBufferRef<FViewUniformShaderParameters>(P.ViewUniformBuffer));
	// ---- 震盪束的網格。每一種雲都要（立體雲海、認可的那片日落雲），所以空白圖一開始就給：沒開過砲、換關、讀取時用得到 BeamTex 的著色器才不會因為沒給值當掉（1/1 遊戲電腦，azr.CloudVol 0）
	C.BeamSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI(); C.BeamTex = GSystemTextures.GetVolumetricBlackDummy(GB); C.TearTex = C.BeamTex; C.BeamLit = C.BeamTex; C.BeamWide = C.BeamTex; C.BeamMove = C.BeamTex; C.BeamWin = FVector4f(0, 0, 0, 0); C.BeamWrap = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Wrap, AM_Clamp>::GetRHI(); C.BeamOpt = FVector4f(CVarBeamStill.GetValueOnRenderThread(), CVarBeamWall.GetValueOnRenderThread(), CVarBeamOff.GetValueOnRenderThread(), CVarBeamClear.GetValueOnRenderThread());
	const auto Beams = [&](bool bNoOcc)      // bNoOcc：不算中間的雲擋掉多少光（那片日落雲不是用立體雲海的貼圖）
	{
		if (G.In.BeamN <= 0) { if (!bCap) { G.Beam.SafeRelease(); G.Lit.SafeRelease(); G.Tear.SafeRelease(); G.Wide.SafeRelease(); G.Shift.SafeRelease(); } }
		else
		{
			bool bSwap = false;      // 任務重來、第 13 發接手最舊那一塊：位置跳很遠或方向變了，就當作從來沒算過
			if (!bCap || !G.Beam) for (int32 I = 0; I < G.In.BeamN; I++)
			{
				const int32 Slot = FMath::Clamp(int32(G.In.BeamC[I].W), 0, 11); const FVector4f &A = G.In.BeamA[I], &B = G.In.BeamB[I];
				if (G.WideOpen[Slot] >= 0.f && (FVector3f(A - G.BeamFrom[Slot]).SizeSquared() > 500.f * 500.f || (FVector3f(B) | FVector3f(G.BeamTo[Slot])) < .99999f)) { bSwap = true; G.BeamOpen[Slot] = -1.f; G.WideOpen[Slot] = -1.f; }
				G.BeamFrom[Slot] = A; G.BeamTo[Slot] = B;
			}
			const bool bNew = !G.Beam; FRDGTextureRef Grid = bNew ? GB.CreateTexture(FRDGTextureDesc::Create3D(FIntVector(192, 48, 48 * 12), PF_FloatRGBA, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudBeam")) : GB.RegisterExternalTexture(G.Beam);
			FRDGTextureRef Lit = bNew || !G.Lit ? GB.CreateTexture(FRDGTextureDesc::Create3D(FIntVector(192, 48, 48 * 12), PF_R8G8B8A8, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudBeamLit")) : GB.RegisterExternalTexture(G.Lit);
			if (bNew) { G.Beam = GB.ConvertToExternalTexture(Grid); G.Lit = GB.ConvertToExternalTexture(Lit); }
			if (bNew || !bCap)
			{
				RDG_EVENT_SCOPE_STAT(GB, AzrCloudLight, "AzrCloudBeam"); const TShaderMapRef<FAzrCloudBeamCS> CS(Map); FRDGTextureUAVRef Uav = GB.CreateUAV(Grid, ERDGUnorderedAccessViewFlags::SkipBarrier), UavL = GB.CreateUAV(Lit, ERDGUnorderedAccessViewFlags::SkipBarrier);
				for (int32 I = 0; I < G.In.BeamN; I++)
				{
					// 缺口慢慢補回來時，空的地方也跟著變：每變千分之五重算一次
					const int32 Slot = FMath::Clamp(int32(G.In.BeamC[I].W), 0, 11); float& Open = G.BeamOpen[Slot]; const bool bMove = G.In.BeamE[I].W >= .5f, bStop = !bMove && G.BeamLeft[Slot] > 0 && --G.BeamLeft[Slot] == 0, bFill = bNew || bStop || FMath::Abs(Open - G.In.BeamD[I].X) >= .005f; if (!bMove && !bFill) continue;
					// 光束跟著平移時，光和空的地方輪流算，一次四分之一；剛開砲、缺口在補、停下來那一次全部算
					const bool bAll = bFill || G.In.BeamAge < .2f; Open = G.In.BeamD[I].X; G.BeamLeft[Slot] = bAll ? 0 : 8;      // 停了 8 格才算真的停（變細以後本來就四格才算一次）
					FAzrCloudBeamCS::FParameters* X = GB.AllocParameters<FAzrCloudBeamCS::FParameters>(); X->C = C; X->OutBeam = Uav; X->OutLit = UavL; X->BeamK = I + (bNoOcc ? 100 : 0); X->BeamTurn = bAll ? -1 : int32(G.BeamTurn++ & 3); ClearUnusedGraphResources(CS, X);
					FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("BeamCS %d", I), CS, X, FIntVector(48, 12, 12));
				}
			}
			if (!G.Tear)
			{
				FRDGTextureRef T = GB.CreateTexture(FRDGTextureDesc::Create3D(FIntVector(192), PF_R8G8, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudTear")); G.Tear = GB.ConvertToExternalTexture(T);
				const TShaderMapRef<FAzrCloudBeamCS> CS(Map); FAzrCloudBeamCS::FParameters* X = GB.AllocParameters<FAzrCloudBeamCS::FParameters>(); X->C = C; X->OutBeam = GB.CreateUAV(T); X->OutLit = GB.CreateUAV(Lit); X->BeamK = 1000; X->BeamTurn = -1; ClearUnusedGraphResources(CS, X);
				FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("BeamTear"), CS, X, FIntVector(48)); C.TearTex = T;
			}
			else C.TearTex = GB.RegisterExternalTexture(G.Tear);
			C.BeamTex = Grid; C.BeamLit = Lit;
			// 合成大網格：剛開砲、光束平移、缺口在補的那幾發附近才重算，鏡頭前進只補新進來的那幾排
			constexpr float kCell = 87100.f / 2048.f, kX0 = -13550.f, kY0 = -55680.f; const bool bWide = !G.Wide;
			FRDGTextureRef Wide = bWide ? GB.CreateTexture(FRDGTextureDesc::Create3D(FIntVector(512, 512, 64), PF_R8G8, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudBeamWide")) : GB.RegisterExternalTexture(G.Wide);
			FRDGTextureRef Shift = bWide ? GB.CreateTexture(FRDGTextureDesc::Create3D(FIntVector(256, 256, 32), PF_FloatRGBA, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudBeamMove")) : GB.RegisterExternalTexture(G.Shift);
			if (bWide) { G.Wide = GB.ConvertToExternalTexture(Wide); G.Shift = GB.ConvertToExternalTexture(Shift); }
			if (bWide || !bCap)
			{
				const FIntPoint To(FMath::RoundToInt((C.CamM.X - kX0) / (8.f * kCell)) * 8, FMath::RoundToInt((C.CamM.Y - kY0) / (8.f * kCell)) * 8); uint32 Mask = bWide || bSwap ? 1u << 31 : 0u; bool bLeft[12]; for (int32 I = 0; I < 12; I++) bLeft[I] = G.WideOpen[I] >= 0.f;
				for (int32 I = 0; I < G.In.BeamN; I++) { const int32 Slot = FMath::Clamp(int32(G.In.BeamC[I].W), 0, 11); bLeft[Slot] = false; if (G.In.BeamE[I].W >= .5f || G.WideOpen[Slot] < 0.f || FMath::Abs(G.WideOpen[Slot] - G.In.BeamD[I].X) >= .005f) { Mask |= 1u << I; G.WideOpen[Slot] = G.In.BeamD[I].X; } }
				for (int32 I = 0; I < 12; I++) if (bLeft[I]) { Mask |= 1u << 31; G.WideOpen[I] = -1.f; }      // 有一道補滿、拿掉了
				if (Mask || To != G.WideAt)
				{
					RDG_EVENT_SCOPE_STAT(GB, AzrCloudLight, "AzrCloudBeam"); const TShaderMapRef<FAzrCloudBeamMergeCS> CS(Map); FAzrCloudBeamMergeCS::FParameters* X = GB.AllocParameters<FAzrCloudBeamMergeCS::FParameters>(); X->C = C; X->OutWide = GB.CreateUAV(Wide); X->OutMove = GB.CreateUAV(Shift);
					X->MergeAt = FIntVector4(To.X, To.Y, G.WideAt.X, G.WideAt.Y); X->MergeMask = Mask; ClearUnusedGraphResources(CS, X); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("BeamMergeCS"), CS, X, FIntVector(64, 64, 8)); G.WideAt = To;
				}
			}
			C.BeamWide = Wide; C.BeamMove = Shift; C.BeamWin = FVector4f(G.WideAt.X * kCell + kX0, G.WideAt.Y * kCell + kY0, CVarBeamWide.GetValueOnRenderThread() * kCell, 0.f);
		}
	};

	// 認可的那片日落雲不用下面這些先算好的圖（那是照立體雲海算的）
	FRDGTextureRef Tau[2] = {}, Mid = nullptr; FAzrSkyJob SkyJob; bool bRing = false; const bool bKit = G.In.bKit;
	if (bKit) { C.Aux = Tau[0] = Tau[1] = GSystemTextures.GetVolumetricBlackDummy(GB); Beams(true); }
	else
	{
	// ---- 雲形的三個大尺度的量：雲形貼圖換了才重算
	if (!bCap) for (int32 I = 0; I < 8; I++) { FRHITexture* const Now = G.Tex[I] ? G.Tex[I]->GetReferencedTexture() : nullptr; if (Now != G.RingFrom[I]) { G.RingFrom[I] = Now; if (I != 5 && I != 7) G.bRingFull = true; else G.bRingAgain = true; } }      // 換了雲：圈整份重畫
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
	Beams(false);
	if (!bCap) RunProbe(GB, Map, C);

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
	const bool bPace = !bCap && LightSec > 0.f && !bFull && !G.bHold; const int32 Paced = bPace ? PacedRows(G.LightOwe, View, DisturbPace(G.Glide > 0 ? FMath::Min(LightSec, 1.f) : LightSec), Dim.Y, LightMax) : 0;
	const bool bRest = bPace && Paced == 0;      // 這一格立體陽光資料不更新，照用現有的
	for (int32 I = 0; I < 2; I++)
	{
		if (G.Tau[I] && (bCap || G.Dim == Dim)) Tau[I] = GB.RegisterExternalTexture(G.Tau[I]);
		else { Tau[I] = GB.CreateTexture(FRDGTextureDesc::Create3D(Dim, PF_R16F, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudTau")); G.Tau[I] = GB.ConvertToExternalTexture(Tau[I]); }
	}
	if (!bCap) { G.Dim = Dim; G.BakedSun = G.In.SunDir; G.BakedAt = At; }
	if (!bCap && CVarExact.GetValueOnRenderThread() == 0)
	{
		RDG_EVENT_SCOPE_STAT(GB, AzrCloudLight, "AzrCloudLight");
		// 核彈推開雲時照 DisturbPace 秒數更新，影子才跟得上【提案】；LightSec 0 時照舊每格四倍
		const int32 N = FMath::Max(FMath::Clamp(CVarLightFrames.GetValueOnRenderThread(), 1, 256) / (G.In.bDisturb && !bPace ? 4 : 1), 1), Rows = Paced > 0 ? Paced : FMath::DivideAndRoundUp(Dim.Y, bFull ? kFullSplit : N);
		FAzrCloudLightCS::FPermutationDomain LightPerm; LightPerm.Set<FAzrCloudDisturbDim>(G.In.bDisturb ? DisturbKind() : 0); LightPerm.Set<FAzrCloudFlowDim>(C.FlowT > 0.f);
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
			// 核彈推開雲時多留一份「上一次算的」，畫的時候慢慢走過去（AzrCloudPass.usf 的 TauP0）
			const bool bCopy = G.In.bDisturb && bPace && !bFull; if (!bCopy) G.TauPrev[I].SafeRelease();
			else if (!G.TauPrev[I]) { FRDGTextureRef T = GB.CreateTexture(Tau[I]->Desc, TEXT("Azr.CloudTauPrev")); G.TauPrev[I] = GB.ConvertToExternalTexture(T); AddCopyTexturePass(GB, Tau[I], T, FRHICopyTextureInfo()); }
			FRDGTextureUAVRef Uav = GB.CreateUAV(Tau[I], ERDGUnorderedAccessViewFlags::SkipBarrier);
			if (I == 1 && !bFull && (G.LightFrame++ & 3)) continue;      // 第 1 份只給約 30 km 外的雲用，每四格才更新一次
			for (int32 S = 0; S < (bFull ? kFullSplit : 1); S++)
			{
				const int32 A = bFull ? S * Rows : G.Row[I], B = FMath::Min(A + Rows, Dim.Y); if (A >= B) continue;
				if (bCopy) { FRHICopyTextureInfo Cp; Cp.Size = FIntVector(Dim.X, B - A, Dim.Z); Cp.SourcePosition = Cp.DestPosition = FIntVector(0, A, 0); AddCopyTexturePass(GB, Tau[I], GB.RegisterExternalTexture(G.TauPrev[I]), Cp); }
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
		const bool bAll = !G.Thr || G.ThrKind != C.HighOn || (G.Glide == 0 && Far(G.ThrSun, C.SunDir)) || (G.ThrAt - Here).Size() > 4000.0 || G.ThrFrom[0] != From[0] || G.ThrFrom[1] != From[1];
		FRDGTextureRef Thr = G.Thr ? GB.RegisterExternalTexture(G.Thr) : GB.CreateTexture(FRDGTextureDesc::Create3D(FIntVector(N, N, 4), PF_R16F, FClearValueBinding::White, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudHighTab")); if (!G.Thr) G.Thr = GB.ConvertToExternalTexture(Thr);
		if (bAll) G.ThrRow = 0;
		if (bAll || !bRest)
		{
		const int32 A = G.ThrRow, B = bAll ? N : FMath::Min(A + 64, N);
		FAzrCloudAuxCS::FPermutationDomain Perm; Perm.Set<FAzrCloudAuxCS::FThrough>(true); Perm.Set<FAzrCloudDisturbDim>(G.In.bDisturb ? DisturbKind() : 0); const TShaderMapRef<FAzrCloudAuxCS> CS(Map, Perm);
		FAzrCloudAuxCS::FParameters* X = GB.AllocParameters<FAzrCloudAuxCS::FParameters>(); X->C = C; X->OutAux = GB.CreateUAV(Thr); X->AuxDim = FUintVector3(N, B, 4); X->AuxZ = A;
		ClearUnusedGraphResources(CS, X); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("HighTab rows %d-%d", A, B), Fl, CS, X, FIntVector(N / 8, FMath::DivideAndRoundUp(B - A, 8), 4));
		G.ThrRow = B >= N ? 0 : B; G.ThrKind = C.HighOn; G.ThrSun = C.SunDir; G.ThrAt = Here; G.ThrFrom[0] = From[0]; G.ThrFrom[1] = From[1];
		}
	}
	// ---- 中層雲往太陽的立體圖：同樣平常每格更新幾排。分布 2 有兩層、格子多，一輪慢一倍（太陽每分鐘最多 2.5 度，一輪走 .09 度）【提案】
	//   一輪裡全部的格子照同一個太陽方向算，而且是「等到完全換上去時（兩輪後）太陽會在的位置」，所以慢慢換不會讓光落後
	if (!bCap) UpdateMap(GB, Map, C, bFull);
	if (CVarMidCache.GetValueOnRenderThread() == 0 || C.HighOn < .5f) { if (!bCap) { G.Mid.SafeRelease(); G.MidDrop(); } }
	else if (bCap) { if (G.Mid && G.MidKind == C.HighOn) Mid = GB.RegisterExternalTexture(G.Mid); }
	else
	{
		const int32 Layers = C.HighOn < 1.5f ? 16 : C.HighOn < 2.5f ? 44 : 24;      // 同 AzrCloudMidTau.ush 的 AzrMid_Depth
		const FIntVector MD(512, 512, Layers); const bool bAll = bFull || !G.Mid || G.MidKind != C.HighOn, bNew = G.bHold && !bAll;      // bNew＝換光中：舊的先不動，新的光算在 MidNew，跟低雲那兩份同一格換上
		const bool bFade = !bAll && !bNew;      // 核彈推開雲時也慢慢換，直接改正在看的那張會一輪一跳
		if (bFade && !bRest && G.MidRow >= MD.Y) { TRefCountPtr<IPooledRenderTarget> Old = G.Mid; if (G.MidB) G.Mid = G.MidB; else Old = nullptr; G.MidB = G.MidC; G.MidC = Old; G.MidRow = 0; }
		if (bAll) { G.MidDrop(); if (G.MidRow >= MD.Y) G.MidRow = 0; }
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
		const int32 Round = FMath::Max(FMath::Clamp(CVarLightFrames.GetValueOnRenderThread(), 1, 256) * (Layers > 40 ? 2 : 1) / (G.In.bDisturb && !bPace ? 4 : 1), 1), Rows = G.In.bDisturb && Paced > 0 && !bAll ? FMath::DivideAndRoundUp(MD.Y * Paced, Dim.Y) : FMath::DivideAndRoundUp(MD.Y, bAll ? kFullSplit : Round);
		FAzrCloudMidCS::FPermutationDomain Perm; Perm.Set<FAzrCloudDisturbDim>(G.In.bDisturb ? DisturbKind() : 0); Perm.Set<FAzrCloudFlowDim>(C.FlowT > 0.f);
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
	if (!bCap) { if (bFull) G.bSkyFull = true; if (G.bSkyFull || !(CVarNukeTest.GetValueOnRenderThread() & 16)) RenderSkyCapture(GB, Map, View, C, Tau, Mid, CVarSkyPair.GetValueOnRenderThread() > 0 ? &SkyJob : nullptr); }
	if (!bCap && G.bHold && G.HoldRow >= Dim.Y)
	{
		// 算好了，下一格換上。天空拍攝不整份重畫，照平常一塊一塊換過去
		for (int32 I = 0; I < 2; I++) { G.Tau[I] = G.TauNew[I]; G.TauNew[I].SafeRelease(); G.Row[I] = 0; }
		if (G.MidNew) { G.Mid = G.MidNew; G.MidNew.SafeRelease(); G.MidDrop(); }
		G.bHold = false; G.BakedSun = G.GoalSun;
	}
	// 鏡頭拉近到圈圖的一格比兩個像素還粗時不用圈，照舊真的畫
	const FMatrix& Proj = View.ViewMatrices.GetProjectionMatrix(); const bool bRingFit = !bCap && 2.0 / (Proj.M[1][1] * FMath::Max(P.ViewportRect.Height(), 1)) > PI / kRingW;
	bool bRingRun = false; if (!bCap) { const float World = View.Family->Time.GetDeltaWorldTimeSeconds(); RingWant(FVector(C.CamM), World > 0.f ? World : View.Family->Time.GetDeltaRealTimeSeconds(), bRingRun); }
	const bool bYield = CVarRingYield.GetValueOnRenderThread() > 0 && !bCap && GEnvShot && G.bRingReady && G.RingStrip > 0 && !G.bRingFull && !G.bRingCut && !G.bRingAgain && !G.bRingHole && !G.bRingCatch && !G.bRingAhead && G.Glide == 0 && C.FlowT <= 0.f; if (!bCap) GEnvShot = false;      // 畫到一半才停；還沒開始的那格照舊（要先定中心）
	if (bRingFit && bRingRun && !bYield && !(G.bRingReady && (CVarSweep.GetValueOnRenderThread() & 2))) RenderRing(GB, Map, View, C, Tau, Mid, float(2.0 / (Proj.M[1][1] * FMath::Max(P.ViewportRect.Height(), 1))));
	bRing = bRingFit && bRingRun && G.bRingReady && G.RingW > .001f;
	}

	// ---- 畫雲
	RDG_EVENT_SCOPE_STAT(GB, AzrCloud, "AzrCloud");
	const FIntRect FullR = P.ViewportRect; const FIntPoint FullSize = FullR.Size();
	// 雲用小一點的畫面算：鏡頭的參數、深度都換成小的那一份，下面整段照舊；最後才放大
	const float Scale = FMath::Clamp(CVarScale.GetValueOnRenderThread(), .5f, 1.f); const bool bSmall = Scale < .995f && !bCap && !G.In.bKit && !G.In.bDisturb && G.In.BeamN <= 0 && View.bIsViewInfo;
	const FIntPoint Size = bSmall ? FIntPoint(FMath::CeilToInt(FullSize.X * Scale), FMath::CeilToInt(FullSize.Y * Scale)) : FullSize; const FIntRect R = bSmall ? FIntRect(FIntPoint::ZeroValue, Size) : FullR;
	FRDGTextureRef Depth = P.DepthTexture; const auto FullView = C.View; TUniformBufferRef<FViewUniformShaderParameters> NowView(P.ViewUniformBuffer);
	const auto ScaleFill = [&]() { FAzrCloudScaleCS::FParameters* const X = GB.AllocParameters<FAzrCloudScaleCS::FParameters>(); X->SceneDepth = P.DepthTexture; X->ViewMin = FullR.Min; X->Size = FullSize; X->LowSize = Size; return X; };
	if (bSmall)
	{
		const FViewInfo& I = static_cast<const FViewInfo&>(View); FViewUniformShaderParameters U = *I.CachedViewUniformShaderParameters;
		I.SetupViewRectUniformBufferParameters(U, Size, R, I.ViewMatrices, I.PrevViewInfo.ViewMatrices); NowView = TUniformBufferRef<FViewUniformShaderParameters>::CreateUniformBufferImmediate(U, UniformBuffer_SingleFrame); C.View = NowView;
		Depth = GB.CreateTexture(FRDGTextureDesc::Create2D(Size, PF_R32_FLOAT, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudLowDepth"));
		FAzrCloudScaleCS::FParameters* const X = ScaleFill(); X->OutDepth = GB.CreateUAV(Depth); FAzrCloudScaleCS::FPermutationDomain Pm; Pm.Set<FAzrCloudScaleCS::FUp>(false); const TShaderMapRef<FAzrCloudScaleCS> CS(Map, Pm); ClearUnusedGraphResources(CS, X);
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("LowDepth %dx%d", Size.X, Size.Y), Fl, CS, X, FComputeShaderUtils::GetGroupCount(Size, 8));
	}
	FRDGTextureRef Cloud = GB.CreateTexture(FRDGTextureDesc::Create2D(Size, PF_FloatRGBA, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.Cloud"));
	FRDGTextureRef Dist = GB.CreateTexture(FRDGTextureDesc::Create2D(Size, PF_R32_FLOAT, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudDist"));
	FRDGTextureUAVRef CloudUav = GB.CreateUAV(Cloud, ERDGUnorderedAccessViewFlags::SkipBarrier), DistUav = GB.CreateUAV(Dist, ERDGUnorderedAccessViewFlags::SkipBarrier);
	const int32 Tiles = Later ? 1 : FMath::Clamp(CVarTiles.GetValueOnRenderThread(), 1, 64), H = FMath::DivideAndRoundUp(FMath::DivideAndRoundUp(Size.Y, Tiles), 8) * 8;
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
	// 核爆的煙先量好離鏡頭多遠：雲走到那裡另外記一份，煙才能夾在前後兩份雲中間（沒有核爆＝空的，下面整套都不做）
	const int32 Test = bCap ? 0 : CVarNukeTest.GetValueOnRenderThread();      // 量時間用，平常 0
	if ((Test & 32) && C.LampN <= 0) { const FVector See = View.GetViewDirection(); C.LampN = 1; C.LampAt[0] = FVector4f(C.CamM.X + 2000.f * See.Y, C.CamM.Y + 2000.f * See.X, C.CamM.Z + 2000.f * See.Z, 1200.f); C.Lamp[0] = FVector4f(1e-4f, 1e-4f, 1e-4f, 0.f); }
	if ((Test & 64) && C.LampN <= 0) { const FVector See = View.GetViewDirection(); C.LampN = 1; C.LampAt[0] = FVector4f(C.CamM.X + 800.f * See.Y, C.CamM.Y + 800.f * See.X, C.CamM.Z + 800.f * See.Z, 1350.f); C.Lamp[0] = FVector4f(7200.f, 3161.f, 1354.f, 0.f); }      // 前面 800 公尺一枚飛彈的尾焰（同 AzrCombat.cpp 的 2,400、範圍 140）
	// 空戰只有燈、沒有核爆：用平常那份加上照燈（FLamps）。暖機時每四格輪一次（那一格不另交煙前面的雲），第一次開火才不會卡
	const bool bLampAsk = !bStats && C.LampN > 0 && !(Test & 12) && CVarLampOnly.GetValueOnRenderThread() > 0, bLampWarm = bLampAsk && G.In.bDisturb && G.In.DisA[0].Z <= 1.f && G.In.DisFire.X <= 0.f && (GFrameNumberRenderThread & 3) == 0;
	FRDGTextureRef const Smoke = !bCap && !bLampWarm && !(Test & 8) && CVarFront.GetValueOnRenderThread() > 0 ? AzrNukeFront(GB, View, NowView, Depth, R, Cam * 100.0) : nullptr; FRDGTextureRef Front = nullptr, FrontDist = nullptr;
	if (Smoke) { Front = GB.CreateTexture(Cloud->Desc, TEXT("Azr.CloudFront")); FrontDist = GB.CreateTexture(Dist->Desc, TEXT("Azr.CloudFrontDist")); }
	FAzrCloudCS::FPermutationDomain Perm; Perm.Set<FAzrCloudCS::FStats>(bStats); Perm.Set<FAzrCloudDisturbDim>((Test & 8) ? 0 : bStats && (G.In.bDisturb || G.In.BeamN <= 0) ? (G.In.bDisturb || C.LampN > 0 || Smoke ? DisturbKind() : 0) : MainKind(C.LampN > 0 || Smoke)); Perm.Set<FAzrCloudFlowDim>(C.FlowT > 0.f);
	if (bLampWarm || (bLampAsk && !G.In.bDisturb && !Smoke && G.In.BeamN <= 0)) { Perm.Set<FAzrCloudDisturbDim>(0); Perm.Set<FAzrCloudCS::FLamps>(true); }
	if (!bCap)
	{
		// 量空戰用（開 CSV 時才寫）：幾盞燈、鏡頭在不在燈的範圍裡、用哪一份著色器（0 平常、1 兩顆、2 一顆、3 只有燈、4 只有 ANZU 光束）
		int32 In = 0; for (int32 I = 0; I < C.LampN; I++) In |= (FVector3f(C.LampAt[I].X, C.LampAt[I].Y, C.LampAt[I].Z) - C.CamM).Size() < C.LampAt[I].W;
		CSV_CUSTOM_STAT(AzrCloudLamp, Lamps, C.LampN, ECsvCustomStatOp::Set); CSV_CUSTOM_STAT(AzrCloudLamp, Inside, In, ECsvCustomStatOp::Set); CSV_CUSTOM_STAT(AzrCloudLamp, Kind, Perm.Get<FAzrCloudCS::FLamps>() ? 3 : Perm.Get<FAzrCloudDisturbDim>() == 3 ? 4 : Perm.Get<FAzrCloudDisturbDim>(), ECsvCustomStatOp::Set);
		// 省時間的開關這一格真正用的值，量測時從 CSV 就看得出有沒有切到
#if CSV_PROFILER
		if (FCsvProfiler::Get()->IsCapturing_Renderthread())
		{
			static const IConsoleVariable* const Air = IConsoleManager::Get().FindConsoleVariable(TEXT("r.SkyAtmosphere.AerialPerspectiveLUT.SampleCountMaxPerSlice"));
			CSV_CUSTOM_STAT(AzrCloudCut, MidPts, C.MidPts, ECsvCustomStatOp::Set); CSV_CUSTOM_STAT(AzrCloudCut, CiLite, C.CiLite, ECsvCustomStatOp::Set); CSV_CUSTOM_STAT(AzrCloudCut, MidThin, C.MidThin, ECsvCustomStatOp::Set); CSV_CUSTOM_STAT(AzrCloudCut, CiJump, CVarCiJump.GetValueOnRenderThread(), ECsvCustomStatOp::Set);
			CSV_CUSTOM_STAT(AzrCloudCut, LampOnly, CVarLampOnly.GetValueOnRenderThread(), ECsvCustomStatOp::Set); CSV_CUSTOM_STAT(AzrCloudCut, LampSee, C.LampSee, ECsvCustomStatOp::Set); CSV_CUSTOM_STAT(AzrCloudCut, Rest, CVarRest.GetValueOnRenderThread(), ECsvCustomStatOp::Set);
			CSV_CUSTOM_STAT(AzrCloudCut, AirSteps, Air ? Air->GetFloat() : -1.f, ECsvCustomStatOp::Set);
		}
#endif
	}
	// 核彈也一樣分：碰不到推開的範圍、火光也淡到看不出來的點，用平常那一份（azr.CloudPass.NukeSplit）
	// 只有光束的洞時分兩趟：碰不到洞的點用平常那一份（有燈時用照燈的那一份），碰得到的才用光束那一份（azr.CloudBeam.Split）
	const TShaderMapRef<FAzrCloudCS> BeamCS(Map, Perm); const bool bSplit = (Perm.Get<FAzrCloudDisturbDim>() == 3 || (Perm.Get<FAzrCloudDisturbDim>() == 2 && C.DisA0.Z > 1.f && G.In.BeamN <= 0 && CVarNukeSplit.GetValueOnRenderThread() > 0)) && !bStats && !bCap && !bKit && !Smoke && CVarBeamSplit.GetValueOnRenderThread() > 0;
	if (bSplit) { Perm.Set<FAzrCloudDisturbDim>(0); Perm.Set<FAzrCloudCS::FLamps>(C.LampN > 0); }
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
	// 核彈推雲：上一格的洞多大，沿用上一格時把雲搬回去（AzrCloudPass.usf 的 AzrP_Pushed）。只看最新那一顆【提案】
	const FVector4f DisNow = G.In.bDisturb && C.DisA0.Z > 1.f ? FVector4f(C.DisA0.Z, 0.f, C.DisB0.X, 0.f) : FVector4f(0, 0, 0, 0), DisWas = G.LastDis; const FVector2f DisAt(C.DisA0.X, C.DisA0.Y);
	const bool bPush = DisNow.X > 1.f && DisWas.X > 1.f && FVector2f::Distance(DisAt, G.LastDisAt) < 1000.f && !(DisNow == DisWas); if (!bCap) { G.LastDis = DisNow; G.LastDisAt = DisAt; }
	const bool bShot = G.In.BeamAge < .5f && G.BeamWas > G.In.BeamAge; if (!bCap) G.BeamWas = G.In.BeamAge;      // 這一格剛開砲
	const bool bHist = Stride == 2 && G.Hist && G.HistDist && G.Hist->GetDesc().Extent == Size && Move.Size() < 100000.0 && !View.bCameraCut && !bShot;      // 開砲那一格雲全變了，只有那一格不能沿用；下一格起上一格就是推開後的雲（以前停 .1 秒，那幾格要多算一倍的點）。沿用開砲前的話，砲口前會留著半秒多的舊雲，把光束和三圈擋住（39e56ce2）
	const bool bSparse = bHist && CVarSparse.GetValueOnRenderThread() > 0.f; const uint32 Parity = Who >> 2;
	const FUintVector2 Off = Stride == 2 ? Order[bSparse ? Who & 3 : Turn[(Tick >> 2) & 7][Tick & 3]] : FUintVector2(0, 0);
	FRDGBufferSRVRef const NoList = GB.CreateSRV(GSystemTextures.GetDefaultStructuredBuffer<uint32>(GB));
	FRDGTextureUAVRef FrontUav = nullptr, FrontDistUav = nullptr;
	if (Smoke) { FrontUav = GB.CreateUAV(Front, ERDGUnorderedAccessViewFlags::SkipBarrier); FrontDistUav = GB.CreateUAV(FrontDist, ERDGUnorderedAccessViewFlags::SkipBarrier); }
	else if (Perm.Get<FAzrCloudDisturbDim>() > 0 || bSplit)      // 著色器裡有這兩格，沒有煙時要給個空的
	{
		const auto None = [&](EPixelFormat F) { return GB.CreateUAV(GB.CreateTexture(FRDGTextureDesc::Create2D(FIntPoint(1, 1), F, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudNoFront")), ERDGUnorderedAccessViewFlags::SkipBarrier); };
		FrontUav = None(PF_FloatRGBA); FrontDistUav = None(PF_R32_FLOAT);
	}
	// 每 16×16 點最近的雲從幾公尺開始：遠的雲先歇（azr.CloudPass.Rest）的下一格要看。沒開就給一格空的、不記
	const int32 RestN = FMath::Clamp(CVarRest.GetValueOnRenderThread(), 0, 4); const FIntPoint NearN = RestN > 1 && !bCap ? FIntPoint(FMath::DivideAndRoundUp(Size.X, 16), FMath::DivideAndRoundUp(Size.Y, 16)) : FIntPoint(0, 0);
	FRDGBufferRef const Near = GB.CreateBuffer(FRDGBufferDesc::CreateStructuredDesc(4, FMath::Max(NearN.X * NearN.Y, 1)), TEXT("Azr.CloudNear")); AddClearUAVPass(GB, GB.CreateUAV(Near), 0xffffffffu, Fl);
	FRDGBufferUAVRef const NearUav = GB.CreateUAV(FRDGBufferUAVDesc(Near), ERDGUnorderedAccessViewFlags::SkipBarrier);
	const auto Fill = [&](FRDGTextureUAVRef OutC, FRDGTextureUAVRef OutD, int32 Y0, int32 Y1, uint32 Sparse, FRDGBufferSRVRef List, FRDGBufferRef Args)
	{
		FAzrCloudCS::FParameters* X = GB.AllocParameters<FAzrCloudCS::FParameters>(); X->BeamSplit = 0; X->BeamSkip = CVarBeamSplit.GetValueOnRenderThread() > 1 ? 1.f : 0.f;
		X->SceneDepth = Depth; X->OutCloud = OutC; X->OutDist = OutD; X->OutFront = FrontUav; X->OutFrontDist = FrontDistUav; X->SmokeTex = Smoke ? Smoke : GSystemTextures.GetBlackDummy(GB); X->SmokeMax = Smoke ? Smoke->Desc.Extent - 1 : FIntPoint::ZeroValue; X->SmokeOn = !Smoke ? 0.f : Smoke->Desc.Format == PF_G32R32F ? 2.f : 1.f; X->Sparse = Sparse; X->Parity = Parity; X->SparseList = List; X->SparseArgs = Args; X->OutNear = NearUav; X->NearW = NearN.X;
		X->TileMin = FUintVector2(0, Y0); X->TileMax = FUintVector2(Size.X, Y1); X->ViewMin = R.Min; X->AaJit = AaJit; X->Stride = Stride; X->Offset = Off; X->StepK = FMath::Clamp(CVarStepK.GetValueOnRenderThread(), .25f, 4.f);
		FillLight(GB, X, C, Tau, Mid, bCap); FillRing(GB, X, C.CamM, bRing); X->OutStats = StatsUav;
		if (bCap && CVarCapCoarse.GetValueOnRenderThread() > 0)
		{
			// F-14 四周實景只給機身反光用，讀的時候本來就會抹開：擋掉 95% 就停、隔遠一點才打光、不加小鼓包【提案】。每格六面時，它佔雲的時間很大（ROG 島上空：整格少 12 毫秒）
			X->StopT = .05f; X->LightTau = FMath::Max(X->LightTau, .8f); X->StepK = FMath::Max(X->StepK, 1.5f); X->Detail = 0.f; X->Fast = FMath::Max(X->Fast, 2.f);
		}
		return X;
	};
	const auto FillRecon = [&](FRDGTextureRef OutC, FRDGTextureRef OutD)
	{
		FAzrCloudReconCS::FParameters* X = GB.AllocParameters<FAzrCloudReconCS::FParameters>();
		X->View = C.View; X->CloudTex = Cloud; X->DistTex = Dist; X->HistTex = bHist ? GB.RegisterExternalTexture(G.Hist) : Cloud; X->HistDist = bHist ? GB.RegisterExternalTexture(G.HistDist) : Dist;
		X->LinSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI(); X->OutCloud = GB.CreateUAV(OutC); X->OutDist = GB.CreateUAV(OutD); X->SceneDepth = Depth;
		X->ViewMin = R.Min; X->AaJit = AaJit; X->Size = Size; X->Offset = Off; X->MoveCm = FVector3f(Move); X->PushAt = FVector3f(DisAt.X - C.CamM.X, DisAt.Y - C.CamM.Y, C.CamM.Z); X->PushNow = bPush ? DisNow : FVector4f(0, 0, 0, 0); X->PushWas = DisWas; X->HistOk = bHist ? 1.f : 0.f; X->HistFast = G.In.bDisturbFast || G.In.bBeamFast || (bSparse && G.In.LampN > 0) ? 1.f : 0.f;
		X->FrontOn = 0.f; X->Soft = bKit ? 1.f : 0.f; X->SmokeTex = X->BackTex = X->BackDist = GSystemTextures.GetBlackDummy(GB); X->SmokeMax = FIntPoint::ZeroValue;
		return X;
	};
	const auto DrawKit = [&](FRDGTextureUAVRef OutC, FRDGTextureUAVRef OutD, int32 Y0, int32 Y1, uint32 Sparse, FRDGBufferSRVRef List, FRDGBufferRef Args, FIntVector Groups)
	{
		FAzrCloudKitCS::FParameters* const K = GB.AllocParameters<FAzrCloudKitCS::FParameters>(); K->M = *Fill(OutC, OutD, Y0, Y1, Sparse, List, Args);
		for (int32 I = 0; I < 20; I++) K->KitK[I] = G.In.DuskK[I];
		K->KitPhase = G.In.DuskPhase; K->KitMs = G.In.DuskMs; K->KitStep = FVector4f(CVarKitIn.GetValueOnRenderThread(), CVarKitOut.GetValueOnRenderThread(), CVarKitLight.GetValueOnRenderThread(), CVarKitFine.GetValueOnRenderThread() ? CVarKitMin.GetValueOnRenderThread() : FMath::Max(CVarKitMin.GetValueOnRenderThread(), 8.f)); K->KitSkip = CVarKitSkip.GetValueOnRenderThread() ? 1.f : 0.f; K->KitFine = CVarKitFine.GetValueOnRenderThread() ? 1.f : 0.f;
		if (bCap) { K->KitStep.X *= 2.f; K->KitStep.Y *= 2.f; K->KitStep.Z *= 2.f; }
		FAzrCloudKitCS::FPermutationDomain KitPerm; KitPerm.Set<FAzrCloudDisturbDim>(Perm.Get<FAzrCloudDisturbDim>()); KitPerm.Set<FAzrCloudCS::FLamps>(Perm.Get<FAzrCloudCS::FLamps>());
		const TShaderMapRef<FAzrCloudKitCS> KitCS(Map, KitPerm); ClearUnusedGraphResources(KitCS, K, {Args});
		if (Args) FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("KitCS sparse"), Fl, KitCS, K, Args, 0); else FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("KitCS y%d", Y0), Fl, KitCS, K, Groups);
	};
	// 遠的雲先歇（azr.CloudPass.Rest）：輪到要算的點，先看能不能沿用上一格，不能的才排進名單
	const bool bFar = !bKit && RestN > 1 && !bCap && bSparse && !Smoke && !G.In.bDisturb && G.In.BeamAge > 1.f && G.Glide <= 0 && !G.bRingFull && G.WasDepth.IsValid() && G.WasDepth->GetDesc().Extent == Depth->Desc.Extent && G.WasNear.IsValid() && G.WasNear->Desc.NumElements == uint32(NearN.X * NearN.Y);
	FRDGBufferRef RestList = nullptr, RestArgs = nullptr;
	if (bFar)
	{
		RestList = GB.CreateBuffer(FRDGBufferDesc::CreateStructuredDesc(4, FMath::DivideAndRoundUp(Size.X, 2) * FMath::DivideAndRoundUp(Size.Y, 2) / 2 + Size.X + 65), TEXT("Azr.CloudRestList")); RestArgs = GB.CreateBuffer(FRDGBufferDesc::CreateIndirectDesc<FRHIDispatchIndirectParameters>(1), TEXT("Azr.CloudRestArgs"));
		AddClearUAVPass(GB, GB.CreateUAV(RestList), 0u, Fl);
		FAzrCloudReconCS::FParameters* const X = FillRecon(Cloud, Dist); X->CloudTex = X->DistTex = nullptr; X->OutCloud = CloudUav; X->OutDist = DistUav; X->OutList = GB.CreateUAV(RestList); X->Parity = Parity;
		X->PrevDepth = GB.RegisterExternalTexture(G.WasDepth); X->RestK = FVector4f(float(RestN), float((Tick >> 3) % uint32(RestN)), FMath::Max(CVarRestKm.GetValueOnRenderThread(), .5f) * 1000.f, float(NearN.X)); X->WasNear = GB.CreateSRV(GB.RegisterExternalBuffer(G.WasNear));
		const TShaderMapRef<FAzrCloudRestCS> RestCS(Map); ClearUnusedGraphResources(RestCS, X); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("RestCS"), Fl, RestCS, X, FComputeShaderUtils::GetGroupCount(FIntPoint(FMath::DivideAndRoundUp(Size.X, 4), FMath::DivideAndRoundUp(Size.Y, 2)), 8));
		FAzrCloudSparseArgsCS::FParameters* const A = GB.AllocParameters<FAzrCloudSparseArgsCS::FParameters>(); A->SparseList = GB.CreateSRV(RestList); A->OutArgs = GB.CreateUAV(RestArgs, PF_R32_UINT);
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("RestArgs"), Fl, TShaderMapRef<FAzrCloudSparseArgsCS>(Map), A, FIntVector(1, 1, 1));
		if (CVarStats.GetValueOnRenderThread() > 0)
		{
			static TUniquePtr<FRHIGPUBufferReadback>& Left = *new TUniquePtr<FRHIGPUBufferReadback>; if (Left && Left->IsReady()) { UE_LOG(LogTemp, Display, TEXT("[AzrCloudPass] 遠的雲先歇：這一格真的算 %.1f%% 的點"), 800.0 * *static_cast<const uint32*>(Left->Lock(4)) / (double(Size.X) * Size.Y)); Left->Unlock(); Left.Reset(); }
			if (!Left) { Left = MakeUnique<FRHIGPUBufferReadback>(TEXT("Azr.CloudRestLeft")); AddEnqueueCopyPass(GB, Left.Get(), RestList, 4); }
		}
	}
	const bool bNoMarch = !bCap && (CVarSweep.GetValueOnRenderThread() & 1); if (bNoMarch) { AddClearUAVPass(GB, GB.CreateUAV(Cloud), FVector4f(0.f, 0.f, 0.f, 1.f), Fl); AddClearUAVPass(GB, GB.CreateUAV(Dist), FVector4f(1e9f, 0.f, 0.f, 0.f), Fl); }
	for (int32 Y = 0; Y < Size.Y && !bNoMarch; Y += H)
	{
		const int32 Y1 = FMath::Min(Y + H, Size.Y); const FIntPoint N(Size.X, Y1 - Y);
		if (bFar && Y > 0) break;      // 名單一次算完，不分橫帶
		if (bKit) { DrawKit(CloudUav, DistUav, Y, Y1, bSparse ? 1 : 0, NoList, nullptr, bSparse ? FIntVector(FMath::DivideAndRoundUp(N.X, 32), FMath::DivideAndRoundUp(N.Y, 16), 1) : FIntVector(FMath::DivideAndRoundUp(N.X, 8 * Stride), FMath::DivideAndRoundUp(N.Y, 8 * Stride), 1)); continue; }
		FAzrCloudCS::FParameters* const X = bFar ? Fill(CloudUav, DistUav, 0, Size.Y, 2, GB.CreateSRV(RestList), RestArgs) : Fill(CloudUav, DistUav, Y, Y1, bSparse ? 1 : 0, NoList, nullptr); const FIntVector Groups = bSparse ? FIntVector(FMath::DivideAndRoundUp(N.X, 32), FMath::DivideAndRoundUp(N.Y, 16), 1) : FComputeShaderUtils::GetGroupCount(N, 8 * Stride);
		if (bSplit)
		{
			FAzrCloudCS::FParameters* const Hit = GB.AllocParameters<FAzrCloudCS::FParameters>(); *Hit = *X; X->BeamSplit = 1; Hit->BeamSplit = 2;
			if (bFar) FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("CloudCS beam rest"), Fl, BeamCS, Hit, RestArgs, 0); else FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("CloudCS beam y%d", Y), Fl, BeamCS, Hit, Groups);
		}
		if (Later) { Later->X = X; Later->CS = CS; Later->Groups = Groups; continue; }
		// 這一格有機身反光那一面：排在主畫面前面，最長的那條先走。兩份的鏡頭不同，不能放進同一次送出；改成先送一個空的，把主畫面要讀寫的東西都先切換好，後面兩份之間就不用停下來等
		const auto EnvAhead = [&](auto* Params)
		{
			if (bCap || !GEnv->Job.X) return;
			GB.AddPass(RDG_EVENT_NAME("CloudReady"), Params, Fl | ERDGPassFlags::NeverCull, [](FRDGAsyncTask, FRHIComputeCommandList&) {});
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("CloudCS Env"), Fl, GEnv->Job.CS, const_cast<FAzrCloudCS::FParameters*>(GEnv->Job.X), GEnv->Job.Groups); GEnv->Job.X = nullptr;
		};
		if (!SkyJob.X || Y > 0) EnvAhead(X);
		if (bFar && !SkyJob.X) { FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("CloudCS rest"), Fl, CS, X, RestArgs, 0); continue; }
		if (Y > 0 || !SkyJob.X) { FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("CloudCS y%d", Y), Fl, CS, X, Groups); continue; }
		FAzrCloudPairParameters* const Two = GB.AllocParameters<FAzrCloudPairParameters>(); Two->Main = *X; Two->Sky = *SkyJob.X; if (bSmall) Two->Sky.C.View = X->C.View; EnvAhead(Two);      // 同一步只能綁一份鏡頭；天空拍攝不看畫面大小，用小的那份結果一樣
		GB.AddPass(RDG_EVENT_NAME("CloudCS y%d + SkyFace %d", Y, SkyJob.X->CubeFace), Two, Fl, [Two, CS, Groups, SkyJob, bFar](FRDGAsyncTask, FRHIComputeCommandList& RHICmdList)
		{
			FComputeShaderUtils::Dispatch(RHICmdList, SkyJob.CS, Two->Sky, SkyJob.Groups);      // 最長的那條先走
			if (bFar) FComputeShaderUtils::DispatchIndirect(RHICmdList, CS, Two->Main, Two->Main.SparseArgs->GetIndirectRHICallBuffer(), 0);
			else FComputeShaderUtils::Dispatch(RHICmdList, CS, Two->Main, Groups);
		});
	}
	// 煙前面的雲走同一步，讀寫換成它自己的那一組。Back＝整份雲這一步的結果，附近沒有煙的地方直接拿
	const bool bFrontHist = Smoke && bHist && G.FrontHist && G.FrontHistDist && G.FrontHist->GetDesc().Extent == Size;
	FRDGTextureRef const FrontWas = bFrontHist ? GB.RegisterExternalTexture(G.FrontHist) : nullptr, FrontWasDist = bFrontHist ? GB.RegisterExternalTexture(G.FrontHistDist) : nullptr;      // 先拿好：下面排定要存新的那一刻，舊的就被清掉了
	const auto ToFront = [&](const FAzrCloudReconCS::FParameters* Main, FRDGTextureRef OutC, FRDGTextureRef OutD, FRDGTextureRef Back, FRDGTextureRef BackD)
	{
		FAzrCloudReconCS::FParameters* X = GB.AllocParameters<FAzrCloudReconCS::FParameters>(); *X = *Main;
		X->CloudTex = Front; X->DistTex = FrontDist; X->HistTex = bFrontHist ? FrontWas : Front; X->HistDist = bFrontHist ? FrontWasDist : FrontDist; X->HistOk = bFrontHist ? 1.f : 0.f;
		X->OutCloud = GB.CreateUAV(OutC); X->OutDist = OutD ? GB.CreateUAV(OutD) : nullptr; X->FrontOn = 1.f; X->SmokeTex = Smoke; X->SmokeMax = Smoke->Desc.Extent - 1; X->BackTex = Back; X->BackDist = BackD; return X;
	};
	if (bSparse)
	{
		FRDGTextureRef Cloud2 = GB.CreateTexture(Cloud->Desc, TEXT("Azr.CloudSparse")), Dist2 = GB.CreateTexture(Dist->Desc, TEXT("Azr.CloudSparseDist"));
		FRDGBufferRef const List = GB.CreateBuffer(FRDGBufferDesc::CreateStructuredDesc(4, FMath::DivideAndRoundUp(Size.X, 2) * FMath::DivideAndRoundUp(Size.Y, 2) / 2 + Size.X + 65), TEXT("Azr.CloudSparseList")), Args = GB.CreateBuffer(FRDGBufferDesc::CreateIndirectDesc<FRHIDispatchIndirectParameters>(1), TEXT("Azr.CloudSparseArgs"));
		AddClearUAVPass(GB, GB.CreateUAV(List), 0u, Fl);
		FAzrCloudReconCS::FParameters* X = FillRecon(Cloud2, Dist2); X->OutList = GB.CreateUAV(List); X->SparseThr = CVarSparse.GetValueOnRenderThread(); if (bKit) X->SparseThr = FMath::Min(X->SparseThr, CVarKitFine.GetValueOnRenderThread() ? CVarKitThr.GetValueOnRenderThread() : FMath::Max(CVarKitThr.GetValueOnRenderThread(), .2f)); X->Parity = Parity;
		const bool bRedo = bPush && !bKit && X->SparseThr >= 1.f; X->SparseRedo = bRedo ? 1.f : 0.f; X->RedoPx = CVarRedoPx.GetValueOnRenderThread();      // 推雲時只重算「上一格的不能用」那幾點
		const TShaderMapRef<FAzrCloudSparseCS> SparseCS(Map); ClearUnusedGraphResources(SparseCS, X); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("SparseCS"), Fl, SparseCS, X, FComputeShaderUtils::GetGroupCount(Size, 16));
		if (X->SparseThr < 1.f || bRedo)      // 1＝一律 1/8，沒有要補算的
		{
			FAzrCloudSparseArgsCS::FParameters* A = GB.AllocParameters<FAzrCloudSparseArgsCS::FParameters>(); A->SparseList = GB.CreateSRV(List); A->OutArgs = GB.CreateUAV(Args, PF_R32_UINT);
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("SparseArgs"), Fl, TShaderMapRef<FAzrCloudSparseArgsCS>(Map), A, FIntVector(1, 1, 1));
			if (CVarListLog.GetValueOnRenderThread() > 0)
			{
				static TUniquePtr<FRHIGPUBufferReadback>& Read = *new TUniquePtr<FRHIGPUBufferReadback>; if (Read && Read->IsReady()) { UE_LOG(LogTemp, Display, TEXT("[AzrCloudPass] 名單重算：佔這一格要算的點 %.2f%%"), 400.f * *static_cast<const uint32*>(Read->Lock(4)) / FMath::Max(Size.X * Size.Y, 1)); Read->Unlock(); Read.Reset(); }
				if (!Read) { Read = MakeUnique<FRHIGPUBufferReadback>(TEXT("AzrCloudList")); AddEnqueueCopyPass(GB, Read.Get(), List, 4u); }
			}
			if (bKit) DrawKit(GB.CreateUAV(Cloud2), GB.CreateUAV(Dist2), 0, Size.Y, 2, GB.CreateSRV(List), Args, FIntVector::ZeroValue);
			else
			{
				FAzrCloudCS::FParameters* const Y = Fill(GB.CreateUAV(Cloud2, ERDGUnorderedAccessViewFlags::SkipBarrier), GB.CreateUAV(Dist2, ERDGUnorderedAccessViewFlags::SkipBarrier), 0, Size.Y, 2, GB.CreateSRV(List), Args);
				if (bSplit) { FAzrCloudCS::FParameters* const Hit = GB.AllocParameters<FAzrCloudCS::FParameters>(); *Hit = *Y; Y->BeamSplit = 1; Hit->BeamSplit = 2; FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("CloudCS beam sparse"), Fl, BeamCS, Hit, Args, 0); }
				FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("CloudCS sparse"), Fl, CS, Y, Args, 0);
			}
		}
		if (Smoke)
		{
			// 名單只給整份雲用，這一份一律用過渡補
			FRDGTextureRef const Front2 = GB.CreateTexture(Cloud->Desc, TEXT("Azr.CloudFrontSparse")), FrontDist2 = GB.CreateTexture(Dist->Desc, TEXT("Azr.CloudFrontSparseDist"));
			FAzrCloudReconCS::FParameters* const Y = ToFront(X, Front2, FrontDist2, Cloud2, Dist2); Y->SparseThr = FMath::Max(Y->SparseThr, 1.f); Y->SparseRedo = 0.f; Y->OutList = GB.CreateUAV(GB.CreateBuffer(FRDGBufferDesc::CreateStructuredDesc(4, 1), TEXT("Azr.CloudFrontNoList")));
			ClearUnusedGraphResources(SparseCS, Y); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("SparseCS front"), Fl, SparseCS, Y, FComputeShaderUtils::GetGroupCount(Size, 16)); Front = Front2; FrontDist = FrontDist2;
		}
		Cloud = Cloud2; Dist = Dist2;
	}

	if (bStats)
	{
		static TUniquePtr<FRHIGPUBufferReadback>& Back = *new TUniquePtr<FRHIGPUBufferReadback>; static int32 Px = 1;
		if (Back && Back->IsReady())
		{
			const uint32* D = static_cast<const uint32*>(Back->Lock(32)); const double N = Px;
			UE_LOG(LogTemp, Display, TEXT("[AzrCloudPass] 每像素平均：走 %.1f 圈、雲面取樣 %.1f、往太陽取樣 %.1f、低雲打光 %.2f、上層雲 %.1f 段、上層雲打光 %.2f；最多 %u 圈、往太陽最多 %u 次（%d 像素）"), D[0] / N, D[1] / N, D[2] / N, D[3] / N, D[4] / N, D[5] / N, D[6], D[7], Px);
			Back->Unlock(); Back.Reset();
		}
		if (!Back && GFrameCounterRenderThread % 4 == 0) { Back = MakeUnique<FRHIGPUBufferReadback>(TEXT("Azr.CloudStats")); Px = Size.X * Size.Y; AddEnqueueCopyPass(GB, Back.Get(), Stats, 32); }
	}

	const int32 FxSet = bCap ? 0 : int32(static_cast<const FViewInfo&>(View).CachedViewUniformShaderParameters->StateFrameIndex & 1u) * 2; bool bFxDirect = false; FRDGTextureRef FxNow[2] = {};      // 材質用同一個格數挑（AzrCloudFx.ush）
	if (!bCap) GFxSize = (uint64(FullSize.X) << 32) | uint32(FullSize.Y);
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
		FAzrCloudReconCS::FParameters* Fr = nullptr;
		if (Smoke)
		{
			FRDGTextureRef const Front2 = GB.CreateTexture(Cloud->Desc, TEXT("Azr.CloudFrontFull")), FrontDist2 = GB.CreateTexture(Dist->Desc, TEXT("Azr.CloudFrontFullDist"));
			Fr = ToFront(X, Front2, FrontDist2, Full, FullDist); Fr->ResidOn = bFrontHist ? X->ResidOn : 0.f; Fr->ResidTex = GSystemTextures.GetBlackDummy(GB);
			if (Fr->ResidOn > 0.f)
			{
				const FIntPoint Half = FIntPoint::DivideAndRoundUp(Size, 2); FRDGTextureRef const Rt = GB.CreateTexture(FRDGTextureDesc::Create2D(Half, PF_FloatRGBA, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudFrontResid"));
				FAzrCloudReconCS::FParameters* const Y = GB.AllocParameters<FAzrCloudReconCS::FParameters>(); *Y = *Fr; Y->OutResid = GB.CreateUAV(Rt); Fr->ResidTex = Rt;
				const TShaderMapRef<FAzrCloudResidCS> ResidCS(Map); ClearUnusedGraphResources(ResidCS, Y); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("ResidCS front"), Fl, ResidCS, Y, FComputeShaderUtils::GetGroupCount(Half, 8));
			}
			ClearUnusedGraphResources(ReconCS, Fr); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("ReconCS front"), Fl, ReconCS, Fr, FComputeShaderUtils::GetGroupCount(Size, 8));
			Front = Front2; FrontDist = FrontDist2; GB.QueueTextureExtraction(Front, &G.FrontHist); GB.QueueTextureExtraction(FrontDist, &G.FrontHistDist);
		}
		else if (!bCap) { G.FrontHist.SafeRelease(); G.FrontHistDist.SafeRelease(); }
		Cloud = Full; Dist = FullDist;
		GB.QueueTextureExtraction(Cloud, &G.Hist); GB.QueueTextureExtraction(Dist, &G.HistDist); if (NearN.X > 0) { GB.QueueTextureExtraction(Depth, &G.WasDepth); GB.QueueBufferExtraction(Near, &G.WasNear); } else { G.WasDepth = nullptr; G.WasNear = nullptr; } if (bFxDirect) { FxNow[0] = Cloud; FxNow[1] = Dist; }
		if (!bCap && CVarDots.GetValueOnRenderThread() > 0)
		{
			FRDGTextureRef const Clean = GB.CreateTexture(FRDGTextureDesc::Create2D(Size, PF_FloatRGBA, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudDots"));
			FAzrCloudReconCS::FParameters* const Y = GB.AllocParameters<FAzrCloudReconCS::FParameters>(); *Y = *X; Y->OutCloud = GB.CreateUAV(Clean); Y->OutDist = nullptr; Y->CloudTex = Full; Y->DistTex = FullDist; const TShaderMapRef<FAzrCloudDotsCS> DotsCS(Map); ClearUnusedGraphResources(DotsCS, Y);
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("DotsCS"), Fl, DotsCS, Y, FComputeShaderUtils::GetGroupCount(Size, 8)); Cloud = Clean;
			if (Fr)
			{
				FRDGTextureRef const Clean2 = GB.CreateTexture(Clean->Desc, TEXT("Azr.CloudFrontDots")); FAzrCloudReconCS::FParameters* const Z = ToFront(Fr, Clean2, nullptr, Clean, FullDist);
				ClearUnusedGraphResources(DotsCS, Z); FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("DotsCS front"), Fl, DotsCS, Z, FComputeShaderUtils::GetGroupCount(Size, 8)); Front = Clean2;
			}
		}
	}
	else if (!bCap) { G.Hist.SafeRelease(); G.HistDist.SafeRelease(); G.FrontHist.SafeRelease(); G.FrontHistDist.SafeRelease(); }
	if (bSmall)
	{
		FRDGTextureDesc Dc = Cloud->Desc, Dd = Dist->Desc; Dc.Extent = Dd.Extent = FullSize; FRDGTextureRef const Big = GB.CreateTexture(Dc, TEXT("Azr.CloudBig")), BigDist = GB.CreateTexture(Dd, TEXT("Azr.CloudBigDist"));
		FAzrCloudScaleCS::FParameters* const X = ScaleFill(); X->LowDepth = Depth; X->LowCloud = Cloud; X->LowDist = Dist; X->OutCloud = GB.CreateUAV(Big); X->OutDist = GB.CreateUAV(BigDist);
		FAzrCloudScaleCS::FPermutationDomain Pm; Pm.Set<FAzrCloudScaleCS::FUp>(true); const TShaderMapRef<FAzrCloudScaleCS> UpCS(Map, Pm); ClearUnusedGraphResources(UpCS, X);
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("CloudUp"), Fl, UpCS, X, FComputeShaderUtils::GetGroupCount(FullSize, 8)); Cloud = Big; Dist = BigDist; C.View = FullView; AaJit *= float(FullSize.X) / float(Size.X);
	}
	O.GB = &GB; O.View = &View; O.Cloud = Cloud; O.Dist = Dist; O.Front = Front; O.C = C; O.AaJit = FVector2f(AaJit.X, AaJit.Y); O.Cam = Cam; O.Wind = Wind; O.R = FullR; O.FxSet = FxSet; O.bRing = bRing; O.bFxDirect = bFxDirect; O.FxNow[0] = FxNow[0]; O.FxNow[1] = FxNow[1];
}

// 主畫面的雲。等著的那一面機身反光先準備好，最後一步和主畫面同一次送出去
void ComputeMain(FPostOpaqueRenderParameters& P, ERDGPassFlags Fl, FAzrCloudFrame& O)
{
	FRDGBuilder& GB = *P.GraphBuilder; const FSceneView& View = reinterpret_cast<const FSceneView&>(*P.View);
	if (GEnv->bWait && (GFrameNumberRenderThread - GEnv->Frame > 1 || !GEnv->Depth)) GEnv->bWait = false;      // 上一格主畫面沒畫，過期了
	if (GEnv->bWait)
	{
		GEnv->View->Family = View.Family; FPostOpaqueRenderParameters E; EnvParams(GB, E); const FSceneView& Ev = *GEnv->View;
		if (CanRender(Ev)) Compute(E, Fl, GEnv->Now, &GEnv->Job); else GEnv->bWait = false;
	}
	Compute(P, Fl, O);
	if (GEnv->Job.X) { FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("CloudCS Env"), Fl, GEnv->Job.CS, const_cast<FAzrCloudCS::FParameters*>(GEnv->Job.X), GEnv->Job.Groups); GEnv->Job.X = nullptr; }
}

// 底色畫完、影子圖和打光還沒開始：先把雲送進另一條隊伍
void EarlyCloud(FRDGBuilder& GB, const FViewInfo& V, FRDGTextureRef Depth)
{
	GEarly = FAzrCloudFrame(); const int32 Mode = CVarAsync.GetValueOnRenderThread(); if (Mode <= 0 || (Mode == 1 && !GSupportsEfficientAsyncCompute) || !Depth || !CanRender(V)) return;
	// 海的深度這時還沒寫進去：另存一份、照海平面補上給雲用，後面寫海的深度才不用等雲算完。浪的高低沒有算進去，雲離海最少幾百公尺，不影響
	{
		FRDGTextureRef const Copy = GB.CreateTexture(FRDGTextureDesc::Create2D(Depth->Desc.Extent, PF_R32_FLOAT, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudDepth"));
		FAzrCloudSeaDepthCS::FParameters* const X = GB.AllocParameters<FAzrCloudSeaDepthCS::FParameters>(); X->View = V.ViewUniformBuffer; X->SceneDepth = Depth; X->ViewMin = V.ViewRect.Min; X->ViewMax = V.ViewRect.Max; X->CamCm = float(V.ViewMatrices.GetViewOrigin().Z); X->OutDepth = GB.CreateUAV(Copy);
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("SeaDepthCS"), TShaderMapRef<FAzrCloudSeaDepthCS>(GetGlobalShaderMap(GMaxRHIFeatureLevel)), X, FComputeShaderUtils::GetGroupCount(V.ViewRect.Size(), 8)); Depth = Copy;
	}
	FPostOpaqueRenderParameters P; P.ViewMatrix = V.ViewMatrices.GetWorldToView(); P.ProjMatrix = V.ViewMatrices.GetViewToClip(); P.DepthTexture = Depth; P.ViewUniformBuffer = V.ViewUniformBuffer; P.ViewportRect = V.ViewRect; P.GraphBuilder = &GB; P.View = &V;
	ComputeMain(P, Mode != 2 && GSupportsEfficientAsyncCompute ? ERDGPassFlags::AsyncCompute : ERDGPassFlags::Compute, GEarly);
}

void RenderOne(FPostOpaqueRenderParameters& P)
{
	if (!P.View || !P.ColorTexture || !P.DepthTexture) return;
	const FSceneView& View = reinterpret_cast<const FSceneView&>(*P.View); if (!CanRender(View)) return;
	const bool bCap = View.bIsSceneCapture;
	if (!bCap && !(CVarSweep.GetValueOnRenderThread() & 4)) AzrRenderPlaneTone(P);      // 要在雲疊上去之前
	FRDGBuilder& GB = *P.GraphBuilder;
	FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel); SeaSoft(GB, View, P.ColorTexture, P.DepthTexture);

	FAzrCloudFrame Now; if (!bCap && GEarly.GB == &GB && GEarly.View == &View) Now = GEarly; else if (bCap && GEnv->bWait && GEnv->Now.GB == &GB) Now = GEnv->Now; else if (bCap) Compute(P, ERDGPassFlags::Compute, Now); else ComputeMain(P, ERDGPassFlags::Compute, Now);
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
	X->View = C.View; X->CloudTex = Cloud; X->ViewMin = R.Min; X->AaJit = CVarStill.GetValueOnRenderThread() > 0 ? Now.AaJit : FVector2f::ZeroVector; X->Cube = 0.f; X->DistTex = Dist; X->SceneDepth = P.DepthTexture; X->CamZ = float(Cam.Z); X->LookUp = G.In.LookUp; X->CloudVeil = bRing ? FMath::Lerp(1.f, .375f, G.RingW) : 1.f; X->FarNight = G.In.FarNight; X->RedoneOn = C.RedoneOn;
	X->BlastAt = FVector3f(FVector(G.In.BlastAt) - Cam); X->BlastRgb = G.In.BlastRgb; X->BlastDust = G.In.BlastDust;
	{
		// 海、島最遠的地方化進「海平線上真正看得到的雲和天」，讀圈雲的平均樣子
		FRDGTextureRef const None = GSystemTextures.GetBlackDummy(GB); X->RingSmp = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Clamp, AM_Clamp>::GetRHI();
		X->RingAS = bRing ? GB.RegisterExternalTexture(G.Ring[G.RingMix < 1.f ? 0 : 1].Soft) : None; X->RingBS = bRing ? GB.RegisterExternalTexture(G.Ring[1].Soft) : None;
		X->RingV = FVector4f(bRing ? G.RingW : 0.f, G.RingMix, kRingStep * kRingH, G.In.bKit ? 0.f : FMath::Clamp(CVarRingSeaHaze.GetValueOnRenderThread(), 0.f, 1.f)); X->KitSea = G.In.bKit ? 1.f : 0.f; X->KitNight = G.In.bKit ? G.In.KitNight : FVector3f::ZeroVector; X->RingTop = FVector2f(G.Ring[0].Top, G.Ring[1].Top);
	}
	// 雲底下的空氣少掉的光：白天（太陽 8～15 度漸入）、鏡頭在雲底附近以下（1,100～1,450 m 漸出）才有；導演 12-26 說好的那幾格（1,505 m 四面、3,000 m 遠處）完全不受影響【提案】
	{
		const auto Ss = [](double A, double B, double V) { const double T = FMath::Clamp((V - A) / (B - A), 0.0, 1.0); return T * T * (3.0 - 2.0 * T); };
		const double El = FMath::RadiansToDegrees(FMath::Asin(FMath::Clamp(double(G.In.SunDir.Z), -1.0, 1.0)));
		X->UnderL = FVector3f(G.In.SunDir.Y, G.In.SunDir.X, G.In.SunDir.Z);
		X->UnderNear = 1.f;
		if (El >= 8.0) { X->UnderNear = .82f / FMath::Max(G.In.LowCover, .01f); const float K = float(G.In.LowCover * CVarUnder.GetValueOnRenderThread() * Ss(8.0, 15.0, El) * (1.0 - Ss(1100.0, 1450.0, Cam.Z))); X->UnderK = FVector2f(K, K); X->UnderZ = FVector2f(900.f, 1700.f); X->UnderKeep = 0.f; }      // 這一段不跟著 LookUp 移高：晴天雲只蓋兩成，移高後照整片陰影扣，抬頭的藍天和高空雲會暗 4 級左右（12-30 導演：高空的雲不可以變）
		else
		{
			// 太陽 8 度以下：陽光是斜斜穿過整片雲海才照到底下，那裡的空氣幾乎曬不到；不扣的話太陽下方的雲縫會變成一塊正紅（12-27 ROG 實拍，對照影片「雲形成波浪」34～36 秒）。鏡頭在哪個高度都一樣扣。
			// 表＝試作6 沿太陽方向量的（tools/ue/sunlight/light.py 的 undershade，兩邊要一起改）：陽光剩三～五成以下的高度、剩九成五的高度
			static const double Els[9] = {-1.4, -1.0, -0.6, -0.27, 0.5, 1.2, 2.7, 4.0, 7.0}, Lo[9] = {5000, 3800, 3000, 2550, 2000, 1600, 1300, 1250, 1200}, Hi[9] = {5400, 5050, 4450, 4150, 3850, 3650, 3450, 3350, 3200};
			// 朝太陽最多扣八、九成：天空貼圖和空氣體積差幾個百分點，照算出來的 .95 扣會變成負的（海平線一條黑線）【提案】
			// 只扣「太陽直接照到空氣」的那一份；大氣裡彈來彈去的光留著。直接的那份佔幾成是用同一套大氣關掉多次散射算的（朝太陽、和太陽夾 60 度以外）
			static const double KEl[7] = {-2.3, -1.7, -1.1, -0.3, 1.3, 4.5, 7.0}, KSun[7] = {0, 0.82, 0.88, 0.88, 0.80, 0.78, 0.78}, KSide[7] = {0, 0, 0.25, 0.45, 0.6, 0.65, 0.7};
			const auto Tab = [El](const double* X0, const double* Y0, int32 N) { int32 I = 0; while (I < N - 2 && El > X0[I + 1]) I++; return FMath::Lerp(Y0[I], Y0[I + 1], FMath::Clamp((El - X0[I]) / (X0[I + 1] - X0[I]), 0.0, 1.0)); };
			const double K = G.In.bKit ? 0.0 : CVarUnderLow.GetValueOnRenderThread() * (1.0 - Ss(5.0, 8.0, El));      // 認可的日落：雲底曬得到貼著海平線斜進來的陽光，雲底下的空氣也曬得到
			X->UnderK = FVector2f(float(K * Tab(KEl, KSun, 7)), float(K * Tab(KEl, KSide, 7))); X->UnderZ = FVector2f(float(Tab(Els, Lo, 9)) + G.In.LookUp, float(Tab(Els, Hi, 9)) + G.In.LookUp); X->UnderKeep = .4f;
		}
	}
	{
		const auto Ss = [](double A, double B, double V) { const double T = FMath::Clamp((V - A) / (B - A), 0.0, 1.0); return T * T * (3.0 - 2.0 * T); }; const double El = FMath::RadiansToDegrees(FMath::Asin(FMath::Clamp(double(G.In.SunDir.Z), -1.0, 1.0)));
		X->AirThin = float(FMath::Lerp(double(FMath::Clamp(CVarAirLow.GetValueOnRenderThread(), .02f, 1.f)), 1.0, FMath::Max3(Ss(4.0, 10.0, El), Ss(1000.0, 3000.0, Cam.Z), double(FMath::Clamp(G.In.FarNight, 0.f, 1.f)))));      // 夜裡（月亮）不收
	}
	X->AirTex = GSystemTextures.GetVolumetricBlackDummy(GB); X->AirSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI(); X->AirSize = FVector2f::ZeroVector;
	if (G.In.Redone < 0.f) { X->UnderK = FVector2f::ZeroVector; X->CloudVeil = 0.f; }      // 舊陰雨天：當時雲影不落在空氣上（SunCloudShadowOnAtmosphere 0），遠雲也不化進天色
	SetGrey(X, C, true);
	if (X->GreyLid.W > 0.f) { const float K = .9f * X->GreyLidK.W * (1.f - G.In.GreyPass); X->UnderK = FVector2f(K, K); X->UnderZ = FVector2f(AzrGreyZ0, AzrGreyZ1); X->UnderKeep = 0.f; }      // 灰雲底下的空氣曬不到太陽，不再發藍；鏡頭在雲海下面時照舊
	if (X->UnderK.X > 0.f && (CVarAirTable.GetValueOnRenderThread() == 1 || (CVarAirTable.GetValueOnRenderThread() == 2 && X->UnderKeep <= 0.f)))
	{
		const FIntVector D(FMath::DivideAndRoundUp(Size.X, 8), FMath::DivideAndRoundUp(Size.Y, 4), 15);
		FRDGTextureRef Air = GB.CreateTexture(FRDGTextureDesc::Create3D(D, PF_FloatRGBA, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudAir"));
		FAzrCloudAirCS::FParameters* A = GB.AllocParameters<FAzrCloudAirCS::FParameters>();
		A->View = C.View; A->ViewMin = R.Min; A->UnderK = X->UnderK; A->UnderL = X->UnderL; A->UnderZ = X->UnderZ; A->UnderKeep = X->UnderKeep; A->CamZ = X->CamZ; A->LookUp = X->LookUp; A->CamM = C.CamM; A->OutAir = GB.CreateUAV(Air); A->AirDim = FUintVector3(D.X, D.Y, D.Z); A->AirView = FVector2f(Size);
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("AirCS"), TShaderMapRef<FAzrCloudAirCS>(Map), A, FComputeShaderUtils::GetGroupCount(FIntPoint(D.X, D.Y), 8));
		X->AirTex = Air; X->AirSize = FVector2f(Size);
	}
	X->AboveTex = GSystemTextures.GetBlackDummy(GB);
	if (const float LookZ = float(Cam.Z); FMath::Max(X->RingV.X, X->KitSea) > 0.f && LookZ < 4000.f + FMath::Abs(G.In.LookUp))      // 4,000 m 以上遠海改化進圈圖，不讀這一條
	{
		FAzrCloudComposePS::FParameters* A = GB.AllocParameters<FAzrCloudComposePS::FParameters>(); *A = *X;
		FRDGTextureRef Strip = GB.CreateTexture(FRDGTextureDesc::Create2D(FIntPoint(kAboveN, 1), PF_FloatRGBA, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_RenderTargetable), TEXT("Azr.CloudAbove"));
		A->RenderTargets[0] = FRenderTargetBinding(Strip, ERenderTargetLoadAction::ENoAction);
		FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("Above"), TShaderMapRef<FAzrCloudAbovePS>(Map), A, FIntRect(0, 0, kAboveN, 1)); X->AboveTex = Strip;
	}
	X->RenderTargets[0] = FRenderTargetBinding(P.ColorTexture, ERenderTargetLoadAction::ELoad);
	FRHIBlendState* Blend = TStaticBlendState<CW_RGB, BO_Add, BF_One, BF_SourceAlpha>::GetRHI();
	FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("Compose"), TShaderMapRef<FAzrCloudComposePS>(Map), X, R, Blend);

	if (bCap) return;
	FRDGTextureRef const Nuke = AzrRenderNukes(GB, View, TUniformBufferRef<FViewUniformShaderParameters>(P.ViewUniformBuffer), P.ColorTexture, P.DepthTexture, Cloud, Dist, R, Cam * 100.0, !bCap && CVarNoAA.GetValueOnRenderThread() > 0, Now.Front); if (!bCap) GNoAaNow.Nuke = Nuke;      // 沒有核彈時直接返回
	if (CVarVelocity.GetValueOnRenderThread() > 0 && P.VelocityTexture && P.VelocityTexture->HasBeenProduced() && EnumHasAnyFlags(P.VelocityTexture->Desc.Flags, TexCreate_UAV))
	{
		FAzrCloudVelocityCS::FParameters* V = GB.AllocParameters<FAzrCloudVelocityCS::FParameters>();
		V->View = C.View; V->CloudTex = Cloud; V->DistTex = Dist; V->SceneDepth = P.DepthTexture; V->OutVelocity = GB.CreateUAV(P.VelocityTexture);
		V->ViewMin = R.Min; V->Size = FUintVector2(Size.X, Size.Y); V->WindCm = FVector3f(Wind.X, Wind.Y, 0.f); V->OldSky = C.RedoneOn < 0.f ? 1.f : 0.f;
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

void Render(FPostOpaqueRenderParameters& P)
{
	if (!P.View || !P.ColorTexture || !P.DepthTexture) return;
	const FSceneView& View = reinterpret_cast<const FSceneView&>(*P.View); if (View.bIsSceneCapture && CanRender(View) && EnvHold(P, View)) return;
	RenderOne(P); if (View.bIsSceneCapture || View.bIsReflectionCapture) return;
	// 主畫面的雲疊好了：把一起算好的那一面疊回小圖，下一格抄進機身讀的六面圖
	FRDGBuilder& GB = *P.GraphBuilder;
	if (GEnv->bWait && GEnv->Now.GB == &GB) { FPostOpaqueRenderParameters E; EnvParams(GB, E); E.ColorTexture = RegisterExternalTexture(GB, GEnv->To, TEXT("Azr.EnvFace"));
		if (GEnv->bShot) { FRDGTextureRef const Base = GB.CreateTexture(FRDGTextureDesc::Create2D(GEnv->R.Size(), E.ColorTexture->Desc.Format, FClearValueBinding::None, TexCreate_ShaderResource), TEXT("Azr.EnvBase")); AddCopyTexturePass(GB, E.ColorTexture, Base); GB.QueueTextureExtraction(Base, &GEnv->Base); GEnvHeld |= 1u << uint32(GEnv - GEnvs); }
		else AddCopyTexturePass(GB, GB.RegisterExternalTexture(GEnv->Base), E.ColorTexture);
		RenderOne(E);
	}
	GEnv->bWait = false; GEnv->Now = FAzrCloudFrame();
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

void AzrCloudPassAhead(const FVector& At, bool bHome)
{
	ENQUEUE_RENDER_COMMAND(AzrCloudPassAhead)([At, bHome](FRHICommandListImmediate&) { G.AheadAt = FVector(At.Y * .01 - G.In.WindM.Y, At.X * .01 - G.In.WindM.X, At.Z * .01); G.AheadKind = bHome ? 2 : 1; G.AheadFrame = GFrameNumberRenderThread; });
}

void AzrCloudPassEnvFace(FRHITexture* To, int32 Face, const FVector& At, bool bShot)
{
	GEnv = &GEnvs[FMath::Clamp(Face, 0, 5)]; GEnv->To = To; GEnv->ToFrame = GFrameNumberRenderThread; GEnv->At = At; GEnvShot = bShot; if (bShot || !To) return;
	if (CVarEnvPair.GetValueOnRenderThread() <= 0 || !GEnv->Base || !GEnv->Depth || !GEnv->View) { EnvDrop(); return; }
	GEnv->bWait = true; GEnv->bShot = false; GEnv->Frame = GFrameNumberRenderThread;
}
bool AzrCloudPassEnvHeld(int32 Face) { return GEnvHeld.load() >> Face & 1; }
void AzrCloudPassEnvForget() { GEnvHeld = 0; }

void AzrCloudPassRest()
{
	ENQUEUE_RENDER_COMMAND(AzrCloudPassRest)([](FRHICommandListImmediate&) { GRestFrame = GFrameNumberRenderThread; });
}

void AzrCloudAsk(const FVector3f& From, TConstArrayView<FVector3f> To)
{
	FProbe P; P.Id = ++GProbeAsked; P.From = From; for (int32 I = 0; I < 16; I++) P.To[I] = FVector4f(To[FMath::Min(I, To.Num() - 1)], 0.f);
	ENQUEUE_RENDER_COMMAND(AzrCloudAsk)([P](FRHICommandListImmediate&) { GProbe = P; GProbeBack.Reset(); });
}
bool AzrCloudAnswer(TArray<float>& SeeM)
{
	FScopeLock Lock(&GProbeLock); if (GProbeAsked == 0 || GProbeDone != GProbeAsked) return false;
	SeeM = GProbeSee; return true;
}

void AzrSetCloudBeams(const FAzrCloudPassInput& In)
{
	ENQUEUE_RENDER_COMMAND(AzrSetCloudBeams)([N = In.BeamN, bFast = In.bBeamFast, Age = In.BeamAge, A = TArray<FVector4f>(In.BeamA, In.BeamN), B = TArray<FVector4f>(In.BeamB, In.BeamN), V = TArray<FVector4f>(In.BeamC, In.BeamN), D = TArray<FVector4f>(In.BeamD, In.BeamN), E = TArray<FVector4f>(In.BeamE, In.BeamN)](FRHICommandListImmediate&)
	{
		G.In.BeamN = N; G.In.bBeamFast = bFast; G.In.BeamAge = Age; for (int32 I = 0; I < N; I++) { G.In.BeamA[I] = A[I]; G.In.BeamB[I] = B[I]; G.In.BeamC[I] = V[I]; G.In.BeamD[I] = D[I]; G.In.BeamE[I] = E[I]; }
	});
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
	const FTextureReferenceRHIRef Grey = In.GreyTex ? In.GreyTex->TextureReference.TextureReferenceRHI : nullptr; if (In.GreyTex) In.GreyTex->bForceMiplevelsToBeResident = true;
	for (UTexture* X : T) if (X) { X->bForceMiplevelsToBeResident = true; X->bIgnoreStreamingMipBias = true; }
	TStaticArray<FTextureReferenceRHIRef, 8> Ref;
	for (int32 I = 0; I < 8; I++) if (T[I]) Ref[I] = T[I]->TextureReference.TextureReferenceRHI; else if (I < 6) Copy.bOn = false;
	FTextureRenderTargetResource* const HideRes = In.Hide ? In.Hide->GameThread_GetRenderTargetResource() : nullptr; if (In.bOn && !GNoAa) GNoAa = FSceneViewExtensions::NewExtension<FAzrCloudNoAaExtension>(); if (HideRes && !GHide) GHide = FSceneViewExtensions::NewExtension<FAzrCloudHideExtension>();
	if (In.bOn && !GVel) GVel = FSceneViewExtensions::NewExtension<FAzrCloudVelocityExtension>();
	TStaticArray<FTextureRenderTargetResource*, 4> FxRes; for (int32 I = 0; I < 4; I++) FxRes[I] = In.Fx[I] ? In.Fx[I]->GameThread_GetRenderTargetResource() : nullptr;
	ENQUEUE_RENDER_COMMAND(AzrSetCloudPass)([Copy, Ref, Grey, HideRes, FxRes](FRHICommandListImmediate&)
	{
		FTextureRHIRef H = HideRes ? FTextureRHIRef(HideRes->GetRenderTargetTexture()) : nullptr; if (H != G.Hide) { G.Hide = H; G.bHideClear = false; }
		if (GFrameNumberRenderThread != G.SunFrame)      // 太陽這一格走幾度：.01～.6 度＝按住改時間在滑；更多＝跳時間或換成月亮
		{
			const float Dot = FVector3f::DotProduct(G.SunWas, Copy.SunDir), Move = (G.SunWas - Copy.SunDir).Size() * 57.29578f; G.Glide = Dot > .5f && Move > .01f && Move < .6f ? 20 : Move >= .6f ? 0 : FMath::Max(G.Glide - 1, 0);
			if (Move >= .6f) G.bRingCatch = false;
			G.SunWas = Copy.SunDir; G.SunFrame = GFrameNumberRenderThread;
		}
		if (Copy.SkySerial != G.In.SkySerial) { for (int32 I = 0; I < 2; I++) G.AuxFrom[I] = G.MapFrom[I] = G.ThrFrom[I] = nullptr; G.FaceFrom = nullptr; for (FRHITexture*& R : G.RingFrom) R = nullptr; G.bRingFull = true; }
		G.In = Copy; G.NewSun = Copy.SunDir; G.NewAway = Copy.AwayB; if (G.bHold) { G.In.SunDir = G.HoldSun; G.In.AwayB = G.HoldAway; }
		for (int32 I = 0; I < 4; I++) G.Fx[I] = FxRes[I] ? FxRes[I]->GetRenderTargetTexture() : nullptr;
		for (int32 I = 0; I < 8; I++) G.Tex[I] = Ref[I];
		G.GreyTex = Grey;
		if (!Copy.bOn) { G.bHold = false; G.Thr.SafeRelease(); G.Face.SafeRelease(); G.FaceFrom = nullptr; G.Tau[0].SafeRelease(); G.Tau[1].SafeRelease(); G.Map.SafeRelease(); G.Mid.SafeRelease(); G.MidDrop(); G.MidNew.SafeRelease(); G.Aux.SafeRelease(); G.Flow.SafeRelease(); G.Beam.SafeRelease(); G.Lit.SafeRelease(); G.Low.SafeRelease(); G.AuxFrom[0] = G.AuxFrom[1] = nullptr; for (auto& S : G.Sky) S.SafeRelease(); for (auto& R : G.Ring) R = FState::FRing(); G.RingPart.SafeRelease(); if (G.RingStrip > G.RingTail) G.RingStrip = G.RingTail; }
	});
}

// 雲步進一份要編十幾秒（ROG），沒開的功能不編：變形 azr.CloudFlow（預設關）、核對用的統計 azr.CloudPass.Stats
bool AzrCloudPassUnused(const FShaderType* T, int32 Id)
{
	const auto On = [](const TCHAR* Name, float Off) { const IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(Name); return C && C->GetFloat() > Off; };
	const bool bNoFlow = !On(TEXT("azr.CloudFlow"), 0.f) && !On(TEXT("azr.CloudFlow.HoldMin"), -.5f), bNoStats = CVarStats.GetValueOnAnyThread() <= 0;
	if (T == &FAzrCloudFlowCS::GetStaticType()) return bNoFlow;
	if (T == &FAzrCloudCS::GetStaticType()) { const FAzrCloudCS::FPermutationDomain D(Id); return (bNoFlow && D.Get<FAzrCloudFlowDim>()) || (bNoStats && D.Get<FAzrCloudCS::FStats>()); }
	if (T == &FAzrCloudLightCS::GetStaticType()) return bNoFlow && FAzrCloudLightCS::FPermutationDomain(Id).Get<FAzrCloudFlowDim>();
	if (T == &FAzrCloudMidCS::GetStaticType()) return bNoFlow && FAzrCloudMidCS::FPermutationDomain(Id).Get<FAzrCloudFlowDim>();
	if (T == &FAzrCloudProbeCS::GetStaticType()) return bNoFlow && FAzrCloudProbeCS::FPermutationDomain(Id).Get<FAzrCloudFlowDim>();
	return false;
}
