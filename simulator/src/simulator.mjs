// 设备模拟器核心：
//   命令：轮询 GET /commands/pending → POST /commands/{requestId}/claim → 执行 → POST /commands/{requestId}/report
//   采样：主卧、客厅两台温湿度传感器各自按本房间模型独立上报 POST /sensors/{id}/samples
//   环境：室外温度/季节/光照 PUT /environment（不计入 13 台设备）
//   故障：可按设备注入 离线 / 失败 / 超时 / 慢响应，次数可限定
//   第 14 周：人体存在 POST /sensors/{id}/presence、燃气报警 POST /sensors/{id}/gas、
//            可重复预设（presets.mjs）、推进/跳转模拟时间（所有上报都带 simTime）
// 模拟器从不直接改网页，也不直接改设备状态：一切经后端接口记录，网页再从后端读取。
import { ActivityModel, GasModel, roomKind } from "./activity.mjs";
import { BackendError, createClient } from "./backend.mjs";
import { Environment, RoomClimate, mulberry32 } from "./climate.mjs";
import { INITIAL_OVERRIDES, INITIAL_STATES } from "./config.mjs";
import { PRESETS, findPreset } from "./presets.mjs";

export const FAULT_MODES = ["none", "fail", "timeout", "slow", "offline"];

export class Simulator {
  constructor(config, log) {
    this.config = config;
    this.log = log;
    this.api = createClient(config.backend, config.user, config.password, "/simulator-session");
    this.restoreClient = config.restoreUser && config.restoreUser !== config.user
      ? createClient(config.backend, config.restoreUser, config.restorePassword, "/session") : null;
    this.viewer = config.viewerUser ? createClient(config.backend, config.viewerUser, config.viewerPassword, config.viewerUser === config.user ? "/simulator-session" : "/session") : null;
    this.env = new Environment(config);
    /** deviceId → { id, name, type, roomId, online, state, fault:{mode, remaining} } */
    this.devices = new Map();
    this.lightOverrides = new Map();
    this.roomNames = new Map();
    /** roomId → RoomClimate */
    this.rooms = new Map();
    this.capabilities = new Map(); // 设备类型 → 能力定义
    this.inFlight = new Set();
    this.sampleSeq = 0;
    this.activity = new ActivityModel(this.env, config.seed);
    this.gas = new GasModel();
    /** 后端尚未提供的接口（404/405）：只记一次日志，接口上线后自动恢复 */
    this.missing = new Map();
    this.lastPreset = null;
    this.stats = { claimed: 0, success: 0, failed: 0, ignored: 0, samples: 0, sampleErrors: 0, envUpdates: 0, presence: 0, gas: 0, eventErrors: 0, lastError: null };
    this.timers = [];
    this.connected = false;
  }

  // ---------- 启动与发现 ----------
  async discover(refresh = false) {
    let found = false;
    if (this.viewer) {
      try {
        const [devices, types, rooms] = await Promise.all([this.viewer.get("/devices"), this.viewer.get("/device-types"), this.viewer.get("/rooms")]);
        for (const t of types) this.capabilities.set(t.code, JSON.parse(t.capabilitiesJson));
        const roomNames = new Map(rooms.map((r) => [String(r.id), r.name]));
        found = true;
        this.roomNames = roomNames;
        const live = new Set(devices.map(d => String(d.id)));
        for (const [id, d] of this.devices) if (!d.virtual && !live.has(id)) this.devices.delete(id);
        for (const id of this.rooms.keys()) if (!roomNames.has(id)) this.rooms.delete(id);
        for (const id of this.lightOverrides.keys()) if (!roomNames.has(id)) this.lightOverrides.delete(id);
        for (const d of devices) {
          const known = this.devices.get(String(d.id));
          if (refresh && known && known.roomId === String(d.roomId) && known.type === d.type) {
            known.primaryAc = d.primaryAc;
            known.name = d.name;
            known.roomName = roomNames.get(known.roomId) ?? known.roomId;
            continue;
          }
          const prev = this.devices.get(String(d.id));
          this.devices.set(String(d.id), {
            id: String(d.id),
            name: d.name,
            primaryAc: d.primaryAc,
            type: d.type,
            roomId: String(d.roomId),
            roomName: roomNames.get(String(d.roomId)) ?? String(d.roomId),
            online: prev?.online ?? true,
            state: JSON.parse(d.stateJson || "{}"),
            fault: prev?.fault ?? { mode: "none", remaining: null },
          });
        }
        if (!refresh) this.log(`发现 ${devices.length} 台设备、${rooms.length} 个房间（查询账号 ${this.viewer.username}）`);
      } catch (e) {
        this.log(`自动发现失败（${e.message}），改用静态映射 SIM_SENSORS / SIM_ACS`, "warn");
      }
    }
    if (refresh && !found) return;
    if (!found) this.loadFallback();
    this.setupRooms();
    if (!refresh) for (const [id, mode] of this.config.faults) await this.setFault(id, mode, null);
  }

