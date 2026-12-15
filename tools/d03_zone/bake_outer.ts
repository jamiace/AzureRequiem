// ⑦階段 b：外圈 72 m 高度的讀檔後修正（去尖刺、機場／水庫整平、海岸挖填、內陸水下壓、港區整平、主要道路壓地形）改成離線做一次。
//   跑遊戲自己的讀檔程式（src/world/d03Outer.ts，同一份程式碼），把修正後的高度寫成 d03_outer.bin 第 2 版（檔頭 'AZO2'；格式同第 1 版）。
//   遊戲讀到第 2 版就跳過那些修正（結果逐格相同，用 tools/d03_zone/cmp_outer.ts 檢查）。
// 輸入必須是第 1 版（未修正）：outer_pack.py 的輸出，或主工作 source/assets 裡還沒換掉的那一份（assets/ 不進 git）
//   輸出放回 assets/terrain/lazy/d03_outer.bin；第 1 版請另存（之後資料改了要重跑）。
//   機場、水庫、海岸、內陸水、港區、主要道路縱斷面的資料改了就要重跑。
// 用法：npx esbuild tools/d03_zone/bake_outer.ts --bundle --platform=node --outfile=<暫存>/bake.cjs --loader:.bin=binary --loader:.png=dataurl --loader:.ktx2=file && node <暫存>/bake.cjs <第 1 版輸入檔> <輸出檔>
declare const process: any; declare const require: any;
import { loadD03Outer, OUTER, OUTER_N, OUTER_BAKED } from '../../src/world/d03Outer';
const fs = require('fs'), zlib = require('zlib');
(async () => {
  const t0 = Date.now();
  await loadD03Outer(new Uint8Array(fs.readFileSync(process.argv[2])));
  if (!OUTER.ready) { console.error('外圈讀取失敗'); process.exit(1); }
  if (OUTER_BAKED.v === 2) { console.error('輸入已經是第 2 版（已修正）：請用第 1 版的原始檔'); process.exit(1); }
  const keys = OUTER.keys.slice(), n = keys.length;
  const head = new Int32Array(2 + n * 2); head[0] = 0x324f5a41; head[1] = n;
  keys.forEach((k, m) => { head[2 + m * 2] = k % 9; head[3 + m * 2] = Math.floor(k / 9); });
  const parts: Uint8Array[] = [new Uint8Array(head.buffer)];
  for (const k of keys) { const d = OUTER.sb.get(k)!; parts.push(new Uint8Array(d.buffer, d.byteOffset, OUTER_N * OUTER_N * 2)); }
  const raw = Buffer.concat(parts.map((p) => Buffer.from(p)));
  const gz = zlib.gzipSync(raw, { level: 9 });
  fs.writeFileSync(process.argv[3], gz);
  console.log(`寫出 ${process.argv[3]}：${n} 塊、${(gz.length / 1e6).toFixed(2)} MB（gzip）；去尖刺 ${OUTER.spikes} 點；${Date.now() - t0} ms`);
})();
