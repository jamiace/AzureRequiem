// 第三關匯出：樹。直接跑網頁版 TreeField 的種樹（全密度），一棵棵的位置和樹種照舊；再把 21 m 格裡的樹併成一叢，用第一關的島已經在用的樹圖片（AzrGroveCard，每叢 4～8 棵）畫
//   用法：<run-ts> tools/ue/stage3/trees.ts <素材資料夾> <輸出資料夾> <k/n>（分幾個程式跑）；最後 <k/n> 給 join 合成 stage3_trees.bin
//   先跑 node tools/ue/stage3/textures.mjs sdf roads.png roads.r8（道路距離圖，樹不種在路上）
//   檔案：'S3T1'、塊的起點 i0、j0、寬、高（int32）、叢數；每塊起點（int32，寬×高＋1）；每叢 8 bytes：往東、往南離塊角多遠（uint16，1/64 m）、地面高（int16，0.1 m）、種類（0～4：島的 A～E）＋ 8×方向（0～31）、大小（uint8，÷100）
import './web';
import { buildGround } from './web';
import * as fs from 'fs';
import * as path from 'path';
import { ROADS } from '../../../src/render/d03Tex';
import { CityBuildings, VIADUCT_NEAR } from '../../../src/render/Buildings';
import { OuterRoads } from '../../../src/render/OuterRoads';
import { detour, treeAt } from './portals';
import { addStreets, joinStreets } from './t64_level';
import { loadSports } from '../../../src/render/SportsFields03';
import { TreeField, TREE_SPECIES } from '../../../src/render/TreeField';
const [ASSETS, OUT, PART] = process.argv.slice(2), CHUNK = 1008, RANGE = [-4, -3, 6, 10], G = 21;
const I0 = RANGE[0] * 4, J0 = RANGE[1] * 4, W = (RANGE[2] - RANGE[0] + 1) * 4, H = (RANGE[3] - RANGE[1] + 1) * 4, tmp = (k: number) => path.join(OUT, `trees_${k}.tmp`);
/** 網頁版樹種 → 島的五種樹叢：闊葉 0、1、小喬木 2→0、行道樹 3→1、檳榔 4→1、竹 5→E、針葉 6→C */
const KIND = [0, 1, 0, 1, 1, 4, 2];
async function main() {
  if (PART === 'join') {
    const rows: Buffer[] = []; for (let k = 0; fs.existsSync(tmp(k)); k++) rows.push(fs.readFileSync(tmp(k)));
    const cnt = new Int32Array(W * H), at = new Map<number, Buffer>(); for (const b of rows) for (let o = 0; o < b.length;) { const c = b.readInt32LE(o), n = b.readInt32LE(o + 4); cnt[c] = n; at.set(c, b.subarray(o + 8, o + 8 + n * 8)); o += 8 + n * 8; }
    let n = 0; const head = Buffer.alloc(24 + (W * H + 1) * 4); head.write('S3T1', 0, 'latin1'); for (let c = 0; c <= W * H; c++) { head.writeInt32LE(n, 24 + c * 4); if (c < W * H) n += cnt[c]; } [I0, J0, W, H, n].forEach((v, k) => head.writeInt32LE(v, 4 + k * 4));
    if (at.size !== W * H) throw new Error(`少了幾塊：${at.size}／${W * H}`);
    fs.writeFileSync(path.join(OUT, 'stage3_trees.bin'), Buffer.concat([head, ...[...at.keys()].sort((a, b) => a - b).map((c) => at.get(c)!)])); for (let k = 0; k < rows.length; k++) fs.unlinkSync(tmp(k));
    console.log(`樹 ${n} 叢、${(n * 8 / 1e6).toFixed(1)} MB`); process.exit(0);
  }
  const [k, n] = PART.split('/').map(Number), t0 = Date.now();
  for (const g of buildGround()) g.geometry.dispose();
  ROADS.data = new Uint8Array(fs.readFileSync(path.join(ASSETS, 'roads.r8')));
  const R: any = new OuterRoads(() => undefined, 'body'); for (let q = 0; q < 600 && !R.ready; q++) await new Promise((r) => setTimeout(r, 50)); if (!R.ready) throw new Error('街道沒有讀到');
  addStreets(R); detour(R.lines); joinStreets(R.lines);
  new CityBuildings(() => undefined);
  // 高架、橋：用 export.ts 算好的碰撞格，8 m 內有東西就不種
  const S = fs.readFileSync(path.join(OUT, 'stage3_solid.bin')), sx = S.readDoubleLE(4), sz = S.readDoubleLE(12), st = S.readDoubleLE(20), sw = S.readInt32LE(28), sh = S.readInt32LE(32), nr = S.readInt32LE(40), T = 44 + nr * 64, P = T + (sh + 1) * 4, near = new Uint8Array(sw * sh);
  for (let j = 0; j < sh; j++) for (let o = S.readInt32LE(T + j * 4); o < S.readInt32LE(T + j * 4 + 4); o++) { const i = S.readUInt16LE(P + o * 8); for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (i + a >= 0 && j + b >= 0 && i + a < sw && j + b < sh) near[(j + b) * sw + i + a] = 1; }
  VIADUCT_NEAR.fn = (x, z) => { const i = Math.floor((x - sx) / st), j = Math.floor((z - sz) / st); return i >= 0 && j >= 0 && i < sw && j < sh && near[j * sw + i] ? 1 : 0; };
  if (!await loadSports()) throw new Error('運動場沒有讀到');      // 跑道、球場、泳池上不種樹（網頁版 46.14）
  console.log('準備好', ((Date.now() - t0) / 1000).toFixed(1));
  const F: any = new TreeField(() => undefined), out: Buffer[] = []; let trees = 0, groves = 0; const per = [0, 0, 0, 0, 0];
  for (let c = k; c < W * H; c += n) {
    const i = I0 + c % W, j = J0 + Math.floor(c / W), x0 = i * CHUNK, z0 = j * CHUNK, key = i + ',' + j; for (const _ of F.build(i, j, 0)) { /* 一次做完 */ }
    const m = F.chunks.get(key)?.mesh, cells = new Map<number, number[][]>();
    if (m) {
      const M = m.instanceMatrix.array, a = m.geometry.getAttribute('aTree').array;
      for (let q = 0; q < m.count; q++) { const x = M[q * 16 + 12], z = M[q * 16 + 14], y = treeAt(x, M[q * 16 + 13], z); if (y === null) continue; const sp = a[q * 4], hgt = Math.hypot(M[q * 16], M[q * 16 + 1], M[q * 16 + 2]) * TREE_SPECIES[sp].H, g = Math.floor((z - z0) / G) * 64 + Math.floor((x - x0) / G); (cells.get(g) || cells.set(g, []).get(g)!).push([x, y, z, sp, hgt, a[q * 4 + 1]]); }
      trees += m.count; F.group.remove(m); m.geometry.dispose();
    }
    F.chunks.delete(key);
    const L: number[][] = [];
    for (const l of cells.values()) {
      const grove = l.length >= 3 ? [l] : l.map((t) => [t]);      // 三棵以上＝林子，併成一叢；一兩棵各畫一小叢
      for (const q of grove) { const s = [0, 1, 2, 4].map((e) => q.reduce((v, t) => v + t[e], 0) / q.length), cn = [0, 0, 0, 0, 0]; s[1] = Math.min(...q.map((t) => t[1]));      // 斜坡上一叢寬 21 m：站在最低那棵的地面，下坡側的樹幹才不會懸空
        for (const t of q) cn[KIND[t[3]]]++; const kd = cn.indexOf(Math.max(...cn));
        // 島上那五種樹叢約 14 m 高、21 m 一叢。林子：照平均樹高縮放、越密越大；單棵：樹冠寬度約樹高的七成【提案】
        L.push([s[0], s[1], s[2], kd, q[0][5], q.length > 1 ? s[3] / 14 * (0.8 + 0.08 * Math.min(4, q.length)) : s[3] / 14 * 0.55]); }
    }
    const b = Buffer.alloc(8 + L.length * 8); b.writeInt32LE(c, 0); b.writeInt32LE(L.length, 4);
    L.forEach((t, q) => { const o = 8 + q * 8, f = (v: number) => Math.min(65535, Math.max(0, Math.round(v * 64))); b.writeUInt16LE(f(t[0] - x0), o); b.writeUInt16LE(f(t[2] - z0), o + 2); b.writeInt16LE(Math.round(t[1] * 10), o + 4); b[o + 6] = t[3] + 8 * (Math.floor(((t[4] / (2 * Math.PI)) % 1 + 1) % 1 * 32) & 31); b[o + 7] = Math.min(255, Math.max(20, Math.round(t[5] * 100))); per[t[3]]++; });
    groves += L.length; out.push(b);
  }
  fs.writeFileSync(tmp(k), Buffer.concat(out)); console.log(`${PART}：${trees} 棵 → ${groves} 叢（A～E ${per.join('、')}）`, ((Date.now() - t0) / 1000).toFixed(1)); process.exit(0);
}
void main();
