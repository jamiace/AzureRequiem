// 46.59：第三關地標與城市建築的破壞驗證（無畫面模擬；導演：「所以那些地標建築也可以打爆了?」）
//   1. 地標（會議中心、台北 101、情人橋、福容飯店、龍騰文化、淡江大橋每段、關渡大橋每段）：普通飛彈（MSL，和 WeaponSystem 一樣：逐步掃 sweepSolid、
//      撞到的地方 size 0.8 爆炸）從不同方向、高度打：第 N 發（設定的發數）才倒、前一發不倒；倒塌時發出 bldCollapse，畫面端（GameView.handleEvent）
//      呼叫爆炸、塵土、黑煙、碎片（CollapseFx）；倒完後碰撞降到瓦礫堆（橋段整段拿掉），飛彈直接穿過原本實心的地方。
//   2. 城市建築：每一棟都拿到槽（DES_MAX 夠用）；各區（0.5 m 區、1.1 m 市區、外圈、基隆／新竹細部區、郊區）抽樣：發數和 46.57 的規則一樣（體積 1／2／3 發）。
//   3. 核爆（sim.nuke → 衝擊波 nukeRing）：2,000 m 內全倒、往外照 360 ×（1 − 距離 ÷ 10,000）遞減、8 km 外不受損；地標、城市建築都照這個規則；不放倒塌特效。
//   用法：和 t101-test 一樣用 esbuild 打包（--loader:.ktx2=file 等）後 node 執行。
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { PORT_TOP, VIADUCT_TOP, VIADUCT_NEAR, regionTier, buildingTop } from '../src/render/Buildings';
import { Port03 } from '../src/render/Port03';
import { Viaducts } from '../src/render/Viaducts';
import { GameView } from '../src/render/GameView';
import { CollapseFx } from '../src/render/CollapseFx';
import { DESTRUCT, DES_MAX, DES_LMK, DES_RUBBLE, HIT_DMG, NUKE_BLD } from '../src/world/destruct';
import { d03Struct } from '../src/world/d03Geo';
import { groundHeight } from '../src/world/terrain';

let fails = 0;
const ok = (c: boolean, msg: string) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; return c; };
const D = DESTRUCT as any;
// 城市建築分槽：記下每一次 alloc（可破壞的建築），看有沒有拿不到槽的
let allocN = 0, allocFail = 0; const failB = new Set<number>();
{ const a0 = DESTRUCT.alloc.bind(DESTRUCT); (DESTRUCT as any).alloc = (hp: number, b = -1, x = 0, y = 0, z = 0) => { const s = a0(hp, b, x, y, z); if (b >= 0) { allocN++; if (s < 0) { allocFail++; failB.add(b); } } return s; }; }
const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
const sim = new Sim(r);
const port = new Port03(() => {}); PORT_TOP.fn = (x, z, y) => port.obstacleTop(x, z, y);
const via = new Viaducts(() => {}); VIADUCT_TOP.fn = (x, z, y) => via.top(x, z, 0, y); VIADUCT_NEAR.fn = (x, z, m) => via.top(x, z, m);
buildingTop(0, 0);      // 建築索引（分槽）

// ---- 畫面端：GameView.handleEvent 的 bldCollapse（用替身記錄呼叫；CollapseFx 用真的）
const fxLog: Record<string, number> = { explosion: 0, smoke: 0, dust: 0 };
const fxBase: any = { softSmoke: false, explosion: () => fxLog.explosion++, smoke: { emit: () => fxLog.smoke++ } };
const fxStub: any = new Proxy(fxBase, { get: (t, k: string) => k in t ? t[k] : { emit: () => fxLog.dust++ }, set: (t, k: string, v) => { t[k] = v; return true; } });      // 其他粒子（裙狀塵土、火）：算在 dust
const cfx = new CollapseFx(new THREE.Scene(), fxStub);
const gv: any = { stingray: { handleEvent() {} }, fx: fxStub, collapses: [], collapseFx: cfx };
function viewCollapse(ev: any) {
  const e0 = { ...fxLog }; gv.collapses.length = 0; cfx.clear();
  GameView.prototype.handleEvent.call(gv, ev);
  for (let i = 0; i < 20; i++) cfx.update(0.1);      // 倒塌 2 秒：碎片、外牆粉塵
  const chunks = (cfx as any).chunks.length + (cfx as any).mesh.count;
  return { expl: fxLog.explosion - e0.explosion, smoke: fxLog.smoke - e0.smoke, dust: fxLog.dust - e0.dust, smokeTail: gv.collapses.length, chunks };
}

