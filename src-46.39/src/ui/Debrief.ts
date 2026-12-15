import { STALL } from '../core/StallWatch';
/**
 * 戰果報告（第 41.9 版；第 41.10 版改成 3D 重播、參考 AC7 的結算欄）。任務結束、畫面全黑之後出現。
 * 參考 Ace Combat 系列的結算畫面重新設計（未使用任何原作素材）：
 *   左邊：3D 重播。鏡頭固定從戰場的左下（西南）往右上（東北）斜看下去；
 *         地形是「空心的方格線框」（像把 3D 模型的貼圖、光影全部拿掉只剩格線，只是這裡是四邊形不是三角形），
 *         海面是很淡的大方格。每架飛機是一個箭頭，後面拖著逐漸淡掉的航跡，並有一條垂直線拉到正下方的地面（表示離地高度）；
 *         飛彈是細線；擊墜時在那個位置閃一圈並留下一個小叉。鏡頭的方向固定，只會跟著戰鬥平移與縮放。
 *   下方：播放／暫停、×3／×6／×9／×12（預設 ×6）、時間軸（擊墜的時間點標在軸上，可以拖曳）。播完自動從頭再播。
 *   右邊（參考 AC7）：評價、分數、時間；擊墜記錄依「機型」列出玩家與僚機各擊落幾架、得分，最後一列是總計；
 *         命中率、受損、僚機狀態。
 * 資料來自 Sim.rec（Recorder）。
 */
import * as THREE from 'three';
import type { Sim } from '../game/Sim';
import { Recorder, RecUnit, RecSide } from '../game/Recorder';
import { mushroomOutline, nukeShockR } from '../game/nukeShape';
import { ISLANDS, ISLAND_EXTENT, ARENA_HALF, terrainHeight, terrainHeightSigned, visualHeight } from '../world/terrain';

const FONT = '"Share Tech Mono","Saira Semi Condensed","Noto Sans TC",monospace';
const COL: Record<RecSide, string> = { player: '#f4fff8', ally: '#55c8ff', enemy: '#ff5a6e' };
const COL_ACE = '#cc66ff';      // 第 41.54 版：王牌改成亮紫色（原本黃色 #ffd866）
const COL_BOSS = '#ffd866';      // 第 41.55 版：頭目（Tyrant）黃色
const colAce = (u: { ace: boolean; boss?: boolean }) => u.boss ? COL_BOSS : COL_ACE;
const TRAIL = 32;        // 航跡長度（秒）
const SPEEDS = [3, 6, 9, 12];
/** 鏡頭：從西南往東北看，俯角 */
const CAM_EL = 34 * Math.PI / 180, CAM_FOV = 40;
const CAM_DIR = new THREE.Vector3(Math.SQRT1_2 * Math.cos(CAM_EL), -Math.sin(CAM_EL), -Math.SQRT1_2 * Math.cos(CAM_EL)).normalize();

function el<K extends keyof HTMLElementTagNameMap>(tag: K, css = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); if (css) e.style.cssText = css; if (text) e.textContent = text; return e;
}
const mmss = (t: number) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

// ------------------------------------------------------------ 地形線框（所有結算畫面共用，只建一次）
let TERRAIN: THREE.Group | null = null;
function terrainWire(): THREE.Group {
  if (TERRAIN) return TERRAIN;
  const grp = new THREE.Group();
  const lineMat = (color: string, opacity: number) => new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, fog: true });
  // 海面：2 公里的大方格（涵蓋作戰區外一圈）
  {
    const v: number[] = [], E = ARENA_HALF + 10000, S = 2000;
    for (let a = -E; a <= E + 1; a += S) { v.push(-E, 0, a, E, 0, a, a, 0, -E, a, 0, E); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    grp.add(new THREE.LineSegments(g, lineMat('#5fbcff', 0.09)));
  }
  // 作戰區邊界
  {
    const A = ARENA_HALF, v = [-A, 0, -A, A, 0, -A, A, 0, -A, A, 0, A, A, 0, A, -A, 0, A, -A, 0, A, -A, 0, -A];
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    const ls = new THREE.LineSegments(g, new THREE.LineDashedMaterial({ color: '#ff5a6e', dashSize: 900, gapSize: 600, transparent: true, opacity: 0.45, fog: true }));
    ls.computeLineDistances(); grp.add(ls);
  }
  // 島嶼：300 公尺的方格，只畫陸地上的格線（兩端有一端在陸地上），高度照實際地形。
  // 第 41.12 版：全部島嶼共用一張對齊世界座標的網格（原本每座島各自一張、原點不同，兩座島的範圍重疊處畫了兩套錯開的格線）；
  // 再加一片看不見的地表（只寫入深度、不上色），山後面的格線會被擋住，不會透過去看到
  const land: number[] = [], coast: number[] = [], fill: number[] = [];
  {
    const G = 150;
    let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
    for (const isl of ISLANDS) { const B = isl.r * ISLAND_EXTENT; bx0 = Math.min(bx0, isl.x - B); bx1 = Math.max(bx1, isl.x + B); bz0 = Math.min(bz0, isl.z - B); bz1 = Math.max(bz1, isl.z + B); }
    const x0 = Math.floor(bx0 / (2 * G)) * 2 * G, z0 = Math.floor(bz0 / (2 * G)) * 2 * G;
    const nx = Math.ceil((bx1 - x0) / G), nz = Math.ceil((bz1 - z0) / G), WX = nx + 1;
    const hs = new Float32Array(WX * (nz + 1));
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) hs[j * WX + i] = visualHeight(terrainHeightSigned(x0 + i * G, z0 + j * G));
    const seg = (xa: number, za: number, ha: number, xb: number, zb: number, hb: number) => {
      if (ha <= 0 && hb <= 0) return;
      if (ha > 0 && hb > 0) { land.push(xa, ha, za, xb, hb, zb); return; }
      const f = ha / (ha - hb), xc = xa + (xb - xa) * f, zc = za + (zb - za) * f;
      if (ha > 0) land.push(xa, ha, za, xc, 0, zc); else land.push(xc, 0, zc, xb, hb, zb);
    };
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const h = hs[j * WX + i], x = x0 + i * G, z = z0 + j * G;
      if (i < nx && j % 2 === 0) seg(x, z, h, x + G, z, hs[j * WX + i + 1]);
      if (j < nz && i % 2 === 0) seg(x, z, h, x, z + G, hs[(j + 1) * WX + i]);
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = hs[j * WX + i], b = hs[j * WX + i + 1], c = hs[(j + 1) * WX + i + 1], d = hs[(j + 1) * WX + i];
      // 海岸線：同一組取樣的等高線（marching squares，畫面上海面高度 0 的位置）
      const pts: number[] = [];
      const edge = (h1: number, h2: number, x1: number, z1: number, x2: number, z2: number) => {
        if ((h1 > 0) === (h2 > 0)) return;
        const f = h1 / (h1 - h2); pts.push(x1 + (x2 - x1) * f, z1 + (z2 - z1) * f);
      };
      const X = x0 + i * G, Z = z0 + j * G;
      edge(a, b, X, Z, X + G, Z); edge(b, c, X + G, Z, X + G, Z + G); edge(c, d, X + G, Z + G, X, Z + G); edge(d, a, X, Z + G, X, Z);
      for (let k = 0; k + 3 < pts.length; k += 4) coast.push(pts[k], 3, pts[k + 1], pts[k + 2], 3, pts[k + 3]);
      // 遮擋用的地表：有任何一角在陸地上的格子（海面下的部分壓在 0）
      if (a > 0 || b > 0 || c > 0 || d > 0) {
        const A = Math.max(0, a), B = Math.max(0, b), Cc = Math.max(0, c), D = Math.max(0, d);
        fill.push(X, A, Z, X, D, Z + G, X + G, B, Z, X + G, B, Z, X, D, Z + G, X + G, Cc, Z + G);
      }
    }
  }
  {
    const gf = new THREE.BufferGeometry(); gf.setAttribute('position', new THREE.Float32BufferAttribute(fill, 3));
    const occ = new THREE.Mesh(gf, new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 8 }));
    occ.renderOrder = -1; grp.add(occ);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(land, 3));
    grp.add(new THREE.LineSegments(g, lineMat('#5fbcff', 0.4)));
    const g2 = new THREE.BufferGeometry(); g2.setAttribute('position', new THREE.Float32BufferAttribute(coast, 3));
    grp.add(new THREE.LineSegments(g2, lineMat('#9fe0ff', 0.85)));
  }
  TERRAIN = grp;
  return grp;
}

interface Row { type: string; ace: boolean; boss?: boolean; ground: boolean; you: number; wing: number; score: number; kills?: { t: number; you: boolean; value: number }[] }
interface LiveRow { el: HTMLElement; you: HTMLElement; wing: HTMLElement; scr: HTMLElement; kills: { t: number; you: boolean; value: number }[]; last: string }

// ------------------------------------------------------------ 航跡彩帶（第 41.11 版）
// 每架飛機一條扁平的彩帶：沿著平滑的航跡，寬度方向是機翼方向，所以翻滾、倒飛時彩帶會跟著扭轉（參考 AC7 的結算重播）。
// 越舊的部分越透明；面對鏡頭的那一面較亮、側面較暗，邊緣再亮一點，看得出扭轉。
const RIB_STEP = 0.125;                    // 彩帶取樣間隔（秒）
const RIB_MAX = Math.ceil(TRAIL / RIB_STEP) + 3;
/**
 * 45.97（使用者指定：評價字母要好好設計，不只是英文字型）：S／A／B／C／D 自己畫的向量字形。
 *   航太標示風格：方正、四角切斜、整體右傾 10°；金屬漸層（中段一道暗帶＝反光的地平線）、深色外框、上緣亮邊（倒角）、
 *   中間一道細刻縫。S 金、A 銀白、B 鋼藍、C／D 灰鐵；失敗是一條灰色短槓
 */
