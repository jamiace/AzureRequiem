// 第 44.63 版：pilot AI 在 ANZU 血條出現前（attackable = false）不對它射飛彈
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; (r.settings as any).d02Search = true; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; sim.player.ai = new AIController(sim.player, sim, 0, true);
const radio = new Radio(loadSettings()); const s2: any = sim.s2;
let before = 0, after = 0, liveAt = -1;
for (let i = 0; i < 30 * 200 && !sim.result; i++) {
  sim.step(1 / 30);
  for (const e of sim.events as any[]) { radio.onEvent(e, sim); if (e.type === 'launch' && e.owner === sim.player) { if (s2.attackable) after++; else if (s2.stage === 'boss') before++; } }
  sim.events.length = 0; radio.update(1 / 30, sim);
  if (liveAt < 0 && s2.attackable) liveAt = sim.time;
}
console.log('player missiles in boss stage before bar:', before, '| after bar:', after, '| bar at', liveAt.toFixed(0), 's');
