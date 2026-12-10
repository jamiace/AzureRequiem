import * as THREE from 'three';
import plBin from '../../assets/terrain/lazy/d03_plight.bin';

/**
 * 46.28（ROG 夜間：外圈港區一片黑，岸橋只有燈頭、地上沒有光）：外圈港口的地面光圈。
 *   tools/d03_outer/port_lights.py 把高桿燈（岸壁每 130 m／漁港 90 m、貨櫃場 120 m 格）、岸橋、門座起重機的光圈烘成貼圖：
 *   和外圈海岸同一套 2304 m 塊，每塊 192² 像素（12 m），只存有光的塊；值＝亮度 / 2 × 255。
 *   外圈地形、防波堤/棧橋、外圈貨櫃在夜間（U_D3LAMP）照這張圖加上暖白光。
 */
export const PL = { ready: false, T: 2304, PX: 192, N: 0, K: 0, idx: new Int16Array(0), layers: new Uint8Array(0) };
export const PL_HALF = 194400;
export const U_PLIDX = { value: null as THREE.Texture | null };
export const U_PLLAY = { value: null as THREE.Texture | null };
export const U_PLON = { value: 0 };
{
  const ci = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); ci.needsUpdate = true; U_PLIDX.value = ci;
  const cl = new THREE.DataArrayTexture(new Uint8Array([0]), 1, 1, 1); cl.format = THREE.RedFormat; cl.needsUpdate = true; U_PLLAY.value = cl;
}
let loading: Promise<void> | null = null;
export function loadPortLight(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const src = plBin as unknown;
    if (typeof DecompressionStream !== 'function') return;
    const st = src instanceof Uint8Array ? new Blob([src]).stream() : (await fetch(String(src))).body;
    if (!st) return;
    const b = await new Response(st.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const u8 = new Uint8Array(b);
    if (u8[0] !== 65 || u8[1] !== 90 || u8[2] !== 80 || u8[3] !== 76) throw new Error('d03_plight 格式不符');
    const dv = new DataView(b);
    const T = dv.getInt32(4, true), PX = dv.getInt32(8, true), N = dv.getInt32(12, true), K = dv.getInt32(16, true);
    let o = 20;
    const idx = new Int16Array(b.slice(o, o + N * N * 2)); o += N * N * 2;
    const layers = new Uint8Array(b, o, K * PX * PX);
    Object.assign(PL, { T, PX, N, K, idx, layers, ready: true });
    // 貼圖：索引（R + 256G = 層 + 1，0 = 沒有光）、各層 R8
    const a = new Uint8Array(N * N * 4);
    for (let k = 0; k < N * N; k++) { const c = idx[k] + 1; a[k * 4] = c & 255; a[k * 4 + 1] = c >> 8; }
    const ti = new THREE.DataTexture(a, N, N); ti.minFilter = ti.magFilter = THREE.NearestFilter; ti.generateMipmaps = false; ti.needsUpdate = true;
    const tl = new THREE.DataArrayTexture(layers, PX, PX, Math.max(1, K)); tl.format = THREE.RedFormat; tl.type = THREE.UnsignedByteType;
    tl.minFilter = tl.magFilter = THREE.LinearFilter; tl.generateMipmaps = false; tl.wrapS = tl.wrapT = THREE.ClampToEdgeWrapping; tl.unpackAlignment = 1; tl.needsUpdate = true;
    U_PLIDX.value = ti; U_PLLAY.value = tl; U_PLON.value = K > 0 ? 1 : 0;
  })().catch((e) => { console.warn('[d03] 港口光圈讀取失敗', e); });
  return loading;
}
/** 著色器：d3PortLt(世界 xz) → 0～2 的亮度（沒有資料回 0） */
export const PORTLIGHT_GLSL = `
uniform sampler2D tPLIdx; uniform highp sampler2DArray tPLLay; uniform float uPLOn;
float d3PortLt(vec2 w) {
  if (uPLOn < 0.5) return 0.0;
  vec2 cf = (w + ${PL_HALF.toFixed(1)}) / ${PL.T.toFixed(1)}; ivec2 ci = ivec2(floor(cf)); int cn = textureSize(tPLIdx, 0).x;
  if (ci.x < 0 || ci.y < 0 || ci.x >= cn || ci.y >= cn) return 0.0;
  vec4 cc = texelFetch(tPLIdx, ci, 0); int code = int(cc.r * 255.0 + 0.5) + 256 * int(cc.g * 255.0 + 0.5);
  if (code == 0) return 0.0;
  vec2 f = clamp(fract(cf), ${(0.5 / PL.PX).toFixed(5)}, ${(1 - 0.5 / PL.PX).toFixed(5)});
  return texture(tPLLay, vec3(f, float(code - 1))).r * 2.0;
}
`;
export function portLightUniforms(u: Record<string, THREE.IUniform>) { u.tPLIdx = U_PLIDX; u.tPLLay = U_PLLAY; u.uPLOn = U_PLON; }
