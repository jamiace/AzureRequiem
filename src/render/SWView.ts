import * as THREE from 'three';
import type { SWDrawList, SWTex, SWFlip } from '../game/SpecialWeapons';
import plasmaSeq from '../../assets/sw/plasma_seq.webp';
import fireSeq from '../../assets/sw/fire_seq.webp';
import { registerSeaLight } from './SeaLights';
import { regFx } from './fxOrder';
import glowPng from '../../assets/sw/glow.png';
import plasmaPng from '../../assets/sw/plasma_core.png';
import ringPng from '../../assets/sw/shock_ring.png';
import smokePng from '../../assets/sw/smoke.png';
import sparkPng from '../../assets/sw/spark.png';
import vortexPng from '../../assets/sw/vortex.png';
import hexPng from '../../assets/sw/hex_shield.png';
import beamPng from '../../assets/sw/beam_profile.png';

/**
 * 第 44.19 版：26 款原創特殊兵裝的畫面（交接包的原創貼圖：白色、透明，可染色）。
 *   每一幀向 SpecialWeapons.draw() 要「這一幀要畫的東西」，用預先建好的物件池畫出來（不在每幀建立新的幾何、材質、畫布）。
 *   全部是加色混合、不寫深度：體積雲模式下由 VolumetricSky.adopt() 自動移到「雲之後才畫」的特效層，依實際距離判斷被雲遮多少。
 *   上限：光暈 220、光束 48、線段 48、點光源 2（超過的不畫；判定與傷害不受影響）。
 */
const MAX_SPR = 220, MAX_BEAM = 48, MAX_LINE = 48, LINE_PTS = 64, MAX_FLIP = 160, MAX_RIB = 96;
const URLS: Record<SWTex, string> = { glow: glowPng, plasma: plasmaPng, ring: ringPng, smoke: smokePng, spark: sparkPng, vortex: vortexPng, hex: hexPng, beam: beamPng };

export class SWView implements SWDrawList {
  root = new THREE.Group();
  private tex = {} as Record<SWTex, THREE.Texture>;
  private spr: THREE.Sprite[] = []; private nSpr = 0;
  private beams: { outer: THREE.Mesh; inner: THREE.Mesh }[] = []; private nBeam = 0;
  private lines: THREE.Line[] = []; private nLine = 0;
  private lightsL: THREE.PointLight[] = []; private nLight = 0;
  private flips: THREE.Mesh[] = []; private nFlip = 0;
  private ribs: THREE.Mesh[] = []; private nRib = 0;
  /** 第 44.27 版：這一幀要交給後製的畫面折射與熱擾動（main.ts 讀） */
  waves: { p: THREE.Vector3; t: number; size: number; R: number; k: number; nonExplosion: boolean }[] = [];
  heats: { a: THREE.Vector3; b: THREE.Vector3; w: number; k: number }[] = [];
  private wavePool: { p: THREE.Vector3; t: number; size: number; R: number; k: number; nonExplosion: boolean }[] = [];
  private heatPool: { a: THREE.Vector3; b: THREE.Vector3; w: number; k: number }[] = [];
  private flipTex: { fire: THREE.Texture; plasma: THREE.Texture };
  private _m = new THREE.Vector3(); private _u = new THREE.Vector3(0, 1, 0); private _qq = new THREE.Quaternion();

