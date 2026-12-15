import { MUSIC_MAX_CUE } from '../audio/Music';
import { anyInHud } from './hudRange';
import { AI_GROUPS, AIGroup } from '../data/aiProfiles';
import * as THREE from 'three';
import type { Sim } from './Sim';
import type { PilotGoal } from './s2state';
import type { Aircraft } from './Aircraft';
import { cornerSpeed } from '../flight/FlightPhysics';
import { ARENA_HALF } from '../world/terrain';
import { missionScript, lineIds, LineSpec, ScriptBlock } from './MissionScript';
import linesJsonForWho from '../../data/radio-lines.json';

/**
 * 劇情導演：同一組節拍事件同時驅動波次、敵機戰術、無線電台詞、任務目標與五首配樂。
 *
 * 第 41.4 版起，「什麼時候、說什麼、播哪首、敵機從哪裡多高進場、Tyrant 各階段用哪組數值」全部讀任務腳本
 * （data/mission-script.json，玩家可在「編成」頁匯入自己改過的版本，見 MissionScript.ts）。
 * 這個檔案只負責判斷戰況（例如「Su-35 咬住了僚機」「玩家在 5 秒內反咬 Tyrant」）——觸發條件的種類是固定的，
 * 門檻數值、台詞、開關都在腳本裡。
 *
 * 原則：
 *   - 不替玩家飛、不搶鏡頭（第 43 版例外：腳本 cutscenes 的演出）、不傳送敵機、沒有無敵與保底擊墜。導演只決定「何時生成、優先打誰、說哪一句、播哪一首」。
 *   - 台詞只在描述的戰況真的成立時才送出；錯過時機就不播。
 *
 * 純邏輯（不碰 DOM），可在 Node 的模擬測試中執行。對外只透過 sim.emit 送出：
 *   { type: 'scene', ids, pr, names?, delay?, force?, ok?, done? }   無線電：依序連續播出（done = 整組結束後呼叫，第 43 版演出用）
 *   { type: 'music', cue }                                     1～12（見 audio/Music.ts 的 MUSIC_CUES）
 *   { type: 'objective', en, zh }                              HUD 任務目標
 *
 * story = false（出擊準備畫面關閉劇情模式）時：波次沿用舊規則，只保留配樂（腳本的 music.start 與各波的 music）與 Tyrant 的階段。
 */
const FT = 0.3048;
const START_ALT = 8000 * FT;
const SLOTS = ['wing1', 'wing2', 'wing3'];

export class Director {
  story: boolean;
  music = 0;
  /** 劇情已經替這次擊墜安排了台詞：一般的擊墜喝采不要再疊上去 */
  muteKill = new Set<number>();
  private S: any;
  private f: Record<string, boolean> = {};
  private t: Record<string, number> = {};
  private waveSpawnT = -1;
  private waveClearT = -1;
  private cerbWave = -1;          // Tyrant 所在的波次（1 起算；-1 = 這個編成沒有 Tyrant）
  private prevCerb = 0;
  private pref = new Map<number, { target: Aircraft; until: number }>();
  private hgStartSpeed = 0;
  private pleas = 0; private lastPlea = -99;
  private c4Flip = 0; private c4Side = 0;
  /** 這一次觸發的情境資料（給台詞的 if 條件用） */
  private ctx: { killer?: Aircraft | null; target?: Aircraft | null; dir?: string } = {};

  constructor(private sim: Sim) {
    this.S = missionScript();
    this.story = sim.roster.settings.story !== false;
    const tw = sim.roster.waves.findIndex((w) => w.units.some((u) => String(u.pilot || '').toUpperCase() === 'TYRANT'));
    this.cerbWave = tw >= 0 ? tw + 1 : -1;
  }
  /** 劇情模式第一波的進場時間（腳本 waves.firstAt） */
  get firstWaveAt() { const v = Number(this.S.waves && this.S.waves.firstAt); return (isFinite(v) && v >= 0 ? v : 30) + this.introSec; }
  /** 第 43 版：開場動畫的秒數（腳本 cutscenes.intro.sec；關掉或沒有 = 0）。時間軸與第一波都往後延這麼久 */
  get introSec() { const c = this.cineCfg('intro'); return this.story && c ? Math.max(0, this.num(c, 'sec', 10)) : 0; }
  /**
   * 交戰高度：劇情模式也照編成的「交戰高度」設定。各波的高度 = 交戰高度 + 腳本 entry.altOffsetFt（最高 26,000 ft）。
   */
  get baseAltitude() { const a = this.sim.roster.settings.altitude; return isFinite(a) && a > 300 ? a : START_ALT; }
  get startAltitude() { return this.baseAltitude; }

  // ------------------------------------------------------------------ 小工具
  private once(k: string) { if (this.f[k]) return false; this.f[k] = true; return true; }
  private pendMusic: { cue: number; list: any[]; t: number } | null = null;
  /** 第 44.33 版（使用者的 BGM 規格 §2）：一波戰鬥結束，保留目前的曲子；20 秒後若還沒有下一波或其他音樂事件，切回 04（配樂 1） */
  private cruiseAt = -1;
  private setMusic(n: number) { this.cruiseAt = -1; this.pendMusic = null; if (n >= 1 && n <= MUSIC_MAX_CUE && this.music !== n) { this.music = n; this.sim.emit({ type: 'music', cue: n }); } }
  private objective(o: any) { if (o && (o.en || o.zh)) this.sim.emit({ type: 'objective', en: String(o.en || ''), zh: String(o.zh || o.en || '') }); }
  private wing(slot: string) { const a = this.sim.aircraft.find((x) => x.slot === slot); return a && a.active ? a : null; }
  private slotAc(slot: string) { return slot === 'player' ? (this.sim.player.active ? this.sim.player : null) : this.wing(slot); }
  private tyrantDiedAt = -99;
  private get tyrant() { return this.sim.enemies.find((e) => e.active && e.pilot === 'TYRANT') || null; }
  private waveUnits(w: number) { return this.sim.enemies.filter((e) => e.wave === w); }
  private waveAlive(w: number) { return this.sim.enemies.filter((e) => e.wave === w && e.active); }
  /** Cerberus 存活數（含 Tyrant）：一律由真實存活表算出，不另外存計數 */
  get tyrantWave() { return this.cerbWave; }
  cerberusAlive() { return this.cerbWave < 0 ? 0 : this.waveAlive(this.cerbWave).length; }
  /** 持續時間累計：條件成立就累加，不成立歸零；回傳已持續秒數 */
  private hold(k: string, on: boolean, dt: number) { this.t[k] = on ? (this.t[k] || 0) + dt : 0; return this.t[k]; }
  /** a 是否在 b 的後半球、且機鼻大致對著 b（咬尾） */
  private onTail(a: Aircraft, b: Aircraft, range: number) {
    const d = a.pos.distanceTo(b.pos); if (d > range || d < 1) return false;
    const to = _v.subVectors(a.pos, b.pos).multiplyScalar(1 / d);      // b → a
    return to.dot(b.state.fwd) < -0.4 && -to.dot(a.state.fwd) > 0.6;
  }

