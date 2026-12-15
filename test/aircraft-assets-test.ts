// 46.70（導演：選機畫面的 F-14 偶爾整架白色、像備用外形）：每一種機型的模型檔與塗裝貼圖的載入路徑，
//   以及「上傳後釋放原圖」不會動到機體／塗裝貼圖。另含「讀取畫面不顯示 FPS」的判斷。由 sim-test 呼叫（npm test）。
declare const process: any; declare const __dirname: string; declare const require: any;
const fs = require('fs'), path = require('path');
import * as THREE from 'three';
import { AircraftRegistry } from '../src/data/aircraft';
import { UAV_DEF, RAVEN_DEF } from '../src/data/stingray';
import { releaseUploadedImages, releaseTextures, markKeepCpu, isKeepCpu } from '../src/render/ReleaseImages';
import { freeTexAfterUpload } from '../src/render/freeCpu';
import { fpsVisible, FpsGateState } from '../src/ui/fpsGate';

type Check = (name: string, ok: boolean, info?: string) => void;
const ROOT = fs.existsSync(path.join(__dirname, '..', 'src')) ? path.join(__dirname, '..') : process.cwd();
const TEX_KEYS = ['baseColorTexture', 'metallicRoughnessTexture', 'normalTexture', 'occlusionTexture', 'emissiveTexture', 'specularTexture', 'specularColorTexture', 'clearcoatTexture', 'clearcoatRoughnessTexture', 'clearcoatNormalTexture', 'transmissionTexture', 'thicknessTexture', 'sheenColorTexture', 'sheenRoughnessTexture'];

function readGlbJson(file: string): any {
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error('不是 GLB');
  const n = b.readUInt32LE(12);
  if (b.readUInt32LE(16) !== 0x4e4f534a) throw new Error('第一段不是 JSON');
  return JSON.parse(b.subarray(20, 20 + n).toString('utf8'));
}
/** 走訪材質（含擴充）裡所有 { index } 貼圖參照 */
function texRefs(o: any, out: Set<number>) {
  if (!o || typeof o !== 'object') return;
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === 'object' && (TEX_KEYS.includes(k) || /Texture$/.test(k)) && typeof (v as any).index === 'number') out.add((v as any).index);
    else texRefs(v, out);
  }
}
/** 貼圖用到的圖：擴充格式（KTX2／WebP／AVIF）的圖，加上 source（46.xx：KTX2 的貼圖另附一張 WebP 備用圖，沒有轉碼器時用它，兩張都算用到） */
function texSources(t: any): number[] {
  const e = t.extensions || {}, out: number[] = [];
  for (const x of ['EXT_texture_webp', 'KHR_texture_basisu', 'EXT_texture_avif']) if (e[x] && typeof e[x].source === 'number') out.push(e[x].source);
  if (typeof t.source === 'number') out.push(t.source);
  return out;
}

