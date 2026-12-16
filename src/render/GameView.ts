import { T101F } from '../world/t101Fall';
import { bldSmoke, bldAt } from './bldSmoke';
import { SMOKE_AB } from './Effects';
import { registerSeaLight } from './SeaLights';
import { SWView } from './SWView';
import { PERF } from '../core/Perf';
import { COMMON } from '../data/common';
import * as THREE from 'three';
import { regFx } from './fxOrder';
import type { Sim, SimEvent } from '../game/Sim';
import type { Aircraft } from '../game/Aircraft';
import { buildAircraftModel, AircraftModel } from './models';
import { vaporStrength, vaporPuffScale, VAPOR_PUFF, VAPOR_CFG, vaporLineK } from './wingVapor';
import { Effects, FX_TAG } from './Effects';
import { GroundView } from './GroundView';
import { StingrayView } from './StingrayView';
import { ConferenceView } from './ConferenceView';
import { CollapseFx } from './CollapseFx';
import { DESTRUCT } from '../world/destruct';
import { gltfInstance } from './GltfModels';
import { terrainHeight, terrainHeightAt, terrainMap, TERRAIN } from '../world/terrain';
import { tunnelInside } from '../world/tunnel';
import { TREE_FIRE } from './TreeFire';
import { rand, clamp, DEG } from '../core/math';

interface Wreck { model: AircraftModel; pos: THREE.Vector3; vel: THREE.Vector3; spin: THREE.Vector3; age: number }
const _p = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _vq = new THREE.Quaternion(), _vx = new THREE.Quaternion(), _X = new THREE.Vector3(1, 0, 0);

