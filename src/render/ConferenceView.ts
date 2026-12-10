import * as THREE from 'three';
import type { Sim } from '../game/Sim';
import { SMOKE_AB } from './Effects';
import { Effects } from './Effects';
import { groundHeight, terrainMap } from '../world/terrain';
import { DESTRUCT, DES_SCORCH_GLSL } from '../world/destruct';
import { U_D3LAMP } from './d03Tex';
import { M3_CENTER, M3_CENTER_YAW, M3_PODIUM, M3_WINGS, m3WingThick, m3WingXZ, type M3Wing } from '../game/m3Geo';

/**
 * 國際會議中心（虛構：新北高譚市國際會議中心 NEW GOTHAM INTERNATIONAL CONVENTION CENTER，位於三重；45.36 導演指定名稱）
 *   淡水河口保衛戰的保護目標，取代三重聯合醫院的位置。程式產生的模型（不用外部檔案）。
 *   45.33：依導演給的香港會議展覽中心照片重新設計（原創造型）：
 *   白色石材圓角基座；中央大翼形屋頂（前緣上揚，封邊有長條開口）蓋住多層玻璃帷幕圓廳，玻璃外一圈圈白色水平陽台帶；
 *   西翼（白色石材圓廳、水平帶窗）與東翼（玻璃圓廳＋陽台帶）的屋頂較低、層層展開；正面入口一片低矮雨遮翼與白色細柱。
 *   全部是不透明材質（不進 FX_LAYER）；受損時整體變暗，依耐久在各片屋頂冒黑煙、起火。
 *   量體尺寸和撞擊判定共用 m3Geo 的 M3_PODIUM／M3_WINGS。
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
    const gr = a.g.createLinearGradient(0, y0, 0, y0 + fh);
    gr.addColorStop(0, '#a9d4de'); gr.addColorStop(0.4, '#4f97a8'); gr.addColorStop(1, '#1f5566');
    a.g.fillStyle = gr; a.g.fillRect(0, y0, W, fh);
    for (let c = 0; c < 4; c++) {      // 室內燈（暖色，偏下半部）
      // 45.42（導演：晚上也要燈火通明）：大部分的窗都亮著（白天整體的自發光強度跟著調低）
      if (r() < 0.88) { const k = 0.45 + r() * 0.4; b.g.fillStyle = `rgb(${Math.round(255 * k)},${Math.round(214 * k)},${Math.round(160 * k)})`; b.g.fillRect(c * pw + 4, y0 + fh * 0.3, pw - 8, fh * 0.55); }
    }
    a.g.fillStyle = '#e4e7e8'; a.g.fillRect(0, y0 + fh - 14, W, 14);      // 樓板帶
  }
  a.g.fillStyle = '#d3d9dc';
  for (let c = 0; c <= 8; c++) a.g.fillRect(c * pw / 2 - (c % 2 ? 1 : 3), 0, c % 2 ? 2 : 6, H);      // 直向窗框
  for (let f = 0; f < 2; f++) a.g.fillRect(0, f * fh + fh * 0.5, W, 2);      // 中間橫框
  return { map: tex(a.c), emi: tex(b.c) };
}

/** 白色石材牆＋水平帶窗：一格 = 24 m × 2 層樓（9 m） */
function stoneTex(seed: number) {
  const W = 512, H = 256, a = canvas(W, H), b = canvas(W, H), r = rng(seed);
  a.g.fillStyle = '#ebe7df'; a.g.fillRect(0, 0, W, H);
  for (let i = 0; i < 2500; i++) { const v = 220 + Math.floor(r() * 30); a.g.fillStyle = `rgba(${v},${v - 3},${v - 9},0.5)`; a.g.fillRect(r() * W, r() * H, 2, 2); }
  b.g.fillStyle = '#000'; b.g.fillRect(0, 0, W, H);
  const fh = H / 2;
  for (let f = 0; f < 2; f++) {
    const y = f * fh + fh * 0.42, h = fh * 0.3;
    a.g.fillStyle = '#3c4b54'; a.g.fillRect(0, y, W, h);      // 帶窗
    a.g.fillStyle = '#c9cdd0'; for (let x = 0; x < W; x += 32) a.g.fillRect(x, y, 2, h);
    for (let x = 0; x < W; x += 64) if (r() < 0.88) { const k = 0.45 + r() * 0.45; b.g.fillStyle = `rgb(${Math.round(255 * k)},${Math.round(210 * k)},${Math.round(150 * k)})`; b.g.fillRect(x + 2, y, 62, h); }
    a.g.fillStyle = 'rgba(150,145,135,0.55)'; a.g.fillRect(0, f * fh + fh - 2, W, 2);      // 石材分縫
  }
  a.g.fillStyle = 'rgba(150,145,135,0.35)'; for (let x = 0; x < W; x += 64) a.g.fillRect(x, 0, 1, H);
  return { map: tex(a.c), emi: tex(b.c) };
}

