// mock 后端的第 14 周部分：场景、温度关怀策略、夜间照明 / 无人关灯、关怀提醒、阈值设置。
// 接口与字段按 任务与文档/06-第14周接口约定.md；算法与优先级见 careRules.ts。
// 真实后端由叶妍泽在 feature/week14-backend 实现；两边对不上时以后端为准，并同步改这里和 06 文档。

import { computeTarget, decide, fmtClock, inWindow } from "./careRules";

type Row = Record<string, any>;

export class CareHttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
const bad = (m: string) => new CareHttpError(400, m);

/** mock 后端提供给本模块的能力 */
export interface CareHost {
  db: Row;
  device(id: number): Row;
  room(id: number): Row;
  /** 走正常命令链路下发；source: USER / AUTO / SCENE */
  submit(deviceId: number, body: { capability: string; value: unknown }, source: string): Row;
  command(requestId: string): Row;
  validateCommand(device: Row, key: string, value: unknown): void;
  capabilities(type: string): Row;
}

const nowIso = () => new Date().toISOString();

// ---------------- 种子数据 ----------------
export const DEFAULT_SETTINGS = {
  nightStart: "22:00",
  nightEnd: "06:00",
  nightLightLevel: 20,
  nightLightBrightness: 10,
  nightLightOffMinutes: 2,
  vacancyOffMinutes: 15,
  inactivityHours: 3,
  extremeLow: 8, extremeHigh: 36, extremeMinutes: 5, failureLimit: 3,
  tempLow: 16, tempHigh: 30, humidityAlert: 80, lowMinutes: 10, highMinutes: 10, humidMinutes: 10, ineffectiveMinutes: 30, minChange: 0.5, pauseMinutes: 5,
  humidityHigh: 70,
  takeoverMinutes: 60,
};

/** 预置三种场景（设备 ID 与种子数据一致：1/2 空调，5～9、13 灯，10～12 窗帘） */
export function seedScenes(): Row[] {
  const a = (deviceId: number, capability: string, value: unknown, delaySeconds = 0, useTarget = false) => ({ deviceId, capability, value, delaySeconds, useTarget });
  return [
    {
      id: 1,
      code: "HOME",
      name: "回家",
      enabled: true,
      builtin: true,
      trigger: { type: "MANUAL" },
      actions: [a(6, "power", true), a(6, "brightness", 70), a(11, "position", 100), a(2, "mode", "AUTO"), a(2, "targetTemperature", null, 0, true), a(2, "power", true)],
      updatedAt: nowIso(),
    },
    {
      id: 2,
      code: "AWAY",
      name: "离家",
      enabled: true,
      builtin: true,
      trigger: { type: "SENSOR", roomId: 2, condition: "NO_PRESENCE", minutes: 60 },
      actions: [5, 6, 7, 8, 9, 13].map((id) => a(id, "power", false)).concat([a(1, "power", false), a(2, "power", false), a(10, "position", 0), a(11, "position", 0), a(12, "position", 0)]),
      updatedAt: nowIso(),
    },
    {
      id: 3,
      code: "SLEEP",
      name: "睡眠",
      enabled: true,
      builtin: true,
      trigger: { type: "SCHEDULE", time: "22:30" },
      actions: [
        a(6, "power", false),
        a(9, "power", false),
        a(13, "power", false),
        a(5, "power", false),
        a(7, "brightness", 10),
        a(7, "power", true),
        a(10, "position", 0),
        a(11, "position", 0),
        a(1, "mode", "AUTO"),
        a(1, "targetTemperature", null, 0, true),
        a(1, "power", true),
        a(7, "power", false, 30),
      ],
      updatedAt: nowIso(),
    },
  ];
}

export function seedCare(): Row {
  return {
    clock: null as null | { simTime: string; at: number },
    activeScene: null as null | { code: string; at: string },
    lastActivity: {} as Record<string, string>,
    vacant: {} as Record<string,number>,
    lastPresence: {} as Record<string, string>,
    lastAnyActivity: null as null | string,
    monitorStart: null as null | string,
    nightLight: { auto: false, manualUntil: null as null | string },
    manualLights: {} as Record<string, string>,
    lastCommand: {} as Record<string, Row>,
    schedCheck: null as null | string,
    sensorEpisode: {} as Record<string, boolean>,
    lastRun: {} as Record<string, string>,
    lastEval: 0,
  };
}

const AUDIENCE: Record<string, string[]> = {
  GAS: ["ELDER", "CHILD"],
  INACTIVITY: ["ELDER", "CHILD"],
  DEVICE_OFFLINE: ["CHILD"],
  NIGHT_LIGHT: ["ELDER"],
  AC_FAILED: ["ELDER","CHILD"], TEMP_EXTREME: ["ELDER","CHILD"], TEMP_LOW: ["ELDER", "CHILD"], TEMP_HIGH: ["ELDER", "CHILD"], HUMID_HIGH: ["ELDER", "CHILD"], AC_WEAK: ["ELDER", "CHILD"], CLIMATE_PAUSED: ["ELDER", "CHILD"],
};
const LEVEL_ORDER: Record<string, number> = { URGENT: 0, WARN: 1, INFO: 2 };
const TERMINAL = ["SUCCESS", "FAILED", "TIMEOUT", "SKIPPED", "REJECTED"];

