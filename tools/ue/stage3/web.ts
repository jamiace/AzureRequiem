// 第三關匯出（1/2）：在 Node 裡把網頁版第三關的地形、建築、高架、港口、運動場、道路、水面照原本的程式建出來，不自己重寫一份
import '../stub-browser';
import * as THREE from 'three';
import { setTerrainMap } from '../../../src/world/terrain';
import { WorldView } from '../../../src/render/WorldView';
const G = globalThis as any;
G.document.createElementNS = () => new G.Image();
G.window ??= G; G.addEventListener ??= () => undefined;
G.requestAnimationFrame ??= (f: any) => setTimeout(f, 0);
G.Image = class { width = 0; height = 0; addEventListener() {} removeEventListener() {} set src(_v: string) {} };
const px = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
const ctx = () => new Proxy({ createImageData: px, getImageData: (_x: number, _y: number, w: number, h: number) => px(w, h) } as any, { get: (t, k) => k in t ? t[k] : () => ({ addColorStop() {} }), set: () => true });
G.document.createElement = () => { const c: any = { width: 0, height: 0, style: {} }; c.getContext = () => { const x = ctx(); return new Proxy(x, { get: (t, k) => k === 'canvas' ? c : t[k] }); }; return c; };
export const Any = (x: unknown) => x as any;

/** 本體地形（72 m 粗格 81 塊、36 m 細格）：直接跑 WorldView.buildIslands 的分塊建立，回傳畫出來的網格；d03GroundY 之後可用 */
export function buildGround(): THREE.Mesh[] {
  setTerrainMap('D03');
  const w: any = Object.create(WorldView.prototype), scene = new THREE.Scene();
  Object.assign(w, { scene, low: false, gndMeshes: [], groundMats: [], mirrorHide: [], islandsBuilt: false, islandGen: 0, islandObjs: [] });
  w.terrainMaterial = () => new THREE.MeshBasicMaterial(); w.surfMaterial = () => new THREE.MeshBasicMaterial(); w.d03LayerTextures = () => undefined; w.addTrees = () => undefined;
  w.buildIslands();
  const Q = w.patchQ; let k = 0;
  for (const P of Q.list) { const it = Q.doPatch(P); while (!it.next().done); if (++k % 20 === 0) console.log('地形', k, '/', Q.list.length); }
  return w.gndMeshes;
}
/** 一組網格的世界座標三角形（含實例化） */
export function eachMesh(root: THREE.Object3D, f: (m: THREE.Mesh, M: THREE.Matrix4, inst: number) => void) {
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const m = o as THREE.InstancedMesh; if (!m.isMesh || !m.geometry?.getAttribute('position')) return;
    if (m.isInstancedMesh) { const M = new THREE.Matrix4(); for (let i = 0; i < m.count; i++) { m.getMatrixAt(i, M); f(m, m.matrixWorld.clone().multiply(M), i); } }
    else f(m, m.matrixWorld, -1);
  });
}
