// UE 移植用：把一個 TypeScript 入口（含整個遊戲邏輯）打包成單一 Node 程式再執行。
//   assets/ 底下的檔案（雲端的原始碼 checkout 沒有）一律換成替身：
//     .json → {}；.bin → 決定性的合成位元組（見 synthBin，C++ 的比對程式讀同一份）；其他（圖片、音效、模型）→ ""
//   用法：node tools/ue/run-ts.mjs <入口.ts> [參數…]（在 repo 根目錄執行）
//   AZR_ROUND_MATH=1：sin、exp、pow… 的結果收到單精度。V8 和 C++ 標準程式庫的最後一位不同，整場空戰會越差越多；
//     兩邊都收到單精度就逐位元相同（C++ 那邊是 round_math.cpp 加連結參數 --wrap），剩下的差異就一定是移植寫錯
import { build } from 'esbuild';
import { execFileSync } from 'child_process';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';

const entry = process.argv[2];
if (!entry) { console.error('用法：node tools/ue/run-ts.mjs <入口.ts> [參數…]'); process.exit(1); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'azr-ue-'));
const out = path.join(tmp, 'entry.cjs');
const roundMath = `(() => { const f = Math.fround;
for (const k of ['sin','cos','tan','asin','acos','atan','atan2','exp','log','tanh','sinh','cosh','cbrt','log2','log10']) { const g = Math[k]; Math[k] = (a, b) => f(g(a, b)); }
const p = Math.pow; Math.pow = (a, b) => b === 2 ? a * a : b === 0.5 ? Math.sqrt(a) : f(p(a, b)); })();`;
const round = process.env.AZR_ROUND_MATH ? { banner: { js: roundMath }, supported: { 'exponent-operator': false } } : {};
const synth = fs.readFileSync(path.resolve('tools/ue/synthBin.js'), 'utf8');
try {
await build({
  entryPoints: [path.resolve(entry)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'warning',
  loader: { '.json': 'json' }, ...round,
  plugins: [{
    name: 'stub-assets', setup(b) {
      b.onResolve({ filter: /assets\// }, (a) => ({ path: path.basename(a.path), namespace: 'azr-stub' }));
      b.onLoad({ filter: /.*/, namespace: 'azr-stub' }, (a) => {
        const real = process.env.AZR_ASSETS && path.join(process.env.AZR_ASSETS, a.path);      // 有真的素材就用真的（匯出飛機模型：export-planes.ts）
        if (real && fs.existsSync(real)) return a.path.endsWith('.json') ? { contents: fs.readFileSync(real, 'utf8'), loader: 'json' } : { contents: `import fs from 'fs'; export default new Uint8Array(fs.readFileSync(${JSON.stringify(real)}));`, loader: 'js', resolveDir: process.cwd() };
        if (a.path.endsWith('.json')) return { contents: '{}', loader: 'json' };
        if (a.path.endsWith('.bin')) return { contents: synth + `\nexport default synthBin(${JSON.stringify(a.path)});`, loader: 'js' };
        return { contents: 'export default "";', loader: 'js' };
      });
    },
  }],
});
execFileSync(process.execPath, [out, ...process.argv.slice(3)], { stdio: 'inherit', env: { ...process.env, AZR_REPO: process.cwd() } });
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
