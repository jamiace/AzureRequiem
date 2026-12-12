import * as THREE from 'three';

/**
 * 第 45.31 版（導演：三重的會議中心、淡江大橋、關渡大橋、情人橋、福容飯店、龍騰文化這些建築可以破壞；其他建築挑 1/10（平均分佈）可以破壞）：
 *   第三關可破壞的固定物件。每一個佔一格「槽」：耐久、倒塌進度（0 完好 → 1 倒完）。
 *   - 爆炸（Sim 的 explosion 事件）與機砲彈著（splash）扣耐久；歸零就開始倒塌（2.5 秒），倒完剩約一成高的瓦礫堆。
 *   - 倒塌進度寫進一張資料貼圖（tDes，1024 × DES_H（45.46：建築全部可破壞，原 1024 × 32；46.59：640），一格兩個 byte：R 倒塌、G 焦黑），建築、橋的著色器用頂點的 aDes = (槽 + 2, 離倒塌基準面的高度) 把頂點往下壓。
 *     沒有 aDes 的網格（或 aDes.x < 1.5）不受影響（＋2：沒有這個屬性的網格，頂點屬性的預設值可能是 0 或 1），所以同一份著色器片段可以放進只寫深度的補畫。
 *   - 碰撞：buildingTop／橋的 top 依倒塌進度降低（collapseMul）。
 *   - 區域（region）：地標與橋的「一段」用平面範圍登記（外框 ＋ 判斷函式）；Viaducts 建網格時用三角形的重心查是哪一段（classify）。
 *   其他模組（任務線的會議中心）可以用 register() 加進來，自己在 onCollapse 裡處理畫面與碰撞。
 */
/**
 * 46.59（導演：「所以那些地標建築也可以打爆了?」→ 程式檢查發現）：原本 1024 × 352 = 360,448 格，第三關的城市建築現在有 61.3 萬棟（可破壞的 613,413 棟），
 *   分槽順序在後面的約 25.3 萬棟拿不到槽、打不壞：外圈（約 21.8 萬棟幾乎全部）、新竹細部區（23,739 棟全部）、基隆細部區（8,599 棟）、
 *   0.5 m 區 484 棟、1.1 m 市區東緣 1,760 棟等（45.46 導演：建築全部可破壞）。改成 640 列（655,360 格：建築＋會議中心＋地標 256 格，還留約 4 萬格）。
 *   資料貼圖 1024 × 640 × 2 byte = 1.3 MB；CPU 端陣列約 20 MB（原約 11 MB）
 */
export const DES_W = 1024, DES_H = 640, DES_MAX = DES_W * DES_H;
/**
 * 46.58（導演：101 炸不掉）：地標、橋（register）專用的槽：最後 DES_LMK 格。城市建築（61 萬棟）會把前面的槽用完，
 *   原本建築索引建好之後才登記的情人橋、福容飯店、龍騰文化、淡江／關渡大橋、101 都拿到 -1（打不壞）；改成地標固定從這一段拿，和建立順序無關
 */
export const DES_LMK = 256;
/** 倒塌後剩下的高度比例（瓦礫堆）【提案】 */
export const DES_RUBBLE = 0.12;
/** 倒塌時間（秒）【提案】 */
export const DES_FALL = 2.5;

export interface DesRegion {
  slot: number; name: string;
  /** 平面外框 [x0, z0, x1, z1]；inside：外框內再細判（沒給 = 整個外框） */
  bb: number[]; inside?: (x: number, z: number) => boolean;
  /** 倒塌基準面（地面或水面）；Viaducts 只把這些 part 的三角形算進來（沒給 = 全部） */
  floor: number; parts?: number[];
  /** 爆炸傷害的判定：中心、半徑、頂高 */
  cx: number; cz: number; r: number; top: number;
  /** 倒塌開始時（畫面效果、任務線自己的模型） */
  onCollapse?: (slot: number) => void;
  /** 碰撞：這一區倒塌後 Viaducts.top 直接不算（橋） */
  dropCollision?: boolean;
  /** 45.44：不參與 Viaducts 的三角形分區（classify）與橋段碰撞（會議中心：自己畫自己的模型） */
  noClassify?: boolean;
  /** 45.44：受傷時通知（任務線把會議中心的損傷同步到任務耐久）；46.58：(hx, hy, hz) = 爆點（核爆是爆心）、hits = 這一下算幾發飛彈 */
  onHit?: (slot: number, hits: number, hx: number, hy: number, hz: number) => void;
}
/**
 * 45.44（導演指定）：地標與橋的耐久改用「幾發飛彈」計算：一發飛彈（含擦過建築、直接命中地面單位時的爆炸）= 1；
 *   其他爆炸照傷害換算（HIT_DMG 傷害 = 1 發，依距離遞減）；機砲彈著每發 1.6 / HIT_DMG ≈ 0.022 發【提案】。
 *   會議中心 10、淡江大橋與關渡大橋每段 2、情人橋 1、福容大飯店 5、龍騰文化 5；倒塌前每中一發，焦黑貼圖（著色器 G 通道）加深。
 */
