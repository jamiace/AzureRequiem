import * as THREE from 'three';
import { loadKtx2Raw } from './ktx2Tex';
import { perfRun } from '../world/perfLog';
import { Q_CELL, Q_T, Q_G, Q_I0, Q_J0, Q_NI, Q_NJ, Q_BOX, Q_GAIN } from '../world/d03Photo17Meta';
import { Q_URLS, Q_TIER } from './d03Photo17Urls';
import { PHOTO_LAYERS, PHOTO_AREAS, PHOTO_T, PHOTO_G } from '../world/d03PhotoMeta';
import { PHOTO_URLS } from './d03PhotoUrls';
import { F_I0, F_J0, F_NI, F_NJ, F_URLS } from './d03PhotoFarUrls';

/**
 * 46.24（導演：航照擴大到整張可見地圖，目標模擬飛行等級）：國土測繪中心正射影像分塊串流。
 *   46.24b（ROG：多一張貼圖就超過顯示卡 16 個取樣器上限）：所有串流航照共用一個貼圖陣列 tD3P。
 *   46.24c（ROG：uniform 陣列動態索引那版，著色器第一次編譯 14 秒）：「環狀視窗」——塊 (i, j) 固定放在第 (i mod W) + W (j mod W) 層；
 *     著色器只要視窗原點與「已載入」位元，不用查表。
 *
 * 46.55（導演 12-11 航照分級：依每 2 km 格的建成區比例分級；分區規劃與產生工具見 tools/d03_tiers）：
 *   - 0.5 m（z18，2,016 m 一塊，4×4 視窗）：沿用 46.16 的永和、五股（範圍重定前不動）；外圈的 z18 塊（assets_local/photo_tiers 的 p_*）也能讀。
 *   - 1.1 m 市區（z17 q_*，4,032 m 一塊 2048²）、2.2 m 郊區（同一塊只留 mip 1 以下＝1024² 的 r_*，資料和 z17 的 mip 1 完全相同）：
 *       同一個 5×5 視窗。郊區塊放進陣列層的 mip 1 以下，著色器把取樣的最細層夾在 mip 1（mip 0 是舊資料，不會被讀到）。
 *       相鄰格等級不同時，較細的一側在靠近交界 400 m 內逐漸夾到對面的等級（交界兩側同一份資料、同樣清晰度，看不到硬邊）。
 *   - 4 m 山區、農地（以及所有陸地的遠景）：遠景層 f_*，16,128 m（4×4 個 z17 格）一塊 2048²，另一個 5×5 視窗；
 *       z17 視窗外（8 km 外）不再直接淡回 10 m 衛星底色，到約 30 km 才淡出。資料是 z17 的 mip 2（同一份顏色）。
 *   顯示卡記憶體：陣列 16＋25＋25＝66 層（原本 41 層），每層 2048² BC7 含 mip 約 5.6 MB → 多約 140 MB。
 */
export const Q_W = 5, Q_SLOTS = Q_W * Q_W, Q_FADE = 8000;
/** 46.55：x＝遠景層第一層、y＝遠景開關、z＝z17 開關 */
export const U_D3QA = { value: new THREE.Vector4(0, 0, 0, 0) };
/** 資料範圍 [x0, z0, x1, z1]（邊上淡出） */
export const U_D3QB = { value: new THREE.Vector4(Q_BOX[0], Q_BOX[1], Q_BOX[2], Q_BOX[3]) };
/** 增益 rgb、z17 第一層 */
export const U_D3QG = { value: new THREE.Vector4(Q_GAIN[0], Q_GAIN[1], Q_GAIN[2], 0) };
/** z17 視窗原點 (i0, j0)、已載入位元（0–12、13–24） */
export const U_D3QI = { value: new THREE.Vector4(-99, -99, 0, 0) };
/** 46.55：z17 視窗 25 格的等級（每格 2 位元：0＝1.1 m、1＝2.2 m、2＝4 m／沒有；x：0–11、y：12–23、z：24） */
export const U_D3QT = { value: new THREE.Vector4(0, 0, 0, 0) };
/** z18 視窗原點 (i0, j0)、已載入位元（16 位元）、開關 */
export const U_D3RI = { value: new THREE.Vector4(-99, -99, 0, 0) };
/** 46.55：遠景視窗原點 (i0, j0)、已載入位元（0–12、13–24） */
export const U_D3FI = { value: new THREE.Vector4(-99, -99, 0, 0) };
/** 地形材質要掛的 uniform（本體 d03GeoUniforms、外圈 OuterTerrain 共用） */
export const photoStreamUniforms = () => ({ uD3QI: U_D3QI, uD3QA: U_D3QA, uD3QB: U_D3QB, uD3QG: U_D3QG, uD3QT: U_D3QT, uD3RI: U_D3RI, uD3FI: U_D3FI });

