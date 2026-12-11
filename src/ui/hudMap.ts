import mapBin from '../../assets/terrain/lazy/d03_hudmap.bin';

/**
 * 46.xx（導演：「第三關的大地圖怎麼會長那鳥樣子?」——AREA MAP 只描了本體 ±64.8 km 那一塊，左、下兩邊切成直角，外圈全空白）：
 *   第三關雷達（第 2 段區域、第 3 段 AREA MAP）的地圖改用整張地圖（±194.4 km）的向量資料 d03_hudmap.bin（tools/d03_hudmap/）：
 *   陸地（填色）、海岸線（本體＋外圈連成一條；地圖最外緣不描線）、內陸水（河、湖、水庫）、建成區、等高線三條、國道、快速道路、七條主要道路。
 *   樣式沿用雷達的綠色向量風格，線的粗細、亮度分層。
 *   畫法：整張圖先畫到一張離屏畫布（快取，比例尺或版面變了才重畫），每幀只把它用「世界 → 雷達」同一個仿射轉換貼上去，
 *   跟接觸點的投影是同一組係數（radarXf），位置不會對不上。
 */
export const HUDMAP_HALF = 194400;
export const HM = { LAND: 1, COAST: 2, INLAND: 3, BUILT: 4, C600: 5, C2000: 6, C4000: 7, FWY: 8, EXPWY: 9, MAIN: 10 } as const;
export const HUDMAP = { ready: false, failed: false, layers: new Map<number, Float32Array[]>() };
let loading: Promise<void> | null = null;

/** 讀 d03_hudmap.bin（gzip）：'AZHM' 版本、半邊長、量化、層數；每層 代號、線數、點數[]、int16 (x, z)… */
export function parseHudMap(b: ArrayBuffer) {
  const dv = new DataView(b);
  if (dv.getUint32(0, true) !== 0x4d485a41) throw new Error('d03_hudmap 格式不符');
  const q = dv.getFloat32(12, true), nl = dv.getUint32(16, true);
  let o = 20;
  const layers = new Map<number, Float32Array[]>();
  for (let l = 0; l < nl; l++) {
    const id = dv.getUint32(o, true), n = dv.getUint32(o + 4, true); o += 8;
    const cnt: number[] = []; for (let i = 0; i < n; i++) { cnt.push(dv.getUint32(o, true)); o += 4; }
    const lines: Float32Array[] = [];
    for (const c of cnt) { const p = new Float32Array(c * 2); for (let i = 0; i < c * 2; i++) { p[i] = dv.getInt16(o, true) * q; o += 2; } lines.push(p); }
    layers.set(id, lines);
  }
  return layers;
}
export function loadHudMap(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const src = mapBin as unknown;
    if (typeof DecompressionStream !== 'function') { HUDMAP.failed = true; return; }
    const st = src instanceof Uint8Array ? new Blob([src]).stream() : (await fetch(String(src))).body;
    if (!st) { HUDMAP.failed = true; return; }
    const b = await new Response(st.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    HUDMAP.layers = parseHudMap(b); HUDMAP.ready = true;
  })().catch((e) => { HUDMAP.failed = true; console.warn('[d03] 雷達地圖讀取失敗', e); });
  return loading;
}

/** 世界 (x, z) → 畫面 (px, py) 的仿射係數 [a, b, c, d, e, f]：px = a·x + c·z + e，py = b·x + d·z + f（同 canvas transform 的順序） */
export type Xf = [number, number, number, number, number, number];
/**
 * 雷達的投影（CombatHUD.drawRadar 的 map() 與地圖貼圖共用）：(ox, oy) 雷達中心、sc 每公尺幾像素、(fx, fz) 畫面上方對應的世界方向、(cx, cz) 中心的世界座標
 */
export function radarXf(ox: number, oy: number, sc: number, fx: number, fz: number, cx: number, cz: number): Xf {
  const rx = -fz, rz = fx;
  return [sc * rx, -sc * fx, sc * rz, -sc * fz, ox - sc * (rx * cx + rz * cz), oy + sc * (fx * cx + fz * cz)];
}
export const applyXf = (m: Xf, x: number, z: number) => ({ x: m[0] * x + m[2] * z + m[4], y: m[1] * x + m[3] * z + m[5] });

