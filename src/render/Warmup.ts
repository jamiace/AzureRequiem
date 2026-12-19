import * as THREE from 'three';
import { AircraftRegistry } from '../data/aircraft';
import { buildAircraftModel } from './models';
import type { Effects } from './Effects';

/**
 * 著色器預熱（第 41.11 版）。
 * WebGL 第一次畫某一種材質時才編譯它的著色器、第一次用到某張貼圖時才上傳到顯示卡，這一幀就會卡一下——
 * 爆炸、飛彈火焰、某架飛機第一次出現時的停頓就是這個。這裡在載入畫面（和出擊淡入的黑畫面）時，
 * 把場景裡所有東西（含平常隱藏的）、每一種機體、每一種特效先在畫面外畫一次，之後第一次出現就不用再編譯。
 *
 * 關於「存起來下次用」：網頁沒辦法自己保存編譯好的著色器（WebGL 不提供取出程式二進位的功能），
 * 但 Chrome／Edge 會把編譯結果存在瀏覽器的著色器快取裡（依顯示卡與驅動程式區分）。
 * 所以每次啟動仍要預熱一次（這一次的程式物件只活在這個分頁裡），但同一張顯示卡、同一版驅動時，
 * 瀏覽器會直接從快取拿，預熱很快；顯示卡或驅動有變更時快取失效，第一次預熱會比較久。
 * gpuSignature() 用來偵測這件事，在載入畫面上告訴玩家為什麼這次比較久。
 */
const SIG_KEY = 'azure-requiem-gpu-signature';

/** 顯示卡、驅動程式與瀏覽器版本的識別字串 */
export function gpuSignature(renderer: THREE.WebGLRenderer): string {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const r = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const v = ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
    const ua = (navigator.userAgent.match(/(Chrome|Edg|Firefox|Version)\/[\d.]+/g) || []).join(' ');
    return `${v} | ${r} | ${gl.getParameter(gl.VERSION)} | ${ua}`;
  } catch { return 'unknown'; }
}
/** 和上次啟動時的顯示卡／驅動相同嗎？（同時記下這一次的） */
export function gpuChanged(renderer: THREE.WebGLRenderer): boolean {
  const sig = gpuSignature(renderer);
  let prev = '';
  try { prev = localStorage.getItem(SIG_KEY) || ''; localStorage.setItem(SIG_KEY, sig); } catch { /* 無痕模式：當作有變更 */ }
  return prev !== sig;
}

const _rt = { t: null as THREE.WebGLRenderTarget | null };
function target() { return _rt.t || (_rt.t = new THREE.WebGLRenderTarget(128, 128, { type: THREE.HalfFloatType })); }

/**
 * 第 45.03 版（實測證據：使用者 45.01、45.02 的幀時間紀錄，第二關後來的 Su-35／Su-30 第一次畫出來時現場編譯 53～68 ms）：
 *   出場時才建立的模型（之後的波次），在加入場景時就用 compileAsync 在背景（平行編譯）先編好「畫到畫面」與「畫到離屏緩衝」兩種版本，
 *   用的是當下真實的場景（光源數量、霧、地球曲率、機身雲霧的修補都和實際一樣）；編好之前模型不畫（userData.jit = true）。
 *   新出場的飛機都在很遠的地方（HUD 距離外），晚幾格出現看不出來。不支援平行編譯的瀏覽器照舊（compileAsync 會退回同步）
 */
