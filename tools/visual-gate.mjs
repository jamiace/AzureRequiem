// 畫面關卡（CLAUDE.md 發布流程 3.6，導演 2026-12-18）：改到畫面上看得到的東西，上線前在 ROG 拍 6 個角度 × 預覽器／一般遊戲，
// 逐張檢查（接縫、斷層、空白帶、疏密不一、虛線斷點、黑色或全白、新舊混雜…），有一張不對就不准上線。
//
// 用法：node tools/visual-gate.mjs <建置輸出資料夾 dist> [線上前綴=本機資料夾 ...] [--modes cloud,game] [--profile <資料夾>] [--x 740 --y 460]
//   例：node tools/visual-gate.mjs D:/Azure_Unreal/_wt/v4689/dist D:/Azure_Requiem
//   1. 用內建的小伺服器在 127.0.0.1:8124 提供 dist（加上給的素材資料夾；同一路徑前面的優先，和 deploy-check 一樣）。
//   2. 開一個一般可見的前景 Chrome 小視窗（960×600，預設全新的暫存設定檔，結束後刪掉），
//      預覽器（?cloudview=1）等雲換上；一般遊戲（不帶參數）從主選單出擊第一關（D01）、等雲畫出來。
//   3. 每個模式拍 6 張：低空 1,000 ft／中空 10,000 ft／高空 30,000 ft × 近景（往下 35°）／遠景（平視地平線）。每個姿勢等 8 秒讓雲收斂。
//   4. 輸出到 D:\Azure_Unreal\_work\visual_gate\<版號>\：PNG、checklist.md（逐張檢查表，要人填）、run.json（版號、時間、錯誤、context lost）。
//   檢查表填完後跑 python -I tools/visual-gate-check.py <版號>；沒有每張都「通過」就擋下上線（tools/predeploy-gate.py 會呼叫）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); if (i < 0) return d; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const MODES = opt('modes', 'cloud,game').split(',');
const PROFILE = opt('profile', '');
const XQ = opt('q', '');  // 額外網址參數（例：odm=0），預覽器與一般遊戲都加
const TAG = opt('tag', '');  // 輸出資料夾加後綴（對照組用）
const SEQF = opt('seqfile', null);  // 一般遊戲夜間拍完後，依序執行 JSON 陣列 [{name, expr, wait}] 的每一組，等 wait 毫秒（預設 3000）直接拍（不重設雲的歷史）
const EVALF = opt('evalfile', null);  // 一般遊戲夜間拍完後，在同一頁執行這個檔裡的唯讀運算式，輸出原文存成 eval_game.txt
const DIAG = argv.includes('--diag') ? (argv.splice(argv.indexOf('--diag'), 1), true) : false;  // 診斷：伺服器每檔耗時、rAF 最長間隔、狀態文字、chrome://gpu log
const WX = +opt('x', 740), WY = +opt('y', 460);
const PORT = 8124, DBG = 9335;
const [dist, ...rootArgs] = argv;
if (!dist || !fs.existsSync(path.join(dist, 'index.html'))) { console.error('用法：node tools/visual-gate.mjs <dist> [前綴=資料夾 ...]'); process.exit(2); }
const VER = (fs.readFileSync(path.join(dist, 'index.html'), 'utf8').match(/"(4\d\.\d\d)"/) || [])[1] || 'unknown';
const OUT = path.join('D:/Azure_Unreal/_work/visual_gate', VER + (TAG ? '_' + TAG : ''));
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now(); const tt = () => ((Date.now() - T0) / 1000).toFixed(1);
const log = (...a) => { const s = tt() + ' ' + a.join(' '); console.log(s); fs.appendFileSync(path.join(OUT, 'run.log'), s + '\n'); };

