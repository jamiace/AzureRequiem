// 冷快取首開關卡的紀錄器（CLAUDE.md 發布流程 3.5）。判定用 tools/cold-gate-check.py。
// 用法：先開一個全新設定檔、一般可見前景的 Chrome（--remote-debugging-port=9333），網址帶 ?trace=1（預覽器再加 cloudview=1），
//   接著 node tools/cold-gate-record.mjs <輸出資料夾/> <cloud|game> [逾時秒]；環境變數 PM＝網址裡要比對的字（預設 8123）。
//   結束後另外存 chrome://gpu 的 Log Messages 到 <輸出資料夾>/gpulog.txt，開頁與結束時的 GPU 程序 id 各一行到 gpupids.txt。
// cloud: ?cloudview=1 page — fly during wait (W + ArrowLeft via CDP input), shots of grid/status, wait for "[cloudview] ready".
// game: no-param page — wait for menu, launch D01, wait until playing & warmed.
// Records max frame gap seen by an injected rAF watcher plus [trace] long-frame lines and [ctx] events.
import fs from 'node:fs';
const [, , out, mode, tmo = '900'] = process.argv;
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now(); const tt = () => +((Date.now() - T0) / 1000).toFixed(1);
const LIVE = out + 'live.txt'; const lw = (x) => fs.appendFileSync(LIVE, x + '\n');
let pg;
for (let i = 0; i < 240; i++) { try { const L = await (await fetch('http://127.0.0.1:9333/json')).json(); pg = L.find((x) => x.type === 'page' && x.url.includes(process.env.PM || '8123')); if (pg) break; } catch {} await sleep(250); }
if (!pg) { console.log('NO PAGE'); process.exit(1); }
const ws = new WebSocket(pg.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pend = new Map();
const R = { mode, trace: [], ctx: [], errors: [], events: [] };
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); return; }
  if (d.method === 'Runtime.consoleAPICalled') {
    const t = d.params.type; const txt = d.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    if (/\[trace\]/.test(txt)) { R.trace.push(tt() + ' ' + txt.slice(0, 700)); lw('TRACE ' + tt() + ' ' + txt.slice(0, 400)); }
    else if (/\[ctx\]|context lost|contextlost/i.test(txt)) { R.ctx.push(tt() + ' ' + txt); lw('CTX ' + tt() + ' ' + txt); }
    else if (/\[cloudview\]/.test(txt)) { R.events.push(tt() + ' ' + txt); lw('CV ' + tt() + ' ' + txt); if (/ready/.test(txt) && !R.readyAt) R.readyAt = tt(); }
    else if (/\[gpu\]|\[glerr\]/.test(txt)) { R.events.push(tt() + ' ' + txt); lw('GPU ' + tt() + ' ' + txt.slice(0, 3000)); }
    else if (t === 'error') { R.errors.push(tt() + ' ' + txt.slice(0, 300)); lw('ERR ' + tt() + ' ' + txt.slice(0, 300)); }
  }
  if (d.method === 'Runtime.exceptionThrown') { R.errors.push(tt() + ' EXC ' + JSON.stringify(d.params.exceptionDetails).slice(0, 300)); lw('EXC ' + tt()); }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr, ms = 4000) => { const d = await Promise.race([send('Runtime.evaluate', { expression: expr, returnByValue: true }), sleep(ms).then(() => null)]); return d ? d.result?.result?.value : '__TIMEOUT__'; };