export const HIT_DMG = 72;

/** 45.79：倒塌特效用的外形 */
export interface DesFoot { bb: number[]; h: number; r: number; floor: number; inside: ((x: number, z: number) => boolean) | null;
  /** 46.80：城市建築的外形（x, z 交錯；101 倒下的上段壓到哪些建築用） */
  poly?: number[] }

/** 45.97（使用者指定）：核爆對建築的範圍（見 nukeRing） */
export const NUKE_BLD = { full: 2000, edge: 8000, zero: 10000, peak: 360 };
class DestructState {
  /** 45.44：R = 倒塌進度、G = 焦黑程度（受損比例） */
  readonly data = new Uint8Array(DES_MAX * 2);
  readonly tex = new THREE.DataTexture(this.data, DES_W, DES_H, THREE.RGFormat, THREE.UnsignedByteType);
  readonly hp = new Float32Array(DES_MAX);
  readonly hp0 = new Float32Array(DES_MAX);
  readonly k = new Float32Array(DES_MAX);
  readonly t0 = new Float32Array(DES_MAX).fill(-1);
  /** 45.97：被核爆全毀範圍（NUKE_BLD.full）掃到的槽：地標不再冒煙（汽化了） */
  readonly nuked = new Uint8Array(DES_MAX);
  /** 每一槽的位置（中心 x、地面 y、中心 z；測試、任務腳本用） */
  readonly at = new Float32Array(DES_MAX * 3);
  n = 0;
  /** 城市建築佔前面的槽：建築索引 → 槽（-1 = 不能破壞） */
  bSlot: Int32Array | null = null;
  /** 槽 → 建築索引（城市建築；地標、橋 = -1） */
  slotB: number[] = [];
  regions: DesRegion[] = [];
  /** 城市建築的爆炸處理（Buildings.ts 設定：用它自己的格子索引找附近的建築） */
  cityBlast: ((x: number, y: number, z: number, r: number, dmg: number, shots?: number) => void) | null = null;
  /** 開始倒塌時通知（Sim 設定：發出 bldCollapse 事件） */
  onCollapse: ((slot: number, x: number, y: number, z: number, size: number) => void) | null = null;
  /** 45.79：倒塌特效用（Buildings.ts 設定）：城市建築索引 → 外框 [x0, z0, x1, z1]、牆高、等面積半徑、點在不在外形內 */
  cityFoot: ((i: number) => DesFoot) | null = null;
  /** 46.80：外框 [x0, z0, x1, z1] 碰到的城市建築索引（有槽的；Buildings.ts 設定） */
  cityIn: ((x0: number, z0: number, x1: number, z1: number) => number[]) | null = null;
  /** 46.80：nukeRing 進行中（地標的 onHit 分辨這一下是不是核爆：101 往爆心的反方向倒） */
  nuking = false;
  time = 0;
  private _hitIn: DesRegion[] = [];
  private live: number[] = [];
  constructor() { this.tex.minFilter = this.tex.magFilter = THREE.NearestFilter; this.tex.generateMipmaps = false; this.tex.needsUpdate = true; }
  alloc(hp: number, b = -1, x = 0, y = 0, z = 0): number {
    if (this.n >= DES_MAX - DES_LMK) { if (!this.full) { this.full = true; console.warn('46.59：可破壞槽用完（DES_MAX ' + DES_MAX + '），之後的建築打不壞：要加大 DES_H'); } return -1; }      // 46.58：最後 DES_LMK 格留給地標
    const s = this.n++;
    this.hp[s] = this.hp0[s] = hp; this.slotB[s] = b; this.at[s * 3] = x; this.at[s * 3 + 1] = y; this.at[s * 3 + 2] = z;
    return s;
  }
  /** 46.15：城市建築的索引可能在第一次出擊（Sim 登記會議中心）之前就在背景建好：先把槽 0 留給會議中心，槽號和原本的順序一樣（槽在全圖建築時會用完） */
  private res0 = false;
  /** 46.59：城市建築把槽用完了（只警告一次） */
  private full = false;
  /** 46.58：地標段（最後 DES_LMK 格）用了幾格 */
  lmN = 0;
  /** 46.58：reset() 時通知（101 清掉焦黑斑） */
  readonly onReset: (() => void)[] = [];
  /** 46.68：個別地標自己的倒塌時間（秒；沒有 = DES_FALL）。101 倒塌開始時依倒法算好（t101Fall.ts） */
  readonly fallOf = new Map<number, number>();
  /** 46.68：每次 update 之後通知（101 的節落地時壓垮底下的城市建築） */
  readonly onTick: (() => void)[] = [];
  /** 46.68：落下的重物壓垮 (x, z) 半徑 r 內的城市建築（全部倒；倒塌特效最多放 3 團，其他的在煙塵裡安靜倒下） */
  /** 46.73：crush() 進行中（被 101 壓垮的建築：倒塌事件帶 crush 旗標，畫面改用粉塵、不放爆炸與黑煙） */
  crushing = false;
  /** 46.79：skip = 不算的槽（101 的裙樓：只有被打才會倒，不會被 101 壓垮） */
  crush(x: number, y: number, z: number, r: number, skip = -1) {
    const fb = this.fxBudget; this.fxBudget = 3; this.crushing = true;
    try { this.blast(x, y, z, r, 1e4, 0, skip); } finally { this.fxBudget = fb; this.crushing = false; }
  }
  /**
   * 46.80（導演：101 倒下的上段壓到的建築都要倒）：壓垮一個槽（城市建築或地標）：照一般倒塌（DES_FALL、瓦礫、bldCollapse 帶 crush 旗標：灰煙、粉塵），
   *   每一棟各自發事件（不受 fxBudget 限制）。已經倒了的不算。回傳有沒有倒
   */
  crushSlot(slot: number): boolean {
    if (slot < 0 || this.t0[slot] >= 0) return false;
    const fb = this.fxBudget; this.fxBudget = -1; this.crushing = true;
    const x = this.at[slot * 3], y = this.at[slot * 3 + 1], z = this.at[slot * 3 + 2];
    this.hx = x; this.hy = y; this.hz = z;
    try {
      const b = this.slotB[slot], f = this.foot(slot);
      const q = b >= 0 ? null : this.regions.find((r) => r.slot === slot);
      const size = q ? Math.min(3, q.r / 25) : Math.min(3, 0.6 + (f ? f.r : 10) / 18);
      this.damage(slot, this.hp[slot] + 1e6, q ? q.cx : x, Math.max(y, q ? q.floor : y), q ? q.cz : z, size);
    } finally { this.fxBudget = fb; this.crushing = false; }
    return this.t0[slot] >= 0;
  }
  /** 46.58：目前這一下傷害的爆點（onHit 用） */
  private hx = 0; private hy = 0; private hz = 0;
  reserve0() { if (this.n === 0) { this.n = 1; this.res0 = true; this.slotB[0] = -1; } }
  /** 登記一個地標／一段橋；回傳槽 */
  register(r: Omit<DesRegion, 'slot'>, hp: number): number {
    let s: number;
    if (this.res0 && r.name === 'center') { s = 0; this.res0 = false; this.hp[0] = this.hp0[0] = hp; this.slotB[0] = -1; this.at[0] = r.cx; this.at[1] = r.floor; this.at[2] = r.cz; }
    else if (r.name === 'center' && this.n < DES_MAX - DES_LMK) s = this.alloc(hp, -1, r.cx, r.floor, r.cz);      // 會議中心照舊（從前面的槽拿）
    else {      // 46.58：其他地標從最後一段拿
      if (this.lmN >= DES_LMK) return -1;
      s = DES_MAX - DES_LMK + this.lmN++;
      this.hp[s] = this.hp0[s] = hp; this.slotB[s] = -1; this.at[s * 3] = r.cx; this.at[s * 3 + 1] = r.floor; this.at[s * 3 + 2] = r.cz;
    }
    if (s < 0) return -1;
    this.regions.push({ ...r, slot: s });
    return s;
  }
  /** 新的一局：全部回到完好 */
  reset() {
    this.rings.clear();
    this.hp.set(this.hp0); this.k.fill(0); this.t0.fill(-1); this.data.fill(0); this.tex.needsUpdate = true; this.live.length = 0; this.time = 0; this.rings.clear(); this.nuked.fill(0);
    for (const f of this.onReset) f();
  }
  /** 倒塌進度（0～1） */
  K(slot: number) { return slot >= 0 ? this.k[slot] : 0; }
  /** 高度要乘的比例（碰撞用；畫面由著色器處理） */
  mul(slot: number) { return 1 - (1 - DES_RUBBLE) * this.K(slot); }
  damage(slot: number, dmg: number, x: number, y: number, z: number, size: number) {
    if (slot < 0 || this.t0[slot] >= 0 || dmg <= 0) return;
    this.hp[slot] -= dmg;
    const rg = this.regions.find((q) => q.slot === slot);
    rg?.onHit?.(slot, dmg, this.hx, this.hy, this.hz);
    // 45.44：焦黑程度 = 已受損比例（倒塌時由倒塌畫面接手）
    const sc = Math.round(255 * Math.min(1, Math.max(0, 1 - this.hp[slot] / this.hp0[slot])));
    if (sc !== this.data[slot * 2 + 1]) { this.data[slot * 2 + 1] = sc; this.tex.needsUpdate = true; }
    if (this.hp[slot] > 1e-4) return;
    this.t0[slot] = this.time; this.live.push(slot);
    rg?.onCollapse?.(slot);
    if (this.fxBudget !== 0) { this.onCollapse?.(slot, x, y, z, size); if (this.fxBudget > 0) this.fxBudget--; }
  }
  /**
   * 爆炸：r = 影響半徑（公尺），dmg = 中心的傷害（城市建築）；shots = 地標與橋算幾發飛彈（> 0：範圍內不遞減；0：照 dmg 換算、依距離遞減）；
   *   skip = 不算的槽（打在任務線會議中心身上的飛彈：任務耐久另外計算）
   */
  blast(x: number, y: number, z: number, r: number, dmg: number, shots = 0, skip = -1) {
    this.hx = x; this.hy = y; this.hz = z;
    this.cityBlast?.(x, y, z, r, dmg, shots);
    let best: DesRegion | null = null, bestD = 1e9; const hitIn = this._hitIn;
    for (const q of this.regions) {
      if (q.slot === skip || this.t0[q.slot] >= 0 || y > q.top + r) continue;
      if (x < q.bb[0] - r || x > q.bb[2] + r || z < q.bb[1] - r || z > q.bb[3] + r) continue;
      const inb = x >= q.bb[0] && x <= q.bb[2] && z >= q.bb[1] && z <= q.bb[3] && (!q.inside || q.inside(x, z));
      const d = inb ? 0 : Math.max(0, Math.hypot(x - q.cx, z - q.cz) - q.r);
      if (d >= r) continue;
      if (shots > 0) { if (d < bestD) { bestD = d; best = q; } if (inb) hitIn.push(q); continue; }
      this.damage(q.slot, dmg / HIT_DMG * (1 - d / r), q.cx, Math.max(y, q.floor), q.cz, Math.min(3, q.r / 25));
    }
    // 45.44：一發飛彈只算給一個地標／一段橋（打在兩段橋的交界不會兩段各扣一發）：爆點落在哪一區就算哪一區，都不在就算最近的那一區
    if (shots > 0) { const q = hitIn.length ? hitIn[0] : best; if (q) this.damage(q.slot, shots, q.cx, Math.max(y, q.floor), q.cz, Math.min(3, q.r / 25)); }
    hitIn.length = 0;
  }
  /** 45.82：倒塌特效的額度（-1 = 不限）。核彈一次弄倒上千棟時，每一幀只放幾團倒塌特效（倒塌本身照常） */
  private fxBudget = -1;
  private rings = new Map<string, { s: Int32Array; d: Float32Array; h: Float32Array; i: number }>();
  /**
   * 45.82（導演：核爆要有相對的範圍與威力）：核彈的衝擊波從 r0 擴張到 r1 時，這一圈裡的建築、地標、橋受損。
   *   範圍 = 單位的傷害半徑 R（15,000 ft）；用立體距離（和單位一樣）。【提案】0.4 R（約 1.8 km，原本全倒的範圍）內全部倒塌；
   *   再往外依距離遞減：0.4 R 處約 3 發飛彈（大樓也倒）、0.6 R 約 2 發、0.8 R 約 1 發（透天、公寓倒到這裡），邊緣只剩焦黑。
   *   第一次呼叫時把範圍內的槽依距離排好，之後每一幀只往前推，不重算全部。
   */
  /**
   * 45.97（使用者指定）：核爆對建築：2,000 m 內全倒；往外到 8,000 m 傷害逐漸變小（360 ×（1 − 距離 ÷ 10,000））：
   *   大樓（耐久 3 發）倒到約 4 km、公寓（2 發）約 6 km、透天（1 發）約 8 km；8 km 外不受損。核爆不放倒塌的爆炸、煙塵、碎片特效（建築照樣倒）
   */
  nukeRing(x: number, y: number, z: number, r0: number, r1: number, R: number) {
    // 45.97（使用者回報：核爆中心地面還有許多建築沒倒）：原本用立體距離（和單位一樣），核彈在空中爆炸（例如打中 2～3 km 高的敵機）時，
    //   地面正下方的建築離爆心就有 2～3 km，0.4 R（1,829 m）的全倒範圍碰不到地面。改成：受損程度看「水平距離」（地面上離爆心正下方多遠），
    //   倒下的時間仍照衝擊波（立體距離）掃到的那一刻
    const key = x.toFixed(1) + ',' + y.toFixed(1) + ',' + z.toFixed(1);
    let rg = this.rings.get(key);
    if (!rg) {
      const ids: number[] = [], ds: number[] = [], hs: number[] = [];
      const L0 = DES_MAX - DES_LMK;
      for (let s0 = 0; s0 < this.n + this.lmN; s0++) {
        const s = s0 < this.n ? s0 : L0 + s0 - this.n;      // 46.58：地標段也算
        const dx = this.at[s * 3] - x, dy = this.at[s * 3 + 1] - y, dz = this.at[s * 3 + 2] - z, dh = Math.sqrt(dx * dx + dz * dz);
        if (dh <= R) { ids.push(s); ds.push(Math.sqrt(dh * dh + dy * dy)); hs.push(dh); }
      }
      const ord = ids.map((_, i) => i).sort((a, b) => ds[a] - ds[b]);
      rg = { s: Int32Array.from(ord, (i) => ids[i]), d: Float32Array.from(ord, (i) => ds[i]), h: Float32Array.from(ord, (i) => hs[i]), i: 0 };
      this.rings.set(key, rg);
    }
    this.fxBudget = 0;      // 45.97：核爆不放倒塌特效
    this.hx = x; this.hy = y; this.hz = z; this.nuking = true;
    const NB = NUKE_BLD;
    while (rg.i < rg.s.length && rg.d[rg.i] <= r1) {
      const s = rg.s[rg.i], dh = rg.h[rg.i++];
      const dmg = dh < NB.full ? 1e5 : NB.peak * (1 - dh / NB.zero) + 0.01;
      if (dh < NB.full) this.nuked[s] = 1;
      const rq = this.regions.find((q) => q.slot === s);
      this.damage(s, rq ? dmg / HIT_DMG : dmg, this.at[s * 3], this.at[s * 3 + 1], this.at[s * 3 + 2], rq ? Math.min(3, rq.r / 25) : 1.5);
    }
    this.fxBudget = -1; this.nuking = false;      // 掃完的爆心留在表裡（不再重算），reset 時清掉
  }
  update(dt: number) {
    this.time += dt;
    if (!this.live.length) return;
    const FO = this.fallOf;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const s = this.live[i], t = Math.min(1, (this.time - this.t0[s]) / (FO.size ? FO.get(s) ?? DES_FALL : DES_FALL));
      const e = t * t * (3 - 2 * t);      // 先慢後快、最後停住
      this.k[s] = e; this.data[s * 2] = Math.round(e * 255);
      if (t >= 1) { const L = this.live, last = L.pop()!; if (i < L.length) L[i] = last; }      // 45.97：核爆一次倒上萬棟，用對調移除（splice 會變成 O(n²)）
    }
    this.tex.needsUpdate = true;
    for (const f of this.onTick) f();
  }
  /** 45.79：倒塌特效要的外形（碎片、煙塵從哪裡冒出來）；查不到回傳 null */
  foot(slot: number): DesFoot | null {
    if (slot < 0) return null;
    const b = this.slotB[slot];
    if (b >= 0) return this.cityFoot ? this.cityFoot(b) : null;
    const q = this.regions.find((r) => r.slot === slot); if (!q) return null;
    return { bb: q.bb, h: Math.max(4, q.top - q.floor), r: q.r, floor: q.floor, inside: q.inside || null };
  }
  /** Viaducts 建網格時：三角形重心 (x, z)、part → [槽 + 2, 基準面]；不屬於任何區域回傳 null */
  classify(x: number, z: number, part: number): [number, number] | null {
    for (const q of this.regions) {
      if (q.noClassify) continue;
      if (x < q.bb[0] || x > q.bb[2] || z < q.bb[1] || z > q.bb[3]) continue;
      if (q.parts && part >= 0 && !q.parts.includes(part)) continue;
      if (q.inside && !q.inside(x, z)) continue;
      return [q.slot + 2, q.floor];
    }
    return null;
  }
  /** 碰撞：(x, z) 在已經倒塌（過半）的橋段裡 */
  droppedAt(x: number, z: number): boolean {
    for (const q of this.regions) {
      if (!q.dropCollision || this.k[q.slot] < 0.35) continue;
      if (x < q.bb[0] || x > q.bb[2] || z < q.bb[1] || z > q.bb[3]) continue;
      if (!q.inside || q.inside(x, z)) return true;
    }
    return false;
  }
}
export const DESTRUCT = new DestructState();

