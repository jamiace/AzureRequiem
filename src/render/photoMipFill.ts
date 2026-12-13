/**
 * 46.87（導演 ⑧：斜看時山體顯示成城鎮航照）：航照陣列放新塊時，該層所有 mip 都要寫。
 *   航照陣列是環形重用的；2.2 m 郊區塊（1024²）只有陣列 mip 1 以下的資料，原本只傳 mip 1 以下，
 *   該層 mip 0 留著上一塊（常是 1.1 m 市區）的舊內容。著色器 d3TexMin 把導數夾到 ≥2 texel 想避開 mip 0，
 *   但非等向過濾的 LOD 是 log2(長軸 ÷ ceil(長軸 ÷ 短軸))，可比 log2(短軸) 低將近 1 級，斜看時三線性就混到舊 mip 0。
 *   這裡把缺的 mip 用同一塊最細那層「2 倍最近鄰放大」補滿：直接在壓縮區塊上改位元，不解壓、不重新壓縮。
 *   - BC7 模式 5／6（桌機：ETC1S 轉 BC7 全是模式 5）、BC1、ETC1（ETC2 RGB 中的 ETC1 區塊）：完全等於最近鄰放大。
 *   - 其他格式或其他區塊（BC7 分區模式、ETC2 T／H／平面模式、ASTC…）：子區塊直接沿用父區塊
 *     （8×8 像素內重複同一個 4×4，顏色仍是同一塊的、同一處的），不會留上一塊的內容。
 *   這個檔不碰 three.js／WebGL，方便 Node 測試。
 */

/** 區塊改寫方式 */
export type MipKind = 'bc7' | 'bc1' | 'etc1' | 'copy';
/** three.js 的壓縮格式常數 → 改寫方式（數字照 three/src/constants.js） */
export function mipKindOf(format: number): MipKind {
  if (format === 36492) return 'bc7';                         // RGBA_BPTC_Format
  if (format === 33776 || format === 33777) return 'bc1';     // RGB(A)_S3TC_DXT1_Format
  if (format === 36196 || format === 37492) return 'etc1';    // RGB_ETC1_Format、RGB_ETC2_Format
  return 'copy';
}

/** 一條上傳：陣列的第 level 層 mip、第 y0 列起 rows 列；fill＝這條是補出來的（資料由 fillRows 產生），否則取自塊檔的 mip (level − lo) 的 [b0, b1) */
export type MipStrip = { level: number; y0: number; rows: number; b0: number; b1: number; fill: boolean };

/**
 * 上傳計畫（純邏輯）：塊的資料從陣列第 lo 層 mip 開始（1.1 m 市區＝0、2.2 m 郊區＝1）。
 *   fill＝true：陣列 0…lo−1 層也排進去（補滿）；false：舊行為，只傳 lo 以下。
 *   4×4 區塊格式：每層一列區塊的位元組＝該層大小 ÷ 區塊列數；算不整齊時回傳 null（不放這塊）。
 */
export function photoUploadPlan(lo: number, nMip: number, H0: number, mipLen: number[], stripRows: number, fill: boolean): MipStrip[] | null {
  const q: MipStrip[] = [];
  for (let l = fill ? 0 : lo; l < nMip; l++) {
    const h = Math.max(1, H0 >> l), br = Math.ceil(h / 4), rowB = mipLen[l] / br;
    if (rowB !== Math.floor(rowB)) return null;
    for (let y = 0; y < h; y += stripRows) {
      const rows = Math.min(stripRows, h - y);
      q.push({ level: l, y0: y, rows, b0: (y / 4) * rowB, b1: Math.ceil((y + rows) / 4) * rowB, fill: l < lo });
    }
  }
  return q;
}

// ---- 位元存取（4 個 32 位元字，小端序；n ≤ 8）----
function gb(w: Uint32Array, p: number, n: number): number {
  const i = p >>> 5, o = p & 31;
  let v = w[i] >>> o;
  if (o + n > 32) v |= w[i + 1] << (32 - o);
  return v & ((1 << n) - 1);
}
function sb(w: Uint32Array, p: number, n: number, v: number) {
  const i = p >>> 5, o = p & 31, m = (1 << n) - 1;
  v &= m;
  w[i] = (w[i] & ~(m << o)) | (v << o);
  if (o + n > 32) { const r = 32 - o; w[i + 1] = (w[i + 1] & ~(m >>> r)) | (v >>> r); }
}
const W4 = new Uint32Array(4), C4 = new Uint32Array(4);
const PI = new Uint8Array(16), CI = new Uint8Array(16);
const rd32 = (a: Uint8Array, o: number) => (a[o] | (a[o + 1] << 8) | (a[o + 2] << 16) | (a[o + 3] << 24)) >>> 0;
function wr32(a: Uint8Array, o: number, v: number) { a[o] = v & 255; a[o + 1] = (v >>> 8) & 255; a[o + 2] = (v >>> 16) & 255; a[o + 3] = v >>> 24; }
function swapF(w: Uint32Array, p0: number, p1: number, n: number) { const a = gb(w, p0, n), b = gb(w, p1, n); sb(w, p0, n, b); sb(w, p1, n, a); }
/** 子區塊 (qx, qy) 的第 p 個像素 → 父區塊的像素編號（列優先） */
const par = (qx: number, qy: number, p: number) => (qx * 2 + ((p & 3) >> 1)) + 4 * (qy * 2 + (p >> 3));

