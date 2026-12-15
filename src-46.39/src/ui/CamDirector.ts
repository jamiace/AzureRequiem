import * as THREE from 'three';
import { FreeCamera, SPEED_STEPS, BASE_SPEED } from '../render/FreeCamera';

/**
 * 第 44.93 版（使用者指定）：鏡頭導演（除錯工具，目前只用在 ANZU 墜機動畫）
 *   - 世界時間：暫停、調速、一格一格步進（每次幾格可設定）、跳到指定時間（墜機動畫從頭重播再快轉過去）
 *   - 自由鏡頭：沿用空拍機的操作（點畫面鎖定滑鼠轉視角、WASD 移動、Q／E 升降、Shift 加速、V 換速度段；Esc 解除滑鼠），焦段用滑桿或 Z／X
 *   - 關鍵點：存下「動畫時間＋鏡頭位置、朝向、焦段」，最多 50 個；每個點可設「停」（在這裡減速停住）或「過」（等速通過）
 *   - 預覽：依時間在相鄰關鍵點之間內插（位置用 Catmull-Rom 平順曲線、朝向用球面內插、焦段線性；「停」的點速度降為 0）
 *   - 匯出／匯入 JSON
 *   鏡頭位置記成相對 ANZU 墜機座標系：原點 = 落海點（海面），f = 沿航向的前方（m）、r = 右方（m）、u = 高度（m）；
 *   朝向也是相對這個座標系的四元數（每一局的落海地點、方向不同，正式動畫照這套座標系套用）
 */
export interface CamKey { t: number; f: number; r: number; u: number; q: [number, number, number, number]; fov: number; ease: 'stop' | 'pass' }
export interface CrashFrame { o: THREE.Vector3; h: THREE.Vector3 }

const MAX_KEYS = 50;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(0, 1, 0), _z = new THREE.Vector3();

function frameQuat(fr: CrashFrame, out: THREE.Quaternion) {
  const h = _v.set(fr.h.x, 0, fr.h.z).normalize();
  _x.set(-h.z, 0, h.x);      // 右方
  _z.copy(h).negate();       // 鏡頭的 -Z = 前方
  _m.makeBasis(_x, _y, _z);
  return out.setFromRotationMatrix(_m);
}
/** 世界 → 墜機座標系 */
export function toRel(fr: CrashFrame, pos: THREE.Vector3, quat: THREE.Quaternion, fov: number, t: number, ease: 'stop' | 'pass' = 'pass'): CamKey {
  const h = _v.set(fr.h.x, 0, fr.h.z).normalize(), rx = -h.z, rz = h.x;
  const dx = pos.x - fr.o.x, dz = pos.z - fr.o.z;
  const f = dx * h.x + dz * h.z, r = dx * rx + dz * rz, u = pos.y;
  frameQuat(fr, _q); _q2.copy(_q).invert().multiply(quat);
  return { t: +t.toFixed(3), f: +f.toFixed(2), r: +r.toFixed(2), u: +u.toFixed(2), q: [+_q2.x.toFixed(5), +_q2.y.toFixed(5), +_q2.z.toFixed(5), +_q2.w.toFixed(5)], fov: +fov.toFixed(2), ease };
}
/** 墜機座標系 → 世界 */
export function fromRel(fr: CrashFrame, f: number, r: number, u: number, qRel: THREE.Quaternion, outPos: THREE.Vector3, outQuat: THREE.Quaternion) {
  const h = _v.set(fr.h.x, 0, fr.h.z).normalize(), rx = -h.z, rz = h.x;
  outPos.set(fr.o.x + h.x * f + rx * r, u, fr.o.z + h.z * f + rz * r);
  frameQuat(fr, _q); outQuat.copy(_q).multiply(qRel);
}
const cr = (p0: number, p1: number, p2: number, p3: number, u: number) => 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
/** 依時間取樣：回傳相對座標（f, r, u）、相對朝向、焦段 */
export function sampleKeys(keys: CamKey[], t: number, outQ: THREE.Quaternion): { f: number; r: number; u: number; fov: number } | null {
  if (!keys.length) return null;
  const k = keys;
  if (k.length === 1 || t <= k[0].t) { outQ.set(...k[0].q).normalize(); return { f: k[0].f, r: k[0].r, u: k[0].u, fov: k[0].fov }; }
  const n = k.length;
  if (t >= k[n - 1].t) { outQ.set(...k[n - 1].q).normalize(); return { f: k[n - 1].f, r: k[n - 1].r, u: k[n - 1].u, fov: k[n - 1].fov }; }
  let i = 0; while (i < n - 2 && t > k[i + 1].t) i++;
  const a = k[i], b = k[i + 1], p0 = k[Math.max(0, i - 1)], p3 = k[Math.min(n - 1, i + 2)];
  const u0 = (t - a.t) / Math.max(1e-6, b.t - a.t);
  // 時間曲線：「停」的那一端速度為 0（Hermite，起點與終點的斜率 = 0 或 1）
  const d0 = a.ease === 'stop' ? 0 : 1, d1 = b.ease === 'stop' ? 0 : 1, u2 = u0 * u0, u3 = u2 * u0;
  const w = (u3 - 2 * u2 + u0) * d0 + (-2 * u3 + 3 * u2) + (u3 - u2) * d1;
  outQ.set(...a.q).normalize(); _q2.set(...b.q).normalize(); outQ.slerp(_q2, w);
  return { f: cr(p0.f, a.f, b.f, p3.f, w), r: cr(p0.r, a.r, b.r, p3.r, w), u: cr(p0.u, a.u, b.u, p3.u, w), fov: a.fov + (b.fov - a.fov) * w };
}