export const R_W = 4, R_SLOTS = R_W * R_W, R_CELL = PHOTO_T - 2 * PHOTO_G, R_FADE = 3000;
export const F_W = 5, F_SLOTS = F_W * F_W, F_CELL = Q_CELL * 4, F_FADE = 31000;

const f1 = (v: number) => v.toFixed(1);
const QG_ = Q_G * Q_CELL / (Q_T - 2 * Q_G), QSPAN = Q_T * Q_CELL / (Q_T - 2 * Q_G);
const FG_ = Q_G * F_CELL / (Q_T - 2 * Q_G), FSPAN = Q_T * F_CELL / (Q_T - 2 * Q_G);
/** 放在 d3Sat 前（需要 tD3P、d3PhK）。d3PhotoAll(xz, s)：遠景 4 m → z17／郊區 → z18，依序蓋上去 */
export const D03_PHOTO_STREAM_GLSL = `
uniform vec4 uD3QI; uniform vec4 uD3QA; uniform vec4 uD3QB; uniform vec4 uD3QG; uniform vec4 uD3QT; uniform vec4 uD3RI; uniform vec4 uD3FI;
float d3Bit(vec4 U, float sl) { float bits = sl < 12.5 ? U.z : U.w, b = sl < 12.5 ? sl : sl - 13.0; return mod(floor(bits / exp2(b)), 2.0); }
// 46.55：z17 視窗內某格的等級（0、1、2）；視窗外回傳 -1
float d3QTier(vec2 c) {
  vec2 w = c - uD3QI.xy;
  if (w.x < 0.0 || w.y < 0.0 || w.x > ${f1(Q_W - 0.5)} || w.y > ${f1(Q_W - 0.5)}) return -1.0;
  vec2 m = mod(c, ${f1(Q_W)}); float sl = m.x + ${f1(Q_W)} * m.y;
  float v = sl < 11.5 ? uD3QT.x : (sl < 23.5 ? uD3QT.y : uD3QT.z), b = sl < 11.5 ? sl : (sl < 23.5 ? sl - 12.0 : 0.0);
  return mod(floor(v / exp2(2.0 * b)), 4.0);
}
// 46.55：取樣最細只到 exp2(lm) 個像素（兩個方向的導數各自放大到至少這麼長，非等向過濾也不會讀到更細的層）
vec3 d3TexMin(vec3 uv, vec2 gx, vec2 gy, float lm) {
  float m = exp2(lm) / ${f1(Q_T)}, lx = max(length(gx), 1e-9), ly = max(length(gy), 1e-9);
  return textureGrad(tD3P, uv, gx * max(1.0, m / lx), gy * max(1.0, m / ly)).rgb;
}
vec3 d3PhotoFar(vec2 xz, vec3 s, float dc) {
  if (uD3QA.y < 0.5 || dc > ${f1(F_FADE)}) return s;
  vec2 c = floor(xz / ${f1(F_CELL)}), w = c - uD3FI.xy;
  if (w.x < 0.0 || w.y < 0.0 || w.x > ${f1(F_W - 0.5)} || w.y > ${f1(F_W - 0.5)}) return s;
  vec2 m = mod(c, ${f1(F_W)}); float sl = m.x + ${f1(F_W)} * m.y;
  if (d3Bit(uD3FI, sl) < 0.5) return s;
  vec2 r = xz - c * ${f1(F_CELL)} + ${FG_.toFixed(3)};
  vec3 p = textureGrad(tD3P, vec3(r / ${FSPAN.toFixed(3)}, uD3QA.x + sl), dFdx(xz) / ${FSPAN.toFixed(3)}, dFdy(xz) / ${FSPAN.toFixed(3)}).rgb;
  float f = (1.0 - smoothstep(${f1(F_FADE - 5000)}, ${f1(F_FADE)}, dc)) * smoothstep(0.0004, 0.002, p.r + p.g + p.b);
  d3PhK += f * (1.0 - d3PhK);
  return mix(s, p * uD3QG.rgb, f);
}
vec3 d3Photo17(vec2 xz, vec3 s, float dc) {
  if (uD3QA.z < 0.5 || dc > ${f1(Q_FADE)}) return s;
  if (xz.x < uD3QB.x || xz.y < uD3QB.y || xz.x > uD3QB.z || xz.y > uD3QB.w) return s;
  vec2 c = floor(xz / ${f1(Q_CELL)});
  float t0 = d3QTier(c);
  if (t0 < 0.0) return s;
  vec2 m = mod(c, ${f1(Q_W)});
  float sl = m.x + ${f1(Q_W)} * m.y;
  if (d3Bit(uD3QI, sl) < 0.5) return s;
  vec2 r = xz - c * ${f1(Q_CELL)};
  // 46.55：等級交界：較細的一側在 400 m 內逐漸夾到鄰格的等級（鄰格看視窗裡的等級表，不管有沒有載入）
  float lm = t0;
  for (int dj = -1; dj <= 1; dj++) for (int di = -1; di <= 1; di++) {
    if (di == 0 && dj == 0) continue;
    float tn = d3QTier(c + vec2(float(di), float(dj)));
    if (tn <= t0) continue;
    float ex = di < 0 ? r.x : (di > 0 ? ${f1(Q_CELL)} - r.x : 0.0), ez = dj < 0 ? r.y : (dj > 0 ? ${f1(Q_CELL)} - r.y : 0.0);
    lm = max(lm, mix(tn, t0, smoothstep(0.0, 400.0, max(ex, ez))));
  }
  vec3 p = d3TexMin(vec3((r + ${QG_.toFixed(3)}) / ${QSPAN.toFixed(3)}, uD3QG.w + sl), dFdx(xz) / ${QSPAN.toFixed(3)}, dFdy(xz) / ${QSPAN.toFixed(3)}, lm);
  float e = min(min(xz.x - uD3QB.x, uD3QB.z - xz.x), min(xz.y - uD3QB.y, uD3QB.w - xz.y));
  float f = smoothstep(0.0, 450.0, e) * (1.0 - smoothstep(${f1(Q_FADE - 2000)}, ${f1(Q_FADE)}, dc)) * smoothstep(0.0004, 0.002, p.r + p.g + p.b);
  d3PhK += f * (1.0 - d3PhK);
  return mix(s, p * uD3QG.rgb, f);
}
vec3 d3Photo18(vec2 xz, vec3 s, float dc) {
  if (uD3RI.w < 0.5 || dc > ${f1(R_FADE)}) return s;
  vec2 c = floor(xz / ${f1(R_CELL)}), w = c - uD3RI.xy;
  if (w.x < 0.0 || w.y < 0.0 || w.x > ${f1(R_W - 0.5)} || w.y > ${f1(R_W - 0.5)}) return s;
  vec2 m = mod(c, ${f1(R_W)}); float sl = m.x + ${f1(R_W)} * m.y;
  if (mod(floor(uD3RI.z / exp2(sl)), 2.0) < 0.5) return s;
  // 各區（d03PhotoMeta 的 PHOTO_AREAS，編進著色器的常數）：範圍、色彩增益；區邊 450 m 漸變
  vec3 C = vec3(0.0); float e = -1.0;
${PHOTO_AREAS.map((a) => `  if (e < 0.0 && xz.x >= ${f1(a.box[0])} && xz.y >= ${f1(a.box[1])} && xz.x <= ${f1(a.box[2])} && xz.y <= ${f1(a.box[3])}) { C = vec3(${a.gain.map((g) => g.toFixed(4)).join(', ')}); e = min(min(xz.x - ${f1(a.box[0])}, ${f1(a.box[2])} - xz.x), min(xz.y - ${f1(a.box[1])}, ${f1(a.box[3])} - xz.y)); }`).join(String.fromCharCode(10))}
  if (e < 0.0) return s;
  vec2 r = xz - c * ${f1(R_CELL)} + ${f1(PHOTO_G)};
  vec3 p = textureGrad(tD3P, vec3(r / ${f1(PHOTO_T)}, sl), dFdx(xz) / ${f1(PHOTO_T)}, dFdy(xz) / ${f1(PHOTO_T)}).rgb;
  float f = smoothstep(0.0, 450.0, e) * smoothstep(0.0004, 0.002, p.r + p.g + p.b) * (1.0 - smoothstep(${f1(R_FADE - 700)}, ${f1(R_FADE)}, dc));
  d3PhK += f * (1.0 - d3PhK);
  return mix(s, p * C, f);
}
vec3 d3PhotoAll(vec2 xz, vec3 s) {
  float dc = length(xz - cameraPosition.xz);
  s = d3PhotoFar(xz, s, dc);
  s = d3Photo17(xz, s, dc);
  return d3Photo18(xz, s, dc);
}
`;

