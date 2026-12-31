// 第三關匯出：網頁版第三關（淡水～三重～板橋）→ Unreal 用的網格檔。用法（repo 根目錄；素材資料夾＝檔名照原始名稱放好的 R2 素材）：
//   AZR_ASSETS=<素材資料夾> node tools/ue/run-ts.mjs tools/ue/stage3/export.ts <素材資料夾> <輸出資料夾> [i0,j0,i1,j1]
//   先跑 node tools/ue/stage3/textures.mjs（解岸線距離圖、航照）
//   塊＝航照的 4,032 m 格（網頁座標 x、z）。範圍照導演 12-21：「一個淡水到三重、板橋那樣的範圍大小」；範圍外只有地面＋4 m 航照，沒有建築
import { buildGround, eachMesh, Any } from './web';
import * as THREE from 'three';
import * as fs from 'fs';
import * as path from 'path';
import { Mesh } from './out';
import { cutGround, loadSdf } from './ground';
import { saveHeights, saveRoofs } from './height';
import { boresIn, cutPortals } from './tunnel';
import { buildPortals, clipTube, detour, ERASED, gradeMesh, onSlope } from './portals';
import { levelT64, mainDy, onDeck, saveDesign, T64_ERASE, onMain, alongMain, joinStreets, addStreets, t64Decks, landTint } from './t64_level';
import { trimBuildings } from './trim_buildings';
import { D03_TUNNELS } from '../../../src/world/d03Tunnels';
import { dropOrphans } from './orphans';
import { Solid, regionOf } from './solid';
import { CityBuildings, cityChunkKeys } from '../../../src/render/Buildings';
import { Viaducts } from '../../../src/render/Viaducts';
import { Port03 } from '../../../src/render/Port03';
import { OuterRoads } from '../../../src/render/OuterRoads';
import { BodyWater03 } from '../../../src/render/BodyWater03';
import { loadD03Wlev } from '../../../src/world/d03Wlev';
import { d03Struct } from '../../../src/world/d03Geo';
import { M3_CENTER } from '../../../src/game/m3Geo';
import { DJ_BRIDGE } from '../../../src/world/d03Bridge';
import { terrainHeightSigned } from '../../../src/world/terrain';

const [ASSETS, OUT, BOX] = process.argv.slice(2);
const CELL = 4032, FAR = 16128, Q = CELL / 2;
export const RANGE = [-4, -3, 6, 10];      // 細緻範圍（塊號，含兩端）
const B = BOX ? BOX.split(',').map(Number) : RANGE, near = (i: number, j: number) => i >= B[0] && i <= B[2] && j >= B[1] && j <= B[3];
const WIDE = 58032;      // 任務允許飛到離原點 ±58 km
const nm = (i: number, j: number) => `${i}_${j}`.replace(/-/g, 'm'), T0 = Date.now();
const lap = (s: string) => console.log(((Date.now() - T0) / 1000).toFixed(1).padStart(6), s);
fs.mkdirSync(OUT, { recursive: true });
interface Item { name: string; kind: string; cx: number; cz: number; photo?: string; tris: number }
const items: Item[] = [];
class Tiles {
  m = new Map<string, Mesh & { photo?: string }>();
  constructor(public kind: string) {}
  get(key: string, cx: number, cz: number, photo?: string) { let q = this.m.get(key); if (!q) { q = new Mesh(cx, cz); q.photo = photo; this.m.set(key, q); } return q; }
  at(x: number, z: number): Mesh | null { const i = Math.floor(x / CELL), j = Math.floor(z / CELL); return near(i, j) ? this.get(nm(i, j), (i + 0.5) * CELL, (j + 0.5) * CELL) : null; }
  save() {
    let t = 0;
    for (const [k, q] of this.m) { if (!q.tri.length) continue; const name = `${this.kind}_${k}`, r = q.save(path.join(OUT, name + '.s3m')); t += r.nt; items.push({ name, kind: this.kind, cx: q.cx, cz: q.cz, photo: q.photo, tris: r.nt }); }
    lap(`${this.kind}：${this.m.size} 塊、${t} 個三角形`); this.m.clear();
  }
}
const photos = JSON.parse(fs.readFileSync(path.join(ASSETS, 'photo_list.json'), 'utf8')) as Record<string, string[]>;
const has = Object.fromEntries('qrfp'.split('').map((k) => [k, new Set(photos[k])]));

