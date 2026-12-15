// ⑦階段 a：分區視窗 uniform 的編碼（d03PhotoStream.syncZone）和著色器 d3ZTier 的解碼一致：
//   在全圖抽樣的鏡頭位置，著色器版解出來的 9×9 格等級＝d03ZoneMeta 的代碼（1→0、2→1、3→2、0→0）。
// 跑法：npx esbuild test/zone-test.ts --bundle --platform=node --outfile=<暫存>/z.cjs && node <暫存>/z.cjs
declare const process: any;
import * as THREE from 'three';
import { photoStreamEnable, photoStreamUpdate, U_D3ZW, U_D3ZA, U_D3ZB, Z_WIN, zoneCodeAt } from '../src/render/d03PhotoStream';
import { ZONE_X0, ZONE_Z0, ZONE_W, ZONE_H, ZONE_NC, ZONE_NR, ZONE_CODES } from '../src/world/d03ZoneMeta';

// 著色器 d3ZTier 的 JS 版（同樣的浮點運算）
function zTier(c: number, r: number): number {
  const w = [c - U_D3ZW.value.x, r - U_D3ZW.value.y];
  if (U_D3ZW.value.z < 0.5 || w[0] < 0 || w[1] < 0 || w[0] > Z_WIN - 0.5 || w[1] > Z_WIN - 0.5) return -1;
  const k = w[0] + Z_WIN * w[1], sq = Math.floor(k / 12), b = k - 12 * sq;
  const U = sq < 3.5 ? U_D3ZA.value : U_D3ZB.value, s4 = sq < 3.5 ? sq : sq - 4;
  const v = Math.fround(s4 < 0.5 ? U.x : s4 < 1.5 ? U.y : s4 < 2.5 ? U.z : U.w);
  return Math.floor(v / 2 ** (2 * b)) % 4;
}
let bad = 0, n = 0, cams = 0;
photoStreamEnable(true);
const cam = new THREE.Vector3();
for (let z = -190000; z <= 190000; z += 7300) for (let x = -190000; x <= 190000; x += 6100) {
  cam.set(x, 3000, z); photoStreamUpdate(cam); cams++;
  const c0 = Math.floor((x - ZONE_X0) / ZONE_W), r0 = Math.floor((z - ZONE_Z0) / ZONE_H);
  for (let dr = -4; dr <= 4; dr++) for (let dc = -4; dc <= 4; dc++) {
    const c = c0 + dc, r = r0 + dr;
    const code = c >= 0 && r >= 0 && c < ZONE_NC && r < ZONE_NR ? ZONE_CODES.charCodeAt(r * ZONE_NC + c) - 48 : 0;
    const want = code === 2 ? 1 : code === 3 ? 2 : 0, got = zTier(c, r); n++;
    if (got !== want) { if (bad < 10) console.log('不符', { x, z, c, r, code, got }); bad++; }
  }
  // 視窗外要回傳 -1
  if (zTier(c0 + 5, r0) !== -1 || zTier(c0, r0 - 5) !== -1) { bad++; console.log('視窗外沒回 -1', x, z); }
}
// zoneCodeAt 和代碼表一致（格中心）
let bad2 = 0;
for (let r = 0; r < ZONE_NR; r++) for (let c = 0; c < ZONE_NC; c++) {
  if (zoneCodeAt(ZONE_X0 + (c + 0.5) * ZONE_W, ZONE_Z0 + (r + 0.5) * ZONE_H) !== ZONE_CODES.charCodeAt(r * ZONE_NC + c) - 48) bad2++;
}
console.log(`zone-test：鏡頭 ${cams} 處、比對 ${n} 格，不符 ${bad}；zoneCodeAt 不符 ${bad2}`);
if (bad || bad2) process.exit(1);