type Stream = {
  W: number; cell: number; tile: number; maxQ: number;
  urlAt: (i: number, j: number) => string | undefined;
  U: { value: THREE.Vector4 };      // 視窗原點 (i0, j0)、已載入位元
  slotKey: Int32Array; pending: Set<number>; base: number;
  lastT: number; wi0: number; wj0: number; waiters: (() => void)[]; deferCam: THREE.Vector3 | null; bad: boolean; on: boolean;
};
const KEY = (i: number, j: number) => (j + 4096) * 8192 + (i + 4096);
function mkStream(W: number, cell: number, tile: number, maxQ: number, urlAt: Stream['urlAt'], U: Stream['U']): Stream {
  return { W, cell, tile, maxQ, urlAt, U, slotKey: new Int32Array(W * W).fill(-1), pending: new Set(), base: 0, lastT: 0, wi0: -99, wj0: -99, waiters: [], deferCam: null, bad: false, on: false };
}
const pmod = (a: number, w: number) => ((a % w) + w) % w;      // 負格號（桃園 i<0）也要對 GLSL mod
const nm = (p: string, i: number, j: number) => `${p}_${i}_${j}`.replace(/-/g, 'm');

/**
 * 46.39：外圈（本體格子以外）的航照放在遊戲資料夾的 assets_local/（不進 git，只在導演本機）；有 list.json 才用，讀不到就只有本體。
 * 46.55：分級後的外圈航照在 assets_local/photo_tiers/：list.json 的 q（1.1 m）、r（2.2 m）、f（遠景 4 m）、p（0.5 m z18）。
 *   沒有這個資料夾時退回舊的 photo17o（全部當 1.1 m）。
 */
