// 46.57：PNG／JPG → KTX2（ETC1S，含 mipmap），同 tools/d03_arena/ktx2_enc.mjs 的設定。可一次處理一份清單（每行：輸入<TAB>輸出<TAB>品質）。
// 用法：ENC=<有 ktx2-encoder、sharp 的資料夾> node enc.mjs <清單>
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module'; import { pathToFileURL } from 'url';
const req = createRequire(path.join(process.env.ENC, 'x.js'));
const { encodeToKTX2 } = await import(pathToFileURL(path.join(process.env.ENC, 'node_modules/ktx2-encoder/dist/node/index.js')).href);
const sharp = req('sharp');
const lines = fs.readFileSync(process.argv[2], 'utf8').split(/\r?\n/).filter((l) => l.trim());
for (const l of lines) {
  const [inp, out, q] = l.split('\t');
  const buf = await encodeToKTX2(new Uint8Array(fs.readFileSync(inp)), {
    isUASTC: false, qualityLevel: +(q || 160), compressionLevel: 2, generateMipmap: true, isPerceptual: true, isKTX2File: true,
    imageDecoder: async (b) => { const { data, info } = await sharp(Buffer.from(b)).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { width: info.width, height: info.height, data: new Uint8Array(data) }; },
  });
  fs.writeFileSync(out, buf); console.log('ktx2', out, buf.length);
}
