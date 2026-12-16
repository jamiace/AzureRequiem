// Azure Requiem 桌面版殼層（47.00）
//   1. 讀 R2 上的素材清單（每個檔的大小與 SHA-256），和本機已下載的比對，只下載新增／變動的檔（可續傳、驗雜湊）
//   2. 清單不再列的舊檔刪掉；全部到齊才換成新版（下載中途關掉，下次開照樣用舊版玩）
//   3. 遊戲網址照舊是 https://acehighlander.com/azure_requiem/，但檔案改從本機讀；本機沒有的才走網路
//   4. 著色器：Chromium 的 GPU 程式快取存在本機資料夾，第二次開只重編有變動的
//   5. 47.02：素材、設定存檔、著色器快取都放在安裝資料夾（data、userdata）；舊位置 %LOCALAPPDATA%\AzureRequiem 的素材第一次啟動時搬過來
'use strict';
const { app, BrowserWindow, Menu, protocol, net, ipcMain, shell, session } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const SHELL_VERSION = '47.0.2';
const BASE = 'https://acehighlander.com/azure_requiem/';
const SRC = process.env.AZR_DESKTOP_SRC || BASE;    // 下載來源（測試時可指到本機伺服器）
const MANIFEST_URL = SRC + 'desktop/manifest.json';
const TEST = process.env.AZR_DESKTOP_TEST === '1';   // 測試：開發者工具、不全螢幕

// 47.02（導演：安裝時可選位置，預設 C:\AceHighlander\AzureRequiem；下載的素材、著色器快取都放在安裝資料夾裡）
//   安裝版：exe 所在的資料夾就是安裝位置
//     <安裝位置>\data       遊戲素材（game\）、state.json、manifest.json、記錄檔
//     <安裝位置>\userdata   Electron 的 userData／sessionData：設定、存檔（localStorage）、GPU 著色器快取（GPUCache、GrShaderCache、Dawn*Cache…）
//   安裝位置寫不進去（例如被裝到 Program Files）：改用 C:\AceHighlander\AzureRequiem，再不行才用舊位置 %LOCALAPPDATA%\AzureRequiem，並寫進記錄
//   開發（electron .）與 AZR_DESKTOP_ROOT：照舊（ROOT 底下 game\ 與 data\）
//   舊版（47.0.1 以前）的素材在 %LOCALAPPDATA%\AzureRequiem：第一次啟動時搬過來（同一顆硬碟直接改名，瞬間完成；不同硬碟才複製、驗證後刪舊的），不重新下載
const LEGACY_ROOT = path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'AzureRequiem');
const DEFAULT_INSTALL = 'C:\\AceHighlander\\AzureRequiem';
const PREV_POINTER = 'previous-install.txt';         // 安裝程式寫的：換了安裝位置時，上一次的位置（舊位置的 data／userdata 搬過來）
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

function isWritable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const t = path.join(dir, '.azr-write-test-' + process.pid);
    fs.writeFileSync(t, ''); fs.rmSync(t, { force: true });
    return true;
  } catch { return false; }
}

function resolvePaths() {
  const notes = [];
  if (process.env.AZR_DESKTOP_ROOT) { const r = process.env.AZR_DESKTOP_ROOT; return { mode: 'env', root: r, userData: path.join(r, 'data'), notes }; }
  if (!app.isPackaged) return { mode: 'dev', root: LEGACY_ROOT, userData: path.join(LEGACY_ROOT, 'data'), notes };
  const exeDir = path.dirname(app.getPath('exe'));
  if (samePath(exeDir, LEGACY_ROOT)) { notes.push('installed into legacy data dir; using legacy layout'); return { mode: 'legacy', root: LEGACY_ROOT, userData: path.join(LEGACY_ROOT, 'data'), notes }; }
  for (const base of [exeDir, DEFAULT_INSTALL]) {
    if (base !== exeDir && samePath(base, exeDir)) continue;
    if (isWritable(path.join(base, 'data')) && isWritable(path.join(base, 'userdata'))) {
      if (base !== exeDir) notes.push(`install dir not writable: ${exeDir} -> using ${base}`);
      return { mode: base === exeDir ? 'install' : 'fallback', base, exeDir, root: path.join(base, 'data'), userData: path.join(base, 'userdata'), notes };
    }
    notes.push('not writable: ' + base);
  }
  notes.push('fallback to legacy location ' + LEGACY_ROOT);
  return { mode: 'legacy', root: LEGACY_ROOT, userData: path.join(LEGACY_ROOT, 'data'), notes };
}

