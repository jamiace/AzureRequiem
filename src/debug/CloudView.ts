/**
 * 體積雲預覽器（導演 12-17：「做一個只有體積雲的預覽器給我，要跟遊戲中完全一樣的雲……可以讓我控制空拍機飛行，
 *   時間固定 13:00……飛機、地面航拍、建築啥的都拿掉……記得要顯示高度跟速度，要有核彈」）。
 *
 * 網址加 ?cloudview=1（任何網址都可以，不限本機）。做法：
 *   - 開機、預熱照正常遊戲跑完，自動以自由飛行出擊第一關（最輕），立刻切成空拍機；雲、天空、陽光、大氣全部是遊戲本身那一套（同一份程式，不是複製品）。
 *   - 場景裡的東西（地形、海、建築、樹、飛機、特效）在每次繪製前藏起來，只留光源與核爆；地面與海只剩大氣模型裡的地球球面（簡單著色）。
 *   - 時刻固定 13:00、天氣晴（晴天 11 種樣貌照遊戲每 5～9 分鐘自動輪換，也可以用數字鍵固定一種）。
 *   - 畫面左上：高度（ft／公尺）、速度（km/h／節）、速度段、目前的雲樣貌。
 * 操作（空拍機原本的操作）：W／S 前後（沿視線）、A／D 平移、E／Q 升降、方向鍵或滑鼠轉視角（點畫面鎖定滑鼠）、V 切速度段、Shift ×4。
 *   預覽器另外加：N 在正前方引爆核彈、1～9／0／- 固定晴天樣貌、= 回到自動輪換、H 顯示／隱藏說明。
 */
import * as THREE from 'three';
import { SKY_MOODS } from '../render/skyMood';
import { SPEED_STEPS, BASE_SPEED } from '../render/FreeCamera';

const Q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
export const CLOUD_VIEW = Q.get('cloudview') === '1';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FT = 0.3048;
const START_ALT_FT = 10000;      // 【提案】起始高度
const START_STEP = 3;            // 【提案】起始速度段（×100 ＝ 時速 2,000 公里）
const NUKE_KM = 25;              // 【提案】核彈在正前方 25 km、離海面 500 m（和暫停選單的核爆測試一樣的高度）

