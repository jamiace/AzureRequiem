/** 使用者設定（存於瀏覽器本機） */
export interface Settings {
  invertPitch: boolean;       // false = 搖桿向下拉為抬頭（預設）
  sensitivity: number;        // 0.5 ~ 1.5
  deadzone: number;           // 0 ~ 0.4
  triggerThreshold: number;   // 類比扳機啟動門檻
  abThreshold: number;        // 後燃器門檻
  vibration: boolean;
  adaptiveTriggers: boolean;  // DualSense 自適應扳機（需在設定頁連接 DualSense）
  volume: number;
  flightVolume: number;       // 飛行（引擎、氣流、後燃器）音量倍率
  voice: boolean;             // 無線電語音（播放 voice_pack.bin 的錄音）
  sfxVolume: number;          // 戰鬥音效（武器、爆炸、撞擊）音量倍率
  gunVolume: number;          // 自己的機砲音量倍率（第 41.6 版，預設 1.6 = 比原本大 60%）
  voiceVolume: number;        // 語音音量
  musicVolume: number;        // 配樂音量
  mixVer: number;
  radarRangesFt: [number, number, number]; // 雷達三段量程（英尺，最外圈代表的距離）；第三段為全地圖，數值不使用
  radarVer: number;
  cameraShake: boolean;
  quality: 'high' | 'low';    // 地形與畫面效果：low 會降低地形解析度並關閉後製（重新整理後生效）
  clouds: 'volumetric' | 'classic';   // 雲：體積雲（Takram，較吃顯示卡）或一般立體雲
  cloudHalf?: boolean;        // 第 45.67 版：體積雲「中」：運算量減半（原本是效能不足時自動切的，現在由玩家自己選）
  renderScale?: number;       // 第 45.67 版：3D 繪製解析度（1 = 100%；0.85、0.7）。原本的動態解析度（自動降）拿掉了
  allAircraft: boolean;      // 我方可使用所有機體（含敵方機種）
  lensFlare: boolean;        // 向光時的鏡頭光暈
  showFps?: boolean;         // 第 45.03 版：右上角 FPS（獨立圖層，不受 HUD 干擾特效影響）
  controlMode?: 'auto' | 'touch' | 'desktop';
  touchSens?: number;        // 第 45.92 版：手機虛擬搖桿上下（俯仰）的靈敏度（1 = 原本 45.91 以前的手感）
  touchGuard?: boolean;      // 第 45.92 版：手機操作的低空防撞輔助（快撞地時自動拉起）   // 第 45.03 版：操作方式（自動判斷／手機觸控虛擬按鍵／電腦：滑鼠鍵盤手把）
  cloudWhiteout: boolean;    // 鑽進雲裡時畫面變白（關閉 = 只保留雲從外面看的遮蔽感）
  cloudWhiteoutAmount: number;   // 進雲時白霧的濃度 0～1（0.5 = 近處的雲減半）
  setVer?: number;           // 設定檔版本（升級時用來套用一次新的預設值）
  sea: 'water' | 'legacy';    // 海面：Three.js 官方 Water（倒影與流動的波紋）或原始海面（較省效能）
  cloudQuality: 'low' | 'medium' | 'high';   // 體積雲品質
  cloudDbg: number;            // 體積雲除錯模式（0 正常、1 天氣圖不降解析、2 不取雲影、4 兩者）
  cloudForce: boolean;        // 體積雲「最高」：光線步進走到最遠、步數最多（原本叫「強制使用體積雲」）
  cloudRes?: number;          // 第 44.00 版：體積雲「中」的內部解析度（「高」固定 0.8、「最高」固定 1；45.67 起設定頁不再顯示）
  cloudShadowEvery?: number;  // 第 44.00 版：雲影幾幀算一次（「最高」「中」用；「高」固定每幀；45.67 起設定頁不再顯示）
  aa?: 'taa' | 'fxaa';        // 第 45.27 版：反鋸齒（taa = 時間性反鋸齒＋RCAS 銳化，AMD FSR 2 的做法；fxaa = 原本的）
  aaSharp?: number;           // 第 45.27 版：RCAS 銳化（AMD 的 stops：0 最強、越大越弱；負數 = 不銳化）
  gamepadBindings: Record<string, any>;
  keyBindings: Record<string, string>;
}

