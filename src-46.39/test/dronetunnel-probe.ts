declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { FreeCamera } from '../src/render/FreeCamera';
import { tunnelOnBore } from '../src/world/tunnel';
import { D03_TUNNELS } from '../src/world/d03Tunnels';
const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
new Sim(r);
let fails = 0;
for (const bore of [0, 1]) for (const dir of [1, -1]) for (const hy of [2, 6, 15]) for (const lo of [-14, 0, 14]) for (const pitchDeg of [0, -4]) {
  const T = D03_TUNNELS[bore], P = T.pts, n = P.length / 3, k0 = dir > 0 ? 0 : n - 1;
  const t0 = tunnelOnBore(P[k0 * 3], P[k0 * 3 + 1], bore)!;
  const fc = new FreeCamera(); (fc as any).active = true; fc.step = 3;      // x100 ≈ 555 m/s?  BASE 20km/h*100 = 555 m/s
  fc.step = 2;      // x20 = 111 m/s
  fc.pos.set(P[k0 * 3] - t0.dx * dir * 200 - t0.dz * lo, P[k0 * 3 + 2] + hy, P[k0 * 3 + 1] - t0.dz * dir * 200 + t0.dx * lo);
  const keys = new Set<string>(['KeyW']); const input = { pad: () => null, keys };
  let maxUp = -99, minLow = 99, maxY = -1e9, info = '';
  for (let t = 0; t < (T.pts.length / 3 * 10 + 600) / 111; t += 1 / 60) {
    const tt = tunnelOnBore(fc.pos.x, fc.pos.z, bore)!;
    fc.yaw = Math.atan2(-(tt.dx * dir - (-tt.dz) * (tt.lat - lo) * 0.01), -(tt.dz * dir - tt.dx * (tt.lat - lo) * 0.01));
    fc.pitch = pitchDeg * Math.PI / 180 + Math.max(-0.1, Math.min(0.1, (tt.deck + hy - fc.pos.y) * 0.02));
    fc.update(1 / 60, input);
    const t2 = tunnelOnBore(fc.pos.x, fc.pos.z, bore)!;
    if (t2.out === 0) { const above = fc.pos.y - t2.deck; if (above > maxUp) { maxUp = above; info = `s=${t2.s.toFixed(0)}`; } minLow = Math.min(minLow, above); maxY = Math.max(maxY, fc.pos.y - t2.ceil); }
  }
  const bad = maxUp > Math.max(hy, 2) + 8 || maxY > 0;
  if (bad) fails++;
  console.log(`${bad ? 'FAIL' : 'ok  '} bore${bore} dir${dir} h${hy} lat${lo} pitch${pitchDeg}: 離路面 最高 ${maxUp.toFixed(1)} (${info}) 最低 ${minLow.toFixed(1)}  超出拱頂 ${maxY.toFixed(1)}`);
}
console.log('fails', fails); process.exit(0);
