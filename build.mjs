//   node build.mjs            → dist/index.html + dist/assets/（部署版）
//   node build.mjs --split    → dist/split/（既有部署腳本使用的路徑）
//   node build.mjs --single-file → dist/index.single.html（單檔版）
//   node build.mjs --serve    → 開發伺服器 http://localhost:8000
//   node build.mjs --test     → 打包無畫面模擬測試 dist/sim-test.cjs
import * as esbuild from 'esbuild';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
// 用 fileURLToPath 取得路徑：Windows（C:\…）與含空白的資料夾名稱都能正確處理
const root = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(root, 'dist');
fs.mkdirSync(out, { recursive: true });

// Three.js r170 的 3D／陣列繪製目標會把建立時指定的貼圖格式丟掉（一律變成 8 位元）。
// Takram 的大氣查表與雲的陰影圖都靠這兩種目標存浮點數值：變成 8 位元後數值被截斷，
// 天空在地平線出現粉紅色帶、雲沒有明暗、遠處的島被一層灰藍色蓋住。打包時把這個缺陷補上。
const threeTargetFix = {
  name: 'three-target-fix',
  setup(b) {
    b.onLoad({ filter: /[\\/]three[\\/]build[\\/]three\.(module|core)\.js$/ }, (a) => {
      let src = fs.readFileSync(a.path, 'utf8'), n = 0;
      if (src.includes('_setTextureOptions')) return { contents: src, loader: 'js' };      // 新版已修正
      src = src.replace(/this\.texture = new (Data3DTexture|DataArrayTexture)\( null, width, height, depth \);/g, (m) => {
        n++;
        return m + ' for ( const k of [ "type", "format", "internalFormat", "minFilter", "magFilter", "wrapS", "wrapT", "wrapR", "colorSpace", "generateMipmaps" ] ) if ( options[ k ] !== undefined ) this.texture[ k ] = options[ k ];';
      });
      if (n < 2) throw new Error('three-target-fix：找不到要修補的程式碼，請確認 three 的版本');
      return { contents: src, loader: 'js' };
    });
  },
};

// 鏡頭鑽進雲裡時，Takram 會照實際的濃度把整個畫面蓋成一片白。空戰需要在雲裡仍看得到一點東西：
// 把「離鏡頭很近」的那一段雲的濃度減半（0～250 公尺減半，到 900 公尺恢復原樣）。遠處的雲看起來完全不變。
const cloudNearFade = {
  name: 'cloud-near-fade',
  setup(b) {
    b.onLoad({ filter: /@takram[\\/]three-clouds[\\/]build[\\/]shared\.js$/ }, (a) => {
      let src = fs.readFileSync(a.path, 'utf8');
      const key = 'MediaSample media = sampleMedia(weather, position, uv, mipLevel, jitter, sampleCount);';
      if (src.split(key).length !== 2) throw new Error('cloud-near-fade：找不到要修補的程式碼，請確認 @takram/three-clouds 的版本');
      // 第 41 版：nearFadeCut（執行時由設定「鑽進雲裡時整個畫面變白」控制）
      //   鏡頭周圍 250 公尺內的雲，濃度乘上 (1 − nearFadeCut)，再往外漸漸恢復原樣。
      //   0 = 照實際濃度（進雲幾乎全白）；0.5 = 減半（預設）；1 = 完全不畫，只剩稍遠處的雲擋住視線
      src = src.replace(key, key + ' { float nearFade = mix(1.0 - nearFadeCut, 1.0, smoothstep(120.0, 450.0 + 200.0 * nearFadeCut, rayNearFar.x + rayDistance)); media.extinction *= nearFade; media.scattering *= nearFade; }');
      const at = src.lastIndexOf('uniform float cameraHeight;', src.indexOf(key));
      if (at < 0) throw new Error('cloud-near-fade：找不到 uniform 的宣告位置');
      src = src.slice(0, at) + 'uniform float nearFadeCut;\n' + src.slice(at);
      return { contents: src, loader: 'js' };
    });
  },
};

// 拆檔版：index.html 內嵌程式碼；預設音效包、貼圖與雲／地形資料都放在 assets/。
//   模型讀 models/*.glb（遊戲資料夾裡本來就有）、貼圖與雲／地形資料檔放在 assets/（檔名帶雜湊，更新時不會讀到舊的快取），
//   音樂 music/、語音 voice/voice_pack.bin、音效 sound/sound_pack.bin、頭像 head/ 照舊從遊戲資料夾讀。
//   需要用網頁伺服器開啟（local_server.bat 或 GitHub Pages）；直接雙擊 index.html（file://）讀不到外部檔案
const serve = args.includes('--serve');
const legacySplit = args.includes('--split');
const single = args.includes('--single-file') || (serve && !legacySplit);
if (single && legacySplit) throw new Error('--single-file 與 --split 請擇一');
const splitOut = legacySplit ? path.join(out, 'split') : out;
function writeDefaultSfxPack() {
  const dir = path.join(root, 'assets', 'sfx');
  const files = fs.readdirSync(dir).filter((name) => name.endsWith('.mp3')).sort();
  const audio = files.map((file) => fs.readFileSync(path.join(dir, file)));
  let offset = 0;
  const entries = files.map((file, i) => {
    const size = audio[i].length;
    const entry = [file, offset, size];
    offset += size;
    return entry;
  });
  const index = Buffer.from(JSON.stringify({ files: entries }));
  const header = Buffer.alloc(12);
  header.write('ARVOICE1');
  header.writeUInt32LE(index.length, 8);
  const pack = Buffer.concat([header, index, ...audio]);
  const hash = crypto.createHash('sha256').update(pack).digest('hex').slice(0, 12);
  const url = 'assets/default-sfx-' + hash + '.bin';
  fs.writeFileSync(path.join(splitOut, url), pack);
  return url;
}