// ---- 普通飛彈（WeaponSystem 的撞地／撞建築邏輯）：從 a 往 b 方向飛，一步 18 m；回傳爆點（沒撞到回傳 null）
const _sw = new THREE.Vector3();
function fly(a: THREE.Vector3, b: THREE.Vector3, maxL = 1600): THREE.Vector3 | null {
  const dir = b.clone().sub(a).normalize(), pos = a.clone(), prev = a.clone();
  for (let L = 0; L < maxL; L += 18) {
    prev.copy(pos); pos.addScaledVector(dir, 18);
    let topH = sim.solidTop(pos.x, pos.y, pos.z);
    if (pos.y > topH + 1 && sim.sweepSolid(prev, pos, _sw) >= 0) { pos.copy(_sw); topH = Math.max(pos.y - 1, sim.solidTop(pos.x, pos.y, pos.z)); }
    if (pos.y <= topH + 1) { pos.y = prev.y >= topH - 1 ? topH + 1 : Math.max(pos.y, groundHeight(pos.x, pos.z) + 1); return pos; }
  }
  return null;
}
function fire(a: THREE.Vector3, b: THREE.Vector3) {
  const p = fly(a, b); if (!p) return null;
  const n0 = (sim as any).events.length;
  sim.emit({ type: 'explosion', pos: p.clone(), size: 0.8, missile: true } as any);
  return { p, ev: ((sim as any).events as any[]).slice(n0) };
}
const AZ = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => k * Math.PI / 4), EL = [0, 0.5, 1.0, 1.45];      // 方位 8 個、俯角 0°、29°、57°、83°
const dirOf = (az: number, el: number) => new THREE.Vector3(Math.cos(az) * Math.cos(el), -Math.sin(el), Math.sin(az) * Math.cos(el));

