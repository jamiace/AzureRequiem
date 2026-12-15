// 46.xx（導演：核爆後學校操場、運動場仍然雪亮，要跟周圍一樣焦黑）：所有「疊在地面上」的材質都要有核爆焦土段（world/treeBurn.ts burnGroundPatch）。
//   1. 原始碼盤點：每一個地面類材質的建立處，在交給 prep（雲影外殼）之前呼叫 burnGroundPatch(sh)；刻意不套的（水面、結構物）也列出來、確認沒套。
//   2. WorldView 裡用「地面材質」回呼（addCloudShadow + groundMats）建立的每一個類別都要在盤點表裡（以後新增地面層時，這個測試會提醒要決定套不套）。
//   3. 實際把運動場、機場的 onBeforeCompile 套在 three.js 的 Lambert 著色器上：焦土呼叫在材質自己的顏色之後、光照之前，uniform 和本體地形同一組。
//   4. 46.xx（導演 2026-12-13）：內陸水面（河、湖、池）與海面畫的大河改成「要套」（水面版 treeBurnWater：壓暗偏灰褐，不是黑色地面；大河只在河水色比例 > 0 的像素，海不變）；
//      高架橋、引道只有路面的部位套（burnGroundPatch 的條件式），橋墩、大梁等結構物照舊不套。
//   由 sim-test 呼叫（npm test）。
declare const process: any; declare const __dirname: string; declare const require: any;
const fs = require('fs'), path = require('path');
import * as THREE from 'three';
import { TREE_BURN, burnGroundPatch, burnUniforms, BURN_GROUND_GLSL, BURN_WATER_GLSL } from '../src/world/treeBurn';
import { SportsFields03 } from '../src/render/SportsFields03';
import { Airports03 } from '../src/render/Airports03';
import { Viaducts } from '../src/render/Viaducts';

type Check = (name: string, ok: boolean, info?: string) => void;
const ROOT = fs.existsSync(path.join(__dirname, '..', 'src')) ? path.join(__dirname, '..') : process.cwd();
const src = (f: string): string => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');

/** 盤點表：檔案、建立處（第一個出現的字串）、要不要套、說明。burn = true 的要在建立處之後、下一個 prep 之前看到 burnGroundPatch(sh)
 *  （mark：水面等不用 burnGroundPatch 的，改找這個字串） */
