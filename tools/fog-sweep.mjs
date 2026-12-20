// 地面霧高度掃描錄影（導演 2026-12-20 17:51：「從地面1000ft~3000ft之間，地面霧似乎有好幾層? 然後在穿越那個高度時，會發生霧一下子出現或一下子消失的情形」）。
// 鏡頭水平位置與方向固定，只有高度照固定速度爬升再下降，全程每一格錄下來：畫面上任何「隨時間突然跳」的變化都是高度造成的。
// 用法：node tools/fog-sweep.mjs <dist 或 網址> <輸出資料夾> [前綴=資料夾 ...] [--q fogdbg=nohaze] [--vs 15] [--alt0 150] [--alt1 1250] [--yaw -60] [--pitch -3]
// 機位在 tools/regress-cams.json 的 fogsweep；輸出 frames/*.jpg、frames.json（每格時間與鏡頭高度）、meta.json；量測用 tools/fog-sweep-measure.py。
// 只開一個前景小視窗，錄完自己關（Chrome、本機伺服器）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); if (i < 0) return d; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const PROFILE = opt('profile', path.join(os.tmpdir(), 'azr_fogsweep'));
const ONLY = (opt('only', '') || '').split(',').filter(Boolean);
const NOSEED = argv.includes('--noseed'); if (NOSEED) argv.splice(argv.indexOf('--noseed'), 1);
const WX = +opt('x', 740), WY = +opt('y', 460);
const [src, outDir, ...rootArgs] = argv;
if (!src || !outDir) { console.error('用法：node tools/flicker-shoot.mjs <dist 或 網址> <輸出資料夾> [前綴=資料夾 ...] [--q 額外網址參數] [--vs m/s]'); process.exit(2); }
const CAMS = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'regress-cams.json'), 'utf8'));
const FL = { ...CAMS.fogsweep }; const [VW, VH] = CAMS.viewport || [960, 600];
const XQ = opt('q', ''); const PREVIEW = argv.includes('--preview'); if (PREVIEW) argv.splice(argv.indexOf('--preview'), 1);
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now(); const tt = () => ((Date.now() - T0) / 1000).toFixed(1);
const log = (...a) => { const s = tt() + ' ' + a.join(' '); console.log(s); fs.appendFileSync(path.join(outDir, 'shoot.log'), s + '\n'); };
const PORT = 8127, DBG = 9338;
for (const k of ['vs', 'alt0', 'alt1', 'yaw', 'pitch']) { const v = opt(k, null); if (v !== null) FL[k] = +v; }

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


// ---- 高度掃描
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
// 高度：暖機 warm_s 秒停在 alt0，之後以 vs 爬到 alt1、再以 vs 降回 alt0（三角形）；位置與方向不動
const up = (FL.alt1 - FL.alt0) / FL.vs, total = 2 * up;
const ALT = `((t)=>{const F=${JSON.stringify(FL)};const u=(F.alt1-F.alt0)/F.vs;const s=Math.max(0,t-F.warm_s);return s<=u?F.alt0+F.vs*s:s<=2*u?F.alt1-F.vs*(s-u):F.alt0;})`;
const r = await ev(`(()=>{const g=__game,sim=g.sim,pl=sim.player,c=g.camCtl,a=g.atmosphere;sim.cheats.freezePlayer=true;sim.finish=()=>{};Object.assign(g.cheats,{noDamage:true});g.applyCheats();
  try{a.autoWeather=false;a.setWeather(${JSON.stringify(FL.weather)});a.weatherAge=1e6;a.startClock(${FL.hour},1e9);}catch(e){return 'atm '+e}
  const F=${JSON.stringify(FL)};const altOf=${ALT};let t0=null;const D=Math.PI/180;
  const u0=c.update.bind(c);c.update=(...q)=>{const r=u0(...q);sim.outOfAreaTimer=0;const now=performance.now();if(t0===null)t0=now;const t=(now-t0)/1000;
    const y=F.yaw*D,p=F.pitch*D,x=F.start[0],z=F.start[1],h=altOf(t);
    pl.pos.set(x,h+800,z);c.camera.position.set(x,h,z);c.camera.lookAt(x+Math.sin(y)*Math.cos(p)*1000,h+Math.sin(p)*1000,z-Math.cos(y)*Math.cos(p)*1000);c.camera.updateMatrixWorld();window.__fsT=t;window.__fsH=h;return r;};return 'ok'})()`);
log('固定', r, '爬升', up.toFixed(0), '秒＋下降', up.toFixed(0), '秒');
await ev(HIDE_DOM);
const fdir = path.join(outDir, 'frames'); fs.mkdirSync(fdir, { recursive: true });
const frames = []; let n = 0;
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.method !== 'Page.screencastFrame') return;
  const f = String(n).padStart(5, '0') + '.jpg'; fs.writeFileSync(path.join(fdir, f), Buffer.from(d.params.data, 'base64')); frames.push({ f, ts: d.params.metadata.timestamp }); n++;
  ws.send(JSON.stringify({ id: 900000 + n, method: 'Page.screencastFrameAck', params: { sessionId: d.params.sessionId } })); });
// 頁面時間 t 與擷取時間戳（秒）的對照：開始錄時各讀一次，之後每格的高度 = altOf(t0 + (ts - wall0))
await send('Page.startScreencast', { format: 'jpeg', quality: 90, everyNthFrame: 1 });
const sync = JSON.parse(await ev(`JSON.stringify({t:window.__fsT,w:Date.now()/1000})`));
const recS = Math.max(0, FL.warm_s - sync.t) + total + 2;
await sleep(recS * 1000);
await send('Page.stopScreencast');
const altOf = (t) => { const s = Math.max(0, t - FL.warm_s); return s <= up ? FL.alt0 + FL.vs * s : s <= 2 * up ? FL.alt1 - FL.vs * (s - up) : FL.alt0; };
for (const fr of frames) { const t = sync.t + (fr.ts - sync.w); fr.t = +t.toFixed(3); fr.alt = +altOf(t).toFixed(1); fr.ft = Math.round(fr.alt / 0.3048); fr.phase = t < FL.warm_s ? 'warm' : t - FL.warm_s <= up ? 'up' : t - FL.warm_s <= total ? 'down' : 'end'; }
fs.writeFileSync(path.join(outDir, 'frames.json'), JSON.stringify(frames));
meta.frames = frames.length; meta.record_s = recS; meta.captureFps = +(frames.length / recS).toFixed(1);
log('錄完', frames.length, '格，擷取', meta.captureFps, 'fps');
meta.errors = st.errors; meta.lost = st.lost; meta.end = new Date().toISOString();
fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 1));
try { const L = await (await fetch(`http://127.0.0.1:${DBG}/json/version`)).json(); const w2 = new WebSocket(L.webSocketDebuggerUrl); await new Promise((r) => w2.addEventListener('open', r)); w2.send(JSON.stringify({ id: 1, method: 'Browser.close' })); } catch { /* */ }
await sleep(2500); try { chrome.kill(); } catch { /* */ }
if (srv) srv.close();
process.exit(0);
