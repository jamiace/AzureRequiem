// 第 43.28 版：第一關的進場台詞是不是在接戰之前說完（自動飛行代飛；MODE=rush 時玩家一路後燃器全開直衝敵機）
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
let seed = 77; Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const r = defaultRoster(); r.settings.story = true;
const sim = new Sim(r); sim.godMode = true; sim.player.ai = new AIController(sim.player, sim, 0, true);
const radio = new Radio(loadSettings());
let said = '';
const near = () => { const en = sim.enemies.filter((e) => e.active); if (!en.length) return '-'; return (Math.min(...en.map((e) => Math.min(...sim.allies.filter((a) => a.active).map((a) => a.pos.distanceTo(e.pos))))) / 1000).toFixed(1) + ' km'; };
while (sim.time < Number(process.argv[2] || 260) && !sim.result) {
  if (process.env.MODE === 'rush') { const pl = sim.player; pl.state.speed = Math.max(pl.state.speed, 420); }
  sim.step(1 / 30);
  for (const e of sim.events) { radio.onEvent(e, sim); if (e.type === 'wave') console.log(`${sim.time.toFixed(0)}s WAVE ${(e as any).wave}  nearest ${near()}`); }
  sim.events.length = 0; radio.update(1 / 30, sim);
  const cur = radio.current ? (radio as any).curItem?.id : '';
  if (cur && cur !== said && /^SCN|^AWX-NEW/.test(cur)) console.log(`${sim.time.toFixed(0)}s   ${cur} ${radio.current!.name}: ${radio.current!.zh}   [nearest enemy ${near()}]`);
  said = cur;
}
