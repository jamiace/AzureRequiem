import { clamp } from '../core/math';
import { cachedBuffer } from '../core/assetCache';
import { COMMON } from '../data/common';
import sEngine from '../../assets/sfx/loop_engine.mp3';
import sWind from '../../assets/sfx/loop_wind.mp3';
import sAb from '../../assets/sfx/loop_ab.mp3';
import sGunLoop from '../../assets/sfx/loop_gun.mp3';
import sLockBeep from '../../assets/sfx/loop_lockbeep.mp3';
import sLockTone from '../../assets/sfx/loop_locktone.mp3';
import sAlarm from '../../assets/sfx/loop_alarm.mp3';
import sAlarm1 from '../../assets/sfx/loop_alarm1.mp3';
import sAlarm2 from '../../assets/sfx/loop_alarm2.mp3';
import sAlarm3 from '../../assets/sfx/loop_alarm3.mp3';
import sGunTail from '../../assets/sfx/gun_tail.mp3';
import sGunBurst from '../../assets/sfx/gun_burst.mp3';
import sLaunch from '../../assets/sfx/launch.mp3';
import sAbKick from '../../assets/sfx/ab_kick.mp3';
import sExplBig from '../../assets/sfx/expl_big.mp3';
import sExplSmall from '../../assets/sfx/expl_small.mp3';
import sHit from '../../assets/sfx/hit.mp3';
import sSpark from '../../assets/sfx/spark.mp3';
import sFlare from '../../assets/sfx/flare.mp3';
import sRadio from '../../assets/sfx/radio.mp3';
import sPullUp from '../../assets/sfx/v_pullup.mp3';
import sTerrain from '../../assets/sfx/v_terrain.mp3';
import sMissile from '../../assets/sfx/v_missile.mp3';
import sSelect from '../../assets/sfx/select.mp3';
import sSelect2 from '../../assets/sfx/select2.mp3';
import sTlsStart from '../../assets/sfx/tls_start.mp3';
import sTlsLoop from '../../assets/sfx/tls_loop.mp3';
import sTlsEnd from '../../assets/sfx/tls_end.mp3';
import sSonic from '../../assets/sfx/sonic_boom.mp3';      // 第 41.45 版：音爆（玩家提供的音檔，去掉開頭 0.33 秒的空白）。41.47：峰值正規化到 0.98（遊戲中最大音量）
import sStealth from '../../assets/sfx/stealth.mp3';      // 第 41.47 版：匿蹤（玩家提供的音檔）

