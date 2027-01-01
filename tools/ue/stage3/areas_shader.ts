// 網頁版機場（Airports03.ts）、運動場（SportsFields03.ts）、台北港鋪面（WorldView.ts 的 portGround）、貨櫃（Port03.ts）的顏色著色器 → HLSL（ue/Shaders/AzrStage3Areas.ush）。
//   直接執行網頁版的 onBeforeCompile 拿到 GLSL，再機械式改寫，不是重抄。用法：<run-ts> tools/ue/stage3/areas_shader.ts <輸出.ush>
import './web';
import * as fs from 'fs';
import { Airports03 } from '../../../src/render/Airports03';
import { SportsFields03 } from '../../../src/render/SportsFields03';
import { containerYard } from '../../../src/render/Port03';
const strip = (t: string) => t.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
/** vecN(一個參數) → ((floatN)(x)) */
function ctor(t: string): string {
  const r = /\bvec([234])\(/g; let m: RegExpExecArray | null, o = '', p = 0;
  while ((m = r.exec(t))) {
    let k = m.index + m[0].length, q = 1, comma = false; const a = k; for (; q; k++) { const c = t[k]; if (c === '(') q++; else if (c === ')') q--; else if (c === ',' && q === 1) comma = true; }
    const inner = ctor(t.slice(a, k - 1)); o += t.slice(p, m.index) + (comma ? `float${m[1]}(${inner})` : `((float${m[1]})(${inner}))`); p = k; r.lastIndex = k;
  }
  return o + t.slice(p);
}
const hl = (t: string) => ctor(strip(t)).replace(/\bvec([234])\b/g, 'float$1').replace(/\bmix\(/g, 'lerp(').replace(/\bfract\(/g, 'frac(').replace(/\bmod\(/g, 'AzrS3_Mod(').replace(/\bdFdx\(/g, 'ddx(').replace(/\bdFdy\(/g, 'ddy(').replace(/\bpnoise\(/g, 'AzrS3_RNoise(').replace(/\bline\b/g, 'lineK')
  .replace(/\b(aHash|aNoise|aBox|aDash|aSpot|sHash|sNoise|sL|sBox|sIn|sTile|sportsCol|ctPal|ctHash|ctTile|pgSpan|portGround)\(/g, 'AzrA3_$1(').split('\n').map((l) => l.trimEnd()).filter((l) => l.trim()).join('\n');
const run = (m: any, frag: string) => { const sh: any = { uniforms: {}, vertexShader: '', fragmentShader: frag }; m.onBeforeCompile(sh); return sh as { fragmentShader: string; uniforms: any }; };
const cut = (s: string, a: string, b: string, inc = false) => { const i = s.indexOf(a); if (i < 0) throw new Error('網頁版的樣子變了：' + a); const j = s.indexOf(b, i + a.length); if (j < 0) throw new Error('網頁版的樣子變了：' + b); return s.slice(i, inc ? j + b.length : j); };
const block = (s: string, from: number) => { let d = 0; for (let e = from; e < s.length; e++) { if (s[e] === '{') d++; else if (s[e] === '}' && --d === 0) return s.slice(from, e + 1); } throw new Error('括號對不起來'); };

const air = run((new Airports03(() => undefined) as any).mat, '@@M\n#include <map_fragment>\n#include <emissivemap_fragment>').fragmentShader;
const airFn = cut(air, 'float aHash(', 'vec3 aLampE'), airBody = block(air, air.indexOf('{', air.indexOf('@@M'))).replace('diffuseColor.rgb *= c;', 'Col = c;');
/** 改一處，找不到就停 */
function swap(t: string, l: [string, string][]): string { for (const [a, b] of l) { if (!t.includes(a)) throw new Error('網頁版的樣子變了：' + a); t = t.split(a).join(b); } return t; }
// 沿線的距離每 960 m 摺回（Nanite 的 UV 只有 14 位元），離跑道頭多遠另外給
const airB = swap(airBody, [['float vv = min(v, len - v);', 'float vv = VV;'], ['min(v, len - v) - 2.0', 'VV - 2.0'], ['v * 0.02', 'VV * 0.02'], [', len = floor((vA.w + 0.5) / 10.0)', '']]);
const spo = run((new SportsFields03(() => undefined) as any).mats[0], '@@M\n#include <map_fragment>').fragmentShader;
// 棒球場的位置在轉檔時就換成以本壘為原點、朝投手的方向
const spoFn = swap(cut(spo, 'float sHash(', '@@M'), [['return mod(p + h, t)', 'return AzrS3_Mod2(p + h, t)'], ['vec2 hp = vK.yz; float a = vK.w; vec2 dir = vec2(cos(a), sin(a));', ''], ['vec2 r = p - hp; vec2 l = vec2(dot(r, dir), dot(r, vec2(-dir.y, dir.x)));', 'vec2 r = p, l = p;']]);
let ct: any = null; containerYard([0, 0, 0, 0, 0], 0, () => undefined, (m) => { ct = m; }); const box = run(ct, '@@M\n#include <color_fragment>\n#include <emissivemap_fragment>').fragmentShader;
const boxFn = cut(box, 'vec3 ctPal(', '@@M').replace(/textureGrad\(tCt, /g, 'Tex.SampleGrad(Smp, ').replace('vec4 ctTile(', 'vec4 ctTile(Texture2D Tex, SamplerState Smp, '), boxBody = block(box, box.indexOf('{', box.indexOf('#include <color_fragment>'))).replace(/ctTile\(/g, 'ctTile(Tex, Smp, ').replace(/diffuseColor\.rgb = /, 'Col = ');
const src = fs.readFileSync('src/render/SportsFields03.ts', 'utf8'), num: Record<string, string> = {};
for (const [k, n] of [['RES', 'RES_K'], ['FEM', 'FE_MIN'], ['FEK', 'FE_K'], ['GRA', 'GR_AMP'], ['RLO', 'RAT_LO'], ['RHI', 'RAT_HI'], ['DET', 'DET_K']]) { const m = src.match(new RegExp(`\\b${n} = ([\\d.]+)`)); if (!m) throw new Error('找不到 ' + n); num[k] = m[1].includes('.') ? m[1] : m[1] + '.0'; }
const wv = fs.readFileSync('src/render/WorldView.ts', 'utf8'), port = cut(wv, 'float pgSpan(', '#endif').replace(/`[\s\S]*$/, '');
fs.writeFileSync(process.argv[2], `// 自動產生，不要手改：tools/ue/stage3/areas_shader.ts 從網頁版 Airports03.ts、SportsFields03.ts、WorldView.ts、Port03.ts 轉出來
#ifndef AZR_STAGE3_AREAS
#define AZR_STAGE3_AREAS
#include "/Project/AzrWeather/AzrStage3.ush"
${hl(airFn).split('\n').map((l) => l.trim()).join('\n')}
/** 機場。vA＝（橫向, 沿線, 半寬, 種類）、VV＝離跑道近的那一頭幾公尺；LampE＝燈（網頁的發光單位） */
float3 AzrA3_Airport(float4 vA, float VV, float3 vAW, float uD3Lamp, out float3 aLampE)
{
float3 Col = 0.0; aLampE = 0.0;
${hl(airB)}
return Col;
}
static float sPx;
static float sLineK;
static float4 vS;
static float4 vK;
static float3 vSW;
float2 AzrS3_Mod2(float2 x, float2 y) { return x - y * floor(x / y); }
${hl(spoFn.replace(/^float sPx;.*$/m, ''))}
/** 運動場（SportsFields03 的 FRAG_BODY）：G＝這一點的地面顏色，花樣只加「比航照更細」的部分，邊緣和遠處剛好等於地面。A＝場地裡的位置、H＝長寬的一半、E＝離邊界（真實公尺）、K＝種類、V＝頂點色、Texel＝航照一格幾公尺（真實） */
float3 AzrA3_Sports(float3 G, float2 A, float2 H, float E, float K, float3 V, float3 WCm, float Texel)
{
	vS = float4(A, H); V = AzrS3_Lin(V); vK = float4(floor(K + 0.5), V.r * 16.0, V.g, 0.0); vSW = AzrS3_Web(WCm);
	float pxS = max(max(fwidth(A.x), fwidth(A.y)), 1e-4), rE = Texel * RES; sLineK = 0.92; float aS = (1.0 - smoothstep(0.5, 1.0, pxS / rE)) * smoothstep(0.0, max(FEM, rE * FEK), E); if (aS <= 0.0) return G;
	float3 cF = AzrA3_sportsCol(pxS), cC = AzrA3_sportsCol(max(pxS, rE)); float gr = (AzrA3_sNoise(vSW.xz * 1.37) + AzrA3_sNoise(vSW.xz * 2.71 + 17.3) - 1.0) * GRA * (1.0 - smoothstep(0.1, 0.25, pxS));
	return G * lerp(1.0, lerp(1.0, clamp((cF + 0.02) / (cC + 0.02), RLO, RHI), DET) * (1.0 + gr), aS);
}`.replace(/RES|FEM|FEK|GRA|RLO|RHI|DET/g, (k) => num[k]) + `
${hl(port)}
${hl(boxFn)}
/** 台北港鋪面：Map＝T_S3_Port（r＝（離水邊公尺＋12）× 4 ÷ 255、g 是不是鋪面、b 吊車光圈 ÷ 2、a 其他港口燈 ÷ 2）；Box＝左上角 x、z、寬、高。Glow 加上吊車照在地上的光 */
float4 AzrA3_PortMap(float2 xz, float4 Box, Texture2D Map, SamplerState Smp) { float2 uv = (xz - Box.xy) / Box.zw; return any(uv < 0.0) || any(uv > 1.0) ? 0.0 : Map.SampleLevel(Smp, uv, 0); }
float3 AzrA3_PortGround(float3 C, float3 WCm, float4 Box, Texture2D Map, SamplerState Smp, float Lamp, inout float3 Glow)
{
	float2 xz = AzrS3_Web(WCm).xz; float4 m = AzrA3_PortMap(xz, Box, Map, Smp); float dW = m.r * 63.75 - 12.0, fw = fwidth(dW); if (m.g + m.b <= 0.0) return C;
	C = lerp(C, AzrA3_portGround(xz, dW, fw) * AZR_S3_PHOTO / 1.3, m.g); Glow = Glow * (1.0 - m.g) + C * float3(1.0, 0.92, 0.8) * m.b * 2.0 * 0.8 * Lamp * AZR_S3_LAMPK; return C;
}
/** 貨櫃。vC＝（面上的座標 a, b, 排號或層數, 面的種類＋亂數） */
float3 AzrA3_Container(float4 vC, Texture2D Tex, SamplerState Smp)
{
float3 Col = 0.0;
${hl(boxBody)}
return Col;
}
#endif
`);
// 貨櫃的合併貼圖也存出來
const im = run(ct, '').uniforms.tCt.value.image; fs.writeFileSync(process.argv[3], Buffer.from(im.data)); console.log('貨櫃貼圖', im.width, im.height);
process.exit(0);