/** 地名（真實經緯度 → 遊戲座標：放大 2 倍，同 tools/build_map_d03.py）。rank 1 = 全圖都標，2 = 只在作戰區範圍的大地圖標 */
const LAT0 = 25.178, LON0 = 121.41, COS0 = Math.cos(LAT0 * Math.PI / 180);
export const geoToWorld = (lat: number, lon: number) => ({ x: (lon - LON0) * 111320 * COS0 * 2, z: -(lat - LAT0) * 111320 * 2 });
export const HUDMAP_PLACES: { name: string; lat: number; lon: number; rank: number }[] = [
  { name: 'TAIPEI', lat: 25.0478, lon: 121.5170, rank: 1 },
  { name: 'TAMSUI', lat: 25.1700, lon: 121.4420, rank: 1 },
  { name: 'KEELUNG', lat: 25.1283, lon: 121.7419, rank: 1 },
  { name: 'TAOYUAN', lat: 24.9937, lon: 121.3010, rank: 1 },
  { name: 'HSINCHU', lat: 24.8040, lon: 120.9718, rank: 1 },
  { name: 'YILAN', lat: 24.7570, lon: 121.7530, rank: 1 },
  { name: 'ZHONGLI', lat: 24.9570, lon: 121.2240, rank: 2 },
  { name: 'BANQIAO', lat: 25.0120, lon: 121.4620, rank: 2 },
  { name: 'LINKOU', lat: 25.0770, lon: 121.3910, rank: 2 },
  { name: 'BALI', lat: 25.1400, lon: 121.4000, rank: 2 },
  { name: 'XINDIAN', lat: 24.9680, lon: 121.5410, rank: 2 },
  { name: 'JINSHAN', lat: 25.2220, lon: 121.6370, rank: 2 },
  { name: 'LUODONG', lat: 24.6770, lon: 121.7730, rank: 2 },
];

/** 各層的樣式（綠色向量風格；k = HUD 的縮放）。fill／stroke 為 null 表示不畫 */
const STYLE: { id: number; fill?: string; stroke?: string; lw?: number; radar?: boolean }[] = [
  { id: HM.LAND, fill: 'rgba(70,220,130,0.11)', radar: true },
  { id: HM.BUILT, fill: 'rgba(150,255,190,0.12)' },
  { id: HM.C600, stroke: 'rgba(110,255,170,0.1)', lw: 0.8, radar: true },
  { id: HM.C2000, stroke: 'rgba(110,255,170,0.17)', lw: 0.8, radar: true },
  { id: HM.C4000, stroke: 'rgba(110,255,170,0.25)', lw: 0.9, radar: true },
  { id: HM.INLAND, fill: 'rgba(2,20,11,0.7)', stroke: 'rgba(110,230,210,0.5)', lw: 0.8, radar: true },
  { id: HM.MAIN, stroke: 'rgba(170,255,200,0.3)', lw: 0.9 },
  { id: HM.EXPWY, stroke: 'rgba(170,255,200,0.36)', lw: 1.0 },
  { id: HM.FWY, stroke: 'rgba(205,255,220,0.55)', lw: 1.3, radar: true },
  { id: HM.COAST, stroke: 'rgba(110,255,170,0.7)', lw: 1.3, radar: true },
];

