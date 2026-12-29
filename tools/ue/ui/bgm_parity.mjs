// 空戰換曲比對：網頁版第一關（src/game/Director.ts，劇情模式）真的打幾場，每一步把戰況餵給 Unreal 版 AzrBgmCore.h，比兩邊在哪一步換到第幾號。網頁版在飛機移動之前看距離，所以這裡早一步（1/60 秒）算一樣
// 用法（repo 根目錄，node_modules 裡有 esbuild、three）：node tools/ue/ui/bgm_parity.mjs；要有 g++
import { execFileSync } from 'node:child_process'; import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, resolve } from 'node:path';
const root = resolve(import.meta.dirname, '../../..'), dir = mkdtempSync(join(tmpdir(), 'bgm'));
try {
  execFileSync('node', ['tools/ue/run-ts.mjs', 'tools/ue/ui/bgm_play.ts', dir], { cwd: root, stdio: 'inherit' });
  execFileSync('g++', ['-std=c++17', '-O1', '-Wall', '-Wextra', '-I', join(root, 'ue/Source/AzureRequiem'), join(import.meta.dirname, 'bgm_parity.cpp'), '-o', join(dir, 'b')], { stdio: 'inherit' });
  let bad = 0, n = 0;
  for (const g of JSON.parse(readFileSync(join(dir, 'games.json')))) {
    writeFileSync(join(dir, 'in'), g.steps.map((s) => s.join(' ')).join('\n') + '\n');
    const ours = execFileSync(join(dir, 'b'), [join(dir, 'in')], { maxBuffer: 1 << 28 }).toString().trim().split('\n').map((l) => l.split(' ').map(Number)), changes = []; let miss = 0, was = 0;
    ours.forEach(([cue, level], i) => { const w = g.web[i], v = g.web[i + 1] || w; if (cue === v[0] && level === v[1]) return note(w); if (cue !== w[0] || level !== w[1]) { if (!miss++) console.log(`  不同：${g.steps[i][0]} 秒，網頁 ${w}，現在 ${cue},${level}`); } note(w); function note(w) { if (w[0] !== was) { was = w[0]; changes.push(`${g.steps[i][0].toFixed(0)} 秒→${was}`); } } });
    n += ours.length; bad += miss; console.log(`${g.name}（${g.result || '時間到'}）：${ours.length} 步，不同 ${miss} 步。${changes.join('  ')}`);
  }
  console.log(`共 ${n} 步，不同 ${bad} 步`); process.exitCode = bad ? 1 : 0;
} finally { rmSync(dir, { recursive: true, force: true }); }
