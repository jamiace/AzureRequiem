import * as THREE from 'three';
import sportsBin from '../../assets/terrain/lazy/d03_sports.bin';
import { d03GroundY } from './d03Ground';
import { terrainHeightSigned, visualHeight } from '../world/terrain';
import { setSportsMask } from '../world/d03SportsMask';
import { perfRun } from '../world/perfLog';
import { burnGroundPatch } from '../world/treeBurn';
import { D03_SAT_ONLY_GLSL, d03SatUniforms } from './d03Tex';
import { photoTexelAt, R_FADE, Q_FADE } from './d03PhotoStream';

/**
 * 46.14（導演：福和國中、永和國中的建築跟操場要做出來）：大台北本體所有運動場的地面。
 *   資料：tools/d03_detail/sports.py（Overture land_use：OSM 跑道、球場、遊樂場、校園；water：游泳池），本體約 6,100 塊。
 *   每塊用多邊形本身三角化（照實際形狀），地面高度逐點取畫面上的地形，著色器依種類畫線：
 *     跑道（紅色 PU、白色分道線、終點線、內圈人工草皮＋足球線）、籃球（PU 球場、禁區、三分線、中圈）、網球、排球、羽球、
 *     足球/草地（割草條紋、禁區、中圈）、棒壘球（紅土內野、壘線）、遊樂場（彩色地墊）、游泳池（水道線）、溜冰場、校園鋪面（磚面）。
 *   線寬以真實公尺計（遊戲 ×2），遠處依像素寬度淡掉避免閃爍。
 *   2.4 km 一塊，鏡頭 7 km 內分幀建立。
 */
