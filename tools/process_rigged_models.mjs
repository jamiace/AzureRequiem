#!/usr/bin/env node
/**
 * 46.xx：導演提供的三個「可動部位已綁好」的模型（F-14、F-22、F-35）→ 遊戲用的 assets/models/<key>.glb ＋ models.json 的 rig 資料。
 *
 * 用法（sharp 與 ktx2-encoder 不在專案的 node_modules，另外裝在一個資料夾，用 --enc 指過去；npm i sharp ktx2-encoder）：
 *   node tools/process_rigged_models.mjs --in .tmp/in --out assets/models --enc <有 node_modules 的資料夾> [--cache .tmp/ktxcache] [--only f14]
 *
 * 做的事（每個模型）：
 *  1. 起落架：把「收起」那一格的姿勢烤成靜止姿勢（F-14 Display_Landing_Gear_Cycle 第 3.0 秒、F-35 Gear_Retract 結尾；F-22 原本就是收起），
 *     收起時縮放為 0 的零件（起落架本體、部分艙門）整串刪掉——遊戲沒有起降，永遠看不到。
 *  2. 座標：以指定的參考節點為根，旋轉成遊戲座標（機頭 -Z、右 +X、上 +Y），等比縮放到舊模型的機身長度（米）。
 *     節點的平移、旋轉、動畫關鍵格、網格頂點、法線、切線、形變目標全部一起轉，所以所有零件的轉軸、動畫都和原檔一致（只是換了座標系）。
 *  3. 幾何：刪掉沒有材質用到的 UV 組、完全相同的頂點合併（無損）。
 *  4. 貼圖：大於 16 KB 的 PNG → KTX2（顏色／金屬粗糙度 ETC1S、法線 UASTC），另附一張 512 的 WebP 當備用（沒有 KTX2 轉碼器時用，例如單檔版）。
 *     機身主貼圖最大 2048，其他（座艙內部、雜項）最大 512。小圖（純色）維持 PNG。
 *  5. 從模型自帶的動畫量出每個可動零件的轉軸與行程（min／max 角度），加上遊戲的驅動方式，寫進 models.json 的 rig。
 *     F-14 的襟翼鎖定規則由 Display_Wing_Sweep_Flap_Lockout 量出（見 lockoutFromClip）。
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const IN = arg('in', '.tmp/in'), OUT = arg('out', 'assets/models'), ENC = arg('enc', ''), CACHE = arg('cache', '.tmp/ktxcache'), ONLY = arg('only', '');
const NOTEX = argv.includes('--notex');
const WELD_DEG = +arg('weld', '2');      // 法線相差幾度以內的同位置頂點合併      // 測試用：貼圖原樣（PNG）放進去，不壓縮
fs.mkdirSync(CACHE, { recursive: true });
const req = createRequire(ENC ? path.join(path.resolve(ENC), 'x.js') : import.meta.url);
const sharp = req('sharp');
const { encodeToKTX2 } = await import(pathToFileURL(path.join(path.resolve(ENC || '.'), 'node_modules/ktx2-encoder/dist/node/index.js')).href);

// ---------------------------------------------------------------- 設定
// wg：參考節點座標 → 遊戲座標（每一列 = 遊戲的 x、y、z 由參考座標的哪一軸、正負號組成）
const MODELS = [
  {
    key: 'f14', src: 'F14_Rigged_Fixed.glb', ref: 'F14_Visual_Display', length: 19.1,
    wg: [[1, 0, 0], [0, 0, 1], [0, -1, 0]],      // 參考：x 右、y 前、z 上
    bake: [['Display_Landing_Gear_Cycle', 3.0]], rename: { Wing_L: 'wing_L', Wing_R: 'wing_R' },
    skin: /^f14\.2$/, nozzles: [['Exhaust_Rim_L'], ['Exhaust_Rim_R']], engineY: -0.33,
  },
  {
    // 47.02：導演新給的 F22_Visual_Animation_Baked.glb（襟副翼延伸到翼根、噴嘴／方向舵的殘片歸回機身、烘焙 AO 用 TEXCOORD_1）
    key: 'f22', src: 'F22_Visual_Animation_Baked.glb', ref: 'F22_Visual_Model_Gear_Down', length: 18.92,
    wg: [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],      // 參考：x 前、y 上、z 左
    bake: [], rename: {}, skin: /^F-22-airframe$/, nozzles: [['Nozzle_Upper_L', 'Nozzle_Lower_L'], ['Nozzle_Upper_R', 'Nozzle_Lower_R']], engineY: 0.06,
  },
  {
    key: 'f35', src: 'F35_Rigged_Animated.glb', ref: 'F35', length: 15.7,
    wg: [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],
    bake: [['Gear_Retract', 'end']], rename: {}, skin: /^F-35-airframe$/, nozzles: [[/^Nozzle_Petal_\d+$/]], engineY: -0.07,
  },
];

// ---------------------------------------------------------------- 小工具：向量、四元數、矩陣（列主序 4x4，同 glTF）
const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qInv = (q) => [-q[0], -q[1], -q[2], q[3]];
const qNorm = (q) => { const l = Math.hypot(...q) || 1; return q.map((v) => v / l); };
const qSlerp = (a, b, t) => {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]; let bb = b;
  if (d < 0) { d = -d; bb = b.map((v) => -v); }
  if (d > 0.9995) return qNorm(a.map((v, i) => v + (bb[i] - v) * t));
  const th = Math.acos(d), s = Math.sin(th), wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
  return a.map((v, i) => v * wa + bb[i] * wb);
};
const m3FromRows = (r) => r;      // 3x3 以列表示：v' = M v
const m3v = (M, v) => [M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2], M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2], M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2]];
const m3m = (A, B) => A.map((r) => [0, 1, 2].map((c) => r[0] * B[0][c] + r[1] * B[1][c] + r[2] * B[2][c]));
const m3T = (A) => [0, 1, 2].map((r) => [0, 1, 2].map((c) => A[c][r]));
const qToM3 = (q) => { const [x, y, z, w] = q; return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]; };
const m3ToQ = (m) => {
  const t = m[0][0] + m[1][1] + m[2][2]; let q;
  if (t > 0) { const s = 0.5 / Math.sqrt(t + 1); q = [(m[2][1] - m[1][2]) * s, (m[0][2] - m[2][0]) * s, (m[1][0] - m[0][1]) * s, 0.25 / s]; }
  else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { const s = 2 * Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]); q = [0.25 * s, (m[0][1] + m[1][0]) / s, (m[0][2] + m[2][0]) / s, (m[2][1] - m[1][2]) / s]; }
  else if (m[1][1] > m[2][2]) { const s = 2 * Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]); q = [(m[0][1] + m[1][0]) / s, 0.25 * s, (m[1][2] + m[2][1]) / s, (m[0][2] - m[2][0]) / s]; }
  else { const s = 2 * Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]); q = [(m[0][2] + m[2][0]) / s, (m[1][2] + m[2][1]) / s, 0.25 * s, (m[1][0] - m[0][1]) / s]; }
  return qNorm(q);
};
const m4 = (t, q, s) => { const R = qToM3(q); return [R[0][0] * s[0], R[1][0] * s[0], R[2][0] * s[0], 0, R[0][1] * s[1], R[1][1] * s[1], R[2][1] * s[1], 0, R[0][2] * s[2], R[1][2] * s[2], R[2][2] * s[2], 0, t[0], t[1], t[2], 1]; };
const m4mul = (a, b) => { const r = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) for (let k = 0; k < 4; k++) r[c * 4 + rr] += a[k * 4 + rr] * b[c * 4 + k]; return r; };
const m4p = (M, p) => [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]];
const m4rot = (M) => { const c = [[M[0], M[1], M[2]], [M[4], M[5], M[6]], [M[8], M[9], M[10]]].map((v) => { const l = Math.hypot(...v); return v.map((x) => x / l); }); return [[c[0][0], c[1][0], c[2][0]], [c[0][1], c[1][1], c[2][1]], [c[0][2], c[1][2], c[2][2]]]; };
const decompose = (M) => {
  const sx = Math.hypot(M[0], M[1], M[2]), sy = Math.hypot(M[4], M[5], M[6]), sz = Math.hypot(M[8], M[9], M[10]);
  const det = M[0] * (M[5] * M[10] - M[6] * M[9]) - M[4] * (M[1] * M[10] - M[2] * M[9]) + M[8] * (M[1] * M[6] - M[2] * M[5]);
  const s = [det < 0 ? -sx : sx, sy, sz];
  const R = [[M[0] / s[0], M[4] / s[1], M[8] / s[2]], [M[1] / s[0], M[5] / s[1], M[9] / s[2]], [M[2] / s[0], M[6] / s[1], M[10] / s[2]]];
  return { t: [M[12], M[13], M[14]], q: m3ToQ(R), s };
};

// ---------------------------------------------------------------- GLB 讀寫
function readGlb(file) {
  const b = fs.readFileSync(file);
  const jl = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + jl).toString('utf8'));
  const bl = b.readUInt32LE(20 + jl), bin = b.subarray(28 + jl, 28 + jl + bl);
  return { j, bin };
}
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const CS = { 5126: 4, 5125: 4, 5123: 2, 5122: 2, 5121: 1, 5120: 1 };
function readAcc(g, ai) {
  const a = g.j.accessors[ai], n = NC[a.type], cs = CS[a.componentType];
  const out = (a.componentType === 5126 || a.normalized) ? new Float32Array(a.count * n) : new Uint32Array(a.count * n);
  if (a.bufferView === undefined) return { a, n, data: out };
  const bv = g.j.bufferViews[a.bufferView], base = (bv.byteOffset || 0) + (a.byteOffset || 0), stride = bv.byteStride || cs * n, B = g.bin;
  for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) {
    const o = base + i * stride + c * cs; let v;
    switch (a.componentType) {
      case 5126: v = B.readFloatLE(o); break; case 5125: v = B.readUInt32LE(o); break; case 5123: v = B.readUInt16LE(o); break;
      case 5122: v = B.readInt16LE(o); break; case 5121: v = B.readUInt8(o); break; default: v = B.readInt8(o);
    }
    if (a.normalized) v = a.componentType === 5123 ? v / 65535 : a.componentType === 5122 ? Math.max(v / 32767, -1) : a.componentType === 5121 ? v / 255 : Math.max(v / 127, -1);
    out[i * n + c] = v;
  }
  return { a, n, data: out };
}
class Bin {
  constructor() { this.parts = []; this.len = 0; this.views = []; this.accs = []; }
  view(buf, target) {
    const pad = (4 - (this.len % 4)) % 4; if (pad) { this.parts.push(Buffer.alloc(pad)); this.len += pad; }
    const v = { buffer: 0, byteOffset: this.len, byteLength: buf.length }; if (target) v.target = target;
    this.parts.push(buf); this.len += buf.length; this.views.push(v); return this.views.length - 1;
  }
  acc(data, type, opt = {}) {
    const n = NC[type], count = data.length / n;
    let ct = 5126, buf;
    if (opt.index) { const big = data.some ? data.some((x) => x > 65535) : false; ct = big ? 5125 : 5123; buf = Buffer.from(big ? new Uint32Array(data).buffer : new Uint16Array(data).buffer); }
    else if (opt.quant) {
      // KHR_mesh_quantization：有號 16 位元（法線、切線，-1～1）或無號 16 位元（UV，0～1），每個元素補齊到 4 的倍數
      const signed = opt.quant === 'i16', es = Math.ceil(n * 2 / 4) * 4;
      buf = Buffer.alloc(es * count);
      for (let i = 0; i < count; i++) for (let c = 0; c < n; c++) {
        const v = data[i * n + c];
        if (signed) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * es + c * 2);
        else buf.writeUInt16LE(Math.round(Math.max(0, Math.min(1, v)) * 65535), i * es + c * 2);
      }
      ct = signed ? 5122 : 5123;
      const a = { bufferView: this.view(buf, 34962), componentType: ct, normalized: true, count, type };
      if (es !== n * 2) this.views[a.bufferView].byteStride = es;
      this.quantized = true;
      this.accs.push(a); return this.accs.length - 1;
    }
    else buf = Buffer.from(new Float32Array(data).buffer);
    const a = { bufferView: this.view(buf, opt.index ? 34963 : opt.vertex ? 34962 : undefined), componentType: ct, count, type };
    if (opt.minmax) { const mn = new Array(n).fill(Infinity), mx = new Array(n).fill(-Infinity); for (let i = 0; i < count; i++) for (let c = 0; c < n; c++) { const v = data[i * n + c]; if (v < mn[c]) mn[c] = v; if (v > mx[c]) mx[c] = v; } a.min = mn; a.max = mx; }
    this.accs.push(a); return this.accs.length - 1;
  }
  buffer() { return Buffer.concat(this.parts); }
}
function writeGlb(file, json, bin) {
  let js = Buffer.from(JSON.stringify(json), 'utf8'); const jp = (4 - (js.length % 4)) % 4; if (jp) js = Buffer.concat([js, Buffer.alloc(jp, 0x20)]);
  const bp = (4 - (bin.length % 4)) % 4; if (bp) bin = Buffer.concat([bin, Buffer.alloc(bp)]);
  const h = Buffer.alloc(12); h.writeUInt32LE(0x46546c67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
  const c1 = Buffer.alloc(8); c1.writeUInt32LE(js.length, 0); c1.writeUInt32LE(0x4e4f534a, 4);
  const c2 = Buffer.alloc(8); c2.writeUInt32LE(bin.length, 0); c2.writeUInt32LE(0x004e4942, 4);
  fs.writeFileSync(file, Buffer.concat([h, c1, js, c2, bin]));
}

// ---------------------------------------------------------------- 動畫取樣
function sampleChannel(g, an, ch, t) {
  const s = an.samplers[ch.sampler], T = readAcc(g, s.input).data, O = readAcc(g, s.output), n = O.n;
  const W = ch.target.path === 'weights' ? O.data.length / T.length : n;
  const get = (k) => Array.from(O.data.subarray(k * W, k * W + W));
  if (t <= T[0]) return get(0);
  if (t >= T[T.length - 1]) return get(T.length - 1);
  let k = 0; while (k < T.length - 2 && T[k + 1] < t) k++;
  if (s.interpolation === 'STEP') return get(k);
  const f = (t - T[k]) / (T[k + 1] - T[k]), A = get(k), B = get(k + 1);
  return ch.target.path === 'rotation' ? qSlerp(A, B, f) : A.map((v, i) => v + (B[i] - v) * f);
}

// ---------------------------------------------------------------- 貼圖
async function encodeImage(png, role, maxSize, label) {
  const meta = await sharp(png).metadata();
  const size = Math.min(maxSize, meta.width, meta.height);
  const key = crypto.createHash('sha1').update(png).update(`|${role}|${size}|v3`).digest('hex').slice(0, 20);
  const kf = path.join(CACHE, key + '.ktx2'), wf = path.join(CACHE, key + '.webp');
  if (!fs.existsSync(kf)) {
    const t0 = Date.now();
    const srcPng = await sharp(png).resize(size, size, { kernel: 'lanczos3' }).png().toBuffer();
    const opt = role === 'normal'
      ? { isUASTC: true, needSupercompression: true, enableRDO: true, rdoQualityLevel: 1, uastcLDRQualityLevel: 2, isPerceptual: false, isNormalMap: false }
      : { isUASTC: false, qualityLevel: 255, compressionLevel: 2, isPerceptual: role === 'color' };
    const k = await encodeToKTX2(new Uint8Array(srcPng), {
      ...opt, generateMipmap: true, isKTX2File: true, enableDebug: false, isSetKTX2SRGBTransferFunc: role === 'color',      // 金屬粗糙度、法線是線性資料（標成 sRGB 會被當成顏色解碼）
      imageDecoder: async (bb) => { const r = await sharp(Buffer.from(bb)).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { width: r.info.width, height: r.info.height, data: new Uint8Array(r.data) }; },
    });
    fs.writeFileSync(kf, k);
    console.log(`    KTX2 ${label} ${role} ${size}px → ${(k.length / 1024).toFixed(0)} KB（${((Date.now() - t0) / 1000).toFixed(0)} s）`);
  }
  if (!fs.existsSync(wf)) {
    const ws = Math.min(512, size);
    fs.writeFileSync(wf, await sharp(png).resize(ws, ws, { kernel: 'lanczos3' }).webp({ quality: 82, alphaQuality: 90 }).toBuffer());
  }
  return { ktx2: fs.readFileSync(kf), webp: fs.readFileSync(wf), size, srcSize: meta.width };
}

// ---------------------------------------------------------------- 主流程
const report = [];
for (const M of MODELS) {
  if (ONLY && M.key !== ONLY) continue;
  console.log(`== ${M.key} ← ${M.src}`);
  const g = readGlb(path.join(IN, M.src)), J = g.j;
  const nodes = J.nodes;
  // 1. 起落架收起的姿勢烤進靜止姿勢
  for (const [clipName, when] of M.bake) {
    const an = J.animations.find((a) => a.name === clipName); if (!an) throw new Error('找不到動畫 ' + clipName);
    const T = Math.max(...an.samplers.map((s) => { const a = J.accessors[s.input]; return a.max ? a.max[0] : 0; }));
    const t = when === 'end' ? T : when;
    for (const ch of an.channels) {
      const n = nodes[ch.target.node], v = sampleChannel(g, an, ch, t);
      if (n.matrix) { const d = decompose(n.matrix); n.translation = d.t; n.rotation = d.q; n.scale = d.s; delete n.matrix; }
      if (ch.target.path === 'weights') n.weights = v; else n[ch.target.path] = v;
    }
    console.log(`  起落架收起姿勢：${clipName} @ ${t.toFixed(2)} s（${an.channels.length} 個通道）`);
  }
  // 2. 參考節點、世界矩陣、要刪掉的零件
  const parent = {}; nodes.forEach((n, i) => (n.children || []).forEach((c) => (parent[c] = i)));
  const refIdx = nodes.findIndex((n) => n.name === M.ref); if (refIdx < 0) throw new Error('找不到參考節點 ' + M.ref);
  const local = (i) => { const n = nodes[i]; return n.matrix || m4(n.translation || [0, 0, 0], n.rotation || [0, 0, 0, 1], n.scale || [1, 1, 1]); };
  const worldOf = (i) => { let W = local(i); for (let p = parent[i]; p !== undefined; p = parent[p]) W = m4mul(local(p), W); return W; };
  // wg 是「參考節點座標 → 遊戲座標」：參考節點以下的子節點都相對於參考節點，參考節點本身與它的上層（Sketchfab 的轉向矩陣）丟掉
  const R = M.wg;
  for (const row of R) if (Math.abs(Math.hypot(...row) - 1) > 1e-6) throw new Error('wg 不是旋轉');
  const qR = m3ToQ(R);
  for (const n of nodes) if (n.matrix) { const d = decompose(n.matrix); n.translation = d.t; n.rotation = d.q; n.scale = d.s; delete n.matrix; }
  const keep = new Set(), removed = [];
  const visit = (i) => {
    const n = nodes[i]; const s = n.scale || [1, 1, 1];
    if (Math.min(...s.map(Math.abs)) < 1e-6) { removed.push(n.name); return; }
    keep.add(i); (n.children || []).forEach(visit);
  };
  (nodes[refIdx].children || []).forEach(visit);
  console.log(`  刪掉收起時縮成 0 的零件（含子節點）：${removed.join('、') || '無'}`);
  // 3. 縮放：先用 s = 1 量機身長度
  const relWorld = (i, s) => { let W = local(i); for (let p = parent[i]; p !== undefined && p !== refIdx; p = parent[p]) W = m4mul(local(p), W); return W; };
  const meshCache = new Map();
  // 只算三角形用到的頂點（F-14 有的網格帶著幾千個沒被任何三角形用到的頂點，會把包圍盒撐大）
  const meshPos = (mi) => {
    if (!meshCache.has(mi)) meshCache.set(mi, J.meshes[mi].primitives.map((p) => {
      const P = readAcc(g, p.attributes.POSITION).data; if (p.indices === undefined) return P;
      const I = readAcc(g, p.indices).data, used = new Set(I), r = new Float32Array(used.size * 3); let k = 0;
      for (const v of used) { r[k++] = P[v * 3]; r[k++] = P[v * 3 + 1]; r[k++] = P[v * 3 + 2]; }
      return r;
    }));
    return meshCache.get(mi);
  };
  const under = (i, pats) => { for (let k = i; k !== undefined && k !== refIdx; k = parent[k]) if (pats.some((p) => (p instanceof RegExp ? p.test(nodes[k].name) : p === nodes[k].name))) return true; return false; };
  const bboxGame = (filter) => {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const i of keep) {
      const n = nodes[i]; if (n.mesh === undefined || (filter && !filter(i))) continue;
      const W = relWorld(i);
      for (const P of meshPos(n.mesh)) for (let k = 0; k < P.length; k += 3) { const p = m3v(R, m4p(W, [P[k], P[k + 1], P[k + 2]])); for (let c = 0; c < 3; c++) { if (p[c] < mn[c]) mn[c] = p[c]; if (p[c] > mx[c]) mx[c] = p[c]; } }
    }
    return { mn, mx };
  };
  const bb0 = bboxGame();
  const S = M.length / (bb0.mx[2] - bb0.mn[2]);
  console.log(`  原檔（參考座標）長 ${(bb0.mx[2] - bb0.mn[2]).toFixed(3)}、寬 ${(bb0.mx[0] - bb0.mn[0]).toFixed(3)}、高 ${(bb0.mx[1] - bb0.mn[1]).toFixed(3)} → 縮放 ${S.toFixed(6)}（長度對齊舊模型 ${M.length} m）`);
  // 置中：機身長度與寬度的中心放在原點（舊模型也是中心在原點），高度不動（同舊模型：大致在機身中心）
  // 高度：噴口中心對齊舊模型的引擎高度（engineY）——機炮、掛架的位置在 aircraft.ts 裡是固定的，機身不能上下跑掉
  const nz = bboxGame((i) => under(i, M.nozzles.flat()));
  const ctr = [(bb0.mn[0] + bb0.mx[0]) / 2 * S, (nz.mn[1] + nz.mx[1]) / 2 * S - M.engineY, (bb0.mn[2] + bb0.mx[2]) / 2 * S];
  console.log(`  噴口中心高度 ${((nz.mn[1] + nz.mx[1]) / 2 * S).toFixed(3)} → ${M.engineY}（舊模型的引擎高度）`);
  // 4. 輸出 JSON
  const out = { asset: { version: '2.0', generator: 'AzureRequiem tools/process_rigged_models.mjs', extras: { source: M.src, sourceAsset: J.asset } }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], textures: [], images: [], samplers: J.samplers || [], accessors: [], bufferViews: [], buffers: [], animations: [] };
  const bin = new Bin();
  const nodeMap = new Map();
  const order = []; const addNode = (i) => { nodeMap.set(i, order.length); order.push(i); (nodes[i].children || []).forEach((c) => { if (keep.has(c)) addNode(c); }); };
  (nodes[refIdx].children || []).forEach((c) => { if (keep.has(c)) addNode(c); });
  const conjT = (t) => m3v(R, t).map((v) => v * S);
  const conjQ = (q) => qNorm(qMul(qMul(qR, q), qInv(qR)));
  const conjS = (s) => { const a = m3v(R, s).map(Math.abs); return a; };
  // 網格
  const matUsed = new Set(), meshMap = new Map();
  const usedTexCoord = (mat) => {
    const set = new Set(); const m = J.materials[mat]; if (!m) return set;
    const pb = m.pbrMetallicRoughness || {};
    for (const t of [pb.baseColorTexture, pb.metallicRoughnessTexture, m.normalTexture, m.occlusionTexture, m.emissiveTexture]) if (t) set.add(t.texCoord || 0);
    return set;
  };
  let vIn = 0, vOut = 0, triN = 0;
  // 每個材質：所有用到它的網格 UV 都在 0～1 才量化
  const uvFitMap = new Map();
  for (const i of keep) {
    const n = nodes[i]; if (n.mesh === undefined) continue;
    for (const p of J.meshes[n.mesh].primitives) {
      const key = p.material ?? -1;
      let ok = true;
      // 47.02：每一組 UV 都要在 0～1 才量化（新的 F-22 有第二組 UV 給 AO 貼圖）
      for (const [an, a] of Object.entries(p.attributes)) { if (!/^TEXCOORD_/.test(an)) continue; const d = readAcc(g, a).data; for (const v of d) if (v < 0 || v > 1) { ok = false; break; } }
      uvFitMap.set(key, (uvFitMap.get(key) ?? true) && ok);
    }
  }
  const uvFits = (mat) => uvFitMap.get(mat ?? -1) === true;
  const writeMesh = (mi) => {
    if (meshMap.has(mi)) return meshMap.get(mi);
    const m = J.meshes[mi], prims = [];
    for (const p of m.primitives) {
      const tcs = usedTexCoord(p.material);
      const hasNrmMap = p.material !== undefined && !!J.materials[p.material].normalTexture;
      const attrs = {};
      for (const [k, ai] of Object.entries(p.attributes)) {
        if (/^TEXCOORD_(\d+)$/.test(k) && !tcs.has(+k.split('_')[1])) continue;
        if (k === 'TANGENT' && !hasNrmMap) continue;
        attrs[k] = readAcc(g, ai);
      }
      const targets = (p.targets || []).map((t) => Object.fromEntries(Object.entries(t).map(([k, ai]) => [k, readAcc(g, ai)])));
      const count = attrs.POSITION.a.count; vIn += count;
      // 座標轉換
      const tr = (o, kind) => {
        const d = o.data, n = o.n;
        for (let i = 0; i < d.length; i += n) {
          const v = m3v(R, [d[i], d[i + 1], d[i + 2]]);
          if (kind === 'pos') { d[i] = v[0] * S - ctr[0]; d[i + 1] = v[1] * S - ctr[1]; d[i + 2] = v[2] * S - ctr[2]; }
          else if (kind === 'delta') { d[i] = v[0] * S; d[i + 1] = v[1] * S; d[i + 2] = v[2] * S; }
          else { d[i] = v[0]; d[i + 1] = v[1]; d[i + 2] = v[2]; }
        }
      };
      // 注意：位置的置中只能做在「直接掛在參考節點下」的座標上；網格的局部座標不能減 ctr。置中改在頂層節點的平移做（見下面），這裡 pos 不減 ctr
      const trPos = (o) => { const d = o.data; for (let i = 0; i < d.length; i += 3) { const v = m3v(R, [d[i], d[i + 1], d[i + 2]]); d[i] = v[0] * S; d[i + 1] = v[1] * S; d[i + 2] = v[2] * S; } };
      if (attrs.POSITION) trPos(attrs.POSITION);
      if (attrs.NORMAL) tr(attrs.NORMAL, 'dir');
      if (attrs.TANGENT) tr(attrs.TANGENT, 'dir');
      for (const t of targets) { if (t.POSITION) tr(t.POSITION, 'delta'); if (t.NORMAL) tr(t.NORMAL, 'dir'); if (t.TANGENT) tr(t.TANGENT, 'dir'); }
      // 合併頂點：位置、UV、形變目標完全相同，而且法線相差 2° 以內的頂點合成一個（法線取平均）。
      //   F-14 的原檔幾乎每個三角形都有自己的頂點（同一點的法線只差零點幾度），合併後外觀不變、頂點少四成
      const keys = Object.keys(attrs).filter((k) => k !== 'NORMAL'), tkeys = targets.map((t) => Object.keys(t));
      const NRM = attrs.NORMAL ? attrs.NORMAL.data : null, COS = Math.cos(WELD_DEG * Math.PI / 180);
      const remap = new Int32Array(count), first = [], nacc = [];
      const map = new Map();
      const idxSrc = p.indices !== undefined ? readAcc(g, p.indices).data : Uint32Array.from({ length: count }, (_, i) => i);
      const referenced = new Uint8Array(count); for (const v of idxSrc) referenced[v] = 1;      // 沒被三角形用到的頂點丟掉
      for (let i = 0; i < count; i++) {
        if (!referenced[i]) continue;
        let s = '';
        for (const k of keys) { const o = attrs[k]; for (let c = 0; c < o.n; c++) s += o.data[i * o.n + c] + ','; }
        targets.forEach((t, ti) => { for (const k of tkeys[ti]) { const o = t[k]; for (let c = 0; c < o.n; c++) s += o.data[i * o.n + c] + ','; } });
        let list = map.get(s); if (!list) map.set(s, (list = []));
        let id = -1;
        for (const c of list) {
          if (!NRM) { id = c; break; }
          const r = first[c];
          if (NRM[r * 3] * NRM[i * 3] + NRM[r * 3 + 1] * NRM[i * 3 + 1] + NRM[r * 3 + 2] * NRM[i * 3 + 2] >= COS) { id = c; break; }
        }
        if (id < 0) { id = first.length; first.push(i); list.push(id); nacc.push([0, 0, 0]); }
        if (NRM) { const a = nacc[id]; a[0] += NRM[i * 3]; a[1] += NRM[i * 3 + 1]; a[2] += NRM[i * 3 + 2]; }
        remap[i] = id;
      }
      const nv = first.length; vOut += nv;
      const pick = (o) => { const r = new Float32Array(nv * o.n); first.forEach((src, d) => { for (let c = 0; c < o.n; c++) r[d * o.n + c] = o.data[src * o.n + c]; }); return r; };
      const idx = new Uint32Array(idxSrc.length); for (let i = 0; i < idx.length; i++) idx[i] = remap[idxSrc[i]];
      triN += idx.length / 3;
      const np = { attributes: {}, indices: bin.acc(idx, 'SCALAR', { index: true }), mode: 4 };
      if (p.material !== undefined) { np.material = p.material; matUsed.add(p.material); }
      if (NRM) {
        const nn = new Float32Array(nv * 3); nacc.forEach((a, d) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; nn[d * 3] = a[0] / l; nn[d * 3 + 1] = a[1] / l; nn[d * 3 + 2] = a[2] / l; });
        np.attributes.NORMAL = bin.acc(nn, 'VEC3', { vertex: true, quant: 'i16' });      // KHR_mesh_quantization：法線 16 位元（誤差 < 0.003°）
      }
      for (const k of keys) {
        const d = pick(attrs[k]);
        let q;
        if (k === 'TANGENT') q = 'i16';
        else if (/^TEXCOORD_/.test(k) && uvFits(p.material)) q = 'u16';      // UV 在 0～1：16 位元（2048 貼圖上誤差 0.03 像素）。同材質的網格要同一種格式（之後合併網格時才接得起來）
        np.attributes[k] = bin.acc(d, attrs[k].a.type, { vertex: true, minmax: k === 'POSITION', quant: q });
      }
      if (targets.length) np.targets = targets.map((t) => Object.fromEntries(Object.keys(t).map((k) => [k, bin.acc(pick(t[k]), t[k].a.type, { vertex: true, minmax: k === 'POSITION' })])));
      prims.push(np);
    }
    const nm = { name: m.name, primitives: prims }; if (m.weights) nm.weights = m.weights; if (m.extras) nm.extras = m.extras;
    out.meshes.push(nm); meshMap.set(mi, out.meshes.length - 1); return out.meshes.length - 1;
  };
  for (const i of order) {
    const n = nodes[i], o = { name: M.rename[n.name] || n.name };
    const t = n.translation || [0, 0, 0], q = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1];
    let tt = conjT(t);
    if (parent[i] === refIdx) tt = tt.map((v, c) => v - ctr[c]);      // 頂層節點：置中
    if (tt.some((v) => Math.abs(v) > 1e-9)) o.translation = tt;
    const qq = conjQ(q); if (Math.abs(qq[3]) < 1 - 1e-9) o.rotation = qq;
    const ss = conjS(s); if (ss.some((v) => Math.abs(v - 1) > 1e-9)) o.scale = ss;
    if (n.mesh !== undefined) o.mesh = writeMesh(n.mesh);
    if (n.weights) o.weights = n.weights;
    const ch = (n.children || []).filter((c) => keep.has(c)).map((c) => nodeMap.get(c)); if (ch.length) o.children = ch;
    if (n.extras) o.extras = n.extras;
    out.nodes.push(o);
  }
  out.scenes[0].nodes = (nodes[refIdx].children || []).filter((c) => keep.has(c)).map((c) => nodeMap.get(c));
  console.log(`  頂點 ${vIn} → ${vOut}（合併相同頂點），三角形 ${triN}`);
  // 動畫
  const accDone = new Map();
  for (const an of J.animations || []) {
    const chs = [], smp = [];
    for (const ch of an.channels) {
      if (!keep.has(ch.target.node)) continue;
      const s = an.samplers[ch.sampler];
      const inKey = 'i' + s.input;
      if (!accDone.has(inKey)) { const I = readAcc(g, s.input); accDone.set(inKey, bin.acc(I.data, 'SCALAR', { minmax: true })); }
      const outKey = 'o' + s.output + ch.target.path;
      if (!accDone.has(outKey)) {
        const O = readAcc(g, s.output), d = O.data;
        if (ch.target.path === 'translation') for (let k = 0; k < d.length; k += 3) { const v = conjT([d[k], d[k + 1], d[k + 2]]); d.set(parent[ch.target.node] === refIdx ? v.map((x, c) => x - ctr[c]) : v, k); }
        else if (ch.target.path === 'rotation') for (let k = 0; k < d.length; k += 4) d.set(conjQ([d[k], d[k + 1], d[k + 2], d[k + 3]]), k);
        else if (ch.target.path === 'scale') for (let k = 0; k < d.length; k += 3) d.set(conjS([d[k], d[k + 1], d[k + 2]]), k);
        accDone.set(outKey, bin.acc(d, O.a.type));
      }
      smp.push({ input: accDone.get(inKey), output: accDone.get(outKey), interpolation: s.interpolation || 'LINEAR' });
      chs.push({ sampler: smp.length - 1, target: { node: nodeMap.get(ch.target.node), path: ch.target.path } });
    }
    if (chs.length) out.animations.push({ name: an.name, channels: chs, samplers: smp });
  }
  // 材質與貼圖
  const matMap = new Map(), texMap = new Map(), imgMap = new Map();
  const imgRole = new Map(), imgMax = new Map();
  const skinMat = (mi) => M.skin.test(J.materials[mi].name || '');
  for (const mi of [...matUsed].sort((a, b) => a - b)) {
    const m = J.materials[mi], pb = m.pbrMetallicRoughness || {};
    const note = (t, role) => { if (!t) return; const src = J.textures[t.index].source; const r = imgRole.get(src); if (r && r !== role) console.warn(`  ⚠ 圖 ${src} 同時當 ${r} 與 ${role}`); imgRole.set(src, r === 'color' || role === 'color' ? 'color' : role); imgMax.set(src, Math.max(imgMax.get(src) || 0, skinMat(mi) ? 2048 : 512)); };
    note(pb.baseColorTexture, 'color'); note(m.emissiveTexture, 'color'); note(pb.metallicRoughnessTexture, 'linear'); note(m.occlusionTexture, 'linear'); note(m.normalTexture, 'normal');
  }
  let texIn = 0, texOut = 0;
  const imgOut = async (src) => {
    if (imgMap.has(src)) return imgMap.get(src);
    const im = J.images[src], bv = J.bufferViews[im.bufferView], png = g.bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    texIn += png.length;
    let res;
    if (png.length < 16384 || NOTEX) { out.images.push({ mimeType: im.mimeType, bufferView: bin.view(Buffer.from(png)) }); res = { png: out.images.length - 1 }; texOut += png.length; }
    else {
      const e = await encodeImage(Buffer.from(png), imgRole.get(src) || 'color', imgMax.get(src) || 512, `${M.key} 圖${src}`);
      out.images.push({ mimeType: 'image/ktx2', bufferView: bin.view(e.ktx2) }); const k = out.images.length - 1;
      out.images.push({ mimeType: 'image/webp', bufferView: bin.view(e.webp) }); const w = out.images.length - 1;
      res = { ktx2: k, webp: w, info: `${e.srcSize}→${e.size}` }; texOut += e.ktx2.length + e.webp.length;
    }
    imgMap.set(src, res); return res;
  };
  const texOutIdx = async (ti) => {
    if (texMap.has(ti)) return texMap.get(ti);
    const t = J.textures[ti], r = await imgOut(t.source), nt = { sampler: t.sampler };
    if (r.png !== undefined) nt.source = r.png; else { nt.source = r.webp; nt.extensions = { KHR_texture_basisu: { source: r.ktx2 } }; }
    out.textures.push(nt); texMap.set(ti, out.textures.length - 1); return out.textures.length - 1;
  };
  // 47.02：texCoord 照原檔（網格保留了材質用到的每一組 UV，原本一律改成 0 會讓 F-22 的 AO（TEXCOORD_1）用錯 UV）
  const fixTex = async (o) => { if (o && o.index !== undefined) o.index = await texOutIdx(o.index); };
  for (const mi of [...matUsed].sort((a, b) => a - b)) {
    const m = JSON.parse(JSON.stringify(J.materials[mi])), pb = m.pbrMetallicRoughness || {};
    await fixTex(pb.baseColorTexture); await fixTex(pb.metallicRoughnessTexture); await fixTex(m.normalTexture); await fixTex(m.occlusionTexture); await fixTex(m.emissiveTexture);
    out.materials.push(m); matMap.set(mi, out.materials.length - 1);
  }
  for (const me of out.meshes) for (const p of me.primitives) if (p.material !== undefined) p.material = matMap.get(p.material);
  const used = new Set(['KHR_texture_basisu']); for (const m of out.materials) for (const e of Object.keys(m.extensions || {})) used.add(e);
  if (bin.quantized) { used.add('KHR_mesh_quantization'); out.extensionsRequired = ['KHR_mesh_quantization']; }
  out.extensionsUsed = [...used];
  out.accessors = bin.accs; out.bufferViews = bin.views;
  const B = bin.buffer(); out.buffers = [{ byteLength: B.length }];
  for (const k of Object.keys(out)) if (Array.isArray(out[k]) && !out[k].length) delete out[k];
  const outFile = path.join(OUT, M.key + '.glb');
  writeGlb(outFile, out, B);
  const inSize = fs.statSync(path.join(IN, M.src)).size, outSize = fs.statSync(outFile).size;
  console.log(`  貼圖 ${(texIn / 1048576).toFixed(2)} MB → ${(texOut / 1048576).toFixed(2)} MB；檔案 ${(inSize / 1048576).toFixed(2)} MB → ${(outSize / 1048576).toFixed(2)} MB`);
  report.push({ key: M.key, src: M.src, inSize, outSize, removed, vIn, vOut, tris: triN });
}
fs.writeFileSync(path.join(CACHE, 'process-report.json'), JSON.stringify(report, null, 1));
console.log('完成。下一步：node tools/rig_from_glb.mjs 量轉軸、行程並寫 models.json');