  loadFallback() {
    // 静态映射兜底：只知道传感器和空调
    for (const [id, roomId] of this.config.sensors) {
      if (!this.devices.has(id)) this.devices.set(id, { id, name: `传感器${id}`, type: "SENSOR", roomId, roomName: roomId, online: true, state: {}, fault: { mode: "none", remaining: null } });
    }
    for (const [id, roomId] of this.config.acs) {
      if (!this.devices.has(id)) this.devices.set(id, { id, name: `空调${id}`, type: "AC", roomId, roomName: roomId, online: true, state: { ...INITIAL_STATES.AC }, fault: { mode: "none", remaining: null } });
    }
    for (const [id, roomId] of this.config.presence ?? []) {
      if (!this.devices.has(id)) this.devices.set(id, { id, name: `人体存在传感器${id}`, type: "PRESENCE", roomId, roomName: roomId, online: true, state: {}, fault: { mode: "none", remaining: null } });
    }
    for (const [id, roomId] of this.config.gas ?? []) {
      if (!this.devices.has(id)) this.devices.set(id, { id, name: `燃气报警器${id}`, type: "GAS_ALARM", roomId, roomName: roomId, online: true, state: {}, fault: { mode: "none", remaining: null } });
    }
  }

  setupRooms() {
    // 每个有传感器的房间一个独立气候模型；第二个房间初始偏暖 1.5℃，便于区分两处读数
    let i = 0;
    for (const d of this.devices.values()) {
      if (d.type === "SENSOR" && !this.rooms.has(d.roomId)) {
        this.rooms.set(d.roomId, new RoomClimate(d.roomId, d.roomName, this.env, i === 0 ? -1 : 0.5));
        i++;
      }
    }
    this.setupActivity();
  }

  /**
   * 人体存在 / 燃气：后端有 PRESENCE、GAS_ALARM 设备就用真实设备 ID 上报；
   * 还没有（第 13 周基线）时建“本地虚拟设备”，只在控制台显示、不上报，日志提示一次。
   */
  setupActivity() {
    const roomIds = new Set([...this.rooms.keys()]);
    for (const d of this.devices.values()) if (d.type === "PRESENCE") roomIds.add(d.roomId);
    let index = 0;
    for (const roomId of roomIds) {
      const name = this.rooms.get(roomId)?.name ?? [...this.devices.values()].find((d) => d.roomId === roomId)?.roomName ?? roomId;
      let kind = roomKind(name);
      // 静态映射时只知道房间 ID：按种子数据约定，第一个是主卧、第二个是客厅
      if (kind === "other" && /^\d+$/.test(String(name))) kind = index === 0 ? "bedroom" : index === 1 ? "living" : "other";
      if (!this.activity.rooms.has(roomId)) this.activity.addRoom(roomId, name, kind);
      index++;
      const real = [...this.devices.values()].some((d) => d.type === "PRESENCE" && d.roomId === roomId && !d.virtual);
      const vid = `v-presence-${roomId}`;
      if (!real && !this.devices.has(vid)) {
        this.devices.set(vid, { id: vid, name: `${name}人体存在（本地）`, type: "PRESENCE", roomId, roomName: name, online: true, virtual: true, state: {}, fault: { mode: "none", remaining: null } });
      }
      if (real) this.devices.delete(vid);
    }
    const realGas = [...this.devices.values()].some((d) => d.type === "GAS_ALARM" && !d.virtual);
    if (!realGas && !this.devices.has("v-gas")) {
      const living = [...this.activity.rooms.values()].find((r) => r.kind === "living") ?? [...this.activity.rooms.values()][0];
      this.devices.set("v-gas", { id: "v-gas", name: "燃气报警器（本地）", type: "GAS_ALARM", roomId: living?.roomId ?? "?", roomName: living?.name ?? "?", online: true, virtual: true, state: { alarm: false }, fault: { mode: "none", remaining: null } });
    }
    if (realGas) this.devices.delete("v-gas");
    const virtual = [...this.devices.values()].filter((d) => d.virtual);
    if (virtual.length) this.once("virtual", `后端还没有 ${[...new Set(virtual.map((d) => d.type))].join("、")} 设备，人体活动/燃气只在本地模拟、不上报（第 14 周后端加上设备后自动改为上报）`);
  }

