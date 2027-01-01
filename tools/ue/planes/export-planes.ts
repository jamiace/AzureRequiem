/**
 * 敵機、僚機的模型：跑網頁版自己的 buildAircraftModel()（舵面拆開、Su-57 的尾樑／鴨翼／空速管／噴嘴都照它處理），把結果寫成 planes.json＋planes.bin，給 make_planes.py。
 *   AZR_ASSETS=<放 su30.glb…、models.json 的資料夾> node tools/ue/run-ts.mjs tools/ue/planes/export-planes.ts <輸出資料夾>
 *   最後加 s2：只出第二關的無人機（uav.glb）和 RAVEN 1（sf37.glb），兩架都沒有可動部位；接著 make_planes.py 也加 --add，才不會蓋掉原本六種
 *   最後加 F-22,F-35：只出這兩架（玩家開的，導演給的可動模型）；make_planes.py 也加 --add。這兩架的關節、轉軸、行程直接照 models.json 的 rig，角色寫進表裡，角度由遊戲照 aircraftRig.ts 算
 *   舵面的轉軸不是抄表：真的給一次操縱量，量它轉到哪裡（正角度的意思同 models.ts 的規則）
 */
import * as fs from 'fs';
declare const process: any; declare const globalThis: any;
// GLTFLoader 在 node 裡要的瀏覽器東西：圖片不解碼（貼圖由 make_planes.py 直接從 glb 拿）
const noop = () => {};
class FakeImage { width = 1; height = 1; onload: any; onerror: any; l: any[] = []; _s = ''; addEventListener(t: string, f: any) { if (t === 'load') this.l.push(f); } removeEventListener() {} set src(v: string) { this._s = v; setTimeout(() => { this.onload?.(); for (const f of this.l) f.call(this); }, 0); } get src() { return this._s; } }
const ctx = new Proxy({}, { get: (_t, k) => k === 'createImageData' || k === 'getImageData' ? (...a: number[]) => { const [w, h] = a.length > 2 ? [a[2], a[3]] : a; return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; } : k === 'canvas' ? {} : () => ({ addColorStop: noop, width: 0 }), set: () => true });
const el = (t: string) => t === 'img' ? new FakeImage() : { style: {}, width: 1, height: 1, getContext: () => ctx, addEventListener: noop, append: noop, appendChild: noop, setAttribute: noop, toDataURL: () => '' };
Object.assign(globalThis, { self: globalThis, window: globalThis, Image: FakeImage, document: { createElement: el, createElementNS: (_n: string, t: string) => el(t), addEventListener: noop, body: {} }, location: { protocol: 'file:', search: '', href: '' }, addEventListener: noop, localStorage: { getItem: () => null, setItem: noop }, ProgressEvent: class {} });

