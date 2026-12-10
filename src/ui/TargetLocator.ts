import * as THREE from 'three';

/**
 * 目標指引（HUD 中央的長三角形，AC7 稱 Target Locator）的計算（第 41.11 版）。
 * 依《AC7 中央長三角形 Target Locator 研究與實作規格》（2026-11-18）：
 *   - 方向與長度用機體真實的 fwd／right／up 算（不是鏡頭、不是速度向量）：指出「選定的目標相對機鼻在哪個方向」。
 *   - 長度只看偏離機鼻的角度，與距離無關（距離只決定目標是否還有效）。
 *   - 要不要顯示看「目前的鏡頭」：畫面外才顯示，回到畫面就開始淡出。
 *   - 目標失效、換目標：立刻放掉舊的方向，不會指向前一個目標。
 * 下面的角度、像素、秒數都是可調的初值（AC7 沒有公開數據，等實機錄影逐幀比對再調），不是 AC7 原作的數值。
 */
export interface LocatorConfig {
  angleStartDeg: number;     // 偏離角小於這個值：維持最短
  angleFullDeg: number;      // 偏離角大於這個值：最長
  extensionMinPx: number;    // 從底端往外延伸的最短長度（1080p 基準像素）
  extensionMaxPx: number;    // 最長延伸
  baseRadiusPx: number;      // 三角形底端離 HUD 中心的半徑
  halfWidthPx: number;       // 底部半寬
  directionEpsilon: number;  // 正後方：機體平面上的投影長度小於這個值時沿用上次的方向
  fadeInSeconds: number;
  fadeOutSeconds: number;
  extensionResponse: number; // 長度的平滑速率（1/秒）
  directionResponse: number; // 方向的平滑速率（1/秒，角度插值）
}

export const LOCATOR_CONFIG: LocatorConfig = {
  angleStartDeg: 30, angleFullDeg: 150,
  extensionMinPx: 24, extensionMaxPx: 140,
  baseRadiusPx: 205, halfWidthPx: 6.5,      // 第 45.03 版（使用者指定）：起點從機鼻往外移到 HUD 中央框的位置（原本 34）
  directionEpsilon: 0.02,
  fadeInSeconds: 0.06, fadeOutSeconds: 0.10,
  extensionResponse: 14, directionResponse: 22,
};

export interface LocatorInput {
  playerPos: THREE.Vector3; targetPos: THREE.Vector3;
  fwd: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3;
  camera: THREE.Camera;
  targetId: unknown;
  /** 第 45.03 版：畫面中央範圍（NDC 半寬、半高）；目標在這個範圍外就顯示（原本是出了整個畫面才顯示） */
  center?: { x: number; y: number };
}

const _d = new THREE.Vector3(), _v = new THREE.Vector3();
const resp = (rate: number, dt: number) => 1 - Math.exp(-Math.max(0, rate) * Math.max(0, dt));
const smooth01 = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };

/** 每個 HUD 一個實例。update 每幀呼叫一次；回傳的欄位直接讀（不配置新物件） */
export class TargetLocator {
  cfg: LocatorConfig = LOCATOR_CONFIG;
  /** Canvas 座標的方向（右 +x、下 +y），單位向量 */
  dirX = 0; dirY = -1;
  /** 從底端往外延伸的長度（1080p 基準像素，畫的時候再乘 HUD 縮放） */
  extension = LOCATOR_CONFIG.extensionMinPx;
  alpha = 0;
  /** 偏離機鼻的角度（弧度），除錯用 */
  angle = 0;
  /** 目標中心目前是否在畫面內 */
  onScreen = true;
  private ang = -Math.PI / 2;       // 方向的角度（atan2(dirY, dirX)）
  private lastId: unknown = null;
  private hasDir = false;

  reset() { this.lastId = null; this.onScreen = true; this.hasDir = false; this.ang = -Math.PI / 2; this.dirX = 0; this.dirY = -1; this.extension = this.cfg.extensionMinPx; this.alpha = 0; this.angle = 0; }

  /** in = null：沒有有效的選定目標（沒選、已擊墜、超出可選擇距離）→ 立刻清掉 */
  update(inp: LocatorInput | null, dt: number, fastTurn = false) {
    const cfg = this.cfg;
    if (!inp) { this.reset(); return; }
    if (this.lastId !== inp.targetId) {
      // 換目標：不沿用上一個目標的方向、長度與顯示狀態
      this.reset(); this.lastId = inp.targetId;
    }
    _d.copy(inp.targetPos).sub(inp.playerPos);
    const L = _d.length();
    if (L < 1e-3) { this.alpha = 0; return; }
    _d.multiplyScalar(1 / L);
    this.angle = Math.acos(Math.min(1, Math.max(-1, inp.fwd.dot(_d))));
    // 方向：目標在機體右／上方的分量（Canvas 的 y 向下，所以上方取負）
    const x = _d.dot(inp.right), y = -_d.dot(inp.up);
    if (Math.hypot(x, y) > cfg.directionEpsilon) {
      const want = Math.atan2(y, x);
      if (!this.hasDir) { this.ang = want; this.hasDir = true; }
      else {
        // 角度插值走最短的一邊；High-G／PSM 時直接跟上，不讓指引落後機鼻
        let da = want - this.ang; da = Math.atan2(Math.sin(da), Math.cos(da));
        this.ang += da * (fastTurn ? 1 : resp(cfg.directionResponse, dt));
      }
    } else if (!this.hasDir) { this.ang = -Math.PI / 2; this.hasDir = true; }      // 正後方而且沒有前一個方向：先指向上方
    // 正後方附近（投影幾乎為零）：沿用上一次的方向，不隨浮點雜訊亂翻
    this.dirX = Math.cos(this.ang); this.dirY = Math.sin(this.ang);
    // 長度：只依偏離角（smoothstep）
    const a0 = cfg.angleStartDeg * THREE.MathUtils.DEG2RAD, a1 = cfg.angleFullDeg * THREE.MathUtils.DEG2RAD;
    const ext = cfg.extensionMinPx + (cfg.extensionMaxPx - cfg.extensionMinPx) * smooth01((this.angle - a0) / Math.max(1e-3, a1 - a0));
    this.extension += (ext - this.extension) * (fastTurn ? 1 : resp(cfg.extensionResponse, dt));
    // 顯示與否：目前的鏡頭看不看得到目標（鏡頭後方一律算畫面外）
    const cam = inp.camera;
    _v.copy(inp.targetPos).applyMatrix4(cam.matrixWorldInverse);
    let on = false;
    if (_v.z < 0) {
      _v.applyMatrix4((cam as THREE.PerspectiveCamera).projectionMatrix);
      const cx = inp.center ? inp.center.x : 1, cy = inp.center ? inp.center.y : 1;
      on = Math.abs(_v.x) < cx && Math.abs(_v.y) < cy;
    }
    this.onScreen = on;
    const fade = on ? cfg.fadeOutSeconds : cfg.fadeInSeconds;
    this.alpha = Math.min(1, Math.max(0, this.alpha + (on ? -1 : 1) * Math.max(0, dt) / Math.max(1e-3, fade)));
  }
}
