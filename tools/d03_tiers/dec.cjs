// 46.55：把 KTX2 的某幾層解成 RGBA 原始檔（<輸出>/<檔名>_L<層>.rgba），給 Python 工具用
// 用法：node dec.cjs <輸出資料夾> <層,層,...> <檔案> [...]
const fs = require('fs'), path = require('path'); const dec = require('./ktx2_decode.cjs');
const [out, lv, ...files] = process.argv.slice(2);
dec.init().then(() => {
  for (const f of files) {
    const b = fs.readFileSync(f), base = path.basename(f, '.ktx2');
    for (const l of lv.split(',').map(Number)) {
      const o = path.join(out, `${base}_L${l}.rgba`); if (fs.existsSync(o)) continue;
      const r = dec.decode(b, l); fs.writeFileSync(o, r.data);
    }
  }
});
