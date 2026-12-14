import { STALL } from '../core/StallWatch';
import linesJson from '../../data/radio-lines.json';
import { cachedBuffer } from '../core/assetCache';
import type { Sim, SimEvent } from './Sim';
import type { Aircraft } from './Aircraft';
import type { AudioEngine, PausablePlayback } from '../audio/Audio';
import { Settings } from '../core/settings';
import { ARENA_HALF, arenaLimits } from '../world/terrain';
import { missionScript, lineIds } from './MissionScript';
import imgJ2 from '../../assets/portraits/j2.jpg';
import imgJ3 from '../../assets/portraits/j3.jpg';
import imgJ4 from '../../assets/portraits/j4.jpg';
import imgTY from '../../assets/portraits/ty.jpg';
import imgCB from '../../assets/portraits/cb.jpg';
import imgLG from '../../assets/portraits/lg.jpg';      // 第 44.25 版（使用者提供）：LUGAL、RAVEN 1 的頭像
import imgRV from '../../assets/portraits/rv.jpg';

export type Who = 'J2' | 'J3' | 'J4' | 'AW' | 'TY' | 'CB' | 'RV' | 'LG' | 'FC' | 'WN' | 'HS' | 'DF' | 'CT' | 'NS';      // 第 45.29 版（淡水河口保衛戰）：HS = Hastur（UFO-NULL，公開頻道）、DF = 河口防衛部隊、CT = 國際會議中心疏散通訊員、NS = 虛構新聞主播      // 第 43.12 版：LG = LUGAL（ANZU 艦長）、FC = ANZU 火控官、WN = 我方座艙的警告系統（合成女聲）      // 第 44.31 版：舊艦長 MONARCH（NW）拿掉了；RV = RAVEN 1（友軍偵察機，只在無線電出現）      // CB = Cerberus 中隊隊員
export interface RadioLine { w: Who | 'J1'; en: string; zh: string }
const LINES = linesJson as unknown as Record<string, RadioLine>;
const SLOT: Record<string, string> = { J2: 'wing1', J3: 'wing2', J4: 'wing3' };
const PORTRAIT_SRC: Record<string, string> = { J2: imgJ2, J3: imgJ3, J4: imgJ4, TY: imgTY, CB: imgCB, LG: imgLG, RV: imgRV };
/** 頭像優先從外部路徑載入（與遊戲檔案同一層的 head 資料夾），載入失敗才用內嵌的縮圖 */
const PORTRAIT_FILE: Record<string, string> = { J2: 'head/Joker_2.png', J3: 'head/Joker_3.png', J4: 'head/Joker_4.png', TY: 'head/Tyrant.png', CB: 'head/Cerberus_Pilot.png', LG: 'head/LUGAL.png', RV: 'head/RAVEN_1.png' };
/** 各角色的顯示名稱與性別 */
export const VOICE_CAST: Record<Who, { label: string; gender: 'f' | 'm' }> = {
  J2: { label: 'Lumen 2 Bishop', gender: 'm' },
  J3: { label: 'Lumen 3 King', gender: 'm' },
  J4: { label: 'Lumen 4 Vesper', gender: 'f' },
  AW: { label: 'Spoiler', gender: 'm' },
  TY: { label: 'Tyrant', gender: 'm' },
  CB: { label: 'Cerberus 隊員', gender: 'm' },
  RV: { label: 'RAVEN 1', gender: 'f' },      // 第 43.46 版（使用者指定）：RAVEN 1 是女性
  LG: { label: 'LUGAL', gender: 'm' },
  FC: { label: '火控官', gender: 'm' },
  WN: { label: '警告系統', gender: 'f' },
  HS: { label: 'Hastur', gender: 'm' },
  DF: { label: '河口防衛', gender: 'm' },
  CT: { label: '會議中心', gender: 'f' },
  NS: { label: '新聞主播', gender: 'f' },
};
/** Cerberus 隊員向長機（暴君）求救，暴君不屑地回應。兩句一組、連續播出 */
const CERB_PLEAS: { en: string; zh: string; ren: string; rzh: string; missile?: boolean }[] = [
  { en: "Cerberus Lead, he's on my six! I can't shake him!", zh: 'Cerberus 長機，他咬住我六點鐘了！我甩不掉！', ren: 'Then you were never worthy of the name.', rzh: '那你從來就配不上這個名字。' },
  { en: "Lead, I'm hit! Requesting cover!", zh: '長機，我中彈了！請求掩護！', ren: 'Cover? Cerberus does not carry the weak.', rzh: '掩護？Cerberus 不背負弱者。' },
  { en: 'Tyrant! Missile on me! Help!', zh: '暴君！飛彈追著我！救我！', ren: 'Do not beg on my frequency.', rzh: '別在我的頻道上乞求。', missile: true },
  { en: "Lead, please! I can't hold him off!", zh: '長機，拜託！我擋不住他！', ren: 'Good. Hold him still. You make fine bait.', rzh: '很好。把他拖住。你是不錯的誘餌。' },
  { en: "I'm losing control! Tyrant, respond!", zh: '我快失控了！暴君，請回答！', ren: 'Die quietly. You are disturbing the hunt.', rzh: '安靜地死。你打擾到狩獵了。' },
];

/** 錄音檔的發話者前綴 */
export const VOICE_PREFIX: Record<string, string> = { AW: 'AWACS', J2: 'BISHOP', J3: 'KING', J4: 'VESPER', TY: 'TYRANT', CB: 'CERBERUS', RV: 'RAVEN', LG: 'LUGAL', FC: 'FIRECONTROL', WN: 'WARNING', HS: 'HASTUR', DF: 'DEFENSE', CT: 'CENTER', NS: 'NEWS' };
/**
 * 把一句台詞切成數段，英文與中文一定成對：
 * 只有在英文與中文的句數相同時才分段（逐句對應，太短的相鄰句子兩邊一起合併）；句數不同就整句一起顯示，由 HUD 自動換行。
 */
export function splitLine(en: string, zh: string): { en: string; zh: string }[] {
  const es = (en.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [en]).map((x) => x.trim()).filter(Boolean);
  const zs = (zh.match(/[^。！？]+[。！？]+|[^。！？]+$/g) || [zh]).map((x) => x.trim()).filter(Boolean);
  if (es.length !== zs.length || es.length <= 1) return [{ en, zh }];
  const out: { en: string; zh: string }[] = [];
  for (let i = 0; i < es.length; i++) {
    const last = out[out.length - 1];
    if (last && (last.en + ' ' + es[i]).length <= 44) { last.en += ' ' + es[i]; last.zh += zs[i]; }
    else out.push({ en: es[i], zh: zs[i] });
  }
  return out;
}
/**
 * 沒有錄音檔的台詞只顯示字幕（第 41.10j 版起不再用瀏覽器的語音合成）。第 41.6 版：過長的台詞一律分段顯示（英文與中文各自依句號、問號、驚嘆號斷句；單句還是太長就在逗號處再切），
 * 兩邊段數不同時，依各段在全句的位置比例對齊合併，讓每一段的英文與中文說的是同一件事。太短的相鄰段落合併。
 * （有錄音檔的台詞仍照錄音檔的分段：見 splitLine 與 voiceFile）
 */
const EN_MAX = 64, ZH_MAX = 26;
function piecesEn(t: string): string[] {
  const ss = (t.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [t]).map((x) => x.trim()).filter(Boolean);
  const out: string[] = [];
  for (const x of ss) {
    if (x.length <= EN_MAX) { out.push(x); continue; }
    const cl = x.split(/(?<=[,;:])\s+|\s+(?=—)|(?<=—)\s*/).filter(Boolean);
    let cur = '';
    for (const c of cl) { if (cur && (cur + ' ' + c).length > EN_MAX) { out.push(cur); cur = c; } else cur = cur ? cur + ' ' + c : c; }
    if (cur) out.push(cur);
  }
  return out;
}
function piecesZh(t: string): string[] {
  const ss = (t.match(/[^。！？]+[。！？]+[」』）]*|[^。！？]+$/g) || [t]).map((x) => x.trim()).filter(Boolean);
  const out: string[] = [];
  for (const x of ss) {
    if (x.length <= ZH_MAX) { out.push(x); continue; }
    const cl = x.split(/(?<=[，；：、])/).filter(Boolean);
    let cur = '';
    for (const c of cl) { if (cur && (cur + c).length > ZH_MAX) { out.push(cur); cur = c; } else cur += c; }
    if (cur) out.push(cur);
  }
  return out;
}
/** 把 list 合併成 n 段：分界點依 target（0～1 的累積比例）挑最接近的位置 */
/** 比對比例用的「份量」：英文算字母數；中文算漢字數，夾在中文裡的英文字母只算三分之一 */
const wEn = (x: string) => (x.match(/[A-Za-z0-9]/g) || []).length || 1;
const wZh = (x: string) => (x.match(/[\u3400-\u9fff]/g) || []).length + 0.35 * (x.match(/[A-Za-z0-9]/g) || []).length || 1;
function groupTo(list: string[], target: number[], join: string, wf: (x: string) => number): string[] {
  const tot = list.reduce((a, x) => a + wf(x), 0) || 1;
  const cum: number[] = []; let c = 0; for (const x of list) { c += wf(x); cum.push(c / tot); }
  const cuts: number[] = []; let from = 0;
  for (const f of target) {
    let best = -1, bd = 1e9;
    for (let i = from; i < list.length - 1 - (target.length - 1 - cuts.length); i++) { const d = Math.abs(cum[i] - f); if (d < bd) { bd = d; best = i; } }
    if (best < 0) break;
    cuts.push(best); from = best + 1;
  }
  const out: string[] = []; let st = 0;
  for (const k of [...cuts, list.length - 1]) { out.push(list.slice(st, k + 1).join(join)); st = k + 1; }
  return out;
}
export function splitSpeech(en: string, zh: string): { en: string; zh: string }[] {
  if (en.length <= EN_MAX && zh.length <= ZH_MAX) return [{ en, zh }];
  let A = piecesEn(en), B = piecesZh(zh || en);
  if (A.length !== B.length) {
    const fr = (l: string[], wf: (x: string) => number) => { const tot = l.reduce((a, x) => a + wf(x), 0) || 1; let c = 0; return l.slice(0, -1).map((x) => (c += wf(x)) / tot); };
    if (A.length > B.length) A = groupTo(A, fr(B, wZh), ' ', wEn); else B = groupTo(B, fr(A, wEn), '', wZh);
  }
  const n = Math.min(A.length, B.length);
  const out: { en: string; zh: string }[] = [];
  for (let i = 0; i < n; i++) {
    const last = out[out.length - 1];
    if (last && (last.en + ' ' + A[i]).length <= 44 && (last.zh + B[i]).length <= 18) { last.en += ' ' + A[i]; last.zh += B[i]; }
    else out.push({ en: A[i], zh: B[i] });
  }
  return out.length ? out : [{ en, zh }];
}
/** 錄音檔名：發話者_編號.mp3；一句台詞分成多段時，每段一個檔案：發話者_編號_1.mp3、_2.mp3… */
export function voiceFile(w: string, id: string, part: number, parts: number) { return `${VOICE_PREFIX[w] || w}_${id}${parts > 1 ? '_' + (part + 1) : ''}.mp3`; }
export const ALL_LINES = LINES;
/** 第 41 版：Fox 呼叫與飛行姿態提醒（失速、掉速、恢復、機動）只有 25% 機率播出，把頻道留給劇情
 *  第 45.03 版（使用者指定）：被咬尾、僚機被咬尾、甩掉追兵也改成 25%（劇情台詞不變） */