export const OUTER_TIERS_DIR = './assets_local/photo_tiers/', OUTER17_DIR = './assets_local/photo17o/';
const OQ = new Map<string, string>(), OF = new Map<string, string>(), OP = new Map<string, string>(), OTIER = new Map<string, number>();
export const outer17Count = () => OQ.size;

/** z17 格 (i, j) 的等級：0＝1.1 m、1＝2.2 m、2＝4 m（只有遠景層）或沒有資料 */
function q17Tier(i: number, j: number): number {
  const a = i - Q_I0, b = j - Q_J0;
  if (a >= 0 && b >= 0 && a < Q_NI && b < Q_NJ) { const t = Q_TIER.charCodeAt(b * Q_NI + a) - 48; return t === 1 ? 0 : t === 2 ? 1 : 2; }
  return OTIER.get(nm('q', i, j)) ?? 2;
}
const Z17 = mkStream(Q_W, Q_CELL, Q_T, 3, (i, j) => {
  const a = i - Q_I0, b = j - Q_J0;
  if (a >= 0 && b >= 0 && a < Q_NI && b < Q_NJ) return Q_URLS[b * Q_NI + a] || undefined;
  return OQ.get(nm('q', i, j));
}, U_D3QI);

/** z18（0.5 m）：塊 (i, j) 左上角 = (i × 2016 − 16, j × 2016 − 16) */
const R_MAP = new Map<number, string>();
PHOTO_LAYERS.forEach(([x, z], k) => { const u = PHOTO_URLS[k]; if (u) R_MAP.set(KEY(Math.round((x + PHOTO_G) / R_CELL), Math.round((z + PHOTO_G) / R_CELL)), u); });
const Z18 = mkStream(R_W, R_CELL, PHOTO_T, 3, (i, j) => R_MAP.get(KEY(i, j)) ?? OP.get(nm('p', i, j)), U_D3RI);

