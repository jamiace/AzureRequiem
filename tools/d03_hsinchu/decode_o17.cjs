// 46.40：外圈 z17 航照（assets_local/photo17o/q_*.ktx2）解碼成 RGBA（mip 第 3 層，256²＝16 m 一像素）→ <out>/<name>.rgba（色彩對齊用）
// 用法：node decode_o17.cjs <photo17o 資料夾> <輸出資料夾> q_m23_19 [...]
const fs = require('fs'), path = require('path');
const B = path.join(__dirname, '..', '..', 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis');
const [dir, out, ...names] = process.argv.slice(2);
const os = require('os'), tmp = path.join(os.tmpdir(), 'azr_basis_' + process.pid + '.cjs');
fs.copyFileSync(path.join(B, 'basis_transcoder.js'), tmp);
const BASIS = require(tmp); fs.unlinkSync(tmp);
BASIS({ wasmBinary: fs.readFileSync(path.join(B, 'basis_transcoder.wasm')) }).then((M) => {
  M.initializeBasis();
  for (const n of names) {
    const f = new M.KTX2File(new Uint8Array(fs.readFileSync(path.join(dir, n + '.ktx2'))));
    if (!f.isValid() || !f.startTranscoding()) { console.log(n, 'bad'); continue; }
    const lv = Math.min(+(process.env.LV || 3), f.getLevels() - 1), info = f.getImageLevelInfo(lv, 0, 0), fmt = 13;
    const dst = new Uint8Array(f.getImageTranscodedSizeInBytes(lv, 0, 0, fmt));
    const ok = f.transcodeImage(dst, lv, 0, 0, fmt, 0, -1, -1);
    fs.writeFileSync(path.join(out, n + '.rgba'), dst); console.log(n, ok, info.origWidth, info.origHeight);
    f.close(); f.delete();
  }
});
