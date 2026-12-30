// 第二關 ANZU 的台詞流程表（src/game/Stingray.ts 的 V、KILL、PIN、OPEN_CH、DIST_CALL）→ Sim/AzrStingrayLines.generated.h
//   直接執行網頁版那幾行，不手抄（註解裡的假條目不會混進來）。用法（repo 根目錄）：node tools/ue/export-stingray-lines.mjs
import fs from 'node:fs';
const src = fs.readFileSync('src/game/Stingray.ts', 'utf8');
const a = src.indexOf("const M = (n: string) => 'M2-' + n;"), b = src.indexOf('type Run = {');
if (a < 0 || b < a) throw new Error('Stingray.ts 的台詞表位置變了');
const js = src.slice(a, b)
  .replace("(n: string)", '(n)').replace(/const (V|KILL|PIN|DIST_CALL): .*? = (\{|\[)(?=\s*$|\[)/gm, 'const $1 = $2')
  .replace(/const (V|KILL|PIN|DIST_CALL): .*? = \{ /gm, 'const $1 = { ');
const t = new Function(js + '\nreturn { V, KILL, PIN, OPEN_CH: [...OPEN_CH], DIST_CALL };')();
const s = (x) => JSON.stringify(x), list = (l) => '{' + (l || []).map(s).join(', ') + '}';
const num = (x) => (Number.isInteger(x) ? x + '.0' : String(x));
let o = '// 由 tools/ue/export-stingray-lines.mjs 從 src/game/Stingray.ts 產生，不要手改\n#pragma once\n';
o += '#define AZR_S2_V \\\n' + Object.entries(t.V).map(([k, v]) => `  {${s(k)}, {${v.map((x) => (typeof x === 'number' ? `RunStep(${num(x)})` : `RunStep(${s(x)})`)).join(', ')}}}`).join(', \\\n') + '\n';
o += '#define AZR_S2_KILL \\\n' + Object.entries(t.KILL).map(([k, v]) => `  {${s(k)}, ${list(v)}}`).join(', \\\n') + '\n';
o += '#define AZR_S2_PIN \\\n' + Object.entries(t.PIN).map(([k, p]) => `  {${s(k)}, {${['on', 'clear', 'self', 'many', 'manyClear', 'long', 'longClear'].map((f) => list(p[f])).join(', ')}}}`).join(', \\\n') + '\n';
o += '#define AZR_S2_OPEN ' + t.OPEN_CH.map(s).join(', ') + '\n';
o += '#define AZR_S2_DIST \\\n' + t.DIST_CALL.map(([k, v]) => `  {${num(k)}, ${list(v)}}`).join(', \\\n') + '\n';
fs.writeFileSync('ue/Source/AzureRequiem/Sim/AzrStingrayLines.generated.h', o);
console.log(Object.keys(t.V).length + ' 段對話');
