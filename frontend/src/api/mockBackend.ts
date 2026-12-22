// 内存版“后端”：按 feature/backend-core 分支 CareController / CareService / SecurityConfig 的规则逐条复刻，
// 用在两处：
//   1. 浏览器 mock 模式（VITE_USE_MOCK=true）：后端没起也能演示，数据存 localStorage；
//   2. 联调前的契约自测（tools/contract-stub）：在 Node 里包一层 HTTP，让设备模拟器先跑通。
// 它不是真后端，验收和测试报告必须以 Spring Boot 后端为准。
// 若后端接口改动，请同步修改这里，否则 mock 演示会与真实行为不一致。
// 第 14 周（场景 / 温控策略 / 照明 / 提醒）的部分在 mockCare.ts，接口约定见 任务与文档/06-第14周接口约定.md。
import { CareHttpError, DEFAULT_SETTINGS, MockCare, seedCare, seedScenes } from "./mockCare";

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Row = Record<string, any>;

export interface MockResponse {
  status: number;
  body: unknown;
}

export interface MockOptions {
  /** 浏览器 mock 下由“页面内模拟设备”自动执行命令；契约自测时关闭，交给真正的设备模拟器 */
  autoExecute: boolean;
  /** 读写持久化（浏览器用 localStorage），不传则只在内存 */
  load?: () => string | null;
  save?: (text: string) => void;
  commandTimeoutMs?: number;
  maxAttempts?: number;
  /** 是否带演示布局（默认 true）。契约自测时设为 false，与真实后端首次启动一致：只有房间和设备 */
  demoLayout?: boolean;
  /** 场景相邻两条动作的最小间隔（毫秒），让页面能看到逐条进度；契约自测设 0 */
  sceneStepGapMs?: number;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
const bad = (m: string) => new HttpError(400, m);

const USERS: Record<string, { password: string; role: "ELDER" | "CHILD" | "SIMULATOR"; displayName: string }> = {
  elder: { password: "elder-demo", role: "ELDER", displayName: "老人" },
  child: { password: "child-demo", role: "CHILD", displayName: "子女" },
  simulator: { password: "simulator-demo", role: "SIMULATOR", displayName: "设备模拟器" },
};

function typeDefaults(type: string): Record<string, unknown> {
  if (type === "AC") return {fanSpeed:"AUTO"};
  if (type === "LIGHT") return {colorTemperature:4000};
  return {};
}
const DEVICE_TYPES: Record<string, Row> = {
  AC: {
    power: { type: "boolean", writable: true },
    fanSpeed: { type: "enum", values: ["AUTO","LOW","MEDIUM","HIGH"], writable: true },
    targetTemperature: { type: "number", min: 16, max: 30, unit: "℃", writable: true },
    // 第 14 周提议：增加 DRY（除湿），见 06 接口约定
    mode: { type: "enum", values: ["COOL", "HEAT", "AUTO", "DRY", "FAN"], writable: true },
  },
  LIGHT: { colorTemperature: {type:"number", min:2700, max:6500, unit:"K", writable:true}, power: { type: "boolean", writable: true }, brightness: { type: "number", min: 0, max: 100, unit: "%", writable: true } },
  CURTAIN: { position: { type: "number", min: 0, max: 100, unit: "%", writable: true } },
  SENSOR: { temperature: { type: "number", unit: "℃", writable: false }, humidity: { type: "number", unit: "%", writable: false } },
  // 第 14 周提议的两类新设备（需求规格 表 2-4）
  PRESENCE: { presence: { type: "boolean", writable: false }, activityLevel: { type: "number", min: 0, max: 3, unit: "级", writable: false } },
  GAS_ALARM: { alarm: { type: "boolean", writable: false }, selfTest: { type: "boolean", writable: true } },
};

const FURNITURE_TYPES: Row[] = [
  ["BED", "床", "家具", 180, 200, null],
  ["SOFA", "沙发", "家具", 200, 90, null],
  ["TABLE", "桌子", "家具", 120, 80, null],
  ["WARDROBE", "衣柜", "家具", 160, 60, null],
  ["AC", "空调", "设备", 90, 30, "AC"],
  ["LIGHT", "灯", "设备", 30, 30, "LIGHT"],
  ["CURTAIN", "窗帘", "设备", 140, 20, "CURTAIN"],
  ["SENSOR", "温湿度传感器", "设备", 20, 20, "SENSOR"],
  ["PRESENCE", "人体存在传感器", "设备", 20, 20, "PRESENCE"],
  ["GAS_ALARM", "燃气报警器", "设备", 20, 20, "GAS_ALARM"],
].map(([code, name, category, defaultWidth, defaultHeight, deviceType]) => ({ code, name, category, defaultWidth, defaultHeight, deviceType }));

interface Db {
  seq: number;
  rooms: Row[];
  furnitureTypes: Row[];
  deviceTypes: Record<string, Row>;
  furniture: Row[];
  devices: Row[];
  commands: Row[];
  history: Row[];
  samples: Row[];
  environment: Row;
  comfort: Row[];
  activities: Row[];
  // 第 14 周
  scenes: Row[];
  executions: Row[];
  alerts: Row[];
  careSettings: Row;
  care: Row;
}

const now = () => new Date().toISOString();

function seed(demoLayout = true): Db {
  const db: Db = {
    seq: 100,
    rooms: [
      { id: 1, name: "主卧", width: 800, height: 600, layoutJson: "{}" },
      { id: 2, name: "客厅", width: 1000, height: 700, layoutJson: "{}" },
    ],
    furnitureTypes: structuredClone(FURNITURE_TYPES),
    deviceTypes: structuredClone(DEVICE_TYPES),
    furniture: [],
    devices: [],
    commands: [],
    history: [],
    samples: [],
    environment: { id: 1, outdoorTemperature: 20, season: "SPRING", lightLevel: 50, updatedAt: now() },
    comfort: [1, 2].map((roomId) => ({ roomId, minTemperature: 22, maxTemperature: 26, manualOverride: false, manualOverrideUntil: null })),
    activities: [],
    scenes: seedScenes(),
    executions: [],
    alerts: [],
    careSettings: { ...DEFAULT_SETTINGS },
    care: seedCare(),
  };
  // 与 SeedData.java 相同的 13 台设备和插入顺序（ID 1～13）
  const add = (roomId: number, type: string, name: string, state: Row) =>
    db.devices.push({ id: db.devices.length + 1, roomId, type, name, online: true, stateJson: JSON.stringify({...typeDefaults(type), ...state}), updatedAt: now() });
  const ac = { power: false, targetTemperature: 26, mode: "AUTO" };
  add(1, "AC", "主卧空调", ac);
  add(2, "AC", "客厅空调", ac);
  add(1, "SENSOR", "主卧温湿度传感器", {});
  add(2, "SENSOR", "客厅温湿度传感器", {});
  add(1, "LIGHT", "主卧顶灯", { power: false, brightness: 50 });
  add(2, "LIGHT", "客厅顶灯", { power: false, brightness: 50 });
  add(1, "LIGHT", "床头灯", { power: false, brightness: 30 });
  add(2, "LIGHT", "走廊灯", { power: false, brightness: 50 });
  add(2, "LIGHT", "餐厅灯", { power: false, brightness: 50 });
  add(1, "CURTAIN", "主卧窗帘", { position: 0 });
  add(2, "CURTAIN", "客厅窗帘", { position: 0 });
  add(2, "CURTAIN", "阳台窗帘", { position: 0 });
  add(2, "LIGHT", "厨房灯", { power: false, brightness: 50 });
  // 第 14 周提议新增（ID 14～16）：两台人体存在传感器、一台燃气报警器（基线没有厨房房间，放在客厅）
  add(1, "PRESENCE", "主卧人体存在传感器", {});
  add(2, "PRESENCE", "客厅人体存在传感器", {});
  add(2, "GAS_ALARM", "厨房燃气报警器", { alarm: false, selfTest: false });
  if (!demoLayout) return db;

  // 与 simulator/scripts/seed-demo.mjs 相同的演示布局，mock 模式一打开就能看到完整户型
  const perimeter = (w: number, h: number) => [
    { id: "p0", x1: 0, y1: 0, x2: w, y2: 0, thickness: 12 },
    { id: "p1", x1: w, y1: 0, x2: w, y2: h, thickness: 12 },
    { id: "p2", x1: w, y1: h, x2: 0, y2: h, thickness: 12 },
    { id: "p3", x1: 0, y1: h, x2: 0, y2: 0, thickness: 12 },
  ];
  const origins: Record<number, { x: number; y: number }> = { 1: { x: 0, y: 0 }, 2: { x: 800, y: 0 } };
  for (const r of db.rooms) {
    r.layoutJson = JSON.stringify({ schema: "ehc-room-layout/1", roomId: r.id, unit: "cm", canvas: { width: r.width, height: r.height }, origin: origins[r.id], layoutVersion: 1, savedAt: now(), walls: perimeter(r.width, r.height), doors: [], windows: [] });
  }
  const demo: [number, string, string, number, number, number?, number?][] = [
    [1, "BED", "双人床", 310, 370, 180, 200],
    [1, "WARDROBE", "衣柜", 30, 30, 160, 60],
    [1, "AC", "主卧空调", 355, 20],
    [1, "LIGHT", "主卧顶灯", 385, 260],
    [1, "LIGHT", "床头灯", 520, 380],
    [1, "CURTAIN", "主卧窗帘", 630, 20],
    [1, "SENSOR", "主卧温湿度传感器", 760, 290],
    [1, "PRESENCE", "主卧人体存在传感器", 760, 120],
    [2, "SOFA", "三人沙发", 400, 560, 200, 90],
    [2, "TABLE", "餐桌", 100, 330, 120, 80],
    [2, "AC", "客厅空调", 455, 20],
    [2, "LIGHT", "客厅顶灯", 485, 330],
    [2, "LIGHT", "餐厅灯", 145, 250],
    [2, "LIGHT", "走廊灯", 30, 630],
    [2, "LIGHT", "厨房灯", 900, 620],
    [2, "CURTAIN", "客厅窗帘", 430, 670],
    [2, "CURTAIN", "阳台窗帘", 830, 20],
    [2, "SENSOR", "客厅温湿度传感器", 960, 290],
    [2, "PRESENCE", "客厅人体存在传感器", 960, 120],
    [2, "GAS_ALARM", "厨房燃气报警器", 960, 560],
  ];
  for (const [roomId, type, name, x, y, w, h] of demo) {
    const ft = db.furnitureTypes.find((t) => t.code === type)!;
    const device = db.devices.find((d) => d.name === name);
    db.furniture.push({ id: ++db.seq, roomId, type, name, x, y, width: w ?? ft.defaultWidth, height: h ?? ft.defaultHeight, rotation: 0, deviceId: device?.id ?? null });
  }
  return db;
}

function int(v: unknown, field: string): number {
  // 对应 CareService.number()：Long.parseLong(String.valueOf(v))，小数会失败
  const s = String(v);
  if (!/^-?\d+$/.test(s)) throw bad(`${field}必须是整数`);
  return Number(s);
}
function name(v: unknown, field: string): string {
  const s = v == null ? "" : String(v).trim();
  if (!s || s.length > 100) throw bad(`${field}长度必须为1到100`);
  return s;
}
function decimal(v: unknown, field: string): number {
  const n = Number(String(v));
  if (v == null || String(v).trim() === "" || !Number.isFinite(n)) throw bad(`${field}必须是数字`);
  return n;
}
function whole(v: unknown, field: string): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v !== Math.round(v)) throw bad(`${field} 必须是整数`);
  return v;
}

