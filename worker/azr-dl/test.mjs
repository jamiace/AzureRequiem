// node worker/azr-dl/test.mjs：不連網，假的 bucket，核對接回來的檔、範圍、密碼
import assert from 'node:assert/strict'; import { randomBytes } from 'node:crypto';
globalThis.FixedLengthStream = class extends TransformStream { constructor() { super(); } };
const { default: w } = await import('./src/index.js');
const all = randomBytes(700000), F = 'a.exe', parts = [0, 300000, 600000].map((o, i) => ({ key: `${F}/p0${i}`, etag: 'abcdefgh' + i, data: all.subarray(o, Math.min(o + 300000, all.length)) })); parts.forEach((p) => (p.size = p.data.length));
const env = { DL_TOKEN: 'T', BUCKET: { list: async ({ prefix }) => ({ objects: parts.filter((p) => p.key.startsWith(prefix)).reverse() }), get: async (k, { range }) => ({ body: new Blob([parts.find((p) => p.key === k).data.subarray(range.offset, range.offset + range.length)]).stream() }) } };
const go = (p, h = {}, method = 'GET') => w.fetch(new Request('https://x' + p, { headers: h, method }), env, { waitUntil() { } }), body = async (r) => Buffer.from(await r.arrayBuffer());
let r = await go('/T/a.exe'); assert.equal(r.status, 200); assert.equal(r.headers.get('Content-Length'), '700000'); assert.ok(all.equals(await body(r)));
for (const [a, b] of [[0, 0], [299999, 300000], [100, 650000], [600000, 699999]]) { r = await go('/T/a.exe', { Range: `bytes=${a}-${b}` }); assert.equal(r.status, 206); assert.ok(all.subarray(a, b + 1).equals(await body(r))); }
r = await go('/T/a.exe', { Range: 'bytes=-10' }); assert.ok(all.subarray(-10).equals(await body(r)));
assert.equal((await go('/T/a.exe', { Range: 'bytes=700000-' })).status, 416);
for (const p of ['/X/a.exe', '/T/b.exe', '/T/', '/', '/T/a.exe/p00']) assert.equal((await go(p)).status, 404);
assert.equal((await go('/T/a.exe', {}, 'HEAD')).headers.get('Content-Length'), '700000'); assert.equal((await go('/T/a.exe', {}, 'PUT')).status, 404); console.log('全部通過');
