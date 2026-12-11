import { COMMON } from '../data/common';
import { hudRangeM, allyHudVisible } from '../game/hudRange';
import { GROUND } from '../data/ground';
import { tunnelViewer } from '../world/tunnel';
import * as THREE from 'three';
import { STINGRAY as S2C } from '../data/stingray';
import type { Sim } from '../game/Sim';
import { WING_ORDER_LABEL } from '../game/Sim';
import type { Aircraft } from '../game/Aircraft';
import type { CameraController } from '../render/CameraController';
import { Settings } from '../core/settings';
import { DEG, clamp, headingOf } from '../core/math';
import { GUN } from '../data/weapons';
import { gunSolution } from '../combat/WeaponSystem';
import { belowStingray } from '../game/s2state';
import { HUDMAP, loadHudMap, radarXf, applyXf, blitHudMapFull, blitHudMapRadar } from './hudMap';
import { terrainHeight, lineOfSight, ARENA_HALF, ARENA_HARD, arenaDist, arenaLimits, ISLANDS, ISLAND_EXTENT, islandContours, mapContours, D03_RADAR_LEVEL, radarContourLevel, terrainMap, groundDanger } from '../world/terrain';
import type { Radio } from '../game/Radio';
import { aircraftIcon } from './Silhouette';
import { TargetLocator } from './TargetLocator';
import cerberusLogoUrl from '../../assets/ui/cerberus_logo.webp';
import lumenLogoUrl from '../../assets/ui/lumen_logo.webp';
import anzuLogoUrl from '../../assets/ui/anzu_logo.webp';
import titleCerberusUrl from '../../assets/ui/title_cerberus.webp';
import titleLumenUrl from '../../assets/ui/title_lumen.webp';
import titleAnzuUrl from '../../assets/ui/title_anzu.webp';
/** 第 43 版：演出時畫面下方的中隊徽章（腳本 cutscenes 的 logo） */
const CINE_LOGO: Record<string, { url: string; line: string; text: string; title?: string }> = {
  cerberus: { url: cerberusLogoUrl, title: titleCerberusUrl, line: '#d8262c', text: '#f4f1ec' },
  lumen: { url: lumenLogoUrl, title: titleLumenUrl, line: '#e8b95c', text: '#f1e6d6' },
  anzu: { url: anzuLogoUrl, title: titleAnzuUrl, line: '#b9bec4', text: '#eef0f2' },
};

const C = {
  hud: '#86ffb4', gnd: 'rgba(255,255,255,0.72)', dim: 'rgba(134,255,180,0.5)', tgt: '#ff6f86', radioFoe: '#ff4234',      // radioFoe：第 44.27 版（使用者指定）敵方無線電的紅色（原本和目標框同色 #ff6f86，太粉紅）
  friend: '#55d4ff', warn: '#ffd866', alert: '#ff4d5e', white: '#f2fff7',
  glow: 'rgba(40,255,130,0.85)', glowTgt: 'rgba(255,60,90,0.85)', glowFriend: 'rgba(60,190,255,0.95)',
};
/** 第 43.03 版：演出的中隊名稱用的古典襯線字體（電腦上有哪個就用哪個） */
const CINE_FONT = '"Trajan Pro","Cinzel","Palatino Linotype","Book Antiqua",Palatino,"Times New Roman","Noto Serif TC",serif';
const FONT = '"Share Tech Mono","Saira Semi Condensed","Noto Sans TC","PingFang TC","Microsoft JhengHei",monospace';
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _lead = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _n1 = new THREE.Vector3(), _n2 = new THREE.Vector3(), _hd = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
interface Proj { x: number; y: number; front: boolean; cx: number; cy: number; on: boolean }
/** 右下機體圖示：各機種的右半邊俯視輪廓（自行繪製的簡化外形） */
const SILHOUETTES: Record<string, number[]> = {
  fa18e: [0, -62, 5, -40, 8, -12, 34, 14, 34, 24, 10, 20, 9, 36, 22, 48, 22, 56, 6, 54, 4, 60],
  fa18f: [0, -62, 5, -40, 8, -12, 34, 14, 34, 24, 10, 20, 9, 36, 22, 48, 22, 56, 6, 54, 4, 60],
  f22a: [0, -62, 6, -38, 11, -12, 37, 26, 37, 35, 13, 35, 25, 50, 25, 58, 8, 56, 6, 62],
  f35c: [0, -56, 7, -34, 12, -8, 35, 16, 35, 27, 13, 27, 24, 44, 24, 52, 8, 50, 7, 58],
  f14a: [0, -64, 5, -40, 9, -14, 15, -8, 45, 22, 45, 30, 15, 24, 12, 38, 24, 50, 24, 58, 9, 56, 7, 62],
};
const COMPASS: [number, string][] = [[0, 'N'], [45, 'NE'], [90, 'E'], [135, 'SE'], [180, 'S'], [225, 'SW'], [270, 'W'], [315, 'NW']];

/**
 * CombatHUD + RadarSystem。版面參考使用者提供的參考畫面重新繪製（未使用任何原作素材）：
 * 中央方括號框＋左右空速／高度、框上方航向、左上任務資訊、左下方形雷達、右下兵裝清單與機體圖示。
 * 所有數值每幀直接讀取 Sim 的真實狀態。
 */
export class CombatHUD {
  ctx: CanvasRenderingContext2D;
  /** 俯仰刻度所在垂直面的法線（保持連續，拉過垂直時不跳） */
  private ladN = new THREE.Vector3(1, 0, 0);
  /** 目標指引三角形的淡入淡出（0～1） */
  private locator = new TargetLocator();
  /** 這一幀與上一幀的時間差（HUD 動畫用） */
  private dtHud = 1 / 60;
  w = 0; h = 0; k = 1;
  /** 第 45.90 版：畫面上有觸控按鈕（主程式每幀設定） */
  touchUI = false;
  radarIndex = 0;
  toast = ''; toastT = 0;
  private logBottom = 0;
  private band = ''; private bandT = 0; private bandKind: 'ok' | 'bad' = 'ok';
  private gVis = 0;
  private cam!: THREE.Camera;
  private blink = false;
  modules: Record<string, boolean> = { attitude: true, center: true, weapons: true, radar: true, targets: true, warnings: true, status: true, log: true };

