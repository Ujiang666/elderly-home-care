// 设备模拟器核心：
//   命令：轮询 GET /commands/pending → POST /commands/{requestId}/claim → 执行 → POST /commands/{requestId}/report
//   采样：主卧、客厅两台温湿度传感器各自按本房间模型独立上报 POST /sensors/{id}/samples
//   环境：室外温度/季节/光照 PUT /environment（不计入 13 台设备）
//   故障：可按设备注入 离线 / 失败 / 超时 / 慢响应，次数可限定
// 模拟器从不直接改网页，也不直接改设备状态：一切经后端接口记录，网页再从后端读取。
import { BackendError, createClient } from "./backend.mjs";
import { Environment, RoomClimate, mulberry32 } from "./climate.mjs";
import { INITIAL_OVERRIDES, INITIAL_STATES } from "./config.mjs";

export const FAULT_MODES = ["none", "fail", "timeout", "slow", "offline"];

export class Simulator {
  constructor(config, log) {
    this.config = config;
    this.log = log;
    this.api = createClient(config.backend, config.user, config.password);
    this.viewer = config.viewerUser ? createClient(config.backend, config.viewerUser, config.viewerPassword) : null;
    this.env = new Environment(config);
    /** deviceId → { id, name, type, roomId, online, state, fault:{mode, remaining} } */
    this.devices = new Map();
    /** roomId → RoomClimate */
    this.rooms = new Map();
    this.capabilities = new Map(); // 设备类型 → 能力定义
    this.inFlight = new Set();
    this.sampleSeq = 0;
    this.stats = { claimed: 0, success: 0, failed: 0, ignored: 0, samples: 0, sampleErrors: 0, envUpdates: 0, lastError: null };
    this.timers = [];
    this.connected = false;
  }

  // ---------- 启动与发现 ----------
  async discover() {
    if (this.viewer) {
      try {
        const [devices, types, rooms] = await Promise.all([this.viewer.get("/devices"), this.viewer.get("/device-types"), this.viewer.get("/rooms")]);
        for (const t of types) this.capabilities.set(t.code, JSON.parse(t.capabilitiesJson));
        const roomNames = new Map(rooms.map((r) => [String(r.id), r.name]));
        for (const d of devices) {
          const prev = this.devices.get(String(d.id));
          this.devices.set(String(d.id), {
            id: String(d.id),
            name: d.name,
            type: d.type,
            roomId: String(d.roomId),
            roomName: roomNames.get(String(d.roomId)) ?? String(d.roomId),
            online: d.online === true,
            state: JSON.parse(d.stateJson || "{}"),
            fault: prev?.fault ?? { mode: "none", remaining: null },
          });
        }
        this.log(`发现 ${devices.length} 台设备、${rooms.length} 个房间（查询账号 ${this.viewer.username}）`);
      } catch (e) {
        this.log(`自动发现失败（${e.message}），改用静态映射 SIM_SENSORS / SIM_ACS`, "warn");
      }
    }
    // 静态映射兜底：只知道传感器和空调
    for (const [id, roomId] of this.config.sensors) {
      if (!this.devices.has(id)) this.devices.set(id, { id, name: `传感器${id}`, type: "SENSOR", roomId, roomName: roomId, online: true, state: {}, fault: { mode: "none", remaining: null } });
    }
    for (const [id, roomId] of this.config.acs) {
      if (!this.devices.has(id)) this.devices.set(id, { id, name: `空调${id}`, type: "AC", roomId, roomName: roomId, online: true, state: { ...INITIAL_STATES.AC }, fault: { mode: "none", remaining: null } });
    }
    // 每个有传感器的房间一个独立气候模型；第二个房间初始偏暖 1.5℃，便于区分两处读数
    let i = 0;
    for (const d of this.devices.values()) {
      if (d.type === "SENSOR" && !this.rooms.has(d.roomId)) {
        this.rooms.set(d.roomId, new RoomClimate(d.roomId, d.roomName, this.env, i === 0 ? -1 : 0.5));
        i++;
      }
    }
    for (const [id, mode] of this.config.faults) await this.setFault(id, mode, null);
  }

  async start() {
    await this.discover();
    const loop = (fn, ms) => {
      let running = false;
      const t = setInterval(async () => {
        if (running) return;
        running = true;
        try {
          await fn();
        } finally {
          running = false;
        }
      }, ms);
      this.timers.push(t);
    };
    loop(() => this.pollCommands(), this.config.pollMs);
    loop(() => this.sampleAll(), this.config.sampleMs);
    loop(() => this.pushEnvironment(), this.config.envMs);
    await this.pushEnvironment();
    await this.sampleAll();
  }

  stop() {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }

  device(id) {
    let d = this.devices.get(String(id));
    if (!d) {
      d = { id: String(id), name: `设备${id}`, type: "UNKNOWN", roomId: "?", roomName: "?", online: true, state: {}, fault: { mode: "none", remaining: null } };
      this.devices.set(String(id), d);
    }
    return d;
  }

  // ---------- 命令 ----------
  async pollCommands() {
    let pending;
    try {
      pending = await this.api.get("/commands/pending");
      if (!this.connected) this.log(`已连接后端 ${this.config.backend}`);
      this.connected = true;
    } catch (e) {
      if (this.connected || this.stats.lastError !== e.message) this.log(`轮询命令失败：${e.message}`, "error");
      this.connected = false;
      this.stats.lastError = e.message;
      return;
    }
    for (const cmd of pending) {
      if (this.inFlight.has(cmd.requestId)) continue;
      this.inFlight.add(cmd.requestId);
      this.execute(cmd).finally(() => this.inFlight.delete(cmd.requestId));
    }
  }

  async execute(cmd) {
    const rid = cmd.requestId;
    let claimed;
    try {
      claimed = await this.api.post(`/commands/${encodeURIComponent(rid)}/claim`);
    } catch (e) {
      // 409：已被领取或已结束（例如同时运行了两个模拟器），跳过
      if (!(e instanceof BackendError && e.status === 409)) this.log(`[${rid}] 领取失败：${e.message}`, "error");
      return;
    }
    this.stats.claimed++;
    const attempt = claimed.attempt;
    if (!this.devices.has(String(cmd.deviceId))) await this.discover();
    const d = this.device(cmd.deviceId);
    const value = this.parseValue(d.type, cmd.capability, cmd.requestedValue);
    const tag = `[${rid}] ${d.name}(#${d.id}) ${cmd.capability}=${JSON.stringify(value)} 第${attempt}次`;
    const fault = this.consumeFault(d);

    if (fault === "offline" || fault === "timeout" || !d.online) {
      this.stats.ignored++;
      this.log(`${tag} → 不回报（${fault === "timeout" ? "注入超时" : "设备离线"}），等待后端超时重试`, "warn");
      return;
    }
    await sleep(fault === "slow" ? this.config.slowMs : this.config.execMs);
    if (fault === "fail") {
      await this.report(rid, { status: "FAILED", errorMessage: "模拟故障：执行机构无响应", attempt }, `${tag} → FAILED（注入失败）`);
      this.stats.failed++;
      return;
    }
    const actual = this.apply(d, cmd.capability, value);
    const ok = await this.report(rid, { status: "SUCCESS", actualValue: actual, attempt }, `${tag} → SUCCESS 实际值 ${JSON.stringify(actual)}`);
    if (ok) this.stats.success++;
  }

  async report(rid, body, line) {
    try {
      await this.api.post(`/commands/${encodeURIComponent(rid)}/report`, body);
      this.log(line, body.status === "SUCCESS" ? "info" : "warn");
      return true;
    } catch (e) {
      // 409 “过期的执行回报”：慢响应期间后端已判超时并重派，旧回报被拒绝属于预期
      this.log(`${line}，但回报被拒绝：${e.message}`, e.status === 409 ? "warn" : "error");
      return false;
    }
  }

  /** 后端 requested_value 是字符串，按能力类型还原 */
  parseValue(type, key, raw) {
    const cap = this.capabilities.get(type)?.[key];
    const s = String(raw);
    if (cap?.type === "boolean" || s === "true" || s === "false") return s === "true";
    if (cap?.type === "number" || (cap?.type !== "enum" && /^-?\d+(\.\d+)?$/.test(s))) return Number(s);
    return s;
  }

  /** 执行命令并返回实际值；空调目标温度按 0.5℃ 步进、限制在能力范围内（体现“实际值以回报为准”） */
  apply(d, key, value) {
    let actual = value;
    const cap = this.capabilities.get(d.type)?.[key];
    if (typeof value === "number" && cap?.type === "number") {
      if (key === "targetTemperature") actual = Math.round(value * 2) / 2;
      if (typeof cap.min === "number") actual = Math.max(cap.min, actual);
      if (typeof cap.max === "number") actual = Math.min(cap.max, actual);
    }
    d.state = { ...d.state, [key]: actual };
    return actual;
  }

  consumeFault(d) {
    const f = d.fault;
    if (!f || f.mode === "none") return "none";
    const mode = f.mode;
    if (f.remaining != null && mode !== "offline") {
      f.remaining -= 1;
      if (f.remaining <= 0) d.fault = { mode: "none", remaining: null };
    }
    return mode;
  }