const CHATTER = 0.25;

/** 任務腳本 chatter 區的一個群組（戰鬥中的通用台詞）：可改台詞、優先度、冷卻、機率，或 enabled: false 關掉 */
function chatter(key: string): any { const c = missionScript().chatter; return c && typeof c === 'object' ? c[key] : null; }

/** ok = 輪到這句時再確認一次「這件事還成立嗎」（第 41 版）：狀況已經結束（例如被咬尾的僚機已脫困、求救的隊員已被擊落）就整句丟掉 */
interface Item { id: string; range?: [number, number]; jump?: boolean; line: RadioLine; pr: number; t: number; name?: string; chain?: Item; story?: boolean; force?: boolean; ok?: () => boolean; glitch?: boolean; grp?: { fn: () => void; fired?: boolean }; onStart?: () => void; onDone?: () => void; keep?: boolean }      // grp（第 43 版）= 同一組劇情台詞共用：整組結束（說完、或被略過／過期）時呼叫一次 fn；glitch = 訊號很差（Tyrant 被擊落後的遺言）      // name = 指定顯示名稱；chain = 這句說完緊接著播的下一句

/**
 * 無線電系統：依戰況事件挑選台詞、排隊播放（一次一句）、播放 voice_pack.bin 裡的錄音，並提供字幕與頭像給 HUD。
 * 每句台詞只在對應事件真的發生時才會進佇列；各事件有冷卻時間，避免整隊搶話。
 */
export class Radio {
  current: { who: Who; name: string; en: string; zh: string; portrait: CanvasImageSource | null; until: number; glitch?: boolean; glitchLv?: number } | null = null;
  private curItem: Item | null = null;
  /** 正在播劇情核心台詞（配樂要壓低） */
  get storySpeaking() { return (!!this.current || !!this.pendPart || !!this.pendItem) && !!this.curItem && !!this.curItem.story && this.curItem.pr <= 1; }      // 句子之間的停頓也算（音樂不會在停頓時忽大忽小）
  private ended = false;
  private placeholder: HTMLCanvasElement | null = null;
  private queue: Item[] = [];
  private cd: Record<string, number> = {};
  private time = 0;
  private portraits: Record<string, HTMLImageElement> = {};
  private flags: Record<string, boolean> = {};
  private prev = { missiles: 0, missileT: 0, stalled: false, locked: 0, chased: false };
  /** 玩家上一次中彈的時間：剛中彈時不說「躲開了／威脅解除」 */
  private hitT = -99;
  private kills: number[] = [];
  private gap = 0;
  private timers: { at: number; fn: () => void; story?: boolean }[] = [];
  private portraitReady: Promise<void>[] = [];
  /** 錄音檔（voice/voice_pack.bin）：檔名 → 已解碼的音訊。有錄音就照原樣播放，沒有就只顯示字幕 */
  audio: Pick<AudioEngine, 'decodeVoice' | 'playVoice' | 'radioStatic' | 'setVoiceSample'> | null = null;
  private recorded = new Map<string, AudioBuffer>();
  /**
   * 第 44.05 版（記憶體統計：849 個語音全部解碼後常駐約 326 MB）：
   *   - 壓縮的語音包（約 24 MB）留著；劇情的一次性台詞（M1-／M2-／SCN- 開頭、警告系統除外）載入時不解碼，排進無線電時才解碼（播放前等它解完，字幕和聲音照樣同步）
   *   - 劇情一次性台詞講完之後逐句釋放（瀏覽器閒置的空檔一次釋放一句）；之後要再播（例如重新開始）就從壓縮包重新解碼
   *   - 戰鬥中反覆使用的台詞（ALL-、ACK- 等）與警告系統照舊常駐
   */
  private pack: { buf: ArrayBuffer; base: number; index: Map<string, [string, number, number]> } | null = null;
  private decoding = new Map<string, Promise<void>>();
  private releaseQ: string[] = [];
  private static oneShot(id: string, w: string) { return w !== 'WN' && /^(M1|M2|SCN)-/.test(id); }
  /** 這句的語音檔還沒解碼就開始解碼；回傳 true = 已經可以播（或包裡沒有這個檔，不必等） */
  private ensureVoice(id: string, w: string): boolean {
    const l = LINES[id]; if (!l || !this.pack || !this.audio) return true;
    const ps = splitLine(l.en, l.zh); let ready = true;
    for (let i = 0; i < ps.length; i++) {
      const f = voiceFile(w, id, i, ps.length);
      if (this.recorded.has(f)) { const k = this.releaseQ.indexOf(f); if (k >= 0) this.releaseQ.splice(k, 1); continue; }
      const e = this.pack.index.get(f); if (!e) continue;
      ready = false;
      if (!this.decoding.has(f)) {
        const pk = this.pack;
        this.decoding.set(f, this.audio.decodeVoice(pk.buf.slice(pk.base + e[1], pk.base + e[1] + e[2])).then((b) => { STALL.tag('decoded ' + f); if (b) this.recorded.set(f, b); }).catch(() => undefined).finally(() => { this.decoding.delete(f); if (!this.recorded.has(f)) this.pack?.index.delete(f); }));
      }
    }
    return ready;
  }
  /**
   * 劇情一次性台詞講完：排進釋放佇列，瀏覽器閒置時逐句釋放
   * 第 44.09 版（記憶體統計：第二關魔王戰中解碼的劇情台詞 108 → 130 MB 一直變多）：
   *   原本只有「正常講完」的那句會釋放；排進佇列就先解碼、但之後被略過／過期／打斷／靜音丟掉的台詞永遠不會釋放。
   *   現在每講完一句，順便把「已解碼、但佇列、正在講、下一句都沒有用到」的劇情台詞一起排進釋放
   */
  private lazy = new Set<string>();
  private releaseLater(id: string, w: string) {
    if (!this.pack) return;
    if (Radio.oneShot(id, w)) {
      const l = LINES[id];
      if (l) { const ps = splitLine(l.en, l.zh); for (let i = 0; i < ps.length; i++) { const f = voiceFile(w, id, i, ps.length); if (this.pack.index.has(f) && !this.pinned.has(f) && !this.releaseQ.includes(f)) this.releaseQ.push(f); } }
    }
    const used = new Set<string>();
    const add = (it: Item | null | undefined) => {
      for (let n = 0; it && n < 8; n++, it = it.chain) {
        const l = LINES[it.id]; if (!l) continue;
        const ps = splitLine(l.en, l.zh); for (let i = 0; i < ps.length; i++) used.add(voiceFile(it.line.w, it.id, i, ps.length));
      }
    };
    for (const it of this.queue) add(it); add(this.curItem); add(this.pendItem);
    for (const f of this.recorded.keys()) if (this.lazy.has(f) && !used.has(f) && !this.pinned.has(f) && !this.releaseQ.includes(f)) this.releaseQ.push(f);
    this.pumpRelease();
  }
  private releasing = false;
  private pumpRelease() {
    if (this.releasing || !this.releaseQ.length) return;
    this.releasing = true;
    const ric: (cb: (d: { timeRemaining(): number }) => void) => void = (window as any).requestIdleCallback ? (cb) => (window as any).requestIdleCallback(cb, { timeout: 3000 }) : (cb) => setTimeout(() => cb({ timeRemaining: () => 5 }), 200);
    ric((d) => {
      this.releasing = false;
      { const f = this.releaseQ.shift(); if (f && this.curFiles().indexOf(f) < 0 && !this.pinned.has(f)) this.recorded.delete(f); }      // 第 44.09 版：戰鬥中瀏覽器幾乎沒有閒置空檔（等到逾時才呼叫，剩餘時間是 0），原本的「剩 2 毫秒以上才釋放」幾乎永遠不成立；刪一個項目本身很便宜，一次一句照樣放
      this.pumpRelease();
    });
  }
  private curFiles() { return this.parts.map((p) => p.file); }
  /**
   * 第 44.43 版（使用者指定：解碼全部在讀取畫面做完）：出擊的讀取畫面裡，把這一關所有劇情一次性台詞的語音先解碼，
   *   整場任務都留著（不再講完就釋放）；換到另一關時，上一關留著的才排進釋放。
   *   第一關：SCN- 開頭（約 45 MB），第二關：M2- 開頭（約 200 MB）。改掉了 44.05 版「排進無線電才解碼、講完就釋放」的做法
   */
  private pinned = new Set<string>();
  async prepareMission(prefixes: string[], report?: (done: number, total: number) => void) {
    const pk = this.pack; if (!pk || !this.audio) return;
    const want = new Set<string>();
    for (const id of Object.keys(LINES)) {
      if (!prefixes.some((x) => id.startsWith(x))) continue;
      const l = LINES[id]; if (!Radio.oneShot(id, l.w) && l.w !== 'WN') continue;      // 第 44.47 版：警告系統的倒數也在讀取畫面確認解碼好
      const ps = splitLine(l.en, l.zh); ps.forEach((_, i) => { const f = voiceFile(l.w, id, i, ps.length); if (pk.index.has(f)) want.add(f); });
    }
    for (const f of this.pinned) if (!want.has(f) && !this.releaseQ.includes(f)) this.releaseQ.push(f);
    this.pinned = want;
    for (const f of want) { const k = this.releaseQ.indexOf(f); if (k >= 0) this.releaseQ.splice(k, 1); }
    this.pumpRelease();
    const jobs = [...want].filter((f) => !this.recorded.has(f));
    let done = 0, next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const f = jobs[next++];
        const run = this.decoding.get(f);
        if (run) await run;
        else { const e = pk.index.get(f); if (e) { const b = await this.audio!.decodeVoice(pk.buf.slice(pk.base + e[1], pk.base + e[1] + e[2])); if (b) this.recorded.set(f, b); } }
        done++; if (report) report(done, jobs.length);
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    console.info('[voice] 任務語音預先解碼', want.size, '段（新解碼', jobs.length, '）');
  }
  private rec: PausablePlayback | null = null;
  private previewRec: PausablePlayback | null = null;
  private paused = false;
  recordedCount() { return this.recorded.size; }
  /** 語音檔從哪裡讀到的（設定頁顯示，方便確認部署有沒有生效） */
  voiceSrc: { from: 'pack' | 'none' | 'local'; bytes?: number; inPack?: number; note?: string } = { from: 'none' };
  /** 某個角色：有幾段有錄音／總共幾段 */
  recordedFor(w: string) {
    let have = 0, total = 0;
    for (const id of Object.keys(LINES)) {
      const l = LINES[id]; if (l.w !== w) continue;
      const ps = splitLine(l.en, l.zh);
      for (let i = 0; i < ps.length; i++) { total++; if (this.recorded.has(voiceFile(w, id, i, ps.length)) || this.pack?.index.has(voiceFile(w, id, i, ps.length))) have++; }
    }
    return { have, total };
  }
  /** 網頁載入時讀 voice/voice_pack.bin（語音工作室打包產生）。沒有這個檔：無線電只顯示字幕 */
  async preloadVoices(report?: (done: number, total: number) => void) {
    if (!this.audio) return;
    const files: string[] = [];
    for (const id of Object.keys(LINES)) {
      const l = LINES[id]; if (l.w === 'J1') continue;
      const ps = splitLine(l.en, l.zh);
      ps.forEach((_, i) => files.push(voiceFile(l.w, id, i, ps.length)));
    }
    files.push('WARN_PULL_UP.mp3');
    if (location.protocol === 'file:') { this.voiceSrc = { from: 'local', note: '直接開啟 index.html 時瀏覽器不允許讀取 voice 資料夾' }; if (report) report(1, 1); return; }
    if (!(await this.loadVoicePack(files, report))) { if (this.voiceSrc.from !== 'none' || !this.voiceSrc.note) this.voiceSrc = { from: 'none', note: '找不到 voice/voice_pack.bin' }; if (report) report(1, 1); console.info('[voice]', this.voiceSrc); }
  }
  /**
   * 讀 voice/voice_pack.bin（語音工作室的「打包」產生）：所有語音檔接成一個檔，只要下載一次。
   * 一次要求幾百個小檔，GitHub Pages 會擋掉（429）；打包後就沒有這個問題。
   * 格式：'ARVOICE1'、索引長度（uint32 LE）、索引 JSON {files: [[檔名, 起點, 長度]]}、資料。
   * 讀到就回傳 true（包裡沒有的台詞只顯示字幕）；沒有這個檔或格式不對回傳 false。
   */
  private async loadVoicePack(files: string[], report?: (done: number, total: number) => void): Promise<boolean> {
    let buf: ArrayBuffer;
    // cache: 'no-cache'：每次都向伺服器確認有沒有新版（沒變只回 304，不會重新下載）。
    // GitHub Pages 預設讓瀏覽器快取 10 分鐘，不這樣做的話重新上傳的語音包要等快取過期才會生效
    // 第 42.13 版：改用本機快取比對（開頭、結尾各 64 KB＋長度）——同一版不重新下載，換過才下載
    try { const b = await cachedBuffer('voice/voice_pack.bin'); if (!b) return false; buf = b; } catch { return false; }
    const u8 = new Uint8Array(buf);
    if (buf.byteLength < 12 || new TextDecoder().decode(u8.subarray(0, 8)) !== 'ARVOICE1') {
      // 常見原因：用 Git LFS 上傳，GitHub Pages 給的是 LFS 的指標文字檔而不是真正的檔案
      const head = new TextDecoder().decode(u8.subarray(0, 60));
      this.voiceSrc = { from: 'none', bytes: buf.byteLength, note: head.includes('git-lfs') ? 'voice_pack.bin 是 Git LFS 指標檔（GitHub Pages 不支援 LFS）' : 'voice_pack.bin 格式不對' };
      console.warn('[voice]', this.voiceSrc.note);
      return false;
    }
    const n = new DataView(buf).getUint32(8, true);
    let index: [string, number, number][];
    try { index = JSON.parse(new TextDecoder().decode(u8.subarray(12, 12 + n))).files; } catch { return false; }
    const base = 12 + n, inPack = new Map(index.map((e) => [e[0], e]));
    // 每個需要的檔名：先找 mp3，沒有再找同名 wav
    this.pack = { buf, base, index: inPack };
    const lazy = new Set<string>();
    for (const id of Object.keys(LINES)) { const l = LINES[id]; if (!Radio.oneShot(id, l.w)) continue; const ps = splitLine(l.en, l.zh); ps.forEach((_, i) => lazy.add(voiceFile(l.w, id, i, ps.length))); }
    this.lazy = lazy;
    const jobs = files.map((f) => ({ f, e: inPack.get(f) })).filter((j) => j.e && !lazy.has(j.f));      // 第 44.05 版：劇情一次性台詞不在載入時解碼
    let done = 0, next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const { f, e } = jobs[next++];
        const b = await this.audio!.decodeVoice(buf.slice(base + e![1], base + e![1] + e![2]));      // slice 是複本：解碼會把傳入的緩衝區用掉
        if (b) { if (f === 'WARN_PULL_UP.mp3') this.audio!.setVoiceSample('pullUp', b); else this.recorded.set(f, b); }
        done++; if (report) report(done, jobs.length);
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    if (report) report(jobs.length, jobs.length);
    // 第 45.67 版：原本用「包裡的檔數 − 載入時解碼的檔數」算對不上的檔，把劇情一次性台詞（用到才解碼）也算進去，設定頁顯示「550 個對不上（例如 undefined）」。改成真的找不到對應台詞的檔名
    const want = new Set(files), stray = index.map((e) => e[0]).filter((n) => !want.has(n));
    this.voiceSrc = { from: 'pack', bytes: buf.byteLength, inPack: index.length, note: stray.length ? `包裡有 ${stray.length} 個檔名對不上任何台詞（例如 ${stray[0]}）` : '' };
    console.info('[voice] voice_pack.bin', this.voiceSrc, '已載入', this.recorded.size);
    return true;
  }
  /** 等所有頭像載入完成（或確定載不到）。report(已完成, 總數) */
  preload(report?: (done: number, total: number) => void): Promise<void> {
    let done = 0; const n = this.portraitReady.length;
    return Promise.all(this.portraitReady.map((p) => p.then(() => { done++; if (report) report(done, n); }))).then(() => undefined);
  }
  /** 延後幾秒再執行（例如 AWACS 的反應時間） */
  private later(sec: number, fn: () => void, story = false) { this.timers.push({ at: this.time + sec, fn, story }); }

