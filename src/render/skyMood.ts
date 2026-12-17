/**
 * 雲型 v2 第十九輪【提案】（導演 12-16 15:43：「同樣都是晴天，可以有很多雲的晴朗感，也可以有薄雲太陽沒那麼強烈的舒適晴天，
 *   更可以有幾乎萬里無雲的感覺，隨著時間在變化，而不是只能看見一種表現」；15:43 補充「晴天你可以想得更多種，我剛剛那只是百分之一的舉例」）。
 *   晴天（天氣 id 仍是 clear，關卡設定不變）底下分成多種樣貌，遊戲中每隔幾分鐘慢慢換成另一種。
 *   這個檔只放「樣貌表」與「場景日光倍率」，不依賴繪製程式（WorldView 也讀 SKY_MOOD.sunK）。
 *   每種樣貌的數值都是【提案】，等 ROG 實拍後再調。
 */
export interface SkyMood {
  key: string;
  /** 給導演看的名字 */
  label: string;
  /** 蓋過晴天的雲參數（VolWeather 的欄位；tower＝雲塔多寡、b3＝雲底立體起伏、sunK＝場景日光、cirrusExp＝卷雲稀疏度） */
  w: Record<string, number | number[]>;
  /** 出現機率的權重；afternoon＝午後（12～17 時）的額外倍率 */
  weight: number; afternoon?: number; morning?: number;
}
export const SKY_MOODS: SkyMood[] = [
  { key: 'cumulus',  label: '積雲晴天（目前的樣子）', w: {}, weight: 3 },
  { key: 'towering', label: '午後對流：大塊積雲、雲塔多', w: { coverage: 0.46, tower: 1.6, towerForm: [0.95, 0.9, 0.02, 0.62], haze: 0.45 }, weight: 1.5, afternoon: 2.5, morning: 0.3 },
  { key: 'fair',     label: '淡積雲：滿天小朵平頂積雲', w: { coverage: 0.32, tower: 0, topFt: 11500, b3: 0.6, towerForm: [0.4, 0.75, 0.0, 0.35] }, weight: 2, morning: 1.5 },
  { key: 'veil',     label: '薄雲舒適晴天：高空一層薄紗，陽光柔和', w: { coverage: 0.22, tower: 0.2, cirrus: 8, cirrusExp: 0.8, sunK: 0.72, cloudSun: 0.8, haze: 0.55, skyLight: 0.58, skyGrey: 0.15 }, weight: 2 },
  { key: 'cirrus',   label: '卷雲晴天：低空幾乎沒雲、高空一絲絲卷雲', w: { coverage: 0.18, tower: 0.2, cirrus: 5, cirrusExp: 1.4 }, weight: 1.5 },
  { key: 'alto',     label: '高積雲晴天：中高空一片片魚鱗狀小雲', w: { coverage: 0.24, tower: 0.2, alto: 1.4 }, weight: 1.2 },
  { key: 'clear',    label: '萬里無雲（近乎）：零星小朵淡積雲，任何方向幾十公里內都看得到幾朵',  // 12-17 導演：sky07 雲太少，萬里無雲也不可能幾十公里都沒雲 → 雲量 0.13 → 0.21、雲頂壓低成小朵
    w: { coverage: 0.21, tower: 0, topFt: 11000, b3: 0.6, cirrus: 0.2, haze: 0.25, aerial: 0.24, towerForm: [0.35, 0.7, 0.0, 0.3] }, weight: 1.5, morning: 1.5 },
  { key: 'crisp',    label: '雨後清透：空氣很乾淨、遠處清楚、雲的輪廓銳利', w: { coverage: 0.36, tower: 0.8, haze: 0.15, aerial: 0.2 }, weight: 1.2 },
  { key: 'hazy',     label: '悶熱霾晴：遠處白茫茫、陽光稍弱', w: { coverage: 0.3, tower: 0.6, haze: 0.85, aerial: 0.42, sunK: 0.88, skyGrey: 0.1 }, weight: 1.2, afternoon: 1.3 },
  { key: 'broken',   label: '多雲時晴：雲很多、陽光從雲縫照下來', w: { coverage: 0.52, tower: 0.7, sunK: 0.95, towerForm: [0.7, 0.85, 0.02, 0.7] }, weight: 1.2 },
  { key: 'isolated', label: '孤立雲塔：天空乾淨，只有零星幾座巨大雲塔', w: { coverage: 0.14, tower: 0.55, towerForm: [1.0, 0.95, 0.02, 0.6] }, weight: 1, afternoon: 1.8, morning: 0.3 },
];
/** 每種樣貌停留 HOLD_MIN～HOLD_MAX 秒、換成下一種花 BLEND 秒（現實時間）【提案】 */
export const MOOD_HOLD_MIN = 300, MOOD_HOLD_MAX = 540, MOOD_BLEND = 120;
/** 場景直射日光的倍率（WorldView 讀；體積雲依目前樣貌寫入） */
export const SKY_MOOD = { sunK: 1 };
/** 網址 ?sky=<key 或 1 起算的編號> 固定一種樣貌（cloudlab 拍圖用）；?skydrift=<秒> 把停留時間縮短（動態驗證用） */
export function skyMoodFromUrl(): { fixed: number; drift: number } {
  try {
    const q = new URLSearchParams(location.search), s = q.get('sky');
    let fixed = -1;
    if (!s && q.get('azrtest') === 'cloudlab') fixed = 0;      // cloudlab 沒指定時固定「積雲晴天」，和之前的圖可以比較
    if (s) { const n = Number(s); fixed = Number.isInteger(n) && n >= 1 && n <= SKY_MOODS.length ? n - 1 : SKY_MOODS.findIndex((m) => m.key === s); }
    return { fixed, drift: Math.max(0, Number(q.get('skydrift')) || 0) };
  } catch { return { fixed: -1, drift: 0 }; }
}
/** 依時刻挑下一種樣貌（不選目前這一種） */
export function pickMood(cur: number, hour: number, rnd = Math.random): number {
  const aft = hour >= 12 && hour < 17.5, morn = hour >= 5 && hour < 10;
  const ws = SKY_MOODS.map((m, i) => i === cur ? 0 : m.weight * (aft ? m.afternoon ?? 1 : 1) * (morn ? m.morning ?? 1 : 1));
  let r = rnd() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < ws.length; i++) { r -= ws[i]; if (r <= 0 && ws[i] > 0) return i; }
  return (cur + 1) % SKY_MOODS.length;
}
