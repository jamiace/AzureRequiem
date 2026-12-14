// 45.64：tunnelViewer（每幀預算洞口）和逐點走的 tunnelSight 結果比對，並量速度
declare const process: any;
import { tunnelSight, tunnelViewer, tunnelOnBore } from '../src/world/tunnel';
import { D03_TUNNELS } from '../src/world/d03Tunnels';
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
let agree = 0, dis = 0, fp = 0; const tg: number[][] = [];
for (let i = 0; i < 300; i++) { const P = D03_TUNNELS[0].pts; const k = Math.floor(rnd() * P.length / 3); tg.push([P[k*3] + (rnd()-0.5)*6000, P[k*3+2] + rnd()*300 - 20, P[k*3+1] + (rnd()-0.5)*6000]); }
let tV = 0, tS = 0;
for (const bi of [0, 1]) { const P = D03_TUNNELS[bi].pts, n = P.length / 3;
  for (let k = 0; k < n; k += 7) { const t = tunnelOnBore(P[k*3], P[k*3+1], bi)!; const a = [P[k*3], P[k*3+2] + 10, P[k*3+1]];
    let c0 = performance.now(); const f = tunnelViewer(a[0], a[1], a[2], true); const r1 = tg.map((b) => f(b[0], b[1], b[2])); tV += performance.now() - c0;
    c0 = performance.now(); const r2 = tg.map((b) => tunnelSight(a[0], a[1], a[2], b[0], b[1], b[2], true)); tS += performance.now() - c0;
    r1.forEach((v, i) => { if (v === r2[i]) agree++; else { dis++; if (v && !r2[i]) fp++; } }); void t; } }
console.log('agree', agree, 'disagree', dis, '(viewer 看得到但逐點說看不到:', fp, ')', 'viewer ms', tV.toFixed(0), 'walk ms', tS.toFixed(0));
process.exit(0);