  constructor(private settings: Settings) {
    // 頭像在網頁載入時就全部下載好（見 preload），遊戲中不再下載
    for (const k of Object.keys(PORTRAIT_FILE)) {
      const im = new Image();
      this.portraitReady.push(new Promise<void>((res) => {
        im.onload = () => res();
        im.onerror = () => { if (PORTRAIT_SRC[k] && im.src.indexOf('data:') !== 0) im.src = PORTRAIT_SRC[k]; else res(); };      // 外部檔案不存在（例如線上版）→ 改用內嵌縮圖
      }));
      im.src = PORTRAIT_FILE[k];
      this.portraits[k] = im;
    }
  }
  reset() { this.stop(); this.paused = false; this.timers.length = 0; this.cd = {}; this.flags = {}; this.kills.length = 0; this.time = 0; this.gap = 0; this.hitT = -99; this.prev = { missiles: 0, missileT: 0, stalled: false, locked: 0, chased: false }; }
  /** 沒有在講話、也沒有排隊或等待中的台詞 */
  get idle() { return !this.current && !this.speaking && !this.pendPart && !this.pendItem && !this.queue.length && !this.timers.length; }
  /** 任務結束時中止目前發言並清掉排隊的對話。 */
  stop() { this.pendPart = null; this.pendItem = null; this.rec?.stop(); this.rec = null; this.stopPreview(); this.queue.length = 0; this.parts.length = 0; this.current = null; this.held = null; this.curItem = null; this.speaking = false; }

  setPaused(paused: boolean) {
    this.stopPreview();
    if (this.paused === paused) return;
    this.paused = paused;
    this.rec?.setPaused(paused);
  }

  private stopPreview() {
    this.previewRec?.stop();
    this.previewRec = null;
  }

