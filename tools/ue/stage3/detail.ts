// 第三關細部匯出：國際會議中心、情人橋（會倒的，各自一個網格）、高架和橋的路燈位置、燈塔的燈。用法（repo 根目錄）：
//   AZR_CANVAS=<裝了 @napi-rs/canvas 的資料夾> AZR_ASSETS=<素材> node tools/ue/run-ts.mjs tools/ue/stage3/detail.ts <輸出資料夾>
//   模型、貼圖都直接跑網頁版的 ConferenceView、Port03、Viaducts，不自己重寫一份
import { buildGround, eachMesh, Any } from './web';
import * as THREE from 'three';
import * as fs from 'fs';
import * as path from 'path';
import { createRequire } from 'module';
import { Mesh } from './out';
import { RANGE } from './range';
import { levelT64 } from './t64_level';
import { d03Struct } from '../../../src/world/d03Geo';
import { DESTRUCT } from '../../../src/world/destruct';
import { groundHeight } from '../../../src/world/terrain';
import { Viaducts } from '../../../src/render/Viaducts';
import { Port03 } from '../../../src/render/Port03';
import { ConferenceView } from '../../../src/render/ConferenceView';
import { M3_CENTER, M3_CENTER_YAW } from '../../../src/game/m3Geo';
import { BLD_HK } from '../../../src/world/bldScale';

const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const CELL = 4032;
interface Item { name: string; mat: string; x: number; y: number; z: number; tris: number }
const items: Item[] = [];
const uvOf = (g: THREE.BufferGeometry, i: number) => { const u = g.getAttribute('uv'); return u ? [u.getX(i), u.getY(i)] : [0, 0]; };

/** 一個網格的三角形放進 M（原點 (0, y0, 0) 之外的平移由 M.cx、cz 處理）；group ≥ 0 只取那一組 */
function put(M: Mesh, m: THREE.Mesh, W: THREE.Matrix4, y0: number, group: number, uv: (i: number) => number[], col: (i: number) => number[]) {
  const g = m.geometry, P = g.getAttribute('position'), N = g.getAttribute('normal'), I = g.getIndex(), NM = new THREE.Matrix3().getNormalMatrix(W), p = new THREE.Vector3(), n = new THREE.Vector3();
  const r = group >= 0 ? g.groups[group] : { start: 0, count: I ? I.count : P.count }, mp = new Map<number, number>();
  const id = (i: number) => {
    let k = mp.get(i); if (k !== undefined) return k;
    p.fromBufferAttribute(P, i).applyMatrix4(W); n.fromBufferAttribute(N, i).applyMatrix3(NM).normalize(); const c = col(i);
    mp.set(i, (k = M.vert(p.x, p.y - y0, p.z, n.x, n.y, n.z, uv(i), c[0], c[1], c[2], c[3]))); return k;
  };
  for (let t = r.start; t < r.start + r.count; t += 3) { const q = [0, 1, 2].map((e) => id(I ? I.getX(t + e) : t + e)); M.face(q[0], q[1], q[2]); }
}
const save = (name: string, mat: string, M: Mesh, y: number) => { const r = M.save(path.join(OUT, name + '.s3m')); items.push({ name, mat, x: M.cx, y, z: M.cz, tris: r.nt }); console.log(name, r.nt, '三角形'); };

