/**
 * 45.97：導演電腦上的自動測試（只在 localhost、而且網址帶 ?azrtest=… 時執行；正常遊玩完全不會跑）。
 * 導演規定：只能在他現有的 Chrome 開一個新分頁、不能全螢幕。所以測試頁自己跑完、把結果 POST 到本機伺服器的 /__azr_report，最後自己關掉分頁。
 *   boot：從載入頁面到主選單，每一幀的間隔（找卡住的時段）、開機訊息與進度
 *   pullg：第三關以外照 ?map=（預設 D01）出擊，淡入後 3 秒開始拉桿 5 秒，記錄超過 50 ms 的幀
 *   nuke：第三關自由飛行，在 ?x=&z= 的地面引爆核彈，30 秒後統計爆心周圍的建築（各距離帶的總數、倒塌、還站著）＋幾張畫面
 * 參數 nonce=1：雲的著色器加一個隨機定義，讓瀏覽器與驅動的著色器快取都失效（重現「第一次」的編譯）
 */
import { nukeRangeTest } from './NukeRange';
import * as THREE from 'three';
import { photoStreamLoaded, U_D3QA, U_D3RI } from '../render/d03PhotoStream';
import { WEAPONS } from '../data/weapons';
import { terrainHeight, groundHeight } from '../world/terrain';
import { CLOUD_SH } from '../render/linear';
import { SMOKE_AB, FX_FLK, FX_FOCAL } from '../render/Effects';
import { COL_FX } from '../render/CollapseFx';
import { PERF } from '../core/Perf';
import { T101F } from '../world/t101Fall';
import { DESTRUCT } from '../world/destruct';