export function aircraftAssetTests(check: Check) {
  console.log('--- 46.70 機型模型檔與塗裝貼圖 ---');
  const gm = fs.readFileSync(path.join(ROOT, 'src/render/GltfModels.ts'), 'utf8');
  const embedKeys = new Set([...(gm.match(/const EMBED[^=]*=\s*\{([^}]*)\}/)?.[1] || '').matchAll(/(\w+)\s*:/g)].map((m) => m[1]));
  const extraKeys = new Set([...(gm.match(/const EXTRA = \[([^\]]*)\]/)?.[1] || '').matchAll(/'(\w+)'/g)].map((m) => m[1]));
  const embedImports = new Set([...gm.matchAll(/assets\/models\/(\w+)\.glb'/g)].map((m) => m[1]));
  check('GltfModels 讀得到 EMBED／EXTRA 清單', embedKeys.size > 0 && extraKeys.size > 0, `EMBED ${[...embedKeys].join(',')}；EXTRA ${[...extraKeys].join(',')}`);
  check('模型檔讀取路徑是 models/<key>.glb（46.90 起拆檔版帶雜湊：models/<key>-<雜湊>.glb）', /cachedBuffer\(modelUrl\(k\)\)/.test(gm) && /'models\/' \+ \(MODEL_FILES\[k\] \|\| k \+ '\.glb'\)/.test(gm));
  check('模型檔讀取沒有會中止下載的逾時（cachedBuffer 不帶第二個參數）', !/cachedBuffer\(`[^`]*`\s*,/.test(gm));
  check('build.mjs 會把 assets/models 的 .glb 複製到 dist/models', /\.glb\$\/i\.test\(name\)/.test(fs.readFileSync(path.join(ROOT, 'build.mjs'), 'utf8')));
  const defs = [...AircraftRegistry.all(), UAV_DEF, RAVEN_DEF];
  const seen = new Set<string>();
  for (const def of defs) {
    const k = def.gltf;
    if (!k) { check(`${def.id} 有指定模型檔（gltf）`, false); continue; }
    const rel = `assets/models/${k}.glb`, file = path.join(ROOT, rel);
    const exists = fs.existsSync(file);
    check(`${def.id} 模型檔 ${rel} 存在`, exists);
    const inList = embedKeys.has(k) || extraKeys.has(k);
    check(`${def.id} 模型檔 ${k} 在 GltfModels 的載入清單裡（EMBED 或 EXTRA）`, inList, embedKeys.has(k) ? `啟動時讀 models/${k}.glb` : `背景讀 models/${k}.glb`);
    if (embedKeys.has(k)) check(`${def.id} EMBED 的 ${k} 有 import 同名檔`, embedImports.has(k));
    if (!exists || seen.has(k)) continue;
    seen.add(k);
    let j: any; try { j = readGlbJson(file); } catch (e) { check(`${def.id} ${rel} 可解析`, false, String(e)); continue; }
    const images: any[] = j.images || [], textures: any[] = j.textures || [], materials: any[] = j.materials || [], meshes: any[] = j.meshes || [], nodes: any[] = j.nodes || [];
    // 場景裡實際有掛到節點上的網格 → 用到的材質 → 用到的貼圖 → 用到的圖
    const usedMesh = new Set<number>(); for (const n of nodes) if (typeof n.mesh === 'number') usedMesh.add(n.mesh);
    const usedMat = new Set<number>(); for (const mi of usedMesh) for (const p of meshes[mi]?.primitives || []) if (typeof p.material === 'number') usedMat.add(p.material);
    const usedTex = new Set<number>(); for (const mi of usedMat) texRefs(materials[mi], usedTex);
    const usedImg = new Set<number>(); for (const ti of usedTex) for (const s of texSources(textures[ti] || {})) usedImg.add(s);
    const lines: string[] = []; let extOk = true, refOk = true;
    images.forEach((im, i) => {
      let where: string;
      if (im.uri && !/^data:/.test(im.uri)) { const f = path.join(path.dirname(file), decodeURI(im.uri)); where = path.relative(ROOT, f).replace(/\\/g, '/'); if (!fs.existsSync(f)) extOk = false; }
      else if (typeof im.bufferView === 'number') { where = `${rel}#bufferView${im.bufferView}（內嵌 ${im.mimeType || '?'}）`; if (!j.bufferViews?.[im.bufferView]) refOk = false; }
      else where = '內嵌 data URI';
      lines.push(`    圖 ${i} ${im.name || ''} → ${where}${usedImg.has(i) ? '' : '（沒有材質使用）'}`);
    });
    console.log(`  ${def.id}：models/${k}.glb（${(fs.statSync(file).size / 1048576).toFixed(2)} MB）貼圖 ${images.length} 張，網格用到 ${usedImg.size} 張\n${lines.join('\n')}`);
    check(`${def.id} 塗裝貼圖的外部檔都存在`, extOk);
    check(`${def.id} 內嵌貼圖的資料段都存在`, refOk);
    check(`${def.id} 至少有一張塗裝貼圖被機體網格用到`, usedImg.size > 0, `${usedImg.size}/${images.length}`);
    const k2 = textures.filter((t) => t.extensions?.KHR_texture_basisu);
    if (k2.length) {
      check(`${def.id} KTX2 貼圖都附備用圖（沒有轉碼器時用，例如單檔版）`, k2.every((t) => typeof t.source === 'number' && /image\/(webp|png|jpeg)/.test(images[t.source]?.mimeType || '')) && !(j.extensionsRequired || []).includes('KHR_texture_basisu'), `${k2.length} 張`);
      check(`${def.id} KTX2 貼圖的圖是 image/ktx2`, k2.every((t) => images[t.extensions.KHR_texture_basisu.source]?.mimeType === 'image/ktx2'));
    }
    check(`${def.id} 每張貼圖都被機體網格用到`, images.every((_, i) => usedImg.has(i)), images.map((_, i) => i).filter((i: number) => !usedImg.has(i)).join(',') || '');
  }
}

