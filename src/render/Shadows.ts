/**
 * 飛機投在遠處的影子（第 41.9 版）。
 *
 * 太陽的陰影貼圖只涵蓋玩家附近約 360 公尺見方（編隊中的僚機、旁邊的飛機、底下的艦艇會互相投影），
 * 但飛機在幾百、幾千公尺高時，影子落在很遠的海面、島上或雲頂，不可能用同一張陰影貼圖涵蓋。
 * 這裡用「平面投影」補上：把這架飛機從太陽的方向看過去的剪影（每一幀即時畫，第 41.10f 版）
 * 沿著太陽光的方向投到下方第一個碰到的面：
 *   - 雲（一般立體雲模式：沿光線找到雲團的位置）→ 淡淡的灰影；
 *   - 艦艇的甲板；
 *   - 島嶼地面或海面。
 * 坡度大的山坡上，影子是一片平面，會有一部分埋進地面或浮在地面上（簡化）。
 * 影子離飛機越遠越淡（半影），飛機在 1.6 公里以外就沒有影子。每架飛機只有一片四邊形，不會重疊變黑。
 */
import * as THREE from 'three';
import type { Sim } from '../game/Sim';
import type { Aircraft } from '../game/Aircraft';
import { terrainHeight } from '../world/terrain';
import { clamp } from '../core/math';

interface Item { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; rt: THREE.WebGLRenderTarget; h: number; kind: 'ground' | 'cloud' | 'deck'; nextT: number }
const _c = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _col = new THREE.Color();

/**
 * 46.87（導演：F-14 在地面、水面的影子同時有張翼與收翼兩種外型，已錯幾十次；正確性優先於效能）：
 *   剪影攝影機開全部圖層、用覆蓋材質畫白色，會把「看不到的東西」也畫進去。原因是碰撞／命中判定用的粗略外形 __proxy
 *   （models.ts buildProxy，在 setSweep(0) 全展開時合併，不跟著機翼轉，圖層 31、colorWrite:false）被覆蓋材質畫成白色，
 *   剪影 = 真機翼＋永遠張開的 proxy。凡是畫面上本來就看不到的物件（proxy、只寫深度／不寫顏色、只在命中判定圖層 31、
 *   本身 visible=false）和半透明特效，一律不畫進剪影
 */
export function shadowExcluded(o: any): boolean {
  if (!o) return false;
  if (o.userData?.proxy || o.name === '__proxy') return true;
  if (o.layers && o.layers.mask === (1 << 31)) return true;      // 只在命中判定圖層
  const m = o.material; if (!m) return false;
  const list = Array.isArray(m) ? m : [m];
  if (list.every((x: any) => x && x.colorWrite === false)) return true;      // 不寫顏色（只寫深度、遮罩用）
  return list.some((x: any) => x && x.transparent);      // 尾焰、凝結雲、電漿殼等半透明
}

