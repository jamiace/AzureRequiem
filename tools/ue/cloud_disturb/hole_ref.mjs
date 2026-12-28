// 直接跑網頁版 NukeFX.ts 的 hole() 原碼（不改一個字，只包成函式），把每個時刻的洞印出來給 hole_test.cpp 比。用法：node hole_ref.mjs <NukeFX.ts>
import fs from 'fs';
import { stripTypeScriptTypes } from 'module';
const web = fs.readFileSync(process.argv[2], 'utf8');
const cut = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); if (i < 0 || j < 0) throw new Error('找不到 ' + a); return s.slice(i, j + b.length); };
const line = (s, re) => { const m = s.match(re); if (!m) throw new Error('找不到 ' + re); return m[0]; };
const code = [line(web, /export function nukeShockR[^\n]*/).replace('export ', ''), line(web, /const END = [^\n]*/), line(web, /const smooth01 = [^\n]*|function smooth01[^\n]*/), 'function ' + cut(web, 'hole(): NukeHole | null {', '\n  }')].join('\n');
const hole = new Function(stripTypeScriptTypes(code) + '\nreturn hole;')();
for (const alt of [0, 300, 500, 1500, 4000]) for (const base of [1100, 2700]) for (let t = 0; t <= 75; t += .25) {
  const h = hole.call({ t, cloudBase: base, pos: { x: 0, y: alt, z: 0 } });
  console.log(alt, base, t, h ? [h.R, h.R2, h.s, h.boost].join(' ') : '0 0 0 0');
}
