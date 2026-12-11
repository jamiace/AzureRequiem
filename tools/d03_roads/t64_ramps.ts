// 46.78（導演：八里交流道、台61 交會處的匝道一起改成獨立路面）：台64 交流道一帶畫在地形上（roads.png）的匝道。
//   沿 OSM 匝道的中心線每 4 m 取一點：路中心與路寬內（±hw）的地形（修改前）、是不是畫的路；兩端附近的高架／路面線端點（位置、端點高）。
//   main_design.py 用這份資料把匝道做成獨立的地面路面（記錄 6），高度 = 兩端的路面高之間、在路寬內的地形之上、坡度 ≤ 8%。
//   用法（esbuild 打包後在專案根目錄執行，AZR_MAINPROF=off）：node t64r.cjs OSM_JSON OUT_JSON
declare const process: any;
import * as fs from 'fs';
import { setupModel, EL, painted, drawnTop } from './roadModel';

const [osmPath, outPath] = process.argv.slice(2);
const LAT0 = 25.178, LON0 = 121.41, COS0 = Math.cos((LAT0 * Math.PI) / 180);
const W = (lon: number, lat: number): [number, number] => [(lon - LON0) * 111320 * COS0 * 2, -(lat - LAT0) * 111320 * 2];

/** 匝道（OSM way，照行車方向接起來）：畫在地形上的那幾段 */
const RAMPS = [
  { name: '觀音山交流道 S278 → 五股端匝道高架', ways: [136984603], hw: 6 },
  { name: '八里二交流道 S57 → S58', ways: [1339185964], hw: 6 },
  { name: '八里二交流道 台64 西端 → 台61 匝道高架', ways: [825123428, 1339185973, 1339185972], hw: 6 },
];
const STEP = 4;

async function main() {
  (globalThis as any).__AZR_MAINPROF = 'off';
  await setupModel();
  const osm = JSON.parse(fs.readFileSync(osmPath, 'utf8'));
  const ways = new Map<number, number[][]>();
  for (const e of osm.elements) if (e.type === 'way' && e.geometry) ways.set(e.id, e.geometry.map((g: any) => W(g.lon, g.lat)));
  const out: any = { generated: new Date().toISOString(), ramps: [] };
  for (const R of RAMPS) {
    const P: number[][] = [];
    for (const id of R.ways) { const g = ways.get(id); if (!g) throw new Error('沒有 way ' + id); for (const q of g) if (!P.length || Math.hypot(q[0] - P[P.length - 1][0], q[1] - P[P.length - 1][1]) > 0.5) P.push(q); }
    const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    const L = cum[cum.length - 1], S: any[] = [];
    for (let s = 0, i = 0; s <= L + 1e-6; s = Math.min(L, s + STEP)) {
      while (i < P.length - 2 && cum[i + 1] < s) i++;
      const sl = cum[i + 1] - cum[i] || 1, t = Math.max(0, Math.min(1, (s - cum[i]) / sl)), dx = (P[i + 1][0] - P[i][0]) / sl, dz = (P[i + 1][1] - P[i][1]) / sl;
      const x = P[i][0] + (P[i + 1][0] - P[i][0]) * t, z = P[i][1] + (P[i + 1][1] - P[i][1]) * t;
      let gw = -1e9; for (const o of [-R.hw, -R.hw / 2, 0, R.hw / 2, R.hw]) gw = Math.max(gw, drawnTop(x - dz * o, z + dx * o));
      S.push({ s, x, z, g: drawnTop(x, z), gw, p: painted(x, z) ? 1 : 0 });
      if (s >= L) break;
    }
    // 兩端 20 m 內的線端點（高架 S、地面路面 G）：端點高
    const ends = [P[0], P[P.length - 1]].map((q) => {
      const c: any[] = [];
      for (const e of EL) { if (e.k !== 'S' && e.k !== 'G') continue; const n = e.x.length;
        for (const [k, i, t] of [[0, 0, 0], [1, n - 2, 1]] as [number, number, number][]) { const d = Math.hypot(e.x[k ? n - 1 : 0] - q[0], e.z[k ? n - 1 : 0] - q[1]); if (d < 20) {
          const P = e.k === 'S' ? (e.ext?.P as Float32Array | undefined) : undefined, m = P ? P.length / 4 : 0;      // 高架：原本的點數、頭尾（main_design 的端點漸變記錄用）
          c.push({ el: e.id, k: e.k, end: k, x: e.x[k ? n - 1 : 0], z: e.z[k ? n - 1 : 0], y: e.y(i, t), d, len: e.len, sig: P ? [m, P[0], P[1], P[m * 4 - 4], P[m * 4 - 3]] : null }); } } }
      return c.sort((a, b) => a.d - b.d);
    });
    out.ramps.push({ name: R.name, ways: R.ways, hw: R.hw, len: L, samples: S, ends });
  }
  fs.writeFileSync(outPath, JSON.stringify(out));
  console.log('寫出', outPath);
}
main().catch((e) => { console.error(e); process.exit(1); });
