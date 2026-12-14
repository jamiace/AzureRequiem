import { WEAPONS } from "../data/weapons";
import { SW_SPECS } from "../data/specialWeapons";
/**
 * 第 44.24 版（使用者指定：編成畫面選兵裝要能快速選中，不必一個一個按）：兵裝清單。
 *   全部可選的兵裝一次列出（依類別分組），直接點、方向鍵／十字鍵在格子間移動、Enter／× 選定、Esc／○ 取消。
 *   快速跳：L1／R1 或 PageUp／PageDown 跳到上／下一組；鍵盤打字母跳到該字母開頭的兵裝（再按一次同一字母找下一個）。
 *   出擊準備、補給、除錯面板共用。清單開著時，其他畫面的鍵盤與手把操作都不接（見 pickerBusy）。
 */
export interface PickItem { id: string | null; label: string; sub?: string; group: string; desc?: string }
export interface PickOpts {
  title: string;
  items: PickItem[];
  current: string | null;
  onPick: (id: string | null) => void;
  onClose?: () => void;
  click?: () => void;
  host?: HTMLElement;
}

let openCount = 0, closedAt = -1e9;
/** 清單開著，或剛關（0.3 秒內：同一次按鍵不要被底下的畫面再處理一次） */
export const pickerBusy = () => openCount > 0 || performance.now() - closedAt < 300;

const NAV = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'NumpadEnter', 'Space', 'Escape', 'Backspace', 'PageUp', 'PageDown', 'Home', 'End'];

