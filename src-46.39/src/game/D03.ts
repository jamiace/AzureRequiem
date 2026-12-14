import * as THREE from 'three';
import { GroundUnit, GroundKind } from './Ground';
import { groundHeight as terrainHeight, terrainHeightSigned, d03Cover, staticTopHeight as topHeight } from '../world/terrain';      // 第 45.92 版：屋頂高度改用 staticTopHeight（每次出擊都一樣）
import { M3_CENTER } from './m3Geo';
import { d03ShoreDist } from '../world/d03Water';

/**
 * 第三關（第 45.25 版，地圖預覽）：新北市淡水區・八里區一帶（真實地形放大 2 倍）的地面單位。
 * 情境（導演指定）：我方港口遭襲。港內是我方艦隊與防空；目前沒有任務，只放單位。
 * 座標：遊戲座標（x 東、z 南，公尺）；原點＝淡水河口。台北港在原點西南約 7 km（真實約 3.5 km）。
 */

/**
 * 45.83（導演：第三關的 DDG 數量減少 2/3）：全關 32 艘 → 11 艘【提案：各區平均留 1/3】
 *   港內停泊 3 → 1、外海巡航 5 → 2（留 45.25 原本的兩艘）、淡水河內 24 → 8（沿河每三艘留一艘，分布不變、間距變成約 3.9 km）。
 */
/** 停在台北港內港碼頭邊的我方艦艇：位置與船頭方向（yaw：0 = 朝北、往東為正） */
export const D03_DOCKED = [
  { x: -5904, z: 4104, yaw: 1.14, name: 'DDG-1001 MONSOOR' },
];
/** 外海巡航的我方艦艇：繞圈的圓心與半徑 */
export const D03_PATROL = [
  { cx: -16000, cz: -6000, r: 3200, name: 'DDG-1003 TAMSUI' },
  { cx: 2000, cz: -14000, r: 3000, name: 'DDG-1004 BALI' },
  // 45.51 在河口外海加的 GUANYIN、HONGSHULIN、LINKOU 三艘，45.83 依導演指示拿掉
];
/** 防空陣地的分布中心（各自在附近找平坦的地方）：台北港港區、八里沿岸、觀音山北麓、淡水河北岸、淡水市區後方的丘陵 */
const AA_SITES = [
  { x: -7500, z: 5600, r: 1800, n: 5 },
  { x: -3000, z: 4200, r: 1500, n: 3 },
  { x: 2500, z: 6500, r: 2200, n: 3 },
  { x: 3000, z: -1500, r: 1600, n: 3 },
  { x: 9000, z: -4000, r: 2500, n: 3 },
];
/**
 * 45.51（導演指定：友軍佈建增加很多很多，一路從出海口到會議中心、新北高譚市整塊都有一大堆友軍）：
 *   沿淡水河兩岸往上游、觀音山兩側、五股／蘆洲／三重／新莊／泰山／板橋布防空砲與飛彈車【提案】（虛構配置，不參照真實部署）。
 *   只放在空地上（河濱公園、農地、草地；建成區比例 < 0.35），避免砲位卡在樓房裡；彼此至少相隔 420 m。
 */
const AA_SITES_2 = [      // 45.53（導演：我方單位不夠多）：每區數量加倍
  { x: 6000, z: 1500, r: 2500, n: 12 },       // 淡水河北岸（淡水市區到竹圍）
  { x: 4000, z: 6500, r: 2200, n: 12 },       // 八里左岸
  { x: 9500, z: 9000, r: 2200, n: 14 },       // 關渡隘口兩岸
  { x: -3500, z: 9500, r: 2000, n: 8 },      // 觀音山隧道八里端
  { x: 4500, z: 16500, r: 2200, n: 10 },      // 觀音山隧道五股端
  { x: 8000, z: 15500, r: 2800, n: 18 },      // 五股、蘆洲（河濱濕地）
  { x: 13000, z: 14500, r: 2600, n: 16 },     // 社子島、蘆洲東側
  { x: 6000, z: 21000, r: 3000, n: 16 },      // 泰山、新莊北側
  { x: 12500, z: 21000, r: 2600, n: 18 },     // 三重北側、二重疏洪道
  { x: 19500, z: 23500, r: 2600, n: 14 },     // 會議中心東側河岸
  { x: 9500, z: 27500, r: 3000, n: 16 },      // 新莊
  { x: 15500, z: 31500, r: 3000, n: 16 },     // 板橋、江子翠
  { x: 1500, z: 12500, r: 2500, n: 8 },     // 45.53：觀音山南麓（隧道上方兩側）
  { x: 16500, z: 18000, r: 2500, n: 10 },    // 45.53：社子、三重北端河岸
  { x: 21000, z: 29000, r: 2500, n: 8 },     // 45.53：會議中心南側河對岸（萬華、江子翠）
];

