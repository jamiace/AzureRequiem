import * as THREE from 'three';
import { terrainHeight } from './terrain';

/**
 * 第 45.82 版（導演：爆炸也要能影響到樹木（也會消失、燃燒）；MPBM、核爆也要有相對的範圍與威力）：
 *   第三關的樹被爆炸波及。每一次爆炸記成一個「燒毀區」（中心、半徑、時間、種類），樹自己依離爆心的距離決定下場：
 *   - 爆心（半徑 × CORE，邊緣每棵 ±15% 亂數）：炸毀，一瞬間燒黑、縮小後消失。
 *   - 爆炸範圍內（半徑 × 1，±15%）：起火燃燒（火從樹底往上燒，樹冠發出火光、冒火焰與黑煙），燒完剩焦黑、稀疏的枯樹，留到這一局結束。
 *   - 外圈（半徑 × 1.25）：葉子烤焦變褐色，不起火。
 *   範圍和建築、單位用同一個半徑：一般爆炸 10 + 14 × 大小 m（飛彈約 24 m）、MPBM 600 ft（183 m）、核彈 15,000 ft（4,572 m）。
 *   核彈依衝擊波到達的時間（和單位受傷、建築倒塌同一個速度）一圈一圈往外燒。
 *   這裡只是狀態（純資料）；樹的畫法在 render/TreeField.ts，火焰與黑煙在 render/TreeFire.ts，地面焦痕在 WorldView（BURN_GROUND_GLSL）。
 *   數值都是【提案】。
 */
/** 45.97（使用者指定）：核彈的樹：燒光 1,600 m（核心）、焦黑最遠 5,800 m */
export const NUKE_TREE = { gone: 1600, scorch: 5800 };
export const BURN_CORE = { normal: 0.42, mpbm: 0.4, nuke: NUKE_TREE.gone / (NUKE_TREE.scorch / (1.25 * 1.15)) };      // 第 45.92 版：核彈 0.4 → 0.5（半徑改成傳 R ÷ 1.44 之後，炸毀約 0.3～0.4 R，和建築全倒的 0.4 R 接近）
/** 外圈烤焦的範圍（× 半徑）【提案】 */
export const BURN_SCORCH = 1.25;
/** 樹的下場：0 沒事、1 烤焦、2 燃燒、3 炸毀 */
export const TB = { None: 0, Scorch: 1, Burn: 2, Gone: 3 } as const;
/** 一棵樹沒受影響時的起火時間（著色器用：時間永遠到不了） */
export const TB_NEVER = 1e9;

export interface BurnZone { x: number; y: number; z: number; r: number; t0: number; kind: 'normal' | 'mpbm' | 'nuke'; core: number }
/** 核彈衝擊波的半徑（和 render/NukeFX.ts 的 nukeShockR 相同：1 秒 2.4 km、10 秒 12.6 km） */
export function shockR(t: number) { return t <= 0 ? 0 : 2400 * Math.pow(t, 0.72); }
/** 衝擊波到達距離 d 的時間（shockR 的反函數） */
export function shockT(d: number) { return d <= 0 ? 0 : Math.pow(d / 2400, 1 / 0.72); }
const fract = (v: number) => v - Math.floor(v);
/** 地面焦痕最多同時記幾個大範圍的燒毀區（MPBM、核彈；超過時最舊的焦痕不畫，樹本身不受影響） */
export const BURN_BIG_MAX = 12;

