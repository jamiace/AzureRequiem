import * as THREE from 'three';
import { GROUND } from '../data/ground';
import type { Sim } from '../game/Sim';
import { GroundUnit, LAND_LIFT } from '../game/Ground';
import { terrainHeight } from '../world/terrain';
import { gltfInstance } from './GltfModels';
import { Effects } from './Effects';
import { rand } from '../core/math';

/** 模型顯示倍率：AA GUN、SAM 放大 5 倍；DDG-1000 模型原長 186 m，放大成 250 m（第 41.9 版） */
const SHIP_LEN = 250;
const MODEL_SCALE: Record<string, number> = { aagun: 5, sam: 5, ship: SHIP_LEN / 186 };
/** 船首／船尾離船身中心的距離（浪花、航跡的起點） */
const BOW = SHIP_LEN * 0.475, STERN = SHIP_LEN * 0.495;

/**
 * 地面與艦艇單位的畫面（第 41.6 版）：
 *   防空砲、地對空飛彈發射車：模型轉向目標；被摧毀後變黑、冒火與黑煙。
 *   艦艇：沿航線前進，船尾拖出白色航跡（中央的翻騰水流＋兩道約 19.5° 張開的 Kelvin 波），船首切開的浪花。
 */
const _q = new THREE.Quaternion();
interface Unit { g: GroundUnit; obj: THREE.Object3D; dead: boolean; deadAt: number }
interface Wake { g: GroundUnit; pts: { x: number; z: number; t: number }[]; mesh: THREE.Mesh; acc: number; buf?: WakeBuf; path?: { x: number; z: number; age: number }[]; rb?: number }
/**
 * 第 41.34 版：航跡的頂點緩衝區重複使用。原本每一幀都 new 四個新的 BufferAttribute（三艘船 × 4 = 每幀 12 個顯示卡緩衝區），
 *   舊的沒有釋放，等記憶體回收時一次刪掉幾千個，瀏覽器的顯示卡程序卡 0.2～0.6 秒（使用者的效能錄製檔裡每 10～20 秒一次的卡頓）
 */
interface WakeBuf { cap: number; pos: THREE.BufferAttribute; al: THREE.BufferAttribute; sd: THREE.BufferAttribute; idx: THREE.BufferAttribute; icap: number }

const WAKE_LIFE = 90;          // 兩側 Kelvin 波存在多久（秒）
const MAIN_LIFE = WAKE_LIFE * 8;      // 中央的主浪存在多久（第 41.9 版：延長 8 倍，約 10 公里長）
const WAKE_STEP = 1.2;         // 每隔幾秒記一個點
const KELVIN = Math.tan(19.5 * Math.PI / 180);
const _p = new THREE.Vector3();