export interface DirectorHost {
  /** 開始或從頭重播墜機動畫（回傳 false = 不在第二關或還不能開始） */
  restart(): boolean;
  /** 墜機動畫的時間（秒）；還沒開始回傳 -1 */
  animTime(): number;
  /** 動畫結束的時間（大爆炸後）；還不知道回傳 -1 */
  animEnd(): number;
  frame(): CrashFrame | null;
  /** 從頭重播、快轉到 t 秒 */
  seek(t: number): void;
  camera(): THREE.PerspectiveCamera;
  /** 第 44.96 版：ANZU 現在的位置（找 ANZU、相對位置顯示用） */
  anzu(): THREE.Vector3 | null;
  /** 第 44.96 版：讓原本的墜機鏡頭（動畫鏡頭）跑一格，結果寫進 cam */
  animCam(cam: THREE.PerspectiveCamera): void;
  input: { pad(): Gamepad | null; keys: Set<string> };
  /** 關閉鏡頭導演時 */
  closed?(): void;
}

export type DirMode = 'anim' | 'free' | 'preview';
const STEP_NS = [1, 5, 10, 30, 60, 300];
const SPEEDS = [0.05, 0.1, 0.25, 0.5, 1, 2, 4];
const MODE_NAME: Record<DirMode, string> = { anim: '動畫鏡頭（原本的運鏡）', free: '自由鏡頭', preview: '預覽關鍵點' };

export class CamDirector {
  active = false;
  paused = true;
  speed = 1;
  stepN = 1;
  pendingSteps = 0;
  mode: DirMode = 'free';
  keys: CamKey[] = [];
  fov = 42;
  readonly fcam = new FreeCamera();
  private root: HTMLDivElement | null = null;
  private els: Record<string, HTMLElement> = {};
  /** 第 44.96 版：下一格把自由鏡頭放到動畫鏡頭的位置（開啟、跳時間、按 G 時） */
  private snapToAnim = true;
  /** 動畫鏡頭這一格的位置與朝向（每格都跑原本的墜機鏡頭，隨時可以接手） */
  private animPos = new THREE.Vector3();
  private animQuat = new THREE.Quaternion();
  private animFov = 42;
  private scratch = new THREE.PerspectiveCamera(42, 1, 1, 1e6);
  private onKey = (e: KeyboardEvent) => this.key(e);
  constructor(private host: DirectorHost) {}

