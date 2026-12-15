// 46.xx 回歸檢查（導演：石門溢洪道的洩槽斜面被挖空）：
//   1. 石門洩槽（兩道導牆之間）沿中線每 8 m、橫向 −40～+40 m：細部地形高度要貼著 shape.py 的底板縱斷面（prof − 1），不能有看得到的水面
//   2. 沒修正前（直接解檔、不跑 repairSunkWater）同一處要測得到窄溝，證明這個檢查抓得到原本的問題
//   3. 四個細部區：修正後「兩岸都比水面高 24 m 以上」的窄溝水格要接近 0；列出各區補回的格數與分群（給導演看影響範圍）
//   用法：esbuild 打包（--loader:.bin=binary）後 node 執行；任何一項不過 → exit 1
declare const process: any;
declare const require: any;
declare const Buffer: any;
import { SHIMEN_R } from '../src/world/d03Shimen';
import { FEITSUI_R } from '../src/world/d03Feitsui';
import { KEELUNG_R } from '../src/world/d03Keelung';
import { HSINCHU_R } from '../src/world/d03Hsinchu';
import { SHIMEN_ST } from '../src/world/d03ShimenStructs';
import { repairSunkWater, type DetailRegion } from '../src/world/d03Detail';
import shimenBin from '../assets/terrain/lazy/d03_shimen.bin';
import feitsuiBin from '../assets/terrain/lazy/d03_feitsui.bin';
import keelungBin from '../assets/terrain/lazy/d03_keelung.bin';
import hsinchuBin from '../assets/terrain/lazy/d03_hsinchu.bin';

