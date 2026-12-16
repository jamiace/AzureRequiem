import { MIST_STATE, AIRCRAFT_MIST } from '../render/aircraftMist';
import { openWeaponPicker, weaponPickItems, pickerBusy } from './WeaponPicker';
import { spawnTestUavs, detonateTestUavs, testUavCount } from '../game/DebugUav';
import { loadExtraModels } from '../render/GltfModels';
import type { Sim } from '../game/Sim';
import type { InputManager } from '../input/Input';
import { AI_STATE_LABEL } from '../ai/AIController';
import { toKmh, DEG, headingOf } from '../core/math';

/** DebugPanel：開發用即時監看（` 鍵開關）。顯示位置、速度、AI 狀態、武器狀態與手把原始輸入。 */
export class DebugPanel {
  el = document.getElementById('debug')!;
  private text = document.createElement('span');
  private acc = 0;
  visible = false;
  timeScale = 1;
  /** 47.04 測試用：> 0 時每幀固定前進這麼多秒（截圖讀像素讓幀變慢時，模擬與特效仍照 60 fps 的每幀步長） */
  fixedDt = 0;
  onKillTarget: (() => void) | null = null;
  onAutopilot: (() => boolean) | null = null;
  /** 第 44.04 版：記憶體統計 */
  onMemCensus: (() => void) | null = null;
  /** 第 43.76 版：鏡頭追蹤 ANZU／暴君 */
  bossCam = false;
  /** 第 43.02 版：直接看第一關的 Cerberus 登場演出 */
  onCerbCut: (() => boolean) | null = null;
  /** 第 43.09 版：直接看第二關的 ANZU 登場演出 */
  onAnzuCut: (() => boolean) | null = null;
  /** 第 43.26 版：開關「雲的光線」面板 */
  onCloudLight: (() => void) | null = null;
  onCloudPerf: (() => void) | null = null;
  /** 第 44.93 版：鏡頭導演（墜機動畫）；回傳是否開成功 */
  onCamDirector: (() => boolean) | null = null;
  onFxViewer: (() => void) | null = null;
  /** 第 44.11 版：解放 60 FPS 上限；回傳切換後是否已解放 */
  onUncapFps: (() => boolean) | null = null;

