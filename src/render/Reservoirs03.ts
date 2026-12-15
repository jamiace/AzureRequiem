import * as THREE from 'three';
import { RIVER_TINT_GLSL, riverTintUniforms } from './seaMask';
import { groundHeight, visualHeight } from '../world/terrain';
import { SHIMEN, SH_X0, SH_Z0, SH_X1, SH_Z1 } from '../world/d03Shimen';
import { MeshCollider, structAdd } from '../world/meshCollider';
import { D03_RES, D03_DAMS, D03Dam } from '../world/d03Reservoirs';
import { EXTRA_TOP } from './Buildings';
import { fillDamLine } from '../world/d03ResFlat';
import { U_D3LAMP } from './d03Tex';
import { burnGroundPatch, burnUniforms, BURN_GROUND_GLSL, BURN_WATER_GLSL } from '../world/treeBurn';

/**
 * 46.18（使用者：石門、翡翠水庫要有壩、溢洪道、水面）：
 *   水面：Overture（OSM）水庫範圍（石門水庫、後池、翡翠水庫），高度＝高程資料在水庫中央的中位數（見 tools/d03_outer/reservoirs.py）；地形在水面內壓到水面下 8 m（world/d03ResFlat.ts）。
 *   翡翠大壩：OSM 壩頂線（約 505 m 真實長，和公開資料 510 m 相符），雙曲拱壩：上游面直立、下游面往下加厚【提案：頂厚 7 m、每往下 1 m 加 0.22 m（遊戲）】；OSM 的「副壩」沿線地面比壩頂低 240 m（遊戲），不像副壩、位置不確定，沒做。
 *   石門大壩：土石壩，壩頂線取 OSM 壩體範圍的南緣（和水面相接的一側）、兩端各延伸 250 m；壩體直接墊在地形裡（world/d03ResFlat.ts shapeFillDams），這裡只畫壩頂道路（寬 24 m）。
 *   壩頂比水面高：翡翠 4 m、石門 14 m（遊戲；真實 2 m、7 m）。溢洪道還沒做。
 */
