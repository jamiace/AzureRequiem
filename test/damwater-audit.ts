// 46.60（導演：石門水庫的洩洪道那邊有房屋在正中央）：建築壓到水庫構造物（石門溢洪道、大壩、靜水池、後池堰；翡翠大壩、溢洪道、落水池、拱形堰）
//   與水面（水庫、本體／外圈內陸水、細部區河道）的自動清查。每棟建築沿外形（頂點、每 2 m 沿邊）＋內部 2 m 格點取樣。
//   用法：esbuild 打包（同 colaudit 的 loader）後 node 執行；OUT=資料夾 → 寫 CSV／摘要；ALL=1 → 不套用遊戲裡的排除（看修正前）。
declare const process: any;
declare const require: any;
import { d03Struct } from '../src/world/d03Geo';
import { loadShimen, SHIMEN_R } from '../src/world/d03Shimen';
import { FEITSUI_R } from '../src/world/d03Feitsui';
import { KEELUNG_R } from '../src/world/d03Keelung';
import { HSINCHU_R } from '../src/world/d03Hsinchu';
import { loadD03Wlev, wlevAt } from '../src/world/d03Wlev';
import { loadOuterWater, outerInlandDist } from '../src/world/d03OuterWater';
import { d03ShoreDist } from '../src/world/d03Water';
import { loadOuterCoast, outerCoastDist } from '../src/world/d03OuterCoast';
import { inReservoir } from '../src/world/d03ResFlat';
import { D03_LMK } from '../src/world/d03Landmarks';
import { DAM_ZONES, damZoneAt, footprintSamples, buildingWaterSkip, WATER_FRAC, WATER_INSET, detailWaterAt, inResMask, waterPending } from '../src/world/d03DamMask';
import type { DetailRegion } from '../src/world/d03Detail';