/** 47.18：物件（可以還不在場景裡）用 scene 的光源、霧平行編譯「畫到畫面」與「畫到離屏緩衝」兩種；不支援平行編譯時同步編 */
export function compileBoth(renderer: THREE.WebGLRenderer, obj: THREE.Object3D, cam: THREE.Camera, scene: THREE.Scene): Promise<unknown> {
  const anyR = renderer as any;
  const prev = renderer.getRenderTarget();
  try {
    if (typeof anyR.compileAsync !== 'function') { renderer.setRenderTarget(null); renderer.compile(obj, cam, scene); renderer.setRenderTarget(target()); renderer.compile(obj, cam, scene); return Promise.resolve(); }
    renderer.setRenderTarget(null); const a = anyR.compileAsync(obj, cam, scene);
    renderer.setRenderTarget(target()); const b = anyR.compileAsync(obj, cam, scene);
    return Promise.all([a, b]);
  } finally { renderer.setRenderTarget(prev); }
}
export function jitCompile(renderer: THREE.WebGLRenderer, obj: THREE.Object3D, scene: THREE.Scene, cam: THREE.Camera) {
  const anyR = renderer as any;
  if (typeof anyR.compileAsync !== 'function') return;
  obj.userData.jit = true;
  const prev = renderer.getRenderTarget();
  let p: Promise<unknown>;
  try {
    renderer.setRenderTarget(null); const a = anyR.compileAsync(obj, cam, scene);
    renderer.setRenderTarget(target()); const b = anyR.compileAsync(obj, cam, scene);
    p = Promise.all([a, b]);
  } catch (e) { p = Promise.resolve(); console.warn('[jit]', e); }
  finally { renderer.setRenderTarget(prev); }
  const t0 = performance.now();
  void p.catch(() => undefined).then(() => { obj.userData.jit = false; (window as any).__jit = ((window as any).__jit || 0) + 1; if (performance.now() - t0 > 4000) console.info('[jit] slow', Math.round(performance.now() - t0)); });
  setTimeout(() => { obj.userData.jit = false; }, 6000);      // 保險：最多等 6 秒
}

/**
 * 把場景裡的所有物件（含隱藏的）暫時打開、關掉視錐剔除，編譯並在畫面外畫一次，再全部還原。
 * 會一起上傳貼圖與頂點資料。async：瀏覽器支援平行編譯時不會卡住載入畫面。
 */
export async function warmScene(renderer: THREE.WebGLRenderer, scene: THREE.Scene, near: THREE.Vector3, onCompiled?: () => void) {
  const cam = new THREE.PerspectiveCamera(70, 1, 1, 400000);
  cam.position.copy(near).add(new THREE.Vector3(0, 40, 160)); cam.lookAt(near);
  cam.layers.enableAll(); cam.updateMatrixWorld(true);
  // 只在同步的片段裡把東西全部打開：等待平行編譯的期間主迴圈照常畫畫面，不能讓隱藏的物件閃出來
  const saved: [THREE.Object3D, boolean, boolean][] = [];
  const showAll = () => { saved.length = 0; scene.traverse((o) => { saved.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; }); };
  const restore = () => { for (const [o, v, f] of saved) { o.visible = v; o.frustumCulled = f; } saved.length = 0; };
  try {
    const anyR = renderer as any;
    let pending: Promise<unknown> = Promise.resolve();
    showAll();
    // 第 45.01 版：three.js 依「畫到畫面」或「畫到離屏緩衝」產生不同的著色器（輸出色彩空間、色調對應不同）；
    //   遊戲裡同一個材質兩種都會用到（主畫面、倒影、前景遮擋、體積雲的合成），兩種都先編譯
    const prevT = renderer.getRenderTarget();
    try {
      const comp = (t: THREE.WebGLRenderTarget | null) => { renderer.setRenderTarget(t); return typeof anyR.compileAsync === 'function' ? anyR.compileAsync(scene, cam) : (renderer.compile(scene, cam), Promise.resolve()); };
      pending = Promise.all([comp(null), comp(target())]);
    }
    finally { renderer.setRenderTarget(prevT); restore(); }
    await pending;
    onCompiled?.();
    if (onCompiled) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    // 46.35：真的畫之前，先把場景用到的貼圖分好幾格送上顯示卡（每格約 30 ms）。
    //   原本全部擠在下面那一次 render 裡：第三關 924 次上傳、海岸距離場 6480²、外圈建成區 4608²、航照陣列，一幀約 1.9 秒，讀取畫面整個停住
    await preUploadTextures(renderer, scene, 30);
    // 47.21：等編譯、等上傳的那幾秒，主迴圈還在建第三關的東西（運動場、護岸、外圈地面…），有些這時才加進場景；直接畫就會在一格裡同步編好幾支（ROG 實測 5 支共 10.2 秒）。
    //   畫之前再補編：沒有新程式、場景用到的都編完、也沒有待上傳的貼圖，才在同一個工作裡接著畫。最多等 120 秒【提案】，超過照舊直接畫並寫警告
    const until = performance.now() + 120000; let tex0 = Infinity;
    for (let k = 0; typeof anyR.compileAsync === 'function'; k++) {
      const n0 = renderer.info.programs?.length || 0;
      showAll();
      try { for (const t of [null, target()]) { renderer.setRenderTarget(t); renderer.compile(scene, cam); } }
      finally { renderer.setRenderTarget(prevT); restore(); }
      const added = (renderer.info.programs?.length || 0) - n0, busy = sceneBusy(renderer, scene), tex = pendingTextures(renderer, scene).length;
      if (!added && !busy && (!tex || tex >= tex0)) break;
      if (k >= 12 || performance.now() > until || gpuFailure(renderer)) { warmFail('[warmScene] 補編沒有收斂', added, busy, tex); break; }
      if (added) console.info('[warmScene] 補編', added, '支');
      tex0 = tex;
      while (sceneBusy(renderer, scene) && performance.now() < until && !gpuFailure(renderer)) await new Promise<void>((r) => setTimeout(r, 20));
      if (tex) await preUploadTextures(renderer, scene, 30);
    }
    // 真的畫一次（上傳貼圖、頂點資料；也讓瀏覽器完成著色器的連結）
    showAll();
    const previous = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(target());
      scene.updateMatrixWorld();
      renderer.render(scene, cam);
    } finally {
      renderer.setRenderTarget(previous);
      restore();
    }
  } catch (e) { warmFail('著色器預熱失敗（不影響遊戲）', e); }
}