function conference() {
  const { createCanvas, GlobalFonts } = createRequire(path.join(process.env.AZR_CANVAS!, 'x.js'))('@napi-rs/canvas');
  GlobalFonts.registerFromPath('/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', 'Noto Sans TC');
  Any(globalThis).document.createElement = () => createCanvas(8, 8);
  const v: any = new ConferenceView(new THREE.Scene(), Any({ smokeColumn() {} }));
  // 攔下每種材質的參數（反射率、打燈、玻璃、招牌）；材質本身用不到
  const P0 = v.mat.bind(v); v.mat = (o: any) => { const m = P0(o); m.userData.o = o; return m; };
  v.build();
  const gy = groundHeight(M3_CENTER.x, M3_CENTER.z), tex = new Map<any, string>(), T: Record<string, Mesh> = {}, mats: Record<string, { map?: string; emi?: string }> = {};
  v.root.position.set(M3_CENTER.x, 0, M3_CENTER.z); v.root.rotation.y = -M3_CENTER_YAW; v.root.scale.set(1, BLD_HK, 1);
  const png = (t: any, n: string) => { if (!t) return undefined; let k = tex.get(t.image); if (!k) { k = n; tex.set(t.image, k); fs.writeFileSync(path.join(OUT, k + '.png'), t.image.toBuffer('image/png')); } return k; };
  eachMesh(v.root, (m, W) => {
    if (m.name === 'confWingFar') return;
    const L = Array.isArray(m.material) ? m.material : [m.material];
    L.forEach((mt: any, k) => {
      const o = mt.userData.o, a = new THREE.Color(o.alb ?? 0xffffff).convertSRGBToLinear();
      // 沒有貼圖的併成一個；有貼圖的一張一個
      let key = 'Flat';
      if (o.map) { const n = [...tex.keys()].length, id = tex.get(o.map.image) ?? `T_Conf_${n}`; png(o.map, id); key = id.replace('T_Conf_', 'Tex'); mats[key] = { map: id, emi: png(o.emissiveMap, id + 'E') }; } else mats.Flat ??= {};
      const M = (T[key] ??= new Mesh(M3_CENTER.x, M3_CENTER.z)), win = v.winMats.includes(mt) ? 1 : 0, sky = o.emissive === 0x6b5a40 ? 1 : 0;
      // UV0＝貼圖、UV1＝（玻璃反射, 招牌內照）、UV2＝（窗燈強度, 天窗）；頂點色＝反射率、a＝夜間從地面往上打燈
      put(M, m, W, 0, Array.isArray(m.material) ? k : -1, (i) => [...uvOf(m.geometry, i), o.glass ?? 0, o.sign ?? 0, win, sky], () => [a.r, a.g, a.b, o.flood ?? 0]);
    });
  });
  for (const [k, M] of Object.entries(T)) save('Conf_' + k, k, M, gy);
  return { x: M3_CENTER.x, y: gy, z: M3_CENTER.z, mats, fires: v.fires.map((f: any) => ({ p: [f.p.x, f.p.y * BLD_HK, f.p.z], at: f.at, size: f.size })) };
}

/** 撞得到的外形：2 m 一格，每一格裡三角形佔的高度（中間空 3 m 以上就分開，底下可以穿過）→ [x, z, 半寬, 頂, 底] */
function columns(g: THREE.BufferGeometry, W: THREE.Matrix4) {
  const C = 2, H = new Map<string, number[][]>(), P = g.getAttribute('position'), ix = g.index, n = ix ? ix.count : P.count, v = [0, 1, 2].map(() => new THREE.Vector3());
  for (let t = 0; t < n; t += 3) {
    v.forEach((q, k) => q.fromBufferAttribute(P, ix ? ix.getX(t + k) : t + k).applyMatrix4(W));
    const m = Math.max(1, Math.ceil(Math.max(v[0].distanceTo(v[1]), v[0].distanceTo(v[2]), v[1].distanceTo(v[2])) / 0.8));
    for (let a = 0; a <= m; a++) for (let b = 0; b <= m - a; b++) {
      const u = a / m, w = b / m, x = v[0].x + (v[1].x - v[0].x) * u + (v[2].x - v[0].x) * w, y = v[0].y + (v[1].y - v[0].y) * u + (v[2].y - v[0].y) * w, z = v[0].z + (v[1].z - v[0].z) * u + (v[2].z - v[0].z) * w;
      const key = Math.floor(x / C) + ',' + Math.floor(z / C), L = H.get(key) || []; if (!L.length) H.set(key, L); const o = L.find((e) => y > e[0] - 3 && y < e[1] + 3); if (o) { o[0] = Math.min(o[0], y); o[1] = Math.max(o[1], y); } else L.push([y, y]);
    }
  }
  return [...H].flatMap(([k, L]) => { const [i, j] = k.split(',').map(Number); return L.map((e) => [(i + 0.5) * C, (j + 0.5) * C, C / 2, +e[1].toFixed(2), +e[0].toFixed(2)]); });
}

