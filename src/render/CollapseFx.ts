import * as THREE from 'three';
import type { Effects } from './Effects';
import { rand } from '../core/math';
import { surfaceBelow, terrainHeightSigned, TERRAIN, groundHeight } from '../world/terrain';
import { DESTRUCT, DES_FALL, DES_RUBBLE, type DesFoot } from '../world/destruct';
import { T101F, T101_YB, T101_H } from '../world/t101Fall';
import { bldSmoke } from './bldSmoke';
/** 46.80（導演，以 46.79 為準）：101 倒塌煙塵的倍數：整體高度 HS、廣度 WS；下節（斷口、壓垮期間、殘段頂）高度 LH、廣度 LW、多持續 LX 秒 */
export const T101_FX = { HS: 2, WS: 2, LH: 1.5, LW: 2.5, LX: 10 };

/**
 * 第 45.79 版（導演：大樓垮下，倒下的過程要有碎片與土石煙霧）：建築、橋倒塌時的碎片與瓦礫粉塵。
 *   - 碎片：一次繪製的實心石塊（InstancedMesh、不透明、寫深度 → 留在圖層 0 的不透明場景，雲依深度遮擋，不必進特效圖層）。
 *     從正在崩落的那一層外牆剝落、往外飛、被重力拉下、落地彈一下後停住，過一陣子縮小消失；掉進水裡濺起水花。
 *   - 崩落面的粉塵：倒塌過程中，崩落的那一層（高度跟著倒塌進度往下移）沿著外牆一圈往外噴出灰褐色粉塵。
 *   - 底部的瓦礫粉塵雲：從建築底部往外貼地翻滾擴散（skirt 粒子池：畫在爆炸動畫之後，蓋住爆炸看板被地面切出的直線），倒完後還會持續一陣。
 *   - 倒完後：一團慢慢往上飄、散開的粉塵（之後由 GameView 原本的黑灰煙柱接手）。
 *   粒子都用 Effects 既有的粒子池（smoke、skirt：已在特效圖層、依距離分層排序、雲遮擋由 patchFxMaterial 處理）。
 *   效能：同時倒塌的棟數越多，每棟的碎片與粉塵越少（load）；碎片全場最多 CAP 塊（超過時回收最舊的）。數量、速度、大小都是【提案】。
 */
/** 46.68：101 倒塌一次要幾百塊（700 → 1200） */
const CAP = 1200;
/**
 * 46.72（導演：101 倒完瓦礫上空是兩大團黑色不透明的煙，像火場黑煙，不像建築粉塵）：101 的粉塵改用米灰／黃白色，單顆更透明。
 *   原因：101 的粉塵是中性灰（0.5～0.64），單顆不透明度 0.5～0.7、直徑 110～290 m，倒完時在瓦礫上疊幾十層 → 一整團不透明的深灰，
 *   逆光（煙的背光面只有約 0.76 的亮度）再乘上去，看起來就是黑的；塔底那條 14 秒的煙尾又有一半是黑煙（0.17）。
 *   dust()：46.77 起改成 bldSmoke（2 份淺灰：1 份中灰），參數保留不用
 */
//   46.77（導演：建築不要再冒黑煙，灰煙 2：1、淺灰跟中灰）：建築的煙、粉塵一律走 bldSmoke（2 份淺灰：1 份中灰）；dust() 留著名字，參數不再用
function dust(_v: number, _hi: number) { return bldSmoke(); }
const _p = new THREE.Vector3(), _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();

/**
 * 47.02（導演：「建築物的煙塵似乎是固定大小? 要依照建築物的大小去配給他合適大小的煙塵」）：一般建築倒塌的粉塵依外形與高度配大小。
 *   原本只看等面積半徑：sz = r / 14（夾在 0.6～3.5），和高度無關；噴出的速率也各有上限（110／55／26 顆每秒），
 *   而且大顆的都在 smoke 池（畫面上限 320 px）：近一點看，大樓和中型建築的粉塵被夾成一樣大，只是變淡 → 看起來是固定大小。
 *   改成：
 *     水平倍率 sH = rh / R0，rh = √(r × 外框半對角線)（方正的建築 ≈ r，長條的建築照長邊放大）；
 *     高度倍率 sV = h / H0；體積倍率 vol = sH² × sV；
 *     顆粒大小 sz = vol^(1/3)（三個方向的幾何平均：體積 ×8 → 每顆 ×2）；
 *     顆數 nk = vol^0.4（亞線性：體積 ×8 → 顆數 ×2.3，畫面覆蓋 ≈ 顆數 × 大小² 和建築在畫面上的面積同步長）；
 *     壽命 lk = sz^0.25（大的散得慢一點：sz 2 → 壽命 ×1.19）；
 *     往上飄的速度、浮力 rk = sV^0.7（粉塵團升起的高度約和建築高度成比例）；水平擴散速度 √sH（貼地的粉塵蓋住整個外形再往外）。
 *   參考建築（sz = 1，和原本 r = 14 的那一棟一樣）：等面積半徑 R0 = 14 m、牆高 H0 = 30 m（約 10 層）。
 *   城市建築（Buildings.ts 的 cityFoot：r = 外形的等面積半徑，h = 牆高）大約：透天厝 r 4～8、h 6～14 → sz 0.35～0.6；
 *     中層 r 10～20、h 20～50 → sz 0.8～1.6；高樓 r 18～35、h 80～250 → sz 2～4.5；地標、橋（register 的 r）可到上限 6。
 *   最後直徑超過 BIG 的那幾顆改用 skirt 池（上限 1100 px，大小乘 skirtK 照世界尺寸畫；46.80 101 的做法），不被 smoke 池的 320 px 夾住；
 *   47.02 起 skirt 池的倒塌粉塵一律乘 skirtK（原本貼地的那一份沒乘：畫面上只有 600 ÷ 焦距 ≈ 1080p 時的 0.64 倍，隨視窗解析度變）。
 *   效能：顆數倍率夾在 NK（最多 ×8）、每棟各池有上限（BUD_S／BUD_K），全場 skirt 池超過 SKIRT_SOFT 就不再往 skirt 放（改回 smoke 池）；
 *     同時倒塌的棟數多 → 每棟少一點（load，照舊）。101 走 t101()，不受這些影響。數值都是【提案】
 */