export class MockCare {
  constructor(private h: CareHost, private opts: { stepGapMs: number }) {}

  private get db() {
    return this.h.db;
  }
  private get care() {
    return this.db.care;
  }
  private get settings() {
    return this.db.careSettings;
  }

  // ---------------- 时钟 ----------------
  /** 模拟时钟：取最近一次上报的 simTime，再加上之后经过的现实时间（没有 simTime 时就是现实时间） */
  simNow(): Date {
    const c = this.care.clock;
    if (!c) return new Date();
    return new Date(Date.parse(c.simTime) + (Date.now() - c.at));
  }
  updateClock(simTime: unknown) {
    if (typeof simTime !== "string" || Number.isNaN(Date.parse(simTime))) return;
    this.care.clock = { simTime, at: Date.now() };
  }

  // ---------------- 模拟器上报 ----------------
  presence(sensorId: number, body: any) {
    const d = this.h.device(sensorId);
    if (d.type !== "PRESENCE") throw bad("仅人体存在传感器可上报活动");
    if (d.online !== true) throw new CareHttpError(409, "传感器离线，不能上报");
    if (typeof body?.presence !== "boolean") throw bad("presence 必须是布尔值");
    const level = Number(body.activityLevel ?? 0);
    if (!Number.isInteger(level) || level < 0 || level > 3) throw bad("activityLevel 须为 0～3 的整数");
    this.updateClock(body.simTime);
    const t = this.simNow().toISOString();
    const state = { presence: body.presence, activityLevel: body.presence ? level : 0 };
    this.care.vacant ??= {};
    if(state.presence || level>0 || Date.now()-Date.parse(d.updatedAt)>=30000)delete this.care.vacant[d.id];
    if(!state.presence && !level)this.care.vacant[d.id] ??= Date.parse(t);
    d.stateJson = JSON.stringify(state);
    d.updatedAt = nowIso();
    const room = String(d.roomId);
    this.care.monitorStart ??= t;
    if ((state.presence || level>0) && this.care.activeScene?.code==="AWAY") this.care.activeScene=null;
    if (state.presence) this.care.lastPresence[room] = t;
    if (state.presence && state.activityLevel >= 1) {
      this.care.lastActivity[room] = t;
      this.care.lastAnyActivity = t;
    }
    this.care.lastEval = 0; // 让规则在下一次 tick 立即重新判断
    return d;
  }

  gas(sensorId: number, body: any) {
    const d = this.h.device(sensorId);
    if (d.type !== "GAS_ALARM") throw bad("仅燃气报警器可上报报警状态");
    if (d.online !== true) throw new CareHttpError(409, "燃气报警器离线，不能上报");
    if (typeof body?.alarm !== "boolean") throw bad("alarm 必须是布尔值");
    this.updateClock(body.simTime);
    const state = { ...JSON.parse(d.stateJson || "{}"), alarm: body.alarm };
    d.stateJson = JSON.stringify(state);
    d.updatedAt = nowIso();
    if (body.alarm) {
      this.raise("GAS", "URGENT", { device: d, message: "燃气报警器报警", reason: "模拟燃气报警器上报 alarm=true；请确认燃气灶已关闭并开窗通风（系统不控制燃气阀）" });
    } else this.resolve("GAS", d.id);
    return d;
  }

  // ---------------- 提醒 ----------------
  private raise(type: string, level: string, p: { device?: Row; roomId?: number; message: string; reason: string }) {
    const at = this.simNow().toISOString();
    const deviceId = p.device?.id ?? null;
    const open = this.db.alerts.find((a: Row) => a.type === type && a.deviceId === deviceId && !a.resolvedAt);
    if (open) {
      // 持续异常：只更新最近时间、次数和描述，不新增提醒
      open.lastAt = at;
      open.count += 1;
      open.message = p.message;
      return open;
    }
    const roomId = p.device?.roomId ?? p.roomId ?? null;
    const row = {
      id: ++this.db.seq,
      type,
      level,
      roomId,
      roomName: roomId != null ? this.db.rooms.find((r: Row) => r.id === roomId)?.name ?? null : null,
      deviceId,
      deviceName: p.device?.name ?? null,
      message: p.message,
      reason: p.reason,
      firstAt: at,
      lastAt: at,
      count: 1,
      readBy: [] as string[],
      resolvedAt: null as null | string,
    };
    this.db.alerts.unshift(row);
    if (this.db.alerts.length > 300) this.db.alerts.length = 300;
    return row;
  }
  private resolve(type: string, deviceId: number | null) {
    for (const a of this.db.alerts) if (a.type === type && a.deviceId === deviceId && !a.resolvedAt) a.resolvedAt = this.simNow().toISOString();
  }

