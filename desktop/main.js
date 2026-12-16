// Azure Requiem 桌面版殼層（47.00）
//   1. 讀 R2 上的素材清單（每個檔的大小與 SHA-256），和本機已下載的比對，只下載新增／變動的檔（可續傳、驗雜湊）
//   2. 清單不再列的舊檔刪掉；全部到齊才換成新版（下載中途關掉，下次開照樣用舊版玩）
//   3. 遊戲網址照舊是 https://acehighlander.com/azure_requiem/，但檔案改從本機讀；本機沒有的才走網路
//   4. 著色器：Chromium 的 GPU 程式快取存在本機資料夾，第二次開只重編有變動的
'use strict';
const { app, BrowserWindow, Menu, protocol, net, ipcMain, shell, session } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const SHELL_VERSION = '47.0.1';
const BASE = 'https://acehighlander.com/azure_requiem/';
const SRC = process.env.AZR_DESKTOP_SRC || BASE;    // 下載來源（測試時可指到本機伺服器）
const MANIFEST_URL = SRC + 'desktop/manifest.json';
const ROOT = process.env.AZR_DESKTOP_ROOT || path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'AzureRequiem');
const GAME = path.join(ROOT, 'game');               // 已確認完整的素材（遊戲從這裡讀）
const STATE = path.join(ROOT, 'state.json');         // 每個檔的大小、雜湊（不用每次重算 2 GB 的雜湊）
const LOCAL_MANIFEST = path.join(ROOT, 'manifest.json');
const MISSING_LOG = path.join(ROOT, 'missing.log');  // 遊戲要了、本機卻沒有的檔（走網路）
const TEST = process.env.AZR_DESKTOP_TEST === '1';   // 測試：開發者工具、不全螢幕

fs.mkdirSync(ROOT, { recursive: true });
app.setPath('userData', path.join(ROOT, 'data'));    // 設定、存檔、GPU 程式快取都在固定位置
app.commandLine.appendSwitch('gpu-disk-cache-size-kb', String(1000 * 1000)); // 著色器快取上限約 1 GB（預設太小；換算成位元組不能超過 2^31，否則快取會整個失效）
app.commandLine.appendSwitch('disable-gpu-watchdog');                            // 編譯久一點不會被判定當機而重啟 GPU
app.commandLine.appendSwitch('disable-gpu-process-crash-limit');
app.commandLine.appendSwitch('force_high_performance_gpu');                      // 筆電：用獨立顯示卡
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
protocol.registerSchemesAsPrivileged([]);

if (!app.requestSingleInstanceLock()) { app.quit(); }

let win = null;
const send = (ch, v) => { if (win && !win.isDestroyed()) win.webContents.send(ch, v); };
const log = (...a) => { try { fs.appendFileSync(path.join(ROOT, 'shell.log'), new Date().toISOString() + ' ' + a.join(' ') + '\n'); } catch {} };

function safeRel(p) {
  const n = path.posix.normalize(String(p)).replace(/^\/+/, '');
  if (!n || n.startsWith('..') || n.includes('\0') || /^[a-zA-Z]:/.test(n)) throw new Error('bad path ' + p);
  return n;
}
const localPath = (rel) => path.join(GAME, ...safeRel(rel).split('/'));
const urlOf = (rel) => SRC + safeRel(rel).split('/').map(encodeURIComponent).join('/');

async function readJson(f, d) { try { return JSON.parse(await fsp.readFile(f, 'utf8')); } catch { return d; } }
async function writeJsonAtomic(f, o) { const t = f + '.tmp'; await fsp.writeFile(t, JSON.stringify(o)); await fsp.rename(t, f); }

async function fetchManifest() {
  const r = await net.fetch(MANIFEST_URL + '?t=' + Date.now(), { cache: 'no-store', bypassCustomProtocolHandlers: true });
  if (!r.ok) throw new Error('manifest HTTP ' + r.status);
  const m = await r.json();
  if (!m || !Array.isArray(m.files)) throw new Error('manifest format');
  return m;
}

async function hashFile(f) {
  const h = crypto.createHash('sha256');
  await new Promise((res, rej) => fs.createReadStream(f).on('data', (c) => h.update(c)).on('end', res).on('error', rej));
  return h.digest('hex');
}

