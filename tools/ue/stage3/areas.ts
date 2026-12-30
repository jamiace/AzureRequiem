// 第三關匯出：機場鋪面、運動場、台北港鋪面。直接跑網頁版的 Airports03、SportsFields03、WorldView，不另外寫一份。用法（先跑過 export.ts）：
//   AZR_ASSETS=<素材資料夾> node tools/ue/run-ts.mjs tools/ue/stage3/areas.ts <素材資料夾> <輸出資料夾>
//   A_*.s3m  機場：UV0＝（橫向 u, 沿線 v，每 960 m 摺回）、UV1＝（半寬, 種類 0 跑道 1 滑行道 2 停機坪）、UV2.x＝離跑道近的那一頭幾公尺（最多 2,000）
//   S_*.s3m  運動場：一塊＝底下地面那一張航照。UV0＝場地裡的位置（真實公尺；棒球場是以本壘為原點、朝投手的位置）、UV1＝（長、寬的一半）、UV2＝（離邊界, 種類）、色 r＝跑道寬 ÷ 16、g＝內圈另有球場
//   S3_Port.png  台北港鋪面，16 m 一格（岸線距離原圖是 20 m 一格）：R＝（離水邊公尺＋12）× 4、G＝是不是鋪面、B＝吊車光圈 ÷ 2、A＝港口燈 ÷ 2；範圍寫在 areas.json
import { buildGround, eachMesh } from './web';
import * as THREE from 'three';
import * as fs from 'fs';
import * as path from 'path';
import { deflateSync } from 'zlib';
import { Mesh } from './out';
import { loadSdf, sdfAt } from './ground';
import { Airports03 } from '../../../src/render/Airports03';
import { loadSports } from '../../../src/render/SportsFields03';
import { d03GroundY } from '../../../src/render/d03Ground';
import { terrainHeightSigned, visualHeight } from '../../../src/world/terrain';
import { Port03 } from '../../../src/render/Port03';
import { U_D3CR, U_D3CRN } from '../../../src/render/d03Tex';
import { PL, PL_HALF, loadPortLight } from '../../../src/world/d03PortLight';
import { OUTER } from '../../../src/world/d03Outer';

