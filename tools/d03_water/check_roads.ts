// 46.42：程式檢查：不是橋的道路（主地圖街巷＋外圈道路）有多長落在畫面上的水面裡（d03ShoreDist < −2：路會浮在水面上或伸進洞裡）
import { setTerrainMap } from '../../src/world/terrain';
import { d03ShoreDist } from '../../src/world/d03Water';
import { loadRoadLines } from '../../src/render/OuterRoads';
import { loadOuterWater, outerInlandDist } from '../../src/world/d03OuterWater';
setTerrainMap('D03');
(async () => {
  const out: any = {};
  await loadOuterWater();      // 46.44：外圈用外圈內陸水的距離場
  for (const w of ['body', 'outer'] as const) {
    const L = await loadRoadLines(w); if (!L) { out[w] = null; continue; }
    let wet = 0, tot = 0; const spots = new Map<string, number>();
    for (const l of L) { if (l.bridge) continue; const p = l.p;
      for (let k = 0; k + 3 < p.length; k += 2) { const x = (p[k] + p[k + 2]) / 2, z = (p[k + 1] + p[k + 3]) / 2, d = Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]);
        const inBody = Math.abs(x) < 64800 && Math.abs(z) < 64800; tot += d;
        if ((inBody ? d03ShoreDist(x, z) : outerInlandDist(x, z)) < -2) { wet += d; const key = Math.round(x / 2000) * 2 + ',' + Math.round(z / 2000) * 2; spots.set(key, (spots.get(key) || 0) + d); } } }
    out[w] = { nonBridgeKmReal: Math.round(tot / 2000), onWaterMReal: Math.round(wet / 2), top: [...spots.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, Math.round(v / 2)]) };
  }
  console.log(JSON.stringify(out));
})();