const Q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
export const AZR_TEST = (typeof location !== 'undefined' && (location.hostname === '127.0.0.1' || location.hostname === 'localhost')) ? (Q.get('azrtest') || '') : '';
export const AZR_NONCE = AZR_TEST && Q.get('nonce') ? String(Math.floor(Math.random() * 1e9)) : '';
const T0 = performance.now();
const gaps: { t: number; ms: number; msg: string }[] = [];
let hidSeen = false; document.addEventListener('visibilitychange', () => { if (document.hidden) hidSeen = true; });
let lastF = T0, frames = 0;
const msgNow = () => { const el = document.querySelector('[role="status"]'); return el ? (el.textContent || '').replace(/\s+/g, ' ').slice(0, 160) : ''; };
if (AZR_TEST) {
  const f = () => { const n = performance.now(); frames++; if (n - lastF > 50) gaps.push({ t: +((lastF - T0) / 1000).toFixed(2), ms: Math.round(n - lastF), msg: msgNow() + (document.hidden || hidSeen ? ' [HIDDEN]' : '') + (document.hasFocus() ? '' : ' [nofocus]') }); hidSeen = false; lastF = n; requestAnimationFrame(f); };
  requestAnimationFrame(f);
}
// 46.88：記下主控台的警告與錯誤（雲 v2 的「找不到目標程式碼」、Shader Error）
const conLog: string[] = [];
if (AZR_TEST) for (const k of ['warn', 'error'] as const) { const o = console[k].bind(console); console[k] = (...a: any[]) => { try { const s0 = String(a[0]); if (!s0.startsWith('[stall]')) conLog.push(k + ': ' + a.map((x) => String(x)).join(' ').slice(0, 300)); } catch { /* */ } o(...a); }; }
if (AZR_TEST) { let hooked = false; setInterval(() => { const g = (window as any).__game; const r = g?.renderer; if (!r || hooked) return; hooked = true; const o = r.renderBufferDirect.bind(r); let n = 0; r.renderBufferDirect = (cam: any, sc: any, geo: any, mat: any, obj: any, grp: any) => { try { return o(cam, sc, geo, mat, obj, grp); } catch (e: any) { if (n++ < 3) conLog.push('rbd: ' + e.message + ' obj=' + obj?.type + ':' + obj?.name + ' parent=' + obj?.parent?.name + '/' + obj?.parent?.parent?.name + ' mat=' + mat?.name + ' morphAttr=' + Object.keys(geo?.morphAttributes || {}).join(',') + ' infl=' + (obj?.morphTargetInfluences ? obj.morphTargetInfluences.length : 'none') + ' inst=' + !!obj?.isInstancedMesh + ' sc=' + sc?.type + ' cam=' + cam?.type); } }; }, 300); }      // 47.01 診斷
if (AZR_TEST) window.addEventListener('error', (e) => { if (conLog.length < 60) conLog.push('uncaught: ' + (e.message || '') + ' :' + e.lineno + ':' + e.colno + ' ' + String(e.error && e.error.stack || '').slice(0, 600)); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function report(name: string, data: any) {
  try { if (Array.isArray(data?.shots)) data.shotHead = data.shots.map((s: string) => String(s).slice(String(s).indexOf('|') + 1, String(s).indexOf('|') + 24)); } catch { /* 忽略 */ }
  try { await fetch('/__azr_report?name=' + encodeURIComponent(name), { method: 'POST', body: JSON.stringify(data) }); } catch (e) { console.warn('[azrtest] report', e); }
}
const DEG_T = Math.PI / 180;
async function snap(g: any, label: string, pre?: () => void, post2?: () => void): Promise<string> {
  // 45.97：在遊戲把這一幀畫到畫布之後（包住 post.render）立刻讀畫布；畫布沒有保留繪製緩衝，晚一點讀會是全黑
  return new Promise((res) => {
    const post = g.post, orig = post.render;
    let done = false;
    post.render = function (...a: any[]) {
      if (!done) pre?.();
      const r = orig.apply(this, a);
      if (!done) post2?.();
      if (!done) { done = true; post.render = orig; try { res(label + '|' + (g.renderer.domElement as HTMLCanvasElement).toDataURL('image/jpeg', 0.8)); } catch { res(label + '|'); } }
      return r;
    };
    setTimeout(() => { if (!done) { done = true; post.render = orig; res(label + '|timeout'); } }, 5000);
  });
}
/** 45.97：截圖裡幾個區塊的平均 RGB（區塊用畫面比例 x0,y0,x1,y1） */
async function avgRGB(shot: string, rects: Record<string, number[]>): Promise<any> {
  const url = shot.slice(shot.indexOf('|') + 1); if (!url.startsWith('data:')) return null;
  const img = new Image(); await new Promise((r) => { img.onload = r; img.onerror = r; img.src = url; });
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const cx = cv.getContext('2d')!; cx.drawImage(img, 0, 0);
  const out: any = {};
  for (const k in rects) { const [a, b, c, d] = rects[k]; const x0 = Math.round(a * img.width), y0 = Math.round(b * img.height), w = Math.max(1, Math.round((c - a) * img.width)), h = Math.max(1, Math.round((d - b) * img.height)); const px = cx.getImageData(x0, y0, w, h).data; let r = 0, g2 = 0, bb = 0; for (let i = 0; i < px.length; i += 4) { r += px[i]; g2 += px[i + 1]; bb += px[i + 2]; } const n = px.length / 4; out[k] = [Math.round(r / n), Math.round(g2 / n), Math.round(bb / n)]; }
  return out;
}
/** 45.97：截圖統計：beige = 亮米黃色像素數（紙片牆）、dark = 中央區塊平均亮度 */
async function imgStat(shot: string, rect = [0.3, 0.25, 0.7, 0.65]): Promise<{ beige: number; mean: number; dark?: number }> {
  const url = shot.slice(shot.indexOf('|') + 1); if (!url.startsWith('data:')) return { beige: -1, mean: -1 };
  const img = new Image(); await new Promise((r) => { img.onload = r; img.onerror = r; img.src = url; });
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const cx = cv.getContext('2d')!; cx.drawImage(img, 0, 0);
  const px = cx.getImageData(0, 0, img.width, img.height).data; let beige = 0, dark = 0;
  for (let i = 0; i < px.length; i += 4) { if (px[i] > 140 && px[i + 1] > 120 && px[i] > px[i + 2] + 25) beige++; if (px[i] + px[i + 1] + px[i + 2] < 120) dark++; }
  const [a, b, c, d] = rect, x0 = Math.round(a * img.width), y0 = Math.round(b * img.height), w = Math.round((c - a) * img.width), h = Math.round((d - b) * img.height);
  const q = cx.getImageData(x0, y0, w, h).data; let m = 0; for (let i = 0; i < q.length; i += 4) m += (q[i] + q[i + 1] + q[i + 2]) / 3;
  return { beige, dark, mean: +(m / (q.length / 4)).toFixed(1) };
}
/** 每次藏一個物件拍一張，看哪一個物件造成某個現象 */
async function hideEach(g: any, label: string, objs: [string, THREE.Object3D[]][], rect?: number[]) {
  const base = await snap(g, label + '_base'), res: any[] = [{ hide: '-', ...(await imgStat(base, rect)) }];
  for (const [name, os] of objs) {
    const keep: boolean[] = [];
    const sh = await snap(g, label + '_no_' + name, () => { os.forEach((o, i) => { keep[i] = o.visible; o.visible = false; }); }, () => { os.forEach((o, i) => { o.visible = keep[i]; }); });
    res.push({ hide: name, ...(await imgStat(sh, rect)) });
  }
  return res;
}
export async function azrTest() {
  if (!AZR_TEST) return;
  const W = window as any;
  for (let i = 0; i < 1200 && !(W.__game && W.__game.screens?.current === 'menu' && !W.__game.bootWarming); i++) await sleep(250);
  const g = W.__game;
  if (g.bgIndex) { const tb = performance.now(); await g.bgIndex; console.info('[perf] 測試：等背景建築索引', Math.round(performance.now() - tb), 'ms（模擬玩家停在選單）'); }      // 46.15
  const out: any = { test: AZR_TEST, version: (W.__azrVersion || ''), nonce: AZR_NONCE, ua: navigator.userAgent, size: [innerWidth, innerHeight, devicePixelRatio], bootMs: Math.round(performance.now() - T0) };
  if (AZR_TEST === 'boot') {
    out.gaps = gaps.filter((x) => x.ms > 200);
    out.programs = (g.renderer.info.programs || []).length;
  } else {
    g.pause = () => { /* 測試中不自動暫停 */ };
    const map = Q.get('map') || (AZR_TEST === 'nuke' || AZR_TEST === 'smoke' || AZR_TEST === 'cityfly' || AZR_TEST === 'flick' || AZR_TEST === 'bldflick' || AZR_TEST === 'sports' || AZR_TEST === 'ridgesweep' ? 'D03' : 'D01');
    // 46.89：?ac= 指定玩家機種（models 測試用）
    if (Q.get('ac')) { const pu = (g.roster.allies || []).find((u: any) => u.slot === 'player'); if (pu) pu.aircraft = Q.get('ac'); out.acReq = Q.get('ac'); }
    if (Q.get('weather')) { (g.roster.settings as any).weather = Q.get('weather'); out.weather = Q.get('weather'); }      // 46.91：指定天氣（cloudtour 用）
    const st = g.roster.settings; st.mission = map === 'D03M' ? 'D03' : map; st.story = false; if (st.mission === 'D03') st.d03Mission = map === 'D03M';
    const soakFree = AZR_TEST === 'soak' && Q.get('free') === '1';
    g.launch(AZR_TEST === 'nukerange' || AZR_TEST === 'nuke' || AZR_TEST === 'smoke' || AZR_TEST === 'cityfly' || AZR_TEST === 'flick' || AZR_TEST === 'bldflick' || AZR_TEST === 'sports' || AZR_TEST === 'ridgesweep' ? true : AZR_TEST === 'soak' ? soakFree : undefined);
    for (let i = 0; i < 800 && (g.compilingSortie !== null || g.fxWarm > 0 || g.mode !== 'playing'); i++) await sleep(250);
    // 45.97：核爆／煙的畫面測試固定在白天（關卡時間會走，第三關 18:00 後每 30 秒 1 小時，拍到後面全黑）
    if (AZR_TEST === 'nuke' || AZR_TEST === 'smoke' || AZR_TEST === 'cityfly' || AZR_TEST === 'flick' || AZR_TEST === 'bldflick' || AZR_TEST === 'sports') { const hr = +(Q.get('hour') || 13); g.atmosphere.startClock(hr, 1e7); out.hour = hr; /* 45.97：時間幾乎不動但照常更新光線（autoHour = false 時光線根本不會套用，停在出擊時的 17:00） */ }
    const tIn = performance.now(); gaps.length = 0;
    if (AZR_TEST === 'debrief') {
      // 45.97：戰果報告畫面的實機截圖：打一場（自動擊墜、發射飛彈），勝利結束，戰果報告出現後分三個階段各停 8 秒，
      //   每個階段開始時回報 debrief_shot_<階段>（測試端收到就截螢幕）
      const sim = g.sim, pl = sim.player, inp = g.input;
      Object.assign(g.cheats, { noDamage: true, infMissiles: true, noMslCooldown: true }); g.applyCheats();
      inp.keys.add('ShiftLeft');
      for (let i = 0; i < 14; i++) {
        await sleep(2500);
        inp.keyPressed.add('KeyF'); inp.keys.add('KeyF'); setTimeout(() => inp.keys.delete('KeyF'), 120);
        const e = sim.enemies.filter((a: any) => a.active && a.alive !== false)[0];
        if (e) sim.destroy(e, i % 3 === 2 && sim.wingmen[0] ? sim.wingmen[0] : pl, 'msl');
      }
      inp.keys.clear();
      if (Q.get('fail') === '1') sim.endMission('defeat', 'test'); else sim.endMission('victory', 'test');
      for (let i = 0; i < 120 && g.mode !== 'result'; i++) await sleep(250);
      await sleep(4500);
      await report('debrief_shot_compact', {});
      await sleep(8000);
      const tog = Array.from(document.querySelectorAll('.db-root button')).find((b) => /詳細/.test(b.textContent || '')) as HTMLButtonElement | undefined; tog?.click();
      await sleep(2500);
      await report('debrief_shot_detail', {});
      await sleep(8000);
      out.ok = !!document.querySelector('.db-root');
    } else if (AZR_TEST === 'soak') {
      // 45.97（使用者：所有視覺效果、敵我變化都要在讀取黑幕預熱完成）：出擊後把各種狀況都跑一遍，記下所有遲到的著色器編譯、貼圖上傳與卡頓
      { const R = g.renderer, r0 = R.render.bind(R), set = (W.__azrScenes = new Set<any>()); R.render = (sc: any, cam: any) => { if (sc && sc.isObject3D) set.add(sc); return r0(sc, cam); }; }
      const sim = g.sim, inp = g.input, pl = sim.player, c = g.camCtl, R = g.renderer;
      Object.assign(g.cheats, { noDamage: true, infMissiles: true, noMslCooldown: true, infFlares: true, noFlareCooldown: true }); g.applyCheats();
      const T0s = performance.now(), now = () => (performance.now() - T0s) / 1000, at = (sec: number) => sleep(Math.max(0, T0s + sec * 1000 - performance.now()));
      const log: any[] = [], tex: any[] = []; const mark = (what: string) => log.push({ t: +now().toFixed(1), what });
      const press = (code: string) => { inp.keyPressed.add(code); inp.keys.add(code); setTimeout(() => inp.keys.delete(code), 120); };
      const texSample = () => tex.push({ t: +now().toFixed(0), tex: R.info.memory.textures, geo: R.info.memory.geometries, prog: (R.info.programs || []).length });
      let sunLook = false; const u0 = c.update.bind(c);
      c.update = (...a: any[]) => { const r = u0(...a); if (sunLook) { const sd = g.world.sunDir; c.camera.lookAt(c.camera.position.clone().addScaledVector(sd, 1000)); c.camera.updateMatrixWorld(true); } return r; };
      const D = Number(Q.get('dur') || 150);
      inp.keys.add('ShiftLeft'); mark('afterburner');
      const timeline: [number, string, () => void][] = [];
      for (let t = 3; t < D - 5; t += 3) timeline.push([t, 'weapon+fire', () => { press('KeyR'); setTimeout(() => press('KeyF'), 300); }]);
      for (let t = 5; t < D - 5; t += 6) timeline.push([t, 'gun', () => { inp.keys.add('Space'); setTimeout(() => inp.keys.delete('Space'), 1000); }]);
      for (let t = 7; t < D - 5; t += 9) timeline.push([t, 'flare', () => press('KeyG')]);
      for (let t = 4; t < D - 5; t += 8) timeline.push([t, 'view', () => press('KeyV')]);
      for (let t = 9; t < D - 5; t += 11) timeline.push([t, 'highG', () => { inp.keys.add('KeyC'); inp.keys.add('KeyS'); setTimeout(() => { inp.keys.delete('KeyC'); inp.keys.delete('KeyS'); }, 2000); }]);
      for (let t = 6; t < D - 5; t += 10) timeline.push([t, 'target', () => press('KeyT')]);
      timeline.push([15, 'wingSpecial', () => press('Digit4')], [16, 'wingAttack', () => press('Digit1')]);
      for (let t = 12; t < D - 5; t += 12) timeline.push([t, 'killEnemy', () => { const e = sim.enemies.filter((a: any) => a.active && a.alive !== false); const v = e.sort((a: any, b: any) => a.pos.distanceToSquared(pl.pos) - b.pos.distanceToSquared(pl.pos))[0]; if (v) sim.destroy(v, pl, 'msl'); }]);
      timeline.push([25, 'sunLook', () => { sunLook = true; setTimeout(() => { sunLook = false; }, 3000); }]);
      timeline.push([35, 'playerHit', () => { g.cheats.noDamage = false; g.applyCheats(); try { sim.damage(pl, 35, null, 'msl'); } catch { /* 略過 */ } g.cheats.noDamage = true; g.applyCheats(); }]);
      // 45.97：第三關照實際的時鐘（18:00 起每 30 秒一小時）自然跨過 18:00 與 05:45（不跳時間）；其他關照舊跳幾個時刻
      if (map.startsWith('D03')) { const rf = (h: number) => (h >= 18 || h < 5.75 ? 30 : 120); timeline.push([40, 'clock 17.8 natural', () => { g.atmosphere.startClock(17.8, rf(17.8), rf); }], [100, 'clock 5.6 natural', () => { g.atmosphere.startClock(5.6, rf(5.6), rf); }]); }
      else for (const [t, h] of [[45, 6], [58, 12], [71, 18.5], [84, 22], [97, 2], [110, 5.5]] as [number, number][]) timeline.push([t, 'hour ' + h, () => { g.atmosphere.startClock(h, 120); }]);
      if (map.startsWith('D03')) {
        timeline.push([120, 'nuke', () => { const p = pl.pos.clone().addScaledVector(pl.state.fwd, 6000); p.y = terrainHeight(p.x, p.z) + 1; sim.nukeStrike(p, pl, WEAPONS.NUKE); }]);
        timeline.push([123, 'collapse', () => { const Dd = W.__des; let n = 0; for (let k = 0; k < Dd.n && n < 6; k++) { if (Dd.slotB[k] < 0 || Dd.t0[k] >= 0) continue; const dx = Dd.at[k * 3] - pl.pos.x, dz = Dd.at[k * 3 + 2] - pl.pos.z; if (dx * dx + dz * dz < 2500 * 2500) { Dd.damage(k, 1e5, Dd.at[k * 3], Dd.at[k * 3 + 1], Dd.at[k * 3 + 2], 1.5); n++; } } }]);
      }
      // 45.97：perfwin=起,迄 秒，錄這段每幀的 CPU 分段，找出卡頓幀是哪一段花的時間
      const pw = (Q.get('perfwin') || '').split(',').map(Number);
      if (pw.length === 2 && pw[1] > pw[0]) timeline.push([pw[0], 'perf start', () => { PERF.start(); }], [pw[1], 'perf stop', () => { PERF.stop(); const S = PERF.summary(); out.perf = { seconds: S.seconds, frameMs: S.frameMs, cpuMax: Object.fromEntries(Object.entries(S.cpu).map(([k, v]) => [k, v.max])), worst: S.worstFrames.slice(0, 12).map((f) => ({ t: +((f.t - T0s) / 1000).toFixed(2), dt: Math.round(f.dt), long: f.long, tag: f.tag, cpu: Object.fromEntries(Object.entries(f.cpu).filter(([, v]) => v > 2).map(([k, v]) => [k, Math.round(v)])), n: f.n })) }; }]);
      timeline.sort((a, b) => a[0] - b[0]);
      texSample(); gaps.length = 0; W.__lateCompiles = [];
      let ti = 0;
      for (let s2 = 0; s2 <= D; s2++) {
        await at(s2);
        while (ti < timeline.length && timeline[ti][0] <= s2) { const [, n, f] = timeline[ti++]; try { f(); mark(n); } catch (e) { mark(n + ' ERR ' + e); } }
        if (s2 % 10 === 0) texSample();
        if (!pl.alive) { mark('player dead'); break; }
      }
      inp.keys.clear();
      const near = (t: number) => log.filter((l) => Math.abs(l.t - t) < 1.6).map((l) => l.what).join(',');
      out.map = map; out.free = soakFree;
      out.late = (W.__lateCompiles || []).map((r: any) => ({ t: r.t, users: r.users, diff: r.diff, ms: r.frameMs, rt: r.rt, key: r.key, src: r.src, vol: r.vol }));
      out.stalls = ((W.__stalls as any[]) || []).filter((x) => x.mode === 'playing' && x.gap > 50).slice(-40);
      out.gaps = gaps.filter((x) => x.ms > 50).map((x) => { const t = +(x.t - (T0s - T0) / 1000).toFixed(2); return { t, ms: x.ms, near: near(t), msg: x.msg }; });
      out.tex = tex; out.log = log; out.poolLog = W.__poolLog || [];
    } else if (AZR_TEST === 'pullg') {
      // 45.97：遲到編譯的使用者也在其他場景（後製、前景、覆蓋層）裡找：記下每一格畫過的場景
      { const R = g.renderer, r0 = R.render.bind(R), set = (W.__azrScenes = new Set<any>()); R.render = (sc: any, cam: any) => { if (sc && sc.isObject3D) set.add(sc); return r0(sc, cam); }; }
      await sleep(3000);
      const tPull = performance.now(); g.input.keys.add('KeyS');
      await sleep(5000); g.input.keys.delete('KeyS');
      await sleep(3000);
      out.pullAt = +((tPull - tIn) / 1000).toFixed(2);
      out.gaps = gaps.filter((x) => x.ms > 50).map((x) => ({ ...x, t: +(x.t - (tIn - T0) / 1000).toFixed(2) }));
      out.late = (W.__lateCompiles || []).map((r: any) => ({ t: r.t, name: r.name, users: r.users, diff: r.diff, ms: r.frameMs, rt: r.rt, key: r.key }));
    } else if (AZR_TEST === 'smoke') {
      // 45.97：倒塌黑煙／灰煙、會議中心黑煙：打倒幾棟城市建築與會議中心，各拍 2、5、9 秒
      const D = W.__des, sim = g.sim, pl = sim.player, c = g.camCtl; sim.cheats.freezePlayer = true;
      let camP = new THREE.Vector3(), camT = new THREE.Vector3();
      const u0 = c.update.bind(c);
      c.update = (...a: any[]) => { const r = u0(...a); c.camera.position.copy(camP); c.camera.lookAt(camT); c.camera.updateMatrixWorld(true); return r; };
      const shots: string[] = [];
      const shoot = async (tag: string, x: number, z: number, slots: number[]) => {
        const gy = terrainHeight(x, z);
        camP.set(x - 900, gy + 260, z - 300); camT.set(x, gy + 80, z); pl.pos.set(x - 1000, gy + 600, z - 300);
        await sleep(3000); shots.push(await snap(g, tag + '_before'));
        for (const s2 of slots) D.damage(s2, 1e5, D.at[s2 * 3], D.at[s2 * 3 + 1], D.at[s2 * 3 + 2], 1.5);
        // 45.97：照遊戲時間等（之前用牆上時間、量測那段 prev += 4 估錯，city_t9 其實只有 5 秒左右）
        const s0 = sim.time; for (const t of [2, 5, 9]) {
          for (let k = 0; k < 400 && sim.time - s0 < t; k++) await sleep(50); shots.push(await snap(g, tag + '_t' + t));
          if (t === 5 && tag === 'city') {      // 45.97：那團黑煙是哪一個粒子池畫的
            const fx = g.fx; const pools: [string, THREE.Object3D[]][] = ['smoke', 'skirt', 'wisp', 'exBig', 'exA', 'exB', 'fball', 'fire'].filter((k) => fx[k]?.objects).map((k) => [k, fx[k].objects]);
            const cd = g.world.scene.getObjectByName('collapseDebris'); if (cd) pools.push(['collapseDebris', [cd]]);
            out.smokeDiag = await hideEach(g, 'city_t5', pools);
          }
        }
      };
      // 城市：建築最密的 500 m 格，挑離中心最近的 5 棟
      const cell = new Map<string, number[]>();
      for (let k = 0; k < D.n; k++) { if (D.slotB[k] < 0) continue; const key = Math.floor(D.at[k * 3] / 500) + ',' + Math.floor(D.at[k * 3 + 2] / 500); (cell.get(key) || cell.set(key, []).get(key)!).push(k); }
      let bestK = '', bestN = 0; for (const [key, v] of cell) if (v.length > bestN) { bestN = v.length; bestK = key; }
      const [ci, cj] = bestK.split(',').map(Number), bx = (ci + 0.5) * 500, bz = (cj + 0.5) * 500;
      const near = cell.get(bestK)!.sort((a, b) => Math.hypot(D.at[a * 3] - bx, D.at[a * 3 + 2] - bz) - Math.hypot(D.at[b * 3] - bx, D.at[b * 3 + 2] - bz)).slice(0, 5);
      // 前後對照：同一區、相鄰的兩組建築，先用改之前的煙（old），散掉後再用這版的煙
      const all = cell.get(bestK)!.sort((a, b) => Math.hypot(D.at[a * 3] - bx, D.at[a * 3 + 2] - bz) - Math.hypot(D.at[b * 3] - bx, D.at[b * 3 + 2] - bz));
      SMOKE_AB.old = true; await shoot('cityOLD', bx, bz, all.slice(5, 10)); SMOKE_AB.old = false;
      await sleep(14000);
      await shoot('city', bx, bz, near);
      const cc = (D.regions || []).find((q: any) => /center|會議/.test(q.name));
      if (cc) await shoot('center', cc.cx, cc.cz, [cc.slot]); else out.noCenter = (D.regions || []).map((q: any) => q.name);
      out.shots = shots;
      out.gaps = gaps.filter((x) => x.ms > 100).map((x) => ({ ...x, t: +(x.t - (tIn - T0) / 1000).toFixed(2) }));
    } else if (AZR_TEST === 'cloudpitch') {
      // 46.88：雲型 v2 與凝結雲減半的檢查：在指定高度（&alt= 公尺）劇烈俯仰 12 秒（拉 2 秒、推 1 秒交替，High-G 拉），每 1.5 秒拍一張追尾視角
      const sim = g.sim, pl = sim.player, inp = g.input, alt = +(Q.get('alt') || 3000);
      Object.assign(g.cheats, { noDamage: true }); g.applyCheats();
      const hr = +(Q.get('hour') || 13); g.atmosphere.startClock(hr, 1e7); out.hour = hr;
      if (Q.get('vapor')) { const { VAPOR_CFG } = await import('../render/wingVapor'); VAPOR_CFG.amount = +Q.get('vapor')!; if (Q.get('vapa')) VAPOR_CFG.alpha = +Q.get('vapa')!; out.vapa = VAPOR_CFG.alpha; out.vapor = VAPOR_CFG.amount; }
      pl.pos.y = alt; await sleep(4000);
      const shots: string[] = [], t0 = performance.now();
      const hold = async (keys: string[], ms: number) => { keys.forEach((k) => inp.keys.add(k)); const e = performance.now() + ms; while (performance.now() < e) { if (performance.now() - t0 > shots.length * 1500) shots.push(await snap(g, 'pitch_' + shots.length)); else await sleep(30); } keys.forEach((k) => inp.keys.delete(k)); };
      for (let i = 0; i < 4; i++) { await hold(['KeyC', 'KeyS'], 2000); await hold(['KeyW'], 1000); }
      out.shots = shots; out.altEnd = Math.round(pl.pos.y);
      out.late = (W.__lateCompiles || []).map((r: any) => ({ t: r.t, name: r.name, key: r.key }));
      out.gaps = gaps.filter((x) => x.ms > 100).map((x) => ({ ...x, t: +(x.t - (tIn - T0) / 1000).toFixed(2) }));
    } else if (AZR_TEST === 'cloudlab') {
      // 46.91（導演 12-16：「你單獨做出體積雲，然後給我看圖片，不用場景不用飛機，就看雲」）：
      //   出擊後把場景裡所有東西（地形、海、建築、飛機、特效）藏起來、HUD 與畫面上的介面也藏起來，只剩天空與體積雲。
      //   鏡頭固定在幾個高度與方向，每個視角等 ?wait=（預設 10 秒，讓雲的時間累積收斂）再拍。
      //   ?weather=clear|cloudy|dusk|storm（預設 clear）、?hour=（預設 13）、?views=名稱:px,py,pz,tx,ty,tz;…（公尺）換視角。
      //   比較舊雲：網址加 &cloudv2=0
      const sim = g.sim, pl = sim.player, c = g.camCtl; sim.cheats.freezePlayer = true; (sim as any).finish = () => {};
      Object.assign(g.cheats, { noDamage: true }); g.applyCheats();
      const wx = Q.get('weather') || 'clear'; try { g.atmosphere.autoWeather = false; g.atmosphere.setWeather(wx); g.atmosphere.weatherAge = 1e6; /* 直接換好，不要 120 秒後自己隨機換天氣 */ } catch (e) { out.weatherErr = String(e); }
      const hr = +(Q.get('hour') || 13); g.atmosphere.startClock(hr, 1e7); out.hour = hr; out.weather = wx;
      out.cloudV2 = !/[?&]cloudv2=0(?:&|$)/.test(location.search);
      const hideScene = () => { for (const o of g.world.scene.children as THREE.Object3D[]) { if ((o as any).isLight || (o as any).isCamera) continue; o.visible = false; } };
      hideScene();
      const cv = g.renderer.domElement as HTMLCanvasElement;
      for (const el of Array.from(document.body.children) as HTMLElement[]) { if (el !== cv && !el.contains(cv)) el.style.visibility = 'hidden'; }
      const camP = new THREE.Vector3(), camT = new THREE.Vector3(); const u0 = c.update.bind(c);
      c.update = (...a: any[]) => { const r = u0(...a); (sim as any).outOfAreaTimer = 0; hideScene(); c.camera.layers.set(31); /* 第五輪：海面上一串黑點＝島上的樹（每幀被重新設成看得見），改用鏡頭圖層整個不畫場景 */ c.camera.position.copy(camP); c.camera.lookAt(camT); c.camera.updateMatrixWorld(true); return r; };
      const FT2M = 0.3048;
      const V: [string, number[], number[]][] = [
        ['01_由下往上看_3000ft', [0, 3000 * FT2M, 0], [0, 4200, -30000]],
        ['02_平視_10000ft', [0, 10000 * FT2M, 0], [0, 3600, -40000]],
        ['03_平視_20000ft', [0, 20000 * FT2M, 0], [0, 6096, -40000]],
        ['04_俯看雲海_30000ft', [0, 30000 * FT2M, 0], [0, 4500, -30000]],
        ['05_45000ft_平視', [0, 45000 * FT2M, 0], [0, 13716, -40000]],
        ['06_45000ft_俯看', [0, 45000 * FT2M, 0], [0, 6000, -25000]],
        ['07_遠看雲塔_8000ft', [0, 8000 * FT2M, 0], [0, 7000, -80000]],
        ['08_往東平視_15000ft', [0, 15000 * FT2M, 0], [40000, 4572, 0]],
        ['09_往南由下往上_5000ft', [0, 5000 * FT2M, 0], [0, 5500, 30000]],
      ];
      if (Q.get('views')) { V.length = 0; for (const v of (Q.get('views') || '').split(';')) { const [nm, q] = v.split(':'); const a = (q || '').split(',').map(Number); if (a.length === 6) V.push([nm, a.slice(0, 3), a.slice(3)]); } }
      const shots: string[] = [], wait = +(Q.get('wait') || 10000);
      for (const [nm, p, t] of V) {
        camP.set(p[0], p[1], p[2]); camT.set(t[0], t[1], t[2]); pl.pos.set(p[0], p[1] + 500, p[2] + 500);
        try { g.vol?.resetHistory?.(); } catch { /* */ }
        await sleep(wait); shots.push(await snap(g, nm));
      }
      out.shots = shots;
      out.late = (W.__lateCompiles || []).map((r: any) => ({ t: r.t, name: r.name, key: r.key }));
    } else if (AZR_TEST === 'models') {
      // 46.89：新 F-14／F-22／F-35 可動模型：照 ?ac=（預設當前機種）出擊後做 12 秒動作（拉桿、左右滾、左右偏航、減速板、後燃器），每 1 秒拍一張追尾視角
      const sim = g.sim, inp = g.input;
      Object.assign(g.cheats, { noDamage: true }); g.applyCheats();
      const hr = +(Q.get('hour') || 13); g.atmosphere.startClock(hr, 1e7);
      if (Q.get('vapor')) { const { VAPOR_CFG } = await import('../render/wingVapor'); VAPOR_CFG.amount = +Q.get('vapor')!; if (Q.get('vapa')) VAPOR_CFG.alpha = +Q.get('vapa')!; }
      { const { VAPOR_CFG } = await import('../render/wingVapor'); out.vapor = VAPOR_CFG.amount; out.vapa = VAPOR_CFG.alpha; }
      sim.player.pos.y = +(Q.get('alt') || 2500); await sleep(3000);
      const shots: string[] = [], t0 = performance.now();
      const SEQ: [string[], number][] = [[['KeyS'], 2000], [['KeyA'], 1500], [['KeyD'], 1500], [['KeyQ'], 1000], [['KeyE'], 1000], [['KeyX'], 2000], [['ShiftLeft'], 3000]];
      for (const [keys, ms] of SEQ) { if (keys[0] === 'KeyQ' && !W.__mirrorDump) setTimeout(() => { W.__mirrorDumpReq = true; }, 400); keys.forEach((k) => inp.keys.add(k)); const e = performance.now() + ms; while (performance.now() < e) { if (performance.now() - t0 > shots.length * 1000) shots.push(await snap(g, 'm_' + String(shots.length).padStart(2, '0') + '_' + keys.join('+'))); else await sleep(30); } keys.forEach((k) => inp.keys.delete(k)); }
      out.shots = shots; out.ac = sim.player.def?.id || sim.player.type;
      out.mirrorDump = W.__mirrorDump || null;
      out.late = (W.__lateCompiles || []).map((r: any) => ({ t: r.t, name: r.name, key: r.key }));
    } else if (AZR_TEST === 'rigshow') {
      // 46.91（導演：截圖要所有舵面都在動）：飛機定住，直接把舵面輸入設成滿舵，每個姿勢從正後上方、側後方、正側面各拍一張
      const sim = g.sim, pl = sim.player, c = g.camCtl; sim.cheats.freezePlayer = true; (sim as any).finish = () => {};
      Object.assign(g.cheats, { noDamage: true }); g.applyCheats();
      const hr = +(Q.get('hour') || 13); g.atmosphere.startClock(hr, 1e7);
      pl.pos.y = +(Q.get('alt') || 2500); await sleep(3000);
      const ctl = { p: 0, r: 0, y: 0, b: 0, ab: 0, a: 0, t: 0.6, sw: 0, v: 150, ap: 0, gd: 0 };
      const camP = new THREE.Vector3(); let view = 0; const u0 = c.update.bind(c);
      const S: any = pl.state; const setCtl = () => { S.ctlPitch = ctl.p; S.ctlRoll = ctl.r; S.ctlYaw = ctl.y; S.airbrake = ctl.b; S.abVis = ctl.ab; S.afterburner = ctl.ab > 0.5; S.throttle = ctl.t; S.alpha = ctl.a * DEG_T; S.sweep = ctl.sw; S.speed = ctl.v; S.rigApproach = ctl.ap; S.rigGround = ctl.gd; };
      c.update = (...a: any[]) => {
        const r = u0(...a); (sim as any).outOfAreaTimer = 0; setCtl();
        const V = [[-24, 9, 0], [-15, 4, 13], [-2, 0.5, 17], [-15, 4, -13], [-14, 0.6, 0], [-9, 15, 0], [0, 34, 0]][view];      // 6 = 47.03 正上方俯視（量後掠角）      // 正後上方、右後方、右側面、左後方、正後方噴嘴特寫（機身座標：前、上、右）
        camP.copy(pl.pos).addScaledVector(S.fwd, V[0]).addScaledVector(S.up, V[1]).addScaledVector(S.right, V[2]);
        if (view === 6) { c.camera.position.copy(camP); c.camera.up.copy(S.fwd); c.camera.lookAt(pl.pos); c.camera.updateMatrixWorld(true); return r; }
        c.camera.position.copy(camP); c.camera.up.copy(S.up); c.camera.lookAt(pl.pos.x - S.fwd.x * 3, pl.pos.y - S.fwd.y * 3, pl.pos.z - S.fwd.z * 3); c.camera.updateMatrixWorld(true); return r;
      };
      const POSES: [string, Partial<typeof ctl>][] = [['neutral', {}], ['pitch_up', { p: 1 }], ['pitch_down', { p: -1 }], ['roll_right', { r: 1 }], ['roll_left', { r: -1 }], ['yaw_right', { y: 1 }], ['brake', { b: 1 }], ['highAoA', { a: 16 }], ['flaps_low_speed', { v: 60 }], ['flaps_sweep_10deg', { v: 60, sw: 0.2 }], ['flaps_sweep_mid', { v: 60, sw: 0.5 }], ['flaps_sweep_full', { v: 60, sw: 1 }], ['f14_roll_right_spread', { r: 1, sw: 0 }], ['f14_sweep_full', { sw: 1, v: 250 }], ['plan_f14_spread', { sw: 0, v: 250 }], ['plan_f14_le68', { sw: +(Q.get('sw68') || 0.9409), v: 250 }], ['plan_f14_full', { sw: 1, v: 250 }], ['f14_roll_right_sweep_full', { r: 1, sw: 1, v: 250 }], ['f14_takeoff_landing', { v: 60 }], ['f14_maneuver', { a: 14 }], ['f14_dlc_approach', { ap: 1, v: 60 }], ['f14_ground_brake', { gd: 1, t: 0.05, v: 60 }], ['nozzle_idle', { t: 0.05 }], ['nozzle_military', { t: 1 }], ['nozzle_afterburner', { t: 1, ab: 1 }], ['combo_roll_pitch_yaw_brake', { p: 1, r: 1, y: 1, b: 1 }]];
      const shots: string[] = []; out.poses = []; const only = Q.get('poses') ? Q.get('poses')!.split(',') : null;
      for (const [name, v] of POSES) {
        if (only ? !only.some((o) => name.startsWith(o)) : name.startsWith('f14_')) continue;
        Object.assign(ctl, { p: 0, r: 0, y: 0, b: 0, ab: 0, a: 0, t: 0.6, sw: 0, v: 150, ap: 0, gd: 0 }, v);
        for (const vw of (name.startsWith('plan_') ? [6] : name.startsWith('nozzle') ? [4, 0] : name.startsWith('f14_') ? [5, 0, 1, 3] : [0, 1, 2, 3])) { view = vw; await sleep(vw === 0 || vw === 4 || vw === 5 ? 1500 : 600); shots.push(await snap(g, `rig_${name}_${['rear_above', 'right_rear', 'right_side', 'left_rear', 'rear_nozzle', 'top', 'plan'][vw]}`)); }
        out.poses.push(name);
      }
      out.shots = shots; out.ac = pl.def?.id || pl.type;
      out.late = (W.__lateCompiles || []).map((r: any) => ({ t: r.t, name: r.name, key: r.key }));
    } else if (AZR_TEST === 'vapshot') {
      // 47.02 凝結雲量測：飛機定住、強制凝結雲強度（&wk=），依序換分布與濃度（&cfgs=名稱:layout:amount:alpha;…，第一組放 zero:1:0:0 當底圖），
      //   每組從正後方略上、右後方、正側面各拍 &n= 張（煙團是隨機的，平均才準）
      const sim = g.sim, pl = sim.player, c = g.camCtl; sim.cheats.freezePlayer = true; (sim as any).finish = () => {};
      Object.assign(g.cheats, { noDamage: true }); g.applyCheats();
      const { VAPOR_CFG } = await import('../render/wingVapor');
      const hr = +(Q.get('hour') || 13); g.atmosphere.startClock(hr, 1e7);
      pl.pos.y = +(Q.get('alt') || 2500); await sleep(3000);
      const S: any = pl.state; const camP = new THREE.Vector3(); let view = 0; const u0 = c.update.bind(c);
      const V = [[-24, 9, 0], [-15, 4, 13], [-2, 0.5, 17]], VN = ['rear_above', 'right_rear', 'right_side'];
      c.update = (...a: any[]) => {
        const r = u0(...a); (sim as any).outOfAreaTimer = 0;
        S.ctlPitch = 0; S.ctlRoll = 0; S.ctlYaw = 0; S.airbrake = 0; S.speed = 260; S.alpha = 0;
        S.vel.copy(S.fwd).multiplyScalar(-0.07 * 260 / 0.93);      // 煙團相對飛機往後飄（實際飛行：飛機 260 m/s、煙團 0.93 倍）
        const v = V[view]; camP.copy(pl.pos).addScaledVector(S.fwd, v[0]).addScaledVector(S.up, v[1]).addScaledVector(S.right, v[2]);
        c.camera.position.copy(camP); c.camera.up.copy(S.up); c.camera.lookAt(pl.pos.x - S.fwd.x * 3, pl.pos.y - S.fwd.y * 3, pl.pos.z - S.fwd.z * 3); c.camera.updateMatrixWorld(true); return r;
      };
      const cfgs = (Q.get('cfgs') || 'zero:1:0:0;v4687:1:1:1;v4701:1:0.5:0.18;new:2:0.5:0.6').split(';').map((x) => x.split(':'));
      const n = +(Q.get('n') || 4), shots: string[] = [];
      VAPOR_CFG.force = +(Q.get('wk') || 1.2);
      for (const vw of [0, 1, 2]) {
        view = vw;
        for (const [name, lay, am, al, sz] of cfgs) {
          Object.assign(VAPOR_CFG, { layout: +lay, amount: +am, alpha: +al, size: sz ? +sz : 1 });
          await sleep(1200);
          if (vw === 0) { const W2 = window as any, n0 = W2.__vapN || 0, t0 = performance.now(); await sleep(3000); (out.vapRate ??= {})[name] = Math.round(((W2.__vapN || 0) - n0) / ((performance.now() - t0) / 1000)); }      // 47.03：每秒噴出的顆數（主翼、機身、尾翼的噴發點）
          for (let k = 0; k < n; k++) { shots.push(await snap(g, `vs_${VN[vw]}_${name}_${k}`)); await sleep(250); }
        }
      }
      out.shots = shots; out.ac = pl.def?.id || pl.type; out.cfgs = cfgs;
      out.late = (W.__lateCompiles || []).map((r: any) => ({ t: r.t, name: r.name, key: r.key }));
    } else if (AZR_TEST === 'cloudtour') {
      // 46.91（導演：新版的雲多截幾張）：飛機定住在遠處，鏡頭固定在各高度、各方向，每個位置等 9 秒（時間累積穩定）再拍，畫面上沒有飛機
      const sim = g.sim, pl = sim.player, c = g.camCtl; sim.cheats.freezePlayer = true; (sim as any).finish = () => {};
      if (Q.get('hour')) { g.atmosphere.startClock(+Q.get('hour')!, 1e7); out.hour = +Q.get('hour')!; }
      const camP = new THREE.Vector3(), dir = new THREE.Vector3(); const u0 = c.update.bind(c);
      c.update = (...a: any[]) => { const r = u0(...a); (sim as any).outOfAreaTimer = 0; c.camera.position.copy(camP); c.camera.up.set(0, 1, 0); c.camera.lookAt(camP.x + dir.x, camP.y + dir.y, camP.z + dir.z); c.camera.updateMatrixWorld(true); return r; };
      const SPOTS: [string, number, number, number][] = [['1000m_horizon', 1000, 0, 0.02], ['1000m_look_up_cloud_base', 1000, 0.8, 0.45], ['3000m_horizon', 3000, 1.6, 0.0], ['3000m_look_down', 3000, 2.4, -0.35], ['9000m_30000ft_horizon', 9144, 3.2, -0.02], ['9000m_30000ft_look_down', 9144, 4.0, -0.5], ['12000m_horizon', 12000, 4.8, -0.03]];
      const shots: string[] = []; const x0 = pl.pos.x, z0 = pl.pos.z;
      for (const [name, h, yaw, pitch] of SPOTS) {
        camP.set(x0 + 3000, h, z0 + 3000); dir.set(Math.sin(yaw) * Math.cos(Math.atan(pitch)), Math.sin(Math.atan(pitch)), -Math.cos(yaw) * Math.cos(Math.atan(pitch)));
        pl.pos.set(x0, h + 2000, z0 - 6000);
        await sleep(+(Q.get('wait') || 9000)); shots.push(await snap(g, `cloud_${Q.get('weather') || 'clear'}_${name}`));
      }
      out.shots = shots;
    } else if (AZR_TEST === 'sports') {
      // 46.89：運動場改用航照底色：台北本體最大的幾塊運動場，各在 3,000 ft、10,000 ft 斜看一張（鏡頭固定）
      const { loadSports } = await import('../render/SportsFields03');
      const all = (await loadSports()) || [];
      const pick: any[] = [];
      for (const s of all.slice().sort((a: any, b: any) => b.hl * b.hw - a.hl * a.hw)) { if (Math.hypot(s.cx - 18000, s.cz - 32000) > 14000) continue; if (pick.some((p) => Math.hypot(p.cx - s.cx, p.cz - s.cz) < 3000)) continue; pick.push(s); if (pick.length === 3) break; }
      const sim = g.sim, pl = sim.player, c = g.camCtl; sim.cheats.freezePlayer = true; (sim as any).finish = () => {};
      const camP = new THREE.Vector3(), camT = new THREE.Vector3(); const u0 = c.update.bind(c);
      c.update = (...a: any[]) => { const r = u0(...a); (sim as any).outOfAreaTimer = 0; c.camera.position.copy(camP); c.camera.lookAt(camT); c.camera.updateMatrixWorld(true); return r; };
      const shots: string[] = []; out.fields = [];
      for (const [i, s] of pick.entries()) {
        const gy = terrainHeight(s.cx, s.cz);
        for (const ft of [3000, 10000]) {
          const h = ft * 0.3048;      // 遊戲單位＝公尺（HUD 用 ×3.28084 換英尺）
          camP.set(s.cx - h * 0.55, gy + h, s.cz - h * 0.2); camT.set(s.cx, gy, s.cz); pl.pos.set(camP.x, camP.y + 300, camP.z);
          await sleep(+(Q.get('wait') || 12000)); shots.push(await snap(g, `sports${i}_${ft}ft`));
        }
        out.fields.push({ kind: s.kind, cx: Math.round(s.cx), cz: Math.round(s.cz), size: [Math.round(s.hl * 2), Math.round(s.hw * 2)] });
      }
      out.shots = shots;
    } else if (AZR_TEST === 'ridgesweep') {
      // 46.89：低空山稜線＋快速甩鏡頭（方格修正的副作用確認）：台北上空 ~600 m 朝陽明山稜線，左右上下快速擺動，每 1 秒拍一張
      const sim = g.sim, pl = sim.player, c = g.camCtl; sim.cheats.freezePlayer = true; (sim as any).finish = () => {};
      const hr = +(Q.get('hour') || 13); g.atmosphere.startClock(hr, 1e7); out.hour = hr;
      const P = new THREE.Vector3(24500, terrainHeight(24500, 26000) + 600, 26000), D = new THREE.Vector3();
      const t0s = performance.now(); const u0 = c.update.bind(c);
      c.update = (...a: any[]) => { const r = u0(...a); (sim as any).outOfAreaTimer = 0; const t = (performance.now() - t0s) / 1000; const yaw = Math.sin(t * 2.4) * 0.45, pit = 0.12 + Math.sin(t * 3.1) * 0.18; D.set(Math.sin(yaw), Math.sin(pit), -Math.cos(yaw)); c.camera.position.copy(P); c.camera.lookAt(P.clone().addScaledVector(D, 1000)); c.camera.updateMatrixWorld(true); return r; };
      pl.pos.set(P.x, P.y + 300, P.z + 200);
      await sleep(+(Q.get('wait') || 8000));
      const shots: string[] = [];
      for (let i = 0; i < 12; i++) { shots.push(await snap(g, 'sweep_' + String(i).padStart(2, '0'))); await sleep(700); }
      out.shots = shots;
    } else if (AZR_TEST === 'nukerange') {
      await nukeRangeTest(g, W, out, Q);
    } else if (AZR_TEST === 'flick') {
      await flickTest(g, W, out);
    } else if (AZR_TEST === 'bldflick') {
      await bldFlickTest(g, W, out);      // 47.02
    } else if (AZR_TEST === 'abflick') {
      await abFlickTest(g, W, out);      // 47.02 後燃器噴口內部閃爍
    } else if (AZR_TEST === 'cityfly') {
      // 45.98（使用者：第三關整張地圖高精細）：全戰區建築。各地拍照，再沿台北市區低空直線飛過，記錄建築分塊建置造成的卡頓
      const sim = g.sim, pl = sim.player, c = g.camCtl, city = g.world.city; sim.cheats.freezePlayer = true;
      (sim as any).finish = () => {};      // 46.00：長時間拍照時任務不結束（上一輪約 8 分鐘後任務流程自己進了戰果報告）
      let camP = new THREE.Vector3(), camT = new THREE.Vector3();
      const u0 = c.update.bind(c);
      let camFn: (() => void) | null = null;      // 46.00：低空飛行時每一幀照時間算鏡頭位置（原本每 100 ms 才移動一次，畫面 60 fps 但鏡頭一秒只動 10 次，看起來一跳一跳）
      c.update = (...a: any[]) => { const r = u0(...a); (sim as any).outOfAreaTimer = 0; if (camFn) camFn(); /* 46.00：拍 58 km 外的隧道時不判定脫離作戰區域（否則 15 秒後跳戰果報告） */  c.camera.position.copy(camP); c.camera.lookAt(camT); c.camera.updateMatrixWorld(true); return r; };
      const shots: string[] = [];
      const VIEWS: [string, number[], number[]][] = [
        ['tpe_main_low', [18500, 380, 25500], [22500, 40, 29500]],
        ['tpe_high', [12000, 2600, 18000], [24000, 0, 30500]],
        ['xinyi', [26500, 450, 28500], [31236, 150, 32060]],
        ['banqiao', [6000, 500, 33500], [10074, 30, 37400]],
        ['taoyuan', [-27000, 600, 37000], [-22165, 60, 41856]],
        ['shilin_beitou', [22000, 900, 12000], [24500, 50, 20500]],
      ];
      // 45.98：?views=名稱:px,py,pz,tx,ty,tz;… 換成指定的視角（路面斷點、橋）；?nofly=1 不跑低空飛行
      if (Q.get('views')) { VIEWS.length = 0; for (const v of (Q.get('views') || '').split(';')) { const [nm, q] = v.split(':'); const a = (q || '').split(',').map(Number); if (a.length === 6) VIEWS.push([nm, a.slice(0, 3), a.slice(3)]); } }
      for (const [nm, p, t] of VIEWS) {
        camP.set(p[0], p[1], p[2]); camT.set(t[0], t[1], t[2]); pl.pos.set(p[0] - 200, p[1] + 300, p[2] - 200);
        await sleep(+(Q.get('wait') || 7000)); shots.push(await snap(g, nm));
        // 46.50：?hide=名稱,名稱 每個視角再拍一張把這些物件（依 name）藏起來的（查畫面上某個東西是誰畫的）
        if (Q.get('hide')) { const hn = (Q.get('hide') || '').split(','), hid: any[] = []; g.world.scene.traverse((o: any) => { if (hn.includes(o.name) && o.visible) { o.visible = false; hid.push(o); } }); await sleep(1500); shots.push(await snap(g, nm + '_hide')); for (const o of hid) o.visible = true; }
        // 46.47：每個視角的建築狀態（建好的塊數、棟數、還在建的塊、一幀的 draw call／三角形、雲的設定）
        const ci: any = city; const R = g.renderer;
        (out.vstat = out.vstat || []).push({ view: nm, chunks: ci?.chunks?.size, far: ci ? [...ci.chunks.values()].filter((c: any) => c.far).length : 0, bld: ci?.count?.(), lod: ci?.lodStats?.(), building: ci?.building, clouds: (g as any).settings?.clouds, quality: (g as any).settings?.quality, calls: R.info.render.calls, trisK: Math.round(R.info.render.triangles / 1000) });
      }
      out.views = shots.length;
      // 46.40：細部區狀態（建好沒、每塊 LOD、網格高度範圍、外圈框內不畫的開關）
      if (Q.get('diag')) { const wv = g.world; out.diag = {}; for (const k of ['shimen3', 'feitsui3', 'klDet3', 'hcDet3']) { const r = wv[k]; out.diag[k] = r ? { built: r.built, visible: r.group.visible, inScene: !!r.group.parent, photos: r.photosLoaded(), segs: r.tiles.map((t: any) => t.seg).join(','), y: r.tiles.map((t: any) => { const p = t.mesh?.geometry.attributes.position.array; if (!p) return null; let a = 1e9, b = -1e9; for (let i = 1; i < p.length; i += 3) { a = Math.min(a, p[i]); b = Math.max(b, p[i]); } return [Math.round(a), Math.round(b)]; }) } : null; }
        const o = wv.outer3; out.diag.outer = o ? { sh: o.uShOn.value, kl: o.uKlOn.value, hc: o.uHcOn.value } : null; }
      // 46.39：?ab=tri 每個視角（等 16 秒載完）：(1) 一幀裡每次 renderer.render 的三角形數／draw call（哪一次最重）；
      //   (2) 主畫面相機看得到（視錐內、圖層 0）的網格依「場景第一層物件名稱/網格名稱」分組的三角形數（CPU 估算，前 30 名）；(3) 場景物件總數
      if (Q.get('ab') === 'tri') {
        const w = g.world, R = g.renderer, sc = w.scene as THREE.Scene, outT: any[] = [];
        for (const [nm, p, t] of VIEWS) {
          camP.set(p[0], p[1], p[2]); camT.set(t[0], t[1], t[2]); pl.pos.set(p[0] - 200, p[1] + 300, p[2] - 200);
          await sleep(16000);
          const passes: any[] = []; const r0 = R.render.bind(R); R.info.autoReset = false; let on = false;
          R.render = (s2: any, cm: any) => { R.info.reset(); const x = r0(s2, cm); if (on) passes.push({ scene: s2 === sc ? 'world' : (s2.name || s2.type), layers: cm.layers.mask, over: !!s2.overrideMaterial, calls: R.info.render.calls, trisK: Math.round(R.info.render.triangles / 1000) }); return x; };
          await sleep(300); on = true; const f0 = frames; while (frames < f0 + 2) await sleep(5); on = false;
          R.render = r0; R.info.autoReset = true;
          const cam = c.camera as THREE.PerspectiveCamera; cam.updateMatrixWorld();
          const fr = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
          const grp = new Map<string, { trisK: number; n: number }>(); let nObj = 0, nMesh = 0;
          const visit = (o: THREE.Object3D, top: string) => {
            if (!o.visible) return; nObj++;
            const m = o as any;
            if ((m.isMesh || m.isInstancedMesh) && o.layers.test(cam.layers) && m.geometry) {
              nMesh++;
              const ge = m.geometry as THREE.BufferGeometry;
              let inF = true;
              if (o.frustumCulled && !m.isInstancedMesh) { if (!ge.boundingSphere) ge.computeBoundingSphere(); const bs = ge.boundingSphere!.clone().applyMatrix4(o.matrixWorld); inF = fr.intersectsSphere(bs); }
              if (inF) {
                const cnt = Math.min(ge.index ? ge.index.count : (ge.attributes.position?.count || 0), ge.drawRange.count) / 3 * (m.isInstancedMesh ? m.count : (ge as any).isInstancedBufferGeometry ? Math.min((ge as any).instanceCount, 1e9) : 1);      // 46.53：建築 LOD3 是自己組的實例幾何
                const key = top + '/' + (o.name || o.type); const e = grp.get(key) || { trisK: 0, n: 0 }; e.trisK += cnt / 1000; e.n++; grp.set(key, e);
              }
            }
            for (const ch of o.children) visit(ch, top);
          };
          for (const ch of sc.children) visit(ch, ch.name || ch.type);
          const top = [...grp.entries()].sort((a, b) => b[1].trisK - a[1].trisK).slice(0, 30).map(([k, v]) => ({ k, trisK: Math.round(v.trisK), n: v.n }));
          outT.push({ view: nm, passes: passes.slice(0, 24), objects: nObj, meshes: nMesh, top });
        }
        out.tri = outT; await report('tri', outT);
      }
      // 46.38（使用者：效能變差，地面貼圖或建築）：?ab=1 在 ?views 的每個視角，依序關掉一類東西，各量約 3 秒：
      //   各 GPU pass 的平均 ms／幀（EXT_disjoint_timer_query）、每幀 draw call／三角形數、CPU 各段（PERF）。分頁非獨占時只能看相對差異
      if (Q.get('ab') === '1' || Q.get('ab') === 'lod') {
        const w = g.world, R = g.renderer, cap = g.gpuCapture;
        const grp = (o: any) => (o && o.group ? [o.group] : []);
        const CATS: Record<string, () => any[]> = {
          bld: () => grp(w.city),
          trees: () => grp(w.trees3),
          roads: () => [...grp(w.via3), ...grp(w.bodyStreets3), ...grp(w.outerRoads3)],
          ground: () => [...(w.islandObjs || []), ...grp(w.outer3)],
          misc: () => [w.sports3, w.airports3, w.port3, w.ports3, w.res3, w.shimen3, w.feitsui3, w.klDet3, w.keelung3].flatMap(grp),
        };
        const CFG: [string, string[], boolean][] = [['all', [], false], ['-photo', [], true], ['-bld', ['bld'], false], ['-trees', ['trees'], false], ['-roads', ['roads'], false], ['-ground', ['ground'], false], ['-misc', ['misc'], false], ['all2', [], false]];
        // 46.39：?ab=lod 只比遠處粗格 LOD 開／關（交錯三次）
        if (Q.get('ab') === 'lod') { CFG.length = 0; for (let k = 0; k < 3; k++) CFG.push(['lod', [], false], ['nolod', [], false]); }
        let calls = 0, tris = 0, nr = 0, tmax = 0; const r0 = R.render.bind(R);
        R.info.autoReset = false;
        R.render = (sc: any, cm: any) => { R.info.reset(); const x = r0(sc, cm); calls += R.info.render.calls; tris += R.info.render.triangles; tmax = Math.max(tmax, R.info.render.triangles); nr++; return x; };
        cap.live = !!cap.supported;
        const res: any[] = [];
        for (const [nm, p, t] of VIEWS) {
          camP.set(p[0], p[1], p[2]); camT.set(t[0], t[1], t[2]); pl.pos.set(p[0] - 200, p[1] + 300, p[2] - 200);
          await sleep(6000);
          for (const [cn, cats, noPhoto] of CFG) {
            (window as any).__gndLod0 = cn === 'nolod';
            const hid: any[] = []; for (const c2 of cats) for (const o of CATS[c2]()) if (o && o.visible) { o.visible = false; hid.push(o); }
            const qa = U_D3QA.value.z, ri = U_D3RI.value.w; if (noPhoto) { U_D3QA.value.z = 0; U_D3RI.value.w = 0; }
            await sleep(1200); cap.takeLive(); calls = 0; tris = 0; tmax = 0; nr = 0; PERF.start(); const f0 = frames, t0 = performance.now();
            await sleep(3000);
            PERF.stop(); const L = cap.takeLive(), S = PERF.summary(), nf = Math.max(1, frames - f0);
            const gpu: Record<string, number> = {}; let tot = 0; for (const [k, v] of Object.entries(L.ms)) { gpu[k] = Math.round((v as number) * 100) / 100; tot += v as number; }
            const cpu: Record<string, number> = {}; for (const [k, v] of Object.entries(S.cpu)) if ((v as any).avg >= 0.3) cpu[k] = (v as any).avg;
            res.push({ view: nm, cfg: cn, fps: Math.round(nf / ((performance.now() - t0) / 1000) * 10) / 10, frameMs: S.frameMs.avg, gpuTotal: Math.round(tot * 100) / 100, gpu, gpuFrames: L.n, drawCalls: Math.round(calls / nf), trisK: Math.round(tris / nf / 1000), passMaxTrisK: Math.round(tmax / 1000), renders: Math.round(nr / nf * 10) / 10, cpu, hidden: hid.length, visible: document.visibilityState });
            for (const o of hid) o.visible = true; if (noPhoto) { U_D3QA.value.z = qa; U_D3RI.value.w = ri; }
          }
        }
        R.render = r0; R.info.autoReset = true; cap.live = false; (window as any).__gndLod0 = false;
        out.ab = res; await report('ab', res);
      }
      // 46.00：?tun=2,7,… 指定的隧道：洞口外拍一張，再沿中心線（路面上 0.45 淨高）以 120 m/s 飛過整管（每幀算鏡頭位置），中途拍一張，記錄幀時間
      if (Q.get('tun')) {
        const TT = (W.__tun?.D03_TUNNELS || []) as { w: number; h: number; pts: number[] }[]; out.tun = [];
        for (const bs of (Q.get('tun') || '').split(',')) {
          const bi = +bs, T = TT[bi]; if (!T) continue;
          const P = T.pts, n = P.length / 3, S = [0]; for (let k = 1; k < n; k++) S.push(S[k - 1] + Math.hypot(P[k * 3] - P[k * 3 - 3], P[k * 3 + 1] - P[k * 3 - 2]));
          const at = (d: number) => { let k = 0; while (k < n - 2 && S[k + 1] < d) k++; const f = Math.max(0, Math.min(1, (d - S[k]) / ((S[k + 1] - S[k]) || 1))); return [P[k * 3] + (P[k * 3 + 3] - P[k * 3]) * f, P[k * 3 + 2] + (P[k * 3 + 5] - P[k * 3 + 2]) * f, P[k * 3 + 1] + (P[k * 3 + 4] - P[k * 3 + 1]) * f]; };
          const a = at(0), b = at(40), dx = b[0] - a[0], dz = b[2] - a[2], dl = Math.hypot(dx, dz) || 1;
          camP.set(a[0] - dx / dl * 160 + dz / dl * 40, a[1] + 35, a[2] - dz / dl * 160 - dx / dl * 40); camT.set(a[0], a[1] + T.h * 0.4, a[2]); pl.pos.set(camP.x, camP.y + 300, camP.z);
          await sleep(3000); shots.push(await snap(g, 'tun' + bi + '_portal'));
          // 46.01：?pick=u,v;u,v（畫面座標 0～1，左上 0,0）：洞口那張圖的這些點打到哪些物件（查不明的黑色色塊）
          if (Q.get('pick')) {
            const rc = new THREE.Raycaster(); (out as any).pick = (out as any).pick || {};
            (out as any).pick['tun' + bi] = (Q.get('pick') || '').split(';').map((uv) => { const [u, v] = uv.split(',').map(Number); rc.setFromCamera(new THREE.Vector2(u * 2 - 1, 1 - v * 2), c.camera); rc.layers.enableAll();
              const hit = rc.intersectObjects(g.world.scene.children, true).filter((h) => h.object.visible).slice(0, 4);
              return { uv, hits: hit.map((h) => { const o = h.object as THREE.Mesh, m = (Array.isArray(o.material) ? o.material[0] : o.material) as any; let nm = o.name, q = o.parent; while (!nm && q) { nm = q.name; q = q.parent; } return { name: nm || o.type, type: o.type, mat: m?.type, color: m?.color?.getHexString?.(), op: m?.opacity, d: +h.distance.toFixed(1), p: h.point.toArray().map((x) => +x.toFixed(1)) }; }) }; });
          }
          const len = S[n - 1], V2 = +(Q.get('tunv') || 200), t0 = performance.now(); let midShot = false;
          camFn = () => { const d = Math.min(len + 200, (performance.now() - t0) / 1000 * V2 - 200), p = at(Math.max(0, d)), q = at(Math.max(0, d) + 60); const k = d < 0 ? d : 0; camP.set(p[0] + (q[0] - p[0]) / 60 * k, p[1] + T.h * 0.45, p[2] + (q[2] - p[2]) / 60 * k); camT.set(q[0], q[1] + T.h * 0.45, q[2]); pl.pos.set(camP.x, camP.y + 400, camP.z); };
          PERF.start();
          while ((performance.now() - t0) / 1000 * V2 - 200 < len + 150) { if (!midShot && (performance.now() - t0) / 1000 * V2 - 200 > len / 2) { midShot = true; shots.push(await snap(g, 'tun' + bi + '_inside')); } await sleep(100); }
          camFn = null; PERF.stop(); const S2 = PERF.summary();
          { const a2 = at(len), b2 = at(len - 40), ex = b2[0] - a2[0], ez = b2[2] - a2[2], el = Math.hypot(ex, ez) || 1;      // 出口端：從洞口外往回看
            camP.set(a2[0] - ex / el * 160 - ez / el * 40, a2[1] + 35, a2[2] - ez / el * 160 + ex / el * 40); camT.set(a2[0], a2[1] + T.h * 0.4, a2[2]); pl.pos.set(camP.x, camP.y + 300, camP.z);
            await sleep(3000); shots.push(await snap(g, 'tun' + bi + '_exit')); }
          out.tun.push({ bi, len: Math.round(len), frameMs: S2.frameMs, hist: S2.frameHistogram });
        }
      }
      // 46.31（使用者問 FPS）：?legs=名稱:ax,ay,az,bx,by,bz,速度;… 每段直線飛過（鏡頭往前、略朝下），各段記平均 FPS、1% low（p99 幀時間）、>50 ms 幀數、貼圖數、JS 記憶體、細部區常駐航照塊
      if (Q.get('legs')) {
        out.legs = [];
        const wv = g.world;
        const phInfo = () => ({ stream: photoStreamLoaded() });      // ⑦：細部區不再有自己的航照
        for (const lg of (Q.get('legs') || '').split(';')) {
          const [nm, q] = lg.split(':'); const a = (q || '').split(',').map(Number); if (a.length < 6) continue;
          const A2 = new THREE.Vector3(a[0], a[1], a[2]), B2 = new THREE.Vector3(a[3], a[4], a[5]), V2 = a[6] || 250, L2 = A2.distanceTo(B2), d2 = B2.clone().sub(A2).normalize();
          const look = (pp: THREE.Vector3) => camT.copy(pp).addScaledVector(d2, 1500).setY(Math.max(0, pp.y - 250));
          camP.copy(A2); look(camP); pl.pos.copy(A2).setY(A2.y + 300);
          await sleep(8000);
          gaps.length = 0; PERF.start(); const t0 = performance.now();
          camFn = () => { const s2 = Math.min(L2, (performance.now() - t0) / 1000 * V2); camP.copy(A2).addScaledVector(d2, s2); look(camP); pl.pos.copy(camP).setY(camP.y + 300); };
          while ((performance.now() - t0) / 1000 * V2 < L2) await sleep(100);
          camFn = null; PERF.stop(); const S = PERF.summary();
          const mem = g.renderer.info.memory, hp = (performance as any).memory;
          out.legs.push({ name: nm, km: +(L2 / 1000).toFixed(1), seconds: S.seconds, avgFps: S.avgFps, low1Fps: S.frameMs.p99 > 0 ? +(1000 / S.frameMs.p99).toFixed(1) : 0, frameMs: S.frameMs, hist: S.frameHistogram,
            over50: gaps.filter((x) => x.ms > 50).length, worst: S.worstFrames.slice(0, 5).map((f: any) => +f.dt.toFixed(1)),
            textures: mem.textures, geometries: mem.geometries, heapMB: hp ? Math.round(hp.usedJSHeapSize / 1e6) : null, photos: phInfo() });
          shots.push(await snap(g, 'leg_' + nm));
        }
      }
      if (Q.get('nofly')) { out.shots = shots; } else {
      // 低空直線飛過：板橋 → 台北車站 → 信義（約 26 km，時速 900 km/h），鏡頭水平往前看
      const A = new THREE.Vector3(4000, 450, 38000), Bp = new THREE.Vector3(34000, 450, 30000), V = 250, L = A.distanceTo(Bp), dir = Bp.clone().sub(A).normalize();
      camP.copy(A); camT.copy(A).addScaledVector(dir, 1000).setY(300); pl.pos.copy(A).setY(900);
      await sleep(6000);
      gaps.length = 0; PERF.start(); const t0 = performance.now(), cs: any[] = [];
      camFn = () => { const s2 = Math.min(L, (performance.now() - t0) / 1000 * V); camP.copy(A).addScaledVector(dir, s2); camT.copy(camP).addScaledVector(dir, 1000).setY(300); pl.pos.copy(camP).setY(900); };
      while (true) {
        const s2 = (performance.now() - t0) / 1000 * V; if (s2 > L) break;
        if (cs.length < (performance.now() - t0) / 5000) cs.push({ t: +((performance.now() - t0) / 1000).toFixed(1), chunks: city?.chunks?.size, n: city?.count?.(), prog: (g.renderer.info.programs || []).length, geo: g.renderer.info.memory.geometries, heap: (performance as any).memory ? Math.round((performance as any).memory.usedJSHeapSize / 1048576) : undefined });
        await sleep(100);
      }
      camFn = null; PERF.stop(); const S = PERF.summary();
      out.fly = { km: +(L / 1000).toFixed(1), seconds: S.seconds, frameMs: S.frameMs, hist: S.frameHistogram, cpuMax: Object.fromEntries(Object.entries(S.cpu).map(([k, v]) => [k, v.max])), worst: S.worstFrames.slice(0, 12).map((f) => ({ t: +((f.t - t0) / 1000).toFixed(2), dt: Math.round(f.dt), long: f.long, cpu: Object.fromEntries(Object.entries(f.cpu).filter(([, v]) => v > 2).map(([k, v]) => [k, Math.round(v)])), dc: f.n.drawCalls, tri: f.n.triangles })) };
      out.cityStats = cs;
      out.gaps = gaps.filter((x) => x.ms > 50).map((x) => ({ ...x, t: +(x.t - (t0 - T0) / 1000).toFixed(2) }));
      out.late = (W.__lateCompiles || []).map((r: any) => ({ t: r.t, users: r.users, ms: r.frameMs }));
      shots.push(await snap(g, 'fly_end'));
      out.shots = shots;
      }
    } else if (AZR_TEST === 'nuke') {
      // 沒給位置：找建築最密的地方（1.5 km 內建築最多的 500 m 格）
      let x = +(Q.get('x') || NaN), z = +(Q.get('z') || NaN);
      if (!Number.isFinite(x) || !Number.isFinite(z)) {
        const D0 = W.__des, cell = new Map<string, number>();
        for (let k = 0; k < D0.n; k++) { if (D0.slotB[k] < 0) continue; const key = Math.floor(D0.at[k * 3] / 500) + ',' + Math.floor(D0.at[k * 3 + 2] / 500); cell.set(key, (cell.get(key) || 0) + 1); }
        let best = -1; for (const [key] of cell) { const [i, j] = key.split(',').map(Number); let n = 0; for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) n += cell.get((i + a) + ',' + (j + b)) || 0; if (n > best) { best = n; x = (i + 0.5) * 500; z = (j + 0.5) * 500; } }
        out.densest = best;
      }
      const sim = g.sim, pl = sim.player, gy = terrainHeight(x, z);
      sim.cheats.freezePlayer = true;
      // 鏡頭：離爆心 3.5 km、高 900 m 看著爆心
      const c = g.camCtl; let camP = new THREE.Vector3(x - 3500, gy + 900, z - 600), camT = new THREE.Vector3(x, gy + 100, z);
      const u0 = c.update.bind(c);
      c.update = (...a: any[]) => { const r = u0(...a); c.camera.position.copy(camP); c.camera.lookAt(camT); c.camera.updateMatrixWorld(true); return r; };
      pl.pos.set(x - 3600, gy + 1200, z - 600);
      await sleep(4000);
      const shots: string[] = [await snap(g, 'before')];
      // 45.97：焦土顏色基準：爆炸前同一個正上方 4 km 視角
      camP = new THREE.Vector3(x + 1, gy + 4000, z); camT = new THREE.Vector3(x, gy, z);
      await sleep(1500); const base4 = await snap(g, 'top4km_before');
      camP = new THREE.Vector3(x - 3500, gy + 900, z - 600); camT = new THREE.Vector3(x, gy + 100, z);
      await sleep(1500);
      const gy0 = groundHeight(x, z);
      sim.nukeStrike(new THREE.Vector3(x, gy + 1, z), pl, WEAPONS.NUKE);
      const tBoom = performance.now(), at = (sec: number) => sleep(Math.max(0, tBoom + sec * 1000 - performance.now()));
      out.groundAtGZ = { before: +gy0.toFixed(1), after: +groundHeight(x, z).toFixed(1) };
      const lowView = () => { camP = new THREE.Vector3(x - 1100, gy + 160, z - 250); camT = new THREE.Vector3(x, gy - 20, z); };
      const midView = () => { camP = new THREE.Vector3(x - 3500, gy + 900, z - 600); camT = new THREE.Vector3(x, gy + 100, z); };
      for (const s of [3, 8]) { await at(s); shots.push(await snap(g, 't' + s)); }
      lowView(); await at(20); shots.push(await snap(g, 'crater_low_t20'));
      midView(); await at(30); shots.push(await snap(g, 't30'));
      lowView(); await at(45); shots.push(await snap(g, 'crater_low_t45'));
      midView(); await at(60); shots.push(await snap(g, 't60'));
      await at(90); shots.push(await snap(g, 't90'));
      // 煙散了之後：正上方 6 km 往下看（焦土分層）
      camP = new THREE.Vector3(x + 1, gy + 9000, z); camT = new THREE.Vector3(x, gy, z);
      await sleep(1200); shots.push(await snap(g, 'top9km'));
      camP = new THREE.Vector3(x + 1, gy + 4000, z); camT = new THREE.Vector3(x, gy, z);
      await sleep(1200); const top4 = await snap(g, 'top4km'); shots.push(top4);
      // 45.97 診斷：焦土為什麼是藍的——關掉焦土、只看雲影係數、只看焦土本身的顏色（同一個視角）
      const CS = CLOUD_SH as any; let keepW = 0;
      const noBurn = await snap(g, 'top4km_noburn', () => { keepW = CS.uNkBurn.value.w; CS.uNkBurn.value.w = 0; }, () => { CS.uNkBurn.value.w = keepW; });
      const dbgShadow = await snap(g, 'top4km_skyshadow', () => { CS.uCsDbg.value = 1; }, () => { CS.uCsDbg.value = 0; });
      const dbgBurn = await snap(g, 'top4km_burnalbedo', () => { CS.uCsDbg.value = 3; }, () => { CS.uCsDbg.value = 0; });
      shots.push(base4, noBurn, dbgShadow, dbgBurn);
      const rects = { center: [0.47, 0.46, 0.53, 0.54], r15: [0.6, 0.47, 0.64, 0.53], r30: [0.72, 0.47, 0.76, 0.53], r50: [0.86, 0.47, 0.9, 0.53], corner: [0.02, 0.02, 0.08, 0.08] };
      out.rgb = { before: await avgRGB(base4, rects), after: await avgRGB(top4, rects), noBurn: await avgRGB(noBurn, rects), skyShadow: await avgRGB(dbgShadow, rects), burnAlbedo: await avgRGB(dbgBurn, rects) };
      out.burnU = { burn: CS.uNkBurn.value.toArray(), emb: CS.uNkEmb.value.toArray(), csNk: CS.uCsNk.value.toArray(), fog: g.world?.scene?.fog ? { type: g.world.scene.fog.type, color: g.world.scene.fog.color?.getHexString?.(), density: g.world.scene.fog.density, near: g.world.scene.fog.near, far: g.world.scene.fog.far } : null, vol: !!(g.vol && g.volOn) };
      // 統計
      const D = W.__des, bins = [500, 1000, 2000, 4000, 8000, 12000], rows = bins.map((b) => ({ upTo: b, total: 0, collapsed: 0, standing: 0 }));
      for (let k = 0; k < D.n; k++) {
        if (D.slotB[k] < 0) continue;
        const dh = Math.hypot(D.at[k * 3] - x, D.at[k * 3 + 2] - z), bi = bins.findIndex((b) => dh < b); if (bi < 0) continue;
        rows[bi].total++; if (D.t0[k] >= 0) rows[bi].collapsed++; else rows[bi].standing++;
      }
      out.burst = [x, gy, z]; out.bins = rows;
      // 爆心上空的不明物體：列出核爆特效各部件（看得見的）與 4 km 內的地標狀態
      try {
        const nk = (g.nukes || []).find((n: any) => n.t >= 0) || g.nukes?.[0], parts: any[] = [];
        if (nk) for (const k of ['fireball', 'wilson', 'shell', 'seaRing', 'puffMesh', 'fire', 'fsmoke', 'glowCap', 'glowBase', 'flashSource']) {
          const o = nk[k]; if (!o) continue; const m = o.material || {};
          parts.push({ k, vis: o.visible, pos: o.position?.toArray().map((v: number) => Math.round(v)), sc: o.scale?.toArray().map((v: number) => Math.round(v)), op: m.opacity, tr: m.transparent, dw: m.depthWrite, inst: o.geometry?.instanceCount });
        }
        out.nukeParts = { t: nk?.t, parts };
        out.regions = (D.regions || []).filter((q: any) => Math.hypot(q.cx - x, q.cz - z) < 4000).map((q: any) => ({ name: q.name, d: Math.round(Math.hypot(q.cx - x, q.cz - z)), t0: D.t0[q.slot], hp: D.hp[q.slot] }));
      } catch (e) { out.diagErr = String(e); }
      out.noSlot = D.bSlot ? Array.from(D.bSlot as Int32Array).filter((v) => v < 0).length : -1;
      // 近看爆心
      camP = new THREE.Vector3(x - 1200, gy + 250, z - 300); camT = new THREE.Vector3(x, gy + 30, z);
      await sleep(1500); shots.push(await snap(g, 'close'));
      camP = new THREE.Vector3(x, gy + 2500, z - 2500); camT = new THREE.Vector3(x, gy, z);
      await sleep(1500); shots.push(await snap(g, 'above'));
      // 演出結束（118 秒）之後：彈坑與焦土還在
      lowView(); await at(130); shots.push(await snap(g, 'crater_low_t130'));
      { // 45.97：紙片牆是哪一個物件：列出鏡頭裡、爆心 3 km 內所有看得見的網格（依頂層物件分組），每次藏一組拍一張
        const sc = g.world.scene as THREE.Scene, groups = new Map<THREE.Object3D, { n: number; names: Set<string> }>(), _s = new THREE.Sphere();
        sc.traverseVisible((o: any) => {
          if (!o.isMesh && !o.isPoints && !o.isLine && !o.isSprite) return;
          let near = false;
          if (o.isInstancedMesh) { const m = new THREE.Matrix4(), pp = new THREE.Vector3(); const n = Math.min(o.count, 20000); for (let i = 0; i < n && !near; i += Math.max(1, Math.floor(n / 4000))) { o.getMatrixAt(i, m); pp.setFromMatrixPosition(m).applyMatrix4(o.matrixWorld); if (Math.hypot(pp.x - x, pp.z - z) < 3000) near = true; } }
          else { if (!o.geometry) return; if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); if (!o.geometry.boundingSphere) return; _s.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld); near = Math.hypot(_s.center.x - x, _s.center.z - z) < 3000 + _s.radius; }
          if (!near) return;
          let top = o; while (top.parent && top.parent !== sc) top = top.parent;
          const e = groups.get(top) || { n: 0, names: new Set<string>() }; e.n++; e.names.add((o.name || o.type) + '/' + (Array.isArray(o.material) ? 'multi' : o.material?.type)); groups.set(top, e);
        });
        out.paperList = [...groups.entries()].map(([t, e]) => ({ top: (t.name || t.type) + '#' + sc.children.indexOf(t), n: e.n, names: [...e.names].slice(0, 8) }));
        let gi = 0;
        if (Q.get('paperhide')) for (const [t] of groups) { if (gi++ > 24) break; const nm = (t.name || t.type) + '#' + sc.children.indexOf(t), kv = t.visible; shots.push(await snap(g, 'paper_no_' + nm, () => { t.visible = false; }, () => { t.visible = kv; })); }
      }
      camP = new THREE.Vector3(x + 1, gy + 4000, z); camT = new THREE.Vector3(x, gy, z);
      await at(133); shots.push(await snap(g, 'top4km_t133'));
      lowView(); await at(140); shots.push(await snap(g, 'crater_low_t140')); await at(150); shots.push(await snap(g, 'crater_low_t150'));      // 45.97：不藏任何東西，看藍色水斑會不會自己出現
      out.groundAtGZ.t133 = +groundHeight(x, z).toFixed(1);
      out.shots = shots;
      out.gaps = gaps.filter((x) => x.ms > 100).map((x) => ({ ...x, t: +(x.t - (tIn - T0) / 1000).toFixed(2) }));
    }
  }
  out.console = conLog.slice(-60);
  W.__azrTestOut = out; console.info('[azrtest] 結果', AZR_TEST, out);
  await report(AZR_TEST, out);
  await sleep(500);
  if (AZR_TEST !== 'flick') window.close();      // 46.87：flick 的結果要從分頁讀回（window.__azrTestOut），不自己關
}

