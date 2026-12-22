// 仅 mock 模式：页面内的“简化版设备模拟器”，代替 simulator/ 上报两处温湿度、人体存在、燃气和室外环境，
// 让后端没起时也能完整演示第 14 周页面（预设、推进时间）。算法是 simulator/src/climate.mjs、activity.mjs 的精简版，
// 联调和验收一律用真正的 Node 模拟器（http://127.0.0.1:5180）。

type Handle = (method: string, path: string, body: unknown, user: string) => { status: number; body: any };

const SEASON: Record<string, { mean: number; amp: number; indoorOffset: number; humidity: number; light: number }> = {
  SPRING: { mean: 16, amp: 5, indoorOffset: 4, humidity: 55, light: 85 },
  SUMMER: { mean: 30, amp: 4, indoorOffset: 1, humidity: 65, light: 100 },
  AUTUMN: { mean: 17, amp: 5, indoorOffset: 4, humidity: 50, light: 80 },
  WINTER: { mean: 5, amp: 4, indoorOffset: 9, humidity: 42, light: 60 },
};

interface RoomModel {
  roomId: number;
  sensorId: number;
  presenceId: number;
  kind: "bedroom" | "living";
  offset: number;
  temperature: number;
  humidity: number;
  humidityOffset: number;
  pinned: number | null;
}

interface Override {
  roomId: number;
  presence: boolean;
  level: number;
  from: number;
  until: number;
}

export const MOCK_PRESETS = [
  { id: "cold-bedroom", label: "主卧低温" },
  { id: "humid-living", label: "客厅高湿" },
  { id: "night-wake", label: "夜间起身" },
  { id: "daytime-inactive", label: "白天久无活动" },
  { id: "gas-alarm", label: "燃气报警" },
  { id: "device-offline", label: "设备离线" },
  { id: "normal", label: "恢复正常" },
] as const;

export class MockWorld {
  timeScale = 30;
  season = "WINTER";
  private startReal = Date.now();
  private startSim: number;
  private last = Date.now();
  private rooms: RoomModel[];
  private overrides: Override[] = [];
  gas = false;
  manualLight: number | null = null;

  constructor() {
    const d = new Date();
    d.setHours(8, 0, 0, 0);
    this.startSim = d.getTime();
    this.rooms = [
      { roomId: 1, sensorId: 3, presenceId: 14, kind: "bedroom", offset: -1, temperature: 0, humidity: 42, humidityOffset: 0, pinned: null },
      { roomId: 2, sensorId: 4, presenceId: 15, kind: "living", offset: 0.5, temperature: 0, humidity: 42, humidityOffset: 0, pinned: null },
    ];
    for (const r of this.rooms) r.temperature = this.outdoor() + SEASON[this.season].indoorOffset + r.offset;
  }

  now() {
    return new Date(this.startSim + (Date.now() - this.startReal) * this.timeScale);
  }
  private hour() {
    const t = this.now();
    return t.getHours() + t.getMinutes() / 60;
  }
  outdoor() {
    const p = SEASON[this.season];
    return Math.round((p.mean + p.amp * Math.cos(((this.hour() - 14) / 24) * 2 * Math.PI)) * 10) / 10;
  }
  light() {
    if (this.manualLight != null) return this.manualLight;
    const h = this.hour();
    return h < 6 || h > 18 ? 0 : Math.round(SEASON[this.season].light * Math.sin(((h - 6) / 12) * Math.PI));
  }

  private activity(r: RoomModel) {
    const ms = this.now().getTime();
    this.overrides = this.overrides.filter((o) => o.until > ms);
    const o = this.overrides.filter((x) => x.roomId === r.roomId && x.from <= ms).at(-1);
    if (o) return { presence: o.presence, level: o.level };
    const h = this.hour();
    const day = h >= 7 && h < 22;
    if (r.kind === "living") return day ? { presence: true, level: Math.floor(ms / 600_000) % 3 === 0 ? 2 : 1 } : { presence: false, level: 0 };
    return day ? { presence: false, level: 0 } : { presence: true, level: 0 };
  }

  private integrate(r: RoomModel, ac: Record<string, unknown> | null, dt: number) {
    const p = SEASON[this.season];
    const eq = r.pinned ?? this.outdoor() + p.indoorOffset + r.offset;
    let dT = (eq - r.temperature) * (1 - Math.exp(-dt / 3600));
    let hum = p.humidity + r.humidityOffset;
    if (ac && ac.power === true && typeof ac.targetTemperature === "number") {
      const diff = ac.targetTemperature - r.temperature;
      const mode = String(ac.mode ?? "AUTO");
      const allowed = mode === "AUTO" || (mode === "COOL" && diff < 0) || (mode === "HEAT" && diff > 0);
      if (allowed) dT += diff * (1 - Math.exp(-dt / 600));
      if (mode === "COOL") hum -= 10 + r.humidityOffset;
      if (mode === "HEAT") hum -= 6;
      if (mode === "DRY") hum = p.humidity - 8;
      if (allowed || mode === "DRY") r.pinned = null;
    }
    r.temperature += dT;
    r.humidity += (hum - r.humidity) * (1 - Math.exp(-dt / 1800));
  }

