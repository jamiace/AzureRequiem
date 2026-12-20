/**
 * UE5 移植：整場模擬比對的網頁版參考值（C++ 的 Sim 寫好後，用同一份編成、同一個亂數種子逐步比對）
 *   做法（取自先前的效能測試程式，改成可重現的版本）：
 *     1. 瀏覽器全域物件換成替身（stub-browser）；assets/ 的檔案由 run-ts.mjs 換成替身（地形 .bin = synthBin 的合成高度圖，C++ 讀同一份）
 *     2. Math.random 換成 mulberry32(種子)：和 C++ 的 azr3::Random 同一個演算法 → 呼叫順序一樣就逐位元一樣（呼叫位置見 RANDOM_SITES.md）
 *     3. 套用 data/default-tuning.json（同遊戲開機）；編成 = 預設編成，settings.mission = D01／D02
 *     4. 玩家交給自動飛行（new AIController(player, sim, 0, true)），godMode = true（玩家不會被擊落，整場跑得完）
 *     5. 每 step(1/60) 之後記錄一列：時間、每架飛機與地面單位的位置／速度／HP／存活、飛彈、事件種類；每 every 步存一次
 *   輸出 <輸出資料夾>/sim_golden_<關卡>.jsonl（一行一個時間點）
 *   用法：node tools/ue/run-ts.mjs tools/ue/sim-golden.ts <輸出資料夾> [D01|D02] [秒數=60] [種子=1] [every=6]
 *   注意：Math.sin／cos／exp／atan2／pow… 的最後一位元，V8 和 C++ 標準函式庫不一定一樣（見 PORTING.md「超越函數」），
 *         要逐位元一樣必須兩邊都換成同一份實作；在那之前請用容許誤差比對，並以「事件序列（誰在何時被擊落）」為主要判準
 */
import './stub-browser';
import * as fs from 'fs';
import * as path from 'path';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { mulberry32 } from '../../src/core/math';
import { defaultRoster } from '../../src/data/roster';
import { Sim } from '../../src/game/Sim';
import { AIController } from '../../src/ai/AIController';

const [outDir, mission = 'D01', secs = '60', seed = '1', every = '6'] = process.argv.slice(2);
if (!outDir) { console.error('用法：node tools/ue/run-ts.mjs tools/ue/sim-golden.ts <輸出資料夾> [D01|D02] [秒數] [種子] [every]'); process.exit(1); }
applyTuning(defaultSettings(), defaultTuning as any);
Math.random = mulberry32(Number(seed));
const r = defaultRoster(); (r.settings as any).mission = mission;
const sim = new Sim(r); sim.godMode = true;
sim.player.ai = new AIController(sim.player, sim, 0, true);
const v3 = (v: { x: number; y: number; z: number }) => [v.x, v.y, v.z];
const unit = (a: any) => ({ id: a.id, cs: a.callsign, p: v3(a.pos), v: v3(a.vel), hp: a.hp, al: a.alive, sp: a.spawned, tg: a.target ? a.target.id : 0, st: a.ai ? a.ai.state : '' });
fs.mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, `sim_golden_${mission}.jsonl`);
const fd = fs.openSync(file, 'w');
const N = Math.round(60 * Number(secs)), E = Math.max(1, Number(every));
let evs: string[] = [];
for (let i = 1; i <= N && !sim.result; i++) {
  sim.step(1 / 60);
  for (const e of sim.events) evs.push(e.type);
  sim.events.length = 0;
  if (i % E === 0 || sim.result) {
    fs.writeSync(fd, JSON.stringify({ i, t: sim.time, ac: sim.aircraft.map(unit), gr: sim.ground.map(unit), ms: sim.missiles.filter((m) => m.alive).map((m) => ({ id: m.id, p: v3(m.pos), tg: m.target ? m.target.id : 0 })), ev: evs, res: sim.result }) + '\n');
    evs = [];
  }
}
fs.closeSync(fd);
console.log(`${mission}：模擬 ${sim.time.toFixed(1)} 秒、飛機 ${sim.aircraft.length} 架、地面 ${sim.ground.length}、飛彈 ${sim.missiles.length}、結果 ${sim.result ?? '未分出'} → ${file}`);
