// 打包 export-controls.ts（或第二個參數指定的那支）再執行（要先裝好 three、esbuild）。素材檔不在 repo 裡、也用不到，一律換成空的
import { build } from 'esbuild';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'azr-ue-')), out = path.join(dir, 'x.cjs');
await build({
  entryPoints: [path.resolve(`tools/ue/${process.argv[3] || 'export-controls'}.ts`)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'error', loader: { '.json': 'json' },
  plugins: [{ name: 'stub-assets', setup(b) { b.onResolve({ filter: /assets\/.*\.(json|bin|png|webp|jpg|glb|ktx2|mp3)$/ }, (a) => ({ path: a.path, namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => a.path.endsWith('.json') ? { contents: '{}', loader: 'json' } : { contents: '', loader: 'binary' }); } }],
});
execFileSync(process.execPath, [out, process.argv[2]], { stdio: 'inherit' });
fs.rmSync(dir, { recursive: true, force: true });
