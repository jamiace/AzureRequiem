import { STALL } from '../core/StallWatch';
import { cachedBlob } from '../core/assetCache';
/**
 * 配樂（第 44.32 版：換成使用者的新曲目，放在和遊戲檔案同一層的 music 資料夾）。同一時間只有一首主曲，換曲時交叉淡換。
 * 配樂編號：
 *   1 非戰鬥（SILENT VECTOR）｜2 第一關第一波（FIRST CONTACT）｜3 戰鬥 2（REDLINE PARADOX）｜4 地獄犬（Cerberus-1）
 *   5 暴君解放（Cerberus-2 → Cerberus-1 → Cerberus-2…交叉淡換循環；第 44.33 版拿掉「開頭 30 秒音量加大」）｜6 編成（BEFORE THE SKY）｜7 標題（Eternity Horizon）
 *   8 關卡重播（AFTER-ACTION TELEMETRY）｜9 救援 RAVEN 1（只播一次；播完時第二波還在打就接 3，否則接 1）
 *   10 RAVEN 1 被擊落（BLACK BOX）｜11 ANZU（Anzu-1 → Anzu-2 交叉淡換循環）｜12 ANZU 擊墜（Fall of ANZU，墜機動畫結束由劇情切回 1）
 * 第 44.33 版（使用者的 BGM 規格）：從 1（04 SILENT VECTOR）切到任何配樂：約 1 秒快速交叉淡換（兩首同時進行）
 * 重要的無線電台詞播出時壓低約 6 dB（只調音量，不換曲）。
 * 用 <audio> 元素串流播放；找不到檔案時安靜略過，遊戲照常進行。
 */
export const MUSIC_FILES: Record<string, string> = {
  '01': 'music/01_Title Screen__Eternity Horizon.mp3',
  '02': 'music/02_Brief__BEFORE THE SKY.mp3',
  '03': 'music/03_Stage_End__AFTER-ACTION TELEMETRY.mp3',
  '04': 'music/04_Non Battle__SILENT VECTOR.mp3',
  '05': 'music/05_First_Battle__FIRST CONTACT.mp3',
  '06': 'music/06_Battle-2__REDLINE PARADOX.mp3',
  '07': 'music/07_Cerberus-1.mp3',
  '08': 'music/08_Cerberus-2.mp3',
  '09': 'music/09_RAVEN_1_Rescue__REDLINE INTERCEPT_ SAVE RAVEN 1.mp3',
  '10': 'music/10_RAVEN_1_Down__BLACK BOX_ GHOST SIGNAL.mp3',
  '11': 'music/11_Anzu-1__THE SKY-DEVOURER_ ANZU.mp3',
  '12': 'music/12_Anzu-2__ANZU HEAVENFALL.mp3',
  '13': "music/13_Anzu_End__Gravity's Verdict_ Fall of ANZU.mp3",
};
/**
 * 每個配樂編號依序播放的曲目：一首 = 單曲循環；兩首以上：rep = 'all' 播完換下一首、輪流循環（交叉淡換）；
 *   rep = 'last' 依序播完，最後一首單曲循環；once = 只播一次，快播完時問 onCueEnd 要接哪一號配樂（第 44.33 版：09 救援曲、13 擊墜曲）
 */
export const MUSIC_CUES: Record<number, { list: string[]; rep?: 'all' | 'last'; once?: boolean }> = {
  1: { list: ['04'] }, 2: { list: ['05'] }, 3: { list: ['06'] }, 4: { list: ['07'] }, 5: { list: ['08', '07'], rep: 'all' },
  6: { list: ['02'] }, 7: { list: ['01'] }, 8: { list: ['03'] }, 9: { list: ['09'], once: true }, 10: { list: ['10'] },
  11: { list: ['11', '12'], rep: 'all' }, 12: { list: ['13'], once: true },
};
export const MUSIC_MAX_CUE = 12;
const FADE = 3;      // 換配樂時的交叉淡換秒數（規格沒有指定的轉場；第 44.34 版使用者指定 3 秒）
const FADE_FROM_04 = 1;      // 第 44.33 版（使用者的 BGM 規格 §2.1）：從 04 離開時約 1 秒
/** 同一個配樂裡接下一首：在這首結束前幾秒開始交叉淡換（第 44.32 版，使用者指定「互相淡入淡出」） */
const XFADE = 4;