/** 屋頂金屬板：一格 20 m × 20 m，縱向板縫每 2.5 m、橫向接縫每 10 m */
function roofTex() {
  const W = 512, a = canvas(W, W);
  a.g.fillStyle = '#f1f2f3'; a.g.fillRect(0, 0, W, W);
  a.g.fillStyle = 'rgba(160,168,176,0.55)'; for (let x = 0; x < W; x += W / 8) a.g.fillRect(x, 0, 2, W);
  a.g.fillStyle = 'rgba(160,168,176,0.3)'; for (let y = 0; y < W; y += W / 2) a.g.fillRect(0, y, W, 2);
  return tex(a.c);
}

/** 屋頂封邊：白色厚邊上一排長條開口（一格 24 m） */
function fasciaTex() {
  const W = 512, H = 64, a = canvas(W, H);
  a.g.fillStyle = '#eef0f1'; a.g.fillRect(0, 0, W, H);
  a.g.fillStyle = '#3b444b'; for (let x = 0; x < W; x += W / 3) a.g.fillRect(x + 18, H * 0.34, W / 3 - 36, H * 0.3);
  a.g.fillStyle = 'rgba(140,146,152,0.7)'; a.g.fillRect(0, H - 3, W, 3);
  return tex(a.c);
}

function signTex(): THREE.CanvasTexture {
  const { c, g } = canvas(1024, 128);
  g.fillStyle = '#eceae4'; g.fillRect(0, 0, 1024, 128);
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

export class ConferenceView {
  root = new THREE.Group();
  private mats: THREE.MeshStandardMaterial[] = [];
  private base: THREE.Color[] = [];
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

  /** 45.42：有室內燈的材質（窗）：白天 0.12、夜裡（路燈亮的時段）2.2 */
  private winMats: THREE.MeshStandardMaterial[] = [];
  private winMat(o: THREE.MeshStandardMaterialParameters) { const m = this.mat(o); this.winMats.push(m); return m; }
  /** 45.44：焦黑程度（0～1；飛彈發數與任務耐久取較重的那個） */
  private uSc = { value: 0 };
  private mat(o: THREE.MeshStandardMaterialParameters) {
    const m = new THREE.MeshStandardMaterial(o);
    const uSc = this.uSc;
    m.onBeforeCompile = (sh) => {      // 45.44：焦黑損毀貼圖（和城市建築、橋共用 desScorch）
      sh.uniforms.uDesSc = uSc;
      sh.vertexShader = 'varying vec3 vCwp;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vCwp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'uniform float uDesSc; varying vec3 vCwp;\n' + DES_SCORCH_GLSL + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = desScorch(diffuseColor.rgb, uDesSc, vCwp);');
    };
    this.mats.push(m); this.base.push(m.color.clone());
    return m;
  }

  private build() {
    const R = this.root;
    const add = (geo: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0) => { const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); me.castShadow = me.receiveShadow = true; R.add(me); return me; };
    const PH = M3_PODIUM.h;
    // 材質
    const st = stoneTex(5), gl = glassTex(11), gl2 = glassTex(29);
    const stone = this.winMat({ color: 0xffffff, map: st.map, emissive: 0xffffff, emissiveMap: st.emi, emissiveIntensity: 0.12, roughness: 0.8, metalness: 0.0, side: THREE.DoubleSide });
    const glass = this.winMat({ color: 0xffffff, map: gl.map, emissive: 0xffffff, emissiveMap: gl.emi, emissiveIntensity: 0.12, roughness: 0.14, metalness: 0.35, side: THREE.DoubleSide });
    const glassB = this.winMat({ color: 0xf0f6f8, map: gl2.map, emissive: 0xffffff, emissiveMap: gl2.emi, emissiveIntensity: 0.12, roughness: 0.14, metalness: 0.35, side: THREE.DoubleSide });
    const rt = roofTex();
    const roof = this.mat({ color: 0xffffff, map: rt, roughness: 0.38, metalness: 0.45 });
    const soffit = this.mat({ color: 0xc6cbcf, map: rt, emissive: 0x3a3f44, roughness: 0.7, metalness: 0.1 });
    const fascia = this.mat({ color: 0xffffff, map: fasciaTex(), roughness: 0.45, metalness: 0.35 });
    const white = this.mat({ color: 0xf2f2ef, roughness: 0.6, metalness: 0.05 });
    const terrace = this.mat({ color: 0xbfbcb5, roughness: 0.9, metalness: 0.0 });
    const plaza = this.mat({ color: 0x9a968e, roughness: 0.95, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    const dark = this.mat({ color: 0x9aa2a8, roughness: 0.4, metalness: 0.6 });

    // 前廣場（貼地，略高於地面避免閃爍）
    const pl = add(new THREE.PlaneGeometry(260, 200), plaza, 0, 0.25, -12); pl.rotation.x = -Math.PI / 2; pl.castShadow = false;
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
    // 翼形屋頂（主翼、西翼、東翼、正面雨遮翼）
    for (const w of M3_WINGS) add(wingGeo(w), [roof, soffit, fascia]);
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
    const sg = new THREE.Mesh(new THREE.PlaneGeometry(64, 8), this.mat({ color: 0xffffff, map: signTex(), roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    sg.position.set(44, 6.5, -M3_PODIUM.d / 2 - 0.15); sg.rotation.y = Math.PI; R.add(sg);
    // 旗桿（廣場北側）
    const poleG = new THREE.CylinderGeometry(0.35, 0.45, 24, 6);
    for (let i = 0; i < 7; i++) add(poleG, dark, -50 + i * 14, 12, -98);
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
    this.root.rotation.y = -M3_CENTER_YAW; this.root.rotation.x = this.root.rotation.z = 0; this.root.scale.set(1, 1, 1);
    this.mats.forEach((m, i) => m.color.copy(this.base[i]));
    this.slot = sim.centerSlot; this.uSc.value = 0;
  }

  clear() { this.active = false; this.root.visible = false; }

  update(sim: Sim, dt: number, cam: THREE.Vector3) {
    if (!this.active) return;
    const far = this.root.position.distanceToSquared(cam) > 45000 * 45000;
    this.root.visible = !far && !(this.slot >= 0 && DESTRUCT.nuked[this.slot]);      // 45.97：核爆全毀範圍內＝汽化（原本壓扁的殘骸浮在彈坑上）
    // 45.44：飛彈發數（DESTRUCT，任何模式）與任務耐久（HasturDirector）取較重的那個；打塌（10 發）時整棟壓扁成瓦礫堆
    const sc = this.slot >= 0 ? DESTRUCT.data[this.slot * 2 + 1] / 255 : 0, ck = this.slot >= 0 ? DESTRUCT.K(this.slot) : 0;
    const dmg = Math.max(sim.m3 ? 1 - sim.m3.centerFrac : 0, sc, ck);
    this.uSc.value = Math.min(1, Math.max(sc, ck, sim.m3 ? (1 - sim.m3.centerFrac) * 0.8 : 0));
    this.root.scale.y = 1 - 0.86 * ck;
    this.root.rotation.z = 0.035 * ck; this.root.rotation.x = -0.02 * ck;
    // 受損：整體變暗一點（煙燻）；依損傷比例逐一冒煙起火
    const k = 1 - 0.4 * Math.min(1, dmg * 1.2);
    this.mats.forEach((m, i) => m.color.copy(this.base[i]).multiplyScalar(k));
    const lamp = U_D3LAMP.value, ei = (0.12 + 2.1 * lamp) * (1 - Math.min(1, dmg * 1.5));      // 45.42：夜間燈火通明；受損越重越暗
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
