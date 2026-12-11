// 46.64（導演：「日出跟黃昏，飛機還在用夜晚的光線，有夠不搭」）：天空與機體光照的一致性檢查（無瀏覽器）。
//   用 WorldView 每幀實際呼叫的同一組純函式（skyLight.ts：skyBlend → sceneLights → moonLight → skinFill / envParams）算出
//   05:00～08:00、16:00～19:30 每 15 分鐘：太陽方向、日光顏色／強度、天光、環境反射圖參數、機體補光（uSkinFill），
//   並和舊版（46.63）的公式並列。檢查：同一來源、連續（每分鐘變化不超過門檻）、晨昏有暖色側光、天光不是夜晚深藍、早晚對稱、
//   機體材質沒有夜晚開關。用法：node bundle.mjs test/aclight-test.ts out.cjs && node out.cjs（在 worktree 根目錄）
declare const process: any; declare const require: any;
import * as THREE from 'three';
import { solarLighting } from '../src/render/AtmosphereCycle';
import { skyBlend, sceneLights, moonLight, skinFill, envParams, skyHorizon, aircraftNight, AC_NIGHT, SUN_K, AMB_K, NIGHT_TINT, NIGHT_AMBIENT, HEMI_GLOW, type SkyPreset } from '../src/render/skyLight';
import { d03LampForHour } from '../src/render/d03Tex';

const fs = require('fs');
const src = (p: string) => fs.readFileSync(p, 'utf8') as string;
let fails = 0;
const check = (ok: boolean, msg: string) => { if (!ok) { fails++; console.log('  ✗ ' + msg); } };

// WorldView.ts 的天氣表（WorldView 要瀏覽器才能載入；這裡抄一份，下面靜態比對原始碼確定沒抄錯）
const P = (o: any): SkyPreset => o;
const WEATHER: Record<string, SkyPreset> = {
  clear: P({ top: 0x2a66c8, horizon: 0xb9d6ee, bottom: 0x8fb4d2, sea: 0x1d5682, fog: 0xb4d0e8, fogNear: 14000, fogFar: 110000, sunElev: 52, sunAz: 140, sunColor: 0xfff4e0, sunIntensity: 1.78, ambient: 0.215, envMul: 0.35, rain: 0, cloud: { lit: 0xffffff } }),
  cloudy: P({ top: 0x587aa6, horizon: 0xc8d2dc, bottom: 0x9aa8b6, sea: 0x2a5874, fog: 0xc0cbd6, fogNear: 7000, fogFar: 68000, sunElev: 45, sunAz: 150, sunColor: 0xf2f0ea, sunIntensity: 1.07, ambient: 0.523, envMul: 0.7, rain: 0, cloud: { lit: 0xf4f6f8 } }),
  dusk: P({ top: 0x26305c, horizon: 0xf2a25e, bottom: 0x8a5a50, sea: 0x5a6b8c, fog: 0xd89a6e, fogNear: 9000, fogFar: 80000, sunElev: 7, sunAz: 250, sunColor: 0xffa860, sunIntensity: 2.04, ambient: 0.246, envMul: 0.35, rain: 0, cloud: { lit: 0xffc490 } }),
  storm: P({ top: 0x454f5a, horizon: 0x8c969e, bottom: 0x626c74, sea: 0x2b3c47, fog: 0x87919a, fogNear: 2200, fogFar: 30000, sunElev: 40, sunAz: 120, sunColor: 0xcfd6dc, sunIntensity: 0.884, ambient: 0.677, envMul: 0.77, rain: 1, cloud: { lit: 0xb4bcc4 } }),
};
const STORM: Record<string, number> = { clear: 0, cloudy: 0.45, dusk: 0, storm: 1 };
const MOON_GROUND = 0.24;
const wv = src('src/render/WorldView.ts');
for (const [id, w] of Object.entries(WEATHER)) {
  const h = (n: number) => '0x' + n.toString(16).padStart(6, '0');
  const line = wv.split('\n').find((l) => l.trimStart().startsWith(id + ':') && l.includes('sunIntensity'));
  check(!!line && line.includes(`top: ${h(w.top)}`) && line.includes(`horizon: ${h(w.horizon)}`) && line.includes(`sunColor: ${h(w.sunColor)}`) && line.includes(`sunIntensity: ${w.sunIntensity},`) && line.includes(`ambient: ${w.ambient},`) && line.includes(`envMul: ${w.envMul},`), `天氣表 ${id} 和 WorldView.ts 不同`);
}
check(/export const MOON_GROUND = \{ value: 0\.24 \}/.test(wv), 'MOON_GROUND 不是 0.24');