  private acStates(handle: Handle) {
    const res = handle("GET", "/api/devices", undefined, "child");
    const list: any[] = res.status === 200 ? res.body : [];
    const map = new Map<number, Record<string, unknown> | null>();
    for (const r of this.rooms) {
      const ac = list.find((d) => d.type === "AC" && d.roomId === r.roomId && d.online);
      map.set(r.roomId, ac ? JSON.parse(ac.stateJson || "{}") : null);
    }
    return map;
  }

  /** 每次轮询调用：推进室温并上报 */
  tick(handle: Handle) {
    const now = Date.now();
    const dt = ((now - this.last) / 1000) * this.timeScale;
    this.last = now;
    const acs = this.acStates(handle);
    for (const r of this.rooms) this.integrate(r, acs.get(r.roomId) ?? null, dt);
    this.report(handle);
  }

  private reportPresence(handle: Handle) {
    const simTime = this.now().toISOString();
    for (const r of this.rooms) {
      const a = this.activity(r);
      handle("POST", `/api/sensors/${r.presenceId}/presence`, { presence: a.presence, activityLevel: a.level, simTime }, "simulator");
    }
  }

  private report(handle: Handle) {
    const simTime = this.now().toISOString();
    handle("PUT", "/api/environment", { outdoorTemperature: this.outdoor(), season: this.season, lightLevel: this.light(), simTime }, "simulator");
    for (const r of this.rooms) {
      handle("POST", `/api/sensors/${r.sensorId}/samples`, { temperature: Math.round(r.temperature * 10) / 10, humidity: Math.round(r.humidity), simTime }, "simulator");
      const a = this.activity(r);
      handle("POST", `/api/sensors/${r.presenceId}/presence`, { presence: a.presence, activityLevel: a.level, simTime }, "simulator");
    }
    handle("POST", "/api/sensors/16/gas", { alarm: this.gas, simTime }, "simulator");
  }

  advance(handle: Handle, minutes: number) {
    const acs = this.acStates(handle);
    for (let i = 1; i <= minutes; i++) {
      this.startSim += 60_000;
      for (const r of this.rooms) this.integrate(r, acs.get(r.roomId) ?? null, 60);
      // 每 5 模拟分钟补报一次人体存在（与 Node 模拟器一致）
      if (i % 5 === 0) this.reportPresence(handle);
    }
    this.last = Date.now();
    this.report(handle);
  }

  private jumpTo(handle: Handle, h: number, m: number) {
    const now = this.now();
    const t = new Date(now);
    t.setHours(h, m, 0, 0);
    if (t <= now) t.setDate(t.getDate() + 1);
    this.advance(handle, Math.round((t.getTime() - now.getTime()) / 60_000));
  }

  private override(roomId: number, presence: boolean, level: number, startIn: number, minutes: number) {
    const from = this.now().getTime() + startIn * 60_000;
    this.overrides.push({ roomId, presence, level, from, until: from + minutes * 60_000 });
  }

  preset(handle: Handle, id: string): string {
    const [bed, living] = this.rooms;
    switch (id) {
      case "cold-bedroom":
        this.season = "WINTER";
        Object.assign(bed, { temperature: 15.5, humidity: 45, pinned: 15 });
        break;
      case "humid-living":
        Object.assign(living, { temperature: 24, humidity: 82, humidityOffset: 25, pinned: 24 });
        break;
      case "night-wake":
        this.overrides = [];
        this.jumpTo(handle, 2, 0);
        this.override(bed.roomId, true, 2, 0, 2);
        this.override(living.roomId, true, 2, 1, 6);
        this.override(bed.roomId, false, 0, 2, 5);
        break;
      case "daytime-inactive":
        this.overrides = [];
        this.jumpTo(handle, 9, 0);
        this.override(living.roomId, true, 0, 0, 360);
        this.override(bed.roomId, false, 0, 0, 360);
        break;
      case "gas-alarm":
        this.gas = true;
        break;
      case "device-offline":
        handle("PUT", "/api/devices/2/online", { online: false }, "simulator");
        break;
      case "normal":
        this.overrides = [];
        this.gas = false;
        this.manualLight = null;
        for (const r of this.rooms) Object.assign(r, { humidityOffset: 0, pinned: null });
        for (let id = 1; id <= 16; id++) handle("PUT", `/api/devices/${id}/online`, { online: true }, "simulator");
        break;
      default:
        throw new Error(`未知预设 ${id}`);
    }
    this.report(handle);
    return MOCK_PRESETS.find((p) => p.id === id)?.label ?? id;
  }

  status() {
    return { simTime: this.now().toISOString(), season: this.season, light: this.light(), gas: this.gas, timeScale: this.timeScale };
  }
}
