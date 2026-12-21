// 路线 B：在 Home3D store 的持久化出口挂上后端适配器，并提供登录、加载、保存、轮询设备状态、下发命令等动作。
//
//   Home3D useDesignStore.saveDesign()/loadDesign()
//        └─ backendPersistence.save()/load()          ← 本文件
//             └─ designAdapter（图元 ⇄ 整屋布局）
//                  └─ api.saveHouse()/loadHouse()      ← api/client.ts（整屋布局 ⇄ 按房间的后端接口）
import { currentRevision, householdPrefix } from "../api/client";
import { isServerId, validateLayout } from "../api/adapter";
import { api, ApiError, ConflictError, isMissingApi } from "../api/client";
import { setPersistenceAdapter, useDesignStore } from "../home3d/store/useDesignStore";
import { useUIStore } from "../home3d/store/useUIStore";
import { filterItems } from "../components/ItemList";
import { exportCsv, exportJson } from "../lib/importExport";
import type { ClimateStatus, FurnitureItem, Role, Session } from "../types";
import { furnitureToObject, layoutToObjects, objectsToLayout, roomsOf, type DesignObject } from "./designAdapter";
import { notify, useHouseStore } from "./useHouseStore";

const POLL_MS = 3000;

export const errText = (e: unknown, fallback = "未知错误") => (e instanceof Error && e.message ? e.message : fallback);

/** 加载 / 保存期间设计对象的变化不算“用户修改” */
let quiet = false;

const draftKey=()=> householdPrefix()+"ehc.layout.v1:"+useHouseStore.getState().session?.username;
function writeDraft() {
  const hs=useHouseStore.getState();
  if (!hs.dirty || !hs.shared || hs.session?.role!=="child" || !currentRevision()) return false;
  try {
    localStorage.setItem(draftKey(),JSON.stringify({revision:currentRevision(),time:Date.now(),objects:useDesignStore.getState().objects}));
    return true;
  } catch { return false; }
}
function clearDraft() {
  try { localStorage.removeItem(draftKey()); } catch { /* storage may be disabled */ }
}
function recoverDraft() {
  const hs=useHouseStore.getState();
  if (!hs.shared || hs.session?.role!=="child" || !currentRevision()) return;
  try {
    const draft=JSON.parse(localStorage.getItem(draftKey()) || "null");
    if (!draft || !Array.isArray(draft.objects)) return;
    if (draft.revision!==currentRevision()) {
      notify("服务器布局已变化，旧草稿未自动覆盖当前布局","error");
      return;
    }
    if (confirm("发现 "+new Date(draft.time).toLocaleString()+" 的未保存草稿，恢复到画布吗？")) {
      useDesignStore.getState().setObjects(draft.objects);
      hs.set({dirty:true});
      notify("草稿已恢复，请核对后保存");
    } else if(confirm("确定删除这份本地草稿吗？")) clearDraft();
  } catch { notify("无法读取本地草稿","error"); }
}

/** 挂在 useDesignStore 持久化出口上的后端适配器 */
export const backendPersistence = {
  name: "backend",
  /** 保存成功后重新读取，以服务器数据为准（新对象拿到后端分配的 ID） */
  reloadAfterSave: true,

  async load(): Promise<DesignObject[]> {
    const {session,shared} = useHouseStore.getState();
    const house = await api.loadHouse(session?.role === "elder" || shared);
    useHouseStore.getState().set({ types: house.types, devices: house.devices, roomVersions: house.layout.roomVersions });
    return layoutToObjects(house.layout, house.types);
  },

  async save(objects: DesignObject[]): Promise<boolean> {
    const hs = useHouseStore.getState();
    const layout = objectsToLayout(objects, hs.roomVersions);
    // 保存前校验（需求规格 UC-F3 E3/E4）：不通过就列出问题，不发请求
    const problems = validateLayout(layout, hs.devices, hs.types);
    if (problems.length) {
      hs.set({ problems });
      return false;
    }
    await api.saveHouse(layout, (t) => hs.set({ toast: { text: `保存中：${t}`, kind: "info" } }));
    return true;
  },
};

let installed = false;