/** 47.21：預熱途中的失敗次數。開機預熱看它決定能不能記成「這個版本已經編好」（原本出錯也照樣記成完成，之後出擊才卡） */
export const WARM_FAILS = { n: 0 };
export function warmFail(...a: unknown[]) { WARM_FAILS.n++; console.warn(...a); }
/** 場景裡的材質還有沒有在背景編譯中的程式 */
function sceneBusy(renderer: THREE.WebGLRenderer, scene: THREE.Object3D): boolean {
  const props: any = (renderer as any).properties, seen = new Set<any>(); let busy = false;
  scene.traverse((o: any) => {
    if (busy || !o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m || seen.has(m)) continue; seen.add(m);
      const ps = props.get(m)?.programs; if (ps) for (const p of ps.values()) { try { if (!p.isReady()) { busy = true; return; } } catch { /* 已釋放 */ } }
    }
  });
  return busy;
}

/** 每一種機體（我方與敵方塗裝）＋每一種特效，各在畫面外放一個，預熱後移除 */
export async function warmContent(renderer: THREE.WebGLRenderer, scene: THREE.Scene, fx: Effects, extra?: THREE.Object3D, onCompiled?: () => void) {
  const at = new THREE.Vector3(0, 3000, 0);
  const grp = new THREE.Group();
  let i = 0;
  for (const def of AircraftRegistry.all()) for (const f of ['ally', 'enemy'] as const) {
    try { const m = buildAircraftModel(def, f); m.group.position.set(at.x + (i % 8) * 40 - 160, at.y, at.z - Math.floor(i / 8) * 40); grp.add(m.group); i++; } catch { /* 沒有模型的機種：略過 */ }
  }
  if (extra) { extra.position.copy(at); grp.add(extra); }
  scene.add(grp);
  // 每一種特效各放一次
  emitAllFx(fx, at.clone());
  try { fx.update(0.016, at); } catch { /* 略過 */ }
  try {
    await warmScene(renderer, scene, at, onCompiled);
  } finally {
    scene.remove(grp);
    fx.setTracers([]); fx.setSlugs([], 0.016); fx.setBeams([], 0.016); fx.clear();
  }
}

/**
 * 每一種特效各放一次（預熱用）。第 41.28 版抽出來：出擊後的頭幾格（黑畫面淡入中）也在實際的繪製管線裡放一次——
 * 體積雲模式畫特效時不加霧、用另一組設定，載入畫面的預熱編譯的是另一個版本的著色器，第一次真的出現時還是會卡一下
 */