/** 著色器片段（頂點）：宣告。放在 vertexShader 的最前面 */
export const DES_VERT_HEAD = 'attribute vec2 aDes; uniform sampler2D tDes; varying float vDesK; varying float vDesS;\n';
/**
 * 著色器片段（頂點）：放在 #include <begin_vertex> 之後。頂點往下壓：離基準面的高度 × 0.88 × 進度，
 *   再加一點依位置變化的歪斜（倒下來的不是一個整齊的扁盒子）。全部在世界座標（建築、橋的網格位置就是世界座標）
 */
export const DES_VERT_BODY = `
  vDesK = 0.0; vDesS = 0.0;
  if (aDes.x > 1.5) {
    int dS = int(aDes.x + 0.5) - 2;
    vec2 dT = texelFetch(tDes, ivec2(dS % ${DES_W}, dS / ${DES_W}), 0).rg;
    vDesK = dT.r; vDesS = dT.g;
    if (vDesK > 0.0) {
      float dh = aDes.y * ${(1 - DES_RUBBLE).toFixed(3)} * vDesK;
      float dw = sin(transformed.x * 0.071 + transformed.z * 0.053 + aDes.x) * 0.5 + 0.5;
      transformed.y -= dh * (0.85 + 0.15 * dw);
      transformed.xz += vec2(sin(aDes.x * 1.7), cos(aDes.x * 2.3)) * min(aDes.y, 60.0) * 0.06 * vDesK * dw;
    }
  }
`;
export const DES_UNIFORMS = { tDes: { value: DESTRUCT.tex as THREE.Texture } };

