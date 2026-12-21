// 统一请求封装 + 业务接口。
// - VITE_USE_MOCK=true（默认）：请求交给浏览器内的 MockBackend（与后端同规则），数据存 localStorage；
// - VITE_USE_MOCK=false：走真实后端 /api（Vite 代理到 127.0.0.1:8080），HTTP Basic 认证。
import {
  fromScene,
  toAlert,
  toCareSettings,
  toClimate,
  toEnvironment,
  toScene,
  toSceneExecution,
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
import { MockWorld } from "./mockWorld";
import type { CareAlert, CareSettings, ClimateStatus, CommandResult, CommandStatus, Device, EnvironmentInfo, HouseData, Layout, Role, RoomSample, Scene, SceneExecution, Session } from "../types";

const USE_MOCK = (import.meta.env.VITE_USE_MOCK ?? "true") !== "false";
// v3：第 14 周加了场景、提醒、人体存在 / 燃气设备，旧数据不兼容
const MOCK_KEY = "ehc.mock-backend.v3";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
/** 后端还没提供这个接口（第 14 周后端分支未合并时）：页面显示提示，不当作错误 */
export const isMissingApi = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 405) && /接口不存在|Not Found|No static resource|请求的数据不存在|HTTP 40[45]/i.test(e.message);

/** 并发修改：别人已经保存了更新的版本（需求规格 UC-F1 E5 / UC-F3 E5） */
export class ConflictError extends ApiError {
  constructor(message = "数据已被他人修改，请刷新后再保存") {
    super(409, message);
  }
}

// ---------------- 传输层 ----------------
let revision = "";
export const currentRevision = () => revision;
export function householdPrefix(){
  const id=sessionStorage.getItem("home.slot") || "";
  return /^[1-8]$/.test(id)?"/homes/"+id:"";
}
export type HomeEntry={id:number;owner:string;role:"child"|"elder"};
export async function directory(action:string,body?:object):Promise<any>{
  const r=await fetch("/api/households"+action,{
    method:body?"POST":"GET", headers:{"Content-Type":"application/json","X-Requested-With":"XMLHttpRequest"},
    body:body?JSON.stringify(body):undefined
  });
  const data=await r.json();
  if(!r.ok) throw new Error(errorText(r.status,data));
  return data;
}
let auth: { username: string; password: string } | null = null;

