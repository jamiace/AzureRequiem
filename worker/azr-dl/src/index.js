// 給導演本人的下載入口：私人 R2 bucket（沒有公開網址）裡的大檔，切成 p00、p01… 存，下載時接回一個檔。
//   網址＝/<密碼>/<檔名>。密碼是 Worker 的 secret（DL_TOKEN），不寫在 repo；不對一律 404，不列清單、不給搜尋引擎收。
//   支援 HEAD 和單一範圍的 Range，斷線可以接著下載。
const none = () => new Response('404', { status: 404, headers: { 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' } });

const same = async (a, b) => {
  const h = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]); let d = 0; for (let i = 0; i < 32; i++) d |= x[i] ^ y[i]; return d === 0;
};

export function parseRange(h, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(h || ''); if (!m || (!m[1] && !m[2])) return null;
  const a = m[1] ? +m[1] : Math.max(0, size - +m[2]), b = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  return a >= size || a > b ? 'bad' : [a, b];
}

// 上傳：PUT /<上傳密碼>/<檔名>/pNN，附 X-Sha256，對不上 R2 會拒收。上傳密碼（UP_TOKEN）傳完就拿掉，平常沒有這條路
async function put(req, env) {
  const [, token, name, part, ...rest] = new URL(req.url).pathname.split('/'), sha = req.headers.get('X-Sha256') || '';
  if (!env.UP_TOKEN || !token || !name || rest.length || !/^p\d\d$/.test(part || '') || !/^[0-9a-f]{64}$/.test(sha) || !(await same(token, env.UP_TOKEN))) return none();
  const o = await env.BUCKET.put(decodeURIComponent(name) + '/' + part, req.body, { sha256: sha }); return new Response(String(o.size));
}

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'PUT') return put(req, env);
    if (req.method !== 'GET' && req.method !== 'HEAD') return none();
    const [, token, name, ...rest] = new URL(req.url).pathname.split('/');
    if (!env.DL_TOKEN || !token || !name || rest.length || !(await same(token, env.DL_TOKEN))) return none();
    const file = decodeURIComponent(name), parts = (await env.BUCKET.list({ prefix: file + '/p' })).objects.sort((x, y) => (x.key < y.key ? -1 : 1));
    if (!parts.length) return none();
    const size = parts.reduce((s, p) => s + p.size, 0), etag = '"' + parts.map((p) => p.etag.slice(0, 8)).join('') + '"';
    const ifr = req.headers.get('If-Range'), r = ifr && ifr !== etag ? null : parseRange(req.headers.get('Range'), size);
    if (r === 'bad') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    const [a, b] = r || [0, size - 1];
    const headers = { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${file}"`, 'Content-Length': String(b - a + 1), 'Accept-Ranges': 'bytes', ETag: etag, 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' };
    if (r) headers['Content-Range'] = `bytes ${a}-${b}/${size}`;
    const status = r ? 206 : 200; if (req.method === 'HEAD') return new Response(null, { status, headers });
    const { readable, writable } = new FixedLengthStream(b - a + 1);
    ctx.waitUntil((async () => {
      try {
        let at = 0;
        for (const p of parts) {
          const s = Math.max(a, at), e = Math.min(b, at + p.size - 1);
          if (s <= e) { const o = await env.BUCKET.get(p.key, { range: { offset: s - at, length: e - s + 1 } }); if (!o) throw new Error('少一塊'); await o.body.pipeTo(writable, { preventClose: true, preventAbort: true }); }
          at += p.size;
        }
        await writable.close();
      } catch (err) { await writable.abort(err).catch(() => {}); }      // 使用者中途關掉也會到這裡
    })());
    return new Response(readable, { status, headers });
  },
};