/** 一個時刻：天空與機體實際拿到的值（新版：和 WorldView 同一組函式） */
interface Row { el: number; sun: THREE.Vector3; sunCol: THREE.Color; sunI: number; hemiCol: THREE.Color; hemiI: number; envI: number; envHz: number; envSunHex: number; envSunI: number; fill: THREE.Color; moonW: number; skyNight: number; skyDir: THREE.Vector3; envDir: THREE.Vector3; litDir: THREE.Vector3 }
function now(id: string, hour: number): Row {
  const a = WEATHER[id];
  const sky = skyBlend(a, a, 1, hour, 1), sun = sky.sun.clone();      // WorldView.transitionWeather
  const L = sceneLights(sky.w, sun.y, sky.glow);      // applyWeatherLighting
  const sunCol = L.sunCol.clone(), hemiCol = L.hemiSky.clone();
  let sunI = L.sunI, litDir = sun.clone();
  const m = solarLighting((hour + 11.1) % 24), moon = new THREE.Vector3(m.x, m.y, m.z).normalize();
  const ml = moonLight(sun.y, moon, 1, STORM[id], MOON_GROUND);
  if (ml.mw > 0.001) { litDir = moon.clone(); sunCol.copy(ml.color); sunI = Math.max(sunI, ml.intensity); }
  const fill = skinFill(new THREE.Color(), hemiCol, L.hemiI, sunCol, sunI, 1);      // WorldView.update → SKIN_FILL
  const e = envParams(sky.w, sun.y, sky.glow);      // updateEnvironment → buildSkyEnvironment（太陽方向 = this.sunDir）
  return { el: sky.sunEl, sun, sunCol, sunI, hemiCol, hemiI: L.hemiI, envI: sky.envIntensity, envHz: e.horizon, envSunHex: e.sunHex, envSunI: e.sunI, fill, moonW: ml.mw, skyNight: sky.nightBase, skyDir: sun.clone(), envDir: sun.clone(), litDir };
}
/** 舊版（46.63）WorldView.transitionWeather／applyWeatherLighting／updateEnvironment 的公式（照抄，只用來列對照表） */
function before(id: string, hour: number): Row {
  const a = WEATHER[id], c1 = new THREE.Color(), c2 = new THREE.Color();
  const phase = (hour - 12) * Math.PI / 12, lat = 24 * Math.PI / 180, ease = (t: number) => t * t * (3 - 2 * t), cl = (v: number) => Math.max(0, Math.min(1, v));
  const x = -Math.sin(phase), y = Math.cos(phase) * Math.cos(lat), z = Math.cos(phase) * Math.sin(lat);
  const daylight = ease(cl((y + 0.15) / 0.49)), direct = ease(cl(y / 0.38)), warm = direct * (1 - ease(cl((y - 0.1) / 0.54)));
  const sun = new THREE.Vector3(x, y, z).normalize();
  const tint = (v: number, night: number) => c1.setHex(v).lerp(c2.setHex(night), 1 - daylight).getHex();
  const w = { ...a, top: tint(a.top, NIGHT_TINT.top), horizon: tint(a.horizon, NIGHT_TINT.horizon), sea: tint(a.sea, NIGHT_TINT.sea),
    sunColor: c1.setHex(a.sunColor).lerp(c2.setHex(0xff995e), warm * 0.85).getHex(), sunIntensity: a.sunIntensity * direct, ambient: NIGHT_AMBIENT + (a.ambient - NIGHT_AMBIENT) * daylight };
  const dim = 1 - 0.3 * w.rain;
  const sunCol = new THREE.Color().setHex(w.sunColor).convertSRGBToLinear(); let sunI = w.sunIntensity * SUN_K * Math.PI * dim, litDir = sun.clone();
  const hemiCol = new THREE.Color().setHex(w.horizon).convertSRGBToLinear(), hemiI = w.ambient * AMB_K * Math.PI * dim;
  const m = solarLighting((hour + 11.1) % 24), moon = new THREE.Vector3(m.x, m.y, m.z).normalize();
  const sEl = Math.asin(y) * 180 / Math.PI, tN = cl((-6 - sEl) / 6), up = cl((moon.y - 0.01) / 0.2);
  const mw = tN * tN * (3 - 2 * tN) * up * up * (3 - 2 * up) * (1 - 0.8 * STORM[id]);
  if (mw > 0.001) { litDir = moon.clone(); sunCol.setRGB(0.55, 0.68, 1.0); sunI = Math.max(sunI, MOON_GROUND * SUN_K * Math.PI * mw); }
  const fill = hemiCol.clone().multiplyScalar(hemiI * 1.6).add(sunCol.clone().multiplyScalar(sunI * 0.4));
  const low = cl(1 - y / 0.5) * direct * (1 - 0.8 * w.rain);
  const envHz = new THREE.Color(w.horizon).lerp(new THREE.Color(w.sunColor), 0.45 * low * low).getHex();
  return { el: sEl, sun, sunCol, sunI, hemiCol, hemiI, envI: 0.78 + daylight * 0.22, envHz, envSunHex: w.sunColor, envSunI: Math.min(w.sunIntensity, 1.2), fill, moonW: mw, skyNight: 1 - daylight, skyDir: sun.clone(), envDir: sun.clone(), litDir };
}

