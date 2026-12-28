/**
 * UE5 移植：整場空戰的網頁版參考值（C++ 的 Sim、AIController 逐步比對用）
 *   一般模式（沒有劇情導演）：第一關的三波敵機（Su-30、Su-35；第三波 Tyrant 和三架 Su-47）、三架僚機，不放艦艇和島上防空。
 *   玩家照固定規則飛（機頭轉向目標、鎖定就射、有飛彈來就放熱焰彈），轉到哪個方向寫進檔案，C++ 照抄；敵機和僚機兩邊各自算。
 *   輸出 <輸出資料夾>/enemies_golden.jsonl、islands.bin
 * 用法：AZR_ROUND_MATH=1 node tools/ue/run-ts.mjs tools/ue/export-enemies.ts <輸出資料夾>
 */
import './stub-browser';
import * as fs from 'fs';
import * as path from 'path';
import * as THREE from 'three';
import islandsBin from '../../assets/terrain/islands.bin';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { mulberry32 } from '../../src/core/math';
import { defaultRoster } from '../../src/data/roster';
import { Sim } from '../../src/game/Sim';
import { AIController } from '../../src/ai/AIController';

const outDir = process.argv[2];
if (!outDir) { console.error('用法：AZR_ROUND_MATH=1 node tools/ue/run-ts.mjs tools/ue/export-enemies.ts <輸出資料夾>'); process.exit(1); }
if (!process.env.AZR_ROUND_MATH) { console.error('要設 AZR_ROUND_MATH=1，不然最後一位的差異會越滾越大'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'islands.bin'), islandsBin as unknown as Uint8Array);
applyTuning(defaultSettings(), defaultTuning as any);

