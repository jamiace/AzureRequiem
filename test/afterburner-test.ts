// 46.87：正後方多層圓盤（噴口內部＋激波鑽石環）：各層沿軸的位置與半徑、內部亮度隨推力與後燃器單調增加、側面著色器／參數／網格和 46.86 完全相同。
// 46.66：後燃器尾焰（Blender 烘的貼圖＋軸向看板）。檢查：每種機型的噴口數、位置、大小；參數對推力、後燃器、高度連續；
//   材質旗標（加色、不寫深度、會被 VolumetricSky.adopt() 移到 FX_LAYER、patchFxMaterial 用得到的世界座標、regFx 距離分層）。
//   用法：node bundle.mjs test/afterburner-test.ts <out.cjs>，在工作目錄根目錄 node <out.cjs>
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { AIRCRAFT, AircraftDefinition } from '../src/data/aircraft';
import { UAV_DEF, RAVEN_DEF } from '../src/data/stingray';
import { NOZZLES, nozzlesFor, afterburnerParams, AbParams, afterburnerMaterial, rearLayerLayout, REAR_RINGS, REAR_INNER_Z, REAR_RING_R0, REAR_RING_SHRINK, REAR_RING_FADE } from '../src/render/Afterburner';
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
  ok(u.uInner.value > 0.5 && u.uHeat.value > 0.5, `${def.id}：全後燃器時正後方噴口內部要亮（uInner=${u.uInner.value}）`);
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
  ok(n < 96, `頂點數 ${n}（每具引擎一次繪製）`);
  // 46.87：正後方的層：part 1、z = 層號（0 烘焙圓盤、1 噴口內部、2… 激波鑽石環），每層一個 ±1 的四邊形
  const lays = new Map<number, number[]>();
  for (let i = 0; i < n; i++) if (AB_PART[i] === 1) { const z = AB_POS[i * 3 + 2]; if (!lays.has(z)) lays.set(z, []); lays.get(z)!.push(i); }
  ok(lays.size === 2 + REAR_RINGS && [...Array(2 + REAR_RINGS).keys()].every((z) => lays.get(z)?.length === 4), `正後方的層 ${[...lays.keys()]}，應為 0～${1 + REAR_RINGS} 各一個四邊形`);
  ok([...lays.values()].every((vs) => vs.every((i) => Math.abs(Math.abs(AB_POS[i * 3]) - 1) < 1e-6 && Math.abs(Math.abs(AB_POS[i * 3 + 1]) - 1) < 1e-6)), '正後方各層是 ±1 的四邊形');
}