  constructor(scene: THREE.Scene) {
    this.root.name = 'specialWeaponsFx';
    const ld = new THREE.TextureLoader();
    for (const k of Object.keys(URLS) as SWTex[]) { const t = ld.load(URLS[k]); t.colorSpace = THREE.SRGBColorSpace; this.tex[k] = t; }
    for (let i = 0; i < MAX_SPR; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
      s.visible = false; s.frustumCulled = false; s.renderOrder = 8.5; this.spr.push(s); this.root.add(s);
    }
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true); cyl.translate(0, 0.5, 0);
    for (let i = 0; i < MAX_BEAM; i++) {
      const mk = (c: number) => { const m = new THREE.Mesh(cyl, new THREE.MeshBasicMaterial({ color: c, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, fog: false })); m.visible = false; m.frustumCulled = false; m.renderOrder = 8.4; this.root.add(m); return m; };
      this.beams.push({ outer: mk(0x5aa8ff), inner: mk(0xffffff) });
    }
    for (let i = 0; i < MAX_LINE; i++) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(LINE_PTS * 3), 3).setUsage(THREE.DynamicDrawUsage)); g.setDrawRange(0, 0);
      const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
      l.visible = false; l.frustumCulled = false; l.renderOrder = 8.45; this.lines.push(l); this.root.add(l);
    }
    for (let i = 0; i < 2; i++) { const l = new THREE.PointLight(0x368cff, 0, 0, 2); l.layers.enableAll(); this.lightsL.push(l); this.root.add(l); registerSeaLight(l); }
    // 第 44.27 版：序列影格與光柱（自訂著色器）。貼圖是顯示用的顏色值，不做色彩空間轉換（體積雲模式由 adopt() 補線性輸出）
    const seq = (u: string) => { const t = ld.load(u); t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; return t; };
    this.flipTex = { fire: seq(fireSeq), plasma: seq(plasmaSeq) };
    const quad = new THREE.PlaneGeometry(1, 1);
    const flipMat = new THREE.ShaderMaterial({
      uniforms: { tSeq: { value: null }, uFrame: { value: 0 }, uAlpha: { value: 1 }, uAdd: { value: 1 }, uMode: { value: 0 }, uColor: { value: new THREE.Color(1, 1, 1) }, uHot: { value: 1 }, uSize: { value: 1 }, uRot: { value: 0 }, uTime: { value: 0 }, uPremulTex: { value: 0 } },
      vertexShader: FLIP_VS, fragmentShader: FLIP_FS,
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      toneMapped: false, fog: false,
    });
    flipMat.userData.premul = true; flipMat.userData.fxPos = 'modelMatrix[3].xyz'; flipMat.userData.fxDepth = true;
    for (let i = 0; i < MAX_FLIP; i++) {
      const m = new THREE.Mesh(quad, flipMat.clone()); (m.material as any).userData = { ...flipMat.userData };
      m.visible = false; m.frustumCulled = false; this.flips.push(m); this.root.add(m); regFx(m, 8.5);
    }
    const strip = new THREE.PlaneGeometry(1, 1, 1, 48);
    const ribMat = new THREE.ShaderMaterial({
      uniforms: { uA: { value: new THREE.Vector3() }, uB: { value: new THREE.Vector3() }, uW: { value: 1 }, uColor: { value: new THREE.Color() }, uCore: { value: new THREE.Color() }, uAlpha: { value: 1 }, uTime: { value: 0 }, uFlow: { value: 1 }, uEnds: { value: 1 } },
      vertexShader: RIB_VS, fragmentShader: RIB_FS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false, fog: false,
    });
    ribMat.userData.fxPos = 'vWp'; ribMat.userData.fxDepth = true;
    for (let i = 0; i < MAX_RIB; i++) {
      const m = new THREE.Mesh(strip, ribMat.clone()); (m.material as any).userData = { ...ribMat.userData };
      m.visible = false; m.frustumCulled = false; this.ribs.push(m); this.root.add(m); regFx(m, 8.4);
    }
    for (let i = 0; i < 8; i++) { this.wavePool.push({ p: new THREE.Vector3(), t: 0.5, size: 1, R: 1, k: 0, nonExplosion: true }); this.heatPool.push({ a: new THREE.Vector3(), b: new THREE.Vector3(), w: 1, k: 0 }); }
    scene.add(this.root);
  }

  sprite(p: THREE.Vector3, size: number, color: number, alpha: number, tex: SWTex = 'glow', rot = 0) {
    if (this.nSpr >= MAX_SPR || alpha <= 0.003) return;
    const s = this.spr[this.nSpr++], m = s.material;
    if (m.map !== this.tex[tex]) { m.map = this.tex[tex]; m.needsUpdate = true; }
    m.color.setHex(color); m.opacity = Math.min(1, alpha); m.rotation = rot;
    s.position.copy(p); s.scale.set(size, size, 1); s.visible = true;
  }
  beam(a: THREE.Vector3, b: THREE.Vector3, radius: number, color: number, alpha: number, core = 0xffffff) {
    if (this.nBeam >= MAX_BEAM || alpha <= 0.003) return;
    const B = this.beams[this.nBeam++], len = a.distanceTo(b); if (len < 0.01) return;
    this._m.subVectors(b, a).multiplyScalar(1 / len); this._qq.setFromUnitVectors(this._u, this._m);
    for (const [mesh, r, c, op] of [[B.outer, radius, color, alpha * 0.55], [B.inner, radius * 0.33, core, alpha]] as [THREE.Mesh, number, number, number][]) {
      mesh.position.copy(a); mesh.quaternion.copy(this._qq); mesh.scale.set(r, len, r); mesh.visible = true;
      const mt = mesh.material as THREE.MeshBasicMaterial; mt.color.setHex(c); mt.opacity = Math.min(1, op);
    }
  }
  line(pts: THREE.Vector3[], color: number, alpha: number) {
    if (this.nLine >= MAX_LINE || pts.length < 2 || alpha <= 0.003) return;
    const l = this.lines[this.nLine++], at = l.geometry.getAttribute('position') as THREE.BufferAttribute, n = Math.min(LINE_PTS, pts.length);
    for (let i = 0; i < n; i++) at.setXYZ(i, pts[i].x, pts[i].y, pts[i].z);
    at.needsUpdate = true; l.geometry.setDrawRange(0, n);
    const mt = l.material as THREE.LineBasicMaterial; mt.color.setHex(color); mt.opacity = Math.min(1, alpha); l.visible = true;
  }
  light(p: THREE.Vector3, color: number, intensity: number, range: number) {
    if (this.nLight >= this.lightsL.length) return;
    const l = this.lightsL[this.nLight++]; l.position.copy(p); l.color.setHex(color); l.intensity = intensity; l.distance = range;
  }
  private time = 0;
  flip(p: THREE.Vector3, size: number, kind: SWFlip, frame: number, color: number, alpha: number, rot = 0, hot = 1) {
    if (this.nFlip >= MAX_FLIP || alpha <= 0.003 || size <= 0) return;
    const m = this.flips[this.nFlip++], u = (m.material as THREE.ShaderMaterial).uniforms;
    const mode = kind === 'fire' ? 0 : kind === 'plasma' ? 1 : kind === 'disk' ? 2 : kind === 'lens' ? 3 : kind === 'streak' ? 4 : kind === 'orb' ? 6 : 5;
    u.uMode.value = mode; u.tSeq.value = mode === 0 ? this.flipTex.fire : this.flipTex.plasma;
    u.uFrame.value = mode === 0 ? Math.min(62.999, Math.max(0, frame) * 63) : frame * 64;
    u.uAdd.value = mode === 0 || mode === 3 ? 0 : 1; u.uPremulTex.value = mode === 1 ? 1 : 0;
    (u.uColor.value as THREE.Color).setHex(color); u.uAlpha.value = Math.min(1, alpha); u.uHot.value = hot;
    u.uSize.value = size; u.uRot.value = rot; u.uTime.value = this.time;
    m.position.copy(p); m.visible = true;
  }
  ribbon(a: THREE.Vector3, b: THREE.Vector3, halfW: number, color: number, alpha: number, core = 0xffffff, flow = 1, ends = true) {
    if (this.nRib >= MAX_RIB || alpha <= 0.003 || a.distanceToSquared(b) < 0.01) return;
    const m = this.ribs[this.nRib++], u = (m.material as THREE.ShaderMaterial).uniforms;
    (u.uA.value as THREE.Vector3).copy(a); (u.uB.value as THREE.Vector3).copy(b); u.uW.value = halfW;
    (u.uColor.value as THREE.Color).setHex(color); (u.uCore.value as THREE.Color).setHex(core); u.uAlpha.value = Math.min(1, alpha); u.uTime.value = this.time; u.uFlow.value = flow; u.uEnds.value = ends ? 1 : 0;
    m.position.copy(a); m.visible = true;
  }
  wave(p: THREE.Vector3, R: number, k: number) {
    if (this.waves.length >= this.wavePool.length || k <= 0.01) return;
    const w = this.wavePool[this.waves.length]; w.p.copy(p); w.R = R; w.k = Math.min(1, k); this.waves.push(w);
  }
  heat(a: THREE.Vector3, b: THREE.Vector3, halfW: number, power: number) {
    if (this.heats.length >= 3 || power <= 0.02) return;      // 後製的熱擾動一共 8 段，和雷射、尾焰共用：兵裝最多用 3 段
    const h = this.heatPool[this.heats.length]; h.a.copy(a); h.b.copy(b); h.w = halfW; h.k = power; this.heats.push(h);
  }
  /** 每一幀：清掉上一幀的，再請兵裝系統畫這一幀的；另外替所有我方的浮游單元（SERAPH、SIREN）加上藍白色光芒 */
  render(sw: { draw(dl: SWDrawList, t: number): void } | null, time: number, extra?: (dl: SWView) => void) {
    this.nSpr = this.nBeam = this.nLine = this.nLight = this.nFlip = this.nRib = 0; this.time = time; this.waves.length = 0; this.heats.length = 0;
    if (sw) sw.draw(this, time);
    if (extra) extra(this);
    for (let i = this.nFlip; i < MAX_FLIP; i++) { const m = this.flips[i]; if (!m.visible) break; m.visible = false; }
    for (let i = this.nRib; i < MAX_RIB; i++) { const m = this.ribs[i]; if (!m.visible) break; m.visible = false; }
    for (let i = this.nSpr; i < MAX_SPR; i++) { const s = this.spr[i]; if (!s.visible) break; s.visible = false; }
    for (let i = this.nBeam; i < MAX_BEAM; i++) { const b = this.beams[i]; if (!b.outer.visible) break; b.outer.visible = b.inner.visible = false; }
    for (let i = this.nLine; i < MAX_LINE; i++) { const l = this.lines[i]; if (!l.visible) break; l.visible = false; }
    for (let i = this.nLight; i < this.lightsL.length; i++) this.lightsL[i].intensity = 0;
  }
}

