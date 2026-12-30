// 第三關匯出：把 R2 上的貼圖換成 Unreal 編輯器讀得進去的檔。用法：
//   node tools/ue/stage3/textures.mjs sdf <coast_sdf.png> <輸出.r8>            岸線距離圖（R：128＋公尺）
//   node tools/ue/stage3/textures.mjs photo <航照 .ktx2 資料夾> <輸出資料夾> [名稱…]   航照（Basis）→ PNG；2 m 的 r_* 只有一半解析度有資料，存成 1024
import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
const [mode, src, out, ...names] = process.argv.slice(2);
if (mode === 'sdf') {
  const { data } = await sharp(src, { limitInputPixels: false }).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  fs.writeFileSync(out, data);
} else {
  fs.mkdirSync(out, { recursive: true });
  const L = path.resolve('node_modules/three/examples/jsm/libs/basis/basis_transcoder');      // 舊式腳本，套件標成 module，不能直接 import
  const BASIS = new Function('__filename', '__dirname', 'require', 'process', fs.readFileSync(L + '.js', 'utf8') + '\nreturn BASIS;')(L + '.js', path.dirname(L), () => ({}), undefined);
  const B = await BASIS({ wasmBinary: fs.readFileSync(L + '.wasm') });
  B.initializeBasis();
  let n = 0, t0 = Date.now(); const jobs = [];
  for (const f of fs.readdirSync(src).filter((f) => f.endsWith('.ktx2') && (!names.length || names.includes(f.slice(0, -5))))) {
    const o = path.join(out, f.replace('.ktx2', '.png')); if (fs.existsSync(o)) continue;
    const k = new B.KTX2File(new Uint8Array(fs.readFileSync(path.join(src, f))));
    if (!k.isValid() || !k.startTranscoding()) throw new Error('讀不了 ' + f);
    const lv = f.startsWith('r_') && k.getWidth() === 2048 ? 1 : 0, w = k.getWidth() >> lv, h = k.getHeight() >> lv, d = new Uint8Array(k.getImageTranscodedSizeInBytes(lv, 0, 0, 13));
    if (!k.transcodeImage(d, lv, 0, 0, 13, 0, -1, -1)) throw new Error('解不開 ' + f);
    if (n < 2) console.log(f, k.getWidth(), k.isETC1S() ? 'ETC1S' : 'UASTC', k.getLevels(), '層');
    k.close(); k.delete(); n++;
    jobs.push(sharp(Buffer.from(d.buffer), { raw: { width: w, height: h, channels: 4 } }).removeAlpha().png({ compressionLevel: 1 }).toFile(o)); if (jobs.length >= 4) await Promise.all(jobs.splice(0));
  }
  await Promise.all(jobs); console.log(n + ' 張', ((Date.now() - t0) / 1000).toFixed(1) + ' 秒');
}