/** 启动时调用一次：换掉 Home3D 默认的 localStorage 持久化，并开始跟踪“有未保存修改” */
export function installBackendPersistence() {
  if (installed) return;
  installed = true;
  window.addEventListener("offline",()=>{ if(writeDraft()) notify("网络已断开，修改已存为本地草稿"); });
  window.addEventListener("pagehide",writeDraft);
  window.addEventListener("online",()=>{ if(useHouseStore.getState().dirty) notify("网络已恢复，请核对并保存草稿"); });
  let draftTimer=0;
  setPersistenceAdapter(backendPersistence);
  useDesignStore.subscribe((state, prev) => {
    if (state.objects !== prev.objects && !quiet) {
      useHouseStore.getState().set({ dirty: true });
      window.clearTimeout(draftTimer);
      draftTimer=window.setTimeout(writeDraft,400);
    }
  });
}

export async function loadHouse(): Promise<boolean> {
  const hs = useHouseStore.getState();
  hs.set({ loading: true, loadError: null });
  quiet = true;
  try {
    await useDesignStore.getState().loadDesign();
    hs.set({ dirty: false });
    useUIStore.getState().requestFit();
    return true;
  } catch (e) {
    hs.set({ loadError: errText(e, "加载失败") });
    return false;
  } finally {
    quiet = false;
    hs.set({ loading: false });
  }
}

export async function saveHouse(): Promise<void> {
  const hs = useHouseStore.getState();
  if (hs.session?.role !== "child" || hs.saving) return;
  hs.set({ saving: true });
  quiet = true;
  try {
    const ok = await useDesignStore.getState().saveDesign();
    if (ok) {
      hs.set({ dirty: false });
      clearDraft();
      notify("布局已保存");
    }
  } catch (e) {
    if (e instanceof ConflictError) notify(e.message, "error");
    else notify(`保存失败：${errText(e)}。${writeDraft() ? "已保留本地草稿，请恢复连接后重试" : "请保留页面并重试"}`, "error");
  } finally {
    quiet = false;
    hs.set({ saving: false });
  }
}

export async function reloadHouse(): Promise<void> {
  const hs = useHouseStore.getState();
  if (hs.dirty && hs.session?.role === "child" && !window.confirm("有未保存的修改，刷新会丢弃这些修改。继续吗？")) return;
  if (await loadHouse()) { clearDraft(); notify("已从服务器重新加载"); }
}

export async function login(role: Role, username: string, password: string): Promise<Session> {
  return enterSession(await api.login(role, username, password));
}

export async function enterSession(s: Session) {
  useHouseStore.getState().set({ session: s, rightTab: s.role === "elder" ? "care" : "inspect", command: null, loginOpen: false, loginError: null });
  const privacy = await api.privacy().catch(() => ({granted:false,preparing:false}));
  useHouseStore.getState().set({preparing:!!privacy.preparing,shared:privacy.granted, rightTab:s.role==="elder" || !privacy.granted ? "care":"inspect"});
  useUIStore.getState().setReadOnly(s.role === "elder");
  useUIStore.getState().cancelActiveTool();
  if(await loadHouse()) recoverDraft();
  void loadCareConfig();
  return s;
}

// ---------------- 第 14 周：场景、温控、提醒 ----------------
const MISSING_TEXT: Record<string, string> = {
  scenes: "后端还没有场景接口（/api/scenes），等 feature/week14-backend 合并后可用",
  settings: "后端还没有阈值接口（/api/care-settings），先显示默认值",
  alerts: "后端还没有提醒接口（/api/alerts），等 feature/week14-backend 合并后可用",
  environment: "后端还没有返回室外环境",
};

/** 记录某功能“后端尚未提供”，或在接口恢复后清除提示 */
function markMissing(key: string, missing: boolean) {
  const hs = useHouseStore.getState();
  if (!!hs.missing[key] === missing) return;
  const next = { ...hs.missing };
  if (missing) next[key] = MISSING_TEXT[key] ?? "后端尚未提供该接口";
  else delete next[key];
  hs.set({ missing: next });
}

/** 场景列表与阈值：登录后读一次，编辑后重读 */
export async function loadCareConfig() {
  const hs = useHouseStore.getState();
  const [scenes, settings] = await Promise.allSettled([api.listScenes(), api.careSettings()]);
  if (scenes.status === "fulfilled") {
    hs.set({ scenes: scenes.value });
    markMissing("scenes", false);
  } else if (isMissingApi(scenes.reason)) markMissing("scenes", true);
  if (settings.status === "fulfilled") {
    hs.set({ careSettings: settings.value });
    markMissing("settings", false);
  } else if (isMissingApi(settings.reason)) markMissing("settings", true);
}

