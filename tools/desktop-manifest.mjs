// 桌面版素材清單：列出遊戲所有檔的路徑、大小、SHA-256（桌面程式據此下載、比對）
// 用法：node tools/desktop-manifest.mjs <版號> <輸出 manifest.json> <根目錄>... 
//   根目錄可寫成「前綴=資料夾」（例：assets_local/photo_tiers=D:/x/photo_tiers）；前面的優先
//   只收這些最上層：index.html favicon.ico CREDITS.md assets/ models/ music/ voice/ sound/ head/ icon/ assets_local/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const [version, out, ...roots] = process.argv.slice(2);
if (!version || !out || !roots.length) { console.error('usage: node tools/desktop-manifest.mjs <version> <out> <root>...'); process.exit(1); }
const TOP = new Set(['index.html', 'favicon.ico', 'CREDITS.md', 'assets', 'models', 'music', 'voice', 'sound', 'head', 'icon', 'assets_local']);
const SKIP = /(^|\/)(\.|Thumbs\.db$|desktop\.ini$)|\.(part|tmp)$|^assets_local\/photo17o\//i;      // photo17o＝舊航照原檔，現在的程式不讀（只讀 photo_tiers），不列進下載清單也不放 R2
const files = new Map();
const walk = (dir, pre) => {
  for (const en of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, en.name), rel = pre + en.name;
    if (SKIP.test(rel)) continue;
    if (en.isDirectory()) walk(f, rel + '/');
    else if (en.isFile() && !files.has(rel)) files.set(rel, f);
  }
};
for (const r of roots) {
  const eq = r.indexOf('='), pre = eq > 0 ? r.slice(0, eq).replace(/\/?$/, '/') : '', dir = eq > 0 ? r.slice(eq + 1) : r;
  if (pre && fs.statSync(dir).isFile()) { const p = pre.slice(0, -1); if (!files.has(p)) files.set(p, dir); continue; }
  if (pre) { if (TOP.has(pre.split('/')[0])) walk(dir, pre); continue; }
  for (const en of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!TOP.has(en.name)) continue;
    const f = path.join(dir, en.name);
    if (en.isDirectory()) walk(f, en.name + '/'); else if (!files.has(en.name)) files.set(en.name, f);
  }
}
const list = [];
let total = 0;
for (const [p, f] of [...files].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
  const buf = fs.readFileSync(f);
  const e = { p, s: buf.length, h: crypto.createHash('sha256').update(buf).digest('hex') };
  if (p === 'index.html') e.u = 'desktop/index-' + e.h.slice(0, 12) + '.bin';      // 桌面版另存（不是 text/html，Cloudflare 不會改內容）
  list.push(e); total += buf.length;
}
const man = { version, built: new Date().toISOString(), minShell: '47.0.2', installer: 'desktop/AzureRequiem-Setup.exe', count: list.length, bytes: total, files: list };
fs.writeFileSync(out, JSON.stringify(man));
const src = {}; for (const [p, f] of files) src[p] = path.resolve(f);
for (const e of list) if (e.u) src[e.u] = path.resolve(files.get(e.p));
fs.writeFileSync(out.replace(/\.json$/, '') + '.sources.json', JSON.stringify(src));
console.log('manifest', version, list.length, 'files', (total / 1073741824).toFixed(2), 'GB');
