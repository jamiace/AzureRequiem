/**
 * NUKE 實測（?azrtest=nukerange）：量核彈實際飛多遠、為什麼引爆。只在 localhost 的自動測試裡跑，正常遊玩不會載入執行。
 *   一次出擊跑三個情境：
 *     a) 玩家水平 30,000 ft、不鎖定，往前發射
 *     b) 玩家水平 10,000 ft、不鎖定，往前發射
 *     c) 鎖定一架遠處的敵機（鎖定距離內最遠、有視線的那一架；範圍內沒有就把玩家移到最近的敵機後方 0.85 × 鎖定距離）再發射
 *   每一個情境：每一步記錄飛彈的飛行距離、壽命、速度、高度；引爆時記錄飛行距離（m／ft）、壽命、位置、離發射點的直線距離、
 *   下方地形高度，以及「是哪一個條件引爆的」（WeaponSystem.ts 的 Missile.update 各分支）。
 *   原因的判斷不改遊戲程式：只在這一發飛彈的實體上包一層 update／burst（其他飛彈、遊戲行為完全不變）。
 *   玩家：無敵＋定住（freezePlayer：核爆衝擊波、電磁干擾對定住的玩家無效）。a、b 敵機凍結；c 預設不凍結（?cfreeze=1 凍結）。
 *   參數：nrspd=發射時玩家速度（m/s）、nrhead=a/b 的航向（度）、nrwait=引爆後等幾秒再進下一個情境（預設 50）、nrsc=只跑哪幾個（例如 ab）
 */
import * as THREE from 'three';
import { WEAPONS } from '../data/weapons';
import { terrainHeight, groundHeight } from '../world/terrain';
import { spawnTestUavs } from '../game/DebugUav';

const FT = 0.3048;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const r1 = (v: number) => Math.round(v * 10) / 10;
const v3 = (p: THREE.Vector3) => [Math.round(p.x), Math.round(p.y), Math.round(p.z)];
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _m4 = new THREE.Matrix4(), _o = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

/** 點到線段的最短距離 */
function segDist(a: THREE.Vector3, b: THREE.Vector3, p: THREE.Vector3) {
  _a.subVectors(b, a); const L2 = _a.lengthSq();
  const u = L2 > 1e-9 ? Math.max(0, Math.min(1, _b.subVectors(p, a).dot(_a) / L2)) : 0;
  return _b.copy(a).addScaledVector(_a, u).distanceTo(p);
}

