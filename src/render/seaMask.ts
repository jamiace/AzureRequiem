import * as THREE from 'three';
import { U_D3C, U_D3G, D03_HALF, U_RTINT, U_RTON } from './d03Tex';
import { OCOAST_HALF } from '../world/d03OuterCoast';

/**
 * 46.46（導演：該有水的地方就要有水，沒有水的地方再低也沒有水）：第三關的海面（Water／舊海面）只畫在真的是海的地方。
 *   本體（±64.8 km）：海岸距離場 coast_sdf（R < 128＝水；46.42 起含河、湖），陸地那一側不畫海面；
 *   外圈（±194.4 km）：真實海岸線距離場（d03OuterCoast：0 全海塊、1 全陸地塊、其他看該塊距離場），陸地那一側不畫；更外面照舊全是海。
 *   這樣地形低於海面（挖下去的河床、彈坑以外的低窪地、72 m 格點在岸邊的斜坡）也不會冒出海水；內陸的水由各自的水面網格畫。
 *   U_SEAMASK.on：只有第三關、資料讀好後才開（WorldView 每幀設）。
 */
const _oi = new THREE.DataTexture(new Uint8Array([1, 0, 0, 0]), 1, 1); _oi.needsUpdate = true;
const _ol = new THREE.DataArrayTexture(new Uint8Array([255]), 1, 1, 1); _ol.format = THREE.RedFormat; _ol.needsUpdate = true;
export const U_OC = { idx: { value: _oi as THREE.Texture | null }, lay: { value: _ol as THREE.Texture | null }, on: { value: 0 } };
export const U_SEAMASK = { value: 0 };
export function seaMaskUniforms(u: Record<string, unknown>) {
  Object.assign(u, { tSmC: U_D3C, uSmG: U_D3G, tSmOI: U_OC.idx, tSmOL: U_OC.lay, uSmOOn: U_OC.on, uSmOn: U_SEAMASK });
}
/** 46.50：河水色比例（本體內、資料讀好：0＝海色 ～ 1＝河水色；其他地方 −1＝不知道） */
export function riverTintUniforms(u: Record<string, unknown>) { Object.assign(u, { tRtint: U_RTINT, uRtOn: U_RTON }); }
export const RIVER_TINT_GLSL = `uniform sampler2D tRtint; uniform float uRtOn;
float riverTint(vec2 xz) {
  if (uRtOn < 0.5 || abs(xz.x) > ${D03_HALF.toFixed(1)} || abs(xz.y) > ${D03_HALF.toFixed(1)}) return -1.0;
  return 1.0 - texture2D(tRtint, (xz + ${D03_HALF.toFixed(1)}) / ${(2 * D03_HALF).toFixed(1)}).r;
}
`;
export const SEA_MASK_GLSL = `uniform sampler2D tSmC; uniform vec4 uSmG; uniform sampler2D tSmOI; uniform highp sampler2DArray tSmOL; uniform float uSmOOn; uniform float uSmOn;
bool seaIsLand(vec2 xz) {
  if (uSmOn < 0.5) return false;
  if (abs(xz.x) < ${D03_HALF.toFixed(1)} && abs(xz.y) < ${D03_HALF.toFixed(1)}) {
    if (uSmG.x < 0.5) return false;
    vec2 uv = (xz + ${D03_HALF.toFixed(1)}) / ${(2 * D03_HALF).toFixed(1)};
    return texture2D(tSmC, uv).r * 255.0 - 128.0 > 0.5;
  }
  if (uSmOOn < 0.5) return false;
  vec2 cf = (xz + ${OCOAST_HALF.toFixed(1)}) / 2304.0; ivec2 ci = ivec2(floor(cf)); int cn = textureSize(tSmOI, 0).x;
  if (ci.x < 0 || ci.y < 0 || ci.x >= cn || ci.y >= cn) return false;
  vec4 cc = texelFetch(tSmOI, ci, 0); int code = int(cc.r * 255.0 + 0.5) + 256 * int(cc.g * 255.0 + 0.5);
  if (code == 0) return false;
  if (code == 1) return true;
  return texture(tSmOL, vec3(fract(cf), float(code - 2))).r * 255.0 - 128.0 > 0.5;
}
`;
