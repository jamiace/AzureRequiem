import * as THREE from 'three';
import type { Sim } from '../game/Sim';
import { SMOKE_AB } from './Effects';
import { Effects } from './Effects';
import { groundHeight, terrainMap } from '../world/terrain';
import { DESTRUCT, DES_SCORCH_GLSL } from '../world/destruct';
import { U_D3LAMP } from './d03Tex';
import { CITY_SHADE } from './Buildings';
import { BLD_HK } from '../world/bldScale';
import { M3_CENTER, M3_CENTER_YAW, M3_PODIUM, M3_WINGS, m3WingThick, m3WingXZ, type M3Wing } from '../game/m3Geo';
import { burnGroundPatch } from '../world/treeBurn';

/**
 * 國際會議中心（虛構：新北高譚市國際會議中心 NEW GOTHAM INTERNATIONAL CONVENTION CENTER，位於三重；45.36 導演指定名稱）
 *   淡水河口保衛戰的保護目標，取代三重聯合醫院的位置。程式產生的模型（不用外部檔案）。
 *   45.33：依導演給的香港會議展覽中心照片重新設計（原創造型）：
 *   白色石材圓角基座；中央大翼形屋頂（前緣上揚，封邊有長條開口）蓋住多層玻璃帷幕圓廳，玻璃外一圈圈白色水平陽台帶；
 *   西翼（白色石材圓廳、水平帶窗）與東翼（玻璃圓廳＋陽台帶）的屋頂較低、層層展開；正面入口一片低矮雨遮翼與白色細柱。
 *   全部是不透明材質（不進 FX_LAYER）；受損時整體變暗，依耐久在各片屋頂冒黑煙、起火。
 *   量體尺寸和撞擊判定共用 m3Geo 的 M3_PODIUM／M3_WINGS。
 *   46.52（導演：會議中心材質）：原本是 MeshStandardMaterial（金屬度 0.35～0.6、經 ACES 色調對應、沒有雲影、不跟天氣調亮度），
 *     四周的城市建築、高架、地標都是 Lambert、不經色調對應、乘上天氣的地面亮度係數 gk、背光面天光 × CITY_SHADE，兩套光照模型放在一起：
 *     白天白色石材與屋頂（反射率 0.83～0.88）比旁邊的樓（0.5～0.66）亮一大截、玻璃是亮青色；夜裡屋簷底面有固定自發光（灰白發亮）、
 *     背光面沒有天光加強（比旁邊的樓黑）、窗燈 2.2 倍經色調對應後整片過曝。
 *   改成和城市建築同一套光照：Lambert、不經色調對應、雲影、gk（WorldView.prepGround）、牆面與朝下的面天光 × CITY_SHADE（去飽和 22%）；
 *     反射率對齊高架地標（白色石材 0.62、白色飾帶 0.6、屋頂金屬板 0.47、玻璃 0.03～0.15＋鍍膜玻璃的菲涅耳天空反射 F0 = 0.18）；
 *     夜間：窗燈 1.4 × 路燈開關（白天 0）、石材與白色飾帶從地面往上打燈（和龍騰文化同一套，較弱）、屋簷底面被燈照亮、招牌內照。
 */
const _p = new THREE.Vector3();

