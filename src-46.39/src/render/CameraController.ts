import { COMMON } from '../data/common';
import * as THREE from 'three';
import type { Aircraft } from '../game/Aircraft';
import { vmaxAt } from '../flight/FlightPhysics';
import { DEG, clamp, damp, lerp, rand, smooth } from '../core/math';
import { terrainHeight, terrainMap } from '../world/terrain';
import { tunnelAt, tunnelCeil } from '../world/tunnel';

export type ViewMode = 'chase' | 'nose';   // 座艙視角完成前，R3 只在這兩種已實作視角間切換
export const VIEW_MODES: ViewMode[] = ['chase', 'nose'];

const _rq = new THREE.Quaternion(), _iq = new THREE.Quaternion();
const _lr1 = new THREE.Vector3(), _lr2 = new THREE.Vector3(), _lr3 = new THREE.Vector3();
const _off = new THREE.Vector3(), _q = new THREE.Quaternion(), _look = new THREE.Quaternion(), _e = new THREE.Euler();
const _tf = new THREE.Vector3(), _tu = new THREE.Vector3(), _zero = new THREE.Vector3();
const _m = new THREE.Matrix4(), _dir = new THREE.Vector3(), _pos = new THREE.Vector3(), _tq = new THREE.Quaternion(), _up = new THREE.Vector3();

/** CameraController：機後、機鼻、自由觀察、目標追蹤。攝影機只觀察，不影響飛行。 */
export class CameraController {
  camera = new THREE.PerspectiveCamera(62, 16 / 9, 4, 130000);
  /** 圖層 4 = 半透明特效（見 VolumetricSky）。一般模式下主鏡頭照常看得到 */
  private _fx = this.camera.layers.enable(4);
  mode: ViewMode = 'chase';
  private smoothQ = new THREE.Quaternion();
  private lookYaw = 0; private lookPitch = 0;
  private track = 0;
  private shake = 0;
  private fov = 62;
  private first = true;
  private hg = 0;     // High-G 鏡頭效果強度（平滑）
  private psmCam = 0; // PSM 鏡頭（以速度向量為主）的程度
  private psmUp = new THREE.Vector3(0, 1, 0); private psmUpSet = false;
  private camFwd = new THREE.Vector3(0, 0, -1); private camUp = new THREE.Vector3(0, 1, 0); private first2 = true;
  private abPrev = 0; private abKick = 0;
   // 後燃器點燃／關閉瞬間的鏡頭慣性
  shakeEnabled = true;
  /** 攝影機是否大致朝機鼻方向（HUD 姿態符號只在此時顯示） */
  forwardAligned = true;
  /** 第 42.21 版：右類比轉鏡頭的量（弧度，0 = 沒有轉）；HUD 依此決定中央框是否改跟著機頭 */
  get lookAmount() { return Math.hypot(this.lookYaw, this.lookPitch); }

  reset() { this.first2 = true; this.psmCam = 0; this.first = true; this.lookYaw = this.lookPitch = 0; this.track = 0; this.shake = 0; this.abPrev = 0; this.abKick = 0; }
  cycleMode() { this.mode = VIEW_MODES[(VIEW_MODES.indexOf(this.mode) + 1) % VIEW_MODES.length]; }
  addShake(a: number) { this.shake = Math.min(1.6, this.shake + a); }

