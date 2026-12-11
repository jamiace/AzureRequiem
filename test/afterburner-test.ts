// 46.66：後燃器尾焰（Blender 烘的貼圖＋軸向看板）。檢查：每種機型的噴口數、位置、大小；參數對推力、後燃器、高度連續；
//   材質旗標（加色、不寫深度、會被 VolumetricSky.adopt() 移到 FX_LAYER、patchFxMaterial 用得到的世界座標、regFx 距離分層）。
//   用法：node bundle.mjs test/afterburner-test.ts <out.cjs>，在工作目錄根目錄 node <out.cjs>
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { AIRCRAFT, AircraftDefinition } from '../src/data/aircraft';
import { UAV_DEF, RAVEN_DEF } from '../src/data/stingray';
import { NOZZLES, nozzlesFor, afterburnerParams, AbParams } from '../src/render/Afterburner';
import { AB_POS, AB_PART, AB_INDEX, AB_UV } from '../src/render/afterburnerMesh';
import { buildAircraftModel } from '../src/render/models';
import { fxObjects } from '../src/render/fxOrder';
import { AircraftState } from '../src/flight/FlightPhysics';

let fail = 0, pass = 0;
const ok = (c: boolean, msg: string) => { if (c) pass++; else { fail++; console.log('✗', msg); } };

