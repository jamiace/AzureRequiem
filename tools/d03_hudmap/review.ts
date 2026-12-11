// 46.67：第三關雷達 AREA MAP 的離線檢查（不開瀏覽器）。直接呼叫 CombatHUD.drawRadar（遊戲的程式），畫在一個「記錄用」的 2D context 上，
//   把每一個填色／描線／文字（已套用轉換的畫面座標）寫成 JSON，再由 render.py 點陣化成 PNG。
//   同時做數值檢查：接觸點投影 vs 獨立算的期望像素、地圖海岸 vs 真實地標（經緯度）的距離、地圖資料是否涵蓋整個框（沒有直角切邊）。
// 用法（esbuild 打包後）：node review.cjs HUDMAP_BIN OUT_DIR → OUT_DIR/*.json、report.md；再 python render.py X.json X.png
//   修改前的對照圖（46.63）：把 require 改成暫時複製進來的舊版 CombatHUD（git show <舊版>:src/ui/CombatHUD.ts），cases 用 { wide: true, ff: true }（舊版只看 freeFlight）
declare const process: any;
import * as fs from 'fs';
import * as zlib from 'zlib';
import * as THREE from 'three';
import { setTerrainMap, arenaLimits, ARENA_HARD } from '../../src/world/terrain';
import { HUDMAP, parseHudMap, geoToWorld, HM } from '../../src/ui/hudMap';
import { M3_CENTER } from '../../src/game/m3Geo';
import { D03_RES } from '../../src/world/d03Reservoirs';