const P = resolvePaths();
const ROOT = P.root;
const GAME = path.join(ROOT, 'game');               // 已確認完整的素材（遊戲從這裡讀）
const STATE = path.join(ROOT, 'state.json');         // 每個檔的大小、雜湊（不用每次重算 2 GB 的雜湊）
const LOCAL_MANIFEST = path.join(ROOT, 'manifest.json');
const MISSING_LOG = path.join(ROOT, 'missing.log');  // 遊戲要了、本機卻沒有的檔（走網路）

fs.mkdirSync(ROOT, { recursive: true });
const log = (...a) => { try { fs.appendFileSync(path.join(ROOT, 'shell.log'), new Date().toISOString() + ' ' + a.join(' ') + '\n'); } catch {} };
log('paths', P.mode, 'root', ROOT, 'userData', P.userData, 'exe', app.getPath('exe'));
for (const n of P.notes) log('paths', n);

// 要搬的舊資料（只有安裝版才搬；開發、AZR_DESKTOP_ROOT、退回舊位置都不搬）
//   上一次的安裝位置優先（比較新），再來是 47.0.1 以前的 %LOCALAPPDATA%\AzureRequiem
function migrationSources() {
  if (P.mode !== 'install' && P.mode !== 'fallback') return [];
  const out = [];
  const ptr = path.join(P.exeDir, PREV_POINTER);
  try {
    const b = fs.readFileSync(ptr);
    const s = (b[0] === 0xff && b[1] === 0xfe ? b.slice(2).toString('utf16le') : b.toString('utf8').replace(/^\uFEFF/, '')).replace(/\0/g, '').trim();
    if (s && path.isAbsolute(s) && !samePath(s, P.base)) out.push({ label: 'previous', base: s, root: path.join(s, 'data'), userData: path.join(s, 'userdata'), pointer: ptr });
    else out.push({ label: 'previous', base: null, root: null, userData: null, pointer: ptr });   // 沒用的指標檔：之後刪掉
  } catch {}
  if (!samePath(LEGACY_ROOT, ROOT)) out.push({ label: 'legacy', base: LEGACY_ROOT, root: LEGACY_ROOT, userData: path.join(LEGACY_ROOT, 'data') });
  return out;
}
const MIGRATE = migrationSources();

const dirHasEntries = (d) => { try { return fs.readdirSync(d).length > 0; } catch { return false; } };
// 不同硬碟時不複製的快取（可以重建；GPU 著色器快取最多約 1 GB，在視窗出來前同步複製太久）
const CACHE_DIRS = new Set(['gpucache', 'grshadercache', 'graphitedawncache', 'dawncache', 'dawngraphitecache', 'dawnwebgpucache', 'shadercache', 'cache', 'code cache', 'crashpad', 'component_crx_cache', 'lockfile', 'singletonlock']);
function copyTreeSync(src, dst, skip) {
  fs.mkdirSync(dst, { recursive: true });
  for (const en of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip && skip.has(en.name.toLowerCase())) continue;
    const s = path.join(src, en.name), d = path.join(dst, en.name);
    if (en.isDirectory()) copyTreeSync(s, d, null);
    else if (en.isFile()) { fs.copyFileSync(s, d); if (fs.statSync(s).size !== fs.statSync(d).size) throw new Error('size mismatch ' + s); }
  }
}

// userData（設定、存檔、著色器快取）一定要在 app ready 之前搬好（Chromium 一啟動就會打開裡面的檔）
//   同一顆硬碟：整個資料夾改名；不同硬碟：複製（略過快取）→ 確認大小 → 改名成正式資料夾 → 才刪舊的
//   失敗：舊的不動，這一次先用舊位置的 userData（存檔不會不見），下次啟動再搬
function migrateUserDataSync() {
  let ud = P.userData;
  if (dirHasEntries(ud)) return ud;                    // 新位置已經有資料：不搬
  for (const src of MIGRATE) {
    if (!src.userData || !dirHasEntries(src.userData)) continue;
    try {
      try { fs.rmdirSync(ud); } catch {}                // 寫入測試建的空資料夾（改名的目的地不能已存在）
      try {
        fs.renameSync(src.userData, ud);
        log('migrate userData renamed', src.label, src.userData, '->', ud);
      } catch (err) {
        if (err.code !== 'EXDEV') throw err;
        const stage = ud + '.migrating';
        fs.rmSync(stage, { recursive: true, force: true });
        copyTreeSync(src.userData, stage, CACHE_DIRS);
        fs.renameSync(stage, ud);
        log('migrate userData copied (caches skipped)', src.label, src.userData, '->', ud);
        try { fs.rmSync(src.userData, { recursive: true, force: true }); } catch (e) { log('migrate userData old delete fail', String(e)); }
      }
      return ud;
    } catch (err) {
      log('migrate userData FAIL', src.label, String(err && err.message || err), '-> using old userData this session:', src.userData);
      try { fs.rmSync(ud + '.migrating', { recursive: true, force: true }); } catch {}
      try { fs.mkdirSync(P.userData, { recursive: true }); } catch {}
      return src.userData;
    }
  }
  return ud;
}
const USER_DATA = migrateUserDataSync();

