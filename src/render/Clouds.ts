import { BLAST_LIGHT, BLAST_LIGHT_GLSL } from './BlastLight';
import * as THREE from 'three';
import { mulberry32, clamp } from '../core/math';
import { CURV_GLSL } from '../core/three-setup';

/**
 * 雲：放在世界座標裡的立體雲團，不是貼在鏡頭上的效果。
 *
 *   - 積雲團：每一團是一個橢球體積，裡面放數顆「球形替身」的告示牌。告示牌只面向鏡頭，但上方永遠對齊世界的上方，
 *     所以鏡頭滾轉時雲不會跟著轉。每顆雲球用假的球面法線計算向光面與背光面。
 *   - 雲海與雲底：平躺在世界水平面上的大片雲，紋理固定在世界座標上（不會隨視角漂移）。
 *     從上方看是被太陽照亮的雲海；從下方看是暗的雲底。
 *   - 卷雲：高空、拉長、平躺的薄雲。
 *
 * 每一團雲（含雲海的區塊）同時記錄成一個橢球體積：densityAt() 用它判斷鏡頭是不是在雲裡，
 * 只有真的鑽進雲團才會白茫茫，而不是到了某個高度就變白。
 * 所有雲合成一個實例化網格（一次繪製），並依與鏡頭的距離由遠到近排序，半透明疊色才正確。
 */
export interface CloudSpec {
  baseFt: number; topFt: number;   // 主要雲層的高度範圍
  clusters: number;                // 主要雲層的雲團數
  deck: number;                    // 雲層頂面的雲海片數
  baseDeck: number;                // 雲層底面的雲底片數（陰天、雨天：從下面看是一片灰）
  sparse: number;                  // 其他高度的零星雲團
  cirrus: number;                  // 高空卷雲
  lit: number; shadow: number;     // 向光面、背光面顏色
  silver: number;                  // 逆光時雲邊的亮邊強度
  alpha: number;
}

const FT = 0.3048;
const AREA = 75000;      // 雲分布的半邊長（公尺）；作戰區為 ±50 公里

/** 簡單的值雜訊（可平鋪） */
function valueNoise(size: number, cells: number, seed: number) {
  const r = mulberry32(seed), g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = r();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = (x / size) * cells, fy = (y / size) * cells, ix = Math.floor(fx), iy = Math.floor(fy);
    const tx = fx - ix, ty = fy - iy, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = g[(iy % cells) * cells + (ix % cells)], b = g[(iy % cells) * cells + ((ix + 1) % cells)];
    const c = g[((iy + 1) % cells) * cells + (ix % cells)], d = g[((iy + 1) % cells) * cells + ((ix + 1) % cells)];
    out[y * size + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  }
  return out;
}
function fbm(size: number, seed: number) {
  const out = new Float32Array(size * size);
  let amp = 0.5, tot = 0;
  for (let o = 0; o < 5; o++) { const n = valueNoise(size, 4 << o, seed + o * 17); for (let i = 0; i < out.length; i++) out[i] += n[i] * amp; tot += amp; amp *= 0.5; }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}
function texFrom(size: number, fill: (x: number, y: number, i: number) => number, repeat: boolean) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const i = y * size + x, v = Math.round(clamp(fill(x, y, i), 0, 1) * 255); data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 255; data[i * 4 + 3] = v; }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

interface Puff { x: number; y: number; z: number; sx: number; sy: number; b: number; a: number; kind: number; rot: number }

