// 46.88：檢查 .tmp/patched 的 KTX2 和原檔（D:/GitHub/AzureRequiem/<rel>，只讀）檔頭一致、每層都能解碼。
// 比：vkFormat、typeSize、寬高深、layers、faces、levels、supercompression、DFD（色彩模型、primaries、transfer、flags、整段位元組）、KVD 鍵、
//     Basis 轉碼器回報的 isETC1S／isUASTC／hasAlpha、每層尺寸；並把每層實際轉碼一次。
// 用法：node verify.cjs <manifest.json> <原檔根目錄> <patched 根目錄>　→ 印出不一致清單，並寫 <patched>/verify.json
const fs = require('fs'), path = require('path');
const { parse } = require('../d03_tiers/ktx2_info.cjs');
const dec = require('../d03_tiers/ktx2_decode.cjs');
const [manP, root, out] = process.argv.slice(2);
function hdr(b) {
  const h = parse(b), dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  h.typeSize = dv.getUint32(16, true); h.depth = dv.getUint32(28, true);
  const d = h.dfdO + 4; // dfdTotalSize 之後是第一個 block
  h.dfd = { model: b[d + 8], primaries: b[d + 9], transfer: b[d + 10], flags: b[d + 11], bytes: b.subarray(h.dfdO, h.dfdO + h.dfdL).toString('hex') };
  const kv = {}; let o = h.kvdO; const e = h.kvdO + h.kvdL;
  while (o + 4 <= e) { const n = dv.getUint32(o, true), s = b.subarray(o + 4, o + 4 + n), z = s.indexOf(0);
    kv[s.subarray(0, z).toString()] = s.subarray(z + 1).toString('latin1').replace(/\0+$/, ''); o += 4 + ((n + 3) & ~3); }
  h.kv = kv; return h;
}
function basisInfo(b, M) {
  const f = new M.KTX2File(new Uint8Array(b));
  try {
    if (!f.isValid() || !f.startTranscoding()) return { bad: true };
    const r = { etc1s: f.isETC1S(), uastc: f.isUASTC(), alpha: f.getHasAlpha(), levels: f.getLevels(), sizes: [] };
    for (let l = 0; l < r.levels; l++) { const i = f.getImageLevelInfo(l, 0, 0); r.sizes.push(i.origWidth + 'x' + i.origHeight); }
    return r;
  } finally { f.close(); f.delete(); }
}
dec.init().then((M) => {
  const man = JSON.parse(fs.readFileSync(manP, 'utf8')), res = [];
  let bad = 0, total = 0;
  for (const e of man.files) {
    const r = { rel: e.rel, issues: [] }; res.push(r);
    const pn = path.join(out, e.rel), po = path.join(root, e.rel);
    if (!fs.existsSync(pn)) { r.issues.push('missing output'); bad++; continue; }
    if (!fs.existsSync(po)) { r.issues.push('missing original'); bad++; continue; }
    const bn = fs.readFileSync(pn), bo = fs.readFileSync(po); total += bn.length;
    const a = hdr(bo), c = hdr(bn);
    for (const k of ['vk', 'typeSize', 'w', 'h', 'depth', 'layers', 'faces', 'levels', 'sc']) if (a[k] !== c[k]) r.issues.push(`${k} ${a[k]}→${c[k]}`);
    for (const k of ['model', 'primaries', 'transfer', 'flags']) if (a.dfd[k] !== c.dfd[k]) r.issues.push(`dfd.${k} ${a.dfd[k]}→${c.dfd[k]}`);
    if (a.dfd.bytes !== c.dfd.bytes) r.issues.push('dfd bytes differ');
    const ka = Object.keys(a.kv).sort().join(','), kc = Object.keys(c.kv).sort().join(',');
    if (ka !== kc) r.issues.push(`kvd keys [${ka}]→[${kc}]`);
    const ia = basisInfo(bo, M), ic = basisInfo(bn, M);
    if (ic.bad) r.issues.push('new file not transcodable');
    else {
      for (const k of ['etc1s', 'uastc', 'alpha', 'levels']) if (ia[k] !== ic[k]) r.issues.push(`basis.${k} ${ia[k]}→${ic[k]}`);
      if (ia.sizes.join() !== ic.sizes.join()) r.issues.push('mip sizes differ');
      for (let l = 0; l < ic.levels; l++) try { dec.decode(bn, l); } catch (x) { r.issues.push(`decode L${l} failed`); }
    }
    r.fmt = `${ic.etc1s ? 'ETC1S' : ic.uastc ? 'UASTC' : '?'} ${c.w}x${c.h} L${c.levels} sc${c.sc} vk${c.vk} alpha${ic.alpha} dfdflags${c.dfd.flags} tf${c.dfd.transfer}`;
    r.old = bo.length; r.new = bn.length;
    if (r.issues.length) bad++;
  }
  fs.writeFileSync(path.join(out, 'verify.json'), JSON.stringify({ checked: res.length, mismatched: bad, total_new_bytes: total, files: res }, null, 1));
  const fm = {}; for (const r of res) if (r.fmt) fm[r.fmt] = (fm[r.fmt] || 0) + 1;
  console.log('checked', res.length, 'mismatched', bad, 'total_new_bytes', total);
  console.log('formats', JSON.stringify(fm, null, 1));
  for (const r of res) if (r.issues.length) console.log('MISMATCH', r.rel, r.issues.join('; '));
});
