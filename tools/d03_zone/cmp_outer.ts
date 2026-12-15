// ⑦階段 b：檢查 d03_outer.bin 第 2 版（離線修正）＝第 1 版在遊戲裡讀檔後修正的結果（逐格比，應該 0 格不同）。
// 用法：同 bake_outer.ts 打包，node <暫存>/cmp.cjs <第 1 版> <第 2 版>
declare const process: any; declare const require: any;
import { loadD03Outer, OUTER, OUTER_N, OUTER_BAKED } from '../../src/world/d03Outer';
const fs = require('fs'), zlib = require('zlib');
(async () => {
  await loadD03Outer(new Uint8Array(fs.readFileSync(process.argv[2])));
  if (OUTER_BAKED.v !== 1) { console.error('第一個檔要是第 1 版'); process.exit(1); }
  const b = zlib.gunzipSync(fs.readFileSync(process.argv[3])); const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  const h = new Int32Array(ab, 0, 2), n = h[1], ij = new Int32Array(ab, 8, n * 2); let o = 8 + n * 8, diff = 0, tot = 0;
  if (h[0] !== 0x324f5a41 || n !== OUTER.keys.length) { console.error('第 2 版檔頭或塊數不符'); process.exit(1); }
  for (let k = 0; k < n; k++) { const d = new Int16Array(ab, o, OUTER_N * OUTER_N); o += OUTER_N * OUTER_N * 2;
    const r = OUTER.sb.get(ij[k * 2 + 1] * 9 + ij[k * 2]); if (!r) { diff += d.length; continue; }
    for (let q = 0; q < d.length; q++) { tot++; if (d[q] !== r[q]) diff++; } }
  console.log(`外圈高度：${n} 塊、${tot} 格點，第 1 版讀檔修正後 vs 第 2 版 不同 ${diff} 格`);
  process.exit(diff ? 1 : 0);
})();
