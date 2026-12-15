(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves(); r.settings.altitude = Math.round(15000 * 0.3048);
const sim = new Sim(r); sim.godMode = true; sim.player.ai = new AIController(sim.player, sim, 0, true);
const radio = new Radio(loadSettings()); const s2: any = sim.s2!;
for (let i = 0; i < 30; i++) sim.step(1 / 30);
s2.debugStage(1); for (let i = 0; i < 300; i++) sim.step(1 / 30); sim.cine = null;
s2.debugStage('end');
const t0 = sim.time; let said = '', cam = true, crash = -1;
while (!sim.result && sim.time < t0 + 200) {
  sim.step(1 / 30); for (const e of sim.events) radio.onEvent(e, sim); sim.events.length = 0; radio.update(1 / 30, sim);
  if (s2.crashT >= 0 && crash < 0) { crash = s2.crashT; console.log(`${(sim.time - t0).toFixed(1)}s  ** IMPACT`); }
  if (cam && !s2.crashCameraActive && crash >= 0) { cam = false; console.log(`${(sim.time - t0).toFixed(1)}s  ** crash camera ends`); }
  const cur = (radio as any).curItem?.id; if (cur && cur !== said) console.log(`${(sim.time - t0).toFixed(1)}s  ${cur} ${radio.current!.name}: ${radio.current!.zh}`); said = cur || '';
}
console.log(`${(sim.time - t0).toFixed(1)}s  RESULT ${sim.result}`);