const RANK_PATHS: Record<string, string> = {
  S: 'M14 0H60V14H20L16 18V28L20 32H46L60 46V66L46 80H0V66H40L44 62V50L40 46H14L0 32V14Z',
  A: 'M21 0H39L60 80H44L40.5 64H19.5L16 80H0ZM23 50H37L30 22Z',
  B: 'M0 0H46L58 12V30L52 39L60 47V68L48 80H0ZM16 14V32H38L42 28V18L38 14ZM16 46V66H40L44 62V50L40 46Z',
  C: 'M14 0H60V14H20L16 18V62L20 66H60V80H14L0 66V14Z',
  D: 'M0 0H44L60 16V64L44 80H0ZM16 14V66H38L44 60V20L38 14Z',
  '—': 'M6 33H54V47H6Z',
};
const RANK_METAL: Record<string, [string, string, string, string, string]> = {      // 上、亮、暗帶、下、外框光
  S: ['#fffbe0', '#ffd75a', '#9a6a08', '#ffe58a', '#ffcf40'],
  A: ['#ffffff', '#e4edf5', '#7f90a2', '#f4f8fb', '#dff2ff'],
  B: ['#eef9ff', '#94d4ff', '#2f6f9f', '#c4e9ff', '#7cc8ff'],
  C: ['#e6ecf1', '#a9b6c2', '#55616d', '#c7d0d8', '#a9b8c6'],
  D: ['#d9e0e6', '#97a3ae', '#4c5660', '#b4bec7', '#8d9aa6'],
  '—': ['#7f93a6', '#5d7186', '#3b4b5a', '#6a7f92', '#5d7186'],
};
export function rankGlyph(rank: string): string {
  const d = RANK_PATHS[rank] || RANK_PATHS['—'], [c0, c1, c2, c3] = RANK_METAL[rank] || RANK_METAL['—'];
  return `<svg viewBox="-10 -6 84 92" width="100%" height="100%" style="overflow:visible;display:block" aria-label="RANK ${rank}">
  <defs>
    <linearGradient id="dbRkM" x1="0" y1="0" x2="0.18" y2="1">
      <stop offset="0" stop-color="${c0}"/><stop offset="0.44" stop-color="${c1}"/><stop offset="0.5" stop-color="${c2}"/><stop offset="0.6" stop-color="${c1}"/><stop offset="1" stop-color="${c3}"/>
    </linearGradient>
    <linearGradient id="dbRkH" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.9"/><stop offset="0.25" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <mask id="dbRkCut"><rect x="-20" y="-20" width="120" height="130" fill="#fff"/><rect x="-20" y="38.6" width="120" height="2.2" fill="#000"/></mask>
  </defs>
  <g transform="skewX(-10) translate(7 0)">
    <path d="${d}" fill="#07111b" stroke="#07111b" stroke-width="7" stroke-linejoin="miter" fill-rule="evenodd"/>
    <g${rank === '—' ? '' : ' mask="url(#dbRkCut)"'}>
      <path d="${d}" fill="url(#dbRkM)" fill-rule="evenodd"/>
      <path d="${d}" fill="none" stroke="url(#dbRkH)" stroke-width="2.4" stroke-linejoin="miter" fill-rule="evenodd"/>
      <path d="${d}" fill="none" stroke="#000" stroke-opacity="0.35" stroke-width="1" fill-rule="evenodd"/>
    </g>
  </g>
</svg>`;
}
const ribMat = (rgb: [number, number, number]) => new THREE.ShaderMaterial({
  uniforms: { col: { value: new THREE.Vector3(...rgb) }, camPos: { value: new THREE.Vector3() } },
  vertexShader: `attribute float aA; attribute float aS; varying float vA; varying float vS; varying vec3 vN; varying vec3 vW;
    void main() { vA = aA; vS = aS; vN = normal; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: `uniform vec3 col; uniform vec3 camPos; varying float vA; varying float vS; varying vec3 vN; varying vec3 vW;
    void main() {
      float face = abs(dot(normalize(vN), normalize(camPos - vW)));
      float edge = smoothstep(0.62, 1.0, abs(vS));
      vec3 c = col * (0.42 + 0.5 * face) + col * edge * 0.18;      // 第 41.13 版：兩側的亮線淡一點
      gl_FragColor = vec4(c, min(1.0, vA * (0.9 + 0.1 * edge)));
    }`,
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
});
class Ribbon {
  mesh: THREE.Mesh;
  private pos = new Float32Array(RIB_MAX * 2 * 3);
  private nor = new Float32Array(RIB_MAX * 2 * 3);
  private al = new Float32Array(RIB_MAX * 2);
  constructor(rgb: [number, number, number]) {
    const g = new THREE.BufferGeometry();
    const sd = new Float32Array(RIB_MAX * 2); for (let i = 0; i < RIB_MAX; i++) { sd[i * 2] = -1; sd[i * 2 + 1] = 1; }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aA', new THREE.BufferAttribute(this.al, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aS', new THREE.BufferAttribute(sd, 1));
    const idx: number[] = [];
    for (let i = 0; i < RIB_MAX - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, ribMat(rgb));
    this.mesh.renderOrder = 10;      // 第 41.16 版：彩帶一律畫在地形格線之後（半透明物件依距離排序時，格線有時排在後面、蓋過彩帶）
    this.mesh.frustumCulled = false;
  }
  /** 依時間 t0～t1 重建彩帶；halfW = 半寬（公尺）；fade = 整條的透明度倍率 */
  build(u: RecUnit, t0: number, t1: number, halfW: number, fade: number, camPos: THREE.Vector3) {
    let n = 0;
    // 第 43.98 版（使用者回報：彩帶抖動、閃動）：取樣時間固定在 RIB_STEP 的整數倍上（頭尾兩端另外補一點），
    //   不再從會一直滑動的 t0 起算——原本每一格取樣點都沿著航跡滑動，急轉、翻滾處的形狀每一幀都不一樣；
    //   方向改用 Recorder.frame（向量插值），翻筋斗經過垂直時不會亂翻
    const ts: number[] = [t0];
    for (let g = Math.floor(t0 / RIB_STEP) + 1; g * RIB_STEP < t1 && ts.length < RIB_MAX - 1; g++) ts.push(g * RIB_STEP);
    ts.push(t1);
    for (const t of ts) {
      const p = Recorder.sample(u, t), fr = Recorder.frame(u, t); if (!p || !fr) continue;
      const [wx, wy, wz] = fr.w, [nx, ny, nz] = fr.n;
      const o = n * 6;
      this.pos[o] = p.x - wx * halfW; this.pos[o + 1] = p.y - wy * halfW; this.pos[o + 2] = p.z - wz * halfW;
      this.pos[o + 3] = p.x + wx * halfW; this.pos[o + 4] = p.y + wy * halfW; this.pos[o + 5] = p.z + wz * halfW;
      this.nor[o] = this.nor[o + 3] = nx; this.nor[o + 1] = this.nor[o + 4] = ny; this.nor[o + 2] = this.nor[o + 5] = nz;
      const a = fade * Math.pow(Math.max(0, 1 - (t1 - t) / TRAIL), 0.8) * 0.8;      // 第 41.12 版：較不透明、淡得較慢；第 41.13 版：再透明 20%
      this.al[n * 2] = this.al[n * 2 + 1] = a;
      n++;
    }
    const g = this.mesh.geometry;
    g.setDrawRange(0, Math.max(0, n - 1) * 6);
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.normal as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.aA as THREE.BufferAttribute).needsUpdate = true;
    ((this.mesh.material as THREE.ShaderMaterial).uniforms.camPos.value as THREE.Vector3).copy(camPos);
    this.mesh.visible = n > 1;
  }
  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
const hexRGB = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];

/** 第 44.84 版：光暈用的半透明同色（HUD 的描邊光暈） */
function haloCol(col: string, a: number) { const [r, g, b] = hexRGB(col); return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`; }
export class Debrief {
  root: HTMLDivElement;
  private gl: HTMLCanvasElement;
  private cv: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(CAM_FOV, 1.6, 50, 400000);
  private rec: Recorder;
  private T = 0;
  private speed = 6;
  private playing = true;
  /** 鏡頭看的位置（地面上的點）與範圍（公尺） */
  private view = { x: 0, y: 0, z: 0, span: 30000 };
  private auto = true;
  /** 不是自動框取時：true = 全圖（自動縮到整場戰鬥的範圍），false = 手動（拖曳、滾輪之後） */
  private full = false;
  private dpr = 1;
  private units: RecUnit[];
  private slider: HTMLInputElement;
  private sliding = false;
  private timeLbl: HTMLSpanElement;
  private playBtn: HTMLButtonElement;
  private speedBtns: HTMLButtonElement[] = [];
  private counters: { el: HTMLElement; to: number; fmt: (v: number) => string; delay: number }[] = [];
  private reveals: { el: HTMLElement; delay: number }[] = [];
  private liveRows: LiveRow[] = [];
  private liveTot: { you: HTMLElement; wing: HTMLElement; scr: HTMLElement; last: string } | null = null;
  private liveTile: { val: HTMLElement; sub: HTMLElement; last: string } | null = null;
  private liveEmpty: HTMLElement | null = null;
  /** 45.97：擊墜記錄與摘要的數字照重播時間 T 重算（只在數字變了才動 DOM；增加時閃一下） */
  private updateLive(T: number) {
    const fmt = (v: number) => Math.round(v).toLocaleString('en-US'), x = (n: number) => (n ? '×' + n : '—');
    const flash = (e: HTMLElement) => { e.classList.remove('db-flash'); void e.offsetWidth; e.classList.add('db-flash'); };
    let ay = 0, aw = 0, as = 0, any = false;
    for (const r of this.liveRows) {
      let y = 0, w = 0, sc = 0; for (const k of r.kills) if (k.t <= T) { if (k.you) { y++; sc += k.value; } else w++; }
      ay += y; aw += w; as += sc;
      const on = y + w > 0; any ||= on;
      const key = y + '|' + w + '|' + sc;
      if (key === r.last) continue;
      const grew = r.last !== '' && (() => { const [py, pw] = r.last.split('|').map(Number); return y + w > py + pw; })();
      r.last = key; r.el.style.display = on ? '' : 'none';
      r.you.textContent = x(y); r.wing.textContent = x(w); r.scr.textContent = fmt(sc);
      if (grew || (on && key !== '0|0|0' && !grew && r.el.dataset.seen !== '1')) flash(r.el);
      r.el.dataset.seen = on ? '1' : '0';
    }
    if (this.liveEmpty) this.liveEmpty.style.display = any ? 'none' : '';
    const t = this.liveTot, k2 = ay + '|' + aw + '|' + as;
    if (t && t.last !== k2) { const grew = t.last !== '' && Number(t.last.split('|')[2]) < as; t.last = k2; t.you.textContent = x(ay); t.wing.textContent = x(aw); t.scr.textContent = fmt(as); if (grew) flash(t.scr); }
    const lt = this.liveTile, k3 = ay + '|' + aw;
    if (lt && lt.last !== k3) { const grew = lt.last !== '' && k3 !== lt.last && ay + aw > lt.last.split('|').map(Number).reduce((a, b) => a + b, 0); lt.last = k3; lt.val.textContent = '×' + ay; lt.sub.textContent = 'WING ×' + aw; if (grew) flash(lt.val); }
  }
  private age = 0;
  private onKey: (e: KeyboardEvent) => void;
  private _v = new THREE.Vector3();
  private ribbons = new Map<number, Ribbon>();
  private compact = true;

  constructor(private sim: Sim, missionName: string, nav: HTMLElement) {
    this.rec = sim.rec;
    this.units = [...this.rec.units.values()];
    const D = Math.max(1, this.rec.duration);
    const win = sim.result === 'victory';

    // 45.97（使用者：美化戰果報告畫面與 UI）：作戰簡報室風格——深藍底＋細格線與掃描線、四角括號的面板、等寬數字、語意色（綠＝達成、紅＝失敗／危險、黃＝注意）
    this.root = el('div', 'position:fixed;inset:0;z-index:5;display:grid;grid-template-columns:minmax(0,1fr) 430px;grid-template-rows:auto minmax(0,1fr) auto;gap:0;color:#dfe9f2;font-family:' + FONT + ';font-variant-numeric:tabular-nums;animation:dbIn 0.8s ease-out;'
      + 'background:repeating-linear-gradient(0deg,rgba(95,188,255,0.028) 0 1px,transparent 1px 48px),repeating-linear-gradient(90deg,rgba(95,188,255,0.028) 0 1px,transparent 1px 48px),radial-gradient(ellipse at 38% 42%,#0d1d2e 0%,#07101a 55%,#03070c 100%)');
    this.root.className = 'db-root';
    const st = el('style'); st.textContent = `@keyframes dbIn{from{opacity:0}to{opacity:1}}
@keyframes dbStamp{0%{opacity:0;transform:scale(1.35) rotate(-2deg)}60%{opacity:1;transform:scale(0.97) rotate(-2deg)}100%{opacity:1;transform:scale(1) rotate(-2deg)}}
@keyframes dbSweep{from{transform:translateX(-100%)}to{transform:translateX(100%)}}
@keyframes dbRing{0%{opacity:0;transform:rotate(45deg) scale(1.7)}100%{opacity:1;transform:rotate(45deg) scale(1)}}
.db-root::after{content:'';position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(0deg,rgba(255,255,255,0.018) 0 1px,transparent 1px 3px);mix-blend-mode:screen}
.db-b{position:relative;background:linear-gradient(#0f2131,#0a1724);border:1px solid #2a4560;color:#bfe8ff;font:600 14px ${FONT};padding:6px 12px;cursor:pointer;min-width:44px;min-height:34px;white-space:nowrap;letter-spacing:0.06em;transition:background .15s,border-color .15s,color .15s,box-shadow .15s}
.db-b:hover{border-color:#5fbcff;color:#fff}
.db-b:focus-visible{outline:2px solid #9fdcff;outline-offset:2px}
.db-b.on{background:linear-gradient(#1f4c72,#163a58);border-color:#7ccbff;color:#fff;box-shadow:0 0 10px rgba(95,188,255,0.35) inset}
.db-card{position:relative;background:linear-gradient(180deg,rgba(14,30,46,0.72),rgba(8,18,28,0.72));border:1px solid rgba(95,188,255,0.18);padding:10px 12px 9px;clip-path:polygon(0 0,calc(100% - 12px) 0,100% 12px,100% 100%,12px 100%,0 calc(100% - 12px))}
.db-card::before{content:'';position:absolute;left:0;top:0;width:3px;height:22px;background:#5fbcff;opacity:0.85}
.db-sec{display:flex;align-items:baseline;gap:8px;font-size:11px;letter-spacing:0.28em;color:#6f8ea8;margin:0 0 6px}
.db-sec i{font-style:normal;color:#5fbcff;letter-spacing:0.1em}
.db-sec em{font-style:normal;margin-left:auto;color:#3f5b74;letter-spacing:0.12em}
.db-row{display:flex;justify-content:space-between;align-items:baseline;padding:4px 0 2px}
.db-row span{color:#8fa9c2;font-size:13px;letter-spacing:0.08em}
.db-row b{font-size:19px;color:#f2fbff;font-weight:600}
.db-bar{height:4px;background:rgba(95,188,255,0.1);margin:0 0 6px;overflow:hidden}
.db-bar>div{height:100%;width:0;transition:width 0.9s cubic-bezier(.2,.8,.2,1)}
.db-k{display:grid;grid-template-columns:minmax(0,1fr) 46px 46px 76px;gap:4px;align-items:baseline;padding:4px 0;border-bottom:1px solid rgba(95,188,255,0.08);font-size:15px;transition:opacity .3s}
.db-k>*:not(:first-child){text-align:right}
.db-h{color:#6f8ea8;font-size:11px;letter-spacing:0.18em;border-bottom:1px solid rgba(95,188,255,0.3)}
.db-chip{display:inline-block;font-size:10px;letter-spacing:0.14em;padding:1px 5px;margin-left:6px;border:1px solid currentColor;vertical-align:2px}
.db-root input[type=range]{-webkit-appearance:none;appearance:none;background:transparent;height:28px}
.db-root input[type=range]::-webkit-slider-runnable-track{height:4px;background:linear-gradient(90deg,rgba(95,188,255,0.55),rgba(95,188,255,0.18))}
.db-root input[type=range]::-moz-range-track{height:4px;background:rgba(95,188,255,0.3)}
.db-root input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:20px;margin-top:-8px;background:#dff4ff;border:1px solid #5fbcff;box-shadow:0 0 8px rgba(95,188,255,0.8)}
.db-root input[type=range]::-moz-range-thumb{width:12px;height:20px;border-radius:0;background:#dff4ff;border:1px solid #5fbcff}
.db-nav .btn{clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,10px 100%,0 calc(100% - 10px))}
.db-side{scrollbar-width:thin;scrollbar-color:rgba(95,188,255,0.35) transparent}
.db-side::-webkit-scrollbar{width:6px}.db-side::-webkit-scrollbar-thumb{background:rgba(95,188,255,0.35)}.db-side::-webkit-scrollbar-track{background:transparent}
.db-flash{animation:dbFlash 0.7s ease-out}
@keyframes dbFlash{0%{background:rgba(255,216,102,0.35);text-shadow:0 0 10px #ffd866}100%{background:transparent;text-shadow:none}}
.db-corner{position:absolute;width:18px;height:18px;border-color:rgba(127,205,255,0.7);border-style:solid;pointer-events:none}`;
    this.root.append(st);

    // ---- 標題列 ----
    const short = innerHeight < 560;
    const head = el('div', 'grid-column:1 / 3;position:relative;display:flex;align-items:flex-end;gap:26px;padding:' + (short ? '8px 16px 7px' : '16px 28px 12px') + ';border-bottom:1px solid rgba(95,188,255,0.28);background:linear-gradient(180deg,rgba(10,24,38,0.9),rgba(6,14,22,0.4))');      // 第 45.92 版：矮螢幕（手機橫向）標題列縮小
    // 底邊的刻度尺（裝飾，很淡）
    head.append(el('div', 'position:absolute;left:0;right:0;bottom:-1px;height:5px;pointer-events:none;background:repeating-linear-gradient(90deg,rgba(95,188,255,0.35) 0 1px,transparent 1px 12px);opacity:0.5'));
    const hl = el('div', 'min-width:0');
    const tag = el('div', 'display:flex;align-items:center;gap:10px;font-size:12px;letter-spacing:0.35em;color:#6f8ea8;white-space:nowrap');
    tag.append(el('span', 'flex:none;display:inline-block;width:22px;height:2px;background:#5fbcff'), el('span', '', 'DEBRIEFING ／ 戰果報告'));
    if (!short) tag.append(el('span', 'font-size:10px;letter-spacing:0.22em;color:#c9a14a;border:1px solid rgba(201,161,74,0.55);padding:1px 6px', 'RESTRICTED ・ 作戰記錄'));
    hl.append(tag);
    hl.append(el('div', `font-size:${short ? 22 : 30}px;letter-spacing:0.12em;color:#f2fbff;line-height:1.15;margin-top:${short ? 2 : 5}px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`, missionName));
    head.append(hl);
    // 任務結果的印章（達成：綠；失敗：紅），進場時「蓋」上去
    const rc = win ? '125,255,176' : '255,90,106';
    const stamp = el('div', `margin-left:auto;flex:none;position:relative;padding:${short ? '3px 12px' : '6px 18px 5px'};border:2px solid rgba(${rc},0.9);outline:1px solid rgba(${rc},0.35);outline-offset:3px;color:rgb(${rc});text-align:center;transform:rotate(-2deg);animation:dbStamp 0.55s 0.25s both cubic-bezier(.2,.9,.3,1.2);background:repeating-linear-gradient(-45deg,rgba(${rc},0.07) 0 8px,transparent 8px 16px);overflow:hidden`);
    stamp.append(el('div', 'font-size:10px;letter-spacing:0.5em;opacity:0.75', 'STATUS'));
    stamp.append(el('div', `font-size:${short ? 18 : 24}px;letter-spacing:0.26em;line-height:1.1;text-shadow:0 0 12px rgba(${rc},0.6);white-space:nowrap`, win ? 'MISSION ACCOMPLISHED' : 'MISSION FAILED'));
    stamp.append(el('div', `position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(${rc},0.22),transparent);animation:dbSweep 1.1s 0.8s both ease-out;pointer-events:none`));
    head.append(stamp);
    this.root.append(head);

    // ---- 3D 重播：WebGL 畫地形線框，上面疊一張 2D 畫布畫箭頭、航跡、高度線與文字 ----
    const mapBox = el('div', 'grid-column:1;grid-row:2;position:relative;min-height:0;min-width:0;border-right:1px solid rgba(95,188,255,0.22);overflow:hidden');
    this.gl = el('canvas', 'position:absolute;inset:0;width:100%;height:100%;display:block');
    this.cv = el('canvas', 'position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab');
    mapBox.append(this.gl, this.cv);
    // 45.97：重播畫面的框：四角括號、方位（鏡頭從西南往東北看：北方在畫面左上 45°）
    for (const [pos, bw] of [['left:10px;top:10px', '2px 0 0 2px'], ['right:10px;top:10px', '2px 2px 0 0'], ['left:10px;bottom:10px', '0 0 2px 2px'], ['right:10px;bottom:10px', '0 2px 2px 0']] as const) { const c = el('span', pos + ';border-width:' + bw); c.className = 'db-corner'; mapBox.append(c); }
    const comp = el('div', 'position:absolute;left:30px;top:76px;width:46px;height:46px;border:1px solid rgba(95,188,255,0.35);border-radius:50%;pointer-events:none;opacity:0.85');
    comp.append(el('div', 'position:absolute;left:50%;top:50%;width:2px;height:18px;margin:-18px 0 0 -1px;background:linear-gradient(#ff7a88,#ff7a88 60%,transparent);transform-origin:50% 100%;transform:rotate(-45deg)'));
    comp.append(el('div', 'position:absolute;left:50%;top:50%;width:14px;margin:-26px 0 0 -7px;text-align:center;font-size:10px;color:#ff9aa6;transform-origin:50% 26px;transform:rotate(-45deg)', 'N'));
    mapBox.append(comp);
    this.root.append(mapBox);
    this.ctx = this.cv.getContext('2d')!;
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.gl, antialias: true, alpha: true, powerPreference: 'high-performance' });
      this.renderer.setClearColor(0x000000, 0);
    } catch { this.renderer = null; }      // 建不起 WebGL：只畫 2D 疊層（沒有地形線框）
    this.scene.add(terrainWire());
    this.scene.fog = new THREE.Fog(0x050a10, 20000, 90000);

    // ---- 右側：成績 ----
    const side = el('div', 'grid-column:2;grid-row:2 / 4;min-height:0;padding:14px 22px;overflow:auto;display:flex;flex-direction:column;gap:10px;background:linear-gradient(90deg,rgba(4,10,16,0.55),rgba(6,14,22,0.2))');
    side.className = 'db-side';
    this.root.append(side);
    // 第 41.28 版：成績面板預設縮到最小（只留評價、分數、時間與按鈕），畫面讓給重播的飛行軌跡；按「詳細」展開擊墜記錄、命中率、僚機
    const tog = el('button', 'align-self:flex-start', '詳細 ▸') as HTMLButtonElement; tog.className = 'db-b';
    side.append(tog);
    this.buildResults(side, win);
    const navBox = el('div', 'margin-top:auto;padding-top:8px'); navBox.className = 'db-nav';
    navBox.append(nav);
    side.append(navBox);
    const setCompact = (on: boolean) => {
      this.root.style.gridTemplateColumns = on ? 'minmax(0,1fr) 300px' : 'minmax(0,1fr) 430px';
      side.style.padding = on ? '12px 16px' : '14px 22px';
      side.querySelectorAll<HTMLElement>('.db-detail').forEach((e) => { e.style.display = on ? 'none' : ''; });
      side.querySelectorAll<HTMLElement>('.db-compact').forEach((e) => { e.style.display = on ? '' : 'none'; });
      // 第 45.92 版（手機橫向實測：畫面 412 px 高，「主選單」鈕超出畫面底部）：矮螢幕時收起來也用兩欄（再戰一整列，下面兩顆並排）
      const two = !on || innerHeight < 560;
      nav.style.cssText = two ? 'display:grid;grid-template-columns:1fr 1fr;gap:6px' : 'display:grid;grid-template-columns:1fr;gap:6px';
      const first = nav.firstElementChild as HTMLElement | null; if (first) first.style.gridColumn = two ? '1 / 3' : '';
      tog.textContent = on ? '詳細 ▸' : '◂ 收起';
      this.compact = on;
    };
    tog.onclick = () => setCompact(!this.compact);
    setCompact(true);

    // ---- 播放控制 ----
    const bar = el('div', 'grid-column:1;grid-row:3;min-width:0;display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:10px 18px 12px;border-right:1px solid rgba(95,188,255,0.22);border-top:1px solid rgba(95,188,255,0.22);background:linear-gradient(0deg,rgba(6,14,22,0.92),rgba(8,18,28,0.6))');
    this.playBtn = el('button', '', '❚❚') as HTMLButtonElement; this.playBtn.className = 'db-b';
    this.playBtn.onclick = () => { this.playing = !this.playing; this.syncBtns(); };
    bar.append(this.playBtn);
    for (const sp of SPEEDS) {
      const b = el('button', '', '×' + sp) as HTMLButtonElement; b.className = 'db-b'; b.dataset.sp = String(sp);
      b.onclick = () => { this.speed = sp; this.syncBtns(); };
      this.speedBtns.push(b); bar.append(b);
    }
    const viewBtn = el('button', '', 'VIEW AUTO') as HTMLButtonElement; viewBtn.className = 'db-b on';
    viewBtn.onclick = () => {      // AUTO（框住玩家附近）→ FULL（整場）→ AUTO；手動拖曳或縮放後是 FREE，再按回到 AUTO
      if (this.auto) { this.auto = false; this.full = true; } else { this.auto = true; this.full = false; }
      viewBtn.textContent = this.auto ? 'VIEW AUTO' : 'VIEW FULL'; viewBtn.classList.add('on');
    };
    bar.append(viewBtn);
    const tl = el('div', 'flex:1 1 340px;min-width:0;display:flex;align-items:center;gap:10px;margin-left:8px');      // 45.97：時間軸＋時間一起換行（重播區變窄時原本時間字跑到右欄上、時間軸壓住 VIEW 鈕）
    const track = el('div', 'position:relative;flex:1;height:28px;display:flex;align-items:center;min-width:160px');
    this.slider = el('input', 'width:100%;accent-color:#5fbcff;position:relative;z-index:1') as HTMLInputElement;
    this.slider.type = 'range'; this.slider.min = '0'; this.slider.max = String(D); this.slider.step = '0.1'; this.slider.value = '0';
    this.slider.oninput = () => { this.T = Number(this.slider.value); };
    // 第 41.14 版：原本用「滑桿是否有焦點」判斷使用者正在拖，點一下之後焦點留在滑桿上，時間條就再也不會跟著播放前進。
    //   改成只在按住的期間不更新，放開就把焦點還回去
    this.slider.addEventListener('pointerdown', () => { this.sliding = true; });
    const endSlide = () => { this.sliding = false; this.slider.blur(); };
    this.slider.addEventListener('pointerup', endSlide); this.slider.addEventListener('pointercancel', endSlide); this.slider.addEventListener('change', endSlide);
    for (const k of this.rec.kills) {
      const m = el('div', `position:absolute;top:1px;width:2px;height:8px;left:calc(${(k.t / D) * 100}% - 1px);box-shadow:0 0 4px currentColor;background:${k.byPlayer ? '#f4fff8' : k.victimSide === 'enemy' ? '#ff6a7a' : '#55c8ff'};opacity:0.85`);
      track.append(m);
    }
    track.append(this.slider);
    tl.append(track);
    this.timeLbl = el('span', 'flex:none;min-width:124px;text-align:right;font-size:15px;color:#dff2ff;letter-spacing:0.04em;white-space:nowrap;font-variant-numeric:tabular-nums', '');
    tl.append(this.timeLbl);
    bar.append(tl);
    this.root.append(bar);
    this.syncBtns();

    // 拖曳：平移（鏡頭方向不變）；滾輪：縮放
    const toFree = () => { if (this.auto || this.full) { this.auto = false; this.full = false; viewBtn.textContent = 'VIEW FREE'; viewBtn.classList.remove('on'); } };
    let drag: { x: number; y: number; vx: number; vz: number } | null = null;
    this.cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, vx: this.view.x, vz: this.view.z }; this.cv.setPointerCapture(e.pointerId); this.cv.style.cursor = 'grabbing'; });
    this.cv.addEventListener('pointermove', (e) => {
      if (!drag) return;
      toFree();
      const s = this.view.span / Math.max(1, this.cv.clientWidth);
      // 螢幕右 = 東南（+x,+z）；螢幕上 = 東北（+x,-z），往上拖地面要往下走，所以是往遠處看
      const dx = (e.clientX - drag.x) * s, dy = (e.clientY - drag.y) * s * 1.6;
      this.view.x = drag.vx - (dx - dy) * Math.SQRT1_2; this.view.z = drag.vz - (dx + dy) * Math.SQRT1_2;
    });
    this.cv.addEventListener('pointerup', () => { drag = null; this.cv.style.cursor = 'grab'; });
    this.cv.addEventListener('wheel', (e) => {
      e.preventDefault(); toFree();
      this.view.span = Math.max(3000, Math.min(ARENA_HALF * 3, this.view.span * Math.exp(e.deltaY * 0.0012)));
    }, { passive: false });
    this.onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyP' || e.code === 'KeyK') { this.playBtn.click(); e.preventDefault(); }
      else if (e.code === 'ArrowLeft') { this.T = Math.max(0, this.T - 10); }
      else if (e.code === 'ArrowRight') { this.T = Math.min(D, this.T + 10); }
    };
    window.addEventListener('keydown', this.onKey);
    this.fitAll(false);
  }

  dispose() {
    window.removeEventListener('keydown', this.onKey);
    for (const r of this.ribbons.values()) { this.scene.remove(r.mesh); r.dispose(); }
    this.ribbons.clear();
    if (this.renderer) { this.scene.remove(terrainWire()); this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer = null; }
  }

  private syncBtns() {
    this.playBtn.textContent = this.playing ? '❚❚' : '▶';
    for (const b of this.speedBtns) b.classList.toggle('on', Number(b.dataset.sp) === this.speed);
  }

  // ------------------------------------------------------------ 成績（參考 AC7：依機型列出擊墜數與得分）
  private buildResults(side: HTMLElement, win: boolean) {
    const sim = this.sim, pl = sim.player, st = pl.stats, rec = this.rec;
    const enemyKills = rec.kills.filter((k) => k.victimSide === 'enemy');
    const air = enemyKills.filter((k) => k.byPlayer && !k.ground).length;
    const enemyAir = sim.enemies.length;
    const T = sim.resultTime;
    // 評價（自訂公式，不是原作的計算方式）：玩家擊墜的比例 60%、完成時間 40%（7 分鐘內滿分、15 分鐘以上 0），
    // 受損超過一半扣一級；失敗沒有評價。
    let rank = '—';
    if (win) {
      const share = enemyAir ? air / enemyAir : 1, tf = Math.max(0, Math.min(1, (900 - T) / 480));
      let r = 0.6 * share + 0.4 * tf;
      if (pl.damagePct > 50) r -= 0.15;
      rank = r >= 0.75 ? 'S' : r >= 0.6 ? 'A' : r >= 0.45 ? 'B' : r >= 0.3 ? 'C' : 'D';
    }
    // 評價徽章：菱形外框＋字母；S 金、A 亮白、B 淡藍、C／D 灰；失敗沒有評價
    const rkCol = rank === 'S' ? '#ffd866' : rank === 'A' ? '#f2fbff' : rank === 'B' ? '#9fd8ff' : rank === '—' ? '#5d7186' : '#a9b8c6';
    const top = el('div', 'display:flex;align-items:center;gap:16px'); top.className = 'db-card';
    const rkBox = el('div', 'position:relative;flex:none;width:72px;height:72px;display:grid;place-items:center');
    const ring = el('div', `position:absolute;inset:11px;border:2px solid ${rkCol};box-shadow:0 0 16px ${rkCol}55, inset 0 0 12px ${rkCol}33;transform:rotate(45deg);opacity:0`);
    const rk = el('div', `position:relative;width:46px;height:54px;opacity:0;transition:opacity 0.4s, transform 0.4s;transform:scale(1.6);filter:drop-shadow(0 0 7px ${rkCol}99)`);
    rk.innerHTML = rankGlyph(rank);      // 45.97（使用者指定）：評價字母用自己設計的向量字形（金屬漸層、斜體、倒角、刻縫），不用字型
    rkBox.append(ring, rk);
    const sc = el('div', 'flex:1;min-width:0');
    sc.append(el('div', 'font-size:11px;letter-spacing:0.3em;color:#6f8ea8;white-space:nowrap', 'SCORE  分數'));
    const scoreB = el('div', 'font-size:32px;color:#f2fbff;letter-spacing:0.04em;line-height:1.1;white-space:nowrap', '0');
    sc.append(scoreB);
    // 45.97：時間另起一列（右欄收起時只有 300 px 寬，分數和時間並排會黏在一起）
    const tm = el('div', 'display:flex;justify-content:space-between;align-items:baseline;margin-top:6px;padding-top:5px;border-top:1px solid rgba(95,188,255,0.14)');
    tm.append(el('span', 'font-size:11px;letter-spacing:0.3em;color:#6f8ea8;white-space:nowrap', 'TIME  時間'));
    const timeB = el('span', 'font-size:20px;color:#f2fbff', '00:00');
    tm.append(timeB);
    sc.append(tm);
    const rkCol2 = el('div', 'flex:none;display:flex;flex-direction:column;align-items:center;gap:1px');
    rkCol2.append(rkBox, el('div', 'font-size:10px;letter-spacing:0.3em;color:#6f8ea8;white-space:nowrap;padding-left:0.3em', 'RANK 評價'));
    top.append(rkCol2, sc);
    side.append(top);
    this.counters.push({ el: scoreB, to: sim.score, fmt: (v) => Math.round(v).toLocaleString('en-US'), delay: 0.2 });
    this.counters.push({ el: timeB, to: T, fmt: (v) => mmss(v), delay: 0.3 });

    // 擊墜記錄：依機型（王牌另列）彙整，玩家與僚機各幾架、玩家得到的分數
    const rows = new Map<string, Row>();
    // 第 41.11 版：地面、海上目標不分類型，合成一列 GROUND TARGETS（參考 AC7）
    for (const k of enemyKills) {
      if (k.killerSide !== 'player' && k.killerSide !== 'ally') continue;
      const key = k.ground ? 'G' : 'A:' + k.victimType + (k.boss ? '!' : k.ace ? '*' : '');
      let r = rows.get(key);
      if (!r) { r = { type: k.ground ? 'GROUND TARGETS' : k.victimType, ace: !k.ground && k.ace, boss: !k.ground && !!k.boss, ground: k.ground, you: 0, wing: 0, score: 0, kills: [] }; rows.set(key, r); }
      if (k.killerSide === 'player') { r.you++; r.score += k.value; } else r.wing++;
      r.kills!.push({ t: k.t, you: k.killerSide === 'player', value: k.killerSide === 'player' ? k.value : 0 });
    }
    const list = [...rows.values()].sort((a, b) => (a.ground ? 1 : 0) - (b.ground ? 1 : 0) || (b.boss ? 1 : 0) - (a.boss ? 1 : 0) || (b.ace ? 1 : 0) - (a.ace ? 1 : 0) || b.score - a.score || b.wing - a.wing);
    const tbl = el('div'); tbl.className = 'db-detail db-card';
    { const h0 = el('div'); h0.className = 'db-sec'; h0.innerHTML = '<i>01</i>DESTROYED　擊墜記錄'; tbl.append(h0); }
    const hdr = el('div'); hdr.className = 'db-k db-h';
    hdr.append(el('span', '', 'TYPE 機型'), el('span', '', 'YOU'), el('span', '', 'WING'), el('span', '', 'SCORE'));
    tbl.append(hdr);
    // 45.97（使用者指定）：擊墜記錄跟著重播的時間即時累加——重播到哪一刻，就只算到那一刻為止的擊墜；該機型第一次被擊落時那一列才出現，
    //   數字增加時閃一下。拖時間軸、從頭重播都照當下時間重算（見 tick → updateLive）
    let d = 0.5, tYou = 0, tWing = 0, tScore = 0;
    const empty = el('div', 'color:#6d7f90;font-size:14px;padding:6px 0', list.length ? '— 尚未擊墜 —' : '— 沒有擊墜 —'); tbl.append(empty); this.liveEmpty = empty;
    for (const r of list) {
      const row = el('div'); row.className = 'db-k'; row.style.display = 'none';
      const name = el('span', `color:${r.ace ? colAce(r) : r.ground ? '#c6d3df' : '#f2fbff'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap`, r.type.toUpperCase());
      if (r.boss || r.ace) { const chip = el('span', '', r.boss ? 'BOSS' : 'ACE'); chip.className = 'db-chip'; name.append(chip); }
      const you = el('b', 'font-weight:600;color:#f2fbff', r.you ? '×' + r.you : '—');
      const wing = el('span', 'color:#55c8ff', r.wing ? '×' + r.wing : '—');
      const scr = el('b', 'font-weight:600;color:#f2fbff', '0');
      row.append(name, you, wing, scr); tbl.append(row);
      this.liveRows.push({ el: row, you, wing, scr, kills: r.kills || [], last: '' });
      d += 0.12; tYou += r.you; tWing += r.wing; tScore += r.score;
    }
    const tot = el('div'); tot.className = 'db-k'; tot.style.cssText = 'border-top:1px solid rgba(95,188,255,0.45);border-bottom:none;margin-top:2px;padding-top:5px';
    const tScoreB = el('b', 'font-weight:600;color:#ffd866;font-size:17px', '0');
    const tYouB = el('b', 'font-weight:600', '—'), tWingB = el('span', 'color:#55c8ff', '—');
    tot.append(el('span', 'color:#8fa9c2;font-size:13px;letter-spacing:0.12em', 'TOTAL DESTROYED'), tYouB, tWingB, tScoreB);
    tbl.append(tot);
    this.liveTot = { you: tYouB, wing: tWingB, scr: tScoreB, last: '' };
    void tYou; void tWing; void tScore;
    side.append(tbl);
    const rankAt = d + 0.9;
    setTimeout(() => { rk.style.opacity = '1'; rk.style.transform = 'scale(1)'; ring.style.animation = 'dbRing 0.45s both cubic-bezier(.2,.9,.3,1.2)'; }, rankAt * 1000);

    // 其他：命中率、受損
    const rowsB = el('div'); rowsB.className = 'db-detail db-card';
    { const h0 = el('div'); h0.className = 'db-sec'; h0.innerHTML = '<i>02</i>PERFORMANCE　戰技'; rowsB.append(h0); }
    // 每一列下面一條量表：命中率越高越綠（低於 30% 黃、低於 15% 紅）；受損越高越紅（30% 以上黃、60% 以上紅）
    const row = (label: string, zh: string, to: number, fmt: (v: number) => string, delay: number, col: string) => {
      const r = el('div'); r.className = 'db-row';
      const s = el('span', '', `${label}  ${zh}`), b = el('b', '', fmt(0));
      r.append(s, b); rowsB.append(r);
      const bar = el('div'); bar.className = 'db-bar'; const fill = el('div', `background:${col};box-shadow:0 0 6px ${col}`); bar.append(fill); rowsB.append(bar);
      setTimeout(() => { fill.style.width = Math.max(0, Math.min(100, to)) + '%'; }, delay * 1000);
      this.counters.push({ el: b, to, fmt, delay });
    };
    const hitCol = (p: number) => (p >= 30 ? '#4fe08a' : p >= 15 ? '#ffc94a' : '#ff5a6a'), dmgCol = (p: number) => (p >= 60 ? '#ff5a6a' : p >= 30 ? '#ffc94a' : '#4fe08a');
    const mslP = st.mslFired ? (100 * st.mslHits) / st.mslFired : 0, gunP = st.gunFired ? (100 * st.gunHits) / st.gunFired : 0;
    row('MSL HIT', '飛彈命中', mslP, (v) => `${Math.round(v)}%  (${st.mslHits}/${st.mslFired})`, d + 0.3, hitCol(mslP));
    row('GUN HIT', '機砲命中', gunP, (v) => `${Math.round(v)}%`, d + 0.4, hitCol(gunP));
    row('DAMAGE', '受損', pl.damagePct, (v) => `${Math.round(v)}%`, d + 0.5, dmgCol(pl.damagePct));
    side.append(rowsB);

    // 僚機
    const wm = el('div'); wm.className = 'db-detail db-card';
    { const h0 = el('div'); h0.className = 'db-sec'; h0.innerHTML = '<i>03</i>WINGMEN　僚機'; wm.append(h0); }
    if (!sim.wingmen.length) wm.append(el('div', 'color:#6d7f90;font-size:13px;padding:2px 0', '— 單機出擊 —'));
    for (const w of sim.wingmen) {
      const r = el('div', 'display:flex;align-items:center;gap:8px;font-size:14px;padding:3px 0;color:' + (w.alive ? '#bfe8ff' : '#6d7f90'));
      const chip = el('span', `flex:none;font-size:10px;letter-spacing:0.16em;padding:1px 6px;border:1px solid;color:${w.alive ? '#4fe08a' : '#ff5a6a'};background:${w.alive ? 'rgba(79,224,138,0.08)' : 'rgba(255,90,106,0.08)'}`, w.alive ? 'RTB' : 'LOST');
      r.append(chip, el('span', 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', `${w.callsign}${w.pilot ? ' ' + w.pilot : ''}`), el('span', 'flex:none;color:#dff2ff', `${w.stats.kills} KILLS`));
      wm.append(r);
    }
    side.append(wm);
    // 45.97：收起時的戰況摘要（原本收起後右欄分數下面是一大片空白）：擊墜、飛彈命中、受損三格，加上僚機歸還的狀況；展開時改看完整的三張卡
    const sum = el('div'); sum.className = 'db-compact db-card';
    { const h0 = el('div'); h0.className = 'db-sec'; h0.innerHTML = '<i>//</i>SUMMARY　戰況摘要'; sum.append(h0); }
    const tiles = el('div', 'display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px');
    const tile = (lab: string, zh: string, val: string, col: string, sub = '') => {
      const t = el('div', 'padding:6px 6px 5px;background:rgba(95,188,255,0.05);border-top:2px solid ' + col + ';min-width:0');
      t.append(el('div', 'font-size:10px;letter-spacing:0.16em;color:#6f8ea8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis', lab));
      t.append(el('div', 'font-size:9px;letter-spacing:0.2em;color:#4f6a82;white-space:nowrap', zh));
      t.append(el('div', `font-size:20px;color:${col};line-height:1.2;margin-top:3px;white-space:nowrap`, val));
      if (sub) t.append(el('div', 'font-size:10px;color:#6f8ea8;white-space:nowrap', sub));
      tiles.append(t);
    };
    tile('KILLS', '擊墜', '×0', '#f2fbff', 'WING ×0'); { const t = tiles.lastElementChild!; this.liveTile = { val: t.children[2] as HTMLElement, sub: t.children[3] as HTMLElement, last: '' }; }
    tile('MSL HIT', '飛彈命中', Math.round(mslP) + '%', hitCol(mslP), `${st.mslHits}/${st.mslFired}`);
    tile('DAMAGE', '受損', Math.round(pl.damagePct) + '%', dmgCol(pl.damagePct));
    sum.append(tiles);
    if (sim.wingmen.length) {
      const back = sim.wingmen.filter((w) => w.alive).length, lost = sim.wingmen.length - back;
      const wh = el('div', 'display:flex;align-items:baseline;margin-top:9px;font-size:12px;color:#8fa9c2;letter-spacing:0.08em');
      wh.append(el('span', 'color:#6f8ea8;letter-spacing:0.2em;font-size:10px', 'WINGMEN　僚機'), el('span', 'margin-left:auto;white-space:nowrap', `${back} RTB${lost ? ' ／ ' + lost + ' LOST' : ''}`));
      const wl = el('div', 'display:flex;gap:5px;margin-top:4px;flex-wrap:wrap');
      for (const w of sim.wingmen) wl.append(el('span', `font-size:10px;letter-spacing:0.1em;padding:1px 5px;border:1px solid;white-space:nowrap;color:${w.alive ? '#4fe08a' : '#ff5a6a'};background:${w.alive ? 'rgba(79,224,138,0.06)' : 'rgba(255,90,106,0.08)'}`, w.callsign.toUpperCase()));
      sum.append(wh, wl);
    }
    top.after(sum);
  }

  // ------------------------------------------------------------ 畫面
  private resize() {
    const r = this.cv.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * this.dpr)), h = Math.max(1, Math.round(r.height * this.dpr));
    if (this.cv.width !== w || this.cv.height !== h) {
      this.cv.width = w; this.cv.height = h;
      if (this.renderer) { this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false); }
    }
    this.cam.aspect = w / h;
  }
  /** 整場戰鬥的範圍 */
  private fitAll(smooth: boolean) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, ys = 0, yn = 0;
    for (const u of this.units) if (u.kind === 'air') for (let i = 0; i < u.t.length; i += 4) {
      x0 = Math.min(x0, u.x[i]); x1 = Math.max(x1, u.x[i]); z0 = Math.min(z0, u.z[i]); z1 = Math.max(z1, u.z[i]); ys += u.y[i]; yn++;
    }
    if (!isFinite(x0)) { x0 = -ARENA_HALF; x1 = ARENA_HALF; z0 = -ARENA_HALF; z1 = ARENA_HALF; }
    this.aim((x0 + x1) / 2, yn ? (ys / yn) * 0.7 : 0, (z0 + z1) / 2, Math.max(x1 - x0, z1 - z0) * 1.05 + 4000, smooth ? 0.08 : 1);
  }
  private aim(x: number, y: number, z: number, span: number, f: number) {
    const v = this.view;
    v.x += (x - v.x) * f; v.y += (y - v.y) * f; v.z += (z - v.z) * f; v.span += (span - v.span) * f;
  }
  private placeCamera() {
    const v = this.view, cam = this.cam;
    const dist = (v.span * 0.62 * 0.65 * 0.65 * 0.8 * 0.75) / Math.tan((CAM_FOV * Math.PI) / 360);      // 第 41.13 版：再近 20%；第 41.16 版：再近 25%      // 第 41.10 版：再靠近 35%；第 41.12 版：再靠近 35%
    cam.position.set(v.x, v.y, v.z).addScaledVector(CAM_DIR, -dist);
    cam.up.set(0, 1, 0); cam.lookAt(v.x, v.y, v.z);
    cam.near = Math.max(30, dist * 0.02); cam.far = dist * 6 + 120000;
    cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    const fog = this.scene.fog as THREE.Fog; fog.near = dist * 0.9; fog.far = dist * 3.2;
  }

  tick(dt: number) {
    if (!this.cv.isConnected) return;
    this.resize();
    const D = Math.max(1, this.rec.duration);
    this.age += dt;
    // 先讓成績跳出來（約 1.2 秒）再開始播放；播完自動從頭再播
    if (this.playing && this.age > 1.2) { this.T += dt * this.speed; if (this.T >= D) this.T = 0; }
    if (!this.sliding) this.slider.value = String(this.T);
    this.timeLbl.textContent = `T+${mmss(this.T)} / ${mmss(D)}`;
    for (const c of this.counters) {
      const p = Math.max(0, Math.min(1, (this.age - c.delay) / 0.9));
      c.el.textContent = c.fmt(c.to * (1 - Math.pow(1 - p, 3)));
    }
    for (const r of this.reveals) if (this.age >= r.delay) r.el.style.opacity = '1';
    this.updateLive(this.T);
    // 鏡頭：自動框住玩家附近 25 公里內正在飛的飛機（方向固定，只平移與縮放）
    const tAuto = performance.now();
    if (this.auto) {
      const pts: { x: number; y: number; z: number }[] = [];
      let nukeInView = false;
      const pu = this.units.find((u) => u.side === 'player');
      const pp = pu ? Recorder.sample(pu, Math.min(this.T, pu.end)) : null;
      for (const u of this.units) {
        if (u.kind !== 'air') continue;
        const p = Recorder.sample(u, this.T); if (!p) continue;
        if (pp && (p.x - pp.x) ** 2 + (p.z - pp.z) ** 2 > 25000 ** 2) continue;
        pts.push(p);
      }
      // 第 42 版：正在長的蕈狀雲（玩家 25 公里內）也框進畫面：爆心與雲頂
      for (const nk of this.rec.nukes || []) {
        const e = this.T - nk.t; if (e < 0 || e > 20) continue;      // 只在成長的前 20 秒框進去（之後鏡頭回到飛機身上）
        if (pp && (nk.x - pp.x) ** 2 + (nk.z - pp.z) ** 2 > 40000 ** 2) continue;      // 核彈射程 30 公里：比一般的 25 公里放寬，鏡頭也拉得更遠（見下方 span）
        const o = mushroomOutline(nk.y, e); if (!o) continue;
        nukeInView = true;
        pts.push({ x: nk.x, y: nk.y, z: nk.z }, { x: nk.x, y: o.capTop, z: nk.z });
        if (nk.waveR && e < Math.pow(nk.waveR / 2400, 1 / 0.72) + 12) { const R = Math.min(nk.waveR, nukeShockR(e)); pts.push({ x: nk.x + R, y: nk.y, z: nk.z }, { x: nk.x - R, y: nk.y, z: nk.z }, { x: nk.x, y: nk.y, z: nk.z + R }, { x: nk.x, y: nk.y, z: nk.z - R }); }
      }
      if (pp) pts.push(pp);
      if (pts.length) {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
        // 第 41.11 版：鏡頭的高度也跟著飛機（原本只取平均高度的一半，玩家爬高就跑出畫面上方）；
        // 中心取這群飛機的高度範圍中間、再偏向玩家，範圍也把高低差算進去
        // 第 41.28 版：鏡頭以主角為中心，隊友／敵機只能把中心「稍微」拉過去（最多 25%），
        // 而且拉完之後主角一定要留在畫面中央的 60% 範圍內（不會被隊友拉到畫面外）
        const yc = (y0 + y1) / 2;
        let cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, cy = pp ? yc * 0.3 + pp.y * 0.7 : yc;
        if (pp) { cx = pp.x + (cx - pp.x) * 0.25; cz = pp.z + (cz - pp.z) * 0.25; }
        // 範圍：以主角到最遠那架的距離為準（再多留邊），至少 9 公里，最多 40 公里
        let rr = 0;
        for (const p of pts) rr = Math.max(rr, Math.hypot(p.x - cx, p.z - cz), Math.abs(p.y - cy) * 1.1);
        const span = Math.min(nukeInView ? 90000 : 40000, Math.max(9000, rr * 2.2 + 4000));
        this.aim(cx, cy, cz, span, Math.min(1, dt * 1.6));
        if (pp) {
          // 平滑跟隨可能落後：在畫面上量主角的位置，離中心超過 55% 時，直接把鏡頭中心往主角推回來
          const v = this.view;
          this.placeCamera();
          const q = this._v.set(pp.x, pp.y, pp.z).project(this.cam);
          const m = Math.max(Math.abs(q.x), Math.abs(q.y));
          if (q.z < 1 && m > 0.55) { const k = 1 - 0.55 / m; v.x += (pp.x - v.x) * k; v.y += (pp.y - v.y) * k; v.z += (pp.z - v.z) * k; }
        }
      } else this.fitAll(true);
    } else if (this.full) this.fitAll(true);
    STALL.seg('rp.camera', performance.now() - tAuto);
    this.placeCamera();
    STALL.time('rp.ribbons', () => this.updateRibbons());      // 第 44.83 版：重播各段計時（卡頓記錄用）
    if (this.renderer) STALL.time('rp.render', () => this.renderer!.render(this.scene, this.cam));
    STALL.time('rp.draw', () => this.draw());
  }

  /** 每架飛機的航跡彩帶（3D，在 WebGL 畫布上） */
  private updateRibbons() {
    if (!this.renderer) return;
    // 第 41.13 版：彩帶的寬度和箭頭三角形一樣（箭頭半寬 0.8 × 大小，依每架飛機離鏡頭的距離換算成公尺）
    const T = this.T, fpx = (this.cv.height / 2) / Math.tan((CAM_FOV * Math.PI) / 360);
    for (const u of this.units) {
      if (u.kind !== 'air') continue;
      let rb = this.ribbons.get(u.id);
      const fadeDead = u.killed && T > u.end ? Math.max(0, 1 - (T - u.end) / 6) : 1;
      const on = !!u.t.length && T >= u.t[0] && fadeDead > 0;
      if (!on) { if (rb) rb.mesh.visible = false; continue; }
      if (!rb) { STALL.tag('newRibbon'); rb = new Ribbon(hexRGB(u.ace ? colAce(u) : COL[u.side])); this.ribbons.set(u.id, rb); this.scene.add(rb.mesh); }
      const tEnd = Math.min(T, u.end), t0 = Math.max(Recorder.segStart(u, tEnd), tEnd - TRAIL);      // 第 44.47 版：被搬移過的，彩帶從新位置重新開始
      const cur = Recorder.sample(u, tEnd);
      const dist = cur ? this.cam.position.distanceTo(this._v.set(cur.x, cur.y, cur.z)) : this.view.span;
      const halfW = u.span ? u.span / 2 : (0.8 * (u.ace ? 9.5 : 7.5) * this.dpr) * dist / fpx;      // 第 44.02 版（使用者指定）：ANZU 一律照實際翼展（不管多遠，和場景同比例縮放）
      // 第 43.46 版（使用者指定）：彩帶從箭頭尾端再往後 20% 箭頭長度才開始畫（箭頭長 2.1 × 大小，尾端在中心後 0.85 × 大小）。
      //   箭頭是平面畫在畫面上的，所以用畫面上的距離：沿著航跡往回找到投影離箭頭中心 (0.85 + 0.2 × 2.1) × 大小 的那一點
      let tCut = tEnd;
      const q0 = cur ? this.proj(cur.x, cur.y, cur.z) : null;
      if (q0) {
        const szPx = u.span ? ((u.len || 310) / 2.1) * fpx / Math.max(1, dist) : (u.ace ? 9.5 : 7.5) * this.dpr;      // 前後方向的大小（彩帶從機尾往前 25% 開始，接在機尾裡面）      // 第 44.00 版：ANZU 的箭頭照實際大小，彩帶的起點跟著
        const need = (0.85 - 0.25 * 2.1 + (u.span ? 0.3 * 2.1 : 0)) * szPx;      // 第 44.47 版（使用者指定）：ANZU 的彩帶再往後移 30% 箭頭長度      // 第 43.97 版（使用者指定）：再往前 15% → 從尾端往前 25%      // 第 43.95 版（使用者指定）：再往前 20% 箭頭長度 → 從尾端往前 10%（伸進箭頭底下）
        for (let dt = 0.02; dt <= 4 && tEnd - dt > t0; dt += 0.02) {
          const sp = Recorder.sample(u, tEnd - dt); if (!sp) break;
          const q = this.proj(sp.x, sp.y, sp.z); if (!q) break;
          tCut = tEnd - dt;
          if (Math.hypot(q[0] - q0[0], q[1] - q0[1]) >= need) break;
        }
      }
      rb.build(u, t0, tCut, halfW, fadeDead, this.cam.position);
    }
  }

  /** 世界座標 → 2D 畫布座標；在鏡頭後面回傳 null */
  private proj(x: number, y: number, z: number): [number, number] | null {
    const v = this._v.set(x, y, z).project(this.cam);
    if (v.z > 1 || v.z < -1) return null;
    return [(v.x * 0.5 + 0.5) * this.cv.width, (-v.y * 0.5 + 0.5) * this.cv.height];
  }

  private draw() {
    const c = this.ctx, W = this.cv.width, H = this.cv.height, k = this.dpr, T = this.T;
    c.clearRect(0, 0, W, H);
    c.lineCap = 'round'; c.lineJoin = 'round';
    // ---- 地面單位與艦艇 ----
    for (const u of this.units) {
      if (u.kind === 'air') continue;
      const p = Recorder.sample(u, Math.min(T, u.end === Infinity ? T : u.end)); if (!p) continue;
      const dead = u.killed && T >= u.end, col = COL[u.side];
      const gy = u.kind === 'ship' ? 8 : terrainHeight(p.x, p.z);
      c.globalAlpha = dead ? 0.35 : 0.85; c.strokeStyle = col; c.lineWidth = 1.4 * k;
      if (u.kind === 'ship') {
        // 艦艇（第 41.12 版）：固定大小的「軍旗」造型（尖的船首、燕尾形的船尾，不畫平的船尾線），一看就知道頭尾；
        // 方向取艦艇航向在畫面上的方向。中間一根細線往上拉，頂端標艦名
        const base = this.proj(p.x, gy, p.z), ahead = this.proj(p.x + Math.sin(p.h) * 400, gy, p.z - Math.cos(p.h) * 400);
        if (base && ahead) {
          let dx = ahead[0] - base[0], dy = ahead[1] - base[1]; const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
          // 第 41.13 版：照玩家畫的造型：兩條平行的船舷、尖的船首、船尾開口（不畫船尾那條線）
          // 第 41.20 版：造型放在世界座標的海面上再投影（跟著鏡頭的角度透視、斜看時變扁），大小依目前的視野範圍
          void dx; void dy;
          const Lm = Math.max(260, this.view.span * 0.03), Wm = Lm * 0.57;
          const fx = Math.sin(p.h), fz = -Math.cos(p.h), rx = Math.cos(p.h), rz = Math.sin(p.h);
          const shape = ([[-0.5, 0.5], [0.2, 0.5], [0.5, 0], [0.2, -0.5], [-0.5, -0.5]] as [number, number][])
            .map(([f, s2]) => this.proj(p.x + fx * f * Lm + rx * s2 * Wm, gy, p.z + fz * f * Lm + rz * s2 * Wm))
            .filter((q): q is [number, number] => !!q);
          // 第 44.84 版（使用者指定）：光暈改成遊戲 HUD 的做法——先描一圈粗的半透明同色線，再畫本體（不用 canvas shadowBlur，省效能）
          c.lineJoin = 'round'; c.lineCap = 'round';
          c.beginPath(); shape.forEach((q, i) => (i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])));
          c.save(); c.strokeStyle = haloCol(col, 0.3); c.lineWidth = 6 * k; c.stroke(); c.restore();
          c.lineWidth = 2.2 * k; c.stroke();
          const top = this.proj(p.x, gy + Math.max(500, this.view.span * 0.045), p.z);
          if (top) {
            c.lineWidth = 1 * k; c.beginPath(); c.moveTo(base[0], base[1]); c.lineTo(top[0], top[1]); c.stroke();
            c.font = `${Math.round(12 * k)}px ${FONT}`; c.fillStyle = col; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
            c.save(); c.lineJoin = 'round'; c.strokeStyle = haloCol(col, 0.3); c.lineWidth = 5 * k; c.strokeText(u.label.toUpperCase(), top[0] + 3 * k, top[1]); c.restore();
            c.fillText(u.label.toUpperCase(), top[0] + 3 * k, top[1]);
          }
        }
      } else {
        const q = this.proj(p.x, gy, p.z); if (!q) { c.globalAlpha = 1; continue; }
        const r = 3 * k;
        if (dead) { c.beginPath(); c.moveTo(q[0] - r, q[1] - r); c.lineTo(q[0] + r, q[1] + r); c.moveTo(q[0] + r, q[1] - r); c.lineTo(q[0] - r, q[1] + r); c.stroke(); }
        else if (u.kind === 'sam') { c.beginPath(); c.moveTo(q[0], q[1] - r * 1.3); c.lineTo(q[0] + r, q[1] + r * 0.8); c.lineTo(q[0] - r, q[1] + r * 0.8); c.closePath(); c.stroke(); }
        else c.strokeRect(q[0] - r, q[1] - r, r * 2, r * 2);
      }
      c.globalAlpha = 1;
    }
    // ---- 航跡：有 WebGL 時是 3D 彩帶（updateRibbons）；沒有 WebGL 才用 2D 線條代替 ----
    if (!this.renderer) for (const u of this.units) {
      if (u.kind !== 'air' || !u.t.length || T < u.t[0]) continue;
      const fadeDead = u.killed && T > u.end ? Math.max(0, 1 - (T - u.end) / 6) : 1;
      if (fadeDead <= 0) continue;
      const tEnd = Math.min(T, u.end), t0 = Math.max(tEnd - TRAIL, Recorder.segStart(u, tEnd)), col = u.ace ? colAce(u) : COL[u.side];
      let i = 0; while (i < u.t.length && u.t[i] < t0) i++;
      let last: [number, number] | null = null, lt = 0;
      c.strokeStyle = col; c.lineWidth = (u.side === 'player' ? 2.2 : 1.3) * k;
      for (; i < u.t.length && u.t[i] <= tEnd; i++) {
        const q = this.proj(u.x[i], u.y[i], u.z[i]);
        if (q && last) { c.globalAlpha = 0.8 * fadeDead * Math.max(0, 1 - (tEnd - u.t[i]) / TRAIL); c.beginPath(); c.moveTo(last[0], last[1]); c.lineTo(q[0], q[1]); c.stroke(); }
        last = q; lt = u.t[i];
      }
      const head = Recorder.sample(u, tEnd);
      if (head && last && lt < tEnd) { const q = this.proj(head.x, head.y, head.z); if (q) { c.globalAlpha = 0.8 * fadeDead; c.beginPath(); c.moveTo(last[0], last[1]); c.lineTo(q[0], q[1]); c.stroke(); } }
      c.globalAlpha = 1;
    }
    // ---- 第 44.47 版（使用者指定）：ANZU 的震盪束：發射中畫一條藍白色的粗光束，結束後 2 秒淡出 ----
    for (const bm of this.rec.beams || []) {
      if (!bm.t.length || T < bm.t[0]) continue;
      // 第 44.72 版（使用者指定）：和遊戲一樣——起點跟著 ANZU（每筆記錄都有），停止發射後照遊戲的淡出秒數同時變細、變淡
      const fin = bm.end === Infinity ? bm.t[bm.t.length - 1] : bm.end, fd = (bm as any).fade ?? 8;
      if (T > fin + fd) continue;
      let i = 0; while (i < bm.t.length - 1 && bm.t[i + 1] <= T) i++;
      const al = T <= fin ? 1 : Math.max(0, 1 - (T - fin) / fd);
      const o = [bm.o[i * 3], bm.o[i * 3 + 1], bm.o[i * 3 + 2]], e = [bm.e[i * 3], bm.e[i * 3 + 1], bm.e[i * 3 + 2]];
      const pts: [number, number][] = [];
      for (let s = 0; s <= 60; s++) { const f = s / 60, q = this.proj(o[0] + (e[0] - o[0]) * f, o[1] + (e[1] - o[1]) * f, o[2] + (e[2] - o[2]) * f); if (q) pts.push(q); else if (pts.length) break; }      // 跑到鏡頭後面就停
      if (pts.length < 2) continue;
      c.lineCap = 'round';
      for (const [w, col, a] of [[14, '#5c9cff', 0.25], [6, '#9fd0ff', 0.6], [2, '#ffffff', 0.95]] as const) {
        c.strokeStyle = col; c.lineWidth = Math.max(0.5, w * k * al); c.globalAlpha = a * al;      // 變細＋變淡
        c.beginPath(); c.moveTo(pts[0][0], pts[0][1]); for (const p of pts) c.lineTo(p[0], p[1]); c.stroke();
      }
      c.globalAlpha = 1; c.lineCap = 'butt';
    }
    // ---- 飛彈 ----
    for (const m of this.rec.missiles.values()) {
      if (!m.t.length || T < m.t[0] || T > m.end + 0.3) continue;
      const col = COL[m.side];
      c.strokeStyle = col; c.lineWidth = 1 * k; c.globalAlpha = 0.75;
      c.beginPath(); let st = false, hx = 0, hy = 0;
      for (let i = 0; i < m.t.length && m.t[i] <= T; i++) {
        if (m.t[i] < T - 2.2) continue;
        const q = this.proj(m.x[i], m.y[i], m.z[i]); if (!q) continue;
        if (st) c.lineTo(q[0], q[1]); else { c.moveTo(q[0], q[1]); st = true; }
        hx = q[0]; hy = q[1];
      }
      c.stroke();
      if (st) { c.globalAlpha = 1; c.fillStyle = col; c.fillRect(hx - 1.3 * k, hy - 1.3 * k, 2.6 * k, 2.6 * k); }
      c.globalAlpha = 1;
    }
    // ---- 第 42 版：核爆的蕈狀雲（簡單的線框：雲帽三圈橢圓＋圓頂弧線、煙柱幾圈＋直線；大小和遊戲裡的雲體相同，45 秒後由下往上散掉）----
    for (const nk of this.rec.nukes || []) {
      const e = T - nk.t; if (e < 0) continue;
      // 爆心的閃光（頭 1.5 秒；雲體成形前的 0.3 秒也要有）
      { const q0 = this.proj(nk.x, nk.y, nk.z); if (q0 && e < 1.5) { c.globalAlpha = 1 - e / 1.5; c.fillStyle = '#fff4d0'; c.beginPath(); c.arc(q0[0], q0[1], (6 + 40 * e) * k, 0, Math.PI * 2); c.fill(); c.globalAlpha = 1; } }
      // 帶傷害的衝擊波：球面以和遊戲相同的速度往外擴張（2400·t^0.72 公尺），到最大半徑為止；
      //   擴張中是亮的白圈，到底之後留下一圈虛線的「殺傷範圍」12 秒再淡出——看得出誰在圈裡、是不是被它打下來的
      const tEnd = nk.waveR ? Math.pow(nk.waveR / 2400, 1 / 0.72) : 0;      // 衝擊波擴張到最大半徑的時間（爆炸半徑可以在參數面板調整）
      if (nk.waveR && e < tEnd + 12) {
        const R = Math.min(nk.waveR, nukeShockR(e)), grow = R < nk.waveR - 1, a0 = grow ? 1 : Math.min(1, Math.max(0, (tEnd + 12 - e) / 4)) * 0.8;
        const M = 48, circ = (f: (a: number) => [number, number, number]) => { c.beginPath(); let st = false; for (let i = 0; i <= M; i++) { const a = (i / M) * Math.PI * 2, w = f(a), q = nk.y + w[1] < 0 ? null : this.proj(nk.x + w[0], nk.y + w[1], nk.z + w[2]); if (!q) { st = false; continue; } if (st) c.lineTo(q[0], q[1]); else { c.moveTo(q[0], q[1]); st = true; } } };
        c.strokeStyle = grow ? '#ffffff' : '#ffd9a0'; if (!grow) c.setLineDash([7 * k, 6 * k]);
        c.globalAlpha = a0; c.lineWidth = (grow ? 2.4 : 1.4) * k;
        circ((a) => [Math.cos(a) * R, 0, Math.sin(a) * R]); c.stroke();                      // 爆心高度的水平圈（最大的一圈）
        c.globalAlpha = a0 * 0.55; c.lineWidth = 1.2 * k;
        circ((a) => [Math.cos(a) * R, Math.sin(a) * R, 0]); c.stroke();                      // 兩個直立的大圓：看得出是一顆球
        circ((a) => [0, Math.sin(a) * R, Math.cos(a) * R]); c.stroke();
        if (nk.y < R) { const rg = Math.sqrt(R * R - nk.y * nk.y); c.globalAlpha = a0 * 0.8; circ((a) => [Math.cos(a) * rg, -nk.y, Math.sin(a) * rg]); c.stroke(); }      // 球面和海面相交的那一圈
        c.setLineDash([]);
        if (!grow) { const q = this.proj(nk.x + R, nk.y, nk.z); if (q) { c.globalAlpha = a0; c.fillStyle = '#ffd9a0'; c.font = `${Math.round(10 * k)}px ${FONT}`; c.fillText('BLAST ' + (R / 1000).toFixed(1) + ' km', q[0] + 5 * k, q[1]); } }
        c.globalAlpha = 1;
      }
      const o = mushroomOutline(nk.y, e); if (!o) continue;
      const N = 20, col = '#ffb056';
      const fade = e > 40 ? Math.max(0, (45 - e) / 5) : 1;
      const ring = (y: number, r: number): ([number, number] | null)[] => { const pts: ([number, number] | null)[] = []; for (let i = 0; i < N; i++) { const a = (i / N) * Math.PI * 2; pts.push(y < o.fadeY ? null : this.proj(nk.x + Math.cos(a) * r, y, nk.z + Math.sin(a) * r)); } return pts; };
      const loop = (pts: ([number, number] | null)[]) => { c.beginPath(); let st = false; for (let i = 0; i <= N; i++) { const q = pts[i % N]; if (!q) { st = false; continue; } if (st) c.lineTo(q[0], q[1]); else { c.moveTo(q[0], q[1]); st = true; } } };
      const join = (A: ([number, number] | null)[], B: ([number, number] | null)[], step: number) => { c.beginPath(); for (let i = 0; i < N; i += step) { const p = A[i], q = B[i]; if (p && q) { c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]); } } };
      c.strokeStyle = col; c.lineWidth = 1.2 * k;
      // 雲帽：下緣（小一點）、最寬的一圈、上面兩圈收成圓頂
      const mid = (o.capTop + o.capBot) / 2, ry = (o.capTop - o.capBot) / 2;
      const rings = [[-0.95, 0.31], [-0.5, 0.87], [0, 1], [0.5, 0.87], [0.85, 0.53]].map(([fy, fr]) => ring(mid + ry * fy, o.capR * fr));
      rings.forEach((r, i) => { c.globalAlpha = (i === 2 ? 0.95 : 0.6) * fade; loop(r); c.stroke(); });
      c.globalAlpha = 0.5 * fade;
      for (let i = 0; i < rings.length - 1; i++) { join(rings[i], rings[i + 1], 2); c.stroke(); }
      { const top = mid + ry >= o.fadeY ? this.proj(nk.x, mid + ry, nk.z) : null; if (top) { c.beginPath(); for (let i = 0; i < N; i += 2) { const q = rings[4][i]; if (q) { c.moveTo(q[0], q[1]); c.lineTo(top[0], top[1]); } } c.stroke(); } }
      // 煙柱
      if (o.stem.length) {
        const sr = o.stem.map((s2) => ring(s2.y, s2.r));
        c.globalAlpha = 0.6 * fade; for (const r of sr) { loop(r); c.stroke(); }
        c.globalAlpha = 0.45 * fade; for (let i = 0; i < sr.length - 1; i++) { join(sr[i], sr[i + 1], 4); c.stroke(); }
      }
      const lab = this.proj(nk.x, o.capTop, nk.z);
      if (lab && o.capTop >= o.fadeY) { c.globalAlpha = 0.9 * fade; c.fillStyle = col; c.font = `${Math.round(11 * k)}px ${FONT}`; c.textAlign = 'center'; c.fillText('NUKE', lab[0], lab[1] - 8 * k); c.textAlign = 'left'; }
      c.globalAlpha = 1;
    }
    // ---- 擊墜：閃一圈，之後留一個小叉 ----
    for (const kl of this.rec.kills) {
      if (T < kl.t) continue;
      const q = this.proj(kl.x, kl.y, kl.z); if (!q) continue;
      const [px, py] = q, e = T - kl.t, col = kl.victimSide === 'enemy' ? '#ff6a7a' : '#55c8ff';
      if (e < 2.5) {
        const p = e / 2.5;
        c.globalAlpha = (1 - p) * 0.9; c.strokeStyle = kl.byPlayer ? '#ffffff' : col; c.lineWidth = 2 * k;
        c.beginPath(); c.arc(px, py, (6 + 26 * Math.sqrt(p)) * k, 0, 7); c.stroke();
        if (e < 0.25) { c.globalAlpha = 1 - e / 0.25; c.fillStyle = '#fff'; c.beginPath(); c.arc(px, py, 7 * k, 0, 7); c.fill(); }
      }
      const life = (kl as any).hold || 60;      // 第 44.43 版：RAVEN 1 的叉留 360 秒
      if ((!kl.ground || kl.part) && e < life) {      // 第 44.00 版（使用者指定）：ANZU 的部件被擊毀也和飛機一樣畫叉      // 第 41.20 版：擊墜的叉留 60 秒（重播時間），最後 5 秒淡出
        // 第 44.57 版（使用者指定：叉的大小跟著機體大小）：一般飛機的叉半邊長 = 箭頭半寬的 2/3（4 ÷ 7.5 ÷ 0.8）；
        //   ANZU 本體與每一個部件照「各自的實際大小」用同一個比例換算（本體 = 半翼展 495 m → 約 330 m；CIWS、AA GUN、引擎、產生器各自的大小），和 ANZU 箭頭同比例縮放
        let r = 4 * k, lw = 1.4 * k;
        if (kl.anzu) { const fpx = (this.cv.height / 2) / Math.tan((CAM_FOV * Math.PI) / 360), d = Math.max(1, this.cam.position.distanceTo(this._v.set(kl.x, kl.y, kl.z))), sz = (kl as any).size ?? 990 / 2; r = Math.max(r, (4 / 7.5 / 0.8) * sz * fpx / d); lw = Math.max(lw, Math.min(r * 0.12, 6 * k)); }
        c.globalAlpha = 0.55 * Math.min(1, (life - e) / 5); c.strokeStyle = col; c.lineWidth = lw;
        c.beginPath(); c.moveTo(px - r, py - r); c.lineTo(px + r, py + r); c.moveTo(px + r, py - r); c.lineTo(px - r, py + r); c.stroke();
      }
      c.globalAlpha = 1;
    }
    // ---- 飛機：離地高度線（垂直拉到正下方的地面）＋箭頭 ----
    c.textBaseline = 'middle';
    const labels: { x: number; y: number; sz: number; col: string; me: boolean; pri: number; nm: string }[] = [];
    for (const u of this.units) {
      if (u.kind !== 'air') continue;
      const p = Recorder.sample(u, T); if (!p) continue;
      const q = this.proj(p.x, p.y, p.z); if (!q) continue;
      const me = u.side === 'player', col = u.ace ? colAce(u) : COL[u.side], sz = (u.ace ? 9.5 : 7.5) * k;      // 第 41.12 版：玩家的箭頭和僚機一樣大
      const gy = terrainHeight(p.x, p.z), g = this.proj(p.x, gy, p.z);
      if (g) {
        c.strokeStyle = col; c.lineWidth = 1 * k; c.globalAlpha = me ? 0.75 : 0.5;
        c.beginPath(); c.moveTo(q[0], q[1]); c.lineTo(g[0], g[1]); c.stroke();
        // 地面上的落點：一個扁的小圓（貼在地上的樣子）
        c.beginPath(); c.ellipse(g[0], g[1], 4.5 * k, 2.2 * k, 0, 0, 7); c.stroke();
        c.globalAlpha = 1;
      }
      // 第 43.93 版（使用者指定）：箭頭畫成立體的——照機體的航向、俯仰、坡度擺在 3D 裡（和彩帶同一套座標），
      //   機頭尖、兩翼尖、後緣凹口；機背中線拱起成一道稜線，左右兩面各自依光線明暗。畫面上的大小維持原本的大小（依離鏡頭的距離換算）
      {
        const fr = Recorder.frame(u, T) || Recorder.frame(u, u.end);      // 第 43.98 版：方向用向量插值（翻筋斗經過垂直時不閃）
        const [fx, fy, fz] = fr ? fr.f : [0, 0, -1], [wx, wy, wz] = fr ? fr.w : [1, 0, 0], [nx, ny, nz] = fr ? fr.n : [0, 1, 0];
        const fpx = (this.cv.height / 2) / Math.tan((CAM_FOV * Math.PI) / 360);
        const m = u.span ? u.span / 2 / 0.8 : sz * this.cam.position.distanceTo(this._v.set(p.x, p.y, p.z)) / fpx;      // 第 44.02 版：ANZU 一律實際大小      // 1 個「大小」= 幾公尺（第 44.00 版：ANZU 照實際翼展，半寬 0.8 個大小 = 翼展的一半）
        // 機體座標（前, 右, 上），單位 = 大小；和原本平面箭頭同樣的外形：機頭 1.25、翼尖後 0.85／半寬 0.8、凹口後 0.35；稜線拱起 0.3【提案】
        // 第 44.02 版（使用者指定）：ANZU 照實際的翼展與長度比例（翼展 990 m、長 310 m）：前後方向另用一個比例
        const mL = u.span ? (u.len || 310) / 2.1 : m;
        const P3 = (a: number, b: number, h: number) => [p.x + fx * a * mL + wx * b * m + nx * h * mL, p.y + fy * a * mL + wy * b * m + ny * h * mL, p.z + fz * a * mL + wz * b * m + nz * h * mL] as [number, number, number];
        const V = { nose: P3(1.25, 0, 0), L: P3(-0.85, -0.8, 0), R: P3(-0.85, 0.8, 0), notch: P3(-0.35, 0, 0.3) };
        const S: Record<string, [number, number] | null> = {}; for (const k2 in V) S[k2] = this.proj(...(V as any)[k2] as [number, number, number]);
        if (S.nose && S.L && S.R && S.notch) {
          const camP = this.cam.position, Lgt = [-0.35, 0.85, 0.4], ll = Math.hypot(Lgt[0], Lgt[1], Lgt[2]);
          const face = (a: number[], b: number[], d: number[]) => {
            const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
            const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], nl = Math.hypot(n[0], n[1], n[2]) || 1;
            const lit = Math.abs(n[0] * Lgt[0] + n[1] * Lgt[1] + n[2] * Lgt[2]) / (nl * ll);
            const cx = (a[0] + b[0] + d[0]) / 3 - camP.x, cy = (a[1] + b[1] + d[1]) / 3 - camP.y, cz = (a[2] + b[2] + d[2]) / 3 - camP.z;
            return { lit, depth: cx * cx + cy * cy + cz * cz };
          };
          const fl = { pts: [S.nose, S.L, S.notch], ...face(V.nose, V.L, V.notch) }, fr = { pts: [S.nose, S.notch, S.R], ...face(V.nose, V.notch, V.R) };
          // 第 44.72 版（使用者指定）：兩側明暗對比再 +100%（亮暗的差距加倍：0.475～1 → 約 0～1，最亮面不變）
          const litK = (lt: number) => Math.max(0, Math.min(1, 1 - 1.05 * (1 - lt)));
          const rgb = hexRGB(col), shade = (k3: number) => `rgb(${Math.round(rgb[0] * 255 * k3)},${Math.round(rgb[1] * 255 * k3)},${Math.round(rgb[2] * 255 * k3)})`;
          c.save(); c.lineJoin = 'round';
          // 光暈：整個外形先畫一次
          c.beginPath(); c.moveTo(S.nose[0], S.nose[1]); c.lineTo(S.L[0], S.L[1]); c.lineTo(S.notch[0], S.notch[1]); c.lineTo(S.R[0], S.R[1]); c.closePath();
          c.strokeStyle = haloCol(col, me ? 0.36 : 0.26); c.lineWidth = (me ? 6 : 4) * k; c.stroke();      // 第 44.84 版：光暈改成粗的半透明描邊（HUD 的做法）
          for (const fc of [fl, fr].sort((a, b) => b.depth - a.depth)) {
            c.beginPath(); c.moveTo(fc.pts[0]![0], fc.pts[0]![1]); c.lineTo(fc.pts[1]![0], fc.pts[1]![1]); c.lineTo(fc.pts[2]![0], fc.pts[2]![1]); c.closePath();
            c.fillStyle = shade(litK(fc.lit)); c.fill();      // 第 43.96 版（使用者指定）：亮暗對比加大約 25%（0.72～1 → 0.65～1）；第 43.97 版：再 150%（0.475～1）
          }
          // 第 43.94 版（使用者指定）：外框與稜線不另外調色——用亮面或暗面的其中一色，依當時的角度與光照：
          //   每一條外框用它所屬那一面當下的顏色；稜線用比較靠近鏡頭（看得到的那一面）當下的顏色
          c.lineWidth = 0.9 * k;
          const edge = (a2: [number, number], b2: [number, number], lit: number) => { c.strokeStyle = shade(litK(lit)); c.beginPath(); c.moveTo(a2[0], a2[1]); c.lineTo(b2[0], b2[1]); c.stroke(); };
          edge(S.nose, S.L, fl.lit); edge(S.L, S.notch, fl.lit);
          edge(S.nose, S.R, fr.lit); edge(S.R, S.notch, fr.lit);
          edge(S.nose, S.notch, (fl.depth < fr.depth ? fl : fr).lit);
          c.restore();
        }
      }
      if (me || u.ace || u.side === 'ally') labels.push({ x: q[0], y: q[1], sz, col, me, pri: me ? 0 : u.ace ? 1 : 2, nm: (me ? u.label : u.ace ? (u.label.split('"')[1] || u.label) : u.label).toUpperCase() });
    }
    // 45.97（戰果報告美化）：名牌避讓——同一處擠了好幾架時，名字原本疊成一團（ACE／BISHOP／KIA 讀不出來）。
    //   照優先順序（自己、王牌、僚機）一個一個放：先試箭頭右上，再試右下、左上、左下、正上、正下；都撞到就往下一格一格找空位，拉一條細線指回箭頭
    {
      labels.sort((a, b) => a.pri - b.pri);
      const used: [number, number, number, number][] = [], fs = Math.round(11 * k), lh = fs + 3 * k;
      const hit = (x: number, y: number, w: number) => used.some(([ux, uy, uw, uh]) => x < ux + uw && x + w > ux && y - lh / 2 < uy + uh && y + lh / 2 > uy);
      c.font = `${fs}px ${FONT}`; c.textBaseline = 'middle';
      for (const L of labels) {
        const w = c.measureText(L.nm).width + 4 * k, g = L.sz + 4 * k;
        const tries: [number, number][] = [[L.x + g, L.y - L.sz], [L.x + g, L.y + L.sz], [L.x - g - w, L.y - L.sz], [L.x - g - w, L.y + L.sz], [L.x - w / 2, L.y - L.sz - lh], [L.x - w / 2, L.y + L.sz + lh]];
        let pos = tries.find(([x, y]) => !hit(x, y, w)), lead = false;
        if (!pos) { for (let i = 2; i < 12 && !pos; i++) { const y = L.y + L.sz + i * lh; if (!hit(L.x + g, y, w)) pos = [L.x + g, y]; } lead = true; }
        if (!pos) continue;      // 實在沒有空位：不畫（箭頭本身還在）
        used.push([pos[0], pos[1] - lh / 2, w, lh]);
        c.globalAlpha = L.me ? 1 : 0.85;
        if (lead) { c.strokeStyle = L.col; c.lineWidth = 0.8 * k; c.globalAlpha = 0.5; c.beginPath(); c.moveTo(L.x + L.sz * 0.6, L.y + L.sz * 0.6); c.lineTo(pos[0], pos[1]); c.stroke(); c.globalAlpha = L.me ? 1 : 0.85; }
        c.save(); c.globalAlpha = 0.72; c.fillStyle = '#06101a'; c.fillRect(pos[0] - 2 * k, pos[1] - lh / 2 + 1 * k, w, lh - 2 * k); c.restore();      // 名牌底下墊一塊深色底：航跡、高度線不會從字中間穿過
        c.save(); c.lineJoin = 'round'; c.strokeStyle = haloCol(L.col, L.me ? 0.34 : 0.26); c.lineWidth = (L.me ? 5.5 : 4.5) * k; c.strokeText(L.nm, pos[0], pos[1]); c.restore();
        c.fillStyle = L.col; c.textAlign = 'left'; c.fillText(L.nm, pos[0], pos[1]);
      }
      c.globalAlpha = 1;
    }
    // ---- 左上：時間；左下：最近的擊墜紀錄；右上：圖例 ----
    c.textAlign = 'left'; c.font = `${Math.round(22 * k)}px ${FONT}`; c.fillStyle = '#dff2ff';
    c.fillText(`T+${mmss(T)}`, 30 * k, 34 * k);
    c.font = `${Math.round(12 * k)}px ${FONT}`; c.fillStyle = '#6f8ea8';
    c.fillText(`×${this.speed}   ${this.auto ? 'AUTO VIEW' : this.full ? 'FULL VIEW' : 'FREE VIEW'}   ${(this.view.span / 1000).toFixed(0)} km`, 30 * k, 56 * k);
    const recent = this.rec.kills.filter((kl) => kl.t <= T).slice(-5);
    c.font = `${Math.round(13 * k)}px ${FONT}`;
    recent.forEach((kl, i) => {
      const y = H - (30 + (recent.length - 1 - i) * 19) * k;
      c.globalAlpha = 0.45 + 0.55 * Math.max(0, 1 - (T - kl.t) / 20);
      c.fillStyle = kl.byPlayer ? '#f4fff8' : kl.victimSide === 'enemy' ? '#ff8a96' : '#7fd2ff';
      c.fillText(`${mmss(kl.t)}  ${kl.killerLabel ? kl.killerLabel.toUpperCase() + ' ▸ ' : ''}${kl.victimLabel.toUpperCase()}  DESTROYED`, 30 * k, y);
    });
    c.globalAlpha = 1;
    c.textAlign = 'right'; c.font = `${Math.round(12 * k)}px ${FONT}`;
    [['YOU', COL.player], ['FRIENDLY', COL.ally], ['HOSTILE', COL.enemy], ['ACE', COL_ACE], ['BOSS', COL_BOSS]].forEach(([t, cl], i) => { c.fillStyle = cl; c.fillText('▲ ' + t, W - 30 * k, (32 + i * 17) * k); });
    c.fillStyle = '#6f8ea8'; c.fillText('│ 離地高度', W - 30 * k, (32 + 5 * 17) * k);      // 第 43.98 版（使用者回報）：加了 BOSS 之後和它重疊，往下排一行
  }
}
