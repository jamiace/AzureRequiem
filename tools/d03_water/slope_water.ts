/**
 * 46.xx（導演：依真實水體放水；石門溢洪道洩槽不能被挖成深溝）：細部區河道水面層（WAT1）重算「陡溪」那一段。
 *   detail_water.py 的水位有「每 8 m 最多升 0.4 m」的上限，陡溪的水位被壓在地面下幾十到幾百公尺，地面被挖成窄深溝（46.xx repairSunkWater 讀入時補回、拿掉水面）。
 *   這裡改寫資料：那些格（同 repairSunkWater 的判斷：兩岸都比水面高 16 m 起、沿相連水格擴到 6 m）
 *     - 落在水庫構造物（d03DamMask DAM_ZONES：溢洪道洩槽、閘門上游引水渠、壩體、堰…）裡的：不放水、不挖，地面＝兩岸內插（洩槽維持完整斜面）
 *     - 其他：地面估回兩岸內插高度 g，水面＝g − SURF_D 沿相連水格做「往出口單調下降」（priority flood：從接到原本水面的格當出口往上游漫，窪處成小潭），
 *       河床＝水面 − BED_D；岸格（水面層外擴兩格）水面取最近的水格、地面至少高出水面 0.6（同 detail_water.py）
 *   不需要原始 OSM／DTM：河線位置就是原本的水面層（被壓下去的那些格），兩岸高度沒被挖過。
 *   用法：npx esbuild tools/d03_water/slope_water.ts --bundle --platform=node --format=cjs --loader:.bin=binary --outfile=.tmp/slope_water.cjs && node .tmp/slope_water.cjs [區名…]
 *     第一次執行把 assets/terrain/lazy/d03_<區>.bin 備份到 .tmp/orig/，之後一律從備份重算；
 *     輸出寫回 assets/terrain/lazy/（本機建置用），另複製一份到 .tmp/deploy/assets/terrain/lazy/（上傳清單）。
 *   【提案】SURF_D 0.8、BED_D 1.5、POND 1.5（原始高度，約真實 0.4／0.75／0.75 m）：水面大致單調往下游，窪處最多積 POND，再深就跟著地形走（不讓岸格墊成高堤）
 */
