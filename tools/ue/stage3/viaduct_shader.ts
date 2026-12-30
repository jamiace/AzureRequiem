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
const strip = (t: string) => t.replace(/#ifdef VTUNNEL/g, '@@T0').replace(/#endif/g, '@@T1').replace(/\/\/.*$/gm, '');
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
/** 路燈：網頁版只有半寬 13.9 m 以上才亮；導演要所有高架都有路燈，門檻拿掉，半寬 6 m 以下的匝道只有右側（u 為正）一排。規則和「補第三關地標」那邊的燈桿一致 */
function lamps(t: string): string {
  const sub = (a: string, b: string) => { if (!t.includes(a)) throw new Error('路燈那一段的樣子變了：' + a); t = t.replace(a, b); };
  sub('if (hw >= 13.9 && uD3Lamp > 0.0) {', 'if (uD3Lamp > 0.0) {'); sub('float bl = al', 'float wS = hw < 6.0 ? sd : 1.0, wO = hw < 6.0 ? 1.0 - sd : 1.0; float bl = al');
  sub('float near = exp(-(al * al + ac * ac) / 882.0) + exp(-(bl * bl + ac * ac) / 882.0) + exp(-(alO * alO + acO * acO) / 882.0) + exp(-(blO * blO + acO * acO) / 882.0);', 'float near = wS * (exp(-(al * al + ac * ac) / 882.0) + exp(-(bl * bl + ac * ac) / 882.0)) + wO * (exp(-(alO * alO + acO * acO) / 882.0) + exp(-(blO * blO + acO * acO) / 882.0));');
  sub('0.66 * (exp(-(ac * ac) / 882.0) + exp(-(acO * acO) / 882.0))', '0.66 * (wS * exp(-(ac * ac) / 882.0) + wO * exp(-(acO * acO) / 882.0))'); sub('(1.0 - smoothstep(6.0, 20.0, fp));', '(1.0 - smoothstep(6.0, 20.0, fp)) * wS;');
  sub('vLampE = float4(float3(1.0, 0.6, 0.28) * pool * 1.2 * uD3Lamp, head * uD3Lamp);', 'vLampE = float4(float3(1.0, 0.6, 0.28) * pool * 1.2 * uD3Lamp, 0.0);');      // 燈頭不畫在路面上（夜裡變成浮著的白色扁橢圓）：真的燈桿在 AzrStage3Detail
  return t;
}
const T = lamps(hl(body)).split('\n').map((l) => l.trimEnd()).filter((l) => l.trim()).join('\n');
const plain = T.replace(/@@T0[\s\S]*?@@T1/g, ''), tunnel = T.replace(/@@T[01]/g, '');
fs.writeFileSync(process.argv[2], `// 自動產生，不要手改：tools/ue/stage3/viaduct_shader.ts 從網頁版 Viaducts.ts 轉出來（隧道裡的燈光在 AzrStage3.ush 的 AzrS3_TunnelLight）
#ifndef AZR_STAGE3_VIADUCT
#define AZR_STAGE3_VIADUCT
#include "/Project/AzrWeather/AzrStage3.ush"
${hl(fns).split('\n').map((l) => l.trim()).filter(Boolean).join('\n')}
/** vVw＝網頁世界座標（公尺）；LampE：路燈照在橋面（rgb）和燈頭（a）；WinE：夜裡亮著的窗 */
float3 AzrV3_Color(float2 vUv, float vPart, float3 vVw, float uD3Lamp, out float4 vLampE, out float vWinE)
{
const float3 diffuse = 1.0; float4 diffuseColor = 1.0; vLampE = 0.0; vWinE = 0.0;
${plain}
return diffuseColor.rgb;
}
/** 隧道用：多了路面、牆面、燈具。vTunL＝（沿隧道, 橫向, 離路面高, 1＝有這些資料）；TunE：燈具自己亮；Spec：xy＝反光強度、銳利度 */
float3 AzrV3_TunnelColor(float2 vUv, float vPart, float3 vVw, float4 vTunL, float uD3Lamp, out float3 vTunE, out float2 Spec)
{
const float3 diffuse = 1.0; float4 diffuseColor = 1.0, vLampE = 0.0; float vWinE = 0.0, vTSpec = 0.0, vTGloss = 24.0; vTunE = 0.0;
${tunnel}
Spec = float2(vTSpec, vTGloss);
return diffuseColor.rgb;
}
#endif
`);
