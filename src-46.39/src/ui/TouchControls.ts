import type { InputManager as Input } from '../input/Input';

/**
 * 手機（觸控螢幕）操作。只在觸控裝置、飛行中顯示。
 * 第 41.36 版改成類似 ACE COMBAT「標準操作（Standard）」的簡化版（實際的姿態換算在 main.ts 的 touchAssist）：
 * 第 41.67 版：搖桿改成浮動式（按在畫面左半邊哪裡就出現在哪裡）、十字形死區、放開後飛機慢慢改平；按住畫面空白處拖曳 = 轉鏡頭；新增雷達鈕。
 *   左半邊：虛擬搖桿。左右 = 往左／右轉彎（飛機自己壓坡度、自己拉桿，放開自動改平；不會滾轉翻覆），
 *         上下 = 機鼻上下（往下拉是抬頭，跟手把一樣）。拉到底一會兒自動發動 High-G。
 *   右側：油門搖桿（往上推加速、推到頂是後燃器；往下拉減速；放開回到巡航）。
 *   右下：機砲（按住連射）、飛彈；上方小按鈕：換兵裝、換目標。右上：暫停（第 45.30 版：觸控螢幕在任何操作方式、演出中都保留）。
 *   熱焰彈自動：有飛彈追近時自動放。
 * 按鈕等同按住對應的鍵盤鍵（Input.setVirtual），所以和鍵盤、手把的行為完全一樣。
 */
export class TouchControls {
  readonly root: HTMLDivElement;
  private knob: HTMLDivElement;
  private base: HTMLDivElement;
  private stickId: number | null = null;
  private cx = 0;
  private cy = 0;
  /** 這台裝置是觸控螢幕（偵測結果） */
  readonly deviceTouch: boolean;
  /** 第 45.03 版（使用者指定）：設定裡的「操作方式」——auto 依裝置、touch 手機操作、desktop 電腦操作（滑鼠、鍵盤、手把） */
  mode: 'auto' | 'touch' | 'desktop' = 'auto';
  get enabled() { return this.mode === 'touch' || (this.mode === 'auto' && this.deviceTouch); }
  /** 油門搖桿：-1（減速）～0（巡航）～1（後燃器） */
  thr = 0;
  /** 正在顯示、可以操作（飛行中、不是自動飛行）：main.ts 用它決定要不要套用簡化操作 */
  active = false;
  private thrReset = () => {};
  private stickReset = () => {};
  /** 搖桿推到底（任何方向；推到外圈 95% 以上） */
  stickEdge = false; private lookReset = () => {};
  /** 第 41.57 版：空拍機模式的觸控操作（左搖桿移動、拖曳畫面轉視角、右側滑桿升降、速度鈕、武器鈕） */
  drone = false;
  /** 空拍機：這一幀累積的視角拖曳量（像素），主程式讀完要歸零 */
  lookX = 0; lookY = 0;
  /** 空拍機：速度鈕被按了幾下（主程式讀完要歸零） */
  speedTaps = 0;
  private thrLab!: HTMLDivElement; private speedBtn!: HTMLDivElement; private look!: HTMLDivElement;