  private parts: { en: string; zh: string; file: string }[] = [];
  private speaking = false;
  private speakT = 0;
  /** 這一段估計要念多久（秒）：沒有語音時的顯示時間，也是有語音時的最短顯示時間與保險上限的依據 */
  private est = 2;
  /** 語音是否真的開始發聲了 */
  private started = false;
  /** 取得可以畫的頭像：外部圖片 → 內嵌縮圖 → （敵方隊員沒有圖時）程式畫的預設圖 */
  private portraitFor(w: Who): CanvasImageSource | null {
    const im = this.portraits[w];
    if (im && im.complete && im.naturalWidth > 0) return im;
    if (w === 'HS' || w === 'DF' || w === 'CT') return this.emblem(w);      // 第 45.29 版：第三關的新角色先用程式畫的徽章（導演之後可以換成 head/ 的圖）
    if (w !== 'CB') return null;
    if (!this.placeholder) {
      const c = document.createElement('canvas'); c.width = c.height = 200;
      const x = c.getContext('2d')!;
      x.fillStyle = '#1a0a0c'; x.fillRect(0, 0, 200, 200);
      x.strokeStyle = 'rgba(255,90,110,0.25)'; x.lineWidth = 1;
      for (let i = 0; i < 200; i += 6) { x.beginPath(); x.moveTo(0, i); x.lineTo(200, i); x.stroke(); }       // 掃描線
      x.fillStyle = '#5a1820';
      x.beginPath(); x.arc(100, 84, 44, 0, 7); x.fill();                                                         // 頭盔
      x.beginPath(); x.moveTo(30, 200); x.quadraticCurveTo(100, 110, 170, 200); x.fill();                        // 肩膀
      x.fillStyle = '#12060a'; x.beginPath(); x.ellipse(100, 88, 34, 17, 0, 0, 7); x.fill();                     // 面罩
      x.fillStyle = 'rgba(255,90,110,0.9)'; x.font = 'bold 20px monospace'; x.textAlign = 'center'; x.fillText('CERBERUS', 100, 190);
      this.placeholder = c;
    }
    return this.placeholder;
  }
  private emblems: Record<string, HTMLCanvasElement> = {};
  /**
   * 第 45.29 版【提案】：Hastur（黃色的不規則三叉記號，暗金底、掃描線）、河口防衛（盾形徽章）、會議中心（建築與十字）的頭像。
   *   程式畫的 200×200，和 Cerberus 的預設圖一樣
   */
  private emblem(w: 'HS' | 'DF' | 'CT'): HTMLCanvasElement {
    const have = this.emblems[w]; if (have) return have;
    const c = document.createElement('canvas'); c.width = c.height = 200;
    const x = c.getContext('2d')!;
    const bg = w === 'HS' ? '#120d02' : w === 'DF' ? '#06141c' : '#0b1410';
    x.fillStyle = bg; x.fillRect(0, 0, 200, 200);
    x.strokeStyle = w === 'HS' ? 'rgba(255,200,60,0.18)' : 'rgba(140,220,255,0.15)'; x.lineWidth = 1;
    for (let i = 0; i < 200; i += 6) { x.beginPath(); x.moveTo(0, i); x.lineTo(200, i); x.stroke(); }
    x.lineCap = 'round'; x.lineJoin = 'round';
    if (w === 'HS') {
      x.strokeStyle = '#e8b52a'; x.lineWidth = 9; x.shadowColor = '#ffcf40'; x.shadowBlur = 14;
      x.beginPath(); x.arc(100, 92, 48, Math.PI * 0.15, Math.PI * 1.85); x.stroke();      // 不閉合的圓
      x.beginPath(); x.moveTo(100, 40); x.quadraticCurveTo(84, 92, 104, 128); x.quadraticCurveTo(118, 150, 96, 170); x.stroke();      // 中央扭曲的一筆
      x.beginPath(); x.moveTo(62, 110); x.quadraticCurveTo(80, 104, 92, 118); x.stroke();
      x.beginPath(); x.moveTo(140, 70); x.quadraticCurveTo(124, 86, 128, 104); x.stroke();
      x.shadowBlur = 0; x.fillStyle = 'rgba(232,181,42,0.9)'; x.font = 'bold 19px monospace'; x.textAlign = 'center'; x.fillText('UFO-NULL', 100, 192);
    } else if (w === 'DF') {
      x.fillStyle = '#123a52'; x.strokeStyle = '#8fd8ff'; x.lineWidth = 5;
      x.beginPath(); x.moveTo(100, 30); x.lineTo(160, 52); x.lineTo(152, 120); x.quadraticCurveTo(136, 156, 100, 172); x.quadraticCurveTo(64, 156, 48, 120); x.lineTo(40, 52); x.closePath(); x.fill(); x.stroke();
      x.strokeStyle = '#cfefff'; x.lineWidth = 6; x.beginPath(); x.moveTo(62, 112); x.quadraticCurveTo(100, 84, 138, 112); x.stroke();      // 河口的波線
      x.beginPath(); x.moveTo(100, 60); x.lineTo(100, 98); x.stroke();
      x.fillStyle = 'rgba(160,225,255,0.9)'; x.font = 'bold 17px monospace'; x.textAlign = 'center'; x.fillText('DEFENSE', 100, 192);
    } else {
      x.fillStyle = '#1d3b30'; x.strokeStyle = '#9fffd0'; x.lineWidth = 4;
      x.beginPath(); x.moveTo(36, 140); x.lineTo(36, 92); x.quadraticCurveTo(100, 40, 164, 92); x.lineTo(164, 140); x.closePath(); x.fill(); x.stroke();      // 圓弧屋頂的建築
      x.fillStyle = '#9fffd0'; x.fillRect(92, 70, 16, 48); x.fillRect(76, 86, 48, 16);      // 十字（救護、疏散）
      x.fillStyle = 'rgba(160,255,210,0.9)'; x.font = 'bold 17px monospace'; x.textAlign = 'center'; x.fillText('CENTER', 100, 192);
    }
    this.emblems[w] = c;
    return c;
  }
  /** 設定頁：試聽某個角色的語音 */
  preview(w: Who) {
    this.stopPreview();
    const id = ({ TY: 'TYR-IN2', AW: 'MIS-01', J4: 'ACK-A03', J3: 'ACK-A02', CB: 'CB-PLEA2', J2: 'ACK-A01' } as Partial<Record<Who, string>>)[w];
    const line = id && LINES[id], audio = this.audio;
    if (!id || !line || !audio || !this.settings.voice) return;
    const parts = splitLine(line.en, line.zh);
    const buffers = parts.map((_, i) => this.recorded.get(voiceFile(w, id, i, parts.length)));
    const vol = Math.min(1, this.settings.volume * (this.settings.voiceVolume ?? 1));
    let index = 0;
    const next = () => {
      const buffer = buffers[index++];
      this.previewRec = buffer ? audio.playVoice(buffer, vol, next) : null;
    };
    next();
  }

  private alive(sim: Sim, w: Who) {
    if (w === 'AW' || w === 'CB' || w === 'RV' || w === 'LG' || w === 'FC' || w === 'WN' || w === 'HS' || w === 'DF' || w === 'CT' || w === 'NS') return true;      // 第 43.12 版：RAVEN 1 是否還在由劇情決定（失聯後不再有它的台詞）
    if (w === 'TY') return sim.enemies.some((e) => e.active && e.pilot === 'TYRANT');
    const a = sim.aircraft.find((x) => x.slot === SLOT[w]); return !!a && a.alive;
  }
  private nameOf(sim: Sim, w: Who) {
    if (w === 'AW') return 'SPOILER';      // 第 43 版：第一關的 AWACS 呼號也是 Spoiler
    if (w === 'RV') return 'RAVEN 1';
    if (w === 'LG') return 'LUGAL ・截聽';      // 第 43.12 版：截聽到的敵方通訊加「截聽」標示（公開頻道的那幾句由劇情另外指定名稱）
    if (w === 'FC') return '火控官 ・截聽';
    if (w === 'WN') return 'WARNING SYSTEM';
    if (w === 'TY') return 'TYRANT';
    if (w === 'CB') return 'CERBERUS';
    if (w === 'HS') return 'HASTUR ・公開頻道';      // 第 45.29 版
    if (w === 'DF') return 'ESTUARY DEFENSE';
    if (w === 'CT') return 'CONFERENCE CENTER';
    if (w === 'NS') return 'NEWS';
    const a = sim.aircraft.find((x) => x.slot === SLOT[w]); return a ? a.name : w;
  }

  /** 從候選台詞中挑一句（發話者必須還活著）放進佇列。key／cool = 事件冷卻；pr 越小越優先 */
  say(sim: Sim, ids: string | string[], opt: { pr?: number; key?: string; cool?: number; chance?: number; ok?: () => boolean; rollCool?: boolean } = {}): boolean {
    const key = opt.key;
    if (key && (this.cd[key] || -99) > this.time) return false;
    // rollCool：每一幀都會檢查的狀況（被咬尾等），沒抽中也照樣進冷卻，機率才是「每次狀況發生」的機率
    if (opt.chance !== undefined && Math.random() > opt.chance) { if (key && opt.rollCool) this.cd[key] = this.time + (opt.cool || 8); return false; }
    const cand = (Array.isArray(ids) ? ids : [ids]).filter((id) => LINES[id] && LINES[id].w !== 'J1' && this.alive(sim, LINES[id].w as Who) && (this.cd['line:' + id] || -99) < this.time);
    if (!cand.length) return false;
    const id = cand[Math.floor(Math.random() * cand.length)];
    if (key) this.cd[key] = this.time + (opt.cool || 8);
    this.cd['line:' + id] = this.time + 30;                     // 同一句短時間內不重複
    if (this.queue.some((q) => q.id === id)) return false;
    const pr = opt.pr ?? 3;
    if (this.queue.length >= 3) { const worst = this.queue.reduce((a, b) => (b.pr > a.pr ? b : a)); if (worst.pr <= pr) return false; this.queue.splice(this.queue.indexOf(worst), 1); }
    this.queue.push({ id, line: LINES[id], pr, t: this.time, ok: opt.ok });
    return true;
  }
  /** 依編號直接排入一句或連續多句（不檢查發話者是否存活，例如暴君被擊墜時的遺言）；name = 指定顯示名稱 */
  sayIds(ids: string[], pr = 2, name?: string) {
    const items = ids.filter((id) => LINES[id]).map((id) => ({ id, line: LINES[id], pr, t: this.time, name, force: true } as Item));
    if (!items.length) return;
    for (let i = 0; i < items.length - 1; i++) items[i].chain = items[i + 1];
    this.queue.push(items[0]);
  }
  /** 直接播出一句動態產生的台詞（例如帶有數量、方位的 AWACS 通報） */
  sayText(w: Who, en: string, zh: string, pr = 2) { this.queue.push({ id: 'dyn', line: { w, en, zh }, pr, t: this.time, force: true }); }
  /** 依任務腳本的 chatter 群組說一句（腳本沒寫就用 ids 與 opt 的預設值） */
  chat(sim: Sim, key: string, ids: string | string[], opt: { pr?: number; key?: string; cool?: number; chance?: number; ok?: () => boolean; only?: (id: string) => boolean; rollCool?: boolean } = {}): boolean {
    const g = chatter(key);
    if (g && g.enabled === false) return false;
    if (sim.result) return false;      // 勝負確定後只播結尾的劇情台詞（第 41.10 版：結束後先安靜 5 秒）
    const o: any = { ...opt };
    if (g) for (const k of ['pr', 'cool', 'chance']) if (typeof g[k] === 'number') o[k] = g[k];
    let list = g && Array.isArray(g.lines) && g.lines.length ? lineIds(g.lines) : ids;
    if (opt.only) { list = (Array.isArray(list) ? list : [list]).filter(opt.only); if (!list.length) return false; }      // 第 44.78 版：依當下戰況只留合理的句子（腳本裡的台詞清單照樣可以改）
    return this.say(sim, list, o);
  }
  /** 依任務腳本的 chatter 群組連續播出一組（{dir}、{num} 換成方位與架數） */
  chatIds(key: string, ids: string[], pr = 2, name?: string, sub: Record<string, string> = {}) {
    const g = chatter(key);
    if (g && g.enabled === false) return;
    let list = g && Array.isArray(g.lines) && g.lines.length ? lineIds(g.lines) : ids;
    list = list.map((id) => id.replace(/\{(\w+)\}/g, (m, k) => (k in sub ? sub[k] : m)));
    this.sayIds(list, typeof (g && g.pr) === 'number' ? g.pr : pr, name);
  }

