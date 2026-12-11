// Worker 行為測試（需要先在 R2（或 wrangler dev --local）放 index.html、assets/a.js（1000 bytes、immutable）、voice/中文 檔.mp3（6 bytes））
// 用法：node test.mjs http://127.0.0.1:8787
const B = process.argv[2] || 'http://127.0.0.1:8787'; const mf = { dispatchFetch: (u, i) => fetch(u, i) };
let fail = 0;
const t = async (name, path, init, chk) => { const r = await mf.dispatchFetch(B + path, { redirect: 'manual', ...init }); const body = await r.text(); const ok = chk(r, body); if (!ok) fail++; console.log(ok ? 'OK ' : 'NG ', name, r.status, r.headers.get('content-type'), r.headers.get('cache-control'), r.headers.get('content-length'), r.headers.get('content-range'), r.headers.get('location') || ''); };
await t('301', '/azure_requiem?x=1', {}, (r) => r.status === 301 && r.headers.get('location').endsWith('/azure_requiem/?x=1'));
await t('index', '/azure_requiem/', {}, (r, s) => r.status === 200 && s.includes('hi') && r.headers.get('cache-control') === 'no-cache');
await t('index.html', '/azure_requiem/index.html', {}, (r) => r.status === 200 && r.headers.get('cache-control') === 'no-cache');
await t('js', '/azure_requiem/assets/a.js', {}, (r, s) => r.status === 200 && s.length === 1000 && r.headers.get('content-type') === 'text/javascript' && /immutable/.test(r.headers.get('cache-control')));
await t('HEAD js', '/azure_requiem/assets/a.js', { method: 'HEAD' }, (r, s) => r.status === 200 && s === '' && r.headers.get('content-length') === '1000');
await t('range', '/azure_requiem/assets/a.js', { headers: { Range: 'bytes=10-19' } }, (r, s) => r.status === 206 && s.length === 10 && r.headers.get('content-range') === 'bytes 10-19/1000');
await t('suffix', '/azure_requiem/assets/a.js', { headers: { Range: 'bytes=-100' } }, (r, s) => r.status === 206 && s.length === 100 && r.headers.get('content-range') === 'bytes 900-999/1000');
await t('open range', '/azure_requiem/assets/a.js', { headers: { Range: 'bytes=990-' } }, (r, s) => r.status === 206 && s.length === 10);
await t('416', '/azure_requiem/assets/a.js', { headers: { Range: 'bytes=5000-6000' } }, (r) => r.status === 416);
await t('utf8 name', '/azure_requiem/voice/' + encodeURIComponent('中文 檔.mp3'), {}, (r, s) => r.status === 200 && s === 'abcdef' && r.headers.get('content-type') === 'audio/mpeg');
await t('404', '/azure_requiem/nope.js', {}, (r) => r.status === 404);
await t('404 prefix', '/azure_requiemX', {}, (r) => r.status === 404);
await t('404 dotdot', '/azure_requiem/assets%2F..%2Findex.html', {}, (r) => r.status === 404);
await t('405', '/azure_requiem/', { method: 'POST' }, (r) => r.status === 405);
const r0 = await mf.dispatchFetch(B + '/azure_requiem/assets/a.js'); const et = r0.headers.get('etag'); await r0.text();
await t('bad range', '/azure_requiem/assets/a.js', { headers: { Range: 'bytes=1-2,5-6' } }, (r, s) => r.status === 200 && s.length === 1000);
await t('HEAD range', '/azure_requiem/assets/a.js', { method: 'HEAD', headers: { Range: 'bytes=0-99' } }, (r) => r.status === 206 && r.headers.get('content-length') === '100');
await t('HEAD 404', '/azure_requiem/x.js', { method: 'HEAD' }, (r) => r.status === 404);
await t('304', '/azure_requiem/assets/a.js', { headers: { 'If-None-Match': et } }, (r) => r.status === 304);
console.log('fail', fail);