export async function cloudView() {
  if (!CLOUD_VIEW) return;
  const W = window as any;
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:12px;top:10px;z-index:99999;color:#fff;font:15px/1.45 "Noto Sans TC","Microsoft JhengHei",sans-serif;text-shadow:0 0 3px #000,0 0 6px #000;pointer-events:none;white-space:pre;visibility:visible';
  box.textContent = '體積雲預覽器：載入中（著色器編譯完會自動開始）…';
  document.body.appendChild(box);

  for (let i = 0; i < 2400 && !(W.__game && W.__game.screens?.current === 'menu' && !W.__game.bootWarming); i++) await sleep(250);
  const g = W.__game; if (!g) { box.textContent = '體積雲預覽器：遊戲沒有啟動'; return; }
  if (g.bgIndex) await g.bgIndex;
  const st = g.roster.settings; st.mission = 'D01'; st.story = false;
  g.launch(true);
  for (let i = 0; i < 2400 && (g.compilingSortie !== null || g.fxWarm > 0 || g.mode !== 'playing'); i++) await sleep(250);
  const sim = g.sim;
  g.pause = () => { /* 預覽器不進暫停選單（Esc 只解除滑鼠鎖定） */ };
  (sim as any).finish = () => {};
  Object.assign(g.cheats, { noDamage: true, freezePlayer: true }); g.applyCheats();
  try { g.music.setPaused(true); } catch { /* */ }
  const fixClock = () => { g.atmosphere.autoWeather = false; g.atmosphere.setWeather('clear'); g.atmosphere.weatherAge = 1e6; g.atmosphere.startClock(13, 1e7); };
  fixClock();
  g.cheats.freeCam = true;

  // 只留光源、鏡頭與核爆；其餘每次繪製前藏起來（每幀別的程式可能又把東西設成看得見，所以在 render 的最前面做）
  const scene: THREE.Scene = g.world.scene;
  const keep = new Set<THREE.Object3D>();
  for (const n of g.nukes || []) if ((n as any).group) keep.add((n as any).group);
  const prev = scene.onBeforeRender;
  scene.onBeforeRender = function (this: THREE.Scene, ...a: any[]) {
    for (const o of scene.children as THREE.Object3D[]) { if ((o as any).isLight || (o as any).isCamera || keep.has(o)) continue; o.visible = false; }
    return (prev as any).apply(this, a);
  } as any;

  // 遊戲的介面（HUD、選單）藏起來，只留畫面與預覽器的資訊
  const cv = g.renderer.domElement as HTMLCanvasElement;
  const hideUi = () => { for (const el of Array.from(document.body.children) as HTMLElement[]) { if (el === box || el === cv || el.contains(cv)) continue; el.style.visibility = 'hidden'; } };
  hideUi();

  // 空拍機開始之後放到起始位置
  for (let i = 0; i < 200 && !g.fc.active; i++) await sleep(50);
  const fc = g.fc;
  fc.pos.set(0, START_ALT_FT * FT, 0); fc.vel.set(0, 0, 0); fc.yaw = 0; fc.pitch = 0; fc.step = START_STEP;
  try { g.vol?.resetHistory?.(); } catch { /* */ }

  let help = true;
  const nukeAhead = () => {
    const f = new THREE.Vector3(-Math.sin(fc.yaw), 0, -Math.cos(fc.yaw));
    const p = new THREE.Vector3(fc.pos.x + f.x * NUKE_KM * 1000, 500, fc.pos.z + f.z * NUKE_KM * 1000);
    sim.nuke(p);
  };
  addEventListener('keydown', (e) => {
    const c = e.code;
    if (c === 'KeyN' && !e.repeat) { nukeAhead(); return; }
    if (c === 'KeyH' && !e.repeat) { help = !help; return; }
    if (c === 'Equal') { g.vol?.setSkyMood?.(-1); return; }
    const d = c === 'Digit0' ? 10 : c === 'Minus' ? 11 : /^Digit[1-9]$/.test(c) ? +c.slice(5) : 0;
    if (d >= 1 && d <= SKY_MOODS.length) g.vol?.setSkyMood?.(d - 1);
  }, true);

  const moodKeys = SKY_MOODS.map((m, i) => `${i < 9 ? i + 1 : i === 9 ? 0 : '-'} ${m.label}`).join('\n');
  let t = 0;
  const tick = () => {
    requestAnimationFrame(tick);
    if (++t % 60 === 0) { hideUi(); if (g.atmosphere.weather !== 'clear') fixClock(); }
    if (!g.fc.active) return;
    const altM = fc.pos.y, sp = fc.vel.length();
    const v = g.vol, fixed = v && (v as any).moodUrl ? (v as any).moodUrl.fixed : -1;
    const mi = v?.skyMoodIndex ?? 0;
    const lines = [
      `高度　${Math.round(altM / FT).toLocaleString()} ft（${Math.round(altM).toLocaleString()} m）`,
      `速度　${Math.round(sp * 3.6).toLocaleString()} km/h（${Math.round(sp * 1.943844).toLocaleString()} kt）`,
      `速度段 ×${SPEED_STEPS[fc.step]}（最高 ${Math.round(BASE_SPEED * SPEED_STEPS[fc.step] * 3.6).toLocaleString()} km/h，Shift ×4）`,
      `時刻　13:00　晴天樣貌：${SKY_MOODS[mi]?.label ?? '-'}${fixed >= 0 ? '（固定）' : '（自動輪換）'}${v?.skyMood?.includes('→') ? '　換樣貌中 ' + v.skyMood : ''}`,
    ];
    if (help) lines.push('', 'W/S 前後　A/D 平移　E/Q 升降　方向鍵或滑鼠轉視角（點畫面鎖定，Esc 解除）　V 速度段　Shift ×4',
      `N 正前方 ${NUKE_KM} km 引爆核彈　= 樣貌自動輪換　H 隱藏說明`, '固定樣貌：', moodKeys);
    box.textContent = lines.join('\n');
  };
  requestAnimationFrame(tick);
}
