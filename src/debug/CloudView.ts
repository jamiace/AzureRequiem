/**
 * 體積雲預覽器（導演 12-17：「做一個只有體積雲的預覽器給我，要跟遊戲中完全一樣的雲……可以讓我控制空拍機飛行，
 *   時間固定 13:00……飛機、地面航拍、建築啥的都拿掉……記得要顯示高度跟速度，要有核彈」）。
 *
 * 網址加 ?cloudview=1（任何網址都可以，不限本機）。做法（main.ts startCloudView）：
 *   - 開機不載入機體、音效、語音，不做出擊預熱、不出擊；直接建體積雲，空拍機開始。雲、天空、陽光、大氣全部是遊戲本身那一套（同一份程式，不是複製品）。
 *   - 場景裡的東西（地形、海、建築、樹、飛機、特效）在每次繪製前藏起來，只留光源與核爆；地面與海只剩大氣模型裡的地球球面（簡單著色）。
 *   - 時刻固定 13:00、天氣晴（晴天 11 種樣貌照遊戲每 5～9 分鐘自動輪換，也可以用數字鍵固定一種）。
 *   - 畫面左上：高度（ft／公尺）、速度（km/h／節）、速度段、目前的雲樣貌。
 * 操作（空拍機原本的操作）：W／S 前後（沿視線）、A／D 平移、E／Q 升降、方向鍵或滑鼠轉視角（點畫面鎖定滑鼠）、V 切速度段、Shift ×4。
 *   - 載入時顯示實際進度：體積雲準備（大氣查表、雲的貼圖）→ 雲的著色器在背景平行編譯（已編好／總數，KHR_parallel_shader_compile 查，頁面不會卡住）→ 第一次畫雲。
 *   - 海平面畫網格（細線 1 km、粗線 10 km，都畫到 ±300 km，跟著鏡頭移動，套地球曲率；細線只在擠到看不清時逐漸變淡），看得出高度。
 *   預覽器另外加：N 在正前方引爆核彈、1～9／0／- 固定晴天樣貌、= 回到自動輪換、H 顯示／隱藏說明。
 */
import * as THREE from 'three';
import { SKY_MOODS } from '../render/skyMood';
import { SPEED_STEPS, BASE_SPEED } from '../render/FreeCamera';
import { setEarthCurve } from '../core/three-setup';

const Q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
export const CLOUD_VIEW = Q.get('cloudview') === '1';
const FT = 0.3048;
const NUKE_KM = 25;              // 【提案】核彈在正前方 25 km、離海面 500 m（和暫停選單的核爆測試一樣的高度）

/** 起始位置（main.ts）：高度 10,000 ft（3,048 m）、速度段 ×100（時速 2,000 公里）【提案】 */
const CV_DELAY = (() => { try { const q = new URLSearchParams(location.search).get('cvdelay'); return q === null ? 60 : Math.max(0, Number(q) || 0); } catch { return 0; } })();
const CV_RELOAD_KEY = 'azr.cloudview.reloaded';