  // ---------- 故障注入 ----------
  async setFault(id, mode, count) {
    if (!FAULT_MODES.includes(mode)) throw new Error(`未知故障类型 ${mode}，可选 ${FAULT_MODES.join("/")}`);
    const d = this.device(id);
    const wasOffline = d.fault.mode === "offline";
    d.fault = { mode, remaining: count ? Number(count) : null };
    if (mode === "offline") await this.setOnline(id, false);
    else if (wasOffline) await this.setOnline(id, true);
    this.log(`设备 ${d.name}(#${id}) 故障设置为 ${mode}${count ? `（${count} 次）` : ""}`, "warn");
  }

  async setOnline(id, online) {
    const d = this.device(id);
    try {
      await this.api.put(`/devices/${encodeURIComponent(id)}/online`, { online });
      d.online = online;
      if (online && d.fault.mode === "offline") d.fault = { mode: "none", remaining: null };
      this.log(`设备 ${d.name}(#${id}) → ${online ? "在线" : "离线"}`, online ? "info" : "warn");
    } catch (e) {
      this.log(`设置 ${d.name}(#${id}) 在线状态失败：${e.message}`, "error");
      throw e;
    }
  }

  // ---------- 采样 ----------
  async sampleAll() {
    for (const d of this.devices.values()) {
      if (d.type !== "SENSOR") continue;
      const room = this.rooms.get(d.roomId);
      if (!room) continue;
      const ac = [...this.devices.values()].find((x) => x.type === "AC" && x.roomId === d.roomId && x.online);
      const reading = room.step(ac?.state ?? null);
      if (!d.online || d.fault.mode === "offline") continue;
      const sampleId = `S-${d.id}-${String(++this.sampleSeq).padStart(6, "0")}`;
      try {
        await this.api.post(`/sensors/${encodeURIComponent(d.id)}/samples`, { ...reading, sampleId });
        this.stats.samples++;
        d.state = reading;
        if (!this.config.quiet) this.log(`[${sampleId}] ${room.name} ${reading.temperature}℃ ${reading.humidity}%`, "debug");
      } catch (e) {
        this.stats.sampleErrors++;
        this.log(`[${sampleId}] ${room.name} 采样上报失败：${e.message}`, "error");
      }
    }
  }

  async pushEnvironment() {
    const snap = this.env.snapshot();
    try {
      await this.api.put("/environment", snap);
      this.stats.envUpdates++;
      if (!this.config.quiet) this.log(`室外环境 ${snap.season} ${snap.outdoorTemperature}℃ 光照 ${snap.lightLevel}（模拟时间 ${this.env.now().toLocaleTimeString("zh-CN", { hour12: false })}）`, "debug");
    } catch (e) {
      this.log(`室外环境上报失败：${e.message}`, "error");
    }
  }

  // ---------- 重置 ----------
  /**
   * 恢复可重复的初始状态：清除故障、全部设备上线、气候模型与环境时钟复位、随机种子复位。
   * restoreStates=true 时再用查询账号把灯/空调/窗帘恢复到种子数据的初始值（走正常命令链路，由本模拟器执行）。
   */
  async reset(restoreStates) {
    this.log("—— 重置模拟器 ——", "warn");
    this.env.reset();
    this.sampleSeq = 0;
    for (const d of this.devices.values()) {
      d.fault = { mode: "none", remaining: null };
      if (!d.online) {
        try {
          await this.setOnline(d.id, true);
        } catch {
          /* 已记录 */
        }
      }
    }
    await this.discover();
    for (const r of this.rooms.values()) r.reset();
    this.env.rand = mulberry32(this.config.seed);
    await this.pushEnvironment();
    let sent = 0;
    if (restoreStates) {
      if (!this.viewer) throw new Error("没有配置查询账号 SIM_VIEWER_USER，无法恢复设备状态");
      for (const d of this.devices.values()) {
        const initial = { ...(INITIAL_STATES[d.type] ?? {}), ...(INITIAL_OVERRIDES[d.name] ?? {}) };
        for (const [key, value] of Object.entries(initial)) {
          if (d.state[key] === value) continue;
          try {
            await this.viewer.post(`/devices/${encodeURIComponent(d.id)}/commands`, { capability: key, value });
            sent++;
          } catch (e) {
            this.log(`恢复 ${d.name}.${key} 失败：${e.message}`, "error");
          }
        }
      }
      this.log(`已下发 ${sent} 条恢复命令，将由模拟器依次执行`);
    }
    return { restoredCommands: sent };
  }

  status() {
    return {
      backend: this.config.backend,
      connected: this.connected,
      simTime: this.env.now().toISOString(),
      environment: this.env.snapshot(),
      timeScale: this.env.timeScale,
      stats: this.stats,
      devices: [...this.devices.values()].map((d) => ({ id: d.id, name: d.name, type: d.type, room: d.roomName, online: d.online, fault: d.fault, state: d.state })),
      rooms: [...this.rooms.values()].map((r) => ({ roomId: r.roomId, name: r.name, temperature: Math.round(r.temperature * 10) / 10, humidity: Math.round(r.humidity) })),
    };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
