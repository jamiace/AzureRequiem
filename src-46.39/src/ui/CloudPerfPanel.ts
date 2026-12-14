/**
 * 第 44.10 版（使用者指定）：「雲的效能」面板。F9 開關（除錯面板、暫停選單也有按鈕）。
 *   邊飛邊調體積雲的運算量，畫面立刻更新；上方即時顯示 FPS 與 GPU 各段耗時（瀏覽器支援 GPU 計時才有）。
 *   調過的值存在瀏覽器裡（重新整理還在），蓋過品質預設與設定頁的「體積雲解析度」「雲影更新」。
 *   「複製數值」把調過的項目複製成文字，貼給開發者就能寫進程式預設值。
 */
type Num = { cost?: number; heavy?: boolean; k: string; label: string; min: number; max: number; step: number; tip: string; scale?: number; unit?: string; opts?: number[] };
type Bool = { cost?: number; heavy?: boolean; k: string; label: string; bool: true; tip: string };
type Row = Num | Bool;
const GROUPS: { title: string; rows: Row[] }[] = [
  { title: '整體', rows: [
    { cost: 1, k: 'resolutionScale', label: '內部解析度', min: 0.3, max: 1, step: 0.05, tip: '雲用多大的畫面來算（1 = 和畫面一樣）。越低越省，遠處越糊' },
    { heavy: true, cost: -1, k: 'temporalUpscale', label: '時間重建', bool: true, tip: '每幀只算一部分像素，靠前幾幀補齊（關掉會非常吃效能）' },
    { heavy: true, cost: 1, k: 'shapeDetail', label: '細節形狀', bool: true, tip: '雲邊緣的小細節（較貴）' },
    { heavy: true, cost: 1, k: 'turbulence', label: '亂流扭曲', bool: true, tip: '雲邊緣被風扭曲的效果（較貴）' },
    { heavy: true, cost: 1, k: 'haze', label: '雲間霧氣', bool: true, tip: '雲層附近的霧氣' },
    { heavy: true, cost: 1, k: 'clouds.accurateSunSkyLight', label: '精確的日光與天光', bool: true, tip: '每個取樣點重新算太陽與天空的光（貴）' },
    { heavy: true, cost: 1, k: 'clouds.multiScatteringOctaves', label: '多重散射次數', min: 1, max: 12, step: 1, tip: '光在雲裡多次散射的近似次數。越少越暗、越省' },
  ] },
  { title: '主光線（看向雲的視線）', rows: [
    { cost: 1, k: 'clouds.maxIterationCount', label: '最多步數', min: 20, max: 500, step: 5, tip: '每條視線最多取樣幾次。步數用完就停，太少遠處的雲會不見' },
    { cost: -1, k: 'clouds.minStepSize', label: '最短步長', min: 10, max: 500, step: 5, unit: 'm', tip: '每一步至少走多遠。越長越省，雲的內部越粗' },
    { cost: -1, k: 'clouds.maxStepSize', label: '最長步長', min: 200, max: 5000, step: 50, unit: 'm', tip: '每一步最多走多遠' },
    { cost: -1, k: 'clouds.perspectiveStepScale', label: '步長遞增', min: 1, max: 1.1, step: 0.001, tip: '每一步比上一步長多少（1.01 = 長 1%）。越大走得越遠、遠處越粗' },
    { cost: 1, k: 'clouds.maxRayDistance', label: '最遠距離', min: 20, max: 300, step: 5, scale: 1000, unit: 'km', tip: '視線最遠算到哪裡。更遠的雲不畫' },
    { cost: -1, k: 'clouds.minTransmittance', label: '提早結束的透光率', min: 0.001, max: 0.4, step: 0.001, tip: '視線被雲擋到只剩這麼多光就停止。越大越省，厚雲邊緣可能變硬' },
  ] },
  { title: '次要光線（雲自己的陰影）', rows: [
    { cost: 1, k: 'clouds.maxIterationCountToSun', label: '朝太陽的步數', min: 0, max: 8, step: 1, tip: '背光面變暗靠這個。0 = 不算' },
    { heavy: true, cost: 1, k: 'clouds.maxIterationCountToGround', label: '朝地面的步數', min: 0, max: 6, step: 1, tip: '地面反光照到雲底的遮擋' },
    { cost: -1, k: 'clouds.minSecondaryStepSize', label: '次要光線最短步長', min: 20, max: 800, step: 10, unit: 'm', tip: '' },
    { cost: -1, k: 'clouds.secondaryStepScale', label: '次要光線步長遞增', min: 1, max: 4, step: 0.1, tip: '' },
  ] },
  { title: '時間重建（快速移動時的撕裂、邊緣濃淡不對）', rows: [
    { cost: 0, k: 'resolve.upStill', label: '重算的像素：新樣本比例（鏡頭靜止）', min: 0.02, max: 1, step: 0.01, tip: '每 16 幀輪到重算的像素，這一幀算到的值佔多少，其餘用搬過來的舊畫面（預設 0.12）。調高：比較快反映真實的雲，但靜止時雲會微微閃' },
    { cost: 0, k: 'resolve.upMove', label: '重算的像素：新樣本比例（移動中）', min: 0.02, max: 1, step: 0.01, tip: '同上，鏡頭在移動時（預設 0.3）。調高：雲厚度變化的邊緣，搬錯的舊顏色比較快被蓋掉' },
    { cost: 0, k: 'resolve.upFast', label: '重算的像素：急速移動時往這個值靠', min: 0.02, max: 1, step: 0.01, tip: '鏡頭移動越快，新樣本比例越往這個值靠（預設 0.7）' },
    { cost: 0, k: 'resolve.taBase', label: '沒重算的像素：新畫面比例（慢）', min: 0.01, max: 0.6, step: 0.01, tip: '這一幀沒重算的像素和舊畫面混合時，新畫面佔多少（預設 0.04；程式庫原本 0.1）。調高：搬錯的顏色消失得快，靜止時比較會閃' },
    { cost: 0, k: 'resolve.taFast', label: '沒重算的像素：新畫面比例（最快）', min: 0.01, max: 0.6, step: 0.01, tip: '鏡頭移動最快時（預設 0.16）' },
    { cost: 0, k: 'resolve.gBase', label: '舊畫面偏差容許度（慢）', min: 0.3, max: 8, step: 0.1, tip: '舊畫面和這一幀周圍差多少以內還沿用（預設 5；程式庫原本 2）。調低：搬錯的舊畫面比較容易被丟掉，但邊緣比較會閃' },
    { cost: 0, k: 'resolve.gFast', label: '舊畫面偏差容許度（最快）', min: 0.3, max: 8, step: 0.1, tip: '鏡頭移動最快時（預設 2.5）' },
    { cost: 0, k: 'resolve.fastM', label: '鏡頭每幀移動幾公尺算「最快」', min: 0.5, max: 30, step: 0.5, tip: '預設 6 公尺／幀（60 FPS 約 1300 km/h）。調小：較慢的速度就切到「最快」那組數值' },
    { cost: 0, heavy: true, k: 'resolve.var9', label: '偏差範圍看周圍 9 點', bool: true, tip: '開 = 看周圍 9 點（預設，較穩定）；關 = 5 點（程式庫原本）' },
  ] },
  { title: '穿雲時機身上的雲霧（不影響效能）', rows: [
    { cost: 0, k: 'mist.probe', label: '依飛機所在處的雲濃度與光照決定', bool: true, tip: '開（預設，第 44.20 版）：直接算飛機所在位置的雲有多濃、往太陽方向有多厚，決定雲霧的透明度與明暗；關：舊做法（從畫面上的雲取樣）' },
    { cost: 0, k: 'mist.screenCol', label: '雲霧顏色取自機體背後的畫面', bool: true, tip: '第 44.24 版，開（預設）：顏色 = 這一幀機體背後實際顯示的雲／霧（含大氣、雲間霧氣的染色），和周圍一致；關：用雲層本身的顏色（有霧氣染色時會不同色、偏白）。只影響顏色，雲霧多寡仍看飛機所在處的雲濃度' },
    { cost: 0, k: 'mist.densK', label: '雲濃度 → 不透明度', min: 1, max: 400, step: 1, tip: '預設 60。調高：比較淡的雲也會蓋上明顯的雲霧' },
    { cost: 0, k: 'mist.dark', label: '雲層深處變暗的程度', min: 0, max: 1, step: 0.01, tip: '預設 0（雲霧顏色就是周圍雲的顏色，深處本來就比較暗）。調高：再額外壓暗' },
    { cost: 0, k: 'mist.darkK', label: '變暗的速度（往太陽方向的雲厚度）', min: 0, max: 0.5, step: 0.005, tip: '預設 0.06。調高：只要上方有一點雲就變暗' },
    { cost: 0, k: 'mist.uMistSunFloor', label: '雲裡機身的直射光最少留多少', min: 0, max: 1, step: 0.01, tip: '第 44.22 版：在雲裡，機身被太陽照到的亮度（漫射與反光）依上方雲的厚度減少；這是最深處還留的比例（預設 0.12）' },
    { cost: 0, k: 'mist.uMistEnvDim', label: '雲裡機身的環境反射壓暗', min: 0, max: 1, step: 0.01, tip: '雲最濃時，機身上天空倒影（光澤反射）壓掉多少（預設 0.8）' },
    { cost: 0, k: 'mist.rate', label: '平滑速度（每秒）', min: 0.1, max: 10, step: 0.1, tip: '濃度與明暗每秒追上實際值的速度（預設 5，第 44.24 版使用者指定）。調低：變化更慢、更不會閃' },
    { cost: 0, k: 'mist.resolved', label: '顏色用重建後的雲來量', bool: true, tip: '開（預設）= 雲霧的顏色取自多幀累積後的雲，比較穩定' },
    { cost: 0, k: 'mist.uMistGain', label: '整體濃度', min: 0, max: 8, step: 0.05, tip: '預設 2。0 = 機身上完全沒有雲霧' },
    { cost: 0, k: 'mist.uMistBase', label: '近處最低遮蓋', min: 0, max: 1, step: 0.01, tip: '離鏡頭很近的部位也至少蓋這麼多（預設 1 = 不分遠近）' },
    { cost: 0, k: 'mist.uMistPath', label: '路徑長度（m）', min: 1, max: 200, step: 1, tip: '離鏡頭多遠的部位會蓋到約六成（預設 17 公尺）。調大：機身前後的濃淡差變小' },
    { cost: 0, k: 'mist.uMistEven', label: '均勻程度', min: 0, max: 1, step: 0.01, tip: '0 = 濃淡起伏最大；1 = 均勻的一層霧（預設 0，第 44.24 版使用者指定）。第 44.24 版起起伏只在平均值上下，整體量不會因為花紋而變少' },
    { cost: 0, k: 'mist.uMistScale', label: '雲絲大小倍率', min: 0.1, max: 5, step: 0.05, tip: '預設 1。越大越細碎，越小越大塊' },
    { cost: 0, k: 'mist.uMistWorld', label: '雲絲跟著機身（1）／跟著鏡頭（0）', min: 0, max: 1, step: 0.05, tip: '預設 1（第 44.24 版使用者指定）：花紋固定在玩家機的機體座標上，沿飛行方向往後流（第 44.26 版：滾轉、轉彎時不會突然流很快）；0：花紋跟著鏡頭' },
    { cost: 0, k: 'mist.uMistFlow', label: '雲絲往後流的速度（m/s）', min: 0, max: 100, step: 1, tip: '雲絲從機頭往機尾流的速度（預設 27，第 44.24 版使用者指定）' },
    { cost: 0, k: 'mist.uMistBright', label: '雲霧亮度倍率', min: 0.2, max: 3, step: 0.05, tip: '預設 1' },
  ] },
  { title: '海面上的點光源（飛彈尾焰、爆炸閃光，不影響效能）', rows: [
    { cost: 0, k: 'sea.gain', label: '海面被照亮的強度倍率', min: 0, max: 20, step: 0.1, tip: '預設 3。照在飛機上的亮度不受影響' },
  ] },
  { title: '雲影（雲投在地面、海面與雲上的陰影）', rows: [
    { cost: -1, k: 'shadowEvery', label: '幾幀算一次', min: 1, max: 8, step: 1, tip: '雲影變化很慢；2 = 隔一幀算一次' },
    { heavy: true, cost: 1, k: 'shadow.mapSize', label: '雲影解析度', min: 128, max: 1024, step: 128, opts: [128, 256, 512, 1024], tip: '雲影貼圖的大小' },
    { heavy: true, cost: 1, k: 'shadow.cascadeCount', label: '分層數', min: 1, max: 4, step: 1, tip: '近處、遠處分幾層雲影' },
    { cost: 1, k: 'shadow.maxIterationCount', label: '雲影步數', min: 5, max: 150, step: 1, tip: '' },
    { cost: -1, k: 'shadow.minStepSize', label: '雲影最短步長', min: 20, max: 1000, step: 10, unit: 'm', tip: '' },
  ] },
];

