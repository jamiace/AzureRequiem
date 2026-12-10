import { SW_IDS, SW_SPECS } from '../data/specialWeapons';
import { spawnTestUavs, testUavCount } from '../game/DebugUav';
import { loadExtraModels } from '../render/GltfModels';
import type { Sim } from '../game/Sim';

/**
 * 第 44.27 版（使用者提議：特效瀏覽器）：在遊戲裡、用遊戲本身的畫面（同樣的光線、雲、海、後製）挑一款特殊兵裝直接播放。
 *   不是另外做一個簡化的場景：畫出來的就是實際遊戲裡看到的。
 *   - 點兵裝名稱：從玩家機發射（不耗彈、不看冷卻）。需要目標的兵裝會自動在前方生成測試 UAV。
 *   - 重播：再發射上一次那一款。慢動作：世界速度 1/4（鏡頭照常）。
 *   - 天氣與時刻沿用目前的設定（暫停選單的「天氣日夜變化」可以改）。
 */
export class FxViewer {
  el = document.createElement('div');
  visible = false;
  private last = '';
  private slow = false;
  private msg = document.createElement('div');

  constructor(private getSim: () => Sim | null, private setTimeScale: (k: number) => void) {
    const el = this.el;
    el.className = 'fxv'; el.hidden = true;
    const head = document.createElement('div'); head.className = 'fxv-head';
    const title = document.createElement('b'); title.textContent = '特效瀏覽器';
    const close = document.createElement('button'); close.type = 'button'; close.className = 'ui-close'; close.textContent = '關閉'; close.onclick = () => this.setVisible(false);
    head.append(title, close);
    const tools = document.createElement('div'); tools.className = 'fxv-tools';
    const tb = (label: string, fn: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = fn; tools.append(b); return b; };
    tb('重播', () => { if (this.last) this.fire(this.last); });
    const sl = tb('慢動作：關', () => { this.slow = !this.slow; this.setTimeScale(this.slow ? 0.25 : 1); sl.textContent = '慢動作：' + (this.slow ? '1/4' : '關'); });
    tb('生成目標', () => this.targets(true));
    const list = document.createElement('div'); list.className = 'fxv-list';
    for (const id of SW_IDS) {
      const b = document.createElement('button'); b.type = 'button';
      b.innerHTML = `<b>${id}</b><small>${SW_SPECS[id].nameZh}</small>`;
      b.title = SW_SPECS[id].vfx;
      b.onclick = () => this.fire(id);
      list.append(b);
    }
    this.msg.className = 'fxv-msg';
    el.append(head, tools, list, this.msg);
    for (const ev of ['keydown', 'keyup'] as const) el.addEventListener(ev, (e) => e.stopPropagation());
    document.body.append(el);
    (window as any).__fxv = this;
  }
  /**
   * 第 44.29 版：截圖用的固定流程（主控台呼叫 window.__fxv.cap(...)）：把玩家放在固定位置、發射、需要時把玩家移到作用點前方 dist 公尺、
   *   以慢動作跑到指定時間（或 stop() 成立）後凍結世界（世界速度 1/1000，鏡頭照常）。回傳狀態字串。
   */
  private capN = 0;
  async cap(id: string, T: number, opt: { tg?: boolean; ts?: number; aim?: number; dy?: number; aimAt?: number; minT?: number; stop?: (sw: any, t: number) => boolean } = {}) {
    const s = this.getSim(); if (!s) return 'no sim';
    const sw: any = s.sw, pl = s.player, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const g: any = (window as any).__game;
    sw.effects.length = 0; this.setTimeScale(1); this.capN = (this.capN || 0) + 1; s.place(pl, 0, 2400, -this.capN * 6000, 90);      // 每次換一個地方（上一次的爆炸煙不會擋在前面） pl.state.speed = 260; g.camCtl.reset();
    if (opt.tg) { for (const a of s.aircraft) if (a.wave === 999) (a as any).alive = false; this.targets(true); await wait(1500); }
    await wait(300); this.setTimeScale(opt.ts || 0.5);
    const tgt = s.aircraft.find((a) => a.active && a.faction === 'enemy' && a.wave === 999) || null;
    const ok = sw.activate(pl, id, { free: true, target: tgt }); const t0 = s.time; let aimed = false;
    while (s.time - t0 < T) {
      await wait(15);
      if (opt.aim && !aimed && s.time - t0 > (opt.aimAt ?? 0.3)) {
        const e = sw.effects.find((x: any) => x.wid === id && x.at);
        if (e) { this.setTimeScale(0.001); this.aim(e.at, opt.aim, opt.dy ?? -150); g.camCtl.reset(); await wait(300); this.setTimeScale(opt.ts || 0.5); aimed = true; }
      }
      if (opt.stop && s.time - t0 > (opt.minT || 0) && opt.stop(sw, s.time)) break;
    }
    this.setTimeScale(0.001);
    if (opt.aim) { const e = sw.effects.find((x: any) => x.wid === id && x.at); if (e) { this.aim(e.at, opt.aim, opt.dy ?? -150); g.camCtl.reset(); aimed = true; } }      // 凍結之後再對準一次（慢動作期間玩家會往前飛）
    await wait(800);
    return `ok=${ok} t=${(s.time - t0).toFixed(2)} fx=${sw.effects.filter((e: any) => e.alive).map((e: any) => e.wid).join(',')} aimed=${aimed}`;
  }
  aim(target: any, dist: number, dy = -120) {
    const s = this.getSim(); if (!s) return; const pl = s.player;
    const d = pl.pos.clone().sub(target); d.y = 0; if (d.lengthSq() < 1) d.set(-1, 0, 0); d.normalize();
    const p = target.clone().addScaledVector(d, dist); const head = (Math.atan2(-d.x, d.z) * 180 / Math.PI + 360) % 360;
    s.place(pl, p.x, target.y + dy, p.z, head); pl.state.speed = 260; pl.state.vel.copy(pl.state.fwd).multiplyScalar(260);
  }
  setVisible(v: boolean) { this.visible = v; this.el.hidden = !v; if (!v && this.slow) { this.slow = false; this.setTimeScale(1); } }
  toggle() { this.setVisible(!this.visible); }
  private targets(force = false) {
    const s = this.getSim(); if (!s) return;
    if (force || testUavCount() === 0) void loadExtraModels().then(() => { spawnTestUavs(s); });
  }
  private fire(id: string) {
    const s = this.getSim();
    if (!s || !s.player || !s.player.alive) { this.msg.textContent = '先進入遊戲（出擊或自由飛行）'; return; }
    this.last = id;
    if (testUavCount() === 0) this.targets();
    const pl = s.player, tgt = s.aircraft.find((a) => a.active && a.faction === 'enemy' && a.pos.distanceTo(pl.pos) < 6000) || null;
    const ok = s.sw.activate(pl, id, { free: true, target: tgt });
    this.msg.textContent = ok ? `${id} ${SW_SPECS[id].nameZh}：${SW_SPECS[id].vfx}` : `${id}：這次沒有發射（可能已經在作用中，或沒有目標）`;
  }
}
