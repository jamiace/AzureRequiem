/**
 * 匯出無線電台詞清單給「無線電語音工作室」（tools/voice-studio）：每一句的角色、英文、中文，
 * 以及遊戲 voice\ 資料夾要的檔名（長句照字幕分段，一段一個檔）。
 * 執行：npm run voice-lines → tools/voice-studio/lines.json
 */
(globalThis as any).window = globalThis; (globalThis as any).Image = class {}; (globalThis as any).localStorage = { getItem: () => null, setItem() {} };
import linesJson from '../data/radio-lines.json';
import { splitLine, voiceFile, VOICE_CAST, VOICE_PREFIX } from '../src/game/Radio';
import * as fs from 'fs';
const L = linesJson as Record<string, { w: string; en: string; zh: string }>;
const lines: unknown[] = [];
for (const id of Object.keys(L)) {
  const l = L[id]; if (!VOICE_PREFIX[l.w]) continue;
  const ps = splitLine(l.en, l.zh);
  lines.push({ id, w: l.w, en: l.en, zh: l.zh, parts: ps.map((p, i) => ({ file: voiceFile(l.w, id, i, ps.length), en: p.en, zh: p.zh })) });
}
const cast: Record<string, unknown> = {};
for (const w of Object.keys(VOICE_PREFIX)) { const c = (VOICE_CAST as any)[w]; cast[w] = { label: c.label, gender: c.gender, prefix: VOICE_PREFIX[w] }; }
fs.writeFileSync('tools/voice-studio/lines.json', JSON.stringify({ cast, lines }));
console.log(`匯出 ${lines.length} 句 → tools/voice-studio/lines.json`);
