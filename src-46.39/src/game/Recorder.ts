/**
 * 戰鬥記錄（第 41.9 版）：任務進行中每 0.25 秒（第 41.11 版；原本 0.5 秒）記下每一架飛機的位置、高度、航向、俯仰與坡度、每 0.2 秒記下每一枚飛彈的位置，
 * 以及每一次擊墜（機型、分數、誰擊落的）。結算畫面用它以「3D 線框地形 + 抽象箭頭」重播整場戰鬥（第 41.10 版）。
 * 純資料，不碰畫面，可以在 Node 測試裡跑。
 */
import type { Sim } from './Sim';
import type { Aircraft } from './Aircraft';
import type { Missile } from '../combat/WeaponSystem';

export type RecSide = 'player' | 'ally' | 'enemy';
export type RecKind = 'air' | 'ship' | 'aagun' | 'sam';
export interface RecUnit {
  id: number; label: string; type: string; side: RecSide; kind: RecKind; ace: boolean; boss?: boolean; tgt: boolean;
  t: number[]; x: number[]; y: number[]; z: number[]; h: number[]; p: number[];
  /** 坡度（右翼向下為正，弧度）：重播的航跡彩帶依它扭轉（第 41.11 版） */
  r: number[];
  /** 第 43.99 版：機背方向（上）的單位向量，直接記下來（不從角度推算：機頭接近垂直時航向、坡度都不穩定） */
  ux?: number[]; uy?: number[]; uz?: number[];
  /** 第 44.00 版：真實翼展（公尺）。有的話重播畫面的箭頭與彩帶照實際大小畫（ANZU 990 m），小於一般箭頭時照一般大小 */
  span?: number;
  /** 第 44.02 版：真實長度（公尺），和 span 一起用（ANZU 310 m） */
  len?: number;
  /** 第 44.47 版：被搬移（瞬移）的那一筆的索引：航跡在這裡斷開，重播時直接跳過去，彩帶從新位置重新開始 */
  cut?: number[];
  /** 記錄結束的時間（被擊墜或任務結束）；還在記錄中為 Infinity */
  end: number;
  killed: boolean;
}
export interface RecMissile { side: RecSide; t: number[]; x: number[]; y: number[]; z: number[]; end: number; hit: boolean }
export interface RecKill {
  t: number; x: number; y: number; z: number; victim: number; killer: number; victimLabel: string; killerLabel: string; victimSide: RecSide; byPlayer: boolean; ground: boolean; cause: string; part?: boolean;
  /** 被擊落的機型（地面單位為 AA GUN／SAM／DDG-1000） */
  victimType: string;
  /** 擊落的是誰那一邊：player／ally（僚機）／enemy；沒有擊落者（墜毀、測試）為 null */
  killerSide: RecSide | null;
  /** 這一筆擊墜的分數（遊戲裡的計分方式；只有玩家擊落的才真的加進分數） */
  value: number;
  ace: boolean;
  boss?: boolean;
  anzu?: boolean;
  size?: number;
}

const sideOf = (a: Aircraft): RecSide => (a.isPlayer ? 'player' : a.faction === 'ally' ? 'ally' : 'enemy');

export class Recorder {
  static DT = 0.25;
  static DTM = 0.2;
  units = new Map<number, RecUnit>();
  missiles = new Map<number, RecMissile>();
  kills: RecKill[] = [];
  /** 第 42 版：核爆（時間與爆心）：重播畫蕈狀雲的線框 */
  nukes: { t: number; x: number; y: number; z: number; side: RecSide; /** 帶傷害的衝擊波的最大半徑（公尺）；0 = 沒有（劇情演出的核爆） */ waveR?: number }[] = [];
  /** 第 44.47 版：ANZU 的震盪束（發射中每 0.25 秒一筆：起點、終點）。重播畫成一條藍白色的光束 */
  /** 第 44.72 版：end = 停止發射的時間；fade = 之後淡出（變細變淡）的秒數；淡出期間照樣每筆記錄起點（跟著 ANZU）與方向（指向鎖定點） */
  beams: { t: number[]; o: number[]; e: number[]; end: number; fade: number }[] = [];
  private beamCur: { t: number[]; o: number[]; e: number[]; end: number; fade: number; aim: { x: number; y: number; z: number }; dir: { x: number; y: number; z: number } } | null = null;
  private _bo: any = null; private _bd: any = null;
  /** 最後一筆記錄的時間 */
  duration = 0;
  result: 'victory' | 'defeat' | null = null;
  resultT = 0;
  private nextT = 0;
  private nextM = 0;
  private liveM = new Set<number>();

