(globalThis as any).document = { createElement: () => ({}) };
import * as THREE from 'three';
import { toRel, fromRel, sampleKeys, CamKey } from '../src/ui/CamDirector';
const fr = { o: new THREE.Vector3(1200, 0, -3400), h: new THREE.Vector3(0.6, 0, -0.8) };
const p = new THREE.Vector3(1500, 61, -3000), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 1.1, 0.05, 'YXZ'));
const k = toRel(fr, p, q, 40, 3);
const p2 = new THREE.Vector3(), q2 = new THREE.Quaternion(); fromRel(fr, k.f, k.r, k.u, new THREE.Quaternion(...k.q), p2, q2);
console.log('roundtrip pos err', p.distanceTo(p2).toFixed(3), 'quat err', (1 - Math.abs(q.dot(q2))).toExponential(2), 'rel', k.f, k.r, k.u);
// 前方 h 的點應該 f>0、r=0；右方
const kk = toRel(fr, new THREE.Vector3(1200 + 0.6 * 100, 0, -3400 - 0.8 * 100), q, 40, 0); const kr = toRel(fr, new THREE.Vector3(1200 + 0.8 * 100, 0, -3400 + 0.6 * 100), q, 40, 0);
console.log('ahead f/r', kk.f, kk.r, ' right f/r', kr.f, kr.r);
const keys: CamKey[] = [{ t: 0, f: 0, r: 0, u: 60, q: [0, 0, 0, 1], fov: 40, ease: 'pass' }, { t: 2, f: 100, r: 0, u: 60, q: [0, 0, 0, 1], fov: 40, ease: 'stop' }, { t: 4, f: 200, r: 0, u: 60, q: [0, 0, 0, 1], fov: 60, ease: 'pass' }];
const qq = new THREE.Quaternion(); const at = (t: number) => sampleKeys(keys, t, qq)!.f;
console.log('speed near stop key t=1.99→2.01', ((at(2.01) - at(1.99)) / 0.02).toFixed(2), ' mid-segment speed t=1', ((at(1.01) - at(0.99)) / 0.02).toFixed(1), ' fov t=3', sampleKeys(keys, 3, qq)!.fov.toFixed(1));
