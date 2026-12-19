import { NUKE_SCARS } from './world/nukeCrater';
import { initKtx2 } from './render/ktx2Tex';
import { ModelPreview } from './ui/ModelPreview';
import { WAKE_TOP, WAKE_TOP_FIXED } from './render/StingrayView';
import { PERF } from './core/Perf';
import { STALL } from './core/StallWatch';
import { perfRun } from './world/perfLog';
import { installTrace, traceRenderer, traceMark } from './debug/FrameTrace';
import { prefetchD03Struct } from './world/d03Geo';
import { prebuildBuildingIndex } from './render/Buildings';
import { loadD03Outer } from './world/d03Outer';
installTrace();      // 46.15：?trace=1 逐幀追蹤（WebGL 呼叫、區段、長任務）
import { hudRangeM } from './game/hudRange';
import { memCensus } from './core/MemCensus';
import { releaseUploadedImages, releaseGeometries, releaseTextures } from './render/ReleaseImages';
import { fpsVisible } from './ui/fpsGate';
import { shaderOnlyTerrainTextures, MOON_SEA, MOON_GROUND } from './render/WorldView';
import { prepareMask } from './ui/Silhouette';
import { __modelTemplates, setOnExtraModelLoaded } from './render/GltfModels';
import { __terrainMem } from './world/terrain';
import { GpuCapture } from './render/GpuCapture';
import { AIRCRAFT_MIST, setClassicAircraftMist, MIST_STATE, applyAircraftMist } from './render/aircraftMist';
import { AtmosphereCycle } from './render/AtmosphereCycle';
import { VERSION } from './version';
import { MISSION_ENV, missionKey } from './data/roster';
import './core/three-setup';
import * as THREE from 'three';
import { updateFxOrder } from './render/fxOrder';
import { STATS as ASSET_STATS, cachedBuffer as assetBuf } from './core/assetCache';
import { COMMON } from './data/common';
import { loadSettings, Settings } from './core/settings';
import { BenchStage, BenchStat, BenchResult, BenchMode, BenchMark, BenchReport, PressureState, HwRec, BENCH_MAIN, BENCH_EXTRA, BENCH_MODE, BENCH_ROUTE, BENCH_WARM_SEC, BENCH_SETTLE_SEC, stagePass, summarize, recommend, saveBench, saveReport, setTier } from './core/Bench';
import { AircraftRegistry } from './data/aircraft';
import { vmaxAt } from './flight/FlightPhysics';
import { buildAircraftModel } from './render/models';
import { UAV_DEF, RAVEN_DEF, STINGRAY as S2CFG } from './data/stingray';
import { InputManager, InputFrame } from './input/Input';
import { AudioEngine } from './audio/Audio';
import { MissionRoster, RosterStore, defaultRoster, sanitizeRoster, mission2Waves, WEATHERS } from './data/roster';
import { Sim, SimEvent, Cheats, defaultCheats } from './game/Sim';
import { WorldView } from './render/WorldView';
import { Effects, NEAR_FADE, FX_TAG } from './render/Effects';
import { GameView } from './render/GameView';
import { CameraController } from './render/CameraController';
import { PostFX } from './render/PostFX';
import { PlanarShadows } from './render/Shadows';
import { TouchControls } from './ui/TouchControls';
import { emitAllFx, warmScene, warmContent, jitCompile, gpuSignature, guardCompileAsync, gpuFailure, warmFail, WARM_FAILS } from './render/Warmup';
import { setEarthCurve } from './core/three-setup';
import { FreeCamera } from './render/FreeCamera';
import { preloadModels, loadExtraModels, gltfInstance, extraModelState } from './render/GltfModels';
import { D02_ENABLED } from './data/roster';
import { clamp } from './core/math';
import { DroneArsenal, DRONE_ARSENAL } from './game/DroneArsenal';
import { HIT_ZONES, HIT_ZONE_LABEL, GUN } from './data/weapons';
import { CombatHUD } from './ui/CombatHUD';
import { Screens, GameApi, preloadTitleImages } from './ui/Screens';
import { DebugPanel } from './ui/DebugPanel';
import { FxViewer } from './ui/FxViewer';
import { ANZU_CINE_SEC, BURN_SEC, BURN_FADE } from './game/Stingray';
import { azrTest } from './debug/AzrTest';
import { CLOUD_VIEW, installCloudView } from './debug/CloudView';
import { autoLook } from './debug/AutoLook';
import { VOL_WEATHER, CLOUD_PL_GAIN, MOON_LIGHT, MOON_CLOUD, SHADOW_DIR, CLOUD_V2 } from './render/VolumetricSky';
import { FRAMELOG, Phase } from './core/FrameLog';
import { CamDirector, fromRel, toRel, keyStates, buildSmooth, CamKey } from './ui/CamDirector';
import { CRASH_CAM_KEYS, CRASH_CAM_SHIFT } from './data/crashCameraKeys';
import { SLICE } from './render/slice';
/**
 * 47.18：開機預熱等第三關外圈的上限。ROG 冷開實測：外圈這一批（島嶼分幀＋外圈讀取＋分段建置＋編譯）要等到 85～95 秒，預熱總時間變成約 200 秒（47.17 約 136 秒）。
 *   外圈晚到的物件現在會先 compileAsync 編好才加進場景、建置也分段，不會再卡一整幀，所以只等和原本一樣的 30 秒，總時間維持 47.17 的水準
 */
const BOOT_D03_WAIT_MS = 30000;
const CRASH_PAN_MS = 400 / 3.6;      // 第 44.92 版（使用者指定）：墜機鏡頭的平移與追趕速度 400 km/h

import { CloudLightPanel } from './ui/CloudLightPanel';
import { CloudPerfPanel } from './ui/CloudPerfPanel';
import { updateTestUavs } from './game/DebugUav';
import { terrainHeight, terrainHeightAt, ISLANDS, groundDanger, arenaLimits } from './world/terrain';
import { updateTunnelAdapt, resetTunnelAdapt, TUN_ADAPT } from './render/tunnelAdapt';
import { D03_TUNNELS } from './world/d03Tunnels';
import { tunnelOnBore, tunnelInside } from './world/tunnel';
import { AIController } from './ai/AIController';
import { TuningStore } from './core/Tuning';
import { Radio } from './game/Radio';
import { MusicPlayer } from './audio/Music';
import { VolumetricSky } from './render/VolumetricSky';
import { LensFlare } from './render/LensFlare';
import { applySkin } from './render/GltfModels';
import { trigWall, trigOff } from './input/Haptics';
import { RangeMode } from './game/Range';
import { WEAPONS } from './data/weapons';
import { NukeFX, NUKE_BURN_R } from './render/NukeFX';
import { CLOUD_SH } from './render/linear';
import { setD03TexLimit, releaseD03GeoData } from './render/d03Tex';
import { DESTRUCT } from './world/destruct';
import { startMobileDiag } from './debug/MobileDiag';
 
// Time, forward, side, height, look-ahead, look height and field of view.
// 第 43.19 版（使用者：動畫鏡頭太低、目標永遠放在正中央）：高度整體抬高（原本 68、−26、25 m 幾乎貼著機體或在它下方），
//   構圖改由 frameSubject 把目標放在畫面上半偏左／偏右（見 CRASH_FRAME），看得到機體和底下的海面、煙
// 第 43.28 版（使用者：墜機運鏡不夠平順、要慢一點穩一點、目標在畫面上要大一些）：
//   ① 關鍵格之間原本各自用 smootherstep（每個關鍵格速度歸零 → 一頓一頓的），改成穿過所有關鍵格的平滑曲線（Hermite，速度連續）；
//   ② 距離整體拉近到 0.78 倍、視角收窄 → ANZU 在畫面上大約大 1.5 倍；③ 鏡頭位置與注視點再加一層緩動
const STINGRAY_CAMERA = [
  [0, -820, 860, 280, 150, 10, 42],
  [6.5, -560, 760, 215, 120, 10, 42],
  [15.5, 120, 600, 165, 140, 8, 43],
  [20, 330, 650, 180, 140, 9, 43],
  [24, 360, 720, 195, 125, 10, 43],
  [28, 230, 880, 240, 50, 25, 45],
  [30, 150, 1000, 290, 45, 100, 47],
  [42, -420, 900, 420, 15, 95, 44],
  [58, -880, 1500, 560, -20, 25, 42],
] as const;
import { TAA_WARM } from './render/TemporalAA';
const WARM_SEEN = new WeakSet<object>();      // 45.97：出擊預熱那兩格畫過的材質（遲到編譯記錄用：分辨是新建的材質，還是預熱過但變體不同）
const _crashTmp = new THREE.Vector3();
/** 穿過關鍵格的平滑曲線（三次 Hermite，切線用前後兩格的斜率）：速度連續，不會在關鍵格停頓 */
function smoothTrack(table: readonly (readonly number[])[], time: number, ch: number) {
  const n = table.length;
  if (time <= table[0][0]) return table[0][ch];
  if (time >= table[n - 1][0]) return table[n - 1][ch];
  let i = 0; while (i < n - 2 && table[i + 1][0] <= time) i++;
  const t0 = table[i][0], t1 = table[i + 1][0], p0 = table[i][ch], p1 = table[i + 1][ch], h = t1 - t0;
  const slope = (a: number, b: number) => (table[b][ch] - table[a][ch]) / (table[b][0] - table[a][0]);
  const m0 = i > 0 ? slope(i - 1, i + 1) : 0, m1 = i + 2 < n ? slope(i, i + 2) : 0;      // 頭尾速度為 0
  const u = (time - t0) / h, u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * h * m1;
}
/** 墜機鏡頭的構圖：[時間, 目標在畫面上的 x, y]（−1～1，正 = 右／上） */
const CRASH_FRAME = [[0, 0.16, 0.08], [6.5, 0.11, 0.07], [15.5, -0.14, 0.06], [24, -0.09, 0.08], [30, 0.07, 0.04], [42, 0.12, 0.07], [58, 0.04, 0.1]] as const;      // 第 43.28 版：目標變大，偏移收小一些（不出畫面）



type Mode = 'menu' | 'playing' | 'paused' | 'result' | 'cloud';      // cloud：體積雲預覽器（?cloudview=1）

/** Game：把輸入、模擬、繪圖、HUD、音效與畫面流程接在一起 */
class Game implements GameApi {
  /** 參數開關「我方可使用所有機體」：設定頁可以勾，也可以在網址加 ?allAircraft=1（要在載入編成之前決定，否則敵方機種會被還原） */
  settings: Settings = (() => {
    const st = loadSettings();
    try { const v = new URLSearchParams(location.search).get('allAircraft'); if (v === '1' || v === '0') st.allAircraft = v === '1'; } catch { /* 忽略 */ }
    AircraftRegistry.unlockAll = !!st.allAircraft;
    return st;
  })();
  /** 第 45.67 版：效能測試。設定頁按「開始測試」會記下要測、重新載入；載入完自動開始（見 startBench） */
  benchPlan: { back: string; mode?: BenchMode; fs?: boolean } | null = (() => {
    try { const v = sessionStorage.getItem('azr.bench'); if (!v) return null; sessionStorage.removeItem('azr.bench'); return JSON.parse(v); } catch { return null; }
  })();
  /** 測試中暫時用的繪製解析度（null = 照設定） */
  benchScale: number | null = null;
  private bench: { t0: number; stage: number; stages: BenchStage[]; stageT0: number; ivs: number[]; cpus: number[]; gpuOn: boolean; results: (BenchStage & BenchStat & { pass: boolean })[]; el: HTMLElement; lastT: number; aborted?: string;
    mode: BenchMode; measure: number; measuring: boolean; prevT: number; bucketT0: number; gSum: number; gN: number;
    fr: { t: number[]; dt: number[]; cpu: number[] }; bk: { t: number[]; gpu: (number | null)[] }; marks: BenchMark[];
    pres: { sup: 'ok' | 'unsupported' | 'error'; recs: { t: number; s: PressureState }[]; focus?: number }; po: any; raf: number[]; hw: { sup: 'ok' | 'none'; name?: string; recs: HwRec[] }; hwTimer: number; focusN: number; focusY: number } | null = null;
  input = new InputManager(this.settings);
  private touch: TouchControls | null = null;      // 第 41.31 版：手機觸控操作
  audio = new AudioEngine();
  roster: MissionRoster = RosterStore.load() || defaultRoster();   // 首次啟動載入預設編成；之後載入上次儲存的編成
  sim: Sim | null = null;
  mode: Mode = 'menu';
  renderer!: THREE.WebGLRenderer;
  world!: WorldView;
  fx!: Effects;
  /** 第 41.56 版：核爆（劇情演出） */
  /** 第 41.76 版：同時最多三顆核爆（新的不會清掉舊的） */
  nukes: NukeFX[] = []; private nukeBorn = 0;
  /** 目前最新的一顆（沒有就是第一個） */
  get nuke(): NukeFX { let b: NukeFX | null = null; for (const n of this.nukes) if (n.active && (!b || n.born > b.born)) b = n; return b || this.nukes[0]; }
  get nukeActive() { return this.nukes.some((n) => n.active); }
  view!: GameView;
  camCtl = new CameraController();
  hud!: CombatHUD;
  post!: PostFX;
  /** 瀏覽器實際使用的顯示卡（查不到時是空字串）與種類 */
  gpuName = '';
  gpuKind: 'discrete' | 'integrated' | 'software' | 'unknown' = 'unknown';
  radio!: Radio;
  screens!: Screens;
  debug!: DebugPanel;
  fxViewer!: FxViewer;
  private readonly _one = new THREE.Vector3(1, 1, 1);
  /** 第 43.26 版：「雲的光線」調整面板（F8） */
  cloudLight!: CloudLightPanel;
  cloudPerf!: CloudPerfPanel;
  /** 第 43.28 版：墜機鏡頭的緩動狀態 */
  private _crashCamP = new THREE.Vector3(); private _crashCamL = new THREE.Vector3(); private _crashCamRel = new THREE.Vector3(); private _crashCamLook = new THREE.Vector3(); private _crashCamT = -1;
  /** 第 44.47 版：墜機動畫前段的固定鏡頭（位置、朝向；第一格算好就不動） */
  private _glide: { pos: THREE.Vector3; q: THREE.Quaternion; fov: number; key: number } | null = null;
  /**
   * 第 44.47 版（使用者指定）：墜機動畫前面多 10 秒——鏡頭固定在離海面 500 ft，ANZU 從高處滑翔、從畫面左上飛過鏡頭前方到偏右的中間。
   *   鏡頭擺在航線的右側（ANZU 在畫面上由左往右飛），朝向用一次小搜尋決定：起點落在畫面左上、終點落在右邊中間
   */
  private glideCam(boss: any, cam: THREE.PerspectiveCamera) {
    const key = boss.crashPoint.x * 7.3 + boss.crashPoint.z;
    if (!this._glide || this._glide.key !== key) {
      const h = boss.crashFlightHeading as THREE.Vector3, A = boss.crashLeadAt(10, new THREE.Vector3()), B = boss.crashLeadAt(0, new THREE.Vector3());
      const M = new THREE.Vector3().lerpVectors(A, B, 0.45), D = 1500;
      const pos = new THREE.Vector3(M.x - h.z * D, 0, M.z + h.x * D);
      pos.y = Math.max(500 * 0.3048, terrainHeight(pos.x, pos.z) + 35);
      const c = new THREE.PerspectiveCamera(50, this.w / this.h, 1, 1e5); c.position.copy(pos);
      const want = [[-0.6, 0.2], [0.35, 0.0]]      /* 第 44.54 版：前段改成平緩的下滑線，起點放在畫面左邊偏上 */, pts = [A, B], v = new THREE.Vector3();
      const yaw0 = Math.atan2(-(M.x - pos.x), -(M.z - pos.z)); let best = 1e9, bq = new THREE.Quaternion();
      for (let i = -40; i <= 40; i++) for (let j = -10; j <= 40; j++) {
        c.rotation.set(j * 0.02, yaw0 + i * 0.02, 0, 'YXZ'); c.updateMatrixWorld(true);
        let e = 0; for (let k = 0; k < 2; k++) { v.copy(pts[k]).project(c); if (v.z > 1) e += 100; e += (v.x - want[k][0]) ** 2 + (v.y - want[k][1]) ** 2; }
        if (e < best) { best = e; bq.copy(c.quaternion); }
      }
      this._glide = { pos, q: bq, fov: 50, key };
    }
    const g = this._glide;
    cam.position.copy(g.pos); cam.quaternion.copy(g.q); cam.up.set(0, 1, 0); cam.fov = g.fov; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
  }
  private last = 0;
  private nextFrameAt = 0;
  private fps = 60;
  private menuT = Math.random() * 100;
  private _vdir = new THREE.Vector3();
  private prevPadPrimary = false;
  private w = 1; private h = 1;
  private rumbleT = 0;
  music = new MusicPlayer();
  /** 體積雲（Takram）。準備好之前、或裝置不支援時，使用一般立體雲（45.67 起不再因為效能不足自動切換） */
  vol: VolumetricSky | null = null;
  private hudDtAcc = 0; private hudSkip = false;
  private volOn = false; volDisabled = '';
  private fadeEl!: HTMLDivElement;
  private loadEl!: HTMLDivElement;
  private loadShown = false;
  private waitingModels = false;
  /** 第 44.08 版：讀取畫面（只有轉圈） */
  private setLoading(on: boolean) { if (on === this.loadShown) return; this.loadShown = on; this.loadEl.style.display = on ? 'block' : 'none'; }
  /** 任務結束演出的進度（勝負確定後的秒數）：banner = 出現大字的時間，black = 畫面全黑的時間 */
  private endSeq: { banner: number; fadeAt: number; black: number; idleAt: number } | null = null;
  /** 自由鏡頭（作弊功能，第 41.10f 版） */
  fc = new FreeCamera();
  /** 第 44.93 版：鏡頭導演（除錯：墜機動畫的運鏡） */
  private dirScratch = new THREE.PerspectiveCamera(42, 16 / 9, 1, 1e6);
  camDir = new CamDirector({
    restart: () => {
      const sim = this.sim, s2 = sim?.s2; if (!sim || !s2 || sim.result) return false;
      if (!s2.sinking) { for (const p of s2.parts) if (!p.isHull && p.alive) sim.destroy(p, sim.player, 'DIRECTOR'); s2.hull.hp = 0; s2.debugStage('end'); if (!s2.sinking) return false; }
      sim.cine = null; s2.directorHold = true; s2.crashRestart(); this.view.stingray.crashReset(); this.fx.clear();
      sim.step(1 / 600); sim.events.length = 0;      // ANZU 馬上放到起點
      this.crashCam = null;      // 第 44.96 版：動畫鏡頭從頭開始（不然會接著上一次的運鏡）
      return true;
    },
    animTime: () => { const s2 = this.sim?.s2; return s2 && s2.sinking ? s2.crashElapsed : -1; },
    animEnd: () => { const sim = this.sim, s2 = sim?.s2; return s2 && s2.sinking && s2.crashT >= 0 ? s2.crashElapsed + (s2.crashT + BURN_SEC - sim!.time) : -1; },
    frame: () => { const s2 = this.sim?.s2; return s2 && s2.sinking ? s2.crashFrame : null; },
    seek: (t: number) => {
      const sim = this.sim, s2 = sim?.s2; if (!sim || !s2) return;
      s2.crashRestart(); this.view.stingray.crashReset(); this.fx.clear();
      // 快轉：只跑模擬（不畫、不放音效）；爆炸、煙這些隨機的特效從這裡之後重新長出來
      // 第 44.96 版：動畫鏡頭也從頭跟著快轉（它是逐格累積的狀態機），自由鏡頭才能從「那一刻的動畫鏡頭」接手
      this.crashCam = null; const sc = this.dirScratch;
      const run = () => { if (s2.sinking && s2.crashElapsed >= 0) this.crashCamera(s2, sc, sim.time, 0); };
      run();
      const n = Math.floor(Math.max(0, t) * 30);
      for (let i = 0; i < n; i++) { sim.step(1 / 30); sim.events.length = 0; run(); }
      const rem = Math.max(0, t) - n / 30; sim.step(Math.max(1 / 600, rem)); sim.events.length = 0;
    },
    camera: () => this.camCtl.camera as THREE.PerspectiveCamera,
    anzu: () => { const s2 = this.sim?.s2; return s2 && s2.sinking ? (s2 as any).pos as THREE.Vector3 : null; },
    animCam: (cam: THREE.PerspectiveCamera) => { const sim = this.sim, s2 = sim?.s2; if (sim && s2 && s2.sinking && s2.crashElapsed >= 0) this.crashCamera(s2, cam, sim.time, 0); },
    closed: () => { const s2 = this.sim?.s2; if (s2) s2.directorHold = false; },
    input: { pad: () => this.input.pad(), keys: this.input.keys },
  });
  /** 繼續遊戲後的開火緩衝 */
  /** 作弊功能（暫停選單）：整個遊戲共用一份，換任務也保留 */
  cheats: Cheats = defaultCheats();
  applyCheats() { if (this.sim) { this.sim.cheats = this.cheats; this.sim.applyPlayerPerf(); } }
  shadows!: PlanarShadows;
  private resumeLock: { t: number; gun: boolean; fire: boolean; flare: boolean } | null = null;
  private lastReal = 0;
  private testMode = false;      // 自動化測試用（網址加 ?test=1）：第一波立即進場、結算不等待
  private pr = 1; private prMax = 1.5; private fpsAcc = 0; private fpsN = 0; private fpsT = 0; private fpsShow = 60;

