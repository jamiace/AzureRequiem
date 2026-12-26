// 用無頭 Chromium 跑網頁版原本的 Audio 類別（OfflineAudioContext），把一段 24 秒的飛行聲音存成 web.f32（48 kHz 雙聲道），給 audio_parity.cpp 比對。
// 用法：在 repo 根目錄 node tools/ue/audio_parity/web.mjs <網站資料夾：sound/sound_pack.bin、assets/default-sfx-*.bin> <輸出資料夾>；要有 three、esbuild、playwright
import { createRequire } from 'module';
import { build } from 'esbuild';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
const require = createRequire(import.meta.url), { chromium } = require('playwright');
const [www, out] = process.argv.slice(2), sfx = 'assets/' + fs.readdirSync(path.join(www, 'assets')).find((f) => f.startsWith('default-sfx-'));
const r = await build({
  stdin: { contents: `import * as A from './src/audio/Audio'; window.A = A;`, resolveDir: process.cwd() }, bundle: true, format: 'iife', write: false, logLevel: 'error', loader: { '.json': 'json' },
  plugins: [{ name: 'mp3', setup(b) { b.onResolve({ filter: /\.mp3$/ }, (a) => ({ path: path.basename(a.path), namespace: 'mp3' })); b.onLoad({ filter: /.*/, namespace: 'mp3' }, (a) => ({ contents: 'export default ' + JSON.stringify('pack:' + sfx + '#' + a.path), loader: 'js' })); } }],
});
const js = r.outputFiles[0].text;
const srv = http.createServer((q, s) => { const u = decodeURIComponent(q.url.split('?')[0].slice(1)); if (u === '') { s.setHeader('content-type', 'text/html'); s.end('<!doctype html><script src="x.js"></script>'); } else if (u === 'x.js') s.end(js); else { const f = path.join(www, u); if (fs.existsSync(f) && fs.statSync(f).isFile()) s.end(fs.readFileSync(f)); else { s.statusCode = 404; s.end(); } } });
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const br = await chromium.launch(), pg = await br.newPage(); pg.on('pageerror', (e) => console.error('頁面錯誤', e.message)); await pg.goto(`http://127.0.0.1:${srv.address().port}/`);
const b64 = await pg.evaluate(async () => {
  const SR = 48000, SEC = 24, B = 768, ctx = new OfflineAudioContext(2, SR * SEC, SR); window.AudioContext = function () { return ctx; };
  const C = Object.values(window.A).find((v) => typeof v === 'function' && v.prototype && v.prototype.setAircraft), a = new C(); a.volume = 1; await a.preload(); a.setAircraft('f14a'); a.start();
  let boomed = false;
  const step = (n) => {
    const t = (n * B) / SR, ab = t > 6 && t < 14, st = { active: t < 22, throttle: t < 3 ? .5 : t < 6 ? .8 : t < 14 ? 1 : .3, ab, abLevel: ab ? Math.min(1, (t - 6) / .8) : 0, speed: Math.min(1, .4 + t * .03), g: t > 9 && t < 12 ? 8 : 1, highG: t > 10 && t < 12, stall: t > 19 && t < 21, pullUp: t > 15 && t < 18,
      gun: false, laser: false, locking: false, locked: false, missile: false, missileDist: 1e9, lockedBy: 0, lockingBy: 0, psm: false, outOfArea: false, jetDist: 1e9, jetClosing: 0, jetPan: 0 };
    a.update(B / SR, st); if (t >= 8 && !boomed) { boomed = true; a.sample('sonicBoom', .5); }
  };
  step(0); for (let n = 1; n * B < SR * SEC; n++) ctx.suspend((n * B) / SR).then(() => { step(n); ctx.resume(); });
  const o = await ctx.startRendering(), f = new Float32Array(o.length * 2); for (let c = 0; c < 2; c++) { const d = o.getChannelData(c); for (let i = 0; i < d.length; i++) f[2 * i + c] = d[i]; }
  const u = new Uint8Array(f.buffer); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s);
});
fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'web.f32'), Buffer.from(b64, 'base64')); await br.close(); srv.close(); console.log('web.f32 寫好');