function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

/**
 * 45.53（導演：DDG 也要進到河裡）：淡水河中心線（河口 → 關渡 → 社子 → 三重 → 會議中心東側），沿線每約 1.3 km 試放一艘停泊的 DDG，
 *   船頭順著河道；船身前後 ±130 m、左右 ±45 m 都要是水才放（河道太窄就跳過）【提案】
 */
const RIVER = [[600, 300], [2500, 1800], [4800, 3800], [7200, 6200], [9000, 8300], [9800, 10200], [10200, 12200], [10900, 14000], [12300, 15600], [14300, 17000], [16300, 18800], [17800, 20800], [18600, 23000], [18500, 25300], [17800, 27300], [16600, 29000], [15000, 30500]];
function riverShips(idx: number): GroundUnit[] {
  const out: GroundUnit[] = [];
  const wet = (x: number, z: number) => terrainHeightSigned(x, z) < -0.5 && d03ShoreDist(x, z) < -5;      // 45.78：也要是畫面上的水（海岸距離場）
  let n = 0, k = 0;
  for (let i = 0; i < RIVER.length - 1; i++) {
    const [ax, az] = RIVER[i], [bx, bz] = RIVER[i + 1], L = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / L, dz = (bz - az) / L;
    for (let t = 0; t < L; t += 1300) {
      let ok: [number, number] | null = null;
      for (const off of [0, 60, -60, 120, -120, 180, -180]) {      // 中心線附近找夠寬的水面
        const x = ax + dx * t - dz * off, z = az + dz * t + dx * off;
        if ([[0, 0], [130, 0], [-130, 0], [0, 45], [0, -45], [90, 35], [90, -35], [-90, 35], [-90, -35]].every(([f, l]) => wet(x + dx * f - dz * l, z + dz * f + dx * l))) { ok = [x, z]; break; }
      }
      if (!ok) continue;
      if (k++ % 3) continue;      // 45.83：每三艘可放的位置只留第一艘
      const g = new GroundUnit('ship', 'ally', idx + out.length);
      g.callsign = `DDG-${1010 + n++} RIVER`;
      g.path = { cx: ok[0], cz: ok[1], r: 0, a: Math.atan2(dx, -dz), dir: 1 };
      out.push(g);
    }
  }
  return out;
}

export function d03Ground(startIndex: number): GroundUnit[] {
  const out: GroundUnit[] = [];
  let idx = startIndex;
  for (const d of D03_DOCKED) {
    const g = new GroundUnit('ship', 'ally', idx++);
    g.callsign = d.name;
    g.path = { cx: d.x, cz: d.z, r: 0, a: d.yaw, dir: 1 };      // r = 0：停泊（不移動，a = 船頭方向）
    out.push(g);
  }
  D03_PATROL.forEach((p, i) => {
    const g = new GroundUnit('ship', 'ally', idx++);
    g.callsign = p.name;
    g.path = { cx: p.cx, cz: p.cz, r: p.r, a: i * 2.3, dir: i % 2 ? -1 : 1 };
    out.push(g);
  });
  const rs = riverShips(idx); out.push(...rs); idx += rs.length;
  const rnd = rng(4525);
  const pts: THREE.Vector3[] = [];
  const cov = { built: 0, tree: 0, crop: 0, grass: 0 };
  const place = (sites: { x: number; z: number; r: number; n: number }[], gap: number, open: boolean) => {
    for (const s of sites) {
      let got = 0;
      for (let tries = 0; tries < 1500 && got < s.n; tries++) {
        const a = rnd() * Math.PI * 2, dd = Math.sqrt(rnd()) * s.r, x = s.x + Math.cos(a) * dd, z = s.z + Math.sin(a) * dd;
        if (terrainHeightSigned(x, z) < 1) continue;      // 要在陸地上（含填海地、碼頭）
        if (d03ShoreDist(x, z) < 15) continue;      // 45.78：照畫面上的海岸、河岸（72 m 格的高度在河岸常 ≥ 1 m，會放進河裡）
        const h = terrainHeight(x, z);
        const slope = Math.max(Math.abs(terrainHeight(x + 25, z) - h), Math.abs(terrainHeight(x - 25, z) - h), Math.abs(terrainHeight(x, z + 25) - h), Math.abs(terrainHeight(x, z - 25) - h));
        if (slope > 5) continue;
        if (open && (d03Cover(x, z, cov).built > 0.35 || d03Cover(x + 40, z, cov).built > 0.5 || d03Cover(x - 40, z, cov).built > 0.5 || d03Cover(x, z + 40, cov).built > 0.5 || d03Cover(x, z - 40, cov).built > 0.5)) continue;
        if (pts.some((p) => Math.hypot(p.x - x, p.z - z) < gap)) continue;
        pts.push(new THREE.Vector3(x, h, z)); got++;
      }
    }
  };
  place(AA_SITES, 500, false);
  place(AA_SITES_2, 300, true);
  pts.forEach((p, i) => {
    const kind: GroundKind = i % 3 === 1 ? 'sam' : 'aagun';
    const g = new GroundUnit(kind, 'ally', idx++);
    g.callsign = kind === 'sam' ? 'SAM' : 'AA GUN';
    g.state.pos.set(p.x, p.y + (kind === 'sam' ? 3 : 2.5), p.z);
    g.yaw = rnd() * Math.PI * 2;
    out.push(g);
  });
  out.push(...cityDefense(idx + pts.length));
  return out;
}

