import * as THREE from 'three';
import { loadKtx2Raw } from './ktx2Tex';
import { perfRun } from '../world/perfLog';
import { Q_CELL, Q_T, Q_G, Q_I0, Q_J0, Q_NI, Q_NJ, Q_BOX, Q_GAIN } from '../world/d03Photo17Meta';
import { Q_URLS } from './d03Photo17Urls';
import { PHOTO_LAYERS, PHOTO_T, PHOTO_G } from '../world/d03PhotoMeta';
import { PHOTO_URLS } from './d03PhotoUrls';

/**
 * 46.24（導演：航照擴大到整張可見地圖，目標模擬飛行等級）：國土測繪中心正射影像（z17，真實約 1.2 m＝遊戲 2 m 一像素）
 *   分塊串流。每塊 4032 m（2×2 個 46.16 的 2016 m 格），一張 2048² KTX2（四邊各 16 像素重疊）。
 *   46.24b（ROG：多一張貼圖就超過顯示卡 16 個取樣器上限，地面整片沒畫）：不另開貼圖——和 46.16 的 z18 航照共用同一個貼圖陣列
 *   （tD3P：前面是 z18 固定層，後面 Q_SLOTS 層給串流），索引用 uniform 陣列（每塊一個數字：層號＋1）。
 *   依鏡頭距離載入最近的塊、丟掉最遠的；著色器（d03Tex.ts d3Sat）z18 重點區優先，離鏡頭 Q_FADE 外淡回衛星底色。手機不讀。
 */
// 46.24c（ROG：uniform 陣列動態索引那版，地面著色器第一次編譯 14 秒）：改成「環狀 5×5 視窗」——塊 (i, j) 固定放在
//   第 (i mod 5) + 5 (j mod 5) 層；著色器只要視窗原點與 25 個「已載入」位元，不用查表。鏡頭所在塊 ±2 塊（至少 8 km）都在視窗內。
export const Q_W = 5, Q_SLOTS = Q_W * Q_W, Q_FADE = 8000;
/** x0, z0（第一格左上角）、欄數（0＝停用）、列數 */
export const U_D3QA = { value: new THREE.Vector4(Q_I0 * Q_CELL, Q_J0 * Q_CELL, 0, Q_NJ) };
/** 資料範圍 [x0, z0, x1, z1]（邊上淡出） */
export const U_D3QB = { value: new THREE.Vector4(Q_BOX[0], Q_BOX[1], Q_BOX[2], Q_BOX[3]) };
/** 增益 rgb、第一個串流層 */
export const U_D3QG = { value: new THREE.Vector4(Q_GAIN[0], Q_GAIN[1], Q_GAIN[2], 0) };
/** 視窗原點 (i0, j0)、已載入位元（0–12、13–24） */
export const U_D3QI = { value: new THREE.Vector4(-99, -99, 0, 0) };

/** 放在 d3Sat 前（需要 tD3P、d3PhK） */
export const D03_PHOTO_STREAM_GLSL = `
uniform vec4 uD3QI; uniform vec4 uD3QA; uniform vec4 uD3QB; uniform vec4 uD3QG;
vec3 d3Photo17(vec2 xz, vec3 s) {
  if (uD3QA.z < 0.5 || d3PhK > 0.999) return s;
  if (xz.x < uD3QB.x || xz.y < uD3QB.y || xz.x > uD3QB.z || xz.y > uD3QB.w) return s;
  vec2 c = floor(xz / ${Q_CELL.toFixed(1)});      // 絕對格號（和 slotOf 同一套）
  vec2 w = c - uD3QI.xy;
  if (w.x < 0.0 || w.y < 0.0 || w.x > ${(Q_W - 0.5).toFixed(1)} || w.y > ${(Q_W - 0.5).toFixed(1)}) return s;
  vec2 m = mod(c, ${Q_W.toFixed(1)});
  float sl = m.x + ${Q_W.toFixed(1)} * m.y;
  float bits = sl < 12.5 ? uD3QI.z : uD3QI.w, b = sl < 12.5 ? sl : sl - 13.0;
  if (mod(floor(bits / exp2(b)), 2.0) < 0.5) return s;
  float g = ${(Q_G * Q_CELL / (Q_T - 2 * Q_G)).toFixed(3)}, span = ${(Q_T * Q_CELL / (Q_T - 2 * Q_G)).toFixed(3)};
  vec2 r = xz - c * ${Q_CELL.toFixed(1)} + g;
  vec3 p = textureGrad(tD3P, vec3(r / span, uD3QG.w + sl), dFdx(xz) / span, dFdy(xz) / span).rgb;
  float e = min(min(xz.x - uD3QB.x, uD3QB.z - xz.x), min(xz.y - uD3QB.y, uD3QB.w - xz.y));
  float dc = length(xz - cameraPosition.xz);
  float f = smoothstep(0.0, 450.0, e) * (1.0 - smoothstep(${(Q_FADE - 2000).toFixed(1)}, ${Q_FADE.toFixed(1)}, dc)) * smoothstep(0.0004, 0.002, p.r + p.g + p.b);
  f *= 1.0 - d3PhK;
  d3PhK += f;
  return mix(s, p * uD3QG.rgb, f);
}
`;

