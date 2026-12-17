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
 *   預覽器另外加：N 在正前方引爆核彈、1～9／0／- 固定晴天樣貌、= 回到自動輪換、H 顯示／隱藏說明。
 */
import * as THREE from 'three';
import { SKY_MOODS } from '../render/skyMood';
import { SPEED_STEPS, BASE_SPEED } from '../render/FreeCamera';

const Q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
export const CLOUD_VIEW = Q.get('cloudview') === '1';
const FT = 0.3048;
const NUKE_KM = 25;              // 【提案】核彈在正前方 25 km、離海面 500 m（和暫停選單的核爆測試一樣的高度）

/** 起始位置（main.ts）：高度 10,000 ft（3,048 m）、速度段 ×100（時速 2,000 公里）【提案】 */
export function installCloudView(g: any) {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:12px;top:10px;z-index:99999;color:#fff;font:15px/1.45 "Noto Sans TC","Microsoft JhengHei",sans-serif;text-shadow:0 0 3px #000,0 0 6px #000;pointer-events:none;white-space:pre;visibility:visible';
  document.body.appendChild(box);

  // 只留光源、鏡頭與核爆；其餘（地形、海、島、樹）每次繪製前藏起來
  const scene: THREE.Scene = g.world.scene;
  const keep = new Set<THREE.Object3D>();
  for (const n of g.nukes || []) if ((n as any).group) keep.add((n as any).group);
  const prev = scene.onBeforeRender;
  scene.onBeforeRender = function (this: THREE.Scene, ...a: any[]) {
    for (const o of scene.children as THREE.Object3D[]) { if ((o as any).isLight || (o as any).isCamera || keep.has(o)) continue; o.visible = false; }
    return (prev as any).apply(this, a);
  } as any;

  // 遊戲的介面（開機畫面、選單、HUD 文字）藏起來
  const cv = g.renderer.domElement as HTMLCanvasElement;
  const hideUi = () => { for (const el of Array.from(document.body.children) as HTMLElement[]) { if (el === box || el === cv || el.contains(cv) || el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue; el.style.visibility = 'hidden'; } };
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

  const moodKeys = SKY_MOODS.map((m, i) => `${i < 9 ? i + 1 : i === 9 ? 0 : '-'} ${m.label}`).join('\n');
  let t = 0;
  const tick = () => {
    requestAnimationFrame(tick);
    if (++t % 60 === 0) hideUi();
    const v = g.vol;
    if (!v || !v.ready) { box.textContent = v?.failed ? '體積雲無法在這台電腦上使用：' + v.failed : '體積雲預覽器：正在準備體積雲（計算大氣、編譯雲的著色器）…'; return; }
    const altM = fc.pos.y, sp = fc.vel.length();
    const fixed = (v as any).moodUrl ? (v as any).moodUrl.fixed : -1;
    const mi = v.skyMoodIndex ?? 0;
    const lines = [
      `高度　${Math.round(altM / FT).toLocaleString()} ft（${Math.round(altM).toLocaleString()} m）`,
      `速度　${Math.round(sp * 3.6).toLocaleString()} km/h（${Math.round(sp * 1.943844).toLocaleString()} kt）`,
      `速度段 ×${SPEED_STEPS[fc.step]}（最高 ${Math.round(BASE_SPEED * SPEED_STEPS[fc.step] * 3.6).toLocaleString()} km/h，Shift ×4）`,
      `時刻　13:00　晴天樣貌：${SKY_MOODS[mi]?.label ?? '-'}${fixed >= 0 ? '（固定）' : '（自動輪換）'}${String(v.skyMood || '').includes('→') ? '　換樣貌中 ' + v.skyMood : ''}`,
    ];
    if (help) lines.push('', 'W/S 前後　A/D 平移　E/Q 升降　方向鍵或滑鼠轉視角（點畫面鎖定，Esc 解除）　V 速度段　Shift ×4',
      `N 正前方 ${NUKE_KM} km 引爆核彈　= 樣貌自動輪換　H 隱藏說明`, '固定樣貌：', moodKeys);
    box.textContent = lines.join('\n');
  };
  requestAnimationFrame(tick);
}