  listAlerts(role: string, user: string, status: string | null) {
    const visible = this.db.alerts.filter((a: Row) => AUDIENCE[a.type]?.includes(role));
    const rows = visible.map((a: Row) => {
      const { readBy, ...rest } = a;
      return { ...rest, status: a.resolvedAt ? "RESOLVED" : readBy.includes(user) ? "READ" : "OPEN" };
    });
    const filtered = status && status.toUpperCase() === "OPEN" ? rows.filter((a: Row) => a.status === "OPEN") : rows;
    return filtered
      .sort((a: Row, b: Row) => Number(a.status !== "OPEN") - Number(b.status !== "OPEN") || LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || Date.parse(b.lastAt) - Date.parse(a.lastAt))
      .slice(0, 50);
  }
  readAlert(id: number, role: string, user: string) {
    const a = this.db.alerts.find((x: Row) => x.id === id);
    if (!a || !AUDIENCE[a.type]?.includes(role)) throw new CareHttpError(404, "提醒不存在");
    if (!a.readBy.includes(user)) a.readBy.push(user);
    return this.listAlerts(role, user, null).find((x: Row) => x.id === id);
  }

  // ---------------- 阈值 ----------------
  setSettings(body: any) {
    const s = { ...this.settings };
    const hhmm = (v: unknown, f: string) => {
      if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad(`${f} 须为 HH:MM`);
      return v;
    };
    const num = (v: unknown, f: string, lo: number, hi: number) => {
      const n = Number(v);
      if (v == null || v === "" || !Number.isFinite(n) || n < lo || n > hi) throw bad(`${f} 须在 ${lo}～${hi} 之间`);
      return n;
    };
    if ("nightStart" in body) s.nightStart = hhmm(body.nightStart, "夜间开始");
    if ("nightEnd" in body) s.nightEnd = hhmm(body.nightEnd, "夜间结束");
    if ("nightLightLevel" in body) s.nightLightLevel = num(body.nightLightLevel, "光照阈值", 0, 100);
    if ("nightLightBrightness" in body) s.nightLightBrightness = num(body.nightLightBrightness, "小夜灯亮度", 1, 100);
    if ("nightLightOffMinutes" in body) s.nightLightOffMinutes = num(body.nightLightOffMinutes, "小夜灯关闭延时", 1, 60);
    if ("vacancyOffMinutes" in body) s.vacancyOffMinutes = num(body.vacancyOffMinutes, "无人关灯时长", 1, 240);
    if ("inactivityHours" in body) s.inactivityHours = num(body.inactivityHours, "久无活动阈值", 0.5, 24);
    if ("humidityHigh" in body) s.humidityHigh = num(body.humidityHigh, "高湿阈值", 40, 95);
    if ("takeoverMinutes" in body) s.takeoverMinutes = num(body.takeoverMinutes, "手动接管时长", 5, 720);
    for (const key of ["extremeLow","extremeHigh","extremeMinutes","failureLimit","tempLow","tempHigh","humidityAlert","lowMinutes","highMinutes","humidMinutes","ineffectiveMinutes","minChange","pauseMinutes"] as const) {
      if (key in body) s[key] = Number(body[key]);
    }
    this.db.careSettings = s;
    this.care.lastEval = 0;
    return s;
  }

