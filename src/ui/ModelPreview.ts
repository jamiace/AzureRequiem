import * as THREE from 'three';
import { AircraftDefinition } from '../data/aircraft';
import { buildAircraftModel, AircraftModel } from '../render/models';
import { modelReady } from '../render/GltfModels';
import { buildSkyEnvironment } from '../render/WorldView';

/**
 * 戰前編成畫面的 3D 機體預覽。
 * 第 44.06 版：改用遊戲主畫面的繪製器（ModelPreview.shared）畫到離屏的繪製目標，再複製到這張 2D 畫布。
 *   原因：出擊時貼圖上傳顯示卡後就釋放原圖（使用者指定），而貼圖只在「主繪製器」上有；預覽原本用自己的繪製器，原圖釋放後就沒辦法再上傳
 */
export class ModelPreview {
  static shared: THREE.WebGLRenderer | null = null;
  canvas = document.createElement('canvas');
  private renderer: THREE.WebGLRenderer | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private rtA: THREE.WebGLRenderTarget | null = null; private rtB: THREE.WebGLRenderTarget | null = null;
  private px: Uint8Array | null = null; private img: ImageData | null = null;
  private quadScene = new THREE.Scene(); private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quadMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uExp: { value: 1.05 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    // ACES Filmic（和 three.js 的 ACESFilmicToneMapping 相同）＋ sRGB 輸出，保留透明度
    fragmentShader: `uniform sampler2D tSrc; uniform float uExp; varying vec2 vUv;
      vec3 RRTAndODTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
      vec3 aces(vec3 c){ const mat3 I = mat3(vec3(0.59719,0.07600,0.02840), vec3(0.35458,0.90834,0.13383), vec3(0.04823,0.01566,0.83777));
        const mat3 O = mat3(vec3(1.60475,-0.10208,-0.00327), vec3(-0.53108,1.10813,-0.07276), vec3(-0.07367,-0.00605,1.07602));
        c *= uExp / 0.6; c = I * c; c = RRTAndODTFit(c); c = O * c; return clamp(c, 0.0, 1.0); }
      vec3 srgb(vec3 c){ return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(0.0031308, c)); }
      void main(){ vec4 s = texture2D(tSrc, vUv); vec3 c = s.a > 0.0 ? s.rgb / s.a : s.rgb; gl_FragColor = vec4(srgb(aces(c)), s.a); }`,
    depthTest: false, depthWrite: false,
  });
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1.6, 1, 500);
  private model: AircraftModel | null = null;
  private pivot = new THREE.Group();
  private id = '';
  private t = 0;
  ok = true;

  constructor() {
    try {
      if (ModelPreview.shared) { this.renderer = ModelPreview.shared; this.ctx = this.canvas.getContext('2d'); this.quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.quadMat)); }
      else {
        this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.outputColorSpace = THREE.SRGBColorSpace; this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05;
      }
      // 預覽用的環境反射：和遊戲晴天相同的天空（選機畫面與飛行中的機體質感一致）
      this.scene.environment = buildSkyEnvironment(this.renderer, 0x2a66c8, 0xb9d6ee, new THREE.Color(0x1d5682).convertSRGBToLinear().multiplyScalar(0.7), new THREE.Vector3(0.4, 0.75, 0.5).normalize(), 0xfff4e0, 1).texture;
    } catch { this.ok = false; }
    this.scene.add(new THREE.HemisphereLight(0xdde8ff, 0x25303c, 0.7 * Math.PI));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6 * Math.PI); sun.position.set(30, 60, 40); this.scene.add(sun);
    this.scene.add(this.pivot);
    this.camera.position.set(0, 4.5, 28.7); this.camera.lookAt(0, -0.2, 0);      // 第 41.28 版（再修）：鏡頭拉遠，飛機縮小約 25%（原本超出框）      // 第 41.28 版：俯視角壓低      // 第 41.17 版：展示放大
  }
  /** 46.70：模型檔還沒載入時先用備用外形；載好之後（tick 裡檢查）換回模型檔 */
  private waitGltf: { def: AircraftDefinition; paint: string } | null = null;
  setAircraft(def: AircraftDefinition, paint = 'default') {
    if (def.id + paint === this.id) return;
    this.id = def.id + paint;
    this.waitGltf = def.gltf && !modelReady(def.gltf) ? { def, paint } : null;
    while (this.pivot.children.length) this.pivot.remove(this.pivot.children[0]);
    this.model = buildAircraftModel(def, undefined, paint);
    this.pivot.add(this.model.group);
  }
  tick(dt: number) {
    if (!this.renderer || !this.canvas.isConnected) return;
    if (this.waitGltf && modelReady(this.waitGltf.def.gltf!)) { const w = this.waitGltf; this.id = ''; this.setAircraft(w.def, w.paint); }
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    const pr = Math.min(window.devicePixelRatio || 1, 2), W = Math.round(w * pr), H = Math.round(h * pr);
    if (this.ctx) { if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); } }
    else if (this.canvas.width !== Math.round(w * this.renderer.getPixelRatio())) { this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
    this.t += dt;
    // 第 41.28 版：不旋轉，固定機頭朝左前方、斜 45° 面向鏡頭
    this.pivot.rotation.set(0, Math.PI * 0.75, 0);
    if (this.model && this.model.setSweep) this.model.setSweep(0);
    if (!this.ctx) { this.renderer.render(this.scene, this.camera); return; }
    // 共用主繪製器：場景 → 線性 HDR 目標（多重取樣）→ 色調映射到 8 位元目標 → 讀回 → 2D 畫布
    const r = this.renderer, W2 = this.canvas.width, H2 = this.canvas.height;
    if (!this.rtA || this.rtA.width !== W2 || this.rtA.height !== H2) {
      this.rtA?.dispose(); this.rtB?.dispose();
      this.rtA = new THREE.WebGLRenderTarget(W2, H2, { type: THREE.HalfFloatType, samples: 4 });
      this.rtB = new THREE.WebGLRenderTarget(W2, H2, { type: THREE.UnsignedByteType });
      this.px = new Uint8Array(W2 * H2 * 4); this.img = new ImageData(W2, H2);
    }
    const prevRT = r.getRenderTarget(), ac = r.autoClear, ca = r.getClearAlpha(), cc = new THREE.Color(); r.getClearColor(cc);
    r.autoClear = true; r.setClearColor(0x000000, 0);
    r.setRenderTarget(this.rtA); r.render(this.scene, this.camera);
    this.quadMat.uniforms.tSrc.value = this.rtA.texture;
    r.setRenderTarget(this.rtB); r.render(this.quadScene, this.quadCam);
    r.readRenderTargetPixels(this.rtB, 0, 0, W2, H2, this.px!);
    r.setRenderTarget(prevRT); r.autoClear = ac; r.setClearColor(cc, ca);
    // 讀回來的是上下顛倒的
    const d = this.img!.data, src = this.px!, row = W2 * 4;
    for (let y = 0; y < H2; y++) d.set(src.subarray((H2 - 1 - y) * row, (H2 - y) * row), y * row);
    this.ctx.putImageData(this.img!, 0, 0);
  }
}