  private speak(sim: Sim | null, it: Item) {
    this.curItem = it; STALL.tag('say ' + it.id);
    if (it.onStart) { const f = it.onStart; it.onStart = undefined; try { f(); } catch (err) { console.warn(err); } }      // 第 43.39 版：這句真的開始說的那一刻（劇情用）
    const w = it.line.w as string;
    // 有錄音檔：照錄音檔的分段（檔名依分段編號）播放；沒有錄音：只顯示字幕，長句分段顯示
    const ps = splitLine(it.line.en, it.line.zh);
    const rec = !!it.id && !!LINES[it.id] && this.recorded.has(voiceFile(w, it.id, 0, ps.length));
    this.parts = rec ? ps.map((p, i) => ({ ...p, file: voiceFile(w, it.id, i, ps.length) })) : splitSpeech(it.line.en, it.line.zh).map((p) => ({ ...p, file: '' }));
    if (it.range) { const [a, b] = it.range; this.parts = ps.map((p, i) => ({ ...p, file: rec ? voiceFile(w, it.id, i, ps.length) : '' })).slice(a - 1, b); }      // 第 44.47 版：只講其中幾段
    this.speakPart(it.line.w as Who, it.name || (sim ? this.nameOf(sim, it.line.w as Who) : VOICE_CAST[it.line.w as Who].label));
  }
  private speakPart(w: Who, name: string) {
    const part = this.parts.shift(); if (!part) return;
    this.rec?.stop(); this.rec = null;
    // 沒有錄音時的顯示時間：英文依字數、中文依字數（看得完），取較長的
    const words = part.en.split(/\s+/).length;
    this.est = Math.max(1.6, words * 0.36 + 0.8, (part.zh ? part.zh.length : 0) * 0.13 + 0.8);
    // until = 沒有錄音時的顯示時間；有錄音時字幕會一直留到錄音播完
    this.current = { who: w, name, en: part.en, zh: part.zh, portrait: this.portraitFor(w), until: this.time + this.est, glitch: !!(this.curItem && this.curItem.glitch) || this.emp > 0.2, glitchLv: this.emp > 0.07 ? Math.min(3, Math.max(1, this.emp * 9)) : (this.curItem && this.curItem.glitch ? 1 : 0) };
    this.speaking = false; this.ended = false; this.started = false;
    if (!this.settings.voice || !this.audio) return;
    const recBuf = part.file ? this.recorded.get(part.file) : undefined;
    const vol = Math.min(1, this.settings.volume * (this.settings.voiceVolume ?? 1));
    const cur = this.current;
    if (recBuf) {
      // 原速播放錄音檔（不變速、不變調）；只有 Tyrant 的遺言（glitch）會加訊號不良的干擾
      this.rec = this.audio.playVoice(recBuf, vol, () => { if (this.current === cur) this.ended = true; }, 1, cur.glitchLv || (cur.glitch ? 1 : 0));
      if (this.rec) { this.est = Math.max(1, recBuf.duration + 0.3); this.current.until = this.time + this.est; this.speaking = true; this.started = true; this.speakT = this.time; }
    } else if (this.curItem && /^S2-CDN-/.test(this.curItem.id) && typeof speechSynthesis !== 'undefined') {
      // 第 42.12 版（使用者指定：先用 TTS 試試看）：震盪束倒數還沒有錄音時，用瀏覽器內建的語音合成念出來（錄好放進語音包後自動改用錄音）
      try {
        const speech = speechSynthesis;
        speech.cancel();
        const u = new SpeechSynthesisUtterance(part.en);
        u.lang = 'en-US'; u.rate = 1.2; u.pitch = 0.9; u.volume = vol;
        const vs = speech.getVoices().filter((v) => /^en/i.test(v.lang));
        const pick = vs.find((v) => /david|guy|mark|daniel|male|google uk english male/i.test(v.name)) || vs[0]; if (pick) u.voice = pick;
        let finished = false;
        u.onend = u.onerror = () => { finished = true; if (this.current === cur) this.ended = true; };
        speech.speak(u);
        this.rec = {
          setPaused(paused) { if (paused) { if (!finished) speech.pause(); } else if (speech.paused) speech.resume(); },
          stop() { if (!finished) { u.onend = u.onerror = null; speech.cancel(); } if (speech.paused) speech.resume(); },
        };
        this.est = Math.max(0.8, part.en.split(/\s+/).length * 0.32 + 0.3); this.current.until = this.time + this.est; this.speaking = true; this.started = true; this.speakT = this.time;
      } catch { /* 瀏覽器不支援語音合成：只顯示字幕 */ }
    } else if (cur.glitch || cur.glitchLv) this.rec = this.audio.radioStatic(this.est + 0.5, vol * Math.max(1, cur.glitchLv || 1));      // 沒有錄音的遺言：至少放一段斷斷續續的雜訊
  }

