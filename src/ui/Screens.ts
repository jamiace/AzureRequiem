import { PERF } from '../core/Perf';
import type { GpuCapture } from '../render/GpuCapture';
import { HOUR_SPEEDS, WEATHER_TYPES } from '../render/AtmosphereCycle';
import type { AtmosphereCycle, WeatherId } from '../render/AtmosphereCycle';
import { VERSION } from '../version';
import { AircraftRegistry, relativeStats, Faction } from '../data/aircraft';
import { WEAPONS, weaponLabel } from '../data/weapons';
import { STINGRAY } from '../data/stingray';
import { SpecialWeapons } from '../game/SpecialWeapons';
import { MissionRoster, UnitLoadout, RosterStore, defaultRoster, sanitizeRoster, DEFAULT_ROSTER_JSON, WEATHERS, START_DISTANCES, ALTITUDES, PAINTS, SQUADRONS, MAX_WAVES, MIN_WAVE_SIZE, MAX_WAVE_SIZE, newEnemyUnit, mission2Waves, MISSIONS, D02_ENABLED, MISSION_ENV, MISSION_TIME_SCALE, missionKey } from '../data/roster';
import { ENEMY_STYLES, WINGMAN_STYLES, SKILLS, DIFFICULTIES, AI_GROUPS } from '../data/aiProfiles';
import { Settings, saveSettings, defaultSettings } from '../core/settings';
import { BenchResult, BenchReport, BenchMode, CloudTier, TIER_LABEL, TIER_DESC, STAB_LABEL, loadBench, loadReport, tierOf, setTier, stageGrade, stabGrade, benchSeconds } from '../core/Bench';
import { drawReport, probe, reportFileName, reportHeight, REPORT_W } from './BenchReport';
import { MissionStore, mergeScript } from '../game/MissionScript';
import type { Cheats } from '../game/Sim';
import titleBg from '../../assets/title/background.webp';
import titlePanel from '../../assets/title/menu_panel.webp';
import titlePress from '../../assets/title/press_any_key.webp';
import titleBar from '../../assets/title/select_bar.webp';
import titleStart from '../../assets/title/choice_start.webp';
import titleOption from '../../assets/title/choice_option.webp';
import titleExit from '../../assets/title/choice_credits.webp';      // 第 45.03 版（使用者提供新圖）：Exit 改成 Credits
import titleQuit from '../../assets/title/choice_exit.webp';      // 47.01（導演：標題畫面之前有一個 Quit，要做回去，exe 版才能關閉）：原本的 Exit 圖，只在桌面版顯示
import titleArrow from '../../assets/title/select_arrow.webp';
const TITLE = { quit: titleQuit, bg: titleBg, panel: titlePanel, press: titlePress, bar: titleBar, start: titleStart, option: titleOption, exit: titleExit, arrow: titleArrow };
/**
 * 第 43.39 版：載入畫面期間先把標題畫面的圖下載並解碼好（留著參照，瀏覽器才不會丟掉解碼結果），
 *   切到標題畫面時就是完整的，不會先出現只有底色與左下角文字的空畫面。最多等 timeoutMs
 */
const titleKeep: HTMLImageElement[] = [];
let titleP: Promise<void> | null = null;
export function preloadTitleImages(timeoutMs = 6000): Promise<void> {
  if (!titleP) titleP = Promise.all(Object.values(TITLE).map((src) => {
    const im = new Image(); im.decoding = 'async'; im.src = src; titleKeep.push(im);
    return (im.decode ? im.decode() : new Promise<void>((r) => { im.onload = () => r(); im.onerror = () => r(); })).catch(() => undefined);
  })).then(() => undefined);
  return Promise.race([titleP, new Promise<void>((r) => setTimeout(r, timeoutMs))]);
}
function ensureTitleStyle() {
  if (document.getElementById('title-style')) return;
  const st = document.createElement('style'); st.id = 'title-style';
  st.textContent = '@keyframes pakPulse{0%,100%{opacity:.08;filter:none}45%,55%{opacity:1;filter:drop-shadow(0 0 10px rgba(140,200,255,.95)) brightness(1.25)}} .padfocus{outline:3px solid var(--signal)!important;outline-offset:2px;box-shadow:0 0 0 5px rgba(244,196,48,.25)!important}@keyframes arNudge{0%,100%{margin-left:0}50%{margin-left:-.35%}}@keyframes titleIn{from{opacity:0;transform:translateY(-1.5%)}to{opacity:1;transform:none}}@keyframes bgIn{from{opacity:0;transform:scale(1.04)}to{opacity:1;transform:none}}';
  document.head.appendChild(st);
}
import { InputManager, PAD_ACTIONS, KEY_ACTIONS, keyName, padBindingName } from '../input/Input';
import { Debrief } from './Debrief';
import { ModelPreview } from './ModelPreview';
import { trigWall } from '../input/Haptics';
import { COMMON } from '../data/common';
import { toKmh } from '../core/math';
import type { Sim } from '../game/Sim';
import type { AudioEngine } from '../audio/Audio';
import type { Radio } from '../game/Radio';
import { VOICE_CAST } from '../game/Radio';
import { openWeaponPicker, weaponPickItems, pickerBusy } from './WeaponPicker';
import { tuningSections, getPath, setPath, collectTuning, applyTuning, TuningStore } from '../core/Tuning';

export interface GameApi {
  resupplySel: { sp1: string | null; sp2: string | null; allowed: string[] };
  resupplyDone(): void;
  settings: Settings;
  gpuName: string;
  demo: boolean;
  setDemo(on: boolean): boolean;
  gpuKind: 'discrete' | 'integrated' | 'software' | 'unknown';
  input: InputManager;
  audio: AudioEngine;
  radio: Radio;
  onTuningApplied(): void;
  roster: MissionRoster;
  sim: Sim | null;
  launch(free?: boolean): void;
  resume(): void;
  openDebugPanel(): void;
  cheats: Cheats;
  applyCheats(): void;
  restart(): void;
  toPreflight(): void;
  toMenu(): void;
  applySettings(): void;
  click(): void;
  inRange: boolean;
  enterRange(): void;
  nukeTest(distanceKm?: number): void;
  readonly gpuCapture: GpuCapture;
  /** 第 45.67 版：體積雲已經建好（可以直接切換；沒有的話要重新整理） */
  readonly volAvailable: boolean;
  /** 第 45.67 版：設定頁的效能測試（重新載入後自動開始） */
  requestBench(back: string, mode?: BenchMode): void;
  exportGpuCapture(): Promise<void>;
  startPerf(): void;
  stopPerf(): void;
  exportPerf(): Promise<void>;
  atmosphere: AtmosphereCycle;
  toggleCloudDiag(): void;
  /** 第 43.26 版：「雲的光線」調整面板 */
  cloudLight: { setVisible(v: boolean): void };
  cloudPerf: { setVisible(v: boolean): void };
  leaveRange(resume?: boolean): void;
}

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const k of Object.keys(props)) {
    const v = props[k];
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list') (e as any)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c) e.append(c);
  return e;
}
const opt = (value: string, label: string, sel: boolean) => h('option', { value, selected: sel }, label);

export class Screens {
  root = document.getElementById('ui')!;
  current = '';
  private preview: ModelPreview | null = null;
  private pfSel = 'player';
  private pfStatus = '';
  private pfErr = false;
  private tickFn: ((dt: number) => void) | null = null;
  private pfPad: { held: string; wait: number; prev: boolean[] | null; cool?: number; padT?: number; tri?: boolean } = { held: '', wait: 0, prev: null };
  private pfKeyT = 0;
  private back: string = 'menu';
  private keyCapture: ((e: KeyboardEvent) => void) | null = null;
  /** 離開這個畫面時要解除的東西（事件監聽等） */
  private disposers: (() => void)[] = [];
  private titlePadHeld = true;

  constructor(private g: GameApi) { this.bootQuality = g.settings.quality; }

  show(name: string, arg?: any) {
    const prevScreen = this.current;
    this.cleanup();
    this.current = name;
    // 第 41.14 版：選單畫面的配樂（標題 7、出擊設定 6、結算與重播 8）；設定、參數等子頁面沿用目前的曲子
    const mc = name === 'menu' ? 7 : name === 'preflight' ? 6 : name === 'result' ? 8 : 0;
    if (mc) { const mu = (this.g as any).music; if (mu && mu.play) mu.play(mc); }
    this.root.innerHTML = '';
    this.root.scrollTop = 0;
    switch (name) {
      case 'menu': this.root.append(this.menu()); break;
      case 'preflight': if (prevScreen !== 'tuning') { this.pfStep = 0; this.pfRow = 0; } this.pfPad = { held: '', wait: 0, prev: null, padT: this.pfPad.padT }; this.root.append(this.preflight()); break;
      case 'settings': if (arg) this.back = arg; this.root.append(this.settingsPage()); break;
      case 'padtest': this.root.append(this.padTest()); break;      // 第 45.67 版：從設定頁「操作」進來，返回也回設定頁
      case 'benchReport': this.root.append(this.reportPage()); break;      // 第 45.68 版：效能測試的圖表報告
      case 'pause': this.root.append(this.pause()); break;
      case 'resupply': this.root.append(this.resupplyPage()); break;
      case 'tuning': if (arg) { this.tBack = arg; this.tSnap = JSON.stringify(collectTuning(this.g.settings)); this.tRaw = TuningStore.raw(); this.tHullHp = STINGRAY.part.hull.hp; } this.root.append(this.tuningPage()); break;
      case 'result': this.root.append(this.result()); break;
      case 'exit': this.root.append(this.exitPage()); break;
      case 'cheats': this.root.append(this.cheatsPage()); break;
      case 'credits': this.root.append(this.creditsPage()); break;
      case 'error': this.root.append(h('div', { class: 'overlay' }, h('div', { class: 'dialog narrow lose' }, h('h2', {}, '無法啟動'), h('p', { class: 'sub' }, String(arg))))); break;
    }
  }
  hide() { this.cleanup(); this.current = ''; this.root.innerHTML = ''; }
  tick(dt: number) { if (this.current && this.current !== 'menu' && this.current !== 'preflight') this.padNav(dt); if (this.tickFn) this.tickFn(dt); }

