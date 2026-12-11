// 46.77（導演：「建築物也不要再冒黑煙了，應該是灰煙 2 黑煙 1 的比例，而且不是純黑，是淺灰跟中灰」）：無畫面統計煙粒子的顏色。
//   1. 一般建築被飛彈打中（Effects.explosion，bldSmoke）、建築倒塌的爆炸（softSmoke ＋ bldSmoke）、倒塌過程（CollapseFx：炸毀的、被 101 壓垮的）
//      的煙／粉塵／塵土粒子：淺灰（0.70–0.80）：中灰（0.47–0.55）≈ 2：1，沒有其他顏色，最暗的色版 ≥ 0.45（sRGB）
//   2. 飛機在空中、地面車輛的爆炸（bldSmoke 關著）照舊有黑煙（< 0.3）
//   （101 倒塌的煙另在 t101collapse-test 統計；逐格動畫的爆炸（exBig／exA／exB／fball）與火光不算煙）
//   用法：esbuild 打包後 node 執行。
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
const _img = (w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, (w | 0) * (h | 0)) * 4), width: w, height: h });
const _el = () => ({ addEventListener() {}, removeEventListener() {}, setAttribute() {}, style: {}, getContext: () => new Proxy({}, { get: (_t, k) => k === 'createImageData' ? _img : k === 'getImageData' ? (_x: number, _y: number, w: number, h: number) => _img(w, h) : () => ({ addColorStop() {} }) }), width: 0, height: 0 });
(globalThis as any).document = { createElement: _el, createElementNS: (_n: string, _t: string) => _el() };
import * as THREE from 'three';
import { Effects } from '../src/render/Effects';
import { CollapseFx } from '../src/render/CollapseFx';
import { groundHeight } from '../src/world/terrain';
import { bldSmoke, BLD_SMOKE, flipGrey, FLIP_GREY, SHADE_MIN } from '../src/render/bldSmoke';

let fails = 0;
const ok = (c: boolean, msg: string) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; return c; };
interface St { n: number; light: number; mid: number; other: number; min: number; dark: number }
const mk = (): St => ({ n: 0, light: 0, mid: 0, other: 0, min: 1, dark: 0 });
let cur = mk();
const add = (r: number, g: number, b: number) => { const S = cur; S.n++; S.min = Math.min(S.min, r, g, b); if (g < 0.3) S.dark++; if (g >= 0.695 && g <= 0.805) S.light++; else if (g >= 0.465 && g <= 0.555) S.mid++; else S.other++; };
const fx = new Effects(new THREE.Scene());
for (const k of ['smoke', 'skirt', 'wisp']) {
  const pool = (fx as any)[k];
  pool.emit = (_p: any, _vx: number, _vy: number, _vz: number, _l: number, _s0: number, _s1: number, r: number, g: number, b: number) => add(r, g, b);
  pool.emitD = (_d: number, _p: any, _vx: number, _vy: number, _vz: number, _l: number, _s0: number, _s1: number, r: number, g: number, b: number) => add(r, g, b);
}
// 逐格爆炸動畫（exBig／exA／exB）：記錄有沒有帶「建築灰煙」旗標（r > 2.5）
const flip = { n: 0, flag: 0 };
for (const k of ['exBig', 'exA', 'exB']) {
  const pool = (fx as any)[k];
  pool.emit = (_p: any, _vx: number, _vy: number, _vz: number, _l: number, _s0: number, _s1: number, r: number) => { flip.n++; if (r > 2.5) flip.flag++; };
  pool.emitD = (_d: number, _p: any, _vx: number, _vy: number, _vz: number, _l: number, _s0: number, _s1: number, r: number) => { flip.n++; if (r > 2.5) flip.flag++; };
}
const tick = () => { for (let i = 0; i < 60; i++) { (fx as any).updateFallers(1 / 20); (fx as any).updateDebris(1 / 20); } };
const share = (S: St) => S.light / Math.max(1, S.light + S.mid);
const rep = (S: St) => `${S.n} 顆：淺灰 ${S.light}、中灰 ${S.mid}（淺灰占 ${(share(S) * 100).toFixed(1)}%）、其他 ${S.other}、最暗 ${S.min.toFixed(3)}`;
const greyOk = (S: St) => S.n > 100 && S.other === 0 && S.min >= 0.45 && share(S) > 0.58 && share(S) < 0.75;