/**
 * 46.87（煙塵閃爍，46.82 後仍未修好；導演：閃爍要用連續畫面量，只看粉塵區，不可整張平均）：
 *   第三關自由飛行、白天、鏡頭固定。在三個不同街區各打倒 3 棟建築，鏡頭分別離 350 m（近）、1,100 m（中）、3,000 m（遠）。
 *   倒塌 3 秒後開始，每一幀畫完立刻讀回粉塵附近一塊畫面（讀繪製緩衝的一小塊，不是整張），算亮度：
 *     粉塵區 = 和倒塌前那一幀亮度差 > 6（0～255）的像素；
 *     閃爍量 = 粉塵區裡 |L(t) − (L(t−1) + L(t+1)) / 2| 的平均（二階時間差：平滑的移動、變淡幾乎是 0，一格亮一格暗的跳動才大）；
 *     變化量 = |L(t) − L(t−1)| 的平均（參考）。
 *   同一團粉塵上輪流切換候選開關（FX_FLK）：base、fixDt、noCap、oneBand、subPx 各 1.5 秒，一輪正序、一輪倒序（抵銷粉塵本身隨時間變淡）。
 *   最後在中距離開 idCol（每顆粒子依序號上色）錄一段，看是個別粒子跳動還是整批換層。另外每個距離存 16 張連續的粉塵區畫面（base）給導演看。
 *   結果在 window.__azrTestOut（也印在主控台）。只在 localhost ＋ ?azrtest=flick 時跑。
 */