/**
 * 45.44：焦黑損毀貼圖（片段著色器，放在 #include <color_fragment> 之後）。sc = 受損比例（0～1），wp = 世界座標。
 *   以爆炸點為中心的一塊塊燒焦斑（低頻雜訊 + 碎裂紋），受損越多面積越大、越黑；只改顏色、不透明度不變。
 */
export const DES_SCORCH_GLSL = `
float dsH(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float dsN(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(dsH(i), dsH(i + vec3(1,0,0)), f.x), mix(dsH(i + vec3(0,1,0)), dsH(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(dsH(i + vec3(0,0,1)), dsH(i + vec3(1,0,1)), f.x), mix(dsH(i + vec3(0,1,1)), dsH(i + vec3(1,1,1)), f.x), f.y), f.z); }
vec3 desScorch(vec3 col, float sc, vec3 wp) {
  if (sc <= 0.0) return col;
  float n = dsN(wp * 0.045) * 0.55 + dsN(wp * 0.16) * 0.3 + dsN(wp * 0.7) * 0.15;
  float t = mix(0.6, 0.3, sc);                                   // 雜訊門檻：第一發約兩、三成面積焦黑，越打越大片（九成以上）
  float m = smoothstep(t, t + 0.05, n);
  vec3 soot = vec3(0.035, 0.032, 0.03) * (0.6 + 0.8 * dsN(wp * 1.3));
  vec3 ember = vec3(0.09, 0.05, 0.03);
  col = mix(col, mix(col * 0.45, soot, 0.6), smoothstep(t - 0.12, t, n) * 0.7);      // 燒焦斑外圍的煙燻
  return mix(col, mix(soot, ember, smoothstep(0.7, 0.8, n) * 0.6), m);
}
`;