  private unitOf(a: Aircraft): RecUnit {
    let u = this.units.get(a.id);
    if (!u) {
      const g = (a as any).ground && !(a as any).bossPart ? ((a as any).kind as RecKind) : 'air';      // 第 42 版：Stingray 本體在空中移動，重播當成飛機記（部件不記）
      u = {
        id: a.id, label: g === 'air' ? a.name : a.def.shortName, type: a.def.shortName, side: sideOf(a), kind: g,
        ace: !!a.ace || !!((a as any).bossPart && (a as any).isHull), boss: a.boss || !!((a as any).bossPart && (a as any).isHull), tgt: !!a.tgt, t: [], x: [], y: [], z: [], h: [], p: [], r: [], ux: [], uy: [], uz: [], end: Infinity, killed: false, span: (a as any).bossPart && (a as any).isHull ? 990 : undefined, len: (a as any).bossPart && (a as any).isHull ? 310 : undefined,
      };
      this.units.set(a.id, u);
    }
    return u;
  }
  private push(u: RecUnit, t: number, a: Aircraft) {
    {      // 第 44.47 版（使用者指定）：被搬移的單位（玩家、僚機……）在重播裡瞬移過去，不畫成一路飛過去
      const n = u.t.length;
      if (n && u.kind === 'air') { const dt = Math.max(0.05, t - u.t[n - 1]), d = Math.hypot(a.pos.x - u.x[n - 1], a.pos.y - u.y[n - 1], a.pos.z - u.z[n - 1]); if (d > 1500 + 2500 * dt) (u.cut ||= []).push(n); }
    }
    u.t.push(t); u.x.push(Math.round(a.pos.x)); u.y.push(Math.round(a.pos.y)); u.z.push(Math.round(a.pos.z));
    u.h.push(Math.round(Math.atan2(a.state.fwd.x, -a.state.fwd.z) * 1000) / 1000);
    u.p.push(Math.round(Math.asin(Math.max(-1, Math.min(1, a.state.fwd.y))) * 1000) / 1000);
    u.r.push(Math.round(a.state.bank * 1000) / 1000);
    if (u.ux) { const up = a.state.up; u.ux.push(Math.round(up.x * 1000) / 1000); u.uy!.push(Math.round(up.y * 1000) / 1000); u.uz!.push(Math.round(up.z * 1000) / 1000); }
  }

