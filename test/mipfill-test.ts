// 46.87：航照陣列重用層時所有 mip 都寫（導演 ⑧：斜看山體混到上一塊的城鎮航照）。無畫面單元測試，用法：
//   npx esbuild test/mipfill-test.ts --bundle --platform=node --format=cjs --outfile=dist/mipfill-test.cjs && node dist/mipfill-test.cjs
//   1. 環形配置：同一層先放 1.1 m 市區塊（mip 0 起）、再放 2.2 m 郊區塊（mip 1 起）→ 補滿模式下每層每一列都是郊區塊寫的；舊模式 mip 0 留著市區塊
//   2. 位元組層級：模擬層的記憶體，市區塊寫完再寫郊區塊，mip 0 沒有任何一個位元組留著市區塊的內容
//   3. 放大正確：BC7 模式 5／6、BC1、ETC1 用參考解碼器解開，補出的 mip 0 每個像素＝郊區塊 mip 1 對應像素（2 倍最近鄰）
//   4. 其他格式（沿用父區塊）：顏色仍取自同一塊的同一個 4×4
//   5. 計時：1024² → 2048² 的 BC7 mip 0 補滿要多久（分條產生，每條 256 列）
declare const process: any;
import { photoUploadPlan, fillRows, mipKindOf, MipKind } from '../src/render/photoMipFill';

let fail = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fail++; };

// 隨機數（固定種子）
let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return (seed >>> 8) & 255; };