function port() {
  const p = new Port03(() => undefined); let lovers: any, wharf: any, light: any;
  eachMesh(p.group, (m, W) => {
    const g = m.geometry; g.computeBoundingBox(); const b = g.boundingBox!.clone().applyMatrix4(W);
    if (m.name === 'loversBridge') {
      const R = (DESTRUCT.regions as any[]).find((r) => r.name === 'lovers'), y = R.top - 60, M = new Mesh(R.cx, R.cz), c = g.getAttribute('color');
      put(M, m, W, y, -1, () => [0, 0, 0, 0], (i) => [c.getX(i), c.getY(i), c.getZ(i), 1]); save('Lovers', 'Lovers', M, y);
      const S = [136, -984.5], N = [187.5, -1289], L = Math.hypot(N[0] - S[0], N[1] - S[1]); lovers = { x: R.cx, y, z: R.cz, r: R.r, ax: [(N[0] - S[0]) / L, 0, (N[1] - S[1]) / L], boxes: columns(g, W) };
    }
    if (m.name === 'wharfLight') wharf = [(b.min.x + b.max.x) / 2, b.max.y - 2.9, (b.min.z + b.max.z) / 2];      // 燈室中心
    if (!m.name && b.max.y - b.min.y > 18 && b.max.y - b.min.y < 21 && b.max.x - b.min.x < 8) light = [(b.min.x + b.max.x) / 2, b.max.y - 3.5, (b.min.z + b.max.z) / 2];
  });
  return { lovers, lighthouses: [light, wharf].filter(Boolean) };
}