  open() {
    if (!this.host.restart()) return false;
    this.active = true; this.paused = true; this.mode = 'free'; this.snapToAnim = true; this.pendingSteps = 0;
    this.fcam.step = 2;      // x20（400 km/h）起跳：x1 只有 20 km/h，追不上墜機
    this.build(); window.addEventListener('keydown', this.onKey, true);
    return true;
  }
  close() {
    this.active = false; this.fcam.end();
    window.removeEventListener('keydown', this.onKey, true);
    this.root?.remove(); this.root = null;
    this.host.closed?.();
  }
  /** 從頭重播／跳時間（自由鏡頭會重新放到動畫鏡頭那一格的位置） */
  seek(t: number, keepCam = false) {
    this.host.seek(Math.max(0, t)); this.paused = true; this.pendingSteps = 0;
    if (!keepCam) this.snapToAnim = true;
  }
  /** 這一格世界要前進多少秒（main 的模擬步長） */
  worldDt(real: number) {
    const end = this.host.animEnd(), t = this.host.animTime();
    if (end > 0 && t >= end - 1e-3) { this.paused = true; this.pendingSteps = 0; return 0; }      // 動畫結束：停在最後一格
    if (this.paused) { if (this.pendingSteps > 0) { this.pendingSteps--; return 1 / 60; } return 0; }
    return Math.min(real, 0.05) * this.speed;
  }
  /** 套用鏡頭（取代墜機鏡頭） */
  applyCamera(cam: THREE.PerspectiveCamera, real: number, aspect: number) {
    const fr = this.host.frame(); if (!fr) return;
    // 原本的墜機鏡頭每格都跑（世界暫停時它也不動），記下它的位置
    const sc = this.scratch; sc.aspect = aspect; this.host.animCam(sc);
    this.animPos.copy(sc.position); this.animQuat.copy(sc.quaternion); this.animFov = sc.fov || 42;
    if (this.snapToAnim) {
      this.snapToAnim = false;
      this.fcam.begin(sc); this.fov = this.animFov;
    }
    if (this.mode === 'anim') {
      cam.position.copy(this.animPos); cam.quaternion.copy(this.animQuat); cam.up.set(0, 1, 0);
      cam.fov = this.animFov; cam.aspect = aspect; cam.near = 1; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
      // 自由鏡頭跟著動畫鏡頭（切回自由鏡頭時從這裡接手）
      this.fcam.begin(sc); this.fov = this.animFov;
    } else if (this.mode === 'preview' && this.keys.length) {
      const s = buildSmooth(keyStates(this.keys))(this.host.animTime(), _q);      // 第 44.98 版：和正式動畫同一套平順曲線
      if (s) {
        fromRel(fr, s.f, s.r, s.u, _q, cam.position, cam.quaternion);
        cam.fov = s.fov; cam.aspect = aspect; cam.near = 1; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
        this.fcam.pos.copy(cam.position); _v.set(0, 0, -1).applyQuaternion(cam.quaternion);
        this.fcam.yaw = Math.atan2(-_v.x, -_v.z); this.fcam.pitch = Math.asin(Math.max(-1, Math.min(1, _v.y))); this.fov = s.fov;
      }
    } else {
      if (!this.fcam.active) this.fcam.begin(cam);
      const k = this.host.input.keys;
      if (k.has('KeyZ')) this.fov = Math.max(8, this.fov - 30 * real);
      if (k.has('KeyX')) this.fov = Math.min(100, this.fov + 30 * real);
      this.fcam.update(real, this.host.input);
      this.fcam.apply(cam, aspect);
      cam.fov = this.fov; cam.updateProjectionMatrix();
    }
    this.lastAspect = aspect;
    this.refresh();
  }
  private lastAspect = 16 / 9;
  /** 自由鏡頭轉向 ANZU */
  private lookAtAnzu() {
    const a = this.host.anzu(); if (!a) return;
    if (this.mode !== 'free') this.mode = 'free';
    _v.copy(a).sub(this.fcam.pos); if (_v.lengthSq() < 1) return; _v.normalize();
    this.fcam.yaw = Math.atan2(-_v.x, -_v.z); this.fcam.pitch = Math.asin(Math.max(-1, Math.min(1, _v.y))); this.fcam.vel.set(0, 0, 0);
  }
  private cycle<T>(list: T[], v: T, d: number) { let i = list.indexOf(v); if (i < 0) i = 0; return list[Math.max(0, Math.min(list.length - 1, i + d))]; }
  private key(e: KeyboardEvent) {
    if (!this.active) return;
    const tg = e.target as HTMLElement; if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'SELECT')) return;
    if (e.repeat && e.code !== 'Period') return;
    const t = this.host.animTime();
    let used = true;
    switch (e.code) {
      case 'Space': case 'KeyP': this.paused = !this.paused; break;
      case 'Period': this.paused = true; this.pendingSteps += this.stepN; break;                           // . 往後 N 格
      case 'Comma': if (t > 0) this.seek(t - this.stepN / 60, true); break;                                  // , 往回 N 格（從頭快轉，會頓一下）
      case 'BracketRight': this.stepN = this.cycle(STEP_NS, this.stepN, 1); break;
      case 'BracketLeft': this.stepN = this.cycle(STEP_NS, this.stepN, -1); break;
      case 'Equal': this.speed = this.cycle(SPEEDS, this.speed, 1); break;
      case 'Minus': this.speed = this.cycle(SPEEDS, this.speed, -1); break;
      case 'Home': case 'KeyB': this.seek(0); break;
      case 'KeyC': this.mode = 'anim'; break;
      case 'KeyM': this.mode = this.mode === 'free' ? 'preview' : 'free'; if (this.mode === 'free') this.fcam.vel.set(0, 0, 0); break;
      case 'KeyG': this.mode = 'free'; this.snapToAnim = true; break;
      case 'KeyL': this.lookAtAnzu(); break;
      case 'KeyK': this.saveKey(); break;
      default: used = false;
    }
    if (used) { e.preventDefault(); e.stopPropagation(); this.syncPanel(); }
  }
  /** 畫面上的資訊（畫在 HUD 畫布上） */
  drawHud(c: CanvasRenderingContext2D, w: number, h: number, cam: THREE.PerspectiveCamera) {
    c.clearRect(0, 0, w, h);
    const k = h / 1080, FT = 3.28084, a = this.host.anzu(), fr = this.host.frame();
    const t = this.host.animTime(), end = this.host.animEnd();
    c.save();
    c.textAlign = 'left'; c.textBaseline = 'top';
    const line = (txt: string, y: number, size = 19, col = 'rgba(210,255,225,0.92)') => { c.font = `600 ${Math.round(size * k)}px "Share Tech Mono","Noto Sans TC",monospace`; c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillText(txt, 40 * k + 1.5, y * k + 1.5); c.fillStyle = col; c.fillText(txt, 40 * k, y * k); };
    line('CAMERA DIRECTOR  鏡頭導演・ANZU 墜機動畫', 30, 24, 'rgba(134,255,180,0.98)');
    line(`動畫時間 ${t < 0 ? '—' : t.toFixed(2)} s${end > 0 ? ` ／ ${end.toFixed(2)} s` : ''}　${this.paused ? '■ 暫停' : '▶ 播放'}　世界速度 ×${this.speed}　步進 ${this.stepN} 格（${(this.stepN / 60).toFixed(2)} s）`, 64, 20, this.paused ? 'rgba(255,225,140,0.98)' : 'rgba(210,255,225,0.95)');
    const spd = SPEED_STEPS[this.fcam.step], v = this.fcam.vel.length() * 3.6;
    line(`模式 ${MODE_NAME[this.mode]}　空拍機速度段 x${spd}（${Math.round(BASE_SPEED * spd * 3.6)} km/h，Shift ×4）　目前 ${Math.round(v)} km/h　焦段 ${cam.fov.toFixed(1)}°`, 94);
    line(`鏡頭高度 ${Math.round(cam.position.y * FT)} ft`, 122);
    if (a) {
      const d = cam.position.distanceTo(a);
      let rel = '';
      if (fr) {
        const hx = fr.h.x, hz = fr.h.z, hl = Math.hypot(hx, hz) || 1, ux = hx / hl, uz = hz / hl;
        const dx = cam.position.x - a.x, dz = cam.position.z - a.z;
        const f = dx * ux + dz * uz, r = dx * -uz + dz * ux, u = cam.position.y - a.y;
        rel = `　鏡頭在 ANZU 的 ${f >= 0 ? '前方' : '後方'} ${Math.round(Math.abs(f) * FT)} ft、${r >= 0 ? '右方' : '左方'} ${Math.round(Math.abs(r) * FT)} ft、${u >= 0 ? '上方' : '下方'} ${Math.round(Math.abs(u) * FT)} ft`;
      }
      line(`ANZU 高度 ${Math.round(a.y * FT)} ft　距離 ${d >= 1000 ? (d / 1000).toFixed(2) + ' km' : Math.round(d) + ' m'}（${Math.round(d * FT)} ft）${rel}`, 150);
      // ANZU 標記：在畫面內畫框，不在畫面內就在邊緣畫箭頭
      _v.copy(a).project(cam);
      const behind = _v.z > 1;
      let sx = (_v.x * 0.5 + 0.5) * w, sy = (-_v.y * 0.5 + 0.5) * h;
      if (behind) { sx = w - sx; sy = h - sy; }
      const m = 46 * k, on = !behind && sx > m && sx < w - m && sy > m && sy < h - m;
      c.strokeStyle = 'rgba(255,120,90,0.95)'; c.fillStyle = 'rgba(255,140,110,0.98)'; c.lineWidth = Math.max(1.5, 2.5 * k);
      c.font = `600 ${Math.round(17 * k)}px "Share Tech Mono","Noto Sans TC",monospace`;
      if (on) {
        const r = 18 * k; c.beginPath(); c.moveTo(sx, sy - r); c.lineTo(sx + r, sy); c.lineTo(sx, sy + r); c.lineTo(sx - r, sy); c.closePath(); c.stroke();
        c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(`ANZU ${d >= 1000 ? (d / 1000).toFixed(1) + 'km' : Math.round(d) + 'm'}`, sx + r + 6 * k, sy);
      } else {
        const cx = w / 2, cy = h / 2; let dx = sx - cx, dy = sy - cy; if (Math.abs(dx) + Math.abs(dy) < 1) dy = 1;
        const sc = Math.min((cx - m) / Math.max(1e-3, Math.abs(dx)), (cy - m) / Math.max(1e-3, Math.abs(dy)));
        const px = cx + dx * sc, py = cy + dy * sc, ang = Math.atan2(dy, dx), L = 26 * k;
        c.save(); c.translate(px, py); c.rotate(ang); c.beginPath(); c.moveTo(L, 0); c.lineTo(-L * 0.6, L * 0.6); c.lineTo(-L * 0.3, 0); c.lineTo(-L * 0.6, -L * 0.6); c.closePath(); c.fill(); c.restore();
        c.textAlign = px > cx ? 'right' : 'left'; c.textBaseline = py > cy ? 'bottom' : 'top';
        c.fillText(`ANZU ${d >= 1000 ? (d / 1000).toFixed(1) + 'km' : Math.round(d) + 'm'}`, px + (px > cx ? -L : L), py + (py > cy ? -L : L));
      }
    }
    // 準星
    c.strokeStyle = 'rgba(134,255,180,0.6)'; c.lineWidth = Math.max(1, 1.5 * k);
    { const cx = w / 2, cy = h / 2, r = 10 * k; c.beginPath(); c.moveTo(cx - r * 2, cy); c.lineTo(cx - r * 0.5, cy); c.moveTo(cx + r * 0.5, cy); c.lineTo(cx + r * 2, cy); c.moveTo(cx, cy - r * 2); c.lineTo(cx, cy - r * 0.5); c.moveTo(cx, cy + r * 0.5); c.lineTo(cx, cy + r * 2); c.stroke(); }
    // 操作說明（下方，兩行）
    c.textAlign = 'left'; c.textBaseline = 'bottom';
    c.font = `600 ${Math.round(18 * k)}px "Share Tech Mono","Noto Sans TC",monospace`;
    const help1 = '空白鍵 播放／暫停　. 往後 N 格　, 往回 N 格　[ ] 改步進格數　- = 世界速度　B 從頭　K 存關鍵點　M 自由／預覽　C 看動畫鏡頭　G 從動畫鏡頭接手　L 轉向 ANZU';
    const help2 = (document.pointerLockElement ? '滑鼠 轉視角　Esc 放開滑鼠' : '點一下畫面 鎖定滑鼠轉視角') + '　W／S 前後　A／D 平移　E／Q 升降　← → ↑ ↓ 轉向　V 換空拍機速度段　Shift 加速　Z／X 焦段';
    for (const [txt, y] of [[help1, h - 58 * k], [help2, h - 28 * k]] as [string, number][]) { c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillText(txt, 40 * k + 1.5, y + 1.5); c.fillStyle = 'rgba(200,255,220,0.9)'; c.fillText(txt, 40 * k, y); }
    c.restore();
  }
  saveKey() {
    const fr = this.host.frame(); if (!fr) return;
    const cam = this.host.camera(), t = this.host.animTime();
    const k = toRel(fr, cam.position, cam.quaternion, cam.fov, t);
    const i = this.keys.findIndex((x) => Math.abs(x.t - k.t) < 0.02);
    if (i >= 0) { k.ease = this.keys[i].ease; this.keys[i] = k; }
    else { if (this.keys.length >= MAX_KEYS) { this.flash('已經 50 個關鍵點了'); return; } this.keys.push(k); this.keys.sort((a, b) => a.t - b.t); }
    this.flash(`已存關鍵點 t=${k.t.toFixed(2)} s`); this.renderList();
  }
  private gotoKey(i: number) {
    const k = this.keys[i]; if (!k) return;
    this.seek(k.t, true);
    const fr = this.host.frame();
    if (fr) { fromRel(fr, k.f, k.r, k.u, _q.set(...k.q).normalize(), this.fcam.pos, _q2); _v.set(0, 0, -1).applyQuaternion(_q2); this.fcam.yaw = Math.atan2(-_v.x, -_v.z); this.fcam.pitch = Math.asin(Math.max(-1, Math.min(1, _v.y))); this.fcam.vel.set(0, 0, 0); this.fov = k.fov; }
    this.mode = 'free'; this.renderList();
  }
  private exportJson() {
    const out = { tool: 'Azure Requiem 鏡頭導演', anim: 'anzuCrash', version: 1, at: new Date().toISOString(),
      frame: '原點 = 落海點（海面）；f = 沿航向的前方 (m)、r = 右方 (m)、u = 高度 (m)；q = 相對座標系的朝向（x 右、y 上、-z 前）', keys: this.keys };
    const blob = new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }), url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = 'Azure-Requiem-CrashCamera-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  private importJson() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = () => { const f = inp.files && inp.files[0]; if (!f) return; f.text().then((tx) => { try { const o = JSON.parse(tx); const ks = (o.keys || []) as CamKey[]; this.keys = ks.filter((k) => isFinite(k.t) && Array.isArray(k.q)).slice(0, MAX_KEYS).sort((a, b) => a.t - b.t); this.renderList(); this.flash(`已匯入 ${this.keys.length} 個關鍵點`); } catch { this.flash('檔案格式不對'); } }); };
    inp.click();
  }

  // ------------------------------------------------------------------ 面板
  private build() {
    this.root?.remove();
    const r = this.root = document.createElement('div');
    r.style.cssText = 'position:fixed;right:12px;top:12px;width:330px;max-height:calc(100vh - 24px);overflow:auto;z-index:60;background:rgba(6,14,22,0.88);border:1px solid #2a4560;color:#cfe8ff;font:13px/1.4 system-ui,sans-serif;padding:10px 12px;border-radius:6px';
    const row = (...c: HTMLElement[]) => { const d = document.createElement('div'); d.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:5px 0'; d.append(...c); r.append(d); return d; };
    const btn = (t: string, fn: () => void) => { const b = document.createElement('button'); b.textContent = t; b.style.cssText = 'background:#0c1824;border:1px solid #2a4560;color:#bfe8ff;padding:3px 8px;border-radius:4px;cursor:pointer;font:inherit'; b.onclick = (e) => { e.stopPropagation(); b.blur(); fn(); this.syncPanel(); }; return b; };
    const lab = (t: string) => { const s = document.createElement('span'); s.textContent = t; return s; };
    const h = document.createElement('div'); h.style.cssText = 'font-weight:700;letter-spacing:0.08em;margin-bottom:4px'; h.textContent = '鏡頭導演・ANZU 墜機動畫'; r.append(h);
    this.els.time = lab(''); this.els.time.style.cssText = 'font:600 15px ui-monospace,monospace;color:#fff'; row(this.els.time);
    this.els.play = btn('', () => { this.paused = !this.paused; });
    const stepSel = document.createElement('select'); for (const v of STEP_NS) { const o = document.createElement('option'); o.value = String(v); o.textContent = `${v} 格`; stepSel.append(o); }
    stepSel.style.cssText = 'background:#0c1824;color:#fff;border:1px solid #2a4560'; stepSel.onchange = () => { this.stepN = +stepSel.value; stepSel.blur(); }; this.els.stepSel = stepSel;
    row(this.els.play, btn('◀ 往回（,）', () => { const t = this.host.animTime(); if (t > 0) this.seek(t - this.stepN / 60, true); }), btn('往後 ▶（.）', () => { this.paused = true; this.pendingSteps += this.stepN; }), stepSel, lab('［ ］'));
    const sp = document.createElement('select'); for (const v of SPEEDS) { const o = document.createElement('option'); o.value = String(v); o.textContent = `×${v}`; sp.append(o); }
    sp.style.cssText = 'background:#0c1824;color:#fff;border:1px solid #2a4560'; sp.onchange = () => { this.speed = +sp.value; sp.blur(); }; this.els.speedSel = sp;
    const seekIn = document.createElement('input'); seekIn.type = 'number'; seekIn.step = '0.1'; seekIn.value = '0'; seekIn.style.cssText = 'width:64px;background:#0c1824;color:#fff;border:1px solid #2a4560';
    row(lab('世界速度（- =）'), sp, btn('從頭（B）', () => this.seek(0)), btn('跳到', () => this.seek(+seekIn.value || 0)), seekIn, lab('秒'));
    const mb = (m: DirMode, t: string) => { const b = btn(t, () => { this.mode = m; if (m === 'free') this.fcam.vel.set(0, 0, 0); }); this.els['m_' + m] = b; return b; };
    row(mb('anim', '動畫鏡頭（C）'), mb('free', '自由鏡頭（M）'), mb('preview', '預覽（M）'));
    row(btn('從動畫鏡頭接手（G）', () => { this.mode = 'free'; this.snapToAnim = true; }), btn('轉向 ANZU（L）', () => this.lookAtAnzu()));
    const fovIn = document.createElement('input'); fovIn.type = 'range'; fovIn.min = '8'; fovIn.max = '100'; fovIn.step = '0.5'; fovIn.style.cssText = 'width:150px'; fovIn.oninput = () => { this.fov = +fovIn.value; }; this.els.fovIn = fovIn;
    this.els.fov = lab('');
    row(lab('焦段（Z／X）'), fovIn, this.els.fov);
    row(btn('存關鍵點（K）', () => this.saveKey()), btn('匯出 JSON', () => this.exportJson()), btn('匯入', () => this.importJson()), btn('全部清除', () => { if (confirm('清除全部關鍵點？')) { this.keys = []; this.renderList(); } }));
    this.els.msg = lab(''); this.els.msg.style.color = '#7dffb0'; row(this.els.msg);
    const help = document.createElement('div'); help.style.cssText = 'color:#7f9ab0;font-size:12px;margin:4px 0 6px';
    help.innerHTML = '所有操作都有鍵盤快捷鍵（畫面下方列出）；按鈕只是備用';
    r.append(help);
    this.els.list = document.createElement('div'); r.append(this.els.list);
    row(btn('關閉鏡頭導演', () => this.close()));
    document.body.append(r);
    this.renderList(); this.syncPanel();
  }
  private renderList() {
    const L = this.els.list; if (!L) return; L.innerHTML = '';
    const head = document.createElement('div'); head.style.cssText = 'color:#9fd0ff;margin:4px 0'; head.textContent = `關鍵點 ${this.keys.length}／${MAX_KEYS}`; L.append(head);
    this.keys.forEach((k, i) => {
      const d = document.createElement('div'); d.style.cssText = 'display:flex;gap:4px;align-items:center;padding:2px 0;border-top:1px solid rgba(95,188,255,0.12);font:12px ui-monospace,monospace';
      const s = document.createElement('span'); s.style.cssText = 'flex:1'; s.textContent = `#${i + 1} ${k.t.toFixed(2)}s  前${k.f.toFixed(0)} 右${k.r.toFixed(0)} 高${(k.u / 0.3048).toFixed(0)}ft  ${k.fov.toFixed(0)}°`;
      const b = (t: string, fn: () => void, title = '') => { const x = document.createElement('button'); x.textContent = t; x.title = title; x.style.cssText = 'background:#0c1824;border:1px solid #2a4560;color:#bfe8ff;padding:1px 5px;border-radius:3px;cursor:pointer;font:inherit'; x.onclick = (e) => { e.stopPropagation(); x.blur(); fn(); this.renderList(); }; return x; };
      d.append(s,
        b(k.ease === 'stop' ? '停' : '過', () => { k.ease = k.ease === 'stop' ? 'pass' : 'stop'; }, '停 = 在這裡減速停住；過 = 等速通過'),
        b('跳到', () => this.gotoKey(i), '世界跳到這個時間、鏡頭放到這個位置'),
        b('更新', () => { const fr = this.host.frame(); if (!fr) return; const cam = this.host.camera(); const nk = toRel(fr, cam.position, cam.quaternion, cam.fov, k.t, k.ease); this.keys[i] = nk; }, '用現在的鏡頭蓋掉這個點（時間不變）'),
        b('刪', () => { this.keys.splice(i, 1); }));
      L.append(d);
    });
  }
  private msgT = 0;
  private flash(t: string) { if (this.els.msg) { this.els.msg.textContent = t; this.msgT = performance.now(); } }
  private syncPanel() {
    const ss = this.els.stepSel as HTMLSelectElement | undefined; if (ss) ss.value = String(this.stepN);
    const sp = this.els.speedSel as HTMLSelectElement | undefined; if (sp) sp.value = String(this.speed);
    this.refresh();
  }
  private refresh() {
    if (!this.root) return;
    const t = this.host.animTime(), end = this.host.animEnd();
    this.els.time.textContent = `動畫時間 ${t < 0 ? '—' : t.toFixed(2)} s${end > 0 ? ` ／ ${end.toFixed(2)} s` : ''}${this.paused ? '（暫停）' : ''}`;
    this.els.play.textContent = this.paused ? '▶ 播放（P）' : '❚❚ 暫停（P）';
    for (const m of ['anim', 'free', 'preview'] as DirMode[]) { const b = this.els['m_' + m]; if (b) { b.style.background = this.mode === m ? '#1d5a3a' : '#0c1824'; b.style.color = this.mode === m ? '#eafff2' : '#bfe8ff'; } }
    this.els.fov.textContent = `${this.fov.toFixed(1)}°`; (this.els.fovIn as HTMLInputElement).value = String(this.fov);
    if (this.els.msg && this.msgT && performance.now() - this.msgT > 2500) { this.els.msg.textContent = ''; this.msgT = 0; }
  }
}