// ---- 城市建築的中心、面積、區域
const S = d03Struct(), BS = DESTRUCT.bSlot!, NB = BS.length;
let noSlot = 0; for (let i = 0; i < NB; i++) if (BS[i] < 0) noSlot++;
ok(allocFail === 0, `城市建築 ${NB} 棟，可破壞（有分槽）${allocN} 棟，拿不到槽 ${allocFail} 棟（DES_MAX ${DES_MAX}，城市建築用到 ${DESTRUCT.n}，地標段 ${D.lmN}/${DES_LMK}）；其餘 ${noSlot - allocFail} 棟是隧道口、跑道、水面、精細地標外形等原本就不放的`);
const KL = [64800, 2048, 64800 + 2048 * 7, 2048 + 2048 * 9], HC = [-91136, 76800, -91136 + 2048 * 9, 76800 + 2048 * 9];
const inb = (b: number[], x: number, z: number) => x > b[0] && x < b[2] && z > b[1] && z < b[3];
const CX = new Float32Array(NB), CZ = new Float32Array(NB), AREA = new Float32Array(NB);
const cats: Record<string, number[]> = {};
for (let i = 0; i < NB; i++) {
  const o = S.bStart[i] * 2, c = S.bCount[i], P = S.bPts; let x = 0, z = 0, a = 0;
  for (let k = 0, j = c - 1; k < c; j = k++) { x += P[o + k * 2]; z += P[o + k * 2 + 1]; a += P[o + j * 2] * P[o + k * 2 + 1] - P[o + k * 2] * P[o + j * 2 + 1]; }
  CX[i] = x / c; CZ[i] = z / c; AREA[i] = Math.abs(a) / 2;
  const t = regionTier(CX[i], CZ[i]);
  const k = t === 0 ? '0.5 m 區' : inb(KL, CX[i], CZ[i]) ? '基隆細部區' : inb(HC, CX[i], CZ[i]) ? '新竹細部區' : t === 1 ? '1.1 m 市區' : (Math.abs(CX[i]) > 64800 || Math.abs(CZ[i]) > 64800) ? '外圈' : '郊區山區';
  (cats[k] ||= []).push(i);
}
// ---- 1. 地標
const SPEC: [RegExp, number, string][] = [
  [/^center$/, 10, '45.44 導演：會議中心 10 發（Sim.registerCenter、destruct.ts 表頭）'],
  [/^t101$/, 10, '46.58 導演：101 10 發普通飛彈（Port03.ts）'],
  [/^t101pod$/, 5, '46.79 導演：101 的裙樓自己的耐久（Port03.T101_POD_HP【提案】5 發）'],
  [/^lovers$/, 1, '45.44 導演指定：情人橋 1 發（Port03.loversBridge、destruct.ts 表頭）'],
  [/^hotel$/, 5, '45.44 導演指定：福容大飯店 5 發（Viaducts.registerDestructibles、destruct.ts 表頭）'],
  [/^lungteng$/, 5, '45.44 導演指定：龍騰文化 5 發（同上）'],
  [/^danjiang:/, 2, '45.44 導演指定：淡江大橋每段 2 發（同上）'],
  [/^guandu:/, 2, '45.44 導演指定：關渡大橋每段 2 發（同上）'],
];
const NAMES: Record<string, string> = { center: '國際會議中心', t101: '台北 101', t101pod: '台北 101 裙樓', lovers: '情人橋', hotel: '福容大飯店', lungteng: '龍騰文化' };
const nameOf = (n: string) => NAMES[n] || (n.startsWith('danjiang') ? '淡江大橋 段 ' + n.split(':')[1] : n.startsWith('guandu') ? '關渡大橋 段 ' + n.split(':')[1] : n);
const regions = DESTRUCT.regions.slice();
console.log('登記：' + regions.map((q) => q.name + '#' + q.slot).join(' '));
ok(regions.length === 31, `登記的地標／橋段 ${regions.length} 個（會議中心、101、101 裙樓、情人橋、福容、龍騰、淡江 17 段、關渡 8 段 = 31）`);
const table: string[] = [];
const insideQ = (q: any, x: number, z: number) => x >= q.bb[0] && x <= q.bb[2] && z >= q.bb[1] && z <= q.bb[3] && (!q.inside || q.inside(x, z));
for (const q of regions) {
  const sp = SPEC.find((s) => s[0].test(q.name)), want = sp ? sp[1] : -1, why: string[] = [];
  const hp0 = DESTRUCT.hp0[q.slot];
  if (q.slot < 0) why.push('沒有槽');
  if (hp0 !== want) why.push(`耐久 ${hp0}（應為 ${want}）`);
  DESTRUCT.reset();
  // 這一區裡實心的點（和這一區的平面範圍重疊），依高度分層
  const nearCity: any[] = []; for (let i = 0; i < NB; i++) if (BS[i] >= 0 && CX[i] > q.bb[0] - 300 && CX[i] < q.bb[2] + 300 && CZ[i] > q.bb[1] - 300 && CZ[i] < q.bb[3] + 300) nearCity.push(DESTRUCT.cityFoot!(i));      // 旁邊的城市建築（可破壞的；精細地標取代掉的 OSM 外形沒有槽、不算）
  const W = q.bb[2] - q.bb[0], H = q.bb[3] - q.bb[1], st = Math.max(3, Math.min(W, H) / 10), pts: THREE.Vector3[] = [];
  for (let x = q.bb[0] + st / 2; x < q.bb[2]; x += st) for (let z = q.bb[1] + st / 2; z < q.bb[3]; z += st) {
    if (!insideQ(q, x, z)) continue;
    const top = sim.solidTop(x, 1e4, z);
    // 只算這個地標自己的碰撞：地形（山坡、堤岸）本身就比這一點高、或落在旁邊城市建築外形裡的點不算
    for (let k = 1; k <= 8; k++) { const y = q.floor + (Math.min(top, q.top) - q.floor) * k / 8.5; if (y > q.floor + 1 && sim.solidTop(x, y, z) >= y && groundHeight(x, z) < y - 1 && !nearCity.some((f) => f.inside!(x, z))) pts.push(new THREE.Vector3(x, y, z)); }
  }
  if (!pts.length) why.push('找不到實心的點');
  pts.sort((a, b) => a.y - b.y);
  // 試射：TRIALS 輪（每輪從完好開始），每一發換方向、高度；只算有算到這一區的那幾發（delta = 1），delta 不是 0／1 就是錯
  const TRIALS = want <= 2 ? 3 : 2;
  let combos = 0; const dirsUsed = new Set<string>(), hUsed = new Set<number>(); let collOK = true, collMsg = '', fxMsg = '', earlyOrLate = '';
  for (let tr = 0; tr < TRIALS && pts.length && q.slot >= 0; tr++) {
    DESTRUCT.reset();
    let hits = 0, tries = 0, collapsedAt = -1;
    while (collapsedAt < 0 && tries < 400) {
      const t = pts[Math.floor(((tries * 0.618 + tr * 0.37) % 1) * pts.length)];
      const az = AZ[(tries * 3 + tr) % 8], el = EL[(tries + tr * 2) % 4]; tries++;
      const d = dirOf(az, el), a = t.clone().addScaledVector(d, -700), b = t.clone().addScaledVector(d, 30);
      const before = DESTRUCT.hp[q.slot];
      const f = fire(a, b); if (!f) continue;
      const delta = before - DESTRUCT.hp[q.slot];
      if (Math.abs(delta) < 1e-6) { DESTRUCT.update(0.2); continue; }
      if (Math.abs(delta - 1) > 1e-6) { why.push(`一發扣了 ${delta.toFixed(3)} 發`); break; }
      hits++; combos++; dirsUsed.add(az.toFixed(2) + '/' + el); hUsed.add(Math.round((f.p.y - q.floor) / Math.max(5, (q.top - q.floor) / 4)));
      const col = f.ev.filter((e: any) => e.type === 'bldCollapse' && e.slot === q.slot);
      if (DESTRUCT.t0[q.slot] >= 0) {
        collapsedAt = hits;
        if (col.length !== 1) why.push(`倒塌時 bldCollapse ${col.length} 個`);
        if (tr === 0) {
          const v = viewCollapse(col[0]); fxMsg = `爆炸 ${v.expl}、煙塵 ${v.smoke} 團、其他粉塵 ${v.dust}、黑煙尾 ${v.smokeTail}、碎片 ${v.chunks} 塊`;
          if (!(v.expl >= 1 && v.smoke >= 18 && v.smokeTail === 1 && v.chunks > 0)) why.push('倒塌特效沒有全部觸發（' + fxMsg + '）');
          const ft = DESTRUCT.foot(q.slot); if (!ft || ft.h < 4) why.push('倒塌外形（foot）不對');
        }
      } else {
        if (col.length) why.push(`第 ${hits} 發就發出 bldCollapse`);
        if (Math.abs(DESTRUCT.hp[q.slot] - (hp0 - hits)) > 1e-4) why.push(`第 ${hits} 發後剩 ${DESTRUCT.hp[q.slot]}`);
      }
      DESTRUCT.update(0.2);
    }
    if (collapsedAt !== want) { earlyOrLate = collapsedAt < 0 ? `打了 ${hits} 發（${tries} 次嘗試）還沒倒` : `第 ${collapsedAt} 發就倒（應為 ${want}）`; why.push(earlyOrLate); }
    // 碰撞（第一輪）：倒完後，原本實心、而且比瓦礫堆高 4 m 以上的點，還有多少是實心的；飛彈穿過
    if (tr === 0 && collapsedAt > 0) {
      DESTRUCT.update(Math.max(3, (DESTRUCT.fallOf.get(q.slot) ?? 0) + 0.5));      // 46.68：101 自己的倒塌時間（約 20 秒，t101Fall.ts）；其他照 DES_FALL
      // 橋段（dropCollision）：整段碰撞拿掉，全部的點都要穿得過；建築類：瓦礫堆（一成二高）以上 4 m
      const rub = q.dropCollision ? -1e9 : q.floor + (q.top - q.floor) * DES_RUBBLE + 4, hi = pts.filter((p) => p.y > rub);
      const still = hi.filter((p) => sim.solidTop(p.x, p.y, p.z) >= p.y);
      if (process.env.DIAG) for (const p of still.slice(0, 6)) { const vv: any = via; const lm = vv.lmk.filter((l: any) => p.x > l.bb[0] && p.x < l.bb[2] && p.z > l.bb[1] && p.z < l.bb[3]).map((l: any) => 'lmk ds' + l.ds + ' y' + l.y.toFixed(0)); const cs = vv.cols.filter((c: any) => p.x >= c.bb[0] && p.x < c.bb[2] && p.z >= c.bb[1] && p.z < c.bb[3]).map((c: any) => 'col ' + c.at(p.x, p.z, p.y).toFixed(1)); console.log(`  DIAG ${q.name} (${p.x.toFixed(0)}, ${p.y.toFixed(1)}, ${p.z.toFixed(0)}) solid ${sim.solidTop(p.x, p.y, p.z).toFixed(1)} 地形 ${groundHeight(p.x, p.z).toFixed(1)} 建築 ${buildingTop(p.x, p.z, p.y).toFixed(1)} 港 ${PORT_TOP.fn!(p.x, p.z, p.y).toFixed(1)} 橋 ${VIADUCT_TOP.fn!(p.x, p.z, p.y).toFixed(1)} 中心 ${sim.centerTop(p.x, p.z).toFixed(1)} ${lm.join(',')} ${cs.join(',')}`); }
      const pick = hi[Math.floor(hi.length * 0.7)];
      let through = true;
      if (pick) { for (const az of [0, Math.PI / 2]) { const d = dirOf(az, 0), a = pick.clone().addScaledVector(d, -6), b = pick.clone().addScaledVector(d, 6); if ((sim.sweepSolid(a, b, _sw) >= 0 && insideQ(q, _sw.x, _sw.z) && groundHeight(_sw.x, _sw.z) < _sw.y - 1) || sim.solidTop(pick.x, pick.y, pick.z) >= pick.y) through = false; } }      // 撞到的是隔壁橋段、地形就不算
      collMsg = `倒前實心點 ${hi.length} 個（瓦礫堆以上）→ 倒後仍實心 ${still.length} 個（${(still.length / Math.max(1, hi.length) * 100).toFixed(1)}%）` + (pick ? `，${(pick.y - q.floor).toFixed(0)} m 高的點飛彈${through ? '穿過' : '仍會撞'}` : '');
      collOK = hi.length > 0 && still.length / hi.length <= 0.03 && through;
      if (!collOK) why.push('倒塌後碰撞沒有降下來（' + collMsg + '）');
      if (q.dropCollision && !DESTRUCT.droppedAt(q.cx, q.cz)) why.push('橋段倒了 droppedAt 仍是 false');
    }
  }
  DESTRUCT.reset();
  if (DESTRUCT.hp[q.slot] !== hp0 || DESTRUCT.K(q.slot) !== 0) why.push('reset 沒有恢復');
  if (want > 1 && dirsUsed.size < 2) why.push('只從一個方向打到');
  const pass = why.length === 0;
  ok(pass, `${nameOf(q.name)}（槽 ${q.slot}）：耐久 ${hp0} 發／設定 ${want}；${TRIALS} 輪都在第 ${want} 發倒；方向 ${dirsUsed.size} 種、高度層 ${hUsed.size} 種；${collMsg}${fxMsg ? '；特效：' + fxMsg : ''}` + (pass ? '' : ' → ' + why.join('；')));
  table.push(['', nameOf(q.name), String(want), sp ? sp[2] : '?', String(q.slot), String(hp0), pass ? 'PASS' : 'FAIL', pass ? '' : why.join('；'), ''].join(' | ').trim());
}

