// 動態閃爍錄影（CLAUDE.md 3.7 動態閃爍檢查；導演 2026-12-18 線上 47.11：地平線附近遠方的海面和陸地、連山都會不停小閃動）。
// 用法：node tools/flicker-shoot.mjs <dist 或 網址> <輸出資料夾> [前綴=資料夾 ...] [--q farsea=0] [--preview]
// 機位與路線在 tools/regress-cams.json 的 flicker；輸出 frames/*.jpg、frames.json、meta.json，量測用 tools/flicker-measure.py。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); if (i < 0) return d; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const PROFILE = opt('profile', path.join('D:/Azure_Unreal/_work/tmp', 'azr_flick'));
const ONLY = (opt('only', '') || '').split(',').filter(Boolean);
const NOSEED = argv.includes('--noseed'); if (NOSEED) argv.splice(argv.indexOf('--noseed'), 1);
const WX = +opt('x', 740), WY = +opt('y', 460);
const [src, outDir, ...rootArgs] = argv;
if (!src || !outDir) { console.error('用法：node tools/flicker-shoot.mjs <dist 或 網址> <輸出資料夾> [前綴=資料夾 ...] [--q 額外網址參數]'); process.exit(2); }
const CAMS = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'regress-cams.json'), 'utf8'));
const FL = CAMS.flicker; const [VW, VH] = CAMS.viewport || [960, 600];
const XQ = opt('q', ''); const PREVIEW = argv.includes('--preview'); if (PREVIEW) argv.splice(argv.indexOf('--preview'), 1);
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now(); const tt = () => ((Date.now() - T0) / 1000).toFixed(1);
const log = (...a) => { const s = tt() + ' ' + a.join(' '); console.log(s); fs.appendFileSync(path.join(outDir, 'shoot.log'), s + '\n'); };
const PORT = 8126, DBG = 9337;

// ---- 來源：網址直接用；資料夾用內建小伺服器（同一路徑前面的優先，和 deploy-check 一樣）
let base, srv = null;
if (/^https?:/.test(src)) base = src.replace(/\/?$/, '/');
else {
  const roots = [['', src], ...rootArgs.map((a) => (a.includes('=') ? a.split('=') : ['', a]))].map(([p, r]) => [p.replace(/^\/|\/$/g, ''), r]);
  const CT = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', wasm: 'application/wasm', ktx2: 'image/ktx2', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', glb: 'model/gltf-binary', mp3: 'audio/mpeg', ico: 'image/x-icon', css: 'text/css' };
  const find = (rel) => { for (const [p, r] of roots) { let sub = rel; if (p) { if (rel !== p && !rel.startsWith(p + '/')) continue; sub = rel.slice(p.length + 1); } const f = path.join(r, sub); if (sub && fs.existsSync(f) && fs.statSync(f).isFile()) return f; } return null; };
  srv = http.createServer((q, s) => { let rel = decodeURIComponent(q.url.split('?')[0]).replace(/^\/+/, ''); if (!rel) rel = 'index.html'; const f = rel.includes('..') ? null : find(rel); if (!f) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': CT[f.split('.').pop().toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); fs.createReadStream(f).pipe(s); });
  await new Promise((r) => srv.listen(PORT, '127.0.0.1', r));
  base = `http://127.0.0.1:${PORT}/`;
}

// ---- Chrome（一般可見的前景小視窗）
fs.mkdirSync(PROFILE, { recursive: true });
// 用 PowerShell Start-Process 開，視窗才會到前景（node 直接 spawn 的 Chrome 從沒到過前景；ROG 實測這種狀況 47.10、47.11 冷開都會被 GPU 看門狗殺，不是玩家的狀況）
const CARGS = [`--user-data-dir=${PROFILE}`, `--remote-debugging-port=${DBG}`, '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', `--window-size=${VW},${VH}`, `--window-position=${WX},${WY}`, '--new-window', 'about:blank'];
const chrome = spawn('powershell', ['-NoProfile', '-Command', `Start-Process 'C:/Program Files/Google/Chrome/Application/chrome.exe' -ArgumentList ${CARGS.map((a) => `'${a}'`).join(',')}`], { stdio: 'ignore' });
let pg; for (let i = 0; i < 120 && !pg; i++) { try { const L = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json(); pg = L.find((x) => x.type === 'page'); } catch { /* */ } if (!pg) await sleep(250); }
if (!pg) { console.error('Chrome 沒開起來'); process.exit(1); }
const ws = new WebSocket(pg.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pend = new Map(); const st = { ready: false, errors: [], lost: [] };
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); return; }
  if (d.method === 'Runtime.consoleAPICalled') { const s = d.params.args.map((a) => a.value ?? a.description ?? '').join(' '); if (/\[cloudview\] ready/.test(s)) st.ready = true; if (/webglcontextlost/i.test(s)) st.lost.push(tt() + ' ' + s); if (d.params.type === 'error') st.errors.push(tt() + ' ' + s.slice(0, 200)); }
  if (d.method === 'Runtime.exceptionThrown') st.errors.push(tt() + ' EXC ' + JSON.stringify(d.params.exceptionDetails).slice(0, 200)); });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e, ms = 6000) => { const d = await Promise.race([send('Runtime.evaluate', { expression: e, returnByValue: true }), sleep(ms).then(() => null)]); return d ? d.result?.result?.value : '__TIMEOUT__'; };