export function openWeaponPicker(o: PickOpts) {
  const click = o.click || (() => {});
  const host = o.host || document.body;
  const groups: string[] = [];
  for (const it of o.items) if (!groups.includes(it.group)) groups.push(it.group);
  const btns: HTMLButtonElement[] = [];
  const desc = document.createElement('div'); desc.className = 'wpick-desc';
  const grid = document.createElement('div'); grid.className = 'wpick-grid';
  for (const g of groups) {
    const sec = document.createElement('section');
    const hd = document.createElement('h4'); hd.textContent = g; sec.append(hd);
    const row = document.createElement('div'); row.className = 'wpick-row';
    for (const it of o.items.filter((x) => x.group === g)) {
      const b = document.createElement('button'); b.type = 'button'; b.tabIndex = -1;
      b.className = 'wpick-item' + (it.id === o.current ? ' cur' : '');
      const t = document.createElement('b'); t.textContent = it.label; b.append(t);
      if (it.sub) { const s = document.createElement('small'); s.textContent = it.sub; b.append(s); }
      (b as any)._it = it;
      b.onclick = (e) => { e.stopPropagation(); pick(btns.indexOf(b)); };
      // 滑鼠真的有移動才換焦點（畫面捲動時瀏覽器會補送滑鼠事件，用鍵盤移動到一半會被搶回滑鼠底下那一格）
      b.onmousemove = (e) => { if (e.movementX || e.movementY) { if (btns.indexOf(b) !== fi) focus(btns.indexOf(b), false, false); } };
      row.append(b); btns.push(b);
    }
    sec.append(row); grid.append(sec);
  }
  const title = document.createElement('h2'); title.textContent = o.title;
  const xb = document.createElement('button'); xb.type = 'button'; xb.tabIndex = -1; xb.className = 'btn ui-close wpick-x'; xb.textContent = '關閉'; xb.onclick = (e) => { e.stopPropagation(); close(); };
  const head = document.createElement('div'); head.className = 'wpick-head'; head.append(title, xb);
  const hint = document.createElement('p'); hint.className = 'wpick-hint';
  hint.textContent = '方向鍵／十字鍵 移動　Enter／× 選定　Esc／○ 取消　L1・R1／PageUp・PageDown 換組　打字母 直接跳';
  const dlg = document.createElement('div'); dlg.className = 'dialog wpick-dlg';
  dlg.append(head, grid, desc, hint);
  dlg.onclick = (e) => e.stopPropagation();
  const ov = document.createElement('div'); ov.className = 'overlay wpick';
  ov.append(dlg); ov.onclick = () => close();
  host.append(ov);
  openCount++;

  let fi = Math.max(0, o.items.findIndex((x) => x.id === o.current));
  function focus(i: number, sound = true, scroll = true) {
    if (i < 0 || i >= btns.length) return;
    if (i !== fi && sound) click();
    btns[fi]?.classList.remove('on'); fi = i; const b = btns[i]; b.classList.add('on');
    if (scroll) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const it = (b as any)._it as PickItem; desc.textContent = it.desc || '';
  }
  // 往按的方向找最近的一格（分組的列長度不同，用畫面位置找比用索引自然）
  function move(dir: string) {
    const r0 = btns[fi].getBoundingClientRect(), cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
    if (dir === 'left' || dir === 'right') {      // 左右：同一列的前後一格；列頭／列尾接到上一列尾／下一列頭（清單順序）
      focus(Math.max(0, Math.min(btns.length - 1, fi + (dir === 'right' ? 1 : -1)))); return;
    }
    const sg = dir === 'down' ? 1 : -1;
    let best = -1, bs = Infinity;
    btns.forEach((b, i) => {
      if (i === fi) return;
      const r = b.getBoundingClientRect(), dy = (r.top + r.height / 2 - cy) * sg;
      if (dy <= 4) return;
      const sc = dy * 3 + Math.abs(r.left + r.width / 2 - cx);
      if (sc < bs) { bs = sc; best = i; }
    });
    if (best >= 0) focus(best);
  }
  function jumpGroup(d: number) {
    const g = ((btns[fi] as any)._it as PickItem).group, gi = groups.indexOf(g), ng = groups[Math.max(0, Math.min(groups.length - 1, gi + d))];
    if (ng === g) return;
    focus(btns.findIndex((b) => (b as any)._it.group === ng));
  }
  let done = false;
  function finish() {
    if (done) return; done = true;
    openCount--; closedAt = performance.now();
    window.removeEventListener('keydown', onKey, true); cancelAnimationFrame(raf); ov.remove();
  }
  function pick(i: number) { if (done) return; click(); const it = (btns[i] as any)._it as PickItem; finish(); o.onPick(it.id); }
  function close() { if (done) return; click(); finish(); o.onClose && o.onClose(); }

  let padT = 0, keyT = 0;
  const onKey = (e: KeyboardEvent) => {
    if (done) return;
    if (!ov.isConnected) { finish(); return; }
    const k = e.code;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    // 手把剛有動作時不接方向鍵／確定（Steam、DS4Windows 會把手把同時轉成鍵盤：一次按鍵處理兩次）
    if (NAV.includes(k) && performance.now() - padT < 350) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (NAV.includes(k) && e.repeat) { const t = performance.now(); if (t - keyT < 90) { e.preventDefault(); e.stopImmediatePropagation(); return; } keyT = t; }
    if (k === 'ArrowUp') move('up'); else if (k === 'ArrowDown') move('down');
    else if (k === 'ArrowLeft') move('left'); else if (k === 'ArrowRight') move('right');
    else if (k === 'PageUp') jumpGroup(-1); else if (k === 'PageDown') jumpGroup(1);
    else if (k === 'Home') focus(0); else if (k === 'End') focus(btns.length - 1);
    else if (k === 'Enter' || k === 'NumpadEnter' || k === 'Space') { if (!e.repeat) pick(fi); }
    else if (k === 'Escape' || k === 'Backspace') { if (!e.repeat) close(); }
    else if (/^Key[A-Z]$/.test(k) || /^Digit\d$/.test(k)) {      // 打字母：跳到下一個以它開頭的兵裝
      const ch = k.slice(-1);
      const n = btns.length;
      for (let s = 1; s <= n; s++) {
        const i = (fi + s) % n, it = (btns[i] as any)._it as PickItem;
        if ((it.id || '').toUpperCase().startsWith(ch)) { focus(i); break; }
      }
    }
    e.preventDefault(); e.stopImmediatePropagation();      // 其他按鍵也吞掉（不讓底下的畫面或飛行操作收到）
  };
  window.addEventListener('keydown', onKey, true);

  // 手把：自己讀（除錯面板開在遊戲中，沒有選單的手把處理）
  let prev: boolean[] | null = null, held = '', wait = 0, last = performance.now(), raf = 0;
  const loop = () => {
    if (done) return;
    if (!ov.isConnected) { finish(); return; }      // 底下的畫面換掉了（例如補給時間到自動返回戰場）
    raf = requestAnimationFrame(loop);
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    let gp: Gamepad | null = null;
    try { for (const p of navigator.getGamepads ? Array.from(navigator.getGamepads()) : []) if (p && p.connected && p.buttons.length > 5) { gp = p; break; } } catch { gp = null; }
    if (!gp) { prev = null; return; }
    const bt = (i: number) => !!gp!.buttons[i] && (gp!.buttons[i].pressed || gp!.buttons[i].value > 0.5);
    const cur = [0, 1, 4, 5].map(bt);
    const ax = gp.axes[0] ?? 0, ay = gp.axes[1] ?? 0;
    const dir = bt(12) || ay < -0.6 ? 'up' : bt(13) || ay > 0.6 ? 'down' : bt(14) || ax < -0.6 ? 'left' : bt(15) || ax > 0.6 ? 'right' : '';
    if (cur.some((x) => x) || dir) padT = now;
    if (!prev) { prev = cur; held = dir || 'x'; return; }      // 剛打開：按著的鍵不算（開清單的那一下 ×）
    const edge = (i: number) => cur[i] && !prev![i];
    if (!dir) held = '';
    else if (dir !== held) { held = dir; wait = 0.35; move(dir); }
    else if ((wait -= dt) <= 0) { wait = 0.09; move(dir); }
    if (edge(0)) { prev = cur; pick(fi); return; }
    if (edge(1)) { prev = cur; close(); return; }
    if (edge(2)) jumpGroup(-1); if (edge(3)) jumpGroup(1);
    prev = cur;
  };
  raf = requestAnimationFrame(loop);
  focus(fi, false);
  requestAnimationFrame(() => { if (!done) btns[fi].scrollIntoView({ block: 'center' }); });
  return close;
}

/** 兵裝 id 清單 → 清單項目（分組：不掛載、標準飛彈、原有特殊兵裝、新特殊兵裝依類型） */
export function weaponPickItems(ids: (string | null)[]): PickItem[] {
  const order: string[] = [];
  const out = ids.map((id): PickItem => {
    if (!id || !WEAPONS[id]) return { id: null, label: '— 不掛載', group: '不掛載', desc: '這個槽位不掛載兵裝' };
    const w = WEAPONS[id], sp = SW_SPECS[id];
    const group = w.category === 'standard' ? '標準飛彈' : sp ? '新特殊兵裝｜' + sp.type.split('／')[0] : '特殊兵裝';
    return { id, label: w.label, sub: (sp ? sp.type + '　' : '') + `彈數 ${w.ammo}`, group, desc: w.description };
  });
  if (out.some((x) => x.group === '不掛載')) order.push('不掛載');      // 「不掛載」一律排第一組
  for (const it of out) if (!order.includes(it.group)) order.push(it.group);
  return out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));      // 同組的排在一起（組內維持原順序）
}