/**
 * 46.32（使用者：高解析航照要動態讀取）：串流共用一套「環狀視窗」——z17（4032 m 塊、5×5）與 46.16 的 z18 重點區
 *   （2016 m 塊、4×4，之前進關一次讀 40 層約 224 MB）。兩者共用同一個貼圖陣列 tD3P：前 R_SLOTS 層給 z18、後 Q_SLOTS 層給 z17。
 *   塊 (i, j) 固定放在視窗第 (i mod W) + W (j mod W) 層；著色器只要視窗原點與「已載入」位元。
 */
type Stream = {
  W: number; cell: number; tile: number; maxQ: number;
  urlAt: (i: number, j: number) => string | undefined;
  U: { value: THREE.Vector4 };      // 視窗原點 (i0, j0)、已載入位元（0–12、13–24）
  slotKey: Int32Array; pending: Set<number>; base: number;
  lastT: number; wi0: number; wj0: number; waiters: (() => void)[]; deferCam: THREE.Vector3 | null; bad: boolean; on: boolean;
};
const KEY = (i: number, j: number) => (j + 4096) * 8192 + (i + 4096);
function mkStream(W: number, cell: number, tile: number, maxQ: number, urlAt: Stream['urlAt'], U: Stream['U']): Stream {
  return { W, cell, tile, maxQ, urlAt, U, slotKey: new Int32Array(W * W).fill(-1), pending: new Set(), base: 0, lastT: 0, wi0: -99, wj0: -99, waiters: [], deferCam: null, bad: false, on: false };
}
const pmod = (a: number, w: number) => ((a % w) + w) % w;      // 負格號（桃園 i<0）也要對 GLSL mod

/** z17：Q 格（i, j 為絕對格號） */
/**
 * 46.39（使用者：外圈也要航照；不用管 GitHub Pages 容量，在他本機跑）：外圈格（本體格子以外）放在遊戲資料夾的 assets_local/photo17o/
 *   （不進 git，ROG 上 _tools/o17/run_o17.py 產生），有 list.json 才用；Pages 上沒有這個資料夾 → 讀不到就照舊只有本體航照、外圈衛星底色。
 */
export const OUTER17_DIR = './assets_local/photo17o/';
const OUTER17 = new Set<string>();
export const outer17Count = () => OUTER17.size;
const Z17 = mkStream(Q_W, Q_CELL, Q_T, 3, (i, j) => {
  const a = i - Q_I0, b = j - Q_J0;
  if (a >= 0 && b >= 0 && a < Q_NI && b < Q_NJ && Q_URLS[b * Q_NI + a]) return Q_URLS[b * Q_NI + a];
  const n = `q_${i}_${j}`.replace(/-/g, 'm');
  return OUTER17.has(n) ? OUTER17_DIR + n + '.ktx2' : undefined;
}, U_D3QI);
let outerAsked = false;
function loadOuterList() {
  if (outerAsked || typeof fetch === 'undefined') return; outerAsked = true;
  fetch(OUTER17_DIR + 'list.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
    const c: string[] = j && Array.isArray(j.cells) ? j.cells : [];
    if (!c.length) return;
    for (const n of c) OUTER17.add(n);
    U_D3QB.value.set(-194400, -194400, 194400, 194400);      // 資料範圍改成整張地圖（缺的格子著色器看「已載入」位元退回衛星）
    Z17.lastT = 0;
  }).catch(() => { /* 沒有本機外圈航照：照舊 */ });
}

/** z18 重點區：每層左上角 = (i × 2016 − 16, j × 2016 − 16) */
export const R_W = 4, R_SLOTS = R_W * R_W, R_CELL = PHOTO_T - 2 * PHOTO_G, R_FADE = 3000;
const R_MAP = new Map<number, string>();
PHOTO_LAYERS.forEach(([x, z], k) => { const u = PHOTO_URLS[k]; if (u) R_MAP.set(KEY(Math.round((x + PHOTO_G) / R_CELL), Math.round((z + PHOTO_G) / R_CELL)), u); });
/** 視窗原點 (i0, j0)、已載入位元（16 位元）、z18 開關 */
export const U_D3RI = { value: new THREE.Vector4(-99, -99, 0, 0) };
const Z18 = mkStream(R_W, R_CELL, PHOTO_T, 3, (i, j) => R_MAP.get(KEY(i, j)), U_D3RI);