interface Item { file: string; at: string; name: string; burn: boolean; why: string; mark?: string }
export const BURN_GROUND_INVENTORY: Item[] = [
  { file: 'render/WorldView.ts', at: "if (d3) sh.fragmentShader = (URB_DBG", name: '本體地形（第三關）', burn: true, why: '原本就有（color_fragment 之後）' },
  { file: 'render/WorldView.ts', at: "sh.uniforms.tD3FC = U_D3FC;", name: '遠景環 farRing03', burn: true, why: '地面' },
  { file: 'render/SportsFields03.ts', at: 'const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, depthWrite: true, polygonOffset: true, polygonOffsetFactor: -2 - layer', name: '運動場（3 層）', burn: true, why: '貼地' },
  { file: 'render/Airports03.ts', at: 'const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -3', name: '機場跑道、滑行道、停機坪', burn: true, why: '貼地' },
  { file: 'render/OuterRoads.ts', at: 'const m = this.mat = new THREE.MeshLambertMaterial(', name: '外圈道路／本體街道（含立體道路路面）', burn: true, why: '路面' },
  { file: 'render/OuterRoads.ts', at: 'this.matB = new THREE.MeshLambertMaterial(', name: '外圈道路的橋樑結構（大梁側面、橋墩）', burn: false, why: '結構物（和建築一樣只有核爆燻黑 nukeApply）' },
  { file: 'render/OuterTerrain.ts', at: 'const m = new THREE.MeshLambertMaterial({ color: 0xffffff });', name: '外圈地形', burn: true, why: '地面' },
  { file: 'render/Shimen03.ts', at: 'const m = new THREE.MeshLambertMaterial({ color: 0xffffff });', name: '細部區地形（石門、翡翠、基隆、新竹）', burn: true, why: '地面' },
  { file: 'render/OuterCoastWalls.ts', at: 'const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });', name: '海岸／內陸護岸', burn: true, why: '地面的一部分（斜坡）' },
  { file: 'render/Reservoirs03.ts', at: 'const rm = new THREE.MeshLambertMaterial(', name: '壩頂道路', burn: true, why: '路面' },
  { file: 'render/Reservoirs03.ts', at: 'const dm = new THREE.MeshLambertMaterial(', name: '水壩壩體', burn: false, why: '結構物' },
  { file: 'render/Reservoirs03.ts', at: 'const m = new THREE.MeshStandardMaterial({ color: 0x18332d', name: '內陸水面（水庫、河、池；BodyWater03 與細部區河道共用）', burn: true, why: '水面版：壓暗、偏灰褐、保留反光（46.xx 導演 12-13）', mark: 'base = treeBurnWater(base, vLW.xz, 1.0);' },
  { file: 'render/WorldView.ts', at: '(this.sea.material as THREE.Material).onBeforeCompile = (sh) => {', name: '海面畫的大河（舊海面）', burn: true, why: '只有河水色比例 > 0 的像素（海不變）', mark: 'gl_FragColor.rgb = treeBurnWater(gl_FragColor.rgb, vSeaW.xz, rv);' },
  { file: 'render/WorldView.ts', at: 'private buildWater() {', name: '海面畫的大河（Water 海面）', burn: true, why: '只有河水色比例 > 0 的像素（海不變）', mark: 'gl_FragColor.rgb = treeBurnWater(gl_FragColor.rgb, worldPosition.xz, rv);' },
  { file: 'render/ConferenceView.ts', at: 'const plaza = this.mat(', name: '會議中心前廣場', burn: true, why: '貼地（CONF_BURN）' },
  { file: 'render/Keelung03.ts', at: 'const mat = new THREE.MeshLambertMaterial({ color: 0xf4f4f0 });', name: '基隆 KEELUNG 大字', burn: false, why: '結構物' },
  { file: 'render/HsinchuDome03.ts', at: 'const roofM = new THREE.MeshLambertMaterial(', name: '新竹巨蛋', burn: false, why: '建築' },
  { file: 'render/ShimenStructs03.ts', at: 'const conc = new THREE.MeshLambertMaterial(', name: '石門水庫構造物（混凝土）', burn: false, why: '結構物' },
  { file: 'render/Ports03.ts', at: 'const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });', name: '外圈港口消波塊、碼頭', burn: false, why: '在水邊的結構物' },
  { file: 'render/Port03.ts', at: 'const mat = new THREE.MeshLambertMaterial({ vertexColors: true }); prepMat(mat);', name: '台北港（貨櫃、岸橋等）', burn: false, why: '結構物（港區鋪面由本體地形畫）' },
  { file: 'render/Viaducts.ts', at: "mat.defines = { VIADUCT: 2 };", name: '高架橋、引道路面（同材質的橋墩、大梁、地標只靠部位條件排除）', burn: true, why: '路面（46.xx 導演 12-13；條件式只套路面部位）' },
];
/** WorldView 用地面材質回呼建立、但不在上表的類別（不是地面，或另有理由） */
const NOT_GROUND = new Set<string>(['CityBuildings' /* 建築：核爆燻黑（nukeApply）與倒塌另有處理 */, 'TreeField' /* 樹：自己依燒毀區燒光、焦黑（TREE_BURN） */]);