  /**
   * 第 44.00 版（使用者指定）：注視鏡頭（追蹤目標）的傾斜，相對地平線最多 ±45°，不會翻轉、不會突然左右顛倒。
   *   超過時卡在那一側的 45°；機體翻到倒飛（超過 90°）也維持原本卡住的那一側，等雙方的動態讓角度回到範圍內，才平順地修回應有的角度。
   *   view = 鏡頭看的方向；up = 想要的上方（會被改成限制後的上方）
   */
  private trackRoll = 0; private trackRollT = -1;
  private limitRoll(view: THREE.Vector3, up: THREE.Vector3, dt: number) {
    const wu = _lr1.set(0, 1, 0).addScaledVector(view, -view.y);
    if (wu.lengthSq() < 1e-4) { up.copy(_lr2.copy(this.lastUp)); up.addScaledVector(view, -up.dot(view)).normalize(); return; }      // 幾乎正上／正下看：沿用上一次的上方
    wu.normalize();
    const side = _lr2.crossVectors(view, wu);      // 畫面右方（地平線基準）
    let a = Math.atan2(up.dot(side), up.dot(wu));      // 想要的傾斜角（右傾為正）
    const L = Math.PI / 4;
    if (Math.abs(a) > Math.PI / 2 && this.trackRollT >= 0) a = Math.sign(this.trackRoll || a) * L;      // 倒飛：維持原本卡住的那一側
    const want = clamp(a, -L, L);
    if (this.trackRollT < 0) this.trackRoll = want;
    else this.trackRoll += (want - this.trackRoll) * Math.min(1, dt * 4);      // 平順地修回
    this.trackRollT = 0;
    up.copy(wu).multiplyScalar(Math.cos(this.trackRoll)).addScaledVector(side, Math.sin(this.trackRoll)).normalize();
    this.lastUp.copy(up);
  }
  private lastUp = new THREE.Vector3(0, 1, 0);
  update(dt: number, ac: Aircraft, lookX: number, lookY: number, trackHeld: boolean, aspect: number, steadyCruise = false, forceTgt: { pos: THREE.Vector3 } | null = null) {      // 第 43.76 版：forceTgt = 除錯「鏡頭追蹤 ANZU／暴君」，等於一直按住追蹤鍵看著它（只動鏡頭）
    const s = ac.state, cam = this.camera;
    if (this.first) { this.smoothQ.copy(s.quat); this.first = false; }
    // 後燃器過渡：點燃時機體先向前竄出、鏡頭被甩開，再慢慢跟上；關閉時相反
    const ab = s.abVis;
    this.abKick = damp(this.abKick, clamp(((ab - this.abPrev) / Math.max(dt, 1e-3)) * 0.1, -0.11, 0.2), 4.5, dt);      // 第 41.18 版：後燃器的竄動減半
    this.abPrev = ab;
    this.hg = damp(this.hg, s.highG || s.psm === 'active' ? 1 : 0, 6, dt);
    // 機後鏡頭的朝向（依 AC7／8 研究文件）：在「機鼻方向」與「速度向量」之間取權重，High-G 與 PSM 時更偏向速度向量，
    // 機鼻超前速度向量（攻角）就會在畫面上看得見；方向與滾轉各自有追隨的時間常數，機動時機體會在畫面裡移動
    if (this.mode === 'chase') {
      const vd = s.speed > 1 ? s.copySteadyVelocity(_dir).normalize() : _dir.copy(s.fwd);
      const psmK = s.psm === 'active' ? 1 : s.psm === 'recover' ? 1 - clamp(s.psmTimer, 0, 1) : 0;
      this.psmCam = damp(this.psmCam, psmK, 5, dt);
      const climbAlign = s.psm === 'none' ? clamp((Math.abs(s.pitchAngle) / DEG - 8) / 22, 0, 1) : 0;
      const w = Math.max(lerp(COMMON.camVelWeight, COMMON.camVelWeightHG, s.hgGain), 0.95 * this.psmCam) * (1 - climbAlign);
      _tf.copy(s.fwd).multiplyScalar(1 - w).addScaledVector(vd, w).normalize();
      // PSM 期間機體會翻過頭頂，鏡頭的上方向改用進入 PSM 前的方向，畫面不會跟著翻轉，看得到機體在眼前翻滾
      if (s.psm === 'active' && !this.psmUpSet) { this.psmUp.copy(this.camUp); this.psmUpSet = true; }
      if (s.psm === 'none') this.psmUpSet = false;
      _tu.copy(s.up).lerp(this.psmUp, this.psmUpSet ? this.psmCam : 0);
      _tu.addScaledVector(_tf, -_tu.dot(_tf));
      if (_tu.lengthSq() < 1e-6) _tu.copy(this.camUp);
      _tu.normalize();
      if (this.first2) { this.camFwd.copy(_tf); this.camUp.copy(_tu); this.first2 = false; }
      this.camFwd.lerp(_tf, 1 - Math.exp(-dt / Math.max(0.01, lerp(COMMON.camDirTau, 0.035, climbAlign)))).normalize();
      this.camUp.lerp(_tu, 1 - Math.exp(-dt / Math.max(0.01, COMMON.camRollTau)));
      this.camUp.addScaledVector(this.camFwd, -this.camUp.dot(this.camFwd)).normalize();
      _m.lookAt(_zero, this.camFwd, this.camUp);
      this.smoothQ.setFromRotationMatrix(_m);
    } else this.smoothQ.slerp(s.quat, 1 - Math.exp(-40 * dt));
    // 右搖桿自由觀察：放開即回正
    // 第 43.72 版（使用者指定）：右搖桿推到底 = 轉到正後方 180°（左右都是）；搖桿實際推到底常只有 0.97～0.98，推到 95% 就算到底
    this.lookYaw = damp(this.lookYaw, -clamp(lookX / 0.95, -1, 1) * 180 * DEG, 9, dt);
    this.lookPitch = damp(this.lookPitch, -lookY * (this.mode === 'chase' ? 75 : 60) * DEG, 9, dt);
    const tgt: { pos: THREE.Vector3 } | null = forceTgt || (ac.target && ac.target.active ? ac.target : null);
    this.track = damp(this.track, (trackHeld || !!forceTgt) && tgt ? 1 : 0, 7, dt);
    if (this.track < 0.001) this.trackRollT = -1;      // 沒在注視：下次開始時重新取角度
    _look.setFromEuler(_e.set(this.lookPitch, this.lookYaw, 0, 'YXZ'));

    const sc = ac.def.scale;
    const spd = clamp(s.speed / vmaxAt(ac.def, ac.pos.y), 0, 1);
    if (this.mode === 'chase') {
      const o = ac.def.cameraOffsets.chase;
      _q.copy(this.smoothQ).multiply(_look);
      const Z = 1 / 2.1;      // 第 41.14 版：依 AC7 的畫面比例，機體約占畫面寬度六成（原本 1/1.5）
      const back = o[2] * Z * (1 + 0.12 * spd + 0.1 * ab + this.abKick + 0.16 * this.hg + 0.3 * this.psmCam) * sc;
      _off.set(o[0], (o[1] * Z * 1.35 + 1.2 * this.hg + 1.5 * this.psmCam) * sc, back).applyQuaternion(_q);      // 鏡頭略高，機體不擋住準星區域
      _pos.copy(s.pos).add(_off);
      // 略微俯視，讓機體位於畫面下方、前方視野開闊
      _q.multiply(_tq.setFromEuler(_e.set(-3.0 * DEG, 0, 0)));      // 第 41.14 版：俯視角 5.5° → 3°，機體落在畫面中下方（AC7 的構圖）
      if (this.track > 0.001 && tgt) {
        // 目標追蹤：攝影機移到「目標→自機」連線的延長線上，同時看見自機與目標
        _dir.subVectors(s.pos, tgt.pos).normalize();
        // 取機體上方向中垂直於視線的分量，把鏡頭抬高，讓自機落在畫面下方、目標在畫面中央
        _up.copy(s.up).addScaledVector(_dir, -s.up.dot(_dir));
        if (_up.lengthSq() < 0.04) _up.copy(s.fwd).addScaledVector(_dir, -s.fwd.dot(_dir));
        _up.normalize();
        this.limitRoll(_lr3.copy(_dir).negate(), _up, dt);      // 第 44.00 版：注視鏡頭相對地平線最多傾斜 ±45°
        const tp = _off.copy(s.pos).addScaledVector(_dir, o[2] * sc * 0.75).addScaledVector(_up, o[2] * sc * 0.22);
        _m.lookAt(tp, tgt.pos, _up);
        _tq.setFromRotationMatrix(_m);
        if (forceTgt) {
          // 第 43.77 版（使用者指定）：除錯注視中，右搖桿照樣能轉鏡頭（以注視的構圖為基準繞著自機轉），放開就回到注視
          _rq.copy(_tq).multiply(_look).multiply(_iq.copy(_tq).invert());
          tp.sub(s.pos).applyQuaternion(_rq).add(s.pos);
          _tq.multiply(_look);
        }
        _pos.lerp(tp, this.track); _q.slerp(_tq, this.track);
      }
    } else {
      const o = ac.def.cameraOffsets.nose;
      _pos.set(o[0], o[1], o[2]).multiplyScalar(sc).applyQuaternion(s.quat).add(s.pos);
      _q.copy(s.quat).multiply(_look);
      if (this.track > 0.001 && tgt) {
        _up.copy(s.up); this.limitRoll(_dir.subVectors(tgt.pos, _pos).normalize(), _up, dt);      // 第 44.00 版：機鼻視角的注視也一樣最多 ±45°
        _m.lookAt(_pos, tgt.pos, _up);
        _tq.setFromRotationMatrix(_m);
        if (forceTgt) _tq.multiply(_look);      // 第 43.77 版：除錯注視中右搖桿照樣能轉
        _q.slerp(_tq, this.track);
      }
    }
    // 鏡頭震動：由後燃器、High-G、受擊等事件驅動
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const flightShake = 0.025 * ab + 0.3 * Math.max(0, this.abKick) + COMMON.hgShake * this.hg + 0.08 * s.buffet + (s.stalled ? 0.1 : 0);
    let amp = this.shake + (steadyCruise ? 0 : flightShake);
    if (!this.shakeEnabled) amp = 0;
    if (dt < 0.001) amp = 0;      // 第 41.18 版：暫停（或凍結）時不抖動
    if (amp > 0) {
      const k = this.mode === 'chase' ? 0.9 : 0.25;
      _pos.x += rand(-1, 1) * amp * k; _pos.y += rand(-1, 1) * amp * k; _pos.z += rand(-1, 1) * amp * k;
      _q.multiply(_tq.setFromEuler(_e.set(rand(-1, 1) * amp * 0.006, rand(-1, 1) * amp * 0.006, rand(-1, 1) * amp * 0.01)));
    }
    let ground = terrainHeight(_pos.x, _pos.z) + 3;
    // 45.28：觀音山隧道。鏡頭在隧道附近、高度在拱頂以下：留在隧道裡（左右離牆 2 m、上下離路面與拱頂 1.5 m），不推到山頂上
    const tc = terrainMap() === 'D03' && ground > 60 ? tunnelAt(_pos.x, _pos.z, true, 40, 3) : null;
    if (tc && tc.open) { if (Math.abs(tc.lat) < tc.hw - 2 && _pos.y < tc.ceil + 4 && _pos.y > tc.deck - 30) ground = tc.deck + 1.5; }      // 46.04：露天段（沒有拱頂）：地面就是路面
    else if (tc && _pos.y < tc.ceil + 4 && _pos.y > tc.deck - 30 && (_pos.y < ground || (s.pos.y < tc.ceil && tunnelAt(s.pos.x, s.pos.z, true, 0, 3)))) {
      const lim = tc.hw - 2, lat = Math.max(-lim, Math.min(lim, tc.lat)), d = tc.lat - lat;
      _pos.x -= -tc.dz * d; _pos.z -= tc.dx * d;
      _pos.y = Math.max(tc.deck + 1.5, Math.min(tunnelCeil(tc, lat) - 1.5, _pos.y));
      ground = tc.deck + 1.5;
    }
    if (_pos.y < ground) _pos.y = ground;
    cam.position.copy(_pos); cam.quaternion.copy(_q);
    // 速度感：速度越高視野越廣
    this.fov = damp(this.fov, 58 + 8 * spd + 4 * ab + 14 * Math.max(0, this.abKick) + 9 * this.hg, 4, dt);
    cam.near = _pos.y - ground > 400 ? 5 : 3;        // 高空時拉遠近平面，遠處海岸線的深度精度較好
    cam.fov = this.fov; cam.aspect = aspect; cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    _dir.set(0, 0, -1).applyQuaternion(_q);
    this.forwardAligned = _dir.dot(s.fwd) > 0.9;
  }
}
