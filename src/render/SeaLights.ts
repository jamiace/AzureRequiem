import * as THREE from 'three';

/**
 * 第 44.16 版（使用者回報：飛彈的點光源照不亮海面）：海面用的是自訂的著色器（three.js 的 Water），
 *   不會讀場景裡的點光源，所以飛彈尾焰、爆炸閃光都照不到海。這裡把這些點光源（最多 4 個）另外交給海面的著色器：
 *   漫射的微光＋光源在浪上的反光。強度、衰減和場景裡的 PointLight 相同（強度 ÷ 距離²，有距離上限時在上限處淡到 0）。
 */
export const SEA_PL_N = 4;
export const SEA_PL = {
  uSeaPL: { value: Array.from({ length: SEA_PL_N }, () => new THREE.Vector4(0, -1e6, 0, 0)) },      // xyz = 位置，w = 距離上限（0 = 不限）
  uSeaPLc: { value: Array.from({ length: SEA_PL_N }, () => new THREE.Vector3()) },                  // 顏色 × 強度（0 = 這一格沒有光）
  /** 第 44.18 版（使用者回報：還是照不亮海面）：海面點光源的整體倍率（F9 面板可調） */
  uSeaPLGain: { value: 3 },
};
const lights: THREE.PointLight[] = [];
/** 會照到海面的點光源（建立時登記一次） */
export function registerSeaLight(l: THREE.PointLight) { if (!lights.includes(l)) lights.push(l); }
const _p = new THREE.Vector3();
/** 每幀呼叫：挑最亮的幾個點光源（依離鏡頭的距離加權）交給海面 */
export function packSeaLights(cam: THREE.Vector3) {
  const P = SEA_PL.uSeaPL.value, C = SEA_PL.uSeaPLc.value;
  const act = lights.filter((l) => l.intensity > 0 && l.visible && (l.parent || l.userData.virtual)).map((l) => { l.getWorldPosition(_p); const d = Math.max(1, _p.distanceTo(cam)); return { l, k: l.intensity / (d * d), x: _p.x, y: _p.y, z: _p.z }; }).sort((a, b) => b.k - a.k);
  for (let i = 0; i < SEA_PL_N; i++) {
    const a = act[i];
    if (!a) { C[i].set(0, 0, 0); continue; }
    P[i].set(a.x, a.y, a.z, a.l.distance > 0 ? Math.max(900, a.l.distance * 6) : 0);      // 第 44.18 版：照到海面的距離上限比照到飛機的遠（飛彈的光 140 m → 900 m：在幾百公尺高也照得到海）
    C[i].set(a.l.color.r, a.l.color.g, a.l.color.b).multiplyScalar(a.l.intensity * SEA_PL.uSeaPLGain.value);
  }
}
export const SEA_PL_GLSL = `
uniform vec4 uSeaPL[${SEA_PL_N}]; uniform vec3 uSeaPLc[${SEA_PL_N}];
vec3 seaPointLights(vec3 p, vec3 n, vec3 v) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < ${SEA_PL_N}; i++) {
    if (dot(uSeaPLc[i], uSeaPLc[i]) <= 0.0) continue;
    vec3 L = uSeaPL[i].xyz - p; float d2 = max(dot(L, L), 1.0), d = sqrt(d2); L /= d;
    float win = uSeaPL[i].w > 0.0 ? pow(clamp(1.0 - pow(d / uSeaPL[i].w, 4.0), 0.0, 1.0), 2.0) : 1.0;
    float att = win / d2;
    float diff = max(dot(n, L), 0.0) * 0.3;                                    // 第 44.18 版：0.05 → 0.3（原本幾乎看不出來）
    float spec = pow(max(dot(v, reflect(-L, normalize(mix(vec3(0.0, 1.0, 0.0), n, 0.5)))), 0.0), 30.0) * 2.0;      // 光源在浪上的反光（用比較平緩的法線，反光拉成一長條）
    acc += uSeaPLc[i] * att * (diff + spec) * 0.3183;
  }
  return acc;
}
`;