// ---- 2. 城市建築
// 46.57 的規則（Buildings.pdAlloc）：體積 = 面積 × 高；< 15,000 m³ 1 發、< 80,000 m³ 2 發、其餘 3 發
const hits57 = (i: number) => { const v = AREA[i] * S.bH[i]; return v < 15000 ? 1 : v < 80000 ? 2 : 3; };
for (const k of Object.keys(cats)) {
  const l = cats[k], withSlot = l.filter((i) => BS[i] >= 0);
  let bad = 0; for (const i of withSlot) if (DESTRUCT.hp0[BS[i]] !== HIT_DMG * hits57(i)) bad++;
  const nf = l.filter((i) => failB.has(i)).length;
  ok(bad === 0 && nf === 0 && withSlot.length > 0, `${k}：${l.length} 棟，有槽 ${withSlot.length}，槽用完拿不到 ${nf}，耐久和 46.57 規則不同 ${bad} 棟`);
}
// 抽樣實打：每區 6 棟（依索引平均取，1／2／3 發都有），垂直俯衝打屋頂 → 第 N 發倒、碰撞降到瓦礫堆
const cityRows: string[] = [];
for (const k of Object.keys(cats)) {
  const l = cats[k].filter((i) => BS[i] >= 0 && S.bH[i] > 6); if (!l.length) continue;
  const picks: number[] = [];
  for (const h of [1, 2, 3]) { const lh = l.filter((i) => hits57(i) === h); for (let m = 0; m < 2 && lh.length; m++) picks.push(lh[Math.floor(lh.length * (m + 0.37) / 2)]); }
  let pass = 0, tot = 0; const why: string[] = [];
  for (const i of picks) {
    DESTRUCT.reset();
    const s = BS[i], want = hits57(i), ft = DESTRUCT.cityFoot!(i);
    let px = CX[i], pz = CZ[i];
    if (!ft.inside!(px, pz)) { let f = false; for (let a = 0; a < 40 && !f; a++) { const x = ft.bb[0] + (ft.bb[2] - ft.bb[0]) * ((a * 0.618) % 1), z = ft.bb[1] + (ft.bb[3] - ft.bb[1]) * ((a * 0.382 + 0.5) % 1); if (ft.inside!(x, z)) { px = x; pz = z; f = true; } } }
    const top = S.bBase[i] + S.bH[i]; let hits = 0, at = -1, err = '';
    for (let n = 0; n < want + 2 && at < 0; n++) {
      const f = fire(new THREE.Vector3(px + n * 0.7, top + 600, pz), new THREE.Vector3(px + n * 0.7, top - 5, pz));
      if (!f || !ft.inside!(f.p.x, f.p.z)) { err = '俯衝沒打在這棟屋頂'; break; }
      hits++;
      if (DESTRUCT.t0[s] >= 0) { at = hits; if (!f.ev.some((e: any) => e.type === 'bldCollapse' && e.slot === s)) err = '沒有 bldCollapse'; }
      DESTRUCT.update(0.2);
    }
    tot++;
    let collOK = false;
    if (at > 0) { DESTRUCT.update(3); const t2 = buildingTop(px, pz); collOK = t2 <= S.bBase[i] + S.bH[i] * DES_RUBBLE + 0.5; }
    const good = !err && at === want && collOK;
    if (good) pass++; else why.push(`#${i}（${want} 發）${err || (at !== want ? '第 ' + at + ' 發倒' : '碰撞沒降')}`);
    cityRows.push(`| ${k} | #${i} | (${CX[i].toFixed(0)}, ${CZ[i].toFixed(0)}) | ${S.bH[i].toFixed(0)} m | ${want} | ${at} | ${good ? 'PASS' : 'FAIL'} |`);
  }
  ok(pass === tot && tot > 0, `${k} 抽樣 ${tot} 棟實打：${pass} 棟在設定發數倒、碰撞降到瓦礫堆` + (why.length ? ' → ' + why.join('；') : ''));
}
DESTRUCT.reset();

