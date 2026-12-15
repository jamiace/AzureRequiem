/**
 * 遠處淡出共用的抖動（第 45.28 版）：物件在可視距離邊緣不是整塊一次消失，而是逐像素抖動淡出。
 *   抖動用 Interleaved Gradient Noise（Jimenez 2014），每一幀依 TAA 的抖動序號換一組位移：
 *   TAA 把連續 16 幀平均起來，畫面上看到的是平順的半透明淡出，不是一粒一粒的網點。FXAA 時序號固定（靜態網點）。
 */
export const LOD_T = { value: 0 };
export const LOD_GLSL = `uniform float uLodT;
float lodDither() { if (uLodT < -0.5) return 0.5;      // 倒影：固定門檻（見 WorldView 的水面倒影）
  vec2 p = gl_FragCoord.xy + uLodT * vec2(5.588238, 5.588238 * 1.61803); return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;