  constructor(private getSim: () => Sim | null, private input: InputManager) {
    const row = document.createElement('div');
    row.className = 'debug-actions';
    const btn = (label: string, fn: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = fn; row.append(b); return b; };
    const god = btn('無敵：關', () => { const s = this.getSim(); if (s) { s.godMode = !s.godMode; god.textContent = '無敵：' + (s.godMode ? '開' : '關'); } });
    // 第 44.18 版（使用者指定）：世界的速度 1/1000～3 倍（滑桿是對數刻度；模擬、特效、海浪、雨都跟著變慢，鏡頭與操作照常）
    {
      const wrap = document.createElement('label'); wrap.style.cssText = 'display:inline-flex;align-items:center;gap:6px;margin:2px 4px';
      const lab = document.createElement('span');
      const rg = document.createElement('input'); rg.type = 'range'; rg.min = '-3'; rg.max = String(Math.log10(3)); rg.step = '0.01'; rg.value = '0'; rg.style.width = '160px';
      rg.setAttribute('aria-label', '世界速度');
      const fmt = (v: number) => v >= 1 ? '×' + v.toFixed(2).replace(/\.?0+$/, '') : '×1/' + Math.round(1 / v);
      const set = (v: number) => { this.timeScale = Math.min(3, Math.max(0.001, v)); lab.textContent = '世界速度 ' + fmt(this.timeScale); };
      rg.oninput = () => { let v = Math.pow(10, Number(rg.value)); if (Math.abs(Number(rg.value)) < 0.03) { v = 1; } set(v); };      // 靠近 1 倍時吸附到 1
      const one = document.createElement('button'); one.type = 'button'; one.textContent = '×1'; one.onclick = () => { rg.value = '0'; set(1); };
      for (const ev of ['keydown', 'keyup'] as const) rg.addEventListener(ev, (e) => e.stopPropagation());
      set(1); wrap.append(lab, rg, one); row.append(wrap);
    }
    btn('擊墜目前目標', () => this.onKillTarget && this.onKillTarget());
    // 第 44.24 版（使用者指定）：更換玩家身上的兵裝（只改這一場，不寫回編成）
    for (const slot of ['std', 'sp1', 'sp2'] as const) btn('更換兵裝 ' + slot.toUpperCase(), () => {
      const sim = this.getSim(); if (!sim || !sim.player || pickerBusy()) return;
      const pl: any = sim.player, lo = pl.loadout || {}, d = pl.def;
      const ids: (string | null)[] = slot === 'std' ? d.standardMissiles.allowed.slice()
        : [null, ...d.specialWeaponSlots.allowed.filter((id: string) => id !== (slot === 'sp1' ? lo.sp2 : lo.sp1))];
      openWeaponPicker({ title: `更換兵裝（除錯）｜${slot.toUpperCase()}`, items: weaponPickItems(ids), current: lo[slot] ?? null,
        onPick: (id) => { if (slot === 'std' && !id) return; this.swapWeapon(slot, id); this.flash = `${slot.toUpperCase()} → ${id || '不掛載'}`; this.flashT = 4; } });
    });
    const stingrayStage = document.createElement('select');
    stingrayStage.setAttribute('aria-label', 'Stingray 階段');
    const stages = [
      ['', 'Stingray 階段'], ['search', '搜尋'], ['reveal', '現身'],
      ['1', '戰鬥 I'], ['2', '戰鬥 II'], ['3', '戰鬥 III'], ['4', '戰鬥 IV'], ['end', '擊毀演出'],
    ] as const;
    for (const [value, label] of stages) stingrayStage.add(new Option(label, value));
    stingrayStage.onchange = () => {
      const value = stingrayStage.value;
      stingrayStage.value = '';
      if (value === 'search' || value === 'reveal' || value === 'end') this.getSim()?.s2?.debugStage(value);
      else if (value) this.getSim()?.s2?.debugStage(Number(value) as 1 | 2 | 3 | 4);
      if (value && this.getSim()?.s2) this.setVisible(false);      // 第 43.07 版：跳到指定階段後一樣關掉除錯面板
    };
    row.append(stingrayStage);
    const ac = btn('觀看 ANZU 動畫', () => { const ok = !!this.onAnzuCut && this.onAnzuCut(); if (ok) this.setVisible(false); ac.textContent = ok ? '觀看 ANZU 動畫' : '觀看 ANZU 動畫（無法播放）'; });
    const cc = btn('觀看 Cerberus 動畫', () => { const ok = !!this.onCerbCut && this.onCerbCut(); if (ok) this.setVisible(false);      // 第 43.07 版：開始播就把除錯面板關掉
      cc.textContent = ok ? '觀看 Cerberus 動畫' : '觀看 Cerberus 動畫（無法播放：這份編成沒有 Tyrant）'; });
    const mc = btn('記憶體統計（下載 JSON）', () => { mc.textContent = '統計中…（畫面會停幾秒）'; setTimeout(() => { try { this.onMemCensus?.(); } finally { mc.textContent = '記憶體統計（下載 JSON）'; } }, 50); });      // 第 44.04 版
    const bc = btn('鏡頭追蹤 ANZU／暴君：關', () => { this.bossCam = !this.bossCam; bc.textContent = '鏡頭追蹤 ANZU／暴君：' + (this.bossCam ? '開' : '關'); });      // 第 43.76 版：像一直按住追蹤鍵看著它；不影響瞄準與飛行
    const ap = btn('自動駕駛：關', () => { if (this.onAutopilot) ap.textContent = '自動駕駛：' + (this.onAutopilot() ? '開' : '關'); });
    btn('雲的光線（F8）', () => this.onCloudLight && this.onCloudLight());
    btn('雲的效能（F9）', () => this.onCloudPerf && this.onCloudPerf());
    const cdb = btn('鏡頭導演（ANZU 墜機動畫）', () => { const ok = !!this.onCamDirector && this.onCamDirector(); if (ok) this.setVisible(false); else cdb.textContent = '鏡頭導演（只能在第二關使用）'; });      // 第 44.93 版
    btn('特效瀏覽器', () => { this.onFxViewer && this.onFxViewer(); this.setVisible(false); });      // 第 44.27 版
    // 第 44.18 版（使用者指定）：測試武器用的 UAV：前方 3,000 ft、半徑 1,500 ft 內亂飛；可以一起自爆（一般／MPBM）
    btn('生成 8 架測試 UAV（前方 3,000 ft）', () => { const s = this.getSim(); if (!s) return; void loadExtraModels().then(() => { const n = spawnTestUavs(s); this.flash = `已生成 ${n} 架測試 UAV`; this.flashT = 4; }); });
    btn('測試 UAV 自爆（一般）', () => { const s = this.getSim(); if (s) detonateTestUavs(s, 'normal'); });
    btn('測試 UAV 自爆（MPBM）', () => { const s = this.getSim(); if (s) detonateTestUavs(s, 'mpbm'); });
    const fc = btn('FPS 上限：60', () => { if (this.onUncapFps) fc.textContent = 'FPS 上限：' + (this.onUncapFps() ? '解放（跟螢幕更新率）' : '60'); });
    btn('關閉', () => this.toggle()).classList.add('ui-close');      // 第 44.24 版（使用者指定）：關閉按鈕用醒目的顏色
    this.el.append(row, this.text);
  }
  private flash = ''; private flashT = 0;
  toggle() { this.setVisible(!this.visible); }
  setVisible(visible: boolean) { this.visible = visible; this.el.hidden = !visible; }

