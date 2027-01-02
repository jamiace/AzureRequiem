// 配樂比對：網頁版 src/audio/Music.ts 和 Unreal 版 AzrMusicCore.h 跑同一段劇本（換曲、暫停、壓低、輪流、只播一次接下一首），逐點比每首的音量
// 用法：node tools/ue/ui/music_parity.mjs <esbuild 所在的 node_modules>；要有 g++
import { createRequire } from 'node:module'; import { execFileSync } from 'node:child_process'; import { mkdtempSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, resolve } from 'node:path'; import { pathToFileURL } from 'node:url';
const root = resolve(import.meta.dirname, '../../..'), dir = mkdtempSync(join(tmpdir(), 'mus')), esbuild = createRequire(join(resolve(process.argv[2]), 'x.js'))('esbuild');
const stub = { name: 'stub', setup(b) { b.onResolve({ filter: /StallWatch|assetCache/ }, a => ({ path: a.path, namespace: 's' })); b.onLoad({ filter: /.*/, namespace: 's' }, () => ({ contents: 'export const STALL={tag(){}};export const cachedBlob=async()=>null' })); } };
await esbuild.build({ entryPoints: [join(root, 'src/audio/Music.ts')], bundle: true, format: 'esm', outfile: join(dir, 'm.mjs'), plugins: [stub] });
const all = []; globalThis.location = { protocol: 'file:' };      // file: ＝直接用檔案路徑，不下載
globalThis.Audio = class { volume = 0; currentTime = 0; loop = false; paused = true; h = {}; _s = ''; constructor() { all.push(this); } get src() { return this._s; } set src(v) { this._s = v; } get key() { return +/music\/(\d\d)/.exec(this._s)?.[1] || 0; } get duration() { return this.key ? 30 + this.key : NaN; } addEventListener(n, f) { (this.h[n] ||= []).push(f); } load() {} pause() { this.paused = true; } play() { this.paused = false; return Promise.resolve(); } };
const { MusicPlayer } = await import(pathToFileURL(join(dir, 'm.mjs'))); const m = new MusicPlayer(); let got = [];
m.onCueEnd = c => c === 9 ? [1, 10] : 0;
for (let i = 0; i < 60 * 260; i++) {
  if (i === 0) m.play(7); if (i === 300) m.play(0, 1, .4); if (i === 324) m.play(1); if (i === 600) m.play(5); if (i === 1200) m.setDuck(true); if (i === 1500) m.setDuck(false);
  if (i === 1800) m.setPaused(true); if (i === 1980) m.setPaused(false); if (i === 4200) m.volume = .3; if (i === 5400) m.play(9); if (i === 9000) m.play(11); if (i === 11000) m.play(1, .6); if (i === 11400) m.play(0);
  if (i === 9300) m.setDuck(true); if (i === 9400) m.fullTarget = 1; if (i === 9900) m.fullTarget = 0; if (i === 10300) m.setDuck(false); if (i === 12000) m.play(5); if (i === 12300) m.holdLoop();      // 墜機演出開到最大；播完就停、不再循環
  m.update(1 / 60); if (i % 6 === 0) { const v = Array(13).fill(0); for (const t of m.tracks) v[+t.key - 1] += t.el.volume; got.push([i, ...v]); }
  for (const a of all) if (!a.paused && a.key) { a.currentTime += 1 / 60; if (a.currentTime >= a.duration) { if (a.loop) a.currentTime -= a.duration; else { a.paused = true; (a.h.ended || []).forEach(f => f()); } } }
  await null;
}
execFileSync('g++', ['-std=c++17', '-O1', '-I', join(root, 'ue/Source/AzureRequiem'), join(import.meta.dirname, 'music_parity.cpp'), '-o', join(dir, 'm')], { stdio: 'inherit' });
const ours = execFileSync(join(dir, 'm')).toString().trim().split('\n').map(l => l.split(' ').map(Number)); let worst = 0, at = null, changes = new Set();
got.forEach((g, r) => g.slice(1).forEach((v, k) => { if (v > .01) changes.add(k + 1); const d = Math.abs(v - ours[r][k + 1]); if (d > worst) { worst = d; at = [g[0] / 60, k + 1, v, ours[r][k + 1]]; } }));
console.log(`比了 ${got.length} 個時間點 × 13 首，出過聲的曲子 ${[...changes].sort((a, b) => a - b).join('、')}；最大差 ${worst.toFixed(4)}（網頁版自己有 .004 的更新門檻）`, at); process.exit(worst > .02 ? 1 : 0);
