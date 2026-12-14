import { encodeToKTX2 } from 'ktx2-encoder';
import sharp from 'sharp';
import fs from 'fs';
const [inp, out, q] = process.argv.slice(2);
const t = Date.now();
const buf = await encodeToKTX2(new Uint8Array(fs.readFileSync(inp)), {
  isUASTC: false, qualityLevel: +(q || 160), compressionLevel: 2, generateMipmap: true, isPerceptual: true, isKTX2File: true,
  imageDecoder: async (b) => { const { data, info } = await sharp(Buffer.from(b)).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { width: info.width, height: info.height, data: new Uint8Array(data) }; },
});
fs.writeFileSync(out, buf); console.log('ktx2', out, buf.length, (Date.now() - t) / 1000 + 's');