  // ---------------- 温控 ----------------
  manualOverride(roomId: number, body: any) {
    this.h.room(roomId);
    if (typeof body?.manualOverride !== "boolean") throw bad("manualOverride 必须是布尔值");
    const c = this.comfortRow(roomId);
    if (body.manualOverride) {
      const minutes = body.minutes == null ? this.settings.takeoverMinutes : Number(body.minutes);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 720) throw bad("接管时长须在 1～720 分钟之间");
      c.manualOverride = true;
      c.manualOverrideUntil = new Date(this.simNow().getTime() + minutes * 60_000).toISOString();
    } else {
      c.manualOverride = false;
      c.manualOverrideUntil = null;
    }
    this.care.lastEval = 0;
    this.runClimate(roomId);
    return c;
  }

  private comfortRow(roomId: number) {
    const c = this.db.comfort.find((x: Row) => x.roomId === roomId);
    if (!c) throw new CareHttpError(404, "舒适区间不存在");
    return c;
  }

  /** 网页下发的命令：空调 → 本房间手动接管；灯 → 该灯手动优先 */
  onUserCommand(device: Row) {
    const until = new Date(this.simNow().getTime() + this.settings.takeoverMinutes * 60_000).toISOString();
    if (device.type === "AC") {
      const c = this.db.comfort.find((x: Row) => x.roomId === device.roomId);
      if (c && !(c.manualOverride && Date.parse(c.manualOverrideUntil) > this.simNow().getTime())) Object.assign(c, { manualOverride: true, manualOverrideUntil: until });
    }
    if (device.type === "LIGHT") {
      this.care.manualLights[String(device.id)] = this.simNow().toISOString();
      if (this.nightLightDevice()?.id === device.id) this.care.nightLight = { auto: false, manualUntil: until };
    }
  }

  /** 计算某房间的温控决策（无副作用） */
  evaluate(roomId: number) {
    const db = this.db;
    const room = this.h.room(roomId);
    const sim = this.simNow();
    const settings = this.settings;
    const comfort = this.comfortRow(roomId);
    if (comfort.manualOverrideUntil && Date.parse(comfort.manualOverrideUntil) <= sim.getTime()) {
      comfort.manualOverride = false;
      comfort.manualOverrideUntil = null;
      this.care.expired ??= {};
      this.care.expired[roomId] = sim.toISOString();
    }
    const sensor = db.devices.find((d: Row) => d.roomId === roomId && d.type === "SENSOR");
    const ac = db.devices.find((d: Row) => d.roomId === roomId && d.type === "AC");
    const sample = db.samples.filter((s: Row) => s.roomId === roomId).at(-1);
    const env = db.environment;
    const stale = !!sample && Date.now() - Date.parse(sample.sampledAt) > 120_000;
    const sensorOk = !!sensor && sensor.online === true && !!sample && !stale;
    const sensorProblem = !sensor ? "本房间没有温湿度传感器" : sensor.online !== true ? `${sensor.name}离线，暂停本房间自动调节` : !sample ? "暂无温湿度采样" : stale ? "温湿度读数超过 2 分钟未更新，暂停本房间自动调节" : undefined;
    const scene = this.care.activeScene?.code ?? null;
    const { target, band, reasons: targetReasons } = computeTarget({ temperature: sensorOk ? sample.temperature : undefined, season: env.season, outdoorTemperature: env.outdoorTemperature, comfortMin: comfort.minTemperature, comfortMax: comfort.maxTemperature, scene });
    const acState = ac ? JSON.parse(ac.stateJson || "{}") : null;
    const decision = decide({
      temperature: sample?.temperature,
      humidity: sample?.humidity,
      target,
      season: env.season,
      humidityHigh: settings.humidityHigh,
      ac: acState,
      acOnline: ac?.online === true,
      sensorOk,
      sensorProblem,
      manualUntil: comfort.manualOverrideUntil,
      scene,
    });
    const reasons = [...targetReasons, `目标温度 ${target}℃（滞回 ±1℃）`, ...decision.reasons];
    if (this.care.expired?.[roomId] && !comfort.manualOverride) reasons.push(`手动接管已于 ${fmtClock(this.care.expired[roomId])} 到期，按最新读数重新判断`);
    if (env.outdoorTemperature != null) reasons.unshift(`室外 ${env.outdoorTemperature}℃，季节 ${env.season}`);
    const pending = ac ? db.commands.find((c: Row) => c.deviceId === ac.id && (c.status === "PENDING" || c.status === "DISPATCHED")) : null;
    return {
      room,
      ac,
      acState,
      decision,
      pending,
      out: {
        roomId,
        roomName: room.name,
        action: decision.action,
        automatic: !["PAUSED_MANUAL", "PAUSED_SENSOR", "PAUSED_DEVICE", "NO_DATA", "OFF"].includes(decision.action),
        targetTemperature: target,
        suggestedTargetTemperature: target,
        hysteresis: 1,
        band: { min: band[0], max: band[1] },
        input: {
          temperature: sample?.temperature ?? null,
          humidity: sample?.humidity ?? null,
          sampledAt: sample?.sampledAt ?? null,
          sensorOnline: sensor?.online === true,
          stale,
          outdoorTemperature: env.outdoorTemperature,
          season: env.season,
          lightLevel: env.lightLevel,
          comfortMin: comfort.minTemperature,
          comfortMax: comfort.maxTemperature,
          manualOverride: comfort.manualOverride === true,
          acState,
          scene,
        },
        reasons,
        explanation: decision.reasons.at(-1) ?? "",
        manualOverrideUntil: comfort.manualOverrideUntil ?? null,
        acDeviceId: ac?.id ?? null,
        acOnline: ac?.online === true,
        lastCommand: this.care.lastCommand[String(roomId)] ?? null,
        evaluatedAt: sim.toISOString(),
      },
    };
  }

  private runClimate(roomId: number) {
    const e = this.evaluate(roomId);
    if (!e.ac || e.pending || !e.decision.commands.length) return;
    for (const c of e.decision.commands) {
      const cmd = this.h.submit(e.ac.id, c, "AUTO");
      this.care.lastCommand[String(roomId)] = { requestId: cmd.requestId, capability: c.capability, value: c.value, status: cmd.status, at: this.simNow().toISOString(), message: e.decision.reasons.at(-1) };
    }
  }

  advice(roomId: number) {
    const e = this.evaluate(roomId);
    const last = e.out.lastCommand;
    if (last?.requestId) {
      const c = this.db.commands.find((x: Row) => x.requestId === last.requestId);
      if (c) last.status = c.status;
    }
    return e.out;
  }

  // ---------------- 照明 ----------------
  private nightLightDevice() {
    const lights = this.db.devices.filter((d: Row) => d.type === "LIGHT");
    return lights.find((d: Row) => /走廊|小夜灯/.test(d.name)) ?? null;
  }
  private busy(deviceId: number) {
    return this.db.commands.some((c: Row) => c.deviceId === deviceId && (c.status === "PENDING" || c.status === "DISPATCHED"));
  }
  private send(d: Row, capability: string, value: unknown) {
    if (d.online !== true || this.busy(d.id)) return false;
    this.h.submit(d.id, { capability, value }, "AUTO");
    return true;
  }

  private lighting(sim: Date) {
    const s = this.settings;
    const env = this.db.environment;
    const night = inWindow(sim, s.nightStart, s.nightEnd);
    const dark = Number(env.lightLevel ?? 100) <= s.nightLightLevel;
    const last = this.care.lastAnyActivity ? Date.parse(this.care.lastAnyActivity) : null;
    const recent = last != null && sim.getTime() - last < s.nightLightOffMinutes * 60_000 && sim.getTime() >= last;
    const nl = this.nightLightDevice();
    const nlManual = this.care.nightLight.manualUntil && Date.parse(this.care.nightLight.manualUntil) > sim.getTime();
    if (nl && !nlManual) {
      const st = JSON.parse(nl.stateJson || "{}");
      if (night && dark && recent) {
        if (!st.power || st.brightness !== s.nightLightBrightness) {
          if (st.brightness !== s.nightLightBrightness) this.send(nl, "brightness", s.nightLightBrightness);
          else this.send(nl, "power", true);
        }
        if (!this.care.nightLight.auto) {
          this.care.nightLight.auto = true;
          this.raise("NIGHT_LIGHT", "INFO", { device: nl, message: "夜间起身，已开启走廊小夜灯", reason: `夜间 ${s.nightStart}～${s.nightEnd}、光照 ${env.lightLevel} ≤ ${s.nightLightLevel} 且检测到活动；连续 ${s.nightLightOffMinutes} 分钟无活动后自动关闭` });
        }
      } else if (this.care.nightLight.auto) {
        if (st.power) this.send(nl, "power", false);
        else {
          this.care.nightLight.auto = false;
          this.resolve("NIGHT_LIGHT", nl.id);
        }
      }
    }
    // 普通房间持续无人关灯（小夜灯在夜间自动模式下不归这条规则管；手动开灯从开灯时刻重新计时）
    for (const room of this.db.rooms) {
      const ps = this.db.devices.find((d: Row) => d.roomId === room.id && d.type === "PRESENCE");
      if (!ps) continue;
      const present = JSON.parse(ps.stateJson || "{}").presence === true;
      const lastSeen = this.care.lastPresence[String(room.id)] ?? this.care.monitorStart;
      if (present || !lastSeen) continue;
      for (const light of this.db.devices.filter((d: Row) => d.roomId === room.id && d.type === "LIGHT")) {
        if (this.care.nightLight.auto && nl?.id === light.id) continue;
        const st = JSON.parse(light.stateJson || "{}");
        if (!st.power) continue;
        const manualAt = this.care.manualLights[String(light.id)];
        const since = Math.max(Date.parse(lastSeen), manualAt ? Date.parse(manualAt) : 0);
        if (sim.getTime() - since >= s.vacancyOffMinutes * 60_000) this.send(light, "power", false);
      }
    }
  }

  private inactivity(sim: Date) {
    const s = this.settings;
    const night = inWindow(sim, s.nightStart, s.nightEnd);
    const lastIso = this.care.lastAnyActivity ?? this.care.monitorStart;
    if (!lastIso) return;
    // 只统计白天的安静时长：从“最近一次活动”和“今天夜间结束时刻”中较晚的一个算起（夜里睡觉不算久无活动）
    const [eh, em] = s.nightEnd.split(":").map(Number);
    const dayStart = new Date(sim);
    dayStart.setHours(eh, em || 0, 0, 0);
    if (dayStart.getTime() > sim.getTime()) dayStart.setDate(dayStart.getDate() - 1);
    const quietMs = sim.getTime() - Math.max(Date.parse(lastIso), dayStart.getTime());
    const open = this.db.alerts.find((a: Row) => a.type === "INACTIVITY" && !a.resolvedAt);
    if (open && this.care.lastAnyActivity && Date.parse(this.care.lastAnyActivity) > Date.parse(open.firstAt)) {
      open.resolvedAt = this.care.lastAnyActivity;
      return;
    }
    if (!night && quietMs >= s.inactivityHours * 3_600_000) {
      const hours = Math.floor((quietMs / 3_600_000) * 10) / 10;
      const where = this.db.devices.find((d: Row) => d.type === "PRESENCE" && JSON.parse(d.stateJson || "{}").presence === true);
      this.raise("INACTIVITY", "WARN", {
        roomId: where?.roomId,
        message: `白天已连续 ${hours} 小时没有检测到活动`,
        reason: `最近一次活动 ${fmtClock(lastIso)}（白天从 ${s.nightEnd} 起算），超过阈值 ${s.inactivityHours} 小时；请家人电话确认（系统不自动外呼）`,
      });
    }
  }

  private offline() {
    for (const d of this.db.devices) {
      if (d.online === false) this.raise("DEVICE_OFFLINE", "WARN", { device: d, message: `${d.name}离线`, reason: "设备未在线（模拟器注入离线或心跳中断）；离线期间不能下发命令，相关自动规则暂停" });
      else this.resolve("DEVICE_OFFLINE", d.id);
    }
  }

  // ---------------- 场景 ----------------
  listScenes() {
    return this.db.scenes;
  }

  saveScene(id: number | null, body: any) {
    const db = this.db;
    const old = id == null ? null : db.scenes.find((s: Row) => s.id === id);
    if (id != null && !old) throw new CareHttpError(404, "场景不存在");
    const name = String(body?.name ?? "").trim();
    if (!name || name.length > 30) throw bad("场景名称长度须为 1～30");
    if (db.scenes.some((s: Row) => s.name === name && s.id !== id)) throw new CareHttpError(409, "场景名称重复");
    const trigger = old?.code==="AWAY" && body.trigger?.type==="SENSOR"
      ? {...body.trigger,condition:"NO_PRESENCE",scope:"ALL"}
      : this.checkTrigger(body.trigger ?? { type: "MANUAL" });
    if (!Array.isArray(body.actions) || body.actions.length === 0 || body.actions.length > 30) throw bad("动作须为 1～30 条");
    const actions = body.actions.map((a: any, i: number) => {
      const at = `第 ${i + 1} 条动作：`;
      const d = db.devices.find((x: Row) => x.id === Number(a?.deviceId));
      if (!d) throw bad(`${at}设备 ${a?.deviceId} 不存在`);
      const cap = this.h.capabilities(d.type)?.[a.capability];
      if (!cap || cap.writable === false) throw bad(`${at}${d.name}没有可写能力 ${a.capability}`);
      const useTarget = a.useTarget === true;
      if (useTarget && !(d.type === "AC" && a.capability === "targetTemperature")) throw bad(`${at}只有空调目标温度可以使用动态目标`);
      if (!useTarget) {
        try {
          this.h.validateCommand(d, a.capability, a.value);
        } catch (e) {
          throw bad(at + (e as Error).message);
        }
      }
      const delay = Number(a.delaySeconds ?? 0);
      if (!Number.isInteger(delay) || delay < 0 || delay > 3600) throw bad(`${at}延时须为 0～3600 秒的整数`);
      return { deviceId: d.id, capability: a.capability, value: useTarget ? null : a.value, useTarget, delaySeconds: delay };
    });
    const row = old ?? { id: ++db.seq, code: `CUSTOM-${db.seq}`, builtin: false, enabled: true };
    Object.assign(row, { name, trigger, actions, updatedAt: nowIso() });
    if (typeof body.quick === "boolean") row.quick = body.quick;
    if (typeof body.enabled === "boolean") row.enabled = body.enabled;
    if (!old) db.scenes.push(row);
    return row;
  }

  private checkTrigger(t: any) {
    const type = String(t?.type ?? "MANUAL").toUpperCase();
    if (type === "MANUAL") return { type };
    if (type === "SCHEDULE") {
      if (typeof t.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.time)) throw bad("定时触发的时间须为 HH:MM");
      return { type, time: t.time };
    }
    if (type === "SENSOR") {
      const room = this.h.room(Number(t.roomId));
      if (!this.db.devices.some((d: Row) => d.roomId === room.id && d.type === "PRESENCE")) throw bad(`「${room.name}」没有人体存在传感器，不能用作触发条件`);
      if (!["PRESENCE", "NO_PRESENCE"].includes(t.condition)) throw bad("传感器条件须为 PRESENCE 或 NO_PRESENCE");
      const minutes = Number(t.minutes ?? 0);
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > 720) throw bad("持续时间须为 0～720 分钟");
      return { type, roomId: room.id, condition: t.condition, minutes };
    }
    throw bad("触发方式须为 MANUAL / SCHEDULE / SENSOR");
  }

  deleteScene(id: number) {
    const s = this.db.scenes.find((x: Row) => x.id === id);
    if (!s) throw new CareHttpError(404, "场景不存在");
    if (s.builtin) throw bad("预置场景不能删除，可以停用");
    this.db.scenes = this.db.scenes.filter((x: Row) => x.id !== id);
    return { deleted: true };
  }

  setEnabled(id: number, body: any) {
    const s = this.db.scenes.find((x: Row) => x.id === id);
    if (!s) throw new CareHttpError(404, "场景不存在");
    if (typeof body?.enabled !== "boolean") throw bad("enabled 必须是布尔值");
    s.enabled = body.enabled;
    s.updatedAt = nowIso();
    return s;
  }

  execute(id: number, trigger: string, actor: string) {
    const db = this.db;
    const scene = db.scenes.find((x: Row) => x.id === id);
    if (!scene) throw new CareHttpError(404, "场景不存在");
    if (!scene.enabled) throw new CareHttpError(409, `「${scene.name}」已停用，请先启用`);
    const running = db.executions.find((e: Row) => e.sceneId === id && e.status === "RUNNING");
    if (running) return running; // 连续两次点击不重复执行（避免抖动）
    if (["HOME", "AWAY", "SLEEP"].includes(scene.code)) this.care.activeScene = { code: scene.code, at: this.simNow().toISOString() };
    let due = Date.now();
    const steps = scene.actions.map((a: Row, index: number) => {
      due += Math.max(this.opts.stepGapMs, a.delaySeconds * 1000);
      const d = db.devices.find((x: Row) => x.id === a.deviceId);
      return { index, deviceId: a.deviceId, deviceName: d?.name ?? `设备 ${a.deviceId}`, roomName: d ? db.rooms.find((r: Row) => r.id === d.roomId)?.name : null, capability: a.capability, value: a.value, useTarget: a.useTarget === true, status: "WAITING", reason: a.delaySeconds ? `等待 ${a.delaySeconds} 秒` : "", requestId: null, actualValue: null, dueAt: due };
    });
    const exe = { executionId: `X-${++db.seq}`, sceneId: id, sceneName: scene.name, sceneCode: scene.code, status: "RUNNING", trigger, triggeredBy: actor, startedAt: nowIso(), finishedAt: null, steps, summary: "" };
    db.executions.unshift(exe);
    if (db.executions.length > 50) db.executions.length = 50;
    this.care.lastRun[String(id)] = this.simNow().toISOString();
    this.stepScenes();
    return exe;
  }

  publicExecution(e: Row) {
    return { ...e, steps: e.steps.map(({ dueAt, useTarget, ...s }: Row) => (void dueAt, void useTarget, s)) };
  }

  getExecution(id: string) {
    const e = this.db.executions.find((x: Row) => x.executionId === id);
    if (!e) throw new CareHttpError(404, "执行记录不存在");
    return this.publicExecution(e);
  }

  sceneExecutions(id: number) {
    return this.db.executions.filter((e: Row) => e.sceneId === id).slice(0, 10).map((e: Row) => this.publicExecution(e));
  }

  private stepScenes() {
    const db = this.db;
    for (const e of db.executions) {
      if (e.status !== "RUNNING") continue;
      for (const s of e.steps) {
        if (s.status === "WAITING" && Date.now() >= s.dueAt) this.dispatch(s);
        if ((s.status === "PENDING" || s.status === "DISPATCHED") && s.requestId) {
          const c = db.commands.find((x: Row) => x.requestId === s.requestId);
          if (c) {
            s.status = c.status;
            if (c.status === "SUCCESS") Object.assign(s, { actualValue: c.actualValue, reason: "" });
            if (c.status === "FAILED" || c.status === "TIMEOUT") s.reason = c.errorMessage ?? (c.status === "TIMEOUT" ? "设备未在规定时间内回报" : "设备执行失败");
          }
        }
      }
      if (e.steps.every((s: Row) => TERMINAL.includes(s.status))) {
        const ok = e.steps.filter((s: Row) => s.status === "SUCCESS").length;
        const bad = e.steps.length - ok;
        e.status = bad === 0 ? "SUCCESS" : ok === 0 ? "FAILED" : "PARTIAL";
        e.finishedAt = nowIso();
        const failed = e.steps.filter((s: Row) => s.status !== "SUCCESS").map((s: Row) => `${s.deviceName}（${s.reason || s.status}）`);
        e.summary = `共 ${e.steps.length} 条动作：成功 ${ok} 条` + (bad ? `，未成功 ${bad} 条：${[...new Set(failed)].join("、")}` : "");
      }
    }
  }

  private dispatch(s: Row) {
    const db = this.db;
    const d = db.devices.find((x: Row) => x.id === s.deviceId);
    if (!d) return Object.assign(s, { status: "SKIPPED", reason: "设备已删除，跳过并记录配置错误" });
    let value = s.value;
    if (s.useTarget) {
      try {
        value = this.evaluate(d.roomId).out.targetTemperature;
        s.value = value;
      } catch {
        return Object.assign(s, { status: "SKIPPED", reason: "无法计算动态目标温度" });
      }
    }
    if (d.type === "AC") {
      const c = db.comfort.find((x: Row) => x.roomId === d.roomId);
      if (c?.manualOverrideUntil && Date.parse(c.manualOverrideUntil) > this.simNow().getTime())
        return Object.assign(s, { status: "SKIPPED", reason: `老人手动接管中（至 ${fmtClock(c.manualOverrideUntil)}），相关动作暂停` });
    }
    try {
      const cmd = this.h.submit(d.id, { capability: s.capability, value }, "SCENE");
      Object.assign(s, { status: cmd.status, requestId: cmd.requestId, reason: "" });
    } catch (e) {
      Object.assign(s, { status: "REJECTED", reason: (e as Error).message });
    }
  }

  private triggers(sim: Date) {
    const prev = this.care.schedCheck ? Date.parse(this.care.schedCheck) : sim.getTime();
    for (const scene of this.db.scenes) {
      if (!scene.enabled) continue;
      const t = scene.trigger ?? {};
      if (t.type === "SCHEDULE" && t.time) {
        const [hh, mm] = t.time.split(":").map(Number);
        const occ = new Date(sim);
        occ.setHours(hh, mm, 0, 0);
        if (occ.getTime() > sim.getTime()) occ.setDate(occ.getDate() - 1);
        const lastRun = this.care.lastRun[String(scene.id)];
        if (occ.getTime() > prev && (!lastRun || Date.parse(lastRun) < occ.getTime())) this.safeRun(scene, "SCHEDULE");
      }
      if (t.type === "SENSOR") {
        if(scene.code==="AWAY"){
          const sensors=this.db.devices.filter((d:Row)=>d.type==="PRESENCE");
          const ready=this.db.rooms.length>0 && this.db.rooms.every((r:Row)=>sensors.some((d:Row)=>d.roomId===r.id)) &&
            sensors.every((d:Row)=>d.online && Date.now()-Date.parse(d.updatedAt)<30000 && this.care.vacant?.[d.id] &&
              sim.getTime()-this.care.vacant[d.id]>=(t.minutes??60)*60000);
          if(ready&&!this.care.sensorEpisode[scene.id])this.safeRun(scene,"SENSOR");
          this.care.sensorEpisode[scene.id]=ready;
          continue;
        }
        const ps = this.db.devices.find((d: Row) => d.roomId === t.roomId && d.type === "PRESENCE");
        if (!ps) continue;
        const st = JSON.parse(ps.stateJson || "{}");
        const key = String(scene.id);
        const want = t.condition === "PRESENCE";
        if (st.presence !== want) {
          this.care.sensorEpisode[key] = false;
          continue;
        }
        const since = want ? this.care.lastPresence[String(t.roomId)] : this.care.lastPresence[String(t.roomId)] ?? this.care.monitorStart;
        if (!since || this.care.sensorEpisode[key]) continue;
        const held = want ? 0 : sim.getTime() - Date.parse(since);
        if (held >= (t.minutes ?? 0) * 60_000) {
          this.care.sensorEpisode[key] = true;
          this.safeRun(scene, "SENSOR");
        }
      }
    }
    this.care.schedCheck = sim.toISOString();
  }

  private safeRun(scene: Row, trigger: string) {
    try {
      this.execute(scene.id, trigger, "system");
    } catch {
      /* 已停用等情况：忽略 */
    }
  }

  // ---------------- 周期运行 ----------------
  tick() {
    this.stepScenes();
    if (Date.now() - this.care.lastEval < 1000) return;
    this.care.lastEval = Date.now();
    const sim = this.simNow();
    const s = this.settings;
    // 场景上下文：离家后检测到活动 → 回到普通；睡眠在夜间结束时自动结束
    const active = this.care.activeScene;
    if (active?.code === "AWAY" && this.care.lastAnyActivity && Date.parse(this.care.lastAnyActivity) > Date.parse(active.at)) this.care.activeScene = null;
    if (active?.code === "SLEEP" && !inWindow(sim, s.nightStart, s.nightEnd) && sim.getTime() - Date.parse(active.at) > 3_600_000) this.care.activeScene = null;
    this.triggers(sim);
    for (const room of this.db.rooms) {
      if (this.db.devices.some((d: Row) => d.roomId === room.id && d.type === "SENSOR")) {
        try {
          this.runClimate(room.id);
        } catch {
          /* 单个房间出错不影响其它房间 */
        }
      }
    }
    this.lighting(sim);
    this.inactivity(sim);
    this.offline();
    this.stepScenes();
  }
}