type P = [number, number];
class Rec {
  ops: any[] = [];
  m = [1, 0, 0, 1, 0, 0]; st: any[] = [];
  sub: { pts: P[]; closed: boolean }[] = []; cur: { pts: P[]; closed: boolean } | null = null;
  clips: any[] = [];
  fillStyle: any = '#000'; strokeStyle: any = '#000'; lineWidth = 1; font = '10px sans-serif'; textAlign = 'left'; textBaseline = 'alphabetic';
  lineJoin = 'miter'; lineCap = 'butt'; globalAlpha = 1; shadowBlur = 0; shadowColor = ''; dash: number[] = [];
  canvas = { width: 0, height: 0 };
  tp(x: number, y: number): P { const m = this.m; return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
  sc() { const m = this.m; return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])); }
  save() { this.st.push({ m: this.m.slice(), clips: this.clips.slice(), fillStyle: this.fillStyle, strokeStyle: this.strokeStyle, lineWidth: this.lineWidth, font: this.font, textAlign: this.textAlign, globalAlpha: this.globalAlpha, dash: this.dash.slice(), lineJoin: this.lineJoin, lineCap: this.lineCap, textBaseline: this.textBaseline }); }
  restore() { const s = this.st.pop(); if (s) Object.assign(this, s); }
  transform(a: number, b: number, c: number, d: number, e: number, f: number) { const m = this.m; this.m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]]; }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) { this.m = [a, b, c, d, e, f]; }
  translate(x: number, y: number) { this.transform(1, 0, 0, 1, x, y); }
  rotate(a: number) { const c = Math.cos(a), s = Math.sin(a); this.transform(c, s, -s, c, 0, 0); }
  scale(x: number, y: number) { this.transform(x, 0, 0, y, 0, 0); }
  beginPath() { this.sub = []; this.cur = null; }
  moveTo(x: number, y: number) { this.cur = { pts: [this.tp(x, y)], closed: false }; this.sub.push(this.cur); }
  lineTo(x: number, y: number) { if (!this.cur) this.moveTo(x, y); else this.cur.pts.push(this.tp(x, y)); }
  closePath() { if (this.cur) { this.cur.closed = true; const p0 = this.cur.pts[0]; this.cur = { pts: [p0], closed: false }; this.sub.push(this.cur); } }
  rect(x: number, y: number, w: number, h: number) { this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath(); }
  arc(x: number, y: number, r: number, a0: number, a1: number, ccw = false) {
    let span = a1 - a0; if (!ccw && span < 0) span += Math.PI * 2; if (ccw) span = -(((a0 - a1) % (Math.PI * 2)) + (a0 - a1 < 0 ? Math.PI * 2 : 0)); if (Math.abs(span) > Math.PI * 2) span = Math.sign(span) * Math.PI * 2;
    const n = Math.max(8, Math.ceil(Math.abs(span) / (Math.PI * 2) * 64));
    for (let i = 0; i <= n; i++) { const a = a0 + span * i / n; this.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
  }
  paths(p?: any) { const s = p instanceof FakePath2D ? p.resolve(this) : this.sub; return s.filter((q) => q.pts.length >= 2).map((q) => ({ p: q.pts.flat().map((v) => Math.round(v * 100) / 100), c: q.closed })); }
  fill(a?: any, b?: any) { const p = a instanceof FakePath2D ? a : undefined, rule = (typeof a === 'string' ? a : b) || 'nonzero'; this.ops.push({ t: 'fill', paths: this.paths(p), rule, col: String(this.fillStyle), ga: this.globalAlpha, clips: this.clips.slice() }); }
  stroke(p?: any) { this.ops.push({ t: 'stroke', paths: this.paths(p), lw: this.lineWidth * this.sc(), dash: this.dash.map((d) => d * this.sc()), col: String(this.strokeStyle), ga: this.globalAlpha, clips: this.clips.slice() }); }
  clip(a?: any, b?: any) { const p = a instanceof FakePath2D ? a : undefined, rule = (typeof a === 'string' ? a : b) || 'nonzero'; this.ops.push({ t: 'clipdef', id: this.ops.length, paths: this.paths(p), rule }); this.clips = this.clips.concat([this.ops.length - 1]); }
  fillRect(x: number, y: number, w: number, h: number) { const s = this.sub, c = this.cur; this.beginPath(); this.rect(x, y, w, h); this.fill(); this.sub = s; this.cur = c; }
  clearRect() { /* 略過 */ }
  strokeRect(x: number, y: number, w: number, h: number) { const s = this.sub, c = this.cur; this.beginPath(); this.rect(x, y, w, h); this.stroke(); this.sub = s; this.cur = c; }
  setLineDash(d: number[]) { this.dash = d.slice(); }
  fillText(s: string, x: number, y: number) { const p = this.tp(x, y); this.ops.push({ t: 'text', s, x: p[0], y: p[1], px: parseFloat(/(\d+(\.\d+)?)px/.exec(this.font)?.[1] || '10') * this.sc(), align: this.textAlign, base: this.textBaseline, col: String(this.fillStyle), ga: this.globalAlpha, clips: this.clips.slice() }); }
  strokeText(s: string, x: number, y: number) { const p = this.tp(x, y); this.ops.push({ t: 'text', s, x: p[0], y: p[1], px: parseFloat(/(\d+(\.\d+)?)px/.exec(this.font)?.[1] || '10') * this.sc(), align: this.textAlign, base: this.textBaseline, col: String(this.strokeStyle), lw: this.lineWidth * this.sc(), ga: this.globalAlpha, clips: this.clips.slice() }); }
  measureText(s: string) { return { width: s.length * 8 }; }
  drawImage() { throw new Error('drawImage 不應出現（離線沒有離屏畫布，應走向量路徑）'); }
  createLinearGradient() { return { addColorStop() { /* */ } }; }
  createRadialGradient() { return { addColorStop() { /* */ } }; }
}
class FakePath2D {
  ops: any[] = [];
  moveTo(x: number, y: number) { this.ops.push(['m', x, y]); }
  lineTo(x: number, y: number) { this.ops.push(['l', x, y]); }
  closePath() { this.ops.push(['c']); }
  resolve(r: Rec) { const s = r.sub, c = r.cur; r.beginPath(); for (const o of this.ops) { if (o[0] === 'm') r.moveTo(o[1], o[2]); else if (o[0] === 'l') r.lineTo(o[1], o[2]); else r.closePath(); } const out = r.sub; r.sub = s; r.cur = c; return out; }
}
(globalThis as any).Path2D = FakePath2D;
(globalThis as any).Image = class { decoding = ''; src = ''; decode() { return Promise.reject(new Error('x')); } };