// 下載一個檔到 .part（可續傳），驗大小與雜湊後才換上；onBytes 回報進度
async function downloadOne(e, onBytes) {
  const dst = localPath(e.p), part = dst + '.part';
  await fsp.mkdir(path.dirname(dst), { recursive: true });
  for (let attempt = 0; attempt < 5; attempt++) {
    let have = 0;
    try { have = (await fsp.stat(part)).size; } catch {}
    if (have > e.s) { await fsp.rm(part, { force: true }); have = 0; }
    try {
      if (have < e.s) {
        const headers = have > 0 ? { Range: `bytes=${have}-` } : {};
        const r = await net.fetch(urlOf(e.u || e.p) + '?h=' + e.h.slice(0, 12),      // e.u：另存的下載位置（index.html 另存成非 HTML，避免 Cloudflare 在網頁裡插入統計程式、雜湊對不上）
        { headers, cache: 'no-store', bypassCustomProtocolHandlers: true });
        if (r.status === 200 && have > 0) { await fsp.rm(part, { force: true }); onBytes(-have); have = 0; }    // 伺服器不支援續傳：重頭下載
        else if (!(r.status === 200 || r.status === 206)) throw new Error('HTTP ' + r.status);
        const fh = await fsp.open(part, have > 0 ? 'a' : 'w');
        try {
          const rd = r.body.getReader();
          for (;;) { const { done, value } = await rd.read(); if (done) break; await fh.write(value); onBytes(value.byteLength); }
        } finally { await fh.close(); }
      }
      const st = await fsp.stat(part);
      if (st.size !== e.s) throw new Error(`size ${st.size} != ${e.s}`);
      const h = await hashFile(part);
      if (h !== e.h) { await fsp.rm(part, { force: true }); onBytes(-e.s); throw new Error('sha256 mismatch'); }
      await fsp.rm(dst, { force: true }); await fsp.rename(part, dst);
      return;
    } catch (err) {
      log('download fail', e.p, attempt, String(err && err.message || err));
      if (attempt === 4) throw err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

async function removeStale(keep) {
  const walk = async (d) => {
    let ents = []; try { ents = await fsp.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const en of ents) {
      const f = path.join(d, en.name);
      if (en.isDirectory()) { await walk(f); try { await fsp.rmdir(f); } catch {} continue; }
      const rel = path.relative(GAME, f).split(path.sep).join('/');
      if (!keep.has(rel)) { try { await fsp.rm(f, { force: true }); } catch {} }
    }
  };
  await walk(GAME);
}

async function update() {
  const state = await readJson(STATE, {});
  let man;
  try { man = await fetchManifest(); }
  catch (err) {
    log('manifest offline', String(err));
    const old = await readJson(LOCAL_MANIFEST, null);
    if (old) { send('status', { phase: 'offline', version: old.version }); return old; }
    throw new Error('第一次執行需要網路才能下載遊戲素材');
  }
  if (man.minShell && cmpVer(SHELL_VERSION, man.minShell) < 0) {
    send('status', { phase: 'shell-outdated', need: man.minShell, url: man.installer ? BASE + man.installer : BASE });
    await new Promise(() => {});      // 等玩家下載新版殼層
  }
  const need = [];
  for (const e of man.files) {
    safeRel(e.p);
    const st = state[e.p];
    let ok = st && st.h === e.h && st.s === e.s;
    if (ok) { try { ok = (await fsp.stat(localPath(e.p))).size === e.s; } catch { ok = false; } }
    if (!ok) need.push(e);
  }
  const total = need.reduce((a, e) => a + e.s, 0);
  let done = 0, files = 0, lastSend = 0;
  const tick = (force) => { const t = Date.now(); if (force || t - lastSend > 150) { lastSend = t; send('status', { phase: 'download', done, total, files, count: need.length, version: man.version }); } };
  tick(true);
  log('update', man.version, 'need', need.length, 'bytes', total);
  // 大檔先下（進度條比較平均），同時 8 個
  need.sort((a, b) => b.s - a.s);
  let idx = 0, failed = null;
  const worker = async () => {
    while (idx < need.length && !failed) {
      const e = need[idx++];
      try {
        await downloadOne(e, (n) => { done += n; tick(); });
        state[e.p] = { s: e.s, h: e.h }; files++; tick();
        if (files % 50 === 0) await writeJsonAtomic(STATE, state);
      } catch (err) { failed = err; }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  await writeJsonAtomic(STATE, state);
  if (failed) throw new Error('下載失敗：' + (failed.message || failed));
  const keep = new Set(man.files.map((e) => e.p));
  for (const k of Object.keys(state)) if (!keep.has(k)) delete state[k];
  await removeStale(keep);
  await writeJsonAtomic(STATE, state);
  await writeJsonAtomic(LOCAL_MANIFEST, man);
  tick(true);
  return man;
}

function cmpVer(a, b) { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; }

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.ktx2': 'image/ktx2', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon', '.bin': 'application/octet-stream' };

// 遊戲網址的請求改從本機讀（支援 Range）；本機沒有的走網路並記下來
function installHandler(files) {
  const known = new Set(files.map((e) => e.p));
  const missing = new Set();
  session.defaultSession.protocol.handle('https', async (req) => {
    const u = new URL(req.url);
    if (u.origin + '/' === new URL(BASE).origin + '/' && u.pathname.startsWith('/azure_requiem/')) {
      let rel = decodeURIComponent(u.pathname.slice('/azure_requiem/'.length));
      if (rel === '' || rel.endsWith('/')) rel += 'index.html';
      if (known.has(rel)) {
        const f = localPath(rel);
        try {
          const st = await fsp.stat(f);
          const type = TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream';
          const range = req.headers.get('range');
          const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
          if (m && (m[1] || m[2])) {
            let a, b;
            if (m[1]) { a = +m[1]; b = m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1; } else { a = Math.max(0, st.size - +m[2]); b = st.size - 1; }
            if (a > b || a >= st.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
            return new Response(fs.createReadStream(f, { start: a, end: b }), { status: 206, headers: { 'Content-Type': type, 'Content-Length': String(b - a + 1), 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' } });
          }
          if (req.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(st.size), 'Accept-Ranges': 'bytes' } });
          return new Response(fs.createReadStream(f), { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(st.size), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' } });
        } catch (err) { log('local read fail', rel, String(err)); }
      } else if (!missing.has(rel)) { missing.add(rel); try { fs.appendFileSync(MISSING_LOG, new Date().toISOString() + ' ' + rel + '\n'); } catch {} }
    }
    return net.fetch(req, { bypassCustomProtocolHandlers: true });
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 900, backgroundColor: '#05070c', show: false, fullscreen: process.env.AZR_DESKTOP_WINDOWED !== '1', autoHideMenuBar: true,
    title: 'Azure Requiem',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, devTools: TEST || !app.isPackaged, backgroundThrottling: false },
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('before-input-event', (ev, inp) => {
    if (inp.type === 'keyDown' && inp.key === 'F11') { win.setFullScreen(!win.isFullScreen()); ev.preventDefault(); }
    if (inp.type === 'keyDown' && inp.key === 'Enter' && inp.alt) { win.setFullScreen(!win.isFullScreen()); ev.preventDefault(); }
  });
  win.webContents.on('render-process-gone', (_e, d) => log('render gone', JSON.stringify(d)));
  win.loadFile(path.join(__dirname, 'loader.html'));
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
app.on('child-process-gone', (_e, d) => log('child gone', JSON.stringify(d)));

ipcMain.handle('azr:retry', () => run());
// 47.01（導演：標題畫面的 Quit 做回去，exe 才能關閉）：先把設定、存檔（localStorage 等）寫回硬碟再結束
ipcMain.handle('azr:quit', async () => { try { await session.defaultSession.flushStorageData(); } catch {} app.quit(); });
ipcMain.handle('azr:open', (_e, url) => { if (typeof url === 'string' && url.startsWith(BASE)) shell.openExternal(url); });

let running = false;
async function run() {
  if (running) return; running = true;
  try {
    const man = await update();
    send('status', { phase: 'start', version: man.version });
    installHandler(man.files);
    const ua = win.webContents.getUserAgent() + ' AzureRequiemDesktop/' + SHELL_VERSION;
    win.webContents.setUserAgent(ua);
    await win.loadURL(BASE + 'index.html' + (process.env.AZR_DESKTOP_QUERY ? '?' + process.env.AZR_DESKTOP_QUERY : ''));
  } catch (err) {
    log('update error', String(err && err.stack || err));
    send('status', { phase: 'error', message: String(err && err.message || err) });
  } finally { running = false; }
}

// 47.01（導演：exe 版不能連搖桿）：
//   一般手把、搖桿（Xbox、Logitech、Thrustmaster、VKB、飛行搖桿、油門、踏板…）走瀏覽器的 Gamepad API，Electron 本來就支援，不需要授權，多支同時接都讀得到。
//   DualSense 另外用 WebHID 讀（藍牙完整模式下 Windows 的一般手把驅動看不懂輸入，Gamepad API 會停住）；Electron 預設不給網頁任何 HID 裝置，
//   所以 DualSense 在 exe 版完全沒反應。這裡對遊戲網址開放「遊戲控制器」類的 HID 裝置（usage page 0x01 的 Joystick 0x04、Gamepad 0x05、
//   Multi-axis 0x08，不限廠牌），鍵盤、滑鼠等其他 HID 裝置不給。只授權遊戲本身的來源
const gameOrigin = (o) => { try { return new URL(o).origin === new URL(BASE).origin; } catch { return false; } };
const isController = (d) => {
  if (!d) return false;
  const cols = d.collections;
  if (!Array.isArray(cols) || !cols.length) return d.vendorId === 0x054c;      // 拿不到用途資訊時：只認 Sony（遊戲的 WebHID 只讀 DualSense）
  return cols.some((c) => c.usagePage === 0x01 && (c.usage === 0x04 || c.usage === 0x05 || c.usage === 0x08));
};
function installDevicePermissions() {
  const s = session.defaultSession;
  s.setPermissionCheckHandler((_wc, perm, origin) => {
    if (perm === 'hid') return gameOrigin(origin);
    return true;
  });
  s.setDevicePermissionHandler((d) => d.deviceType === 'hid' && gameOrigin(d.origin) && isController(d.device));
  s.on('select-hid-device', (ev, details, cb) => {
    ev.preventDefault();
    const list = (details.deviceList || []).filter(isController);
    log('select-hid-device', (details.deviceList || []).length, list.map((d) => d.name || d.productName).join(', ') || '-');
    cb(list.length ? list[0].deviceId : '');      // 一次只能回一支；其餘同類裝置由上面的授權規則讓 getDevices() 一併拿到
  });
  s.on('hid-device-added', (_e, d) => log('hid added', d && d.device && (d.device.name || d.device.productName)));
}

app.whenReady().then(() => {
  installDevicePermissions();
  createWindow();
  win.webContents.once('did-finish-load', () => run());
});
