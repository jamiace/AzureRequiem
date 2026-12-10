// 45.45：隧道放大後，每一管沿線的山體覆蓋（地表 − 拱頂）；洞口挖洞範圍（150 m）以外不可以 < 0
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { groundHeight } from '../src/world/terrain';
import { D03_TUNNELS } from '../src/world/d03Tunnels';
const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
new Sim(r);
let bad = 0;
D03_TUNNELS.forEach((T, bi) => {
  const P = T.pts, n = P.length / 3, hw = T.w / 2; let s = 0; const rows: string[] = [];
  let minIn = 1e9, firstOk = [-1, -1];
  for (let k = 0; k < n; k++) {
    if (k) s += Math.hypot(P[k * 3] - P[k * 3 - 3], P[k * 3 + 1] - P[k * 3 - 2]);
    const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1), dx = P[b * 3] - P[a * 3], dz = P[b * 3 + 1] - P[a * 3 + 1], L = Math.hypot(dx, dz), nx = -dz / L, nz = dx / L;
    let cov = 1e9;
    for (const o of [-hw - 2, -hw / 2, 0, hw / 2, hw + 2]) cov = Math.min(cov, groundHeight(P[k * 3] + nx * o, P[k * 3 + 1] + nz * o) - (P[k * 3 + 2] + T.h));
    rows.push(`${s.toFixed(0)}:${cov.toFixed(0)}`);
    (globalThis as any).__c = (globalThis as any).__c || []; (globalThis as any).__c[bi] = (globalThis as any).__c[bi] || []; (globalThis as any).__c[bi].push([s, cov]);
  }
  const C = (globalThis as any).__c[bi], len = s;
  const inner = C.filter(([q]: number[]) => q > 150 && len - q > 150), mn = inner.reduce((m: number, [, c]: number[]) => Math.min(m, c), 1e9);
  const neg0 = inner.filter(([, c]: number[]) => c < 1); const neg = neg0;
  console.log(`bore ${bi} len ${len.toFixed(0)} min cover inside ${mn.toFixed(1)} m; <1 m at`, neg0.map(([q, c]: number[]) => `${q.toFixed(0)}(${c.toFixed(1)})`).join(' '));
  console.log('  ends:', C.filter(([q]: number[]) => q < 260 || len - q < 260).filter((_: any, i: number) => i % 3 === 0).map(([q, c]: number[]) => `${q.toFixed(0)}:${c.toFixed(0)}`).join(' '));
  { let a = 0, b = 0; for (const [q, c] of C) { if (q < len / 2 && c < 1.5) a = q; if (q > len / 2 && c < 1.5 && !b) b = len - q; } console.log(`  CUT ${bi} ${Math.ceil(a + 20)} ${Math.ceil(b + 20)}`); }
  const cut = (T as any).cut || [150, 150];
  bad += inner.filter(([q, c]: number[]) => c < 1 && q > cut[0] && len - q > cut[1]).length;
});
process.exit(bad ? 1 : 0);