const [binPath, outDir, which] = process.argv.slice(2);
const OLD = false; void which;
fs.mkdirSync(outDir, { recursive: true });

function landmarkTests(lines: string[]) {
  // 真實地標（經緯度）→ 遊戲座標 → 地圖海岸線上最近的點的距離（遊戲公尺；投影＝真實 ×2）
  const coast = HUDMAP.layers.get(HM.COAST) || [];
  const near = (x: number, z: number) => { let d = 1e18; for (const p of coast) for (let i = 0; i + 3 < p.length; i += 2) { const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1; let t = ((x - ax) * dx + (z - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; d = Math.min(d, Math.hypot(ax + dx * t - x, az + dz * t - z)); } return d; };
  const inPoly = (id: number, x: number, z: number) => { let ins = false; for (const p of HUDMAP.layers.get(id) || []) { const n = p.length / 2; for (let a = 0, b = n - 1; a < n; b = a++) { const ax = p[a * 2], az = p[a * 2 + 1], bx = p[b * 2], bz = p[b * 2 + 1]; if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) ins = !ins; } } return ins; };
  lines.push('## 地標 → 地圖（遊戲公尺；遊戲＝真實 ×2）');
  for (const [nm, lat, lon] of [['富貴角（北端）', 25.2980, 121.5367], ['鼻頭角', 25.1287, 121.9227], ['三貂角（東端）', 25.0095, 121.9998], ['淡水河口南岸（八里挖子尾）', 25.1640, 121.4130], ['頭城烏石港', 24.8710, 121.8400], ['新竹南寮漁港', 24.8470, 120.9250], ['基隆嶼（島北岸）', 25.1975, 121.7840]] as [string, number, number][]) {
    const w = geoToWorld(lat, lon); lines.push(`- ${nm}：(${w.x.toFixed(0)}, ${w.z.toFixed(0)}) 到地圖海岸線 ${near(w.x, w.z).toFixed(0)} m`);
  }
  for (const [nm, lat, lon, id, want] of [['台北 101', 25.0340, 121.5645, HM.BUILT, true], ['桃園市政府', 24.9936, 121.3010, HM.BUILT, true], ['新竹市政府', 24.8066, 120.9686, HM.BUILT, true], ['宜蘭市', 24.7570, 121.7530, HM.BUILT, true], ['基隆港港池', 25.1500, 121.7600, HM.LAND, false], ['龜山島', 24.8420, 121.9510, HM.LAND, true]] as [string, number, number, number, boolean][]) {
    const w = geoToWorld(lat, lon), got = inPoly(id, w.x, w.z); lines.push(`- ${nm}：${id === HM.BUILT ? '在建成區內' : id === HM.INLAND ? '在內陸水面內' : '在陸地內'}＝${got}（期望 ${want}）${got === want ? ' OK' : ' ✗'}`);
  }
  // 遊戲自己的水庫外形（D03_RES）：外形內均勻取樣，落在地圖內陸水面裡的比例
  for (const r of D03_RES) {
    const p = r.p, n = p.length / 2; let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (let i = 0; i < n; i++) { x0 = Math.min(x0, p[i * 2]); x1 = Math.max(x1, p[i * 2]); z0 = Math.min(z0, p[i * 2 + 1]); z1 = Math.max(z1, p[i * 2 + 1]); }
    const inside = (x: number, z: number) => { let ins = false; for (let a = 0, b = n - 1; a < n; b = a++) { const ax = p[a * 2], az = p[a * 2 + 1], bx = p[b * 2], bz = p[b * 2 + 1]; if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) ins = !ins; } return ins; };
    let tot = 0, hit = 0; for (let i = 0; i < 60; i++) for (let j = 0; j < 60; j++) { const x = x0 + (i + 0.5) / 60 * (x1 - x0), z = z0 + (j + 0.5) / 60 * (z1 - z0); if (!inside(x, z)) continue; tot++; if (inPoly(HM.INLAND, x, z)) hit++; }
    lines.push(`- 水庫 ${r.name}（遊戲外形）：取樣 ${tot} 點，${(hit / Math.max(1, tot) * 100).toFixed(0)}% 在地圖的內陸水面內`);
  }
}