class TreeBurnState {
  zones: BurnZone[] = [];
  /** 新的一局 +1（TreeField 看到就把已建好的樹全部重建） */
  gen = 0;
  /** 這一局的時間（秒）：Sim 每一步更新；樹的著色器用它算燒到哪裡 */
  readonly uT = { value: 0 };
  /** 地面焦痕（大範圍的燒毀區）：xyzw = (x, z, 半徑, 開始時間)；kind：x = 1 核彈（依衝擊波往外擴張） */
  readonly uBigZ = { value: Array.from({ length: BURN_BIG_MAX }, () => new THREE.Vector4(0, 0, 0, TB_NEVER)) };
  readonly uBigK = { value: Array.from({ length: BURN_BIG_MAX }, () => new THREE.Vector4()) };
  private bigN = 0;
  /** 新的燒毀區（TreeField、TreeFire 收到後更新已經建好的樹） */
  listeners: ((z: BurnZone) => void)[] = [];
  reset() {
    this.zones.length = 0; this.gen++; this.uT.value = 0; this.bigN = 0;
    for (const v of this.uBigZ.value) v.set(0, 0, 0, TB_NEVER);
    for (const v of this.uBigK.value) v.set(0, 0, 0, 0);
  }
  update(dt: number) { this.uT.value += dt; }
  /** 爆炸：中心 (x, y, z)、半徑 r（公尺） */
  blast(x: number, y: number, z: number, r: number, kind: BurnZone['kind']) {
    if (!(r > 0)) return;
    const h = Math.max(0, y - terrainHeight(x, z));      // 離地多高：高空的爆炸碰不到樹（飛機在空中爆炸不記）
    // 45.97（使用者回報核爆中心沒倒）：核彈改看水平距離（空爆也照地面上的範圍燒），8 km 以上的高空爆炸才碰不到樹
    const flat = kind === 'nuke';
    if (flat ? h > 8000 : h > r * BURN_SCORCH * 1.15) return;
    const zn: BurnZone = { x, y, z, r, t0: this.uT.value, kind, core: BURN_CORE[kind] };
    this.zones.push(zn);
    const rg = flat ? r : Math.sqrt(Math.max(0, r * r - h * h));      // 地面上的焦痕半徑
    if (rg >= 100) {
      const i = this.bigN++ % BURN_BIG_MAX;
      this.uBigZ.value[i].set(x, z, rg, zn.t0); this.uBigK.value[i].set(kind === 'nuke' ? 1 : 0, y, 0, 0);
    }
    for (const f of this.listeners) f(zn);
  }
  /** 和平面範圍 [x0, z0, x1, z1] 有交集的燒毀區（建一塊樹時先篩一次） */
  near(x0: number, z0: number, x1: number, z1: number, out: BurnZone[]) {
    out.length = 0;
    for (const q of this.zones) {
      const R = q.r * BURN_SCORCH * 1.15;
      if (q.x + R < x0 || q.x - R > x1 || q.z + R < z0 || q.z - R > z1) continue;
      out.push(q);
    }
    return out;
  }
  /**
   * 一棵樹（位置 x, y, z；亂數 seed 0～1）被這些燒毀區影響的結果，寫進 out[o..o+3]：(起火時間, 下場, 燃燒秒數, 0)。
   *   已有的結果（out 原本的值）會合併：比較嚴重的下場優先；同一種下場取最早的時間。回傳有沒有改變
   */
  evalTree(x: number, y: number, z: number, seed: number, zones: BurnZone[], out: Float32Array, o: number): boolean {
    let t = out[o], k = out[o + 1], dur = out[o + 2];
    const k0 = k, t0 = t;
    for (const q of zones) {
      const dx = x - q.x, dz = z - q.z, dy = q.y < y ? y - q.y : q.y > y + 16 ? q.y - y - 16 : 0;      // 到樹幹（地面～16 m）的垂直距離
      const d2h = dx * dx + dz * dz, R = q.r * BURN_SCORCH * 1.15;
      if (d2h > R * R) continue;
      const d = q.kind === 'nuke' ? Math.sqrt(d2h) : Math.sqrt(d2h + dy * dy);      // 和單位一樣用立體距離：高空的爆炸碰不到樹
      const j = 0.85 + 0.3 * fract(seed * 13.37 + q.t0 * 0.17);      // 邊緣每棵不同，不是整齊的圓
      let nk: number = TB.None;
      if (d < q.r * q.core * j) nk = TB.Gone;
      else if (d < q.r * j) nk = TB.Burn;
      else if (d < q.r * BURN_SCORCH * j) nk = TB.Scorch;
      if (nk === TB.None) continue;
      const tt = q.t0 + (q.kind === 'nuke' ? shockT(d) : nk === TB.Burn ? 0.15 + 0.6 * fract(seed * 5.31) * Math.min(1, q.r / 60) : 0);      // 大爆炸的火從近到遠一棵一棵燒起來
      if (nk > k || (nk === k && tt < t)) {
        k = nk; t = tt;
        const s = fract(seed * 91.7);
        dur = q.kind === 'nuke' ? 25 + 45 * s : q.kind === 'mpbm' ? 15 + 20 * s : 10 + 12 * s;      // 燃燒時間（秒）【提案】
      }
    }
    if (k === k0 && t === t0) return false;
    out[o] = t; out[o + 1] = k; out[o + 2] = dur;
    return true;
  }
}
export const TREE_BURN = new TreeBurnState();