// 建築被打中：地面附近（牆腳）與高處（牆面）各 40 發
// 陸地上（不是海面：海面的白色水霧、水花不是煙）：找一塊 1.6 km 見方都高於海面的地
let X = 0, Z = 0;
search: for (let x = -40000; x <= 40000; x += 1000) for (let z = -40000; z <= 40000; z += 1000) { let okL = true; for (let a = -1; a <= 3 && okL; a++) for (let b = -2; b <= 1 && okL; b++) if (groundHeight(x + a * 400, z + b * 400) < 3) okL = false; if (okL) { X = x; Z = z; break search; } }
const gy = groundHeight(X, Z);
console.log(`陸地：(${X}, ${Z})，地面 ${gy.toFixed(1)} m`);
cur = mk(); fx.bldSmoke = true;
for (let i = 0; i < 40; i++) { fx.explosion(new THREE.Vector3(X + i * 30, groundHeight(X + i * 30, Z) + 5, Z), 0.8); fx.explosion(new THREE.Vector3(X + i * 30, gy + 120, Z), 0.8); }
tick(); fx.bldSmoke = false;
const hit = cur; ok(greyOk(hit), '建築被飛彈打中的煙 ' + rep(hit));
ok(flip.n > 0 && flip.flag === flip.n, `建築被打中：逐格爆炸動畫 ${flip.n} 顆全部帶灰煙旗標（${flip.flag}）`); flip.n = flip.flag = 0;
// 建築倒塌的爆炸（GameView bldCollapse：softSmoke ＋ bldSmoke）
cur = mk(); fx.softSmoke = true; fx.bldSmoke = true;
for (let i = 0; i < 30; i++) fx.explosion(new THREE.Vector3(X + i * 30, groundHeight(X + i * 30, Z - 500) + 10, Z - 500), 1.4);
tick(); fx.softSmoke = false; fx.bldSmoke = false;
ok(greyOk(cur), '建築倒塌的爆炸煙 ' + rep(cur));
ok(flip.n > 0 && flip.flag === flip.n, `建築倒塌的爆炸：逐格爆炸動畫 ${flip.n} 顆全部帶灰煙旗標`); flip.n = flip.flag = 0;
// 倒塌過程：炸毀的、被 101 壓垮的（CollapseFx）
const stub: any = { smoke: { emit: (fx as any).smoke.emit }, skirt: { emit: (fx as any).skirt.emit }, fire: { emit: () => {} }, explosion: () => {} };
const cfx = new CollapseFx(new THREE.Scene(), stub);
cur = mk();
for (let k = 0; k < 6; k++) { const x = X + k * 200, z = Z + 200, g = groundHeight(x, z); cfx.start({ bb: [x - 20, z - 20, x + 20, z + 20], h: 60 + k * 20, r: 20, floor: g, inside: null }, new THREE.Vector3(x, g + 30, z), 1.5, k % 2 === 1); }
for (let i = 0; i < 30 * 26; i++) cfx.update(1 / 30);
ok(greyOk(cur), '建築倒塌過程（炸毀 3 棟、被 101 壓垮 3 棟）的煙、粉塵、塵土 ' + rep(cur));
// 飛機在空中爆炸、地面車輛爆炸：照舊有黑煙
cur = mk();
for (let i = 0; i < 20; i++) { fx.explosion(new THREE.Vector3(X + i * 50, gy + 2500, Z), 2.4); fx.explosion(new THREE.Vector3(X + i * 50, groundHeight(X + i * 50, Z) + 3, Z), 1.6); }
tick();
ok(flip.n > 0 && flip.flag === 0, `飛機、車輛的爆炸：逐格爆炸動畫 ${flip.n} 顆都不帶旗標（照舊的黑煙）`);
ok(cur.dark > 50, `飛機、車輛的爆炸照舊有黑煙：${cur.n} 顆裡 ${cur.dark} 顆 < 0.3`);
// 逐格動畫煙段轉灰（著色器 FLIP_GREY_GLSL 的 CPU 版）：暗的煙（亮度 0～0.3、偏暖的灰黑）→ ≥ 0.45 的灰；亮的火光（≥ 0.6）不變
{
  let lo = 1, hi = 0; for (let l = 0; l <= 0.3001; l += 0.01) { const c = flipGrey(l, l * 0.94, l * 0.86); lo = Math.min(lo, ...c); hi = Math.max(hi, ...c); }
  const fire = flipGrey(1, 0.72, 0.3), fire2 = flipGrey(0.85, 0.5, 0.15);
  ok(lo >= 0.45 && hi <= 0.83 && Math.abs(fire[0] - 1) < 1e-9 && Math.abs(fire[2] - 0.3) < 1e-9 && Math.abs(fire2[1] - 0.5) < 1e-9, `逐格動畫煙段轉灰：暗煙 → ${lo.toFixed(3)}～${hi.toFixed(3)}；火光保持（${fire.map((v) => v.toFixed(2)).join(', ')}）；旗標 r = ${FLIP_GREY.FLAG}`);
}
// 時間序列（實機：建築被打中後 5～9 秒上方 50～150 m 仍有深炭灰的煙）：另一組真的粒子池，建築被打中（牆腳、牆面）＋倒塌爆炸後 0～15 秒，
//   每 0.5 秒統計「所有活著的」煙粒子的顯示色：smoke／skirt = 顏色 ×（受光下限 SHADE_MIN～1）；逐格動畫（wisp、exBig、exA、exB）=
//   帶旗標 → 著色器轉灰（CPU 版，用最暗的貼圖格 0.06）；沒帶旗標 → 顏色 × 貼圖（黑煙來源）
{
  const fx2 = new Effects(new THREE.Scene()), pools = ['smoke', 'skirt', 'wisp', 'exBig', 'exA', 'exB'];
  fx2.bldSmoke = true;
  for (let i = 0; i < 6; i++) { const x = X + i * 40; fx2.explosion(new THREE.Vector3(x, groundHeight(x, Z) + 5, Z), 0.8); fx2.explosion(new THREE.Vector3(x, gy + 120, Z), 0.8); }
  fx2.softSmoke = true; fx2.explosion(new THREE.Vector3(X, gy + 10, Z + 300), 1.4); fx2.softSmoke = false; fx2.bldSmoke = false;
  let worst = 1, worstShaded = 1, black = 0, tot = 0; const src: Record<string, number> = {}; const line: string[] = [];
  for (let k = 1; k <= 30; k++) {
    for (let j = 0; j < 10; j++) { for (const nm of pools) (fx2 as any)[nm].update(0.05); (fx2 as any).updateFallers(0.05); (fx2 as any).updateDebris(0.05); }
    let mn = 1, n = 0;
    for (const nm of pools) {
      const P = (fx2 as any)[nm], C = P.col as Float32Array, flipP = nm !== 'smoke' && nm !== 'skirt';
      for (let i = 0; i < P.n; i++) {
        if (C[i * 4 + 3] <= 0.01) continue;
        const r = C[i * 4], g = C[i * 4 + 1], b = C[i * 4 + 2]; let L: number, Ls: number;
        if (!flipP) { L = Math.min(r, g, b); Ls = L * SHADE_MIN; }
        else if (r > 2.5) { const c = flipGrey(0.06, 0.055, 0.05, r - FLIP_GREY.FLAG); L = Ls = Math.min(...c); }
        else { L = Ls = Math.min(r, g, b) * 0.06; }
        n++; tot++; mn = Math.min(mn, L); worst = Math.min(worst, L); worstShaded = Math.min(worstShaded, Ls);
        if (L < 0.45) { black++; const key = nm + (flipP && r <= 2.5 ? '（沒帶旗標）' : ''); src[key] = (src[key] || 0) + 1; }
      }
    }
    if (k % 2 === 0) line.push(`${(k * 0.5).toFixed(0)}s ${n} 顆 ${mn.toFixed(2)}`);
  }
  ok(tot > 1000 && black === 0 && worst >= 0.45 && worstShaded >= 0.6 * 0.45 - 1e-6, `建築被打中後 0～15 秒所有活著的煙粒子：${tot} 顆次，最暗 ${worst.toFixed(3)}（背光面 ${worstShaded.toFixed(3)}）；< 0.45 的 ${black} 顆 ${JSON.stringify(src)}；每秒：${line.join('、')}`);
}
// 色版本身
{ let lo = 1, n = 0, l = 0; for (let i = 0; i < 30000; i++) { const c = bldSmoke(); lo = Math.min(lo, c[0], c[1], c[2]); n++; if (c[1] >= BLD_SMOKE.light[0]) l++; } ok(lo >= 0.45 && Math.abs(l / n - 2 / 3) < 0.02, `bldSmoke 色版：最暗 ${lo.toFixed(3)}、淺灰占 ${(l / n * 100).toFixed(1)}%`); }
console.log(fails ? `FAIL ${fails} 項` : 'ALL PASS');
process.exit(fails ? 1 : 0);