declare const require: any; declare const process: any; declare const Buffer: any;
import { repairSunkWater } from '../../src/world/d03Detail';
import { damZoneAt } from '../../src/world/d03DamMask';
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ROOT = process.cwd();
const REG: Record<string, [number, number]> = { shimen: [-37376, 74752], feitsui: [27136, 51200], keelung: [64800, 2048], hsinchu: [-91136, 76800] };
const SURF_D = 0.8, BED_D = 1.5, POND = 1.5;      // POND：窪處最多積水高出估計水面 1.5 m（再深就讓水面跟著地形，不築堤）
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(REG);
for (const name of names) {
  const [X0, Z0] = REG[name];
  const BIN = path.join(ROOT, 'assets/terrain/lazy', `d03_${name}.bin`), ORIG = path.join(ROOT, '.tmp/orig', `d03_${name}.bin`), DEP = path.join(ROOT, '.tmp/deploy/assets/terrain/lazy', `d03_${name}.bin`);
  fs.mkdirSync(path.dirname(ORIG), { recursive: true }); fs.mkdirSync(path.dirname(DEP), { recursive: true });
  if (!fs.existsSync(ORIG)) fs.copyFileSync(BIN, ORIG);
  const b: any = zlib.gunzipSync(fs.readFileSync(ORIG));
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), hd = new Int32Array(ab, 4, 5), nx = hd[0], nz = hd[1];
  if (hd[2] !== X0 || hd[3] !== Z0) throw new Error(name + ' 原點不符');
  const q = new Int16Array(ab, 24, nx * nz), h = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) { let a = 0; for (let i = 0; i < nx; i++) { a += q[j * nx + i]; h[j * nx + i] = a * 0.25; } }
  const tag = (p: number) => String.fromCharCode(...new Uint8Array(ab, p, 4));
  let o = 24 + nx * nz * 2; const covStart = o;
  if (tag(o) === 'COV1') { const c = new Int32Array(ab.slice(o + 4, o + 16)); o += 16 + c[0] * c[1] * 2; }
  const cov = Buffer.from(ab.slice(covStart, o));
  if (tag(o) !== 'WAT1') { console.log(name, '沒有水面層，略過'); continue; }
  const c = new Int32Array(ab.slice(o + 4, o + 12)); if (c[0] !== nx || c[1] !== nz) throw new Error('水面層大小不符');
  const wn = nx * nz, mb = new Uint8Array(ab, o + 12, Math.ceil(wn / 8)), v = new Int16Array(ab.slice(o + 12 + mb.length, o + 12 + mb.length + wn * 2));
  const wat = new Float32Array(wn);
  for (let j = 0; j < nz; j++) { let a = 0; for (let i = 0; i < nx; i++) { const k = j * nx + i; a += v[k]; wat[k] = (mb[k >> 3] >> (7 - (k & 7))) & 1 ? a * 0.25 : NaN; } }
  const isW = (k: number) => wat[k] === wat[k] && h[k] < wat[k];
  let vis0 = 0; const W0 = new Uint8Array(wn); for (let k = 0; k < wn; k++) if (isW(k)) { vis0++; W0[k] = 1; }
  // 1. 哪些格是被壓到地下的水（同 repairSunkWater）：在複本上跑，比對出補回的格與兩岸內插高度
  const h2 = h.slice(), w2 = wat.slice(); repairSunkWater(nx, nz, h2, w2);
  const S = new Uint8Array(wn); const g = new Float32Array(wn);
  let nS = 0, nDam = 0;
  for (let k = 0; k < wn; k++) if (isW(k) && !(w2[k] === w2[k] && h2[k] < w2[k])) {
    g[k] = h2[k];
    const x = X0 + (k % nx) * 8, z = Z0 + Math.floor(k / nx) * 8;
    if (damZoneAt(x, z)) { h[k] = h2[k]; wat[k] = NaN; nDam++; continue; }      // 構造物：不放水、不挖
    S[k] = 1; nS++;
  }
  // 2. 水面：z0 = g − SURF_D；從出口（接到其他水格的格）priority flood 往上游，level = max(z0, 下游 level)
  const lev = new Float32Array(wn).fill(NaN);
  const heap: number[] = [], hv: number[] = [];
  const push = (k: number, val: number) => { heap.push(k); hv.push(val); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (hv[p] <= hv[i]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; [hv[p], hv[i]] = [hv[i], hv[p]]; i = p; } };
  const pop = () => { const k = heap[0], val = hv[0], lk = heap.pop()!, lv = hv.pop()!; if (heap.length) { heap[0] = lk; hv[0] = lv; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < heap.length && hv[l] < hv[m]) m = l; if (r < heap.length && hv[r] < hv[m]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; [hv[m], hv[i]] = [hv[i], hv[m]]; i = m; } } return [k, val]; };
  const NB = [-nx - 1, -nx, -nx + 1, -1, 1, nx - 1, nx, nx + 1];
  const inb = (k: number, d: number) => { const i = k % nx, di = d === -nx - 1 || d === -1 || d === nx - 1 ? -1 : d === -nx + 1 || d === 1 || d === nx + 1 ? 1 : 0; const ii = i + di, kk = k + d; return ii >= 0 && ii < nx && kk >= 0 && kk < wn; };
  const z0 = (k: number) => g[k] - SURF_D;
  let outlets = 0;
  for (let k = 0; k < wn; k++) if (S[k]) {
    let ext = Infinity;
    for (const d of NB) if (inb(k, d)) { const p = k + d; if (!S[p] && isW(p)) ext = Math.min(ext, wat[p]); }
    if (ext <= z0(k)) { const L = z0(k); lev[k] = L; push(k, L); outlets++; }      // 只有比這格低的水（下游）才是出口；接到上游較高的水不算
  }
  // 每一群最低的格也當出口（水往最低處流；只靠接到別的水當出口時，群的下段若接不到水會被淹到出口高度）
  const seen = new Uint8Array(wn);
  for (let k = 0; k < wn; k++) if (S[k] && !seen[k]) {
    const st = [k], comp: number[] = []; seen[k] = 1; let has = false;
    while (st.length) { const a = st.pop()!; comp.push(a); if (lev[a] === lev[a]) has = true; for (const d of NB) if (inb(a, d)) { const p = a + d; if (S[p] && !seen[p]) { seen[p] = 1; st.push(p); } } }
    { void has; let m = comp[0]; for (const a of comp) if (z0(a) < z0(m)) m = a; if (lev[m] !== lev[m]) { lev[m] = z0(m); push(m, lev[m]); outlets++; } }
  }
  while (heap.length) {
    const [k, L] = pop(); if (L > lev[k] + 1e-3) continue;
    for (const d of NB) if (inb(k, d)) { const p = k + d; if (!S[p] || lev[p] === lev[p]) continue; lev[p] = Math.max(z0(p), Math.min(L, z0(p) + POND)); push(p, lev[p]); }
  }
  let over = 0, overMax = 0;
  for (let k = 0; k < wn; k++) if (S[k]) { wat[k] = lev[k]; h[k] = Math.min(g[k], lev[k] - BED_D); if (lev[k] > g[k] + 0.5) { over++; overMax = Math.max(overMax, lev[k] - g[k]); } }
  // 3. 岸格：S 旁 2 格內、不是水格的：水面取最近的 S 格、地面至少高出水面 0.6
  let rim = 0, rimUp = 0, rimN = 0;
  for (let k = 0; k < wn; k++) {
    if (S[k] || isW(k)) continue;
    const i = k % nx, j = (k - i) / nx; let best = Infinity, bw = NaN as number;
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue; const p = jj * nx + ii; if (!S[p]) continue; const d = di * di + dj * dj; if (d < best) { best = d; bw = wat[p]; } }
    if (best === Infinity) continue;
    if (wat[k] === wat[k]) bw = Math.min(wat[k], bw);
    // 岸格地面至少高出水面 0.6（同 detail_water.py），但最多墊高 2 m；再不夠就把這格的水面壓到地面下 0.6（陡溪斜向的岸，水面網格邊角藏到地下，不築堤）
    if (h[k] < bw + 0.6) { const up = Math.min(2, bw + 0.6 - h[k]); rimUp = Math.max(rimUp, up); if (bw + 0.6 - h[k] > 2) rimN++; h[k] += up; }
    wat[k] = Math.min(bw, h[k] - 0.6); rim++;
  }
  // 構造物裡被拿掉的水格旁、已經沒有水的岸格也拿掉
  for (let k = 0; k < wn; k++) {
    if (wat[k] !== wat[k] || isW(k)) continue;
    const i = k % nx, j = (k - i) / nx; let any = false;
    for (let dj = -2; dj <= 2 && !any; dj++) for (let di = -2; di <= 2 && !any; di++) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < nx && jj < nz && isW(jj * nx + ii)) any = true; }
    if (!any) wat[k] = NaN;
  }
  let vis1 = 0; for (let k = 0; k < wn; k++) if (isW(k)) vis1++;
  if (process.env.SW_DBG) { let a = 0, b2 = 0, c2 = 0; for (let k = 0; k < wn; k++) { if (S[k] && !isW(k)) a++; if (!S[k] && W0[k] && !isW(k)) { b2++; if (w2[k] !== w2[k]) c2++; } } let ln = 0, gn = 0, hn = 0; for (let k = 0; k < wn; k++) if (S[k]) { if (lev[k] !== lev[k]) ln++; if (g[k] !== g[k]) gn++; if (h[k] !== h[k]) hn++; if (!isW(k) && a < 9999 && ln + gn + hn === 0) { console.log('ex', g[k], lev[k], h[k], wat[k]); a = 99999; } } { let shown = 0; for (let k = 0; k < wn && shown < 3; k++) if (S[k] && lev[k] !== lev[k]) { shown++; console.log('nan cell', k % nx, Math.floor(k / nx), NB.map((d) => inb(k, d) ? (S[k + d] ? 'S' + (lev[k + d] === lev[k + d] ? 'v' : 'n') : isW(k + d) ? 'W' : '.') : 'x').join('')); } } console.log('lev NaN', ln, 'g NaN', gn, 'h NaN', hn); console.log('dbg S不可見', a, '原水格變不可見', b2, '其中 repair 也拿掉', c2); }
  // 4. 輸出（同 detail_water.py 格式）
  const q2 = new Int16Array(wn);
  for (let j = 0; j < nz; j++) { let prev = 0; for (let i = 0; i < nx; i++) { const k = j * nx + i, cur = Math.max(-32768, Math.min(32767, Math.round(h[k] * 4))); q2[k] = cur - prev; prev = cur; } }
  const bits = new Uint8Array(Math.ceil(wn / 8)), wv = new Int16Array(wn);
  for (let j = 0; j < nz; j++) { let prev = 0; for (let i = 0; i < nx; i++) { const k = j * nx + i; const has = wat[k] === wat[k]; if (has) bits[k >> 3] |= 1 << (7 - (k & 7)); const cur = has ? Math.max(-32767, Math.min(32767, Math.round(wat[k] * 4))) : 0; wv[k] = cur - prev; prev = cur; } }
  const head = Buffer.from(ab.slice(0, 24)), wh = Buffer.alloc(12); wh.write('WAT1', 0, 'latin1'); wh.writeInt32LE(nx, 4); wh.writeInt32LE(nz, 8);
  const out = zlib.gzipSync(Buffer.concat([head, Buffer.from(q2.buffer), cov, wh, Buffer.from(bits.buffer), Buffer.from(wv.buffer)]), { level: 9 });
  fs.writeFileSync(BIN, out); fs.copyFileSync(BIN, DEP);
  console.log(`${name}：陡溪格 ${nS}（構造物內不放水 ${nDam}）、出口 ${outlets}、水面高過估計地面 0.5 m 以上 ${over}（最多 ${overMax.toFixed(1)}）、岸格 ${rim}（墊高最多 ${rimUp.toFixed(1)}、水面壓到地下的 ${rimN}）；看得到的水格 ${vis0} → ${vis1}；${out.length} bytes`);
}