  /** 換掉玩家一個兵裝槽：重建兵裝系統；沒換的槽位保留剩餘彈數與冷卻，機砲彈數、無限機砲照舊，選中的槽位盡量不變 */
  private swapWeapon(slot: 'std' | 'sp1' | 'sp2', id: string | null) {
    const sim = this.getSim(); if (!sim) return;
    const pl: any = sim.player, old = pl.weapons;
    pl.loadout = { ...pl.loadout, [slot]: id };
    const WS = old.constructor as any, ws = new WS(pl, pl.loadout);
    ws.infiniteGun = old.infiniteGun; ws.gunAmmo = old.gunAmmo;
    for (const s of ws.slots) { const o = old.slots.find((x: any) => x.kind === s.kind); if (o && o.def.id === s.def.id) { s.ammo = o.ammo; s.rails = o.rails.slice(); } }
    const selKind = old.current ? old.current.kind : 'std', si = ws.slots.findIndex((x: any) => x.kind === (selKind === slot && !id ? 'std' : selKind));
    ws.selected = Math.max(0, si);
    pl.weapons = ws;
  }
  update(dt: number, fps: number, mode: string) {
    if (!this.visible) return;
    this.acc += dt;
    if (this.acc < 0.2) return;
    this.acc = 0;
    const sim = this.getSim();
    const L: string[] = [];
    L.push(`FPS ${fps.toFixed(0)}  mode ${mode}  timeScale ${this.timeScale}  測試 UAV ${testUavCount()}`);
    if (this.flashT > 0) { this.flashT -= 0.2; L.push(this.flash); }
    { const m = MIST_STATE;      // 第 44.24 版：機身雲霧（在雲裡飛機看起來沒被雲影響時，看這一行是哪一段沒接上）
      L.push(m.mode === 'vol' ? `機身雲霧 體積雲  雲深度圖 ${m.dv ? '有' : '無'}  位置探針 ${m.probe ? '有' : '無'}  霧量 ${m.inCloud.toFixed(2)}  雲濃度 ${m.dens.toFixed(2)}  陽光剩 ${m.sunT.toFixed(2)}  gain ${AIRCRAFT_MIST.uMistGain.value} base ${AIRCRAFT_MIST.uMistBase.value} even ${AIRCRAFT_MIST.uMistEven.value} bright ${AIRCRAFT_MIST.uMistBright.value}`
        : m.mode === 'classic' ? `機身雲霧 一般立體雲  濃度 ${m.classicDens.toFixed(2)}` : '機身雲霧 無（這一幀沒有套用）'); }
    const f = this.input.frame;
    L.push(`INPUT pitch ${f.pitch.toFixed(2)} roll ${f.roll.toFixed(2)} yaw ${f.yaw} thr ${f.throttle.toFixed(2)} brk ${f.brake.toFixed(2)} highG ${f.highG ? 1 : 0} level ${f.autoLevel ? 1 : 0} psm ${f.psm ? 1 : 0} track ${f.trackHeld ? 1 : 0}`);
    const gp = this.input.pad();
    if (gp) {
      L.push(`PAD ${gp.id.slice(0, 50)} [${gp.mapping || 'non-standard'}]`);
      L.push(`  axes ${Array.from(gp.axes).map((a) => a.toFixed(2)).join(' ')}`);
      L.push(`  btns ${gp.buttons.map((b, i) => (b.pressed || b.value > 0.05 ? `${i}:${b.value.toFixed(1)}` : '')).filter(Boolean).join(' ') || '-'}`);
    } else L.push('PAD (none)');
    if (sim) {
      const p = sim.player, s = p.state;
      L.push('');
      L.push(`T ${sim.time.toFixed(1)}s  wave ${sim.wave}  wave2 ${sim.wave2Spawned}  missiles ${sim.missiles.length} bullets ${sim.bullets.length} flares ${sim.flares.length}  result ${sim.result || '-'}  god ${sim.godMode}`);
      L.push(`PLAYER pos ${s.pos.x.toFixed(0)}, ${s.pos.y.toFixed(0)}, ${s.pos.z.toFixed(0)}  spd ${toKmh(s.speed).toFixed(0)} km/h  hdg ${headingOf(s.fwd).toFixed(0)}  pitch ${(s.pitchAngle / DEG).toFixed(0)} roll ${(s.bank / DEG).toFixed(0)}`);
      L.push(`  G ${s.g.toFixed(1)}  AoA ${(s.aoa / DEG).toFixed(1)}  rates p ${(s.pitchRate / DEG).toFixed(0)} r ${(s.rollRate / DEG).toFixed(0)} y ${(s.yawRate / DEG).toFixed(0)} °/s  thr ${s.throttle.toFixed(2)} AB ${s.afterburner ? 1 : 0}  stall ${s.stalled ? 1 : 0}  highG ${s.highG ? 1 : 0}  psm ${s.psm} cd ${s.psmCooldown.toFixed(1)}  sweep ${s.sweep.toFixed(2)}`);
      L.push(`  α ${(s.alpha / DEG).toFixed(1)}°  航跡 ${(s.pathRate / DEG).toFixed(0)}°/s  High-G ${s.hgPhase} ${s.hgGain.toFixed(2)}  PSM ${s.psm} ${(s.psmAngle / DEG).toFixed(0)}°  ${s.stalled ? '失控' : s.stallWarn ? '失速警告' : ''}`);
      const w = p.weapons;
      L.push(`  weapon ${w.current.def.name} ready ${w.readyRails()}  locks ${w.locks.map((l) => `${l.target.callsign}:${(l.progress * 100).toFixed(0)}%`).join(' ') || '-'}  incoming ${p.incoming.length} lockedBy ${p.lockedBy}`);
      L.push('');
      L.push('ID CALLSIGN   TYPE     HP   SPD   ALT   AI         TARGET     WPN(ammo)       GUN  FLR  K');
      for (const a of sim.aircraft) {
        const st = !a.spawned ? '未進場' : !a.alive ? '擊墜' : a.isPlayer ? '玩家' : AI_STATE_LABEL[a.ai!.state] + (a.ai!.note ? '/' + a.ai!.note : '');
        const wp = a.weapons.slots.map((x, i) => `${i === a.weapons.selected ? '*' : ''}${x.def.name}:${x.ammo}`).join(' ');
        L.push(`${String(a.id).padStart(2)} ${a.callsign.padEnd(10)} ${a.def.shortName.padEnd(8)} ${a.hp.toFixed(0).padStart(3)} ${toKmh(a.state.speed).toFixed(0).padStart(5)} ${a.pos.y.toFixed(0).padStart(5)}  ${st.padEnd(9)} ${(a.target ? a.target.callsign : '-').padEnd(10)} ${wp.padEnd(15)} ${String(a.weapons.gunAmmo).padStart(4)} ${String(a.flares).padStart(3)} ${a.stats.kills}`);
      }
    }
    this.text.textContent = L.join('\n');
  }
}