export class CloudField {
  group = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private geo: THREE.InstancedBufferGeometry | null = null;
  private puffs: Puff[] = [];
  private order: number[] = [];
  private vols: number[] = [];       // 每 7 個數：中心 x,y,z、半徑倒數 x,y,z、濃度
  private sortAt = new THREE.Vector3(1e9, 0, 0);
  private sortT = 0;
  uniforms: any;
  layerBase = 0; layerTop = 0;
  /** 第 41.25 版：雲影用的覆蓋圖（從正上方看哪裡有雲），範圍是 ±shadowHalf 公尺 */
  shadowTex: THREE.DataTexture | null = null; readonly shadowHalf = AREA * 1.1;
  private bakeShadow() {
    const N = 384, half = this.shadowHalf, data = new Uint8Array(N * N), V = this.vols, cell = (2 * half) / N;
    for (let i = 0; i < V.length; i += 7) {
      if (V[i + 1] > this.layerTop + 1500) continue;                      // 高空卷雲太薄，不投影
      const rx = 1 / V[i + 3], rz = 1 / V[i + 5];
      const x0 = Math.max(0, Math.floor((V[i] - rx + half) / cell)), x1 = Math.min(N - 1, Math.ceil((V[i] + rx + half) / cell));
      const z0 = Math.max(0, Math.floor((V[i + 2] - rz + half) / cell)), z1 = Math.min(N - 1, Math.ceil((V[i + 2] + rz + half) / cell));
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        const dx = ((x + 0.5) * cell - half - V[i]) / rx, dz = ((z + 0.5) * cell - half - V[i + 2]) / rz, q = Math.sqrt(dx * dx + dz * dz);
        if (q >= 1) continue;
        const t = Math.min(1, (1 - q) / 0.5), v = Math.round(255 * V[i + 6] * t * t * (3 - 2 * t));
        if (v > data[z * N + x]) data[z * N + x] = v;
      }
    }
    if (this.shadowTex) this.shadowTex.dispose();
    const t = new THREE.DataTexture(data, N, N, THREE.RedFormat); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    this.shadowTex = t;
  }

  constructor(private low = false) {
    const N = 128, noise = fbm(N, 77);
    const blob = texFrom(N, (x, y, i) => {
      const dx = (x + 0.5) / N * 2 - 1, dy = (y + 0.5) / N * 2 - 1, r = Math.sqrt(dx * dx + dy * dy);
      const edge = r + (noise[i] - 0.5) * 0.55;                 // 雜訊讓輪廓不規則
      const t = clamp((1 - edge) / 0.6, 0, 1);
      return t * t * (3 - 2 * t);
    }, false);
    const M = 256, n2 = fbm(M, 311);
    const tile = texFrom(M, (_x, _y, i) => n2[i], true);
    this.uniforms = {
      uBlob: { value: blob }, uNoise: { value: tile },
      uLit: { value: new THREE.Color(1, 1, 1) }, uShadow: { value: new THREE.Color(0.6, 0.65, 0.72) },
      ...BLAST_LIGHT,
      uSunV: { value: new THREE.Vector3(0, 1, 0) }, uSunW: { value: new THREE.Vector3(0, 1, 0) }, uSilver: { value: 0.5 }, uMix: { value: 1 },
      uFogColor: { value: new THREE.Color() }, uFogNear: { value: 9000 }, uFogFar: { value: 78000 },
      // 第 41.56 版：核爆的雲洞（見 NukeFX）：x、z、半徑 R、雲環外緣 R2；強度、雲環濃度
      uNk: { value: new THREE.Vector4() }, uNkB: { value: new THREE.Vector4() }, uNk2: { value: new THREE.Vector4() }, uNkB2: { value: new THREE.Vector4() },
    };
  }

  /** 第 41.84 版：效能不足時的最後一步：雲球數量減半（回到 41.79 的數量） */
  half = false;
  private lastSpec: CloudSpec | null = null;
  setHalf(on: boolean) { if (this.half === on) return; this.half = on; if (this.lastSpec) this.build(this.lastSpec); }
  build(spec: CloudSpec) {
    this.lastSpec = spec;
    if (this.mesh) { this.group.remove(this.mesh); this.geo!.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh = null; }
    if (this.meshNear) { this.group.remove(this.meshNear); (this.meshNear.material as THREE.Material).dispose(); this.meshNear = null; }
    this.puffs = []; this.vols = [];
    const r = mulberry32(1234), P = this.puffs, V = this.vols, k = this.low ? 0.6 : 1;
    const base = spec.baseFt * FT, top = spec.topFt * FT, th = top - base;
    this.layerBase = base - Math.min(350, th * 0.34); this.layerTop = top;

    // 一團積雲：橢球體積 + 裡面的雲球；底部平、頂部圓，底部較暗
    const cluster = (cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, alpha: number, maxPuffs: number) => {
      V.push(cx, cy, cz, 1 / rx, 1 / ry, 1 / rz, 1);
      // 第 41.81 版：雲球數量改成原本的兩倍（使用者：立體雲不用減半，反而要兩倍）；大小同原本
      const n = clamp(Math.round((rx * rz) / 130000) + 8, 8, maxPuffs * 2);
      for (let q = 0; q < n; q++) {
        let ux = 0, uy = 0, uz = 0, d = 2;
        while (d > 1) { ux = r() * 2 - 1; uy = r() * 2 - 1; uz = r() * 2 - 1; d = ux * ux + uy * uy + uz * uz; }
        const underside = 0.69 + 0.27 * r();
        uy = Math.max(uy, -underside);
        const lv = (uy + underside) / (1 + underside);
        const s = (ry * 1.25 + Math.min(rx, rz) * 0.3) * (0.65 + r() * 0.45) * (1.12 - lv * 0.3);
        const pf = { x: cx + ux * rx * 0.75, y: cy + uy * ry * 0.7, z: cz + uz * rz * 0.75, sx: s * (1.15 + r() * 0.35), sy: s, b: 0.84 + lv * 0.16, a: alpha, kind: 0, rot: r() * 10 };
        if (!this.half || q % 2 === 0) P.push(pf);      // 第 41.84 版：減半時隔一顆丟掉（亂數照常抽，雲的位置不會整個重排）
      }
    };
    // 主要雲層
    const nC = Math.round(spec.clusters * k);
    const stormDeck = clamp((spec.baseDeck - 90) / 210, 0, 1);
    let towerCandidate = 0;
    for (let i = 0; i < nC; i++) {
      const rx = 900 + r() * 1900, rz = rx * (0.65 + r() * 0.7), ry = th * (0.2 + r() * 0.2);
      const x = (r() - 0.5) * 2 * AREA, z = (r() - 0.5) * 2 * AREA;
      const bottom = base - r() * Math.min(350, th * (0.22 + stormDeck * 0.12));
      const y = bottom + ry + r() * Math.max(0, th - 2 * ry);
      cluster(x, y, z, rx, ry, rz, spec.alpha, this.low ? 9 : 14);
      if (r() >= 0.018 + stormDeck * 0.078) continue;
      const azimuth = r() * Math.PI * 2, rise = th * (0.5 + r() * (1.4 + stormDeck));
      const drift = rise * (0.12 + r() * 0.31);
      const crown = rx * (0.26 + r() * (0.28 + stormDeck * 0.28));
      const startPuff = P.length, startVolume = V.length;
      cluster(x + Math.cos(azimuth) * drift * 0.45, y + rise * 0.43, z + Math.sin(azimuth) * drift * 0.45,
        crown, rise * 0.48, crown * (0.7 + r() * 0.45), spec.alpha, this.low ? 5 : 8);
      cluster(x + Math.cos(azimuth) * drift, y + rise * 0.83, z + Math.sin(azimuth) * drift,
        crown * (0.68 + stormDeck * 0.38), rise * (0.24 + r() * 0.16), crown * (0.66 + r() * 0.62), spec.alpha, this.low ? 5 : 8);
      if (++towerCandidate % 5 === 0) {
        // Give retained towers a surrounding cloud bank.
        for (let k = 1; k <= 3; k++) {
          const angle = azimuth + k * 2.1;
          cluster(x + Math.cos(angle) * rx * 0.81, y - ry * 0.27, z + Math.sin(angle) * rz * 0.81,
            rx * 0.59, ry * 0.72, rz * 0.64, spec.alpha * 0.82, this.low ? 5 : 7);
        }
      } else {
        const lowTop = y + Math.min(ry * 0.43, 190);
        for (let j = startPuff; j < P.length; j++) {
          const puff = P[j];
          puff.x = x + (puff.x - x) * 2.2;
          puff.z = z + (puff.z - z) * 2.2;
          puff.y = lowTop + (puff.y - y) * 0.10;
          puff.sx *= 1.32;
          puff.sy *= 0.43;
        }
        for (let j = startVolume; j < V.length; j += 7) {
          V[j] = x + (V[j] - x) * 2.2;
          V[j + 1] = lowTop + (V[j + 1] - y) * 0.10;
          V[j + 2] = z + (V[j + 2] - z) * 2.2;
          V[j + 3] /= 1.32; V[j + 4] /= 0.43; V[j + 5] /= 1.32;
        }
      }
    }
    // 其他高度的零星雲團（1,500～28,000 ft，避開主要雲層）
    for (let i = 0; i < Math.round(spec.sparse * k); i++) {
      let y = (1500 + r() * 26500) * FT;
      if (y > base - 300 && y < top + 300) y = r() < 0.5 ? base - 300 - r() * 900 : top + 300 + r() * 2500;
      if (y < 450) y = 450 + r() * 300;
      const rx = 350 + r() * 900;
      cluster((r() - 0.5) * 2 * AREA, y, (r() - 0.5) * 2 * AREA, rx, rx * (0.25 + r() * 0.15), rx * (0.7 + r() * 0.5), spec.alpha * 0.9, 6);
    }
    // 雲層頂面的雲海、底面的雲底：平躺的大片雲；紋理固定在世界座標
    const deck = (y: number, n: number, alpha: number, kind: number, underside = false) => {
      for (let i = 0; i < Math.round(n * k); i++) {
        const sc = 5000 + r() * 6000, x = (r() - 0.5) * 2 * AREA, z = (r() - 0.5) * 2 * AREA, yy = y + (r() - 0.5) * (underside ? 380 : 120);
        P.push({ x, y: yy, z, sx: sc * (1 + r() * 0.5), sy: sc, b: 1, a: alpha, kind, rot: r() * Math.PI * 2 });
        V.push(x, yy, z, 1 / (sc * 0.33), 1 / 140, 1 / (sc * 0.33), 0.85);
        if (underside && r() < 0.33) {
          const rx = sc * (0.08 + r() * 0.11);
          cluster(x + (r() - 0.5) * sc * 0.42, yy - (45 + r() * 245),
            z + (r() - 0.5) * sc * 0.42, rx, 90 + r() * 145, rx * (0.7 + r() * 0.55), alpha * 0.75, 5);
        }
      }
    };
    deck(top - th * 0.12, spec.deck, spec.alpha * 0.92, 1);
    deck(base + th * 0.12, spec.baseDeck, spec.alpha * 0.95, 1, true);
    for (let i = 0; i < spec.cirrus; i++) {     // 卷雲：不算體積（很薄，飛過去不會白）
      const sc = 4000 + r() * 7000;
      P.push({ x: (r() - 0.5) * 2 * AREA * 1.3, y: (26000 + r() * 6000) * FT, z: (r() - 0.5) * 2 * AREA * 1.3, sx: sc * 3, sy: sc * 0.4, b: 1, a: spec.alpha * 0.3, kind: 2, rot: r() * Math.PI * 2 });
    }

    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const n = P.length;
    g.setAttribute('aOffset', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aScale', new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aShade', new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aMisc', new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = n;
    this.geo = g;
    this.order = P.map((_, i) => i);
    this.uniforms.uLit.value.setHex(spec.lit); this.uniforms.uShadow.value.setHex(spec.shadow); this.uniforms.uSilver.value = spec.silver;

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
      vertexShader: `attribute vec3 aOffset; attribute vec2 aScale; attribute vec2 aShade; attribute vec2 aMisc;
        uniform vec3 uSunW; varying vec3 vWp;
        ${CURV_GLSL}
        varying vec2 vUv; varying vec2 vNUv; varying vec2 vShade; varying vec2 vR; varying vec2 vU; varying float vDist; varying float vKind; varying float vFlatLit; varying vec3 vView;
        void main(){
          vUv = uv; vShade = aShade; vKind = aMisc.x;
          vec4 mv;
          if (aMisc.x > 0.5) {
            // 平躺在世界水平面上（雲海、雲底、卷雲）
            float c = cos(aMisc.y), s = sin(aMisc.y);
            vec2 p = position.xy * aScale; p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
            vec3 wp = aOffset + vec3(p.x, 0.0, p.y);
            vNUv = wp.xz / 7000.0; vWp = wp;
            mv = viewMatrix * vec4(wp, 1.0);
            // 從上面看：被太陽照亮的雲海；從下面看：暗的雲底；卷雲很薄，兩面都亮
            vFlatLit = aMisc.x > 1.5 ? 0.9 : (cameraPosition.y > aOffset.y ? clamp(0.45 + uSunW.y * 0.7, 0.0, 1.0) : 0.08);
            vR = vec2(1.0, 0.0); vU = vec2(0.0, 1.0);
          } else {
            // 雲球：面向鏡頭，但上方對齊世界的上方（鏡頭滾轉時雲不會跟著轉）
            vec3 ofs = aOffset; vWp = ofs;
            mv = viewMatrix * vec4(ofs, 1.0);
            vec2 up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xy;
            float l = length(up);
            vec2 u = l > 0.02 ? up / l : vec2(0.0, 1.0);
            vec2 r = vec2(u.y, -u.x);
            float sx = mix(aScale.y, aScale.x, clamp(l * 2.0, 0.0, 1.0));      // 正上／正下方看時恢復成圓形
            mv.xy += r * position.x * sx + u * position.y * aScale.y;
            vWp = transpose(mat3(viewMatrix)) * (mv.xyz - viewMatrix[3].xyz);      // 第 41.57 版：每個像素的世界位置（大雲團的邊緣伸進洞裡也會被挖掉）
            vR = r; vU = u; vNUv = uv * 0.45 + vec2(aMisc.y, aMisc.y * 0.37); vFlatLit = 0.0;
          }
          mv = curveMV(mv);      // 第 41.75 版：體積雲模式（圓的地球）時跟著往下彎，和體積雲對齊
          vView = mv.xyz; vDist = length(mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: BLAST_LIGHT_GLSL + `uniform sampler2D uBlob; uniform sampler2D uNoise; uniform vec3 uLit; uniform vec3 uShadow; uniform vec3 uSunV; uniform float uSilver;
        uniform vec3 uFogColor; uniform float uFogNear; uniform float uFogFar; uniform vec4 uNk; uniform vec4 uNkB; uniform vec4 uNk2; uniform vec4 uNkB2; uniform float uMix; varying vec3 vWp;
        varying vec2 vUv; varying vec2 vNUv; varying vec2 vShade; varying vec2 vR; varying vec2 vU; varying float vDist; varying float vKind; varying float vFlatLit; varying vec3 vView;
        float blastOpacity(vec2 point, vec4 blast, vec4 effect) {
          if (effect.x <= 0.0) return 1.0;
          float r = length(point - blast.xy), radius = blast.z;
          float rim = clamp((r - radius) / max(blast.w - radius, 100.0), 0.0, 1.0);
          float ring = 1.0 + (0.6 + 1.6 * effect.y) * smoothstep(0.0, 0.15, rim) * (1.0 - smoothstep(0.3, 1.0, rim));
          float hole = smoothstep(radius * 0.88, radius * 1.07, r);
          float cleared = mix(1.0, hole, smoothstep(0.0, 600.0, radius)) * ring;
          return mix(1.0, cleared, effect.x);
        }
        void main(){
          float a = texture2D(uBlob, vUv).a;
          float nz = texture2D(uNoise, vNUv).a;
          vec2 q = vUv * 2.0 - 1.0;
          float r2 = min(dot(q, q), 1.0);
          vec3 n = normalize(vec3(vR * q.x + vU * q.y, sqrt(1.0 - r2) * 0.85));
          float lit;
          if (vKind > 0.5) {
            a *= smoothstep(0.32, 0.72, nz);                          // 雲海有縫隙，看得到下面
            lit = vFlatLit * (0.8 + 0.4 * nz);
          } else {
            a *= 0.7 + 0.6 * nz;
            lit = smoothstep(-0.5, 0.9, dot(n, uSunV)) * (0.85 + 0.3 * nz);
          }
          a = clamp(a, 0.0, 1.0) * vShade.y;
          a *= blastOpacity(vWp.xz, uNk, uNkB) * blastOpacity(vWp.xz, uNk2, uNkB2);
          if (a < 0.01) discard;
          // 第 41.59 版：核爆時雲分兩次畫：比爆心遠的雲先畫（在蕈狀雲後面），比爆心近的雲最後畫（蓋在蕈狀雲前面）
          #ifdef NK_NEAR
          if (uNkB.z <= 0.0 || length(vWp.xz - cameraPosition.xz) > uNkB.z) discard;
          #else
          if (uNkB.z > 0.0 && length(vWp.xz - cameraPosition.xz) <= uNkB.z) discard;
          #endif
          vec3 col = mix(uShadow, uLit, clamp(lit, 0.0, 1.0)) * vShade.x;
          // 逆光：太陽在雲的後面時，薄的邊緣透光發亮
          float fwd = pow(max(dot(normalize(vView), uSunV), 0.0), 3.0);
          float rim = (1.0 - a) * (1.0 - a);
          col += uLit * fwd * uSilver * (0.15 + rim * 0.85);
          float f = smoothstep(uFogNear, uFogFar, vDist);
          float nearFade = smoothstep(60.0, 520.0, vDist);              // 穿雲時淡出，不會整個畫面被一片貼圖蓋住
          col = mix(col, uFogColor, f);
          if (uBlastEnergy.x + uBlastEnergy.y > 0.001) {
            vec3 toBlast = uBlastPosition - vWp;
            float d2 = dot(toBlast, toBlast);
            vec3 lightView = mat3(viewMatrix) * toBlast * inversesqrt(max(1.0, d2));
            float front = smoothstep(-0.27, 0.88, dot(n, lightView));
            vec3 flash = blastRadiance() * blastFalloff(d2) * (0.05 + front * 1.3);
            col = pow(pow(max(col, vec3(0.0)), vec3(2.2)) + flash, vec3(1.0 / 2.2));
          }
          gl_FragColor = vec4(col, a * nearFade * (1.0 - f * 0.6) * uMix);      // uMix：疊在體積雲上時的濃度
        }`,
    });
    this.bakeShadow();
    // 第 41.75 版：疊在體積雲上畫時（特效圖層），用每個像素的世界位置和體積雲比深度：在體積雲後面的部分被體積雲擋住
    mat.userData.fxPos = 'vWp'; mat.userData.fxDepth = true; mat.userData.fxRasterDepth = true;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 3;
    this.group.add(this.mesh);
    const matN = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: mat.vertexShader, fragmentShader: mat.fragmentShader, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, defines: { NK_NEAR: 1 } });
    matN.userData.fxPos = 'vWp'; matN.userData.fxDepth = true; matN.userData.fxRasterDepth = true;
    this.meshNear = new THREE.Mesh(g, matN);
    this.meshNear.frustumCulled = false; this.meshNear.renderOrder = 7; this.meshNear.visible = false;
    this.group.add(this.meshNear);
    this.sortAt.set(1e9, 0, 0);
  }

  /** 鏡頭位置的雲濃度（0 = 晴空，1 = 在雲團正中央） */
  densityAt(p: THREE.Vector3): number {
    const V = this.vols; let d = 0;
    for (let i = 0; i < V.length; i += 7) {
      const dx = (p.x - V[i]) * V[i + 3]; if (dx > 1 || dx < -1) continue;
      const dy = (p.y - V[i + 1]) * V[i + 4]; if (dy > 1 || dy < -1) continue;
      const dz = (p.z - V[i + 2]) * V[i + 5]; if (dz > 1 || dz < -1) continue;
      const q = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (q >= 1) continue;
      const t = clamp((1 - q) / 0.55, 0, 1);
      d = Math.max(d, V[i + 6] * t * t * (3 - 2 * t));
      if (d >= 1) break;
    }
    return d;
  }

  private _sv = new THREE.Vector3();
  /** 每幀：太陽在鏡頭座標的方向；鏡頭移動夠多或過了一段時間就重新排序 */
  /** 第 41.59 版：核爆時比爆心近的雲（水平距離小於 d）改到特效之後才畫；d = 0 關閉 */
  setNukeSplit(d: number) { this.uniforms.uNkB.value.z = d; if (this.meshNear) this.meshNear.visible = d > 0; }
  meshNear: THREE.Mesh | null = null;
  setNukeHole(h: { x: number; z: number; R: number; R2: number; s: number; boost: number } | null, h2: { x: number; z: number; R: number; R2: number; s: number; boost: number } | null = null) {
    const u = this.uniforms;
    if (!h) { u.uNkB.value.x = 0; u.uNkB.value.y = 0; } else { u.uNk.value.set(h.x, h.z, h.R, h.R2); u.uNkB.value.x = h.s; u.uNkB.value.y = h.boost; }
    if (!h2) { u.uNkB2.value.x = 0; u.uNkB2.value.y = 0; } else { u.uNk2.value.set(h2.x, h2.z, h2.R, h2.R2); u.uNkB2.value.x = h2.s; u.uNkB2.value.y = h2.boost; }
  }
  update(cam: THREE.Camera, sunDir: THREE.Vector3, dt: number) {
    if (!this.geo) return;
    cam.updateMatrixWorld();
    this.uniforms.uSunV.value.copy(sunDir).transformDirection(cam.matrixWorldInverse);
    this.uniforms.uSunW.value.copy(sunDir);
    this.sortT -= dt;
    const c = cam.position;
    if (this.sortT > 0 && this.sortAt.distanceToSquared(c) < 250 * 250) return;
    this.sortT = 0.4; this.sortAt.copy(c);
    const P = this.puffs, o = this.order, dist = new Float32Array(P.length);
    for (let i = 0; i < P.length; i++) { const p = P[i]; const dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z; dist[i] = dx * dx + dy * dy + dz * dz; }
    o.sort((a, b) => dist[b] - dist[a]);      // 由遠到近
    const g = this.geo;
    const off = g.getAttribute('aOffset') as THREE.InstancedBufferAttribute, sc = g.getAttribute('aScale') as THREE.InstancedBufferAttribute;
    const sh = g.getAttribute('aShade') as THREE.InstancedBufferAttribute, mi = g.getAttribute('aMisc') as THREE.InstancedBufferAttribute;
    const A = off.array as Float32Array, S = sc.array as Float32Array, H = sh.array as Float32Array, M = mi.array as Float32Array;
    for (let j = 0; j < o.length; j++) {
      const p = P[o[j]];
      A[j * 3] = p.x; A[j * 3 + 1] = p.y; A[j * 3 + 2] = p.z;
      S[j * 2] = p.sx; S[j * 2 + 1] = p.sy; H[j * 2] = p.b; H[j * 2 + 1] = p.a; M[j * 2] = p.kind; M[j * 2 + 1] = p.rot;
    }
    off.needsUpdate = sc.needsUpdate = sh.needsUpdate = mi.needsUpdate = true;
  }
  setDaylight(daylight: number) {
    const spec = this.lastSpec;
    if (!spec) return;
    const light = 0.24 + 0.76 * daylight;
    this.uniforms.uLit.value.setHex(spec.lit).multiplyScalar(light);
    this.uniforms.uShadow.value.setHex(spec.shadow).multiplyScalar(light);
    this.uniforms.uSilver.value = spec.silver * daylight;
  }
  setFog(color: THREE.Color, near: number, far: number) {
    this.uniforms.uFogColor.value.copy(color); this.uniforms.uFogNear.value = near; this.uniforms.uFogFar.value = far;
  }
}