fs.mkdirSync(USER_DATA, { recursive: true });
app.setPath('userData', USER_DATA);                  // 設定、存檔、GPU 程式快取都在固定位置
app.setPath('sessionData', USER_DATA);               // localStorage、HTTP 快取、GPUCache（預設就跟 userData 一樣，明寫以免之後版本改變）
try { fs.mkdirSync(path.join(USER_DATA, 'Crashpad'), { recursive: true }); app.setPath('crashDumps', path.join(USER_DATA, 'Crashpad')); } catch (e) { log('crashDumps path', String(e)); }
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

// ── 搬移舊位置的遊戲素材（約 2.6 GB）到 <安裝位置>\data，絕不重新下載 ──
//   同一顆硬碟：先複製 state.json／manifest.json，再把 game 資料夾整個改名（瞬間完成），最後刪掉舊的 state／manifest
//   不同硬碟：逐檔複製到 game.migrating（邊複製邊算雜湊，和 state.json 對；對不上的檔只把紀錄拿掉，之後只重下那幾個），
//            大小全部確認後才改名成 game、寫 state，最後才刪舊的；中途失敗：刪掉複製到一半的，舊的完全不動，按「重試」再來
const exists = async (f) => { try { await fsp.stat(f); return true; } catch { return false; } };
const dirNotEmpty = async (d) => { try { return (await fsp.readdir(d)).length > 0; } catch { return false; } };

async function listFiles(dir) {
  const out = [];
  const walk = async (d) => {
    for (const en of await fsp.readdir(d, { withFileTypes: true })) {
      const f = path.join(d, en.name);
      if (en.isDirectory()) await walk(f);
      else if (en.isFile()) out.push({ f, rel: path.relative(dir, f).split(path.sep).join('/'), s: (await fsp.stat(f)).size });
    }
  };
  await walk(dir);
  return out;
}

async function copyFileHashed(src, dst, onBytes) {
  const h = crypto.createHash('sha256');
  const rs = fs.createReadStream(src);
  rs.on('data', (c) => { h.update(c); onBytes(c.length); });
  await require('stream/promises').pipeline(rs, fs.createWriteStream(dst));
  return h.digest('hex');
}

async function moveSmall(src, dst) {
  try { await fsp.rename(src, dst); }
  catch (err) { if (err.code !== 'EXDEV') throw err; await fsp.copyFile(src, dst); await fsp.rm(src, { force: true }); }
}

