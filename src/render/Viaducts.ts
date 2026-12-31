import * as THREE from 'three';
import { freeGeoAfterUpload } from './freeCpu';
import { U_D3LAMP, d03TunnelCutsNear, tunApproachCut } from './d03Tex';
import { TUN_ADAPT } from './tunnelAdapt';
import { CITY_SHADE } from './Buildings';
import { terrainMap, groundHeight } from '../world/terrain';
import { d03Struct } from '../world/d03Geo';
import { DJ_BRIDGE } from '../world/d03Bridge';
import { D03_LMK } from '../world/d03Landmarks';
import { DESTRUCT, DES_VERT_HEAD, DES_VERT_BODY, DES_UNIFORMS, DES_W, DES_SCORCH_GLSL } from '../world/destruct';
import { D03_TUNNELS, D03_TUNNEL_GY } from '../world/d03Tunnels';
import { D03_PORTALS } from '../world/d03Portals';
import { MeshCollider, structAdd } from '../world/meshCollider';
import { tunnelArch, tunnelOpenLen } from '../world/tunnel';
import { UE_PORTALS, archAt } from '../world/guanyinPortals';
import { d03GroundY } from './d03Ground';
import { structHug } from './roadJoin';
import { TREE_PIX } from './TreeField';
import { NIGHT_SKY } from './NightSky';
import { BUILD_MS, finishJob, runJob, type BuildJob } from './buildBudget';
import { CURV_GLSL } from '../core/three-setup';
import { burnGroundPatch } from '../world/treeBurn';
import { mainApproachY } from '../world/d03MainProfile';
import { BLD_HK } from '../world/bldScale';

/**
 * 第三關的淡江大橋與高架道路（第 45.26 版；45.27 版重做主橋）。
 *
 * 高架道路、鐵路高架橋：Overture Maps 道路資料（OpenStreetMap 衍生，ODbL）裡標成橋或在地面以上的路段（淡水、八里、林口、關渡一帶），
 *   橋面高度由 tools/build_d03_struct.py 算好（立體層 1／2／3 → 離地約 9／16／23 m；接回地面的地方照坡度降下來）。
 *   斷面：箱型梁（厚 2.2 m）＋兩側護欄；約每 70 m 一座橋墩（含帽梁）。路面：瀝青、車道線（虛線、邊線）；軌道：無道碴軌道的兩組鋼軌。
 *   寬度照「外形放大 2 倍」（45.27）：車道寬 6.8 m。鏡頭附近 11 km 內以 4 km 為一塊動態建立。
 * 淡江大橋（d03Bridge.ts）：單塔不對稱斜張橋。45.27 版改成沿 OpenStreetMap 的真實車道中線建立（真實的橋在八里端是彎的；
 *   原本用一條直線，位置差到一百多公尺、和兩端的引橋接不上，而且橋面與主塔的面朝向做反了，路面與白色的主塔根本沒有畫出來）：
 *   - 兩條車道（各 25 m 寬）就是一般的高架路段（main = 2，不放一般橋墩），和兩端的引橋是同一組折線，天生接得起來。
 *   - 這裡補上：兩條車道中間的分隔帶（公車／輕軌預留道、主塔穿過橋面的開口）、兩側的人行道兼自行車道（寬度照自行車道線，主塔附近是觀景平台）、
 *     欄杆、整個橋面底下的流線形鋼箱梁、橋墩、主塔與斜張索。橋面從八里端的 88 m 一路加寬到主塔的 150 m（真實 44～71 m）。
 *   - 主塔：札哈·哈蒂的「雙手合十」造型——下段是左右兩支腳（真實是第 1～20 昇層），往上合成一支、收成尖頂。高度 = 真實 × 2【提案】。
 *   - 斜張索：中央單一索面。主跨（往八里，900 m）11 條、背跨（往淡水，350 m）11 條，有垂度（45.27 版使用者指定：數量減半、粗細 300%）。
 *     索比像素細得多：不透明地畫會變成鋸齒或網點。改成半透明的帶狀面（永遠面向鏡頭、至少 1.5 個像素寬、透明度 = 真實寬度佔的比例），
 *     在雲之後的特效那一次畫（見 azr-render-order：半透明、不寫深度 → VolumetricSky.adopt() 自動歸到特效圖層）。
 * 碰撞：VIADUCT_TOP（Buildings.ts）：橋面、護欄、主塔、索面。
 */
const CHUNK = 4000, R_VIS = 11000, PIER = 140, R_TUN = 9000;      // 46.00：大條隧道在鏡頭 9 km 內建立
const TRK = D03_LMK.trackFit.map((v) => v.toFixed(1));
const P_ROAD = 0, P_CONC = 1, P_RAIL_TOP = 2, P_PIER = 3, P_MEDIAN = 4, P_STEEL = 5, P_MAST = 6, P_PARAPET = 8, P_WALK = 9, P_RAILING = 10, P_ARCH = 11, P_GLASS = 12, P_WHITE = 13, P_SOLAR = 14, P_ROOFM = 15, P_STONE = 16, P_RAMP = 17, P_HOTEL = 18, P_HROOF = 19, P_SHOP = 20, P_DECK = 21, P_TRACK = 22, P_TURF = 23, P_PAVE = 24, P_LT = 25, P_STAND = 26, P_COURT = 27, P_TUNW = 28, P_TUNL = 29;
/** 45.35：龍騰文化大樓（照片重做）：粉紫磁磚主體（小數 = 立面變化）、頂層連續橫窗、樓梯間玻璃帷幕、花崗石、鐵捲門／百葉、綠籬與棕櫚葉 */
const P_LTP = 30, P_LTRB = 31, P_LTG = 32, P_LTGR = 33, P_LTSH = 34, P_GREEN = 35;
/** 45.58：觀音山隧道的路面、檢修步道、路緣、牆上燈具（外殼／燈罩）、緊急標誌、消防栓箱、噴流風機（外殼／風口） */
const P_TROAD = 36, P_TWALK = 37, P_TCURB = 38, P_TFIX = 39, P_TFIXL = 40, P_TSIGN = 41, P_TCAB = 42, P_TFAN = 43, P_TFANE = 44;
/** 45.99：山區隧道洞口的洞內（看進去的深色：底下是往內延伸、越來越暗的路面，上面全黑） */
const P_PVOID = 45;
/** 46.03：隧道明挖段外殼上的覆土邊坡（草坡＋洞口附近的格梁護坡） */
const P_BERM = 46;
type V3 = number[];
/** 淡江大橋：主跨（主塔 → 八里側端墩）、背跨（主塔 → 淡水側錨墩）、斜張索在橋面上錨到多遠、索的半徑（公尺；真實的 2 倍） */
const MAIN_SPAN = 900, BACK_SPAN = 350, MAIN_REACH = 850, BACK_REACH = 330, CABLE_R = 0.9;      // 第 45.27 版（使用者指定）：索的粗細 300%（0.3 → 0.9 m）

class Geo {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; part: number[] = []; ctr: number[] = []; tun: number[] = [];
  /** 45.31：可破壞（DESTRUCT）的槽 + 2、離倒塌基準面的高度；三角形的重心落在哪一區就整個三角形算那一區 */
  des: number[] = [];
  private desTri(a: number[], b: number[], c: number[], p: number) {
    const r = DESTRUCT.regions.length ? DESTRUCT.classify((a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3, p) : null;
    if (!r) { this.des.push(0, 0, 0, 0, 0, 0); return; }
    this.des.push(r[0], Math.max(0, a[1] - r[1]), r[0], Math.max(0, b[1] - r[1]), r[0], Math.max(0, c[1] - r[1]));
  }
  /** 三角形（逆時針為正面）；c：細線的中心線點（撐粗用），沒有就是頂點本身 */
  tri(a: number[], b: number[], c: number[], n: number[], ua: number[], ub: number[], uc: number[], p: number, ca?: number[], cb?: number[], cc?: number[]) {
    this.pos.push(...a, ...b, ...c); this.nor.push(...n, ...n, ...n); this.uv.push(...ua, ...ub, ...uc); this.part.push(p, p, p); this.tun.push(0, 0, 0); this.desTri(a, b, c, p);
    this.ctr.push(...(ca || a), ...(cb || b), ...(cc || c));
  }
  quad(a: number[], b: number[], c: number[], d: number[], n: number[], ua: number[], ub: number[], uc: number[], ud: number[], p: number) {
    this.tri(a, b, c, n, ua, ub, uc, p); this.tri(a, c, d, n, ua, uc, ud, p);
  }
  /**
   * 有方向的四邊形。hint = 這個面應該朝向的大概方向：頂點順序算出來的法線和它相反時，自動把順序倒過來。
   * （45.26 版的橋面、主塔就是順序寫反：正面朝下／朝內，從上面、外面看全部被背面剔除，看到的是箱梁內側。）
   */
  face(a: number[], b: number[], c: number[], d: number[], ua: number[], ub: number[], uc: number[], ud: number[], p: number, hint?: number[]) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]; const l = Math.hypot(n[0], n[1], n[2]) || 1;
    n = [n[0] / l, n[1] / l, n[2] / l];
    if (hint && n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) this.quad(a, d, c, b, [-n[0], -n[1], -n[2]], ua, ud, uc, ub, p);
    else this.quad(a, b, c, d, n, ua, ub, uc, ud, p);
  }
  /** 平滑法線的三角形（每個頂點自己的法線）；順序依法線自動調整 */
  triS(a: number[], b: number[], c: number[], na: number[], nb: number[], nc: number[], ua: number[], ub: number[], uc: number[], p: number) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const gx = e1[1] * e2[2] - e1[2] * e2[1], gy = e1[2] * e2[0] - e1[0] * e2[2], gz = e1[0] * e2[1] - e1[1] * e2[0];
    const flip = gx * (na[0] + nb[0] + nc[0]) + gy * (na[1] + nb[1] + nc[1]) + gz * (na[2] + nb[2] + nc[2]) < 0;
    if (flip) this.desTri(a, c, b, p); else this.desTri(a, b, c, p);
    if (flip) { this.pos.push(...a, ...c, ...b); this.nor.push(...na, ...nc, ...nb); this.uv.push(...ua, ...uc, ...ub); this.ctr.push(...a, ...c, ...b); }
    else { this.pos.push(...a, ...b, ...c); this.nor.push(...na, ...nb, ...nc); this.uv.push(...ua, ...ub, ...uc); this.ctr.push(...a, ...b, ...c); }
    this.part.push(p, p, p); this.tun.push(0, 0, 0);
  }
  /** 一圈一圈接起來的管狀面（主塔、橋墩）：rings[i] = { p: 點, n: 法線 }，每圈點數相同 */
  tube(rings: { p: number[][]; n: number[][] }[], p: number, capTop = false) {
    for (let i = 0; i + 1 < rings.length; i++) {
      const A = rings[i], B = rings[i + 1], N = A.p.length;
      for (let j = 0; j < N; j++) {
        const j1 = (j + 1) % N;
        this.triS(A.p[j], B.p[j], B.p[j1], A.n[j], B.n[j], B.n[j1], [j, A.p[j][1]], [j, B.p[j][1]], [j + 1, B.p[j1][1]], p);
        this.triS(A.p[j], B.p[j1], A.p[j1], A.n[j], B.n[j1], A.n[j1], [j, A.p[j][1]], [j + 1, B.p[j1][1]], [j + 1, A.p[j1][1]], p);
      }
    }
    if (capTop) {
      const T = rings[rings.length - 1], N = T.p.length; let cx = 0, cy = 0, cz = 0;
      for (const q of T.p) { cx += q[0] / N; cy += q[1] / N; cz += q[2] / N; }
      const up = [0, 1, 0];
      for (let j = 0; j < N; j++) this.triS([cx, cy, cz], T.p[j], T.p[(j + 1) % N], up, up, up, [0, 0], [1, 0], [1, 1], p);
    }
  }
  box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, yaw: number, p: number) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const P = (x: number, y: number, z: number) => [cx + x * c + z * s, cy + y, cz - x * s + z * c];
    const v = [P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, hy, -hz), P(-hx, hy, -hz), P(-hx, -hy, hz), P(hx, -hy, hz), P(hx, hy, hz), P(-hx, hy, hz)];
    const F = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [3, 7, 6, 2], [0, 1, 5, 4]];
    for (const f of F) {
      const m = [0, 1, 2].map((k) => (v[f[0]][k] + v[f[1]][k] + v[f[2]][k] + v[f[3]][k]) / 4 - [cx, cy, cz][k]);      // 面的中心 − 盒子的中心 = 往外
      this.face(v[f[0]], v[f[1]], v[f[2]], v[f[3]], [0, v[f[0]][1]], [hx * 2, v[f[1]][1]], [hx * 2, v[f[2]][1]], [0, v[f[3]][1]], p, m);
    }
  }
  build(): THREE.BufferGeometry | null {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 1));
    g.setAttribute('aCtr', new THREE.Float32BufferAttribute(this.ctr, 3));
    if (this.tun.some((v) => v > 0)) g.setAttribute('aTun', new THREE.Float32BufferAttribute(this.tun, 1));
    if (this.des.some((v) => v > 0)) g.setAttribute('aDes', new THREE.Float32BufferAttribute(this.des, 2));
    g.computeBoundingSphere();
    return g;
  }
}

/** 地面（畫面上的網格高度；外海或沒有網格時用資料的地面） */
function gy(x: number, z: number, fallback: number) { const g = d03GroundY(x, z); return g === null ? fallback : g; }