async function flickTest(g: any, W: any, out: any) {
  const D = W.__des, sim = g.sim, pl = sim.player, c = g.camCtl, R = g.renderer as THREE.WebGLRenderer, gl = R.getContext();
  sim.cheats.freezePlayer = true; (sim as any).finish = () => {};
  const camP = new THREE.Vector3(), camT = new THREE.Vector3();
  const u0 = c.update.bind(c);
  c.update = (...a: any[]) => { const r = u0(...a); c.camera.position.copy(camP); c.camera.lookAt(camT); c.camera.updateMatrixWorld(true); return r; };
  // 每幀畫完的鉤子
  const post = g.post, orig = post.render;
  let onFrame: ((dt: number) => void) | null = null, lastT = performance.now();
  post.render = function (...a: any[]) { const r = orig.apply(this, a); const n = performance.now(), dt = n - lastT; lastT = n; if (onFrame) try { onFrame(dt); } catch (e) { console.warn('[flick]', e); } return r; };
  const CW = 256, CH = 192;
  const crop = { x: 0, y: 0 };
  const buf = new Uint8Array(CW * CH * 4);
  const readLum = (): Float32Array => {
    R.setRenderTarget(null);
    gl.readPixels(crop.x, crop.y, CW, CH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    const L = new Float32Array(CW * CH); for (let i = 0; i < L.length; i++) L[i] = 0.2126 * buf[i * 4] + 0.7152 * buf[i * 4 + 1] + 0.0722 * buf[i * 4 + 2];
    return L;
  };
  const toJpeg = (): string => { const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH; const cx = cv.getContext('2d')!; const im = cx.createImageData(CW, CH); for (let y = 0; y < CH; y++) for (let x = 0; x < CW * 4; x++) im.data[y * CW * 4 + x] = buf[(CH - 1 - y) * CW * 4 + x]; cx.putImageData(im, 0, 0); return cv.toDataURL('image/jpeg', 0.85); };
  const frames = (n: number, each?: (L: Float32Array, i: number) => void) => new Promise<{ L: Float32Array[]; dt: number[] }>((res) => {
    const L: Float32Array[] = [], dts: number[] = [];
    onFrame = (dt) => { const l = readLum(); L.push(l); dts.push(+dt.toFixed(1)); each?.(l, L.length - 1); if (L.length >= n) { onFrame = null; res({ L, dt: dts }); } };
  });
  const metric = (L: Float32Array[], base: Float32Array) => {
    const N = base.length, mask = new Uint8Array(N); let mN = 0;
    for (let i = 0; i < N; i++) { let d = 0; for (const f of L) d += Math.abs(f[i] - base[i]); if (d / L.length > 6) { mask[i] = 1; mN++; } }
    let fl = 0, mv = 0, nf = 0, nm = 0;
    for (let t = 1; t < L.length; t++) for (let i = 0; i < N; i++) if (mask[i]) { mv += Math.abs(L[t][i] - L[t - 1][i]); nm++; if (t < L.length - 1) { fl += Math.abs(L[t][i] - 0.5 * (L[t - 1][i] + L[t + 1][i])); nf++; } }
    return { maskPx: mN, flicker: +(fl / Math.max(1, nf)).toFixed(3), change: +(mv / Math.max(1, nm)).toFixed(3) };
  };
  // 建築最密的 500 m 格，挑三個彼此相距 > 3 km 的
  const cell = new Map<string, number[]>();
  for (let k = 0; k < D.n; k++) { if (D.slotB[k] < 0 || D.t0[k] >= 0) continue; const key = Math.floor(D.at[k * 3] / 500) + ',' + Math.floor(D.at[k * 3 + 2] / 500); (cell.get(key) || cell.set(key, []).get(key)!).push(k); }
  const cells = [...cell.entries()].sort((a, b) => b[1].length - a[1].length);
  const picked: { x: number; z: number; slots: number[] }[] = [];
  for (const [key, v] of cells) {
    const [ci, cj] = key.split(',').map(Number), x = (ci + 0.5) * 500, z = (cj + 0.5) * 500;
    if (picked.some((p) => Math.hypot(p.x - x, p.z - z) < 3000)) continue;
    picked.push({ x, z, slots: v.sort((a, b) => Math.hypot(D.at[a * 3] - x, D.at[a * 3 + 2] - z) - Math.hypot(D.at[b * 3] - x, D.at[b * 3 + 2] - z)).slice(0, 3) });
    if (picked.length === 3) break;
  }
  // 46.87：still = 世界時間停住（粒子、模擬都不動，鏡頭固定）只重畫同一個狀態（審查文件 §14.2 P0）：這時還量得到的閃爍來自繪製端（雲遮擋取樣、抖動、排序），不是模擬或 dt
  type Var = Partial<typeof FX_FLK> & { still?: boolean };
  const VARS: [string, Var][] = Q.get('vars') === 'all' ? [['base', {}], ['still', { still: true }], ['fixDt', { fixDt: true }], ['noCap', { noCap: true }], ['oneBand', { oneBand: true }], ['subPx', { subPx: true }]]
    : Q.get('vars') === 'sb' ? [['base', {}], ['still', { still: true }], ['noSort', { noSort: true }], ['noBirth', { noBirth: true }], ['both', { noSort: true, noBirth: true }]]
    : Q.get('vars') === 'uo' ? [['base', {}], ['still', { still: true }], ['noUpd', { noUpd: true }], ['noOcc', { noOcc: true }], ['updOcc', { noUpd: true, noOcc: true }]]
    : Q.get('vars') === 'frz' ? [['base', {}], ['noUpd', { noUpd: true }], ['frzM', { frz: 'm' }], ['frzG', { frz: 'g' }], ['frzA', { frz: 'a' }], ['frzR', { frz: 'r' }]]
    : [['base', {}], ['noUpd', { noUpd: true }], ['noDepth', { noDepth: true }], ['frzM', { frz: 'm' }]];
  const ts0 = g.debug.timeScale;
  const setVar = (v: Var) => { FX_FLK.fixDt = !!v.fixDt; FX_FLK.noCap = !!v.noCap; FX_FLK.oneBand = !!v.oneBand; FX_FLK.subPx = !!v.subPx; FX_FLK.idCol = !!v.idCol; FX_FLK.noSort = !!v.noSort; FX_FLK.noBirth = !!v.noBirth; FX_FLK.noUpd = !!v.noUpd; FX_FLK.noOcc = !!v.noOcc; FX_FLK.frz = v.frz || ''; FX_FLK.noDepth = !!v.noDepth; g.debug.timeScale = v.still ? 0 : ts0; };
  // 每幀的粒子統計（審查文件 §14.3）：活躍數、出生數、被夾到上限／小於 1.5 像素的顆數、和上一幀相比畫的順序變了幾格
  const pools = ['smoke', 'skirt', 'wisp'].map((k) => [k, g.fx[k]] as [string, any]).filter(([, p]) => p);
  const prevOrder = new Map<string, Uint32Array>(), prevSerial = new Map<string, number>();
  const poolStat = () => {
    const cam = c.camera as THREE.PerspectiveCamera, e = cam.matrixWorldInverse.elements, res: any = {};
    for (const [k, p] of pools) {
      const n = p.n, P = p.pos as Float32Array, S = p.size as Float32Array, sc = p.uniforms.uScale.value, mx = p.uniforms.uMax.value; let cap = 0, sub = 0;
      for (let i = 0; i < n; i++) { const z = -(e[2] * P[i * 3] + e[6] * P[i * 3 + 1] + e[10] * P[i * 3 + 2] + e[14]); const want = S[i] * sc / Math.max(z, 1); if (want > mx) cap++; else if (want < 1.5) sub++; }
      const ord = p.order as Uint32Array, po = prevOrder.get(k); let chg = 0; if (po) for (let i = 0; i < n; i++) if (ord[i] !== po[i]) chg++;
      prevOrder.set(k, ord.slice(0, n));
      const sn = p.serialN as number, born = sn - (prevSerial.get(k) ?? sn); prevSerial.set(k, sn);
      res[k] = [n, born, cap, sub, chg];
    }
    return res;
  };
  const statAvg = (list: any[]) => { const o: any = {}; for (const [k] of pools) { const a = list.map((x) => x[k]).filter(Boolean); if (!a.length) continue; const m = (j: number) => +(a.reduce((s3: number, x: number[]) => s3 + x[j], 0) / a.length).toFixed(1); o[k] = { n: m(0), born: m(1), capped: m(2), subPx: m(3), orderChg: m(4) }; } return o; };
  const WIN = Number(Q.get('win') || 90);
  out.flick = [];
  // 46.87（導演指定）：打爆台北 101，量它倒地後的粉塵；一次倒塌，三個距離輪流量，換位置時世界停住不耗掉粉塵的時間
  const dists: [string, number][] = [['near', 700], ['mid', 1600], ['far', 3500]];
  const s101 = T101F.slot;
  if (s101 < 0) { out.flick.push({ error: '找不到台北 101 的 slot' }); post.render = orig; c.update = u0; return; }
  const ax = D.at[s101 * 3], az = D.at[s101 * 3 + 2];
  {
    const gy1 = terrainHeight(ax, az);
    camP.set(ax - 2500 * 0.94, gy1 + 450, az - 2500 * 0.34); camT.set(ax, gy1 + 200, az); pl.pos.set(camP.x - 300, camP.y + 400, camP.z);
    setVar({}); await sleep(3500);
    D.damage(s101, 1e9, ax, D.at[s101 * 3 + 1], az, 1.5);
    T101F.ensure();
    out.t101 = { tG: +T101F.tG.toFixed(1), tDustEnd: +T101F.tDustEnd.toFixed(1) };
    for (let k = 0; k < 2400 && !(T101F.active() && T101F.elapsed() >= T101F.tG + 4); k++) await sleep(50);      // 落地後 4 秒，粉塵牆起來
    out.t101.startEl = +T101F.elapsed().toFixed(1);
  }
  const bw = gl.drawingBufferWidth, bh = gl.drawingBufferHeight;
  for (let di = 0; di < dists.length; di++) {
    const [nm, dist] = dists[di];
    g.debug.timeScale = 0;      // 換位置期間世界停住
    const cx = ax + T101F.dx * 250, cz = az + T101F.dz * 250, gy = terrainHeight(cx, cz);
    const base = new Float32Array(CW * CH);
    const s0 = sim.time;
    // 46.87：鏡頭改對準粒子實際所在（不是建築位置），確認畫面那一塊裡真的有煙塵才量；否則這一格不算
    const dust = (): { x: number; y: number; z: number; n: number } => { let x = 0, y = 0, z = 0, n = 0; for (const [, p] of pools) { const Pp = p.pos as Float32Array; for (let i = 0; i < p.n; i++) { const px = Pp[i * 3], pz = Pp[i * 3 + 2]; if (Math.hypot(px - cx, pz - cz) > 1500) continue; x += px; y += Pp[i * 3 + 1]; z += pz; n++; } } return n ? { x: x / n, y: y / n, z: z / n, n } : { x: cx, y: gy, z: cz, n: 0 }; };
    const dc = dust();
    camT.set(dc.x, dc.y, dc.z); camP.set(dc.x - dist * 0.94, dc.y + Math.max(60, dist * 0.18), dc.z - dist * 0.34); pl.pos.set(camP.x - 300, camP.y + 400, camP.z);
    await frames(6);
    { const v2 = camT.clone().project(c.camera); crop.x = Math.max(0, Math.min(bw - CW, Math.round((v2.x * 0.5 + 0.5) * bw - CW / 2))); crop.y = Math.max(0, Math.min(bh - CH, Math.round((v2.y * 0.5 + 0.5) * bh - CH / 2))); }
    const inCrop = () => { const cam = c.camera, e = new THREE.Vector3(); let k2 = 0; for (const [, p] of pools) { const Pp = p.pos as Float32Array; for (let i = 0; i < p.n; i++) { e.set(Pp[i * 3], Pp[i * 3 + 1], Pp[i * 3 + 2]).project(cam); const sx = (e.x * 0.5 + 0.5) * bw, sy = (e.y * 0.5 + 0.5) * bh; if (e.z < 1 && sx >= crop.x && sx < crop.x + CW && sy >= crop.y && sy < crop.y + CH) k2++; } } return k2; };
    const row: any = { dist: nm, m: dist, at: [Math.round(cx), Math.round(cz)], crop: [crop.x, crop.y, CW, CH], buf: [bw, bh], dustN: dc.n, inCrop: inCrop(), vars: {} as any };
    // 對照底圖：同一個鏡頭、粒子暫時不畫（世界停住一格），用來找出煙塵蓋住的像素
    { const ts1 = g.debug.timeScale; g.debug.timeScale = 0; const vis = pools.map(([, p]) => { const o = p.points; const v0 = o.visible; o.visible = false; return [o, v0]; }); await frames(3); base.set((await frames(1)).L[0]); for (const [o, v0] of vis as any) o.visible = v0; g.debug.timeScale = ts1; }
    row.el = +T101F.elapsed().toFixed(1);
    if (row.inCrop < 20) { row.skip = '畫面那一塊裡煙塵粒子少於 20 顆'; out.flick.push(row); console.info('[flick]', nm, 'skip', row.inCrop); continue; }
    // 給導演看的 16 張連續畫面（base）
    setVar({}); await frames(4); { const shots: string[] = []; await frames(16, () => shots.push(toJpeg())); row.strip = shots; }
    const order = [...VARS, ...[...VARS].reverse()];
    for (const [vn, vv] of order) {
      setVar(vv); await frames(3);      // 切換後先讓 3 格過去（排序、上傳都換成新的）
      const st: any[] = []; const r = await frames(WIN, () => st.push(poolStat())), m = metric(r.L, base);
      const dtA = r.dt.slice(1), dtMean = dtA.reduce((a, b) => a + b, 0) / Math.max(1, dtA.length), dtSd = Math.sqrt(dtA.reduce((a, b) => a + (b - dtMean) ** 2, 0) / Math.max(1, dtA.length));
      (row.vars[vn] ||= []).push({ ...m, pools: statAvg(st.slice(1)), t: +(sim.time - s0).toFixed(1), dtMean: +dtMean.toFixed(1), dtSd: +dtSd.toFixed(1), dtMax: Math.max(...dtA) });
    }
    if (nm === 'mid') {      // 依序號上色：個別粒子跳動，還是整批換層
      setVar({ idCol: true }); await frames(3);
      const shots: string[] = []; const r = await frames(WIN, (_l, i) => { if (i < 16) shots.push(toJpeg()); });
      row.idCol = { ...metric(r.L, base), strip: shots };
    }
    setVar({});
    row.summary = Object.fromEntries(Object.entries(row.vars).map(([k, a]: any) => [k, +(a.reduce((s3: number, x: any) => s3 + x.flicker, 0) / a.length).toFixed(3)]));
    out.flick.push(row);
    console.info('[flick]', nm, row.summary);
  }
  setVar({}); g.debug.timeScale = ts0; post.render = orig; c.update = u0;
}

/**
 * 47.02（導演：「建築倒塌的煙塵還是閃動，要徹底修好」、「建築物的煙塵要依照建築物的大小去配給他合適大小的煙塵」）：
 *   一般建築倒塌粉塵的閃爍量測（?azrtest=bldflick）。第三關自由飛行、白天。
 *   從可破壞的城市建築（W.__des，不含 101 的槽）依外形（DESTRUCT.foot 的 r、h）挑 4 種大小，各兩棟（量測、拍照各一，彼此相距 > 2 km）：
 *     house 透天厝（h 4～14、r 3.5～9）、mid 中層（h 20～50、r 9～22）、tall 高樓（h ≥ 80、r ≥ 14）、wide 大面積低矮（r ≥ 35、h ≤ 35：廠房、賣場）
 *   每一種：
 *     ① 量測那一棟：鏡頭固定，離 max(300, 3.5 × max(h, 2r)) m、仰角 20° 看建築（打倒前先停 settle 毫秒讓附近的建築分塊建好）；
 *        打倒，倒塌開始後 wait（預設 3000）毫秒粉塵起來；世界停住、粒子暫時不畫拍一張底圖（找出粉塵蓋住的像素）；
 *        存 16 張連續的粉塵區畫面（base），之後每個開關連續 WIN 幀（預設 120），正序一輪、倒序一輪（抵銷粉塵本身隨時間變淡）。
 *        量法和 flick 一樣：粉塵區（和底圖亮度差 > 6）裡 |L(t) − (L(t−1) + L(t+1)) / 2| 的平均（flicker）、|L(t) − L(t−1)|（change）。
 *     ② 拍照那一棟：同樣的鏡頭擺法，打倒後 10 秒每 0.5 秒拍一張整個畫面（bf_<種類>_<k>）：看粉塵大小、升起高度是不是跟著建築大小
 *   開關（預設）：
 *     base   ：目前的畫法
 *     noDepth：粒子不做深度測試（和建築、地面的前後判斷：球面深度 gl_FragDepth）
 *     frzM   ：粒子不移動（大小、透明度照常變）
 *     noUpd  ：粒子整個停住（位置、大小、透明度都不變；世界、鏡頭照常）
 *     noSort ：粒子不依距離排序、不分層（固定照產生序號畫）
 *     noOcc  ：特效不做雲遮擋（tCloudDV 距離圖）
 *     noCap  ：點精靈不夾畫面上限（smoke 池 320 px 夾住時的變淡）
 *     oneBand：粒子不依距離分 10 層（400／900 m 等分層邊界：smoke、skirt、wisp 池的粒子跨層時，和別池粒子的先後整批換）
 *     fxaa   ：反鋸齒換成 FXAA（不透明場景不再每幀次像素抖動、LOD 淡出不再每幀換抖動圖樣；粒子本身本來就不進 TAA）
 *   ?vars=src：base、noWisp（爆炸的煙 wisp 池不畫）、noFlip（逐格動畫的池全部不畫）、onlyDust（只畫 smoke、skirt）、noSkirt（skirt 不畫）；?vars=all：全部
 *   ?cls=house,tall：只跑這幾種。結果 out.bld = [{ class, slot, r, h, dist, rows: { 開關: { flicker, change, maskPx } }, raw, dust, strip }]，
 *   rows 是正倒序兩次的平均（raw 是各次，t = 倒塌開始後幾秒）；dust = 量測開始時這一棟的粉塵粒子統計（顆數、世界直徑中位數／最大、最高離地、水平 90% 半徑）
 */
async function bldFlickTest(g: any, W: any, out: any) {
  const D = W.__des, sim = g.sim, pl = sim.player, c = g.camCtl, R = g.renderer as THREE.WebGLRenderer, gl = R.getContext(), fx = g.fx;
  out.bld = [];
  if (!D || !D.cityFoot) { out.bld.push({ error: '找不到 W.__des 或城市建築外形' }); return; }
  sim.cheats.freezePlayer = true; (sim as any).finish = () => {};
  const camP = new THREE.Vector3(), camT = new THREE.Vector3();
  const u0 = c.update.bind(c);
  c.update = (...a: any[]) => { const r = u0(...a); (sim as any).outOfAreaTimer = 0; c.camera.position.copy(camP); c.camera.lookAt(camT); c.camera.updateMatrixWorld(true); return r; };
  const post = g.post, orig = post.render;
  let onFrame: ((dt: number) => void) | null = null, lastT = performance.now();
  post.render = function (...a: any[]) { const r = orig.apply(this, a); const n = performance.now(), dt = n - lastT; lastT = n; if (onFrame) try { onFrame(dt); } catch (e) { console.warn('[bldflick]', e); } return r; };
  const CW = Number(Q.get('cw') || 384), CH = Number(Q.get('ch') || 256), crop = { x: 0, y: 0 }, buf = new Uint8Array(CW * CH * 4);
  const readLum = (): Float32Array => {
    R.setRenderTarget(null); gl.readPixels(crop.x, crop.y, CW, CH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    const L = new Float32Array(CW * CH); for (let i = 0; i < L.length; i++) L[i] = 0.2126 * buf[i * 4] + 0.7152 * buf[i * 4 + 1] + 0.0722 * buf[i * 4 + 2];
    return L;
  };
  const toJpeg = (): string => { const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH; const cx = cv.getContext('2d')!; const im = cx.createImageData(CW, CH); for (let y = 0; y < CH; y++) for (let x = 0; x < CW * 4; x++) im.data[y * CW * 4 + x] = buf[(CH - 1 - y) * CW * 4 + x]; cx.putImageData(im, 0, 0); return cv.toDataURL('image/jpeg', 0.85); };
  const frames = (n: number, each?: (L: Float32Array, i: number) => void) => new Promise<{ L: Float32Array[]; dt: number[] }>((res) => {
    const L: Float32Array[] = [], dts: number[] = [];
    onFrame = (dt) => { const l = readLum(); L.push(l); dts.push(+dt.toFixed(1)); each?.(l, L.length - 1); if (L.length >= n) { onFrame = null; res({ L, dt: dts }); } };
  });
  const metric = (L: Float32Array[], base: Float32Array) => {
    const N = base.length, mask = new Uint8Array(N); let mN = 0;
    for (let i = 0; i < N; i++) { let d = 0; for (const f of L) d += Math.abs(f[i] - base[i]); if (d / L.length > 6) { mask[i] = 1; mN++; } }
    let fl = 0, mv = 0, nf = 0, nm = 0;
    for (let t = 1; t < L.length; t++) for (let i = 0; i < N; i++) if (mask[i]) { mv += Math.abs(L[t][i] - L[t - 1][i]); nm++; if (t < L.length - 1) { fl += Math.abs(L[t][i] - 0.5 * (L[t - 1][i] + L[t + 1][i])); nf++; } }
    return { maskPx: mN, flicker: +(fl / Math.max(1, nf)).toFixed(3), change: +(mv / Math.max(1, nm)).toFixed(3) };
  };
  // ---- 挑建築：依外形分 4 種，每種取最接近代表值的兩棟（彼此、和其他種類相距 > 2 km）
  const CLS = [
    { name: 'house', ok: (r: number, h: number) => h >= 4 && h <= 14 && r >= 3.5 && r <= 9, r: 6, h: 9 },
    { name: 'mid', ok: (r: number, h: number) => h >= 20 && h <= 50 && r >= 9 && r <= 22, r: 14, h: 32 },
    { name: 'tall', ok: (r: number, h: number) => h >= 80 && r >= 14, r: 24, h: 140 },
    { name: 'wide', ok: (r: number, h: number) => r >= 35 && h <= 35, r: 50, h: 20 },
  ].filter((k) => !Q.get('cls') || Q.get('cls')!.split(',').includes(k.name));
  const cand = CLS.map(() => [] as { k: number; s: number; r: number; h: number }[]);
  const stride = Math.max(1, Math.floor(D.n / 200000)), s101 = T101F.slot;
  for (let k = (Math.random() * stride) | 0; k < D.n; k += stride) {
    if (D.slotB[k] < 0 || D.t0[k] >= 0 || k === s101) continue;
    const f = D.foot(k); if (!f || f.floor < 1) continue;      // 海邊、水面的不要（粉塵會變成白色水霧）
    for (let ci = 0; ci < CLS.length; ci++) {
      const q = CLS[ci]; if (!q.ok(f.r, f.h)) continue;
      const L2 = cand[ci]; L2.push({ k, s: Math.abs(Math.log(f.r / q.r)) + Math.abs(Math.log(f.h / q.h)), r: f.r, h: f.h });
      if (L2.length > 400) { L2.sort((a, b) => a.s - b.s); L2.length = 200; }
    }
  }
  const chosen: number[] = [], far = (k: number) => chosen.every((j) => Math.hypot(D.at[j * 3] - D.at[k * 3], D.at[j * 3 + 2] - D.at[k * 3 + 2]) > 2000);
  const plan = CLS.map((q, ci) => {
    const L2 = cand[ci].sort((a, b) => a.s - b.s), got: number[] = [];
    for (const e of L2) { if (got.length >= 2) break; if (far(e.k)) { got.push(e.k); chosen.push(e.k); } }
    return { q, got, nCand: L2.length };
  });
  out.bldPick = plan.map((p) => ({ class: p.q.name, nCand: p.nCand, slots: p.got }));
  // ---- 鏡頭：建築中心、0.35 倍高；仰角 20°、離 max(300, 3.5 × max(h, 2r))
  const EL = 20 * Math.PI / 180, AZ = new THREE.Vector2(-0.94, -0.34).normalize();
  const aim = (k: number) => {
    const f = D.foot(k), cx = (f.bb[0] + f.bb[2]) / 2, cz = (f.bb[1] + f.bb[3]) / 2, dist = Math.max(300, 3.5 * Math.max(f.h, 2 * f.r));
    camT.set(cx, f.floor + f.h * 0.35, cz);
    camP.set(cx + AZ.x * dist * Math.cos(EL), camT.y + dist * Math.sin(EL), cz + AZ.y * dist * Math.cos(EL));
    camP.y = Math.max(camP.y, groundHeight(camP.x, camP.z) + 25);
    pl.pos.set(camP.x - 300, camP.y + 400, camP.z);
    return { f, cx, cz, dist };
  };
  const hit = (k: number, f: any) => D.damage(k, 1e9, D.at[k * 3], D.at[k * 3 + 1], D.at[k * 3 + 2], Math.min(3, 0.6 + f.r / 18));
  // ---- 開關
  const pk = (k: string) => fx[k] as any;
  const ALLP = ['smoke', 'skirt', 'stingraySpray', 'fire', 'exBig', 'exA', 'exB', 'fball', 'flame', 'wisp', 'treeFlame'].filter((k) => pk(k));
  const FLIPP = ['exBig', 'exA', 'exB', 'fball', 'flame', 'wisp', 'treeFlame'].filter((k) => pk(k));
  type BV = Partial<typeof FX_FLK> & { aa?: 'fxaa'; hide?: string[] };
  const VDEF: [string, BV][] = [['base', {}], ['noDepth', { noDepth: true }], ['frzM', { frz: 'm' }], ['noUpd', { noUpd: true }], ['noSort', { noSort: true }], ['noOcc', { noOcc: true }], ['noCap', { noCap: true }], ['oneBand', { oneBand: true }], ['fxaa', { aa: 'fxaa' }]];
  const VSRC: [string, BV][] = [['base', {}], ['noWisp', { hide: ['wisp'] }], ['noFlip', { hide: FLIPP }], ['onlyDust', { hide: ALLP.filter((k) => k !== 'smoke' && k !== 'skirt') }], ['noSkirt', { hide: ['skirt'] }]];
  const VARS: [string, BV][] = Q.get('vars') === 'base' ? [['base', {}]] : Q.get('vars') === 'src' ? VSRC : Q.get('vars') === 'all' ? [...VDEF, ...VSRC.slice(1)] : VDEF;
  const vol = g.vol, aa0: 'taa' | 'fxaa' = vol ? vol.aaMode : 'taa';
  const hidden: [THREE.Object3D, boolean][] = [];
  const unhide = () => { for (const [o, v] of hidden) o.visible = v; hidden.length = 0; };
  const hidePools = (keys: string[]) => { for (const k of keys) for (const o of (k === 'spark' ? [fx.sparkMesh] : k === 'flash' ? fx.flashes.map((q: any) => q.l) : pk(k).objects) as THREE.Object3D[]) { hidden.push([o, o.visible]); o.visible = false; } };
  const setVar = (v: BV): number => {
    FX_FLK.fixDt = !!v.fixDt; FX_FLK.noCap = !!v.noCap; FX_FLK.oneBand = !!v.oneBand; FX_FLK.subPx = !!v.subPx; FX_FLK.idCol = !!v.idCol; FX_FLK.noSort = !!v.noSort; FX_FLK.noBirth = !!v.noBirth;
    FX_FLK.noUpd = !!v.noUpd; FX_FLK.noOcc = !!v.noOcc; FX_FLK.frz = v.frz || ''; FX_FLK.noDepth = !!v.noDepth;
    unhide(); if (v.hide) hidePools(v.hide);
    const want = v.aa || aa0;
    if (vol && vol.aaMode !== want) { vol.setAA(want); return 12; }      // 換反鋸齒：TAA 的歷史重來，多等幾幀
    return 3;
  };
  // 這一棟的粉塵粒子（smoke、skirt、wisp；中心水平 R 以內）
  const dustOf = (cx: number, cz: number, floor: number, R2: number) => {
    const sk = fx.skirtK || 1, sizes: number[] = [], dh: number[] = [], ex: number[] = [], ez: number[] = [], n: any = {}; let top = -1e9, x = 0, y = 0, z = 0, m = 0;
    for (const k of ['smoke', 'skirt', 'wisp']) {
      const p = pk(k); if (!p) continue; const P = p.pos as Float32Array, S = p.size as Float32Array; let c2 = 0;
      for (let i = 0; i < p.n; i++) {
        const d = Math.hypot(P[i * 3] - cx, P[i * 3 + 2] - cz); if (d > R2) continue;
        c2++; x += P[i * 3]; y += P[i * 3 + 1]; z += P[i * 3 + 2]; m++;
        const s3 = S[i] * (k === 'skirt' ? 1 / sk : (p.uniforms.uScale.value / (FX_FOCAL.value || 1))); sizes.push(s3); dh.push(d); ex.push(Math.abs(P[i * 3] - cx) + s3 * 0.5); ez.push(Math.abs(P[i * 3 + 2] - cz) + s3 * 0.5);
        top = Math.max(top, P[i * 3 + 1] + s3 * 0.5);
      }
      n[k] = c2;
    }
    sizes.sort((a, b) => a - b); dh.sort((a, b) => a - b); ex.sort((a, b) => a - b); ez.sort((a, b) => a - b);      // 47.03：粉塵雲東西、南北的半寬（90% 的顆粒在這以內，含顆粒半徑）
    return { n, sizeMed: sizes.length ? +sizes[sizes.length >> 1].toFixed(1) : 0, sizeMax: sizes.length ? +sizes[sizes.length - 1].toFixed(1) : 0,
      topAbove: m ? +(top - floor).toFixed(1) : 0, r90: dh.length ? +dh[Math.floor(dh.length * 0.9)].toFixed(1) : 0, hx90: ex.length ? +ex[Math.floor(ex.length * 0.9)].toFixed(1) : 0, hz90: ez.length ? +ez[Math.floor(ez.length * 0.9)].toFixed(1) : 0, c: m ? [x / m, y / m, z / m] : null as number[] | null };
  };
  const WIN = Number(Q.get('win') || 120), WAIT = Number(Q.get('wait') || 3000), SETTLE = Number(Q.get('settle') || 4000);
  const ts0 = g.debug.timeScale, shots: string[] = [];
  const bw = gl.drawingBufferWidth, bh = gl.drawingBufferHeight;
  // 47.02 v2（&v2=1）：第一版的開關是在同一次倒塌裡依序量，粉塵 25 秒內就散了，後面的開關量到的是沒有粉塵的畫面（不能比）。
  //   改成每個開關各打倒一棟同類的建築、都量倒塌後 WAIT 毫秒開始的 WIN 幀；&orbit=度/秒 時鏡頭繞建築慢慢轉（實際飛行時鏡頭在動，粒子排序會換）。
  //   spike = 二階時間差 > 12 的像素比例（%）：平順的移動二階差很小，忽明忽暗的「閃」才會超過；orbit 時對整塊量（底圖會動，不用遮罩）。
  if (Q.get('v2')) {
    const ORB = Number(Q.get('orbit') || 0) * Math.PI / 180, W2 = Number(Q.get('win') || 90), WT2 = Number(Q.get('wait') || 2500);
    const VMAP: Record<string, BV> = Object.fromEntries([...VDEF, ...VSRC, ['base2', {}], ['noDust', { hide: ALLP }], ['fixDt', { fixDt: true }], ['fixDtNoDepth', { fixDt: true, noDepth: true }], ['fixDtOneBand', { fixDt: true, oneBand: true }],
      // 47.02：fixDt（每幀模擬 1/60 秒 = 實際遊戲每幀的移動量）下，年輕粉塵（&wait=300）裡閃的是哪一池、哪個機制
      ['fdOnlyDust', { fixDt: true, hide: ALLP.filter((k) => k !== 'smoke' && k !== 'skirt') }], ['fdNoSkirt', { fixDt: true, hide: ['skirt'] }], ['fdNoSmoke', { fixDt: true, hide: ['smoke'] }],
      ['fdNoFire', { fixDt: true, hide: ['fire', 'exBig', 'exA', 'exB', 'fball', 'flame', 'treeFlame'] }], ['fdNoSort', { fixDt: true, noSort: true }], ['fdNoCap', { fixDt: true, noCap: true }], ['fdFrzM', { fixDt: true, frz: 'm' }], ['fdNoDepth', { fixDt: true, noDepth: true }]] as [string, BV][]);
    const VL = (Q.get('vars2') || 'base,noSort,oneBand,noCap,noDepth,frzM,noWisp,onlyDust,fxaa,base2').split(',').filter((v) => VMAP[v]);
    const met2 = (L: Float32Array[], base: Float32Array | null) => {
      const N = L[0].length, mask = new Uint8Array(N); let mN = 0;
      for (let i = 0; i < N; i++) { if (!base) { mask[i] = 1; mN++; continue; } let d = 0; for (const f of L) d += Math.abs(f[i] - base[i]); if (d / L.length > 6) { mask[i] = 1; mN++; } }
      let fl = 0, mv = 0, nf = 0, nm = 0, sp = 0;
      for (let t = 1; t < L.length; t++) for (let i = 0; i < N; i++) if (mask[i]) { mv += Math.abs(L[t][i] - L[t - 1][i]); nm++; if (t < L.length - 1) { const d2 = Math.abs(L[t][i] - 0.5 * (L[t - 1][i] + L[t + 1][i])); fl += d2; nf++; if (d2 > 12) sp++; } }
      // 每個像素的「閃」次數做成熱圖（灰階 = 中間那幀，紅 = 這個像素二階差 > 12 的比例），看閃的是粉塵邊緣、樹冠交界還是整團裡面
      const cnt = new Float32Array(N);
      for (let t = 1; t < L.length - 1; t++) for (let i = 0; i < N; i++) if (Math.abs(L[t][i] - 0.5 * (L[t - 1][i] + L[t + 1][i])) > 12) cnt[i]++;
      const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH; const cx2 = cv.getContext('2d')!; const id = cx2.createImageData(CW, CH), mid = L[L.length >> 1];
      for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const i = (CH - 1 - y) * CW + x, o = (y * CW + x) * 4, g0 = mid[i] * 0.6, h = Math.min(1, cnt[i] / Math.max(1, L.length - 2) * 8);
        id.data[o] = g0 + (255 - g0) * h; id.data[o + 1] = g0 * (1 - h); id.data[o + 2] = g0 * (1 - h); id.data[o + 3] = 255; }
      cx2.putImageData(id, 0, 0);
      return { maskPx: mN, flicker: +(fl / Math.max(1, nf)).toFixed(3), change: +(mv / Math.max(1, nm)).toFixed(3), spike: +(100 * sp / Math.max(1, nf)).toFixed(4), heat: cv.toDataURL('image/jpeg', 0.85) };
    };
    // 47.05（導演：「你搞錯了，是101的倒塌粉塵閃動很嚴重」）：&t101=1：打倒台北 101，鏡頭固定在倒向的側面，每幀固定 1/60 秒，
    //   從倒塌起到粉塵散完（&secs= 秒）逐幀讀回整個畫面（半解析度亮度），量 101 粉塵／灰煙區的閃動：
    //     區域 = 和倒塌前那一幀亮度差 > 6 的像素；閃動 = |L(t) − (L(t−1) + L(t+1)) / 2| 的平均；spike = 二階差 > 12 的比例（%）
    //   每幀記錄：倒塌後秒數、閃動、spike、區域像素、smoke／skirt 池的顆數與這一幀新生的顆數；每 5 秒一張熱圖。
    //   &v= 開關（同 lab 的名稱）；&dump=1 每幀存一張 JPEG（給導演看的連續畫面）
    if (Q.get('t101')) {
      const sl = T101F.slot; if (sl < 0) { out.t101lab = { error: '找不到台北 101 的 slot' }; return; }
      const VX: Record<string, BV> = { ...VMAP, idCol: { idCol: true }, noBirth: { noBirth: true }, noUpd: { noUpd: true }, noOcc: { noOcc: true }, frzG: { frz: 'g' }, frzR: { frz: 'r' }, frzA: { frz: 'a' }, noSmoke: { hide: ['smoke'] }, noSpark: { hide: ['spark'] }, noFlash: { hide: ['flash'] }, noBoom: { hide: [...FLIPP, 'wisp', 'spark', 'flash'] }, onlyDust2: { hide: [...ALLP.filter((q) => q !== 'smoke' && q !== 'skirt'), 'spark', 'flash'] } };
      const VL = (Q.get('vl') || Q.get('v') || 'base').split(','), SECS = Number(Q.get('secs') || 95), CD = Number(Q.get('cd') || 4200), CE = Number(Q.get('ce') || 6) * Math.PI / 180, DUMP = Q.get('dump') || '';
      const PRB = (Q.get('probe') || '').split(';').filter(Boolean).map((q) => q.split(',').map(Number)); const T0M = Number(Q.get('t0') || 0), PDT = Number(Q.get('pdt') || 12), CR = (Q.get('crop') || '').split(',').map(Number);
      const ax = D.at[sl * 3], az = D.at[sl * 3 + 2];
      const RX = CR.length === 4 ? CR[0] : 0, RY = CR.length === 4 ? CR[1] : 0, RW = CR.length === 4 ? CR[2] : bw, RH = CR.length === 4 ? CR[3] : bh;      // &crop=x,y,w,h（繪製緩衝像素，左下原點）：只讀這一塊
      const HW = RW >> 1, HH = RH >> 1, full = new Uint8Array(RW * RH * 4);
      const half = (): Float32Array => { R.setRenderTarget(null); gl.readPixels(RX, RY, RW, RH, gl.RGBA, gl.UNSIGNED_BYTE, full); const L = new Float32Array(HW * HH);
        for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) { let s3 = 0; for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const o = ((y * 2 + oy) * RW + x * 2 + ox) * 4; s3 += 0.2126 * full[o] + 0.7152 * full[o + 1] + 0.0722 * full[o + 2]; } L[y * HW + x] = s3 * 0.25; }
        return L; };
      const halfJpeg = (): Promise<Blob | null> => { const cv = document.createElement('canvas'); cv.width = HW; cv.height = HH; const cx2 = cv.getContext('2d')!; const im = cx2.createImageData(HW, HH);
        for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) { const o = ((RH - 1 - y * 2) * RW + x * 2) * 4, q = (y * HW + x) * 4; im.data[q] = full[o]; im.data[q + 1] = full[o + 1]; im.data[q + 2] = full[o + 2]; im.data[q + 3] = 255; }
        cx2.putImageData(im, 0, 0); return new Promise((r2) => cv.toBlob(r2, 'image/jpeg', 0.9)); };
      const heatJpeg = (cnt: Uint16Array, n: number, mid: Float32Array): string => { const cv = document.createElement('canvas'); cv.width = HW; cv.height = HH; const cx2 = cv.getContext('2d')!; const id = cx2.createImageData(HW, HH);
        for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) { const i = (HH - 1 - y) * HW + x, o = (y * HW + x) * 4, g0 = mid[i] * 0.6, h = Math.min(1, cnt[i] / Math.max(1, n) * 8); id.data[o] = g0 + (255 - g0) * h; id.data[o + 1] = g0 * (1 - h); id.data[o + 2] = g0 * (1 - h); id.data[o + 3] = 255; }
        cx2.putImageData(id, 0, 0); return cv.toDataURL('image/jpeg', 0.85); };
      const P2 = ['smoke', 'skirt', 'wisp'].map((k2) => pk(k2)).filter(Boolean);
      const probeRow = (L: Float32Array) => { const cam = c.camera as THREE.PerspectiveCamera, vi = cam.matrixWorldInverse.elements, pr = cam.projectionMatrix.elements; const row: any[] = [];
                for (const [qx, qy] of PRB) { const bx = RX + qx * 2 + 1, by = RY + RH - qy * 2 - 1, lum = L[(HH - 1 - qy) * HW + qx]; const hits: any[] = [];
                  for (const pn of ['skirt', 'smoke', 'wisp']) { const p: any = pk(pn); if (!p) continue; const P = p.pos as Float32Array, S = p.size as Float32Array, C = p.col as Float32Array, O = p.order as Uint32Array, st = p.bandStart as Uint32Array, sc = p.uniforms.uScale.value, mn = p.uniforms.uMin.value, mx2 = p.uniforms.uMax.value;
                    for (let r2 = 0; r2 < p.n; r2++) { const i = O[r2]; const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
                      const vx = vi[0] * x + vi[4] * y + vi[8] * z + vi[12], vy = vi[1] * x + vi[5] * y + vi[9] * z + vi[13], vz = vi[2] * x + vi[6] * y + vi[10] * z + vi[14]; if (vz > -1) continue;
                      const sx = (pr[0] * vx / -vz * 0.5 + 0.5) * bw, sy = (pr[5] * vy / -vz * 0.5 + 0.5) * bh, ps = Math.min(mx2, Math.max(mn, S[i] * sc / -vz));
                      if (Math.abs(sx - bx) > ps / 2 || Math.abs(sy - by) > ps / 2) continue;
                      let band = 0; for (let k = 1; k < st.length; k++) if (r2 >= st[k] && st[k] > 0) band = k;
                      hits.push([pn === 'skirt' ? 1 : pn === 'wisp' ? 2 : 0, r2, p.serial[i], band, Math.round(C[i * 4 + 3] * 1000), Math.round(ps), Math.round(-vz), +(1 - p.life[i] / p.maxLife[i]).toFixed(3), Math.round(C[i * 4] * 100), +sx.toFixed(1), +sy.toFixed(1), +(p.rot[i * 2] as number).toFixed(3), p.rot[i * 2 + 1], i]); } }
                  hits.sort((u, v) => (v[0] - u[0]) * 1e6 + (v[1] - u[1])); row.push([+lum.toFixed(1), hits.length, hits.slice(0, Number(Q.get('pmax') || 30))]); }
        return row; };

      const view = g.view;
      const clearAll = () => { for (const p of ALLP) pk(p).clear(); view.collapseFx.clear(); view.collapses.length = 0; };
      // 倒向：打在中心時（沒有其他受損點）每次都一樣；第一次打完才知道，之後的鏡頭照它擺
      let dirX = Number(Q.get('fdx') || -0.697), dirZ = Number(Q.get('fdz') || -0.717);
      const place = () => { const px = -dirZ, pz = dirX, mx = ax + dirX * 300, mz = az + dirZ * 300, gm = groundHeight(mx, mz);
        camT.set(mx, gm + 260, mz); camP.set(mx + px * CD * Math.cos(CE), gm + 260 + CD * Math.sin(CE), mz + pz * CD * Math.cos(CE)); camP.y = Math.max(camP.y, groundHeight(camP.x, camP.z) + 40); pl.pos.set(camP.x - 300, camP.y + 400, camP.z); };
      const res: any = out.t101lab = { vl: VL, buf: [bw, bh], crop: [RX, RY, RW, RH], cd: CD, t0: T0M, secs: SECS, runs: {} as Record<string, any> };
      let pend = 0; const mr0 = Math.random;
      setVar({}); await sleep(SETTLE);
      try {
        for (let ri = 0; ri < VL.length; ri++) {
          const vn = VL[ri];
          // 每一次：整個破壞狀態重來（101、被壓垮的建築都救回來）、清掉所有特效，同一個鏡頭、同一個倒向
          // 每一次用同一個亂數種子（&seed=）：粒子的位置、大小、出生時刻每次都一樣，開關之間的差別才不會被隨機性蓋掉
          if (Q.get('seed')) { let sd = Number(Q.get('seed')) >>> 0; Math.random = () => { sd = (sd + 0x6D2B79F5) >>> 0; let t = sd; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
          g.debug.fixedDt = 1 / 60; DESTRUCT.reset(); clearAll(); place();
          await frames(setVar(VX[vn] || {}) + 40);
          const refL = await new Promise<Float32Array>((r2) => { onFrame = () => { onFrame = null; r2(half()); }; });
          D.damage(sl, 1e9, ax, D.at[sl * 3 + 1], az, 1.5); T101F.ensure();
          if (Math.hypot(T101F.dx - dirX, T101F.dz - dirZ) > 0.01) { T101F.start(dirX, dirZ, T101F.yBreak); T101F.ensure(); }      // 重倒時受損點不同、倒向會變：固定成同一個倒向（鏡頭、被壓垮的建築都一樣）
          const run: any = res.runs[vn + (res.runs[vn] ? '_' + ri : '')] = { t101: { dx: +T101F.dx.toFixed(3), dz: +T101F.dz.toFixed(3), tC: +T101F.tC.toFixed(1), tG: +T101F.tG.toFixed(1), tDustEnd: +T101F.tDustEnd.toFixed(1) }, frames: [] as number[][] };
          if (Math.hypot(T101F.dx - dirX, T101F.dz - dirZ) > 0.05) { dirX = T101F.dx; dirZ = T101F.dz; run.recam = true; }
          // &t0= 之前快轉（每幀 1/PDT 秒），最後 1 秒照 1/60
          if (T0M > 0) { g.debug.fixedDt = 1 / PDT; await new Promise<void>((r2) => { onFrame = () => { if (T101F.elapsed() >= T0M - 1) { onFrame = null; r2(); } }; }); g.debug.fixedDt = 1 / 60; await new Promise<void>((r2) => { onFrame = () => { if (T101F.elapsed() >= T0M) { onFrame = null; r2(); } }; }); }
          // &still=v1,v2,…：世界停住（dt = 0，粒子、101、鏡頭都不動），同一個畫面每個開關各畫 &sw= 幀：這時量到的閃動全部來自繪製端
          if (Q.get('still')) {
            const SW = Number(Q.get('sw') || 120), ts1 = g.debug.timeScale; g.debug.timeScale = 0; res.still = res.still || {};
            const tmark = Q.get('st') ? Q.get('st')!.split(',').map(Number) : [T0M];
            for (const tm of tmark) {
              if (T101F.elapsed() < tm) { g.debug.timeScale = ts1; await new Promise<void>((r2) => { onFrame = () => { if (T101F.elapsed() >= tm) { onFrame = null; r2(); } }; }); g.debug.timeScale = 0; }
              for (const sv of [...Q.get('still')!.split(','), ...Q.get('still')!.split(',').reverse()]) {
                await frames(setVar(VX[sv] || {}) + 8);
                const Ls: Float32Array[] = []; await new Promise<void>((r2) => { onFrame = () => { Ls.push(half()); if (Ls.length >= SW) { onFrame = null; r2(); } }; });
                let fl = 0, nf = 0, sp = 0, sp2 = 0; const cnt = new Uint16Array(HW * HH);
                for (let t = 1; t < Ls.length - 1; t++) for (let i = 0; i < Ls[t].length; i++) { if (Math.abs(Ls[t][i] - refL[i]) <= 6) continue; const d2 = Math.abs(Ls[t][i] - 0.5 * (Ls[t - 1][i] + Ls[t + 1][i])); fl += d2; nf++; if (d2 > 12) { sp++; cnt[i]++; if (d2 > 25) sp2++; } }
                const key = tm + 's_' + sv, prev = res.still[key];
                const m = { flicker: +(fl / Math.max(1, nf)).toFixed(4), spike: +(100 * sp / Math.max(1, nf)).toFixed(4), spike25: +(100 * sp2 / Math.max(1, nf)).toFixed(4), maskPx: Math.round(nf / Math.max(1, Ls.length - 2)) };
                if (prev) res.still[key] = { a: prev, b: m }; else { res.still[key] = m; (res.stillHeat ||= {})[key] = heatJpeg(cnt, Ls.length - 2, Ls[Ls.length >> 1]); }
                console.info('[t101still]', key, m);
              }
              setVar(VX[vn] || {});
            }
            g.debug.timeScale = ts1;
            if (Q.get('stillOnly')) break;
          }
          // &pstill=v1,v2,…：世界（鏡頭、雲、101、模擬）停住，只有 smoke、skirt 兩池的粒子每幀照 1/60 秒前進（不再生新的）。
          //   每個開關都從同一份粒子快照開始跑 &pw= 幀 → 粒子的移動每次完全相同，開關之間的差別不受隨機性影響
          if (Q.get('pstill')) {
            // &glog=1：記下每幀實際送給顯示卡的點精靈繪製（數量、起點、程式、深度寫入／測試、混合）
            let glFrame: any[] | null = null; const glAll: any[] = [];
            if (Q.get('glog') && !(gl as any).__azrWrap) { (gl as any).__azrWrap = 1; const de = gl.drawElements.bind(gl), da = gl.drawArrays.bind(gl); const progId = new Map<any, number>();
              const st = () => { const pg = gl.getParameter(gl.CURRENT_PROGRAM); if (!progId.has(pg)) progId.set(pg, progId.size); return [progId.get(pg), gl.getParameter(gl.DEPTH_WRITEMASK) ? 1 : 0, gl.isEnabled(gl.DEPTH_TEST) ? 1 : 0, gl.getParameter(gl.DEPTH_FUNC), gl.isEnabled(gl.BLEND) ? 1 : 0, gl.getParameter(gl.BLEND_SRC_RGB), gl.getParameter(gl.BLEND_DST_RGB), gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING) ? 1 : 0]; };
              const g2 = gl as WebGL2RenderingContext;
              (gl as any).drawElements = (m: number, c: number, t: number, o: number) => { if (glFrame && m === gl.POINTS) { const e: any[] = ['E', c, o / 4, ...st()];
                  if (c > 0 && t === gl.UNSIGNED_INT) { const ix = new Uint32Array(c); g2.getBufferSubData(gl.ELEMENT_ARRAY_BUFFER, o, ix); const pg = gl.getParameter(gl.CURRENT_PROGRAM), loc = gl.getAttribLocation(pg, 'position');
                    const pb = gl.getVertexAttrib(loc, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING); const prev = gl.getParameter(gl.ARRAY_BUFFER_BINDING); gl.bindBuffer(gl.ARRAY_BUFFER, pb); const sz = gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE); const pp = new Float32Array(sz / 4); g2.getBufferSubData(gl.ARRAY_BUFFER, 0, pp); gl.bindBuffer(gl.ARRAY_BUFFER, prev); e.push(ix, pp); }
                  glFrame.push(e); } return de(m, c, t, o); };
              (gl as any).drawArrays = (m: number, f: number, c: number) => { if (glFrame && m === gl.POINTS) glFrame.push(['A', c, f, ...st()]); return da(m, f, c); }; }
            const PSTEP = Number(Q.get('pstep') || 1), PW = Number(Q.get('pw') || 180), ts1 = g.debug.timeScale; g.debug.timeScale = 0; res.pstill = res.pstill || {};
            const KEYS = ['pos', 'col', 'size', 'rot', 'spin', 'vel', 'life', 'maxLife', 'c0', 's0', 's1', 'a0', 'drag', 'rise', 'tag', 'serial', 'qb'];
            const pools = ['skirt', 'smoke'].map((k2) => pk(k2));
            const snap = pools.map((p: any) => ({ n: p.n, arr: KEYS.map((k2) => (p[k2] as any).slice()) }));
            const restore = () => pools.forEach((p: any, j: number) => { KEYS.forEach((k2, m) => (p[k2] as any).set(snap[j].arr[m])); p.n = snap[j].n; p.anchors.clear(); p.dirty = true; p.upN = -1; p.update(0); });
            for (const sv of [...Q.get('pstill')!.split(','), ...Q.get('pstill')!.split(',').reverse()]) {
              restore(); await frames(setVar(VX[sv] || {}) + 4); restore();
              const Ls: Float32Array[] = []; const prb: any[] = []; await new Promise<void>((r2) => { onFrame = () => { Ls.push(half()); if (PRB.length && sv === (Q.get('pdump') || 'base') && !res.pprobe) prb.push(probeRow(Ls[Ls.length - 1])); if (DUMP && sv === (Q.get('pdump') || 'base') && !res.pprobe) { const name = String(Ls.length).padStart(5, '0'); pend++; halfJpeg().then((b) => b && fetch('/__azr_frame?name=pst_' + name, { method: 'POST', body: b })).finally(() => pend--); } if (glFrame) { const cmp: any[] = [];
                for (const e of glFrame) { if (!e[11]) continue; const ix = e[11] as Uint32Array, pp = e[12] as Float32Array, off = e[2]; let best: any = null;
                  for (const p of pools as any[]) { if (pp.length !== p.pos.length) continue; let bad = 0, dpos = 0, badRef = 0; const O = p.order as Uint32Array;
                    for (let k = 0; k < ix.length; k++) { if (ix[k] !== O[off + k]) bad++; const i = ix[k]; if (i >= p.n) badRef++; for (let a2 = 0; a2 < 3; a2++) dpos = Math.max(dpos, Math.abs(pp[i * 3 + a2] - p.pos[i * 3 + a2])); }
                    best = [p === pools[0] ? 'skirt' : 'smoke', e[1], off, bad, badRef, +dpos.toFixed(3)]; }
                  cmp.push(best); }
                if (sv === (Q.get('pdump') || 'base') && glAll.length < PW) glAll.push(cmp); }
              glFrame = Q.get('glog') ? [] : null; if (Ls.length % PSTEP === 0) for (const p of pools) p.update(1 / 60); (res.pinfo ||= []).push([R.info.render.frame, ...pools.map((p: any) => [p.n, p.sortFrame, p.upN, Array.from(p.bandCnt as Uint32Array).join('.')])]); if (Ls.length >= PW) { onFrame = null; r2(); } }; });
              let fl = 0, nf = 0, sp = 0, sp2 = 0; const cnt = new Uint16Array(HW * HH);
              for (let t = 1; t < Ls.length - 1; t++) for (let i = 0; i < Ls[t].length; i++) { if (Math.abs(Ls[t][i] - refL[i]) <= 6) continue; const d2 = Math.abs(Ls[t][i] - 0.5 * (Ls[t - 1][i] + Ls[t + 1][i])); fl += d2; nf++; if (d2 > 12) { sp++; cnt[i]++; if (d2 > 25) sp2++; } }
              const m = { flicker: +(fl / Math.max(1, nf)).toFixed(4), spike: +(100 * sp / Math.max(1, nf)).toFixed(4), spike25: +(100 * sp2 / Math.max(1, nf)).toFixed(4), maskPx: Math.round(nf / Math.max(1, Ls.length - 2)) };
              if (prb.length) res.pprobe = prb; if (glAll.length) res.glog = glAll; glFrame = null;
              const prev = res.pstill[sv]; if (prev) res.pstill[sv] = { a: prev, b: m }; else { res.pstill[sv] = m; (res.pstillHeat ||= {})[sv] = heatJpeg(cnt, Ls.length - 2, Ls[Ls.length >> 1]); }
              console.info('[t101pstill]', sv, m);
            }
            setVar(VX[vn] || {}); restore(); g.debug.timeScale = ts1;
            if (Q.get('stillOnly')) break;
          }
          const sn = P2.map((p: any) => p.serialN as number);
          let A0: Float32Array | null = null, B0: Float32Array | null = null, fi = 0; const heat = new Uint16Array(HW * HH); let hN = 0; let mid: Float32Array | null = null;
          const ref = run.recam ? null : refL; let rf: Float32Array | null = ref;
          await new Promise<void>((done) => {
            onFrame = (dt) => {
              const L = half(), el = T101F.elapsed();
              if (!rf) rf = L;
              const born = P2.map((p: any, j: number) => { const b = (p.serialN as number) - sn[j]; sn[j] = p.serialN; return b; });
              let fl = 0, nf = 0, sp = 0, sp2 = 0;
              if (A0 && B0) { for (let i = 0; i < L.length; i++) { if (Math.abs(B0[i] - rf[i]) <= 6) continue; const d2 = Math.abs(B0[i] - 0.5 * (A0[i] + L[i])); fl += d2; nf++; if (d2 > 12) { sp++; heat[i]++; if (d2 > 25) sp2++; } } hN++; if (hN === 300) mid = B0; }
              // &probe=x,y;x,y（半解析度裁切畫面的像素，左上原點）：每幀記下蓋到這幾個點的粒子（池、畫的順序、序號、層、透明度、畫面大小、距離、年齡）與該點亮度
              if (PRB.length) (run.probe ||= []).push([+el.toFixed(3), probeRow(L)]);
              run.frames.push([+el.toFixed(3), +(fl / Math.max(1, nf)).toFixed(3), +(100 * sp / Math.max(1, nf)).toFixed(3), +(100 * sp2 / Math.max(1, nf)).toFixed(4), nf, +dt.toFixed(1), ...P2.map((p: any) => p.n), ...born]);
              A0 = B0; B0 = L;
              if (DUMP && (DUMP === '1' || DUMP.split(',').includes(vn))) { const name = String(fi).padStart(5, '0'); pend++; halfJpeg().then((b) => b && fetch('/__azr_frame?name=' + vn + '_' + name, { method: 'POST', body: b })).finally(() => pend--); }
              fi++;
              if (el - T0M >= SECS) { onFrame = null; done(); }
            };
          });
          run.heat = heatJpeg(heat, hN, mid || B0!);
          const F = run.frames.slice(1), av = (j: number) => +(F.reduce((a: number, x: number[]) => a + x[j], 0) / Math.max(1, F.length)).toFixed(4);
          run.summary = { flicker: av(1), spike: av(2), spike25: av(3), maskPx: av(4) };
          console.info('[t101lab]', vn, run.summary);
          for (let k2 = 0; k2 < 600 && pend > 0; k2++) await sleep(100);
        }
        res.cols = ['el', 'flicker', 'spike%', 'spike25%', 'maskPx', 'dtMs', 'smokeN', 'skirtN', 'wispN', 'smokeBorn', 'skirtBorn', 'wispBorn'];
      } finally { Math.random = mr0; g.debug.fixedDt = 0; setVar({}); unhide(); onFrame = null; post.render = orig; c.update = u0; }
      return;
    }
    // 47.04（導演：倒塌煙塵閃動要找出原因修好）：&lab=1：同一棟建築反覆倒塌（量完把這一棟救回來、清掉所有特效再倒），鏡頭、建築、時間點都一樣，
    //   只換開關；每個開關跑 &reps= 次（各開關輪流，抵銷時間漂移）。量的是倒塌後 &wait= 毫秒起 &win= 幀（剛倒塌那一團）。
    if (Q.get('lab')) {
      const view = g.view, cls = Q.get('cls') || 'mid', ci = CLS.findIndex((q) => q.name === cls), k = ci >= 0 && plan[ci].got.length ? plan[ci].got[0] : -1;
      if (k < 0) { out.lab = { error: '找不到建築 ' + cls }; return; }
      const VX: Record<string, BV> = { ...VMAP, frzG: { frz: 'g' }, frzR: { frz: 'r' }, frzA: { frz: 'a' }, frzAll: { frz: 'mgra' }, noSmoke: { hide: ['smoke'] }, noSpark: { hide: ['spark'] }, noFlash: { hide: ['flash'] }, noBoom: { hide: [...FLIPP, 'wisp', 'spark', 'flash'] }, onlyDust2: { hide: [...ALLP.filter((q) => q !== 'smoke' && q !== 'skirt'), 'spark', 'flash'] } };
      const DR0 = COL_FX.DR, vk = (v: string) => v.replace(/_old$/, '');      // 47.04：名稱加 _old = 用 47.03 的粉塵阻力（修之前）
      const LV = (Q.get('vars2') || 'base,noDust,frzM,frzG,frzR,frzA,noSort,oneBand,noCap,noDepth,noOcc,fxaa,noSkirt,noSmoke,noFlip,noWisp,fixDt').split(',').filter((v) => VX[vk(v)]);
      const reps = Number(Q.get('reps') || 4), WT3 = Number(Q.get('wait') || 300), W3 = Number(Q.get('win') || 90);
      const A = aim(k), f = A.f;
      const revive = () => { D.hp[k] = D.hp0[k]; D.t0[k] = -1; D.k[k] = 0; D.data[k * 2] = 0; D.data[k * 2 + 1] = 0; const li = D.live.indexOf(k); if (li >= 0) D.live.splice(li, 1); D.tex.needsUpdate = true; };
      const clearFx = () => { for (const p of ALLP) pk(p).clear(); view.collapseFx.clear(); view.collapses.length = 0; };
      setVar({}); await sleep(SETTLE); g.debug.fixedDt = Q.get('fix60') === '0' ? 0 : 1 / 60;      // 每幀固定 1/60 秒：量到的就是 60 fps 時每幀的變化
      const ctr = new THREE.Vector3(A.cx, f.floor + f.h * 0.4, A.cz).project(c.camera);
      crop.x = Math.max(0, Math.min(bw - CW, Math.round((ctr.x * 0.5 + 0.5) * bw - CW / 2))); crop.y = Math.max(0, Math.min(bh - CH, Math.round((ctr.y * 0.5 + 0.5) * bh - CH / 2)));
      clearFx(); await frames(6); const base = (await frames(1)).L[0];
      out.lab = { cls, slot: k, r: +f.r.toFixed(1), h: +f.h.toFixed(1), dist: Math.round(A.dist), wait: WT3, win: W3, reps, runs: [] as any[], heat: {} as Record<string, string> };
      try {
        for (let rp = 0; rp < reps; rp++) for (const vn of (rp % 2 ? [...LV].reverse() : LV)) {
          clearFx(); revive(); setVar({}); await frames(4);
          await frames(setVar(VX[vk(vn)])); COL_FX.DR = vn.endsWith('_old') ? 0 : DR0;
          hit(k, f); const tH = performance.now(); await frames(Math.round(WT3 / 1000 * 60));
          const r = await frames(W3), m = met2(r.L, base), dtA = r.dt.slice(1);
          if (rp === 0) out.lab.heat[vn] = m.heat;
          out.lab.runs.push({ v: vn, rep: rp, t0: +((performance.now() - tH) / 1000).toFixed(2), dtMean: +(dtA.reduce((a, b) => a + b, 0) / Math.max(1, dtA.length)).toFixed(1), dtMax: Math.max(...dtA), maskPx: m.maskPx, flicker: m.flicker, change: m.change, spike: m.spike });
          console.info('[dustlab]', vn, rp, m.flicker, m.spike);
        }
        const S: Record<string, any> = {};
        for (const vn of LV) { const R = out.lab.runs.filter((x: any) => x.v === vn), av = (key: string) => R.reduce((a: number, x: any) => a + x[key], 0) / R.length, sd = (key: string) => { const m0 = av(key); return Math.sqrt(R.reduce((a: number, x: any) => a + (x[key] - m0) ** 2, 0) / Math.max(1, R.length - 1)); };
          S[vn] = { flicker: +av('flicker').toFixed(3), flickerSd: +sd('flicker').toFixed(3), spike: +av('spike').toFixed(3), spikeSd: +sd('spike').toFixed(3), maskPx: Math.round(av('maskPx')), dtMean: +av('dtMean').toFixed(1) }; }
        out.lab.summary = S;
        // 連續畫面：修前（_old）、修後各一段，從倒塌起 &seq= 秒、每幀（模擬 1/60 秒）一張
        const SEQ = Number(Q.get('seq') || 0);
        if (SEQ > 0) { out.lab.seq = {} as Record<string, string[]>;
          for (const vn of (Q.get('seqv') || 'base_old,base').split(',')) { clearFx(); revive(); setVar({}); await frames(4); await frames(setVar(VX[vk(vn)] || {})); COL_FX.DR = vn.endsWith('_old') ? 0 : DR0;
            hit(k, f); const J: string[] = []; await frames(Math.round(SEQ * 60), () => J.push(toJpeg())); out.lab.seq[vn] = J; } }
      } finally { COL_FX.DR = DR0; g.debug.fixedDt = 0; setVar({}); unhide(); if (vol && vol.aaMode !== aa0) vol.setAA(aa0); clearFx(); revive(); onFrame = null; post.render = orig; c.update = u0; }
      return;
    }
    out.bld2 = [];
    const used = new Set<number>(chosen);
    try {
      for (let ci = 0; ci < CLS.length; ci++) {
        const q = CLS[ci], L2 = cand[ci].sort((a, b) => a.s - b.s), pool: number[] = [];
        for (const e of L2) { if (pool.length >= VL.length) break; if (used.has(e.k)) continue; if ([...used].every((j) => Math.hypot(D.at[j * 3] - D.at[e.k * 3], D.at[j * 3 + 2] - D.at[e.k * 3 + 2]) > 900)) { pool.push(e.k); used.add(e.k); } }
        for (let vi = 0; vi < VL.length && vi < pool.length; vi++) {
          const vn = VL[vi], k = pool[vi], A = aim(k), f = A.f;
          setVar({}); await sleep(SETTLE);
          await frames(setVar(VMAP[vn]));
          hit(k, f); const tH = performance.now(); await sleep(WT2);
          const dust = dustOf(A.cx, A.cz, f.floor, Math.max(400, 3 * Math.max(f.h, 2 * f.r)));
          const ctr = dust.c ? new THREE.Vector3(dust.c[0], dust.c[1], dust.c[2]) : camT.clone();
          { const v2 = ctr.clone().project(c.camera); crop.x = Math.max(0, Math.min(bw - CW, Math.round((v2.x * 0.5 + 0.5) * bw - CW / 2))); crop.y = Math.max(0, Math.min(bh - CH, Math.round((v2.y * 0.5 + 0.5) * bh - CH / 2))); }
          let base: Float32Array | null = null;
          if (!ORB) { const hv = VMAP[vn].hide; g.debug.timeScale = 0; hidePools(ALLP); await frames(3); base = (await frames(1)).L[0]; unhide(); if (hv) hidePools(hv); g.debug.timeScale = ts0; await frames(3); }
          const r0 = new THREE.Vector3().subVectors(camP, camT);
          const r = await frames(W2, () => { if (ORB) { r0.applyAxisAngle(new THREE.Vector3(0, 1, 0), ORB / 60); camP.copy(camT).add(r0); } });
          const m = met2(r.L, base), dtA = r.dt.slice(1);
          const st: string[] = []; if (vi === 0) await frames(12, () => st.push(toJpeg()));
          out.bld2.push({ class: q.name, v: vn, slot: k, r: +f.r.toFixed(1), h: +f.h.toFixed(1), dist: Math.round(A.dist), t: +((performance.now() - tH) / 1000).toFixed(1), orbit: Number(Q.get('orbit') || 0), dtMean: +(dtA.reduce((a, b) => a + b, 0) / Math.max(1, dtA.length)).toFixed(1), ...m, dustN: dust.n, strip: st.length ? st : undefined });
          console.info('[bldflick2]', q.name, vn, m);
        }
      }
    } finally { setVar({}); unhide(); if (vol && vol.aaMode !== aa0) vol.setAA(aa0); g.debug.timeScale = ts0; onFrame = null; post.render = orig; c.update = u0; }
    return;
  }
  try {
    for (const { q, got } of plan) {
      if (!got.length) { out.bld.push({ class: q.name, skip: '找不到這種大小的建築' }); continue; }
      // ---- ① 量測
      const k = got[0], A = aim(k), f = A.f;
      setVar({}); await sleep(SETTLE);
      hit(k, f); const tHit = performance.now();
      await sleep(WAIT);
      const R2 = Math.max(400, 3 * Math.max(f.h, 2 * f.r));
      const dust = dustOf(A.cx, A.cz, f.floor, R2);
      const ctr = dust.c ? new THREE.Vector3(dust.c[0], dust.c[1], dust.c[2]) : camT.clone();
      await frames(2);
      { const v2 = ctr.clone().project(c.camera); crop.x = Math.max(0, Math.min(bw - CW, Math.round((v2.x * 0.5 + 0.5) * bw - CW / 2))); crop.y = Math.max(0, Math.min(bh - CH, Math.round((v2.y * 0.5 + 0.5) * bh - CH / 2))); }
      const row: any = { class: q.name, slot: k, r: +f.r.toFixed(1), h: +f.h.toFixed(1), bb: [+(f.bb[2] - f.bb[0]).toFixed(0), +(f.bb[3] - f.bb[1]).toFixed(0)], dist: Math.round(A.dist), at: [Math.round(A.cx), Math.round(A.cz)],
        crop: [crop.x, crop.y, CW, CH], buf: [bw, bh], dust: { ...dust, c: undefined }, rows: {} as any, raw: {} as any };
      // 底圖：世界停住一下、所有特效粒子不畫
      g.debug.timeScale = 0; hidePools(ALLP); await frames(3); const base = (await frames(1)).L[0]; unhide(); g.debug.timeScale = ts0;
      await frames(4); { const st: string[] = []; await frames(16, () => st.push(toJpeg())); row.strip = st; }
      for (const [vn, vv] of [...VARS, ...[...VARS].reverse()]) {
        await frames(setVar(vv));
        const r = await frames(WIN), m = metric(r.L, base);
        const dtA = r.dt.slice(1), dtMean = dtA.reduce((a, b) => a + b, 0) / Math.max(1, dtA.length);
        (row.raw[vn] ||= []).push({ ...m, t: +((performance.now() - tHit) / 1000).toFixed(1), dtMean: +dtMean.toFixed(1), dtMax: Math.max(...dtA) });
      }
      setVar({});
      for (const [vn, a] of Object.entries(row.raw) as [string, any[]][]) {
        const avg = (key: string) => +(a.reduce((s3, x) => s3 + x[key], 0) / a.length).toFixed(3);
        row.rows[vn] = { flicker: avg('flicker'), change: avg('change'), maskPx: Math.round(avg('maskPx')) };
      }
      out.bld.push(row);
      console.info('[bldflick]', q.name, k, 'r', row.r, 'h', row.h, row.rows, row.dust);
      // ---- ② 拍照：同一種大小的另一棟，打倒後 10 秒每 0.5 秒一張整個畫面
      if (got[1] !== undefined) {
        const k2 = got[1], B = aim(k2);
        await sleep(SETTLE);
        hit(k2, B.f); const t2 = performance.now();
        for (let i = 0; i < 20; i++) { await sleep(Math.max(0, t2 + i * 500 - performance.now())); shots.push(await snap(g, `bf_${q.name}_${i}`)); }
        row.snapSlot = k2; row.snapR = +B.f.r.toFixed(1); row.snapH = +B.f.h.toFixed(1); row.snapDist = Math.round(B.dist); row.snapHalf = [+((B.f.bb[2] - B.f.bb[0]) / 2).toFixed(1), +((B.f.bb[3] - B.f.bb[1]) / 2).toFixed(1)];
        row.snapDust = { ...dustOf(B.cx, B.cz, B.f.floor, Math.max(400, 3 * Math.max(B.f.h, 2 * B.f.r))), c: undefined };
        if (Q.get('late2')) { await sleep(8000); shots.push(await snap(g, `bf_${q.name}_late18s`)); row.snapDust18 = { ...dustOf(B.cx, B.cz, B.f.floor, Math.max(400, 3 * Math.max(B.f.h, 2 * B.f.r))), c: undefined }; }      // 47.03：倒塌後 18 秒再量一次（粉塵擴散到最大）
      }
    }
  } finally {
    setVar({}); unhide(); if (vol && vol.aaMode !== aa0) vol.setAA(aa0);
    g.debug.timeScale = ts0; onFrame = null; post.render = orig; c.update = u0;
  }
  out.shots = shots;
}