(async () => {
  await Promise.all([loadShimen(), FEITSUI_R.load(), KEELUNG_R.load(), HSINCHU_R.load(), loadD03Wlev(), loadOuterWater(), loadOuterCoast()]);
  const S = d03Struct(), n = S.bCount.length;
  const ALL = !!process.env.ALL;
  const regions: DetailRegion[] = [SHIMEN_R, FEITSUI_R, KEELUNG_R, HSINCHU_R];
  console.log('建築', n, '細部區', regions.map((r) => r.name + (r.d.ready ? (r.d.wat ? '+水' : '') : '未讀')).join('\r\n'));
  type Row = { cat: string; i: number; cx: number; cz: number; base: number; h: number; kind: number; area: number; frac: number; note: string; skipped: boolean; old: boolean; pend: string };
  const rows: Row[] = [];
  // 水面：各類各自判斷（樣點在水裡＝離岸 WATER_INSET m 以上的水面；細部區＝水面高於地面）
  const isRes = inResMask;
  const isBody = (x: number, z: number) => Math.abs(x) < 64800 && Math.abs(z) < 64800 && d03ShoreDist(x, z) < -WATER_INSET && wlevAt(x, z) === wlevAt(x, z);
  const isBodySea = (x: number, z: number) => Math.abs(x) < 64800 && Math.abs(z) < 64800 && d03ShoreDist(x, z) < -WATER_INSET && wlevAt(x, z) !== wlevAt(x, z);
  const isOuter = (x: number, z: number) => (Math.abs(x) >= 64800 || Math.abs(z) >= 64800) && outerInlandDist(x, z) < -WATER_INSET;
  const isDet = (x: number, z: number) => detailWaterAt(x, z);
  const cats: [string, (x: number, z: number) => boolean][] = [['水庫水面', isRes], ['本體內陸水', isBody], ['外圈內陸水', isOuter], ['細部區河道', isDet], ['本體海平面水面（海、感潮河段）', isBodySea]];
  const isAnyW = (x: number, z: number) => isBody(x, z) || isBodySea(x, z) || isOuter(x, z) || isDet(x, z);
  const gen: number[] = [];
  const pending: [number, number, number, number, number, number, number, string, string][] = [];
  let tested = 0;
  for (let i = 0; i < n; i++) {
    const o = S.bStart[i] * 2, c = S.bCount[i], P = S.bPts;
    let cx = 0, cz = 0, a = 0;
    for (let k = 0, j = c - 1; k < c; j = k++) { cx += P[o + k * 2]; cz += P[o + k * 2 + 1]; a += P[o + j * 2] * P[o + k * 2 + 1] - P[o + k * 2] * P[o + j * 2 + 1]; }
    cx /= c; cz /= c; a = Math.abs(a) / 2;
    // 46.60 以前就有的排除（Buildings.idxBuild）：水庫水面（中心＋岸邊 80 m 探測）、外圈海側與內陸水（中心離岸 5 m 以上）
    const old = inReservoir(cx, cz, S.bBase[i] + 1) || ((Math.abs(cx) > 64800 || Math.abs(cz) > 64800) && (outerCoastDist(cx, cz) < -5 || outerInlandDist(cx, cz) < -5));
    const skipped = old || (!ALL && buildingWaterSkip(P, o, c, S.bBase[i], S.bH[i]) !== '');
    // 構造物
    const hitZ = new Map<string, number>(); let tot = 0;
    const wat = new Map<string, number>(); let anyW = 0, resW = 0;
    footprintSamples(P, o, c, (x, z) => {
      tot++; if (isAnyW(x, z)) anyW++; if (isRes(x, z)) resW++;
      const zn = damZoneAt(x, z); if (zn) hitZ.set(zn, (hitZ.get(zn) || 0) + 1);
      for (const [nm, f] of cats) if (f(x, z)) wat.set(nm, (wat.get(nm) || 0) + 1);
    });
    tested++;
    // 46.60：水面類裡可疑的（waterPending）先照放，列進 kept_pending.csv；46.60 以前就排除的照舊
    const wf = Math.max(anyW, resW) / tot, pend = wf >= WATER_FRAC && !old && !hitZ.size ? waterPending(cx, cz, S.bH[i], a) : '';
    if (pend) pending.push([i, cx, cz, S.bBase[i], S.bH[i], a, wf, pend, [...wat.entries()].filter((e) => e[1] / tot >= 0.02).map((e) => e[0]).join('／')]);
    if (anyW / tot >= WATER_FRAC && !pend) gen.push(Math.round(cx * 10) / 10, Math.round(cz * 10) / 10);
    const base = { i, cx, cz, base: S.bBase[i], h: S.bH[i], kind: S.bKind[i], area: a, skipped, old, pend };
    for (const [zn, m] of hitZ) rows.push({ ...base, cat: zn, frac: m / tot, note: '' });
    for (const [nm, m] of wat) if (m / tot >= 0.02) rows.push({ ...base, cat: nm, frac: m / tot, note: '' });
  }
  // 精細地標（D03_LMK 的外形）：也查一次
  const lmk: string[] = [];
  for (const [nm, v] of Object.entries(D03_LMK)) {
    const L = (Array.isArray(v[0]) ? v : [v]) as number[][];
    for (const P of L) { if (P.length < 6) continue; let hz = '', w = 0, t = 0;
      footprintSamples(P, 0, P.length / 2, (x, z) => { t++; hz ||= damZoneAt(x, z); if (inResMask(x, z) || isAnyW(x, z)) w++; });
      if (hz || w / t >= 0.02) lmk.push(`地標 ${nm}：${hz || ''} 水面 ${(w / t * 100).toFixed(0)}%`); }
  }
  console.log('精細地標壓到構造物／水面：', lmk.length ? lmk.join('；') : '0');
  if (process.env.GEN) {
    const fs = require('fs');
    fs.writeFileSync('src/world/d03WaterSkip.ts', `/** 46.60：由 test/damwater-audit.ts（GEN=1）產生。不要手動修改。外形水面比例 ≥ ${WATER_FRAC * 100}%（樣點離岸 ${WATER_INSET} m 以上）的建築` +
      `（本體河、湖、池、海與感潮河段；外圈內陸水；石門、翡翠、基隆、新竹細部區河道）的中心座標 x, z（d03DamMask.buildingWaterSkip 查表），共 ${gen.length / 2} 棟 */
export const WATER_SKIP: number[] = [${gen.join(',')}];
`);
    console.log('寫入 d03WaterSkip.ts', gen.length / 2, '棟');
  }
  console.log('水面類保留待確認', pending.length, '棟：', [...new Set(pending.map((q) => q[7]))].map((k) => k + ' ' + pending.filter((q) => q[7] === k).length).join('、'));
  // 統計
  const zoneNames = DAM_ZONES.map((z) => z.name);
  const allCats = [...zoneNames, ...cats.map((c) => c[0])];
  const summary: string[] = [];
  summary.push(`建築總數 ${n}，取樣 ${tested}；水面樣點條件：離岸 ${WATER_INSET} m 以上；排除門檻：水面佔外形 ≥ ${WATER_FRAC * 100}%；構造物：任一樣點落在構造物範圍內`);
  summary.push((ALL ? '【修正前／不套用排除】' : '【套用遊戲裡的排除後：仍會畫出來的】'));
  for (const cat of allCats) {
    const r = rows.filter((q) => q.cat === cat), live = r.filter((q) => !q.skipped);
    const isW = !zoneNames.includes(cat);
    const over = isW ? live.filter((q) => q.frac >= WATER_FRAC && (!q.pend || ALL)) : live;
    const pendN = isW ? live.filter((q) => q.frac >= WATER_FRAC && q.pend).length : 0;
    const touch = isW ? live.filter((q) => q.frac < WATER_FRAC) : [];
    summary.push(`${cat}：壓到 ${over.length} 棟` + (pendN ? `（保留待確認 ${pendN}）` : '') + (isW ? `（另有 ${touch.length} 棟只碰到岸邊、水面 < ${WATER_FRAC * 100}%，保留）` : '') + (r.length - live.length ? `；已排除 ${r.length - live.length}（其中 46.60 以前的規則 ${r.filter((q) => q.old).length}）` : ''));
  }
  console.log(summary.join('\n'));
  // 構造物明細
  for (const q of rows.filter((r) => zoneNames.includes(r.cat))) console.log(`  ${q.cat} #${q.i} (${q.cx.toFixed(1)}, ${q.cz.toFixed(1)}) 底 ${q.base.toFixed(1)} 高 ${q.h.toFixed(1)} 種類 ${q.kind} 面積 ${q.area.toFixed(0)} 樣點比例 ${(q.frac * 100).toFixed(0)}% ${q.old ? '舊規則已排除' : q.skipped ? '已排除' : '畫出'} ${q.note}`);
  if (process.env.OUT) {
    const fs = require('fs'), path = require('path');
    fs.mkdirSync(process.env.OUT, { recursive: true });
    const tag = ALL ? 'before' : 'after';
    const csv = ['類別,建築編號,中心x,中心z,經度,緯度,底部高(m),高度(m),種類,面積(m2),壓到比例,狀態,備註'];
    const lon = (x: number) => (121.41 + x / (111320 * Math.cos(25.178 * Math.PI / 180) * 2)).toFixed(6), lat = (z: number) => (25.178 - z / 222640).toFixed(6);
    for (const q of rows) {
      const isW = !zoneNames.includes(q.cat);
      csv.push([q.cat, q.i, q.cx.toFixed(1), q.cz.toFixed(1), lon(q.cx), lat(q.cz), q.base.toFixed(1), q.h.toFixed(1), q.kind, q.area.toFixed(0), (q.frac * 100).toFixed(1) + '%',
        q.old ? '46.60 以前已排除' : q.skipped ? '排除' : isW && q.pend && !ALL ? '保留待確認（' + q.pend + '）' : isW && q.frac < WATER_FRAC ? '保留（只碰岸邊）' : '畫出', q.note].join(','));
    }
    fs.writeFileSync(path.join(process.env.OUT, `dam_water_buildings_${tag}.csv`), '\ufeff' + csv.join('\r\n'));
    if (!ALL) fs.writeFileSync(path.join(process.env.OUT, 'kept_pending.csv'), '\ufeff' + ['建築編號,中心x,中心z,經度,緯度,底部高(m),高度(m),面積(m2),水面比例,保留原因,水面類別',
      ...pending.map((q) => [q[0], q[1].toFixed(1), q[2].toFixed(1), lon(q[1]), lat(q[2]), q[3].toFixed(1), q[4].toFixed(1), q[5].toFixed(0), (q[6] * 100).toFixed(1) + '%', q[7], q[8]].join(','))].join('\r\n'));
    fs.writeFileSync(path.join(process.env.OUT, `summary_${tag}.txt`), '\ufeff' + summary.join('\r\n'));
  }
})();
