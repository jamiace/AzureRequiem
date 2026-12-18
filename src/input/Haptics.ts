import { STALL } from '../core/StallWatch';
import { clamp } from '../core/math';

/**
 * 手把觸覺回饋：震動馬達與 DualSense 自適應扳機。
 *
 * 兩條路徑：
 *   1. WebHID 直連 DualSense（Chrome／Edge）：直接送 DualSense 的輸出報告，震動與扳機阻力都由遊戲控制。
 *      第一次要由玩家在設定頁按「連接 DualSense」授權（瀏覽器規定要由使用者操作觸發），之後開遊戲會自動重新連上。
 *   2. 沒有 WebHID 時退回 Gamepad API 的 vibrationActuator（只有震動，沒有扳機阻力；部分瀏覽器對 DualSense 不支援）。
 *
 * 震動分兩種：持續（後燃器、High-G、飛彈警報，每幀設定）與脈衝（命中、發射，給強度與時間）。
 * 每幀取兩者的最大值，數值有變化才送出，避免塞爆藍牙。
 *
 * 輸出報告格式依 Linux hid-playstation 驅動（dualsense_output_report_common，47 位元組）；
 * 扳機效果格式依 Nielk1 的 DualSense TriggerEffectGenerator（MIT）。
 */

const SONY = 0x054c;
const DS_PIDS = [0x0ce6, 0x0df2];      // DualSense、DualSense Edge

/** 11 位元組的扳機效果區塊 */
export type TriggerFx = Uint8Array;

/** 扳機效果：關閉（主動讓扳機回到原位） */
export function trigOff(): TriggerFx { const b = new Uint8Array(11); b[0] = 0x05; return b; }
/**
 * 扳機效果：各區段阻力（Feedback 0x21）。扳機行程分成 10 段（0 = 剛按下，9 = 壓到底），
 * strengths[i] = 0（無阻力）～8（最強）。
 */
export function trigZones(strengths: number[]): TriggerFx {
  let active = 0, force = 0;
  for (let i = 0; i < 10; i++) {
    const s = Math.round(clamp(strengths[i] || 0, 0, 8));
    if (s <= 0) continue;
    active |= 1 << i;
    force += ((s - 1) & 7) * Math.pow(2, 3 * i);      // 30 位元，用乘法避免 JS 位元運算的 32 位元正負號問題
  }
  if (!active) return trigOff();
  const b = new Uint8Array(11);
  b[0] = 0x21; b[1] = active & 0xff; b[2] = (active >> 8) & 0xff;
  for (let k = 0; k < 4; k++) b[3 + k] = Math.floor(force / Math.pow(2, 8 * k)) & 0xff;
  return b;
}
/** 從 start（0～1，扳機行程位置）起的阻力牆：之前沒有阻力，之後是 strength（1～8） */
export function trigWall(start: number, strength: number): TriggerFx {
  const z = clamp(Math.floor(start * 10), 0, 9), s: number[] = [];
  for (let i = 0; i < 10; i++) s.push(i >= z ? strength : 0);
  return trigZones(s);
}

// CRC32（藍牙輸出報告的檢查碼）
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(bytes: Uint8Array, seed = 0xffffffff) { let c = seed; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return c; }

interface Pulse { weak: number; strong: number; t0: number; dur: number; decay: boolean; used?: boolean }

interface Dev { d: any; bt: boolean; seq: number; lastIn: number; fails: number; busyAt: number; modeAt: number; usbLen: number }

export class Haptics {
  /**
   * WebHID 開啟的 DualSense。同一支手把同時插著 USB 線又連著藍牙時，系統會列出兩個裝置，
   * 兩個都開、兩個都送（各用自己的報告格式），不必猜哪一個才是真的在用的。
   */
  private devs: Dev[] = [];
  /** 第一個裝置（相容舊程式）；null = 沒有（用 Gamepad API 的震動） */
  get device(): any { return this.devs.length ? this.devs[0].d : null; }
  private pulses: Pulse[] = [];
  private cont = { weak: 0, strong: 0 };
  private trigL: TriggerFx = trigOff();
  private trigR: TriggerFx = trigOff();
  private sent = { weak: -1, strong: -1, l: '', r: '', t: 0 };
  private actLast = { weak: 0, strong: 0, t: 0 };
  private retryAt = 0;
  onChange: (() => void) | null = null;
  /** 診斷用：送出的報告數、最後一次錯誤 */
  sentCount = 0;
  lastError = '';
  enabled = true;           // 震動開關（設定頁）
  triggersEnabled = true;   // 自適應扳機開關（設定頁）