const [ASSETS, OUT] = process.argv.slice(2), CELL = 4032, Q = CELL / 2, FAR = 16128, HALF = 64800, R = [-4, -3, 6, 10];      // R：細緻範圍，和 export.ts 的 RANGE 一樣
const nm = (i: number, j: number) => `${i}_${j}`.replace(/-/g, 'm'), T0 = Date.now(), lap = (s: string) => console.log(((Date.now() - T0) / 1000).toFixed(1).padStart(6), s);
const photos = JSON.parse(fs.readFileSync(path.join(ASSETS, 'photo_list.json'), 'utf8')) as Record<string, string[]>, has = Object.fromEntries('qrfp'.split('').map((k) => [k, new Set(photos[k])]));
interface Item { name: string; kind: string; cx: number; cz: number; photo?: string; box?: number[]; tris: number }
const items: Item[] = [], enc = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;      // 存檔會做 sRGB 編碼，數值先反過來
/** 這一點的地面用哪張航照（和 export.ts 的 pick 一樣）：名字、左上角、邊長、四周多留 */
function photoAt(x: number, z: number): { key: string; cx: number; cz: number; photo: string; box: number[] } | null {
  const i = Math.floor(x / CELL), j = Math.floor(z / CELL), mk = (k: string, a: number, b: number, S: number, P: number) => ({ key: k, cx: (a + 0.5) * S, cz: (b + 0.5) * S, photo: k, box: [a * S - P, b * S - P, S + 2 * P] });
  if (i >= R[0] && i <= R[2] && j >= R[1] && j <= R[3]) {
    const a = Math.floor(x / Q), b = Math.floor(z / Q); if (has.p.has('p_' + nm(a, b))) return mk('p_' + nm(a, b), a, b, Q, 16);
    if (has.q.has('q_' + nm(i, j))) return mk('q_' + nm(i, j), i, j, CELL, 32); if (has.r.has('r_' + nm(i, j))) return mk('r_' + nm(i, j), i, j, CELL, 32);
  }
  const l = (v: number) => Math.min(3, Math.max(-4, Math.floor(v / FAR))), a = l(x), b = l(z); return has.f.has('f_' + nm(a, b)) ? mk('f_' + nm(a, b), a, b, FAR, 128) : null;
}
function png(file: string, w: number, h: number, rgb: Uint8Array) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }), crc = (b: Buffer) => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t, 'latin1'), d]), o = Buffer.alloc(8); o.writeUInt32BE(d.length, 0); const e = Buffer.alloc(4); e.writeUInt32BE(crc(b), 0); return Buffer.concat([o.subarray(0, 4), b, e]); };
  const H = Buffer.alloc(13); H.writeUInt32BE(w, 0); H.writeUInt32BE(h, 4); H[8] = 8; H[9] = 6; const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) Buffer.from(rgb.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', H), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
function save(kind: string, tiles: Map<string, { m: Mesh; photo?: string; box?: number[] }>) {
  let t = 0; for (const f of fs.readdirSync(OUT)) if (new RegExp(`^${kind}_.*\\.s3m$`).test(f)) fs.unlinkSync(path.join(OUT, f));
  for (const [k, q] of tiles) { if (!q.m.tri.length) continue; const name = `${kind}_${k}`, r = q.m.save(path.join(OUT, name + '.s3m')); t += r.nt; items.push({ name, kind, cx: q.m.cx, cz: q.m.cz, photo: q.photo, box: q.box, tris: r.nt }); }
  lap(`${kind}：${tiles.size} 塊、${t} 個三角形`);
}

async function main() {
  const S = loadSdf(path.join(ASSETS, 'coast_sdf.r8')), ground = buildGround(); lap('網頁版地形建好');
  // ---- 台北港：地形網格頂點上「港區鋪面」的比例（aW2.x），畫進 16 m 一格的圖
  {
    const G = 16, tri: number[][] = []; let b = [1e9, 1e9, -1e9, -1e9];
    for (const m of ground) {
      const w = m.geometry.getAttribute('aW2'), P = m.geometry.getAttribute('position'), I = m.geometry.getIndex()!; if (!w) continue; m.updateMatrixWorld(true); const e = m.matrixWorld.elements;
      for (let t = 0; t < I.count; t += 3) {
        const q = [0, 1, 2].map((k) => I.getX(t + k)), k = q.map((i) => w.getX(i)); if (Math.max(...k) <= 0.3) continue;
        const T = q.flatMap((i, n) => [P.getX(i) + e[12], P.getZ(i) + e[14], k[n]]); if (Math.min(T[0], T[3], T[6]) >= -3000 || Math.min(T[0], T[3], T[6]) < R[0] * CELL) continue;      // 網頁版只在 x < −3000 換；細緻範圍西邊以外（林口、桃園）離起飛的地方 16 km 以上，留航照
        tri.push(T); for (let n = 0; n < 9; n += 3) b = [Math.min(b[0], T[n]), Math.min(b[1], T[n + 1]), Math.max(b[2], T[n]), Math.max(b[3], T[n + 1])];
      }
    }
    const x0 = Math.floor(b[0] / G - 2) * G, z0 = Math.floor(b[1] / G - 2) * G, w = Math.ceil((b[2] - x0) / G + 2), h = Math.ceil((b[3] - z0) / G + 2), px = new Uint8Array(w * h * 4);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px[(j * w + i) * 4] = Math.round(Math.min(255, Math.max(0, (sdfAt(S, x0 + (i + 0.5) * G, z0 + (j + 0.5) * G) + 12) * 4)));
    let on = 0;
    for (const T of tri) {
      const d = (T[3] - T[0]) * (T[7] - T[1]) - (T[6] - T[0]) * (T[4] - T[1]); if (Math.abs(d) < 1e-6) continue;
      for (let j = Math.floor((Math.min(T[1], T[4], T[7]) - z0) / G); j <= (Math.max(T[1], T[4], T[7]) - z0) / G; j++) for (let i = Math.floor((Math.min(T[0], T[3], T[6]) - x0) / G); i <= (Math.max(T[0], T[3], T[6]) - x0) / G; i++) {
        const x = x0 + (i + 0.5) * G, z = z0 + (j + 0.5) * G, u = ((x - T[0]) * (T[7] - T[1]) - (T[6] - T[0]) * (z - T[1])) / d, v = ((T[3] - T[0]) * (z - T[1]) - (x - T[0]) * (T[4] - T[1])) / d; if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
        const k = Math.min(1, Math.max(0, (T[2] * (1 - u - v) + T[5] * u + T[8] * v - 0.3) / 0.3)), s = Math.round(255 * k * k * (3 - 2 * k)), o = (j * w + i) * 4 + 1; if (s > px[o]) px[o] = s;
      }
    }
    // R 往水裡也記 12 m，岸邊那幾條線才不會一格一格彎
    // 吊車、港口燈的光圈（d03Tex.ts 的 d3CranePool、d03PortLight.ts 的 d3PortLt）
    new Port03(() => undefined); await loadPortLight(); const nc = U_D3CRN.value;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const x = x0 + (i + 0.5) * G, z = z0 + (j + 0.5) * G, o = (j * w + i) * 4; let s = 0; for (let q = 0; q < nc; q++) { const c = U_D3CR.value[q], dx = x - c.x - c.z * 12, dz = z - c.y - c.w * 12, d = dx * dx + dz * dz; if (d < 7e4) s += Math.exp(-d / 7200) * 0.75 + Math.exp(-d / 1100) * 0.55; }
      px[o + 2] = Math.round(Math.min(1, s / (1 + 0.4 * Math.max(s - 1, 0)) / 2) * 255);
      const cx = (x + PL_HALF) / PL.T, cz = (z + PL_HALF) / PL.T, l = PL.ready ? PL.idx[Math.floor(cz) * PL.N + Math.floor(cx)] : -1, S = PL.PX, u = Math.min(S - 1, Math.floor((cx % 1) * S)), v = Math.min(S - 1, Math.floor((cz % 1) * S)); px[o + 3] = Math.max(1, l >= 0 ? PL.layers[l * S * S + v * S + u] : 0);
    }
    lap(`吊車 ${nc} 座、港口燈 ${PL.ready ? '有' : '沒讀到'}`);
    for (let k = 1; k < px.length; k += 4) if (px[k] > 127) on++;
    png(path.join(OUT, 'S3_Port.png'), w, h, px); fs.writeFileSync(path.join(OUT, 'port.json'), JSON.stringify({ x0, z0, w: w * G, h: h * G })); lap(`台北港鋪面：左上 (${x0}, ${z0})、${w}×${h} 格、鋪面 ${(on * G * G / 1e6).toFixed(2)} 平方公里`);
  }
  // ---- 機場
  {
    OUTER.ready = true; const A = new Airports03(() => undefined); A.update(); const tiles = new Map<string, { m: Mesh }>(); let far = 0;
    eachMesh(A.group, (m) => {
      if (m.name !== 'airports03') return; const g = m.geometry, P = g.getAttribute('position'), a = g.getAttribute('aA'), I = g.getIndex()!, maps = new Map<Mesh, Map<string, number>>();
      for (let t = 0; t < I.count; t += 3) {
        const q = [0, 1, 2].map((k) => I.getX(t + k)), x = (P.getX(q[0]) + P.getX(q[1]) + P.getX(q[2])) / 3, z = (P.getZ(q[0]) + P.getZ(q[1]) + P.getZ(q[2])) / 3;
        if (Math.abs(x) > HALF - 100 || Math.abs(z) > HALF - 100) { far++; continue; }      // 新竹基地在 64.8 km 外，那裡沒有地面
        const i = Math.floor(x / CELL), j = Math.floor(z / CELL), k = nm(i, j); let T = tiles.get(k); if (!T) tiles.set(k, (T = { m: new Mesh((i + 0.5) * CELL, (j + 0.5) * CELL) })); const M = T.m;
        let mp = maps.get(M); if (!mp) maps.set(M, (mp = new Map())); const sh = Math.round(a.getY(q[0]) / 960) * 960;
        const id = q.map((v) => { const s = v + '/' + sh; let n = mp!.get(s); if (n === undefined) { const w = a.getW(v), len = Math.floor((w + 0.5) / 10), kd = Math.round(w - len * 10), y = a.getY(v); mp!.set(s, (n = M.vert(P.getX(v), P.getY(v), P.getZ(v), 0, 1, 0, [a.getX(v), y - sh, a.getZ(v), kd, Math.min(2000, Math.max(0, Math.min(y, len - y)))]))); } return n; });
        M.face(id[0], id[1], id[2]);
      }
    });
    lap(`地面範圍外不畫的機場三角形 ${far}`); save('A', tiles);
  }
  // ---- 運動場
  {
    const list = await loadSports(); if (!list) throw new Error('運動場讀不到');
    // 照網頁版 SportsFields03.build：多邊形三角化、邊切到 20 m 以下、高度貼地形＋0.5 m。只有切法不同：網頁版一律一切四，細長的三角形會切出 579 萬個，這裡只切超過 20 m 的邊
    const SUB = 20, CAP = 40, gy = (x: number, z: number) => { const b = d03GroundY(x, z); return b !== null ? b : visualHeight(terrainHeightSigned(x, z)); };
    const tiles = new Map<string, { m: Mesh; photo: string; box: number[] }>(), kinds: Record<number, number> = {}; let n = 0, miss = 0;
    for (const f of list) {
      const p = photoAt(f.cx, f.cz); if (!p) { miss++; continue; }
      const ring = (r: Float32Array, cw: boolean) => { const a: THREE.Vector2[] = []; for (let k = 0; k < r.length; k += 2) a.push(new THREE.Vector2(r[k], r[k + 1])); if (THREE.ShapeUtils.isClockWise(a) !== cw) a.reverse(); return a; };
      const outer = ring(f.rings[0], false), holes = f.rings.slice(1).map((r) => ring(r, true)); let tris: number[][]; try { tris = THREE.ShapeUtils.triangulateShape(outer, holes); } catch { miss++; continue; }
      let T = tiles.get(p.key); if (!T) tiles.set(p.key, (T = { m: new Mesh(p.cx, p.cz), photo: p.photo, box: p.box })); const M = T.m; n++; kinds[f.kind] = (kinds[f.kind] || 0) + 1;
      const seg: number[] = []; for (const r of f.rings) { const m = r.length / 2; for (let a = 0, b = m - 1; a < m; b = a++) seg.push(r[b * 2], r[b * 2 + 1], r[a * 2], r[a * 2 + 1]); }
      const edge = (x: number, z: number) => {
        let d2 = (CAP * 2) ** 2;
        for (let k = 0; k < seg.length; k += 4) { const ax = seg[k], az = seg[k + 1], ex = seg[k + 2] - ax, ez = seg[k + 3] - az, L2 = ex * ex + ez * ez, t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / L2)) : 0; d2 = Math.min(d2, (x - ax - ex * t) ** 2 + (z - az - ez * t) ** 2); }
        return Math.sqrt(d2) / 2;
      };
      const c = Math.cos(f.p[2]), d = Math.sin(f.p[2]), X: number[] = [], Z: number[] = [], id: number[] = [];
      const vert = (x: number, z: number) => {
        const dx = (x - f.cx) / 2, dz = (z - f.cz) / 2; let a = dx * f.ca + dz * f.sa, b = -dx * f.sa + dz * f.ca; if (f.kind === 5) { const u = a - f.p[0], w = b - f.p[1]; a = u * c + w * d; b = -u * d + w * c; }
        X.push(x); Z.push(z); id.push(M.vert(x, f.kind === 14 ? f.p[0] + 0.25 : gy(x, z) + 0.5 + f.layer * 0.12, z, 0, 1, 0, [a, b, f.hl, f.hw, edge(x, z), f.kind], enc(Math.min(1, f.p[0] / 16)), f.p[1] > 0.5 ? 1 : 0, 0, 1)); return id.length - 1;
      };
      for (const q of outer.concat(...holes)) vert(q.x, q.y);
      const memo = new Map<number, number>(), long = (i: number, j: number) => Math.hypot(X[i] - X[j], Z[i] - Z[j]) >= SUB, mid = (i: number, j: number) => { const k = Math.min(i, j) * 1e6 + Math.max(i, j); let v = memo.get(k); if (v === undefined) memo.set(k, (v = vert((X[i] + X[j]) / 2, (Z[i] + Z[j]) / 2))); return v; };
      const go = (a: number, b: number, e: number) => {
        const A = long(a, b), B = long(b, e), C = long(e, a), N = +A + +B + +C;
        if (!N) return M.face(id[a], id[b], id[e]);
        if (N === 3) { const x = mid(a, b), y = mid(b, e), z = mid(e, a); go(a, x, z); go(x, b, y); go(z, y, e); go(x, y, z); return; }
        if (N === 1) { if (A) { const x = mid(a, b); go(a, x, e); go(x, b, e); } else if (B) go(b, e, a); else go(e, a, b); return; }
        if (!A) { const x = mid(b, e), y = mid(e, a); go(x, e, y); go(a, b, x); go(a, x, y); } else if (!B) go(b, e, a); else go(e, a, b);      // 轉成「第一條邊不用切」那一種
      };
      for (const t of tris) go(t[0], t[1], t[2]);
    }
    lap(`運動場 ${n} 塊（資料 ${list.length}，建不出 ${miss}）；各種：${JSON.stringify(kinds)}`); save('S', tiles);
  }
  fs.writeFileSync(path.join(OUT, 'areas.json'), JSON.stringify({ port: JSON.parse(fs.readFileSync(path.join(OUT, 'port.json'), 'utf8')), items })); fs.unlinkSync(path.join(OUT, 'port.json')); lap(`完成 ${items.length} 個網格`); process.exit(0);
}
void main();
