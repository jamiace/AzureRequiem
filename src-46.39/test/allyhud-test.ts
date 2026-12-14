// 45.86：HUD 我方單位顯示規則（玩家小隊四機永遠顯示，其他我方單位 15000 ft 內才顯示，45.94）
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { allyHudVisible, isSquad, ALLY_HUD_M } from '../src/game/hudRange';
let fails = 0; const ok = (c: boolean, msg: string) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
for (const map of ['D02', 'D03']) {
  const r = defaultRoster(); (r.settings as any).mission = map; if (map === 'D03') (r.settings as any).d03Mission = true; r.settings.story = false;
  const sim = new Sim(r), pl = sim.player;
  const ents = sim.entities.filter((e: any) => e !== pl && e.active !== false);
  const squad = ents.filter((e: any) => isSquad(e));
  ok(squad.length === 3 && squad.every((w) => sim.wingmen.includes(w as any)), `${map}：小隊判定 = 3 架僚機（${squad.map((w: any) => w.callsign).join(', ')}）`);
  // 僚機移到 30 km 外：照樣顯示
  for (const w of squad) w.pos.set(pl.pos.x + 30000, pl.pos.y, pl.pos.z);
  ok(squad.every((w) => allyHudVisible(w as any, pl)), `${map}：僚機在 30 km（約 98,000 ft）外仍顯示`);
  const others = ents.filter((e: any) => e.faction !== 'enemy' && !isSquad(e));
  let near = 0, far = 0, bad = 0;
  for (const o of others) { const d = o.pos.distanceTo(pl.pos), v = allyHudVisible(o as any, pl); if (d <= ALLY_HUD_M) { near++; if (!v) bad++; } else { far++; if (v) bad++; } }
  ok(bad === 0, `${map}：其他我方單位 ${others.length} 個，15000 ft 內 ${near} 個顯示、外面 ${far} 個不顯示，錯 ${bad}`);
  // 拿一個其他我方單位測邊界
  if (others.length) { const o: any = others[0], dir = o.pos.clone().sub(pl.pos).setY(0).normalize();
    o.pos.copy(pl.pos).addScaledVector(dir, 14900 * 0.3048); const a = allyHudVisible(o, pl);
    o.pos.copy(pl.pos).addScaledVector(dir, 15100 * 0.3048); const b = allyHudVisible(o, pl);
    ok(a && !b, `${map}：${o.callsign} 在 14,900 ft 顯示（${a}）、15,100 ft 不顯示（${!b}）`); }
  const en = ents.find((e: any) => e.faction === 'enemy'); if (en) { (en as any).pos.set(pl.pos.x + 60000, pl.pos.y, pl.pos.z); ok(allyHudVisible(en as any, pl), `${map}：敵方不受這條規則影響`); }
}
console.log(fails ? `${fails} 項失敗` : '全部通過'); process.exit(fails ? 1 : 0);
