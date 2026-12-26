/** 用網頁版原本的 CombatHUD 畫抬頭顯示，記下每一條線、每一個字，給 tools/ue/hud_parity_test.cpp 比對。用法：node tools/ue/run-export-controls.mjs <輸出資料夾> export-hud */
import * as fs from 'fs';
import * as path from 'path';
const G = globalThis as any; G.window = { addEventListener() {}, innerWidth: 1920, innerHeight: 1080 };
import * as THREE from 'three';
import { AIRCRAFT } from '../../src/data/aircraft';
import { AircraftState } from '../../src/flight/FlightPhysics';
import { CombatHUD } from '../../src/ui/CombatHUD';
const def: any = AIRCRAFT['F-14']; def.visualEffectsAnchors.wingtips = [[-9.77, 0, 0], [9.77, 0, 0]];
let seed = 77; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }, sp = () => rnd() * 2 - 1;
let ox = 0, oy = 0; const st: number[][] = [], COL: any = { '#86ffb4': 0, '#ffd866': 1, '#ff4d5e': 2, '#f2fff7': 3 }; let out: string[] = [], pts: number[] = [], arc = false;
const ctx: any = { save() { st.push([ox, oy]); }, restore() { [ox, oy] = st.pop()!; }, translate(x: number, y: number) { ox += x; oy += y; }, beginPath() { pts = []; arc = false; }, moveTo(x: number, y: number) { pts.push(x + ox, y + oy); }, lineTo(x: number, y: number) { pts.push(x + ox, y + oy); }, closePath() {}, rect() { pts = []; }, clip() { pts = []; },
  arc(x: number, y: number) { pts = [x + ox, y + oy]; arc = true; }, stroke() { const c = COL[this.strokeStyle]; if (c !== undefined) out.push([arc ? 'C' : 'L', c, ...pts.map((v) => v.toFixed(4))].join(' ')); }, setLineDash() {}, strokeText() {}, fillText(s: string, x: number, y: number) { out.push(['T', COL[this.fillStyle], s, (x + ox).toFixed(4), (y + oy).toFixed(4)].join(' ')); }, fillRect(x: number, y: number, w: number, h: number) { out.push(['F', COL[this.fillStyle], x + ox, y + oy, w, h].map((v, i) => i > 1 ? (v as number).toFixed(4) : v).join(' ')); } };
const rows: string[] = [];
for (let n = 0; n < 4000; n++) {
  const s = new AircraftState(), cam = new THREE.PerspectiveCamera(30 + rnd() * 35, 16 / 9, .5, 1e5), nose = n % 2 === 1, look = rnd() < .6 ? 0 : rnd() * .25;
  s.pos.set(sp() * 2e4, 50 + rnd() * 9000, sp() * 2e4); s.quat.setFromEuler(new THREE.Euler(sp() * 1.55, sp() * 3.14, rnd() < .3 ? 0 : sp() * 3.14, 'YXZ')); s.updateAxes(); s.speed = 30 + rnd() * 600; s.vel.copy(s.fwd).addScaledVector(s.up, sp() * .12).normalize().multiplyScalar(s.speed);
  s.afterburner = rnd() < .4; s.stallWarn = rnd() < .2;
  cam.quaternion.copy(s.quat).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(sp() * .08 + look * .5, look, sp() * .1))); cam.position.copy(s.pos).add(new THREE.Vector3(0, nose ? 1.6 : 5.6, nose ? -6.8 : 48).applyQuaternion(s.quat)); cam.updateMatrixWorld(true); cam.updateProjectionMatrix();
  const inp = { throttle: rnd() < .4 ? 0 : rnd(), brake: rnd() < .5 ? 0 : rnd(), highG: rnd() < .2 }, pl: any = { pos: s.pos, state: s, def, input: inp, target: null }, h: any = Object.create(CombatHUD.prototype);
  Object.assign(h, { ctx, w: 1920, h: 1080, k: 1, cam, dtHud: 1 / 60, tailRO: null, ladN: new THREE.Vector3(), lastSim: null, m3Gauge: (_: any, a: number, b: number) => ({ spd: a, alt: b }) });
  out = []; ox = oy = 0; const V = new THREE.Vector3(), bore = h.project(V.copy(s.pos).addScaledVector(s.fwd, 4000)), dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion), al = dir.dot(s.fwd) > .9, lk = Math.max(0, Math.min(1, (look - 2 * Math.PI / 180) / (4 * Math.PI / 180)));
  if (al && bore.front) h.drawAttitude(pl, bore, !nose);
  if (!nose) h.drawTailReadouts(pl, lk <= 0 && bore.front ? bore.y : null); else if (lk <= 0) h.drawCenter(pl, {}); else if (bore.front) { ctx.save(); ctx.translate((bore.x - 960) * lk, (bore.y - 540) * lk); h.drawCenter(pl, {}); ctx.restore(); }
  rows.push(['S', nose ? 1 : 0, look, cam.fov, ...s.pos.toArray(), ...s.quat.toArray().slice(0, 4), ...s.vel.toArray(), s.speed, s.afterburner ? 1 : 0, s.stallWarn ? 1 : 0, ...cam.position.toArray(), ...cam.quaternion.toArray().slice(0, 4), inp.throttle, inp.brake, inp.highG ? 1 : 0, out.length].join(' '), ...out);
}
const dir = process.argv[2]; fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'hud_golden.txt'), rows.join('\n') + '\n'); console.log('4000 個姿態');
