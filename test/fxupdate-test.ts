// 46.xx：粒子池多幀模擬（無畫面）。用法：esbuild 打包後 node 執行。
//   1. 每顆粒子（以產生序號追蹤）的透明度：第一次被畫 < 5% a0；每幀變化 ≤ 20%；相鄰幀二階差 ≤ 5%（沒有一亮一暗）
//   2. 大小只增不減
//   3. 排序後的索引是 0..n-1 的排列，10 層的繪製範圍加起來 = n、彼此相接
//   4. 池滿時覆蓋，GPU 上傳範圍（dirty）在下一次排序時補上
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => ({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }), putImageData() {}, createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, drawImage() {} }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { ParticlePool } from '../src/render/Effects';
import { AZR_FIX } from '../src/render/azrFix';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? '  ✔ ' : '  ✘ ') + m); if (!c) fail++; };
const cam = new THREE.PerspectiveCamera(60, 1.6, 1, 1e5); cam.position.set(0, 50, 900); cam.lookAt(0, 50, 0); cam.updateMatrixWorld(true);
const fakeR = { info: { render: { frame: 0 } } } as any;
function run(upd: boolean) {
  AZR_FIX.upd = upd;
  const P: any = new ParticlePool(256, false);
  const hist = new Map<number, { a: number[]; s: number[]; a0: number }>();
  let maxJump = 0, maxAlt = 0, birthMax = 0, sizeDown = 0, permBad = 0, rangeBad = 0;
  const v = new THREE.Vector3();
  for (let f = 0; f < 900; f++) {
    for (let k = 0; k < 4; k++) P.emit(v.set(Math.sin(f + k) * 200, 30, Math.cos(f * 0.7 + k) * 200), Math.random() * 6 - 3, 2, Math.random() * 6 - 3, 2 + Math.random() * 4, 40, 160, 0.8, 0.8, 0.8, 0.5, 0.9, 0.3);
    // 有些粒子在 update 之後才產生（這一幀就會被畫）
    P.update(1 / 60);
    if (f % 3 === 0) P.emit(v.set(0, 40, 0), 1, 1, 1, 3, 50, 150, 0.8, 0.8, 0.8, 0.6, 0.9, 0.3);
    fakeR.info.render.frame++;
    P.sortFor(fakeR, cam);
    const n = P.n, ord = P.order.subarray(0, n), seen = new Uint8Array(n);
    for (const i of ord) { if (i >= n || seen[i]) permBad++; else seen[i] = 1; }
    let sum = P.geo.drawRange.count; let at = P.geo.drawRange.start + P.geo.drawRange.count;
    for (const b of P.bands) { const r = b.geometry.drawRange; if (r.count > 0 && r.start !== at) rangeBad++; if (r.count > 0) at = r.start + r.count; sum += r.count; }
    if (sum !== n) rangeBad++;
    for (let i = 0; i < n; i++) {
      const s = P.serial[i], a = P.col[i * 4 + 3];
      let h = hist.get(s);
      if (!h) { h = { a: [], s: [], a0: P.a0[i] }; hist.set(s, h); birthMax = Math.max(birthMax, a / h.a0); }
      const L = h.a.length;
      if (L) maxJump = Math.max(maxJump, Math.abs(a - h.a[L - 1]) / h.a0);
      if (L >= 2) maxAlt = Math.max(maxAlt, Math.abs(2 * h.a[L - 1] - h.a[L - 2] - a) / h.a0);      // 相鄰幀的二階差（一亮一暗）
      if (h.s.length && P.size[i] < h.s[h.s.length - 1] - 1e-4) sizeDown++;
      h.a.push(a); h.s.push(P.size[i]);
    }
  }
  return { maxJump, maxAlt, birthMax, sizeDown, permBad, rangeBad, dirty: P.dirty };
}
const on = run(true), off = run(false);
console.log(`修正後：最大跳變 ${(on.maxJump * 100).toFixed(1)}%a0、二階差 ${(on.maxAlt * 100).toFixed(1)}%a0、出生 ${(on.birthMax * 100).toFixed(1)}%a0；原本：最大跳變 ${(off.maxJump * 100).toFixed(1)}%a0、二階差 ${(off.maxAlt * 100).toFixed(1)}%a0、出生 ${(off.birthMax * 100).toFixed(1)}%a0`);
ok(on.birthMax < 0.05, '第一次被畫時透明度 < 5% a0（原本 update 之後才產生的是 100%）');
ok(on.maxJump < 0.2, '每幀透明度變化 ≤ 20% a0（淡入約 10 幀）');
ok(on.maxAlt < 0.05, '相鄰幀二階差 ≤ 5% a0（沒有一亮一暗）');
ok(off.maxJump > on.maxJump, '（對照）原本的跳變比較大');
ok(on.sizeDown === 0, '大小只增不減');
ok(on.permBad === 0 && off.permBad === 0, '排序索引是排列');
ok(on.rangeBad === 0, '分層繪製範圍相接、加總 = n');
ok(!on.dirty, '池滿覆蓋後的上傳已在排序時補上');
console.log(fail ? `失敗 ${fail} 項` : '全部通過');
process.exit(fail ? 1 : 0);