  update(sim: Sim) {
    const t = sim.time;
    if (t >= this.nextT) {
      this.nextT = t + Recorder.DT;
      const seenU = new Set<number>();
      for (const a of sim.entities) {
        if (!a.active || !a.alive) continue;
        seenU.add(a.id);
        if ((a as any).bossPart && !(a as any).isHull) continue;
        const u = this.unitOf(a);
        // 地面單位不會動（艦艇除外）：只記第一筆
        if (u.kind !== 'air' && u.kind !== 'ship' && u.t.length) continue;
        this.push(u, t, a);
      }
      // 第 44.81 版（使用者回報：40% 修復動畫把無人機直接移除，重播裡它們停在原地不動）：沒經過擊墜就從場上消失的單位
      //   （修復動畫移除、劇情移除、飛出地圖、除錯清場……）一律在最後記到的位置結束航跡，不再畫在原地
      for (const u of this.units.values()) if (u.end === Infinity && u.kind === 'air' && u.t.length && !seenU.has(u.id)) u.end = u.t[u.t.length - 1];
      this.duration = t;
    }
    this.recBeam(sim, t, false);
    if (t >= this.nextM) {
      this.nextM = t + Recorder.DTM;
      const seen = new Set<number>();
      for (const m of sim.missiles) {
        if (!m.alive) continue;
        seen.add(m.id);
        let r = this.missiles.get(m.id);
        if (!r) { r = { side: sideOf(m.owner), t: [], x: [], y: [], z: [], end: Infinity, hit: false }; this.missiles.set(m.id, r); }
        r.t.push(t); r.x.push(Math.round(m.pos.x)); r.y.push(Math.round(m.pos.y)); r.z.push(Math.round(m.pos.z));
      }
      for (const id of this.liveM) if (!seen.has(id)) { const r = this.missiles.get(id); if (r && r.end === Infinity) r.end = t; }
      this.liveM = seen;
    }
  }
  /** 飛彈結束（命中、落空、被誘開）：補上最後的位置 */
  missileEnd(sim: Sim, m: Missile) {
    const r = this.missiles.get(m.id); if (!r) return;
    r.t.push(sim.time); r.x.push(Math.round(m.pos.x)); r.y.push(Math.round(m.pos.y)); r.z.push(Math.round(m.pos.z));
    r.end = sim.time; r.hit = m.outcome === 'hit';
  }
  /** 第 44.43 版：不經過擊墜就離場（例如 RAVEN 1 飛出地圖）：補上最後的位置，航跡在這裡結束（之後不再畫箭頭） */
  gone(sim: Sim, a: Aircraft) {
    const u = this.units.get(a.id); if (!u || u.end !== Infinity) return;
    this.push(u, sim.time, a); u.end = sim.time;
  }
  /** 擊墜：補上被擊墜那一刻的位置，記一筆擊墜 */
  kill(sim: Sim, victim: Aircraft, killer: Aircraft | null, cause: string) {
    if (!((victim as any).bossPart && !(victim as any).isHull)) {      // Stingray 的部件沒有自己的航跡，只記一筆擊墜
      const u = this.unitOf(victim);
      if (u.end === Infinity) { this.push(u, sim.time, victim); u.end = sim.time; }      // 第 44.43 版：已經離場（gone）的不再補一筆（叉畫在最後的位置）
      u.killed = true;
    }
    this.kills.push({
      t: sim.time, x: victim.pos.x, y: victim.pos.y, z: victim.pos.z, victim: victim.id, killer: killer ? killer.id : -1,
      victimType: victim.def.shortName, killerSide: killer ? sideOf(killer) : null, value: sim.valueOf(victim), ace: !!victim.ace || !!((victim as any).bossPart && (victim as any).isHull),      /* 第 42.12 版：結算畫面只在 ace 為真時上色，頭目也要設 */ boss: victim.boss || !!((victim as any).bossPart && (victim as any).isHull),      // 第 42.11 版：Stingray 本體是頭目（結算畫面黃色）
      victimLabel: (victim as any).ground ? victim.def.shortName : `${victim.callsign}${victim.pilot && victim.pilot.toUpperCase() !== victim.callsign.toUpperCase() ? ' "' + victim.pilot + '"' : ''}`,
      killerLabel: killer ? killer.name : '', victimSide: sideOf(victim), byPlayer: !!killer && killer.isPlayer, ground: !!(victim as any).ground && !((victim as any).bossPart && (victim as any).isHull), cause,
      part: !!(victim as any).bossPart && !(victim as any).isHull,      // 第 44.00 版：ANZU 的部件（重播畫面也畫叉）
      anzu: !!(victim as any).bossPart,      // 第 44.47 版：ANZU 本體或部件（重播畫面的叉照 ANZU 箭頭的比例畫）
      size: (victim as any).bossPart ? ((victim as any).isHull ? 990 / 2 : victim.radius) : undefined,      // 第 44.57 版：叉的實際大小（公尺，半寬）：本體 = 半翼展，部件 = 各自的大小
    });
  }
  finish(sim: Sim, r: 'victory' | 'defeat') { this.recBeam(sim, sim.time, true); this.result = r; this.resultT = sim.time; }
  /** 第 44.72 版：震盪束每一幀檢查；開火那一刻立刻記第一筆（之後每 0.25 秒一筆），任務結束時補記最後一筆——剛開火就把玩家打下來也畫得出來 */
  private beamNextT = 0;
  private recBeam(sim: Sim, t: number, final: boolean) {
    const s2: any = (sim as any).s2;
      // 第 44.72 版（使用者指定）：重播的震盪束和遊戲一樣——起點始終跟著 ANZU、終點指向鎖定點；停止發射後照遊戲的淡出秒數變細變淡
      if (s2 && s2.beam) {
        const b = s2.beam, L = 100000 * 0.3048, fadeSec = (s2.beamFadeSec ?? 8);
        if (b.firing && (!this.beamCur || this.beamCur.end !== Infinity)) {
          if (this.beamCur && this.beamCur.end !== Infinity) this.beamCur = null;      // 上一發還在淡出時又開火：上一發照它的結束時間淡出，新開一條
          this.beamCur = { t: [], o: [], e: [], end: Infinity, fade: fadeSec, aim: { x: b.aimPoint.x, y: b.aimPoint.y, z: b.aimPoint.z }, dir: { x: b.dir.x, y: b.dir.y, z: b.dir.z } }; this.beams.push(this.beamCur);
        }
        const c = this.beamCur;
        if (c) {
          if (!b.firing && c.end === Infinity) c.end = t;
          if (c.end !== Infinity && (t - c.end > c.fade || s2.sinking)) this.beamCur = null;
          else {
            const V = b.origin.constructor as any;
            const o = this._bo || (this._bo = new V()), d = this._bd || (this._bd = new V());
            if (b.firing) { o.copy(b.origin); d.copy(b.dir); }
            else { d.set(c.dir.x, c.dir.y, c.dir.z); s2.beamShift(o, d); }      // 第 44.77 版：淡出中方向固定在射出角度，起點跟著 ANZU 平移（和遊戲畫面同一個算法）
            if (!(c.t.length === 0 || final || t >= this.beamNextT)) return;
            this.beamNextT = t + Recorder.DT; if (t > this.duration) this.duration = t;
            c.t.push(t);
            c.o.push(Math.round(o.x), Math.round(o.y), Math.round(o.z));
            c.e.push(Math.round(o.x + d.x * L), Math.round(o.y + d.y * L), Math.round(o.z + d.z * L));
          }
        }
      }
  }