const shot = async (name) => { const d = await Promise.race([send('Page.captureScreenshot', { format: 'jpeg', quality: 90 }), sleep(15000).then(() => null)]); if (d?.result?.data) { fs.writeFileSync(out + name + '.jpg', Buffer.from(d.result.data, 'base64')); lw('SHOT ' + tt() + ' ' + name); } };
const VK = { KeyW: 87, ArrowLeft: 37, KeyH: 72 };
const key = async (code, type) => send('Input.dispatchKeyEvent', { type, code, key: code === 'KeyW' ? 'w' : code === 'KeyH' ? 'h' : code, windowsVirtualKeyCode: VK[code], nativeVirtualKeyCode: VK[code] });
await send('Runtime.enable');
// rAF gap watcher + ctx listeners (installed as early as we can; also re-installed on reload)
const WATCH = `(()=>{if(window.__gapw)return;window.__gapw=1;window.__gap={max:0,maxAt:0,big:[]};let last=performance.now();const f=()=>{const n=performance.now(),g=n-last;last=n;if(g>window.__gap.max){window.__gap.max=g;window.__gap.maxAt=n-g;}if(g>1000)window.__gap.big.push([Math.round((n-g)/100)/10,Math.round(g)]);requestAnimationFrame(f)};requestAnimationFrame(f);
document.addEventListener('webglcontextlost',e=>console.warn('[ctx] webglcontextlost',performance.now()|0),true);document.addEventListener('webglcontextrestored',e=>console.warn('[ctx] webglcontextrestored',performance.now()|0),true);})()`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
await ev(WATCH);
const statusExpr = `(()=>{const b=[...document.body.children].find(e=>e.style&&e.style.zIndex==='99999'&&e.style.whiteSpace==='pre');return b?b.textContent.split('\\n').slice(0,2).join(' | '):null})()`;
let last = '';
const sample = async () => { const s = mode === 'cloud' ? await ev(statusExpr, 3000) : await ev(`(()=>{const g=window.__game;return g?JSON.stringify({mode:g.mode,scr:g.screens&&g.screens.current,boot:!!g.bootWarming,comp:g.compilingSortie===null?null:'busy',fx:!!g.fxWarm}):null})()`, 3000); if (s !== last) { lw('S ' + tt() + ' ' + s); last = s; } return s; };
const pos = () => ev(`(()=>{const f=__game.fc;return f?[f.pos.x,f.pos.y,f.pos.z,f.yaw].map(v=>+v.toFixed(1)).join(','):null})()`);
if (mode === 'cloud') {
  let flown = false, shots = 0;
  while (tt() < +tmo) {
    const s = await sample();
    if (s === '__TIMEOUT__') { await sleep(200); continue; }
    if (!flown && s && /雲準備中/.test(s) && tt() > 6) {
      await shot('A1_wait_status_grid');
      const p0 = await pos(); const tk = tt();
      await key('KeyW', 'keyDown'); await sleep(2500); await key('KeyW', 'keyUp');
      const p1 = await pos();
      await key('ArrowLeft', 'keyDown'); await sleep(1500); await key('ArrowLeft', 'keyUp');
      const p2 = await pos();
      R.flyTest = { at: tk, before: p0, afterW: p1, afterLeft: p2, statusAt: s };
      lw('FLY ' + JSON.stringify(R.flyTest));
      await sleep(300); await shot('A2_wait_after_flying'); flown = true;
    }
    if (flown && shots === 0 && s && /雲準備中：等顯示卡/.test(s)) { await shot('A3_wait_delay_status'); shots = 1; }
    if (s && /又被瀏覽器重新啟動|畫面檢查失敗/.test(s)) { await shot('X_fail'); R.fail = s; break; }
    if (R.readyAt) { await sleep(4000); await shot('A4_clouds_on'); break; }
    await sleep(500);
  }
} else {
  let launched = false;
  while (tt() < +tmo) {
    const s = await sample();
    if (s === '__TIMEOUT__' || !s) { await sleep(300); continue; }
    const o = JSON.parse(s);
    if (!launched && o.scr === 'menu' && !o.boot) { R.menuAt = tt(); await sleep(1500); await shot('G1_menu'); await ev(`(()=>{const g=window.__game;g.pause=()=>{};const st=g.roster.settings;st.mission='D01';st.story=false;g.launch(undefined);return 1})()`); launched = true; R.launchAt = tt(); lw('LAUNCH ' + tt()); }
    if (launched && o.mode === 'playing' && o.comp === null && !o.fx) { R.readyAt = tt(); await sleep(8000); await shot('G2_playing_clouds'); break; }
    await sleep(500);
  }
}
R.end = tt();
R.gap = await ev(`JSON.stringify(window.__gap)`, 8000);
R.lost = await ev(`(()=>{try{const c=document.querySelector('canvas');const gl=c&&(c.getContext('webgl2'));return gl?gl.isContextLost():null}catch(e){return 'err '+e}})()`);
fs.writeFileSync(out + 'result.json', JSON.stringify(R, null, 1));
console.log(JSON.stringify({ mode, readyAt: R.readyAt, menuAt: R.menuAt, launchAt: R.launchAt, end: R.end, gap: R.gap, lost: R.lost, ctx: R.ctx, fly: R.flyTest, fail: R.fail, errors: R.errors.slice(0, 5) }, null, 1));
console.log('TRACE'); for (const x of R.trace) console.log(' ', x.slice(0, 400));
process.exit(0);