const sstep2 = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---- 46.87：側面完全沒變（著色器的側面段落、烘焙圓盤、光暈、共用開頭與結尾；網格前 42 個頂點；參數）----
{
  const fnv = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); };
  const cut = (s: string, a: string, b: string) => { const i = s.indexOf(a), j = s.indexOf(b, i); return i < 0 || j < 0 ? '' : s.slice(i, j + b.length); };
  const mat = afterburnerMaterial(0.5, false), VS = mat.vertexShader, FS = mat.fragmentShader;
  // 雜湊取自 46.86（23c5ffc）Afterburner.ts 的同一段原始碼
  const SIDE: [string, string, string, string, string][] = [
    ['側面長條（頂點）', VS, '  if (part < 0.5) {', '    abW = c + sd * position.x * hw;\n', 'f184dcb6'],
    ['烘焙圓盤與光暈（頂點）', VS, '    vec3 camR = vec3(viewMatrix[0][0]', '  gl_Position = projectionMatrix * viewMatrix * vec4(abW, 1.0);\n}', '33d1cef2'],
    ['共用開頭（頂點：軸、vAx、橫向寬度）', VS, '  float sc = length(modelMatrix[0].xyz);', '  float hw = 2.5 * uRad * uWide * sc;', 'ee08af0a'],
    ['側面長條（片段，含切換角度 0.62～0.97）', FS, '  if (vPart < 0.5) {', '    col *= smoothstep(0.0, 0.025, t);\n', 'f7471563'],
    ['烘焙圓盤（片段）', FS, '    vec3 r = texture2D(tRear, vUv).rgb;', '    col *= smoothstep(0.62, 0.97, vAx) * 0.8;                           // 只有鏡頭在後方\n', 'a4e5be9f'],
    ['光暈與結尾（片段：亮度、閃爍、柔和上限）', FS, '    vec2 q = vUv * 2.0 - 1.0; float d2 = dot(q, q);', '  gl_FragColor = vec4(col, 1.0);\n}', '9080ef9a'],
    ['外焰顏色、閃爍（片段）', FS, 'vec3 mantleCol(float t) {', '  float flick = 0.92 + 0.08 * sin(tm * 53.0) * sin(tm * 31.7 + 1.3);\n', '13dbc986'],
  ];
  for (const [name, src, a, b, h] of SIDE) ok(fnv(cut(src, a, b)) === h, `${name}：著色器和 46.86 不同（${fnv(cut(src, a, b))}）`);
  const f5 = (a: ArrayLike<number>, k: number) => Array.from(a).slice(0, k).map((v) => +v.toFixed(5));
  ok(fnv(JSON.stringify([f5(AB_POS, 126), f5(AB_UV, 84), f5(AB_PART, 42), f5(AB_INDEX, 108)])) === 'ef9ca9d5', '網格前 42 個頂點（長條、烘焙圓盤、光暈）和 46.86 不同');
  // 側面的參數：46.86 的 afterburnerParams 原樣凍結在這裡，所有舊欄位逐一完全相等
  const cl = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const old = (r: number, i: { throttle: number; ab: number; alt: number; night?: number }) => {
    const thr = cl(i.throttle), ab = cl(i.ab), fl = 1, fa = 1, night = cl(i.night ?? 0);
    const altK = cl(1 - Math.exp(-Math.max(0, i.alt) / 8500));
    const abE = Math.pow(ab, 1.25), ign = Math.sin(Math.PI * ab);
    const dryLen = r * (2.4 + 5.0 * thr);
    const abLen = r * 20 * fl * (1 + 0.25 * altK);
    const len = dryLen + Math.max(0, abLen - dryLen) * abE;
    const wide = (1 + 0.12 * ab + 0.35 * altK * ab) * (1 + 0.2 * ign);
    const dry = fa * 0.4 * sstep2(0.12, 1, thr) * (1 - ab);
    const core = fa * (0.22 * sstep2(0.5, 1, thr) * (1 - ab) + ab * (0.85 + 0.15 * thr));
    const mantle = fa * Math.pow(ab, 0.8) * (0.75 + 0.25 * thr);
    const diaSpace = r * 2 * (0.75 + 0.6 * thr + 0.25 * ab) * (1 + 0.9 * altK);
    const diaCount = (1.5 + 3.5 * thr * ab) * (1 - 0.35 * altK);
    const diaGain = fa * ab * (0.45 + 0.55 * thr) * (1 - 0.4 * altK);
    const flow = 60 + 140 * thr + 220 * ab;
    const gain = 0.62 + 0.38 * night;
    const halo = fa * ab * (0.1 + 0.9 * night);
    const haloR = r * 7;
    return { len, wide, core, mantle, dry, diaGain, diaSpace, diaCount, flow, gain, halo, haloR, visible: core + mantle + dry + halo > 0.003 } as Record<string, number | boolean>;
  };
  let diff = 0, cnt = 0;
  for (const r of [0.34, 0.5, 0.6]) for (const alt of [0, 4000, 12000]) for (const night of [0, 0.5, 1]) for (let t = 0; t <= 1.0001; t += 0.05) for (let a = 0; a <= 1.0001; a += 0.05) {
    const o = old(r, { throttle: t, ab: a, alt, night }), p = afterburnerParams(r, { throttle: t, ab: a, alt, night }) as unknown as Record<string, number | boolean>;
    for (const k of Object.keys(o)) { cnt++; if (o[k] !== p[k]) diff++; }
  }
  ok(diff === 0, `側面參數和 46.86 不同：${diff}／${cnt} 項`);
  console.log(`側面不變：著色器 ${SIDE.length} 段雜湊相同、網格前 42 頂點相同、參數 ${cnt} 項逐一相等（差 ${diff}）`);
}

// ---- 46.87：正後方各層沿軸的位置與半徑 ----
{
  const VS = afterburnerMaterial(0.5, false).vertexShader;
  ok(afterburnerMaterial(0.5, false).fragmentShader.includes(`smoothstep(${REAR_RING_FADE[0].toFixed(1)}, ${REAR_RING_FADE[1].toFixed(1)}, vRz`) && VS.includes(`zc = ${REAR_INNER_Z} * uRad`) && VS.includes('zc = (k + 0.5) * uDiaSpace') && VS.includes(`R = uRad * ${REAR_RING_R0} * (1.0 - ${REAR_RING_SHRINK} * k)`), '頂點著色器的層排法要和 rearLayerLayout 同一組常數');
  for (const r of [0.34, 0.5, 0.6]) for (const alt of [0, 10000]) for (const t of [0.6, 1]) {
    const p = afterburnerParams(r, { throttle: t, ab: 1, alt }), L = rearLayerLayout(r, p);
    const rings = L.filter((l) => l.kind === 'ring'), inner = L[0];
    ok(L.length === 1 + REAR_RINGS && inner.kind === 'inner' && inner.R === r && inner.z >= 0 && inner.z < 0.1 * r, `r=${r}：噴口內部在出口面、半徑 = 噴流半徑`);
    ok(rings.every((g, i) => i === 0 || g.z > rings[i - 1].z), `r=${r}：激波鑽石環沿軸往後排`);
    ok(rings.every((g, i) => Math.abs(g.z - (i + 0.5) * p.diaSpace) < 1e-9), `r=${r}：環在每格鑽石的中央（和側面的馬赫盤同位置）`);
    ok(rings.every((g, i) => i === 0 || g.R < rings[i - 1].R) && rings.every((g) => g.R > 0.8 * r && g.R < 1.3 * r), `r=${r}：環的半徑各不相同、往後略收（${rings.map((g) => (g.R / r).toFixed(2)).join('、')} 倍噴口半徑）`);
    ok(rings[0].z - inner.z > 0.5 * r, `r=${r}：第一個環和噴口內部之間要有縱深（視差）`);
    // 看得到的環：衰減和側面激波鑽石相同，超出焰體尾端的淡掉（和著色器同一條式子）
    const wOf = (g: { k: number; z: number }) => Math.exp(-(g.k + 0.5) / p.diaCount) * (1 - sstep2(p.diaCount, p.diaCount + 1.2, g.k + 0.5)) * (1 - sstep2(REAR_RING_FADE[0], REAR_RING_FADE[1], g.z / p.len));
    const lit = rings.filter((g) => wOf(g) > 0.05);
    ok(lit.length >= 2 && rings.every((g) => g.z < p.len || wOf(g) === 0), `r=${r} alt=${alt} t=${t}：看得到的環 ${lit.length} 個（至少 2 個才有縱深），焰體外的環要全暗`);
    if (r === 0.5 && t === 1) console.log(`正後方各層（r=0.5、全後燃器、高度 ${alt}）：` + L.map((l) => `${l.kind === 'inner' ? '內部' : '環' + l.k} z=${l.z.toFixed(2)} R=${l.R.toFixed(2)}`).join('、') + `；看得到 ${lit.length} 環，焰長 ${p.len.toFixed(1)} m`);
  }
  const p0 = afterburnerParams(0.5, { throttle: 1, ab: 1, alt: 0 }), p1 = afterburnerParams(0.5, { throttle: 1, ab: 1, alt: 10000 });
  ok(rearLayerLayout(0.5, p1)[1].z > rearLayerLayout(0.5, p0)[1].z * 1.4, '高空時環的間距變大（和側面鑽石一致）');
}

