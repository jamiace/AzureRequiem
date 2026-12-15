/**
 * 第 45.20 版：本機畫面測試（只在 localhost、而且遊戲資料夾裡有 _autolook.json 且 on = true 時執行）。
 * 依設定檔的步驟切換天氣、時刻、鏡頭、月光與點光源強度，畫面下方顯示目前步驟與量到的幀率，方便截圖比對。
 * 正常遊玩（沒有這個檔案、或不是 localhost）完全不會執行。
 */
import * as THREE from 'three';
import { NIGHT_SKY } from '../render/NightSky';
import { MIST_STATE } from '../render/aircraftMist';
import { terrainHeight } from '../world/terrain';
import { WEAPONS } from '../data/weapons';
import { TREE_FIRE } from '../render/TreeFire';

type Step = { label: string; wx?: string; hr?: number; moon?: number; pl?: number; cam?: 'down' | 'horizon' | 'chase' | 'moon' | 'deck' | 'sun'; tracer?: boolean; dive?: number[]; ground?: number; boom?: number; missile?: boolean; grade?: boolean; secs: number; perf?: boolean; frozen?: boolean; at?: number[]; to?: number[]; radar?: number; hud?: boolean; csdbg?: boolean | number; probe?: boolean; shtemp?: boolean; shpatch?: boolean; map?: string; path?: number[][]; speed?: number; uncap?: boolean; msaa?: number; blast?: number[]; bk?: 'missile' | 'mpbm' | 'nuke'; edge?: number; kill?: number; killGap?: number; killCam?: number; killAt?: number };

