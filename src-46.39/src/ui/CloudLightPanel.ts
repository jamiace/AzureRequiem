import { VOL_TUNE, saveVolTune, volTuneBase, volWeatherOf, type VolTuneKey } from '../render/VolumetricSky';
import { WEATHERS } from '../data/roster';

/**
 * 第 43.26 版（使用者指定）：「雲的光線」面板。F8 開關（除錯面板、暫停選單也有按鈕）。
 *   調整體積雲的光線參數，畫面立刻更新；每種天氣各自一組，存在瀏覽器裡（重新整理、下次開遊戲都還在）。
 *   「複製數值」把目前所有天氣的調整複製成文字，貼給開發者就能寫進程式預設值。
 */
type Row = { k: VolTuneKey; label: string; min: number; max: number; step: number; tip: string };
const ROWS: Row[] = [
  { k: 'cloudSun', label: '直射日光', min: 0, max: 2, step: 0.01, tip: '照在雲上的太陽光（1 = 物理正確）。越低，受光面和背光面的差距越小' },
  { k: 'skyLight', label: '天空漫射光', min: 0, max: 3, step: 0.01, tip: '從整片天空來的補光。越高，背光面越亮' },
  { k: 'skyGrey', label: '漫射光灰度', min: 0, max: 1, step: 0.01, tip: '0 = 藍天的藍色補光；1 = 陰天灰白的補光' },
  { k: 'groundBounce', label: '地面反光', min: 0, max: 2, step: 0.01, tip: '海面／地面往上照到雲底的光' },
  { k: 'exp', label: '曝光（雲與天空）', min: 0.3, max: 2, step: 0.01, tip: '整體亮度（只影響雲、天空與大氣，不影響飛機與地面）' },
  { k: 'density', label: '雲的濃度', min: 0.1, max: 1.5, step: 0.01, tip: '越濃，光越穿不透，陰影越深（也會改變雲的厚實感）' },
  { k: 'scattering', label: '散射係數', min: 0.2, max: 3, step: 0.01, tip: '光在雲裡散射的強度（預設 1）' },
  { k: 'absorption', label: '吸收係數', min: 0, max: 1, step: 0.01, tip: '光在雲裡被吸收的比例（預設 0）。越高，雲越灰越暗' },
  { k: 'powderScale', label: '邊緣暗化', min: 0, max: 1, step: 0.01, tip: '雲朝向太陽的薄邊緣變暗的程度（powder 效果，預設 0.8）' },
  { k: 'powderExponent', label: '邊緣暗化範圍', min: 10, max: 400, step: 1, tip: '越大，暗化的範圍越窄（預設 150）' },
  { k: 'haze', label: '雲間霧氣', min: 0, max: 3, step: 0.01, tip: '雲層附近的霧氣' },
  { k: 'aerial', label: '遠景大氣染色', min: 0, max: 1.5, step: 0.01, tip: '遠處的雲被大氣染成藍灰色的程度' },
];

export class CloudLightPanel {
  el = document.createElement('div');
  visible = false;
  private body = document.createElement('div');
  private edit = 'clear';
  private sel = document.createElement('select');
  private note = document.createElement('div');