  constructor(private input: Input) {
    this.deviceTouch = typeof window !== 'undefined' && ('ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0) && matchMedia('(pointer: coarse)').matches;
    const root = (this.root = document.createElement('div'));
    root.className = 'tc-root';
    root.style.display = 'none';
    // ---- 空拍機：拖曳畫面空白處轉視角（放在最底層，搖桿與按鈕蓋在上面；支援同時用另一指操作搖桿）
    const look = (this.look = document.createElement('div'));
    look.className = 'tc-look';
    root.appendChild(look);
    const lookIds = new Map<number, { x: number; y: number }>();
    look.addEventListener('touchstart', (e) => { e.preventDefault(); for (const t of Array.from(e.changedTouches)) lookIds.set(t.identifier, { x: t.clientX, y: t.clientY }); }, { passive: false });
    look.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) {
        const p = lookIds.get(t.identifier); if (!p) continue;
        const dx = t.clientX - p.x, dy = t.clientY - p.y; p.x = t.clientX; p.y = t.clientY;
        if (this.drone) { this.lookX += dx; this.lookY += dy; }
        else {
          // 第 41.67 版：飛行中按住畫面空白處拖曳 = 轉鏡頭環顧（等同右搖桿；放開自動回正）。拖半個畫面寬 = 轉到底
          const k = 2.2 / Math.max(200, window.innerWidth);
          this.input.touch.lookX = Math.max(-1, Math.min(1, this.input.touch.lookX + dx * k));
          this.input.touch.lookY = Math.max(-1, Math.min(1, this.input.touch.lookY + dy * k));
        }
      }
    }, { passive: false });
    const lookEnd = (e: TouchEvent) => { for (const t of Array.from(e.changedTouches)) lookIds.delete(t.identifier); if (lookIds.size === 0) { this.input.touch.lookX = 0; this.input.touch.lookY = 0; } };
    this.lookReset = () => { lookIds.clear(); this.input.touch.lookX = 0; this.input.touch.lookY = 0; };
    look.addEventListener('touchend', lookEnd); look.addEventListener('touchcancel', lookEnd);
    // ---- 虛擬搖桿（第 41.67 版：浮動式）：平常不顯示；手指按在畫面左半邊的任何地方，搖桿就出現在那個位置，以按下的位置當中心
    const zone = document.createElement('div');
    zone.className = 'tc-zone';
    root.appendChild(zone);
    const base = (this.base = document.createElement('div'));
    base.className = 'tc-stick';
    const knob = (this.knob = document.createElement('div'));
    knob.className = 'tc-knob';
    base.appendChild(knob);
    root.appendChild(base);
    const R = () => Math.max(40, base.offsetWidth * 0.5);
    /** 十字形死區：主要往左右推時忽略小幅度的上下（反之亦然），不會稍微偏一點就變成拉桿或俯衝 */
    const gate = (a: number, other: number, cone: number) => { const m = Math.abs(a) - Math.abs(other) * cone; return m <= 0 ? 0 : Math.sign(a) * m / (1 - Math.min(0.9, Math.abs(other) * cone * 0.5)); };
    const move = (x: number, y: number) => {
      const r = R();
      let dx = x - this.cx, dy = y - this.cy; const d = Math.hypot(dx, dy);
      // 手指拖出搖桿範圍：中心跟著手指走（不用抬手重按）
      if (d > r * 1.25) { const ex = (d - r * 1.25) / d; this.cx += dx * ex; this.cy += dy * ex; dx = x - this.cx; dy = y - this.cy; place(); }
      const d2 = Math.hypot(dx, dy), k = d2 > r ? r / d2 : 1;
      const px = dx * k, py = dy * k;
      knob.style.transform = `translate(${px}px, ${py}px)`;
      this.stickEdge = Math.hypot(px, py) >= r * 0.95;      // 第 41.75 版：推到底（任何方向）
      let nx = px / r, ny = py / r;
      const m = Math.hypot(nx, ny), dead = 0.12;
      if (m < dead) { nx = 0; ny = 0; } else { const sc = (m - dead) / (1 - dead) / m; nx *= sc; ny *= sc; }
      // 第 41.83 版：上下推著的時候左右也要有效（斜推＝邊拉邊傾斜偏移）：左右的十字門檻 0.3 → 0.1
      const gx = this.drone ? nx : gate(nx, ny, 0.1), gy = this.drone ? ny : gate(ny, nx, 0.55);      // 上下的門檻比較高：左右是主要動作
      const curve = (v: number) => Math.sign(v) * Math.pow(Math.min(1, Math.abs(v)), 1.5);      // 中間細膩、推到底才滿舵（第 45.92 版：1.25 → 1.5，手機實測拖 50 px 就 61%，太敏感）
      this.input.touch.x = curve(gx); this.input.touch.y = curve(gy);
    };
    const place = () => { const r = base.offsetWidth * 0.5; base.style.left = (this.cx - r) + 'px'; base.style.top = (this.cy - r) + 'px'; };
    const reset = () => { this.stickEdge = false; this.stickId = null; knob.style.transform = ''; base.classList.remove('on'); this.input.touch.x = 0; this.input.touch.y = 0; };
    this.stickReset = reset;
    zone.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (this.stickId !== null) return;
      const t = e.changedTouches[0];
      base.classList.add('on');
      const r = base.offsetWidth * 0.5, W = window.innerWidth, H = window.innerHeight;
      this.stickId = t.identifier;
      this.cx = Math.max(r + 4, Math.min(W - r - 4, t.clientX)); this.cy = Math.max(r + 4, Math.min(H - r - 4, t.clientY));
      place(); move(t.clientX, t.clientY);
    }, { passive: false });
    zone.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) if (t.identifier === this.stickId) move(t.clientX, t.clientY);
    }, { passive: false });
    const end = (e: TouchEvent) => { for (const t of Array.from(e.changedTouches)) if (t.identifier === this.stickId) reset(); };
    zone.addEventListener('touchend', end); zone.addEventListener('touchcancel', end);
    // ---- 油門搖桿（第 41.36 版）：上下滑動，放開回到中間（巡航）
    const thr = document.createElement('div'); thr.className = 'tc-thrbar';
    const thk = document.createElement('div'); thk.className = 'tc-thrknob'; thr.appendChild(thk);
    const thl = (this.thrLab = document.createElement('div')); thl.className = 'tc-thrlab'; thl.innerHTML = '<span>加速</span><span>減速</span>'; thr.appendChild(thl);
    root.appendChild(thr);
    let thrId: number | null = null;
    const thrMove = (y: number) => {
      const b = thr.getBoundingClientRect(), h = b.height * 0.5, v = Math.max(-1, Math.min(1, (b.top + h - y) / (h * 0.8)));
      this.thr = v; thk.style.transform = `translateY(${-v * h * 0.8}px)`;
    };
    const thrEnd = (e: TouchEvent) => { for (const t of Array.from(e.changedTouches)) if (t.identifier === thrId) { thrId = null; this.thr = 0; thk.style.transform = ''; } };
    thr.addEventListener('touchstart', (e) => { e.preventDefault(); const t = e.changedTouches[0]; thrId = t.identifier; thrMove(t.clientY); }, { passive: false });
    thr.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of Array.from(e.changedTouches)) if (t.identifier === thrId) thrMove(t.clientY); }, { passive: false });
    thr.addEventListener('touchend', thrEnd); thr.addEventListener('touchcancel', thrEnd);
    this.thrReset = () => { thrId = null; this.thr = 0; thk.style.transform = ''; };
    // ---- 按鈕
    const btn = (label: string, id: string, cls: string) => {
      const b = document.createElement('div');
      b.className = 'tc-btn ' + cls; b.textContent = label;
      const on = (e: TouchEvent) => { e.preventDefault(); b.classList.add('on'); this.input.setVirtual(id, true); if (id === 'fire' || id === 'gun' || id === 'flare') try { navigator.vibrate?.(id === 'gun' ? 8 : 18); } catch { /* 不支援震動 */ } };
      const off = (e: TouchEvent) => { e.preventDefault(); b.classList.remove('on'); this.input.setVirtual(id, false); };
      b.addEventListener('touchstart', on, { passive: false });
      b.addEventListener('touchend', off, { passive: false });
      b.addEventListener('touchcancel', off, { passive: false });
      root.appendChild(b);
      return b;
    };
    btn('Ⅱ', 'pause', 'tc-pause');
    btn('機砲', 'gun', 'tc-gun');
    btn('飛彈', 'fire', 'tc-fire');
    btn('兵裝', 'weapon', 'tc-wpn');
    btn('目標', 'target', 'tc-tgt');
    btn('雷達', 'radar', 'tc-radar');      // 第 41.67 版：切換雷達距離
    // 第 45.03 版（參考 ACE COMBAT 7 的標準操作：左搖桿轉向、L1／R1 偏航微調、L3+R3 熱焰彈、R3 換視角、△ 長按追蹤目標）：
    //   補上偏航微調（機砲瞄準時左右小修正）、視角切換（第 45.22 版：熱焰彈只用自動，拿掉手動按鈕）；「目標」按住不放 = 追蹤目標的鏡頭
    btn('◁', 'yawL', 'tc-yawl');
    btn('▷', 'yawR', 'tc-yawr');
    btn('視角', 'view', 'tc-view');
    // 空拍機：速度段切換（x1 → x4 → x20 → x100 → x300）
    const sb = (this.speedBtn = document.createElement('div'));
    sb.className = 'tc-btn tc-spd'; sb.textContent = '速度\nx1';
    sb.addEventListener('touchstart', (e) => { e.preventDefault(); sb.classList.add('on'); this.speedTaps++; }, { passive: false });
    const sbOff = (e: TouchEvent) => { e.preventDefault(); sb.classList.remove('on'); };
    sb.addEventListener('touchend', sbOff, { passive: false }); sb.addEventListener('touchcancel', sbOff, { passive: false });
    root.appendChild(sb);
    document.body.appendChild(root);
  }

  /** 第 41.57 版：切換成空拍機的配置（每幀呼叫；只有改變時才動 DOM） */
  setDrone(on: boolean) {
    if (this.drone === on) return;
    this.drone = on;
    this.root.classList.toggle('tc-drone', on);
    this.thrLab.innerHTML = on ? '<span>上升</span><span>下降</span>' : '<span>加速</span><span>減速</span>';
    this.lookX = this.lookY = 0; this.speedTaps = 0;
    this.stickReset(); this.lookReset(); this.thrReset();
  }
  setSpeedLabel(t: string) { if (this.speedBtn.dataset.v !== t) { this.speedBtn.dataset.v = t; this.speedBtn.textContent = '速度 ' + t; } }
  /** 第 45.30 版：右上角的暫停鈕現在有沒有顯示（FPS 要排在它下面） */
  pauseShown = false;
  /** 每幀呼叫：飛行中才顯示；autopilot = 自動飛行、演出中（只顯示暫停鈕） */
  setVisible(on: boolean, autopilot = false) {
    // 第 45.30 版（使用者回報：手機在設定選了「電腦操作（滑鼠、鍵盤、手把）」，右上角的暫停鈕跟著不見，沒帶手把就再也進不了設定改回來）：
    //   觸控螢幕的裝置不管選哪一種操作方式，飛行中都一定留著右上角的暫停鈕（點了才能回到暫停選單、設定）；只有搖桿與其他按鈕依操作方式收起來
    const padOnly = on && this.deviceTouch && !this.enabled;
    if (this.root.classList.contains('tc-padonly') !== padOnly) {
      this.root.classList.toggle('tc-padonly', padOnly);
      if (padOnly) { this.stickReset(); this.lookReset(); this.thrReset(); for (const id of ['gun', 'fire', 'weapon', 'target', 'radar', 'yawL', 'yawR', 'flare', 'view']) this.input.setVirtual(id, false); this.root.querySelectorAll('.tc-btn.on:not(.tc-pause)').forEach((b) => b.classList.remove('on')); }
    }
    // 第 41.33 版：自動飛行（AI 駕駛）時只留右上角的暫停鈕，其他按鈕與搖桿都收起來
    const ap = this.enabled && on && autopilot;
    if (this.root.classList.contains('tc-ap') !== ap) {
      this.root.classList.toggle('tc-ap', ap);
      if (ap) { this.stickReset(); for (const id of ['gun', 'fire', 'weapon', 'target', 'radar', 'yawL', 'yawR', 'flare', 'view']) this.input.setVirtual(id, false); this.thrReset(); this.root.querySelectorAll('.tc-btn.on:not(.tc-pause)').forEach((b) => b.classList.remove('on')); }
    }
    const v = (this.enabled && on) || padOnly;
    this.active = this.enabled && on && !autopilot;
    this.pauseShown = v;
    const d = v ? '' : 'none';
    if (this.root.style.display !== d) {
      this.root.style.display = d;
      if (!v) { this.stickReset(); this.lookReset(); for (const id of ['pause', 'gun', 'fire', 'weapon', 'target', 'radar', 'yawL', 'yawR', 'flare', 'view']) this.input.setVirtual(id, false); this.thrReset(); this.root.querySelectorAll('.tc-btn.on').forEach((b) => b.classList.remove('on')); }
    }
  }
}