  once(key, text, level = "warn") {
    if (this.missing.get(key) === text) return;
    this.missing.set(key, text);
    this.log(text, level);
  }

  async heartbeat() {
    const ids = [...this.devices.values()]
      .filter(d => !d.virtual && d.online && d.fault.mode !== "offline" && /^\d+$/.test(d.id))
      .map(d => Number(d.id));
    try { await this.api.post("/heartbeat", ids); }
    catch (error) { this.log("设备心跳上报失败：" + error.message, "warn"); }
  }

  async start() {
    await this.discover();
    for (const d of this.devices.values()) if (d.fault.mode !== "offline") d.online = true;
    await this.heartbeat();
    const loop = (fn, ms) => {
      let running = false;
      const t = setInterval(async () => {
        if (running) return;
        running = true;
        try {
          await fn();
        } catch (error) {
          this.log("模拟任务失败，下个周期重试：" + error.message, "warn");
        } finally {
          running = false;
        }
      }, ms);
      this.timers.push(t);
    };
    loop(() => this.pollCommands(), this.config.pollMs);
    loop(() => this.heartbeat(), 3000);
    if (this.viewer) loop(() => this.discover(true), 5000);
    loop(() => this.sampleAll(), this.config.sampleMs);
    loop(() => this.pushEnvironment(), this.config.envMs);
    loop(() => this.reportActivity(), this.config.activityMs ?? 2000);
    loop(() => this.reportGas(), this.config.sampleMs);
    await this.pushEnvironment();
    await this.sampleAll();
    await this.reportActivity();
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
    if (!this.devices.has(String(cmd.deviceId))) await this.discover(true);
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
    if (d.virtual) {
      d.online = online;
      if (online && d.fault.mode === "offline") d.fault = { mode: "none", remaining: null };
      this.log(`本地设备 ${d.name} → ${online ? "在线" : "离线"}`, online ? "info" : "warn");
      return;
    }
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
    const readings = new Map();
    for (const d of this.devices.values()) {
      if (d.type !== "SENSOR") continue;
      const room = this.rooms.get(d.roomId);
      if (!room) continue;
      if (!readings.has(d.roomId)) readings.set(d.roomId,room.step(this.roomAc(d.roomId)));
      const reading = readings.get(d.roomId);
      if (!d.online || d.fault.mode === "offline") continue;
      const sampleId = `S-${d.id}-${String(++this.sampleSeq).padStart(6, "0")}`;
      try {
        await this.api.post(`/sensors/${encodeURIComponent(d.id)}/samples`, { ...reading, sampleId, simTime: this.env.now().toISOString() });
        this.stats.samples++;
        d.state = reading;
        if (!this.config.quiet) this.log(`[${sampleId}] ${room.name} ${reading.temperature}℃ ${reading.humidity}%`, "debug");
      } catch (e) {
        this.stats.sampleErrors++;
        this.log(`[${sampleId}] ${room.name} 采样上报失败：${e.message}`, "error");
      }
    }
  }

  /** 后端还没实现的接口（404/405）不算错误，只提示一次；其它错误照常记录 */
  eventError(kind, d, e) {
    if (e instanceof BackendError && (e.status === 404 || e.status === 405)) {
      this.once(`missing-${kind}`, `后端还没有 ${kind} 上报接口（${e.message}），先只在本地模拟；后端第 14 周接口合并后自动生效`);
      return;
    }
    this.stats.eventErrors++;
    this.once(`err-${kind}-${d.id}`, `${d.name}(#${d.id}) ${kind} 上报失败：${e.message}`, "error");
  }