/** 温控决策、室外环境和提醒随设备同步，定时刷新兜底。 */
async function pollCare(roomIds: string[]) {
  const hs = useHouseStore.getState();
  const sensorRooms = roomIds.filter((id) => hs.devices.some((d) => d.typeId === "SENSOR" && d.roomId === id));
  const [climate, env, alerts] = await Promise.allSettled([
    Promise.allSettled(sensorRooms.map((id) => api.climate(id))),
    api.environment(),
    api.alerts("all"),
  ]);
  const patch: Partial<ReturnType<typeof useHouseStore.getState>> = {};
  if (climate.status === "fulfilled") {
    const map: Record<string, ClimateStatus> = {};
    for (const r of climate.value) if (r.status === "fulfilled") map[r.value.roomId] = r.value;
    patch.climate = map;
  }
  if (env.status === "fulfilled") patch.environment = env.value;
  if (alerts.status === "fulfilled") {
    patch.alerts = alerts.value;
    markMissing("alerts", false);
  } else if (isMissingApi(alerts.reason)) markMissing("alerts", true);
  useHouseStore.getState().set(patch);
}

/** 一键执行场景：进度写进 store，三处（快捷栏、场景页、设备）都读同一份 */
export async function runScene(sceneId: string) {
  const hs = useHouseStore.getState();
  if (hs.sceneBusy) return;
  const scene = hs.scenes.find((s) => s.id === sceneId);
  hs.set({ sceneBusy: sceneId, rightTab: "scene" });
  try {
    const warning = await api.sceneWarning(sceneId);
    if (warning && !window.confirm(warning+"。仍要执行「"+scene?.name+"」吗？")) return;
    const exe = await api.executeScene(sceneId, (e) => useHouseStore.getState().set({ sceneRun: e }));
    useHouseStore.getState().set({ sceneRun: exe });
    if (exe.status === "SUCCESS") notify(`「${exe.sceneName}」执行完成`);
    else if (exe.status === "RUNNING") notify(`「${exe.sceneName}」仍在执行（含延时动作），稍后可在场景页查看结果`);
    else notify(`「${exe.sceneName}」${exe.status === "PARTIAL" ? "部分设备未成功" : "执行失败"}，详见场景页`, "error");
  } catch (e) {
    notify(`「${scene?.name ?? sceneId}」${isMissingApi(e) ? "暂不能执行：后端还没有场景接口" : `执行失败：${errText(e)}`}`, "error");
  } finally {
    useHouseStore.getState().set({ sceneBusy: null });
    try {
      useHouseStore.getState().set({ devices: await api.listDevices() });
    } catch {
      /* 下次轮询再刷新 */
    }
  }
}

/** 手动接管 / 恢复自动控制，完成后立刻刷新该房间决策 */
export async function setTakeover(roomId: string, on: boolean, minutes?: number) {
  try {
    await api.setManualOverride(roomId, on, minutes);
    const c = await api.climate(roomId);
    const hs = useHouseStore.getState();
    hs.set({ climate: { ...hs.climate, [roomId]: c } });
    notify(on ? "已切换为手动控制，自动调节暂停" : "已恢复自动控制，按最新读数重新判断");
    return c.manualOverride === on;
  } catch (e) {
    notify(errText(e, "操作失败"), "error");
    return false;
  }
}

