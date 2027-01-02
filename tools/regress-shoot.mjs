// 回歸對照拍圖（CLAUDE.md 發布流程 3.7，導演 2026-12-18：「我只解決新問題，不想看見舊的東西也冒出問題」）。
// 用 tools/regress-cams.json 的固定機位拍一整組，給 tools/regress-compare.py 逐張比對上一版（線上版）與新版。
//
// 用法：node tools/regress-shoot.mjs <dist 資料夾 或 網址> <輸出資料夾> [線上前綴=本機資料夾 ...] [--profile <Chrome 設定檔資料夾>] [--only 組id,組id] [--x 740 --y 460]
//   線上版：node tools/regress-shoot.mjs https://acehighlander.com/azure_requiem/ D:/Azure_Unreal/_work/regress/47.11/old
//   新版：  node tools/regress-shoot.mjs D:/Azure_Unreal/_wt/v4689/dist D:/Azure_Unreal/_work/regress/47.11/new D:/Azure_Requiem
//   兩邊要用同一個設定檔（著色器快取一樣，比較公平），預設 D:\Azure_Unreal\_work\tmp\azr_regress（保留，下次比較快）。
// 固定：網址 sky=（雲的樣貌）、Math.random 用每組的 seed（頁面載入前就換掉）、天氣直接換好不過渡、時刻停住、玩家飛機凍結、鏡頭由腳本放、
//   畫面上的 DOM 介面（HUD 文字、說明）藏起來只拍 3D 畫面。海浪、雲的時間動畫仍會動 → 比對時用門檻（regress-compare.py）。
// 輸出：<輸出資料夾>/<機位id>.png、meta.json（版號、網址、每張的時間、錯誤、context lost）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); if (i < 0) return d; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const PROFILE = opt('profile', path.join('D:/Azure_Unreal/_work/tmp', 'azr_regress'));
const ONLY = (opt('only', '') || '').split(',').filter(Boolean);
const NOSEED = argv.includes('--noseed'); if (NOSEED) argv.splice(argv.indexOf('--noseed'), 1);
const WX = +opt('x', 740), WY = +opt('y', 460);
const [src, outDir, ...rootArgs] = argv;
if (!src || !outDir) { console.error('用法：node tools/regress-shoot.mjs <dist 或 網址> <輸出資料夾> [前綴=資料夾 ...]'); process.exit(2); }
const CAMS = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'regress-cams.json'), 'utf8'));
const [VW, VH] = CAMS.viewport || [960, 600];
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now(); const tt = () => ((Date.now() - T0) / 1000).toFixed(1);
const log = (...a) => { const s = tt() + ' ' + a.join(' '); console.log(s); fs.appendFileSync(path.join(outDir, 'shoot.log'), s + '\n'); };
const PORT = 8125, DBG = 9336;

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