  /**
   * @param getVol 取得目前的體積雲（沒開體積雲時是 null）
   * @param getWeather 目前實際的天氣
   * @param setWeather 切換實際的天氣（走遊戲正常的天氣轉換）
   */
  constructor(private getVol: () => any, private getWeather: () => string, private setWeather: (id: string) => void) {
    const el = this.el;
    el.id = 'cloud-light';
    el.hidden = true;
    const css = document.createElement('style');
    css.textContent = `
#cloud-light { position: fixed; right: 8px; top: 8px; width: 380px; max-height: calc(100dvh - 16px); overflow: auto; box-sizing: border-box; padding: 10px 12px;
  background: rgba(6, 12, 18, 0.88); color: #dfeef6; font: 13px/1.35 system-ui, sans-serif; border: 1px solid #3c5a74; border-radius: 6px; z-index: 40; overscroll-behavior: contain; }
#cloud-light h3 { margin: 0 0 6px; font-size: 15px; display: flex; justify-content: space-between; align-items: center; }
#cloud-light .cl-row { display: grid; grid-template-columns: 1fr 64px 26px; gap: 4px 6px; align-items: center; margin: 6px 0 2px; }
#cloud-light .cl-row label { grid-column: 1 / 4; display: flex; justify-content: space-between; font-size: 12px; color: #a9c4d6; }
#cloud-light .cl-row label b { color: #fff; font-weight: 600; }
#cloud-light .cl-row label i { font-style: normal; color: #f3c46b; }
#cloud-light input[type=range] { width: 100%; accent-color: #6fc3ff; }
#cloud-light input[type=number] { width: 64px; box-sizing: border-box; background: #10202f; color: #fff; border: 1px solid #3c5a74; font: inherit; padding: 2px 4px; }
#cloud-light button, #cloud-light select { background: #1e3149; color: #dfeef6; border: 1px solid #3c5a74; font: inherit; padding: 4px 8px; cursor: pointer; border-radius: 4px; }
#cloud-light .cl-r { padding: 2px 0; width: 26px; }
#cloud-light .cl-bar { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; align-items: center; }
#cloud-light .cl-note { font-size: 11px; color: #8fb0c4; margin-top: 4px; white-space: pre-wrap; }`;
    document.head.append(css);
    const title = document.createElement('h3');
    title.textContent = '雲的光線（F8）';
    const close = document.createElement('button'); close.type = 'button'; close.textContent = '關閉'; close.classList.add('ui-close'); close.onclick = () => this.setVisible(false);
    title.append(close);
    const bar = document.createElement('div'); bar.className = 'cl-bar';
    for (const [id, name] of Object.entries(WEATHERS)) this.sel.add(new Option(name, id));
    this.sel.setAttribute('aria-label', '要調整的天氣');
    this.sel.onchange = () => { this.edit = this.sel.value; if (this.getWeather() !== this.edit) this.setWeather(this.edit); this.build(); };
    const lab = document.createElement('span'); lab.textContent = '天氣：';
    const btn = (t: string, f: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.onclick = f; return b; };
    bar.append(lab, this.sel,
      btn('重設這個天氣', () => { delete VOL_TUNE[this.edit]; saveVolTune(); this.apply(); this.build(); }),
      btn('複製數值', () => this.copy()));
    this.note.className = 'cl-note';
    el.append(title, bar, this.body, this.note);
    // 面板裡的按鍵不要傳給遊戲（方向鍵、空白鍵會操縱飛機）
    for (const ev of ['keydown', 'keyup'] as const) el.addEventListener(ev, (e) => { if ((e as KeyboardEvent).code !== 'F8') e.stopPropagation(); });
    document.body.append(el);
    window.addEventListener('keydown', (e) => { if (e.code === 'F8') { e.preventDefault(); this.toggle(); } });
  }
  toggle() { this.setVisible(!this.visible); }
  setVisible(v: boolean) {
    this.visible = v; this.el.hidden = !v;
    if (v) { this.edit = this.getWeather() || 'clear'; this.sel.value = this.edit; this.build(); }
  }
  private apply() {
    const vol = this.getVol();
    if (vol && vol.retune) vol.retune();
  }
  private build() {
    this.body.textContent = '';
    const id = this.edit, w = volWeatherOf(id) as any;
    for (const r of ROWS) {
      const base = volTuneBase(id, r.k);
      const cur = typeof w[r.k] === 'number' ? w[r.k] : base;
      const row = document.createElement('div'); row.className = 'cl-row'; row.title = r.tip;
      const label = document.createElement('label');
      const name = document.createElement('b'); name.textContent = r.label;
      const def = document.createElement('i');
      const range = document.createElement('input'); range.type = 'range';
      range.min = String(r.min); range.max = String(r.max); range.step = String(r.step); range.value = String(cur);
      range.setAttribute('aria-label', r.label);
      const num = document.createElement('input'); num.type = 'number'; num.step = String(r.step); num.value = String(+cur.toFixed(3));
      num.setAttribute('aria-label', r.label + '（數值）');
      const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'cl-r'; reset.textContent = '↺'; reset.title = '回到預設值 ' + base;
      const mark = (v: number) => { def.textContent = Math.abs(v - base) > 1e-6 ? `預設 ${+base.toFixed(3)}` : '預設'; };
      const set = (v: number, from: 'range' | 'num' | 'reset') => {
        if (!Number.isFinite(v)) return;
        const t = (VOL_TUNE[id] = VOL_TUNE[id] || {});
        if (Math.abs(v - base) < 1e-6) delete t[r.k]; else t[r.k] = v;
        if (!Object.keys(t).length) delete VOL_TUNE[id];
        saveVolTune();
        if (from !== 'range') range.value = String(v);
        if (from !== 'num') num.value = String(+v.toFixed(3));
        mark(v);
        if (this.getWeather() === id) this.apply();
      };
      range.oninput = () => set(Number(range.value), 'range');
      num.onchange = () => set(Number(num.value), 'num');
      reset.onclick = () => set(base, 'reset');
      mark(cur);
      label.append(name, def);
      row.append(label, range, num, reset);
      this.body.append(row);
    }
    const now = this.getWeather();
    this.note.textContent = (this.getVol() ? '' : '⚠ 目前沒有開啟體積雲，調整不會看到效果。\n') +
      (now !== id ? `⚠ 目前實際天氣是「${WEATHERS[now] || now}」，正在轉換成「${WEATHERS[id] || id}」。\n` : '') +
      '每種天氣各自一組，自動存在這台電腦的瀏覽器裡。\n把滑鼠停在項目上可以看說明。調好後按「複製數值」貼給我，我會寫進程式預設值。';
  }
  private copy() {
    const text = JSON.stringify(VOL_TUNE, null, 1);
    const done = (ok: boolean) => { this.note.textContent = ok ? '已複製：\n' + text : '無法自動複製，請手動選取：\n' + text; };
    try { navigator.clipboard.writeText(text).then(() => done(true), () => done(false)); } catch { done(false); }
  }
}