// ------------------------------------------------------------------ 第 44.98 版：平順曲線
/**
 * 使用者回報：關鍵點之間的銜接很差（每一段各自內插，經過關鍵點時速度、轉向速度會突然變）。
 * 改成「以時間為參數的三次雲形曲線」（cubic spline）：通過每個關鍵點，而且整條的速度、加速度都連續（C2）。
 *   - 位置 f／r／u、朝向的水平角與俯仰角、焦段各自一條；朝向用角度內插（不滾轉）
 *   - 「停」的點：在那裡把曲線切開，兩邊在這一點的速度都定成 0
 *   - 起點可以給初速（墜機鏡頭從原本運鏡接手時，接上當時的移動與轉頭速度，不會頓一下）；終點沒有指定時自然結束（不另外加速減速）
 */
export interface SmoothState { t: number; f: number; r: number; u: number; yaw: number; pitch: number; fov: number }
const CH = ['f', 'r', 'u', 'yaw', 'pitch', 'fov'] as const;
type Ch = typeof CH[number];
/** 三次雲形曲線：d0／dn 為 null = 自然端點（二階導數 0），數字 = 指定斜率 */
function spline(x: number[], y: number[], d0: number | null, dn: number | null) {
  const n = x.length - 1;
  if (n < 1) return (_t: number) => y[0];
  const h: number[] = []; for (let i = 0; i < n; i++) h.push(Math.max(1e-4, x[i + 1] - x[i]));
  const a = new Array(n + 1).fill(0), b = new Array(n + 1).fill(0), c = new Array(n + 1).fill(0), d = new Array(n + 1).fill(0);
  if (d0 === null) { b[0] = 1; } else { b[0] = 2 * h[0]; c[0] = h[0]; d[0] = 6 * ((y[1] - y[0]) / h[0] - d0); }
  for (let i = 1; i < n; i++) { a[i] = h[i - 1]; b[i] = 2 * (h[i - 1] + h[i]); c[i] = h[i]; d[i] = 6 * ((y[i + 1] - y[i]) / h[i] - (y[i] - y[i - 1]) / h[i - 1]); }
  if (dn === null) { b[n] = 1; } else { a[n] = h[n - 1]; b[n] = 2 * h[n - 1]; d[n] = 6 * (dn - (y[n] - y[n - 1]) / h[n - 1]); }
  for (let i = 1; i <= n; i++) { const m = a[i] / b[i - 1]; b[i] -= m * c[i - 1]; d[i] -= m * d[i - 1]; }
  const M = new Array(n + 1).fill(0); M[n] = d[n] / b[n];
  for (let i = n - 1; i >= 0; i--) M[i] = (d[i] - c[i] * M[i + 1]) / b[i];
  return (t: number) => {
    if (t <= x[0]) return y[0];
    if (t >= x[n]) return y[n];
    let i = 0; while (i < n - 1 && t > x[i + 1]) i++;
    const hi = h[i], A = x[i + 1] - t, B = t - x[i];
    return M[i] * A * A * A / (6 * hi) + M[i + 1] * B * B * B / (6 * hi) + (y[i] / hi - M[i] * hi / 6) * A + (y[i + 1] / hi - M[i + 1] * hi / 6) * B;
  };
}
/** 關鍵點 → 每個點的狀態（朝向換成水平角、俯仰角；水平角接續展開，不會繞遠路） */
export function keyStates(keys: CamKey[]): (SmoothState & { stop: boolean })[] {
  const out: (SmoothState & { stop: boolean })[] = [];
  let prevYaw = 0;
  for (const k of keys) {
    _q.set(...k.q).normalize(); _v.set(0, 0, -1).applyQuaternion(_q);
    let yaw = Math.atan2(-_v.x, -_v.z); const pitch = Math.asin(Math.max(-1, Math.min(1, _v.y)));
    if (out.length) { while (yaw - prevYaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - prevYaw < -Math.PI) yaw += 2 * Math.PI; }
    prevYaw = yaw;
    out.push({ t: k.t, f: k.f, r: k.r, u: k.u, yaw, pitch, fov: k.fov, stop: k.ease === 'stop' });
  }
  return out;
}
/** 建立平順曲線；v0 = 起點的速度（每秒，各通道）；回傳取樣函式（相對座標＋相對朝向） */
export function buildSmooth(pts: (SmoothState & { stop: boolean })[], v0?: Partial<Record<Ch, number>> | null) {
  const pieces: { t0: number; t1: number; fn: Record<Ch, (t: number) => number> }[] = [];
  let s = 0;
  for (let e = 1; e < pts.length; e++) {
    if (!(pts[e].stop || e === pts.length - 1)) continue;
    const seg = pts.slice(s, e + 1), xs = seg.map((p) => p.t);
    const fn = {} as Record<Ch, (t: number) => number>;
    for (const ch of CH) {
      const start = pts[s].stop ? 0 : s === 0 && v0 && v0[ch] !== undefined ? v0[ch]! : null;
      fn[ch] = spline(xs, seg.map((p) => p[ch]), start, pts[e].stop ? 0 : null);
    }
    pieces.push({ t0: pts[s].t, t1: pts[e].t, fn }); s = e;
  }
  const first = pts[0], last = pts[pts.length - 1];
  return (t: number, outQ: THREE.Quaternion): { f: number; r: number; u: number; fov: number } => {
    let st: SmoothState;
    if (!pieces.length || t <= first.t) st = first;
    else if (t >= last.t) st = last;
    else { const p = pieces.find((x) => t <= x.t1) || pieces[pieces.length - 1]; st = { t, f: p.fn.f(t), r: p.fn.r(t), u: p.fn.u(t), yaw: p.fn.yaw(t), pitch: p.fn.pitch(t), fov: p.fn.fov(t) }; }
    _e2.set(Math.max(-1.55, Math.min(1.55, st.pitch)), st.yaw, 0, 'YXZ'); outQ.setFromEuler(_e2);
    return { f: st.f, r: st.r, u: Math.max(3, st.u), fov: st.fov };
  };
}
const _e2 = new THREE.Euler(0, 0, 0, 'YXZ');
