# 全域亂數的呼叫位置（Math.random → azr3::Random）

網頁版遊戲邏輯所有的 `Math.random()`（以及包著它的 `rand(a, b)`、`randSign()`、Stingray 的 `rnd(a, b)`、Ground 的 `gauss()`），
C++ 一律改成**同一個**全域亂數：`AzrSimMath.h` 的 `mathRandom()`／`rand()`／`randSign()`（內部是 `azr3::Random`，Mulberry32）。
要和網頁版逐步對得上（整場模擬比對），**呼叫的次數與順序必須完全一樣**——下表就是所有呼叫的位置，移植每個函式時逐一對照。

## 規則（移植時一定要遵守）

1. **一個運算式裡有好幾次亂數時，先依序存進區域變數再用。** C++ 函式引數的求值順序沒有規定（MSVC 常常由右到左），
   `Vector3(rand(), rand(), rand())`、`f(Math.random(), Math.random())` 直接照抄會和網頁版順序不同。
   JS 是由左到右：`new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)` →
   `double a = mathRandom() - 0.5; double b = mathRandom() - 0.5; double c = mathRandom() - 0.5; Vector3 v(a, b, c);`。
   `a + b` 這種二元運算的兩邊也一樣沒有規定順序，兩邊都有亂數時要拆開。
2. **短路求值照抄。** `x && Math.random() < p`：x 不成立就不抽；C++ 的 `&&`、`||`、`?:` 也是短路，照原樣寫即可，但不要「先算好再判斷」。
3. **欄位初始值裡的亂數依宣告順序抽。** TS 的欄位初始值在建構子本體之前依宣告順序執行；C++ 的成員初始化也是依宣告順序（不是初始化列表的順序），
   所以 C++ 類別的成員宣告順序要和網頁版一樣：
   - `AIController`：`thinkTimer = rand(0, 0.5)` → `evadeSide = randSign()`（AIController.ts:42、49；AzrAIController.h 已照順序宣告）
   - `StingrayDirector`：`flickT = rnd(8, 15)`（Stingray.ts:404）
4. **Array.sort 是穩定排序** → 用 `std::stable_sort`（比較函式裡沒有亂數，但排序結果決定之後誰先抽亂數）。
5. **區域亂數不動全域亂數**（下表「不動全域亂數」）：SpecialWeapons 每個效果自己的 `mulberry(seed)`（seed 本身是 activate 時抽一次全域亂數）、
   Ground 的島嶼防空陣地放置 `rng(seed)`（LCG，決定性）。這兩種照網頁版的演算法各自實作，不能改用全域亂數。
6. 除錯用（DebugUav）與第三關（D03、D03Mission）的呼叫列在表裡供對照，C++ 不移植。

## 呼叫位置一覽

由 `node tools/ue/list-random-sites.mjs` 產生（網頁版改了就重跑、貼回這裡）。行號是 2026-12-20 的原始碼。