// ---- 每種機型的噴口 ----
const EXPECT: Record<string, number> = { 'F/A-18': 2, 'F-22': 2, 'F-35': 1, 'F-14': 2, 'Su-30': 2, 'Su-35': 2, 'Su-47': 2, 'Su-57': 2, UAV: 2, SF37: 1 };
const defs: AircraftDefinition[] = [...Object.values(AIRCRAFT), UAV_DEF, RAVEN_DEF];
ok(defs.length === Object.keys(EXPECT).length, `機型數 ${defs.length} 應為 ${Object.keys(EXPECT).length}（新機型要加進 NOZZLES 與這個測試）`);
const fxSet = new Set<THREE.Object3D>();
const rows: string[] = [];
for (const def of defs) {
  ok(!!NOZZLES[def.id], `${def.id}：NOZZLES 沒有這個機型`);
  const nz = nozzlesFor(def);
  ok(nz.length === EXPECT[def.id], `${def.id}：噴口 ${nz.length} 具，應為 ${EXPECT[def.id]}`);
  const anchors = def.visualEffectsAnchors.engines;
  nz.forEach((n, i) => {
    ok(n.pos.every((v, k) => Math.abs(v - anchors[i][k]) < 1e-9), `${def.id}#${i}：噴口位置不是機體錨點`);
    ok(n.r === NOZZLES[def.id].r && n.r > 0.25 && n.r < 0.7, `${def.id}#${i}：噴口半徑 ${n.r}`);
  });
  if (nz.length === 2) ok(Math.abs(nz[0].pos[0] + nz[1].pos[0]) < 1e-6 && nz[0].pos[0] !== 0, `${def.id}：雙發的噴口要左右對稱`);
  if (nz.length === 1) ok(Math.abs(nz[0].pos[0]) < 1e-6, `${def.id}：單發的噴口在中線`);
  ok(nz.every((n) => n.flat === (def.id === 'F-22')), `${def.id}：只有 F-22 是二維噴嘴`);
  rows.push(`${def.id.padEnd(7)} ${String(nz.length)} 具  r=${nz[0].r.toFixed(2)} m${nz[0].flat ? '（二維）' : ''}  ${nz.map((n) => '(' + n.pos.join(', ') + ')').join(' ')}`);

  // 實際建出來的模型（節點測試沒有 glb：用程式建構的模型，尾焰同一段程式 finishModel）
  const model = buildAircraftModel(def);
  const meshes: THREE.Mesh[] = [];
  model.group.traverse((o) => { if (o.name === 'afterburner') meshes.push(o as THREE.Mesh); });
  ok(meshes.length === nz.length, `${def.id}：模型上的尾焰網格 ${meshes.length} 個，應為 ${nz.length}`);
  meshes.forEach((m, i) => {
    const p = m.position;
    ok(Math.abs(p.x - nz[i].pos[0]) < 1e-6 && Math.abs(p.y - nz[i].pos[1]) < 1e-6 && Math.abs(p.z - (nz[i].pos[2] + 0.05)) < 1e-6, `${def.id}#${i}：尾焰網格位置 ${p.toArray()} ≠ 噴口`);
    const mat = m.material as THREE.ShaderMaterial;
    ok(mat.blending === THREE.AdditiveBlending, `${def.id}：要加色混合`);
    ok(mat.depthWrite === false && mat.transparent === true && mat.depthTest !== false, `${def.id}：不寫深度、半透明、有深度測試`);
    // VolumetricSky.adopt() 的判斷：會被移到 FX_LAYER、接上 patchFxMaterial
    ok(mat.depthTest !== false && ((mat.transparent && mat.depthWrite === false) || mat.blending === THREE.AdditiveBlending), `${def.id}：adopt() 不會把它移到 FX_LAYER`);
    ok(!m.layers.isEnabled(4) && m.layers.isEnabled(0), `${def.id}：建立時不能自己移到 FX_LAYER（一般雲模式的鏡頭只看圖層 0）`);
    ok(mat.userData.fxPos === 'abW' && /\bvec3 abW;/.test(mat.vertexShader) && /}\s*$/.test(mat.vertexShader) && /}\s*$/.test(mat.fragmentShader), `${def.id}：patchFxMaterial 要用著色器裡的世界座標 abW`);
    ok(!/uLinOut/.test(mat.fragmentShader) && !/colorspace_fragment/.test(mat.fragmentShader), `${def.id}：交給 adopt() 補線性輸出`);
    ok(Math.abs(mat.uniforms.uRad.value - nz[i].r) < 1e-9, `${def.id}：材質的噴口半徑`);
    ok(mat.uniforms.uFlat.value === (nz[i].flat ? 1 : 0), `${def.id}：二維噴嘴旗標`);
    ok(m.frustumCulled === false, `${def.id}：頂點在著色器重排，要關視錐剔除`);
    fxSet.add(m);
  });
  ok(meshes.length < 2 || meshes[0].material === meshes[1].material, `${def.id}：同一架的引擎共用一個材質`);
  ok(meshes.length < 2 || meshes[0].geometry === meshes[1].geometry, `${def.id}：共用幾何`);

  // 推力、後燃器 → 顯示
  const st = new AircraftState(); st.pos.set(0, 3000, 0);
  st.throttle = 0; st.abVis = 0; model.update(st, 1 / 60, 1);
  ok(meshes.every((m) => !m.visible), `${def.id}：慢車、沒開後燃器時不顯示`);
  st.throttle = 1; st.abVis = 1; model.update(st, 1 / 60, 2);
  const u = (meshes[0].material as THREE.ShaderMaterial).uniforms;
  ok(meshes.every((m) => m.visible) && u.uMantle.value > 0.5 && u.uDiaGain.value > 0.2 && u.uLen.value > 6, `${def.id}：全後燃器時尾焰應該顯示（len=${u.uLen.value.toFixed(2)}）`);
}
const reg = new Set(fxObjects([]));
ok([...fxSet].every((m) => reg.has(m)), '尾焰網格都有 regFx（依距離分層）');
console.log('噴口表：\n  ' + rows.join('\n  '));