/** 46.55：遠景（4 m）：塊 (i, j) 管 [i × 16128, (i + 1) × 16128) */
const ZF = mkStream(F_W, F_CELL, Q_T, 2, (i, j) => {
  const a = i - F_I0, b = j - F_J0;
  if (a >= 0 && b >= 0 && a < F_NI && b < F_NJ && F_URLS[b * F_NI + a]) return F_URLS[b * F_NI + a];
  return OF.get(nm('f', i, j));
}, U_D3FI);
const ALL = [Z18, Z17, ZF];

let outerAsked = false;
function loadOuterList() {
  if (outerAsked || typeof fetch === 'undefined') return; outerAsked = true;
  const wide = () => { U_D3QB.value.set(-194400, -194400, 194400, 194400); for (const S of ALL) { S.lastT = 0; if (S.wi0 > -99) syncBits(S); } };
  const old = () => fetch(OUTER17_DIR + 'list.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
    const c: string[] = j && Array.isArray(j.cells) ? j.cells : [];
    if (!c.length) return;
    for (const n of c) { OQ.set(n, OUTER17_DIR + n + '.ktx2'); OTIER.set(n, 0); }
    wide();
  }).catch(() => { /* 沒有本機外圈航照：照舊 */ });
  fetch(OUTER_TIERS_DIR + 'list.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (!j || !Array.isArray(j.q)) { void old(); return; }
    for (const n of j.q as string[]) { OQ.set(n, OUTER_TIERS_DIR + n + '.ktx2'); OTIER.set(n, 0); }
    for (const n of (j.r || []) as string[]) { const q = 'q' + n.slice(1); OQ.set(q, OUTER_TIERS_DIR + n + '.ktx2'); OTIER.set(q, 1); }
    for (const n of (j.f || []) as string[]) OF.set(n, OUTER_TIERS_DIR + n + '.ktx2');
    for (const n of (j.p || []) as string[]) OP.set(n, OUTER_TIERS_DIR + n + '.ktx2');
    wide();
  }).catch(() => { void old(); });
}

let arr: THREE.CompressedArrayTexture | null = null, fmt = 0, nMip = 0, mipLen: number[] = [];