  /** 人体存在：每个房间按模型上报 presence / activityLevel（默认每 2 s，即 ×30 时每模拟分钟一次） */
  async reportActivity() {
    const simTime = this.env.now().toISOString();
    for (const d of this.devices.values()) {
      if (d.type !== "PRESENCE") continue;
      const st = this.activity.state(d.roomId);
      if (!st) continue;
      const changed = d.state.presence !== st.presence || d.state.activityLevel !== st.activityLevel;
      d.state = { presence: st.presence, activityLevel: st.activityLevel };
      if (changed) this.log(`${d.roomName} 人体存在 → ${st.presence ? `有人，活动 ${st.activityLevel} 级` : "无人"}（${st.source}）`);
      if (d.virtual || !d.online || d.fault.mode === "offline") continue;
      const sampleId = `P-${d.id}-${String(++this.sampleSeq).padStart(6, "0")}`;
      try {
        await this.api.post(`/sensors/${encodeURIComponent(d.id)}/presence`, { presence: st.presence, activityLevel: st.activityLevel, sampleId, simTime });
        this.stats.presence++;
        this.missing.delete("missing-presence");
      } catch (e) {
        this.eventError("presence", d, e);
      }
    }
  }

  /** 燃气报警：报警期间每个采样周期都上报（后端负责去重，持续异常不重复提醒） */
  async reportGas() {
    const simTime = this.env.now().toISOString();
    for (const d of this.devices.values()) {
      if (d.type !== "GAS_ALARM") continue;
      const changed = d.state.alarm !== this.gas.alarm;
      d.state = { ...d.state, alarm: this.gas.alarm };
      if (changed) this.log(`${d.name} → ${this.gas.alarm ? "报警！" : "正常"}`, this.gas.alarm ? "warn" : "info");
      if (d.virtual || !d.online || d.fault.mode === "offline") continue;
      const sampleId = `G-${d.id}-${String(++this.sampleSeq).padStart(6, "0")}`;
      try {
        await this.api.post(`/sensors/${encodeURIComponent(d.id)}/gas`, { alarm: this.gas.alarm, sampleId, simTime });
        this.stats.gas++;
        this.missing.delete("missing-gas");
      } catch (e) {
        this.eventError("gas", d, e);
      }
    }
  }

