// 打包 export-flight.ts 再執行（assets/models/models.json 不在 repo 裡，只影響特效錨點，這裡換成空物件）
import { build } from 'esbuild';
import { execFileSync } from 'child_process';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'azr-ue-')), 'export-flight.cjs');
await build({
  entryPoints: [path.resolve('tools/ue/export-flight.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'warning',
  loader: { '.json': 'json' },
  plugins: [{ name: 'stub-models', setup(b) { b.onResolve({ filter: /assets\/models\/models\.json$/ }, () => ({ path: 'models', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: '{}', loader: 'json' })); } }],
});
execFileSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: 'inherit' });
fs.rmSync(path.dirname(out), { recursive: true, force: true });
