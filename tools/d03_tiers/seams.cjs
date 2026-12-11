// 46.57：等級交界色差檢查。z17 格（4,032 m）左右、上下相鄰且等級不同的每一條交界：
//   沿交界每 32 m 取一點，兩側各取離交界 16～48 m 的平均顏色（8 m 一像素那層，著色器在交界附近也是夾到較粗的那一級），
//   「分級前」兩側都用原本的 z17；「分級後」各側用實際的檔案（1.1 m q_、2.2 m r_（＝z17 mip 1 以下，同一份資料）、4 m 遠景 f_）。
//   輸出每種交界的平均 |ΔRGB|（0–255）與亮度差，另外算遠景層和原本 z17 同位置的平均差（重新壓縮的誤差）。
//   0.5 m（z18 塊）：塊內部外框一圈（16–48 m，隔壁沒有 z18 塊的那幾邊）、0.5 m 範圍邊上的 100 m 格、範圍內部的格：
//     z18 塊（mip 2，4 m 一像素）和底下 z17（8 m 一像素那層）同位置 40 m 方塊平均的 |ΔRGB|（兩邊在畫面上乘同一個 Q_GAIN）。
// 用法：node seams.cjs <輸出.json> [z18 工作資料夾（mask/*.npy）]
const fs = require('fs'), path = require('path'); const dec = require('./ktx2_decode.cjs');
const SRC = path.join(__dirname, '..', '..'), OUT_T = process.env.TIERS_OUT || 'D:/Azure_Requiem/assets_local/photo_tiers';
const ORIG = ['D:/Azure_Requiem/source/assets/terrain/photo17', 'D:/Azure_Requiem/assets_local/photo17o'];
const QC = 4032, FC = 16128;
const nm = (p, i, j) => `${p}_${i}_${j}`.replace(/-/g, 'm');
const m17 = fs.readFileSync(path.join(SRC, 'src/world/d03Photo17Meta.ts'), 'utf8'), gi = (k) => +m17.split(`${k} = `)[1].split(/[,;]/)[0];
const QI0 = gi('Q_I0'), QJ0 = gi('Q_J0'), QNI = gi('Q_NI'), QNJ = gi('Q_NJ');
const qt = /Q_TIER = '(\d+)'/.exec(fs.readFileSync(path.join(SRC, 'src/render/d03Photo17Urls.ts'), 'utf8'))[1];
const L = JSON.parse(fs.readFileSync(path.join(OUT_T, 'list.json'), 'utf8'));
const tier = new Map();
for (let b = 0; b < QNJ; b++) for (let a = 0; a < QNI; a++) { const t = +qt[b * QNI + a]; if (t) tier.set((QI0 + a) + ',' + (QJ0 + b), t); }
for (const n of L.q) { const [i, j] = n.slice(2).replace(/m/g, '-').split('_').map(Number); tier.set(i + ',' + j, 1); }
for (const n of L.r) { const [i, j] = n.slice(2).replace(/m/g, '-').split('_').map(Number); tier.set(i + ',' + j, 2); }
const origPath = (i, j) => ORIG.map((d) => path.join(d, nm('q', i, j) + '.ktx2')).find((p) => fs.existsSync(p));
for (const d of ORIG) for (const f of fs.readdirSync(d)) { const m = /^q_(m?\d+)_(m?\d+)\.ktx2$/.exec(f); if (m) { const k = m[1].replace('m', '-') + ',' + m[2].replace('m', '-'); if (!tier.has(k)) tier.set(k, 3); } }
const farPath = (F, G) => [path.join(SRC, 'assets/terrain/photoF', nm('f', F, G) + '.ktx2'), path.join(OUT_T, nm('f', F, G) + '.ktx2')].find((p) => fs.existsSync(p));
const cq = new Map(), cf = new Map();
function img(key, p, lv) {      // 快取：z17 mip 2（各 1 MB）最多 300 張、遠景 mip 0（各 16 MB）最多 8 張
  const c = key[0] === 'f' ? cf : cq, cap = key[0] === 'f' ? 8 : 300;
  if (c.has(key)) { const v = c.get(key); c.delete(key); c.set(key, v); return v; }
  const v = p ? dec.decode(fs.readFileSync(p), lv) : null;
  c.set(key, v); if (c.size > cap) c.delete(c.keys().next().value);
  return v;
}
// 8 m 一像素的顏色：z17 原檔 mip 2（512²，四邊 4 像素重疊）或遠景 mip 0（2048²，16 像素重疊）
function z17px(x, z) { const i = Math.floor(x / QC), j = Math.floor(z / QC); const r = img('o' + i + ',' + j, origPath(i, j), 2); if (!r) return null; const u = Math.floor((x - i * QC + 32) / 8), v = Math.floor((z - j * QC + 32) / 8); const k = (v * 512 + u) * 4; return [r.data[k], r.data[k + 1], r.data[k + 2]]; }
function farpx(x, z) { const F = Math.floor(x / FC), G = Math.floor(z / FC); const r = img('f' + F + ',' + G, farPath(F, G), 0); if (!r) return null; const u = Math.floor((x - F * FC + 128) / 8), v = Math.floor((z - G * FC + 128) / 8); const k = (v * 2048 + u) * 4; return [r.data[k], r.data[k + 1], r.data[k + 2]]; }
const after = (t, x, z) => (t === 3 ? farpx(x, z) : z17px(x, z));
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
function strip(fn, x, z, nx, nz) {      // 交界法線方向 (nx, nz) 上 16～48 m 的平均
  const s = [0, 0, 0]; let n = 0;
  for (let d = 16; d <= 48; d += 8) { const c = fn(x + nx * d, z + nz * d); if (!c || c[0] + c[1] + c[2] < 6) continue; s[0] += c[0]; s[1] += c[1]; s[2] += c[2]; n++; }
  return n >= 3 ? s.map((v) => v / n) : null;
}
dec.init().then(() => {
  const stat = {};
  const add = (k, b, a) => { const o = stat[k] || (stat[k] = { n: 0, before: 0, after: 0, lumBefore: 0, lumAfter: 0 }); o.n++; o.before += b[0]; o.after += a[0]; o.lumBefore += b[1]; o.lumAfter += a[1]; };
  let farErr = 0, farN = 0;
  // 依遠景塊、再依格子排序（同一張遠景塊的格子連著處理，快取才有用）
  const kk = (k) => { const [i, j] = k.split(',').map(Number); return [Math.floor(j / 4), Math.floor(i / 4), j, i]; };
  const keys = [...tier.keys()].sort((a, b) => { const p = kk(a), q = kk(b); for (let n = 0; n < 4; n++) if (p[n] !== q[n]) return p[n] - q[n]; return 0; });
  for (const k of keys) {
    const [i, j] = k.split(',').map(Number), t0 = tier.get(k);
    for (const [di, dj] of [[1, 0], [0, 1]]) {
      const t1 = tier.get((i + di) + ',' + (j + dj)); if (t1 === undefined || t1 === t0) continue;
      const kind = [Math.min(t0, t1), Math.max(t0, t1)].map((t) => ['', '1.1', '2.2', '4'][t]).join('|');
      for (let s = 64; s <= QC - 64; s += 32) {
        const x = di ? (i + 1) * QC : i * QC + s, z = di ? j * QC + s : (j + 1) * QC;
        const bA = strip(z17px, x, z, -di, -dj), bB = strip(z17px, x, z, di, dj);
        const aA = strip((xx, zz) => after(t0, xx, zz), x, z, -di, -dj), aB = strip((xx, zz) => after(t1, xx, zz), x, z, di, dj);
        if (!bA || !bB || !aA || !aB) continue;
        const md = (p, q) => (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2])) / 3;
        add(kind, [md(bA, bB), Math.abs(lum(bA) - lum(bB))], [md(aA, aB), Math.abs(lum(aA) - lum(aB))]);
      }
    }
    // 遠景層和 z17 同位置
    for (let s = 0; s < 16; s++) { const x = i * QC + 100 + (s % 4) * 1000, z = j * QC + 100 + Math.floor(s / 4) * 1000; const a = z17px(x, z), b = farpx(x, z); if (!a || !b || a[0] + a[1] + a[2] < 6) continue; farErr += (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3; farN++; }
  }
  // 0.5 m
  const z18 = {};
  if (process.argv[3]) {
    const pm = fs.readFileSync(path.join(SRC, 'src/world/d03PhotoMeta.ts'), 'utf8'), pc = JSON.parse(/PHOTO_CELLS: number\[\] = (\[.*?\]);/.exec(pm)[1]);
    const T18 = new Map();
    for (let k = 0; k < pc.length; k += 2) T18.set(pc[k] + ',' + pc[k + 1], path.join(SRC, 'assets/terrain/photo', nm('p', pc[k], pc[k + 1]) + '.ktx2'));
    for (const n of L.p || []) { const [i, j] = n.slice(2).replace(/m/g, '-').split('_').map(Number); T18.set(i + ',' + j, path.join(OUT_T, n + '.ktx2')); }
    const npy = (f) => { const b = fs.readFileSync(f), hl = b.readUInt16LE(8), d = new Int32Array(b.buffer.slice(b.byteOffset + 10 + hl, b.byteOffset + b.length)); const o = []; for (let k = 0; k < d.length; k += 2) o.push([d[k], d[k + 1]]); return o; };
    const c05 = new Set();
    for (const k of T18.keys()) { const [i, j] = k.split(',').map(Number), f = path.join(process.argv[3], 'mask', nm('p', i, j) + '.npy'); if (fs.existsSync(f)) for (const [r, c] of npy(f)) c05.add(r + ',' + c); }
    const st = { ring: [0, 0], zoneEdge: [0, 0], zoneInside: [0, 0] };
    const box40 = (fn, x, z) => { const s = [0, 0, 0]; let n = 0; for (let a = -16; a <= 16; a += 8) for (let b = -16; b <= 16; b += 8) { const c = fn(x + a, z + b); if (!c || c[0] + c[1] + c[2] < 6) continue; s[0] += c[0]; s[1] += c[1]; s[2] += c[2]; n++; } return n >= 20 ? s.map((v) => v / n) : null; };
    const acc = (k, x, z, f18) => { const a = box40(f18, x, z), b = box40(z17px, x, z); if (!a || !b) return; st[k][0] += (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3; st[k][1]++; };
    for (const [k, p] of T18) {
      const [i, j] = k.split(',').map(Number), r = dec.decode(fs.readFileSync(p), 2), ox = i * 2016 - 16, oz = j * 2016 - 16;
      const f18 = (x, z) => { const u = Math.floor((x - ox) / 4), v = Math.floor((z - oz) / 4); if (u < 0 || v < 0 || u >= 512 || v >= 512) return null; const q = (v * 512 + u) * 4; return [r.data[q], r.data[q + 1], r.data[q + 2]]; };
      for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        if (T18.has((i + di) + ',' + (j + dj))) continue;
        for (let s = 40; s <= 2016 - 40; s += 40) {
          const x = di ? (di < 0 ? i * 2016 + 32 : (i + 1) * 2016 - 32) : i * 2016 + s, z = dj ? (dj < 0 ? j * 2016 + 32 : (j + 1) * 2016 - 32) : j * 2016 + s;
          acc('ring', x, z, f18);
        }
      }
      for (const key of c05) {
        const [rr, cc] = key.split(',').map(Number), x = -194400 + (cc + 0.5) * 100, z = -194400 + (rr + 0.5) * 100;
        if (x < i * 2016 || x >= (i + 1) * 2016 || z < j * 2016 || z >= (j + 1) * 2016) continue;
        const edge = !(c05.has((rr - 1) + ',' + cc) && c05.has((rr + 1) + ',' + cc) && c05.has(rr + ',' + (cc - 1)) && c05.has(rr + ',' + (cc + 1)));
        acc(edge ? 'zoneEdge' : 'zoneInside', x, z, f18);
      }
    }
    for (const [k, [a, n]] of Object.entries(st)) z18[k] = { points: n, meanAbsRGB_z18_vs_z17: n ? +(a / n).toFixed(2) : null };
    z18.tiles = T18.size; z18.cells05 = c05.size;
  }
  const out = { z18, borders: {}, farVsZ17_meanAbs: +(farErr / farN).toFixed(2), farSamples: farN };
  for (const [k, o] of Object.entries(stat)) out.borders[k] = { points: o.n, meanAbsRGB_before: +(o.before / o.n).toFixed(2), meanAbsRGB_after: +(o.after / o.n).toFixed(2), meanAbsLuma_before: +(o.lumBefore / o.n).toFixed(2), meanAbsLuma_after: +(o.lumAfter / o.n).toFixed(2) };
  fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1));
});
