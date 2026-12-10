// 自動飛行（玩家 AI）閃飛彈與開火的量測：D01，玩家由展示 AI 代飛，無敵；統計被飛彈命中、擊墜、閃避時的 G 與坡度
declare const process: any;
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
let hits = 0, kills = 0, evT = 0, evG = 0, evGmax = 0, evBank = 0, evN = 0, firedInEvade = 0, launches = 0, decoyed = 0;
const SEEDS = Number(process.argv[2] || 3), T = Number(process.argv[3] || 420);
for (let sd = 0; sd < SEEDS; sd++) {
  let seed = 1234 + sd * 77; Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const sim = new Sim(defaultRoster()); sim.godMode = true;
  const pl = sim.player; pl.ai = new AIController(pl, sim, 0, true);
  const DT = 1 / 60;
  while (sim.time < T && !sim.result) {
    sim.step(DT);
    const st = (pl.ai as any).state;
    if (st === 'evade') { evT += DT; evN++; evG += Math.abs(pl.state.g); evGmax = Math.max(evGmax, Math.abs(pl.state.g)); evBank += Math.abs((pl.state as any).bank || 0); }
    for (const e of sim.events) {
      if (e.type === 'damage' && e.target === pl && (e.cause === 'MSL' || e.cause === 'QAAM' || e.cause === '4AAM')) hits++;
      if (e.type === 'destroyed' || e.type === 'kill') { if ((e as any).killer === pl || (e as any).by === pl || (e as any).source === pl) kills++; }
      if (e.type === 'launch' && e.owner === pl) { launches++; if (st === 'evade') firedInEvade++; }
    }
    sim.events.length = 0;
  }
  kills += 0;
  console.log(`seed ${sd}: t=${sim.time.toFixed(0)} enemiesDown=${sim.enemies.filter((x) => !x.alive).length} playerKills=${(pl as any).stats?.kills ?? '?'}`);
}
console.log(`missile hits on player ${hits}, launches ${launches} (in evade ${firedInEvade}), evade time ${evT.toFixed(0)}s, avg |G| in evade ${(evG / Math.max(1, evN)).toFixed(2)}, max ${evGmax.toFixed(1)}, avg bank ${(evBank / Math.max(1, evN) * 57.3).toFixed(0)}°`);
