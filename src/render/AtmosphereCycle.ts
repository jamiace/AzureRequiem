const TRANSITION = 30;
const TYPES = ['clear', 'cloudy', 'dusk', 'storm'] as const;
export type WeatherId = typeof TYPES[number];
export const WEATHER_TYPES = TYPES;
export const HOUR_SPEEDS = [5, 10, 15, 30, 60] as const;

export class AtmosphereCycle {
  private seconds = 0;
  private hourProgress = 1;
  private automaticLeg = false;
  private weatherAge = TRANSITION;
  private weatherNext = 0;
  private hourFrom = 12;
  private hourDelta = 0;
  private solarFrom = 0;
  private solarTarget = 0;
  private pendingWeather: WeatherId | null = null;
  hour = 12;
  weatherFrom: WeatherId = 'clear';
  weather: WeatherId = 'clear';
  autoHour = false;
  private hourSeconds = 60;
  autoWeather = false;
  revision = 0;

  reset(id: string) {
    this.pendingWeather = null;
    this.weather = this.weatherFrom = TYPES.find(type => type === id) ?? 'clear';
    this.hourFrom = this.hour = id === 'dusk' ? 17 : 12;
    this.hourDelta = 0;
    this.solarFrom = this.solarTarget = 0;
    this.hourProgress = 1;
    this.automaticLeg = false;
    this.weatherAge = TRANSITION;
    this.seconds = 0;
    this.weatherNext = 120 + Math.random() * 100;
    this.autoHour = this.autoWeather = false; this.rateFn = null;
    this.revision++;
  }

  get hourMix() { return this.automaticLeg ? this.hourProgress : ease(this.hourProgress); }
  get weatherMix() { return ease(this.weatherAge / TRANSITION); }
  get solarMix() { return this.solarFrom + (this.solarTarget - this.solarFrom) * ease(this.hourProgress); }
  get displayHour() { return (this.hourFrom + this.hourDelta * this.hourMix + 24) % 24; }
  get changingHour() { return this.hourProgress < 1; }
  get changingWeather() { return this.weatherAge < TRANSITION; }
  get secondsPerHour() { return this.hourSeconds; }
  set secondsPerHour(seconds: number) {
    if (HOUR_SPEEDS.some(speed => speed === seconds)) this.hourSeconds = seconds;
  }

  /**
   * 第 45.11 版：從指定時刻開始連續走的時鐘（正常關卡用）：光線用真實的太陽位置（solarMix = 1），每一小時是 secondsPerHour 秒現實時間，
   *   一小時接一小時線性前進（和日夜測試的「自動前進」同一套）
   */
  /** 45.97：依當下時刻決定時間推進速度（第三關傍晚到清晨加快） */
  rateFn: ((hour: number) => number) | null = null;
  startClock(hour: number, secondsPerHour: number, rateFn: ((hour: number) => number) | null = null) {
    this.rateFn = rateFn;
    this.hourFrom = this.hour = ((hour % 24) + 24) % 24; this.hourDelta = 0; this.hourProgress = 1;
    this.solarFrom = this.solarTarget = 1; this.automaticLeg = true;
    this.hourSeconds = Math.max(1, secondsPerHour); this.autoHour = true; this.revision++;
  }
  setHour(hour: number, forward = false) {
    this.solarFrom = this.solarMix; this.solarTarget = 1;
    this.hourFrom = this.displayHour;
    this.hour = hour;
    this.hourDelta = forward ? (hour - this.hourFrom + 24) % 24 :
      (hour - this.hourFrom + 36) % 24 - 12;
    this.hourProgress = 0;
    this.automaticLeg = forward;
    this.revision++;
  }

  setWeather(id: WeatherId) {
    if (this.changingWeather) { this.pendingWeather = id === this.weather ? null : id; return; }
    if (id === this.weather) return;
    this.weatherFrom = this.weather;
    this.weather = id;
    this.weatherAge = 0;
    this.weatherNext = this.seconds + 120 + Math.random() * 100;
    this.revision++;
  }

  randomWeather() {
    const options = TYPES.filter(id => id !== this.weather);
    this.setWeather(options[Math.floor(Math.random() * options.length)]);
  }

  update(dt: number) {
    this.seconds += dt;
    if (this.pendingWeather && !this.changingWeather) {
      const pending = this.pendingWeather;
      this.pendingWeather = null;
      this.setWeather(pending);
    }
    const hourChanged = this.advanceHours(dt);
    const weatherChanging = this.changingWeather;
    this.weatherAge = Math.min(TRANSITION, this.weatherAge + dt);
    if (this.autoWeather && this.seconds >= this.weatherNext && !this.changingWeather) this.randomWeather();
    return hourChanged || weatherChanging || this.changingWeather;
  }

  private advanceHours(dt: number) {
    let changed = false;
    while (dt > 0 && (this.changingHour || this.autoHour)) {
      if (!this.changingHour) this.setHour((this.hour + 1) % 24, true);
      const duration = this.automaticLeg && this.rateFn ? Math.max(1, this.rateFn(this.displayHour)) : this.secondsPerHour * (this.automaticLeg ? 1 : 0.5);      // 45.97：速度依當下時刻（每格重新取，跨過 18:00、05:45 時馬上換速度）
      const remaining = (1 - this.hourProgress) * duration;
      this.hourProgress = dt >= remaining ? 1 : this.hourProgress + dt / duration;
      dt -= remaining;
      changed = true;
    }
    return changed;
  }
}

function ease(t: number) { return t * t * (3 - 2 * t); }