let mock: MockBackend | null = null;
let world: MockWorld | null = null;
function mockWorld() {
  world ??= new MockWorld();
  return world;
}
const worldHandle = (method: string, path: string, body: unknown, user: string) => mockBackend().handle(method, path, body, user);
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
    res = await fetch(householdPrefix()+`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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
const COMMAND_POLL_MS = 100;
const COMMAND_WAIT_MS = 30_000; // 后端 10 s 超时 × 最多 2 次 + 余量
const SCENE_WAIT_MS = 60_000;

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
    if(!USE_MOCK && householdPrefix()){
      try {await directory("/open",{id:Number(sessionStorage.getItem("home.slot"))});}
      catch {return null;}
    }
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

  async deleteTemplate(code:string) {
    await request("DELETE","/furniture-types/"+enc(code));
  },

  async registerTemplate(body: {code:string; name:string; category:string; defaultWidth:number; defaultHeight:number; modelHeight:number; elevation:number; deviceType?:string; capabilities?:Record<string, unknown>; sketch?:string}) {
    const row = await request<BackendFurnitureType>("POST", "/furniture-types", body);
    return toFurnitureTypes([row], body.deviceType ? [{code:body.deviceType, capabilitiesJson:JSON.stringify(body.capabilities)}] : [])[0];
  },

  async loadHouse(details = true): Promise<HouseData> {
    if (!USE_MOCK && details) {
      const [snapshot,ft,dt,devices] = await Promise.all([
        request<{revision:string;rooms:BackendRoom[];furniture:BackendFurniture[]}>("GET","/house-layout"),
        request<BackendFurnitureType[]>("GET","/furniture-types"),
        request<BackendDeviceType[]>("GET","/device-types"),
        api.listDevices()
      ]);
      const byRoom = new Map(snapshot.rooms.map(r=>[r.id,snapshot.furniture.filter(f=>f.roomId===r.id)]));
      revision=snapshot.revision;
      return {types:toFurnitureTypes(ft,dt),layout:toLayout(snapshot.rooms,byRoom),devices};
    }
    revision="";
    const [rooms, ftypes, dtypes, devices] = await Promise.all([
      request<BackendRoom[]>("GET", "/rooms"),
      request<BackendFurnitureType[]>("GET", "/furniture-types"),
      request<BackendDeviceType[]>("GET", "/device-types"),
      request<BackendDevice[]>("GET", "/devices"),
    ]);
    const furnitureByRoom = new Map<number, BackendFurniture[]>();
    if (!details) return { types: toFurnitureTypes(ftypes, dtypes), layout: toLayout(rooms, furnitureByRoom), devices: devices.map(toDevice) };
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
    if (!USE_MOCK) {
      const rooms=layout.rooms.map(r=>{
        const id=isServerId(r.id)?Number(r.id):null;
        const items=layout.furniture.filter(f=>f.roomId===r.id).map(f=>({
          ...toBackendFurniture(f,r,id??0),id:isServerId(f.id)?Number(f.id):null
        }));
        return {id,name:r.name,width:Math.round(r.w),height:Math.round(r.h),items,
          layout:toRoomLayoutJson(layout,r,(layout.roomVersions[r.id]??0)+1,id??0)};
      });
      try { await request("PUT","/house-layout",{revision,rooms}); }
      catch(e) {
        if(e instanceof ApiError && e.status===409) throw new ConflictError(e.message);
        throw e;
      }
      return;
    }
    // 仅本地 mock 使用逐条保存。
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

  async updateDevice(id: string, name: string, roomId: number) {
    await request("PUT", `/devices/${enc(id)}`, {name, roomId});
  },
  async deleteDevice(id: string) {
    await request("DELETE", `/devices/${enc(id)}`);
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
      const rows = await request<Array<{sensorId: number; sampledAt: string; temperature: number; humidity: number}>>("GET", `/rooms/${enc(roomId)}/samples`+(USE_MOCK?"":"?sensorId="+enc(deviceId)));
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

  /** 仅 mock：页面内的简化模拟器（mockWorld.ts）上报温湿度、人体存在、燃气和室外环境 */
  mockSensorTick() {
    if (!USE_MOCK) return;
    mockWorld().tick(worldHandle);
  },

  /** 仅 mock：触发演示预设 / 推进模拟时间（真实联调请用模拟器控制台 http://127.0.0.1:5180） */
  mockPreset(id: string) {
    if (!USE_MOCK) throw new Error("只有 mock 模式可用，联调请用模拟器控制台");
    return mockWorld().preset(worldHandle, id);
  },
  mockAdvance(minutes: number) {
    if (!USE_MOCK) throw new Error("只有 mock 模式可用，联调请用模拟器控制台");
    mockWorld().advance(worldHandle, minutes);
  },
  mockStatus() {
    return USE_MOCK ? mockWorld().status() : null;
  },

  // ======================= 第 14 周 =======================
  // 字段约定见 任务与文档/06-第14周接口约定.md；后端没合并前真实模式下这些接口返回 404，页面会提示“后端尚未提供”。

  recommendScenes:()=>request<{added:string[]}>("POST","/scenes/recommend",{}),
  habits:()=>request<Habit[]>("GET","/habits"),
  decideHabit:(item:Habit,action:string)=>request<Habit[]>("POST","/habits/"+item.id,{action,demo:item.demo,value:item.value}),
  lightRoles:()=>request<Record<string,string>>("GET","/lighting-roles"),
  saveLights:(roles:Record<string,string>)=>request<Record<string,string>>("PUT","/lighting-roles",roles),
  primary:(id:string,key:string,value:string)=>request("PUT","/rooms/"+enc(id)+"/comfort",{[key]:Number(value)}),
  async listScenes(): Promise<Scene[]> {
    return (await request<any[]>("GET", "/scenes")).map(toScene);
  },
  async saveScene(scene: Omit<Scene, "id" | "code" | "builtin"> & { id?: string }): Promise<Scene> {
    const body = fromScene(scene);
    const row = scene.id ? await request<any>("PUT", `/scenes/${enc(scene.id)}`, body) : await request<any>("POST", "/scenes", body);
    return toScene(row);
  },
  async deleteScene(id: string) {
    await request("DELETE", `/scenes/${enc(id)}`);
  },
  async setSceneEnabled(id: string, enabled: boolean): Promise<Scene> {
    return toScene(await request<any>("PUT", `/scenes/${enc(id)}/enabled`, { enabled }));
  },
  /**
   * 一键执行：POST 返回执行记录（RUNNING），之后每 0.5 s 读取一次直到结束，逐条回调进度。
   * 最长等 60 s（含动作延时）；超过后返回当前进度，后端仍会继续执行。
   */
  async sceneWarning(id: string) {
    if (USE_MOCK) return "";
    return (await request<{warning:string}>("GET", "/scenes/"+enc(id)+"/check")).warning;
  },
  async executeScene(id: string, onProgress?: (e: SceneExecution) => void): Promise<SceneExecution> {
    let exe = toSceneExecution(await request<any>("POST", `/scenes/${enc(id)}/execute`, {}));
    onProgress?.(exe);
    const started = Date.now();
    while (exe.status === "RUNNING" && Date.now() - started < SCENE_WAIT_MS) {
      await delay(COMMAND_POLL_MS);
      exe = toSceneExecution(await request<any>("GET", `/scene-executions/${enc(exe.executionId)}`));
      onProgress?.(exe);
    }
    return exe;
  },
  async getSceneExecution(executionId: string): Promise<SceneExecution> {
    return toSceneExecution(await request<any>("GET", `/scene-executions/${enc(executionId)}`));
  },
  async sceneExecutions(id: string): Promise<SceneExecution[]> {
    return (await request<any[]>("GET", `/scenes/${enc(id)}/executions`)).map(toSceneExecution);
  },

  async climate(roomId: string): Promise<ClimateStatus> {
    return toClimate(roomId, await request<any>("GET", `/rooms/${enc(roomId)}/temperature-advice`));
  },
  /** 手动接管 / 恢复自动控制；minutes 不传则用后端默认接管时长 */
  async setManualOverride(roomId: string, manualOverride: boolean, minutes?: number) {
    return request<any>("PUT", `/rooms/${enc(roomId)}/manual-override`, minutes == null ? { manualOverride } : { manualOverride, minutes });
  },
  async setComfort(roomId: string, minTemperature: number, maxTemperature: number, season?:string) {
    return request<any>("PUT", `/rooms/${enc(roomId)}/comfort`, { minTemperature, maxTemperature, season });
  },
  async environment(): Promise<EnvironmentInfo> {
    return toEnvironment(await request<any>("GET", "/environment"));
  },
  async careSettings(): Promise<CareSettings> {
    return toCareSettings(await request<any>("GET", "/care-settings"));
  },
  async saveCareSettings(s: CareSettings): Promise<CareSettings> {
    return toCareSettings(await request<any>("PUT", "/care-settings", s));
  },
  async alerts(status: "open" | "all" = "all"): Promise<CareAlert[]> {
    return (await request<any[]>("GET", `/alerts?status=${status}`)).map(toAlert);
  },
  async notifications() {
    return request<{muted:boolean}>("GET","/notifications");
  },
  async mute(muted:boolean) {
    await request("PUT","/notifications",{muted});
  },
  async privacy():Promise<{granted:boolean;preparing?:boolean}> {
    if (USE_MOCK) return {granted:true};
    return request<{granted:boolean}>("GET","/privacy");
  },
  members:()=>request<{name:string;username:string;granted:boolean}[]>("GET","/family/members"),
  invite:()=>request<{code:string}>("POST","/family/invite",{}),
  inviteElder:()=>request<{code:string}>("POST","/family/invite-elder",{}),
  join:(username:string,password:string,code:string,role:string)=>request<void>("POST","/family/join",{username,password,code,role}),
  removeMember:(name:string)=>request<void>("DELETE","/family/members/"+enc(name)),
  undoFalse:(id:string)=>request<void>("DELETE","/alerts/"+enc(id)+"/false-positive"),
  async share(granted:boolean,username:string) {
    return request<{granted:boolean}>("PUT","/privacy",{granted,username});
  },
  async falsePositive(id:string) {
    await request("PUT",`/alerts/${enc(id)}/false-positive`,{});
  },
  async readAlert(id: string) {
    await request("PUT", `/alerts/${enc(id)}/read`, {});
  },
  /** 房间温湿度历史（最近 100 条，旧 → 新），温度关怀页的趋势图用 */
  async roomSamples(roomId: string) {
    const rows = await request<any[]>("GET", `/rooms/${enc(roomId)}/samples`);
    return rows
      .map((r) => ({ time: Date.parse(toIso(r.sampledAt)), temperature: Number(r.temperature), humidity: Number(r.humidity) }))
      .filter((r) => Number.isFinite(r.time))
      .sort((a, b) => a.time - b.time);
  },
};

export type Habit={id:number;name:string;temperature:boolean;demo:boolean;value:number;accepted:boolean;evidence:{time:string;value:number}[]};
