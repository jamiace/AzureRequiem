/**
 * UE5 移植：MissionScript（任務腳本合併、台詞登記、檢查）的參考值
 *   輸出 <輸出資料夾>/mission_script_golden.json：
 *     default：預設腳本生效後的 LINES（含順序）、EDITED_LINES、check 的警告
 *     saved：匯入一份測試腳本（改台詞、加台詞、格式錯的台詞、覆寫陣列、引用不存在的台詞）後的同一組資料與 save 的警告、合併後的腳本
 *     lineIds：幾組台詞規格 → 編號
 *   瀏覽器的 localStorage 換成記憶體替身
 * 用法：node tools/ue/run-ts.mjs tools/ue/export-mission-script.ts <輸出資料夾>
 */
import * as fs from 'fs';
import * as path from 'path';
import './stub-browser';
import { MissionStore, EDITED_LINES, lineIds, mergeScript } from '../../src/game/MissionScript';
import { ALL_LINES } from '../../src/game/Radio';

const outDir = process.argv[2];
if (!outDir) { console.error('用法：node tools/ue/run-ts.mjs tools/ue/export-mission-script.ts <輸出資料夾>'); process.exit(1); }
const snap = () => ({ lines: Object.keys(ALL_LINES).map((k) => [k, ALL_LINES[k]]), edited: [...EDITED_LINES] });
const def = MissionStore.get();
const out: any = { default: { ...snap(), check: MissionStore.check(def) } };
const TEST_SCRIPT = {
  name: 'TEST', music: null, _x: 1,
  waves: { list: { 1: { onSpawn: { lines: [{ id: 'SCN-0101', w: 'AW', en: 'Changed text.', zh: '改過的字' }, 'NOPE-01', { id: 'NEW-X', w: 'TY', en: 'New line' }, { id: 'BAD-W', w: 'ZZ', en: 'x' }] } } } },
  lines: { 'ADD-1': { w: 'J2', en: 'Added', zh: '新增' }, 'ADD-2': 'bad', _c: 1, 'ADD-3': { en: 'no w' } },
  beats: { extra: { lines: ['SCN-{dir}-X', { id: 'MISSING-2', else: 'MISSING-3' }], assistLine: 'MISSING-4' } },
};
const warn = MissionStore.save(TEST_SCRIPT);
out.saved = { ...snap(), warn, script: MissionStore.get(), check: MissionStore.check(MissionStore.get()) };
MissionStore.reset();
out.reset = snap();
out.lineIds = [lineIds(['A', { id: 'B' }, { x: 1 }, 3]), lineIds('C'), lineIds({ id: 'D' }), lineIds(null), lineIds([{ id: 5 }])];
out.merge = [mergeScript({ a: 1, b: { c: 2, d: [1] } }, { b: { d: [9], e: null }, f: 'x' }), mergeScript({ a: 1 }, 5), mergeScript({ a: 1 }, undefined), mergeScript(3, { z: 1 })];
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'mission_script_golden.json'), JSON.stringify(out));
fs.writeFileSync(path.join(outDir, 'mission_script_test_input.json'), JSON.stringify(TEST_SCRIPT));
console.log(`台詞 ${out.default.lines.length} 句；匯入後 ${out.saved.lines.length} 句、警告 ${warn.length} 則`);
