// 统一请求封装 + 业务接口。
// - VITE_USE_MOCK=true（默认）：请求交给浏览器内的 MockBackend（与后端同规则），数据存 localStorage；
// - VITE_USE_MOCK=false：走真实后端 /api（Vite 代理到 127.0.0.1:8080），HTTP Basic 认证。
import {
  isServerId,
  toIso,
  parseJson,
  toBackendFurniture,
  toDevice,
  toFurnitureTypes,
  toLayout,
  toRoomLayoutJson,
  toSample,
  type BackendDevice,
  type BackendDeviceType,
  type BackendFurniture,
  type BackendFurnitureType,
  type BackendRoom,
  type RoomLayoutJson,
} from "./adapter";
import { MockBackend } from "./mockBackend";
import type { CommandResult, CommandStatus, Device, HouseData, Layout, Role, RoomSample, Session } from "../types";

const USE_MOCK = (import.meta.env.VITE_USE_MOCK ?? "true") !== "false";
const MOCK_KEY = "ehc.mock-backend.v2";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
/** 并发修改：别人已经保存了更新的版本（需求规格 UC-F1 E5 / UC-F3 E5） */
export class ConflictError extends ApiError {
  constructor(message = "数据已被他人修改，请刷新后再保存") {
    super(409, message);
  }
}

// ---------------- 传输层 ----------------
let auth: { username: string; password: string } | null = null;

let mock: MockBackend | null = null;
function mockBackend() {
  if (!mock) {
    mock = new MockBackend({
      autoExecute: true,
      load: () => localStorage.getItem(MOCK_KEY),
      save: (t) => localStorage.setItem(MOCK_KEY, t),
    });
  }
  return mock;
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function request<T>(method: string, path: string, body?: unknown, as?: string): Promise<T> {
  if (USE_MOCK) {
    await delay(60);
    const res = mockBackend().handle(method, `/api${path}`, body === undefined ? undefined : structuredClone(body), as ?? auth?.username ?? null);
    if (res.status >= 400) throw new ApiError(res.status, errorText(res.status, res.body));
    return structuredClone(res.body) as T;
  }
  const headers: Record<string, string> = {
    Accept: "application/json",
    // 带上这个头，Spring Security 返回 401 时不附带 WWW-Authenticate，浏览器就不会弹原生登录框
    "X-Requested-With": "XMLHttpRequest",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth) headers.Authorization = "Basic " + btoa(unescape(encodeURIComponent(`${auth.username}:${auth.password}`)));
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "无法连接后端服务，请确认 Spring Boot 已在 8080 端口启动");
  }
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  if (!res.ok) throw new ApiError(res.status, errorText(res.status, parsed));
  return parsed as T;
}

function errorText(status: number, body: unknown): string {
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    if (typeof b.error === "string" && b.error && b.error !== "Unauthorized" && b.error !== "Forbidden") return b.error;
    if (typeof b.message === "string" && b.message) return b.message;
  }
  if (status === 401) return "账号或密码错误，或登录已失效";
  if (status === 403) return "当前账号没有该操作权限";
  if (status === 404) return "请求的数据不存在";
  if (status === 409) return "数据冲突，请刷新后重试";
  if (status === 502 || status === 504) return "后端服务未启动或无响应";
  // Vite 代理连不上 8080 时返回 500 且没有 JSON 错误体
  if (status === 500) return "后端未启动或出错（HTTP 500）：请确认“后端 8080”窗口已启动且没有报错，浏览器打开 http://127.0.0.1:8080/api/health 应返回 UP";
  return `请求失败（HTTP ${status}）`;
}

// ---------------- 业务接口 ----------------
const COMMAND_POLL_MS = 500;
const COMMAND_WAIT_MS = 30_000; // 后端 10 s 超时 × 最多 2 次 + 余量

const enc = encodeURIComponent;