// ---- 參考解碼器（照規格書，獨立於被測的程式）----
type RGBA = [number, number, number, number];
const bit = (a: Uint8Array, o: number, p: number, n: number) => { let v = 0; for (let k = 0; k < n; k++) v |= ((a[o + ((p + k) >> 3)] >> ((p + k) & 7)) & 1) << k; return v; };
const W2 = [0, 21, 43, 64], W4 = [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64];
const lerp = (a: number, b: number, w: number) => ((64 - w) * a + w * b + 32) >> 6;
function decBC7(a: Uint8Array, o: number): RGBA[] {
  const out: RGBA[] = [];
  if ((a[o] & 0x3f) === 0x20) {      // 模式 5
    const rot = bit(a, o, 6, 2), e = [0, 1, 2, 3, 4, 5].map((k) => { const v = bit(a, o, 8 + 7 * k, 7); return (v << 1) | (v >> 6); });
    const A0 = bit(a, o, 50, 8), A1 = bit(a, o, 58, 8);
    let p = 66, q = 97;
    for (let i = 0; i < 16; i++) {
      const ci = bit(a, o, p, i ? 2 : 1), ai = bit(a, o, q, i ? 2 : 1); p += i ? 2 : 1; q += i ? 2 : 1;
      const c: RGBA = [lerp(e[0], e[1], W2[ci]), lerp(e[2], e[3], W2[ci]), lerp(e[4], e[5], W2[ci]), lerp(A0, A1, W2[ai])];
      if (rot) { const t = c[rot - 1]; c[rot - 1] = c[3]; c[3] = t; }
      out.push(c);
    }
  } else if ((a[o] & 0x7f) === 0x40) {      // 模式 6
    const P0 = bit(a, o, 63, 1), P1 = bit(a, o, 64, 1);
    const e = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => (bit(a, o, 7 + 7 * k, 7) << 1) | (k % 2 ? P1 : P0));
    let p = 65;
    for (let i = 0; i < 16; i++) {
      const ci = bit(a, o, p, i ? 4 : 3); p += i ? 4 : 3;
      out.push([lerp(e[0], e[1], W4[ci]), lerp(e[2], e[3], W4[ci]), lerp(e[4], e[5], W4[ci]), lerp(e[6], e[7], W4[ci])]);
    }
  } else throw new Error('測試只產生模式 5／6');
  return out;
}
function decBC1(a: Uint8Array, o: number): RGBA[] {
  const c0 = a[o] | (a[o + 1] << 8), c1 = a[o + 2] | (a[o + 3] << 8);
  const ex = (c: number): RGBA => [(c >> 11) * 255 / 31 | 0, ((c >> 5) & 63) * 255 / 63 | 0, (c & 31) * 255 / 31 | 0, 255];
  const A = ex(c0), B = ex(c1);
  const pal: RGBA[] = c0 > c1
    ? [A, B, A.map((v, k) => (2 * v + B[k]) / 3 | 0) as RGBA, A.map((v, k) => (v + 2 * B[k]) / 3 | 0) as RGBA]
    : [A, B, A.map((v, k) => (v + B[k]) / 2 | 0) as RGBA, [0, 0, 0, 0]];
  const out: RGBA[] = [];
  for (let i = 0; i < 16; i++) out.push(pal[(a[o + 4 + (i >> 2)] >> (2 * (i & 3))) & 3]);
  return out;
}
const ETAB = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]];
function decETC1(a: Uint8Array, o: number): RGBA[] {
  const b3 = a[o + 3], cw = [b3 >> 5, (b3 >> 2) & 7], diff = (b3 >> 1) & 1, flip = b3 & 1;
  const base: number[][] = [[], []];
  for (let ch = 0; ch < 3; ch++) {
    const b = a[o + ch];
    if (diff) { const c1 = b >> 3, c2 = c1 + (((b & 7) ^ 4) - 4); base[0][ch] = (c1 << 3) | (c1 >> 2); base[1][ch] = (c2 << 3) | (c2 >> 2); }
    else { base[0][ch] = (b >> 4) * 17; base[1][ch] = (b & 15) * 17; }
  }
  const msb = (a[o + 4] << 8) | a[o + 5], lsb = (a[o + 6] << 8) | a[o + 7];
  const out: RGBA[] = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const s = flip ? (y >> 1) : (x >> 1), k = 4 * x + y, idx = (((msb >> k) & 1) << 1) | ((lsb >> k) & 1);
    const m = [ETAB[cw[s]][0], ETAB[cw[s]][1], -ETAB[cw[s]][0], -ETAB[cw[s]][1]][idx];
    const c = base[s].map((v) => Math.max(0, Math.min(255, v + m)));
    out.push([c[0], c[1], c[2], 255]);
  }
  return out;
}
const DEC: Record<string, (a: Uint8Array, o: number) => RGBA[]> = { bc7: decBC7, bc1: decBC1, etc1: decETC1 };
/** 整層解成像素（wb × hb 個區塊） */
function decodeLevel(kind: string, a: Uint8Array, wb: number, hb: number, bpb: number): Uint32Array {
  const W = wb * 4, px = new Uint32Array(W * hb * 4);
  for (let by = 0; by < hb; by++) for (let bx = 0; bx < wb; bx++) {
    const b = DEC[kind](a, (by * wb + bx) * bpb);
    for (let i = 0; i < 16; i++) { const c = b[i]; px[(by * 4 + (i >> 2)) * W + bx * 4 + (i & 3)] = ((c[0] << 24) | (c[1] << 16) | (c[2] << 8) | c[3]) >>> 0; }
  }
  return px;
}
/** 隨機但合法的區塊（BC7：模式 5、6 各半；ETC1：差分模式不溢位） */
function randLevel(kind: string, nb: number, bpb: number): Uint8Array {
  const a = new Uint8Array(nb * bpb);
  for (let i = 0; i < a.length; i++) a[i] = rnd();
  for (let b = 0; b < nb; b++) {
    const o = b * bpb;
    if (kind === 'bc7') a[o] = b % 2 ? (a[o] & 0xc0) | 0x20 : (a[o] & 0x80) | 0x40;
    if (kind === 'etc1' && ((a[o + 3] >> 1) & 1)) for (let ch = 0; ch < 3; ch++) {
      const c1 = a[o + ch] >> 3, c2 = c1 + (((a[o + ch] & 7) ^ 4) - 4);
      if (c2 < 0 || c2 > 31) a[o + ch] &= 0xf8;      // 溢位的改成差 0
    }
  }
  return a;
}