  // ------------------------------------------------------------------ 腳本
  /** 腳本的節拍設定（關掉了就是 null） */
  private beat(name: string): ScriptBlock | null { const b = this.S.beats && this.S.beats[name]; return b && b.enabled !== false ? b : null; }
  private num(b: any, k: string, def: number) { const v = Number(b && b[k]); return isFinite(v) ? v : def; }
  /** need：逗號分隔的 wing1／wing2／wing3／player，全部都還活著才算成立 */
  private needOk(need: string | undefined) { return !need || String(need).split(',').map((x) => x.trim()).filter(Boolean).every((s) => !!this.slotAc(s)); }
  /** 台詞的 if 條件（可用的條件列在腳本最上面的 _條件） */
  private cond(name: string): boolean {
    const ty = this.tyrant, pl = this.sim.player, c = this.ctx;
    switch (name) {
      case 'anyWingAlive': return SLOTS.some((s) => !!this.wing(s));
      case 'tyrantSlow': return !!ty && ty.state.speed < cornerSpeed(ty.def) * 0.8;
      case 'kingNearTyrant': { const k = this.wing('wing2'); return !!k && !!ty && k.pos.distanceTo(ty.pos) < 35000 * FT; }
      case 'screening': {
        const last = this.cerbWave > 0 ? this.waveAlive(this.cerbWave).find((x) => x !== ty) : null;
        return !!last && !!last.target && last.target.faction === 'ally' && last.pos.distanceTo(last.target.pos) < 6000;
      }
      case 'playerSlow': return pl.state.speed < cornerSpeed(pl.def);
      case 'targetSlow': return !!c.target && c.target.state.speed < cornerSpeed(c.target.def) * 0.85;
      case 'killerIsKing': return !!c.killer && c.killer.slot === 'wing2';
      default: return false;
    }
  }
  /** 把一組台詞規格換成實際要播的編號（need／if／else、{dir}） */
  private resolve(list: LineSpec[] | undefined): string[] {
    const out: string[] = [];
    const one = (x: LineSpec | undefined): void => {
      if (!x) return;
      if (typeof x === 'string') { out.push(x.replace('{dir}', this.ctx.dir || 'E')); return; }
      const ok = this.needOk(x.need) && (!x.if || this.cond(x.if));
      if (ok) one(x.id); else one(x.else);
    };
    if (Array.isArray(list)) list.forEach(one);
    return out;
  }
  /**
   * 播出一個節拍。which = 用哪一組台詞（lines／linesAlt／…）。回傳是否真的送出（關掉、need 不成立、沒有台詞 → false）。
   */
  private play(b: ScriptBlock | null, opt: { which?: string; names?: Record<string, string>; ok?: () => boolean; force?: boolean; clear?: boolean; pr?: number; extra?: LineSpec[]; mute?: string; minDelay?: number; glitch?: boolean; done?: () => void } = {}): boolean {
    if (!b || !this.needOk(b.need)) return false;
    const which = opt.which || 'lines';
    const ids = this.resolve([...((b as any)[which] || []), ...(opt.extra || [])]);
    if (!ids.length) { if (opt.done) opt.done(); return false; }
    const pr = opt.pr ?? (which === 'linesAlt' && b.prAlt !== undefined ? b.prAlt : b.pr ?? 2);
    const e: any = { type: 'scene', ids, pr, names: opt.names, ok: opt.ok, force: opt.force, clear: opt.clear, mute: opt.mute, glitch: opt.glitch, done: opt.done };
    const delay = Math.max(Number(b.delay) || 0, opt.minDelay || 0); if (isFinite(delay) && delay > 0) e.delay = delay;
    this.sim.emit(e);
    return true;
  }
  /** 腳本裡這一波的設定：Tyrant 那一波用 tyrant，list 有寫的用 list，其餘用 other */
  private waveCfg(w: number): any {
    const W = this.S.waves || {};
    if (w === this.cerbWave && W.tyrant) return W.tyrant;
    return (W.list && W.list[String(w)]) || W.other || {};
  }

  /** 第 43.28 版：這群敵機已經和我方接戰了嗎（我方任一架在 range 公尺內、或雙方之間有飛彈在飛） */
  private engagedWith(list: Aircraft[], range: number) {
    if (!list.length) return false;
    const sim = this.sim, allies = sim.allies.filter((a) => a.active);
    if (list.some((e) => allies.some((a) => a.pos.distanceTo(e.pos) < range))) return true;
    return sim.missiles.some((m) => m.alive && ((m.owner.faction === 'enemy' && list.includes(m.owner)) || (m.owner.faction === 'ally' && !!m.target && list.includes(m.target))));
  }
  // ------------------------------------------------------------------ 進場
  private spawn(index: number, skipLines = false) {
    const sim = this.sim, w = index + 1, isCerb = w === this.cerbWave, cfg = this.waveCfg(w), en = cfg.entry;
    const capAlt = (ft: number) => Math.min(26000 * FT, this.baseAltitude + ft * FT);
    const alt = capAlt(en ? this.num(en, 'altOffsetFt', 0) : isCerb ? 8000 : 0);
    let c: THREE.Vector3, heading: number;
    if (en) { c = new THREE.Vector3(ARENA_HALF * this.num(en, 'x', 0.5), alt, ARENA_HALF * this.num(en, 'z', 0)); heading = this.num(en, 'heading', 270); }
    else { const e = sim.waveEntry(index, alt); c = e.c; heading = e.heading; }
    const dir = Math.abs(c.x) >= Math.abs(c.z) ? (c.x >= 0 ? 'E' : 'W') : (c.z >= 0 ? 'S' : 'N');
    const list = sim.spawnWave(index, c, heading);
    // 個別機種另外指定高度（例如第二波的 Su-35 從雲帶進場）
    const per = en && en.typeAltOffsetFt;
    if (per && typeof per === 'object') for (const a of list) if (isFinite(Number(per[a.def.id]))) a.state.pos.y = capAlt(Number(per[a.def.id])) + (a.id % 2) * 150;
    this.waveSpawnT = sim.time; this.waveClearT = -1; this.cruiseAt = -1;      // 下一波開始：取消回巡航的排程
    sim.emit({ type: 'wave', wave: w, count: list.length, reason: '劇情', dir: { N: 'north', E: 'east', S: 'south', W: 'west' }[dir], lead: list.find((x) => x.ace), last: w >= sim.roster.waves.length, first: w === 1 });
    // 第 41.23 版：一般的波次（例如第二批）進場時先不換曲，等玩家接近這批敵機（12 公里內，或它們已經在追玩家）才換；
    //   Tyrant（Cerberus）那一波照舊在進場時就換
    // 第 43.35 版：有登場動畫的那一波（Cerberus），任務提示等動畫播完才出現
    const hasCine = !!(cfg.onSpawn && typeof cfg.onSpawn.cine === 'string' && this.cineCfg(cfg.onSpawn.cine));
    // 第 44.39 版（使用者指定）：有登場動畫的那一波（地獄犬），配樂等登場動畫開始才換（原本進場就換，動畫還沒出來就在播）；
    //   沒有動畫的地獄犬波次照舊進場就換；一般波次等方框出現在 HUD 上
    if (cfg.music) { if (isCerb && hasCine) this.cineMusic = Number(cfg.music); else if (isCerb) this.setMusic(Number(cfg.music)); else this.pendMusic = { cue: Number(cfg.music), list, t: sim.time }; }
    if (hasCine) this.pendObj = cfg.objective; else this.objective(cfg.objective);
    if (isCerb) { this.prevCerb = list.length; this.restrainTyrant(list); }
    this.ctx = { dir };
    // 第 43 版：onSpawn 有 cine → 這一波從進場就開始跑演出用的尾跡，那組台詞說完切鏡頭（演出結束前，cerbSplit 的台詞先等）
    const os = cfg.onSpawn, cn = os && typeof os.cine === 'string' && this.cineCfg(os.cine) ? String(os.cine) : '';
    if (cn) { for (const a of list) a.cineFx = 1e9; this.holdSplit = true; this.lockFormation(list, skipLines); }
    if (skipLines && cn) { this.queueCine(cn, true); return; }
    // 第 43.28 版：一般波次的進場台詞（雷達接觸、識別、閒聊）在已經接戰之後就不再說下去；有登場演出的那一波照舊（演出要等台詞）
    if (!this.play(os || null, cn ? { done: () => this.queueCine(cn) } : { ok: () => !this.engagedWith(list.filter((a) => a.active), 8000) }) && cn) this.queueCine(cn);
  }