(async () => {
  const THREE = await import('three');
  const { preloadModels, loadExtraModels, extraModelState } = await import('../../../src/render/GltfModels');
  const { buildAircraftModel } = await import('../../../src/render/models');
  const { AIRCRAFT } = await import('../../../src/data/aircraft');
  const { nozzlesFor } = await import('../../../src/render/Afterburner');
  const OUT = process.argv[2]; console.warn = process.env.AZR_DEBUG ? console.error : noop; const S2 = process.argv[3] === 's2'; const { UAV_DEF, RAVEN_DEF } = await import('../../../src/data/stingray');
  if (!S2) await preloadModels(); else { globalThis.fetch = async (u: any) => { const b = fs.readFileSync(process.env.AZR_ASSETS + '/' + String(u).split('/').pop()!.split('?')[0]); return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; }; await loadExtraModels(); if (extraModelState('uav') !== 'ok' || extraModelState('sf37') !== 'ok') throw new Error('uav.glb 或 sf37.glb 沒讀到'); }
  const ONLY = S2 ? '' : process.argv[3] || '', META = (await import('../../../assets/models/models.json')).default as any;
  const out: any = {}, chunks: Buffer[] = []; let at = 0;
  const put = (a: Float32Array | Uint32Array) => { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength), o = at; chunks.push(b); at += b.length; return o; };
  const still = { ctlPitch: 0, ctlRoll: 0, ctlYaw: 0, sweep: 0, throttle: 0, abVis: 0, alpha: 0, speed: 200, airbrake: 0, pos: { x: 0, y: 1000, z: 0 } };
  for (const id of S2 ? ['UAV', 'SF37'] : ONLY ? ONLY.split(',') : ['F/A-18', 'F-14', 'Su-30', 'Su-35', 'Su-47', 'Su-57']) {
    const def = S2 ? (id === 'UAV' ? UAV_DEF : RAVEN_DEF) : (AIRCRAFT as any)[id] || Object.values(AIRCRAFT).find((d: any) => d.shortName === id || d.name === id);
    const m: any = buildAircraftModel(def); m.update(still, 1, 0); m.group.updateMatrixWorld(true);
    // 會動的節點：給操縱量時姿勢會變的
    const all: any[] = []; m.group.traverse((o: any) => all.push(o)); const q0 = all.map((o) => o.quaternion.clone()); const mv = new Map<any, any>();
    const rig = META[def.gltf]?.rig?.parts && id !== 'F-14' ? new Map<string, any>(META[def.gltf].rig.parts.filter((p: any) => p.role !== 'fold').map((p: any) => [p.name, p])) : null;      // 主翼折疊遊戲裡用不到，併進機身
    if (rig) for (const o of all) if (rig.has(o.name)) mv.set(o, {});
    if (rig && [...mv.keys()].length !== rig.size) throw new Error(id + ' 的可動零件沒找齊');
    if (!rig) for (const [k, s] of [['pitch', { ctlPitch: 1 }], ['push', { ctlPitch: -1 }], ['roll', { ctlRoll: 1 }], ['yaw', { ctlYaw: 1 }], ['sweep', { sweep: 1 }]] as any) {
      for (let i = 0; i < 3; i++) m.update({ ...still, ...s }, 1, 0);
      all.forEach((o, i) => { const d = q0[i].clone().invert().multiply(o.quaternion); if (d.w < 0) d.set(-d.x, -d.y, -d.z, -d.w); const a = 2 * Math.acos(Math.min(1, d.w)); if (a < 1e-3) return; const n = Math.sin(a / 2); if (!mv.has(o)) mv.set(o, {}); mv.get(o)[k] = { deg: a * 180 / Math.PI, axis: [d.x / n, d.y / n, d.z / n] }; });
      for (let i = 0; i < 3; i++) m.update(still, 1, 0);
    }
    m.group.updateMatrixWorld(true);
    const inst = m.group.children.find((c: any) => c.children.length > 3) || m.group; const root = new THREE.Matrix4().copy(m.group.matrixWorld).invert();
    const nodes: any[] = [{ name: 'body', parent: -1, pos: [0, 0, 0], rest: [0, 0, 0, 1], move: null, meshes: [] }]; const idx = new Map<any, number>();
    const owner = (o: any) => { for (let q = o; q && q !== m.group; q = q.parent) if (idx.has(q)) return idx.get(q)!; return 0; };
    const frame = (i: number) => i ? nodes[i].obj.matrixWorld : m.group.matrixWorld;
    for (const o of all) if (mv.has(o)) {
      const p = owner(o.parent), M = new THREE.Matrix4().copy(frame(p)).invert().multiply(o.matrixWorld), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(); M.decompose(P, Q, S);
      if (Math.abs(S.x - 1) > 1e-6) throw new Error(id + ' ' + o.name + ' 有縮放'); idx.set(o, nodes.length); nodes.push({ name: o.name, parent: p, pos: P.toArray(), rest: Q.toArray(), move: mv.get(o), rig: rig?.get(o.name) || null, meshes: [], obj: o });
    }
    for (const o of all) {
      if (!o.isMesh || o.userData.proxy || !(o.material as any).isMeshStandardMaterial) continue; let vis = true; for (let q = o; q; q = q.parent) vis = vis && q.visible; if (!vis) continue;
      const g = o.geometry, n = owner(o), M = new THREE.Matrix4().copy(frame(n)).invert().multiply(o.matrixWorld), P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, V = new Float32Array(P.count * 8), NM = new THREE.Matrix3().getNormalMatrix(M), v = new THREE.Vector3();
      for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(M).toArray(V, i * 8); if (N) v.fromBufferAttribute(N, i).applyMatrix3(NM).normalize().toArray(V, i * 8 + 3); if (U) { V[i * 8 + 6] = U.getX(i); V[i * 8 + 7] = U.getY(i); } }
      const I = g.index ? Uint32Array.from({ length: g.index.count }, (_: any, i: number) => g.index.getX(i)) : Uint32Array.from({ length: P.count }, (_: any, i: number) => i);
      nodes[n].meshes.push({ mat: o.material.name, glass: !!o.material.userData.glass, metal: o.material.metalness, rough: o.material.roughness, own: [!!o.material.userData.skinOwnMetal, !!o.material.userData.skinOwnRough], opacity: o.material.opacity, alphaTest: o.material.alphaTest, nv: P.count, v: put(V), ni: I.length, i: put(I) });
    }
    const tips = (m.wingtips || []).map((o: any) => { o.updateWorldMatrix(true, false); const n = owner(o), M = new THREE.Matrix4().copy(frame(n)).invert().multiply(o.matrixWorld); return { node: n, pos: new THREE.Vector3().setFromMatrixPosition(M).toArray() }; });
    for (const n of nodes) delete n.obj;
    out[def.id || id] = { gltf: def.gltf, scale: def.scale, nodes, tips, noz: nozzlesFor(def), length: (def as any).length };
    console.log(id, def.id, def.gltf, '節點', nodes.map((n) => n.name + (n.move ? '(' + Object.keys(n.move).map((k) => k + n.move[k].deg.toFixed(0)).join(',') + ')' : '')).join(' '), '三角形', nodes.reduce((s, n) => s + n.meshes.reduce((t: number, x: any) => t + x.ni / 3, 0), 0));
  }
  fs.writeFileSync(OUT + '/planes.json', JSON.stringify(out)); fs.writeFileSync(OUT + '/planes.bin', Buffer.concat(chunks)); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
