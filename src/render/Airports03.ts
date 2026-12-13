import * as THREE from 'three';
import { D03_RUNWAYS, D03_TAXIWAYS, D03_APRONS } from '../world/d03Airports';
import { terrainHeightSigned, visualHeight } from '../world/terrain';
import { OUTER } from '../world/d03Outer';
import { d03GroundY } from './d03Ground';
import { U_D3LAMP } from './d03Tex';
import { perfRun } from '../world/perfLog';
import { burnGroundPatch } from '../world/treeBurn';

/**
 * 46.13（導演：機場要做出來——桃園、松山、新竹、軍機場；夜間要有燈）：第三關機場鋪面。
 *   資料：tools/d03_outer/airports.py（Overture base/infrastructure，OSM 跑道、滑行道、停機坪）。
 *   跑道：混凝土鋪面＋白色標線（跑道頭斑馬線、中心虛線、著陸區標記、瞄準點、邊線）；夜間白色邊燈 60 m、中心燈 30 m（綠色跑道頭燈、紅色跑道尾燈）。
 *   滑行道：瀝青＋黃色中心線，夜間綠色中心燈、藍色邊燈。停機坪：混凝土（淺色、有接縫）。
 *   高度：每個頂點取地面（本體與外圈都用 terrainHeightSigned）＋1 m，polygonOffset 壓在地面上。
 *   整個機場一次建好（資料量小：6 條跑道、356 段滑行道、30 塊停機坪）。
 */
const LIFT = 1.0, STEP = 16;
// 本體內用畫面上的地形（三角形精確），外圈用資料高度（外圈網格 72 m）
const gy = (x: number, z: number) => { const b = d03GroundY(x, z); return b !== null ? b : visualHeight(terrainHeightSigned(x, z)); };