export function emitAllFx(fx: Effects, p: THREE.Vector3) {
  const v = new THREE.Vector3(0, 0, -300);
  try {
    fx.explosion(p, 1); fx.explosion(p, 3); fx.mpbm(p, 200);      /* 第 41.84 版：MPBM 的火球與球殼也先編譯，第一次發射不卡 */ fx.spark(p); fx.splash(p); fx.flare(p);
    fx.missileTrail(p.clone().add(new THREE.Vector3(0, 0, 20)), p, true); fx.missileTrail(p.clone().add(new THREE.Vector3(0, 0, 20)), p, false);
    fx.smokeColumn(p, 1, 0.1); fx.railShot(p, new THREE.Vector3(0, 0, -1)); fx.damageSmoke(p, true); fx.damageSmoke(p, false);
    fx.spray(p, v, 300, 20, 0.1); fx.vapor(p, 1);
    for (let i = 0; i < 4; i++) fx.trail(-1, p.clone().add(new THREE.Vector3(0, 0, i * 12)), 1);      // 45.97：翼尖凝結尾跡要有好幾個點才會真的畫出來（只放一點時沒畫到，套上雲遮擋的版本第一次出現才編譯）
    fx.setTracers([{ pos: p, vel: v, age: 0.1 }]);
    fx.setSlugs([{ pos: p, vel: v, start: p.clone().add(new THREE.Vector3(0, 0, 50)), age: 0.05 }], 0.016);
    // 第 41.28 版：雷射（TLS）的光束與三種落點（空中、地面焦痕、海面蒸氣）
    const e = p.clone().add(new THREE.Vector3(0, -30, -200));
    fx.setBeams(['air', 'ground', 'sea'].map((surf) => ({ s: p, e, surf, power: 1 })), 0.016);
  } catch (e) { console.warn('特效預熱失敗（不影響遊戲）', e); }
}

/**
 * 46.35：把場景裡所有材質（含隱藏的物件）用到的貼圖分幀上傳顯示卡。
 *   貼圖要從編譯後的 uniforms 找（renderer.properties 的 uniforms 含 onBeforeCompile 加進去的，例如第三關地面的距離場、航照陣列），
 *   所以要在 compile／compileAsync 之後呼叫。已上傳且沒有更新的略過；每格至少傳一張，超過 budgetMs 就等下一格
 */
const texNeed = (renderer: THREE.WebGLRenderer, t: any) => { if (t.version <= 0 || !t.source || !t.source.data) return false; const p = (renderer as any).properties.get(t); return !p || p.__version !== t.version; };
/** 場景用到、還沒上傳的貼圖 */
function pendingTextures(renderer: THREE.WebGLRenderer, scene: THREE.Object3D): THREE.Texture[] {
  const props: any = (renderer as any).properties;
  const list = new Set<THREE.Texture>();
  const add = (v: any) => { if (!v) return; if (Array.isArray(v)) { for (const x of v) add(x); return; } if (v.isTexture && !v.isRenderTargetTexture) list.add(v); };
  const seen = new Set<any>();
  scene.traverse((o: any) => {
    const m = o.material; if (!m) return;
    for (const mt of Array.isArray(m) ? m : [m]) {
      if (!mt || seen.has(mt)) continue; seen.add(mt);
      for (const k in mt) { const v = mt[k]; if (v && v.isTexture) add(v); }
      if (mt.uniforms) for (const u of Object.values(mt.uniforms) as any[]) if (u) add(u.value);
      const pu = props.get(mt)?.uniforms; if (pu) for (const u of Object.values(pu) as any[]) if (u) add(u.value);
    }
  });
  return [...list].filter((t) => texNeed(renderer, t));
}
export async function preUploadTextures(renderer: THREE.WebGLRenderer, scene: THREE.Object3D, budgetMs = 30) {
  const todo = pendingTextures(renderer, scene);
  let n = 0, t0 = performance.now();
  const tAll = t0;
  for (const t of todo) {
    if (!texNeed(renderer, t)) continue;
    try { renderer.initTexture(t); n++; } catch (e) { console.warn('[preUpload]', e); }
    if (performance.now() - t0 > budgetMs) { await new Promise<void>((r) => requestAnimationFrame(() => r())); t0 = performance.now(); }
  }
  console.info(`[preUpload] ${n}/${todo.length} 張貼圖分幀上傳 ${Math.round(performance.now() - tAll)} ms`);
}

/**
 * 47.11（開機預編卡死，ROG 實測線上 47.10：顯示卡被瀏覽器重啟兩次後停在「第 2／3 關 35%」15 分鐘以上）：
 *   three 的 compileAsync 只靠 KHR 的「編譯完成」狀態等，沒有逾時；顯示卡重啟（webglcontextlost）之後舊的程式永遠不會回報完成，
 *   等它的 promise 永遠不結束，出擊準備鏈的 finally 不跑，compilingSortie 一直不清。
 *   這裡把 renderer.compileAsync 包起來：顯示卡重啟過（lost 事件，之後恢復也算）或單一次等了 600 秒（主執行緒空著等的時間）還沒完成，就改成失敗（reject），
 *   並記下原因（gpuFailure）；出擊準備與開機預編看到失敗就放棄，畫面說明請重新整理。其他情況行為不變（照樣回傳原本的 promise 結果）
 */
