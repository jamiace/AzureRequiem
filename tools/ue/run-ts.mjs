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
// AZR_S3=1（第三關的比對，export-s3.ts）：真的地形、建築不進 repo，換成用算式做的山坡、合成的城市和匯出好的單位表。遊戲規則的程式一行都不改
const S3 = { 'terrain.ts': (s) => s.replaceAll('visualHeight(terrainHeightSigned(x, z))', 's3Height(x, z)') + `
function s3Height(x, z) { return (globalThis as any).__s3Height(x, z); }`,
  'd03Geo.ts': (s) => s.replace('export function d03Struct(): D03Struct {', 'export function d03Struct(): D03Struct {\n  return (globalThis as any).__s3Struct();'),
  'Buildings.ts': (s) => s + '\nexport const s3Index = () => ({ S: index().S, skip: TUN_SKIP });',
  'D03.ts': (s) => {
    const rows = JSON.parse('[' + [...fs.readFileSync('ue/Source/AzureRequiem/Sim/AzrD03Data.generated.h', 'utf8').matchAll(/^    \{ ("(?:ship|aagun|sam)".*) \},$/gm)].map((m) => '[' + m[1] + ']').join(',') + ']');
    if (rows.length < 200) throw new Error('讀不到 AzrD03Data.generated.h 的單位表');
    return s.replace('export function d03Ground(startIndex: number): GroundUnit[] {', `export function d03Ground(startIndex: number): GroundUnit[] {
  return (${JSON.stringify(rows)} as any[]).map(([kind, cs, x, , z, yaw, city, r, a, dir], i) => {
    const g = new GroundUnit(kind, 'ally', startIndex + i); g.callsign = cs; if (city) (g as any).cityDef = true;
    if (dir) g.path = { cx: x, cz: z, r, a, dir }; else { g.state.pos.set(x, topHeight(x, z) + (kind === 'sam' ? 3 : 2.5), z); g.yaw = yaw; }
    return g;
  });`);
  } };
const s3Plugin = { name: 's3', setup(b) {
  b.onLoad({ filter: /[\\/]src[\\/](world[\\/](terrain|d03Geo)|render[\\/]Buildings|game[\\/]D03)\.ts$/ }, (a) => {
    const s = fs.readFileSync(a.path, 'utf8'), o = S3[path.basename(a.path)](s); if (o === s) throw new Error('換不掉 ' + a.path);
    return { contents: o, loader: 'ts', resolveDir: path.dirname(a.path) };
  });
} };
await build({
  entryPoints: [path.resolve(entry)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'warning',
  loader: { '.json': 'json' }, ...round,
  plugins: [...(process.env.AZR_S3 ? [s3Plugin] : []), {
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