/** 路燈：位置照 M_S3Viaduct 的光圈（橫向 u＝±(半寬−1.5)、沿路右側 64k＋32、左側 64k；半寬小於 6 m 只有右側），直接從畫出來的路面三角形量，高度和路面一致 */
function lamps() {
  const via = new Viaducts(() => undefined), B = RANGE;
  via.prebuild(new THREE.Vector3((B[0] + B[2] + 1) / 2 * CELL, 500, (B[1] + B[3] + 1) / 2 * CELL), Math.hypot(B[2] - B[0] + 1, B[3] - B[1] + 1) * CELL / 2 + 3000);
  const G = 48, grid = new Map<string, number[]>(), T: number[] = [];      // T：路面三角形 xyz×3＋uv×3＋半寬
  const a = new THREE.Vector3(), roofs = [0, 2];
  eachMesh(via.group, (m, W) => {
    const P = m.geometry.getAttribute('position'), U = m.geometry.getAttribute('aUv'), Q = m.geometry.getAttribute('aPart'), I = m.geometry.getIndex(); if (!U || !Q) return;
    const n = (I ? I.count : P.count) / 3;
    for (let t = 0; t < n; t++) {
      const q = [0, 1, 2].map((e) => I ? I.getX(t * 3 + e) : t * 3 + e), pt = Math.floor(Q.getX(q[0]) + 1e-4); if (!roofs.includes(pt)) continue;
      const k = T.length / 17, p: number[] = [], u: number[] = []; for (const i of q) { a.fromBufferAttribute(P, i).applyMatrix4(W); p.push(a.x, a.y, a.z); u.push(U.getX(i), U.getY(i)); }
      T.push(...p, ...u, (Q.getX(q[0]) - pt) * 50, pt);
      const x0 = Math.floor(Math.min(p[0], p[3], p[6]) / G), x1 = Math.floor(Math.max(p[0], p[3], p[6]) / G), z0 = Math.floor(Math.min(p[2], p[5], p[8]) / G), z1 = Math.floor(Math.max(p[2], p[5], p[8]) / G);
      for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) { const key = i + ',' + j; let c = grid.get(key); if (!c) grid.set(key, (c = [])); c.push(k); }
    }
  });
  const bary = (px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => { const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(d) < 1e-9) return null; const u = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d, v = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d; return [u, v, 1 - u - v]; };
  const out: number[][] = [], seen = new Set<string>(), st = { all: 0, dup: 0, onRoad: 0, low: 0, short: 0, out: 0 };
  for (let k = 0; k < T.length / 17; k++) {
    const o = k * 17, hw = T[o + 15]; if (T[o + 16] !== 0) continue;
    const u = [T[o + 9], T[o + 11], T[o + 13]], v = [T[o + 10], T[o + 12], T[o + 14]], v0 = Math.min(...v), v1 = Math.max(...v);
    for (const sg of hw < 6 ? [1] : [1, -1]) {
      const U = sg * (hw - 1.5), off = sg > 0 ? 32 : 0;
      for (let q = Math.ceil((v0 - off) / 64); q * 64 + off <= v1; q++) {
        const V = q * 64 + off, w = bary(U, V, u[0], v[0], u[1], v[1], u[2], v[2]); if (!w || w.some((e) => e < -1e-4)) continue; st.all++;
        const at = (c: number) => w[0] * T[o + c] + w[1] * T[o + 3 + c] + w[2] * T[o + 6 + c], x = at(0), y = at(1), z = at(2), key = `${Math.round(x)},${Math.round(z)},${Math.round(y / 4)}`;
        if (seen.has(key)) { st.dup++; continue; } seen.add(key);
        const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL); if (ci < B[0] || ci > B[2] || cj < B[1] || cj > B[3]) { st.out++; continue; }
        // 橫向（往外）在世界裡的方向：∂(x,z)/∂u
        const du1 = u[1] - u[0], dv1 = v[1] - v[0], du2 = u[2] - u[0], dv2 = v[2] - v[0], D = du1 * dv2 - du2 * dv1;
        let ox = ((T[o + 3] - T[o]) * dv2 - (T[o + 6] - T[o]) * dv1) / D * sg, oz = ((T[o + 5] - T[o + 2]) * dv2 - (T[o + 8] - T[o + 2]) * dv1) / D * sg; const l = Math.hypot(ox, oz) || 1; ox /= l; oz /= l;
        // 桿子（往外 1.1 m，貼著護欄內側）落在另一條路的路面上就不放；上面有橋面就縮短，太矮不放
        const bx = x + ox * 1.1, bz = z + oz * 1.1; let bad = false, gap = 1e9;
        for (const c of grid.get(`${Math.floor(bx / G)},${Math.floor(bz / G)}`) || []) {
          const s = c * 17, b = bary(bx, bz, T[s], T[s + 2], T[s + 3], T[s + 5], T[s + 6], T[s + 8]); if (!b || b.some((e) => e < 0)) continue;
          const yy = b[0] * T[s + 1] + b[1] * T[s + 4] + b[2] * T[s + 7], uu = Math.abs(b[0] * T[s + 9] + b[1] * T[s + 11] + b[2] * T[s + 13]);
          if (Math.abs(yy - y) < 5 && T[s + 16] === 0 && uu < T[s + 15] - 0.8) { bad = true; break; }
          if (yy > y + 5) gap = Math.min(gap, yy - y);
        }
        if (bad) { st.onRoad++; continue; }
        let H = 12; if (gap < H + 4) { H = gap - 4; if (H < 7) { st.low++; continue; } st.short++; }      // 橋面板厚約 3 m
        out.push([x, y, z, Math.atan2(ox, oz), H, hw]);
      }
    }
  }
  console.log('路燈', out.length, JSON.stringify(st));
  // 檔案：'S3L1'、盞數（int32）；每盞 f32×6：UE 北、東、高（公尺）、往路內側的方向（弧度，UE yaw）、燈桿高、半寬
  const b = Buffer.alloc(8 + out.length * 24); b.write('S3L1', 0, 'latin1'); b.writeInt32LE(out.length, 4);
  out.forEach((p, i) => { const inN = Math.cos(p[3]), inE = -Math.sin(p[3]); [-p[2], p[0], p[1], Math.atan2(inE, inN), p[4], p[5]].forEach((q, k) => b.writeFloatLE(q, 8 + i * 24 + k * 4)); });
  fs.writeFileSync(path.join(OUT, 'stage3_lamps.bin'), b);
}