function rng(seed: number) { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }
function canvas(w: number, h: number) { const c = document.createElement('canvas'); c.width = w; c.height = h; return { c, g: c.getContext('2d')! }; }
function tex(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 玻璃帷幕：一格 = 4 片玻璃（12 m）× 2 層樓（9 m）；淡藍綠玻璃、上亮下暗的天空反射、白色窗框與樓板帶 */
function glassTex(seed: number) {
  const W = 512, H = 256, a = canvas(W, H), b = canvas(W, H), r = rng(seed);
  const fh = H / 2, pw = W / 4;
  b.g.fillStyle = '#000'; b.g.fillRect(0, 0, W, H);
  for (let f = 0; f < 2; f++) {
    const y0 = f * fh;
    // 46.52：玻璃本身是深灰綠（天空的反光改由著色器的菲涅耳項算，跟著時間、天氣變），上半部略亮（室內天花板與窗簾）
    const gr = a.g.createLinearGradient(0, y0, 0, y0 + fh);
    gr.addColorStop(0, '#5a7682'); gr.addColorStop(0.35, '#3f5964'); gr.addColorStop(1, '#283d46');
    a.g.fillStyle = gr; a.g.fillRect(0, y0, W, fh);
    for (let c = 0; c < 4; c++) {      // 室內燈（暖色，偏下半部）
      // 45.42（導演：晚上也要燈火通明）：大部分的窗都亮著（白天整體的自發光強度跟著調低）
      if (r() < 0.88) { const k = 0.45 + r() * 0.4; b.g.fillStyle = `rgb(${Math.round(255 * k)},${Math.round(214 * k)},${Math.round(160 * k)})`; b.g.fillRect(c * pw + 4, y0 + fh * 0.3, pw - 8, fh * 0.55); }
    }
    a.g.fillStyle = '#c4c8ca'; a.g.fillRect(0, y0 + fh - 14, W, 14);      // 樓板帶（46.52：反射率 0.55）
  }
  a.g.fillStyle = '#b9bfc2';      // 46.52：鋁窗框（0.5）
  for (let c = 0; c <= 8; c++) a.g.fillRect(c * pw / 2 - (c % 2 ? 1 : 3), 0, c % 2 ? 2 : 6, H);      // 直向窗框
  for (let f = 0; f < 2; f++) a.g.fillRect(0, f * fh + fh * 0.5, W, 2);      // 中間橫框
  return { map: tex(a.c), emi: tex(b.c) };
}

/** 白色石材牆＋水平帶窗：一格 = 24 m × 2 層樓（9 m） */
function stoneTex(seed: number) {
  const W = 512, H = 256, a = canvas(W, H), b = canvas(W, H), r = rng(seed);
  a.g.fillStyle = '#cfcac0'; a.g.fillRect(0, 0, W, H);      // 46.52：白色石材反射率 0.62（原 #ebe7df = 0.83）
  for (let i = 0; i < 2500; i++) { const v = 196 + Math.floor(r() * 26); a.g.fillStyle = `rgba(${v},${v - 3},${v - 9},0.5)`; a.g.fillRect(r() * W, r() * H, 2, 2); }
  b.g.fillStyle = '#000'; b.g.fillRect(0, 0, W, H);
  const fh = H / 2;
  for (let f = 0; f < 2; f++) {
    const y = f * fh + fh * 0.42, h = fh * 0.3;
    a.g.fillStyle = '#3c4b54'; a.g.fillRect(0, y, W, h);      // 帶窗
    a.g.fillStyle = '#aeb2b5'; for (let x = 0; x < W; x += 32) a.g.fillRect(x, y, 2, h);
    for (let x = 0; x < W; x += 64) if (r() < 0.88) { const k = 0.45 + r() * 0.45; b.g.fillStyle = `rgb(${Math.round(255 * k)},${Math.round(210 * k)},${Math.round(150 * k)})`; b.g.fillRect(x + 2, y, 62, h); }
    a.g.fillStyle = 'rgba(150,145,135,0.55)'; a.g.fillRect(0, f * fh + fh - 2, W, 2);      // 石材分縫
  }
  a.g.fillStyle = 'rgba(150,145,135,0.35)'; for (let x = 0; x < W; x += 64) a.g.fillRect(x, 0, 1, H);
  return { map: tex(a.c), emi: tex(b.c) };
}

/** 屋頂金屬板：一格 20 m × 20 m，縱向板縫每 2.5 m、橫向接縫每 10 m */
function roofTex() {
  const W = 512, a = canvas(W, W);
  // 46.52：淺灰鋁鋅鋼板（反射率 0.47，原 #f1f2f3 = 0.88 且金屬度 0.45 → 反射天空整片發白）；板面每條深淺略不同、立縫偏暗
  a.g.fillStyle = '#b6babd'; a.g.fillRect(0, 0, W, W);
  const r = rng(3);
  for (let x = 0; x < W; x += W / 32) { const v = 172 + Math.floor(r() * 22); a.g.fillStyle = `rgba(${v},${v + 4},${v + 7},0.5)`; a.g.fillRect(x, 0, W / 32, W); }
  a.g.fillStyle = 'rgba(96,102,108,0.6)'; for (let x = 0; x < W; x += W / 32) a.g.fillRect(x, 0, 2, W);
  a.g.fillStyle = 'rgba(110,116,122,0.35)'; for (let y = 0; y < W; y += W / 2) a.g.fillRect(0, y, W, 2);
  return tex(a.c);
}

/** 屋頂封邊：白色厚邊上一排長條開口（一格 24 m） */
function fasciaTex() {
  const W = 512, H = 64, a = canvas(W, H);
  a.g.fillStyle = '#c9ccce'; a.g.fillRect(0, 0, W, H);      // 46.52：白色鋁板封邊 0.6
  a.g.fillStyle = '#3b444b'; for (let x = 0; x < W; x += W / 3) a.g.fillRect(x + 18, H * 0.34, W / 3 - 36, H * 0.3);
  a.g.fillStyle = 'rgba(140,146,152,0.7)'; a.g.fillRect(0, H - 3, W, 3);
  return tex(a.c);
}

function signTex(): THREE.CanvasTexture {
  const { c, g } = canvas(1024, 128);
  g.fillStyle = '#d3d0c8'; g.fillRect(0, 0, 1024, 128);      // 46.52：0.64
  g.fillStyle = '#23303a'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = 'bold 54px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
  g.fillText('新北高譚市國際會議中心', 512, 46, 980);
  g.font = 'bold 26px sans-serif';
  g.fillText('NEW GOTHAM INTERNATIONAL CONVENTION CENTER', 512, 100, 980);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** 翼上 (rr, θ) 的本地座標 */
function wingPt(w: M3Wing, rr: number, th: number, out: { x: number; z: number; nx: number; nz: number }) {
  const nx = rr * Math.cos(th), nz = rr * Math.sin(th);
  out.nx = nx; out.nz = nz; m3WingXZ(w, nx, nz, out);
  return out;
}

/** 翼形屋頂：上表面（群組 0）、底面（群組 1）、封邊（群組 2）；極座標網格，越靠邊緣越密 */
function wingGeo(w: M3Wing, NT = 96, NR = 16): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const q = { x: 0, z: 0, nx: 0, nz: 0 };
  const ring = (rr: number) => Math.sin(rr * Math.PI / 2);
  // 上表面、底面
  const grid = (bottom: boolean) => {
    const base = pos.length / 3;
    for (let j = 0; j <= NR; j++) for (let i = 0; i <= NT; i++) {
      const rr = ring(j / NR); wingPt(w, rr, (i / NT) * Math.PI * 2, q);
      const y = w.top(q.nx, q.nz) - (bottom ? m3WingThick(rr) : 0);
      pos.push(q.x, y, q.z); uv.push(q.x / 20, q.z / 20);
    }
    const start = idx.length;
    for (let j = 0; j < NR; j++) for (let i = 0; i < NT; i++) {
      const a = base + j * (NT + 1) + i, b = a + 1, c = a + NT + 1, d = c + 1;
      if (!bottom) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
    }
    return idx.length - start;
  };
  const nTop = grid(false), nBot = grid(true);
  // 封邊
  const base = pos.length / 3; let arc = 0, px = 0, pz = 0;
  for (let i = 0; i <= NT; i++) {
    wingPt(w, 1, (i / NT) * Math.PI * 2, q);
    if (i) arc += Math.hypot(q.x - px, q.z - pz); px = q.x; pz = q.z;
    const y = w.top(q.nx, q.nz);
    pos.push(q.x, y, q.z, q.x, y - m3WingThick(1), q.z); uv.push(arc / 24, 1, arc / 24, 0);
  }
  const s0 = idx.length;
  for (let i = 0; i < NT; i++) { const t0 = base + i * 2, b0 = t0 + 1, t1 = t0 + 2, b1 = t0 + 3; idx.push(t0, t1, b0, t1, b1, b0); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.addGroup(0, nTop, 0); g.addGroup(nTop, nBot, 1); g.addGroup(s0, idx.length - s0, 2);
  g.computeVertexNormals();
  return g;
}

/** 直立牆：沿一串點 (x, z, top) 從 y0 拉到 top；u = 沿牆長度 / tileW、v = 高度 / tileH（世界尺寸對齊貼圖） */
function wallGeo(pts: { x: number; z: number; top: number }[], y0: number, tileW: number, tileH: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let arc = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (i) arc += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
    pos.push(p.x, y0, p.z, p.x, p.top, p.z); uv.push(arc / tileW, y0 / tileH, arc / tileW, p.top / tileH);
  }
  for (let i = 0; i < pts.length - 1; i++) { const a = i * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, c, b, c, d, b); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** 翼下的圓廳牆：橢圓縮到 k 倍，頂端貼著屋頂底面 */
function drumPts(w: M3Wing, k: number, n = 96, th0 = 0, th1 = Math.PI * 2) {
  const q = { x: 0, z: 0, nx: 0, nz: 0 }, out: { x: number; z: number; top: number }[] = [];
  for (let i = 0; i <= n; i++) { wingPt(w, k, th0 + (th1 - th0) * i / n, q); out.push({ x: q.x, z: q.z, top: w.top(q.nx, q.nz) - m3WingThick(k) - 0.2 }); }
  return out;
}

/** 水平陽台帶：圓廳外一圈（θ0～θ1）、外推 depth 公尺、厚 th；比屋頂底面低不到 3 m 的段落不做 */
function bandGeo(w: M3Wing, k: number, depth: number, y: number, th: number, th0: number, th1: number, n = 64): THREE.BufferGeometry | null {
  const pos: number[] = [], idx: number[] = [];
  const q = { x: 0, z: 0, nx: 0, nz: 0 }, kO = k + depth / Math.min(w.ax, w.azN, w.azS);
  let run: number[] = [];
  const flush = () => {
    if (run.length >= 2) {
      const base = pos.length / 3;
      for (const t of run) {
        wingPt(w, k - 0.01, t, q); const ix = q.x, iz = q.z;
        wingPt(w, kO, t, q);
        pos.push(ix, y, iz, q.x, y, q.z, q.x, y - th, q.z, ix, y - th, iz);
      }
      for (let i = 0; i < run.length - 1; i++) {
        const a = base + i * 4, b = a + 4;
        idx.push(a, a + 1, b, a + 1, b + 1, b);              // 上
        idx.push(a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);  // 外緣
        idx.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);  // 下
      }
    }
    run = [];
  };
  for (let i = 0; i <= n; i++) {
    const t = th0 + (th1 - th0) * i / n;
    wingPt(w, k, t, q);
    if (w.top(q.nx, q.nz) - m3WingThick(k) - 3 > y) run.push(t); else flush();
  }
  flush();
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** 基座的圓角矩形外框（逆時針，從上往下看） */
function podiumOutline(n = 10) {
  const P = M3_PODIUM, hw = P.w / 2 - P.r, hd = P.d / 2 - P.r, out: { x: number; z: number }[] = [];
  const corners = [[hw, -hd, -Math.PI / 2], [-hw, -hd, Math.PI], [-hw, hd, Math.PI / 2], [hw, hd, 0]] as const;
  for (const [cx, cz, a0] of corners) for (let i = 0; i <= n; i++) { const a = a0 - (i / n) * (Math.PI / 2); out.push({ x: cx + Math.cos(a) * P.r, z: cz + Math.sin(a) * P.r }); }
  out.push({ ...out[0] });
  return out;
}

/**
 * 46.54：細部的網格累積器（每種材質一份，最後合成一個網格，少畫幾次）。
 *   box：中心 (x, y, z)、半寬 hx（沿 t 方向）、半高 hy、半深 hz（沿外法線 n 方向），t/n 是水平單位向量
 */
class Acc {
  pos: number[] = []; nor: number[] = []; uv: number[] = [];
  quad(a: number[], b: number[], c: number[], d: number[], n: number[], uw = 1, vh = 1) {
    // 繞向照法線（正面＝從法線那一側看是逆時針）；法線給 0 = 用幾何法線（雙面材質用）
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const g = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], gl = Math.hypot(g[0], g[1], g[2]) || 1;
    if (n[0] === 0 && n[1] === 0 && n[2] === 0) n = [g[0] / gl, g[1] / gl, g[2] / gl];
    else if (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] < 0) { [b, d] = [d, b]; }
    for (const [p, u, v] of [[a, 0, 0], [b, uw, 0], [c, uw, vh], [a, 0, 0], [c, uw, vh], [d, 0, vh]] as [number[], number, number][]) { this.pos.push(p[0], p[1], p[2]); this.nor.push(n[0], n[1], n[2]); this.uv.push(u, v); }
  }
  box(x: number, y: number, z: number, hx: number, hy: number, hz: number, tx: number, tz: number, bottom = false) {
    const nx = -tz, nz = tx;      // t 轉 90°（呼叫端保證 n = 外法線）
    const P = (a: number, b: number, c: number) => [x + tx * a * hx + nx * c * hz, y + b * hy, z + tz * a * hx + nz * c * hz];
    const W = hx * 2, H = hy * 2, D = hz * 2;
    this.quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), [nx, 0, nz], W / 12, H / 9);      // 外
    this.quad(P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), [tx, 0, tz], D / 12, H / 9);       // 側
    this.quad(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1), [-tx, 0, -tz], D / 12, H / 9);
    this.quad(P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1), [0, 1, 0], W / 12, D / 12);       // 頂
    if (bottom) this.quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), [0, -1, 0], W / 12, D / 12);
  }
  geo(): THREE.BufferGeometry | null {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    return g;
  }
}

