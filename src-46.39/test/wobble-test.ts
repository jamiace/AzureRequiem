(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const radio = new Radio(loadSettings());
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; const s2: any = sim.s2;
s2.debugStage(4); for (let i = 0; i < 900 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; } sim.cine = null;
for (const p of s2.parts) if (!p.isHull && p.alive) sim.destroy(p, sim.player, 'X'); s2.hull.hp = 0; s2.debugStage('end');
const slaps: string[] = []; const wl: string[] = []; const FT = 0.3048; let t0 = -1, t100 = -1, tSea = -1, tSplash = -1, alt0 = 0, hd = 0, last = '', prevT = 0;
for (let i = 0; i < 30 * 400; i++) {
  sim.step(1 / 30); for (const e of sim.events) { if (e.type === 's2splash' && tSplash < 0) tSplash = sim.time; if (e.type === 's2slap') slaps.push(`${(sim.time - s2.seaT).toFixed(2)}s ${e.side > 0 ? '右翼' : e.side < 0 ? '左翼' : '機頭'} ${(e.amt as number).toFixed(2)}`); radio.onEvent(e, sim); } sim.events.length = 0; radio.update(1 / 30, sim);
  const act = s2.crashCameraActive; const w = s2.skimWobble; if (w && Math.abs((w.s * 2) - Math.round(w.s * 2)) < 0.02) wl.push(`${w.s.toFixed(1)}s 滾${(w.sideDown*57.3).toFixed(1)} 俯${(w.noseDown*57.3).toFixed(1)} 偏${(-w.yaw*57.3).toFixed(1)}`);
  if (act && t0 < 0) { t0 = sim.time; alt0 = s2.crashAltitude / FT; }
  if (t0 > 0 && t100 < 0 && s2.crashAltitude <= 100 * FT) t100 = sim.time;
  if (t0 > 0 && tSea < 0 && s2.seaT >= 0) tSea = sim.time;
  if (t0 > 0 && !act) { last = `動畫結束 ${(sim.time - t0).toFixed(1)}s（大爆炸後 ${(sim.time - s2.crashT).toFixed(1)}s）`; break; }
}
console.log(`起點離海 ${alt0.toFixed(0)} ft | 到 100 ft：${(t100 - t0).toFixed(1)}s | 碰海 ${(tSea - t0).toFixed(1)}s | 水花 ${(tSplash - t0).toFixed(1)}s | 大爆炸 ${(s2.crashT - t0).toFixed(1)}s | ${last}`);

console.log('拍水：', slaps.join('、'));
console.log(wl.slice(0, 20).join(' | '));
