import * as THREE from 'three';
import { freeTexAfterUpload } from './freeCpu';
import { wlevAt } from '../world/d03Wlev';
import { owatAt } from '../world/d03OuterWater';
import { seaAttr } from '../world/d03Mouth';
import { SHIMEN_R } from '../world/d03Shimen';
import type { DetailRegion } from '../world/d03Detail';
import { terrainHeightSigned, visualHeight } from '../world/terrain';
import { U_D3LAMP } from './d03Tex';
import { loadKtx2Raw } from './ktx2Tex';
import { SH_PHOTO, SH_OV } from './d03ShimenPhotos';
import { burnGroundPatch } from '../world/treeBurn';

/**
 * 46.22（導演：石門水庫那邊太粗糙）：石門水庫細部區的地形畫面。
 *   - 2048 m 一塊（11 × 6），格點 8 m（world/d03Shimen.ts），依距離 8／16／32／64 m 一格；塊間縫用裙邊蓋住。
 *   - 底色：國土測繪中心正射影像（每塊一張 KTX2，見 tools/d03_shimen/photo.py）；讀好之前用整區縮圖。
 *   - 外圈地形（OuterTerrain）在這個範圍內不畫（discard），高度由同一份資料（terrainHeightSigned）給，碰撞一致。
 */
const SEG0 = 256;      // 2048 m ÷ 8 m
interface STile { tx: number; tz: number; cx: number; cz: number; mesh: THREE.Mesh | null; seg: number; want: number; mat: THREE.MeshLambertMaterial; ph: 0 | 1 | 2; tex: THREE.Texture | null; d: number }
/** 46.31（導演：要動態讀取）：每塊航照只在鏡頭 PH_IN 內才讀，超過 PH_OUT 就釋放（顯示卡記憶體不隨細部區數量一直加），中間用整區縮圖 */
const PH_IN = 9000, PH_OUT = 13000, PH_MAXQ = 4;