async function main() {
  setTerrainMap('D03');
  if (!OLD) { HUDMAP.layers = parseHudMap(new Uint8Array(zlib.gunzipSync(fs.readFileSync(binPath))).buffer); HUDMAP.ready = true; }
  const mod = require('../../src/ui/CombatHUD');
  const report: string[] = [];
  if (!OLD) landmarkTests(report);
  const cases = OLD ? [{ name: 'before_d03_free', wide: true, ff: true }] : [{ name: 'after_B_preview_wide', wide: true, ff: true }, { name: 'after_A_mission', wide: false, ff: false }, { name: 'after_A_radar_mode2', wide: false, ff: false, mode: 1 }];
  for (const cs of cases) {
    const rec = new Rec();
    const canvas: any = { getContext: () => rec, width: 3200, height: 2000 };
    const hud: any = new mod.CombatHUD(canvas, {} as any);
    hud.w = 3200; hud.h = 2000; hud.k = 2; hud.radarIndex = (cs as any).mode ?? 2; hud.blink = true; hud.env = { weather: 'CLEAR', hour: 17.33 };
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    // 標記：自機在出擊點（西邊海上 25 km、朝東）、我方艦艇在台北港、敵機在 M3_CENTER（劇本的中心）與基隆港、外圈的敵機在新竹（B 才在框內）
    const tp = geoToWorld(25.1550, 121.3820), kl = geoToWorld(25.1340, 121.7410), hc = geoToWorld(24.8066, 120.9686);
    const mk = (pos: THREE.Vector3, faction: string, extra: any = {}) => ({ active: true, alive: true, faction, pos, state: { fwd: v(1, 0, 0) }, arrowA: 1, ace: false, boss: false, tgt: false, id: 1, ...extra });
    const mode = (cs as any).mode ?? 2, hdg = mode === 1 ? v(0.6, 0, -0.8) : v(1, 0, 0);      // 第 2 段：自機朝東北（機首朝上的旋轉也驗）
    const pl: any = { pos: mode === 1 ? v(5000, 1200, 8000) : v(-25000, 1200, 0), state: { fwd: hdg, up: v(0, 1, 0) }, target: null, weapons: null };
    const enemies = [mk(v(M3_CENTER.x, 1000, M3_CENTER.z), 'enemy', { tgt: true }), mk(v(kl.x, 1000, kl.z), 'enemy'), mk(v(hc.x, 1000, hc.z), 'enemy')];
    const ship = { ...mk(v(tp.x, 0, tp.z), 'ally'), ground: true, kind: 'ship' };
    const sim: any = { freeFlight: cs.ff, wideArea: cs.wide, ground: [ship], missiles: [], s2: null, m3: null, entities: [pl, ...enemies, ship], roster: { settings: { mission: 'D03' } }, wingOrder: null, wingSpecial: false, time: 0 };
    hud.drawRadar(sim, pl);
    // 期望（獨立重算）：雷達框與比例尺
    const k = 2, S = Math.min(303 * k * [1, 1.3, 2][mode], hud.h * 0.66), x0 = 97 * k, y0 = hud.h - 53 * k - S, AH = arenaLimits(OLD ? cs.ff : cs.wide).soft;
    const fillEdge = !OLD && AH > ARENA_HARD && mode === 2, sc = mode === 2 ? S * 0.5 * (fillEdge ? 1 : 0.9) / AH : S * 0.5 / hud.radarRange, ox = x0 + S / 2, oy = mode === 2 ? y0 + S / 2 : y0 + S * 0.68;
    const expect = (p: THREE.Vector3) => { if (mode === 2) return [ox + p.x * sc, oy + p.z * sc]; const dx = p.x - pl.pos.x, dz = p.z - pl.pos.z, f = hdg; return [ox + (-dx * f.z + dz * f.x) * sc, oy - (dx * f.x + dz * f.z) * sc]; };
    const fills = rec.ops.filter((o) => o.t === 'fill');
    // 標記的定位點：箭頭（4 點：尖端 q、尾 -0.3q 在中心線上）＝ (尖端 × 0.3 + 尾) ÷ 1.3；艦形（5 點）＝ 尖端與船尾中點的中點
    const centroid = (o: any) => { const q = o.paths[0].p; if (q.length === 8) return [(q[0] * 0.3 + q[4]) / 1.3, (q[1] * 0.3 + q[5]) / 1.3]; if (q.length === 10) return [(q[0] + (q[4] + q[6]) / 2) / 2, (q[1] + (q[5] + q[7]) / 2) / 2]; return [1e9, 1e9]; };
    report.push(`\n## ${cs.name}（雷達第 ${mode + 1} 段）：作戰區 ±${(AH / 1000).toFixed(1)} km、框 ${S}px（${x0},${y0}）、每像素 ${(1 / sc).toFixed(1)} m`);
    // 標記：各接觸點的箭頭（實心那一層）與期望像素的差
    for (const [nm, p, col] of [['敵機 M3_CENTER', enemies[0].pos, '#ff4d5e'], ['敵機 基隆港', enemies[1].pos, '#f2fff7'], ['敵機 新竹', enemies[2].pos, '#f2fff7'], ['我方艦艇 台北港', ship.pos, '#55d4ff']] as [string, THREE.Vector3, string][]) {
      const [ex, ey] = expect(p), inFrame = ex > x0 && ex < x0 + S && ey > y0 && ey < y0 + S;
      let best = 1e9; for (const o of fills) if (o.col === col) { const [cx, cy] = centroid(o); best = Math.min(best, Math.hypot(cx - ex, cy - ey)); }
      report.push(`- ${nm}：期望像素 (${ex.toFixed(1)}, ${ey.toFixed(1)})${inFrame ? '' : '（框外，不畫）'}；畫出來的標記定位點誤差 ${best < 1e8 ? best.toFixed(3) + ' px' : '沒有畫（框外）'}`);
    }
    // 地圖資料是否涵蓋整個框：框內 32×32 個取樣點，每一點離最近的地圖海岸／陸地資料的世界座標是否在資料範圍（±194.4 km）內
    if (!OLD && mode === 2) { let out = 0; for (let i = 0; i < 32; i++) for (let j = 0; j < 32; j++) { const px = x0 + (i + 0.5) / 32 * S, py = y0 + (j + 0.5) / 32 * S, wx = (px - ox) / sc, wz = (py - oy) / sc; if (Math.abs(wx) > 194400 + 1 || Math.abs(wz) > 194400 + 1) out++; } report.push(`- 框內取樣 1024 點，落在地圖資料範圍外的點：${out}`); }
    fs.writeFileSync(`${outDir}/${cs.name}.json`, JSON.stringify({ w: hud.w, h: hud.h, crop: [x0 - 20, y0 - 60, x0 + S + 330, y0 + S + 80], ops: rec.ops }));
    console.log(cs.name, 'ops', rec.ops.length);
  }
  fs.writeFileSync(`${outDir}/${OLD ? 'report_old' : 'report'}.md`, report.join('\n') + '\n');
  console.log(report.join('\n'));
}
main().catch((e) => { console.error(e); process.exit(1); });
