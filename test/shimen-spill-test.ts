// 46.xx 回歸檢查（導演：石門溢洪道的洩槽斜面被挖空）：
//   1. 石門洩槽（兩道導牆之間）沿中線每 8 m、橫向 −40～+40 m：細部地形高度要貼著 shape.py 的底板縱斷面（prof − 1），不能有看得到的水面
//   2. 在洩槽人工挖一條窄溝，檢查要測得到、repairSunkWater（讀入時的保險）要補得回
//   3. 四個細部區（tools/d03_water/slope_water.ts 重算後的資料）：資料裡「兩岸都比水面高 24 m 以上」的窄溝水格≈0、保險修正幾乎不用動、看得到的水格不少於 46.45 原本的 99%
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
  // 2. 證明抓得到：在洩槽中線人工挖一條 2 格寬的窄溝（46.45 資料的樣子：水面從 326 往下游每 8 m 降 0.4、地面在水面下 3 m，到底板只比水面高 8 m 的地方為止），檢查要測得到；再跑 repairSunkWater 要補回
  {
    const d = SHIMEN_R.d, g = { nx: d.nx, nz: d.nz, h: d.h.slice(), wat: (d.wat || new Float32Array(d.nx * d.nz).fill(NaN)).slice() };
    const sp = SHIMEN_ST.spill, [ax, az] = sp.axis0, [bx, bz] = sp.axis1, L = Math.hypot(bx - ax, bz - az);
    for (let t = 40; t <= L - 40; t += 4) { const x = ax + (bx - ax) * t / L, z = az + (bz - az) * t / L, i = Math.round((x - SHIMEN_R.x0) / 8), j = Math.round((z - SHIMEN_R.z0) / 8);
      const w = 326 - (t - 40) * 0.05, k0 = t / sp.profStep, i0 = Math.min(sp.prof.length - 2, Math.floor(k0)), fl = sp.prof[i0] + (sp.prof[i0 + 1] - sp.prof[i0]) * (k0 - i0);
      if (fl - w < 8) break;
      for (const di of [0, 1]) { const k = j * g.nx + i + di; g.h[k] = w - 3; g.wat[k] = w; } }
    const b = chute(SHIMEN_R, g);
    console.log(`人工窄溝：地面低於底板最多 ${b.worst.toFixed(1)} m，看得到水 ${b.wet} 點`);
    if (b.worst < 40 || b.wet === 0) { console.log('  ✗ 測不到人工窄溝（檢查失效？）'); fail++; } else console.log('  ✓ 抓得到');
    repairSunkWater(g.nx, g.nz, g.h, g.wat); const c2 = chute(SHIMEN_R, g);
    console.log(`  repairSunkWater 之後：低於底板最多 ${c2.worst.toFixed(1)} m，看得到水 ${c2.wet} 點`);
    if (c2.worst > b.worst * 0.15 || c2.wet > b.wet * 0.05) { console.log('  ✗ 保險修正沒補回'); fail++; } else console.log('  ✓ 保險修正補回大部分（人工溝尾端兩岸只高 6～8 m 的幾格會留著）');
  }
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
  // 修正前（46.45 資料）各區看得到的水格（給「水回到原本」對照；同 slope_water.ts 的算法、不含框邊 1 格）
  const VIS0: Record<string, number> = { shimen: 120707, feitsui: 55688, keelung: 82212, hsinchu: 139754 };
  for (const [R, bin] of regs) {
    const g0 = decodeRaw(bin); if (!g0.wat) { console.log(R.name, '沒有水面層'); continue; }
    const d0 = deep(g0);
    let vis = 0; for (let k = 0; k < g0.h.length; k++) { const w = g0.wat[k]; if (w === w && g0.h[k] < w) vis++; }
    let vis1 = 0; const wt = R.d.wat!; for (let k = 0; k < R.d.h.length; k++) { const w = wt[k]; if (w === w && R.d.h[k] < w) vis1++; }
    console.log(`${R.name}：資料的深窄溝水格 ${d0}；讀入時保險修正補回 ${R.d.sunk} 格；看得到的水格 資料 ${vis}（46.45 原本 ${VIS0[R.name]}）→ 讀入後 ${vis1}`);
    if (d0 > 5) { console.log('  ✗ 資料仍有深窄溝（slope_water.ts 沒重算？）'); fail++; }
    if ((R.d.sunk || 0) > vis * 0.002) { console.log('  ✗ 保險修正還補了不少格'); fail++; }
    if (vis1 < VIS0[R.name] * 0.99) { console.log('  ✗ 水面比 46.45 原本少超過 1%'); fail++; }
  }
  console.log(fail ? `✗ ${fail} 項失敗` : '✓ 全部通過');
  process.exit(fail ? 1 : 0);
})();
