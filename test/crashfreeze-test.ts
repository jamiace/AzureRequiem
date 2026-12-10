(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const radio = new Radio(loadSettings());
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; sim.player.ai = new AIController(sim.player, sim, 0, true);
const s2: any = sim.s2; s2.debugStage(4); for (let i = 0; i < 900 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; } sim.cine = null;
for (const p of s2.parts) if (!p.isHull && p.alive) sim.destroy(p, sim.player, 'X'); s2.hull.hp = 0; s2.debugStage('end'); console.log('sinking', s2.sinking);
let on = -1, moved = 0, wmoved = 0, p0: any = null, w0: any[] = [], t0 = sim.time, after = 0, pEnd: any = null;
for (let i = 0; i < 30 * 200; i++) {
  sim.step(1 / 30); for (const e of sim.events) radio.onEvent(e, sim); sim.events.length = 0; radio.update(1 / 30, sim);
  const act = s2.crashCameraActive, wings = sim.wingmen.filter((w) => w.active);
  if (act) { const dm = Math.min(...sim.allies.filter((a: any) => a.active).map((a: any) => a.pos.distanceTo(s2.pos))); (globalThis as any).dmin = Math.min((globalThis as any).dmin ?? 1e9, dm); (globalThis as any).dmax = Math.max((globalThis as any).dmax ?? 0, dm); }
  if (act && on < 0) { on = sim.time; p0 = sim.player.pos.clone(); w0 = wings.map((w) => w.pos.clone()); }
  if (act && p0) { moved = Math.max(moved, p0.distanceTo(sim.player.pos)); wings.forEach((w, j) => { if (w0[j]) wmoved = Math.max(wmoved, w0[j].distanceTo(w.pos)); }); }
  if (on > 0 && !act) { if (!pEnd) pEnd = { t: sim.time, p: sim.player.pos.clone() }; else after = pEnd.p.distanceTo(sim.player.pos); if (sim.time - pEnd.t > 5) break; }
}
console.log('ally-ANZU distance during crash cam min/max', ((globalThis as any).dmin).toFixed(0), ((globalThis as any).dmax).toFixed(0)); console.log(`墜機鏡頭 ${on > 0 ? (on - t0).toFixed(1) + 's 開始' : '沒出現'}，持續 ${pEnd ? (pEnd.t - on).toFixed(1) : '?'} s | 期間玩家移動 ${moved.toFixed(1)} m、僚機最多移動 ${wmoved.toFixed(1)} m | 結束後 5 秒玩家移動 ${after.toFixed(0)} m`);