export class Shimen03 {
  group = new THREE.Group();
  private tiles: STile[] = [];
  private uOv = { value: null as THREE.Texture | null };
  private uOvOn = { value: 0 };
  private ph = new THREE.DataTexture(new Uint8Array([96, 104, 82, 255]), 1, 1);
  built = false;
  /** 46.27：區域、每塊照片、整區縮圖改成參數（翡翠細部區共用） */
  constructor(private prep: (m: THREE.Material) => void, private low: boolean, private R: DetailRegion = SHIMEN_R, private photos: string[] = SH_PHOTO, private ov: string = SH_OV, private waterMat: THREE.Material | null = null) {
    this.group.name = R.name + '03';
    this.ph.needsUpdate = true; this.uOv.value = this.ph;
  }
  build(onDone?: () => void) {
    if (this.built || !this.R.d.ready) { onDone?.(); return; }
    this.built = true;
    const R = this.R;
    for (let tz = 0; tz < R.ntz; tz++) for (let tx = 0; tx < R.ntx; tx++) {
      const t: STile = { tx, tz, cx: R.x0 + (tx + 0.5) * R.tile, cz: R.z0 + (tz + 0.5) * R.tile, mesh: null, seg: 0, want: 32, mat: this.material(tx, tz), ph: 0, tex: null, d: 1e9 };
      this.tiles.push(t); this.rebuild(t, 32);
    }
    if (this.waterMat && R.d.wat) this.buildWater();
    if (!this.ov) { onDone?.(); return; }
    const ok = loadKtx2Raw([this.ov], (_n, t) => {
      if (t) { this.texSet(t); this.uOv.value = t; this.uOvOn.value = 1; }
      onDone?.();
    });
    if (!ok) onDone?.();
  }
  private loading = 0;
  private texSet(t: THREE.Texture) {
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.needsUpdate = true; freeTexAfterUpload(t);      // 46.51：航照塊上傳後丟掉 CPU 端的 mipmap（heap snapshot：這類約 140 MB）
  }
  /** 依距離讀/放每塊航照；all＝黑幕預熱時把範圍內的一次全部發出去 */
  private photoStep(all: boolean, done?: () => void) {
    if (this.low) { done?.(); return; }
    let wait = 0; const fin = () => { if (--wait === 0) done?.(); };
    this.tiles.forEach((t, k) => {
      const u = this.photos[k]; if (!u) return;
      if (t.ph === 2 && t.d > PH_OUT) {
        const mu = t.mat.userData.u; mu.tPh.value = this.ph; mu.uPhOn.value = 0;
        t.tex?.dispose(); t.tex = null; t.ph = 0; return;
      }
      if (t.ph !== 0 || t.d > PH_IN || (!all && this.loading >= PH_MAXQ)) return;
      t.ph = 1; this.loading++; if (done) wait++;
      const ok = loadKtx2Raw([u], (_n, tx) => {
        this.loading--;
        if (tx && this.built && t.d <= PH_OUT) {
          this.texSet(tx); t.tex = tx; t.ph = 2;
          const mu = t.mat.userData.u; mu.tPh.value = tx; mu.uPhOn.value = 1;
        } else { tx?.dispose(); t.ph = 0; }
        if (done) fin();
      });
      if (!ok) { this.loading--; t.ph = 0; if (done) fin(); }
    });
    if (done && wait === 0) done();
  }
  /** 目前常駐的航照塊數（量測用） */
  photosLoaded() { return this.tiles.filter((t) => t.ph === 2).length; }
  /** 46.27：河道水面（細部資料的 WAT1 層）：16 m 一格，四角取水面高度（缺的角用其他角平均），一整片網格 */
  private buildWater() {
    const R = this.R, { nx, nz, wat } = R.d; if (!wat) return;
    const pos: number[] = [];
    const hv = (i: number, j: number) => wat[Math.min(nz - 1, j) * nx + Math.min(nx - 1, i)];
    // 46.50（框邊跨河有一條暗線：框內外兩片水面差不到 1 m，中間的縫看得到底下）：離框邊 40 m 內的水面頂點，往框外那片水面（翡翠：本體內陸水；其他：外圈內陸水）
    //   在同一點的高度漸變，框邊上剛好一樣高；框外那邊沒有水面就照舊
    const outAt = R.name === 'feitsui' ? wlevAt : owatAt, ocg = R.name === 'feitsui' ? 20 : 24;
    const outY = (x: number, z: number) => { let m = Infinity; for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const v = outAt(x + dx * ocg * 0.5, z + dz * ocg * 0.5); if (v === v && v < m) m = v; } return m; };
    const edgeY = (x: number, z: number, y: number) => {
      const e = Math.min(x - R.x0, R.x1 - x, z - R.z0, R.z1 - z); if (e >= 40) return y;
      const oy = outY(x, z); if (oy === Infinity) return y;
      const w = Math.max(0, e) / 40; return oy * (1 - w) + y * w;
    };
    for (let j = 0; j + 2 < nz; j += 2) for (let i = 0; i + 2 < nx; i += 2) {
      const a = hv(i, j), b = hv(i + 2, j), c = hv(i, j + 2), d = hv(i + 2, j + 2);
      let n = 0, sm = 0; for (const v of [a, b, c, d]) if (v === v) { n++; sm += v; }
      if (!n) continue;
      const x0 = R.x0 + i * 8, z0 = R.z0 + j * 8, x1 = x0 + 16, z1 = z0 + 16;
      const av = sm / n, f = (v: number, x: number, z: number) => edgeY(x, z, visualHeight(v === v ? v : av) + 0.3);
      const ya = f(a, x0, z0), yb = f(b, x1, z0), yc = f(c, x0, z1), yd = f(d, x1, z1);
      pos.push(x0, ya, z0, x0, yc, z1, x1, yb, z0, x1, yb, z0, x0, yc, z1, x1, yd, z1);
    }
    if (!pos.length) return;
    const g = new THREE.BufferGeometry(), nn = new Float32Array(pos.length); for (let k = 1; k < nn.length; k += 3) nn[k] = 1;
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nn, 3)); g.computeBoundingSphere();
    g.setAttribute('aSea', new THREE.BufferAttribute(seaAttr(g.attributes.position.array), 1));      // 46.50：河口往海漸變
    const m = new THREE.Mesh(g, this.waterMat!); m.name = R.name + 'River'; m.layers.enable(2); this.group.add(m);
  }
  private material(tx: number, tz: number) {
    const { x0: SH_X0, z0: SH_Z0, tile: SH_TILE, ntx: SH_NTX, ntz: SH_NTZ } = this.R;
    const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const u = { tPh: { value: this.ph as THREE.Texture }, uPhOn: { value: 0 }, uT0: { value: new THREE.Vector2(SH_X0 + tx * SH_TILE, SH_Z0 + tz * SH_TILE) } };
    m.userData.u = u;
    const uOv = this.uOv, uOvOn = this.uOvOn;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u, { tOv: uOv, uOvOn, uD3Lamp: U_D3LAMP });
      sh.vertexShader = 'uniform vec2 uT0; varying vec2 vSUv; varying vec2 vSOv; varying vec2 vSW;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec2 w = (modelMatrix * vec4(transformed, 1.0)).xz; vSW = w;
          vSUv = (w - uT0) / ${SH_TILE.toFixed(1)};
          vSOv = (w - vec2(${SH_X0.toFixed(1)}, ${SH_Z0.toFixed(1)})) / vec2(${(SH_TILE * SH_NTX).toFixed(1)}, ${(SH_TILE * SH_NTZ).toFixed(1)}); }`);
      sh.fragmentShader = 'uniform sampler2D tPh; uniform sampler2D tOv; uniform float uPhOn; uniform float uOvOn; uniform float uD3Lamp; varying vec2 vSUv; varying vec2 vSOv; varying vec2 vSW;\n' +
        'float sNz(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5), b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5), c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5), d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5); return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }\n' +
        sh.fragmentShader.replace('#include <map_fragment>', `
          { vec3 c = uPhOn > 0.5 ? texture2D(tPh, vSUv).rgb : texture2D(tOv, vSOv).rgb;
            // 近看細節（照片 1 px ＝ 1～2 m）：2 m／7 m 兩層雜訊，像素大於雜訊時淡掉
            float fp = length(fwidth(vSW)); float k1 = 1.0 - smoothstep(0.6, 2.0, fp), k2 = 1.0 - smoothstep(2.0, 7.0, fp);
            c *= 1.0 + (sNz(vSW / 2.0) - 0.5) * 0.16 * k1 + (sNz(vSW / 7.0 + 3.1) - 0.5) * 0.14 * k2;
            diffuseColor.rgb *= c; }`);
      burnGroundPatch(sh);      // 46.xx：核爆焦土（world/treeBurn.ts）
    };
    const nm = this.R.name; m.customProgramCacheKey = () => 'detail03_' + nm;      // 46.27：各區的範圍常數寫在著色器裡，不能共用程式
    m.toneMapped = false;
    this.prep(m);
    return m;
  }
  private rebuild(t: STile, seg: number) {
    const st = SEG0 / seg, W1 = seg + 1, nv = W1 * W1, ne = seg * 4, cell = 8 * st;
    const { x0: SH_X0, z0: SH_Z0, tile: SH_TILE } = this.R, SHIMEN = this.R.d;
    const x0 = t.cx - SH_TILE / 2, z0 = t.cz - SH_TILE / 2;
    const pos = new Float32Array((nv + ne) * 3), nor = new Float32Array((nv + ne) * 3);
    // 格點直接讀（塊的原點、格距都是 8 m 的整數倍）；邊上漸變區才走 terrainHeightSigned（和外圈混合）
    const { nx, nz, h } = SHIMEN, gx0 = Math.round((x0 - SH_X0) / 8), gz0 = Math.round((z0 - SH_Z0) / 8);
    const hv = (gx: number, gz: number) => {
      const x = SH_X0 + gx * 8, z = SH_Z0 + gz * 8;
      if (gx <= 50 || gz <= 50 || gx >= nx - 51 || gz >= nz - 51) return visualHeight(terrainHeightSigned(x, z));
      return visualHeight(h[gz * nx + gx]);
    };
    const Y = new Float32Array(nv);
    for (let iz = 0; iz < W1; iz++) for (let ix = 0; ix < W1; ix++) Y[iz * W1 + ix] = hv(gx0 + ix * st, gz0 + iz * st);
    const eg = Math.min(st, 2), e = eg * 8;      // 法線取樣距離（粗的 LOD 也用細一點的坡度，光影不會糊成一片）
    for (let iz = 0; iz < W1; iz++) for (let ix = 0; ix < W1; ix++) {
      const k = iz * W1 + ix, gx = gx0 + ix * st, gz = gz0 + iz * st;
      pos[k * 3] = x0 + ix * cell - t.cx; pos[k * 3 + 1] = Y[k]; pos[k * 3 + 2] = z0 + iz * cell - t.cz;
      const dx = hv(gx + eg, gz) - hv(gx - eg, gz), dz = hv(gx, gz + eg) - hv(gx, gz - eg), l = Math.hypot(dx, 2 * e, dz);
      nor[k * 3] = -dx / l; nor[k * 3 + 1] = 2 * e / l; nor[k * 3 + 2] = -dz / l;
    }
    const drop = 4 + 0.5 * cell;
    const edge: number[] = [];
    for (let k = 0; k < seg; k++) edge.push(k);
    for (let k = 0; k < seg; k++) edge.push(seg + k * W1);
    for (let k = 0; k < seg; k++) edge.push(seg * W1 + seg - k);
    for (let k = 0; k < seg; k++) edge.push((seg - k) * W1);
    edge.forEach((v, q) => { const o = (nv + q) * 3; pos[o] = pos[v * 3]; pos[o + 1] = pos[v * 3 + 1] - drop; pos[o + 2] = pos[v * 3 + 2]; nor[o] = nor[v * 3]; nor[o + 1] = nor[v * 3 + 1]; nor[o + 2] = nor[v * 3 + 2]; });
    const ix: number[] = [];
    for (let iz = 0; iz < seg; iz++) for (let x = 0; x < seg; x++) {
      const a = iz * W1 + x, b = a + 1, c = a + W1, d = c + 1;
      // 對角線沿較平的方向切（山脊、谷線比較不會出現鋸齒）
      if (Math.abs(Y[a] - Y[d]) < Math.abs(Y[b] - Y[c])) ix.push(a, c, d, a, d, b); else ix.push(a, c, b, b, c, d);
    }
    for (let q = 0; q < ne; q++) {
      const v0 = edge[q], v1 = edge[(q + 1) % ne], s0 = nv + q, s1 = nv + (q + 1) % ne;
      ix.push(v0, s0, v1, v1, s0, s1, v0, v1, s0, v1, s1, s0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setIndex(ix); g.computeBoundingSphere();
    if (t.mesh) { t.mesh.geometry.dispose(); t.mesh.geometry = g; }
    else {
      t.mesh = new THREE.Mesh(g, t.mat); t.mesh.position.set(t.cx, 0, t.cz); t.mesh.name = this.R.name + 'Tile'; t.mesh.layers.enable(2);
      t.mesh.matrixAutoUpdate = false; t.mesh.updateMatrix(); this.group.add(t.mesh);
    }
    t.seg = seg;
  }
  update(cam: THREE.Vector3) {
    if (!this.built) return;
    const maxSeg = this.low ? 64 : SEG0;
    const pick = (d: number) => d < 2500 ? 256 : d < 6000 ? 128 : d < 14000 ? 64 : 32;
    const SH_TILE = this.R.tile;
    for (const t of this.tiles) {
      const dx = Math.max(0, Math.abs(cam.x - t.cx) - SH_TILE / 2), dz = Math.max(0, Math.abs(cam.z - t.cz) - SH_TILE / 2);
      const d = Math.hypot(dx, dz, Math.max(0, cam.y - 400) * 0.6);
      let w = pick(d);
      if (w < t.seg) w = Math.min(t.seg, pick(d / 1.08));
      t.want = Math.min(w, maxSeg); t.d = d;
    }
    this.photoStep(false);
    const t0 = performance.now();
    const todo = this.tiles.filter((t) => t.want !== t.seg).sort((a, b) => b.want - a.want);
    for (const t of todo) { this.rebuild(t, t.want); if (performance.now() - t0 > 3) break; }
  }
  prebuild(cam: THREE.Vector3, done?: () => void) { if (!this.built) { done?.(); return; } this.update(cam); for (const t of this.tiles) if (t.want !== t.seg) this.rebuild(t, t.want); this.photoStep(true, done); }
  dispose() { this.built = false; for (const t of this.tiles) { t.mesh?.geometry.dispose(); t.mat.dispose(); t.tex?.dispose(); t.tex = null; } }
}