const CH = 2400, R_VIS = 7000, R_DROP = 9000, SUB = 20;
const EDGE_CAP = 40;      // 46.89：邊界距離只需要到淡入寬度（真實公尺）
interface SF { kind: number; cx: number; cz: number; ca: number; sa: number; hl: number; hw: number; p: [number, number, number]; layer: number; rings: Float32Array[] }
let LOAD: Promise<SF[] | null> | null = null;
export function loadSports(): Promise<SF[] | null> {
  if (LOAD) return LOAD;
  LOAD = (async () => {
    const src = sportsBin as unknown;
    if (typeof DecompressionStream !== 'function') return null;
    const st = src instanceof Uint8Array ? new Blob([src]).stream() : (await fetch(String(src))).body;
    if (!st) return null;
    const b = await new Response(st.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const dv = new DataView(b);
    if (dv.getUint32(0, true) !== 0x31535a41) throw new Error('d03_sports 格式不符');
    const n = dv.getInt32(4, true), out: SF[] = [];
    let o = 8;
    for (let i = 0; i < n; i++) {
      const f = (k: number) => dv.getFloat32(o + k * 4, true);
      const s: SF = { kind: f(0), cx: f(2), cz: f(3), ca: f(4), sa: f(5), hl: f(6), hw: f(7), p: [f(8), f(9), f(10)], layer: f(11), rings: [] };
      const nr = f(1); o += 48;
      for (let r = 0; r < nr; r++) { const np = dv.getInt32(o, true); o += 4; s.rings.push(new Float32Array(b.slice(o, o + np * 8))); o += np * 8; }
      out.push(s);
    }
    await setSportsMask(out);      // 46.15：分幀
    return out;
  })().catch((e) => { console.warn('[d03] 運動場讀取失敗', e); return null; });
  return LOAD;
}

const FRAG_HEAD = `varying vec4 vS; varying vec4 vK; varying vec3 vSW; varying vec3 vSE;
float sHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float sNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(sHash(i), sHash(i + vec2(1.0, 0.0)), f.x), mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), f.x), f.y); }
float sPx; float sLineK = 0.92;
// 距離 d 處、寬 w（真實公尺）的線；比像素細時變淡而不是閃
float sL(float d, float w) { float fw = max(sPx, 1e-4); return clamp((max(w, fw) * 0.5 - abs(d)) / fw + 0.5, 0.0, 1.0) * min(1.0, w / fw); }
float sBox(vec2 p, vec2 h) { vec2 q = abs(p) - h; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); }
float sIn(float d) { return clamp(0.5 - d / max(sPx, 1e-4), 0.0, 1.0); }
// 依球場尺寸 (cl, cw) 把多邊形鋪成 nL × nW 面（大塊多面球場），回傳單面局部座標
vec2 sTile(vec2 p, vec2 h, vec2 c) { vec2 n = max(vec2(1.0), floor(h * 2.0 / c + 0.3)); vec2 t = h * 2.0 / n; return mod(p + h, t) - t * 0.5; }
`;

/** 46.89：程序花樣改成函式：px＝濾波寬度（真實公尺）。同一點用螢幕像素與航照像素各算一次，兩者的比值就是「比航照更細的細節」 */
const FRAG_COL = `
vec3 sportsCol(float px) {
  vec2 p = vS.xy; vec2 h = vS.zw; float kind = vK.x;
  sPx = px;
  float n1 = sNoise(vSW.xz * 0.3) * 0.5 + sNoise(vSW.xz * 0.05) * 0.5;
  vec3 c = vec3(0.4); vec3 W = vec3(0.92, 0.92, 0.9); float m = 0.0;
  if (kind < 0.5) {
    // 跑道：外框是兩直道＋兩半圓（取最小外接矩形），跑道寬 B（有內洞時由資料算，否則依大小 6～8 道）
    float R = h.y, Sx = max(0.0, h.x - h.y);
    float sd = abs(p.x) <= Sx ? abs(p.y) - R : length(vec2(abs(p.x) - Sx, p.y)) - R;
    float B = vK.y > 0.5 ? vK.y : clamp(R * 0.24, 4.2, 9.9);
    float nl = min(8.0, max(3.0, floor((B - 0.5) / 1.22)));
    if (sd > -B) {
      c = vec3(0.62, 0.21, 0.15) * (0.88 + 0.22 * n1);
      float q = -sd - 0.3; float k = q / 1.22;
      m = max(m, sL((fract(k + 0.5) - 0.5) * 1.22, 0.05) * step(-0.1, q) * step(k, nl + 0.2));
      m = max(m, sL(p.x - Sx * 0.55, 0.05) * step(p.y, 0.0) * step(abs(p.x), Sx));           // 終點線（下側直道）
      m = max(m, sL(sd, 0.08));
    } else {
      // 內圈：人工草皮、割草條紋；沒有獨立球場資料時畫足球線
      c = vec3(0.20, 0.42, 0.16) * (0.85 + 0.2 * n1) * (0.94 + 0.06 * step(0.5, fract(p.x / 6.0)));
      if (vK.z < 0.5) {
        vec2 fh = vec2(Sx + (R - B) * 0.25, R - B - 1.5);
        if (fh.x > 15.0 && fh.y > 9.0) {
          float sc = clamp(fh.y / 34.0, 0.35, 1.0);
          m = max(m, sL(sBox(p, fh), 0.1)); m = max(m, sL(p.x, 0.1) * step(abs(p.y), fh.y));
          m = max(m, sL(length(p) - 9.15 * sc, 0.1));
          m = max(m, sL(sBox(vec2(abs(p.x) - fh.x + 8.25 * sc, p.y), vec2(8.25 * sc, 20.15 * sc)), 0.1));
          m = max(m, sL(sBox(vec2(abs(p.x) - fh.x + 2.75 * sc, p.y), vec2(2.75 * sc, 9.15 * sc)), 0.1));
        }
      }
    }
  } else if (kind < 1.5) {
    // 足球/草地：割草條紋、邊線內縮 1.5 m、中線、中圈、大小禁區（小球場等比縮小）
    c = vec3(0.24, 0.44, 0.17) * (0.85 + 0.2 * n1) * (0.93 + 0.07 * step(0.5, fract(p.x / 5.5)));
    vec2 fh = h - 1.5; float sc = clamp(fh.y / 34.0, 0.3, 1.0);
    m = max(m, sL(sBox(p, fh), 0.12)); m = max(m, sL(p.x, 0.12) * step(abs(p.y), fh.y));
    m = max(m, sL(length(p) - 9.15 * sc, 0.12));
    m = max(m, sL(sBox(vec2(abs(p.x) - fh.x + 8.25 * sc, p.y), vec2(8.25 * sc, 20.15 * sc)), 0.12));
    m = max(m, sL(sBox(vec2(abs(p.x) - fh.x + 2.75 * sc, p.y), vec2(2.75 * sc, 9.15 * sc)), 0.12));
  } else if (kind < 2.5) {
    // 籃球：台灣學校常見的綠色 PU、紅色禁區與外框；28 × 15 m，多面時依大小鋪排
    vec2 q = sTile(p, h, vec2(31.0, 18.0));
    vec2 ch = vec2(14.0, 7.5); vec2 qa = vec2(abs(q.x), q.y);
    c = vec3(0.18, 0.40, 0.30);
    float key = sBox(vec2(qa.x - (14.0 - 2.9), q.y), vec2(2.9, 2.45));
    c = mix(c, vec3(0.55, 0.22, 0.17), sIn(key));
    c = mix(c, vec3(0.55, 0.22, 0.17), sIn(length(q) - 1.8));
    c = mix(vec3(0.42, 0.24, 0.20), c, sIn(sBox(q, ch)));
    c *= 0.9 + 0.15 * n1;
    m = max(m, sL(sBox(q, ch), 0.05)); m = max(m, sL(q.x, 0.05) * step(abs(q.y), 7.5));
    m = max(m, sL(length(q) - 1.8, 0.05)); m = max(m, sL(key, 0.05));
    m = max(m, sL(length(vec2(qa.x - (14.0 - 5.8), q.y)) - 1.8, 0.05) * step(qa.x, 14.0 - 5.8));
    vec2 bk = vec2(qa.x - (14.0 - 1.575), q.y);
    float arc = length(bk) - 6.75;
    m = max(m, sL(arc, 0.05) * step(abs(q.y), 6.6) * step(bk.x, 0.0));
    m = max(m, sL(abs(q.y) - 6.6, 0.05) * step(14.0 - 2.99, qa.x) * step(qa.x, 14.0));
  } else if (kind < 3.5) {
    // 網球：雙打 23.77 × 10.97 m；內場藍、外場綠；多面鋪排（含緩衝區 36 × 18 m）
    vec2 q = sTile(p, h, vec2(34.0, 17.0));
    c = mix(vec3(0.20, 0.42, 0.30), vec3(0.17, 0.30, 0.50), sIn(sBox(q, vec2(11.885, 5.485))));
    c *= 0.9 + 0.15 * n1;
    m = max(m, sL(sBox(q, vec2(11.885, 5.485)), 0.05)); m = max(m, sL(abs(q.y) - 4.115, 0.05) * step(abs(q.x), 11.885));
    m = max(m, sL(abs(q.x) - 6.40, 0.05) * step(abs(q.y), 4.115)); m = max(m, sL(q.y, 0.05) * step(abs(q.x), 6.40));
    m = max(m, sL(abs(q.x) - 11.885, 0.1) * step(abs(q.y), 0.15));
    c = mix(c, vec3(0.08), sL(q.x, 0.12) * step(abs(q.y), 6.4) * 0.8);       // 球網
  } else if (kind < 4.5 || (kind > 9.5 && kind < 10.5)) {
    // 排球 18 × 9（黃褐內場、藍綠外場）；羽球 13.4 × 6.1（綠）
    bool vb = kind < 4.5;
    vec2 ch = vb ? vec2(9.0, 4.5) : vec2(6.7, 3.05);
    vec2 q = sTile(p, h, vb ? vec2(24.0, 15.0) : vec2(17.0, 9.0));
    c = mix(vec3(0.20, 0.36, 0.40), vb ? vec3(0.66, 0.44, 0.24) : vec3(0.22, 0.44, 0.32), sIn(sBox(q, ch)));
    c *= 0.9 + 0.15 * n1;
    m = max(m, sL(sBox(q, ch), 0.05)); m = max(m, sL(q.x, 0.05) * step(abs(q.y), ch.y));
    if (vb) m = max(m, sL(abs(q.x) - 3.0, 0.05) * step(abs(q.y), ch.y));
    else { m = max(m, sL(abs(q.x) - 1.98, 0.04) * step(abs(q.y), ch.y)); m = max(m, sL(q.y, 0.04) * step(1.98, abs(q.x))); m = max(m, sL(abs(q.y) - 2.59, 0.04) * step(abs(q.x), ch.x)); }
    c = mix(c, vec3(0.1), sL(q.x, 0.1) * 0.7);
  } else if (kind < 5.5) {
    // 棒壘球：本壘在 (p1, p2)，朝 p3 方向；紅土內野（投手丘中心 18.4 m、半徑 29 m 的扇形）、草地內野方塊、壘線
    vec2 hp = vK.yz; float a = vK.w; vec2 dir = vec2(cos(a), sin(a));
    vec2 r = p - hp; vec2 l = vec2(dot(r, dir), dot(r, vec2(-dir.y, dir.x)));
    float sc = clamp(min(h.x, h.y) / 45.0, 0.45, 1.0);
    c = vec3(0.24, 0.45, 0.17) * (0.85 + 0.2 * n1) * (0.94 + 0.06 * step(0.5, fract(length(r) / 6.0)));
    vec3 dirt = vec3(0.58, 0.38, 0.24) * (0.9 + 0.15 * n1);
    float fan = step(abs(l.y), l.x + 0.5);
    float inf = sIn(length(l - vec2(18.4 * sc, 0.0)) - 29.0 * sc) * fan;
    c = mix(c, dirt, inf);
    vec2 dm = vec2((l.x + l.y) / 1.41421, (l.x - l.y) / 1.41421);            // 鑽石座標（兩條壘線為軸）
    float grassIn = sIn(max(abs(dm.x - 13.7 * sc), abs(dm.y - 13.7 * sc)) - 11.6 * sc);
    c = mix(c, vec3(0.24, 0.45, 0.17) * (0.88 + 0.2 * n1), grassIn * fan);
    c = mix(c, dirt, sIn(length(l - vec2(18.4 * sc, 0.0)) - 2.7 * sc));      // 投手丘
    c = mix(c, dirt, sIn(length(l) - 4.0 * sc));                               // 本壘區
    m = max(m, sL(abs(l.y) - l.x, 0.08 * 1.41421) * step(0.0, l.x) * step(abs(l.y), 120.0));   // 壘線
  } else if (kind < 6.5) {
    // 遊樂場：彩色安全地墊（1 m 方塊、隨機色塊）
    vec2 cell = floor(vSW.xz / 2.0 / 3.0);
    float hsh = sHash(cell);
    c = hsh < 0.35 ? vec3(0.62, 0.24, 0.18) : hsh < 0.6 ? vec3(0.22, 0.46, 0.26) : hsh < 0.8 ? vec3(0.22, 0.38, 0.62) : vec3(0.75, 0.58, 0.22);
    c *= 0.82 + 0.2 * n1;
  } else if (kind < 7.5) {
    // 游泳池：池邊白色磁磚 0.6 m、水藍色、深藍水道線（2.5 m 一道）
    c = vec3(0.16, 0.50, 0.66) * (0.92 + 0.1 * n1);
    float lane = sL((fract(p.y / 2.5 + 0.5) - 0.5) * 2.5, 0.25) * step(abs(p.x), h.x - 2.0);
    c = mix(c, vec3(0.05, 0.16, 0.42), lane * 0.85);
    c = mix(vec3(0.82, 0.82, 0.78), c, sIn(sBox(p, h - 0.6)));
  } else if (kind < 8.5) {
    // 一般硬地球場：灰綠 PU、邊線
    c = vec3(0.26, 0.40, 0.34) * (0.88 + 0.18 * n1);
    m = max(m, sL(sBox(p, h - 1.0), 0.06));
  } else if (kind < 9.5) {
    // 溜冰場：淺灰水泥、橢圓線
    c = vec3(0.56, 0.56, 0.54) * (0.88 + 0.16 * n1);
    float R = h.y - 1.0, Sx = max(0.0, h.x - h.y);
    float sd = abs(p.x) <= Sx ? abs(p.y) - R : length(vec2(abs(p.x) - Sx, p.y)) - R;
    m = max(m, sL(sd, 0.08)); m = max(m, sL(sd + 2.5, 0.08));
  } else if (kind < 11.5) {
    // 校園鋪面：淺色地磚（0.5 m 縫，遠處淡掉）
    c = vec3(0.54, 0.51, 0.47) * (0.86 + 0.2 * n1);
    vec2 g = abs(fract(vSW.xz / 2.0 / 1.0) - 0.5);
    c *= 1.0 - 0.12 * (1.0 - smoothstep(0.0, max(0.04, sPx), 0.5 - max(g.x, g.y))) * (1.0 - smoothstep(0.08, 0.3, sPx));
  } else if (kind < 12.5) {
    // 排水渠（中港大排）：中間水面（暗綠、水紋），兩側 3 m 混凝土護岸（斜面上的橫向接縫、頂上一條深色壓頂）
    float av = abs(p.y);
    vec3 water = vec3(0.13, 0.20, 0.17) * (0.8 + 0.35 * sNoise(vSW.xz * vec2(0.08, 0.5) + vec2(0.0, n1 * 3.0)));
    float bw = min(3.0, h.y * 0.28); float bank = smoothstep(h.y - bw - 0.05, h.y - bw + 0.05, av);
    vec3 conc = vec3(0.55, 0.55, 0.52) * (0.85 + 0.2 * n1) * (1.0 - 0.15 * sL(fract(vSW.x * 0.05 + vSW.z * 0.05) - 0.5, 0.02));
    conc = mix(conc, vec3(0.32, 0.32, 0.30), sL(av - (h.y - bw * 0.15), bw * 0.3));
    conc *= mix(0.75, 1.0, smoothstep(h.y - bw, h.y - bw * 0.2, av));
    c = mix(water, conc, bank);
  } else if (kind < 13.5) {
    // 堤防之間的草地（中港大排）：雜草顏色深淺不一、割草條紋
    c = vec3(0.27, 0.42, 0.17) * (0.78 + 0.32 * n1) * (0.95 + 0.05 * step(0.5, fract(p.x / 4.0)));
  } else {
    // 屋頂太陽能板（五股工商展覽中心）：深藍板面（1 × 2 m）、鋁框縫、每 12 m 一條走道，板面帶一點天空反光
    vec2 q = vec2(p.x, p.y);
    float aisle = step(fract(q.y / 12.6), 2.1 / 12.6 * 0.5);
    c = vec3(0.10, 0.13, 0.22) * (0.85 + 0.25 * sNoise(vSW.xz * 0.02));
    float frame = max(sL((fract(q.y / 2.1 + 0.5) - 0.5) * 2.1, 0.06), sL((fract(q.x / 1.05 + 0.5) - 0.5) * 1.05, 0.04)) * (1.0 - smoothstep(0.05, 0.25, sPx));
    c = mix(c, vec3(0.55, 0.57, 0.6), frame * 0.7);
    c = mix(c, vec3(0.45, 0.45, 0.43) * (0.9 + 0.15 * n1), aisle);
    c = mix(vec3(0.5, 0.5, 0.48), c, sIn(sBox(p, h - 1.0)));
  }
  c = mix(c, W, clamp(m, 0.0, 1.0) * sLineK);
  return c;
}
`;

/**
 * 46.89（導演：空中看下來，操場類的東西太清晰，質感和周圍的航拍貼圖差很大，要修整、避免明顯看見品質與風格的差異）：
 *   底色改成「這一點的航照」（d3Sat：和底下的地形取同一個顏色、同一級清晰度、同一個 mipmap），程序花樣只用來加「比航照更細」的細節：
 *     cF＝依螢幕像素濾波的花樣、cC＝依航照像素（× RES_K）濾波的花樣，顏色 = 航照 × clamp(cF ÷ cC)。
 *     螢幕像素比航照像素粗時 cF＝cC，比值 1：畫出來就是航照本身（高空看不到任何差別），這時整塊也淡成透明，直接看到底下的地形。
 *     近看（像素比航照細）才多出白線、球場邊界等航照裡模糊掉的東西，亮度、彩度、色調都跟著航照（白線只是航照亮一點，不是純白）。
 *   航照的清晰度：0.5 m 區／z17 等級來自每個頂點的 aE.yz（photoTexelAt），再依鏡頭距離換成較粗的一級（同 d3Photo18／d3Photo17 的淡出）；
 *     這一點只有 10 m 衛星底色（航照還沒讀到、範圍外）時用 SAT_RES。
 *   邊緣：aE.x＝離多邊形邊界的距離（真實公尺），在 max(FE_MIN, 清晰度 × FE_K) 內淡入，沒有硬邊（材質改成半透明、仍寫深度，留在一般圖層）。
 *   近看加一層很細的顆粒（GR_AMP），航照放大後是平滑的，避免近處一片太乾淨。
 *   沒有衛星底色（uD3G.y = 0，只在讀取前）：照舊畫程序顏色，但降彩度、白線淡一些。
 *   核爆焦土（burnGroundPatch）照樣接在後面，作用在這個顏色上；底下的地形也一樣燒焦，淡入的邊緣看不出差別。
 */
const RES_K = 1.5;          // 【提案】航照實際清晰度 ≈ 像素 × 1.5（雙線性內插、壓縮）
const SAT_RES = 12;         // 【提案】只有衛星底色時當作 12 m（Sentinel-2 10 m，遊戲裡一個像素約 8 m）
const DET_K = 0.85;         // 【提案】細節比值的強度
const RAT_LO = 0.6, RAT_HI = 1.5;      // 【提案】細節比值的上下限（白線最多比航照亮 1.5 倍）
const FE_MIN = 1.5, FE_K = 1.5;        // 【提案】邊緣淡入寬度：至少 1.5 m，或航照清晰度 × 1.5
const GR_AMP = 0.07;        // 【提案】近看顆粒的強度（±7%），像素小於 0.25 m 才有
const f1 = (v: number) => v.toFixed(2);
const FRAG_BODY = `
{
  float pxS = max(max(fwidth(vS.x), fwidth(vS.y)), 1e-4);
  float dcS = length(vSW.xz - cameraPosition.xz);
  float rP = mix(vSE.y, vSE.z, smoothstep(${f1(R_FADE - 700)}, ${f1(R_FADE)}, dcS));
  rP = mix(rP, max(rP, 4.0), smoothstep(${f1(Q_FADE - 2000)}, ${f1(Q_FADE)}, dcS));
  d3PhK = 0.0;
  bool hasSat = uD3G.y > 0.5;
  vec3 base = hasSat ? d3Sat(vSW.xz) : vec3(0.0);
  float rE = mix(${f1(SAT_RES)}, rP, d3PhK) * ${f1(RES_K)};
  sLineK = hasSat ? 0.92 : 0.55;
  vec3 cF = sportsCol(pxS);
  vec3 cC = sportsCol(max(pxS, rE));
  float gr = (sNoise(vSW.xz * 1.37) + sNoise(vSW.xz * 2.71 + 17.3) - 1.0) * ${f1(GR_AMP)} * (1.0 - smoothstep(0.1, 0.25, pxS));
  vec3 rat = mix(vec3(1.0), clamp((cF + 0.02) / (cC + 0.02), vec3(${f1(RAT_LO)}), vec3(${f1(RAT_HI)})), ${f1(DET_K)}) * (1.0 + gr);
  vec3 col; float aS;
  if (hasSat) { col = base * rat; aS = 1.0 - smoothstep(0.5, 1.0, pxS / rE); }
  else { float lu = dot(cF, vec3(0.3, 0.55, 0.15)); col = mix(vec3(lu), cF, 0.7) * (1.0 + gr); aS = 1.0; }
  aS *= smoothstep(0.0, max(${f1(FE_MIN)}, rE * ${f1(FE_K)}), vSE.x);
  diffuseColor.rgb *= col;
  diffuseColor.a *= aS;
}`;

export class SportsFields03 {
  group = new THREE.Group();
  private mats: THREE.MeshLambertMaterial[] = [];
  private feats: SF[] | null = null;
  private chunks = new Map<number, SF[]>();
  private meshes = new Map<number, THREE.Object3D | null>();
  private loading = false;
  constructor(prep: (m: THREE.Material) => void) {
    this.group.name = 'sports03';
    for (let layer = 0; layer < 3; layer++) {
      // 46.89：半透明（邊緣、高空淡成底下的地形）但仍寫深度：不會被 VolumetricSky.adopt 搬到特效圖層，照舊在雲之前畫
      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, depthWrite: true, polygonOffset: true, polygonOffsetFactor: -2 - layer, polygonOffsetUnits: -4 - layer * 3 });
      mat.onBeforeCompile = (sh) => {
        d03SatUniforms(sh.uniforms);
        sh.vertexShader = 'attribute vec4 aS; attribute vec4 aK; attribute vec3 aE; varying vec4 vS; varying vec4 vK; varying vec3 vSW; varying vec3 vSE;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vS = aS; vK = aK; vSE = aE; vSW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        sh.fragmentShader = D03_SAT_ONLY_GLSL + FRAG_HEAD + FRAG_COL + sh.fragmentShader.replace('#include <map_fragment>', FRAG_BODY);
        burnGroundPatch(sh);      // 46.xx：核爆焦土（world/treeBurn.ts）
      };
      mat.customProgramCacheKey = () => 'sports03';
      prep(mat);
      this.mats.push(mat);
    }
    // 預熱：地底下一個小三角形
    const g0 = new THREE.BufferGeometry();
    g0.setAttribute('position', new THREE.Float32BufferAttribute([0, -5000, 0, 1, -5000, 0, 0, -5000, 1], 3));
    g0.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g0.setAttribute('aS', new THREE.Float32BufferAttribute(new Array(12).fill(0), 4));
    g0.setAttribute('aK', new THREE.Float32BufferAttribute(new Array(12).fill(0), 4));
    g0.setAttribute('aE', new THREE.Float32BufferAttribute(new Array(9).fill(0), 3));
    for (const m of this.mats) { const w = new THREE.Mesh(g0, m); w.frustumCulled = false; w.name = 'sportsWarm'; this.group.add(w); }
  }
  private ensure() {
    if (this.feats || this.loading) return;
    this.loading = true;
    loadSports().then((f) => {
      if (!f) return;
      for (const s of f) { const k = (Math.floor(s.cx / CH) + 500) * 1000 + (Math.floor(s.cz / CH) + 500); let a = this.chunks.get(k); if (!a) this.chunks.set(k, a = []); a.push(s); }
      this.feats = f;
    });
  }
  /** 出擊前黑幕：鏡頭附近全部建好 */
  prebuild(cam: THREE.Vector3) { this.ensure(); if (this.feats) for (let i = 0; i < 400 && this.step(cam); i++); }
  update(cam: THREE.Vector3) { this.ensure(); if (this.feats) this.step(cam); }
  private step(cam: THREE.Vector3): boolean {
    const ci = Math.floor(cam.x / CH), cj = Math.floor(cam.z / CH), r = Math.ceil(R_VIS / CH);
    // 離太遠的卸掉
    for (const [k, m] of this.meshes) {
      const ix = Math.floor(k / 1000) - 500, jx = (k % 1000) - 500;
      const dx = Math.max(0, Math.abs((ix + 0.5) * CH - cam.x) - CH / 2), dz = Math.max(0, Math.abs((jx + 0.5) * CH - cam.z) - CH / 2);
      if (Math.hypot(dx, dz) > R_DROP) { if (m) { this.group.remove(m); m.traverse((o) => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose(); }); } this.meshes.delete(k); }
    }
    // 最近的一塊未建的
    let best = -1, bd = 1e18;
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      const k = (i + 500) * 1000 + (j + 500); if (this.meshes.has(k) || !this.chunks.has(k)) continue;
      const dx = Math.max(0, Math.abs((i + 0.5) * CH - cam.x) - CH / 2), dz = Math.max(0, Math.abs((j + 0.5) * CH - cam.z) - CH / 2), d = Math.hypot(dx, dz);
      if (d < R_VIS && d < bd) { bd = d; best = k; }
    }
    if (best < 0) return false;
    const list = this.chunks.get(best)!;
    // 地形 tile 還沒讀到就先不建（避免高度用錯，之後浮在空中或埋進地裡）
    if (d03GroundY(list[0].cx, list[0].cz) === null && bd > 0) { this.meshes.set(best, null); setTimeout(() => { if (this.meshes.get(best) === null) this.meshes.delete(best); }, 1500); return true; }
    const obj = perfRun('sports.chunk', () => this.build(list));
    this.meshes.set(best, obj);
    if (obj) this.group.add(obj);
    return true;
  }
  private build(list: SF[]): THREE.Object3D | null {
    const gy = (x: number, z: number) => { const b = d03GroundY(x, z); return b !== null ? b : visualHeight(terrainHeightSigned(x, z)); };
    const grp = new THREE.Group();
    for (let layer = 0; layer < 3; layer++) {
      const pos: number[] = [], S: number[] = [], K: number[] = [], E: number[] = [], idx: number[] = [];
      for (const f of list) {
        if (f.layer !== layer) continue;
        const lift = 0.5 + layer * 0.12;
        const vert = (x: number, z: number) => {
          const dx = (x - f.cx) / 2, dz = (z - f.cz) / 2;
          pos.push(x, f.kind === 14 ? f.p[0] + 0.25 : gy(x, z) + lift, z);      // 14：屋頂（屋頂高由資料給）
          S.push(dx * f.ca + dz * f.sa, -dx * f.sa + dz * f.ca, f.hl, f.hw);
          K.push(f.kind, f.p[0], f.p[1], f.p[2]);
          const tx = photoTexelAt(x, z); E.push(0, tx[0], tx[1]);      // 46.89：x（離邊界距離）等這一塊的頂點都建好再算
          return pos.length / 3 - 1;
        };
        const toV = (r: Float32Array) => { const a: THREE.Vector2[] = []; for (let k = 0; k < r.length; k += 2) a.push(new THREE.Vector2(r[k], r[k + 1])); if (THREE.ShapeUtils.isClockWise(a)) a.reverse(); return a; };
        const outer = toV(f.rings[0]);
        const holes = f.rings.slice(1).map((r) => { const h = toV(r); h.reverse(); return h; });
        let tris: number[][];
        try { tris = THREE.ShapeUtils.triangulateShape(outer, holes); } catch { continue; }
        const all = outer.concat(...holes);
        const base = pos.length / 3;
        for (const p of all) vert(p.x, p.y);
        const P = (i: number) => [pos[i * 3], pos[i * 3 + 2]];
        const memo = new Map<number, number>();
        const mid = (i: number, j: number) => { const key = i < j ? i * 1e6 + j : j * 1e6 + i; let v = memo.get(key); if (v === undefined) { const [x1, z1] = P(i), [x2, z2] = P(j); v = vert((x1 + x2) / 2, (z1 + z2) / 2); memo.set(key, v); } return v; };
        const sub = (a: number, b: number, c: number, d: number) => {
          const [ax, az] = P(a), [bx, bz] = P(b), [cx, cz] = P(c);
          const lmax = Math.max(Math.hypot(ax - bx, az - bz), Math.hypot(bx - cx, bz - cz), Math.hypot(cx - ax, cz - az));
          if (d > 6 || lmax < SUB) { idx.push(a, b, c); return; }
          const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
          sub(a, ab, ca, d + 1); sub(ab, b, bc, d + 1); sub(ca, bc, c, d + 1); sub(ab, bc, ca, d + 1);
        };
        for (const t of tris) sub(base + t[0], base + t[1], base + t[2], 0);
        // 46.89：每個頂點離多邊形邊界（外框與內洞）的距離（真實公尺，最多 EDGE_CAP），著色器邊緣淡入用。
        //   大塊校園有上萬個頂點、幾百段邊：每段先用外擴 EDGE_CAP 的方框篩掉（離得遠的段不用算）
        const C2 = EDGE_CAP * 2, seg: number[] = [];
        for (const r of f.rings) { const n = r.length / 2; for (let a = 0, b = n - 1; a < n; b = a++) seg.push(r[b * 2], r[b * 2 + 1], r[a * 2], r[a * 2 + 1]); }
        for (let v = base; v < pos.length / 3; v++) {
          const px = pos[v * 3], pz = pos[v * 3 + 2]; let d2 = C2 * C2;
          for (let k = 0; k < seg.length; k += 4) {
            const ax = seg[k], az = seg[k + 1], bx = seg[k + 2], bz = seg[k + 3];
            if (px < Math.min(ax, bx) - C2 || px > Math.max(ax, bx) + C2 || pz < Math.min(az, bz) - C2 || pz > Math.max(az, bz) + C2) continue;
            const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez;
            const t = L2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / L2)) : 0;
            const dx = px - ax - ex * t, dz = pz - az - ez * t; d2 = Math.min(d2, dx * dx + dz * dz);
          }
          E[v * 3] = Math.sqrt(d2) / 2;
        }
      }
      if (!idx.length) continue;
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
        const ny = (pos[b + 2] - pos[a + 2]) * (pos[c] - pos[a]) - (pos[b] - pos[a]) * (pos[c + 2] - pos[a + 2]);
        if (ny < 0) { const k = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = k; }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('aS', new THREE.Float32BufferAttribute(S, 4));
      g.setAttribute('aK', new THREE.Float32BufferAttribute(K, 4));
      g.setAttribute('aE', new THREE.Float32BufferAttribute(E, 3));
      const nor = new Float32Array(pos.length); for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setIndex(idx); g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, this.mats[layer]); mesh.name = 'sports03'; mesh.renderOrder = layer;
      grp.add(mesh);
    }
    return grp.children.length ? grp : null;
  }
}
