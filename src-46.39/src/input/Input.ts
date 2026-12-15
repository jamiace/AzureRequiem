import { STALL } from '../core/StallWatch';
import { Settings } from '../core/settings';
import { approach, clamp } from '../core/math';
import { COMMON } from '../data/common';
import { Haptics } from './Haptics';

/** 手把綁定：按鍵 {t:'b', i} 或軸 {t:'a', i, s:方向, full:是否為 -1~1 的扳機軸} */
export interface PadBinding { t: 'b' | 'a'; i: number; s?: number; full?: boolean }
export interface ActionDef { id: string; label: string; ps: string; kind: 'axis' | 'analog' | 'button'; pad: PadBinding }

/** DualSense 標準映射的預設綁定。不同瀏覽器／作業系統索引可能不同，可在設定頁重新綁定。 */
export const PAD_ACTIONS: ActionDef[] = [
  { id: 'pitchAxis', label: '俯仰', ps: '左搖桿 上下', kind: 'axis', pad: { t: 'a', i: 1, s: 1 } },
  { id: 'rollAxis', label: '滾轉', ps: '左搖桿 左右', kind: 'axis', pad: { t: 'a', i: 0, s: 1 } },
  { id: 'lookX', label: '觀察 左右', ps: '右搖桿 左右', kind: 'axis', pad: { t: 'a', i: 2, s: 1 } },
  { id: 'lookY', label: '觀察 上下', ps: '右搖桿 上下', kind: 'axis', pad: { t: 'a', i: 3, s: 1 } },
  { id: 'throttle', label: '加速／後燃器', ps: 'R2', kind: 'analog', pad: { t: 'b', i: 7 } },
  { id: 'brake', label: '減速／空氣煞車', ps: 'L2', kind: 'analog', pad: { t: 'b', i: 6 } },
  { id: 'yawL', label: '左偏航', ps: 'L1', kind: 'button', pad: { t: 'b', i: 4 } },
  { id: 'yawR', label: '右偏航', ps: 'R1', kind: 'button', pad: { t: 'b', i: 5 } },
  { id: 'target', label: '切換目標／長按追蹤', ps: '△', kind: 'button', pad: { t: 'b', i: 3 } },
  { id: 'weapon', label: '切換兵裝', ps: '□', kind: 'button', pad: { t: 'b', i: 2 } },
  { id: 'gun', label: '機砲', ps: '×', kind: 'button', pad: { t: 'b', i: 0 } },
  { id: 'fire', label: '發射選定武器', ps: '○', kind: 'button', pad: { t: 'b', i: 1 } },
  { id: 'radar', label: '雷達距離切換', ps: '觸控板按下', kind: 'button', pad: { t: 'b', i: 17 } },
  { id: 'radarAlt', label: '雷達距離切換（替代鍵）', ps: 'Create', kind: 'button', pad: { t: 'b', i: 8 } },
  { id: 'view', label: '視角切換', ps: 'R3', kind: 'button', pad: { t: 'b', i: 11 } },
  { id: 'l3', label: '熱焰彈（與 R3 同按）', ps: 'L3', kind: 'button', pad: { t: 'b', i: 10 } },
  { id: 'dUp', label: '僚機：集中攻擊', ps: '方向鍵 ↑', kind: 'button', pad: { t: 'b', i: 12 } },
  { id: 'dDown', label: '僚機：掩護玩家', ps: '方向鍵 ↓', kind: 'button', pad: { t: 'b', i: 13 } },
  { id: 'dLeft', label: '僚機：分散交戰', ps: '方向鍵 ←', kind: 'button', pad: { t: 'b', i: 14 } },
  { id: 'dRight', label: '僚機：特殊兵裝開關', ps: '方向鍵 →', kind: 'button', pad: { t: 'b', i: 15 } },
  { id: 'pause', label: '暫停／設定', ps: 'Options', kind: 'button', pad: { t: 'b', i: 9 } },
];