/** 燈桿（原點在路面、往路內側 +X 是 UE yaw 0；網格高 18 m，照燈位檔的桿高縮放；高架用 12 m【提案】，和主要道路一樣：18 m 從上面看燈頭會飄到路外）、遠景光點、倒塌的碎石 */
function parts() {
  const L = new Mesh(0, 0), I = new THREE.Matrix4(), steel = () => [0.2, 0.21, 0.21, 0], box = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => { const g = new THREE.BoxGeometry(sx, sy, sz); g.translate(x, y, z); return new THREE.Mesh(g); };
  // 網頁座標（東, 高, 南）；UE 的 +X（北）＝ −z。燈位在路邊往內 1.5 m，桿子在它外側 1.1 m
  const p = new THREE.CylinderGeometry(0.14, 0.26, 18, 6, 1, true); p.translate(0, 9, 1.1);
  put(L, new THREE.Mesh(p), I, 0, -1, () => [0, 0, 0, 0], steel);
  put(L, box(0.16, 0.16, 1.5, 0, 17.95, 0.4), I, 0, -1, () => [0, 0, 0, 0], steel);
  const head = box(0.7, 0.24, 1.3, 0, 18, -0.4), P = head.geometry.getAttribute('normal');
  put(L, head, I, 0, -1, () => [0, 0, 0, 0], (i) => P.getY(i) < -0.5 ? [0.8, 0.8, 0.8, 1] : [0.2, 0.21, 0.21, 0]);      // 底面發光
  save('Lamp_Pole', 'Pole', L, 0);
  const Q = new Mesh(0, 0); put(Q, new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0)), I, 0, -1, () => [0, 0, 0, 0], () => [1, 1, 1, 1]); save('Lamp_Glow', 'Glow', Q, 0);      // 燈頭光點：半徑 1 m 的二十面體（八面體靠近看是一塊白菱形），大小由 AzrStage3Detail 照距離放大
  const Z = new Mesh(0, 0); put(Z, new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8)), I, 0, -1, () => [0, 0, 0, 0], () => [1, 1, 1, 1]); save('Lamp_Halo', 'Halo', Z, 0);      // 光暈：半徑 1 m 的球，材質從中間往外淡
  // CollapseFx.ts 的石塊：二十面體的頂點各自亂推，平面著色
  const g0 = new THREE.IcosahedronGeometry(0.5, 0), pa = g0.getAttribute('position'), moved = new Map<string, number[]>(); let sd = 7; const rn = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < pa.count; i++) { const key = [pa.getX(i), pa.getY(i), pa.getZ(i)].map((v) => v.toFixed(3)).join(); let d = moved.get(key); if (!d) moved.set(key, (d = [0.65 + 0.55 * rn(), 0.65 + 0.55 * rn(), 0.65 + 0.55 * rn()])); pa.setXYZ(i, pa.getX(i) * d[0], pa.getY(i) * d[1], pa.getZ(i) * d[2]); }
  g0.computeVertexNormals(); const K = new Mesh(0, 0); put(K, new THREE.Mesh(g0), I, 0, -1, () => [0, 0, 0, 0], () => [1, 1, 1, 0]); save('Chunk', 'Chunk', K, 0);
}

console.log(levelT64(d03Struct().lines));      // 台64 的高度和 export.ts 同一套，路燈才站在路面上
const ground = buildGround(); for (const g of ground) g.geometry.dispose();
const conf = conference(), pt = port(); lamps(); parts();
fs.writeFileSync(path.join(OUT, 'detail.json'), JSON.stringify({ conference: conf, ...pt, items }, null, 1));
process.exit(0);