const splitAssets = {
  name: 'split-assets',
  setup(b) {
    let defaultSfxPack;
    b.onLoad({ filter: /[\\/]assets[\\/]sfx[\\/][^\\/]+\.mp3$/ }, (a) => {
      defaultSfxPack ??= writeDefaultSfxPack();
      const source = 'pack:' + defaultSfxPack + '#' + path.basename(a.path);
      return { loader: 'js', contents: 'export default ' + JSON.stringify(source) + ';' };
    });
    b.onLoad({ filter: /\.(glb|bin)$/ }, (a) => {
      // 模型：不內嵌（null），執行時從 models/ 讀
      if (/[\\/]assets[\\/]models[\\/][^\\/]+\.glb$/.test(a.path)) return { loader: 'js', contents: 'export default null;' };
      // 雲的形狀、地形高度等資料檔：程式一啟動就要用（同步），用同步 XHR 從 assets/ 讀
      // 第 45.00 版（GC 最佳化，實測證據：取樣堆積剖析在選單就有 347 MB＋126 MB 存活在 esbuild 的 __copyProps）：
      //   原本輸出 CommonJS（module.exports = Uint8Array），被 import default 時 esbuild 用 __toESM 包一層，
      //   會把 Uint8Array 的每一個索引（地形 2.6M＋0.7M、雲 2M＋1M＋32K 個）各做成一個 getter 屬性——幾百萬個閉包與屬性名字串常駐記憶體，
      //   讓每一次完整 GC 的標記工作暴增（追蹤裡每格 60 多 ms 的 V8.GCIncrementalMarking）。改輸出 ES 模組（export default），不再被包
      //   （AZR_OLD_BIN=1 建置舊的寫法，只用來做前後對照測試）
      const buf = fs.readFileSync(a.path), h = crypto.createHash('md5').update(buf).digest('hex').slice(0, 8);
      const nm = 'assets/' + path.basename(a.path).replace(/\.(glb|bin)$/, '-' + h + '.$1');
      fs.mkdirSync(path.join(splitOut, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(splitOut, nm), buf);
      // 第 45.25 版：assets/terrain/lazy/ 底下的資料檔（第三關的地形、地表）只匯出網址，用到那一關時才讀（不拖慢遊戲啟動）
      if (/[\\/]lazy[\\/][^\\/]+\.bin$/.test(a.path)) return { loader: 'js', contents: 'export default ' + JSON.stringify(nm) + ';' };
      return { loader: 'js', contents: `const x = new XMLHttpRequest(); x.open('GET', ${JSON.stringify(nm)}, false); x.overrideMimeType('text/plain; charset=x-user-defined'); x.send(); if (x.status !== 200 && x.status !== 0) throw new Error('讀不到 ' + ${JSON.stringify(nm)}); const s = x.responseText, u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; ${process.env.AZR_OLD_BIN === '1' ? 'module.exports = u;' : 'export default u;'}` };
    });
  },
};
async function bundleSplit() {
  fs.mkdirSync(path.join(splitOut, 'assets'), { recursive: true });
  const modelSource = path.join(root, 'assets', 'models');
  const modelOutput = path.join(splitOut, 'models');
  fs.mkdirSync(modelOutput, { recursive: true });
  // 46.90（導演：上線過程中玩家不能看到新舊混在一起）：模型檔名帶內容雜湊（models/f22-1a2b3c4d.glb），
  //   上傳新版時舊的 index.html 仍讀舊檔名，換上新 index.html 才讀新檔
  const modelFiles = {};
  for (const name of fs.readdirSync(modelOutput)) if (/\.glb$/i.test(name)) fs.rmSync(path.join(modelOutput, name));   // 清掉上一次建置的舊模型檔
  for (const name of fs.readdirSync(modelSource)) {
    if (name === 'CREDITS.md') fs.copyFileSync(path.join(modelSource, name), path.join(modelOutput, name));
    else if (/\.glb$/i.test(name)) {
      const buf = fs.readFileSync(path.join(modelSource, name));
      const h = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
      const out = name.replace(/\.glb$/i, '-' + h + '.glb');
      fs.writeFileSync(path.join(modelOutput, out), buf); modelFiles[name.replace(/\.glb$/i, '')] = out;
    }
  }
  const r = await esbuild.build({
    entryPoints: [path.join(root, 'src/main.ts')],
    bundle: true, format: 'iife', target: 'es2020', minify: !args.includes('--no-minify'),
    write: false, plugins: [threeTargetFix, cloudNearFade, splitAssets], legalComments: 'none', outdir: splitOut, define: { __AZR_MODEL_FILES__: JSON.stringify(modelFiles) }, entryNames: 'bundle', assetNames: 'assets/[name]-[hash]', publicPath: '.',
    loader: { '.json': 'json', '.mp3': 'base64', '.jpg': 'file', '.png': 'file', '.webp': 'file', '.ktx2': 'file' },
  });
  // 45.32：KTX2 貼圖的轉碼器（three 附的 Basis 轉碼器），放在 assets/ 跟貼圖一起部署
  for (const f of ['basis_transcoder.js', 'basis_transcoder.wasm']) fs.copyFileSync(path.join(root, 'node_modules/three/examples/jsm/libs/basis', f), path.join(splitOut, 'assets', f));
  let js = '';
  for (const f of r.outputFiles) { if (f.path.endsWith('bundle.js')) js = f.text; else fs.writeFileSync(f.path, f.contents); }
  return js;
}

// 45.32：單檔版與模擬測試不帶 KTX2（沒有轉碼器可用），程式自動退回原本的 JPEG／WebP
const noKtx2 = { name: 'no-ktx2', setup(b) { b.onLoad({ filter: /\.ktx2$/ }, () => ({ loader: 'js', contents: 'export default "";' })); } };
async function bundleSingle() {
  const r = await esbuild.build({
    entryPoints: [path.join(root, 'src/main.ts')],
    bundle: true, format: 'iife', target: 'es2020', minify: !args.includes('--no-minify'),
    write: false, plugins: [threeTargetFix, cloudNearFade, noKtx2], legalComments: 'none',
    loader: { '.json': 'json', '.mp3': 'base64', '.jpg': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl', '.glb': 'binary', '.bin': 'binary' },
  });
  return r.outputFiles[0].text;
}

function html(js) {
  const tpl = fs.readFileSync(path.join(root, 'src/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  const script = '<script>' + js.replace(/<\/script/gi, '<\\/script') + '</script>';
  // 第 43.30 版：網頁圖示 assets/icon/favicon.ico；App Logo assets/icon/app_logo_1024.png（使用者提供的 Azure Requiem 字樣版，43.31）。內嵌在 index.html，單一檔案也有圖示
  const b64 = (f) => fs.readFileSync(path.join(root, 'assets/icon', f)).toString('base64');
  const icons = `<link rel="icon" type="image/x-icon" href="data:image/x-icon;base64,${b64('favicon.ico')}">\n` +
    `<link rel="icon" type="image/png" sizes="192x192" href="data:image/png;base64,${b64('app_logo_192.png')}">\n` +
    `<link rel="apple-touch-icon" sizes="180x180" href="data:image/png;base64,${b64('app_logo_180.png')}">`;
  return tpl.replace('/*__CSS__*/', () => css).replace('<!--__ICONS__-->', () => icons).replace('<!--__GAME_SCRIPT__-->', () => script);
}

if (args.includes('--test')) {
  await esbuild.build({
    entryPoints: [path.join(root, 'test/sim-test.ts')], bundle: true, platform: 'node', format: 'cjs',
    plugins: [noKtx2], outfile: path.join(out, 'sim-test.cjs'), loader: { '.json': 'json', '.mp3': 'base64', '.jpg': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl', '.glb': 'binary', '.bin': 'binary' }, logLevel: 'warning',
  });
} else {
  const entry = path.join(single ? out : splitOut, single ? 'index.single.html' : 'index.html');
  const build = async () => {
    const page = html(await (single ? bundleSingle() : bundleSplit()));
    fs.writeFileSync(entry, page);
    console.log(`built ${path.relative(root, entry)} (${(Buffer.byteLength(page) / 1e6).toFixed(2)} MB)`);
  };
  await build();
  if (serve) {
    const http = await import('node:http');
    const mime = { '.wasm': 'application/wasm', '.ktx2': 'image/ktx2', '.js': 'text/javascript', '.bin': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary' };
    http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://localhost:8000');
      if (url.pathname === '/' || url.pathname === '/index.html' || (single && url.pathname === '/index.single.html')) {
        try { await build(); } catch (e) { console.error(e.message); }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(entry));
        return;
      }
      const type = mime[path.extname(url.pathname)];
      if (!single && /^\/(assets|models)\/[\w.-]+$/.test(url.pathname) && type) {
        const file = path.join(splitOut, url.pathname.slice(1));
        if (fs.existsSync(file) && fs.statSync(file).isFile()) {
          res.writeHead(200, { 'content-type': type });
          fs.createReadStream(file).pipe(res);
          return;
        }
      }
      res.writeHead(404); res.end();
    }).listen(8000, () => console.log('http://localhost:8000 （每次重新整理都會重新建置）'));
  }
}
