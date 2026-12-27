// 印出網頁版多雲、陰雨每個太陽仰角的機身光，給 AzrPlaneWeather.h（晴天的表在 AzrPlaneFx.h）。
// 跑法：esbuild weather_table.ts --bundle --platform=node --outfile=a.js && node a.js
// 每一列：太陽仰角｜補光｜半球光天那邊、地那邊｜映到的天空：天頂、地平線、海（已乘 skyMul）、太陽｜太陽照到飛機
import * as THREE from 'three';
import { skyBlend, sceneLights, skinFill, envParams } from '../../../src/render/skyLight';
import { solarLighting } from '../../../src/render/AtmosphereCycle';
THREE.ColorManagement.enabled = false;
// WorldView.ts 的 WEATHER 表，原樣抄
const P: any = {
  clear: { top: 0x2a66c8, horizon: 0xb9d6ee, bottom: 0x8fb4d2, sea: 0x1d5682, fog: 0xb4d0e8, fogNear: 14000, fogFar: 110000, sunElev: 52, sunAz: 140, sunColor: 0xfff4e0, sunIntensity: 1.78, ambient: 0.215, envMul: 0.35, rain: 0, cloud: { lit: 0xffffff } },
  cloudy: { top: 0x587aa6, horizon: 0xc8d2dc, bottom: 0x9aa8b6, sea: 0x2a5874, fog: 0xc0cbd6, fogNear: 7000, fogFar: 68000, sunElev: 45, sunAz: 150, sunColor: 0xf2f0ea, sunIntensity: 1.07, ambient: 0.523, envMul: 0.7, rain: 0, cloud: { lit: 0xffffff } },
  storm: { top: 0x454f5a, horizon: 0x8c969e, bottom: 0x626c74, sea: 0x2b3c47, fog: 0x87919a, fogNear: 2200, fogFar: 30000, sunElev: 40, sunAz: 120, sunColor: 0xcfd6dc, sunIntensity: 0.884, ambient: 0.677, envMul: 0.77, rain: 1, cloud: { lit: 0xffffff } },
};
const EL = [-6, -4.11, -1.37, 0, 1.37, 2.33, 4.11, 5.48, 8.22, 13.68, 20.46, 31.16, 46.45], DEG = Math.PI / 180;
const hourAt = (el: number) => { let a = 4.5, b = 11.5; for (let i = 0; i < 50; i++) { const m = (a + b) / 2; if (Math.asin(solarLighting(m).y) / DEG < el) a = m; else b = m; } return 24 - a; };      // 下午那一側
const lin = (h: number) => new THREE.Color().setHex(h).convertSRGBToLinear();
for (const k of process.argv[2] ? [process.argv[2]] : ['cloudy', 'storm']) {
  console.log('// ' + k);
  for (const el of EL) {
    const s = skyBlend(P[k], P[k], 0, hourAt(el), 1), L = sceneLights(s.w, s.sun.y, s.glow), f = new THREE.Color(); skinFill(f, L.hemiSky, L.hemiI, L.sunCol, L.sunI);
    const row = [f.toArray(), L.hemiSky.toArray().map(x => x * L.hemiI), L.hemiGround.toArray().map(x => x * L.hemiI)], sun = L.sunCol.toArray().map(x => x * L.sunI), e = envParams(s.w, s.sun.y, s.glow), ei = s.envIntensity;
    const c = (h: THREE.Color, m: number) => h.toArray().map(x => x * m * ei);
    row.push(c(lin(e.top), e.skyMul), c(lin(e.horizon), e.skyMul), c(e.bottom, e.skyMul), c(lin(e.sunHex), e.sunI), sun);
    console.log('{' + s.sunEl.toFixed(2) + ', ' + row.flat().map(x => String(+x.toFixed(4))).join(', ') + '},');
  }
}