await send('Runtime.enable'); await send('Page.enable');
let seedScript = null;


// ---- 動態閃爍錄影（導演 2026-12-18 線上 47.11：「地平線附近遠方的海面和陸地會不停的小閃動」「連山都會閃動」）
// regress-cams.json 的 flicker：第三關市區上空中低空、往海岸看（地平線一半海一半山），鏡頭照固定路線邊飛邊轉（不清雲的歷史），
// 錄 record_s 秒每一格（CDP screencast，每格都回 ack），存 frames/NNNN.jpg 與 frames.json（每格時間），給 tools/flicker-measure.py 量
const meta = { source: src, base, q: XQ, start: new Date().toISOString(), profile: PROFILE, cam: FL };
const HIDE_DOM = `(()=>{const cv=__game.renderer.domElement;for(const el of document.body.querySelectorAll('body > *')){if(el!==cv&&!el.contains(cv))el.style.visibility='hidden';}return 1})()`;
const sd = (FL.seed >>> 0) || 1;
await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{let s=${sd}>>>0;Math.random=()=>{s=(s+0x6D2B79F5)>>>0;let t=s;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296};document.addEventListener('webglcontextlost',()=>console.warn('webglcontextlost'),true);})()` });
const q = `?sky=${FL.sky}` + (XQ ? '&' + XQ : '');
for (let attempt = 1; attempt <= 3 && !st.ready; attempt++) {
  await send('Page.navigate', { url: base + 'index.html' + q }); log('開頁', q, attempt);
  const tEnd = Date.now() + 480000; let launched = false;
  while (Date.now() < tEnd && !st.ready) {
    await sleep(1000);
    const s = await ev(`(()=>{const g=window.__game;return g?JSON.stringify({mode:g.mode,scr:g.screens&&g.screens.current,boot:!!g.bootWarming,comp:g.compilingSortie===null?null:1,fx:!!g.fxWarm}):null})()`, 4000);
    if (!s || s === '__TIMEOUT__') continue;
    const o = JSON.parse(s);
    if (!launched && o.scr === 'menu' && !o.boot) { await ev(`(()=>{const g=window.__game;g.pause=()=>{};const st=g.roster.settings;st.mission=${JSON.stringify(FL.mission)};st.story=false;st.d02Search=false;st.d03Mission=${!!FL.d03Mission};g.launch(undefined);return 1})()`); launched = true; log('出擊', FL.mission); }
    if (launched && o.mode === 'playing' && o.comp === null && !o.fx) st.ready = true;
  }
}
if (!st.ready) { log('逾時'); process.exit(1); }
meta.version = await ev(`(document.documentElement.innerHTML.match(/"(4\\d\\.\\d\\d)"/)||[])[1]||null`);
// 鏡頭路線：世界座標 start，高度 alt，方向 yaw0（0＝北 -z、90＝東 +x）每秒轉 yawRate 度，速度 speed m/s，俯角 pitch；時間從開始飛算
const r = await ev(`(()=>{const g=__game,sim=g.sim,pl=sim.player,c=g.camCtl,a=g.atmosphere;sim.cheats.freezePlayer=true;sim.finish=()=>{};Object.assign(g.cheats,{noDamage:true});g.applyCheats();
  try{a.autoWeather=false;a.setWeather(${JSON.stringify(FL.weather)});a.weatherAge=1e6;a.startClock(${FL.hour},1e9);}catch(e){return 'atm '+e}
  const F=${JSON.stringify(FL)};let t0=null;const D=Math.PI/180;
  const u0=c.update.bind(c);c.update=(...q)=>{const r=u0(...q);sim.outOfAreaTimer=0;const now=performance.now();if(t0===null)t0=now;const t=(now-t0)/1000;
    const y=(F.yaw0+F.yawRate*t)*D,p=F.pitch*D;let x=F.start[0],z=F.start[1];
    const y0=F.yaw0*D,w=F.yawRate*D; if(Math.abs(w)>1e-6){x+=F.speed*(Math.cos(y0)-Math.cos(y))/w;z+=-F.speed*(Math.sin(y)-Math.sin(y0))/w;}else{x+=Math.sin(y0)*F.speed*t;z+=-Math.cos(y0)*F.speed*t;}
    pl.pos.set(x,F.alt+800,z);c.camera.position.set(x,F.alt,z);c.camera.lookAt(x+Math.sin(y)*Math.cos(p)*1000,F.alt+Math.sin(p)*1000,z-Math.cos(y)*Math.cos(p)*1000);c.camera.updateMatrixWorld();window.__flT=t;return r;};return 'ok'})()`);
log('固定', r);
await ev(HIDE_DOM);
await sleep((FL.warm_s || 6) * 1000);
const fdir = path.join(outDir, 'frames'); fs.mkdirSync(fdir, { recursive: true });
if (PREVIEW) { const d = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(outDir, 'preview.png'), Buffer.from(d.result.data, 'base64')); }
else {
  const frames = []; let n = 0;
  ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.method !== 'Page.screencastFrame') return;
    const f = String(n).padStart(4, '0') + '.jpg'; fs.writeFileSync(path.join(fdir, f), Buffer.from(d.params.data, 'base64')); frames.push({ f, ts: d.params.metadata.timestamp }); n++;
    ws.send(JSON.stringify({ id: 900000 + n, method: 'Page.screencastFrameAck', params: { sessionId: d.params.sessionId } })); });
  await send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1 });
  const fps0 = await ev(`(()=>{window.__flN=0;const f=()=>{window.__flN++;requestAnimationFrame(f)};requestAnimationFrame(f);return 1})()`);
  await sleep(FL.record_s * 1000);
  await send('Page.stopScreencast');
  const raf = await ev('window.__flN');
  meta.frames = frames.length; meta.rafFrames = raf; meta.record_s = FL.record_s; meta.captureFps = +(frames.length / FL.record_s).toFixed(1); meta.renderFps = +(raf / FL.record_s).toFixed(1);
  fs.writeFileSync(path.join(outDir, 'frames.json'), JSON.stringify(frames));
  log('錄完', frames.length, '格；畫面', meta.renderFps, 'fps，擷取', meta.captureFps, 'fps');
}
meta.errors = st.errors; meta.lost = st.lost; meta.end = new Date().toISOString();
fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 1));
try { const L = await (await fetch(`http://127.0.0.1:${DBG}/json/version`)).json(); const w2 = new WebSocket(L.webSocketDebuggerUrl); await new Promise((r) => w2.addEventListener('open', r)); w2.send(JSON.stringify({ id: 1, method: 'Browser.close' })); } catch { /* */ }
await sleep(2500); try { chrome.kill(); } catch { /* */ }
if (srv) srv.close();
process.exit(0);