export const api = {
  isMock: () => USE_MOCK,

  async login(role: Role, username: string, password: string): Promise<Session> {
    auth = { username, password };
    try {
      await request("GET", "/family");
      // 只有子女账号能读 /users；能读说明是子女
      let isChild = false;
      try {
        await request("GET", "/users");
        isChild = true;
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 403)) throw e;
      }
      if ((role === "child") !== isChild) throw new ApiError(403, role === "child" ? "该账号不是子女账号" : "请使用老人账号登录老人视图");
      if (!USE_MOCK) {
        const session = await request<Session>("POST", "/session");
        auth = null;
        return session;
      }
      sessionStorage.setItem("ehc.mock.role", role);
      return { role, username, displayName: isChild ? "家庭管理员" : "老人" };
    } catch (e) {
      auth = null;
      throw e;
    }
  },

  async restoreSession(): Promise<Session | null> {
    if (USE_MOCK) {
      const role = sessionStorage.getItem("ehc.mock.role");
      if (role !== "child" && role !== "elder") return null;
      return api.login(role, role, role + "-demo");
    }
    try { return await request<Session>("GET", "/session"); }
    catch (e) { if (e instanceof ApiError && e.status === 401) return null; throw e; }
  },

  async logout() {
    if (!USE_MOCK) {
      try { await request("DELETE", "/session"); }
      catch (e) { if (!(e instanceof ApiError && e.status === 401)) throw e; }
    }
    sessionStorage.removeItem("ehc.mock.role");
    auth = null;
  },

  async registerTemplate(body: {code:string; name:string; category:string; defaultWidth:number; defaultHeight:number; modelHeight:number; elevation:number; deviceType?:string; capabilities?:Record<string, unknown>}) {
    const row = await request<BackendFurnitureType>("POST", "/furniture-types", body);
    return toFurnitureTypes([row], body.deviceType ? [{code:body.deviceType, capabilitiesJson:JSON.stringify(body.capabilities)}] : [])[0];
  },

  async loadHouse(): Promise<HouseData> {
    const [rooms, ftypes, dtypes, devices] = await Promise.all([
      request<BackendRoom[]>("GET", "/rooms"),
      request<BackendFurnitureType[]>("GET", "/furniture-types"),
      request<BackendDeviceType[]>("GET", "/device-types"),
      request<BackendDevice[]>("GET", "/devices"),
    ]);
    const furnitureByRoom = new Map<number, BackendFurniture[]>();
    await Promise.all(
      rooms.map(async (r) => {
        furnitureByRoom.set(r.id, await request<BackendFurniture[]>("GET", `/rooms/${r.id}/furniture`));
      }),
    );
    return { types: toFurnitureTypes(ftypes, dtypes), layout: toLayout(rooms, furnitureByRoom), devices: devices.map(toDevice) };
  },

  /**
   * 保存整屋布局。后端没有整屋接口，按房间依次：
   *   1) 版本检查：读取服务器上的 layoutVersion，比本地读取时新 → ConflictError，不覆盖；
   *   2) 新房间先 POST /rooms；
   *   3) PUT /rooms/{id}/layout 写墙体 + origin + 新版本号；
   *   4) 家具与服务器逐条对比：删除 → 修改 → 新增。
   * 后端没有跨接口事务，中途失败时前面成功的房间已经写入；页面会提示并重新加载。
   */
  async saveHouse(layout: Layout, onProgress?: (text: string) => void): Promise<void> {
    // 1) 版本检查（全部房间先查完再写，尽量做到要么都写、要么都不写）
    const existing = layout.rooms.filter((r) => isServerId(r.id));
    const remote = await Promise.all(existing.map((r) => request<RoomLayoutJson>("GET", `/rooms/${r.id}/layout`)));
    existing.forEach((r, i) => {
      const remoteVersion = remote[i]?.layoutVersion ?? 0;
      const localVersion = layout.roomVersions[r.id] ?? 0;
      if (remoteVersion > localVersion) throw new ConflictError(`「${r.name}」的布局已被他人修改（服务器版本 ${remoteVersion}，你读取的是 ${localVersion}），请刷新后再保存`);
    });

    // 2) 新房间
    const idMap = new Map<string, number>();
    for (const r of layout.rooms) {
      if (isServerId(r.id)) idMap.set(r.id, Number(r.id));
      else {
        onProgress?.(`新建房间「${r.name}」`);
        const created = await request<BackendRoom>("POST", "/rooms", { name: r.name, width: Math.round(r.w), height: Math.round(r.h) });
        idMap.set(r.id, created.id);
      }
    }

    // 3) 布局 JSON
    for (const r of layout.rooms) {
      const backendId = idMap.get(r.id)!;
      onProgress?.(`保存「${r.name}」的墙体`);
      const version = (layout.roomVersions[r.id] ?? 0) + 1;
      await request("PUT", `/rooms/${backendId}/layout`, toRoomLayoutJson(layout, { ...r, w: Math.round(r.w), h: Math.round(r.h) }, version, backendId));
    }

    // 4) 家具
    const serverItems = new Map<string, BackendFurniture>();
    for (const r of layout.rooms) {
      const backendId = idMap.get(r.id)!;
      if (!isServerId(r.id)) continue;
      for (const f of await request<BackendFurniture[]>("GET", `/rooms/${backendId}/furniture`)) serverItems.set(String(f.id), f);
    }
    const roomById = new Map(layout.rooms.map((r) => [r.id, r]));
    const keep = new Set<string>();
    const toUpdate: { id: string; body: ReturnType<typeof toBackendFurniture> }[] = [];
    const toCreate: ReturnType<typeof toBackendFurniture>[] = [];
    for (const f of layout.furniture) {
      const room = roomById.get(f.roomId)!;
      const body = toBackendFurniture(f, room, idMap.get(f.roomId)!);
      const old = serverItems.get(f.id);
      const sameLink = (old?.deviceId ?? null) === (body.deviceId ?? null);
      if (old && old.roomId === body.roomId && sameLink) {
        keep.add(f.id);
        if (old.x !== body.x || old.y !== body.y || old.width !== body.width || old.height !== body.height || old.rotation !== body.rotation || old.name !== body.name ||
            old.modelHeight !== body.modelHeight || old.elevation !== body.elevation)
          toUpdate.push({ id: f.id, body });
      } else {
        // 新物品，或换了房间 / 改了关联设备（后端 PUT 不支持改 roomId 和 deviceId → 删旧建新）
        toCreate.push(body);
      }
    }
    const toDelete = [...serverItems.keys()].filter((id) => !keep.has(id));
    for (const id of toDelete) {
      onProgress?.(`删除物品 ${id}`);
      await request("DELETE", `/furniture/${id}`);
    }
    for (const u of toUpdate) {
      onProgress?.(`更新「${u.body.name}」`);
      const { roomId, type, deviceId, ...changes } = u.body;
      void roomId;
      void type;
      void deviceId;
      await request("PUT", `/furniture/${u.id}`, changes);
    }
    for (const c of toCreate) {
      onProgress?.(`新增「${c.name}」`);
      const body: Record<string, unknown> = { ...c };
      if (c.deviceId == null) delete body.deviceId;
      await request("POST", "/furniture", body);
    }
  },

  async createDevice(roomId: number, type: string, name: string) {
    const defaults: Record<string, object> = { AC: {power:false, mode:"AUTO", targetTemperature:26}, LIGHT:{power:false, brightness:50}, CURTAIN:{position:0} };
    return request("POST", "/devices", { roomId, type, name, state: defaults[type] ?? {} });
  },

  async createItem(body: {roomId: number; type: string; name: string; x: number; y: number; createDevice: boolean}) {
    return request<BackendFurniture>("POST", "/furniture", body);
  },

  async deleteRoom(id: string) {
    await request("DELETE", `/rooms/${enc(id)}`);
  },

  async listDevices(): Promise<Device[]> {
    return (await request<BackendDevice[]>("GET", "/devices")).map(toDevice);
  },

  async deviceHistory(deviceId: string, roomId: string, sensor: boolean) {
    if (sensor) {
      const rows = await request<Array<{sensorId: number; sampledAt: string; temperature: number; humidity: number}>>("GET", `/rooms/${enc(roomId)}/samples`);
      return rows.filter(row => String(row.sensorId) === deviceId).reverse().map(row => ({
        time: Date.parse(toIso(row.sampledAt)),
        state: {temperature: row.temperature, humidity: row.humidity} as Record<string, unknown>,
      }));
    }
    const rows = await request<Array<{changedAt: string; stateJson: string}>>("GET", `/devices/${enc(deviceId)}/state-history`);
    return rows.reverse().map(row => ({time: Date.parse(toIso(row.changedAt)), state: parseJson<Record<string, unknown>>(row.stateJson, {})}));
  },

  async latestSamples(roomIds: string[]): Promise<RoomSample[]> {
    return Promise.all(roomIds.filter(isServerId).map(async (id) => toSample(id, await request<Record<string, unknown>>("GET", `/rooms/${id}/samples/latest`))));
  },

  /**
   * 下发命令并等待模拟器回报。后端先返回 PENDING，之后轮询 GET /commands/{requestId}，
   * 直到 SUCCESS / FAILED / TIMEOUT。界面只显示实际回报结果，不把请求值当成实际值。
   */
  async sendCommand(deviceId: string, capability: string, value: string | number | boolean, onStatus?: (s: CommandStatus) => void): Promise<CommandResult> {
    const created = await request<Record<string, any>>("POST", `/devices/${enc(deviceId)}/commands`, { capability, value });
    const requestId = String(created.requestId);
    onStatus?.(created.status);
    const started = Date.now();
    let row = created;
    while (!["SUCCESS", "FAILED", "TIMEOUT"].includes(row.status) && Date.now() - started < COMMAND_WAIT_MS) {
      await delay(COMMAND_POLL_MS);
      row = await request<Record<string, any>>("GET", `/commands/${enc(requestId)}`);
      onStatus?.(row.status);
    }
    const status: CommandStatus = row.status;
    const finished = ["SUCCESS", "FAILED", "TIMEOUT"].includes(status);
    return {
      requestId,
      deviceId,
      capability,
      value,
      status,
      message:
        status === "SUCCESS"
          ? "设备已执行"
          : status === "FAILED"
            ? row.errorMessage || "设备执行失败"
            : status === "TIMEOUT"
              ? row.errorMessage || "设备未在规定时间内回报"
              : finished
                ? ""
                : "等待超时：模拟器可能未启动（命令仍在排队）",
      actualValue: row.actualValue ?? undefined,
      updatedAt: String(row.updatedAt ?? ""),
    };
  },

  /** 仅 mock：清空本地数据，恢复种子数据 */
  resetMock() {
    if (USE_MOCK) mockBackend().reset();
  },

  /** 仅 mock：页面内代替“设备模拟器”上报两处温湿度，便于演示老人视图 */
  mockSensorTick() {
    if (!USE_MOCK) return;
    const t = Date.now() / 60000;
    const post = (sensorId: number, base: number, phase: number) =>
      mockBackend().handle(
        "POST",
        `/api/sensors/${sensorId}/samples`,
        { temperature: Math.round((base + Math.sin(t + phase) * 0.6) * 10) / 10, humidity: Math.round(50 + Math.cos(t + phase) * 5) },
        "simulator",
      );
    post(3, 18.6, 0); // 主卧
    post(4, 21.2, 1.7); // 客厅
  },
};
