// UE 移植：列出遊戲邏輯（src/game、src/ai、src/combat）裡所有用到全域亂數的地方，輸出 Markdown 表格
//   抓：Math.random、core/math 的 rand(…)／randSign()、Stingray 的 rnd(…)、Ground 的 gauss()（各抽兩次）
//   用法：node tools/ue/list-random-sites.mjs > 表格.md（在 repo 根目錄執行）；ue/Source/AzureRequiem/Sim/RANDOM_SITES.md 的表格就是它的輸出
import * as fs from 'fs';
import * as path from 'path';
const dirs = ['src/game', 'src/ai', 'src/combat'];
const D03 = new Set(['D03.ts', 'D03Mission.ts', 'm3Geo.ts']);
const DEBUG = new Set(['DebugUav.ts', 'Range.ts']);
// 這兩個檔的 rnd 是區域的決定性亂數，不動全域亂數：SpecialWeapons = 效果自己的 mulberry(seed)、Ground = 島嶼放置的 LCG rng(seed)
const LOCAL_RND = new Set(['SpecialWeapons.ts', 'Ground.ts']);
const pats = [
  ['Math.random', /Math\.random\(\)/g],
  ['rand()', /(?<![A-Za-z_.])rand\(/g],
  ['randSign()', /(?<![A-Za-z_.])randSign\(\)/g],
  ['rnd()', /(?<![A-Za-z_.])rnd\(/g],
  ['gauss()', /(?<![A-Za-z_.])gauss\(\)/g],
];
const rows = [];
let total = 0, totalCalls = 0;
for (const d of dirs) for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.ts')).sort()) {
  const lines = fs.readFileSync(path.join(d, f), 'utf8').split('\n');
  lines.forEach((ln, i) => {
    const code = ln.replace(/\/\/.*$/, '');
    // 定義本身不算呼叫：const rnd = (a, b) => a + Math.random()…、const gauss = () => …Math.random()…
    const isDef = /const (rnd|gauss) = /.test(code);
    const hits = []; let local = false;
    for (const [name, re] of pats) {
      const n = (code.match(re) || []).length;
      if (!n) continue;
      if (isDef && name !== 'Math.random') continue;
      if (name === 'rnd()' && LOCAL_RND.has(f)) { local = true; hits.push(`區域 rnd×${n}`); continue; }
      hits.push(`${name}×${n}`);
      if (!D03.has(f) && !isDef) totalCalls += name === 'gauss()' ? 2 * n : n;
    }
    if (!hits.length) return;
    total++;
    const scope = D03.has(f) ? 'D03（不移植）' : DEBUG.has(f) ? '除錯用' : isDef ? '定義' : local && hits.every((h) => h.startsWith('區域')) ? '不動全域亂數' : '';
    const snip = code.trim().replace(/\|/g, '\\|').slice(0, 110);
    rows.push(`| ${d.replace('src/', '')}/${f}:${i + 1} | ${hits.join(' ')} | ${scope} | \`${snip.replace(/`/g, "'")}\` |`);
  });
}
console.log('| 位置 | 呼叫 | 備註 | 程式（截前 110 字） |');
console.log('|---|---|---|---|');
for (const r of rows) console.log(r);
console.log(`\n共 ${total} 行；D03 以外動到全域亂數的呼叫合計 ${totalCalls} 處（定義行不算、改算每次呼叫：gauss() 一次 = 兩次 Math.random、rnd(a, b) 一次 = 一次；區域 rnd 不算；含除錯用的 DebugUav）`);
