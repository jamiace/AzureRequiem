// 46.82：粒子閃爍修正的單元測試（無畫面）。用法：esbuild 打包後 node 執行。
//   1. 排序鍵：同距離的粒子依產生序號排（舊的先畫），粒子編號（死亡時會被搬動）不影響順序；不同距離照遠到近
//   2. 粒子死亡、最後一顆被搬到空位：排序後的順序（以序號看）不變
//   3. 池滿覆蓋：挑剩餘壽命比例最小的；延後出現的（life > maxLife）不先被挑
//   4. 鍵在 53 位元內可以精確還原粒子編號
declare const process: any;
import { stableKey, keyIndex, quantDist, pickOverwrite, SERIAL_MASK, hystQ } from '../src/render/particleOrder';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? '  ✔ ' : '  ✘ ') + m); if (!c) fail++; };
const order = (ps: { d: number; s: number }[]) => {
  const k = new Float64Array(ps.map((p, i) => stableKey(3, quantDist(p.d), p.s, i)));
  k.sort();
  return Array.from(k, (x) => ps[keyIndex(x)].s);
};
// 1
const a = [{ d: 500, s: 7 }, { d: 500.01, s: 3 }, { d: 900, s: 9 }, { d: 120, s: 1 }];
const o1 = order(a);
ok(o1[0] === 9 && o1[3] === 1, `遠到近：${o1.join(',')}`);
ok(o1.indexOf(3) < o1.indexOf(7), '同距離：舊的（序號小）先畫');
// 2：搬動編號（swap-remove）後順序不變
const b = [a[3], a[1], a[2], a[0]];
ok(order(b).join() === o1.join(), `粒子編號換了，順序不變：${order(b).join(',')}`);
// 舊的排序鍵（以粒子編號當同分次序）會變：示範原本的問題
const oldKey = (ps: { d: number; s: number }[]) => { const k = new Uint32Array(ps.map((p, i) => ((3 << 28) | ((8191 - quantDist(p.d)) << 15) | i) >>> 0)); k.sort(); return Array.from(k, (x) => ps[x & 0x7fff].s).join(); };
ok(oldKey(a) !== oldKey(b), `（對照）原本的鍵在編號搬動時順序會變：${oldKey(a)} → ${oldKey(b)}`);
// 4
let exact = true;
for (const [band, q, s, i] of [[9, 8191, SERIAL_MASK, 32767], [0, 0, 0, 0], [5, 1234, 1999999, 12345]]) {
  const k = stableKey(band, q, s, i); if (keyIndex(k) !== i || !Number.isSafeInteger(k)) exact = false;
}
ok(exact, '鍵是安全整數，可還原粒子編號');
ok(stableKey(1, 0, 0, 0) > stableKey(0, 0, SERIAL_MASK, 32767), '層號優先於距離與序號');
// 3
const cap = 64, life = new Float32Array(cap).fill(5), maxLife = new Float32Array(cap).fill(10);
life[40] = 0.2; life[10] = 0.5; life[12] = 30;      // 12：延後出現（比例 3）
ok(pickOverwrite(life, maxLife, cap, 0) === 10, '窗口 0～31：挑最快淡出的 #10');
ok(pickOverwrite(life, maxLife, cap, 32) === 40, '窗口 32～63：挑 #40');
const l2 = new Float32Array(cap).fill(30), m2 = new Float32Array(cap).fill(10); l2[5] = 25;
ok(pickOverwrite(l2, m2, cap, 0) === 5, '全是延後出現的：挑比例最小的');
ok(pickOverwrite(life, maxLife, cap, 60) === 10, '窗口跨過結尾會繞回');
// 5：遲滯：在格子邊上來回（±1.5 格）不換格，移動超過 2 格才換
let q = hystQ(-1, 1000.4), changes = 0;
for (let k = 0; k < 100; k++) { const n = hystQ(q, 1000.4 + (k % 2 ? 1.5 : -1.5)); if (n !== q) changes++; q = n; }
ok(changes === 0 && q === 1000, `來回晃動不換格（換了 ${changes} 次）`);
ok(hystQ(1000, 1003.2) === 1003, '移動超過 2 格才換格');
console.log(fail ? `失敗 ${fail} 項` : '全部通過');
process.exit(fail ? 1 : 0);