export class Viaducts {
  group = new THREE.Group();
  private mat: THREE.MeshLambertMaterial;
  /** 45.61：觀音山隧道專用（同一套著色器加上 VTUNNEL：隧道燈光、材質） */
  private tmat: THREE.MeshLambertMaterial;
  private chunks = new Map<string, THREE.Mesh[]>();
  /** 正在分幀建立的那一塊（第 45.26 版） */
  private job: BuildJob | null = null;
  private byChunk = new Map<string, number[]>();
  private cells = new Map<number, number[]>();      // 碰撞：64 m 一格 → 線段（line, k）
  private segs: { ax: number; az: number; bx: number; bz: number; ya: number; yb: number; w: number; li?: number; ga?: number; gb?: number }[] = [];
  /** 45.28：線的端點接到哪些線（key = 端點座標取整到 0.5 m） */
  private ends = new Map<string, { li: number; end: 0 | 1 }[]>();
  private prep: (m: THREE.Material) => void;
  constructor(prepMat: (m: THREE.Material) => void) {
    this.prep = prepMat;
    this.group.name = 'viaducts03';
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    mat.defines = { VIADUCT: 2 };
    // 引道貼近地面的那一段（離地 0.6～3 m）在幾公里外和地形的深度差小於深度緩衝的解析度，會和地面互相穿插、閃爍：橋面的深度往鏡頭方向偏一點
    mat.polygonOffset = true; mat.polygonOffsetFactor = -1; mat.polygonOffsetUnits = -2;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uShade = CITY_SHADE; sh.uniforms.tDes = DES_UNIFORMS.tDes;
      sh.vertexShader = DES_VERT_HEAD + 'attribute vec2 aUv; attribute float aPart; attribute float aTun; varying vec2 vUv; varying float vPart; varying vec3 vVw; varying float vTun;\n#ifdef VTUNNEL\nattribute vec4 aTunL; attribute vec2 aTunD; varying vec4 vTunL; varying vec2 vTunD;\n#endif\n' +
        sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vUv = aUv; vPart = aPart; vTun = aTun;\n#ifdef VTUNNEL\n vTunL = aTunL; vTunD = aTunD;\n#endif\n' + DES_VERT_BODY)
          .replace('#include <project_vertex>', '#include <project_vertex>\n vVw = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.uniforms.uVNight = NIGHT_SKY.uNightAmount; sh.uniforms.uD3Lamp = U_D3LAMP; sh.uniforms.uTunInv = TUN_ADAPT.uInv;
      sh.fragmentShader = 'uniform float uVNight; uniform float uD3Lamp; uniform float uTunInv; vec4 vLampE = vec4(0.0); float vWinE = 0.0; vec3 vTunE = vec3(0.0); float vTSpec = 0.0; float vTGloss = 24.0; uniform float uShade; varying vec2 vUv; varying float vPart; varying vec3 vVw; varying float vTun; varying float vDesK; varying float vDesS;\n#ifdef VTUNNEL\nvarying vec4 vTunL; varying vec2 vTunD;\n#endif\n' + DES_SCORCH_GLSL +
        `float vHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(vHash(i), vHash(i + vec2(1.0, 0.0)), f.x), mix(vHash(i + vec2(0.0, 1.0)), vHash(i + vec2(1.0, 1.0)), f.x), f.y); }
        // 標線的反鋸齒：一個像素（寬 fw）蓋住線（寬 w）的比例（盒狀濾波的解析解）。線比像素細時自動變成平均的淡色，不會閃、不會有摩爾紋
        float vCovF(float u, float c, float w, float fw) { fw = max(fw, 1e-4); float d = u - c; return clamp((min(d + fw * 0.5, w * 0.5) - max(d - fw * 0.5, -w * 0.5)) / fw, 0.0, 1.0); }
        float vCov(float u, float c, float w) { return vCovF(u, c, w, fwidth(u)); }
        float vDashW(float v, float on, float per, float fw) { fw = max(fw, 1e-4); return (floor((v + fw * 0.5) / per) * on + min(mod(v + fw * 0.5, per), on) - floor((v - fw * 0.5) / per) * on - min(mod(v - fw * 0.5, per), on)) / fw; }
        float vDashF(float t, float on, float per) { return floor(t / per) * on + min(mod(t, per), on); }
        float vDash(float v, float on, float per) { float fw = max(fwidth(v), 1e-4); return (vDashF(v + fw * 0.5, on, per) - vDashF(v - fw * 0.5, on, per)) / fw; }
        // 格線（接縫）：每 per 一條、寬 w；格子比像素小時淡成平均值
        float vGrid(float u, float per, float w) { float fw = max(fwidth(u), 1e-4); float d = abs(fract(u / per + 0.5) - 0.5) * per; float nearL = 1.0 - smoothstep(w * 0.5, w * 0.5 + fw, d); return mix(nearL, w / per, smoothstep(0.25, 0.6, fw / per)); }
        ` + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        {
          float p = floor(vPart + 0.5);
          float pxm = (fwidth(vVw.x) + fwidth(vVw.z) + fwidth(vVw.y)) * 0.6;                      // 一個像素大約幾公尺
          float n1 = vNoise(vVw.xz * 0.35) * 0.5 + vNoise(vVw.xz * 0.06) * 0.5;
          n1 = mix(0.5, n1, 1.0 - smoothstep(0.6, 2.4, pxm));                                     // 雜訊比像素細時淡掉
          float nf = mix(0.5, vNoise(vVw.xz * 3.1 + vVw.y * 1.7), 1.0 - smoothstep(0.06, 0.25, pxm));      // 近看才有的細顆粒
          vec3 c;
          float u = vUv.x, v = vUv.y;
          vec3 asphalt = vec3(0.082, 0.083, 0.088) * (0.8 + 0.3 * n1 + 0.22 * (nf - 0.5));
          vec3 paint = vec3(0.56, 0.56, 0.54);
          if (p == ${P_ROAD}.0) {
            // 瀝青＋白色標線（寬度照外形放大 2 倍）：兩側邊線、車道線（虛線 12 m 線、18 m 空，6.8 m 一線道）；輪跡的顏色略深
            float hw = fract(vPart) * 50.0, lw = 2.0 * hw - 3.6;
            float nl = max(1.0, floor(lw / 6.6));
            c = asphalt * (1.0 - 0.12 * (0.5 + 0.5 * cos(u / (lw / nl) * 6.2832 * 2.0)) * (1.0 - smoothstep(0.5, 2.0, pxm)));
            float line = max(vCov(u, -hw + 1.8, 0.3), vCov(u, hw - 1.8, 0.3));
            float fwU = fwidth(u), dsh = vDashW(v, 12.0, 30.0, fwidth(v));      // 45.27：微分在迴圈外先算（迴圈裡的 fwidth 在 Windows 上有警告 X3595，也可能算錯）
            for (int k = 1; k < 5; k++) { if (float(k) >= nl) break; line = max(line, vCovF(u, -hw + 1.8 + float(k) * lw / nl, 0.3, fwU) * dsh); }
            c = mix(c, paint, line);
            // 45.28（導演：晚上 14 m 以上的道路有路燈）：兩側護欄內 1.5 m，每側 64 m 一盞、兩側錯開；光圈與燈頭（和地面道路同一套）
            if (hw >= 13.9 && uD3Lamp > 0.0) {
              float sd = u >= 0.0 ? 1.0 : 0.0, al = (fract(v / 64.0 - sd * 0.5 + 0.5) - 0.5) * 64.0, ac = hw - abs(u) - 1.5;
              // 45.42（導演：路燈範圍 300%）：σ 7 → 21 m，同側最近兩盞＋對面那一側最近兩盞（和地面道路同一套）
              float alO = (fract(v / 64.0 - (1.0 - sd) * 0.5 + 0.5) - 0.5) * 64.0, acO = hw + abs(u) - 1.5;
              float bl = al - sign(al) * 64.0, blO = alO - sign(alO) * 64.0;
              float fp = fwidth(v), k = smoothstep(18.0, 60.0, fp);
              float near = exp(-(al * al + ac * ac) / 882.0) + exp(-(bl * bl + ac * ac) / 882.0) + exp(-(alO * alO + acO * acO) / 882.0) + exp(-(blO * blO + acO * acO) / 882.0);
              float pool = mix(near, 0.66 * (exp(-(ac * ac) / 882.0) + exp(-(acO * acO) / 882.0)), k);
              pool *= 0.5; pool = pool / (1.0 + 0.45 * max(pool - 1.0, 0.0));      // 高架橋每側 64 m 一盞（比地面稀），亮度降得少一點
              float head = clamp(1.0 - (sqrt(al * al + ac * ac) - 0.6) / max(fwU, 0.3), 0.0, 1.0) * (1.0 - smoothstep(6.0, 20.0, fp));
              vLampE = vec4(vec3(1.0, 0.6, 0.28) * pool * 1.2 * uD3Lamp, head * uD3Lamp);
            }
          } else if (p == ${P_MEDIAN}.0) {
            // 淡江大橋的中央：貼著兩條車道內側各一條公車／輕軌預留道（u = 離車道內緣的距離），其餘是水泥鋪面（主塔周圍）
            if (u < 8.2) { c = asphalt * vec3(1.55, 1.0, 0.9); c = mix(c, paint, max(vCov(u, 7.8, 0.3), vCov(u, 0.7, 0.3))); }
            else { c = vec3(0.33, 0.33, 0.32) * (0.9 + 0.2 * n1 + 0.1 * (nf - 0.5)); c *= 1.0 - 0.3 * max(vGrid(u - 8.2, 9.0, 0.12), vGrid(v, 9.0, 0.12)); }
          } else if (p == ${P_WALK}.0) {
            // 人行道兼自行車道（u = 離外緣的距離）：外側欄杆的基座、灰色高壓磚的人行道、內側 6 m 是自行車道（磚紅色、中間一條虛線）
            float w = fract(vPart) * 200.0;                                                     // 這一段人行道的全寬
            vec3 pav = vec3(0.34, 0.335, 0.32) * (0.9 + 0.2 * n1 + 0.1 * (nf - 0.5));
            pav *= 1.0 - 0.22 * max(vGrid(u, 1.2, 0.05), vGrid(v, 1.2, 0.05));
            c = pav;
            float cy0 = max(w - 7.2, 1.0), cy1 = w - 1.0;                                       // 自行車道的範圍（靠車道那一側）
            float inCy = step(cy0, u) * step(u, cy1);
            vec3 cyc = vec3(0.3, 0.13, 0.1) * (0.85 + 0.3 * n1);
            cyc = mix(cyc, paint, max(max(vCov(u, cy0 + 0.25, 0.2), vCov(u, cy1 - 0.25, 0.2)), vCov(u, (cy0 + cy1) * 0.5, 0.15) * vDash(v, 3.0, 9.0)));
            c = mix(c, cyc, inCy);
            c = mix(c, vec3(0.4, 0.4, 0.39), step(u, 0.7));
          } else if (p == ${P_RAIL_TOP}.0) {
            // 無道碴軌道：水泥道床＋兩組鋼軌（寬度照外形放大 2 倍：軌距 2.87 m）
            c = vec3(0.3, 0.3, 0.29) * (0.85 + 0.3 * n1);
            float r = 0.0;
            float fwR = fwidth(u);
            for (int k = 0; k < 2; k++) { float tc = k == 0 ? -4.2 : 4.2; r = max(r, max(vCovF(u, tc - 1.44, 0.16, fwR), vCovF(u, tc + 1.44, 0.16, fwR))); c *= 1.0 - 0.25 * vCovF(u, tc, 5.2, fwR); }
            c = mix(c, vec3(0.12, 0.115, 0.11), r);
          } else if (p == ${P_STEEL}.0) {
            // 白色鋼箱梁：每 24 m 一道節塊的接縫
            c = vec3(0.5, 0.505, 0.5) * (0.95 + 0.08 * n1); c *= 1.0 - 0.14 * vGrid(v, 24.0, 0.25);
          } else if (p == ${P_MAST}.0) {
            // 主塔：白色混凝土，每 8 m 一道施工昇層的水平接縫，近看有模板的直條
            c = vec3(0.68, 0.675, 0.66) * (0.95 + 0.08 * n1 + 0.06 * (nf - 0.5));      // 45.28：白色（原本 0.5 偏灰）【提案】反射率 0.68
            c *= 1.0 - 0.1 * vGrid(vVw.y, 8.0, 0.2);
          } else if (p == ${P_RAILING}.0) {
            // 欄杆（u = 沿橋的距離，v = 高度 0～1.4）：扶手、每 3 m 一支立柱、中間是細直桿（遠看淡成半灰）
            float post = max(vCov(mod(u, 3.0), 1.5, 0.16), step(1.26, v));
            float bars = vCov(mod(u, 0.25), 0.125, 0.04) * 0.55;
            c = mix(vec3(0.2, 0.22, 0.25), vec3(0.42, 0.43, 0.44), max(post, bars));
          }
          else if (p == ${P_GLASS}.0) {
            // 第 45.28 版：淡江大橋管理中心的玻璃帶（u = 沿牆的弧長，v = 高度）：深灰藍的玻璃、每 2.4 m 一支白色直框、上下各一道橫框
            c = vec3(0.075, 0.095, 0.115) * (0.9 + 0.2 * n1);
            float fr = max(vCov(mod(u, 2.4), 1.2, 0.18), max(vCov(fract(v), 0.03, 0.08), 0.0));
            c = mix(c, vec3(0.6, 0.6, 0.58), fr);
            vWinE = 0.8 * (1.0 - fr);      // 45.42：夜間玻璃帶亮燈
          }
          else if (p == ${P_WHITE}.0) c = vec3(0.64, 0.64, 0.62) * (0.93 + 0.1 * n1 + 0.06 * (nf - 0.5));
          else if (p == ${P_SOLAR}.0) { c = vec3(0.05, 0.07, 0.12) * (0.9 + 0.2 * n1); c = mix(c, vec3(0.32, 0.33, 0.34), max(vGrid(u, 1.0, 0.05), vGrid(v, 1.0, 0.05)) * 0.7); }
          else if (p == ${P_ROOFM}.0) { c = vec3(0.46, 0.47, 0.47) * (0.92 + 0.12 * n1); c *= 1.0 - 0.12 * vGrid(u, 1.2, 0.12); }
          else if (p == ${P_STONE}.0) {
            // 一樓：淺灰石材、窄長的橫窗
            c = vec3(0.47, 0.47, 0.455) * (0.9 + 0.16 * n1 + 0.08 * (nf - 0.5));
            float win = step(1.3, fract(v / 4.2) * 4.2) * step(fract(v / 4.2) * 4.2, 2.6) * step(0.9, mod(u, 7.0)) * step(mod(u, 7.0), 6.1);
            c = mix(c, vec3(0.08, 0.09, 0.1), win * 0.85);
          }
          else if (p == ${P_RAMP}.0) {
            // 螺旋引道的路面（自行車／行人）：淺灰水泥、兩側白邊線、中間虛線
            c = vec3(0.3, 0.3, 0.29) * (0.88 + 0.22 * n1 + 0.08 * (nf - 0.5));
            c = mix(c, paint, max(max(vCov(u, -3.3, 0.2), vCov(u, 3.3, 0.2)), vCov(u, 0.0, 0.15) * vDash(v, 3.0, 8.0)));
          }
          else if (p == ${P_HOTEL}.0) {
            // 第 45.28 版：福容大飯店（u = 沿牆弧長，v = 離地高度）：白牆、藍框的窗（每層 3.3 m、每 6 m 一扇）、一樓是藍色的拱廊
            float fwU = fwidth(u), fwV = fwidth(v);
            vec3 wall = vec3(0.66, 0.66, 0.64) * (0.94 + 0.08 * n1);
            vec3 blue = vec3(0.07, 0.17, 0.42);
            if (v < 4.5) {
              float pier = vCovF(mod(u, 6.0), 3.0, 1.6, fwU);
              float arch = step(2.0 + 1.6 * sqrt(max(0.0, 1.0 - pow((mod(u, 6.0) - 3.0) / 2.2, 2.0))), v);
              c = mix(mix(vec3(0.05, 0.06, 0.07), blue, arch), wall, 1.0 - (1.0 - pier) * (1.0 - step(4.0, v)));
            } else {
              float fv = mod(v - 4.5, 3.3), fu = mod(u, 6.0);
              float win = vCovF(fu, 3.0, 4.0, fwU) * vCovF(fv, 1.75, 1.9, fwV);
              float frame = vCovF(fu, 3.0, 4.6, fwU) * vCovF(fv, 1.75, 2.4, fwV) - win;
              c = mix(wall, blue, frame * 0.9);
              c = mix(c, vec3(0.06, 0.08, 0.11), win);
              c = mix(c, blue * 1.3, vCovF(fv, 0.15, 0.3, fwV) * 0.6);
              float far = smoothstep(1.2, 3.0, pxm);
              c = mix(c, mix(wall, vec3(0.06, 0.08, 0.11), 0.3) * 0.95, far);
            }
          }
          else if (p == ${P_HROOF}.0) c = vec3(0.05, 0.1, 0.26) * (0.9 + 0.2 * n1);
          else if (p == ${P_SHOP}.0) {
            // 漁人碼頭防波堤的商店街：米色立柱（每 6 m）、深色玻璃店面、上方木質橫帶
            float fwU = fwidth(u);
            float col = vCovF(mod(u, 6.0), 3.0, 0.9, fwU);
            c = v < 3.3 ? vec3(0.07, 0.08, 0.09) : vec3(0.24, 0.15, 0.09) * (0.85 + 0.3 * n1);
            c = mix(c, vec3(0.58, 0.55, 0.49), col);
            c = mix(c, vec3(0.5, 0.48, 0.44), step(v, 0.4));
          }
          else if (p == ${P_DECK}.0) {
            // 屋頂的木棧道：橫向的木板（每 0.5 m 一片，每片顏色略不同），遠看淡成平均色
            float pl = floor(u / 0.5);
            c = vec3(0.24, 0.145, 0.08) * (0.8 + 0.35 * vHash(vec2(pl, floor(v / 6.0))) * (1.0 - smoothstep(0.3, 1.2, pxm)) + 0.15 * n1);
            c *= 1.0 - 0.3 * vGrid(u, 0.5, 0.05);
          }
          else if (p == ${P_TRACK}.0) {
            // 第 45.28 版：三重綜合運動場的跑道（照片：淺藍色的 PU 跑道）。分道線照內圈的橢圓（兩個半圓＋直道）：離內緣每 2.44 m 一條（真實 1.22 × 2）、8 道
            vec2 q = vVw.xz, a = vec2(${TRK[0]}, ${TRK[1]}), b = vec2(${TRK[2]}, ${TRK[3]}), ab = b - a;
            float tt = clamp(dot(q - a, ab) / dot(ab, ab), 0.0, 1.0), d = length(q - a - ab * tt) - ${TRK[4]};
            c = vec3(0.24, 0.37, 0.62) * (0.92 + 0.12 * n1 + 0.06 * (nf - 0.5));
            float fwD = fwidth(d), ln = 0.0;
            for (int k = 0; k < 9; k++) ln = max(ln, vCovF(d, float(k) * 2.44, 0.12, fwD));
            c = mix(c, vec3(0.6, 0.62, 0.64), ln * step(d, 20.0) * 0.85);
          }
          else if (p == ${P_COURT}.0) c = vec3(0.27, 0.42, 0.7) * (0.94 + 0.1 * n1);
          else if (p == ${P_BERM}.0) {
            // 46.03（使用者：觀音山隧道整根管子露在平地上）：明挖段外殼上的覆土：草坡（u = 沿隧道 s，v = 離中心的橫向距離）；洞口 40 m 內是混凝土格梁護坡
            c = vec3(0.17, 0.23, 0.1) * (0.85 + 0.26 * n1 + 0.12 * (nf - 0.5));
            float fwU = fwidth(u), fwV = fwidth(v);
            float lat = max(vCovF(mod(u, 3.0), 1.5, 0.35, fwU), vCovF(mod(v, 3.0), 1.5, 0.35, fwV)) * (1.0 - smoothstep(30.0, 45.0, vPart * 0.0 + abs(fract(vPart) * 1000.0)));
            c = mix(c, vec3(0.42, 0.41, 0.38) * (0.9 + 0.15 * n1), lat * (1.0 - smoothstep(1.0, 3.0, pxm)) + lat * 0.25 * smoothstep(1.0, 3.0, pxm));
          }
          else if (p == ${P_TURF}.0) {
            // 草地：割草的條紋（沿長軸，每 12 m 深淺交替），遠看淡成平均色
            c = vec3(0.15, 0.22, 0.06) * (0.88 + 0.2 * n1 + 0.1 * (nf - 0.5));
            float st = step(0.5, fract(u / 24.0));
            c *= mix(1.0, 0.88 + 0.24 * st, 1.0 - smoothstep(2.0, 6.0, pxm));
          }
          else if (p == ${P_PAVE}.0) { c = vec3(0.36, 0.34, 0.31) * (0.9 + 0.16 * n1 + 0.1 * (nf - 0.5)); c *= 1.0 - 0.15 * max(vGrid(u, 3.0, 0.08), vGrid(v, 3.0, 0.08)); }
          else if (p == ${P_LT}.0) {
            // 45.35 龍騰文化大樓（照片）：轉角圓弧的米棕色鋁板塔（u = 沿牆弧長，v = 離地高度）。
            //   每 4.4 m 一組：米棕色板 3.0 m＋深咖啡色直條 1.4 m（直條裡每層一扇小窗）；每層一道淺淺的板縫；頂上 3.5 m 是淺色的方格女兒牆
            float fwU = fwidth(u), fwV = fwidth(v), far = smoothstep(1.2, 3.5, pxm);
            vec3 tan = vec3(0.6, 0.48, 0.4) * (0.95 + 0.07 * n1 + 0.04 * (nf - 0.5));
            tan *= 1.0 - 0.08 * vCovF(mod(u, 4.4), 3.0, 0.08, fwU) - 0.06 * vCovF(mod(v - 5.5, 3.6), 0.0, 0.06, fwV);
            float fv = mod(v - 5.5, 3.6), su = mod(u, 4.4);
            float slot = vCovF(su, 3.7, 1.4, fwU) * step(5.5, v) * step(v, 33.0);
            vec3 dk = vec3(0.13, 0.095, 0.085);
            float win = vCovF(su, 3.7, 0.9, fwU) * vCovF(fv, 1.9, 1.3, fwV);
            dk = mix(dk, vec3(0.07, 0.085, 0.095) + 0.05 * vCovF(su, 3.7, 0.08, fwU), win * (1.0 - far));
            c = mix(tan, mix(dk, vec3(0.105, 0.085, 0.08), far), slot);
            vWinE = mix(win, 0.35 * slot, far) * step(0.12, vHash(vec2(floor(u / 4.4), floor((v - 5.5) / 3.6)) + 3.1));      // 45.42：夜間窗戶亮燈
            if (v > 33.0) { c = vec3(0.66, 0.56, 0.47) * (0.95 + 0.07 * n1); c *= 1.0 - 0.12 * max(vCovF(mod(u, 2.2), 0.0, 0.08, fwU), vCovF(v, 34.7, 0.08, fwV)); }
            c *= 1.0 - 0.12 * vCovF(v, 33.0, 0.3, fwV);
          }
          else if (p == ${P_LTP}.0) {
            // 45.35 龍騰：粉紫色的小口磁磚牆（每 4 m 一層、樓板線一道淺灰藍的橫帶）。小數 ×10 = 立面：
            //   0 素牆、1 每 5 m 一扇窗（上面一片百葉、窗台）、2 每層一條長橫窗＋旁邊一片小翼板、3 一樓玻璃＋上方百葉
            float fwU = fwidth(u), fwV = fwidth(v), far = smoothstep(1.2, 3.5, pxm);
            float k = floor(fract(vPart) * 10.0 + 0.5);
            vec3 wall = vec3(0.56, 0.42, 0.44) * (0.94 + 0.08 * n1 + 0.05 * (nf - 0.5));
            wall *= 1.0 - 0.07 * max(vGrid(u, 0.3, 0.03), vGrid(v, 0.15, 0.03)) * (1.0 - far);
            vec3 band = vec3(0.5, 0.52, 0.57);
            float fv = mod(v - 1.5, 4.0);
            c = mix(wall, band, vCovF(fv, 0.0, 0.3, fwV) * step(5.0, v) * 0.8);
            vec3 gl = vec3(0.09, 0.12, 0.13);
            if (k == 1.0 && v > 5.5) {
              float fu = mod(u, 5.0);
              float w = vCovF(fu, 2.5, 1.7, fwU) * vCovF(fv, 2.1, 1.3, fwV);
              float lv = vCovF(fu, 2.5, 1.7, fwU) * vCovF(fv, 3.05, 0.45, fwV);
              float sill = vCovF(fu, 2.5, 2.1, fwU) * vCovF(fv, 1.35, 0.18, fwV);
              c = mix(c, gl + 0.06 * vCovF(fu, 2.5, 0.07, fwU), w * (1.0 - far * 0.5));
              c = mix(c, vec3(0.5, 0.5, 0.5), lv * 0.8); c = mix(c, vec3(0.58, 0.57, 0.55), sill);
              vWinE = w * step(0.12, vHash(vec2(floor(u / 5.0), floor((v - 1.5) / 4.0)) + 7.3));
            } else if (k == 2.0 && v > 5.5) {
              float fu = mod(u, 18.0);
              float w = vCovF(fu, 9.5, 11.0, fwU) * vCovF(fv, 2.2, 1.1, fwV);
              c = mix(c, gl + 0.07 * vCovF(mod(u, 1.4), 0.7, 0.08, fwU), w * (1.0 - far * 0.5));
              c = mix(c, vec3(0.36, 0.34, 0.35), vCovF(fu, 2.9, 1.0, fwU) * vCovF(fv, 2.2, 2.0, fwV) * 0.7);
              vWinE = w * step(0.12, vHash(vec2(floor(u / 6.0), floor((v - 1.5) / 4.0)) + 1.7));
            } else if (k == 3.0 && v < 5.5) {
              float gls = vCovF(v, 2.1, 2.6, fwV), lou = vCovF(v, 4.3, 1.4, fwV);
              c = mix(c, gl + 0.08 * vCovF(mod(u, 1.6), 0.8, 0.09, fwU), gls);
              c = mix(c, vec3(0.43, 0.43, 0.43) * (1.0 - 0.25 * vCovF(mod(v, 0.18), 0.09, 0.06, fwV) * (1.0 - far)), lou);
              c = mix(c, vec3(0.42, 0.33, 0.31), step(v, 0.6));
              vWinE = gls * 1.2;      // 一樓大廳
            }
          }
          else if (p == ${P_LTRB}.0) {
            // 45.35 龍騰：頂層兩層退縮的連續橫窗（每 4 m 一層：下面灰色的橫向飾條，上面一排帶白框的窗，每 1.2 m 一支直框）
            float fwU = fwidth(u), fwV = fwidth(v), far = smoothstep(1.2, 3.5, pxm);
            float fv = mod(v - 1.5, 4.0);
            vec3 gr = vec3(0.4, 0.4, 0.42) * (0.94 + 0.08 * n1);
            gr *= 1.0 - 0.18 * max(vCovF(fv, 0.5, 0.1, fwV), vCovF(fv, 1.0, 0.1, fwV)) * (1.0 - far);
            float w = vCovF(fv, 2.45, 1.3, fwV);
            vec3 gl = vec3(0.1, 0.15, 0.16) * (0.9 + 0.2 * n1);
            gl = mix(gl, vec3(0.6, 0.6, 0.58), max(vCovF(mod(u, 1.2), 0.0, 0.1, fwU), vCovF(fv, 2.45, 0.08, fwV)) * (1.0 - far));
            c = mix(gr, mix(gl, vec3(0.2, 0.24, 0.25), far * 0.5), w);
            vWinE = w * step(0.12, vHash(vec2(floor(u / 7.2), floor((v - 1.5) / 4.0)) + 5.9));
          }
          else if (p == ${P_LTG}.0) {
            // 45.35 龍騰：樓梯間的玻璃帷幕（綠藍色玻璃、每 1.5 m 一支直框、每 3.6 m 一道橫框，每一格有白色的 X 斜撐）
            float fwU = fwidth(u), fwV = fwidth(v), far = smoothstep(1.0, 3.0, pxm);
            c = vec3(0.11, 0.19, 0.2) * (0.85 + 0.25 * n1 + 0.15 * smoothstep(0.0, 36.0, v));
            float cu = mod(u, 3.0), cv = mod(v - 1.5, 3.6);
            float xb = max(vCovF(cv - cu * 1.2, 0.0, 0.18, fwV + fwU), vCovF(cv - (3.0 - cu) * 1.2, 0.0, 0.18, fwV + fwU));
            float fr = max(vCovF(mod(u, 1.5), 0.0, 0.12, fwU), vCovF(cv, 0.0, 0.2, fwV));
            c = mix(c, vec3(0.62, 0.64, 0.64), max(fr, xb * step(5.5, v)) * (1.0 - far * 0.6));
            vWinE = 0.85 * (1.0 - max(fr, xb * step(5.5, v)) * (1.0 - far * 0.6));      // 樓梯間整面亮
          }
          else if (p == ${P_LTGR}.0) {
            // 45.35 龍騰：一樓的紅褐色花崗石（磨光的大片石板，石縫 1.2 × 0.8 m）
            c = vec3(0.26, 0.15, 0.13) * (0.85 + 0.25 * n1 + 0.12 * (nf - 0.5));
            c *= 1.0 - 0.2 * max(vGrid(u, 1.2, 0.03), vGrid(v, 0.8, 0.03));
          }
          else if (p == ${P_LTSH}.0) {
            // 45.35 龍騰：鐵捲門（灰色、細橫肋）
            c = vec3(0.4, 0.4, 0.39) * (0.9 + 0.15 * n1);
            c *= 1.0 - 0.22 * vGrid(v, 0.12, 0.04);
            c *= 1.0 - 0.3 * vCovF(v, 4.1, 0.2, fwidth(v));
          }
          else if (p == ${P_GREEN}.0) {
            // 45.35 龍騰：綠籬、棕櫚葉
            c = vec3(0.09, 0.17, 0.05) * (0.75 + 0.5 * vNoise(vVw.xz * 1.7 + vVw.y * 2.3) + 0.2 * n1);
          }
          else if (p == ${P_STAND}.0) {
            // 司令台（照片）：淡粉色的牆、白色的橫帶、深色的開口
            c = vec3(0.6, 0.47, 0.42) * (0.94 + 0.08 * n1);
            c = mix(c, vec3(0.64, 0.64, 0.62), vCovF(v, 3.3, 0.5, fwidth(v)));
            c = mix(c, vec3(0.08, 0.08, 0.09), vCovF(mod(u, 8.0), 4.0, 3.2, fwidth(u)) * step(0.3, v) * step(v, 2.6) * 0.8);
          }
          else if (p == ${P_ARCH}.0) { c = vec3(0.62, 0.075, 0.05) * (0.92 + 0.12 * n1); c *= 1.0 - 0.12 * vGrid(vVw.y, 12.0, 0.2); }      // 第 45.27 版：關渡大橋的紅色鋼拱
          else if (p == ${P_PARAPET}.0) c = vec3(0.4, 0.4, 0.385) * (0.9 + 0.16 * n1 + 0.1 * (nf - 0.5));
          else if (p == ${P_PIER}.0) { c = vec3(0.37, 0.37, 0.355) * (0.88 + 0.2 * n1 + 0.08 * (nf - 0.5)); c *= 1.0 - 0.1 * vGrid(vVw.y, 6.0, 0.15); }
          else if (p == ${P_PVOID}.0) { c = mix(vec3(0.085, 0.085, 0.09), vec3(0.008), smoothstep(0.0, 2.2, v)); }      // 45.99 洞口裡面
          #ifdef VTUNNEL
          else if (p >= ${P_TROAD}.0 || p == ${P_TUNW}.0 || p == ${P_TUNL}.0) {
            // 45.58（使用者：隧道裡的路面、牆壁、拱頂、燈光都要做好）：雜訊改用隧道座標（原本用世界 xz，在直立的牆上被拉成一條條斜紋）
            float ts = vTunL.x, to = vTunL.y, th = vTunL.z;
            vec2 tq = p == ${P_TROAD}.0 || p == ${P_TWALK}.0 ? vec2(to, ts) : vec2(ts, th);      // 面上的 2D 座標（地面：橫向、沿路；牆、拱：沿路、高度）
            float tpx = max(fwidth(tq.x), fwidth(tq.y));
            float tb1 = mix(0.5, vNoise(tq * 0.45) * 0.6 + vNoise(tq * 0.11) * 0.4, 1.0 - smoothstep(0.8, 3.0, tpx));
            float tb2 = mix(0.5, vNoise(tq * 2.3), 1.0 - smoothstep(0.15, 0.6, tpx));
            float tb3 = mix(0.5, vNoise(tq * 9.0 + 3.1), 1.0 - smoothstep(0.04, 0.15, tpx));
            if (p == ${P_TROAD}.0) {
              // 路面（u = 離中心，v = 沿路）：中間 25 m 三線道（和洞外高架引道一樣），隧道內禁止變換車道 → 車道線是實線；兩側路肩、截水溝
              float au = abs(u), lw3 = 21.4 / 3.0;
              vec3 asp = vec3(0.07, 0.071, 0.076) * (0.82 + 0.3 * tb1 + 0.22 * (tb2 - 0.5) + 0.16 * (tb3 - 0.5));
              // 補過的路面（每 30～90 m 一塊比較新、比較黑的方塊）
              float pid = floor(v / 37.0), ph = vHash(vec2(pid, 7.0));
              float pc = (ph - 0.5) * 16.0, pl = 6.0 + 10.0 * vHash(vec2(pid, 3.0));
              float rpt = step(0.62, ph) * (1.0 - smoothstep(-0.05, 0.05, abs(u - pc) - 3.2)) * (1.0 - smoothstep(-0.05, 0.05, abs(mod(v, 37.0) - 18.0) - pl * 0.5));
              asp = mix(asp, vec3(0.045, 0.046, 0.05) * (0.9 + 0.2 * tb2), rpt * 0.85);
              // 輪跡：每個車道中心 ±1.75 m，車輪磨得比較亮、比較光滑（反光多）；車道中間滴油比較黑
              float lx = (fract((u + 10.7) / lw3) - 0.5) * lw3, inL = step(au, 10.7);
              float track = exp(-pow(abs(lx) - 1.75, 2.0) / 0.28) * inL;
              float oil = exp(-lx * lx / 0.45) * inL * (0.4 + 0.6 * vNoise(vec2(u * 0.5, v * 0.07)));
              asp *= 1.0 + 0.16 * track - 0.28 * oil;
              // 路肩：灰塵、輪胎碎屑，比較灰
              float sh = smoothstep(10.9, 12.5, au);
              asp = mix(asp, vec3(0.115, 0.11, 0.1) * (0.85 + 0.3 * tb1 + 0.2 * (tb3 - 0.5)), sh * 0.55);
              c = asp;
              // 標線（寬 0.3 m，照外形放大 2 倍）：兩側邊線（實線）、車道線（實線）；被輪胎磨舊的地方淡一點
              float wear = 0.72 + 0.28 * smoothstep(0.25, 0.7, vNoise(vec2(u * 3.0, v * 0.35)));
              float fwU = fwidth(u);
              float line = max(vCovF(u, -10.7, 0.3, fwU), vCovF(u, 10.7, 0.3, fwU));
              line = max(line, max(vCovF(u, -10.7 + lw3, 0.3, fwU), vCovF(u, -10.7 + 2.0 * lw3, 0.3, fwU)));
              c = mix(c, vec3(0.62, 0.62, 0.6) * wear, line);
              // 反光導標（貓眼，每 12 m 一顆，車道線與邊線上）：小方塊、會反光
              float fwV = fwidth(v), cat = 0.0;
              for (int i = 0; i < 4; i++) { float cu = -10.7 + float(i) * lw3; cat = max(cat, vCovF(u, cu, 0.35, fwU) * vCovF(mod(v, 12.0), 6.0, 0.35, fwV)); }
              c = mix(c, vec3(0.75, 0.7, 0.45), cat);
              // 截水溝（±15.0～15.5 m）：鑄鐵格柵（每 0.2 m 一條）
              float gut = (1.0 - smoothstep(-0.02, 0.02, abs(au - 15.2) - 0.25));
              float bars = mix(vGrid(v, 0.22, 0.08), 0.36, smoothstep(0.08, 0.2, fwV));
              c = mix(c, mix(vec3(0.015), vec3(0.13, 0.12, 0.11), bars), gut);
              vTSpec = 0.18 + 0.32 * track + 0.25 * oil + 0.5 * cat; vTGloss = 28.0 + 40.0 * track;
              vTunE = vec3(1.0, 0.95, 0.75) * cat * 0.25;      // 貓眼的回反射（鏡頭附近的燈打過去會亮）
            } else if (p == ${P_TWALK}.0) {
              // 檢修步道（u = 離路緣的距離，v = 沿路）：水泥，每 2 m 一道伸縮縫；靠路緣 0.2 m 一條黃線
              c = vec3(0.36, 0.355, 0.34) * (0.82 + 0.3 * tb1 + 0.15 * (tb3 - 0.5));
              c *= 1.0 - 0.25 * vGrid(v, 2.0, 0.05);
              c = mix(c, vec3(0.62, 0.48, 0.1), vCov(u, 0.25, 0.2));
              c *= 0.85 + 0.15 * smoothstep(0.0, 1.5, u);
              vTSpec = 0.06;
            } else if (p == ${P_TCURB}.0) {
              // 路緣（u = 沿路，v = 高度）：黃黑相間，每段 1 m；被車輪擦黑
              float st = step(0.5, fract(u / 2.0));
              c = mix(vec3(0.62, 0.5, 0.08), vec3(0.04), st) * (0.8 + 0.25 * tb1);
              c *= 0.6 + 0.4 * smoothstep(0.0, 0.35, v);
              vTSpec = 0.12;
            } else if (p == ${P_TFIX}.0) { c = vec3(0.2, 0.21, 0.22) * (0.9 + 0.2 * tb2); vTSpec = 0.35; vTGloss = 40.0; }      // 燈具外殼（鋁）
            else if (p == ${P_TFIXL}.0) { c = vec3(0.95, 0.92, 0.85); vTunE = vec3(1.0, 0.9, 0.74) * 5.5; }      // 燈罩（往下照的那一面）
            else if (p == ${P_TSIGN}.0) {
              // 緊急出口標誌：綠底、白色的框與箭頭（內部發光）
              vec2 sq = vec2(fract(vUv.x), fract(vUv.y));
              float wht = max(1.0 - smoothstep(0.08, 0.1, min(min(sq.x, 1.0 - sq.x), min(sq.y, 1.0 - sq.y))), step(abs(sq.y - 0.5), 0.08) * step(0.25, sq.x) * step(sq.x, 0.75));
              c = mix(vec3(0.02, 0.45, 0.2), vec3(0.95), wht);
              vTunE = c * 1.6;
            }
            else if (p == ${P_TCAB}.0) { c = vec3(0.55, 0.05, 0.04) * (0.85 + 0.2 * tb1); vTSpec = 0.3; vTGloss = 50.0; }      // 消防栓／緊急電話箱（紅色烤漆）
            else if (p == ${P_TFAN}.0) { c = vec3(0.42, 0.43, 0.44) * (0.85 + 0.2 * tb1); c *= 1.0 - 0.3 * smoothstep(0.3, 1.0, vNoise(vec2(ts * 0.3, th * 2.0))); vTSpec = 0.4; vTGloss = 30.0; }
            else if (p == ${P_TFANE}.0) { c = vec3(0.03); }
            else if (p == ${P_TUNL}.0) {
              // 拱頂的燈帶（u = 沿隧道的距離）：每 4 m 一具、發光長 3 m；燈具之間是鋁框
              float dsh = vDashW(u, 3.0, 4.0, fwidth(u));
              c = mix(vec3(0.16, 0.16, 0.17), vec3(0.95, 0.93, 0.88), dsh);
              vTunE = vec3(1.0, 0.94, 0.84) * dsh * 6.0;
            } else {
              // 牆、拱頂（u = 沿隧道，v = 離路面的高度；拱頂的 v 加 20）
              float hh = th;
              if (v < 40.0 && hh < 7.0) {
                // 下面 7 m：琺瑯面板（2.4 × 1.2 m，每塊色差一點），面板縫；靠路面被車輛噴濺的泥水弄髒
                vec2 pc = vec2(u / 2.4, (hh - 0.5) / 1.3);
                float pr = vHash(floor(pc) + 11.0);
                c = vec3(0.74, 0.73, 0.68) * (0.94 + 0.08 * pr + 0.08 * (tb1 - 0.5) + 0.05 * (tb3 - 0.5));
                c *= 1.0 - 0.45 * max(vGrid(u, 2.4, 0.04), vGrid(hh - 0.5, 1.3, 0.04));
                float dirt = (1.0 - smoothstep(0.5, 2.8, hh)) * (0.55 + 0.45 * vNoise(vec2(u * 0.4, hh * 1.5)));
                c = mix(c, vec3(0.2, 0.18, 0.15), dirt * 0.65);
                vTSpec = 0.32 * (1.0 - dirt); vTGloss = 60.0;
              } else if (v < 40.0) {
                // 面板上緣藍色飾帶，上面是噴凝土內襯：越高越被燻黑；滲水的痕跡（直的、斷斷續續）
                c = vec3(0.4, 0.395, 0.37) * (0.82 + 0.3 * tb1 + 0.12 * (tb3 - 0.5));
                c = mix(c, vec3(0.08, 0.22, 0.48), vCovF(hh, 7.25, 0.5, fwidth(hh)));
                c *= 1.0 - 0.35 * smoothstep(9.0, 22.0, hh);
                float seep = smoothstep(0.62, 0.8, vNoise(vec2(u * 0.9, 3.0))) * (0.5 + 0.5 * vNoise(vec2(u * 0.9, hh * 0.15)));
                c = mix(c, vec3(0.22, 0.19, 0.15), seep * 0.5 * step(7.6, hh));
                vTSpec = 0.05;
              } else {
                // 拱頂：深灰（被廢氣燻黑），燈帶附近更黑；滲水留下的白色礦物痕
                c = vec3(0.23, 0.225, 0.215) * (0.8 + 0.35 * tb1 + 0.12 * (tb3 - 0.5));
                float lim = smoothstep(0.7, 0.85, vNoise(vec2(u * 0.35, vTunL.y * 0.6)));
                c = mix(c, vec3(0.42, 0.41, 0.38), lim * 0.35);
                vTSpec = 0.03;
              }
              c *= 1.0 - 0.3 * vGrid(u, 12.0, 0.22);      // 每 12 m 一道施工縫（整圈）
            }
          }
          #endif
          else c = vec3(0.34, 0.34, 0.33) * (0.85 + 0.25 * n1);
          // 這個材質和地形一樣不經過色調對應：顏色要乘上材質色（主程式依天氣調的地面亮度係數）
          diffuseColor.rgb = c * diffuse;
        }
        // 45.31：打塌的地標、橋段：燒黑的瓦礫色，燈不亮
        if (vDesK > 0.0) { diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.21, 0.2) * diffuse * (0.7 + 0.5 * vHash(floor(vVw.xz * 0.4))), smoothstep(0.1, 0.8, vDesK)); vLampE *= 1.0 - vDesK; }
        if (vDesS > 0.0) { diffuseColor.rgb = desScorch(diffuseColor.rgb, vDesS, vVw); vWinE *= 1.0 - 0.7 * vDesS; }      // 45.44：焦黑損毀貼圖`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * vLampE.xyz * 2.4 + vec3(1.0, 0.86, 0.66) * vLampE.w * 3.0;      // 45.28：路燈
        totalEmissiveRadiance += vTunE * uTunInv;      // 45.58：隧道的燈具、緊急標誌（亮度跟著明暗適應）
        // 45.42（導演：夜間三座橋都有打探照燈）：淡江大橋的主塔與鋼箱梁（冷白）、關渡大橋的紅拱（暖白）從橋面往上打燈。
        //   不加真的光源：依高度衰減的自發光（底下亮、往上漸暗），加上每 24 m 一盞燈打出來的光柱紋（只在近處；遠處取平均不閃）。打斷的橋段不亮。【提案】顏色、亮度
        // 45.42（導演：龍騰文化晚上也要燈火通明）：窗戶亮燈（暖白，約九成的窗亮著）＋外牆從地面往上打燈。打塌了不亮
        if (uD3Lamp > 0.0) {
          totalEmissiveRadiance += vec3(1.0, 0.8, 0.52) * vWinE * 1.35 * uD3Lamp * (1.0 - vDesK);
          float lpp = floor(vPart + 0.5);
          if (lpp == ${P_LT}.0 || lpp == ${P_LTP}.0 || lpp == ${P_LTRB}.0 || lpp == ${P_LTGR}.0) totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.88, 0.72) * (0.45 + 0.9 * exp(-max(vUv.y, 0.0) / 14.0)) * uD3Lamp * (1.0 - vDesK);
        }
        { float fpp = floor(vPart + 0.5);
          if (uD3Lamp > 0.0 && (fpp == ${P_MAST}.0 || fpp == ${P_STEEL}.0 || fpp == ${P_ARCH}.0)) {
            bool arch = fpp == ${P_ARCH}.0;
            float y0 = arch ? 22.0 : 8.0, hy = max(vVw.y - y0, 0.0);
            float fall = 0.32 + 0.68 * exp(-hy / (arch ? 70.0 : 150.0)) + 0.6 * exp(-hy / 18.0);
            float sx = dot(vVw.xz, vec2(0.7071, 0.7071)), fws = fwidth(sx);
            float beam = mix(0.7 + 0.6 * pow(0.5 + 0.5 * cos(sx * 6.2832 / 24.0), 3.0), 0.92, smoothstep(2.0, 8.0, fws));
            vec3 fc = arch ? vec3(1.0, 0.8, 0.58) : vec3(0.78, 0.88, 1.0);
            totalEmissiveRadiance += diffuseColor.rgb * fc * fall * beam * (fpp == ${P_STEEL}.0 ? 1.1 : 1.6) * uD3Lamp * (1.0 - vDesK);
          } }`).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // 45.28：隧道裡照不到太陽和天空，只有隧道燈（洞口往內 60 m 漸漸換過去）
        // 45.58（使用者：燈光太平面，像畫質倒退 20 年）：照真正的燈具位置算光照：
        //   拱頂兩條燈帶（線光源，1/d 衰減）、兩側牆上錯開每 12 m 一盞的投光燈（點光源、往下往內的光錐 → 牆上扇形光斑、路邊一圈圈光池）、
        //   路面與面板的鏡面反光（輪跡、貓眼、琺瑯面板），加上相互反射的環境光。亮度除以明暗適應倍數（uTunInv），出口才會過曝
        #ifdef VTUNNEL
        vec3 tunWN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        if (vTun > 0.0 && vTunL.w > 0.5) {
          float tk = smoothstep(4.0, 60.0, vTun);
          vec3 tV = normalize(cameraPosition - vVw);
          vec3 eS = normalize(vec3(vTunD.x, 0.0, vTunD.y) + 1e-5), eO = vec3(-eS.z, 0.0, eS.x);
          float ts = vTunL.x, to = vTunL.y, th = vTunL.z;
          const float THW = ${((D03_TUNNELS[0]?.w ?? 37.5) / 2).toFixed(3)}, TH = ${(D03_TUNNELS[0]?.h ?? 30).toFixed(3)}, TAR = ${tunnelArch(D03_TUNNELS[0]?.h ?? 30).toFixed(3)};
          vec3 irr = vec3(0.0), spc = vec3(0.0);
          vec3 cStrip = vec3(1.0, 0.94, 0.84) * 11.0, cFix = vec3(1.0, 0.88, 0.7) * 26.0;
          // 拱頂燈帶：最近的點在同一個斷面上；鏡面反光取鏡頭與燈帶的反射點（沿路方向位移）
          vec3 rc = cameraPosition - vVw; float cs = dot(rc, eS), ch = rc.y;
          for (int i = 0; i < 2; i++) {
            float oL = (i == 0 ? -0.45 : 0.45) * THW, hL = TH - TAR * 0.2025 - 0.3;
            vec3 Lv = eO * (oL - to) + vec3(0.0, hL - th, 0.0);
            float d = length(Lv); vec3 Ld = Lv / max(d, 1e-3);
            irr += cStrip * max(dot(tunWN, Ld), 0.0) / (d + 2.0);
            float lh = max(hL - th, 0.5), shift = cs * lh / (lh + max(ch, 0.5));
            vec3 Lr = Lv + eS * shift; float dr = length(Lr); vec3 Hh = normalize(Lr / dr + tV);
            spc += cStrip * pow(max(dot(tunWN, Hh), 0.0), vTGloss) * (vTGloss + 8.0) / 25.0 / (dr + 2.0);
          }
          // 牆上的投光燈（右側 s = 8 + 12k，左側 s = 14 + 12k；離牆 0.85 m、離路面 7.25 m，往下、往隧道中間照）
          for (int sd = 0; sd < 2; sd++) {
            float sg = sd == 0 ? 1.0 : -1.0, ph = sd == 0 ? 8.0 : 14.0, oL = sg * (THW - 0.6);
            float base = floor((ts - ph) / 12.0 + 0.5) * 12.0 + ph;
            vec3 aim = normalize(vec3(0.0, -1.0, 0.0) - eO * sg * 0.55);
            for (int j = -1; j <= 1; j++) {
              float sL = base + float(j) * 12.0;
              vec3 Lv = eS * (sL - ts) + eO * (oL - to) + vec3(0.0, 7.2 - th, 0.0);
              float d2 = dot(Lv, Lv), d = sqrt(d2); vec3 Ld = Lv / max(d, 1e-3);
              float cone = smoothstep(-0.15, 0.75, dot(-Ld, aim)) * step(0.0, 7.2 - th + 0.4);
              float nl = max(dot(tunWN, Ld), 0.0);
              irr += cFix * nl * cone / (d2 + 3.0);
              vec3 Hh = normalize(Ld + tV);
              spc += cFix * cone * pow(max(dot(tunWN, Hh), 0.0), vTGloss) * (vTGloss + 8.0) / 25.0 / (d2 + 3.0);
            }
          }
          // 相互反射：牆、拱頂比較亮的地方回彈，地面略亮於拱頂
          irr += vec3(0.95, 0.9, 0.82) * (0.16 + 0.06 * tunWN.y);
          // 45.64：夜間隧道燈調暗、偏暖（夜間減光），洞口外不再過曝
          vec3 lit = (diffuseColor.rgb * irr + spc * vTSpec) * mix(vec3(1.0), vec3(0.62, 0.55, 0.45), clamp(uVNight, 0.0, 1.0));
          reflectedLight.directDiffuse *= 1.0 - tk;
          // 45.64（實機截圖：洞口一側的牆在陽光陰影裡變成深藍黑色）：洞口那一段也加上隧道燈（疊在天光上），不是只有往內 60 m 才換過去
          reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse + lit * uTunInv * 0.6, lit * uTunInv, tk);
        }
        #endif
        // 第 45.28 版（導演：淡江大橋的橋塔太黑，它是白色的）：主塔、鋼箱梁、橋墩的背光面和建築的牆一樣加強天光（同一個倍率，偏色收斂），不再是黑色剪影
        { float pp = floor(vPart + 0.5);
          if (pp == ${P_MAST}.0 || pp == ${P_STEEL}.0 || pp == ${P_PIER}.0 || pp == ${P_ARCH}.0 || pp == ${P_WHITE}.0 || pp == ${P_STONE}.0 || pp == ${P_GLASS}.0 || pp == ${P_HOTEL}.0 || pp == ${P_SHOP}.0 || pp == ${P_LT}.0 || pp == ${P_STAND}.0 || pp == ${P_LTP}.0 || pp == ${P_LTRB}.0 || pp == ${P_LTG}.0 || pp == ${P_LTGR}.0 || pp == ${P_LTSH}.0) {
            vec3 ind = reflectedLight.indirectDiffuse;
            reflectedLight.indirectDiffuse = mix(vec3(dot(ind, vec3(0.3, 0.5, 0.2))), ind, 0.22) * uShade;
          } }`).replace('#include <opaque_fragment>', `
        // 45.58：隧道裡的空氣（廢氣、粉塵被燈照亮的霧）：越遠越淡入暖灰色，深處不會一片死黑
        #ifdef VTUNNEL
        if (vTun > 0.0 && vTunL.w > 0.5) {
          float tdist = length(cameraPosition - vVw), tk2 = smoothstep(4.0, 60.0, vTun);
          float hz = (1.0 - exp(-tdist / 520.0)) * 0.5 * tk2;
          outgoingLight = mix(outgoingLight, vec3(0.3, 0.285, 0.26) * uTunInv, hz);
        }
        #endif
        #include <opaque_fragment>`);
      // 46.xx（導演 2026-12-13：核爆範圍內的高架橋、引道路面也要變黑）：只有路面的部位（車道、淡江大橋中央分隔帶鋪面、橋上人行道、螺旋引道）套地面焦痕，
      //   和地面同一組 uniform、同一條衝擊波時間軸；橋墩、大梁、護欄、地標建築等結構物照舊由雲影外殼的 nukeApply 燻黑。隧道內的路面（P_TROAD）不套
      burnGroundPatch(sh, `(floor(vPart + 0.5) == ${P_ROAD}.0 || floor(vPart + 0.5) == ${P_MEDIAN}.0 || floor(vPart + 0.5) == ${P_WALK}.0 || floor(vPart + 0.5) == ${P_RAMP}.0)`);
    };
    // 45.61（實機：冷啟動編譯太久、顯示卡逾時）：隧道的燈光、材質只編進隧道自己的材質（VTUNNEL），高架橋、地標的著色器維持原樣
    const tmat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    tmat.defines = { VIADUCT: 2, VTUNNEL: 1 };
    tmat.polygonOffset = true; tmat.polygonOffsetFactor = -1; tmat.polygonOffsetUnits = -2;
    tmat.onBeforeCompile = mat.onBeforeCompile;
    prepMat(mat);
    prepMat(tmat);
    this.mat = mat; this.tmat = tmat;
    this.registerDestructibles();
    this.index();
    this.buildMain();
    this.buildGuandu();
    this.buildSpiral();
    this.buildWharf();
    this.buildLungteng();
    this.buildSanchong();
    this.buildTunnels();
    this.buildPortals();
    this.buildColliders();
  }
  /**
   * 45.81（導演回報：有些建築打不到）：地標與兩座大橋另外用「畫出來的模型」產生碰撞（MeshCollider），和原本手寫的判斷取高的那個。
   *   補上的缺口：福容大飯店的塔樓與尖頂（原本整棟只算到 42 m）、關渡大橋拱肋的一部分、淡江大橋的橋墩承台、螺旋引道的外牆、龍騰文化的屋頂設備。
   *   橋面底下照樣穿得過（每一格只算模型的高度範圍；比模型最低點再低 1.5 m 就不算撞）。隧道（tunnel03）是空心的，不放進來。
   */
  private cols: MeshCollider[] = [];
  private buildColliders() {
    const NAMES = ['djSpiral', 'fishermansWharf', 'lungteng', 'sanchongPark', 'guanduBridge', 'danjiangBridge'];
    this.group.updateMatrixWorld(true);
    for (const o of this.group.children as any[]) {
      if (!o.isMesh || !NAMES.includes(o.name)) continue;
      const c = new MeshCollider([{ g: o.geometry, m: o.matrixWorld.clone() }], 3, { under: o.name === 'guanduBridge' || o.name === 'danjiangBridge' });      // 橋：橋面、拱下穿得過；地標建築：實心（從地面算起）
      this.cols.push(c); structAdd(c.bb[0], c.bb[1], c.bb[2], c.bb[3], c.maxY);
    }
    // 45.99：山區隧道洞門（每座一個碰撞；實心，從地面算起）
    for (const g of this.portalGeos) { const c = new MeshCollider([{ g }], 3, { under: false }); this.cols.push(c); structAdd(c.bb[0], c.bb[1], c.bb[2], c.bb[3], c.maxY); }
    this.portalGeos.length = 0;
    // 一般高架道路（分塊建網格，碰撞用路段資料）：登記到粗格子
    for (const s of this.segs) structAdd(Math.min(s.ax, s.bx) - s.w, Math.min(s.az, s.bz) - s.w, Math.max(s.ax, s.bx) + s.w, Math.max(s.az, s.bz) + s.w, Math.max(s.ya, s.yb) + 4);
  }

  // ------------------------------------------------------------ 資料索引（分塊、碰撞）
  private index() {
    const S = d03Struct();
    S.lines.forEach((l, li) => {
      const n = l.pts.length / 4;
      for (let k = 0; k < n - 1; k++) {
        const ax = l.pts[k * 4], az = l.pts[k * 4 + 1], bx = l.pts[k * 4 + 4], bz = l.pts[k * 4 + 5];
        const si = this.segs.length;
        this.segs.push({ ax, az, bx, bz, ya: l.pts[k * 4 + 2], yb: l.pts[k * 4 + 6], w: l.w, li, ga: l.pts[k * 4 + 3], gb: l.pts[k * 4 + 7] });
        const x0 = Math.min(ax, bx) - l.w, x1 = Math.max(ax, bx) + l.w, z0 = Math.min(az, bz) - l.w, z1 = Math.max(az, bz) + l.w;
        for (let a = Math.floor(x0 / 64); a <= Math.floor(x1 / 64); a++) for (let b = Math.floor(z0 / 64); b <= Math.floor(z1 / 64); b++) { const key = a * 65536 + b; let c = this.cells.get(key); if (!c) this.cells.set(key, (c = [])); c.push(si); }
      }
      // 45.28：淡江大橋引橋（main = 1）的橋墩位置（和 line() 放橋墩的規則一樣：沿路每 PIER 一座），立體碰撞用
      if (l.main === 1) {
        let along = 0;
        for (let k = 0; k < n - 1; k++) {
          const ax = l.pts[k * 4], az = l.pts[k * 4 + 1], bx = l.pts[k * 4 + 4], bz = l.pts[k * 4 + 5], L = Math.hypot(bx - ax, bz - az) || 1;
          for (let d = Math.ceil(Math.max(0, PIER * 0.5 + Math.ceil((along - PIER * 0.5) / PIER) * PIER - along)); d <= L; d += PIER) {
            const t = d / L, y = l.pts[k * 4 + 2] + (l.pts[k * 4 + 6] - l.pts[k * 4 + 2]) * t, g = l.pts[k * 4 + 3] + (l.pts[k * 4 + 7] - l.pts[k * 4 + 3]) * t;
            if (y - g < 4) continue;
            this.cols3.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, ux: (bx - ax) / L, uz: (bz - az) / L, hl: 3, ht: l.w * 0.4 + 1, top: y - 2.2 });
          }
          along += L;
        }
      }
      for (const end of [0, 1] as const) { const q = end ? n - 1 : 0, ek = Math.round(l.pts[q * 4] * 2) + ',' + Math.round(l.pts[q * 4 + 1] * 2); let e = this.ends.get(ek); if (!e) this.ends.set(ek, (e = [])); e.push({ li, end }); }
      const key = Math.floor(l.pts[0] / CHUNK) + ',' + Math.floor(l.pts[1] / CHUNK);
      let c = this.byChunk.get(key); if (!c) this.byChunk.set(key, (c = [])); c.push(li);
    });
  }
  /** 碰撞：(x, z) 上橋面、主塔、索面的頂部高度；沒有回傳 0。margin：把橋面當成再寬這麼多（樹要不要種在路邊用） */
  /**
   * y：有給（碰撞用）時改成立體判斷——淡江大橋、關渡大橋（與它們的引橋）的橋面只有在橋面附近（橋面下 4.5 m 以上）才算；
   * 橋下、索與索之間、拱與橋面之間都可以穿過，撞到的是橋墩、主塔、拱肋、吊桿、索本身（第 45.28 版）。沒給 y：和原本一樣當成實心的柱子（地面警告、AI）
   */
  top(x: number, z: number, margin = 0, y = Infinity): number {
    let best = 0;
    if (DESTRUCT.regions.length && DESTRUCT.droppedAt(x, z)) return 0;      // 45.31：打斷的橋段（掉進河裡）
    const solid3 = y !== Infinity, S3 = solid3 ? d03Struct().lines : null;
    const l = this.cells.get(Math.floor(x / 64) * 65536 + Math.floor(z / 64));
    if (l) for (const si of l) {
      const s = this.segs[si], dx = s.bx - s.ax, dz = s.bz - s.az, L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / L2));
      if (Math.hypot(x - s.ax - dx * t, z - s.az - dz * t) < s.w / 2 + 0.5 + margin) {
        const tp = s.ya + (s.yb - s.ya) * t + 1.2;
        if (S3 && s.li !== undefined && S3[s.li].main > 0 && y < tp - 4.5) continue;      // 大橋的橋面底下：穿得過去
        best = Math.max(best, tp);
      }
    }
    if (solid3) {
      for (const c of this.cols3) { const dx = x - c.x, dz = z - c.z; if (Math.abs(dx * c.ux + dz * c.uz) < c.hl && Math.abs(-dx * c.uz + dz * c.ux) < c.ht) best = Math.max(best, c.top); }
      const bb = this.cap3Box;
      if (x > bb[0] && x < bb[2] && z > bb[1] && z < bb[3]) {
        const C = this.caps3;
        for (let i = 0; i < C.length; i += 7) {
          const r = C[i + 6], ax = C[i], az = C[i + 2], bx = C[i + 3], bz = C[i + 5];
          if (x < Math.min(ax, bx) - r || x > Math.max(ax, bx) + r || z < Math.min(az, bz) - r || z > Math.max(az, bz) + r) continue;
          const d1 = this.capDs[i / 7 * 2], d2 = this.capDs[i / 7 * 2 + 1];
          if ((d1 >= 0 && DESTRUCT.K(d1) > 0.35) || (d2 >= 0 && DESTRUCT.K(d2) > 0.35)) continue;      // 45.56：倒了的索、拱不撞
          const ay = C[i + 1], by = C[i + 4], ux = bx - ax, uy = by - ay, uz = bz - az, L2 = ux * ux + uy * uy + uz * uz || 1;
          const t = Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy + (z - az) * uz) / L2));
          const ex = x - ax - ux * t, ey = y - ay - uy * t, ez = z - az - uz * t;
          if (ex * ex + ey * ey + ez * ez < r * r) best = Math.max(best, y + 3);
        }
      }
    }
    // 第 45.28 版：精細地標（漁人碼頭商店街、福容大飯店）
    for (const q of this.lmk) if (x > q.bb[0] && x < q.bb[2] && z > q.bb[1] && z < q.bb[3] && q.y > best) {
      let r = false; const P = q.poly, n = P.length / 2;
      for (let k = 0, j = n - 1; k < n; j = k++) { const xi = P[k * 2], zi = P[k * 2 + 1], xj = P[j * 2], zj = P[j * 2 + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) r = !r; }
      if (r) best = q.ds >= 0 ? q.fl + (q.y - q.fl) * DESTRUCT.mul(q.ds) : q.y;
    }
    // 45.81：地標與大橋的模型碰撞
    if (margin === 0) for (const c of this.cols) { const bb = c.bb; if (x < bb[0] || x >= bb[2] || z < bb[1] || z >= bb[3]) continue; const t = c.at(x, z, y); if (t > best) best = t; }
    // 關渡大橋的拱：離拱肋所在的直線（兩側各一條）很近時，頂部 = 拱高
    if (!solid3) { const gb = this.gdBox; if (x > gb[0] && x < gb[2] && z > gb[1] && z < gb[3]) for (const r of this.gdRib) if (Math.abs(x - r.x) < 26 && Math.abs(z - r.z) < 26) best = Math.max(best, r.y); }
    // 淡江大橋：找最近的斷面
    const B = DJ_BRIDGE, D = B.data, C = B.cols, bb = this.djBox;
    if (x > bb[0] && x < bb[2] && z > bb[1] && z < bb[3]) {
      let bk = -1, bd = 1e9;
      for (let k = 0; k < B.n; k += 4) { const d = Math.hypot(x - D[k * C], z - D[k * C + 1]); if (d < bd) { bd = d; bk = k; } }
      for (let k = Math.max(0, bk - 4); k <= Math.min(B.n - 1, bk + 4); k++) { const d = Math.hypot(x - D[k * C], z - D[k * C + 1]); if (d < bd) { bd = d; bk = k; } }
      const o = (x - D[bk * C]) * D[bk * C + 2] + (z - D[bk * C + 1]) * D[bk * C + 3];
      const al = Math.abs((x - D[bk * C]) * -D[bk * C + 3] + (z - D[bk * C + 1]) * D[bk * C + 2]);
      if (al < B.step) {
        const S = this.djSec(bk);
        if (o > S.E2 - 2 - margin && o < S.E1 + 2 + margin && !(solid3 && y < this.djH(bk, o) + 1.5 - 6.5)) best = Math.max(best, this.djH(bk, o) + 1.5);      // 主橋的鋼箱梁約 4.6 m 厚
        const oc = (S.o1 + S.o2) / 2, ds = (bk - B.pylonK) * B.step;
        if (Math.abs(ds) < 14 && Math.abs(o - oc) < 13) best = Math.max(best, B.pylonH);
        // 索面（中央）：主塔與橋面之間的扇形
        if (!solid3 && Math.abs(o - oc) < 4) { const reach = ds < 0 ? MAIN_REACH : BACK_REACH, kk = 1 - Math.abs(ds) / reach; if (kk > 0) best = Math.max(best, this.djH(bk, oc) + (B.pylonH * 0.965 - this.djH(bk, oc)) * kk); }
      }
    }
    return best;
  }

  // ------------------------------------------------------------ 一般高架橋（分塊建立）
  update(cam: THREE.Vector3) {
    if (terrainMap() !== 'D03') return;
    this.updateBores(cam);
    d03TunnelCutsNear(cam.x, cam.z, (bi) => this.bores.has(bi));
    let best: string | null = null, bd = 1e18;
    for (const key of this.byChunk.keys()) {
      if (this.chunks.has(key)) continue;
      const [i, j] = key.split(',').map(Number);
      const dx = Math.max(0, Math.abs((i + 0.5) * CHUNK - cam.x) - CHUNK / 2), dz = Math.max(0, Math.abs((j + 0.5) * CHUNK - cam.z) - CHUNK / 2), d2 = dx * dx + dz * dz;
      if (d2 < R_VIS * R_VIS && d2 < bd) { bd = d2; best = key; }
    }
    if (this.job) { if (runJob(this.job, BUILD_MS.via)) this.job = null; }
    else if (best) { this.job = this.buildChunk(best); if (runJob(this.job, BUILD_MS.via)) this.job = null; }
    for (const [key, ms] of this.chunks) {
      const [i, j] = key.split(',').map(Number);
      const dx = Math.max(0, Math.abs((i + 0.5) * CHUNK - cam.x) - CHUNK / 2), dz = Math.max(0, Math.abs((j + 0.5) * CHUNK - cam.z) - CHUNK / 2);
      if (Math.hypot(dx, dz) > R_VIS + 2000) { for (const m of ms) { this.group.remove(m); m.geometry.dispose(); } this.chunks.delete(key); }
    }
  }
  prebuild(cam: THREE.Vector3, r = R_VIS) {
    if (this.job) { finishJob(this.job); this.job = null; }
    if (terrainMap() === 'D03') { this.updateBores(cam, true); d03TunnelCutsNear(cam.x, cam.z, (bi) => this.bores.has(bi)); }
    for (const key of this.byChunk.keys()) {
      if (this.chunks.has(key)) continue;
      const [i, j] = key.split(',').map(Number);
      const dx = Math.max(0, Math.abs((i + 0.5) * CHUNK - cam.x) - CHUNK / 2), dz = Math.max(0, Math.abs((j + 0.5) * CHUNK - cam.z) - CHUNK / 2);
      if (Math.hypot(dx, dz) < r) finishJob(this.buildChunk(key));
    }
  }
  /** 分幀建立一塊：每建幾段就交還控制權；頂點累積到約 2 萬個就先做成一個網格（轉成型別陣列、上傳顯示卡的量不會集中在同一幀） */
  private *buildChunk(key: string): BuildJob {
    const S = d03Struct(), out: THREE.Mesh[] = [];
    let G = new Geo();
    const flush = () => {
      const g = G.build(); G = new Geo(); if (g) freeGeoAfterUpload(g);      // 46.48：一般高架、道路（不做碰撞網格）上傳後丟掉 CPU 端陣列
      if (!g) return;
      if (this.chunks.get(key) !== out) { g.dispose(); return; }      // 建到一半時這一塊已經離開範圍
      const m = new THREE.Mesh(g, this.mat); m.receiveShadow = true; m.matrixAutoUpdate = false; this.group.add(m); out.push(m);
    };
    this.chunks.set(key, out);      // 先登記（建到一半時不會被重複挑中；已做好的部分先顯示）
    for (const li of this.byChunk.get(key) || []) {
      const it = this.line(S.lines[li], li, () => G, () => { if (G.pos.length > 60000) flush(); });
      for (;;) { if (it.next().done) break; yield; if (this.chunks.get(key) !== out) return; }
    }
    flush();
  }
  /** 45.28：(x, z) 是否在「另一條比較優先的線」的橋面上（高度差 1.2 m 內）。優先 = 比較寬，一樣寬時編號小的 */
  private covered(x: number, z: number, y: number, li: number, w: number, m = 0.35, any = false): boolean {
    const l = this.cells.get(Math.floor(x / 64) * 65536 + Math.floor(z / 64));
    if (l) for (const si of l) {
      const s = this.segs[si];
      if (s.li === undefined || s.li === li || any ? s.li === undefined || s.li === li : s.w < w || (s.w === w && s.li > li)) continue;
      // 46.03：落地的段也畫了（貼地路面），一樣算
      const dx = s.bx - s.ax, dz = s.bz - s.az, L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / L2));
      if (Math.hypot(x - s.ax - dx * t, z - s.az - dz * t) < s.w / 2 - m && Math.abs(s.ya + (s.yb - s.ya) * t - y) < 1.2) return true;
    }
    return false;
  }
  /** 有幾條比較優先的線蓋在這一點附近（Unreal 版重疊的橋面一層層往下墊） */
  private rank(x: number, z: number, y: number, li: number, w: number): number {
    const l = this.cells.get(Math.floor(x / 64) * 65536 + Math.floor(z / 64)), on = new Set<number>();
    if (l) for (const si of l) { const s = this.segs[si]; if (s.li === undefined || s.li === li || s.w < w || (s.w === w && s.li > li)) continue; const dx = s.bx - s.ax, dz = s.bz - s.az, t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz || 1))); if (Math.hypot(x - s.ax - dx * t, z - s.az - dz * t) < (s.w + w) / 2 && Math.abs(s.ya + (s.yb - s.ya) * t - y) < 1.2) on.add(s.li); }
    return Math.max(1, on.size);
  }
  private *line(l: { pts: Float32Array; kind: number; w: number; main: number; wall?: number; reach?: number; walls?: Uint8Array; a0?: number; land?: number[] }, li: number, geo: () => Geo, step: () => void): BuildJob {
    const n = l.pts.length / 4, P = l.pts, TH = 2.2, rail = l.kind === 1, UP = [0, 1, 0], DN = [0, -1, 0];
    const S = d03Struct();
    // 每個點的左右方向（相鄰兩段的平均）
    const side: number[][] = [];
    for (let k = 0; k < n; k++) {
      const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
      let dx = P[b * 4] - P[a * 4], dz = P[b * 4 + 1] - P[a * 4 + 1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
      side.push([-dz, dx]);
    }
    // 45.28（導演：道路、橋梁銜接不要有斷層、重疊）：端點只接到另一條線時（頭尾相連），接點的左右方向取兩條線的平均（不會一邊開口、一邊重疊），
    //   寬度從對方的寬度在 160 m 內漸變成自己的寬度（關渡大橋 38 → 引道 28 不會突然變窄）
    const hwk = new Float32Array(n).fill(l.w / 2);
    for (const end of [0, 1] as const) {
      const q = end ? n - 1 : 0, ek = Math.round(P[q * 4] * 2) + ',' + Math.round(P[q * 4 + 1] * 2), J = (this.ends.get(ek) || []).filter((e) => e.li !== li);
      if (J.length !== 1) continue;
      const o = S.lines[J[0].li], on = o.pts.length / 4, oq = J[0].end ? on - 2 : 1, oq0 = J[0].end ? on - 1 : 0;
      // 對方在接點的方向（從對方內部指向接點）
      let ox = o.pts[oq0 * 4] - o.pts[oq * 4], oz = o.pts[oq0 * 4 + 1] - o.pts[oq * 4 + 1]; const oL = Math.hypot(ox, oz) || 1; ox /= oL; oz /= oL;
      if (end) { ox = -ox; oz = -oz; }
      // 自己的方向（沿著點的順序）= (side[1], −side[0])；對方延續過來的方向：起點時就是 (ox, oz)，終點時是反向（上面已經反過來）
      const sd = side[q], mx = sd[1] + ox, mz = -sd[0] + oz, mL = Math.hypot(mx, mz);
      if (mL > 0.5) side[q] = [-mz / mL, mx / mL];      // 夾角太大（迴轉）時不平均
      const ow = o.w / 2;
      if (ow > l.w / 2 + 0.1) {
        let acc = 0;
        for (let i = 0; i < n; i++) {
          const k = end ? n - 1 - i : i;
          if (i) { const kp = end ? k + 1 : k - 1; acc += Math.hypot(P[k * 4] - P[kp * 4], P[k * 4 + 1] - P[kp * 4 + 1]); }
          if (acc > 160) break;
          const t = acc / 160, sm = t * t * (3 - 2 * t);
          hwk[k] = Math.max(hwk[k], ow + (l.w / 2 - ow) * sm);
        }
      }
    }
    // land（Unreal 版的台64 匝道）：[頭, 尾] 落到平面路的那一頭，前 16 m 不做護欄（路面在街道下面，護欄會站在路中間），再 24 m 慢慢長高
    const nose = new Float64Array(n).fill(1);
    if (l.land) for (const e of [0, 1]) if (l.land[e]) for (let i = 0, c = 0; i < n; i++) { const k = e ? n - 1 - i : i, q = e ? k + 1 : k - 1; if (i) c += Math.hypot(P[k * 4] - P[q * 4], P[k * 4 + 1] - P[q * 4 + 1]); nose[k] = Math.min(nose[k], Math.max(0, Math.min(1, (c - 16) / 24))); }
    let along = l.a0 || 0, lastPier = along - PIER * 0.5;      // a0：標線、燈光從哪裡數起（Unreal 版的台64 要和洞口那段對得起來）
    for (let k = 0; k < n - 1; k++) {
      if (k && (k & 3) === 0) { step(); yield; }
      const G = geo(), wall = l.walls ? l.walls[k] : l.wall;      // walls：一條線裡哪幾段是擋土牆
      const x0 = P[k * 4], z0 = P[k * 4 + 1], y0 = P[k * 4 + 2], x1 = P[k * 4 + 4], z1 = P[k * 4 + 5], y1 = P[k * 4 + 6];
      const g0 = P[k * 4 + 3], g1 = P[k * 4 + 7];
      const s0 = side[k], s1 = side[k + 1], L = Math.hypot(x1 - x0, z1 - z0);
      const hw = hwk[k], hwB = hwk[k + 1];
      // 46.03（使用者：台 64 的高架在半空中斷頭、沒接上地面）：已經落地的部分原本不畫，但地面道路貼圖也把這段（Overture 標成橋／高架）排除了 → 兩邊都沒有路。
      //   改成畫一片貼地的路面（只有路面，沒有側面、護欄、橋墩），和地面道路齊平接上
      if (y0 - g0 < 0.6 && y1 - g1 < 0.6) {
        const cov = this.covered(x0 + s0[0] * hw, z0 + s0[1] * hw, y0, li, l.w) && this.covered(x0 - s0[0] * hw, z0 - s0[1] * hw, y0, li, l.w) && this.covered(x1 + s1[0] * hwB, z1 + s1[1] * hwB, y1, li, l.w) && this.covered(x1 - s1[0] * hwB, z1 - s1[1] * hwB, y1, li, l.w);
        if (!rail && l.main !== 2 && l.main !== 3 && !cov) {
          // 46.55：接到架高段的那一點用架高段的路面高（roadJoin.structHugVertexY；原本交界差 0.3～0.5 m 的台階）
          const e0 = k > 0 && !structHug(P, k - 1), e1 = k + 1 < n - 1 && !structHug(P, k + 1);
          // 46.55：線的頭尾：路面中心貼地面中心（roadJoin.structHugVertexY）
          const ye0 = e0 ? Math.max(y0, g0 + 0.1) : k === 0 ? Math.max(g0, gy(x0, z0, g0)) + 0.06 : null, ye1 = e1 ? Math.max(y1, g1 + 0.1) : k + 1 === n - 1 ? Math.max(g1, gy(x1, z1, g1)) + 0.06 : null;
          const L1 = (s: number[], x: number, z: number, y: number, o: number, ey: number | null) => [x + s[0] * o, ey ?? Math.max(y, gy(x + s[0] * o, z + s[1] * o, y)) + 0.06, z + s[1] * o];
          G.face(L1(s0, x0, z0, g0, -hw, ye0), L1(s1, x1, z1, g1, -hwB, ye1), L1(s1, x1, z1, g1, hwB, ye1), L1(s0, x0, z0, g0, hw, ye0), [-hw, along], [-hwB, along + L], [hwB, along + L], [hw, along], P_ROAD + Math.min(0.45, l.w / 100), UP);
        }
        along += L; continue;
      }
      // 45.28：被另一條（較寬的）線的橋面整個蓋住的段不畫橋面與護欄（匝道分岔處不重疊）；部分重疊的抬高 0.15 m（不會閃）
      const cv = (s: number[], x: number, z: number, y: number, o: number) => this.covered(x + s[0] * o, z + s[1] * o, y, li, l.w);
      const cL = cv(s0, x0, z0, y0, -hw) && cv(s1, x1, z1, y1, -hwB), cR = cv(s0, x0, z0, y0, hw) && cv(s1, x1, z1, y1, hwB);
      const cM = cv(s0, x0, z0, y0, 0) && cv(s1, x1, z1, y1, 0), cA = !UE_PORTALS.on && cL && cR && cM;      // 夾在兩條並行的線中間時，左右邊各被一條蓋住、中間沒有：橋面還是要畫
      const cC = cv(s0, x0, z0, y0, 0) || cv(s1, x1, z1, y1, 0) || cL || cR;
      const lift = cC && !cA ? (UE_PORTALS.on ? -0.05 * this.rank(x0, z0, y0, li, l.w) : 0.15) : 0;      // Unreal 版：不跳過，一層層低 5 公分墊在下面，不會有洞
      // 高低要照「點」算，前後兩段共用的點才會一樣高；照「段」算會在接縫露出一排黑縫
      const lp = (s: number[], x: number, z: number, y: number, h: number) => cv(s, x, z, y, 0) || cv(s, x, z, y, -h) || cv(s, x, z, y, h) ? -0.05 * this.rank(x, z, y, li, l.w) : 0;
      const liftA = UE_PORTALS.on ? lp(s0, x0, z0, y0, hw) : lift, liftB = UE_PORTALS.on ? lp(s1, x1, z1, y1, hwB) : lift;
      const L0 = (s: number[], x: number, z: number, y: number, o: number) => [x + s[0] * o, y, z + s[1] * o];
      const a0 = along, a1 = along + L;
      const top = rail ? P_RAIL_TOP : P_ROAD + Math.min(0.45, l.w / 100);
      const SP = [s0[0], 0, s0[1]], SN = [-s0[0], 0, -s0[1]];
      const ya = Math.max(y0, g0 + 0.1) + liftA, yb = Math.max(y1, g1 + 0.1) + liftB;      // 46.03：橋面低於地形（被地形吃掉）的地方抬到地面上
      // 橋面（u = 離中心的距離，v = 沿路距離）
      //   Unreal 版的台64 匝道斜著收進主線時，兩條路面都有坡度，匝道的角會高過主線：蓋在主線上的角逐個壓到主線路面下 8 公分
      const under = (s: number[], x: number, z: number, y: number, o: number) => { const t = !l.walls && UE_PORTALS.top ? UE_PORTALS.top(x + s[0] * o, z + s[1] * o, y) : null; return L0(s, x, z, t === null ? y : Math.min(y, t - 0.08), o); };
      if (!cA) G.face(under(s0, x0, z0, ya, -hw), under(s1, x1, z1, yb, -hwB), under(s1, x1, z1, yb, hwB), under(s0, x0, z0, ya, hw), [-hw, a0], [-hwB, a1], [hwB, a1], [hw, a0], top, UP);
      // 側面與底面（箱型梁：底部比橋面窄一點）
      const bw = hw * 0.78, bwB = hwB * 0.78;
      if (wall) {
        // 46.69（觀音山隧道五股端的台64 平面路段，d03T64Ends.ts）：路堤——兩側擋土牆從路面邊一路到地面下 1 m（不是箱型梁＋橋墩）
        const wb = (s: number[], x: number, z: number, y: number, o: number) => Math.min(y - TH, gy(x + s[0] * o, z + s[1] * o, y - TH) - 1);
        if (!cR) { const b0 = wb(s0, x0, z0, ya, hw), b1 = wb(s1, x1, z1, yb, hwB); G.face(L0(s0, x0, z0, ya, hw), L0(s1, x1, z1, yb, hwB), L0(s1, x1, z1, b1, hwB), L0(s0, x0, z0, b0, hw), [0, 0], [L, 0], [L, b1 - yb], [0, b0 - ya], P_CONC, SP); }
        if (!cL) { const b0 = wb(s0, x0, z0, ya, -hw), b1 = wb(s1, x1, z1, yb, -hwB); G.face(L0(s0, x0, z0, b0, -hw), L0(s1, x1, z1, b1, -hwB), L0(s1, x1, z1, yb, -hwB), L0(s0, x0, z0, ya, -hw), [0, b0 - ya], [L, b1 - yb], [L, 0], [0, 0], P_CONC, SN); }
      } else {
      if (!cR) G.face(L0(s0, x0, z0, ya, hw), L0(s1, x1, z1, yb, hwB), L0(s1, x1, z1, y1 - TH, bwB), L0(s0, x0, z0, y0 - TH, bw), [0, 0], [L, 0], [L, -TH], [0, -TH], P_CONC, SP);
      if (!cL) G.face(L0(s0, x0, z0, y0 - TH, -bw), L0(s1, x1, z1, y1 - TH, -bwB), L0(s1, x1, z1, yb, -hwB), L0(s0, x0, z0, ya, -hw), [0, -TH], [L, -TH], [L, 0], [0, 0], P_CONC, SN);
      G.face(L0(s0, x0, z0, y0 - TH, bw), L0(s1, x1, z1, y1 - TH, bwB), L0(s1, x1, z1, y1 - TH, -bwB), L0(s0, x0, z0, y0 - TH, -bw), [0, -TH], [L, -TH], [L, -TH], [0, -TH], P_CONC, DN);
      }
      // 護欄（高 1.1 m、厚 0.45 m）；45.28：落在另一條線橋面上的那一側不做（匝道分岔處，護欄不會橫過主線）
      for (const sg of [-1, 1]) {
        if (UE_PORTALS.on && (this.covered(x0 + s0[0] * sg * hw, z0 + s0[1] * sg * hw, y0, li, 0, 0.8, true) || this.covered(x1 + s1[0] * sg * hwB, z1 + s1[1] * sg * hwB, y1, li, 0, 0.8, true) || (UE_PORTALS.main && (UE_PORTALS.main(x0 + s0[0] * sg * hw, z0 + s0[1] * sg * hw, y0) || UE_PORTALS.main(x1 + s1[0] * sg * hwB, z1 + s1[1] * sg * hwB, y1))))) continue;      // 護欄不可以橫在別條線的路面上
        if (sg < 0 ? cv(s0, x0, z0, y0, -hw) || cv(s1, x1, z1, y1, -hwB) : cv(s0, x0, z0, y0, hw) || cv(s1, x1, z1, y1, hwB)) continue;
        const o0 = sg * hw, o1 = sg * (hw - 0.45), p0 = sg * hwB, p1 = sg * (hwB - 0.45), H0 = rail ? 1.4 : 1.1, Ha = H0 * nose[k], Hb = H0 * nose[k + 1]; if (Ha + Hb <= 0) continue;
        const A = (s: number[], x: number, z: number, y: number, o: number, dy: number) => L0(s, x, z, y + dy, o);
        const OUT = sg > 0 ? SP : SN, IN = sg > 0 ? SN : SP;
        G.face(A(s0, x0, z0, ya, o1, 0), A(s1, x1, z1, yb, p1, 0), A(s1, x1, z1, yb, p1, Hb), A(s0, x0, z0, ya, o1, Ha), [0, 0], [L, 0], [L, Hb], [0, Ha], P_PARAPET, IN);
        G.face(A(s0, x0, z0, ya, o0, Ha), A(s1, x1, z1, yb, p0, Hb), A(s1, x1, z1, yb, p0, 0), A(s0, x0, z0, ya, o0, 0), [0, Ha], [L, Hb], [L, 0], [0, 0], P_PARAPET, OUT);
        G.face(A(s0, x0, z0, ya, Math.min(o0, o1), Ha), A(s1, x1, z1, yb, Math.min(p0, p1), Hb), A(s1, x1, z1, yb, Math.max(p0, p1), Hb), A(s0, x0, z0, ya, Math.max(o0, o1), Ha), [0, H0], [L, H0], [L, H0], [0, H0], P_PARAPET, UP);
      }
      if (wall && l.walls) lastPier = Math.max(lastPier, a1 - PIER);      // 過了擋土牆那段再從頭數，不然會補一排在半空
      // 橋墩（含帽梁）。淡江大橋主橋的兩條車道（main = 2）由 buildMain 放橋墩
      if (l.main !== 2 && l.main !== 3 && !wall) for (let d = Math.ceil((lastPier + PIER) - a0); a0 + d <= a1; d += PIER) {      // 46.69：路堤（wall）不放橋墩
        const t = d / L, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t, y = y0 + (y1 - y0) * t, g = g0 + (g1 - g0) * t;
        lastPier = a0 + d;
        if (l.reach ? y - Math.min(gy(x, z, g), g) < TH + 0.4 : y - g < 4) continue;      // 46.69：d03T64Ends 的新線看畫出來的地形（旁邊另一個方向的路塹會把地形壓低），箱型梁底下有空隙就放橋墩
        const gr = g < 0.3 ? -8 : Math.min(gy(x, z, g), g) - 1;
        const yaw = Math.atan2(s0[0], s0[1]);
        const pw = rail ? 2.2 : Math.min(4.6, hw * 0.36);
        G.box(x, (gr + y - TH) / 2, z, 1.7, (y - TH - gr) / 2, pw, yaw, P_PIER);
        G.box(x, y - TH - 1.1, z, 2.0, 1.1, hw * 0.8, yaw, P_PIER);
      }
      along = a1;
    }
  }

  // ------------------------------------------------------------ 淡江大橋淡水端：螺旋自行車／人行引道與管理中心（第 45.28 版）
  /**
   * 導演給的空拍照：淡水端的「橋梁管理中心」（OpenStreetMap 的圓形建築，3 層）外面繞著一圈自行車／人行引道，從橋上的自行車道一路降到地面。
   *   位置、半徑：OSM 建築外形（圓心 (2040, −325)、半徑 41.6 = 真實 20.8 m × 2）、OSM 的引道線（橋上自行車道 → 繞建築北側的人行橋段，離圓心 50～73）。
   *   引道：從淡江大橋主橋淡水端的人行道邊緣（橋面高 14 m）沿 OSM 自行車道往東北上到台地，接上繞建築的螺旋（半徑 56），繞約 310 度降到地面。
   *   【提案】引道寬 8（真實 4 m × 2）、離地至少 3.5 m、螺旋起點離地 6 m、圓柱每 20 m 一支（半徑 1.1）
   *   建築（照片）：一樓淺灰石材＋橫窗、二樓一圈露台、二樓玻璃帶＋白色簷口、三樓較小的圓筒偏向西北、屋頂金屬板＋太陽能板。
   *   【提案】樓高 4.2 / 4.5 / 4.0 m；露台半徑 43.5、二樓半徑 37、三樓半徑 22
   */
  private buildSpiral() {
    const G = new Geo(), CX = 2040, CZ = -325, R = 56, HW = 4;
    const gr = (x: number, z: number) => gy(x, z, 24);
    // ---- 引道中心線
    // 45.28（導演：照 OSM 折線走的那一段歪歪扭扭、接不順）：改成貼著汽車引橋（OSM 同一條路的高架，資料第 234 條）的內側往上，
    //   到台地邊再用一段三次曲線順順地切進螺旋的起點（切線方向一致）。最後整條用 Chaikin 磨平折角。
    const car = [[1759, -27], [1767, -49], [1776, -71], [1785, -92], [1794, -114], [1803, -135], [1814, -156], [1825, -176], [1836, -197], [1847, -217], [1860, -237], [1873, -256]];
    const OFF = 17;
    const ctl: number[][] = [[1756, 45]];
    for (let i = 0; i < car.length; i++) {
      const a = car[Math.max(0, i - 1)], c = car[Math.min(car.length - 1, i + 1)], dx = c[0] - a[0], dz = c[1] - a[1], L = Math.hypot(dx, dz);
      ctl.push([car[i][0] - dz / L * OFF, car[i][1] + dx / L * OFF]);
    }
    const th0 = Math.atan2(-351 - CZ, 1971 - CX), sweep = 310 / 180 * Math.PI;
    const S0 = [CX + Math.cos(th0) * R, CZ + Math.sin(th0) * R], T1 = [-Math.sin(th0), Math.cos(th0)];
    { const p0 = ctl[ctl.length - 1], q = ctl[ctl.length - 2], tl = Math.hypot(p0[0] - q[0], p0[1] - q[1]), T0 = [(p0[0] - q[0]) / tl, (p0[1] - q[1]) / tl];
      const D = Math.hypot(S0[0] - p0[0], S0[1] - p0[1]) / 3;
      const c1 = [p0[0] + T0[0] * D, p0[1] + T0[1] * D], c2 = [S0[0] - T1[0] * D, S0[1] - T1[1] * D];
      for (let k = 1; k < 12; k++) { const t = k / 12, u = 1 - t;
        ctl.push([u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * S0[0], u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * S0[1]]); } }
    let sm = ctl;
    for (let it = 0; it < 2; it++) { const o: number[][] = [sm[0]]; for (let k = 0; k + 1 < sm.length; k++) { const a = sm[k], c = sm[k + 1]; o.push([a[0] * 0.75 + c[0] * 0.25, a[1] * 0.75 + c[1] * 0.25], [a[0] * 0.25 + c[0] * 0.75, a[1] * 0.25 + c[1] * 0.75]); } o.push(sm[sm.length - 1]); sm = o; }
    const pts: number[][] = [];
    for (let i = 0; i + 1 < sm.length; i++) {
      const a = sm[i], b = sm[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 6));
      for (let k = 0; k < n; k++) pts.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
    }
    const nBr = pts.length;
    const nS = Math.ceil(R * sweep / 5);
    for (let k = 0; k <= nS; k++) { const th = th0 + sweep * k / nS; pts.push([CX + Math.cos(th) * R, CZ + Math.sin(th) * R]); }
    // ---- 高度
    const cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    const sTop = cum[nBr], yTop = gr(pts[nBr][0], pts[nBr][1]) + 6, y0 = 14.0;
    const P = new Float32Array(pts.length * 4);
    for (let k = 0; k < pts.length; k++) {
      const g = gr(pts[k][0], pts[k][1]);
      let y: number;
      if (k <= nBr) y = Math.max(y0 + (yTop - y0) * cum[k] / sTop, g + 3.5);
      else { const t = (cum[k] - sTop) / (cum[cum.length - 1] - sTop); y = Math.max(yTop + (g + 0.15 - yTop) * Math.min(1, t * 1.04), g + 0.15); }
      P[k * 4] = pts[k][0]; P[k * 4 + 1] = pts[k][1]; P[k * 4 + 2] = y; P[k * 4 + 3] = g;
    }
    // 平滑（台地邊緣的地面高度跳動不要讓路面跟著跳）
    for (let it = 0; it < 6; it++) for (let k = 1; k < pts.length - 1; k++) P[k * 4 + 2] = Math.max(P[k * 4 + 3] + (k > nBr ? 0.15 : 3.5), (P[k * 4 - 2] + P[k * 4 + 2] * 2 + P[k * 4 + 6]) / 4);
    const line = { pts: P, kind: 0, w: HW * 2, main: 2 };
    const it = this.line(line, -1, () => G, () => {}); while (!it.next().done) { /* 一次建完 */ }
    // 路面換成淺灰水泥（line() 畫的是瀝青車道）：把剛剛的 P_ROAD 改成 P_RAMP
    for (let i = 0; i < G.part.length; i++) if (Math.floor(G.part[i] + 1e-4) === P_ROAD) G.part[i] = P_RAMP;
    // 圓柱
    for (let k = 0, last = -1e9; k < pts.length; k++) {
      if (cum[k] - last < 20) continue;
      const x = P[k * 4], z = P[k * 4 + 1], y = P[k * 4 + 2], g = P[k * 4 + 3];
      if (y - g < 2.5) continue;
      last = cum[k];
      this.cyl(G, x, z, 1.1, g - 1, y - 2.2, P_PIER, 10);
    }
    // 碰撞
    this.addColl(P, HW * 2);
    // ---- 管理中心
    const g0 = Math.min(gr(CX, CZ), gr(CX - 40, CZ), gr(CX + 40, CZ), gr(CX, CZ - 40), gr(CX, CZ + 40));
    const b = g0 - 0.5, f1 = g0 + 4.2, f2 = f1 + 4.5, f3 = f2 + 4.0;
    this.cyl(G, CX, CZ, 41.6, b, f1, P_STONE, 64);
    this.disc(G, CX, CZ, 43.5, f1 + 0.5, P_PARAPET, 64); this.cyl(G, CX, CZ, 43.5, f1 - 0.1, f1 + 0.5, P_WHITE, 64);      // 露台的樓板
    this.cyl(G, CX, CZ, 43.2, f1 + 0.5, f1 + 1.6, P_RAILING, 64, true);                                              // 露台欄杆
    this.cyl(G, CX, CZ, 37, f1 + 0.5, f2 - 0.6, P_GLASS, 64);
    this.cyl(G, CX, CZ, 38, f2 - 0.6, f2 + 0.4, P_WHITE, 64);
    this.disc(G, CX, CZ, 38, f2 + 0.4, P_ROOFM, 64);
    const C3x = CX - 13, C3z = CZ - 9;
    this.cyl(G, C3x, C3z, 22, f2 + 0.4, f3 - 0.5, P_GLASS, 40);
    this.cyl(G, C3x, C3z, 22.8, f3 - 0.5, f3 + 0.3, P_WHITE, 40);
    this.disc(G, C3x, C3z, 22.8, f3 + 0.3, P_ROOFM, 40);
    // 太陽能板：二樓屋頂（三樓圓筒外面的月牙形部分）與三樓屋頂，排成一圈一圈
    const panel = (x: number, z: number, y: number, yaw: number) => {
      const c = Math.cos(yaw), s = Math.sin(yaw), w = 3.6, d = 2.2;
      const Q = (u: number, v: number, h: number) => [x + u * c + v * s, y + h, z - u * s + v * c];
      G.face(Q(-w, -d, 0.35), Q(w, -d, 0.35), Q(w, d, 0.75), Q(-w, d, 0.75), [0, 0], [w * 2, 0], [w * 2, d * 2], [0, d * 2], P_SOLAR, [0, 1, 0]);
    };
    for (const [rr, cnt] of [[31, 22], [24.5, 16]] as [number, number][]) for (let i = 0; i < cnt; i++) {
      const a = (i / cnt) * Math.PI * 2, x = CX + Math.cos(a) * rr, z = CZ + Math.sin(a) * rr;
      if (Math.hypot(x - C3x, z - C3z) < 26.5) continue;
      if (i % 4 === 3) continue;      // 照片：板子成組排列，中間留走道
      panel(x, z, f2 + 0.4, -a + Math.PI / 2);
    }
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; if (i % 3 === 2) continue; panel(C3x + Math.cos(a) * 15, C3z + Math.sin(a) * 15, f3 + 0.3, -a + Math.PI / 2); }
    // 外圈的汽車匝道（OSM「淡水端」）落地之後繞建築南側那半圈：照片裡兩側是白色的矮牆（地面的路面由地形畫）。【提案】牆在路中心兩側 11.5、高 1.1
    const ring = [[2125, -339], [2127, -328], [2130, -314], [2130, -299], [2129, -284], [2125, -269], [2120, -255], [2113, -242], [2104, -229], [2094, -218], [2082, -208], [2069, -200], [2055, -194], [2040, -189], [2025, -187], [2009, -186], [1994, -188], [1979, -192], [1964, -197], [1948, -206], [1936, -215], [1921, -231], [1900, -254]];
    for (const sg of [-1, 1]) for (let k = 0; k + 1 < ring.length; k++) {
      const a = ring[k], c = ring[k + 1], dx = c[0] - a[0], dz = c[1] - a[1], L = Math.hypot(dx, dz) || 1, sx = -dz / L * sg, sz = dx / L * sg;
      const pa = ring[Math.max(0, k - 1)], pc = ring[Math.min(ring.length - 1, k + 2)];
      const n0 = [-(c[1] - pa[1]), c[0] - pa[0]], n1 = [-(pc[1] - a[1]), pc[0] - a[0]], l0 = Math.hypot(n0[0], n0[1]), l1 = Math.hypot(n1[0], n1[1]);
      const A = [a[0] + n0[0] / l0 * 11.5 * sg, a[1] + n0[1] / l0 * 11.5 * sg], C = [c[0] + n1[0] / l1 * 11.5 * sg, c[1] + n1[1] / l1 * 11.5 * sg];
      const ga = gr(A[0], A[1]), gc = gr(C[0], C[1]);
      const W = (q: number[], g: number, o: number, h: number) => [q[0] + sx * o, g + h, q[1] + sz * o];
      G.face(W(A, ga, 0, -1), W(C, gc, 0, -1), W(C, gc, 0, 1.1), W(A, ga, 0, 1.1), [0, 0], [L, 0], [L, 1.1], [0, 1.1], P_WHITE, [-sx, 0, -sz]);
      G.face(W(A, ga, 0.45, -1), W(C, gc, 0.45, -1), W(C, gc, 0.45, 1.1), W(A, ga, 0.45, 1.1), [0, 0], [L, 0], [L, 1.1], [0, 1.1], P_WHITE, [sx, 0, sz]);
      G.face(W(A, ga, 0, 1.1), W(C, gc, 0, 1.1), W(C, gc, 0.45, 1.1), W(A, ga, 0.45, 1.1), [0, 0], [L, 0], [L, 0.45], [0, 0.45], P_WHITE, [0, 1, 0]);
    }
    const geo = G.build(); if (!geo) return;
    const m = new THREE.Mesh(geo, this.mat); m.name = 'djSpiral'; m.receiveShadow = true; m.castShadow = true; m.matrixAutoUpdate = false; this.group.add(m);
    // 建築的碰撞：管理中心照 OSM 的一般建築（Buildings.ts 只是不畫它，碰撞照舊）
  }
  /** 圓筒（側面，平滑法線；u = 弧長、v = 高度）；inward：雙面（欄杆從內側也看得到） */
  private cyl(G: Geo, cx: number, cz: number, r: number, y0: number, y1: number, p: number, N: number, inward = false) {
    for (let j = 0; j < N; j++) {
      const a0 = (j / N) * Math.PI * 2, a1 = ((j + 1) / N) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const A = [cx + c0 * r, y0, cz + s0 * r], B = [cx + c1 * r, y0, cz + s1 * r], C = [cx + c1 * r, y1, cz + s1 * r], D = [cx + c0 * r, y1, cz + s0 * r];
      const n0 = [c0, 0, s0], n1 = [c1, 0, s1], u0 = r * a0, u1 = r * a1, h = y1 - y0;
      G.triS(A, B, C, n0, n1, n1, [u0, 0], [u1, 0], [u1, h], p); G.triS(A, C, D, n0, n1, n0, [u0, 0], [u1, h], [u0, h], p);
      if (inward) { const m0 = [-c0, 0, -s0], m1 = [-c1, 0, -s1]; G.triS(A, C, B, m0, m1, m1, [u0, 0], [u1, h], [u1, 0], p); G.triS(A, D, C, m0, m0, m1, [u0, 0], [u0, h], [u1, h], p); }
    }
  }
  private disc(G: Geo, cx: number, cz: number, r: number, y: number, p: number, N: number) {
    const up = [0, 1, 0];
    for (let j = 0; j < N; j++) {
      const a0 = (j / N) * Math.PI * 2, a1 = ((j + 1) / N) * Math.PI * 2;
      const A = [cx + Math.cos(a0) * r, y, cz + Math.sin(a0) * r], B = [cx + Math.cos(a1) * r, y, cz + Math.sin(a1) * r];
      G.triS([cx, y, cz], A, B, up, up, up, [cx, cz], [A[0], A[2]], [B[0], B[2]], p);
    }
  }
  /** 把一條線（x, z, y, g）加進碰撞的線段表 */
  private addColl(P: Float32Array, w: number) {
    const n = P.length / 4;
    for (let k = 0; k < n - 1; k++) {
      const ax = P[k * 4], az = P[k * 4 + 1], bx = P[k * 4 + 4], bz = P[k * 4 + 5], si = this.segs.length;
      this.segs.push({ ax, az, bx, bz, ya: P[k * 4 + 2], yb: P[k * 4 + 6], w });
      for (let a = Math.floor((Math.min(ax, bx) - w) / 64); a <= Math.floor((Math.max(ax, bx) + w) / 64); a++) for (let b = Math.floor((Math.min(az, bz) - w) / 64); b <= Math.floor((Math.max(az, bz) + w) / 64); b++) {
        const key = a * 65536 + b; let c = this.cells.get(key); if (!c) this.cells.set(key, (c = [])); c.push(si);
      }
    }
  }

  // ------------------------------------------------------------ 漁人碼頭：防波堤商店街（上面是木棧道）、福容大飯店（第 45.28 版）
  /**
   * 導演：防波堤上那棟長條建築是對的（OSM），只是貼圖用錯了；另外要有淡水福容大飯店。外形：OSM（tools/build_d03_landmarks.py）。
   *   防波堤：一層的商店街，屋頂就是 330 多公尺長的木棧道（交通部觀光署：碼頭上設有 330 多公尺的木棧道）。
   *     【提案】一樓高 4.5 m；屋頂四周欄杆 1.1 m；米色立柱每 6 m
   *   福容大飯店（照片）：白牆＋藍框窗、一樓藍色拱廊、上層往內退縮、兩座深藍色尖頂塔樓。
   *     【提案】10 層：裙樓 2 層 7.5 m、主體到 30.6 m（內縮 6）、頂層到 37.2 m（內縮 14）；塔樓 16 × 16、再高 8.5 m＋尖頂 10 m
   */
  private lmk: { poly: number[]; y: number; bb: number[]; ds: number; fl: number }[] = [];
  /** 地標用的小工具：外牆（uv = 沿牆弧長、離地高度）、平屋頂、碰撞外形 */
  private kit(G: Geo) {
    const gr = (x: number, z: number, f: number) => gy(x, z, f);
    // 一圈外牆（多邊形 → 牆面；uv = 沿牆弧長、離地高度）
    const walls = (poly: number[], y0: number, y1: number, base: number, p: number, both = false) => {
      const n = poly.length / 2; let A2 = 0;
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; A2 += poly[i * 2] * poly[j * 2 + 1] - poly[j * 2] * poly[i * 2 + 1]; }
      const sg = A2 > 0 ? 1 : -1; let u = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, ax = poly[i * 2], az = poly[i * 2 + 1], bx = poly[j * 2], bz = poly[j * 2 + 1], L = Math.hypot(bx - ax, bz - az) || 1;
        const nx = (bz - az) / L * sg, nz = -(bx - ax) / L * sg;
        G.face([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], [u, y0 - base], [u + L, y0 - base], [u + L, y1 - base], [u, y1 - base], p, [nx, 0, nz]);
        if (both) G.face([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], [u, y0 - base], [u + L, y0 - base], [u + L, y1 - base], [u, y1 - base], p, [-nx, 0, -nz]);
        u += L;
      }
    };
    const roof = (poly: number[], y: number, p: number, ax = [1, 0]) => {
      const n = poly.length / 2, v2: THREE.Vector2[] = [];
      for (let i = 0; i < n; i++) v2.push(new THREE.Vector2(poly[i * 2], poly[i * 2 + 1]));
      const up = [0, 1, 0], UV = (q: THREE.Vector2) => [q.x * ax[0] + q.y * ax[1], -q.x * ax[1] + q.y * ax[0]];
      for (const t of THREE.ShapeUtils.triangulateShape(v2, [])) {
        const a = v2[t[0]], b = v2[t[1]], c = v2[t[2]];
        G.triS([a.x, y, a.y], [b.x, y, b.y], [c.x, y, c.y], up, up, up, UV(a), UV(b), UV(c), p);
      }
    };
    const grounds = (poly: number[], f: number) => { const g: number[] = []; for (let i = 0; i < poly.length; i += 2) g.push(gr(poly[i], poly[i + 1], f)); return g; };
    const coll = (poly: number[], y: number) => {
      const bb = [1e9, 1e9, -1e9, -1e9]; for (let i = 0; i < poly.length; i += 2) { bb[0] = Math.min(bb[0], poly[i]); bb[1] = Math.min(bb[1], poly[i + 1]); bb[2] = Math.max(bb[2], poly[i]); bb[3] = Math.max(bb[3], poly[i + 1]); }
      let cx = 0, cz = 0; for (let i = 0; i < poly.length; i += 2) { cx += poly[i] * 2 / poly.length; cz += poly[i + 1] * 2 / poly.length; }
      const ds = DESTRUCT.classify(cx, cz, -1);      // 45.31：可破壞的地標：倒塌後碰撞照瓦礫堆的高度
      this.lmk.push({ poly, y, bb, ds: ds ? ds[0] - 2 : -1, fl: ds ? ds[1] : 0 });
    };
    return { gr, walls, roof, grounds, coll };
  }
  /**
   * 47.20（導演 2026-12-19：建築高度「全都配合地形的倍率」）：地標建築畫好之後整棟往上拉 BLD_HK 倍（地面 F 以上；F 以下的基座不動）。
   *   G 從第 v0 個頂點起（skip0～skip1 是植栽，不拉）、this.lmk（手寫的碰撞高度）從第 l0 筆起一起換；法線照縮放換算（斜面才會變），倒塌用的離地高度跟著頂點重算。
   *   貼圖的 v（離地高度）不變：和 101 一樣整棟等比拉高，每層、窗、翼板都變成 2 倍高（照片重做的細部才對得上）【提案】
   */
  private stretchUp(G: Geo, v0: number, l0: number, F: number, skip0 = 0, skip1 = 0) {
    const K = BLD_HK, s = (y: number) => (y > F ? F + (y - F) * K : y), n = G.pos.length / 3;
    for (let i = v0; i < n; i++) {
      if (i >= skip0 && i < skip1) continue;      // 綠籬、棕櫚這些植栽不拉高
      const yo = G.pos[i * 3 + 1], yn = s(yo);
      G.pos[i * 3 + 1] = yn; G.ctr[i * 3 + 1] = s(G.ctr[i * 3 + 1]);
      const nx = G.nor[i * 3], ny = G.nor[i * 3 + 1] / K, nz = G.nor[i * 3 + 2], l = Math.hypot(nx, ny, nz) || 1;
      G.nor[i * 3] = nx / l; G.nor[i * 3 + 1] = ny / l; G.nor[i * 3 + 2] = nz / l;
      if (G.des[i * 2] > 0 && G.des[i * 2 + 1] > 0) G.des[i * 2 + 1] = Math.max(0, yn - (yo - G.des[i * 2 + 1]));
    }
    for (let k = l0; k < this.lmk.length; k++) this.lmk[k].y = s(this.lmk[k].y);
  }
  /**
   * 45.31（導演：淡江大橋、關渡大橋、情人橋、福容飯店、龍騰文化可以破壞）：在建網格之前登記可破壞的區域（DESTRUCT）。
   *   福容大飯店、龍騰文化大樓：整棟一區。淡江大橋、關渡大橋：沿橋每 144 m 一段（打到哪裡斷哪裡），倒塌後掉到水面（岸上那段到地面），碰撞整段拿掉。
   *   45.44（導演指定）耐久改成飛彈發數：飯店 5、龍騰 5、橋每段 2（原 45.31 提案：飯店 400、龍騰 350、橋每段 260）
   */
  private registerDestructibles() {
    if (terrainMap() !== 'D03' || (DESTRUCT as any).viaReg) return;
    (DESTRUCT as any).viaReg = true;
    const bbOf = (polys: number[][], m: number) => { const b = [1e9, 1e9, -1e9, -1e9]; for (const P of polys) for (let i = 0; i < P.length; i += 2) { b[0] = Math.min(b[0], P[i] - m); b[1] = Math.min(b[1], P[i + 1] - m); b[2] = Math.max(b[2], P[i] + m); b[3] = Math.max(b[3], P[i + 1] + m); } return b; };
    const area = (name: string, polys: number[][], m: number, top: number, hp: number, parts?: number[]) => {
      const bb = bbOf(polys, m), cx = (bb[0] + bb[2]) / 2, cz = (bb[1] + bb[3]) / 2, fl = gy(cx, cz, 2) - 1;
      DESTRUCT.register({ name, bb, floor: fl, parts, cx, cz, r: Math.hypot(bb[2] - bb[0], bb[3] - bb[1]) / 2 - m, top: fl + top }, hp);
    };
    area('hotel', [...D03_LMK.hotel, D03_LMK.hotelTowers.flat()], 12, 60 * BLD_HK, 5, [P_HOTEL, P_HROOF, P_ROOFM]);      // 47.20：頂高 × BLD_HK
    area('lungteng', [D03_LMK.lungteng], 14, 45 * BLD_HK, 5);
    // 橋：沿中心線（點 i 的 x = X[i], z = Z[i]）每 SP 公尺一段；判斷 = 離最近的中心線點橫向 LAT 以內、落在這一段的點的範圍
    const spans = (name: string, X: number[], Z: number[], step: number, LAT: number, top: number) => {
      const n = X.length, per = Math.max(2, Math.round(144 / step));
      for (let a = 0; a < n - 1; a += per) {
        const b = Math.min(n - 1, a + per), mid = Math.floor((a + b) / 2);
        const xs = X.slice(a, b + 1), zs = Z.slice(a, b + 1);
        const bb = [Math.min(...xs) - LAT, Math.min(...zs) - LAT, Math.max(...xs) + LAT, Math.max(...zs) + LAT];
        const first = a === 0, last = b === n - 1;
        const inside = (x: number, z: number) => {
          let bk = -1, bd = 1e18;
          for (let k = Math.max(0, a - 1); k <= Math.min(n - 1, b + 1); k++) { const d = (x - X[k]) ** 2 + (z - Z[k]) ** 2; if (d < bd) { bd = d; bk = k; } }
          if (bk < a || bk > b || bd > LAT * LAT) return false;
          // 兩段交界：投影到這一點前後的線段，看落在哪一邊
          if (bk === a && !first) { const ux = X[a + 1] - X[a], uz = Z[a + 1] - Z[a]; if ((x - X[a]) * ux + (z - Z[a]) * uz < 0) return false; }
          if (bk === b && !last) { const ux = X[b] - X[b - 1], uz = Z[b] - Z[b - 1]; if ((x - X[b]) * ux + (z - Z[b]) * uz >= 0) return false; }
          if (first && bk === 0) { const ux = X[1] - X[0], uz = Z[1] - Z[0]; if ((x - X[0]) * ux + (z - Z[0]) * uz < -6) return false; }
          if (last && bk === n - 1) { const ux = X[n - 1] - X[n - 2], uz = Z[n - 1] - Z[n - 2]; if ((x - X[n - 1]) * ux + (z - Z[n - 1]) * uz > 6) return false; }
          return true;
        };
        const fl = Math.max(0, gy(X[mid], Z[mid], 0)) - 1;
        DESTRUCT.register({ name: name + ':' + a, bb, inside, floor: fl, cx: X[mid], cz: Z[mid], r: Math.hypot(X[b] - X[a], Z[b] - Z[a]) / 2 + 10, top, dropCollision: true }, 2);      // 45.44（導演指定）：每段 2 發飛彈
      }
    };
    { const B = DJ_BRIDGE, D = B.data, C = B.cols, X: number[] = [], Z: number[] = []; for (let k = 0; k < B.n; k++) { X.push(D[k * C]); Z.push(D[k * C + 1]); } spans('danjiang', X, Z, B.step, 80, B.pylonH * 0.6); }
    { const l = d03Struct().lines.find((q) => q.main === 3); if (l) { const X: number[] = [], Z: number[] = [], n = l.pts.length / 4; for (let k = 0; k < n; k++) { X.push(l.pts[k * 4]); Z.push(l.pts[k * 4 + 1]); } const st = n > 1 ? Math.hypot(X[1] - X[0], Z[1] - Z[0]) : 12; spans('guandu', X, Z, st, 34, 100); } }
  }
  private buildWharf() {
    const G = new Geo();
    const { gr, walls, roof, grounds, coll } = this.kit(G);
    // ---- 防波堤商店街
    {
      const v0 = G.pos.length / 3, l0 = this.lmk.length;
      // 地面高度：取防波堤內部（屋頂三角形的重心）地形的低百分位，夾在 2.5～6 m（防波堤頂離海面約 3 m；端點有的落在岸上的高處）
      const P = D03_LMK.wharf, v2: THREE.Vector2[] = [];
      for (let i = 0; i < P.length; i += 2) v2.push(new THREE.Vector2(P[i], P[i + 1]));
      const gin = THREE.ShapeUtils.triangulateShape(v2, []).map((t) => gr((v2[t[0]].x + v2[t[1]].x + v2[t[2]].x) / 3, (v2[t[0]].y + v2[t[1]].y + v2[t[2]].y) / 3, 3)).sort((a, b) => a - b);
      const top = Math.min(6, Math.max(2.5, gin[Math.floor(gin.length * 0.2)])), base = top - 6, deck = top + 4.5;
      const ax0 = P[0], az0 = P[1]; let far = 0, ax = [1, 0];
      for (let i = 2; i < P.length; i += 2) { const d = Math.hypot(P[i] - ax0, P[i + 1] - az0); if (d > far) { far = d; ax = [(P[i] - ax0) / d, (P[i + 1] - az0) / d]; } }
      walls(P, base, deck, top, P_SHOP);
      roof(P, deck, P_DECK, ax);
      walls(P, deck, deck + 1.1, deck, P_RAILING, true);
      coll(P, deck + 1.1);
      this.stretchUp(G, v0, l0, top);      // 47.20：高度 × BLD_HK
    }
    // ---- 福容大飯店
    {
      const v0 = G.pos.length / 3, l0 = this.lmk.length;
      const [T0, T1, T2] = D03_LMK.hotel, g = grounds(T0, 5).sort((a, b) => a - b);
      const g0 = g[Math.floor(g.length / 2)], base = g[0] - 1, y1 = g0 + 7.5, y2 = g0 + 30.6, y3 = g0 + 37.2;
      walls(T0, base, y1, g0, P_HOTEL); roof(T0, y1, P_ROOFM);
      walls(T1, y1, y2, g0, P_HOTEL); roof(T1, y2, P_ROOFM);
      walls(T2, y2, y3, g0, P_HOTEL); roof(T2, y3, P_ROOFM);
      coll(T0, y1); coll(T1, y2); coll(T2, y3);
      const A = D03_LMK.hotelAxis, Bv = [-A[1], A[0]];
      for (const [cx, cz] of D03_LMK.hotelTowers) {
        const h = 8, Q = (a: number, b: number) => [cx + A[0] * a + Bv[0] * b, cz + A[1] * a + Bv[1] * b];
        const sq = [...Q(-h, -h), ...Q(h, -h), ...Q(h, h), ...Q(-h, h)];
        walls(sq, y3, y3 + 8.5, g0, P_HOTEL);
        // 尖頂（四角錐，深藍色）＋小小的屋簷
        const apex = [cx, y3 + 18.5, cz], e = 1.3, E = (a: number, b: number) => { const q = Q(a, b); return [q[0], y3 + 8.5, q[1]]; };
        const C4 = [E(-h - e, -h - e), E(h + e, -h - e), E(h + e, h + e), E(-h - e, h + e)];
        for (let i = 0; i < 4; i++) {
          const a = C4[i], b = C4[(i + 1) % 4], m = [(a[0] + b[0]) / 2 - cx, 0.6 * h, (a[2] + b[2]) / 2 - cz];
          G.face(a, b, apex, apex, [0, 0], [1, 0], [0.5, 1], [0.5, 1], P_HROOF, m);
        }
        coll(sq, y3 + 18.5);
      }
      this.stretchUp(G, v0, l0, g0);      // 47.20：高度 × BLD_HK
    }
    const geo = G.build(); if (!geo) return;
    const m = new THREE.Mesh(geo, this.mat); m.name = 'fishermansWharf'; m.receiveShadow = true; m.castShadow = true; m.matrixAutoUpdate = false; this.group.add(m);
  }

  // ------------------------------------------------------------ 龍騰文化大樓（45.35 依導演的 14 張街景照片重做）、三重綜合運動場（第 45.28 版）
  /**
   * 龍騰文化大樓（五股區五權七路口，照片）。OSM 外形是 81 × 40 m 的長方形，臨五權七路那一側多一條 9 m 寬、轉角圓弧的帶狀（米棕色塔）。
   *   區域座標：a = 沿長邊（0 = 路口那一端，往內），b = 沿短邊（0 = 背面那一側，49 = 五權七路那一側）。
   *   路口端（a = 0）：從左到右是粉紫色的翼板塔（每層一片懸挑的水平翼板）、粉紫色的圓柱（高出屋頂）、X 斜撐的玻璃帷幕樓梯間、米棕色鋁板塔（轉角圓弧）。
   *     米棕色塔的一樓是紅褐色花崗石與弧形玻璃，入口在路口端：雨庇、花崗石階梯、兩隻石獅、綠籬。
   *   主體（粉紫色磁磚、每層一道淺灰藍橫帶）：下面 6 層是單窗（背面）／長橫窗（尾端），頂上兩層退縮成連續橫窗、外面一排圓柱；一樓玻璃＋百葉。
   *   尾端（a = 81）：一列懸挑的凸窗（每層一個、角落一支圓柱）、兩個卸貨口（鐵捲門）上面一片長雨庇。
   *   【提案】米棕色塔 8 層 33 m＋女兒牆 3.5 m；主體 34 m＋屋頂板 1.5 m；圓柱半徑 3 m、高 43 m；翼板塔高 39 m；樓梯間 36 m；一樓 5.5 m；每層 3.6～4 m
   *   整棟仍是一個可破壞區（registerDestructibles 的 lungteng，範圍＝外形外推 14 m，石獅、綠籬、棕櫚也一起倒）。
   */
  private buildLungteng() {
    const G = new Geo();
    const { walls, roof, grounds, coll } = this.kit(G);
    const P = D03_LMK.lungteng, g = grounds(P, 5).sort((a, b) => a - b), l0 = this.lmk.length;
    const g0 = g[Math.floor(g.length / 2)], base = g[0] - 1;
    // 區域座標系：原點 = 外形的西南角（OSM 第 5 點），A = 長邊方向，B = 短邊方向（往五權七路）
    const ox = 7350.75, oz = 25093.8, A = [0.61614, -0.78764], B = [0.78764, 0.61614];
    const W = (a: number, b: number) => [ox + A[0] * a + B[0] * b, oz + A[1] * a + B[1] * b];
    const poly = (pts: number[][]) => pts.flatMap(([a, b]) => W(a, b));
    const rect = (a0: number, b0: number, a1: number, b1: number) => poly([[a0, b0], [a1, b0], [a1, b1], [a0, b1]]);
    const arc = (ca: number, cb: number, r: number, t0: number, t1: number, n: number) => Array.from({ length: n + 1 }, (_, k) => { const t = t0 + (t1 - t0) * k / n; return [ca + Math.cos(t) * r, cb + Math.sin(t) * r]; });
    // 45.35：路口（入口）那一端的地面比背面、五權七路那一側高 4～5 m：一樓地坪照入口的地面＋0.45 m（三階），背面與路側露出花崗石／磚紅色的基座【提案】
    const gAt = (a: number, b: number) => { const c = W(a, b); return gy(c[0], c[1], g0); };
    const F = Math.max(g0, gAt(-8, 27) + 0.45), gB = gAt(84, 8);
    const Y = (h: number) => F + h;
    /** 實心塊：四周牆＋頂；variant = 粉紫牆的立面種類（小數） */
    const block = (pl: number[], y0: number, y1: number, p: number, top = P_ROOFM) => { walls(pl, y0, y1, F, p); roof(pl, y1, top); };
    const yaw = Math.atan2(B[0], A[0]);
    const lbox = (a: number, b: number, y: number, ha: number, hb: number, hy: number, p: number) => { const c = W(a, b); G.box(c[0], y, c[1], ha, hy, hb, yaw, p); };
    const lcyl = (a: number, b: number, r: number, y0: number, y1: number, p: number, n = 16) => { const c = W(a, b); this.cyl(G, c[0], c[1], r, y0, y1, p, n); this.disc(G, c[0], c[1], r, y1, P_ROOFM, n); };

    // ---- 主體（粉紫色）：a 6～81、b 0～40.5。一樓 5.5 m、2～7 樓到 26 m、頂上兩層退縮 1.2 m 的連續橫窗到 34 m、屋頂板 34～35.5 m
    const Hm = 26, Ht = 34;
    const mainP = rect(6, 0, 81, 40.5);
    walls(rect(6, 0, 81, 40.5), base, Y(5.5), F, P_LTP + 0.3);
    // 2～7 樓：背面（b = 0）單窗、尾端（a = 81）長橫窗、其他面素牆＋橫帶
    walls(rect(6, 0, 81, 40.5), Y(5.5), Y(Hm), F, P_LTP + 0.1);
    { const e = rect(80.9, 0, 81.15, 14); walls(e, Y(5.5), Y(Hm), F, P_LTP + 0.2); }
    block(rect(7.2, 1.2, 79.8, 39.3), Y(Hm), Y(Ht), P_LTRB);
    block(rect(5.6, -0.4, 81.4, 40.9), Y(Ht), Y(Ht + 1.5), P_LTP);
    // 一樓與頂層的圓柱（背面每 16 m、尾端兩支）
    for (let a = 14; a <= 78; a += 16) { lcyl(a, -0.2, 0.75, base, Y(5.5), P_PIER, 12); lcyl(a, 0.1, 0.75, Y(Hm), Y(Ht), P_PIER, 12); }
    for (const b of [14, 28]) lcyl(81.2, b, 0.75, Y(Hm), Y(Ht), P_PIER, 12);
    // 屋頂機房
    block(rect(50, 10, 64, 22), Y(Ht + 1.5), Y(Ht + 6), P_LTP);

    // ---- 米棕色鋁板塔（臨五權七路、轉角圓弧）：a 0～64、b 19～49
    const tanP = poly([[0, 19], ...arc(10, 39, 10, Math.PI, Math.PI / 2, 10), ...arc(62, 47, 2, Math.PI / 2, 0, 3), [64, 19]]);
    walls(tanP, base, Y(5.5), F, P_LTGR);
    walls(tanP, Y(5.5), Y(36.5), F, P_LT);
    roof(tanP, Y(36.5), P_ROOFM);
    // 一樓轉角的弧形玻璃（往外 0.1 m，花崗石的一部分換成玻璃＋一道金屬橫帶）
    { const gp = poly(arc(10, 39, 10.12, Math.PI * 0.95, Math.PI * 0.5, 10).concat([[34, 49.12]])); walls(gp, Y(0.8), Y(5.2), F, P_GLASS); }
    // 女兒牆頂上的一圈壓頂
    walls(tanP, Y(36.5), Y(37), F, P_ROOFM);

    // ---- 路口端（a = 0）：翼板塔（b 0～9）、圓柱（b 11）、玻璃樓梯間（b 13.5～19）
    block(rect(0, 0, 6.5, 9), base, Y(39), P_LTP);
    for (let k = 0; k < 8; k++) { const y = Y(7.4 + k * 4); lbox(-0.35, 3.4 + (k % 2) * 0.6, y, 0.55, 3.3, 0.28, P_PIER); }      // 45.38（導演：翼板太突出）：只凸出 0.9 m
    lcyl(1.4, 10.9, 3.0, base, Y(43), P_LTP, 28);
    block(rect(1.2, 12.8, 8, 19.2), base, Y(36), P_LTG);
    block(rect(0.6, 12.4, 8.4, 19.6), Y(36), Y(37.2), P_LTP);

    // ---- 入口（a = 0、b 21～33）：雨庇、花崗石階梯、石獅、綠籬
    block(rect(-5.5, 20.5, 0, 34), Y(4.6), Y(5.2), P_PIER);
    lbox(-0.4, 27.2, Y(2.6), 0.3, 1.0, 2.6, P_GLASS);
    walls(rect(0, 22, 0.1, 33), Y(0.05), Y(3.6), F, P_GLASS);
    for (let k = 0; k < 3; k++) block(rect(-5.2 + k * 1.3, 21, 0, 33.5), base, Y(-0.3 + k * 0.15), P_LTGR);
    for (const b of [20.3, 34.2]) {
      block(rect(-5.2, b - 0.7, 0, b + 0.7), base, Y(0.3), P_LTGR);
      lbox(-3.2, b, Y(0.6), 0.75, 0.7, 0.3, P_WHITE);          // 石獅的底座
      lbox(-3.1, b, Y(1.45), 0.6, 0.55, 0.55, P_WHITE);         // 身體（坐姿）
      lbox(-3.45, b, Y(2.4), 0.5, 0.5, 0.45, P_WHITE);          // 頭與鬃毛
    }
    // 綠籬：路口端前方、五權七路那一側（47.20：綠籬、棕櫚是植栽，高度不 × BLD_HK）
    const vPlant0 = G.pos.length / 3;
    const hedge = (a0: number, b0: number, a1: number, b1: number, h: number) => { const q = gAt((a0 + a1) / 2, (b0 + b1) / 2); block(rect(a0, b0, a1, b1), q - 1.2, q + h, P_GREEN, P_GREEN); };
    hedge(-12, 0, -10, 19, 0.9); hedge(-12, 35.5, -10, 44, 0.9);
    for (let a = 16; a < 62; a += 11.5) hedge(a, 50.5, a + 11.5, 52, 0.8);
    for (const [a, b] of [[-6, 8], [-6.5, 39], [-4, 45]]) { const c = W(a, b), q = gAt(a, b); this.cyl(G, c[0], c[1], 2.2, q - 1, q + 1.6, P_GREEN, 12); this.cyl(G, c[0], c[1], 1.3, q + 1.6, q + 2.4, P_GREEN, 10); this.disc(G, c[0], c[1], 2.2, q + 1.6, P_GREEN, 12); this.disc(G, c[0], c[1], 1.3, q + 2.4, P_GREEN, 10); }
    // 棕櫚（五權七路那一側一排）：樹幹＋ 9 片下垂的葉
    for (let a = 18; a <= 60; a += 7) {
      const b = 53.4 + (a % 2) * 0.6, c = W(a, b), q = gAt(a, b), h = q + 12 + ((a * 7) % 5);
      this.cyl(G, c[0], c[1], 0.22, q - 1, h, P_PIER, 6);
      const top = [c[0], h, c[1]];
      for (let k = 0; k < 9; k++) {
        const t = k / 9 * Math.PI * 2 + a, dx = Math.cos(t), dz = Math.sin(t), sx = -dz * 0.5, sz = dx * 0.5;
        const m = [c[0] + dx * 2.4, h + 0.7, c[1] + dz * 2.4], e = [c[0] + dx * 4.8, h - 1.9, c[1] + dz * 4.8];
        const ml = [m[0] + sx * 1.6, m[1], m[2] + sz * 1.6], mr = [m[0] - sx * 1.6, m[1], m[2] - sz * 1.6];
        G.face(top, ml, e, mr, [0, 0], [1, 0], [1, 1], [0, 1], P_GREEN, [0, 1, 0]);
        G.face(top, mr, e, ml, [0, 0], [1, 0], [1, 1], [0, 1], P_GREEN, [0, -1, 0]);
      }
    }

    const vPlant1 = G.pos.length / 3;
    // ---- 尾端（a = 81）：懸挑的凸窗（b 18～28，每層一個）、角落圓柱；卸貨口（b 1～15）的鐵捲門與長雨庇
    for (let k = 0; k < 6; k++) {
      const y0 = Y(5.9 + k * 4.0);
      block(rect(81, 17.5, 83.4, 28.5), y0 - 0.45, y0, P_PIER);
      walls(rect(81, 18, 83, 28), y0, y0 + 3.1, y0 - 2.4, P_LTRB);
    }
    lcyl(82.4, 17.4, 0.95, Y(5.5), Y(Hm + 0.5), P_PIER, 14);
    lcyl(81.3, 16.2, 0.75, base, Y(5.5), P_PIER, 12);
    // 卸貨口照背面的地面（比一樓地坪低）
    for (const b0 of [1.5, 8.6]) walls(rect(81, b0, 81.08, b0 + 6), gB + 0.9, gB + 4.9, gB + 0.9, P_LTSH);
    block(rect(81, -1, 86.5, 16), gB + 5.3, gB + 5.9, P_PIER);
    block(rect(81, -1, 85, 16), base, gB + 0.9, P_PIER);

    // ---- 碰撞：OSM 外形到米棕色塔頂；圓柱、翼板塔、樓梯間、機房
    coll(P, Y(36.5));
    coll(Array.from({ length: 12 }, (_, k) => W(1.4 + Math.cos(k * Math.PI / 6) * 3, 10.9 + Math.sin(k * Math.PI / 6) * 3)).flat(), Y(43));
    coll(rect(-2.5, 0, 6.5, 9), Y(39));
    coll(mainP, Y(Ht + 1.5));
    coll(rect(50, 10, 64, 22), Y(Ht + 6));
    this.stretchUp(G, 0, l0, F, vPlant0, vPlant1);      // 47.20：整棟高度 × BLD_HK（F = 一樓地坪；入口那端的地面比背面高，背面基座照舊）
    const geo = G.build(); if (!geo) return;
    const m = new THREE.Mesh(geo, this.mat); m.name = 'lungteng'; m.receiveShadow = true; m.castShadow = true; m.matrixAutoUpdate = false; this.group.add(m);
  }
  /**
   * 三重綜合運動場（照片）：OSM 的公園外框（灰色鋪面）、400 m 跑道（淺藍 PU、8 道分道線）、草地（割草條紋）、西端 D 區（藍色球場）、
   *   向日葵廣場、司令台（淡粉色、上面一片白色的雨庇，四支柱子）。地形在 WorldView 壓平（公園外框 90 m 內），這裡的鋪面貼著壓平後的地面。
   *   【提案】鋪面離地 0.3、跑道 0.7、草地與球場 1.1（避免深度打架）；司令台一樓 3.5 m、雨庇底 8.5 m、厚 0.8 m
   */
  // ------------------------------------------------------------ 觀音山隧道（第 45.28 版，導演：隧道必須挖空進得去，道路不能中斷）
  /**
   * 南北兩管（tools/build_d03_tunnels.py）：瀝青路面（照高架快速道路的標線）、兩側路緣、白色磁磚的牆、混凝土拱頂、兩排燈帶；
   * 洞口有混凝土洞門（厚 2 m，往外凸出）。洞口往內 220 m 以內外側也有面（地形挖開的地方看得到外殼）。
   * 內部的面 aTun = 離最近洞口的距離（著色器把太陽、天光換成隧道燈），外殼與洞門 aTun = 0。
   */
  /** 46.00：每一管隧道的網格（第 D03_TUNNEL_GY 管起：鏡頭接近時分幀建立、遠離時拆掉） */
  private bores = new Map<number, THREE.Mesh[]>();
  private tjob: BuildJob | null = null; private tjobBore = -1;
  private buildTunnels() {
    if (terrainMap() !== 'D03') return;
    for (let bi = 0; bi < D03_TUNNEL_GY; bi++) finishJob(this.boreJob(bi));
  }
  /** 46.00：大條隧道的串流（R_TUN 內建、R_TUN + 2 km 外拆）；sync = 讀取時一次建完 */
  private updateBores(cam: THREE.Vector3, sync = false) {
    const near = (bi: number) => { const bb = this.boreBB(bi); const dx = Math.max(0, bb[0] - cam.x, cam.x - bb[2]), dz = Math.max(0, bb[1] - cam.z, cam.z - bb[3]); return Math.hypot(dx, dz); };
    if (this.tjob) {
      if (sync) { finishJob(this.tjob); this.tjob = null; }
      else if (runJob(this.tjob, BUILD_MS.via)) this.tjob = null;
    }
    for (let bi = D03_TUNNEL_GY; bi < D03_TUNNELS.length; bi++) {
      if (this.bores.has(bi) || (this.tjob && this.tjobBore === bi)) continue;
      if (near(bi) > R_TUN) continue;
      if (sync) { finishJob(this.boreJob(bi)); continue; }
      if (this.tjob) break;
      this.tjob = this.boreJob(bi); this.tjobBore = bi;
      if (runJob(this.tjob, BUILD_MS.via)) this.tjob = null;
      break;
    }
    for (const [bi, ms] of this.bores) {
      if (bi < D03_TUNNEL_GY || near(bi) < R_TUN + 2000) continue;
      for (const m of ms) { this.group.remove(m); m.geometry.dispose(); }
      this.bores.delete(bi);
    }
  }
  private bbCache = new Map<number, number[]>();
  private boreBB(bi: number) {
    let bb = this.bbCache.get(bi);
    if (!bb) { const P = D03_TUNNELS[bi].pts; bb = [1e9, 1e9, -1e9, -1e9]; for (let i = 0; i < P.length; i += 3) { bb[0] = Math.min(bb[0], P[i]); bb[1] = Math.min(bb[1], P[i + 1]); bb[2] = Math.max(bb[2], P[i]); bb[3] = Math.max(bb[3], P[i + 1]); } this.bbCache.set(bi, bb); }
    return bb;
  }
  private *boreJob(bi: number): BuildJob {
    const out: THREE.Mesh[] = [];
    {
      const T = D03_TUNNELS[bi];
      const P = T.pts, n = P.length / 3, hw = T.w / 2, H = T.h;
      let G = new Geo();
      const S = new Float64Array(n); for (let k = 1; k < n; k++) S[k] = S[k - 1] + Math.hypot(P[k * 3] - P[k * 3 - 3], P[k * 3 + 1] - P[k * 3 - 2]);
      const len = S[n - 1];
      const dirAt = (k: number) => { const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1); const dx = P[b * 3] - P[a * 3], dz = P[b * 3 + 1] - P[a * 3 + 1], L = Math.hypot(dx, dz) || 1; return [dx / L, dz / L]; };
      const UE = UE_PORTALS.on && bi < 2;      // Unreal 版的觀音山隧道：圓拱；洞口、露天段由 tools/ue/stage3/portals.ts 另外做
      const arch = (o: number) => UE ? archAt(Math.min(hw, Math.abs(o))) : H - tunnelArch(H) * (o / hw) ** 2;      // 45.45：拱高隨淨高放大
      // 45.58：每個頂點的隧道座標（沿隧道 s、橫向 o、離路面 h）與方向：著色器用來算隧道燈（光池、燈具的扇形光斑、反光）
      const LOC = new Map<string, number[]>();
      const key = (q: number[]) => q[0] + ',' + q[1] + ',' + q[2];
      const AR = UE ? 28 : 12;
      // 頂點的隧道座標 → 做成一個網格（46.00：長的隧道分成幾個網格，每個約 2 萬個頂點，上傳顯示卡的量不集中在同一幀）
      const flush = () => {
        const nv = G.pos.length / 3, tl = new Float32Array(nv * 4), td = new Float32Array(nv * 2);
        for (let i = 0; i < nv; i++) {
          const L = LOC.get(G.pos[i * 3] + ',' + G.pos[i * 3 + 1] + ',' + G.pos[i * 3 + 2]);
          if (L) { tl[i * 4] = L[0]; tl[i * 4 + 1] = L[1]; tl[i * 4 + 2] = L[2]; tl[i * 4 + 3] = 1; td[i * 2] = L[3]; td[i * 2 + 1] = L[4]; }
        }
        const g = G.build(); G = new Geo(); LOC.clear(); if (!g) return;
        g.setAttribute('aTunL', new THREE.Float32BufferAttribute(tl, 4));
        g.setAttribute('aTunD', new THREE.Float32BufferAttribute(td, 2));
        const m = new THREE.Mesh(g, this.tmat); m.name = 'tunnel03'; m.receiveShadow = true; m.castShadow = false; m.matrixAutoUpdate = false; this.group.add(m); out.push(m);
      };
      const prof: [number, number][] = [];
      for (let j = 0; j <= AR; j++) { const o = UE ? hw * Math.cos(Math.PI * j / AR) : hw - (2 * hw * j) / AR; prof.push([o, arch(o)]); }
      // 一個斷面點在第 k 點（往外推 ext 公尺：洞門的那一段）的世界座標
      // 46.04：洞門可以在中間的點（露天段與封閉段的交界）：extSg = 往外的方向（-1 = 起點端、1 = 終點端；null = 照 k 是不是第 0 點）
      let extSg: number | null = null;
      const W = (k: number, o: number, h: number, ext = 0) => {
        const [dx, dz] = dirAt(k), sx = -dz, sz = dx, e = ext * (extSg ?? (k === 0 ? -1 : 1));
        const q = [P[k * 3] + sx * o + dx * e, P[k * 3 + 2] + h, P[k * 3 + 1] + sz * o + dz * e];
        LOC.set(key(q), [S[k] + e, o, h, dx, dz]);
        return q;
      };
      // 沿隧道任意距離 s 的點（設施用）
      const Ws = (s: number, o: number, h: number) => {
        let k = 0; while (k < n - 2 && S[k + 1] < s) k++;
        const t = Math.max(0, Math.min(1, (s - S[k]) / ((S[k + 1] - S[k]) || 1)));
        const [dx0, dz0] = dirAt(k), [dx1, dz1] = dirAt(k + 1);
        let dx = dx0 + (dx1 - dx0) * t, dz = dz0 + (dz1 - dz0) * t; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
        const x = P[k * 3] + (P[k * 3 + 3] - P[k * 3]) * t, z = P[k * 3 + 1] + (P[k * 3 + 4] - P[k * 3 + 1]) * t, y = P[k * 3 + 2] + (P[k * 3 + 5] - P[k * 3 + 2]) * t;
        const q = [x - dz * o, y + h, z + dx * o];
        LOC.set(key(q), [s, o, h, dx, dz]);
        return q;
      };
      const quad = (a: number[], b: number[], c: number[], d: number[], ua: number[], ub: number[], uc: number[], ud: number[], part: number, hint: number[], ta: number, tb: number) => {
        const i0 = G.pos.length / 3;
        G.face(a, b, c, d, ua, ub, uc, ud, part, hint);
        // 依頂點位置填 aTun（a、d 在前一個斷面，b、c 在後一個）
        for (let i = i0; i < G.pos.length / 3; i++) {
          const x = G.pos[i * 3], y = G.pos[i * 3 + 1], z = G.pos[i * 3 + 2];
          const same = (q: number[]) => q[0] === x && q[1] === y && q[2] === z;
          G.tun[i] = same(a) || same(d) ? ta : tb;
        }
      };
      // 46.04：露天段（[0, O0) 與 (len - O1, len]）：沒有拱頂；洞門在 S[KB0] 與 S[KB1]
      const [O0, O1] = tunnelOpenLen(bi);
      let KB0 = 0; while (KB0 < n - 1 && S[KB0] < O0 - 0.01) KB0++;
      let KB1 = n - 1; while (KB1 > KB0 + 1 && len - S[KB1] < O1 - 0.01) KB1--;
      const SP0 = S[KB0], SP1 = S[KB1];
      const tunOf = (s: number) => Math.max(0.001, Math.min(s - SP0, SP1 - s));
      // 斷面（45.58 重做）：中間 25 m 是車道（和洞外的高架引道同寬，標線接得上），兩側路肩到 ±15.5 m（路肩邊有截水溝），
      //   再往外是高 0.5 m 的檢修步道（路緣漆黃黑相間）到牆；牆下 7 m 是琺瑯面板、上緣藍色飾帶，上面是噴凝土內襯，拱頂被燻黑
      const RW = 15.5, CURB = 0.5, PAN = 7.0;
      // 45.89（導演：隧道路面完全水平）：路面改成整管同一個高度（兩端洞口較高的一端），較低的那一端洞口外的地面比路面低（南管八里端約 40 m）。
      //   外殼兩側的牆與洞門往下延伸到地面以下 3 m（看起來是一座混凝土箱涵蓋在山坡上，不會懸空）；地面比路面高的地方照舊只到路面下 1 m
      const gAt = (x: number, z: number) => d03GroundY(x, z) ?? groundHeight(x, z);
      const drop = (k: number, ext = 0) => {
        const [dx, dz] = dirAt(k), e = ext * (extSg ?? (k === 0 ? -1 : 1)); let g = 1e9;
        for (const o of [-(hw + 4), -hw, 0, hw, hw + 4]) g = Math.min(g, gAt(P[k * 3] - dz * o + dx * e, P[k * 3 + 1] + dx * o + dz * e));
        return Math.min(-1, g - P[k * 3 + 2] - 3);
      };
      const ring = (ka: number, ea: number, kb: number, eb: number, sa: number, sb: number, ta: number, tb: number, outer: boolean) => {
        const A = (o: number, h: number) => W(ka, o, h, ea), B = (o: number, h: number) => W(kb, o, h, eb);
        const da = outer ? drop(ka, ea) : -1, db = outer ? drop(kb, eb) : -1;
        const mid = [(P[ka * 3] + P[kb * 3]) / 2, (P[ka * 3 + 2] + P[kb * 3 + 2]) / 2 + H * 0.45, (P[ka * 3 + 1] + P[kb * 3 + 1]) / 2];
        const toward = (q: number[]) => [mid[0] - q[0], mid[1] - q[1], mid[2] - q[2]];
        const UP = [0, 1, 0];
        // 路面（u = 離中心，v = 沿路）：分三條（左路肩、車道、右路肩）讓頂點的光照內插比較準
        for (const [o0, o1] of [[-RW, -12.5], [-12.5, 12.5], [12.5, RW]]) quad(A(o0, 0), B(o0, 0), B(o1, 0), A(o1, 0), [o0, sa], [o0, sb], [o1, sb], [o1, sa], P_TROAD, UP, ta, tb);
        for (const sg of [-1, 1]) {
          // 路緣（高 0.5 m）＋檢修步道
          quad(A(sg * RW, 0), B(sg * RW, 0), B(sg * RW, CURB), A(sg * RW, CURB), [sa, 0], [sb, 0], [sb, CURB], [sa, CURB], P_TCURB, toward(A(sg * hw * 2, 0.2)), ta, tb);
          quad(A(sg * RW, CURB), B(sg * RW, CURB), B(sg * hw, CURB), A(sg * hw, CURB), [0, sa], [0, sb], [hw - RW, sb], [hw - RW, sa], P_TWALK, UP, ta, tb);
          // 牆（分成面板段與內襯段）
          if (UE) quad(A(sg * hw, CURB), B(sg * hw, CURB), B(sg * hw, arch(hw)), A(sg * hw, arch(hw)), [sa, CURB], [sb, CURB], [sb, arch(hw)], [sa, arch(hw)], P_TUNW, toward(A(sg * hw, H * 0.4)), ta, tb);
          else quad(A(sg * hw, CURB), B(sg * hw, CURB), B(sg * hw, PAN + 0.5), A(sg * hw, PAN + 0.5), [sa, CURB], [sb, CURB], [sb, PAN + 0.5], [sa, PAN + 0.5], P_TUNW, toward(A(sg * hw, H * 0.4)), ta, tb);
          if (!UE) quad(A(sg * hw, PAN + 0.5), B(sg * hw, PAN + 0.5), B(sg * hw, arch(hw)), A(sg * hw, arch(hw)), [sa, PAN + 0.5], [sb, PAN + 0.5], [sb, arch(hw)], [sa, arch(hw)], P_TUNW, toward(A(sg * hw, H * 0.4)), ta, tb);
          if (outer) quad(A(sg * (hw + 0.6), da), B(sg * (hw + 0.6), db), B(sg * (hw + 0.6), arch(hw) + 0.6), A(sg * (hw + 0.6), arch(hw) + 0.6), [sa, da], [sb, db], [sb, H], [sa, H], P_CONC, toward(A(sg * hw, H * 0.4)).map((v) => -v), 0, 0);
          // 燈帶（離中心 0.45 hw、寬 0.7 m，貼在拱頂下 8 cm）
          const lo = sg * hw * 0.45, l0 = lo - 0.35, l1 = lo + 0.35;
          quad(A(l0, arch(l0) - 0.08), B(l0, arch(l0) - 0.08), B(l1, arch(l1) - 0.08), A(l1, arch(l1) - 0.08), [sa, 0], [sb, 0], [sb, 1], [sa, 1], P_TUNL, [0, -1, 0], ta, tb);
        }
        // 拱頂
        for (let j = 0; j < AR; j++) {
          const [o0, h0] = prof[j], [o1, h1] = prof[j + 1];
          quad(A(o0, h0), B(o0, h0), B(o1, h1), A(o1, h1), [sa, UE ? h0 : h0 + 20], [sb, UE ? h0 : h0 + 20], [sb, UE ? h1 : h1 + 20], [sa, UE ? h1 : h1 + 20], P_TUNW, UE ? toward(A((o0 + o1) / 2, (h0 + h1) / 2)) : [0, -1, 0], ta, tb);
          if (outer) quad(A(o0 * (hw + 0.6) / hw, h0 + 0.6), B(o0 * (hw + 0.6) / hw, h0 + 0.6), B(o1 * (hw + 0.6) / hw, h1 + 0.6), A(o1 * (hw + 0.6) / hw, h1 + 0.6), [sa, h0], [sb, h0], [sb, h1], [sa, h1], P_CONC, UP, 0, 0);
        }
      };
      // 46.04：露天段的一節：路面、路緣、步道；兩側牆高 = 外側地面上 0.6 m（擋土牆，牆頂往外壓頂 2.2 m 蓋住地形挖洞的誤差）、
      //   地面比路面低時是 1.2 m 護欄，外側混凝土面往下到路面下 2 m（橋面板），底下補板底；橋墩另外放
      const gSide = (k: number, sg: number) => { const [dx, dz] = dirAt(k); let g = -1e9; for (const w of [0.6, 1.6, 3]) { const o = sg * (hw + w); g = Math.max(g, gAt(P[k * 3] - dz * o, P[k * 3 + 1] + dx * o)); } return g - P[k * 3 + 2]; };
      const gMid = (k: number) => { const [dx, dz] = dirAt(k); let g = 1e9; for (const o of [-hw, 0, hw]) g = Math.min(g, gAt(P[k * 3] - dz * o, P[k * 3 + 1] + dx * o)); return g - P[k * 3 + 2]; };
      const openRing = (ka: number, kb: number) => {
        const A = (o: number, h: number) => W(ka, o, h), B = (o: number, h: number) => W(kb, o, h), sa = S[ka], sb = S[kb], t0 = 0.001;
        const UP = [0, 1, 0], DN = [0, -1, 0];
        for (const [o0, o1] of [[-RW, -12.5], [-12.5, 12.5], [12.5, RW]]) quad(A(o0, 0), B(o0, 0), B(o1, 0), A(o1, 0), [o0, sa], [o0, sb], [o1, sb], [o1, sa], P_TROAD, UP, t0, t0);
        const ma = gMid(ka), mb = gMid(kb);
        if (ma < -2.5 || mb < -2.5) quad(A(-(hw + 0.6), -2), A(hw + 0.6, -2), B(hw + 0.6, -2), B(-(hw + 0.6), -2), [0, 0], [1, 0], [1, 1], [0, 1], P_CONC, DN, 0, 0);
        for (const sg of [-1, 1]) {
          const [dxa, dza] = dirAt(ka), nIn = [dza * sg, 0, -dxa * sg], nOut = [-dza * sg, 0, dxa * sg];
          quad(A(sg * RW, 0), B(sg * RW, 0), B(sg * RW, CURB), A(sg * RW, CURB), [sa, 0], [sb, 0], [sb, CURB], [sa, CURB], P_TCURB, nIn, t0, t0);
          quad(A(sg * RW, CURB), B(sg * RW, CURB), B(sg * hw, CURB), A(sg * hw, CURB), [0, sa], [0, sb], [hw - RW, sb], [hw - RW, sa], P_TWALK, UP, t0, t0);
          const ga = gSide(ka, sg), gb = gSide(kb, sg);
          const ha = Math.max(CURB + 1.2, Math.min(H + 3, ga + 0.6)), hb = Math.max(CURB + 1.2, Math.min(H + 3, gb + 0.6));
          const ba = ga < -0.5 ? -2 : -1, bb = gb < -0.5 ? -2 : -1;
          const WO = sg * (hw + 0.6);
          quad(A(sg * hw, CURB), B(sg * hw, CURB), B(sg * hw, hb), A(sg * hw, ha), [sa, CURB], [sb, CURB], [sb, hb], [sa, ha], P_CONC, nIn, t0, t0);
          quad(A(sg * hw, ha), B(sg * hw, hb), B(WO, hb), A(WO, ha), [0, 0], [1, 0], [1, 1], [0, 1], P_CONC, UP, 0, 0);
          quad(A(WO, ba), B(WO, bb), B(WO, hb), A(WO, ha), [sa, ba], [sb, bb], [sb, hb], [sa, ha], P_CONC, nOut, 0, 0);
          // 擋土牆（外側地面比路面高）：牆頂往外壓頂 2.2 m
          if (ga > 0.6 || gb > 0.6) quad(A(WO, ha), B(WO, hb), B(sg * (hw + 2.8), hb), A(sg * (hw + 2.8), ha), [0, 0], [1, 0], [1, 1], [0, 1], P_CONC, UP, 0, 0);
        }
      };
      for (let k = 0; k < n - 1; k++) {
        if (k < KB0 || k >= KB1) { if (!UE) openRing(k, k + 1); if ((k & 7) === 7) yield; continue; }
        const cut = T.cut || [150, 150], outer = !UE && (S[k] - SP0 < 140 || SP1 - S[k + 1] < 140 || S[k] < cut[0] + 70 || len - S[k + 1] < cut[1] + 70);      // 45.45：挖開的那一段（cut）外面都要有外殼；46.04：洞門往內 140 m 也要
        ring(k, 0, k + 1, 0, S[k], S[k + 1], tunOf(S[k]), tunOf(S[k + 1]), outer);
        if ((k & 7) === 7) yield;
        if (G.pos.length > 20000 * 3) { flush(); yield; }
      }
      // 45.58 設施：牆上的燈具（離路面 7.5 m、兩側錯開每 12 m 一盞）、緊急電話／消防栓箱（每 50 m）、緊急出口標誌、拱頂的噴流風機（每 300 m 一對）
      const box = (s0: number, s1: number, o0: number, o1: number, h0: number, h1: number, part: number, bottomPart = part) => {
        const c = [(s0 + s1) / 2, (o0 + o1) / 2, (h0 + h1) / 2];
        const V = (s: number, o: number, h: number) => Ws(s, o, h);
        const t = tunOf(c[0]);
        const C = V(c[0], c[1], c[2]);
        const F = (a: number[], b: number[], cc: number[], d: number[], p: number) => { const m = [(a[0] + b[0] + cc[0] + d[0]) / 4 - C[0], (a[1] + b[1] + cc[1] + d[1]) / 4 - C[1], (a[2] + b[2] + cc[2] + d[2]) / 4 - C[2]]; quad(a, b, cc, d, [0, 0], [1, 0], [1, 1], [0, 1], p, m, t, t); };
        F(V(s0, o0, h0), V(s1, o0, h0), V(s1, o1, h0), V(s0, o1, h0), bottomPart);
        F(V(s0, o0, h1), V(s1, o0, h1), V(s1, o1, h1), V(s0, o1, h1), part);
        F(V(s0, o0, h0), V(s1, o0, h0), V(s1, o0, h1), V(s0, o0, h1), part);
        F(V(s0, o1, h0), V(s1, o1, h0), V(s1, o1, h1), V(s0, o1, h1), part);
        F(V(s0, o0, h0), V(s0, o1, h0), V(s0, o1, h1), V(s0, o0, h1), part);
        F(V(s1, o0, h0), V(s1, o1, h0), V(s1, o1, h1), V(s1, o0, h1), part);
      };
      for (const sg of [-1, 1]) {
        for (let s = SP0 + (sg > 0 ? 8 : 14); s < SP1 - 8; s += 12) box(s - 1.2, s + 1.2, sg * (hw - 0.85), sg * hw, 7.25, 7.75, P_TFIX, P_TFIXL);
        for (let s = SP0 + (sg > 0 ? 40 : 65); s < SP1 - 30; s += 50) {
          box(s - 0.8, s + 0.8, sg * (hw - 0.18), sg * hw, CURB + 0.9, CURB + 3.0, P_TCAB);      // 緊急電話／消防栓箱
          box(s + 1.6, s + 3.2, sg * (hw - 0.12), sg * hw, CURB + 2.2, CURB + 3.1, P_TSIGN);      // 緊急出口標誌（綠底白字，自己發光）
        }
        yield;
      }
      // 46.04：露天段的橋墩（路面比地面高 4 m 以上：每 40 m 一對，3 m 見方，從地面下 1 m 到板底）
      for (let s = 20; s < len; s += 40) {
        if (UE || s >= SP0 && s <= SP1) continue;
        for (const sg of [-1, 1]) {
          const oc = sg * hw * 0.55, q = Ws(s, oc, 0), gy = gAt(q[0], q[2]) - (q[1]);
          if (gy > -4) continue;
          box(s - 1.5, s + 1.5, oc - 1.5, oc + 1.5, gy - 1, -2, P_PIER);
        }
      }
      yield;
      for (let s = SP0 + 180; s < SP1 - 180; s += 300) for (const oc of [-4.2, 4.2]) {
        const r = 1.35, hc = arch(oc) - 1.1 - r, rings: { p: number[][]; n: number[][] }[] = [], N = 12;
        for (const ss of [s - 3, s - 2.4, s + 2.4, s + 3]) {
          const rr = Math.abs(ss - s) > 2.5 ? r * 0.92 : r, ps: number[][] = [], ns: number[][] = [];
          for (let j = 0; j < N; j++) { const a = (j / N) * Math.PI * 2, o = oc + Math.cos(a) * rr, h = hc + Math.sin(a) * rr; const q = Ws(ss, o, h), c0 = Ws(ss, oc, hc); ps.push(q); const d = [q[0] - c0[0], q[1] - c0[1], q[2] - c0[2]], L = Math.hypot(d[0], d[1], d[2]) || 1; ns.push([d[0] / L, d[1] / L, d[2] / L]); }
          rings.push({ p: ps, n: ns });
        }
        const i0 = G.pos.length / 3;
        G.tube(rings, P_TFAN);
        // 兩端的風口（深色圓盤）
        for (const [ri, sd] of [[0, -1], [3, 1]] as [number, number][]) { const R = rings[ri], c0 = Ws(s + sd * 3, oc, hc), d = Ws(s + sd * 4, oc, hc), nn = [d[0] - c0[0], d[1] - c0[1], d[2] - c0[2]]; for (let j = 0; j < N; j++) G.triS(c0, R.p[j], R.p[(j + 1) % N], nn, nn, nn, [0, 0], [1, 0], [1, 1], P_TFANE); }
        for (let i = i0; i < G.pos.length / 3; i++) G.tun[i] = tunOf(s);
        // 吊架
        box(s - 1.6, s - 1.3, oc - 0.15, oc + 0.15, hc + r * 0.8, arch(oc) - 0.02, P_TFAN);
        box(s + 1.3, s + 1.6, oc - 0.15, oc + 0.15, hc + r * 0.8, arch(oc) - 0.02, P_TFAN);
      }
      // 洞門：洞口外 0～2 m 的一段內襯＋混凝土牆（中間是拱形的開口）
      if (!UE) for (const [k, sgP] of [[KB0, -1], [KB1, 1]]) {
        extSg = sgP;
        const s0 = S[k], sg = sgP;
        ring(k, 2, k, 0, s0 + sg * 2, s0, 0.001, 0.001, false);
        const F = (o: number, h: number) => W(k, o, h, 2), Bk = (o: number, h: number) => W(k, o, h, 0);
        const [dx, dz] = dirAt(k), OUT = [dx * sg, 0, dz * sg], IN = [-dx * sg, 0, -dz * sg], TOP = H + 3, X = hw + 4, DP = Math.min(drop(k, 2), drop(k, 0));
        for (const [Q, hint] of [[F, OUT], [Bk, IN]] as [(o: number, h: number) => number[], number[]][]) {
          for (let j = 0; j < AR; j++) {
            const [o0, h0] = prof[j], [o1, h1] = prof[j + 1];
            quad(Q(o0, h0), Q(o1, h1), Q(o1, TOP), Q(o0, TOP), [o0, h0], [o1, h1], [o1, TOP], [o0, TOP], P_PIER, hint, 0, 0);
          }
          for (const sd of [-1, 1]) quad(Q(sd * hw, -1), Q(sd * X, -1), Q(sd * X, TOP), Q(sd * hw, TOP), [hw, -1], [X, -1], [X, TOP], [hw, TOP], P_PIER, hint, 0, 0);
          // 45.89：路面底下到地面（洞口懸在坡上時，洞門往下接到地面）
          if (DP < -1.01) quad(Q(-X, DP), Q(X, DP), Q(X, -1), Q(-X, -1), [-X, DP], [X, DP], [X, -1], [-X, -1], P_PIER, hint, 0, 0);
        }
        quad(F(-X, TOP), Bk(-X, TOP), Bk(X, TOP), F(X, TOP), [0, 0], [2, 0], [2, 1], [0, 1], P_PIER, [0, 1, 0], 0, 0);
        for (const sd of [-1, 1]) { const [sx, sz] = [-dz * sd, dx * sd]; quad(F(sd * X, DP), Bk(sd * X, DP), Bk(sd * X, TOP), F(sd * X, TOP), [0, DP], [2, DP], [2, TOP], [0, TOP], P_PIER, [sx, 0, sz], 0, 0); }
      }
      extSg = null;
      // 46.00（使用者：洞口和外面的道路要接得漂亮）：洞口外的引道（沿 Overture 接著的那條路往外最多 160 m）：
      //   和隧道同一種路面與標線（同一套隧道座標：起點端 s < 0、終點端 s > 全長），寬同隧道車道（±RW）；
      //   高度從洞口的路面高，60 m 內平順地貼到地面（地面上 0.3 m），路面比地面高的地方側面補混凝土擋土牆接到地面以下
      const ap = (T as any).ap as number[][] | undefined;
      if (ap) for (const e of [0, 1]) {
        const Q = ap[e]; if (!Q || Q.length < 4) continue;
        // 每 8 m 重新取樣
        const m = Q.length / 2, cum = [0]; for (let i = 1; i < m; i++) cum.push(cum[i - 1] + Math.hypot(Q[i * 2] - Q[i * 2 - 2], Q[i * 2 + 1] - Q[i * 2 - 1]));
        const tot = cum[m - 1]; if (tot < 10) continue;
        const R: number[][] = [];
        const ds: number[] = []; for (let d = 0; d < tot - 2; d += 8) ds.push(d); ds.push(tot);
        for (let j = 0, k = 0; j < ds.length; j++) { const d = ds[j]; while (k < m - 2 && cum[k + 1] < d) k++; const f = Math.max(0, Math.min(1, (d - cum[k]) / ((cum[k + 1] - cum[k]) || 1))); R.push([Q[k * 2] + (Q[k * 2 + 2] - Q[k * 2]) * f, Q[k * 2 + 1] + (Q[k * 2 + 3] - Q[k * 2 + 1]) * f, d]); }
        const yP = P[(e ? n - 1 : 0) * 3 + 2], sE = e ? len : 0;
        // 沿路方向（朝隧道裡、和隧道的 s 同向）與橫向
        const dirA = (i: number) => { const a = R[Math.max(0, i - 1)], b = R[Math.min(R.length - 1, i + 1)]; let dx = b[0] - a[0], dz = b[1] - a[1]; if (!e) { dx = -dx; dz = -dz; } const L = Math.hypot(dx, dz) || 1; return [dx / L, dz / L]; };
        // 46.01：洞口外挖開的那一段（E 公尺，d03Tex 的 tunApproachCut）：地形從路面以上挖掉，路面橫向是平的（照中心線的地面），兩側補擋土牆；
        //   E 以外照舊（橫向貼地面，避免山坡蓋住路面）
        const E = tunApproachCut(bi, e), WO = hw + 0.6;
        const rwAt = (d: number) => RW - (RW - 11.9) * Math.max(0, Math.min(1, (d - (tot - 40)) / 40));
        const mainA = mainApproachY(bi, e, 0) !== null;      // 46.74：主要道路的設計縱斷面（d03MainProfile.ts）：路面高照設計（橫向平），尾端不沉（接著的地面路面也照設計）
        const sinkAt = (d: number) => mainA ? 0 : -0.7 * Math.max(0, Math.min(1, (d - (tot - 16)) / 16));
        const V = (i: number, o: number, lift = 0) => {
          const [dx, dz] = dirA(i), x = R[i][0] - dz * o, z = R[i][1] + dx * o, d = R[i][2];
          const fl = E > 0 ? 1 - Math.max(0, Math.min(1, (d - (E - 15)) / 15)) : 0;
          const k = d >= 60 ? 1 : (1 - Math.cos((d / 60) * Math.PI)) / 2, gr = (gAt(x, z) + 0.3) * (1 - fl) + (gAt(R[i][0], R[i][1]) + 0.3) * fl;
          let y = yP + (gr - yP) * k; if (d > 8) y = Math.max(y, gr);
          if (mainA) y = mainApproachY(bi, e, d, y, tot)!;
          const q = [x, y + lift, z], sv = e ? sE + d : sE - d;
          LOC.set(key(q), [sv, o, lift, dx, dz]);
          return q;
        };
        for (let i = 0; i + 1 < R.length; i++) {
          const sa = e ? sE + R[i][2] : sE - R[i][2], sb = e ? sE + R[i + 1][2] : sE - R[i + 1][2];
          // 46.01（使用者：引道和外面道路的接縫要看不出來）：最後 40 m 路肩收窄到 ±11.9 m（地面道路照同樣的車道重畫，tunclear.py），
          //   最後 16 m 路面慢慢沉到地面下 0.4 m，交給地面的路面接手
          const rwA = rwAt(R[i][2]), rwB = rwAt(R[i + 1][2]), lA = sinkAt(R[i][2]), lB = sinkAt(R[i + 1][2]);
          for (const [c0, c1] of [[-2, -1], [-1, 1], [1, 2]]) {
            const oa0 = c0 === -2 ? -rwA : c0 === 2 ? rwA : c0 * Math.min(12.5, rwA), oa1 = c1 === -2 ? -rwA : c1 === 2 ? rwA : c1 * Math.min(12.5, rwA);
            const ob0 = c0 === -2 ? -rwB : c0 === 2 ? rwB : c0 * Math.min(12.5, rwB), ob1 = c1 === -2 ? -rwB : c1 === 2 ? rwB : c1 * Math.min(12.5, rwB);
            if (Math.abs(oa1 - oa0) < 0.01 && Math.abs(ob1 - ob0) < 0.01) continue;
            quad(V(i, oa0, lA), V(i + 1, ob0, lB), V(i + 1, ob1, lB), V(i, oa1, lA), [oa0, sa], [ob0, sb], [ob1, sb], [oa1, sa], P_TROAD, [0, 1, 0], 0.001, 0.001);
          }
          // 46.01：挖開的那一段：路肩外到 hw + 0.6 m 補水溝（平的混凝土），再立擋土牆到地面上 1 m，牆頂往外 2.2 m 壓頂（蓋住挖洞的誤差）
          if (R[i][2] < E) for (const sg of [-1, 1]) {
            const a = V(i, sg * RW), b = V(i + 1, sg * RW), [dxa, dza] = dirA(i), [dxb, dzb] = dirA(i + 1);
            const pa = [R[i][0] - dza * sg * WO, a[1], R[i][1] + dxa * sg * WO], pb = [R[i + 1][0] - dzb * sg * WO, b[1], R[i + 1][1] + dxb * sg * WO];
            const nIn = [dza * sg, 0, -dxa * sg];
            quad(a, b, pb, pa, [0, 0], [1, 0], [1, 1], [0, 1], P_CONC, [0, 1, 0], 0, 0);
            const top = (q: number[], dx: number, dz: number) => { let t = -1e9; for (const w of [0, 1.2, 2.4]) t = Math.max(t, gAt(q[0] - dz * sg * w, q[2] + dx * sg * w)); return t + 1; };
            const ta = Math.max(top(pa, dxa, dza), pa[1] + 0.8), tb = Math.max(top(pb, dxb, dzb), pb[1] + 0.8);
            quad([pa[0], pa[1] - 1, pa[2]], [pb[0], pb[1] - 1, pb[2]], [pb[0], tb, pb[2]], [pa[0], ta, pa[2]], [0, 0], [1, 0], [1, 1], [0, 1], P_CONC, nIn, 0, 0);
            const oa = [pa[0] - dza * sg * 2.2, ta, pa[2] + dxa * sg * 2.2], ob = [pb[0] - dzb * sg * 2.2, tb, pb[2] + dxb * sg * 2.2];
            quad([pa[0], ta, pa[2]], [pb[0], tb, pb[2]], ob, oa, [0, 0], [1, 0], [1, 1], [0, 1], P_CONC, [0, 1, 0], 0, 0);
          }
          // 路肩外緣：路面比地面高時補擋土牆（到地面下 1 m）
          if (R[i][2] >= E) for (const sg of [-1, 1]) {
            const a = V(i, sg * rwAt(R[i][2]), sinkAt(R[i][2])), b = V(i + 1, sg * rwAt(R[i + 1][2]), sinkAt(R[i + 1][2])), ga = gAt(a[0], a[2]) - 1, gb = gAt(b[0], b[2]) - 1;
            if (a[1] - ga > 1.4 || b[1] - gb > 1.4) quad(a, b, [b[0], Math.min(gb, b[1] - 0.5), b[2]], [a[0], Math.min(ga, a[1] - 0.5), a[2]], [0, 0], [1, 0], [1, 1], [0, 1], P_CONC, [-dirA(i)[1] * sg, 0, dirA(i)[0] * sg], 0, 0);
          }
        }
        yield;
      }
      flush();
    }
    this.bores.set(bi, out);
  }
  // ------------------------------------------------------------ 45.99 山區隧道洞口
  /**
   * 45.99（使用者：山區隧道段沒有洞口模型）：觀音山以外的道路隧道（國道、快速道路、市區的山區隧道；D03_PORTALS，tools/d03_arena/portals.py 從 Overture 道路產生），
   *   在洞口放一座混凝土洞門：正面牆（每孔一個拱形開口）、頂部壓頂、兩側斜向外張開的翼牆；開口往內 4 m 的內襯，再往內是深色的洞內（底部是越往內越暗的路面）。
   *   地形不挖（只有觀音山隧道進得去）；山坡從洞門後面接上。碰撞：每座洞門一個 MeshCollider（實心）。
   *   【提案】尺寸：開口半寬 = 路寬 / 2 + 1.5；淨高 = 0.55 × 路寬 + 2（9～19 m）；拱矢高 = 0.55 × 半寬；牆頂比拱頂高 3.5 m；翼牆往外 14 m、張開 6 m。
   */
  private portalGeos: THREE.BufferGeometry[] = [];
  private buildPortals() {
    if (terrainMap() !== 'D03') return;
    const gAt = (x: number, z: number) => d03GroundY(x, z) ?? groundHeight(x, z);
    const PC = 8000, groups = new Map<string, Geo>();
    const SF = 1.6, DEPTH = 4, AR = 14;
    for (const P of D03_PORTALS) {
      const key = Math.floor(P.x / PC) + ',' + Math.floor(P.z / PC);
      let G = groups.get(key); if (!G) groups.set(key, (G = new Geo()));
      const G1 = new Geo();      // 這一座的碰撞
      const fx = P.dx, fz = P.dz, rx = -fz, rz = fx;
      const L = (o: number, h: number, s: number) => [P.x + rx * o + fx * s, P.y + h, P.z + rz * o + fz * s];
      const ops = P.o.map(([c, w]) => { const a = w / 2 + 1.5, H = Math.min(19, Math.max(9, 0.55 * w + 2)), rise = a * 0.55; return { c, a, H, rise, hs: H - rise }; });
      const X0 = Math.min(...ops.map((q) => q.c - q.a)) - 5, X1 = Math.max(...ops.map((q) => q.c + q.a)) + 5;
      const TOP = Math.max(...ops.map((q) => q.H)) + 3.5;
      let gmin = 0; for (const o of [X0, (X0 + X1) / 2, X1]) for (const s of [-SF - 14, -SF]) { const p = L(o, 0, s); gmin = Math.min(gmin, gAt(p[0], p[2]) - P.y); }
      const DP = Math.min(-3, gmin - 2);
      const F = [-fx, 0, -fz], B = [fx, 0, fz], UP = [0, 1, 0];
      const both = (g: Geo, fn: (g: Geo) => void) => { fn(g); fn(G1); };
      const tri = (a: number[], b: number[], c: number[], want: number[], ua: number[], ub: number[], uc: number[], part: number) => both(G!, (g) => {
        const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], l = Math.hypot(n[0], n[1], n[2]) || 1;
        const nn = [n[0] / l, n[1] / l, n[2] / l];
        if (nn[0] * want[0] + nn[1] * want[1] + nn[2] * want[2] < 0) g.tri(a, c, b, [-nn[0], -nn[1], -nn[2]], ua, uc, ub, part);
        else g.tri(a, b, c, nn, ua, ub, uc, part);
      });
      const face = (a: number[], b: number[], c: number[], d: number[], want: number[], part: number, ua = [0, 0], ub = [1, 0], uc = [1, 1], ud = [0, 1]) => both(G!, (g) => g.face(a, b, c, d, ua, ub, uc, ud, part, want));
      // 開口的輪廓（o, h）：右下 → 右牆 → 拱 → 左牆 → 左下
      const holes = ops.map((q) => { const pts: THREE.Vector2[] = [new THREE.Vector2(q.c + q.a, 0)]; for (let j = 0; j <= AR; j++) { const t = (j / AR) * Math.PI; pts.push(new THREE.Vector2(q.c + q.a * Math.cos(t), q.hs + q.rise * Math.sin(t))); } pts.push(new THREE.Vector2(q.c - q.a, 0)); return pts; });
      const outline = [new THREE.Vector2(X0, DP), new THREE.Vector2(X1, DP), new THREE.Vector2(X1, TOP), new THREE.Vector2(X0, TOP)];
      const tris = THREE.ShapeUtils.triangulateShape(outline, holes.map((h) => h.slice().reverse()));
      const all = outline.concat(...holes);
      // 正面（s = −SF）與背面（s = 0.5）
      for (const [s, want] of [[-SF, F], [0.5, B]] as [number, number[]][]) for (const t of tris) {
        const [a, b, c] = t.map((i) => all[i]);
        tri(L(a.x, a.y, s), L(b.x, b.y, s), L(c.x, c.y, s), want, [a.x, a.y], [b.x, b.y], [c.x, c.y], P_PIER);
      }
      // 牆頂、兩端
      face(L(X0, TOP, -SF), L(X1, TOP, -SF), L(X1, TOP, 0.5), L(X0, TOP, 0.5), UP, P_PIER);
      face(L(X0, DP, -SF), L(X0, TOP, -SF), L(X0, TOP, 0.5), L(X0, DP, 0.5), [-rx, 0, -rz], P_PIER);
      face(L(X1, DP, -SF), L(X1, TOP, -SF), L(X1, TOP, 0.5), L(X1, DP, 0.5), [rx, 0, rz], P_PIER);
      // 壓頂（往外凸 0.4 m、高 0.9 m 的淺色飾帶）
      const C0 = X0 - 0.4, C1 = X1 + 0.4, S0 = -SF - 0.4, T0 = TOP - 0.9, T1 = TOP + 0.3;
      face(L(C0, T0, S0), L(C1, T0, S0), L(C1, T1, S0), L(C0, T1, S0), F, P_PARAPET);
      face(L(C0, T1, S0), L(C1, T1, S0), L(C1, T1, 0.5), L(C0, T1, 0.5), UP, P_PARAPET);
      face(L(C0, T0, S0), L(C1, T0, S0), L(C1, T0, -SF), L(C0, T0, -SF), [0, -1, 0], P_PARAPET);
      for (const [o, sd] of [[C0, -1], [C1, 1]]) face(L(o, T0, S0), L(o, T1, S0), L(o, T1, 0.5), L(o, T0, 0.5), [rx * sd, 0, rz * sd], P_PARAPET);
      for (const q of ops) {
        // 拱圈（開口四周往外凸 0.3 m、寬 1.2 m 的淺色環）
        const ring = holes[ops.indexOf(q)].slice(1, -1);
        for (let j = 0; j + 1 < ring.length; j++) {
          const a = ring[j], b = ring[j + 1], ex = (v: THREE.Vector2) => { const dx = v.x - q.c, dh = (v.y - q.hs) / (q.rise / q.a); const l = Math.hypot(dx, Math.max(0, dh)) || 1; return v.y <= q.hs + 1e-3 ? new THREE.Vector2(v.x + Math.sign(dx) * 1.2, v.y) : new THREE.Vector2(v.x + (dx / l) * 1.2, v.y + (Math.max(0, dh) / l) * 1.2); };
          const A2 = ex(a), B2 = ex(b), s = -SF - 0.3;
          face(L(a.x, a.y, s), L(b.x, b.y, s), L(B2.x, B2.y, s), L(A2.x, A2.y, s), F, P_PARAPET);
          face(L(A2.x, A2.y, s), L(B2.x, B2.y, s), L(B2.x, B2.y, -SF), L(A2.x, A2.y, -SF), F, P_PARAPET);
        }
        // 內襯（開口往內 DEPTH）＋深色洞內＋洞內路面
        const hole = holes[ops.indexOf(q)];
        for (let j = 0; j + 1 < hole.length; j++) {
          const a = hole[j], b = hole[j + 1]; if (a.y === 0 && b.y === 0) continue;
          const m = [(a.x + b.x) / 2, (a.y + b.y) / 2], toC = [q.c - m[0], q.hs * 0.6 - m[1]];
          const want = [rx * toC[0], toC[1], rz * toC[0]];
          face(L(a.x, a.y, -SF - 0.3), L(b.x, b.y, -SF - 0.3), L(b.x, b.y, DEPTH), L(a.x, a.y, DEPTH), want, P_PARAPET);
        }
        const vt = THREE.ShapeUtils.triangulateShape(hole, []);
        for (const t of vt) { const [a, b, c] = t.map((i) => hole[i]); tri(L(a.x, a.y, DEPTH), L(b.x, b.y, DEPTH), L(c.x, c.y, DEPTH), F, [a.x, 1 + a.y], [b.x, 1 + b.y], [c.x, 1 + c.y], P_PVOID); }
        face(L(q.c - q.a, 0.05, -SF - 0.3), L(q.c + q.a, 0.05, -SF - 0.3), L(q.c + q.a, 0.05, DEPTH), L(q.c - q.a, 0.05, DEPTH), UP, P_PVOID, [0, 0], [0, 0], [0, 1], [0, 1]);
      }
      // 翼牆：從洞門兩端斜向外，高度從牆頂降到 1 m（厚 1.2 m）
      for (const sd of [-1, 1]) {
        const oA = sd < 0 ? X0 : X1, oB = oA + sd * 6, sA = -SF, sB = -SF - 14, T = 1.2;
        const ga = (o: number, s: number) => { const p = L(o, 0, s); return Math.min(-1, gAt(p[0], p[2]) - P.y - 1.5); };
        const dA = ga(oA, sA), dB = ga(oB, sB);
        const ux = oB - oA, us = sB - sA, ul = Math.hypot(ux, us), nx = (us / ul) * sd, ns = (-ux / ul) * sd;      // 牆的內側法線（往路那一側）
        const inn = (o: number, s: number, h: number) => L(o, h, s), out = (o: number, s: number, h: number) => L(o - nx * T, h, s - ns * T);
        const wIn = [rx * nx + fx * ns, 0, rz * nx + fz * ns], wOut = wIn.map((v) => -v);
        face(inn(oA, sA, dA), inn(oB, sB, dB), inn(oB, sB, 1), inn(oA, sA, TOP), wIn, P_PIER);
        face(out(oA, sA, dA), out(oB, sB, dB), out(oB, sB, 1), out(oA, sA, TOP), wOut, P_PIER);
        face(inn(oA, sA, TOP), inn(oB, sB, 1), out(oB, sB, 1), out(oA, sA, TOP), UP, P_PARAPET);
        face(inn(oB, sB, dB), inn(oB, sB, 1), out(oB, sB, 1), out(oB, sB, dB), [-fx, 0, -fz], P_PIER);
      }
      const cg = G1.build(); if (cg) this.portalGeos.push(cg);
    }
    for (const G of groups.values()) {
      const g = G.build(); if (!g) continue;
      const m = new THREE.Mesh(g, this.mat); m.name = 'tunnelPortals'; m.receiveShadow = true; m.castShadow = true; m.matrixAutoUpdate = false; this.group.add(m);
    }
  }
  private buildSanchong() {
    const G = new Geo();
    const { gr, walls, roof, grounds, coll } = this.kit(G);
    const L = D03_LMK, h0 = gr(L.trackFit[0], L.trackFit[1], 3);
    const ax = [L.trackFit[2] - L.trackFit[0], L.trackFit[3] - L.trackFit[1]], al = Math.hypot(ax[0], ax[1]) || 1, A = [ax[0] / al, ax[1] / al];
    roof(L.park, h0 + 0.3, P_PAVE);
    roof(L.plaza, h0 + 0.7, P_PAVE);
    roof(L.trackOut, h0 + 0.7, P_TRACK);
    roof(L.grass, h0 + 1.1, P_TURF, A);
    roof(L.pitch, h0 + 1.1, P_COURT);
    // 司令台
    const S = L.stand, g = grounds(S, h0).sort((a, b) => a - b), base = Math.min(g[0], h0) - 1, gs = h0 + 0.3, v0 = G.pos.length / 3, l0 = this.lmk.length;
    walls(S, base, gs + 3.5, gs, P_STAND); roof(S, gs + 3.5, P_PAVE);
    let cx = 0, cz = 0; for (let i = 0; i < S.length; i += 2) { cx += S[i]; cz += S[i + 1]; } cx /= S.length / 2; cz /= S.length / 2;
    const C = S.map((v, i) => (i % 2 ? cz + (v - cz) * 1.06 : cx + (v - cx) * 1.03));
    walls(C, gs + 8.5, gs + 9.3, gs, P_WHITE); roof(C, gs + 9.3, P_ROOFM);
    for (let i = 0; i < S.length; i += 2) { const px = cx + (S[i] - cx) * 0.9, pz = cz + (S[i + 1] - cz) * 0.8; this.cyl(G, px, pz, 0.7, gs + 3.5, gs + 8.5, P_WHITE, 10); }
    coll(S, gs + 9.3);
    this.stretchUp(G, v0, l0, gs);      // 47.20：司令台高度 × BLD_HK
    const geo = G.build(); if (!geo) return;
    const m = new THREE.Mesh(geo, this.mat); m.name = 'sanchongPark'; m.receiveShadow = true; m.castShadow = false; m.matrixAutoUpdate = false; this.group.add(m);
  }

  // ------------------------------------------------------------ 關渡大橋（第 45.27 版）
  /**
   * 關渡大橋：中路式（橋面穿過拱的中段）五孔連續鋼繫拱橋，1983 年通車，林同棪設計。主橋 539 m：跨徑 44＋143＋165＋143＋44 m，寬 19 m，紅色拋物線拱。
   *   橋面由一般高架的程式畫（main = 3，不放一般橋墩）；這裡畫：兩側的拱肋（中間三孔是完整的拱，兩端各一段懸臂的半拱）、
   *   拱在橋面上方的吊桿、橋面下方的立柱、兩拱肋之間的頂部橫撐、四座水中橋墩。跨徑照真實比例分配到資料的橋長上。
   *   【提案】拱頂離水：中孔 88、邊孔 76（真實約 44、38 m × 2）；起拱點離水 6；拱肋斷面 3 × 5；吊桿間距 12、寬 0.9；橫撐只在拱比橋面高 14 以上的地方
   */
  private gdBox = [0, 0, 0, 0];
  private gdRib: { x: number; z: number; y: number }[] = [];
  /** 45.28（導演：三座橋的碰撞要跟模型一樣，可以從纜繩之間、橋下穿過）：立體的碰撞元素。
   *   cols：直立的柱（橋墩、塔）＝ 從地面到 top 都是實心的長方形（中心、長軸方向、半長、半寬）；caps：膠囊（拱肋、吊桿、斜張索），點離線段 r 以內就是撞上 */
  private cols3: { x: number; z: number; ux: number; uz: number; hl: number; ht: number; top: number }[] = [];
  private caps3: number[] = [];      // [ax, ay, az, bx, by, bz, r] × n
  /** 45.56：每個膠囊屬於哪些可破壞的槽（兩個；-1 = 沒有）：任何一個倒塌過半，這個膠囊就不撞（斜張索的塔那一端、拱肋、吊桿） */
  private capDs: number[] = [];
  private cap3Box = [1e9, 1e9, -1e9, -1e9];
  private addCap(a: V3, b: V3, r: number, s1?: number, s2 = -1) {
    this.caps3.push(a[0], a[1], a[2], b[0], b[1], b[2], r);
    if (s1 === undefined) { const c = DESTRUCT.regions.length ? DESTRUCT.classify((a[0] + b[0]) / 2, (a[2] + b[2]) / 2, -1) : null; s1 = c ? c[0] - 2 : -1; }
    this.capDs.push(s1, s2);
    const bb = this.cap3Box; bb[0] = Math.min(bb[0], a[0] - r, b[0] - r); bb[1] = Math.min(bb[1], a[2] - r, b[2] - r); bb[2] = Math.max(bb[2], a[0] + r, b[0] + r); bb[3] = Math.max(bb[3], a[2] + r, b[2] + r);
  }
  private buildGuandu() {
    const S = d03Struct(), l = S.lines.find((q) => q.main === 3); if (!l) return;
    const n = l.pts.length / 4, P = l.pts;
    const cum = [0]; for (let k = 1; k < n; k++) cum.push(cum[k - 1] + Math.hypot(P[k * 4] - P[k * 4 - 4], P[k * 4 + 1] - P[k * 4 - 3]));
    const Ltot = cum[n - 1];
    const at = (d: number) => {      // 沿橋 d 公尺處的中心、橋面高、方向
      let k = 0; while (k < n - 2 && cum[k + 1] < d) k++;
      const t = Math.max(0, Math.min(1, (d - cum[k]) / Math.max(1e-6, cum[k + 1] - cum[k])));
      const x = P[k * 4] + (P[k * 4 + 4] - P[k * 4]) * t, z = P[k * 4 + 1] + (P[k * 4 + 5] - P[k * 4 + 1]) * t, y = P[k * 4 + 2] + (P[k * 4 + 6] - P[k * 4 + 2]) * t;
      const dx = P[k * 4 + 4] - P[k * 4], dz = P[k * 4 + 5] - P[k * 4 + 1], L = Math.hypot(dx, dz) || 1;
      return { x, z, y, tx: dx / L, tz: dz / L, sx: -dz / L, sz: dx / L };
    };
    const SP = [44, 143, 165, 143, 44], tot = SP.reduce((a, b) => a + b, 0), f = Ltot / tot;
    const bnd = [0]; for (const s of SP) bnd.push(bnd[bnd.length - 1] + s * f);
    const G = new Geo(), hw = l.w / 2, OFF = hw + 2.2, YS = 6, RW = 1.5, RH = 2.5;
    const crown = [0, 76, 88, 76, 0];
    // 拱肋在第 i 孔、孔內比例 t 的高度（兩端的半拱：從橋墩的起拱點往外升到端點的橋面）
    const ribY = (i: number, t: number) => {
      if (i === 0) { const deck = at(bnd[0]).y; return deck + (YS - deck) * Math.pow(t, 1.6); }
      if (i === 4) { const deck = at(bnd[5]).y; return YS + (deck - YS) * Math.pow(t, 1 / 1.6); }
      return YS + (crown[i] - YS) * 4 * t * (1 - t);
    };
    let bx0 = 1e9, bz0 = 1e9, bx1 = -1e9, bz1 = -1e9;
    for (let i = 0; i < 5; i++) {
      const NSg = i === 0 || i === 4 ? 8 : 26;
      for (const sg of [-1, 1]) {
        const rings: { p: V3[]; n: V3[] }[] = [];
        let ribPrev: V3 = [0, 0, 0];
        for (let j = 0; j <= NSg; j++) {
          const t = j / NSg, d = bnd[i] + (bnd[i + 1] - bnd[i]) * t, a = at(d), y = ribY(i, t);
          const x = a.x + a.sx * OFF * sg, z = a.z + a.sz * OFF * sg;
          // 切線（沿橋 + 高度變化）與斷面的兩個方向
          const dt = 0.01, y2 = ribY(i, Math.min(1, t + dt)), y1 = ribY(i, Math.max(0, t - dt)), dd = (bnd[i + 1] - bnd[i]) * (Math.min(1, t + dt) - Math.max(0, t - dt));
          const T = [a.tx * dd, y2 - y1, a.tz * dd], TL = Math.hypot(T[0], T[1], T[2]); T[0] /= TL; T[1] /= TL; T[2] /= TL;
          const Sd: V3 = [a.sx, 0, a.sz];
          const U: V3 = [T[1] * Sd[2] - T[2] * Sd[1], T[2] * Sd[0] - T[0] * Sd[2], T[0] * Sd[1] - T[1] * Sd[0]];      // 拱肋斷面的「上」
          if (U[1] < 0) { U[0] = -U[0]; U[1] = -U[1]; U[2] = -U[2]; }
          const C = (u: number, s: number): V3 => [x + U[0] * u + Sd[0] * s, y + U[1] * u, z + U[2] * u + Sd[2] * s];
          const nU: V3 = U, nD: V3 = [-U[0], -U[1], -U[2]], nS: V3 = Sd, nN: V3 = [-Sd[0], 0, -Sd[2]];
          rings.push({ p: [C(RH, -RW), C(RH, RW), C(RH, RW), C(-RH, RW), C(-RH, RW), C(-RH, -RW), C(-RH, -RW), C(RH, -RW)], n: [nU, nU, nS, nS, nD, nD, nN, nN] });
          if (sg > 0) this.gdRib.push({ x: a.x, z: a.z, y: y + RH });
          if (j > 0) { const pr = ribPrev; this.addCap(pr, [x, y, z], RH + 2.5); }
          ribPrev = [x, y, z];
          bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); bz0 = Math.min(bz0, z); bz1 = Math.max(bz1, z);
        }
        G.tube(rings, P_ARCH);
        // 吊桿（拱在橋面上方）／立柱（拱在橋面下方）
        const span = bnd[i + 1] - bnd[i], nh = Math.max(1, Math.round(span / 12));
        for (let j = 1; j < nh; j++) {
          const t = j / nh, a = at(bnd[i] + span * t), y = ribY(i, t), deck = a.y;
          const x = a.x + a.sx * OFF * sg, z = a.z + a.sz * OFF * sg, yaw = Math.atan2(a.sx, a.sz);
          if (y - RH > deck + 1.5) { G.box(x, (deck + y - RH) / 2, z, 0.45, (y - RH - deck) / 2, 0.45, yaw, P_ARCH); this.addCap([x, deck, z], [x, y - RH, z], 2.0); }
          else if (y + RH < deck - 2.5) { G.box(x, (deck - 2.2 + y + RH) / 2, z, 0.9, (deck - 2.2 - y - RH) / 2, 0.9, yaw, P_ARCH); this.addCap([x, y + RH, z], [x, deck - 2.2, z], 2.5); }
        }
      }
      // 頂部橫撐
      if (i >= 1 && i <= 3) {
        const span = bnd[i + 1] - bnd[i];
        for (let j = 1; j < 8; j++) {
          const t = j / 8, a = at(bnd[i] + span * t), y = ribY(i, t);
          if (y - a.y < 14) continue;
          G.box(a.x, y + RH * 0.4, a.z, OFF, 1.0, 1.2, Math.atan2(a.tx, a.tz), P_ARCH);
        }
      }
    }
    // 四座水中橋墩（起拱點）
    for (let i = 1; i <= 4; i++) {
      const a = at(bnd[i]);
      G.box(a.x, (YS + 2 - 9) / 2, a.z, OFF + 4, (YS + 2 + 9) / 2, 7, Math.atan2(a.tx, a.tz), P_PIER);
      this.cols3.push({ x: a.x, z: a.z, ux: a.sx, uz: a.sz, hl: OFF + 4 + 2, ht: 7 + 2, top: YS + 2 });
    }
    this.gdBox = [bx0 - 20, bz0 - 20, bx1 + 20, bz1 + 20];
    const g = G.build(); if (!g) return;
    const m = new THREE.Mesh(g, this.mat); m.name = 'guanduBridge'; m.receiveShadow = true; m.matrixAutoUpdate = false; this.group.add(m);
  }

  // ------------------------------------------------------------ 淡江大橋主橋
  /** 主橋範圍（碰撞用）[x0, z0, x1, z1] */
  private djBox = [0, 0, 0, 0];
  /** 兩條車道的半寬（由資料讀） */
  private djRW = 12.5;
  /** 斷面 k 的各個橫向位置：車道中線 o1／o2、橋面外緣 E1／E2（含人行道；沒有人行道的地方就是車道外緣）、有沒有人行道 */
  private djSec(k: number) {
    const B = DJ_BRIDGE, D = B.data, C = B.cols, RW = this.djRW;
    const o1 = D[k * C + 4], o2 = D[k * C + 5];
    const edge = (kk: number, col: number, sg: number) => { const e = D[kk * C + col]; return isNaN(e) ? NaN : e + sg * 4.5; };
    // 人行道的起點、終點：寬度在 6 個斷面（72 m）內由 0 漸漸加到全寬（自行車引道在這裡併進來）
    const side = (col: number, sg: number, oc: number) => {
      const e = edge(k, col, sg), base = oc + sg * RW;
      if (isNaN(e)) return { E: base, walk: 0 };
      let a = 0, b = 0;
      for (let d = 1; d <= 6; d++) { if (k - d < 0 || isNaN(D[(k - d) * C + col])) break; a = d; }
      for (let d = 1; d <= 6; d++) { if (k + d >= B.n) break; if (isNaN(D[(k + d) * C + col])) break; b = d; }
      if (k + 6 >= B.n) b = Math.min(b, B.n - 1 - k);
      const t = Math.min(1, Math.min(a, b) / 6), s = t * t * (3 - 2 * t);
      const E = base + (e - base) * s;
      return { E, walk: Math.abs(E - base) };
    };
    const A = side(6, 1, o1), Bn = side(7, -1, o2);
    return { o1, o2, E1: A.E, E2: Bn.E, w1: A.walk, w2: Bn.walk };
  }
  /** 斷面 k、橫向位置 o 的橋面高（兩條車道的高度之間線性內插，外側持平） */
  private djH(k: number, o: number) {
    const D = DJ_BRIDGE.data, C = DJ_BRIDGE.cols, o1 = D[k * C + 4], o2 = D[k * C + 5], y1 = D[k * C + 8], y2 = D[k * C + 9];
    return y2 + (y1 - y2) * Math.max(0, Math.min(1, (o - o2) / (o1 - o2)));
  }
  private buildMain() {
    const B = DJ_BRIDGE, D = B.data, C = B.cols, N = B.n, G = new Geo(), UP = [0, 1, 0], DN = [0, -1, 0];
    const S = d03Struct(); const ml = S.lines.find((l) => l.main === 2); if (ml) this.djRW = ml.w / 2;
    const RW = this.djRW, TH = 4.6, KP = B.pylonK;
    let bx0 = 1e9, bz0 = 1e9, bx1 = -1e9, bz1 = -1e9;
    for (let k = 0; k < N; k++) { bx0 = Math.min(bx0, D[k * C]); bx1 = Math.max(bx1, D[k * C]); bz0 = Math.min(bz0, D[k * C + 1]); bz1 = Math.max(bz1, D[k * C + 1]); }
    this.djBox = [bx0 - 120, bz0 - 120, bx1 + 120, bz1 + 120];
    const P = (k: number, o: number, dy = 0): V3 => [D[k * C] + D[k * C + 2] * o, this.djH(k, o) + dy, D[k * C + 1] + D[k * C + 3] * o];
    const nrm = (k: number, sg: number): V3 => [D[k * C + 2] * sg, 0, D[k * C + 3] * sg];
    // 主塔穿過橋面的開口（透鏡形）：離主塔 ds 公尺處的半寬
    const hole = (k: number) => { const ds = (k - KP) * B.step, r = 1 - (ds / 52) * (ds / 52); return r > 0 ? 15.5 * Math.sqrt(r) : 0; };
    const sec = (k: number) => this.djSec(k);
    for (let k = 0; k + 1 < N; k++) {
      const a = sec(k), b = sec(k + 1), v0 = k * B.step, v1 = (k + 1) * B.step;
      const ca = (a.o1 + a.o2) / 2, cb = (b.o1 + b.o2) / 2, ha = hole(k), hb = hole(k + 1);
      // 中央分隔帶（u = 離車道內緣的距離）：左右各一片，中間是主塔的開口
      const iLa = a.o2 + RW - 0.25, iRa = a.o1 - RW + 0.25, iLb = b.o2 + RW - 0.25, iRb = b.o1 - RW + 0.25;
      G.face(P(k, iLa), P(k + 1, iLb), P(k + 1, cb - hb), P(k, ca - ha), [0, v0], [0, v1], [cb - hb - iLb, v1], [ca - ha - iLa, v0], P_MEDIAN, UP);
      G.face(P(k, ca + ha), P(k + 1, cb + hb), P(k + 1, iRb), P(k, iRa), [iRa - ca - ha, v0], [iRb - cb - hb, v1], [0, v1], [0, v0], P_MEDIAN, UP);
      if (ha > 0.01 || hb > 0.01) for (const sg of [-1, 1]) {      // 開口的內壁
        G.face(P(k, ca + sg * ha), P(k + 1, cb + sg * hb), P(k + 1, cb + sg * hb, -TH), P(k, ca + sg * ha, -TH), [0, v0], [0, v1], [TH, v1], [TH, v0], P_STEEL, nrm(k, -sg));
      }
      // 兩側：人行道兼自行車道、欄杆、鋼箱梁的整流板
      for (const sg of [-1, 1]) {
        const oa = sg > 0 ? a.o1 : a.o2, ob = sg > 0 ? b.o1 : b.o2, Ea = sg > 0 ? a.E1 : a.E2, Eb = sg > 0 ? b.E1 : b.E2, wa = sg > 0 ? a.w1 : a.w2, wb = sg > 0 ? b.w1 : b.w2;
        const ra = oa + sg * (RW - 0.25), rb = ob + sg * (RW - 0.25);
        if (wa > 0.3 || wb > 0.3) {
          const wp = P_WALK + Math.min(0.45, Math.max(wa, wb) / 200);
          G.face(P(k, ra), P(k + 1, rb), P(k + 1, Eb), P(k, Ea), [Math.abs(Ea - ra), v0], [Math.abs(Eb - rb), v1], [0, v1], [0, v0], wp, UP);
          // 欄杆：人行道外緣內側 0.5 m，高 1.4 m（兩面）
          const qa = Ea - sg * 0.5, qb = Eb - sg * 0.5;
          G.face(P(k, qa), P(k + 1, qb), P(k + 1, qb, 1.4), P(k, qa, 1.4), [v0, 0], [v1, 0], [v1, 1.4], [v0, 1.4], P_RAILING, nrm(k, sg));
          G.face(P(k, qa), P(k + 1, qb), P(k + 1, qb, 1.4), P(k, qa, 1.4), [v0, 0], [v1, 0], [v1, 1.4], [v0, 1.4], P_RAILING, nrm(k, -sg));
        }
        // 整流板：橋面外緣 → 鼻端（往外 1.8 m、往下 1.7 m）→ 底板外緣（往內 10 m）
        const out = nrm(k, sg);
        G.face(P(k, Ea), P(k + 1, Eb), P(k + 1, Eb + sg * 1.8, -1.7), P(k, Ea + sg * 1.8, -1.7), [0, v0], [0, v1], [2.5, v1], [2.5, v0], P_STEEL, [out[0], 0.6, out[2]]);
        G.face(P(k, Ea + sg * 1.8, -1.7), P(k + 1, Eb + sg * 1.8, -1.7), P(k + 1, Eb - sg * 10, -TH), P(k, Ea - sg * 10, -TH), [2.5, v0], [2.5, v1], [14, v1], [14, v0], P_STEEL, [out[0] * 0.3, -1, out[2] * 0.3]);
        // 底板（到中央的開口）
        G.face(P(k, Ea - sg * 10, -TH), P(k + 1, Eb - sg * 10, -TH), P(k + 1, cb + sg * hb, -TH), P(k, ca + sg * ha, -TH), [14, v0], [14, v1], [40, v1], [40, v0], P_STEEL, DN);
      }
    }
    // 兩端的端面（封住箱梁）
    for (const k of [0, N - 1]) {
      const a = sec(k), sg = k === 0 ? -1 : 1, t: V3 = [-D[k * C + 3] * -sg, 0, D[k * C + 2] * -sg];
      const tx = D[Math.min(N - 1, k + 1) * C] - D[Math.max(0, k - 1) * C], tz = D[Math.min(N - 1, k + 1) * C + 1] - D[Math.max(0, k - 1) * C + 1];
      const hint: V3 = [tx * sg, 0, tz * sg]; void t;
      G.face(P(k, a.E2), P(k, a.E1), P(k, a.E1 - 10, -TH), P(k, a.E2 + 10, -TH), [0, 0], [1, 0], [1, 1], [0, 1], P_STEEL, hint);
    }
    // ---- 橋墩：八里側的引橋每 150 m 一座（到主跨的端墩為止），主跨 900 m 沒有橋墩，淡水側背跨端的錨墩與橋尾
    const KM = KP - Math.round(MAIN_SPAN / B.step), KB = KP + Math.round(BACK_SPAN / B.step);
    const piers: number[] = [];
    for (let k = KM; k >= 4; k -= Math.round(150 / B.step)) piers.push(k);
    piers.push(KB); if (N - 3 - KB > 6) piers.push(N - 3);
    for (const k of piers) {
      const a = sec(k), oc = (a.E1 + a.E2) / 2, g = D[k * C + 10], top = Math.min(this.djH(k, a.o1), this.djH(k, a.o2)) - TH;
      const x = D[k * C] + D[k * C + 2] * oc, z = D[k * C + 1] + D[k * C + 3] * oc;
      const gr = g < 0.3 ? -8 : Math.min(gy(x, z, g), g) - 1.5;
      const halfL = Math.max(8, (a.E1 - a.E2) / 2 - 16), halfT = k === KM || k === KB ? 3.6 : 2.6;
      const rings: { p: V3[]; n: V3[] }[] = [];
      const NS = 28;
      const nx = D[k * C + 2], nz = D[k * C + 3], tx = nz, tz = -nx;
      for (const [yy, fl] of [[gr, 0.82], [top - 9, 0.82], [top - 3, 0.95], [top, 1.0]] as number[][]) {
        const ps: V3[] = [], ns: V3[] = [];
        for (let j = 0; j < NS; j++) {
          const th = j / NS * Math.PI * 2, c = Math.cos(th), s = Math.sin(th), e = 2 / 6;
          const lx = Math.sign(c) * Math.pow(Math.abs(c), e) * halfL * fl, lt = Math.sign(s) * Math.pow(Math.abs(s), e) * halfT;
          ps.push([x + nx * lx + tx * lt, yy, z + nz * lx + tz * lt]);
          const gx = Math.sign(c) * Math.pow(Math.abs(c), 10 / 6) / (halfL * fl), gt = Math.sign(s) * Math.pow(Math.abs(s), 10 / 6) / halfT, gl = Math.hypot(gx, gt) || 1;
          ns.push([(nx * gx + tx * gt) / gl, 0, (nz * gx + tz * gt) / gl]);
        }
        rings.push({ p: ps, n: ns });
      }
      G.tube(rings, P_PIER);
      this.cols3.push({ x, z, ux: nx, uz: nz, hl: halfL + 1.5, ht: halfT + 1.5, top });
      if (g < 0.3) G.box(x, -2.5, z, halfT + 5, 5, halfL + 6, Math.atan2(nx, nz) + Math.PI / 2, P_PIER);      // 水中的承台
    }
    // ---- 主塔（雙手合十）：下段左右兩支腳，往上合成一支、收成尖頂
    const kp = KP, sp = sec(kp), ocp = (sp.o1 + sp.o2) / 2;
    const px = D[kp * C] + D[kp * C + 2] * ocp, pz = D[kp * C + 1] + D[kp * C + 3] * ocp;
    const Nx = D[kp * C + 2], Nz = D[kp * C + 3], Tx = Nz, Tz = -Nx, H = B.pylonH, HM = H * 0.4, NSP = 36, EXP = 2.6;
    this.djPylon = [px, pz];
    const ringAt = (y: number, cz: number, ax: number, az: number, slope: number) => {
      const ps: V3[] = [], ns: V3[] = [];
      for (let j = 0; j < NSP; j++) {
        const th = j / NSP * Math.PI * 2, c = Math.cos(th), s = Math.sin(th), e = 2 / EXP;
        const lx = Math.sign(c) * Math.pow(Math.abs(c), e) * ax, lz = Math.sign(s) * Math.pow(Math.abs(s), e) * az + cz;
        ps.push([px + Tx * lx + Nx * lz, y, pz + Tz * lx + Nz * lz]);
        const ge = 2 * (EXP - 1) / EXP, gx = Math.sign(c) * Math.pow(Math.abs(c), ge) / ax, gz = Math.sign(s) * Math.pow(Math.abs(s), ge) / az, gl = Math.hypot(gx, gz) || 1;
        const n: V3 = [(Tx * gx + Nx * gz) / gl, slope, (Tz * gx + Nz * gz) / gl], nl = Math.hypot(n[0], n[1], n[2]);
        ns.push([n[0] / nl, n[1] / nl, n[2] / nl]);
      }
      return { p: ps, n: ns };
    };
    const legAx = (y: number) => 11 - 3 * Math.min(1, Math.max(0, y / HM)), legAz = (y: number) => 3.7 - 0.7 * Math.min(1, Math.max(0, y / HM));
    const legGap = (y: number) => 6.2 * Math.pow(Math.max(0, 1 - y / HM), 0.9);
    for (const sg of [-1, 1]) {
      const rings = [];
      for (let i = 0; i <= 16; i++) { const y = -8 + (HM + 14 + 8) * i / 16; rings.push(ringAt(y, sg * (legGap(y) + legAz(y)), legAx(y), legAz(y), 0.03)); }
      G.tube(rings, P_MAST, true);
    }
    {
      const rings = [];
      for (let i = 0; i <= 30; i++) {
        const k = 1 - Math.pow(1 - i / 30, 1.25), y = HM - 12 + (H - HM + 12) * k, q = Math.max(0, (y - HM) / (H - HM));
        const ax = 8 * Math.pow(1 - q, 0.82) + 1.3 * q + 0.25, az = 6.0 * Math.pow(1 - q, 0.9) + 0.9 * q + 0.2;
        rings.push(ringAt(y, 0, ax, az, 0.04));
      }
      G.tube(rings, P_MAST, true);
    }
    // 塔基（水面上的橢圓承台）
    {
      const rings: { p: V3[]; n: V3[] }[] = [];
      for (const [yy, f] of [[-9, 1], [3.2, 1], [3.2, 0.97]] as number[][]) {
        const ps: V3[] = [], ns: V3[] = [];
        for (let j = 0; j < 40; j++) { const th = j / 40 * Math.PI * 2, c = Math.cos(th), s = Math.sin(th); ps.push([px + Tx * c * 34 * f + Nx * s * 22 * f, yy, pz + Tz * c * 34 * f + Nz * s * 22 * f]); const gl = Math.hypot(c / 34, s / 22); ns.push([(Tx * c / 34 + Nx * s / 22) / gl, 0, (Tz * c / 34 + Nz * s / 22) / gl]); }
        rings.push({ p: ps, n: ns });
      }
      G.tube(rings, P_PIER, true);
    }
    const g = G.build()!;
    const m = new THREE.Mesh(g, this.mat); m.receiveShadow = true; m.castShadow = false; m.name = 'danjiangBridge'; m.matrixAutoUpdate = false;
    this.group.add(m);
    this.buildCables(P, px, pz, Tx, Tz, legAx);
  }
  private djPylon = [0, 0];
  /**
   * 斜張索：半透明的帶狀面（見檔頭）。每條索分 6 段（有垂度）；頂點帶「這一段另一端的位置」，在頂點著色器裡沿著垂直於索與視線的方向撐開。
   * 橋面錨點在中央分隔帶的中心線上；塔上的錨點在上半段（0.5H～0.965H），越遠的索錨得越高（扇形）。
   */
  private buildCables(P: (k: number, o: number, dy?: number) => V3, px: number, pz: number, Tx: number, Tz: number, legAx: (y: number) => number) {
    const B = DJ_BRIDGE, D = B.data, C = B.cols, KP = B.pylonK, H = B.pylonH;
    const pos: number[] = [], oth: number[] = [], side: number[] = [], idx: number[] = [], cut: number[] = [];
    // 45.56（導演：橋都垮了，鋼索接到哪裡去？）：塔所在的那一段也記下來。原本只看橋面錨點那一段，塔倒了索還掛在半空中
    const pc = DESTRUCT.classify(px, pz, -1), ps = pc ? pc[0] : 0;
    const center = (kf: number): V3 => {
      const k0 = Math.max(0, Math.min(B.n - 2, Math.floor(kf))), f = kf - k0;
      const c0 = (D[k0 * C + 4] + D[k0 * C + 5]) / 2, c1 = (D[(k0 + 1) * C + 4] + D[(k0 + 1) * C + 5]) / 2;
      const a = P(k0, c0, 0.4), b = P(k0 + 1, c1, 0.4);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    };
    // 塔的哪一側朝八里（斷面編號變小的方向）
    const toBali = center(KP - 3), sgn = (toBali[0] - px) * Tx + (toBali[2] - pz) * Tz > 0 ? 1 : -1;
    const add = (ds: number, dir: number, hA: number) => {
      const q = (hA - H * 0.4) / (H * 0.6), ax = (8 * Math.pow(1 - q, 0.82) + 1.3 * q) * 0.55;
      const top: V3 = [px + Tx * ax * dir * sgn, hA, pz + Tz * ax * dir * sgn], bot = center(KP - dir * ds / B.step);
      const L = Math.hypot(top[0] - bot[0], top[1] - bot[1], top[2] - bot[2]), sag = L * L * 2.2e-5, SEG = 6;
      const dc = DESTRUCT.classify(bot[0], bot[2], -1), cs = dc ? dc[0] : 0;      // 45.31：錨在哪一段橋面
      const pt = (t: number): V3 => [bot[0] + (top[0] - bot[0]) * t, bot[1] + (top[1] - bot[1]) * t - sag * 4 * t * (1 - t), bot[2] + (top[2] - bot[2]) * t];
      for (let i = 0; i < SEG; i++) {
        const a = pt(i / SEG), b = pt((i + 1) / SEG), o = pos.length / 3;
        this.addCap(a, b, CABLE_R + 1.6, cs - 2, ps - 2);      // 45.28：索本身會撞（索之間可以穿過）；45.56：錨點那段或塔倒了就不撞
        pos.push(...a, ...a, ...b, ...b); oth.push(...b, ...b, ...a, ...a); side.push(-1, 1, 1, 1, -1, -1, 1, -1);      // （哪一側, 這個頂點是起點 +1／終點 −1）
        idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); cut.push(cs, ps, cs, ps, cs, ps, cs, ps);
      }
      void legAx;
    };
    const NM = 11, NB = 11;      // 第 45.27 版（使用者指定）：索的數量減半（每側 22 → 11 條）
    for (let i = 0; i < NM; i++) add(110 + (MAIN_REACH - 110) * i / (NM - 1), 1, H * (0.5 + 0.465 * i / (NM - 1)));
    for (let i = 0; i < NB; i++) add(70 + (BACK_REACH - 70) * i / (NB - 1), -1, H * (0.5 + 0.465 * i / (NB - 1)));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aOther', new THREE.Float32BufferAttribute(oth, 3));
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 2));
    g.setAttribute('aCut', new THREE.Float32BufferAttribute(cut, 2));
    g.setIndex(idx); g.computeBoundingSphere(); if (g.boundingSphere) g.boundingSphere.radius += 30;
    // 45.73（導演：淡江大橋纜繩應該是跟主要立柱一樣的顏色）：原本索是自訂著色器，自己算「白色 × 煙霧光」、不經過場景的光源與霧，
    //   夕陽下偏米黃、和主塔的灰白不同色。改成和主塔同一套：MeshLambertMaterial（同樣的太陽、半球光、雲影、霧、地面亮度係數，
    //   不經色調對應），反射率用主塔的 0.68 白色混凝土、背光面同樣去飽和並乘 uShade；夜間打燈、倒塌時的焦黑色也照主塔的算法。
    //   帶狀面撐開的方式不變；法線改成圓管的法線（依橫向位置從朝鏡頭轉到側面），近看是圓的、受光面和主塔一致。
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uPx: TREE_PIX, tDes: DES_UNIFORMS.tDes, uD3Lamp: U_D3LAMP, uShade: CITY_SHADE });
      sh.vertexShader = `attribute vec3 aOther; attribute vec2 aSide; attribute vec2 aCut; uniform sampler2D tDes; uniform float uPx;
        varying float vAcross; varying float vCov; varying float vFade; varying float vDK; varying vec3 vSV; varying vec3 vCW;
        ${CURV_GLSL}` + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          // 45.56：錨點那段橋面或主塔那一段倒塌時，索跟著往下掉（和塔、橋面同一個下沉比例，往水面壓），同時鬆脫淡出；倒到七成就整條不畫
          float dK = 0.0;
          if (aCut.x > 1.5) { int dS = int(aCut.x + 0.5) - 2; dK = texelFetch(tDes, ivec2(dS % ${DES_W}, dS / ${DES_W}), 0).r; }
          if (aCut.y > 1.5) { int dS = int(aCut.y + 0.5) - 2; dK = max(dK, texelFetch(tDes, ivec2(dS % ${DES_W}, dS / ${DES_W}), 0).r); }
          vDK = dK; vFade = 1.0 - smoothstep(0.05, 0.7, dK);
          vec3 pA = position, pB = aOther;
          pA.y -= max(pA.y, 0.0) * 0.88 * dK; pB.y -= max(pB.y, 0.0) * 0.88 * dK;
          pA.y -= sin(pA.x * 0.03 + pA.z * 0.02) * 6.0 * dK; pB.y -= sin(pB.x * 0.03 + pB.z * 0.02) * 6.0 * dK;      // 斷掉的索不再是直線
          transformed = pA; vCW = (modelMatrix * vec4(pA, 1.0)).xyz;`).replace('#include <project_vertex>', `#include <project_vertex>
          {
            if (vFade <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); vAcross = 9.0; vCov = 0.0; return; }
            vec4 mvA = curveMV(modelViewMatrix * vec4(pA, 1.0));
            vec4 mvB = curveMV(modelViewMatrix * vec4(pB, 1.0));
            // 45.27：這一段跨過鏡頭的近平面時，鏡頭後面那一端移到近平面上（兩端都在後面就整段丟掉）
            const float NZ = -2.0;
            if (mvA.z > NZ && mvB.z > NZ) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); vAcross = 9.0; vCov = 0.0; return; }
            if (mvA.z > NZ) mvA = mix(mvA, mvB, (mvA.z - NZ) / (mvA.z - mvB.z));
            else if (mvB.z > NZ) mvB = mix(mvB, mvA, (mvB.z - NZ) / (mvB.z - mvA.z));
            vec3 dir = (mvB.xyz - mvA.xyz) * aSide.y;                  // 兩端算出來的方向一致，帶狀面才不會扭
            vec3 sv = cross(dir, mvA.xyz); float sl = length(sv);
            sv = sl > 1e-5 ? sv / sl : vec3(1.0, 0.0, 0.0);
            float dist = max(length(mvA.xyz), 1.0);
            float rpx = ${CABLE_R.toFixed(2)} * uPx / dist;            // 索的真實半徑在畫面上是幾個像素
            float want = max(rpx, 0.75);                               // 至少畫 1.5 個像素寬
            vCov = clamp(rpx / want, 0.0, 1.0);
            mvA.xyz += sv * aSide.x * want * 1.4 * dist / uPx;           // 多留 0.4 倍給邊緣的漸層
            vAcross = aSide.x * 1.4; vSV = sv * aSide.x;
            mvPosition = mvA;
            gl_Position = projectionMatrix * mvPosition;
          }`);
      sh.fragmentShader = `uniform float uD3Lamp; uniform float uShade; varying float vAcross; varying float vCov; varying float vFade; varying float vDK; varying vec3 vSV; varying vec3 vCW;
        ` + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
          float cEdge = 1.0 - smoothstep(0.6, 1.4, abs(vAcross));
          diffuseColor.a = cEdge * max(vCov, 0.38) * vFade;          // 透明度 = 真實寬度佔畫出寬度的比例（太遠時留 0.38，遠看仍清楚）
          diffuseColor.rgb = vec3(0.68, 0.675, 0.66) * diffuse;     // 和主塔同一個反射率（白色混凝土）
          // 45.31：倒塌時和主塔、橋段一樣變成燒黑的瓦礫色
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.21, 0.2) * diffuse, smoothstep(0.1, 0.8, vDK));`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          { float t = clamp(vAcross, -1.0, 1.0) * vCov; vec3 sN = normalize(vSV + 1e-6), vN = normalize(vViewPosition);
            normal = normalize(sN * t + vN * sqrt(max(0.0, 1.0 - t * t))); }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          // 45.42：夜間從橋面往上打燈（和主塔同一個算法：冷白、依高度衰減、近處有每 24 m 一盞的光柱紋）
          if (uD3Lamp > 0.0) {
            float hy = max(vCW.y - 8.0, 0.0), fall = 0.32 + 0.68 * exp(-hy / 150.0) + 0.6 * exp(-hy / 18.0);
            float sx = dot(vCW.xz, vec2(0.7071, 0.7071)), fws = fwidth(sx);
            float beam = mix(0.7 + 0.6 * pow(0.5 + 0.5 * cos(sx * 6.2832 / 24.0), 3.0), 0.92, smoothstep(2.0, 8.0, fws));
            totalEmissiveRadiance += diffuseColor.rgb * vec3(0.78, 0.88, 1.0) * fall * beam * 1.6 * uD3Lamp * (1.0 - vDK);
          }`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          { vec3 ind = reflectedLight.indirectDiffuse; reflectedLight.indirectDiffuse = mix(vec3(dot(ind, vec3(0.3, 0.5, 0.2))), ind, 0.22) * uShade; }`);
    };
    this.prep(mat);
    const m = new THREE.Mesh(g, mat); m.name = 'danjiangCables'; m.matrixAutoUpdate = false; m.frustumCulled = true;
    this.group.add(m);
  }
}
