/** 自動代飛時網頁版自己打下幾架：同樣的名單（自己 F-14、三架僚機、三波敵機），跑很多個亂數。給 Unreal 的代飛對照。用法：node tools/ue/run-ts.mjs tools/ue/auto_kills.ts <秒> <幾場> */
import './stub-browser';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { mulberry32 } from '../../src/core/math';
import { defaultRoster } from '../../src/data/roster';
import { Sim } from '../../src/game/Sim';
import { AIController } from '../../src/ai/AIController';

applyTuning(defaultSettings(), defaultTuning as any);
const sec = Number(process.argv[2] || 275), runs = Number(process.argv[3] || 20), mine: number[] = [], team: number[] = [];
for (let k = 1; k <= runs; k++) {
  const r = defaultRoster() as any; Object.assign(r.settings, { story: false, groundDefenses: false, mission: 'D01' }); r.allies[0].aircraft = 'F-14';
  Math.random = mulberry32(k); const sim = new Sim(r) as any; sim.ground = []; sim.godMode = true; const pl = sim.player; pl.ai = new AIController(pl, sim, 0, true);
  let a = 0, b = 0; for (let i = 0; i < sec * 60; i++) { sim.step(1 / 60); for (const e of sim.events) if (e.type === 'destroyed' && e.victim?.faction === 'enemy') { if (e.killer === pl) a++; else if (e.killer) b++; } sim.events.length = 0; }
  mine.push(a); team.push(b);
}
const avg = (x: number[]) => (x.reduce((p, q) => p + q, 0) / x.length).toFixed(2);
console.log(`網頁版代飛 ${sec} 秒 × ${runs} 場：自己打下 ${mine.join(' ')}，平均 ${avg(mine)}；僚機打下 ${team.join(' ')}，平均 ${avg(team)}`);