const N_UP = new THREE.Vector3(0, 1, 0);
/** 46.22：湖底高度貼圖（石門細部區，16 m 一格，半浮點）：水面著色器拿來算水深（淺水偏黃褐、岸邊一圈亮帶） */
function bedTexture(): { tex: THREE.DataTexture; x0: number; z0: number; sx: number; sz: number } | null {
  if (!SHIMEN.ready) return null;
  const G = 16, W = Math.round((SH_X1 - SH_X0) / G), H = Math.round((SH_Z1 - SH_Z0) / G), a = new Uint16Array(W * H);
  const { nx, h } = SHIMEN;      // 直接讀格點（湖都在漸變區裡面）
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) a[j * W + i] = THREE.DataUtils.toHalfFloat(visualHeight(h[(j * 2 + 1) * nx + i * 2 + 1]));
  const tex = new THREE.DataTexture(a, W, H, THREE.RedFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  return { tex, x0: SH_X0, z0: SH_Z0, sx: SH_X1 - SH_X0, sz: SH_Z1 - SH_Z0 };
}
/** 46.50：目前海面的海水色（WorldView.applyWaterWeather 每次天氣更新時複製 Water 的 waterColor）：河口往海漸變的目標色 */
export const U_SEA_COL = { value: new THREE.Color(0.012, 0.09, 0.2) };
/** 46.50：河水色＝受光量 × RIV_BODY ＋ 天空反射 × RIV_RFL。海面畫的大河（淡水河、基隆河…）用 U_RIV_COL（WorldView 每幀依環境光算） */
export const RIV_BODY_V = [0.030, 0.042, 0.024];
export const U_RIV_COL = { value: new THREE.Color(0.03, 0.042, 0.024) };
const RIV_GLSL = `#define RIV_BODY vec3(${RIV_BODY_V.join(', ')})\n#define RIV_RFL vec3(0.45, 0.52, 0.48)\n`;
function lakeMaterial(prep: (m: THREE.MeshStandardMaterial) => void) {
  const m = new THREE.MeshStandardMaterial({ color: 0x18332d, roughness: 0.3, metalness: 0.0, envMapIntensity: 0.3 });      // 46.18b（ROG：白天水面像雪地）：反射壓低
  const uT = { value: 0 };
  const bed = bedTexture();
  const uBed = { value: bed ? bed.tex : null }, uBedOn = { value: bed ? 1 : 0 }, uBedBox = { value: new THREE.Vector4(bed?.x0 ?? 0, bed?.z0 ?? 0, bed?.sx ?? 1, bed?.sz ?? 1) };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uLT = uT; sh.uniforms.uD3Lamp = U_D3LAMP; sh.uniforms.tBed = uBed; sh.uniforms.uBedOn = uBedOn; sh.uniforms.uBedBox = uBedBox; sh.uniforms.uSeaC = U_SEA_COL; riverTintUniforms(sh.uniforms); burnUniforms(sh.uniforms);      // 46.xx：核爆焦痕（水面版，world/treeBurn.ts BURN_WATER_GLSL）
    sh.vertexShader = 'attribute float aSea; varying float vSea; varying vec3 vLW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vLW = (modelMatrix * vec4(transformed, 1.0)).xyz; vSea = aSea;');
    sh.fragmentShader = 'uniform float uLT; uniform float uD3Lamp; uniform sampler2D tBed; uniform float uBedOn; uniform vec4 uBedBox; uniform vec3 uSeaC; varying float vSea; varying vec3 vLW;\n' + RIV_GLSL + RIVER_TINT_GLSL + BURN_GROUND_GLSL + BURN_WATER_GLSL +
      'float lNz(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f); float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5), b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5), c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5), d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5); return mix(mix(a, b, u.x), mix(c, d, u.x), u.y); }\n' +
      'vec2 lGrad(vec2 p) { float e = 0.15; return vec2(lNz(p + vec2(e, 0.0)) - lNz(p - vec2(e, 0.0)), lNz(p + vec2(0.0, e)) - lNz(p - vec2(0.0, e))) / (2.0 * e); }\n' +
      sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      // 46.22（導演：湖面要有質感）：三層會流動的雜訊漣漪（9／23／70 m），再用一層很大的雜訊分出「有風的暗紋區」和「平靜的亮面區」；
      //   像素大於漣漪時淡掉（遠處不閃）
      float lDep = 60.0;
      if (uBedOn > 0.5) { vec2 bu = (vLW.xz - uBedBox.xy) / uBedBox.zw; if (bu.x > 0.0 && bu.y > 0.0 && bu.x < 1.0 && bu.y < 1.0) lDep = vLW.y - texture2D(tBed, bu).r; }
      { float px = length(fwidth(vLW.xz)); vec2 p = vLW.xz; vec2 wd = vec2(0.8, 0.6) * uLT;
        float gust = smoothstep(0.35, 0.75, lNz(p / 520.0 + wd * 0.004));
        vec2 g = lGrad(p / 9.0 + wd * 0.11) * (1.0 - smoothstep(0.8, 3.0, px)) * 0.5
               + lGrad(p / 23.0 - wd * 0.05) * (1.0 - smoothstep(2.0, 8.0, px)) * 0.7
               + lGrad(p / 70.0 + wd * 0.02) * (1.0 - smoothstep(6.0, 24.0, px)) * 0.8;
        float amp = mix(0.006, 0.022, gust) * (0.4 + 0.6 * smoothstep(0.0, 6.0, lDep));      // 淺水處較平
        vec3 wn = normalize(vec3(-g.x * amp, 1.0, -g.y * amp));
        normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz); }`).replace('#include <opaque_fragment>', `
      // 46.18b（ROG：遠處水面一片白、像雪地）：反射＋漫射的亮度上限；46.22：太陽的直接反光另外加（陽光下才有閃光），淺水透出湖底的黃褐色、岸邊一圈淺色
      // 46.50（導演：河保留河水色，不要灰；河口往海漸變成海的藍）：原本反射的天空（灰白）壓到亮度上限後整片偏灰；
      //   改成水體本身的深色、略濁的綠＋較弱的天空反射；aSea（離海沿水面 1200 m 內，tools/d03_water/mouth_blend.py）往海水色漸變
      { float irr = dot(totalDiffuse, vec3(0.299, 0.587, 0.114)) / max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 1e-4);
        vec3 rfl = reflectedLight.indirectSpecular;
        float L = dot(rfl, vec3(0.299, 0.587, 0.114));
        rfl *= min(1.0, 0.09 / max(L, 1e-4));
        vec3 base = irr * RIV_BODY + rfl * RIV_RFL;
        float sea = vSea; { float rt = riverTint(vLW.xz); if (rt >= 0.0) sea = 1.0 - rt; }      // 本體：讀河水色比例貼圖（和海面畫的大河同一張）；外圈：頂點的 aSea
        base = mix(base, uSeaC + rfl * 0.35, sea);
        float sh = 1.0 - smoothstep(0.6, 10.0, lDep);
        base = mix(base, irr * vec3(0.105, 0.098, 0.066), sh * 0.75);
        base += irr * vec3(0.09, 0.088, 0.08) * (1.0 - smoothstep(0.0, 0.9, lDep)) * 0.6;
        base = treeBurnWater(base, vLW.xz, 1.0);
        outgoingLight = base * (1.0 - 0.55 * uD3Lamp) + reflectedLight.directSpecular * 0.55; }      // 46.18d（ROG：夜間遠處湖面比夜空還亮）
      #include <opaque_fragment>`);
  };
  prep(m);
  return { m, uT };
}
/** 壩體幾何：沿壩頂線每 6 m 一個斷面（上游頂、上游底、下游頂、下游底），頂面＋兩個面 */
function damGeometry(D: D03Dam): THREE.BufferGeometry | null {
  const P: THREE.Vector2[] = [];
  for (let k = 0; k < D.pts.length; k += 2) P.push(new THREE.Vector2(D.pts[k], D.pts[k + 1]));
  // 石門：兩端沿線延伸到地面高過壩頂（最多 500 m）
  if (D.ext) {
    const ext = (a: THREE.Vector2, b: THREE.Vector2) => { const d = a.clone().sub(b).normalize(); const out: THREE.Vector2[] = []; for (let s = 8; s <= 500; s += 8) { const q = a.clone().addScaledVector(d, s); out.push(q); if (groundHeight(q.x, q.y) > D.crest + 2) break; } return out; };
    const head = ext(P[0], P[1]).reverse(), tail = ext(P[P.length - 1], P[P.length - 2]);
    P.unshift(...head); P.push(...tail);
  }
  // 重新取樣（每 6 m）
  const S: THREE.Vector2[] = [P[0].clone()];
  for (let k = 1; k < P.length; k++) { const a = P[k - 1], b = P[k], L = a.distanceTo(b), n = Math.max(1, Math.ceil(L / 6)); for (let j = 1; j <= n; j++) S.push(a.clone().lerp(b, j / n)); }
  if (S.length < 2) return null;
  // 下游方向：離水面較遠的那一側
  const R = D03_RES[D.res], mid = S[S.length >> 1], tg = S[Math.min(S.length - 1, (S.length >> 1) + 1)].clone().sub(S[(S.length >> 1) - 1]).normalize();
  const nrm = new THREE.Vector2(tg.y, -tg.x);
  const dmin = (q: THREE.Vector2) => { let b = Infinity; for (let k = 0; k < R.p.length; k += 2) b = Math.min(b, Math.hypot(R.p[k] - q.x, R.p[k + 1] - q.y)); return b; };
  const sgn = dmin(mid.clone().addScaledVector(nrm, 60)) > dmin(mid.clone().addScaledVector(nrm, -60)) ? 1 : -1;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const C_TOP = [0.42, 0.42, 0.42], C_CON = [0.74, 0.73, 0.69], C_FILL_DN = [0.42, 0.5, 0.33], C_FILL_UP = [0.6, 0.58, 0.53];
  const crest = D.crest, fill = D.kind === 'fill';
  const TOPW = fill ? 20 : 8;
  // 每個斷面 6 點：上游底、上游頂、頂面上游、頂面下游、下游頂、下游底
  const sec: number[][][] = [];
  // 46.27b（ROG：翡翠壩兩翼的下游面底緣一根根白色尖角）：拱壩下游面改成同一個底高（全線最低的地面），面是連續的，和山坡的交線交給地形去蓋
  let gMin = Infinity;
  if (D.kind === 'arch') for (const p of S) gMin = Math.min(gMin, groundHeight(p.x, p.y));
  for (let i = 0; i < S.length; i++) {
    const a = S[Math.max(0, i - 1)], b = S[Math.min(S.length - 1, i + 1)], t = b.clone().sub(a).normalize(), n = new THREE.Vector2(t.y, -t.x).multiplyScalar(sgn);
    const p = S[i], g = groundHeight(p.x, p.y), h = Math.max(0, crest - g);
    const up = fill ? Math.min(h, crest - (R.level - 30)) * 2.5 : 0;      // 土石壩上游坡（水面下 30 m 以下不畫）
    const hA = D.kind === 'arch' ? Math.max(0, crest - gMin) : h;
    const dn = fill ? h * 2 : D.kind === 'arch' ? 0.22 * hA : 0.75 * h;
    const P0 = p.clone().addScaledVector(n, -up - (fill ? TOPW / 2 : 0)), P1 = p.clone().addScaledVector(n, fill ? -TOPW / 2 : 0), P2 = p.clone().addScaledVector(n, fill ? TOPW / 2 : TOPW);
    const P3 = P2.clone().addScaledVector(n, dn);
    const gu = fill ? Math.min(groundHeight(P0.x, P0.y), R.level - 30) : g;
    const gd = groundHeight(P3.x, P3.y);
    sec.push([[P0.x, gu - 3, P0.y], [P1.x, crest, P1.y], [P1.x, crest, P1.y], [P2.x, crest, P2.y], [P2.x, crest, P2.y], [P3.x, D.kind === 'arch' ? gMin - 3 : Math.min(gd, g) - 3, P3.y]]);
  }
  const cols = [fill ? C_FILL_UP : C_CON, fill ? C_FILL_UP : C_CON, C_TOP, C_TOP, fill ? C_FILL_DN : C_CON, fill ? C_FILL_DN : C_CON];
  for (let i = 0; i < sec.length; i++) for (let v = 0; v < 6; v++) { pos.push(...sec[i][v]); col.push(...cols[v]); }
  for (let i = 0; i + 1 < sec.length; i++) for (const [a, b] of [[0, 1], [2, 3], [4, 5]]) {
    const p = i * 6, q = (i + 1) * 6;
    idx.push(p + a, q + a, p + b, p + b, q + a, q + b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.setIndex(idx);
  return D.kind === 'arch' ? geo : geo.toNonIndexed();      // 46.27b：拱壩保留索引 → 平滑法線（原本每 6 m 一條明暗直紋）
}

/**
 * 46.27：翡翠大壩壩頂溢洪道（航照：壩頂中段往湖面凸出的閘墩）：沿壩頂線 z 59660～59965 一段，9 座閘墩（8 孔閘門）。
 *   閘墩：沿壩頂 4 m 寬、往上游伸 16 m，壩頂下 12 m 到壩頂上 7 m；閘門：閘墩之間往上游傾斜的弧形門（簡化成斜板）；閘墩頂上一條 6 m 寬的吊門機橋。【尺寸提案，依航照比例】
 */
function feitsuiSpillway(D: D03Dam): THREE.BufferGeometry | null {
  const P: THREE.Vector2[] = [];
  for (let k = 0; k < D.pts.length; k += 2) P.push(new THREE.Vector2(D.pts[k], D.pts[k + 1]));
  const S: THREE.Vector2[] = [P[0].clone()], acc: number[] = [0];
  for (let k = 1; k < P.length; k++) { const a = P[k - 1], b = P[k], L = a.distanceTo(b), n = Math.max(1, Math.ceil(L / 2)); for (let j = 1; j <= n; j++) { const q = a.clone().lerp(b, j / n); acc.push(acc[acc.length - 1] + q.distanceTo(S[S.length - 1])); S.push(q); } }
  const inZ = S.map((p) => p.y > 59660 && p.y < 59965), i0 = inZ.indexOf(true), i1 = inZ.lastIndexOf(true);
  if (i0 < 0) return null;
  const R = D03_RES[D.res], mid = S[S.length >> 1], tg = S[Math.min(S.length - 1, (S.length >> 1) + 1)].clone().sub(S[(S.length >> 1) - 1]).normalize();
  const nrm = new THREE.Vector2(tg.y, -tg.x);
  const dmin = (q: THREE.Vector2) => { let b = Infinity; for (let k = 0; k < R.p.length; k += 2) b = Math.min(b, Math.hypot(R.p[k] - q.x, R.p[k + 1] - q.y)); return b; };
  const up = dmin(mid.clone().addScaledVector(nrm, 60)) > dmin(mid.clone().addScaledVector(nrm, -60)) ? -1 : 1;      // 上游＝離水面近的一側
  const at = (s: number) => { let k = i0; while (k < i1 && acc[k + 1] < s) k++; const t = (s - acc[k]) / Math.max(1e-6, acc[k + 1] - acc[k]); return { p: S[k].clone().lerp(S[Math.min(S.length - 1, k + 1)], Math.min(1, Math.max(0, t))), t: S[Math.min(S.length - 1, k + 1)].clone().sub(S[Math.max(0, k - 1)]).normalize() }; };
  const pos: number[] = [], col: number[] = [];
  const C = [0.70, 0.69, 0.66], CG = [0.36, 0.42, 0.40], CB = [0.55, 0.55, 0.53];
  const quad = (a: number[], b: number[], c: number[], d: number[], cc: number[]) => { pos.push(...a, ...b, ...c, ...a, ...c, ...d); for (let k = 0; k < 6; k++) col.push(...cc); };
  const boxAt = (p: THREE.Vector2, t: THREE.Vector2, n: THREE.Vector2, w: number, l0: number, l1: number, y0: number, y1: number, cc: number[]) => {
    const pt = (u: number, v: number, y: number) => [p.x + t.x * u + n.x * v, y, p.y + t.y * u + n.y * v];
    const c = [pt(-w, l0, y0), pt(w, l0, y0), pt(w, l1, y0), pt(-w, l1, y0), pt(-w, l0, y1), pt(w, l0, y1), pt(w, l1, y1), pt(-w, l1, y1)];
    quad(c[4], c[5], c[6], c[7], cc); quad(c[0], c[1], c[5], c[4], cc); quad(c[1], c[2], c[6], c[5], cc); quad(c[2], c[3], c[7], c[6], cc); quad(c[3], c[0], c[4], c[7], cc);
  };
  const s0 = acc[i0] + 6, s1 = acc[i1] - 6, N = 9, cr = D.crest;
  const pts = Array.from({ length: N }, (_, k) => at(s0 + (s1 - s0) * k / (N - 1)));
  for (const { p, t } of pts) { const n = new THREE.Vector2(t.y, -t.x).multiplyScalar(up); boxAt(p, t, n, 2, -2, 16, cr - 12, cr + 7, C); }
  for (let k = 0; k + 1 < N; k++) {      // 閘門：兩閘墩之間，上緣在壩頂、下緣往上游 9 m、低 8 m
    const a = pts[k], b = pts[k + 1], na = new THREE.Vector2(a.t.y, -a.t.x).multiplyScalar(up), nb = new THREE.Vector2(b.t.y, -b.t.x).multiplyScalar(up);
    const pa = a.p.clone().addScaledVector(a.t, 2), pb = b.p.clone().addScaledVector(b.t, -2);
    quad([pa.x + na.x * 1, cr + 0.5, pa.y + na.y * 1], [pb.x + nb.x * 1, cr + 0.5, pb.y + nb.y * 1], [pb.x + nb.x * 9, cr - 8, pb.y + nb.y * 9], [pa.x + na.x * 9, cr - 8, pa.y + na.y * 9], CG);
    // 吊門機橋（閘墩頂）
    quad([a.p.x + na.x * 3, cr + 7, a.p.y + na.y * 3], [b.p.x + nb.x * 3, cr + 7, b.p.y + nb.y * 3], [b.p.x + nb.x * 9, cr + 7, b.p.y + nb.y * 9], [a.p.x + na.x * 9, cr + 7, a.p.y + na.y * 9], CB);
    quad([a.p.x + na.x * 3, cr + 5.5, a.p.y + na.y * 3], [b.p.x + nb.x * 3, cr + 5.5, b.p.y + nb.y * 3], [b.p.x + nb.x * 3, cr + 7, b.p.y + nb.y * 3], [a.p.x + na.x * 3, cr + 7, a.p.y + na.y * 3], CB);
    quad([a.p.x + na.x * 9, cr + 7, a.p.y + na.y * 9], [b.p.x + nb.x * 9, cr + 7, b.p.y + nb.y * 9], [b.p.x + nb.x * 9, cr + 5.5, b.p.y + nb.y * 9], [a.p.x + na.x * 9, cr + 5.5, a.p.y + na.y * 9], CB);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

export class Reservoirs03 {
  readonly group = new THREE.Group();
  private uT: { value: number };
  /** 46.27：水面材質（翡翠細部區的河道水面共用） */
  lakeMat!: THREE.MeshStandardMaterial;
  constructor(prep: (m: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial) => void) {
    const { m, uT } = lakeMaterial(prep); this.uT = uT; this.lakeMat = m;
    for (const R of D03_RES) {
      const ring = (P: number[]) => { const o: THREE.Vector2[] = []; for (let k = 0; k < P.length; k += 2) o.push(new THREE.Vector2(P[k], P[k + 1])); return o; };
      let outer = ring(R.p); if (THREE.ShapeUtils.isClockWise(outer)) outer = outer.reverse();
      const holes = R.holes.map((h) => { const r = ring(h); return THREE.ShapeUtils.isClockWise(r) ? r : r.reverse(); });
      const tris = THREE.ShapeUtils.triangulateShape(outer, holes);
      const all = [...outer, ...holes.flat()];
      const pos = new Float32Array(all.length * 3), nor = new Float32Array(all.length * 3);
      all.forEach((v, k) => { pos[k * 3] = v.x; pos[k * 3 + 1] = R.level; pos[k * 3 + 2] = v.y; nor[k * 3 + 1] = 1; });
      // 46.18d（ROG：低空時鏡頭附近的湖面整片不見、看到底下的海面）：耳切出來的三角形一邊長達數公里，貼近時裁切精度不夠（海面當初也是這樣切小格）：
      //   最長邊對半切，直到每邊 ≤ 250 m
      const P: number[] = [];
      const tri = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => {
        const ab = Math.hypot(bx - ax, bz - az), bc = Math.hypot(cx - bx, cz - bz), ca = Math.hypot(ax - cx, az - cz), m = Math.max(ab, bc, ca);
        if (m <= 250) { const cr = (bx - ax) * (cz - az) - (bz - az) * (cx - ax); if (cr > 0) P.push(ax, R.level, az, cx, R.level, cz, bx, R.level, bz); else P.push(ax, R.level, az, bx, R.level, bz, cx, R.level, cz); return; }
        if (m === ab) { const mx = (ax + bx) / 2, mz = (az + bz) / 2; tri(ax, az, mx, mz, cx, cz); tri(mx, mz, bx, bz, cx, cz); }
        else if (m === bc) { const mx = (bx + cx) / 2, mz = (bz + cz) / 2; tri(ax, az, bx, bz, mx, mz); tri(ax, az, mx, mz, cx, cz); }
        else { const mx = (cx + ax) / 2, mz = (cz + az) / 2; tri(ax, az, bx, bz, mx, mz); tri(mx, mz, bx, bz, cx, cz); }
      };
      for (const [a, b, c] of tris) tri(all[a].x, all[a].y, all[b].x, all[b].y, all[c].x, all[c].y);
      void pos; void nor;
      const g = new THREE.BufferGeometry();
      const nn = new Float32Array(P.length); for (let k = 1; k < nn.length; k += 3) nn[k] = 1;
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, m); mesh.name = 'reservoir_' + R.name; mesh.layers.enable(2);
      if (R === D03_RES[0]) mesh.onBeforeRender = () => { this.uT.value = performance.now() / 1000; };
      this.group.add(mesh);
    }
    void N_UP;
    const dm = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); prep(dm);
    const geos: THREE.BufferGeometry[] = [];
    // 石門：壩頂道路（地形已墊成壩體）
    for (const D of D03_DAMS) if (D.kind === 'fill' && D.name !== 'shimen') {      // 46.22：石門壩頂改由 Shimen03 畫
      const P = fillDamLine(D), pos: number[] = [];
      for (let k = 0; k + 3 < P.length; k += 2) {
        const ax = P[k], az = P[k + 1], bx = P[k + 2], bz = P[k + 3], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 8)), ux = (bx - ax) / L, uz = (bz - az) / L;
        for (let j = 0; j < n; j++) {
          const x0 = ax + (bx - ax) * j / n, z0 = az + (bz - az) * j / n, x1 = ax + (bx - ax) * (j + 1) / n, z1 = az + (bz - az) * (j + 1) / n;
          const g0 = groundHeight(x0, z0), g1 = groundHeight(x1, z1);
          if (Math.max(g0, g1) > D.crest + 1.5) continue;      // 兩端進山：路面在地面下，不畫
          const y0 = Math.max(g0, D.crest) + 0.4, y1 = Math.max(g1, D.crest) + 0.4, w = 12;
          pos.push(x0 + uz * w, y0, z0 - ux * w, x1 + uz * w, y1, z1 - ux * w, x0 - uz * w, y0, z0 + ux * w,
            x0 - uz * w, y0, z0 + ux * w, x1 + uz * w, y1, z1 - ux * w, x1 - uz * w, y1, z1 + ux * w);
        }
      }
      if (!pos.length) continue;
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
      const rm = new THREE.MeshLambertMaterial({ color: 0x55575a, side: THREE.DoubleSide }); rm.onBeforeCompile = (sh) => { burnGroundPatch(sh); }; prep(rm);      // 46.xx：壩頂道路也套核爆焦土
      const mesh = new THREE.Mesh(g, rm); mesh.name = 'damRoad_' + D.name; this.group.add(mesh);
    }
    for (const D of D03_DAMS) { if (D.kind === 'fill') continue; const g = damGeometry(D); if (!g) continue; g.computeVertexNormals(); geos.push(g); const mesh = new THREE.Mesh(g, dm); mesh.name = 'dam_' + D.name; this.group.add(mesh); }
    { const D = D03_DAMS.find((d) => d.name === 'feitsui'); const g = D ? feitsuiSpillway(D) : null; if (g) { g.computeVertexNormals(); geos.push(g); const mesh = new THREE.Mesh(g, dm); mesh.name = 'feitsuiSpillway'; this.group.add(mesh); } }
    this.group.updateMatrixWorld(true);
    for (const g of geos) {
      const col = new MeshCollider([{ g }], 4);
      structAdd(col.bb[0], col.bb[1], col.bb[2], col.bb[3], col.maxY);
      EXTRA_TOP.push((x, z, y) => (x < col.bb[0] || x >= col.bb[2] || z < col.bb[1] || z >= col.bb[3]) ? 0 : Math.max(0, col.at(x, z, y ?? Infinity)));
    }
  }
  dispose() { EXTRA_TOP.length = 0; }
}
