/**
 * Hastur 的電漿殼：跑網頁版自己的 buildAircraftModel(HASTUR_DEF) 和 GameView.shellGeometry()，把殼沿法線先推好，寫成 hastur_shell.bin（AZF1，給 ue/Scripts/build_hastur.py）。
 *   網頁在著色器裡推（position + normal × uD）；Unreal 不准頂點位移，所以在這裡推好，大小一樣。原本的位置放在額外那三格，材質算閃爍要用
 *   AZR_ASSETS=<放 uav.glb、sf37.glb、stingray.glb 的資料夾> node tools/ue/run-ts.mjs tools/ue/planes/export-hastur-shell.ts <輸出資料夾>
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
  const THREE = await import('three'); console.warn = process.env.AZR_DEBUG ? console.error : noop; console.info = noop;
  const { loadExtraModels, extraModelState } = await import('../../../src/render/GltfModels'); const { buildAircraftModel } = await import('../../../src/render/models'); const { HASTUR_DEF } = await import('../../../src/game/D03Mission'); const { GameView } = await import('../../../src/render/GameView'); const { nozzlesFor } = await import('../../../src/render/Afterburner');
  globalThis.fetch = async (u: any) => { const b = fs.readFileSync(process.env.AZR_ASSETS + '/' + String(u).split('/').pop()!.split('?')[0]); return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; };
  await loadExtraModels(); if (extraModelState('uav') !== 'ok') throw new Error('uav.glb 沒讀到');
  const m: any = buildAircraftModel(HASTUR_DEF); m.group.updateMatrixWorld(true);
  const geo = (GameView as any).shellGeometry(m.group, new THREE.Matrix4().copy(m.group.matrixWorld).invert()); geo.computeBoundingBox(); const s = geo.boundingBox.getSize(new THREE.Vector3()), D = 0.1 * Math.max(s.x, s.y, s.z);
  const P = geo.attributes.position, N = geo.attributes.normal, I = geo.index, V = new Float32Array(P.count * 12);
  for (let i = 0; i < P.count; i++) { const p = [P.getX(i), P.getY(i), P.getZ(i)], n = [N.getX(i), N.getY(i), N.getZ(i)]; for (let k = 0; k < 3; k++) { V[i * 12 + k] = p[k] + n[k] * D; V[i * 12 + 3 + k] = n[k]; V[i * 12 + 8 + k] = p[k]; } V[i * 12 + 11] = 1; }
  const name = (t: string) => { const b = Buffer.alloc(64); b.write(t); return b; }, i32 = (...a: number[]) => { const b = Buffer.alloc(a.length * 4); a.forEach((x, k) => b.writeInt32LE(x, k * 4)); return b; }, f32 = (...a: number[]) => { const b = Buffer.alloc(a.length * 4); a.forEach((x, k) => b.writeFloatLE(x, k * 4)); return b; };
  fs.writeFileSync(process.argv[2] + '/hastur_shell.bin', Buffer.concat([Buffer.from('AZF1'), i32(1, 1), name('shell'), name(''), i32(0), f32(1, 1), name('shell'), i32(-1), f32(0, 0, 0, 0, 0, 0, 1), i32(0, 0, 0), f32(1, 0, 0), i32(0, 0), i32(P.count, I.count / 3, 1), i32(0, 0, I.count / 3), Buffer.from(V.buffer), Buffer.from(Uint32Array.from(I.array).buffer)]));
  console.log('電漿殼：頂點', P.count, '三角形', I.count / 3, '機身', s.toArray().map((v: number) => +v.toFixed(3)), '往外推', +D.toFixed(4), '（乘 scale', HASTUR_DEF.scale, '前）；噴口', JSON.stringify(nozzlesFor(HASTUR_DEF)), '翼尖', JSON.stringify((m.wingtips || []).map((o: any) => { const v = new THREE.Vector3(); o.getWorldPosition(v); return v.toArray(); })));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