/**
 * 地面焦痕（第三關地形的片段著色器，WorldView 接在 color_fragment 之後）：MPBM、核彈這種大範圍的燒毀區，
 *   爆心一圈是灰黑的灰燼，往外是燒焦的褐黑色，外緣不規則；核彈的焦痕跟著衝擊波往外擴張。小爆炸只靠樹本身表現（地面已有彈坑焦痕）。
 */
export const BURN_GROUND_GLSL = `
uniform vec4 uTBz[${BURN_BIG_MAX}]; uniform vec4 uTBk[${BURN_BIG_MAX}]; uniform float uTBt;
float tbH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tbN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tbH(i), tbH(i + vec2(1.0, 0.0)), f.x), mix(tbH(i + vec2(0.0, 1.0)), tbH(i + vec2(1.0, 1.0)), f.x), f.y); }
vec3 treeBurnGround(vec3 col, vec2 p) {
  for (int i = 0; i < ${BURN_BIG_MAX}; i++) {
    vec4 z = uTBz[i]; float dt = uTBt - z.w;
    if (z.z <= 0.0 || dt < 0.0) continue;
    vec2 dv = p - z.xy; float d = length(dv), R = z.z;
    if (d > R * 1.4) continue;
    float front = uTBk[i].x > 0.5 ? 2400.0 * pow(max(dt, 1e-3), 0.72) : R * 3.0;
    float in0 = 1.0 - smoothstep(front - R * 0.04, front, d);      // 核彈：衝擊波掃過之後才燒焦
    if (in0 <= 0.0) continue;
    // 外緣不規則：低頻雜訊 + 依方位的放射狀條紋（雜訊的尺度跟著半徑，遠處不會閃）
    float fw = length(fwidth(p)) / (R * 0.06);
    float n = tbN(p / (R * 0.11)) * 0.65 + tbN(p / (R * 0.035) + 7.3) * 0.35 * (1.0 - smoothstep(0.4, 1.0, fw));
    float rays = tbN(vec2(atan(dv.y, dv.x) * 9.0, 0.5)) * 0.5;
    float e = d / R + (n - 0.5) * 0.3 - rays * 0.12;
    float k = (1.0 - smoothstep(0.85, 1.12, e)) * in0 * min(1.0, dt / 1.5);
    float core = 1.0 - smoothstep(0.32, 0.5, e);
    vec3 burnt = col * vec3(0.33, 0.29, 0.25);
    vec3 ash = vec3(0.045, 0.042, 0.04) * (0.75 + 0.5 * n);
    col = mix(col, mix(burnt, ash, core * 0.85), k * 0.92);
  }
  return col;
}
`;