// ---- 1、2：環形配置 ----
{
  const H0 = 64, nMip = 7, bpb = 16, STRIP = 16;      // 縮小版陣列層：64² BC7、7 層 mip（64…1）
  const mipLen = Array.from({ length: nMip }, (_, l) => { const s = Math.max(1, H0 >> l), b = Math.ceil(s / 4); return b * b * bpb; });
  for (const fill of [true, false]) {
    // 每層每一列是誰寫的
    const owner = mipLen.map((_, l) => new Array<string>(Math.max(1, H0 >> l)).fill('初始 0'));
    const mem = mipLen.map((n) => new Uint8Array(n));
    const put = (name: string, lo: number, src: Uint8Array[]) => {
      const plan = photoUploadPlan(lo, nMip, H0, mipLen, STRIP, fill)!;
      for (const s of plan) {
        for (let y = s.y0; y < s.y0 + s.rows; y++) owner[s.level][y] = name;
        const pw = Math.max(1, (H0 >> (s.level + 1))), pb = Math.ceil(pw / 4);
        const data = s.fill ? fillRows(src[s.level + 1 - lo], pb, pb, bpb, 'bc7', s.y0 / 4, Math.ceil((s.y0 + s.rows) / 4)) : src[s.level - lo].subarray(s.b0, s.b1);
        mem[s.level].set(data, s.b0);
      }
    };
    const city = mipLen.map((n) => new Uint8Array(n).fill(0xaa));      // 市區塊：全部 0xAA（不是合法 BC7 也沒關係，只看有沒有殘留）
    const sub = mipLen.slice(1).map((n) => randLevel('bc7', n / bpb, bpb));
    put('市區', 0, city);
    put('郊區', 1, sub);
    const allSub = owner.every((o) => o.every((n) => n === '郊區'));
    let leftover = 0; for (let i = 0; i < mem[0].length; i += bpb) if (mem[0].subarray(i, i + bpb).every((v) => v === 0xaa)) leftover++;
    if (fill) {
      ok(allSub, '補滿模式：市區塊之後放郊區塊，每層 mip 的每一列都是郊區塊寫的');
      ok(leftover === 0, `補滿模式：mip 0 沒有殘留市區塊的區塊（${leftover}／${mem[0].length / bpb}）`);
      const a = decodeLevel('bc7', mem[1], 8, 8, bpb), b = decodeLevel('bc7', mem[0], 16, 16, bpb);
      let bad = 0; for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if (b[y * 64 + x] !== a[(y >> 1) * 32 + (x >> 1)]) bad++;
      ok(bad === 0, `補滿模式：陣列 mip 0＝郊區塊 mip 1 的 2 倍最近鄰放大（不符 ${bad} 像素）`);
      ok(mem.slice(1).every((m, l) => m.every((v, i) => v === sub[l][i])), '補滿模式：mip 1 以下逐位元組等於郊區塊檔案');
    } else {
      ok(owner[0].every((n) => n === '市區') && owner.slice(1).every((o) => o.every((n) => n === '郊區')), '舊模式（__azrFix.mipfill = false）重現問題：mip 0 整層還是市區塊');
      ok(leftover === mem[0].length / bpb, `舊模式：mip 0 全部是市區塊的殘留（${leftover} 區塊）`);
    }
  }
  // 同一層連續放兩塊郊區塊：第二塊也把 mip 0 全蓋掉
  const plan = photoUploadPlan(1, nMip, H0, mipLen, STRIP, true)!;
  const rows0 = new Set<number>(); for (const s of plan) if (s.level === 0) for (let y = s.y0; y < s.y0 + s.rows; y++) rows0.add(y);
  ok(rows0.size === H0 && plan.filter((s) => s.level === 0).every((s) => s.fill), '郊區塊的計畫含 mip 0 全部 64 列，且都標成補出來的');
  ok(photoUploadPlan(0, nMip, H0, mipLen, STRIP, true)!.every((s) => !s.fill), '市區塊（mip 0 起）不需要補');
}