/** 假的 ImageBitmap／繪製器：只模擬「已上傳到顯示卡」 */
class FakeBitmap { width = 64; height = 32; closed = false; close() { this.closed = true; } }
function fakeRenderer(): THREE.WebGLRenderer {
  const props = new Map<any, any>();
  return {
    initTexture(t: THREE.Texture) { props.set(t, { __webglInit: true, __version: t.version }); (t as any).onUpdate?.(t); },
    properties: { get: (t: any) => props.get(t) || {} },
  } as any;
}
export function releaseExclusionTests(check: Check) {
  console.log('--- 46.70 上傳後釋放原圖：機體／塗裝貼圖要排除 ---');
  const hadIB = (globalThis as any).ImageBitmap; (globalThis as any).ImageBitmap = FakeBitmap;
  try {
    const mk = () => { const t = new THREE.Texture(new FakeBitmap() as any); t.needsUpdate = true; return t; };
    // 機體：glb 載入後 prepare() 標記；這裡照同一個函式標記
    const liveryMap = mk(), liveryNormal = mk(), terrainMap = mk();
    const plane = new THREE.Group(); plane.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: liveryMap, normalMap: liveryNormal })));
    markKeepCpu(plane);
    // 特別塗裝：材質 clone（貼圖共用同一個物件）
    const tinted = (plane.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const tintMesh = new THREE.Mesh(new THREE.BoxGeometry(), tinted.clone());
    const ground = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: terrainMap }));
    const scene = new THREE.Scene(); scene.add(plane, tintMesh, ground);
    check('機體貼圖有 keepCpu 標記', isKeepCpu(liveryMap) && isKeepCpu(liveryNormal) && !isKeepCpu(terrainMap));
    const r = fakeRenderer();
    releaseUploadedImages(r, scene, true);
    check('releaseUploadedImages 不釋放機體塗裝貼圖', !liveryMap.userData.released && (liveryMap.image as any) instanceof FakeBitmap && !(liveryMap.image as any).closed);
    check('releaseUploadedImages 不釋放機體法線貼圖', !liveryNormal.userData.released && !(liveryNormal.image as any).closed);
    check('特別塗裝（clone 的材質）也不釋放', ((tintMesh.material as any).map === liveryMap) && !(liveryMap.image as any).closed);
    check('其他貼圖照舊釋放（記憶體優先）', !!terrainMap.userData.released && (terrainMap.image as any).closed === undefined && (terrainMap.image as any).width === 64);
    releaseTextures(r, [liveryMap]);
    check('releaseTextures 不釋放機體貼圖', !liveryMap.userData.released && !(liveryMap.image as any).closed);
    // freeTexAfterUpload（資料貼圖）：標了 keepCpu 的保留資料
    const keepData = new THREE.DataTexture(new Uint8Array(16), 2, 2); keepData.userData.keepCpu = true;
    const freeData = new THREE.DataTexture(new Uint8Array(16), 2, 2);
    freeTexAfterUpload(keepData); freeTexAfterUpload(freeData);
    (keepData as any).onUpdate(keepData); (freeData as any).onUpdate(freeData);
    check('freeTexAfterUpload 不丟機體貼圖的資料', (keepData.image as any).data.length === 16);
    check('freeTexAfterUpload 其他貼圖照舊丟資料', (freeData.image as any).data.length === 0);
    // 原始碼：機體模型（主要 8 架、UAV、RAVEN 1）載入後一定標記
    const gm = fs.readFileSync(path.join(ROOT, 'src/render/GltfModels.ts'), 'utf8');
    check('GltfModels.prepare 對機體標記 keepCpu', /function prepare\(root: THREE\.Group, aircraft: boolean, keepTex = aircraft\)[^]*?if \(keepTex\) markKeepCpu\(root\)/.test(gm));
    check('背景模型 UAV／RAVEN 1 也標記（只有 Stingray 不標）', /prepare\(g, k === 'uav', k !== 'stingray'\)/.test(gm));
  } finally { (globalThis as any).ImageBitmap = hadIB; }
}

export function fpsGateTests(check: Check) {
  console.log('--- 46.70 讀取畫面不顯示 FPS ---');
  const play: FpsGateState = { showFps: true, mode: 'playing', loadShown: false, launchPending: false, waitingModels: false, bootWarming: false, compiling: false, fxWarm: 0, introT: -1 };
  check('遊戲中照設定顯示 FPS', fpsVisible(play) && fpsVisible({ ...play, showFps: undefined }));
  check('設定關掉就不顯示', !fpsVisible({ ...play, showFps: false }));
  check('開遊戲預先編譯著色器時不顯示', !fpsVisible({ ...play, bootWarming: true, introT: 0, compiling: true }) && !fpsVisible({ ...play, bootWarming: true }));
  check('出擊前的黑畫面（讀取畫面）不顯示', !fpsVisible({ ...play, loadShown: true }) && !fpsVisible({ ...play, launchPending: true }) && !fpsVisible({ ...play, waitingModels: true }));
  check('建場景、編譯著色器時不顯示', !fpsVisible({ ...play, compiling: true, introT: 0 }));
  check('預熱（fxWarm）時不顯示', !fpsVisible({ ...play, fxWarm: 3, introT: 0 }));
  check('黑畫面淡入時不顯示', !fpsVisible({ ...play, introT: 1.2 }));
  check('選單、暫停、結算不顯示', !fpsVisible({ ...play, mode: 'menu' }) && !fpsVisible({ ...play, mode: 'paused' }) && !fpsVisible({ ...play, mode: 'result' }));
}