let arr: THREE.CompressedArrayTexture | null = null, fmt = 0, nMip = 0, mipLen: number[] = [];

/** 第三關電腦版才開（手機貼圖記憶體不夠） */
export function photoStreamEnable(ok: boolean) {
  Z17.on = ok && Q_NI * Q_NJ > 0 && Q_URLS.some((u) => !!u);
  if (Z17.on) loadOuterList();
  Z18.on = ok && R_MAP.size > 0;
  return Z17.on || Z18.on;
}
/** 共用陣列總層數：z18 視窗＋z17 視窗 */
export const photoStreamSlots = () => (Z18.on ? R_SLOTS : 0) + (Z17.on ? Q_SLOTS : 0);
/** d03Tex 用一張樣本塊決定格式後建好空白陣列交過來：z18 在第 0 層起、z17 接在後面（同格式、同 mipmap 數） */
export function photoStreamAttach(a: THREE.CompressedArrayTexture) {
  arr = a; fmt = a.format as number; nMip = a.mipmaps!.length;
  mipLen = a.mipmaps!.map((m: any) => m.data.length / a.image.depth);
  Z18.base = 0; Z17.base = Z18.on ? R_SLOTS : 0;
  if (Z18.on) U_D3RI.value.w = 1;
  if (Z17.on) { U_D3QA.value.z = Q_NI; U_D3QG.value.w = Z17.base; }
  for (const S of [Z18, Z17]) if (S.deferCam) { const c = S.deferCam; S.deferCam = null; update(S, c, true); }
}
export function photoStreamFail() { for (const S of [Z18, Z17]) { S.bad = true; S.deferCam = null; flush(S); } }
function flush(S: Stream) { const w = S.waiters.splice(0); for (const f of w) f(); }

const slotOf = (S: Stream, k: number) => pmod(k % 8192 - 4096, S.W) + S.W * pmod(Math.floor(k / 8192) - 4096, S.W);
const inWin = (S: Stream, k: number) => { const i = k % 8192 - 4096, j = Math.floor(k / 8192) - 4096; return i >= S.wi0 && i < S.wi0 + S.W && j >= S.wj0 && j < S.wj0 + S.W; };

/** 重算著色器的「已載入」位元：視窗內、且該層放的就是這一塊 */
function syncBits(S: Stream) {
  let lo = 0, hi = 0;
  for (let s = 0; s < S.W * S.W; s++) { const k = S.slotKey[s]; if (k < 0 || !inWin(S, k)) continue; if (s < 13) lo += 2 ** s; else hi += 2 ** (s - 13); }
  S.U.value.set(S.wi0, S.wj0, S === Z18 ? lo + hi * 2 ** 13 : lo, S === Z18 ? S.U.value.w : hi);
}

/**
 * 46.36（ROG 逐幀追蹤 spike36：飛行中每跨過一格 2 km 航照，就有 3～4 幀 48～67 ms，最慢都是 compressedTexSubImage3D 一次傳整層 23～38 ms）：
 *   陣列貼圖已經在顯示卡上之後，新的一塊改成自己用 WebGL 分條上傳：最大的 mip 切成 256 列一條，每幀最多約 4 ms 的上傳量，
 *   整層傳完才打開著色器的「已載入」位元（傳到一半不會被取樣）。還沒上傳過（讀取畫面）或抓不到格式時照舊交給 three.js
 */