const lum = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const hex = (c: THREE.Color) => '#' + c.clone().convertLinearToSRGB().getHexString();
const rb = (c: THREE.Color) => (c.b / Math.max(1e-6, c.r)).toFixed(2);
const hm = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
const noon = now('clear', 12), noonOld = before('clear', 12);
const times: number[] = [];
for (let t = 5; t <= 8 + 1e-9; t += 0.25) times.push(t);
for (let t = 16; t <= 19.5 + 1e-9; t += 0.25) times.push(t);
console.log('晴天（clear）。日光強度／天光強度 = 光源 intensity；補光 = uSkinFill 亮度（相對中午）；B/R = 藍／紅比（< 0.6 偏暖，深藍夜色約 6）；env = scene.environmentIntensity；夜 = 天空的夜色比例 nightBase；月 = 月光權重');
console.log('時刻   仰角  | 舊：日光色  強度  B/R | 天光色   強度 B/R | env  補光  地平線   | 新：日光色  強度  B/R | 天光色   強度 B/R | env  補光  地平線   | 夜   月');
for (const t of times) {
  const o = before('clear', t), n = now('clear', t);
  const f = (r: Row, ref: Row) => `${hex(r.sunCol)} ${r.sunI.toFixed(2).padStart(5)} ${rb(r.sunCol).padStart(4)} | ${hex(r.hemiCol)} ${r.hemiI.toFixed(2)} ${rb(r.hemiCol).padStart(4)} | ${r.envI.toFixed(2)} ${(lum(r.fill) / lum(ref.fill)).toFixed(2)} #${r.envHz.toString(16).padStart(6, '0')}`;
  console.log(`${hm(t)} ${n.el.toFixed(1).padStart(5)}° | ${f(o, noonOld)} | ${f(n, noon)} | ${n.skyNight.toFixed(2)} ${n.moonW.toFixed(2)}`);
}
console.log(`中午 12:00 舊／新：日光 ${noonOld.sunI.toFixed(3)}／${noon.sunI.toFixed(3)}  天光 ${noonOld.hemiI.toFixed(3)}／${noon.hemiI.toFixed(3)}  補光 ${lum(noonOld.fill).toFixed(3)}／${lum(noon.fill).toFixed(3)}`);