const SAMPLES: Record<string, string> = {
  engine: sEngine, wind: sWind, ab: sAb, gunLoop: sGunLoop, lockBeep: sLockBeep, lockTone: sLockTone, alarm: sAlarm, alarm1: sAlarm1, alarm2: sAlarm2, alarm3: sAlarm3,
  gunTail: sGunTail, gunBurst: sGunBurst, launch: sLaunch, abKick: sAbKick, explBig: sExplBig, explSmall: sExplSmall,
  hit: sHit, spark: sSpark, flare: sFlare, radio: sRadio, pullUp: sPullUp, terrain: sTerrain, missile: sMissile, select: sSelect, select2: sSelect2,
  tlsStart: sTlsStart, tlsLoop: sTlsLoop, tlsEnd: sTlsEnd, sonicBoom: sSonic, cloak: sStealth,
};
/** 可由玩家以自己的音檔取代的音效 */
const SLOT_LABELS: Record<string, string> = {
  engine: '飛行聲（循環，預設）', engine_fa18: '飛行聲：F/A-18', engine_f14a: '飛行聲：F-14', engine_f35c: '飛行聲：F-35', engine_f22a: '飛行聲：F-22', engine_su57: '飛行聲：Su-57',
  wind: '氣流（循環）', highG: 'High-G 氣流（循環）', psmIn: 'PSM 進入', ab: '後燃器（循環）', abKick: '後燃器點燃',
  gunLoop: '機砲連射（循環）', gunTail: '機砲收尾', gunBurst: '遠處機砲', launch: '飛彈發射', eml: '電磁砲（EML）射擊', tlsStart: '戰術雷射（TLS）開始照射', tlsLoop: '戰術雷射（TLS）照射中（循環）', tlsEnd: '戰術雷射（TLS）停止照射', sonicBoom: '音爆', cloak: '匿蹤目標從雷達上消失',
  explBig: '擊墜爆炸', explSmall: '飛彈空中爆炸', explHit: '飛彈命中目標', crash: '墜毀', hit: '自機被機砲擊中', hitMissile: '自機被飛彈擊中', spark: '機砲命中', flare: '熱焰彈',
  lockBeep: '鎖定中（循環）', lockTone: '鎖定完成（循環）', alarm: '飛彈來襲警報（循環；三段警報都沒有時才用）', alarm1: '飛彈來襲警報：距離遠（循環）', alarm2: '飛彈來襲警報：距離中等（循環）', alarm3: '飛彈來襲警報：距離危急（循環）',
  alertRadar: '警示音：被雷達照射（短音）', alertWarn: '警示音：被鎖定（短音）', alertMissile: '警示音：飛彈來襲（短音）', alertDanger: '警示音：飛彈逼近（短音）',
  missile: '飛彈來襲語音', pullUp: 'PULL UP 語音', outOfArea: '離開作戰區警告',
  select: '切換目標', select2: '切換兵裝（標準）', selectSp: '切換兵裝（特殊）', empty: '彈藥用盡', ready: '裝填完成',
  jetOther: '其他飛機的飛行聲（循環）', stall: '失速提示音', deny: '武器尚未就緒', warn: '警告提示音', victory: '任務成功', defeat: '任務失敗',
  pass: '敵機近距離掠過', passMissile: '飛彈掠過', radio: '無線電提示音', pauseOn: '暫停', pauseOff: '解除暫停', uiDecide: '選單：確定', uiMove: '選單：移動',
};
/** 匯入整個資料夾時，依檔名自動對應到音效欄位（先比對到的規則優先） */
const PACK_RULES: [RegExp, string][] = [
  [/Player_Engine.*=f14a/i, 'engine_f14a'], [/Player_Engine.*=f18f/i, 'engine_fa18'], [/Player_Engine.*=f35c/i, 'engine_f35c'], [/Player_Engine.*=pkfa/i, 'engine_su57'],
  [/Player_Engine.*=1925914845/i, 'engine_f22a'], [/Player_Engine.*=2722586591/i, 'engine'],
  [/Player_Air_Resistance_HiG/i, 'highG'], [/Player_Air_Resistance_COBRA_In/i, 'psmIn'],
  [/Player_Damage_Gun/i, 'hit'], [/Player_Damage_Missile.*behind/i, 'hitMissile'],
  [/EXP_TARGET_Air_NORMAL/i, 'explBig'], [/EXP_MSL_Air/i, 'explSmall'], [/EXP_MSL_Hit_TARGET/i, 'explHit'], [/EXP_CRASH \{r\}|EXP_CRASH\.wav|EXP_CRASH \{/i, 'crash'],
  [/HUD_MISL_ALERT_RADER/i, 'alertRadar'], [/HUD_MISL_ALERT_WARNING_Play/i, 'alertWarn'], [/HUD_MISL_ALERT_CAUTION/i, 'alertMissile'], [/HUD_MISL_ALERT_DANGER/i, 'alertDanger'],
  [/HUD_ALERT_OUT_OF_AREA/i, 'outOfArea'],
  [/HUD_WEAPON_SELECT_NORMAL/i, 'select2'], [/HUD_WEAPON_SELECT_SPECIAL/i, 'selectSp'], [/HUD_WEAPON_EMPTY/i, 'empty'], [/HUD_WEAPON_READY/i, 'ready'],
  [/UI_Select_Move/i, 'select'], [/UI_Pause_On/i, 'pauseOn'], [/UI_Pause_Off/i, 'pauseOff'], [/^UI_Decide/i, 'uiDecide'], [/UI_3_Cursor_Move/i, 'uiMove'],
  [/Pass_All.*SoundType=Side\]/i, 'pass'], [/Pass_Missile/i, 'passMissile'],
];
const ENGINE_BY_MODEL: Record<string, string> = { fa18e: 'engine_fa18', fa18f: 'engine_fa18', f14a: 'engine_f14a', f35c: 'engine_f35c', f22a: 'engine_f22a', su57: 'engine_su57' };
const DB = 'azr-sfx';
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function idbAll(): Promise<Record<string, ArrayBuffer>> {
  const db = await idb(); const out: Record<string, ArrayBuffer> = {};
  await new Promise<void>((res, rej) => { const tx = db.transaction('files'), st = tx.objectStore('files'), c = st.openCursor(); c.onsuccess = () => { const cur = c.result; if (cur) { out[String(cur.key)] = cur.value; cur.continue(); } else res(); }; c.onerror = () => rej(c.error); });
  return out;
}
async function idbPut(key: string, val: ArrayBuffer | null) {
  const db = await idb();
  await new Promise<void>((res, rej) => { const tx = db.transaction('files', 'readwrite'); if (val) tx.objectStore('files').put(val, key); else tx.objectStore('files').delete(key); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
}
/** 受「戰鬥音效音量」控制的音效 */
const COMBAT = new Set(['eml', 'tlsStart', 'tlsEnd', 'gunTail', 'gunBurst', 'launch', 'explBig', 'explSmall', 'explHit', 'crash', 'hit', 'hitMissile', 'spark', 'flare', 'passMissile']);
/** 第 42.22 版（使用者回報：飛行音量調到 0 還聽得到飛行相關的聲音）：這些也算飛行聲，跟著飛行音量（原本音爆、敵機掠過算在戰鬥音效，PSM 進入、其他飛機的飛行聲不受飛行音量影響） */
const FLIGHT = new Set(['sonicBoom', 'pass', 'psmIn']);
/**
 * 距離衰減的參考距離（公尺）：在這個距離音量剩一半，之後大致隨距離快速下降。
 * 大爆炸傳得遠、機砲與火花傳得近。沒有列出的音效一律用 220。
 */
const REF_DIST: Record<string, number> = { sonicBoom: 1200, eml: 480, tlsStart: 420, tlsEnd: 300, explBig: 520, crash: 520, explSmall: 330, explHit: 330, launch: 210, gunBurst: 180, gunTail: 180, spark: 110, flare: 150, pass: 260, passMissile: 200 };
/** 距離音量：0 公尺 = 1；參考距離 = 0.5；1 公里約 0.1～0.3；3 公里以上幾乎聽不到 */
export const distanceGain = (dist: number, ref = 220) => 1 / (1 + Math.pow(Math.max(0, dist) / ref, 1.35));
const LOOPS = ['engine', 'wind', 'ab', 'gunLoop', 'lockBeep', 'lockTone', 'alarm', 'alarm1', 'alarm2', 'alarm3', 'highG'];

export interface AudioState {
  active: boolean; throttle: number; ab: boolean; abLevel: number; speed: number; g: number; highG: boolean; gun: boolean; laser?: boolean;
  locking: boolean; locked: boolean; missile: boolean; stall: boolean; pullUp: boolean;
  jetDist: number; jetClosing: number; jetPan: number;      // 最近的其他飛機：距離、接近速度、左右方位
  missileDist: number; lockedBy: number; lockingBy: number; psm: boolean; outOfArea: boolean;
}

/**
 * 音效引擎。全部使用內嵌的 CC0 實錄取樣（見 assets/sfx/CREDITS.md），只有失速與按鍵提示是柔和的合成正弦音。
 * 混音原則：各軌音量保守、總輸出先經高頻衰減再進壓縮器，避免刺耳與破音。
 */
export interface PausablePlayback {
  stop(): void;
  setPaused(paused: boolean): void;
  /** 第 45.16 版：播放中改變速度（除錯面板的世界速度：語音跟著變快變慢） */
  setRate?(rate: number): void;
}

/** Web Audio 的 BufferSource 只能啟動一次；續播時從音檔中的原位置建立新來源。 */
function playBuffer(ctx: AudioContext, buffer: AudioBuffer, rate: number, connect: (source: AudioBufferSourceNode, now: number, offset: number) => void, onEnd?: () => void): PausablePlayback {
  let source: AudioBufferSourceNode | null = null;
  let offset = 0, startedAt = 0, finished = false;
  const detach = () => {
    if (!source) return;
    const node = source; source = null;
    node.onended = null;
    node.stop(); node.disconnect();
  };
  const finish = () => { finished = true; onEnd?.(); };
  const start = () => {
    if (offset >= buffer.duration) { finish(); return; }
    const node = ctx.createBufferSource(); node.buffer = buffer; node.playbackRate.value = rate;
    source = node; startedAt = ctx.currentTime;
    connect(node, startedAt, offset);
    node.onended = () => {
      if (source !== node) return;
      source = null; node.disconnect(); finish();
    };
    node.start(startedAt, offset);
  };
  start();
  return {
    stop() { finished = true; detach(); },
    setRate(r) {
      r = Math.max(0.01, r); if (Math.abs(r - rate) < 1e-4) return;
      if (source) { offset += Math.max(0, ctx.currentTime - startedAt) * rate; startedAt = ctx.currentTime; source.playbackRate.value = r; }
      rate = r;
    },
    setPaused(paused) {
      if (finished) return;
      if (paused && source) {
        offset += Math.max(0, ctx.currentTime - startedAt) * rate;
        detach();
        if (offset >= buffer.duration) finish();
      } else if (!paused && !source) start();
    },
  };
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  /** 單發音效的匯流排（第 41.9 版）：結算前要「瞬間停止所有音效」時，整條換掉，正在播的爆炸聲等一起消失 */
  private bus!: GainNode;
  private buf: Record<string, AudioBuffer> = {};
  private loops: Record<string, { src: AudioBufferSourceNode; gain: GainNode }> = {};
  /**
   * 第 41.42 版：戰術雷射照射聲改用玩家提供的音檔（assets/sfx/tls_loop.mp3）。檔案本身包含「啟動」段，所以不再另外播 tlsStart。
   * 每次開始照射都從頭播一次（前 1.2 秒是啟動段），之後在 loopStart～結尾之間無縫循環（交叉淡化已預先做進檔案）；
   * 照射結束時淡出（約 0.5 秒）再停止。
   */
  private tls: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private tlsOn = false;
  /** 檔案中循環段的長度（樣本數 473607 @ 44.1 kHz）；從檔尾往回算，避免 mp3 開頭的編碼延遲造成偏移 */
  private static readonly TLS_LOOP_SEC = 473607 / 44100;
  private tlsStartBurst() {
    const ctx = this.ctx, b0 = this.buf.tlsLoop; if (!ctx || !b0) return;
    this.tlsStopBurst(0.02);
    const b = this.trimPad(b0), src = ctx.createBufferSource(); src.buffer = b; src.loop = true;
    if (!this.custom.has('tlsLoop') && b.duration > AudioEngine.TLS_LOOP_SEC + 0.3) { src.loopStart = b.duration - AudioEngine.TLS_LOOP_SEC; src.loopEnd = b.duration; }
    const g = ctx.createGain(), now = ctx.currentTime;
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(this.tlsLevel(), now + 0.015);
    src.connect(g); g.connect(this.master); src.start(now);
    this.tls = { src, gain: g };
  }
  private tlsStopBurst(fade = 0.5) {
    const ctx = this.ctx, t = this.tls; if (!ctx || !t) return;
    const now = ctx.currentTime, g = t.gain.gain;
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + fade);
    try { t.src.stop(now + fade + 0.05); } catch { /* 已停止 */ }
    t.src.onended = () => { try { t.src.disconnect(); t.gain.disconnect(); } catch { /* 已斷開 */ } };
    this.tls = null;
  }
  /**
   * 第 41.47 版：匿蹤啟動音（玩家提供的音檔）。距離越近越大聲：0 ft = 原音量，6,000 ft = -10 dB（中間以 dB 線性內插），
   *   6,000 ft 以外聽不見。依方位左右聲道。
   */
  playCloak(distFt: number, pan = 0) {
    const ctx = this.ctx; if (!ctx || ctx.state !== 'running' || distFt > 6000) return;
    const b = this.buf.cloak; if (!b) return;
    const vol = 1.5 * Math.pow(10, (-10 * Math.max(0, distFt) / 6000) / 20) * this.sfxVol * this.sv('cloak');      // 第 41.48 版：音量提高 50%
    const s = ctx.createBufferSource(); s.buffer = b;
    const g = ctx.createGain(); g.gain.value = vol; s.connect(g);
    if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1) * Math.min(1, distFt / 600); g.connect(p); p.connect(this.bus); } else g.connect(this.bus);
    s.start();
  }
  private tlsLevel() { return COMMON.tlsVolume * this.sfxVol * this.sv('tlsLoop'); }      // 第 41.45 版：音量可在參數調整 → 特殊兵裝 修改
  private jet: { src: AudioBufferSourceNode; gain: GainNode; pan: StereoPannerNode | null } | null = null;
  private lastBurst = 0;
  private t = 0;
  private abPrev = false; private gunPrev = false; private missilePrev = false;
  private abOffT = -99; private abKickT = -99;
  private voiceT = 0; private stallT = 0; private missileVoiceT = -99;
  private beepT = 0; private alarmPrev = ''; private psmPrev = false; private outT = 0; private engineKey = 'engine';
  volume = 0.7;
  flightVol = 0.2;       // 飛行音量倍率（引擎、氣流、後燃器）
  sfxVol = 0.5;          // 戰鬥音效音量倍率（機砲、飛彈、爆炸、撞擊）
  gunVol = 1.6;          // 自己的機砲音量倍率（設定頁）
  voiceVol = 1;
  /** 要播 PULL UP 前呼叫：讓無線電先停下，避免兩個人同時講話 */
  onUrgentVoice: (() => void) | null = null;
  ready = false;
  private custom = new Set<string>();

  /** 必須在使用者操作（點擊／按鍵）後呼叫 */
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    try {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      const ctx: AudioContext = new AC();
      this.ctx = ctx;
      this.master = ctx.createGain(); this.master.gain.value = this.volume * this.intro;
      const shelf = ctx.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 4500; shelf.gain.value = -6;      // 壓低高頻，聽感較不刺耳
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -20; comp.knee.value = 18; comp.ratio.value = 3.5; comp.attack.value = 0.006; comp.release.value = 0.28;
      // 第 45.29 版：damp = 淡水河口保衛戰 Hastur 的聽覺干擾（低通＋壓低音量；只影響音效與引擎聲，台詞直接接 comp 不受影響）
      this.damp = ctx.createBiquadFilter(); this.damp.type = 'lowpass'; this.damp.frequency.value = 20000; this.damp.Q.value = 0.5;
      this.dampG = ctx.createGain();
      // 45.51：deafG = Hastur 的聲音干擾（整個遊戲靜音：音效、引擎、台詞、介面音全部經過這裡；音樂是 HTMLAudio，另外由 MusicPlayer.deaf 壓）
      this.deafG = ctx.createGain(); this.deafG.gain.value = this.deafK;
      this.master.connect(this.damp); this.damp.connect(this.dampG); this.dampG.connect(shelf); shelf.connect(comp); comp.connect(this.deafG); this.deafG.connect(ctx.destination);
      this.bus = ctx.createGain(); this.bus.connect(this.master);
      this.comp = comp;
      // 音效在網頁載入階段就已經下載並解碼好（preload），這裡只需要把循環音軌接上
      if (this.preloaded) this.buildLoops(); else if (!this.preloading) this.preload();
    } catch { this.ctx = null; }
  }

  private decoder: BaseAudioContext | null = null;
  private comp: DynamicsCompressorNode | null = null;
  /** 下載並解碼一個錄音檔；不存在或無法解碼時回傳 null */
  /** 解碼一段已經下載好的語音（voice_pack.bin 裡切出來的檔案） */
  async decodeVoice(data: ArrayBuffer): Promise<AudioBuffer | null> {
    try { return await this.decode(data); } catch { return null; }
  }
  async loadVoice(url: string): Promise<AudioBuffer | null> {
    try { const r = await fetch(url); if (!r.ok) return null; return await this.decode(await r.arrayBuffer()); } catch { return null; }
  }
  /** 播放一段無線電錄音（不經過壓高頻的濾波，直接進壓縮器，人聲較清楚）；播完呼叫 onEnd */
  playVoice(b: AudioBuffer, vol: number, onEnd: () => void, rate = 1, glitch: boolean | number = false): PausablePlayback | null {
    if (!this.ctx || !this.comp || this.ctx.state !== 'running') return null;
    const ctx = this.ctx;
    const speed = clamp(rate, 0.4, 2.5);
    const g = ctx.createGain(); g.gain.value = vol;
    let input: AudioNode = g;
    let extra: PausablePlayback | null = null;
    let scheduleGate = (_now: number, _offset: number) => {};
    if (glitch) {
      const LV = Math.min(3, Math.max(1, glitch === true ? 1 : +glitch)), lv = (LV - 1) / 2;      // 第 41.66 版：干擾強度 1～3（核爆的電磁干擾是 3 倍）
      // 第 41.10 版：訊號很差的無線電（Tyrant 的遺言）——窄頻、破音、斷斷續續，底下一直有雜訊
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 520 + 480 * lv;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600 - 1000 * lv;
      const ws = ctx.createWaveShaper(); const cv = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; cv[i] = Math.tanh(x * 4 * LV) * 0.8; } ws.curve = cv;
      const gate = ctx.createGain();
      scheduleGate = (t0, offset) => {
        const dur = (b.duration - offset) / speed;
        gate.gain.cancelScheduledValues(t0);
        gate.gain.setValueAtTime(1, t0);
        for (let t = 0.15; t < dur; ) {
          t += (0.12 + Math.random() * 0.33) / (1 + 0.6 * (LV - 1)); const off = (0.04 + Math.random() * 0.14) * (1 + 0.75 * (LV - 1));
          gate.gain.setValueAtTime(1, t0 + t); gate.gain.linearRampToValueAtTime(Math.random() < 0.3 ? 0.25 : 0, t0 + t + 0.01);
          gate.gain.setValueAtTime(Math.random() < 0.3 ? 0.25 : 0, t0 + t + off); gate.gain.linearRampToValueAtTime(1, t0 + t + off + 0.01);
          t += off;
        }
      };
      input = hp; hp.connect(lp); lp.connect(ws); ws.connect(gate); gate.connect(g);
      extra = this.radioStatic(b.duration / speed + 0.3, vol * (1 + 0.9 * (LV - 1)));
    }
    g.connect(this.comp);
    const voice = playBuffer(ctx, b, speed, (source, now, offset) => { source.connect(input); scheduleGate(now, offset); }, onEnd);
    return {
      stop() { voice.stop(); extra?.stop(); },
      setPaused(paused) { voice.setPaused(paused); extra?.setPaused(paused); },
      setRate(r) { voice.setRate?.(r * speed); extra?.setRate?.(r); },
    };
  }
  /** 斷斷續續的無線電雜訊（訊號很差時墊在語音底下） */
  /** 第 43.12 版：震盪束方向鎖定時短促尖銳的兩聲鎖定蜂鳴 */
  lockTone() { this.beep(1850, 0.12, 0.09); this.beep(1850, 0.12, 0.09, 0.16); }
  /** fade（第 43.35 版）：一開始最強，之後越來越弱到結束（被震盪束打中、系統重開機到畫面恢復） */
  radioStatic(dur: number, vol = 1, fade = false): PausablePlayback | null {
    if (!this.ctx || !this.comp || this.ctx.state !== 'running') return null;
    const ctx = this.ctx, sr = ctx.sampleRate, n = Math.max(1, Math.round(sr * dur)), b = ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
    let lp = 0, crackle = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1; lp += 0.35 * (w - lp);
      if (Math.random() < 0.0009) crackle = 1; crackle *= 0.995;
      const swell = 0.55 + 0.45 * Math.sin(i / sr * 7.3) * Math.sin(i / sr * 2.1 + 1);
      const env = fade ? Math.pow(1 - i / n, 1.6) : 1;
      d[i] = (lp * 0.5 * swell + w * crackle * 0.9) * 0.6 * env;
    }
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 0.7;
    const g = ctx.createGain(); g.gain.value = vol * 0.55;
    bp.connect(g); g.connect(this.bus || this.comp);
    return playBuffer(ctx, b, 1, (source) => source.connect(bp));
  }
  /**
   * 任務成功的「叮」（第 41.10 版）：像微波爐結束的提示音，但低沉一些——
   * 一個平順的鐘聲（約 740 Hz，加一點 2 倍、2.76 倍的泛音），快起音、約 1.6 秒自然消失，音高不變、不往上飄。
   */
  private dingBuffer(): AudioBuffer {
    const ctx = this.ctx!, sr = ctx.sampleRate, n = Math.round(sr * 2.0), b = ctx.createBuffer(2, n, sr);
    const L = b.getChannelData(0), R = b.getChannelData(1), f = 740;
    for (let i = 0; i < n; i++) {
      const t = i / sr, att = Math.min(1, t / 0.006);
      const v = (Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.55) + 0.22 * Math.sin(2 * Math.PI * f * 2 * t) * Math.exp(-t / 0.25) + 0.08 * Math.sin(2 * Math.PI * f * 2.76 * t) * Math.exp(-t / 0.12) + 0.12 * Math.sin(2 * Math.PI * f * 0.5 * t) * Math.exp(-t / 0.4)) * att * 0.6;
      L[i] = v; R[i] = v;
    }
    return b;
  }
  /** 以錄音檔取代某個音效欄位（例如 PULL UP 語音） */
  setVoiceSample(slot: string, b: AudioBuffer) { this.buf[slot] = b; this.custom.add(slot); }
  private preloaded = false; private preloading: Promise<void> | null = null;
  private fromFolder = new Set<string>();
  private decode(data: ArrayBuffer): Promise<AudioBuffer> {
    // 還沒有使用者操作時不能啟動播放用的 AudioContext，所以用離線的 context 解碼（解出來的音訊可直接拿去播放）
    if (!this.ctx && !this.decoder) { const OC = (window as any).OfflineAudioContext || (window as any).webkitOfflineAudioContext; this.decoder = new OC(1, 1, 44100); }
    const ctx = (this.ctx || this.decoder)!;
    return new Promise<AudioBuffer>((res, rej) => { const p: any = ctx.decodeAudioData(data, res, rej); if (p && p.catch) p.catch(rej); });     // 同時支援回呼式與 Promise 式
  }
  private defaultSfxPack: Promise<Map<string, ArrayBuffer> | null> | null = null;
  private async decodeDefaultSample(sample: string) {
    if (sample.startsWith('pack:')) {
      const separator = sample.indexOf('#');
      const url = sample.slice(5, separator);
      this.defaultSfxPack ??= loadPack(url).then((pack) => {
        if (!pack) this.defaultSfxPack = null;
        return pack;
      });
      const file = sample.slice(separator + 1);
      const data = (await this.defaultSfxPack)?.get(file);
      if (!data) throw new Error('找不到預設音效 ' + file);
      return this.decode(data.slice(0));
    }
    const bin = atob(sample), arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return this.decode(arr.buffer);
  }
  /** 去掉頭尾的數位靜音（MP3 編碼器補的空白，最多各 0.08 秒），外部的循環檔才能無縫接回開頭 */
  private trimPad(b: AudioBuffer): AudioBuffer {
    const d = b.getChannelData(0), max = Math.floor(b.sampleRate * 0.08), th = 1e-4;
    let a = 0, e = d.length;
    while (a < max && a < d.length - 1 && Math.abs(d[a]) < th) a++;
    while (e > a + 1 && d.length - e < max && Math.abs(d[e - 1]) < th) e--;
    if (a === 0 && e === d.length) return b;
    const out = this.ctx!.createBuffer(b.numberOfChannels, e - a, b.sampleRate);
    for (let c = 0; c < b.numberOfChannels; c++) out.getChannelData(c).set(b.getChannelData(c).subarray(a, e));
    return out;
  }
  private makeLoop(k: string, custom = false) {
    const ctx = this.ctx!, old = this.loops[k];
    if (old) { try { old.src.stop(); } catch { /* 已停止 */ } old.src.disconnect(); old.gain.disconnect(); }
    const bk = k === 'engine' && this.buf[this.engineKey] ? this.engineKey : k;       // 引擎：有該機種的自訂音檔就用它
    if (!this.buf[bk]) return;
    if (bk !== k) custom = true;
    const rhythmic = k === 'lockBeep' || k.startsWith('alarm');
    const src = ctx.createBufferSource(); src.buffer = custom ? this.trimPad(this.buf[bk]) : this.seamless(this.buf[bk], rhythmic); src.loop = true;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(g); g.connect(this.master); src.start(0);
    this.loops[k] = { src, gain: g };
  }
  /**
   * 網頁載入時呼叫：把所有音效先下載、解碼好放在記憶體裡，遊戲進行中不再做任何下載。
   * 順序：預設音效 → sound/manifest.json 指定的音檔 → 玩家在這個瀏覽器手動匯入的音檔。
   * report(已完成, 總數) 用來更新載入畫面。
   */
  preload(report?: (done: number, total: number) => void): Promise<void> {
    if (this.preloading) return this.preloading;
    this.preloading = (async () => {
      let done = 0, total = Object.keys(SAMPLES).length;
      const tick = () => { done++; if (report) report(done, total); };
      await Promise.all(Object.keys(SAMPLES).map(async (k) => {
        try { this.buf[k] = await this.decodeDefaultSample(SAMPLES[k]); } catch { /* 解碼失敗就略過該音效 */ }
        tick();
      }));
      // 外部音效資料夾：sound/manifest.json 是「音效欄位 → 檔名」的對照表
      if (location.protocol !== 'file:') try {
        // 第 41.28 版：先讀打包好的 sound/sound_pack.bin（一個檔，格式同語音包：'ARVOICE1'、索引長度、索引 JSON、資料；
        //   裡面有 manifest.json 與所有音效檔）。沒有包才一個一個讀散檔（幾十個小檔，GitHub Pages 容易被擋）
        const pack = await loadPack('sound/sound_pack.bin');
        const getFile = async (name: string): Promise<ArrayBuffer | null> => {
          if (pack) { const b = pack.get(name); return b ? b.slice(0) : null; }
          const fr = await fetch('sound/' + encodeURIComponent(name)); return fr.ok ? await fr.arrayBuffer() : null;
        };
        const mb = pack ? pack.get('manifest.json') : null;
        const r = mb ? null : await fetch('sound/manifest.json', { cache: 'no-cache' });
        if (mb || (r && r.ok)) {
          const man = mb ? JSON.parse(new TextDecoder().decode(mb)) : await r!.json();
          // 每一項可以是檔名字串，或 { "file": 檔名, "volume": 音量倍率 }
          const fileOf = (v: any) => (typeof v === 'string' ? v : v && typeof v.file === 'string' ? v.file : '');
          for (const k of Object.keys(man)) { const v = man[k]; if (v && typeof v === 'object' && isFinite(+v.volume)) this.slotVol[k] = Math.max(0, +v.volume); }
          const list = Object.keys(man).filter((k) => fileOf(man[k]) && SLOT_LABELS[k]);
          total += list.length; if (report) report(done, total);
          await Promise.all(list.map(async (slot) => {
            try {
              const ab = await getFile(fileOf(man[slot]));
              if (ab) { this.buf[slot] = await this.decode(ab); this.custom.add(slot); this.fromFolder.add(slot); }
            } catch { /* 這個檔案不存在或無法解碼：沿用內建音效 */ }
            tick();
          }));
        }
      } catch { /* 沒有 sound 資料夾，或以 file:// 開啟（瀏覽器不允許讀取）：使用內建音效 */ }
      // 玩家先前在這個瀏覽器手動匯入的自訂音效（IndexedDB）
      try {
        const all = await idbAll();
        for (const k of Object.keys(all)) { try { this.buf[k] = await this.decode(all[k].slice(0)); this.custom.add(k); this.fromFolder.delete(k); } catch { /* 略過壞檔 */ } }
      } catch { /* 無法使用 IndexedDB */ }
      this.preloaded = true;
      if (this.ctx) this.buildLoops();
    })();
    return this.preloading;
  }
  /** 外部資料夾載入了幾個音效（供載入畫面與設定頁顯示） */
  folderCount() { return this.fromFolder.size; }
  /** 各音效欄位的音量倍率（sound/manifest.json 的 volume） */
  private slotVol: Record<string, number> = {};
  private sv(k: string) { return this.slotVol[k] ?? 1; }
  private buildLoops() {
    if (this.ready || !this.ctx) return;
    for (const k of LOOPS) this.makeLoop(k, this.custom.has(k));
    // 其他飛機的飛行聲：一條獨立的循環音軌，音量、左右方位與音調（都卜勒）每幀依最近的那架飛機更新
    try {
      const ctx = this.ctx!, b = this.buf.jetOther || this.buf.ab || this.buf.engine;
      if (b) {
        const src = ctx.createBufferSource(); src.buffer = this.custom.has(this.buf.jetOther ? 'jetOther' : this.buf.ab ? 'ab' : 'engine') ? b : this.seamless(b); src.loop = true;
        const g = ctx.createGain(); g.gain.value = 0;
        const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        src.connect(g); if (pan) { g.connect(pan); pan.connect(this.master); } else g.connect(this.master);
        src.start(0); this.jet = { src, gain: g, pan };
      }
    } catch { this.jet = null; }
    this.ready = true;
  }
  /** 出擊時依玩家機種選用對應的飛行聲 */
  setAircraft(modelAsset: string) {
    const key = ENGINE_BY_MODEL[modelAsset] || 'engine';
    if (key !== this.engineKey) { this.engineKey = key; if (this.ready) this.makeLoop('engine', this.custom.has('engine')); }
  }
  has(id: string) { return !!this.buf[id]; }
  /** 匯入一批音檔（例如整個資料夾）：依檔名規則自動對應欄位。回傳對應結果 */
  async importPack(files: File[]): Promise<{ file: string; slot: string; label: string; ok: boolean }[]> {
    const out: { file: string; slot: string; label: string; ok: boolean }[] = [];
    const used = new Set<string>();
    for (const f of files) {
      const rule = PACK_RULES.find(([re, slot]) => re.test(f.name) && !used.has(slot));
      if (!rule) continue;
      used.add(rule[1]);
      const ok = await this.setCustom(rule[1], await f.arrayBuffer());
      out.push({ file: f.name, slot: rule[1], label: SLOT_LABELS[rule[1]] || rule[1], ok });
    }
    return out;
  }
  slots() { return Object.keys(SLOT_LABELS).map((id) => ({ id, label: SLOT_LABELS[id], custom: this.custom.has(id) })); }
  /** 以玩家自己的音檔取代某個音效；傳入 null 則還原為內建 */
  async setCustom(id: string, data: ArrayBuffer | null): Promise<boolean> {
    try {
      if (data) { this.buf[id] = await this.decode(data.slice(0)); this.custom.add(id); }
      else { if (SAMPLES[id]) this.buf[id] = await this.decodeDefaultSample(SAMPLES[id]); else delete this.buf[id]; this.custom.delete(id); }
      if (this.ctx && this.ready) { if (LOOPS.includes(id)) this.makeLoop(id, !!data); if (id.startsWith('engine_')) this.makeLoop('engine', this.custom.has('engine')); }
      try { await idbPut(id, data); } catch { /* 只在這次工作階段有效 */ }
      return true;
    } catch { return false; }
  }
  preview(id: string) { this.sample(id, 0.7); }

  /** 把一段聲音做成無接縫循環：去掉編碼器在頭尾補的空白，再把尾段交叉淡入開頭（節拍型的提示音只去空白、不交叉淡化） */
  private seamless(b: AudioBuffer, rhythmic = false): AudioBuffer {
    const ctx = this.ctx!, sr = b.sampleRate, trim = Math.floor(sr * 0.05);
    const src = b.getChannelData(0), usable = src.length - trim * 2;
    const fade = rhythmic ? Math.floor(sr * 0.01) : Math.min(Math.floor(sr * 0.6), Math.floor(usable * 0.22)), n = usable - fade;
    if (n < sr * 0.2) return b;
    const out = ctx.createBuffer(1, n, sr), o = out.getChannelData(0);
    for (let i = 0; i < n; i++) o[i] = src[trim + i];
    for (let i = 0; i < fade; i++) {
      const t = i / fade;      // 等功率交叉淡化
      o[i] = src[trim + i] * Math.sin((t * Math.PI) / 2) + src[trim + n + i] * Math.cos((t * Math.PI) / 2);
    }
    return out;
  }

  /**
   * 立刻停止所有遊戲音效（任務結束畫面全黑時）：正在播的單發音效整條匯流排換掉，循環音（引擎、風聲、警報…）音量直接歸零。
   * 之後新播的音效（選單點擊等）照常。循環音在下一次出擊時由 update 依狀態重新拉起。
   */
  stopAll() {
    const ctx = this.ctx; if (!ctx || !this.bus) return;
    const now = ctx.currentTime, old = this.bus;
    old.gain.cancelScheduledValues(now); old.gain.setValueAtTime(old.gain.value, now); old.gain.linearRampToValueAtTime(0, now + 0.04);
    setTimeout(() => { try { old.disconnect(); } catch { /* 已斷開 */ } }, 200);
    this.bus = ctx.createGain(); this.bus.connect(this.master);
    for (const k of Object.keys(this.loops)) { const g = this.loops[k].gain.gain; g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + 0.04); }
    if (this.jet) { const g = this.jet.gain.gain; g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + 0.04); }
    this.tlsStopBurst(0.04); this.tlsOn = false;
  }
  /** 第 44.52 版：進入動畫時切掉正在播的單發音效（飛彈發射、爆炸、電磁砲、TLS……）；循環音（引擎、風聲）不動 */
  cutSfx() {
    const ctx = this.ctx; if (!ctx || !this.bus) return;
    const now = ctx.currentTime, old = this.bus;
    old.gain.cancelScheduledValues(now); old.gain.setValueAtTime(old.gain.value, now); old.gain.linearRampToValueAtTime(0, now + 0.05);
    setTimeout(() => { try { old.disconnect(); } catch { /* 已斷開 */ } }, 200);
    this.bus = ctx.createGain(); this.bus.connect(this.master);
    this.tlsStopBurst(0.05); this.tlsOn = false;
  }
  private deafG: GainNode | null = null; private deafK = 1;
  /** 45.51：聲音干擾的總音量倍率（0 = 完全無聲）。斷斷續續恢復時每幀呼叫，用很短的時間常數讓聲音「一下有一下沒有」 */
  setDeaf(k: number) {
    k = Math.max(0, Math.min(1, k)); if (Math.abs(k - this.deafK) < 0.005) return;
    this.deafK = k; if (!this.ctx || !this.deafG) return;
    this.deafG.gain.setTargetAtTime(k, this.ctx.currentTime, 0.012);
  }
  private damp: BiquadFilterNode | null = null; private dampG: GainNode | null = null; private dampK = 0;
  /** 第 45.29 版：聽覺干擾 0～1（0 = 正常；1 = 引擎聲幾乎聽不到、只剩悶悶的低頻） */
  setDampen(k: number) {
    k = Math.max(0, Math.min(1, k)); if (!this.ctx || !this.damp || !this.dampG || Math.abs(k - this.dampK) < 0.01) return;
    this.dampK = k; const now = this.ctx.currentTime;
    this.damp.frequency.setTargetAtTime(20000 * Math.pow(350 / 20000, k), now, 0.08);
    this.dampG.gain.setTargetAtTime(1 - 0.85 * k, now, 0.08);
  }
  setVolume(v: number) { this.volume = v; if (this.ctx) this.master.gain.value = v * this.intro; }
  /** 出擊時的淡入（0～1）：所有音效（含飛行聲）的總音量跟著從 0 漸漸開到設定值（第 41.11 版） */
  private intro = 1;
  setIntro(k: number) { k = Math.max(0, Math.min(1, k)); if (k === this.intro) return; this.intro = k; if (this.ctx) this.master.gain.value = this.volume * k; }
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); }

  /** 每幀依飛行與威脅狀態更新持續音 */
  update(dt: number, st: AudioState) {
    if (!this.ctx) return;
    this.t += dt;
    const now = this.ctx.currentTime, set = (p: AudioParam, v: number, tc = 0.1) => p.setTargetAtTime(v, now, tc);
    const L = this.loops;
    if (!st.active) {
      for (const k of Object.keys(L)) set(L[k].gain.gain, 0);
      if (this.jet) set(this.jet.gain.gain, 0);
      this.abPrev = false; this.gunPrev = false; this.missilePrev = false;
      // 第 41.45 版：空拍機模式、打靶場（持續音關閉）時，雷射照射聲照樣播（開始從頭播、結束淡出）
      if (st.laser && !this.tlsOn) this.tlsStartBurst();
      else if (!st.laser && this.tlsOn) this.tlsStopBurst(0.3);
      else if (st.laser && this.tls) set(this.tls.gain.gain, this.tlsLevel(), 0.05);
      this.tlsOn = st.laser;
      return;
    }
    const thr = clamp(st.throttle, 0, 1), sp = clamp(st.speed, 0, 1), gl = clamp((Math.abs(st.g) - 5) / 9, 0, 1);
    // 飛行聲：音調只做小幅變化（大幅變調會變尖）
    const fv = this.flightVol;
    if (L.engine) { set(L.engine.gain.gain, (0.22 + 0.2 * thr) * fv * this.sv(this.custom.has(this.engineKey) || this.buf[this.engineKey] ? this.engineKey : 'engine'), 0.25); set(L.engine.src.playbackRate, 0.92 + 0.16 * thr + 0.06 * sp, 0.4); }
    if (L.wind) { set(L.wind.gain.gain, (0.05 + 0.16 * sp + (st.highG ? 0.3 : 0.16 * gl)) * fv * this.sv('wind'), 0.2); set(L.wind.src.playbackRate, st.highG ? 0.8 : 0.95 + 0.2 * sp, 0.3); }
    // 後燃器：音量跟著點燃過程漸進，而不是瞬間切換
    if (L.ab) set(L.ab.gain.gain, 0.6 * clamp(st.abLevel, 0, 1) * fv * this.sv('ab'), 0.12);
    // 後燃器點燃的瞬間播一次。第 41.6 版：熄火不到 1.2 秒又點燃、或 2 秒內已經播過，就不再播（避免連續重播成一長串）
    if (st.ab && !this.abPrev && this.t - this.abOffT > 1.2 && this.t - this.abKickT > 2) { this.sample('abKick', 0.5 * fv); this.abKickT = this.t; }
    if (!st.ab && this.abPrev) this.abOffT = this.t;
    this.abPrev = st.ab;
    // 其他飛機的飛行聲：越近越大聲，從哪一側經過就在哪一側，接近時音調升高、遠離時降低
    if (this.jet) {
      set(this.jet.gain.gain, 1.1 * this.flightVol * this.sv('jetOther') * distanceGain(st.jetDist, 170), 0.08);
      set(this.jet.src.playbackRate, clamp(1 + (st.jetClosing / 340) * 0.45, 0.72, 1.4), 0.1);
      if (this.jet.pan) set(this.jet.pan.pan, clamp(st.jetPan, -1, 1), 0.08);
    }
    // 機砲：按住時循環連射聲，放開時接尾音
    if (L.gunLoop) set(L.gunLoop.gain.gain, st.gun ? 0.5 * this.sfxVol * this.gunVol * this.sv('gunLoop') : 0, 0.012);
    if (!st.gun && this.gunPrev) this.sample('gunTail', 0.45 * Math.min(2, this.gunVol));
    // 戰術雷射（第 41.42 版）：開始照射時從頭播（含啟動段），照射中循環，結束時淡出
    if (st.laser && !this.tlsOn) this.tlsStartBurst();
    else if (!st.laser && this.tlsOn) this.tlsStopBurst(0.5);
    else if (st.laser && this.tls) set(this.tls.gain.gain, this.tlsLevel(), 0.05);
    this.tlsOn = st.laser;
    this.gunPrev = st.gun;
    // 鎖定提示：鎖定中為斷續音、鎖定完成為連續音
    if (L.lockBeep) set(L.lockBeep.gain.gain, st.locking && !st.locked ? 0.22 * this.sv('lockBeep') : 0, 0.02);
    if (L.lockTone) set(L.lockTone.gain.gain, st.locked ? 0.2 * this.sv('lockTone') : 0, 0.02);
    if (L.highG) set(L.highG.gain.gain, st.highG ? 0.55 * fv * 2 * this.sv('highG') : 0, 0.12);
    if (st.psm && !this.psmPrev) this.sample('psmIn', 0.6);
    this.psmPrev = st.psm;
    // 警示音。若已載入「短音」型的自訂警示音，就依威脅程度以不同間隔重複播放；否則使用內建的循環警報
    // 飛彈來襲：有三段循環警報時，依最近一枚飛彈的距離切換（遠 → 中 → 危急），越近越緊張；此時短音只用於「被鎖定」類的警示
    const stages = !!(L.alarm1 || L.alarm2 || L.alarm3);
    const stage = !st.missile ? 0 : st.missileDist < COMMON.alarmNear ? 3 : st.missileDist < COMMON.alarmMid ? 2 : 1;
    if (stages) {
      // 某一段沒有檔案時，改用最接近的另一段
      const pick = stage === 0 ? '' : ([['alarm1', 'alarm2', 'alarm3'], ['alarm2', 'alarm3', 'alarm1'], ['alarm3', 'alarm2', 'alarm1']][stage - 1].find((k) => L[k]) || '');
      for (const k of ['alarm1', 'alarm2', 'alarm3']) if (L[k]) set(L[k].gain.gain, k === pick ? 0.42 * this.sv(k) : 0, 0.03);
      this.alarmPrev = pick;
    }
    const beeps = this.has('alertMissile') || this.has('alertDanger') || this.has('alertWarn');
    this.beepT -= dt;
    if (beeps && this.beepT <= 0) {
      if (st.missile && !stages) {
        const near = st.missileDist < 1300;
        this.sample(near && this.has('alertDanger') ? 'alertDanger' : this.has('alertMissile') ? 'alertMissile' : 'alertDanger', 0.7);
        this.alertPulseAt = performance.now();      // 第 45.20 版：畫面邊緣的紅色脈動跟著這一聲
        this.beepT = near ? 0.13 : st.missileDist < 2600 ? 0.26 : 0.45;
      } else if (st.lockedBy > 0 && this.has('alertWarn')) { this.sample('alertWarn', 0.6); this.beepT = 0.5; }
      else if (st.lockingBy > 0 && this.has('alertRadar')) { this.sample('alertRadar', 0.5); this.beepT = 1.0; }
    }
    this.outT -= dt;
    if (st.outOfArea && this.outT <= 0 && this.has('outOfArea')) { this.sample('outOfArea', 0.6); this.outT = 2.5; }
    // 飛彈來襲：持續警報 + 一開始的語音提示
    if (L.alarm) set(L.alarm.gain.gain, st.missile && !beeps && !stages ? 0.42 * this.sv('alarm') : 0, 0.03);
    this.missilePrev = st.missile;
    // PULL UP：重複播放警告（每 1.7 秒一次）；失速：柔和的雙音提示
    this.voiceT -= dt; this.stallT -= dt;
    if (st.pullUp && this.voiceT <= 0) { if (this.onUrgentVoice) this.onUrgentVoice(); if (!this.sample('pullUp', 0.75)) { this.beep(880, 0.12, 0.08); this.beep(880, 0.12, 0.08, 0.16); } this.voiceT = 1.8; }
    else if (st.stall && !st.pullUp && this.stallT <= 0) { if (!this.sample('stall', 0.14)) { this.beep(520, 0.16, 0.07); this.beep(520, 0.16, 0.07, 0.22); } this.stallT = 1.0; }
  }

  /** 第 45.20 版：最近一次飛彈警報嗶聲的時間（performance.now，毫秒） */
  alertPulseAt = -1e9;
  /** 播放取樣音效。dist = 聲源與玩家鏡頭的距離（公尺）：越遠越小聲、越悶；pan = 左右方位（-1 左、+1 右） */
  private sample(name: string, gain: number, rate = 1, dist = 0, pan = 0): boolean {
    const b = this.buf[name]; if (!b || !this.ctx) return false;
    const ctx = this.ctx;
    const vol = gain * this.sv(name) * (COMBAT.has(name) ? this.sfxVol : FLIGHT.has(name) ? this.flightVol : 1) * distanceGain(dist, REF_DIST[name] || 220);
    if (vol < 0.004) return true;                 // 太遠，聽不到就不播
    const s = ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    const g = ctx.createGain(); g.gain.value = vol;
    let node: AudioNode = s;
    if (dist > 150) {
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = clamp(12000 / (1 + dist / 450), 220, 12000);
      node.connect(f); node = f;
    }
    node.connect(g);
    if (pan && ctx.createStereoPanner && dist > 30) { const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1) * Math.min(1, dist / 200); g.connect(p); p.connect(this.bus); }
    else g.connect(this.bus);
    s.start();
    return true;
  }
  private beep(freq: number, dur: number, gain: number, delay = 0) {
    const ctx = this.ctx!; const now = ctx.currentTime + delay;
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = freq;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, now); g.gain.linearRampToValueAtTime(gain, now + 0.012); g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    o.connect(g); g.connect(this.bus); o.start(now); o.stop(now + dur + 0.02);
  }

  /**
   * 電磁砲的射擊聲（第 41.9 版，程式合成；sound/ 裡放 eml 檔就會改用你的檔案）：
   * 很重的槍聲——一開始一聲尖銳的爆裂（電弧放電），接著低沉的重擊（95 → 38 Hz 往下掉），一小段往下滑的電子嗡聲，最後是低頻的隆隆尾音。
   */
  /**
   * EML 發射音（第 41.10 版重做）：程式合成，不需要音檔。原本是「雜訊 + 正弦 + 鋸齒波」，鋸齒波的嗡嗡聲很廉價。
   * 改成像重型火砲的層次：
   *   1. 爆裂：只有 3 毫秒的高頻脈衝（超音速的「啪」）；
   *   2. 衝擊：低通雜訊 + 80→38 Hz 往下掉的低頻（胸口感覺到的「咚」）；
   *   3. 金屬餘韻：幾個不成倍數的高頻正弦，0.35 秒內消失（電磁加速軌道的金屬感，取代原本的鋸齒波）；
   *   4. 回音：低通雜訊的長尾巴，加上 0.16、0.34、0.55 秒的空曠回聲；
   *   最後用 tanh 輕微飽和，讓聲音更紮實。播放時再疊一層壓低音調的實錄爆炸聲（見 play 的 'eml'）。
   */
  private emlBuffer(): AudioBuffer {
    const ctx = this.ctx!, sr = ctx.sampleRate, n = Math.round(sr * 2.2), b = ctx.createBuffer(2, n, sr);
    const dry = new Float32Array(n);
    let ph = 0, lp = 0, lp2 = 0, hpPrev = 0, hpOut = 0, tl = 0, tl2 = 0;
    const ring = [[1840, 0.32], [2710, 0.22], [3965, 0.15], [5230, 0.09]];
    for (let i = 0; i < n; i++) {
      const t = i / sr, w = Math.random() * 2 - 1;
      // 1. 爆裂：高通過的雜訊脈衝
      hpOut = 0.92 * (hpOut + w - hpPrev); hpPrev = w;
      const crack = hpOut * Math.exp(-t / 0.003) * 1.6 + (i < sr * 0.0008 ? 1 : 0);
      // 2. 衝擊：低通雜訊 + 往下掉的低頻
      lp += 0.06 * (w - lp); lp2 += 0.06 * (lp - lp2);
      const f = 38 + 42 * Math.exp(-t / 0.06); ph += (2 * Math.PI * f) / sr;
      const thump = Math.sin(ph) * Math.exp(-t / 0.3) * 1.25 * Math.min(1, t / 0.002) + Math.sin(ph * 0.62) * Math.exp(-t / 0.5) * 0.6 * Math.min(1, t / 0.01) + lp2 * 6.5 * Math.exp(-t / 0.11);      // 加一層更低的次低頻，尾巴更長
      // 3. 金屬餘韻
      let met = 0; for (const [fr, a] of ring) met += Math.sin(2 * Math.PI * fr * t + fr) * a;
      met *= Math.exp(-t / 0.12) * 0.35 * Math.min(1, t / 0.004);
      // 4. 長尾巴（低通雜訊，慢慢消失）
      tl += 0.02 * (w - tl); tl2 += 0.02 * (tl - tl2);
      const tail = tl2 * 9 * Math.exp(-t / 0.7) * Math.min(1, t / 0.05);
      dry[i] = crack + thump + met + tail;
    }
    const L = b.getChannelData(0), R = b.getChannelData(1);
    const echo = [[0.16, 0.32, 0.6], [0.34, 0.2, 0.35], [0.55, 0.12, 0.25]];      // [延遲秒, 音量, 低通係數]
    const ech = echo.map(([d, a, k]) => { const o = Math.round(sr * d), out = new Float32Array(n); let y = 0; for (let i = o; i < n; i++) { y += k * (dry[i - o] - y); out[i] = y * a; } return out; });
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const l = dry[i] + ech[0][i] + ech[2][i] * 0.8, r = dry[i] + ech[1][i] + ech[2][i];
      L[i] = Math.tanh(l * 1.4); R[i] = Math.tanh(r * 1.4);
      peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    }
    const g = 0.95 / Math.max(1e-3, peak);
    for (let i = 0; i < n; i++) { L[i] *= g; R[i] *= g; }
    return b;
  }
  /**
   * 第 41.56 版：核爆的聲音（衝擊波到達時播放；k = 0.25～1，越近越大聲）：
   * 壓低音調的實錄爆炸聲（很長、很沉），疊上低沉的撞擊聲與音爆的「啪」
   */
  playNuke(k: number) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.sample('sonicBoom', 1.0 * k, 0.75);
    this.sample('explBig', 1.6 * k, 0.32);
    this.sample('crash', 1.2 * k, 0.45);
    this.sample('explBig', 1.0 * k, 0.24);
  }
  /**
   * 第 43.28 版（使用者指定）：ANZU 震盪束發射的聲音——不管多遠，玩家一定聽得到（不做距離衰減，只依方向左右聲道）：
   *   壓低音調的電磁砲聲＋很沉的爆炸聲＋音爆的「啪」
   */
  playShockwave(pan = 0) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    if (!this.buf.eml) this.buf.eml = this.emlBuffer();
    const p = Math.max(-0.6, Math.min(0.6, pan));
    this.sample('eml', 1.0, 0.62, 0, p);
    this.sample('explBig', 1.2, 0.4, 0, p);
    this.sample('sonicBoom', 0.8, 0.7, 0, p);
    this.sample('explBig', 0.8, 0.28, 0, p);
  }
  // ------------------------------------------------------------------ 第 44.98 版：ANZU 墜機動畫的聲音（程式合成）
  /**
   * 使用者指定：下降過程要有轟隆隆的引擎聲配合小小的爆炸聲；墜海時要有浪花的音效；隨鏡頭距離與經過要有一點都普勒效果與音量控制。
   *   循環音兩條：引擎的低沉轟鳴（夾雜斷續的喘振）、貼海滑行的水流沖刷聲；單發：落海的大水花、機翼／機頭拍水的水花、下降時的小爆炸。
   *   全部接在 master（不經過 bus：進動畫時 cutSfx 會換掉 bus）；音量依距離 1／(1＋d／700)，遠處加低通；
   *   都普勒：由 main 依鏡頭與 ANZU 的距離變化算出播放速率（限制在 ±25% 之內），循環音即時跟著變，單發音在發聲的那一刻套用。
   */
  private crashLoops: { eng: { s: AudioBufferSourceNode; g: GainNode; f: BiquadFilterNode; p: StereoPannerNode | null }; skim: { s: AudioBufferSourceNode; g: GainNode; f: BiquadFilterNode; p: StereoPannerNode | null } } | null = null;
  private loopBuf(seconds: number, gen: (t: number, w: number, st: number[]) => [number, number]): AudioBuffer {
    const ctx = this.ctx!, sr = ctx.sampleRate, n = Math.round(sr * seconds), fade = Math.round(sr * 0.08), b = ctx.createBuffer(2, n, sr);
    const L = b.getChannelData(0), R = b.getChannelData(1), st = new Array(16).fill(0);
    const tmpL = new Float32Array(n + fade), tmpR = new Float32Array(n + fade);
    for (let i = 0; i < n + fade; i++) { const [l, r] = gen(i / sr, Math.random() * 2 - 1, st); tmpL[i] = l; tmpR[i] = r; }
    for (let i = 0; i < n; i++) {
      // 頭尾交叉淡化，循環時接得起來
      const k = i < fade ? i / fade : 1;
      L[i] = tmpL[i] * k + (i < fade ? tmpL[n + i] * (1 - k) : 0);
      R[i] = tmpR[i] * k + (i < fade ? tmpR[n + i] * (1 - k) : 0);
    }
    let pk = 1e-6; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
    for (let i = 0; i < n; i++) { L[i] /= pk; R[i] /= pk; }
    return b;
  }
  /** 引擎的轟鳴：很低的嗡聲（諧波整數週期，循環不跳）＋棕色雜訊的隆隆聲＋不規則的喘振 */
  private crashEngineBuffer() {
    const T = 4, P2 = Math.PI * 2;
    return this.loopBuf(T, (t, w, st) => {
      st[0] += 0.02 * (w - st[0]); st[1] += 0.02 * (st[0] - st[1]);      // 隆隆聲
      const w2 = Math.random() * 2 - 1; st[2] += 0.02 * (w2 - st[2]); st[3] += 0.02 * (st[2] - st[3]);
      const surge = 0.65 + 0.35 * Math.sin(P2 * t * 3 / T) * Math.sin(P2 * t * 7 / T + 1.3);      // 喘振（忽大忽小）
      const hum = Math.sin(P2 * 41 * t) * 0.5 + Math.sin(P2 * 62 * t + 0.7) * 0.3 + Math.sin(P2 * 83 * t + 1.9) * 0.18 + Math.sin(P2 * 124 * t) * 0.08;
      st[4] += 0.15 * (w - st[4]);      // 一點點中頻的吼聲
      const roar = st[4] * (0.5 + 0.5 * Math.sin(P2 * t * 11 / T));
      const m = (hum * 0.55 + roar * 0.35) * surge;
      return [m + st[1] * 7, m + st[3] * 7];
    });
  }
  /** 貼海滑行的水流沖刷聲：帶通雜訊＋整數週期的起伏（浪一波一波打上來） */
  private crashSkimBuffer() {
    const T = 3, P2 = Math.PI * 2;
    return this.loopBuf(T, (t, w, st) => {
      st[0] += 0.35 * (w - st[0]); const hp = w - st[0];      // 去掉低頻
      st[1] += 0.25 * (hp - st[1]);
      const w2 = Math.random() * 2 - 1; st[2] += 0.35 * (w2 - st[2]); const hp2 = w2 - st[2]; st[3] += 0.25 * (hp2 - st[3]);
      st[4] += 0.03 * (w - st[4]);      // 低頻的水體翻攪
      const slosh = 0.6 + 0.4 * Math.sin(P2 * t * 5 / T) * Math.sin(P2 * t * 2 / T + 0.4);
      return [(st[1] * 1.0 + st[4] * 2.5) * slosh, (st[3] * 1.0 + st[4] * 2.5) * (1.2 - slosh * 0.4)];
    });
  }
  /** 水花：一開始的「嘩」（寬頻雜訊爆開）＋低沉的「咚」＋長長的水落下的沙沙聲 */
  private splashBuffer() {
    const ctx = this.ctx!, sr = ctx.sampleRate, n = Math.round(sr * 4.5), b = ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch); let lp = 0, lp2 = 0, hp = 0, ph = 0, pk = 1e-6;
      for (let i = 0; i < n; i++) {
        const t = i / sr, w = Math.random() * 2 - 1;
        lp += 0.05 * (w - lp); lp2 += 0.05 * (lp - lp2); hp += 0.5 * (w - hp);
        const f = 45 + 50 * Math.exp(-t / 0.08); ph += 2 * Math.PI * f / sr;
        const thump = (Math.sin(ph) * 0.9 + lp2 * 8) * Math.exp(-t / 0.25) * Math.min(1, t / 0.004);
        const burst = w * Math.exp(-t / 0.35) * Math.min(1, t / 0.01) * 0.8;
        const rain = (w - hp) * 0.9 * Math.min(1, t / 0.3) * Math.exp(-Math.max(0, t - 0.4) / 1.4) * (0.7 + 0.3 * Math.random());
        d[i] = thump + burst + rain; pk = Math.max(pk, Math.abs(d[i]));
      }
      for (let i = 0; i < n; i++) d[i] /= pk;
    }
    return b;
  }
  private cineGain(dist: number) { return 1 / (1 + dist / 700); }
  /** 動畫的單發音（不走一般音效的距離衰減，改用動畫專用的曲線） */
  crashOneShot(kind: 'splash' | 'slap' | 'pop', dist: number, pan: number, doppler: number, amt = 1) {
    const ctx = this.ctx; if (!ctx || ctx.state !== 'running') return;
    if (!this.buf.crSplash) this.buf.crSplash = this.splashBuffer();
    const r = (a: number, b: number) => a + Math.random() * (b - a);
    const name = kind === 'pop' ? 'explSmall' : 'crSplash';
    const b = this.buf[name]; if (!b) return;
    const base = kind === 'splash' ? 1.5 : kind === 'slap' ? 0.55 + 0.6 * amt : r(0.35, 0.6);
    const rate = (kind === 'splash' ? 0.8 : kind === 'slap' ? r(1.05, 1.3) : r(0.5, 0.72)) * doppler;
    const vol = base * this.cineGain(dist) * (kind === 'pop' ? this.sfxVol : 1);
    if (vol < 0.004) return;
    const s = ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = clamp(14000 / (1 + dist / 600), 300, 14000);
    const g = ctx.createGain(); g.gain.value = vol;
    s.connect(f); f.connect(g);
    if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1) * 0.8; g.connect(p); p.connect(this.master); } else g.connect(this.master);
    s.start();
  }
  /** 每一格更新循環音：engine／skim 0～1（強度），paused = 世界停住（暫停、鏡頭導演暫停）時靜音 */
  crashAudio(on: boolean, st: { engine: number; skim: number; dist: number; pan: number; doppler: number; paused: boolean }) {
    const ctx = this.ctx; if (!ctx) return;
    if (!on) {
      if (this.crashLoops) {
        const now = ctx.currentTime, L = this.crashLoops; this.crashLoops = null;
        for (const x of [L.eng, L.skim]) { x.g.gain.cancelScheduledValues(now); x.g.gain.setTargetAtTime(0, now, 0.15); setTimeout(() => { try { x.s.stop(); x.s.disconnect(); x.g.disconnect(); } catch { /* 已停 */ } }, 1500); }
      }
      return;
    }
    if (ctx.state !== 'running') return;
    if (!this.crashLoops) {
      if (!this.buf.crEngine) this.buf.crEngine = this.crashEngineBuffer();
      if (!this.buf.crSkim) this.buf.crSkim = this.crashSkimBuffer();
      const mk = (b: AudioBuffer) => {
        const s = ctx.createBufferSource(); s.buffer = b; s.loop = true;
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 8000;
        const g = ctx.createGain(); g.gain.value = 0;
        s.connect(f); f.connect(g);
        let p: StereoPannerNode | null = null;
        if (ctx.createStereoPanner) { p = ctx.createStereoPanner(); g.connect(p); p.connect(this.master); } else g.connect(this.master);
        s.start(0, Math.random() * b.duration);
        return { s, g, f, p };
      };
      this.crashLoops = { eng: mk(this.buf.crEngine), skim: mk(this.buf.crSkim) };
    }
    const now = ctx.currentTime, L = this.crashLoops, dg = this.cineGain(st.dist), lpf = clamp(12000 / (1 + st.dist / 500), 250, 12000);
    const set = (x: typeof L.eng, vol: number, rate: number, lp: number) => {
      x.g.gain.setTargetAtTime(st.paused ? 0 : vol, now, 0.08);
      x.s.playbackRate.setTargetAtTime(rate, now, 0.1);
      x.f.frequency.setTargetAtTime(lp, now, 0.1);
      if (x.p) x.p.pan.setTargetAtTime(clamp(st.pan, -1, 1) * 0.8, now, 0.1);
    };
    set(L.eng, 1.1 * st.engine * dg, st.doppler, lpf);
    set(L.skim, 0.9 * st.skim * dg, st.doppler * (0.9 + 0.2 * st.skim), lpf * 1.3);
  }
  /**
   * 第 45.03 版（實測證據：使用者 45.02 的幀時間紀錄，第一次電磁砲發射那一格 sim 79.5 ms）：程式合成的音效（電磁砲、ANZU 墜海的
   *   引擎轟鳴／浪花／滑行、勝利的「叮」）原本是第一次播放的那一刻才算，一次要幾十毫秒。出擊的讀取畫面裡先算好
   */
  prepareSynth() {
    if (!this.ctx) return;
    try {
      if (!this.buf.eml) this.buf.eml = this.emlBuffer();
      if (!this.buf.crSplash) this.buf.crSplash = this.splashBuffer();
      if (!this.buf.crEngine) this.buf.crEngine = this.crashEngineBuffer();
      if (!this.buf.crSkim) this.buf.crSkim = this.crashSkimBuffer();
      if (!this.buf.ding) this.buf.ding = this.dingBuffer();
    } catch (e) { console.warn('[audio] prepareSynth', e); }
  }
  play(name: string, dist = 0, pan = 0) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const r = (a: number, b: number) => a + Math.random() * (b - a);
    try {
      switch (name) {
        case 'sonicBoom': this.sample('sonicBoom', COMMON.boomVolume, 1, dist, pan); break;      // 第 41.48 版：音量降低 40%      // 第 41.45 版      // 第 41.45 版：匿蹤機從雷達上消失
        case 'gunFar': {      // 其他飛機的機砲：短促點放
          const n = performance.now(); if (n - this.lastBurst < 350) return; this.lastBurst = n;
          this.sample('gunBurst', 0.7, r(0.96, 1.04), dist, pan); break;
        }
        case 'launch': this.sample('launch', 0.9, r(0.96, 1.05), dist, pan); break;
        case 'eml': if (!this.buf.eml) this.buf.eml = this.emlBuffer(); this.sample('eml', 1.0, r(0.97, 1.03), dist, pan); this.sample('explSmall', 0.55, r(0.72, 0.8), dist, pan); this.sample('explBig', 0.5, r(0.55, 0.62), dist, pan); break;      // 疊兩層壓低音調的實錄爆炸聲：比較有重量、更震撼（第 41.10 版）
        case 'tlsStart': this.sample('tlsStart', 0.85, r(0.97, 1.03), dist, pan); break;
        case 'tlsEnd': this.sample('tlsEnd', 0.6, r(0.97, 1.03), dist, pan); break;
        case 'explosion': this.sample('explSmall', 0.9, r(0.92, 1.06), dist, pan); break;
        case 'explBig':      // 第 43.34 版：修正——呼叫端用 'explBig'（MPBM 大爆炸、Stingray 墜落、靶場），但這裡原本只有 'explosionBig'，所以完全沒聲音
        case 'explosionBig': this.sample('explBig', 1.0, r(0.94, 1.04), dist, pan); break;
        case 'hit': this.sample('hit', 0.9, r(0.94, 1.06)); break;
        case 'spark': this.sample('spark', 0.4, r(0.9, 1.15), dist, pan); break;
        case 'flare': this.sample('flare', 0.5, r(0.96, 1.06), dist, pan); break;
        case 'radio': this.sample('radio', 0.4); break;
        case 'select': this.sample('select', 0.5); break;
        case 'select2': this.sample('select2', 0.45); break;
        case 'selectSp': if (!this.sample('selectSp', 0.45)) this.sample('select2', 0.45); break;
        case 'empty': if (!this.sample('empty', 0.5)) this.beep(260, 0.14, 0.05); break;
        case 'ready': this.sample('ready', 0.35); break;
        case 'hitMissile': if (!this.sample('hitMissile', 0.9)) this.sample('hit', 0.9); break;
        case 'explHit': if (!this.sample('explHit', 0.9, r(0.95, 1.05), dist, pan)) this.sample('explSmall', 0.9, r(0.92, 1.06), dist, pan); break;
        case 'crash': if (!this.sample('crash', 1.0, 1, dist, pan)) this.sample('explBig', 1.0, 1, dist, pan); break;
        case 'pass': this.sample('pass', 0.8); break;
        case 'passMissile': if (!this.sample('passMissile', 0.8, 1, dist, pan)) this.sample('launch', 0.5, 1.7, dist, pan); break;
        case 'pauseOn': this.sample('pauseOn', 0.5); break;
        case 'pauseOff': this.sample('pauseOff', 0.5); break;
        case 'lockOn': break;       // 鎖定完成由連續音表現
        case 'click': if (!this.sample('uiDecide', 0.4)) this.beep(700, 0.05, 0.035); break;
        case 'deny': if (!this.sample('deny', 0.1)) this.beep(260, 0.14, 0.05); break;
        case 'warn': if (!this.sample('warn', 0.12)) { this.beep(620, 0.2, 0.06); this.beep(620, 0.2, 0.06, 0.28); } break;
        case 'victory': if (!this.buf.ding) this.buf.ding = this.dingBuffer(); this.sample('ding', 0.75); break;      // 第 41.10 版：MISSION ACCOMPLISHED 的「叮」（程式合成）      // 第 41.9 版：在 MISSION COMPLETE 出現時播，音量 0.12 → 0.5（原本和擊墜的爆炸聲同時播，被蓋掉）
        case 'defeat': if (!this.sample('defeat', 0.5)) [392, 330, 262].forEach((f, i) => this.beep(f, 0.6, 0.14, i * 0.24)); break;
      }
    } catch { /* 忽略音效錯誤 */ }
  }
}

/**
 * 第 41.28 版：讀打包檔（'ARVOICE1'、索引長度 uint32 LE、索引 JSON {files: [[檔名, 起點, 長度]]}、資料）。
 * 回傳 檔名 → 資料；沒有這個檔或格式不對回傳 null
 */
export async function loadPack(url: string): Promise<Map<string, ArrayBuffer> | null> {
  let buf: ArrayBuffer;
  try { const b = await cachedBuffer(url); if (!b) return null; buf = b; } catch { return null; }      // 第 42.13 版：本機有同一版就不重新下載（見 core/assetCache.ts）
  const u8 = new Uint8Array(buf);
  if (buf.byteLength < 12 || new TextDecoder().decode(u8.subarray(0, 8)) !== 'ARVOICE1') return null;
  const n = new DataView(buf).getUint32(8, true);
  let index: [string, number, number][];
  try { index = JSON.parse(new TextDecoder().decode(u8.subarray(12, 12 + n))).files; } catch { return null; }
  const base = 12 + n, m = new Map<string, ArrayBuffer>();
  for (const [f, o, l] of index) m.set(f, buf.slice(base + o, base + o + l));
  return m;
}