let rdr: THREE.WebGLRenderer | null = null, glFmt = 0, mirrorFreed = false;
const STRIP_ROWS = 256;
type Job = { S: Stream; k: number; key: number; L: number; gen: number; level: number; y0: number; rows: number; data: Uint8Array; last: boolean };
const jobs: Job[] = [];
const slotGen = new Int32Array(64);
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
  const mm = t.mipmaps as any[];
  if (!arr || !inWin(S, key) || t.format !== fmt || mm.length !== nMip || (t.image as any).width !== S.tile || mm[0].data.length !== mipLen[0]) { t.dispose(); return; }
  const k = slotOf(S, key), L = S.base + k;
  S.slotKey[k] = -1; syncBits(S);      // 這層原本那塊一定已在視窗外（著色器不會用到），先清再寫
  if (!mirrorFreed) for (let l = 0; l < nMip; l++) (arr.mipmaps![l] as any).data.set(mm[l].data, mipLen[l] * L);
  else if (!glReady()) { t.dispose(); return; }      // 不會發生：放掉 CPU 鏡像時顯示卡上一定已經有這張陣列
  const gen = ++slotGen[L];
  for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].L === L) jobs.splice(i, 1);
  if (glReady()) {
    // 4×4 區塊格式：一列區塊的位元組 = 該層大小 ÷ 區塊列數
    const W0 = (arr.image as any).width, H0 = (arr.image as any).height, q: Job[] = [];
    for (let l = 0; l < nMip; l++) {
      const h = Math.max(1, H0 >> l), br = Math.ceil(h / 4), rowB = mipLen[l] / br, src = (mirrorFreed ? mm[l].data : (arr.mipmaps![l] as any).data) as Uint8Array, base = mirrorFreed ? 0 : mipLen[l] * L;
      if (rowB !== Math.floor(rowB)) { q.length = 0; break; }
      for (let y = 0; y < h; y += STRIP_ROWS) {
        const rows = Math.min(STRIP_ROWS, h - y), b0 = (y / 4) * rowB, b1 = Math.ceil((y + rows) / 4) * rowB;
        q.push({ S, k, key, L, gen, level: l, y0: y, rows, data: src.subarray(base + b0, base + b1), last: false });
      }
      void W0;
    }
    if (q.length) { q[q.length - 1].last = true; jobs.push(...q); t.dispose(); return; }
  }
  arr.addLayerUpdate(L); arr.needsUpdate = true;
  S.slotKey[k] = key; syncBits(S);
  t.dispose();
}
/** 每幀：分條上傳，約 4 MB／幀（最大 mip 一條 256 列 ≈ 0.5～1 MB） */
function pumpJobs() {
  // 46.48（記憶體）：整張陣列第一次傳上顯示卡之後，就不再需要 CPU 端的整份鏡像（41 層約 220 MB）；之後的新塊直接用讀進來的那份分條上傳
  if (!mirrorFreed && glReady()) { for (const m of arr!.mipmaps as any[]) m.data = new Uint8Array(0); mirrorFreed = true; }
  if (!jobs.length) return;
  const tex = glReady(); if (!tex || !rdr || !arr) return;
  const gl = rdr.getContext() as WebGL2RenderingContext, st: any = rdr.state;
  const W0 = (arr.image as any).width;
  st.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  let bytes = 0;
  while (jobs.length && bytes < 4 << 20) {
    const j = jobs.shift()!;
    if (slotGen[j.L] !== j.gen) continue;
    const w = Math.max(1, W0 >> j.level);
    gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY, j.level, 0, j.y0, j.L, w, j.rows, 1, glFmt, j.data);
    bytes += j.data.length;
    if (j.last && inWin(j.S, j.key)) { j.S.slotKey[j.k] = j.key; syncBits(j.S); }
  }
  st.unbindTexture();
}

/**
 * 每 0.25 秒把視窗對準鏡頭（z17 5×5：鏡頭塊 ±2；z18 4×4：鏡頭離視窗邊至少 1.5 塊＝3 km），缺的依距離由近到遠載入，
 * 同時最多 3 個在路上。done：這一批全部到齊時呼叫（出擊前的讀取畫面用）。
 */
function update(S: Stream, cam: THREE.Vector3, force = false, done?: () => void) {
  if (!S.on || S.bad) { done?.(); return; }
  if (!arr) { if (force) { S.deferCam = cam.clone(); if (done) S.waiters.push(done); } else done?.(); return; }
  const now = performance.now();
  if (!force && now - S.lastT < 250) return;
  S.lastT = now;
  // 奇數視窗：鏡頭塊居中；偶數視窗：依鏡頭在塊內的位置往近的那邊多留一塊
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

/** 每幀呼叫（WorldView）；force＋done：出擊前讀取畫面等 z18、z17 視窗都到齊 */
export function photoStreamUpdate(cam: THREE.Vector3, force = false, done?: () => void) {
  if (!done) { perfRun('photo.pump', pumpJobs); update(Z18, cam, force); update(Z17, cam, force); return; }
  let n = 2; const one = () => { if (--n === 0) done(); };
  update(Z18, cam, force, one); update(Z17, cam, force, one);
}
/** 測試用：目前放在陣列裡的塊數 */
export const photoStreamLoaded = () => ({ z18: Array.from(Z18.slotKey).filter((k) => k >= 0).length, z17: Array.from(Z17.slotKey).filter((k) => k >= 0).length });
