// node worker/azr-dl/test.mjs：不連網，假的 bucket，核對密碼、下載頁、安裝程式檔尾、分片
import assert from 'node:assert/strict'; import { createHash } from 'node:crypto'; import { gzipSync } from 'node:zlib';
const { default: w } = await import('./src/index.js');
const sha = (b) => createHash('sha256').update(b).digest('hex'), store = new Map(), wrap = (d) => d && { size: d.length, httpEtag: '"e"', body: new Blob([d]).stream(), arrayBuffer: async () => new Uint8Array(d).buffer, text: async () => Buffer.from(d).toString() };
const env = { DL_TOKEN: 'T', BUCKET: { get: async (k) => wrap(store.get(k)) || null, head: async (k) => (store.has(k) ? { size: store.get(k).length, httpEtag: '"e"' } : null) } };
const go = (p, method = 'GET', headers = {}, body) => w.fetch(new Request('https://x' + p, { method, headers, body, duplex: 'half' }), env), buf = async (r) => Buffer.from(await r.arrayBuffer());
let r = await go('/T/'); assert.equal(r.status, 200); assert.match(await r.text(), /新的安裝版製作中/);
r = await go('/T/AzureRequiem_SkyJet_Setup_0.50.0.exe'); assert.equal(r.status, 404); assert.match(await r.text(), /新的安裝版製作中/);
const exe = Buffer.from('MZ' + 'x'.repeat(5000)), h = sha(exe), key = `ue/parts/${h.slice(0, 32)}.bin`, man = Buffer.from(JSON.stringify({ version: '1.2.0', download: 2e9, bytes: 3e9, setup: { url: `parts/${h.slice(0, 32)}.bin`, sha256: h, gz: false } }));
assert.equal((await go(`/T/${key}`, 'PUT', {}, exe)).status, 404); store.set(key, exe); store.set('ue/manifest.json', man); store.set('cloud_shape13/D.u8.gz', exe);
r = await go('/T/'); assert.match(await r.text(), /1\.2\.0[\s\S]*2\.0 GB[\s\S]*3\.0 GB/);
r = await go('/T/AzureRequiem-Setup.exe'); const d = await buf(r); assert.equal(+r.headers.get('Content-Length'), d.length); assert.ok(d.subarray(0, exe.length).equals(exe)); assert.equal(d.subarray(-8).toString(), 'AZRURL01');
const n = d.readUInt32LE(d.length - 12); assert.equal(d.subarray(d.length - 12 - n, d.length - 12).toString(), 'https://x/T/ue/manifest.json');
// 分片壓縮過（正式的就是這樣）：送出去的要是解開的 exe；內容和清單不同就不送
const z = gzipSync(exe), zk = `parts/${sha(z).slice(0, 32)}.bin`, m2 = (x) => Buffer.from(JSON.stringify({ ...JSON.parse(man), setup: { url: zk, sha256: x, gz: true } })); store.set('ue/' + zk, z); store.set('ue/manifest.json', m2(h)); assert.ok((await buf(await go('/T/AzureRequiem-Setup.exe'))).equals(d)); store.set('ue/manifest.json', m2(sha('x'))); assert.equal((await go('/T/AzureRequiem-Setup.exe')).status, 500); store.set('ue/manifest.json', man);
assert.ok((await buf(await go(`/T/${key}`))).equals(exe)); assert.ok((await buf(await go('/T/ue/manifest.json'))).equals(man)); assert.equal((await go(`/T/${key}`, 'HEAD')).headers.get('Content-Length'), String(exe.length));
for (const p of ['/', '/X/', `/X/${key}`, '/X/ue/manifest.json', '/T/cloud_shape13/D.u8.gz', '/T/ue/../cloud_shape13/D.u8.gz', '/T/ue/parts/', `/T/ue/parts/${'0'.repeat(32)}.bin`]) assert.equal((await go(p)).status, 404, p);
assert.equal((await go('/V/')).status, 404); env.UE_TOKEN = 'V'; assert.equal((await go('/V/')).status, 200); assert.equal((await go('/T/')).status, 200); assert.equal((await go('/W/')).status, 404); delete env.DL_TOKEN; assert.equal((await go('/undefined/')).status, 404);
console.log('全部通過');