/** 第三關電腦版才開（手機貼圖記憶體不夠） */
export function photoStreamEnable(ok: boolean) {
  Z17.on = ok && Q_NI * Q_NJ > 0;
  Z18.on = ZF.on = ok;
  if (ok) loadOuterList();
  return Z17.on || Z18.on || ZF.on;
}
/** 共用陣列總層數：z18 視窗＋z17 視窗＋遠景視窗 */
export const photoStreamSlots = () => (Z18.on ? R_SLOTS : 0) + (Z17.on ? Q_SLOTS : 0) + (ZF.on ? F_SLOTS : 0);
/** d03Tex 用一張樣本塊決定格式後建好空白陣列交過來：z18 在第 0 層起、z17、遠景接在後面（同格式、同 mipmap 數） */
export function photoStreamAttach(a: THREE.CompressedArrayTexture) {
  arr = a; fmt = a.format as number; nMip = a.mipmaps!.length;
  mipLen = a.mipmaps!.map((m: any) => m.data.length / a.image.depth);
  Z18.base = 0; Z17.base = Z18.on ? R_SLOTS : 0; ZF.base = Z17.base + (Z17.on ? Q_SLOTS : 0);
  if (Z18.on) U_D3RI.value.w = 1;
  if (Z17.on) { U_D3QA.value.z = 1; U_D3QG.value.w = Z17.base; }
  if (ZF.on) { U_D3QA.value.x = ZF.base; U_D3QA.value.y = 1; }
  for (const S of ALL) if (S.deferCam) { const c = S.deferCam; S.deferCam = null; update(S, c, true); }
}
export function photoStreamFail() { for (const S of ALL) { S.bad = true; S.deferCam = null; flush(S); } }
function flush(S: Stream) { const w = S.waiters.splice(0); for (const f of w) f(); }

const slotOf = (S: Stream, k: number) => pmod(k % 8192 - 4096, S.W) + S.W * pmod(Math.floor(k / 8192) - 4096, S.W);
const inWin = (S: Stream, k: number) => { const i = k % 8192 - 4096, j = Math.floor(k / 8192) - 4096; return i >= S.wi0 && i < S.wi0 + S.W && j >= S.wj0 && j < S.wj0 + S.W; };

/** 重算著色器的「已載入」位元：視窗內、且該層放的就是這一塊。z17 另外算視窗 25 格的等級 */
function syncBits(S: Stream) {
  let lo = 0, hi = 0;
  for (let s = 0; s < S.W * S.W; s++) { const k = S.slotKey[s]; if (k < 0 || !inWin(S, k)) continue; if (s < 13) lo += 2 ** s; else hi += 2 ** (s - 13); }
  if (S === Z18) S.U.value.set(S.wi0, S.wj0, lo + hi * 2 ** 13, S.U.value.w);
  else S.U.value.set(S.wi0, S.wj0, lo, hi);
  if (S === Z17) {
    const t = [0, 0, 0];
    for (let gj = S.wj0; gj < S.wj0 + S.W; gj++) for (let gi = S.wi0; gi < S.wi0 + S.W; gi++) {
      const s = pmod(gi, S.W) + S.W * pmod(gj, S.W), c = s < 12 ? 0 : s < 24 ? 1 : 2, b = s < 12 ? s : s < 24 ? s - 12 : 0;
      t[c] += q17Tier(gi, gj) * 4 ** b;
    }
    U_D3QT.value.set(t[0], t[1], t[2], 0);
  }
}

/**
 * 46.36（ROG 逐幀追蹤 spike36：每跨過一格就有 3～4 幀 48～67 ms，最慢都是 compressedTexSubImage3D 一次傳整層）：
 *   新的一塊自己用 WebGL 分條上傳：最大的 mip 切成 256 列一條，每幀最多約 4 MB，整層傳完才打開著色器的「已載入」位元。
 * 46.55（記憶體）：陣列第一次上傳只傳全 0（d03Tex 各層共用同一塊全 0 的記憶體，傳完就丟），不再在 CPU 端留 66 層的鏡像；
 *   在那之前讀到的塊先排隊，第一次上傳後那一幀全部傳完（讀取畫面），之後照舊每幀 4 MB。
 *   2.2 m 郊區塊（1024²）的第 l 層放到陣列的第 l + 1 層。
 */