/** 第 44.27 版：面向鏡頭的四邊形（序列影格、程式產生的光環與暗核）。位置 = 物件的世界位置，大小與旋轉在檢視空間裡套用 */
const FLIP_VS = `uniform float uSize, uRot; varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 mv = viewMatrix * vec4(modelMatrix[3].xyz, 1.0);
  float c = cos(uRot), s = sin(uRot);
  mv.xy += vec2(position.x * c - position.y * s, position.x * s + position.y * c) * uSize;
  gl_Position = projectionMatrix * mv;
}`;
const FLIP_FS = `uniform sampler2D tSeq; uniform float uFrame, uAlpha, uAdd, uMode, uHot, uTime, uPremulTex; uniform vec3 uColor; varying vec2 vUv;
vec4 cell(float i) {
  i = mod(i, 64.0);
  vec2 c = vec2(mod(i, 8.0), floor(i / 8.0));
  vec2 uv = vec2((c.x + clamp(vUv.x, 0.004, 0.996)) / 8.0, 1.0 - (c.y + 1.0 - clamp(vUv.y, 0.004, 0.996)) / 8.0);
  return texture2D(tSeq, uv);
}
float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
// 亮度曲線：越亮越偏白，不會一下子整片 255（模擬 HDR 輝光＋色調映射的白熱）
vec3 hotCurve(vec3 c, float hot) { vec3 x = c * hot; float l = max(max(x.r, x.g), x.b); return 1.0 - exp(-x - vec3(max(0.0, l - 0.8) * 0.6)); }
void main() {
  vec2 q = vUv * 2.0 - 1.0; float r = length(q);
  vec4 o = vec4(0.0);
  if (uMode < 0.5) {            // 火球：直接透明度，預乘後輸出（煙會擋住後面的東西，火是亮的）
    float f = floor(uFrame), fr = uFrame - f;
    vec4 a = mix(cell(f), cell(f + 1.0), fr);
    if (uHot < 0.01) { float lum = dot(a.rgb, vec3(0.333)); a.rgb = uColor * (0.5 + 1.7 * lum); }      // hot = 0：只取煙的形狀，依亮度重新上色（暴風雲）
    else a.rgb = pow(max(a.rgb, vec3(0.0)), vec3(1.35)) * 1.45 * uColor;      // Blender（AgX）算出來的顏色偏淡：拉回對比與飽和度
    float glow = max(max(a.r, a.g), a.b);
    if (uHot >= 0.01) a.rgb = mix(a.rgb, hotCurve(a.rgb, uHot), smoothstep(0.35, 1.0, glow));
    o = vec4(a.rgb * a.a, a.a);
  } else if (uMode < 1.5) {     // 電漿（加色；循環播放，兩格之間交叉淡化）
    float f = floor(uFrame), fr = uFrame - f;
    vec3 a = mix(cell(f).rgb, cell(f + 1.0).rgb, fr) * uColor * (1.0 - smoothstep(0.45, 0.98, r));      // 第 44.30 版：圓形淡出（圖格本身鋪滿到邊，會看到方形的邊）
    o = vec4(hotCurve(a, uHot), clamp(max(max(a.r, a.g), a.b) * 0.6, 0.0, 0.8));      // 稍微壓暗背後（白天的亮天空上，藍色才看得出來，不會整片加成白色）
  } else if (uMode < 2.5) {     // 吸積盤：螺旋狀的亮帶往中心捲
    float an = atan(q.y, q.x);
    float sp = an * 2.0 + log(max(r, 0.02)) * 5.5 + uTime * 2.6;
    float arms = pow(0.5 + 0.5 * sin(sp), 3.0);
    float n = vn(vec2(an * 6.0 + uTime * 1.3, r * 18.0 - uTime * 4.0)) * vn(vec2(an * 13.0 - uTime, r * 31.0 - uTime * 7.0));
    float ring = smoothstep(0.16, 0.3, r) * (1.0 - smoothstep(0.55, 1.0, r));
    float I = ring * (0.08 + 1.5 * arms) * (0.35 + 1.7 * n) + exp(-pow((r - 0.24) / 0.035, 2.0)) * 1.6;
    o = vec4(hotCurve(uColor * I, uHot), clamp(I * 0.5, 0.0, 0.7));      // 壓暗一點背後，亮天空上也看得到旋渦
  } else if (uMode < 3.5) {     // 暗核：中心幾乎全黑（一般混合），邊緣有一圈很細的亮環（被扭曲的光）
    float a = 1.0 - smoothstep(0.42, 0.62, r);
    float rim = exp(-pow((r - 0.58) / 0.045, 2.0)) + 0.35 * exp(-pow((r - 0.66) / 0.08, 2.0));
    o = vec4(hotCurve(uColor * rim * 1.6, 1.6), a * 0.97);
  } else if (uMode < 4.5) {     // 鏡頭光條：橫向細長
    float I = exp(-q.y * q.y * 900.0) * exp(-q.x * q.x * 2.6) + exp(-q.y * q.y * 90.0) * exp(-q.x * q.x * 9.0) * 0.35;
    o = vec4(hotCurve(uColor * I, uHot), 0.0);
  } else if (uMode > 5.5) {     // 光球（第 44.28 版）：實心的亮核＋柔邊，帶一點透明度（白天的亮天空上也看得到，不會加成一片白）
    float I = exp(-r * r * 9.0) * 0.9 + exp(-r * r * 45.0) * 0.8;
    o = vec4(hotCurve(uColor * I, uHot), clamp(I * 0.75, 0.0, 0.92));
  } else {                      // 柔和的大光暈
    float I = (exp(-r * r * 5.0) * 0.8 + exp(-r * r * 22.0) * 0.6) * 0.65;      // 第 44.29 版：白天的亮天空上加色光暈容易變成一片白霧：整體調低
    o = vec4(hotCurve(uColor * I, uHot), 0.0);
  }
  o *= uAlpha * (1.0 - smoothstep(0.92, 1.0, max(abs(q.x), abs(q.y))));
  if (o.a < 0.002 && max(max(o.r, o.g), o.b) < 0.002) discard;
  gl_FragColor = o;
}`;
/** 第 44.27 版：光柱：沿 A→B、面向鏡頭的帶狀。寬度方向 = 光柱方向 × 往鏡頭的方向 */
const RIB_VS = `uniform vec3 uA, uB; uniform float uW; varying vec3 vWp; varying vec2 vQ; varying float vL;
void main() {
  float t = position.y + 0.5;
  vec3 ax = uB - uA; float len = length(ax); ax /= max(len, 1e-3);
  vec3 P = uA + ax * len * t;
  vec3 side = cross(ax, normalize(cameraPosition - P)); float sl = length(side);
  side = sl > 1e-4 ? side / sl : vec3(0.0, 1.0, 0.0);
  float hw = uW * 3.2;      // 外圈光暈比光柱本身寬
  hw *= clamp(length(cameraPosition - P) / 60.0, 0.25, 1.0);      // 第 44.30 版：貼近鏡頭的那一端收窄（否則外圈光暈在畫面上變成一大片楔形）
  vWp = P + side * position.x * 2.0 * hw;
  vQ = vec2(position.x * 2.0, t); vL = t * len;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWp, 1.0);
}`;
const RIB_FS = `uniform vec3 uColor, uCore; uniform float uAlpha, uTime, uFlow, uW, uEnds; varying vec2 vQ; varying float vL;
float h11(float p) { return fract(sin(p * 127.1) * 43758.5453); }
float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h11(i), h11(i + 1.0), f); }
void main() {
  float d = abs(vQ.x) * 3.2;      // 以光柱半寬為 1
  float s = vL / max(uW, 1.0);
  float flow = n1(s * 0.35 - uTime * 9.0 * uFlow) * 0.6 + n1(s * 1.3 - uTime * 23.0 * uFlow + vQ.x * 3.0) * 0.4;
  float fl = 0.86 + 0.14 * sin(uTime * 61.0) * sin(uTime * 37.0);
  float core = exp(-d * d * 30.0);
  float body = exp(-d * d * 3.0) * (0.45 + 0.8 * flow);
  float halo = exp(-d * d * 0.35) * 0.2;
  float ends = uEnds > 0.5 ? smoothstep(0.0, 0.01, vQ.y) * (1.0 - smoothstep(0.86, 1.0, vQ.y)) : 1.0;      // 連成折線的電弧：各段之間不淡出
  vec3 c = uCore * core * 1.1 + uColor * (body * 0.9 + halo);
  c = 1.0 - exp(-c * 1.4);
  gl_FragColor = vec4(c * uAlpha * ends * fl, 1.0);      // 加色混合（THREE.AdditiveBlending = 來源 × 來源透明度）：透明度要是 1
}`;
