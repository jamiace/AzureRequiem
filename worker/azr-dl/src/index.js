// 給導演本人的下載入口：Unreal 安裝版放在私人 R2 bucket（沒有公開網址，因為裡面有他自己的 F-14 模型）。
//   網址都以 /<密碼>/ 開頭。密碼是 Worker 的 secret（DL_TOKEN：12-26 那條舊連結；UE_TOKEN：安裝版），不寫在 repo；不對一律 404，不列清單、不給搜尋引擎收。
//   /<密碼>/                    下載頁（還沒有版本時寫「新的安裝版製作中」）
//   /<密碼>/AzureRequiem-Setup.exe  小安裝程式；下載時把這次用的網址接在檔尾，安裝程式就知道去哪裡抓，repo 和打包電腦都不用知道密碼
//   /<密碼>/ue/video/<檔名>.mp4   實測錄影原檔（Drive 的上傳工具一個檔只能約 7 MB），手機可以直接播，也能快轉
//   /<密碼>/ue/manifest.json、/<密碼>/ue/parts/<雜湊>.bin   清單和分片
const HEAD = { 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const none = () => new Response('404', { status: 404, headers: { ...HEAD, 'Cache-Control': 'no-store' } });
const SETUP = 'AzureRequiem-Setup.exe', MARK = 'AZRURL01';

const same = async (a, b) => {
  const h = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]); let d = 0; for (let i = 0; i < 32; i++) d |= x[i] ^ y[i]; return d === 0;
};

/** 檔尾：網址（UTF-8）、網址長度（4 位元組，小端）、AZRURL01。Setup.cs 的 Source.Read 照這個讀 */
export function trailer(url) {
  const u = new TextEncoder().encode(url), o = new Uint8Array(u.length + 12);
  o.set(u); new DataView(o.buffer).setUint32(u.length, u.length, true); o.set(new TextEncoder().encode(MARK), u.length + 4); return o;
}

export const page = (man) => {
  const gb = (n) => (n / 1e9).toFixed(1), body = man
    ? `<h1>蒼藍鎮魂曲　自由飛行</h1><p class="s">Windows 安裝版，版本 ${String(man.version).replace(/[^\w.\-]/g, '')}</p><p><a class="go" href="${SETUP}">下載安裝程式</a></p>
<ol><li>點兩下下載好的檔。Windows 跳出藍色視窗時，按「其他資訊」，再按「仍要執行」（這個程式沒有付費的簽章憑證）。</li>
<li>選要裝在哪個資料夾，按「安裝」。會下載約 ${gb(man.download)} GB，裝好約 ${gb(man.bytes)} GB。中途關掉或斷線，再開會接著下載。</li>
<li>裝好後從桌面的捷徑開。有新版時只下載有變的部分。</li></ol><p>需要 Windows 10 或 11（64 位元）、支援 DirectX 12 的顯示卡。</p>`
    : '<h1>蒼藍鎮魂曲</h1><p class="s">新的安裝版製作中</p><p>之前那個 2 GB 的單一安裝檔已經拿掉。新版做好後，會在這一頁下載。</p>';
  return `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>蒼藍鎮魂曲　安裝版</title><style>
body{margin:0;background:#0a101c;color:#eef3fb;font:17px/1.75 "Microsoft JhengHei UI","PingFang TC",system-ui,sans-serif}main{max-width:640px;margin:0 auto;padding:64px 24px}h1{font-size:32px;line-height:1.3;margin:0 0 8px}.s{color:#a9b8cf;margin:0 0 28px}li{margin:8px 0}ol{padding-left:1.3em}
.go{display:inline-block;background:#d67828;color:#fff;text-decoration:none;font-weight:700;font-size:20px;padding:14px 34px;border-radius:999px}.go:focus-visible{outline:3px solid #fff;outline-offset:3px}</style></head><body><main>${body}</main></body></html>`;
};
const html = (man, status) => new Response(page(man), { status, headers: { ...HEAD, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } });

async function manifest(env) { const o = await env.BUCKET.get('ue/manifest.json'); return o ? JSON.parse(await o.text()) : null; }

async function setup(req, env, base) {
  const man = await manifest(env), o = man && man.setup && await env.BUCKET.get('ue/' + man.setup.url); if (!o) return html(null, 404);
  // 分片可能是壓縮過的（gz）：先解開，核對是原來那個 exe 才接檔尾送出去
  const raw = man.setup.gz ? new Response(new Blob([await o.arrayBuffer()]).stream().pipeThrough(new DecompressionStream('gzip'))) : o, a = new Uint8Array(await raw.arrayBuffer());
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', a))].map((x) => x.toString(16).padStart(2, '0')).join(''); if (h !== man.setup.sha256) return new Response('安裝程式和清單對不上', { status: 500, headers: { ...HEAD, 'Cache-Control': 'no-store' } });
  const t = trailer(base + 'ue/manifest.json'), d = new Uint8Array(a.length + t.length); d.set(a); d.set(t, a.length);
  return new Response(req.method === 'HEAD' ? null : d, { headers: { ...HEAD, 'Content-Type': 'application/octet-stream', 'Content-Length': String(d.length), 'Content-Disposition': `attachment; filename="${SETUP}"`, 'Cache-Control': 'private, no-store' } });
}

async function object(req, env, key) {
  const o = req.method === 'HEAD' ? await env.BUCKET.head(key) : await env.BUCKET.get(key); if (!o) return none();
  return new Response(o.body || null, { headers: { ...HEAD, 'Content-Type': key.endsWith('.json') ? 'application/json' : 'application/octet-stream', 'Content-Length': String(o.size), 'Cache-Control': key.endsWith('.json') ? 'no-store' : 'private, max-age=31536000, immutable', ETag: o.httpEtag } });
}

// 影片：照 Range 只送要的那段（手機播放、快轉要靠它）
async function video(req, env, key) {
  const head = await env.BUCKET.head(key); if (!head) return none();
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('Range') || ''), n = head.size; let a = 0, b = n - 1; const part = m && (m[1] || m[2]);
  if (part) { if (m[1]) { a = +m[1]; if (m[2]) b = Math.min(b, +m[2]); } else a = Math.max(0, n - +m[2]); }
  const h = { ...HEAD, 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400', ETag: head.httpEtag };
  if (part && a > b) return new Response(null, { status: 416, headers: { ...h, 'Content-Range': `bytes */${n}` } });
  h['Content-Length'] = String(b - a + 1); if (part) h['Content-Range'] = `bytes ${a}-${b}/${n}`;
  const o = req.method === 'HEAD' ? null : await env.BUCKET.get(key, { range: { offset: a, length: b - a + 1 } }); return new Response(o && o.body, { status: part ? 206 : 200, headers: h });
}

const KEY = /^ue\/(manifest\.json|parts\/[0-9a-f]{32}\.bin)$/;
export default {
  async fetch(req, env) {
    const url = new URL(req.url), i = url.pathname.indexOf('/', 1), token = i < 0 ? url.pathname.slice(1) : url.pathname.slice(1, i), rest = i < 0 ? '' : url.pathname.slice(i + 1);
    if (req.method !== 'GET' && req.method !== 'HEAD') return none();
    if (!token || !((env.DL_TOKEN && await same(token, env.DL_TOKEN)) || (env.UE_TOKEN && await same(token, env.UE_TOKEN)))) return none();
    if (i < 0) return new Response(null, { status: 302, headers: { ...HEAD, Location: url.pathname + '/' } });
    if (rest === '') return html(await manifest(env), 200);
    if (rest === SETUP) return setup(req, env, url.origin + '/' + token + '/');
    if (/^ue\/video\/[\w.-]+\.mp4$/.test(rest)) return video(req, env, rest);
    if (KEY.test(rest)) return object(req, env, rest);
    return /\.exe$/i.test(rest) ? html(null, 404) : none();      // 以前那個單一安裝檔的連結
  },
};
