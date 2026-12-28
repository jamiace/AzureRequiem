// bgm_parity.mjs 用：網頁版第一關電腦代飛打幾場，記下每一步的戰況和網頁版放第幾號
import { writeFileSync } from 'node:fs';
import { AIController } from '../../../src/ai/AIController';
import { defaultRoster } from '../../../src/data/roster';
import { Sim } from '../../../src/game/Sim';
import { anyInHud } from '../../../src/game/hudRange';

let seed = 1; Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
/** cut：登場動畫關掉（Unreal 版還沒有動畫） */
function play(name: string, s: number, god: boolean, end?: (sim: Sim) => void) {
  seed = s; const sim: any = new Sim(defaultRoster()); sim.player.ai = new AIController(sim.player, sim, 0); sim.godMode = god;
  for (const c of Object.values(sim.story.S.cutscenes || {}) as any[]) if (c && typeof c === 'object') c.enabled = false;
  const steps: number[][] = [], web: number[][] = []; let cue = 0, after = 0;
  while (after < 60 && sim.time < 1500) {
    if (end) end(sim); sim.step(1 / 60);
    for (const e of sim.events) if (e.type === 'music') cue = e.cue; sim.events.length = 0;
    const foes = sim.enemies.filter((e: any) => e.active && e.wave === sim.wave), ty = foes.some((e: any) => e.pilot === 'TYRANT'), over = sim.result ? (sim.result === 'defeat' ? 2 : 1) : 0;
    steps.push([sim.time, sim.wave, sim.roster.waves.length, sim.story.tyrantWave, foes.length, +anyInHud(sim.player, foes), +ty, foes.length - +ty, over]); web.push([cue, over === 2 ? 0.6 : 1]); if (over) after++;
  }
  return { name, result: sim.result, steps, web };
}
const lose = (sim: any) => { if (sim.wave === 2 && sim.time > 200 && !sim.result) { sim.godMode = false; sim.destroy(sim.player, null, 'x'); } };
// TYRANT 比隊員先被打下
const tyrantFirst = (sim: any) => { if (sim.wave === 3) { const t = sim.enemies.find((e: any) => e.active && e.pilot === 'TYRANT'); if (t && sim.time - sim.lastWaveTime > 40) sim.destroy(t, sim.player, 'x'); } };
// 隊員一架一架被打下，剩暴君，再打下暴君（贏）
const escorts = (sim: any) => { if (sim.wave === 3 && sim.time - sim.lastWaveTime > 30 && sim.time % 5 < 1 / 60) { const l = sim.enemies.filter((e: any) => e.active), e = l.find((x: any) => x.pilot !== 'TYRANT') || (sim.time - sim.lastWaveTime > 90 && l[0]); if (e) sim.destroy(e, sim.player, 'x'); } };
// 兩波之間隔很久：清空 20 秒後要回到平常那首
const slow = (sim: any) => { sim.story.S.waves.rest = { slow: 40, fast: 40 }; };
writeFileSync(process.argv[2] + '/games.json', JSON.stringify([play('第一場', 1, true), play('第二場', 7, true), play('第二波被打下', 3, true, lose), play('暴君先被打下', 5, true, tyrantFirst), play('隊員先全滅', 5, true, escorts), play('兩波隔很久', 9, true, slow)]));