  // ------------------------------------------------------------------ 事件觸發
  onEvent(e: SimEvent, sim: Sim) {
    const pl = sim.player;
    const wingWho = (a: Aircraft): Who | null => (a.slot === 'wing1' ? 'J2' : a.slot === 'wing2' ? 'J3' : a.slot === 'wing3' ? 'J4' : null);
    const st = sim.story.story;      // 劇情模式：波次通報、開場、結局、Tyrant 與 Cerberus 的對話改由劇情導演安排
    switch (e.type) {
      case 'cineClear': {      // 第 44.52 版：進入動畫時拿掉的飛彈不觸發「飛彈已脫鎖」；排隊中的戰鬥反應（非劇情）丟掉
        this.prev.missiles = 0;
        this.queue = this.queue.filter((q) => { const keep = !!q.story || q.line.w === 'WN'; if (!keep) Radio.fire(q.grp); return keep; });
        break;
      }
      case 's2cdAbort': {
        // 第 44.43 版（使用者指定）：倒數中震盪束產生器被打掉 → 倒數語音立刻中斷（只有這種情況會中斷倒數）
        const isCd = (id: string | undefined) => !!id && /^M2-10(09[5-9]|10[0-6])$/.test(id);
        this.queue = this.queue.filter((q) => { if (isCd(q.id)) { Radio.fire(q.grp); return false; } return true; });
        if (this.pendItem && isCd(this.pendItem.id)) this.pendItem = null;
        if (this.curItem && isCd(this.curItem.id)) { Radio.fire(this.curItem.grp); this.parts.length = 0; this.pendPart = null; if (this.rec) { this.rec.stop(); this.rec = null; } this.current = null; this.speaking = false; this.curItem = null; this.gap = 0.3; }
        break;
      }
      case 'scene': {
        // 劇情台詞：依序連續播出；發話者已陣亡的句子略過（force = 遺言等不檢查）
        // 第 43.20 版：purge = 場面整個換掉（ANZU 被擊落）：之前排好的劇情台詞全部作廢——佇列、正在說的那句後面串著的整串、還在延遲中的台詞都清掉
        if ((e as any).purge) { this.timers.length = 0; this.queue.forEach((q) => Radio.fire(q.grp)); this.queue.length = 0; if (this.curItem) { Radio.fire(this.curItem.grp); this.curItem.chain = undefined; } }
        const go = () => {
          if (e.clear) { this.queue.forEach((q) => { if (!q.keep) Radio.fire(q.grp); }); this.queue = this.queue.filter((q) => q.keep); }      // 第 44.02 版：keep 的台詞（10090 那段）不被清掉
          if (e.cut) {
            // 第 43.12 版：被警告系統（WN）打斷的劇情台詞不丟掉：那一句（連同後面接著的）放回佇列最前面，等警告說完再從頭說
            const ci = this.pendItem || this.curItem, wn = (e.ids as string[]).some((id) => LINES[id] && LINES[id].w === 'WN');
            if (ci && ci.keep && ci.line.w !== 'WN') { this.queue.unshift({ ...ci, t: this.time }); this.curItem = null; this.pendItem = null; }      // 第 44.02 版：keep 的台詞被打斷也放回去，之後從頭說
            else if (wn && ci && ci.story && ci.line.w !== 'WN') { this.queue.unshift({ ...ci, t: this.time, pr: Math.min(ci.pr, 0.5) }); this.curItem = null; this.pendItem = null; }
            else if (this.curItem) Radio.fire(this.curItem.grp); this.parts.length = 0; this.pendPart = null; this.pendItem = null; if (this.rec) { this.rec.stop(); this.rec = null; } this.current = null; this.speaking = false; this.curItem = null; this.gap = 0; }      // 第 42 版：震盪束倒數：打斷正在說的話
          // 第 44.47 版：「台詞編號#a-b」= 只講這句錄音的第 a～b 段（從 1 算；例如 M2-10108#3-3 = AWACS_M2-10108_3.mp3）
          const rng: Record<string, [number, number]> = {};
          const ids: string[] = (e.ids as string[]).map((id) => { const m = /^(.*)#(\d+)-(\d+)$/.exec(id); if (!m) return id; rng[id] = [+m[2], +m[3]]; return id; })
            .filter((id) => { const b = id.split('#')[0]; return LINES[b] && LINES[b].w !== 'J1' && (e.force || this.alive(sim, LINES[b].w as Who)); });
          const grp = typeof e.done === 'function' ? { fn: e.done as () => void } : undefined;      // 第 43 版：整組說完後的通知（演出用）
          if (!ids.length) { if (grp) Radio.fire(grp); return; }
          const items = ids.map((id0) => { const id = id0.split('#')[0]; return { id, range: rng[id0], line: LINES[id], pr: e.pr ?? 1, t: this.time, name: e.names ? e.names[id] : undefined, story: true, force: !!e.force, ok: e.ok, glitch: !!e.glitch, grp, keep: !!e.keep, jump: !!(e as any).jump } as Item; });
          for (let i = 0; i < items.length - 1; i++) items[i].chain = items[i + 1];
          for (const it of items) this.ensureVoice(it.id, it.line.w);      // 第 44.05 版：排進來就先解碼
          if (typeof e.start === 'function') items[0].onStart = e.start;
          if (e.lineDone) for (const it of items) if (typeof e.lineDone[it.id] === 'function') it.onDone = e.lineDone[it.id];      // 第 44.00 版：這一句「真的講完」時通知（略過、過期都不算）
          // 第 44.47 版（使用者回報：倒數常常延遲，發射了才在講「3、2、Incoming」）：警告系統的倒數不再排隊——
          //   之前還沒講出來的倒數（例如語音還在解碼、在佇列裡等）全部作廢，這一句當下立刻講（不等停頓、不等解碼：還沒解碼好就先只出字幕）
          if (e.cut && items[0].line.w === 'WN') {
            this.queue = this.queue.filter((q) => q.line.w !== 'WN');
            this.held = null; this.gap = 0; this.speak(sim, items[0]);
            for (const it of items.slice(1)) this.queue.push(it);
          } else this.queue.push(items[0]);
          if (e.mute) this.cd[e.mute] = this.time + 45;
        };
        if (e.delay) this.later(e.delay, go, !!e.force); else go();      // force（遺言等）的延遲台詞：勝負確定時也保留
        break;
      }
      case 'order': {
        if (!e.ok) break;
        const chased = sim.hostilesOf(pl).some((h) => h.target === pl && h.pos.distanceTo(pl.pos) < 1500);
        if (e.order === 'attack') { if (pl.target) this.chat(sim, 'orderAttack', ['ACK-A01', 'ACK-A02', 'ACK-A03'], { pr: 1 }); else this.chat(sim, 'orderAttackNoTarget', ['ACK-A05'], { pr: 1 }); }
        else if (e.order === 'cover') { if (chased) this.chat(sim, 'orderCoverChased', ['ACK-C02', 'ACK-C04'], { pr: 1 }); else this.chat(sim, 'orderCover', ['ACK-C01', 'ACK-C03', 'ACK-C05'], { pr: 1 }); }
        else if (e.order === 'free') { if (sim.cine || sim.result || (sim.s2 && sim.s2.stage === 'end')) break;      // 第 44.78 版（使用者指定）：結尾階段與動畫中不回應自由攻擊命令
          if (sim.hostilesOf(pl).length) this.chat(sim, 'orderFree', ['ACK-D01', 'ACK-D02', 'ACK-D03'], { pr: 1 }); else this.chat(sim, 'orderFreeNoEnemy', ['ACK-D05'], { pr: 1 }); }
        else if (e.order === 'special') { if (sim.wingSpecial) this.chat(sim, 'orderSpecialOn', ['ACK-S01', 'ACK-S02'], { pr: 1 }); else this.chat(sim, 'orderSpecialOff', ['ACK-S03', 'ACK-S04'], { pr: 1 }); }
        break;
      }
      case 'launch': {
        if ((e.owner as any).ground) {      // 地對空飛彈（島上的發射車、我方艦艇）
          if (!sim.s2 && e.owner.faction === 'enemy' && e.missile.target === pl) this.chat(sim, 'samLaunch', 'GND-SAM', { pr: 1, key: 'sam', cool: 20 });
          break;
        }
        const radar = e.weapon.id === '4AAM' || e.weapon.id === 'HVAA';       // 主動雷達導引 = Fox Three；紅外線 = Fox Two
        if (e.owner === pl) {
          // 玩家發射：僚機替隊長呼叫
          if (e.missile.target) this.chat(sim, radar ? 'foxPlayerRadar' : 'foxPlayerIR', radar ? ['FOXP-J2-3', 'FOXP-J3-3', 'FOXP-J4-3'] : ['FOXP-J2-2', 'FOXP-J3-2', 'FOXP-J4-2'], { pr: 3, key: 'foxp', cool: 5, chance: CHATTER });
        } else if (e.owner.faction === 'ally') {
          const w = wingWho(e.owner);
          const ids = radar ? { J2: ['FOXW-J2-3'], J3: ['FIR-05'], J4: ['FOXW-J4-3'] } : { J2: ['FIR-04'], J3: ['FOXW-J3-2'], J4: ['ACT-A03', 'FOXW-J4-2'] };
          const nm: any = { J2: 'Bishop', J3: 'King', J4: 'Vesper' };
          if (w) this.chat(sim, 'fox' + nm[w] + (radar ? 'Radar' : 'IR'), (ids as any)[w], { pr: 4, key: 'foxw' + w, cool: 14, chance: CHATTER });
        } else if (e.owner.pilot === 'TYRANT' && e.missile.target === pl) this.chat(sim, 'tyrantFires', ['TYR-FIRE1', 'TYR-FIRE2'], { pr: 2, key: 'tyfire', cool: st ? 40 : 18 });
        if (!st && e.owner.faction === 'ally' && e.missile.target && this.isCerb(e.missile.target) && Math.random() < 0.5) this.plea(sim, e.missile.target, true);      // 被飛彈追：向長機求救
        break;
      }
      case 'damage': {
        const t: Aircraft = e.target, dmg = t.damagePct;
        if (!t.alive) break;
        if (!(e.amount > 0)) break;      // 第 44.43 版：打不動的時候（ANZU 40% 鎖血等）不要說「目標受損」
        if (t === pl) {
          this.hitT = this.time;
          this.queue = this.queue.filter((q) => q.id !== 'THR-12' && q.id !== 'THR-13' && q.id !== 'ACT-C05');      // 已經排進去的「躲開了／威脅解除」作廢
          if (dmg >= 75 && !this.flags.pcrit) { this.flags.pcrit = true; this.chat(sim, 'playerCritical', 'FLT-08', { pr: 1 }); if (e.source && e.source.pilot === 'TYRANT') this.chat(sim, 'tyrantPlayerCritical', 'TYR-PCRIT', { pr: 2 }); }
          else if (dmg >= 45 && !this.flags.pheavy) { this.flags.pheavy = true; this.chat(sim, 'playerHeavyDamage', 'FLT-01', { pr: 2 }); }
          // 第 41 版：中彈就說中彈（原本這裡是「剛才真險」，聽起來像沒被打中）
          else this.chat(sim, 'playerHit', ['PHIT-J2', 'PHIT-J3', 'PHIT-J4', 'PHIT-AW'], { pr: 2, key: 'phit', cool: e.cause === 'GUN' ? 14 : 6 });
        } else if (t.faction === 'ally') {
          const w = wingWho(t);
          if (w && dmg >= 40 && !this.flags['wd' + w]) { this.flags['wd' + w] = true; this.chat(sim, w === 'J2' ? 'damagedBishop' : w === 'J3' ? 'damagedKing' : 'damagedVesper', w === 'J2' ? ['ALL-10', 'ALL-12'] : w === 'J3' ? ['ALL-13', 'ALL-11'] : ['ALL-14'], { pr: 3 }); }
        } else if (this.isCerb(t) && dmg >= 30 && e.source && e.source.faction === 'ally') { if (!st) this.plea(sim, t); }      // 隊員中彈：向長機求救
        else if (t.pilot === 'TYRANT') {
          if (dmg >= 60 && !this.flags.tyhurt) { this.flags.tyhurt = true; this.chat(sim, 'tyrantHurt', 'TYR-HURT', { pr: 2 }); }
          else if (e.source === pl) this.chat(sim, 'tyrantHit', ['TYR-HIT1', 'TYR-HIT2'], { pr: 3, key: 'tyhit', cool: st ? 40 : 16 });
        } else if (e.source === pl && e.cause !== 'GUN') this.chat(sim, e.part === 'cockpit' ? 'enemyHitCockpit' : 'enemyHit', e.part === 'cockpit' ? ['HIT-01', 'HIT-03'] : ['HIT-02', 'HIT-04', 'HIT-05'], { pr: 4, key: 'hit', cool: 12, chance: 0.5, ok: () => t.alive });      // 「Direct hit」只在完全命中時說
        break;
      }
      case 'destroyed': {
        const v: Aircraft = e.victim, k: Aircraft | null = e.killer;
        if ((v as any).swUnit) break;      // 第 44.19 版：特殊兵裝的單元（SERAPH、SIREN）不播報
        if ((v as any).ground) {      // 地面與艦艇單位（第 41.6 版）
          if (!sim.s2 && v.faction === 'enemy' && k === pl) this.later(1.0, () => this.chat(sim, 'killGround', ['GND-KILL1', 'GND-KILL2', 'GND-KILL3'], { pr: 2, key: 'gkill', cool: 4 }));
          break;
        }
        if (v.faction === 'enemy') {
          if (st && sim.story.muteKill.has(v.id)) break;      // 劇情已經替這次擊墜安排了台詞
          const cerb = this.isCerb(v);
          // 擊墜後先讓畫面上的擊墜訊息單獨出現一下，無線電的反應晚 1.5 秒左右才進來
          this.later(1.5, () => {
            if (v.pilot === 'TYRANT') {
              this.chatIds(k === pl ? 'tyrantDeathByPlayer' : 'tyrantDeathByOther', [k === pl ? 'TYR-DEAD2' : 'TYR-DEAD1'], 0, 'TYRANT');
              this.chat(sim, 'killAce', 'KIL-10', { pr: 1 });
              return;
            }
            if (k === pl) {
              this.kills.push(this.time); this.kills = this.kills.filter((t) => this.time - t < 14);
              if (this.kills.length >= 3) this.chat(sim, 'killTriple', 'KIL-09', { pr: 2 });
              else if (this.kills.length === 2 && this.chat(sim, 'killDouble', 'KIL-08', { pr: 2, key: 'kdouble', cool: 60 })) { /* 第 44.78 版：「連續兩架」60 秒內不重複，冷卻中改說一般的擊落 */ }
              else if (v.ace) this.chat(sim, 'killAce', ['KIL-10'], { pr: 2, key: 'kill', cool: 3 });
              else this.chat(sim, 'kill', ['KIL-01', 'KIL-02', 'KIL-03', 'KIL-04', 'KIL-05'], { pr: 2, key: 'kill', cool: 3 });
            } else if (k && k.faction === 'ally') {
              const w = wingWho(k);
              if (w) this.chat(sim, w === 'J2' ? 'killByBishop' : w === 'J3' ? 'killByKing' : 'killByVesper', w === 'J2' ? 'KIL-14' : w === 'J3' ? 'KIL-15' : 'KIL-13', { pr: 3 });
            }
            // 隊員被擊墜：暴君毫不在意
            if (!st && cerb && this.tyrantAlive(sim) && Math.random() < 0.7) this.chatIds('freeEscortDown', ['TYR-HEADFALLS'], 2);
            const onField = sim.enemiesOnField();
            if (onField === 0 && sim.wave < sim.roster.waves.length) this.chat(sim, 'waveCleared', 'KIL-16', { pr: 2 });
            else if (sim.wave >= sim.roster.waves.length && onField > 0 && onField <= 2) this.chat(sim, 'almostDone', 'MIS-09', { pr: 3, key: 'almost', cool: 999 });
          });
        } else if (!v.isPlayer) {
          this.later(1.2, () => { this.chat(sim, 'wingmanDown', 'ALL-15', { pr: 1 }); if (k && k.pilot === 'TYRANT') this.chat(sim, 'tyrantKillsWingman', 'TYR-KILLW', { pr: 1 }); });
        }
        break;
      }
      case 'wave': {
        if (st) break;
        // 新一波飛進戰場後，AWACS 隔 3～5 秒才發現並通報
        const dirZh: any = { north: '北', south: '南', east: '東', west: '西' };
        if (e.first) {
          // 第一波：敵機一出現，AWACS 很快就通報
          this.later(1.2, () => {
            // 雷達接觸（方位）→ 架數 → 接戰指示 →（還有後續波次時）預期增援，連續播出
            const sub = { dir: String(e.dir)[0].toUpperCase(), num: String(e.count).padStart(2, '0') };
            this.chatIds('freeFirstContact', ['AWX-CONTACT-{dir}', 'AWX-NUM-{num}', 'AWX-ENGAGE'], 0, undefined, sub);
            if (sim.roster.waves.length > 1) this.chatIds('freeMoreWaves', ['AWX-REINF'], 0);
            void dirZh;
            if (e.lead && e.lead.pilot === 'TYRANT') { this.chat(sim, 'freeCerberusContact', 'AWX-CERB', { pr: 1 }); this.chat(sim, 'freeTyrantEnters', ['TYR-IN1', 'TYR-IN2'], { pr: 1 }); }
          });
          break;
        }
        this.later(3 + Math.random() * 2, () => {
          this.chatIds('freeNewWave', ['AWX-NEW-{dir}', 'AWX-NUM-{num}'], 1, undefined, { dir: String(e.dir)[0].toUpperCase(), num: String(e.count).padStart(2, '0') });
          if (e.lead && e.lead.pilot === 'TYRANT') { this.chat(sim, 'freeCerberusContact', 'AWX-CERB', { pr: 1 }); this.chat(sim, 'freeTyrantEnters', ['TYR-IN1', 'TYR-IN2'], { pr: 1 }); }
          else { if (e.last) this.chat(sim, 'freeLastWave', 'AWX-LAST', { pr: 2 }); this.chat(sim, 'freeNewWaveWing', ['DET-04', 'DET-03', 'DET-05'], { pr: 3 }); }
        });
        break;
      }
      case 'missileEnd':
        if (e.missile.target === null && e.missile.owner.faction === 'enemy' && e.missile.outcome === 'decoyed') this.chat(sim, 'enemyMissileDecoyed', 'ACT-C05', { pr: 4, key: 'divert', cool: 20, chance: 0.5, ok: () => this.time - this.hitT > 4 });
        break;
      case 'result': {
        // 第 41.10 版：勝負確定後清掉排隊中的一般台詞，先安靜 5 秒才講結尾的話（劇情任務的結尾台詞由 Director 延後 5 秒送來）。
        // 只保留「遺言」這類一定要播的延遲台詞（例如 Tyrant 被擊落 5 秒後的遺言）；排隊中、已經過時的台詞全部丟掉
        this.queue.length = 0; this.timers = this.timers.filter((x) => x.story);
        if (this.curItem && !this.curItem.force) this.curItem.chain = undefined;      // 正在講的這句講完就停，不再接下一句
        if (this.pendItem && !this.pendItem.force) this.pendItem = null;
        if (st) break;
        const win = e.result === 'victory';
        this.later(5, () => { if (win) this.chatIds('freeVictory', ['MIS-10', 'MIS-11', 'MIS-12'], 0); else this.chatIds('freeDefeat', ['MIS-13', 'MIS-14'], 0); });
        break;
      }
    }
  }

  // ------------------------------------------------------------------ 每幀：狀態型觸發與佇列播放
  /** 第 45.16 版（使用者：除錯面板的世界速度沒影響到語音）：main 每幀設定；播放中的錄音跟著變快變慢（字幕、間隔本來就跟著遊戲時間） */
  timeScale = 1;
  update(dt: number, sim: Sim) {
    if (this.rec && this.rec.setRate) this.rec.setRate(Math.max(0.01, Math.min(3, this.timeScale)));
    if (this.paused) return;
    this.time += dt;
    if (this.timers.length) { const due = this.timers.filter((x) => x.at <= this.time); this.timers = this.timers.filter((x) => x.at > this.time); for (const x of due) x.fn(); }
    const pl = sim.player, s = pl.state, P = this.prev;
    if (pl.alive && !sim.result) {
      // 開場：遠距離發現敵機 → 接近後宣布可以開火
      const st = sim.story.story;
      if (!st && !this.flags.start && sim.time > 5) {
        this.flags.start = true;
        this.chatIds('freeOpening', ['AWX-OPEN'], 0);
      }
      const near = sim.hostilesOf(pl).reduce((m, h) => Math.min(m, h.pos.distanceTo(pl.pos)), 1e9);
      if (!st && !this.flags.engage && near < 9000) { this.flags.engage = true; this.chat(sim, 'freeEngage', ['MIS-01', 'DET-07'], { pr: 1 }); this.chat(sim, 'freeWeaponsFree', 'MIS-03', { pr: 2 }); }
      // 飛彈威脅
      const m = pl.incoming.length;
      // 第 44.78 版（使用者指定）：「往右閃」「往左閃」依飛彈相對玩家的方位——飛彈在左邊說往右閃（THR-03）、在右邊說往左閃（THR-04）；從正後方（或正前方）來改用不講方向的 THR-05、THR-09
      if (m > 0 && P.missiles === 0) {
        P.missileT = this.time;
        if (m >= 2) this.chat(sim, 'missileMulti', ['THR-06'], { pr: 1, key: 'msl', cool: 9, ok: () => pl.incoming.length > 0 });
        else {
          const side0 = this.missileSide(pl);
          const pick = (id: string) => id.startsWith('THR-03') ? side0 === 'L' : id.startsWith('THR-04') ? side0 === 'R' : side0 === 'B';
          this.chat(sim, 'missile', ['THR-05', 'THR-04', 'THR-03', 'THR-09'], { pr: 1, key: 'msl', cool: 9, only: pick, ok: () => pl.incoming.length > 0 && this.missileSide(pl) === side0 });
        }
      }
      if (m === 0 && P.missiles > 0 && this.time - P.missileT > 1.5 && this.time - this.hitT > 4) this.chat(sim, 'missileEvaded', ['THR-12', 'THR-13'], { pr: 3, key: 'mslclear', cool: 12, chance: 0.7, ok: () => pl.incoming.length === 0 && this.time - this.hitT > 4 });
      P.missiles = m;
      // 被咬尾／被鎖定
      const chasers = sim.hostilesOf(pl).filter((h) => !(h.cloakT > 0 && !(h as any).bossPart) && h.target === pl && h.pos.distanceTo(pl.pos) < 1300 && pl.state.fwd.dot(h.pos.clone().sub(pl.pos).normalize()) < -0.4);
      if (chasers.length && !P.chased) {
        if (chasers[0].pilot === 'TYRANT') { if (!st) this.chat(sim, 'freeTyrantOnSix', ['TYR-LK1', 'TYR-LK2', 'TYR-LK3'], { pr: 2, key: 'tylk', cool: 22, ok: () => P.chased }); }
        else this.chat(sim, chasers.length >= 2 ? 'onSixMulti' : 'onSix', chasers.length >= 2 ? ['THR-07'] : ['THR-01', 'THR-02', 'THR-10'], { pr: 2, key: 'six', cool: 16, chance: CHATTER, rollCool: true, ok: () => P.chased });
      }
      if (!chasers.length && P.chased) this.chat(sim, 'sixClear', ['ACT-C02', 'ACT-C03'], { pr: 4, key: 'sixclear', cool: 25, chance: 0.6 * CHATTER, rollCool: true, ok: () => !P.chased && this.time - this.hitT > 4 });
      P.chased = chasers.length > 0;
      if (pl.lockedBy > 0 && P.locked === 0 && m === 0) this.chat(sim, 'lockedOn', 'THR-08', { pr: 3, key: 'spike', cool: 20, ok: () => pl.lockedBy > 0 });
      P.locked = pl.lockedBy;
      // 失速與恢復、High-G 掉速、漂亮的機動
      if (s.stalled && !P.stalled) this.chat(sim, 'stall', ['FLT-03', 'FLT-02'], { pr: 2, key: 'stall', cool: 12, chance: CHATTER, ok: () => s.stalled });
      if (!s.stalled && P.stalled) this.chat(sim, 'stallRecovered', 'FLT-10', { pr: 4, key: 'recov', cool: 20, chance: CHATTER, ok: () => !s.stalled });
      P.stalled = s.stalled;
      if (s.highG && s.speed < pl.def.minControllableSpeed * 1.5) this.chat(sim, 'highGBleed', 'FLT-06', { pr: 4, key: 'bleed', cool: 40, chance: CHATTER });
      if (s.psm === 'active') this.chat(sim, 'psm', 'FLT-07', { pr: 4, key: 'psm', cool: 45, chance: CHATTER });
      // 玩家取得鎖定
      if (pl.weapons.hasLock() && !this.flags.shot) { this.flags.shot = true; this.chat(sim, 'playerLock', ['LCK-05', 'LCK-06'], { pr: 4, key: 'shot', cool: 40, ok: () => pl.weapons.hasLock() }); }
      if (!pl.weapons.hasLock()) this.flags.shot = false;
      // 僚機被咬尾（第 43.89 版：第二關打 boss 的時候不講，見 Stingray.updatePinned）
      if (!(sim.s2 && sim.s2.stage === 'boss' && !sim.s2.sinking)) for (const w of sim.wingmen) {
        if (!w.alive) continue;
        const tailed = (r: number) => w.alive && sim.hostilesOf(w).some((h) => h.target === w && h.pos.distanceTo(w.pos) < r);
        const ch = tailed(900);
        if (ch) this.chat(sim, w.slot === 'wing1' ? 'tailedBishop' : w.slot === 'wing2' ? 'tailedKing' : 'tailedVesper', w.slot === 'wing1' ? 'ALL-01' : w.slot === 'wing2' ? 'ALL-02' : 'ALL-03', { pr: 4, key: 'wch' + w.slot, cool: 35, chance: CHATTER, rollCool: true, ok: () => tailed(1400) });
      }
      // Cerberus 隊員被玩家咬住：向長機求救
      if (!st && pl.target && this.isCerb(pl.target) && pl.target.pos.distanceTo(pl.pos) < 1100 && pl.weapons.hasLock() && Math.random() < 0.02) this.plea(sim, pl.target);
      // 暴君的挑釁
      const ty = sim.enemies.find((x) => x.active && x.pilot === 'TYRANT');
      // 第 44.78 版（使用者指定）：「三個頭，一個意志」只在三架護衛都還活著時才能選（Cerberus 存活數含 Tyrant = 4）
      if (ty && ty.target === pl) { const full = ((sim.story as any).cerberusAlive?.() ?? 0) >= 4; if (this.chat(sim, 'tyrantTaunt', ['TYR-TAUNT1', 'TYR-TAUNT2', 'TYR-TAUNT3', 'TYR-EVADE'], { pr: 5, key: 'tytaunt', cool: 38, chance: 0.01, only: (id) => full || !id.startsWith('TYR-TAUNT3') })) { const q = this.queue.find((x) => x.id.startsWith('TYR-TAUNT3')); if (q) q.ok = () => ((sim.story as any).cerberusAlive?.() ?? 0) >= 4; } }      // 排隊中護衛被擊落：這句作廢
      // 離開作戰區
      if (Math.max(Math.abs(pl.pos.x), Math.abs(pl.pos.z)) > arenaLimits(sim.freeFlight).soft) this.chat(sim, 'outOfArea', 'AWX-OUT', { pr: 1, key: 'out', cool: 12 });
      // 地面火力與艦隊 ECM（第 41.6 版）
      if (!sim.s2 && sim.ground.some((g) => g.kind === 'aagun' && g.active && g.target === pl && g.burst > 0)) this.chat(sim, 'flak', 'GND-AA', { pr: 3, key: 'flak', cool: 45 });
      if (!this.flags.ecm && sim.time > 20 && sim.inEcm(pl.pos)) { this.flags.ecm = true; this.chat(sim, 'fleetEcm', 'SHIP-ECM', { pr: 3 }); }
    }
    this.pump(dt, sim);
  }
  private pendT = 0;
  private pendPart: { w: string; name: string } | null = null;
  private pendItem: Item | null = null;
  /**
   * 第 41.18 版：頭像的顯示。同一個人連續講好幾句（同一句的下一段、對話中自己接下一句、或排隊的下一句也是他）時，
   * 句與句之間的停頓不收起頭像，直到他講完最後一句才消失。
   */
  /** 第 41.64 版：電磁干擾的強度 0～1（核爆期間由主程式設定）：新播出的語音變成斷訊雜音、頭像干擾加重 */
  emp = 0;
  private held: Radio['current'] = null;
  get portraitCue(): Radio['current'] {
    if (this.current) { this.held = this.current; return this.current; }
    const h = this.held; if (!h) return null;
    const q: any = this.queue[0];
    const next = this.pendPart ? this.pendPart.w : this.pendItem ? this.pendItem.line.w : q && q.line ? q.line.w : null;
    if (next === h.who) return h;
    this.held = null; return null;
  }
  /** 第 43 版：一組劇情台詞結束（只通知一次） */
  private static fire(g: Item['grp']) { if (g && !g.fired) { g.fired = true; try { g.fn(); } catch (err) { console.error(err); } } }
  private pump(dt: number, sim: Sim | null) {
    // ---- 一次只有一個人講話。字幕與語音同步：有語音時，字幕一直留到語音真的念完才換下一段
    if (this.current) {
      let done: boolean;
      if (this.speaking) {
        let active = false;
        if (this.rec) active = !this.ended;
        const el = this.time - this.speakT, est = this.est;
        // 第 40.7 版：一句話一定顯示到「真的念完」，而且不會短於看得完的時間。
        //   已回報結束：有發出聲音 → 至少顯示估計時間的一半（語音引擎偶爾會提早回報）；根本沒有發出聲音（語音失敗）→ 照估計時間顯示完
        //   還沒結束：正在念、或還在準備（線上語音開始前會停頓一下）→ 一直等；只有保險上限（估計的 2.5 倍 + 8 秒）
        //   沒有任何聲音也沒有在準備 → 照估計時間顯示完（原本是 1.2 秒就換下一句，長句會一閃而過）
        if (this.ended) done = el >= (this.started ? Math.max(0.9, est * 0.5) : est);
        else if (this.started || active) done = el > est * 2.5 + 8;
        else done = el > est;
      } else done = this.time > this.current.until;
      if (done) {
        const w = this.current.who, name = this.current.name;
        this.speaking = false; this.rec?.stop(); this.rec = null;
        if (!this.parts.length && this.curItem) this.releaseLater(this.curItem.id, this.curItem.line.w);      // 第 44.05 版：劇情一次性台詞講完就排進釋放
        if (!this.parts.length && this.curItem && this.curItem.onDone) { const f = this.curItem.onDone; this.curItem.onDone = undefined; try { f(); } catch (err) { console.error(err); } }
        // 第 41.13 版：講完之後要有停頓（原本下一個人幾乎同時接話）：
        //   同一句台詞的下一段 0.3 秒；對話中換人 0.8 秒；不相干的下一句 1 秒
        if (this.parts.length) { this.current = null; this.pendT = this.time + 0.3; this.pendPart = { w, name }; }
        else if (this.curItem && this.curItem.chain) {
          let nx: Item | undefined = this.curItem.chain;
          while (nx && sim && ((nx.story && !nx.force && !this.alive(sim, nx.line.w as Who)) || (nx.ok && !nx.ok()))) nx = nx.chain;      // 劇情對話：輪到的人剛好陣亡就跳過
          // 第 44.47 版：插隊的台詞（例如無人機放出的那一刻「無人機大量發射！」）不等整段對話講完：這一句講完就先講它，再接回原本的對話
          { const j = nx ? this.queue.findIndex((q) => q.jump) : -1; if (j >= 0) { const ji = this.queue.splice(j, 1)[0]; ji.jump = false; ji.chain = nx; nx = ji; } }
          if (nx) { this.current = null; this.pendT = this.time + (nx.line.w === w ? 0.45 : 0.8); this.pendItem = nx; }
          else { Radio.fire(this.curItem.grp); this.current = null; this.curItem = null; this.gap = 1.0; }
        }
        else { if (this.curItem) Radio.fire(this.curItem.grp); this.current = null; this.curItem = null; this.gap = 1.0; }
      }
    }
    // 停頓結束：接著講（同一句的下一段，或對話的下一句）
    // 第 43.08 版：演出指定先不說話的角色（例如 ANZU 登場時的僚機）：輪到他們就等到演出結束
    const held = (w: string | undefined) => !!w && !!sim && ((!!sim.cine && !!sim.cine.hold && sim.cine.hold.includes(w)) || (w !== 'WN' && !!sim.s2 && sim.s2.countdown !== null && !sim.s2.cdDone));      // 第 43.12 版：震盪束倒數期間只有警告系統說話（「Incoming」之後才接其他台詞）
    if (!this.current && (this.pendPart || this.pendItem)) {
      if (this.pendItem && !this.pendPart && held(this.pendItem.line.w)) { this.pendT = Math.max(this.pendT, this.time + 0.8); return; }
      if (this.time >= this.pendT) {
        const pp = this.pendPart, pi = this.pendItem;
        this.pendPart = null; this.pendItem = null;
        if (pp) this.speakPart(pp.w as Who, pp.name);
        else if (pi) { if (this.settings.voice && !this.ensureVoice(pi.id, pi.line.w)) { this.pendItem = pi; this.pendT = this.time + 0.03; return; } this.speak(sim, pi); }      // 第 44.05 版：語音還在解碼就等一下（字幕跟著等）
      }
      return;
    }
    this.gap -= dt;
    if (!this.current && this.gap <= 0 && this.queue.length) {
      this.queue = this.queue.filter((q) => { const keep = !!q.keep || this.time - q.t < (q.story ? (q.pr <= 1 ? 45 : 8) : q.pr <= 1 ? 14 : 6); if (!keep) Radio.fire(q.grp); return keep; });      // 劇情核心台詞會等；其餘錯過時機就不播
      if (this.queue.length) {
        // 第 41 版：劇情台詞永遠排在最前面；其餘才比優先度與先後
        // 第 44.43 版（使用者指定：震盪束倒數的優先權在所有語音之上）：警告系統（WN）永遠排第一。
        //   原本只比「劇情、優先度、先後」，倒數期間被暫停的劇情台詞（優先度同為 0、排得比較早）卡在最前面，後面的倒數就跟著延遲
        this.queue.sort((a, b) => (a.line.w === 'WN' ? 0 : 1) - (b.line.w === 'WN' ? 0 : 1) || (a.jump ? 0 : 1) - (b.jump ? 0 : 1) || (b.story ? 1 : 0) - (a.story ? 1 : 0) || a.pr - b.pr || a.t - b.t);
        // 輪到時再確認一次：狀況已經結束、或說話的人已經不在了 → 這句（連同接在後面的回應）直接丟掉
        let it: Item | undefined;
        if (this.queue.length && held(this.queue[0].line.w)) { this.queue[0].t = this.time; return; }      // 排在最前面的人先不講（時間戳記往後推，不會因為等太久被丟掉）
        while ((it = this.queue.shift())) {
          if (it.ok && !it.ok()) { Radio.fire(it.grp); continue; }
          if (sim && !it.force && !this.alive(sim, it.line.w as Who)) { Radio.fire(it.grp); continue; }
          break;
        }
        if (it) { if (this.settings.voice && !this.ensureVoice(it.id, it.line.w)) { this.queue.unshift(it); return; } this.speak(sim, it); }      // 第 44.05 版：語音還在解碼就等一下
      }
    }
  }
  // ------------------------------------------------------------------ Cerberus 隊員與暴君的對話
  /** 第 44.78 版：最近一枚追玩家的飛彈在玩家的哪一邊：L 左、R 右、B 正後方或正前方（左右 30° 以內） */
  private missileSide(pl: Aircraft): 'L' | 'R' | 'B' | '' {
    let best: any = null, bd = 1e18;
    for (const m of pl.incoming as any[]) { if (!m || !m.pos) continue; const d = m.pos.distanceToSquared(pl.pos); if (d < bd) { bd = d; best = m; } }
    if (!best) return '';
    const f = pl.state.fwd, dx = best.pos.x - pl.pos.x, dz = best.pos.z - pl.pos.z, fl = Math.hypot(f.x, f.z) || 1, dl = Math.hypot(dx, dz) || 1;
    const side = (f.x * dz - f.z * dx) / (fl * dl);      // > 0：飛彈在右邊
    if (Math.abs(side) < 0.5) return 'B';      // sin 30° = 0.5：前後 30° 以內不分左右
    return side > 0 ? 'R' : 'L';
  }
  private isCerb(a: Aircraft) { return a.faction === 'enemy' && a.pilot !== 'TYRANT' && a.callsign.startsWith('CERBERUS'); }
  private tyrantAlive(sim: Sim) { return sim.enemies.some((e) => e.active && e.pilot === 'TYRANT'); }
  /** 隊員求救 → 暴君冷回。兩句綁在一起連續播出 */
  private plea(sim: Sim, member: Aircraft, missile = false) {
    const g = chatter('freePleas');
    if (g && g.enabled === false) return;
    if (!member.alive || !this.tyrantAlive(sim) || (this.cd.cbplea || -99) > this.time) return;
    const pool = CERB_PLEAS.map((x, i) => ({ ...x, n: i + 1 })).filter((x) => !!x.missile === missile && (this.cd['plea:' + x.n] || -99) < this.time);
    if (!pool.length) return;
    const x = pool[Math.floor(Math.random() * pool.length)];
    this.cd.cbplea = this.time + 26; this.cd['plea:' + x.n] = this.time + 120;
    // 隊員求救 → 暴君回應，綁在一起連續播出；第一句顯示發話隊員的呼號
    const rid = Math.random() < sim.story.assistChance && sim.story.assist(member) ? 'TYR-ASSIST' : `TYR-REPLY${x.n}`;      // 機率（任務腳本 tyrant.pleas.assistChance）：Tyrant 出手幫這一次
    const ok = () => member.active;      // 還沒輪到，隊員就被擊落了：不播
    const reply: Item = { id: rid, line: LINES[rid], pr: 2, t: this.time, ok };
    this.queue.push({ id: `CB-PLEA${x.n}`, line: LINES[`CB-PLEA${x.n}`], pr: 2, t: this.time, name: member.callsign, chain: reply, ok });
  }

}
