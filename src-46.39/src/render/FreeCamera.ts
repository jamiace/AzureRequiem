import * as THREE from 'three';
import { terrainHeight, terrainMap } from '../world/terrain';
import { tunnelAt, tunnelOnBore, tunnelCeil, TunnelHit } from '../world/tunnel';
import { clamp } from '../core/math';

/**
 * 自由鏡頭（第 41.10f 版，作弊功能裡開啟）：遊戲暫停，用「空拍機」的方式移動鏡頭看東西。
 *   - 鏡頭永遠水平（不會滾轉）；放開搖桿就停在原地，不會一直往前飛。
 *   - 左搖桿：前進／後退、左右平移；右搖桿：上升／下降、左右轉向；L2 抬頭、R2 低頭（-90°～+90°）；L1／R1 左右平移；L3 加速。
 *   - 鍵盤：W／S 前後、A／D 平移、R／F 上升下降、← → 轉向、↑ ↓ 仰俯、Shift 加速。
 *   - 第 41.14 版：速度分段，PS5 觸控板（或鍵盤 V）每按一下切換 x1 → x4 → x20 → x100 → x300 → x1；x1 約時速 20 公里。L3／Shift 再乘 4。
 */
export const SPEED_STEPS = [1, 4, 20, 100, 300, 1500];      // 45.28（導演）：加一段 ×1500 = 時速 30000 公里
export const BASE_SPEED = 20 / 3.6;      // x1：時速 20 公里
const DEG = Math.PI / 180;
const _f = new THREE.Vector3(), _r = new THREE.Vector3(), _t = new THREE.Vector3(), _e = new THREE.Euler(0, 0, 0, 'YXZ');

export class FreeCamera {
  active = false;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  private yawV = 0;
  private pitchV = 0;
  step = 0;
  private padPrev = false;
  private keyPrev = false;
  /** 第 41.57 版：手機的觸控輸入（TouchControls 的空拍機配置）：x 平移、y 前後（往上推是前進）、up 升降、look 拖曳的像素、speedTaps 速度鈕按了幾下 */
  touch: { x: number; y: number; up: number; lookX: number; lookY: number; speedTaps: number } | null = null;