export function installCloudView(g: any) {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:12px;top:10px;z-index:99999;color:#fff;font:15px/1.45 "Noto Sans TC","Microsoft JhengHei",sans-serif;text-shadow:0 0 3px #000,0 0 6px #000;pointer-events:none;white-space:pre;visibility:visible';
  document.body.appendChild(box);
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;left:12px;top:40px;width:min(480px,70vw);height:6px;background:#1c2b3a;border-radius:3px;overflow:hidden;z-index:99999;visibility:visible';
  const fill = document.createElement('div'); fill.style.cssText = 'height:100%;width:0;background:#f7c948;transition:width .2s'; bar.appendChild(fill);
  document.body.appendChild(bar);
  // 導演 12-17 17:35「有啥方式可以讓我進去再慢慢等」：一開始就能飛（網格＋藍色天空底色），雲在背景編好、等一段時間再換上
  const cover = document.createElement('div');
  cover.style.cssText = 'position:fixed;inset:0;background:#070d14;z-index:99998;visibility:visible';      // 只在顯示卡被重啟時蓋住（導演 12-17：讓我先進去再慢慢等）

  // 海平面網格（導演 12-17：要有線框或網格顯示海平面，才知道高度）：細線每 1 km、粗線每 10 km【提案】
  const grid = new THREE.Group(); grid.name = 'cloudViewSeaGrid';
  // 導演 12-17 18:08「地上格子怎麼有疏有密?」：原本細線只畫到 ±80 km、外面只剩 10 km 粗線 → 有一條疏密分界。
  //   改成細線、粗線都畫滿 ±300 km；細線只在畫面上「相鄰兩條擠到幾個像素以內」時才逐漸變淡（依鏡頭高度與距離算，沒有固定的切換距離）
  const gridPx = new THREE.Uniform(800);      // 每弧度幾個像素（每格更新）
  const mkLines = (step: number, half: number, color: number, fade: boolean) => {
    const pts: number[] = [];
    // 地球曲率是在頂點上往下壓（下沉量＝水平距離²÷2R），一條線只有兩端點的話中間是直的弦：±300 km 的線兩端各沉約 7 km，
    //   中段就整條掉到海平面下好幾公里（原本粗線就是這樣，和細線不在同一個高度上）。每 10 km 切一段，誤差約 2 m
    const SEG = 10000;
    for (let x = -half; x <= half; x += step) for (let a = -half; a < half; a += SEG) { const b = Math.min(half, a + SEG); pts.push(x, 0, a, x, 0, b, a, 0, x, b, 0, x); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const mat = new THREE.LineBasicMaterial({ color, fog: false, transparent: fade }); setEarthCurve(mat, true);
    if (fade) {
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uGridPx = gridPx;
        sh.vertexShader = sh.vertexShader.replace('void main() {', 'varying vec3 vGridW;\nvoid main() {\n  vGridW = (modelMatrix * vec4(position, 1.0)).xyz;');
        sh.fragmentShader = sh.fragmentShader.replace('void main() {', `varying vec3 vGridW;\nuniform float uGridPx;\nvoid main() {`)
          .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `vec4 diffuseColor = vec4( diffuse, opacity );
  { float gd = length(vGridW.xz - cameraPosition.xz); float gh = max(abs(cameraPosition.y), 1.0);
    float gPx = ${step.toFixed(1)} * gh / max(gd * gd + gh * gh, 1.0) * uGridPx;      // 相鄰兩條線在畫面上隔幾個像素（往遠處的方向最擠）
    diffuseColor.a *= smoothstep(2.0, 6.0, gPx); if (diffuseColor.a < 0.02) discard; }`);
      };
    }
    const l = new THREE.LineSegments(geo, mat); l.frustumCulled = false; return l;
  };
  grid.add(mkLines(1000, 300000, 0x6f8fa8, true), mkLines(10000, 300000, 0xd8e8f4, false));      // 細線每 1 km、粗線每 10 km，都到 ±300 km【提案】
  g.world.scene.add(grid);

  // 只留光源、鏡頭與核爆；其餘（地形、海、島、樹）每次繪製前藏起來
  const scene: THREE.Scene = g.world.scene;
  const keep = new Set<THREE.Object3D>();
  for (const n of g.nukes || []) if ((n as any).group) keep.add((n as any).group);
  keep.add(grid);
  const prev = scene.onBeforeRender;
  const waitBg = new THREE.Color(0x6f9fd6); let bgSaved: any = null;      // 雲還沒好時的天空底色（不是遊戲裡的天空，只是讓網格看得清楚）
  scene.onBeforeRender = function (this: THREE.Scene, ...a: any[]) {
    for (const o of scene.children as THREE.Object3D[]) { if ((o as any).isLight || (o as any).isCamera || keep.has(o)) continue; o.visible = false; }
    if (!g.cloudVolGo) { if (scene.background !== waitBg) { bgSaved = scene.background; scene.background = waitBg; } }
    else if (scene.background === waitBg) scene.background = bgSaved;
    return (prev as any).apply(this, a);
  } as any;

  // 遊戲的介面（開機畫面、選單、HUD 文字）藏起來
  const cv = g.renderer.domElement as HTMLCanvasElement;
  const hideUi = () => { for (const el of Array.from(document.body.children) as HTMLElement[]) { if (el === box || el === bar || el === cover || el === cv || el.contains(cv) || el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue; el.style.visibility = 'hidden'; } };
  hideUi();

  const fc = g.fc;
  let help = true;
  addEventListener('keydown', (e) => {
    const c = e.code;
    if (c === 'KeyN' && !e.repeat) {
      const p = new THREE.Vector3(fc.pos.x - Math.sin(fc.yaw) * NUKE_KM * 1000, 500, fc.pos.z - Math.cos(fc.yaw) * NUKE_KM * 1000);
      g.cloudNuke(p); return;
    }
    if (c === 'KeyH' && !e.repeat) { help = !help; return; }
    if (c === 'Equal') { g.vol?.setSkyMood?.(-1); return; }
    const d = c === 'Digit0' ? 10 : c === 'Minus' ? 11 : /^Digit[1-9]$/.test(c) ? +c.slice(5) : 0;
    if (d >= 1 && d <= SKY_MOODS.length) g.vol?.setSkyMood?.(d - 1);
  }, true);

  // ---- 載入進度：實際完成的量，不是時間動畫
  const t0 = performance.now(), R = g.renderer, gl = R.getContext(), khr = !!R.extensions.get('KHR_parallel_shader_compile');
  let stage: 'init' | 'compile' | 'draw' = 'init', p0 = ((R.info as any).programs || []).length, compileDone = false, drawT = 0, shown = 0;
  const setPct = (p: number) => { shown = Math.max(shown, Math.min(100, p)); fill.style.width = shown.toFixed(1) + '%'; bar.style.top = (box.offsetTop + box.offsetHeight + 8) + 'px'; };      // 進度條放在文字下面（不壓到第二行）
  const progs = () => { const list: any[] = (R.info as any).programs || []; let total = 0, done = 0; for (let k = p0; k < list.length; k++) { const pr = list[k]; if (!pr || !pr.program) continue; total++; if (!khr || gl.getProgramParameter(pr.program, 0x91B1)) done++; } return { total, done }; };
  let status = '';
  const loading = (v: any) => {
    const sec = Math.floor((performance.now() - t0) / 1000);
    if (v?.failed) { status = '體積雲無法在這台電腦上使用：' + v.failed; return; }
    if (stage === 'init') {
      const st = String(v?.status || '');
      setPct(/載入雲/.test(st) ? 12 : /大氣/.test(st) ? 5 : 2);
      status = `雲準備中：建立體積雲（${st.replace(/^體積雲：/, '') || '建立中'}）　${sec} 秒`;
      if (v?.ready) {
        stage = 'compile';
        // 先照實際畫雲時的狀態套好（地球曲率、線性輸出、合成步驟），預編的才是第一格會用的版本（47.06 冷快取：預編的版本用不到，第一格又同步編 96 秒）
        try { v.setActive(true); } catch (e) { console.warn('[cloudview] setActive', e); }
        void Promise.resolve(v.compileAsync(true)).catch((e: any) => console.warn('[cloudview] compile', e)).then(() => { compileDone = true; });
      }
      return;
    }
    if (stage === 'compile') {
      const { total, done } = progs();
      setPct(15 + 80 * (total ? done / total : 0));
      status = `雲準備中：背景編譯雲的著色器 ${khr ? done : '?'}／${total}　${sec} 秒（ROG 實測約 1 分鐘，可以先飛）`;
      if (compileDone && (!khr || done >= total)) { stage = 'draw'; drawT = performance.now(); }
      return;
    }
    setPct(97);
    // 診斷 ?cvdelay=秒：編完後先等幾秒才畫第一格（推測第一格那 35～40 秒是顯示卡驅動程式在背景把雲的著色器轉成顯示卡指令，等夠久就不必在第一格硬等；未證實）
    const el = (performance.now() - drawT) / 1000, wait = Math.max(0, CV_DELAY - el);
    status = wait > 0 ? `雲準備中：等顯示卡驅動程式準備著色器，還有 ${Math.ceil(wait)} 秒（${sec} 秒）`
      : `雲準備好了，馬上換上：換版本後第一次開，畫面可能會停住一段時間，請不要關掉　${sec} 秒`;
    if (wait <= 0 && el >= CV_DELAY + 0.75) { setPct(99); g.cloudVolGo = true; }      // 先讓這行字確實畫出來（約 0.75 秒）再開始畫雲
  };

  // ---- 開始畫雲之後的檢查：連續 90 格每格都不到 0.2 秒（沒有還在編的著色器）＋畫面上方的天空不是黑的，才拿掉載入畫面、放行飛行
  let ready = false, okRun = 0, lastNow = performance.now(), regen = 0, regenBusy = false, blackRuns = 0;
  const px = new Uint8Array(4);
  // 天空亮度要在遊戲把這一格畫到螢幕「之後」立刻讀（畫面緩衝不保留，換到下一個 requestAnimationFrame 讀到的可能是清空的黑）
  let lastLum = -1, wantLum = false;      // 只在需要檢查時才讀（readPixels 會同步等顯示卡，平常每格讀會卡）
  const origRender = R.render.bind(R);
  R.render = (sc: any, cam: any) => {
    origRender(sc, cam);
    if (ready || !wantLum || R.getRenderTarget() !== null) return;
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight; let sum = 0;
    for (let i = 0; i < 5; i++) { gl.readPixels(Math.floor(W * (0.1 + 0.2 * i)), Math.floor(H * 0.92), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); sum += px[0] + px[1] + px[2]; }
    lastLum = sum / 15;      // 同一格裡最後一次畫到螢幕的結果
  };
  const skyLum = () => { const v = lastLum; lastLum = -1; return v; };
  // 顯示卡當掉（Chrome 的 GPU 看門狗把卡太久的顯示卡程序重啟）：畫面會變黑且救不回來，直接講清楚
  let lost = false, lostAt = 0, reloading = false, autoReload = false;
  R.domElement.addEventListener('webglcontextlost', () => { lost = true; g.cloudViewDead = true; console.warn('[cloudview] webgl context lost'); }, false);
  const checkReady = (v: any) => {
    const now = performance.now(), dt = now - lastNow; lastNow = now;
    const sec = Math.floor((now - t0) / 1000);
    okRun = dt < 200 ? okRun + 1 : 0;
    let msg = `雲換上中：顯示卡正在處理第一格　${sec} 秒`;
    const lookUp = fc.pitch > -0.05;      // 天空檢查讀畫面上方：低頭看海時跳過
    wantLum = okRun >= 89 && !regenBusy && lookUp;
    if (okRun >= 90 && !regenBusy) {
      const lum = lookUp ? skyLum() : 999;
      if (lum < 0) { status = `體積雲預覽器：檢查畫面　${sec} 秒`; return; }
      if (lum > 25) { ready = true; try { sessionStorage.removeItem(CV_RELOAD_KEY); } catch { /* 無法存取 */ } R.render = origRender; status = ''; bar.remove(); console.info('[cloudview] ready', sec, 's sky', lum.toFixed(0)); return; }
      if (++blackRuns > 60) {
        blackRuns = 0;
        if (regen < 2) { regen++; regenBusy = true; okRun = 0; console.warn('[cloudview] sky black, regen atmosphere', regen); void v.regenAtmosphere().catch((e: any) => console.warn('[cloudview] regen', e)).finally(() => { regenBusy = false; }); }
      }
      msg = regen >= 2 ? `體積雲預覽器：畫面檢查失敗（天空全黑，亮度 ${lum.toFixed(0)}），重算大氣兩次仍不正常。請重新整理頁面，若一直這樣請截這個畫面給我` : `體積雲預覽器：檢查畫面（天空亮度 ${lum.toFixed(0)}）${regen ? `，重算大氣第 ${regen} 次` : ''}　${sec} 秒`;
    } else if (okRun > 0) msg = `體積雲預覽器：畫面已開始，確認穩定中 ${okRun}／90 格　${sec} 秒`;
    setPct(97 + 3 * Math.min(1, okRun / 90));
    status = msg;
  };

  const moodKeys = SKY_MOODS.map((m, i) => `${i < 9 ? i + 1 : i === 9 ? 0 : '-'} ${m.label}`).join('\n');
  let t = 0;
  const tick = () => {
    requestAnimationFrame(tick);
    if (++t % 60 === 0) hideUi();
    grid.position.set(Math.round(fc.pos.x / 10000) * 10000, 0, Math.round(fc.pos.z / 10000) * 10000);
    { const cam: any = g.camCtl?.camera; const hPx = g.renderer?.domElement?.height || innerHeight; if (cam && cam.fov) gridPx.value = hPx / (cam.fov * Math.PI / 180); }
    const v = g.vol;
    if (lost || gl.isContextLost()) {
      lost = true; g.cloudViewDead = true;
      if (cover.isConnected === false) document.body.appendChild(cover);
      bar.style.display = 'none';
      // 第一次被重啟：自動重新載入一次（已經編好的著色器多半已存進瀏覽器的快取，第二次通常比較快；未實測）。同一個分頁第二次再被重啟才請使用者處理
      if (!lostAt) {
        lostAt = performance.now();
        let n = 0; try { n = Number(sessionStorage.getItem(CV_RELOAD_KEY)) || 0; sessionStorage.setItem(CV_RELOAD_KEY, String(n + 1)); } catch { n = 1; }
        autoReload = n < 1;
      }
      if (autoReload) {
        const left = Math.max(0, 3 - (performance.now() - lostAt) / 1000);
        box.textContent = `體積雲預覽器：顯示卡卡太久，被瀏覽器重新啟動了（瀏覽器的保護機制）。\n${Math.ceil(left)} 秒後自動重新載入`;
        if (left <= 0 && !reloading) { reloading = true; location.reload(); }
        return;
      }
      box.textContent = `體積雲預覽器：顯示卡卡太久，又被瀏覽器重新啟動了（自動重新載入後仍然發生）。\n請截這個畫面給我，我會再縮短第一次的準備時間。可以再重新整理試一次`;
      return;
    }
    if (!g.cloudVolGo) loading(v);
    else if (!ready) checkReady(v);
    else bar.style.display = 'none';
    const altM = fc.pos.y, sp = fc.vel.length();
    const fixed = (v as any)?.moodUrl ? (v as any).moodUrl.fixed : -1;
    const mi = v?.skyMoodIndex ?? 0;
    const lines = [
      `高度　${Math.round(altM / FT).toLocaleString()} ft（${Math.round(altM).toLocaleString()} m）`,
      `速度　${Math.round(sp * 3.6).toLocaleString()} km/h（${Math.round(sp * 1.943844).toLocaleString()} kt）`,
      `速度段 ×${SPEED_STEPS[fc.step]}（最高 ${Math.round(BASE_SPEED * SPEED_STEPS[fc.step] * 3.6).toLocaleString()} km/h，Shift ×4）`,
      `時刻　13:00　晴天樣貌：${SKY_MOODS[mi]?.label ?? '-'}${fixed >= 0 ? '（固定）' : '（自動輪換）'}${String(v?.skyMood || '').includes('→') ? '　換樣貌中 ' + v.skyMood : ''}`,
    ];
    if (help) lines.push('', 'W/S 前後　A/D 平移　E/Q 升降　方向鍵或滑鼠轉視角（點畫面鎖定，Esc 解除）　V 速度段　Shift ×4',
      `N 正前方 ${NUKE_KM} km 引爆核彈　= 樣貌自動輪換　H 隱藏說明`, '固定樣貌：', moodKeys);
    if (status) lines.unshift(status, '');
    box.textContent = lines.join('\n');
    if (!ready) bar.style.top = (box.offsetTop + box.offsetHeight + 8) + 'px';
  };
  requestAnimationFrame(tick);
}