/**
 * 城市防衛（CITY_DEFENSE）：國際會議中心周圍的防空砲與飛彈車（虛構配置，不參照真實部署）【提案】
 *   45.53（導演：會議中心周圍要有極高的防護）：三層共 64 座：內圈 400～750 m 18 座（砲為主）、中圈 1.0～1.6 km 22 座（一半 SAM）、
 *   外圈 2.0～3.0 km 24 座（一半 SAM）。優先放在屋頂上（三重市區四周都是樓房，放地面的話砲彈、飛彈會先打到建築），找不到就放空地。
 *   45.89（使用者：地圖內容不能分模式）：原本寫在任務導演（D03Mission）裡、只有任務模式才放，自由飛行與地圖預覽完全沒有；
 *   改成第三關地圖資料的一部分，任務、自由飛行、地圖預覽用同一份。位置改用固定亂數種子：每一局、每個模式都在同樣的位置（跟單位分布圖一致）。
 *   需要建築的屋頂高度（render/Buildings.ts 註冊的 TERRAIN_EXTRA），所以用 terrain.ts 的 terrainHeight（topHeight）。
 */
const CITY_RINGS = [
  { n: 18, r0: 400, r1: 750, sam: 3 },      // sam = 每幾座一座 SAM
  { n: 22, r0: 1000, r1: 1600, sam: 2 },
  { n: 24, r0: 2000, r1: 3000, sam: 2 },
];
function cityDefense(startIndex: number): GroundUnit[] {
  const out: GroundUnit[] = [];
  const c = M3_CENTER, rnd = rng(4575), rr = (a: number, b: number) => a + rnd() * (b - a);
  CITY_RINGS.forEach((R, ri) => {
    for (let i = 0; i < R.n; i++) {
      const kind: GroundKind = i % R.sam === 1 ? 'sam' : 'aagun';
      let best: THREE.Vector3 | null = null;
      for (let k = 0; k < 60 && !best; k++) {
        const a = (i / R.n) * Math.PI * 2 + ri * 0.37 + rr(-0.12, 0.12), d = rr(R.r0, R.r1);
        const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d, hgt = topHeight(x, z);
        if (terrainHeight(x, z) < 0.5 || out.some((o) => Math.hypot(o.state.pos.x - x, o.state.pos.z - z) < 120)) continue;      // 不放在河裡、彼此至少 120 m
        const sl = Math.max(Math.abs(topHeight(x + 12, z) - hgt), Math.abs(topHeight(x, z + 12) - hgt), Math.abs(topHeight(x - 12, z) - hgt), Math.abs(topHeight(x, z - 12) - hgt));
        if ((sl < 1.5 && hgt > terrainHeight(x, z) + 12) || (k > 45 && sl < 3)) best = new THREE.Vector3(x, hgt, z);
      }
      if (!best) continue;
      const g = new GroundUnit(kind, 'ally', startIndex + out.length);
      g.callsign = kind === 'sam' ? 'CITY SAM' : 'CITY AA';
      (g as any).cityDef = true;
      g.state.pos.set(best.x, best.y + (kind === 'sam' ? 3 : 2.5), best.z);
      g.yaw = rr(0, Math.PI * 2);
      out.push(g);
    }
  });
  return out;
}