/**
 * 47.02（導演：「f22後燃器內部會閃爍，把它修好」，F-14、F-35 也要看）：後燃器噴口內部的閃爍量測（?azrtest=abflick&ac=F-22）。
 *   照 ?ac= 出擊（預設 D01、白天 &hour=13、高度 &alt=2500），飛機定住、後燃器全開（abVis 1、推力 1），鏡頭鎖在噴口中點（visualEffectsAnchors.engines 的平均）的機身座標偏移上：
 *     rear  ：正後方（前 −14、上 0.6、右 0）　quarter：右後方（前 −12、上 2、右 5），都對準噴口中點。
 *   每幀畫完讀回噴口附近 256×192 一塊（畫面座標以噴口中點為中心），量法和 flick／bldflick 一樣：
 *     flicker = |L(t) − (L(t−1)+L(t+1))/2| 的平均（二階時間差），change = |L(t) − L(t−1)| 的平均；
 *     遮罩 = 和「後燃器關閉」的對照幀（同鏡頭、推力 1、8 幀平均）亮度差 > 6 的像素（maskPx）；另外整塊不遮罩的 flickerAll／changeAll；
 *     p95 = 遮罩內每個像素自己的平均閃爍量的第 95 百分位（細環、細線這種只佔少數像素的閃爍，平均會被稀釋）。
 *   開關（正序一輪、倒序一輪，各 &win= 幀，預設 120；名稱可用 + 組合，&vars=a,b+c 自訂）：
 *     base    ：目前的畫法
 *     fxaa    ：反鋸齒換成 FXAA（自機本來就在 TAA 之後才畫；確認 TAA 無關）
 *     still   ：世界時間停住（g.debug.timeScale = 0）：尾焰的 uTime、相位停住；畫面熱擾動（PostFX 用真實時間）照常
 *     stillAll：still＋post.frozen（熱擾動也停）＝只剩繪製端的變化
 *     noHeat  ：不加後燃器噴嘴後方的熱擾動（PostFX.addHeat kind 1；main.ts 的 fx.plumes）
 *     abFrz   ：只把尾焰材質的 uTime、uPh1、uPh2 固定（flick 的 8.4 Hz 明暗、正後方層的熱擾動旋轉、亂流捲動都停）
 *     noAb    ：尾焰網格不畫（每幀在 view.update 之後藏、畫完還原）
 *     noOcc   ：特效不做雲遮擋（FX_FLK.noOcc）
 *     capPO   ：噴嘴零件（名稱 Nozzle_*／Exhaust_* 底下的網格）換成 polygonOffset(1,1) 的材質複本：
 *               F-22 噴嘴與機身在切口（glTF z 6.479）各有一片雙面、共面的 Rig_cut_interior 封口，從正後方看得進去 → 深度互搶
 *     hideNoz ：噴嘴零件整個不畫
 *     move    ：飛機（連同鏡頭）以 250 m/s 往前平移：世界座標每幀在變（尾焰頂點在著色器裡用世界座標 abW 計算，float32 精度約 |pos|×6e-8）
 *     org／far：這個開關開始時把飛機移到世界原點附近（x、z = 500）／往 +x、+z 各 80 km（和 move 組合：move+org、move+far 比較座標大小的影響）
 *   另外每個鏡頭存 16 張連續的噴口畫面（base，row.strip），並每 0.5 秒拍 20 張整個畫面（ab_<鏡頭>_<k>）。
 *   結果 out.ab = [{ ac, view, crop, pos, rows: { 開關: { flicker, change, maskPx, p95, flickerAll, changeAll } }, raw, strip }]
 */
