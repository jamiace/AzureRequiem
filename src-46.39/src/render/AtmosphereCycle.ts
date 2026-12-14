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

export function solarLighting(hour: number) {
  const phase = (hour - 12) * Math.PI / 12;
  const latitude = 24 * Math.PI / 180;
  const x = -Math.sin(phase), y = Math.cos(phase) * Math.cos(latitude), z = Math.cos(phase) * Math.sin(latitude);
  const daylight = ease(Math.max(0, Math.min(1, (y + 0.15) / 0.49)));
  const direct = ease(Math.max(0, Math.min(1, y / 0.38)));
  const warm = direct * (1 - ease(Math.max(0, Math.min(1, (y - 0.1) / 0.54))));
  return { x, y, z, daylight, direct, warm };
}
