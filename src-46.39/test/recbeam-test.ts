// 第 44.72 版：重播記錄的震盪束：淡出期間起點照樣跟著 ANZU、方向指向鎖定點；記錄長度＝發射 3 秒＋淡出 8 秒
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; const s2: any = sim.s2; s2.debugStage(2);
for (let i = 0; i < 30 * 30 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
sim.place(sim.player, s2.pos.x + 9000, s2.pos.y + 300, s2.pos.z + 9000, 0);
s2.beamTarget = sim.player; s2.beamStart(8, 3);
let aim: THREE.Vector3 | null = null;
for (let i = 0; i < 30 * 25; i++) { sim.step(1 / 30); sim.events.length = 0; if (s2.beam.firing && !aim) aim = s2.beam.aimPoint.clone(); }
const bm = sim.rec.beams[sim.rec.beams.length - 1];
const n = bm.t.length;
const o0 = new THREE.Vector3(bm.o[0], bm.o[1], bm.o[2]), oN = new THREE.Vector3(bm.o[(n - 1) * 3], bm.o[(n - 1) * 3 + 1], bm.o[(n - 1) * 3 + 2]);
let worst = 0;
for (let i = 0; i < n; i++) { const o = new THREE.Vector3(bm.o[i * 3], bm.o[i * 3 + 1], bm.o[i * 3 + 2]), e = new THREE.Vector3(bm.e[i * 3], bm.e[i * 3 + 1], bm.e[i * 3 + 2]); const d = e.clone().sub(o).normalize(); const toAim = aim!.clone().sub(o).normalize(); worst = Math.max(worst, d.angleTo(toAim) * 180 / Math.PI); }
console.log(`samples ${n}, from ${bm.t[0].toFixed(1)} to ${bm.t[n - 1].toFixed(1)} (fire end ${bm.end.toFixed(1)}, fade ${bm.fade}s) | origin moved ${(o0.distanceTo(oN) / 1000).toFixed(2)} km | worst angle to locked point ${worst.toFixed(2)}°`);