export const KEY_ACTIONS: { id: string; label: string; key: string }[] = [
  { id: 'pitchUp', label: '抬頭（拉桿）', key: 'KeyS' },
  { id: 'pitchDown', label: '低頭（推桿）', key: 'KeyW' },
  { id: 'rollL', label: '左滾', key: 'KeyA' },
  { id: 'rollR', label: '右滾', key: 'KeyD' },
  { id: 'yawL', label: '左偏航', key: 'KeyQ' },
  { id: 'yawR', label: '右偏航', key: 'KeyE' },
  { id: 'throttle', label: '加速（按住即後燃器）', key: 'ShiftLeft' },
  { id: 'brake', label: '減速／空氣煞車', key: 'KeyX' },
  { id: 'highG', label: 'High-G（或同時按 加速+減速）', key: 'KeyC' },
  { id: 'autoLevel', label: '自動回正（或同時按 Q+E）', key: 'KeyH' },
  { id: 'gun', label: '機砲', key: 'Space' },
  { id: 'fire', label: '發射選定武器', key: 'KeyF' },
  { id: 'weapon', label: '切換兵裝', key: 'KeyR' },
  { id: 'target', label: '切換目標／長按追蹤', key: 'KeyT' },
  { id: 'flare', label: '熱焰彈', key: 'KeyG' },
  { id: 'radar', label: '雷達距離切換', key: 'KeyM' },
  { id: 'view', label: '視角切換', key: 'KeyV' },
  { id: 'lookL', label: '觀察 左', key: 'ArrowLeft' },
  { id: 'lookR', label: '觀察 右', key: 'ArrowRight' },
  { id: 'lookU', label: '觀察 上', key: 'ArrowUp' },
  { id: 'lookD', label: '觀察 下', key: 'ArrowDown' },
  { id: 'dUp', label: '僚機：集中攻擊', key: 'Digit1' },
  { id: 'dDown', label: '僚機：掩護玩家', key: 'Digit2' },
  { id: 'dLeft', label: '僚機：分散交戰', key: 'Digit3' },
  { id: 'dRight', label: '僚機：特殊兵裝開關', key: 'Digit4' },
  { id: 'pause', label: '暫停／設定', key: 'Escape' },
  { id: 'debug', label: '除錯面板', key: 'Backquote' },
];

export const keyName = (code: string) => code.replace(/^Key/, '').replace(/^Digit/, '').replace('ShiftLeft', '左 Shift').replace('ShiftRight', '右 Shift')
  .replace('ArrowLeft', '←').replace('ArrowRight', '→').replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace('Backquote', '`').replace('Escape', 'Esc').replace('Space', '空白鍵');
export const padBindingName = (b: PadBinding) => b.t === 'b' ? `按鍵 ${b.i}` : `軸 ${b.i}${b.full ? '（扳機）' : b.s === -1 ? '（反向）' : ''}`;

/** 一幀的玩家輸入（已處理死區、組合鍵優先權與時間窗） */
export interface InputFrame {
  pitch: number; roll: number; yaw: number; throttle: number; brake: number;
  highG: boolean; autoLevel: boolean; psm: boolean;
  lookX: number; lookY: number;
  gun: boolean; fire: boolean; fireHeld: boolean; weaponNext: boolean; targetNext: boolean; trackHeld: boolean;
  radarNext: boolean; viewNext: boolean; flare: boolean;
  dUp: boolean; dDown: boolean; dLeft: boolean; dRight: boolean;
  pause: boolean; debug: boolean;
}
const emptyFrame = (): InputFrame => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: 0, highG: false, autoLevel: false, psm: false, lookX: 0, lookY: 0,
  gun: false, fire: false, fireHeld: false, weaponNext: false, targetNext: false, trackHeld: false, radarNext: false, viewNext: false, flare: false,
  dUp: false, dDown: false, dLeft: false, dRight: false, pause: false, debug: false });

const COMBO_WINDOW = 0.16;   // 組合鍵時間窗（秒）
const LONG_PRESS = 0.35;

export class InputManager {
  frame: InputFrame = emptyFrame();
  keys = new Set<string>();
  private keyPressed = new Set<string>();
  padIndex = -1;
  padId = '';
  padConnected = false;
  onPadChange: ((connected: boolean, id: string) => void) | null = null;
  private padLostAt = -1;
  /** 目前生效的組合鍵（手把測試頁顯示用） */
  combos = { highG: false, autoLevel: false, flare: false };
  private prev: Record<string, boolean> = {};
  private held: Record<string, number> = {};
  private r3Pending = -1; private stickLatch = false;
  private targetTime = -1; private targetLong = false;
  private highGPrev = false; private highGTime = 9;
  private kb = { pitch: 0, roll: 0, lookX: 0, lookY: 0, thr: 0, brk: 0 };
  private mouse = { down: false, sx: 0, sy: 0, bx: 0, by: 0, x: 0, y: 0 };
  private capture: { cb: (b: PadBinding | null) => void; base: { b: number[]; a: number[] } | null; t: number } | null = null;
  private padMute = false;   // 重新綁定後，等所有按鍵放開才恢復讀取
  preventKeys = false;