  constructor(public canvas: HTMLCanvasElement, public settings: Settings) { this.ctx = canvas.getContext('2d')!; this.preloadCine(); }
  /**
   * 第 43.15 版（使用者：動畫模式第一次出現不能卡一下）：演出用的徽章與標題圖原本在第一次演出時才建立、才解碼，
   *   第一格畫不出來、解碼還會卡住主執行緒。現在一開始就載入並解碼，再在 HUD 畫布上畫一次 1×1（下一格就被清掉），讓瀏覽器先把圖上傳好
   */
  private preloadCine() {
    for (const [k, L] of Object.entries(CINE_LOGO)) {
      for (const [key, url] of [[k, L.url], ['t:' + k, L.title]] as [string, string | undefined][]) {
        if (!url || this.cineImg[key]) continue;
        const img = new Image(); img.decoding = 'async'; img.src = url; this.cineImg[key] = img;
        const warm = () => { try { this.ctx.drawImage(img, 0, 0, 1, 1); } catch { /* 略過 */ } };
        if (typeof img.decode === 'function') img.decode().then(warm, () => { /* 載入失敗：演出時改用文字 */ }); else img.onload = warm;
      }
    }
  }
  /**
   * 第 41.64 版：核爆的電磁干擾（k = 0～1，越近越強）。畫完 HUD 之後呼叫：整個 HUD 畫布被橫向撕裂、位移、局部斷訊、雜訊，
   * 強的時候整片閃爍消失。頭像畫在同一張畫布上，一起受影響
   */
  /**
   * 電磁干擾：把畫好的 HUD 當成一路受擾的影像訊號重新掃描一次。
   * 全部用時間連續的量（不是每幀亂數），所以看起來是訊號在飄、在失去同步，而不是整張圖亂跳：
   * 每條掃描線的水平偏移（慢波＋細波）、一條往下滾的干擾帶、短暫的撕裂帶、失去同步（整張傾斜＋垂直滾動＋變暗，回復時閃一下）、
   * 色散殘影、掃描線、訊號顆粒（把 HUD 的像素打掉，不會蓋到場景）。
   */
  /**
   * 45.96（ROG 實測：第一次拉高 G 時卡 130 ms，主執行緒閒著、GPU 程序在為 2D 畫布編新的繪圖管線）：HUD 畫布第一次用到某種畫法
   *   （放射漸層、各種模糊陰影、混合模式、圖樣、虛線、縮放貼圖…）時，瀏覽器才編譯對應的管線。出擊的黑幕裡把這些畫法用幾乎透明的方式各畫一次，
   *   下一格清掉。on = false：清掉
   */
  warm2D(on: boolean) {
    const c = this.ctx, w = this.w, h = this.h, k = this.k;
    c.save();
    c.clearRect(0, 0, w, h);
    if (on) {
      c.globalAlpha = 0.004;
      c.fillStyle = 'rgba(0,7,4,0.2)'; c.fillRect(0, 0, w, h);
      const r = Math.hypot(w, h) / 2;
      const g = c.createRadialGradient(w / 2, h / 2, r * 0.5, w / 2, h / 2, r); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.9)');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      const lg = c.createLinearGradient(0, 0, w, 0); lg.addColorStop(0, 'rgba(255,0,0,0)'); lg.addColorStop(0.5, 'rgba(255,0,0,1)'); lg.addColorStop(1, 'rgba(255,0,0,0)');
      c.fillStyle = lg; c.fillRect(0, 0, w, h * 0.2);
      c.font = `${Math.round(14 * k)}px sans-serif`; c.textBaseline = 'middle';
      for (const b of [4, 6, 8, 9, 14, 22]) { c.shadowColor = 'rgba(120,255,160,1)'; c.shadowBlur = b * k; c.fillStyle = '#7f7'; c.fillText('WARM', 40 + b * 10, 40); c.fillRect(40 + b * 10, 60, 20, 4); c.strokeStyle = '#7f7'; c.strokeRect(40 + b * 10, 70, 20, 10); }
      c.shadowBlur = 0;
      for (const op of ['lighter', 'source-in', 'destination-out', 'copy', 'source-over'] as GlobalCompositeOperation[]) { c.globalCompositeOperation = op; c.fillStyle = '#fff'; c.fillRect(200, 40, 30, 30); }
      c.globalCompositeOperation = 'source-over';
      c.setLineDash([6 * k, 4 * k]); c.beginPath(); c.moveTo(0, h / 2); c.lineTo(w, h / 2); c.stroke(); c.setLineDash([]);
      c.beginPath(); c.arc(w / 2, h / 2, 50 * k, 0, Math.PI * 1.5); c.stroke();
      const t = document.createElement('canvas'); t.width = t.height = 8; const tx = t.getContext('2d')!; tx.fillStyle = '#fff'; tx.fillRect(0, 0, 4, 4);
      const pat = c.createPattern(t, 'repeat'); if (pat) { c.fillStyle = pat; c.fillRect(0, 0, w, h); }
      c.drawImage(t, 0, 0, w, h); c.drawImage(t, 0, 0, 8, 8, 10, 10, 64, 64);
    }
    c.restore();
    const st = this.ctx.canvas.style; st.filter = on ? 'brightness(1.01)' : '';      // EMP 用的畫面濾鏡（DOM 濾鏡也要先編）
  }
  /** 45.97：出擊預熱用：實際的 HUD 繪製畫一次，高 G 暗角強制打開（見 main 的預畫） */
  warmDraw(sim: Sim, camCtl: CameraController) {
    this.gVis = 1;
    this.draw(sim, camCtl, 1 / 60, false, 0);
    this.gVis = 0;
  }
  empGlitch(k0: number) {
    const cv = this.canvas, st = cv.style;
    // 第 41.66 版：整體加強三倍（機率、濃度用 k，上限 1；位移再乘 dm）。頭像那一塊維持原本的強度（k0）
    const k = Math.min(1, k0 * 3), dm = Math.max(1, k0 * 3);
    if (k0 < 0.01) { if (this.empOn) { st.transform = ''; st.opacity = ''; st.filter = ''; this.empOn = false; this.empTears.length = 0; this.empLoss = null; } this.empKeep = null; return; }
    const now = performance.now() / 1000, dt = Math.min(0.1, this.empOn ? now - this.empT : 0.016);
    this.empT = now; this.empOn = true;
    const c = this.ctx, W = cv.width, H = cv.height, R = Math.random, s = W / 1280, t = now;
    if (W < 8 || H < 8) return;
    // 暫存目前的 HUD
    let buf = this.empBuf;
    if (!buf) buf = this.empBuf = document.createElement('canvas');
    if (buf.width !== W || buf.height !== H) { buf.width = W; buf.height = H; }
    const bc = buf.getContext('2d')!;
    bc.clearRect(0, 0, W, H); bc.drawImage(cv, 0, 0);
    // 事件排程：撕裂帶、失去同步
    this.empNext -= dt;
    if (this.empNext <= 0) {
      this.empNext = (0.12 + R() * 1.5) * (1.25 - k);
      if (k > 0.12) {
        if (!this.empLoss && R() < 0.1 + 0.55 * k * k) this.empLoss = { t0: t, dur: 0.14 + R() * (0.2 + 0.5 * k), roll: (R() < 0.5 ? -1 : 1) * (0.04 + R() * 0.22 * k), slant: (R() - 0.5) * 2 };
        const n = 1 + Math.floor(R() * (1 + 3 * k));
        for (let i = 0; i < n && this.empTears.length < 8; i++) this.empTears.push({ y: R() * H, h: (6 + R() * 70 * k) * s, dx: (R() - 0.5) * 2 * (20 + 150 * k) * s, t0: t, dur: 0.06 + R() * 0.26, cut: R() < 0.35 * k });
      }
    }
    for (let i = this.empTears.length - 1; i >= 0; i--) if (t - this.empTears[i].t0 > this.empTears[i].dur) this.empTears.splice(i, 1);
    // 失去同步的包絡線：0→1→0，結束後留一小段回復閃光
    let loss = 0, flash = 0, vy = 0, slant = 0;
    const L = this.empLoss;
    if (L) {
      const u = (t - L.t0) / L.dur;
      if (u >= 1.35) this.empLoss = null;
      else if (u >= 1) flash = 1 - (u - 1) / 0.35;
      else { loss = Math.sin(Math.PI * Math.min(1, u * 1.15)) ** 0.6; vy = L.roll * H * u * u; slant = L.slant * (60 + 200 * k) * s * loss; }
    }
    // 往下滾的干擾帶
    const bandY = (((t * (0.16 + 0.2 * k)) % 1.35) - 0.17) * H, bandH = (0.07 + 0.09 * k) * H;
    const hs = Math.max(2, Math.ceil(H / 80));      // 第 41.87 版：效能：掃描條 約 260 → 80 條（手機的畫布是裝置像素，原本每幀要畫好幾百條）
    const tears = this.empTears, lossRaw = loss, slantRaw = L && loss > 0 ? L.slant : 0;
    /** 第 y 條掃描線的水平位移；kk = 強度、m = 位移倍率。回傳 NaN = 這一條斷訊 */
    const row = (y: number, kk: number, m: number): number => {
      const v = y / H;
      let dx = (Math.sin(t * 1.7 + 1.3) * Math.sin(t * 0.63) + 0.5 * Math.sin(t * 4.1)) * 5 * kk * s
        + (1.5 + 13 * kk * kk) * s * Math.sin(v * 9.0 + t * 6.3) * Math.sin(v * 3.1 - t * 2.2) + (0.4 + 2.6 * kk) * s * Math.sin(v * 140 + t * 31);
      const q = (y - bandY) / bandH;
      if (q > -1 && q < 1) { const bell = (1 - q * q) * (1 - q * q); dx += bell * (26 + 90 * kk) * kk * s * Math.sin(t * 9 + q * 2.4); }
      for (let i = 0; i < tears.length; i++) { const T = tears[i]; if (y >= T.y && y < T.y + T.h) { if (T.cut && m > 1) return NaN; const e = 1 - (t - T.t0) / T.dur; dx += T.dx * (0.4 + 0.6 * e) * (kk / k); } }
      dx += slantRaw * (60 + 200 * kk) * s * lossRaw * (v - 0.5);
      return dx * m;
    };
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, H);
    // 第 41.87 版：位移取整數像素，相鄰位移相同的條合併成一次繪製（大幅減少 drawImage 次數）
    let runY = -1, runH = 0, runDx = 0, runYY = 0; const qd = Math.max(1, Math.round(s)) * (k < 0.3 ? 2 : 1);      // 位移以約 1 個 HUD 像素為單位（干擾弱時 2 個：相鄰的條更容易合併）
    const flush = () => { if (runH > 0) c.drawImage(buf!, 0, runY, W, runH, runDx, runYY, W, runH); runH = 0; };
    for (let y = 0; y < H; y += hs) {
      const d0 = row(y, k, dm);
      if (d0 !== d0) { flush(); continue; }
      const dx = Math.round(d0 / qd) * qd, hh = Math.min(hs, H - y);
      let yy = y + vy; if (vy !== 0) { yy %= H; if (yy < 0) yy += H; } yy = Math.round(yy);
      if (runH > 0 && dx === runDx && yy === runYY + runH && yy + hh <= H) { runH += hh; continue; }
      flush(); runY = y; runH = hh; runDx = dx; runYY = yy;
    }
    flush();
    // 色散殘影（半解析度，本來就該是糊的）
    if (k > 0.1) {
      // 第 41.87 版：效能：殘影改用 1/4 解析度、紅藍兩個合成在同一張（畫到畫面上只要一次），隔一幀才重做一次（殘影本來就是糊的、拖在後面的）
      const tw = Math.max(8, W >> 2), th = Math.max(8, H >> 2), g = (3 + 16 * k + 30 * loss) * s * dm * (0.65 + 0.35 * Math.sin(t * 5.3));
      if (!this.empTint) this.empTint = [document.createElement('canvas'), document.createElement('canvas')];
      const [tb, tm] = this.empTint;
      const upd = (this.empFrame = (this.empFrame + 1) & 1) === 0 || tb.width !== tw || tb.height !== th;
      if (upd) {
        if (tb.width !== tw || tb.height !== th) { tb.width = tw; tb.height = th; tm.width = tw; tm.height = th; }
        const tc = tb.getContext('2d')!, mc = tm.getContext('2d')!, go = g / 4;
        tc.globalCompositeOperation = 'copy'; tc.globalAlpha = 1; tc.clearRect(0, 0, tw, th);
        for (const [col, off] of [['#ff3b5c', -go], ['#35d6ff', go]] as [string, number][]) {
          mc.globalCompositeOperation = 'copy'; mc.drawImage(buf, 0, 0, tw, th);
          mc.globalCompositeOperation = 'source-in'; mc.fillStyle = col; mc.fillRect(0, 0, tw, th);
          tc.globalCompositeOperation = 'lighter'; tc.drawImage(tm, off, 0);
        }
      }
      c.globalCompositeOperation = 'lighter'; c.globalAlpha = Math.min(0.3, 0.1 + 0.22 * k);
      c.drawImage(tb, 0, 0, W, H);
      c.globalAlpha = 1;
    }
    // 干擾帶：帶內變暗，前緣一條亮線
    c.globalCompositeOperation = 'destination-out';
    const gr = c.createLinearGradient(0, bandY - bandH, 0, bandY + bandH);
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, `rgba(0,0,0,${(0.25 + 0.5 * k).toFixed(2)})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = gr; c.fillRect(0, bandY - bandH, W, bandH * 2);
    // 掃描線、訊號顆粒：把 HUD 的像素打掉
    if (!this.empScan) {
      const sc = document.createElement('canvas'); sc.width = 4; sc.height = 4; const x = sc.getContext('2d')!; x.fillStyle = '#000'; x.fillRect(0, 0, 4, 1);
      this.empScan = c.createPattern(sc, 'repeat');
      const nz = document.createElement('canvas'); nz.width = nz.height = 128; const nx = nz.getContext('2d')!, im = nx.createImageData(128, 128);
      for (let i = 0; i < 128 * 128; i++) { const r = Math.random(); im.data[i * 4 + 3] = r < 0.45 ? 0 : Math.floor((r - 0.45) / 0.55 * 255); }
      nx.putImageData(im, 0, 0); this.empNoise = c.createPattern(nz, 'repeat');
      // 第 41.87 版：效能：掃描線與訊號顆粒合成同一張貼圖（每 4 列一條掃描線），整張畫面只要填一次
      const sn = document.createElement('canvas'); sn.width = sn.height = 128; const sx = sn.getContext('2d')!, im2 = sx.createImageData(128, 128);
      for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) { const i = y * 128 + x, r = Math.random(); im2.data[i * 4 + 3] = y % 4 === 0 ? 150 : r < 0.6 ? 0 : Math.floor((r - 0.6) / 0.4 * 200); }
      sx.putImageData(im2, 0, 0); this.empScanNoise = c.createPattern(sn, 'repeat');
    }
    const ps = Math.max(1, Math.round(s * 1.5));
    // 第 41.87 版：掃描線＋顆粒一次填完（原本兩次全畫面）；位移取 4 的倍數列，掃描線維持每幀往下捲
    c.setTransform(ps, 0, 0, ps, -Math.floor(R() * 128) * ps, (-Math.floor(R() * 32) * 4 + Math.floor(t * 30) % 4) * ps);
    c.globalAlpha = Math.min(0.9, 0.2 + 0.75 * k + 0.6 * loss); c.fillStyle = this.empScanNoise!; c.fillRect(0, -4, W / ps + 130, H / ps + 134);      // 從 -4 開始：往下捲的位移最多 3 列，上緣不留空
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1;
    // 干擾帶前緣的亮線
    c.globalCompositeOperation = 'lighter'; c.fillStyle = `rgba(170,255,225,${(0.1 + 0.3 * k).toFixed(2)})`;
    c.fillRect(0, bandY + bandH * 0.55, W, Math.max(1, 1.5 * s));
    // 頭像那一塊：清掉，用原本的強度重畫（使用者：頭像的干擾現在剛好，不用加強）
    const K = this.empKeep;
    if (K && dm * k > k0 * 1.05) {
      const r = W / Math.max(1, this.w), x0 = Math.floor(K.x * r) - 2, y0 = Math.floor(K.y * r) - 2, w0 = Math.ceil(K.w * r) + 4, h0 = Math.ceil(K.h * r) + 4;
      c.globalCompositeOperation = 'source-over';
      c.save(); c.beginPath(); c.rect(x0, y0, w0, h0); c.clip(); c.clearRect(x0, y0, w0, h0);
      for (let y = Math.floor(y0 / hs) * hs; y < y0 + h0; y += hs) { const dx = row(y, k0, 1); c.drawImage(buf, x0 - 60, y, w0 + 120, hs, x0 - 60 + dx, y, w0 + 120, hs); }
      c.globalCompositeOperation = 'destination-out';
      // 第 41.87 版：效能：只填頭像那一塊（原本填整張畫布，再靠裁切丟掉）
      const ty = Math.floor(t * 30) % 4;
      c.setTransform(ps, 0, 0, ps, 0, ty);
      c.globalAlpha = Math.min(0.55, 0.15 + 0.6 * k0); c.fillStyle = this.empScan!; c.fillRect(x0 / ps - 1, (y0 - ty) / ps - 1, w0 / ps + 2, h0 / ps + 2);
      const nx0 = -Math.floor(R() * 128) * ps, ny0 = -Math.floor(R() * 128) * ps;
      c.setTransform(ps, 0, 0, ps, nx0, ny0);
      c.globalAlpha = Math.min(0.85, 0.7 * k0); c.fillStyle = this.empNoise!; c.fillRect((x0 - nx0) / ps - 1, (y0 - ny0) / ps - 1, w0 / ps + 2, h0 / ps + 2);
      c.restore();
    }
    this.empKeep = null;
    c.restore();
    // 整體亮度：慢慢起伏；失去同步時掉下去，回復時閃一下
    const breathe = 0.5 + 0.5 * Math.sin(t * 11.3) * Math.sin(t * 3.7);
    st.opacity = Math.max(0.05, (1 - 0.45 * k * breathe) * (1 - 0.85 * loss)).toFixed(2);
    st.filter = flash > 0.02 ? `brightness(${(1 + 0.9 * flash).toFixed(2)})` : '';
    st.transform = loss > 0.02 ? `translate(${(Math.sin(t * 47) * 5 * loss * k).toFixed(1)}px,0)` : '';
  }
  /** 這一幀頭像畫在哪裡（CSS 像素）；電磁干擾加強時這一塊維持原本的強度 */
  empKeep: { x: number; y: number; w: number; h: number } | null = null;
  private empFrame = 0; private empScanNoise: CanvasPattern | null = null;
  private empT = 0; private empNext = 0; private empBuf: HTMLCanvasElement | null = null; private empTint: HTMLCanvasElement[] | null = null;
  private empScan: CanvasPattern | null = null; private empNoise: CanvasPattern | null = null;
  private empTears: { y: number; h: number; dx: number; t0: number; dur: number; cut: boolean }[] = [];
  private empLoss: { t0: number; dur: number; roll: number; slant: number } | null = null;
  private empOn = false;
  /** 電磁干擾的強度（主程式設定；頭像的干擾跟著加重） */
  emp = 0;
  resize(w: number, h: number, dpr: number) {
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = w; this.h = h; this.k = clamp(Math.min(h / 1080, (w / 1920) * 1.2), 0.45, 2.2);     // 以 1080p 為設計基準
  }
  cycleRadar() { this.radarIndex = (this.radarIndex + 1) % 3; }
  /** 白色提示文字。第 41.13 版：顯示時間依字數（原本一律 1.8 秒，任務提示一閃就沒了）；sec 可指定最短秒數 */
  showToast(t: string, sec = 0) {
    if (this.toastPri && this.toastT > 1 && sec < 5) return;      // 任務提示顯示中：一般的提示不蓋掉它
    this.toast = t; this.toastT = Math.max(sec, 2.2, 1.2 + t.length * 0.075); this.toastPri = sec >= 5;
  }
  private toastPri = false;
  /** 任務目標（劇情導演設定）：剛更新的幾秒內較亮 */
  objective = ''; private objectiveAt = 0;
  setObjective(en: string) { if (en !== this.objective) { this.objective = en; this.objectiveAt = performance.now(); } }
  /** 中央訊息橫條：DESTROYED／HIT（綠）、MISSED（紅） */
  showBand(t: string, kind: 'ok' | 'bad' = 'ok') {
    if (kind === 'bad' && this.bandKind === 'ok' && this.bandT > 0) return;      // 命中／擊墜的訊息優先：顯示中不被 MISSED 蓋掉
    this.band = t; this.bandT = 2.2; this.bandKind = kind;
  }
  /** 45.96（使用者：雷達距離只放在遊戲參數）：最外圈距離改讀 COMMON（遊戲參數 → 共通），不再讀選項裡的 radarRangesFt */
  get radarScaleFt() { return this.radarIndex === 0 ? COMMON.radarScaleS : COMMON.radarScaleM; }
  get radarRange() { return this.radarScaleFt * 0.3048; }

  // ------------------------------------------------------------ 繪圖工具
  /** 與顏色相配的光暈色 */
  private halo(col: string) {
    // 第 45.03 版（使用者指定）：敵方無線電（名字、<< >>）原本落到最後的預設值＝綠色的光暈（紅字綠框）→ 白框
    if (col === C.radioFoe) return 'rgba(255,255,255,0.55)';
    return col === C.tgt || col === C.alert ? 'rgba(255,70,100,0.26)' : col === C.friend ? 'rgba(70,200,255,0.34)' : col === C.warn ? 'rgba(255,200,60,0.24)' : col === C.white ? 'rgba(190,255,225,0.22)' : col === C.gnd ? 'rgba(255,255,255,0.14)' : 'rgba(50,255,140,0.24)';
  }
  private glow(_col: string) { this.ctx.shadowBlur = 0; }
  private text(s: string, x: number, y: number, px: number, color = C.hud, align: CanvasTextAlign = 'left') {
    const c = this.ctx;
    c.font = `${Math.max(9, Math.round(px * this.k))}px ${FONT}`; c.textAlign = align;
    c.lineJoin = 'round'; c.lineWidth = Math.max(3, 5.5 * this.k); c.strokeStyle = this.halo(color); c.strokeText(s, x, y);     // 微微的光暈
    c.fillStyle = color; c.fillText(s, x, y);
  }
  /** 預熱：HUD 用到的字型與大小先各畫一次再清掉（第一次畫某個字型大小時瀏覽器要點陣化字形，會卡一下） */
  warmFonts() {
    const c = this.ctx, k = this.k;
    for (const px of [12, 14, 16, 18, 19, 20, 22, 25, 30, 36, 44, 60]) {
      c.font = `${Math.max(9, Math.round(px * k))}px ${FONT}`;
      c.fillStyle = C.hud; c.shadowColor = C.hud; c.shadowBlur = 8 * k;
      c.fillText('0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ :/%<>-+. 機砲飛彈雷達', 0, 40);
      c.shadowBlur = 0; c.strokeStyle = this.halo(C.hud); c.lineWidth = 5; c.strokeText('0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ', 0, 40);
    }
    c.clearRect(0, 0, this.w, this.h);
  }
  /** 用 canvas 光暈（shadowBlur）畫字：字形不會被粗描邊糊掉（畫面邊緣的僚機名字、目標指引的標籤） */
  private textGlow(s: string, x: number, y: number, px: number, color = C.hud, align: CanvasTextAlign = 'left') {
    const c = this.ctx;
    c.save();
    c.font = `${Math.max(9, Math.round(px * this.k))}px ${FONT}`; c.textAlign = align;
    c.shadowColor = color; c.shadowBlur = 9 * this.k; c.fillStyle = color;
    c.fillText(s, x, y); c.shadowBlur = 4 * this.k; c.fillText(s, x, y);
    c.restore();
  }
  private line(pts: number[], color = C.hud, lw = 2, close = false) {
    const c = this.ctx;
    c.beginPath(); c.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
    if (close) c.closePath();
    const w = Math.max(1, lw * this.k);
    c.lineWidth = w + 4.5 * this.k; c.strokeStyle = this.halo(color); c.stroke();      // 光暈層
    c.lineWidth = w; c.strokeStyle = color; c.stroke();
  }
  /** 目前路徑描邊（含光暈） */
  private strokeGlow(color: string, lw: number) {
    const c = this.ctx, w = Math.max(1, lw * this.k);
    c.lineWidth = w + 4.5 * this.k; c.strokeStyle = this.halo(color); c.stroke();
    c.lineWidth = w; c.strokeStyle = color; c.stroke();
  }
  private box(x: number, y: number, w: number, h: number, color: string, lw = 2) { this.line([x, y, x + w, y, x + w, y + h, x, y + h], color, lw, true); }
  private project(p: THREE.Vector3): Proj {
    _v.copy(p).applyMatrix4(this.cam.matrixWorldInverse);
    const cx = _v.x, cy = _v.y, front = _v.z < 0;
    _v.applyMatrix4((this.cam as THREE.PerspectiveCamera).projectionMatrix);
    const x = (_v.x * 0.5 + 0.5) * this.w, y = (-_v.y * 0.5 + 0.5) * this.h;
    return { x, y, front, cx, cy, on: front && x > 0 && x < this.w && y > 0 && y < this.h };
  }
  private spd(v: number) { return Math.round(v * 1.94384); }      // 空速一律為節
  private alt(v: number) { return Math.round(v * 3.28084); }      // 高度一律英尺
  /** 距離一律以英尺顯示，只有數字 */
  private dist(d: number) { const ft = d * 3.28084; return String(ft >= 3000 ? Math.round(ft / 10) * 10 : Math.round(ft)); }

  // ------------------------------------------------------------ 主繪製
  radio: Radio | null = null;
  draw(sim: Sim, camCtl: CameraController, dt: number, padConnected: boolean, fps = 0) {
    this.lastSim = sim;
    this.dtHud = Math.min(0.1, Math.max(0, dt));
    this.hudClock += Math.min(0.1, Math.max(0, dt)) || 1 / 60;
    const c = this.ctx, pl = sim.player, k = this.k;
    this.cam = camCtl.camera;
    pl.gunAim.target = null;
    pl.gunAim.on = false;
    c.clearRect(0, 0, this.w, this.h);
    c.textBaseline = 'middle'; c.lineCap = 'butt';
    c.fillStyle = 'rgba(0,7,4,0.2)'; c.fillRect(0, 0, this.w, this.h);      // 整體畫面壓暗一點，凸顯 HUD 的發光感
    this.blink = Math.floor(performance.now() / 200) % 2 === 0;
    const s = pl.state;
    const bore = this.project(_v2.copy(pl.pos).addScaledVector(s.fwd, 4000));

    // 高 G 視野變暗
    const gOver = pl.alive ? clamp((Math.abs(s.g) - pl.def.maxG * 0.9) / (pl.def.maxG * 0.75), 0, 1) : 0;
    this.gVis += (gOver - this.gVis) * Math.min(1, dt * (gOver > this.gVis ? 5 : 2.5));
    if (this.gVis > 0.02) {
      c.shadowBlur = 0;
      const r = Math.hypot(this.w, this.h) / 2;
      const g = c.createRadialGradient(this.w / 2, this.h / 2, r * (0.72 - 0.42 * this.gVis), this.w / 2, this.h / 2, r);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${(0.9 * this.gVis).toFixed(3)})`);
      c.fillStyle = g; c.fillRect(0, 0, this.w, this.h);
    }

    const basic: (() => void)[] = [];      // 45.96：基本資訊（最後才畫）
    if (pl.alive) {
      c.save();
      if (camCtl.forwardAligned && s.speed > 20 && s.climbVelocityOffset.lengthSq() > 0) {
        const range = 4000 / s.speed;
        const steady = this.project(s.copySteadyVelocity(_v2).multiplyScalar(range).add(pl.pos));
        const path = this.project(_v2.copy(pl.pos).addScaledVector(s.vel, range));
        if (steady.front && path.front) {
          c.translate(0.4 * (path.x - steady.x), 0.4 * (path.y - steady.y));
        }
      }
      // 第 45.03 版（使用者指定）：機尾視角拿掉中間的俯仰刻度、航向、速度／高度刻度與主框；速度、高度移到左右大約機翼的位置（座艙視角不變）
      const tail = camCtl.mode === 'chase';
      if (this.modules.attitude && camCtl.forwardAligned && bore.front) this.drawAttitude(pl, bore, tail);
      // 第 42.21 版（使用者建議：轉鏡頭的時候 HUD 不用跟著轉）：用右類比轉鏡頭時，中央框（方括號、航向、空速、高度、油門）留在機頭的方向——
      //   畫在機頭投影到畫面的位置；機頭轉出畫面就不畫。轉動量 2°～6° 之間平滑過渡（高 G 的鏡頭延遲不受影響）
      // 45.96（使用者：無論任何情形，HUD 上面的基本資訊都是最上層：高度、速度、飛彈等等）：
      //   中央的速度／高度（含機尾視角的讀數）、兵裝與飛彈數、ECM 改到這一幀最後才畫（在目標標示、雷達、任務面板、字幕、提示、任務結束之上）
      const tf = c.getTransform();
      if (this.modules.center) {
        const lk = clamp((camCtl.lookAmount - 2 * Math.PI / 180) / (4 * Math.PI / 180), 0, 1);
        basic.push(() => {
          c.save(); c.setTransform(tf);
          if (tail) this.drawTailReadouts(pl, lk <= 0 && bore.front ? bore.y : null);
          else if (lk <= 0) this.drawCenter(pl, sim);
          else if (bore.front) {
            c.save(); c.translate((bore.x - this.w / 2) * lk, (bore.y - this.h / 2) * lk);
            c.globalAlpha = bore.on ? 1 : 0.5; this.drawCenter(pl, sim); c.restore();
          }
          c.restore();
        });
      }
      c.restore();
      this.topTargets = null;
      if (this.modules.targets) this.drawTargets(sim, pl, bore);
      if (this.modules.weapons) basic.push(() => { this.drawWeapons(pl); this.drawEcm(sim, pl); });
      if (this.modules.warnings) this.drawWarnings(sim, pl);
    }
    if (this.modules.radar) this.drawRadar(sim, pl);
    if (this.modules.status) this.drawStatus(sim, pl);
    if (sim.s2 && !sim.freeFlight) this.drawS2(sim, pl);
    if (sim.m3 && !sim.freeFlight) this.drawM3(sim, pl);
    // 第 44.65 版（使用者指定的層級）：其他目標與 HUD 資訊 → NEXT → 選中的目標 → SHOCK WARNING → 劇情字幕 → 任務提示、任務成功／失敗
    if (pl.alive && this.topTargets) this.topTargets();
    this.topTargets = null;
    if (sim.s2 && !sim.freeFlight) this.drawShockPanel(sim);
    if (this.modules.log) this.drawLog(sim);

    const cx = this.w / 2, cy = this.h / 2;
    if (this.bandT > 0) {
      // 中央訊息橫條
      this.bandT -= dt;
      const a = clamp(this.bandT * 2.5, 0, 1), bw = 228 * k, bh = 38 * k, by = cy - 31 * k;
      const col = this.bandKind === 'ok' ? '90,255,150' : '255,70,100';
      c.shadowBlur = 0;
      const g = c.createLinearGradient(cx - bw, 0, cx + bw, 0);
      g.addColorStop(0, `rgba(${col},0)`); g.addColorStop(0.12, `rgba(${col},${0.62 * a})`); g.addColorStop(0.88, `rgba(${col},${0.62 * a})`); g.addColorStop(1, `rgba(${col},0)`);
      c.fillStyle = g; c.fillRect(cx - bw, by - bh / 2, bw * 2, bh);
      c.font = `${Math.round(25 * k)}px ${FONT}`; c.textAlign = 'center'; c.fillStyle = `rgba(8,40,22,${a})`; c.fillText(this.band, cx, by + 1);
    }
    this.drawMissionEnd();
    if (this.toastT > 0) {
      this.toastT -= dt;
      c.globalAlpha = clamp(this.toastT * 2, 0, 1);
      // 第 41.13 版：英文｜中文分兩行；太長再平均分行
      const parts = this.toast.split('｜'), ls: string[] = [];
      for (const pt of parts) ls.push(...this.wrap(pt.trim(), 22, this.w * 0.62));
      // 第 42.7 版：任務提示改到畫面中上方（原本在 cy+250，正好壓在玩家機身上）：無線電字幕的下面、HUD 中央的上面
      const ty = Math.max(cy - 300 * k, this.logBottom + 16 * k);
      ls.forEach((ln, i) => this.text(ln, cx, ty + i * 28 * k, 22, C.white, 'center'));
      c.globalAlpha = 1;
    }
    for (const f of basic) { c.globalAlpha = 1; c.shadowBlur = 0; f(); }      // 45.96：基本資訊最上層（只在第二關被震盪束打中的 HUD 黑屏、第三關 Hastur 的全盲這兩個「HUD 失效」演出下面）
    c.globalAlpha = 1;
    this.drawRebootFx(sim, dt);      // 第 43.35 版：黑屏結束後 3 秒的恢復效果
    // 第 42 版：被震盪束打中——HUD 黑屏 1.5 秒
    if (sim.s2 && sim.time < sim.s2.blackoutUntil) {
      const left = sim.s2.blackoutUntil - sim.time;
      c.shadowBlur = 0; c.fillStyle = `rgba(0,0,0,${Math.min(1, left * 2.5).toFixed(3)})`; c.fillRect(0, 0, this.w, this.h);
      if (this.blink) this.text('SYSTEM REBOOT', cx, cy, 30, C.alert, 'center');
    }
    // 第 45.29 版：Hastur 的全盲（強烈感知干擾）：畫面幾乎全黑，只剩邊緣一點點；先有 SENSORY ATTACK 警告（drawWarnings）
    if (sim.m3 && !sim.freeFlight && sim.m3.fx.blind > sim.time && sim.m3.fx.blindWarn <= sim.time && !sim.m3.playerInTunnel) {
      const left = sim.m3.fx.blind - sim.time, a = Math.min(1, left * 2, (sim.time - sim.m3.fx.blindWarn) * 3) * 0.94;
      c.shadowBlur = 0; c.fillStyle = `rgba(0,0,0,${a.toFixed(3)})`; c.fillRect(0, 0, this.w, this.h);
    }
    void fps;      // 第 45.03 版：FPS 改由 main 的獨立 DOM 圖層顯示（不受 HUD 黑屏、干擾、核爆特效影響）
    if (!padConnected) this.text('KEYBOARD', cx, this.h - 14 * k, 14, 'rgba(134,255,180,0.45)', 'center');
    c.shadowBlur = 0;
  }

  // ------------------------------------------------------------ 第 45.29 版：淡水河口保衛戰（Hastur）
  private lastSim: Sim | null = null;
  /** 儀表造假：作用中時速度、高度加上偏移，並緩慢飄動（看起來像真的在變） */
  private m3Gauge(sim: Sim, spd: number, alt: number) {
    const m = sim.m3;
    if (!m || sim.freeFlight || m.fx.gauge <= sim.time) return { spd, alt };
    const w = Math.sin(sim.time * 0.9), left = Math.min(1, (m.fx.gauge - sim.time) / 1.5);
    return { spd: Math.max(0, spd + (m.gaugeOff.spd / 3.6) * left * (0.8 + 0.2 * w)), alt: alt + m.gaugeOff.alt * 0.3048 * left * (0.85 + 0.15 * w) };
  }
  /** 第 45.92 版（手機實測：YELLOW SIGH 倒數、FRIENDLY FIRE 警告疊在右側按鈕上）：有觸控按鈕時改放左側（雷達已移到左上，左側中段空出來） */
  private m3x() { return this.touchUI ? 12 + 95 * this.k : this.w * 0.892; }
  private m3y() { return this.h * (this.touchUI ? 0.6 : 0.43); }
  private drawM3(sim: Sim, pl: Aircraft) {
    const m = sim.m3!, c = this.ctx, k = this.k, cx = this.w / 2, t = sim.time;
    const GOLD = '#ffcf4a';
    // Yellow Sigh：倒數與警告（畫面上方中央）
    if (m.ys) {
      const n = Math.max(0, Math.ceil(m.ys.left)), mm = Math.floor(n / 60), ss = n % 60;
      // 右側、說話者頭像的下方（上方中央是無線電字幕與任務提示，會互相蓋住）
      const x = this.m3x(), y = this.m3y();
      this.text('YELLOW SIGH', x, y, 22, GOLD, 'center');
      this.text(`${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`, x, y + 34 * k, 36, n <= 5 && !this.blink ? C.alert : GOLD, 'center');
      if (this.blink || n > 5) { this.text(m.ys.target === 'player' ? 'FRIENDLY FIRE' : 'DEFENSES COMPROMISED', x, y + 66 * k, 17, C.alert, 'center'); this.text('IFF UNRELIABLE', x, y + 88 * k, 17, C.alert, 'center'); }
    }
    // 45.51（導演指定）：誤擊友軍三次任務失敗：打到友軍之後在 Yellow Sigh 倒數的下方顯示次數（剛打到的 3 秒閃爍）
    if (m.ffCount > 0) {
      const x = this.m3x(), y = this.m3y() + 122 * k, fresh = t - m.ffAt < 3;
      if (!fresh || this.blink) this.text(`FRIENDLY HIT ${m.ffCount}/3`, x, y, 19, C.alert, 'center');
      if (fresh) this.text('CHECK FIRE', x, y + 24 * k, 17, C.alert, 'center');
    }
    // 45.52（導演指定）：鑽隧道這一段：Hastur 要保持在 6,000 ft 內、看得到；看不到時倒數 15 秒
    if (m.chaseRule) {
      const x = this.m3x(), y = this.m3y();
      this.text('KEEP HASTUR IN SIGHT', x, y, 19, GOLD, 'center');
      this.text('WITHIN 6000 FT', x, y + 22 * k, 16, GOLD, 'center');
      if (m.lostT > 0) {
        const left = Math.max(0, 15 - m.lostT);
        if (this.blink || left > 5) this.text('TARGET LOST', x, y + 52 * k, 20, C.alert, 'center');
        this.text(left.toFixed(1), x, y + 84 * k, 32, C.alert, 'center');
      }
    }
    // 耐久條（城市防衛起）：會議中心、Hastur
    if (m.barK > 0) {
      const bk = m.barK, bw = 300 * k, bh = 9 * k, y = 30 * k, ease = bk * bk * (3 - 2 * bk);
      const bar = (x: number, label: string, f: number, col: string) => {
        c.globalAlpha = bk;
        this.line([x, y, x + bw, y, x + bw, y + bh, x, y + bh], col, 1.4, true);
        this.glow(col); c.fillStyle = col; c.fillRect(x + 2 * k, y + 2 * k, Math.max(0, (bw - 4 * k) * Math.min(f, ease)), bh - 4 * k);
        this.text(label, x, y - 13 * k, 16, col, 'left');
        this.text(`${Math.round(f * 100)}%`, x + bw, y - 13 * k, 16, col, 'right');
        c.globalAlpha = 1;
      };
      const cf = m.centerFrac;
      bar(cx - bw - 30 * k, m.evac < 1 ? `CENTER INTEGRITY ・ EVAC ${Math.floor(m.evac * 100)}%` : 'CENTER INTEGRITY ・ EVAC DONE', cf, cf < 0.3 ? (this.blink ? C.alert : C.warn) : C.friend);
      bar(cx + 30 * k, 'HASTUR INTEGRITY', m.hasturFrac, GOLD);
    }
    // 任務標記：方向菱形＋名稱＋距離
    if (m.marker && pl.alive) {
      const p = this.project(m.marker.pos), d = m.marker.pos.distanceTo(pl.pos) / 1000;
      const mx = clamp(p.front ? p.x : (p.cx >= 0 ? this.w : 0), 40 * k, this.w - 40 * k), my = clamp(p.front ? p.y : this.h / 2, 60 * k, this.h - 60 * k);
      const q = 11 * k;
      this.line([mx, my - q, mx + q, my, mx, my + q, mx - q, my], GOLD, 1.8, true);
      this.text(m.marker.label, mx, my - q - 14 * k, 15, GOLD, 'center');
      this.text(`${d.toFixed(1)} KM`, mx, my + q + 14 * k, 15, GOLD, 'center');
    }
    // 會議中心本身是友軍地面目標，畫面上已有方框與名稱（drawTargets），這裡不重複畫
    // Yellow Sigh 發動的那一刻：畫面金色閃一下
    const fe = t - m.ysFlash;
    if (fe >= 0 && fe < 1.6) { c.shadowBlur = 0; c.fillStyle = `rgba(255,205,70,${(0.32 * (1 - fe / 1.6)).toFixed(3)})`; c.fillRect(0, 0, this.w, this.h); }
  }

  // ------------------------------------------------------------ 第二關（Stingray）
  /**
   * 第 43.35 版（使用者指定）：被震盪束打中、SYSTEM REBOOT 結束、畫面恢復的那一刻起約 3 秒：
   *   HUD 色彩偏移（紅、青兩個色版往左右錯開，越來越小）＋整個畫面紅黑閃爍，閃爍的透明度越來越高直到消失
   */
  private caBuf: HTMLCanvasElement | null = null; private caTint: HTMLCanvasElement | null = null; private rbFlickT = 0; private rbFlick = 0;
  private drawRebootFx(sim: Sim, dt: number) {
    const s2 = sim.s2; if (!s2 || s2.blackoutUntil < 0) return;
    const e = sim.time - s2.blackoutUntil, D = 3; if (e < 0 || e >= D) return;
    const k = 1 - e / D, c = this.ctx, cv = this.canvas, W = cv.width, H = cv.height;
    if (!W || !H) return;
    if (!this.caBuf || this.caBuf.width !== W || this.caBuf.height !== H) {
      this.caBuf = document.createElement('canvas'); this.caBuf.width = W; this.caBuf.height = H;
      this.caTint = document.createElement('canvas'); this.caTint.width = W; this.caTint.height = H;
    }
    const b = this.caBuf.getContext('2d')!, tn = this.caTint!.getContext('2d')!;
    b.clearRect(0, 0, W, H); b.drawImage(cv, 0, 0);
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.shadowBlur = 0;
    const off = Math.max(1, Math.round(W * (0.004 + 0.006 * Math.random()) * k));
    for (const [col, dx] of [['#ff2a3a', -off], ['#2ae6ff', off]] as [string, number][]) {
      tn.globalCompositeOperation = 'source-over'; tn.clearRect(0, 0, W, H); tn.drawImage(this.caBuf, 0, 0);
      tn.globalCompositeOperation = 'source-in'; tn.fillStyle = col; tn.fillRect(0, 0, W, H);
      c.globalCompositeOperation = 'lighter'; c.globalAlpha = 0.8 * k;
      c.drawImage(this.caTint!, dx, Math.round((Math.random() - 0.5) * off * 0.6));
    }
    c.globalCompositeOperation = 'source-over';
    this.rbFlickT -= dt;
    if (this.rbFlickT <= 0) { this.rbFlickT = 0.04 + Math.random() * 0.08; this.rbFlick = Math.random(); }
    c.globalAlpha = Math.min(1, k * k * (0.25 + 0.5 * this.rbFlick));
    c.fillStyle = this.rbFlick > 0.5 ? 'rgb(150,0,0)' : '#000'; c.fillRect(0, 0, W, H);
    c.restore();
  }
  private drawS2(sim: Sim, pl: Aircraft) {
    const s2 = sim.s2!, c = this.ctx, k = this.k, cx = this.w / 2, cy = this.h / 2;
    // 估計距離基地防空區
    if (s2.distKm >= 0 && s2.stage !== 'end') {
      const warn = s2.distKm < 20;
      // 第 42.12 版（使用者回報：和無線電頭像重疊）：移到頭像與名字的下方（頭像在 y 92～356、名字約 381），右緣和頭像對齊
      this.text('ANZU → FIRING POSITION', this.w - 95 * k, 428 * k, 15, C.dim, 'right');      // 第 43.12 版（v10）：距離射擊位置
      this.text(`${s2.distKm.toFixed(1)} KM`, this.w - 95 * k, 454 * k, 26, warn ? (this.blink ? C.alert : C.warn) : C.hud, 'right');
    }
    // 頭目的耐久與引擎
    if (s2.revealed && s2.stage !== 'end' && s2.barK > 0) {
      // 第 43.35 版（使用者指定）：09039 講完才顯示血條，從左邊長到目前的耐久（顯示完才會受傷）
      const bk = s2.barK, bw = 300 * k, bh = 9 * k, x = cx - bw / 2, y = 30 * k, f = Math.min(s2.hpFrac, bk * bk * (3 - 2 * bk));
      c.globalAlpha = Math.min(1, bk * 3);      // 第 42.7 版：整條往上移，無線電字幕在它下面讓出位置（見 drawLog）
      c.shadowBlur = 0; c.fillStyle = 'rgba(2,20,11,0.55)'; c.fillRect(x - 2 * k, y - 2 * k, bw + 4 * k, bh + 4 * k);
      c.fillStyle = f > 0.4 ? C.warn : C.alert; c.fillRect(x, y, bw * f, bh);
      c.fillStyle = 'rgba(255,255,255,0.55)'; for (const m of [0.8, 0.4, 0.2]) c.fillRect(x + bw * m - 1, y - 2 * k, 2, bh + 4 * k);
      this.text('ANZU', x, y - 13 * k, 16, C.warn, 'left');
      this.text(`ENGINES ${s2.enginesLeft}/8${s2.hpZero && s2.coreAlive ? ' ・ SHOCK GEN' : ''}`, x + bw, y - 13 * k, 16, s2.hpZero ? (this.blink ? C.alert : C.warn) : C.dim, 'right');      // 第 43.35 版：加速核心也要破壞
      if (s2.cloaked) this.text('OPTICAL CAMOUFLAGE ACTIVE', cx, y + 22 * k, 15, C.dim, 'center');
      c.globalAlpha = 1;      // 第 42.7 版：字幕整段往下移了，這行放回血條下方（放在上方那一行會和 STINGRAY、ENGINES 重疊）
    }
    // 目視確認：搜索期間畫面中央一直有一個小圈（不管附近有沒有東西——不能洩漏哪一個漣漪是真的）；只有確認的進度在跑時才出現進度弧與文字
    // 第 43.12 版（v10 第 8-2 節）：近距離分析——1,000 ft 內、目標留在 HUD 裡（中央 25° 內）累計 5 秒；進度弧，中斷就歸零
    if (s2.analyzing && pl.alive) {
      const focal = (this.h / 2) / Math.tan(((this.cam as THREE.PerspectiveCamera).fov * DEG) / 2);
      const r = Math.min(this.h * 0.36, Math.tan(25 * DEG) * focal), kk = s2.confirmK;
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.setLineDash([6 * k, 8 * k]); this.strokeGlow(kk > 0 ? C.warn : C.dim, 1.5); c.setLineDash([]);
      if (kk > 0) { c.beginPath(); c.arc(cx, cy, r + 5 * k, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * kk); this.strokeGlow(C.warn, 4); this.text(`ANALYZING ${Math.round(kk * 100)}%`, cx, cy + r + 22 * k, 15, C.warn, 'center'); }
      else this.text('ANALYZE — CLOSE TO 1,000 FT', cx, cy + r + 22 * k, 15, C.dim, 'center');
    }
    // 第 42.7 版：干擾時的鬼影目標框、MISSILE 字樣、ECM JAMMING 都拿掉（換成使用者的設計：假的飛彈來襲警告＋雷達上的假飛彈，見 drawWarnings 與雷達）
  }
  /** 第 44.65 版：SHOCK WARNING 面板拆出來，畫在選中目標之上（使用者指定的層級） */
  private drawShockPanel(sim: Sim) {
    const s2 = sim.s2!, c = this.ctx, k = this.k, cx = this.w / 2, cy = this.h / 2;
    // 震盪束倒數
    // 第 43.12 版（v10 第 10-5 節）：SHOCK WARNING 警報面板——暗紅底、紅色細框；左邊三角形驚嘆號、標題；大字倒數 00:SS；
    //   下面一排方塊（充能開始全亮，每過一秒熄一格）；最下面 INCOMING SHOCK WAVE。方向鎖定那一刻閃一下，發射後消失
    if (s2.countdown !== null) {
      const n = Math.max(0, Math.ceil(s2.countdown)), locked = s2.beamLocked;
      const pw = 330 * k, ph = 132 * k, px = cx - pw / 2, py = cy - 300 * k;
      const flash = locked && (this.hudClock * 8) % 2 < 1;
      c.save(); c.shadowBlur = 0;
      c.fillStyle = flash ? 'rgba(170,20,28,0.78)' : 'rgba(70,6,10,0.72)'; c.fillRect(px, py, pw, ph);
      c.strokeStyle = '#ff3a46'; c.lineWidth = 1.5 * k; c.strokeRect(px, py, pw, ph);
      const tx = px + 18 * k, ty = py + 22 * k, ts = 13 * k;
      c.beginPath(); c.moveTo(tx, ty + ts); c.lineTo(tx + ts * 1.15, ty + ts); c.lineTo(tx + ts * 0.575, ty - ts * 0.1); c.closePath(); c.fillStyle = '#ff4d5e'; c.fill();
      c.fillStyle = '#2a0306'; c.fillRect(tx + ts * 0.53, ty + ts * 0.25, ts * 0.1, ts * 0.38); c.fillRect(tx + ts * 0.53, ty + ts * 0.74, ts * 0.1, ts * 0.1);
      c.restore();
      this.text('SHOCK WARNING', px + 42 * k, py + 28 * k, 19, C.alert, 'left');
      this.textGlow(`00:${String(n).padStart(2, '0')}`, cx, py + 66 * k, 40, C.alert, 'center');
      const N = 10, gap = 4 * k, bw = (pw - 36 * k - gap * (N - 1)) / N;
      for (let i = 0; i < N; i++) { c.fillStyle = i < n ? '#ff3a46' : 'rgba(120,20,26,0.55)'; c.fillRect(px + 18 * k + i * (bw + gap), py + 92 * k, bw, 9 * k); }
      this.text('INCOMING SHOCK WAVE', cx, py + 118 * k, 13, C.alert, 'center');
      // 第 44.78 版（使用者指定，測試用）：這一發的鎖定模式，寫在面板右邊的空白處；參數面板「震盪束」的 modeHint = 0 關掉
      if ((S2C.beam as any).modeHint) {
        const mx = px + pw + 16 * k, lead = s2.beamLead;
        this.text(lead ? 'MODE B' : 'MODE A', mx, py + 28 * k, 16, C.alert, 'left');
        this.text(lead ? '倒數 2 秒鎖定' : '倒數 1 秒鎖定', mx, py + 52 * k, 13, C.alert, 'left');
        this.text(lead ? '打前置量（預測位置）' : '打你當下的位置', mx, py + 72 * k, 13, C.alert, 'left');
      }
    }
  }

  // ------------------------------------------------------------ 俯仰刻度、人工地平線、機鼻基準、速度向量
  /** 第 45.03 版：機尾視角的速度、高度：投影機翼兩端的位置，放在翼尖外側（跟著畫面上的機翼走，限制在畫面中央一帶） */
  private drawTailReadouts(pl: Aircraft, boreY: number | null) {
    const s = pl.state, k = this.k, cx = this.w / 2, cy = this.h / 2;
    const tips = pl.def.visualEffectsAnchors.wingtips; let half = 6;
    for (const w of tips) half = Math.max(half, Math.abs(w[0]));
    const a = this.project(_v2.copy(pl.pos).addScaledVector(s.right, -half)), b = this.project(_v3.copy(pl.pos).addScaledVector(s.right, half));
    let ly = cy + 60 * k, lx = cx - 150 * k, rx = cx + 150 * k;
    if (a.front && b.front) {
      const yL = Math.min(a.x, b.x) === a.x ? a.y : b.y, yR = Math.min(a.x, b.x) === a.x ? b.y : a.y;
      ly = clamp((yL + yR) / 2, cy - 120 * k, cy + 220 * k);
      lx = clamp(Math.min(a.x, b.x) - 40 * k, cx - 420 * k, cx - 120 * k); rx = clamp(Math.max(a.x, b.x) + 40 * k, cx + 120 * k, cx + 420 * k);
    }
    // 45.86（使用者：機尾視角 SPEED 與 ALT 的位置要提高一些，現在很接近機翼；要跟預設準心位置一樣高）：
    //   高度改成和機鼻基準（W 形準心，機頭前方 4000 m 的投影）同高；左右仍放在翼尖外側。用右類比轉鏡頭時準心會離開預設位置，這時維持上一個高度
    if (boreY !== null) ly = clamp(boreY, cy - 260 * k, cy + 220 * k);
    else if (this.tailRO) ly = this.tailRO.y;
    // 平滑：機翼投影每幀會晃，數值框不要跟著抖
    const sm = this.tailRO || (this.tailRO = { y: ly, l: lx, r: rx }), f = clamp(this.dtHud * 6, 0, 1);
    sm.y += (ly - sm.y) * f; sm.l += (lx - sm.l) * f; sm.r += (rx - sm.r) * f;
    const pent = (tipX: number, dir: number, label: string, val: string, col: string) => {
      const bw = 82 * k, bh = 31 * k, tip = 15 * k, x0 = tipX - dir * tip, x1 = x0 - dir * bw, y = sm.y, y0 = y - bh / 2, y1 = y + bh / 2;
      this.line([x0, y0, tipX, y, x0, y1, x1, y1, x1, y0], col, 2, true);
      this.text(val, dir > 0 ? x0 - 2 * k : x1 - 4 * k, y + 1, 25, col, 'right');
      this.text(label, dir > 0 ? x1 - 4 * k : x0 + 2 * k, y - bh / 2 - 15 * k, 25, col, 'left');
    };
    const spCol = s.stalled || s.stallWarn ? C.alert : C.hud;
    const gv = this.lastSim ? this.m3Gauge(this.lastSim, s.speed, pl.pos.y) : { spd: s.speed, alt: pl.pos.y };
    pent(sm.l, 1, 'SPEED', String(this.spd(gv.spd)), spCol);
    pent(sm.r, -1, 'ALT', String(this.alt(gv.alt)), C.hud);
    if (s.afterburner) { const x = sm.l - 15 * k - 82 * k; this.box(x, sm.y + 22 * k, 44 * k, 22 * k, C.warn, 1.6); this.text('A/B', x + 22 * k, sm.y + 34 * k, 17, C.warn, 'center'); }
  }
  private tailRO: { y: number; l: number; r: number } | null = null;
  private drawAttitude(pl: Aircraft, bore: Proj, tail = false) {
    const c = this.ctx, s = pl.state, k = this.k;
    const cp = this.cam.position;
    // 俯仰刻度畫在「通過機鼻與天頂的垂直面」上（第 41.9 版）：
    //   平面的法線平常用 機鼻 × 天頂；機鼻接近垂直時改用機翼方向的水平分量（這時航向沒有意義，機翼方向仍然穩定），
    //   並保持和上一幀同號，所以拉過 90° 時刻度不會消失，而是繼續往下數（翻過頭頂後 85、80…，倒飛時看到的是翻轉的刻度）。
    const fy = s.fwd.y;
    _n1.crossVectors(s.fwd, UP);
    if (_n1.lengthSq() > 1e-8) _n1.normalize();
    _n2.set(s.right.x, 0, s.right.z);
    if (_n2.lengthSq() > 1e-8) _n2.normalize();
    if (_n1.dot(this.ladN) < 0) _n1.negate();
    if (_n2.dot(this.ladN) < 0) _n2.negate();
    const wv = clamp((Math.abs(fy) - 0.85) / 0.12, 0, 1);
    _n1.multiplyScalar(1 - wv).addScaledVector(_n2, wv);
    if (_n1.lengthSq() > 1e-6) this.ladN.copy(_n1.normalize());
    const N = this.ladN, Hd = _hd.crossVectors(UP, N).normalize();
    const dirAt = (th: number) => _v2.copy(Hd).multiplyScalar(Math.cos(th)).addScaledVector(UP, Math.sin(th)).multiplyScalar(20000).add(cp);
    const thNose = Math.atan2(s.fwd.dot(UP), s.fwd.dot(Hd)) / DEG;
    c.save();
    c.beginPath(); c.rect(this.w / 2 - 226 * k, this.h / 2 - 196 * k, 452 * k, 382 * k); c.clip();      // 只畫在中央框內
    for (let t = -175; t <= 180 && !tail; t += 5) {
      let dd = t - thNose; dd -= Math.round(dd / 360) * 360;
      if (Math.abs(dd) > 17) continue;
      const th = t * DEG, sn = Math.sin(th), cs = Math.cos(th);
      const el = Math.round(Math.asin(Math.max(-1, Math.min(1, sn))) / DEG);      // 這條線離地平線的角度：0～90，負的在地平線以下
      const a = this.project(dirAt(th));
      // 往地平線的方向：|sin| 變小的那一邊
      const step = (sn * cs > 1e-6 ? -0.6 : sn * cs < -1e-6 ? 0.6 : (cs >= 0 ? -0.6 : 0.6)) * DEG;
      const b = this.project(dirAt(th + (Math.abs(el) === 90 ? -0.6 * DEG : step)));
      if (!a.front || !b.front) continue;
      let tx = b.x - a.x, ty = b.y - a.y; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;      // 螢幕上「往地平線」的方向
      const ux = -ty, uy = tx;                                                                         // 刻度線本身的方向
      if (el === 0) {
        for (const sd of [-1, 1]) this.line([a.x + ux * sd * 52 * k, a.y + uy * sd * 52 * k, a.x + ux * sd * 128 * k, a.y + uy * sd * 128 * k], C.white, 2.4);
        continue;
      }
      if (el < 0) c.setLineDash([7 * k, 5 * k]);
      // 橫槓由內端向外、朝遠離地平線的方向傾斜；角度越大傾斜越多（傾斜角 = 角度的一半）。
      // 天頂（90°）那一條是平的：兩側的 85° 都朝它收攏（第 41.9 版）。
      // 數字放在槓的外側、和這一條的位置同高（不跟著傾斜），天頂附近兩邊的 85° 才不會擠在一起。
      const tilt = Math.abs(el) === 90 ? 0 : (Math.abs(el) / 2) * DEG, ct = Math.cos(tilt), st2 = Math.sin(tilt), len = 46 * k;
      const ends: number[][] = [];
      for (const sd of [-1, 1]) {
        const x0 = a.x + ux * sd * 50 * k, y0 = a.y + uy * sd * 50 * k;
        const dx = ux * sd * ct - tx * st2, dy = uy * sd * ct - ty * st2;
        const x1 = x0 + dx * len, y1 = y0 + dy * len;
        this.line([x0, y0, x1, y1, x1 + tx * 7 * k, y1 + ty * 7 * k], C.hud, 1.8);      // 末端小腳指向地平線
        const lo = (50 + len / k * ct + 20) * k;
        ends.push([a.x + ux * sd * lo, a.y + uy * sd * lo + 5 * k]);
      }
      c.setLineDash([]);
      for (const e2 of ends) this.text(String(el), e2[0], e2[1], 15, C.hud, 'center');
    }
    c.restore();
    // 機鼻基準：W 形水線符號
    const x = bore.x, y = bore.y;
    this.line([x - 24 * k, y, x - 12 * k, y, x - 6 * k, y + 9 * k, x, y, x + 6 * k, y + 9 * k, x + 12 * k, y, x + 24 * k, y], C.hud, 2.2);
    // 速度向量（飛行路徑標記）：圓圈加左右與上方短線
    if (s.speed > 20) {
      const fp = this.project(_v2.copy(pl.pos).addScaledVector(s.vel, 4000 / s.speed));
      if (fp.front) {
        const { x, y } = fp;
        c.beginPath(); c.arc(x, y, 7 * k, 0, Math.PI * 2); this.strokeGlow(C.hud, 2);
        this.line([x - 20 * k, y, x - 7 * k, y]); this.line([x + 7 * k, y, x + 20 * k, y]); this.line([x, y - 7 * k, x, y - 15 * k]);
      }
    }
  }

  // ------------------------------------------------------------ 中央框：方括號、航向、空速、高度、油門
  private drawCenter(pl: Aircraft, sim: Sim) {
    const c = this.ctx, s = pl.state, k = this.k, cx = this.w / 2, cy = this.h / 2;
    const fw = 240 * k, top = cy - 205 * k, bot = cy + 195 * k, L = cx - fw, R = cx + fw, H = bot - top;
    // 左右直線、上下方括號、四分之一刻度
    this.line([L + 16 * k, top, L, top, L, bot, L + 16 * k, bot], C.hud, 2);
    this.line([R - 16 * k, top, R, top, R, bot, R - 16 * k, bot], C.hud, 2);
    for (const f of [0.25, 0.5, 0.75]) { this.line([L, top + H * f, L + 13 * k, top + H * f], C.hud, 2); this.line([R, top + H * f, R - 13 * k, top + H * f], C.hud, 2); }

    // 油門：左框線內側的直條，由底部往上；中間 = 巡航，頂端 = 後燃器
    const inp = pl.input;
    let tv = 0.5;
    if (s.afterburner) tv = 1; else if (inp.highG) tv = 0.5; else if (inp.brake > 0.05 && inp.throttle < 0.05) tv = 0.5 - 0.5 * inp.brake; else tv = 0.5 + 0.42 * clamp(inp.throttle, 0, 1);
    this.glow(C.hud); c.fillStyle = s.afterburner ? C.warn : C.hud;
    c.fillRect(L + 5 * k, bot - H * tv, 5 * k, H * tv);
    if (s.afterburner) { this.box(L + 16 * k, top + 6 * k, 44 * k, 22 * k, C.warn, 1.6); this.text('A/B', L + 38 * k, top + 18 * k, 17, C.warn, 'center'); }

    // 航向：框的正上方。中央為數字，兩側為方位字母，下方一排刻度
    const hdg = headingOf(s.fwd), hy = top - 25 * k, ppd = (120 * k) / 45;
    c.save(); c.beginPath(); c.rect(cx - 150 * k, hy - 22 * k, 300 * k, 46 * k); c.clip();
    for (let d = Math.ceil((hdg - 56) / 11.25) * 11.25; d <= hdg + 56; d += 11.25) {
      const xx = cx + (d - hdg) * ppd, major = Math.abs(d / 45 - Math.round(d / 45)) < 1e-6;
      this.line([xx, hy + 14 * k, xx, hy + (major ? 22 : 18) * k], C.hud, 1.6);
    }
    for (const [deg, name] of COMPASS) {
      let off = deg - hdg; while (off > 180) off -= 360; while (off < -180) off += 360;
      if (Math.abs(off) > 52 || Math.abs(off) < 14) continue;
      this.text(name, cx + off * ppd, hy, 25, C.hud, 'center');
    }
    c.restore();
    this.text(String(Math.round(hdg) % 360), cx, hy, 25, C.hud, 'center');

    // 五邊形數值框（尖端朝向中央框）與旁邊會隨數值捲動的刻度
    const pent = (tipX: number, dir: number, label: string, val: string, col: string) => {
      const bw = 82 * k, bh = 31 * k, tip = 15 * k, x0 = tipX - dir * tip, x1 = x0 - dir * bw, y0 = cy - bh / 2, y1 = cy + bh / 2;
      this.line([x0, y0, tipX, cy, x0, y1, x1, y1, x1, y0], col, 2, true);
      this.text(val, dir > 0 ? x0 - 2 * k : x1 - 4 * k, cy + 1, 25, col, 'right');
      this.text(label, dir > 0 ? x1 - 4 * k : x0 + 2 * k, cy - bh / 2 - 15 * k, 25, col, 'left');
    };
    const tape = (x: number, dir: number, value: number, unit: number) => {
      // 每格 = unit，數值變化時刻度上下捲動
      const sp = 7.5 * k, half = 75 * k, off = ((value / unit) % 1) * sp;
      c.save(); c.beginPath(); c.rect(x - 20 * k, cy - half, 40 * k, half * 2); c.clip();
      const base = Math.floor(value / unit);
      for (let i = -12; i <= 12; i++) {
        const yy = cy + off - i * sp, n = base + i;
        if (n < 0) continue;
        this.line([x, yy, x + dir * (n % 5 === 0 ? 15 : 9) * k, yy], C.hud, 1.5);
      }
      c.restore();
    };
    const spCol = s.stalled || s.stallWarn ? C.alert : C.hud;
    const gv = this.m3Gauge(sim, s.speed, pl.pos.y);      // 第 45.29 版：Hastur 的儀表造假（速度、高度顯示被改寫）
    tape(L - 8 * k, -1, this.spd(gv.spd), 10);
    pent(L - 27 * k, 1, 'SPEED', String(this.spd(gv.spd)), spCol);
    tape(R + 8 * k, 1, this.alt(gv.alt), 50);
    pent(R + 27 * k, -1, 'ALT', String(this.alt(gv.alt)), C.hud);
    // 右框線上的小三角：選定目標與自機的高度差（上 = 目標較高）
    const t = pl.target;
    if (t && t.active) {
      const my = cy - clamp((t.pos.y - pl.pos.y) / 3000, -1, 1) * (H / 2 - 12 * k);
      this.line([R - 12 * k, my - 6 * k, R - 1 * k, my, R - 12 * k, my + 6 * k], C.hud, 1.6, true);
    }
    void sim;
  }

  // ------------------------------------------------------------ 兵裝清單、損傷、機體圖示
  private drawWeapons(pl: Aircraft) {
    const c = this.ctx, k = this.k, ws = pl.weapons;
    // 第 45.92 版（手機實測：兵裝清單、機體圖示被右下的 兵裝／飛彈／機砲 鈕蓋住）：有觸控按鈕時整組搬到右上那排按鈕的下方
    const tu = this.touchUI, xr = tu ? this.w - 20 : this.w - 95 * k, xn = xr - 148 * k, lh = 33 * k, y0w = tu ? Math.max(64, this.h * 0.15) : this.h - 380 * k;
    let y = y0w;
    const row = (name: string, count: string, sel: boolean, col: string) => {
      if (sel) this.text('>', xn - 24 * k, y, 27, col, 'left');
      this.text(name, xn, y, 27, col, 'left'); this.text(count, xr, y, 27, col, 'right'); y += lh;
    };
    row('GUN', ws.infiniteGun ? '∞' : ws.gunAmmo > 0 ? String(ws.gunAmmo) : '---', false, ws.infiniteGun || ws.gunAmmo > 0 ? C.hud : C.dim);
    const kinds = ['std', 'sp1', 'sp2'];
    for (const kd of kinds) {
      const i = ws.slots.findIndex((s) => s.kind === kd);
      if (i < 0) { row('-----', '---', false, C.dim); continue; }
      const sl = ws.slots[i];
      row(sl.def.name, sl.ammo > 0 ? String(sl.ammo) : '---', i === ws.selected, sl.ammo > 0 ? C.hud : C.dim);
    }
    row('FLR', String(pl.flares), false, pl.flares > 0 ? C.hud : C.dim);
    const dmg = pl.damagePct, dcol = dmg >= 75 ? C.alert : dmg >= 45 ? C.warn : C.hud;
    row('DMG', dmg + '%', false, dcol);

    // 機體俯視圖示（依損傷變色）＋ 左右兩枚飛彈圖示（顯示目前兵裝的掛架裝填進度）
    const ix = tu ? xn - 110 * k - 10 : this.w - 213 * k, iy = tu ? y0w + 2.5 * lh : this.h - 125 * k;
    const P = (pts: number[]) => pts.map((v, i) => (i % 2 ? iy + v * k : ix + v * k));
    const fillCol = dcol === C.hud ? 'rgba(134,255,180,0.28)' : dmg >= 75 ? 'rgba(255,77,94,0.3)' : 'rgba(255,216,102,0.3)';
    // 機體圖示：由實際的 3D 模型從正上方投影出來（機鼻朝上）；做不出來時才用舊的簡化輪廓
    const icon = aircraftIcon(pl.def, dcol, fillCol);
    if (icon) {
      const ih = 136 * k, iw = ih * icon.width / icon.height, sc2 = Math.min(1, (140 * k) / iw);      // 高度固定；翼展太寬的機種等比例縮小，不會壓到兩側的飛彈圖示
      c.drawImage(icon, ix - iw * sc2 / 2, iy + 2 * k - ih * sc2 / 2, iw * sc2, ih * sc2);
    } else {
      this.glow(dcol); c.fillStyle = fillCol;
      const half = SILHOUETTES[pl.def.modelAsset] || SILHOUETTES.fa18e;
      const full: number[] = [];
      for (let i = 0; i < half.length; i += 2) full.push(half[i], half[i + 1]);
      for (let i = half.length - 2; i >= 0; i -= 2) if (half[i] !== 0) full.push(-half[i], half[i + 1]);
      const body = P(full);
      c.beginPath(); c.moveTo(body[0], body[1]); for (let i = 2; i < body.length; i += 2) c.lineTo(body[i], body[i + 1]); c.closePath(); c.fill();
      this.line(body, dcol, 1.8, true);
    }
    // 兵裝圖示（第 41.9 版）：形狀依目前兵裝（MSL、QAAM、4AAM、HVAA、SAAM、EML 各不同），數量 = 掛架數（左右各半）；
    //   裝填中由下往上填滿（填滿的邊緣有一條亮線），裝填完成時整個亮起、閃一下，並在畫面中央偏下方顯示「兵裝名 READY」
    const cur = ws.current, nr = cur.rails.length, per = Math.ceil(nr / 2);
    for (let n = 0; n < nr; n++) {
      const sx = n % 2 === 0 ? -1 : 1, j = Math.floor(n / 2);
      const mx = ix + sx * (84 + j * 20) * k, t = cur.rails[n], ready = cur.ammo > 0 && t <= 0, prog = cur.ammo > 0 ? clamp(1 - t / cur.def.reload, 0, 1) : 0;
      const sh = this.weaponShape(cur.def.id, mx, iy, k, per > 1 ? 0.78 : 1);
      const col = ready ? C.hud : C.dim;
      const top = iy - 34 * k, bot = iy + 38 * k, H = bot - top;
      const path = () => { c.beginPath(); for (const poly of sh) { c.moveTo(poly[0], poly[1]); for (let i = 2; i < poly.length; i += 2) c.lineTo(poly[i], poly[i + 1]); c.closePath(); } };
      if (prog > 0) {
        c.save(); c.beginPath(); c.rect(mx - 18 * k, bot - H * prog, 36 * k, H * prog); c.clip();
        path(); this.glow(col);
        const flash = ready ? clamp(1 - (this.hudClock - (this.readyAt[n] ?? -9)) / 0.5, 0, 1) : 0;
        c.fillStyle = ready ? `rgba(${Math.round(134 + 121 * flash)},255,${Math.round(180 + 75 * flash)},${0.78 + 0.2 * flash})` : 'rgba(134,255,180,0.42)';
        c.fill(); c.restore();
        if (!ready) { const yy = bot - H * prog; c.globalAlpha = 0.9; this.line([mx - 11 * k, yy, mx + 11 * k, yy], C.white, 1.6); c.globalAlpha = 1; }
      }
      for (const poly of sh) this.line(poly, col, 1.6, true);
      // 裝填完成的瞬間
      const was = this.railPrev[n];
      if (ready && was !== undefined && !was && this.railWs === cur) this.readyAt[n] = this.hudClock;
      this.railPrev[n] = ready;
    }
    if (this.railWs !== cur) { this.railWs = cur; this.readyAt = []; }
    const lastReady = Math.max(-9, ...this.readyAt.filter((v) => v !== undefined));
    const ra = clamp(1.2 - (this.hudClock - lastReady), 0, 1);
    // 第 41.10 版：READY 顯示在畫面中央的 HUD 偏下方（中央框內、SHOOT 的上方），不在右下角
    if (ra > 0) { c.globalAlpha = ra; this.text(`${cur.def.name} READY`, this.w / 2, this.h / 2 + 100 * k, 22, C.hud, 'center'); c.globalAlpha = 1; }
    // 第 44.19 版：原創特殊兵裝的狀態（作用時間、反轉數、模式、能量…）：右下兵裝欄上方，一行一個
    const sw = (pl as any).__sim?.sw;
    if (sw) {
      const L: string[] = sw.hud(pl);
      if (cur.def.id === 'SPECTER') { const r = sw.rear; L.unshift(r.target ? (r.p >= 1 ? 'REAR LOCK' : `REAR LOCK ${Math.round(r.p * 100)}%`) : 'NO REAR TARGET'); }
      let yy = tu ? y0w + 6 * lh + 30 * k + (L.length - 1) * 26 * k : this.h - 420 * k;
      for (let i = L.length - 1; i >= 0; i--) { this.text(L[i], tu ? xr : this.w - 95 * k, yy, 20, C.friend, 'right'); yy -= 26 * k; }
    }
  }

  // ------------------------------------------------------------ 目標框、選定／鎖定、距離與機種、目標指引三角形、機砲準星
  /** 第 44.65 版：選中的目標（最上層）與 NEXT（第二層）延後到其他 HUD 都畫完才畫；drawTargets 每幀重設 */
  private topTargets: (() => void) | null = null;
  private drawTargets(sim: Sim, pl: Aircraft, bore: Proj) {
    const c = this.ctx, k = this.k, ws = pl.weapons, cx = this.w / 2, cy = this.h / 2;
    const focal = (this.h / 2) / Math.tan(((this.cam as THREE.PerspectiveCamera).fov * DEG) / 2);
    let selP: Proj | null = null, selSize = 0, selD = 0;
    interface Ent { ac: Aircraft; p: Proj; d: number; size: number; fs: number; lines: string[]; lw: number; show: boolean; rect: [number, number, number, number] }
    if (this.hudClock - this.nextAt > 0.1) { this.nextAt = this.hudClock; this.nextTgt = pl.alive ? sim.peekNextTarget(pl) : null; }
    const nxt = this.nextTgt && this.nextTgt.active ? this.nextTgt : null;
    const ents: Ent[] = [];
    // 第 41.45 版：匿蹤機。從雷達上消失時，指引箭頭與雷達上的箭頭淡出；這時如果它不在 HUD 中央框裡，框也淡出消失（就算在可選擇、飛彈射程內也一樣）
    {
      const fr = Math.min(1, this.dtHud / 0.35);
      for (const ac of sim.aircraft) {
        if (!ac.active || !sim.isStealth(ac)) { ac.hidden = false; ac.boxA = 1; ac.arrowA = 1; continue; }
        const p = this.project(ac.pos);
        const inC = p.on && p.x > cx - 226 * k && p.x < cx + 226 * k && p.y > cy - 196 * k && p.y < cy + 186 * k;
        ac.hidden = ac.cloakT > 0 && (!inC || ac.plasma);      // 第 41.47 版：電漿匿蹤連中央框裡的框也消失
        ac.boxA += ((ac.hidden ? 0 : 1) - ac.boxA) * fr; ac.arrowA += ((ac.cloakT > 0 ? 0 : 1) - ac.arrowA) * fr;
        if (ac.boxA < 0.02) ac.boxA = 0; if (ac.arrowA < 0.02) ac.arrowA = 0; if (ac.boxA > 0.98) ac.boxA = 1; if (ac.arrowA > 0.98) ac.arrowA = 1;
      }
    }
    this.edgeUsedL.length = 0; this.edgeUsedR.length = 0;
    const tunOn = terrainMap() === 'D03', tunSee = tunOn ? tunnelViewer(pl.pos.x, pl.pos.y, pl.pos.z, true) : null;
    for (const ac of sim.entities) {
      if (ac === pl || !ac.active) continue;
      // 45.61（使用者：隧道裡面不要看見隧道外的單位）：隔著觀音山的山體（一邊在隧道裡、一邊在外面，而且不是從洞口看得到）不標示
      if (tunSee && !tunSee(ac.pos.x, ac.pos.y, ac.pos.z)) continue;
      const gnd = !!(ac as any).ground;
      // 45.86（使用者：除了我方那四架飛機以外，其他我方單位沒有進入 45000 ft 內都不顯示）：
      //   玩家小隊（玩家＋3 僚機，game/hudRange.ts 的 isSquad）永遠標示；其他我方單位（艦艇、地面單位、RAVEN 1、特殊兵裝放出的單元…）
      //   進入 ALLY_HUD_M（45.94 起 15000 ft＝4572 m；原 45000 ft）內才畫框、名字與畫面邊緣的箭頭。雷達不受影響。原本只有我方艦艇有 20 公里的限制
      if (!allyHudVisible(ac, pl)) continue;
      const p = this.project(ac.pos), d = ac.pos.distanceTo(pl.pos);
      // 順序固定是：進入 HUD 距離先出現框 → 進入可選擇距離才會被選定 → 再依飛彈射程鎖定。
      // 「選定」的標示（指引三角形、雷達上的閃爍）只給「已選定而且框已經出現」的目標；還沒有框的敵機一律不顯示這些（第 41.1 版）
      const hudR = hudRangeM(pl);      // 第 41.73 版：NUKE 這種鎖定距離很遠的兵裝，HUD 框跟著放大（第 44.37 版：抽成 game/hudRange.ts，配樂也用同一條）
      const enemy = ac.faction === 'enemy', sel = ac === pl.target && d <= hudR && !(ac.hidden && ac.boxA <= 0);      // 第 44.41 版：框淡出完的匿蹤目標，指引三角形等選定標示也不畫
      if (sel) { selP = p; selD = d; }
      if (!p.on) {
        if (!enemy && !gnd) this.edgeName(p, ac.name);        // 僚機在畫面外：畫面邊緣的箭頭與名字（艦艇不標）
        continue;
      }
      const bp = (ac as any).bossPart ? ((ac as any).isHull ? 2 : 1) : 0;      // 第 42 版：Stingray 本體的框大一點；部件的框小（幾十個擠在一起），選定的那個才放大
      const size = bp === 2 ? clamp((ac.radius * 2.4 * focal) / Math.max(d, 1), 60 * k, 260 * k) * 0.5 :      /* 第 44.70 版（使用者指定）：ANZU 本體的框 50%（30～130） */ bp === 1 ? clamp((ac.radius * 2.2 * focal) / Math.max(d, 1), (ac === pl.target ? 30 : 12) * k, 70 * k)
        : clamp((ac.radius * 2.4 * focal) / Math.max(d, 1), (enemy ? 38 : 30) * k, 120 * k), h2 = size / 2;
      if (sel) selSize = size;
      if (enemy && d > hudR) continue;      // HUD 還沒察覺：超過 HUD 距離的敵機不畫框（肉眼可能看得見機體）
      if (!enemy) {
        this.box(p.x - h2, p.y - h2, size, size, C.friend, 1.6);
        // 第 45.92 版（手機實測第三關：我方 AA GUN／SAM／DDG 的名字大量互相重疊、壓到 SPEED／ALT）：有觸控按鈕時地面友軍也只在 6 km 內標名字
        if (d < 6000 || (gnd && !this.touchUI)) this.text(gnd ? ac.def.shortName : ac.name, p.x + h2 + 7 * k, p.y - h2 + 7 * k, 16, C.friend, 'left');
        continue;
      }
      // 敵機標籤：距離（上）、機種（中）、具名王牌再加一行名字；緊貼框的右側
      const fs = sel ? 20 : 16;
      // 第 41.14 版：地面、海上目標平常只有白框，選定之後才標距離與名稱
      const quiet = gnd && ac !== pl.target && ac !== nxt && !ws.locks.some(l => l.target === ac && l.locked);
      const lines = quiet ? [] : [this.dist(d), ac.def.shortName.toUpperCase()];
      if (ac.pilot && !quiet) lines.push(ac.pilot);
      c.font = `${Math.max(9, Math.round(fs * k))}px ${FONT}`;
      const lw = lines.length ? Math.max(...lines.map((t) => c.measureText(t).width)) : 0;
      ents.push({ ac, p, d, size, fs, lines, lw, show: true, rect: quiet ? [p.x, p.y, 0, 0] : [p.x + h2 + 4 * k, p.y - h2 - 4 * k, lw + 8 * k, lines.length * fs * 0.95 * k + 8 * k] });
    }
    // 標籤重疊時，距離近的優先：由近到遠檢查，與較近目標的標籤或目標框重疊者不顯示文字
    ents.sort((a, b) => a.d - b.d);
    const hit = (r: number[], q: number[]) => r[0] < q[0] + q[2] && r[0] + r[2] > q[0] && r[1] < q[1] + q[3] && r[1] + r[3] > q[1];
    for (let i = 0; i < ents.length; i++) for (let j = 0; j < i; j++) {
      const n = ents[j];
      if ((n.show && hit(ents[i].rect, n.rect)) || hit(ents[i].rect, [n.p.x - n.size / 2, n.p.y - n.size / 2, n.size, n.size])) { ents[i].show = false; break; }
    }
    // NEXT 預覽（每 0.1 秒更新一次；只預覽、不改選取）

    // 由遠到近繪製，最近的目標畫在最上層
    // 第 44.65 版（使用者指定）：選中的目標永遠在 HUD 最上層、NEXT 第二層——這裡先不畫，等其他 HUD 都畫完（drawTopTargets）
    const drawEnt = (e: Ent) => {
      const { ac, p, d, size, fs, lines, show, rect } = e, h2 = size / 2, sel = ac === pl.target;
      const priority = ac === nxt || sel || ws.locks.some(l => l.target === ac && l.locked);
      const alpha = priority && !ac.hidden ? 1 : ac.boxA;      // 第 44.41 版（使用者指定）：照 41.45／41.47 的規則，選定的目標匿蹤時框也一樣淡出（原本選定的照樣全亮）
      if (alpha <= 0) return;      // 匿蹤中、框已經完全淡出
      c.save(); c.globalAlpha = alpha;
      const lock = ws.locks.find((l) => l.target === ac), locked = !!lock && lock.locked;
      // 規則（依 AC8）：一般敵機與選定的目標都是綠框，選定的目標在框的左上角多一個小箭頭；鎖定完成才變紅框（看到紅框就能開火）
      // 第 41.11 版：地面、海上目標是白色、稍微透明的框（鎖定完成一樣變紅）
      const col = locked ? C.tgt : (ac as any).isHull ? C.warn : (ac as any).ground ? C.gnd : C.hud;
      // 第 42.28 版（使用者更正，依 AC7 研究文件）：虛線只表示「被遮蔽」（地形擋住；或在 Stingray 本體下方看它的部位）；
      //   未選定＝一般細實線；選定＝加粗＋閃爍＋左上角小箭頭；鎖定完成＝紅色實線（＋菱形框＝可發射，閃爍停止）；
      //   鎖定過程中＝菱形框依鎖定速度由機鼻移向框，選定框不消失。
      //   框形：空中目標（含 Stingray 本體與部件）＝方形；地面、海上目標＝橫放的六角形（上下平邊、左右尖角）。
      const surf = !!(ac as any).ground && !(ac as any).bossPart;
      const occl = !lineOfSight(pl.pos.x, pl.pos.y, pl.pos.z, ac.pos.x, ac.pos.y, ac.pos.z) || (!!(ac as any).bossPart && !(ac as any).isHull && belowStingray(pl.pos.y));
      if (occl) c.setLineDash([6 * k, 5 * k]);
      if (sel && !locked) c.globalAlpha = alpha * (0.62 + 0.38 * Math.cos(this.hudClock * Math.PI * 2 * 1.25));      // 選定閃爍（不會完全消失）
      const lw = sel || locked ? 2.6 : 1.8, hx = h2 * 1.1, hy = h2 * 0.95;
      if (surf) this.line([p.x - hx, p.y, p.x - hx * 0.5, p.y - hy * 0.87, p.x + hx * 0.5, p.y - hy * 0.87, p.x + hx, p.y, p.x + hx * 0.5, p.y + hy * 0.87, p.x - hx * 0.5, p.y + hy * 0.87], col, lw, true);
      else this.box(p.x - h2, p.y - h2, size, size, col, lw);
      c.globalAlpha = alpha;
      c.setLineDash([]);
      // 目前兵裝鎖不到的目標（例如 QAAM、4AAM、HVAA 對地面、海上目標）：方框裡畫一個大叉（依 AC8）
      if (!ws.canTarget(ac)) {
        const q = h2 * 0.92;
        c.globalAlpha = 0.85;
        const xc = (ac as any).ground ? C.gnd : C.hud;        // 第 41.14 版：地面目標的叉和框一樣是白色
        this.line([p.x - q, p.y - q, p.x + q, p.y + q], xc, 2);
        this.line([p.x + q, p.y - q, p.x - q, p.y + q], xc, 2);
        c.globalAlpha = 1;
      }
      if (sel) {
        // 左上角的小箭頭：在框外，斜指向框的左上角
        const ax = p.x - h2 - 3 * k, ay = p.y - h2 - 3 * k, L = 15 * k, W = 6 * k;
        c.beginPath(); c.moveTo(ax, ay); c.lineTo(ax - L + W * 0.3, ay - L * 0.45); c.lineTo(ax - L * 0.45, ay - L + W * 0.3); c.closePath();
        c.fillStyle = col; c.fill(); this.strokeGlow(col, 1.4);
      }
      if (nxt && ac === nxt && !sel) {
        // 第 42.27 版（研究文件）：NEXT＝下一次按 △ 會選到的目標（轉動機頭會改變）；畫在框的左下角外側，不是任務優先級
        const nx = p.x - h2, ny = p.y + h2;
        this.line([nx, ny, nx - 7 * k, ny + 8 * k], C.hud, 1.4);
        this.text('NEXT', nx - 9 * k, ny + 11 * k, 15, C.hud, 'right');
      }
      if (ac.ace) {
        // 敵方王牌：框外四角加粗角標，左上標 ACE
        const q = 9 * k, g = 5 * k;
        const ac2 = ac.boss ? C.warn : C.tgt;      // 第 41.55 版：頭目黃色，其他王牌和一般目標一樣紅色
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) this.line([p.x + sx * (h2 + g), p.y + sy * (h2 + g - q), p.x + sx * (h2 + g), p.y + sy * (h2 + g), p.x + sx * (h2 + g - q), p.y + sy * (h2 + g)], ac2, 2.6);
        this.text('ACE', p.x - h2 - 11 * k, p.y - h2 + 8 * k, 19, ac2, 'right');
        if (ac.tgt) this.text('TGT', p.x - h2 - 11 * k, p.y - h2 + 27 * k, 16, C.tgt, 'right');
      } else if (ac.tgt) this.text('TGT', p.x - h2 - 9 * k, p.y - h2 + 8 * k, 18, C.tgt, 'right');
      if (show || sel || locked || ac === nxt) {
lines.forEach((t, n) => this.text(t, Math.min(p.x + h2 + 7 * k, this.w - rect[2] - 5 * k), clamp(p.y - h2 + 7 * k, fs * k, this.h - rect[3]) + n * fs * 0.95 * k, fs, n === 2 ? (ac.boss ? C.warn : C.tgt) : C.hud, 'left'));      // 第 41.55 版：飛行員名字：頭目黃色、王牌紅色
      }
      if (lock && bore.front) {
        // 飛彈菱形：鎖定中由機鼻基準移向目標；鎖定完成後固定在框的中央並變紅
        const f = locked ? 1 : lock.progress;
        const mx = bore.x + (p.x - bore.x) * f, my = bore.y + (p.y - bore.y) * f, r = locked ? h2 * 0.72 : 13 * k;
        if (ws.readyRails() <= 0) c.setLineDash([4 * k, 4 * k]);        // 裝填中：虛線
        this.line([mx, my - r, mx + r, my, mx, my + r, mx - r, my], locked ? C.tgt : C.hud, locked ? 2.4 : 1.8, true);
        c.setLineDash([]);
      }
      c.restore();
      void d;
    };
    let entSel: Ent | null = null, entNext: Ent | null = null;
    for (let i = ents.length - 1; i >= 0; i--) {
      const e = ents[i];
      if (e.ac === pl.target) { entSel = e; continue; }
      if (nxt && e.ac === nxt) { entNext = e; continue; }
      drawEnt(e);
    }
    // ---- 目標指引（長三角形，Target Locator）：第 41.11 版依 AC7 研究規格重做（計算見 TargetLocator.ts）
    //   方向、長度依機體真實的機鼻；出畫面時顯示，回到畫面內時淡出。長度只看偏離機鼻的角度；鎖定與否不改顏色（紅色只留給真正鎖定的目標框）；尖端只標機型或王牌名字，不標距離。
    //   第 42.98 版（使用者指定）：距離條件改成「目前兵裝」的鎖定距離——超出就消失；不看是否鎖定；切換兵裝時跟著改用新兵裝的鎖定距離
    const t = pl.target;
    const tD = t && t.active ? t.pos.distanceTo(pl.pos) : Infinity;
    const locatorTarget = t && t.active && pl.alive && t.arrowA > 0.01 && tD <= ws.lockRange() ? t : null;
    this.locator.update(locatorTarget ? { playerPos: pl.pos, targetPos: locatorTarget.pos, fwd: pl.state.fwd, right: pl.state.right, up: pl.state.up, camera: this.cam, targetId: locatorTarget, center: { x: Math.min(1, (240 * k) / (this.w / 2)), y: Math.min(1, (200 * k) / (this.h / 2)) } } : null,
      this.dtHud, !!(pl.input.highG || pl.input.psm));
    const lo = this.locator;
    const drawLocator = () => { if (locatorTarget && lo.alpha * locatorTarget.arrowA > 0.01) {
      const cfg = lo.cfg, dx = lo.dirX, dy = lo.dirY;
      const r0 = cfg.baseRadiusPx * k, rT = (cfg.baseRadiusPx + lo.extension) * k, hw = cfg.halfWidthPx * k;
      const bx = cx + dx * r0, by = cy + dy * r0, tx = cx + dx * rT, ty = cy + dy * rT;
      c.save(); c.globalAlpha = lo.alpha * locatorTarget.arrowA;      // 第 41.45 版：匿蹤機消失中，指引箭頭淡出
      c.beginPath(); c.moveTo(bx - dy * hw, by + dx * hw); c.lineTo(tx, ty); c.lineTo(bx + dy * hw, by - dx * hw); c.closePath();
      this.strokeGlow(C.hud, 1.8);        // 空心的長三角形
      const label = locatorTarget.ace && locatorTarget.pilot ? locatorTarget.pilot : locatorTarget.def.shortName.toUpperCase();
      // 標籤放在尖端外側；靠近畫面邊緣時只移動文字，不改變三角形的方向
      const lx = clamp(tx + dx * 34 * k, 60 * k, this.w - 60 * k), ly = clamp(ty + dy * 20 * k + 6 * k, 24 * k, this.h - 20 * k);
      { const o1 = Math.max(1, Math.round(k)); c.save(); c.shadowColor = 'transparent'; c.font = `${Math.max(9, Math.round(20 * k))}px ${FONT}`; c.textAlign = 'center'; c.fillStyle = 'rgba(0,14,6,0.5)'; c.fillText(label, lx + o1, ly + o1); c.restore(); }      // 第 44.65 版：文字的深色陰影（textGlow 自己用光暈，另外補一層）
      this.textGlow(label, lx, ly, 20, locatorTarget.boss ? C.warn : locatorTarget.ace ? C.tgt : C.hud, 'center');
      c.restore();
    } };
    this.topTargets = () => {
      if (entNext) drawEnt(entNext);
      // 第 44.65 版（使用者指定）：選中的目標（方框、箭頭、文字、指引三角形）背後一層深色半透明陰影，往右下各偏 1，和其他 HUD 重疊時也看得清楚
      c.save();
      c.shadowColor = 'rgba(0,14,6,0.5)'; c.shadowBlur = 0; c.shadowOffsetX = c.shadowOffsetY = Math.max(1, Math.round(this.k));
      try { if (entSel) drawEnt(entSel); } finally { c.restore(); }
      drawLocator();      // 第 45.03 版（使用者指定）：指引三角形不要那層最上層的陰影
    };
    // ---- SHOOT 提示框：只給空中目標（依 AC8）
    if (t && t.active && !(t as any).ground && ws.hasLock(t) && selD < ws.lockRange() * 0.85 && selD > 350 && ws.readyRails() > 0) {
      this.box(cx - 51 * k, cy + 135 * k, 102 * k, 36 * k, C.hud, 2);
      this.text('SHOOT', cx, cy + 154 * k, 25, C.hud, 'center');
    }
    if (ws.current.def.multiLock > 1) {
      const n = ws.locks.filter((l) => l.locked).length;
      this.text(`${ws.current.def.name} [${String(n).padStart(2, '0')}/${String(ws.current.def.multiLock).padStart(2, '0')}]`, cx, cy + 190 * k + 22 * k, 19, n ? C.tgt : C.dim, 'center');
    }
    // ---- 機砲準星（第 41.3 版：自動追瞄）
    //   選定的目標進入機砲射程（× reticleRange）才出現。
    //   準星會自己移到「前置點」——依目標的速度、加速度與砲彈飛行時間算出來、砲彈一定會和目標相遇的位置——
    //   但只能在中央框裡面移動（範圍 = GUN.track × 中央框）。前置點在範圍內：準星壓在前置點上、轉紅，這時開火幾乎一定命中；
    //   第 43.01 版：前置點在範圍外 → 不出現準星（原本停在框的邊緣指方向）。
    //   砲彈一律朝準星射出（WeaponSystem.spawnBullet），所以「看到的準星位置」就是「砲彈去的地方」。
    if (!t || !t.active || !pl.alive || tD >= GUN.range * GUN.reticleRange || ws.gunAmmo <= 0) return;
    if (t.plasmaOn) {
      if (!bore.front) return;
      // 第 41.47 版：電漿匿蹤中的目標（一般匿蹤仍可被機砲追瞄）：機砲沒有自動追瞄、不知道目標是否在射程內——準星固定在機鼻方向、不變色、沒有射程弧
      const r = 22 * k, px = bore.x, py = bore.y;
      c.beginPath(); c.arc(px, py, r, 0, 7); this.strokeGlow(C.hud, 2);
      c.beginPath(); c.arc(px, py, 2.5 * k, 0, 7); c.fillStyle = C.hud; c.fill();
      for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) this.line([px + ux * r * 0.55, py + uy * r * 0.55, px + ux * r, py + uy * r], C.hud, 1.8);
    } else {
      gunSolution(pl, t, _lead);
      const lp = this.project(_lead), trk = clamp(GUN.track, 0, 1), inRange = tD < GUN.range;
      const r = 22 * k;
      let px: number, py: number, inside: boolean;
      if (trk > 0) {
        // 第 42.19 版（使用者回報：用右類比把鏡頭轉向左邊的敵人，機砲就自己瞄過去、甚至自動開火）：
        //   追瞄範圍原本是「畫面中央的框」，跟著鏡頭走——鏡頭轉到哪，機砲就能打到哪。改成以機體自己的座標判斷：
        //   前置點相對機鼻的左右、上下角度在範圍內才算（範圍 = 正常鏡頭下中央框對應的角度），和鏡頭往哪看無關
        const pc = this.cam as THREE.PerspectiveCamera, tv = Math.tan((pc.fov * Math.PI) / 360), half = this.h / 2;
        const hwA = Math.atan(((240 * k - r - 14 * k) * trk) / half * tv), upA = Math.atan(((205 * k - r - 14 * k) * trk) / half * tv), dnA = Math.atan(((195 * k - r - 14 * k) * trk) / half * tv);
        _q.copy(pl.state.quat).invert();
        _v2.copy(_lead).sub(pl.pos).applyQuaternion(_q);      // 前置點在機體座標（機鼻 = −Z）
        const fz = Math.max(1e-3, -_v2.z), ax = Math.atan2(_v2.x, fz), ay = Math.atan2(_v2.y, fz);
        inside = _v2.z < 0 && ax >= -hwA && ax <= hwA && ay >= -dnA && ay <= upA;
        const cx2 = _v2.z < 0 ? clamp(ax, -hwA, hwA) : Math.sign(_v2.x || 1) * hwA, cy2 = _v2.z < 0 ? clamp(ay, -dnA, upA) : (_v2.y >= 0 ? upA : -dnA);
        pl.gunAim.local.set(Math.tan(cx2), Math.tan(cy2), -1).normalize();
        // 第 43.01 版（使用者指定）：前置點沒進到中間區域就不出現準星（原本會停在框邊指方向）。
        //   沒有準星時也不追瞄：gunAim.target 留空，砲彈照機鼻方向射出（WeaponSystem.spawnBullet）
        if (inside) { pl.gunAim.target = t; pl.gunAim.on = true; pl.gunAim.t = sim.time; }
        // 準星畫在砲彈實際會去的方向（機體座標換回世界，投影到畫面）；不在畫面上就不畫
        _v.copy(pl.gunAim.local).applyQuaternion(pl.state.quat);
        const ap = inside ? this.project(_v2.copy(pl.pos).addScaledVector(_v, Math.max(50, _lead.distanceTo(pl.pos)))) : null;
        if (ap && ap.on) { px = ap.x; py = ap.y; } else { px = -1; py = -1; }
      } else {
        // 追瞄關閉：準星畫在前置點（不限範圍），只有機鼻附近 assistDeg 內才有輔助
        //   第 43.01 版：前置點要在中間區域（中央框）裡才畫
        const inBox = lp.on && Math.abs(lp.x - this.w / 2) <= 240 * k - r && lp.y >= this.h / 2 - (205 * k - r) && lp.y <= this.h / 2 + (195 * k - r);
        if (!inBox) { px = -1; py = -1; inside = false; } else { px = lp.x; py = lp.y; inside = this.assistOn(pl, t); }
      }
      if (px >= 0) {
        const on = inRange && inside;
        const col = on ? C.tgt : inRange ? C.hud : C.dim;
        // 目標框到準星之間拉一條細線：看得出準星跟著哪一架、領先多少
        if (selP && selP.on && Math.hypot(px - selP.x, py - selP.y) > r * 1.3) { c.globalAlpha = 0.5; this.line([selP.x, selP.y, px, py], col, 1.2); c.globalAlpha = 1; }
        c.beginPath(); c.arc(px, py, r, 0, 7); this.strokeGlow(col, on ? 3 : 2);
        c.beginPath(); c.arc(px, py, 2.5 * k, 0, 7); c.fillStyle = col; c.fill();
        for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) this.line([px + ux * r * 0.55, py + uy * r * 0.55, px + ux * r, py + uy * r], col, 1.8);
        // 射程弧：由 12 點鐘順時針，滿圈 = 剛進入射程，越近越短
        if (inRange) { c.beginPath(); c.arc(px, py, r + 6 * k, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(tD / GUN.range, 0.03, 1)); this.strokeGlow(col, 2.4); }
        if (on) this.text('GUN', px, py + r + 24 * k, 20, C.tgt, 'center');
      }
    }
  }

  /** 玩家瞄準輔助是否成立（機鼻與正確前置點的夾角夠小） */
  private assistOn(pl: Aircraft, t: Aircraft) {
    if (GUN.assistDeg <= 0) return false;
    gunSolution(pl, t, _lead);
    _v.subVectors(_lead, pl.pos).normalize();
    return Math.acos(clamp(_v.dot(pl.state.fwd), -1, 1)) < GUN.assistDeg * DEG;
  }

  /**
   * 無線電頭像（第 41.9 版）：微弱的訊號干擾——
   *   畫面分成細橫條，每條隨時間輕微左右擺動（波動）；偶爾有一條較亮的干擾帶由上往下掃過，掃過處錯位稍大；
   *   疊上一層會跳動的細雜訊（電子花）與很淡的掃描線。全部都很弱，不影響看清楚頭像。
   */
  private noiseTiles: HTMLCanvasElement[] = [];
  private hudClock = 0;
  private nextAt = -9; private nextTgt: Aircraft | null = null;
  /** G = 干擾強度倍率：平常 1；訊號很差（Tyrant 被擊落後的遺言）5 */
  private drawPortrait(im: CanvasImageSource, px: number, py: number, sz: number, G = 1) {
    const c = this.ctx, k = this.k, t = this.hudClock;
    const iw = (im as any).naturalWidth || (im as any).width || 1, ih = (im as any).naturalHeight || (im as any).height || 1;
    const N = 44, sh = ih / N, dh = sz / N;
    // 干擾帶：約 4.2 秒掃過一次；偶爾（約每 6 秒）有 0.15 秒稍強的抖動
    const band = ((t / 4.2) % 1) * 1.3 - 0.15;
    const burst = G > 1 ? ((t * 7.3) % 1 < 0.35 ? 1 : 0) : (t % 6.1) < 0.15 ? 1 : 0;      // 訊號差：大約每 0.14 秒就抖一次
    c.save();
    c.beginPath(); c.rect(px, py, sz, sz); c.clip();
    c.globalAlpha = 0.75;
    for (let i = 0; i < N; i++) {
      const y = i / N, inBand = Math.max(0, 1 - Math.abs(y - band) / 0.05);
      const dx = (Math.sin(t * 1.9 + i * 0.37) * 0.7 + inBand * Math.sin(t * 47 + i * 2.1) * 2.6 + burst * Math.sin(t * 90 + i * 5.3) * 3.2) * k * G;
      c.drawImage(im, 0, i * sh, iw, sh + 0.5, px + dx, py + i * dh, sz, dh + 0.6);
    }
    // 電子花：四張預先產生的雜訊輪流用，約每 60 毫秒換一張，位置也隨機錯開
    if (!this.noiseTiles.length) for (let n = 0; n < 4; n++) {
      const cv = document.createElement('canvas'); cv.width = cv.height = 96;
      const x = cv.getContext('2d')!, d = x.createImageData(96, 96);
      for (let j = 0; j < d.data.length; j += 4) { const v = Math.random() * 255; d.data[j] = d.data[j + 1] = d.data[j + 2] = v; d.data[j + 3] = Math.random() < 0.5 ? 255 : 0; }
      x.putImageData(d, 0, 0); this.noiseTiles.push(cv);
    }
    const tile = this.noiseTiles[Math.floor(t / 0.06) % 4];
    const ox = (Math.floor(t / 0.06) * 37) % 48, oy = (Math.floor(t / 0.06) * 23) % 48;
    c.globalCompositeOperation = 'lighter';
    c.globalAlpha = Math.min(0.8, (0.05 + burst * 0.05) * G);
    c.drawImage(tile, ox, oy, 48, 48, px, py, sz, sz);
    if (G > 1 && (t * 11) % 1 < 0.12) { c.globalCompositeOperation = 'source-over'; c.globalAlpha = 0.55; c.fillStyle = '#000'; c.fillRect(px, py, sz, sz); c.globalCompositeOperation = 'lighter'; }      // 偶爾整個畫面斷訊一下
    // 干擾帶本身：一條很淡的亮帶
    c.globalAlpha = Math.min(0.5, 0.07 * G);
    const g = c.createLinearGradient(0, py + (band - 0.05) * sz, 0, py + (band + 0.05) * sz);
    g.addColorStop(0, 'rgba(200,255,220,0)'); g.addColorStop(0.5, 'rgba(200,255,220,1)'); g.addColorStop(1, 'rgba(200,255,220,0)');
    c.fillStyle = g; c.fillRect(px, py + (band - 0.05) * sz, sz, sz * 0.1);
    // 掃描線
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 0.1; c.fillStyle = '#000';
    for (let y = py; y < py + sz; y += 3 * k) c.fillRect(px, y, sz, Math.max(1, k));
    c.restore();
  }

  /**
   * 我方艦艇的 ECM 範圍內（第 41.9 版，參考 AC 系列友軍電子支援在 HUD 右下顯示的作法）：
   * 兵裝清單上方持續顯示「ECM SUPPORT」與飛彈追蹤力加成，藍色、緩慢呼吸閃動；離開範圍淡出。
   */
  private ecmA = 0;
  private drawEcm(sim: Sim, pl: Aircraft) {
    const on = pl.alive && sim.inEcm(pl.pos);
    this.ecmA = clamp(this.ecmA + (on ? 1 : -1) * this.dtHud / 0.35, 0, 1);
    if (this.ecmA <= 0.01) return;
    const c = this.ctx, k = this.k;
    const w = 173 * k, h = 58 * k, x0 = this.touchUI ? this.w - 20 - w : this.w - 268 * k, y0 = this.touchUI ? Math.max(64, this.h * 0.15) + 6 * 33 * k + 4 * k : this.h - 470 * k;      // 第 45.92 版：手機版放在兵裝清單下面（原位置被按鈕蓋住）
    const pulse = 0.78 + 0.22 * Math.sin(this.hudClock * 2 * Math.PI * 0.8);
    c.globalAlpha = this.ecmA * pulse;
    c.fillStyle = 'rgba(30,120,200,0.18)'; c.fillRect(x0, y0, w, h);
    this.box(x0, y0, w, h, C.friend, 1.8);
    // 左側的小天線符號（三道弧）
    const ax = x0 + 17 * k, ay = y0 + h / 2;
    for (let i = 1; i <= 3; i++) { c.beginPath(); c.arc(ax, ay, 4 * i * k, -0.7, 0.7); this.strokeGlow(C.friend, 1.5); }
    c.beginPath(); c.arc(ax, ay, 2 * k, 0, 7); c.fillStyle = C.friend; c.fill();
    this.text('ECM SUPPORT', x0 + 36 * k, y0 + 18 * k, 19, C.friend, 'left');
    const pct = Math.round((GROUND.ship.ecmHoming - 1) * 100);
    this.text(`MSL HOMING +${pct}%`, x0 + 36 * k, y0 + 41 * k, 15, C.friend, 'left');
    // 第 41.14 版：畫面中央下方也提示一行（右下角的面板不變）
    this.textGlow('ECM ENHANCED', this.w / 2, this.h - 128 * k, 20, C.friend, 'center');
    c.globalAlpha = 1;
  }

  /**
   * 任務結束的大字（第 41.9 版，參考 AC8）：MISSION COMPLETE／MISSION FAILED。
   * 上下兩道細線由中央往兩側展開，字距由寬收攏、淡入，開頭有一點閃爍；之後一直停在畫面上，直到結算前畫面全黑。
   */
  private endBanner: { text: string; sub: string; ok: boolean; t0: number } | null = null;
  showMissionEnd(text: string, sub: string, ok: boolean) { this.endBanner = { text, sub, ok, t0: this.hudClock }; }
  clearMissionEnd() { this.endBanner = null; }
  private drawMissionEnd() {
    // 第 41.10 版（依你給的 AC7 截圖）：畫面中央偏上、SPEED／ALT 的上方，一條亮藍色、兩端淡出的發光橫帶，
    // 帶子上是深藍灰色的細字 MISSION ACCOMPLISHED。橫帶 0.3 秒由中央往兩側展開，字接著淡入。失敗時是紅色的 MISSION FAILED。
    const b = this.endBanner; if (!b) return;
    const c = this.ctx, k = this.k, e = this.hudClock - b.t0, cx = this.w / 2, cy = this.h / 2 - 62 * k;
    const ease = (x: number) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
    const W = 430 * k * (0.15 + 0.85 * ease(e / 0.3)), H = 30 * k;
    // 第 41.45 版：整條橫帶透明度 25%（不透明度 0.75，可在參數調整 → 特效倍率 改），藍色更亮，字與帶子都像 HUD 一樣發光
    const rgb = b.ok ? '120,205,255' : '255,95,105', A = clamp(COMMON.bannerAlpha, 0, 1);
    c.save();
    // 外層光暈
    const halo = c.createLinearGradient(cx - W * 0.62, 0, cx + W * 0.62, 0);
    halo.addColorStop(0, `rgba(${rgb},0)`); halo.addColorStop(0.2, `rgba(${rgb},0.22)`); halo.addColorStop(0.8, `rgba(${rgb},0.22)`); halo.addColorStop(1, `rgba(${rgb},0)`);
    c.globalAlpha = ease(e / 0.25) * A; c.fillStyle = halo; c.fillRect(cx - W * 0.62, cy - H * 0.95, W * 1.24, H * 1.9);
    // 主體：兩端淡出的亮帶，外圍發光
    const band = c.createLinearGradient(cx - W / 2, 0, cx + W / 2, 0);
    band.addColorStop(0, `rgba(${rgb},0)`); band.addColorStop(0.12, `rgba(${rgb},0.85)`); band.addColorStop(0.5, `rgba(${rgb},0.95)`); band.addColorStop(0.88, `rgba(${rgb},0.85)`); band.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = band; c.shadowColor = `rgba(${rgb},1)`; c.shadowBlur = 22 * k;
    c.fillRect(cx - W / 2, cy - H / 2, W, H);
    c.shadowBlur = 0;
    // 上下緣稍亮的細線
    const edge = c.createLinearGradient(cx - W / 2, 0, cx + W / 2, 0);
    edge.addColorStop(0, 'rgba(235,248,255,0)'); edge.addColorStop(0.5, 'rgba(235,248,255,0.75)'); edge.addColorStop(1, 'rgba(235,248,255,0)');
    c.fillStyle = edge; c.fillRect(cx - W / 2, cy - H / 2, W, 1.2 * k); c.fillRect(cx - W / 2, cy + H / 2 - 1.2 * k, W, 1.2 * k);
    // 字：近白的亮色加上同色系光暈（HUD 的發光字），略寬的字距
    c.globalAlpha = clamp((e - 0.22) / 0.3, 0, 1) * Math.min(1, A + 0.15);
    const fs = Math.round(25 * k), sp = 1.6 * k;
    c.font = `600 ${fs}px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle';
    const text = b.text, chars = [...text], ws = chars.map((ch) => c.measureText(ch).width);
    const total = ws.reduce((a, w) => a + w, 0) + sp * (chars.length - 1);
    const tcol = b.ok ? 'rgba(240,250,255,1)' : 'rgba(255,236,238,1)', gcol = b.ok ? 'rgba(60,170,255,1)' : 'rgba(255,60,80,1)';
    for (const [blur, fill] of [[12, gcol], [5, tcol], [0, tcol]] as [number, string][]) {
      let x = cx - total / 2;
      c.shadowColor = gcol; c.shadowBlur = blur * k; c.fillStyle = fill;
      chars.forEach((ch, i) => { c.fillText(ch, x, cy + 1 * k); x += ws[i] + sp; });
    }
    c.shadowBlur = 0;
    c.restore();
  }

  /** 兵裝圖示的外形（右下機體旁）：回傳一或多個多邊形（螢幕座標） */
  private railPrev: boolean[] = [];
  private readyAt: number[] = [];
  private railWs: unknown = null;
  private weaponShape(id: string, mx: number, iy: number, k: number, w = 1): number[][] {
    const P = (pts: number[]) => pts.map((v, i) => (i % 2 ? iy + v * k : mx + v * k * w));
    switch (id) {
      case 'QAAM':      // 前段鴨翼＋尾翼
        return [P([0, -32, 3.5, -22, 3.5, -12, 8, -6, 3.5, -4, 3.5, 22, 9, 32, 9, 38, -9, 38, -9, 32, -3.5, 22, -3.5, -4, -8, -6, -3.5, -12, -3.5, -22])];
      case '4AAM':      // 短而粗、大尾翼
        return [P([0, -18, 5, -8, 5, 24, 10, 32, 10, 38, -10, 38, -10, 32, -5, 24, -5, -8])];
      case 'HVAA':      // 長、粗、尖頭
        return [P([0, -38, 5, -22, 5, 24, 11, 34, 11, 38, -11, 38, -11, 34, -5, 24, -5, -22])];
      case 'NUKE':      // 胖彈體、圓頭、大尾翼＋中間一個圓（輻射標誌的位置）
        return [P([0, -30, 6, -27, 10, -18, 10, 24, 14, 32, 14, 38, -14, 38, -14, 32, -10, 24, -10, -18, -6, -27]), P([0, -4, 4, 2, 0, 8, -4, 2])];
      case 'MPBM':      // 粗彈體、鈍頭、中段一圈彈頭環
        return [P([0, -30, 7, -22, 7, -8, 9.5, -6, 9.5, 2, 7, 4, 7, 26, 12, 34, 12, 38, -12, 38, -12, 34, -7, 26, -7, 4, -9.5, 2, -9.5, -6, -7, -8, -7, -22])];
      case 'SAAM':      // 彈身中段的三角翼
        return [P([0, -30, 4, -18, 4, -2, 11, 10, 4, 12, 4, 26, 9, 34, 9, 38, -9, 38, -9, 34, -4, 26, -4, 12, -11, 10, -4, -2, -4, -18])];
      case 'EML':       // 電磁砲：長方形的軌道，中間一道閃電
        return [P([-7, -34, 7, -34, 7, 38, -7, 38]), P([2, -22, -3, 2, 1, 2, -2, 26, 3, -2, -1, -2])];
      case 'MSL_HS':    // 細長、小尾翼
        return [P([0, -36, 3.5, -24, 3.5, 26, 7.5, 34, 7.5, 38, -7.5, 38, -7.5, 34, -3.5, 26, -3.5, -24])];
      default:          // MSL
        return [P([0, -30, 4, -18, 4, 22, 9, 32, 9, 38, -9, 38, -9, 32, -4, 22, -4, -18])];
    }
  }

  /** 畫面外的僚機：在左右邊緣畫箭頭與呼號 */
  /** 第 45.92 版：這一幀畫面兩側已經放了名字的高度（drawTargets 開頭清空） */
  private edgeUsedL: number[] = []; private edgeUsedR: number[] = [];
  private edgeName(p: Proj, name: string) {
    const k = this.k, left = p.cx < 0;
    const x = left ? 52 * k : this.w - 52 * k;
    // 第 45.92 版（手機實測：右側僚機名稱被「目標」鈕擋掉一半）：有觸控按鈕時，右側的名字收在 ECM 框下方、目標鈕上方那一小段
    const tr = this.touchUI && !left, y0 = tr ? this.h * 0.44 : this.h * 0.4, y1 = tr ? this.h * 0.5 : this.h * 0.62;
    let y = p.front ? clamp(p.y, y0, y1) : tr ? this.h * 0.5 : this.h * 0.52;
    y = Math.round(y / (22 * k)) * 22 * k;      // 對齊到列，避免多個名字重疊抖動
    // 第 45.92 版（手機實測：BISHOP 和 VESPER 疊在同一列，讀起來像「BESHOR」）：同一邊同一列已經有名字時，往下一列放（再不行往上）
    const used = left ? this.edgeUsedL : this.edgeUsedR, row = 22 * k;
    // 45.93（手機實測：右側往下排的那一列被「目標」鈕蓋住一半）：手機版右側只往上排（下面就是目標鈕）
    for (let n = 1; used.some((u) => Math.abs(u - y) < row * 0.5) && n < 8; n++) y += tr ? -row : (n % 2 ? n : -n) * row;
    used.push(y);
    const s = left ? -1 : 1;
    this.line([x + s * 10 * k, y, x - s * 2 * k, y - 13 * k, x - s * 2 * k, y + 13 * k], C.friend, 1.6, true);
    this.textGlow(name, x - s * 12 * k, y + 1, 16, C.friend, left ? 'left' : 'right');
  }

  // ------------------------------------------------------------ 警告
  private drawWarnings(sim: Sim, pl: Aircraft) {
    const k = this.k, s = pl.state, cx = this.w / 2, cy = this.h / 2;
    const list: { t: string; col: string; size: number; flash: boolean; pr: number }[] = [];
    const put = (t: string, col: string, size = 27, flash = false, pr = 5) => { list.push({ t, col, size, flash, pr }); };
    const ghosts = sim.s2 && !sim.freeFlight ? sim.s2.ghosts : [];      // 第 42.7 版：Stingray 干擾造成的假飛彈，警告和真的一樣
    if (pl.incoming.length || ghosts.length) {
      put('MISSILE ALERT', C.alert, 30, true, 1);
      for (const m of [...pl.incoming, ...ghosts]) {       // 每枚來襲飛彈的相對方向
        const p = this.project(m.pos);
        let a = Math.atan2(-p.cy, p.cx); if (p.front && Math.hypot(p.cx, p.cy) < 1e-3) a = 0;
        const r = 300 * k, q = 15 * k, c = this.ctx;
        c.save(); c.translate(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.85); c.rotate(a);
        c.beginPath(); c.moveTo(q, 0); c.lineTo(-q * 0.7, -q * 0.7); c.lineTo(-q * 0.3, 0); c.lineTo(-q * 0.7, q * 0.7); c.closePath();
        this.glow(C.alert); c.fillStyle = C.alert; c.fill(); c.restore();
      }
    } else if (sim.s2 && !sim.freeFlight && sim.s2.unknownWarn) {
      // 第 43.74 版（使用者指定）：還沒取得警告系統時，震盪束倒數最後 3 秒：和飛彈來襲一樣的警告，字樣 UNKNOWN，方向指向 ANZU 的發射源
      put('UNKNOWN ALERT', C.alert, 30, true, 1);
      const p = this.project(sim.s2.beam.origin);
      let a = Math.atan2(-p.cy, p.cx); if (p.front && Math.hypot(p.cx, p.cy) < 1e-3) a = 0;
      const r = 300 * k, q = 15 * k, c = this.ctx;
      c.save(); c.translate(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.85); c.rotate(a);
      c.beginPath(); c.moveTo(q, 0); c.lineTo(-q * 0.7, -q * 0.7); c.lineTo(-q * 0.3, 0); c.lineTo(-q * 0.7, q * 0.7); c.closePath();
      this.glow(C.alert); c.fillStyle = C.alert; c.fill(); c.restore();
    } else if (pl.lockedBy > 0) put('WARNING', C.alert, 28, true, 3);
    if (sim.s2 && !sim.freeFlight) {      // 第 42.11 版：Stingray 的防空砲、雷射正對著玩家
      if (sim.s2.threat.laser > sim.time) put('LASER WARNING', C.alert, 26, true, 3);
      else if (sim.s2.threat.aa > sim.time) put('AA FIRE', C.alert, 26, true, 3);
    }
    if (sim.m3 && !sim.freeFlight) {      // 第 45.29 版：淡水河口保衛戰
      const m = sim.m3, t = sim.time;
      if (m.fx.blindWarn > t) put('SENSORY ATTACK', C.alert, 28, true, 1);
      if (m.fx.sensor > t) put('SENSOR DAMAGE', C.warn, 24, true, 4);
      if (m.pulseUntil > t) put('CONTACT JUMP', C.warn, 24, true, 4);
    }
    if (s.stalled || s.stallWarn) put('STALL', C.alert, 30, true, 2);
    if (groundDanger(pl.pos, s.vel)) put('PULL UP', C.alert, 30, true, 0);
    if (pl.damagePct >= 75) put('CRITICAL', C.alert, 22, true, 6);
    const r = arenaDist(pl.pos.x, pl.pos.z);
    const AL = arenaLimits(sim.wideArea);      // 46.00：自由飛行的作戰區域 = 整張地圖
    if (r > AL.hard) put(`OUT OF AREA  ${Math.max(0, Math.ceil(15 - sim.outOfAreaTimer))}`, C.alert, 24, true, 2);
    else if (r > AL.soft) put('RETURN TO COMBAT AREA', C.warn, 22, false, 4);
    // 多重警報同時成立時，只把最重要的兩項放在中央，避免蓋滿畫面
    list.sort((a, b) => a.pr - b.pr);
    let y = cy - 150 * k;
    for (const w of list.slice(0, 2)) { if (!(w.flash && !this.blink)) this.text(w.t, cx, y, w.size, w.col, 'center'); y += (w.size + 8) * k; }
  }

  // ------------------------------------------------------------ 方形雷達（機首朝上）
  // 三段模式用同一份真實接觸資料，但顯示層級不同：近距離只看接觸與飛彈；區域加上地形；戰場再加上作戰區邊界
  /** 第 45.24 版：雷達島嶼路徑（世界座標），依地圖快取 */
  private islPathMap = '';
  private islPaths: { coast: Path2D; inner: Path2D }[] = [];
  private islandPaths(i: number) {
    const mid = terrainMap();
    if (mid !== this.islPathMap) { this.islPathMap = mid; this.islPaths = []; }
    let p = this.islPaths[i + 1];
    if (!p) {
      const mk = (loops: Float32Array[]) => { const P = new Path2D(); for (const l of loops) { P.moveTo(l[0], l[1]); for (let q = 2; q < l.length; q += 2) P.lineTo(l[q], l[q + 1]); P.closePath(); } return P; };
      p = this.islPaths[i + 1] = i < 0 ? { coast: mk(mapContours(0)), inner: mk(mapContours(D03_RADAR_LEVEL)) } : { coast: mk(islandContours(i, 0)), inner: mk(islandContours(i, radarContourLevel(ISLANDS[i]))) };
    }
    return p;
  }
  private drawRadar(sim: Sim, pl: Aircraft) {
    const AH = arenaLimits(sim.wideArea).soft;      // 46.01（使用者：自由飛行的作戰區域沒有變大）：雷達全圖的比例尺、邊界虛線、格線也照作戰區域的範圍（46.67：第三關 A／B 見 Sim.wideArea）
    const d03 = terrainMap() === 'D03';
    if (d03 && !HUDMAP.ready && !HUDMAP.failed) void loadHudMap();
    const c = this.ctx, k = this.k;
    const mode = this.radarIndex;
    // 第 1 段：一般大小；第 2 段：放大 1.3 倍；第 3 段：放大 2 倍並顯示整個戰場（北方朝上）
    let S = Math.min(303 * k * [1, 1.3, 2][mode], this.h * 0.66), x0 = 97 * k, y0 = this.h - 53 * k - S;      // 全戰場地圖 = 原本的兩倍邊長
    // 第 45.92 版（手機實測第三關：雷達在左下，正好是左手大拇指按搖桿的位置，搖桿圈畫在雷達上；第三段 AREA MAP 蓋掉左邊三分之一）：
    //   畫面上有觸控按鈕時，雷達改放左上角、限制大小；左上的 TIME／SCORE／僚機清單改排在雷達右邊（drawStatus）
    if (this.touchUI) { S = Math.min(303 * k * [1, 1.3, 2][mode], this.h * [0.36, 0.44, 0.56][mode]); x0 = 12; y0 = 12; }
    this.radarRect = { x: x0, y: y0, s: S };
    const full = mode === 2;
    const ox = x0 + S / 2, oy = full ? y0 + S / 2 : y0 + S * 0.68;
    // 46.67：第三關 B（整張地圖 ±194.4 km）的 AREA MAP 外框就是地圖邊緣（地圖外沒有資料，不留一圈空白）；其他照舊留 10%
    const fillEdge = full && d03 && AH > ARENA_HARD;
    const range = this.radarRange, sc = full ? (S * 0.5 * (fillEdge ? 1 : 0.9)) / AH : (S * 0.5) / range;
    const f = _v.copy(pl.state.fwd).setY(0); if (f.lengthSq() < 1e-4) f.copy(pl.state.up).setY(0).negate(); f.normalize();
    // 一般模式機首朝上；全戰場模式北方朝上（北 = -Z）
    const fx = full ? 0 : f.x, fz = full ? -1 : f.z, rx = -fz, rz = fx;
    const cxw = full ? 0 : pl.pos.x, czw = full ? 0 : pl.pos.z;
    // 46.67：接觸點與地圖用同一組投影係數（radarXf）
    const xf = radarXf(ox, oy, sc, fx, fz, cxw, czw);
    const map = (p: THREE.Vector3) => applyXf(xf, p.x, p.z);
    // 46.67：AREA MAP 上的自機：飛出外框（第三關 B 的外框就是地圖邊緣，脫離判定在外面 10 km）時貼在框內側
    const plFull = () => { const pp = map(pl.pos), m6 = 6 * k; pp.x = Math.max(x0 + m6, Math.min(x0 + S - m6, pp.x)); pp.y = Math.max(y0 + m6, Math.min(y0 + S - m6, pp.y)); return pp; };
    const inside = (p: { x: number; y: number }, m = 5) => p.x > x0 + m * k && p.x < x0 + S - m * k && p.y > y0 + m * k && p.y < y0 + S - m * k;
    // 很暗的底，讓線條與接觸點的光暈浮出來
    c.fillStyle = 'rgba(2,20,11,0.65)'; c.fillRect(x0, y0, S, S);
    c.save(); c.beginPath(); c.rect(x0, y0, S, S); c.clip();
    // 我方艦艇的 ECM 範圍（第 41.6 版是每艘各畫一個漸層霧狀圓；45.83 導演：重疊的地方越疊越濃、把雷達內容蓋掉）：
    //   所有範圍合成一個聯集，只上一次很淡的底色（重疊處不會加深），外框只畫聯集的外緣（在別艘範圍內的那段弧不畫）；
    //   而且改在海岸線、格線、接觸之前畫，雷達上的東西都疊在它上面【提案：底色 0.07、外框虛線 0.45】
    {
      const rr = GROUND.ship.ecmRange * sc, cs: { x: number; y: number }[] = [];
      for (const g of sim.ground) {
        if (g.kind !== 'ship' || !g.active) continue;
        const p = map(g.pos);
        if (p.x + rr < x0 || p.x - rr > x0 + S || p.y + rr < y0 || p.y - rr > y0 + S) continue;
        cs.push(p);
      }
      if (cs.length) {
        c.beginPath();
        for (const p of cs) { c.moveTo(p.x + rr, p.y); c.arc(p.x, p.y, rr, 0, Math.PI * 2); }
        c.fillStyle = 'rgba(90,190,255,0.07)'; c.fill('nonzero');
        c.beginPath();
        const N = 96, r2 = rr * rr * 0.9995;
        for (let i = 0; i < cs.length; i++) {
          const p = cs[i]; let pen = false;
          for (let j = 0; j <= N; j++) {
            const a = (j / N) * Math.PI * 2, qx = p.x + Math.cos(a) * rr, qy = p.y + Math.sin(a) * rr;
            let hid = false;
            for (let m = 0; m < cs.length && !hid; m++) if (m !== i && (qx - cs[m].x) ** 2 + (qy - cs[m].y) ** 2 < r2) hid = true;
            if (hid) { pen = false; continue; }
            if (pen) c.lineTo(qx, qy); else { c.moveTo(qx, qy); pen = true; }
          }
        }
        c.setLineDash([4 * k, 6 * k]); c.lineWidth = 1 * k; c.strokeStyle = 'rgba(120,200,255,0.45)'; c.stroke(); c.setLineDash([]);
      }
    }
    if (mode >= 1 && d03 && HUDMAP.ready) {
      // 46.67：第三關改用整張地圖的向量資料（hudMap.ts）：陸地、海岸、河湖、等高線、國道（第 2 段）；AREA MAP 再加建成區、快速道路、主要道路、地名
      if (full) blitHudMapFull(c, xf, x0, y0, S, k, AH > ARENA_HARD ? 1 : 2, FONT);
      else blitHudMapRadar(c, xf, sc, k, pl.pos.x, pl.pos.z, S);
    } else if (mode >= 1) {
      // 第 45.24 版：海岸線與內圈等高線改用高度圖描出的真實等高線（islandContours）。舊的放射狀輪廓遇到月牙形、凹口、
      // 分開的小島時，會在雷達上畫出直的切線。路徑以世界座標建一次（Path2D），每幀只套一個「世界 → 雷達」的仿射轉換
      c.save();
      c.transform(sc * rx, -sc * fx, sc * rz, -sc * fz, ox - sc * (rx * cxw + rz * czw), oy + sc * (fx * cxw + fz * czw));
      const lw = 1 / sc;
      if (terrainMap() === 'D03') {
        // 第 45.25 版：第三關整張地圖一起描（分塊各自描的話每一塊邊界都會出現直線）；裁在作戰區外 6 km 以內，地圖最外圍的人工邊界不畫
        const pp = this.islandPaths(-1), E = AH + 6000;
        c.beginPath(); c.rect(-E, -E, 2 * E, 2 * E); c.clip();
        c.fillStyle = 'rgba(70,220,130,0.13)'; c.fill(pp.coast, 'evenodd');
        c.lineWidth = 1.2 * k * lw; c.strokeStyle = 'rgba(110,255,170,0.55)'; c.stroke(pp.coast);
        c.lineWidth = 1 * k * lw; c.strokeStyle = 'rgba(110,255,170,0.3)'; c.stroke(pp.inner);
      } else for (let ii = 0; ii < ISLANDS.length; ii++) {       // 地形輪廓（區域／戰場模式）
        const isl = ISLANDS[ii];
        const m = map(_v2.set(isl.x, 0, isl.z)), rr = isl.r * ISLAND_EXTENT * sc;
        if (m.x + rr < x0 || m.x - rr > x0 + S || m.y + rr < y0 || m.y - rr > y0 + S) continue;
        const pp = this.islandPaths(ii);
        c.fillStyle = 'rgba(70,220,130,0.13)'; c.fill(pp.coast, 'evenodd');
        c.lineWidth = 1.2 * k * lw; c.strokeStyle = 'rgba(110,255,170,0.55)'; c.stroke(pp.coast);
        c.lineWidth = 1 * k * lw; c.strokeStyle = 'rgba(110,255,170,0.3)'; c.stroke(pp.inner);      // 內圈等高線（最高點 45% 的高度）
      }
      c.restore();
    }
    {                                    // 方形作戰區邊界：紅色虛線（全戰場模式一定看得到；其他模式靠近邊界時才會進入畫面）
      const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => map(_v2.set(a * AH, 0, b * AH)));
      c.beginPath(); c.moveTo(cs[0].x, cs[0].y); for (let q = 1; q < 4; q++) c.lineTo(cs[q].x, cs[q].y); c.closePath();
      // 第 45.03 版（使用者指定）：作戰區外圍畫斜線，內外一眼分得出來；第二關（補給線）的邊界與斜線改成藍色
      const d02 = sim.roster.settings.mission === 'D02';
      const lineCol = d02 ? 'rgba(90,170,255,0.95)' : 'rgba(255,77,94,0.95)', hatchCol = d02 ? 'rgba(90,170,255,0.32)' : 'rgba(255,77,94,0.3)';
      c.save();
      c.beginPath(); c.rect(x0, y0, S, S); c.moveTo(cs[0].x, cs[0].y); for (let q = 3; q >= 1; q--) c.lineTo(cs[q].x, cs[q].y); c.closePath();      // 雷達方框減掉作戰區（反向繞行 = 挖洞）
      c.clip('evenodd');
      c.beginPath();
      const step = 9 * k;
      for (let t = -S; t < S * 2; t += step) { c.moveTo(x0 + t, y0); c.lineTo(x0 + t - S, y0 + S); }
      c.lineWidth = 1.1 * k; c.strokeStyle = hatchCol; c.stroke();
      c.restore();
      c.beginPath(); c.moveTo(cs[0].x, cs[0].y); for (let q = 1; q < 4; q++) c.lineTo(cs[q].x, cs[q].y); c.closePath();
      c.setLineDash([9 * k, 7 * k]); c.lineWidth = 2 * k; c.strokeStyle = lineCol; c.stroke(); c.setLineDash([]);
    }
    // 距離圈三圈、十字線、朝前方兩個上角的斜線
    const grid = () => {
      for (const fr of [0.125, 0.25, 0.5]) { c.moveTo(ox + S * fr, oy); c.arc(ox, oy, S * fr, 0, Math.PI * 2); }
      c.moveTo(x0, oy); c.lineTo(x0 + S, oy); c.moveTo(ox, y0); c.lineTo(ox, y0 + S);
      c.moveTo(ox, oy); c.lineTo(x0, y0); c.moveTo(ox, oy); c.lineTo(x0 + S, y0);
    };
    if (full) {
      // 全戰場地圖：每 10 公里一條格線（46.67：整張地圖 ±194.4 km 時每 50 公里一條，從 0 起算，不然 39 條格線蓋滿整張圖）
      c.beginPath();
      const gs = AH > 100000 ? 50000 : 10000;
      for (let g = -Math.floor(AH / gs) * gs; g <= AH + 1; g += gs) { const a = map(_v2.set(g, 0, -AH)), b = map(_v2.set(g, 0, AH)); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); const d = map(_v2.set(-AH, 0, g)), e2 = map(_v2.set(AH, 0, g)); c.moveTo(d.x, d.y); c.lineTo(e2.x, e2.y); }
      c.lineWidth = 1 * k; c.strokeStyle = 'rgba(120,255,170,0.28)'; c.stroke();
    } else { c.beginPath(); grid(); this.strokeGlow('rgba(120,255,170,0.9)', 1.5); }
    // 方位字母：直接壓在最外圈上、隨航向轉動，字母後面把圈線斷開
    const hd = Math.atan2(fx, -fz);
    for (const [deg, name] of [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']] as [number, string][]) {
      const a = deg * DEG - hd, rr2 = full ? S * 0.5 - 15 * k : S * 0.5, px = ox + Math.sin(a) * rr2, py = oy - Math.cos(a) * rr2;
      if (!inside({ x: px, y: py }, 13)) continue;
      // 第 41.1 版：字母後面不再墊一塊深色方塊（看起來像破圖）。改成沿著字形描一圈深色的粗邊，把圈線蓋掉，字一樣清楚
      c.font = `bold ${Math.max(9, Math.round(22 * k))}px ${FONT}`; c.textAlign = 'center'; c.lineJoin = 'round';
      c.lineWidth = 9 * k; c.strokeStyle = 'rgba(2,20,11,0.48)'; c.strokeText(name, px, py + 1);
      c.fillStyle = C.hud; c.fillText(name, px, py + 1);
    }
    // 飛彈：沿飛行方向的細長線
    for (const m of sim.missiles) {
      const p = map(m.pos); if (!inside(p, 2)) continue;
      const mdx = m.dir.x * rx + m.dir.z * rz, mdy = -(m.dir.x * fx + m.dir.z * fz), ml = Math.hypot(mdx, mdy) || 1, tl = 13 * k;
      const col = m.target === pl ? C.alert : m.owner.faction === 'ally' ? C.friend : C.white;
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - (mdx / ml) * tl, p.y - (mdy / ml) * tl); this.strokeGlow(col, m.target === pl ? 2.7 : 1.8);      // 第 44.71 版（使用者指定）：追玩家的紅色飛彈線粗 150%
    }
    // 第 42.7 版：Stingray 干擾時的假飛彈（和追玩家的真飛彈一樣是紅色）
    if (sim.s2 && !sim.freeFlight) for (const g of sim.s2.ghosts) {
      const p = map(g.pos); if (!inside(p, 2)) continue;
      const gl = g.vel.length() || 1, gx = g.vel.x / gl, gz = g.vel.z / gl;
      const mdx = gx * rx + gz * rz, mdy = -(gx * fx + gz * fz), ml = Math.hypot(mdx, mdy) || 1, tl = 13 * k;
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - (mdx / ml) * tl, p.y - (mdy / ml) * tl); this.strokeGlow(C.alert, 2.7);      // 第 44.71 版：假飛彈也是紅色，一樣 150%
    }
    // 接觸：箭頭方向 = 機頭方位。敵機任務目標（TGT）= 紅色、非必要目標 = 白色；被選定的目標外加一圈；友軍 = 藍色。全部帶光暈
    const arrow = (px: number, py: number, a: number, sz: number, col: string) => {
      c.save(); c.translate(px, py); c.rotate(a);
      const path = (q: number) => { c.beginPath(); c.moveTo(q, 0); c.lineTo(-q * 0.75, -q * 0.7); c.lineTo(-q * 0.3, 0); c.lineTo(-q * 0.75, q * 0.7); c.closePath(); };
      path(sz * 1.7); c.fillStyle = this.halo(col); c.fill();
      path(sz); c.fillStyle = col; c.fill();
      c.restore();
    };
    // 雷達能探測到敵機的距離依模式：S 100,000 ft、M 300,000 ft、L 全地圖（方形雷達的顯示範圍與比例不受影響）
    const detect = mode === 0 ? COMMON.radarDetectS * 0.3048 : mode === 1 ? COMMON.radarDetectM * 0.3048 : Infinity;
    const edge: { x: number; y: number; col: string; ace: boolean; sel: boolean }[] = [];
    // 第 42 版：第二關——漣漪（Stingray 與影武者的迷彩在雷達上留下的擾動）、干擾時的雪花與鬼影（Stingray 周圍的「颱風眼」是乾淨的）
    const s2 = sim.s2 && !sim.freeFlight ? sim.s2 : null;
    if (s2) {
      // 第 43.12 版（v10）：RAVEN 1 的失聯點（藍色 ×，旁邊寫 LOST）
      if (s2.lostMark && s2.stage === 'search') {
        const p = map(s2.lostMark);
        if (inside(p, 6)) { const q = 6 * k; c.lineWidth = 2 * k; c.strokeStyle = C.friend; c.beginPath(); c.moveTo(p.x - q, p.y - q); c.lineTo(p.x + q, p.y + q); c.moveTo(p.x + q, p.y - q); c.lineTo(p.x - q, p.y + q); c.stroke(); this.text('LOST', p.x + 9 * k, p.y - 9 * k, 11, C.friend, 'left'); }
      }
      for (const r of s2.ripples) {
        const a = (sim.time - r.t) / S2C.search.rippleLife; if (a < 0 || a > 1) continue;
        const p = map(_v2.set(r.x, 0, r.z)); if (!inside(p, 4)) continue;
        c.lineWidth = 1.6 * k;
        for (const f of [1, 0.55]) { c.beginPath(); c.arc(p.x, p.y, (4 + 24 * a) * f * k, 0, 7); c.strokeStyle = `rgba(150,255,235,${(0.85 * (1 - a)).toFixed(3)})`; c.stroke(); }
      }
      // 震盪束的預定射擊軌道：有倒數的那幾發（第三階段第 4 發起、第四階段每一發），充能中在雷達上畫一條紅線（100,000 ft）。畫面上沒有任何其他預告
      if (s2.beamWarned && (s2.beam.firing || (s2.countdown !== null && s2.beam.charge > 0))) {      // 第 43.28 版：前三發（空管還在分析）雷達上不畫
        const o = s2.beam.origin, d = s2.beam.dir, L = S2C.beam.range;
        // 第 44.76 版（使用者指定）：鎖定之後紅線只畫到鎖定點（起點照規則跟著 ANZU、終點固定），不再畫到 100,000 ft——遠端不會隨 ANZU 移動而掃動
        const a2 = map(o), b2 = map(_v2.set(o.x + d.x * L, 0, o.z + d.z * L));      // 第 44.79 版（使用者指定）：鎖定後也畫滿射程、貫穿鎖定點（方向固定對著鎖定點，不跟著玩家）
        // 42.97（使用者指定）：落點鎖定之前紅線閃爍（每秒約 2.5 次），鎖定後常亮
        const lineOn = s2.beamLocked || Math.floor(performance.now() / 200) % 2 === 0;
        c.save(); c.beginPath(); c.rect(x0, y0, S, S); c.clip();
        if (!lineOn) c.globalAlpha = 0;
        c.beginPath(); c.moveTo(a2.x, a2.y); c.lineTo(b2.x, b2.y);
        c.strokeStyle = 'rgba(255,60,60,0.35)'; c.lineWidth = 6 * k; c.stroke();
        c.strokeStyle = '#ff5050'; c.lineWidth = 2 * k; c.stroke();
        c.restore();
      }
      if (s2.jamming) {
        // 第 42.7 版（使用者指定）：整張雷達圖都是細微的雜訊，只有颱風眼（Stingray 周圍）是乾淨的；不再有鬼影接觸
        const e = map(s2.pos), er = S2C.search.eyeR * sc, n = 900, seed = Math.floor(performance.now() / 60);
        c.save(); c.beginPath(); c.rect(x0, y0, S, S); c.clip();
        for (let i = 0; i < n; i++) {
          const h1 = Math.sin((i + 1) * 127.1 + seed * 311.7) * 43758.5453, h2 = Math.sin((i + 1) * 269.5 + seed * 183.3) * 43758.5453, h3 = Math.sin((i + 1) * 74.7 + seed * 19.1) * 43758.5453;
          const px = x0 + (h1 - Math.floor(h1)) * S, py = y0 + (h2 - Math.floor(h2)) * S;
          if ((px - e.x) ** 2 + (py - e.y) ** 2 < er * er) continue;
          c.fillStyle = `rgba(190,255,215,${(0.25 + 0.45 * (h3 - Math.floor(h3))).toFixed(2)})`;
          const q = 1.2 * k; c.fillRect(px, py, q, q);
        }
        c.restore();
      }
    }
    // 第 45.29 版：淡水河口保衛戰——假雷達回波（Hastur 附近多出幾個敵機箭頭）；感測器受損時雷達只剩雜訊
    const m3 = sim.m3 && !sim.freeFlight ? sim.m3 : null;
    const m3Blind = !!m3 && m3.fx.sensor > sim.time;
    if (m3 && m3.fx.radar > sim.time && m3.hastur && m3.hastur.active) for (const o of m3.fakes) {
      const p = map(_v2.copy(m3.hastur.pos).add(o)); if (!inside(p)) continue;
      const jit = Math.sin(sim.time * 3 + o.x) * 0.6;
      arrow(p.x, p.y, Math.atan2(-1, 0) + jit, 9 * k, C.warn);
    }
    if (m3Blind) { c.fillStyle = 'rgba(2,20,11,0.85)'; c.fillRect(x0, y0, S, S); for (let i = 0; i < 160; i++) { c.fillStyle = `rgba(134,255,180,${(Math.random() * 0.35).toFixed(2)})`; c.fillRect(x0 + Math.random() * S, y0 + Math.random() * S, 2 * k, 2 * k); } }
    if (!m3Blind) for (const ac of sim.entities) {
      // 第 43.63 版：ANZU 現身後、開打前（部件還不能選）雷達上照樣畫本體
      if (ac === pl || (!ac.active && !((ac as any).isHull && ac.alive))) continue;      // 本體在開打前（部件還不能選）也照迷彩狀態決定畫不畫
      if (ac.faction === 'enemy' && ac.pos.distanceTo(pl.pos) > detect) continue;      // 探測不到的敵機不顯示
      // 第 44.55 版（使用者指定）：ANZU 干擾期間，所有敵方單位在雷達上都看不見，每一個只剩一圈一圈的漣漪（大小跟著機體大小：ANZU 很大、UAV 很小）；飛彈照常顯示
      if (ac.faction === 'enemy' && sim.s2 && !sim.freeFlight && sim.s2.jamming) {
        const bp = ac as any;
        if (bp.bossPart && (!bp.isHull || sim.s2.cloaked)) continue;      // 部件不畫；迷彩中的 ANZU 照原本的規則（只有它自己的漣漪）
        const p = map(ac.pos); if (!inside(p, 4)) continue;
        const per = 2.4, ph = (sim.time + ((ac.id * 0.618) % 1) * per) % per, life = 1.5; if (ph > life) continue;
        const a = ph / life, base = bp.isHull ? Math.max(2.4, (990 / 2) * sc / (28 * k)) : (ac as any).def?.id === 'UAV' || ac.callsign === 'UAV' ? 0.55 : ac.boss || ac.ace ? 1.2 : 0.9;
        c.lineWidth = 1.6 * k;
        for (const f of [1, 0.55]) { c.beginPath(); c.arc(p.x, p.y, (4 + 24 * a) * f * k * base, 0, 7); c.strokeStyle = `rgba(150,255,235,${(0.85 * (1 - a)).toFixed(3)})`; c.stroke(); }
        continue;
      }
      if ((ac as any).bossPart) {
        // 第 42 版：Stingray 在雷達上只畫本體（黃色菱形）；隱形時不顯示
        const bp = ac as any;
        if (!bp.isHull || !sim.s2 || sim.s2.cloaked) continue;      // 第 43.65 版（使用者指定）：雷達上的 ANZU 只看是不是迷彩狀態（劇情、遊戲中都一樣）：迷彩中看不見
        const p = map(ac.pos);
        // 第 42.13 版（使用者指定）：和暴君一樣——現形時是一個指向航向的黃色箭頭＋外框菱形，隱形時淡出；超出雷達範圍時標在邊框上
        if (!inside(p)) { if (!full) edge.push({ x: p.x, y: p.y, col: C.warn, ace: true, sel: !!(pl.target && (pl.target as any).bossPart) }); continue; }
        const hx = ac.state.fwd.x * rx + ac.state.fwd.z * rz, hy = -(ac.state.fwd.x * fx + ac.state.fwd.z * fz);
        const ga0 = c.globalAlpha;
        arrow(p.x, p.y, Math.atan2(hy, hx), 13 * k, C.warn);
        this.line([p.x, p.y - 23 * k, p.x + 23 * k, p.y, p.x, p.y + 23 * k, p.x - 23 * k, p.y], C.warn, 1.8, true);
        if (pl.target && (pl.target as any).bossPart) { c.beginPath(); c.arc(p.x, p.y, 16 * k, 0, 7); this.strokeGlow(C.warn, 2); }
        c.globalAlpha = ga0;
        continue;
      }
      if ((ac as any).ground) {
        // 地面與艦艇：敵方防空 = 白色小方塊（地對空飛彈多一個點）；我方艦艇 = 藍色艦形
        const p = map(ac.pos); if (!inside(p)) continue;
        const g = ac as any, sel = ac === pl.target && !this.blink;
        if (g.kind === 'ship') {
          const a = Math.atan2(-(ac.state.fwd.x * fx + ac.state.fwd.z * fz), ac.state.fwd.x * rx + ac.state.fwd.z * rz), L = 11 * k, W = 4 * k;
          c.save(); c.translate(p.x, p.y); c.rotate(a);
          c.beginPath(); c.moveTo(L, 0); c.lineTo(L * 0.4, -W); c.lineTo(-L, -W); c.lineTo(-L, W); c.lineTo(L * 0.4, W); c.closePath();
          c.fillStyle = C.friend; c.fill(); c.restore();
        } else if (!sel) {
          const q = 4.5 * k;
          c.fillStyle = this.halo(C.white); c.fillRect(p.x - q * 1.6, p.y - q * 1.6, q * 3.2, q * 3.2);
          c.fillStyle = C.white; c.fillRect(p.x - q, p.y - q, q * 2, q * 2);
          if (g.kind === 'sam') { c.fillStyle = 'rgba(2,20,11,0.9)'; c.fillRect(p.x - q * 0.4, p.y - q * 0.4, q * 0.8, q * 0.8); }
        }
        if (ac === pl.target) { c.beginPath(); c.arc(p.x, p.y, 14 * k, 0, 7); this.strokeGlow(C.white, 2); }
        continue;
      }
      if (ac.arrowA <= 0) continue;      // 第 41.45 版：匿蹤機從雷達上消失
      const p = map(ac.pos);
      const enemy = ac.faction === 'enemy', sel = ac === pl.target && ac.pos.distanceTo(pl.pos) <= Math.max(COMMON.hudRangeFt * 0.3048, pl.weapons && pl.weapons.current ? pl.weapons.current.def.lockRange * 1.1 : 0);      // 還沒出現框的敵機不閃爍
      if (!inside(p)) {
        // 雷達探測得到、但超出方形雷達顯示範圍的敵機：標在邊框上對應的方位（小三角形指向它），比例尺不變
        if (enemy && !full) edge.push({ x: p.x, y: p.y, col: ac.boss ? C.warn : ac.tgt || ac.ace ? C.alert : C.white, ace: ac.ace, sel });
        continue;
      }
      // 第 43.49 版（使用者回報：遊戲剛開始時雷達上看不到僚機）：緊密編隊（幾十公尺）在雷達比例尺下不到 1 個像素，整個被自機的箭頭蓋住。
      //   我方飛機在雷達上至少離自機 17 像素，方向照實際的相對位置（編隊時看得到僚機圍在自機旁邊）
      if (!enemy) {
        const pp = full ? map(pl.pos) : { x: ox, y: oy }, minR = 17 * k;
        const ddx = p.x - pp.x, ddy = p.y - pp.y, dd = Math.hypot(ddx, ddy);
        if (dd < minR) {
          const wx = ac.pos.x - pl.pos.x, wz = ac.pos.z - pl.pos.z;
          let ux = wx * rx + wz * rz, uy = -(wx * fx + wz * fz); const ul = Math.hypot(ux, uy);
          if (ul > 1e-6) { ux /= ul; uy /= ul; } else { ux = 0; uy = 1; }
          p.x = pp.x + ux * minR; p.y = pp.y + uy * minR;
        }
      }
      const hx = ac.state.fwd.x * rx + ac.state.fwd.z * rz, hy = -(ac.state.fwd.x * fx + ac.state.fwd.z * fz);
      const col = enemy ? (ac.boss ? C.warn : ac.tgt || ac.ace ? C.alert : C.white) : C.friend;      // 第 41.55 版：頭目黃色、王牌紅色
      const ga = c.globalAlpha; c.globalAlpha = ga * ac.arrowA;
      if (!(sel && !this.blink)) arrow(p.x, p.y, Math.atan2(hy, hx), (enemy && ac.ace ? 12 : 9) * k, col);      // 選定的目標在雷達上閃爍
      if (sel) { c.beginPath(); c.arc(p.x, p.y, 16 * k, 0, 7); this.strokeGlow(col, 2.2); }
      c.globalAlpha = ga;
    }
    c.restore();
    // 顯示範圍外的接觸：從自機位置朝它的方向拉到邊框，在邊框內側畫一個朝外的小三角形；王牌較大、選定的目標閃爍
    for (const e of edge) {
      if (e.sel && !this.blink) continue;
      const dx = e.x - ox, dy = e.y - oy, m = 9 * k;
      let f = 1e9;
      if (dx > 0) f = Math.min(f, (x0 + S - m - ox) / dx); else if (dx < 0) f = Math.min(f, (x0 + m - ox) / dx);
      if (dy > 0) f = Math.min(f, (y0 + S - m - oy) / dy); else if (dy < 0) f = Math.min(f, (y0 + m - oy) / dy);
      if (!(f < 1e8)) continue;
      const qx = ox + dx * f, qy = oy + dy * f, a = Math.atan2(dy, dx), q = (e.ace ? 9 : 6.5) * k;
      c.save(); c.translate(qx, qy); c.rotate(a);
      c.beginPath(); c.moveTo(q, 0); c.lineTo(-q * 0.7, -q * 0.8); c.lineTo(-q * 0.7, q * 0.8); c.closePath();
      c.fillStyle = this.halo(e.col); c.lineWidth = 4 * k; c.strokeStyle = this.halo(e.col); c.stroke();
      c.fillStyle = e.col; c.fill();
      c.restore();
    }
    if (mode >= 1) {
      // 第 43.10 版（使用者指定，照使用者的示意圖）：自機的視野扇形接在三角形的尖端往前，半徑和三角形一樣長；第 43.11 版起扇形只畫外框（空心）。
      //   畫在地形輪廓與接觸點之後、自機三角形之前，不被島嶼蓋住
      const player = full ? plFull() : { x: ox, y: oy };
      const angle = full ? Math.atan2(f.z, f.x) : -Math.PI / 2;
      const sz = 9 * k, radius = sz * 1.75 * 1.5, halfAngle = 33 * DEG;      // 第 43.12 版（使用者指定）：扇形放大到 150%（比自機三角形的全長還長一半）      // 第 43.11 版（使用者指定）：反過來——三角形實心、扇形空心（只有外框）
      const tx = player.x + Math.cos(angle) * sz, ty = player.y + Math.sin(angle) * sz;      // 三角形的尖端
      c.beginPath();
      c.moveTo(tx, ty);
      c.arc(tx, ty, radius, angle - halfAngle, angle + halfAngle);
      c.closePath();
      c.strokeStyle = C.hud;
      c.lineWidth = 1.5 * k; c.lineJoin = 'round';
      c.stroke();
    }
    if (full) { const pp = plFull(); arrow(pp.x, pp.y, Math.atan2(pl.state.fwd.z, pl.state.fwd.x), 9 * k, C.hud); }      // 全戰場模式：自機在實際位置、箭頭指向航向
    else arrow(ox, oy, -Math.PI / 2, 9 * k, C.hud);       // 自機：實心綠色箭頭（第 41.12 版：和僚機一樣大）
    this.box(x0, y0, S, S, C.hud, 2.2);
    this.text(full ? 'AREA MAP' : String(this.radarScaleFt), x0 + S, this.touchUI ? y0 + S + 12 * k : y0 - 14 * k, 18, C.dim, 'right');      // 最外圈代表的距離（英尺）
    // 方向鍵圖示與目前的僚機命令
    const dx = x0 + S + 24 * k, dy = y0 + S - 22 * k, a = 7 * k, b = 16 * k;
    const order = sim.wingOrder;
    const arm = (ux: number, uy: number, on: boolean) => {
      const pts = [dx + ux * a - uy * a, dy + uy * a + ux * a, dx + ux * b - uy * a, dy + uy * b + ux * a, dx + ux * b + uy * a, dy + uy * b - ux * a, dx + ux * a + uy * a, dy + uy * a - ux * a];
      if (on) { c.beginPath(); c.moveTo(pts[0], pts[1]); for (let i = 2; i < 8; i += 2) c.lineTo(pts[i], pts[i + 1]); c.closePath(); c.fillStyle = C.hud; c.fill(); }
      this.line(pts, C.hud, 1.5);
    };
    arm(0, -1, order === 'attack'); arm(0, 1, order === 'cover'); arm(-1, 0, order === 'free'); arm(1, 0, sim.wingSpecial);
    const names: Record<string, string> = { attack: 'ATTACK', cover: 'COVER', free: 'DISPERSE', formation: 'FORMATION' };
    if (sim.wingSpecial) this.text('SP WEAPON', dx + 24 * k, dy - 11 * k, 18, C.hud, 'left');
    this.text(order ? names[order] : 'STANDBY', dx + 24 * k, dy + 11 * k, 18, C.hud, 'left');
    void WING_ORDER_LABEL;
    // 第 45.09 版（使用者指定）：雷達下方的空位顯示天氣與時間（遊戲裡的時刻）
    const env = this.env;
    if (env) {
      const tm = Math.floor((((env.hour % 24) + 24) % 24) * 60 + 1e-6) % 1440, hh = Math.floor(tm / 60), mm = tm % 60;      // 第 45.45 版：17:20 不再因浮點誤差顯示成 17:19
      const ty = Math.min(this.h - 14 * k, y0 + S + 30 * k);
      this.text(`${env.weather}  ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, x0 + 4 * k, ty, 18, C.hud, 'left');
    }
  }
  /** 第 45.09 版：天氣名稱與目前時刻（main 每幀設定） */
  env: { weather: string; hour: number } | null = null;

  // ------------------------------------------------------------ 左上：時間、分數、目標
  /** 第 45.92 版：雷達這一幀畫在哪裡（手機版的左上資訊排在它右邊） */
  private radarRect = { x: 0, y: 0, s: 0 };
  private drawStatus(sim: Sim, pl: Aircraft) {
    const k = this.k, x = this.touchUI && this.modules.radar ? this.radarRect.x + this.radarRect.s + 44 * k + 10 : 97 * k;
    const cs = Math.floor((sim.time * 100) % 100), ss = Math.floor(sim.time % 60), mm = Math.floor(sim.time / 60);
    const p2 = (n: number) => String(n).padStart(2, '0');
    this.text(`TIME: ${p2(mm)}:${p2(ss)}:${p2(cs)}`, x, 63 * k, 26, C.hud, 'left');
    this.text(`SCORE: ${sim.score}`, x, 98 * k, 26, C.hud, 'left');
    const t = pl.target;
    if (pl.alive && t && t.active) this.text(`TARGET: ${t.def.shortName.toUpperCase()}${t.pilot ? ' <' + t.pilot + '>' : ''} +${sim.valueOf(t)}`, x, 133 * k, 26, t.boss ? C.warn : t.ace ? C.tgt : C.hud, 'left');
    const total = sim.totalEnemies, left = sim.enemiesRemaining(), waves = sim.roster.waves.length;
    void total; void left; void waves;      // 第 45.03 版（使用者指定）：左上角不再顯示 ENEMY／WAVE
    if (this.objective) this.text(`OBJ: ${this.objective}`, x, 196 * k, 19, performance.now() - this.objectiveAt < 7000 ? C.hud : C.dim, 'left');
    // 左側：僚機存活與受損情形
    let y = 232 * k;
    const c = this.ctx;
    for (const w of sim.wingmen) {
      const dmg = w.damagePct, col = !w.alive ? 'rgba(160,170,175,0.55)' : dmg >= 75 ? C.alert : dmg >= 45 ? C.warn : C.friend;
      this.text(w.callsign, x, y, 20, col, 'left');
      this.text(w.name, x + 98 * k, y, 20, col, 'left');
      if (!w.alive) this.text('LOST', x + 300 * k, y, 20, col, 'right');
      else {
        // 機體狀態條：滿格 = 完好，隨損傷縮短並變色
        const bx = x + 196 * k, bw = 62 * k, bh = 9 * k;
        c.lineWidth = 1.2 * k; c.strokeStyle = col; c.strokeRect(bx, y - bh / 2, bw, bh);
        this.glow(col); c.fillStyle = col; c.fillRect(bx, y - bh / 2, bw * (1 - dmg / 100), bh);
        this.text(dmg + '%', x + 300 * k, y, 18, col, 'right');
      }
      y += 27 * k;
    }
  }

  // ------------------------------------------------------------ 上方中央：無線電字幕；其下：戰況訊息；右上：發話者頭像
  /**
   * 依寬度換行：英文在空白處斷行，中文逐字斷行。
   * 第 41.13 版：平均分行。原本是「每行塞滿再換行」，常常最後一兩個字（詞）單獨掉到下一行；
   * 現在先算出需要幾行，再找出「仍是這麼多行」的最窄寬度，各行長度就差不多。
   * 中文的標點（，。、！？…）不會出現在行首，會跟著前一個字。
   */
  private wrap(text: string, px: number, maxW: number): string[] {
    const c = this.ctx; c.font = `${Math.max(9, Math.round(px * this.k))}px ${FONT}`;
    if (c.measureText(text).width <= maxW) return [text];
    const cjk = !/ /.test(text) || /[\u4e00-\u9fff]/.test(text);
    const toks = cjk ? Array.from(text) : text.split(' '), sep = cjk ? '' : ' ';
    const noStart = /^[，。、！？：；」』）》,.!?:;)\]…—]$/;
    const greedy = (W: number) => {
      const lines: string[] = []; let cur = '';
      for (const t of toks) {
        const nx = cur ? cur + sep + t : t;
        if (cur && c.measureText(nx).width > W && !(cjk && noStart.test(t))) { lines.push(cur); cur = t; } else cur = nx;
      }
      if (cur) lines.push(cur);
      return lines;
    };
    const base = greedy(maxW), n = base.length;
    if (n <= 1) return base;
    let lo = c.measureText(text).width / n * 0.9, hi = maxW, best = base;
    for (let i = 0; i < 14 && hi - lo > 1; i++) {
      const mid = (lo + hi) / 2, ls = greedy(mid);
      if (ls.length <= n) { best = ls; hi = mid; } else lo = mid;
    }
    return best;
  }
  private cineImg: Record<string, HTMLImageElement> = {};
  private cineTop = 0; private cineLogB = 0;
  /**
   * 第 43 版：演出（動畫模式）的畫面：上下黑邊、無線電字幕與頭像照常，畫面下方是中隊徽章與名稱（淡入）。其餘戰鬥 HUD 都不畫
   */
  drawCine(sim: Sim, dt: number) {
    const cine = sim.cine!, c = this.ctx, k = this.k, W = this.w, H = this.h;
    this.dtHud = Math.min(0.1, Math.max(0, dt));
    this.hudClock += this.dtHud || 1 / 60;      // 第 44.58 版：演出中也推進 HUD 時鐘，頭像的訊號干擾才會跳動（原本停在同一格）
    c.clearRect(0, 0, W, H);
    c.textBaseline = 'middle'; c.shadowBlur = 0;
    const u = sim.time - cine.t0;
    // 第 43.04 版：黑邊加大（上下各 20%），字幕整段都在上方黑邊裡；字幕比較長時上方黑邊跟著慢慢加高（不會壓在畫面與黑邊的交界上）。
    //   頭像改放在上方黑邊下面的畫面裡，不跨在交界上
    const ap = clamp(u / 0.5, 0, 1), base = H * 0.2;
    const want = Math.max(base, this.cineLogB + 22 * k);
    this.cineTop = u < 0.05 ? want : this.cineTop + (want - this.cineTop) * Math.min(1, dt * 6);
    const top = this.cineTop * ap, bot = base * ap;
    c.fillStyle = '#000'; c.fillRect(0, 0, W, top); c.fillRect(0, H - bot, W, bot);
    this.drawLog(sim, top + 24 * k);
    this.cineLogB = this.logBottom;
    if (!cine.logo && !cine.title) return;      // 第 44.43 版：沒有徽章與名稱的演出（ANZU 奈米修復）
    const L = CINE_LOGO[cine.logo];
    const a = clamp((u - 0.6) / 0.9, 0, 1);
    if (a <= 0) return;
    let img: HTMLImageElement | null = null;
    if (L && typeof Image !== 'undefined') {
      img = this.cineImg[cine.logo];
      if (!img) { img = new Image(); img.src = L.url; this.cineImg[cine.logo] = img; }
      if (!img.complete || !img.naturalWidth) img = null;
    }
    // 第 43.03 版（使用者指定）：徽章與名稱放在左下角，徽章 2 倍（300）。第 43.08 版：名稱縮小到 120（原本 198 太誇張），
    //   下面留兩行介紹（所屬、編制：sim.cine.sub），用古典的襯線字體
    const sz = 300 * k, yB = H - base - 28 * k + (1 - a) * 14 * k;      // 徽章底邊（在下方黑邊上面一點）
    const title = cine.title || '', sub = cine.sub || [];
    c.save();
    c.globalAlpha = a;
    let x = 70 * k;
    const iw = img ? sz * (img.naturalWidth / img.naturalHeight) : 0;
    if (img) { c.drawImage(img, x, yB - sz, iw, sz); x += iw + 44 * k; }
    const room = W - 40 * k - x;
    const fit = (txt: string, px: number, sp: number, wt = '') => {      // 畫面太窄：字縮小到放得下
      c.font = `${wt}${px}px ${CINE_FONT}`; (c as any).letterSpacing = `${sp}px`;
      const w = c.measureText(txt).width;
      if (w > room && room > 0) { const p2 = Math.max(10, Math.floor(px * room / w)); c.font = `${wt}${p2}px ${CINE_FONT}`; (c as any).letterSpacing = `${Math.round(sp * p2 / px)}px`; return { px: p2, w: c.measureText(txt).width }; }
      return { px, w };
    };
    const tpx = Math.round(120 * k), s1 = Math.round(36 * k), s2 = Math.round(26 * k);
    const blockH = tpx + (sub[0] ? s1 * 1.5 : 0) + (sub[1] ? s2 * 1.6 : 0) + 16 * k;
    let ty = yB - sz / 2 - blockH / 2 + tpx / 2;
    c.textAlign = 'left'; c.lineJoin = 'round';
    // 第 43.14 版（使用者提供）：中隊名稱改用使用者給的字樣圖（透明背景、含陰影）；圖還沒載好時才用字型畫
    let timg: HTMLImageElement | null = null;
    if (L && L.title && typeof Image !== 'undefined') {
      timg = this.cineImg['t:' + cine.logo];
      if (!timg) { timg = new Image(); timg.src = L.title; this.cineImg['t:' + cine.logo] = timg; }
      if (!timg.complete || !timg.naturalWidth) timg = null;
    }
    if (timg) {
      let th = 132 * k, tw2 = th * timg.naturalWidth / timg.naturalHeight;
      if (tw2 > room && room > 0) { th *= room / tw2; tw2 = room; }
      c.drawImage(timg, x - th * 0.04, ty - th * 0.55, tw2, th);
      c.fillStyle = L ? L.line : C.hud;
      c.fillRect(x, ty + th * 0.5, tw2 * 0.92 * clamp((u - 0.9) / 0.8, 0, 1), Math.max(2, 4 * k));
      ty += th / 2 + 16 * k;
    } else if (title) {
      const f = fit(title, tpx, Math.round(16 * k));
      c.lineWidth = 8 * k; c.strokeStyle = 'rgba(0,0,0,0.55)'; c.strokeText(title, x, ty);
      c.fillStyle = L ? L.text : C.white; c.fillText(title, x, ty);
      c.fillStyle = L ? L.line : C.hud;
      c.fillRect(x, ty + f.px * 0.52, f.w * clamp((u - 0.9) / 0.8, 0, 1), Math.max(2, 4 * k));
      ty += f.px / 2 + 16 * k;
    }
    const sa = clamp((u - 1.3) / 0.8, 0, 1);      // 介紹在名稱之後才淡入
    c.globalAlpha = a * sa;
    // 第 43.16 版（使用者回報：介紹文字看不清楚）：淡色細字直接疊在白雲上，而且描邊沒設顏色（沿用了 HUD 的綠色）。
    //   改成：文字後面一條由左往右淡出的深色底、深色描邊加陰影、字加粗、英文那行加大且不透明
    if (sub[0] || sub[1]) {
      const h1 = sub[0] ? s1 * 1.5 : 0, h2 = sub[1] ? s2 * 1.6 : 0, pad = 14 * k;
      const w0 = Math.max(sub[0] ? fit(sub[0], s1, Math.round(4 * k), '600 ').w : 0, sub[1] ? fit(sub[1], s2, Math.round(3 * k), '700 ').w : 0);
      const bx = x - 28 * k, bw = Math.min(W - bx, w0 + 28 * k + 160 * k);
      const gr = c.createLinearGradient(bx, 0, bx + bw, 0);
      gr.addColorStop(0, 'rgba(4,8,14,0)'); gr.addColorStop(0.06, 'rgba(4,8,14,0.62)'); gr.addColorStop(0.75, 'rgba(4,8,14,0.5)'); gr.addColorStop(1, 'rgba(4,8,14,0)');
      c.fillStyle = gr; c.fillRect(bx, ty + 4 * k - pad * 0.4, bw, h1 + h2 + pad * 1.4);
    }
    c.strokeStyle = 'rgba(0,0,0,0.85)'; c.shadowColor = 'rgba(0,0,0,0.9)'; c.shadowBlur = 6 * k;
    if (sub[0]) { const f = fit(sub[0], s1, Math.round(4 * k), '600 '); ty += f.px * 0.75; c.lineWidth = 5 * k; c.strokeText(sub[0], x, ty); c.fillStyle = L ? L.text : C.white; c.fillText(sub[0], x, ty); ty += f.px * 0.75; }
    if (sub[1]) { const f = fit(sub[1], s2, Math.round(3 * k), '700 '); ty += f.px * 0.8; c.lineWidth = 4 * k; c.strokeText(sub[1], x, ty); c.fillStyle = '#f4f6f8'; c.fillText(sub[1], x, ty); }
    c.shadowBlur = 0;
    (c as any).letterSpacing = '0px';
    c.restore();
  }
  private drawLog(sim: Sim, portraitY = -1) {
    const k = this.k, c = this.ctx, cx = this.w / 2;
    const cur = this.radio ? this.radio.current : null;
    // 第 42.7 版：Stingray 的耐久條顯示時，字幕整段往下移，不和耐久條重疊
    const s2b = sim.s2 && !sim.freeFlight && sim.s2.revealed && sim.s2.stage !== 'end';
    let y = (s2b ? 82 : 58) * k;
    // 頭像：同一個人連續講話時，句與句之間的停頓也一直顯示（見 Radio.portraitCue）
    const pc = this.radio ? this.radio.portraitCue : null;
    if (pc && pc.portrait) {
      const enemyP = ['TY', 'CB', 'LG', 'FC'].includes(pc.who), colP = enemyP ? C.radioFoe : C.friend;
      let sz = 264 * k, px = this.w - 95 * k - sz, py = portraitY >= 0 ? portraitY : 92 * k;
      if (this.touchUI) {      // 第 45.90 版（手機實測：頭像蓋住右上的視角／雷達／暫停鈕與右側按鈕）：縮小，放在右上那排按鈕的左邊
        const vh = this.h / 100, btnL = 12 + Math.min(24 * vh, 132) + Math.min(10 * vh, 54);      // 最左邊的「視角」鈕左緣到畫面右緣的距離（styles.css 的 .tc-view）
        sz = Math.min(sz, this.h * 0.26); px = this.w - btnL - 10 - sz; py = Math.max(12, portraitY >= 0 ? portraitY : 12);
      }      // portraitY：演出時放在上方黑邊下面       // 頭像放大 1.5 倍
      this.empKeep = { x: px, y: py, w: sz, h: sz };
      this.drawPortrait(pc.portrait, px, py, sz, pc.glitch || this.emp > 0.2 ? 5 + 6 * this.emp : 1);      // 25% 透明，帶微弱的訊號干擾；訊號很差時是 5 倍
      const fcol = enemyP ? C.radioFoe : C.hud;
      this.box(px, py, sz, sz, fcol, 2.4);
      const q = 21 * k;
      for (const [sx, sy] of [[0, 0], [1, 0], [1, 1], [0, 1]]) this.line([px + sx * sz + (sx ? -q : q), py + sy * sz, px + sx * sz, py + sy * sz, px + sx * sz, py + sy * sz + (sy ? -q : q)], C.white, 2.4);
      this.text(pc.name, px + sz / 2, py + sz + 25 * k, 33, enemyP ? colP : C.hud, 'center');
    }
    if (cur) {
      const enemy = ['TY', 'CB', 'LG', 'FC'].includes(cur.who), sys = cur.who === 'WN';
      const col = enemy ? C.radioFoe : sys ? C.warn : C.friend;
      this.text(cur.name, cx, y, 28, col, 'center');
      // 英文台詞與中文對照一起顯示、一起消失；太長就換行，不會只顯示一半
      const maxW = this.w * 0.46;
      const en = this.wrap(cur.en, 26, maxW), zh = cur.zh ? this.wrap(cur.zh, 21, maxW) : [];
      y += 35 * k;
      en.forEach((ln, i) => {
        this.text(ln, cx, y, 26, C.white, 'center');
        c.font = `${Math.round(26 * k)}px ${FONT}`;
        const tw = c.measureText(ln).width;
        if (i === 0) this.text('<<', cx - tw / 2 - 12 * k, y, 26, col, 'right');
        if (i === en.length - 1) this.text('>>', cx + tw / 2 + 12 * k, y, 26, col, 'left');
        y += 30 * k;
      });
      zh.forEach((ln) => { this.text(ln, cx, y, 21, 'rgba(242,255,247,0.82)', 'center'); y += 26 * k; });
      // 頭像：右上角。僚機用亮綠色框，敵方用紅色框
      y += 6 * k;
    } else y = (s2b ? 117 : 93) * k;
    this.logBottom = y;
    // 戰況訊息（擊墜等）：有自己的一行，排在無線電字幕下方，不會被字幕蓋掉
    const items = sim.log.filter((l) => l.kind !== 'radio' && sim.time - l.t < 4.5);
    const l = items[items.length - 1];
    if (!l) return;
    c.globalAlpha = clamp((4.5 - (sim.time - l.t)) / 0.8, 0, 1);
    this.logBottom = Math.max(y, cur ? 160 * k : 93 * k) + 26 * k;
    this.text(l.text, cx, Math.max(y, cur ? 160 * k : 93 * k), 23, l.kind === 'warn' ? C.warn : C.hud, 'center');
    c.globalAlpha = 1;
  }
}
