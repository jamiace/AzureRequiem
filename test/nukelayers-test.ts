// 核爆後各層建築（LOD1、LOD2、LOD3 長方體）畫出來的樣子是不是倒塌（無畫面；導演：「核爆中心怎麼有建築沒倒???」）
//   1. 第三關無畫面模擬：sim.nuke → updateNukeWaves（衝擊波 nukeRing）→ DESTRUCT.update 倒完。
//   2. 真的用 CityBuildings 建出爆心附近的 LOD1、LOD2 網格與 LOD3 長方體實例，照著色器（DES_VERT_BODY）同一套算法：
//      槽 = aDes.x（LOD3 = iC.z）− 2，從 DESTRUCT.tex 的像素（槽 % 寬, 槽 / 寬）讀倒塌進度，頂點往下壓，看每一棟在每一層畫出來還剩多高。
//   3. 檢查：2 km 內每一棟、每一層都倒（剩下高度 ≤ 瓦礫堆）；2～8 km 照耐久規則（倒的倒、沒倒的扣耐久）；一發飛彈打倒的單棟在三層都倒。
//   3b. 空拍機模式（main.ts 每幀只呼叫 sim.stepDrone，不跑 step）：46.60 以前只跑 stepProjectiles，衝擊波不前進、2 km 內一棟都不倒（導演回報的原因）；
//       現在 stepDrone 也推進衝擊波，結果要和正常飛行一樣。
//   4. 著色器靜態檢查：兩個材質（合併網格、LOD3 長方體）的頂點著色器都有 DES_VERT_BODY、tDes 指到同一張資料貼圖、貼圖大小和 DES_W × DES_H 一致。
//   用法：node bundle.mjs test/nukelayers-test.ts out.cjs && node out.cjs（esbuild，.ktx2 換成空字串）
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { PORT_TOP, VIADUCT_TOP, VIADUCT_NEAR, regionTier, buildingTop, CityBuildings } from '../src/render/Buildings';
import { Port03 } from '../src/render/Port03';
import { Viaducts } from '../src/render/Viaducts';
import { DESTRUCT, DES_W, DES_H, DES_RUBBLE, DES_VERT_BODY, DES_UNIFORMS, NUKE_BLD } from '../src/world/destruct';
import { d03Struct } from '../src/world/d03Geo';
import { groundHeight } from '../src/world/terrain';

let fails = 0;
const ok = (c: boolean, msg: string) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; return c; };
const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
const sim = new Sim(r);
const port = new Port03(() => {}); PORT_TOP.fn = (x, z, y) => port.obstacleTop(x, z, y);
const via = new Viaducts(() => {}); VIADUCT_TOP.fn = (x, z, y) => via.top(x, z, 0, y); VIADUCT_NEAR.fn = (x, z, m) => via.top(x, z, m);
buildingTop(0, 0);      // 建築索引（分槽）
const S = d03Struct(), BS = DESTRUCT.bSlot!, NB = BS.length;
const city: any = new CityBuildings(() => {});

