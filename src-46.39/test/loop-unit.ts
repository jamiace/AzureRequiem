import { Recorder } from '../src/game/Recorder';
const u: any = { t: [], end: 99, x: [], y: [], z: [], h: [], p: [], r: [], ux: [], uy: [], uz: [] };
// pure loop in the y-z plane heading north (-z), right wing = +x always
for (let i = 0; i <= 40; i++) {
  const th = i / 40 * Math.PI * 2;
  const fwd = [1e-4 * Math.sin(i * 7), Math.sin(th), -Math.cos(th)];      // tiny noise in x
  const up = [0, Math.cos(th), Math.sin(th)];
  const right = [1, 0, 0];
  u.t.push(i * 0.25); u.x.push(0); u.y.push(1000 + 500 * Math.sin(th)); u.z.push(-500 * Math.sin(th));
  u.h.push(Math.round(Math.atan2(fwd[0], -fwd[2]) * 1000) / 1000);
  u.p.push(Math.round(Math.asin(fwd[1]) * 1000) / 1000);
  u.r.push(Math.round(Math.atan2(-right[1] + 1e-4 * Math.cos(i * 3), up[1]) * 1000) / 1000);
  u.ux.push(up[0]); u.uy.push(Math.round(up[1] * 1000) / 1000); u.uz.push(Math.round(up[2] * 1000) / 1000);
}
let worst = 1;
for (let t = 0; t <= 10; t += 0.01) { const f = Recorder.frame(u, t)!; worst = Math.min(worst, f.w[0]); }
console.log('min wing.x (should stay ~1):', worst);
const v = { ...u }; delete v.ux; delete v.uy; delete v.uz;
let w2 = 1; for (let t = 0; t <= 10; t += 0.01) { const f = Recorder.frame(v, t)!; w2 = Math.min(w2, f.w[0]); }
console.log('without stored up:', w2);