  clockText() {
    return this.env.now().toLocaleString("zh-CN", { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  /**
   * 推进模拟时间：按 1 模拟分钟一步推进时钟和每个房间的温湿度（空调按当前实际状态参与），
   * 然后立刻上报环境、采样、人体存在和燃气，让后端按新的 simTime 计算计时规则。
   */
  async advance(minutes) {
    const total = Math.round(Number(minutes));
    if (!Number.isFinite(total) || total <= 0 || total > 24 * 60) throw new Error("推进时间须为 1～1440 分钟");
    const quietLog = this.log;
    for (let m = 1; m <= total; m++) {
      this.env.shift(1);
      for (const room of this.rooms.values()) room.integrate(this.roomAc(room.roomId), 60);
      // 每 5 模拟分钟补报一次人体存在，后端才能看到“推进期间”的日常活动（否则跳过的时段会被当成无活动）
      if (m % 5 === 0 && m < total) {
        this.log = (text, level) => (level === "error" ? quietLog(text, level) : undefined);
        try {
          await this.reportActivity();
        } finally {
          this.log = quietLog;
        }
      }
    }
    const now = Date.now();
    for (const room of this.rooms.values()) room.lastStep = now;
    this.log(`—— 模拟时间推进 ${total} 分钟 → ${this.clockText()} ——`, "warn");
    await this.syncAll();
    return { simTime: this.env.now().toISOString(), minutes: total };
  }

  /** 跳到下一个 HH:MM：温湿度按经过的时间同步推进（最多 24 小时） */
  async jumpTo(hhmm) {
    const minutes = Math.round(this.env.minutesUntil(hhmm));
    if (minutes > 0) return this.advance(minutes);
    return { simTime: this.env.now().toISOString(), minutes: 0 };
  }

  setTimeScale(scale) {
    const s = Number(scale);
    if (!Number.isFinite(s) || s < 1 || s > 600) throw new Error("时间倍速须在 1～600 之间");
    for (const room of this.rooms.values()) room.step(this.roomAc(room.roomId)); // 先按旧倍速结算
    const simNow = this.env.now().getTime();
    this.env.timeScale = s;
    this.env.startReal = Date.now();
    this.env.startSim = simNow;
    this.log(`时间倍速 → ×${s}`, "warn");
  }

  roomAc(roomId) {
    const ac = [...this.devices.values()].find((x) => x.type === "AC" && x.roomId === roomId && x.online && x.primaryAc !== false);
    return ac?.state ?? null;
  }

  async syncAll() {
    await this.pushEnvironment();
    await this.sampleAll();
    await this.reportActivity();
    await this.reportGas();
  }

  async applyPreset(id) {
    const preset = findPreset(id);
    const detail = await preset.apply(this);
    this.lastPreset = { id, label: preset.label, detail, at: this.env.now().toISOString() };
    this.log(`预设「${preset.label}」：${detail}`, "warn");
    await this.syncAll();
    return this.lastPreset;
  }

  /** 控制台“改室温”：直接设定某房间的模拟读数并立刻上报 */
  async setRoomReading(roomId, reading) {
    const room = this.rooms.get(String(roomId));
    if (!room) throw new Error(`没有房间 ${roomId} 的温湿度模型`);
    room.set(reading);
    this.log(`${room.name} 模拟读数改为 ${room.temperature.toFixed(1)}℃ / ${Math.round(room.humidity)}%`, "warn");
    await this.sampleAll();
  }

  environmentSnapshot() {
    const snap = this.env.snapshot();
    const roomLightLevels = {};
    for (const [id, name] of this.roomNames) {
      const factor = name.includes("客厅") ? 1 : name.includes("走廊") ? 0.45 : 0.75;
      roomLightLevels[id] = this.lightOverrides.get(id) ?? Math.round(snap.lightLevel * factor);
    }
    return { ...snap, roomLightLevels };
  }

  async pushEnvironment() {
    const snap = this.environmentSnapshot();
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
    this.lightOverrides.clear();
    this.sampleSeq = 0;
    this.activity.reset();
    this.gas.set(false);
    this.lastPreset = null;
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
    await this.syncAll();
    let sent = 0;
    if (restoreStates) {
      if (!this.restoreClient) throw new Error("恢复初始状态需要配置有控制权限的家庭账号");
      for (const d of this.devices.values()) {
        if (d.virtual) continue;
        const initial = { ...(INITIAL_STATES[d.type] ?? {}), ...(INITIAL_OVERRIDES[d.name] ?? {}) };
        for (const [key, value] of Object.entries(initial)) {
          if (d.state[key] === value) continue;
          try {
            await this.restoreClient.post(`/devices/${encodeURIComponent(d.id)}/commands`, { capability: key, value });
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
      environment: this.environmentSnapshot(),
      lightRooms: Object.fromEntries(this.roomNames),
      seasonSetting: this.env.fixedSeason ?? "AUTO",
      timeScale: this.env.timeScale,
      stats: this.stats,
      devices: [...this.devices.values()].map((d) => ({ id: d.id, name: d.name, type: d.type, room: d.roomName, online: d.online, virtual: d.virtual === true, fault: d.fault, state: d.state })),
      rooms: [...this.rooms.values()].map((r) => ({
        roomId: r.roomId,
        name: r.name,
        temperature: Math.round(r.temperature * 10) / 10,
        humidity: Math.round(r.humidity),
        pinned: r.equilibriumOverride,
        humidityOffset: r.humidityOffset,
        ac: this.roomAc(r.roomId),
      })),
      activity: this.activity.snapshot(),
      gas: { alarm: this.gas.alarm, since: this.gas.since },
      manualLight: this.env.manualLight,
      presets: PRESETS.map((p) => ({ id: p.id, label: p.label, description: p.description })),
      lastPreset: this.lastPreset,
      notices: [...this.missing.values()],
    };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