async function main() {
  lap(levelT64(d03Struct().lines)); for (const q of trimBuildings(d03Struct(), t64Decks(d03Struct().lines))) lap(q); saveDesign(path.join(OUT, 't64_design.json')); const S = loadSdf(path.join(ASSETS, 'coast_sdf.r8')), ground = buildGround(); lap('網頁版地形建好');
  // ---- 地面：每塊用得到的最細航照：0.5 m（p，2,016 m 一塊）→ 1.1 m（q）→ 2 m（r）→ 4 m（f）
  const G = new Tiles('G'), full = !BOX;
  // 每張航照四周多留幾公尺（網頁版 d03PhotoStream）：q、r 32 m、p 16 m、f 128 m
  const PAD: Record<string, number> = { q: 32, r: 32, p: 16, f: 128 };
  const tile = (key: string, x0: number, z0: number, size: number, photo?: string): Mesh => {
    const q = G.get(key, x0 + size / 2, z0 + size / 2, photo);
    if (!q.uvOf && photo) { const k = photo[0], S0 = { q: CELL, r: CELL, p: Q, f: FAR }[k]!, P = PAD[k], T = S0 + 2 * P, a = Math.floor((x0 + size / 2) / S0) * S0, c = Math.floor((z0 + size / 2) / S0) * S0; q.uvOf = (x, z) => [(x - a + P) / T, (z - c + P) / T]; }
    return q;
  };
  const pick = (x: number, z: number): Mesh | null => {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL);
    if (near(i, j)) {
      const a = Math.floor(x / Q), b = Math.floor(z / Q), p = `p_${nm(a, b)}`;
      if (has.p.has(p)) return tile('p' + nm(a, b), a * Q, b * Q, Q, p);
      const n = nm(i, j), t = has.q.has('q_' + n) ? 'q_' + n : has.r.has('r_' + n) ? 'r_' + n : `f_${nm(Math.floor(x / FAR), Math.floor(z / FAR))}`;
      return tile(n, i * CELL, j * CELL, CELL, t);
    }
    if (!full) return null;
    const lim = (v: number) => Math.min(3, Math.max(-4, Math.floor(v / FAR))), a = lim(x), b = lim(z), f = `f_${nm(a, b)}`;      // 本體最外面 288 m 用旁邊那張的邊，不另外載 17 張
    return tile('f' + nm(a, b), a * FAR, b * FAR, FAR, has.f.has(f) ? f : undefined);
  };
  const m = CELL, inBox = (x: number, z: number) => x > B[0] * CELL - m && x < (B[2] + 1) * CELL + m && z > B[1] * CELL - m && z < (B[3] + 1) * CELL + m;
  const st = cutGround(ground, S, pick, (x, z) => full || inBox(x, z)); let dug = 0, sl = 0; for (const q of G.m.values()) { sl += gradeMesh(q); dug += cutPortals(q); } lap(`觀音山隧道洞口的山坡 ${sl} 個三角形`); lap(`隧道洞口挖掉 ${dug} 個小三角形`); lap(`裁岸線：整片 ${st.full}、切開 ${st.cut}、岸壁 ${st.wall}`); G.save();
  lap(saveHeights(ground, S, [RANGE[0] * CELL, RANGE[1] * CELL, (RANGE[2] + 1) * CELL, (RANGE[3] + 1) * CELL], path.join(OUT, 'stage3_height.bin')));
  lap(saveHeights(ground, S, [-WIDE, -WIDE, WIDE, WIDE], path.join(OUT, 'stage3_height_far.bin'), 72));
  for (const g of ground) g.geometry.dispose();

  const ONLY = process.env.AZR_S3_ONLY;      // 只轉高架、隧道、街巷（不重做建築、港口）：GVUR（要換 stage3_solid.bin 的話要加 F：港口也撞得到）
  // ---- 建築：完整外形（網頁版 LOD1）；UV0＝牆面（沿牆、離地）、UV1＝（種子, 種類＋4×屋頂＋8×熄燈分類）、UV2＝（牆高, 塊內第幾棟）
  if (!ONLY || ONLY.includes('B')) {
    const T = new Tiles('B'), city: any = new CityBuildings(() => undefined), S3 = d03Struct(), ids = new Map<string, number>(), list: Record<string, number[]> = {};
    let n = 0;
    for (const key of cityChunkKeys()) {
      const [a, b] = key.split(',').map(Number); if (!near(Math.floor(a / 2), Math.floor(b / 2))) continue;
      const tile = nm(Math.floor(a / 2), Math.floor(b / 2)), M = T.at((a + 0.5) * Q, (b + 0.5) * Q)!;
      for (const _ of city.build(a, b, false)) { /* 一次建完 */ }
      const c = city.chunks.get(key), mesh = (c.l1 || c.l2) as THREE.Mesh, g = mesh.geometry, A = (k: string) => g.getAttribute(k).array as Float32Array;
      const P = A('position'), N = A('normal'), C = A('color'), L = A('aLoc'), I = A('aInfo'), D = A('aDes'); let id = ids.get(tile) || 0, last = -1;
      for (let v = 0; v < P.length / 3; v += 3) {
        const slot = D[v * 2]; if (slot !== last) { last = slot; id++; n++; (list[tile] ||= []).push(slot - 2); }
        const q = [0, 1, 2].map((e) => { const o = v + e; return M.vert(P[o * 3], P[o * 3 + 1], P[o * 3 + 2], N[o * 3], N[o * 3 + 1], N[o * 3 + 2], [L[o * 2], L[o * 2 + 1], I[o * 4], I[o * 4 + 1] + 4 * I[o * 4 + 2], I[o * 4 + 3], id], C[o * 3], C[o * 3 + 1], C[o * 3 + 2], 1); });
        M.face(q[0], q[1], q[2]);
      }
      ids.set(tile, id); g.dispose(); city.chunks.delete(key);
    }
    lap(`建築 ${n} 棟（資料共 ${S3.bCount.length}）`); T.save();
    fs.writeFileSync(path.join(OUT, 'building_slots.json'), JSON.stringify(list));
    lap(saveRoofs(S3, list, path.join(OUT, 'stage3_roofs.bin')));
  }

  // ---- 高架、橋、隧道口、龍騰、運動公園：同一套零件材質。UV0＝aUv、UV1＝（零件編號, 小數）、UV2＝沒用到
  const cam = new THREE.Vector3((B[0] + B[2] + 1) / 2 * CELL, 500, (B[1] + B[3] + 1) / 2 * CELL), rad = Math.hypot(B[2] - B[0] + 1, B[3] - B[1] + 1) * CELL / 2 + 3000;
  // wrap：沿路距離放在 UV0 的第幾個、多少公尺一輪（標線、路燈間距的公倍數）。Nanite 的 UV 只有 14 位元，幾公里長的路不摺回來虛線會變階梯
  const solid = new Solid(RANGE[0] * CELL, RANGE[1] * CELL, (RANGE[2] + 1) * CELL, (RANGE[3] + 1) * CELL);
  const put = (T: Tiles, mesh: THREE.Mesh, W: THREE.Matrix4, uv: (i: number) => number[], col: (i: number) => number[], one = false, wrap?: (i: number) => [number, number] | null, hard?: (i: number) => number, street?: (V: number[][]) => boolean) => {
    const g = mesh.geometry, P = g.getAttribute('position'), N = g.getAttribute('normal'), I = g.getIndex(), nt = (I ? I.count : P.count) / 3, NM = new THREE.Matrix3().getNormalMatrix(W), p = new THREE.Vector3(), n = new THREE.Vector3();
    let whole: Mesh | null | undefined; if (one) { g.computeBoundingBox(); g.boundingBox!.getCenter(p).applyMatrix4(W); whole = T.at(p.x, p.z); if (!whole) return; }
    const V: number[][] = []; for (let i = 0; i < P.count; i++) { p.fromBufferAttribute(P, i).applyMatrix4(W); n.fromBufferAttribute(N, i).applyMatrix3(NM).normalize(); V.push([p.x, p.y, p.z, n.x, n.y, n.z]); }
    const maps = new Map<Mesh, Map<string, number>>();
    for (let t = 0; t < nt; t++) {
      const q = [0, 1, 2].map((e) => I ? I.getX(t * 3 + e) : t * 3 + e), M = whole ?? T.at((V[q[0]][0] + V[q[1]][0] + V[q[2]][0]) / 3, (V[q[0]][2] + V[q[1]][2] + V[q[2]][2]) / 3); if (!M) continue;
      if (street && !street([V[q[0]], V[q[1]], V[q[2]]])) continue;
      if (hard) { const h = hard(q[0]); if (h >= 0) solid.tri(V[q[0]], V[q[1]], V[q[2]], h); }
      let mp = maps.get(M); if (!mp) maps.set(M, (mp = new Map()));
      const wr = wrap?.(q[0]), sh = wr ? Math.round(uv(q[0])[wr[0]] / wr[1]) * wr[1] : 0;
      const id = q.map((i) => { const key = i + '/' + sh; let k = mp!.get(key); if (k === undefined) { const v = V[i], c = col(i), w = uv(i); if (sh) w[wr![0]] -= sh; mp!.set(key, (k = M.vert(v[0], v[1], v[2], v[3], v[4], v[5], w, c[0], c[1], c[2], c[3] ?? 0))); } return k; });
      M.face(id[0], id[1], id[2]);
    }
  };
  // 淡江大橋的鋼索：網頁版是一直面向鏡頭的帶子，這裡換成六角的管子，半徑照網頁版的 CABLE_R＝0.9 m；顏色、夜間打燈和主塔（零件 6）同一套
  const cables = (T: Tiles, mesh: THREE.Mesh) => {
    const P = mesh.geometry.getAttribute('position'), O = mesh.geometry.getAttribute('aOther'), K = mesh.geometry.getAttribute('aCut'), a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), s = new THREE.Vector3(), u = new THREE.Vector3(), N = 6;
    let M: Mesh | null = null;
    for (let i = 0; i < P.count; i += 4) {
      a.fromBufferAttribute(P, i); b.fromBufferAttribute(O, i); d.subVectors(b, a).normalize(); s.set(d.z, 0, -d.x).normalize(); u.crossVectors(d, s); M ||= T.at(a.x, a.z); if (!M) return;
      const q: number[] = [];
      for (let k = 0; k < N; k++) { const c = Math.cos(k / N * 2 * Math.PI), e = Math.sin(k / N * 2 * Math.PI), n = [s.x * c + u.x * e, s.y * c + u.y * e, s.z * c + u.z * e]; for (const p of [a, b]) q.push(M.vert(p.x + n[0] * 0.9, p.y + n[1] * 0.9, p.z + n[2] * 0.9, n[0], n[1], n[2], [0, p.y, 6, 0, -(regionOf(K.getX(i)) + 256 * regionOf(K.getY(i))), Math.max(0, p.y)])); }
      for (let k = 0; k < N; k++) { const e = k * 2, f = ((k + 1) % N) * 2; M.face(q[e], q[e + 1], q[f + 1]); M.face(q[e], q[f + 1], q[f]); }
    }
  };
  const V = new Tiles('V'), L = new Tiles('L'), F = new Tiles('F'), skipped = new Map<string, number>(), skip = (m: THREE.Mesh) => skipped.set(m.name || '?', (skipped.get(m.name || '?') || 0) + 1);
  {
    const via: any = new Viaducts(() => undefined); via.prebuild(cam, rad);
    const box = [B[0] * CELL, B[1] * CELL, (B[2] + 1) * CELL, (B[3] + 1) * CELL], bores = boresIn(box); for (const bi of bores) if (!via.bores.has(bi)) for (const _ of via.boreJob(bi)) { /* 一次建完 */ }
    lap(`高架建好，隧道 ${bores.length} 管`);
    const P3 = (m: THREE.Mesh, W: THREE.Matrix4, i: number) => { const g = m.geometry, a = new THREE.Vector3().fromBufferAttribute(g.getAttribute('position'), i).applyMatrix4(W), b = new THREE.Vector3().fromBufferAttribute(g.getAttribute('normal'), i); return [a.x, a.y, a.z, b.x, b.y, b.z]; };
    const T0At = (m: THREE.Mesh, W: THREE.Matrix4, v: number) => { const q = [0, 1, 2].map((e) => P3(m, W, v + e)); return U.at((q[0][0] + q[1][0] + q[2][0]) / 3, (q[0][2] + q[1][2] + q[2][2]) / 3); };
    const BL = [0, 1].map((b) => { const P = D03_TUNNELS[b].pts; let s = 0; for (let k = 3; k < P.length; k += 3) s += Math.hypot(P[k] - P[k - 3], P[k + 1] - P[k - 2]); return s; });
    const U = new Tiles('U'), whole = (v: number) => Math.floor(v + 1e-4);
    eachMesh(via.group, (m, W) => {
      if (m.name === 'danjiangCables') return cables(V, m);
      const u = m.geometry.getAttribute('aUv'), p = m.geometry.getAttribute('aPart'), d = m.geometry.getAttribute('aDes'); if (!u || !p) return skip(m);
      if (m.name === 'tunnel03') {      // 隧道裡：UV0＝aUv、UV1＝（零件, 離路面多高）、UV2＝（沿隧道 0～888 一輪, 橫向）、顏色 rg＝隧道方向、b＝1 是裡面、a＝離洞口多遠（÷ 64 m）
        const bi = [0, 1].find((b) => via.bores.get(b)?.includes(m)) ?? -1, l = m.geometry.getAttribute('aTunL'), t = m.geometry.getAttribute('aTunD'), n = m.geometry.getAttribute('aTun');
        for (let v = 0; v < u.count; v += 3) {      // 沿隧道的距離每 888 m 摺回（12、37、4、2.4 m 的公倍數；Nanite 的 UV 只有 14 位元）
          const q = [v, v + 1, v + 2], k = whole(p.getX(v)), on = !!l && q.every((i) => l.getW(i) > 0.5), sh = on ? Math.round(l.getX(v) / 888) * 888 : 0, ax = k === 36 || k === 37 ? 1 : [28, 29, 38].includes(k) ? 0 : -1, M = T0At(m, W, v); if (!M) continue;
          if (on && bi >= 0) {      // 觀音山隧道：照洞口的坡面切
            const cl = clipTube(bi, BL[bi], q.map((i) => [l.getX(i), l.getY(i), l.getZ(i)]), k >= 39);
            if (cl.length !== 1 || cl[0].some((c, e) => c[e] !== 1)) {
              const V3 = q.map((i) => { const o = P3(m, W, i), w = [u.getX(i), u.getY(i)]; if (ax >= 0) w[ax] -= sh; return [...o.slice(0, 6), w[0], w[1], l.getZ(i), l.getX(i) - sh, l.getY(i), t.getX(i) * 0.5 + 0.5, t.getY(i) * 0.5 + 0.5, n.getX(i)]; });
              for (const T of cl) { const id = T.map((c) => { const a = V3[0].map((_, e) => V3[0][e] * c[0] + V3[1][e] * c[1] + V3[2][e] * c[2]); return M.vert(a[0], a[1], a[2], a[3], a[4], a[5], [a[6], a[7], k, a[8], a[9], a[10]], a[11], a[12], a[13] > 0 ? 1 : 0, Math.min(1, a[13] / 64)); }); M.face(id[0], id[1], id[2]); }
              continue;
            }
          }
          const id = q.map((i) => { const o = P3(m, W, i), w = [u.getX(i), u.getY(i)]; if (ax >= 0) w[ax] -= sh; return M.vert(o[0], o[1], o[2], o[3], o[4], o[5], [w[0], w[1], k, on ? l.getZ(i) : 0, on ? l.getX(i) - sh : 0, on ? l.getY(i) : 0], on ? t.getX(i) * 0.5 + 0.5 : 0.5, on ? t.getY(i) * 0.5 + 0.5 : 0.5, on && n.getX(i) > 0 ? 1 : 0, on ? Math.min(1, n.getX(i) / 64) : 0); });
          M.face(id[0], id[1], id[2]);
        }
        return;
      }
      put(V, m, W, (i) => [u.getX(i), u.getY(i), whole(p.getX(i)), p.getX(i) - whole(p.getX(i)), d ? regionOf(d.getX(i)) : 0, d ? d.getY(i) : 0], (i) => { if (whole(p.getX(i)) !== 0) return [1, 1, 1, 0]; const o = P3(m, W, i); return [1, 1, 1, landTint(o[0], o[1], o[2])]; }, false, (i) => { const k = whole(p.getX(i)); return [0, 2, 4, 5, 9, 17].includes(k) ? [1, 960] : k === 10 || k === 8 ? [0, 960] : null; }, (i) => d ? regionOf(d.getX(i)) : 0);
    });
    lap(`洞口、引道、標誌 ${buildPortals((x, z) => U.at(x, z), solid, (x, z) => V.at(x, z))} 個三角形`);
    U.save();
    V.save();
  }
  if (!ONLY || ONLY.includes("F")) {
    const port = new Port03(() => undefined);
    const c = new THREE.Color();
    eachMesh(port.group, (m, W, inst) => {
      if (/Lamps/.test(m.name)) return put(L, m, W, () => [0, 0], () => [1, 0.905, 0.745, 1], true);      // 吊車燈頭：夜裡才亮
      if (/101|loversBridge/.test(m.name)) return skip(m);      // 101 在範圍外；情人橋由「補第三關地標」那邊另外轉（會倒、有自己的打燈）
      const col = m.geometry.getAttribute('color'), aC = m.geometry.getAttribute('aC'), im = Any(m).instanceColor;
      if (im && inst >= 0) c.fromBufferAttribute(im, inst); else c.setRGB(1, 1, 1);
      if (aC) return put(F, m, W, (i) => [aC.getX(i), aC.getY(i), aC.getZ(i), aC.getW(i), 1], () => [1, 1, 1], false, undefined, () => 0);
      if (!col) return skip(m);
      put(F, m, W, () => [0, 0, 0, 0, 0], (i) => [col.getX(i) * c.r, col.getY(i) * c.g, col.getZ(i) * c.b, 1], inst >= 0, undefined, () => 0);
    });
    F.save(); L.save();
  }
  // ---- 街、巷（向量路面）：UV0＝（橫向, 沿路）、UV1＝（半寬, 到路口）、UV2.x＝單向；橋的結構進 F
  {
    const R: any = new OuterRoads(() => undefined, 'body'); for (let k = 0; k < 600 && !R.ready; k++) await new Promise((r) => setTimeout(r, 50));
    const T = new Tiles('R'), F2 = new Tiles('K'), deck = onDeck(d03Struct().lines), seen = new Set<number[]>(), sunk = new Set<number[]>(); let off = 0;
    // 街巷：台64 高架已經有路面的地方不再疊一層；洞口附近跟著新的山坡
    // 淡江大橋本身已經有橋面：街道資料裡同一條路（橋面高和貼水面各一份，連橋墩）不再疊一份，不然橋打斷了那裡還有路浮著
    const DJ = DJ_BRIDGE, dup = (x: number, y: number, z: number) => {
      let b = 80 * 80, at = -1; for (let i = 0; i < DJ.n; i++) { const d = (x - DJ.data[i * DJ.cols]) ** 2 + (z - DJ.data[i * DJ.cols + 1]) ** 2; if (d < b) { b = d; at = i; } }
      if (at <= 0 || at >= DJ.n - 1) return false; const g = terrainHeightSigned(x, z); return g < 1 || y > g + 4;
    };
    let dj = 0;
    const up = (v: number[]) => v[1] + (seen.has(v) ? 0 : mainDy(v[0], v[2], v[1], 1.5) ?? 0);      // 台64 路面調過高度的地方，地面道路跟著抬
    const gone: { p: Float32Array; hw: number }[] = [], onGone = (x: number, z: number) => gone.some((l) => { for (let k = 0; k + 3 < l.p.length; k += 2) { const dx = l.p[k + 2] - l.p[k], dz = l.p[k + 3] - l.p[k + 1], s = Math.max(0, Math.min(1, ((x - l.p[k]) * dx + (z - l.p[k + 1]) * dz) / (dx * dx + dz * dz || 1))); if (Math.hypot(x - l.p[k] - dx * s, z - l.p[k + 1] - dz * s) < l.hw) return true; } return false; });
    const street = (Q: number[][]) => {
      if (gone.length && onGone((Q[0][0] + Q[1][0] + Q[2][0]) / 3, (Q[0][2] + Q[1][2] + Q[2][2]) / 3)) { off++; return false; }
      { const c = [0, 1, 2].map((k) => (Q[0][k] + Q[1][k] + Q[2][k]) / 3); if (deck(c[0], c[1], c[2]) !== null) { const on = Q.filter((v) => sunk.has(v) || deck(v[0], up(v), v[2]) !== null).length; if (on === 0 || on === 3) { off++; return false; } } if (onMain(c[0], up([c[0], c[1], c[2]]), c[2])) { off++; return false; } if (dup(c[0], c[1], c[2])) { dj++; return false; } }
      const y = Q.map((v) => { if (seen.has(v)) return v[1]; const h = deck(v[0], up(v), v[2]); if (h !== null) { sunk.add(v); return h - 0.35; } return onSlope(v[0], up(v), v[2]); }); if (y.some((v) => v === null)) return false; Q.forEach((v, k) => { if (!seen.has(v)) { seen.add(v); v[1] = y[k]!; } }); return true;
    };
    if (R.ready) { lap(addStreets(R)); for (const l of R.lines) if (alongMain(l.p)) { gone.push(l); lap(`疊在台64 橋上的小路不畫：(${l.p[0].toFixed(0)}, ${l.p[1].toFixed(0)}) 到 (${l.p[l.p.length - 2].toFixed(0)}, ${l.p[l.p.length - 1].toFixed(0)})`); } lap(detour(R.lines)); lap(joinStreets(R.lines)); fs.writeFileSync(path.join(OUT, 'roads_erase.json'), JSON.stringify([...ERASED, ...T64_ERASE])); }
    if (!R.ready) console.warn('街道沒有讀到');
    else for (const key of R.chunks.keys()) {
      const g = R.build(key) as THREE.Object3D | null; if (!g) continue;
      eachMesh(g, (m, W) => { m.updateMatrixWorld(true); const u = m.geometry.getAttribute('aUv'), f = m.geometry.getAttribute('aInfo');
        if (u) put(T, m, W, (i) => [u.getX(i), u.getY(i), f.getX(i), Math.min(200, f.getY(i)), f.getZ(i)], () => [1, 1, 1], false, () => [1, 720], undefined, street); else put(F2, m, W, () => [0, 0, 0, 0, 0], () => [0.254, 0.25, 0.231, 1], false, undefined, () => 0, street); });
    }
    lap(`上面沒有路面的小橋護欄、橋墩不畫：${dropOrphans(T.m.values(), F2.m.values())} 個三角形`);
    lap(`街巷疊在台64 路面上、不畫的 ${off} 個三角形；淡江大橋重複的 ${dj} 個`); let fine = 0; for (const m of [...T.m.values(), ...F2.m.values()]) fine += gradeMesh(m, true); lap(`洞口一帶的街巷切細 ${fine} 個三角形`); T.save(); F2.save();
  }
  // ---- 內陸水面（河的上游段、湖、埤塘；海和大河是 Unreal 的海面，這裡不畫）
  if (!ONLY) {
    await loadD03Wlev(); const T = new Tiles('W'), w = new BodyWater03(new THREE.MeshBasicMaterial(), 'body');
    eachMesh(w.group, (m, W) => put(T, m, W, () => [], () => [1, 1, 1])); T.save();
  }
  lap(solid.save(path.join(OUT, 'stage3_solid.bin')));
  if (skipped.size) lap('沒有匯出：' + [...skipped].map(([k, v]) => k + '×' + v).join('、'));
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ range: B, conference: M3_CENTER, items }, null, 0)); lap('完成 ' + items.length + ' 個網格');
  process.exit(0);
}
void main();