  constructor() {
    this.fc.onUnlock = () => this.pause();      // 第 44.18 版：空拍機模式按一下 Esc 就暫停（瀏覽器的第一下 Esc 只解除滑鼠鎖定）
    TuningStore.init(this.settings);       // 記下預設參數，並套用已儲存的調整
    if (this.benchPlan) { setTier(this.settings, 'max'); this.settings.cloudQuality = 'high'; this.settings.quality = 'high'; }      // 效能測試：只改這次載入的記憶體裡的設定，不存檔
    this.screens = new Screens(this);
    const canvas = document.getElementById('scene') as HTMLCanvasElement;
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
      traceRenderer(this.renderer as any);
      guardCompileAsync(this.renderer);      // 47.11：顯示卡重啟或單次編譯等超過 10 分鐘就算失敗，不再永遠等（見 Warmup.ts）
      initKtx2(this.renderer);      // 45.32：照片類貼圖用 KTX2 壓縮格式（偵測顯示卡支援的格式）
      ModelPreview.shared = this.renderer;      // 第 44.06 版：編成畫面的機體預覽共用主繪製器（貼圖只上傳在這裡）
      // 這裡已經要求「高效能顯示卡」，但 Windows 上的瀏覽器不理會這個要求（由 Windows 的圖形設定決定）。
      // 所以把實際用到的顯示卡查出來，是內顯時在主選單提醒玩家怎麼改。
      try {
        const gl = this.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
        const raw = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
        const m = /ANGLE \(([^,]+),\s*([^,]+?)(?:\s+Direct3D| \(0x|,|$)/.exec(raw);
        this.gpuName = (m ? m[2] : raw).trim();
        this.gpuKind = /swiftshader|llvmpipe|software|basic render/i.test(raw) ? 'software' : /nvidia|geforce|rtx|gtx|quadro|radeon rx|radeon pro|\barc\b/i.test(raw) ? 'discrete' : /intel|uhd|iris|hd graphics|radeon\(tm\) graphics|vega/i.test(raw) ? 'integrated' : 'unknown';
      } catch { /* 查不到就不顯示 */ }
      // 色彩：sRGB 輸出、ACES 色調對應（只套用在機體等 PBR 材質；天空與地形維持原本的色彩）
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.05;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    } catch (e) {
      this.screens.show('error', '這個瀏覽器或裝置無法建立 WebGL。請改用支援 WebGL 的桌面瀏覽器（Chrome、Edge、Firefox）。');
      return;
    }
    // 第 45.30 版：第三關的道路資料貼圖依顯示卡上限縮小（手機的上限常是 4096，超過會上傳失敗，地面整片變黑）
    const coarsePtr = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    setD03TexLimit(this.renderer, coarsePtr);
    this.prMax = Math.min(window.devicePixelRatio || 1, coarsePtr ? 1.5 : 1);      // 第 45.90 版：觸控螢幕（手機、平板）上限 1.5（和 HUD 畫布一樣），原本 1 在手機上很糊；桌面維持 1。第 45.67 版：固定解析度（原本一般立體雲會在 0.55～1.5 之間自動調；體積雲模式本來就固定 1）
    this.pr = this.prMax * clamp(this.settings.renderScale ?? 1, 0.5, 1);
    this.renderer.setPixelRatio(this.pr);
    try { this.testMode = new URLSearchParams(location.search).get('test') === '1'; } catch { /* 忽略 */ }
    this.fadeEl = document.createElement('div');
    this.fadeEl.style.cssText = 'position:fixed;inset:0;background:#000;opacity:0;pointer-events:none;z-index:6';
    document.body.appendChild(this.fadeEl);
    // 第 44.08 版（使用者指定）：出擊的黑畫面（等模型、預熱、上傳與釋放）蓋一層全黑的讀取畫面，只放一個轉圈，不寫在讀什麼
    //   疊在所有畫面與 HUD 之上；轉圈用 CSS 的 transform 動畫，主執行緒忙著編譯時也照樣轉
    this.loadEl = document.createElement('div');
    this.loadEl.style.cssText = 'position:fixed;inset:0;background:#000;z-index:100000;display:none;pointer-events:none';
    this.loadEl.innerHTML = '<style>@keyframes azrSpin{to{transform:rotate(360deg)}}</style><div style="position:absolute;right:5vh;bottom:5vh;width:4.2vh;height:4.2vh;border-radius:50%;border:0.45vh solid rgba(255,255,255,0.14);border-top-color:rgba(255,255,255,0.85);animation:azrSpin 0.9s linear infinite;will-change:transform"></div>';
    document.body.appendChild(this.loadEl);
    startMobileDiag(this.renderer);      // 第 45.35 版：手機診斷（網址加 ?diag=1）
    try { this.touch = new TouchControls(this.input); } catch (e) { console.warn('觸控操作初始化失敗', e); }
    try { const q = new URLSearchParams(location.search).get('q'); if (q === 'low' || q === 'high') this.settings.quality = q; } catch { /* 忽略 */ }
    let forceVol = false;
    try { const c = new URLSearchParams(location.search).get('clouds'); if (c === 'classic' || c === 'volumetric') this.settings.clouds = c; if (c === 'force') { this.settings.clouds = 'volumetric'; forceVol = true; } } catch { /* 忽略 */ }
    try { const v = new URLSearchParams(location.search).get('sea'); if (v === 'water' || v === 'legacy') this.settings.sea = v; } catch { /* 忽略 */ }
    this.world = new WorldView(this.settings.quality === 'low', this.settings.sea === 'legacy' ? 'legacy' : 'water');
    if (this.world.waterFailed) console.warn(this.world.waterFailed);
    // Water 的著色器在這台裝置上編譯失敗時：退回原始海面，不讓海面變成一片黑或消失
    if (this.renderer) this.renderer.debug.onShaderError = (gl: WebGLRenderingContext, program: WebGLProgram, vs: WebGLShader, fs: WebGLShader) => {
      const log = (gl.getProgramInfoLog(program) || '') + ' ' + (gl.getShaderInfoLog(vs) || '') + ' ' + (gl.getShaderInfoLog(fs) || '');
      // 第 45.24 版：附上出錯那一行的原始碼與著色器的特徵，才知道是哪一個材質
      let where = '';
      try { const src = gl.getShaderSource(fs) || '', m = /ERROR: 0:(\d+)/.exec(log); if (m) { const L = src.split('\n'), n = +m[1] - 1; where = ' ｜行：' + (L[n - 1] || '').trim().slice(0, 80) + ' ⏎ ' + (L[n] || '').trim().slice(0, 120); }
        where += ' ｜特徵：' + ['mirrorSampler', 'vCsW', 'tSandD', 'uTreeCam', 'SHADOW', 'cloudsBuffer', 'uSeaPL', 'uHzCol', 'map_fragment'].filter((k) => src.includes(k)).join(','); } catch { /* 略過 */ }
      console.error('著色器編譯失敗：' + log.slice(0, 300) + where);
      // 只有真的是 Water 海面的著色器失敗才退回原始海面（第 41.11 版：原本任何著色器失敗都會讓海面退回，海浪跟著消失）
      const isWater = /mirrorSampler/.test((gl.getShaderSource(fs) || ''));
      if (isWater && this.world.waterActive) { this.world.failWater('Water 海面的著色器無法在這台裝置上使用，已改用原始海面'); if (this.hud) this.hud.showToast('Water 海面無法使用，已改用原始海面'); }
    };
    this.world.setWeather(this.roster.settings.weather, this.roster.settings.mission === 'D02');
    if (this.renderer) this.world.attachRenderer(this.renderer);
    // 體積雲：在背景準備（要先算大氣查表），好了才切換；失敗就維持一般立體雲
    // 第 45.67 版：體積雲只看「雲」的設定（原本畫質「低」時不建，設定頁看不出來；舊設定在 loadSettings 換算過）
    if (this.settings.clouds !== 'classic' || this.benchPlan) this.ensureVol(forceVol, 250);
    this.post = new PostFX(this.renderer);
    this.gpuCapture = new GpuCapture(this.renderer);
    this.fx = new Effects(this.world.scene);
    this.nukes = [new NukeFX(this.world.scene), new NukeFX(this.world.scene), new NukeFX(this.world.scene)];
    // 核爆的閃光：整個畫面一瞬間全白（爆心在畫面裡時，以爆心為中心最亮）；疊在 HUD 上面（閃光比 HUD 還亮）
    this.view = new GameView(this.world.scene, this.fx);
    this.view.conference.prep = (m) => this.world.prepGround(m);      // 46.52：會議中心的材質和城市建築同一套光照
    // 第 45.03 版：之後才出場的飛機，模型一建立就先在背景編譯著色器（見 Warmup.jitCompile）。體積雲模式先套上地球曲率與機身雲霧（和 adopt、premistWarm 相同）
    this.view.onNewModel = (g) => {
      if (!this.renderer || this.mode !== 'playing') return;
      try {
        const vol = !!(this.vol && this.volOn);
        if (vol) g.traverse((o: any) => { if (!o.material) return; for (const m of Array.isArray(o.material) ? o.material : [o.material]) { setEarthCurve(m, true); if (o.isMesh) applyAircraftMist(m); } });
        if (vol) this.vol!.adopt();      // 45.97：尾焰、音速錐的雲遮擋修補先套上，背景編譯的才是實際會畫的版本（原本先編譯了沒修補的版本，白編一次）
        jitCompile(this.renderer, g, this.world.scene, this.camCtl.camera);
      } catch (e) { console.warn('[jit]', e); }
    };
    this.shadows = new PlanarShadows(this.world.scene); this.shadows.setRenderer(this.renderer);
    this.hud = new CombatHUD(document.getElementById('hud') as HTMLCanvasElement, this.settings);
    this.radio = new Radio(this.settings); this.hud.radio = this.radio; this.radio.audio = this.audio;
    // 第 40.7 版：PULL UP 警告不再打斷無線電。對白一定念完才換下一句；警告音疊在上面播
    this.debug = new DebugPanel(() => this.sim, this.input);
    this.debug.onKillTarget = () => { const s = this.sim; if (s && s.player.target) s.destroy(s.player.target, s.player, 'DEBUG'); };
    this.debug.onAutopilot = () => this.toggleAutopilot();
    this.debug.onMemCensus = () => this.exportMemCensus();
    this.debug.onCamDirector = () => { const ok = this.camDir.open(); if (ok && this.mode === 'paused') this.resume(); return ok; };      // 第 44.93 版：鏡頭導演
    setOnExtraModelLoaded((root) => releaseUploadedImages(this.renderer, root, true));
    this.cloudLight = new CloudLightPanel(() => (this.volOn ? this.vol : null), () => this.atmosphere.weather, (id) => this.atmosphere.setWeather(id as any));
    this.debug.onCloudLight = () => this.cloudLight.toggle();
    this.cloudPerf = new CloudPerfPanel(() => (this.volOn ? this.vol : null), this.gpuCapture);      // 第 44.10 版（使用者指定）：雲的效能面板（F9）
    this.debug.onCloudPerf = () => this.cloudPerf.toggle();
    this.fxViewer = new FxViewer(() => this.sim, (k) => { this.debug.timeScale = k; });      // 第 44.27 版：特效瀏覽器
    this.debug.onFxViewer = () => this.fxViewer.toggle();
    this.debug.onUncapFps = () => (this.uncapFps = !this.uncapFps);
    // 第 43.02 版：除錯面板「觀看 Cerberus 動畫」。第 43.05 版：不限戰鬥中——
    //   正在第一關（劇情模式）裡 → 直接跳過去（暫停中就先繼續）；其他情況（選單、結算、第二關、劇情模式關閉）→ 用目前的編成以第一關劇情模式出擊，馬上跳過去
    // 第 43.09 版：除錯面板「觀看 ANZU 動畫」：正在第二關 → 直接跳到 ANZU 第一次解除迷彩；其他情況 → 用目前的編成以第二關出擊，馬上跳過去
    this.debug.onAnzuCut = () => {
      const s = this.sim;
      if (s && s.s2 && !s.result && (this.mode === 'playing' || this.mode === 'paused')) { if (this.mode === 'paused') this.resume(); if (s.s2.debugAnzuCut()) return true; }
      const st = this.roster.settings as any, keep = { mission: st.mission, d02Search: st.d02Search };
      st.mission = 'D02'; st.d02Search = false;
      try { this.launch(false); } finally { st.mission = keep.mission; st.d02Search = keep.d02Search; }
      return !!this.sim && !!this.sim.s2 && this.sim.s2.debugAnzuCut();
    };
    this.debug.onCerbCut = () => {
      const s = this.sim;
      const inD01 = !!s && !s.result && (this.mode === 'playing' || this.mode === 'paused') && !s.s2 && !s.freeFlight && !!s.story.story;
      if (inD01) { if (this.mode === 'paused') this.resume(); if ((s!.story as any).debugCerbCut?.()) return true; }      // Cerberus 已經全滅、或演出正在播：重新出擊再看
      const st = this.roster.settings as any, keep = { mission: st.mission, story: st.story };
      st.mission = 'D01'; st.story = true;
      try { this.launch(false); } finally { st.mission = keep.mission; st.story = keep.story; }
      return !!this.sim && !!(this.sim.story as any).debugCerbCut?.();
    };
    this.applySettings();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('fullscreenchange', () => this.resize());
    // 第 41.60 版：手機（尤其摺疊機展開／闔上、旋轉、網址列收合）畫面大小改變時，不一定有 resize 事件，或事件發生時量到的還是舊的大小，
    //   HUD 就會偏移、畫面比例也不對。多聽幾種事件，主迴圈也每幀比對一次實際大小（見 checkSize）
    window.addEventListener('orientationchange', () => this.resize());
    try { window.visualViewport && window.visualViewport.addEventListener('resize', () => this.resize()); } catch { /* 不支援 */ }
    (window as any).__assetStats = ASSET_STATS; (window as any).__assetBuf = assetBuf;      // 第 42.13 版：資源檔本機快取命中／重新下載的次數（除錯用）

    const unlock = () => { this.audio.start(); this.music.unlock(); };
    window.addEventListener('pointerdown', unlock); window.addEventListener('keydown', unlock); window.addEventListener('touchend', unlock); window.addEventListener('click', unlock);
    window.addEventListener('keydown', (e) => { if (e.code === 'F2') { e.preventDefault(); this.openTuning(); } });
    window.addEventListener('keydown', (e) => { if (e.code === 'F10') { e.preventDefault(); this.exportStalls(); } });
    // 第 45.00 版：?perf=1 開始逐幀紀錄（F9 匯出並重新開始）；?autorun=D02&min=10 自動測試
    try {
      const q = new URLSearchParams(location.search);
      if (q.get('perf') === '1') { FRAMELOG.start({ manual: true }); window.addEventListener('keydown', (e) => { if (e.code === 'F9') { e.preventDefault(); FRAMELOG.download('manual'); FRAMELOG.start({ manual: true }); } }); }
      const ar = q.get('autorun'); if (ar === 'D01' || ar === 'D02') this.autorun = { mission: ar, min: Math.max(1, +(q.get('min') || 10)), t0: 0, state: 'wait', resT: -1, runs: 0 };
    } catch { /* 忽略 */ }      // 第 44.81 版：任何畫面按 F10 下載卡頓記錄
    this.input.onPadChange = (connected) => {
      const hp = this.input.haptics, ds = /dualsense|054c/i.test(this.input.padId);
      this.hud.showToast(connected ? (ds && hp.hidSupported && !hp.connected ? '手把已連接｜到「手把測試」按「連接 DualSense」才有震動與扳機阻力' : '手把已連接') : '手把已中斷連線');
      if (!connected && this.mode === 'playing') this.pause();      // 手把拔除時自動暫停，重連後可繼續
      if (this.screens.current === 'menu') this.screens.show('menu');
    };
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.mode === 'playing') this.pause(); });
    requestAnimationFrame(this.loop);
    this.boot();
  }

  // ------------------------------------------------------------------ GameApi
  // ---- 鏡頭光暈（第 41 版）
  private flare = new LensFlare();
  private _fn = new THREE.Vector3(); private _fc = new THREE.Color(); private _fp = new THREE.Vector3();
  private drawFlare(cam: THREE.PerspectiveCamera, dt: number) {
    if (!this.settings.lensFlare) { this.flare.level = 0; return; }
    // 45.97（第一關高 G 首轉頓 42 ms：拉起時太陽第一次進畫面，鏡頭光暈與量太陽雲量的著色器現場編譯）：出擊預熱那一格（黑幕蓋著）用極弱的強度畫一次
    if (this.fxWarmGo && this.fxWarm === 2) {
      this._fn.set(0, 0, 0.5);
      const vis = this.volOn && this.vol ? this.vol.cloudAt(0, 0, 0.016) : null;
      this.flare.level = 0.01; this.flare.render(this.renderer, cam, this._fn, 0.01, this._fc.setHex(this.world.sunTint), vis, 0.016); this.flare.level = 0;
      return;
    }
    const sd = this.world.sunDir, ndc = this._fn;
    let k = this.flare.onScreen(cam, sd, ndc) * this.world.flareLevel;
    if (k > 0.002) {
      // 被山擋住：沿著太陽的方向往外找，有地形比這條線高就算擋住（最高的山約 2,600 公尺，超過就不用再找）
      const p = this._fp, c = cam.position;
      for (let t = 120; t < 60000 && sd.y > 0.001; t *= 1.35) {
        p.copy(c).addScaledVector(sd, t);
        if (p.y > 3200) break;
        if (terrainHeight(p.x, p.z) > p.y) { k = 0; break; }
      }
      // 被自己的飛機擋住（機後視角時機身常常剛好在太陽前面）
      const sim = this.sim;
      if (k > 0 && sim && this.mode !== 'menu' && sim.player.alive) {
        const m = this.view.models.get(sim.player.id);
        if (m && m.group.visible) {
          p.copy(sim.player.pos).sub(c); const d = p.length();
          if (d > 1) { const ang = Math.acos(Math.min(1, p.dot(sd) / d)), size = Math.atan(sim.player.def.scale * 5 / d); k *= clamp((ang - size * 0.35) / (size * 0.9), 0, 1); }
        }
      }
      // 第 42.12 版（審查）：被其他飛機、Stingray 的機身擋住：沿太陽方向的射線碰到它們的球就算擋住（Stingray 用機身與兩翼的命中判定球；現形、不透明時才擋）
      if (k > 0 && sim && this.mode !== 'menu') {
        const hit = (ctr: THREE.Vector3, r: number) => { p.subVectors(ctr, c); const t = p.dot(sd); if (t <= 0) return false; return p.lengthSq() - t * t < r * r; };
        for (const a of sim.aircraft) { if (!a.active || a === sim.player || a.hidden) continue; if (hit(a.pos, a.bodyRadius * 1.4)) { k = 0; break; } }
        const s2 = sim.s2;
        if (k > 0 && s2 && s2.cloakK < 0.5 && (s2.revealed || s2.stage === 'search')) for (const h of sim.hitProxies) if (h.active && hit(h.pos, h.radius)) { k = 0; break; }
      }
    }
    const vis = k > 0.002 && this.volOn && this.vol ? this.vol.cloudAt(ndc.x, ndc.y, dt) : null;
    this.flare.render(this.renderer, cam, ndc, k, this._fc.setHex(this.world.sunTint), vis, dt);
  }
  /**
   * 體積雲模式：不進後製管線、最後才單獨畫上去的飛機（見 VolumetricSky.render）。
   * 自機（機後視角時）排第一，其餘取鏡頭前方 4 公里內最近的幾架，敵我都算。更遠的在畫面上只有幾個像素，照原本的畫法。
   */
  private _ov: THREE.Object3D[] = [];
  private _ovD = new Map<THREE.Object3D, number>();
  private volOverlays(cam: THREE.Camera): THREE.Object3D[] {
    if (this._warmOv) return this._warmOv;      // 出擊預熱中（見主迴圈 fxWarm）
    const out = this._ov, sim = this.sim; out.length = 0;
    if (!sim || this.mode === 'menu') return out;
    const pm = sim.player.alive ? this.view.models.get(sim.player.id) : null;
    const cp = cam.position, e = cam.matrixWorld.elements, D = this._ovD; D.clear();
    for (const ac of sim.aircraft) {
      if (!ac.active || ac === sim.player) continue;
      const m = this.view.models.get(ac.id); if (!m || !m.group.visible) continue;
      const dx = ac.pos.x - cp.x, dy = ac.pos.y - cp.y, dz = ac.pos.z - cp.z, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 4000 * 4000 || -(dx * e[8] + dy * e[9] + dz * e[10]) < -30) continue;      // 太遠，或在鏡頭後方
      D.set(m.group, d2); out.push(m.group);
    }
    out.sort((a, b) => D.get(a)! - D.get(b)!);
    if (pm && !sim.cine) out.unshift(pm.group);
    // 第 43.12 版（使用者回報：ANZU 動畫裡機身邊緣在體積雲前面有鋸齒閃動）：雲是四分之一解析度算的，ANZU 跟著場景進後製管線時，
    //   雲的每一格只能決定「算到機身」或「算到遠處」，機身輪廓就變成鋸齒、每幀還會跳。演出時把 ANZU 改成和近處飛機一樣「最後才畫上去」（邊緣有完整的反鋸齒）。
    //   只在演出時這樣做：ANZU 平常會進出雲頂，整架用一個點量雲量不夠準
    const sv = this.view.stingray;
    if (sim.cine && sim.cine.name === 'anzu' && sv.root.visible) out.unshift(sv.root);
    if (out.length > VolumetricSky.MAX_OVERLAYS) out.length = VolumetricSky.MAX_OVERLAYS;
    return out;
  }
  applySettings() {
    if (AircraftRegistry.unlockAll !== !!this.settings.allAircraft) { AircraftRegistry.unlockAll = !!this.settings.allAircraft; this.roster = sanitizeRoster(this.roster); }      // 關掉時，把已經選了敵方機種的我方單位還原
    this.audio.setVolume(this.settings.volume);
    this.music.master = this.settings.volume; this.music.volume = this.settings.musicVolume ?? 0.6;
    this.audio.flightVol = this.settings.flightVolume; this.audio.sfxVol = this.settings.sfxVolume; this.audio.gunVol = this.settings.gunVolume ?? 1.6; this.audio.voiceVol = this.settings.voiceVolume;
    this.camCtl.shakeEnabled = this.settings.cameraShake;
    if (this.settings.cloudForce && this.vol && !this.vol.failed) this.volDisabled = '';
    if (this.vol) { this.vol.setForce(!!this.settings.cloudForce); this.vol.setHalf(!!this.settings.cloudHalf); this.vol.dbg.value = this.settings.cloudDbg ?? 0; }
    if (this.vol) this.vol.setAA(this.settings.aa === 'fxaa' ? 'fxaa' : 'taa', this.settings.aaSharp ?? 0.5);
    if (this.vol) { this.vol.setQuality(this.settings.cloudQuality || 'high'); this.vol.setPerf(this.settings.cloudRes ?? 0.75, this.settings.cloudShadowEvery ?? 2); }
    // 進雲時的白霧：開關＋濃度。濃度 0.5 = 第 40.7 版的效果（近處的雲減半）；1 = 照雲實際的濃度（幾乎全白）
    const wa = this.settings.cloudWhiteout ? clamp(this.settings.cloudWhiteoutAmount ?? 0.5, 0, 1) : 0;
    if (this.world) this.world.whiteout = Math.min(1, wa * 2);
    if (this.vol) this.vol.nearFadeCut.value = CLOUD_V2 ? 0 : 1 - wa;      // 47.06：雲型 v2（?cloudview=1）照導演 12-17「鏡頭附近的雲…不要淡出」一律照實際濃度畫；一般遊戲（舊雲）維持 47.05（1 − 白霧濃度）
    if (this.world) this.world.setSeaMode(this.settings.sea === 'legacy' ? 'legacy' : 'water');
  }
  /** 啟動時的載入畫面：頭像與所有音效都先下載、解碼完成，才讓玩家進入選單 */
  private boot() {
    if (CLOUD_VIEW) { this.startCloudView(); return; }      // 體積雲預覽器：不載入機體、音效、語音，不做出擊預熱，不出擊
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;inset:0;z-index:50;background:#070d14;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;color:#dfe9f2;font:16px/1.5 "Saira","Noto Sans TC",system-ui,sans-serif';
    el.setAttribute('role', 'status');
    const title = document.createElement('div'); title.textContent = 'AZURE REQUIEM'; title.style.cssText = 'font-size:34px;font-weight:700;letter-spacing:0.12em';
    const msg = document.createElement('div'); msg.style.cssText = 'white-space:pre-line;text-align:center';
    const bar = document.createElement('div'); bar.style.cssText = 'width:min(420px,70vw);height:6px;background:#1c2b3a;border-radius:3px;overflow:hidden';
    const fill = document.createElement('div'); fill.style.cssText = 'height:100%;width:0;background:#f7c948;transition:width .15s;position:relative;overflow:hidden'; bar.appendChild(fill);
    { // 45.96：進度條上流動的光帶（合成器動畫：主執行緒忙著時照樣會動，表示還在工作；進度本身仍照實際完成的量）
      const st = document.createElement('style'); st.textContent = '@keyframes azrBootShine{from{transform:translateX(-100%)}to{transform:translateX(400%)}}'; el.appendChild(st);
      const sh = document.createElement('div'); sh.style.cssText = 'position:absolute;top:0;left:0;height:100%;width:25%;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.75),transparent);animation:azrBootShine 1.1s linear infinite;will-change:transform'; fill.appendChild(sh);
    }
    el.append(title, msg, bar); document.body.appendChild(el);
    void preloadTitleImages();      // 第 43.39 版：標題畫面的圖和其他資源一起先下載、解碼
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', '資源載入');
    let displayed = 0;
    const tracks = [
      { label: '機體', weight: 38, progress: 0 }, { label: '頭像', weight: 12, progress: 0 },
      { label: '音效', weight: 12, progress: 0 }, { label: '語音', weight: 12, progress: 0 },
      { label: '標題音樂', weight: 12, progress: 0 },
      { label: "著色器", weight: 14, progress: 0 },
    ];
    // 45.96：要做出擊預熱時，資源載入只佔進度條前 40%，預熱佔後 60%（原本資源先跑到 100%，預熱再從 0 開始，看起來像倒退）
    let warmK = 1; try { if (this.bootWarmNeeded()) warmK = 0.4; } catch { /* 還沒有繪製器：照原本 */ }
    const show = () => {
      if (!el.isConnected) return;
      const percent = Math.floor(warmK * tracks.reduce((sum, task) => sum + task.weight * task.progress, 0));
      displayed = Math.max(displayed, percent);
      fill.style.width = `${displayed}%`;
      bar.setAttribute('aria-valuenow', String(displayed));
      msg.textContent = displayed >= 100 * warmK ? (warmK < 1 ? '準備出擊預熱' : '準備完成') : '正在載入 ' +
        tracks.filter(task => task.progress < 1).map(task => task.label).join('、');
    };
    const run = (index: number, start: (report: (done: number, total: number) => void) => Promise<unknown>) => {
      const track = tracks[index];
      return start((done, total) => {
        track.progress = Math.max(track.progress, total > 0 ? Math.min(0.98, done / total) : 0);
        show();
      }).catch(() => undefined).then(() => { track.progress = 1; show(); });
    };
    show();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => { timeout = setTimeout(resolve, 18000); });
    // 46.70（選機畫面的 F-14 偶爾變成沒有塗裝的備用外形）：機體模型不受 18 秒的期限限制，一定等它讀完（失敗會自己重讀）才開標題畫面
    let aircraftModels: Promise<unknown> = Promise.resolve();
    void Promise.race([Promise.all([
      run(0, async report => { const p = preloadModels(report); aircraftModels = p.catch(() => undefined); await p; if (D02_ENABLED) await loadExtraModels(); }), run(1, report => this.radio.preload(report)),
      run(2, report => this.audio.preload(report)), run(3, report => this.radio.preloadVoices(report)),
      run(4, () => this.music.preload()),
    ]), deadline]).then(async () => {
      clearTimeout(timeout);
      if (tracks[0].progress < 1) msg.textContent = '正在載入機體模型';
      await aircraftModels;
      tracks[5].progress = 0.12;
      show();
      msg.textContent = '正在準備機體、場景與特效著色器';
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (this.renderer) {
        const extra = new THREE.Group();
        for (const id of ['stingray', 'uav']) {
          const instance = gltfInstance(id);
          if (instance) extra.add(instance);
        }
        await warmContent(this.renderer, this.world.scene, this.fx, extra, () => {
          tracks[5].progress = 0.75;
          show();
          msg.textContent = '正在上傳貼圖與驗證繪製';
        }).catch(error => console.warn('Shader loading warm-up failed', error));
      }
      tracks[5].progress = 1;
      show();
      // 第 45.10 版（使用者指定）：出擊要用的著色器在打開遊戲的讀取畫面就編好（見 bootWarmSortie）
      await this.bootWarmSortie(el, msg, (pct) => { const v = 40 + pct * 0.6; displayed = Math.max(displayed, v); fill.style.width = `${displayed}%`; bar.setAttribute('aria-valuenow', String(Math.floor(displayed))); }).catch((e) => { console.warn('[boot warm]', e); });
      // 46.15（ROG 逐幀紀錄：第三關出擊那一幀卡 1.2 秒，1.0 秒是當場建 61 萬棟建築的碰撞／繪圖索引）：電腦版停在選單時就在背景分段建好（手機版照舊出擊時建：省記憶體）
      const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
      if (!coarse && !this.bgIndex) this.bgIndex = perfRun('bg.prefetchStruct', () => Promise.all([prefetchD03Struct(), loadD03Outer()])).then(() => prebuildBuildingIndex()).then(() => { traceMark('bg.buildingIndex', 'end'); console.info('[perf] 建築索引背景建好', Math.round(performance.now()), 'ms'); });
      if (displayed < 100) msg.textContent = "部分媒體仍在載入，正在開啟標題畫面";
      await preloadTitleImages(4000);
      requestAnimationFrame(() => {
        this.screens.show('menu');
        el.remove();
        if (this.benchPlan) {
          if (this.benchPlan.fs && !document.fullscreenElement && document.fullscreenEnabled) {      // 45.96：原本是全螢幕 → 點一下回到全螢幕再開始
            const g = document.createElement('button'); g.className = 'bench-go'; g.type = 'button'; g.textContent = '點一下開始效能測試（回到全螢幕）';
            g.onclick = async () => { g.remove(); try { await document.documentElement.requestFullscreen(); } catch { /* 瀏覽器拒絕：照樣開始 */ } void this.startBench(); };
            document.body.appendChild(g); g.focus();
          } else void this.startBench();
          return;
        }
        this.music.play(7);
        if (D02_ENABLED) void loadExtraModels();
      });
    });
  }
  /**
   * 第 45.10 版（使用者指定：著色器應該在打開遊戲時就編譯，不是按下出擊才編）：
   *   網頁拿不到編好的著色器、也不能寫進遊戲資料夾（WebGL 沒有提供），但 Chrome 會把編過的著色器存在自己的快取裡
   *   （著色器內容或顯示卡、驅動改了才重編）。所以在啟動的讀取畫面裡，照實際的流程在背後「出擊」一次第一關、一次第二關
   *   （同樣的預熱、同樣的繪製管線），編好就退回來；之後真正出擊時，用到的著色器都已經在這個分頁裡、也在 Chrome 的快取裡。
   *   同一個版本、同一張顯示卡、同樣的畫質與雲的設定只做一次（記在 localStorage）；換版本或換硬體才再做。自動測試（?autorun）照做。
   */
  private bootWarming = false;
  /** 47.18：開機預熱正在等第三關外圈（進度條、文字用） */
  private warmCoreWait = false;
  /** 46.15：背景建建築索引（見 bootWarm 結尾） */
  bgIndex: Promise<void> | null = null;
  private bootWarmKey() { return [VERSION + (/[?&](cloudpack=[01])/.exec(location.search)?.[1] || ''), gpuSignature(this.renderer), this.settings.quality, this.settings.clouds, (this.settings as any).cloudQuality, (this.settings as any).sea].join('|'); }
  /** 這次開機要不要做出擊預熱（同版本、同顯示卡、同設定做過就不用） */
  private bootWarmNeeded() {
    if (!this.renderer) return false;
    let prev = ''; try { prev = localStorage.getItem('azr.bootWarm') || ''; } catch { /* 無痕模式 */ }
    return prev !== this.bootWarmKey();
  }
  private async bootWarmSortie(el: HTMLElement, msg: HTMLElement, setBar?: (pct: number) => void) {
    if (!this.renderer || !this.bootWarmNeeded()) return;
    const key = this.bootWarmKey();
    const z0 = el.style.zIndex; el.style.zIndex = '2147483600';      // 蓋在出擊的黑畫面、讀取畫面之上
    const saved = JSON.stringify(this.roster), t0 = performance.now();
    this.bootWarming = true; this.music.setPaused(true); try { void this.audio.ctx?.suspend(); } catch { /* 沒有音效 */ }
    const wait = (ok: () => boolean, ms: number) => new Promise<boolean>((res) => { const s0 = performance.now(); const f = () => { if (ok()) res(true); else if (performance.now() - s0 > ms) res(false); else requestAnimationFrame(f); }; f(); });
    // 45.96（使用者：停在「正在預先編譯出擊用的著色器 1/2」不知道進度）：進度條照實際完成的量走，不是時間動畫。
    //   每一關分三段：建場景（出擊開始到開始預熱）5%、著色器編譯 80%（已編好／已建立的著色器數，用 KHR_parallel_shader_compile 查，不會卡住）、
    //   實際繪製管線畫的預熱格 15%（已畫／總格數）。沒有該擴充功能時編譯那段只能用「預熱是否結束」判斷
    const gl = this.renderer.getContext(), info = (this.renderer as any).info;
    const khr = !!this.renderer.extensions.get('KHR_parallel_shader_compile');
    const doneSet = new WeakSet<object>();
    let shown = 0, raf = 0;
    // 46.83（導演：第三關也要在開機時編好）：電腦版加第三關 A（淡水河口保衛戰，d03Mission）。B（地圖預覽、無敵人）是同一張地圖少了敵機，著色器是 A 的子集。
    //   手機版不加：第三關要載入幾十萬棟建築的資料，手機記憶體吃緊（同 46.15 背景建索引只在電腦版做），手機照舊在出擊黑幕內預熱
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const missions = [...(D02_ENABLED ? ['D01', 'D02'] : ['D01']), ...(coarse ? [] : ['D03'])];
    let allOk = true;
    // 47.21：建築資料檔（31 MB）趁第一關在背景編譯、主執行緒空著的時候先抓好，第三關出擊那一格不用同步讀檔
    let d03Pre: Promise<void> | null = null;
    const fails0 = WARM_FAILS.n;
    let mi = 0, p0 = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const progs: any[] = info.programs || [];
      let total = 0, done = 0;
      for (let k = p0; k < progs.length; k++) {
        const pr = progs[k]; if (!pr || !pr.program) continue; total++;
        if (doneSet.has(pr)) { done++; continue; }
        if (khr && gl.getProgramParameter(pr.program, 0x91B1)) { doneSet.add(pr); done++; }
      }
      const started = this.compilingSortie !== null || this.fxWarmGo;
      if (!d03Pre && done > 0 && missions.includes('D03')) d03Pre = prefetchD03Struct();
      let f = started ? 0.05 : 0;
      if (this.fxWarmGo || (this.compilingSortie === null && this.mode === 'playing' && !this.launchPending)) f = 0.85;
      else if (this.warmCoreWait) f = 0.05 + 0.3 * this.world.d03CoreProgress();      // 47.18：等第三關外圈
      else if (started && total > 0) f = missions[mi] === 'D03' ? 0.35 + 0.5 * (khr ? done / total : 0) : 0.05 + 0.8 * (khr ? done / total : 0);
      if (this.fxWarmGo && this.fxWarmN > 0) f = 0.85 + 0.15 * (this.fxWarmN - this.fxWarm) / this.fxWarmN;
      const pct = Math.min(100, (mi + Math.min(1, f)) / missions.length * 100);
      if (pct > shown) shown = pct;
      setBar?.(shown);
      msg.textContent = `第一次啟動這個版本：正在預先編譯出擊用的著色器（第 ${mi + 1}／${missions.length} 關` +
        (this.warmCoreWait ? `，讀取第三關外圈（地形、內陸水面、岸壁）${Math.floor(this.world.d03CoreProgress() * 100)}%` : started && total > 0 ? `，著色器 ${khr ? done : '?'}／${total}` : '') + `，${Math.floor(shown)}%，之後出擊就不用再等）` +
        '\n編譯時請保持這個視窗在前景（被蓋住或切走會讓顯示卡卡住）' +
        (this.warmDrawSoon && this.fxWarm > 0 ? '\n正在第一次實際繪製畫面，可能停住幾秒，屬正常' : '');
    };
    try {
      this.fxWarmGo = false; setBar?.(0); tick();
      for (let i = 0; i < missions.length; i++) {
        const m = missions[i];
        mi = i; p0 = (info.programs || []).length; this.fxWarmGo = false;      // 上一關留下的 true 不能算進這一關
        if (m === 'D03') { await (d03Pre || prefetchD03Struct()); await prebuildBuildingIndex(40); }      // 47.21：61 萬棟的索引分段建（原本在出擊那一格一口氣建完；內容相同：外圈資料這時同樣還沒讀）
        const st = this.roster.settings as any; st.mission = m; if (m === 'D02') st.d02Search = false; if (m === 'D03') st.d03Mission = true;
        this.roster.waves = m === 'D02' ? mission2Waves() : defaultRoster().waves;
        this.launch(false);
        const ok = await wait(() => this.mode === 'playing' && !this.loadShown && !this.launchPending && !this.waitingModels && this.compilingSortie === null && this.fxWarm === 0 || !!gpuFailure(this.renderer), 900000);      // 第三關要先載入大量資料：放寬。46.90【提案】：第一、二關也放寬到 900 秒——顯示卡快取是空的時，第一關的預熱繪製實測要 200 秒以上（RTX 4080 筆電），180 秒逾時就不算完成、下次開啟整段重跑（「第一次開新版卡住」的原因之一）
        await wait(() => false, 300);      // 再多畫幾格（淡入中的近處繪製）
        this.endMission(); this.screens.hide();
        if (gpuFailure(this.renderer)) { console.warn('[boot warm] 顯示卡失敗', gpuFailure(this.renderer), m); allOk = false; this.showGpuDead(); break; }      // 47.11
        if (!ok) { console.warn('[boot warm] 逾時', m); allOk = false; break; }
      }
      cancelAnimationFrame(raf); setBar?.(100);
      // 逾時中斷、途中有失敗都不算完成：下次開啟再編。同一個版本連續失敗 2 次就照樣記下（不讓玩家每次開都重跑）
      const failed = WARM_FAILS.n - fails0;
      if (allOk) { try { const n = failed ? (Number(localStorage.getItem('azr.bootWarmFail:' + key)) || 0) + 1 : 0; if (failed) localStorage.setItem('azr.bootWarmFail:' + key, String(n)); else localStorage.removeItem('azr.bootWarmFail:' + key); if (!failed || n >= 2) localStorage.setItem('azr.bootWarm', key); } catch { /* 無法儲存 */ } }
      if (failed) console.warn('[boot warm] 途中有失敗', failed);
      console.info('[boot warm] 完成', Math.round(performance.now() - t0), 'ms');
    } finally {
      cancelAnimationFrame(raf);
      this.roster = JSON.parse(saved);
      this.bootWarming = false; this.music.setPaused(false); try { void this.audio.ctx?.resume(); } catch { /* 沒有音效 */ }
      el.style.zIndex = z0;
    }
  }
  click() { this.audio.start(); this.audio.play('click'); }
  // ================================================================= 第 45.67 版：效能測試（說明見 core/Bench.ts）
  /** 設定頁按「開始測試」：記下來、重新載入（乾淨的記憶體，而且一般立體雲的玩家也要先建好體積雲才能測） */
  get volAvailable() { return !!this.vol && !this.vol.failed; }
  /** 體積雲：建立並在背景準備（要先算大氣查表），好了才切換；失敗就維持一般立體雲。開機時建，或一般立體雲的玩家按效能測試時才建 */
  /**
   * 體積雲預覽器（導演 12-17）：開機直接進入，只建體積雲（遊戲同一個 VolumetricSky）、天空、陽光、核爆；不載入機體與關卡。
   *   時刻固定 13:00、晴天（晴天樣貌照遊戲輪換）；鏡頭是空拍機（FreeCamera）。畫面上的資訊與按鍵見 debug/CloudView.ts
   */
  cloudView = false; private cloudAdopted = false;
  /** 預覽器：雲的著色器在背景平行編譯完（CloudView 顯示進度）才開始畫雲；先畫的話第一格要當場編譯，整個頁面停住沒有反應 */
  cloudVolGo = false;
  cloudViewDead = false;
  /** 47.11：預編時顯示卡被瀏覽器重啟（或單次編譯等超過 10 分鐘）：不再畫（恢復後 three 會把所有大著色器重編，又卡又可能再被殺），畫面說明請重新整理 */
  gpuDead = false;
  showGpuDead() {
    if (this.gpuDead) return;
    this.gpuDead = true;
    const why = gpuFailure(this.renderer);
    const box = document.createElement('div');
    box.id = 'azr-gpu-dead';
    box.setAttribute('role', 'alert');
    box.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.92);color:#fff;font:16px/1.7 system-ui,sans-serif;text-align:center;padding:24px;white-space:pre-line';
    box.textContent = (why === 'timeout'
      ? '著色器編譯超過 10 分鐘沒有完成，畫面無法繼續。'
      : '顯示卡被瀏覽器重新啟動了（瀏覽器判定顯示卡卡太久），畫面無法繼續。') +
      '\n請重新整理頁面（已經編好的部分會保留，下次會比較快）。若一直發生，請截這個畫面。';
    document.body.appendChild(box);
  }
  private startCloudView() {
    this.cloudView = true;
    this.settings.clouds = 'volumetric';
    this.ensureVol(true, 0);
    const air = this.atmosphere; air.reset('clear'); air.startClock(13, 1e7);
    this.roster.settings.weather = 'clear';
    this.world.setWeather('clear', false);
    if (this.renderer) this.world.attachRenderer(this.renderer);
    if (this.vol) this.vol.setWeather('clear', this.world.sunDir, false);
    this.world.transitionWeather(air.weatherFrom, air.weather, 1, air.displayHour, air.solarMix);
    this.fx.humidity = 0.8;
    this.screens.hide();
    this.mode = 'cloud'; this.input.preventKeys = true;
    installCloudView(this);
  }
  /** 預覽器裡在指定位置引爆核彈（同遊戲的核爆演出） */
  cloudNuke(pos: THREE.Vector3) {
    let n = this.nukes.find((x) => !x.active); if (!n) n = this.nukes.reduce((a, b) => (a.born < b.born ? a : b));
    n.detonate(pos); n.born = ++this.nukeBorn; (n as any).heard = false;
  }
  private ensureVol(force = false, delay = 0) {
    if (this.vol || !this.renderer) return;
    this.vol = new VolumetricSky(this.renderer, this.world.scene, this.camCtl.camera);
    this.vol.setForce(!!this.settings.cloudForce); this.vol.setHalf(!!this.settings.cloudHalf);
    this.vol.setQuality(this.settings.cloudQuality || 'high');
    this.vol.setPerf(this.settings.cloudRes ?? 0.75, this.settings.cloudShadowEvery ?? 2);
    this.vol.setAA(this.settings.aa === 'fxaa' ? 'fxaa' : 'taa', this.settings.aaSharp ?? 0.5);
    if (this.w && this.h) this.vol.setSize(this.w, this.h);
    this.vol.setWeather(this.roster.settings.weather, this.world.sunDir, this.roster.settings.mission === 'D02'); this.world.volTop = ((this.vol as any)?.weather?.topFt || 0) * 0.3048;
    const volumetric = this.vol;
    window.setTimeout(() => {
      void volumetric.init(force || !!this.settings.cloudForce).then(() => {
        if (volumetric.failed) { this.volDisabled = volumetric.failed; console.warn(volumetric.failed); }
        // 45.97（開機時驅動第一次畫雲卡 16 秒）：體積雲一準備好就在背景平行編譯（不等出擊預熱），讓顯示卡驅動有最多的時間在背景編好
        else if (this.bootWarmNeeded() && !this.cloudView && !/[?&]earlyvol=0/.test(location.search)) void volumetric.compileAsync();      // 預覽器自己照實際狀態預編（CloudView）
      });
    }, delay);
  }
  requestBench(back: string, mode: BenchMode = 'quick') {
    // 46.84（導演：效能測試要保持原本的全螢幕狀態）：原本（45.67～46.83）記下要測、location.reload() 重新載入，
    //   重新載入時瀏覽器一定會結束全螢幕（45.96 只補了「點一下回全螢幕」）。改成不重新載入、在原頁直接開始：
    //   ・任務中不能測（按鈕本來就停用）；保險起見若還有任務就先結束、釋放
    //   ・原本靠重載做的準備照樣做：這次測試期間的設定只改記憶體（雲最高、地形與效果高，不存檔，結束時照存檔還原）；
    //     一般立體雲的玩家沒有體積雲 → 現在建（startBench 會等它準備好，最多 60 秒）
    //   ・全螢幕狀態完全不動：本來全螢幕就保持全螢幕，本來不是也不會進入
    if (this.bench || this.bootWarming) return;
    if (this.sim) this.endMission();
    this.benchPlan = { back, mode, fs: !!document.fullscreenElement };
    setTier(this.settings, 'max'); this.settings.cloudQuality = 'high'; this.settings.quality = 'high';
    this.ensureVol();
    this.screens.hide();
    void this.startBench();
  }
  private async startBench() {
    const wait = (ok: () => boolean, ms: number) => new Promise<boolean>((res) => { const s0 = performance.now(); const f = () => { if (ok()) res(true); else if (performance.now() - s0 > ms) res(false); else requestAnimationFrame(f); }; f(); });
    const el = document.createElement('div'); el.className = 'bench-hud'; el.setAttribute('role', 'status');
    document.body.appendChild(el);
    const mode: BenchMode = this.benchPlan?.mode === 'full' ? 'full' : 'quick', M = BENCH_MODE[mode];
    const B = this.bench = { t0: 0, stage: -1, stages: [...M.stages], stageT0: 0, ivs: [], cpus: [], gpuOn: false, results: [], el, lastT: 0,
      mode, measure: M.measure, measuring: false, prevT: 0, bucketT0: 0, gSum: 0, gN: 0, fr: { t: [], dt: [], cpu: [] }, bk: { t: [], gpu: [] }, marks: [],
      pres: { sup: 'unsupported', recs: [] }, po: null, raf: [], hw: { sup: 'none', recs: [] }, hwTimer: 0, focusN: 0, focusY: 0 } as NonNullable<typeof this.bench>;
    el.innerHTML = '<b>效能測試</b><span>準備中：載入第三關…</span>';
    await wait(() => !!this.vol && (this.vol.ready || !!this.vol.failed), 60000);
    if (!this.vol || this.vol.failed) B.stages = [{ id: 'low', tier: 'low', scale: 1, label: '雲：低' }, { id: 'low85', tier: 'low', scale: 0.85, label: '雲：低＋解析度 85%' }, { id: 'low70', tier: 'low', scale: 0.7, label: '雲：低＋解析度 70%' }];
    this.applySettings();
    const saved = JSON.stringify(this.roster), wasFree = this.freeFlight;
    const st = this.roster.settings as any; st.mission = 'D03'; st.d03Mission = false;
    this.roster.waves = [];
    this.launch(true);
    await wait(() => !this.launchPending && !this.waitingModels, 30000);      // 出擊真正開始（launchNow 讀完編成）後才放回玩家的編成
    this.roster = JSON.parse(saved);
    const ok = await wait(() => this.bench !== B || (this.mode === 'playing' && !this.loadShown && !this.launchPending && this.compilingSortie === null && this.fxWarm === 0), 240000);
    if (this.bench !== B) { this.freeFlight = wasFree; return; }
    this.freeFlight = wasFree;
    if (!ok) { this.endBench('第三關載入逾時，已中止'); return; }
    B.gpuOn = !!this.gpuCapture.supported; this.gpuCapture.live = B.gpuOn;
    B.t0 = performance.now(); B.lastT = 0; B.prevT = 0; B.bucketT0 = B.t0;
    this.gpuCapture.takeLive();
    // 第 45.68 版：CPU 壓力（Chrome 125 以上的 Compute Pressure API；瀏覽器讀不到溫度，這是 Chrome 回報的等級）
    try {
      const PO = (window as any).PressureObserver;
      if (PO) {
        B.po = new PO((recs: any[]) => { console.info('[bench] CPU 壓力', recs.map((r) => r.state).join(',')); if (this.bench !== B) return; for (const r of recs) B.pres.recs.push({ t: Math.max(0, ((r.time ?? performance.now()) - B.t0) / 1000), s: r.state }); });
        B.pres.sup = 'ok';
        Promise.resolve(B.po.observe('cpu', { sampleInterval: 1000 })).then(() => console.info('[bench] CPU 壓力：開始觀察', 'hasFocus=' + document.hasFocus()), (e: unknown) => { B.pres.sup = 'error'; console.warn('[bench] CPU 壓力：無法觀察', e); });
      }
    } catch (e) { B.pres.sup = 'error'; console.warn('[bench] CPU 壓力', e); }
    // 第 45.68 版：GPU 溫度、使用率、時脈、功耗。只有用 local_server.bat 開遊戲（local_server.py 提供 /__hw，讀 nvidia-smi）才有
    try {
      if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
        const poll = async () => {
          if (this.bench !== B) return;
          try {
            const j = await (await fetch('/__hw', { cache: 'no-store' })).json();
            if (this.bench !== B || !j || !j.ok) return;
            B.hw.sup = 'ok'; B.hw.name = j.name;
            B.hw.recs.push({ t: Math.round((performance.now() - B.t0)) / 1000, temp: j.temp, util: j.util, clock: j.clock, power: j.power });
          } catch { /* 一般的 http.server 沒有 /__hw */ }
        };
        B.hwTimer = window.setInterval(poll, 2000);
      }
    } catch { /* 忽略 */ }
  }
  /** 第 45.68 版：每一幀畫完後（loop 呼叫）記下幀間隔與這一幀主執行緒的工作時間；每 0.5 秒取一次 GPU 時間 */
  private benchRecord(tms: number, cpu: number) {
    const B = this.bench; if (!B || !B.t0 || tms < B.t0) return;
    // 暖機的前 3 秒不記錄：剛載入完，著色器還在編譯，會有幾幀數百毫秒（本來就不計入數據，畫進圖表只會把縱軸拉得很大）
    if (tms - B.t0 < 3000) { B.prevT = tms; B.bucketT0 = tms; this.gpuCapture.takeLive(); return; }
    if (B.prevT) { B.fr.t.push(Math.round((tms - B.t0)) / 1000); B.fr.dt.push(Math.round((tms - B.prevT) * 100) / 100); B.fr.cpu.push(Math.round(cpu * 100) / 100); if (B.measuring && B.lastT) B.cpus.push(cpu); }
    B.prevT = tms;
    if (tms - B.bucketT0 >= 500) this.benchFlush(tms);
  }
  /** GPU 時間：從上一格到現在的平均（每幀所有繪製步驟加總）；量測中的格子也算進這一段的平均 */
  private benchFlush(tms: number) {
    const B = this.bench!; if (!B.t0) return;
    const L = this.gpuCapture.takeLive();
    const g = B.gpuOn && L.n ? Object.values(L.ms).reduce((a, b) => a + b, 0) : null;
    B.bk.t.push(Math.round(((B.bucketT0 + tms) / 2 - B.t0)) / 1000); B.bk.gpu.push(g === null ? null : Math.round(g * 100) / 100);
    if (B.measuring && g !== null) { B.gSum += g * L.n; B.gN += L.n; }
    B.bucketT0 = tms;
    B.focusN++; if (document.hasFocus()) B.focusY++;
  }
  /** 每幀：把玩家的飛機放在路線上；換段、記錄幀間隔 */
  private benchTick(tms: number) {
    const B = this.bench!, sim = this.sim;
    if (!B.t0 || !sim || this.mode !== 'playing') return;
    const R = BENCH_ROUTE, T = (tms - B.t0) / 1000;
    const per = BENCH_SETTLE_SEC + B.measure;
    const idx = T < BENCH_WARM_SEC ? -1 : Math.floor((T - BENCH_WARM_SEC) / per);
    if (idx !== B.stage) {
      if (B.stage >= 0) { this.benchFinishStage(); const mk = B.marks[B.marks.length - 1]; if (mk) mk.t1 = Math.round(T * 1000) / 1000; }
      if (idx >= B.stages.length) { this.endBench(); return; }
      B.stage = idx;
      if (idx >= 0) {
        const sg = B.stages[idx]; setTier(this.settings, sg.tier); this.benchScale = sg.scale; this.applySettings(); B.ivs = []; B.cpus = []; B.lastT = 0; B.gSum = 0; B.gN = 0;
        const s0 = BENCH_WARM_SEC + idx * per; B.marks.push({ label: sg.label, t0: s0, tm: s0 + BENCH_SETTLE_SEC, t1: s0 + per });
      }
    }
    const local = idx < 0 ? T - BENCH_WARM_SEC : T - BENCH_WARM_SEC - idx * per - BENCH_SETTLE_SEC;      // 暖機從起點前 5 公里飛到起點；每一段在起點前 4 秒的地方開始
    const dx = R.to[0] - R.from[0], dz = R.to[1] - R.from[1], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L;
    const s0 = L - R.len + local * R.speed;      // 沿著航線的距離（從關渡算起）
    const p = sim.player, stt = p.state;
    stt.pos.set(R.from[0] + ux * s0, R.alt, R.from[1] + uz * s0);
    stt.vel.set(ux * R.speed, 0, uz * R.speed); stt.speed = R.speed;
    stt.quat.setFromUnitVectors(this._bnF.set(0, 0, -1), this._bnD.set(ux, 0, uz));
    stt.fwd.set(ux, 0, uz); stt.up.set(0, 1, 0); stt.right.crossVectors(stt.fwd, stt.up).normalize();
    this.cheats.freezePlayer = true; this.cheats.noDamage = true;
    // 記錄：這一段的量測時間內（穩定 4 秒之後）
    const meas = idx >= 0 && local >= 0;
    if (meas) { if (B.lastT) B.ivs.push(tms - B.lastT); else { this.benchFlush(tms); B.measuring = true; } B.lastT = tms; }
    const tot = BENCH_WARM_SEC + B.stages.length * per;
    const left = Math.max(0, Math.ceil(tot - T));
    const what = idx < 0 ? '暖機（讓顯示卡進入長時間遊玩的穩定狀態）' : `${idx + 1}／${B.stages.length}　${B.stages[idx].label}${meas ? '' : '（穩定中）'}`;
    const txt = `<b>效能測試</b><span>${what}</span><span class="num">約 ${left} 秒</span><i>按 Esc 或手把 Options 可中止</i>`;
    if (B.el.innerHTML !== txt) B.el.innerHTML = txt;
  }
  private _bnF = new THREE.Vector3(); private _bnD = new THREE.Vector3();
  private benchFinishStage() {
    const B = this.bench!; const sg = B.stages[B.stage];
    this.benchFlush(performance.now()); B.measuring = false;
    const gpu = B.gpuOn && B.gN > 30 ? B.gSum / B.gN : null;
    const stt = summarize(B.ivs, gpu, B.cpus);
    B.results.push({ ...sg, ...stt, pass: stagePass(stt) });
    // 主要三段都不通過：加測解析度 85%、70%（雲維持中；完整測試本來就會測）
    if (B.mode === 'quick' && B.stages.length === BENCH_MAIN.length && B.stage === BENCH_MAIN.length - 1 && !B.results.some((r) => r.pass)) B.stages.push(...BENCH_EXTRA);
  }
  /** 結束測試（中止時 reason 不是空的）：還原設定、回到設定頁 */
  private endBench(reason = '') {
    const B = this.bench; if (!B) return;
    this.bench = null; this.benchScale = null;
    this.gpuCapture.live = false;
    try { B.po?.disconnect(); } catch { /* 忽略 */ }
    if (B.hwTimer) clearInterval(B.hwTimer);
    B.pres.focus = B.focusN ? Math.round(B.focusY / B.focusN * 100) / 100 : undefined;
    B.el.remove();
    this.cheats.freezePlayer = false; this.cheats.noDamage = false;
    Object.assign(this.settings, loadSettings());      // 測試只改了記憶體裡的設定：照存檔還原
    this.applySettings();
    let res: BenchResult | null = null;
    if (!reason && B.results.length) {
      res = { at: Date.now(), version: VERSION, gpu: this.gpuName, size: `${Math.round(this.w * this.prMax)}×${Math.round(this.h * this.prMax)}`, stages: B.results, rec: recommend(B.results), gpuTimer: B.gpuOn };
      saveBench(res);
    }
    let rep: BenchReport | null = null;
    if (res) {
      const nav = navigator as any;
      const br = (nav.userAgentData?.brands as { brand: string; version: string }[] | undefined)?.find((b) => !/Not.?A.?Brand|Chromium/i.test(b.brand));
      const browser = br ? `${br.brand} ${br.version}` : (navigator.userAgent.match(/(Edg|Chrome|Firefox|Version)\/(\d+)/)?.slice(1).join(' ') ?? '');
      rep = { v: 1, at: res.at, version: VERSION, mode: B.mode, gpu: this.gpuName, size: res.size, view: `${this.w}×${this.h}`, dpr: Math.round(devicePixelRatio * 100) / 100,
        hz: (() => { const a = B.raf.filter((d) => d > 2 && d < 40).sort((x, y) => x - y); return a.length > 100 ? Math.round(1000 / a[a.length >> 1]) : 0; })(), cores: navigator.hardwareConcurrency || 0, browser, gpuTimer: B.gpuOn, warm: BENCH_WARM_SEC, marks: B.marks,
        stages: B.results, rec: res.rec, frames: B.fr, buckets: B.bk, pressure: B.pres, hw: B.hw };
      saveReport(rep);
    }
    if (this.sim) this.endMission();
    this.music.play(7);
    const back = this.benchPlan ? this.benchPlan.back : 'menu';
    this.benchPlan = null;      // 46.84：不重新載入了，測完要清掉（否則下次啟動流程以外的地方會以為還在測）
    this.screens.benchDone(reason, res, back, rep);
  }

  /** 第 45.67 版：3D 繪製解析度 = 螢幕像素（最多 1 倍 CSS 像素）× 設定的比例。只在值變了時重設大小（雲的時間重建會重來一次） */
  private applyRenderScale() {
    const want = this.prMax * clamp(this.benchScale ?? this.settings.renderScale ?? 1, 0.5, 1);
    if (Math.abs(want - this.pr) < 1e-4) return;
    this.pr = want; this.renderer.setPixelRatio(want); this.renderer.setSize(this.w, this.h, false); this.post.setSize(this.w, this.h); if (this.vol) this.vol.setSize(this.w, this.h);
  }
  /** 參數面板套用後：讓飛行中的 AI 重新套用群組倍率 */
  onTuningApplied() { applySkin(); if (this.sim) for (const a of this.sim.aircraft) if (a.ai) a.ai.applyGroup(); }
  /** F2：隨時開啟參數調整（戰鬥中會先暫停） */
  openTuning() {
    if (this.screens.current === 'tuning') return;
    if (this.screens.current === 'resupply') return;      // 第 42.6 版：補給畫面不開參數頁（從參數頁返回會回到暫停選單，補給不會結束，玩家卡在場外）
    const cur = this.screens.current;
    if (this.mode === 'paused' && (cur === 'settings' || cur === 'cheats')) { this.screens.show('tuning', cur); return; }      // 從設定頁／作弊頁按 F2：返回時回到那一頁
    if (this.mode === 'playing') { this.pause(); this.screens.show('tuning', 'pause'); }
    else if (this.mode === 'paused') this.screens.show('tuning', 'pause');
    else if (this.mode === 'menu') this.screens.show('tuning', this.screens.current === 'preflight' ? 'preflight' : 'menu');
  }

  /** 自由飛行（第 41.6 版）：只有玩家自己（編成裡 Joker 1 的機種與兵裝），沒有僚機、敵機與敵方防空；我方艦艇照常航行 */
  atmosphere = new AtmosphereCycle();
  freeFlight = false;
  /** 開始出擊：依目前編成實際生成機體、兵裝與 AI。free = 自由飛行；不給 = 沿用上一次（重新出擊） */
  /**
   * 第 44.35 版（使用者回報：按下出擊會卡一陣子，讀取畫面還沒出來、也不能操作）：出擊的準備（建世界、模型、雲、第一格的著色器編譯）
   *   全部在同一個 JS 工作裡做完，瀏覽器在那之前畫不出讀取畫面。改成：先蓋上黑幕＋讀取圈，等畫面真的畫出來（兩格）再開始準備
   */
  private launchPending = false;
  /**
   * 第 44.36 版：遲到的著色器編譯偵測。出擊預熱結束後，遊戲中只要有著色器是第一次編譯（three.js 的程式數量增加），
   *   就記下來：window.__lateCompiles（遊戲時間、材質種類、識別字串開頭、那一格花了幾毫秒），主控台也印出 [late-compile]
   */
  private progBase = -1; private lateT0 = 0;
  private lateCompileCheck(real: number) {
    const progs: any[] = (this.renderer as any)?.info?.programs || [];
    // 45.70：淡入（introT ≥ 0）那 3 秒也算「讀取結束之後」。原本要等淡入結束才開始記，淡入期間第一次編譯的著色器都漏掉了
    const ready = (this.mode === 'playing' || this.mode === 'paused') && this.fxWarm === 0 && this.compilingSortie === null;
    if (!ready) { this.progBase = -1; return; }
    if (this.progBase < 0) { this.progBase = progs.length; this.lateT0 = performance.now(); return; }
    if (progs.length > this.progBase) {
      const W = window as any; W.__lateCompiles = W.__lateCompiles || [];
      for (let i = this.progBase; i < progs.length; i++) {
        const p = progs[i], rec: any = { t: +(this.sim?.time ?? 0).toFixed(2), intro: +this.introT.toFixed(2), name: p.name, key: String(p.cacheKey || '').slice(0, 160), frameMs: Math.round(real * 1000) };
        // 第 45.01 版：和同名、已經編譯過的著色器比較參數，記下差在哪幾項（找出是哪一種繪製情境沒有預熱到）
        try {
          const mine = String(p.cacheKey || '').split(','); let best: string[] | null = null, bestD = 1e9;
          for (let j = 0; j < this.progBase; j++) { const q = progs[j]; if (q.name !== p.name) continue; const k = String(q.cacheKey || '').split(','); if (k.length !== mine.length) continue; let d = 0; for (let m = 0; m < k.length; m++) if (k[m] !== mine[m]) d++; if (d < bestD) { bestD = d; best = k; } }
          if (best) rec.diff = mine.map((v, m) => v !== best![m] ? `${m}:${String(best![m]).slice(0, 24)}→${String(v).slice(0, 24)}` : '').filter(Boolean).slice(0, 12);
          else {
            // 第 45.02 版：長度不同（多了或少了某個修補）時，改比「字詞集合」：記下新的多了什麼、少了什麼（和最接近的同名著色器比）
            const ms = new Set(mine); let bestS: string[] | null = null, bestN = 1e9;
            for (let j = 0; j < this.progBase; j++) { const q = progs[j]; if (q.name !== p.name) continue; const k = new Set(String(q.cacheKey || '').split(',')); let n = 0; for (const t of ms) if (!k.has(t)) n++; for (const t of k) if (!ms.has(t)) n++; if (n < bestN) { bestN = n; const add: string[] = [], rem: string[] = []; for (const t of ms) if (!k.has(t)) add.push('+' + t.slice(0, 40)); for (const t of k) if (!ms.has(t)) rem.push('-' + t.slice(0, 40)); bestS = [...add.slice(0, 6), ...rem.slice(0, 6)]; } }
            rec.diff = bestS || ['（沒有同名的著色器）'];
          }
          rec.rt = (() => { const t = this.renderer.getRenderTarget(); return t ? 'RT' : 'screen'; })();
          // 哪個物件用到這個著色器（物件名稱、往上三層的名稱、材質種類）
          const props = (this.renderer as any).properties, users: string[] = [];
          const roots = new Map<any, string>();
          try { const mv: Map<number, any> = (this.view as any).models; for (const [id, m] of mv) { const ac = this.sim?.aircraft.find((a: any) => a.id === id); roots.set(m.group, (ac ? `${ac.def.id}/${ac.faction}/${ac.loadout?.paint || '-'}/${ac.callsign || ''}` : 'ac#' + id) + (m.group.userData.fromPool ? '/POOL' : '')); } } catch { /* 略過 */ }
          const scs = new Set<any>([this.world.scene, ...((W.__azrScenes as Set<any>) || [])]);
          for (const sc of scs) sc.traverse((o: any) => {
            if (users.length >= 4 || !o.material) return;
            const ms = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of ms) { const pp = props.get(m); if (pp && (pp.currentProgram === p || (pp.programs && [...pp.programs.values()].includes(p)))) { const path: string[] = []; let q = o, who = ''; for (let k = 0; q; k++, q = q.parent) { if (k < 5) path.push(q.name || q.type); if (roots.has(q)) { who = roots.get(q)!; break; } } if (who) path.push('[' + who + ']'); if (!rec.src && m.isShaderMaterial) { const fs = String(m.fragmentShader || ''), i = fs.indexOf('void main'); rec.src = (m.name || '') + ' fs@' + fs.length + ': ' + fs.slice(Math.max(0, i), i + 140).replace(/\s+/g, ' ') + ' || vs: ' + String(m.vertexShader || '').slice(0, 100).replace(/\s+/g, ' '); }
                users.push((WARM_SEEN.has(m) ? '[warmed]' : '[NEW]') + (m.userData?.aircraftMist ? '[mist]' : '') + m.type + (m.name ? '(' + m.name + ')' : '') + (m.uniforms ? '[u:' + Object.keys(m.uniforms).slice(0, 8).join('/') + ']' : '') + ' ' + path.join('<') + (o.visible ? '' : ' (hidden)')); break; } }
          });
          rec.users = users; rec.vol = !!(this.vol && this.volOn);
        } catch { /* 略過 */ }
        FRAMELOG.mark('late-compile ' + p.name + (rec.diff ? ' ' + rec.diff.join(' ') : '') + (rec.users?.length ? ' | ' + rec.users.join(' ; ') : ''), this.sim?.time ?? 0);
        W.__lateCompiles.push(rec); console.warn('[late-compile]', rec); STALL.tag('compile ' + p.name);
      }
      this.progBase = progs.length;
    } else if (progs.length < this.progBase) this.progBase = progs.length;
  }
  /**
   * 第 45.01 版（實測證據：使用者實機第二關約 88～90 秒各卡 1.25 秒，遲到編譯偵測器記到 FA-18 的 Material.006、material_0；
   *   本機重現同一類：機體材質在 42 秒第一次「套上機身雲霧」才編譯，98 秒畫進離屏緩衝〔倒影等〕時又編譯一次）：
   *   機身雲霧（aircraftMist）是飛機第一次靠近鏡頭（體積雲模式）或玩家進雲（一般立體雲模式）時才套到材質上，
   *   套上去之後是另一份著色器，預熱時沒有它。同一機型的模型共用材質，所以套一次之後整個機型都是套上的狀態——
   *   這裡在預熱前就先套好（體積雲模式：這一關每一種機型；一般立體雲模式：只有玩家的機型，和原本會套到的範圍一樣），畫面結果不變
   */
  private premistWarm(sortie: Sim) {
    try {
      const patch = (g: THREE.Object3D | undefined | null) => g?.traverse((o: any) => { if (!o.isMesh) return; for (const m of Array.isArray(o.material) ? o.material : [o.material]) applyAircraftMist(m); });
      const vol = !!(this.vol && this.volOn);
      const pl = sortie.player, plKey = pl.def.id + '|' + (pl.loadout.paint || '');
      for (const [id, m] of this.view.models) { const ac = sortie.aircraft.find((a) => a.id === id); if (vol || ac === pl) patch(m.group); }
      if (this._warmGrp) for (const g of this._warmGrp.children) if (vol || (g.userData.warmKey === plKey)) patch(g);
      for (const g of this._warmFuture) if (vol || (g.userData.warmKey === plKey)) patch(g);
      if (vol) for (const g of this._warmPool) patch(g);
      if (vol) patch(this.view.stingray.root);      // 47.21：第二關的 ANZU：原本第一次靠近鏡頭才套雲霧，三種材質在一格裡現場重編（ROG 實測 2.4 秒）
      // 第 45.02 版：預熱用的機體是在 adopt() 之後才放進場景的，預先編譯時還沒套上地球曲率等體積雲模式的設定 → 再套一次
      if (vol) this.vol!.adopt();
    } catch (e) { warmFail('[premist]', e); }
  }
  launch(free?: boolean) {
    if (this.launchPending) return;      // 讀取畫面等待中：重複按出擊不再排一次
    if (!this.loadShown) {
      this.launchPending = true;
      this.fadeEl.style.transition = 'none'; this.fadeEl.style.opacity = '1';
      this.setLoading(true);
      // 第 44.35 版（使用者指定）：編成的音樂在讀取畫面出來時就停（0.4 秒淡出，淡完才開始準備；準備時主執行緒會卡住，音量來不及再更新）
      this.music.play(0, 1, 0.4);
      const t0 = performance.now();
      const go = () => { if (performance.now() - t0 < 450) { requestAnimationFrame(go); return; } this.launchPending = false; this.launchNow(free); };
      requestAnimationFrame(() => requestAnimationFrame(go));
      return;
    }
    this.launchNow(free);
  }
  private launchNow(free?: boolean) {
    // 第 44.07 版（使用者指定）：這一關會用到的模型（第二關的 ANZU、無人機、RAVEN 1）一定在出擊前載完：還沒好就黑畫面等它載完再出擊
    if (this.roster.settings.mission === 'D02' && ['stingray', 'uav', 'sf37'].some((k) => extraModelState(k) !== 'ok' && extraModelState(k) !== 'fail')) {
      this.fadeEl.style.transition = 'none'; this.fadeEl.style.opacity = '1';
      this.waitingModels = true; this.setLoading(true);
      void loadExtraModels().then(() => { this.waitingModels = false; this.launchNow(free); });
      return;
    }
    if (this.range) this.leaveRange(false);
    if (free !== undefined) this.freeFlight = free;
    this.roster = sanitizeRoster(this.roster);
    const r = JSON.parse(JSON.stringify(this.roster));
    if (this.freeFlight) { r.waves = []; r.settings.story = false; r.settings.freeFlight = true; }      // 自由飛行：沒有敵機，僚機照編成跟著（第 41.9 版）
    // 第 45.25 版：第三關目前只有地圖（地形、港口、船艦、防空、建築），沒有任務：沒有敵機、沒有劇情；天氣與時刻用出擊固定值（MISSION_ENV.D03），時間照常走
    if (r.settings.mission === 'D03') { r.waves = []; r.settings.story = !!(r.settings as any).d03Mission && !this.freeFlight; }      // 第 45.29 版：任務版（淡水河口保衛戰）由關卡導演控制，沒有波次
    // 第 45.11 版（使用者指定）：正常關卡的出擊天氣與時刻固定（第一關 晴朗 08:45、第二關 陰雨 13:21），遊戲時間是現實的 6 倍；
    //   自由飛行照編成選的天氣，時間停止
    // 第 45.45 版（導演指定）：第三關連自由飛行也固定 晴朗 17:20（自由飛行時間照舊停止）；其他關卡的自由飛行照編成選的天氣
    // 45.97（使用者指定）：每一關（包括自由飛行）都用固定的天氣、時刻與時間推進（data/roster.ts 的 MISSION_ENV），自由飛行時間也會走
    const fixedEnv = MISSION_ENV[this.freeFlight ? (r.settings.mission || 'D01') : missionKey(r.settings)] || null;
    if (fixedEnv) r.settings.weather = fixedEnv.weather;
    this.sim = perfRun('launch.sim', () => new Sim(r));
    this.beamHitAt = -Infinity;
    this.sparkHits.clear();
    this.atmosphere.reset(r.settings.weather);
    if (fixedEnv) this.atmosphere.startClock(fixedEnv.hour, fixedEnv.secPerHour(fixedEnv.hour), fixedEnv.secPerHour);
    perfRun('launch.world.setWeather', () => this.world.setWeather(r.settings.weather, r.settings.mission === 'D02'));
    if (this.renderer) this.world.attachRenderer(this.renderer);
    if (this.vol) this.vol.setWeather(r.settings.weather, this.world.sunDir, r.settings.mission === 'D02'); this.world.volTop = ((this.vol as any)?.weather?.topFt || 0) * 0.3048;
    if (fixedEnv) { const air = this.atmosphere; this.world.transitionWeather(air.weatherFrom, air.weather, 1, air.displayHour, air.solarMix); }      // 第一格就是那個時刻的光線
    this.fx.humidity = ({ clear: 0.8, cloudy: 1, dusk: 0.8, storm: 1.25 } as Record<string, number>)[r.settings.weather] ?? 1;      // 空氣濕度：影響翼尖與機翼上方的凝結水氣
    this.cheats.freezePlayer = false;
    this.cheats.freeCam = false;      // 第 41.17 版：空拍機模式是暫停選單的功能，出擊時一律關閉
    this.sim.cheats = this.cheats; this.sim.applyPlayerPerf();
    this.shadows.clear(); this.clearNuke();
    perfRun('launch.view.begin', () => this.view.begin(this.sim!));
    this.cloudsAtLaunch = this.settings.clouds;
    this.syncVol();      // 第 43.39 版：標題畫面不再畫 3D，體積雲要不要開在這裡先決定（原本是標題畫面背後每幀決定的）
    if (this.vol && this.volOn) this.vol.adopt();      // 第 41.27 版：先套上體積雲模式的設定（地球曲率），預熱編譯的才是實際會用到的著色器
    // 第 43.15 版（使用者：不管畫面怎麼切、怎麼炸特效，都不應該出現「第一次出現時卡一下」）：
    //   之後的波次（含 Cerberus 的專屬塗裝）、第二關的無人機與 RAVEN 1 都是出場那一刻才建模型，出擊時的預熱沒有它們：
    //   第一次出現（例如 Cerberus 動畫一開場）要現場上傳貼圖、編譯近處直接畫上去的版本，就卡一下。
    //   現在出擊時先把編成裡每一種「機種＋塗裝」各建一份放進場景（隱藏），和其他東西一起預熱，淡入結束後移除
    if (this._warmGrp) { this._warmGrp.removeFromParent(); this._warmGrp = null; }
    {
      const grp = new THREE.Group(); grp.name = 'warm-future';
      const have = new Set<string>();
      // 第 45.01 版（實測證據：遲到編譯偵測器在出擊後 42 秒抓到玩家自己的機體〔LUMEN 1〕第一次畫出來，三種材質現場編譯；
      //   使用者實機在 88～90 秒各卡 1.2 秒，也是機體材質）：原本把「出擊時已經在場上的飛機」跳過不預熱，
      //   但它們的模型要到第一次更新才建立，預熱時根本不在場景裡（玩家自己的機體在開場動畫、座艙視角時也是隱藏的）。改成全部照實際陣營與塗裝各建一份
      const want: [any, string, ('ally' | 'enemy')?][] = [];
      for (const ac of this.sim.aircraft) want.push([ac.def, ac.loadout.paint || '', ac.faction]);
      const nInit = want.length, plasmaKeys = new Set<string>();
      for (const w of r.waves || []) for (const u of w.units || []) { try { const d0 = AircraftRegistry.get(u.aircraft); want.push([d0, u.paint || '']); if (u.pilot === 'TYRANT' || (d0 as any).stealth) plasmaKeys.add(d0.id + '|' + (u.paint || '')); } catch { /* 略過 */ } }
      if (r.settings.mission === 'D02') { want.push([UAV_DEF, ''], [RAVEN_DEF, '', 'ally']); }      // 第 45.01 版：RAVEN 1 是我方（原本用敵方塗裝預熱）
      want.push([UAV_DEF, '', 'ally']);      // 第 44.38 版：特殊兵裝放出的友軍無人機（SERAPH、ORBIT…）
      this._warmFuture = [];
      want.forEach(([def, paint, fac], wi) => { if (wi < nInit) return; const pg = this.view.poolFuture(def, fac || 'enemy', paint, plasmaKeys.has(def.id + '|' + (paint || ''))); if (pg) { pg.userData.warmKey = def.id + '|' + (paint || ''); this._warmFuture.push(pg); } });      // 45.97：之後才出場的機型，出場時直接用這一架（見 GameView.poolFuture）
      for (const [def, paint, fac] of want) {
        const k = def.id + '|' + paint + '|' + (fac || 'enemy'); if (have.has(k)) continue; have.add(k);
        try { const m = buildAircraftModel(def, fac || 'enemy', paint || undefined); m.group.userData.warmKey = def.id + '|' + (paint || ''); m.group.visible = false; m.group.position.copy(this.sim.player.pos); grp.add(m.group); this.view.warmExtras(m.group, def); } catch { /* 沒有模型：略過 */ }      // 第 44.38 版：也掛音速錐、電漿殼
      }
      // 第 44.36 版（使用者回報：第一發飛彈卡了半秒）：飛彈的模型、尾焰（加色錐形）、噴口光暈是發射那一刻才建，著色器沒預熱過。
      //   出擊時建兩份放進預熱（一份遠、一份近），和機體一起在鏡頭前畫一次
      for (let i = 0; i < 2; i++) { try { const mm = this.view.buildMissileMesh(false); mm.visible = false; mm.position.copy(this.sim.player.pos); grp.add(mm); } catch { /* 略過 */ } }
      if (grp.children.length) { this.world.scene.add(grp); this._warmGrp = grp; }
    }
    // 第 44.47 版（使用者：無人機放出時卡兩秒，要在讀取時就上傳完）：第二關整場會放出的無人機模型全部先建好，預熱時每一架都實際畫一次
    this._warmPool = [];
    if (r.settings.mission === 'D02') {
      const U = S2CFG.uav, n = U.phase1 + U.waves.reduce((a, b) => a + b, 0) + U.phase3 + U.phase4;
      this._warmPool = this.view.fillPool(UAV_DEF, 'enemy', n);
    }
    const sortie = this.sim;
    this.compilingSortie = sortie;
    this.setLoading(true);      // 第 44.08 版：當下就蓋上（等兩格再開始預熱，讀取畫面一定先畫出來）
    void new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      // 45.62：第三關先等鏡頭附近的建築、高架橋、樹全部建好（主迴圈的 world.update 在讀取畫面裡照常跑），預熱才畫得到它們
      .then(() => { traceMark('sortie.waitD03', 'start'); if (this.sim !== sortie) return undefined;
        // 47.18（ROG 冷開逐幀紀錄）：開機預熱的第三關原本 30 秒就逾時，外圈還在讀、建，預熱照樣開始；外圈之後才加進場景，落在預熱繪製裡就一格同步編十幾個著色器（實測 24 秒），
        //   落在預熱之後就是 20 秒的同步建置。開機預熱改成等外圈這一批讀好、分段建好、編好（d03CorePending；不等衛星航照），進度條照實際完成的量走
        if (this.bootWarming) { this.warmCoreWait = true; SLICE.ms = 40; const t0 = performance.now(); return waitUntil(() => this.sim !== sortie || !this.world.d03CorePending(), BOOT_D03_WAIT_MS).then(() => { this.warmCoreWait = false; SLICE.ms = 8; console.info('[boot warm] 第三關外圈等待', Math.round(performance.now() - t0), 'ms'); }); }
        return waitUntil(() => this.sim !== sortie || !this.world.d03Pending(), 30000).then(() => undefined); })
      .then(() => { traceMark('sortie.waitD03', 'end'); if (this.sim === sortie) this.premistWarm(sortie); })
      .then(() => { if (this.sim === sortie && this.vol && this.volOn) this.vol.adopt(); })      // 45.96：先套好體積雲模式的材質設定（地球曲率等），平行編譯的就是實際會用的版本
      .then(() => { traceMark('sortie.warmScene+volCompile', 'start'); return this.sim === sortie ? Promise.all([warmScene(this.renderer, this.world.scene, sortie.player.pos), this.vol && this.volOn ? this.vol.compileAsync() : undefined]) : undefined; })
      .then(() => { traceMark('sortie.warmScene+volCompile', 'end'); const why = gpuFailure(this.renderer); if (why && this.sim === sortie) throw new Error('[gpu] ' + why); })
      // 45.70：場景都建好、編譯過之後，才用實際的繪製管線畫那幾格（fxWarm），畫完才釋放原始資料
      // 45.96：體積雲第一次真正畫到它自己的多重輸出目標時，顯示卡驅動還要再編一次（ROG 實測約 12 秒，JS 這邊無法分段）。
      //   先把提示文字畫出來（等兩格），讓玩家知道接下來會停一下，再開始用實際管線畫
      .then(() => { if (this.sim === sortie) this.warmDrawSoon = true; })
      .then(() => new Promise<void>((res) => requestAnimationFrame(() => requestAnimationFrame(() => res()))))
      .then(() => { traceMark('sortie.fxWarm', 'start'); if (this.sim === sortie) this.fxWarmGo = true; })
      .then(() => this.sim === sortie ? waitUntil(() => this.sim !== sortie || this.fxWarm === 0 || !!gpuFailure(this.renderer), 600000) : undefined)
      .then(() => { const why = gpuFailure(this.renderer); if (why && this.sim === sortie) throw new Error('[gpu] ' + why); })
      .then(async () => {
        traceMark('sortie.fxWarm', 'end');
        if (this.sim !== sortie) return;
        releaseUploadedImages(this.renderer, [this.world.scene, ...Object.values(__modelTemplates)], true);      // 第 44.06 版（使用者指定）：黑畫面裡把貼圖全部上傳顯示卡、釋放原圖
        // 第 44.07 版（使用者指定）：頂點資料也一樣——HUD 的機體圖示先算好，再釋放機型原型與地形在記憶體裡的頂點（預熱已經把整個場景畫過一次）
        const defs = new Set<any>();
        for (const a of sortie.aircraft) defs.add(a.def);
        for (const w of sortie.roster.waves || []) for (const u of w.units || []) { try { defs.add(AircraftRegistry.get(u.aircraft)); } catch { /* 略過 */ } }
        if (sortie.roster.settings.mission === 'D02') { defs.add(UAV_DEF); defs.add(RAVEN_DEF); }
        for (const d of defs) { try { prepareMask(d); } catch { /* 略過 */ } await new Promise<void>((r) => requestAnimationFrame(() => r())); if (this.sim !== sortie) return; }      // 47.21：一格算一架，不再一口氣算完
        releaseGeometries(this.world.scene);
        releaseD03GeoData(this.renderer); releaseTextures(this.renderer, shaderOnlyTerrainTextures(this.world as any));      // 第 44.07 版（使用者指定）：只給著色器用的資料貼圖也釋放（天氣相關的不動）
      })
      .then(() => { if (this.sim === sortie) this.audio.prepareSynth(); })      // 第 45.03 版：合成音效也在讀取畫面算好
      // 第 44.43 版（使用者指定）：這一關的劇情語音全部在讀取畫面解碼完（解完才結束讀取畫面）
      .then(() => this.sim === sortie && this.settings.voice && !this.freeFlight && (sortie.roster.settings.mission !== 'D03' || missionKey(sortie.roster.settings) === 'D03M') ? this.radio.prepareMission(sortie.roster.settings.mission === 'D02' ? ['M2-'] : sortie.roster.settings.mission === 'D03' ? ['M3-'] : ['SCN-', 'M1-']) : undefined)
      .catch((err) => { warmFail('[sortie-prepare]', err); if (this.sim === sortie && gpuFailure(this.renderer)) this.showGpuDead(); })
      .finally(() => {
        if (this.sim === sortie) this.fxWarmGo = true;
        if (this.compilingSortie === sortie) this.compilingSortie = null;
      });
    this.radio.reset(); this.passT.clear();
    this.music.cut(); this.music.setPaused(false); this.hud.setObjective('');      // 第 44.35 版：讀取畫面時已經淡出，這裡確定停掉（原本 stop() 會淡出到 Lumen 動畫）
    // 第 41.11 版：出擊時從全黑漸亮，音樂、音效（含飛行聲）也從 0 漸漸開到設定的音量（見主迴圈的 introT）
    {
      const per = VolumetricSky.MAX_OVERLAYS - 1, n = this.sim.aircraft.length + (this._warmGrp ? this._warmGrp.children.length : 0) + this._warmFuture.length + this._warmPool.length + (this.sim.s2 ? 1 : 0);
      this.fxWarmN = Math.max(4, Math.ceil(n / per) + 2);      // 每一格近處直接畫 per 架：架數多時多跑幾格（畫面仍是黑的）
    }
    this.fxWarm = this.fxWarmN; this.fxWarmGo = false; this.warmDrawSoon = false;      // 第 41.28 版：淡入的黑畫面中，在實際的繪製管線裡把每種特效放一次（見主迴圈）
    this.fadeEl.style.transition = 'none'; this.fadeEl.style.opacity = '1'; this.introT = 0; this.audio.setIntro(0); this.music.intro = 0;
    this.endSeq = null; this.hud.clearMissionEnd();
    if (this.testMode) this.sim.firstWaveDelay = 0;
    if (this.demo) this.sim.player.ai = new AIController(this.sim.player, this.sim, 0, true);
    this.audio.setAircraft(this.sim.player.def.modelAsset);
    this.camCtl.reset();
    this.screens.hide();
    this.mode = 'playing';
    this.input.preventKeys = true;
    this.audio.start(); this.audio.resume();
    this.hud.showToast(this.freeFlight ? `FREE FLIGHT  ${this.sim.player.def.displayName.toUpperCase()}` : `${this.sim.player.callsign} ${this.sim.player.pilot}  ${this.sim.player.def.displayName.toUpperCase()}`);
  }
  restart() { this.launch(); }
  // ---- 第 42 版：第二關的補給（飛出戰場）
  resupplySel: { sp1: string | null; sp2: string | null; allowed: string[] } = { sp1: null, sp2: null, allowed: [] };
  private resupplyOpen() {
    const sim = this.sim; if (!sim || !sim.s2 || this.mode !== 'playing') { if (sim) sim.resupply = false; return; }
    if (document.pointerLockElement) document.exitPointerLock();
    if (this.introT >= 0) { this.introT = -1; this.fadeEl.style.opacity = '0'; this.audio.setIntro(1); this.music.intro = 1; }
    const pl = sim.player;
    this.resupplySel = { sp1: pl.loadout.sp1 || null, sp2: pl.loadout.sp2 || null, allowed: pl.def.specialWeaponSlots.allowed.slice() };
    this.mode = 'paused'; this.input.preventKeys = false; this.music.setPaused(true);
    this.radio.setPaused(true);
    this.audio.play('pauseOn');
    const auto = pl.ai?.demo ? pl.ai : null;
    if (auto) {
      const boss = sim.s2;
      const score = (id: string) => {
        const weapon = WEAPONS[id];
        if (!weapon) return -Infinity;
        if (boss.stage === 'boss') {
          if (weapon.kind === 'rail') return 100;
          if (weapon.kind === 'laser') return 90;
        }
        return 25 + Math.min(30, weapon.damage / 15) + Math.min(20, weapon.lockRange / 1000) + weapon.ammo * 0.25;
      };
      const allowed = this.resupplySel.allowed.filter(id => !!WEAPONS[id]).sort((a, b) => score(b) - score(a));
      const slots = pl.def.specialWeaponSlots.slots;
      this.resupplySel.sp1 = slots >= 1 ? allowed[0] ?? null : null;
      this.resupplySel.sp2 = slots >= 2 ? allowed[1] ?? null : null;
    }
    this.screens.show('resupply');
    if (auto) window.setTimeout(() => {
      if (this.sim === sim && sim.resupply && pl.ai === auto && this.screens.current === 'resupply') this.resupplyDone();
    }, 1800);
  }
  resupplyDone() {
    const sim = this.sim; if (!sim || !sim.s2 || this.screens.current !== 'resupply') return;
    sim.s2.resupplyDone(this.resupplySel.sp1, this.resupplySel.sp2);
    this.camCtl.reset();
    this.resume();
    this.hud.showToast('RESUPPLY COMPLETE｜補給完成，返回戰場', 5);
  }
  pause() {
    // 47.13（導演：首開卡在「第 1／3 關 著色器 203/203」，按 Esc 才往下一關）：開機預熱（bootWarmSortie）在背後出擊一次，
    //   中途切走視窗、手把斷線或按 Esc 會把它暫停，而預熱要等 mode === 'playing' 才往下走，就永遠停住。預熱期間不暫停
    if (this.bootWarming) return;
    if (this.bench) { this.endBench('效能測試已中止（按了暫停，或切換到別的視窗）。結果不完整，所以沒有建議'); return; }
    this.audio.crashAudio(false, null as any);      // 第 44.98 版：墜機動畫的循環音一起停（繼續後下一格自動接上）
    if (document.pointerLockElement) document.exitPointerLock();      // 第 41.28 版：空拍機鎖定的滑鼠，暫停時放開（才能點選單）
    if (this.mode !== 'playing') return;
    if (this.endSeq && this.endSeq.fadeAt >= 0) return;      // 第 41.44 版：結尾漸黑的 2.5 秒內不能暫停（暫停選單會被半透明的黑幕蓋住）
    if (this.introT >= 0) { this.introT = -1; this.fadeEl.style.opacity = '0'; this.audio.setIntro(1); this.music.intro = 1; }      // 淡入中暫停：直接結束淡入，暫停選單不會被黑幕蓋住
    this.mode = 'paused'; this.input.preventKeys = false; this.music.setPaused(true);
    this.radio.setPaused(true); this.audio.play('pauseOn');
    this.screens.show('pause');
  }
  openDebugPanel() { this.debug.setVisible(true); }
  /** 第 43.76 版（除錯）：鏡頭追蹤的對象：第二關 ANZU 出現之後（搜索起）；第一關暴君在場時。都沒有就照常 */
  private bossCamTarget(sim: Sim): { pos: THREE.Vector3 } | null {
    const s2 = sim.s2 as any;
    if (s2) return s2.stage === 'search' || s2.stage === 'reveal' || s2.stage === 'boss' || s2.stage === 'end' ? s2 : null;
    return sim.enemies.find((e) => e.active && e.pilot === 'TYRANT') || null;
  }
  resume() {
    if (this.mode !== 'paused') return;
    this.resumeLock = { t: 0.35, gun: true, fire: true, flare: true };
    this.mode = 'playing'; this.input.preventKeys = true; this.music.setPaused(false);
    this.radio.setPaused(!!this.cheats.freeCam || !!this.range);
    this.audio.play('pauseOff');
    this.screens.hide();
  }
  toPreflight() { this.endMission(); this.screens.show('preflight'); }
  toMenu() { this.endMission(); this.screens.show('menu'); }
  // ---- 第 41.56 版：核爆（劇情演出）
  private _nkd = new THREE.Vector3();
  /** 暫停選單的測試：在玩家前方 25 公里、離海面 500 公尺的地方引爆 */
  nukeTest(distanceKm = 25) {
    const sim = this.sim; if (!sim) return;
    const pl = sim.player, f = this._nkd.set(pl.state.fwd.x, 0, pl.state.fwd.z);
    if (f.lengthSq() < 1e-6) f.set(1, 0, 0); f.normalize();
    const distance = clamp(Number.isFinite(distanceKm) ? distanceKm : 25, 1, 60) * 1000;
    const p = new THREE.Vector3(pl.pos.x + f.x * distance, 500, pl.pos.z + f.z * distance);
    // 第 41.72 版：改回在正前方 16 公里引爆（使用者：不用自己去找島）。前方是海面時沒有焦痕（焦痕只畫在地面上）
    p.y = Math.max(500, terrainHeight(p.x, p.z) + 400);
    sim.nuke(p);
    this.resume();
  }
  /** 第 41.57 版：把手機的觸控操作交給空拍機（左搖桿移動、右側滑桿升降、拖曳畫面轉視角、速度鈕） */
  private feedDroneTouch() {
    const t = this.touch;
    if (!(t && t.active && t.drone)) { this.fc.touch = null; return; }
    const ft = this.fc.touch || (this.fc.touch = { x: 0, y: 0, up: 0, lookX: 0, lookY: 0, speedTaps: 0 });
    ft.x = this.input.touch.x; ft.y = this.input.touch.y; ft.up = t.thr;
    ft.lookX += t.lookX; ft.lookY += t.lookY; ft.speedTaps += t.speedTaps; t.lookX = t.lookY = 0; t.speedTaps = 0;
  }
  private emp = 0;
  /** 第 45.20 版：飛彈來襲紅色脈動、爆炸閃光、擊落重要目標的頓格（剩餘的真實秒數） */
  private redPulse = 0; private blastFlash = 0; private hitStopT = 0; private prevInCloud = 0; private cloudPunch = 0;
  private get hsScale() { const t = this.hitStopT; return t <= 0 ? 1 : t > 0.08 ? 0.3 : 0.3 + 0.7 * (1 - t / 0.08); }
  /** 第 41.64 版：體積雲診斷資訊（暫停選單開關）：把目前雲的狀態印在畫面上方，截圖回報用 */
  cloudDiag = false; private diagEl: HTMLDivElement | null = null; private diagT = 0;
  toggleCloudDiag() { this.cloudDiag = !this.cloudDiag; if (!this.cloudDiag && this.diagEl) this.diagEl.style.display = 'none'; this.resume(); }
  private drawCloudDiag(cam: THREE.PerspectiveCamera) {
    if (!this.cloudDiag) return;
    if (++this.diagT % 10) return;
    if (!this.diagEl) { const d = this.diagEl = document.createElement('div'); d.style.cssText = 'position:fixed;left:50%;top:4px;transform:translateX(-50%);z-index:9;font:11px/1.25 monospace;color:#ff0;background:rgba(0,0,0,.55);padding:3px 6px;white-space:pre;pointer-events:none;text-align:left'; document.body.appendChild(d); }
    const v: any = this.vol, d = this.diagEl; d.style.display = '';
    let rm: any = null, cl: any = null; try { rm = v.clouds.cloudsPass.resolveMaterial.uniforms; cl = v.clouds.clouds; } catch { /* 沒有體積雲 */ }
    const cv = this.renderer.domElement, f = (x: any, n = 2) => (typeof x === 'number' ? x.toFixed(n) : String(x));
    d.textContent =
      `v${VERSION} ${this.fc.active ? 'DRONE' : 'FLIGHT'} ${this.camCtl.mode} fps${this.fps | 0}\n` +
      `vol:${this.volOn ? 'ON' : 'OFF'} q:${v ? v.quality : '-'} dis:${this.volDisabled || '-'} force:${this.settings.cloudForce ? 1 : 0} dbg:${this.settings.cloudDbg ?? 0} half:${v && v.half ? 1 : 0}/${this.world.clouds.half ? 1 : 0} set:${this.settings.clouds || '-'}\n` +
      `gpu:${this.gpuName.slice(0, 34)}\n` +
      `win:${this.w}x${this.h} buf:${cv.width}x${cv.height} pr:${f(this.pr)} dpr:${f(window.devicePixelRatio || 1)}\n` +
      `cam y:${cam.position.y | 0} fov:${f(cam.fov, 1)} near:${f(cam.near, 1)} far:${cam.far | 0}\n` +
      (rm ? `up:${f(v.upAlpha.value)} gam:${f(rm.varianceGamma.value)} ta:${f(rm.temporalAlpha.value)} fast:${f(v.fastChange)} nf:${f(v.nearFadeCut.value)}\n` : '') +
      (cl ? `it:${cl.maxIterationCount} min:${cl.minStepSize} psc:${f(cl.perspectiveStepScale, 3)} maxd:${cl.maxRayDistance | 0}\n` : '') +
      `nuke:${this.nuke.active ? f(this.nuke.t, 1) : '-'} hole:${v ? v.nkB.value.x.toFixed(2) : '-'} wx:${this.roster.settings.weather}`;
  }
  /** 第 45.29 版：淡水河口保衛戰——Hastur 的 HUD 干擾、雷射打壞感測器、隧道裡斷訊：借用電磁干擾的 HUD 效果（強度 0～1）；無線電一起受擾 */
  private m3Grade = 0;
  private m3Emp(sim: Sim): number {
    const m = sim.m3;
    if (!m || sim.freeFlight) { this.audio.setDampen(0); if (this.m3Grade > 0) { if (!this.nukeActive && this.post) this.post.setGrade(0); this.m3Grade = 0; } return 0; }
    const e = Math.max(m.fx.hud > sim.time ? 0.32 : 0, m.fx.sensor > sim.time ? 0.12 : 0, m.radioLoss * 0.25);
    if (this.radio) this.radio.emp = Math.max(this.emp, e);
    // 聽覺干擾（引擎、音效變悶）、視覺干擾（整個畫面偏黃）
    const ease = (end: number, dur: number) => end > sim.time ? Math.min(1, (end - sim.time) / 1.2, (dur - (end - sim.time)) / 1.2 + 0.001) : 0;
    this.audio.setDampen(m.deafMuffle * 0.8);      // 45.51：聲音干擾恢復期間聲音先悶、慢慢變清楚
    const vk = ease(m.fx.visual, 10) * 0.55;
    if (!this.nukeActive && this.post && (vk > 0 || this.m3Grade > 0)) { this.post.setGrade(vk, 1.25, 1.05, 0.25); this.m3Grade = vk; }
    return e;
  }
  private clearNuke() {
    for (const n of this.nukes) n.clear(); CLOUD_SH.uNkBurn.value.set(0, 0, 0, 0); CLOUD_SH.uNkBurn2.value.set(0, 0, 0, 0); if (this.post) this.post.setGrade(0);
    this.emp = 0; if (this.hud) { this.hud.emp = 0; this.hud.empGlitch(0); } if (this.radio) this.radio.emp = 0;
    if (this.vol) { this.vol.setNukeHole(null); this.vol.fastChange = 0; if (this.volOn) this.vol.resetHistory(); }      // 第 41.73 版：核爆結束（或出擊）時把雲的歷史畫面清乾淨
    this.world.secondaryClouds?.setNukeHole(null); this.world.secondaryClouds?.setNukeSplit(0);
    this.world.clouds.setNukeHole(null); this.world.clouds.setNukeSplit(0); CLOUD_SH.uCsNk.value.set(0, 0, 0, 0); this.world.setBlastLight(null);
  }
  private nukeSkyTarget = 0;
  /**
   * 45.97：核爆的地面疤痕（彈坑＋焦土）保留到這一關重來：每一格依 NUKE_SCARS（最新的兩個）設定焦土與彈坑；
   *   還在演出中的那顆用它自己的淡入與熔岩、殘火時間，演出結束後熔岩已冷、焦土與坑留著
   */
  private applyNukeScars() {
    const S = NUKE_SCARS, U = CLOUD_SH;
    const slots: [THREE.Vector4, THREE.Vector4, THREE.Vector4][] = [[U.uNkBurn.value, U.uNkEmb.value, U.uNkCr.value], [U.uNkBurn2.value, U.uNkEmb2.value, U.uNkCr2.value]];
    for (let i = 0; i < 2; i++) {
      const [b, e, c] = slots[i], sc = S[i];
      if (!sc) { b.set(0, 0, 0, 0); c.set(0, 0, 0, 0); continue; }
      const nk = this.nukes.find((n) => n.active && Math.abs(n.pos.x - sc.x) < 1 && Math.abs(n.pos.z - sc.z) < 1);
      if (nk && nk.burn.w > 0) { b.copy(nk.burn); e.copy(nk.emb); }
      else if (nk) { b.set(0, 0, 0, 0); }
      else { b.set(sc.x, sc.z, NUKE_BURN_R, 1); e.set(0, (this.sim?.time ?? 0) - sc.born, 0, 0); }
      c.set(sc.x, sc.z, sc.rc, sc.depth);
    }
  }
  private updateNuke(dt: number, cam: THREE.PerspectiveCamera) {
    this.world.tickNightSky(dt, this.nukeActive ? this.nukeSkyTarget : 0);      // 第 45.03 版：核爆時星空減淡、結束後淡入
    // 第 41.88 版：多顆核爆依離鏡頭的距離排序繪製（遠的先畫），避免遠處的蕈狀雲帽蓋在近處的雲柱上
    { const act = this.nukes.filter((n) => n.active).sort((a, b) => b.pos.distanceToSquared(cam.position) - a.pos.distanceToSquared(cam.position)); act.forEach((n, i) => n.setRank(i)); }
    if (!this.nukeActive) return;
    for (const n of this.nukes) if (n.active) { n.humidity = this.fx.humidity; n.cloudBase = this.world.clouds.layerBase || 2700; n.update(dt, cam); }
    if (!this.nukeActive) { this.clearNuke(); return; }
    // 第 41.76 版：好幾顆同時存在時：雲洞、焦痕取最新的兩顆；閃光、發光、電磁干擾取最強的
    const act = this.nukes.filter((n) => n.active).sort((a, b) => b.born - a.born);
    const holes = act.map((n) => n.hole()).filter((h) => !!h) as NonNullable<ReturnType<NukeFX['hole']>>[];
    const h = holes[0] || null, h2 = holes[1] || null;
    if (this.vol) { this.vol.setNukeHole(h, h2); this.vol.fastChange = act.some((n) => n.t < 45) ? 1 : 0; /* 第 41.76 版：只在洞還在擴大時（原本到 76 秒） */ }
    this.world.clouds.setNukeHole(h, h2);
    this.world.secondaryClouds?.setNukeHole(h, h2);
    let near = Infinity; for (const n of act) near = Math.min(near, Math.hypot(n.pos.x - cam.position.x, n.pos.z - cam.position.z));
    this.world.secondaryClouds?.setNukeSplit(Math.max(1, near));
    this.world.clouds.setNukeSplit(Math.max(1, near));      // 第 41.59 版：比爆心近的雲蓋在核爆前面（多顆時以最近的一顆為準）
    if (h) CLOUD_SH.uCsNk.value.set(h.x, h.z, h.R, h.s); else CLOUD_SH.uCsNk.value.set(0, 0, 0, 0);
    const burns = act.filter((n) => n.burn.w > 0);
    if (burns[0]) { CLOUD_SH.uNkBurn.value.copy(burns[0].burn); CLOUD_SH.uNkEmb.value.copy(burns[0].emb); } else CLOUD_SH.uNkBurn.value.set(0, 0, 0, 0);
    if (burns[1]) { CLOUD_SH.uNkBurn2.value.copy(burns[1].burn); CLOUD_SH.uNkEmb2.value.copy(burns[1].emb); } else CLOUD_SH.uNkBurn2.value.set(0, 0, 0, 0);
    this.nukeSkyTarget = act.reduce((m, nk) => Math.max(m, nk.mushroomCover), 0);      // 第 45.12 版（使用者：銀河要跟著蘑菇雲上層消失逐漸淡入）：減淡量直接跟著蘑菇雲還剩多少      // 第 45.06 版（使用者：銀河出來得太早）：核爆期間（直到空中的蘑菇雲完全消失、核爆結束）星空、銀河都保持減淡，結束後才慢慢淡入
    let grade = 0, bestLight = -1, lightNk = act[0];
    const emp = this.sim && !this.fc.active ? this.sim.nukeInterference(this.sim.player) : 0;
    for (const nk of act) {
      const d = this._nkd.subVectors(nk.pos, cam.position), dist = d.length();
      const lightScore = (nk.flash * 2.8 + nk.glow * 0.22) / (1 + dist * dist / 380000000);
      if (lightScore > bestLight) { bestLight = lightScore; lightNk = nk; }
      grade = Math.max(grade, nk.glow * clamp(30000 / Math.max(1, dist), 0.35, 1));
      // 第 41.64 版：電磁干擾。離爆心越近越強（45 公里外沒有）；引爆的頭 3 秒最強，之後逐漸減弱，到演出結束（45 秒）後幾秒內消失

      // 衝擊波通過鏡頭：爆炸聲（光先到、聲音和衝擊波後到）、劇烈震動（每一顆各自一次）
      if (nk.shockPassed && !(nk as any).heard) {
        (nk as any).heard = true;
        const k = clamp(30000 / Math.max(1, dist), 0.25, 1);
        this.audio.playNuke(k);
        if (!this.fc.active && !this.cheats.freezePlayer && !this.cheats.freezeAll) {
          this.camCtl.addShake(1.2 * k); this.input.rumble(1, 1, 1600);
        }
      }
    }
    // 閃光：主光源暫時改成從最亮的那一顆照過來
    this.world.setBlastLight(lightNk.lightPosition, lightNk.flash, lightNk.glow);
    this.post.setGrade(grade);
    if (this.emp < 0.05 && emp > 0.2) this.audio.radioStatic(3.5, Math.min(1, 0.5 + emp));      // 干擾開始：一陣雜訊
    this.emp = emp; this.hud.emp = emp; this.radio.emp = emp;

  }

  private endMission() {
    if (this.range) { this.leaveRange(false); }      // 第 41.45 版：在打靶場裡結束任務：先收掉打靶場
    this.introT = -1; this.audio.setIntro(1); this.music.intro = 1; this.fadeEl.style.opacity = '0';
    this.sim = null; this.view.clear(); this.shadows.clear(); this.clearNuke(); this.mode = 'menu'; this.input.preventKeys = false; this.radio.stop();
    this.music.setPaused(false); this.music.stop(); this.hud.setObjective('');
  }

  /**
   * 自動飛行展示：讓 AI 代為駕駛玩家的機體（暫停畫面或除錯面板開關）。開著的時候重新出擊也會繼續由 AI 飛。
   * 展示中玩家的飛行、開火輸入不作用；切換視角、雷達、暫停照常。
   */
  demo = false;
  private fxWarm = 0;
  /**
   * 45.70（導演回報：45.68 第三關自由飛行，讀取結束、淡入一開始仍卡約 2 秒）：用實際繪製管線畫的那幾格（fxWarm）原本從出擊第一格就開始倒數，
   *   比第三關「等附近建築／高架橋／樹建好」（最多 30 秒）和 warmScene 都早跑完——之後才建好的第三關物件，倒影、前景、體積雲合成等版本的著色器
   *   就沒在讀取畫面編譯到，淡入第一格才現場編譯。現在等 warmScene 之後才開始倒數（見出擊準備流程），倒數完才釋放原始資料、結束讀取
   */
  private fxWarmGo = true;
  private hudWarmZ = '';
  /** 45.96：出擊預熱即將用實際管線畫第一格（開機預熱的進度文字用） */
  private warmDrawSoon = false;
  private compilingSortie: Sim | null = null;
  private _camVel = new THREE.Vector3(); private _camPrev = new THREE.Vector3(); private _camPrevOk = false;
  /** 體積雲可用、沒被停用、設定沒選一般立體雲 → 開體積雲 */
  /** 第 45.67 版：出擊時的雲（體積雲／一般立體雲）。任務中在設定頁改「低」和其他等級之間不立刻切換：切換要重新編譯約 60 個著色器（實測卡 21 秒），等下次出擊 */
  private cloudsAtLaunch: string | null = null;
  private syncVol() {
    const clouds = this.sim && this.cloudsAtLaunch ? this.cloudsAtLaunch : this.settings.clouds;
    const useVol = !!this.vol && this.vol.ready && !this.volDisabled && clouds !== 'classic' && (!this.cloudView || this.cloudVolGo);
    if (useVol !== this.volOn) { this.volOn = useVol; this.world.volumetric = useVol; this.vol!.setActive(useVol); }
  }
  private _fxw = new THREE.Vector3();
  private _fxw2 = new THREE.Vector3();
  private _warmAc: THREE.Object3D[] = [];
  private _warmOv: THREE.Object3D[] | null = null;
  private _warmPool: THREE.Group[] = [];
  /** 第 43.15 版：出擊預熱的總格數（見主迴圈 fxWarm），與「之後才出場」的機體的預熱用模型 */
  private fxWarmN = 4;
  private _warmGrp: THREE.Group | null = null;
  private _warmFuture: THREE.Group[] = [];
  /** 出擊淡入經過的時間（秒）；-1 = 沒有在淡入 */
  private introT = -1;
  setDemo(on: boolean): boolean {
    this.demo = on;
    const s = this.sim; if (!s) return on;
    const pl = s.player;
    if (on && !pl.ai) pl.ai = new AIController(pl, s, 0, true);
    if (!on) s.playerManual = null;
    if (!on && pl.ai) { pl.ai = null; pl.cmdGun = pl.cmdFire = pl.cmdFlare = false; pl.input.highG = false; pl.input.psm = false; }
    if (this.hud) this.hud.showToast(on ? '自動飛行展示：開啟（AI 駕駛中）' : '自動飛行展示：關閉');
    return on;
  }
  toggleAutopilot(): boolean { return this.setDemo(!this.demo); }

  /** 每幀呼叫：實際的視窗大小和目前使用的不一樣（連續兩幀都不同，避開轉場中的瞬間值）就重新配置 */
  private sizeMiss = 0;
  private checkSize() {
    if (window.innerWidth === this.w && window.innerHeight === this.h) { this.sizeMiss = 0; return; }
    if (++this.sizeMiss >= 2) { this.sizeMiss = 0; this.resize(); }
  }
  private resize() {
    const nw = window.innerWidth, nh = window.innerHeight;
    if (!(nw >= 32 && nh >= 32)) return;      // 轉場中偶爾量到 0：略過，等下一次
    this.w = nw; this.h = nh;
    this.renderer.setSize(this.w, this.h, false);
    this.post.setSize(this.w, this.h);
    if (this.vol) this.vol.setSize(this.w, this.h);
    this.hud.resize(this.w, this.h, Math.min(window.devicePixelRatio || 1, 1.5));
  }

  // ------------------------------------------------------------------ 玩家操縱（FlightController）
  private drone = new DroneArsenal();      // 第 41.37 版：空拍機的武器
  // ---- 第 41.45 版：打靶場（暫停選單切換；戰鬥的 Sim 原地保留，切回去繼續）
  range: RangeMode | null = null;
  private battle: Sim | null = null;
  private rangeBank = 0; private rangeYaw = 0;
  get inRange() { return !!this.range; }
  private rangeAim = new THREE.Vector3(0, 0, -1);
  private beamHitAt = -Infinity;
  /** 第 43.35 版（使用者指定）：被震盪束打中的飛機 → 打中的時間；之後 10 秒機身持續冒火花，越來越弱 */
  private sparkHits = new Map<any, number>();
  private _spP = new THREE.Vector3();
  private beamSparks(dt: number) {
    const sim = this.sim; if (!sim || !this.sparkHits.size || dt <= 0) return;
    for (const [a, t0] of this.sparkHits) {
      const age = sim.time - t0;
      if (age >= 10 || !a.active) { this.sparkHits.delete(a); continue; }
      const k = 1 - age / 10, n = 70 * k * k * dt;
      const whole = Math.floor(n) + (Math.random() < n - Math.floor(n) ? 1 : 0);
      for (let i = 0; i < whole; i++) {
        const p = this._spP.copy(a.pos).addScaledVector(a.state.fwd, (Math.random() - 0.5) * a.radius * 1.4).addScaledVector(a.state.right, (Math.random() - 0.5) * a.radius * 1.2);
        this.fx.sparksMoving(p, a.state.vel, 1, 30 + 60 * k, 0.45 + 0.6 * k);
      }
    }
  }
  private _rangeE = new THREE.Euler(); private _rangeQ = new THREE.Quaternion(); private _rangeUp = new THREE.Vector3(); private _rangeP = new THREE.Vector3();
  /** 打靶場的 HUD：標靶旁的「命中」字樣（發光，1.6 秒淡出）與累計命中數 */
  private drawRangeHud(c: CanvasRenderingContext2D, k: number) {
    if (!this.range) return;
    const cam = this.camCtl.camera;
    c.save(); c.textAlign = 'center'; c.textBaseline = 'middle';
    // 第 41.47 版：每個標靶的目標框與距離（ft）；目前兵裝（飛彈類）會鎖定的標靶畫紅框加菱形
    {
      const sim = this.sim!, id = this.drone.id, wdef = (WEAPONS as any)[id];
      const locks = wdef && wdef.kind !== 'rail' && wdef.kind !== 'laser' ? this.drone.pick(sim, sim.player.pos, this.rangeAim, wdef, Math.max(1, wdef.multiLock || 1)) : [];
      const tanH = Math.tan(((cam as THREE.PerspectiveCamera).fov * Math.PI) / 360);
      for (const t of this.range.targets) {
        const d = t.pos.distanceTo(cam.position), p = this._rangeP.copy(t.pos).project(cam);
        if (p.z > 1 || Math.abs(p.x) > 1.05 || Math.abs(p.y) > 1.05) continue;
        const x = (p.x * 0.5 + 0.5) * this.w, y = (-p.y * 0.5 + 0.5) * this.h;
        const half = Math.max(16 * k, Math.min(this.h * 0.45, (t.R / (d * tanH)) * this.h * 0.5));
        const locked = locks.includes(t), col = !t.spawned ? 'rgba(134,255,180,0.35)' : locked ? '#ff6f86' : '#86ffb4';
        c.save(); c.strokeStyle = col; c.lineWidth = (locked ? 2.6 : 1.8) * k; c.shadowColor = col; c.shadowBlur = 6 * k;
        c.strokeRect(x - half, y - half, half * 2, half * 2);
        if (locked) { const r = half * 0.72; c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath(); c.stroke(); }
        c.shadowBlur = 0; c.fillStyle = col; c.textAlign = 'left'; c.textBaseline = 'top';
        c.font = `${Math.round(16 * k)}px "Share Tech Mono","Noto Sans TC",monospace`;
        c.fillText(Math.round(d * 3.28084).toLocaleString() + ' ft', x + half + 6 * k, y - half);
        c.fillText(t.tname, x + half + 6 * k, y - half + 18 * k);
        c.restore();
      }
    }
    for (const t of this.range.targets) {
      if (t.hitT > 1.6) continue;
      const p = this._rangeP.copy(t.pos); p.y += t.R * 1.15;
      p.project(cam); if (p.z > 1) continue;
      const x = (p.x * 0.5 + 0.5) * this.w, y = (-p.y * 0.5 + 0.5) * this.h, a = 1 - Math.max(0, t.hitT - 0.9) / 0.7, sc = 1 + 0.25 * Math.max(0, 1 - t.hitT / 0.15);
      c.globalAlpha = Math.max(0, a);
      c.font = `700 ${Math.round(40 * k * sc)}px "Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif`;
      c.shadowColor = 'rgba(255,70,60,1)'; c.shadowBlur = 16 * k; c.fillStyle = 'rgba(255,90,70,1)'; c.fillText('【命中】', x, y);
      c.shadowBlur = 5 * k; c.fillStyle = 'rgba(255,236,230,1)'; c.fillText('【命中】', x, y);
    }
    c.globalAlpha = 1; c.shadowBlur = 0; c.textAlign = 'right'; c.textBaseline = 'top';
    c.font = `600 ${Math.round(20 * k)}px "Share Tech Mono","Noto Sans TC",monospace`; c.fillStyle = 'rgba(134,255,180,0.9)';
    c.fillText(`HITS ${this.range.totalHits}`, this.w - 40 * k, 34 * k);
    c.font = `${Math.round(15 * k)}px "Share Tech Mono","Noto Sans TC",monospace`; c.fillStyle = 'rgba(200,255,220,0.7)';
    this.range.targets.forEach((t, i) => c.fillText(`${t.tname}  ${t.spawned ? 'READY' : 'RESET ' + Math.max(0, 5 - t.downT).toFixed(1) + 's'}  ×${t.hits}`, this.w - 40 * k, (62 + i * 20) * k));
    c.restore();
  }
  /** 結束空拍機模式（還原飛機的速度）——切去打靶場之前呼叫 */
  private endDrone(sim: Sim | null) {
    if (!this.fc.active) return;
    this.fc.end(); this.drone.reset();
    if (sim) { sim.extraBeams.length = 0; for (const ac of sim.entities) { const a = ac as any; if (a.droneVel) { ac.vel.copy(a.droneVel); ac.prevVel.copy(a.droneVel); ac.state.speed = a.droneSpeed; a.droneVel = null; } } }
  }
  /** 從暫停選單切到打靶場 */
  enterRange() {
    if (this.range || !this.sim) return;
    this.endDrone(this.sim); this.cheats.freeCam = false;
    this.battle = this.sim;
    const r = JSON.parse(JSON.stringify(this.roster));
    r.waves = []; r.settings.story = false; r.settings.freeFlight = true; (r.settings as any).groundDefenses = false;
    r.settings.mission = 'D01';      // 打靶場不需要第二關的導演
    r.allies = [{ ...r.allies[0], aircraft: 'F-14' }];
    const rs = new Sim(r);
    rs.cheats = this.cheats;
    this.range = new RangeMode(this.world.scene, this.fx, rs);
    this.range.onSound = (p) => { const [d, pan] = this.spatial(p); this.audio.play('explBig', d, pan); };
    rs.ground = this.range.targets as any;      // 標靶放在地面單位清單（取代自由飛行的我方艦艇）：機砲、飛彈、電磁砲、雷射的命中判定都直接共用
    this.view.begin(rs);      // 玩家的 F-14（標靶由 RangeMode 自己畫，GroundView 會略過）
    this.sim = rs;
    this.fx.clear();
    const sp = this.range.spawn();
    this.fc.begin(this.camCtl.camera); this.fc.pos.copy(sp.pos); this.fc.yaw = sp.yaw; this.fc.pitch = sp.pitch; this.fc.step = 2; this.fc.vel.set(0, 0, 0);
    this.rangeYaw = sp.yaw; this.rangeBank = 0;
    this.drone.reset();
    this.radio.setPaused(true);
    this.screens.hide(); this.mode = 'playing'; this.input.preventKeys = true; this.music.setPaused(false);
    this.hud.showToast('TARGET RANGE  打靶場');
  }
  /** 從打靶場切回剛才的戰鬥（戰鬥從暫停的那一刻繼續） */
  leaveRange(resume = true) {
    if (!this.range) return;
    const rs = this.sim;
    this.fc.end(); this.drone.reset();
    if (rs) rs.extraBeams.length = 0;
    this.range.dispose(); this.range = null;
    this.fx.clear();
    const b = this.battle; this.battle = null;
    this.sim = b;
    if (b) {
      this.view.begin(b);
      for (const g of b.ground) if (!g.alive) this.view.ground.onDestroyed(g as any);      // 已經被摧毀的地面單位換回燒黑的模型
    }
    if (resume && b) { this.mode = 'paused'; this.resume(); }
  }
  private droneSnd = 0; private fxDt = 0;
  private _fzP = new THREE.Vector3(); private _fzQ = new THREE.Quaternion(); private _fzV = new THREE.Vector3();
  private tcBankPrev: number | null = null;
  private tcHG = 0; private tcRoll = 0; private tcFlareT = 0; private tcGam = 0;
  /**
   * 第 41.36 版：手機的簡化操作（參考 ACE COMBAT 的「標準操作」：搖桿左右是轉彎，飛機自己壓坡度、自己拉桿，不會滾轉翻覆）。
   *   搖桿左右 → 目標坡度（最多約 78°），用滾轉把坡度追過去；放開 → 自動改平（倒飛時也會自己翻回正）。
   *   轉彎時自動補拉桿，讓飛機真的轉過去而不是只壓坡度；小幅度推搖桿時加一點偏航，方便機砲微調。
   *   搖桿上下 → 機鼻上下（照原本的設定，往下拉是抬頭）。
   *   拉桿到底（含轉彎補的）持續 0.3 秒、速度夠 → 自動 High-G；放鬆到 0.75 以下解除。不使用 PSM。
   *   油門搖桿：往上加速（推到頂後燃器）、往下減速；放開回到巡航。
   *   熱焰彈：有飛彈追我、距離 1,100 公尺內時自動放（冷卻照原本規則）。
   */
  private touchAssist(f: InputFrame, pl: any) {
    const i = pl.input, st = pl.state, dt = Math.max(0.001, this.lastReal);
    const tc = this.touch!;
    // 第 45.92 版（手機實測第三關：搖桿往上推約 2 秒就俯衝到 -87°、3 秒內從 900 m 掉進海裡）：上下（俯仰）乘上設定的靈敏度（預設 0.7）
    const tSens = clamp((this.settings as any).touchSens ?? 0.7, 0.4, 1.2);
    const sx = clamp(this.input.touch.x, -1, 1), sy = clamp(f.pitch * tSens, -1, 1);
    // 坡度
    const vert = Math.abs(st.fwd.y) > 0.88;      // 接近垂直時坡度沒有意義：直接照搖桿滾轉
    // 航跡角保持：搖桿上下沒在推時，維持放手那一刻的爬升／下降角（轉彎時不會越轉越往上爬）
    const gam = Math.asin(clamp(st.vel.y / Math.max(1, st.speed), -1, 1));
    const holdV = Math.abs(sy) < 0.12 && !vert && (st.up.y > 0 || Math.abs(sx) > 0.04) && Math.abs(gam) < 1.0;
    if (!holdV) this.tcGam = gam;
    // 第 41.67 版：搖桿完全放開時，飛機慢慢回到水平飛行（每秒把保持的爬升／下降角往 0 收最多 9°，接近水平時放慢）
    else if (Math.abs(sx) <= 0.04) { const stp = Math.min(Math.abs(this.tcGam), dt * Math.max(0.04, Math.min(0.16, Math.abs(this.tcGam) * 0.8))); this.tcGam -= Math.sign(this.tcGam) * stp; }
    const gErr = holdV ? clamp(this.tcGam - gam, -0.5, 0.5) : 0;
    const bank = st.bank;
    // 第 41.70 版：左右推不再大角度滾轉。坡度最多 45°（搖桿推到底），飛機用傾斜的姿態橫向偏移；
    //   45° 坡度靠升力轉不快，所以另外直接幫它轉航向（見下面的 turnRate），轉彎的靈活度和原本差不多。
    const BANK_MAX = 45 * Math.PI / 180;
    const want = sx * BANK_MAX;
    const pullBase = vert || st.up.y < 0 ? 0 : Math.abs(sx) * 0.12 * Math.min(1, Math.abs(Math.sin(bank)) / 0.5);      // 傾斜後補一點拉桿，抵銷升力的垂直分量變小
    let err = want - bank; err = Math.atan2(Math.sin(err), Math.cos(err));
    // 第 41.83 版：接近垂直（機頭拉得很高或壓得很低）時左右照搖桿滾轉（八成），改變爬升／俯衝的方向；41.70 版這時完全不動。
    // 第 41.70 版：平時用較小的增益加上滾轉角速度的阻尼，45° 不會衝過頭
    // 第 41.83 版：拉著（或推著）搖桿時可以翻一整圈筋斗：機頭朝天、翻到背面時不再被坡度控制自動滾回正（坡度控制只在機身大致正立時用）
    const pulling = Math.abs(sy) >= 0.12, released = !pulling && Math.abs(sx) <= 0.04;
    const dB = this.tcBankPrev === null ? 0 : Math.atan2(Math.sin(bank - this.tcBankPrev), Math.cos(bank - this.tcBankPrev));      // 第 41.84 版：跨過 ±180°（背飛、筋斗）時取最短的差
    let roll = vert || (pulling && st.up.y < 0.3) ? sx * 0.8 : clamp(err * 1.25 - dB / dt * 0.16, -1, 1);
    this.tcBankPrev = bank;
    this.tcRoll = this.tcRoll + (roll - this.tcRoll) * Math.min(1, dt * 12); roll = this.tcRoll;
    const aligned = Math.max(0, Math.cos(err));      // 坡度還沒到位時少拉一點
    let pitch = holdV
      ? clamp((Math.abs(sx) > 0.04 ? pullBase * aligned : 0) + gErr * 4, -1, 1)
      : clamp(sy + pullBase * (sy >= -0.2 ? 1 : 0.35), -1, 1);
    // 第 41.83 版：放開搖桿時，不管什麼姿態（朝天、朝地、背飛）都開始自動回正：
    //   機頭往水平線拉（拉桿的方向依機身是正是反決定：正立時壓、背飛時拉），同時坡度控制把機身滾回正立；接近水平且正立後交給上面的航跡角保持
    if (released && !holdV) {
      const sgn = Math.abs(st.up.y) < 0.05 ? 1 : Math.sign(st.up.y);
      pitch = clamp(-2 * gam * sgn, -0.8, 0.8);
      if (vert) roll = 0;
    }
    const yaw = sx * 0.55 * Math.max(0, 1 - Math.abs(sx) * 1.8);      // 小幅度：偏航微調（機砲瞄準）
    i.roll = roll; i.pitch = pitch; i.yaw = clamp(yaw + f.yaw, -1, 1); i.psm = false; i.autoLevel = false;      // 第 45.92 版（手機實測：◁▷ 按住沒作用）：原本直接指定 yaw，把 ◁▷（f.yaw ±1）蓋掉了，改成加上去
    // 直接轉航向：推到底每秒 22°（速度很低時減半），機身、速度方向一起繞垂直軸轉，不會側滑
    // 第 41.83 版：拉高、壓低機頭時（機頭朝上或朝下一段角度）左右也一樣能傾斜偏移（原本機身向上量 < 0.2 就不轉）
    if (!vert && Math.abs(sx) > 0.02 && st.up.y > 0) {
      const minV0 = pl.def.minControllableSpeed || 70;
      const ang = -sx * Math.pow(Math.abs(sx), 0.35) * 22 * (this.tcHG >= 0.2 ? (pl.def.highGMultiplier || 1.35) * 1.6 : 1) * (Math.PI / 180) * clamp(st.speed / (minV0 * 1.6), 0.5, 1) * Math.min(1, Math.abs(bank) / (BANK_MAX * 0.5) + 0.35) * dt;
      this._fzQ.setFromAxisAngle(this._fzV.set(0, 1, 0), ang);
      st.quat.premultiply(this._fzQ); st.vel.applyQuaternion(this._fzQ);
      st.fwd.set(0, 0, -1).applyQuaternion(st.quat); st.up.set(0, 1, 0).applyQuaternion(st.quat); st.right.set(1, 0, 0).applyQuaternion(st.quat);
    }
    // 油門
    const t = tc.thr;
    i.throttle = t > 0 ? (t > 0.85 ? 1 : t * 0.89 / 0.85) : 0; i.brake = t < 0 ? -t : 0;
    // 自動 High-G
    const minV = pl.def.minControllableSpeed || 70;      // m/s
    // 第 41.75 版：搖桿往任何方向（上、下、左、右）推到底並持續 0.5 秒 → High-G；第 41.83 版：改成 0.2 秒
    const full = tc.stickEdge;
    if (full && st.speed > minV * 1.35) this.tcHG += dt; else this.tcHG = 0;
    i.highG = this.tcHG >= 0.4;      // 第 45.92 版：0.2 → 0.4 秒（手機實測：一推到邊就同時進 High-G、減速，太容易誤觸）
    if (i.highG && Math.abs(sy) > 0.5) i.pitch = Math.sign(sy);      // 上下：拉滿／推滿
    if (i.highG) { i.throttle = 1; i.brake = 1; }
    // 第 45.92 版：低空防撞輔助（設定「觸控操作」可關）：機身大致正立、正在下降，照目前下降率 4 秒內會撞到地面（水面）時自動拉起；
    //   越接近越用力。玩家自己往上拉（抬頭）時不干涉
    if ((this.settings as any).touchGuard !== false && st.up.y > 0.25 && st.vel.y < -5) {
      const agl = pl.pos.y - Math.max(0, terrainHeight(pl.pos.x, pl.pos.z)), tti = agl / -st.vel.y;
      if (tti < 4) { const need = clamp((4 - tti) / 2.5, 0.35, 1); if (i.pitch < need) { i.pitch = need; if (tti < 2.5) i.roll = clamp(-st.bank * 1.2, -1, 1); } }
    }
    // 自動熱焰彈
    this.tcFlareT -= dt;
    if (this.tcFlareT <= 0) for (const m of this.sim!.missiles) {
      if (m.alive && m.target === pl && m.pos.distanceToSquared(pl.pos) < 1100 * 1100) { f.flare = true; this.tcFlareT = 1.2; break; }
    }
  }
  /**
   * 第 43 版：演出的鏡頭（腳本 cutscenes）。鏡頭跟著那幾架飛機的編隊一起飛，從斜後方（開場的 Lumen）或斜前方（Cerberus 登場）慢慢繞到側面。
   * 編隊散得太開（半徑超過 400 m）就只拍長機。
   */
  private cineFwd: THREE.Vector3 | null = null;
  private _cineV = new THREE.Vector3();
  /**
   * 第 43.19 版（使用者：動畫不應該把目標永遠放在鏡頭正中央，要看 UI 會不會擋、能不能看清楚飛機與場景的搭配）：
   *   先對準 target，再依視角把鏡頭轉開，讓 target 落在畫面上的 (sx, sy)（−1～1，正 = 右／上）。
   *   演出時下方約三分之一是徽章、中隊名稱與介紹，上方黑邊是字幕：目標一般放在畫面上半、偏左或偏右
   */
  private frameSubject(cam: THREE.PerspectiveCamera, target: THREE.Vector3, sx: number, sy: number) {
    cam.up.set(0, 1, 0); cam.lookAt(target);
    const vt = Math.tan((cam.fov * Math.PI) / 360), ht = vt * cam.aspect;
    cam.rotateY(Math.atan(sx * ht));
    cam.rotateX(-Math.atan(sy * vt));
    cam.updateMatrixWorld(true);
  }
  /**
   * 演出鏡頭。第 43.19 版重做構圖：鏡頭抬高（從上方 8～22° 往下看，看得到底下的海面與雲層），目標放在畫面上半偏一側，10～12 秒內慢慢移動。
   *   Lumen（開場）：左後上方 → 側面，編隊在畫面右上；Cerberus：右前方，編隊在畫面左上，慢慢移到中間偏左；
   *   ANZU 登場：右前方高處繞到左後方，機體在畫面上半、略偏右（翼展約 990 m，左下的徽章與名稱不壓到機身）
   */
  /**
   * 第 43.56 版（使用者指定：演出要固定運鏡，和 ANZU 墜機動畫一樣）：動畫開始的那一格記下基準——方向（主角的航向）、
   *   主體相對於帶頭那架的位置、編隊大小——之後鏡頭只由「開始後第幾秒」決定，跟著帶頭那架平移，不再追當下的航向或編隊散開程度
   */
  private cineRig: { key: string; fw: THREE.Vector3; rt: THREE.Vector3; off: THREE.Vector3; R: number } | null = null;
  private cineCamera(cam: THREE.PerspectiveCamera, sim: Sim, _dt: number) {
    const c = sim.cine!, units = c.target.filter((a) => a.active);
    const L = THREE.MathUtils.lerp;
    const key = c.name + '@' + c.t0;
    if (c.name === 'anzu' && sim.s2) {
      const s2 = sim.s2;
      if (!this.cineRig || this.cineRig.key !== key) {
        const f = new THREE.Vector3(s2.fwd.x, 0, s2.fwd.z); if (f.lengthSq() < 1e-6) f.set(1, 0, 0); f.normalize();
        this.cineRig = { key, fw: f, rt: new THREE.Vector3(-f.z, 0, f.x), off: new THREE.Vector3(), R: 0 };
      }
      const fw = this.cineRig.fw, rt = this.cineRig.rt;
      const u = THREE.MathUtils.smoothstep(sim.time - c.t0, 0, ANZU_CINE_SEC);      // 第 43.29 版：15 秒
      const ang = L(0.55, 2.35, u), D = L(1125, 940, u), elev = L(14, 22, u) * Math.PI / 180;      // 第 43.08 版：比原本近 25%
      cam.position.copy(s2.pos).addScaledVector(fw, Math.cos(ang) * D * Math.cos(elev)).addScaledVector(rt, Math.sin(ang) * D * Math.cos(elev));
      cam.position.y = s2.pos.y + D * Math.sin(elev);
      cam.fov = 50; cam.updateProjectionMatrix();
      this.frameSubject(cam, this._cineV.set(s2.pos.x + fw.x * 120, s2.pos.y + 20, s2.pos.z + fw.z * 120), L(0.3, 0.22, u), L(0.24, 0.3, u));      // 第 43.21 版：在使用者電腦上看過——機翼壓到左下的名稱與介紹，整架往右上移
      return;
    }
    if (c.name === 'repair' && sim.s2) {
      // 第 44.43 版（使用者指定）：ANZU 40% 奈米修復的動畫——整段鏡頭繞著 ANZU 平順移動（開始時在左前上方，慢慢繞到側後方），
      //   距離拉得夠遠看得到整架（翼展約 990 m），讓玩家清楚看見修復的過程。只由「開始後第幾秒」決定，不跟著當下的航向晃
      const s2 = sim.s2;
      if (!this.cineRig || this.cineRig.key !== key) {
        const f = new THREE.Vector3(s2.fwd.x, 0, s2.fwd.z); if (f.lengthSq() < 1e-6) f.set(1, 0, 0); f.normalize();
        this.cineRig = { key, fw: f, rt: new THREE.Vector3(-f.z, 0, f.x), off: new THREE.Vector3(), R: 0 };
      }
      const fw = this.cineRig.fw, rt = this.cineRig.rt, e = sim.time - c.t0;
      const u = THREE.MathUtils.smoothstep(e, 0, 30);
      const ang = 0.7 + 0.12 * Math.max(0, e - 1.5 * (1 - Math.exp(-e / 1.5))), D = L(850, 650, u),      /* 第 44.46 版（使用者指定）：全程至少轉 270°——每秒 0.12 弧度（約 41 秒轉滿 270°；動畫最短約 45 秒），開頭 1.5 秒內平順起動 */      /* 第 44.46 版（使用者指定）：拉近 50% */ elev = L(24, 16, THREE.MathUtils.smoothstep(e, 0, 60)) * Math.PI / 180;
      cam.position.copy(s2.pos).addScaledVector(fw, Math.cos(ang) * D * Math.cos(elev)).addScaledVector(rt, Math.sin(ang) * D * Math.cos(elev));
      cam.position.y = s2.pos.y + D * Math.sin(elev);
      cam.fov = 50; cam.updateProjectionMatrix();
      this.frameSubject(cam, this._cineV.copy(s2.pos).setY(s2.pos.y + 30), 0, 0.04);
      return;
    }
    if (!units.length) return;
    const lead = units.find((a) => a.isPlayer || a.pilot === 'TYRANT') || units[0];
    if (!this.cineRig || this.cineRig.key !== key) {
      const ctr0 = new THREE.Vector3();
      for (const a of units) ctr0.add(a.pos);
      ctr0.multiplyScalar(1 / units.length);
      let R = 0; for (const a of units) R = Math.max(R, a.pos.distanceTo(ctr0));
      if (R > 400) { ctr0.copy(lead.pos); R = 40; }
      const f = new THREE.Vector3(lead.state.fwd.x, 0, lead.state.fwd.z); if (f.lengthSq() < 1e-6) f.set(1, 0, 0); f.normalize();
      this.cineRig = { key, fw: f, rt: new THREE.Vector3(-f.z, 0, f.x), off: ctr0.sub(lead.pos), R: Math.max(25, R) };
    }
    const rig = this.cineRig, fw = rig.fw, rt = rig.rt, R = rig.R;
    const ctr = this._cineC.copy(lead.pos).add(rig.off);      // 主體：帶頭那架＋開始時的相對位置（整組跟著帶頭那架平移）
    const intro = c.name === 'intro';
    const u = THREE.MathUtils.smoothstep(sim.time - c.t0, 0, intro ? 10 : 17);      // 第 43.60 版（使用者選 B）：地獄犬的運鏡拉長到 17 秒（動畫約 17 秒：5 秒後開口＋兩句台詞＋講完 5 秒）
    const ang = intro ? L(2.5, 1.45, u) : L(0.75, 0.3, u);      // 0 = 正前方回頭看，π = 正後方
    const side = intro ? -1 : 1, D = intro ? R * 2.4 + 70 : R * 2.9 + 90;      // 第 43.21 版：開場的編隊在畫面上偏小，拉近一些
    const elev = (intro ? L(20, 11, u) : L(14, 8, u)) * Math.PI / 180;
    cam.position.copy(ctr).addScaledVector(fw, Math.cos(ang) * D * Math.cos(elev)).addScaledVector(rt, Math.sin(ang) * D * Math.cos(elev) * side);
    cam.position.y = ctr.y + D * Math.sin(elev);
    cam.position.y = Math.max(cam.position.y, terrainHeight(cam.position.x, cam.position.z) + 30);
    cam.fov = 45; cam.updateProjectionMatrix();
    const tgt = this._cineV.set(ctr.x + fw.x * R * 0.3, ctr.y, ctr.z + fw.z * R * 0.3);
    if (intro) this.frameSubject(cam, tgt, L(0.3, 0.16, u), L(0.2, 0.12, u));
    else this.frameSubject(cam, tgt, L(-0.26, -0.08, u), L(0.18, 0.12, u));
  }
  /**
   * 第 44.89 版（使用者指定）：ANZU 墜機鏡頭
   *   1. ANZU 從雲底上方 500 ft 往下墜：鏡頭在海面上 200 ft、ANZU 的右前方（前方 4 km、右方 5,000 ft），先不動只轉頭（盯 ANZU 前方 100 ft）；
   *      ANZU 超過鏡頭的位置之後，鏡頭沿航向以 400 km/h 追上去
   *   2. ANZU 離海面 600 ft：鏡頭以 300 km/h 追過去（ANZU 貼海滑行時減速到停，追得上），接近指定位置時減速，
   *      指定位置 = ANZU 右方 2,000 ft，前後位置從 ANZU 前方 200 ft 逐漸退到後方 200 ft（到大爆炸前 2 秒），轉頭盯機身中心
   *   3. 大爆炸前 2 秒：沿「ANZU → 鏡頭」往外後退，每秒 250 ft、5 秒，同時每秒升高 200 ft、10 秒並開始順時鐘（從上往下看）繞 ANZU 旋轉，
   *      到動畫結束（大爆炸後 BURN_SEC 秒）剛好轉 180°
   */
  private crashCam: { phase: number; p: THREE.Vector3; look: THREE.Vector3; vel: THREE.Vector3; fromLook: THREE.Vector3; t0: number; center: THREE.Vector3; ang0: number; R0: number; y0: number; lastT: number; tEnd: number; smooth?: ReturnType<typeof buildSmooth>; prevKey?: CamKey } | null = null;
  private crashCamera(boss: any, cam: THREE.PerspectiveCamera, time: number, dt: number) {
    const FTm = 0.3048, A = boss.pos as THREE.Vector3, h = boss.crashFlightHeading as THREE.Vector3;
    const rx = -h.z, rz = h.x;      // 航向的右方（水平）
    const floorY = (x: number, z: number) => Math.max(200 * FTm, terrainHeight(x, z) + 35);
    let c = this.crashCam;
    if (!c || time < c.lastT - 0.5) {
      c = this.crashCam = { phase: 1, p: new THREE.Vector3(), look: new THREE.Vector3(), vel: new THREE.Vector3(), fromLook: new THREE.Vector3(), t0: time, center: new THREE.Vector3(), ang0: 0, R0: 0, y0: 0, lastT: time, tEnd: -1 };
      c.p.set(A.x + h.x * 4000 + rx * 5000 * FTm, 0, A.z + h.z * 4000 + rz * 5000 * FTm); c.p.y = floorY(c.p.x, c.p.z);      // 第 44.92 版（使用者指定）：一開始就在 ANZU 右前方——前方 4 km、右方 5,000 ft
    }
    const step = Math.max(0, Math.min(0.1, time - c.lastT)); c.lastT = time; void dt;
    const boomAt = boss.crashT >= 0 ? boss.crashT : boss.seaT >= 0 ? boss.seaT + 8 : -1;      // 碰海後滑行 8 秒爆炸
    if (c.phase === 1) {
      // 第 44.92 版：先不動、只轉頭；ANZU 超過鏡頭的位置（沿航向）之後，才以 400 km/h 沿航向追上去
      const passed = (A.x - c.p.x) * h.x + (A.z - c.p.z) * h.z >= 0;
      const sp = passed ? CRASH_PAN_MS : 0;
      c.p.x += h.x * sp * step; c.p.z += h.z * sp * step; c.p.y = floorY(c.p.x, c.p.z);
      c.vel.set(h.x * sp, 0, h.z * sp);
      const v = boss.vel as THREE.Vector3, vl = v.length() || 1;
      c.look.copy(A).addScaledVector(v, 100 * FTm / vl);      // ANZU 前方 100 ft（沿著它的飛行方向）
      if (boss.crashAltitude <= 600 * FTm) { c.phase = 2; c.t0 = time; c.fromLook.copy(c.look); }
    }
    if (c.phase === 2) {
      // 前後位置：開始追的時候在 ANZU 前方 200 ft，到大爆炸前 2 秒退到後方 200 ft（還不知道爆炸時間時先估：離海 600 ft 到碰海＋滑行 8 秒）
      const est = boomAt >= 0 ? boomAt - 2 : c.t0 + (600 * FTm) / Math.max(1, -(boss.vel as THREE.Vector3).y) + 6;
      const f = THREE.MathUtils.smoothstep(time, c.t0, Math.max(c.t0 + 0.1, est));
      const along = (200 - 400 * f) * FTm;
      const tx = A.x + h.x * along + rx * 2000 * FTm, tz = A.z + h.z * along + rz * 2000 * FTm;
      // 第 44.91 版（使用者指定）：以 300 km/h 追過去，接近指定位置時減速（剩 250 m 內速度跟著距離降下來），速度變化平順（不會突然轉向或停下）
      const dx = tx - c.p.x, dz = tz - c.p.z, dd = Math.hypot(dx, dz);
      const want = dd > 0.5 ? Math.min(CRASH_PAN_MS, CRASH_PAN_MS * dd / 250) : 0;
      const wx = dd > 0.5 ? dx / dd * want : 0, wz = dd > 0.5 ? dz / dd * want : 0, kv = 1 - Math.exp(-step / 0.6);
      c.vel.x += (wx - c.vel.x) * kv; c.vel.z += (wz - c.vel.z) * kv;
      c.p.x += c.vel.x * step; c.p.z += c.vel.z * step; c.p.y = floorY(c.p.x, c.p.z);
      c.look.lerpVectors(c.fromLook, A, THREE.MathUtils.smoothstep(time - c.t0, 0, 2));
      if (boomAt >= 0 && time >= boomAt - 2) {
        c.phase = 3; c.t0 = time; c.center.set(A.x, 0, A.z); c.y0 = c.p.y;
        c.ang0 = Math.atan2(c.p.z - c.center.z, c.p.x - c.center.x); c.R0 = Math.hypot(c.p.x - c.center.x, c.p.z - c.center.z);
        c.tEnd = boomAt + BURN_SEC;
      }
    }
    if (c.phase === 3) {
      const e = time - c.t0, R = c.R0 + 250 * FTm * Math.min(5, e);
      const turn = Math.PI * THREE.MathUtils.smoothstep(time, c.t0, Math.max(c.t0 + 1, c.tEnd));      // 到動畫結束剛好 180°（頭尾平順）
      const ang = c.ang0 + turn;      // x = cos、z = sin：角度增加 = 從上往下看順時鐘（-z 是北）
      c.p.set(c.center.x + Math.cos(ang) * R, 0, c.center.z + Math.sin(ang) * R);
      c.p.y = Math.max(floorY(c.p.x, c.p.z), c.y0 + 200 * FTm * Math.min(10, e));      // 每秒升高 200 ft、10 秒
      c.look.set(A.x, Math.max(A.y, 0), A.z);
    }
    cam.position.copy(c.p);
    cam.fov = 42; cam.updateProjectionMatrix();
    cam.up.set(0, 1, 0); cam.lookAt(c.look); cam.updateMatrixWorld(true);
    // 第 44.97 版（使用者指定）：起點照上面的運鏡；到了使用者用鏡頭導演存的第一個關鍵點之後，改照那份關鍵點
    // 第 44.98 版（使用者回報銜接很差）：改成整條速度、加速度都連續的平順曲線；接手的那一刻，用原本運鏡當下的位置、朝向與移動／轉頭速度當起點
    //   （第一個關鍵點本來就是在原本運鏡的位置存的）；起始高度改了，關鍵點的時間跟著落海、爆炸平移 CRASH_CAM_SHIFT 秒
    const K = CRASH_CAM_KEYS, et = boss.crashElapsed as number, fr = boss.crashFrame;
    if (K.length && fr) {
      const t0 = K[0].t + CRASH_CAM_SHIFT;
      if (et < t0 || !c.smooth) {
        const now = toRel(fr, cam.position, cam.quaternion, cam.fov, et);
        if (et >= t0) {
          const rest = K.slice(1).map((k) => ({ ...k, t: k.t + CRASH_CAM_SHIFT }));
          const pts = keyStates([now, ...rest]);
          let v0: Record<string, number> | null = null;
          const pk = c.prevKey;
          if (pk && now.t - pk.t > 1e-3) {
            const [a0, a1] = keyStates([pk, now]), dtk = now.t - pk.t;
            v0 = { f: (a1.f - a0.f) / dtk, r: (a1.r - a0.r) / dtk, u: (a1.u - a0.u) / dtk, yaw: (a1.yaw - a0.yaw) / dtk, pitch: (a1.pitch - a0.pitch) / dtk, fov: 0 };

          }
          c.smooth = buildSmooth(pts, v0);
        } else c.prevKey = now;
      }
      if (c.smooth && et >= t0) {
        const sk = c.smooth(et, this._crashKQ);
        fromRel(fr, sk.f, sk.r, sk.u, this._crashKQ, cam.position, cam.quaternion);
        cam.up.set(0, 1, 0); cam.fov = sk.fov; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
      }
    }
  }
  private _crashKQ = new THREE.Quaternion();
  /**
   * 第 44.98 版（使用者指定）：墜機動畫的聲音
   *   - 下降中：轟隆隆的引擎聲（動畫開始 1 秒內淡入），每 0.5～1.6 秒一聲小爆炸；碰海後 1.2 秒內引擎聲沒入水中
   *   - 貼海滑行：水流沖刷聲，跟著滑行速度變小；大爆炸後 1.5 秒淡出
   *   - 鏡頭距離決定音量與悶的程度；鏡頭與 ANZU 的距離變化算都普勒（只取一點點：限制在 ±25%，平滑 0.3 秒）
   */
  private crashSnd = { prevD: -1, dop: 1, popT: 0 };
  private crashSound(sim: Sim, dt: number) {
    const s2 = sim.s2, A = this.audio;
    const on = !!(s2 && s2.sinking && s2.crashCameraActive && s2.crashElapsed >= 0 && this.mode === 'playing');
    if (!on) { A.crashAudio(false, null as any); this.crashSnd.prevD = -1; return; }
    const S = this.crashSnd, t = sim.time, [d, pan] = this.spatial(s2!.pos);
    if (dt > 0) {
      if (S.prevD >= 0) { const vr = (d - S.prevD) / dt, raw = Math.max(0.75, Math.min(1.25, 343 / (343 + vr))); S.dop += (raw - S.dop) * (1 - Math.exp(-dt / 0.3)); }
      S.prevD = d;
    }
    const el = s2!.crashElapsed, seaT = s2!.seaT, crashT = s2!.crashT;
    const engine = Math.min(1, el / 1) * (seaT < 0 ? 1 : Math.max(0, 1 - (t - seaT) / 1.2));
    let skim = 0;
    if (seaT >= 0) { const ss = Math.min(8, t - seaT); skim = Math.min(1, (t - seaT) / 0.2) * Math.max(0.2, 1 - ss * ss / 64); if (crashT >= 0) skim *= Math.max(0, 1 - (t - crashT) / 1.5); }
    A.crashAudio(true, { engine, skim, dist: d, pan, doppler: S.dop, paused: dt <= 0 });
    if (seaT < 0 && dt > 0) { S.popT -= dt; if (S.popT <= 0) { S.popT = 0.5 + Math.random() * 1.1; A.crashOneShot('pop', d, pan, S.dop); } }
  }
  private _cineC = new THREE.Vector3();
  private control(f: InputFrame) {
    const sim = this.sim!, pl = sim.player;
    if (!pl.alive) return;
    const cineLike = !!sim.cine || !!sim.s2?.crashCameraActive;      // 第 44.80 版：ANZU 墜機動畫也當作演出（玩家不能操作）
    if (cineLike) sim.playerManual = null;      // 第 43.78 版：演出中自動飛行也不接玩家的操作（和原本一樣）
    if (cineLike && pl.ai) return;
    if (cineLike && !pl.ai) {
      // 第 43 版：演出（動畫模式）中玩家不能操作：自動改平、維持油門，不開火
      const i = pl.input;
      i.pitch = 0; i.roll = 0; i.yaw = 0; i.brake = 0; i.highG = false; i.psm = false; i.autoLevel = true;
      pl.cmdGun = pl.cmdFire = pl.cmdFlare = false;
      return;
    }
    const auto = pl.ai && pl.ai.demo ? pl.ai : null;
    const i = pl.input;
    if (!auto) {
      sim.playerManual = null;
      i.pitch = f.pitch; i.roll = f.roll; i.yaw = f.yaw; i.throttle = f.throttle; i.brake = f.brake;
      i.highG = f.highG; i.autoLevel = f.autoLevel; i.psm = f.psm;
      if (this.touch && this.touch.active) this.touchAssist(f, pl);      // 第 41.36 版：手機的簡化操作（ACE COMBAT 標準操作）
    }
    // 繼續遊戲後的緩衝（第 41.9 版）：按下「繼續」的那顆鍵（例如手把 ×＝機砲）還壓著時不開火；
    //   每個開火指令都要先放開一次、而且至少過 0.35 秒才恢復
    const rl = this.resumeLock;
    if (rl) {
      rl.t -= this.lastReal;
      if (!f.gun) rl.gun = false; if (!f.fire) rl.fire = false; if (!f.flare) rl.flare = false;
      if (rl.t <= 0 && !rl.gun && !rl.fire && !rl.flare) this.resumeLock = null;
    }
    // 作弊：接近時機砲自動開火（準星壓在前置點上、而且在機砲射程內）
    const autoGun = this.cheats.autoGun && !!pl.target && pl.target.active && !pl.target.plasmaOn && pl.gunAim.target === pl.target && pl.gunAim.on && sim.time - pl.gunAim.t < 0.25 && pl.target.pos.distanceTo(pl.pos) < GUN.range;
    const gun = (f.gun || autoGun) && !(rl && (rl.gun || rl.t > 0)), fire = f.fire && !(rl && (rl.fire || rl.t > 0)), fireHeld = f.fireHeld && !(rl && (rl.fire || rl.t > 0)), flare = f.flare && !(rl && (rl.flare || rl.t > 0));
    if (auto) {
      // 第 43.78 版（使用者指定）：自動飛行中玩家一樣能操作，兩者同時、玩家優先。AI 決策完之後才套用（Sim.playerManual）：
      //   搖桿每一軸推出去（超過 5%）就用玩家的那一軸；按油門或減速就用玩家的油門與減速；High-G／PSM／自動改平按著就開；開火／熱焰彈按著就發射
      const fr = { ...f };
      // 第 43.79 版：有沒有輸入（右搖桿轉鏡頭、暫停不算）→ 玩家選的目標／兵裝在 3 秒沒輸入後還給 AI
      if (Math.abs(f.pitch) > 0.05 || Math.abs(f.roll) > 0.05 || Math.abs(f.yaw) > 0.05 || f.throttle > 0.05 || f.brake > 0.05 || f.highG || f.psm || f.autoLevel ||
        f.gun || f.fire || f.fireHeld || f.flare || f.weaponNext || f.targetNext || f.radarNext || f.viewNext || f.dUp || f.dDown || f.dLeft || f.dRight) auto.manualAt = sim.time;
      sim.playerManual = (p) => {
        const q = p.input, D = 0.05;
        if (Math.abs(fr.pitch) > D) q.pitch = fr.pitch;
        if (Math.abs(fr.roll) > D) q.roll = fr.roll;
        if (Math.abs(fr.yaw) > D) q.yaw = fr.yaw;
        if (fr.throttle > D || fr.brake > D) { q.throttle = fr.throttle; q.brake = fr.brake; }
        if (fr.highG) q.highG = true; if (fr.psm) q.psm = true; if (fr.autoLevel) q.autoLevel = true;
        if (gun) p.cmdGun = true; if (fire) p.cmdFire = true; if (fireHeld) p.cmdFireHeld = true; if (flare) p.cmdFlare = true;
      };
    } else { pl.cmdGun = gun; pl.cmdFire = fire; pl.cmdFireHeld = fireHeld; pl.cmdFlare = flare; }
    if (f.weaponNext) { pl.weapons.cycle(); sim.retargetForWeapon(pl); this.audio.play(pl.weapons.current.kind === 'std' ? 'select2' : 'selectSp'); if (auto) auto.manualWeapon = pl.weapons.selected; }
    if (f.targetNext) { sim.cycleTarget(pl); if (auto) auto.manualTarget = pl.target; }
    if (f.radarNext) { this.hud.cycleRadar(); this.audio.play('click'); }
    if (f.viewNext) { this.camCtl.cycleMode(); this.hud.showToast(this.camCtl.mode === 'chase' ? '機後視角' : '機鼻視角'); }
    if (f.dUp) sim.commandWingmen('attack');
    if (f.dDown) sim.commandWingmen('cover');
    if (f.dLeft) sim.commandWingmen('free');
    if (f.dRight) sim.toggleWingSpecial();
  }

  // ------------------------------------------------------------------ 事件 → 特效／音效／震動／提示
  private _sp = new THREE.Vector3(); private _right = new THREE.Vector3();
  private passT = new Map<number, number>();
  private readyPrev = 0; private readyWs: any = null; private readySlot: any = null;
  /** 聲源相對於鏡頭的距離與左右方位（-1 左、+1 右） */
  private spatial(pos: THREE.Vector3): [number, number] {
    const c = this.camCtl.camera;
    this._sp.subVectors(pos, c.position); const d = this._sp.length();
    this._right.set(1, 0, 0).applyQuaternion(c.quaternion);
    return [d, d > 1 ? this._sp.dot(this._right) / d : 0];
  }
  private dispatch() {
    const sim = this.sim!, pl = sim.player, cam = this.camCtl.camera.position;
    const at = (name: string, pos: THREE.Vector3) => { const [d, p] = this.spatial(pos); this.audio.play(name, d, p); };
    if ((sim.events as any[]).some((e) => e.type === 'cineClear')) this.audio.cutSfx();      // 第 44.52 版：進入動畫——先切掉武器音效，這一格之後的演出音效照常
    for (const e of sim.events as SimEvent[]) {
      if (e.type !== 'hit' && e.type !== 'gun') STALL.tag('ev ' + e.type);
      this.view.handleEvent(e);
      this.radio.onEvent(e, sim);
      if (e.type === 's2splash' || e.type === 's2slap') { const [d, p] = this.spatial(e.pos); this.audio.crashOneShot(e.type === 's2splash' ? 'splash' : 'slap', d, p, this.crashSnd.dop, e.amt ?? 1); }      // 第 44.98 版：水花聲
      switch (e.type) {
        case 'swSound': at((e as any).name, (e as any).pos); break;      // 第 44.19 版：原創特殊兵裝的音效
        case 'gun': if (e.owner === pl) { this.camCtl.addShake(0.03); this.input.rumble(0.16, 0.04, 50); } else at('gunFar', e.owner.pos); break;
        case 'launch': if (e.owner === pl) { this.audio.play('launch'); this.input.rumble(0.3, 0.3, 120); } else at('launch', e.owner.pos); break;
        case 'rail': if (e.owner === pl) { this.audio.play('eml'); this.input.rumble(0.055, 0.075, 160); this.camCtl.addShake(0.045); } else at('eml', e.owner.pos); break;      // 第 41.10 版：自己發射的震動減少 90%
        case 'laserStart': if (e.owner === pl) { this.input.rumble(0.08, 0.12, 200); } else at('tlsStart', e.owner.pos); break;      // 41.42：自己的啟動聲已包含在照射音檔裡（41.45 修正：41.42 的註解吃掉了後半行，敵機開始照射時誤播停止音）
        case 'cloak': { const [d, pan] = this.spatial(e.ac.pos); this.audio.playCloak(d * 3.28084, pan); break; }      // 第 41.47 版：匿蹤（6,000 ft 以外聽不見）
        case 'nuke': {      // 第 41.76 版：挑一個空著的；三個都在用就換掉最舊的
          let n = this.nukes.find((x) => !x.active); if (!n) n = this.nukes.reduce((a, b) => (a.born < b.born ? a : b));
          n.detonate(e.pos); n.born = ++this.nukeBorn; (n as any).heard = false; break;
        }      // 第 41.56 版：核爆（劇情演出）
        case 'sonicBoom': if (e.ac === pl) { { const T = performance.now() / 1000; if (T - ((this as any)._pBoomT ?? -99) < 3) break; (this as any)._pBoomT = T; } this.audio.play('sonicBoom'); this.input.rumble(0.5, 0.35, 260); this.camCtl.addShake(0.12); } else at('sonicBoom', e.pos); break;      // 第 41.45 版：音爆      // 第 41.45 版：匿蹤機從雷達上消失
        case 'laserEnd': if (e.owner !== pl) at('tlsEnd', e.owner.pos); break;   // 41.42：自己的照射聲改為淡出，不另外播結束音
        case 'railHit': if (e.owner === pl) { this.hud.showBand(e.target.alive ? 'HIT' : 'DESTROYED', 'ok'); at('explHit', e.pos); } break;
        case 'explosion': if (e.mpbm) { at('explBig', e.pos); at('crash', e.pos); const dm = e.pos.distanceTo(cam); if (dm < 2500) { this.camCtl.addShake(1.2 * (1 - dm / 2500)); this.input.rumble(0.6 * (1 - dm / 2500), 0.8 * (1 - dm / 2500), 420); } break; }
          if (e.blue) { at('explBig', e.pos); const db = e.pos.distanceTo(cam); if (db < 4000) this.camCtl.addShake(1.4 * (1 - db / 4000)); break; }      // 第 43.35 版：震盪束產生器爆炸
          if (e.size < 2) at('explosion', e.pos); if (e.pos.distanceTo(cam) < 400) this.camCtl.addShake(0.5); break;
        case 'gunHit': at('spark', e.pos); break;
        case 'flare': if (e.owner === pl) this.audio.play('flare'); else at('flare', e.owner.pos); break;
        case 'damage':
          if (e.target === pl) { if (e.part) this.hud.showToast(`DAMAGE  ${HIT_ZONE_LABEL[e.part]}${e.part === 'cockpit' ? '  DIRECT HIT' : ''}`); this.audio.play(e.cause === 'GUN' ? 'hit' : 'hitMissile'); this.camCtl.addShake(e.cause === 'GUN' ? 0.35 : 1.2); if (e.cause === 'GUN') this.input.rumble(COMMON.rumbleGunHit, COMMON.rumbleGunHit, 170); else this.input.rumble(COMMON.rumbleMslHit, COMMON.rumbleMslHit, 550, true); }
          break;
        case 'destroyed':
          at(e.cause === '墜毀' ? 'crash' : 'explosionBig', e.pos);
          if (e.killer === pl) this.hud.showBand('DESTROYED', 'ok');
          { // 第 45.20 版：爆炸的鏡頭震動、閃光；玩家擊落王牌、首領 → 頓格 0.3 秒（世界 30% 速度）
            const dd = e.pos.distanceTo(cam);
            if (dd < 1500) { this.camCtl.addShake(0.7 * (1 - dd / 1500)); this.blastFlash = Math.max(this.blastFlash, 0.32 * (1 - dd / 1500)); }
            const v: any = e.victim;
            if (e.killer === pl && v && (v.ace || v.boss) && !sim.cine) { this.hitStopT = 0.3; this.blastFlash = Math.max(this.blastFlash, 0.18); this.camCtl.addShake(0.6); }
          }
          break;
        case 'missileEnd':
          if (e.missile.owner === pl && e.missile.outcome !== 'hit') this.hud.showBand('MISSED', 'bad');
          else if (e.missile.owner === pl && e.missile.target && e.missile.target.alive) { const z = e.missile.hitPart; this.hud.showBand(z === 'cockpit' ? 'DIRECT HIT' : `HIT  ${HIT_ZONE_LABEL[z] || ''} ${Math.round((z === 'prox' ? e.missile.proxMul : HIT_ZONES[z] ?? 1) * 100)}%`, 'ok'); at('explHit', e.missile.pos); }
          break;
        case 'decoyed': if (e.by === pl) this.hud.showToast('熱焰彈誘開了來襲飛彈'); break;
        case 'lockOn': this.audio.play('lockOn'); break;
        case 'noFire': { const r = String(e.reason || ''); const info = r !== 'EMPTY' && r !== 'RELOADING'; this.audio.play(r === 'EMPTY' ? 'empty' : info && /^(SERAPH|SALVAGE)/.test(r) ? 'click' : 'deny'); if (info) this.hud.showToast(r, 1.6); break; }      // 第 44.19 版：特殊兵裝的訊息（模式切換、沒有後向鎖定、地形不安全）顯示在畫面上
        case 'order': this.audio.play(e.ok ? 'radio' : 'deny'); break;
        case 'wave': break;      // 由 AWACS 在 3～5 秒後通報
        case 'targetChange': this.audio.play('select'); break;
        case 'result': this.endSeq = { banner: -1, fadeAt: -1, black: -1, idleAt: -1 }; break;      // 音效與大字在結束演出時才出現（見下方「結束演出」）
        case 'music': if (e.hold) { this.music.holdLoop(); break; } this.music.play(e.cue, sim.result === 'defeat' && e.cue === 1 ? 0.6 : 1, e.fade || 0); break;      // 失敗時結尾的曲子從較低音量進場（第 44.32 版：結尾改用非戰鬥曲，見 mission-script.json result.music）
        // ---- 第 42 版：第二關
        case 'resupply': this.pendResupply = true; break;
        case 's2static': { this.audio.play('explosionBig'); const v = Math.min(1, this.settings.volume * (this.settings.voiceVolume ?? 1)); this.audio.radioStatic(e.sec || 2, v); break; }      // 第 43.12 版：RAVEN 1 失聯——巨響 → 雜訊 2 秒 → 斷訊
        case 's2lockTone': this.audio.lockTone(); break;      // 第 43.12 版：震盪束方向鎖定（Incoming!）時短促尖銳的鎖定蜂鳴
        case 's2fake': break;
        case 's2jam': break;      // 第 42.7 版：干擾開始不再有提示音（使用者的設計：只有假的飛彈來襲警告）
        case 's2ripple': { const d = pl.pos.distanceTo(sim.s2!.pos); if (d < 40000) this.audio.play('select'); break; }
        case 's2cloak': { const [d, pan] = this.spatial(e.pos); this.audio.playCloak(Math.min(5500, d * 3.28084 * 0.15), pan); break; }
        case 's2laser': at('tlsStart', e.pos); break;
        case 's2push': break;      // 第 42.12 版：Stingray 不用音爆（畫面與聲音都不要）
        case 's2beam': if (e.phase === 'fire') { this.audio.playShockwave(this.spatial(e.origin)[1]); const d = e.origin.distanceTo(cam); if (d < 20000) { this.camCtl.addShake(0.5 * (1 - d / 20000)); this.input.rumble(0.4, 0.6, 500); } } break;
        case 's2beamHit':
          if (e.target) this.sparkHits.set(e.target, sim.time);      // 第 43.35 版：打中後 10 秒機身冒火花
          if (e.target === pl) {
            this.beamHitAt = sim.time;
            // 第 43.35 版（使用者指定）：SYSTEM REBOOT 到畫面恢復（再 3 秒）期間的通訊雜訊，一開始很強，越來越弱
            if (sim.s2 && sim.s2.blackoutUntil > sim.time) this.audio.radioStatic(sim.s2.blackoutUntil - sim.time + 3, Math.min(1, this.settings.volume * (this.settings.voiceVolume ?? 1)) * 1.6, true);
            this.audio.play('hitMissile');
            this.camCtl.addShake(1.6);
            this.input.rumble(1, 1, 850, true);
            this.fx.explosion(pl.pos.clone().addScaledVector(pl.state.right, -pl.radius * 0.65), 0.65);
            this.fx.explosion(pl.pos.clone().addScaledVector(pl.state.fwd, -pl.radius * 0.6), 0.45);
            pl.tumble.addScaledVector(pl.state.fwd, 0.38).addScaledVector(pl.state.right, -0.22);
            sim.blasted.add(pl);
          }
          break;
        case 's2down': at('explBig', e.pos); at('crash', e.pos); this.camCtl.addShake(0.8); break;
        case 'objective': this.hud.setObjective(e.en); this.hud.showToast(`${e.en}｜${e.zh}`, 7); break;      // 波次的任務提示：至少 7 秒
      }
    }
    sim.events.length = 0;
    if (this.pendResupply) { this.pendResupply = false; this.resupplyOpen(); }
  }
  private pendResupply = false;

  // ------------------------------------------------------------------ 主迴圈
  readonly gpuCapture: GpuCapture;

  /** 第 44.04 版：記憶體統計（Chrome 的記憶體快照會把頁面撐爆，改用遊戲自己的統計） */
  exportMemCensus() {
    const out = { version: VERSION, at: new Date().toISOString(), mode: this.mode, mission: this.roster.settings.mission, simTime: this.sim?.time ?? null, s2: this.sim?.s2 ? { stage: this.sim.s2.stage, phase: this.sim.s2.phase } : null,
      ...memCensus(this, { threeCache: (THREE as any).Cache, perf: PERF, modelTemplates: __modelTemplates, terrain: __terrainMem() }) };
    console.log('[memCensus]', out);
    const blob = new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = 'Azure-Requiem-Memory-v' + VERSION + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  /** 第 44.81 版：卡頓記錄（最近 300 筆超過 50 ms 的格）＋環境資訊，下載成 JSON */
  exportStalls() {
    const pads = (navigator.getGamepads ? Array.from(navigator.getGamepads()) : []).filter(Boolean).map((p: any) => p.id);
    const m = (performance as any).memory;
    const out = { version: VERSION, at: new Date().toISOString(), mode: this.mode, ua: navigator.userAgent, wallNow: Math.round(performance.now() / 100) / 10, pads, hidDevices: (this.input.haptics as any).devs?.length ?? null, voice: this.settings.voice, heapMB: m ? Math.round(m.usedJSHeapSize / 1048576) : null, heapLimitMB: m ? Math.round(m.jsHeapSizeLimit / 1048576) : null, stalls: STALL.list };
    const blob = new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = 'Azure-Requiem-Stalls-v' + VERSION + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    this.hud.showToast('卡頓記錄已下載（' + STALL.list.length + ' 筆）');
  }
  /** 第 43.91 版（使用者指定）：完整效能錄製——CPU 各段、GPU 各 pass、數量、記憶體、長任務，一份 JSON */
  startPerf() { PERF.start(); if (this.gpuCapture.supported) this.gpuCapture.start(); this.perfLast = ''; PERF.tag('start ' + this.perfState()); }
  stopPerf() { PERF.stop(); if (this.gpuCapture.recording) this.gpuCapture.stop(); }
  private perfLast = '';
  private perfState() { const s = this.sim; return 'mode=' + this.mode + (s ? ' mission=' + this.roster.settings.mission + (s.s2 ? ' s2=' + s.s2.stage + '/p' + s.s2.phase + (s.s2.cloaked ? '/cloak' : '') : '') + (s.cine ? ' cine' : '') : '') + (this.fc.active ? ' freeCam' : '') + ' cam=' + this.camCtl.mode; }
  async exportPerf() {
    if (PERF.on) this.stopPerf();
    if (!PERF.frames.length) return;
    const gf = this.gpuCapture.supported ? await this.gpuCapture.collect() : [];
    const byT = new Map<number, any>(); for (const g of gf) byT.set(g.timestampMs, g);
    const frames = PERF.frames.map((f) => { const g = byT.get(f.t); return g ? { ...f, gpu: g.invalid ? 'invalid' : g.gpuMs, res: g.resolution, scene: g.scene } : f; });
    const gpuKeys = new Set<string>(); for (const g of gf) if (!g.invalid) for (const k in g.gpuMs) gpuKeys.add(k);
    const gstat: Record<string, any> = {};
    for (const k of gpuKeys) { const a = gf.filter((g) => !g.invalid).map((g) => g.gpuMs[k] ?? 0).sort((x, y) => x - y); const at = (p: number) => Math.round(a[Math.min(a.length - 1, Math.floor(p * (a.length - 1)))] * 1000) / 1000; gstat[k] = { avg: Math.round(a.reduce((x, y) => x + y, 0) / a.length * 1000) / 1000, p50: at(0.5), p95: at(0.95), max: at(1) }; }
    const out = {
      schema: 'azr-perf-1', version: VERSION, recordedAt: new Date().toISOString(), userAgent: navigator.userAgent, gpu: this.gpuName,
      gpuTimer: this.gpuCapture.supported, cores: navigator.hardwareConcurrency, deviceMemory: (navigator as any).deviceMemory,
      screen: { w: screen.width, h: screen.height, dpr: devicePixelRatio }, settings: this.settings, roster: this.roster.settings,
      notes: 'cpu 的各段是 ms；巢狀的段（例如 sim.ai 在 sim 裡面、view.fx 在 view 裡面）會同時計入外層。frame = 這一幀主迴圈的 CPU 總時間；dt = 幀間隔。gpu = 各繪圖 pass 的 GPU 時間（不重疊）。',
      summary: { ...PERF.summary(), gpu: gstat }, marks: PERF.marks, frames,
    };
    const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = 'Azure-Requiem-Perf-v' + VERSION + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  exportGpuCapture() {
    return this.gpuCapture.export({ version: VERSION, gpu: this.gpuName, quality: this.settings.quality,
      weather: this.roster.settings.weather, mission: this.roster.settings.mission });
  }

  /** 第 44.11 版（使用者指定）：解放 60 FPS 上限（除錯面板開關；只在這次開啟網頁期間有效） */
  uncapFps = false;
  /**
   * 第 45.66 版：幀間隔的節拍器（只在高更新率螢幕、而且只在遊戲進行中生效）。
   *   量到的現象（使用者電腦 240 Hz、第三關淡水河口、強制體積雲）：顯示卡一幀要 21 毫秒時，原本的 60 FPS 上限照樣每 16.7 毫秒送一幀，
   *   而且慢了一幀之後下一幀馬上補送（間隔 8～12 毫秒），指令在顯示卡前面越積越多，瀏覽器只好把下一幀整個延後——
   *   畫面間隔變成 8、12、12、38、54 毫秒這樣忽快忽慢（108 秒裡超過 33 毫秒的有 983 幀），平均幀率沒變但看起來一頓一頓。
   *   做法：瀏覽器延後送幀（主執行緒閒著、下一個畫面更新卻晚到）就把間隔加長一點；一段時間沒再發生就慢慢縮回 16.7 毫秒。
   *   間隔會停在顯示卡實際跟得上的速度附近，每幀間隔一致。顯示卡跟得上 60 FPS 時間隔一直是 16.7 毫秒，和原本完全相同。
   *   paceTick = 螢幕更新一次的間隔（量出來的）；paceI = 目前的幀間隔。localStorage azr.pace = '0' 可關閉
   */
  paceOn = (() => { try { return localStorage.getItem('azr.pace') !== '0'; } catch { return true; } })();
  paceI = 1000 / 60; paceTick = 1000 / 60; paceStalls = 0;
  private paceRaf = 0; private paceEnd = 0; private paceSince = 1e9; private paceWin = 1e9; private paceWinPrev = 1e9; private paceWinN = 0;
  private loop = (tms: number) => {
    requestAnimationFrame(this.loop);
    if (this.cloudViewDead || this.gpuDead) return;      // 體積雲預覽器：顯示卡被重啟過就不再畫（恢復後 three 會把所有大著色器重編一次，又卡兩三分鐘、常再被殺），請使用者重新整理
    // 螢幕更新間隔：取最近看到的最小值（偶爾慢慢往上漂，換螢幕後能重新量）
    //   每 240 次回呼取一次最小間隔；兩段取小的（約 1～8 秒的範圍）。整段都沒有「沒畫、直接跳過」的回呼時量不到，估計值會變大，節拍器就暫時不作用
    if (this.paceRaf) { const d = tms - this.paceRaf; if (d > 2 && d < this.paceWin) this.paceWin = d; if (++this.paceWinN >= 240) { this.paceTick = Math.min(this.paceWin, this.paceWinPrev); this.paceWinPrev = this.paceWin; this.paceWin = 1e9; this.paceWinN = 0; } else if (d > 2 && d < this.paceTick) this.paceTick = d; }
    if (this.bench && this.bench.t0 && this.paceRaf && this.bench.raf.length < 4000) this.bench.raf.push(tms - this.paceRaf);
    this.paceRaf = tms;
    const adaptive = this.paceOn && !this.uncapFps && this.mode === 'playing' && this.paceTick < 9;
    if (adaptive) {
      // 上一次回呼結束後主執行緒是閒的，下一次畫面更新卻晚了超過 1.5 個更新間隔才來 = 瀏覽器在等顯示卡
      //   剛發生過（20 幀內）又發生 = 真的跟不上，一次加 1 毫秒；零星發生（也可能是記憶體回收等其他工作造成的）只加 0.5 毫秒
      if (this.paceEnd && tms - this.paceEnd > this.paceTick * 1.5 + 1) { this.paceI = Math.min(1000 / 30, this.paceI + (this.paceSince < 20 ? 1 : 0.5)); this.paceSince = 0; this.paceStalls++; }
    } else if (!this.paceOn || this.uncapFps || this.mode !== 'playing') this.paceI = 1000 / 60;
    const frameMs = adaptive ? this.paceI : 1000 / 60;
    if (!this.uncapFps && tms + 0.08 < this.nextFrameAt) { this.paceEnd = performance.now(); return; }      // 第 44.11 版（使用者指定）：除錯面板可以解放 60 FPS 上限（跟著螢幕更新率跑）
    // 慢了的那一幀之後：原本馬上補一幀；節拍器生效時至少隔一個幀間隔（少半個螢幕更新間隔的容許誤差）
    this.nextFrameAt = this.uncapFps ? tms : this.last ? Math.max(this.nextFrameAt + frameMs, adaptive ? tms + frameMs - this.paceTick * 0.5 : tms) : tms + frameMs;
    if (adaptive && this.paceI > 1000 / 60) { this.paceSince++; this.paceI = Math.max(1000 / 60, this.paceI - Math.min(0.1, 0.008 * (1 + this.paceSince / 30))); }
    const fc0 = performance.now();
    try { this.frame(tms); } finally { this.paceEnd = performance.now(); }
    if (this.bench) this.benchRecord(tms, this.paceEnd - fc0);
  };
  private frame = (tms: number) => {
    PERF.beginFrame(tms, this.sim?.time);      // 第 43.91 版：效能錄製
    STALL.begin(tms); this.loopT0 = performance.now();
    if (PERF.on) { this.renderer.info.autoReset = false; this.renderer.info.reset(); }
    this.checkSize();
    this.gpuCapture.frame(tms, this.mode === "playing", this.sim?.time);
    const real = Math.min(0.1, Math.max(0.001, (tms - this.last) / 1000 || 0.016));
    this.lastReal = real;
    this.last = tms;
    this.fps += (1 / real - this.fps) * 0.05;
    // 每秒的平均 FPS（右上角顯示）
    this.fpsAcc += real; this.fpsN++; this.fpsT += real;
    if (this.fpsT >= 1) {
      const avg = this.fpsN / this.fpsAcc; this.fpsShow = avg; this.fpsAcc = 0; this.fpsN = 0; this.fpsT = 0;
      this.updateFpsEl(avg);
      // 第 45.67 版（導演指定）：拿掉所有自動降級（體積雲減半 → 改用一般立體雲 → 立體雲減半、一般立體雲的動態解析度）。
      //   改用體積雲以外的雲要把約 60 個著色器重新編譯，實測那一幀卡了 21 秒；而且降了就不會升回來，玩家也不知道設定被改了。
      //   畫質改由玩家自己選，或在設定頁跑「效能測試」看建議（套不套用由玩家決定）。解析度固定 = 設定的繪製解析度
      //   第 45.80 版（導演指定）：不主動提示「畫面不夠順」（45.67 加的低 FPS 提示拿掉）。效能測試只在玩家自己到設定頁按的時候跑
    }
    this.applyRenderScale();
    PERF.pb('input'); const f = this.input.poll(real); PERF.pe('input');
    if (this.bench) this.benchTick(tms);
    this.setLoading(this.launchPending || this.waitingModels || (this.mode === 'playing' && this.introT >= 0 && (this.fxWarm > 0 || this.compilingSortie !== null)));
    if (this.fpsEl && this.fpsEl.style.display !== 'none' && !this.fpsOn()) this.fpsEl.style.display = 'none';      // 46.70：進入讀取畫面當下就藏（不等每秒一次的更新）
    // 出擊淡入：畫面 2.2 秒從黑漸亮；聲音 3 秒漸大（暫停中不前進）
    if (this.introT >= 0 && this.mode !== 'paused' && this.fxWarm === 0 && this.compilingSortie === null) {
      this.introT += Math.min(real, 0.1);
      const sm = (x: number) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
      const kv = sm(this.introT / 2.2), ka = sm(this.introT / 3);
      if (!this.endSeq || this.endSeq.black < 0) this.fadeEl.style.opacity = String(1 - kv);
      this.audio.setIntro(ka); this.music.intro = ka;
      if (this.introT >= 3) { this.introT = -1; this.audio.setIntro(1); this.music.intro = 1; }
    }
    this.music.onCueEnd = (c) => c === 9 ? (this.sim && this.sim.s2 && this.sim.s2.wave2Active ? 3 : [1, 10]) : c === 12 ? 1 : 0;      // 第 44.34 版：第二波已結束 → 09 用 10 秒淡出回 04      // 第 44.33 版：09 播完時第二波還在打 → 06，否則 → 04；13 自己播完 → 04
    this.music.fullTarget = this.sim && this.mode !== 'menu' && this.sim.s2 && this.sim.s2.musicFull ? 1 : 0;      // 第 44.32 版（使用者指定）：ANZU 墜機動畫期間音樂音量 1.0
    { // 45.51（導演指定）：第三關 Hastur 的聲音干擾：整個遊戲（音效、台詞、介面音、音樂）靜音後斷斷續續恢復；暫停、選單、結算時一律正常音量
      const m3 = this.sim && this.sim.m3 && !this.sim.freeFlight && this.mode === 'playing' ? this.sim.m3 : null;
      const dk = m3 ? m3.deaf : 1;
      this.audio.setDeaf(dk); this.music.deaf = dk;
    }
    this.music.setDuck(this.radio.storySpeaking); STALL.time('music', () => this.music.update(real));
    if (f.debug) this.debug.toggle();
    const sim = this.sim;
    let dt = 0;

    const fcOn = !!((this.cheats.freeCam || this.range) && this.mode === 'playing' && sim);
    if (fcOn && !this.fc.active) {
      this.radio.setPaused(true);
      this.fc.begin(this.camCtl.camera);
      // 第 41.37 版：空拍機模式下飛機凍結：速度暫時當作 0（飛彈導引與前置量才會對準靜止的飛機），結束時還原
      if (sim) for (const ac of sim.entities) { const a = ac as any; a.droneVel = ac.vel.clone(); a.droneSpeed = ac.state.speed; ac.vel.set(0, 0, 0); ac.prevVel.set(0, 0, 0); ac.accel.set(0, 0, 0); }
    }
    if (!fcOn && this.fc.active && this.mode === 'playing') {
      this.radio.setPaused(false);
      this.fc.end(); this.drone.reset();
      if (sim) { sim.extraBeams.length = 0; for (const ac of sim.entities) { const a = ac as any; if (a.droneVel) { ac.vel.copy(a.droneVel); ac.prevVel.copy(a.droneVel); ac.state.speed = a.droneSpeed; a.droneVel = null; } } }
    }
    if (fcOn && sim && this.range) {
      // 第 41.45 版：打靶場。空拍機的移動方式，畫面上是一架 F-14，鏡頭在機後；兵裝同空拍機（全部、無限、沒有冷卻）
      if (f.pause) this.pause();
      else {
        this.feedDroneTouch(); this.fc.update(real, this.input);
        const fdt = Math.min(real, 0.05) * this.debug.timeScale, pl = sim.player, fc = this.fc;      // 第 44.18 版：世界速度（鏡頭照常）
        { const fl = Math.max(0, terrainHeight(fc.pos.x, fc.pos.z)) + 9; if (fc.pos.y < fl) { fc.pos.y = fl; if (fc.vel.y < 0) fc.vel.y = 0; } }      // 機腹不要貼進地面、海面
        // 機身姿態：機頭朝鏡頭的方向，轉向時微微壓坡度（純視覺）
        let dy = fc.yaw - this.rangeYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); this.rangeYaw = fc.yaw;
        this.rangeBank += (THREE.MathUtils.clamp(-dy / Math.max(fdt, 1e-3) * 0.45, -0.75, 0.75) - this.rangeBank) * Math.min(1, fdt * 5);
        const st = pl.state;
        st.pos.copy(fc.pos); st.vel.copy(fc.vel); st.speed = fc.vel.length();
        st.quat.setFromEuler(this._rangeE.set(fc.pitch, fc.yaw, this.rangeBank, 'YXZ'));
        st.fwd.set(0, 0, -1).applyQuaternion(st.quat); st.up.set(0, 1, 0).applyQuaternion(st.quat); st.right.set(1, 0, 0).applyQuaternion(st.quat);
        st.throttle = 0.55; st.abVis = 0; st.afterburner = false;
        sim.time += fdt;
        if (f.weaponNext) { this.drone.cycle(); this.audio.play('click'); }
        // 瞄準：從機頭射向畫面中央（鏡頭前方 1.5 公里處）
        const camF = this._fxw2.set(0, 0, -1).applyQuaternion(this._rangeQ.setFromEuler(this._rangeE.set(fc.pitch, fc.yaw, 0, 'YXZ')));
        const aimPt = this._fxw.copy(fc.pos).addScaledVector(camF, -34).add(this._rangeUp.set(0, 8, 0)).addScaledVector(camF, 1534);
        const dir = aimPt.sub(st.pos).normalize(); this.rangeAim.copy(dir);
        this.droneSnd -= fdt;
        this.drone.update(fdt, sim, st.pos, dir, f.gun, f.fire, f.fireHeld, (n) => { if (this.droneSnd <= 0) { this.audio.play(n); this.droneSnd = 0.09; } });
        sim.extraBeams.length = 0;
        if (this.drone.beam.on || this.drone.beam.power > 0.01) sim.extraBeams.push({ s: this.drone.beam.start, e: this.drone.beam.end, surf: this.drone.beam.surf, power: this.drone.beam.power });
        sim.stepDrone(fdt); this.dispatch();      // 46.61：空拍機模式裡核爆的衝擊波也前進（建築照樣倒）
        this.range.update(fdt);
        this.fxDt = fdt;
      }
    } else if (fcOn && sim) {
      // 自由鏡頭：遊戲暫停（模擬不前進），鏡頭像空拍機一樣移動
      if (f.pause) this.pause();
      else {
        this.feedDroneTouch(); this.fc.update(real, this.input);
        // 第 41.37 版：空拍機的武器。飛機都凍結在原地，只有射出去的東西（飛彈、砲彈、電磁砲、雷射）照常移動、命中
        const fdt = Math.min(real, 0.05) * this.debug.timeScale;      // 第 44.18 版：世界速度（鏡頭照常）
        if (f.weaponNext) { this.drone.cycle(); this.audio.play('click'); }
        const cam0 = this.camCtl.camera;
        this.droneSnd -= fdt;
        this.drone.update(fdt, sim, this.fc.pos, cam0.getWorldDirection(this._fxw2), f.gun, f.fire, f.fireHeld, (n) => { if (this.droneSnd <= 0) { this.audio.play(n); this.droneSnd = 0.09; } });
        sim.extraBeams.length = 0;
        if (this.drone.beam.on || this.drone.beam.power > 0.01) sim.extraBeams.push({ s: this.drone.beam.start, e: this.drone.beam.end, surf: this.drone.beam.surf, power: this.drone.beam.power });
        sim.stepDrone(fdt); this.dispatch();      // 46.61：空拍機模式裡核爆的衝擊波也前進（建築照樣倒）
        this.fxDt = fdt;
      }
    } else if (this.mode === 'playing' && sim) {
      if (f.pause && !this.camDir.active) this.pause();      // 第 44.93 版：鏡頭導演使用中，Esc 只解除滑鼠鎖定
      else {
        PERF.pb('control'); this.control(f); PERF.pe('control');
        dt = (this.debug.fixedDt > 0 ? this.debug.fixedDt : Math.min(real, 0.05)) * this.debug.timeScale * this.hsScale; this.hitStopT = Math.max(0, this.hitStopT - real);      // 第 45.20 版：頓格
        if (this.camDir.active) { if (sim.s2?.sinking) dt = this.camDir.worldDt(real); else this.camDir.close(); }      // 第 44.93 版：鏡頭導演控制世界時間
        // 第 43.55 版（使用者回報：第一關開場演出，玩到一半重開時鏡頭角度不同）：出擊後黑畫面還在預熱、編譯的那幾格，模擬原本照常前進，
        //   演出也跟著播——每次編譯的時間不同，畫面亮起時演出播到的位置就不同。預熱、編譯完成之前模擬不前進，演出一律從 0 秒開始
        if (this.fxWarm > 0 || this.compilingSortie !== null) dt = 0;
        const steps = dt <= 0 ? 0 : dt > 1 / 45 ? 2 : 1;
        PERF.pb('radio'); this.radio.timeScale = this.debug.timeScale; this.radio.update(dt, sim); PERF.pe('radio');
        updateTestUavs(sim);      // 第 44.18 版：除錯面板的測試 UAV
        this.beamSparks(dt);
        PERF.pb('sim');
        for (let i = 0; i < steps; i++) {
          // 第 41.67 版：定住玩家的飛機（測試用）：每一步之後把位置、姿態、速度放回去
          const fz = this.cheats.freezePlayer && sim.player.active ? sim.player.state : null;
          if (fz) { this._fzP.copy(fz.pos); this._fzQ.copy(fz.quat); this._fzV.copy(fz.vel); }
          if (sim.s2) { sim.s2.crashCloudBase = this.world.clouds.layerBase || 2700; sim.s2.crashCloudBaseFt = this.volOn && this.vol ? this.vol.visibleBaseFt : ((VOL_WEATHER as any)[this.atmosphere.weather]?.baseFt ?? 2700); }      // 第 44.90 版：體積雲用畫面上實際看得到的雲底      // 第 44.87 版：墜機動畫從目前天氣的雲底上方 500 ft 開始
          sim.step(dt / steps); this.dispatch();
          if (fz) { fz.pos.copy(this._fzP); fz.quat.copy(this._fzQ); fz.vel.copy(this._fzV); fz.fwd.set(0, 0, -1).applyQuaternion(fz.quat); fz.up.set(0, 1, 0).applyQuaternion(fz.quat); fz.right.set(1, 0, 0).applyQuaternion(fz.quat); }
          sim.player.cmdFire = false; sim.player.cmdFlare = false;     // 單次觸發的指令只在第一個子步生效
        }
        PERF.pe('sim'); PERF.count('simSteps', steps);
        // 持續性震動：後燃器（微弱）、High-G（稍強）；飛彈警報是間歇的脈衝
        {
          const st = sim.player.state, alive = sim.player.alive && !sim.cine && !sim.s2?.crashCameraActive;      // 第 43.02 版：演出中手把不震動（第 44.80 版：墜機動畫也是）
          let cw = 0, cs = 0;
          if (alive && st.afterburner) { cw = COMMON.rumbleAB; cs = COMMON.rumbleAB * 0.3; }
          if (alive && st.highG) { cw = Math.max(cw, COMMON.rumbleHG); cs = Math.max(cs, COMMON.rumbleHG * 0.75); }
          this.input.haptics.setContinuous(this.settings.vibration ? cw : 0, this.settings.vibration ? cs : 0);
          this.rumbleT -= real;
          if (this.rumbleT <= 0 && alive) { this.rumbleT = 0.36; if (sim.player.incoming.length) this.input.rumble(0.3, 0.15, 110); }
          // DualSense 自適應扳機：L2／R2 在 High-G 門檻前有一道阻力牆
          if (alive) this.input.haptics.setTriggers(trigWall(COMMON.trigWall, COMMON.trigWallL), trigWall(COMMON.trigWall, COMMON.trigWallR));
          else this.input.haptics.setTriggers(trigOff(), trigOff());
        }
        // 結束演出（第 41.9 版，參考 AC8；第 41.44 版依使用者指定調整節奏）：
        //   勝負確定後照常飛行，先安靜 5 秒 → 結尾的無線電（擊落 Tyrant 時：遺言 → AWACS 與僚機）
        //   → 全部講完再 5 秒 → 畫面中央出現 MISSION COMPLETE／FAILED 與音效
        //   → 再 5 秒，畫面在 2.5 秒內漸漸變黑，音效、無線電與音樂一起淡出 → 全黑後停止所有聲音 → 戰果報告
        if (sim.result && this.endSeq) {
          const win = sim.result === 'victory', el = sim.time - sim.resultTime, q = this.endSeq;
          const stingrayEnd = win && !!sim.s2?.sinking;
          const quiet = this.testMode ? 0.5 : 5, after = this.testMode ? 1 : 5, maxW = this.testMode ? 3 : 60, fade = this.testMode ? 0.8 : 2.5;
          if (el >= quiet + 0.6 && this.radio.idle) { if (q.idleAt < 0) q.idleAt = el; } else q.idleAt = -1;
          if (q.banner < 0 && (stingrayEnd || (q.idleAt >= 0 && el - q.idleAt >= after) || el >= maxW)) {
            q.banner = el;
            this.hud.showMissionEnd(win ? 'MISSION ACCOMPLISHED' : 'MISSION FAILED', win ? (sim.resultReason === '敵機全數擊墜' ? 'ALL TARGETS DESTROYED' : 'PRIMARY TARGETS DESTROYED') : sim.resultReason, win);
            this.audio.play(win ? 'victory' : 'defeat');
          }
          if (q.banner >= 0 && q.fadeAt < 0 && el >= q.banner + (stingrayEnd ? 2.1 : this.testMode ? 1.5 : 5)) q.fadeAt = el;
          if (q.fadeAt >= 0 && q.black < 0) {
            const k = Math.min(1, (el - q.fadeAt) / (stingrayEnd ? 0.9 : fade)), v = 1 - k;
            this.fadeEl.style.transition = 'none'; this.fadeEl.style.opacity = k.toFixed(3);
            this.audio.setIntro(v); this.music.intro = v;
            if (k >= 1) {
              q.black = el;
              this.audio.stopAll(); this.music.cut(); this.radio.stop();
              this.hud.clearMissionEnd();
              this.audio.setIntro(1); this.music.intro = 1;      // 聲音已全部停止：音量倍率還原，戰果報告的音效照常
            }
          }
          if (q.black >= 0 && el >= q.black + (stingrayEnd ? 0 : 0.6)) {
            this.endSeq = null;
            this.mode = 'result'; this.input.preventKeys = false;
            this.renderer.domElement.style.visibility = 'hidden';
            this.screens.show('result');
            this.fadeEl.style.transition = 'opacity 0.8s'; this.fadeEl.style.opacity = '0';
          }
        }
      }
    } else {
      this.input.haptics.setContinuous(0, 0); this.input.haptics.setTriggers(trigOff(), trigOff());      // 選單、暫停、結算：停止持續震動，扳機回到原位
      // 選單中：手把 × 觸發主要按鈕；暫停畫面按 Options 繼續
      const padPrimary = this.input.padConnected && f.gun && !this.input.keys.has('Space');
      if (this.mode === 'paused' && f.pause && this.screens.current === 'pause') this.resume();
      else if (padPrimary && !this.prevPadPrimary) { this.audio.start(); this.music.unlock(); this.screens.primary(); }      // 第 42.12 版：用手把操作選單時也嘗試啟動聲音（瀏覽器允許的話）
      this.prevPadPrimary = padPrimary;
      STALL.time('screens', () => this.screens.tick(real));
    }

    if (this.touch) {
      this.touch.mode = (this.settings as any).controlMode || 'auto';      // 第 45.03 版：設定的操作方式
      this.touch.setVisible(this.mode === 'playing' && !this.endSeq, this.demo || !!this.sim?.cine || !!this.sim?.s2?.crashCameraActive);      // 第 45.30 版：演出中也留暫停鈕（觸控螢幕沒有 Esc 可按）
      // 第 41.57 版：空拍機（含打靶場）用自己的觸控配置
      const droneT = this.touch.active && this.fc.active;
      this.touch.setDrone(droneT);
      if (droneT) this.touch.setSpeedLabel('x' + [1, 4, 20, 100, 300][this.fc.step]);
    }
    // ---- 繪製 ----
    const cam = this.camCtl.camera;
    // 畫面被不透明的頁面整個蓋住時不畫 3D 場景：選單裡的其他頁面、戰果報告（第 41.9 版：讓重播動畫順暢）
    // 第 43.39 版（使用者回報：開遊戲時常停在只有底色與左下角文字的畫面，沒有標題圖、沒有音樂）：
    //   標題畫面是整張不透明的圖，背後卻還在畫完整的 3D 場景（含體積雲）。第一次畫要建立、編譯大量東西，主執行緒卡住好幾秒，
    //   標題圖、動畫、音樂都要等它畫完才出得來。選單模式的所有頁面（含標題、離開）都不畫 3D，畫布也藏起來
    const covered = this.mode === 'menu' || this.mode === 'result';
    // 第 41.28 版：結算畫面期間把遊戲畫布藏起來。之前畫布只是不再更新、還留著最後一格，
    // 黑幕淡出時重播畫面還沒畫出來的那幾格，就會透出關卡最後的遊戲畫面
    {
      const hide = this.mode === 'result' || this.mode === 'menu' ? 'hidden' : '';
      if (this.renderer.domElement.style.visibility !== hide) this.renderer.domElement.style.visibility = hide;
    }
    if (sim && this.mode !== 'menu' && !covered) {
      PERF.pb('camera');
      // 第 44.23 版（使用者回報）：除錯的世界速度不影響鏡頭操作（只還原 debug 的倍率，其他慢動作照舊）
      this.camCtl.update(this.mode === 'playing' ? Math.max(dt / Math.max(0.001, this.debug.timeScale * this.hsScale), 0.0001) : 0.0001, sim.player, f.lookX, f.lookY, f.trackHeld,
        this.w / this.h, sim.freeFlight && !!sim.player.ai?.demo, this.debug.bossCam ? this.bossCamTarget(sim) : null);
      PERF.pe('camera');
      if (this.range && this.fc.active) {
        // 打靶場：機後鏡頭（不隨坡度滾轉）
        const c = this.camCtl.camera as THREE.PerspectiveCamera, fc = this.fc;
        c.quaternion.setFromEuler(this._rangeE.set(fc.pitch, fc.yaw, 0, 'YXZ'));
        this._fxw2.set(0, 0, -1).applyQuaternion(c.quaternion);
        c.position.copy(fc.pos).addScaledVector(this._fxw2, -34).add(this._rangeUp.set(0, 8, 0));
        c.up.set(0, 1, 0); c.fov = 60; c.aspect = this.w / this.h; c.near = 1; c.updateProjectionMatrix(); c.updateMatrixWorld(true);
      } else if (this.fc.active) this.fc.apply(this.camCtl.camera, this.w / this.h);
      if (sim.cine && !this.fc.active) this.cineCamera(cam as THREE.PerspectiveCamera, sim, dt);
      else { this.cineFwd = null; this.cineRig = null; }
      if (sim.s2?.crashCameraActive && !this.fc.active) {
        const boss = sim.s2;
        const elapsed = boss.crashElapsed;
        if (elapsed < 0) this.glideCam(boss, cam as THREE.PerspectiveCamera);
        else if (this.camDir.active) this.camDir.applyCamera(cam as THREE.PerspectiveCamera, real, this.w / this.h);      // 第 44.93 版：鏡頭導演
        else this.crashCamera(boss, cam as THREE.PerspectiveCamera, sim.time, dt);      // 第 44.87 版（使用者指定）：新的墜機鏡頭（三段）
      }
      this.crashSound(sim, dt);      // 第 44.98 版：墜機動畫的引擎聲、小爆炸、水聲（都普勒、距離音量）
      if (!this.fc.active && !sim.cine && !sim.s2?.crashCameraActive) sim.viewDir = cam.getWorldDirection(sim.viewDir || new THREE.Vector3());      // 畫面中央的方向：選目標時用
      // 第 42.15 版（使用者指定）：作弊「停止所有物件」連特效也一起凍結——煙、火花、碎片、爆炸、核爆、雲的變化、海浪、雨、畫面折射的晃動
      const frz = !!sim.cheats.freezeAll; this.post.frozen = frz;
      this.updateNuke(frz ? 0 : this.fc.active ? this.fxDt : dt, cam as THREE.PerspectiveCamera);
      this.applyNukeScars();
      { const nose = this.camCtl.mode === 'nose'; NEAR_FADE.value.set(nose ? 12 : 2, nose ? 30 : 6); }      // 第 41.86 版
      PERF.pb('view');
      this.view.update(sim, this.fc.active ? this.fxDt : dt, this.camCtl.mode === 'nose' && sim.player.alive && !this.range && !sim.cine && !sim.s2?.crashCameraActive, cam.position); this.fxDt = 0; PERF.pe('view');
      // 第 41.28 版：出擊後頭幾格（畫面還是全黑）把每種特效在鏡頭前方 1.5 公里放一次（此時畫面全黑；在鏡頭後方的話有些特效不會送出繪製、不會編譯），用實際的管線畫（編譯體積雲模式用的著色器版本），之後清掉
      if (this.fxWarm > 0 && this.fxWarmGo) {
        if (this.fxWarm === this.fxWarmN) { emitAllFx(this.fx, cam.getWorldDirection(this._fxw).multiplyScalar(1500).add(cam.position)); this.post.setWaves(cam as THREE.PerspectiveCamera, []); if (this.vol && this.volOn) this.vol.adopt(); }
        // 第 41.34 版：每一種飛機（機種＋陣營＋塗裝）也在鏡頭前方用實際的管線畫一次：近距離的飛機是另外直接畫到畫面上（色調對應、霧都不同），
        //   海面倒影又是另一份材質。之前只預熱了「畫到暫存畫面」的版本，敵機第一次飛近時要現場編譯，卡 0.2～3 秒
        if (this.fxWarm === this.fxWarmN) {
          const seen = new Set<string>(); this._warmAc.length = 0;
          for (const ac of sim.aircraft) { const k = ac.def.id + '|' + ac.faction + '|' + (ac.loadout.paint || ''); const m = this.view.models.get(ac.id); if (m && !seen.has(k)) { seen.add(k); this._warmAc.push(m.group); } }
          if (this._warmGrp) for (const g of this._warmGrp.children) this._warmAc.push(g);
          for (const g of this._warmFuture) this._warmAc.push(g);      // 第 43.15 版：之後才出場的機種與塗裝
          for (const g of this._warmPool) this._warmAc.push(g);      // 第 44.47 版：預先建好的無人機
        }
        {
          const per = VolumetricSky.MAX_OVERLAYS - 1, k = this.fxWarmN - this.fxWarm, list = this._warmAc.slice(k * per, k * per + per);
          cam.getWorldDirection(this._fxw);
          const rx = -this._fxw.z, rz = this._fxw.x;
          list.forEach((g, i) => { g.visible = true; g.position.copy(cam.position).addScaledVector(this._fxw, 180 + i * 35).add(this._fxw2.set(rx * ((i % 3) - 1) * 30, -15, rz * ((i % 3) - 1) * 30)); g.updateMatrixWorld(true); });
          // 第 43.15 版：ANZU 在登場動畫裡改成「最後才畫上去」（見 overlays），這個版本的著色器也要先編譯：第一格放在鏡頭前 2.5 公里畫一次
          //   （位置、可見度在下一格 StingrayView.update 就還原）
          const sv = this.view.stingray;
          if (sim.s2 && sv) sv.frontExclude = [...this.fx.stingraySpray.objects];
          if (sim.s2 && sv) sv.warmMask(this.renderer, cam, [this.fx.beamObj, this.fx.tracers, sv.beam, sv.beamCore, ...(this.fx.poolObjects as THREE.Points[])], this.view.root);      // 迷彩遮罩用的擦除材質
          if (k === 0 && sim.s2 && sv && sv.root) {
            sv.root.visible = true; sv.root.position.copy(cam.position).addScaledVector(this._fxw, 2500); sv.root.updateMatrixWorld(true);
            list.push(sv.root);
          }
          this._warmOv = list.length ? list : null;
          if (this.fxWarm === 2) { const all = [...this._warmAc]; for (const m of this.view.models.values()) all.push(m.group); this.shadows.warmSilhouettes(all); }      // 45.97：遠處影子的剪影（每種機體各畫一次）
        }
        if (--this.fxWarm === 0) {
          this.fx.setTracers([]); this.fx.setSlugs([], 0.016); this.fx.setBeams([], 0.016); this.fx.clear(); this._warmOv = null; this._warmAc.length = 0;
          if (this._warmGrp) { this._warmGrp.removeFromParent(); this._warmGrp = null; }
          for (const g of this._warmPool) g.visible = false; this._warmPool = [];
          for (const g of this._warmFuture) g.visible = false; this._warmFuture = [];
          this.view.clearWarm();
        }
      }
      // 遠處的影子（海面、地面、艦艇甲板、雲）：一般立體雲模式才投到雲上（體積雲的形狀不一樣）
      if (this.settings.quality !== 'low') {
        this.shadows.cloudDensity = this.volOn ? null : (p: THREE.Vector3) => this.world.clouds.densityAt(p);
        this.shadows.cloudBand = [this.world.clouds.layerBase, this.world.clouds.layerTop];
        for (const m of this.view.models.values()) m.group.updateMatrixWorld();
        this.shadows.update(sim, this.world.sunDir, cam.position, this.view.models);
      } else this.shadows.group.visible = false;
    } else if (!covered && this.cloudView) {
      // 體積雲預覽器：空拍機鏡頭
      const fc = this.fc;
      if (!fc.active) { fc.begin(cam); fc.pos.set(0, 3048, 0); fc.vel.set(0, 0, 0); fc.yaw = 0; fc.pitch = 0; fc.step = 3; }
      fc.update(real, this.input); fc.apply(cam, this.w / this.h);
      if (this.vol && this.volOn && !this.cloudAdopted) { this.cloudAdopted = true; this.vol.adopt(); this.vol.resetHistory(); }
      this.updateNuke(real, cam as THREE.PerspectiveCamera);
      this.fx.update(real, cam.position);
    } else if (!covered) {
      // 主選單背景：繞著島嶼緩慢盤旋
      this.menuT += real;
      const isl = ISLANDS[0], a = this.menuT * 0.035;
      cam.position.set(isl.x + Math.cos(a) * 15000, 2400, isl.z + Math.sin(a) * 15000);
      cam.up.set(0, 1, 0); cam.lookAt(isl.x, 900, isl.z);
      cam.fov = 55; cam.aspect = this.w / this.h; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
      this.fx.update(0, cam.position);
    }
    if (!covered) {
      this.syncVol();
      this.world.shadowAt = sim && sim.player.alive ? sim.player.pos : null;
      this.world.seaPaused = this.mode === 'paused';
      if (this.vol && ((this.mode === 'playing' && sim && !sim.cheats.freezeAll) || this.mode === 'cloud')) this.vol.tickSky(real, this.atmosphere.displayHour);      // 雲型 v2 第十九輪：晴天樣貌隨時間變換
      if (((this.mode === 'playing' && sim && !sim.cheats.freezeAll) || this.mode === 'cloud') && this.atmosphere.update(real)) {
        const air = this.atmosphere;
        this.world.transitionWeather(air.weatherFrom, air.weather, air.weatherMix, air.displayHour, air.solarMix);
        if (this.vol) this.world.volTop = this.vol.transitionWeather(air.weatherFrom, air.weather, air.weatherMix, this.world.sunDir);
        const humidity = { clear: 0.8, cloudy: 1, dusk: 0.8, storm: 1.25 };
        this.fx.humidity = humidity[air.weatherFrom] + (humidity[air.weather] - humidity[air.weatherFrom]) * air.weatherMix;
      }
      this.world.viewHeight = this.renderer.domElement.height;
      // 第 43.43 版（使用者指定：墜機動畫中雨絲要跟著鏡頭的方向與速度）：過場鏡頭（墜機動畫、劇情演出）時用鏡頭自己的移動速度；
      //   一般遊戲照舊用玩家飛機的速度。鏡頭換位置（一格移動超過 2 km/s）不算速度
      {
        const cp = cam.position, cv = this._camVel;
        if (this._camPrevOk && real > 1e-4) {
          _crashTmp.subVectors(cp, this._camPrev).multiplyScalar(1 / real);
          if (_crashTmp.length() < 2000) cv.lerp(_crashTmp, Math.min(1, real * 8)); else cv.set(0, 0, 0);
        }
        this._camPrev.copy(cp); this._camPrevOk = true;
      }
      const cineCam = !!sim && (!!sim.cine || !!sim.s2?.crashCameraActive);
      const rainVel = cineCam && this.mode === 'playing' ? this._camVel : sim && this.mode === 'playing' && sim.player.alive ? sim.player.state.vel : null;
      // 47.14（導演 12-18：「你怎麼把anzu的軌跡也拉到20000ft高度了????」）：47.12 只搬雲（陰雨雲頂 11,000 → 20,000 ft），ANZU 尾流不跟。
      //   體積雲模式固定 WAKE_TOP_FIXED（47.15 起 20,000 ft，導演指定）；一般立體雲模式照舊貼立體雲的雲層頂（47.12 沒改那邊）
      WAKE_TOP.value = this.world.volumetric ? WAKE_TOP_FIXED : (this.world.clouds.layerTop || WAKE_TOP.value);      // 原本（44.58）：this.world.cloudTop || WAKE_TOP.value
      PERF.pb('world'); this.world.update(cam, sim && sim.cheats.freezeAll ? 0 : real * (this.mode === 'playing' ? this.debug.timeScale * this.hsScale : 1), rainVel); PERF.pe('world');      // 第 44.18 版：世界速度也套到海浪、雨（44.23 修正：註解吃掉了後面的 PERF.pe）
      this.fx.setViewport(this.h * this.renderer.getPixelRatio(), cam.fov);
      // 加速感：後燃器全開最強，高速巡航次之
      let fxT = 0;
      if (sim && this.mode === 'playing' && sim.player.alive && !this.fc.active && !sim.cine && !sim.s2?.crashCameraActive) {      // 第 44.86 版：墜機動畫也算演出。第 43.02 版：演出中沒有速度線與邊緣模糊；第 41.18 版：空拍機是獨立的飛行器，不套用速度線與模糊
        const ps = sim.player.state;
        // 速度線與邊緣模糊：推力超過 75% 才開始逐漸出現，後燃器全開時最強。
        // 第 41.18 版：再乘上速度——越快越不透明，接近極速時才是原本的最大濃度
        const spK = clamp((ps.speed / vmaxAt(sim.player.def, ps.pos.y) - 0.35) / 0.6, 0, 1);
        fxT = clamp((ps.throttle - 0.75) / 0.25, 0, 1) * (0.55 + 0.45 * ps.abVis) * spK;
      }
      this.world.scene.updateMatrixWorld();      // 第 41.35 版：一幀只更新一次世界矩陣（場景已關閉每次繪製的自動更新）
      this.world.renderReflection(this.renderer, cam, sim && this.mode !== 'menu' && sim.player.alive ? sim.player.pos.y : null, performance.now() / 1000);
      if (sim && (sim.cine || sim.s2?.crashCameraActive)) this.post.strength = 0;      // 第 43.02 版：切到演出鏡頭的那一幀就沒有速度線（不等它慢慢淡掉）
      { const pv = sim && this.mode !== 'menu' && sim.player.alive && !this.fc.active && !sim.cine && !sim.s2?.crashCameraActive ? sim.player.state : null; this.post.setTravel(cam, pv ? pv.pos : null, pv && pv.vel.lengthSq() > 1 ? this._vdir.copy(pv.vel).normalize() : null); }      // 第 44.86 版：用實際速度判斷（停住的飛機速度是 0，原本 0 向量會讓速度線的消失點算成 NaN，整個畫面一格灰一格正常）
      { const sww = this.view.swView.waves;      // 第 44.27 版：特殊兵裝的畫面折射（重力井的透鏡、鎮魂曲與星雨的衝擊波）
        this.post.setWaves(cam as THREE.PerspectiveCamera, this.settings.quality === 'low' ? [] : this.nukeActive ? [...this.nukes.flatMap((n) => n.active ? n.waves : []), ...this.fx.shockWaves, ...sww] : sww.length ? [...this.fx.shockWaves, ...sww] : this.fx.shockWaves); }
      {      // 第 41.36 版：熱擾動：戰術雷射光束（機鼻前方 2,000 ft 內）與後燃器噴嘴後方的熱氣
        const pc = cam as THREE.PerspectiveCamera, fx = this.fx; this.post.beginHeat();
        if (this.settings.quality !== 'low') {
          for (const b of fx.activeBeams) this.post.addHeat(pc, b.s, b.e, 610, 9, b.power, 0);
          for (let i = 0; i < fx.plumeN; i++) { const p = fx.plumes[i]; this.post.addHeat(pc, p.s, p.e, 1e9, p.w, p.power, 1); }
        }
        this.view.stingray.addBeamHeat(this.post, pc);      // 第 42.1 版：Stingray 的震盪束（發射中）
        if (this.settings.quality !== 'low') for (const h of this.view.swView.heats) this.post.addHeat(pc, h.a, h.b, 1e9, h.w, h.k, 0);      // 第 44.27 版：特殊兵裝的光柱熱擾動
        this.post.endHeat();
      }
      // 自機不被震波扭曲（半徑 11 公尺：約半個機身長；機鼻視角時看不到自機，不遮）
      { const pl = sim && this.mode !== 'menu' && sim.player.alive && !this.fc.active && this.camCtl.mode !== 'nose' ? sim.player : null;
        this.post.setMask(cam as THREE.PerspectiveCamera, pl ? pl.pos : null, pl ? 11 : 0); }
      // 第 41.45 版：體積雲模組（postprocessing）會把 renderer.autoClear 永久關掉；不用體積雲時（打靶場、體積雲還沒準備好）
      //   一般畫法不會清除畫面與深度，上一幀的深度殘留下來，地面被擋住（打靶場的地面出現飛機形狀的破洞、最後整片消失）
      const acPrev = this.renderer.autoClear; if (!this.volOn) this.renderer.autoClear = true;
      PERF.pb('cloakMask');
      this.fillOccluders(cam.position);      // 第 44.00 版：重複使用同一個陣列（原本每幀建好幾個新陣列）；8 km 外的飛機不進這些補畫（見 fillOccluders）
      { const sv = this.view.stingray, ck = sim ? sv.renderMask(this.renderer, cam as THREE.PerspectiveCamera, this._occAir, this._occFx, this.view.root) : null; /* 第 42.18 版：煙、火、爆炸也照前後關係（在機體前面的不被迷彩扭曲） */ /* 第 42.15 版：飛彈模型、雷射、曳光彈、震盪束也擋住迷彩的折射 */ this.post.setCloak(ck ? ck.tex : null, ck ? ck.k : 0, ck ? ck.d : 1e9, ck ? ck.front : null); }      // 第 42.1 版：Stingray 的光學迷彩（畫面折射）
      { const occ = this._occAll; occ.length = 0; for (const o of this._occAir) occ.push(o); const sv = this.view.stingray; if (sim && sim.s2 && sv.root.visible && sim.s2.cloakK < 0.5) occ.push(sv.root); const fo = this._occFx2; fo.length = 0; fo.push(this.fx.beamObj, this.fx.tracers, sv.beam, sv.beamCore); this.post.setOccluders(occ, fo); }      // 第 42.11 版：折射的前後關係
      PERF.pe('cloakMask');
      updateFxOrder(cam.position); this.post.volOn = !!(this.vol && this.volOn);      // 第 42.12 版：半透明特效依離鏡頭的距離分遠／中／近三層
      MIST_STATE.mode = 'none'; MIST_STATE.want = this.debug.visible;
      if (sim) { const pl = sim.player; AIRCRAFT_MIST.uMistAnchor.value.copy(pl.pos); if (pl.vel.lengthSq() > 1) AIRCRAFT_MIST.uMistFlowDir.value.copy(pl.vel).normalize();
        // 第 44.26 版：機身雲霧的花紋用機體座標；流動方向換到機體座標
        const bi = AIRCRAFT_MIST.uMistBodyInv.value.compose(pl.pos, pl.state.quat, this._one).invert();
        AIRCRAFT_MIST.uMistFlowBody.value.copy(AIRCRAFT_MIST.uMistFlowDir.value).transformDirection(bi); void bi; }      // 第 44.24 版：除錯面板顯示機身雲霧的狀態
      if (!this.volOn && this.world.cloudDens > 0.01 && sim?.player.alive) {
        const playerModel = this.view.models.get(sim.player.id);
        if (playerModel) setClassicAircraftMist(this.world.cloudDens, (this.world.scene.fog as THREE.Fog).color, playerModel.group);
      }
      if (this.gpuCapture.recording && this.mode === 'playing') {
        const air = this.atmosphere;
        this.gpuCapture.setScene({
          mission: this.roster.settings.mission,
          freeFlight: this.freeFlight,
          camera: { mode: this.fc.active ? 'freeCam' : this.camCtl.mode, position: cam.position.toArray(), forward: cam.getWorldDirection(this._fxw).toArray(), fov: cam.fov },
          weather: { from: air.weatherFrom, to: air.weather, mix: air.weatherMix, active: air.changingWeather },
          timeOfDay: { hour: air.displayHour, mix: air.hourMix, active: air.changingHour },
          clouds: { volumetric: this.volOn, half: !!this.vol?.half, quality: this.vol?.quality, baseM: this.world.clouds.layerBase, topM: this.world.volTop },
          nuclear: this.nukes.filter(n => n.active).sort((a, b) => b.born - a.born).map(n => {
            const hole = n.hole();
            return { id: n.born, ageSec: n.t, position: n.pos.toArray(),
              hole: hole ? { radiusM: hole.R, strength: hole.s, phase: hole.s < 1 ? 'recovering' : 'openOrExpanding' } : null };
          }),
          stingrayPhase: sim?.s2?.phase,
        });
      }
      const warmPasses = this.fxWarmGo && this.fxWarm === 2;
      // 45.96／45.97：HUD 畫布的各種畫法先畫一次（見 CombatHUD.warm2D）。45.97（ROG 實測 45.96 的預畫沒效：第一次拉高 G 仍卡 130 ms）：
      //   HUD 畫布被讀取畫面整個蓋住時，瀏覽器不會真的去光柵化它（畫的指令被丟掉，管線沒編到）。預畫的這三格把 HUD 畫布暫時放到讀取畫面上面、
      //   透明度 2%（黑底上看不出來），而且除了 warm2D，也用實際的 HUD 繪製（高 G 暗角強制打開）畫一次
      if (this.fxWarmGo && this.fxWarm >= 1 && this.fxWarm <= 3 && sim) {
        const hs = this.hud.ctx.canvas.style;
        if (this.fxWarm === 3) { this.hudWarmZ = hs.zIndex; hs.zIndex = '2147483601'; hs.opacity = '0.02'; this.hud.warm2D(true); }
        else if (this.fxWarm === 2) { try { this.hud.warmDraw(sim, this.camCtl); } catch (e) { console.warn('[hud warm]', e); } }
        else { this.hud.warm2D(false); hs.zIndex = this.hudWarmZ; hs.opacity = ''; }
      }
      this.post.warmForeground = warmPasses;
      TAA_WARM.on = this.fxWarmGo && (this.fxWarm === 3 || this.fxWarm === 2);
      this.world.warmWaterReflection = warmPasses;
      // 第 44.36 版（使用者：所有東西都要先準備好）：黑畫面的其中兩格，把場景裡「所有」東西（含平常隱藏的特效池、特殊兵裝、ANZU 部件、核爆…）
      //   全部打開、關掉視錐剔除，用實際的繪製管線（體積雲、特效圖層、倒影）畫一次 → 每一種材質在實際會用到的版本都先編譯好
      const warmAll = this.fxWarmGo && (this.fxWarm === 3 || this.fxWarm === 2);
      const savedVis: [THREE.Object3D, boolean, boolean][] = [];
      if (warmAll) {
        if (this.vol && this.volOn) this.vol.adopt();
        this.world.scene.traverse((o) => { savedVis.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; const mm = (o as any).material; if (mm) for (const q of Array.isArray(mm) ? mm : [mm]) WARM_SEEN.add(q); });
      }
      { // 第 45.20 版：電影調色（天氣、時刻）、暗角、飛彈來襲紅色脈動（跟著警報嗶聲）、近距離爆炸閃光
        const w = this.world, pl = sim && this.mode === 'playing' ? sim.player : null;
        const threat = !!pl && pl.alive && !sim!.cine && (pl.incoming.length > 0 || !!(sim!.s2 && (sim!.s2.ghosts.length || sim!.s2.unknownWarn)));
        const since = (performance.now() - this.audio.alertPulseAt) / 1000;
        const pulse = threat ? 0.10 + 0.32 * Math.exp(-since * 7) : 0;
        this.redPulse = this.redPulse + (pulse - this.redPulse) * Math.min(1, real * (pulse > this.redPulse ? 30 : 6));
        this.blastFlash = Math.max(0, this.blastFlash - real * 2.6);
        // 第 45.22 版（使用者：進出雲層的撲面效果會和體積雲產生馬賽克）：拿掉穿雲的白霧與震動
        this.post.setLook(this.settings.quality !== 'low', w.cgGolden, w.cgNight, w.cgStorm, 0.22 + w.cgStorm * 0.08 + w.cgNight * 0.08 + (threat ? 0.14 : 0), this.redPulse, Math.min(0.35, this.blastFlash), 0);
      }
      PERF.pb('render');
      try {
        if (this.volOn) updateTunnelAdapt(cam.position, real); else resetTunnelAdapt();      // 45.58：隧道出口的明暗適應
        // 45.96（開機預熱的 41 秒卡住）：出擊後、預熱（warmScene 的平行編譯）開始之前，讀取畫面蓋著時不畫場景。
        //   原本這幾格照常畫，第一格就把整個場景的著色器「同步」編譯（主執行緒卡 40 秒、進度條不會動）；
        //   不畫的話這些著色器改由 warmScene 的 compileAsync 平行編譯（進度條照已編好的數量走），之後的預熱格再用實際管線畫
        const holdDraw = this.loadShown && this.compilingSortie !== null && !this.fxWarmGo;
        if (!holdDraw) this.post.render(this.world.scene, cam, real, this.settings.quality === 'low' ? 0 : fxT, this.volOn ? () => this.vol!.render(sim && sim.cheats.freezeAll ? 0 : real, this.volOverlays(cam)) : undefined);
      } finally {
        for (const [o, v, f] of savedVis) { o.visible = v; o.frustumCulled = f; }
        this.post.warmForeground = false;
        TAA_WARM.on = false;
        this.world.warmWaterReflection = false;
        PERF.pe('render');
      }
      this.lateCompileCheck(real);
      AIRCRAFT_MIST.uAircraftMistOn.value = 0;
      this.renderer.autoClear = acPrev;
      this.drawFlare(cam, real);
    }
    if (this.fc.active && this.mode === 'playing') this.fc.drawHud(this.hud.ctx, this.w, this.h, this.input.padConnected, { list: DRONE_ARSENAL.map((id) => id === 'GUN' ? 'GUN' : id.replace('_', '-')), index: this.drone.index },
      this.range ? 'TARGET RANGE  打靶場（暫停選單可切回戰鬥）' : undefined, this.range ? (c, k) => this.drawRangeHud(c, k) : undefined);
    else if (this.range) this.hud.ctx.clearRect(0, 0, this.w, this.h);
    else if (this.camDir.active && sim?.s2?.crashCameraActive && sim.s2.crashElapsed >= 0) this.camDir.drawHud(this.hud.ctx, this.w, this.h, this.camCtl.camera as THREE.PerspectiveCamera);      // 第 44.96 版：鏡頭導演的資訊
    else if (sim && this.mode !== 'menu' && !covered && !sim.s2?.crashCameraActive) {
      // 第 41.87 版：效能：HUD 被電磁干擾時改成隔一幀才重畫一次（每秒約 30 次，干擾中的顯示器本來就會頓）；HUD 繪製與干擾效果的負擔減半
      this.hudDtAcc += real;
      const jam = this.mode === 'playing' && this.emp > 0.01;
      this.hudSkip = jam ? !this.hudSkip : false;
      PERF.pb('hud');
      this.hud.touchUI = !!this.touch?.pauseShown;      // 第 45.90 版：畫面上有觸控按鈕時，無線電頭像改放在右上按鈕的左邊、縮小，不蓋住按鈕
      if (sim.cine && !this.fc.active) { this.hud.drawCine(sim, real); this.hudDtAcc = 0; }      // 第 43 版：演出中只有字幕、頭像、上下黑邊與中隊徽章
      else if (!this.hudSkip || sim.time - this.beamHitAt < 0.65) { this.hud.env = { weather: WEATHERS[this.atmosphere.weather] || this.atmosphere.weather, hour: this.atmosphere.displayHour }; this.hud.draw(sim, this.camCtl, this.hudDtAcc, this.input.padConnected || !!this.touch?.deviceTouch, this.fpsShow);      /* 第 45.30 版：觸控螢幕不顯示 KEYBOARD */ this.hudDtAcc = 0; this.hud.empGlitch(this.mode === 'playing' ? Math.max(this.emp, this.m3Emp(sim)) : 0); }
      PERF.pe('hud');
    }
    else this.hud.ctx.clearRect(0, 0, this.w, this.h);
    if (!(sim && this.mode !== 'menu' && !covered && !this.fc.active && !this.range)) this.hud.empGlitch(this.mode === 'playing' ? this.emp : 0);
    if (sim && this.mode === 'playing' && !this.fc.active && !sim.s2?.crashCameraActive) {
      const age = sim.time - this.beamHitAt;
      if (age >= 0 && age < 0.65) {
        const ctx = this.hud.ctx;
        const pulse = 0.28 + 0.72 * Math.pow(Math.cos(age * 20), 2);
        ctx.save();
        ctx.fillStyle = `rgba(245,22,32,${0.53 * pulse * (1 - age / 0.65)})`;
        ctx.fillRect(0, 0, this.w, this.h);
        ctx.restore();
      }
    }
    this.drawCloudDiag(this.camCtl.camera as THREE.PerspectiveCamera);

    // ---- 持續音 ----
    const pl = sim ? sim.player : null;
    const active = this.mode === 'playing' && !!pl && pl.alive && !this.fc.active;      // 自由鏡頭（遊戲暫停）時不播引擎、警報等持續音
    let pullUp = false;
    if (active && pl) {
      const p = pl.pos, v = pl.vel;
      pullUp = groundDanger(p, v);
    }
    let jetDist = 1e9, jetClosing = 0, jetPan = 0;
    if (active && sim && pl) {
      for (const a of sim.aircraft) {
        if (a === pl || !a.active) continue;
        const [d, pan] = this.spatial(a.pos);
        if (d < jetDist) { jetDist = d; jetPan = pan; jetClosing = d > 1 ? -this._sp.dot(this._right.subVectors(a.vel, pl.vel)) / d : 0; }
      }
      // 敵機近距離掠過
      for (const a of sim.aircraft) {
        if (a === pl || !a.active || a.faction === pl.faction) continue;
        const [d, pan] = this.spatial(a.pos);
        if (d < 170 && (this.passT.get(-a.id - 1) || 0) < sim.time) { this.passT.set(-a.id - 1, sim.time + 4); this.audio.play('pass', d, pan); }
      }
      // 裝填完成
      const rr = pl.weapons.readyRails();
      if (rr > this.readyPrev && pl.weapons === this.readyWs && this.readySlot === pl.weapons.current) this.audio.play('ready');
      this.readyPrev = rr; this.readyWs = pl.weapons; this.readySlot = pl.weapons.current;
      // 飛彈從身邊掠過（不是打中自己的那種）
      for (const mi of sim.missiles) {
        if (mi.owner === pl || mi.age < 0.6) continue;
        const [d, pan] = this.spatial(mi.pos);
        if (d < 130 && (this.passT.get(mi.id) || 0) < sim.time) { this.passT.set(mi.id, sim.time + 99); this.audio.play('passMissile', d, pan); }
      }
    }
    PERF.pb('audio');
    this.audio.update(real, {
      jetDist, jetClosing, jetPan,
      active, throttle: pl ? pl.state.throttle : 0, ab: !!pl && pl.state.afterburner, abLevel: pl ? pl.state.abVis : 0, speed: pl ? pl.state.speed / vmaxAt(pl.def, pl.pos.y) : 0,
      g: pl ? pl.state.g : 1, highG: !!pl && pl.state.highG, gun: !!pl && active && pl.weapons.gunFiring, laser: !!pl && ((active && pl.weapons.laser.on) || (this.fc.active && this.mode === 'playing' && this.drone.beam.on)),      // 第 41.45 版：空拍機（與打靶場）的雷射也用同一個照射聲
      locking: !!pl && pl.weapons.locks.some((l) => !l.locked), locked: !!pl && pl.weapons.hasLock(),
      missile: !!pl && (pl.incoming.length > 0 || !!(sim && sim.s2 && (sim.s2.ghosts.length || sim.s2.unknownWarn))), stall: !!pl && (pl.state.stalled || pl.state.stallWarn), pullUp,
      missileDist: pl && (pl.incoming.length || (sim && sim.s2 && (sim.s2.ghosts.length || sim.s2.unknownWarn))) ? Math.min(...pl.incoming.map((x) => x.pos.distanceTo(pl.pos)), ...(sim && sim.s2 ? sim.s2.ghosts.map((g) => g.pos.distanceTo(pl.pos)) : []), ...(sim && sim.s2 && sim.s2.unknownWarn ? [800] : [])) : 1e9,      // 第 43.74 版：震盪束的 UNKNOWN 警告用最急的警報節奏
      lockedBy: pl ? pl.lockedBy + (sim && sim.s2 && (sim.s2.threat.aa > sim.time || sim.s2.threat.laser > sim.time) ? 1 : 0) : 0,      /* 第 42.11 版：被防空砲／雷射對準時也響鎖定警報 */ lockingBy: pl ? pl.lockingBy : 0, psm: !!pl && pl.state.psm === 'active',
      outOfArea: !!pl && active && !!sim && Math.max(Math.abs(pl.pos.x), Math.abs(pl.pos.z)) > arenaLimits(sim.wideArea).soft,      // 46.01：語音警告也照自由飛行的範圍（原本寫死 50 km）
    });
    PERF.pe('audio');
    this.debug.update(real, this.fps, this.mode);
    if (PERF.on) this.perfCounts();
    this.stallTags();
    STALL.end(tms, this.mode === 'playing', this.sim?.time ?? 0, this.renderer, this.mode);
    PERF.endFrame();
    if (FRAMELOG.on) FRAMELOG.frame(tms, performance.now() - this.loopT0, this.sim?.time ?? 0, this.framePhase(), this.frameCounters);
    if (this.autorun) this.autorunStep();
  };
  // ------------------------------------------------------------------ 第 45.00 版：GC／幀時間專項的逐幀紀錄（?perf=1、?autorun=D02&min=10）
  private loopT0 = 0;
  /** 第 45.03 版：FPS 獨立圖層（在所有畫面特效與 HUD 之上，不受核爆、干擾、黑屏影響）；設定可關 */
  private fpsEl: HTMLDivElement | null = null;
  /** 46.70（導演：loading畫面不用顯示FPS）：讀取、預熱、黑畫面淡入時不顯示（判斷見 ui/fpsGate.ts） */
  private fpsOn() {
    return fpsVisible({ showFps: this.settings.showFps, mode: this.mode, loadShown: this.loadShown, launchPending: this.launchPending, waitingModels: this.waitingModels,
      bootWarming: this.bootWarming, compiling: this.compilingSortie !== null, fxWarm: this.fxWarm, introT: this.introT });
  }
  private updateFpsEl(avg: number) {
    const on = this.fpsOn();
    if (!on) { if (this.fpsEl) this.fpsEl.style.display = 'none'; return; }
    if (!this.fpsEl) {
      const e = document.createElement('div');
      e.style.cssText = 'position:fixed;top:6px;right:10px;z-index:2147483000;pointer-events:none;font:600 18px "Share Tech Mono",monospace;letter-spacing:1px;color:rgba(170,255,200,.85);text-shadow:0 0 3px rgba(0,0,0,.9);filter:none;mix-blend-mode:normal;';
      document.body.appendChild(e); this.fpsEl = e;
    }
    this.fpsEl.style.display = 'block';
    // 第 45.22 版：手機操作時右上角有暫停按鈕，FPS 放到它下面。第 45.92 版（手機實測：FPS 字樣蓋住右上兵裝清單的 GUN 那一行）：有觸控按鈕時改放畫面下緣正中、小一點
    const tcOn = !!(this.touch && this.touch.pauseShown);
    if (this.fpsEl.dataset.tc !== String(tcOn)) {
      this.fpsEl.dataset.tc = String(tcOn);
      Object.assign(this.fpsEl.style, tcOn ? { top: 'auto', right: 'auto', left: '50%', bottom: 'max(4px, env(safe-area-inset-bottom))', transform: 'translateX(-50%)', fontSize: '13px' } : { top: '6px', right: '10px', left: 'auto', bottom: 'auto', transform: 'none', fontSize: '18px' });
    }
    this.fpsEl.textContent = `FPS ${Math.round(avg)}`;
    this.fpsEl.style.color = avg < 40 ? 'rgba(255,190,90,.95)' : 'rgba(170,255,200,.85)';
  }
  private framePhase(): Phase {
    if (this.loadShown || this.launchPending || this.waitingModels) return 'loading';
    if (this.mode === 'menu') return 'menu';
    if (this.mode === 'paused') return 'paused';
    if (this.mode === 'result') return 'result';
    if (this.mode === 'playing') { const s = this.sim; if (s?.s2?.crashCameraActive) return 'crash'; if (s?.cine) return 'cine'; return 'playing'; }
    return 'other';
  }
  private frameCounters = () => {
    const r = this.renderer.info, s = this.sim as any;
    let ac = 0, ms = 0; if (s) { for (const a of s.aircraft) if (a.active) ac++; ms = s.missiles ? s.missiles.length : 0; }
    let rec = 0; if (s?.rec) for (const u of s.rec.units.values()) rec += u.t.length;
    return { geo: r.memory.geometries, tex: r.memory.textures, prog: (r.programs || []).length, calls: r.render.calls, tris: r.render.triangles, ac, ms, rec, simT: s ? +s.time.toFixed(1) : 0 };
  };
  /** 自動測試：載完 → 出擊指定關卡、AI 代飛、無敵；任務結束（結算）20 秒後再出擊一次；時間到匯出 */
  private autorun: { mission: string; min: number; t0: number; state: 'wait' | 'launch' | 'run' | 'done'; resT: number; runs: number } | null = null;
  private autorunStep() {
    const a = this.autorun!, now = performance.now();
    if (a.state === 'done') return;
    if (a.state === 'wait') {
      if (this.mode === 'menu' && !this.loadShown && !this.bootWarming && now > 9000) {
        FRAMELOG.start({ autorun: a.mission, minutes: a.min, quality: this.settings.quality, clouds: this.settings.clouds, size: `${this.w}x${this.h}`, renderScale: (this.settings as any).renderScale });
        a.t0 = now; a.state = 'launch'; this.autorunLaunch();
      }
      return;
    }
    // 第 45.01 版：自動測試中被暫停（切到別的視窗、分頁被隱藏）時，回到前景就自動繼續，並記一筆
    if (this.mode === 'paused' && !document.hidden) { FRAMELOG.mark('autorun resume'); this.resume(); }
    if (a.state === 'launch') { if (this.mode === 'playing' && this.sim) { this.setDemo(true); this.sim.godMode = true; a.state = 'run'; a.runs++; FRAMELOG.mark('sortie ' + a.runs); } return; }
    if (this.mode === 'result') { if (a.resT < 0) { a.resT = now; FRAMELOG.mark('result'); } else if (now - a.resT > 20000) { a.resT = -1; a.state = 'launch'; this.autorunLaunch(); } }
    if (now - a.t0 > a.min * 60000) { a.state = 'done'; FRAMELOG.stop(); FRAMELOG.download(a.mission); this.hud?.showToast('自動測試完成，已下載幀時間紀錄'); }
  }
  private autorunLaunch() {
    const st = this.roster.settings as any; st.mission = this.autorun!.mission; if (st.mission === 'D02') st.d02Search = false;
    this.roster.waves = st.mission === 'D02' ? mission2Waves() : defaultRoster().waves;
    this.launch(false);
  }
  /** 第 44.43 版：卡頓記錄用——這一格新出現在 HUD 範圍的敵機、選定目標改變、生成、發射 */
  private _inHud = new Set<any>(); private _tgt: any = null;
  private stallTags() {
    const sim = this.sim; if (!sim || this.mode !== 'playing') return;
    const pl = sim.player, r2 = hudRangeM(pl) ** 2;
    for (const e of sim.enemies) { const inn = e.active && e.pos.distanceToSquared(pl.pos) <= r2; if (inn && !this._inHud.has(e)) { this._inHud.add(e); STALL.tag('hudIn ' + e.def.id); } else if (!inn) this._inHud.delete(e); }
    if (pl.target !== this._tgt) { this._tgt = pl.target; STALL.tag('target ' + (pl.target ? pl.target.def.id : '-')); }
  }
  /**
   * 第 44.00 版（效能錄製：使用者選了 B、E）：迷彩折射與前景遮擋要用的物件清單，每幀重複使用同一組陣列（不再每幀產生新陣列）。
   *   8 km（8,000 m）以外的飛機與飛彈不放進去：那麼遠在畫面上只有一兩個像素，擋不擋住幾乎看不出來；
   *   也不畫進海面倒影（圖層 2），倒影裡本來就小到看不見
   */
  private _occAir: THREE.Object3D[] = []; private _occAll: THREE.Object3D[] = []; private _occFx: (THREE.Mesh | THREE.Points)[] = []; private _occFx2: THREE.Mesh[] = [];
  private static OCC_FAR = 8000;
  private fillOccluders(camPos: THREE.Vector3) {
    const a = this._occAir, F2 = Game.OCC_FAR * Game.OCC_FAR; a.length = 0;
    for (const m of this.view.models.values()) {
      const g = m.group as THREE.Object3D, near = g.position.distanceToSquared(camPos) < F2;
      if (near) a.push(g);
      if (g.userData.refl && (g.userData.reflFar === true) === near) { g.userData.reflFar = !near; g.traverse((o) => { if (o.userData.proxy) return; if (near) o.layers.enable(2); else o.layers.disable(2); }); }
    }
    for (const mi of this.view.missiles.values()) if ((mi as THREE.Object3D).position.distanceToSquared(camPos) < F2) a.push(mi as THREE.Object3D);
    const fx = this._occFx; fx.length = 0; const sv = this.view.stingray;
    fx.push(this.fx.beamObj, this.fx.tracers, sv.beam, sv.beamCore); for (const p of this.fx.poolObjects) fx.push(p as THREE.Points);
  }
  /** 第 43.91 版：效能錄製的數量統計（每幀） */
  private perfCounts() {
    { const st = this.perfState(); if (st !== this.perfLast) { PERF.tag(st, this.sim?.time); this.perfLast = st; } }
    const sim = this.sim, ri = this.renderer.info, c = (k: string, v: number) => PERF.count(k, v);
    c('drawCalls', ri.render.calls); c('triangles', ri.render.triangles); c('points', ri.render.points); c('lines', ri.render.lines);
    c('geometries', ri.memory.geometries); c('textures', ri.memory.textures); c('programs', ri.programs ? ri.programs.length : 0);
    c('pixelRatio', this.pr); c('canvasW', this.renderer.domElement.width); c('canvasH', this.renderer.domElement.height);
    if (sim) {
      c('aircraft', sim.aircraft.filter((a) => a.active).length); c('missiles', sim.missiles.length); c('bullets', sim.bullets.length);
      c('slugs', ((sim as any).slugs || []).length); c('ground', sim.ground.filter((g: any) => g.active).length); c('flares', ((sim as any).flares || []).length);
      if (sim.s2) { c('s2phase', sim.s2.phase); c('s2cloaked', sim.s2.cloaked ? 1 : 0); }
    }
    c('volClouds', this.volOn ? 1 : 0);
    if (PERF.frames.length % 60 === 0) { let n = 0, v = 0; this.world.scene.traverse((o) => { n++; if (o.visible) v++; }); c('sceneObjects', n); c('sceneVisible', v); }
  }
}