/** 不經修正直接解檔（同 d03Detail.load 的格式） */
function decodeRaw(bin: Uint8Array) {
  const b = require('zlib').gunzipSync(Buffer.from(bin)); const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  const hd = new Int32Array(ab, 4, 5), nx = hd[0], nz = hd[1];
  const q = new Int16Array(ab, 24, nx * nz), h = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) { let a = 0; for (let i = 0; i < nx; i++) { a += q[j * nx + i]; h[j * nx + i] = a * 0.25; } }
  let o = 24 + nx * nz * 2; const tag = (p: number) => String.fromCharCode(...new Uint8Array(ab, p, 4));
  if (tag(o) === 'COV1') { const c = new Int32Array(ab.slice(o + 4, o + 16)); o += 16 + c[0] * c[1] * 2; }
  let wat: Float32Array | null = null;
  if (ab.byteLength >= o + 12 && tag(o) === 'WAT1') {
    const c = new Int32Array(ab.slice(o + 4, o + 12)), wn = c[0] * c[1], mb = new Uint8Array(ab, o + 12, Math.ceil(wn / 8)), v = new Int16Array(ab.slice(o + 12 + mb.length, o + 12 + mb.length + wn * 2));
    wat = new Float32Array(wn);
    for (let j = 0; j < c[1]; j++) { let a = 0; for (let i = 0; i < c[0]; i++) { const k = j * c[0] + i; a += v[k]; wat[k] = (mb[k >> 3] >> (7 - (k & 7))) & 1 ? a * 0.25 : NaN; } }
  }
  return { nx, nz, h, wat };
}
type Grid = { nx: number; nz: number; h: Float32Array; wat: Float32Array | null };
const at = (R: DetailRegion, g: Grid, x: number, z: number) => {
  const fx = (x - R.x0) / 8, fz = (z - R.z0) / 8, i = Math.min(g.nx - 2, fx | 0), j = Math.min(g.nz - 2, fz | 0), tx = fx - i, tz = fz - j, p = j * g.nx + i, h = g.h;
  const v = h[p] + (h[p + 1] - h[p]) * tx + (h[p + g.nx] - h[p]) * tz + (h[p] - h[p + 1] - h[p + g.nx] + h[p + g.nx + 1]) * tx * tz;
  const k = Math.round(fz) * g.nx + Math.round(fx), w = g.wat ? g.wat[k] : NaN;
  return { h: v, water: w === w && h[k] < w };
};
/** 洩槽檢查：回傳 [最大偏差（底板以下）, 看得到水的樣點數, 樣點數] */
function chute(R: DetailRegion, g: Grid) {
  const sp = SHIMEN_ST.spill, [ax, az] = sp.axis0, [bx, bz] = sp.axis1, L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L;
  let worst = 0, wet = 0, n = 0, wx = 0, wz = 0;
  for (let t = 40; t <= L - 16; t += 8) {
    const k = t / sp.profStep, i = Math.min(sp.prof.length - 2, Math.floor(k)), fl = sp.prof[i] + (sp.prof[i + 1] - sp.prof[i]) * (k - i) - 1;
    for (let o = -40; o <= 40; o += 4) {
      const x = ax + ux * t - uz * o, z = az + uz * t + ux * o, s = at(R, g, x, z); n++;
      if (fl - s.h > worst) { worst = fl - s.h; wx = x; wz = z; }
      if (s.water) wet++;
    }
  }
  return { worst, wet, n, wx, wz };
}
(async () => {
  let fail = 0;
  const regs: [DetailRegion, Uint8Array][] = [[SHIMEN_R, shimenBin as unknown as Uint8Array], [FEITSUI_R, feitsuiBin as unknown as Uint8Array], [KEELUNG_R, keelungBin as unknown as Uint8Array], [HSINCHU_R, hsinchuBin as unknown as Uint8Array]];
  await Promise.all(regs.map(([R]) => R.load()));
  // 1. 修正後的石門洩槽
  const a = chute(SHIMEN_R, SHIMEN_R.d);
  console.log(`石門洩槽（修正後）：樣點 ${a.n}，地面低於底板最多 ${a.worst.toFixed(1)} m（原始高度）@(${a.wx.toFixed(0)}, ${a.wz.toFixed(0)})，看得到水 ${a.wet} 點`);
  if (a.worst > 4 || a.wet > 0) { console.log('  ✗ 洩槽仍有凹溝或水面'); fail++; } else console.log('  ✓');
  // 2. 修正前（證明抓得到）
  const raw = decodeRaw(regs[0][1]);
  const b = chute(SHIMEN_R, raw);
  console.log(`石門洩槽（未修正的資料）：地面低於底板最多 ${b.worst.toFixed(1)} m @(${b.wx.toFixed(0)}, ${b.wz.toFixed(0)})，看得到水 ${b.wet} 點`);
  if (b.worst < 40) { console.log('  ✗ 未修正的資料測不到窄溝（檢查失效？）'); fail++; } else console.log('  ✓ 抓得到原本的窄溝');
  // 3. 各區：修正前後的深窄溝水格、補回的格
  const DIRS = (nx: number) => [1, nx, nx + 1, nx - 1];
  const deep = (g: Grid) => {
    const { nx, nz, h, wat } = g; if (!wat) return 0; let c = 0;
    for (let j = 2; j < nz - 2; j++) for (let i = 2; i < nx - 2; i++) {
      const k = j * nx + i, w = wat[k]; if (w !== w || !(h[k] < w)) continue;
      let best = -Infinity;
      for (const d of DIRS(nx)) best = Math.max(best, Math.min(Math.max(h[k + d], h[k + 2 * d]), Math.max(h[k - d], h[k - 2 * d])) - w);
      if (best > 24) c++;
    }
    return c;
  };
  for (const [R, bin] of regs) {
    const g0 = decodeRaw(bin); if (!g0.wat) { console.log(R.name, '沒有水面層'); continue; }
    const d0 = deep(g0), d1 = deep(R.d);
    const g1 = { nx: g0.nx, nz: g0.nz, h: g0.h.slice(), wat: g0.wat.slice() }; const nfix = repairSunkWater(g1.nx, g1.nz, g1.h, g1.wat);
    // 補回的格：分群（256 m），每群的格數、最大補高、平均地面高（原始高度）
    const cl = new Map<string, { n: number; x: number; z: number; up: number; hs: number }>();
    for (let k = 0; k < g0.h.length; k++) {
      const up = g1.h[k] - g0.h[k]; if (!(up > 0.01)) continue;
      const i = k % g0.nx, j = (k - i) / g0.nx, key = (i >> 5) + ',' + (j >> 5), c = cl.get(key) || { n: 0, x: R.x0 + i * 8, z: R.z0 + j * 8, up: 0, hs: 0 };
      c.n++; c.up = Math.max(c.up, up); c.hs += g1.h[k]; cl.set(key, c);
    }
    const top = [...cl.values()].sort((p, q) => q.up - p.up);
    console.log(`${R.name}：深窄溝水格（兩岸都高出水面 24 m 以上）修正前 ${d0} → 修正後 ${d1}；補回 ${nfix} 格、${cl.size} 群；補高最大 ${top[0] ? top[0].up.toFixed(0) : 0} m`);
    console.log('  補高前 8 群：' + top.slice(0, 8).map((c) => `(${c.x}, ${c.z}) ${c.n} 格 +${c.up.toFixed(0)} 地面 ${(c.hs / c.n).toFixed(0)}`).join('｜'));
    if (d1 > Math.max(5, d0 * 0.01)) { console.log('  ✗ 修正後仍有深窄溝'); fail++; }
    if (R.d.sunk !== nfix) { console.log('  ✗ 讀入時的修正格數和直接呼叫不同', R.d.sunk, nfix); fail++; }
  }
  console.log(fail ? `✗ ${fail} 項失敗` : '✓ 全部通過');
  process.exit(fail ? 1 : 0);
})();