  // ================================================================= 手把操作選單（第 41.9 版）
  //   方向鍵／左搖桿：在畫面上的按鈕、選單、勾選框之間移動（往按的方向找最近的一個；按住會連續移動）；
  //   焦點在下拉選單或滑桿上時，左右改它的值；× 按下焦點所在的項目（沒有焦點時按主要按鈕）；○ 返回（暫停畫面 = 繼續遊戲）。
  private navHeld = '';
  private navWait = 0;
  private circlePrev = true;
  private padFocus: HTMLElement | null = null;
  private focusables(): HTMLElement[] {
    const list = Array.from(this.root.querySelectorAll<HTMLElement>('button, select, input, textarea, a[href], [tabindex]:not([tabindex="-1"])'));
    return list.filter((e) => !(e as any).disabled && e.offsetParent !== null && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden');
  }
  private setPadFocus(e: HTMLElement | null) {
    if (this.padFocus && this.padFocus !== e) this.padFocus.classList.remove('padfocus');
    this.padFocus = e;
    if (e) { e.classList.add('padfocus'); try { e.focus({ preventScroll: true }); } catch { /* 忽略 */ } e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  }
  private moveFocus(dir: string) {
    const all = this.focusables(); if (!all.length) return;
    let cur = this.padFocus && all.includes(this.padFocus) ? this.padFocus : null;
    if (!cur) { const pri = this.root.querySelector<HTMLElement>('[data-primary]'); this.setPadFocus(pri && all.includes(pri) ? pri : all[0]); this.g.click(); return; }
    // 第 45.67 版：設定頁的分段按鈕：左右直接換選項（和原本的下拉選單一樣）
    const sg = cur.closest('.seg');
    if (sg && (dir === 'left' || dir === 'right')) {
      const bs = Array.from(sg.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
      const i = bs.findIndex((b) => b.getAttribute('aria-checked') === 'true'), j = Math.min(bs.length - 1, Math.max(0, (i < 0 ? bs.indexOf(cur as HTMLButtonElement) : i) + (dir === 'right' ? 1 : -1)));
      if (bs[j] && bs[j].getAttribute('aria-checked') !== 'true') bs[j].click();
      return;
    }
    // 下拉選單、滑桿：左右改值
    if ((dir === 'left' || dir === 'right') && (cur instanceof HTMLSelectElement || (cur instanceof HTMLInputElement && cur.type === 'range'))) {
      const d = dir === 'right' ? 1 : -1;
      if (cur instanceof HTMLSelectElement) { const n = cur.options.length; if (n) { cur.selectedIndex = (cur.selectedIndex + d + n) % n; cur.dispatchEvent(new Event('input', { bubbles: true })); cur.dispatchEvent(new Event('change', { bubbles: true })); } }
      else { if (d > 0) cur.stepUp(); else cur.stepDown(); cur.dispatchEvent(new Event('input', { bubbles: true })); cur.dispatchEvent(new Event('change', { bubbles: true })); }
      this.g.click(); return;
    }
    const r0 = cur.getBoundingClientRect(), cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
    const v = ({ up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] } as Record<string, number[]>)[dir];
    let best: HTMLElement | null = null, bs = Infinity;
    for (const e of all) {
      if (e === cur) continue;
      const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      const dx = x - cx, dy = y - cy, along = dx * v[0] + dy * v[1];
      if (along <= 4) continue;
      const side = Math.abs(dx * v[1] - dy * v[0]);
      const sc = along + side * 2.2;
      if (sc < bs) { bs = sc; best = e; }
    }
    if (best) { this.setPadFocus(best); this.g.click(); }
  }
  private padNav(dt: number) {
    if (this.g.input.capturing) return;
    if (pickerBusy()) { this.navHeld = 'x'; this.circlePrev = true; return; }      // 第 44.24 版：兵裝清單開著（或剛關）時不接
    const gp = this.g.input.pad(); if (!gp) return;
    const b = (i: number) => !!gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.5);
    const dir: string = this.g.input.menuDir(gp, dt);
    if (!dir) this.navHeld = '';
    else if (dir !== this.navHeld) { this.navHeld = dir; this.navWait = 0.38; this.moveFocus(dir); }
    else if ((this.navWait -= dt) <= 0) { this.navWait = 0.13; this.moveFocus(dir); }
    const circle = b(1);
    if (circle && !this.circlePrev) this.padBack();
    this.circlePrev = circle;
  }
  /** ○：返回上一層 */
  private padBack() {
    switch (this.current) {
      case 'pause': this.g.resume(); break;
      case 'resupply': this.g.resupplyDone(); break;
      case 'settings': this.g.click(); this.goBack(); break;
      case 'padtest': case 'benchReport': this.g.click(); this.show('settings'); break;
      case 'tuning': this.g.click(); this.tuningBack(); break;
      case 'preflight': case 'exit': this.g.click(); this.show('menu'); break;
      case 'cheats': this.g.click(); this.show('pause'); break;
      case 'credits': this.g.click(); this.show(this.creditsBack); break;
    }
  }
  /** 手把 × / Options：觸發目前畫面的主要按鈕 */
  primary() {
    if (this.current === 'preflight' || pickerBusy()) return;      // 出擊準備自己處理 ×（見 preflight）；兵裝清單自己處理 ×
    const f = this.padFocus;
    if (f && f.isConnected && this.root.contains(f) && this.current !== 'menu') {
      if (f instanceof HTMLSelectElement || (f instanceof HTMLInputElement && f.type === 'range')) return;      // 用左右改值
      f.click(); return;
    }
    const b = this.root.querySelector<HTMLButtonElement>('[data-primary]'); if (b && !b.disabled) b.click();
  }
  private cleanup() {
    this.tickFn = null;
    this.padFocus = null; this.navHeld = 'x'; this.circlePrev = true;
    for (const d of this.disposers.splice(0)) { try { d(); } catch { /* 忽略 */ } }
    this.g.input.cancelCapture();
    if (this.keyCapture) { window.removeEventListener('keydown', this.keyCapture, true); this.keyCapture = null; }
  }
  private btn(label: string, fn: () => void, cls = '', primary = false, disabled = false) {
    return h('button', { class: 'btn ' + cls, type: 'button', disabled, onclick: () => { this.g.click(); fn(); }, 'data-primary': primary || undefined }, label);
  }

  // ================================================================= 標題畫面（第 41.4 版：你提供的素材）
  /**
   * 圖層（由下而上）：BackGround → Title_Text → PressAnyKey → SelectBar → Choice_Start／Option／Exit → SelectArrow。
   * 素材的座標以範本（1672×941）為準：背景鋪滿畫面（cover），其餘的介面圖層放在一個保持 1672:941 比例的框裡（contain），
   * 任何長寬比的螢幕都不會把選單裁掉。
   * 流程：先只有標題與閃爍的 Press Any Key → 按任意鍵／點一下／手把任一鍵 → 出現 Start／Options／Exit。
   *       ↑↓（鍵盤、手把方向鍵或左搖桿）移動，Enter／空白鍵／手把 × 確定，滑鼠移上去就選取、點一下確定。
   */
  private titleStage: 'press' | 'menu' = 'press';
  private titleSel = 0;
  private menu() {
    const W = 1672, H = 941;
    const box = (x: number, y: number, w: number, hh: number) => `position:absolute;left:${(x / W) * 100}%;top:${(y / H) * 100}%;width:${(w / W) * 100}%;height:${(hh / H) * 100}%;`;
    const img = (src: string, rect: [number, number, number, number], extra = '') => h('img', { src, alt: '', draggable: 'false', style: box(...rect) + 'pointer-events:none;user-select:none;' + extra });
    const ROW = [-56.5, 0, 58, 115];                       // 各選項相對於 Options 那一列的垂直位移（範本座標）
    const items = [
      { label: 'Start', go: () => this.show('preflight') },
      { label: 'Options', go: () => this.show('settings', 'menu') },
      { label: 'Credits', go: () => { this.creditsBack = 'menu'; this.show('credits'); } },
    ];
    // 47.01：桌面版（exe）多一列 Exit，按了關閉程式；網頁版關不了分頁，不顯示
    const shell = (window as any).azrShell;
    const canQuit = !!(shell && typeof shell.quit === 'function');
    if (canQuit) items.push({ label: 'Exit', go: () => { void shell.quit(); } });
    const NI = items.length;
    const ui = h('div', { style: 'position:absolute;left:50%;top:50%;width:min(100vw, calc(100vh * 1672 / 941));aspect-ratio:1672/941;transform:translate(-50%,-50%);' });
    const bar = img(TITLE.bar, [1193, 692, 479, 185], 'transition:transform .16s ease-out;');
    const arrow = img(TITLE.arrow, [1287, 751, 63, 64], 'transition:transform .16s ease-out;animation:arNudge 1.1s ease-in-out infinite;');
    // 第 45.03 版（使用者提供新的 Start／Option／Credits 文字圖）：裁掉透明邊後字高一致，左邊對齊、垂直置中在原本三列
    // 第 45.05 版（使用者：字塞得太滿、很醜）：字高從 54 降到 30（一列 56 的一半多一點），和箭頭之間多留一點空
    const CH = 30, cy = [725.5, 782, 840], cw = [CH * 455 / 160, CH * 627 / 160, CH * 612 / 160];
    const choices = [TITLE.start, TITLE.option, TITLE.exit].map((src, i) => img(src, [1362, cy[i] - CH / 2, cw[i], CH]));
    if (canQuit) { const QH = 26; choices.push(img(TITLE.quit, [1362, 897 - QH / 2, QH * 111 / 74, QH])); }
    // 第 43.31 版（使用者指定）：選項後面墊一塊深色的底（左邊與上下淡出）＋背景模糊，選項不被背景圖干擾
    // 第 43.33 版：四邊都柔和淡出（左右用水平漸層、上下用垂直漸層，兩者取交集），右邊不再有硬切邊
    const panel = img(TITLE.panel, [1120, 640, 560, canQuit ? 300 : 280], '-webkit-backdrop-filter:blur(5px);backdrop-filter:blur(5px);-webkit-mask-image:linear-gradient(90deg,transparent 0%,rgba(0,0,0,.55) 16%,#000 34%,#000 70%,rgba(0,0,0,.5) 84%,transparent 100%),linear-gradient(180deg,transparent 0%,#000 22%,#000 78%,transparent 100%);mask-image:linear-gradient(90deg,transparent 0%,rgba(0,0,0,.55) 16%,#000 34%,#000 70%,rgba(0,0,0,.5) 84%,transparent 100%),linear-gradient(180deg,transparent 0%,#000 22%,#000 78%,transparent 100%);-webkit-mask-composite:source-in;mask-composite:intersect;');
    const menuLayer = h('div', { style: 'position:absolute;inset:0;transition:opacity .45s;' }, panel, bar, ...choices, arrow);
    // 第 45.92 版（手機實測：觸控螢幕上還寫「Press Any Key」）：觸控螢幕改成文字「TAP TO START」
    const coarseT = matchMedia('(pointer: coarse)').matches && !this.g.input.padConnected;
    const press = coarseT
      ? h('div', { style: box(528, 734, 616, 207) + 'display:flex;align-items:center;justify-content:center;pointer-events:none;user-select:none;color:#eaf6ff;font:600 clamp(18px, 4.6vh, 40px) var(--font, sans-serif);letter-spacing:0.32em;text-shadow:0 0 14px rgba(120,190,255,.9), 0 0 3px #000;animation:pakPulse 1.15s ease-in-out infinite;transition:opacity .35s;' }, 'TAP TO START')
      : img(TITLE.press, [528, 734, 616, 207], 'animation:pakPulse 1.15s ease-in-out infinite;transition:opacity .35s;');
    // 點擊區：每一列（整條選取帶的寬度）
    const hot = items.map((it, i) => h('button', {
      type: 'button', 'aria-label': it.label,
      style: box(1245, 782 + ROW[i] - 28, 427, 56) + 'background:transparent;border:0;padding:0;cursor:pointer;outline:none;',
      onmouseenter: () => { if (this.titleStage === 'menu' && this.titleSel !== i) { this.titleSel = i; this.g.click(); place(); } },
      onclick: () => { if (this.titleStage !== 'menu') return reveal(); this.titleSel = i; this.g.click(); it.go(); },
    }));
    const place = () => {
      bar.style.transform = `translateY(${(ROW[this.titleSel] / 185) * 100}%)`;
      arrow.style.transform = `translateY(${(ROW[this.titleSel] / 64) * 100}%)`;
      choices.forEach((c, i) => { c.style.filter = i === this.titleSel ? 'drop-shadow(0 0 6px rgba(120,190,255,.9))' : 'brightness(.82)'; });
      hot.forEach((b, i) => { if (i === this.titleSel) b.setAttribute('data-primary', ''); else b.removeAttribute('data-primary'); });
    };
    const reveal = () => {
      if (this.titleStage === 'menu') return;
      this.titleStage = 'menu'; this.g.click(); this.touchFullscreen();
      press.style.opacity = '0'; press.style.animation = 'none';
      menuLayer.style.opacity = '1'; menuLayer.style.pointerEvents = 'auto';
      catcher.remove(); place();
    };
    // Press Any Key 階段：整個畫面都是「任意鍵」（手把 × 也是：它會按 data-primary）
    const catcher = h('button', { type: 'button', 'aria-label': 'Press Any Key', 'data-primary': '', style: 'position:absolute;inset:0;background:transparent;border:0;cursor:pointer;outline:none;', onclick: () => reveal() });
    // 第 45.92 版（手機實測：START／OPTION／CREDITS 每列只有 24 px 高，很難點）：觸控螢幕把右下的選單（連同點擊區）放大 1.5 倍
    const mwrap = h('div', { style: 'position:absolute;inset:0;pointer-events:none;' + (coarseT ? 'transform:scale(1.5);transform-origin:100% 96%;' : '') }, menuLayer, ...hot);
    hot.forEach((b) => { b.style.pointerEvents = 'auto'; });
    ui.append(press, mwrap);      // 第 43.31 版：標題文字已經畫在背景圖裡，不再另外疊
    if (this.titleStage === 'press') { menuLayer.style.opacity = '0'; menuLayer.style.pointerEvents = 'none'; ui.append(catcher); }
    else { press.style.opacity = '0'; press.style.animation = 'none'; place(); }
    // 47.00（導演：改成桌面程式）：網頁版在 Windows 電腦上顯示「下載桌面版」；手機、桌面程式裡不顯示
    if (!coarseT && /Windows/.test(navigator.userAgent) && !/AzureRequiemDesktop/.test(navigator.userAgent) && location.protocol === 'https:') {
      ui.append(h('a', { href: 'desktop/AzureRequiem-Setup.exe', download: '', style: 'position:absolute;top:2.2%;right:1.6%;z-index:5;padding:.5em 1.1em;font-size:clamp(12px,1.1vw,17px);letter-spacing:.12em;color:#e8f2ff;background:rgba(10,24,44,.72);border:1px solid rgba(120,190,255,.6);border-radius:3px;text-decoration:none;', onclick: (e: Event) => e.stopPropagation() }, '下載桌面版（Windows）'));
    }
    // 鍵盤
    const onKey = (e: KeyboardEvent) => {
      if (this.current !== 'menu') return;
      if (this.titleStage === 'press') { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) { e.preventDefault(); reveal(); } return; }
      if (e.code === 'ArrowUp' || e.code === 'KeyW') { e.preventDefault(); this.titleSel = (this.titleSel + NI - 1) % NI; this.g.click(); place(); }
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') { e.preventDefault(); this.titleSel = (this.titleSel + 1) % NI; this.g.click(); place(); }
      else if (e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter') { e.preventDefault(); this.g.click(); items[this.titleSel].go(); }
    };
    window.addEventListener('keydown', onKey);
    this.disposers.push(() => window.removeEventListener('keydown', onKey));
    // 手把：方向鍵 ↑↓ 或左搖桿移動（按住會連續移動），× 由 primary() 處理；Press Any Key 階段任何按鍵都可以
    let held = 0, wait = 0;
    this.tickFn = (dt: number) => {
      const pads = this.g.input.menuPads();      // 第 41.89 版：每支手把只讀一次；WebHID 接管時只讀那一支
      let dir = 0, any = false;
      for (const gp of pads) {
        if (this.g.input.menuAnyButton(gp)) any = true;
        const md = this.g.input.menuDir(gp, dt);
        if (md === 'up') dir = -1; else if (md === 'down') dir = 1;
      }
      if (this.titleStage === 'press') { if (any && !this.titlePadHeld) reveal(); this.titlePadHeld = any; return; }
      this.titlePadHeld = any;
      if (!dir) { held = 0; wait = 0; return; }
      if (held !== dir) { held = dir; wait = 0.38; this.titleSel = (this.titleSel + NI + dir) % NI; this.g.click(); place(); }
      else if ((wait -= dt) <= 0) { wait = 0.16; this.titleSel = (this.titleSel + NI + dir) % NI; this.g.click(); place(); }
    };
    // 版本、顯示卡、素材來源：左下角的小字
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches && !this.g.input.padConnected;
    const warnGpu = this.g.gpuKind === 'integrated' || this.g.gpuKind === 'software';
    const info = h('div', { style: 'position:absolute;left:12px;bottom:8px;max-width:29vw;font:11px/1.45 system-ui,sans-serif;color:rgba(235,244,255,.62);text-shadow:0 1px 3px rgba(0,0,0,.8);pointer-events:none;' },
      h('div', {}, `第 ${VERSION} 版。若畫面上不是這個版本，請強制重新整理。`),
      ...(this.g.gpuName ? [h('div', { style: warnGpu ? 'color:#ffc56a' : '' }, `顯示卡：${this.g.gpuName}` + (this.g.gpuKind === 'integrated'
        ? '　⚠ 瀏覽器目前用的是內建顯示卡。若這台電腦有獨立顯示卡：Windows 設定 → 系統 → 顯示器 → 圖形 → 找到（或新增）這個瀏覽器 → 選項 →「高效能」→ 儲存，然後把瀏覽器完全關掉再開。'
        : this.g.gpuKind === 'software' ? '　⚠ 瀏覽器沒有使用顯示卡加速（軟體繪製），畫面會非常慢。請到瀏覽器設定開啟「使用圖形加速」。' : ''))] : []),
      h('div', {}, coarse ? '觸控螢幕：飛行中用畫面上的虛擬搖桿與按鈕操作，右上角 Ⅱ 暫停；也可以接手把。' : this.g.input.padConnected ? `已偵測到手把：${this.g.input.padId.slice(0, 48)}` : '未偵測到手把，可用鍵盤操作；接上手把（任何廠牌）後按任一鍵即可啟用。'));      // 第 45.03 版：版權資訊在標題畫面的 Credits
    ensureTitleStyle();
    return h('div', { class: 'title-screen', style: 'position:fixed;inset:0;overflow:hidden;background:#06101e;z-index:3;' },
      h('div', { style: `position:absolute;inset:0;background:url(${TITLE.bg}) center/cover no-repeat;animation:bgIn 1.4s ease-out both;` }),
      ui, info);
  }
  /** 第 43.31 版（使用者指定）：版權頁（原本在標題畫面左下角） */
  private creditsPage() {
    const row = (k: string, v: string) => h('div', { class: 'field', style: 'display:block;margin:10px 0;' }, h('div', { style: 'font-weight:600;margin-bottom:2px;' }, k), h('div', { class: 'notes', style: 'line-height:1.55;' }, v));
    return h('div', { class: 'overlay' }, h('div', { class: 'dialog' },
      h('h2', {}, '版權與素材來源'),
      h('p', { class: 'sub' }, 'Azure Requiem - Ballad of the Silent Sky'),
      row('機體模型', 'SIpriv、andertan（CC BY 4.0）與 bohmerang（CC BY-NC-SA 4.0）。F-14、F-22、F-35 的可動模型由導演提供（模型檔內未標示作者與授權）。'),
      row('Stingray（ANZU）', '改作自 cakcibor3315 的「Arkbird」（CC BY 4.0）。'),
      row('RAVEN 1（SF 37）', '改作自 manilov.ap 的 JA37（CC BY 4.0）。'),
      row('飛彈、艦艇與防空武器', 'RickSlash、yakudami、seangorman、Muhamad Mirza Arrafi（CC BY 4.0）。'),
      row('島嶼地形', 'Mapzen Terrain Tiles（USGS SRTM／GMTED2010、NOAA ETOPO1、EU-DEM／Copernicus）。'),
      row('第三關地圖（淡水・八里）', '地形：Mapzen Terrain Tiles。地表分類：ESA WorldCover 10 m 2021 v200（© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium，CC BY 4.0）。港口岸線：© OpenStreetMap contributors（ODbL）。'),
      row('第三關衛星底色、建築與高架道路（第 45.26 版）', '衛星底色：ESA WorldCover 2021 Sentinel-2 合成影像（© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium，CC BY 4.0）。建築、道路與橋梁：Overture Maps Foundation（© OpenStreetMap contributors，ODbL；Shi et al. 2023 East Asian building data，CC BY 4.0）。'),
      row('第三關永和、五股地面航照（第 46.16 版）', '內政部國土測繪中心 正射影像（通用版，約 0.5 m）。依政府資料開放授權條款第 1 版使用；來源：內政部國土測繪中心。'),
      row('地表材質與樹木', 'ambientCG（ambientcg.com，CC0）、Poly Haven（polyhaven.com，CC0）。樹木的替身貼圖由 Poly Haven 的模型烘焙而成。'),
      row('體積雲與大氣', '@takram/three-clouds、@takram/three-atmosphere（MIT）。'),
      row('夜空銀河', 'The Milky Way panorama，ESO/S. Brunier（CC BY 4.0）。'),
      h('nav', {}, this.btn('返回', () => this.show(this.creditsBack), 'primary', true))));
  }
  /** 第 45.03 版：版權頁從哪裡進來就回到哪裡（標題畫面的 Credits 或設定裡的「版權」） */
  private creditsBack: any = 'menu';
  private exitPage() {
    return h('div', { class: 'overlay' }, h('div', { class: 'dialog narrow' },
      h('h2', {}, '已退出'), h('p', { class: 'sub' }, '可以直接關閉這個分頁。編成與設定已保存在這個瀏覽器。'),
      h('nav', {}, this.btn('回到標題畫面', () => { this.titleStage = 'menu'; this.show('menu'); }, 'primary', true))));
  }

  // ================================================================= 戰前編成
  private setStatus(t: string, err = false) { this.pfStatus = t; this.pfErr = err; }
  private refreshPf() { const y = this.root.scrollTop; this.root.innerHTML = ''; this.root.append(this.preflight()); this.root.scrollTop = y; }
  private unit(slot: string): { u: UnitLoadout; faction: Faction; wave: number; idx: number } {
    const r = this.g.roster;
    const ai = r.allies.findIndex((x) => x.slot === slot);
    if (ai >= 0) return { u: r.allies[ai], faction: 'ally', wave: -1, idx: ai };
    for (let w = 0; w < r.waves.length; w++) {
      const ui = r.waves[w].units.findIndex((x) => x.slot === slot);
      if (ui >= 0) return { u: r.waves[w].units[ui], faction: 'enemy', wave: w, idx: ui };
    }
    this.pfSel = 'player';
    return { u: r.allies[0], faction: 'ally', wave: -1, idx: 0 };
  }
  private commit() { this.g.roster = sanitizeRoster(this.g.roster); this.refreshPf(); }

  /**
   * 第 41.17 版：關卡固定（DEMO「FIRST CONTACT」的劇本、波次、高度與距離），編成畫面只能改我方機體、兵裝、天氣、難度。
   * 讀取的編成或 JSON 若帶了別的敵機、高度，一律換回固定關卡的內容。
   */
  private fixMission() {
    const r = this.g.roster, d = defaultRoster();
    const m2 = r.settings.mission === 'D02';      // 第 42 版：第二關（Stingray）用自己的兩波護航機與出發高度 26,000 ft
    r.waves = m2 ? mission2Waves() : d.waves; r.settings.story = true;
    r.settings.altitude = m2 ? Math.round(20000 * 0.3048) : d.settings.altitude;      /* 47.15（導演：「敵機跟raven 1也在 20000ft」）：第二關 12,500 → 20,000 ft */ r.settings.startDistanceKm = d.settings.startDistanceKm;      // 第 44.58 版：第二關出發高度 12,500 ft（陰雨雲頂 11,000 ft 之上；原本 15,000 ft）（44.23 修正：註解吃掉了後面的出發距離）
    r.settings.nextWaveRemain = d.settings.nextWaveRemain; r.settings.waveInterval = d.settings.waveInterval;
    if (!r.allies.some((a) => a.slot === this.pfSel)) this.pfSel = 'player';
  }
  /** 第 45.90 版：觸控螢幕（手機、平板）點標題或出擊時自動進全螢幕並鎖橫向，網址列不再佔掉畫面。要在點擊當下呼叫（瀏覽器規定） */
  private touchFullscreen() {
    try {
      if (document.fullscreenElement || !document.fullscreenEnabled || !matchMedia('(pointer: coarse)').matches) return;
      document.documentElement.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions)
        .then(() => { const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }; return o && o.lock ? o.lock('landscape') : undefined; })
        .catch(() => { /* 不支援或被拒：維持原狀 */ });
    } catch { /* 忽略 */ }
  }
  private go(free: boolean) { this.touchFullscreen(); this.fixMission(); RosterStore.save(this.g.roster); this.g.launch(free); }

  /**
   * 出擊準備（第 41.28 版重做）：三個步驟，全部用方向鍵操作，18:9 的畫面一頁看完、不必捲動。
   *   ① 機體：↑↓／←→ 換機種　② 兵裝：↑↓ 選槽位、←→ 換兵裝　③ 任務：↑↓ 選項目、←→ 改天氣／難度或選工具
   *   Enter／× 下一步（第三步在「出擊」上就出擊）　Esc／○ 上一步（第一步返回主選單）。滑鼠也可以直接點。
   *   僚機沿用目前的編隊（不在這裡設定）；儲存、讀取、JSON、任務腳本、參數調整收在第三步的「工具」一列。
   */
  private pfStep = 0;
  private pfKeyOn = false;
  private pfAct: { moveRow: (d: number) => void; change: (d: number) => void; confirm: () => void; back: () => void; pick: () => void } | null = null;
  private pfRow = 0;
  private pfTool = 0;
  private preflight() {
    this.fixMission();
    const r = this.g.roster, st = r.settings;
    if (!this.preview) this.preview = new ModelPreview();
    const pv = this.preview;
    const u = r.allies[0];
    const def = AircraftRegistry.get(u.aircraft);
    const list = AircraftRegistry.listFor('ally');
    pv.setAircraft(def, u.paint || 'default');
    const setAc = (id: string) => {
      const d = AircraftRegistry.get(id); u.aircraft = id;
      if (!d.standardMissiles.allowed.includes(u.std)) u.std = d.standardMissiles.allowed[0];
      const al = d.specialWeaponSlots.allowed;
      if (u.sp1 && !al.includes(u.sp1)) u.sp1 = al.find((x) => x !== u.sp2) || null;
      if (u.sp2 && !al.includes(u.sp2)) u.sp2 = null;
    };
    const cyc = <T,>(arr: T[], cur: T, d: number) => { const n = Math.max(0, arr.indexOf(cur)); return arr[(n + d + arr.length) % arr.length]; };
    const stdOpts = def.standardMissiles.allowed;
    const spOpts = (other: string | null) => [null, ...def.specialWeaponSlots.allowed.filter((id) => id !== other)] as (string | null)[];
    const tools: [string, () => void][] = [
      ['主選單', () => this.show('menu')],
      ['儲存', () => { this.fixMission(); const ok = RosterStore.save(this.g.roster); this.setStatus(ok ? '已儲存編成' : '無法寫入瀏覽器儲存空間', !ok); this.refreshPf(); }],
      ['讀取', () => { const sv = RosterStore.load(); if (sv) { this.g.roster = sv; this.setStatus('已讀取儲存的編成'); } else this.setStatus('這個瀏覽器還沒有儲存過編成', true); this.refreshPf(); }],
      ['恢復預設', () => { this.g.roster = defaultRoster(); this.setStatus('已恢復預設編隊'); this.refreshPf(); }],
      ['JSON', () => this.jsonDialog()],
      ['任務腳本', () => this.scriptDialog()],
      ['參數調整', () => this.show('tuning', 'preflight')],
    ];
    const rowsOf = (step: number) => (step === 0 ? 1 : step === 1 ? 3 : 6);      // 第 42 版：任務多一列「關卡」
    this.pfRow = Math.min(this.pfRow, rowsOf(this.pfStep) - 1);
    const W = WEATHERS as Record<string, string>, D = DIFFICULTIES as Record<string, any>;
    // ---- 操作
    const change = (d: number) => {
      const step = this.pfStep, row = this.pfRow;
      if (step === 0) {      // 第 41.39 版：機體清單是兩欄的格子：左右在同一列裡移動
        const i = Math.max(0, list.findIndex((x) => x.id === u.aircraft)), j = i + d;
        if (j >= 0 && j < list.length && Math.floor(j / 2) === Math.floor(i / 2)) setAc(list[j].id);
      }
      else if (step === 1) {
        if (row === 0) u.std = cyc(stdOpts, u.std, d);
        else if (row === 1) u.sp1 = cyc(spOpts(u.sp2), u.sp1, d);
        else u.sp2 = cyc(spOpts(u.sp1), u.sp2, d);
      } else {
        if (row === 0) {      // 第 42.6 版：三個選項輪流：D01 → D02 → D02 從搜索階段開始（測試用）
          if (!D02_ENABLED) return;
          const opts = ['D01', 'D02', 'D02S', 'D03M', 'D03'], cur = st.mission === 'D02' ? (st.d02Search ? 'D02S' : 'D02') : st.mission === 'D03' ? ((st as any).d03Mission ? 'D03M' : 'D03') : 'D01';
          const nx = cyc(opts, cur, d), was = st.mission;
          st.mission = (nx === 'D02S' ? 'D02' : nx === 'D03M' ? 'D03' : nx) as any; st.d02Search = nx === 'D02S'; (st as any).d03Mission = nx === 'D03M';      // 第 45.25 版：加上第三關（地圖預覽）；第 45.29 版：第三關的任務（淡水河口保衛戰）
          if (st.mission !== was) st.weather = (st.mission === 'D02' ? 'storm' : defaultRoster().settings.weather) as any;
          this.fixMission();
        }      // 第二關預設陰雨（可以改）
        else if (row === 1) st.weather = cyc(Object.keys(W), st.weather, d) as any;
        else if (row === 2) st.difficulty = cyc(Object.keys(D), st.difficulty, d) as any;
        else if (row === 5) { this.pfTool = (this.pfTool + d + tools.length) % tools.length; this.g.click(); this.refreshPf(); return; }
        else return;
      }
      this.g.click(); this.setStatus(''); this.commit();
    };
    const moveRow = (d: number) => {
      if (this.pfStep === 0) {      // 第 41.39 版：上下換一列（兩欄的格子）
        // 第 41.43 版：原本只改了資料、沒有重畫畫面（也沒有提示音），看起來上下完全沒反應，之後按左右才一次跳到別處
        const i = Math.max(0, list.findIndex((x) => x.id === u.aircraft)), j = i + d * 2;
        if (j >= 0 && j < list.length) { setAc(list[j].id); this.g.click(); this.setStatus(''); this.commit(); }
        return;
      }
      const n = rowsOf(this.pfStep), k = Math.max(0, Math.min(n - 1, this.pfRow + d));
      if (k !== this.pfRow) { this.pfRow = k; this.g.click(); this.refreshPf(); }
    };
    const confirm = () => {
      if (this.pfStep < 2) { this.pfStep++; this.pfRow = this.pfStep === 2 ? 3 : 0; this.g.click(); this.refreshPf(); return; }
      const row = this.pfRow;
      if (row === 3) { this.g.click(); this.go(false); }
      else if (row === 4) { this.g.click(); this.go(true); }
      else if (row === 5) { this.g.click(); tools[this.pfTool][1](); }
      else moveRow(1);
    };
    // 第 44.24 版（使用者指定：選兵裝要能快速選中）：兵裝清單，一次列出這個槽位可選的全部兵裝
    const pickList = (slot = this.pfRow) => {
      if (this.pfStep !== 1 || this.root.querySelector('.overlay')) return;
      this.pfRow = slot;
      const ids: (string | null)[] = slot === 0 ? stdOpts : slot === 1 ? spOpts(u.sp2) : spOpts(u.sp1);
      const cur = slot === 0 ? u.std : slot === 1 ? u.sp1 : u.sp2;
      this.g.click();
      openWeaponPicker({ host: this.root, title: ['STD 標準飛彈', 'SP1 特殊兵裝', 'SP2 特殊兵裝'][slot], items: weaponPickItems(ids), current: cur, click: () => this.g.click(),
        onPick: (id) => { if (slot === 0) u.std = id || u.std; else if (slot === 1) u.sp1 = id; else u.sp2 = id; this.setStatus(''); this.commit(); },
        onClose: () => this.refreshPf() });
    };
    const back = () => { this.g.click(); if (this.pfStep > 0) { this.pfStep--; this.pfRow = 0; this.refreshPf(); } else this.show('menu'); };
    const go = (step: number, row = -1) => { this.pfStep = step; if (row >= 0) this.pfRow = row; this.g.click(); this.refreshPf(); };
    // 鍵盤：畫面每次更新都會重建，監聽只掛一次，透過 pfAct 呼叫這一次畫面的動作
    this.pfAct = { moveRow, change, confirm, back, pick: () => pickList() };
    if (!this.pfKeyOn) {
      const onKey = (e: KeyboardEvent) => {
        if (this.current !== 'preflight' || this.root.querySelector('.overlay') || !this.pfAct) return;      // JSON／腳本對話框開著時不接
        const k = e.code, A = this.pfAct;
        // 第 41.40 版：手把剛有動作（0.35 秒內）時不接方向鍵／Enter／Esc。Steam（桌面模式設定）或 DS4Windows 這類程式
        //   會把手把同時轉成鍵盤按鍵，於是一次按鍵被手把與鍵盤各處理一次：移動兩格、一下退兩步
        const navKey = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'NumpadEnter', 'Space', 'Escape', 'Backspace'].includes(k);
        if (navKey && performance.now() - (this.pfPad.padT || 0) < 350) { e.preventDefault(); e.stopPropagation(); return; }
        // 鍵盤按住時的自動重複：最快每 0.15 秒一次
        if (navKey && e.repeat) { const t = performance.now(); if (t - (this.pfKeyT || 0) < 150) { e.preventDefault(); e.stopPropagation(); return; } this.pfKeyT = t; }
        else if (navKey) this.pfKeyT = performance.now();
        if (k === 'ArrowUp') A.moveRow(-1); else if (k === 'ArrowDown') A.moveRow(1);
        else if (k === 'ArrowLeft') A.change(-1); else if (k === 'ArrowRight') A.change(1);
        else if (k === 'Enter' || k === 'NumpadEnter' || k === 'Space') A.confirm();
        else if (k === 'Escape' || k === 'Backspace') A.back();
        else if (k === 'Tab') { if (!e.repeat) A.pick(); }      // 第 44.24 版：兵裝清單
        else return;
        e.preventDefault(); e.stopPropagation();
      };
      window.addEventListener('keydown', onKey, true);
      this.pfKeyOn = true;
      this.disposers.push(() => { window.removeEventListener('keydown', onKey, true); this.pfKeyOn = false; this.pfAct = null; });
    }
    // 手把：方向鍵／左搖桿（按住連續）、× 下一步、○ 上一步、L1／R1 換機種
    // 第 41.37 版：連發的狀態放在 this（pfPad）。每次移動都會整頁重建、重新建立這個函式；
    //   原本狀態放在函式裡，重建後「按住的方向」被清空，下一幀又當成剛按下 → 每兩幀跳一格，根本選不到
    const P = this.pfPad;
    this.tickFn = (dt) => {
      pv.tick(dt);
      const gp = this.g.input.pad(); if (!gp || this.root.querySelector('.overlay')) { P.prev = null; return; }
      const bt = (i: number) => !!gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.5);
      const now = [0, 1, 4, 5].map(bt);
      if (now.some((x) => x) || [12, 13, 14, 15].some(bt) || Math.abs(gp.axes[0] ?? 0) > 0.5 || Math.abs(gp.axes[1] ?? 0) > 0.5) P.padT = performance.now();
      if (!P.prev) { P.prev = now; P.tri = bt(3); return; }      // 剛進畫面：按著的鍵不算
      const edge = (k: number) => now[k] && !P.prev![k];
      const dir: string = this.g.input.menuDir(gp, dt);
      const fire = (d: string) => { if (d === 'up') moveRow(-1); else if (d === 'down') moveRow(1); else if (d === 'left') change(-1); else change(1); };
      if (!dir) P.held = '';
      else if (dir !== P.held) { P.held = dir; P.wait = 0.4; P.prev = now; fire(dir); return; }
      else if ((P.wait -= dt) <= 0) { P.wait = 0.16; P.prev = now; fire(dir); return; }
      // 第 41.39 版：確定／返回之間至少隔 0.3 秒（藍牙 DualSense 的輸入來源偶爾切換，按一次會被讀成連按兩次，一下退兩步）
      P.cool = Math.max(0, (P.cool || 0) - dt);
      if (edge(0) && P.cool <= 0) { P.prev = now; P.cool = 0.3; confirm(); return; }
      if (edge(1) && P.cool <= 0) { P.prev = now; P.cool = 0.3; back(); return; }
      const tri = bt(3); if (tri && !P.tri) { P.tri = true; P.prev = now; pickList(); return; } P.tri = tri;      // 第 44.24 版：△／Y 開兵裝清單
      if (edge(2) || edge(3)) { P.prev = now; const keep = this.pfStep; this.pfStep = 0; change(edge(3) ? 1 : -1); this.pfStep = keep; return; }
      P.prev = now;
    };

    // ---- 畫面
    const steps = ['機體 AIRCRAFT', '兵裝 ARMAMENT', '任務 MISSION'];
    const stepBar = h('nav', { class: 'pf-steps' }, ...steps.map((t, i) => h('button', { type: 'button', class: 'pf-step' + (i === this.pfStep ? ' on' : i < this.pfStep ? ' done' : ''), onclick: () => go(i, 0) },
      h('b', {}, String(i + 1)), t)));
    const row = (i: number, label: string, value: string, extra: any = null, kind = '', onVal: (() => void) | null = null) => h('div', {
      class: 'pf-row ' + kind + (i === this.pfRow ? ' on' : ''), onclick: () => { if (this.pfRow !== i) { this.pfRow = i; this.g.click(); this.refreshPf(); } },
    }, h('span', { class: 'sx-k' }, label),
      h('div', { class: 'pf-val' },
        h('button', { type: 'button', class: 'pf-arr', tabindex: '-1', 'aria-label': '上一個', onclick: (e: Event) => { e.stopPropagation(); this.pfRow = i; change(-1); } }, '◀'),
        onVal ? h('b', { class: 'pf-pick', title: '開啟兵裝清單', onclick: (e: Event) => { e.stopPropagation(); onVal(); } }, value, ' ☰') : h('b', {}, value),
        h('button', { type: 'button', class: 'pf-arr', tabindex: '-1', 'aria-label': '下一個', onclick: (e: Event) => { e.stopPropagation(); this.pfRow = i; change(1); } }, '▶')),
      extra);
    const kt = (v: number) => Math.round(v * 1.94384).toLocaleString();
    const chips = (w: any) => h('div', { class: 'sx-chips' },
      ...([['鎖定距離', `${(w.lockRange / 1000).toFixed(1)} km`], ['鎖定時間', `${w.lockTime} s`], ['同時鎖定', `${w.multiLock}`], ['速度', w.kind === 'laser' ? '光速' : `${Math.round(w.speed * 1.94384)} kt`],
        ['轉向', `${w.turnRate}°/s`], ['威力', `${w.damage}`], ['彈數', `${w.ammo}`], ['抗熱焰', `${Math.round(w.flareResist * 100)}%`]] as [string, string][])
        .map(([k, v]) => h('span', {}, h('small', {}, k), v)));
    let panel: HTMLElement;
    if (this.pfStep === 0) {
      const spec = h('div', { class: 'sx-spec' }, ...relativeStats(def).flatMap((x) => [h('span', {}, x.key), h('div', { class: 'sx-bar' }, h('i', { style: `width:${(x.v * 100).toFixed(0)}%` }))]));
      const facts = h('div', { class: 'sx-facts' },
        ...([['極速（高空）', `${kt(def.maxSpeed)} kt`], ['極速（海平面）', `${kt(def.maxSpeedSL ?? def.maxSpeed)} kt`], ['巡航', `${kt(def.cruiseSpeed)} kt`], ['最低可控', `${kt(def.minControllableSpeed)} kt`], ['最大過載', `${def.maxG} G`], ['耐久', String(def.maxHP)],
          ['機砲', `${def.gunAmmo} 發`], ['熱焰彈', String(def.flareCount)], ['發動機', def.engineCount === 1 ? '單發' : '雙發'], ['過失速機動', def.supportsPSM ? (def.psm && def.psm.type === 'kulbit' ? 'Kulbit' : 'Cobra') : '—']] as [string, string][])
          .map(([k, v]) => h('div', {}, h('span', {}, k), h('b', {}, v))));
      const acList = h('div', { class: 'pf-aclist' }, ...list.map((d) => h('button', {
        type: 'button', class: d.id === u.aircraft ? 'on' : '', tabindex: '-1', onclick: () => { setAc(d.id); this.g.click(); this.commit(); },
      }, h('b', {}, d.shortName), h('small', {}, d.role))));
      panel = h('section', { class: 'pf-panel' }, h('h3', {}, '選擇機體'), acList, h('h3', {}, 'PERFORMANCE'), spec, facts);
    } else if (this.pfStep === 1) {
      const slots: [string, string | null][] = [['STD 標準飛彈', u.std], ['SP1 特殊兵裝', u.sp1], ['SP2 特殊兵裝', u.sp2]];
      const cur = slots[this.pfRow][1], w = cur ? WEAPONS[cur] : null;
      panel = h('section', { class: 'pf-panel' }, h('h3', {}, '選擇兵裝'),
        ...slots.map(([lab, id], i) => row(i, lab, id ? WEAPONS[id].label : '— 不掛載', null, i === 0 ? 'std' : '', () => pickList(i))),
        h('div', { class: 'pf-desc' }, w ? h('p', {}, w.description) : h('p', { class: 'dim' }, '這個槽位不掛載兵裝'), w ? chips(w) : null));
    } else {
      const tl = h('div', { class: 'pf-tools' }, ...tools.map(([t, fn], i) => h('button', { type: 'button', tabindex: '-1', class: i === this.pfTool ? 'on' : '', onclick: (e: Event) => { e.stopPropagation(); this.pfRow = 5; this.pfTool = i; this.g.click(); fn(); } }, t)));
      panel = h('section', { class: 'pf-panel' }, h('h3', {}, '任務設定'),
        row(0, '關卡', MISSIONS[missionKey(st)].label + (st.mission === 'D02' && st.d02Search ? '｜直接開打（測試）' : ''), st.mission === 'D02' && st.d02Search ? h('p', { class: 'pf-sub' }, '跳過開場與兩波護航機，LUMEN 1～4 直接出現在 Stingray 附近開打') : null),
        row(1, '天氣（自由飛行）', W[st.weather] || st.weather, h('p', { class: 'pf-sub' }, '這一關（包括自由飛行）固定：' + (MISSION_ENV[st.mission || 'D01'] ? MISSION_ENV[st.mission || 'D01'].label : '—') + '，' + (st.mission === 'D03' ? '每 120 秒 1 小時，18:00～05:45 每 30 秒 1 小時' : st.mission === 'D02' ? '每 600 秒 1 小時' : '每 120 秒 1 小時'))),
        row(2, '難度', D[st.difficulty] ? D[st.difficulty].label : st.difficulty, D[st.difficulty] ? h('p', { class: 'pf-sub' }, D[st.difficulty].desc) : null),
        h('div', { class: 'pf-row pf-go' + (this.pfRow === 3 ? ' on' : ''), onclick: () => { this.pfRow = 3; this.g.click(); this.go(false); } }, h('b', {}, '出擊 ▶'), h('small', {}, 'SORTIE')),
        h('div', { class: 'pf-row pf-free' + (this.pfRow === 4 ? ' on' : ''), onclick: () => { this.pfRow = 4; this.g.click(); this.go(true); } }, h('b', {}, '自由飛行'), h('small', {}, 'FREE FLIGHT')),
        h('div', { class: 'pf-row pf-toolrow' + (this.pfRow === 5 ? ' on' : ''), onclick: () => { if (this.pfRow !== 5) { this.pfRow = 5; this.refreshPf(); } } }, h('span', { class: 'sx-k' }, '工具'), tl),
        h('span', { class: 'status' + (this.pfErr ? ' err' : ''), role: 'status' }, this.pfStatus));
    }
    const wp = [u.std, u.sp1, u.sp2].filter(Boolean).map((id) => WEAPONS[id!].name).join(' · ');
    const flight = h('div', { class: 'pf-flight' }, ...r.allies.map((a, i) => h('span', {}, h('b', {}, i === 0 ? 'LEAD' : a.callsign), ' ', AircraftRegistry.get(a.aircraft).shortName)));
    const stage = h('section', { class: 'pf-stage' },
      h('div', { class: 'sx-stagehead' }, h('b', {}, def.displayName), h('span', { class: 'sx-k' }, def.role), h('span', { class: 'pf-wp' }, wp)),
      h('div', { class: 'sx-view' }, h('i', { class: 'pf-spot' }), h('i', { class: 'pf-wm' }, def.shortName), h('i', { class: 'sx-grid' }), pv.ok ? pv.canvas : h('div', { class: 'notes' }, '此裝置無法顯示 3D 預覽'), h('i', { class: 'pf-c pf-c1' }), h('i', { class: 'pf-c pf-c2' }), h('i', { class: 'pf-c pf-c3' }), h('i', { class: 'pf-c pf-c4' })),      // 第 45.06 版：聚光、機名浮水印、透視地板、四角框
      flight);
    const hint = this.pfStep === 0 ? '↑↓ ←→ 換機體　Enter／× 下一步　Esc／○ 主選單'
      : this.pfStep === 1 ? '↑↓ 選槽位　←→ 換兵裝　△／Tab 或點兵裝名稱：兵裝清單　Enter／× 下一步　Esc／○ 上一步'
        : '↑↓ 選項目　←→ 改設定／選工具　Enter／× 確定　Esc／○ 上一步';
    return h('div', { class: 'page sx pf acui', style: `--pf-bg:url(${TITLE.bg})` },
      h('header', { class: 'sx-head' }, h('div', {}, h('span', { class: 'sx-k' }, 'SORTIE BRIEFING')), stepBar),      // 第 45.11 版（使用者指定）：左上角的關卡名稱拿掉
      h('div', { class: 'pf-main' }, stage, panel),
      // 第 45.92 版（手機實測：出擊準備頁沒有「下一步」按鈕，只寫鍵盤的 Enter／×，觸控只能點上面的分頁）：頁尾加上「上一步」「下一步」按鈕
      h('footer', { class: 'pf-foot' },
        h('button', { type: 'button', class: 'pf-nav pf-back', tabindex: '-1', onclick: () => back() }, this.pfStep === 0 ? '◀ 主選單' : '◀ 上一步'),
        h('span', { class: 'pf-hint' }, hint),
        this.pfStep < 2 ? h('button', { type: 'button', class: 'pf-nav pf-next', tabindex: '-1', onclick: () => confirm() }, '下一步 ▶') : h('span', { class: 'pf-nav pf-nav-ph' })));
  }

  /**
   * 任務腳本（第 41.4 版；第 41.5 版起內含全部台詞原文）：匯出目前的腳本、貼上或選檔匯入、還原預設。匯入的腳本存在這個瀏覽器，下一次出擊開始生效。
   * 腳本格式見 data/mission-script.json 裡的 _說明（匯出的內容也帶著這些說明）。
   */
  private scriptDialog() {
    const ta = h('textarea', { class: 'json', spellcheck: false, 'aria-label': '任務腳本 JSON', style: 'min-height:46vh' }) as HTMLTextAreaElement;
    const user = MissionStore.user();
    ta.value = JSON.stringify(mergeScript(MissionStore.defaults(), user || {}), null, 1);
    const msg = h('span', { class: 'status', role: 'status' }, user ? '目前使用你匯入的腳本' : '目前使用預設腳本');
    const file = h('input', { type: 'file', accept: '.json,application/json', 'aria-label': '選擇腳本檔', onchange: (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) f.text().then((t) => { ta.value = t; msg.textContent = '已讀入檔案，按「套用」'; msg.className = 'status'; }); } });
    const dlg = h('div', { class: 'overlay', style: 'position:fixed;inset:0;z-index:5' }, h('div', { class: 'dialog' },
      h('h2', {}, '任務腳本'),
      h('p', { class: 'sub' }, '完整的關卡內容：開場後的配樂、每個人在什麼時候說什麼（台詞原文都在裡面，直接改 en／zh）、各波敵機何時從哪裡進場、Tyrant 各階段的行為與強度，以及戰鬥中隨狀況說的話（chatter）。流程總覽在「_流程總覽」，各欄位的意思寫在「_說明」。改好按「套用」，下一次出擊生效。'),
      ta, file, msg,
      h('nav', {},
        this.btn('套用', () => {
          try {
            const warn = MissionStore.save(JSON.parse(ta.value));
            msg.textContent = warn.length ? '已套用。注意：' + warn.slice(0, 4).join('；') + (warn.length > 4 ? `…（共 ${warn.length} 項）` : '') : '已套用，下一次出擊生效';
            msg.className = warn.length ? 'status err' : 'status';
          } catch (err: any) { msg.textContent = 'JSON 格式有誤：' + (err && err.message ? err.message : '請檢查括號與逗號'); msg.className = 'status err'; }
        }, 'primary'),
        this.btn('複製', () => { ta.select(); try { navigator.clipboard.writeText(ta.value).then(() => { msg.textContent = '已複製'; }, () => { document.execCommand('copy'); msg.textContent = '已複製'; }); } catch { document.execCommand('copy'); msg.textContent = '已複製'; } }),
        this.btn('下載檔案', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([ta.value], { type: 'application/json' })); a.download = 'mission-script.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); msg.textContent = '已下載 mission-script.json'; msg.className = 'status'; }),
        this.btn('還原預設腳本', () => { MissionStore.reset(); ta.value = JSON.stringify(MissionStore.defaults(), null, 1); msg.textContent = '已還原預設腳本'; msg.className = 'status'; }, 'ghost'),
        this.btn('關閉', () => dlg.remove(), 'ui-close'))));
    this.root.append(dlg);
  }

  private jsonDialog() {
    const ta = h('textarea', { class: 'json', spellcheck: false, 'aria-label': '編成 JSON' }) as HTMLTextAreaElement;
    ta.value = JSON.stringify(this.g.roster, null, 2);
    const msg = h('span', { class: 'status', role: 'status' });
    const dlg = h('div', { class: 'overlay', style: 'position:fixed;inset:0;z-index:5' }, h('div', { class: 'dialog' },
      h('h2', {}, '編成 JSON'), h('p', { class: 'sub' }, '可複製目前編成、貼上修改後套用，或載入內建的預設編成檔。'), ta, msg,
      h('nav', {},
        this.btn('套用這份 JSON', () => { try { this.g.roster = sanitizeRoster(JSON.parse(ta.value)); this.setStatus('已套用 JSON 編成'); this.refreshPf(); } catch { msg.textContent = 'JSON 格式有誤，請檢查括號與逗號'; msg.className = 'status err'; } }, 'primary'),
        this.btn('載入預設編成檔', () => { ta.value = DEFAULT_ROSTER_JSON; msg.textContent = '已填入 default-roster.json 的內容'; msg.className = 'status'; }),
        this.btn('複製', () => { ta.select(); try { navigator.clipboard.writeText(ta.value).then(() => { msg.textContent = '已複製'; }, () => { document.execCommand('copy'); msg.textContent = '已複製'; }); } catch { document.execCommand('copy'); msg.textContent = '已複製'; } msg.className = 'status'; }),
        this.btn('關閉', () => dlg.remove(), 'ui-close'))));
    this.root.append(dlg);
  }

  // ================================================================= 設定
  private fullscreenButton(status: HTMLElement, cls = '') {
    const sync = () => {
      const active = !!document.fullscreenElement;
      button.textContent = active ? '離開全螢幕' : '全螢幕';
      button.setAttribute('aria-pressed', String(active));
      button.disabled = !active && !document.fullscreenEnabled;
      button.title = button.disabled ? '目前的瀏覽器或頁面不支援全螢幕' : '';
    };
    const button = this.btn('全螢幕', async () => {
      status.textContent = '';
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {
        status.textContent = '瀏覽器無法切換全螢幕，請用滑鼠、觸控或鍵盤啟用。';
      }
      sync();
    }, cls);
    document.addEventListener('fullscreenchange', sync);
    this.disposers.push(() => document.removeEventListener('fullscreenchange', sync));
    sync();
    return button;
  }

  /**
   * 第 45.67 版（導演指定：選項太亂、聲音畫質按鍵不該塞同一個畫面）：設定頁改成分頁。
   *   左邊是分類（窄螢幕變成上方可橫向捲動的分頁列），右邊是那個分類的設定；每一列左邊是名稱與一句說明，右邊是控制項。
   *   分類：畫面與效能（含效能測試）／聲音／操作／按鍵配置／遊戲／資料。設定一改就自動儲存。
   */
  private optTab: 'gfx' | 'audio' | 'ctl' | 'keys' | 'game' | 'data' = 'gfx';
  private keyDev: 'pad' | 'kb' = 'pad';
  private benchMsg = '';
  /** 重畫後要顯示在標題列的訊息（重畫會換掉整頁，直接寫進舊的元素會看不到） */
  private optStatus = '';
  /** 效能測試結束（main.ts 呼叫）：回到設定頁的「畫面與效能」 */
  benchDone(reason: string, res: BenchResult | null, back: string, rep: BenchReport | null = null) {
    this.optTab = 'gfx';
    this.benchMsg = reason || (res ? '' : '沒有量到結果');
    this.back = back || 'menu';
    this.report = rep;
    if (rep) this.show('benchReport'); else this.show('settings');
  }
  /** 這次測完的報告（存不進 localStorage 時也看得到） */
  private report: BenchReport | null = null;
  /** 第 45.68 版（導演指定）：效能測試圖表。畫面上可以指著看數值；可以存成 PNG、複製到剪貼簿 */
  private reportPage(): HTMLElement {
    const r = this.report ?? loadReport();
    const status = h('span', { class: 'status', role: 'status' });
    const back = () => this.show('settings');
    const onKey = (e: KeyboardEvent) => { if (e.code === 'Escape' || e.code === 'Backspace') { e.preventDefault(); this.g.click(); back(); } };
    window.addEventListener('keydown', onKey);
    this.disposers.push(() => window.removeEventListener('keydown', onKey));
    if (!r) return h('div', { class: 'page opt rep' }, h('header', {}, h('h2', {}, '效能測試報告'), this.btn('返回', back, 'primary small', true)), h('p', { class: 'onote' }, '還沒有測試紀錄。'));
    const cv = h('canvas', { class: 'rep-cv', role: 'img', 'aria-label': '效能測試圖表：FPS、幀時間、CPU 與 GPU 每幀時間、GPU 溫度、CPU 壓力' }) as HTMLCanvasElement;
    cv.style.aspectRatio = `${REPORT_W} / ${reportHeight(r)}`;
    const tip = h('div', { class: 'rep-tip', hidden: true });
    const cross = h('div', { class: 'rep-cross', hidden: true });
    let L: ReturnType<typeof drawReport> | null = null;
    const draw = () => { L = drawReport(cv, r, 2); cv.style.aspectRatio = `${REPORT_W} / ${L.h}`; };
    void document.fonts.ready.then(draw);
    draw();
    const wrap = h('div', { class: 'rep-wrap' }, cv, cross, tip);
    const hide = () => { tip.hidden = true; cross.hidden = true; };
    cv.addEventListener('pointermove', (e: PointerEvent) => {
      if (!L) return;
      const rc = cv.getBoundingClientRect(), k = REPORT_W / rc.width;
      const lx = (e.clientX - rc.left) * k, ly = (e.clientY - rc.top) * k;
      const top = L.plots[0].y0 - 30, bot = L.plots[L.plots.length - 1].y1 + 4;
      const p = ly >= top && ly <= bot ? probe(r, L, lx) : null;
      if (!p) { hide(); return; }
      const f = (v: number | null, u: string, d = 1) => (v === null ? '—' : v.toFixed(d) + u);
      tip.innerHTML = `<b>${p.t.toFixed(1)} 秒　${p.phase}</b><span>FPS <i>${f(p.fps, '')}</i></span><span>幀時間 <i>${f(p.dt, ' ms')}</i></span><span>CPU <i>${f(p.cpu, ' ms')}</i></span><span>GPU <i>${f(p.gpu, ' ms')}</i></span>${p.hw ? `<span>GPU 溫度 <i>${f(p.hw.temp, '°C', 0)}</i></span><span>GPU 功耗 <i>${f(p.hw.power, ' W', 0)}</i></span>` : ''}${p.pressure ? `<span>CPU 壓力 <i>${p.pressure}</i></span>` : ''}`;
      const wr = wrap.getBoundingClientRect(), x = e.clientX - wr.left;
      cross.hidden = false; cross.style.left = `${x}px`; cross.style.top = `${(top / k) + (rc.top - wr.top)}px`; cross.style.height = `${(bot - top) / k}px`;
      tip.hidden = false;
      const tw = tip.offsetWidth; tip.style.left = `${x + 14 + tw > wr.width ? x - 14 - tw : x + 14}px`; tip.style.top = `${e.clientY - wr.top + 12}px`;
    });
    cv.addEventListener('pointerleave', hide);
    const save = () => cv.toBlob((b) => {
      if (!b) { status.textContent = '無法產生圖片'; return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = reportFileName(r); document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      status.textContent = `已儲存 ${reportFileName(r)}（瀏覽器的下載資料夾）`;
    }, 'image/png');
    const canCopy = !!(navigator.clipboard && (navigator.clipboard as any).write && (window as any).ClipboardItem);
    const copy = () => cv.toBlob(async (b) => {
      try { if (!b) throw 0; await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]); status.textContent = '已複製圖片，可以直接貼到聊天軟體'; }
      catch { status.textContent = '無法複製（瀏覽器不允許），請改用「儲存圖片」'; }
    }, 'image/png');
    const d = new Date(r.at);
    return h('div', { class: 'page opt rep' },
      h('header', {}, h('h2', {}, '效能測試報告', h('span', {}, `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}　版本 ${r.version}`)), status,
        this.btn('儲存圖片', save, 'small'),
        canCopy ? this.btn('複製圖片', copy, 'small') : null,
        this.btn('返回設定', back, 'primary small', true)),
      h('div', { class: 'rep-body' }, wrap,
        h('p', { class: 'onote fine' }, '滑鼠指著圖可以看那個時間點的數值。存下來的圖片是 2 倍解析度，可以拿來和之後的測試對照。')));
  }
  private settingsPage(): HTMLElement {
    const s = this.g.settings, inp = this.g.input;
    const save = () => { saveSettings(s); this.g.applySettings(); };
    // 重畫整頁（設定之間有連動）：保留捲動位置與焦點（手把、鍵盤操作時焦點不會跳回開頭）
    const redraw = () => {
      const y = body.scrollTop, pad = !!this.padFocus, fe = (this.padFocus || document.activeElement) as HTMLElement | null;
      const k = fe && this.root.contains(fe) ? (fe.closest('[data-k]') as HTMLElement | null)?.dataset.k : undefined;
      this.show('settings');
      const nb = this.root.querySelector<HTMLElement>('.opt-body'); if (nb) nb.scrollTop = y;
      if (!k) return;
      const r = this.root.querySelector<HTMLElement>(`[data-k="${CSS.escape(k)}"]`); if (!r) return;
      const t = r.querySelector<HTMLElement>('[aria-checked="true"]:not([disabled])') || r.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled])');
      if (!t) return;
      if (pad) this.setPadFocus(t); else try { t.focus({ preventScroll: true }); } catch { /* 忽略 */ }
    };
    const re = () => { saveSettings(s); this.g.applySettings(); redraw(); };
    const status = h('span', { class: 'status', role: 'status' });
    if (this.optStatus) { status.textContent = this.optStatus; this.optStatus = ''; }
    // ---- 共用的控制項
    const row = (title: string, desc: string | Node | null, ctl: Node | null, cls = '') => h('div', { class: 'orow ' + cls, 'data-k': title },
      h('div', { class: 'olab' }, h('b', {}, title), desc ? h('small', {}, desc) : null), ctl ? h('div', { class: 'octl' }, ctl) : null);
    // 45.96（使用者：畫質越高，越往右邊）：畫質類的分級選項一律由低到高、左到右排列
    const seg = <T extends string | number>(label: string, items: [T, string][], cur: T, pick: (v: T) => void, disabled = false) => h('div', { class: 'seg' + (disabled ? ' off' : ''), role: 'radiogroup', 'aria-label': label },
      ...items.map(([v, t]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === cur), disabled, onclick: () => { if (v === cur) return; this.g.click(); pick(v); } }, t)));
    const toggle = (label: string, on: boolean, set: (v: boolean) => void) => h('label', { class: 'switch' },
      h('input', { type: 'checkbox', role: 'switch', checked: on, 'aria-label': label, onchange: (e: Event) => { set((e.target as HTMLInputElement).checked); } }), h('i', {}), h('span', { class: 'num' }, on ? '開' : '關'));
    const tog = (label: string, key: keyof Settings) => toggle(label, !!s[key], (v) => { (s as any)[key] = v; save(); redraw(); });
    const slider = (label: string, key: keyof Settings, min: number, max: number, step: number, fmt: (v: number) => string, disabled = false) => {
      const out = h('output', { class: 'num' }, fmt(s[key] as number));
      return h('div', { class: 'slider' + (disabled ? ' off' : '') }, h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(s[key]), disabled, 'aria-label': label,
        oninput: (e: Event) => { (s as any)[key] = Number((e.target as HTMLInputElement).value); out.textContent = fmt(s[key] as number); save(); } }), out);
    };
    const pct = (v: number) => Math.round(v * 100) + '%';
    const card = (title: string, sub: string | null, ...kids: Child[]) => h('section', { class: 'ocard' }, h('h3', {}, title, sub ? h('span', {}, sub) : null), ...kids);
    const playing = !!this.g.sim;

    // ================================================================ 畫面與效能
    const gfx = () => {
      const tier = tierOf(s), sc = s.renderScale ?? 1;
      const volLive = this.g.volAvailable;
      const needReload = (tier !== 'low' && !volLive) || (s.quality !== this.bootQuality);
      const benchCard = (() => {
        const r = loadBench();
        const kids: Child[] = [h('p', { class: 'onote' }, '在第三關城市上空用固定航線自動飛一段，依序量雲的「最高、高、中」（完整測試再加測較低的解析度），記錄每一幀的 FPS、幀時間、CPU 與 GPU 時間，評價幀穩定度，最後建議一組設定並畫成圖表。測試不會改你的設定，要按「套用建議」才會換。')];
        if (this.benchMsg) kids.push(h('p', { class: 'obanner warn' }, this.benchMsg));
        if (r) {
          const cur = tier === r.rec.tier && Math.abs(sc - r.rec.scale) < 1e-3 && (!r.rec.quality || s.quality === r.rec.quality);
          const recTxt = `雲：${TIER_LABEL[r.rec.tier]}　繪製解析度：${Math.round(r.rec.scale * 100)}%` + (r.rec.quality === 'low' ? '　地形與效果：低' : '');
          kids.push(h('div', { class: 'brec' + (cur ? ' ok' : '') },
            h('div', {}, h('small', {}, '建議設定' + (r.rec.estimated ? '（推估：這一級沒有實際量到）' : '')), h('b', {}, recTxt), h('small', {}, (cur ? '目前的設定就是建議設定' : `目前：雲 ${TIER_LABEL[tier]}、解析度 ${Math.round(sc * 100)}%`) + (r.rec.edge ? '。這一級已接近顯示卡的上限，戰鬥激烈時可能偶爾掉幀，介意的話可以選低一級' : ''))),
            cur ? null : this.btn('套用建議', () => {
              setTier(s, r.rec.tier); s.renderScale = r.rec.scale; if (r.rec.quality) s.quality = r.rec.quality;
              this.benchMsg = ''; this.optStatus = '已套用建議設定'; re();
            }, 'primary')));
          kids.push(h('table', { class: 'btbl' },
            h('thead', {}, h('tr', {}, h('th', {}, '測試項目'), h('th', {}, '平均 FPS'), h('th', {}, '1% Low'), h('th', {}, '慢幀'), h('th', {}, 'GPU／幀'), h('th', {}, '幀穩定度'), h('th', {}, '畫質判定'))),
            h('tbody', {}, ...r.stages.map((x) => h('tr', { class: x.pass ? 'pass' : 'fail' },
              h('td', {}, x.label), h('td', { class: 'num' }, x.fps.toFixed(1)), h('td', { class: 'num' }, x.low1 === undefined ? '—' : x.low1.toFixed(1)), h('td', { class: 'num' }, (x.slow * 100).toFixed(1) + '%'),
              h('td', { class: 'num' }, x.gpu === null ? '—' : x.gpu.toFixed(1) + ' ms'),
              h('td', {}, x.low1 === undefined ? '—' : (() => { const v = x.stab ?? stabGrade(x); return h('span', { class: 'pill ' + (v === 'good' ? 'ok' : v === 'fair' ? 'warn' : 'bad') }, STAB_LABEL[v]); })()), h('td', {}, (() => { const g = stageGrade(x); return h('span', { class: 'pill ' + (g === 'ok' ? 'ok' : g === 'edge' ? 'warn' : 'bad') }, g === 'ok' ? '流暢' : g === 'edge' ? '接近上限' : '不夠'); })()))))));
          const d = new Date(r.at);
          kids.push(h('p', { class: 'onote fine' }, `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}　版本 ${r.version}　${r.gpu || '顯示卡不明'}　${r.size}`
            + (r.gpuTimer ? '' : '　（這個瀏覽器沒有 GPU 計時，只看 FPS）') + (r.version !== VERSION ? '　※ 舊版本的結果，建議重測' : '')),
            h('p', { class: 'onote fine' }, '畫質判定「流暢」= 平均 55 FPS 以上、超過 25 ms 的幀少於 3%，而且 GPU 每幀 14 ms 以內（留一點給戰鬥的特效）；GPU 14～15.5 ms 是「接近上限」。瀏覽器沒有 GPU 計時時只看 FPS 和慢幀。'),
            h('p', { class: 'onote fine' }, '幀穩定度只看幀與幀之間是否平均：「穩定」= 最慢 1% 的幀（1% Low）達平均的 80% 以上、相鄰幀差平均 1.5 ms 以內、卡頓每分鐘 2 次以內（至少容許 1 次）；「普通」= 60%、3 ms、10 次以內。'));
        }
        const mins = (m: BenchMode) => { const v = benchSeconds(m) / 60; return v < 2 ? '約 1.5 分' : `約 ${Math.round(v * 2) / 2} 分`; };
        const rp = loadReport();
        kids.push(h('div', { class: 'oact' },
          this.btn(`建議畫質測試（${mins('quick')}）`, () => this.g.requestBench('menu', 'quick'), r ? '' : 'primary', false, playing),
          this.btn(`完整測試（${mins('full')}）`, () => this.g.requestBench('menu', 'full'), '', false, playing),
          rp ? this.btn('查看圖表', () => { this.report = rp; this.show('benchReport'); }, '', false) : null),
          h('p', { class: 'onote' }, playing ? '任務進行中不能測：請先結束任務、回到標題畫面再測。'
            : '兩種都會測完給建議設定和圖表。完整測試五段全測、每段量 30 秒，數據比較穩，適合拿來對照。測試不會重新載入頁面，全螢幕狀態維持不變；期間請不要切換視窗，也最好關掉其他吃顯示卡的程式；筆電請插電並用效能模式。用 local_server.bat 開遊戲時，圖表會多一條 GPU 溫度（NVIDIA 顯示卡）。'));
        return card('效能測試與建議畫質', null, ...kids);
      })();
      return [benchCard,
        card('畫質', needReload ? '有變更要重新整理頁面才會生效' : null,
          row('雲', TIER_DESC[tier] + (tier !== 'low' && !volLive ? '（重新整理後生效）' : playing ? '。任務中「低」和其他等級互換要等下次出擊' : ''),
            seg('雲', [['low', '低'], ['mid', '中'], ['high', '高'], ['max', '最高']] as [CloudTier, string][], tier, (v) => { setTier(s, v); re(); })),
          row('繪製解析度', '3D 畫面的解析度，HUD 與文字不受影響。降低可以減輕顯示卡負擔，畫面會稍糊', seg('繪製解析度', [[0.7, '70%'], [0.85, '85%'], [1, '100%']] as [number, string][], sc >= 0.99 ? 1 : sc >= 0.8 ? 0.85 : 0.7, (v) => { s.renderScale = v; re(); })),
          row('地形與畫面效果', s.quality === 'low' ? '低：地形較粗、沒有邊緣模糊與速度線等後製效果' : '高：細緻地形、邊緣模糊、速度線與熱浪等後製效果',
            seg('地形與畫面效果', [['low', '低'], ['high', '高']] as ['high' | 'low', string][], s.quality === 'low' ? 'low' : 'high', (v) => { s.quality = v; re(); })),
          row('海面', s.sea === 'legacy' ? '原始海面：較省效能' : 'Water：有倒影與流動的波紋（多畫一次場景）',
            seg('海面', [['legacy', '原始'], ['water', 'Water']] as ['water' | 'legacy', string][], s.sea === 'legacy' ? 'legacy' : 'water', (v) => { s.sea = v; re(); })),
          row('反鋸齒', s.aa === 'fxaa' ? 'FXAA：較省效能，遠處細節會閃' : '時間性反鋸齒＋銳化：邊緣與遠處細節最穩定',
            seg('反鋸齒', [['fxaa', 'FXAA'], ['taa', 'TAA']] as ['taa' | 'fxaa', string][], s.aa === 'fxaa' ? 'fxaa' : 'taa', (v) => { s.aa = v; re(); })),
          row('銳化', s.aa === 'fxaa' ? '只有 TAA 會用到' : '時間性反鋸齒會讓畫面稍軟，用銳化補回細節',
            seg('銳化', [[-1, '關'], [1, '弱'], [0.5, '中'], [0.2, '強']] as [number, string][], (() => { const v = s.aaSharp ?? 0.5; return v < 0 ? -1 : v < 0.35 ? 0.2 : v < 0.75 ? 0.5 : 1; })(), (v) => { s.aaSharp = v; re(); }, s.aa === 'fxaa')),
          needReload ? h('div', { class: 'oact' }, this.btn('重新整理頁面套用', () => location.reload(), 'primary', false, playing), h('span', { class: 'onote' }, playing ? '任務進行中：結束任務後再重新整理' : '設定已儲存，重新整理後生效')) : null),
        card('畫面效果', null,
          row('鏡頭光暈', '面向太陽時的鏡頭光暈', tog('鏡頭光暈', 'lensFlare')),
          row('鏡頭震動', '後燃器、High-G、爆炸與被命中時的鏡頭震動', tog('鏡頭震動', 'cameraShake')),
          row('進雲時畫面變白', '飛進雲裡時整個畫面被白霧蓋住；關掉只保留雲本身的遮蔽', tog('進雲時畫面變白', 'cloudWhiteout')),
          row('白霧濃度', '越低越透明', slider('白霧濃度', 'cloudWhiteoutAmount', 0, 1, 0.05, pct, !s.cloudWhiteout)),
          row('顯示 FPS', '右上角顯示每秒畫面數（不受 HUD 干擾特效影響）', tog('顯示 FPS', 'showFps' as any))),
      ];
    };

    // ================================================================ 聲音
    const audio = () => {
      const rows = (Object.keys(VOICE_CAST) as (keyof typeof VOICE_CAST)[]).map((w) => {
        const r = this.g.radio.recordedFor(w);
        return h('tr', {}, h('td', {}, VOICE_CAST[w].label, h('small', {}, VOICE_CAST[w].gender === 'f' ? '　女' : '　男')),
          h('td', { class: 'num', style: `color:${r.have ? 'var(--ok)' : 'var(--muted)'}` }, `${r.have}／${r.total}`),
          h('td', {}, this.btn('試聽', () => { this.g.audio.start(); this.g.radio.preview(w); }, 'small ghost')));
      });
      const vsrc = this.g.radio.voiceSrc;
      const srcTxt = vsrc.from === 'pack' ? `已載入 ${this.g.radio.recordedCount()} 段錄音（voice_pack.bin，${((vsrc.bytes || 0) / 1048576).toFixed(1)} MB）`
        : vsrc.from === 'local' ? '沒有錄音：直接開啟 index.html 時瀏覽器不允許讀取 voice 資料夾，請用網頁伺服器開啟'
        : '沒有錄音，無線電只顯示字幕';
      return [
        card('音量', null,
          row('總音量', '所有聲音（警示音與介面音只受這一項影響）', slider('總音量', 'volume', 0, 1, 0.05, pct)),
          row('配樂', null, slider('配樂', 'musicVolume', 0, 1, 0.05, pct)),
          row('飛行', '引擎、氣流、後燃器、音爆、掠過、其他飛機的飛行聲', slider('飛行', 'flightVolume', 0, 1, 0.05, pct)),
          row('戰鬥音效', '武器、爆炸、撞擊', slider('戰鬥音效', 'sfxVolume', 0, 1.5, 0.05, pct)),
          row('自己的機砲', '在戰鬥音效之上再乘的倍率', slider('自己的機砲', 'gunVolume', 0, 3, 0.1, (v) => '×' + v.toFixed(1)))),
        card('無線電語音', null,
          row('無線電語音', h('span', { style: `color:${vsrc.from === 'pack' ? 'var(--ok)' : 'var(--warn, #e8b04a)'}` }, srcTxt + (vsrc.note ? '　' + vsrc.note : '')), tog('無線電語音', 'voice')),
          row('語音音量', null, slider('語音音量', 'voiceVolume', 0, 1, 0.05, pct, !s.voice)),
          h('details', { class: 'odet' }, h('summary', {}, '各角色的錄音與試聽'),
            h('p', { class: 'onote' }, '照錄音原樣播放，不變速也不變調；沒有錄音的台詞只顯示字幕。'),
            h('table', { class: 'tbl' }, h('tbody', {}, ...rows)))),
        this.customSfxCard(),
      ];
    };

    // ================================================================ 操作
    const ctl = () => {
      const hp = inp.haptics;
      const hidTxt = hp.connected ? `已連接 ${hp.label}` : hp.hidSupported ? '尚未連接：連接後才有扳機阻力，震動也改由遊戲直接控制' : '這個瀏覽器不支援 WebHID：只有一般震動，沒有扳機阻力';
      const hidSt = h('small', {}, hidTxt);
      const cm = s.controlMode || 'auto';
      return [
        card('操作方式', null,
          row('操作方式', cm === 'touch' ? '手機：觸控虛擬搖桿與按鈕' : cm === 'desktop' ? '電腦：滑鼠、鍵盤、手把' : '自動：觸控螢幕用手機操作，其他用電腦操作',
            seg('操作方式', [['auto', '自動'], ['touch', '手機'], ['desktop', '電腦']] as ['auto' | 'touch' | 'desktop', string][], cm, (v) => { s.controlMode = v; re(); }))),
        card('觸控操作', '手機',
          row('搖桿上下靈敏度', '虛擬搖桿往上推（低頭）、往下拉（抬頭）的量；數字越小越不容易一下子俯衝', slider('搖桿上下靈敏度', 'touchSens', 0.4, 1.2, 0.05, (v) => Math.round(v * 100) + '%')),
          row('低空防撞輔助', '快撞到地面或海面時自動拉起（只在手機操作時作用）', tog('低空防撞輔助', 'touchGuard'))),
        card('搖桿手感', '手把',
          row('反轉俯仰', s.invertPitch ? '搖桿往上推 = 抬頭' : '搖桿往下拉 = 抬頭（飛行模擬的慣例）', tog('反轉俯仰', 'invertPitch')),
          row('靈敏度', '搖桿推到底時的轉向量', slider('靈敏度', 'sensitivity', 0.5, 1.5, 0.05, (v) => v.toFixed(2))),
          row('死區', '搖桿回中時的漂移忽略範圍；太小會自己慢慢轉', slider('死區', 'deadzone', 0, 0.4, 0.01, (v) => v.toFixed(2))),
          row('扳機啟動門檻', 'L2／R2 壓到多深才算有壓', slider('扳機啟動門檻', 'triggerThreshold', 0, 0.4, 0.01, (v) => v.toFixed(2))),
          row('後燃器門檻', 'R2 壓到多深開啟後燃器', slider('後燃器門檻', 'abThreshold', 0.6, 1, 0.01, (v) => v.toFixed(2)))),
        card('震動與扳機', 'DualSense',
          row('手把震動', null, tog('手把震動', 'vibration')),
          row('自適應扳機', 'High-G 要用力壓 L2＋R2（需要連接 DualSense）', tog('自適應扳機', 'adaptiveTriggers')),
          row('連接 DualSense', hidSt, this.btn(hp.connected ? '重新連接' : '連接', async () => { hidSt.textContent = '請在瀏覽器視窗中選擇 DualSense…'; hidSt.textContent = await hp.connect(); }, 'small', false, !hp.hidSupported)),
          row('手把測試', '看每個按鍵、類比軸的即時數值，並測試震動', this.btn('開啟手把測試', () => this.show('padtest', this.back), 'small'))),
      ];
    };

    // ================================================================ 按鍵配置
    const keys = () => {
      const padRows = PAD_ACTIONS.map((a) => {
        const b = inp.padBinding(a.id), custom = !!s.gamepadBindings[a.id];
        return h('tr', { class: custom ? 'custom' : '' }, h('td', {}, a.label), h('td', { class: 'dim' }, a.ps), h('td', {}, h('span', { class: 'kbd' + (custom ? ' set' : '') }, padBindingName(b))),
          h('td', {}, this.btn('變更', () => {
            if (!inp.padConnected) { status.textContent = '請先接上手把並按任一鍵'; status.className = 'status err'; return; }
            status.textContent = `「${a.label}」：請放開所有按鍵，再按下要用的按鍵${a.kind !== 'button' ? '或推動搖桿／扳機' : ''}…`; status.className = 'status';
            inp.capturePad((nb) => { if (nb) { if (a.kind === 'axis' && nb.t !== 'a') { status.textContent = '這個功能要用類比軸（搖桿或扳機）'; status.className = 'status err'; return; } s.gamepadBindings[a.id] = nb; re(); } else { status.textContent = '已取消'; } });
          }, 'small ghost')));
      });
      const keyRows = KEY_ACTIONS.map((a) => {
        const custom = !!s.keyBindings[a.id];
        return h('tr', { class: custom ? 'custom' : '' }, h('td', {}, a.label), h('td', {}, h('span', { class: 'kbd' + (custom ? ' set' : '') }, keyName(inp.keyBinding(a.id)))),
          h('td', {}, this.btn('變更', () => {
            status.textContent = `「${a.label}」：請按下新的按鍵…`; status.className = 'status';
            if (this.keyCapture) window.removeEventListener('keydown', this.keyCapture, true);
            this.keyCapture = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); window.removeEventListener('keydown', this.keyCapture!, true); this.keyCapture = null; s.keyBindings[a.id] = e.code; re(); };
            window.addEventListener('keydown', this.keyCapture, true);
          }, 'small ghost')));
      });
      const pad = this.keyDev === 'pad';
      return [card(pad ? '手把按鍵' : '鍵盤按鍵', null,
        h('div', { class: 'oact top' }, seg('裝置', [['pad', '手把'], ['kb', '鍵盤']] as ['pad' | 'kb', string][], this.keyDev, (v) => { this.keyDev = v; redraw(); }),
          h('span', { class: 'onote' }, pad ? '預設是標準手把配置（Xbox、DualSense、Switch Pro 等任何廠牌都適用）。某個按鍵沒反應時，先到「操作 → 手把測試」看它的編號，再回來變更。' : '黃色框是你改過的按鍵。')),
        pad ? h('table', { class: 'tbl ktbl pad' }, h('thead', {}, h('tr', {}, h('th', {}, '功能'), h('th', {}, '標準配置'), h('th', {}, '目前'), h('th', {}))), h('tbody', {}, ...padRows))
          : h('table', { class: 'tbl ktbl' }, h('thead', {}, h('tr', {}, h('th', {}, '功能'), h('th', {}, '按鍵'), h('th', {}))), h('tbody', {}, ...keyRows)),
        h('div', { class: 'oact' }, this.btn(pad ? '手把按鍵還原預設' : '鍵盤按鍵還原預設', () => { if (pad) s.gamepadBindings = {}; else s.keyBindings = {}; this.optStatus = pad ? '手把按鍵已還原預設' : '鍵盤按鍵已還原預設'; re(); }, 'small ghost')))];
    };

    // ================================================================ 遊戲
    const game = () => {
      return [
        card('機體', null,
          row('我方可使用所有機體', '包含敵方機種；在出擊準備的「編成」選機', tog('我方可使用所有機體', 'allAircraft'))),
        card('遊戲參數調整', '進階',
          row('遊戲參數調整', '機體性能、飛彈、機砲、AI、第二關 ANZU 等數值。改了會影響遊戲平衡，可以隨時還原預設。遊戲中按 F2 也能開', this.btn('開啟', () => this.show('tuning', 'settings'), 'small'))),
      ];
    };

    // ================================================================ 資料
    const data = () => {
      let armed = false;
      const resetBtn = this.btn('全部設定還原預設', () => {
        if (!armed) { armed = true; resetBtn.textContent = '再按一次確定還原'; resetBtn.classList.add('danger'); setTimeout(() => { if (resetBtn.isConnected) { armed = false; resetBtn.textContent = '全部設定還原預設'; resetBtn.classList.remove('danger'); } }, 4000); return; }
        Object.assign(s, defaultSettings()); this.optStatus = '已還原所有設定（遊戲參數調整不受影響）'; re();
      }, 'small ghost');
      return [
        card('備份與搬移', null,
          row('匯出設定', '把所有設定（畫面、聲音、操作、按鍵）存成 JSON，換電腦或換瀏覽器時匯入', this.btn('匯出', () => this.settingsIO('export'), 'small')),
          row('匯入設定', '貼上或選擇先前匯出的檔案', this.btn('匯入', () => this.settingsIO('import'), 'small'))),
        card('還原', null,
          row('全部設定還原預設', '畫面、聲音、操作、按鍵全部回到預設值（遊戲參數調整另外還原）', resetBtn)),
        card('關於', null,
          row('版本', null, h('span', { class: 'num' }, VERSION)),
          row('版權與製作名單', null, this.btn('開啟', () => { this.creditsBack = 'settings'; this.show('credits'); }, 'small'))),
      ];
    };

    const TABS: { id: typeof this.optTab; label: string; sub: string; build: () => Child[] }[] = [
      { id: 'gfx', label: '畫面與效能', sub: '效能測試、雲、解析度', build: gfx },
      { id: 'audio', label: '聲音', sub: '音量、無線電、音效檔', build: audio },
      { id: 'ctl', label: '操作', sub: '操作方式、搖桿、震動', build: ctl },
      { id: 'keys', label: '按鍵配置', sub: '手把、鍵盤', build: keys },
      { id: 'game', label: '遊戲', sub: '機體、參數', build: game },
      { id: 'data', label: '資料', sub: '匯出匯入、還原、版權', build: data },
    ];
    const cur = TABS.find((t) => t.id === this.optTab) || TABS[0];
    // 鍵盤：分類列用方向鍵換分類；分段按鈕用左右鍵換選項（和手把一樣）。滑桿、輸入框維持瀏覽器原本的方向鍵行為
    const onKey = (e: KeyboardEvent) => {
      if (this.current !== 'settings' || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null; if (!t || !this.root.contains(t)) return;
      const nav = t.closest('.opt-nav'), sg = t.closest('.seg');
      const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      if (nav) {
        e.preventDefault();
        const i = TABS.findIndex((x) => x.id === this.optTab), n = TABS[(i + d + TABS.length) % TABS.length];
        (this.root.querySelectorAll<HTMLButtonElement>('.opt-nav button')[TABS.indexOf(n)])?.click();
      } else if (sg && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const bs = Array.from(sg.querySelectorAll<HTMLButtonElement>('button:not([disabled])')); if (!bs.length) return;
        e.preventDefault();
        const i = Math.max(0, bs.findIndex((b) => b.getAttribute('aria-checked') === 'true'));
        bs[Math.min(bs.length - 1, Math.max(0, i + d))].click();
      }
    };
    window.addEventListener('keydown', onKey);
    this.disposers.push(() => window.removeEventListener('keydown', onKey));
    const body = h('div', { class: 'opt-body', role: 'tabpanel', 'aria-label': cur.label }, ...cur.build());
    return h('div', { class: 'page opt' },
      h('header', {}, h('h2', {}, '設定', h('span', {}, '變更會自動儲存')), status,
        this.fullscreenButton(status, 'small ghost'),
        this.btn('返回', () => this.goBack(), 'primary small', true)),
      h('div', { class: 'opt-wrap' },
        h('nav', { class: 'opt-nav', role: 'tablist', 'aria-label': '設定分類' }, ...TABS.map((t, i) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(t.id === cur.id),
          onclick: () => { if (t.id === this.optTab) return; this.g.click(); const pad = !!this.padFocus; this.optTab = t.id; this.show('settings');
            const tb = this.root.querySelector<HTMLElement>('.opt-nav [aria-selected="true"]'); if (tb) { if (pad) this.setPadFocus(tb); else try { tb.focus({ preventScroll: true }); } catch { /* 忽略 */ } } } },
          h('span', { class: 'num' }, String(i + 1).padStart(2, '0')), h('b', {}, t.label), h('small', {}, t.sub)))),
        body));
  }
  /** 啟動時的「地形與畫面效果」（改了要重新整理才生效） */
  private bootQuality = '';
  // 設定的匯出／匯入（第 41.2 版）：整份設定轉成 JSON，可以複製或下載成檔案，換瀏覽器或換電腦時貼回來
  private settingsIO(mode: 'export' | 'import') {
    const s = this.g.settings;
    const ta = h('textarea', { class: 'json', spellcheck: false, 'aria-label': '設定 JSON' }) as HTMLTextAreaElement;
    if (mode === 'export') ta.value = JSON.stringify(s, null, 1);
    const msg = h('span', { class: 'status', role: 'status' });
    const file = h('input', { type: 'file', accept: '.json,application/json', 'aria-label': '選擇設定檔', onchange: (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) f.text().then((t) => { ta.value = t; msg.textContent = '已讀入檔案，按「套用」'; }); } });
    const dlg = h('div', { class: 'overlay', style: 'position:fixed;inset:0;z-index:5' }, h('div', { class: 'dialog' },
      h('h2', {}, mode === 'export' ? '匯出設定' : '匯入設定'), h('p', { class: 'sub' }, mode === 'export' ? '複製這段 JSON 或下載成檔案保存；之後可用「匯入」貼回。' : '貼上先前匯出的 JSON（或選擇檔案），按「套用」。'), ta, ...(mode === 'import' ? [file] : []), msg,
      h('nav', {},
        ...(mode === 'export' ? [
          this.btn('複製', () => { ta.select(); try { navigator.clipboard.writeText(ta.value).then(() => { msg.textContent = '已複製'; }, () => { document.execCommand('copy'); msg.textContent = '已複製'; }); } catch { document.execCommand('copy'); msg.textContent = '已複製'; } }, 'primary'),
          this.btn('下載檔案', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([ta.value], { type: 'application/json' })); a.download = 'azure-requiem-settings.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); msg.textContent = '已下載 azure-requiem-settings.json'; }),
        ] : [
          this.btn('套用', () => {
            try {
              const o = JSON.parse(ta.value);
              if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('格式');
              const def: any = defaultSettings();
              // 只接受已知的設定項目，而且型別要和預設值相同（避免貼錯東西把設定弄壞）
              for (const k of Object.keys(def)) if (k in o && typeof o[k] === typeof def[k] && Array.isArray(o[k]) === Array.isArray(def[k])) (s as any)[k] = o[k];
              saveSettings(s); this.g.applySettings(); dlg.remove(); this.show('settings');
            } catch { msg.textContent = 'JSON 格式有誤'; msg.className = 'status err'; }
          }, 'primary'),
        ]),
        this.btn('關閉', () => dlg.remove(), 'ui-close'))));
    this.root.append(dlg);
    if (mode === 'export') ta.select();
  }
  /** 參數頁有自己的返回目標（第 42.6 版）：從設定頁進來就回設定頁，從暫停進來就回暫停，不再一律回標題 */
  private tBack = 'menu';
  private tSnap = '';
  private tRaw: string | null = null;      // 進來時的存檔（「還原預設」會刪掉存檔；按「離開」要放回去）
  /** 第 44.09 版（使用者指定）：第二關進行中從暫停選單打開參數頁、改了 ANZU 本體耐久，離開參數頁時關卡直接重新開始（新的耐久才會生效） */
  private tHullHp = 0;
  private tuningBack() {
    if (this.tBack === 'pause' && this.g.sim && this.g.sim.s2 && STINGRAY.part.hull.hp !== this.tHullHp) { this.tHullHp = STINGRAY.part.hull.hp; this.hide(); this.g.restart(); return; }
    const b = this.tBack; if (b === 'settings') this.show('settings'); else if (b === 'pause' || b === 'preflight' || b === 'cheats') this.show(b); else this.show('menu');
  }
  private goBack() { if (this.back === 'pause') this.show('pause'); else if (this.back === 'preflight') this.show('preflight'); else this.show('menu'); }

  // ================================================================= 參數調整
  private tSec = 'aircraft';
  private tItem: Record<string, string> = {};
  private tuningPage(): HTMLElement {
    const st = this.g.settings, secs = tuningSections(st), defs = TuningStore.defaults();
    const sec = secs.find((x) => x.id === this.tSec) || secs[0];
    const item = sec.items.find((x) => x.id === this.tItem[sec.id]) || sec.items[0];
    const status = h('span', { class: 'status', role: 'status' });
    const redraw = () => this.show('tuning');
    const applied = () => { saveSettings(st); this.g.applySettings(); this.g.onTuningApplied(); };
    const grid = h('div', { class: 'tgrid' }, ...item.fields.filter((f) => typeof getPath(item.obj, f.path) === 'number').map((f) => {
      const sc = f.scale || 1, cur = getPath(item.obj, f.path) as number;
      const def = defs[sec.id] && defs[sec.id][item.id] ? defs[sec.id][item.id][f.path] : cur;
      const show = (v: number) => String(+(v * sc).toFixed(sc === 1 ? 4 : 1));
      const lab = h('label', { class: 'field' + (Math.abs(cur - def) > 1e-9 ? ' changed' : '') }, `${f.label}　預設 ${show(def)}`);
      lab.append(h('input', { type: 'number', step: String(f.step || (sc === 1 ? 1 : 1)), value: show(cur), onchange: (e: Event) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (!isFinite(v)) return;
        setPath(item.obj, f.path, v / sc);        // 直接寫回遊戲資料，立即生效
        applied();
        lab.className = 'field' + (Math.abs(v / sc - def) > 1e-9 ? ' changed' : '');
        status.textContent = '已套用（尚未儲存）'; status.className = 'status';
      } }));
      return lab;
    }));
    const io = (mode: 'export' | 'import') => {
      const ta = h('textarea', { class: 'json', spellcheck: false, 'aria-label': '參數 JSON' }) as HTMLTextAreaElement;
      if (mode === 'export') ta.value = JSON.stringify(collectTuning(st), null, 1);
      const msg = h('span', { class: 'status', role: 'status' });
      const dlg = h('div', { class: 'overlay', style: 'position:fixed;inset:0;z-index:5' }, h('div', { class: 'dialog' },
        h('h2', {}, mode === 'export' ? '匯出參數' : '匯入參數'), h('p', { class: 'sub' }, mode === 'export' ? '複製這段 JSON 保存；之後可用「匯入」貼回。' : '貼上先前匯出的 JSON，按「套用」。'), ta, msg,
        h('nav', {},
          mode === 'export'
            ? this.btn('複製', () => { ta.select(); try { navigator.clipboard.writeText(ta.value).then(() => { msg.textContent = '已複製'; }, () => { document.execCommand('copy'); msg.textContent = '已複製'; }); } catch { document.execCommand('copy'); msg.textContent = '已複製'; } }, 'primary')
            : this.btn('套用', () => { try { applyTuning(st, JSON.parse(ta.value)); applied(); dlg.remove(); redraw(); } catch { msg.textContent = 'JSON 格式有誤'; msg.className = 'status err'; } }, 'primary'),
          this.btn('關閉', () => dlg.remove(), 'ui-close'))));
      this.root.append(dlg);
    };
    return h('div', { class: 'page' },
      h('header', {}, h('h2', {}, '參數調整', h('span', {}, '修改後立即生效；F2 可隨時開啟')), status,
        this.btn('儲存', () => { const ok = TuningStore.save(st); this.tSnap = JSON.stringify(collectTuning(st)); this.tRaw = TuningStore.raw(); saveSettings(st); status.textContent = ok ? '已儲存，下次開啟會自動套用' : '無法寫入瀏覽器儲存空間'; status.className = 'status' + (ok ? '' : ' err'); }, 'small'),
        this.btn('匯出', () => io('export'), 'small ghost'), this.btn('匯入', () => io('import'), 'small ghost'),
        this.btn('還原預設', () => { TuningStore.reset(st); applied(); redraw(); }, 'small ghost'),
        this.btn('離開（不套用）', () => { try { if (this.tSnap) { applyTuning(st, JSON.parse(this.tSnap)); TuningStore.setRaw(this.tRaw); applied(); } } catch { /* 忽略 */ } this.tuningBack(); }, 'small ghost'),
        this.btn('套用並返回', () => { applied(); this.tuningBack(); }, 'primary small', true)),
      h('div', { class: 'tabs', role: 'group', 'aria-label': '參數分類' }, ...secs.map((x) => h('button', { type: 'button', 'aria-pressed': String(x.id === sec.id), onclick: () => { this.tSec = x.id; this.g.click(); redraw(); } }, x.label))),
      h('section', { class: 'card' },
        sec.items.length > 1 ? h('label', { class: 'field', style: 'max-width:420px;margin-bottom:12px' }, '項目', h('select', { onchange: (e: Event) => { this.tItem[sec.id] = (e.target as HTMLSelectElement).value; redraw(); } }, ...sec.items.map((x) => opt(x.id, x.label, x.id === item.id)))) : h('h3', {}, item.label),
        sec.note ? h('p', { class: 'notes' }, sec.note) : null, grid));
  }

    // 自訂音效：以自己電腦裡的音檔取代內建音效（只存在這個瀏覽器，不會上傳）
  /** 自訂音效：以自己電腦裡的音檔取代內建音效（只存在這個瀏覽器，不會上傳）。第 45.67 版從參數調整的「音量」搬到設定頁的「聲音」 */
  private customSfxCard(): HTMLElement {
    return h('section', { class: 'ocard' }, h('h3', {}, '自訂音效檔', h('span', {}, '進階')),
      h('p', { class: 'onote' }, '可以用你自己電腦裡的音檔（mp3、wav、ogg）取代任何一個內建音效。檔案只存在這個瀏覽器，不會上傳。'),
      (() => {
        const res = h('div', { class: 'notes num', style: 'margin:8px 0' });
        const run = async (e: Event) => {
          const fs = Array.from((e.target as HTMLInputElement).files || []);
          if (!fs.length) return;
          this.g.audio.start(); res.textContent = '匯入中…';
          const r = await this.g.audio.importPack(fs);
          res.innerHTML = '';
          res.append(h('b', {}, `已對應 ${r.filter((x) => x.ok).length} 個音效（共選了 ${fs.length} 個檔案）`), h('br'));
          for (const x of r) res.append(`${x.ok ? '✓' : '✗'} ${x.label} ← ${x.file}`, h('br'));
          this.g.onTuningApplied();
        };
        const dir = h('input', { type: 'file', multiple: true, onchange: run }) as HTMLInputElement;
        dir.setAttribute('webkitdirectory', ''); dir.setAttribute('directory', '');
        return h('div', { style: 'margin-bottom:12px' },
          h('label', { class: 'field' }, '匯入整個音效資料夾（依檔名自動對應；對應不到的檔案會略過）', dir),
          h('label', { class: 'field', style: 'margin-top:6px' }, '或一次選取多個檔案', h('input', { type: 'file', multiple: true, accept: 'audio/*', onchange: run })), res);
      })(),
      h('details', { class: 'odet' }, h('summary', {}, '逐一替換內建音效'), h('table', { class: 'tbl' }, h('tbody', {}, ...this.g.audio.slots().map((sl) => {
        const stt = h('span', { class: 'num', style: sl.custom ? 'color:var(--signal)' : 'color:var(--muted)' }, sl.custom ? '自訂' : '內建');
        const fi = h('input', { type: 'file', accept: 'audio/*', style: 'max-width:210px', onchange: async (e: Event) => {
          const f = (e.target as HTMLInputElement).files && (e.target as HTMLInputElement).files![0]; if (!f) return;
          this.g.audio.start();
          const ok = await this.g.audio.setCustom(sl.id, await f.arrayBuffer());
          stt.textContent = ok ? '自訂' : '無法解碼'; stt.style.color = ok ? 'var(--signal)' : 'var(--hostile)';
        } });
        return h('tr', {}, h('td', {}, sl.label), h('td', {}, stt), h('td', {}, fi, ' ', this.btn('試聽', () => { this.g.audio.start(); this.g.audio.preview(sl.id); }, 'small'), ' ', this.btn('還原', async () => { await this.g.audio.setCustom(sl.id, null); stt.textContent = '內建'; stt.style.color = 'var(--muted)'; }, 'small ghost')));
      })))));
  }

  // ================================================================= 手把偵測與按鍵測試
  private padTest(): HTMLElement {
    const inp = this.g.input;
    const info = h('p', { class: 'notes' });
    const btns = h('div', { class: 'padgrid' });
    const axes = h('div', {});
    const combos = h('div', {});
    const frame = h('div', { class: 'notes num' });
    const hidInfo = h('p', { class: 'notes', style: 'color:var(--signal)' });
    const bound: Record<string, string[]> = {};
    for (const a of PAD_ACTIONS) { const b = inp.padBinding(a.id); const k = b.t + b.i; (bound[k] = bound[k] || []).push(a.label); }
    let builtFor = '';
    this.tickFn = () => {
      const gp = inp.pad();
      hidInfo.textContent = inp.haptics.diag(gp);
      if (!gp) {
        info.textContent = '未偵測到手把。請接上手把後按任一按鍵（瀏覽器需要一次按鍵才會回報手把）。';
        btns.innerHTML = ''; axes.innerHTML = ''; builtFor = '';
      } else {
        info.textContent = `${gp.id}｜mapping：${gp.mapping || '（非標準）'}｜按鍵 ${gp.buttons.length}｜軸 ${gp.axes.length}`;
        const sig = gp.id + gp.buttons.length + ':' + gp.axes.length;
        if (sig !== builtFor) {
          builtFor = sig; btns.innerHTML = ''; axes.innerHTML = '';
          gp.buttons.forEach((_, i) => btns.append(h('div', { class: 'pb' }, h('b', { class: 'num' }, `按鍵 ${i}`), (bound['b' + i] || ['—']).join('、'), h('i', {}))));
          gp.axes.forEach((_, i) => axes.append(h('div', { class: 'axis' }, h('span', { class: 'num' }, `軸 ${i}`), h('div', { class: 'bar' }, h('i', {})), h('span', { class: 'num' }, '0.00'))));
        }
        gp.buttons.forEach((b, i) => {
          const el = btns.children[i] as HTMLElement; if (!el) return;
          const v = b.value > 0 ? b.value : b.pressed ? 1 : 0;
          el.classList.toggle('on', v > 0.5);
          (el.lastElementChild as HTMLElement).style.transform = `scaleX(${v})`;
        });
        gp.axes.forEach((v, i) => {
          const el = axes.children[i] as HTMLElement; if (!el) return;
          const bar = el.children[1].firstElementChild as HTMLElement;
          bar.style.left = v >= 0 ? '50%' : `${50 + v * 50}%`; bar.style.width = `${Math.abs(v) * 50}%`;
          el.children[2].textContent = v.toFixed(2);
        });
      }
      const f = inp.frame, c = inp.combos;
      combos.innerHTML = '';
      const cb = (on: boolean, t: string) => combos.append(h('span', { class: 'combo' + (on ? ' on' : '') }, t));
      cb(c.highG, 'L2 + R2　High-G'); cb(c.autoLevel, 'L1 + R1　自動回正'); cb(c.flare, 'L3 + R3　熱焰彈');
      cb(f.yaw !== 0, '單獨 L1／R1　偏航'); cb(f.trackHeld, '長按 △　追蹤視角'); cb(f.throttle >= 1, 'R2 全壓　後燃器');
      frame.textContent = `解析後的輸入　俯仰 ${f.pitch.toFixed(2)}　滾轉 ${f.roll.toFixed(2)}　偏航 ${f.yaw.toFixed(0)}　加速 ${f.throttle.toFixed(2)}　減速 ${f.brake.toFixed(2)}　觀察 ${f.lookX.toFixed(2)}, ${f.lookY.toFixed(2)}`;
    };
    return h('div', { class: 'page' },
      h('header', {}, h('h2', {}, '手把偵測與按鍵測試'),
        this.btn('測試震動', () => {
          // 依序：後燃器 → High-G → 被機砲命中 → 被飛彈命中
          const C = COMMON, hp = inp.haptics;
          hp.pulse(C.rumbleAB, C.rumbleAB * 0.3, 700);
          setTimeout(() => hp.pulse(C.rumbleHG, C.rumbleHG * 0.75, 700), 1000);
          setTimeout(() => hp.pulse(C.rumbleGunHit, C.rumbleGunHit, 170), 2000);
          setTimeout(() => hp.pulse(C.rumbleMslHit, C.rumbleMslHit, 550, true), 2800);
        }, 'small'),
        this.btn('連接 DualSense', async () => { hidInfo.textContent = await inp.haptics.connect(); }, 'small'),
        this.btn('測試扳機阻力', () => inp.haptics.testTriggers(trigWall(COMMON.trigWall, COMMON.trigWallL), trigWall(COMMON.trigWall, COMMON.trigWallR), 8000), 'small'),
        this.btn('按鍵配置', () => { this.optTab = 'keys'; this.show('settings'); }, 'small'),
        this.btn('返回', () => this.show('settings'), 'primary small', true)),
      h('div', { class: 'cols' },
        h('section', { class: 'card' }, h('h3', {}, '裝置'), info, h('h3', {}, '震動與自適應扳機'), hidInfo,
          h('p', { class: 'notes' }, '逐一按下手把按鍵，亮起的格子就是瀏覽器回報的索引；格子下方是目前綁定到該索引的功能。若索引與預期不同，到「按鍵對應設定」重新綁定。'),
          h('h3', {}, '組合鍵與優先權'), combos, frame),
        h('section', { class: 'card' }, h('h3', {}, '按鍵'), btns),
        h('section', { class: 'card' }, h('h3', {}, '類比軸'), axes),
      ));
  }

  /** 接了 DualSense、瀏覽器也支援，但還沒有取得控制震動與扳機的授權 */
  private needHid() { const i = this.g.input, hp = i.haptics; return hp.hidSupported && !hp.connected && i.padConnected && /dualsense|054c|wireless controller/i.test(i.padId); }

  // ================================================================= 暫停
  /** 暫停選單（第 41.17 版精簡）：設定、按鍵、參數、手把測試、DualSense 連接都收進「設定」 */
  /**
   * 第 42 版：第二關的補給（飛出戰場時）。彈藥、機砲、熱焰彈、耐久全部補滿；可以順便換兩個特殊兵裝。
   * 三顆按鈕由上到下：SP1、SP2（按下去開兵裝清單，第 44.24 版）、返回戰場。↑↓ 選、Enter／× 確定、Esc／○ 直接返回戰場。
   */
  private resupplyPage() {
    const sel = this.g.resupplySel as { sp1: string | null; sp2: string | null; allowed: string[] };
    const lab = (id: string | null) => (id ? WEAPONS[id].label : '— 不掛載');
    const opts = (other: string | null) => [...sel.allowed.filter((x) => x !== other), null] as (string | null)[];
    // 第 44.24 版：按下去開兵裝清單直接選（原本按一下換下一種）
    const mk = (slot: 'sp1' | 'sp2') => {
      const b = this.btn('', () => {
        if (pickerBusy()) return;
        openWeaponPicker({ host: this.root, title: `${slot.toUpperCase()} 特殊兵裝`, items: weaponPickItems(opts(slot === 'sp1' ? sel.sp2 : sel.sp1)), current: sel[slot], click: () => this.g.click(),
          onPick: (id) => { sel[slot] = id; b.textContent = `${slot.toUpperCase()} 特殊兵裝：${lab(sel[slot])}　☰`; this.setPadFocus(b); },
          onClose: () => this.setPadFocus(b) });
      });
      b.textContent = `${slot.toUpperCase()} 特殊兵裝：${lab(sel[slot])}　☰`;
      return b;
    };
    const btns = [mk('sp1'), mk('sp2'), this.btn('補給完成，返回戰場', () => this.g.resupplyDone(), 'primary', true)];
    // 鍵盤：↑↓ 選、Enter／空白鍵 確定、Esc 直接返回戰場（手把由共用的 padNav／padBack 處理）
    const onKey = (e: KeyboardEvent) => {
      if (this.current !== 'resupply' || pickerBusy()) return;
      const i = btns.indexOf(document.activeElement as any);
      if (e.code === 'ArrowDown' || e.code === 'KeyS') { e.preventDefault(); this.setPadFocus(btns[Math.min(btns.length - 1, i + 1)]); this.g.click(); }
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') { e.preventDefault(); this.setPadFocus(btns[Math.max(0, i < 0 ? btns.length - 1 : i - 1)]); this.g.click(); }
      else if (e.code === 'Escape') { e.preventDefault(); this.g.resupplyDone(); }
      else if ((e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') && i < 0) { e.preventDefault(); btns[2].click(); }
    };
    window.addEventListener('keydown', onKey);
    this.disposers.push(() => window.removeEventListener('keydown', onKey));
    return h('div', { class: 'overlay' }, h('div', { class: 'dialog narrow' },
      h('h2', {}, '補給｜RESUPPLY'),
      h('p', { class: 'sub' }, '已離開戰場。彈藥、機砲、熱焰彈、機體耐久全部補滿，可以更換特殊兵裝。補給不花時間：回到戰場時，ANZU 與所有單位都在離開時的位置。'),
      h('nav', {}, ...btns)));
  }
  private atmospherePanel() {
    const air = this.g.atmosphere;
    const labels = WEATHERS as Record<WeatherId, string>;      // 第 44.58 版：天氣名稱和編成畫面共用同一份（原本這裡另外寫了一份：晴天／暮色／暴風雨）
    // 第 44.11 版（使用者指定）：目標時刻可以直接打幾點幾分（原本只能選整點）
    const hhmm = (x: number) => { const m = Math.round((((x % 24) + 24) % 24) * 60) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    // 第 44.15 版（使用者指定）：改成 24 小時制的文字欄位（type=time 會依系統顯示上午／下午）
    const hour = h('input', { type: 'text', inputmode: 'numeric', maxlength: 5, size: 5, placeholder: '14:30', value: hhmm(air.hour), 'aria-label': '目標時刻（24 小時制，時:分）' }) as HTMLInputElement;
    const readHour = () => { const raw = hour.value.trim(), t = /^\d{3}$/.test(raw) ? '0' + raw : raw; const m = /^(\d{1,2})\s*[:：]?\s*(\d{0,2})$/.exec(t); return m ? Math.min(23, +m[1]) + Math.min(59, +(m[2] || 0)) / 60 : air.hour; };      // 「9:05」「0905」「21」都可以
    hour.addEventListener('keydown', (e) => e.stopPropagation());
    const weather = h('select', { 'aria-label': '目標天氣' }, ...WEATHER_TYPES.map(id =>
      h('option', { value: id, selected: id === air.weather }, labels[id])));
    const hourSpeed = h('select', { 'aria-label': '日夜速度' }, ...HOUR_SPEEDS.map(value =>
      h('option', { value, selected: value === air.secondsPerHour }, `每 ${value} 秒一小時`)));
    const autoTime = h('input', { type: 'checkbox', checked: air.autoHour });
    const autoWeather = h('input', { type: 'checkbox', checked: air.autoWeather });
    const start = (random: boolean) => {
      air.secondsPerHour = Number(hourSpeed.value);
      air.autoHour = autoTime.checked;
      air.autoWeather = autoWeather.checked;
      const targetHour = readHour();
      if (Math.abs(targetHour - air.hour) > 1e-6 || (!air.autoHour && air.solarMix === 0)) air.setHour(targetHour);
      if (random) air.randomWeather(); else air.setWeather(weather.value as WeatherId);
      this.g.resume();
    };
    return h('section', { id: 'pause-atmosphere', class: 'pause-atmosphere', 'aria-label': '日夜與天氣測試' },
      h('h3', {}, '日夜與天氣測試'),
      h('p', { class: 'sub' }, air.changingWeather ? '目前正在換天氣。下一次切換會等這次完成。' : '回到飛行後開始。日夜依所選速度推進，天氣轉場為 30 秒。'),
      h('div', { class: 'pause-atmosphere-controls' },
        h('label', {}, '目標時刻（24 小時制）', hour), h('label', {}, '目標天氣', weather),
        h('label', {}, '日夜速度', hourSpeed),
        h('label', {}, autoTime, '自動推進日夜'),
        h('label', {}, autoWeather, '定期隨機換天氣')),
      h('nav', { class: 'pause-grid' },
        this.btn('套用並繼續飛行', () => start(false), 'primary'),
        this.btn('隨機換天氣並繼續', () => start(true))));
  }

  private nukeTestKm = 20;      // 第 43.06 版（使用者指定）：預設 20 公里
  private pause() {
    const fc = !!this.g.cheats.freeCam;
    const fullscreenStatus = h('p', { class: 'status', role: 'status' });
    // 第 41.45 版：打靶場裡的暫停選單
    if (this.g.inRange) return this.pauseLayout('打靶場', [
        this.btn('返回戰鬥', () => this.g.leaveRange(true), 'ap-item', true),
        this.btn('繼續打靶', () => this.g.resume(), 'ap-item'),
        this.btn('設定', () => this.show('settings', 'pause'), 'ap-item'),
        this.btn('結束任務', () => this.g.toMenu(), 'ap-item ap-exit')],
      [this.btn('除錯面板', () => this.g.openDebugPanel(), 'ap-tool'), this.fullscreenButton(fullscreenStatus, 'ap-tool')], [fullscreenStatus]);
    const gpu = this.g;
    // 第 43.91 版（使用者指定）：完整效能錄製（CPU 各段、GPU 各 pass、數量、記憶體、長任務）取代原本只有 GPU 的錄製
    const gpuStatus = h('p', { class: 'status', role: 'status' }, PERF.status + (gpu.gpuCapture.supported ? '' : '（此瀏覽器沒有 GPU 計時，只錄 CPU）'));
    const gpuToggle = this.btn(PERF.on ? '停止效能錄製' : '開始效能錄製（回到遊戲後開始錄）', () => {
      if (PERF.on) { gpu.stopPerf(); this.show('pause'); }
      else { gpu.startPerf(); gpu.resume(); }
    });
    const gpuExport = this.btn('匯出效能錄製 JSON', () => {
      void gpu.exportPerf().then(() => this.show('pause'));
    });
    gpuExport.disabled = !PERF.frames.length;
    const panel = this.atmospherePanel();
    panel.hidden = true;
    const test = this.btn('日夜與天氣測試', () => {
      panel.hidden = !panel.hidden;
      test.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) this.setPadFocus(panel.querySelector('select')!);
    });
    test.setAttribute('aria-expanded', 'false');
    test.setAttribute('aria-controls', panel.id);
    // 第 45.06 版（使用者：要改善美術，不是換配色）：暫停畫面重新設計——左邊是主要選項（大字、選中時是和標題畫面同一種斜切的藍色光帶），
    //   右邊是測試與除錯工具（小按鈕，不搶主選單的注意力）；背景是半透明模糊的戰場
    const nuke = h('label', { class: 'ap-field' }, h('span', {}, '核爆距離 km'), h('input', {
      type: 'number', min: 1, max: 60, step: 1, value: this.nukeTestKm,
      oninput: (e: Event) => { this.nukeTestKm = Math.max(1, Math.min(60, Number((e.target as HTMLInputElement).value) || 20)); },
    }));
    const T = (label: string, fn: () => void) => this.btn(label, fn, 'ap-tool');
    gpuToggle.className = 'btn ap-tool'; gpuExport.className = 'btn ap-tool'; test.className = 'btn ap-tool';
    const salvage = this.g.sim && this.g.sim.player.weapons.slots.some((sl) => sl.def.id === 'SALVAGE') ? [(() => {      // 第 44.19 版：拾遺（SALVAGE）的補給偏好
      const names: Record<string, string> = { missile: '普通飛彈', gun: '機砲', repair: '少量修復', special: '特殊兵裝 +1' }, order = ['missile', 'gun', 'repair', 'special'] as const;
      const b = T('拾遺補給：' + names[SpecialWeapons.salvagePref], () => { const i = (order.indexOf(SpecialWeapons.salvagePref) + 1) % order.length; SpecialWeapons.salvagePref = order[i]; try { localStorage.setItem('azr.salvagePref', order[i]); } catch { /* 無法儲存 */ } b.textContent = '拾遺補給：' + names[order[i]]; });
      return b;
    })()] : [];
    return this.pauseLayout('', [
        this.btn('繼續戰鬥', () => this.g.resume(), 'ap-item', true),
        this.btn('重新開始', () => this.g.restart(), 'ap-item'),
        this.btn('返回編成', () => this.g.toPreflight(), 'ap-item'),
        this.btn('設定', () => this.show('settings', 'pause'), 'ap-item'),
        this.btn('結束任務', () => this.g.toMenu(), 'ap-item ap-exit')],
      [
        T(this.g.demo ? '自動飛行：開啟中' : '自動飛行（AI 代飛）', () => { this.g.setDemo(!this.g.demo); this.g.resume(); }),
        T(fc ? '結束空拍機模式' : '空拍機模式', () => { this.g.cheats.freeCam = !fc; this.g.applyCheats(); this.g.resume(); }),
        T('打靶場', () => this.g.enterRange()),
        T(this.g.cheats.freezePlayer ? '解除定住飛機' : '定住飛機', () => { this.g.cheats.freezePlayer = !this.g.cheats.freezePlayer; this.g.applyCheats(); this.g.resume(); }),
        T('作弊功能', () => this.show('cheats')),
        T('除錯面板', () => this.g.openDebugPanel()),
        T('核爆演出測試', () => this.g.nukeTest(this.nukeTestKm)), nuke,
        test,
        T('體積雲診斷（開／關）', () => this.g.toggleCloudDiag()),
        T('雲的光線（F8）', () => { this.g.cloudLight.setVisible(true); this.g.resume(); }),
        T('雲的效能（F9）', () => { this.g.cloudPerf.setVisible(true); this.g.resume(); }),
        gpuToggle, gpuExport,
        ...salvage,
        this.fullscreenButton(fullscreenStatus, 'ap-tool'),
      ], [fullscreenStatus, gpuStatus, panel]);
  }
  /** 第 45.06 版：暫停畫面的版面（左：標題、任務資訊、主要選項；右：工具） */
  private pauseLayout(sub: string, main: HTMLElement[], tools: HTMLElement[], extra: (HTMLElement | null)[]) {
    const sim = this.g.sim, st = this.g.roster.settings as any;
    const t = sim ? sim.time : 0, mm = Math.floor(t / 60), ss = Math.floor(t % 60), p2 = (n: number) => String(n).padStart(2, '0');
    const op = (MISSIONS[missionKey(st)] || MISSIONS.D01).op;
    return h('div', { class: 'overlay acpause' },
      h('div', { class: 'ap-root' },
        h('aside', { class: 'ap-left' },
          h('div', { class: 'ap-kicker' }, sub ? 'PAUSED · ' + sub : 'MISSION PAUSED'),
          h('h1', { class: 'ap-title' }, 'PAUSE'),
          h('div', { class: 'ap-op' }, op),
          h('div', { class: 'ap-meta' }, h('span', {}, h('small', {}, 'TIME'), `${p2(mm)}:${p2(ss)}`), h('span', {}, h('small', {}, 'SCORE'), String(sim ? sim.score : 0))),
          h('nav', { class: 'ap-menu' }, ...main),
          h('div', { class: 'ap-hint' }, '↑↓ 選擇　Enter／× 確定　Esc／○ 返回戰鬥')),
        h('section', { class: 'ap-tools' },
          h('h3', {}, 'TEST ', h('span', {}, '& DEBUG')),
          h('div', { class: 'ap-toolgrid' }, ...tools),
          ...extra.filter(Boolean) as HTMLElement[]),
        h('div', { class: 'ap-ver' }, `AZURE REQUIEM  v${VERSION}`)));
  }

  // ================================================================= 作弊功能（暫停選單，第 41.9 版）
  private cheatsPage() {
    const c = this.g.cheats, apply = () => this.g.applyCheats();
    const tog = (key: keyof Cheats, label: string, note = '') => {
      const cb = h('input', { type: 'checkbox', checked: !!c[key], onchange: (e: Event) => { (c as any)[key] = (e.target as HTMLInputElement).checked; apply(); } });
      return h('label', { style: 'display:flex;align-items:center;gap:10px;padding:7px 4px;border-bottom:1px solid var(--line);cursor:pointer' }, cb, h('span', {}, label), note ? h('span', { style: 'margin-left:auto;color:var(--muted);font-size:13px' }, note) : null);
    };
    const mul = (key: keyof Cheats, label: string, min: number, max: number, step: number) => {
      const val = h('b', { style: 'min-width:54px;text-align:right' }, '×' + Number(c[key]).toFixed(2));
      const r = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(c[key]), style: 'flex:1;accent-color:var(--signal)',
        oninput: (e: Event) => { (c as any)[key] = Number((e.target as HTMLInputElement).value); val.textContent = '×' + Number(c[key]).toFixed(2); apply(); } });
      return h('div', { style: 'display:flex;align-items:center;gap:12px;padding:8px 4px;border-bottom:1px solid var(--line)' }, h('span', { style: 'min-width:220px' }, label), r, val);
    };
    return h('div', { class: 'overlay' }, h('div', { class: 'dialog', style: 'max-width:640px;width:min(640px,94vw)' },
      h('h2', {}, '作弊功能'),
      h('p', { class: 'sub' }, '只影響玩家（凍結選項除外）；換任務、再戰都會保留，直到關掉為止。'),
      h('div', {},
        tog('noDamage', '不損傷', '飛彈、機砲、撞地都不扣耐久'),
        tog('noMslCooldown', '飛彈沒有冷卻時間'),
        tog('infMissiles', '飛彈無限', '標準飛彈與特殊兵裝'),
        tog('infFlares', 'Flare 無限'),
        tog('noFlareCooldown', 'Flare 沒有冷卻時間'),
        tog('autoGun', '接近時機砲自動開火', '準星壓在目標上、進入射程'),
        mul('lockMul', '飛彈鎖定距離倍率', 1, 5, 0.25),
        mul('mslSpeedMul', '飛彈飛行速度倍率', 0.5, 4, 0.25),
        mul('maneuverMul', '玩家機體機動倍率（俯仰、滾轉、偏航）', 0.5, 3, 0.1),
        mul('speedMul', '玩家機體速度倍率（極速、推力）', 0.5, 3, 0.1),
        tog('freezeEnemies', '停止所有敵機行動', '凍結在空中'),
        tog('freezeAll', '停止所有物件', '飛機、飛彈、機砲彈、艦艇都停住，只有你能動'),
        tog('freezePlayer', '定住自己的飛機', '位置與姿態都不動；出擊時自動解除')),
      h('nav', {},
        this.btn('返回暫停選單', () => this.show('pause'), 'primary', true),
        // 第 41.17 版：一鍵打開所有和戰鬥有關的輔助（不含凍結敵機、凍結物件與機體性能倍率）
        this.btn('戰鬥輔助全開', () => { Object.assign(c, { noDamage: true, noMslCooldown: true, infMissiles: true, infFlares: true, noFlareCooldown: true, autoGun: true, lockMul: Math.max(c.lockMul, 2), mslSpeedMul: Math.max(c.mslSpeedMul, 1.5) }); apply(); this.show('cheats'); }),
        this.btn('全部關閉', () => { Object.assign(c, { noDamage: false, noMslCooldown: false, infMissiles: false, infFlares: false, noFlareCooldown: false, autoGun: false, lockMul: 1, mslSpeedMul: 1, maneuverMul: 1, speedMul: 1, freezeEnemies: false, freezeAll: false, freezePlayer: false }); apply(); this.show('cheats'); }, 'ghost'))));
  }

  // ================================================================= 結算（第 41.9 版：戰果報告與戰鬥記錄重播）
  private result() {
    const sim = this.g.sim!;
    const story = (sim.story as any).story, S = (sim.story as any).S || {};
    const name = sim.freeFlight ? 'FREE FLIGHT' : story ? `MISSION ${String(S.name || 'D01 FIRST CONTACT')}` : 'FREE MISSION';
    const nav = h('div', { style: 'display:flex;flex-direction:column;gap:8px' },
      this.btn('以相同編隊再戰', () => this.g.restart(), 'primary', true),
      this.btn('返回編成', () => this.g.toPreflight()),
      this.btn('主選單', () => this.g.toMenu(), 'ghost'));
    const d = new Debrief(sim, name, nav);
    (window as any).__debrief = d;      // 除錯／測試用
    this.tickFn = (dt) => d.tick(dt);
    this.disposers.push(() => d.dispose());
    return d.root;
  }
}