/**
 * 46.64（導演：「日出跟黃昏，飛機還在用夜晚的光線，有夠不搭」）：太陽光穿過大氣剩下多少（RGB），和天空（Takram／Bruneton 大氣）同一組係數：
 *   瑞利散射 (5.802, 13.558, 33.1)e-3／km、高度尺度 8 km；米氏消光 4.44e-3／km、1.2 km；臭氧吸收 (0.65, 1.881, 0.085)e-3／km（10～40 km 的三角分布）；
 *   地球半徑 6360 km、大氣頂 6420 km。沿太陽方向從 0.5 km 高積分光學厚度（Bruneton 的 ComputeOpticalLengthToTopAtmosphereBoundary 同一個做法）。
 *   太陽越低越紅、越暗，連續變化；以前日光用「太陽仰角 0°～22° 平滑升起」的強度，顏色到地平線反而變白（暖色乘上強度），和天空對不上
 */
const ATM_RB = 6360, ATM_RT = 6420, ATM_H0 = 0.5;
const ATM_RAY = [0.005802, 0.013558, 0.0331], ATM_MIE = 0.00444, ATM_OZ = [0.00065, 0.001881, 0.000085];
function atmTransmittance(mu: number): [number, number, number] {
  const r = ATM_RB + ATM_H0, d = -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + ATM_RT * ATM_RT)), N = 96;
  let ray = 0, mie = 0, oz = 0;
  for (let i = 0; i <= N; i++) {
    const t = d * i / N, h = Math.sqrt(t * t + 2 * r * mu * t + r * r) - ATM_RB, w = (i === 0 || i === N ? 0.5 : 1) * d / N;
    ray += Math.exp(-h / 8) * w; mie += Math.exp(-h / 1.2) * w;
    oz += Math.max(0, h < 25 ? h / 15 - 2 / 3 : 8 / 3 - h / 15) * w;
  }
  return [0, 1, 2].map((c) => Math.exp(-(ATM_RAY[c] * ray + ATM_MIE * mie + ATM_OZ[c] * oz))) as [number, number, number];
}
/** 仰角 0°～90°，每 0.25° 一格的透射率表（相對於仰角 25°：25° 以上的日光和以前完全一樣） */
const ATM_STEP = 0.25, ATM_REF = atmTransmittance(Math.sin(25 * Math.PI / 180));
const ATM_TABLE: number[][] = [];
for (let i = 0; i * ATM_STEP <= 90; i++) { const t = atmTransmittance(Math.sin(i * ATM_STEP * Math.PI / 180)); ATM_TABLE.push(t.map((v, c) => Math.min(1, v / ATM_REF[c]))); }
/** 太陽仰角 el（度）的日光：相對於白天的 RGB 倍數（各分量 ≤ 1） */
export function sunTransmit(elDeg: number): [number, number, number] {
  const f = Math.max(0, Math.min(90, elDeg)) / ATM_STEP, i = Math.min(ATM_TABLE.length - 2, Math.floor(f)), k = f - i;
  const a = ATM_TABLE[i], b = ATM_TABLE[i + 1];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}
const sstep = (a: number, b: number, x: number) => ease(Math.max(0, Math.min(1, (x - a) / (b - a))));

/**
 * 太陽位置與日夜的各個權重（全部只由太陽仰角決定、連續）：
 *   daylight：天空本身的日夜（夜空、星星、城市燈火、海面變暗）——沒有改
 *   direct：直射日光的強度倍數（= 透射率最大的紅光分量 × 日輪露出地平線的比例 −1°～+0.6°）
 *   tint：日光顏色的倍數（RGB，最大分量 = 1；太陽越低越橘紅）；warm：45.28 起的下午暖色（太陽 6°～40°）
 *   ambDay：環境光（天光、機體反射的天空）從夜晚的深藍換成白天的天色：太陽 −6°（民用暮光結束）→ +8°
 *   glow：地平線的暖色（日出、黃昏的天光）：太陽 −6° 開始出現，到地平線上完全；太陽升高後由 low 項自然淡掉
 */
export function solarLighting(hour: number) {
  const phase = (hour - 12) * Math.PI / 12;
  const latitude = 24 * Math.PI / 180;
  const x = -Math.sin(phase), y = Math.cos(phase) * Math.cos(latitude), z = Math.cos(phase) * Math.sin(latitude);
  const daylight = ease(Math.max(0, Math.min(1, (y + 0.15) / 0.49)));
  const el = Math.asin(Math.max(-1, Math.min(1, y))) * 180 / Math.PI;
  const tr = sunTransmit(Math.max(el, 0.5)), peak = Math.max(tr[0], tr[1], tr[2]);
  const direct = peak * sstep(-1.5, 1.5, el);      // 日輪從地平線下 1.5° 到上 1.5° 露出（高度 1～3 km 看到的地平線比 0° 低）
  const tint: [number, number, number] = [tr[0] / peak, tr[1] / peak, tr[2] / peak];
  const ambDay = sstep(-6, 8, el), glow = sstep(-6, 0, el);
  // 45.28 起的「下午偏暖」（太陽 6°～40° 日光往 #ff995e 混，強度依舊版的日光曲線）：保留（白天、傍晚前的色調不變）；更低的太陽由大氣透射 tint 負責
  const warm = ease(Math.max(0, Math.min(1, y / 0.38))) * (1 - ease(Math.max(0, Math.min(1, (y - 0.1) / 0.54))));
  return { x, y, z, el, daylight, direct, tint, warm, ambDay, glow };
}