  // 第 41.28 版：滑鼠轉視角（點一下畫面鎖定滑鼠，Esc 解除）；鍵盤 W／S 沿著鏡頭看的方向前進（含上下），像 FPS 的自由移動
  private mdx = 0;
  private mdy = 0;
  private mouseUsed = false;
  private listening = false;
  private locked = false;
  /** 鎖定被使用者用 Esc 解除時呼叫（main 接到暫停） */
  onUnlock: (() => void) | null = null;
  private listen() {
    if (this.listening || typeof document === 'undefined') return;
    this.listening = true;
    document.addEventListener('mousedown', (e) => {
      if (!this.active || document.pointerLockElement || e.button !== 0) return;
      const t = e.target as HTMLElement;
      if (t && t.tagName === 'CANVAS') { try { (document.body as any).requestPointerLock(); } catch { /* 不支援 */ } }
    });
    // 第 44.18 版（使用者回報：空拍機模式要按兩下 Esc 才開暫停選單）：滑鼠鎖定時，瀏覽器自己吃掉第一下 Esc（只解除鎖定，網頁收不到按鍵）。
    //   改成：空拍機使用中、鎖定被解除（Esc）時，直接當作按了暫停
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement) { this.locked = true; return; }
      if (this.locked) { this.locked = false; if (this.active && this.onUnlock) this.onUnlock(); }
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.active || !document.pointerLockElement) return;
      this.mdx += e.movementX; this.mdy += e.movementY; this.mouseUsed = true;
    });
  }
  private farCam: THREE.PerspectiveCamera | null = null;
  private far0 = 130000;
  end() { if (this.farCam) { this.farCam.far = this.far0; this.farCam.updateProjectionMatrix(); this.farCam = null; } this.active = false; if (typeof document !== 'undefined' && document.pointerLockElement) document.exitPointerLock(); }

  begin(cam: THREE.Camera) {
    this.listen();
    this.active = true;
    this.pos.copy(cam.position); this.vel.set(0, 0, 0); this.yawV = this.pitchV = 0;
    cam.getWorldDirection(_f);
    this.yaw = Math.atan2(-_f.x, -_f.z);
    this.pitch = Math.asin(clamp(_f.y, -1, 1));
  }

  update(dt: number, input: { pad(): Gamepad | null; keys: Set<string> }) {
    dt = Math.min(dt, 0.1);
    const gp = input.pad(), k = input.keys;
    const dz = (v: number) => (Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85);
    const ax = (i: number) => (gp && gp.axes[i] !== undefined ? dz(gp.axes[i]) : 0);
    const bt = (i: number) => (gp && gp.buttons[i] ? gp.buttons[i].value || (gp.buttons[i].pressed ? 1 : 0) : 0);
    const key = (c: string) => (k.has(c) ? 1 : 0);
    let fwd = -ax(1) + key('KeyW') - key('KeyS');
    let side = ax(0) + key('KeyD') - key('KeyA') + bt(5) - bt(4);      // R1 右、L1 左
    let up = -ax(3);      // 第 41.37 版：R／F 讓給武器（R 換武器、F 發射），鍵盤升降用 E／Q
    const turn = ax(2) + key('ArrowRight') - key('ArrowLeft');
    const tilt = bt(6) - bt(7) + key('ArrowUp') - key('ArrowDown');     // L2 抬頭、R2 低頭
    const tc = this.touch;
    if (tc) {
      fwd += -tc.y; side += tc.x; up += tc.up;
      if (tc.speedTaps) { this.step = (this.step + tc.speedTaps) % SPEED_STEPS.length; tc.speedTaps = 0; }
      // 拖曳畫面轉視角：手指往右拖，鏡頭往右轉（像在拖動整個世界的反方向，和多數手機遊戲相同）；整個畫面寬約轉 150°
      const kpx = 2.6 / Math.max(320, window.innerWidth);
      this.yaw -= tc.lookX * kpx; this.pitch = clamp(this.pitch - tc.lookY * kpx, -89.5 * DEG, 89.5 * DEG);
      tc.lookX = tc.lookY = 0;
    }
    fwd = clamp(fwd, -1, 1); side = clamp(side, -1, 1); up = clamp(up, -1, 1);
    // 觸控板（標準對應的第 17 顆按鈕）或 V：切換速度段（按下的那一刻才算）
    const tp = bt(17) > 0.5, kv = k.has('KeyV');
    if ((tp && !this.padPrev) || (kv && !this.keyPrev)) this.step = (this.step + 1) % SPEED_STEPS.length;
    this.padPrev = tp; this.keyPrev = kv;
    const boost = bt(10) > 0.5 || k.has('ShiftLeft') || k.has('ShiftRight') ? 4 : 1;
    // 轉向與仰俯（平滑一點，放開就停）
    const s = 1 - Math.exp(-dt * 10);
    this.yawV += (-turn * 75 * DEG - this.yawV) * s;
    this.pitchV += (tilt * 60 * DEG - this.pitchV) * s;
    this.yaw += this.yawV * dt;
    this.pitch = clamp(this.pitch + this.pitchV * dt, -89.5 * DEG, 89.5 * DEG);
    // 滑鼠：每像素約 0.13°（直接套用，不平滑，跟一般 FPS 一樣跟手）
    if (this.mdx || this.mdy) {
      this.yaw -= this.mdx * 0.0023; this.pitch = clamp(this.pitch - this.mdy * 0.0023, -89.5 * DEG, 89.5 * DEG);
      this.mdx = this.mdy = 0;
    }
    // 平移：前後、左右沿水平面；上下沿世界的垂直方向
    const speed = BASE_SPEED * SPEED_STEPS[this.step] * boost;
    _f.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    _r.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    // 鍵盤 W／S：沿鏡頭實際看的方向（抬頭往前就往上飛）；手把維持水平移動（空拍機的操作習慣）
    const kf = key('KeyW') - key('KeyS'), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    _t.copy(_f).multiplyScalar(fwd - kf + kf * cp).addScaledVector(_r, side).multiplyScalar(speed);
    _t.y = (up + key('KeyE') - key('KeyQ') + kf * sp) * speed * 0.7 + kf * sp * speed * 0.3;
    this.vel.lerp(_t, 1 - Math.exp(-dt * 6));       // 放開搖桿就減速停下（像空拍機懸停）
    this.pos.addScaledVector(this.vel, dt);
    // 45.58（使用者回報：空拍機飛進觀音山隧道會一直被往上抬、最後擠出山外）：原本地板一律用 terrainHeight（山頂的地表），
    //   隧道裡也照山坡的高度把鏡頭往上推。改成：在隧道斷面裡（或上一刻在隧道裡）就只夾在隧道的路面、牆、拱頂之內
    const tn = this.inTunnel();
    if (tn) {
      const p = this.pos, LM = tn.hw - 1.5;
      if (tn.out <= 0 && Math.abs(tn.lat) > LM) { const d = Math.sign(tn.lat) * LM - tn.lat; p.x += -tn.dz * d; p.z += tn.dx * d; }
      const lat = Math.max(-LM, Math.min(LM, tn.lat)), lo = tn.deck + 1.5, hi = tunnelCeil(tn, lat) - 1.5;
      if (p.y < lo) { p.y = lo; if (this.vel.y < 0) this.vel.y = 0; }
      if (tn.out <= 0 && p.y > hi) { p.y = hi; if (this.vel.y > 0) this.vel.y = 0; }
    } else {
      const floor = terrainHeight(this.pos.x, this.pos.z) + 2;
      if (this.pos.y < floor) { this.pos.y = floor; if (this.vel.y < 0) this.vel.y = 0; }
    }
    this.pos.y = Math.min(this.pos.y, 30000);
  }

  /** 45.58：上一刻在第幾管隧道裡（-1 = 不在） */
  private tunBore = -1;
  /** 鏡頭在不在隧道裡：上一刻在隧道裡就沿用那一管（不管這一步穿出牆、拱頂多遠），走出洞口 3 m 才放開；否則要在斷面內才算進去 */
  private inTunnel(): TunnelHit | null {
    if (terrainMap() !== 'D03') { this.tunBore = -1; return null; }
    const p = this.pos;
    if (this.tunBore >= 0) {
      const t = tunnelOnBore(p.x, p.z, this.tunBore);
      if (t && !t.open && t.out < 3 && Math.abs(t.lat) < t.hw + 40 && p.y > t.deck - 40 && p.y < t.ceil + 40) return t;
      this.tunBore = -1;
    }
    const t = tunnelAt(p.x, p.z, true, 0, 2);
    if (t && !t.open && Math.abs(t.lat) < t.hw - 0.5 && p.y > t.deck - 3 && p.y < tunnelCeil(t) - 0.3) { this.tunBore = t.bore; return t; }
    return null;
  }
  /** 鏡頭腳下的地面（隧道裡是路面） */
  private floorY(): number { const t = this.tunBore >= 0 ? tunnelOnBore(this.pos.x, this.pos.z, this.tunBore) : null; return t ? t.deck : Math.max(0, terrainHeight(this.pos.x, this.pos.z)); }

  apply(cam: THREE.PerspectiveCamera, aspect: number) {
    cam.position.copy(this.pos);
    _e.set(this.pitch, this.yaw, 0, 'YXZ');
    cam.quaternion.setFromEuler(_e);
    cam.up.set(0, 1, 0);
    // 45.28（導演：空拍機不必有視野距離的裁切）：遠平面拉到 2000 公里；近平面跟著離地高度放大（深度精度才夠，不會閃）
    if (!this.farCam) { this.farCam = cam; this.far0 = cam.far; }
    const agl = Math.max(0, this.pos.y - this.floorY());
    cam.fov = 60; cam.aspect = aspect; cam.near = Math.min(40, Math.max(1, agl * 0.004)); cam.far = 2e6; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
  }

  drawHud(c: CanvasRenderingContext2D, w: number, h: number, pad: boolean, weapons?: { list: string[]; index: number }, title?: string, extra?: (c: CanvasRenderingContext2D, k: number) => void) {
    c.clearRect(0, 0, w, h);
    const k = h / 1080;
    c.save();
    c.font = `600 ${Math.round(22 * k)}px "Share Tech Mono",monospace`; c.fillStyle = 'rgba(134,255,180,0.9)'; c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillText(title || 'DRONE CAMERA  空拍機模式（遊戲暫停中，武器可用）', 40 * k, 34 * k);
    c.font = `${Math.round(17 * k)}px "Share Tech Mono","Noto Sans TC",monospace`; c.fillStyle = 'rgba(200,255,220,0.75)';
    const agl = Math.max(0, this.pos.y - this.floorY());
    c.fillText(`ALT ${Math.round(this.pos.y * 3.28084)} ft   AGL ${Math.round(agl * 3.28084)} ft   PITCH ${Math.round(this.pitch / DEG)}°   HDG ${Math.round(((-this.yaw / DEG) % 360 + 360) % 360)}°   SPEED x${SPEED_STEPS[this.step]}（${Math.round(20 * SPEED_STEPS[this.step])} km/h）`, 40 * k, 66 * k);
    // 第 41.37 版：武器清單（右下，目前選的亮起）與畫面中央的準星
    if (weapons) {
      c.textAlign = 'right'; c.textBaseline = 'bottom';
      const fs = Math.round(20 * k); c.font = `600 ${fs}px "Share Tech Mono",monospace`;
      // 第 44.19 版：兵裝加到 37 種，整份清單會超出畫面：只列出目前這一項的前後各 6 項（頭尾以 … 表示還有）
      const N = weapons.list.length, W = 6, lo = Math.max(0, Math.min(N - (2 * W + 1), weapons.index - W)), hi = Math.min(N - 1, lo + 2 * W);
      const rows: { n: string; i: number }[] = [];
      if (lo > 0) rows.push({ n: '…', i: -1 });
      for (let i = lo; i <= hi; i++) rows.push({ n: weapons.list[i], i });
      if (hi < N - 1) rows.push({ n: '…', i: -1 });
      rows.forEach((r, j) => { const on = r.i === weapons.index; c.fillStyle = on ? 'rgba(255,230,140,0.98)' : 'rgba(150,220,180,0.55)'; c.fillText(r.i < 0 ? r.n : (on ? '> ' : '') + r.n + '  ∞', w - 40 * k, h - 70 * k - (rows.length - 1 - j) * fs * 1.25); });
      c.strokeStyle = 'rgba(134,255,180,0.85)'; c.lineWidth = Math.max(1, 2 * k);
      const cx = w / 2, cy = h / 2, r = 14 * k;
      c.beginPath(); c.moveTo(cx - r * 2, cy); c.lineTo(cx - r * 0.6, cy); c.moveTo(cx + r * 0.6, cy); c.lineTo(cx + r * 2, cy); c.moveTo(cx, cy - r * 2); c.lineTo(cx, cy - r * 0.6); c.moveTo(cx, cy + r * 0.6); c.lineTo(cx, cy + r * 2); c.stroke();
      c.textAlign = 'left'; c.font = `${Math.round(17 * k)}px "Share Tech Mono","Noto Sans TC",monospace`; c.fillStyle = 'rgba(200,255,220,0.75)';
    }
    c.textBaseline = 'bottom';
    if (this.touch) { c.textBaseline = 'top'; c.fillText('左下搖桿 移動　拖曳畫面 轉視角　右側滑桿 上升／下降　速度鈕 切換速度　機砲（按住）／發射／換武器　右上 暫停', 40 * k, 92 * k); }
    else c.fillText(pad ? '左搖桿 前後／平移　右搖桿 升降／轉向　L2 抬頭　R2 低頭　L1／R1 平移　觸控板 切換速度　L3 加速　× 機砲　○ 發射　□ 換武器　Options 暫停'
      : (document.pointerLockElement ? '滑鼠 轉視角　W／S 前後　A／D 平移　E／Q 升降　V 切換速度　Shift 加速　空白鍵 機砲　F 發射　R 換武器　Esc 放開滑鼠' : '點一下畫面：用滑鼠轉視角　W／S 前後　A／D 平移　E／Q 升降　← → 轉向　↑ ↓ 仰俯　V 切換速度　空白鍵 機砲　F 發射　R 換武器　Esc 暫停'), 40 * k, h - 30 * k);
    c.restore();
    if (extra) extra(c, k);
  }
}