/**
 * 46.xx（導演：核爆後學校操場、運動場仍然雪亮，要跟周圍一樣焦黑）：同一段地面焦痕接到所有「疊在地面上」的材質
 *   （運動場、機場、外圈與本體街道、外圈地形、細部區、遠景環、護岸、壩頂路、會議中心前廣場、高架橋與引道路面）。
 *   在各材質自己的 onBeforeCompile 最後呼叫（呼叫寫在各自的原始碼裡，雲影外殼用原始碼雜湊當識別字串，程式不會互相共用）。
 *   uniform 和本體地形共用同一組（uTBz／uTBk／uTBt），衝擊波掃過才燒焦的時間和地形一致；範圍不變（樹 1.6 km 燒光、5.8 km 焦黑那一套）。
 *   不加取樣器、不加 define（沒有新的著色器變體，原本的預熱網格照樣預熱到）。
 *   套在 normal_fragment_begin 之前：材質自己的顏色（map_fragment、color_fragment 的替換）都算完之後、光照之前，和地形套在 color_fragment 之後同一個位置。
 *   水面（河、湖、池）不用這個（不變成黑色地面）：改用 BURN_WATER_GLSL 的 treeBurnWater（壓暗、偏灰褐，保留反光），見下面。
 *   46.xx（導演 2026-12-13：高架橋、引道路面也要變黑）：cond 是 GLSL 的條件式（例如只有路面的部位），只有條件成立的像素才燒焦；
 *     不給就整個材質都套。橋墩、大梁等結構物照舊由雲影外殼的 nukeApply 燻黑。
 */
export function burnGroundPatch(sh: { uniforms: { [k: string]: THREE.IUniform }; vertexShader: string; fragmentShader: string }, cond?: string) {
  burnUniforms(sh.uniforms);
  if (!sh.vertexShader.includes('#include <project_vertex>') || !sh.fragmentShader.includes('#include <normal_fragment_begin>')) {
    console.warn('[burnGround] 著色器裡找不到接點，地面焦痕沒有接上');
    return;
  }
  sh.vertexShader = 'varying vec3 vTBW;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
  { vec4 tbP = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
    tbP = instanceMatrix * tbP;
    #endif
    vTBW = (modelMatrix * tbP).xyz; }`);
  sh.fragmentShader = 'varying vec3 vTBW;\n' + BURN_GROUND_GLSL + sh.fragmentShader.replace('#include <normal_fragment_begin>',
    (cond ? 'if (' + cond + ') ' : '') + 'diffuseColor.rgb = treeBurnGround(diffuseColor.rgb, vTBW.xz);\n#include <normal_fragment_begin>');
}

/** 焦痕的 uniform（和本體地形同一組物件：衝擊波時間軸一致） */
export function burnUniforms(u: { [k: string]: THREE.IUniform }) {
  u.uTBz = TREE_BURN.uBigZ; u.uTBk = TREE_BURN.uBigK; u.uTBt = TREE_BURN.uT;
}

/**
 * 46.xx（導演 2026-12-13：核爆時河、湖、水池也要變暗）：水面的焦痕。和地面同一個範圍、同一條衝擊波時間軸（用 treeBurnGround 算出「燒焦程度」），
 *   但不是變成黑色地面：水的顏色壓暗、降低彩度、偏灰褐（像浮著灰燼的濁水），太陽的直接反光照舊（保留水面反光的感覺）。
 *   w：這個像素算水的比例（內陸水面 1；海面著色器畫的大河用河水色比例 riverTint，海那一側是 0，所以海不變）。
 *   要先接 BURN_GROUND_GLSL（treeBurnGround 與 uniform）。不加取樣器、不加 define。
 *   壓暗到 0.42 倍、彩度留 30%、灰褐色調 (1.12, 0.98, 0.80) 都是【提案】。
 */
export const BURN_WATER_GLSL = `
vec3 treeBurnWater(vec3 col, vec2 p, float w) {
  if (w <= 0.0) return col;
  vec3 f = treeBurnGround(vec3(1.0), p);
  float k = clamp((1.0 - dot(f, vec3(0.299, 0.587, 0.114))) / 0.62, 0.0, 1.0) * clamp(w, 0.0, 1.0);
  if (k <= 0.0) return col;
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  vec3 murk = mix(col, vec3(l) * vec3(1.12, 0.98, 0.80), 0.7) * 0.42;
  return mix(col, murk, k);
}
`;