export function burnGroundTests(check: Check) {
  console.log('--- 核爆焦土：地面類材質盤點 ---');
  const PREP = /\bprep\(|\bprepMat\(|this\.prep\(|this\.prep\?\.\(|addCloudShadow\(/g;
  for (const it of BURN_GROUND_INVENTORY) {
    const s = src(it.file), i = s.indexOf(it.at);
    check(`盤點 ${it.name}：找得到建立處（${it.file}）`, i >= 0); if (i < 0) continue;
    PREP.lastIndex = i; const pm = PREP.exec(s), pEnd = pm ? pm.index : s.length;
    const b = s.indexOf(it.mark ?? 'burnGroundPatch(sh', i), hasBurn = it.name.startsWith('本體地形') ? s.slice(i, i + 4000).includes('BURN_GROUND_GLSL') && s.includes('treeBurnGround(diffuseColor.rgb, vTerW.xz)') : it.at.includes('this.mat(') ? /burn: true/.test(s.slice(i, s.indexOf('\n', i))) : b >= 0 && b < pEnd;      // 會議中心：mat() 依 burn 選項套（下面另查）
    check(`盤點 ${it.name}：${it.burn ? '有' : '不套'}焦土段（${it.why}）`, hasBurn === it.burn, hasBurn ? '' : '(無)');
  }
  // 會議中心：只有前廣場套（CONF_BURN 讓程式和其他部位分開）
  { const s = src('render/ConferenceView.ts');
    check('會議中心：套焦土的材質另有 define（CONF_BURN），程式不和其他部位共用', /burn \? \{ CONF_CENTER: 1, CONF_BURN: 1 \}/.test(s) && /if \(burn\) burnGroundPatch\(sh\)/.test(s)); }
  // WorldView 裡每一個用地面材質回呼（addCloudShadow + groundMats）建立的類別都要在盤點表裡
  { const s = src('render/WorldView.ts'), seen = new Set<string>();
    for (const m of s.matchAll(/new (\w+)\(\((?:mt|m)\) => \{[^}]*groundMats\.push/g)) seen.add(m[1]);
    for (const m of s.matchAll(/new (BodyWater03)\(/g)) seen.add(m[1]);
    const files = new Set(BURN_GROUND_INVENTORY.map((it) => it.file.replace(/^render\//, '').replace(/\.ts$/, '')));
    files.add('BodyWater03');      // 用 Reservoirs03 的 lakeMat（上表「內陸水面」）
    const miss = [...seen].filter((c) => !files.has(c) && !NOT_GROUND.has(c));
    check(`WorldView 的地面材質回呼建立的類別（${seen.size} 個）都已盤點`, seen.size >= 10 && miss.length === 0, miss.length ? '未盤點：' + miss.join('、') : [...seen].join('、'));
    check('OuterRoads 外圈道路與本體街道都建立（同一個材質建立函式）', /new OuterRoads\([^\n]*\);[^\n]*new OuterRoads\([^\n]*'body'\)/.test(s) || (s.match(/new OuterRoads\(/g) || []).length >= 2); }

  // ---- 實際套在 three.js 的 Lambert 著色器上
  const lam = () => ({ uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader });
  const tryMat = (nm: string, mat: THREE.Material, own: string) => {
    const sh = lam(); (mat.onBeforeCompile as any)(sh, null);
    const fs1 = sh.fragmentShader, vs1 = sh.vertexShader;
    const iOwn = fs1.indexOf(own), iB = fs1.indexOf('diffuseColor.rgb = treeBurnGround(diffuseColor.rgb, vTBW.xz);'), iN = fs1.indexOf('#include <normal_fragment_begin>'), iL = fs1.indexOf('#include <lights_lambert_fragment>');
    check(`${nm}：焦土在材質自己的顏色之後、光照之前`, iOwn >= 0 && iB > iOwn && iB < iN && iN < iL, `own ${iOwn} burn ${iB} normal ${iN} light ${iL}`);
    check(`${nm}：頂點／片段都有 vTBW、片段有 treeBurnGround 函式`, /varying vec3 vTBW;/.test(vs1) && /vTBW = \(modelMatrix \* tbP\)\.xyz;/.test(vs1) && /varying vec3 vTBW;/.test(fs1) && /vec3 treeBurnGround\(vec3 col, vec2 p\)/.test(fs1));
    check(`${nm}：uniform 和本體地形同一組（uTBz／uTBk／uTBt 同一個物件，衝擊波時間軸一致）`, sh.uniforms.uTBz === TREE_BURN.uBigZ && sh.uniforms.uTBk === TREE_BURN.uBigK && sh.uniforms.uTBt === TREE_BURN.uT);
    check(`${nm}：project_vertex 只出現一次（雲影外殼再接一次不會重複）`, (vs1.match(/#include <project_vertex>/g) || []).length === 1);
  };
  const sp = new SportsFields03(() => {});
  (sp as any).mats.forEach((m: THREE.Material, i: number) => tryMat(`運動場第 ${i + 1} 層`, m, 'diffuseColor.rgb *= col;'));
  // 46.89：運動場改成航照底色＋邊緣淡入（半透明），但要仍寫深度：VolumetricSky.adopt 只搬「半透明且不寫深度」的到特效圖層（雲之後才畫）
  check('運動場：半透明但寫深度（留在一般圖層、雲之前畫）', (sp as any).mats.every((m: THREE.Material) => m.transparent && m.depthWrite && m.blending !== THREE.AdditiveBlending));
  { const sh = lam(); ((sp as any).mats[0].onBeforeCompile as any)(sh, null);
    check('運動場：底色取 d3Sat（和地形同一個航照）、有 tD3P／tD3S uniform', /d3Sat\(vSW\.xz\)/.test(sh.fragmentShader) && !!sh.uniforms.tD3P && !!sh.uniforms.tD3S && !!sh.uniforms.uD3QI); }
  const ap = new Airports03(() => {});
  tryMat('機場', (ap as any).mat, 'diffuseColor.rgb *= c;');
  check('焦土段沒有取樣器（各材質的取樣器數不變）', !/sampler/.test(BURN_GROUND_GLSL));
  check('水面焦痕段沒有取樣器、沒有 define、沒有 // 註解', !/sampler|#define|\/\//.test(BURN_WATER_GLSL) && /vec3 treeBurnWater\(vec3 col, vec2 p, float w\)/.test(BURN_WATER_GLSL) && /treeBurnGround\(vec3\(1\.0\), p\)/.test(BURN_WATER_GLSL));
  // 高架橋：用實際的材質（建構時第一次 prepMat 就停下來，不建幾何）
  { const STOP = {}; const caps: THREE.Material[] = [];
    try { new Viaducts((m) => { caps.push(m); throw STOP; }); } catch (e) { if (e !== STOP) throw e; }
    const vm = caps[0];
    check('高架橋：取得材質', !!vm && !!vm.onBeforeCompile);
    if (vm) {
      tryMat('高架橋', vm, 'diffuseColor.rgb = c * diffuse;');
      const sh = lam(); (vm.onBeforeCompile as any)(sh, null);
      const ln = sh.fragmentShader.split('\n').find((l) => l.includes('diffuseColor.rgb = treeBurnGround(diffuseColor.rgb, vTBW.xz);')) || '';
      check('高架橋：只有路面部位（車道 0、分隔帶 4、人行道 9、螺旋引道 17）套焦土，橋墩 3、大梁 1、鋼 5 不套', /^if \(/.test(ln.trim()) && ['0.0', '4.0', '9.0', '17.0'].every((v) => ln.includes('== ' + v)) && !['== 1.0', '== 3.0', '== 5.0'].some((v) => ln.includes(v)), ln.trim().slice(0, 160));
    } }
  // 水面：接在顏色算完、輸出之前；大河只在 rv > 0 的分支裡（海那一側不變）
  { const r = src('render/Reservoirs03.ts'), iB = r.indexOf('base = treeBurnWater(base, vLW.xz, 1.0);'), iO = r.indexOf('outgoingLight = base * (1.0 - 0.55 * uD3Lamp)');
    check('內陸水面：焦痕在水色（含河口往海漸變、淺水）算完之後、輸出之前；太陽直接反光不壓暗', iB > 0 && iB < iO && r.indexOf('base += irr * vec3(0.09, 0.088, 0.08)') < iB && /\+ reflectedLight\.directSpecular \* 0\.55/.test(r.slice(iO, iO + 200)));
    check('內陸水面：uniform 與焦痕函式都接上（burnUniforms、BURN_GROUND_GLSL + BURN_WATER_GLSL）', /burnUniforms\(sh\.uniforms\)/.test(r) && /BURN_GROUND_GLSL \+ BURN_WATER_GLSL/.test(r));
    const w = src('render/WorldView.ts');
    const n = (w.match(/if \(rv > 0\.0\) \{ gl_FragColor\.rgb = mix\(gl_FragColor\.rgb, uRivC \+ gl_FragColor\.rgb \* 0\.12, rv\); gl_FragColor\.rgb = treeBurnWater\(gl_FragColor\.rgb, \w+\.xz, rv\); \}/g) || []).length;
    check('海面著色器（兩種海面）：只有河的像素（riverTint > 0）變暗，權重用河水色比例 rv', n === 2, `${n}`);
    check('海面著色器（兩種海面）：都接上焦痕 uniform 與函式', (w.match(/BURN_GROUND_GLSL \+ BURN_WATER_GLSL/g) || []).length === 2 && (w.match(/burnUniforms\((sh|mat)\.uniforms\)/g) || []).length === 2);
    const u: Record<string, THREE.IUniform> = {};
    burnUniforms(u); check('水面 uniform 和本體地形同一組物件（衝擊波時間軸一致）', u.uTBz === TREE_BURN.uBigZ && u.uTBk === TREE_BURN.uBigK && u.uTBt === TREE_BURN.uT); }
  // 找不到接點時不改著色器（只警告）
  { const sh = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: 'void main() {}', fragmentShader: 'void main() {}' };
    const w = console.warn; let warned = false; console.warn = () => { warned = true; };
    burnGroundPatch(sh); console.warn = w;
    check('找不到接點時著色器不變、有警告', warned && sh.vertexShader === 'void main() {}' && sh.fragmentShader === 'void main() {}'); }
}