// ---- 小伺服器
const roots = [['', dist], ...rootArgs.map((a) => (a.includes('=') ? a.split('=') : ['', a]))].map(([p, r]) => [p.replace(/^\/|\/$/g, ''), r]);
const CT = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', wasm: 'application/wasm', ktx2: 'image/ktx2', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', glb: 'model/gltf-binary', mp3: 'audio/mpeg', ico: 'image/x-icon', bin: 'application/octet-stream', css: 'text/css' };
const find = (rel) => { for (const [p, r] of roots) { let sub = rel; if (p) { if (rel !== p && !rel.startsWith(p + '/')) continue; sub = rel.slice(p.length + 1); } const f = path.join(r, sub); if (sub && fs.existsSync(f) && fs.statSync(f).isFile()) return f; } return null; };
const srv = http.createServer((q, s) => {
  let rel = decodeURIComponent(q.url.split('?')[0]).replace(/^\/+/, ''); if (!rel) rel = 'index.html';
  const f = rel.includes('..') ? null : find(rel);
  if (!f) { s.writeHead(404); s.end(); return; }
  s.writeHead(200, { 'Content-Type': CT[f.split('.').pop().toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  const t0 = Date.now(); let n = 0; const rs = fs.createReadStream(f); rs.on('data', (c) => { n += c.length; });
  // 每個檔案回應花多久（--diag 才寫）
  if (DIAG) s.on('finish', () => fs.appendFileSync(path.join(OUT, 'srv_times.txt'), `${tt()} ${Date.now() - t0}ms ${n}B ${rel}\n`));
  rs.pipe(s);
});
await new Promise((r) => srv.listen(PORT, '127.0.0.1', r));

// ---- Chrome
const prof = PROFILE || fs.mkdtempSync(path.join((fs.mkdirSync('D:/Azure_Unreal/_work/tmp', { recursive: true }), 'D:/Azure_Unreal/_work/tmp'), 'azr_vgate_'));
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
let chrome = null;
// 用 PowerShell Start-Process 開，視窗才會是前景（node 直接 spawn 的視窗在別的視窗後面；ROG 實測背景視窗的預覽器冷開，
// 背景編譯慢約 5 倍、顯示卡被看門狗殺掉，和玩家實際前景開的狀況不同）
const launch = (q) => {
  const args = [`--user-data-dir=${prof}`, `--remote-debugging-port=${DBG}`, '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--window-size=960,600', `--window-position=${WX},${WY}`, '--new-window', `http://127.0.0.1:${PORT}/index.html${q}`];
  chrome = spawn('powershell', ['-NoProfile', '-Command', `Start-Process '${CHROME}' -ArgumentList ${args.map((a) => `'${a}'`).join(',')}`], { stdio: 'ignore' });
};
const closeChrome = async () => { try { const L = await (await fetch(`http://127.0.0.1:${DBG}/json/version`)).json(); const ws = new WebSocket(L.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r)); ws.send(JSON.stringify({ id: 1, method: 'Browser.close' })); } catch { /* 已關 */ } await sleep(2500); try { chrome?.kill(); } catch { /* */ } };

const FT = 0.3048;
const ALTS = [['low', 1000], ['mid', 10000], ['high', 30000]];
const VIEWS = [['near', -35], ['far', 0]];
const run = { version: VER, start: new Date().toISOString(), modes: {}, shots: [] };

async function connect() {
  let pg; for (let i = 0; i < 240 && !pg; i++) { try { const L = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json(); pg = L.find((x) => x.type === 'page' && x.url.includes(String(PORT))); } catch { /* */ } if (!pg) await sleep(250); }
  if (!pg) throw new Error('找不到頁面');
  const ws = new WebSocket(pg.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pend = new Map(); const st = { ready: false, errors: [], lost: [] };
  ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); return; }
    if (d.method === 'Runtime.consoleAPICalled') { const s = d.params.args.map((a) => a.value ?? a.description ?? '').join(' '); if (/\[cloudview\] ready/.test(s)) st.ready = true; if (/webglcontextlost|context lost/i.test(s)) st.lost.push(tt() + ' ' + s); if (d.params.type === 'error') st.errors.push(tt() + ' ' + s.slice(0, 200)); }
    if (d.method === 'Runtime.exceptionThrown') st.errors.push(tt() + ' EXC ' + JSON.stringify(d.params.exceptionDetails).slice(0, 200)); });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (e, ms = 6000) => { const d = await Promise.race([send('Runtime.evaluate', { expression: e, returnByValue: true }), sleep(ms).then(() => null)]); return d ? d.result?.result?.value : '__TIMEOUT__'; };
  await send('Runtime.enable');
  await ev(`document.addEventListener('webglcontextlost',()=>console.warn('webglcontextlost'),true)`);
  return { send, ev, st };
}

