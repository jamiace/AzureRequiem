/**
 * 艦艇航跡、船首船尾水花、燒毀後煙柱的網頁版參考值：真的跑 src/render/GroundView.ts（模型用替代方塊，特效只記下呼叫），C++ 的 Game/AzrWakeCore.h 比對用
 * 用法：node tools/ue/run-ts.mjs tools/ue/ground_units/export_wake.ts <輸出資料夾>
 */
import '../stub-browser';
import * as fs from 'fs';
import * as path from 'path';
import * as THREE from 'three';
import { GroundView } from '../../../src/render/GroundView';
import { ships, placeShip } from '../../../src/game/Ground';

let s = 12345; Math.random = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
const emits: number[][] = [], cols: number[][] = [];
const fx: any = { smoke: { emit: (p: THREE.Vector3, ...a: number[]) => emits.push([p.x, p.y, p.z, ...a]) }, smokeColumn: (p: THREE.Vector3, ...a: number[]) => cols.push([p.x, p.y, p.z, ...a]) };
const gv = new GroundView(new THREE.Scene(), fx) as any;
const g = ships(0)[1]; const sim: any = { ground: [g], time: 0 };
const P = { ...(g as any).path };
gv.begin(sim);
const dt = 1 / 60, cam = new THREE.Vector3(g.pos.x, 500, g.pos.z), out: any = { path: P, frames: [], steps: 60 * 20, seed: 12345 };
for (let i = 1; i <= out.steps; i++) {
  s = 12345 + i * 7919;      // 每步重設：three.js 建物件時編號也會用掉亂數
  placeShip(g, dt); sim.time += dt; gv.update(sim, dt, cam);
  if (i % 300 === 1) {
    const geo = gv.wakes[0].mesh.geometry as THREE.BufferGeometry, ni = geo.drawRange.count, ix = Array.from((geo.index!.array as Uint32Array).slice(0, ni)), nv = Math.max(...ix) + 1;
    out.frames.push({ i, x: g.pos.x, z: g.pos.z, yaw: g.yaw, pos: Array.from((geo.getAttribute('position').array as Float32Array).slice(0, nv * 3)), a: Array.from((geo.getAttribute('aA').array as Float32Array).slice(0, nv)), s: Array.from((geo.getAttribute('aS').array as Float32Array).slice(0, nv)), ix });
  }
}
out.emits = emits.slice(0, 1500);
// 打壞以後：煙柱從哪裡冒、多大、幾秒時多濃
g.alive = false; gv.onDestroyed(g); out.cols = [];
for (let i = 1; i <= 60 * 245; i++) { cols.length = 0; sim.time += dt; gv.update(sim, dt, cam); if (i % 600 === 0) out.cols.push([i, ...(cols[0] || [])]); }
const f = (o: any) => JSON.stringify(o);
const flat: string[] = [`path ${[P.cx, P.cz, P.r, P.a, P.dir].join(' ')}`, `steps ${out.steps}`];
for (const q of out.frames) flat.push(`frame ${q.i} ${q.a.length} ${q.ix.length}`, q.pos.join(' '), q.a.join(' '), q.s.join(' '), q.ix.join(' '));
flat.push(`emits ${out.emits.length}`); for (const e of out.emits) flat.push(e.join(' '));
flat.push(`cols ${out.cols.length}`); for (const c of out.cols) flat.push(c.concat(Array(7 - c.length).fill(-1)).join(' '));
fs.writeFileSync(path.join(process.argv[2], 'wake.txt'), flat.join('\n') + '\n'); console.log(f({ frames: out.frames.length, emits: emits.length, cols: out.cols.slice(-3) }));
