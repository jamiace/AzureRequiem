// 46.55：KTX2（BasisLZ／ETC1S）丟掉最大的 n 層 mipmap（無損：剩下各層的壓縮資料、共用碼本原樣保留）
//   2048² 的 z17 → 丟 1 層 = 1024²（真實約 2.2 m）、丟 2 層 = 512²（4 m）。顏色和原檔同一份資料，分級交界不會有色差。
// 用法：node ktx2_strip.cjs <n> <輸入.ktx2> <輸出.ktx2>　或　node ktx2_strip.cjs --list <清單>（每行 n、輸入、輸出，以 tab 分隔）
const fs = require('fs');
const { parse } = require('./ktx2_info.cjs');
function strip(b, n) {
  const h = parse(b);
  if (h.sc !== 1) throw new Error('只支援 BasisLZ');
  if (n <= 0) return Buffer.from(b);
  if (n >= h.levels) throw new Error('層數不足');
  const per = Math.max(1, h.layers) * h.faces, L = h.levels - n;
  const dfd = b.subarray(h.dfdO, h.dfdO + h.dfdL), kvd = b.subarray(h.kvdO, h.kvdO + h.kvdL);
  const sgd = b.subarray(h.sgdO, h.sgdO + h.sgdL);
  // SGD：endpointCount u16, selectorCount u16, endpointsByteLength, selectorsByteLength, tablesByteLength, extendedByteLength（u32），imageDescs[levels × per]（各 20 位元組），後面是碼本
  const nd = n * per * 20, sg = Buffer.concat([sgd.subarray(0, 20), sgd.subarray(20 + nd)]);
  const lv = h.lv.slice(n);
  let off = 80 + L * 24;
  const dfdO = off; off += dfd.length;
  const kvdO = kvd.length ? off : 0; off += kvd.length;
  off = (off + 7) & ~7; const sgdO = off; off += sg.length;
  // 層資料：照原檔由小到大排
  const order = lv.map((_, i) => i).sort((a, c) => lv[a].o - lv[c].o);
  const newO = new Array(L);
  for (const i of order) { newO[i] = off; off += lv[i].l; }
  const o = Buffer.alloc(off);
  b.copy(o, 0, 0, 48);
  o.writeUInt32LE(h.w >> n, 20); o.writeUInt32LE(Math.max(h.h >> n, h.h ? 1 : 0), 24); o.writeUInt32LE(L, 40);
  o.writeUInt32LE(dfdO, 48); o.writeUInt32LE(dfd.length, 52); o.writeUInt32LE(kvdO, 56); o.writeUInt32LE(kvd.length, 60);
  o.writeBigUInt64LE(BigInt(sgdO), 64); o.writeBigUInt64LE(BigInt(sg.length), 72);
  for (let i = 0; i < L; i++) { o.writeBigUInt64LE(BigInt(newO[i]), 80 + i * 24); o.writeBigUInt64LE(BigInt(lv[i].l), 88 + i * 24); o.writeBigUInt64LE(BigInt(lv[i].u), 96 + i * 24); }
  dfd.copy(o, dfdO); kvd.copy(o, kvdO); sg.copy(o, sgdO);
  for (let i = 0; i < L; i++) b.copy(o, newO[i], lv[i].o, lv[i].o + lv[i].l);
  return o;
}
module.exports = { strip };
if (require.main === module) {
  const a = process.argv.slice(2);
  if (a[0] === '--list') {      // 每行：n<TAB>輸入<TAB>輸出
    for (const l of fs.readFileSync(a[1], 'utf8').split(/\r?\n/)) { if (!l.trim()) continue; const [n, i, o] = l.split('\t'); fs.writeFileSync(o, strip(fs.readFileSync(i), +n)); }
  } else fs.writeFileSync(a[2], strip(fs.readFileSync(a[1]), +a[0]));
}