export const COL_FX = {
  R0: 14, H0: 30,
  SH: [0.3, 6] as const, SV: [0.2, 8] as const, SZ: [0.35, 6] as const, NK: [0.3, 8] as const, LK: [0.8, 1.6] as const, RK: [0.35, 4.5] as const,
  /** 參考建築（nk = 1）每秒噴出的顆數：崩落面、貼地、倒完往上飄（原本 r = 14 時的 16 + 2.2r、9 + 1.1r、4 + 0.45r） */
  RF: 47, RG: 24, RL: 10.3,
  /** 47.04：粉塵的水平阻力（0 = 用 47.03 原本各自的阻力）。阻力越大，起步越快（同樣走到 2 倍外形，阻力 1.1 時第一秒就衝完大半）；見 update 的說明 */
  DR: 0,
  /** 最後直徑（公尺）超過這個改用 skirt 池：1080p、60° 視角的焦距約 935 px，70 m 在約 220 m 外就超過 300 px（smoke 池的上限 320） */
  BIG: 70,
  /** 每棟最多放幾顆（smoke 池、skirt 池）；skirt 池全場超過 SKIRT_SOFT 就改放 smoke 池（容量 4000，101 也用） */
  BUD_S: 1800, BUD_K: 900, SKIRT_SOFT: 3200,
};
const clampR = (v: number, r: readonly [number, number]) => Math.min(r[1], Math.max(r[0], v));
interface Col { foot: DesFoot; cx: number; cz: number; sz: number; t: number; sea: boolean; chunks: number; made: number; aF: number; aG: number; aL: number; dust: boolean;
  /** 47.02：碎片用的舊倍率（r / 14，0.6～3.5：碎片不變）；sH 水平、sV 高度、nk 顆數、lk 壽命、rk 上升倍率；nS／nK 這一棟放進 smoke／skirt 池的顆數 */
  cs: number; sH: number; sV: number; nk: number; lk: number; rk: number; nS: number; nK: number }
interface Chunk { p: THREE.Vector3; v: THREE.Vector3; rot: THREE.Euler; w: THREE.Vector3; s: THREE.Vector3; age: number; rest: boolean; hops: number; acc: number; trail: boolean; col: THREE.Color }