const GPU_FAIL = new WeakMap<THREE.WebGLRenderer, string>();
export const COMPILE_TIMEOUT_MS = 600000;      // 【提案】排程要求 120 秒；ROG 冷快取實測正常開機時 CloudsMaterial 的平行編譯就要空等 100 秒以上，120 秒會把正常開機誤判成失敗
export function gpuFailure(renderer: THREE.WebGLRenderer | null | undefined): string | null {
  if (!renderer) return null;
  return GPU_FAIL.get(renderer) || null;
}
export function markGpuFailure(renderer: THREE.WebGLRenderer, why: string) {
  if (!GPU_FAIL.has(renderer)) { GPU_FAIL.set(renderer, why); console.warn('[gpu] 放棄等待：', why); }
}
/**
 * 47.11（ROG 實測 47.10 本機建置、沒有顯示卡重啟：aircraftMistProbe 已連結成功（LINK_STATUS true、getProgramInfoLog 正常），
 *   但 KHR 的「編譯完成」狀態 6 分鐘以上一直是 false，three 的 isReady() 永遠等不到，開機預編停在第 1／3 關 28%）。
 *   空等超過 2 分鐘時，對還沒回報完成的程式改問一次連結狀態（同步查詢：若真的還在編，會等它編完才回來），
 *   連結成功就當成已完成。正常情況 2 分鐘內都會完成，不會走到這裡【提案】
 */
export const LINK_CHECK_MS = 120000;
/**
 * 12-18（ROG：預覽器在背景被別的視窗蓋住時，背景編譯停在 22／23，約 2 分鐘後被 GPU 看門狗殺，前景 16 次都正常）：
 *   視窗被蓋住時驅動不一定繼續編，這時同步問連結狀態會讓 GPU 程序等到編完，可能超過看門狗門檻。
 *   所以頁面看不見時先不問，回傳 false，等下一次再試（呼叫端照回傳值決定問過了沒）
 */
export function settleByLinkStatus(renderer: THREE.WebGLRenderer): boolean {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
  const gl = renderer.getContext(); if (gl.isContextLost()) return true;
  const ps: any[] = (renderer.info as any).programs || [];
  for (const p of ps) {
    try {
      if (!p || !p.program || p.isReady()) continue;
      if (gl.getProgramParameter(p.program, gl.LINK_STATUS)) { p.isReady = () => true; console.warn('[gpu] 編譯完成狀態一直沒變，改用連結狀態確認：', p.name || p.id); }
    } catch { /* 已釋放 */ }
  }
  return true;
}
export function guardCompileAsync(renderer: THREE.WebGLRenderer) {
  const anyR = renderer as any;
  if (anyR.__azrGuarded || typeof anyR.compileAsync !== 'function') return;
  anyR.__azrGuarded = true;
  renderer.domElement.addEventListener('webglcontextlost', () => markGpuFailure(renderer, 'lost'), false);
  const orig = anyR.compileAsync.bind(renderer);
  anyR.compileAsync = (...args: unknown[]) => {
    const p: Promise<unknown> = orig(...args);
    if (gpuFailure(renderer)) { void p.catch(() => undefined); return Promise.reject(new Error('[gpu] ' + gpuFailure(renderer))); }
    return new Promise((resolve, reject) => {
      // 只算主執行緒真的空著在等的時間：同一頁其他地方的同步編譯把整頁卡住幾十秒時（冷快取常見），那段不算，避免誤判逾時
      let waited = 0, last = performance.now(), done = false, linkChecked = false;
      const tick = () => {
        if (done) return;
        const now = performance.now(), d = now - last; last = now; if (d < 2000) waited += d;
        const why = gpuFailure(renderer) || (renderer.getContext().isContextLost() ? 'lost' : null);
        if (why) { done = true; markGpuFailure(renderer, why); reject(new Error('[gpu] ' + why)); return; }
        if (waited > LINK_CHECK_MS && !linkChecked) linkChecked = settleByLinkStatus(renderer);
        if (waited > COMPILE_TIMEOUT_MS) { done = true; markGpuFailure(renderer, 'timeout'); reject(new Error('[gpu] compileAsync timeout')); return; }
        setTimeout(tick, 250);
      };
      p.then((v) => { if (!done) { done = true; resolve(v); } }, (e) => { if (!done) { done = true; reject(e); } });
      setTimeout(tick, 250);
    });
  };
}