/** 依 xf（世界 → 畫面像素）畫出地圖各層。full = AREA MAP（全部的層＋地名），否則是雷達第 2 段（少畫建成區、快速道路、地名） */
export function drawHudMapLayers(c: CanvasRenderingContext2D, xf: Xf, k: number, full: boolean, places = 0, font = 'monospace', cull?: [number, number, number, number]) {
  const L = HUDMAP.layers, [a, b, cc, d, e, f] = xf;
  const path = (lines: Float32Array[], close: boolean) => {
    c.beginPath();
    for (const p of lines) {
      if (cull && !lineHits(p, cull)) continue;
      c.moveTo(a * p[0] + cc * p[1] + e, b * p[0] + d * p[1] + f);
      for (let i = 2; i < p.length; i += 2) c.lineTo(a * p[i] + cc * p[i + 1] + e, b * p[i] + d * p[i + 1] + f);
      if (close) c.closePath();
    }
  };
  c.lineJoin = 'round'; c.lineCap = 'round';
  for (const s of STYLE) {
    if (!full && !s.radar) continue;
    const lines = L.get(s.id); if (!lines || !lines.length) continue;
    const closed = s.id === HM.LAND || s.id === HM.INLAND || s.id === HM.BUILT;
    path(lines, closed);
    if (s.fill) { c.fillStyle = s.fill; c.fill('evenodd'); }
    if (s.stroke) { c.lineWidth = (s.lw || 1) * k; c.strokeStyle = s.stroke; c.stroke(); }
  }
  if (full && places > 0) {
    c.font = `${Math.max(8, Math.round(13 * k))}px ${font}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const P of HUDMAP_PLACES) {
      if (P.rank > places) continue;
      const w = geoToWorld(P.lat, P.lon), x = a * w.x + cc * w.z + e, y = b * w.x + d * w.z + f;
      c.fillStyle = 'rgba(160,255,200,0.75)'; c.fillRect(x - 1.5 * k, y - 1.5 * k, 3 * k, 3 * k);
      c.lineWidth = 3 * k; c.strokeStyle = 'rgba(2,20,11,0.7)'; c.strokeText(P.name, x, y - 10 * k);
      c.fillStyle = 'rgba(160,255,200,0.62)'; c.fillText(P.name, x, y - 10 * k);
    }
    c.textBaseline = 'alphabetic';
  }
}

/**
 * 離屏快取：AREA MAP 依版面（xf、大小）畫一張雷達框大小的圖；雷達第 2 段依比例尺畫自機附近一張北方朝上的地圖，每幀用旋轉的仿射轉換貼上。
 *   不能建畫布（測試環境）時回傳 null，呼叫端照舊用向量路徑直接畫。
 */
let cacheFull: { key: string; cv: HTMLCanvasElement } | null = null;
let cacheRadar: { key: string; cv: HTMLCanvasElement; cx: number; cz: number; E: number } | null = null;
/** 線的外框（世界座標，第一次用到時算）和 cull 範圍有沒有交集 */
const BOX = new WeakMap<Float32Array, Float32Array>();
function lineHits(p: Float32Array, r: [number, number, number, number]) {
  let bb = BOX.get(p);
  if (!bb) { let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); } bb = Float32Array.of(x0, z0, x1, z1); BOX.set(p, bb); }
  return bb[2] >= r[0] && bb[0] <= r[2] && bb[3] >= r[1] && bb[1] <= r[3];
}
function canvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.ceil(w)); cv.height = Math.max(1, Math.ceil(h));
  return cv;
}
/** AREA MAP：在 (x0, y0, S, S) 的框裡畫地圖（xf 是整個畫面的座標） */
export function blitHudMapFull(c: CanvasRenderingContext2D, xf: Xf, x0: number, y0: number, S: number, k: number, places: number, font: string) {
  const key = xf.map((v) => v.toFixed(3)).join(',') + `|${x0}|${y0}|${S}|${k}|${places}`;
  if (!cacheFull || cacheFull.key !== key) {
    const cv = canvas(S, S); if (!cv) { drawHudMapLayers(c, xf, k, true, places, font); return; }
    const g = cv.getContext('2d')!;
    drawHudMapLayers(g, [xf[0], xf[1], xf[2], xf[3], xf[4] - x0, xf[5] - y0], k, true, places, font);
    cacheFull = { key, cv };
  }
  c.drawImage(cacheFull.cv, x0, y0);
}
/**
 * 雷達第 2 段：sc = 每公尺幾像素；xf = 這一幀的世界 → 畫面（含旋轉）；(px, pz) 自機；S 雷達框邊長（像素）。
 *   快取＝以自機附近為中心、邊長 3S 像素的北方朝上地圖（和畫面同比例尺，不放大、不糊）；自機離快取中心超過 0.5S 像素才重畫
 *   （畫面上離自機最遠的框角約 0.84S，0.84 + 0.5 < 1.5，框內永遠在快取範圍裡）。只畫和範圍有交集的線
 */
export function blitHudMapRadar(c: CanvasRenderingContext2D, xf: Xf, sc: number, k: number, px: number, pz: number, S: number) {
  const E = 1.5 * S / sc, key = `${sc.toFixed(7)}|${k}|${S.toFixed(1)}`;
  if (!cacheRadar || cacheRadar.key !== key || Math.max(Math.abs(px - cacheRadar.cx), Math.abs(pz - cacheRadar.cz)) > 0.5 * S / sc) {
    const cv = canvas(3 * S, 3 * S); if (!cv) { drawHudMapLayers(c, xf, k, false, 0, 'monospace', [px - E, pz - E, px + E, pz + E]); return; }
    const g = cv.getContext('2d')!;
    drawHudMapLayers(g, [sc, 0, 0, sc, (E - px) * sc, (E - pz) * sc], k, false, 0, 'monospace', [px - E, pz - E, px + E, pz + E]);
    cacheRadar = { key, cv, cx: px, cz: pz, E };
  }
  const C = cacheRadar;
  c.save(); c.transform(xf[0], xf[1], xf[2], xf[3], xf[4], xf[5]);
  c.drawImage(C.cv, C.cx - C.E, C.cz - C.E, 2 * C.E, 2 * C.E);
  c.restore();
}