  /**
   * 某一架在時間 t 的位置、高度、航向、俯仰與坡度；t 超出記錄範圍回傳 null。
   * 位置用 Catmull-Rom 曲線插值（第 41.11 版），航跡不會在每個記錄點折一下；角度用最短方向的線性插值。
   */
  /**
   * 第 43.98 版（使用者回報：重播彩帶抖動、閃動）：時間 t 的機體方向（前、機翼、機背三個單位向量）。
   *   用前後兩筆記錄各自算出的向量做插值再正規化，不插值角度——翻筋斗經過垂直時航向與坡度會各跳 180°，
   *   用角度插值中間會轉出錯誤的姿態（彩帶在那裡亂翻、箭頭閃一下）
   */
  static frame(u: RecUnit, t: number): { f: [number, number, number]; w: [number, number, number]; n: [number, number, number] } | null {
    const n = u.t.length;
    if (!n || t < u.t[0] || t > u.end + 0.001) return null;
    const rr = u.r || [];
    const at = (i: number) => {
      const h = u.h[i], pp = u.p[i], r = rr[i] || 0;
      const cp = Math.cos(pp), fx = Math.sin(h) * cp, fy = Math.sin(pp), fz = -Math.cos(h) * cp;
      let rx = -fz, rz = fx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
      const ux0 = -rz * fy, uy0 = rz * fx - rx * fz, uz0 = rx * fy;
      const cb = Math.cos(r), sb = Math.sin(r);
      return [fx, fy, fz, rx * cb - ux0 * sb, -uy0 * sb, rz * cb - uz0 * sb, ux0 * cb + rx * sb, uy0 * cb, uz0 * cb + rz * sb];
    };
    let lo = n - 1, hi = n - 1, f = 0;
    if (t < u.t[n - 1]) {
      lo = 0; hi = n - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (u.t[mid] <= t) lo = mid; else hi = mid; }
      f = (t - u.t[lo]) / Math.max(1e-6, u.t[hi] - u.t[lo]);
    }
    // 第 43.99 版（使用者回報：只有上仰拉桿、沒滾轉，翻筋斗時彩帶還是會折一下、閃動）：機頭接近垂直時，
    //   記錄的航向與坡度（從角度推算）會亂跳，算出來的機翼方向就錯了。有直接記下的機背向量時用它（只從角度取機頭方向）
    const at2 = (i: number) => { const r = at(i); if (u.ux && u.ux.length > i) { r[6] = u.ux[i]; r[7] = u.uy![i]; r[8] = u.uz![i]; } return r; };
    const A = at2(lo), B = lo === hi ? A : at2(hi);
    const v = (k: number): [number, number, number] => {
      let x = A[k] + (B[k] - A[k]) * f, y = A[k + 1] + (B[k + 1] - A[k + 1]) * f, z = A[k + 2] + (B[k + 2] - A[k + 2]) * f;
      const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l];
    };
    const F = v(0), N0 = v(6);
    // 機翼（右）= 前 × 機背；重新正交化，避免插值後三軸不垂直
    let wx = F[1] * N0[2] - F[2] * N0[1], wy = F[2] * N0[0] - F[0] * N0[2], wz = F[0] * N0[1] - F[1] * N0[0];
    const wl = Math.hypot(wx, wy, wz) || 1; wx /= wl; wy /= wl; wz /= wl;
    const nx = wy * F[2] - wz * F[1], ny = wz * F[0] - wx * F[2], nz = wx * F[1] - wy * F[0];
    return { f: F, w: [wx, wy, wz], n: [nx, ny, nz] };
  }
  /** 第 44.47 版：t 這個時間所在那一段航跡的開始時間（最近一次被搬移之後的第一筆；沒有搬移過 = 第一筆） */
  static segStart(u: RecUnit, t: number) {
    let s = u.t.length ? u.t[0] : 0;
    if (u.cut) for (const k of u.cut) if (u.t[k] <= t + 1e-6) s = Math.max(s, u.t[k]);
    return s;
  }
  static sample(u: RecUnit, t: number): { x: number; y: number; z: number; h: number; p: number; r: number } | null {
    const n = u.t.length;
    if (!n || t < u.t[0]) return null;
    if (t > u.end + 0.001) return null;
    const rr = u.r || [];
    if (t >= u.t[n - 1]) return { x: u.x[n - 1], y: u.y[n - 1], z: u.z[n - 1], h: u.h[n - 1], p: u.p[n - 1], r: rr[n - 1] || 0 };
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (u.t[mid] <= t) lo = mid; else hi = mid; }
    let f = (t - u.t[lo]) / Math.max(1e-6, u.t[hi] - u.t[lo]);
    let a = Math.max(0, lo - 1), d = Math.min(n - 1, hi + 1);
    if (u.cut) {      // 第 44.47 版：斷開的地方不內插（搬移前停在原地，時間到了直接出現在新位置），前後的曲線也不跨過斷點
      if (u.cut.includes(hi)) f = 0;
      if (u.cut.includes(lo)) a = lo;
      if (u.cut.includes(d)) d = hi;
    }
    const cr = (arr: number[]) => {
      const p0 = arr[a], p1 = arr[lo], p2 = arr[hi], p3 = arr[d], f2 = f * f, f3 = f2 * f;
      return 0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 + (-p0 + 3 * p1 - 3 * p2 + p3) * f3);
    };
    const ang = (arr: number[]) => { let dd = (arr[hi] || 0) - (arr[lo] || 0); if (dd > Math.PI) dd -= Math.PI * 2; else if (dd < -Math.PI) dd += Math.PI * 2; return (arr[lo] || 0) + dd * f; };
    return { x: cr(u.x), y: cr(u.y), z: cr(u.z), h: ang(u.h), p: u.p[lo] + (u.p[hi] - u.p[lo]) * f, r: ang(rr) };
  }
}