/** god：玩家不會死，才跑得到第三波；fight：玩家會開火；orders：輪流下僚機命令；wings：帶不帶僚機；x、z：玩家從哪裡進場（有的貼著島，逼 AI 避地） */
const CASES = [
  { name: '一般難度，不死，打到底', seed: 11, difficulty: 'normal', wings: true, god: true, fight: true, orders: false, sec: 420, every: 70, at: [-9000, 2500, 1500] },
  { name: '輪流下僚機命令，僚機可用特殊兵裝', seed: 12, difficulty: 'hard', wings: true, god: true, fight: true, orders: true, sec: 300, every: 50, at: [-12000, 1200, 0] },
  { name: '王牌難度，不還手，只有自己', seed: 13, difficulty: 'ace', wings: false, god: false, fight: false, orders: false, sec: 150, every: 0, at: [-6000, 3000, 0] },
  { name: '簡單難度，低空，只有自己', seed: 14, difficulty: 'easy', wings: false, god: false, fight: true, orders: false, sec: 240, every: 60, at: [-7000, 500, 3000] },
  { name: '一般難度，只有自己，沒有不死', seed: 15, difficulty: 'normal', wings: false, god: false, fight: true, orders: false, sec: 240, every: 90, at: [-9000, 2500, -2000] },
  // 其他兵裝：玩家的兩格特殊兵裝換掉，一開始就選第一格；ammo：彈數改多一點，才打得夠多次
  { name: '核彈、廣域爆炸彈', seed: 16, difficulty: 'normal', wings: true, god: true, fight: true, orders: false, sec: 240, every: 60, at: [-9000, 2500, 0], sp: ['NUKE', 'MPBM'], ammo: 20 },
  { name: '電磁砲、雷射', seed: 17, difficulty: 'normal', wings: true, god: true, fight: true, orders: false, sec: 240, every: 60, at: [-9000, 2500, 0], sp: ['EML', 'TLS'], ammo: 60 },
  { name: '半主動、長程飛彈', seed: 18, difficulty: 'normal', wings: true, god: true, fight: true, orders: false, sec: 180, every: 60, at: [-9000, 2500, 0], sp: ['SAAM', 'HVAA'], ammo: 20 },
  { name: '核彈，敵人也受電磁干擾，不帶僚機，會死', seed: 19, difficulty: 'hard', wings: false, god: false, fight: true, orders: false, sec: 200, every: 40, at: [-9000, 1200, 2000], sp: ['NUKE', 'SAAM'], ammo: 20 },
  { name: '自動飛行：玩家也由 AI 開', seed: 20, difficulty: 'normal', wings: true, god: true, fight: true, orders: false, sec: 300, every: 300, at: [-9000, 2500, 0], auto: true },
  { name: '自動飛行：雷射、電磁砲', seed: 21, difficulty: 'hard', wings: false, god: true, fight: true, orders: false, sec: 240, every: 100, at: [-9000, 2500, 0], sp: ['TLS', 'EML'], ammo: 60, auto: true },
] as { name: string; seed: number; difficulty: string; wings: boolean; god: boolean; fight: boolean; orders: boolean; sec: number; every: number; at: number[]; sp?: string[]; ammo?: number; auto?: boolean }[];
const fd = fs.openSync(path.join(outDir, 'enemies_golden.jsonl'), 'w');
const w = (o: any) => fs.writeSync(fd, JSON.stringify(o) + '\n');
const name = (a: any) => (a ? a.callsign : '');
const aim = new THREE.Vector3();
for (const c of CASES) {
  const r = defaultRoster() as any;
  Object.assign(r.settings, { story: false, groundDefenses: false, mission: 'D01', difficulty: c.difficulty, waveInterval: c.every });
  r.allies[0].aircraft = 'F-14'; if (!c.wings) r.allies.length = 1; if (c.sp) [r.allies[0].sp1, r.allies[0].sp2] = c.sp;
  Math.random = mulberry32(c.seed);
  const sim = new Sim(r) as any;
  sim.ground = []; sim.godMode = c.god;
  Math.random = mulberry32(c.seed + 1000);
  const pl = sim.player; pl.state.pos.set(c.at[0], c.at[1], c.at[2]); sim.formUpWingmen();
  if (c.sp) { for (const q of pl.weapons.slots) q.ammo = q.maxAmmo = c.ammo; pl.weapons.cycle(); sim.retargetForWeapon(pl); }
  if (c.auto) pl.ai = new AIController(pl, sim, 0, true);
  w({ case: c });
  const seen = new Set<string>(), count: Record<string, number> = {}; let ev: string[] = [], over = 0;
  const N = c.sec * 60; let i = 0;
  for (; i < N && over < 120; i++) {
    const s = i / 60, t = pl.target; let hd: number[] = [];
    if (!c.auto && t && s % 20 < 15) {      // 機頭往目標轉，每步最多 0.5°；其餘時間直飛
      const f = pl.state.fwd; aim.copy(t.pos).sub(pl.pos).normalize(); const a = Math.acos(Math.min(1, f.dot(aim)));
      const m = f.clone().lerp(aim, Math.min(1, 0.5 * Math.PI / 180 / Math.max(a, 1e-6))).normalize();
      hd = [Math.atan2(m.x, -m.z) * 180 / Math.PI, Math.asin(Math.max(pl.pos.y < 600 ? 0.1 : -1, m.y)) * 180 / Math.PI]; pl.state.setHeading(hd[0], hd[1]);
    }
    if (!c.auto) {
    pl.input.pitch = 0; pl.input.roll = 0; pl.input.throttle = 0.7;
    pl.cmdFire = c.fight && (pl.weapons.hasLock() || !!c.sp && !!t) && i % 90 === 0; pl.cmdGun = c.fight && s % 6 > 3; pl.cmdFlare = pl.incoming.length > 0 && i % 45 === 0;
    if (c.fight && i % 1500 === 1499) { pl.weapons.cycle(); sim.retargetForWeapon(pl); }
    if (i % 700 === 699) sim.cycleTarget(pl);
    }
    if (c.orders && i % 1200 === 600) sim.commandWingmen(['attack', 'cover', 'formation', 'free'][Math.floor(i / 1200) % 4]);
    if (c.orders && i === 3000) sim.toggleWingSpecial();
    sim.step(1 / 60);
    for (const e of sim.events) { count[e.type] = (count[e.type] || 0) + 1; if (e.type !== 'music' && e.type !== 'gun') ev.push([e.type, name(e.target ?? e.victim ?? e.ac ?? e.aircraft), e.reason ?? e.result ?? e.cause ?? '', (e.amount ?? e.size ?? 0).toFixed(6)].join('/')); }
    sim.events.length = 0;
    for (const a of sim.aircraft) if (a.ai && a.active) { seen.add('狀態 ' + a.ai.state); if (a.ai.note) seen.add(a.ai.note); }
    if (sim.result) over++;
    w({
      hd, n: i % 6 ? undefined : [sim.wave, sim.score, sim.missiles.length, sim.bullets.length, sim.flares.length], ev: ev.length ? ev : undefined,
      a: i % 6 ? undefined : sim.aircraft.map((a: any) => [a.pos.x, a.pos.y, a.pos.z, a.state.speed, a.hp, a.cloakT, a.input.pitch, a.input.roll, a.input.throttle, name(a.target), a.ai ? a.ai.state : '', a.ai ? a.ai.note : '', a.weapons.selected]),
    });
    ev = [];
  }
  console.log(`${c.name}：${i} 步，結果 ${sim.result ?? '還沒分勝負'}（${sim.resultReason}），第 ${sim.wave} 波，擊落敵機 ${sim.enemies.filter((e: any) => !e.alive).length}／${sim.enemies.length}，分數 ${sim.score}`);
  console.log('  事件 ' + Object.entries(count).map(([k, v]) => k + ' ' + v).join('、'));
  console.log('  AI 走到的分支 ' + [...seen].sort().join('、'));
}
fs.closeSync(fd);
