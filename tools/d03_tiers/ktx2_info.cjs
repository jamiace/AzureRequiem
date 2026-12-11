// 46.55：KTX2（BasisLZ/ETC1S）檔頭、各層位元組、共用碼本大小
const fs = require('fs');
function parse(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u32 = (o) => dv.getUint32(o, true), u64 = (o) => Number(dv.getBigUint64(o, true));
  const h = { vk: u32(12), w: u32(20), h: u32(24), layers: u32(32), faces: u32(36), levels: u32(40), sc: u32(44),
    dfdO: u32(48), dfdL: u32(52), kvdO: u32(56), kvdL: u32(60), sgdO: u64(64), sgdL: u64(72), lv: [] };
  for (let i = 0; i < h.levels; i++) h.lv.push({ o: u64(80 + i * 24), l: u64(88 + i * 24), u: u64(96 + i * 24) });
  return h;
}
module.exports = { parse };
if (require.main === module) for (const f of process.argv.slice(2)) {
  const b = fs.readFileSync(f), h = parse(b);
  console.log(f, b.length, h.w, h.h, 'levels', h.levels, 'sc', h.sc, 'sgd', h.sgdL, 'kvd', h.kvdL, 'lv', h.lv.map((l) => l.l).join(','));
}