const meta = { source: src, base, start: new Date().toISOString(), profile: PROFILE, groups: {}, shots: {} };
const HIDE_DOM = `(()=>{const cv=__game.renderer.domElement;for(const el of document.body.querySelectorAll('body > *')){if(el!==cv&&!el.contains(cv))el.style.visibility='hidden';}return 1})()`;
for (const grp of CAMS.groups) {
  if (ONLY.length && !ONLY.includes(grp.id)) continue;
  if (seedScript) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: seedScript });
  const sd = (grp.seed >>> 0) || 1;
  seedScript = (await send('Page.addScriptToEvaluateOnNewDocument', { source: NOSEED ? `document.addEventListener('webglcontextlost',()=>console.warn('webglcontextlost'),true)` : `(()=>{let s=${sd}>>>0;Math.random=()=>{s=(s+0x6D2B79F5)>>>0;let t=s;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296};document.addEventListener('webglcontextlost',()=>console.warn('webglcontextlost'),true);})()` })).result?.identifier;
  st.ready = false;
  const q = grp.page === 'cloudview' ? `?cloudview=1&sky=${grp.sky}` : `?sky=${grp.sky}`;
  // 開機預編偶爾會卡住（47.10 實測：某個程式的編譯完成狀態永遠不變）：每次最多等 8 分鐘，沒好就重開頁面，最多 3 次
  for (let attempt = 1; attempt <= 3 && !st.ready; attempt++) {
  await send('Page.navigate', { url: base + 'index.html' + q });
  log(grp.id, '開頁', q, attempt > 1 ? '（重開第 ' + attempt + ' 次）' : '');
  const tEnd = Date.now() + 480000; let launched = false;
  while (Date.now() < tEnd && !st.ready) {
    await sleep(1000);
    if (grp.page === 'cloudview') continue;
    const s = await ev(`(()=>{const g=window.__game;return g?JSON.stringify({mode:g.mode,scr:g.screens&&g.screens.current,boot:!!g.bootWarming,comp:g.compilingSortie===null?null:1,fx:!!g.fxWarm}):null})()`, 4000);
    if (!s || s === '__TIMEOUT__') continue;
    const o = JSON.parse(s);
    if (!launched && o.scr === 'menu' && !o.boot) { await ev(`(()=>{const g=window.__game;g.pause=()=>{};const st=g.roster.settings;st.mission=${JSON.stringify(grp.mission)};st.story=false;st.d02Search=false;st.d03Mission=${!!grp.d03Mission};g.launch(undefined);return 1})()`); launched = true; log(grp.id, '出擊', grp.mission); }
    if (launched && o.mode === 'playing' && o.comp === null && !o.fx) st.ready = true;
  }
  }
  meta.groups[grp.id] = { ready: st.ready, loadSec: +tt() };
  if (!st.ready) { log(grp.id, '逾時：沒進到可以拍的狀態'); for (const sh of grp.shots) meta.shots[sh.id] = { file: null, err: 'not ready' }; continue; }
  // 固定天氣、時刻、玩家、鏡頭
  if (grp.page === 'game') {
    const r = await ev(`(()=>{const g=__game,sim=g.sim,pl=sim.player,c=g.camCtl,a=g.atmosphere;sim.cheats.freezePlayer=true;sim.finish=()=>{};Object.assign(g.cheats,{noDamage:true});g.applyCheats();
      try{a.autoWeather=false;a.setWeather(${JSON.stringify(grp.weather)});a.weatherAge=1e6;a.startClock(${grp.hour},1e9);}catch(e){return 'atm '+e}
      window.__rgO={x:pl.pos.x,z:pl.pos.z};const V=c.camera.position.constructor;window.__rgP=new V();window.__rgT=new V();const u0=c.update.bind(c);
      c.update=(...q)=>{const r=u0(...q);sim.outOfAreaTimer=0;c.camera.position.copy(window.__rgP);c.camera.lookAt(window.__rgT);c.camera.updateMatrixWorld();return r;};return JSON.stringify(window.__rgO)})()`);
    log(grp.id, '固定', r);
  }
  await ev(HIDE_DOM); await sleep(3000);
  for (const sh of grp.shots) {
    const y = sh.yaw * Math.PI / 180, p = sh.pitch * Math.PI / 180;
    if (grp.page === 'cloudview') await ev(`(()=>{const f=__game.fc;f.pos.set(${sh.pos[0]},${sh.pos[1]},${sh.pos[2]});f.vel.set(0,0,0);f.yaw=${-y};f.pitch=${p};})()`);
    else await ev(`(()=>{const o=window.__rgO,pl=__game.sim.player;const px=o.x+${sh.pos[0]},pz=o.z+${sh.pos[2]},py=${sh.pos[1]};
      const dx=Math.sin(${y})*Math.cos(${p}),dy=Math.sin(${p}),dz=-Math.cos(${y})*Math.cos(${p});
      window.__rgP.set(px,py,pz);window.__rgT.set(px+dx*1000,py+dy*1000,pz+dz*1000);pl.pos.set(px-dx*3000,py+800,pz-dz*3000);})()`);
    await ev(`(()=>{try{__game.vol&&__game.vol.resetHistory&&__game.vol.resetHistory()}catch(e){}})()`);
    // 清掉雲的歷史後要等畫面收斂再拍：settle_ms，且至少 3 秒、至少 60 格（清完立刻拍會拍到只有一格的雲，12-18 查出）
    await Promise.all([sleep(CAMS.settle_ms || 8000), Promise.race([send('Runtime.evaluate', { expression: `new Promise((r)=>{const t0=performance.now();let n=0;const f=()=>{if(++n>=60&&performance.now()-t0>=3000)r(n);else requestAnimationFrame(f)};requestAnimationFrame(f)})`, awaitPromise: true }), sleep(20000)])]);
    const d = await Promise.race([send('Page.captureScreenshot', { format: 'png' }), sleep(20000).then(() => null)]);
    if (d?.result?.data) { fs.writeFileSync(path.join(outDir, sh.id + '.png'), Buffer.from(d.result.data, 'base64')); meta.shots[sh.id] = { file: sh.id + '.png', t: +tt(), group: grp.id }; log('拍', sh.id); }
    else { meta.shots[sh.id] = { file: null, err: 'screenshot timeout' }; log('拍不到', sh.id); }
  }
  meta.groups[grp.id].errors = st.errors.splice(0); meta.groups[grp.id].lost = st.lost.splice(0);
  meta.version = meta.version || await ev(`(document.documentElement.innerHTML.match(/"(4\\d\\.\\d\\d)"/)||[])[1]||null`);
}
meta.end = new Date().toISOString(); meta.seconds = +tt();
fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 1));
try { const L = await (await fetch(`http://127.0.0.1:${DBG}/json/version`)).json(); const w2 = new WebSocket(L.webSocketDebuggerUrl); await new Promise((r) => w2.addEventListener('open', r)); w2.send(JSON.stringify({ id: 1, method: 'Browser.close' })); } catch { /* */ }
await sleep(2500); try { chrome.kill(); } catch { /* */ }
if (srv) srv.close();
log('完成', Object.values(meta.shots).filter((s) => s.file).length, '張，', meta.seconds, '秒');
process.exit(0);