for (const mode of MODES) {
  launch(mode === 'cloud' ? '?cloudview=1' + (XQ ? '&' + XQ : '') : (XQ ? '?' + XQ : ''));
  const { send, ev, st } = await connect();
  log(mode, '開頁');
  const tEnd = Date.now() + 900000;
  let diagTimer = null;
  if (DIAG) {
    await ev(`(()=>{window.__vgGap={max:0,at:0,big:[]};let p=performance.now();const f=(t)=>{const d=t-p;if(d>window.__vgGap.max){window.__vgGap.max=d;window.__vgGap.at=p/1000}if(d>2000)window.__vgGap.big.push([+(p/1000).toFixed(1),Math.round(d)]);p=t;requestAnimationFrame(f)};requestAnimationFrame(f);return 1})()`);
    let last = '';
    diagTimer = setInterval(async () => { const t = await ev(`(document.body.innerText||'').split('\\n')[0].slice(0,80)`, 1500); if (t && t !== last && t !== '__TIMEOUT__') { last = t; fs.appendFileSync(path.join(OUT, 'status.txt'), `${tt()} ${t}\n`); } }, 1000);
  }
  if (mode === 'cloud') {
    while (!st.ready && Date.now() < tEnd) await sleep(1000);
  } else {
    let launched = false;
    while (Date.now() < tEnd) {
      const s = await ev(`(()=>{const g=window.__game;return g?JSON.stringify({mode:g.mode,scr:g.screens&&g.screens.current,boot:!!g.bootWarming,comp:g.compilingSortie===null?null:1,fx:!!g.fxWarm}):null})()`, 4000);
      if (s && s !== '__TIMEOUT__') { const o = JSON.parse(s);
        if (!launched && o.scr === 'menu' && !o.boot) { await ev(`(()=>{const g=window.__game;g.pause=()=>{};const st=g.roster.settings;st.mission='D01';st.story=false;g.launch(undefined);return 1})()`); launched = true; log('game 出擊 D01'); }
        if (launched && o.mode === 'playing' && o.comp === null && !o.fx) { st.ready = true; break; } }
      await sleep(1000);
    }
    if (st.ready) await ev(`(()=>{const g=__game,sim=g.sim,c=g.camCtl;sim.cheats.freezePlayer=true;sim.finish=()=>{};Object.assign(g.cheats,{noDamage:true});g.applyCheats();
      window.__vgP=new c.camera.position.constructor();window.__vgT=new c.camera.position.constructor();const u0=c.update.bind(c);
      c.update=(...a)=>{const r=u0(...a);sim.outOfAreaTimer=0;c.camera.position.copy(window.__vgP);c.camera.lookAt(window.__vgT);c.camera.updateMatrixWorld();return r;};return 1})()`);
  }
  log(mode, st.ready ? '雲已畫出來' : '逾時：雲沒畫出來');
  run.modes[mode] = { ready: st.ready };
  if (st.ready) {
    await sleep(10000);
    if (mode === 'cloud') { await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyH', key: 'h', windowsVirtualKeyCode: 72 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyH', key: 'h', windowsVirtualKeyCode: 72 }); }
    for (const [an, ft] of ALTS) for (const [vn, deg] of VIEWS) {
      const y = ft * FT, pr = deg * Math.PI / 180;
      if (mode === 'cloud') await ev(`(()=>{const f=__game.fc;f.pos.set(0,${y},0);f.vel.set(0,0,0);f.yaw=0;f.pitch=${pr};})()`);
      else await ev(`(()=>{const g=__game,pl=g.sim.player;const x=pl.pos.x,z=pl.pos.z;pl.pos.y=${y}+400;window.__vgP.set(x,${y},z);window.__vgT.set(x,${y}+Math.tan(${pr})*10000,z-10000);})()`);
      try { await ev(`(()=>{try{__game.vol&&__game.vol.resetHistory&&__game.vol.resetHistory()}catch(e){}})()`); } catch { /* */ }
      await sleep(8000);
      const d = await Promise.race([send('Page.captureScreenshot', { format: 'png' }), sleep(20000).then(() => null)]);
      const name = `${mode}_${an}_${ft}ft_${vn}.png`;
      if (d?.result?.data) { fs.writeFileSync(path.join(OUT, name), Buffer.from(d.result.data, 'base64')); run.shots.push({ mode, alt: an, ft, view: vn, file: name }); log('拍', name); }
      else { run.shots.push({ mode, alt: an, ft, view: vn, file: null }); log('拍不到', name); }
    }
  }
  // 額外機位（47.11 起）：雲往太陽、月亮、核爆的光線都要看。預覽器：10,000 ft 平視正前方引爆核彈（N 鍵），引爆後 5 秒、15 秒各一張；
  //   一般遊戲：時刻改成 21:00（夜間月光），低中高空各一張平視遠景
  if (st.ready) {
    const shoot = async (name, extra) => {
      try { await ev(`(()=>{try{__game.vol&&__game.vol.resetHistory&&__game.vol.resetHistory()}catch(e){}})()`); } catch { /* */ }
      // 清掉雲的歷史後要等畫面收斂再拍（至少 3 秒、至少 60 格）：清完立刻拍會拍到只有一格的雲（夜間雲面方塊格紋就是這樣來的，12-18 查出），玩家看不到
      await Promise.race([send('Runtime.evaluate', { expression: `new Promise((r)=>{const t0=performance.now();let n=0;const f=()=>{if(++n>=60&&performance.now()-t0>=3000)r(n);else requestAnimationFrame(f)};requestAnimationFrame(f)})`, awaitPromise: true }), sleep(20000)]);
      const d = await Promise.race([send('Page.captureScreenshot', { format: 'png' }), sleep(20000).then(() => null)]);
      if (d?.result?.data) { fs.writeFileSync(path.join(OUT, name), Buffer.from(d.result.data, 'base64')); run.shots.push({ mode, ...extra, file: name }); log('拍', name); }
      else { run.shots.push({ mode, ...extra, file: null }); log('拍不到', name); }
    };
    if (mode === 'cloud') {
      await ev(`(()=>{const f=__game.fc;f.pos.set(0,${10000 * FT},0);f.vel.set(0,0,0);f.yaw=0;f.pitch=0;})()`); await sleep(8000);
      await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyN', key: 'n', windowsVirtualKeyCode: 78 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyN', key: 'n', windowsVirtualKeyCode: 78 });
      await sleep(2000); await shoot('cloud_nuke_10000ft_t5.png', { alt: 'nuke5', ft: 10000, view: 'far' });
      await sleep(7000); await shoot('cloud_nuke_10000ft_t15.png', { alt: 'nuke15', ft: 10000, view: 'far' });
    } else {
      // 12-18（47.11 漏抓地平線直條紋）：D01 往出生方向（東，遠方有島嶼）看地平線，8,200 ft 與 30,000 ft 各一張
      for (const [an, ft, deg] of [['mid', 8200, -2], ['high', 30000, 0]]) {
        await ev(`(()=>{const g=__game,pl=g.sim.player;const x=pl.pos.x,z=pl.pos.z;pl.pos.y=${ft * FT}+400;window.__vgP.set(x,${ft * FT},z);window.__vgT.set(x+10000,${ft * FT}+Math.tan(${deg * Math.PI / 180})*10000,z);})()`);
        await sleep(8000); await shoot(`game_${an}_${ft}ft_east_land.png`, { alt: an + '_east', ft, view: 'far' });
      }
      const r = await ev(`(()=>{try{const a=__game.atmosphere;a.autoWeather=false;a.startClock(21,1e9);return 'ok'}catch(e){return String(e)}})()`); log('夜間', r); await sleep(8000);
      for (const [an, ft] of ALTS) {
        await ev(`(()=>{const g=__game,pl=g.sim.player;const x=pl.pos.x,z=pl.pos.z;pl.pos.y=${ft * FT}+400;window.__vgP.set(x,${ft * FT},z);window.__vgT.set(x,${ft * FT},z-10000);})()`);
        await sleep(8000); await shoot(`game_night_${an}_${ft}ft_far.png`, { alt: 'night_' + an, ft, view: 'far' });
      }
      if (SEQF) for (const it of JSON.parse(fs.readFileSync(SEQF, 'utf8'))) {
        const r = await ev(`(()=>{try{${it.expr};return 'ok'}catch(e){return String(e)}})()`); log('組', it.name, r); await sleep(it.wait || 3000);
        const d = await Promise.race([send('Page.captureScreenshot', { format: 'png' }), sleep(20000).then(() => null)]);
        if (d?.result?.data) { fs.writeFileSync(path.join(OUT, it.name + '.png'), Buffer.from(d.result.data, 'base64')); log('拍', it.name); } else log('拍不到', it.name);
      }
      if (EVALF) { const v = await ev(fs.readFileSync(EVALF, 'utf8')); const k = await ev(`Object.keys(window.__game||{}).join(',')`); fs.writeFileSync(path.join(OUT, 'eval_game.txt'), String(v) + '\n\n__game keys: ' + k); log('eval 完成'); }
    }
  }
  if (DIAG) {
    clearInterval(diagTimer);
    run.modes[mode].rafGap = await ev(`JSON.stringify(window.__vgGap)`);
    log(mode, 'rAF 最長間隔', run.modes[mode].rafGap);
    try {
      const L = await (await fetch(`http://127.0.0.1:${DBG}/json/version`)).json(); const bw = new WebSocket(L.webSocketDebuggerUrl); await new Promise((r) => bw.addEventListener('open', r));
      let bi = 0; const bp = new Map(); bw.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && bp.has(d.id)) { bp.get(d.id)(d); bp.delete(d.id); } });
      const bs = (method, params = {}, sessionId) => new Promise((r) => { const i = ++bi; bp.set(i, r); bw.send(JSON.stringify({ id: i, method, params, sessionId })); });
      const t = await bs('Target.createTarget', { url: 'chrome://gpu', background: true }); const a2 = await bs('Target.attachToTarget', { targetId: t.result.targetId, flatten: true });
      await sleep(4000);
      const r = await bs('Runtime.evaluate', { expression: `document.querySelector('info-view')?.shadowRoot?.textContent||document.body.innerText`, returnByValue: true }, a2.result.sessionId);
      const txt = r.result?.result?.value || ''; fs.writeFileSync(path.join(OUT, `gpulog_${mode}.txt`), txt.slice(Math.max(0, txt.indexOf('Log Messages'))));
      run.modes[mode].hung = (txt.match(/RESULT_CODE_HUNG/g) || []).length; log(mode, 'HUNG 次數', run.modes[mode].hung);
      await bs('Target.closeTarget', { targetId: t.result.targetId }); bw.close();
    } catch (e) { log('gpulog 讀不到', String(e)); }
  }
  run.modes[mode].errors = st.errors; run.modes[mode].lost = st.lost;
  run.modes[mode].contextLostAtEnd = await ev(`(()=>{try{return __game.renderer.getContext().isContextLost()}catch(e){return null}})()`);
  await closeChrome();
}
srv.close();
if (!PROFILE) fs.rmSync(prof, { recursive: true, force: true });
run.end = new Date().toISOString();
fs.writeFileSync(path.join(OUT, 'run.json'), JSON.stringify(run, null, 1));

