// 本地环境模拟器：室外温度 / 季节 / 光照（不计入 13 台设备），以及每个房间独立的室温湿度模型。
// 所有随机数来自带种子的 PRNG，同一种子、同一操作序列得到同一读数，便于重复演示与写测试报告。

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEASON_BY_MONTH = ["WINTER", "WINTER", "SPRING", "SPRING", "SPRING", "SUMMER", "SUMMER", "SUMMER", "AUTUMN", "AUTUMN", "AUTUMN", "WINTER"];
/** 季节参数：室外日均温、昼夜温差半幅、无空调时室内高于室外的幅度、目标湿度、最大光照 */
const SEASON = {
  SPRING: { mean: 16, amp: 5, indoorOffset: 4, humidity: 55, light: 85 },
  SUMMER: { mean: 30, amp: 4, indoorOffset: 1, humidity: 65, light: 100 },
  AUTUMN: { mean: 17, amp: 5, indoorOffset: 4, humidity: 50, light: 80 },
  WINTER: { mean: 5, amp: 4, indoorOffset: 9, humidity: 42, light: 60 },
};

export class Environment {
  constructor({ season, timeScale, seed }) {
    this.fixedSeason = season === "AUTO" ? null : season;
    this.timeScale = timeScale;
    this.seed = seed;
    this.reset();
  }

  reset() {
    this.rand = mulberry32(this.seed);
    this.startReal = Date.now();
    // 模拟时钟从当天 08:00 开始，保证每次重置后的光照/温度曲线相同
    const d = new Date();
    d.setHours(8, 0, 0, 0);
    this.startSim = d.getTime();
    this.manualOutdoor = null;
    this.manualLight = null;
  }

  /** 推进模拟时钟（分钟）；房间温湿度的同步推进由 Simulator.advance 负责 */
  shift(minutes) {
    this.startSim += Math.round(Number(minutes) * 60_000);
  }

  /** 跳到下一个 HH:MM（只向前跳，保证后端看到的模拟时间单调递增） */
  minutesUntil(hhmm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? "").trim());
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`时刻格式应为 HH:MM，收到 ${hhmm}`);
    const now = this.now();
    const target = new Date(now);
    target.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
    return (target.getTime() - now.getTime()) / 60_000;
  }

  now() {
    return new Date(this.startSim + (Date.now() - this.startReal) * this.timeScale);
  }

  season() {
    return this.fixedSeason ?? SEASON_BY_MONTH[this.now().getMonth()];
  }

  setSeason(season) {
    this.fixedSeason = season === "AUTO" ? null : season;
  }

  params() {
    return SEASON[this.season()];
  }

  /** 室外温度：日均温 + 正弦昼夜变化（14 点最高） */
  outdoorTemperature() {
    if (this.manualOutdoor != null) return this.manualOutdoor;
    const p = this.params();
    const t = this.now();
    const hour = t.getHours() + t.getMinutes() / 60;
    const v = p.mean + p.amp * Math.cos(((hour - 14) / 24) * 2 * Math.PI);
    return Math.round(v * 10) / 10;
  }

  /** 光照 0～100：日出 6 点、日落 18 点 */
  lightLevel() {
    if (this.manualLight != null) return this.manualLight;
    const t = this.now();
    const hour = t.getHours() + t.getMinutes() / 60;
    if (hour < 6 || hour > 18) return 0;
    return Math.round(this.params().light * Math.sin(((hour - 6) / 12) * Math.PI));
  }

  /** simTime：模拟时钟，后端用它做“夜间 / 2 分钟无活动 / 3 小时无活动”等计时（第 14 周约定） */
  snapshot() {
    return { outdoorTemperature: this.outdoorTemperature(), season: this.season(), lightLevel: this.lightLevel(), simTime: this.now().toISOString() };
  }
}

/**
 * 单个房间的温湿度：无空调时以 1 小时时间常数趋向“室外温度 + 季节偏移”，
 * 空调开启时以 10 分钟时间常数趋向目标温度（制冷只降、制热只升、自动双向；除湿 DRY 只降湿、温度基本不变）。
 * humidityOffset：预设“高湿”时让本房间的湿度平衡点上移，直到空调除湿/制冷或恢复正常。
 */
export class RoomClimate {
  constructor(roomId, name, env, initialOffset) {
    this.roomId = roomId;
    this.name = name;
    this.env = env;
    this.initialOffset = initialOffset;
    this.reset();
  }

  reset() {
    const p = this.env.params();
    this.temperature = this.env.outdoorTemperature() + p.indoorOffset + this.initialOffset;
    this.humidity = p.humidity;
    this.humidityOffset = 0;
    /** 预设把室温“钉”在某值附近：平衡点改为该值，直到空调介入或恢复正常 */
    this.equilibriumOverride = null;
    this.lastStep = Date.now();
  }

  /** 直接设定本房间读数（控制台“改室温”与预设用） */
  set({ temperature, humidity }) {
    if (temperature != null && Number.isFinite(Number(temperature))) this.temperature = Number(temperature);
    if (humidity != null && Number.isFinite(Number(humidity))) this.humidity = Number(humidity);
  }

  /** 按现实流逝时间推进（正常采样周期调用） */
  step(ac) {
    const now = Date.now();
    const dt = ((now - this.lastStep) / 1000) * this.env.timeScale; // 模拟秒
    this.lastStep = now;
    this.integrate(ac, dt);
    return this.reading();
  }

  /** 推进指定的模拟秒数（推进模拟时间时调用）；ac: { power, mode, targetTemperature } 或 null */
  integrate(ac, dt) {
    if (!(dt > 0)) return;
    const p = this.env.params();
    const equilibrium = this.equilibriumOverride ?? this.env.outdoorTemperature() + p.indoorOffset + this.initialOffset;
    let dT = (equilibrium - this.temperature) * (1 - Math.exp(-dt / 3600));
    let humidityTarget = p.humidity + this.humidityOffset;
    if (ac && ac.power === true && typeof ac.targetTemperature === "number") {
      const diff = ac.targetTemperature - this.temperature;
      const mode = ac.mode ?? "AUTO";
      const allowed = mode === "AUTO" || (mode === "COOL" && diff < 0) || (mode === "HEAT" && diff > 0);
      if (allowed) dT += diff * (1 - Math.exp(-dt / 600));
      if (mode === "COOL") humidityTarget -= 10 + this.humidityOffset;
      if (mode === "HEAT") humidityTarget -= 6;
      if (mode === "DRY") humidityTarget = p.humidity - 8;
      // 空调运行后不再“钉”室温，回到物理模型
      if (allowed || mode === "DRY") this.equilibriumOverride = null;
    }
    this.temperature += dT;
    this.humidity += (humidityTarget - this.humidity) * (1 - Math.exp(-dt / 1800));
  }

  reading() {
    const noise = (this.env.rand() - 0.5) * 0.1;
    this.temperature = Math.min(79, Math.max(-39, this.temperature));
    this.humidity = Math.min(99, Math.max(1, this.humidity));
    return {
      temperature: Math.round((this.temperature + noise) * 10) / 10,
      humidity: Math.round(this.humidity),
    };
  }
}