/** 第 44.14 版（使用者指定）：前後比對用前 5 秒、後 5 秒；「後」從最後一次調整（或編譯完成）5 秒後才開始算 */
const CMP_N = 5, CMP_WAIT = 5000;
const ALL_ROWS: Row[] = GROUPS.flatMap((g) => g.rows);
const PASS_LABEL: Record<string, string> = {
  cloudRaymarch: '雲（光線步進）', cloudTemporalResolve: '雲（時間重建）', cloudShadowRaymarch: '雲影（光線步進）', cloudShadowResolve: '雲影（重建）',
  opaqueScene: '場景', atmosphereComposite: '大氣合成', fxaa: '反鋸齒',
};

export class CloudPerfPanel {
  el = document.createElement('div');
  visible = false;
  private body = document.createElement('div');
  private stats = document.createElement('div');
  private note = document.createElement('div');
  private frames = 0;
  private lastT = 0;
  private raf = 0;
  private timer = 0;
  /**
   * 第 44.11 版（使用者回報：調「細節形狀」「多重散射次數」這類項目網頁會停住）：
   *   這些項目會讓雲的著色器重新編譯（一次就要好幾秒），原本拖動滑桿每動一格就編譯一次，所以整個卡死。
   *   改成：標「⟳」的項目先記下來不套用，按「套用」才一次重新編譯（可以一次改好幾項再套用，只編譯一次）
   */
  private pending: Record<string, number | boolean | undefined> = {};
  private applyBtn = document.createElement('button');
  private compiling = false;
  /**
   * 第 44.11 版（使用者指定）：調整之後告訴我哪些地方的耗時增加或減少、差了多少。
   *   每秒一筆量測存最近 5 筆（第 44.14 版：原本 3）；一有變更，就把變更前 5 秒的平均當「變更前」，
   *   最後一次變更（或編譯完成）後等 5 秒穩定，再量 5 秒當「變更後」，列出各段的差。
   *   拖動滑桿時連續的變更算同一次（前＝開始拖之前，後＝放開之後）
   */
  private hist: { fps: number; ms: Record<string, number> }[] = [];
  private cmp: { before: { fps: number; ms: Record<string, number> }; changes: Map<string, { label: string; from: string; to: string }>; at: number; after: { fps: number; ms: Record<string, number> }[]; done: boolean } | null = null;
  private cmpEl = document.createElement('div');