export class PlanarShadows {
  group = new THREE.Group();
  private items = new Map<number, Item>();
  /** 雲的濃度（一般立體雲模式才有；體積雲模式下雲的形狀不同，不投影到雲上） */
  cloudDensity: ((p: THREE.Vector3) => number) | null = null;
  cloudBand: [number, number] = [0, 0];
  /**
   * 第 41.10f 版：影子改成「從太陽的方向看過去的剪影」，每一幀即時畫。
   * 原本是一張固定的俯視輪廓貼圖（由模型投影一次），F-14 的可變翼收放、側飛時機身與垂直尾翼的投影都不會變。
   * 現在對每一架影子看得到的飛機，用一台正交攝影機沿著太陽光照過去，把模型畫成白色剪影到一張 96×96 的小貼圖，
   * 再把這張貼圖沿著光線投到下方的面上：機翼收放、翻滾、側飛時的影子形狀都是正確的。
   */
  private rtScene = new THREE.Scene();
  private rtCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  private radius = new Map<string, number>();
  private fxParts = new Map<number, THREE.Object3D[]>();
  private renderer: THREE.WebGLRenderer | null = null;

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    (scene.userData.mirrorHide ||= []).push(this.group);
    this.rtScene.overrideMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    this.rtCam.layers.enableAll();      // 體積雲模式下自機在別的圖層，剪影一樣要畫到
  }
  setRenderer(r: THREE.WebGLRenderer) {
    this.renderer = r;
    // 45.97（ROG 實測：飛機第一次靠近到 4.5 公里內、影子出現時，影子的材質才編譯；影子消失時材質釋放，下一架飛近又編譯一次）：
    //   放一片永遠不釋放、平常隱藏的同款影子（同樣的材質設定、同樣是暫存畫面的貼圖），出擊預熱時一起畫到 → 著色器一直留著
    if (!this.keep) {
      const rt = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: true, samples: 4, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1]), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const mat = PlanarShadows.makeMat(rt); mat.opacity = 0;
      this.keep = new THREE.Mesh(g, mat); this.keep.visible = false; this.keep.frustumCulled = false; this.keep.renderOrder = 1; this.keep.name = 'shadowKeep';
      this.group.add(this.keep);
    }
  }
  private keep: THREE.Mesh | null = null;
  private static makeMat(rt: THREE.WebGLRenderTarget) {
    const mat = new THREE.MeshBasicMaterial({ color: 0x000000, map: rt.texture, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, fog: true });
    mat.toneMapped = false;
    return mat;
  }
  /** 45.97：出擊預熱：每一種機體各畫一次剪影（剪影用的覆蓋材質依模型的頂點資料有不同版本） */
  warmSilhouettes(groups: THREE.Object3D[]) {
    const r = this.renderer; if (!r || !groups.length) return;
    const rt = new THREE.WebGLRenderTarget(16, 16, { depthBuffer: true, samples: 4 });
    const cam = this.rtCam, prevT = r.getRenderTarget();
    try {
      for (const gr of groups) {
        const parent = gr.parent, pos = gr.position.clone();
        this.rtScene.add(gr); gr.updateMatrixWorld(true);
        const wp = new THREE.Vector3().setFromMatrixPosition(gr.matrixWorld);
        cam.left = -30; cam.right = 30; cam.top = 30; cam.bottom = -30; cam.near = 0.1; cam.far = 400;
        cam.position.copy(wp).add(new THREE.Vector3(0, 100, 0)); cam.up.set(0, 0, -1); cam.lookAt(wp); cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
        r.setRenderTarget(rt); r.clear(); r.render(this.rtScene, cam);
        if (parent) parent.add(gr); else this.rtScene.remove(gr);
        gr.position.copy(pos); gr.updateMatrixWorld(true);
      }
    } catch (e) { console.warn('[shadow warm]', e); }
    finally { r.setRenderTarget(prevT); rt.dispose(); }
  }

  clear() { for (const it of this.items.values()) this.dispose(it); this.items.clear(); this.fxParts.clear(); }
  private dispose(it: Item) { this.group.remove(it.mesh); it.mesh.geometry.dispose(); it.mat.dispose(); it.rt.dispose(); }

  /** 把一架飛機從太陽的方向畫成剪影；回傳正交攝影機的半寬（公尺） */
  private silhouette(ac: Aircraft, group: THREE.Object3D, L: THREE.Vector3, it: Item): number {
    const r = this.renderer!;
    let R = this.radius.get(ac.def.id);
    if (R === undefined) { const b = new THREE.Box3().setFromObject(group); R = Math.max(3, b.getSize(_p).length() * 0.5); this.radius.set(ac.def.id, R); }
    // 尾焰、凝結雲等半透明的東西，以及碰撞用的粗略外形（__proxy）不投影。46.87：每次重新找（之後才掛上去的物件也要排除；每架只有幾十個節點）
    let fx = this.fxParts.get(ac.id);
    if (!fx) { fx = []; this.fxParts.set(ac.id, fx); }
    fx.length = 0;
    group.traverse((o: any) => { if (o !== group && shadowExcluded(o)) fx!.push(o); });
    const cam = this.rtCam;
    cam.left = -R; cam.right = R; cam.top = R; cam.bottom = -R; cam.near = 0.1; cam.far = R * 8;
    cam.position.copy(ac.pos).addScaledVector(L, R * 4);
    cam.up.set(0, 1, 0); if (Math.abs(L.y) > 0.98) cam.up.set(0, 0, -1);
    cam.lookAt(ac.pos); cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    const parent = group.parent, vis = fx.map((o) => o.visible);
    const prevT = r.getRenderTarget(), prevC = r.getClearColor(_col).clone(), prevA = r.getClearAlpha(), prevAuto = r.autoClear;
    // 46.87：改過的狀態（隱藏的物件、父節點、繪製目標、清除色）一定還原，中途出錯也一樣（否則飛機永久少一塊或掛在剪影場景）
    try {
      for (const o of fx) o.visible = false;
      this.rtScene.add(group);
      r.setRenderTarget(it.rt); r.setClearColor(0x000000, 0); r.autoClear = true; r.clear();
      r.render(this.rtScene, cam);
    } finally {
      r.setRenderTarget(prevT); r.setClearColor(prevC, prevA); r.autoClear = prevAuto;
      if (parent) parent.add(group); else this.rtScene.remove(group);
      fx.forEach((o, i) => { o.visible = vis[i]; });
    }
    return R;
  }

  update(sim: Sim, sunDir: THREE.Vector3, cam: THREE.Vector3, models: Map<number, { group: THREE.Object3D }>) {
    const L = sunDir;
    if (L.y < 0.08 || !this.renderer) { this.group.visible = false; return; }        // 太陽太低：影子太長，不畫
    this.group.visible = true;
    const seen = new Set<number>();
    for (const ac of sim.aircraft) {
      if (!ac.active) continue;
      const mdl = models.get(ac.id);
      if (!mdl || !mdl.group.visible || ac.pos.distanceToSquared(cam) > 4500 * 4500) continue;
      let it = this.items.get(ac.id);
      if (!it) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
        g.setIndex([0, 1, 2, 0, 2, 3]);
        // 45.96（使用者：飛機在地面的陰影解析度太低）：剪影 96×96 → 自機 512×512、其他飛機 256×256，並用 4 倍多重取樣讓輪廓邊緣平滑
        const S = ac === sim.player ? 512 : 256;
        const rt = new THREE.WebGLRenderTarget(S, S, { depthBuffer: true, samples: 4, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
        const mat = PlanarShadows.makeMat(rt);
        const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = 1;
        this.group.add(mesh);
        it = { mesh, mat, rt, h: 0, kind: 'ground', nextT: 0 };
        this.items.set(ac.id, it);
      }
      seen.add(ac.id);
      // ---- 影子落在哪一個面（每 0.25 秒重找一次）----
      if (sim.time >= it.nextT) { it.nextT = sim.time + 0.25; this.findSurface(sim, ac, L, it); }
      const dist = (ac.pos.y - it.h) / L.y;                 // 飛機到影子的距離（沿光線）
      if (dist < 0 || dist > 1600) { it.mesh.visible = false; continue; }
      const base = it.kind === 'cloud' ? 0.2 : it.kind === 'deck' ? 0.45 : 0.42;
      it.mat.opacity = base * clamp(1 - dist / 1600, 0, 1) ** 1.3;
      it.mesh.visible = it.mat.opacity > 0.01;
      if (!it.mesh.visible) continue;
      mdl.group.updateMatrixWorld(true);
      const R = this.silhouette(ac, mdl.group, L, it);
      // ---- 剪影貼圖的四個角（垂直於光線的正方形）→ 沿光線投到 y = h ----
      const e = this.rtCam.matrixWorld.elements;
      _q.set(e[0], e[1], e[2]).multiplyScalar(R);      // 攝影機的右方
      _p.set(e[4], e[5], e[6]).multiplyScalar(R);      // 攝影機的上方
      _c[0].copy(ac.pos).sub(_q).sub(_p); _c[1].copy(ac.pos).add(_q).sub(_p); _c[2].copy(ac.pos).add(_q).add(_p); _c[3].copy(ac.pos).sub(_q).add(_p);
      const pa = (it.mesh.geometry.getAttribute('position') as THREE.BufferAttribute);
      for (let i = 0; i < 4; i++) {
        const v = _c[i], k = (v.y - it.h) / L.y;
        pa.setXYZ(i, v.x - L.x * k, it.h + 0.4, v.z - L.z * k);
      }
      pa.needsUpdate = true;
      it.mesh.geometry.computeBoundingSphere();
    }
    for (const [id, it] of this.items) if (!seen.has(id)) { this.dispose(it); this.items.delete(id); this.fxParts.delete(id); }
  }

  /** 沿著太陽光往下找：雲（只在雲層高度範圍內取樣）→ 艦艇甲板 → 地面／海面 */
  private findSurface(sim: Sim, ac: Aircraft, L: THREE.Vector3, it: Item) {
    const p0 = ac.pos;
    // 地面／海面：沿光線往下走，找到第一個低於地表的點再細分
    let lo = 0, hi = -1;
    const maxT = (p0.y + 50) / L.y;
    for (let t = 20; t <= maxT + 40; t += 40) {
      _p.copy(p0).addScaledVector(L, -t);
      if (_p.y <= Math.max(0, terrainHeight(_p.x, _p.z))) { hi = t; break; }
      lo = t;
    }
    let tg = maxT, hg = 0;
    if (hi > 0) {
      for (let i = 0; i < 6; i++) { const mid = (lo + hi) / 2; _p.copy(p0).addScaledVector(L, -mid); if (_p.y <= Math.max(0, terrainHeight(_p.x, _p.z))) hi = mid; else lo = mid; }
      tg = hi; _p.copy(p0).addScaledVector(L, -tg); hg = Math.max(0, terrainHeight(_p.x, _p.z));
    }
    it.kind = 'ground'; it.h = hg;
    // 艦艇甲板：影子落點在船身範圍內
    _q.copy(p0).addScaledVector(L, -(p0.y - 13) / L.y);
    for (const g of sim.ground) {
      if (g.kind !== 'ship' || !g.active) continue;
      const dx = _q.x - g.pos.x, dz = _q.z - g.pos.z, fx = Math.sin(g.yaw), fz = -Math.cos(g.yaw);
      const along = dx * fx + dz * fz, side = -dx * fz + dz * fx;
      if (Math.abs(along) < 125 && Math.abs(side) < 16) { it.kind = 'deck'; it.h = 13; return; }
    }
    // 雲：只在雲層的高度範圍內、每 80 公尺取樣一次
    const dens = this.cloudDensity, [cb, ct] = this.cloudBand;
    if (dens && ct > cb && p0.y > cb) {
      const t0 = Math.max(0, (p0.y - (ct + 150)) / L.y), t1 = Math.min(tg, (p0.y - (cb - 50)) / L.y);
      for (let t = t0; t <= t1; t += 80) {
        _p.copy(p0).addScaledVector(L, -t);
        if (dens(_p) > 0.35) { it.kind = 'cloud'; it.h = _p.y + 20; return; }
      }
    }
  }
}
