// 45.64：隧道哪幾段的山體表面比隧道外殼頂還低（外殼會露出山外）
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
import { setTerrainMap, terrainHeight } from '../src/world/terrain';
import { D03_TUNNELS } from '../src/world/d03Tunnels';
import { tunnelArch } from '../src/world/tunnel';
setTerrainMap('D03' as any);
D03_TUNNELS.forEach((T, bi) => {
  const P = T.pts, n = P.length / 3, hw = T.w / 2; let s = 0; const segs: string[] = [];
  let run: number[] | null = null;
  for (let k = 0; k < n; k++) {
    if (k) s += Math.hypot(P[k*3]-P[k*3-3], P[k*3+1]-P[k*3-2]);
    const a = Math.max(0,k-1), b = Math.min(n-1,k+1), dx = P[b*3]-P[a*3], dz = P[b*3+1]-P[a*3+1], L = Math.hypot(dx,dz);
    let lo = 1e9; for (const o of [-hw-1, -hw*0.5, 0, hw*0.5, hw+1]) { const h = terrainHeight(P[k*3] - dz/L*o, P[k*3+1] + dx/L*o); const top = P[k*3+2] + T.h - tunnelArch(T.h)*Math.min(1,(o/hw)**2) + 1; lo = Math.min(lo, h - top); }
    if (lo < 0) { if (!run) run = [s, s, lo]; run[1] = s; run[2] = Math.min(run[2], lo); } else if (run) { segs.push(run.map((v) => v.toFixed(0)).join('~')); run = null; }
  }
  if (run) segs.push(run.map((v) => v.toFixed(0)).join('~'));
  console.log('bore', bi, 'len', s.toFixed(0), 'cut', T.cut, 'exposed(s0~s1~minClear):', segs.join('  '));
});
process.exit(0);
