// 用無頭 Chromium 跑網頁版原本的 Audio 類別（OfflineAudioContext），把一段 24 秒的飛行聲音存成 web.f32（48 kHz 雙聲道），給 audio_parity.cpp 比對。
// 戰鬥那一段（42 秒，web_fight.f32）：機砲、鎖定、警報、雷射、別架飛機、每一種單發。播放速度的隨機值固定在中間，兩邊才比得起來。
// 用法：在 repo 根目錄 node tools/ue/audio_parity/web.mjs <網站資料夾：sound/sound_pack.bin、assets/default-sfx-*.bin> <輸出資料夾>；要有 three、esbuild、playwright
import { createRequire } from 'module';
import { build } from 'esbuild';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
const require = createRequire(import.meta.url), { chromium } = require('playwright');
const [www, out] = process.argv.slice(2), sfx = 'assets/' + fs.readdirSync(path.join(www, 'assets')).find((f) => f.startsWith('default-sfx-'));
const r = await build({
  stdin: { contents: `import * as A from './src/audio/Audio'; import { COMMON } from './src/data/common'; COMMON.tlsVolume = .75; window.A = A;`, resolveDir: process.cwd() }, bundle: true, format: 'iife', write: false, logLevel: 'error', loader: { '.json': 'json' },
  plugins: [{ name: 'mp3', setup(b) { b.onResolve({ filter: /\.mp3$/ }, (a) => ({ path: path.basename(a.path), namespace: 'mp3' })); b.onLoad({ filter: /.*/, namespace: 'mp3' }, (a) => ({ contents: 'export default ' + JSON.stringify('pack:' + sfx + '#' + a.path), loader: 'js' })); } }],
});
// tlsVolume .75：data/default-tuning.json 蓋掉的值
const js = r.outputFiles[0].text;
const srv = http.createServer((q, s) => { const u = decodeURIComponent(q.url.split('?')[0].slice(1)); if (u === '') { s.setHeader('content-type', 'text/html'); s.end('<!doctype html><script src="x.js"></script>'); } else if (u === 'x.js') s.end(js); else { const f = path.join(www, u); if (fs.existsSync(f) && fs.statSync(f).isFile()) s.end(fs.readFileSync(f)); else { s.statusCode = 404; s.end(); } } });
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const br = await chromium.launch(), pg = await br.newPage(); pg.on('pageerror', (e) => console.error('頁面錯誤', e.message)); await pg.goto(`http://127.0.0.1:${srv.address().port}/`);
for (const fight of [false, true]) {
const b64 = await pg.evaluate(async (fight) => {
  const SR = 48000, SEC = fight ? 42 : 24, B = 768, ctx = new OfflineAudioContext(2, SR * SEC, SR); window.AudioContext = function () { return ctx; };
  const C = Object.values(window.A).find((v) => typeof v === 'function' && v.prototype && v.prototype.setAircraft), a = new C(); a.volume = 1; await a.preload(); a.setAircraft('f14a'); a.start();
  const cues = [[2, 'launch'], [3, 'gunFar', 400, .5], [6.5, 'explosion', 800, -.6], [8, 'explBig', 1500, .3], [10, 'explHit', 200, 0], [11, 'spark', 60, .9], [11.5, 'flare'], [12, 'select'], [12.4, 'select2'], [12.8, 'selectSp'], [13.2, 'empty'], [13.5, 'deny'], [14, 'hit'], [15, 'hitMissile'], [26, 'eml'], [29, 'nuke', .8], [36, 'defeat'], [38, 'victory'], [40, 'passMissile', 90, -.8]];
  if (fight) { Object.defineProperty(ctx, 'state', { get: () => 'running' }); a.sfxVol = 1; a.prepareSynth(); }      // 離線算的時候停在格子之間，state 會是 suspended，play() 就不播
  let boomed = false;
  const step = (n) => {
    const t = (n * B) / SR, ab = t > 6 && t < 14, st = { active: t < 22, throttle: t < 3 ? .5 : t < 6 ? .8 : t < 14 ? 1 : .3, ab, abLevel: ab ? Math.min(1, (t - 6) / .8) : 0, speed: Math.min(1, .4 + t * .03), g: t > 9 && t < 12 ? 8 : 1, highG: t > 10 && t < 12, stall: t > 19 && t < 21, pullUp: t > 15 && t < 18,
      gun: false, laser: false, locking: false, locked: false, missile: false, missileDist: 1e9, lockedBy: 0, lockingBy: 0, psm: false, outOfArea: false, jetDist: 1e9, jetClosing: 0, jetPan: 0 };
    if (fight) {
      const on = (x, y) => t >= x && t < y; Object.assign(st, { active: t < 34, throttle: 0, speed: 0, ab: false, abLevel: 0, g: 1, highG: false, stall: false, pullUp: false, gun: on(.5, 1.5), locking: on(3.5, 4.5), locked: on(4.5, 6), missile: on(16, 19), missileDist: t < 17 ? 5000 : t < 18 ? 2000 : 800, laser: on(22, 25), jetDist: on(19, 22) ? 100 : 1e9, jetClosing: 200, jetPan: -.5 });
      a.update(B / SR, st); const rnd = Math.random; Math.random = () => .5; while (cues.length && t >= cues[0][0]) { const c = cues.shift(); if (c[1] === 'nuke') a.playNuke(c[2]); else a.play(c[1], c[2] || 0, c[3] || 0); } Math.random = rnd; return;
    }
    a.update(B / SR, st); if (t >= 8 && !boomed) { boomed = true; a.sample('sonicBoom', .5); }
  };
  step(0); for (let n = 1; n * B < SR * SEC; n++) ctx.suspend((n * B) / SR).then(() => { step(n); ctx.resume(); });
  const o = await ctx.startRendering(), f = new Float32Array(o.length * 2); for (let c = 0; c < 2; c++) { const d = o.getChannelData(c); for (let i = 0; i < d.length; i++) f[2 * i + c] = d[i]; }
  const u = new Uint8Array(f.buffer); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s);
}, fight);
fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, fight ? 'web_fight.f32' : 'web.f32'), Buffer.from(b64, 'base64')); await pg.reload();
}
await br.close(); srv.close(); console.log('web.f32、web_fight.f32 寫好');