// ---- 3：各格式放大正確 ----
for (const [kind, bpb] of [['bc7', 16], ['bc1', 8], ['etc1', 8]] as [MipKind, number][]) {
  const pb = 16, par = randLevel(kind, pb * pb, bpb);
  // 分條產生（每條 3 列區塊、最後一條不整齊），接起來要等於一次產生
  const whole = fillRows(par, pb, pb, bpb, kind, 0, 2 * pb), parts: Uint8Array[] = [];
  for (let y = 0; y < 2 * pb; y += 3) parts.push(fillRows(par, pb, pb, bpb, kind, y, Math.min(2 * pb, y + 3)));
  const cat = new Uint8Array(whole.length); let o = 0; for (const p of parts) { cat.set(p, o); o += p.length; }
  ok(cat.every((v, i) => v === whole[i]), `${kind}：分條產生＝一次產生`);
  const a = decodeLevel(kind, par, pb, pb, bpb), b = decodeLevel(kind, whole, 2 * pb, 2 * pb, bpb), W = pb * 4;
  let bad = 0; for (let y = 0; y < 2 * W; y++) for (let x = 0; x < 2 * W; x++) if (b[y * 2 * W + x] !== a[(y >> 1) * W + (x >> 1)]) bad++;
  ok(bad === 0, `${kind}：補出的層＝父層 2 倍最近鄰放大（${(2 * W) ** 2} 像素，不符 ${bad}）`);
}
ok(mipKindOf(36492) === 'bc7' && mipKindOf(33777) === 'bc1' && mipKindOf(37492) === 'etc1' && mipKindOf(37808) === 'copy', '格式常數對應（BPTC、DXT1、ETC2 RGB、ASTC）');

// ---- 4：其他格式沿用父區塊 ----
{
  const pb = 8, bpb = 16, par = randLevel('x', pb * pb, bpb), out = fillRows(par, pb, pb, bpb, 'copy', 0, 2 * pb);
  let bad = 0;
  for (let cy = 0; cy < 2 * pb; cy++) for (let cx = 0; cx < 2 * pb; cx++) {
    const s = ((cy >> 1) * pb + (cx >> 1)) * bpb, d = (cy * 2 * pb + cx) * bpb;
    for (let k = 0; k < bpb; k++) if (out[d + k] !== par[s + k]) { bad++; break; }
  }
  ok(bad === 0, `copy：每個子區塊＝同一處的父區塊（不符 ${bad}）`);
}

// ---- 5：計時（真實尺寸：1024² BC7 → 2048² mip 0 = 4 MB，8 條 × 256 列）----
{
  const pb = 256, bpb = 16, par = randLevel('bc7', pb * pb, bpb);
  for (let o = 0; o < par.length; o += bpb) par[o] = (par[o] & 0xc0) | 0x20;      // 實機（ETC1S → BC7）全是模式 5
  for (let w = 0; w < 2; w++) fillRows(par, pb, pb, bpb, 'bc7', 0, 64);      // 暖機
  const t0 = performance.now(); let n = 0;
  for (let y = 0; y < 2 * pb; y += 64) n += fillRows(par, pb, pb, bpb, 'bc7', y, y + 64).length;
  const ms = performance.now() - t0;
  console.log(`INFO  BC7 2048² mip 0 補滿：${(n / 1048576).toFixed(2)} MB、${ms.toFixed(1)} ms（每條 256 列 ${(ms / 8).toFixed(2)} ms）`);
  ok(n === 4 << 20, '補出的 mip 0 剛好 4 MB');
}

console.log(fail ? `失敗 ${fail} 項` : '全部通過');
process.exit(fail ? 1 : 0);