/** 預設設定（第 41.3 版：換成你提供的設定檔） */
export const defaultSettings = (): Settings => ({
  invertPitch: false,
  sensitivity: 1,
  deadzone: 0.12,
  triggerThreshold: 0.08,
  abThreshold: 0.92,
  vibration: true,
  adaptiveTriggers: true,
  volume: 1,
  flightVolume: 0.2,      // 第 44.49 版：使用者提供的預設值（原本 0.5）
  voice: true,
  sfxVolume: 1,
  gunVolume: 1.6,
  voiceVolume: 1,
  musicVolume: 0.6,
  mixVer: 4,
  radarRangesFt: [10000, 50000, 160000],      // 第 41.86 版：使用者提供的預設值
  radarVer: 3,
  cameraShake: true,
  quality: "high",
  clouds: "volumetric",
  cloudHalf: false,
  renderScale: 1,
  allAircraft: true,
  lensFlare: true,
  showFps: true,
  controlMode: 'auto',
  touchSens: 0.7,
  touchGuard: true,
  cloudWhiteout: true,
  cloudWhiteoutAmount: 0.2,
  setVer: 4567,
  sea: "water",
  cloudQuality: "high",
  cloudDbg: 0,
  cloudForce: false,
  cloudRes: 0.75,
  cloudShadowEvery: 2,
  aa: 'taa',
  aaSharp: 0.5,
  gamepadBindings: {},
  keyBindings: {},
});

const KEY = 'acx.settings.v1';
export function loadSettings(): Settings {
  const d = defaultSettings();
  try {
    const s = localStorage.getItem(KEY);
    if (s) {
      const o = JSON.parse(s);
      Object.assign(d, o);
      // 第 41.1 版：「鑽進雲裡時畫面變白」改為預設開啟（第 41.3 版起濃度 20%）（舊設定升級一次；之後照使用者自己的選擇）
      if (!(o.setVer >= 411)) { d.cloudWhiteout = true; d.cloudWhiteoutAmount = 0.2; d.setVer = 411; }
      // 第 9 版的音量配置：總音量 100%、飛行 20%、戰鬥音效 50%、語音 100%、語速 +15%（舊設定升級一次）
      if (!(o.mixVer >= 2)) { const df = defaultSettings(); d.volume = df.volume; d.flightVolume = df.flightVolume; d.sfxVolume = df.sfxVolume; d.voiceVolume = df.voiceVolume; d.mixVer = 2; }
      // 第 41.9 版：飛行音量 0.4、戰鬥音效 0.8（舊設定升級一次）
      if (!(o.mixVer >= 3)) { const df = defaultSettings(); d.flightVolume = df.flightVolume; d.sfxVolume = df.sfxVolume; d.mixVer = 3; }
      // 第 41.39 版：預設音量 飛行 50%、配樂 60%、戰鬥 100%（舊設定升級一次；之後照使用者自己的選擇）
      if (!(o.mixVer >= 4)) { const df = defaultSettings(); d.flightVolume = df.flightVolume; d.sfxVolume = df.sfxVolume; d.musicVolume = df.musicVolume; d.mixVer = 4; }
      // 第 45.67 版：設定頁重新整理。拿掉了設定頁上的「體積雲除錯／解析度／雲影更新／品質」，存過的舊值回到預設（留著會在看不到的地方繼續生效）；
      //   沒在用的舊欄位刪掉
      if (!(o.setVer >= 4567)) { d.cloudDbg = 0; d.cloudRes = 0.75; d.cloudShadowEvery = 2; d.cloudQuality = 'high'; if (o.quality === 'low' && !o.cloudForce) d.clouds = 'classic'; d.setVer = 4567; }      // 畫質「低」原本不建體積雲：照原本實際看到的改成一般立體雲
      delete (d as any).units; delete (d as any).cloudStable;
      if (!Array.isArray(d.radarRangesFt) || d.radarRangesFt.length !== 3) d.radarRangesFt = [10000, 50000, 160000];
      // 第 40.3 版：雷達顯示比例改為 S 12,000 ft、M 60,000 ft（舊設定升級一次；之後可在設定頁自行調整）
      if (!(o.radarVer >= 2)) { d.radarRangesFt = [10000, 50000, 160000]; d.radarVer = 2; }
      if (!(o.radarVer >= 3)) {
        if (d.radarRangesFt[0] === 100000) d.radarRangesFt[0] = 10000;
        d.radarVer = 3;
      }
    }
  } catch { /* 無法讀取就用預設 */ }
  // 第 45.92 版：觸控螢幕（手機、平板）第一次開到這一版時，雲改成一般立體雲（體積雲很吃顯示卡與顯示記憶體；手機模擬器第三關在出擊前就失去 WebGL）。
  //   只套一次（touchVer），之後玩家自己到設定改回體積雲就照玩家的
  try {
    if (!((d as any).touchVer >= 4592) && typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) { d.clouds = 'classic'; (d as any).touchVer = 4592; }
  } catch { /* 略過 */ }
  return d;
}
export function saveSettings(s: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 忽略 */ }
}