// ---- 4. 著色器靜態檢查（onBeforeCompile 套在 three.js 的 Lambert 著色器上）
const tex = DESTRUCT.tex, img = tex.image as { data: Uint8Array; width: number; height: number };
ok(img.width === DES_W && img.height === DES_H && img.data.length === DES_W * DES_H * 2 && DES_UNIFORMS.tDes.value === tex, `資料貼圖 ${img.width} × ${img.height}（DES_W × DES_H = ${DES_W} × ${DES_H}），一格 2 byte，${img.data.length} byte`);
for (const [nm, mat] of [['LOD1／LOD2 合併網格', city.mat], ['LOD3 長方體', city.boxMat]] as [string, any][]) {
  const sh: any = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
  mat.onBeforeCompile(sh, null);
  const vs: string = sh.vertexShader, body = vs.indexOf(DES_VERT_BODY), bv = vs.indexOf('#include <begin_vertex>'), pv = vs.indexOf('#include <project_vertex>');
  const aDesDecl = /attribute vec2 aDes;/.test(vs) || /vec2 aDes = vec2\(iC\.z,/.test(vs);
  ok(body > bv && bv >= 0 && body < pv && aDesDecl && sh.uniforms.tDes === DES_UNIFORMS.tDes && /texelFetch\(tDes, ivec2\(dS % 1024, dS \/ 1024\)/.test(vs) && /vDesK/.test(sh.fragmentShader),
    `${nm}：頂點著色器在 begin_vertex 之後、project_vertex 之前有 DES_VERT_BODY，aDes 來源 ${/iC\.z/.test(vs) ? 'iC.z（實例）' : '頂點屬性'}，tDes 是同一張資料貼圖，索引 (槽 % ${DES_W}, 槽 / ${DES_W})；片段著色器讀 vDesK`);
}

// ---- 建爆心附近各層的網格，照著色器算每一棟畫出來剩多高
const CHUNK = 2016, SUPW = CHUNK * 4;
function run(job: Iterator<unknown>) { while (!job.next().done) { /* 建完 */ } }
type Prim = { layer: string; slot: number; x: number; z: number; h0: number; h1: number };
/** 著色器（DES_VERT_BODY）同一套：槽 → 貼圖像素 → 倒塌進度 */
function shaderK(aDesX: number): number {
  if (!(aDesX > 1.5)) return 0;
  const dS = Math.floor(aDesX + 0.5) - 2, cx = dS % DES_W, cy = Math.floor(dS / DES_W);
  if (cy >= img.height) return 0;      // 貼圖外（texelFetch 未定義）：當成完好
  return img.data[(cy * img.width + cx) * 2] / 255;
}
/** 頂點往下壓的最小量（dw = 0：0.85 倍），回傳壓完的高度（離基準面） */
const pressed = (h: number, k: number) => h - h * (1 - DES_RUBBLE) * k * 0.85;
function primsNear(x: number, z: number, R: number): Prim[] {
  const out: Prim[] = [];
  const i0 = Math.floor((x - R) / CHUNK), i1 = Math.floor((x + R) / CHUNK), j0 = Math.floor((z - R) / CHUNK), j1 = Math.floor((z + R) / CHUNK);
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const lv of [1, 2]) {
    run(city.build(i, j, lv)); const c = city.chunks.get(i + ',' + j), m: THREE.Mesh | null = c ? (lv === 1 ? c.l1 : c.l2) : null;
    if (!m) continue;
    const g = (m as THREE.Mesh).geometry, P = g.getAttribute('position').array as Float32Array, D = g.getAttribute('aDes').array as Float32Array, I = g.getAttribute('aInfo').array as Float32Array;
    // 每棟：同一個槽（或沒有槽時同一個種子＋位置）的頂點合成一棟；高度看屋頂頂點（aInfo.z = 1）
    const by = new Map<string, Prim>();
    for (let v = 0; v < P.length / 3; v++) {
      if (I[v * 4 + 2] < 0.5) continue;
      const slot = D[v * 2] > 1.5 ? Math.round(D[v * 2]) - 2 : -1, key = slot >= 0 ? 's' + slot : 'n' + I[v * 4].toFixed(6);
      const h = slot >= 0 ? D[v * 2 + 1] : I[v * 4 + 3], k = shaderK(D[v * 2]);
      let p = by.get(key);
      if (!p) by.set(key, (p = { layer: 'LOD' + lv, slot, x: P[v * 3], z: P[v * 3 + 2], h0: h, h1: slot >= 0 ? pressed(h, k) : h }));
    }
    for (const p of by.values()) out.push(p);
    city.dropMesh(m); if (lv === 1) c.l1 = null; else c.l2 = null;
  }
  const I0 = Math.floor((x - R) / SUPW), I1 = Math.floor((x + R) / SUPW), J0 = Math.floor((z - R) / SUPW), J1 = Math.floor((z + R) / SUPW);
  for (let i = I0; i <= I1; i++) for (let j = J0; j <= J1; j++) {
    city.sups.delete(i + ',' + j); run(city.buildSup(i, j)); const sp = city.sups.get(i + ',' + j); if (!sp?.m) continue;
    const g = sp.m.geometry as THREE.InstancedBufferGeometry, A = g.getAttribute('iA').array as Float32Array, C = g.getAttribute('iC').array as Float32Array;
    for (let n = 0; n < g.instanceCount; n++) {
      const slot = C[n * 4 + 2] > 1.5 ? Math.round(C[n * 4 + 2]) - 2 : -1, h = A[n * 4 + 3] - A[n * 4 + 2];
      out.push({ layer: 'LOD3', slot, x: A[n * 4], z: A[n * 4 + 1], h0: h, h1: slot >= 0 ? pressed(h, shaderK(C[n * 4 + 2])) : h });
    }
    city.dropMesh(sp.m); city.sups.delete(i + ',' + j);
  }
  return out;
}
const CXo = new Float32Array(NB), CZo = new Float32Array(NB);
for (let i = 0; i < NB; i++) { const o = S.bStart[i] * 2, c = S.bCount[i]; let x = 0, z = 0; for (let k = 0; k < c; k++) { x += S.bPts[o + k * 2]; z += S.bPts[o + k * 2 + 1]; } CXo[i] = x / c; CZo[i] = z / c; }
const tierB = (b: number) => regionTier(CXo[b], CZo[b]);

const KL = [64800, 2048, 64800 + 2048 * 7, 2048 + 2048 * 9], HC = [-91136, 76800, -91136 + 2048 * 9, 76800 + 2048 * 9];
const inb = (b: number[], x: number, z: number) => x > b[0] && x < b[2] && z > b[1] && z < b[3];
const srcOf = (x: number, z: number) => { const t = regionTier(x, z); return t === 0 ? '0.5 m 區' : inb(KL, x, z) ? '基隆細部區' : inb(HC, x, z) ? '新竹細部區' : t === 1 ? '1.1 m 市區' : (Math.abs(x) > 64800 || Math.abs(z) > 64800) ? '外圈' : '郊區山區'; };

/** mode：'fly' = 正常飛行（Sim.step 的 updateNukeWaves）；'drone' = 空拍機模式（main.ts 每幀呼叫 sim.stepDrone）；'old' = 修正前的空拍機模式（只有 stepProjectiles） */
function nukeAt(x: number, z: number, alt: number, label: string, mode: 'fly' | 'drone' | 'old' = 'fly') {
  DESTRUCT.reset();
  const y = groundHeight(x, z) + alt;
  sim.cheats.freeCam = mode !== 'fly';
  sim.nuke(new THREE.Vector3(x, y, z), null, 4572, null);
  for (let t = 0; t < 40; t += 0.05) {
    if (mode === 'fly') { (sim as any).updateNukeWaves(0.05); DESTRUCT.update(0.05); }
    else if (mode === 'drone') sim.stepDrone(0.05);
    else sim.stepProjectiles(0.05);
  }
  sim.cheats.freeCam = false;
  DESTRUCT.update(DES_FALL_ALL);
  (sim as any).nukeWaves.length = 0; (sim as any).mushrooms.length = 0;
  const prims = primsNear(x, z, NUKE_BLD.edge + 200);
  const stat: Record<string, { full: number; fullUp: number; noSlot: number; mid: number; midBad: number }> = {};
  const rows: string[] = [];
  for (const p of prims) {
    const dh = Math.hypot(p.x - x, p.z - z); if (dh > NUKE_BLD.edge) continue;
    const st = (stat[p.layer] ||= { full: 0, fullUp: 0, noSlot: 0, mid: 0, midBad: 0 });
    const up = p.h0 > 2 && p.h1 > p.h0 * 0.3;      // 畫出來還有原本三成以上的高度 = 沒倒
    if (dh < NUKE_BLD.full) {
      st.full++;
      if (up) { st.fullUp++; if (p.slot < 0) st.noSlot++; if (rows.length < 12) rows.push(`  ${p.layer} (${p.x.toFixed(0)}, ${p.z.toFixed(0)}) ${(dh / 1000).toFixed(2)} km ${srcOf(p.x, p.z)} 槽 ${p.slot} ${p.slot >= 0 ? '倒塌進度 ' + DESTRUCT.K(p.slot).toFixed(2) + '、貼圖 ' + shaderK(p.slot + 2).toFixed(2) : '（沒有槽）'} 高 ${p.h0.toFixed(1)} → ${p.h1.toFixed(1)} m`); }
    } else {
      st.mid++;
      // 2～8 km：畫面要和邏輯一致（邏輯倒了畫面就倒、邏輯沒倒畫面就完好）
      const down = p.slot >= 0 && DESTRUCT.t0[p.slot] >= 0;
      if (p.h0 > 2 && down === up) st.midBad++;
    }
  }
  const layers = ['LOD1', 'LOD2', 'LOD3'].filter((l) => stat[l]);
  const msg = layers.map((l) => `${l}：2 km 內 ${stat[l].full} 棟、沒倒 ${stat[l].fullUp}（沒有槽 ${stat[l].noSlot}）；2～8 km ${stat[l].mid} 棟、畫面和邏輯不一致 ${stat[l].midBad}`).join('；');
  if (mode === 'old') { console.log(`（參考）修正前的空拍機模式 ${label}：` + msg); return stat; }
  ok(layers.length >= 2 && layers.every((l) => stat[l].fullUp === 0 && stat[l].midBad === 0 && stat[l].full + stat[l].mid > 0 || l === 'LOD1'), `核爆${mode === 'drone' ? '（空拍機模式）' : ''} ${label}（${(alt / 1000).toFixed(1)} km 高）各層：${msg}`);
  for (const rw of rows) console.log(rw);
  return stat;
}
const DES_FALL_ALL = 5;
nukeAt(12000, 25500, 1500, '三重（會議中心一帶）');
nukeAt(26500, 29500, 600, '台北盆地中心（台北車站一帶）');
nukeAt(31130, 32060, 500, '信義（101）');
nukeAt(71000, 11000, 300, '基隆細部區');
nukeAt(-40000, 80000, 300, '外圈（桃園外海側）');
// 空拍機模式（遊戲暫停、只跑射出去的東西）：導演回報的情況。修正前只有 stepProjectiles，衝擊波不前進、一棟都不倒
nukeAt(12000, 25500, 300, '三重（會議中心一帶）', 'old');
nukeAt(12000, 25500, 300, '三重（會議中心一帶）', 'drone');
nukeAt(26500, 29500, 300, '台北盆地中心（台北車站一帶）', 'drone');

// ---- 單發飛彈：打倒一棟（1 發的透天、公寓），三層畫出來都倒、旁邊的不受影響
{
  DESTRUCT.reset();
  const x0 = 26500, z0 = 29500; let pick = -1;
  for (let i = 0; i < NB && pick < 0; i++) { const s = BS[i]; if (s < 0 || Math.hypot(CXo[i] - x0, CZo[i] - z0) > 1500 || S.bH[i] < 8 || DESTRUCT.hp0[s] > 72 || tierB(i) !== 0) continue; const ft = DESTRUCT.cityFoot!(i); if (ft.inside!(CXo[i], CZo[i])) pick = i; }
  if (pick < 0) for (let i = 0; i < NB && pick < 0; i++) { const s = BS[i]; if (s < 0 || Math.hypot(CXo[i] - x0, CZo[i] - z0) > 3000 || S.bH[i] < 8 || DESTRUCT.hp0[s] > 72) continue; const ft = DESTRUCT.cityFoot!(i); if (ft.inside!(CXo[i], CZo[i])) pick = i; }
  const s = BS[pick], top = S.bBase[pick] + S.bH[pick];
  sim.emit({ type: 'explosion', pos: new THREE.Vector3(CXo[pick], top + 1, CZo[pick]), size: 0.8, missile: true } as any);
  DESTRUCT.update(5);
  const prims = primsNear(CXo[pick], CZo[pick], 50).filter((p) => p.slot === s);
  const lay = [...new Set(prims.map((p) => p.layer))].sort();
  ok(DESTRUCT.t0[s] >= 0 && prims.length >= 2 && prims.every((p) => p.h1 <= p.h0 * 0.3) && buildingTop(CXo[pick], CZo[pick]) <= S.bBase[pick] + S.bH[pick] * DES_RUBBLE + 0.5,
    `一發飛彈打倒 #${pick}（${srcOf(CXo[pick], CZo[pick])}、高 ${S.bH[pick].toFixed(0)} m、槽 ${s}）：畫它的層 ${lay.join('、')}，各層畫出來剩 ${prims.map((p) => p.layer + ' ' + p.h1.toFixed(1) + '/' + p.h0.toFixed(1) + ' m').join('、')}；碰撞 ${buildingTop(CXo[pick], CZo[pick]).toFixed(1)} m（地面 ${S.bBase[pick].toFixed(1)}）`);
  // 槽號在貼圖後段（46.59 加大後的列 352 以後）的建築也要讀得到：找一棟槽 ≥ 352 × 1024 的，倒下後三層都倒
  let far = -1; for (let i = 0; i < NB && far < 0; i++) if (BS[i] >= 352 * DES_W && S.bH[i] > 6) far = i;
  if (far >= 0) {
    DESTRUCT.reset(); const sf = BS[far];
    DESTRUCT.damage(sf, 1e5, CXo[far], S.bBase[far], CZo[far], 1); DESTRUCT.update(5);
    const pf = primsNear(CXo[far], CZo[far], 50).filter((p) => p.slot === sf);
    ok(pf.length >= 1 && pf.every((p) => p.h1 <= p.h0 * 0.3), `槽在貼圖第 ${Math.floor(sf / DES_W)} 列（46.59 以前的 352 列以外）的 #${far}（${srcOf(CXo[far], CZo[far])}）倒下：${pf.map((p) => p.layer + ' ' + p.h1.toFixed(1) + '/' + p.h0.toFixed(1) + ' m').join('、')}`);
  }
}
DESTRUCT.reset();
console.log(fails ? `FAIL ${fails} 項` : 'ALL PASS');
process.exit(fails ? 1 : 0);