let rdr: THREE.WebGLRenderer | null = null, glFmt = 0, mirrorFreed = false, burst = false;
const STRIP_ROWS = 256;
type Job = { S: Stream; k: number; key: number; L: number; gen: number; level: number; y0: number; rows: number; data: Uint8Array; last: boolean };
const jobs: Job[] = [];
const slotGen = new Int32Array(128);
export function photoStreamRenderer(r: THREE.WebGLRenderer) {
  rdr = r;
  const gl = r.getContext() as WebGL2RenderingContext; if (!(gl as any).compressedTexSubImage3D) return;
  const o = gl.compressedTexSubImage3D.bind(gl);
  (gl as any).compressedTexSubImage3D = (...a: any[]) => { if (!glFmt && a[1] === 0 && arr && a[5] === arr.image.width && a[6] === arr.image.height) glFmt = a[8]; return (o as any)(...a); };
}
function glReady() {
  if (!rdr || !arr || !glFmt) return null;
  const p: any = rdr.properties.get(arr);
  return p && p.__webglTexture && p.__version === arr.version ? p.__webglTexture : null;
}
function place(S: Stream, key: number, t: THREE.CompressedTexture) {
  const mm = t.mipmaps as any[], w = (t.image as any).width as number;
  const lo = Math.round(Math.log2(S.tile / w));      // 46.55：從陣列的第幾層開始放（2.2 m 郊區塊 = 1）
  const okLo = S === Z17 ? lo === 0 || lo === 1 : lo === 0;
  if (!arr || !inWin(S, key) || t.format !== fmt || !okLo || mm.length !== nMip - lo || mm[0].data.length !== mipLen[lo]) { t.dispose(); return; }
  const k = slotOf(S, key), L = S.base + k;
  S.slotKey[k] = -1; syncBits(S);      // 這層原本那塊一定已在視窗外（著色器不會用到），先清再寫
  const gen = ++slotGen[L];
  for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].L === L) jobs.splice(i, 1);
  // 4×4 區塊格式：一列區塊的位元組 = 該層大小 ÷ 區塊列數
  const H0 = (arr.image as any).height, q: Job[] = [];
  for (let l = lo; l < nMip; l++) {
    const h = Math.max(1, H0 >> l), br = Math.ceil(h / 4), rowB = mipLen[l] / br, src = mm[l - lo].data as Uint8Array;
    if (rowB !== Math.floor(rowB)) { q.length = 0; break; }
    for (let y = 0; y < h; y += STRIP_ROWS) {
      const rows = Math.min(STRIP_ROWS, h - y), b0 = (y / 4) * rowB, b1 = Math.ceil((y + rows) / 4) * rowB;
      q.push({ S, k, key, L, gen, level: l, y0: y, rows, data: src.subarray(b0, b1), last: false });
    }
  }
  if (q.length) { q[q.length - 1].last = true; jobs.push(...q); }
  t.dispose();      // 只放掉 three.js 這邊的記錄；分條資料留在 jobs 裡，傳完就沒人引用
}
/** 每幀：分條上傳，約 4 MB／幀（最大 mip 一條 256 列 ≈ 0.5～1 MB） */
function pumpJobs() {
  if (!mirrorFreed && glReady()) { for (const m of arr!.mipmaps as any[]) m.data = new Uint8Array(0); mirrorFreed = true; burst = true; }
  if (!jobs.length) { burst = false; return; }
  const tex = glReady(); if (!tex || !rdr || !arr) return;
  const gl = rdr.getContext() as WebGL2RenderingContext, st: any = rdr.state;
  const W0 = (arr.image as any).width;
  st.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  let bytes = 0;
  const cap = burst ? Infinity : 4 << 20;
  while (jobs.length && bytes < cap) {
    const j = jobs.shift()!;
    if (slotGen[j.L] !== j.gen) continue;
    const w = Math.max(1, W0 >> j.level);
    gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY, j.level, 0, j.y0, j.L, w, j.rows, 1, glFmt, j.data);
    bytes += j.data.length;
    if (j.last && inWin(j.S, j.key)) { j.S.slotKey[j.k] = j.key; syncBits(j.S); }
  }
  if (!jobs.length) burst = false;
  st.unbindTexture();
}

