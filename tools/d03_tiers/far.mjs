// 46.57：遠景層（4 m）：每 16,128 遊戲 m（4×4 個 z17 格）一張 2048²（遊戲 8 m 一像素＝真實 4 m，四邊各 16 像素重疊）。
//   來源是現有 z17 的 mip 2（512²，同樣 8 m 一像素，像素格線剛好對齊，不用重新取樣），組好後壓 KTX2（ETC1S）。
//   山區、農地（4 m 級）近看也用這一層。
// 用法：ENC=<有 ktx2-encoder、sharp 的 node_modules 上層資料夾> node far.mjs <輸出資料夾> <工作編號> <工作數> <z17 資料夾> [...]
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const req2 = createRequire(path.join(process.env.ENC, 'x.js'));
const { pathToFileURL } = await import('url');
const { encodeToKTX2 } = await import(pathToFileURL(path.join(process.env.ENC, 'node_modules/ktx2-encoder/dist/node/index.js')).href);
const sharp = req2('sharp');
const dec = require('./ktx2_decode.cjs');
const [out, wk, nw, ...dirs] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
await dec.init();
const CELL = 4032, FC = 16128, T = 2048, G = 16, PX = 8;
const files = new Map();      // "i_j" → 路徑
for (const d of dirs) for (const f of fs.readdirSync(d)) { const m = /^q_(m?\d+)_(m?\d+)\.ktx2$/.exec(f); if (m) { const k = m[1].replace('m', '-') + '_' + m[2].replace('m', '-'); if (!files.has(k)) files.set(k, path.join(d, f)); } }
const fl = (a, b) => Math.floor(a / b);
const far = new Set();
for (const k of files.keys()) { const [i, j] = k.split('_').map(Number); for (const di of [-1, 0, 1]) for (const dj of [-1, 0, 1]) { const F = fl(i * CELL + di * 200 + CELL / 2, FC), Gj = fl(j * CELL + dj * 200 + CELL / 2, FC); far.add(F + '_' + Gj); } }
const list = [...far].sort();
let n = 0;
for (let q = +wk; q < list.length; q += +nw) {
  const [F, Gj] = list[q].split('_').map(Number);
  const name = `f_${F}_${Gj}`.replace(/-/g, 'm');
  const dst = path.join(out, name + '.ktx2');
  if (fs.existsSync(dst)) continue;
  const img = new Uint8Array(T * T * 4); let got = 0;
  const cache = new Map();
  const cellImg = (i, j) => {
    const k = i + '_' + j; if (cache.has(k)) return cache.get(k);
    const p = files.get(k); let v = null;
    if (p) { const r = dec.decode(fs.readFileSync(p), 2); if (r.w === 512) v = r.data; }
    cache.set(k, v); return v;
  };
  for (let ky = 0; ky < T; ky++) {
    const z = F * 0 + Gj * FC - G * PX + (ky + 0.5) * PX, j = fl(z, CELL), my = 2016 * Gj - 504 * j + ky - 12;
    for (let kx = 0; kx < T; kx++) {
      const x = F * FC - G * PX + (kx + 0.5) * PX, i = fl(x, CELL), mx = 2016 * F - 504 * i + kx - 12;
      const c = cellImg(i, j); if (!c || mx < 0 || my < 0 || mx > 511 || my > 511) continue;
      const s = (my * 512 + mx) * 4, d = (ky * T + kx) * 4;
      img[d] = c[s]; img[d + 1] = c[s + 1]; img[d + 2] = c[s + 2]; img[d + 3] = 255;
      if (c[s] + c[s + 1] + c[s + 2] > 6) got++;
    }
  }
  if (got < T * T * 0.002) { console.log(name, 'empty'); continue; }
  for (let p = 0; p < T * T; p++) img[p * 4 + 3] = 255;
  const png = await sharp(Buffer.from(img), { raw: { width: T, height: T, channels: 4 } }).removeAlpha().png({ compressionLevel: 1 }).toBuffer();
  const buf = await encodeToKTX2(new Uint8Array(png), {
    isUASTC: false, qualityLevel: 160, compressionLevel: 2, generateMipmap: true, isPerceptual: true, isKTX2File: true,
    imageDecoder: async (b) => { const { data, info } = await sharp(Buffer.from(b)).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { width: info.width, height: info.height, data: new Uint8Array(data) }; },
  });
  fs.writeFileSync(dst, buf); n++;
  console.log(name, (got / T / T).toFixed(3), buf.length);
}
console.log('done', n);
