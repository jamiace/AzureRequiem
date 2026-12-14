import defaultScript from '../../data/mission-script.json';
import linesJson from '../../data/radio-lines.json';

/**
 * 任務腳本（第 41.4 版）：劇情導演（Director）的時間軸、台詞、波次進場、Tyrant 的階段，全部由這份資料決定。
 *   預設腳本 = data/mission-script.json（建置時內嵌）。
 *   玩家在「編成」頁匯入的腳本存在瀏覽器裡，蓋在預設腳本上面：物件逐欄合併、陣列整個取代、沒寫到的欄位照預設。
 *   以 _ 開頭的欄位是說明文字，遊戲忽略。
 */
export type LineSpec = string | { id: string; w?: string; en?: string; zh?: string; need?: string; if?: string; else?: LineSpec };
export interface ScriptBlock {
  enabled?: boolean;
  lines?: LineSpec[]; linesAlt?: LineSpec[]; linesRepeat?: LineSpec[]; linesBishop?: LineSpec[]; linesKing?: LineSpec[]; after?: LineSpec[];
  pr?: number; prAlt?: number; delay?: number; need?: string;
  [k: string]: any;
}

const KEY = 'azr.mission.v1';
const isObj = (v: any) => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** 把 over 蓋到 base 上：物件逐欄合併（遞迴）、其餘（數字、字串、陣列、null）整個取代 */
export function mergeScript(base: any, over: any): any {
  if (!isObj(over)) return over === undefined ? base : over;
  const out: any = isObj(base) ? { ...base } : {};
  for (const k of Object.keys(over)) out[k] = isObj(over[k]) && isObj(out[k]) ? mergeScript(out[k], over[k]) : over[k];
  return out;
}

let cached: any = null;
const LINES = linesJson as unknown as Record<string, { w: string; en: string; zh: string }>;
const ORIGINAL_LINES: Record<string, { w: string; en: string; zh: string }> = clone(LINES);
const WHO = new Set(['J2', 'J3', 'J4', 'AW', 'TY', 'CB', 'RV', 'LG', 'FC', 'WN']);

/** 腳本改過內容的台詞編號（只供檢查；錄音檔仍照原樣播放） */
export const EDITED_LINES = new Set<string>();
/** 一組台詞規格 → 台詞編號（只取 id；need／if／else 由劇情導演自己判斷） */
export function lineIds(list: any): string[] {
  const out: string[] = [];
  const one = (x: any) => { if (typeof x === 'string') out.push(x); else if (isObj(x) && typeof x.id === 'string') out.push(x.id); };
  if (Array.isArray(list)) list.forEach(one); else one(list);
  return out;
}
/**
 * 第 41.5 版：腳本是「完整」的——每一句台詞的說話者與內容（w、en、zh）直接寫在用到它的地方，
 * chatter 區是戰鬥中的通用台詞，lines 區是自己新增的台詞。這裡把它們全部登記到無線電的台詞表（蓋過內建的內容）。
 */
function registerLines(script: any): string[] {
  for (const k of Object.keys(LINES)) if (!(k in ORIGINAL_LINES)) delete LINES[k];
  for (const k of Object.keys(ORIGINAL_LINES)) LINES[k] = ORIGINAL_LINES[k];
  EDITED_LINES.clear();
  const bad: string[] = [];
  // 同一句台詞可能出現在好幾個地方（例如 Tyrant 的遺言在劇情與 chatter 都有）：只改了其中一處時，以改過的那一處為準
  const changed = new Set<string>();
  const put = (id: string, l: any) => {
    const w = String(l.w || (LINES[id] && LINES[id].w) || '');
    if ((!WHO.has(w) && w !== 'J1') || typeof l.en !== 'string') { bad.push(id); return; }
    const zh = typeof l.zh === 'string' ? l.zh : l.en;
    const o = ORIGINAL_LINES[id];
    const diff = !o || o.en !== l.en || o.zh !== zh || o.w !== w;
    if (!diff && changed.has(id)) return;
    if (diff) changed.add(id);
    if (o && (o.en !== l.en || o.w !== w)) EDITED_LINES.add(id); else EDITED_LINES.delete(id);
    LINES[id] = { w, en: l.en, zh };
  };
  // 寫在流程裡的台詞（任何帶有 id 與 en 的物件）
  const walk = (v: any) => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!isObj(v)) return;
    if (typeof v.id === 'string' && typeof v.en === 'string' && !v.id.includes('{')) put(v.id, v);
    for (const k of Object.keys(v)) if ((!k.startsWith('_') && k !== 'lines') || (k === 'lines' && Array.isArray(v[k]))) walk(v[k]);
  };
  walk(script);
  // lines 區：新增或覆寫（"編號": { w, en, zh }）
  const add = script && isObj(script.lines) ? script.lines : {};
  for (const id of Object.keys(add)) {
    if (id.startsWith('_')) continue;
    const l = add[id];
    if (!isObj(l)) { bad.push(id); continue; }
    put(id, l);
  }
  return bad;
}

export const MissionStore = {
  /** 預設腳本（未經合併） */
  defaults(): any { return clone(defaultScript); },
  /** 玩家匯入的腳本（沒有就是 null） */
  user(): any | null {
    try { const s = localStorage.getItem(KEY); return s ? JSON.parse(s) : null; } catch { return null; }
  },
  /** 目前生效的腳本（預設 + 玩家匯入） */
  get(): any {
    if (!cached) { cached = mergeScript(clone(defaultScript), MissionStore.user() || {}); registerLines(cached); }
    return cached;
  },
  /** 匯入：存進瀏覽器並立刻生效（下一次出擊開始套用）。回傳警告訊息（找不到的台詞編號等） */
  save(obj: any): string[] {
    if (!isObj(obj)) throw new Error('腳本必須是一個 JSON 物件');
    try { localStorage.setItem(KEY, JSON.stringify(obj)); } catch { /* 無法儲存：只在這次執行有效 */ }
    cached = mergeScript(clone(defaultScript), obj);
    const bad = registerLines(cached);
    return [...bad.map((id) => `台詞 ${id} 的格式不對（要有 w、en、zh；w 只能是 J2、J3、J4、AW、TY、CB），已略過`), ...MissionStore.check(cached)];
  },
  reset() { try { localStorage.removeItem(KEY); } catch { /* 忽略 */ } cached = null; MissionStore.get(); },
  /** 找出腳本裡引用、但台詞表裡沒有的台詞編號 */
  check(script: any): string[] {
    const missing = new Set<string>();
    const walk = (v: any, key = '') => {
      if (Array.isArray(v)) { if (/^(lines|linesAlt|linesRepeat|linesBishop|linesKing|after|pairC4|pairOther)$/.test(key)) v.forEach((x) => spec(x)); else v.forEach((x) => walk(x)); return; }
      if (isObj(v)) { for (const k of Object.keys(v)) if (!k.startsWith('_') && k !== 'lines' || (k === 'lines' && Array.isArray(v[k]))) walk(v[k], k); if (v.assistLine) spec(v.assistLine); }
    };
    const spec = (x: LineSpec | undefined) => {
      if (!x) return;
      if (typeof x === 'string') { const id = x.replace('{dir}', 'E').replace('{num}', '04'); if (!LINES[id]) missing.add(x); return; }
      if (isObj(x)) { spec(x.id); spec(x.else); }
    };
    walk(script);
    return [...missing].map((id) => `找不到台詞 ${id}（請在 data/radio-lines.json 或腳本的 lines 區加上它）`);
  },
};
export const missionScript = () => MissionStore.get();