export async function nukeRangeTest(g: any, W: any, out: any, Q: URLSearchParams) {
  const sim = g.sim, pl = sim.player, ws = pl.weapons;
  Object.assign(g.cheats, { noDamage: true, lockMul: 1, mslSpeedMul: 1, freezeAll: false, freeCam: false }); g.applyCheats();
  sim.cheats.freezePlayer = true;
  sim.finish = () => { /* 測試中不結束任務（全滅、脫離區域） */ };
  const keepOOA = setInterval(() => { sim.outOfAreaTimer = 0; }, 200);
  W.__nukeRange = out;
  out.map = sim.roster?.settings?.mission; out.freeFlight = !!sim.freeFlight;
  const ND = WEAPONS.NUKE;
  out.nukeDef = { speed: ND.speed, accel: ND.accel, burnTime: ND.burnTime, life: ND.life, maxRange: ND.maxRange, maxRangeFt: Math.round((ND.maxRange || 0) / FT), fuseRadius: ND.fuseRadius, lockRange: ND.lockRange, turnRate: ND.turnRate, seekerFov: ND.seekerFov, burstRadius: ND.burstRadius };
  out.nuke = [];

  // ---- 把 NUKE 放進玩家的特殊兵裝欄（原本有就用原本的） ----
  let si = ws.slots.findIndex((s: any) => s.def && s.def.id === 'NUKE');
  if (si < 0) { si = ws.slots.length > 1 ? 1 : ws.slots.length; ws.slots[si] = { kind: si === 1 ? 'sp1' : 'sp2', def: ND, ammo: 9, maxAmmo: 9, rails: new Array(ND.rails).fill(0) }; out.slotInjected = si; }
  ws.select(si);
  const slot = ws.slots[si];
  const spd = +(Q.get('nrspd') || 0) || pl.def.cruiseSpeed || 250;

  /** 定住的玩家：位置、朝向（dir）、速度 */
  const setPlayer = (pos: THREE.Vector3 | null, dir: THREE.Vector3) => {
    const st = pl.state;
    if (pos) st.pos.copy(pos);
    _m4.lookAt(_o.set(0, 0, 0), _a.copy(dir).normalize(), _up);
    st.quat.setFromRotationMatrix(_m4); st.updateAxes();
    st.vel.copy(st.fwd).multiplyScalar(spd); st.speed = spd;
  };
  const headDir = (deg: number) => new THREE.Vector3(Math.sin(deg * Math.PI / 180), 0, -Math.cos(deg * Math.PI / 180));
  const liveEnemies = (testUav = false) => (sim.enemies as any[]).filter((e) => e.active && e.alive !== false && !e.hidden && (testUav || e.wave !== 999));

  /** a/b 的航向：前方 52 km 地形（47.03：飛滿 60 秒約 49 km）都在 (高度 − 150 m) 以下，而且航線離所有敵機（含地面單位）最遠 */
  const pickHeading = (p: THREE.Vector3) => {
    const fix = Q.get('nrhead'); if (fix !== null && fix !== '') return { head: +fix, clear: true, minEnemyDist: -1 };
    const units = [...liveEnemies(true), ...((sim.ground || []) as any[]).filter((u) => u.active && u.faction !== pl.faction)];
    let best = { head: 0, clear: false, minEnemyDist: -1 }, bestScore = -Infinity;
    for (let k = 0; k < 72; k++) {
      const h = k * 5, d = headDir(h);
      let clear = true;
      for (let s = 250; s <= 52000; s += 250) if (terrainHeight(p.x + d.x * s, p.z + d.z * s) > p.y - 150) { clear = false; break; }
      const end = p.clone().addScaledVector(d, ND.maxRange || 50000);
      let md = 1e9; for (const u of units) md = Math.min(md, segDist(p, end, u.pos));
      const score = (clear ? 1e10 : 0) + Math.min(md, 1e9);
      if (score > bestScore) { bestScore = score; best = { head: h, clear, minEnemyDist: md >= 1e9 ? -1 : Math.round(md) }; }
    }
    return best;
  };

  /** 發射一發並追蹤到引爆／消失 */
  const fireAndTrack = async (scenario: string, target: any, extra: any) => {
    slot.ammo = Math.max(slot.ammo, 2); slot.rails.fill(0);
    if (!target) { pl.target = null; ws.locks.length = 0; }
    const launchPos = pl.pos.clone(), before = new Set(sim.missiles);
    const n = ws.fire(sim);
    const m: any = sim.missiles.find((x: any) => !before.has(x));
    const row: any = { scenario, ...extra, fired: n, ownerSpeed: r1(pl.state.speed), launchPos: v3(launchPos), launchAlt: Math.round(launchPos.y), launchAltFt: Math.round(launchPos.y / FT) };
    if (!m) { row.error = 'fire() 沒有產生飛彈（ammo=' + slot.ammo + ' rails=' + slot.rails.join(',') + ' plasma=' + pl.plasmaOn + '）'; return row; }
    row.missileDef = { id: m.def.id, nuke: !!m.def.nuke, speed: m.def.speed, maxRange: m.def.maxRange, life: m.def.life };
    row.guided = !!m.target; row.targetAtLaunch = m.target ? { callsign: m.target.callsign, dist: Math.round(m.target.pos.distanceTo(m.pos)), alt: Math.round(m.target.pos.y) } : null;
    const rec: any = { samples: [] as any[], reason: '', burstWhy: '', burstPos: null, minTgtDist: Infinity, steps: 0, maxDt: 0, susp: 0 };
    const d = m.def;
    const ou = m.update, ob = m.burst;
    const hitList = () => (sim.hitList && sim.hitList.length ? sim.hitList : sim.aircraft) as any[];
    m.burst = function (s: any, why: string) { rec.burstWhy = why; rec.burstPos = this.pos.clone(); rec.burstAge = this.age; rec.burstFlown = this.flown; return ob.call(this, s, why); };
    m.update = function (dt: number, s: any) {
      const f0 = this.flown, sus0 = this.swSuspend || 0, tgt = this.target;
      ou.call(this, dt, s);
      rec.steps++; rec.maxDt = Math.max(rec.maxDt, dt); if (sus0 > 0) rec.susp++;
      const gh = terrainHeight(this.pos.x, this.pos.z);
      rec.samples.push({ age: +this.age.toFixed(3), flown: Math.round(this.flown), speed: Math.round(this.speed), alt: Math.round(this.pos.y), agl: Math.round(this.pos.y - gh), guided: !!this.target });
      const tg = tgt || rec.tgt; if (tg) rec.minTgtDist = Math.min(rec.minTgtDist, tg.pos.distanceTo(this.pos));
      if (!this.alive && !rec.reason) {
        // 依 Missile.update 的分支順序判斷（WeaponSystem.ts）
        if (!rec.burstWhy) rec.reason = 'killed without burst (outcome=' + this.outcome + ')';
        else if (d.maxRange && this.flown >= d.maxRange) rec.reason = 'maxRange (flown >= ' + d.maxRange + ' m)';
        else if (rec.burstWhy === 'hit') {
          // 近炸引信：這一步的線段碰到任何敵對單位的 fuseRadius + 半徑/2
          const p0 = this.prev, p1 = _b.copy(this.prev).addScaledVector(this.dir, this.flown - f0).clone();
          let who: any = null, wd = Infinity;
          for (const ac of hitList()) {
            if (!ac.active || ac.faction === this.owner.faction) continue;
            const dd = segDist(p0, p1, ac.pos), lim = d.fuseRadius + ac.radius * 0.5;
            if (dd <= lim + 120 && dd < wd) { wd = dd; who = ac; }
          }
          const fuse = who && wd <= d.fuseRadius + who.radius * 0.5 + ((who as any).s2Guard ? 120 : 0);
          rec.reason = fuse ? 'proximity fuse (fuseRadius ' + d.fuseRadius + ' m + radius/2)' : 'closest approach to locked target < 150 m';
          rec.fuseUnit = who ? { callsign: who.callsign || who.name || who.kind, faction: who.faction, ground: !!who.ground, dist: r1(wd), isTarget: who === tg } : null;
        } else if (rec.burstWhy === 'ground') {
          const th = terrainHeight(this.pos.x, this.pos.z);
          rec.reason = 'terrain/building impact (solidTop/sweepSolid)'; rec.impactSurface = rec.burstPos && rec.burstPos.y - th > 30 ? 'building/structure' : 'terrain';
        } else if (rec.burstWhy === 'decoyed') rec.reason = 'flare/decoy within 40 m';
        else if (this.age > d.life) rec.reason = 'life expired (age > ' + d.life + ' s)';
        else if (this.age > d.burnTime && this.speed < 230) rec.reason = 'too slow after burnout (<230 m/s)';
        else rec.reason = 'other burst (why=' + rec.burstWhy + ', outcome=' + this.outcome + ')';
      }
    };
    rec.tgt = m.target;
    const t0 = performance.now(), simT0 = sim.time;
    let lastAge = -1, holdFrames = 0, frames = 0;
    while (performance.now() - t0 < 240000) {
      await frame(); frames++;
      if (m.alive) { if (m.age === lastAge) holdFrames++; lastAge = m.age; continue; }
      if (!rec.reason) rec.reason = m.cineCut ? 'removed by cinematic (Sim.clearForCine)' : 'removed externally (alive=false outside Missile.update, outcome=' + m.outcome + ')';
      break;
    }
    if (m.alive) rec.reason = 'still alive after 240 s wall clock (paused? age=' + m.age.toFixed(1) + ')';
    const p = m.pos, gh = terrainHeight(p.x, p.z);
    const wave = rec.burstWhy && sim.nukeWaves.length ? sim.nukeWaves[sim.nukeWaves.length - 1] : null;
    Object.assign(row, {
      reason: rec.reason, outcome: m.outcome, burstWhy: rec.burstWhy || null,
      flownM: Math.round(m.flown), flownFt: Math.round(m.flown / FT), ageS: +m.age.toFixed(2), speedAtEnd: Math.round(m.speed),
      pos: v3(p), alt: Math.round(p.y), altFt: Math.round(p.y / FT),
      dist: Math.round(p.distanceTo(launchPos)), distFt: Math.round(p.distanceTo(launchPos) / FT),
      horizDist: Math.round(Math.hypot(p.x - launchPos.x, p.z - launchPos.z)),
      terrainBelow: Math.round(gh), groundBelow: Math.round(groundHeight(p.x, p.z)), agl: Math.round(p.y - gh),
      gz: wave ? v3(wave.p) : null,      // nukeStrike 會把太貼地的爆心抬到地形 + 300 m
      minTgtDist: Number.isFinite(rec.minTgtDist) ? Math.round(rec.minTgtDist) : null, fuseUnit: rec.fuseUnit || null, impactSurface: rec.impactSurface || null,
      simDt: +(sim.time - simT0).toFixed(2), wallS: +((performance.now() - t0) / 1000).toFixed(1), steps: rec.steps, maxStepDt: +rec.maxDt.toFixed(4), holdFrames, frames, suspendedSteps: rec.susp,
    });
    // 每 1 秒（壽命）一筆＋最後 3 筆
    const S = rec.samples as any[]; const track: any[] = []; let nextT = 0;
    for (let i = 0; i < S.length; i++) if (S[i].age >= nextT || i >= S.length - 3) { track.push(S[i]); if (S[i].age >= nextT) nextT = Math.floor(S[i].age) + 1; }
    row.track = track;
    console.info('[nukerange]', scenario, row.reason, row.flownM, 'm', row.flownFt, 'ft', row.ageS, 's');
    return row;
  };

  const waitClear = async () => {
    const w = +(Q.get('nrwait') || 50) * 1000, t0 = performance.now();
    while (performance.now() - t0 < w && (sim.mushrooms.length || sim.nukeWaves.some((x: any) => x.t < 20))) await sleep(250);
  };

  const only = Q.get('nrsc') || 'abc';
  try {
    await sleep(1500);
    const base = pl.pos.clone();
    // ---- a、b：水平、不鎖定 ----
    for (const [sc, ft] of [['a', 30000], ['b', 10000]] as [string, number][]) {
      if (!only.includes(sc)) continue;
      try {
        sim.cheats.freezeEnemies = true;
        const alt = ft * FT, p = new THREE.Vector3(base.x, alt, base.z);
        const hp = pickHeading(p);
        setPlayer(p, headDir(hp.head));
        await sleep(1200);
        setPlayer(p, headDir(hp.head));      // 定住的玩家每一步都被放回這個姿態
        const row = await fireAndTrack(sc + ') level ' + ft + ' ft, no lock', null, { heading: hp.head, pathTerrainClear: hp.clear, pathMinEnemyDist: hp.minEnemyDist });
        out.nuke.push(row);
        await waitClear();
      } catch (e: any) { out.nuke.push({ scenario: sc, error: String(e && e.stack || e) }); }
    }
    // ---- c：鎖定遠處敵機 ----
    if (only.includes('c')) {
      try {
        sim.cheats.freezeEnemies = Q.get('cfreeze') === '1';
        const extra: any = { enemiesFrozen: sim.cheats.freezeEnemies };
        const R = () => Math.min(ws.lockRange(slot), sim.selectRange(pl));
        const validIn = () => {
          const res: { e: any; d: number }[] = []; const keepQ = pl.state.quat.clone();
          for (const e of liveEnemies(true)) {
            const dd = e.pos.distanceTo(pl.pos); if (dd > R() * 0.98) continue;
            setPlayer(null, _a.subVectors(e.pos, pl.pos).clone());
            if (ws.inEnvelope(e, slot)) res.push({ e, d: dd });
          }
          pl.state.quat.copy(keepQ); pl.state.updateAxes();
          return res.sort((x, y) => y.d - x.d);
        };
        for (let i = 0; i < 120 && !liveEnemies(true).length; i++) await sleep(250);
        if (!liveEnemies(true).length) { extra.spawnedTestUavs = spawnTestUavs(sim, 8); await sleep(1500); }
        let v = validIn();
        if (!v.length) {
          // 範圍內沒有：移到最近一架敵機的後方 0.85 × 鎖定距離（同高度，至少離地 600 m）
          const en = liveEnemies(true).sort((x, y) => x.pos.distanceToSquared(pl.pos) - y.pos.distanceToSquared(pl.pos))[0];
          const hd = _a.subVectors(en.pos, pl.pos).setY(0); if (hd.lengthSq() < 1) hd.set(0, 0, -1); hd.normalize();
          const P = en.pos.clone().addScaledVector(hd, -R() * 0.85); P.y = Math.max(en.pos.y, terrainHeight(P.x, P.z) + 600);
          setPlayer(P, _b.subVectors(en.pos, P).clone()); extra.teleported = v3(P);
          await sleep(600); v = validIn();
        }
        extra.lockRange = Math.round(R()); extra.candidates = v.map((x) => ({ callsign: x.e.callsign, dist: Math.round(x.d) }));
        if (!v.length) { out.nuke.push({ scenario: 'c', error: 'no lockable enemy', ...extra }); }
        else {
          const tgt = v[0].e; extra.target = { callsign: tgt.callsign, pilot: tgt.pilot, wave: tgt.wave, dist: Math.round(v[0].d), alt: Math.round(tgt.pos.y) };
          pl.target = tgt; ws.locks.length = 0;
          const tl = performance.now(); let locked = false;
          while (performance.now() - tl < 12000) {
            setPlayer(null, _b.subVectors(tgt.pos, pl.pos).clone());      // 機鼻一直對著目標（正常玩家的做法）
            if (pl.target !== tgt) pl.target = tgt;
            if (ws.hasLock(tgt)) { locked = true; break; }
            await frame();
          }
          extra.locked = locked; extra.lockWaitS = +((performance.now() - tl) / 1000).toFixed(2);
          extra.distAtFire = Math.round(tgt.pos.distanceTo(pl.pos));
          const row = await fireAndTrack('c) locked distant enemy', locked ? tgt : null, extra);
          row.targetAliveAfter = !!tgt.alive; row.targetPosAtEnd = v3(tgt.pos);
          out.nuke.push(row);
          await waitClear();
        }
      } catch (e: any) { out.nuke.push({ scenario: 'c', error: String(e && e.stack || e) }); }
    }
  } finally {
    clearInterval(keepOOA);
    sim.cheats.freezeEnemies = false;
  }
  out.summary = (out.nuke as any[]).map((r) => `${r.scenario}: ${r.error ? 'ERROR ' + r.error : `${r.reason} | flown ${r.flownM} m (${r.flownFt} ft) | age ${r.ageS} s | alt ${r.alt} m | straight ${r.dist} m`}`);
}