/** 一列 2 個像素的 2 位元索引 (a, b) → 放大成 (a, a, b, b)：DUP[a | b << 2] */
const DUP = new Uint8Array(16);
for (let v = 0; v < 16; v++) { const a = v & 3, b = v >> 2; DUP[v] = a | (a << 2) | (b << 4) | (b << 6); }
/** 每像素 2 位元、列優先的 16 像素索引（32 位元）→ 子區塊 (qx, qy) 的索引 */
const up2 = (v: number, qx: number, qy: number) => {
  const r0 = (v >>> (16 * qy)) & 255, r1 = (v >>> (16 * qy + 8)) & 255;
  const a = DUP[(r0 >> (4 * qx)) & 15], b = DUP[(r1 >> (4 * qx)) & 15];
  return (a | (a << 8) | (b << 16) | (b << 24)) >>> 0;
};
/** 31 位元（第 0 個像素只有 1 位元）↔ 32 位元（每像素 2 位元） */
const unpack31 = (p: number) => ((p & 1) | ((p >>> 1) << 2)) >>> 0;
const pack31 = (v: number) => ((v & 1) | ((v >>> 2) << 1)) >>> 0;

/**
 * BC7 單一子集模式（5：顏色、透明各一組 2 位元索引；6：一組 4 位元索引＋P 位元）。
 *   索引放大後，第 0 個像素（錨點）的最高位元必須是 0：不是的話兩端點對調、索引取補數（BC7 權重表對稱，結果完全一樣）。
 *   回傳 false：不是這兩種模式（呼叫端改用沿用父區塊）。
 */
function bc7Up(src: Uint8Array, so: number, qx: number, qy: number, dst: Uint8Array, d: number): boolean {
  const b0 = src[so];
  if ((b0 & 0x3f) === 0x20) {      // 模式 5（桌機 ETC1S → BC7 全是這種）：顏色索引在 66–96 位、透明索引在 97–127 位
    for (let k = 0; k < 4; k++) C4[k] = rd32(src, so + 4 * k);
    let ci = up2(unpack31((C4[2] >>> 2) | ((C4[3] & 1) << 30)), qx, qy), ai = up2(unpack31(C4[3] >>> 1), qx, qy);
    if (ci & 2) {      // 顏色端點對調：R0 8–14↔R1 15–21、G0 22–28↔G1 29–35、B0 36–42↔B1 43–49
      let w0 = C4[0], w1 = C4[1];
      const g0 = (w0 >>> 22) & 0x7f, g1 = (w0 >>> 29) | ((w1 & 0xf) << 3);
      w0 = (w0 & 0x000000ff) | (((w0 >>> 8) & 0x7f) << 15) | (((w0 >>> 15) & 0x7f) << 8) | (g1 << 22) | ((g0 & 7) << 29);
      w1 = (w1 & 0xfffc0000) | (g0 >>> 3) | (((w1 >>> 4) & 0x7f) << 11) | (((w1 >>> 11) & 0x7f) << 4);
      C4[0] = w0; C4[1] = w1; ci = ~ci >>> 0;
    }
    if (ai & 2) {      // 透明端點對調：A0 50–57↔A1 58–65
      const w1 = C4[1], w2 = C4[2], a0 = (w1 >>> 18) & 0xff, a1 = (w1 >>> 26) | ((w2 & 3) << 6);
      C4[1] = (w1 & 0x3ffff) | (a1 << 18) | ((a0 & 0x3f) << 26); C4[2] = (w2 & ~3) | (a0 >>> 6); ai = ~ai >>> 0;
    }
    const pc = pack31(ci), pa = pack31(ai);
    C4[2] = (C4[2] & 3) | (pc << 2); C4[3] = (pc >>> 30) | (pa << 1);
    for (let k = 0; k < 4; k++) wr32(dst, d + 4 * k, C4[k]);
    return true;
  }
  if ((b0 & 0x7f) !== 0x40) return false;
  // 模式 6：端點 R0 R1 G0 G1 B0 B1 A0 A1 各 7 位元（7–62）、P 位元 63、64、索引 65 起（第 0 個像素 3 位元）
  for (let k = 0; k < 4; k++) W4[k] = rd32(src, so + 4 * k);
  PI[0] = gb(W4, 65, 3); for (let i = 1; i < 16; i++) PI[i] = gb(W4, 68 + 4 * (i - 1), 4);
  C4.set(W4);
  for (let p = 0; p < 16; p++) CI[p] = PI[par(qx, qy, p)];
  if (CI[0] & 8) {
    for (let ch = 0; ch < 4; ch++) swapF(C4, 7 + 14 * ch, 14 + 14 * ch, 7);
    swapF(C4, 63, 64, 1);
    for (let p = 0; p < 16; p++) CI[p] = 15 - CI[p];
  }
  sb(C4, 65, 3, CI[0]); for (let i = 1; i < 16; i++) sb(C4, 68 + 4 * (i - 1), 4, CI[i]);
  for (let k = 0; k < 4; k++) wr32(dst, d + 4 * k, C4[k]);
  return true;
}
/** BC1：兩個端點不變（3 色／4 色模式也不變），每像素 2 位元索引照位置重排 */
function bc1Up(src: Uint8Array, so: number, qx: number, qy: number, dst: Uint8Array, d: number): boolean {
  for (let k = 0; k < 4; k++) dst[d + k] = src[so + k];
  wr32(dst, d + 4, up2(rd32(src, so + 4), qx, qy));
  return true;
}
/**
 * ETC1：每個 2×2 象限一定落在同一個子區塊（flip＝0 左右、1 上下）；子區塊兩半都用那個子區塊的顏色與表。
 *   差分模式的顏色用「基色＋0」表示。差分溢位（ETC2 的 T／H／平面模式）回傳 false。
 *   像素索引：大端序 32 位元，像素 (x, y) 的高位在第 16 + 4x + y 位、低位在第 4x + y 位。
 */
