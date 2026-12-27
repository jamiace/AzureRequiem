// 印出網頁版晴天每個太陽仰角的機身補光、半球光（天那邊、地那邊），給 AzrPlaneFx.h 的 DayFill、DayHemi。跑法：esbuild day_fill_table.ts --bundle --platform=node --outfile=a.js && node a.js
import * as THREE from 'three';
import { skyBlend, sceneLights, skinFill } from '../../../src/render/skyLight';
THREE.ColorManagement.enabled=false;
const P:any={ sunElev: 52, sunAz: 140, sunColor: 0xfff4e0, sunIntensity: 1.78, ambient: 0.215, envMul: 0.35, rain: 0, top: 0x2a66c8, horizon: 0xb9d6ee, bottom: 0x8fb4d2, sea: 0x1d5682, fog: 0xb4d0e8, fogNear: 14000, fogFar: 110000, cloud:{lit:0xffffff} };
for(const h of [5.5,5.7,5.9,6.1,6.3,6.6,7,7.5,8.3,9.5,12,14.5,15.2,15.7,16.5,17,17.4,17.7,17.9,18.1,18.3,18.5]){const s=skyBlend(P,P,0,h,1),L=sceneLights(s.w,s.sun.y,s.glow);const o=new THREE.Color();skinFill(o,L.hemiSky,L.hemiI,L.sunCol,L.sunI);console.log(h,s.sunEl.toFixed(2),o.toArray().map(x=>x.toFixed(3)).join(' '),'天',L.hemiSky.toArray().map(x=>(x*L.hemiI).toFixed(3)).join(' '),'地',L.hemiGround.toArray().map(x=>(x*L.hemiI).toFixed(3)).join(' '),'env',s.envIntensity.toFixed(3));}