/**
 * 每 0.25 秒把視窗對準鏡頭（奇數視窗：鏡頭塊居中；z18 4×4：鏡頭離視窗邊至少 1.5 塊），缺的依距離由近到遠載入，
 * 同時最多 maxQ 個在路上。done：這一批全部到齊時呼叫（出擊前的讀取畫面用）。
 */
function update(S: Stream, cam: THREE.Vector3, force = false, done?: () => void) {
  if (!S.on || S.bad) { done?.(); return; }
  if (!arr) { if (force) { S.deferCam = cam.clone(); if (done) S.waiters.push(done); } else done?.(); return; }
  const now = performance.now();
  if (!force && now - S.lastT < 250) return;
  S.lastT = now;
  const fx = cam.x / S.cell, fz = cam.z / S.cell;
  const i0 = S.W % 2 ? Math.floor(fx) - (S.W >> 1) : Math.round(fx) - (S.W >> 1);
  const j0 = S.W % 2 ? Math.floor(fz) - (S.W >> 1) : Math.round(fz) - (S.W >> 1);
  if (i0 !== S.wi0 || j0 !== S.wj0) { S.wi0 = i0; S.wj0 = j0; syncBits(S); }
  const want: [number, number, string][] = [];
  for (let gj = S.wj0; gj < S.wj0 + S.W; gj++) for (let gi = S.wi0; gi < S.wi0 + S.W; gi++) {
    const u = S.urlAt(gi, gj); if (!u) continue;
    const key = KEY(gi, gj); if (S.slotKey[slotOf(S, key)] === key || S.pending.has(key) || jobs.some((j) => j.S === S && j.key === key && slotGen[j.L] === j.gen)) continue;
    const x0 = gi * S.cell, z0 = gj * S.cell;
    want.push([key, Math.hypot(Math.max(0, x0 - cam.x, cam.x - x0 - S.cell), Math.max(0, z0 - cam.z, cam.z - z0 - S.cell)), u]);
  }
  want.sort((a, b) => a[1] - b[1]);
  const go = want.slice(0, force ? want.length : Math.max(0, S.maxQ - S.pending.size));
  if (done) S.waiters.push(done);
  if (!go.length) { if (!S.pending.size) flush(S); return; }
  for (const [k] of go) S.pending.add(k);
  const ok = loadKtx2Raw(go.map((g) => g[2]), (q, t) => {
    const k = go[q][0]; S.pending.delete(k);
    if (t) perfRun('photo.place', () => place(S, k, t as THREE.CompressedTexture));
    if (!S.pending.size) flush(S);
  });
  if (!ok) { S.bad = true; for (const [k] of go) S.pending.delete(k); flush(S); }
}

/** 每幀呼叫（WorldView）；force＋done：出擊前讀取畫面等 z18、z17、遠景視窗都到齊 */
export function photoStreamUpdate(cam: THREE.Vector3, force = false, done?: () => void) {
  if (!done) { perfRun('photo.pump', pumpJobs); for (const S of ALL) update(S, cam, force); return; }
  let n = ALL.length; const one = () => { if (--n === 0) done(); };
  for (const S of ALL) update(S, cam, force, one);
}
/** 測試用：目前放在陣列裡的塊數 */
export const photoStreamLoaded = () => ({ z18: Array.from(Z18.slotKey).filter((k) => k >= 0).length, z17: Array.from(Z17.slotKey).filter((k) => k >= 0).length, far: Array.from(ZF.slotKey).filter((k) => k >= 0).length });
