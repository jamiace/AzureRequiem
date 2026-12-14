import { Recorder } from '../src/game/Recorder';
const u: any = { t: [0, 1], end: 1, x: [0, 0], y: [0, 0], z: [0, 0], h: [0.3, 0.3], p: [0.2, 0.2], r: [0.5, 0.5] };
const fr = Recorder.frame(u, 0.5)!;
const p = { h: 0.3, p: 0.2, r: 0.5 };
const cp = Math.cos(p.p), fx = Math.sin(p.h) * cp, fy = Math.sin(p.p), fz = -Math.cos(p.h) * cp;
let rx = -fz, rz = fx; const rl = Math.hypot(rx, rz); rx /= rl; rz /= rl;
const ux0 = -rz * fy, uy0 = rz * fx - rx * fz, uz0 = rx * fy, cb = Math.cos(p.r), sb = Math.sin(p.r);
console.log(fr.w, [rx * cb - ux0 * sb, -uy0 * sb, rz * cb - uz0 * sb]);
console.log(fr.n, [ux0 * cb + rx * sb, uy0 * cb, uz0 * cb + rz * sb]);
// 翻過垂直：h 跳 180、r 跳 180
const v: any = { t: [0, 1], end: 1, x: [0, 0], y: [0, 0], z: [0, 0], h: [0, Math.PI], p: [1.45, 1.45], r: [0, Math.PI] };
console.log(Recorder.frame(v, 0).w, Recorder.frame(v, 0.5).w, Recorder.frame(v, 1).w, Recorder.sample(v, 0.5));