  // ------------------------------------------------------------------ 第 43.02 版：編隊鎖定
  /**
   * Cerberus 從進場到登場演出結束：維持菱形隊形（長機在前，兩架在左右後方，一架在正後方），長機照進場的航向、速度、高度直飛。
   * 進場時是橫一字排開（間隔 320 m），6 秒內慢慢收攏成演出用的隊形（這時離玩家很遠，看不到）。
   * 任何一架被打到、或我方飛機進入 40,000 ft：提早解除，交還給 AI。
   */
  private form: { lead: Aircraft; list: Aircraft[]; t0: number; p0: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; start: Map<number, THREE.Vector3>; tight: number; slots: Map<number, number[]> } | null = null;
  private lockFormation(list: Aircraft[], instant = false) {
    const lumen = list.some((a) => a.isPlayer);
    const lead = list.find((a) => a.isPlayer || a.pilot === 'TYRANT') || list[0]; if (!lead) return;
    // 演出用的隊形（長機座標：x 右、y 上、z 後，公尺）。Cerberus：菱形；Lumen：和僚機 AI 平常的編隊位置一樣（演出結束接回 AI 不會跳）
    const slots = new Map<number, number[]>();
    const CB = [[-45, -5, 40], [45, -5, 40], [0, -12, 80]], LU: Record<string, number[]> = { wing1: [55, -3, 35], wing2: [-55, -3, 35], wing3: [110, -6, 70] };
    let n = 0;
    for (const a of list) if (a !== lead) slots.set(a.id, lumen ? (LU[a.slot] || [0, -10, 120]) : CB[n++ % CB.length]);
    const s = lead.state, fw = _v.copy(s.fwd).setY(0); if (fw.lengthSq() < 1e-6) fw.set(-1, 0, 0); fw.normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), fw);
    const inv = q.clone().invert(), start = new Map<number, THREE.Vector3>();
    for (const a of list) start.set(a.id, a.pos.clone().sub(lead.pos).applyQuaternion(inv));
    this.form = { lead, list, t0: this.sim.time, p0: lead.pos.clone(), v: fw.clone().multiplyScalar(Math.max(s.speed, lead.def.cruiseSpeed)), q, start, tight: instant ? 0 : 6, slots };      // instant（除錯面板）：立刻是演出隊形
  }
  private releaseFormation() {
    const f = this.form; if (!f) return; this.form = null;
    for (const a of f.list) if (a.active && a.ai) (a.ai as any).retargetTimer = 0;
  }
  /**
   * 第 43.19 版：自動飛行照劇本的目標（見 s2state.PilotGoal）：兩波之間沒有敵機時，飛向下一波的進場位置，在它前方 9 km 處盤旋待命
   *   （下一波從哪裡進場是固定的：腳本的 entry 或 Sim.waveEntry）。還有敵機、或全部打完時回傳 null
   */
  pilotGoal(): PilotGoal | null {
    const sim = this.sim, pl = sim.player;
    if (sim.enemies.some((e) => e.active) || sim.wave >= sim.roster.waves.length) return null;
    const index = sim.wave, cfg = this.waveCfg(index + 1), en = cfg.entry;
    const c = en ? new THREE.Vector3(ARENA_HALF * this.num(en, 'x', 0.5), this.baseAltitude, ARENA_HALF * this.num(en, 'z', 0)) : sim.waveEntry(index, this.baseAltitude).c;
    const d = c.clone().sub(pl.pos).setY(0), L = d.length();
    const stop = L > 9000 ? pl.pos.clone().addScaledVector(d.normalize(), L - 9000) : pl.pos.clone();
    return { mode: 'go', pos: { x: stop.x, y: this.baseAltitude, z: stop.z }, radius: 3500, note: 'TO NEXT WAVE ENTRY' };
  }
  afterFlight(_dt: number) {
    const f = this.form, sim = this.sim; if (!f) return;
    const alive = f.list.filter((a) => a.active);
    const allies = sim.allies.filter((a) => a.active);
    const near = alive.some((e) => allies.some((a) => a.pos.distanceTo(e.pos) < 40000 * FT));
    const hit = alive.some((e) => e.hp < e.maxHp - 1e-6);
    if (!f.lead.active || sim.result || (!this.cine && !this.holdSplit) || (!sim.cine && (near || hit))) { this.releaseFormation(); return; }
    const T = sim.time - f.t0, k = f.tight > 0 ? Math.min(1, T / f.tight) : 1, kk = k * k * (3 - 2 * k);
    const lp = _v2.copy(f.p0).addScaledVector(f.v, T);
    for (const a of alive) {
      const st = a.state;
      if (a === f.lead) st.pos.copy(lp);
      else {
        const sl = f.slots.get(a.id) || [0, -10, 120], s0 = f.start.get(a.id) || _v.set(0, 0, 0);
        _v.set(s0.x + (sl[0] - s0.x) * kk, s0.y + (sl[1] - s0.y) * kk, s0.z + (sl[2] - s0.z) * kk).applyQuaternion(f.q);
        st.pos.copy(lp).add(_v);
      }
      st.vel.copy(f.v); st.speed = f.v.length(); st.quat.copy(f.q);
      st.fwd.set(0, 0, -1).applyQuaternion(f.q); st.up.set(0, 1, 0).applyQuaternion(f.q); st.right.set(1, 0, 0).applyQuaternion(f.q);
      st.pitchRate = st.rollRate = st.yawRate = 0; st.ctlPitch = st.ctlRoll = st.ctlYaw = 0; st.g = 1; st.alpha = 0; st.aoa = 0; st.highG = false; st.visPitch = 0;
      a.prevVel.copy(f.v); a.accel.set(0, 0, 0);
    }
  }
  /** 第 43.02 版（除錯面板）：直接看 Cerberus 登場演出。還沒進場 → 清掉場上其他敵機、Cerberus 立刻進場（跳過進場台詞）、馬上切鏡頭 */
  debugCerbCut(): boolean {
    const sim = this.sim;
    if (this.cine && this.cine.name !== 'cerbCut') this.endCine(false);      // 開場動畫播到一半也可以直接跳
    if (!this.story || this.cerbWave < 0 || sim.result || this.cine) return false;
    sim.emit({ type: 'scene', ids: [], clear: true, cut: true });
    if (sim.wave < this.cerbWave) {
      for (const e of sim.enemies) if (e.active) e.alive = false;      // 不經過擊墜（沒有戰果、沒有台詞），直接消失
      for (const k of Object.keys(this.f)) if (/^tl\d+$/.test(k)) this.f[k] = true;
      this.f.intro = true;
      this.spawn(this.cerbWave - 1, true);
      return true;
    }
    if (!this.waveAlive(this.cerbWave).length) return false;
    const os = this.waveCfg(this.cerbWave).onSpawn, cn = os && os.cine;
    if (!cn) return false;
    for (const a of this.waveAlive(this.cerbWave)) a.cineFx = 1e9;
    this.holdSplit = true;
    this.lockFormation(this.waveAlive(this.cerbWave), true);      // 已經散開了：切鏡頭的同一幀排回隊形（畫面正在切換，看不到）
    this.queueCine(String(cn), true);
    return true;
  }

  // ------------------------------------------------------------------ 第 43 版：演出（動畫模式）
  private pendObj: any = null;
  private flushObj() { const o = this.pendObj; this.pendObj = null; if (o) this.objective(o); }
  private cine: { name: string; cfg: any; phase: 'wait' | 'lines' | 'hold'; at: number; t0: number } | null = null;
  /** Cerberus 登場演出還沒演完（含演完後 Spoiler 的那句）：cerbSplit 的台詞先存著，演完再說 */
  private holdSplit = false;
  /** 第 44.39 版：等登場動畫開始才換的配樂（0 = 沒有） */
  private cineMusic = 0;
  private pendSplit: any = null;
  private cineCfg(name: string): any { const c = this.S.cutscenes && this.S.cutscenes[name]; return c && typeof c === 'object' && c.enabled !== false ? c : null; }
  private cineUnits(cfg: any): Aircraft[] {
    if (cfg.target === 'lumen') return this.sim.allies.filter((a) => a.active && (a.isPlayer || !!a.slot));
    return this.cerbWave > 0 ? this.waveAlive(this.cerbWave) : [];
  }
  private queueCine(name: string, now = false) {
    const cfg = this.cineCfg(name), sim = this.sim;
    if (!cfg || this.cine || sim.result) { if (!this.cine) this.flushObj(); this.releaseSplit(); return; }
    const at = cfg.target === 'lumen' || now ? sim.time : Math.max(sim.time, this.waveSpawnT + this.num(cfg, 'prewarmSec', 10));      // now：除錯面板，尾跡靠 GameView 往回補
    this.cine = { name, cfg, phase: 'wait', at, t0: 0 };
  }
  private releaseSplit() {
    this.holdSplit = false;
    const p = this.pendSplit; this.pendSplit = null;
    if (p) this.sim.emit(p);
  }
  private endCine(ok: boolean) {
    const c = this.cine, sim = this.sim; if (!c) return;
    if (this.cineMusic) { this.setMusic(this.cineMusic); this.cineMusic = 0; }      // 動畫沒播就結束（例如那一波已經被打光）：地獄犬的配樂在這時換
    // 第 43.59 版（使用者指定）：暴君（地獄犬中隊）的登場演出最後一格：主角在暴君正前方 45,000 ft（高度不變、機頭對著暴君），僚機在身邊排好隊形；之後不再搬動
    if (c.name === 'cerbCut') {
      const ty = sim.aircraft.find((a) => a.pilot === 'TYRANT' && a.active), pl = sim.player;
      if (ty && pl.alive) {
        const fx = ty.state.fwd.x, fz = ty.state.fwd.z, fl = Math.hypot(fx, fz) || 1, d = 45000 * 0.3048;
        const x = ty.pos.x + (fx / fl) * d, z = ty.pos.z + (fz / fl) * d;
        const head = (Math.atan2(ty.pos.x - x, -(ty.pos.z - z)) * 180 / Math.PI + 360) % 360;
        sim.place(pl, x, pl.pos.y, z, head);
        pl.prevVel.copy(pl.state.vel); pl.state.pitchRate = pl.state.rollRate = pl.state.yawRate = 0; pl.state.stalled = false;
        sim.formUpWingmen();
      }
    }
    this.cine = null; sim.cine = null;
    this.flushObj();
    for (const a of sim.aircraft) if (a.cineFx > sim.time + 4) a.cineFx = sim.time + 4;      // 尾跡再拖 4 秒才停（自然淡掉）
    const after = ok && Array.isArray(c.cfg.after) && c.cfg.after.length ? c.cfg.after : null;
    if (after) this.play({ lines: after, pr: c.cfg.pr ?? 0, delay: this.num(c.cfg, 'afterSec', 3) } as any, { done: () => this.releaseSplit() });
    else this.releaseSplit();
  }
  private cineStep() {
    const c = this.cine, sim = this.sim, T = sim.time; if (!c) return;
    const units = this.cineUnits(c.cfg);
    if (sim.result || !sim.player.alive || !units.length) { this.endCine(false); return; }
    if (sim.cine) sim.cine.target = units;
    if (c.phase === 'wait') {
      if (T < c.at) return;
      c.phase = 'lines'; c.t0 = T;
      if (this.cineMusic) { this.setMusic(this.cineMusic); this.cineMusic = 0; }      // 登場動畫開始：換配樂
      sim.cine = { name: c.name, target: units, logo: String(c.cfg.logo || ''), title: String(c.cfg.title || ''), t0: T, sub: Array.isArray(c.cfg.sub) ? c.cfg.sub.map(String) : [] };
      sim.formUpWingmen();      // 第 43.49 版（使用者指定）：登場演出開始時，僚機在玩家身邊排好隊形
      const toHold = (sec: number) => { if (this.cine === c && c.phase === 'lines') { c.phase = 'hold'; c.at = sim.time + sec; } };
      if (Array.isArray(c.cfg.lines) && c.cfg.lines.length) {
        // Cerberus 隊員說的台詞顯示二號機的呼號；二號機已被擊落就不說
        const c2 = this.waveUnits(this.cerbWave)[1];
        const ids = this.resolve(c.cfg.lines).filter((id) => !(LINE_WHO(id) === 'CB' && !(c2 && c2.active)));
        const names: Record<string, string> = {}; if (c2) for (const id of ids) if (LINE_WHO(id) === 'CB') names[id] = c2.callsign;
        if (ids.length) { const ev: any = { type: 'scene', ids, pr: c.cfg.pr ?? 0, names, force: true, done: () => toHold(c.name === 'cerbCut' ? 5 : this.num(c.cfg, 'returnSec', 2)) }; /* 第 43.59 版（使用者指定）：地獄犬 2 號講完 5 秒動畫結束 */ const ld = this.num(c.cfg, 'linesDelay', 0); if (ld > 0) ev.delay = ld; sim.emit(ev); }      // linesDelay：切鏡頭後幾秒才開始說
        else toHold(this.num(c.cfg, 'returnSec', 2));
      } else toHold(this.num(c.cfg, 'sec', 10));
      return;
    }
    // 第 43.68 版（使用者指定）：拿掉「台詞超過 maxSec 就強制收掉演出」的保險
    if (c.phase === 'hold' && T >= c.at) this.endCine(true);
  }

  // ------------------------------------------------------------------ Tyrant 的階段
  /**
   * 壓抑（held）：Cerberus 進場、隊員還在。解放（free）：隊員剩到腳本的 releaseWhenEscortsLeft 架（預設 0 = 全滅）。
   * 各階段的數值：腳本的 stats（有寫的話），否則取參數調整裡的 AI 群組（tyrantHeld／tyrantFree）。
   */
  released = false;
  private phaseStats(name: 'held' | 'free'): AIGroup {
    const P = (this.S.tyrant && this.S.tyrant[name]) || {};
    const base = AI_GROUPS[P.group] || AI_GROUPS[name === 'held' ? 'tyrantHeld' : 'tyrantFree'];
    return P.stats && typeof P.stats === 'object' ? { ...base, ...P.stats } : base;      // 沒有 stats：直接引用群組物件（參數調整改了立刻生效）
  }
  private escortsLeftToRelease() { return this.num(this.S.tyrant && this.S.tyrant.free, 'releaseWhenEscortsLeft', 0); }
  private restrainTyrant(list: Aircraft[]) {
    const ty = list.find((x) => x.pilot === 'TYRANT');
    if (!ty || !ty.ai) return;
    if (list.length - 1 <= this.escortsLeftToRelease()) { this.releaseTyrant(ty, false); return; }      // 隊員本來就沒幾架：一進場就是解放狀態
    const G = this.phaseStats('held');
    ty.ai.override = G; ty.ai.applyGroup();
    ty.maxHp = ty.def.maxHP * Math.max(0.1, G.hp); ty.hp = ty.maxHp;
  }
  private releaseTyrant(ty: Aircraft, talk = true) {
    if (this.released || !ty.ai) return;
    this.released = true;
    ty.plasma = true;      // 第 41.47 版：解放後改用電漿匿蹤
    const G = this.phaseStats('free'), P = (this.S.tyrant && this.S.tyrant.free) || {};
    ty.ai.override = G; ty.ai.applyGroup();
    const frac = ty.maxHp > 0 ? ty.hp / ty.maxHp : 1;
    ty.maxHp = ty.def.maxHP * Math.max(0.1, G.hp); ty.hp = ty.maxHp * frac;      // 耐久倍率（已受的損傷比例維持）
    if (P.music) this.setMusic(Number(P.music));
    if (talk && this.story && P.enabled !== false) this.play(P);
  }
  damageMul(target: Aircraft): number {
    if (target.pilot !== 'TYRANT' || target.faction !== 'enemy' || this.cerbWave < 0 || this.released) return 1;
    if (this.cerberusAlive() - 1 <= this.escortsLeftToRelease()) return 1;
    const d = this.phaseStats('held').dmgTaken;
    return d !== undefined && isFinite(d) ? d : 0.1;
  }
  /**
   * Tyrant 援護：「閃開，我只幫這一次」。Tyrant 先切進隊員與追擊者之間，再對追擊者（玩家或僚機）開火，逼對方放棄追擊。
   */
  assist(member: Aircraft): boolean {
    const ty = this.tyrant, sim = this.sim, P = (this.S.tyrant && this.S.tyrant.pleas) || {};
    if (!ty || !ty.ai || !member.active) return false;
    const foe = (member.lastHitBy && member.lastHitBy.active && member.lastHitBy.faction === 'ally' ? member.lastHitBy : null)
      || sim.allies.filter((a) => a.active && a.target === member).sort((a, b) => a.pos.distanceToSquared(member.pos) - b.pos.distanceToSquared(member.pos))[0] || null;
    if (!foe) return false;
    const sec = this.num(P, 'assistSec', 20);
    ty.ai.assist = { until: sim.time + sec, member, foe };
    this.pref.set(ty.id, { target: foe, until: sim.time + sec }); ty.ai.retargetTimer = 0;
    return true;
  }
  /** 一般模式（Radio 的求救）也用同一個機率 */
  get assistChance() { return this.num(this.S.tyrant && this.S.tyrant.pleas, 'assistChance', 0.1); }
  /**
   * 劇情指定的優先目標（AI 選目標時先問這裡；回傳 null = 照自己的判斷）。
   * 只是「優先」：目標不在了、離太遠、或自己正被別人打，就回到一般判斷。
   */
  preferTarget(ac: Aircraft): Aircraft | null {
    const sim = this.sim, p = this.pref.get(ac.id);
    if (p) { if (p.until > sim.time && p.target.active) return p.target; this.pref.delete(ac.id); }
    if (!this.story) return null;
    if (ac.faction !== 'enemy' || ac.wave !== this.cerbWave || !this.f.cerbSplit) return null;
    // 正被別人近距離攻擊：先處理眼前的威脅
    if (ac.lastHitBy && ac.lastHitBy.active && sim.time - ac.lastHitTime < 6 && ac.lastHitBy.pos.distanceTo(ac.pos) < 3500) return null;
    const T = (this.S.tyrant && this.S.tyrant.targets) || {};
    const idx = this.waveUnits(this.cerbWave).indexOf(ac);
    const pick = (slots: any) => { if (!Array.isArray(slots)) return null; for (const s of slots) { const a = this.slotAc(String(s)); if (a) return a; } return null; };
    let t: Aircraft | null = null;
    if (ac.pilot === 'TYRANT') t = pick(T.tyrant);
    else if (idx === 1) t = pick(T.c2);
    else if (idx === 2) t = pick(T.c3);
    else if (idx === 3) { const l = Array.isArray(T.c4) ? T.c4 : []; t = pick(this.c4Side ? [...l.slice(1), ...l.slice(0, 1)] : l); }      // 四號：每隔一段時間在兩個目標之間換邊
    if (t && t.pos.distanceTo(ac.pos) > this.num(T, 'maxRangeM', 26000)) return null;
    return t;
  }
  private prefer(ac: Aircraft | null, target: Aircraft | null, sec: number) { if (ac && target) { this.pref.set(ac.id, { target, until: this.sim.time + sec }); if (ac.ai) ac.ai.retargetTimer = 0; } }

  // ------------------------------------------------------------------ 事件
  onDestroyed(victim: Aircraft, killer: Aircraft | null) {
    const sim = this.sim, TY = this.S.tyrant || {};
    if (victim.faction !== 'enemy') return;
    const isCerbWave = victim.wave === this.cerbWave;
    if (isCerbWave) {
      const cur = this.cerberusAlive(), ty = this.tyrant;
      // 隊員剩到指定數量：解放 Tyrant，換成決鬥的配樂
      const released = !!ty && !this.released && cur - 1 <= this.escortsLeftToRelease();
      if (released) { this.muteKill.add(victim.id); this.releaseTyrant(ty!, false); }
      if (ty && this.prevCerb > 2 && cur === 2 && this.story && this.once('s0500')) this.play(TY.escortsTwoLeft && TY.escortsTwoLeft.enabled !== false ? TY.escortsTwoLeft : null);
      this.prevCerb = cur;
      if (!this.story) return;
      if (victim.pilot === 'TYRANT') {
        // Tyrant 被擊墜：遺言
        this.muteKill.add(victim.id);
        const D = TY.death && TY.death.enabled !== false ? TY.death : null;
        // 第 41.10 版：擊落後 5 秒才講，訊號很差（通訊畫面雜訊是平常的 5 倍、聲音斷斷續續）
        this.tyrantDiedAt = this.sim.time;
        this.setMusic(1);      // 第 44.33 版（使用者的 BGM 規格）：暴君被擊落 → 立刻回到 04
        this.play(D, { which: killer && killer.isPlayer ? 'lines' : 'linesAlt', force: true, minDelay: 5, glitch: true });
        return;
      }
      if (ty) {
        if (released && this.once('soloTyrant')) {
          const P = TY.free || {};
          if (P.enabled !== false) this.play(P);
        } else if (!released && this.once('headFalls')) this.play(TY.escortDown && TY.escortDown.enabled !== false ? TY.escortDown : null);
      }
      return;
    }
    if (!this.story) return;
    // ---- 第一波：第一架擊墜
    if (victim.wave === 1 && this.f.w1First === undefined) {
      this.f.w1First = true;
      this.ctx = { killer };
      if (this.play(this.beat('w1FirstKill'), { which: killer && killer.slot === 'wing2' ? 'linesAlt' : 'lines' })) this.muteKill.add(victim.id);
    }
    // ---- 一波清空
    if (this.waveAlive(victim.wave).length === 0 && victim.wave === sim.wave && sim.wave < sim.roster.waves.length) {
      this.muteKill.add(victim.id);
      this.waveClearT = sim.time; this.cruiseAt = sim.time + 20;
      const cfg = this.waveCfg(victim.wave), next = sim.wave + 1;
      this.ctx = {};
      this.play(next === this.cerbWave && cfg.onClearBeforeTyrant ? cfg.onClearBeforeTyrant : cfg.onClear || null);
    }
  }
  onMissileEnd(m: any) {
    if (!this.story || m.outcome !== 'decoyed') return;
    const pl = this.sim.player;
    if (m.owner === pl && this.once('r02')) this.play(this.beat('firstDecoyed'));                                        // 玩家的飛彈第一次被熱焰彈誘開
    else if (m.owner.pilot === 'TYRANT' && m.firstTarget === pl && this.once('r05')) this.play(this.beat('dodgedTyrant'));   // 玩家用熱焰彈甩掉 Tyrant 的飛彈
  }
  onDamage(target: Aircraft, source: Aircraft | null) {
    if (!this.story || !target.alive) return;
    const sim = this.sim, pl = sim.player;
    if (target.pilot === 'TYRANT' && source === pl) {
      if (this.once('tyFirstHit')) this.play(this.beat('tyFirstHit'));
      const h = this.beat('tyHurt');
      if (h && target.damagePct >= this.num(h, 'damagePct', 60) && this.once('tyHurt2')) this.play(h);
    }
    // Cerberus 隊員求救
    const P = (this.S.tyrant && this.S.tyrant.pleas) || {};
    if (target.wave === this.cerbWave && target.pilot !== 'TYRANT' && this.tyrant && source && source.faction === 'ally' && target.damagePct > this.num(P, 'damagePct', 30)) this.plea(target);
  }
  private plea(member: Aircraft) {
    const sim = this.sim, P = (this.S.tyrant && this.S.tyrant.pleas) || {};
    if (P.enabled === false) return;
    if (this.pleas >= this.num(P, 'max', 2) || sim.time - this.lastPlea < this.num(P, 'cooldownSec', 25) || !this.tyrant || !member.active) return;
    const isC4 = this.waveUnits(this.cerbWave).indexOf(member) === 3;
    const pc4 = Array.isArray(P.pairC4) ? P.pairC4 : null, pot = Array.isArray(P.pairOther) ? P.pairOther : null;
    const useC4 = isC4 && !this.f.plea4 ? true : !this.f.plea2 ? false : !this.f.plea4 ? true : null;
    if (useC4 === null) return;
    const pair = (useC4 ? pc4 : pot);
    if (!pair || !pair.length) return;
    this.f[useC4 ? 'plea4' : 'plea2'] = true;
    this.pleas++; this.lastPlea = sim.time;
    const ids = lineIds(pair);
    // 機率：Tyrant 出手（「閃開，我只幫這一次」）；其餘照舊冷回
    const help = Math.random() < this.num(P, 'assistChance', 0.1) && this.assist(member);
    if (help && P.assistLine) ids[ids.length - 1] = lineIds(P.assistLine)[0] || ids[ids.length - 1];
    sim.emit({ type: 'scene', ids, pr: this.num(P, 'pr', 2), names: { [ids[0]]: member.callsign }, ok: () => member.active });      // 還沒輪到這句隊員就被擊落：整組不播
    // 「把他拖住」：Tyrant 若位置允許，趁機切向玩家
    if (!help && useC4) this.prefer(this.tyrant, sim.player, this.num(P, 'baitSec', 20));
  }
  onResult(result: 'victory' | 'defeat', reason: string) {
    const R = this.S.result || {};
    this.setMusic(this.num(R, 'music', 5));
    if (!this.story) return;
    this.ctx = {};
    const b = result === 'victory' ? R.victory : reason.indexOf('脫離') >= 0 ? R.abort : R.defeat;
    // 第 41.10 版：戰鬥結束後先安靜 5 秒，才開始講結尾的台詞（腳本設定的延遲比 5 秒長就照腳本）
    // Tyrant 剛被擊落（遺言 5 秒後才開始）：結尾台詞排在遺言之後，不清掉佇列
    const tyDeath = this.sim.time - this.tyrantDiedAt < 1;
    this.play(b && b.enabled !== false ? b : null, tyDeath ? { minDelay: 5.4 } : { clear: true, minDelay: 5 });
  }

  // ------------------------------------------------------------------ 每一步
  update(dt: number) {
    const sim = this.sim, pl = sim.player, T = sim.time;
    const ms = (this.S.music && this.S.music.start) || { cue: 1, delay: 0 };
    if (this.music === 0 && T >= this.num(ms, 'delay', 0)) this.setMusic(this.num(ms, 'cue', 1));
    const pm = this.pendMusic;
    if (pm && this.music !== 0) {
      // 第 44.37 版（使用者指定）：這一波任一架敵機的方框出現在 HUD 上（和 HUD 畫框同一個距離）才換成戰鬥曲。
      //   拿掉原本的「12 公里內、或敵機已經以玩家為目標、或進場 150 秒」（敵機一進場就以玩家為目標，戰鬥曲提早響）
      if (anyInHud(pl, pm.list)) { this.pendMusic = null; this.setMusic(pm.cue); }
      else if (!pm.list.some((e) => e.active)) this.pendMusic = null;
    }
    if (sim.result) return;
    if (this.cruiseAt > 0 && T >= this.cruiseAt) this.setMusic(1);
    if (!this.story) {
      // 舊規則的波次：配樂照腳本各波的 music；Tyrant 那一波進場時進入壓抑階段
      for (let w = 2; w <= sim.wave; w++) { const m = Number(this.waveCfg(w).music); if (m && this.once('nsMusic' + w)) this.setMusic(m); }
      if (this.cerbWave > 0 && sim.wave >= this.cerbWave && this.once('nsCerb')) { this.prevCerb = this.cerberusAlive(); this.restrainTyrant(this.waveUnits(this.cerbWave)); }
      return;
    }
    // ================= 第 43 版：開場動畫、演出
    if (this.introSec > 0 && this.once('intro')) {
      const lu = this.cineUnits(this.cineCfg('intro'));
      for (const a of lu) a.cineFx = 1e9;
      this.lockFormation(lu, true);      // 第 43.05 版：開場動畫的 10 秒內 Lumen 維持編隊、照出擊航向直飛
      this.queueCine('intro');
    }
    this.cineStep();
    // ================= 時間軸（開場的台詞等）
    const TL = Array.isArray(this.S.timeline) ? this.S.timeline : [];
    TL.forEach((e: any, i: number) => {
      if (!e || e.enabled === false || this.f['tl' + i]) return;
      const bw = Number(e.beforeWave);
      if (isFinite(bw) && sim.wave >= bw) { this.f['tl' + i] = true; return; }      // 那一波已經進場：錯過時機就不播
      if (T >= this.num(e, 'at', 0) + this.introSec) { this.f['tl' + i] = true; this.ctx = {}; this.play(e); }
    });
    // ================= 第一波
    if (sim.wave === 0) { if (T >= sim.firstWaveDelay) this.spawn(0); return; }
    // ================= 波次推進：上一波清空後休息（腳本 waves.rest）；不做「超時接波」，不會有新舊兩波同時湧入
    if (sim.wave < sim.roster.waves.length && this.waveAlive(sim.wave).length === 0) {
      if (this.waveClearT < 0) { this.waveClearT = T; this.cruiseAt = T + 20; }
      const R = (this.S.waves && this.S.waves.rest) || {};
      const fast = this.waveClearT - this.waveSpawnT < this.num(R, 'fastIfClearedWithin', 70);
      if (T - this.waveClearT >= (fast ? this.num(R, 'fast', 6) : this.num(R, 'slow', 9))) this.spawn(sim.wave);
    }
    const near = (list: Aircraft[], a: Aircraft) => list.reduce((m, h) => Math.min(m, h.pos.distanceTo(a.pos)), 1e9);
    const allies = sim.allies.filter((a) => a.active);
    this.ctx = {};

    // ================= 第一波
    const w1 = this.waveAlive(1);
    if (w1.length && this.cerbWave !== 1) {
      const d = near(w1, pl);
      let b = this.beat('w1Near');
      // 第 43.28 版（使用者：接戰距離太近才開始演出，後燃器全開衝過去已經開打了，NPC 還在確認目標）：
      //   接近前的台詞提早說（腳本 rangeFt 放大），而且已經接戰（我方 6 km 內、或雙方有飛彈在飛）就不說／不再說下去
      const fresh = () => !this.engagedWith(this.waveAlive(1), 6000);
      if (b && d < this.num(b, 'rangeFt', 38000) * FT && this.needOk(b.need) && this.once('s0102')) this.play(b, { ok: fresh });
      b = this.beat('w1Hostile');
      const hostile = w1.some((e) => e.weapons.locks.some((l) => l.target.faction === 'ally')) || sim.missiles.some((m) => m.owner.faction === 'enemy');
      if (b && (hostile || d < this.num(b, 'rangeFt', 30000) * FT) && this.once('s0103')) this.play(b, { ok: fresh });
      // Su-35 咬住任一僚機
      b = this.beat('w1Su35Tail');
      if (b && !this.f.s0105 && this.needOk(b.need) && w1.some((e) => e.def.id === 'Su-35' && e.target && e.target.faction === 'ally' && !e.target.isPlayer && this.onTail(e, e.target, this.num(b, 'rangeM', 1800))) && this.once('s0105')) this.play(b);
      b = this.beat('w1LastOne');
      if (b && w1.length === 1 && T - this.waveSpawnT > this.num(b, 'afterSec', 25) && d < this.num(b, 'rangeM', 12000) && this.needOk(b.need) && this.once('s0106')) {
        this.ctx = { target: w1[0] };
        this.play(b, { which: this.cond('targetSlow') ? 'lines' : 'linesAlt' });
      }
    }
    // ================= 第二波
    const w2 = this.cerbWave === 2 ? [] : this.waveAlive(2);
    if (w2.length) {
      const d = near(w2, pl);
      let b = this.beat('w2Near');
      if (b && d < this.num(b, 'rangeFt', 60000) * FT && this.needOk(b.need) && this.once('s0202')) this.play(b, { ok: () => !this.engagedWith(this.waveAlive(2), 6000) });
      b = this.beat('w2Engaged');
      const engaged = b ? w2.filter((e) => e.target && e.pos.distanceTo(e.target.pos) < this.num(b, 'rangeM', 9000)) : [];
      if (b && engaged.length && !this.f.s0203) {
        const el = this.hold('w2eng', true, dt);
        const split = new Set(engaged.map((e) => e.target!.id)).size >= 2;
        if (this.needOk(b.need)) {
          if (split && el > this.num(b, 'splitSec', 4) && this.once('s0203')) this.play(b);
          else if (el > this.num(b, 'sec', 18) && this.once('s0203')) this.play(b, { which: 'linesAlt' });
        }
      }
      // 玩家同時被兩個方向接戰
      b = this.beat('w2Pincer');
      const onPl = b ? w2.filter((e) => e.target === pl && e.pos.distanceTo(pl.pos) < this.num(b, 'rangeM', 5000)) : [];
      if (b && onPl.length >= 2 && this.needOk(b.need) && !this.f.s0204) {
        const a = _v.subVectors(onPl[0].pos, pl.pos).normalize(), c = _v2.subVectors(onPl[1].pos, pl.pos).normalize();
        if (a.dot(c) < 0.5 && this.once('s0204')) this.play(b);
      }
      // 第 43 版：Vesper 被逼著一直轉、速度掉下來 → King 去解圍（取代舊的 w2KingPinned）
      b = this.beat('w2VesperPinned');
      const vesper = this.wing('wing3'), kingA = this.wing('wing2');
      if (b && vesper && !this.f.s0205) {
        const foe = w2.find((e) => e.target === vesper && e.pos.distanceTo(vesper.pos) < this.num(b, 'rangeM', 2200));
        if (this.hold('vesTurn', !!foe && vesper.state.speed < cornerSpeed(vesper.def) * 0.9, dt) > this.num(b, 'sec', 12) && this.once('s0205')) {
          this.play(b, { extra: kingA ? b.linesKing : [] });
          if (kingA && !sim.wingOrdered) this.prefer(kingA, foe!, this.num(b, 'assistSec', 25));
        }
      }
    }
    // ================= Cerberus
    const ty = this.tyrant;
    if (this.cerbWave > 0 && sim.wave >= this.cerbWave) {
      const cb = this.waveAlive(this.cerbWave);
      const dMin = cb.length ? Math.min(...cb.map((e) => near(allies, e))) : 1e9;
      // 進入實際交戰距離才開始分工（遠距離只是接近，不會在 90,000 ft 外就喊「咬住他」）
      const bs = this.beat('cerbSplit');
      if (!this.f.cerbSplit && dMin < this.num(bs || this.S.beats && this.S.beats.cerbSplit, 'rangeFt', 35000) * FT) {
        this.f.cerbSplit = true;
        for (const e of cb) if (e.ai) e.ai.retargetTimer = 0;
        if (ty && bs) {
          // Cerberus 隊員說的台詞顯示二號機的呼號；二號機已被擊落就不說
          const c2 = this.waveUnits(this.cerbWave)[1];
          const ids = this.resolve(bs.lines).filter((id) => !(LINE_WHO(id) === 'CB' && !(c2 && c2.active)));
          const names: Record<string, string> = {}; if (c2) for (const id of ids) if (LINE_WHO(id) === 'CB') names[id] = c2.callsign;
          if (ids.length) { const ev = { type: 'scene', ids, pr: bs.pr ?? 0, names }; if (this.holdSplit) this.pendSplit = ev; else sim.emit(ev); }
        }
      }
      if (this.f.cerbSplit) {
        this.c4Flip += dt; if (this.c4Flip > this.num(this.S.tyrant && this.S.tyrant.targets, 'c4SwapSec', 14)) { this.c4Flip = 0; this.c4Side = 1 - this.c4Side; }
        const el = this.hold('cerbEng', true, dt);
        const king = this.wing('wing2');
        let b = this.beat('cerbOnKing');
        if (b && king && el > this.num(b, 'afterSec', 6) && cb.some((e) => e.pilot !== 'TYRANT' && e.target === king && e.pos.distanceTo(king.pos) < this.num(b, 'rangeM', 8000)) && this.once('s0306')) this.play(b);
        // 「他們放過了容易打的目標」：只有某架 Su-47 的目標確實不是離它最近的 Joker 才說
        b = this.beat('cerbOddTarget');
        if (b && el > this.num(b, 'afterSec', 14) && this.needOk(b.need) && !this.f.s0307) {
          const odd = cb.some((e) => e.pilot !== 'TYRANT' && e.target && e.target.active && allies.some((a) => a !== e.target && a.pos.distanceTo(e.pos) < e.target!.pos.distanceTo(e.pos) * 0.7));
          if (odd && this.once('s0307')) this.play(b);
        }
      }
      if (ty && pl.alive) {
        const s = pl.state, dTy = ty.pos.distanceTo(pl.pos);
        const bt = this.beat('tyOnTail');
        const tyOnTail = ty.target === pl && this.onTail(ty, pl, this.num(bt || this.S.beats.tyOnTail, 'rangeM', 1600));
        const bp = this.beat('plOnTyTail');
        const plOnTail = this.onTail(pl, ty, this.num(bp || this.S.beats.plOnTyTail, 'rangeM', 1800));
        // Tyrant 咬尾：第一次說 lines，之後每隔 repeatSec 輪流說 linesRepeat
        const tail = this.hold('tyTail', tyOnTail, dt);
        if (tyOnTail) this.t.tyTailAt = T;
        if (bt && tail > this.num(bt, 'sec', 2) && (this.t.tyLkAt === undefined || T - this.t.tyLkAt > this.num(bt, 'repeatSec', 100))) {
          if (!this.f.tyLk) this.play(bt);
          else { const rep = Array.isArray(bt.linesRepeat) && bt.linesRepeat.length ? bt.linesRepeat : bt.lines || []; const n = (this.t.tyLkN = (this.t.tyLkN || 0) + 1); this.play({ ...bt, lines: [rep[(n - 1) % rep.length]] }); }
          this.f.tyLk = true; this.t.tyLkAt = T;
        }
        let b = this.beat('tyOnTailLong');
        if (b && tail > this.num(b, 'sec', 4) && this.needOk(b.need) && this.once('s0407')) this.play(b, { which: this.cond('playerSlow') ? 'lines' : 'linesAlt' });
        // 玩家在 Tyrant 附近持續 High-G，速度明顯掉下來
        b = this.beat('plHighGBleed');
        if (b && s.highG && dTy < this.num(b, 'rangeM', 2500)) {
          if (!this.t.hg) this.hgStartSpeed = s.speed;
          if (this.hold('hg', true, dt) > this.num(b, 'sec', 1.5) && s.speed < this.hgStartSpeed * (1 - this.num(b, 'speedDrop', 0.2)) && this.once('s0404')) this.play(b, { mute: 'bleed' });
        } else this.t.hg = 0;
        // 玩家咬住 Tyrant 但還沒鎖定
        const locked = pl.weapons.locks.some((l) => l.target === ty && l.locked);
        if (bp && this.hold('plTail', plOnTail && !locked, dt) > this.num(bp, 'sec', 3) && this.once('s0405')) this.play(bp);
        // 短時間內從被咬尾反轉成咬住 Tyrant
        b = this.beat('plReversal');
        if (b && plOnTail && this.t.tyTailAt !== undefined && T - this.t.tyTailAt < this.num(b, 'withinSec', 5) && T - this.t.tyTailAt > 0.5 && this.once('s0406')) this.play(b);
        // Tyrant 加一架 Su-47 從不同方向接戰玩家 → Vesper 處理外側那架
        b = this.beat('tyAndSu47');
        const vesper = this.wing('wing3');
        if (b && vesper && !this.f.s0408 && ty.target === pl && dTy < this.num(b, 'rangeM', 5000)) {
          const other = this.waveAlive(this.cerbWave).find((e) => e !== ty && e.target === pl && e.pos.distanceTo(pl.pos) < this.num(b, 'rangeM', 5000));
          if (other && this.needOk(b.need) && this.once('s0408')) { this.play(b); if (!sim.wingOrdered) this.prefer(vesper, other, this.num(b, 'assistSec', 25)); }
        }
        // Tyrant 做出失速後機動，King 看在眼裡
        b = this.beat('tyPSM');
        const king = this.wing('wing2');
        if (b && king && ty.state.psm === 'active' && ty.pos.distanceTo(king.pos) < this.num(b, 'rangeM', 6000) && this.once('s0409')) this.play(b);
        // 第 43 版：Tyrant 解放後第一次進入電漿匿蹤
        b = this.beat('tyPlasma');
        if (b && this.released && ty.plasmaOn && this.once('tyPlasma')) this.play(b);
        // 四號被玩家鎖住超過一段時間：求救
        const c4 = this.waveUnits(this.cerbWave)[3];
        const P = (this.S.tyrant && this.S.tyrant.pleas) || {};
        if (c4 && c4.active && this.hold('c4lock', pl.target === c4 && pl.weapons.locks.some((l) => l.target === c4 && l.locked), dt) > this.num(P, 'lockSec', 3)) this.plea(c4);
      }
    }
  }
}
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
const LINE_WHO = (id: string) => ((linesJsonForWho as any)[id] || {}).w as string | undefined;
