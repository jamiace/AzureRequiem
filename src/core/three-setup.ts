import * as THREE from 'three';
import '../debug/shaderSalt';      // 診斷 ?shadersalt=N：量真正的冷開（見該檔）
import '../debug/glErrCheck';      // 診斷 ?glerr=1：copyTexSubImage2D 錯誤是哪一處（見該檔）
/**
 * Three.js r170 的相容設定。必須是 main.ts 的第一個匯入，在任何顏色被建立之前執行。
 * 這個專案的顏色、霧與光源一直是自己做 sRGB → 線性的換算（convertSRGBToLinear），
 * 所以關掉新版的自動色彩管理，維持和 r128 相同的結果；貼圖的色彩空間與畫面輸出仍由 colorSpace／outputColorSpace 處理。
 */
THREE.ColorManagement.enabled = false;
/** 新版光源改用物理單位：平行光與半球光的強度要乘 π，亮度才和 r128 相同 */
export const LIGHT_PI = Math.PI;

/**
 * 第 41.27 版：地球曲率。體積雲與大氣（Takram）是畫在圓的地球上，遊戲的海面與島嶼原本是一片無限平的平面：
 * 遠處的雲隨著地球表面往下沉，平的海面卻沒有，海平線就比真正的地平線高，遠處的雲被那條海平線切掉（看起來是一條直線穿過雲）。
 * 這裡讓所有用 Three.js 內建著色器的物件（海、島、樹、艦艇、飛機…）依「離鏡頭的水平距離」往下彎：下沉量 = 距離² ÷ (2 × 地球半徑)，
 * 10 公里約 8 公尺、50 公里約 196 公尺、180 公里約 2.5 公里。只改畫的位置，模擬、碰撞、AI 都不受影響。
 * 正交攝影機（陰影圖）不彎。自訂著色器（粒子、拍岸浪花）用 CURV_GLSL 做同樣的事。
 * 只在體積雲模式（圓的地球）開啟：材質加上 EARTH_CURVE 定義（setEarthCurve）。一般立體雲模式的天空是一個球、霧是平的，彎下去反而在海平線露出一條邊。
 */
export const CURV_K = 1 / (2 * 6371000);
export const CURV_GLSL = `vec4 curveMV(vec4 mv) {
  #ifdef EARTH_CURVE
  vec3 upV = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  float vu = dot(mv.xyz, upV);
  mv.xyz -= upV * max(0.0, dot(mv.xyz, mv.xyz) - vu * vu) * ${CURV_K.toExponential(6)};
  #endif
  return mv;
}
`;
/**
 * 導演 2026-12-17 18:13「把所有球面的設計都給我拿掉」：世界一律是平面。地球曲率不再加到任何材質上（EARTH_CURVE 永遠不定義），
 *   CURV_GLSL／project_vertex 裡的彎曲因此全部不作用；雲、雲影、大氣也改成平面（見 render/flatWorld.ts）。
 */
export const FLAT_WORLD = true;
/** 開關一個材質的地球曲率（改了才重新編譯）。FLAT_WORLD 時一律關 */
export function setEarthCurve(m: any, on: boolean) {
  if (FLAT_WORLD) on = false;
  if (!m || m.isRawShaderMaterial) return;
  const has = !!(m.defines && 'EARTH_CURVE' in m.defines);
  if (has === on) return;
  if (on) m.defines = { ...(m.defines || {}), EARTH_CURVE: '' };
  else { const d = { ...m.defines }; delete d.EARTH_CURVE; m.defines = d; }
  m.needsUpdate = true;
}
{
  const pv = THREE.ShaderChunk.project_vertex, tail = 'gl_Position = projectionMatrix * mvPosition;';
  if (pv.includes(tail)) THREE.ShaderChunk.project_vertex = pv.replace(tail, `#ifdef EARTH_CURVE
if (!isOrthographic) {
  vec3 cUpV = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  float cVu = dot(mvPosition.xyz, cUpV);
  mvPosition.xyz -= cUpV * max(0.0, dot(mvPosition.xyz, mvPosition.xyz) - cVu * cVu) * ${CURV_K.toExponential(6)};
}
#endif
` + tail);
  else console.warn('地球曲率：找不到 project_vertex 的目標程式碼');
}

let atmosphereRenderer: THREE.WebGLRenderer | null = null;

// Takram's generator yields between sections but changes autoClear for its whole job.
// Run each section in its own task and restore the game's render state before it paints.
if (typeof window !== 'undefined') {
  window.requestIdleCallback = (callback) => window.setTimeout(() => {
    const renderer = atmosphereRenderer;
    const previous = renderer?.getRenderTarget();
    const autoClear = renderer?.autoClear;
    if (renderer) renderer.autoClear = false;
    try { callback({ didTimeout: true, timeRemaining: () => 0 }); }
    finally {
      if (renderer) {
        renderer.autoClear = autoClear!;
        renderer.setRenderTarget(previous ?? null);
      }
    }
  }, 16);
}

export async function prepareAtmosphere<T>(renderer: THREE.WebGLRenderer, start: () => Promise<T>): Promise<T> {
  const autoClear = renderer.autoClear;
  atmosphereRenderer = renderer;
  try {
    const pending = start();
    renderer.autoClear = autoClear;
    return await pending;
  } finally {
    renderer.autoClear = autoClear;
    atmosphereRenderer = null;
  }
}