export class Airports03 {
  group = new THREE.Group();
  private mat: THREE.MeshLambertMaterial;
  built = false;
  constructor(prep: (m: THREE.Material) => void) {
    this.group.name = 'airports03';
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uD3Lamp = U_D3LAMP;
      sh.vertexShader = 'attribute vec4 aA; varying vec4 vA; varying vec3 vAW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vA = aA; vAW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      // aA：x = 橫向 u（公尺，中心 0）、y = 沿線 v（公尺）、z = 半寬、w = 種類（0 跑道、1 滑行道、2 停機坪）＋ 10 × 全長（跑道）
      sh.fragmentShader = `uniform float uD3Lamp; varying vec4 vA; varying vec3 vAW;
        float aHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float aNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(aHash(i), aHash(i + vec2(1.0, 0.0)), f.x), mix(aHash(i + vec2(0.0, 1.0)), aHash(i + vec2(1.0, 1.0)), f.x), f.y); }
        float aBox(float u, float c, float w, float fw) { fw = max(fw, 1e-4); float d = u - c; return clamp((min(d + fw * 0.5, w * 0.5) - max(d - fw * 0.5, -w * 0.5)) / fw, 0.0, 1.0); }
        float aDash(float v, float on, float per, float fw) { fw = max(fw, 1e-4); return clamp((floor((v + fw * 0.5) / per) * on + min(mod(v + fw * 0.5, per), on) - floor((v - fw * 0.5) / per) * on - min(mod(v - fw * 0.5, per), on)) / fw, 0.0, 1.0); }
        float aSpot(vec2 d, float r, float fw) { return 1.0 - smoothstep(r, r + fw * 1.5, length(d)); }
        vec3 aLampE = vec3(0.0);
        ` + sh.fragmentShader.replace('#include <map_fragment>', `
          {
            float u = vA.x, v = vA.y, hw = vA.z, kind = mod(vA.w + 0.5, 10.0) - 0.5, len = floor((vA.w + 0.5) / 10.0);
            float fwU = fwidth(u), fwV = fwidth(v), px = max(fwU, fwV);
            float n1 = aNoise(vAW.xz * 0.15) * 0.5 + aNoise(vAW.xz * 0.02) * 0.5;
            vec3 c; float mark = 0.0; vec3 mc = vec3(0.86, 0.86, 0.84);
            if (kind < 0.5) {
              // 跑道（遊戲公尺＝真實 ×2）：混凝土＋輪胎痕（著陸區較黑）
              float vv = min(v, len - v);
              c = vec3(0.30, 0.30, 0.31) * (0.85 + 0.25 * n1);
              c *= 1.0 - 0.35 * (1.0 - smoothstep(300.0, 1400.0, vv)) * (1.0 - smoothstep(0.2, 0.5, abs(u) / hw)) * aNoise(vec2(u * 0.3, v * 0.02));
              mark = max(mark, aBox(abs(u), hw - 3.0, 1.8, fwU));                                        // 邊線
              mark = max(mark, aBox(u, 0.0, 1.8, fwU) * aDash(v, 60.0, 120.0, fwV) * step(160.0, vv));    // 中心虛線
              // 跑道頭斑馬線：兩側各 6 條（真實 1.8 m 寬、30 m 長）
              float bars = 0.0; for (int k = 0; k < 6; k++) { float o = 6.0 + float(k) * 7.0; bars = max(bars, aBox(abs(u), o, 3.6, fwU)); }
              mark = max(mark, bars * aBox(vv, 42.0, 60.0, fwV));
              // 瞄準點（真實 400 m 處、兩塊 60×9 m）
              mark = max(mark, aBox(abs(u), hw * 0.42, 18.0, fwU) * aBox(vv, 800.0, 120.0, fwV));
              // 著陸區標記（每 150 m 一對）
              float tz = step(vv, 1800.0) * step(300.0, vv) * (1.0 - aBox(vv, 800.0, 160.0, fwV));
              mark = max(mark, tz * aBox(abs(u), hw * 0.42, 6.0, fwU) * aBox(mod(vv, 300.0), 150.0, 44.0, fwV));
              mark *= 0.9;
              if (uD3Lamp > 0.0) {
                // 邊燈（白，60 m）、中心燈（白，30 m）、跑道頭綠燈
                float far = smoothstep(4.0, 14.0, px);
                float e1 = aSpot(vec2(abs(u) - (hw - 1.0), mod(v, 120.0) - 60.0), 1.2, px);
                float e2 = aSpot(vec2(u, mod(v, 60.0) - 30.0), 0.8, px) * 0.8;
                float g1 = aSpot(vec2(mod(u + 6.0, 12.0) - 6.0, min(v, len - v) - 2.0), 1.0, px) * step(abs(u), hw) * (1.0 - far);
                vec3 E = vec3(1.0, 0.92, 0.75) * (e1 + e2) + vec3(0.2, 1.0, 0.4) * g1 * 1.4;
                vec3 Ea = vec3(1.0, 0.92, 0.75) * 0.1 * (1.0 - smoothstep(0.0, 1.5, abs(abs(u) - (hw - 1.0)) / max(px, 1.0)));      // 遠處只剩兩條邊燈線（ROG：原本整條跑道泛白光，跑道頭糊成一塊）
                aLampE = mix(E, Ea, far) * 6.0 * uD3Lamp;
              }
            } else if (kind < 1.5) {
              c = vec3(0.20, 0.20, 0.21) * (0.85 + 0.25 * n1);
              mc = vec3(0.85, 0.66, 0.12);
              mark = aBox(u, 0.0, 0.9, fwU) * 0.95;
              mark = max(mark, aBox(abs(u), hw - 2.0, 0.9, fwU) * 0.7);
              if (uD3Lamp > 0.0) {
                float far = smoothstep(4.0, 14.0, px);
                float gc = aSpot(vec2(u, mod(v, 30.0) - 15.0), 0.7, px);
                float be = aSpot(vec2(abs(u) - (hw - 0.5), mod(v, 60.0) - 30.0), 0.8, px);
                vec3 E = vec3(0.2, 1.0, 0.45) * gc + vec3(0.25, 0.4, 1.0) * be;
                aLampE = mix(E, vec3(0.2, 0.7, 0.6) * 0.03, far) * 6.0 * uD3Lamp;
              }
            } else {
              // 停機坪：淺色混凝土、7.5 m 板塊接縫（遠處淡掉）
              c = vec3(0.42, 0.42, 0.41) * (0.88 + 0.2 * n1);
              vec2 sl = abs(fract(vAW.xz / 15.0) - 0.5) * 15.0;
              float seam = (1.0 - smoothstep(0.0, max(0.15, px), min(sl.x, sl.y))) * (1.0 - smoothstep(1.0, 3.0, px));
              c *= 1.0 - 0.25 * seam;
              if (uD3Lamp > 0.0) aLampE = vec3(1.0, 0.75, 0.45) * 0.06 * uD3Lamp;   // 機坪泛光照明
            }
            c = mix(c, mc, clamp(mark, 0.0, 1.0));
            diffuseColor.rgb *= c;
          }`).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += aLampE;');
      burnGroundPatch(sh);      // 46.xx：核爆焦土（world/treeBurn.ts）
    };
    mat.toneMapped = false; mat.side = THREE.DoubleSide;
    prep(mat);
    this.mat = mat;
    // 預熱：地底下一個小三角形（出擊前黑幕內就編譯好）
    const g0 = new THREE.BufferGeometry();
    g0.setAttribute('position', new THREE.Float32BufferAttribute([0, -5000, 0, 1, -5000, 0, 0, -5000, 1], 3));
    g0.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g0.setAttribute('aA', new THREE.Float32BufferAttribute(new Array(12).fill(0), 4));
    const warm = new THREE.Mesh(g0, mat); warm.frustumCulled = false; warm.name = 'airportWarm'; this.group.add(warm);
  }
  /** 外圈高度讀好之後一次建好（新竹基地在外圈） */
  update() {
    if (this.built || !OUTER.ready) return;
    this.built = true;
    perfRun('airports.build', () => this.build());
  }
  private build() {
    const mat = this.mat;

    const pos: number[] = [], A: number[] = [], idx: number[] = [];
    const vert = (x: number, z: number, y: number, u: number, v: number, hw: number, w: number) => { pos.push(x, y, z); A.push(u, v, hw, w); return pos.length / 3 - 1; };
    // 帶狀（跑道、滑行道）：沿折線每 STEP 一個斷面，斷面 5 點
    const strip = (P: number[], hw: number, kind: number, lift: number) => {
      const n = P.length / 2; const S = [0];
      for (let k = 1; k < n; k++) S.push(S[k - 1] + Math.hypot(P[k * 2] - P[k * 2 - 2], P[k * 2 + 1] - P[k * 2 - 1]));
      const len = S[n - 1]; if (len < 1) return;
      const w = kind + 10 * Math.round(len);
      let prev: number[] | null = null;
      for (let k = 0; k < n - 1; k++) {
        const ax = P[k * 2], az = P[k * 2 + 1], bx = P[k * 2 + 2], bz = P[k * 2 + 3], sl = S[k + 1] - S[k]; if (sl < 0.01) continue;
        const m = Math.max(1, Math.ceil(sl / STEP));
        for (let j = (k === 0 ? 0 : 1); j <= m; j++) {
          const t = j / m, x = ax + (bx - ax) * t, z = az + (bz - az) * t, s = S[k] + sl * t;
          let dx = bx - ax, dz = bz - az;
          if (j === m && k < n - 2) { dx = dx / sl + (P[k * 2 + 4] - bx) / Math.max(0.01, S[k + 2] - S[k + 1]); dz = dz / sl + (P[k * 2 + 5] - bz) / Math.max(0.01, S[k + 2] - S[k + 1]); }
          const dl = Math.hypot(dx, dz) || 1, nx = -dz / dl, nz = dx / dl;
          // 跑道兩端各多鋪 0：斷面 5 點，高度取斷面上的最高地面（鋪面是平的，不跟著地形細節起伏）
          const cs = [-1, -0.5, 0, 0.5, 1];
          let ymax = -1e9; for (const c of cs) ymax = Math.max(ymax, gy(x + nx * hw * c, z + nz * hw * c));
          const row = cs.map((c) => vert(x + nx * hw * c, z + nz * hw * c, Math.max(ymax - 0.5, gy(x + nx * hw * c, z + nz * hw * c)) + lift, hw * c, s, hw, w));
          if (prev) for (let q = 0; q < 4; q++) { const a = prev[q], b = prev[q + 1], c2 = row[q], d = row[q + 1]; idx.push(a, c2, b, b, c2, d); }
          prev = row;
        }
      }
    };
    for (const r of D03_RUNWAYS) strip(r.p, r.w / 2, 0, LIFT + 0.15);
    for (const t of D03_TAXIWAYS) strip(t, 23, 1, LIFT + 0.08);
    // 停機坪：多邊形三角化（ShapeUtils），每個三角形邊長 >STEP×2 時再細分一次就夠（機坪平坦）
    for (const ap of D03_APRONS) {
      const pts: THREE.Vector2[] = []; for (let k = 0; k < ap.length; k += 2) pts.push(new THREE.Vector2(ap[k], ap[k + 1]));
      const tris = THREE.ShapeUtils.triangulateShape(pts, []);
      const base = pos.length / 3;
      for (const p of pts) vert(p.x, p.y, gy(p.x, p.y) + LIFT, 0, 0, 0, 2);
      const sub = (a: number, b: number, c: number, depth: number) => {
        const P = (i: number) => [pos[i * 3], pos[i * 3 + 2]];
        const [ax, az] = P(a), [bx, bz] = P(b), [cx, cz] = P(c);
        const lmax = Math.max(Math.hypot(ax - bx, az - bz), Math.hypot(bx - cx, bz - cz), Math.hypot(cx - ax, cz - az));
        if (depth > 5 || lmax < 120) { idx.push(a, c, b); return; }
        const mid = (i: number, j: number) => { const [x1, z1] = P(i), [x2, z2] = P(j), x = (x1 + x2) / 2, z = (z1 + z2) / 2; return vert(x, z, gy(x, z) + LIFT, 0, 0, 0, 2); };
        const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
        sub(a, ab, ca, depth + 1); sub(ab, b, bc, depth + 1); sub(ca, bc, c, depth + 1); sub(ab, bc, ca, depth + 1);
      };
      for (const t of tris) sub(base + t[0], base + t[1], base + t[2], 0);
    }
    // 三角形一律朝上（ROG 第一輪：跑道、滑行道的三角形朝下，雙面材質把法線翻到下面 → 整條只有環境光、深藍色）
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const ny = (pos[b + 2] - pos[a + 2]) * (pos[c] - pos[a]) - (pos[b] - pos[a]) * (pos[c + 2] - pos[a + 2]);
      if (ny < 0) { const k = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = k; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aA', new THREE.Float32BufferAttribute(A, 4));
    const nor = new Float32Array(pos.length); for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setIndex(idx); g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat); mesh.name = 'airports03'; mesh.frustumCulled = false;
    this.group.add(mesh);
  }
}