function etc1Up(src: Uint8Array, so: number, qx: number, qy: number, dst: Uint8Array, d: number): boolean {
  const b3 = src[so + 3], diff = (b3 >> 1) & 1, flip = b3 & 1, s = flip ? qy : qx, cw = s ? (b3 >> 2) & 7 : b3 >> 5;
  for (let ch = 0; ch < 3; ch++) {
    const b = src[so + ch];
    if (diff) {
      const base = b >> 3, s2 = base + (((b & 7) ^ 4) - 4);
      if (s2 < 0 || s2 > 31) return false;
      dst[d + ch] = (s ? s2 : base) << 3;
    } else { const c = s ? b & 15 : b >> 4; dst[d + ch] = (c << 4) | c; }
  }
  dst[d + 3] = (cw << 5) | (cw << 2) | (diff << 1);
  const ix = ((src[so + 4] << 24) | (src[so + 5] << 16) | (src[so + 6] << 8) | src[so + 7]) >>> 0;
  let v = 0;
  for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
    const sp = 4 * (qx * 2 + (x >> 1)) + qy * 2 + (y >> 1), dp = 4 * x + y;
    v |= (((ix >>> (16 + sp)) & 1) << (16 + dp)) | (((ix >>> sp) & 1) << dp);
  }
  v >>>= 0;
  dst[d + 4] = v >>> 24; dst[d + 5] = (v >>> 16) & 255; dst[d + 6] = (v >>> 8) & 255; dst[d + 7] = v & 255;
  return true;
}

/**
 * 從父層（pbw × pbh 個區塊、每區塊 bpb 位元組）產生 2 倍大子層的第 cy0…cy1−1 列區塊（子層每列 2·pbw 個區塊）。
 *   回傳的資料就是這幾列區塊，可以直接 compressedTexSubImage3D。
 */
export function fillRows(parent: Uint8Array, pbw: number, pbh: number, bpb: number, kind: MipKind, cy0: number, cy1: number): Uint8Array {
  const cbw = 2 * pbw, out = new Uint8Array((cy1 - cy0) * cbw * bpb);
  const up = kind === 'bc7' && bpb === 16 ? bc7Up : kind === 'bc1' && bpb === 8 ? bc1Up : kind === 'etc1' && bpb === 8 ? etc1Up : null;
  for (let cy = cy0; cy < cy1; cy++) {
    const py = Math.min(pbh - 1, cy >> 1), qy = cy & 1;
    for (let cx = 0; cx < cbw; cx++) {
      const so = (py * pbw + (cx >> 1)) * bpb, d = ((cy - cy0) * cbw + cx) * bpb;
      if (!up || !up(parent, so, cx & 1, qy, out, d)) for (let k = 0; k < bpb; k++) out[d + k] = parent[so + k];
    }
  }
  return out;
}