async function abFlickTest(g: any, W: any, out: any) {
  void W;
  const sim = g.sim, pl = sim.player, c = g.camCtl, R = g.renderer as THREE.WebGLRenderer, gl = R.getContext(), post = g.post;
  sim.cheats.freezePlayer = true; (sim as any).finish = () => {};
  Object.assign(g.cheats, { noDamage: true }); g.applyCheats();
  const hr = +(Q.get('hour') || 13); g.atmosphere.startClock(hr, 1e7); out.hour = hr;
  pl.pos.y = +(Q.get('alt') || 2500); await sleep(3000);
  out.ab = []; out.ac = pl.def?.id || pl.type;
  const S: any = pl.state, def = pl.def, sc = def.scale || 1;
  const model = g.view?.models?.get(pl.id);
  if (!model) { out.ab.push({ error: '找不到自機模型' }); return; }
  const grp = model.group as THREE.Object3D;
  // 尾焰網格、噴嘴零件
  const abMeshes: THREE.Mesh[] = []; grp.traverse((o: any) => { if (o.isMesh && o.name === 'afterburner') abMeshes.push(o); });
  const abMat = abMeshes[0]?.material as THREE.ShaderMaterial | undefined;
  const nozMeshes: THREE.Mesh[] = [];
  grp.traverse((o: any) => { if (!o.isMesh || o.name === 'afterburner') return; for (let p: THREE.Object3D | null = o; p && p !== grp; p = p.parent) if (/^(Nozzle_|Exhaust_)/.test(p.name)) { nozMeshes.push(o); return; } });
  out.abMeshes = abMeshes.length; out.nozMeshes = nozMeshes.length;
  const engines: number[][] = def.visualEffectsAnchors?.engines || [];
  // 控制：後燃器全開、其他舵面中立（rigshow 的 setCtl）
  const ctl = { ab: 1, t: 1, v: 250 };
  const setCtl = () => { S.ctlPitch = 0; S.ctlRoll = 0; S.ctlYaw = 0; S.airbrake = 0; S.abVis = ctl.ab; S.afterburner = ctl.ab > 0.5; S.throttle = ctl.t; S.alpha = 0; S.sweep = 0; S.speed = ctl.v; };
  type AV = { aa?: 'fxaa'; still?: boolean; stillAll?: boolean; noHeat?: boolean; abFrz?: boolean; noAb?: boolean; noOcc?: boolean; capPO?: boolean; hideNoz?: boolean; move?: boolean; org?: boolean; far?: boolean };
  const F: AV = {};
  const VIEWS: [string, number[]][] = [['rear', [-14, 0.6, 0]], ['quarter', [-12, 2, 5]]];
  let view = VIEWS[0][1];
  const N = new THREE.Vector3(), tmp = new THREE.Vector3();
  const nozMid = () => {
    N.set(0, 0, 0); for (const e of engines) N.add(tmp.set(e[0], e[1], e[2]));
    if (engines.length) N.multiplyScalar(sc / engines.length);
    return N.applyQuaternion(S.quat).add(pl.pos);
  };
  let lastMove = performance.now();
  const u0 = c.update.bind(c);
  c.update = (...a: any[]) => {
    const r = u0(...a); (sim as any).outOfAreaTimer = 0;
    const now = performance.now(), mdt = Math.min(0.05, (now - lastMove) / 1000); lastMove = now;
    if (F.move) pl.pos.addScaledVector(S.fwd, 250 * mdt);      // 在 view.update 之前：模型、熱擾動都用新的位置
    setCtl();
    const n = nozMid();
    c.camera.position.copy(n).addScaledVector(S.fwd, view[0]).addScaledVector(S.up, view[1]).addScaledVector(S.right, view[2]);
    c.camera.up.copy(S.up); c.camera.lookAt(n); c.camera.updateMatrixWorld(true);
    return r;
  };
  // 熱擾動開關
  const ah0 = post.addHeat;
  post.addHeat = function (...a: any[]) { if (F.noHeat && a[6] === 1) return; return ah0.apply(this, a); };
  // 每幀：view.update 之後、畫之前套開關；畫完讀回
  const orig = post.render;
  let onFrame: ((dt: number) => void) | null = null, lastT = performance.now();
  const frz = { t: 0, p1: 0, p2: 0 };
  const hidAb: boolean[] = [], hidNoz: boolean[] = [];
  post.render = function (...a: any[]) {
    if (F.noAb) abMeshes.forEach((m, i) => { hidAb[i] = m.visible; m.visible = false; });
    if (F.hideNoz) nozMeshes.forEach((m, i) => { hidNoz[i] = m.visible; m.visible = false; });
    if (F.abFrz && abMat) { const u = abMat.uniforms; u.uTime.value = frz.t; u.uPh1.value = frz.p1; u.uPh2.value = frz.p2; }
    let r: any;
    try { r = orig.apply(this, a); }
    finally {
      if (F.noAb) abMeshes.forEach((m, i) => { m.visible = hidAb[i]; });
      if (F.hideNoz) nozMeshes.forEach((m, i) => { m.visible = hidNoz[i]; });
    }
    const n2 = performance.now(), dt = n2 - lastT; lastT = n2;
    if (onFrame) try { onFrame(dt); } catch (e) { console.warn('[abflick]', e); }
    return r;
  };
  // capPO：噴嘴零件換成 polygonOffset 的材質複本（保留 onBeforeCompile、userData：著色器識別相同，不重新編譯）
  const poMat = new Map<THREE.Material, THREE.Material>(), nozOrig = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  const po = (m: THREE.Material) => {
    let cpy = poMat.get(m);
    if (!cpy) {
      const ud = m.userData; m.userData = {};
      try { cpy = m.clone(); } finally { m.userData = ud; }
      cpy.userData = ud; (cpy as any).onBeforeCompile = (m as any).onBeforeCompile; (cpy as any).customProgramCacheKey = (m as any).customProgramCacheKey;
      cpy.polygonOffset = true; cpy.polygonOffsetFactor = 1; cpy.polygonOffsetUnits = 1;
      poMat.set(m, cpy);
    }
    return cpy;
  };
  const setCapPO = (on: boolean) => {
    if (on && !nozOrig.size) for (const m of nozMeshes) { nozOrig.set(m, m.material); m.material = Array.isArray(m.material) ? m.material.map(po) : po(m.material); }
    else if (!on && nozOrig.size) { for (const [m, mt] of nozOrig) m.material = mt; nozOrig.clear(); }
  };
  // 讀回
  const CW = 256, CH = 192, crop = { x: 0, y: 0 }, buf = new Uint8Array(CW * CH * 4);
  const bw = gl.drawingBufferWidth, bh = gl.drawingBufferHeight;
  const readLum = (): Float32Array => {
    R.setRenderTarget(null); gl.readPixels(crop.x, crop.y, CW, CH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    const L = new Float32Array(CW * CH); for (let i = 0; i < L.length; i++) L[i] = 0.2126 * buf[i * 4] + 0.7152 * buf[i * 4 + 1] + 0.0722 * buf[i * 4 + 2];
    return L;
  };
  const toJpeg = (): string => { const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH; const cx = cv.getContext('2d')!; const im = cx.createImageData(CW, CH); for (let y = 0; y < CH; y++) for (let x = 0; x < CW * 4; x++) im.data[y * CW * 4 + x] = buf[(CH - 1 - y) * CW * 4 + x]; cx.putImageData(im, 0, 0); return cv.toDataURL('image/jpeg', 0.85); };
  const frames = (n: number, each?: (L: Float32Array, i: number) => void) => new Promise<{ L: Float32Array[]; dt: number[] }>((res) => {
    if (n <= 0) { res({ L: [], dt: [] }); return; }
    const L: Float32Array[] = [], dts: number[] = [];
    onFrame = (dt) => { const l = readLum(); L.push(l); dts.push(+dt.toFixed(1)); each?.(l, L.length - 1); if (L.length >= n) { onFrame = null; res({ L, dt: dts }); } };
  });
  const metric = (L: Float32Array[], base: Float32Array) => {
    const NP = base.length, mask = new Uint8Array(NP); let mN = 0;
    for (let i = 0; i < NP; i++) { let d = 0; for (const f of L) d += Math.abs(f[i] - base[i]); if (d / L.length > 6) { mask[i] = 1; mN++; } }
    const pf = new Float32Array(NP);
    let fl = 0, mv = 0, nf = 0, nm = 0, flA = 0, mvA = 0;
    for (let t = 1; t < L.length; t++) for (let i = 0; i < NP; i++) {
      const d1 = Math.abs(L[t][i] - L[t - 1][i]); mvA += d1; if (mask[i]) { mv += d1; nm++; }
      if (t < L.length - 1) { const d2 = Math.abs(L[t][i] - 0.5 * (L[t - 1][i] + L[t + 1][i])); flA += d2; pf[i] += d2; if (mask[i]) { fl += d2; nf++; } }
    }
    const vals: number[] = []; for (let i = 0; i < NP; i++) if (mask[i]) vals.push(pf[i] / Math.max(1, L.length - 2)); vals.sort((a, b) => a - b);
    const T = Math.max(1, L.length - 1), T2 = Math.max(1, L.length - 2);
    return { maskPx: mN, flicker: +(fl / Math.max(1, nf)).toFixed(3), change: +(mv / Math.max(1, nm)).toFixed(3), p95: vals.length ? +vals[Math.floor(vals.length * 0.95)].toFixed(3) : 0,
      flickerAll: +(flA / (NP * T2)).toFixed(3), changeAll: +(mvA / (NP * T)).toFixed(3) };
  };
  // 開關
  const vol = g.vol, aa0: 'taa' | 'fxaa' = vol ? vol.aaMode : 'taa', ts0 = g.debug.timeScale, pf0 = !!post.frozen;
  const home = pl.pos.clone(); out.home = [Math.round(home.x), Math.round(home.y), Math.round(home.z)];
  const parse = (name: string): AV => { const v: any = {}; for (const k of name.split('+')) { if (k === 'base') continue; if (k === 'fxaa') v.aa = 'fxaa'; else v[k] = true; } return v; };
  const setVar = (v: AV): number => {
    let wait = 3;
    const wasMoved = F.org || F.far || F.move;
    for (const k of Object.keys(F)) delete (F as any)[k];
    Object.assign(F, v);
    if (F.abFrz && abMat) { const u = abMat.uniforms; frz.t = u.uTime.value; frz.p1 = u.uPh1.value; frz.p2 = u.uPh2.value; }
    g.debug.timeScale = F.still || F.stillAll ? 0 : ts0; post.frozen = F.stillAll ? true : pf0;
    FX_FLK.noOcc = !!F.noOcc;
    setCapPO(!!F.capPO);
    if (F.org) { pl.pos.set(500, home.y, 500); wait = 20; }
    else if (F.far) { pl.pos.set(home.x + 80000, home.y, home.z + 80000); wait = 20; }
    else if (wasMoved || F.move) { pl.pos.copy(home); if (wasMoved) wait = 20; }      // 平移過的開關結束：回到原位（離開 800 m 以上時 TAA 歷史作廢，多等幾幀）
    const want = v.aa || aa0;
    if (vol && vol.aaMode !== want) { vol.setAA(want); wait = Math.max(wait, 12); }
    return wait;
  };
  const DEF = ['base', 'fxaa', 'still', 'stillAll', 'noHeat', 'abFrz', 'noAb', 'noOcc', 'capPO', 'hideNoz', 'move', 'move+noHeat', 'move+org', 'move+far'];
  const VN = Q.get('vars') ? Q.get('vars')!.split(',').filter(Boolean) : DEF;
  const WIN = Number(Q.get('win') || 120);
  const only = Q.get('views') ? Q.get('views')!.split(',') : null;
  const shots: string[] = [];
  try {
    for (const [vname, off] of VIEWS) {
      if (only && !only.includes(vname)) continue;
      view = off; setVar({}); pl.pos.copy(home);
      // 對照：後燃器關（推力 1），8 幀平均
      ctl.ab = 0; await frames(40);
      { const n = nozMid().clone().project(c.camera); crop.x = Math.max(0, Math.min(bw - CW, Math.round((n.x * 0.5 + 0.5) * bw - CW / 2))); crop.y = Math.max(0, Math.min(bh - CH, Math.round((n.y * 0.5 + 0.5) * bh - CH / 2))); }
      await frames(4);
      const ref = new Float32Array(CW * CH); { const r = await frames(8); for (const l of r.L) for (let i = 0; i < l.length; i++) ref[i] += l[i] / r.L.length; }
      ctl.ab = 1; await frames(60);
      const row: any = { ac: out.ac, view: vname, off, crop: [crop.x, crop.y, CW, CH], buf: [bw, bh], pos: [Math.round(pl.pos.x), Math.round(pl.pos.y), Math.round(pl.pos.z)], rows: {} as any, raw: {} as any };
      { const st: string[] = []; await frames(16, () => st.push(toJpeg())); row.strip = st; }
      for (const vn of [...VN, ...[...VN].reverse()]) {
        await frames(setVar(parse(vn)));
        const r = await frames(WIN), m = metric(r.L, ref);
        const dtA = r.dt.slice(1), dtMean = dtA.reduce((a, b) => a + b, 0) / Math.max(1, dtA.length);
        (row.raw[vn] ||= []).push({ ...m, dtMean: +dtMean.toFixed(1), dtMax: dtA.length ? Math.max(...dtA) : 0, pos: [Math.round(pl.pos.x), Math.round(pl.pos.z)] });
      }
      setVar({}); pl.pos.copy(home);
      for (const [vn, a] of Object.entries(row.raw) as [string, any[]][]) {
        const avg = (key: string) => +(a.reduce((s3, x) => s3 + x[key], 0) / a.length).toFixed(3);
        row.rows[vn] = { flicker: avg('flicker'), change: avg('change'), maskPx: Math.round(avg('maskPx')), p95: avg('p95'), flickerAll: avg('flickerAll'), changeAll: avg('changeAll') };
      }
      out.ab.push(row);
      console.info('[abflick]', out.ac, vname, row.rows);
      // 整個畫面：每 0.5 秒一張，20 張（base）
      await frames(10);
      const t2 = performance.now();
      for (let k = 0; k < 20; k++) { await sleep(Math.max(0, t2 + k * 500 - performance.now())); shots.push(await snap(g, `ab_${vname}_${k}`)); }
    }
  } finally {
    setVar({}); pl.pos.copy(home); FX_FLK.noOcc = false; setCapPO(false);
    if (vol && vol.aaMode !== aa0) vol.setAA(aa0);
    g.debug.timeScale = ts0; post.frozen = pf0; onFrame = null; post.render = orig; post.addHeat = ah0; c.update = u0;
  }
  out.shots = shots;
}