/** 45.62：每一格檢查一次，條件成立（或逾時）就繼續 */
function waitUntil(ok: () => boolean, ms: number) { return new Promise<boolean>((res) => { const t0 = performance.now(); const f = () => { if (ok()) res(true); else if (performance.now() - t0 > ms) { console.warn('[waitUntil] 逾時'); res(false); } else requestAnimationFrame(f); }; f(); }); }
(window as any).__fxTag = FX_TAG; (window as any).__acReg = AircraftRegistry;      // 45.63：速度測試用（主控台換機種）
(window as any).__buildModel = buildAircraftModel; (window as any).__uavDef = UAV_DEF;      // 第 44.00 版：測試用（比對子網格合併前後）      // 第 43.39 版：除錯用
(window as any).__look = { CLOUD_PL_GAIN, MOON_LIGHT, MOON_CLOUD, MOON_SEA, MOON_GROUND, CLOUD_SH, SHADOW_DIR };      // 第 45.20 版：畫面調整用（主控台）
(window as any).__game = new Game(); void autoLook(); void azrTest(); (window as any).__th = terrainHeight; (window as any).__tha = terrainHeightAt; (window as any).__gd = groundDanger; (window as any).__isl = ISLANDS; (window as any).__des = DESTRUCT;
(window as any).__tun = { D03_TUNNELS, tunnelOnBore, tunnelInside, TUN_ADAPT };      // 45.58：本機測試用（隧道資料、明暗適應）