/** WebSocket 通知后按当前权限刷新，断线期间保留定时同步。 */
export function startPolling(): () => void {
  let stop = false;
  const tick = async () => {
    const hs = useHouseStore.getState();
    if (stop || !hs.session) return;
    try {
      api.mockSensorTick();
      if (hs.session.role === "child") {
        const access = await api.privacy();
        if (stop) return;
        if (access.granted !== useHouseStore.getState().shared || !!access.preparing !== !!useHouseStore.getState().preparing) {
          hs.set({preparing:!!access.preparing,shared:access.granted, rightTab:"care", alerts:[], dirty:false});
          if(!access.granted) clearDraft();
          await loadHouse();
        }
      }
      const roomIds = roomsOf(useDesignStore.getState().objects)
        .map((r) => r.id)
        .filter(isServerId);
      const [devices, samples] = await Promise.all([api.listDevices(), api.latestSamples(roomIds)]);
      if (stop) return;
      hs.set({ devices, samples, lastRefresh: new Date().toISOString(), pollError: null });
      await pollCare(roomIds);
    } catch (e) {
      if(!stop && e instanceof ApiError && e.status===401){
        hs.set({dirty:false});
        clearDraft();
        window.location.reload();
        return;
      }
      if (!stop) hs.set({ pollError: e instanceof ApiError && e.status === 0 ? "与后端的连接已断开，显示的是最后一次读取的状态" : errText(e, "刷新状态失败") });
    }
  };
  let busy=false, pending=false;
  let socket: WebSocket | undefined;
  let retry=0, scheduled=0, backoff=500;
  async function refresh() {
    if (stop) return;
    if (busy) { pending=true; return; }
    busy=true;
    try { await tick(); }
    finally {
      busy=false;
      if (pending && !stop) { pending=false; schedule(); }
    }
  }
  function schedule() {
    if (!scheduled && !stop) scheduled=window.setTimeout(()=>{
      scheduled=0;
      void refresh();
    },30);
  }
  function connect() {
    if (stop || api.isMock()) return;
    const url=new URL(householdPrefix()+"/api/live",window.location.href);
    url.protocol=location.protocol==="https:"?"wss:":"ws:";
    socket=new WebSocket(url);
    socket.onopen=()=>{ backoff=500; schedule(); };
    socket.onmessage=event=>{ if(event.data==="refresh") schedule(); };
    socket.onclose=()=>{
      if (!stop) retry=window.setTimeout(connect,backoff);
      backoff=Math.min(15000,backoff*2);
    };
  }
  void refresh();
  connect();
  const timer = window.setInterval(refresh, POLL_MS);
  return () => {
    stop = true;
    window.clearTimeout(retry);
    window.clearTimeout(scheduled);
    socket?.close();
    window.clearInterval(timer);
  };
}

/** 下发命令并等待模拟器回报；界面只显示实际回报值 */
export async function sendCommand(deviceId: string, capability: string, value: string | number | boolean): Promise<void> {
  const hs = useHouseStore.getState();
  hs.set({ command: { deviceId, capability, status: "PENDING", message: "" } });
  try {
    const res = await api.sendCommand(deviceId, capability, value, (status) => hs.set({ command: { deviceId, capability, status, message: "" } }));
    hs.set({ command: { deviceId, capability, status: res.status, message: res.message } });
  } catch (e) {
    hs.set({ command: { deviceId, capability, status: "ERROR", message: errText(e, "命令下发失败") } });
  }
  try {
    hs.set({ devices: await api.listDevices() });
  } catch {
    /* 下次轮询再刷新 */
  }
}

/** 导入的物品（已逐行校验）加到 Home3D 设计对象里，作为一步可撤销操作 */
export function addImportedItems(items: FurnitureItem[]) {
  const { types } = useHouseStore.getState();
  const store = useDesignStore.getState();
  store.beginGesture();
  let z = store.objects.reduce((m: number, o: DesignObject) => Math.max(m, o.zIndex ?? 0), 0) + 1;
  const added = items.map((f) => furnitureToObject(f, types.find((t) => t.typeId === f.typeId), z++));
  useDesignStore.setState((s: { objects: DesignObject[] }) => ({ objects: [...s.objects, ...added] }));
}

function download(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 导出物品清单（按“物品清单”页当前筛选；坐标为房间内左上角，与后端一致） */
export function exportItems(format: "csv" | "json") {
  const hs = useHouseStore.getState();
  const layout = objectsToLayout(useDesignStore.getState().objects, hs.roomVersions);
  const items = filterItems(layout, hs.types, hs.listFilter);
  const room = hs.listFilter.roomId === "all" ? "全屋" : layout.rooms.find((r) => r.id === hs.listFilter.roomId)?.name ?? hs.listFilter.roomId;
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "csv") download(`物品清单-${room}-${stamp}.csv`, exportCsv(layout, items), "text/csv;charset=utf-8");
  else download(`物品清单-${room}-${stamp}.json`, exportJson(layout, items), "application/json");
  notify(`已导出 ${items.length} 件物品（按物品清单当前筛选）`);
}

export async function logout() {
  const hs = useHouseStore.getState();
  if (hs.saving || (hs.dirty && !window.confirm("有未保存的修改，确定退出吗？"))) return;
  try {
    await api.logout();
    clearDraft();
    hs.set({ dirty: false, session: null });
    window.location.reload();
  } catch (e) { notify(errText(e, "退出失败"), "error"); }
}
