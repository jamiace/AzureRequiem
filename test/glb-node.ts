/**
 * 測試用：在 node 裡讀 GLB 的節點樹與頂點位置（不讀貼圖、材質只留名稱），給只需要幾何的測試用（例：vapor-test）。
 *   GLTFLoader 在 node 會卡在貼圖解碼，所以自己解析：節點的 TRS／矩陣、每個網格的 POSITION 與索引。
 */
import * as THREE from 'three';
declare const require: any;
const fs = require('fs');

const HIDE = /plume|flame|exhaust|afterburn/i;      // 同 GltfModels.ts：模型自帶的尾焰幾何會被隱藏

export function loadGlbNode(file: string): THREE.Group {
  const b = fs.readFileSync(file);
  const jl: number = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + jl).toString('utf8'));
  const binOff = 20 + jl + 8;
  const bin = b.subarray(binOff);
  const NC: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const read = (ai: number): { arr: Float32Array | Uint32Array; size: number } => {
    const a = j.accessors[ai], bv = j.bufferViews[a.bufferView], n = NC[a.type];
    const base = (bv.byteOffset || 0) + (a.byteOffset || 0);
    const ct = a.componentType, cs = ct === 5126 || ct === 5125 ? 4 : ct === 5123 || ct === 5122 ? 2 : 1;
    const stride = bv.byteStride || cs * n;
    const isIdx = n === 1;
    const out = isIdx ? new Uint32Array(a.count) : new Float32Array(a.count * n);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) {
      const o = base + i * stride + c * cs;
      let v: number;
      switch (ct) {
        case 5126: v = bin.readFloatLE(o); break;
        case 5125: v = bin.readUInt32LE(o); break;
        case 5123: v = bin.readUInt16LE(o); break;
        case 5122: v = bin.readInt16LE(o); break;
        case 5121: v = bin.readUInt8(o); break;
        default: v = bin.readInt8(o);
      }
      if (a.normalized && !isIdx) v = ct === 5123 ? v / 65535 : ct === 5122 ? Math.max(v / 32767, -1) : ct === 5121 ? v / 255 : Math.max(v / 127, -1);
      out[i * n + c] = v;
    }
    return { arr: out, size: n };
  };
  const meshObj = (mi: number, name: string): THREE.Object3D => {
    const m = j.meshes[mi];
    const parts = m.primitives.map((p: any) => {
      const g = new THREE.BufferGeometry();
      const P = read(p.attributes.POSITION);
      g.setAttribute('position', new THREE.BufferAttribute(P.arr, 3));
      if (p.indices !== undefined) g.setIndex(new THREE.BufferAttribute(read(p.indices).arr, 1));
      const matName = p.material !== undefined ? j.materials[p.material].name || '' : '';
      const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }); mat.name = matName;      // 雙面：射線從上往下打，模型有些面法線朝下
      const mesh = new THREE.Mesh(g, mat);
      if (HIDE.test(matName)) mesh.visible = false;
      return mesh;
    });
    if (parts.length === 1) { parts[0].name = name; return parts[0]; }
    const grp = new THREE.Group(); grp.name = name; for (const p of parts) grp.add(p); return grp;
  };
  const build = (ni: number): THREE.Object3D => {
    const n = j.nodes[ni];
    const o = n.mesh !== undefined ? meshObj(n.mesh, n.name || '') : new THREE.Object3D();
    o.name = n.name || '';
    if (n.matrix) { new THREE.Matrix4().fromArray(n.matrix).decompose(o.position, o.quaternion, o.scale); }
    else {
      if (n.translation) o.position.fromArray(n.translation);
      if (n.rotation) o.quaternion.fromArray(n.rotation);
      if (n.scale) o.scale.fromArray(n.scale);
    }
    for (const c of n.children || []) o.add(build(c));
    return o;
  };
  const root = new THREE.Group();
  for (const ni of j.scenes[j.scene || 0].nodes) root.add(build(ni));
  root.updateMatrixWorld(true);
  return root;
}