export class ConferenceView {
  root = new THREE.Group();
  /** 46.52：材質改 Lambert（和城市建築同一套光照）；prep = WorldView.prepGround（不經色調對應、雲影、天氣亮度係數 gk）。build 之前由 main 設好 */
  prep: ((m: THREE.Material) => void) | null = null;
  /** 冒煙點（相對中心，公尺）與開始冒煙的損傷比例：放在各片屋頂上 */
  private fires: { p: THREE.Vector3; at: number; size: number }[] = [
    [0, 0, -0.45, 0.12, 1.6], [1, -0.4, 0.1, 0.3, 1.3], [0, 0.35, 0.45, 0.5, 2.0], [2, 0.2, 0, 0.7, 2.2], [3, -0.3, 0, 0.85, 1.4],
  ].map(([wi, nx, nz, at, size]) => {
    const w = M3_WINGS[wi];
    const q = m3WingXZ(w, nx, nz, { x: 0, z: 0 });
    return { p: new THREE.Vector3(q.x, w.top(nx, nz) + 1, q.z), at, size };
  });
  private active = false;
  private slot = -1;

  constructor(scene: THREE.Scene, private fx: Effects) {
    scene.add(this.root);
    this.root.visible = false;
  }

  /** 45.42：有室內燈的材質（窗）。46.52：白天 0、夜裡（路燈亮的時段）1.4，受損越重越暗 */
  private winMats: THREE.MeshLambertMaterial[] = [];
  /** 45.44：焦黑程度（0～1；飛彈發數與任務耐久取較重的那個） */
  private uSc = { value: 0 };
  /** 46.52：受損時整體變暗（原本改材質色；材質色現在由 WorldView 依天氣設成 gk） */
  private uDim = { value: 1 };
  /** 46.52：建築的地面高度（夜間打燈依離地高度衰減） */
  private uBaseY = { value: 0 };
  /**
   * 46.52：材質（Lambert；alb = 反射率，sRGB 色碼，乘在貼圖上；flood = 夜間從地面往上打燈的強度；glass = 鍍膜玻璃的天空反射；sign = 夜間內照）
   */
  private mat(o: THREE.MeshLambertMaterialParameters & { alb?: number; flood?: number; glass?: number; sign?: number; burn?: boolean }) {
    const { alb = 0xffffff, flood = 0, glass = 0, sign = 0, burn = false, ...rest } = o;
    const m = new THREE.MeshLambertMaterial({ ...rest, color: 0xffffff });
    m.defines = burn ? { CONF_CENTER: 1, CONF_BURN: 1 } : { CONF_CENTER: 1 };      // 識別字串和其他 Lambert 地面材質分開（雲影的 onBeforeCompile 外殼相同）；46.xx：貼地的前廣場多一個 CONF_BURN（核爆焦土），程式和其他部位分開
    const uSc = this.uSc, uDim = this.uDim, uBaseY = this.uBaseY;
    const uAlb = { value: new THREE.Color(alb).convertSRGBToLinear() }, uFlood = { value: flood }, uGlass = { value: glass }, uSign = { value: sign };
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uDesSc: uSc, uDim, uBaseY, uAlb, uFlood, uGlass, uSign, uShade: CITY_SHADE, uLamp: U_D3LAMP });
      sh.vertexShader = 'varying vec3 vCwp;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vCwp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'uniform float uDesSc; uniform float uDim; uniform float uBaseY; uniform vec3 uAlb; uniform float uFlood; uniform float uGlass; uniform float uSign; uniform float uShade; uniform float uLamp; varying vec3 vCwp;\n' + DES_SCORCH_GLSL +
        sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= uAlb * uDim;
        diffuseColor.rgb = desScorch(diffuseColor.rgb, uDesSc, vCwp);      // 45.44：焦黑損毀貼圖（和城市建築、橋共用）`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // 46.52：夜間：石材、白色飾帶、屋簷底面被地面往上打的燈照亮（暖白，越高越暗；龍騰文化是 0.45 + 0.9·e^(−h/14)，這裡較弱）；招牌內照
        if (uLamp > 0.0) {
          float hk = max(vCwp.y - uBaseY, 0.0);
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.88, 0.72) * (0.3 + 0.75 * exp(-hk / 14.0)) * uFlood * uLamp * uDim;
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.97, 0.9) * uSign * uLamp * uDim;
        }`)
          .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // 46.52：和城市建築一樣：牆面、朝下的面（屋簷底面、陽台帶底面）天光加強 CITY_SHADE 倍（只留 22% 的色偏）；朝上的屋頂、露台不加強
        { vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float wk = 1.0 - smoothstep(0.5, 0.9, dot(normal, upV));
          vec3 ind = reflectedLight.indirectDiffuse;
          reflectedLight.indirectDiffuse = mix(ind, mix(vec3(dot(ind, vec3(0.3, 0.5, 0.2))), ind, 0.22) * uShade, wk);
          // 鍍膜玻璃：菲涅耳（F0 = 0.18）反射天空（地平線天光顏色 / π，跟著時間、天氣；夜裡天光很暗就自然沒有）
          #if NUM_HEMI_LIGHTS > 0
          if (uGlass > 0.0) {
            float cv = clamp(dot(normal, geometryViewDir), 0.0, 1.0);
            float F = 0.18 + 0.82 * pow(1.0 - cv, 5.0);
            reflectedLight.indirectDiffuse += hemisphereLights[0].skyColor * (F * uGlass * 0.3183) * uShade * uDim;      // 天光在這個遊戲裡要乘 CITY_SHADE 才等於畫面上天空的亮度（和背光牆同一個倍率）
          }
          #endif
        }`);
      if (burn) burnGroundPatch(sh);      // 46.xx：前廣場套核爆焦土（world/treeBurn.ts）
    };
    this.prep?.(m);      // 雲影會串接 onBeforeCompile：要在設好之後才 prep
    return m;
  }
  private winMat(o: Parameters<ConferenceView['mat']>[0]) { const m = this.mat(o); this.winMats.push(m); return m; }

  private build() {
    const R = this.root;
    const add = (geo: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0) => { const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); me.castShadow = me.receiveShadow = true; R.add(me); return me; };
    const PH = M3_PODIUM.h;
    // 46.52：反射率（線性）：石材 0.62、玻璃 0.03～0.15（＋天空反射）、屋頂 0.47、屋簷底面 0.47 × 0.85、封邊 0.6、白色飾帶與柱 0.6、露台 0.4、廣場 0.27、旗桿 0.22
    const st = stoneTex(5), gl = glassTex(11), gl2 = glassTex(29);
    const stone = this.winMat({ map: st.map, emissive: 0xffffff, emissiveMap: st.emi, emissiveIntensity: 0, side: THREE.DoubleSide, flood: 1 });
    const glass = this.winMat({ map: gl.map, emissive: 0xffffff, emissiveMap: gl.emi, emissiveIntensity: 0, side: THREE.DoubleSide, glass: 1 });
    const glassB = this.winMat({ map: gl2.map, emissive: 0xffffff, emissiveMap: gl2.emi, emissiveIntensity: 0, side: THREE.DoubleSide, glass: 1, alb: 0xeef3f4 });
    const rt = roofTex();
    const roof = this.mat({ map: rt });
    const soffit = this.mat({ map: rt, alb: 0xeceeef, flood: 0.8 });
    const fascia = this.mat({ map: fasciaTex(), flood: 0.6 });
    const white = this.mat({ alb: 0xcbcbc6, flood: 1 });
    const terrace = this.mat({ alb: 0xaaa79f });
    const plaza = this.mat({ alb: 0x8e8a82, flood: 0.25, burn: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    const dark = this.mat({ alb: 0x80878c });

    // 前廣場（貼地，略高於地面避免閃爍）
    const pl = add(new THREE.PlaneGeometry(260, 200), plaza, 0, 0.25, -12); pl.rotation.x = -Math.PI / 2; pl.castShadow = false; pl.name = 'confPlaza';
    // 基座：白色石材圓角量體＋頂面露台
    const ol = podiumOutline();
    add(wallGeo(ol.map((p) => ({ ...p, top: PH })), 0, 24, 9), stone);
    const sh = new THREE.Shape(ol.slice(0, -1).map((p) => new THREE.Vector2(p.x, -p.z)));
    const cap = new THREE.ShapeGeometry(sh); cap.rotateX(-Math.PI / 2);
    add(cap, terrace, 0, PH, 0);
    // 基座頂的白色壓簷
    add(wallGeo(ol.map((p) => ({ ...p, top: PH + 1.2 })), PH - 0.6, 24, 9), white);

    const [MAIN, WEST, EAST, FRONT] = M3_WINGS;
    // 圓廳：主翼下玻璃帷幕（兩層：外圈到屋頂底面，內圈退縮）、西翼白色石材、東翼玻璃
    add(wallGeo(drumPts(MAIN, 0.78), PH, 12, 9), glass);
    add(wallGeo(drumPts(WEST, 0.8), PH, 24, 9), stone);
    add(wallGeo(drumPts(EAST, 0.78), PH, 12, 9), glassB);
    // 白色水平陽台帶：正面（北側）弧段一層層外推
    const front0 = Math.PI + 0.12, front1 = Math.PI * 2 - 0.12;
    for (let k = 0; k < 5; k++) { const g = bandGeo(MAIN, 0.78, 6.5 - k * 0.6, PH + 7.5 + k * 8.5, 1.5, front0, front1); if (g) add(g, white); }
    for (let k = 0; k < 2; k++) { const g = bandGeo(EAST, 0.78, 5, PH + 5 + k * 6, 1.1, Math.PI * 1.25, Math.PI * 2.35); if (g) add(g, white); }
    for (let k = 0; k < 2; k++) { const g = bandGeo(WEST, 0.8, 3.5, PH + 4.5 + k * 6.5, 1.0, Math.PI * 0.6, Math.PI * 1.55); if (g) add(g, white); }
    // 翼形屋頂（主翼、西翼、東翼、正面雨遮翼）。46.54：遠處（2.5 km 外）換成 1/4 面數的版本（外形一樣，只少了邊緣的細分）
    for (const w of M3_WINGS) { const n = add(wingGeo(w), [roof, soffit, fascia]); n.name = 'confWing'; this.near.push(n); const f = add(wingGeo(w, 48, 8), [roof, soffit, fascia]); f.name = 'confWingFar'; f.visible = false; this.far.push(f); }
    this.buildDetail(stone, white, fascia);
    // 雨遮翼的白色細柱
    const colG = new THREE.CylinderGeometry(0.7, 0.7, 1, 8);
    const q = { x: 0, z: 0, nx: 0, nz: 0 };
    for (let i = 0; i < 7; i++) {
      wingPt(FRONT, 0.86, Math.PI * (1.08 + 0.84 * i / 6), q);
      const h = FRONT.top(q.nx, q.nz) - m3WingThick(0.86) - PH;
      const c = add(colG, white, q.x, PH + h / 2, q.z); c.scale.y = h;
    }
    // 入口玻璃（雨遮下方的基座正面）與招牌
    add(new THREE.BoxGeometry(70, 9, 1.2), glassB, -34, 4.5, -M3_PODIUM.d / 2 - 0.3);
    const sg = new THREE.Mesh(new THREE.PlaneGeometry(64, 8), this.mat({ map: signTex(), sign: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    sg.position.set(44, 6.5, -M3_PODIUM.d / 2 - 0.15); sg.rotation.y = Math.PI; sg.name = 'confSign'; R.add(sg);
    // 旗桿（廣場北側）
    const poleG = new THREE.CylinderGeometry(0.35, 0.45, 24, 6);
    for (let i = 0; i < 7; i++) add(poleG, dark, -50 + i * 14, 12, -98).name = 'confPoles';
  }

  /** 46.54：近景（2.5 km 內）才顯示的細部、遠景版本的翼形屋頂 */
  private near: THREE.Object3D[] = [];
  private far: THREE.Object3D[] = [];
  private lodFar = false;
  /**
   * 46.54（導演：會議中心建模與材質都要調整）：這棟是虛構建築（45.33 依導演給的香港會議展覽中心照片原創設計），
   *   OSM／公開資料裡沒有它，外形照原設計（m3Geo 的 M3_PODIUM／M3_WINGS），補上照片那類大型會展建築常見的構造細部：
   *   - 基座：深灰花崗石勒腳（高 1.2 m、凸出 0.35 m）、白色石材柱列（每 12 m 一支，寬 1.4 m、凸出 0.45 m；入口玻璃與招牌那段不做）
   *   - 圓廳玻璃帷幕：鋁製垂直遮陽鰭（主翼、東翼每 4.5 m 一片，深 0.9 m；西翼石材圓廳每 9 m 一支白色壁柱）
   *   - 翼形屋頂：底面的放射狀鋼梁（每片翼 40～56 支，從圓廳外緣伸到封邊，深 1.2 m）→ 屋簷看得出深度；
   *     屋頂沿長軸一條天窗（深色玻璃、白色窗框；夜裡透出室內燈）＋屋脊兩側維修走道的白色欄杆基座
   *   - 雨遮翼：柱頂的白色柱帽
   *   全部落在碰撞外形（基座圓角矩形、翼下的實心柱體）裡面，或凸出 0.45 m 以內（colaudit 面內 0.6 m 取樣、容許 1 m）
   */
  private buildDetail(stone: THREE.Material, white: THREE.Material, fascia: THREE.Material) {
    const R = this.root, PH = M3_PODIUM.h;
    const granite = this.mat({ alb: 0x5d5a57 }), fin = this.mat({ alb: 0xa9aeb1, flood: 0.5 }), trim = this.mat({ alb: 0xcbcbc6, flood: 1, side: THREE.DoubleSide });
    const skyl = this.mat({ alb: 0x3b4f58, glass: 1, emissive: 0x6b5a40, emissiveIntensity: 0 }); this.winMats.push(skyl);
    const A = { granite: new Acc(), stone: new Acc(), white: new Acc(), fin: new Acc(), sky: new Acc(), beam: new Acc() };
    // ---- 基座：勒腳與柱列（沿圓角矩形外框，外法線 = 切線轉 90°）
    const ol = podiumOutline(), N = ol.length - 1;
    let arc = 0, next = 6;
    for (let i = 0; i < N; i++) {
      const a = ol[i], b = ol[i + 1], L = Math.hypot(b.x - a.x, b.z - a.z); if (L < 1e-3) continue;
      const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L;
      // 外框是逆時針（從上看，x 東 z 南）：外法線 = (tz, −tx) 或相反；取指向外側的那一個
      let nx = -tz, nz = tx; if (nx * (a.x + b.x) + nz * (a.z + b.z) < 0) { nx = -nx; nz = -nz; }
      const ttx = nz, ttz = -nx;      // Acc.box 的 t：轉 90° 後要等於外法線
      const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
      A.granite.box(mx + nx * 0.15, 0.2, mz + nz * 0.15, L / 2 + 0.02, 1.0, 0.2, ttx, ttz);
      while (next <= arc + L) {
        const t = next - arc, px = a.x + tx * t, pz = a.z + tz * t;
        next += 12;
        if (pz < -70 && px > -71 && px < 78) continue;      // 正面入口玻璃、招牌那一段
        A.stone.box(px + nx * 0.225, (PH - 0.6) / 2 + 0.6, pz + nz * 0.225, 0.7, (PH - 0.6) / 2, 0.225, ttx, ttz);
      }
      arc += L;
    }
    const [MAIN, WEST, EAST, FRONT] = M3_WINGS;
    const q = { x: 0, z: 0, nx: 0, nz: 0 }, q2 = { x: 0, z: 0, nx: 0, nz: 0 };
    // ---- 圓廳的垂直鰭／壁柱：沿圓廳牆（drumPts 同一條線）每 step 公尺一片，頂端到屋頂底面下 0.3 m
    const fins = (w: M3Wing, k: number, step: number, depth: number, half: number, acc: Acc) => {
      const pts = drumPts(w, k, 720); let s = 0, nxt = step / 2;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1], L = Math.hypot(b.x - a.x, b.z - a.z); if (L < 1e-4) continue;
        if (s + L >= nxt) {
          const t = (nxt - s) / L, px = a.x + (b.x - a.x) * t, pz = a.z + (b.z - a.z) * t, top = a.top + (b.top - a.top) * t - 0.3;
          let nx = (b.z - a.z) / L, nz = -(b.x - a.x) / L;
          const cx = px - w.cx, cz = pz - w.cz; if (nx * cx + nz * cz < 0) { nx = -nx; nz = -nz; }
          if (top - PH > 2) acc.box(px + nx * depth / 2, (PH + top) / 2, pz + nz * depth / 2, half, (top - PH) / 2, depth / 2, nz, -nx, true);
          nxt += step;
        }
        s += L;
      }
    };
    fins(MAIN, 0.78, 4.5, 0.9, 0.18, A.fin);
    fins(EAST, 0.78, 4.5, 0.9, 0.18, A.fin);
    fins(WEST, 0.8, 9, 0.6, 0.6, A.stone);
    // ---- 屋頂底面的放射狀鋼梁（rr 0.8 → 0.985，貼著底面往下 1.2 m；梁的底面、兩側）
    const beams = (w: M3Wing, n: number) => {
      const NS = 8;
      for (let j = 0; j < n; j++) {
        const th = (j + 0.5) / n * Math.PI * 2;
        for (let k = 0; k < NS; k++) {
          const r0 = 0.8 + 0.185 * k / NS, r1 = 0.8 + 0.185 * (k + 1) / NS;
          wingPt(w, r0, th, q); const y0 = w.top(q.nx, q.nz) - m3WingThick(r0) + 0.05; const x0 = q.x, z0 = q.z;
          wingPt(w, r1, th, q2); const y1 = w.top(q2.nx, q2.nz) - m3WingThick(r1) + 0.05;
          const dx = q2.x - x0, dz = q2.z - z0, L = Math.hypot(dx, dz) || 1, sx = -dz / L * 0.3, sz = dx / L * 0.3, D = 1.2;
          const a = [x0 - sx, y0, z0 - sz], b = [q2.x - sx, y1, q2.z - sz], c = [q2.x + sx, y1, q2.z + sz], d = [x0 + sx, y0, z0 + sz];
          const lo = (p: number[]) => [p[0], p[1] - D, p[2]];
          A.beam.quad(lo(a), lo(b), lo(c), lo(d), [0, -1, 0], L / 12, 0.05);
          A.beam.quad(a, b, lo(b), lo(a), [-sx / 0.3, 0, -sz / 0.3], L / 12, D / 9);
          A.beam.quad(lo(d), lo(c), c, d, [sx / 0.3, 0, sz / 0.3], L / 12, D / 9);
        }
      }
    };
    beams(MAIN, 56); beams(WEST, 44); beams(EAST, 40); beams(FRONT, 40);
    // ---- 屋頂天窗：沿翼的長軸（主翼南北、側翼東西），寬 ±hw（正規化），離屋面 0.25 m；白色窗框（兩側各一條 0.5 m 寬、高 0.45 m 的框）
    const skylight = (w: M3Wing, alongX: boolean, a0: number, a1: number, hw: number) => {
      const NS = 28, P = (al: number, cr: number, dy: number) => { const nx = alongX ? al : cr, nz = alongX ? cr : al; m3WingXZ(w, nx, nz, q); return [q.x, w.top(nx, nz) + dy, q.z]; };
      for (let k = 0; k < NS; k++) {
        const u0 = a0 + (a1 - a0) * k / NS, u1 = a0 + (a1 - a0) * (k + 1) / NS;
        const g = [P(u0, -hw, 0.25), P(u1, -hw, 0.25), P(u1, hw, 0.25), P(u0, hw, 0.25)];
        const e1 = [g[1][0] - g[0][0], g[1][1] - g[0][1], g[1][2] - g[0][2]], e2 = [g[3][0] - g[0][0], g[3][1] - g[0][1], g[3][2] - g[0][2]];
        let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]; if (n[1] < 0) { n = n.map((v) => -v); [g[1], g[3]] = [g[3], g[1]]; }
        const nl = Math.hypot(n[0], n[1], n[2]); n = n.map((v) => v / nl);
        A.sky.quad(g[0], g[1], g[2], g[3], n, Math.hypot(...e1) / 3, Math.hypot(...e2) / 3);
        for (const sg of [-1, 1]) {
          const o = sg * hw, o2 = sg * (hw + 0.5 / (alongX ? w.azN : w.ax));
          const f = [P(u0, o, 0.45), P(u1, o, 0.45), P(u1, o2, 0.45), P(u0, o2, 0.45)];
          A.white.quad(sg > 0 ? f[0] : f[3], sg > 0 ? f[1] : f[2], sg > 0 ? f[2] : f[1], sg > 0 ? f[3] : f[0], n, 1, 1);
          const s0 = [P(u0, o, 0), P(u1, o, 0), P(u1, o, 0.45), P(u0, o, 0.45)];
          A.white.quad(s0[0], s0[1], s0[2], s0[3], [0, 0, 0], 1, 1);
        }
      }
    };
    skylight(MAIN, false, -0.82, 0.72, 0.05);
    skylight(WEST, true, -0.78, 0.62, 0.07);
    skylight(EAST, true, -0.6, 0.78, 0.08);
    // ---- 雨遮翼柱頂的柱帽
    for (let i = 0; i < 7; i++) {
      wingPt(FRONT, 0.86, Math.PI * (1.08 + 0.84 * i / 6), q);
      const top = FRONT.top(q.nx, q.nz) - m3WingThick(0.86);
      A.white.box(q.x, top - 0.6, q.z, 1.3, 0.6, 1.3, 1, 0, true);
    }
    void fascia;
    const put = (acc: Acc, m: THREE.Material, name: string) => {
      const g = acc.geo(); if (!g) return;
      const me = new THREE.Mesh(g, m); me.name = name; me.castShadow = me.receiveShadow = true; R.add(me); this.near.push(me);
    };
    put(A.granite, granite, 'confPlinth'); put(A.stone, stone, 'confColumns'); put(A.fin, fin, 'confFins');
    put(A.beam, white, 'confBeams'); put(A.sky, skyl, 'confSkylight'); put(A.white, trim, 'confTrim');
  }

  begin(sim: Sim) {
    // 第 45.42 版（導演回報 45.39「會議中心不見了」）：原本只有任務模式（有 HasturDirector）才畫，地圖預覽、自由飛行出擊時整棟不見；
    //   會議中心是第三關地圖上的建築，改成只要是第三關就畫（沒有任務時不會受損）
    this.active = !!sim.m3 || terrainMap() === 'D03';
    this.root.visible = this.active;
    if (!this.active) return;
    if (!this.root.children.length) this.build();
    const gy = groundHeight(M3_CENTER.x, M3_CENTER.z);
    this.root.position.set(M3_CENTER.x, gy, M3_CENTER.z);
    this.root.rotation.y = -M3_CENTER_YAW; this.root.rotation.x = this.root.rotation.z = 0; this.root.scale.set(1, BLD_HK, 1);      // 47.20（導演：建築高度全都配合地形倍率）：整棟高度 × BLD_HK（m3CenterTop 的碰撞同一個倍率）
    this.uDim.value = 1; this.uBaseY.value = gy;
    this.slot = sim.centerSlot; this.uSc.value = 0;
  }

  clear() { this.active = false; this.root.visible = false; }

  update(sim: Sim, dt: number, cam: THREE.Vector3) {
    if (!this.active) return;
    const far = this.root.position.distanceToSquared(cam) > 45000 * 45000;
    this.root.visible = !far && !(this.slot >= 0 && DESTRUCT.nuked[this.slot]);      // 45.97：核爆全毀範圍內＝汽化（原本壓扁的殘骸浮在彈坑上）
    // 46.54：近景細部與高面數屋頂只在 2.5 km 內（2.7 km 才換回遠景，避免在邊界來回切換）
    { const d2 = this.root.position.distanceToSquared(cam), lf = this.lodFar ? d2 > 2300 * 2300 : d2 > 2700 * 2700;
      if (lf !== this.lodFar) { this.lodFar = lf; for (const o of this.near) o.visible = !lf; for (const o of this.far) o.visible = lf; } }
    // 45.44：飛彈發數（DESTRUCT，任何模式）與任務耐久（HasturDirector）取較重的那個；打塌（10 發）時整棟壓扁成瓦礫堆
    const sc = this.slot >= 0 ? DESTRUCT.data[this.slot * 2 + 1] / 255 : 0, ck = this.slot >= 0 ? DESTRUCT.K(this.slot) : 0;
    const dmg = Math.max(sim.m3 ? 1 - sim.m3.centerFrac : 0, sc, ck);
    this.uSc.value = Math.min(1, Math.max(sc, ck, sim.m3 ? (1 - sim.m3.centerFrac) * 0.8 : 0));
    this.root.scale.y = BLD_HK * (1 - 0.86 * ck);
    this.root.rotation.z = 0.035 * ck; this.root.rotation.x = -0.02 * ck;
    // 受損：整體變暗一點（煙燻）；依損傷比例逐一冒煙起火
    this.uDim.value = 1 - 0.4 * Math.min(1, dmg * 1.2);
    const lamp = U_D3LAMP.value, ei = 1.4 * lamp * (1 - Math.min(1, dmg * 1.5));      // 45.42：夜間燈火通明；受損越重越暗（46.52：白天 0.12 → 0、夜裡 2.2 → 1.4，不經色調對應）
    for (const m of this.winMats) m.emissiveIntensity = ei;
    if (dt <= 0) return;
    if (this.slot >= 0 && DESTRUCT.nuked[this.slot]) return;      // 45.97：核爆全毀範圍內＝汽化，不冒煙（之前爆心旁一團黑煙柱）
    for (const f of this.fires) {
      if (dmg < f.at) continue;
      _p.copy(f.p); _p.y *= this.root.scale.y; _p.applyAxisAngle(THREE.Object3D.DEFAULT_UP, -M3_CENTER_YAW).add(this.root.position);
      this.fx.smokeColumn(_p, f.size, dt, Math.min(1, (dmg - f.at) * 4 + 0.35), !SMOKE_AB.old);
    }
  }
}