/** 把 Sim 的實體狀態同步到 Three.js 場景（模型、飛彈、殘骸、事件特效） */
export class GameView {
  models = new Map<number, AircraftModel>();
  missiles = new Map<number, THREE.Object3D>();
  /** 地面與艦艇單位（第 41.6 版） */
  ground: GroundView;
  /** 第二關的頭目（第 42 版） */
  stingray: StingrayView;
  conference: ConferenceView;      // 第 45.29 版：淡水河口保衛戰的國際會議中心
  wrecks: Wreck[] = [];
  root = new THREE.Group();
  private missileGeo: THREE.BufferGeometry;
  private missileMat = new THREE.MeshPhongMaterial({ color: 0xe8e8e8, flatShading: true });
  /** 飛彈馬達火焰：長 1 的錐，尖端朝後（-Z），底面貼在彈體尾端 */
  private flameGeo = (() => { const g = new THREE.ConeGeometry(1, 1, 12, 1, true); g.rotateX(-Math.PI / 2); g.translate(0, 0, -0.5); g.scale(1, 1, 2.6); return g; })();
  // 第 41.13 版：火焰更橘（原本內層偏鵝黃）；噴口的光暈改成跟著飛彈模型走的精靈（原本是粒子，飛彈一幀飛 10 公尺，光暈永遠落在火焰中段）
  private glowMat = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const cx = cv.getContext('2d')!;
    const g = cx.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,190,120,0.75)'); g.addColorStop(0.6, 'rgba(255,110,30,0.22)'); g.addColorStop(1, 'rgba(255,80,20,0)');
    cx.fillStyle = g; cx.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(cv);
    return new THREE.SpriteMaterial({ map: t, color: 0xff8a3a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  })();
  private flameOuter = new THREE.MeshBasicMaterial({ color: 0xff5512, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  private flameInner = new THREE.MeshBasicMaterial({ color: 0xffa04a, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  private trailAcc = new Map<number, number>();

  private missileLights = Array.from({ length: 2 }, () => new THREE.PointLight(0xff7030, 0, 140, 2));
  private heatMarks: { mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; target: THREE.Object3D | null; age: number }[] = [];
  private heatGeometry = new THREE.PlaneGeometry(1, 1);
  private heatRay = new THREE.Raycaster();
  private heatNormal = new THREE.Vector3();
  private heatDirection = new THREE.Vector3();
  private markHeat(start: THREE.Vector3, end: THREE.Vector3, target: THREE.Object3D) {
    const previous = this.heatMarks.find(mark => mark.target === target);
    if (previous && previous.age < 0.085) return;
    const mark = previous ?? this.heatMarks.find(m => !m.target);
    if (!mark) return;
    target.updateWorldMatrix(true, true);
    const direction = this.heatDirection.subVectors(end, start).normalize();
    this.heatRay.set(start, direction);
    this.heatRay.far = start.distanceTo(end) + 35;
    // 第 44.07 版：外部模型用粗略外形（__proxy，圖層 31）判定打在哪裡，不讀原本的模型頂點
    if (target.getObjectByName('__proxy')) this.heatRay.layers.set(31); else this.heatRay.layers.set(0);
    const hit = this.heatRay.intersectObject(target, true).find(h => h.face && (h.object as THREE.Mesh).material && h.object !== mark.mesh && h.object.visible && !h.object.userData.fxLayer);
    if (!hit?.face) return;
    const normal = this.heatNormal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
    if (normal.dot(direction) > 0) normal.negate();
    const mesh = mark.mesh;
    this.scene.add(mesh);
    mesh.position.copy(hit.point).addScaledVector(normal, 0.09);
    mesh.lookAt(mesh.position.clone().add(normal));
    mesh.scale.set(2.3, 1.45, 1);
    target.attach(mesh);
    mesh.material.uniforms.uAlpha.value = 1;
    mesh.visible = true; mark.target = target; mark.age = 0;
  }
  /** 第 44.19 版：原創特殊兵裝的畫面 */
  swView: SWView;
  constructor(public scene: THREE.Scene, public fx: Effects) {
    scene.add(this.root);
    this.swView = new SWView(scene);
    for (const light of this.missileLights) { light.layers.enableAll(); scene.add(light); registerSeaLight(light); }      // 第 44.16 版：也照到海面
    for (let i = 0; i < 12; i++) {
      const mesh = new THREE.Mesh(this.heatGeometry, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uAlpha: { value: 1 } },
        vertexShader: 'varying vec2 p; void main(){ p=uv*2.0-1.0; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
        fragmentShader: 'varying vec2 p; uniform float uAlpha; void main(){ float rough=0.10*sin(p.x*30.0+p.y*14.0)*sin(p.y*21.0); float d=length(p)+rough; float a=(1.0-smoothstep(0.25,1.0,d))*uAlpha; gl_FragColor=vec4(1.0,0.06+0.27*exp(-d*d*5.0),0.025,a); }',
      }));
      mesh.visible = false; regFx(mesh, 6.05);
      this.heatMarks.push({mesh, target: null, age: 0});
    }
    (scene.userData.mirrorSwap ||= []).push(this.root);      // 第 41.34 版：倒影裡的飛機與飛彈改用自己的一份材質（見 WorldView 的 mirrorMat）
    this.ground = new GroundView(scene, fx);
    this.stingray = new StingrayView(scene, fx);
    this.conference = new ConferenceView(scene, fx);
    this.collapseFx = new CollapseFx(scene, fx);
    this.missileGeo = new THREE.CylinderGeometry(0.3, 0.3, 5.2, 6);
    this.missileGeo.rotateX(Math.PI / 2);
  }

  /** 著色器預熱用：一枚飛彈（含馬達火焰），用和遊戲中相同的材質 */
  warmObject(): THREE.Object3D {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(this.missileGeo, this.missileMat));
    const fo = new THREE.Mesh(this.flameGeo, this.flameOuter), fi = new THREE.Mesh(this.flameGeo, this.flameInner);
    g.add(fo, fi);
    return g;
  }
  /** 第 45.03 版：遊戲中新建模型（之後的波次）時呼叫：main 用它在背景先編譯著色器 */
  onNewModel: ((g: THREE.Object3D) => void) | null = null;
  /** 出擊：依編成實際建立每架飛機對應機種的模型 */
  begin(sim: Sim) {
    this.clear();
    this.ground.begin(sim);
    this.stingray.begin(sim);
    this.conference.begin(sim);
    for (const ac of sim.aircraft) {
      const m = buildAircraftModel(ac.def, ac.faction, ac.loadout.paint);
      m.group.visible = false;
      if (ac.isPlayer) { m.flameLen = 0.5; m.flameAlpha = 0.75; }      // 玩家的後燃器尾焰：長度減半、25% 透明
      m.group.traverse((o) => { if (!o.userData.proxy) o.layers.enable(2); }); m.group.userData.refl = true;      // 圖層 2：飛機會出現在海面倒影裡（第 44.00 版：refl = 這架原本就畫進倒影，main.fillOccluders 依距離開關）
      // 第 41.37 版：量出機鼻尖的位置（模型座標），戰術雷射從機鼻尖射出（原本從座艙下方，鏡頭稍微偏一點時光束看起來偏到一邊）
      if ((ac.def as any).noseTip === undefined) {
        let minZ = 0; const v = new THREE.Vector3();
        m.group.updateMatrixWorld(true);
        const inv = m.group.matrixWorld.clone().invert();
        m.group.traverse((o: any) => { if (!o.isMesh || !o.geometry?.attributes?.position) return; const P = o.geometry.attributes.position; const mw = v.clone(); for (let i = 0; i < P.count; i += 2) { v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld).applyMatrix4(inv); if (v.z < minZ) minZ = v.z; } void mw; });
        (ac.def as any).noseTip = minZ < -2 ? minZ : null;
      }
      this.root.add(m.group);
      this.models.set(ac.id, m);
      this.prebuild(ac, m);
    }
  }
  /**
   * 第 44.38 版（使用者：關卡裡會出現的東西，讀取時就要準備好）：音速錐（水氣錐、水氣盤、壓力波環）與電漿匿蹤的殼，
   *   原本是第一次用到才建、著色器現場編譯（卡一下）。現在建模型時就一起建好（隱藏），讀取畫面的全場景預熱會把它們畫一次
   */
  private prebuild(ac: Aircraft, m: AircraftModel) {
    try { this.coneMesh(ac, m); } catch { /* 略過 */ }
    if (ac.pilot === 'TYRANT' || ac.plasma || ac.stealth) { try { this.ensurePlasma(ac, m); } catch { /* 略過 */ } }
  }
  private warmIds: number[] = []; private warmSeq = 0;
  /** 預熱用：在「之後才出場」的機型模型上也掛一份音速錐與電漿殼（只為了先編譯著色器；預熱完由 clearWarm 移除登記） */
  warmExtras(group: THREE.Group, def: any) {
    const id = -1000 - (++this.warmSeq); this.warmIds.push(id);
    const fake: any = { id, def };
    const m: any = { group };
    try { this.coneMesh(fake, m); } catch { /* 略過 */ }
    try { this.ensurePlasma(fake, m); } catch { /* 略過 */ }
  }
  /**
   * 第 44.47 版（使用者：放出第一群無人機卡兩秒——「你沒有在關卡 loading 時就先上傳完畢嗎？」）：
   *   無人機一次放 10～20 架，原本每一架都在放出的那一刻才建模型（尾焰、音速錐的材質每架各一份，第一次畫要現場準備、上傳）。
   *   現在讀取畫面就把一批模型建好、掛好音速錐，放進場景讓預熱實際畫過一次；放出時直接拿現成的
   */
  private pool = new Map<string, { m: AircraftModel; fid: number }[]>();
  /**
   * 45.97（ROG 實測：第一關第一架 Su-30 出場時，機體材質、尾焰、音速錐的著色器仍在出場那一刻才編譯）：
   *   原本「之後才出場」的機型只建一份預熱用的模型，而且掛電漿殼時把它的機體材質整份換成複製品——共用的那份材質從沒畫過；
   *   音速錐也是另一份。改成：每一種（機型＋陣營＋塗裝）照出場時完全相同的做法先建一架放進池子，出場時直接拿這一架（第一次出場不用任何新材質）；
   *   同型的第二架起共用同一份機體材質（已經畫過），音速錐的著色器原始碼也相同
   */
  poolFuture(def: any, faction: string, paint: string, plasma = false): THREE.Group | null {
    const k = def.id + '|' + faction + '|' + (paint || ''), a = this.pool.get(k) || [];
    if (a.length) return null;
    let m: AircraftModel; try { m = buildAircraftModel(def, faction as any, paint || undefined); } catch { return null; }
    m.group.visible = false; this.root.add(m.group);
    const fid = -50000 - (++this.warmSeq);
    try { this.coneMesh({ id: fid, def } as any, m); } catch { /* 略過 */ }
    if (plasma) { try { this.ensurePlasma({ id: fid, def } as any, m); } catch { /* 略過 */ } }      // 電漿殼也先建好（出場時不再新建材質）。只限會用電漿匿蹤的：電漿殼會把機體材質換成複製品，一般機型要保留共用材質，同型第二架才吃得到預熱
    a.push({ m, fid }); this.pool.set(k, a);
    return m.group;
  }
  fillPool(def: any, faction: string, n: number): THREE.Group[] {
    const k = def.id + '|' + faction + '|', a = this.pool.get(k) || [], out: THREE.Group[] = [];
    for (let i = 0; i < n; i++) {
      let m: AircraftModel; try { m = buildAircraftModel(def, faction as any); } catch { break; }
      m.group.visible = false; this.root.add(m.group);
      const fid = -50000 - (++this.warmSeq);
      try { this.coneMesh({ id: fid, def } as any, m); } catch { /* 略過 */ }
      a.push({ m, fid }); out.push(m.group);
    }
    this.pool.set(k, a);
    return out;
  }
  private takePooled(ac: Aircraft): AircraftModel | null {
    const pk = ac.def.id + '|' + ac.faction + '|' + (ac.loadout.paint || ''), p = this.pool.get(pk)?.pop();
    { const W = globalThis as any; (W.__poolLog ||= []).push((p ? 'hit ' : 'miss ') + pk + ' have=' + [...this.pool.keys()].join(';')); }
    if (!p) return null;
    p.m.group.userData.fromPool = true;
    const c = this.cones.get(p.fid); if (c) { this.cones.delete(p.fid); this.cones.set(ac.id, c); }
    const pe = this.plasmaMats.get(p.fid); if (pe) { this.plasmaMats.delete(p.fid); this.plasmaMats.set(ac.id, pe); }
    p.m.group.visible = false;
    return p.m;
  }
  clearWarm() { for (const id of this.warmIds) { this.cones.delete(id); this.plasmaMats.delete(id); } this.warmIds.length = 0; }
  clear() {
    for (const light of this.missileLights) light.intensity = 0;
    for (const mark of this.heatMarks) { mark.mesh.removeFromParent(); mark.target = null; }
    while (this.root.children.length) this.root.remove(this.root.children[0]);
    this.models.clear(); this.pool.clear(); this.missiles.clear(); this.wrecks.length = 0; this.trailAcc.clear();
    for (const c of this.cones.values()) { c.mat.dispose(); const X = c.mesh.userData.cone; if (X) { X.skirt.mat.dispose(); for (const r of X.rings) r.mat.dispose(); } } this.cones.clear();
    for (const p of this.plasmaMats.values()) { for (const c of p.mats) c.dispose(); p.shellMat.dispose(); p.shell.userData.depthMat.dispose(); p.shell.userData.geo.dispose(); } this.plasmaMats.clear();
    this.ground.clear();
    this.stingray.clear();
    this.conference.clear();
    this.fx.clear();
    this.collapseFx.clear(); this.collapses.length = 0;
  }

  /**
   * 第 41.45 版：音爆傘（vapor cone）——跨音速時機身周圍的鐘形白色水氣。
   *   接近音速（0.96～1.0 馬赫）時淡淡出現；突破的瞬間整片濃白，之後約 1.4 秒淡出。形狀：機頭後方收窄、往機尾張開到比翼展略寬。
   *   網格掛在飛機模型底下（跟著姿態），每架飛機需要時才建立
   */
  private cones = new Map<number, { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }>();
  private static coneGeo: THREE.BufferGeometry | null = null;
  private coneMesh(ac: Aircraft, m: AircraftModel) {
    let c = this.cones.get(ac.id);
    if (c) return c;
    if (!GameView.coneGeo) {
      const pts: THREE.Vector2[] = [];
      for (let i = 0; i <= 24; i++) { const u = i / 24; pts.push(new THREE.Vector2(0.06 + 0.94 * Math.pow(Math.sin(u * Math.PI / 2), 1.15), u)); }      // y：0 = 前緣（機頭側），1 = 後緣
      const g = new THREE.LatheGeometry(pts, 48); g.rotateX(Math.PI / 2);      // 軸改成 +Z（模型的機尾方向）
      GameView.coneGeo = g;
    }
    // 第 42 版重做（使用者的參考圖）：原本只有一層薄薄的半透明錐面（邊緣亮、中間幾乎透明），看起來像玻璃罩。
    //   現在：① 錐面改成濃的白色水氣（正面也不透明，前後緣柔和、帶一點不規則的雲絮）② 裡面再套一層，疊出厚度
    //   ③ 錐口一圈柔邊的白色水氣盤（從後面、側後看到的那一片白）④ 機尾後方三道一圈一圈往後擴散、淡出的壓力波環
    const mat = new THREE.ShaderMaterial({
      uniforms: { uI: { value: 0 }, uT: { value: 0 }, uD: { value: 1 } },
      vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalMatrix * normal; vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uI; uniform float uT; uniform float uD; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
        void main(){
          float u = vUv.y, a = vUv.x;
          float puff = n2(vec2(a*14.0, u*2.2 - uT*2.5))*0.6 + n2(vec2(a*37.0 + 3.1, u*5.0 - uT*5.0))*0.4;
          float edge = smoothstep(0.0, 0.22, u + (puff-0.5)*0.12) * (1.0 - smoothstep(0.66, 1.0, u + (puff-0.5)*0.3));
          // 水氣是一團霧，不是玻璃罩：側面看過去的輪廓（視線貼著錐面的地方）要淡掉，才不會描出一圈硬邊
          float facing = abs(dot(normalize(vN), normalize(vV)));
          float al = uI * uD * edge * (0.12 + 0.88*smoothstep(0.0, 0.55, facing)) * (0.7 + 0.3*puff);
          vec3 col = mix(vec3(0.86, 0.90, 0.96), vec3(1.0), 0.45 + 0.55*puff);
          gl_FragColor = vec4(col, clamp(al, 0.0, 0.96));
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(GameView.coneGeo, mat);
    const an = ac.def.visualEffectsAnchors, half = Math.max(...an.wingtips.map((w) => Math.abs(w[0])), 4), zt = an.wingtips.length ? an.wingtips[0][2] : 2;
    const L = half * 1.05;
    mesh.scale.set(half * 0.92, half * 0.92, L); mesh.position.set(0, 0.2, zt + 0.6 - L);      // 前緣在座艙後方，後緣在翼尖稍後，寬度略小於翼展
    regFx(mesh, 2); mesh.frustumCulled = false; mesh.visible = false;
    // 內層（同一個材質，縮小一點）
    for (const [sc, zl, z0] of [[0.78, 0.9, 0.08], [0.55, 0.78, 0.18]]) { const inner = new THREE.Mesh(GameView.coneGeo, mat); inner.scale.set(sc, sc, zl); inner.position.z = z0; inner.frustumCulled = false; regFx(inner, 2.01); mesh.add(inner); }
    // 水氣盤與壓力波環：面向機軸的圓片（座標是錐的單位：半徑 1 = 錐口，z 1 = 錐口的位置）
    if (!GameView.discGeo) GameView.discGeo = new THREE.PlaneGeometry(2, 2);
    const disc = (kind: number) => {
      const dm = new THREE.ShaderMaterial({
        uniforms: { uA: { value: 0 }, uK: { value: kind }, uT: { value: 0 } },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `uniform float uA; uniform float uK; uniform float uT; varying vec2 vUv;
          float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
          float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
          void main(){
            vec2 q = vUv*2.0 - 1.0; float r = length(q);
            float nz = n2(q / max(r, 1e-3) * 2.2 + vec2(10.0 + r*4.0 - uT*2.0, 3.0));      // 用方向向量取雜訊（用角度會在 ±π 有一條接縫）
            float a = uK < 0.5 ? smoothstep(0.16, 0.62, r + (nz-0.5)*0.12) * (1.0 - smoothstep(0.74, 1.0, r + (nz-0.5)*0.16))
                               : exp(-((r - 0.84) / 0.085) * ((r - 0.84) / 0.085)) * (0.7 + 0.3*nz);      // 不用 pow（負的底數在部分手機顯示卡上是 NaN）
            gl_FragColor = vec4(0.97, 0.98, 1.0, clamp(uA * a, 0.0, 0.95));
          }`,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
      });
      const dmesh = new THREE.Mesh(GameView.discGeo!, dm); dmesh.frustumCulled = false; regFx(dmesh, 2.02); mesh.add(dmesh);
      return { m: dmesh, mat: dm };
    };
    const skirt = disc(0); skirt.m.position.z = 0.88; skirt.m.scale.set(1.12, 1.12, 1);
    const rings = [disc(1), disc(1), disc(1)];
    mesh.userData.cone = { skirt, rings };
    m.group.add(mesh);
    c = { mesh, mat }; this.cones.set(ac.id, c);
    return c;
  }
  private static discGeo: THREE.BufferGeometry | null = null;
  private updateCone(ac: Aircraft, m: AircraftModel, t: number) {
    const mach = ac.state.speed / 340, b = ac.boomT;
    const pre = clamp((mach - 0.96) / 0.04, 0, 1) * (mach < 1.0 ? 0.35 : 0);
    const burst = b < 0.12 ? b / 0.12 : Math.max(0, 1 - (b - 0.12) / 3.9);      // 第 41.47 版：淡出時間 3 倍（1.3 → 3.9 秒）
    const I = ac.active && m.group.visible ? Math.max(pre, burst) : 0;
    let c = this.cones.get(ac.id);
    if (I <= 0.005) { if (c) c.mesh.visible = false; return; }
    if (!c) c = this.coneMesh(ac, m);
    c.mesh.visible = true; c.mat.uniforms.uI.value = I; c.mat.uniforms.uT.value = t;
    // 水氣盤跟著錐一起濃淡；壓力波環只在突破音障之後出現：一圈接一圈從錐口往後退、放大、淡出
    const X = c.mesh.userData.cone as { skirt: { m: THREE.Mesh; mat: THREE.ShaderMaterial }; rings: { m: THREE.Mesh; mat: THREE.ShaderMaterial }[] } | undefined;
    if (X) {
      X.skirt.mat.uniforms.uA.value = I * 0.9; X.skirt.mat.uniforms.uT.value = t;
      const rI = burst;
      X.rings.forEach((r, i) => {
        // 第 42.24 版（使用者：自己的音爆炸了三次）：三圈壓力波環原本一直循環，看起來像第二、第三爆；改成只出現一圈、只擴散一次
        const ph = clamp(b / 3.9, 0, 1);
        r.m.visible = i === 0 && rI > 0.01;
        r.m.position.z = 1.05 + 2.6 * ph; const s = 1.05 + 1.15 * ph; r.m.scale.set(s, s, 1);
        r.mat.uniforms.uA.value = rI * 0.6 * (1 - ph) * Math.min(1, ph * 7); r.mat.uniforms.uT.value = t;
      });
    }
  }

  /**
   * 第 41.47 版：電漿匿蹤的機身——消失期間整架飛機泛白金色光（約 0.5 秒淡入、0.7 秒淡出）。
   *   這架飛機第一次用到時把材質各複製一份（不影響同機種的其他飛機），之後只改自發光的強度。
   */
  private plasmaMats = new Map<number, { mats: THREE.MeshStandardMaterial[]; k: number; shell: THREE.Group; shellMat: THREE.ShaderMaterial }>();
  /** 合併整架飛機的網格成一份平滑法線的幾何（位置量化到 1 公分合併頂點，法線取相鄰面法線的面積加權和） */
  private static shellGeometry(root: THREE.Object3D, inv: THREE.Matrix4) {
    const key = new Map<string, number>(); const P: number[] = []; const N: number[] = []; const I: number[] = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), mtx = new THREE.Matrix4();
    const hasProxy = !!root.getObjectByName('__proxy');
    const vid = (v: THREE.Vector3) => { const k = Math.round(v.x * 100) + ',' + Math.round(v.y * 100) + ',' + Math.round(v.z * 100); let i = key.get(k); if (i === undefined) { i = P.length / 3; key.set(k, i); P.push(v.x, v.y, v.z); N.push(0, 0, 0); } return i; };
    root.traverse((o) => {
      const me = o as THREE.Mesh; if (!me.isMesh || me.name === 'plasmaShell') return;
      if (hasProxy ? !me.userData.proxy : !(me.material as any)?.isMeshStandardMaterial) return;      // 第 44.07 版：有粗略外形就只用它
      let vis = true; for (let q: THREE.Object3D | null = me; q && q !== root; q = q.parent) if (!q.visible) { vis = false; break; } if (!vis) return;
      const g = me.geometry, pos = g.attributes.position as THREE.BufferAttribute; if (!pos) return;
      mtx.multiplyMatrices(inv, me.matrixWorld);
      const idx = g.index, n = idx ? idx.count : pos.count;
      for (let t = 0; t + 2 < n; t += 3) {
        const ia = idx ? idx.getX(t) : t, ib = idx ? idx.getX(t + 1) : t + 1, ic = idx ? idx.getX(t + 2) : t + 2;
        a.fromBufferAttribute(pos, ia).applyMatrix4(mtx); b.fromBufferAttribute(pos, ib).applyMatrix4(mtx); c.fromBufferAttribute(pos, ic).applyMatrix4(mtx);
        const A = vid(a), B = vid(b), C = vid(c); if (A === B || B === C || A === C) continue;
        const fn = new THREE.Vector3().subVectors(c, b).cross(a.clone().sub(b));      // 面積加權
        for (const v of [A, B, C]) { N[v * 3] += fn.x; N[v * 3 + 1] += fn.y; N[v * 3 + 2] += fn.z; }
        I.push(A, B, C);
      }
    });
    for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); geo.setIndex(I);
    return geo;
  }
  private static PLASMA = new THREE.Color(1.0, 0.82, 0.5);
  private updatePlasma(ac: Aircraft, m: AircraftModel, dt: number) {
    let e = this.plasmaMats.get(ac.id);
    const want = ac.cloakT > 0 ? 1 : 0;
    if (!e) {
      if (!want) return;
      e = this.ensurePlasma(ac, m);
    }
    this.stepPlasma(e, want, dt);
  }
  private ensurePlasma(ac: Aircraft, m: AircraftModel) {
    let e = this.plasmaMats.get(ac.id);
    if (!e) {
      const mats: THREE.MeshStandardMaterial[] = [], seen = new Map<THREE.Material, THREE.Material>();
      m.group.traverse((o) => {
        const me = o as THREE.Mesh; if (!me.isMesh || !me.material || Array.isArray(me.material)) return;
        const src = me.material as THREE.MeshStandardMaterial; if (!(src as any).isMeshStandardMaterial || (src as any).userData?.glass) return;
        let c = seen.get(src) as THREE.MeshStandardMaterial | undefined;
        if (!c) { c = src.clone(); c.onBeforeCompile = src.onBeforeCompile; c.customProgramCacheKey = src.customProgramCacheKey; c.userData = { ...src.userData, base: c.emissive.clone(), baseI: c.emissiveIntensity }; seen.set(src, c); mats.push(c); }
        me.material = c;
      });
      // 第 41.48 版：外層的亮金色電漿殼（比機身大 20%）：同一份幾何、加成混合、邊緣（掠射角）最亮，表面有流動的閃爍
      const shellMat = new THREE.ShaderMaterial({
        uniforms: { uI: { value: 0 }, uT: { value: 0 }, uD: { value: 1 } },
        vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP;
          uniform float uD;
          void main(){ vec3 p = position + normal * uD; vec4 mv = modelViewMatrix * vec4(p,1.0); vN = normalize(normalMatrix * normal); vV = -mv.xyz; vP = position; gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform float uI; uniform float uT; varying vec3 vN; varying vec3 vV; varying vec3 vP;
          float h(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
          float n3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
            return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y), mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y), f.z); }
          void main(){
            float fr = 1.0 - abs(dot(normalize(vN), normalize(vV)));
            float flow = n3(vP * 1.6 + vec3(0.0, uT * 1.3, uT * 2.2)) * 0.6 + n3(vP * 4.0 - vec3(uT * 2.0)) * 0.4;
            float a = uI * (0.2 + 0.8 * pow(fr, 1.6)) * (0.65 + 0.6 * flow);
            gl_FragColor = vec4(mix(vec3(1.0, 0.76, 0.22), vec3(1.0, 0.93, 0.6), flow * fr), clamp(a, 0.0, 0.9));
          }`,
        transparent: true, depthWrite: false, side: THREE.FrontSide, toneMapped: false,
      });
      // 殼的幾何：把整架飛機（當下可見的網格）合成一份、相同位置的頂點合併並取平滑法線，再在著色器裡沿法線往外推，
      //   形成包住整架飛機、不會裂開的一層殼；外推量 = 機身最長尺寸的 10%（前後各 10%，整體約大 20%）
      m.group.updateMatrixWorld(true);
      const inv = new THREE.Matrix4().copy(m.group.matrixWorld).invert();
      //   先畫一次只寫深度（不出顏色），再畫顏色：殼自己重疊的好幾層只會看到最外面那一層，不會疊成一團實心的金色
      const geo = GameView.shellGeometry(m.group, inv);
      geo.computeBoundingBox(); const bs = geo.boundingBox!.getSize(new THREE.Vector3());
      shellMat.uniforms.uD.value = 0.1 * Math.max(bs.x, bs.y, bs.z);
      const depthMat = new THREE.ShaderMaterial({ uniforms: { uD: shellMat.uniforms.uD },
        vertexShader: `uniform float uD; void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * uD, 1.0); }`,
        fragmentShader: `void main(){ gl_FragColor = vec4(0.0); }`, colorWrite: false, transparent: true });
      shellMat.depthFunc = THREE.LessEqualDepth;
      const shell = new THREE.Group(); shell.name = 'plasmaShell';
      const pre = new THREE.Mesh(geo, depthMat); pre.name = 'plasmaShell'; regFx(pre, 3); pre.frustumCulled = false;
      const col = new THREE.Mesh(geo, shellMat); col.name = 'plasmaShell'; regFx(col, 4); col.frustumCulled = false;
      shell.add(pre, col); shell.visible = false; m.group.add(shell);
      shell.userData.depthMat = depthMat; shell.userData.geo = geo;
      e = { mats, k: 0, shell, shellMat }; this.plasmaMats.set(ac.id, e);
    }
    return e;
  }
  private stepPlasma(e: { mats: THREE.MeshStandardMaterial[]; k: number; shell: THREE.Group; shellMat: THREE.ShaderMaterial }, want: number, dt: number) {
    const prev = e.k;
    e.k += (want - e.k) * Math.min(1, dt / (want ? 0.5 : 0.7));
    e.shell.visible = e.k > 0.01; e.shellMat.uniforms.uI.value = e.k; e.shellMat.uniforms.uT.value += dt;
    if (Math.abs(e.k - prev) < 1e-4 && (e.k < 0.002 || e.k > 0.998)) return;
    const flick = 0.9 + 0.1 * Math.sin(performance.now() * 0.03);
    for (const c of e.mats) {
      c.emissive.copy(c.userData.base).lerp(GameView.PLASMA, e.k);
      c.emissiveIntensity = (c.userData.baseI ?? 1) * (1 - e.k) + 2.4 * e.k * flick;
    }
  }

  private explode(e: any) {
    if (e.mpbm) { this.fx.mpbm(e.pos, e.mpbm); return; } if (e.blue) { this.fx.explosionBlue(e.pos, e.size); return; }
    const S = e.size * (e.missile ? COMMON.boomMissile : COMMON.boomAircraft);
    // 45.58（使用者：隧道內的爆炸不會冒出隧道外，頂多從洞口冒出去）：觀音山隧道裡的爆炸（動畫直徑 80 m × 大小）裝不進 30 m 高的斷面，
    //   改成幾團小爆炸沿著隧道往兩頭推開（火球被隧道擠成長條），高度放在斷面中間
    const tn = terrainMap() === 'D03' ? tunnelInside(e.pos.x, e.pos.y, e.pos.z, true, 2) : null;
    if (tn) {
      const H = tn.ceil - tn.deck, s1 = Math.min(S, H / 95), n = Math.max(1, Math.min(7, Math.round(S / s1)));
      const y = Math.max(tn.deck + 0.42 * H * 0.6, Math.min(tn.deck + H * 0.42, e.pos.y));
      for (let i = 0; i < n; i++) {
        const o = n === 1 ? 0 : (i - (n - 1) / 2) * H * 0.55, x = e.pos.x + tn.dx * o, z = e.pos.z + tn.dz * o;
        const t2 = tunnelInside(x, y, z, true, 0);
        if (!t2 && i) continue;      // 推出洞口外的那一團：由洞口那一團代表
        const T = t2 || tn, L = Math.max(-T.hw * 0.4, Math.min(T.hw * 0.4, T.lat));
        this.fx.explosion(_p.set(t2 ? t2.cx - t2.dz * L : x, y, t2 ? t2.cz + t2.dx * L : z), s1 * (1 - 0.25 * Math.abs(i - (n - 1) / 2) / Math.max(1, n / 2)));
      }
      return;
    }
    // 46.77（導演：建築不要再冒黑煙）：打在建築（城市建築、外圈、細部區、地標、101：terrainHeight 含建築）上的爆炸，煙改成 2 淺灰：1 中灰
    this.fx.bldSmoke = !e.mpbm && bldAt(e.pos); try { this.fx.explosion(e.pos, S); } finally { this.fx.bldSmoke = false; }
  }
  /** 飛彈的模型＋尾焰＋噴口光暈（第 44.36 版抽出來：出擊預熱也建一份，第一次發射不必現場編譯著色器） */
  buildMissileMesh(ground = false): THREE.Group {
        // 第 41.6 版：飛彈用 AIM-9 的模型（實際尺寸約 3 公尺；地對空飛彈大一點）。模型還沒載入時用原本的圓柱
        const glb = gltfInstance('aim9');
        const body: THREE.Object3D = glb || new THREE.Mesh(this.missileGeo, this.missileMat);
        if (glb && ground) glb.scale.setScalar(1.3);
        // 第 41.10 版：彈體尾端加上火箭馬達的火焰（兩層錐形、加色混合，引擎燃燒時才出現）。
        // 原本只靠粒子表現火光；作弊「停止所有物件」把飛彈凍結時，粒子在同一點越疊越多，只看得到一顆白球。
        const mesh = new THREE.Group(); mesh.add(body);
        body.updateMatrixWorld(true);
        const bb = new THREE.Box3().setFromObject(body), tail = isFinite(bb.min.z) ? bb.min.z : -2.6, rad = isFinite(bb.max.x) ? Math.max(0.12, (bb.max.x - bb.min.x) * 0.12) : 0.3;
        const flame = new THREE.Group(); flame.position.z = tail; flame.name = 'flame';
        const outer = new THREE.Mesh(this.flameGeo, this.flameOuter); outer.scale.set(rad * 2.2, rad * 2.2, 1);
        const inner = new THREE.Mesh(this.flameGeo, this.flameInner); inner.scale.set(rad * 1.2, rad * 1.2, 0.55);
        const glow = new THREE.Sprite(this.glowMat); glow.scale.setScalar(rad * 11);      // 噴口（彈體尾端）的光暈
        flame.add(outer, inner, glow); mesh.add(flame);
        mesh.traverse((o) => o.layers.enable(2));      // 圖層 2：飛彈也會出現在海面倒影裡
        return mesh;
  }
  handleEvent(e: SimEvent) {
    FX_TAG.cur = 1; try { this.stingray.handleEvent(e); } finally { FX_TAG.cur = 0; }
    switch (e.type) {
      // 第 45.29 版：淡水河口保衛戰（Hastur）的特效
      case 'm3Pulse' as any: { const ac = (e as any).ac as Aircraft; this.fx.sonicBoom(ac.pos, ac.state.fwd, ac.state.vel, 2.2); break; }
      case 'm3Shield' as any: { this.fx.sparks((e as any).pos, 10, 60, 0.5, 0); break; }
      // 45.31：建築、橋倒塌：一團爆炸、地面一圈塵土，之後冒 14 秒黑煙
      case 'bldCollapse' as any: {
        const p = (e as any).pos as THREE.Vector3, sz = (e as any).size as number;
        // 46.73（實機：101 上半截落地約 22 秒時，落點出現兩大團黑色不透明、邊緣一顆顆圓球的煙）：那是被 101 壓垮的城市建築（DESTRUCT.crush，每節最多 3 棟）
        //   各自發的 bldCollapse：一般建築倒塌的爆炸動畫（黑色逐格煙球）＋黑煙柱＋黑煙尾。壓垮的不是炸毀的：不放爆炸、不放黑煙，改成米灰／土黃粉塵（貼地最濃、往外擴散）
        if ((e as any).crush) {
          const S = Math.max(0.6, sz);
          for (let i = 0; i < 16; i++) {
            const a = (i + Math.random()) / 16 * 6.283, sp = rand(10, 22) * Math.sqrt(S), s0 = rand(16, 26) * S, c = bldSmoke();
            this.fx.skirt.emit(_p.set(p.x + Math.cos(a) * 8 * S, p.y + s0 * 0.3, p.z + Math.sin(a) * 8 * S), Math.cos(a) * sp, rand(0.5, 3), Math.sin(a) * sp, rand(9, 13), s0, rand(70, 110) * S, c[0], c[1], c[2], rand(0.42, 0.56), 0.8, 0.3);
          }
          this.collapses.push({ p: p.clone(), sz, t: 0, dust: true });
          this.collapseFx.start(DESTRUCT.foot((e as any).slot ?? -1), p, sz, true);
          break;
        }
        this.fx.softSmoke = !SMOKE_AB.old; this.fx.bldSmoke = true; try { this.fx.explosion(p.clone().setY(p.y + 6 * sz), 1.1 * sz); } finally { this.fx.softSmoke = false; this.fx.bldSmoke = false; }
        for (let i = 0; i < 18; i++) { const a = i / 18 * 6.283, v = rand(10, 22) * Math.sqrt(sz), c = bldSmoke(); this.fx.smoke.emit(_p.set(p.x + Math.cos(a) * 6 * sz, p.y + 2, p.z + Math.sin(a) * 6 * sz), Math.cos(a) * v, rand(1, 4), Math.sin(a) * v, rand(3.5, 5.5), 6 * sz, 26 * sz, c[0], c[1], c[2], 0.6, 1.2, 1.5); }      // 46.77：灰煙 2：1（不再是褐灰）
        // 46.68：101 的倒塌特效由 CollapseFx 自己照 T101F 的時間放（核爆不發事件也要有）；黑煙尾放在塔底（爆點在半空，塔倒走之後煙會浮在空中）
        if ((e as any).slot === T101F.slot && T101F.slot >= 0) { this.collapses.push({ p: new THREE.Vector3(T101F.ox, T101F.oy + 4, T101F.oz), sz, t: 0, dust: true }); break; }
        this.collapses.push({ p: p.clone(), sz, t: 0 });
        this.collapseFx.start(DESTRUCT.foot((e as any).slot ?? -1), p, sz);      // 45.79：倒下過程的碎片與瓦礫粉塵
        break;
      }
      case 'm3Ys' as any: { if ((e as any).on && (e as any).pos) this.fx.shock((e as any).pos, 2.5); break; }
      case 'spawn': {
        const ac: Aircraft = e.aircraft;
        if (!this.models.has(ac.id)) { const m = this.takePooled(ac) || buildAircraftModel(ac.def, ac.faction, ac.loadout.paint); m.group.visible = false; this.root.add(m.group); this.models.set(ac.id, m); this.prebuild(ac, m); this.onNewModel?.(m.group); }      // 第 45.03 版：背景先編譯著色器
        break;
      }
      case 'explosion': FX_TAG.cur = e.anzu ? 1 : 0; try { this.explode(e); } finally { FX_TAG.cur = 0; } break;
      case 'gunHit': if ((e as any).target?.isPlayer) this.fx.sparkOn(e.pos, (e as any).target.state.vel); else this.fx.spark(e.pos); break;      // 第 44.02 版：打在玩家機身上的火花跟著機身走
      case 'rail': this.fx.railShot(e.pos, e.dir); break;
      case 'sonicBoom': {
        { const ac0: any = e.ac, T = performance.now() / 1000; if (ac0._boomVis !== undefined && T - ac0._boomVis < 3) break; ac0._boomVis = T; }      // 第 42.24 版：同一架 3 秒內只出一次視覺
        const ac: Aircraft = e.ac, S = clamp(ac.radius / 8, 0.6, 1.6) * COMMON.boomScale;
        this.fx.sonicBoom(e.pos, e.dir, e.vel, S, ac.pos);
        break;
      }
      case 'splash': this.fx.splash(e.pos); break;
      case 'launch': {
        const om = this.models.get((e.owner as any)?.id); if (om?.onLaunch && (e.owner as any)?.def?.gltf) om.onLaunch();      // 46.xx：F-35 打開彈艙門
        const mesh = this.buildMissileMesh(!!(e.owner as any).ground);
        this.root.add(mesh); this.missiles.set(e.missile.id, mesh);
        break;
      }
      case 'missileEnd': {
        const mesh = this.missiles.get(e.missile.id);
        if (mesh) { this.root.remove(mesh); this.missiles.delete(e.missile.id); }
        break;
      }
      case 'destroyed': {
        const v: Aircraft = e.victim;
        if ((v as any).bossPart) break;
        if ((v as any).ground) { this.fx.explosion(e.pos, 1.6 * COMMON.boomAircraft); this.ground.onDestroyed(v as any); break; }
        const m = this.models.get(v.id);
        this.fx.explosion(e.pos, 2.4 * COMMON.boomAircraft);
        if (m) {
          this.models.delete(v.id);
          this.wrecks.push({ model: m, pos: e.pos.clone(), vel: e.vel.clone().multiplyScalar(0.8), spin: new THREE.Vector3(rand(-1.5, 1.5), rand(-0.6, 0.6), rand(-3, 3)), age: 0 });
        }
        break;
      }
    }
  }

  private collapses: { p: THREE.Vector3; sz: number; t: number; dust?: boolean }[] = [];
  collapseFx: CollapseFx;
  update(sim: Sim, dt0: number, hidePlayer: boolean, cam: THREE.Vector3) {
    this.collapseFx.update(sim.cheats.freezeAll ? 0 : dt0);
    if (this.collapses.length) for (let i = this.collapses.length - 1; i >= 0; i--) {
      const c = this.collapses[i]; c.t += dt0;
      if (c.t > 14) { this.collapses.splice(i, 1); continue; }
      // 46.72（導演：101 倒完是兩大團黑煙，要的是米灰／黃白的建築粉塵）：101 的塔底煙尾改成粉塵為主（米灰、半透明、往外擴散），
      //   黑煙只剩起火點的小團（約一成、小顆、淡）
      if (c.dust) {
        if (Math.random() < dt0 * 14 * (1 - c.t / 16)) {
          const a = rand(0, 6.283), r = rand(0, 30);
          _p.set(c.p.x + Math.cos(a) * r, c.p.y + rand(2, 12), c.p.z + Math.sin(a) * r);
          const sp = rand(3, 9), k = bldSmoke();      // 46.77：不再有黑煙小團；2 淺灰：1 中灰
          this.fx.smoke.emit(_p, Math.cos(a) * sp, rand(1, 3), Math.sin(a) * sp, rand(4, 6), rand(8, 14), rand(40, 70), k[0], k[1], k[2], rand(0.16, 0.26), 0.9, 1.5);
        }
        continue;
      }
      // 45.56（導演：打壞的黑煙太濃太黑，要混一些灰煙）：約一半是灰煙（0.38～0.55、較淡），黑煙也調淡一點（0.12 → 0.17、不透明度 0.7 → 0.55）；火光照舊
      if (SMOKE_AB.old) {
        if (Math.random() < dt0 * 14 * (1 - c.t / 16)) {
          _p.set(c.p.x + rand(-5, 5) * c.sz, c.p.y + 3 + rand(0, 6) * c.sz, c.p.z + rand(-5, 5) * c.sz);
          const heavy = c.t < 8, k = bldSmoke();      // 46.77：不再有黑煙
          this.fx.smoke.emit(_p, rand(-3, 3), rand(-3, 3), rand(-3, 3), heavy ? 2.6 : 1.6, 3, heavy ? 16 : 9, k[0], k[1], k[2], heavy ? 0.5 : 0.4, 1, 3);
        }
        continue;
      }
      // 45.97（導演：倒塌黑煙濃度降 40%、數量減 20%，再加入濃淡不一的灰煙）：黑煙與灰煙分開發射
      //   46.77（導演：建築不要再冒黑煙，灰煙 2：1、淺灰跟中灰）：兩份都改成 bldSmoke 的顏色（顆數、不透明度照舊）
      //   ROG 實測（f318a3f3）：灰煙是「另外加上去」的，總顆數反而比原本多，9 秒時還是一顆實心的黑圓球。
      //   改成：原本的灰煙那一份照舊（顆數不變），只把它改成濃淡、大小不一；黑煙那一份顆數 ×0.8、不透明度 ×0.6 → 總顆數比原本少
      const R = 14 * (1 - c.t / 16), heavy = c.t < 8, blackShare = heavy ? 0.55 : 0.3;
      if (Math.random() < dt0 * R * blackShare * 0.8) {
        _p.set(c.p.x + rand(-5, 5) * c.sz, c.p.y + 3 + rand(0, 6) * c.sz, c.p.z + rand(-5, 5) * c.sz);
        const k = bldSmoke(); this.fx.smoke.emit(_p, rand(-3, 3), rand(-3, 3), rand(-3, 3), heavy ? 2.6 : 1.6, 3, heavy ? 16 : 9, k[0], k[1], k[2], (heavy ? 0.55 : 0.4) * 0.6, 1, 3);
        if (heavy && Math.random() < 0.4) this.fx.fire.emit(_p, rand(-4, 4), rand(-4, 4), rand(-4, 4), 0.25, 5, 2, 1, 0.55, 0.15, 0.9, 1);
      }
      if (Math.random() < dt0 * R * (1 - blackShare)) {
        _p.set(c.p.x + rand(-5, 5) * c.sz, c.p.y + 3 + rand(0, 6) * c.sz, c.p.z + rand(-5, 5) * c.sz);
        const k = bldSmoke();
        this.fx.smoke.emit(_p, rand(-4, 4), rand(-3, 3), rand(-4, 4), heavy ? 2.6 : 1.6, 3, (heavy ? 16 : 9) * rand(0.9, 1.4), k[0], k[1], k[2], rand(0.12, 0.38), 1, 3);
      }
    }
    // 第 44.27 版（使用者指定：ANZU 的 CIWS 發射端要有一顆藍色光球，不是一條雷射憑空出現）：每一道 CIWS 雷射的起點畫一顆電漿光球
    this.swView.render(sim.sw, sim.time, sim.s2 && sim.s2.lasers.length ? (dl) => {
      for (const l of sim.s2!.lasers) {
        const rem = l.until - sim.time; if (rem <= -0.25) continue;
        const k = rem > 0 ? 1 : 1 + rem / 0.25, fl = 0.9 + 0.1 * Math.sin(sim.time * 53 + l.s.x);
        dl.flip(l.s, 70 * k, 'bloom', 0, 0x2f7bff, 0.55 * k, 0, 1.2);
        dl.flip(l.s, 34 * fl * (0.8 + 0.2 * k), 'plasma', sim.time * 30 + l.s.z * 0.01, 0x9fc4ff, k, sim.time * 1.7, 2.2);
        dl.flip(l.s, 14 * k, 'bloom', 0, 0xffffff, 0.9 * k, 0, 2.5);
        dl.flip(l.s, 90 * k, 'streak', 0, 0x5f9dff, 0.45 * k, 0, 1.5);
      }
    } : undefined);      // 第 44.19 版
    // 第 42.15 版：作弊「停止所有物件」時，特效（粒子、尾跡、殘骸、Stingray 的演出）都用 dt = 0（凍結）；被凍結的飛機也不再冒煙、噴尾焰粒子
    const dt = sim.cheats.freezeAll ? 0 : dt0;
    const fx = this.fx, t = sim.time;
    PERF.pb('view.aircraft');      // 第 43.91 版：效能錄製
    fx.plumeN = 0;
    for (const ac of sim.aircraft) {
      const m = this.models.get(ac.id);
      if (!m) continue;
      // 肉眼可見距離（預設 60,000 ft）：太遠的飛機不畫出來；HUD 是否察覺另計
      m.group.visible = ac.active && !(hidePlayer && ac.isPlayer) && (ac.isPlayer || ac.pos.distanceToSquared(cam) <= (COMMON.visualRangeFt * 0.3048) ** 2) && !m.group.userData.jit;      // 第 45.03 版：著色器還在背景編譯中就先不畫
      if (!ac.active) continue;
      m.group.position.copy(ac.pos);
      // 畫面上的機身姿態 = 實際姿態 + High-G 的視覺俯仰（繞機體橫軸）
      _vq.copy(ac.state.quat);
      if (Math.abs(ac.state.visPitch) > 1e-4) _vq.multiply(_vx.setFromAxisAngle(_X, ac.state.visPitch));
      m.group.quaternion.copy(_vq);
      const dA = sim.frozen(ac) ? 0 : dt0;      // 自己的飛機照常（只有被凍結的才停）
      m.update(ac.state, dA, t);
      this.updateCone(ac, m, t);
      if (ac.plasma) this.updatePlasma(ac, m, dA);
      if (dA <= 0) continue;
      const s = ac.state, sc = ac.def.scale, an = ac.def.visualEffectsAnchors;
      // 受損煙霧
      const dmg = ac.damagePct;
      if (dmg >= 45 && Math.random() < (dmg >= 75 ? 0.9 : 0.45)) {
        _p.set(an.engines[0][0], an.engines[0][1], an.engines[0][2] - 2).multiplyScalar(sc).applyQuaternion(_vq).add(ac.pos);
        fx.damageSmoke(_p, dmg >= 75);
      }
      // 低空掠海：海面激起水花（只在海上）
      // 第 41 版：水花出現在機體後方的海面並留在原地（世界座標，和鏡頭無關）；所有飛機、敵我都有
      if (dt > 0 && ac.pos.y < 61 && !TERRAIN.flat && terrainHeight(ac.pos.x, ac.pos.z) <= 0.01) fx.spray(ac.pos, s.vel, s.speed, ac.pos.y, dt);
      // ---- 翼尖渦流的凝結尾跡（第 41.14 版依物理重做）
      // 成因：翼尖渦流的中心壓力驟降、空氣絕熱膨脹降溫到露點以下，水氣凝結成白色的細線。渦流強度（環量）正比於「這一側機翼的升力」，
      // 所以決定因素是每一側機翼各自的升力，以及空氣多潮濕：
      //   - 拉桿（過載大）：兩側升力都大 → 兩條；
      //   - 滾轉：副翼讓上升那一側的機翼（往右滾是左翼）升力暴增，另一側減少 → 只有一側拉出彩帶；
      //     副翼產生的升力差和動壓（½ρV²）成正比，所以飛得越快、越低（空氣越密），滾轉時的彩帶越明顯；
      //   - 高速低空的高動壓：同樣的過載下翼尖附近的壓降更大，門檻降低；潮濕的天氣（陰天、雨天）更容易出現，高空空氣乾，較難出現；
      //   - 低速（PSM、失速邊緣）時流過機翼的空氣不夠快，不會出現。
      // ---- 第 43 版：演出用的引擎凝結尾（腳本 cutscenes；Aircraft.cineFx）：每具引擎後方一道白色的長尾，約 6 秒才散。
      //   第一次開始時，沿著目前的航向往回補上 prewarm 的份量（等於已經飛了一段），切到鏡頭時尾巴已經是完整的長度
      const cf = ac.cineFx > t;
      if (cf) {
        const L = 6, s0 = 1.1 * sc, s1 = 7.5 * sc, al = 0.3;
        const fill = !(ac as any).cineFilled;
        if (fill) (ac as any).cineFilled = true;
        for (const en of an.engines) {
          _p.set(en[0], en[1], en[2] + 4).multiplyScalar(sc).applyQuaternion(_vq).add(ac.pos);
          if (fill) {
            const step = 4 / Math.max(50, s.speed);
            for (let tau = step; tau < L; tau += step) { const k = tau / L; _v2.copy(_p).addScaledVector(s.vel, -tau); fx.smoke.emit(_v2, 0, 0, 0, L - tau, s0 + (s1 - s0) * k, s1, 1, 1, 1, al * (1 - 0.3 * k), 1.5); }
          }
          const n = Math.min(6, Math.ceil(s.speed * dA / 3));
          for (let j = 0; j < n; j++) { _v2.copy(_p).addScaledVector(s.vel, -dA * j / n); fx.smoke.emit(_v2, rand(-0.3, 0.3), rand(-0.3, 0.3), rand(-0.3, 0.3), L, s0, s1, 1, 1, 1, al, 1.5); }
        }
      }
      const hum = fx.humidity, nG = Math.abs(s.g);
      const rho = Math.exp(-Math.max(0, ac.pos.y) / 8500);
      const qn = clamp(rho * (s.speed / 230) ** 2, 0, 2.2);                                // 動壓（以海平面 450 kt 為 1）
      const spd = clamp((s.speed - 120) / 80, 0, 1);
      const dry = clamp((ac.pos.y - 6000) / 6000, 0, 0.5);                                 // 高空空氣乾
      const wet = clamp(hum - dry, 0.4, 1.3);
      const th = ac.def.maxG * (0.58 - 0.12 * (wet - 1)) * (1 - 0.4 * clamp(qn - 0.5, 0, 1.2));      // 開始凝結的「單側等效過載」
      const rollG = s.ctlRoll * 5.5 * qn;                                                   // 副翼造成的單側升力差（以過載表示）
      const base = clamp((qn - 1.05) / 0.6, 0, 1) * clamp(wet - 0.75, 0, 0.5) * 0.5;      // 低空高速、潮濕：平飛也有淡淡一縷
      const flick = 0.82 + 0.18 * Math.sin(t * 23 + ac.id * 1.7) * Math.sin(t * 7.3 + ac.id);            // 氣流擾動：濃淡不停地變
      const tipK = (sideSign: number) => {
        const gTip = Math.max(0, nG - sideSign * rollG);                                   // 往右滾（rollG > 0）：左翼（side < 0）升力增加
        const load = clamp((gTip - th) / (ac.def.maxG * 0.3), 0, 1);
        return Math.max(cf ? 0.7 * flick : 0, spd * Math.max(load, s.highG && nG > 3 ? 0.55 : 0, base) * clamp(wet, 0.6, 1.3) * flick * 1.5);      // 第 43 版：演出中一定拉出翼尖尾跡      // 第 42.12 版（使用者指定）：所有飛機的翼尖彩帶明顯度 +50%
      };
      if (m.wingtips) {
        m.group.updateMatrixWorld(true);
        m.wingtips.forEach((o, wi) => { o.getWorldPosition(_p); _v2.subVectors(_p, ac.pos); fx.trail(ac.id * 4 + wi, _p, tipK(Math.sign(_v2.dot(s.right)) || 1)); });
      } else an.wingtips.forEach((w, wi) => {
        _p.set(w[0], w[1], w[2]).multiplyScalar(sc).applyQuaternion(_vq).add(ac.pos);
        fx.trail(ac.id * 4 + wi, _p, tipK(Math.sign(w[0]) || 1));
      });
      // ---- 機翼上方的凝結雲：由攻角與空速驅動，貼著機翼、跟著飛機一起走，攻角越大越濃；低速（例如 PSM）幾乎沒有。
      // 第 40.7 版：濃度與範圍加強到約三倍；第 41.18 版：一般拉桿、氣動負荷大一點（約四成五最大過載起）就會出現，High-G 時最大最明顯
      // 46.xx（導演：「要改回原本的煙霧效果，只加大覆蓋範圍」）：46.65～46.86 的翼面網格拿掉，恢復 46.64 的粒子煙團
      //   （強度公式、煙團大小 2～5.4 m、壽命、速度、顏色、不透明度照原樣，見 wingVapor.ts 的 VAPOR_PUFF／vaporStrength）。
      //   噴發點改成沿量出的整片前緣與上表面、水平尾翼、鴨翼、機身中線（models.ts 的 vapor；F-14 外翼的點掛在可動主翼上跟著後掠），
      //   強度越大噴的點越多、煙團越大（【提案】VAPOR_COVER）。顆數依每秒顆數累積（46.64 是每幀一顆，60 fps 時相同）
      const wk = VAPOR_CFG.force > 0 ? VAPOR_CFG.force : vaporStrength({ speed: s.speed, alphaDeg: s.alpha / DEG, nG, maxG: ac.def.maxG, qn, highG: !!s.highG, hum });
      if (wk > 0.05) {
        const vp = m.vapor;
        if (vp) {
          m.group.updateMatrixWorld(true);
          const scl = vaporPuffScale(wk), J = VAPOR_PUFF.jitter;
          // 47.03：紅線總顆數 = 46.87 整片在同一強度下的 1/3（強度越大整片開的排越多；只有幾個門檻，依「已開的門檻」快取）
          const lc = ((vp as any).lk ??= { L: -1, on: [...new Set(vp.list.map((e) => e.on))].sort((a, b) => a - b), k: [] as number[] });
          if (lc.L !== VAPOR_CFG.layout) { lc.L = VAPOR_CFG.layout; lc.k = lc.on.map((o: number) => vaporLineK(vp.list, o)); }
          let li = -1; while (li + 1 < lc.on.length && lc.on[li + 1] <= wk) li++;
          const lineK = li >= 0 ? lc.k[li] : 1;
          for (let i = 0; i < vp.list.length; i++) {
            const e = vp.list[i];
            if (wk < e.on || !((e.lay ?? 3) & VAPOR_CFG.layout)) { vp.acc[i] = 0; continue; }
            const P = VAPOR_PUFF[e.kind === 'body' ? 'wing' : e.kind];
            // 尾翼、鴨翼：41.28 是每幀以 0.35 + 0.65 × 強度 的機率噴一顆 → 每秒顆數乘上同一個比例
            const rate = VAPOR_CFG.amount * lineK * e.rate * (e.kind === 'elev' || e.kind === 'canard' ? 0.35 + 0.65 * Math.min(1, wk) : 1);
            let c = vp.acc[i] + rate * dA;
            const n = Math.min(2, Math.floor(c)); c -= Math.floor(c); vp.acc[i] = c;
            if (!n) continue;
            if (ac === sim.player) (window as any).__vapN = ((window as any).__vapN || 0) + n;      // 47.03 測試頁量每秒顆數用
            const a = Math.min(P.aMax, P.aK * wk * P.kk);
            for (let j = 0; j < n; j++) {
              _p.copy(e.local).applyMatrix4(e.holder.matrixWorld); _p.x += rand(-J, J); _p.z += rand(-J, J);
              fx.smoke.emit(_p, s.vel.x * 0.93 + rand(-P.vJit[0], P.vJit[0]), s.vel.y * 0.93 + rand(0, P.vJit[1]), s.vel.z * 0.93 + rand(-P.vJit[2], P.vJit[2]),
                rand(P.life[0], P.life[1]), P.s0 * scl, P.s1 * scl, 1, 1, 1, a * VAPOR_CFG.alpha, P.drag);
            }
          }
        } else for (const w of an.wingtips) {      // 量不到機翼：46.64 的備用做法（翼尖連線的內側 5 點）
          for (const f of [0.2, 0.32, 0.44, 0.56, 0.68]) {
            if (Math.random() >= VAPOR_CFG.amount) continue;
            _p.set(w[0] * f + rand(-0.3, 0.3), w[1] + 0.5, w[2] * 0.3 + rand(-0.9, 1.0)).multiplyScalar(sc).applyQuaternion(_vq).add(ac.pos);
            fx.smoke.emit(_p, s.vel.x * 0.93 + rand(-1, 1), s.vel.y * 0.93 + rand(0, 2.5), s.vel.z * 0.93 + rand(-1, 1), rand(0.2, 0.36), 2.0, 5.4, 1, 1, 1, Math.min(0.9, 0.62 * wk) * VAPOR_CFG.alpha, 0.6);
          }
        }
      }
      // 第 41.28 版：垂直尾翼上的凝結雲。垂直尾翼泡在機翼邊條（LERX）渦流裡——F/A-18、F-16 大攻角時常看到雲氣打在垂直尾翼上。
      //   （水平尾翼、鴨翼 46.xx 起沿整片翼面噴，見上面；量不到的才在這裡用中央一點）
      if (wk > 0.05 && m.vapor2) {
        m.group.updateMatrixWorld(true);
        for (const vv of m.vapor2) {
          const kk = vv.kind === 'rud' ? 0.55 : vv.kind === 'canard' ? 0.95 : 0.75;
          if (Math.random() > VAPOR_CFG.amount * (0.35 + 0.65 * Math.min(1, wk))) continue;
          vv.o.getWorldPosition(_p); _p.x += rand(-0.2, 0.2); _p.z += rand(-0.2, 0.2);
          fx.smoke.emit(_p, s.vel.x * 0.93 + rand(-1, 1), s.vel.y * 0.93 + rand(0, 2), s.vel.z * 0.93 + rand(-1, 1), rand(0.18, 0.3), 1.5, 4.2, 1, 1, 1, Math.min(0.85, 0.58 * wk * kk) * VAPOR_CFG.alpha, 0.6);
        }
      }
      // 第 41.28 版：穿音速的凝結錐（Prandtl–Glauert 雲）：約 0.93～1.05 馬赫、空氣夠潮濕時，機身中段一圈白色的錐形雲（不需要拉桿）
      {
        const a0 = 340 - 0.004 * Math.max(0, ac.pos.y), M = s.speed / a0;
        const ck = clamp(1 - Math.abs(M - 0.99) / 0.065, 0, 1) * clamp((wet - 0.7) / 0.4, 0, 1) * clamp(1.4 - ac.pos.y / 6000, 0, 1);
        if (ck > 0.05) {
          const n = Math.round((4 + 6 * ck) * VAPOR_CFG.amount);
          for (let i = 0; i < n; i++) {
            const ang = Math.random() * Math.PI * 2, rr = rand(0.85, 1.25) * (an.wingtips.length ? Math.abs(an.wingtips[0][0]) * sc * 0.42 : 4);      // 半徑約機身最粗處到半翼展的四成
            _p.copy(s.right).multiplyScalar(Math.cos(ang) * rr).addScaledVector(s.up, Math.sin(ang) * rr).add(ac.pos).addScaledVector(s.fwd, rand(-3, 0) * sc);
            fx.smoke.emit(_p, s.vel.x * 0.97, s.vel.y * 0.97, s.vel.z * 0.97, rand(0.1, 0.18), 2.2, 4.5, 1, 1, 1, 0.5 * ck * VAPOR_CFG.alpha, 0.4);
          }
        }
      }
      // 第 41.36 版：後燃器（含 High-G）噴嘴後方的熱擾動（後製畫面扭曲）：鏡頭 1.5 公里內的飛機，最多 6 道
      const hk = Math.max(s.abVis, s.highG ? 1 : 0);
      if (hk > 0.3 && fx.plumeN < 6 && (ac.isPlayer || ac.pos.distanceToSquared(cam) < 1500 * 1500)) for (const en of an.engines) {
        if (fx.plumeN >= 6) break;
        const pl = fx.plumes[fx.plumeN++];
        pl.s.set(en[0], en[1], en[2]).multiplyScalar(sc).applyQuaternion(_vq).add(ac.pos);
        pl.e.set(0, 0, 1).applyQuaternion(_vq).multiplyScalar(40 * sc).add(pl.s);
        pl.w = 2.4 * sc; pl.power = Math.min(1, hk);
      }
      // 後燃器光暈：46.66 起由尾焰網格自己的機尾光暈（Afterburner.ts 的 part 2，夜間較亮）負責，不再每幀噴一顆火焰粒子
    }
    let near = Infinity, second = Infinity;
    for (const light of this.missileLights) light.intensity = 0;
    for (const mis of sim.missiles) {
      const mesh = this.missiles.get(mis.id);
      if (!mesh) continue;
      mesh.position.copy(mis.pos);
      _p.copy(mis.pos).add(mis.dir);
      mesh.lookAt(_p);
      const burning = mis.age < mis.def.burnTime, flame = mesh.getObjectByName('flame');
      if (burning) {
        const d = mis.pos.distanceToSquared(cam);
        if (d < near) {
          const a = this.missileLights[0], b = this.missileLights[1];
          b.position.copy(a.position); b.intensity = a.intensity;
          second = near; near = d; a.position.copy(mis.pos).addScaledVector(mis.dir, -3); a.intensity = 2400;
        } else if (d < second) {
          second = d; const b = this.missileLights[1]; b.position.copy(mis.pos).addScaledVector(mis.dir, -3); b.intensity = 2400;
        }
      }
      if (flame) { flame.visible = burning; if (burning && dt > 0) flame.scale.set(1, 1, 0.85 + Math.random() * 0.3); }
      // 凍結（作弊：停止所有物件）時飛彈不動：不再冒煙，免得粒子在同一點越疊越多
      const stealth = !!(mis as any).swStealth;      // 第 44.19 版：PHANTOM 前段：沒有尾煙、尾焰很短
      if (flame && stealth) flame.visible = false;
      if (dt > 0 && !sim.cine && !stealth && !(mis as any).swSuspend && mis.prev.distanceToSquared(mis.pos) > 0.01) fx.missileTrail(mis.prev, mis.pos, burning);
      // 飛彈貼海飛行也會帶起水花（比飛機小）
      if (dt > 0 && mis.pos.y < 32 && !TERRAIN.flat && terrainHeight(mis.pos.x, mis.pos.z) <= 0.01) fx.spray(mis.pos, _p.copy(mis.dir).multiplyScalar(mis.speed), Math.min(320, mis.speed), mis.pos.y, dt, 0.5, 32);
    }
    if (dt > 0 && !sim.cine) for (const f of sim.flares) fx.flare(f.pos);      // 第 43.03 版：演出中飛彈、熱焰彈暫停：不重複噴同一段尾煙
    fx.setTracers(sim.bullets);
    fx.setSlugs(sim.slugs, dt);
    // 第 41.18 版：戰術雷射的光束
    for (const mark of this.heatMarks) if (mark.target) {
      mark.age += dt;
      if (mark.age >= 4 || !mark.target.parent) { mark.mesh.removeFromParent(); mark.target = null; }
      else mark.mesh.material.uniforms.uAlpha.value = Math.pow(1 - Math.max(0, mark.age - 3), 1.55);
    }
    const beams: { s: THREE.Vector3; e: THREE.Vector3; surf: string; power: number; blue?: boolean; extendBack?: number }[] = [];
    for (const ac of sim.aircraft) {
      const laser = ac.weapons?.laser;
      if (!laser?.on || !ac.active) continue;
      beams.push({ s: laser.start, e: laser.end, surf: laser.surf, power: laser.power, extendBack: hidePlayer && ac === sim.player ? 120 : 0 });
      const model = laser.hit && this.models.get(laser.hit.id);
      if (dt > 0 && model?.group.visible) this.markHeat(laser.start, laser.end, model.group);
    }
    for (const b of sim.extraBeams) if (b.power > 0.01) beams.push(b);      // 第 41.37 版：空拍機的雷射
    if (sim.s2) for (const l of sim.s2.lasers) beams.push({ s: l.s, e: l.e, surf: l.hit ? 'air' : 'none', power: 1, blue: true });      // 第 42.1 版：Stingray 的雷射 CIWS（和戰術雷射同一套光束，藍白色）
    if (sim.m3 && sim.m3.laser && sim.m3.laser.until > sim.time) beams.push({ s: sim.m3.laser.s, e: sim.m3.laser.e, surf: 'air', power: 1 });      // 第 45.29 版：Hastur 的戰術雷射
    fx.setBeams(beams, dt);

    // 殘骸：帶著火焰與黑煙墜落，觸地爆炸
    for (let i = this.wrecks.length - 1; i >= 0; i--) {
      const w = this.wrecks[i];
      if (dt > 0) {
        w.age += dt;
        w.vel.y -= 9.81 * dt; w.vel.multiplyScalar(Math.exp(-0.25 * dt));
        w.pos.addScaledVector(w.vel, dt);
        _q.setFromEuler(_e.set(w.spin.x * dt, w.spin.y * dt, w.spin.z * dt));
        w.model.group.quaternion.multiply(_q);
        fx.damageSmoke(w.pos, true);
        if (Math.random() < 0.6) fx.fire.emit(w.pos, rand(-5, 5), rand(-5, 5), rand(-5, 5), 0.3, 9, 3, 1, 0.5, 0.12, 0.9, 1);
      }
      w.model.group.position.copy(w.pos);
      w.model.update(null, dt, t);
      const hit = w.pos.y <= terrainHeightAt(w.pos.x, w.pos.y, w.pos.z) + 2;      // 45.58：隧道裡照路面（不是山頂）
      if (hit || w.age > 14) {
        if (hit) fx.explosion(w.pos, 2 * COMMON.boomAircraft);
        this.root.remove(w.model.group);
        this.wrecks.splice(i, 1);
      }
    }
    PERF.pe('view.aircraft');
    PERF.pb('view.ground'); this.ground.update(sim, dt, cam); PERF.pe('view.ground');
    this.conference.update(sim, dt, cam);
    // 第 43.39 版：ANZU 身上冒出的煙、火、爆炸標成 ANZU 的粒子，透明度跟著迷彩（完全隱形時看不到、而且清掉）
    { const s2 = sim.s2; FX_TAG.alpha[1] = !s2 || s2.sinking || s2.stage === 'end' ? 1 : Math.max(0, 1 - s2.cloakK); }
    PERF.pb('view.stingray'); FX_TAG.cur = 1; try { this.stingray.update(sim, dt, cam); } finally { FX_TAG.cur = 0; PERF.pe('view.stingray'); }
    PERF.pb('view.fx'); TREE_FIRE.update(fx, cam, dt); fx.update(dt, cam); PERF.pe('view.fx');
  }
}