  constructor(public settings: Settings) {
    window.addEventListener('keydown', (e) => {
      if (this.preventKeys && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      if (!e.repeat) { this.keys.add(e.code); this.keyPressed.add(e.code); }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.down = false; });
    // 滑鼠左鍵拖曳 = 轉動鏡頭（第 41.2 版）：在遊戲畫面上按住左鍵拖曳，放開後鏡頭回正（和右搖桿的自由觀察相同）。
    // 只認畫面本身（canvas）上的按下，選單與對話框上的點擊不算。拖曳約三分之一個畫面寬 = 轉到底。
    window.addEventListener('mousedown', (e) => {
      const el = e.target as HTMLElement | null;
      if (e.button !== 0 || !el || el.tagName !== 'CANVAS') return;
      this.mouse.down = true; this.mouse.sx = e.clientX; this.mouse.sy = e.clientY; this.mouse.bx = this.mouse.x; this.mouse.by = this.mouse.y;
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.mouse.down) return;
      if (!(e.buttons & 1)) { this.mouse.down = false; return; }
      const w = Math.max(320, window.innerWidth), hh = Math.max(240, window.innerHeight);
      this.mouse.x = Math.max(-1, Math.min(1, this.mouse.bx + (e.clientX - this.mouse.sx) / (w * 0.33)));
      this.mouse.y = Math.max(-1, Math.min(1, this.mouse.by + (e.clientY - this.mouse.sy) / (hh * 0.4)));
    });
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.down = false; });
    window.addEventListener('gamepadconnected', () => this.findPad());
    window.addEventListener('gamepaddisconnected', () => this.findPad());
  }

  // ---------------------------------------------------------------- 綁定
  padBinding(id: string): PadBinding {
    return this.settings.gamepadBindings[id] || PAD_ACTIONS.find((a) => a.id === id)!.pad;
  }
  keyBinding(id: string): string {
    return this.settings.keyBindings[id] || KEY_ACTIONS.find((a) => a.id === id)!.key;
  }
  /** 按住中，或在這一幀內被快速點按過（避免低幀率時漏掉短按） */
  /** 第 41.31 版：手機觸控：虛擬搖桿（-1～1；y 往下為正）與虛擬按鈕（等同按住該功能的鍵盤鍵） */
  touch = { x: 0, y: 0, lookX: 0, lookY: 0 };
  setVirtual(id: string, on: boolean) {
    const c = this.keyBinding(id);
    if (on) { if (!this.keys.has(c)) this.keyPressed.add(c); this.keys.add(c); } else this.keys.delete(c);
  }
  private key(id: string) {
    const c = this.keyBinding(id);
    return this.keys.has(c) || this.keyPressed.has(c) || (id === 'throttle' && this.keys.has('ShiftRight')) || (id === 'pause' && (this.keys.has('KeyP') || this.keyPressed.has('KeyP')));
  }
  private keyDown(id: string) { return this.keyPressed.has(this.keyBinding(id)) || (id === 'pause' && this.keyPressed.has('KeyP')); }

  /** 等待使用者按下任一手把按鍵或推動任一軸，用於重新綁定 */
  capturePad(cb: (b: PadBinding | null) => void) { this.capture = { cb, base: null, t: 0 }; }
  get capturing() { return !!this.capture; }
  cancelCapture() { if (this.capture) { this.capture.cb(null); this.capture = null; } }

  /** 選單用：這支手把有沒有「按下」任何按鍵（按鍵要先被看到放開過才算；一直卡在按下的按鍵不算） */
  private btnArm = new Map<string, boolean>();
  menuAnyButton(gp: Gamepad | null | undefined): boolean {
    if (!gp) return false;
    let any = false;
    for (let i = 0; i < gp.buttons.length; i++) {
      const b = gp.buttons[i], on = !!b && b.pressed, k = gp.index + '|' + gp.id + '|' + i;
      if (!on) this.btnArm.set(k, true); else if (this.btnArm.get(k)) any = true;
    }
    return any;
  }
  /** 選單用：要讀的手把清單。已用 WebHID 接管 DualSense 時只讀它（Gamepad API 那一份會停止更新、軸值凍結在當下）；否則每支手把各一次 */
  menuPads(): Gamepad[] {
    if (this.haptics && this.haptics.hidPadLive) return [this.haptics.hidPad as unknown as Gamepad];
    const out: Gamepad[] = [], seen = new Set<number>();
    for (const p of this.getPads()) { if (!p || !p.connected || seen.has(p.index)) continue; seen.add(p.index); out.push(p); }
    return out;
  }
  // ---------------------------------------------------------------- 手把
  /**
   * 第 42 版：選單用的方向（'up'／'down'／'left'／'right'／''）。
   * 有些裝置會被瀏覽器當成手把，但它的軸平常就停在 ±1（油門桿、方向盤踏板、非標準對應的手把、部分手機上的感應器）。
   * 原本選單直接讀「軸 1 > 0.6」→ 一直往下選。現在每一個軸、每一顆方向鍵都要先被看到「回到中間／放開」過才算數；
   * 而且同一個軸的同一個方向連續維持超過 12 秒就當成卡住，要再回到中間一次才重新生效。
   */
  private navArm = new Map<string, { ok: boolean; t: number }>();
  menuDir(gp: Gamepad | null | undefined, dt: number): '' | 'up' | 'down' | 'left' | 'right' {
    if (!gp) return '';
    const read = (key: string, on: boolean, mid: boolean) => {
      const k = gp.index + '|' + gp.id + '|' + key;
      let a = this.navArm.get(k); if (!a) { a = { ok: false, t: 0 }; this.navArm.set(k, a); }
      if (mid) { a.ok = true; a.t = 0; return false; }
      if (!on || !a.ok) return false;
      if (key[0] !== 'a') return true;      // 方向鍵不設時間上限（長清單要能一直按住）；軸才有「卡住」的問題
      a.t += dt;
      if (a.t > 12) { a.ok = false; a.t = 0; return false; }
      return true;
    };
    const bt = (i: number) => { const b = gp.buttons[i]; const on = !!b && (b.pressed || b.value > 0.5); return read('b' + i, on, !on); };
    const ax = (i: number, sign: number) => { const v = (gp.axes[i] ?? 0) * sign; return read('a' + i + (sign > 0 ? '+' : '-'), v > 0.6, v < 0.3); };
    const u = bt(12), d = bt(13), l = bt(14), r = bt(15);
    const au = ax(1, -1), ad = ax(1, 1), al = ax(0, -1), ar = ax(0, 1);
    return u || au ? 'up' : d || ad ? 'down' : l || al ? 'left' : r || ar ? 'right' : '';
  }
  private getPads(): (Gamepad | null)[] {
    const t0 = performance.now(); try { return navigator.getGamepads ? Array.from(navigator.getGamepads()) : []; } catch { return []; } finally { STALL.seg('pads', performance.now() - t0); }
  }
  private findPad() {
    const pads = this.getPads();
    let idx = -1;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (!p || !p.connected) continue;
      if (idx < 0) idx = i;
      if (/dualsense|054c|wireless controller/i.test(p.id)) { idx = i; break; }
    }
    const hid = this.haptics && this.haptics.hidPadLive;
    const connected = idx >= 0 || hid, id = hid ? this.haptics.hidPad!.id : connected ? pads[idx]!.id : '';
    // 第 43.61 版（使用者回報：剛開始關卡時有時會自己打開暫停選單）：出擊時主執行緒忙著編譯，瀏覽器偶爾有一格讀不到手把，
    //   原本立刻當成斷線（→ 自動暫停）。改成連續 1.5 秒讀不到才算斷線
    if (!connected && this.padConnected) {
      const now = performance.now();
      if (this.padLostAt < 0) this.padLostAt = now;
      if (now - this.padLostAt < 1500) return;
    } else this.padLostAt = -1;
    if (connected !== this.padConnected || id !== this.padId) {
      this.padConnected = connected; this.padId = id; this.padIndex = idx;
      if (this.onPadChange) this.onPadChange(connected, id);
    }
    this.padIndex = idx;
  }
  pad(): Gamepad | null {
    // 已用 WebHID 連接 DualSense：直接用它的輸入（藍牙完整模式下 Gamepad API 會停止更新）
    if (this.haptics.hidPadLive) return this.haptics.hidPad as unknown as Gamepad;
    if (this.padIndex < 0) return null;
    const p = this.getPads()[this.padIndex];
    return p && p.connected ? p : null;
  }
  private read(gp: Gamepad, b: PadBinding): number {
    if (b.t === 'b') { const btn = gp.buttons[b.i]; return btn ? (btn.value > 0 ? btn.value : btn.pressed ? 1 : 0) : 0; }   // 類比扳機用 value，不可被 pressed 蓋成 1
    const v = gp.axes[b.i] || 0;
    return b.full ? clamp((v + 1) / 2, 0, 1) : v * (b.s || 1);
  }
  /**
   * 第 43.71 版（使用者指定：搖桿放開回彈時會瞬間衝過中心到反方向，遊戲裡看起來像往反方向滾一點）：回彈過衝過濾。
   *   搖桿從推出去（超過 0.4）快速回到中心附近、或直接衝到反方向 → 記為一次回彈；之後 0.15 秒內的反方向輸入先擋住，
   *   反方向持續超過 0.07 秒才算真的反打、照常通過。其他時候不過濾，沒有延遲
   */
  private snapSt: Record<string, { prev: number; sign: number; t: number; rev: number }> = {};
  private snap(axis: string, v: number, dt: number) {
    const st = this.snapSt[axis] || (this.snapSt[axis] = { prev: 0, sign: 0, t: 0, rev: 0 });
    const pa = Math.abs(st.prev), ps = Math.sign(st.prev);
    const wasOvershoot = !!st.sign && ps === -st.sign;      // 前一格就是被擋掉的衝過頭：它彈回來不算新的回彈
    if (!wasOvershoot && pa > 0.4 && (Math.abs(v) < 0.15 || Math.sign(v) === -ps)) { st.sign = ps; st.t = 0; st.rev = 0; }      // 快速回中（或直接衝到反方向）
    st.prev = v;
    if (!st.sign) return v;
    st.t += dt;
    if (st.t > 0.15) { st.sign = 0; return v; }
    if (v !== 0 && Math.sign(v) === -st.sign) {
      st.rev += dt;
      if (st.rev < 0.07) return 0;      // 回彈的衝過頭：擋住
      st.sign = 0; return v;            // 持續反打：玩家真的在反向操作
    }
    st.rev = 0;
    return v;
  }
  private stick(v: number) {
    const dz = this.settings.deadzone, a = Math.abs(v);
    if (a <= dz) return 0;
    const n = (a - dz) / (1 - dz);
    return Math.sign(v) * clamp(Math.pow(n, 1.35) * this.settings.sensitivity, 0, 1);
  }

  /** 手把震動與自適應扳機（WebHID 直連 DualSense，或 Gamepad API 的震動） */
  haptics = new Haptics();
  /** 脈衝震動；裝置或瀏覽器不支援時安靜略過 */
  rumble(weak: number, strong: number, ms: number, decay = false) {
    this.haptics.enabled = this.settings.vibration;
    this.haptics.pulse(weak, strong, ms, decay);
  }

  // ---------------------------------------------------------------- 每幀
  poll(dt: number): InputFrame {
    const f = emptyFrame();
    this.findPad();
    const gp = this.pad();
    const s = this.settings;
    const down: Record<string, boolean> = {};
    let throttle = 0, brake = 0, rawThr = 0, rawBrk = 0;

    if (this.capture) this.pollCapture(gp, dt);
    if (this.padMute && (!gp || gp.buttons.every((b) => (b.value || 0) < 0.3 && !b.pressed))) this.padMute = false;

    if (gp && !this.capture && !this.padMute) {
      const inv = s.invertPitch ? -1 : 1;
      f.pitch = this.snap('pitch', this.stick(this.read(gp, this.padBinding('pitchAxis'))), dt) * inv;   // 預設：向下拉 = 抬頭
      f.roll = this.snap('roll', this.stick(this.read(gp, this.padBinding('rollAxis'))), dt);
      f.lookX = this.stick(this.read(gp, this.padBinding('lookX')));
      f.lookY = this.stick(this.read(gp, this.padBinding('lookY')));
      const tr = (id: string) => { const v = clamp(this.read(gp, this.padBinding(id)), 0, 1); return v <= s.triggerThreshold ? 0 : (v - s.triggerThreshold) / (1 - s.triggerThreshold); };
      throttle = tr('throttle'); brake = tr('brake');
      rawThr = clamp(this.read(gp, this.padBinding('throttle')), 0, 1); rawBrk = clamp(this.read(gp, this.padBinding('brake')), 0, 1);
      for (const a of PAD_ACTIONS) if (a.kind === 'button') down[a.id] = this.read(gp, this.padBinding(a.id)) > 0.5;
      down.radar = down.radar || down.radarAlt;
    }

    // ---- 鍵盤（數位輸入做平滑，才不會一按就滿舵）----
    const k = this.kb;
    const inv = s.invertPitch ? -1 : 1;
    k.pitch = approach(k.pitch, ((this.key('pitchUp') ? 1 : 0) - (this.key('pitchDown') ? 1 : 0)) * inv, dt * 4.5);
    k.roll = approach(k.roll, (this.key('rollR') ? 1 : 0) - (this.key('rollL') ? 1 : 0), dt * 5.5);
    k.lookX = approach(k.lookX, (this.key('lookR') ? 1 : 0) - (this.key('lookL') ? 1 : 0), dt * 4);
    k.lookY = approach(k.lookY, (this.key('lookD') ? 1 : 0) - (this.key('lookU') ? 1 : 0), dt * 4);
    k.thr = approach(k.thr, this.key('throttle') ? 1 : 0, dt * 3.5);
    k.brk = approach(k.brk, this.key('brake') ? 1 : 0, dt * 3.5);
    if (Math.abs(k.pitch) > Math.abs(f.pitch)) f.pitch = k.pitch;
    if (Math.abs(k.roll) > Math.abs(f.roll)) f.roll = k.roll;
    // 第 41.31 版：手機的虛擬搖桿（往下拉 = 抬頭，跟手把一樣）
    if (Math.abs(this.touch.y * inv) > Math.abs(f.pitch)) f.pitch = this.touch.y * inv;
    if (Math.abs(this.touch.x) > Math.abs(f.roll)) f.roll = this.touch.x;
    if (Math.abs(this.touch.lookX) > Math.abs(f.lookX)) f.lookX = this.touch.lookX;
    if (Math.abs(this.touch.lookY) > Math.abs(f.lookY)) f.lookY = this.touch.lookY;
    if (Math.abs(k.lookX) > Math.abs(f.lookX)) f.lookX = k.lookX;
    if (Math.abs(k.lookY) > Math.abs(f.lookY)) f.lookY = k.lookY;
    // 滑鼠拖曳的鏡頭：放開後回正
    const ms = this.mouse;
    if (!ms.down) { ms.x = approach(ms.x, 0, dt * 3.5); ms.y = approach(ms.y, 0, dt * 3.5); }
    if (Math.abs(ms.x) > Math.abs(f.lookX)) f.lookX = ms.x;
    if (Math.abs(ms.y) > Math.abs(f.lookY)) f.lookY = ms.y;
    throttle = Math.max(throttle, k.thr); brake = Math.max(brake, k.brk);
    for (const id of ['yawL', 'yawR', 'target', 'weapon', 'gun', 'fire', 'radar', 'view', 'dUp', 'dDown', 'dLeft', 'dRight', 'pause']) down[id] = down[id] || this.key(id);

    // 按住時間
    for (const id of Object.keys(down)) this.held[id] = down[id] ? (this.held[id] || 0) + dt : 0;
    const pressed = (id: string) => !!down[id] && !this.prev[id];

    // ---- L2 + R2 = High-G（優先於單獨的加減速）----
    const kbHighG = this.key('highG');
    // 手把：兩個扳機都要壓過 High-G 門檻（預設 0.8）；DualSense 自適應扳機會在門檻前加一道阻力牆，要用力壓才進得去
    const hgT = clamp(COMMON.hgTrigger, 0.3, 0.98);
    f.highG = (rawThr > hgT && rawBrk > hgT) || kbHighG;      // 用扳機的實際行程比較（和扳機阻力牆的位置一致）
    f.throttle = throttle >= s.abThreshold ? 1 : throttle * 0.89 / s.abThreshold;   // 接近全壓才進後燃器
    f.brake = brake;
    if (f.highG && kbHighG) { f.throttle = 1; f.brake = 1; }
    // PSM：High-G 剛啟動的 0.35 秒內同時滿拉桿才觸發（持續 High-G 轉彎不會誤入）
    this.highGTime = f.highG ? (this.highGPrev ? this.highGTime + dt : 0) : 9;
    this.highGPrev = f.highG;
    f.psm = f.highG && this.highGTime < 0.35 && f.pitch > 0.85;

    // ---- L1 + R1 = 自動回正；只按一顆 = 偏航 ----
    // 兩顆同時按住時是自動回正（不偏航）。放開其中一顆後，仍按住的那顆立刻恢復成偏航，不需要全部放開再重按。
    const l1 = !!down.yawL, r1 = !!down.yawR;
    const kbLevel = this.key('autoLevel');
    f.autoLevel = (l1 && r1) || kbLevel;
    if (!f.autoLevel) {
      // 單鍵剛按下的極短時間內先不偏航，留時間給另一顆鍵組成組合鍵；已經按住一段時間的（例如從組合鍵放開一顆）則立即生效
      if (r1 && !l1 && this.held.yawR > COMBO_WINDOW * 0.5) f.yaw += 1;
      if (l1 && !r1 && this.held.yawL > COMBO_WINDOW * 0.5) f.yaw -= 1;
    }

    // ---- L3 + R3 = 熱焰彈；單獨 R3 = 視角切換（延遲確認，不會誤觸）----
    const l3 = !!down.l3, r3 = !!down.view;
    if (gp && !this.padMute) {
      if (l3 && r3) {
        if (!this.stickLatch) { f.flare = true; this.stickLatch = true; }
        this.r3Pending = -1;
      } else {
        if (!l3 && !r3) this.stickLatch = false;
        if (pressed('view') && !this.stickLatch && !this.key('view')) this.r3Pending = 0;
        if (this.r3Pending >= 0) {
          this.r3Pending += dt;
          if (this.r3Pending > COMBO_WINDOW) { f.viewNext = true; this.r3Pending = -1; }
        }
      }
    }
    if (this.keyDown('view')) f.viewNext = true;
    if (this.keyDown('flare')) f.flare = true;

    // ---- △：短按切換目標、長按追蹤視角 ----
    if (down.target) {
      this.targetTime = this.targetTime < 0 ? 0 : this.targetTime + dt;
      if (this.targetTime >= LONG_PRESS) this.targetLong = true;
      f.trackHeld = this.targetLong;
    } else {
      if (this.targetTime >= 0 && !this.targetLong) f.targetNext = true;
      this.targetTime = -1; this.targetLong = false;
    }

    f.gun = !!down.gun;
    f.fire = pressed('fire');
    f.fireHeld = !!(down as any).fire;
    f.weaponNext = pressed('weapon');
    f.radarNext = pressed('radar');
    f.dUp = pressed('dUp'); f.dDown = pressed('dDown'); f.dLeft = pressed('dLeft'); f.dRight = pressed('dRight');
    f.pause = pressed('pause');
    f.debug = this.keyDown('debug');

    this.combos.highG = f.highG; this.combos.autoLevel = f.autoLevel; this.combos.flare = l3 && r3;
    this.prev = down;
    this.keyPressed.clear();
    this.frame = f;
    this.haptics.enabled = s.vibration; this.haptics.triggersEnabled = s.adaptiveTriggers !== false;
    this.haptics.update(gp);
    return f;
  }

  private pollCapture(gp: Gamepad | null, dt: number) {
    const c = this.capture!;
    c.t += dt;
    if (!gp) { if (c.t > 8) this.cancelCapture(); return; }
    const b = gp.buttons.map((x) => x.value || (x.pressed ? 1 : 0)), a = Array.from(gp.axes);
    if (!c.base) {
      // 等所有按鍵放開後才記錄基準，避免把剛剛點擊用的按鍵綁進去
      if (c.t > 0.25 && b.every((v) => v < 0.3)) c.base = { b, a };
      return;
    }
    for (let i = 0; i < b.length; i++) if (b[i] > 0.6 && (c.base.b[i] || 0) < 0.3) { this.capture = null; this.padMute = true; c.cb({ t: 'b', i }); return; }
    for (let i = 0; i < a.length; i++) {
      const d = a[i] - (c.base.a[i] || 0);
      if (Math.abs(d) > 0.6) { this.capture = null; c.cb({ t: 'a', i, s: Math.sign(d), full: (c.base.a[i] || 0) < -0.7 }); return; }
    }
    if (c.t > 8) this.cancelCapture();
  }
}