// 1. 同一來源：天空、日光、環境反射圖的太陽方向都 = solarLighting(時刻)；環境反射圖的日光色 = 日光的色碼；天光色、環境反射圖的地平線色 = 同一個 skyHorizon（天光的暖色權重是 60%）；補光 = 天光＋日光
for (const id of Object.keys(WEATHER)) for (let t = 4; t <= 20.5; t += 1 / 12) {
  const n = now(id, t), s = solarLighting(t), sd = new THREE.Vector3(s.x, s.y, s.z).normalize();
  check(n.skyDir.distanceTo(sd) < 1e-9 && n.envDir.distanceTo(sd) < 1e-9, `${id} ${hm(t)} 太陽方向不是同一個`);
  if (n.moonW <= 0.001) {
    check(n.litDir.distanceTo(sd) < 1e-9, `${id} ${hm(t)} 直射光方向 ≠ 太陽`);
    check(new THREE.Color().setHex(n.envSunHex).convertSRGBToLinear().equals(n.sunCol), `${id} ${hm(t)} 環境反射圖的太陽顏色 ≠ 日光顏色`);
  }
  { const sky = skyBlend(WEATHER[id], WEATHER[id], 1, t, 1);
    check(n.envHz === skyHorizon(sky.w, sky.sun.y, sky.glow) && new THREE.Color().setHex(skyHorizon(sky.w, sky.sun.y, sky.glow, 0.45 * HEMI_GLOW)).convertSRGBToLinear().equals(n.hemiCol), `${id} ${hm(t)} 天光色、環境反射圖地平線色不是同一個來源`); }
  const f = n.hemiCol.clone().multiplyScalar(n.hemiI * 1.6).add(n.sunCol.clone().multiplyScalar(n.sunI * 0.4));
  check(Math.abs(f.r - n.fill.r) + Math.abs(f.g - n.fill.g) + Math.abs(f.b - n.fill.b) < 1e-9, `${id} ${hm(t)} 機體補光不是由天光＋日光算的`);
}
// 2. 連續：04:00～20:30 每分鐘，各量的變化不超過中午值的 10%（= 從 0 到中午的亮度至少要 10 分鐘；新、舊都量；月光交接、色碼量化也算在內）。
//    日光、日光 RGB 用實際照度（顏色 × 強度），日輪出地平線（−1.5°～+1.5°，約 13 分鐘）是最快的一段。
//    另外每 2 秒取樣一次（有日／夜開關、門檻跳變就會抓到）
const jumps: Record<string, [number, string, number, string]> = {};
for (const id of Object.keys(WEATHER)) {
  const refN = now(id, 12), refO = before(id, 12);
  let pn = now(id, 4), po = before(id, 4);
  for (let m = 4 * 60 + 1; m <= 20.5 * 60; m++) {
    const t = m / 60, n = now(id, t), o = before(id, t);
    const metric = (c: Row, p: Row, ref: Row): Record<string, number> => ({
      日光: Math.abs(c.sunI * lum(c.sunCol) - p.sunI * lum(p.sunCol)) / (ref.sunI * lum(ref.sunCol)),
      日光RGB: Math.max(...(['r', 'g', 'b'] as const).map((k) => Math.abs(c.sunI * c.sunCol[k] - p.sunI * p.sunCol[k]))) / (ref.sunI * Math.max(ref.sunCol.r, ref.sunCol.g, ref.sunCol.b)),
      天光: Math.abs(c.hemiI * lum(c.hemiCol) - p.hemiI * lum(p.hemiCol)) / (ref.hemiI * lum(ref.hemiCol)),
      補光: Math.abs(lum(c.fill) - lum(p.fill)) / lum(ref.fill),
      環境反射: Math.abs(c.envI - p.envI) + Math.abs(c.envSunI - p.envSunI) / Math.max(0.2, ref.envSunI),
    });
    const dn = metric(n, pn, refN), dO = metric(o, po, refO);
    for (const k of Object.keys(dn)) {
      const j = jumps[k] ||= [0, '', 0, ''];
      if (dn[k] > j[0]) { j[0] = dn[k]; j[1] = `${id} ${hm(t)}`; }
      if (dO[k] > j[2]) { j[2] = dO[k]; j[3] = `${id} ${hm(t)}`; }
    }
    pn = n; po = o;
  }
}
console.log('每分鐘最大變化（相對中午值）新／舊：' + Object.entries(jumps).map(([k, j]) => `${k} ${(j[0] * 100).toFixed(2)}%（${j[1]}）／${(j[2] * 100).toFixed(2)}%（${j[3]}）`).join('、'));
for (const [k, j] of Object.entries(jumps)) check(j[0] < 0.10, `${k} 每分鐘變化 ${(j[0] * 100).toFixed(2)}% ≥ 10%（${j[1]}）`);
// 每 2 秒：新、舊都量。日光色、天光色經過 8 位元色碼（#rrggbb），一階的量化就有 2～3%，所以門檻 4%；日／夜開關這類跳變會是幾十 %
for (const [name, fn] of [['新', now], ['舊', before]] as const) {
  let worst = 0, at = '';
  for (const id of Object.keys(WEATHER)) {
    const ref = fn(id, 12), rs = ref.sunI * Math.max(ref.sunCol.r, ref.sunCol.g, ref.sunCol.b), ra = ref.hemiI * lum(ref.hemiCol), rf = lum(ref.fill);
    let p = fn(id, 4);
    for (let sec = 4 * 3600 + 2; sec <= 20.5 * 3600; sec += 2) {
      const c = fn(id, sec / 3600);
      const d = Math.max(...(['r', 'g', 'b'] as const).map((k) => Math.abs(c.sunI * c.sunCol[k] - p.sunI * p.sunCol[k]) / rs), Math.abs(c.hemiI * lum(c.hemiCol) - p.hemiI * lum(p.hemiCol)) / ra,
        Math.abs(lum(c.fill) - lum(p.fill)) / rf, Math.abs(c.envI - p.envI), Math.abs(c.envSunI - p.envSunI) / Math.max(0.2, ref.envSunI));
      if (d > worst) { worst = d; at = `${id} ${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`; }
      p = c;
    }
  }
  console.log(`${name}：每 2 秒最大變化 ${(worst * 100).toFixed(3)}%（${at}）`);
  if (name === '新') check(worst < 0.04, `2 秒內變化 ${(worst * 100).toFixed(3)}%（${at}）：有跳變`);
}
// 3. 晨昏：太陽在地平線上 2°～10° 時，日光是暖色（B/R < 0.6）、至少中午的 25%；天光不是夜晚深藍（B/R 比白天的天色 3.5 低；夜色約 6.7），
//    天光亮度至少中午的 40%；補光至少中午的 15%（舊版 1%～8%）；太陽 −3°～15° 地平線（環境反射圖、天光）比白天的天色暖
for (let m = 4 * 60; m <= 20.5 * 60; m++) {
  const t = m / 60, n = now('clear', t), e = n.el;
  if (e >= 2 && e <= 10) {
    check(n.sunCol.b / n.sunCol.r < 0.6, `${hm(t)} 仰角 ${e.toFixed(1)}° 日光不夠暖（B/R ${rb(n.sunCol)}）`);
    check(n.sunI >= 0.25 * noon.sunI, `${hm(t)} 仰角 ${e.toFixed(1)}° 日光只有中午的 ${(n.sunI / noon.sunI * 100).toFixed(0)}%`);
    check(n.hemiCol.b / n.hemiCol.r < 0.95 * noon.hemiCol.b / noon.hemiCol.r, `${hm(t)} 仰角 ${e.toFixed(1)}° 天光比白天還藍（夜晚的深藍）（B/R ${rb(n.hemiCol)}）`);
    check(n.hemiI * lum(n.hemiCol) >= 0.4 * noon.hemiI * lum(noon.hemiCol), `${hm(t)} 仰角 ${e.toFixed(1)}° 天光太暗`);
    check(lum(n.fill) >= 0.15 * lum(noon.fill), `${hm(t)} 仰角 ${e.toFixed(1)}° 機體補光只有中午的 ${(lum(n.fill) / lum(noon.fill) * 100).toFixed(0)}%`);
  }
  if (e >= -3 && e <= 15) { const c = new THREE.Color(n.envHz), d = new THREE.Color(WEATHER.clear.horizon); check(c.b / c.r < 0.97 * d.b / d.r, `${hm(t)} 仰角 ${e.toFixed(1)}° 地平線沒有比白天暖 #${n.envHz.toString(16)}`); }
  // 月光（夜晚的直射光）只在太陽 −6° 以下；太陽在地平線上時天空沒有夜色
  if (e > -6) check(n.moonW === 0, `${hm(t)} 太陽 ${e.toFixed(1)}° 就有月光`);
  if (e > 0.5) check(n.envI > 0.86, `${hm(t)} 太陽 ${e.toFixed(1)}° 環境反射還是夜晚的強度`);
}
// 4. 早晚對稱（同一個太陽仰角，光照一樣）
for (let k = 0; k <= 3; k += 1 / 12) {
  const a = now('clear', 6 + k), b = now('clear', 18 - k);
  check(Math.abs(a.sunI - b.sunI) < 1e-9 && Math.abs(a.hemiI - b.hemiI) < 1e-9 && a.sunCol.equals(b.sunCol) && a.hemiCol.equals(b.hemiCol), `早晚不對稱 ${hm(6 + k)} / ${hm(18 - k)}`);
}
// 5. 08:00～16:00（太陽 27° 以上）和舊版一樣（白天不受影響）
for (const id of Object.keys(WEATHER)) for (let t = 8; t <= 16; t += 0.25) {
  const o = before(id, t), n = now(id, t);
  check(Math.abs(o.sunI - n.sunI) < 1e-6 && Math.abs(o.hemiI - n.hemiI) < 1e-6 && o.sunCol.getHex() === n.sunCol.getHex() && o.hemiCol.getHex() === n.hemiCol.getHex() && Math.abs(o.envI - n.envI) < 1e-9, `${id} ${hm(t)} 白天的光照和舊版不同`);
}
// 6. 機體材質沒有夜晚的開關（只吃場景的日光、天光、環境反射圖、uSkinFill）；路燈的時段是連續漸變
const gm = src('src/render/GltfModels.ts'), md = src('src/render/models.ts');
for (const [name, s] of [['GltfModels.ts', gm], ['models.ts', md]] as const) check(!/U_D3LAMP|uNightAmount|NIGHT_SKY|nightBase|isNight|d03LampForHour/.test(s), `${name} 的機體材質有夜晚開關`);
check(/skyBlend\(a, b, mix, hour, solarMix\)/.test(wv) && /sceneLights\(w, this\.sunDir\.y, this\.skyGlow\)/.test(wv) && /envParams\(this\.weather, this\.sunDir\.y, this\.skyGlow\)/.test(wv) && /skinFill\(SKIN_FILL\.value, this\.hemi\.color, this\.hemi\.intensity, this\.sun\.color, this\.sun\.intensity, SKIN_FILL\.k\)/.test(wv) && /moonLight\(this\.sunDir\.y/.test(wv), 'WorldView 沒有用 skyLight 的函式');
check(/uniform vec3 uSkinFill;/.test(gm) && /reflectedLight\.indirectDiffuse \+= uSkinFill/.test(gm), 'GltfModels 的 uSkinFill 著色器不見了');
check(/AC_NIGHT_GLSL/.test(gm) && /RE_Direct\(acMoon,/.test(gm) && /addAircraftNight\(mat\)/.test(gm) && /addAircraftNight\(pm\)/.test(gm) && /addAircraftNight\(m\)/.test(md), '46.75 機體夜間月光的著色器（蒙皮、座艙玻璃、程序模型）不見了');
check(/aircraftNight\(this\.sunDir, sky\.w\.sunColor, moon, solarMix, this\.cgStorm\)/.test(wv) && /AC_NIGHT_U\.uAcMoonCol\.value\.copy\(an\.col\)/.test(wv), 'WorldView 沒有用 skyLight.aircraftNight 設定機體夜間月光');
let lampJump = 0; for (let m = 1; m < 24 * 60; m++) lampJump = Math.max(lampJump, Math.abs(d03LampForHour(m / 60) - d03LampForHour((m - 1) / 60)));
check(lampJump < 0.04, `路燈每分鐘變化 ${lampJump.toFixed(3)}`);

// 7. 46.72（導演：06:00／18:00 地面、市區是深紅橘色，飛機背光面是深藍紫色）：飛機背光面的環境光 vs 地面的受光，色相要一致。
//   飛機背光面（水平、背對太陽的法線）= 天光（天、地各半）＋ uSkinFill ＋ 環境反射圖的漫射（天頂 1/4、地平線 1/2、下半部 1/4 × environmentIntensity）
//   地面（朝上的平地）= 天光（天空色 ×（1 + 1.6），WorldView 地面材質多補 1.6 倍）＋ 日光 × 太陽高度
//   比較 B/R（藍／紅）、G/R；同時列出 46.71 的天光算法（沒有散射光）對照
{
  const lin = (h: number) => new THREE.Color().setHex(h).convertSRGBToLinear();
  const amb = (id: string, t: number, old: boolean) => {
    const a = WEATHER[id], sky = skyBlend(a, a, 1, t, 1), n = now(id, t);
    const low = Math.max(0, Math.min(1, 1 - sky.sun.y / 0.5)) * sky.glow * (1 - 0.8 * sky.w.rain);
    const hz0 = (k: number) => new THREE.Color().setHex(sky.w.horizon).lerp(new THREE.Color().setHex(sky.w.sunColor), k * low * low).getHex();
    const hemiSky = old ? lin(hz0(0.45 * HEMI_GLOW)) : n.hemiCol, hemiGround = old ? lin(sky.w.sea) : sceneLights(sky.w, sky.sun.y, sky.glow).hemiGround.clone();
    const e = envParams(sky.w, sky.sun.y, sky.glow);
    const top = lin(old ? sky.w.top : e.top), hz = lin(old ? hz0(0.45) : e.horizon), env = top.multiplyScalar(0.25).add(hz.multiplyScalar(0.5)).add(e.bottom.clone().multiplyScalar(0.25)).multiplyScalar(sky.envIntensity * e.skyMul * Math.PI);
    const fill = skinFill(new THREE.Color(), hemiSky, n.hemiI, n.sunCol, n.sunI, 1);
    const ac = hemiSky.clone().add(hemiGround).multiplyScalar(0.5 * n.hemiI).add(fill).add(env);
    const ter = hemiSky.clone().multiplyScalar(n.hemiI * 2.6).add(n.sunCol.clone().multiplyScalar(n.sunI * Math.max(0, n.litDir.y)));
    const refl = lin(old ? sky.w.top : e.top).add(lin(old ? hz0(0.45) : e.horizon)).multiplyScalar(0.5);      // 機體金屬面反射的上半球天色（天頂、地平線各半）
    return { ac, ter, refl };
  };
  const br = (c: THREE.Color) => c.b / Math.max(1e-6, c.r), gr = (c: THREE.Color) => c.g / Math.max(1e-6, c.r);
  console.log('飛機背光面環境光 vs 地面受光（clear）：時刻 | 46.71 飛機 B/R G/R | 新 飛機 B/R G/R | 地面 B/R G/R | 新 飛機/地面 B/R 比 | 反射天色 46.71 → 新');
  for (const t of [6, 6.25, 18, 17.75, 18.25, 6.5, 17.5, 12, 22]) {
    const o = amb('clear', t, true), n = amb('clear', t, false), ratio = br(n.ac) / br(n.ter);
    console.log(`  ${hm(t)} | ${br(o.ac).toFixed(2)} ${gr(o.ac).toFixed(2)} ${hex(o.ac.clone().multiplyScalar(1 / Math.max(o.ac.r, o.ac.g, o.ac.b)))} | ${br(n.ac).toFixed(2)} ${gr(n.ac).toFixed(2)} ${hex(n.ac.clone().multiplyScalar(1 / Math.max(n.ac.r, n.ac.g, n.ac.b)))} | ${br(n.ter).toFixed(2)} ${gr(n.ter).toFixed(2)} | ${ratio.toFixed(2)} | ${hex(o.refl)} B/R ${br(o.refl).toFixed(2)} → ${hex(n.refl)} B/R ${br(n.refl).toFixed(2)}`);
  }
  for (const id of ['clear', 'dusk', 'cloudy']) for (const t of [6, 6.25, 18, 18.25]) {
    const n = amb(id, t, false), o = amb(id, t, true);
    check(br(n.ac) < 1.0, `${id} ${hm(t)} 飛機背光面還是偏藍（B/R ${br(n.ac).toFixed(2)}）`);
    check(br(n.ac) / br(n.ter) < 2.2, `${id} ${hm(t)} 飛機背光面和地面色相差太多（B/R ${br(n.ac).toFixed(2)} vs ${br(n.ter).toFixed(2)}）`);
    check(br(n.ac) < br(o.ac) - 0.1 || br(o.ac) < 1.0, `${id} ${hm(t)} 沒有比 46.71 暖`);
    check(br(n.refl) < 1.0 && br(n.refl) <= br(o.refl) + 0.05, `${id} ${hm(t)} 機體反射的天色還是偏藍（B/R ${br(n.refl).toFixed(2)}）`);
  }
  for (const id of Object.keys(WEATHER)) for (const t of [12, 22]) {      // 中午、夜晚：和 46.71 一樣
    const n = amb(id, t, false), o = amb(id, t, true);
    check(Math.abs(br(n.ac) - br(o.ac)) < 1e-6 && Math.abs(gr(n.ac) - gr(o.ac)) < 1e-6 && n.refl.equals(o.refl), `${id} ${hm(t)} 中午／夜晚的機體環境光變了`);
  }
  { const n = amb('clear', 12, false); check(br(n.ac) / br(n.ter) > 0.6 && br(n.ac) / br(n.ter) < 1.8, `12:00 飛機與地面色相差太多`); }
  { const n = amb('clear', 22, false); check(br(n.ac) > 1 && br(n.ter) > 1, `22:00 夜晚應該都是藍色調`); }
}

// 8. 46.75（導演：「夜晚飛機太暗，要反射月光；夜裡飛機要比地面亮很多很多」）：機體專用的夜間月光（skyLight.aircraftNight）。
//   同一個法線（朝機體月光方向）、同一個反照率（0.5）下，機體受光面 vs 地面受光面的亮度（線性；機體另列經 ACES 色調對應後的畫面值，地面不經色調對應）。
//   機體 = 場景直射光（夜裡是月光）＋（天光＋補光 uSkinFill＋環境反射圖漫射）× amb ＋ 機體月光；地面 = 場景直射光＋天光（法線）＋ 1.6 × 朝上天光，× 地面亮度係數 gk
{
  const REF_FLAT: Record<string, number> = { clear: 1.408, cloudy: 1.266, dusk: 0.6425, storm: 1.104 };
  check(/const REF_FLAT: Record<string, number> = \{ clear: 1\.408, cloudy: 1\.266, dusk: 0\.6425, storm: 1\.104 \};/.test(wv), 'REF_FLAT 和 WorldView.ts 不同');
  const lin = (h: number) => new THREE.Color().setHex(h).convertSRGBToLinear();
  const ALB = 0.5, EXPO = 1.05;
  const aces = (x: number) => { const v = x * EXPO / 0.6; return Math.min(1, (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081)); };
  const lit = (id: string, t: number) => {
    const a = WEATHER[id], sky = skyBlend(a, a, 1, t, 1), n = now(id, t), L = sceneLights(sky.w, sky.sun.y, sky.glow);
    const m = solarLighting((t + 11.1) % 24), moon = new THREE.Vector3(m.x, m.y, m.z).normalize();
    const cp = (o: ReturnType<typeof aircraftNight>) => ({ w: o.w, dir: o.dir.clone(), col: o.col.clone(), amb: o.amb, dirK: o.dirK });
    const an = cp(aircraftNight(sky.sun, sky.w.sunColor, moon, 1, STORM[id]));
    const d0 = AC_NIGHT.dim, d1 = AC_NIGHT.dimDusk; AC_NIGHT.dim = AC_NIGHT.dimDusk = 0; const an75 = cp(aircraftNight(sky.sun, sky.w.sunColor, moon, 1, STORM[id])); AC_NIGHT.dim = d0; AC_NIGHT.dimDusk = d1;      // 46.75 的公式（沒有整體 × k）
    // 受光面的法線：朝機體月光方向，或朝太陽（仰角同樣墊到 ≥ 0.42），取機體比較亮的那個（晨昏是太陽那側、夜裡是月光那側）；地面用同一個法線
    const r1 = litN(an.dir.clone()), r2 = litN(new THREE.Vector3(sky.sun.x, Math.max(sky.sun.y, 0.42), sky.sun.z).normalize());
    return r1.a75 >= r2.a75 ? r1 : r2;
    function litN(N: THREE.Vector3) {
    const hemi = (nm: THREE.Vector3) => L.hemiGround.clone().lerp(L.hemiSky, 0.5 + 0.5 * nm.y).multiplyScalar(L.hemiI);
    const direct = n.sunCol.clone().multiplyScalar(n.sunI * Math.max(0, N.dot(n.litDir)));
    const e = envParams(sky.w, sky.sun.y, sky.glow);
    const env = lin(e.top).multiplyScalar(0.25).add(lin(e.horizon).multiplyScalar(0.5)).add(e.bottom.clone().multiplyScalar(0.25)).multiplyScalar(sky.envIntensity * e.skyMul * Math.PI);
    const ind = hemi(N).add(n.fill).add(env);
    const acOld = direct.clone().add(ind), acNew = direct.clone().multiplyScalar(an.dirK).add(ind.clone().multiplyScalar(an.amb)).add(an.col.clone().multiplyScalar(Math.max(0, N.dot(an.dir))));
    const ac75 = direct.clone().multiplyScalar(an75.dirK).add(ind.clone().multiplyScalar(an75.amb)).add(an75.col.clone().multiplyScalar(Math.max(0, N.dot(an75.dir))));
    const se = Math.max(0.15, sky.sun.y), flat = sky.w.ambient * AMB_K + sky.w.sunIntensity * SUN_K * se, gk = clamp01(REF_FLAT[id] / flat);
    const ground = direct.clone().add(hemi(N)).add(hemi(new THREE.Vector3(0, 1, 0)).multiplyScalar(1.6)).multiplyScalar(gk);
    const k = ALB / Math.PI;
    return { el: sky.sunEl, moonEl: Math.asin(moon.y) * 180 / Math.PI, an, g: lum(ground) * k, o: lum(acOld) * k, a: lum(acNew) * k, a75: lum(ac75) * k, sa: aces(lum(acNew) * k), so: aces(lum(acOld) * k) };
    }
  };
  function clamp01(v: number) { return Math.max(0.5, Math.min(1.5, v)); }
  console.log(`夜間機體受光面 vs 地面受光面（clear；同法線、反照率 ${ALB}；AC_NIGHT moon ${AC_NIGHT.moon} amb ${AC_NIGHT.amb} lowMoon ${AC_NIGHT.lowMoon} dim ${AC_NIGHT.dim} dimDusk ${AC_NIGHT.dimDusk}）。舊 = 46.74；46.75 = 機體夜間月光初版；新 = 46.76（導演：太亮了，降低 40%）`);
  console.log('時刻   太陽   月亮  | 權重 | 地面    | 機體 舊  46.75  新     | 新/46.75 | 機體/地面 舊 46.75 新 | 相鄰變化 | 畫面（ACES）46.75 新');
  const rows: [number, ReturnType<typeof lit>][] = [];
  for (let t = 17; t <= 31.0 + 1e-9; t += 0.5) {
    const h = t % 24, r = lit('clear', h), pr = rows.length ? rows[rows.length - 1][1] : null; rows.push([h, r]);
    const step = pr ? `${((r.a - pr.a) / Math.max(r.a, pr.a) * 100).toFixed(1).padStart(6)}%` : '      -';
    console.log(`${hm(h)} ${r.el.toFixed(1).padStart(6)}° ${r.moonEl.toFixed(1).padStart(5)}° | ${r.an.w.toFixed(2)} | ${r.g.toFixed(4)} | ${r.o.toFixed(4)} ${r.a75.toFixed(4)} ${r.a.toFixed(4)} | ${(r.a / r.a75).toFixed(3)} | ${(r.o / r.g).toFixed(2)} ${(r.a75 / r.g).toFixed(2).padStart(6)} ${(r.a / r.g).toFixed(2).padStart(6)} | ${step} | ${aces(r.a75).toFixed(3)} ${r.sa.toFixed(3)}`);
  }
  // 19:00～05:00（四種天氣）：46.76 機體 = 46.75 的 0.6 ± 0.03 倍；機體仍 ≥ 地面 2.4 倍（46.75 的 4 倍 × 0.6）
  let rMin = 9, rMax = 0;
  for (const id of Object.keys(WEATHER)) for (let t = 19; t <= 29 + 1e-9; t += 0.5) {
    const r = lit(id, t % 24), q = r.a / r.a75; rMin = Math.min(rMin, q); rMax = Math.max(rMax, q);
    check(Math.abs(q - 0.6) <= 0.03, `${id} ${hm(t % 24)} 機體是 46.75 的 ${q.toFixed(3)} 倍（要 0.6 ± 0.03）`);
    check(r.a >= 2.4 * r.g, `${id} ${hm(t % 24)} 機體受光面只有地面的 ${(r.a / r.g).toFixed(2)} 倍（< 2.4）`);
  }
  console.log(`  19:00～05:00 四種天氣：機體 46.76 / 46.75 = ${rMin.toFixed(4)}～${rMax.toFixed(4)}`);
  // 連續：晨昏到夜裡（太陽 10° 以下）相鄰 30 分鐘機體受光面變化不超過 25%；每分鐘不超過 3%（沒有跳變）
  for (let i = 1; i < rows.length; i++) {
    const [h0, p] = rows[i - 1], [h1, c] = rows[i];
    if (p.el < 10 || c.el < 10) check(Math.abs(c.a - p.a) / Math.max(c.a, p.a) <= 0.25, `${hm(h0)}→${hm(h1)} 機體受光面變化 ${(Math.abs(c.a - p.a) / Math.max(c.a, p.a) * 100).toFixed(0)}% > 25%`);
  }
  for (const id of Object.keys(WEATHER)) {
    let worst = 0, at = '', p = lit(id, 17);
    for (let m = 17 * 60 + 1; m <= 31 * 60; m++) {
      const c = lit(id, (m / 60) % 24);
      if (c.el < 10 || p.el < 10) { const d = Math.abs(c.a - p.a) / Math.max(c.a, p.a); if (d > worst) { worst = d; at = hm((m / 60) % 24); } }
      p = c;
    }
    console.log(`  ${id}：太陽 10° 以下時，機體受光面每分鐘最大變化 ${(worst * 100).toFixed(2)}%（${at}）`);
    check(worst < 0.03, `${id} 機體夜間受光每分鐘變化 ${(worst * 100).toFixed(2)}%（${at}）：有跳變`);
  }
  // 太陽 +10° 以上沒有機體夜間光：倍率 1、顏色 0 → 機體光照和 46.74 完全一樣；08:00～16:00 另外逐 15 分鐘確認
  for (const id of Object.keys(WEATHER)) for (let m = 4 * 60; m <= 20.5 * 60; m++) {
    const t = m / 60, r = lit(id, t);
    if (r.el >= 10) check(r.an.amb === 1 && r.an.dirK === 1 && r.an.col.r === 0 && r.an.col.g === 0 && r.an.col.b === 0 && r.a === r.o, `${id} ${hm(t)} 太陽 ${r.el.toFixed(1)}° 機體就有夜間月光`);
  }
  let dayDiff = 0; for (const id of Object.keys(WEATHER)) for (let t = 8; t <= 16 + 1e-9; t += 0.25) { const r = lit(id, t); dayDiff = Math.max(dayDiff, Math.abs(r.a - r.o)); }
  console.log(`  08:00～16:00 四種天氣：機體受光面 新－舊 最大差 ${dayDiff}`);
  check(dayDiff === 0, '白天機體光照變了');
}

if (fails) { console.log(`aclight-test 失敗 ${fails} 項`); process.exit(1); }
console.log('aclight-test 通過');