  get hidSupported() { try { return !!(navigator as any).hid; } catch { return false; } }
  get connected() { return this.devs.length > 0; }
  get label() { return this.devs.map((x) => `${x.d.productName || 'DualSense'}（${x.bt ? '藍牙' : 'USB'}）`).join(' + '); }

  constructor() {
    if (!this.hidSupported) return;
    const hid = (navigator as any).hid;
    hid.addEventListener('disconnect', (e: any) => this.drop(e.device));
    hid.addEventListener('connect', () => this.autoConnect());
    this.autoConnect();
  }
  private drop(d: any) {
    const n = this.devs.length;
    this.devs = this.devs.filter((x) => x.d !== d);
    if (this.devs.length !== n) { try { d.removeEventListener('inputreport', this.onInput); } catch { /* 忽略 */ } if (!this.devs.length) this.hidPad = null; this.sent.weak = -1; if (this.onChange) this.onChange(); }
  }

  /** 已授權過的 DualSense：不需要再問玩家，直接開啟。沒連上時每隔幾秒會再試一次（見 update） */
  async autoConnect() {
    if (!this.hidSupported) return;
    try {
      const list = await (navigator as any).hid.getDevices();
      for (const d of list) if (d.vendorId === SONY && DS_PIDS.includes(d.productId) && !this.devs.some((x) => x.d === d)) await this.open(d);
    } catch { /* 忽略 */ }
  }
  /** 由使用者點擊觸發：跳出瀏覽器的裝置選擇視窗 */
  async connect(): Promise<string> {
    if (!this.hidSupported) return '這個瀏覽器不支援 WebHID（請用桌面版 Chrome 或 Edge）';
    try {
      const list = await (navigator as any).hid.requestDevice({ filters: DS_PIDS.map((productId) => ({ vendorId: SONY, productId })) });
      if (!list || !list.length) return '沒有選擇裝置';
      for (const d of list) await this.open(d);
      await this.autoConnect();      // 同一支手把的另一個連線（USB＋藍牙）若已授權，也一併開啟
      return this.connected ? `已連接 ${this.label}` : '無法開啟裝置' + (this.lastError ? '：' + this.lastError : '');
    } catch (e: any) { return '連接失敗：' + (e && e.message ? e.message : e); }
  }
  /**
   * 透過 WebHID 讀到的手把輸入，整理成和 Gamepad API「標準映射」相同的格式。
   * 藍牙連線切換到完整模式後，Windows 的一般手把驅動看不懂新的輸入格式（0x31），瀏覽器的 Gamepad API 會停止更新，
   * 所以連接後改由這裡直接解析手把的輸入報告。
   */
  hidPad: { id: string; index: number; connected: boolean; mapping: string; timestamp: number; axes: number[]; buttons: { pressed: boolean; touched: boolean; value: number }[] } | null = null;
  private hidPadT = -1e9;
  /** 最近 0.5 秒內有收到輸入才算有效 */
  get hidPadLive() { return !!this.hidPad && performance.now() - this.hidPadT < 500; }
  private onInput = (e: any) => {
    const v: DataView = e.data, id: number = e.reportId;
    // 連線方式以實際收到的報告為準（比裝置描述可靠）：0x31 = 藍牙完整模式；長的 0x01 = USB；短的 0x01 = 藍牙精簡模式
    const dev = this.devs.find((x) => x.d === e.device);
    if (dev) {
      const now = performance.now(); dev.lastIn = now;
      if (id === 0x31) { if (!dev.bt) { dev.bt = true; this.sent.weak = -1; } }
      else if (id === 0x01 && v.byteLength >= 60) { if (dev.bt) { dev.bt = false; this.sent.weak = -1; } }
      else if (id === 0x01) {
        // 還在藍牙精簡模式：不接受震動與扳機指令。再要求一次切換到完整模式（每 2 秒最多一次）
        dev.bt = true;
        if (now - dev.modeAt > 2000) { dev.modeAt = now; try { const p = dev.d.receiveFeatureReport(0x05); if (p && p.catch) p.catch(() => {}); } catch { /* 忽略 */ } }
      }
    }
    let o: number, simple = false;
    if (id === 0x31) o = 1;                    // 藍牙完整模式：第 1 個位元組是序號
    else if (id === 0x01 && v.byteLength >= 60) o = 0;      // USB
    else if (id === 0x01) { o = 0; simple = true; }        // 藍牙精簡模式（切換前）
    else return;
    const b = (i: number) => v.getUint8(o + i);
    const lx = b(0), ly = b(1), rx = b(2), ry = b(3);
    let l2: number, r2: number, b0: number, b1: number, b2: number;
    if (simple) { b0 = b(4); b1 = b(5); b2 = b(6); l2 = b(7); r2 = b(8); }
    else { l2 = b(4); r2 = b(5); b0 = b(7); b1 = b(8); b2 = b(9); }
    const hat = b0 & 0x0f;
    const up = hat === 7 || hat === 0 || hat === 1, right = hat >= 1 && hat <= 3, down = hat >= 3 && hat <= 5, left = hat >= 5 && hat <= 7;
    const btn = (on: boolean, val?: number) => ({ pressed: on, touched: on, value: val !== undefined ? val : on ? 1 : 0 });
    if (!this.hidPad) this.hidPad = { id: 'DualSense Wireless Controller (WebHID Vendor: 054c Product: 0ce6)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: [] };
    const p = this.hidPad, ax = (x: number) => Math.max(-1, Math.min(1, (x - 127.5) / 127.5));
    p.axes[0] = ax(lx); p.axes[1] = ax(ly); p.axes[2] = ax(rx); p.axes[3] = ax(ry);
    p.buttons = [
      btn(!!(b0 & 0x20)), btn(!!(b0 & 0x40)), btn(!!(b0 & 0x10)), btn(!!(b0 & 0x80)),      // × ○ □ △
      btn(!!(b1 & 0x01)), btn(!!(b1 & 0x02)), btn(l2 > 30, l2 / 255), btn(r2 > 30, r2 / 255), // L1 R1 L2 R2
      btn(!!(b1 & 0x10)), btn(!!(b1 & 0x20)), btn(!!(b1 & 0x40)), btn(!!(b1 & 0x80)),      // Create Options L3 R3
      btn(up), btn(down), btn(left), btn(right),                                           // 方向鍵
      btn(!!(b2 & 0x01)), btn(!!(b2 & 0x02)),                                              // PS、觸控板按下
    ];
    p.timestamp = performance.now(); this.hidPadT = p.timestamp;
  };

  private async open(d: any) {
    if (this.devs.some((x) => x.d === d)) return;
    try { if (!d.opened) await d.open(); } catch (e: any) { this.lastError = '無法開啟裝置（可能被其他程式占用，例如 Steam 或 DS4Windows）：' + (e && e.message ? e.message : e); if (this.onChange) this.onChange(); return; }
    // 先依裝置描述判斷：藍牙的主要輸出報告是 0x31，USB 是 0x02。之後收到輸入報告時會再依實際格式修正
    let bt = false, usbLen = 47;
    for (const c of d.collections || []) for (const r of c.outputReports || []) {
      if (r.reportId === 0x31) bt = true;
      if (r.reportId === 0x02) {      // 從裝置描述算 USB 輸出報告的實際長度（位元組）
        let bits = 0; for (const it of r.items || []) bits += (it.reportSize || 0) * (it.reportCount || 0);
        if (bits >= 8 * 11) usbLen = Math.floor(bits / 8);
      }
    }
    // 藍牙剛連上時手把在「精簡模式」，不接受震動與扳機指令；讀一次功能報告 0x05 會讓它切換成完整模式
    try { await d.receiveFeatureReport(0x05); } catch (e: any) { if (bt) this.lastError = '切換藍牙完整模式失敗：' + (e && e.message ? e.message : e); }
    if (this.devs.some((x) => x.d === d)) return;
    this.devs.push({ d, bt, seq: 0, lastIn: 0, fails: 0, busyAt: 0, modeAt: performance.now(), usbLen });
    this.sent = { weak: -1, strong: -1, l: '', r: '', t: 0 }; this.lastError = '';
    d.addEventListener('inputreport', this.onInput);
    if (this.onChange) this.onChange();
  }

  /** 手把測試頁顯示的狀態 */
  diag(gp: Gamepad | null): string {
    const act: any = gp && (gp as any).vibrationActuator;
    const a = act ? `瀏覽器內建震動：${act.effects ? act.effects.join('、') : act.type || '有'}` : '瀏覽器內建震動：不支援這支手把';
    if (!this.hidSupported) return `WebHID：這個瀏覽器不支援（自適應扳機需要桌面版 Chrome／Edge，且要用 https 或本機檔案開啟）｜${a}`;
    if (!this.connected) return `WebHID：尚未連接 — 請按「連接 DualSense」並在視窗中選擇手把${this.lastError ? '｜' + this.lastError : ''}｜${a}`;
    const now = performance.now();
    const inp = this.devs.map((x) => (x.lastIn && now - x.lastIn < 1000 ? '有輸入' : '沒有輸入')).join('／');
    return `WebHID：已連接 ${this.label}｜${inp}｜已送出 ${this.sentCount} 筆${this.lastError ? '｜' + this.lastError : ''}`;
  }
  /** 脈衝震動：weak＝高頻小馬達、strong＝低頻大馬達（0～1），ms＝持續時間；decay＝強度隨時間遞減 */
  pulse(weak: number, strong: number, ms: number, decay = false) {
    if (!this.enabled) return;
    this.pulses.push({ weak: clamp(weak, 0, 1), strong: clamp(strong, 0, 1), t0: performance.now(), dur: Math.max(16, ms), decay });
    if (this.pulses.length > 12) this.pulses.shift();
  }
  /** 持續震動（每幀設定；0 = 停止） */
  setContinuous(weak: number, strong: number) { this.cont.weak = clamp(weak, 0, 1); this.cont.strong = clamp(strong, 0, 1); }
  setTriggers(l: TriggerFx, r: TriggerFx) { this.trigL = l; this.trigR = r; }
  private testFx: { l: TriggerFx; r: TriggerFx; until: number } | null = null;
  /** 手把測試頁：暫時套用扳機效果 ms 毫秒（不受選單中「扳機回到原位」影響） */
  testTriggers(l: TriggerFx, r: TriggerFx, ms: number) { this.testFx = { l, r, until: performance.now() + ms }; }
  /** 全部停止（暫停、離開戰鬥） */
  stopAll() { this.pulses.length = 0; this.cont.weak = this.cont.strong = 0; this.trigL = trigOff(); this.trigR = trigOff(); }

  /** 每幀呼叫：合成目前的馬達強度，必要時送出 */
  update(gp: Gamepad | null) {
    const now = performance.now();
    let weak = this.enabled ? this.cont.weak : 0, strong = this.enabled ? this.cont.strong : 0;
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i], t = (now - p.t0) / p.dur;
      if (t >= 1 && p.used) { this.pulses.splice(i, 1); continue; }      // 幀率很低時，極短的脈衝至少也會送出一次
      p.used = true;
      const k = p.decay ? 1 - Math.min(t, 1) * 0.75 : 1;
      weak = Math.max(weak, p.weak * k); strong = Math.max(strong, p.strong * k);
    }
    if (this.devs.length) this.sendHid(weak, strong, now);
    else {
      this.sendActuator(gp, weak, strong, now);
      // 還沒連上：每 3 秒看一次有沒有已授權的手把可以開（手把睡著再喚醒、晚一點才開機等情況）
      if (this.hidSupported && now > this.retryAt) { this.retryAt = now + 3000; STALL.tag('hidRetry'); this.autoConnect(); }
    }
  }

  private sendHid(weak: number, strong: number, now: number) {
    const w = Math.round(weak * 255), s = Math.round(strong * 255);
    const test = this.testFx && now < this.testFx.until ? this.testFx : null;
    const l = test ? test.l : this.triggersEnabled ? this.trigL : trigOff(), r = test ? test.r : this.triggersEnabled ? this.trigR : trigOff();
    const lk = l.join(','), rk = r.join(',');
    const changed = w !== this.sent.weak || s !== this.sent.strong || lk !== this.sent.l || rk !== this.sent.r;
    // 有變化就送；沒變化也固定補送（震動中每 0.25 秒、其餘每 1 秒）：
    // 藍牙偶爾掉封包、手把睡著再醒來、或剛切換到完整模式時，手把上的狀態會和遊戲不一致，補送才追得回來
    if (!changed && now - this.sent.t < ((w || s) ? 250 : 1000)) return;
    if (now - this.sent.t < 12) return;
    const common = new Uint8Array(47);
    common[0] = 0x01 | 0x02 | 0x04 | 0x08;      // 相容震動、震動選擇、右扳機效果、左扳機效果
    common[2] = w;                              // motor_right：高頻小馬達
    common[3] = s;                              // motor_left：低頻大馬達
    common.set(r, 10); common.set(l, 21);       // 右扳機效果、左扳機效果
    common[38] = 0x04;                          // 新版韌體的相容震動
    let any = false;
    for (const dev of this.devs.slice()) {
      // 上一筆還沒送完就先不送；但超過 0.3 秒沒有回應就不再等（否則一次卡住，之後永遠不會再送）
      if (dev.busyAt && now - dev.busyAt < 300) continue;
      let id: number, data: Uint8Array;
      if (dev.bt) {
        id = 0x31; data = new Uint8Array(77);
        data[0] = (dev.seq << 4) & 0xf0; data[1] = 0x10; data.set(common, 2);
        dev.seq = (dev.seq + 1) & 0x0f;
        const crcBuf = new Uint8Array(1 + 1 + 73); crcBuf[0] = 0xa2; crcBuf[1] = 0x31; crcBuf.set(data.subarray(0, 73), 2);
        const c = (crc32(crcBuf) ^ 0xffffffff) >>> 0;
        data[73] = c & 0xff; data[74] = (c >>> 8) & 0xff; data[75] = (c >>> 16) & 0xff; data[76] = (c >>> 24) & 0xff;
      } else {
        // USB 輸出報告 0x02 依手把的裝置描述是 47 位元組（Report Count 47）。瀏覽器會拒絕比描述長的報告
        // （「Failed to write the report」），所以長度照描述，不用 Linux 驅動補到 63 的長度
        id = 0x02; data = new Uint8Array(dev.usbLen); data.set(common.subarray(0, dev.usbLen), 0);
      }
      any = true; dev.busyAt = now;
      let pr: Promise<void>;
      const ts = performance.now(); try { pr = dev.d.sendReport(id, data); STALL.seg('hidSend', performance.now() - ts); } catch (e: any) { pr = Promise.reject(e); }
      pr.then(() => { this.sentCount++; dev.fails = 0; dev.busyAt = 0; })
        .catch((e: any) => {
          dev.busyAt = 0; dev.fails++; this.sent.weak = -1;
          this.lastError = '送出失敗：' + (e && e.message ? e.message : e);
          // 連續失敗：這個連線已經失效（手把關機、被別的程式搶走）。放掉它，之後會自動重新開啟
          if (dev.fails >= 3) { const d = dev.d; this.drop(d); try { const c = d.close(); if (c && c.catch) c.catch(() => {}); } catch { /* 忽略 */ } this.retryAt = performance.now() + 1500; }
        });
    }
    if (any) this.sent = { weak: w, strong: s, l: lk, r: rk, t: now };
  }

  private sendActuator(gp: Gamepad | null, weak: number, strong: number, now: number) {
    const act: any = gp && (gp as any).vibrationActuator;
    if (!act || !act.playEffect) return;
    const a = this.actLast;
    const off = weak < 0.01 && strong < 0.01;
    if (off) {
      if (a.weak > 0 || a.strong > 0) { try { if (act.reset) act.reset(); } catch { /* 忽略 */ } a.weak = a.strong = 0; }
      return;
    }
    // 數值變化明顯，或上一段快播完了，才重新送一段
    if (Math.abs(weak - a.weak) < 0.04 && Math.abs(strong - a.strong) < 0.04 && now - a.t < 90) return;
    a.weak = weak; a.strong = strong; a.t = now;
    try { const p = act.playEffect('dual-rumble', { duration: 140, startDelay: 0, weakMagnitude: weak, strongMagnitude: strong }); if (p && p.catch) p.catch(() => {}); } catch { /* 不支援 */ }
  }
}