interface Track { el: HTMLAudioElement; gain: number; target: number; cue: number; key: string; idx: number; handed?: boolean; fade?: number }

export class MusicPlayer {
  volume = 0.6;         // 音樂音量（設定頁）
  master = 1;           // 總音量
  deaf = 1;             // 45.51：第三關 Hastur 的聲音干擾（0 = 完全無聲，主程式每幀設定）
  intro = 1;            // 出擊時的淡入（0～1，第 41.11 版）
  /** 第 44.32 版（使用者指定）：ANZU 墜機動畫期間音樂音量開到 1.0（fullTarget = 1）；動畫結束後漸漸退回設定值 */
  fullTarget = 0; private full = 0;
  /** 只播一次的配樂快播完時：回傳要接哪一號配樂（0 = 不接，播完就安靜） */
  onCueEnd: ((cue: number) => number | [number, number]) | null = null;      // 回傳 [配樂, 淡換秒數] 可以指定淡換時間（在曲子結束前那麼多秒開始）
  cue = 0;              // 目前的主曲（0 = 沒有）
  private tracks: Track[] = [];
  private duck = 1; private duckTarget = 1;
  private level = 1;    // 這首曲子的進場音量（例如失敗時 music_5 從較低音量進場）
  private paused = false;
  private pre: Record<string, HTMLAudioElement> = {};
  /** 找不到的曲目（顯示在設定頁，方便確認檔名） */
  missing = new Set<string>();