export class MockBackend {
  private db: Db;
  private care: MockCare;
  private actorName = "";
  private actorRole = "";
  constructor(private opts: MockOptions) {
    const text = opts.load?.();
    this.db = text ? (JSON.parse(text) as Db) : seed(opts.demoLayout !== false);
    // 第 13 周存下的 mock 数据没有第 14 周的表：整体重建
    if (text && !Array.isArray(this.db.scenes)) this.db = seed(opts.demoLayout !== false);
    this.care = this.createCare();
    if (text) {
      this.db.deviceTypes.AC.fanSpeed ??= DEVICE_TYPES.AC.fanSpeed;
      this.db.deviceTypes.LIGHT.colorTemperature ??= DEVICE_TYPES.LIGHT.colorTemperature;
      for (const d of this.db.devices) d.stateJson = JSON.stringify({...typeDefaults(d.type), ...JSON.parse(d.stateJson)});
      this.persist();
    }
  }

  reset() {
    this.db = seed(this.opts.demoLayout !== false);
    this.persist();
  }

  private createCare() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return new MockCare(
      {
        get db() {
          return self.db as unknown as Row;
        },
        device: (id) => self.device(id),
        room: (id) => self.room(id),
        submit: (id, body, source) => self.submit(id, body, source),
        command: (id) => self.command(id),
        validateCommand: (d, k, v) => self.validateCommand(d, k, v),
        capabilities: (type) => self.db.deviceTypes[type],
      },
      { stepGapMs: this.opts.sceneStepGapMs ?? 350 },
    );
  }

  /** 契约自测 / 调试用：当前模拟时钟 */
  simNow() {
    return this.care.simNow();
  }

  private persist() {
    this.opts.save?.(JSON.stringify(this.db));
  }

  /** 校验 Basic 账号，返回角色；失败返回 null */
  authenticate(username: string, password: string) {
    const u = USERS[username];
    return u && u.password === password ? { username, role: u.role, displayName: u.displayName } : null;
  }

  handle(method: string, rawPath: string, body: unknown, username: string | null): MockResponse {
    try {
      this.tick();
      const url = new URL(rawPath, "http://x");
      const path = url.pathname.replace(/^\/api/, "");
      const user = username ? USERS[username] : undefined;
      this.actorName = username ?? "";
      this.actorRole = user?.role ?? "";
      if (path !== "/health") {
        if (!user) throw new HttpError(401, "未登录");
        this.authorize(method, path, user.role);
      }
      const res = this.route(method, path, url.searchParams, body);
      if (["POST", "PUT", "DELETE"].includes(method)) {
        this.db.activities.unshift({ id: this.db.activities.length + 1, actor: username ?? "anonymous", method, path: "/api" + path, resultStatus: 200, createdAt: now() });
        this.db.activities.length = Math.min(this.db.activities.length, 200);
      }
      this.persist();
      return { status: 200, body: res };
    } catch (e) {
      const status = e instanceof HttpError || e instanceof CareHttpError ? e.status : 500;
      const message = e instanceof Error ? e.message : "服务器错误";
      return { status, body: { error: message, status } };
    }
  }

  // ---- SecurityConfig 复刻 ----
  private authorize(method: string, path: string, role: string) {
    const m = (re: RegExp) => re.test(path);
    const need = (r: string) => {
      if (role !== r) throw new HttpError(403, "无权限");
    };
    if (m(/^\/commands\/pending$/) || m(/^\/commands\/[^/]+\/(claim|report|timeout)$/) || m(/^\/sensors\/[^/]+\/(samples|presence|gas)$/) || m(/^\/devices\/[^/]+\/online$/)) return need("SIMULATOR");
    // 第 14 周：场景配置与阈值只有子女能改；执行场景、接管、读提醒老人和子女都可以
    if (method === "POST" && m(/^\/scenes$/)) return need("CHILD");
    if ((method === "PUT" || method === "DELETE") && m(/^\/scenes\/[^/]+(\/enabled)?$/)) return need("CHILD");
    if (method === "PUT" && m(/^\/care-settings$/)) return need("CHILD");
    if (m(/^\/users$/)) return need("CHILD");
    if (method === "PUT" && m(/^\/environment$/)) return need("SIMULATOR");
    if (method === "POST" && (m(/^\/(rooms|furniture-types|device-types|devices|furniture)$/) || m(/^\/rooms\/[^/]+\/furniture\/import(\.csv)?$/))) return need("CHILD");
    if (method === "PUT" && (m(/^\/rooms\/[^/]+\/(layout|comfort)$/) || m(/^\/furniture\/[^/]+$/))) return need("CHILD");
    if (method === "DELETE" && m(/^\/(?:rooms|furniture)\/[^/]+$/)) return need("CHILD");
    if (role !== "ELDER" && role !== "CHILD") throw new HttpError(403, "无权限");
  }

  // ---- 路由 ----
  private route(method: string, path: string, q: URLSearchParams, body: any): unknown {
    const db = this.db;
    let p: RegExpMatchArray | null;
    const is = (mm: string, re: RegExp) => method === mm && (p = path.match(re)) !== null;

    if (is("GET", /^\/health$/)) return { status: "UP" };
    if (is("GET", /^\/family$/)) return { id: 1, name: "独居老人之家" };
    if (is("GET", /^\/users$/)) return Object.entries(USERS).map(([username, u], i) => ({ id: i + 1, familyId: u.role === "SIMULATOR" ? null : 1, username, displayName: u.displayName, role: u.role }));
    if (is("GET", /^\/rooms$/)) return db.rooms;
    if (is("DELETE", /^\/rooms\/(\d+)$/)) {
      const id = +p![1];
      this.room(id);
      if ([...db.devices, ...db.furniture, ...db.samples].some(row => row.roomId === id))
        throw new HttpError(409, "房间里还有家具、设备或采样记录，无法删除");
      db.comfort = db.comfort.filter(row => row.roomId !== id);
      db.rooms = db.rooms.filter(row => row.id !== id);
      return {deleted:true};
    }
    if (is("POST", /^\/rooms$/)) return this.addRoom(body);
    if (is("GET", /^\/rooms\/(\d+)$/)) return this.room(+p![1]);
    if (is("GET", /^\/rooms\/(\d+)\/layout$/)) return JSON.parse(this.room(+p![1]).layoutJson ?? "{}");
    if (is("PUT", /^\/rooms\/(\d+)\/layout$/)) return this.saveLayout(+p![1], body);
    if (is("GET", /^\/rooms\/(\d+)\/furniture$/)) {
      const roomId = +p![1];
      this.room(roomId);
      const type = q.get("type"), category = q.get("category"), keyword = q.get("keyword");
      return db.furniture.filter(
        (f) =>
          f.roomId === roomId &&
          (!type || type.toUpperCase() === f.type) &&
          (!category || category === db.furnitureTypes.find((t) => t.code === f.type)?.category) &&
          (!keyword || String(f.name).toLowerCase().includes(keyword.toLowerCase())),
      );
    }
    if (is("POST", /^\/rooms\/(\d+)\/furniture\/import$/)) return this.importItems(+p![1], body);
    if (is("GET", /^\/rooms\/(\d+)\/furniture\/export$/)) return db.furniture.filter((f) => f.roomId === +p![1]);
    if (is("POST", /^\/furniture-types$/)) {
      const code = name(body.code, "code").toUpperCase();
      if (!/^[A-Z0-9_]{2,40}$/.test(code)) throw bad("类型代码格式不正确");
      if (db.furnitureTypes.some(t => t.code === code)) throw new HttpError(409,"家具类型已存在");
      const row = {code, name:name(body.name,"name"), category:name(body.category,"category"),
        defaultWidth:int(body.defaultWidth,"宽度"), defaultHeight:int(body.defaultHeight,"前后长"), modelHeight:body.modelHeight, elevation:body.elevation, deviceType:body.deviceType ?? null};
      if ([row.defaultWidth,row.defaultHeight].some(n => n < 1 || n > 10000)) throw bad("默认尺寸超出范围");
      if (body.capabilities) {
        if (db.deviceTypes[code]) throw new HttpError(409,"设备类型已存在");
        if (row.deviceType !== code || !Object.keys(body.capabilities).length) throw bad("设备能力无效");
        db.deviceTypes[code] = structuredClone(body.capabilities);
      }
      if (row.deviceType && !db.deviceTypes[row.deviceType]) throw bad("设备类型不存在");
      db.furnitureTypes.push(row);
      return row;
    }
    if (is("GET", /^\/furniture-types$/)) return db.furnitureTypes;
    if (is("POST", /^\/furniture$/)) return this.addItem(body);
    if (is("PUT", /^\/furniture\/(\d+)$/)) return this.updateItem(+p![1], body);
    if (is("DELETE", /^\/furniture\/(\d+)$/)) {
      const i = db.furniture.findIndex((f) => f.id === +p![1]);
      if (i < 0) throw new HttpError(404, "家具不存在");
      db.furniture.splice(i, 1);
      return { deleted: true };
    }
    if (is("POST", /^\/devices$/)) {
      const room = this.room(int(body.roomId, "roomId"));
      const type = name(body.type, "type");
      if (!db.deviceTypes[type]) throw bad("设备类型不存在");
      const row = {id: ++db.seq, roomId: room.id, type, name: name(body.name, "name"), online:true, stateJson:JSON.stringify({...typeDefaults(type), ...body.state}), updatedAt:now()};
      db.devices.push(row);
      return row;
    }
    if (is("GET", /^\/devices$/)) return q.get("roomId") ? db.devices.filter((d) => d.roomId === Number(q.get("roomId"))) : db.devices;
    if (is("GET", /^\/device-types$/)) return Object.entries(db.deviceTypes).map(([code, caps]) => ({ code, capabilitiesJson: JSON.stringify(caps) }));
    if (is("GET", /^\/devices\/(\d+)$/)) return this.device(+p![1]);
    if (is("GET", /^\/devices\/(\d+)\/capabilities$/)) return db.deviceTypes[this.device(+p![1]).type];
    if (is("PUT", /^\/devices\/(\d+)\/online$/)) {
      const d = this.device(+p![1]);
      if (typeof body?.online !== "boolean") throw bad("online 必须是布尔值");
      d.online = body.online;
      return d;
    }
    if (is("POST", /^\/devices\/(\d+)\/commands$/)) return this.submit(+p![1], body);
    if (is("GET", /^\/devices\/(\d+)\/commands$/)) return db.commands.filter((c) => c.deviceId === +p![1]).slice(-100).reverse();
    if (is("GET", /^\/devices\/(\d+)\/state-history$/)) return db.history.filter((h) => h.deviceId === +p![1]).slice(-100).reverse();
    if (is("GET", /^\/logs\/commands$/)) return db.commands.slice(-200).reverse();
    if (is("GET", /^\/logs\/activities$/)) return db.activities;
    if (is("GET", /^\/commands\/pending$/)) return db.commands.filter((c) => c.status === "PENDING").slice(0, 100);
    if (is("GET", /^\/commands\/([^/]+)$/)) return this.command(p![1]);
    if (is("POST", /^\/commands\/([^/]+)\/claim$/)) return this.claim(p![1]);
    if (is("POST", /^\/commands\/([^/]+)\/report$/)) return this.report(p![1], body);
    if (is("POST", /^\/commands\/([^/]+)\/timeout$/)) {
      const c = this.command(p![1]);
      if (c.status === "DISPATCHED") Object.assign(c, { status: "TIMEOUT", errorMessage: "设备未在规定时间内回报", updatedAt: now() });
      return c;
    }
    if (is("POST", /^\/sensors\/(\d+)\/samples$/)) return this.sample(+p![1], body);
    if (is("GET", /^\/rooms\/(\d+)\/samples$/)) return db.samples.filter((s) => s.roomId === +p![1]).slice(-100).reverse();
    if (is("GET", /^\/rooms\/(\d+)\/samples\/latest$/)) {
      this.room(+p![1]);
      return db.samples.filter((s) => s.roomId === +p![1]).at(-1) ?? {};
    }
    if (is("GET", /^\/environment$/)) return db.environment;
    if (is("PUT", /^\/environment$/)) return this.setEnvironment(body);
    if (is("GET", /^\/rooms\/(\d+)\/comfort$/)) return this.comfort(+p![1]);
    if (is("PUT", /^\/rooms\/(\d+)\/comfort$/)) {
      const c = this.comfort(+p![1]);
      const min = decimal(body?.minTemperature, "minTemperature"), max = decimal(body?.maxTemperature, "maxTemperature");
      if (min < 16 || max > 30 || min >= max) throw bad("舒适区间须在16到30℃内，且下限小于上限");
      return Object.assign(c, { minTemperature: min, maxTemperature: max });
    }
    // ---- 第 14 周 ----
    if (is("PUT", /^\/rooms\/(\d+)\/manual-override$/)) return this.care.manualOverride(+p![1], body);
    if (is("GET", /^\/rooms\/(\d+)\/temperature-advice$/)) return this.care.advice(+p![1]);
    if (is("POST", /^\/sensors\/(\d+)\/presence$/)) return this.care.presence(+p![1], body);
    if (is("POST", /^\/sensors\/(\d+)\/gas$/)) return this.care.gas(+p![1], body);
    if (is("GET", /^\/care-settings$/)) return this.db.careSettings;
    if (is("PUT", /^\/care-settings$/)) return this.care.setSettings(body ?? {});
    if (is("GET", /^\/alerts$/)) return this.care.listAlerts(this.actorRole, this.actorName, q.get("status"));
    if (is("PUT", /^\/alerts\/(\d+)\/read$/)) return this.care.readAlert(+p![1], this.actorRole, this.actorName);
    if (is("GET", /^\/scenes$/)) return this.care.listScenes();
    if (is("POST", /^\/scenes$/)) return this.care.saveScene(null, body);
    if (is("PUT", /^\/scenes\/(\d+)$/)) return this.care.saveScene(+p![1], body);
    if (is("DELETE", /^\/scenes\/(\d+)$/)) return this.care.deleteScene(+p![1]);
    if (is("PUT", /^\/scenes\/(\d+)\/enabled$/)) return this.care.setEnabled(+p![1], body);
    if (is("POST", /^\/scenes\/(\d+)\/execute$/)) return this.care.publicExecution(this.care.execute(+p![1], "MANUAL", this.actorName));
    if (is("GET", /^\/scenes\/(\d+)\/executions$/)) return this.care.sceneExecutions(+p![1]);
    if (is("GET", /^\/scene-executions\/([^/]+)$/)) return this.care.getExecution(p![1]);
    throw new HttpError(404, `接口不存在：${method} /api${path}`);
  }

  private room(id: number) {
    const r = this.db.rooms.find((x) => x.id === id);
    if (!r) throw new HttpError(404, "房间不存在");
    return r;
  }
  private device(id: number) {
    const d = this.db.devices.find((x) => x.id === id);
    if (!d) throw new HttpError(404, "设备不存在");
    return d;
  }
  private command(id: string) {
    const c = this.db.commands.find((x) => x.requestId === id);
    if (!c) throw new HttpError(404, "命令不存在");
    return c;
  }
  private comfort(roomId: number) {
    const c = this.db.comfort.find((x) => x.roomId === roomId);
    if (!c) throw new HttpError(404, "舒适区间不存在");
    return c;
  }

  private addRoom(body: any) {
    const w = int(body?.width, "width"), h = int(body?.height, "height");
    if (w < 100 || h < 100 || w > 10000 || h > 10000) throw bad("画布宽高须在100到10000之间");
    const n = name(body?.name, "name");
    if (this.db.rooms.some((r) => r.name === n)) throw new HttpError(409, "数据重复或违反关联约束");
    const room = { id: ++this.db.seq, name: n, width: w, height: h, layoutJson: "{}" };
    this.db.rooms.push(room);
    this.db.comfort.push({ roomId: room.id, minTemperature: 22, maxTemperature: 26, manualOverride: false });
    return room;
  }

  // LayoutValidator.validate 复刻
  private saveLayout(roomId: number, value: any) {
    const room = this.room(roomId);
    if (value == null || typeof value !== "object" || Array.isArray(value)) throw bad("布局必须是 JSON 对象");
    if ("roomId" in value && whole(value.roomId, "roomId") !== roomId) throw bad("布局的 roomId 与当前房间不一致");
    if ("canvas" in value) {
      const c = value.canvas;
      if (!c || typeof c !== "object" || whole(c.width, "canvas.width") !== room.width || whole(c.height, "canvas.height") !== room.height)
        throw bad("布局画布尺寸与房间不一致");
    }
    for (const group of ["walls", "doors", "windows"]) {
      const list = value[group];
      if (!Array.isArray(list)) throw bad(`${group} 必须是数组`);
      if (list.length > 1000) throw bad(`${group} 最多1000项`);
      list.forEach((s: any, i: number) => {
        const at = `${group} 第${i + 1}项`;
        if (!s || typeof s !== "object") throw bad(`${at}必须是对象`);
        const coord = (f: string, max: number) => {
          const v = whole(s[f], `${at} ${f}`);
          if (v < 0 || v > max) throw bad(`${at} ${f} 超出画布`);
          return v;
        };
        if (group === "walls") {
          const x1 = coord("x1", room.width), y1 = coord("y1", room.height), x2 = coord("x2", room.width), y2 = coord("y2", room.height);
          if (x1 === x2 && y1 === y2) throw bad(`${at}墙体长度必须大于0`);
        } else {
          const x = coord("x", room.width), y = coord("y", room.height);
          const w = whole(s.width, `${at} width`), h = whole(s.height, `${at} height`);
          if (w <= 0 || h <= 0 || w > room.width - x || h > room.height - y) throw bad(`${at}尺寸超出画布`);
        }
      });
    }
    room.layoutJson = JSON.stringify(value);
    return value;
  }

  private addItem(body: any) {
    const roomId = int(body?.roomId, "roomId");
    const room = this.room(roomId);
    const type = name(body?.type, "type").toUpperCase();
    const ft = this.db.furnitureTypes.find((t) => t.code === type);
    if (!ft) throw new HttpError(404, "家具类型不存在");
    const x = int(body.x, "x"), y = int(body.y, "y");
    const w = int(body.width ?? ft.defaultWidth, "width"), h = int(body.height ?? ft.defaultHeight, "height");
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > room.width || y + h > room.height) throw bad("家具坐标或尺寸超出房间画布");
    const row: Row = { id: ++this.db.seq, roomId, type, name: name(body.name, "name"), x, y, width: w, height: h, rotation: "rotation" in body ? int(body.rotation, "rotation") : 0, deviceId: null };
    row.modelHeight = body.modelHeight ?? ft.modelHeight;
    row.elevation = body.elevation ?? ft.elevation;
    if (body.deviceId != null) {
      const deviceId = int(body.deviceId, "deviceId");
      const d = this.device(deviceId);
      if (d.roomId !== roomId) throw bad("设备与家具必须属于同一房间");
      if (ft.deviceType !== d.type) throw bad("家具类型与设备类型不匹配");
      if (this.db.furniture.some((f) => f.deviceId === deviceId)) throw new HttpError(409, "设备已经关联另一件家具");
      row.deviceId = deviceId;
    }
    if (body.createDevice) {
      if (!ft.deviceType || body.deviceId != null) throw bad("请选择未绑定的设备类型");
      const type = ft.deviceType;
      const defaults: Record<string, object> = {AC: {power:false, mode:"AUTO", targetTemperature:26}, LIGHT:{power:false,brightness:50}, CURTAIN:{position:0}};
      row.deviceId = ++this.db.seq;
      this.db.devices.push({id:row.deviceId, roomId, type, name:row.name, online:true, stateJson:JSON.stringify({...typeDefaults(type), ...defaults[type]}), updatedAt:now()});
    }
    this.db.furniture.push(row);
    return row;
  }

  private updateItem(id: number, body: any) {
    const old = this.db.furniture.find((f) => f.id === id);
    if (!old) throw new HttpError(404, "家具不存在");
    const room = this.room(old.roomId);
    const x = int(body.x ?? old.x, "x"), y = int(body.y ?? old.y, "y");
    const w = int(body.width ?? old.width, "width"), h = int(body.height ?? old.height, "height");
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > room.width || y + h > room.height) throw bad("家具坐标或尺寸超出房间画布");
    Object.assign(old, { name: name(body.name ?? old.name, "name"), x, y, width: w, height: h, rotation: int(body.rotation ?? old.rotation, "rotation") });
    old.modelHeight = body.modelHeight ?? old.modelHeight;
    old.elevation = body.elevation ?? old.elevation;
    return old;
  }

  private importItems(roomId: number, rows: any) {
    this.room(roomId);
    if (!Array.isArray(rows)) throw bad("请求体必须是数组");
    if (rows.length > 500) throw bad("一次最多导入500条");
    const snapshot = structuredClone(this.db.furniture);
    const seq = this.db.seq;
    const added: Row[] = [];
    try {
      rows.forEach((r, i) => {
        try {
          if ("id" in r) throw bad("不允许指定已有物品 ID");
          added.push(this.addItem({ ...r, roomId }));
        } catch (e) {
          throw bad(`第${i + 1}条物品：${(e as Error).message}`);
        }
      });
    } catch (e) {
      this.db.furniture = snapshot; // 事务回滚
      this.db.seq = seq;
      throw e;
    }
    return added;
  }

  private capability(type: string, key: string) {
    const cap = this.db.deviceTypes[type]?.[key];
    if (!cap || typeof cap !== "object") throw bad(`设备类型不支持能力 ${key}`);
    return cap;
  }
  private validateValue(cap: Row, key: string, value: unknown) {
    switch (cap.type) {
      case "boolean":
        if (typeof value !== "boolean") throw bad(`${key}必须是布尔值`);
        break;
      case "enum":
        if (!cap.values.includes(value)) throw bad(`${key}的取值无效`);
        break;
      case "number":
        if (typeof value !== "number" || !Number.isFinite(value) || (typeof cap.min === "number" && value < cap.min) || (typeof cap.max === "number" && value > cap.max))
          throw bad(`${key}超出允许范围`);
        break;
      default:
        throw bad(`${key}的数据类型无效`);
    }
  }
  validateCommand(device: Row, key: string, value: unknown) {
    const cap = this.capability(device.type, key);
    if (cap.writable === false) throw bad("传感器能力只读");
    this.validateValue(cap, key, value);
  }

  private submit(deviceId: number, body: any, source = "USER") {
    const device = this.device(deviceId);
    if (device.online !== true) throw new HttpError(409, "设备离线");
    const key = name(body?.capability, "capability");
    this.validateCommand(device, key, body.value);
    const c: Row = {
      requestId: crypto.randomUUID(),
      deviceId,
      capability: key,
      requestedValue: String(body.value),
      status: "PENDING",
      actualValue: null,
      errorMessage: null,
      createdAt: now(),
      updatedAt: now(),
      attempt: 0,
      order: ++this.db.seq,
      source,
    };
    this.db.commands.push(c);
    if (source === "USER" && (this.actorRole === "ELDER" || this.actorRole === "CHILD")) this.care.onUserCommand(device);
    if (this.opts.autoExecute) {
      // 页面内的简易“设备”：领取后立即按请求值回报成功
      this.claim(c.requestId);
      this.report(c.requestId, { status: "SUCCESS", actualValue: body.value, attempt: c.attempt });
    }
    return this.publicCommand(c);
  }
  private publicCommand(c: Row) {
    const { attempt, order, ...rest } = c;
    void attempt;
    void order;
    return rest;
  }

  /** 页面内“模拟设备”（autoExecute）用：领取并按请求值回报成功 */
  private autoRun() {
    if (!this.opts.autoExecute) return;
    for (const c of this.db.commands) {
      if (c.status !== "PENDING") continue;
      const device = this.db.devices.find((d) => d.id === c.deviceId);
      if (!device || device.online !== true) continue;
      const cap = this.db.deviceTypes[device.type]?.[c.capability];
      const raw = c.requestedValue;
      const value = cap?.type === "boolean" ? raw === "true" : cap?.type === "number" ? Number(raw) : raw;
      this.claim(c.requestId);
      this.report(c.requestId, { status: "SUCCESS", actualValue: value, attempt: c.attempt });
    }
  }

  private claim(id: string) {
    const c = this.command(id);
    if (c.status !== "PENDING") throw new HttpError(409, "命令已经被领取或结束");
    c.status = "DISPATCHED";
    c.updatedAt = now();
    c.attempt += 1;
    return { ...this.publicCommand(c), attempt: c.attempt };
  }

  private report(id: string, body: any) {
    const c = this.command(id);
    if (c.status !== "DISPATCHED") throw new HttpError(409, "命令未领取或已经结束，不能回报");
    if (int(body?.attempt, "attempt") !== c.attempt) throw new HttpError(409, "过期的执行回报");
    const status = String(body.status);
    if (status !== "SUCCESS" && status !== "FAILED") throw bad("status 须为 SUCCESS 或 FAILED");
    const device = this.device(c.deviceId);
    const actual = body.actualValue;
    if (status === "SUCCESS") this.validateCommand(device, c.capability, actual);
    Object.assign(c, { status, actualValue: actual == null ? null : String(actual), errorMessage: body.errorMessage ?? null, updatedAt: now() });
    const newer = this.db.commands.some((o) => o.deviceId === c.deviceId && o.capability === c.capability && o.status === "SUCCESS" && o.order > c.order);
    if (status === "SUCCESS" && !newer) {
      const state = JSON.parse(device.stateJson);
      state[c.capability] = actual;
      device.stateJson = JSON.stringify(state);
      device.updatedAt = now();
      this.db.history.push({ id: ++this.db.seq, deviceId: device.id, requestId: id, capability: c.capability, actualValue: String(actual), stateJson: device.stateJson, changedAt: now() });
    }
    return this.publicCommand(c);
  }

  /** CommandScheduler.expireCommands 复刻：领取后超时未回报 → 重试一次，再超时 → TIMEOUT */
  tick() {
    this.tickCommands();
    this.care.tick();
    this.autoRun();
  }

  private tickCommands() {
    const limit = this.opts.commandTimeoutMs ?? 10_000;
    const maxAttempts = this.opts.maxAttempts ?? 2;
    const t = Date.now();
    for (const c of this.db.commands) {
      if (c.status !== "DISPATCHED" || t - Date.parse(c.updatedAt) < limit) continue;
      if (c.attempt < maxAttempts) Object.assign(c, { status: "PENDING", updatedAt: now() });
      else Object.assign(c, { status: "TIMEOUT", errorMessage: "设备未在规定时间内回报", updatedAt: now() });
    }
  }

  private sample(sensorId: number, body: any) {
    this.care.updateClock(body?.simTime);
    const d = this.db.devices.find((x) => x.id === sensorId);
    if (!d) throw new HttpError(404, "传感器不存在");
    if (d.type !== "SENSOR") throw bad("仅传感器可上报环境采样");
    if (d.online !== true) throw new HttpError(409, "传感器离线，不能上报采样");
    const t = decimal(body?.temperature, "temperature"), h = decimal(body?.humidity, "humidity");
    if (t < -40 || t > 80 || h < 0 || h > 100) throw bad("温湿度超出模拟范围");
    const row = { id: ++this.db.seq, sensorId, roomId: d.roomId, temperature: Math.round(t * 100) / 100, humidity: Math.round(h * 100) / 100, sampledAt: now() };
    this.db.samples.push(row);
    if (this.db.samples.length > 2000) this.db.samples.splice(0, this.db.samples.length - 2000);
    return row;
  }

  private setEnvironment(body: any) {
    const outdoor = decimal(body?.outdoorTemperature, "outdoorTemperature");
    if (outdoor < -40 || outdoor > 60) throw bad("室外温度须在 -40 到 60℃ 之间");
    const season = name(body.season, "season").toUpperCase();
    if (!["SPRING", "SUMMER", "AUTUMN", "WINTER"].includes(season)) throw bad("季节须为 SPRING/SUMMER/AUTUMN/WINTER");
    const light = int(body.lightLevel, "lightLevel");
    if (light < 0 || light > 100) throw bad("光照须在 0 到 100 之间");
    this.care.updateClock(body?.simTime);
    Object.assign(this.db.environment, { outdoorTemperature: outdoor, season, lightLevel: light, updatedAt: now() }, typeof body?.simTime === "string" ? { simTime: body.simTime } : {});
    return this.db.environment;
  }
}