// ---- 46.87：噴口內部亮度、熱擾動：隨推力、後燃器單調增加，對高度、夜晚連續；慢車為 0 ----
{
  let mono = 0, monoAb = 0, jump = 0, visBad = 0;
  for (const r of [0.34, 0.5]) for (const alt of [0, 5000, 12000]) for (const night of [0, 1]) for (let a = 0; a <= 1.0001; a += 0.05) for (let t = 0; t < 1; t += 0.01) {
    const P = (tt: number, aa: number) => afterburnerParams(r, { throttle: tt, ab: aa, alt, night });
    const p = P(t, a), pt = P(t + 0.01, a), pa = P(t, Math.min(1, a + 0.01));
    if (pt.inner < p.inner - 1e-12 || pt.heat < p.heat - 1e-12) mono++;
    if (pa.inner < p.inner - 1e-12 || pa.heat < p.heat - 1e-12) monoAb++;
    if (Math.abs(pt.inner - p.inner) > 0.05 || Math.abs(pa.inner - p.inner) > 0.05) jump++;
    if (p.inner > 0.01 && !p.visible) visBad++;
  }
  ok(mono === 0, `噴口內部亮度要隨推力單調增加（${mono} 處下降）`);
  ok(monoAb === 0, `噴口內部亮度要隨後燃器單調增加（${monoAb} 處下降）`);
  ok(jump === 0, `噴口內部亮度要連續（${jump} 處跳動）`);
  ok(visBad === 0, `噴口內部有亮度時尾焰一定要顯示（${visBad} 處）`);
  const P = (t: number, a: number, alt = 0, night = 0) => afterburnerParams(0.5, { throttle: t, ab: a, alt, night });
  ok(P(0, 0).inner === 0 && P(0.1, 0).inner === 0 && P(0, 0).heat === 0, '慢車：噴口內部不亮');
  ok(P(0.5, 0).inner > 0.05 && P(1, 0).inner > P(0.5, 0).inner && P(1, 1).inner > 2 * P(1, 0).inner, '軍用推力有暗光、後燃器白熱明顯更亮');
  ok(P(1, 1, 0, 1).inner > P(1, 1, 0, 0).inner && P(1, 1, 10000).inner > P(1, 1, 0).inner, '夜間、高空的噴口內部較顯眼');
  let wa = 0; for (let y = 0; y < 15000; y += 50) wa = Math.max(wa, Math.abs(P(0.9, 1, y + 1).inner - P(0.9, 1, y).inner) / P(0.9, 1, y).inner);
  ok(wa < 0.01, `噴口內部亮度對高度連續（每公尺 ${wa}）`);
  const fa0 = afterburnerParams(0.5, { throttle: 1, ab: 1, alt: 0, flameAlpha: 0 });
  ok(fa0.inner === 0 && fa0.heat === 0, 'flameAlpha = 0：噴口內部也一起淡掉');
  console.log(`噴口內部亮度 inner：慢車 ${P(0.1, 0).inner}、半推力 ${P(0.5, 0).inner.toFixed(3)}、軍用 ${P(1, 0).inner.toFixed(3)}、後燃器 ${P(1, 1).inner.toFixed(3)}、夜間後燃器 ${P(1, 1, 0, 1).inner.toFixed(3)}`);
}

console.log(`後燃器測試：${pass} 項通過，${fail} 項失敗`);
if (fail) process.exit(1);
