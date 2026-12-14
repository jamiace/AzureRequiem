import * as THREE from 'three';
import { CameraController } from '../src/render/CameraController';
const c: any = Object.create(CameraController.prototype); c.trackRoll = 0; c.trackRollT = -1; c.lastUp = new THREE.Vector3(0, 1, 0);
const view = new THREE.Vector3(0, 0, -1);
const out: string[] = [];
for (let deg = 0; deg <= 360; deg += 15) {
  const r = deg * Math.PI / 180; const up = new THREE.Vector3(Math.sin(r), Math.cos(r), 0);      // aircraft rolling right continuously
  for (let k = 0; k < 30; k++) { const u2 = up.clone(); c.limitRoll(view, u2, 1 / 60); if (k === 29) out.push(deg + ':' + (Math.atan2(u2.x, u2.y) * 180 / Math.PI).toFixed(0)); }
}
console.log(out.join(' '));
