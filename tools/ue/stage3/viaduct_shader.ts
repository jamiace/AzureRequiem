// 網頁版高架橋、淡江大橋、關渡大橋、龍騰文化等零件的顏色著色器（Viaducts.ts）→ HLSL（ue/Shaders/AzrStage3Viaduct.ush）。
//   直接執行網頁版的 onBeforeCompile 拿到 GLSL，再機械式改寫，不是重抄。用法：<run-ts> tools/ue/stage3/viaduct_shader.ts <輸出.ush>
import './web';
import * as fs from 'fs';
import { Viaducts } from '../../../src/render/Viaducts';
import { setTerrainMap } from '../../../src/world/terrain';
setTerrainMap('D03');
const v: any = new Viaducts(() => undefined), sh: any = { uniforms: {}, vertexShader: '', fragmentShader: '@@HEAD\n#include <color_fragment>\n@@MID\n#include <emissivemap_fragment>' };
v.mat.onBeforeCompile(sh);
let s: string = sh.fragmentShader;
// 函式：vHash 到 vGrid；主體：color_fragment 之後的第一個大括號
const fns = s.slice(s.indexOf('float vHash('), s.indexOf('@@HEAD')); let body = s.slice(s.indexOf('#include <color_fragment>') + 25, s.indexOf('@@MID'));
const strip = (t: string) => t.replace(/#ifdef VTUNNEL[\s\S]*?#endif/g, '').replace(/\/\/.*$/gm, '');
body = strip(body).trim(); if (body[0] !== '{') throw new Error('主體的樣子變了');
let d = 0, e = 0; for (; e < body.length; e++) { if (body[e] === '{') d++; else if (body[e] === '}' && --d === 0) break; }
const rest = body.slice(e + 1).trim(); console.log('主體後面沒有搬的：', rest.slice(0, 400)); body = body.slice(0, e + 1);
/** vecN(一個參數) → ((floatN)(x)) */
function ctor(t: string): string {
  const r = /\bvec([234])\(/g; let m: RegExpExecArray | null, o = '', p = 0;
  while ((m = r.exec(t))) {
    let k = m.index + m[0].length, q = 1, comma = false; const a = k; for (; q; k++) { const c = t[k]; if (c === '(') q++; else if (c === ')') q--; else if (c === ',' && q === 1) comma = true; }
    const inner = ctor(t.slice(a, k - 1)); o += t.slice(p, m.index) + (comma ? `float${m[1]}(${inner})` : `((float${m[1]})(${inner}))`); p = k; r.lastIndex = k;
  }
  return o + t.slice(p);
}
const hl = (t: string) => ctor(strip(t)).replace(/\bvec([234])\b/g, 'float$1').replace(/\bmix\(/g, 'lerp(').replace(/\bfract\(/g, 'frac(').replace(/\bmod\(/g, 'AzrS3_Mod(').replace(/\bline\b/g, 'lineK').replace(/\btan\b/g, 'tanC')
  .replace(/\b(vHash|vNoise|vCovF|vCov|vDashW|vDashF|vDash|vGrid)\(/g, 'AzrV3_$1(').replace(/(^|[^\w.])(\d+\.\d+)(?![\w.])/g, '$1$2');
fs.writeFileSync(process.argv[2], `// 自動產生，不要手改：tools/ue/stage3/viaduct_shader.ts 從網頁版 Viaducts.ts 轉出來（隧道裡面的部分還沒搬）
#ifndef AZR_STAGE3_VIADUCT
#define AZR_STAGE3_VIADUCT
#include "/Project/AzrWeather/AzrStage3.ush"
${hl(fns).split('\n').map((l) => l.trim()).filter(Boolean).join('\n')}
/** vVw＝網頁世界座標（公尺）；LampE：路燈照在橋面（rgb）和燈頭（a）；WinE：夜裡亮著的窗 */
float3 AzrV3_Color(float2 vUv, float vPart, float3 vVw, float uD3Lamp, out float4 vLampE, out float vWinE)
{
const float3 diffuse = 1.0; float4 diffuseColor = 1.0; vLampE = 0.0; vWinE = 0.0;
${hl(body).split('\n').map((l) => l.trimEnd()).filter((l) => l.trim()).join('\n')}
return diffuseColor.rgb;
}
#endif
`);