| 位置 | 呼叫 | 備註 | 程式（截前 110 字） |
|---|---|---|---|
| game/D03.ts:111 | rnd()×2 | D03（不移植） | `const a = rnd() * Math.PI * 2, dd = Math.sqrt(rnd()) * s.r, x = s.x + Math.cos(a) * dd, z = s.z + Math.sin(a) ` |
| game/D03.ts:130 | rnd()×1 | D03（不移植） | `g.yaw = rnd() * Math.PI * 2;` |
| game/D03.ts:152 | rnd()×1 | D03（不移植） | `const c = M3_CENTER, rnd = rng(4575), rr = (a: number, b: number) => a + rnd() * (b - a);` |
| game/D03Mission.ts:27 | Math.random×1 | D03（不移植） | `const rnd = (a: number, b: number) => a + Math.random() * (b - a);` |
| game/D03Mission.ts:315 | Math.random×1 rnd()×2 | D03（不移植） | `this.deafSeg = this.deafOn ? rnd(0.05, 0.14 + 0.55 * p) : rnd(0.05, 0.08 + 0.5 * (1 - p)) * (p < 0.3 && Math.r` |
| game/D03Mission.ts:316 | rnd()×1 | D03（不移植） | `this.deafLv = clamp((0.25 + 0.75 * p) * rnd(0.6, 1.1), 0, 1);` |
| game/D03Mission.ts:449 | Math.random×1 | D03（不移植） | `this.ambushSide = Math.random() < 0.5 ? 1 : -1;` |
| game/D03Mission.ts:498 | rnd()×1 | D03（不移植） | `private orbitCenter() { const c = M3_CENTER_V; this.ctl.mode = 'orbit'; this.ctl.anchor.set(c.x, c.y + 800, c.` |
| game/D03Mission.ts:505 | Math.random×1 | D03（不移植） | `const near = [...this.city, ...this.estuary].filter((g) => g.active && g.kind !== 'ship' && Math.hypot(g.pos.x` |
| game/D03Mission.ts:513 | rnd()×1 | D03（不移植） | `this.nextYs = this.t + M3.ysCitySec + rnd(M3.ysCityGap[0], M3.ysCityGap[1]);` |
| game/D03Mission.ts:522 | rnd()×1 | D03（不移植） | `if (d < 1600 \|\| h.hp < this.runHp - h.maxHp * 0.04 \|\| this.runShots >= 2 && d < 3000) { this.orbitCenter()` |
| game/D03Mission.ts:527 | Math.random×1 | D03（不移植） | `if (d < 4500 && d > 900 && Math.random() < 0.004) { this.fireMissile(pl); this.nextShot = this.t + 14; }` |
| game/D03Mission.ts:621 | rnd()×2 | D03（不移植） | `if (this.plasmaNext <= 0) { h.cloakT = rnd(3.5, 6); this.plasmaNext = rnd(10, 18); this.sim.emit({ type: 'cloa` |
| game/D03Mission.ts:630 | Math.random×1 | D03（不移植） | `const n = Math.min(unlocked.length, Math.random() < 0.5 ? 3 : 4);` |
| game/D03Mission.ts:633 | Math.random×1 | D03（不移植） | `const take = (src: M3Ability[]) => { const s = [...src].sort(() => Math.random() - 0.5); for (const a of s) if` |
| game/D03Mission.ts:636 | rnd()×1 | D03（不移植） | `const len = rnd(M3.roundSec[0], M3.roundSec[1]);` |
| game/D03Mission.ts:637 | rnd()×1 | D03（不移植） | `this.round = { list: pick, next: t + rnd(1, 3), end: t + len };` |
| game/D03Mission.ts:644 | rnd()×1 | D03（不移植） | `R.next = t + rnd(3.5, 6);` |
| game/D03Mission.ts:655 | rnd()×3 | D03（不移植） | `case 'radar': this.fx.radar = t + 9; this.fakes = Array.from({ length: 4 }, () => new THREE.Vector3(rnd(-3500,` |
| game/D03Mission.ts:656 | rnd()×2 | D03（不移植） | `case 'gauge': this.fx.gauge = t + 10; this.gaugeOff = { spd: rnd(-260, 260), alt: rnd(-2200, 2200) }; if (firs` |
| game/D03Mission.ts:711 | Math.random×1 rnd()×2 | D03（不移植） | `if ((behind \|\| msl) && this.t > C.breakT) { C.breakT = this.t + rnd(2.5, 4); C.dir = Math.random() < 0.5 ? 1` |
| game/DebugUav.ts:24 | Math.random×2 | 除錯用 | `const c = center!, a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * AREA_R * 0.85;` |
| game/DebugUav.ts:25 | Math.random×1 | 除錯用 | `u.pt.set(c.x + Math.cos(a) * r, c.y + (Math.random() - 0.5) * 160, c.z + Math.sin(a) * r);` |
| game/DebugUav.ts:26 | Math.random×1 | 除錯用 | `u.pickAt = sim.time + 5 + Math.random() * 4;` |
| game/Director.ts:505 | Math.random×1 |  | `const help = Math.random() < this.num(P, 'assistChance', 0.1) && this.assist(member);` |
| game/DroneArsenal.ts:57 | Math.random×3 |  | `const sp = GUN.spread, d = new THREE.Vector3(_d.x + (Math.random() * 2 - 1) * sp, _d.y + (Math.random() * 2 - ` |
| game/Ground.ts:71 | 區域 rnd×1 | 不動全域亂數 | `const n = GROUND.perIslandMin + Math.floor(rnd() * (GROUND.perIslandMax - GROUND.perIslandMin + 1));` |
| game/Ground.ts:74 | 區域 rnd×2 | 不動全域亂數 | `const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * isl.r * 1.3;` |
| game/Ground.ts:88 | 區域 rnd×1 | 不動全域亂數 | `g.yaw = rnd() * Math.PI * 2;` |
| game/Ground.ts:193 | Math.random×2 | 定義 | `const gauss = () => Math.sqrt(-2 * Math.log(Math.random() + 1e-9)) * Math.cos(Math.PI * 2 * Math.random());` |
| game/Ground.ts:194 | gauss()×3 |  | `_aim.x += gauss() * sigma; _aim.y += gauss() * sigma; _aim.z += gauss() * sigma;` |
| game/Ground.ts:196 | Math.random×3 |  | `_sq.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5); _sp.subVectors(_aim, muzzle).normalize` |
| game/Ground.ts:198 | Math.random×1 |  | `_aim.addScaledVector(_sq.normalize(), 12 + Math.random() * 23);` |
| game/Radio.ts:486 | Math.random×1 |  | `if (opt.chance !== undefined && Math.random() > opt.chance) { if (key && opt.rollCool) this.cd[key] = this.tim` |
| game/Radio.ts:489 | Math.random×1 |  | `const id = cand[Math.floor(Math.random() * cand.length)];` |
| game/Radio.ts:655 | Math.random×1 |  | `if (!st && e.owner.faction === 'ally' && e.missile.target && this.isCerb(e.missile.target) && Math.random() < ` |
| game/Radio.ts:707 | Math.random×1 |  | `if (!st && cerb && this.tyrantAlive(sim) && Math.random() < 0.7) this.chatIds('freeEscortDown', ['TYR-HEADFALL` |
| game/Radio.ts:733 | Math.random×1 |  | `this.later(3 + Math.random() * 2, () => {` |
| game/Radio.ts:816 | Math.random×1 |  | `if (!st && pl.target && this.isCerb(pl.target) && pl.target.pos.distanceTo(pl.pos) < 1100 && pl.weapons.hasLoc` |
| game/Radio.ts:937 | Math.random×1 |  | `const x = pool[Math.floor(Math.random() * pool.length)];` |
| game/Radio.ts:940 | Math.random×1 |  | `const rid = Math.random() < sim.story.assistChance && sim.story.assist(member) ? 'TYR-ASSIST' : 'TYR-REPLY${x.` |
| game/Sim.ts:401 | Math.random×1 |  | `_br.copy(s.fwd).multiplyScalar(-B.cpBehind).addScaledVector(s.up, B.cpAbove).addScaledVector(s.right, (Math.ra` |
| game/Sim.ts:486 | Math.random×1 |  | `const duration = 0.10 + Math.random() * 0.34 * strength;` |
| game/Sim.ts:487 | Math.random×1 |  | `const recovery = 0.65 + Math.random() * 0.55 + (1 - strength) * 2.2;` |
| game/Sim.ts:491 | Math.random×1 |  | `channel: Math.random() < 0.5 ? 'throttle' : 'brake',` |
| game/Sim.ts:506 | Math.random×1 |  | `gust.end = this.time + 0.18 + Math.random() * 0.58;` |
| game/Sim.ts:507 | Math.random×3 |  | `gust.target.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);` |
| game/Sim.ts:1175 | Math.random×1 |  | `if (dft > C.stealthNearFt && Math.random() < C.stealthChanceMin + (C.stealthChanceMax - C.stealthChanceMin) * ` |
| game/SpecialWeapons.ts:74 | 區域 rnd×2 | 不動全域亂數 | `const z = rnd() * 2 - 1, t = rnd() * Math.PI * 2, r = Math.sqrt(1 - z * z);` |
| game/SpecialWeapons.ts:218 | Math.random×1 |  | `const seed = (Math.random() * 2 ** 31) \| 0, rnd = mulberry(seed);` |
| game/SpecialWeapons.ts:476 | 區域 rnd×4 | 不動全域亂數 | `const subs = Array.from({ length: 4 }, () => ({ off: randUnit(rnd, new THREE.Vector3()).multiplyScalar(60 + 50` |
| game/SpecialWeapons.ts:886 | Math.random×3 |  | `energy += take; hits.push({ t: this.sim.time, p: o.pos.clone().add(_a.set(Math.random() - 0.5, Math.random() -` |
| game/SpecialWeapons.ts:963 | Math.random×1 |  | `if (a.ace && Math.random() > p.aceInfluenceScale && !pulled.has(a)) continue;` |
| game/SpecialWeapons.ts:991 | 區域 rnd×1 | 不動全域亂數 | `next = t + p.lightningIntervalSec[0] + rnd() * (p.lightningIntervalSec[1] - p.lightningIntervalSec[0]);` |
| game/SpecialWeapons.ts:994 | 區域 rnd×1 | 不動全域亂數 | `const tgt = inside.length ? inside[Math.floor(rnd() * inside.length)] : null;` |
| game/SpecialWeapons.ts:995 | 區域 rnd×6 | 不動全域亂數 | `const hitP = tgt ? tgt.pos.clone().add(_a.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(120)) : ce` |
| game/SpecialWeapons.ts:998 | 區域 rnd×3 | 不動全域亂數 | `const top = hitP.clone().add(_a.set((rnd() - 0.5) * 400, 900 + rnd() * 500, (rnd() - 0.5) * 400));` |
| game/SpecialWeapons.ts:1000 | 區域 rnd×3 | 不動全域亂數 | `for (let i = 0; i <= n; i++) { const q = top.clone().lerp(hitP, i / n); if (i > 0 && i < n) q.add(_a.set(rnd()` |
| game/SpecialWeapons.ts:1222 | 區域 rnd×1 | 不動全域亂數 | `const burst = (p.burstDistanceFt[0] + rnd() * (p.burstDistanceFt[1] - p.burstDistanceFt[0])) * FT;` |
| game/SpecialWeapons.ts:1241 | 區域 rnd×1 | 不動全域亂數 | `nextWave = t + p.waveIntervalSec[0] + rnd() * (p.waveIntervalSec[1] - p.waveIntervalSec[0]);` |
| game/SpecialWeapons.ts:1243 | 區域 rnd×1 | 不動全域亂數 | `const tgt = foes.length ? foes[Math.floor(rnd() * foes.length)] : null;` |
| game/SpecialWeapons.ts:1244 | 區域 rnd×1 | 不動全域亂數 | `const d0 = (p.baseOffsetFt[0] + rnd() * (p.baseOffsetFt[1] - p.baseOffsetFt[0])) * FT;` |
| game/SpecialWeapons.ts:1252 | 區域 rnd×1 | 不動全域亂數 | `const az = rnd() * Math.PI * 2, off = d0 * p.offsetMultipliers[i];` |
| game/SpecialWeapons.ts:1257 | 區域 rnd×2 | 不動全域亂數 | `const rate = (p.sweepDegPerSec[0] + rnd() * (p.sweepDegPerSec[1] - p.sweepDegPerSec[0])) * DEG * (rnd() < 0.5 ` |
| game/Stingray.ts:111 | Math.random×1 | 定義 | `const rnd = (a: number, b: number) => a + Math.random() * (b - a);` |
| game/Stingray.ts:404 | rnd()×1 |  | `private flickT = rnd(8, 15);` |
| game/Stingray.ts:439 | Math.random×1 |  | `this.say([keys[Math.floor(Math.random() * keys.length)]], { lane: 'c' });` |
| game/Stingray.ts:579 | rnd()×2 |  | `const px = rnd(-B, B), pz = rnd(-B, B);` |
| game/Stingray.ts:1164 | Math.random×2 |  | `if (this.anLostN++ === 0) this.say('anLost1'); else if (Math.random() < 0.6) this.sayOne(Math.random() < 0.5 ?` |
| game/Stingray.ts:1208 | rnd()×2 |  | `private rollProbeAng(slot: string) { this.probeAng[slot] = (slot === 'wing1' ? 1 : slot === 'wing2' ? -1 : 0) ` |
| game/Stingray.ts:1258 | rnd()×1 |  | `for (const k of ['wing1', 'wing2', 'wing3']) this.t0['ws:' + k] = this.sim.time + rnd(12, 22);` |
| game/Stingray.ts:1268 | rnd()×1 |  | `if (n < 10 && t > due && this.atStation(w)) { this.t0['ws:' + k] = t + rnd(15, 25); this.wingShot(w, k === 'wi` |
| game/Stingray.ts:1270 | rnd()×1 |  | `if (n >= 10 && this.playerFired) { this.playerFired = false; const ws = this.wings(); ws.forEach((w, i) => { t` |
| game/Stingray.ts:1277 | Math.random×1 |  | `if (n < 10 && t - this.lastIcptT > 120) { this.lastIcptT = t; this.sayOne(Math.random() < 0.5 ? ['09020'] : ['` |
| game/Stingray.ts:1375 | Math.random×1 |  | `if (Math.random() >= (dog ? 0.5 : 0.8)) continue;` |
| game/Stingray.ts:1389 | Math.random×1 |  | `if (uav && Math.random() < 0.5) { this.ciwsTask.delete(w); this.ciwsRoll.set(w, t + 5); }` |
| game/Stingray.ts:1396 | rnd()×1 |  | `if (!this.baitWanted) { this.baitNext = Math.max(this.baitNext, t + rnd(1, 3)); return; }` |
| game/Stingray.ts:1403 | rnd()×1 |  | `this.baitNext = t + rnd(3, 7);` |
| game/Stingray.ts:1420 | Math.random×1 |  | `if (Math.random() >= 0.8) continue;` |
| game/Stingray.ts:1454 | Math.random×1 |  | `if (this.actPrev >= 4 && act < 4 && act < 5) { if (this.resetN++ === 0) this.say(['09028'], { lane: 'c' }); el` |
| game/Stingray.ts:1461 | rnd()×1 |  | `this.est.set(by, by.icd + rnd(-5, 5));` |
| game/Stingray.ts:1543 | rnd()×1 |  | `ac.ai.accFix = rnd(C.uav.acc[0], C.uav.acc[1]); ac.ai.applyGroup();` |
| game/Stingray.ts:1547 | rnd()×1 |  | `const fanHeading = headingDeg + lateral * 80 + rnd(-3, 3);` |
| game/Stingray.ts:1548 | rnd()×1 |  | `const x = disperse ? from.x + Math.cos(heading) * lateral * 250 : from.x + col * 60 + rnd(-15, 15);` |
| game/Stingray.ts:1549 | rnd()×1 |  | `const z = disperse ? from.z + Math.sin(heading) * lateral * 250 : from.z + row * 90 + rnd(-15, 15);` |
| game/Stingray.ts:1551 | rnd()×1 |  | `sim.place(ac, x, from.y - drop, z, disperse ? fanHeading : headingDeg + rnd(-25, 25));` |
| game/Stingray.ts:1636 | rnd()×2 |  | `const a = rnd(0, 6.28), d = rnd(9000, 22000);` |
| game/Stingray.ts:1640 | rnd()×2 |  | `this.shadows.push({ pos: new THREE.Vector3(cx, P.alt, cz), a: rnd(0, 6.28), cx, cz, r: rnd(1500, 3000), alive:` |
| game/Stingray.ts:1652 | rnd()×1 |  | `this.rippleNext = rnd(S.rippleGap[0], S.rippleGap[1]);` |
| game/Stingray.ts:1653 | rnd()×1 |  | `const d0 = this.resync ? rnd(S.resync[0], S.resync[1]) : 0;` |
| game/Stingray.ts:1654 | rnd()×2 |  | `this.pend.push({ x: this.pos.x + rnd(-S.jitter, S.jitter), z: this.pos.z + rnd(-S.jitter, S.jitter), t: t + d0` |
| game/Stingray.ts:1656 | rnd()×3 |  | `for (const s of live) this.pend.push({ x: s.pos.x + rnd(-S.jitter, S.jitter), z: s.pos.z + rnd(-S.jitter, S.ji` |
| game/Stingray.ts:1685 | rnd()×1 |  | `for (const p of this.parts) if (p.part === 'ciws' && p.alive) p.icd = t + rnd(20, 30);` |
| game/Stingray.ts:1701 | rnd()×1 |  | `J.on = true; J.until = t + S.jamSec; J.next = rnd(S.jamGap[0], S.jamGap[1]); J.count++;` |
| game/Stingray.ts:1749 | Math.random×1 |  | `if (!rolls.has(c)) rolls.set(c, !!M.s2Script \|\| Math.random() < K.engage);` |
| game/Stingray.ts:1766 | rnd()×1 |  | `this.ciwsNext = t + rnd(K.stagger[0], K.stagger[1]);` |
| game/Stingray.ts:1769 | rnd()×3 |  | `_v.copy(m.pos); if (!hit) _v.add(_w.set(rnd(-12, 12), rnd(-12, 12), rnd(-12, 12)));` |
| game/Stingray.ts:1829 | Math.random×1 |  | `if (Math.random() >= K.laserHit) { c.gunCd = 1; continue; }` |
| game/Stingray.ts:1831 | Math.random×1 rnd()×2 |  | `const off = (Math.random() < 0.5 ? rnd(0, 200) : rnd(200, 600)) * 0.3048;` |
| game/Stingray.ts:1832 | rnd()×3 |  | `_u.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)); _w.subVectors(best.pos, c.pos).normalize(); _u.addScaledVector(_w,` |
| game/Stingray.ts:1836 | rnd()×1 |  | `c.laserTarget = best; c.laserT = K.laserSec; c.icd = t + K.cooldown; this.ciwsNext = t + rnd(K.stagger[0], K.s` |
| game/Stingray.ts:1867 | rnd()×1 |  | `if (A.s2GuardNext === undefined) A.s2GuardNext = t + rnd(0, G.guardCheck);` |
| game/Stingray.ts:1871 | Math.random×1 rnd()×4 |  | `if (Math.random() < G.guardChance) { A.s2Guard = true; A.s2GuardUntil = t + G.guardSec; A.s2GuardF = rnd(0.35,` |
| game/Stingray.ts:1899 | Math.random×1 |  | `if (sams.length && tg.length && Math.random() < Math.min(1, C.aam.desire + C.aam.desireStep * lv)) {` |
| game/Stingray.ts:1902 | Math.random×1 |  | `const target = tg[Math.floor(Math.random() * tg.length)];` |
| game/Stingray.ts:1924 | Math.random×1 |  | `if (Math.random() >= Math.min(1, C.aagun.accuracy + C.aagun.accuracyStep * lv)) {` |
| game/Stingray.ts:1927 | rnd()×3 |  | `_u.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)); _w.copy(b.vel).multiplyScalar(1 / sp); _u.addScaledVector(_w, -_u.` |
| game/Stingray.ts:1928 | rnd()×1 |  | `b.vel.addScaledVector(_u.normalize(), sp * rnd(15, 45) / dist).setLength(sp);` |
| game/Stingray.ts:1949 | Math.random×1 |  | `if (!near.length \|\| Math.random() >= Math.min(1, C.aagun.chance + C.aagun.desireStep * lv)) return;` |
| game/Stingray.ts:1950 | Math.random×1 |  | `const pick = near[Math.floor(Math.random() * near.length)];` |
| game/Stingray.ts:1981 | rnd()×1 |  | `this.seq = 'vis'; this.seqT = rnd(8, 11);` |
| game/Stingray.ts:2192 | rnd()×1 |  | `return rnd(r[0], r[1]);` |
| game/Stingray.ts:2202 | Math.random×1 |  | `if (this.emitter.alive && (this.allCiwsDead() \|\| Math.random() < 0.5)) {` |
| game/Stingray.ts:2307 | Math.random×1 |  | `this.beamLead = Math.random() < 0.5;` |
| game/Stingray.ts:2434 | Math.random×1 |  | `else if (!this.beamHitAny && Math.random() < 0.35 && this.once('bmiss')) this.say([0.8, 'beamMiss']);` |
| game/Stingray.ts:2513 | Math.random×1 |  | `this.say([1, ['supInA', 'supInB', 'supInC'][Math.floor(Math.random() * 3)]]);` |
| ai/AIController.ts:42 | rand()×1 |  | `thinkTimer = rand(0, 0.5);` |
| ai/AIController.ts:49 | randSign()×1 |  | `evadeSide = randSign();` |
| ai/AIController.ts:187 | rand()×1 |  | `onOrder() { this.retargetTimer = 0; this.thinkTimer = rand(0.1, 0.4); this.engageTimer = 0; if (this.state ===` |
| ai/AIController.ts:215 | randSign()×1 |  | `if (this.state !== 'evade') { this.evadeSide = randSign(); this.setState('evade'); }` |
| ai/AIController.ts:221 | rand()×1 |  | `this.retargetTimer = this.demo ? 0.26 : this.style.retarget * rand(0.8, 1.3);` |
| ai/AIController.ts:230 | Math.random×1 |  | `this.wantHighG = Math.random() < this.style.highGUse * this.skill.highG && ac.state.speed > corner * 0.8;` |
| ai/AIController.ts:240 | Math.random×1 |  | `ac.pos.y - terrainHeight(ac.pos.x, ac.pos.z) > 900 && Math.random() < 0.5) this.psmTimer = 1.5;` |
| ai/AIController.ts:253 | rand()×1 |  | `this.extendDir.setY(rand(-0.05, 0.25)).normalize();` |
| ai/AIController.ts:254 | rand()×1 |  | `this.extendTime = rand(4.5, 7.5);` |
| ai/AIController.ts:388 | Math.random×1 |  | `if (Math.random() < AI_GROUPS.wingVsStingray.aggression) {` |
| ai/AIController.ts:390 | Math.random×1 |  | `this.s2Part = parts.length ? parts[Math.floor(Math.random() * parts.length)] : null;` |
| ai/AIController.ts:677 | Math.random×2 |  | `this.cloakContact.copy(boss!.pos).add(_lead.set((Math.random() - 0.5) * 300, 0, (Math.random() - 0.5) * 300));` |
| ai/AIController.ts:833 | Math.random×1 |  | `else if (G.phase === 'dive' && !ac.weapons.laser.on && (agl < 1150 \|\| R < 1500 \|\| (ATA > 0.7 && sim.time -` |
| ai/AIController.ts:834 | Math.random×1 |  | `else if (G.phase === 'dive' && ac.weapons.laser.on && agl < 800) { set('egress'); G.side = Math.random() < 0.5` |
| ai/AIController.ts:1233 | rand()×1 |  | `if (this.thinkTimer <= 0) { this.think(); this.thinkTimer = this.skill.reaction * rand(0.8, 1.25); }` |
| ai/AIController.ts:1239 | rand()×4 |  | `if (this.noiseTimer <= 0) { this.noiseTarget.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)); this.noiseTimer = ran` |
| ai/AIController.ts:1499 | Math.random×1 |  | `plan = this.demo ? 'beam' : mk > 0 && Math.random() < 0.3 + 0.7 * mk && this.canOutrun(m, dist) ? 'cold' : 'be` |
| ai/AIController.ts:1566 | Math.random×1 |  | `if (Math.random() < 0.55 + 0.45 * mk) this.evadeSide = into;` |
| ai/AIController.ts:1580 | Math.random×1 |  | `if (this.demo \|\| Math.random() < Math.min(0.98, this.skill.flareSkill + 0.25 * mk)) ac.cmdFlare = true;` |
| ai/AIController.ts:1979 | rand()×1 |  | `this.cruiseCourse = Math.atan2(-pos.z, -pos.x) + rand(-0.26, 0.26);` |
| ai/AIController.ts:1982 | rand()×1 |  | `this.cruiseLeg = rand(58, 96);` |
| ai/AIController.ts:1984 | rand()×1 randSign()×1 |  | `this.cruiseCourse = course + randSign() * rand(0.28, 0.86);` |
| ai/AIController.ts:1985 | rand()×1 |  | `this.cruiseAltitude = rand(2250, 5500);` |
| ai/AIController.ts:1987 | rand()×1 |  | `this.cruiseLeg = rand(70, 112);` |
| ai/AIController.ts:2205 | rand()×2 |  | `this.fireDelay = this.demo ? rand(0.035, 0.085) : rand(a, b) * (1.35 - this.style.aggression * 0.6);` |
| ai/AIController.ts:2215 | Math.random×1 |  | `if (this.style.extendAfterAttack && dist < 2600 && Math.random() < 0.6) this.engageTimer = this.style.patience` |
| combat/WeaponSystem.ts:181 | rand()×2 |  | `const dir = _tmp.set(rand(-1, 1) * GUN.spread, rand(-1, 1) * GUN.spread, -1).normalize().applyQuaternion(o.sta` |
| combat/WeaponSystem.ts:191 | rand()×2 |  | `dir.set(rand(-1, 1) * GUN.spread, rand(-1, 1) * GUN.spread, 0).add(_los).normalize();` |
| combat/WeaponSystem.ts:195 | rand()×2 |  | `if (Math.acos(clamp(_los.dot(o.state.fwd), -1, 1)) < GUN.assistDeg * DEG) dir.set(rand(-1, 1) * GUN.spread, ra` |
| combat/WeaponSystem.ts:315 | rand()×3 |  | `if (!o.isPlayer) { const e = (0.25 + 0.6 / Math.max(0.2, o.aiAccuracy)) * DEG; dir.x += rand(-1, 1) * e; dir.y` |
| combat/WeaponSystem.ts:409 | Math.random×1 |  | `if (Math.random() < chance) {` |
| combat/WeaponSystem.ts:410 | Math.random×1 |  | `m.decoy = spawned[Math.floor(Math.random() * spawned.length)];` |
| combat/WeaponSystem.ts:459 | Math.random×1 |  | `if (Math.random() >= hitP) {` |
| combat/WeaponSystem.ts:460 | Math.random×3 |  | `const side = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);` |
| combat/WeaponSystem.ts:462 | Math.random×1 |  | `this.feint = { side: side.normalize(), miss: target.radius + 9 + Math.random() * 8 };` |
| combat/WeaponSystem.ts:510 | Math.random×1 |  | `if (this.dudR === 0) this.dudR = 140 + Math.random() * 220;` |
| combat/WeaponSystem.ts:512 | Math.random×3 |  | `_off.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);` |
| combat/WeaponSystem.ts:515 | Math.random×1 |  | `rotateToward(this.dir, _aim.copy(this.dir).addScaledVector(_off.normalize(), Math.tan((4 + Math.random() * 4) ` |

共 154 行；D03 以外動到全域亂數的呼叫合計 164 處（定義行不算、改算每次呼叫：gauss() 一次 = 兩次 Math.random、rnd(a, b) 一次 = 一次；區域 rnd 不算；含除錯用的 DebugUav）