// ---- 逐張檢查表（要人填）：每列「結果」填 通過 或 不通過，「說明」寫看到什麼（不能空）
const ITEMS = '接縫、斷層、空白帶、疏密不一、虛線斷點、黑色或全白、新舊混雜、導演規則（CLAUDE.md §1、§5）';
const MODE_NAME = { cloud: '預覽器 ?cloudview=1', game: '一般遊戲（D01 出擊）' };
const rows = [];
for (const m of MODES) for (const [an, ft] of ALTS) for (const [vn] of VIEWS) {
  const s = run.shots.find((x) => x.mode === m && x.alt === an && x.view === vn);
  rows.push(`| ${MODE_NAME[m] || m} | ${ft.toLocaleString()} ft ${vn === 'near' ? '近景（往下 35°）' : '遠景（平視地平線）'} | ${s?.file || '（沒拍到）'} |  |  |`);
}
const EXTRA = { nuke5: '核爆引爆後 5 秒（10,000 ft 平視）', nuke15: '核爆引爆後 15 秒（10,000 ft 平視）', night_low: '夜間 21:00 1,000 ft 遠景', night_mid: '夜間 21:00 10,000 ft 遠景', night_high: '夜間 21:00 30,000 ft 遠景', mid_east: 'D01 8,200 ft 往東看地平線（遠方有島，查島後直條紋）', high_east: 'D01 30,000 ft 往東看有陸地的地平線' };
for (const s of run.shots) if (EXTRA[s.alt]) rows.push(`| ${MODE_NAME[s.mode] || s.mode} | ${EXTRA[s.alt]} | ${s.file || '（沒拍到）'} |  |  |`);
const md = `# 畫面關卡 ${VER}（${run.start}）

逐張查：${ITEMS}。
「結果」欄每列填 **通過** 或 **不通過**；「說明」欄寫看到什麼（不能空）。有一列不是「通過」就不准上線。
填完跑：\`python -I tools/visual-gate-check.py ${VER}\`

| 模式 | 角度 | 檔案 | 結果 | 說明 |
|---|---|---|---|---|
${rows.join('\n')}
`;
const cp = path.join(OUT, 'checklist.md');
if (fs.existsSync(cp)) fs.renameSync(cp, path.join(OUT, `checklist_old_${Date.now()}.md`));
fs.writeFileSync(cp, md);
log('完成，輸出在', OUT);
process.exit(0);