  /** 曲目 key 的 <audio>：單曲循環的曲目設 loop；輪流播放的曲目播完觸發 ended 換下一首 */
  private make(key: string, eager = true): HTMLAudioElement | null {
    try {
      const el = new Audio(); el.preload = eager ? 'auto' : 'none'; el.volume = 0;
      el.addEventListener('error', () => { if (!el.src) return; this.missing.add(key); this.next(el); });      // 輪流播放中找不到下一首：跳回另一首
      el.addEventListener('ended', () => this.next(el));
      if (eager) void this.loadSrc(el, key);
      return el;
    } catch { return null; }      // 沒有 Audio：不播音樂
  }
  /**
   * 第 42.13 版：曲子先經過本機快取（core/assetCache.ts：本機有同一版就不重新下載），再用 blob 網址交給 <audio>。
   *   以 file:// 開啟或瀏覽器不支援時，退回直接用檔案路徑
   */
  private srcP = new Map<HTMLAudioElement, Promise<void>>();
  private loadSrc(el: HTMLAudioElement, key: string): Promise<void> {
    let p = this.srcP.get(el);
    if (p) return p;
    p = (async () => {
      let url = '';
      if (location.protocol !== 'file:') { try { const b = await cachedBlob(encodeURI(MUSIC_FILES[key])); if (b) url = URL.createObjectURL(b); else { this.missing.add(key); return; } } catch { url = ''; } }
      el.src = url || encodeURI(MUSIC_FILES[key]);
      try { el.load(); } catch { /* 沒有 load */ }
      const t = this.tracks.find((x) => x.el === el);
      if (t && !this.paused) { const pp = el.play(); if (pp && pp.catch) pp.catch(() => {}); }      // 已經輪到它播：載好就開始
    })();
    this.srcP.set(el, p);
    return p;
  }
  /** 開遊戲時先讓瀏覽器開始緩衝（不會自動播放） */
  preload() {
    // 第 42.12 版（使用者回報：剛開遊戲十幾二十秒都沒聲音）：原本九首曲子（約 35 MB）同時開始下載，和音效包、語音包、機體模型搶頻寬，
    //   標題畫面的曲子要等很久才緩衝到能播。改成：標題曲（7）先下載，其他的等它可以播之後，一首接一首依序下載
    const first = '01', rest = Object.keys(MUSIC_FILES).filter((k) => k !== first);
    const el7 = this.make(first); if (el7) this.pre[first] = el7;
    for (const k of rest) { const el = this.make(k, false); if (el) this.pre[k] = el; }
    let i = 0, started = false;
    const nextLoad = () => {
      if (i >= rest.length) return;
      const el = this.pre[rest[i++]];
      if (!el) { nextLoad(); return; }
      let done = false; const go = () => { if (done) return; done = true; nextLoad(); };
      el.addEventListener('canplaythrough', go, { once: true }); el.addEventListener('error', go, { once: true }); setTimeout(go, 15000);
      el.preload = 'auto';
      const key = Object.keys(this.pre).find((k) => this.pre[k] === el) || '';
      this.loadSrc(el, key).then(() => { if (!el.src) go(); }, go);
    };
    const begin = () => { if (started) return; started = true; nextLoad(); };
    if (el7) { el7.addEventListener('canplaythrough', begin, { once: true }); el7.addEventListener('error', begin, { once: true }); }
    setTimeout(begin, 8000);
    if (!el7) return Promise.resolve();
    return this.loadSrc(el7, first).then(() => {
      if (!el7.src || el7.readyState >= 3 || el7.error) return;
      return new Promise<void>(resolve => {
        const done = () => {
          el7.removeEventListener('canplay', done);
          el7.removeEventListener('error', done);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, 12000);
        el7.addEventListener('canplay', done);
        el7.addEventListener('error', done);
      });
    });
  }
  /** 從曲目清單的第 idx 首開始播（淡入 fadeIn = true；接續播放時直接以目前音量接上） */
  private start(cue: number, idx: number, gain: number, fade = FADE) {
    const C = MUSIC_CUES[cue]; if (!C) return;
    const list = C.list;
    // 下一首找不到檔案：跳過它（全部都找不到就算了）
    for (let k = 0; k < list.length; k++) {
      const key = list[(idx + k) % list.length];
      if (this.missing.has(key) && list.length > 1) continue;
      let el: HTMLAudioElement | null = this.pre[key];
      if (!el) el = this.make(key);
      if (!el) return;
      delete this.pre[key];
      STALL.tag('music.start ' + key + ' rs' + el.readyState);
      void this.loadSrc(el, key);      // 第 42.13 版：還沒開始下載的曲子：現在下載（載好會自動開始播）
      try { el.currentTime = 0; } catch { /* 還沒載入：從頭播 */ }
      el.volume = 0;
      const ix = (idx + k) % list.length;
      el.loop = !C.once && (list.length <= 1 || (C.rep === 'last' && ix === list.length - 1));      // 單曲、或「依序播完、最後一首循環」的最後一首
      this.tracks.push({ el, gain, target: 1, cue, key, idx: ix, fade });
      if (!this.paused) { const p = el.play(); if (p && p.catch) p.catch(() => { /* 還沒有使用者操作或檔案不存在 */ }); }
      return;
    }
  }
  /** 輪流播放：這首播完了，接下一首（同一個配樂編號還在播的話） */
  private next(el: HTMLAudioElement) {
    const i = this.tracks.findIndex((t) => t.el === el);
    if (i < 0) return;
    const t = this.tracks[i];
    this.tracks.splice(i, 1); el.pause(); this.pre[t.key] = el;
    if (!t.handed && t.target > 0 && t.cue === this.cue && !MUSIC_CUES[t.cue]?.once) this.start(t.cue, this.nextIdx(t), t.gain);      // 沒來得及交叉淡換（例如長度未知）：直接接下一首
  }
  private nextIdx(t: Track) { const C = MUSIC_CUES[t.cue]; const n = C ? C.list.length : 1; return t.idx + 1 < n ? t.idx + 1 : C && C.rep === 'last' ? n - 1 : 0; }
  /** 切到第 n 號配樂（1～12）；0 = 淡出停止。level = 進場音量比例 */
  play(n: number, level = 1, fade = 0) {
    if (n !== this.cue) STALL.tag('music ' + n);
    if (n === this.cue) { this.level = level; for (const t of this.tracks) if (t.cue === n && !t.handed) t.target = 1; return; }      // 已經在播：不重啟
    const f = fade || (this.cue === 1 ? FADE_FROM_04 : FADE);      // 從 04 離開：約 1 秒（04 還在淡入也一樣，從目前音量淡出）
    this.cue = n; this.level = level;
    for (const t of this.tracks) { t.target = 0; t.fade = f; }
    if (!n || !MUSIC_CUES[n]) return;
    this.start(n, 0, 0, f);
  }
  /** 第 44.33 版（使用者的 BGM 規格 §4-12）：ANZU 被擊墜：目前這首照常播，但不再安排交替循環的下一首 */
  holdLoop() { for (const t of this.tracks) if (t.cue === this.cue) { t.handed = true; t.el.loop = false; } }
  stop() { this.play(0); }
  /** 立刻停止（不淡出）：任務結束、畫面全黑的那一刻 */
  cut() { this.cue = 0; for (const t of this.tracks) { t.el.pause(); this.pre[t.key] = t.el; } this.tracks.length = 0; }
  /** 無線電核心台詞播出中：壓低音樂 */
  setDuck(on: boolean) { this.duckTarget = on ? 0.5 : 1; }
  setPaused(p: boolean) {
    if (p === this.paused) return; this.paused = p;
    for (const t of this.tracks) { if (p) t.el.pause(); else { const pr = t.el.play(); if (pr && pr.catch) pr.catch(() => {}); } }
  }
  /** 使用者第一次操作後呼叫：瀏覽器這時才允許播放 */
  unlock() { if (!this.paused) for (const t of this.tracks) if (t.el.paused && t.target > 0) { const p = t.el.play(); if (p && p.catch) p.catch(() => {}); } }
  update(dt: number) {
    this.duck += (this.duckTarget - this.duck) * Math.min(1, dt * (this.duckTarget < this.duck ? 6 : 2));
    this.full = this.fullTarget > this.full ? Math.min(1, this.full + dt / 2) : Math.max(0, this.full - dt / 4);      // 進：2 秒；退回設定值：4 秒（第 44.34 版使用者指定）
    // 只播一次的配樂：問 onCueEnd 要接哪一號、淡換幾秒；剩下的秒數等於淡換秒數時開始（第 44.34 版：09 播完回 04 用 10 秒）
    for (const t of [...this.tracks]) {
      if (t.handed || t.target <= 0 || t.cue !== this.cue || !MUSIC_CUES[t.cue]?.once) continue;
      const d = t.el.duration; if (!isFinite(d) || d < 20) continue;
      const left = d - (t.el.currentTime || 0);
      if (left > 12) continue;
      const r = this.onCueEnd ? this.onCueEnd(t.cue) : 0;
      const n = Array.isArray(r) ? r[0] : r, f = Array.isArray(r) ? r[1] : XFADE;
      if (left <= f) { t.handed = true; if (n && n !== t.cue) this.play(n, 1, Math.max(0.5, left)); }
    }
    // 同一個配樂裡的下一首：這首剩 XFADE 秒時開始交叉淡換（單曲循環的不用）
    for (const t of [...this.tracks]) {
      if (t.handed || t.target <= 0 || t.el.loop || t.cue !== this.cue) continue;
      const d = t.el.duration;
      if (isFinite(d) && d > XFADE * 2 && d - (t.el.currentTime || 0) <= XFADE) {
        t.handed = true;
        if (MUSIC_CUES[t.cue]?.once) continue;
        t.target = 0; t.fade = XFADE; this.start(t.cue, this.nextIdx(t), 0, XFADE);
      }
    }
    for (let i = this.tracks.length - 1; i >= 0; i--) {
      const t = this.tracks[i];
      const step = dt / (t.fade || FADE);
      t.gain = t.target > t.gain ? Math.min(t.target, t.gain + step) : Math.max(t.target, t.gain - step);
      if (t.target === 0 && t.gain <= 0) { t.el.pause(); this.pre[t.key] = t.el; this.tracks.splice(i, 1); continue; }
      let vol = this.volume;
      if (this.full > 0) vol = vol + (1 - vol) * this.full;
      const v = Math.max(0, Math.min(1, vol * this.master * this.deaf * this.intro * t.gain * (t.target > 0 ? (this.duck + (1 - this.duck) * this.full) * this.level : 1)      /* 第 44.40 版（使用者指定）：墜機動畫期間台詞不壓低音樂 */));
      if (Math.abs(t.el.volume - v) > 0.004) t.el.volume = v;
    }
  }
  get playing() { const t = this.tracks.find((x) => x.target > 0); return t ? !t.el.paused : false; }
}