// ---- 3. 核爆（sim.nuke → updateNukeWaves → nukeRing）
function nukeAt(x: number, z: number, alt: number, label: string) {
  DESTRUCT.reset();
  const y = groundHeight(x, z) + alt, n0 = (sim as any).events.length;
  sim.nuke(new THREE.Vector3(x, y, z), null, 4572, null);
  for (let t = 0; t < 40; t += 0.05) (sim as any).updateNukeWaves(0.05);
  (sim as any).nukeWaves.length = 0; (sim as any).mushrooms.length = 0;
  const cnt = { full: 0, fullOK: 0, mid: 0, midOK: 0, out: 0, outOK: 0, lmk: [] as string[] };
  const check = (s: number, isL: boolean) => {
    const dh = Math.hypot(DESTRUCT.at[s * 3] - x, DESTRUCT.at[s * 3 + 2] - z), hp0 = DESTRUCT.hp0[s], hp = DESTRUCT.hp[s], down = DESTRUCT.t0[s] >= 0;
    let ok2: boolean, band: 'full' | 'mid' | 'out';
    if (dh < NUKE_BLD.full) { band = 'full'; ok2 = down && DESTRUCT.nuked[s] === 1; }
    else if (dh <= NUKE_BLD.edge) { band = 'mid'; const dmg = (NUKE_BLD.peak * (1 - dh / NUKE_BLD.zero) + 0.01) / (isL ? HIT_DMG : 1); ok2 = (hp0 - dmg <= 1e-4) ? down : (!down && Math.abs(hp - (hp0 - dmg)) < 1e-3 * hp0); }
    else { band = 'out'; ok2 = !down && hp === hp0; }
    cnt[band]++; if (ok2) cnt[(band + 'OK') as 'fullOK']++;
    return { dh, down, ok2, hp, hp0 };
  };
  for (let s = 0; s < DESTRUCT.n; s++) { if (DESTRUCT.slotB[s] < 0) continue; const dx = DESTRUCT.at[s * 3] - x, dz = DESTRUCT.at[s * 3 + 2] - z; if (dx * dx + dz * dz < 9000 * 9000) check(s, false); }
  for (const q of DESTRUCT.regions) { const c = check(q.slot, true); if (c.dh < 9000) cnt.lmk.push(`${nameOf(q.name)} ${(c.dh / 1000).toFixed(2)} km ${c.down ? '倒' : '剩 ' + c.hp.toFixed(2) + '/' + c.hp0}${c.ok2 ? '' : '（錯）'}`); }
  const fxEv = ((sim as any).events as any[]).slice(n0).filter((e) => e.type === 'bldCollapse').length;
  ok(cnt.full === cnt.fullOK && cnt.mid === cnt.midOK && cnt.out === cnt.outOK && cnt.full + cnt.mid > 0 && fxEv === 0,
    `核爆 ${label}（${(alt / 1000).toFixed(1)} km 高）：2 km 內 ${cnt.fullOK}/${cnt.full} 全倒、2～8 km ${cnt.midOK}/${cnt.mid} 照遞減規則、8～9 km ${cnt.outOK}/${cnt.out} 不受損；倒塌特效事件 ${fxEv}（應為 0）` + (cnt.lmk.length ? '；地標：' + cnt.lmk.join('、') : ''));
  return cnt;
}
nukeAt(900, 600, 300, '淡水河口（情人橋、福容、淡江大橋）');
nukeAt(12000, 25500, 1500, '三重（龍騰文化、會議中心）');
nukeAt(9500, 11650, 2500, '關渡大橋');
nukeAt(31130, 32060, 500, '信義（101）');
nukeAt(71000, 11000, 300, '基隆細部區（46.58 以前沒有槽）');
nukeAt(-82000, 86000, 300, '新竹細部區（46.58 以前沒有槽）');
nukeAt(-40000, 80000, 300, '外圈（桃園外海側）');
DESTRUCT.reset();

console.log('\n| 地標 | 設定發數 | 出處 | 槽 | 耐久 | 結果 | 失敗原因 |');
for (const t of table) console.log(t.replace(/^\|?/, '|'));
console.log('\n| 區域 | 建築 | 位置 | 高 | 發數 | 第幾發倒 | 結果 |');
for (const t of cityRows) console.log(t);
console.log(fails ? `FAIL ${fails} 項` : 'ALL PASS');
process.exit(fails ? 1 : 0);