  /**
   * @param getVol 目前的體積雲（沒開是 null）
   * @param gpu GPU 計時（雲的效能面板打開時才量）
   */
  constructor(private getVol: () => any, private gpu: { supported: boolean; live: boolean; takeLive(): { n: number; ms: Record<string, number> } }) {
    const el = this.el;
    el.id = 'cloud-perf'; el.hidden = true;
    const css = document.createElement('style');
    css.textContent = `
#cloud-perf { position: fixed; left: 8px; top: 8px; width: 400px; max-height: calc(100dvh - 16px); overflow: auto; box-sizing: border-box; padding: 10px 12px;
  background: rgba(6, 12, 18, 0.88); color: #dfeef6; font: 13px/1.35 system-ui, sans-serif; border: 1px solid #3c5a74; border-radius: 6px; z-index: 40; overscroll-behavior: contain; }
#cloud-perf h3 { margin: 0 0 6px; font-size: 15px; display: flex; justify-content: space-between; align-items: center; }
#cloud-perf h4 { margin: 10px 0 2px; font-size: 12px; color: #6fc3ff; font-weight: 600; }
#cloud-perf .cp-row { display: grid; grid-template-columns: 16px 1fr 16px 70px 26px; gap: 2px 6px; align-items: center; margin: 5px 0 1px; }
#cloud-perf .cp-row label { grid-column: 1 / 6; display: flex; justify-content: space-between; font-size: 12px; color: #a9c4d6; }
#cloud-perf .cp-row label b { color: #fff; font-weight: 600; }
#cloud-perf .cp-row label i { font-style: normal; color: #f3c46b; }
#cloud-perf input[type=range] { width: 100%; accent-color: #6fc3ff; }
#cloud-perf input[type=number] { width: 70px; box-sizing: border-box; background: #10202f; color: #fff; border: 1px solid #3c5a74; font: inherit; padding: 2px 4px; }
#cloud-perf button, #cloud-perf select { background: #1e3149; color: #dfeef6; border: 1px solid #3c5a74; font: inherit; padding: 4px 8px; cursor: pointer; border-radius: 4px; }
#cloud-perf .cp-r { padding: 2px 0; width: 26px; }
#cloud-perf .cp-bar { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
#cloud-perf .cp-stats { font: 12px/1.4 ui-monospace, Consolas, monospace; background: #0b1823; border: 1px solid #27425a; border-radius: 4px; padding: 6px 8px; white-space: pre; position: sticky; top: -10px; z-index: 1; }
#cloud-perf .cp-cmp { position: static; margin-top: 6px; border-color: #5a4a27; }
#cloud-perf .cp-up { color: #ff5a4e; font-weight: 700; text-align: center; } #cloud-perf .cp-dn { color: #4fdc78; font-weight: 700; text-align: center; }
#cloud-perf .cp-hint { grid-column: 2 / 4; font-size: 12px; }
#cloud-perf .cp-cost { font-size: 11px; color: #8fb0c4; margin: 2px 0 4px; }
#cloud-perf .cp-note { font-size: 11px; color: #8fb0c4; margin-top: 6px; white-space: pre-wrap; }`;
    document.head.append(css);
    const title = document.createElement('h3'); title.textContent = '雲的效能（F9）';
    const close = document.createElement('button'); close.type = 'button'; close.textContent = '關閉'; close.classList.add('ui-close'); close.onclick = () => this.setVisible(false);
    title.append(close);
    const btn = (t: string, f: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.onclick = f; return b; };
    const bar = document.createElement('div'); bar.className = 'cp-bar';
    this.applyBtn.type = 'button'; this.applyBtn.onclick = () => this.applyPending();
    this.applyBtn.style.cssText = 'background:#7a4b12;border-color:#f3c46b;color:#fff;font-weight:600';
    bar.append(this.applyBtn, btn('全部恢復預設', () => { this.pending = {}; this.heavyRun(() => this.getVol()?.clearPerfOv()); }), btn('複製數值', () => this.copy()));
    this.stats.className = 'cp-stats'; this.stats.setAttribute('role', 'status');
    this.cmpEl.className = 'cp-stats cp-cmp'; this.cmpEl.hidden = true;
    this.note.className = 'cp-note';
    el.append(title, this.stats, this.cmpEl, bar, this.body, this.note);
    for (const ev of ['keydown', 'keyup'] as const) el.addEventListener(ev, (e) => { if ((e as KeyboardEvent).code !== 'F9') e.stopPropagation(); });
    document.body.append(el);
    window.addEventListener('keydown', (e) => { if (e.code === 'F9') { e.preventDefault(); this.toggle(); } });
  }
  toggle() { this.setVisible(!this.visible); }
  setVisible(v: boolean) {
    if (v === this.visible) return;
    this.visible = v; this.el.hidden = !v;
    this.gpu.live = v && this.gpu.supported;
    cancelAnimationFrame(this.raf); clearInterval(this.timer);
    if (!v) return;
    this.build();
    this.frames = 0; this.lastT = performance.now(); this.gpu.takeLive(); this.hist = []; this.cmp = null; this.renderCmp();
    const tick = () => { this.frames++; this.raf = requestAnimationFrame(tick); };
    this.raf = requestAnimationFrame(tick);
    this.timer = window.setInterval(() => this.refreshStats(), 1000);
    this.stats.textContent = '量測中…';
  }
  private refreshStats() {
    if (this.compiling) return;
    const now = performance.now(), dt = now - this.lastT, fps = this.frames * 1000 / Math.max(1, dt);
    this.frames = 0; this.lastT = now;
    const lines = [`FPS ${fps.toFixed(1).padStart(5)}   每幀 ${(1000 / Math.max(0.1, fps)).toFixed(1)} ms`];
    if (!this.gpu.supported) { lines.push('（這個瀏覽器沒有 GPU 計時，只能看 FPS）'); this.sample(fps, {}); }
    else {
      const { n, ms } = this.gpu.takeLive();
      if (n) this.sample(fps, ms);
      const ent = Object.entries(ms).sort((a, b) => b[1] - a[1]);
      const tot = ent.reduce((s, e) => s + e[1], 0), cl = ent.filter(([k]) => k.startsWith('cloud')).reduce((s, e) => s + e[1], 0);
      if (!n) lines.push('（暫停中或還沒有 GPU 資料）');
      else {
        lines.push(`GPU 合計 ${tot.toFixed(2).padStart(6)} ms   其中雲 ${cl.toFixed(2)} ms`);
        for (const [k, v] of ent.slice(0, 7)) lines.push(`  ${(PASS_LABEL[k] || k).padEnd(10, '　')} ${v.toFixed(2).padStart(6)} ms`);
      }
    }
    const vol = this.getVol();
    if (vol && vol.half) lines.push('雲的設定是「中」：運算量減半（沒調過的主光線步數、步長、朝太陽步數會被減半）');
    this.stats.textContent = lines.join('\n');
  }
  private build() {
    this.body.textContent = '';
    this.updApply();
    const vol = this.getVol();
    if (!vol) { this.note.textContent = '⚠ 目前沒有開啟體積雲（或還沒出擊），調整不會看到效果。'; return; }
    for (const g of GROUPS) {
      const h = document.createElement('h4'); h.textContent = g.title; this.body.append(h);
      for (const r of g.rows) this.body.append(this.row(vol, r));
    }
    this.note.textContent = '每一項兩側的箭頭：紅 ◀／▶ = 往這邊調吃效能，綠 = 往這邊調省效能（開關項目看右邊的 ▲▼）。\n沒有標記的項目調整立刻生效。\n標「⟳」的項目要重新編譯雲的著色器（畫面會停幾秒）：改完先不生效，按上面的「套用」才一次編譯；可以一次改好幾項再套用。同一組設定第二次切換通常會快很多（瀏覽器有快取）。\n黃字 = 已調過（↺ 回到預設）。調過的值自動存在這台電腦的瀏覽器裡，會蓋過設定頁的「體積雲解析度」「雲影更新」。\n調好後按「複製數值」貼給我，我會寫進程式預設值。';
  }
  /** 第 44.12 版（使用者指定）：每一項旁邊用紅綠箭頭標示往哪邊調吃效能（紅）、往哪邊調省效能（綠） */
  private arrow(dir: 'left' | 'right', costly: boolean, none = false) {
    const e = document.createElement('span'); if (none) return e; e.className = costly ? 'cp-up' : 'cp-dn';
    e.textContent = dir === 'left' ? '◀' : '▶'; e.title = costly ? '往這邊調：吃效能' : '往這邊調：省效能';
    e.setAttribute('aria-label', e.title); return e;
  }
  private hint(r: Row, onWord: string, offWord: string) {
    const e = document.createElement('span'); e.className = 'cp-hint';
    if (r.cost === 0) { e.textContent = '（效能幾乎不受影響）'; e.style.color = '#8fb0c4'; return e; }
    const up = (r.cost ?? 1) > 0;
    const a = document.createElement('span'); a.className = 'cp-up'; a.textContent = '▲ ' + (up ? onWord : offWord) + '吃效能';
    const b = document.createElement('span'); b.className = 'cp-dn'; b.textContent = '　▼ ' + (up ? offWord : onWord) + '省效能';
    e.append(a, b); return e;
  }
  private row(vol: any, r: Row): HTMLElement {
    const row = document.createElement('div'); row.className = 'cp-row'; row.title = r.tip;
    const label = document.createElement('label');
    const name = document.createElement('b'); name.textContent = r.label;
    const mark = document.createElement('i');
    const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'cp-r'; reset.textContent = '↺'; reset.title = '回到預設值';
    const isOv = () => Object.prototype.hasOwnProperty.call(vol.perfOv, r.k);
    const isPend = () => Object.prototype.hasOwnProperty.call(this.pending, r.k);
    const upd = () => { mark.textContent = isPend() ? '未套用' : isOv() ? '已調過' : ''; mark.style.color = isPend() ? '#ff8a5c' : ''; this.updApply(); };
    // 第 44.11 版：⟳ 項目先記在 pending，按「套用」才生效；undefined = 回到預設
    const put = (v: number | boolean | undefined) => { if (r.heavy) { this.pending[r.k] = v; } else { const from = vol.perfGet(r.k); vol.setPerfOv(r.k, v); this.noteChange(r, from, vol.perfGet(r.k)); } };
    const peek = () => (r.heavy && isPend() ? (this.pending[r.k] === undefined ? undefined : this.pending[r.k]) : null);
    if (r.heavy) name.textContent = '⟳ ' + r.label;
    label.append(name, mark);
    if ('bool' in r) {
      const pv = peek(); const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = typeof pv === 'boolean' ? pv : !!vol.perfGet(r.k); cb.setAttribute('aria-label', r.label);
      cb.onchange = () => { put(cb.checked); upd(); };
      reset.onclick = () => { put(undefined); if (!r.heavy) cb.checked = !!vol.perfGet(r.k); upd(); };
      const wrap = document.createElement('span'); wrap.append(cb);
      row.append(label, wrap, this.hint(r, '開', '關'), document.createElement('span'), reset);
      upd(); return row;
    }
    const sc = r.scale || 1, unit = r.unit ? ' ' + r.unit : '';
    const get = () => { const pv = peek(); const v = typeof pv === 'number' ? pv : vol.perfGet(r.k); return typeof v === 'number' ? v / sc : NaN; };
    if (r.opts) {
      const sel = document.createElement('select'); sel.setAttribute('aria-label', r.label);
      for (const o of r.opts) sel.add(new Option(String(o), String(o)));
      const cur = get(); if (Number.isFinite(cur)) sel.value = String(cur);
      sel.onchange = () => { put(+sel.value * sc); upd(); };
      reset.onclick = () => { put(undefined); if (!r.heavy) sel.value = String(get()); upd(); };
      sel.style.width = '100%';
      row.append(label, this.arrow('left', (r.cost ?? 1) < 0), sel, this.arrow('right', (r.cost ?? 1) > 0), document.createElement('span'), reset);
      upd(); return row;
    }
    const range = document.createElement('input'); range.type = 'range'; range.min = String(r.min); range.max = String(r.max); range.step = String(r.step); range.setAttribute('aria-label', r.label);
    const num = document.createElement('input'); num.type = 'number'; num.step = String(r.step); num.setAttribute('aria-label', r.label + '（數值）' + unit);
    const show = () => { const v = get(); if (Number.isFinite(v)) { range.value = String(v); num.value = String(+v.toFixed(4)); } };
    const set = (v: number) => { if (!Number.isFinite(v)) return; put(v * sc); show(); upd(); };
    range.oninput = () => set(Number(range.value));
    num.onchange = () => set(Number(num.value));
    reset.onclick = () => { put(undefined); if (!r.heavy) show(); upd(); };
    if (unit) name.textContent = r.label + '（' + r.unit + '）';
    row.append(label, this.arrow('left', (r.cost ?? 1) < 0, r.cost === 0), range, this.arrow('right', (r.cost ?? 1) > 0, r.cost === 0), num, reset);
    show(); upd(); return row;
  }
  private fmt(r: Row, v: unknown) { if (typeof v === 'boolean') return v ? '開' : '關'; if (typeof v !== 'number') return '?'; const sc = 'scale' in r && r.scale ? r.scale : 1; return String(+(v / sc).toFixed(4)) + ('unit' in r && r.unit ? ' ' + r.unit : ''); }
  private noteChange(r: Row, from: unknown, to: unknown) {
    const now = performance.now();
    if (!this.cmp || this.cmp.done) {
      if (!this.hist.length) return;
      const avg = this.avg(this.hist);
      this.cmp = { before: avg, changes: new Map(), at: now, after: [], done: false };
    }
    const c = this.cmp, old = c.changes.get(r.k);
    c.changes.set(r.k, { label: r.label, from: old ? old.from : this.fmt(r, from), to: this.fmt(r, to) });
    c.at = now; c.after = [];
    this.renderCmp();
  }
  private avg(list: { fps: number; ms: Record<string, number> }[]) {
    const ms: Record<string, number> = {}; let fps = 0;
    for (const x of list) { fps += x.fps; for (const [k, v] of Object.entries(x.ms)) ms[k] = (ms[k] ?? 0) + v; }
    for (const k of Object.keys(ms)) ms[k] /= list.length;
    return { fps: fps / Math.max(1, list.length), ms };
  }
  private sample(fps: number, ms: Record<string, number>) {
    const c = this.cmp;
    if (c && !c.done && !this.compiling) {
      if (performance.now() - c.at >= CMP_WAIT) { c.after.push({ fps, ms }); if (c.after.length >= CMP_N) c.done = true; this.renderCmp(); }
      return;      // 變更後的穩定期間不放進「變更前」的歷史
    }
    this.hist.push({ fps, ms }); if (this.hist.length > CMP_N) this.hist.shift();
  }
  private renderCmp() {
    const c = this.cmp; if (!c) { this.cmpEl.hidden = true; return; }
    this.cmpEl.hidden = false;
    const L = ['變更：' + [...c.changes.values()].map((x) => `${x.label} ${x.from} → ${x.to}`).join('；')];
    if (!c.after.length) { L.push(this.compiling ? '等編譯完成後開始量…' : '調整後等 5 秒，再量 5 秒…'); this.cmpEl.textContent = L.join('\n'); return; }
    const a = this.avg(c.after), b = c.before;
    const sg = (d: number, dig = 2) => (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(d).toFixed(dig);
    const pad = (t: string) => t + '　'.repeat(Math.max(0, 9 - t.length));
    L.push(`${c.done ? '結果（調整前 5 秒 vs 調整後第 5～10 秒的平均）' : `量測中 ${c.after.length}/${CMP_N} 秒…`}`);
    L.push(`${pad('FPS')} ${b.fps.toFixed(1).padStart(6)} → ${a.fps.toFixed(1).padStart(6)}  ${sg(a.fps - b.fps, 1)}`);
    if (this.gpu.supported) {
      const tot = (m: Record<string, number>) => Object.values(m).reduce((x, y) => x + y, 0);
      const cl = (m: Record<string, number>) => Object.entries(m).filter(([k]) => k.startsWith('cloud')).reduce((x, e) => x + e[1], 0);
      L.push(`${pad('GPU 合計')} ${tot(b.ms).toFixed(2).padStart(6)} → ${tot(a.ms).toFixed(2).padStart(6)}  ${sg(tot(a.ms) - tot(b.ms))} ms`);
      L.push(`${pad('其中雲')} ${cl(b.ms).toFixed(2).padStart(6)} → ${cl(a.ms).toFixed(2).padStart(6)}  ${sg(cl(a.ms) - cl(b.ms))} ms`);
      const keys = [...new Set([...Object.keys(a.ms), ...Object.keys(b.ms)])].map((k) => ({ k, d: (a.ms[k] ?? 0) - (b.ms[k] ?? 0) })).sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
      const shown = keys.filter((x) => Math.abs(x.d) >= 0.05);
      for (const x of shown.slice(0, 10)) L.push(`  ${pad(PASS_LABEL[x.k] || x.k)} ${(b.ms[x.k] ?? 0).toFixed(2).padStart(6)} → ${(a.ms[x.k] ?? 0).toFixed(2).padStart(6)}  ${sg(x.d)} ms ${x.d > 0 ? '▲' : '▼'}`);
      if (!shown.length) L.push('  各段差異都小於 0.05 ms');
    }
    L.push('（前後的畫面內容不同也會影響數字：比較時盡量維持同樣的飛行方向和位置）');
    this.cmpEl.textContent = L.join('\n');
  }
  private updApply() {
    const n = Object.keys(this.pending).length;
    this.applyBtn.textContent = this.compiling ? '編譯中…' : n ? `套用 ⟳ 變更（${n} 項）` : '套用 ⟳ 變更';
    this.applyBtn.disabled = this.compiling || !n;
    this.applyBtn.style.opacity = n && !this.compiling ? '1' : '0.45';
  }
  private applyPending() {
    const vol = this.getVol(); if (!vol || this.compiling) return;
    const p = this.pending; this.pending = {};
    this.heavyRun(() => { for (const [k, v] of Object.entries(p)) { const r = ALL_ROWS.find((x) => x.k === k); const from = vol.perfGet(k); vol.setPerfOv(k, v); if (r) this.noteChange(r, from, vol.perfGet(k)); } });
  }
  /** 先把「編譯中」畫出來（等兩幀），再做會重新編譯的事；之後量第一幀花了多久 */
  private heavyRun(fn: () => void) {
    this.compiling = true; this.updApply();
    this.stats.textContent = '⟳ 重新編譯雲的著色器中…畫面會停幾秒，請稍候';
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const t0 = performance.now();
      try { fn(); } catch (e) { console.warn(e); }
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const sec = (performance.now() - t0) / 1000;
        this.compiling = false; this.build();
        if (this.cmp && !this.cmp.done) { this.cmp.at = performance.now(); this.cmp.after = []; }
        this.frames = 0; this.lastT = performance.now(); this.gpu.takeLive();
        this.stats.textContent = `⟳ 套用完成（重新編譯約 ${sec.toFixed(1)} 秒）。量測中…`;
      }));
    }));
  }
  private copy() {
    const vol = this.getVol();
    const text = JSON.stringify(vol ? vol.perfOv : {}, null, 1);
    const done = (ok: boolean) => { this.note.textContent = (ok ? '已複製：\n' : '無法自動複製，請手動選取：\n') + text; };
    try { navigator.clipboard.writeText(text).then(() => done(true), () => done(false)); } catch { done(false); }
  }
}