// 第 45.24 版：本機測試時收集主控台的錯誤與警告（著色器編譯失敗等），探針步驟顯示在畫面上
const LOGS: string[] = [];
if (typeof location !== 'undefined' && (location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  for (const k of ['error', 'warn'] as const) {
    const o = console[k].bind(console);
    console[k] = (...a: any[]) => { try { const t = a.map((x) => (typeof x === 'string' ? x : x && x.message ? x.message : String(x))).join(' '); LOGS.push(k[0] + ':' + t.replace(/\s+/g, ' ').slice(0, 150)); if (LOGS.length > 40) LOGS.shift(); } catch { /* 略過 */ } o(...a); };
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// 第 45.26 版：測試頁（檔名 _t 開頭的 html，例如 _t4526.html）讀自己的設定檔 _autolook_test.json；正式的 index.html 仍然讀 _autolook.json。
// 這樣測試新版時不必把正式那一份改成 on，導演自己開著的遊戲分頁重新整理也不會被拉去跑測試。
const CFG_URL = typeof location !== 'undefined' && /\/_t[^/]*\.html$/.test(location.pathname) ? './_autolook_test.json' : './_autolook.json';

export async function autoLook() {
  if (location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  let cfg: { on?: boolean; steps?: Step[]; loop?: boolean; run?: string; map?: string } | null = null;
  try { const r = await fetch(CFG_URL, { cache: 'no-store' }); if (!r.ok) return; cfg = await r.json(); } catch { return; }
  if (!cfg || !cfg.on || !cfg.steps) return;
  const W = window as any;
  for (let i = 0; i < 600 && !(W.__game && W.__game.screens?.current === 'menu' && !W.__game.bootWarming); i++) await sleep(500);
  const g = W.__game, look = W.__look;
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:4px;right:4px;bottom:8px;z-index:99999;background:rgba(0,0,0,.72);color:#ffe9a8;font:600 16px/1.3 monospace;padding:6px 10px;border:1px solid #ffe9a8;white-space:pre-wrap;word-break:break-all;pointer-events:none';
  document.body.appendChild(box);
  const say = (t: string) => { box.textContent = t; };
  MIST_STATE.autolook = true;      // 第 45.66 版：AutoLook 要顯示「雲中」，打開探針讀回
  say('AUTOLOOK：出擊中…');
  g.pause = () => { /* 測試中不自動暫停 */ };
  g.roster.settings.mission = cfg.map || 'D01'; g.roster.settings.story = false; g.launch();
  for (let i = 0; i < 400 && (g.compilingSortie !== null || g.fxWarm > 0 || g.mode !== 'playing'); i++) await sleep(250);
  await sleep(3000);
  const keep = setInterval(() => { g.volSlow = 0; g.volDisabled = ''; }, 250);
  const c = g.camCtl;
  let camOv: { p: THREE.Vector3; t: THREE.Vector3 } | null = null;
  const u0 = c.update.bind(c);
  c.update = (...a: any[]) => { const r = u0(...a); if (camOv) { c.camera.position.copy(camOv.p); c.camera.lookAt(camOv.t); c.camera.updateMatrixWorld(true); } return r; };
  const setEnv = (wx: string, hr: number) => {
    g.world.setWeather(wx, false); if (g.vol) g.vol.setWeather(wx, g.world.sunDir, false);
    g.atmosphere.reset(wx); g.atmosphere.startClock(hr, 1e7);
    g.world.transitionWeather(wx, wx, 1, hr, 1); if (g.vol) g.world.volTop = g.vol.transitionWeather(wx, wx, 1, g.world.sunDir);
  };
  const results: string[] = [];
  do {
    for (const s of cfg.steps) {
      const pl = g.sim.player, pp = pl.pos.clone();
      g.sim.cheats.freezeAll = false; g.debug.timeScale = s.frozen === false ? 1 : 0.0001;
      if (s.moon !== undefined) look.MOON_LIGHT.k = s.moon;
      if (s.pl !== undefined) look.CLOUD_PL_GAIN.value = s.pl;
      if (s.ground !== undefined) look.MOON_GROUND.value = s.ground;
      if (s.wx) setEnv(s.wx, s.hr ?? 12);
      look.CLOUD_SH.uCsDbg.value = s.csdbg === true ? 1 : +(s.csdbg || 0); look.SHADOW_DIR.on = s.shpatch !== false;
      if (s.shtemp !== undefined && g.vol) { const sp = g.vol.clouds.shadowPass; if (sp.temporalPass !== s.shtemp) { sp.temporalPass = s.shtemp; try { g.vol.clouds.updateAtmosphereComposition(); } catch { /* 略過 */ } } }
      const moon = (NIGHT_SKY.uNightMoon.value as THREE.Vector3).clone();
      if (s.cam === 'down') camOv = { p: pp.clone().add(new THREE.Vector3(0, 400, 0)), t: pp.clone().add(new THREE.Vector3(3000, -1500, 0)) };
      else if (s.cam === 'horizon') camOv = { p: pp.clone().add(new THREE.Vector3(0, 30, 0)), t: pp.clone().add(new THREE.Vector3(5000, -120, 0)) };
      else if (s.cam === 'moon') { const f = new THREE.Vector3(moon.x, 0, moon.z).normalize(), b = s.at ? new THREE.Vector3(s.at[0], s.at[1], s.at[2]) : pp.clone().add(new THREE.Vector3(0, 200, 0)); camOv = { p: b, t: b.clone().addScaledVector(f, 5000).add(new THREE.Vector3(0, -b.y - 900, 0)) }; }
      else if (s.cam === 'sun') { const sd = g.world.sunDir as THREE.Vector3, f = new THREE.Vector3(sd.x, 0, sd.z).normalize(), b = s.at ? new THREE.Vector3(s.at[0], s.at[1], s.at[2]) : pp.clone().add(new THREE.Vector3(0, 600, 0)); camOv = { p: b, t: b.clone().addScaledVector(f, 5000).add(new THREE.Vector3(0, -b.y - 700, 0)) }; }
      else if (s.cam === 'deck') { const top = g.world.cloudTop || 3000; const p = new THREE.Vector3(pp.x, top + 450, pp.z); camOv = { p, t: p.clone().add(new THREE.Vector3(2500, -900, 0)) }; }
      else if (s.at && s.to) camOv = { p: new THREE.Vector3(s.at[0], s.at[1], s.at[2]), t: new THREE.Vector3(s.to[0], s.to[1], s.to[2]) };      // 第 45.24 版：指定鏡頭位置與目標
      else if (s.path && s.path.length > 1) camOv = { p: new THREE.Vector3(s.path[0][0], s.path[0][1], s.path[0][2]), t: new THREE.Vector3(s.path[1][0], s.path[1][1], s.path[1][2]) };      // 第 45.26 版：沿路徑飛（量飛行中的卡頓）
      else camOv = null;
      g.uncapFps = !!s.uncap;
      if (s.edge !== undefined && (window as any).__azrCloudEdge) (window as any).__azrCloudEdge.value = s.edge;      // 第 45.89 版：雲在山輪廓的深度感知重建開關（前後對照）
      if (s.msaa !== undefined && g.vol && g.vol.composer) { try { g.vol.composer.multisampling = s.msaa; } catch { /* 略過 */ } }      // 第 45.26 版：測多重取樣反鋸齒的成本
      if (s.radar !== undefined && g.hud) g.hud.radarIndex = s.radar;
      const fake: any[] = [];
      if (s.tracer && camOv) {      // 假的機砲彈串（只為了看曳光彈照雲）：在視線和雲頂相交處，一串 40 發
        const dir = camOv.t.clone().sub(camOv.p).normalize(), yT = (g.world.cloudTop || 3000) - 100, k = dir.y < -0.05 ? (camOv.p.y - yT) / -dir.y : 2000;
        const c0 = camOv.p.clone().addScaledVector(dir, k), side = new THREE.Vector3(0, 0, 1);
        for (let i = 0; i < 40; i++) fake.push({ pos: c0.clone().addScaledVector(side, (i - 20) * 12), vel: side.clone().multiplyScalar(1000), age: 1 });
      }
      if (!g.fx._stOrig) g.fx._stOrig = g.fx.setTracers.bind(g.fx);
      g.fx.setTracers = (b: any[]) => g.fx._stOrig(fake.length ? b.concat(fake) : b);
      if (s.perf && g.gpuCapture) { g.gpuCapture.live = true; g.gpuCapture.takeLive(); }
      const rc = g.renderer.domElement as HTMLCanvasElement;
      for (const k of Array.from(document.querySelectorAll('canvas'))) if (k !== rc) (k as HTMLElement).style.opacity = s.perf || s.hud ? '1' : '0';      // 畫面步驟隱藏 HUD
      let probeTxt = '';
      if (s.probe && g.vol) {      // 第 45.24 版：回讀雲影陰影圖（第 0 層）的像素，確認裡面有沒有資料
        try {
          const cl: any = g.vol.clouds, sp = cl.shadowPass, ash = cl.atmosphereShadow;
          const tex = look.CLOUD_SH.tCsArr.value;
          const who = tex === sp.historyRenderTarget?.texture ? 'history' : tex === sp.resolveRenderTarget?.texture ? 'resolve' : tex === sp.currentRenderTarget?.texture ? 'current' : (tex ? 'other' : 'null');
          const half = (h: number) => { const e = (h >> 10) & 31, m = h & 1023, sg = h >> 15 ? -1 : 1; return e === 0 ? sg * m * 2 ** -24 : e === 31 ? (m ? NaN : sg * Infinity) : sg * (1 + m / 1024) * 2 ** (e - 15); };
          const rd = (rt: any, name: string) => {
            if (!rt) return name + ':無';
            const w = rt.width, h = rt.height, N = 16, buf = new Uint16Array(N * N * 4), mx = [0, 0, 0, 0], mn = [1e9, 1e9, 1e9, 1e9];
            g.renderer.readRenderTargetPixels(rt, (w - N) >> 1, (h - N) >> 1, N, N, buf, 0);
            for (let i = 0; i < N * N; i++) for (let c = 0; c < 4; c++) { const v = half(buf[i * 4 + c]); mx[c] = Math.max(mx[c], v); mn[c] = Math.min(mn[c], v); }
            return `${name}(${w}x${h}) 最大 ${mx.map((v) => v.toFixed(3)).join('/')} 最小 ${mn.map((v) => v.toFixed(3)).join('/')}`;
          };
          probeTxt = `\n地面讀 ${who} 時間重建${sp.temporalPass ? 1 : 0} 每${g.vol.shadowEvery}幀 map=${ash && ash.map === tex ? '同' : '異'}\n${rd(sp.currentRenderTarget, 'cur')}\n${rd(sp.historyRenderTarget, 'his')}\n${rd(sp.resolveRenderTarget, 'res')}\n主控台（${LOGS.length}）：\n${LOGS.filter((l) => /shader|Shader|雲|ERROR|error/.test(l)).slice(-8).join('\n')}`;
        } catch (e) { probeTxt = '\n探針錯誤 ' + (e as Error).message; }
      }
      // 第 45.82 版：在指定位置引爆（y < 0：離地面 −y 公尺）：一般飛彈、MPBM、核彈（樹木燃燒、建築倒塌的測試）
      if (s.blast) {
        const b = s.blast, p = new THREE.Vector3(b[0], b[1] < 0 ? terrainHeight(b[0], b[2]) - b[1] : b[1], b[2]), sim = g.sim;
        sim.cheats.freezePlayer = true;      // 測試中玩家的飛機停在原地（不會飛去撞山）
        if (s.bk === 'nuke') sim.nukeStrike(p, pl, WEAPONS.NUKE);
        else if (s.bk === 'mpbm') sim.emit({ type: 'explosion', pos: p, size: 3, missile: true, mpbm: WEAPONS.MPBM.burstRadius, owner: pl });
        else sim.emit({ type: 'explosion', pos: p, size: 1, missile: true, owner: pl });
      }
      // 第 45.79 版：打垮建築（看倒塌的碎片與粉塵）：鏡頭目標附近 900 m 內最高的 kill 棟城市建築，每 killGap 秒打垮一棟；
      //   killCam：鏡頭改放在離第一棟這麼遠的地方（沿原本的視線方向）、看著它的中段
      const kills: number[] = [];
      if (s.kill && camOv) {
        const D = (window as any).__des, cand: { s: number; h: number }[] = [];
        for (let k = 0; k < D.n; k++) { if (D.slotB[k] < 0 || D.t0[k] >= 0) continue; const dx = D.at[k * 3] - camOv.t.x, dz = D.at[k * 3 + 2] - camOv.t.z; if (dx * dx + dz * dz > 900 * 900) continue; const f = D.foot(k); if (f) cand.push({ s: k, h: f.h }); }
        cand.sort((a, b) => b.h - a.h); for (const c0 of cand.slice(0, s.kill)) kills.push(c0.s);
        if (kills.length && s.killCam) {
          const k = kills[0], f = D.foot(k), b = new THREE.Vector3(D.at[k * 3], f.floor + f.h * 0.4, D.at[k * 3 + 2]);
          const dir = b.clone().sub(camOv.p).setY(0).normalize();
          camOv = { p: b.clone().addScaledVector(dir, -s.killCam).setY(f.floor + f.h * 0.5 + s.killCam * 0.12), t: b };
        }
      }
      let killed = 0;
      const T0 = performance.now(); let frames = 0, worst = 0, last = T0, booms = 0, f0 = g.renderer.info.render.frame, over20 = 0, over34 = 0;
      while (performance.now() - T0 < s.secs * 1000) {
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now(); const fr = g.renderer.info.render.frame; if (fr !== f0) { frames++; f0 = fr; const gap = now - last; if (frames > 3) { worst = Math.max(worst, gap); if (gap > 20) over20++; if (gap > 34) over34++; } last = now; }
        const t = (now - T0) / 1000;
        if (s.path && s.path.length > 1 && camOv) {      // 依實際經過的時間沿路徑前進（速度 m/s），鏡頭看向前方略低處
          let d = (s.speed || 400) * t, k = 0;
          for (; k < s.path.length - 2; k++) { const a = s.path[k], b = s.path[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); if (d <= L) break; d -= L; }
          const a = s.path[k], b = s.path[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1, u = Math.min(1, d / L);
          camOv.p.set(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u);
          camOv.t.set(camOv.p.x + (b[0] - a[0]) / L * 1000, camOv.p.y + (b[1] - a[1]) / L * 1000 - 120, camOv.p.z + (b[2] - a[2]) / L * 1000);
        }
        if (s.boom && camOv && t > booms * s.boom + 1.5) {      // 視線和雲頂高度相交處（雲裡面）的爆炸
          booms++; const dir = camOv.t.clone().sub(camOv.p).normalize();
          const yT = (g.world.cloudTop || 3000) - 250; const k = dir.y < -0.05 ? (camOv.p.y - yT) / -dir.y : 2500;
          const p = camOv.p.clone().addScaledVector(dir, Math.min(9000, Math.max(800, k))).add(new THREE.Vector3((booms % 3 - 1) * 300, 0, (booms % 2) * 300));
          g.fx.explosion(p, 3);
        }
        if (killed < kills.length && t > (s.killAt ?? 2) + killed * (s.killGap || 4)) {
          const D = (window as any).__des, k = kills[killed++], f = D.foot(k);
          D.blast(D.at[k * 3], f.floor + f.h * 0.5, D.at[k * 3 + 2], 6, 72 * 20, 0);
        }
        if (s.dive) { const i = Math.min(s.dive.length - 1, Math.floor(t / (s.secs / s.dive.length))); const top = g.world.cloudTop || 3000; if ((pl as any)._dv !== i) { (pl as any)._dv = i; pl.pos.y = s.dive[i] > 1000 ? s.dive[i] : top + s.dive[i]; } }
        const fps = frames / Math.max(0.001, t);
        say(`AUTOLOOK  ${s.label}  地面月光 ${look.MOON_GROUND.value}  雲中 ${MIST_STATE.inCloud.toFixed(2)}（${Math.round(performance.now() - MIST_STATE.readAt)}ms 前）\n月光 ${look.MOON_LIGHT.k}  點光源 ${look.CLOUD_PL_GAIN.value}  ${t.toFixed(0)}/${s.secs}s\n雲影 模式${look.CLOUD_SH.uCsMode.value} K${look.CLOUD_SH.uCsK.value.toFixed(2)} 方向${look.CLOUD_SH.uCsSun.value.toArray().map((v: number) => v.toFixed(2)).join(',')} P${look.CLOUD_SH.uCsP.value.toArray().map((v: number) => v.toFixed(0)).join(',')} 修補${look.SHADOW_DIR.on ? 1 : 0}  火場 ${TREE_FIRE.count()}  樹 ${g.world.trees3 ? g.world.trees3.count() : '-'}  FPS ${fps.toFixed(1)}  最慢 ${worst.toFixed(0)}ms  超過20ms ${over20} 幀／超過34ms ${over34} 幀${probeTxt}`);
      }
      if (s.perf) { let gp = ''; if (g.gpuCapture) { const L = g.gpuCapture.takeLive(); g.gpuCapture.live = false; const tot = Object.values(L.ms as Record<string, number>).reduce((a, b) => a + b, 0); gp = `  GPU 雲 ${(L.ms.cloudsComposer || 0).toFixed(2)} ms／全部 ${tot.toFixed(2)} ms`; }
        results.push(`${s.label}: ${(frames / s.secs).toFixed(1)} FPS, 最慢 ${worst.toFixed(0)} ms, >20ms ${over20}, >34ms ${over34}${gp}`); }
    }
  } while (cfg.loop);
  clearInterval(keep);
  say('AUTOLOOK 完成\n' + results.join('\n'));
  // 等設定檔換新的 run 編號：重新載入頁面（同時讀到新版的 index.html），再跑一輪
  for (;;) {
    await sleep(3000);
    try { const r = await fetch(CFG_URL, { cache: 'no-store' }); if (!r.ok) continue; const c2 = await r.json(); if (c2 && c2.on && c2.run !== cfg.run) { location.reload(); return; } } catch { /* 繼續等 */ }
  }
}
