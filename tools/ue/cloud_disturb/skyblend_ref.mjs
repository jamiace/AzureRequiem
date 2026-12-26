import * as THREE from 'three'; THREE.ColorManagement.enabled=false;
// 直接跑網頁版原碼（origin/main 的 skyLight.ts、AtmosphereCycle.ts），印出每個時刻的煙光和霧；由 skyblend_test.sh 呼叫
import { skyBlend } from './src/render/skyLight.ts'; import { solarLighting } from './src/render/AtmosphereCycle.ts';
const c={lit:0};
const W=[{horizon:0xb9d6ee,fog:0xb4d0e8,fogNear:14000,fogFar:110000,sunColor:0xfff4e0,sunIntensity:1.78,ambient:.215,rain:0},{horizon:0xc8d2dc,fog:0xc0cbd6,fogNear:7000,fogFar:68000,sunColor:0xf2f0ea,sunIntensity:1.07,ambient:.523,rain:0},{horizon:0x8c969e,fog:0x87919a,fogNear:2200,fogFar:30000,sunColor:0xcfd6dc,sunIntensity:.884,ambient:.677,rain:1}].map(w=>({top:0,bottom:0,sea:0,sunElev:50,sunAz:0,envMul:1,cloud:c,...w}));
const cl=(v,a,b)=>Math.min(b,Math.max(a,v));
const S=new THREE.Color();
for(const [a,b,m] of [[0,0,0],[1,1,0],[2,2,0],[0,2,.37],[1,0,.8]]) for(let h=0;h<24;h+=.05){const r=skyBlend(W[a],W[b],m,h,1),w=r.w,dim=1-.3*w.rain;
 const s=S.setHex(w.sunColor,THREE.LinearSRGBColorSpace).multiplyScalar(cl(w.sunIntensity*.4,.22,.75)*dim).toArray();const q=S.setHex(w.horizon,THREE.LinearSRGBColorSpace).multiplyScalar(cl(.42+w.ambient*.45,.45,.8)*dim).toArray();
 console.log([a,b,m,solarLighting(h).el,...s,...q,...S.setHex(w.fog,THREE.LinearSRGBColorSpace).toArray(),w.fogNear,w.fogFar].join(' '));}
