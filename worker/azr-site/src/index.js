// Azure Requiem 網站 Worker（acehighlander.com/azure_requiem*）
//   /azure_requiem            → 301 到 /azure_requiem/（保留查詢字串）
//   /azure_requiem/           → R2 的 index.html
//   /azure_requiem/<路徑>     → R2 的 <路徑>（去掉前綴；路徑結尾是 / 的補 index.html）
//   其他（例如 /azure_requiemX）→ 404
// 回應沿用物件的 Content-Type、Cache-Control；index.html 一律 no-cache。支援 GET、HEAD、Range、If-None-Match／If-Modified-Since。
const PREFIX = '/azure_requiem';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;
    if (p === PREFIX) return Response.redirect(url.origin + PREFIX + '/' + url.search, 301);
    if (!p.startsWith(PREFIX + '/')) return notFound();
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    let key;
    try { key = decodeURIComponent(p.slice(PREFIX.length + 1)); } catch { return notFound(); }
    if (key === '' || key.endsWith('/')) key += 'index.html';
    if (key.split('/').some((s) => s === '..' || s === '.')) return notFound();
    const isIndex = key === 'index.html' || key.endsWith('/index.html');

    const head = request.method === 'HEAD';
    const rangeHdr = request.headers.get('range');
    let range = null;
    if (rangeHdr) {
      // 只支援單一範圍（bytes=a-b、bytes=a-、bytes=-n）；其他格式照 RFC 9110 忽略，回整個檔
      const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHdr.trim());
      if (m && (m[1] !== '' || m[2] !== '')) {
        const meta = await env.BUCKET.head(key);
        if (meta === null) return notFound();
        const size = meta.size;
        let start, end;
        if (m[1] === '') { const n = +m[2]; start = Math.max(0, size - n); end = size - 1; if (n === 0) start = size; }
        else { start = +m[1]; end = m[2] === '' ? size - 1 : Math.min(+m[2], size - 1); }
        if (start >= size || start > end) {
          return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}`, 'accept-ranges': 'bytes' } });
        }
        range = { offset: start, length: end - start + 1, size };
      }
    }

    let obj;
    if (head) obj = await env.BUCKET.head(key);
    else if (range) obj = await env.BUCKET.get(key, { range: { offset: range.offset, length: range.length } });
    else obj = await env.BUCKET.get(key, { onlyIf: request.headers });
    if (obj === null) return notFound();

    const h = new Headers();
    obj.writeHttpMetadata(h);
    if (!h.has('content-type')) h.set('content-type', 'application/octet-stream');
    if (isIndex) h.set('cache-control', 'no-cache');
    h.set('etag', obj.httpEtag);
    h.set('last-modified', obj.uploaded.toUTCString());
    h.set('accept-ranges', 'bytes');

    if (range) {
      h.set('content-range', `bytes ${range.offset}-${range.offset + range.length - 1}/${range.size}`);
      h.set('content-length', String(range.length));
      return new Response(head ? null : obj.body, { status: 206, headers: h });
    }
    // onlyIf 不成立（ETag 相同）：R2 回傳沒有 body 的物件
    if (!head && !('body' in obj)) return new Response(null, { status: 304, headers: h });
    if (head && notModified(request, obj)) return new Response(null, { status: 304, headers: h });
    h.set('content-length', String(obj.size));
    return new Response(head ? null : obj.body, { status: 200, headers: h });
  },
};

function notModified(req, obj) {
  const inm = req.headers.get('if-none-match');
  if (inm) return inm.split(',').some((t) => t.trim().replace(/^W\//, '') === obj.httpEtag);
  const ims = req.headers.get('if-modified-since');
  if (ims) { const t = Date.parse(ims); return !isNaN(t) && obj.uploaded.getTime() <= t; }
  return false;
}

function notFound() {
  return new Response('404 Not Found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' } });
}