async function migrateGame() {
  if (!MIGRATE.length) return;
  const done = [];
  if (await dirNotEmpty(GAME)) {          // 只看 game（state.json 可能是上次搬到一半先複製過來的）
    for (const src of MIGRATE) if (src.root && await exists(path.join(src.root, 'state.json'))) log('migrate game skipped (new location already has data); old data left at', src.root);
  } else {
    for (const src of MIGRATE) {
      if (!src.root) continue;
      const oGame = path.join(src.root, 'game'), oState = path.join(src.root, 'state.json'), oMan = path.join(src.root, 'manifest.json');
      if (!(await exists(oState)) && !(await dirNotEmpty(oGame))) continue;
      log('migrate game start', src.label, src.root, '->', ROOT);
      send('status', { phase: 'migrate', done: 0, total: 0, files: 0, count: 0, from: src.root });
      await fsp.mkdir(ROOT, { recursive: true });
      const stage = GAME + '.migrating';
      await fsp.rm(stage, { recursive: true, force: true });
      try { await fsp.rmdir(GAME); } catch {}                       // 空資料夾（改名的目的地不能已存在）
      // state／manifest 先複製過來（小檔），game 搬好才刪舊的：任何時候中斷，新舊兩邊至少有一邊是完整的
      if (await exists(oState)) await fsp.copyFile(oState, STATE);
      if (await exists(oMan)) await fsp.copyFile(oMan, LOCAL_MANIFEST);
      let renamed = false;
      if (await exists(oGame)) {
        try { await fsp.rename(oGame, GAME); renamed = true; log('migrate game renamed'); }
        catch (err) {
          if (err.code !== 'EXDEV') {
            log('migrate game rename FAIL', String(err));
            await fsp.rm(STATE, { force: true }).catch(() => {}); await fsp.rm(LOCAL_MANIFEST, { force: true }).catch(() => {});
            throw new Error('無法搬移舊的遊戲素材（' + (err.code || err.message) + '，請先關掉其他開著的 Azure Requiem）：' + oGame);
          }
        }
      }
      if (renamed || !(await exists(oGame))) {
        // 同一顆硬碟（或舊位置只有 state）：搬完了，刪舊的 state／manifest
        for (const f of [oState, oMan]) await fsp.rm(f, { force: true }).catch(() => {});
      } else {
        // 不同硬碟：逐檔複製並驗證
        const state = await readJson(oState, {});
        const files = await listFiles(oGame);
        const total = files.reduce((a, e) => a + e.s, 0);
        let bytes = 0, n = 0, lastSend = 0;
        const tick = (force) => { const t = Date.now(); if (force || t - lastSend > 150) { lastSend = t; send('status', { phase: 'migrate', done: bytes, total, files: n, count: files.length, from: src.root }); } };
        log('migrate game copy', files.length, 'files', total, 'bytes');
        try {
          for (const e of files) {
            const d = path.join(stage, ...e.rel.split('/'));
            await fsp.mkdir(path.dirname(d), { recursive: true });
            const h = await copyFileHashed(e.f, d, (k) => { bytes += k; tick(); });
            const st = await fsp.stat(d);
            if (st.size !== e.s) throw new Error(`size ${st.size} != ${e.s}: ${e.rel}`);
            if (state[e.rel] && state[e.rel].h !== h) { log('migrate hash mismatch (will re-download)', e.rel); delete state[e.rel]; }
            n++; tick();
          }
          tick(true);
          await fsp.rename(stage, GAME);
          await writeJsonAtomic(STATE, state);
          if (await exists(oMan)) await fsp.copyFile(oMan, LOCAL_MANIFEST);
        } catch (err) {
          log('migrate game copy FAIL', String(err && err.stack || err));
          await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
          if (!(await exists(GAME))) { await fsp.rm(STATE, { force: true }).catch(() => {}); await fsp.rm(LOCAL_MANIFEST, { force: true }).catch(() => {}); }
          throw new Error('搬移舊的遊戲素材失敗（請確認安裝資料夾所在的硬碟空間足夠），舊資料沒有刪除：' + (err.code || err.message));
        }
        log('migrate game copied; deleting old', oGame);
        await fsp.rm(oGame, { recursive: true, force: true }).catch((e) => log('migrate old delete fail', String(e)));
        for (const f of [oState, oMan]) await fsp.rm(f, { force: true }).catch(() => {});
      }
      // 舊的記錄檔也帶過來（改名，避免和新的混在一起）
      for (const [a, b] of [['shell.log', 'shell-old.log'], ['missing.log', 'missing-old.log']]) {
        try { if (await exists(path.join(src.root, a))) await moveSmall(path.join(src.root, a), path.join(ROOT, b)); } catch {}
      }
      log('migrate game done', src.label);
      done.push(src);
      break;                                                         // 新位置已經有素材了，其他來源不再搬
    }
  }
  // 收尾：刪掉空的舊資料夾與指標檔（不是空的就留著）
  for (const src of MIGRATE) {
    if (src.label === 'previous') {
      if (src.root) { try { await fsp.rmdir(src.root); } catch {} try { await fsp.rmdir(src.userData); } catch {} try { await fsp.rmdir(src.base); } catch {} }
      if (!src.root || done.includes(src) || !(await exists(path.join(src.root, 'state.json')))) await fsp.rm(src.pointer, { force: true }).catch(() => {});
    } else if (done.includes(src) || !(await dirNotEmpty(src.root))) {
      try { await fsp.rmdir(src.root); } catch {}
    }
  }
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
    icon: path.join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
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
    await migrateGame();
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