export class CollapseFx {
  private mesh: THREE.InstancedMesh;
  private cols: Col[] = [];
  private chunks: Chunk[] = [];
  constructor(scene: THREE.Scene, private fx: Effects) {
    // 不規則的石塊：二十面體的頂點各自亂推（固定亂數，每次一樣），平面著色
    const g0 = new THREE.IcosahedronGeometry(0.5, 0), pa = g0.getAttribute('position') as THREE.BufferAttribute;
    let sd = 7; const rn = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
    const moved = new Map<string, number[]>();
    for (let i = 0; i < pa.count; i++) {
      const key = pa.getX(i).toFixed(3) + ',' + pa.getY(i).toFixed(3) + ',' + pa.getZ(i).toFixed(3);
      let d = moved.get(key); if (!d) moved.set(key, (d = [0.65 + 0.55 * rn(), 0.65 + 0.55 * rn(), 0.65 + 0.55 * rn()]));
      pa.setXYZ(i, pa.getX(i) * d[0], pa.getY(i) * d[1], pa.getZ(i) * d[2]);
    }
    g0.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, flatShading: true });
    this.mesh = new THREE.InstancedMesh(g0, mat, CAP);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.name = 'collapseDebris';
    scene.add(this.mesh);      // 建立時就在場景裡（count = 0）：出擊前的預熱會先編譯好著色器，第一次倒塌不卡
  }
  clear() { this.cols.length = 0; this.chunks.length = 0; this.mesh.count = 0; this.t1.t0 = -1; }

  /** 開始倒塌：foot = 外形（DESTRUCT.foot），pos = 爆點（沒有外形時用） */
  /** dust = 46.73：被 101 壓垮（粉塵用米灰／土黃，落地後停留較久） */
  start(foot: DesFoot | null, pos: THREE.Vector3, size: number, dust = false) {
    const f: DesFoot = foot || { bb: [pos.x - 15 * size, pos.z - 15 * size, pos.x + 15 * size, pos.z + 15 * size], h: 30 * size, r: 15 * size, floor: pos.y, inside: null };
    const cx = (f.bb[0] + f.bb[2]) / 2, cz = (f.bb[1] + f.bb[3]) / 2;
    // 47.02：依外形（水平）與高度配粉塵的大小、顆數、壽命（見 COL_FX）
    const cs = Math.min(3.5, Math.max(0.6, f.r / 14));
    const hd = 0.5 * Math.hypot(f.bb[2] - f.bb[0], f.bb[3] - f.bb[1]), rh = Math.sqrt(Math.max(1, f.r) * Math.max(f.r, hd));
    const sH = clampR(rh / COL_FX.R0, COL_FX.SH), sV = clampR(f.h / COL_FX.H0, COL_FX.SV), vol = sH * sH * sV;
    const sz = clampR(Math.cbrt(vol), COL_FX.SZ), nk = clampR(Math.pow(vol, 0.4), COL_FX.NK), lk = clampR(Math.pow(sz, 0.25), COL_FX.LK), rk = clampR(Math.pow(sV, 0.7), COL_FX.RK);
    const sea = f.floor <= 0.5 && !TERRAIN.flat;
    const load = Math.min(1, 2.5 / (this.cols.length + 1));      // 同時倒塌的棟數多 → 每棟少一點
    const chunks = Math.round(Math.min(90, Math.max(18, 14 + f.r * 1.3 + f.h * 0.3)) * load);
    this.cols.push({ foot: f, cx, cz, sz, t: 0, sea, chunks, made: 0, aF: 0, aG: 0, aL: 0, dust, cs, sH, sV, nk, lk, rk, nS: 0, nK: 0 });
  }

  /** 外形內的隨機一點（最多試 8 次；橋這種斜放的長條外框大半是空的） */
  private inPt(c: Col, out: THREE.Vector3): boolean {
    const b = c.foot.bb;
    for (let k = 0; k < 8; k++) {
      const x = rand(b[0], b[2]), z = rand(b[1], b[3]);
      if (!c.foot.inside || c.foot.inside(x, z)) { out.set(x, 0, z); return true; }
    }
    out.set(c.cx, 0, c.cz); return false;
  }
  /** 外牆上的隨機一點：外形內的一點沿「中心 → 這一點」往外走到出外形為止；回傳往外的水平方向（out.y 不動） */
  private edgePt(c: Col, out: THREE.Vector3, dir: THREE.Vector3) {
    this.inPt(c, out);
    let dx = out.x - c.cx, dz = out.z - c.cz, L = Math.hypot(dx, dz);
    if (L < 0.5) { const a = Math.random() * 6.283; dx = Math.cos(a); dz = Math.sin(a); L = 1; }
    dx /= L; dz /= L; dir.set(dx, 0, dz);
    if (!c.foot.inside) { const b = c.foot.bb; const tx = dx ? ((dx > 0 ? b[2] : b[0]) - c.cx) / dx : 1e9, tz = dz ? ((dz > 0 ? b[3] : b[1]) - c.cz) / dz : 1e9; const t = Math.min(tx, tz); out.set(c.cx + dx * t, 0, c.cz + dz * t); return; }
    const st = Math.max(1.5, Math.hypot(c.foot.bb[2] - c.foot.bb[0], c.foot.bb[3] - c.foot.bb[1]) / 24);
    for (let k = 0; k < 26 && c.foot.inside(out.x, out.z); k++) { out.x += dx * st; out.z += dz * st; }
  }

  update(dt: number) {
    if (dt <= 0) { this.draw(); return; }
    this.t101(); (this.fx as any).t1Tag = 'chunk';
    const fx = this.fx, T = DES_FALL;
    for (let i = this.cols.length - 1; i >= 0; i--) {
      const c = this.cols[i], f = c.foot; c.t += dt;
      const LT = c.dust ? 14 : 7;      // 倒完後的粉塵停留秒數（101 壓垮的：約 14 秒）
      if (c.t > T + LT + 2) { this.cols.splice(i, 1); continue; }
      const u = Math.min(1, c.t / T), e = u * u * (3 - 2 * u);
      const front = f.floor + f.h * (1 - (1 - DES_RUBBLE) * e);      // 正在崩落的那一層（和 destruct 的著色器一樣：頂點往下壓 0.88 × 進度）
      const sq = Math.sqrt(c.cs), load = Math.min(1, 2.5 / this.cols.length);
      const sz = c.sz, lk = c.lk;      // 47.02：粉塵用（碎片照舊用 cs）
      // 碎片：倒塌過程的前九成平均剝落；一開始的兩成是被炸飛的（快）
      const want = Math.min(c.chunks, Math.round(c.chunks * Math.min(1, c.t / (T * 0.9))));
      for (; c.made < want; c.made++) {
        const blast = c.made < c.chunks * 0.2;
        const facade = Math.random() < 0.7;
        if (facade) this.edgePt(c, _p, _dir); else { this.inPt(c, _p); _dir.set(_p.x - c.cx, 0, _p.z - c.cz); if (_dir.lengthSq() < 0.01) _dir.set(1, 0, 0); _dir.normalize(); }
        _p.y = Math.min(f.floor + f.h, Math.max(f.floor + 1, front + rand(-0.08, 0.22) * f.h));
        const sp = (blast ? rand(18, 38) : rand(3, 14)) * sq;
        const slab = Math.random() < 0.14, k = rand(0.8, 2.3) * Math.pow(c.cs, 0.75) * (slab ? 2.6 : 1);
        const g = rand(0.42, 0.66), warm = rand(0.92, 1.0);
        this.addChunk(_p, _dir.x * sp + rand(-3, 3), (blast ? rand(6, 18) : rand(-2, 7)) * sq, _dir.z * sp + rand(-3, 3),
          k, slab ? k * rand(0.25, 0.4) : k * rand(0.55, 1.0), k * rand(0.6, 1.3), g, g * warm * 0.97, g * warm * 0.9);
      }
      // 47.03（導演：「建築的煙塵，不只高度隨著建築物上去，長寬也要比建築物更大兩倍」）：粉塵雲的長、寬 = 建築外形的 2 倍，高度 = 建築高度。
      //   每顆從外形上的一點 p 出發（離中心 rel），壽命結束時剛好走到「中心 + 2 × rel」減去自己的半徑（外形放大一倍的那一圈裡面，邊緣貼齊）；
      //   每顆最後的直徑不超過外形的短邊與建築高度（不會一顆就跑出 2 倍範圍或高過建築）；往上飄的粉塵最高到建築高度（中心 + 半徑 ≤ 屋頂）。
      const hx = (f.bb[2] - f.bb[0]) / 2, hz = (f.bb[3] - f.bb[1]) / 2, sMax = Math.max(6, Math.min(2 * Math.min(hx, hz), f.h));
      const out2 = (life: number, drag: number, s1: number) => {      // 水平初速（_v），壽命 life、阻力 drag 下走到 2 × rel 減去半徑
        let rx = _p.x - c.cx, rz = _p.z - c.cz; const L = Math.hypot(rx, rz) || 1, m = Math.max(0, 1 - 0.5 * s1 / L), g = drag / (1 - Math.exp(-drag * life));
        _v.set(rx * m * g, 0, rz * m * g);
      };
      // 47.04（導演：剛倒塌約一秒內整團煙塵閃動）：同一棟反覆倒塌、逐一關掉各粒子池／排序／深度／雲遮擋／大小上限量逐幀亮度變化，
      //   只有「凍結粉塵移動」大幅降低（其餘開關都在誤差內）：47.03 把粉塵擴到 2 倍外形，又用大阻力（1.1）讓它「壽命內走完」，
      //   初速 = 距離 × 阻力 / (1 − e^(−阻力×壽命)) ≈ 1.1 × 距離，大樓的粉塵一出生就以 50～100 m/s 往外衝、同時快速長大，
      //   一顆顆有紋理的半透明煙團每幀滑過幾公尺，整團看起來在閃。改成小阻力 DR：最後的範圍不變（同樣是 2 倍外形），
      //   初速只剩約三分之一、擴散平均分到整個壽命；往上的浮力照比例縮小（最終上升速度 = 浮力 / 阻力 不變）。
      const DR = COL_FX.DR, dg = (d0: number) => DR > 0 ? DR : d0, rs = (r0: number, d0: number) => r0 * dg(d0) / d0;
      const riseTo = (life: number, drag: number, dy: number) => Math.max(0, dy) * drag / Math.max(0.05, life - (1 - Math.exp(-drag * life)) / drag);      // 初速 0、靠浮力在壽命內升 dy
      // 崩落面的粉塵：沿外牆一圈往外噴（崩落中才有）
      if (c.t < T + 0.3) {
        c.aF += dt * COL_FX.RF * c.nk * load;      // 47.02：原本 min(110, 16 + 2.2r)
        while (c.aF >= 1) {
          c.aF -= 1; this.edgePt(c, _p, _dir);
          _p.y = Math.max(f.floor + 2, front + rand(-0.04, 0.12) * f.h);
          const d = bldSmoke(), life = rand(4, 7.5) * lk, s1 = Math.min(sMax, rand(20, 36) * sz), s0 = Math.min(s1, rand(5, 9) * sz);
          out2(life, dg(1.1), s1);
          this.put(c, _p, _v.x, rand(-5, 2) * dg(1.1) / 1.1, _v.z, life, s0, s1, d[0], d[1], d[2], c.dust ? rand(0.3, 0.42) : rand(0.42, 0.58), dg(1.1), rs(0.9, 1.1));
        }
      }
      // 底部的瓦礫粉塵雲：往外貼地翻滾擴散（崩落開始一下之後，到倒完再一秒半）
      if (c.t > 0.25 && c.t < T + 1.5) {
        c.aG += dt * COL_FX.RG * c.nk * load;      // 47.02：原本 min(55, 9 + 1.1r)
        while (c.aG >= 1) {
          c.aG -= 1; this.edgePt(c, _p, _dir);
          const life = rand(5, 9) * lk, s1 = Math.min(sMax, rand(40, 70) * sz), s0 = Math.min(s1, rand(8, 14) * sz);
          out2(life, dg(0.9), s1);
          _p.y = f.floor + s0 * 0.3;
          const cc = rand(0.86, 0.95), d = c.sea ? null : bldSmoke();      // 海面：白色水霧（不是煙）
          this.put(c, _p, _v.x, rand(0.5, 3) * dg(0.9) / 0.9, _v.z, life, s0, s1, d ? d[0] : cc, d ? d[1] : cc * 0.99, d ? d[2] : cc * 1.03, d ? rand(0.45, 0.6) : rand(0.55, 0.72), dg(0.9), rs(0.35, 0.9), true);
        }
      }
      // 倒完後：一團慢慢往上飄、散開的粉塵（最高到建築高度）
      if (c.t > T * 0.7 && c.t < T + LT) {
        c.aL += dt * COL_FX.RL * c.nk * load * (1 - Math.max(0, c.t - T) / (LT + 0.5));      // 47.02：原本 min(26, 4 + 0.45r)
        while (c.aL >= 1) {
          c.aL -= 1; this.inPt(c, _p);
          const cc = rand(0.82, 0.92), dusty = c.dust && !c.sea;      // 46.73：米灰粉塵
          const life = (dusty ? rand(9, 13) : rand(7, 11)) * lk, drag = dg(dusty ? 0.7 : 0.8);
          const s1 = Math.min(sMax, (dusty ? rand(60, 95) : rand(55, 85)) * sz), s0 = Math.min(s1, rand(14, 22) * sz);
          _p.y = f.floor + Math.min(rand(0.02, 0.25) * f.h + 4, Math.max(s0 * 0.5, f.h - s1 * 0.5));
          const top = f.floor + Math.max(s1 * 0.5, rand(0.45, 1) * f.h - s1 * 0.5);      // 這一顆最後的中心高度：頂端不超過屋頂
          out2(life, drag, s1);
          const d = dusty ? dust(rand(0.9, 1.04), 0.6) : c.sea ? null : bldSmoke();
          this.put(c, _p, _v.x, 0, _v.z, life, s0, s1, d ? d[0] : cc, d ? d[1] : cc * 0.97, d ? d[2] : cc * 0.97, dusty ? rand(0.22, 0.32) : rand(0.3, 0.42), drag, riseTo(life, drag, top - _p.y));
        }
      }
    }
    this.stepChunks(dt);
    this.draw();
  }

  /**
   * 47.02：一般建築倒塌的一顆粉塵：最後直徑超過 COL_FX.BIG（或 toSkirt：貼地的那一份）放 skirt 池（大小乘 skirtK，照世界尺寸畫、上限 1100 px），
   *   其他放 smoke 池；每棟各池有上限，skirt 池全場快滿時改放 smoke 池（照樣會被 320 px 夾住、變淡，但不會擠掉 101 與爆炸的粉塵）
   */
  private put(c: Col, p: THREE.Vector3, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, r: number, g: number, b: number, a: number, drag: number, rise: number, toSkirt = false) {
    const fx = this.fx;
    if ((toSkirt || s1 > COL_FX.BIG) && c.nK < COL_FX.BUD_K && fx.skirt.n < COL_FX.SKIRT_SOFT) {
      const k = (fx as any).skirtK || 1; c.nK++;
      fx.skirt.emit(p, vx, vy, vz, life, s0 * k, s1 * k, r, g, b, a, drag, rise); return;
    }
    if (c.nS >= COL_FX.BUD_S) return;
    c.nS++; fx.smoke.emit(p, vx, vy, vz, life, s0, s1, r, g, b, a, drag, rise);
  }

  /**
   * 46.79：台北 101 的倒塌特效（導演指定倒法；時間照 T101F（DESTRUCT.time），和畫面上每一節的姿態同步）：
   *   - 斷口（離地 1/3）一開始就一整圈噴出粉塵、碎塊、帷幕牆板；之後斷口（下段被壓的頂）持續冒粉塵、掉碎塊，越來越多、越來越大
   *   - 上段往下壓的時候：粉塵包住整個下段（從地面到下段的頂），往外翻滾、往下沉
   *   - 地面：貼地往外擴散的粉塵雲（skirt），半徑照 T101F.info.dustR：落地前約 160～280 m，落地後擴散到約 914 m，停一下再慢慢散掉
   *   - 上段落地：沿著倒下的上段一長條往上翻的粉塵、碎塊；沉進地面的過程中沿著它持續冒粉塵
   *   - 殘段頂：壓完之後慢慢往上飄的粉塵
   *   顏色全部走 bldSmoke（2 淺灰：1 中灰）；粒子都用 Effects 既有的粒子池，碎塊用同一個 InstancedMesh
   * 46.80（導演，以 46.79 為準）：
   *   - 整體煙塵：高度 ×2（HS）、廣度 ×2（WS）（粉塵牆外緣 914 m、中心柱、落地、沉沒）
   *   - 下節（斷口、壓垮期間包住下段、殘段頂）：多持續 LX = 10 秒；高度 ×1.5（LH）、廣度 ×2.5（LW）
   *   - 上節第一次碰到（T101F.tFirst）就開始沿著觸地線噴巨大的粉塵，觸地線隨上段倒下往塔頂落點延伸（T101F.frontAt），落地再接粉塵牆
   *   - 大顆的（畫面上可能超過 smoke 池 320 px 上限的）改用 skirt 池（上限 1100 px、照世界尺寸：乘 skirtK）；skirt 池加大到 4000
   */
  private t1 = { t0: -1, last: -1, aE: 0, aC: 0, aV: 0, aB: 0, aU: 0, aS: 0, aW: 0, aF: 0, aP: 0, aK: 0, cF: -Infinity, drop: 0, hit: 0 };
  private t101() {
    const el = T101F.elapsed(), S = this.t1;
    if (el < 0) { S.t0 = -1; return; }
    const t0 = DESTRUCT.t0[T101F.slot];
    if (S.t0 !== t0) { S.t0 = t0; S.last = -1; S.aE = S.aC = S.aV = S.aB = S.aU = S.aS = S.aW = S.aF = S.aP = S.aK = 0; S.cF = -Infinity; S.drop = 0; S.hit = 0; }
    T101F.ensure();
    const fx = this.fx, I = T101F.info, prev = S.last, dts = prev < 0 ? 0 : Math.max(0, Math.min(0.25, el - prev));
    S.last = el;
    const ox = T101F.ox, oz = T101F.oz, gy0 = T101F.oy, W = 56, tC = T101F.tC, tG = T101F.tG;
    const yb0 = gy0 + T101_YB, dx = T101F.dx, dz = T101F.dz, L = T101_H - T101_YB;
    const HS = T101_FX.HS, WS = T101_FX.WS, LH = T101_FX.LH, LW = T101_FX.LW, LX = T101_FX.LX;
    //   skirt 池的 uScale 固定 600（不跟視窗）：大小乘上 skirtK，畫面上才是這裡寫的公尺數
    const sk = (fx as any).skirtK || 1;
    const tg = fx as any;      // 46.80：粒子分段的標籤（t101collapse-test 量各段煙塵的高度、範圍、時間用；畫面不受影響）
    // ---- 斷開的第一刻：斷口一整圈噴出
    tg.t1Tag = 'break';
    if (prev < 0 && el < 3) {
      for (let k = 0; k < 5; k++) { this.t1Ring(ox, oz, W, yb0 + rand(-8, 8), _p, _dir); fx.fire.emit(_p, _dir.x * 20, rand(-4, 6), _dir.z * 20, rand(0.5, 0.9), rand(20, 30), rand(60, 90), 1, 0.62, 0.3, 0.75, 1); }
      for (let k = 0; k < 100; k++) {
        this.t1Ring(ox, oz, W, yb0 + rand(-12, 12) * LH, _p, _dir); const sp = rand(12, 36) * LW, d = bldSmoke();
        fx.smoke.emit(_p, _dir.x * sp, rand(-10, 3), _dir.z * sp, rand(7, 11), rand(14, 24) * LH, rand(60, 110) * LH, d[0], d[1], d[2], rand(0.34, 0.46), 1.3, -1.5);
      }
      for (let k = 0; k < 70; k++) { this.t1Ring(ox, oz, W, yb0 + rand(-10, 10), _p, _dir); const sp = rand(12, 34); this.t1Chunk(_p, _dir.x * sp + rand(-4, 4), rand(-8, 8), _dir.z * sp + rand(-4, 4), rand(2.5, 7)); }
      for (let k = 0; k < 10; k++) { this.t1Ring(ox, oz, W, yb0 + rand(-10, 10), _p, _dir); this.t1Panel(_p, _dir, rand(10, 22)); }
    }
    // ---- 傾角到 25°（46.81：往下壓從 0 秒就開始；這一圈的時刻不變）：斷口再噴一圈
    if (!S.drop && el >= T101F.t25) {
      S.drop = 1;
      if (el < tC) for (let k = 0; k < 40; k++) { this.t1Ring(ox, oz, W * 1.05, I.hTop + rand(-10, 10) * LH, _p, _dir); const sp = rand(16, 34) * LW, d = bldSmoke(); fx.smoke.emit(_p, _dir.x * sp, rand(-8, 2), _dir.z * sp, rand(7, 10), rand(18, 28) * LH, rand(80, 130) * LH, d[0], d[1], d[2], rand(0.32, 0.44), 1.4, -1.2); }
    }
    // ---- 斷口（下段被壓的頂）：持續冒粉塵、掉碎塊（越來越多、越來越大）；46.80：多 LX 秒
    if (el < tC + 1 + LX) {
      const pr = Math.min(1, el / tC);
      S.aE += dts * (16 + 30 * pr);
      while (S.aE >= 1) {
        S.aE -= 1; this.t1Ring(ox, oz, W * rand(1, 1.3) * LW, I.hTop + rand(-12, 20) * LH, _p, _dir);
        const sp = rand(8, 22) * LW, d = bldSmoke();
        fx.skirt.emit(_p, _dir.x * sp, rand(-8, 1), _dir.z * sp, rand(8, 12), (rand(16, 26) + 22 * pr) * LW * sk, (rand(70, 110) + 110 * pr) * LW * sk, d[0], d[1], d[2], rand(0.28, 0.4), 1.0, -1.2);
      }
      if (el < tC + 1) {
        S.aC += dts * 14;
        while (S.aC >= 1) {
          S.aC -= 1; this.t1Ring(ox, oz, W, I.hTop + rand(-6, 10), _p, _dir); const sp = rand(8, 24);
          if (Math.random() < 0.15) this.t1Panel(_p, _dir, sp); else this.t1Chunk(_p, _dir.x * sp, rand(-6, 4), _dir.z * sp, rand(2, 6));
        }
      }
    }
    // ---- 往下壓的時候：粉塵包住整個下段（地面 → 下段的頂），往外翻滾、往下沉；46.80：多 LX 秒、高 ×1.5、廣 ×2.5（skirt 池）
    tg.t1Tag = 'lower';
    if (el > T101F.t25 * 0.5 && el < tG + 4 + LX) {
      S.aV += dts * 44 * Math.min(1, (el - T101F.t25 * 0.5) / 3);      // 46.79：加厚（下段被煙塵土石瀰漫覆蓋）
      while (S.aV >= 1) {
        S.aV -= 1; const y = gy0 + 10 + (I.hTop - gy0 - 10) * 1.2 * Math.random(); this.t1Ring(ox, oz, W * rand(1.2, 2.0) * LW, y, _p, _dir);
        const d = bldSmoke(), sp = rand(3, 9) * LW;
        fx.skirt.emit(_p, _dir.x * sp, rand(-10, -2), _dir.z * sp, rand(11, 15), rand(50, 70) * 2 * sk, rand(170, 260) * 2 * sk, d[0], d[1], d[2], rand(0.34, 0.48), 0.8, -1.2);
      }
    }
    // ---- 地面的粉塵（46.79 實機：落地後只有一小片淡淡的薄霧）：
    //   落地前：塔腳四周的粉塵（中心抬高到地面上 0.45 倍大小，點精靈的下半不會被地面切掉）
    //   落地後：貼地往外推的濃密粉塵牆（外緣 = dustR）＋ 牆內補滿的粉塵；落地後 45 秒內持續補充，之後停止、22 秒內淡掉
    if (el > 1.5 && I.dustK > 0) {
      if (el < tG) {
        tg.t1Tag = 'pre';
        S.aB += dts * 18 * I.dustK;
        while (S.aB >= 1) {
          S.aB -= 1;
          const a = rand(0, 6.283), ca = Math.cos(a), sa = Math.sin(a), r = I.dustR * Math.sqrt(rand(0.12, 1)), x = ox + ca * r, z = oz + sa * r, s0 = rand(45, 65) * HS, sp = rand(3, 8) * WS, d = bldSmoke();
          fx.skirt.emit(_p.set(x, groundHeight(x, z) + s0 * 0.45, z), ca * sp, rand(0.5, 2.5), sa * sp, rand(10, 14), s0 * sk, rand(170, 240) * HS * sk, d[0], d[1], d[2], rand(0.45, 0.6), 0.8, 0.3);
        }
      } else {
        // 粉塵牆：外緣往外推
        tg.t1Tag = 'wall';
        S.aW += dts * 13 * I.dustK;
        while (S.aW >= 1) {
          S.aW -= 1;
          const a = rand(0, 6.283), ca = Math.cos(a), sa = Math.sin(a), r = I.dustR * rand(0.8, 1), x = ox + ca * r, z = oz + sa * r, sp = rand(14, 24) * WS, d = bldSmoke();
          fx.skirt.emit(_p.set(x, groundHeight(x, z) + rand(35, 60) * HS, z), ca * sp, rand(0.5, 3), sa * sp, rand(19, 23), rand(120, 160) * HS * sk, rand(270, 330) * HS * sk, d[0], d[1], d[2], rand(0.78, 0.92), 0.9, 0.2);
        }
        // 牆內：補滿（越靠中心越高、越濃）
        S.aF += dts * 11 * I.dustK;
        while (S.aF >= 1) {
          S.aF -= 1;
          const a = rand(0, 6.283), ca = Math.cos(a), sa = Math.sin(a), u = Math.sqrt(rand(0, 0.8)), r = I.dustR * u, x = ox + ca * r, z = oz + sa * r, sp = rand(2, 6) * WS, d = bldSmoke();
          fx.skirt.emit(_p.set(x, groundHeight(x, z) + (rand(45, 80) + 50 * (1 - u)) * HS, z), ca * sp, rand(0.3, 1.5), sa * sp, rand(19, 23), rand(180, 240) * HS * sk, rand(300, 360) * HS * sk, d[0], d[1], d[2], rand(0.62, 0.8), 0.6, 0.1);
        }
        // 中心的粉塵柱（殘段、落點）：往上翻到 400～600 m（46.80：×2，skirt 池）
        tg.t1Tag = 'col';
        S.aP += dts * 6 * I.dustK;
        while (S.aP >= 1) {
          S.aP -= 1;
          const a = rand(0, 6.283), r = rand(0, 90) * WS, x = ox + Math.cos(a) * r, z = oz + Math.sin(a) * r, d = bldSmoke();
          fx.skirt.emit(_p.set(x, I.hTop + rand(0, 30) * HS, z), Math.cos(a) * rand(1, 4) * WS, rand(6, 12) * HS, Math.sin(a) * rand(1, 4) * WS, rand(16, 20), rand(90, 120) * HS * sk, rand(250, 310) * HS * sk, d[0], d[1], d[2], rand(0.45, 0.6), 0.35, 1.6 * HS);
        }
      }
    }
    // ---- 46.80 觸地線：上段第一次碰到就開始噴，沿著碰到的範圍往塔頂落點延伸（新碰到的那一段一口氣噴出、已經碰到的持續冒）
    tg.t1Tag = 'contact';
    if (el >= T101F.tFirst && el < tG + 1) {
      const f = T101F.frontAt(el), uA = T101F.peS + 10;
      const line = (u: number, burst: boolean) => {
        const side = rand(-1, 1), x = ox + dx * u - dz * side * 60 * WS, z = oz + dz * u + dx * side * 60 * WS, sp = rand(12, 28) * WS, d = bldSmoke(), s0 = rand(55, 75) * HS;
        fx.skirt.emit(_p.set(x, groundHeight(x, z) + s0 * 0.45 + rand(0, 30) * HS, z), -dz * Math.sign(side) * sp + dx * rand(-4, 8), rand(4, 14) * HS, dx * Math.sign(side) * sp + dz * rand(-4, 8), rand(16, 22), s0 * sk, rand(150, 200) * HS * sk, d[0], d[1], d[2], burst ? rand(0.75, 0.9) : rand(0.5, 0.7), 0.7, 0.4);
      };
      if (f > S.cF) {
        const a = Math.max(uA, S.cF), n = Math.ceil(Math.max(0, f - a) / 6);
        for (let k = 0; k < n; k++) line(a + (f - a) * Math.random(), true);
        if (n > 0 && Math.random() < 0.5) { const u = a + (f - a) * Math.random(), s = rand(6, 22); this.t1Chunk(_p.set(ox + dx * u, groundHeight(ox + dx * u, oz + dz * u) + rand(10, 40), oz + dz * u), rand(-1, 1) * s, rand(6, 18), rand(-1, 1) * s, rand(2.5, 8)); }
        S.cF = f;
      }
      if (S.cF > uA) { S.aK += dts * 24; while (S.aK >= 1) { S.aK -= 1; line(uA + (S.cF - uA) * Math.random(), false); } }
    }
    // ---- 上段落地：沿著倒下的上段一長條往上翻的粉塵、碎塊；地面的粉塵雲半徑照 dustR（46.80：×2，skirt 池）
    tg.t1Tag = 'land';
    if (!S.hit && el >= tG) {
      S.hit = 1;
      if (el < tG + 3) {
        for (let n = 0; n < 60; n++) {
          const s = rand(0, L), side = rand(-1, 1), x = I.px + dx * s - dz * side * 70 * WS, z = I.pz + dz * s + dx * side * 70 * WS, sp = rand(10, 26) * WS, d = bldSmoke();
          fx.skirt.emit(_p.set(x, groundHeight(x, z) + rand(10, 40) * HS, z), -dz * Math.sign(side) * sp, rand(4, 16) * HS, dx * Math.sign(side) * sp, rand(10, 14), rand(40, 60) * HS * sk, rand(160, 240) * HS * sk, d[0], d[1], d[2], rand(0.3, 0.42), 0.9, 0.8);
        }
        // 46.79：觸地瞬間一圈貼地往外衝的濃密粉塵（粉塵牆的起點）＋ 往上翻的粉塵柱
        for (let n = 0; n < 48; n++) {
          const a = n / 48 * 6.283 + rand(-0.06, 0.06), ca = Math.cos(a), sa = Math.sin(a), r = rand(90, 160) * WS, x = ox + ca * r, z = oz + sa * r, sp = rand(24, 34) * WS, d = bldSmoke();
          fx.skirt.emit(_p.set(x, groundHeight(x, z) + rand(35, 60) * HS, z), ca * sp, rand(1, 4), sa * sp, rand(19, 23), rand(130, 170) * HS * sk, rand(290, 340) * HS * sk, d[0], d[1], d[2], rand(0.82, 0.94), 0.5, 0.2);
        }
        for (let n = 0; n < 30; n++) { const a = rand(0, 6.283), r = rand(0, 80) * WS, d = bldSmoke(); fx.skirt.emit(_p.set(ox + Math.cos(a) * r, I.hTop + rand(0, 40) * HS, oz + Math.sin(a) * r), Math.cos(a) * rand(2, 6) * WS, rand(12, 26) * HS, Math.sin(a) * rand(2, 6) * WS, rand(16, 20), rand(100, 140) * HS * sk, rand(260, 320) * HS * sk, d[0], d[1], d[2], rand(0.5, 0.62), 0.35, 1.6 * HS); }
        for (let n = 0; n < 40; n++) { const s = rand(0, L), x = I.px + dx * s, z = I.pz + dz * s, a = rand(0, 6.283), sp = rand(8, 26); this.t1Chunk(_p.set(x, groundHeight(x, z) + rand(10, 40), z), Math.cos(a) * sp, rand(6, 20), Math.sin(a) * sp, rand(2.5, 8)); }
      }
    }
    // ---- 上段沉進地面：沿著它持續冒粉塵（46.80：×2，skirt 池）
    tg.t1Tag = 'sink';
    if (el >= tG && el < T101F.end) {
      S.aU += dts * 10;
      while (S.aU >= 1) {
        S.aU -= 1; const s = rand(0, L), side = rand(-1, 1), x = I.px + dx * s - dz * side * 60 * WS, z = I.pz + dz * s + dx * side * 60 * WS, d = bldSmoke();
        fx.skirt.emit(_p.set(x, groundHeight(x, z) + rand(5, 30) * HS, z), rand(-3, 3) * WS, rand(2, 6) * HS, rand(-3, 3) * WS, rand(10, 14), rand(36, 54) * HS * sk, rand(140, 210) * HS * sk, d[0], d[1], d[2], rand(0.2, 0.3), 0.7, 1.0);
      }
    }
    // ---- 殘段頂：壓完之後慢慢往上飄的粉塵（到粉塵散完前 10 秒；46.80：下節，多 LX 秒、高 ×1.5、廣 ×2.5）
    tg.t1Tag = 'stub';
    if (el > tC && el < T101F.tDustEnd - 10 + LX) {
      S.aS += dts * 6;
      while (S.aS >= 1) {
        S.aS -= 1; this.t1Ring(ox, oz, W * rand(0.2, 1) * LW, I.hTop + rand(0, 10) * LH, _p, _dir); const d = bldSmoke();
        fx.skirt.emit(_p, _dir.x * rand(1, 4) * LW, rand(3, 7) * LH, _dir.z * rand(1, 4) * LW, rand(10, 14), rand(30, 46) * LW * sk, rand(120, 190) * LW * sk, d[0], d[1], d[2], rand(0.16, 0.24), 0.6, 2.0 * LH);
      }
    }
  }
  /** 塔身外圈上的一點（中心 (cx, cz)、半寬 W 的方形，世界高度 y）；dir = 往外的水平方向 */
  private t1Ring(cx: number, cz: number, W: number, y: number, out: THREE.Vector3, dir: THREE.Vector3) {
    const a = rand(0, 6.283), ca = Math.cos(a), sa = Math.sin(a), m = Math.max(Math.abs(ca), Math.abs(sa));
    out.set(cx + ca / m * W, y, cz + sa / m * W); dir.set(ca, 0, sa);
  }
  /** 帷幕牆板：一大片薄板（玻璃＋框），往外拋出、翻轉落下 */
  private t1Panel(p: THREE.Vector3, dir: THREE.Vector3, sp: number) {
    const k = rand(6, 12), g = rand(0.32, 0.42);
    this.addChunk(p, dir.x * sp + rand(-3, 3), rand(-4, 6), dir.z * sp + rand(-3, 3), k, k * rand(0.06, 0.1), k * rand(0.6, 0.9), g * 0.88, g * 1.1, g * 1.06);
  }
  private t1Chunk(p: THREE.Vector3, vx: number, vy: number, vz: number, k: number) {
    const glass = Math.random() < 0.35, g = glass ? rand(0.3, 0.4) : rand(0.42, 0.62);
    this.addChunk(p, vx, vy, vz, k, k * rand(0.45, 1), k * rand(0.6, 1.3), glass ? g * 0.85 : g, glass ? g * 1.12 : g * 0.97, glass ? g * 1.08 : g * 0.9);
  }

  private addChunk(p: THREE.Vector3, vx: number, vy: number, vz: number, sx: number, sy: number, sz: number, r: number, g: number, b: number) {
    let ch: Chunk;
    if (this.chunks.length >= CAP) { ch = this.chunks.shift()!; }      // 全場上限：回收最舊的
    else ch = { p: new THREE.Vector3(), v: new THREE.Vector3(), rot: new THREE.Euler(), w: new THREE.Vector3(), s: new THREE.Vector3(), age: 0, rest: false, hops: 0, acc: 0, trail: false, col: new THREE.Color() };
    ch.p.copy(p); ch.v.set(vx, vy, vz); ch.rot.set(rand(0, 6.28), rand(0, 6.28), rand(0, 6.28)); ch.w.set(rand(-4, 4), rand(-4, 4), rand(-4, 4));
    ch.s.set(sx, sy, sz); ch.age = 0; ch.rest = false; ch.hops = 0; ch.acc = 0; ch.trail = sx > 1.6 && Math.random() < 0.5; ch.col.setRGB(r, g, b);
    this.chunks.push(ch);
  }

  private stepChunks(dt: number) {
    const L = this.chunks;
    for (let i = L.length - 1; i >= 0; i--) {
      const c = L[i]; c.age += dt;
      if (c.age > 18) { L.splice(i, 1); continue; }
      if (c.rest) continue;
      c.v.multiplyScalar(Math.exp(-0.25 * dt)); c.v.y -= 9.8 * dt;
      const ox = c.p.x, oy = c.p.y, oz = c.p.z;
      c.p.addScaledVector(c.v, dt);
      c.rot.x += c.w.x * dt; c.rot.y += c.w.y * dt; c.rot.z += c.w.z * dt;
      // 拖一點粉塵（大塊、飛行中、前三秒）
      if (c.trail && c.age < 3) {
        c.acc += Math.hypot(c.p.x - ox, c.p.y - oy, c.p.z - oz);
        if (c.acc > 7) { c.acc = 0; const k = c.s.x, d = bldSmoke(); this.fx.smoke.emit(c.p, rand(-1, 1), rand(-1, 1), rand(-1, 1), rand(1.4, 2.4), 2 * k, 7 * k, d[0], d[1], d[2], 0.4, 1.4, 0.6); }
      }
      if (c.v.y < 0) {
        const gy = surfaceBelow(c.p.x, c.p.y + 2, c.p.z), half = c.s.y * 0.35;
        if (c.p.y - half <= gy) {
          if (gy <= 0.5 && !TERRAIN.flat && terrainHeightSigned(c.p.x, c.p.z) < 0) {      // 掉進水裡：小水花，石塊沉下去
            const k = c.s.x; this.fx.skirt.emit(_p.set(c.p.x, 1 + k, c.p.z), 0, rand(4, 9) * Math.sqrt(k), 0, rand(1, 1.6), 2 * k, 9 * k, 0.93, 0.96, 1.0, 0.65, 1.6, -9.8);
            L.splice(i, 1); continue;
          }
          c.p.y = gy + half;
          if (c.hops >= 1 || Math.abs(c.v.y) < 3) { c.rest = true; c.v.set(0, 0, 0); }
          else { c.hops++; c.v.y = -c.v.y * 0.25; c.v.x *= 0.45; c.v.z *= 0.45; c.w.multiplyScalar(0.4); }
        }
      }
    }
  }

  private draw() {
    const L = this.chunks, m = this.mesh, ic = m.instanceColor!.array as Float32Array;
    let n = 0;
    for (const c of L) {
      const k = c.age < 15 ? 1 : Math.max(0.01, 1 - (c.age - 15) / 3);      // 最後三秒縮小消失
      _q.setFromEuler(_e.copy(c.rot)); _s.copy(c.s).multiplyScalar(k);
      _m.compose(c.p, _q, _s); m.setMatrixAt(n, _m);
      ic[n * 3] = c.col.r; ic[n * 3 + 1] = c.col.g; ic[n * 3 + 2] = c.col.b;
      n++;
    }
    if (n || m.count) { m.count = n; m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true; }
  }
}
const _dir = new THREE.Vector3();
