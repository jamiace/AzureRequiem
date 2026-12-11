// 46.57：用 three 附的 Basis 轉碼器把 KTX2 某一層解成 RGBA（給工具用：組遠景層、檢查色差）
const fs = require('fs'), path = require('path'), os = require('os');
const B = path.join(__dirname, '..', '..', 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis');
let M = null;
async function init() {
  if (M) return M;
  const tmp = path.join(os.tmpdir(), 'azr_basis_' + process.pid + '.cjs');
  fs.copyFileSync(path.join(B, 'basis_transcoder.js'), tmp);
  const BASIS = require(tmp); fs.unlinkSync(tmp);
  M = await BASIS({ wasmBinary: fs.readFileSync(path.join(B, 'basis_transcoder.wasm')) });
  M.initializeBasis();
  return M;
}
/** 回傳 { w, h, data: RGBA Uint8Array }；level 超過時取最小那層 */
function decode(buf, level) {
  const f = new M.KTX2File(new Uint8Array(buf));
  try {
    if (!f.isValid() || !f.startTranscoding()) throw new Error('bad ktx2');
    const lv = Math.min(level, f.getLevels() - 1), info = f.getImageLevelInfo(lv, 0, 0);
    const dst = new Uint8Array(f.getImageTranscodedSizeInBytes(lv, 0, 0, 13));
    if (!f.transcodeImage(dst, lv, 0, 0, 13, 0, -1, -1)) throw new Error('transcode');
    return { w: info.origWidth, h: info.origHeight, levels: f.getLevels(), data: dst };
  } finally { f.close(); f.delete(); }
}
module.exports = { init, decode };