// ---- 參數連續（推力、後燃器、高度），AB 切掉時淡出 ----
const KEYS: (keyof AbParams)[] = ['len', 'wide', 'core', 'mantle', 'dry', 'diaGain', 'diaSpace', 'diaCount', 'flow', 'gain', 'halo'];
const LIP: Record<string, number> = { len: 40, wide: 2, core: 4, mantle: 4, dry: 4, diaGain: 3, diaSpace: 6, diaCount: 8, flow: 400, gain: 1, halo: 3 };
const num = (p: AbParams, k: keyof AbParams) => p[k] as number;
for (const r of [0.34, 0.5, 0.6]) for (const alt of [0, 3000, 10000]) for (const night of [0, 1]) {
  const h = 0.002;
  let worst = '', wv = 0;
  for (let a = 0; a <= 1 - h + 1e-9; a += 0.02) for (let t = 0; t <= 1 - h + 1e-9; t += 0.02) {
    const p0 = afterburnerParams(r, { throttle: t, ab: a, alt, night });
    for (const [dt, da] of [[h, 0], [0, h]]) {
      const p1 = afterburnerParams(r, { throttle: t + dt, ab: a + da, alt, night });
      for (const k of KEYS) { const d = Math.abs(num(p1, k) - num(p0, k)) / h / LIP[k]; if (d > wv) { wv = d; worst = `${k} t=${t.toFixed(2)} ab=${a.toFixed(2)}`; } }
    }
  }
  ok(wv <= 1, `r=${r} alt=${alt} night=${night}：參數不連續（最陡 ${worst}，${wv.toFixed(2)} 倍上限）`);
  // 高度也連續
  let wa = 0;
  for (let y = 0; y < 15000; y += 50) { const p0 = afterburnerParams(r, { throttle: 0.9, ab: 1, alt: y }), p1 = afterburnerParams(r, { throttle: 0.9, ab: 1, alt: y + 1 }); for (const k of KEYS) wa = Math.max(wa, Math.abs(num(p1, k) - num(p0, k)) / (num(p0, k) || 1)); }
  ok(wa < 0.01, `r=${r}：高度每公尺的變化 ${wa}`);
}
{
  const r = 0.5, P = (t: number, a: number, alt = 0) => afterburnerParams(r, { throttle: t, ab: a, alt });
  ok(P(1, 1).len > P(1, 0.5).len && P(1, 0.5).len > P(1, 0).len && P(1, 0).len > P(0.3, 0).len, '長度隨推力、後燃器增加');
  ok(P(1, 1).diaSpace > P(0.7, 1).diaSpace, '激波鑽石間距隨推力變大');
  ok(P(1, 1, 10000).diaSpace > P(1, 1, 0).diaSpace * 1.4, '激波鑽石間距隨高度變大');
  ok(P(1, 1, 10000).diaCount < P(1, 1, 0).diaCount && P(1, 1, 10000).diaGain < P(1, 1, 0).diaGain, '高空激波鑽石較少、較淡');
  ok(P(1, 1, 10000).wide > P(1, 1, 0).wide, '高空焰體較寬（欠膨脹）');
  const cut = P(1, 0), on = P(1, 0.002);
  ok(cut.mantle === 0 && cut.diaGain === 0 && cut.halo === 0 && on.mantle < 0.02 && on.diaGain < 0.01, 'AB 切掉：外焰、鑽石、光暈淡到 0');
  ok(!P(0, 0).visible && P(0.05, 0).dry === 0, '慢車：完全不顯示');
  const day = afterburnerParams(r, { throttle: 1, ab: 1, alt: 0, night: 0 }), nite = afterburnerParams(r, { throttle: 1, ab: 1, alt: 0, night: 1 });
  ok(day.gain < nite.gain && day.halo < nite.halo * 0.2, '白天壓低亮度、夜間機尾光暈較亮');
  ok(P(1, 1).len / r > 15 && P(1, 1).len / r < 30, '全後燃器的焰長約 20 倍噴口半徑');
}

// ---- Blender 匯出的網格 ----
{
  const n = AB_POS.length / 3;
  ok(AB_UV.length === n * 2 && AB_PART.length === n, '網格屬性長度一致');
  ok([0, 1, 2].every((p) => AB_PART.includes(p)), '網格有長條、圓盤、光暈三部分');
  ok(Math.max(...AB_INDEX) < n && AB_INDEX.length % 3 === 0, '索引有效');
  let zmin = 1, zmax = 0; for (let i = 0; i < n; i++) if (AB_PART[i] === 0) { zmin = Math.min(zmin, AB_POS[i * 3 + 2]); zmax = Math.max(zmax, AB_POS[i * 3 + 2]); }
  ok(zmin === 0 && zmax === 1, '長條沿軸 0→1');
  ok(n < 64, `頂點數 ${n}（每具引擎一次繪製）`);
}

console.log(`後燃器測試：${pass} 項通過，${fail} 項失敗`);
if (fail) process.exit(1);