export class GroundView {
  root = new THREE.Group();
  private units: Unit[] = [];
  private wakes: Wake[] = [];
  private wakeMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    vertexShader: 'attribute float aA; attribute float aS; varying float vA; varying float vS; void main(){ vA = aA; vS = aS; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying float vA; varying float vS; void main(){ float e = 1.0 - vS * vS; gl_FragColor = vec4(0.93, 0.97, 1.0, vA * e); }',
  });

  constructor(scene: THREE.Scene, private fx: Effects) {
    scene.add(this.root);
    (scene.userData.mirrorHide ||= []).push(this.root);      // 海面倒影不畫地面單位與航跡（省一次繪製）
  }

  begin(sim: Sim) {
    this.clear();
    for (const g of sim.ground) {
      if ((g as any).rangeTarget) continue;      // 第 41.45 版：打靶場的標靶由 RangeMode 自己畫
      if ((g as any).bossPart || (g as any).noModel) continue;      // 第 42 版：Stingray 的部件由 StingrayView 畫；第 45.29 版：國際會議中心由 ConferenceView 畫
      const obj = gltfInstance(g.kind) || fallback(g.kind);
      obj.scale.multiplyScalar(MODEL_SCALE[g.kind]);
      obj.position.copy(g.pos);
      obj.position.y = g.kind === 'ship' ? 0 : terrainHeight(g.pos.x, g.pos.z) + LAND_LIFT - 0.3;      // 模型底部貼地（略為埋入，不會浮空）
      this.root.add(obj);
      this.units.push({ g, obj, dead: false, deadAt: 0 });
      if (g.kind === 'ship' && !((g as any).path && (g as any).path.r === 0)) {      // 第 45.25 版：停泊的艦艇（第三關港內）沒有航跡（原本半徑 0 會算出 NaN）
        const geo = new THREE.BufferGeometry();
        const mesh = new THREE.Mesh(geo, this.wakeMat);
        mesh.frustumCulled = false; mesh.renderOrder = 2;
        this.root.add(mesh);
        // 開場時船已經航行了一段時間：沿著它的航線往回推，先鋪好一整條主浪（否則要等 12 分鐘才看得到完整長度）
        const pts: { x: number; z: number; t: number }[] = [];
        const P = (g as any).path as { cx: number; cz: number; r: number; a: number; dir: number } | null;
        if (P) for (let age = MAIN_LIFE; age > 0; age -= WAKE_STEP) {
          const a = P.a - P.dir * (GROUND.ship.speed / P.r) * age;
          const x = P.cx + Math.cos(a) * P.r, z = P.cz + Math.sin(a) * P.r, tx = -Math.sin(a) * P.dir, tz = Math.cos(a) * P.dir;
          pts.push({ x: x - tx * STERN * 0.97, z: z - tz * STERN * 0.97, t: sim.time - age });
        }
        this.wakes.push({ g, pts, mesh, acc: 0 });
      }
    }
  }
  clear() {
    for (const w of this.wakes) w.mesh.geometry.dispose();
    while (this.root.children.length) this.root.remove(this.root.children[0]);
    this.units.length = 0; this.wakes.length = 0;
  }

  /** 被摧毀：換成燒黑的模型 */
  onDestroyed(g: GroundUnit) {
    const u = this.units.find((x) => x.g === g); if (!u || u.dead) return;
    const burnt = gltfInstance(g.kind, new THREE.Color(0.06, 0.055, 0.05)) || fallback(g.kind);
    burnt.scale.multiplyScalar(MODEL_SCALE[g.kind]);
    burnt.position.copy(u.obj.position); burnt.rotation.copy(u.obj.rotation);
    burnt.rotation.z = rand(-0.12, 0.12); burnt.rotation.x = rand(-0.08, 0.08);
    this.root.remove(u.obj); this.root.add(burnt);
    u.obj = burnt; u.dead = true; u.deadAt = 0;
  }

  update(sim: Sim, dt: number, cam: THREE.Vector3) {
    const t = sim.time;
    for (const u of this.units) {
      const g = u.g, o = u.obj;
      const far = o.position.distanceToSquared(cam) > (g.kind === 'ship' ? 60000 : 25000) ** 2;
      o.visible = !far;
      const tilted = g.tilt !== 0 || g.sink > 0;
      if (!u.dead || tilted) {
        if (g.kind === 'ship') o.position.set(g.pos.x, -g.sink, g.pos.z);
        // 模型的前方 = +Z；yaw 0 = 北（-Z）。第 41.12 版：地對空飛彈發射車的發射筒口朝模型的 -Z（高的那一端），
        // 原本也轉 180°，發射筒背對目標，飛彈卻往目標方向飛；改成讓筒口朝向目標
        o.rotation.set(0, g.kind === 'sam' ? -g.yaw : -g.yaw + Math.PI, 0);
        // 第 41.74 版：被核彈衝擊波掀翻（艦艇繞水線傾斜／翻覆、車輛往外倒）
        if (g.tilt !== 0) { _q.setFromAxisAngle(g.tiltAxis, g.tilt); o.quaternion.premultiply(_q); }
      }
      if (u.dead && dt > 0) {
        u.deadAt += dt;
        // 燒毀的陣地與艦艇（第 41.9 版）：一道往天空飄升的黑煙柱，地面防空 60 秒、艦艇 120 秒，最後 15 秒漸弱；底部有火光
        const life = g.kind === 'ship' ? 240 : 180;      // 第 41.14 版：燒得更久（地面 3 分鐘、艦艇 4 分鐘）
        if (u.deadAt < life) {
          const k = Math.min(1, (life - u.deadAt) / 15), big = g.kind === 'ship' ? 2.2 : 1;
          _p.copy(o.position); _p.y += g.kind === 'ship' ? 14 : 6;
          this.fx.smokeColumn(_p, big, dt, k);
        }
      }
      if (dt <= 0 || far || u.dead) continue;
      // 艦艇：船首浪花、船尾翻騰的白色水花
      if (g.kind === 'ship' && g.state.speed > 0.5) {      // 停泊中沒有浪花
        const fx = Math.sin(g.yaw), fz = -Math.cos(g.yaw);
        if (Math.random() < 0.7) {
          for (const sd of [-1, 1]) {
            _p.set(g.pos.x + fx * BOW + fz * sd * 2.6, 0.6, g.pos.z + fz * BOW - fx * sd * 2.6);
            this.fx.smoke.emit(_p, -fz * sd * 6 + fx * 2, rand(2, 4), fx * sd * 6 + fz * 2, rand(1.2, 2.2), 2.5, 9, 0.95, 0.97, 1, 0.5, 2.5, -2);
          }
        }
        if (Math.random() < 0.8) {
          _p.set(g.pos.x - fx * STERN + rand(-8, 8), 0.5, g.pos.z - fz * STERN + rand(-8, 8));
          this.fx.smoke.emit(_p, -fx * 3, rand(1, 3), -fz * 3, rand(2.5, 4), 4, 16, 0.92, 0.95, 0.98, 0.42, 1.5, -1);
        }
      }
    }
    // ---- 航跡
    for (const w of this.wakes) {
      const g = w.g;
      if (dt > 0 && g.active) {
        w.acc += dt;
        if (w.acc >= WAKE_STEP || !w.pts.length) { w.acc = 0; w.pts.push({ x: g.pos.x - Math.sin(g.yaw) * STERN * 0.97, z: g.pos.z + Math.cos(g.yaw) * STERN * 0.97, t }); }      // 記錄船尾的位置
        while (w.pts.length && t - w.pts[0].t > MAIN_LIFE) w.pts.shift();
      }
      // 第 41.35 版：航跡長達十公里、每條六百個點，不必每幀重建：每秒重建 20 次（船尾那一點在兩次之間最多落後約 1 公尺，被船尾的白浪蓋住）
      w.rb = (w.rb ?? 0) - dt;
      if (w.rb > 0 && w.buf) continue;
      w.rb = 0.05;
      this.buildWake(w, t);
    }
  }

  /** 三條帶子：中央的翻騰水流（由船寬漸寬）、左右兩道往外張開的 Kelvin 波 */
  private buildWake(w: Wake, t: number) {
    const g = w.g, pts = w.pts;
    const fx = Math.sin(g.yaw), fz = -Math.cos(g.yaw);
    // 船尾的位置當作航跡的起點，再接上記錄下來的點（由新到舊）
    // 第 41.35 版：路徑點的物件重複使用（原本每幀新建約 1,800 個小物件，是每幀垃圾的來源之一）
    const path = (w.path ||= []);
    const n = pts.length + 1;
    while (path.length < n) path.push({ x: 0, z: 0, age: 0 });
    path[0].x = g.pos.x - fx * STERN * 0.97; path[0].z = g.pos.z - fz * STERN * 0.97; path[0].age = 0;
    for (let i = pts.length - 1, j = 1; i >= 0; i--, j++) { const q = path[j], p = pts[i]; q.x = p.x; q.z = p.z; q.age = t - p.t; }
    if (n < 2) { w.mesh.visible = false; return; }
    w.mesh.visible = g.active;
    // 需要的頂點數上限：三條帶子 × 每點 2 個頂點；容量不夠時才換一組更大的（之後一直沿用）
    const geo = w.mesh.geometry as THREE.BufferGeometry;
    const needV = n * 6, needI = n * 18;
    let B = w.buf;
    if (!B || B.cap < needV || B.icap < needI) {
      const cap = Math.max(needV, B ? B.cap * 2 : 256), icap = Math.max(needI, cap * 3);
      if (B) geo.dispose();      // 舊的顯示卡緩衝區明確釋放（不要留給記憶體回收）
      B = w.buf = {
        cap, icap,
        pos: new THREE.BufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage),
        al: new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage),
        sd: new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage),
        idx: new THREE.BufferAttribute(new Uint32Array(icap), 1).setUsage(THREE.DynamicDrawUsage),
      };
      geo.setAttribute('position', B.pos); geo.setAttribute('aA', B.al); geo.setAttribute('aS', B.sd); geo.setIndex(B.idx);
    }
    const P = B.pos.array as Float32Array, AL = B.al.array as Float32Array, SD = B.sd.array as Float32Array, IX = B.idx.array as Uint32Array;
    let nv = 0, ni = 0;
    const strip = (off: (age: number) => number, width: (age: number) => number, alpha: (age: number) => number, sign: number, maxAge = Infinity) => {
      const base = nv;
      let m = n; while (m > 2 && path[m - 2].age > maxAge) m--;      // 這一條只畫到 maxAge 為止
      for (let i = 0; i < m; i++) {
        const a = path[i], b = path[Math.min(m - 1, i + 1)], c = path[Math.max(0, i - 1)];
        let dx = c.x - b.x, dz = c.z - b.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;      // 路徑方向（往船的方向）
        const nx = -dz, nz = dx;      // 路徑的左側
        const age = Math.max(a.age, i === 0 ? 0 : a.age);
        const o = off(age) * sign, hw = width(age) / 2;
        const cx = a.x + nx * o, cz = a.z + nz * o;
        const pv = nv * 3;
        P[pv] = cx - nx * hw; P[pv + 1] = 0.35; P[pv + 2] = cz - nz * hw; P[pv + 3] = cx + nx * hw; P[pv + 4] = 0.35; P[pv + 5] = cz + nz * hw;
        const A = alpha(age) * (i === 0 ? 0 : 1);
        AL[nv] = A; AL[nv + 1] = A; SD[nv] = -1; SD[nv + 1] = 1; nv += 2;
        if (i < m - 1) { const k = base + i * 2; IX[ni] = k; IX[ni + 1] = k + 1; IX[ni + 2] = k + 2; IX[ni + 3] = k + 1; IX[ni + 4] = k + 3; IX[ni + 5] = k + 2; ni += 6; }
      }
    };
    const v = 14;
    // 中央的翻騰水流（主浪）：從船寬漸寬到約 150 公尺，越久越淡；第 41.9 版長度 ×8（約 12 分鐘、10 公里）
    strip(() => 0, (age) => 33 + Math.min(118, age * v * 0.09), (age) => 0.55 * Math.max(0, 1 - age / MAIN_LIFE) ** 1.4, 1);
    // Kelvin 波：離船越遠張得越開（長度不變）
    for (const sgn of [-1, 1]) strip((age) => 16 + age * v * KELVIN, (age) => 8 + age * 0.12, (age) => 0.45 * Math.max(0, 1 - age / (WAKE_LIFE * 0.7)) ** 1.2, sgn, WAKE_LIFE * 0.7);
    const up = (a: THREE.BufferAttribute, count: number) => { a.clearUpdateRanges(); a.addUpdateRange(0, count); a.needsUpdate = true; };
    up(B.pos, nv * 3); up(B.al, nv); up(B.sd, nv); up(B.idx, ni);
    geo.setDrawRange(0, ni);
  }
}

/** 模型還沒載入時的替代：簡單的方塊 */
function fallback(kind: string): THREE.Object3D {
  const s = kind === 'ship' ? [24, 20, 186] : kind === 'sam' ? [5, 4, 8] : [3.5, 4, 6];
  const m = new THREE.Mesh(new THREE.BoxGeometry(s[0], s[1], s[2]), new THREE.MeshStandardMaterial({ color: kind === 'ship' ? 0x8a9098 : 0x6b6a4a }));
  m.position.y = s[1] / 2;
  const g = new THREE.Group(); g.add(m); return g;
}
