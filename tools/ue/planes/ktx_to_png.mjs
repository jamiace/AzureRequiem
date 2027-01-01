// 上線的 glb 貼圖是 KTX2（UASTC），Python 讀不了：用 three 附的 basis 解碼器轉成 PNG，放在 glb 旁邊（<機種>_<第幾張圖>.png），make_planes.py 有這個檔就用它，不用那張很小的備用圖
//   node tools/ue/planes/ktx_to_png.mjs <放 glb 的資料夾> f22 f35
import fs from 'fs'; import zlib from 'zlib'; import { createRequire } from 'module';
const req = createRequire(import.meta.url), dir = req.resolve('three/examples/jsm/libs/basis/basis_transcoder.js').replace(/[^/\\]+$/, '');
const box = { exports: {} }; new Function('module', 'exports', 'require', '__dirname', fs.readFileSync(dir + 'basis_transcoder.js', 'utf8') + '\nmodule.exports = BASIS;')(box, box.exports, req, dir);
const B = await box.exports({ wasmBinary: fs.readFileSync(dir + 'basis_transcoder.wasm') }); B.initializeBasis();
const crc = (b) => zlib.crc32(b) >>> 0, chunk = (t, d) => { const h = Buffer.alloc(4), e = Buffer.alloc(4), q = Buffer.concat([Buffer.from(t), d]); h.writeUInt32BE(d.length); e.writeUInt32BE(crc(q)); return Buffer.concat([h, q, e]); };
function png(w, h, rgba) { const r = Buffer.alloc(h * (w * 4 + 1)); for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(r, y * (w * 4 + 1) + 1); const H = Buffer.alloc(13); H.writeUInt32BE(w, 0); H.writeUInt32BE(h, 4); H[8] = 8; H[9] = 6; return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', H), chunk('IDAT', zlib.deflateSync(r)), chunk('IEND', Buffer.alloc(0))]); }
const [D, ...keys] = process.argv.slice(2);
for (const k of keys) {
  const b = fs.readFileSync(`${D}/${k}.glb`), n = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + n)), bb = b.subarray(28 + n);
  j.images.forEach((im, i) => {
    if (im.mimeType !== 'image/ktx2') return; const v = j.bufferViews[im.bufferView], f = new B.KTX2File(new Uint8Array(bb.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength)));
    if (!f.isValid() || !f.startTranscoding()) throw new Error(`${k} 第 ${i} 張讀不了`); const w = f.getWidth(), h = f.getHeight(), o = new Uint8Array(f.getImageTranscodedSizeInBytes(0, 0, 0, 13)); if (!f.transcodeImage(o, 0, 0, 0, 13, 0, -1, -1)) throw new Error(`${k} 第 ${i} 張解不開`);      // 13＝RGBA32
    fs.writeFileSync(`${D}/${k}_${i}.png`, png(w, h, o)); console.log(k, i, w, h); f.close(); f.delete();
  });
}
